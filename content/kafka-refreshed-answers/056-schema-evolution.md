# How do you handle schema evolution in Kafka?

**Manage schemas as versioned data contracts, validate compatibility, and coordinate producer and consumer changes.** Plain Apache Kafka stores record bytes; it does not itself enforce application field schemas. A Schema Registry and format-aware serializers can manage contracts using Avro, Protobuf, or JSON Schema.

Registry checks protect structural compatibility within the configured subject and policy. They do not rewrite historical messages, validate every business rule, or stop applications that bypass the governed serialization path.

## 1. How Schema Registry fits into the pipeline

1. Register a proposed schema, or look up an already registered schema.
2. The registry checks a new version against the subject's configured compatibility policy.
3. A successful registration provides schema identity and subject-version metadata.
4. The serializer writes data using the selected schema and the configured framing.
5. The consumer obtains the writer schema and applies the format's decoding and reader-resolution rules.

[kafka-reference:schema-registry-message-flow]

With classic Confluent framing, the payload carries a schema ID rather than the full schema. Clients normally cache schema lookups. This is a Confluent serialization convention, not a universal Kafka message format.

Subjects define the compatibility history. With TopicNameStrategy, values for customer-events normally use customer-events-value. A subject version and a schema ID are different identifiers; identical schemas can reuse an ID across subjects.

## 2. Compatibility modes and deployment direction

| Mode | Readability being checked | Usual rollout direction |
| - | - | - |
| BACKWARD | New reader can read the previous writer schema | Consumers first |
| FORWARD | Previous reader can read the new writer schema | Producers first; also plan old-data handling |
| FULL | Both directions against the previous schema | Either, within the checked compatibility scope |
| BACKWARD_TRANSITIVE | New reader can read all previous registered writer schemas | Consumers first |
| FORWARD_TRANSITIVE | All previous registered reader schemas can read the new writer schema | Producers first; also plan old-data handling |
| FULL_TRANSITIVE | Both directions across all previous registered versions | Either, subject to application contracts |
| NONE | No compatibility validation | No safe order implied |

[kafka-reference:schema-reader-writer-directions]

Confluent Schema Registry defaults to BACKWARD, not BACKWARD_TRANSITIVE, unless overridden. Non-transitive modes check against the latest registered version; they do not automatically protect replay across every historical version.

The rollout column is guidance for the relevant checked reader/writer versions. Forward compatibility does not guarantee that a newly upgraded reader can read retained old data. Stateful applications may also need to read older schemas from state or changelogs. Plan replay, rollbacks, and all active readers, not just the next deployment.

## 3. Avro example: add a field with a reader default

Suppose customer-events uses this V1 writer schema:

```json
{
  "type": "record",
  "name": "Customer",
  "fields": [
    {"name": "id", "type": "int"},
    {"name": "name", "type": "string"}
  ]
}
```

V2 adds email while preserving the record identity and existing field types:

```json
{
  "type": "record",
  "name": "Customer",
  "fields": [
    {"name": "id", "type": "int"},
    {"name": "name", "type": "string"},
    {
      "name": "email",
      "type": ["null", "string"],
      "default": null
    }
  ]
}
```

Human-readable representation of a record written using V1:

```json
{
  "id": 101,
  "name": "Rahul"
}
```

When explicitly resolved using V2 as the reader schema, the logical result is:

```json
{
  "id": 101,
  "name": "Rahul",
  "email": null
}
```

[kafka-reference:schema-avro-default-resolution]

V2 readers use the email default for old V1 records. V1 readers can ignore email in V2 records. This particular change is both backward and forward compatible under Avro resolution rules.

The JSON blocks show logical data, not the actual Avro binary Kafka payload. A generic deserializer using only the writer schema does not automatically project every old record into V2. Configure the intended reader or application projection where needed.

An Avro default is used during reader resolution when the writer lacks the field. It does not make the field optional at encoding time. A nullable union permits an explicit null value; that is a separate property from having a reader default.

## 4. Common Avro schema changes

These examples assume otherwise unchanged schemas, compatible record identity, and ordinary Avro reader/writer resolution:

| Change from old to new schema | Backward | Forward | Full |
| - | - | - | - |
| Add a field with a valid default | Yes | Yes | Yes |
| Add a field without a default | No | Yes | No |
| Remove a field that had a default in the old schema | Yes | Yes | Yes |
| Remove a field that lacked an old-reader default | Yes | No | No |
| Change int to long | Yes | No | No |
| Change string to int | No | No | No |
| Rename a field without an alias | Depends on defaults and direction | Depends on defaults and direction | Depends |
| Reorder record fields without other changes | Yes | Yes | Yes |

