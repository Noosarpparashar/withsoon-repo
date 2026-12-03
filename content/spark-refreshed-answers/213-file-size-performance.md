# How does file size affect performance?

File size affects metadata work, file-opening costs, scan parallelism, compression opportunities, scheduling, and maintenance. **The objective is efficient reads with enough balanced work to use the cluster—not simply the largest or smallest files.**

Physical file size, internal row groups or stripes, and Spark task input sizes are separate controls.

## 1. Problems with small files

Thousands or millions of tiny files can introduce:

- **Metadata overhead:** File discovery, metadata retrieval, and scan planning take time.
- **File-opening overhead:** Each object still requires access even when several files share one scan task.
- **Scheduling overhead:** Too many tiny scan partitions can produce short tasks dominated by overhead. Spark can combine multiple small files into one input partition, so one file does not necessarily mean one task.
- **Encoding and compression overhead:** Tiny files or internal units may amortize metadata and dictionaries poorly. Combining files does not automatically improve compression if their internal encoding units remain unchanged.
- **Object-store requests:** More objects can increase request counts, latency, and request-related costs, depending on the storage service and access method.
- **Driver memory pressure:** Large file listings and scan-planning metadata consume driver resources.

Grouping small files into scan tasks reduces scheduling overhead but does not physically compact them or eliminate their individual access costs.

## 2. Problems with very large files

Large files can limit parallelism when they offer too few independent splits for the reader. Long tasks also increase straggler and task-retry costs when too much data is assigned to each task. Large files can make later rewrites and compaction more expensive.

However, **a large file does not necessarily produce one task**. Parquet row groups, ORC stripes, and Avro container blocks provide boundaries that compatible readers can use for splitting. Support depends on the format, reader, and any enclosing compression or packaging.

Memory pressure depends on decoded records, internal units, operators, and concurrent tasks—not file size alone. A multi-gigabyte splittable file need not be loaded entirely into RAM, and retrying a scan task need not reread the whole file.

## 3. Example: the same 100 GB of stored data

[spark-reference:file-size-performance-comparison]

The middle layout illustrates a candidate to benchmark, not a guaranteed optimum. Ten large files may still provide substantial parallelism if each contains many usable split units. Conversely, hundreds of files may provide little useful work after pruning or when internal units are poorly sized.

## 4. Starting file-size targets

These ranges are illustrative benchmark candidates for physical analytical data files, not mandatory format limits or universal Spark defaults:

| Workload | Candidate starting target |
| --- | --- |
| Spark batch output | 128–512 MiB, then measure read and write behavior |
| Parquet analytical data lake | 128–512 MiB, with separately tuned row groups |
| ORC analytical warehouse | 128–512 MiB, with separately tuned stripes |
| Large Iceberg data files | Consider 256–512 MiB; the documented default target is 512 MiB |
| Large sequential analytical scans | Test 512 MiB–1 GiB when enough scan parallelism remains |

Iceberg's target is approximate, not an exact output-size guarantee. Different engines and workloads may justify smaller or larger targets. Tiny storage partitions or small streaming batches may not contain enough data to reach a chosen target without later compaction.

## 5. File size versus Spark partition size

A 1 GiB Parquet file with multiple suitable row groups can be read by multiple tasks. The exact task count is not simply file bytes divided by a configured number.

```ini
spark.sql.files.maxPartitionBytes=134217728
```

This upstream Spark default is 128 MiB, often labeled 128 MB in documentation. It controls file-scan partition planning, together with other settings and reader constraints. Spark also considers estimated file-open cost when packing small files.

It does not create 128 MiB output files, split an indivisible storage unit into arbitrary pieces, set shuffle partition sizes, or impose a per-task RAM limit.

| Concept | Meaning |
| --- | --- |
| Physical file size | Bytes stored in an individual file or object |
| Parquet row group | A subset of rows organized into column chunks |
| ORC stripe | A subset of rows with column streams and associated indexes/metadata |
| Avro container block | Encoded records with block framing and a sync marker |
| Spark scan partition | Planned file ranges or grouped files assigned to a scan task |

Output partitioning, writer settings, and compaction affect physical file layout. Repartitioning can balance write work at shuffle cost; coalescing can reduce tasks cheaply but may limit parallelism. Neither alone guarantees an exact file count or byte size, especially with partitioned writes.

## 6. How to choose in production

Measure file-size distribution, planning time, storage requests, scan bytes, task durations, and task balance. Compare representative selective queries and full scans under similar cache and resource conditions. Check internal row-group/stripe sizes alongside physical file sizes.

Compact small files when their overhead is significant, preserve enough independent scan work, and validate actual output rather than only the requested target.

## 7. Interview-ready answer

> Small files increase metadata, file-opening, scheduling, and storage-request overhead. Very large files can limit parallelism when they contain too few usable splits, but splittable formats allow multiple tasks to read one file.
>
> I often start benchmarking analytical files around 128–512 MiB, then adjust for query patterns, internal storage units, cluster capacity, and maintenance costs. I keep physical file size separate from Spark scan partition size and task memory usage.
>
> The goal is to reduce overhead while retaining balanced parallelism, and I use compaction and measured output sizes to maintain that balance.

**Key takeaway:** Tune file layout and scan planning together; file count alone does not determine task count or performance.
