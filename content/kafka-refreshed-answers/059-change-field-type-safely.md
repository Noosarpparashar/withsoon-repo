# How do you change a field's data type safely?

**Check the serialization format's reader/writer rules and the registry policy before changing a type.** Use a direct promotion only when the required reader versions support it. For an incompatible change, add a new field, migrate applications, and retire the old field only when the contract permits it.

Kafka stores bytes; compatibility depends on schemas, serializers, readers, application logic, retained history, and downstream systems.

## 1. Compatible Avro type promotion

Avro permits these numeric writer-to-reader promotions during schema resolution:

| Existing writer type | New reader type | Backward readable for this change? |
| - | - | - |
| int | long | Yes |
| int | float | Yes |
| int | double | Yes |
| long | float | Yes |
| long | double | Yes |
| float | double | Yes |
| long | int | No |
| string | int | No |
| double | int | No |
| boolean | int | No |

These examples concern Avro numeric promotions and selected incompatible replacements, not an exhaustive list of every Avro resolution rule. Protobuf and JSON Schema differ.

Allowed does not mean lossless. Promotions to floating-point types can round values; for example, not every long integer can be represented exactly as a double. Avoid treating schema compatibility as proof that identifiers, money, or other precision-sensitive values retain their meaning.

### Example: int to long

V1 field definition:

```json
{
  "name": "customer_id",
  "type": "int"
}
```

V2 field definition:

```json
{
  "name": "customer_id",
  "type": "long"
}
```

These are field fragments inside otherwise unchanged, matching Avro record schemas.

[kafka-reference:schema-type-promotion-directions]

A new long reader can resolve historical int data. An old int reader cannot automatically resolve a long writer, even when a particular value happens to fit in the integer range. Resolution uses the writer and reader types, not a per-value permission to narrow.

The change is backward compatible, not forward or full compatible. Under a backward-compatible rollout, upgrade the required readers before publishing with the long writer schema. Check the historical versions covered by the actual subject policy and any additional registry rules.

## 2. Incompatible changes: add, migrate, then retire

Suppose customer_id must change from integer to string to support alphanumeric identifiers. Direct int-to-string replacement is not a primitive Avro promotion.

### Step 1: Existing record schema

```json
{
  "type": "record",
  "name": "Customer",
  "fields": [
    {"name": "customer_id", "type": "int"}
  ]
}
```

### Step 2: Add a parallel field

Preserve the old field and add a nullable string field with a reader default:

```json
{
  "type": "record",
  "name": "Customer",
  "fields": [
    {"name": "customer_id", "type": "int"},
    {
      "name": "customer_id_v2",
      "type": ["null", "string"],
      "default": null
    }
  ]
}
```

The default lets the new reader resolve historical records that lack customer_id_v2. A nullable type alone does not supply a missing reader field, and the default does not make a field optional to encode.

### Step 3: Populate both fields consistently

Human-readable representation of a new logical record:

```json
{
  "customer_id": 12345,
  "customer_id_v2": "12345"
}
```

The JSON shows application data, not the actual Avro binary Kafka payload. During coexistence, keep identifiers representable in both fields and monitor disagreements. Old applications can continue using customer_id while new applications adopt customer_id_v2.

[kafka-reference:schema-parallel-field-migration]

### Step 4: Migrate readers with historical fallback

For decoded, schema-valid event dictionaries:

```python
def get_customer_id(event):
    new_id = event.get("customer_id_v2")
    if new_id is not None:
        return new_id

    old_id = event.get("customer_id")
    if old_id is None:
        raise ValueError("No customer ID is available")

    return str(old_id)
```

This preserves an old numeric ID such as 0, prefers the new string when present, and rejects an event missing both values instead of inventing an identifier. Validate identifier syntax and business requirements separately. In a new Avro reader, historical records may expose the new field as its default null; writer-schema-only objects may omit it.

### Step 5: Retire the old contract only when safe

Deprecate the numeric field after consumers, state, connectors, databases, and other dependencies have migrated. Its original reader schema had no default, so removal is not forward compatible with that version. Updating only active applications does not erase that registered history under FULL_TRANSITIVE.

Keep the old field if required, or establish a planned versioned topic/subject contract and cut over with explicit routing and reader coordination. A new subject name alone does not make old consumers safe.

Do not emit alphanumeric IDs while a required numeric-only consumer or writer contract still needs the integer field. Such an ID cannot be faithfully dual-written as an int. Do not substitute arbitrary numeric placeholders; complete the migration boundary first.

## 3. Compatibility-mode comparison

Assume a simple Avro primitive field replacement in an otherwise matching record:

| Mode | Direct int to long | Direct int to string |
| - | - | - |
| BACKWARD | Readable against the previous int writer | Rejected |
| BACKWARD_TRANSITIVE | Only if compatible with all checked historical schemas | Rejected |
| FORWARD | Rejected | Rejected |
| FULL | Rejected | Rejected |
| FULL_TRANSITIVE | Rejected | Rejected |
| NONE | Not compatibility-checked | Not compatibility-checked |

NONE does not make either reader combination work. Avoid bypassing the production policy simply to register a change. Test the actual schemas with the effective registry configuration and the reader versions being protected.

## 4. Production considerations

- **Historical replay:** Test new readers against the required old writer schemas and representative retained data.
- **Precision and meaning:** Verify numeric range, rounding, identifier formatting, and units; compatible decoding can still change business meaning.
- **Message keys:** Changing key serialization can alter partition selection, ordering scope, and compaction identity. Treat it as a separate migration.
- **Downstream contracts:** Validate Spark, Kafka Connect, Iceberg, database columns, and API consumers.
- **Monitoring:** Track deserialization errors, conversion failures, dual-field inconsistencies, lag, and rejected records.
- **CI/CD:** Validate structural compatibility and representative application behavior before deployment.
- **Rollback:** Keep both fields usable during the migration window, and test whether a rollback reader can handle data already written. A backward-only promotion does not guarantee that an old reader can be restored safely.

## 5. Interview-ready answer

I first check the format's type-resolution rules and the required compatibility direction. Avro int-to-long supports new readers reading old data, so I upgrade the required consumers before producers under a backward-compatible rollout.

For int-to-string or another incompatible change, I add a parallel field with a valid reader default, populate both representations while they remain representable, migrate readers with historical fallback, and retire the old field only when compatibility and dependencies permit it.

I also test precision, key routing, downstream schemas, and rollback. A planned versioned contract may be needed before introducing values that the old type cannot represent.