A rename can be treated as a removal plus an addition. Defaults can make it structurally readable while losing the intended old-field value. Reader aliases can help in the direction they support, but do not automatically make every old reader forward compatible.

These are Avro examples, not a shared rule table for Protobuf and JSON Schema. Validate the actual schemas with the registry's format, version, references, and configured policy.

## 5. Configure and validate the contract

Example subject-level configuration for a local Confluent Schema Registry:

```bash
curl -X PUT \
  http://localhost:8081/config/customer-events-value \
  -H "Content-Type: application/json" \
  -d '{"compatibility": "BACKWARD_TRANSITIVE"}'
```

This changes the named subject's compatibility setting; it does not register a schema or modify stored Kafka records. The subject name assumes TopicNameStrategy. Use the actual endpoint, subject, authentication, and environment when applying it.

Example Java producer properties using Confluent's Avro serializer:

```properties
bootstrap.servers=localhost:9092
key.serializer=org.apache.kafka.common.serialization.StringSerializer
value.serializer=io.confluent.kafka.serializers.KafkaAvroSerializer
schema.registry.url=http://localhost:8081
auto.register.schemas=false
```

This requires the Confluent serializer dependency. Register the intended schema through the approved deployment process before producing. With automatic registration disabled, the serializer must still find and select the correct schema; do not assume this setting alone selects the latest version.

In CI/CD, validate proposed schemas against the required history, test old and new readers with representative records, and verify downstream business contracts. Registry compatibility is one check, not the entire release test.

## 6. Handle breaking changes through migration

For a separate example, suppose customer_id must change from an integer to a string. Add another field rather than changing the existing field's type immediately:

```json
{
  "name": "customer_id_v2",
  "type": ["null", "string"],
  "default": null
}
```

This is a field fragment to add to the existing record schema, not a complete Avro schema.

1. Register a compatible schema containing both the old and new fields.
2. Upgrade consumers to understand both, with a defined fallback for old records.
3. Upgrade producers to populate both fields consistently.
4. Migrate downstream logic and monitor disagreements or missing values.
5. Deprecate the old field.
6. Remove it only when the compatibility policy, retained history, and dependent readers permit removal.

For a major contract change, a versioned topic such as customer-events-v2 can provide a separate migration boundary. Plan dual writes or replay, deduplication, ordering, cutover, and retirement explicitly; a new topic does not perform those steps automatically.

## 7. Production practices

| Practice | Purpose |
| - | - |
| Use a governed registry and serialization path | Centralize structural contracts |
| Choose compatibility scope from replay and rollout needs | Protect the versions that still matter |
| Add valid reader defaults where appropriate | Allow readers to resolve older writer data |
| Control automatic registration in production | Avoid unreviewed contract changes |
| Validate schemas and representative data in CI/CD | Detect structural and semantic failures |
| Treat key-schema changes separately | Key bytes affect routing and compaction identity |
| Retain schemas needed for historical records | Keep replay and decoding possible |
| Monitor deserialization failures | Detect client and schema mismatches |
| Quarantine failures where appropriate | Preserve problematic input with source identity and diagnostics |
| Test downstream business contracts | Structural compatibility does not prove semantic compatibility |
| Use planned versioned-topic migrations for major changes | Coordinate independent application upgrades |

For Kafka → Spark Structured Streaming → Iceberg, also validate Spark's parsing and processing schema, checkpoint/state constraints, and the destination table's evolution rules. A registry approval does not automatically update those layers.

## 8. Choose a mode from actual requirements

| Requirement | Mode to consider |
| - | - |
| Coordinated consumer-first rollout against the latest schema | BACKWARD |
| Consumers must replay all registered historical versions | BACKWARD_TRANSITIVE |
| Old and new applications coexist across the registered history | FULL_TRANSITIVE, if the format and changes support it |
| Producer-first rollout with an explicit retained-data plan | FORWARD, or its transitive form for older readers |
| Isolated experimentation with accepted compatibility risk | NONE; avoid treating it as a production migration strategy |

These are starting choices, not universal recommendations for every format or processing engine. Full compatibility can restrict allowable changes; different engines and schema formats may require a different policy.

## 9. Interview-ready answer

I handle schema evolution through versioned contracts, a Schema Registry, and format-aware compatibility checks. I choose the compatibility mode from the versions consumers must read, including retained historical data, and coordinate producer and consumer rollout accordingly.

For Avro, adding fields with valid reader defaults can preserve compatibility. I validate changes and business behavior in CI/CD, retain required schemas, and use phased fields or versioned topics for breaking changes.

Schema Registry protects structural compatibility within its configured scope. Applications, processing state, message keys, and downstream storage still need their own compatibility validation.
