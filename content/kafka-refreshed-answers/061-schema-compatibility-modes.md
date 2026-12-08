# How do Schema Registry compatibility modes affect schema changes?

**Compatibility modes control which reader/writer combinations a candidate schema must support before registration.** The mode selects the direction of readability, while its transitive form extends the checked history beyond the latest prior version.

Checks apply within the registry's subject and effective policy scope. They protect structural contracts, not arbitrary Kafka writes or all application behavior.

## 1. The seven common modes

| Mode | Candidate-schema requirement |
| - | - |
| BACKWARD | New reader can read the latest previous writer schema |
| FORWARD | Latest previous reader schema can read the new writer schema |
| FULL | Both directions against the latest previous schema |
| BACKWARD_TRANSITIVE | New reader can read all previous writer schemas in the checked history |
| FORWARD_TRANSITIVE | All previous reader schemas in the checked history can read the new writer schema |
| FULL_TRANSITIVE | Both directions against all previous schemas in the checked history |
| NONE | No schema compatibility validation |

[kafka-reference:schema-reader-writer-directions]

Confluent Schema Registry defaults to BACKWARD unless overridden. It is non-transitive by default. Verify the effective subject/context configuration and any additional compatibility policies rather than assuming the global default applies everywhere.

## 2. Understand the reader direction with Avro

Start with this Customer V1 schema:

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

### Backward: new reader, older writer

A new Avro reader must resolve data written using the previous schema. Independent changes that can satisfy that direction include adding a field with a valid reader default, removing a field the new reader no longer requests, and promoting int to long.

For example, add this field to the record:

```json
{
  "name": "email",
  "type": ["null", "string"],
  "default": null
}
```

The new reader can supply null for V1 records that lack email. A nullable type and a reader default are separate properties; a default does not make the field optional to encode.

**Rollout:** Upgrade the required readers before publishing the new writer schema under a backward-only contract. Extend the history check if those readers must replay older versions as well.

### Forward: older reader, new writer

An old reader must resolve new writer data. Avro readers can ignore extra writer fields, so adding a field without a reader default can satisfy forward compatibility:

```json
{"name": "email", "type": "string"}
```

V1 readers still request only id and name. New readers expecting email without a default cannot necessarily read historical V1 records, however. Removing a field can also be forward compatible if the protected old reader has a valid default for it.

These two email blocks are alternative field fragments, not complete record schemas.

**Rollout:** A producer-first rollout can fit the protected old readers, but plan retained-data handling before upgrading consumers. Forward compatibility alone does not guarantee new-reader historical replay.

### Full: both directions

Both reader directions must pass. Adding a field with a valid default, or removing a field with an appropriate old-reader default, can satisfy full compatibility in an otherwise unchanged Avro record.

**Rollout:** Producers and consumers can be upgraded more independently within the checked schema scope. Business contracts, reader implementation, state, and rollback still require testing.

## 3. Avro change matrix

The table assumes one independent field change, matching record identity, otherwise unchanged schemas, and no extra defaults, aliases, or custom rules beyond those stated.

| Change from old to new schema | Backward | Forward | Full |
| - | - | - | - |
| Add field with a valid default | Yes | Yes | Yes |
| Add field without a default | No | Yes | No |
| Remove field with a valid old-reader default | Yes | Yes | Yes |
| Remove field without an old-reader default | Yes | No | No |
| Change int to long | Yes | No | No |
| Change long to int | No | Yes | No |
| Change int to string | No | No | No |
| Reorder fields only | Yes | Yes | Yes |
| Rename a field without an alias or defaults | No | No | No |

Yes means the stated Avro reader direction is supported, not that every application or additional registry policy accepts the change. Numeric promotions can still lose precision. A rename with defaults can have different structural results while losing the intended value; do not generalize the last row to every migration.

Protobuf and JSON Schema have different evolution rules. Validate the actual format, references, effective policy, and readers rather than applying this Avro matrix universally.

## 4. Transitive versus latest-version checking

Suppose one subject has registered V1 through V5 and a candidate V6 is proposed:

[kafka-reference:schema-transitive-history-scope]

BACKWARD checks whether a V6 reader can read V5 writer data. BACKWARD_TRANSITIVE checks whether the V6 reader can read writer data from V1, V2, V3, V4, and V5. Forward and full modes extend their respective directions in the same way when transitive.

Compatibility with V5 alone does not prove compatibility with V1. This matters for retained events, backfills, disaster recovery, rollback, and long-lived deployed readers.

