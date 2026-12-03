# When should each format be used?

Choose Parquet, ORC, or Avro according to the access pattern, consumer engines, schema contract, and operational requirements. A pipeline can use different formats at different stages: record exchange and analytical storage solve different problems.

## 1. Parquet: analytical workloads and data lakes

Consider Parquet when:

- Queries access only a subset of columns from large datasets.
- Spark batch processing or ETL produces data for analytical consumers.
- Building analytical lakes on S3, ADLS, or GCS with compatible query engines.
- Filtering, aggregation, and reporting are common workloads.
- Column pruning, supported predicate pushdown/data skipping, and efficient encodings matter.
- Using Parquet-backed lakehouse tables, such as Delta Lake or a compatible Iceberg configuration.

**Example:** Store billions of historical transactions for reporting where queries frequently need only transaction date, amount, and customer ID. A columnar reader can avoid unrelated column data.

Parquet is a common interoperability choice, not a requirement for every Spark ETL job. Object storage itself does not mandate a format. Actual skipping depends on the predicates, reader, metadata, and file layout.

## 2. ORC: Hive-oriented warehousing and SQL analytics

Consider ORC when:

- The existing data warehouse and its consumers are optimized for ORC.
- Working in a Hive-oriented analytical environment.
- Large SQL scans, filters, and aggregations dominate the workload.
- ORC's typed encodings, internal indexes, and supported data skipping are valuable for the actual queries.
- Representative benchmarks and platform standards justify ORC over another supported format.

**Example:** Historical sales records in a Hive-oriented warehouse serving business-intelligence queries and reports.

ORC is also usable outside Hive, including Spark and other compatible engines. It is not universally faster or smaller than Parquet; compare equivalent data, compression, layout, reader versions, and queries.

## 3. Avro: record-oriented exchange and events

Consider Avro when:

- Kafka event pipelines use Avro serializers and a managed schema contract.
- Implementing CDC where producers and consumers exchange complete change records.
- Complete records are the natural unit of processing rather than a few projected columns.
- Writer/reader schema resolution is needed for compatible schema changes.
- Structured records must move between compatible applications and programming languages.
- Record serialization/deserialization is more important than columnar analytical scans.

**Example:** Debezium captures PostgreSQL or MySQL changes, and a configured Avro converter serializes change events for Kafka consumers using a schema registry.

Avro is a choice for that integration, not an automatic property of Debezium, Kafka, or streaming. Configure compatible converters/serializers, schema lookup, and compatibility rules. Schema evolution still has constraints; changing to an incompatible type does not become safe simply because the payload uses Avro.

Individual Avro messages and Avro object container files are different representations. Container-file block compression and splitting do not describe every Kafka message.

## 4. Example data-engineering pipeline

[spark-reference:format-selection-pipeline]

The example uses Avro for CDC exchange, Spark for validation/transformation, and columnar output for analytics. Spark may write Parquet to an S3 analytical lake, ORC for a warehouse that benefits from it, or both if there is a justified requirement.

The outputs are alternatives or deliberate branches, not a mandatory Parquet-to-ORC conversion chain. Hive can query compatible Parquet tables directly; a separate ORC copy adds storage, processing, and synchronization costs and should have a concrete benefit.

### Keep file formats and table formats distinct

Parquet and ORC encode files. Table formats add metadata and semantics such as snapshots, atomic commits, schema management, and supported updates/deletes.

Delta Lake uses Parquet data files plus its transaction-log protocol. Iceberg supports multiple physical formats, subject to the chosen engine and table configuration. Do not assume that every table format accepts arbitrary Parquet, ORC, and Avro files interchangeably.

CDC delivery also does not automatically apply updates/deletes to an analytical table. The processing layer must interpret change records and use the intended table-write/merge semantics.

## 5. Interview summary

| Requirement | Common starting choice |
| --- | --- |
| Spark-based analytical ETL output | Parquet |
| Interoperable analytical data lake | Parquet |
| Hive-oriented warehouse optimized for ORC | ORC |
| Kafka/CDC integration with an Avro contract | Avro |
| Complete-record data exchange | Avro |
| Large analytical queries | Parquet or ORC |
| Selective column access | Parquet or ORC |
| Writer/reader schema resolution for records | Avro |

These are starting choices, not guarantees of optimal performance. Validate schema compatibility, consumer support, write cost, scan bytes/CPU, file sizes, and maintenance needs using representative data and queries.

## 6. Interview-ready answer

> I choose Parquet for many analytical Spark/lake workloads, especially when queries project a few columns and multiple engines need to read the data. I consider ORC for Hive-oriented analytics or an existing ORC-optimized platform, and validate the choice with realistic queries.
>
> I use Avro when complete-record exchange, event serialization, CDC, and compatible writer/reader schema resolution are central. Kafka and Debezium still need the appropriate serializer/converter and schema-management configuration.
>
> A practical pipeline can exchange Avro events, process them with Spark, and store curated Parquet or ORC tables. Conversion between both columnar formats is optional, and table-level transactions/evolution come from the table format rather than the file extension alone.

**Key takeaway:** Match the format to the stage's access pattern and ecosystem. Avro often fits record exchange; Parquet and ORC fit analytical storage, with the final choice validated against actual requirements.
