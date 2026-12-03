# What are the differences among Parquet, ORC, and Avro?

Parquet, ORC, and Avro are open-source binary data formats. Parquet and ORC organize data by column for analytical reads; Avro serializes records and is commonly used for event exchange, ingestion, and full-record processing.

Their storage layout affects projection, compression opportunities, metadata-based skipping, and schema handling. There is no universally fastest format: the workload, codec, writer settings, file sizes, and engine matter.

## 1. Key differences

| Feature | Parquet | ORC | Avro |
| --- | --- | --- | --- |
| Storage organization | Columnar | Columnar | Row-oriented record serialization |
| Primary use | Analytics and data lakes | Analytics and data warehouses | Record exchange, ingestion, and event serialization |
| Read suitability | Selective analytical column reads | Selective analytical column reads | Full-record consumption and sequential record reads |
| Writing | Column encodings and page/row-group construction | Column encodings and stripe construction | Record encoding and, for container files, block writing |
| Compression | Column-specific encodings plus compression | Column-specific encodings plus compression | Container-block compression; efficiency depends on data/codec |
| Schema evolution | Compatible evolution depends on reader/table support | Compatible evolution depends on reader/table support | Defined writer/reader schema resolution rules |
| Predicate pushdown | Reader-supported filters and metadata-based skipping | Reader-supported filters and indexes/statistics | Reader-dependent filtering; no equivalent standard column-statistics layout |
| Column pruning | Can avoid unneeded column data | Can avoid unneeded column streams | Can skip unused fields during decoding; lacks equivalent physical column reads |
| Splittability | Readers can plan work around row groups | Readers can plan work around stripes | Object container files use blocks/sync markers to support splits |
| Internal structure | Row groups, column chunks, pages, metadata | Stripes, column streams, indexes, file tail | For container files: schema header, data blocks, sync markers |
| Common ecosystem | Spark, Athena, lakehouse engines | Hive, Spark, Trino | Kafka/CDC serializers and ingestion systems |
| Typical workload | OLAP projections and aggregates | OLAP projections and aggregates | Record-oriented processing and exchange |

These are capabilities and common fits, not benchmark results. In particular, Avro is not inherently uncompressed or guaranteed to produce larger files, and record-oriented writing does not guarantee that Avro always writes faster.

## 2. How do they store data?

Consider this dataset:

| ID | Name | Salary |
| --- | --- | --- |
| 1 | Amit | 50000 |
| 2 | Rahul | 60000 |
| 3 | Ravi | 70000 |

[spark-reference:columnar-vs-avro-records]

### Parquet and ORC: columnar layout

Values for a column are encoded together within a row group or stripe. This supports reading selected columns and applying encodings suited to similar values.

Parquet organizes a row group into column chunks containing pages. ORC organizes stripes into typed column streams with indexes and metadata. Their detailed layouts differ even though both are columnar.

Columnar does not mean every value for one column across an entire dataset must reside in one contiguous region. Files contain multiple groups/stripes, and a dataset contains multiple files.

### Avro: record-oriented layout

An Avro record serializes its fields together in schema-defined order. In an Avro object container file, records are placed into blocks that may be compressed; the file includes the writer schema and sync markers.

An individual Avro-encoded Kafka message is not necessarily an object container file. The surrounding serialization protocol determines how the writer schema is supplied or identified, often through a schema registry. Container-file splitting and block compression should not be assumed to describe each Kafka message.

## 3. Why does layout matter for an analytical query?

```sql
SELECT AVG(salary)
FROM employees;
```

For the sample, the average is 60000.

- Parquet/ORC readers can read the required salary column data and metadata while avoiding the unrelated ID and Name column data.
- An Avro reader scans the relevant row-oriented blocks. It may skip unused fields during decoding instead of constructing every field, but it cannot read only a separate physical salary column in the same way.

This makes columnar formats a strong fit for queries that use a small subset of many columns. Full-record consumers may gain less from that advantage.

For supported filters, Parquet/ORC statistics and indexes can also skip irrelevant data regions. Actual skipping depends on the reader, predicate, statistics, and data layout; pushdown support alone does not prove that bytes were skipped.

## 4. Compression and schema evolution need context

### Compression

Grouping similar column values often makes dictionary, run-length, delta, and other encodings effective. Parquet and ORC combine such encodings with compression codecs. Avro container files also support block compression.

Compare the same records, codecs, file sizes, ordering, and engine settings before claiming one format is smaller or faster. Codec and encoding support can vary by implementation.

### Schema evolution

Avro defines how a reader schema resolves data written with a writer schema. For example, an added reader field generally needs a default when old records lack that field; arbitrary incompatible type changes can still fail.

Parquet/ORC readers can support compatible schema changes, but the file format alone does not make every mixed-schema directory safe. Reader options, field identity, type compatibility, and table metadata determine the result. A rename or incompatible type change is not automatically resolved merely because the format supports some evolution.

Iceberg is a table format layered over data files, rather than a competing physical encoding. Its specification includes Parquet, ORC, and Avro representations; actual engine support and chosen table configuration still matter. Table-level schema management should be distinguished from ad hoc file-schema merging.

## 5. When should you use each?

| Scenario | Common starting choice | Why / qualification |
| --- | --- | --- |
| Spark analytical ETL output | Parquet | Broad engine support and columnar scans; benchmark the actual workload |
| Analytical data lake on S3 | Parquet | Common interoperability choice; align with consumers and table format |
| Hive-oriented analytical warehouse | ORC | Strong ecosystem integration and columnar optimizations |
| Kafka event serialization | Avro | Record serialization with a managed schema contract |
| CDC ingestion/exchange | Avro | Useful when producer/consumer schema resolution is required |
| Large analytical queries | Parquet or ORC | Selective reads, encodings, and metadata-based skipping |
| Compatible event-schema changes | Avro | Use explicit compatibility rules and tested consumer support |
| Iceberg data files | Parquet is commonly used | Choose supported table/engine formats; Iceberg is not limited conceptually to Parquet |

Avro is a common choice for streaming payloads, not a requirement of Spark Structured Streaming. Likewise, Hive integration does not make ORC mandatory, and Spark can process multiple formats within one pipeline.

A typical design uses Avro plus a schema contract for event exchange, then writes curated Parquet or ORC files under an analytical table format. Optimize the exchange and analytical stages for their respective access patterns.

## 6. Interview-ready answer

> Parquet and ORC are columnar formats optimized for analytical projections and aggregates. Parquet uses row groups, column chunks, and pages; ORC uses stripes and typed streams with indexes. Both can reduce reads through column selection and supported metadata-based skipping.
>
> Avro is record-oriented and is commonly used for serialization, streaming events, and CDC exchange. Its object container files store records in blocks with schema metadata and sync markers, while individual event messages can use a different framing protocol.
>
> Avro provides explicit reader/writer schema resolution, but compatibility rules still apply. Parquet/ORC evolution also depends on reader and table-layer support. I usually consider Parquet for interoperable analytical lakes, ORC for Hive-oriented analytics, and Avro for record exchange, then validate the choice against the actual engines and workload.

**Key takeaway:** Choose columnar formats for selective analytical reads and Avro for suitable record-exchange workloads. Compression, speed, and evolution behavior require workload and implementation context.