The illustration assumes one continuous subject history without extra grouping filters. Changing a policy does not rewrite old messages, repair incompatible readers, or retroactively establish that every pair of older schemas was compatible.

## 5. What happens when registration is incompatible?

For a simple Avro field replacement under BACKWARD:

```text
Previous writer: customer_id is int
Proposed reader: customer_id is string
Result: incompatible Avro resolution
```

[kafka-reference:schema-incompatible-registration-path]

The registry rejects the incompatible registration. If serialization depends on automatically registering that candidate, the serializer fails instead of producing a record through that path.

Schema Registry does not automatically block an arbitrary producer from bypassing it and sending bytes directly to Kafka. Govern the serialization path and handle serializer failures explicitly. NONE skips compatibility checks; it does not make incompatible reader schemas work.

## 6. Configure and test the correct scope

These local Confluent examples use subject customer-value, as for topic customer with TopicNameStrategy. Use the actual endpoint, subject, and access configuration for the deployment.

**Set the subject policy:**

```bash
curl -X PUT \
  http://localhost:8081/config/customer-value \
  -H "Content-Type: application/json" \
  -d '{"compatibility": "FULL_TRANSITIVE"}'
```

**Read that subject configuration:**

```bash
curl http://localhost:8081/config/customer-value
```

If the subject inherits its policy, inspect the effective inherited configuration too. A configuration change is not schema registration or a consumer integration test.

Save this example API request body as schema.json. Its schema member is an escaped Avro schema string, not a nested schema object:

```json
{
  "schemaType": "AVRO",
  "schema": "{\"type\":\"record\",\"name\":\"Customer\",\"fields\":[{\"name\":\"id\",\"type\":\"int\"},{\"name\":\"name\",\"type\":\"string\"},{\"name\":\"email\",\"type\":[\"null\",\"string\"],\"default\":null}]}"
}
```

**Test against the latest version only, without registering:**

```bash
curl -X POST \
  http://localhost:8081/compatibility/subjects/customer-value/versions/latest \
  -H "Content-Type: application/json" \
  -d @schema.json
```

This endpoint selects the latest subject-version. Do not treat a pass here as proof of compatibility against the full history, even when the subject uses a transitive mode.

**Test using the subject's configured registration-equivalent policy:**

```bash
curl -X POST \
  http://localhost:8081/compatibility/subjects/customer-value/versions \
  -H "Content-Type: application/json" \
  -d @schema.json
```

The endpoint without a version suffix follows the configured policy: latest-version checks for ordinary modes, and the applicable prior history for transitive modes. Include schema references when required by the candidate.

Example successful response shape:

```json
{
  "is_compatible": true
}
```

That result applies to the actual submitted schema, policy, and checked history at that time. It is not a promise of business correctness. Registration remains authoritative because history or configuration can change after a preflight test. CI/CD should also exercise real reader versions with representative records.

## 7. Choose the mode from the contract

| Requirement | Mode to consider |
| - | - |
| Data-lake readers must decode the checked historical schemas | BACKWARD_TRANSITIVE |
| Historical event replay by new readers | BACKWARD_TRANSITIVE |
| Independent teams need mutual readability across history | FULL_TRANSITIVE, when the format and changes permit it |
| Producer-first rollout | FORWARD with the required historical reader scope and old-data plan |
| CDC pipelines with several downstream consumers | BACKWARD_TRANSITIVE or FULL_TRANSITIVE according to reader and rollout needs |
| Isolated experiments with accepted compatibility risk | NONE; not a substitute for a production migration |
| Strict mutual schema interoperability | FULL_TRANSITIVE plus application contract tests |

These are conditional starting choices, not universal defaults for every engine or format. For example, processing state and changelog replay may require backward readability even if a stateless consumer rollout could use forward compatibility.

## 8. Structural compatibility is not business compatibility

Changing salary = 50000 from an INR amount to a USD amount without changing its numeric type may pass structural checks and still invalidate downstream calculations. Preserve meaning, units, key identity, and other business contracts, or migrate them explicitly.

Use schema validation together with consumer integration tests, data-quality checks, rollout planning, and monitoring. Downstream systems such as Spark, Iceberg, connectors, and databases have their own compatibility requirements.

## 9. Interview-ready answer

Compatibility modes decide which reader/writer directions a new schema must support. Backward protects new readers reading older data; forward protects older readers reading new data; full checks both. Transitive modes extend the candidate's checks across the applicable subject history instead of only the latest prior version.

I choose the mode from actual replay and deployment needs, validate the proposed schema with the correct API scope, and test real applications. Registry rejection protects the governed registration path, not arbitrary Kafka writes or business semantics.
