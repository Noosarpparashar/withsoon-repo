# Does Parquet always read fewer bytes than Avro?

**No. Parquet enables selective reading, but does not guarantee lower I/O than Avro for every query.** The bytes actually fetched depend on required columns, usable skipping metadata, compression, file layout, and reader behavior.

This comparison concerns Parquet files and Avro Object Container Files containing equivalent records, rather than Avro-encoded Kafka messages.

## 1. When Parquet can read fewer bytes

**Column pruning:** Parquet readers can locate and read the required column chunks rather than fetching every column's data.

```sql
SELECT name, salary
FROM employees;
```

On a table with 100 columns, this query needs only name and salary, plus metadata. Avro stores fields together in records within blocks. Its reader may skip unused fields during decoding, but this does not provide the same separate physical column regions.

Required scan columns also include fields used by filters, joins, or other expressions, even when those fields are absent from the final SELECT list.

**Statistics-based skipping:** A supported filter can rule out Parquet row groups using usable statistics:

```sql
SELECT *
FROM employees
WHERE salary > 100000;
```

A group whose maximum salary is 90000 cannot match and can be skipped. A group spanning 50000–200000 remains a candidate, even if very few rows actually match. A selective result does not automatically mean few physical reads. Because this query uses SELECT *, it requests all output columns from retained data.

**Encoding and compression:** Column-specific encodings and compression can reduce stored bytes. Avro container blocks also support compression, so Parquet is not guaranteed to produce smaller files.

## 2. Selective columns versus full-record scans

[spark-reference:parquet-avro-read-workloads]

Assume the same records have 100 equally sized logical columns:

| Query pattern | Parquet reading opportunity | Avro reading pattern |
| --- | --- | --- |
| Select 2 columns | Read required column data and metadata | Traverse relevant record blocks; skip unused field decoding where supported |
| Select 50 columns | Read required column data and metadata | Traverse relevant record blocks |
| Select all columns and rows | No projection or row-skipping advantage | Scan complete records in relevant blocks |
| Apply a highly selective filter | Skip groups only when metadata and reader support can rule them out | Generally scan relevant blocks; filtering may reduce downstream rows |

Equal logical widths do not imply equal compressed sizes. Selecting 2 out of 100 columns does not guarantee exactly 2% of physical bytes, and selecting every column does not guarantee equal I/O between the formats.

## 3. When Parquet may not read fewer bytes

| Scenario | Why the advantage may diminish or disappear |
| --- | --- |
| All columns are required | Column pruning cannot exclude output columns |
| All rows are needed, or no groups can be excluded | Statistics-based row-group skipping offers no reduction |
| Very small files or datasets | Metadata and structural overhead can be significant relative to data |
| Broad, overlapping row-group statistics | A filter may retain every group despite returning few rows |
| Different codecs, levels, or encoding choices | Highly compressed Avro can be smaller than a particular Parquet representation |
| Missing, unusable, or unsupported skipping metadata | The reader cannot use that metadata to exclude groups; projection can still help |

These are reasons to measure, not guarantees that Avro wins. Parquet can still read fewer bytes during a full scan if its representation is smaller; the reverse is also possible.

## 4. How to verify in Spark

Compare equivalent datasets and queries under controlled cache, codec, file-size, and storage conditions. Keep the same rows, schema, and output requirements, and inspect required columns and pushed filters in the execution plan.

Measure scan/input bytes and, where available, storage-side bytes transferred and request counts. Distinguish compressed physical bytes from decoded data sizes and rows returned. Read-ahead, range-request coalescing, metadata reads, and caches can affect actual I/O.

PushedFilters alone does not prove that data was skipped. Likewise, a smaller file or fewer bytes read does not guarantee a faster job: request latency, decoding CPU, scheduling, and downstream shuffles also matter.

## 5. Interview-ready answer

> No, Parquet does not always read fewer bytes than Avro. It often reduces analytical I/O through physical column selection, usable statistics-based skipping, and effective encoding and compression.
>
> If a query needs all columns and all rows, those selective-reading advantages can disappear. Small-file overhead, data distribution, reader behavior, and codec choices can also make Avro read comparable or fewer bytes.
>
> I compare actual scan and storage I/O for the same workload rather than infer savings from the format or number of selected columns alone.

**Key takeaway:** Columnar storage creates opportunities to avoid reads; the workload and implementation determine the actual savings.
