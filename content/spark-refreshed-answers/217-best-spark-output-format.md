# What output format is best for Spark workloads?

**Parquet is a strong default file format for Spark analytical output.** It combines columnar storage, schema metadata, effective encoding/compression, and broad analytical reader support.

The best choice still depends on downstream readers, access patterns, update requirements, and delivery contracts. For managed production tables, choose a table format as well as a physical data-file format.

## 1. Why Parquet is often preferred

| Feature | Benefit and qualification |
| --- | --- |
| Columnar storage | Compatible readers can avoid unneeded column data during analytical scans |
| Predicate pushdown and skipping | Supported filters and usable statistics can exclude irrelevant row groups; pushdown alone does not prove bytes were skipped |
| Encoding and compression | Suitable column-value patterns and codecs can reduce storage and transfer costs |
| Vectorized reading | Eligible Spark readers process column batches efficiently |
| Schema metadata | Preserves names, types, and nested structure; timestamp/decimal interpretation and read-time nullability still need validation |
| Splittability | Row groups offer parallel-read opportunities without requiring one task per file |
| Ecosystem support | Many readers, including Spark, Trino, Hive, and Athena, support Parquet through compatible integrations |

These properties primarily improve later reads. They do not guarantee the fastest write, smallest file, or lowest query cost for every workload.

## 2. Compare file formats by the consumption pattern

| Feature | Parquet | ORC | Avro container files | CSV | JSON |
| --- | --- | --- | --- | --- | --- |
| Storage model | Binary columnar | Binary columnar | Binary records in blocks | Delimited text records | Text records, often nested |
| Encoding/compression | Column encodings plus codecs | Column encodings plus codecs | Record encoding plus block codecs | Supported codecs; no column encodings | Supported codecs; no column encodings |
| Analytical fit | Often strong for selective column scans | Often strong with suitable readers | Suits full-record access; fewer physical projection opportunities | Parsing overhead; useful for agreed exports | Parsing and repeated-field overhead; useful for semi-structured exchange |
| Physical column selection | Supported | Supported | No separate column regions | No separate column regions | No separate column regions |
| Embedded schema | File metadata | File metadata | Writer schema in container header | No standard typed schema; header may name columns | No standard declared typed schema; field names are present |
| Human-readable data bytes | No | No | No | Yes when uncompressed | Yes when uncompressed |
| Typical use | Analytical files and data lakes | Analytical warehouses | Record exchange and stored event records | Flat exports | Logs and JSON-based exchange |

This is a workload comparison, not a universal performance or compression ranking. CSV and JSON can be compressed by Spark writers; they do not require an external compression tool. Reader-side field projection is also different from avoiding physical column regions in a columnar file.

The Avro schema entry above applies to Object Container Files. Kafka Avro messages often reference a separately stored schema instead of embedding it. Likewise, Spark's JSON file writer produces files; it does not itself send API requests.

## 3. File format versus table format

[spark-reference:spark-output-format-choice]

Iceberg, Delta Lake, and Hudi define table metadata and read/write protocols beyond an ordinary directory of files:

Plain Parquet does not itself coordinate atomic table changes across files, identify the currently active file set, manage table snapshots/time travel, or implement concurrent row updates and deletes. File-schema metadata is also different from governed table-level schema evolution.

| Table format | Common reason to evaluate it |
| --- | --- |
| Apache Iceberg | Snapshot-based tables and multi-engine analytics with compatible catalogs and connectors |
| Delta Lake | Transactional lakehouse tables with strong Spark integration and supported downstream readers |
| Apache Hudi | Upserts, incremental consumption, and ingestion-oriented table services, with deliberate table/query-type choices |

Their features overlap. Transactions, schema evolution, time travel, updates/deletes, and incremental queries depend on the chosen format, version, engine, configuration, and retention policy.

Parquet-backed deployments are common, but their layouts are not identical. Iceberg also specifies Avro and ORC data-file support, subject to engine integration. Delta uses Parquet data files with its transaction log. Hudi Merge-on-Read can combine base files with update log files, so reading only its base files may omit recent changes.

