# How do producers remove fields safely?

**Deprecate the field, migrate dependent consumers, validate the required schema history, and only then publish records using the reduced schema.** A field can be structurally removable while still being required by business logic, connectors, processing jobs, or destination tables.

For Avro, the key forward-compatibility question is whether an old reader can supply a default when the new writer no longer has the field.

## 1. Understand the direction of compatibility

For an otherwise unchanged Avro record with compatible identity and remaining field types:

| Mode | Field-removal behavior |
| - | - |
| BACKWARD | A new reader without the field can ignore it in older writer data |
| FORWARD | An old reader can read the reduced writer schema if that reader has a valid default for the removed field |
| FULL | Both directions must pass; the old-reader default is needed for this removal |
| NONE | Registration is not compatibility-checked; safe reading is not guaranteed |

Backward compatibility alone does not protect old readers from new data. Under a backward-only rollout, upgrade dependent consumers before producers remove the field. Full compatibility permits either order at the checked schema level, but application behavior can still require a staged rollout.

Non-transitive modes check the latest previous registered schema. Transitive modes extend the comparison to the subject's registered history; a default in only the newest reader may be insufficient.

## 2. Safe-removal example

Customer V1 includes an email field with a valid null default:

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

Customer V2 removes email while keeping the remaining fields unchanged:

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

[kafka-reference:schema-removal-reader-results]

For a V2 record containing id 101 and name Rahul:

- A V1 reader resolving the V2 writer schema obtains email = null from its own default.
- A V2 reader reads id and name without an email field.
- A V2 reader can also read older V1 data and ignore its email value.

Both reader directions work for these schemas. The old-reader default is needed for V1 reading V2; V2 does not need that default because its reader schema no longer requests email.

This describes explicit Avro reader/writer resolution. A generic decoder using only the writer schema may expose a different object shape. Successful deserialization also does not prove that an application can function with email absent or null.

## 3. What if the old reader has no default?

Suppose its email field is defined as:

```json
{
  "name": "email",
  "type": "string"
}
```

This is a field fragment, not a complete record schema. Removing it from an otherwise unchanged writer schema has these results:

| Scenario | Result |
| - | - |
| New reader without email reads old data | Can ignore the old email field |
| Old reader without a default reads new data | Resolution fails because the requested email field is missing |
| BACKWARD check | Passes for this removal |
| FORWARD check | Fails |
| FULL check | Fails |

A nullable type without a reader default does not automatically resolve a field missing from the writer schema. The relevant property is the default in the actual reader version, not simply whether the old field allowed null.

## 4. Check the entire history that must remain compatible

Adding a default in a later version does not modify earlier registered schemas or deployed readers.

[kafka-reference:schema-removal-history-check]

In the separate history example, V1 has a string email without a default. V2 keeps the same string field and adds default unknown. A proposed V3 removes email. V2 can read V3 using unknown, but V1 cannot resolve the missing field. FULL_TRANSITIVE therefore rejects V3 against that history even though the latest V2 reader can handle it.

If historical contracts prevent removal, keep the deprecated field or use a deliberately separate versioned-topic/subject contract with a coordinated migration. A different subject name alone does not make existing consumers safe; serializer subject strategies, topic routing, readers, and cutover must agree.

## 5. Production migration sequence

1. **Inventory dependencies:** Identify consumers, Spark jobs, Kafka Connect configurations, databases, reports, and business logic that use the field.
2. **Deprecate before removing:** Document the planned change while continuing to publish the field during migration.
3. **Update dependent readers and applications:** Remove the requirement or provide a valid fallback; test the real behavior when the value is absent.
4. **Validate the proposed schema and data:** Check the configured subject history, old/new reader combinations, historical replay, and downstream contracts in CI/CD.
5. **Deploy the new producer schema:** Register/select the approved reduced schema and stop writing the field after the migration conditions are met.
6. **Observe the rollout:** Monitor deserialization failures, rejected records, consumer lag, missing values, and destination data quality.

Do not disable the production compatibility policy merely to force a rejected change through. Choose a migration that satisfies the intended contract or deliberately establishes a new one.

## 6. Additional considerations

- Removing a field from future writer schemas does not erase it from retained Kafka messages, archives, or downstream stores.
- Retain writer schemas needed to decode historical records.
- Full compatibility is structural; a reader receiving a default may still violate a business requirement.
- FULL_TRANSITIVE checks the registered subject history, not every possible unregistered application contract.
- Treat key-schema changes separately because serialized keys affect routing and compaction identity.
- Protobuf and JSON Schema have different rules. For Protobuf, reserve deleted field numbers and names to prevent accidental reuse.
- Processing and storage layers, such as Spark and Iceberg, may need separate changes even when the Kafka value schema passes validation.

## 7. Interview-ready answer

I remove fields through a staged migration: identify dependencies, deprecate the field, update consumers, validate compatibility and historical replay, then deploy the reduced producer schema and monitor the result.

For Avro, an old reader needs a valid default to read new messages that omit a field it still expects. Without that default, removal can be backward compatible but fail forward and full compatibility. A default added only in a later schema does not fix older readers under a transitive policy.

I choose the compatibility scope from the required reader history and use a planned new contract when an incompatible removal cannot fit the existing one. Structural compatibility and business compatibility must both be tested.
