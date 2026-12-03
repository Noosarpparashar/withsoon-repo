# Why is Avro popular in Kafka and CDC applications?

Avro combines compact binary record serialization with explicit writer/reader schema resolution. That fits Kafka and Change Data Capture pipelines, where consumers usually process complete events and must handle compatible schema versions over time.

Schema Registry integrations add centralized schema lookup, versioning, and configured compatibility checks. Avro remains a choice, not a requirement: JSON and Protobuf are also common alternatives.

## 1. Record-oriented serialization fits events

A simplified logical change event might look like:

```json
{
  "id": 101,
  "name": "Amit",
  "salary": 50000.0,
  "operation": "UPDATE"
}
```

Avro serializes the record's typed fields into bytes according to the writer schema. The JSON above illustrates the logical values, not the Avro wire bytes or an exact Debezium envelope.

Actual CDC records can include operation codes, before/after images, source positions, timestamps, and transaction metadata. Avro records can represent these structures. Parquet and ORC instead organize files for analytical column scans, making them a different fit from an individual event payload.

## 2. Compact binary representation

Avro binary records do not repeat JSON field names for every value. The schema supplies the structure needed to interpret the encoded bytes.

This can reduce per-message overhead, network traffic, and Kafka storage, and improve potential throughput compared with a verbose representation of the same records. The actual benefit depends on schema, values, serializer framing, batching, compression, and implementation; it is not a fixed size or speed advantage over every JSON/Protobuf configuration.

Binary encoding and compression are different mechanisms. Avro event serialization does not automatically imply a particular compression codec; Kafka batch compression and Avro object-container-file compression are separate concerns.

## 3. Compatible schema evolution

Assume an original writer record named EmployeeChange contains the event's first four fields. The evolved reader uses the same record name and compatible unchanged field types:

| Field | Original schema | Evolved schema |
| --- | --- | --- |
| id | int | int |
| name | string | string |
| salary | double | double |
| operation | string | string |
| department | Absent | ["null", "string"], default null |

An explicit evolved reader schema is:

```json
{
  "type": "record",
  "name": "EmployeeChange",
  "fields": [
    {"name": "id", "type": "int"},
    {"name": "name", "type": "string"},
    {"name": "salary", "type": "double"},
    {"name": "operation", "type": "string"},
    {"name": "department", "type": ["null", "string"], "default": null}
  ]
}
```

A consumer configured with this compatible reader schema can decode an older writer record and obtain NULL for department from the reader's default. This does not rewrite old Kafka messages. A reader field missing from the writer schema generally needs an appropriate default; declaring a field nullable by itself is not the same as supplying that default.

Compatibility has a direction:

| Compatibility goal | Reader/writer relationship |
| --- | --- |
| Backward | New reader can read older writer data |
| Forward | Old reader can read newer writer data |
| Full | Both directions are compatible |

The schema change, resolution rules, client behavior, and registry policy determine whether these goals hold. A registry's transitive policy can additionally check a broader version history. Avro does not make arbitrary incompatible type changes safe, and a successful schema registration alone does not test application business logic.

## 4. Schema Registry integration

[spark-reference:avro-registry-message-path]

A typical registry-backed flow is:

1. The producer's serializer registers or looks up the writer schema according to its configuration and compatibility policy.
2. The serializer encodes the record using Avro and adds the integration's schema-identification framing.
3. Kafka stores/transports the key/value bytes and headers. It does not inherently interpret Avro fields or perform schema resolution.
4. The consumer/deserializer identifies the writer schema, obtains it from the registry or a cache, and interprets the bytes.
5. If a reader schema is supplied, Avro resolves the writer data against that compatible reader schema.

The complete schema need not be included in every message. The identifier's placement is serializer-specific: common integrations use a payload prefix, while supported configurations can carry schema-identification metadata in headers. Producer and consumer must agree on the framing and schema lookup mechanism.

Schema/client caches can avoid a registry network call for every event. Registries still need operational design for availability, authorization, compatibility modes, subject naming, and schema/version retention.

Kafka keys and values may use separate schemas. A stable key contract and a deliberately evolving value contract help preserve intended partitioning and downstream processing semantics.

## 5. Language and platform interoperability

Avro has implementations across languages such as Java, Python, and C++, and can be used by Scala applications through compatible libraries. Producers and consumers can exchange typed records without sharing an in-memory object representation.

Interoperability still requires agreement on schema, logical-type mappings, wire framing, and client support. The file/message schema provides structure, while application contracts define the meaning of fields and operations.

## 6. Integration with CDC tools and analytical storage

Debezium/Kafka Connect integrations can use configured Avro converters and a schema registry. Spark Structured Streaming and Flink can consume Avro through compatible modules/integrations and schemas.

[spark-reference:avro-cdc-analytics]

This illustrative pipeline uses Avro for change-event exchange and Parquet for analytical storage. Debezium does not universally emit Avro without converter configuration, and a Kafka message's serializer framing must be handled correctly before feeding bytes to an Avro decoder.

Spark's processing layer must interpret insert/update/delete semantics, ordering/source positions, retries, and sink behavior. Merely decoding an event and writing Parquet does not automatically maintain a current-state table or provide end-to-end exactly-once effects. Use the intended table format and write/merge strategy when those semantics are required.

## 7. Interview-ready answer

> Avro is popular in Kafka and CDC because compact, typed record serialization suits individual events and complete change records. Its writer/reader schema resolution supports compatible evolution, such as a new reader supplying a default for a field absent from older messages.
>
> Schema Registry integrations centralize schema lookup, versions, and compatibility policy, usually identifying the writer schema without embedding the full schema in every message. The serializer defines that framing; Kafka itself transports bytes and headers.
>
> I configure producer/consumer contracts, converters, and schema management explicitly. Avro is useful for exchange, while curated analytical storage can use Parquet. Correct CDC application and sink guarantees remain processing concerns, and JSON/Protobuf are valid alternatives when they fit the requirements.

**Key takeaway:** Avro's value in Kafka/CDC comes from compact record encoding plus a managed, compatible schema contract—not automatic evolution or processing guarantees.