Use the appropriate table reader and writer. Writing plain Parquet into a table's storage directory does not make a valid table commit or register those files in its metadata.

## 4. Writing Parquet output

These are independent batch and streaming examples. Assume each input already has event_date at the intended date granularity. The streaming input must also support Append output; an arbitrary running aggregate cannot simply be written to the file sink in Append mode.

### Batch files

```python
(
    df.write
    .format("parquet")
    .option("compression", "snappy")
    .partitionBy("event_date")
    .mode("append")
    .save("/data/transactions_batch/")
)
```

The path is an output directory, normally containing multiple files and event_date partition directories. partitionBy controls storage layout; it is not a promise of one file per date or an exact file size. Plain append also does not deduplicate repeated delivery.

### Structured Streaming files

Assume stream_df is a streaming DataFrame with an Append-compatible query:

```python
query = (
    stream_df.writeStream
    .format("parquet")
    .outputMode("append")
    .option("compression", "snappy")
    .option("checkpointLocation", "/checkpoints/transactions_stream/")
    .partitionBy("event_date")
    .start("/data/transactions_stream/")
)
query.awaitTermination()
```

For distributed production use, replace the illustrative paths with suitable shared output storage and a durable, query-specific checkpoint. Resume a compatible query with its existing checkpoint and output path. Spark's standard file sink uses checkpoint-aware commits and file-sink metadata; this does not add general row updates, table snapshots, or arbitrary multi-writer transactions.

Use a reader that honors the file sink's committed-file metadata. This example keeps batch and streaming output paths separate; independently appending files into the same location is not a shared transaction protocol.

### Managed table output

For an existing Iceberg table with a configured compatible catalog, write through its table integration instead:

```python
df.writeTo("lake.analytics.transactions").append()
```

The table's configuration and supported writer options then govern file format, codec, partitioning, and commit behavior. This example assumes the table already exists; it does not configure the catalog or create the table.

## 5. Production best practices

- Benchmark supported Snappy and Zstandard settings. Snappy is Spark's documented default for plain Parquet writes; Zstandard can offer attractive compression/CPU trade-offs rather than a guaranteed win.
- Test physical file targets around 128–512 MiB where appropriate, then measure actual size distribution and scan behavior. This is a starting range, not an enforced Spark output-size default.
- Choose partitions from query filters and data volume. High-cardinality layouts can create excessive tiny files; even date partitioning can be too granular for sparse data.
- Control write parallelism and skew, and compact small files when needed. Avoid a general coalesce(1) pattern for large output.
- Validate schema, row counts, identity/uniqueness requirements, and retry/commit semantics with the actual consumers. Use table-aware maintenance for managed tables.

## 6. Quick selection guide

| Requirement | Starting choice |
| --- | --- |
| Batch analytical files | Parquet |
| Large-scale analytical queries | Benchmark Parquet and ORC with the actual readers and query patterns |
| Structured Streaming to a data lake | Parquet for an Append-compatible file sink, or a supported managed-table sink |
| Kafka event serialization | Avro, Protobuf, or another agreed serializer/schema contract |
| External-system exchange | CSV or JSON when the consumer accepts the schema, framing, null, and delivery conventions |
| Hive-centric analytics | Benchmark ORC and Parquet with the intended engine |
| Enterprise lakehouse tables | Evaluate Iceberg, Delta Lake, or Hudi, commonly with Parquet data files |
| Frequent updates or CDC application | A table format whose update, ordering, and incremental-read semantics fit the pipeline |

## 7. Interview-ready answer

> I generally choose Parquet for Spark analytical files because columnar storage, encoding/compression, schema metadata, and supported selective/vectorized readers make it a strong fit for later analytics.
>
> When the output is a managed table needing coordinated commits, updates, snapshots, or schema management, I evaluate Iceberg, Delta Lake, or Hudi and write through its supported table protocol.
>
> I use Avro, JSON, CSV, or ORC when the downstream contract or measured workload favors them. I validate codec, layout, file sizes, and correctness rather than assume that choosing Parquet alone optimizes the output.

**Key takeaway:** Select output for its consumers and lifecycle: analytical file layout and table-level guarantees are separate decisions.
