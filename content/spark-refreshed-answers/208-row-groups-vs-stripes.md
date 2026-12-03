# What is the difference between Parquet row groups and ORC stripes?

Both organize subsets of a file's rows in a columnar layout. A Parquet row group contains column chunks divided into pages. An ORC stripe contains column-oriented index/data streams and a stripe footer.

Their internal organization, metadata, encoding/compression boundaries, and available skipping information differ. Neither unit is the same thing as a Spark execution partition.

## 1. Parquet row groups

A row group is a logical horizontal grouping of rows, with values organized by column within that group:

File → Row groups → Column chunks → Pages.

Its main components are:

- Column chunks: The data for individual physical columns within that row group.
- Pages: Smaller units within column chunks used for encoding/compression; several page kinds can occur.
- Statistics: Metadata such as min/max and null counts, when available, can help a compatible reader skip irrelevant data.

The file footer describes the row groups and their column chunks. Page headers are stored with pages; optional page indexes and Bloom filters provide additional information when written and supported by the reader. Metadata is therefore not all stored in one place.

A reader can use row-group boundaries to divide work, locate required columns, and apply supported statistics-based filtering. It still needs the relevant file metadata and decoding context; a row group is not a standalone Parquet file.

## 2. ORC stripes

A stripe groups complete rows and stores their fields in columnar streams:

File → Stripes → Index streams, data streams, and stripe footer.

Its main components are:

- Index streams: Row-index statistics, stream positions, and optional Bloom-filter information when present.
- Data streams: Typed encoded values and related information such as null presence, lengths, or dictionaries, according to the column's encoding.
- Stripe footer: Describes column encodings and the streams needed to locate/decode stripe contents.

ORC also has file-level metadata, a footer, and a postscript. A stripe can be read with its own bytes plus the required file metadata; it is not a standalone ORC file.

The ORC Java writer's default row-index stride is 10,000 rows. When indexes are enabled, this allows statistics/positions for subsets of rows within a stripe. It is a configurable row count, not a byte size or a requirement of every ORC file.

An ORC indexed row group is a subset within a stripe. It should not be equated with a Parquet row group just because both use the term row group.

[spark-reference:orc-parquet-structure]

## 3. Key differences

| Feature | Parquet row group | ORC stripe |
| --- | --- | --- |
| Storage orientation | Columnar within a subset of rows | Columnar within a subset of rows |
| Internal structure | Column chunks containing pages | Index streams, data streams, and stripe footer |
| Example writer target | Parquet Java default: 128 MiB row group | ORC Java default: 64 MiB stripe |
| Compression boundary | Data/dictionary page payloads | Compression chunks within streams |
| Metadata | File footer describes groups/chunks; page metadata and optional indexes also exist | Stripe footer plus file-level metadata/footer/postscript |
| Finer-grained indexing | Optional page indexes, subject to writer/reader support | Row indexes within stripes when enabled and used |
| Bloom filters | Optional | Optional |
| Predicate-based skipping | Requires suitable statistics, predicates, and reader support | Requires suitable statistics/indexes, predicates, and reader support |
| Parallel reads | Boundaries can inform reader/input splitting | Boundaries can inform reader/input splitting |
| Independent access | Reader can address a group with required file/decoding metadata | Reader can address a stripe with required file/decoding metadata |

The size figures are examples from particular writer libraries, not universal format defaults. They are targets rather than guarantees of exact compressed bytes on disk. Engine overrides, buffering, row sizes, compression, and writer memory behavior affect actual units.

Do not infer a compressed-size ratio of two-to-one from the example targets. Compare actual metadata and file sizes for the writers/configurations in use.

## 4. Impact of larger or smaller storage units

| Aspect | Larger row groups/stripes | Smaller row groups/stripes |
| --- | --- | --- |
| Encoding/compression opportunities | More values may improve dictionary/repetition opportunities | Less context may reduce those opportunities |
| Metadata overhead | Fewer top-level units can reduce per-unit overhead | More units can increase metadata/index overhead |
| Sequential scans | Can support larger sequential reads | May create more boundaries and seek/request overhead |
| Buffering/memory | Can increase writer buffering or reader working-set pressure | May reduce some working sets, depending on the reader |
| Skipping/parallelism opportunities | Can be coarser at this unit level | Can offer finer boundaries, if the reader uses them |

These are tendencies, not guaranteed outcomes. Smaller row groups or stripes do not automatically create more concurrent Spark tasks. Optional page/row indexes may allow skipping inside a larger unit, and readers can combine adjacent requests.

Unit size does not mean every task loads the entire decoded unit into memory. Selected columns, batch decoding, buffers, and operator behavior determine working memory. Page size, ORC compression-chunk size, and row-index stride are additional controls with their own trade-offs.

## 5. Storage units versus Spark partitions

A file may contain multiple row groups or stripes. Spark's input planner creates scan partitions from file splits, file sizes, format/reader capabilities, and scan settings. It can combine small files and assign multiple storage units to a task, or schedule splits that select the appropriate units.

Therefore, eight row groups do not guarantee eight Spark partitions, tasks, or concurrently running cores. Inspect the actual scan plan and Spark UI.

Settings such as parquet.block.size and orc.stripe.size describe writer layout targets. Spark's spark.sql.files.maxPartitionBytes concerns file-scan planning, while spark.sql.shuffle.partitions concerns shuffle distribution. They control different parts of execution/storage and should not be treated as interchangeable sizes.

## 6. Interview-ready answer

> Parquet row groups and ORC stripes both group subsets of rows while storing fields in a columnar layout. A Parquet row group contains column chunks divided into pages. An ORC stripe contains index streams, column data streams, and a stripe footer, with additional file-level metadata.
>
> ORC can use row indexes within a stripe for finer skipping. Parquet uses row-group statistics and can also have optional page indexes and Bloom filters. Actual skipping depends on metadata and reader support.
>
> Their sizes are configurable writer targets, not fixed format requirements. Larger or smaller units trade compression, buffering, metadata, and scan granularity. Neither maps one-to-one to a Spark partition or task.

**Key takeaway:** Row groups and stripes play similar roles in columnar storage, but their internal streams/pages, indexing, and metadata differ. Tune them separately from Spark task partitioning.
