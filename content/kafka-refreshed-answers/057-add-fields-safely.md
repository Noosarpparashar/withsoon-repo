# How do producers add fields safely?

**Add fields through a compatible, versioned contract and validate the change before producers publish the new shape.** For Avro, giving an added field a valid reader default allows new readers to resolve older records that lack it. A Schema Registry can enforce the selected compatibility policy for the subject.

The goal is to preserve both the required old-consumer behavior and historical-data readability. Structural compatibility still needs application and downstream testing.

## 1. Add a field with a valid default

For this example, Customer V1 has a long id and a string name:

```json
{
  "type": "record",
  "name": "Customer",
  "fields": [
    {"name": "id", "type": "long"},
    {"name": "name", "type": "string"}
  ]
}
```

V2 preserves the existing fields and adds a nullable email with a null default:

```json
{
  "type": "record",
  "name": "Customer",
  "fields": [
    {"name": "id", "type": "long"},
    {"name": "name", "type": "string"},
    {
      "name": "email",
      "type": ["null", "string"],
      "default": null
    }
  ]
}
```

[kafka-reference:schema-avro-default-resolution]

For otherwise unchanged Avro records:

- A V1 reader can ignore email in a valid V2 record.
- A V2 reader resolving a V1 record supplies the email default, null.
- Existing Kafka records remain unchanged; this resolution does not rewrite them.

Null is appropriate only if a missing email is acceptable to the application. Nullable type and reader default are separate: the union permits an explicit null value, while the default handles old writer schemas that lack email. A default does not make the field optional at Avro encoding time; a V2 writer must supply a valid email value, including null where appropriate.

The diagram shows an illustrative record with id 101. Resolving to V2 must be configured or performed by the reader/application; decoding only with an old record's writer schema does not automatically add the new field to the application object.

## 2. Enforce the required compatibility scope

| Mode | Readability checked within the subject |
| - | - |
| BACKWARD | New reader can read data written with the latest previous schema |
| FORWARD | Previous reader can read data written with the new schema |
| FULL | Both directions against the latest previous schema |
| FULL_TRANSITIVE | Both directions across all previous registered versions |
| NONE | No compatibility validation |

Adding this Avro field with a valid default is both backward and forward compatible, assuming no other incompatible changes. Non-transitive modes do not automatically protect every historical version.

Use FULL_TRANSITIVE when mutual compatibility across the subject's registered history is actually required and the schema format and changes permit it. If the requirement is only for new readers to replay all historical writer versions, BACKWARD_TRANSITIVE may be sufficient. Choose the policy from the deployment and replay contract rather than applying one mode universally.

Under a backward-only contract, upgrade the required readers before new producers. Full compatibility permits more independent rollout for the checked versions, but business behavior, retained data, and processing state still need validation.

## 3. Register, deploy, and observe

[kafka-reference:schema-registry-message-flow]

1. Propose V2 under the correct subject and validate it against the required schema history in CI/CD.
2. Test old readers with valid new data and new readers with retained old data.
3. Register the approved schema, or allow registration only through the governed serializer path.
4. Deploy consumers and producers in an order supported by the contract.
5. Confirm that producers select the intended schema and populate email with a valid value.
6. Monitor deserialization failures, missing values, and downstream output during rollout.

Both writer versions can coexist in the topic because readers identify the appropriate writer schema. In the illustrated Confluent setup, customer-events-value assumes TopicNameStrategy, and classic payload framing carries a schema ID. Preserve the schemas needed to decode retained messages.

Registration checks the schema contract; it does not update consumers, fill database columns, or enforce every business rule. If automatic registration is disabled, preregister the intended schema and verify serializer lookup before publishing.

## 4. Production practices

- Give added Avro fields valid defaults when new readers must read older records that lack them.
- Avoid adding a field without a default under a backward-compatible historical-read requirement, even if its type is nullable.
- Test representative Avro data as well as registry compatibility; Protobuf and JSON Schema have different evolution rules.
- Test Spark, Kafka Connect, database sinks, and any other consumers that depend on the record shape.
- Preserve existing key serialization and routing unless a separate key migration is planned.
- Keep compatibility checks enabled for the production contract. Treat a rejected change as a migration problem to resolve, rather than bypassing the check to publish it.

For Kafka → Spark → Iceberg, the Spark parsing/processing schema and destination table may require their own evolution. A registry approval alone does not make email available or usable in those layers.

## 5. What if the added field has no default?

Assume the only change is adding email to an otherwise matching Avro record, and that V2 records contain a valid value for it:

| Scenario | Result |
| - | - |
| V1 reader reads a valid V2 record | Can ignore the added email field |
| V2 reader resolves a V1 record | Resolution fails because email is missing and has no reader default |
| BACKWARD check against V1 | Rejected |
| FORWARD check against V1 | Accepted for this field-addition change |
| FULL check against V1 | Rejected |

Making email nullable without supplying a default does not change the missing-field resolution rule. Conversely, a generic writer-schema-only decoder might still read V1 as V1; that does not demonstrate that a V2 reader can resolve it.

## 6. Interview-ready answer

For Avro, I add fields with valid reader defaults, such as a nullable email with default null when absence is acceptable. Old readers can ignore the added field, while new readers can resolve historical records using the default.

I validate and register the schema under the correct compatibility policy, test old and new consumers with representative data, and deploy in the appropriate order. FULL_TRANSITIVE fits mutual compatibility across registered history when required; backward-transitive compatibility can fit new-reader historical replay.

Schema compatibility is only one layer. Processing applications, message keys, and downstream tables must also support the change.
