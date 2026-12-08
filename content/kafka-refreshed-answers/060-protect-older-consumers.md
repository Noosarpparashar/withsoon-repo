# How do you prevent older consumers from breaking?

**Protect the old reader's ability to read new writer data, preserve business contracts, and test the actual consumer versions before changing producers.** Forward compatibility addresses that reader/writer direction. Full compatibility also protects new readers reading older data.

A registry can enforce the configured structural policy within a subject. It cannot independently guarantee that every deployed application, connector, processing state, or downstream system behaves correctly.

## 1. Choose the required compatibility direction and history

| Mode | Readability being checked |
| - | - |
| BACKWARD | New reader can read the latest previous writer schema |
| FORWARD | Latest previous reader schema can read the new writer schema |
| FULL | Both directions against the latest previous schema |
| BACKWARD_TRANSITIVE | New reader can read all previous registered writer schemas |
| FORWARD_TRANSITIVE | All previous registered reader schemas can read the new writer schema |
| FULL_TRANSITIVE | Both directions across the registered subject history |
| NONE | No compatibility validation |

[kafka-reference:schema-reader-writer-directions]

Confluent Schema Registry defaults to BACKWARD unless overridden. That default does not guarantee that older readers can read newer messages. Non-transitive modes check the latest previous version, not automatically every old version still deployed.

FULL_TRANSITIVE is a strong option when mutual readability across registered history is required and the format and proposed changes permit it. If only old-reader protection is required, forward compatibility with the appropriate historical scope addresses that direction. Forward-only compatibility does not itself protect new-reader historical replay.

Under backward-only evolution, upgrade the required consumers before publishing new-schema messages. Full compatibility allows more independent rollout for the checked schema versions; retained data, stateful processing, business behavior, and rollback still need validation.

## 2. Add fields without breaking the old Avro reader

For this example, Customer V1 has these fields:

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

V2 preserves them and adds email with a valid null default:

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

[kafka-reference:older-consumer-added-field]

An Avro reader using V1 ignores email in valid V2 writer data because that field is absent from the reader schema. The added default serves the opposite direction: a V2 reader resolving old V1 data can supply email = null.

A default does not make the field optional to encode. V2 writers must encode a valid value, including null when appropriate. These results assume matching record identity, unchanged existing fields, and the intended Avro reader resolution. Generic writer-schema decoding or strict application object mapping may behave differently; test the real consumer.

## 3. Identify changes that can break old readers

The following examples assume otherwise unchanged Avro records:

| Change | Safe for an older reader? |
| - | - |
| Add a field with a valid reader default | The old reader can ignore it; the default also supports new-reader historical reads |
| Add a field without a reader default | The old reader can ignore valid new data, but new-reader historical resolution can fail |
| Remove a field without an old-reader default | No; the old reader still requests a missing field |
| Rename an existing field directly | Not generally safe; defaults may mask a missing value rather than preserve meaning |
| Change int to long | No for an old int reader |
| Change string to int | No for an old string reader |
| Reorder record fields only | Readable through Avro name-based resolution |
| Change a field's meaning or units | Can break business logic even when the schema is unchanged |

Protobuf and JSON Schema have different rules. Do not treat this table as a cross-format compatibility guarantee.

## 4. Use expand and contract for incompatible changes

Suppose salary must change from integer to string. These blocks show logical application records, not complete Avro schemas or binary Kafka payloads.

**Existing representation:**

```json
{"salary": 50000}
```

**Expand and populate both fields:**

```json
{"salary": 50000, "salary_v2": "50000"}
```

Define the added Avro salary_v2 field with a nullable string type and a valid null reader default if historical-read compatibility is required. Preserve salary during coexistence, and migrate consumers with an explicit fallback for older records.

**Proposed contracted representation, only after an allowed cutover:**

```json
{"salary_v2": "50000"}
```

[kafka-reference:older-consumer-expand-contract]

Remove salary only after dependent consumers have migrated and the schema history permits it. If the old field had no reader default, FULL_TRANSITIVE can still reject removal even when active consumers have been upgraded.

Keep the deprecated field or establish a deliberate versioned contract/topic when needed. New subject naming alone does not protect old readers; coordinate serializers, routing, consumer deployment, replay, and cutover. Do not introduce new values that the legacy representation cannot faithfully carry while old applications still depend on it.

## 5. Configure governance and test the contract

For a deployment using topic customer and TopicNameStrategy, this local Confluent Schema Registry example sets the value subject's policy:

```bash
curl -X PUT \
  http://localhost:8081/config/customer-value \
  -H "Content-Type: application/json" \
  -d '{"compatibility":"FULL_TRANSITIVE"}'
```

Use the actual endpoint, subject strategy, and access configuration for the deployment. This command changes policy; it does not register a schema, upgrade clients, or perform a consumer contract test.

In CI/CD, validate the candidate schema against the required subject history and run old consumer implementations against representative new producer data. Also test new consumers with retained old data, default values, nulls, range boundaries, and rollback scenarios where those contracts matter.

## 6. Production practices

- Maintain an inventory of active reader versions and downstream dependencies.
- Use a governed serialization path with Avro, Protobuf, or JSON Schema; plain Kafka does not enforce application field contracts.
- Preserve field semantics, units, identifiers, and key serialization unless a separate migration is planned.
- Retain schemas needed to decode historical records.
- Plan versioned topics, such as customer.v1 and customer.v2, for unavoidable breaking contracts.
- Monitor deserialization failures, application exceptions, rejected records, lag, and downstream data quality.
- Quarantine problematic input where appropriate, retaining source identity and diagnostics for recovery.
- Validate processing and storage layers separately, including Spark, Kafka Connect, Iceberg, and databases.

For example, changing salary from INR to USD while leaving its numeric type unchanged can pass structural checks and still produce incorrect calculations. Schema readability and business correctness are separate requirements.

## 7. Interview-ready answer

I protect older consumers through forward compatibility with the required historical scope, or full transitive compatibility when both reader directions across history are needed. I preserve existing fields and meanings, validate new messages with actual old consumer versions, and coordinate rollout through CI/CD.

For incompatible changes, I expand the contract, migrate consumers, and contract only when dependencies and registry history permit it. A planned versioned topic may be necessary. Registry checks protect structural compatibility; application and downstream behavior still require testing.
