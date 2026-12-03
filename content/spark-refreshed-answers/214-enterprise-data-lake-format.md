# Which format would you select for a new enterprise data lake?

For a new enterprise analytical data lake, **I would generally start with Parquet data files managed as Apache Iceberg tables**, provided the intended readers, writers, and catalog support the required features.

Parquet supplies efficient analytical storage. Iceberg supplies table metadata, snapshots, and coordinated changes. This is a strong starting architecture, rather than a universal choice for every organization or every raw dataset.

## 1. Why choose Parquet?

- **Columnar storage and column pruning:** Read required column data instead of every field in each record.
- **Encoding and compression:** Reduce stored and transferred bytes when the data and configuration are suitable.
- **Statistics-based skipping:** Compatible readers can skip row groups that cannot satisfy supported predicates.
- **Vectorized reading:** Eligible engines and execution paths can process column batches efficiently.
- **Broad analytical support:** Available across Spark and many SQL, streaming, and lakehouse integrations; validate exact types and features across the intended engine versions.
- **Compatible schema changes:** Readers can handle supported file-schema differences, while the table layer manages field identity and schema changes.
- **Parallel reads:** Row groups provide splitting opportunities for compatible distributed readers.
- **Object-store use:** Suitable for analytical files on S3, ADLS, or GCS with appropriate storage connectors.

These features create opportunities for efficient analytics; they do not guarantee the best compression, lowest I/O, or fastest query for every workload.

## 2. Why add Iceberg?

An ordinary directory of Parquet files does not define which files belong to a committed table version. Iceberg tracks that membership through metadata and snapshots, and compatible catalog implementations coordinate atomic commits.

| Enterprise requirement | Plain Parquet files alone | Parquet data managed by Iceberg |
| --- | --- | --- |
| Efficient columnar storage | Yes | Yes, through Parquet data files |
| ACID table changes | No table transaction protocol | Atomic table commits and consistent snapshot reads through supported integrations |
| Schema management | File schemas and reader-dependent handling | Field-ID-based evolution with supported changes |
| Time travel | No table history protocol | Queries against retained snapshots, where the engine supports them |
| Snapshot management | No native table snapshots | Metadata tracks table snapshots and their files |
| Concurrent writes | No table-level coordination | Optimistic concurrency with conflict validation and retries/failures |
| Partition evolution | Requires external management | New partition specifications can coexist with older layouts |
| Hidden partitioning | No native table abstraction | Partition transforms managed by the table; supported engines prune using source-column filters |
| Record updates and deletes | Requires external processing | Supported operations depend on table version and engine/connector capabilities |
| Table metadata | Individual file metadata | Schemas, partition specifications, snapshots, manifests, and file membership |

These guarantees require writes through the Iceberg table protocol and a correctly configured catalog. Directly editing or deleting underlying Parquet files bypasses that coordination. Table-level transactions do not automatically imply atomic transactions across unrelated tables or an entire pipeline.

Iceberg can manage other supported data formats too. Parquet is the physical data-file choice in this design, not a synonym for Iceberg.

## 3. Example enterprise architecture

[spark-reference:enterprise-parquet-iceberg-lake]

The diagram shows an AWS-oriented deployment: S3 holds data and Iceberg metadata files, while AWS Glue Data Catalog provides table discovery and catalog commit coordination through its Iceberg integration.

Glue Data Catalog is separate from the AWS Glue compute service. EMR and Glue can provide managed Spark execution; they are deployment platforms rather than additional file formats.

Kafka and Debezium are optional ingestion choices for events/CDC, not requirements for batch files or APIs. Avro or JSON may suit ingestion while curated analytical tables use Parquet. BI and ML consumers access tables through supported engines/connectors.

## 4. Starting storage and operational choices

| Parameter | Starting choice to validate |
| --- | --- |
| Analytical data files | Parquet, with compatible type/timestamp conventions |
| Table format | Iceberg, using a version supported by all required readers and writers |
| Compression codec | Benchmark supported Zstandard and Snappy configurations |
| Target data-file size | Test 256–512 MiB; actual sizes depend on writer, partitions, and batch volume |
| Partitioning | Choose transforms from query filters and data volume; avoid unnecessarily tiny partitions |
| Schema management | Govern supported Iceberg schema changes and downstream contracts |
| Catalog | Glue Data Catalog for a suitable AWS deployment, or another compatible catalog such as a REST catalog |
| Maintenance | Monitor file layout; compact/rewrite as needed and expire snapshots according to retention requirements |

Time travel only remains available for retained snapshots and their required files. Snapshot expiration and orphan cleanup need deliberate retention settings; compaction should use table-aware operations. The table format does not replace access control, encryption, data-quality checks, lineage governance, or recovery planning.

Before standardizing, test representative reads, joins, writes, updates/deletes, schema changes, and concurrent commits across the exact engine/catalog combination. Open formats improve interoperability, but do not make every engine support every feature identically.

## 5. When would I choose differently?

| Scenario | Alternative or qualification |
| --- | --- |
| Hive-centric warehouse with a measured ORC advantage | Consider ORC with the intended table and engine integration |
| Kafka and CDC event exchange | Consider Avro with an agreed schema/serialization contract |
| Raw source retention and replay | Preserve original source data and necessary metadata |
| Human-readable exchange | JSON or CSV when their semantics and overhead are acceptable |
| Existing supported lakehouse standard | Evaluate the established table format, such as Delta Lake or Hudi, against migration and feature requirements |
| General enterprise analytical storage | Parquet plus an appropriate table layer remains a strong starting point |

## 6. Interview-ready answer

> I would generally choose Parquet for analytical data files and Apache Iceberg for table management. Parquet offers column selection, effective encoding/compression, statistics-based skipping, and broad analytical support.
>
> Iceberg adds atomic table commits, consistent snapshots, compatible schema and partition evolution, and supported update/delete and time-travel operations. I would validate those features across the intended engines, table version, and catalog.
>
> On AWS, S3 with Glue Data Catalog can be a suitable deployment. I would benchmark layout and codecs, define retention and maintenance, and keep ingestion formats and raw retention separate from the curated analytical table design.

**Key takeaway:** Choose the file format, table format, catalog, and operating practices together, based on the enterprise's consumers and required guarantees.
