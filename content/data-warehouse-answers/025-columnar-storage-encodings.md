# Why do data warehouses use columnar storage instead of row-oriented storage?

Data warehouses primarily use **columnar storage because analytical workloads typically process a large number of records but require only a small subset of columns**.

Traditional transactional databases, such as PostgreSQL, MySQL, and Oracle, generally use row-oriented storage for their conventional tables because transactional workloads frequently retrieve, insert, or update individual records.

Modern analytical systems such as Amazon Redshift, Snowflake, BigQuery, ClickHouse, and columnar file formats such as Apache Parquet and ORC use column-oriented storage to improve analytical query performance, compression, storage efficiency, and CPU utilization.

The fundamental difference is:

- **Row-oriented storage:** Optimized for accessing individual records.
- **Column-oriented storage:** Optimized for accessing individual attributes across millions or billions of records.

## 1. How are records stored in each architecture?

Consider an `orders` table. The amount values in the examples use a common reporting unit; platform-specific snippets are separate illustrations rather than one portable script.

| order_id | customer_id | country | product | amount |
| -------- | ----------- | ------- | ------- | ------ |
| 101      | 1001        | India   | Laptop  | 60000  |
| 102      | 1002        | India   | Mobile  | 25000  |
| 103      | 1003        | USA     | Laptop  | 80000  |
| 104      | 1004        | India   | Tablet  | 30000  |
| 105      | 1005        | USA     | Mobile  | 40000  |

### 1.1 Row-oriented storage

In row-oriented storage, all the columns belonging to a single record are stored together.

The conceptual physical representation is:

```text
[101, 1001, India, Laptop, 60000]
[102, 1002, India, Mobile, 25000]
[103, 1003, USA, Laptop, 80000]
[104, 1004, India, Tablet, 30000]
[105, 1005, USA, Mobile, 40000]
```

#### Row-oriented physical layout

[data-warehouse-diagram:columnar-row-layout]

Suppose we execute:

```sql
SELECT *
FROM orders
WHERE order_id = 103;
```

If an appropriate index exists, the database can locate the record and retrieve all its attributes from the relevant storage pages.

This is efficient for transactional operations such as retrieving customer details, updating an order, processing payments, or inserting new transactions.

### 1.2 Column-oriented storage

In column-oriented storage, values belonging to the same column are stored together within storage segments.

```text
order_id:
[101, 102, 103, 104, 105]

customer_id:
[1001, 1002, 1003, 1004, 1005]

country:
[India, India, USA, India, USA]

product:
[Laptop, Mobile, Laptop, Tablet, Mobile]

amount:
[60000, 25000, 80000, 30000, 40000]
```

#### Column-oriented physical layout

[data-warehouse-diagram:columnar-column-layout]

Suppose we execute:

```sql
SELECT SUM(amount)
FROM orders;
```

The storage engine only needs to read the `amount` column rather than all five columns.

```text
60000 + 25000 + 80000 + 30000 + 40000

Result: 235000
```

This is the primary advantage of columnar storage.

In production, columnar databases do not necessarily maintain one continuous file for each column across the entire table. Tables are generally divided into blocks, row groups, stripes, parts, or micro-partitions, with column values stored separately within those units.

## 2. Row-oriented vs column-oriented storage

| Feature                         | Row-oriented                           | Column-oriented                    |
| ------------------------------- | -------------------------------------- | ---------------------------------- |
| Storage organization            | Record by record                       | Column by column within segments   |
| Primary workload                | OLTP                                   | OLAP                               |
| Single-record retrieval         | Generally excellent                    | Generally less efficient           |
| Bulk analytical queries         | Less efficient                         | Excellent                          |
| Column projection               | Limited physical I/O savings           | Excellent                          |
| Compression                     | Moderate to good                       | Generally high                     |
| Point updates                   | Efficient                              | Often expensive                    |
| Bulk inserts                    | Supported                              | Generally efficient                |
| Aggregations                    | Less efficient for wide-table scans    | Highly efficient                   |
| CPU cache utilization for scans | Generally lower                        | Generally higher                   |
| Vectorized processing           | Possible                               | Particularly well suited           |
| Typical systems                 | PostgreSQL, MySQL                      | Redshift, Snowflake, BigQuery      |
| Typical applications            | Banking transactions, order processing | Reporting, BI, financial analytics |

Neither storage architecture is universally superior. The correct choice depends on the workload.

## 3. Why does columnar storage improve analytical query performance?

There are six major reasons:

1. Reduced disk I/O through column pruning.
2. Better data compression.
3. Improved CPU cache utilization.
4. Vectorized query execution.
5. Predicate pushdown and block pruning.
6. Late materialization of records.

### 3.1 Reduced disk I/O through column pruning

Consider an enterprise transaction table containing:

- 1 billion records.
- 100 columns.
- Average column size of 8 bytes.
- Total uncompressed table size of 800 GB.

A financial analyst executes:

```sql
SELECT
    customer_country,
    SUM(transaction_amount)
FROM transactions
GROUP BY customer_country;
```

Although the table contains 100 columns, the query requires only two.

#### Row-oriented database

For a conventional full table scan, the database reads storage pages containing all the attributes.

```text
Data scanned = 1 billion × 100 × 8 bytes

             = 800 GB
```

The database then extracts the two required columns from the records.

#### Column-oriented database

The database reads only the two required columns.

```text
Data scanned = 1 billion × 2 × 8 bytes

             = 16 GB
```

[data-warehouse-diagram:columnar-projection-model]

This does not necessarily mean the query executes 50 times faster because aggregation, network communication, decompression, and other operations also contribute to execution time.

However, it significantly reduces the storage I/O requirements.

**Column pruning** avoids reading unnecessary column data. **Projection pushdown** places the required-column selection in the reader or source. A columnar reader can turn that projection into physical I/O savings; a row-store source may still read full pages.

#### Additional five-column illustration

| Assumption or result | Value |
| --- | --- |
| Records | 1 billion |
| Table columns | 100 |
| Columns required | 5 |
| Bytes per column value | 8 |
| Assumed columnar compression ratio | 4:1 |
| Uncompressed full-row scan | 800 GB |
| Uncompressed required-column data | 40 GB |
| Compressed required-column data | 10 GB |
| Modeled reduction versus baseline | 98.75% |
| Modeled scan-volume factor | 80× |

This decimal-unit illustration assumes no row-store compression, indexes, partition pruning or metadata overhead. It models bytes rather than runtime or billed query cost.

### 3.2 Better compression reduces disk I/O

Columnar storage places similar values together.

Consider a transaction status column:

```text
SUCCESS
SUCCESS
SUCCESS
FAILED
SUCCESS
PENDING
SUCCESS
SUCCESS
```

Since the column contains repeated values, it can be compressed efficiently.

If a 100 GB column can be compressed to 20 GB, the query engine needs to transfer substantially less data from storage into memory.

The benefits include reduced storage costs, lower disk I/O, reduced remote storage reads, and potentially faster query execution.

Although decompression consumes CPU resources, lightweight encoding and compression algorithms frequently provide a net performance improvement.

### 3.3 Improved CPU cache utilization

Modern CPUs use multiple levels of cache:

[data-warehouse-diagram:columnar-memory-hierarchy]

Accessing CPU cache is significantly faster than accessing main memory.

Consider the query:

```sql
SELECT SUM(amount)
FROM transactions;
```

In row-oriented storage, a memory cache line may contain transaction IDs, customer IDs, dates, status values, and amounts, even though only amounts are required.

In column-oriented execution, consecutive amounts can be loaded into memory together.

[data-warehouse-diagram:columnar-cache-line]

This improves cache locality, reduces unnecessary memory transfers, and allows the CPU to spend more time performing actual computations.

### 3.4 Vectorized query execution

Traditional tuple-at-a-time execution processes individual records through query operators.

Conceptually:

```python
total = 0
for row in transactions:
    total += row.amount
```

The two simplified fragments assume non-null numeric inputs and a compatible `vector_sum` kernel. Production SQL `SUM` must ignore nulls and return `NULL` when no non-null inputs qualify; this conceptual example omits that validity handling.

Vectorized execution processes batches of values together.

```python
total = 0
for batch in amount_column:
    total += vector_sum(batch)
```

Columnar storage is particularly well suited to vectorized execution because values have consistent types and contiguous memory layouts after decoding.

#### SIMD instructions

SIMD stands for **Single Instruction, Multiple Data**.

It allows supported CPU instructions to perform the same operation on multiple values simultaneously.

#### Scalar vs SIMD execution

[data-warehouse-diagram:columnar-vector-simd]

Vectorized execution helps operations such as `SUM`, `AVG`, `MIN`, `MAX`, comparisons, filtering, and hash computation.

Vectorization and SIMD are related but distinct concepts. A vectorized execution engine processes batches, while SIMD is a hardware capability that can accelerate operations within those batches.

Not every operation can use SIMD, and row-oriented databases can also implement vectorized execution.

### 3.5 Predicate pushdown and block pruning

Suppose a transaction table is physically organized into storage blocks.

| Storage block | Minimum date | Maximum date |
| ------------- | ------------ | ------------ |
| Block 1       | 2025-01-01   | 2025-01-31   |
| Block 2       | 2025-02-01   | 2025-02-28   |
| Block 3       | 2025-03-01   | 2025-03-31   |
| Block 4       | 2025-04-01   | 2025-04-30   |
| Block 5       | 2025-05-01   | 2025-05-31   |
| Block 6       | 2025-06-01   | 2025-06-30   |

We execute:

```sql
SELECT SUM(amount)
FROM transactions
WHERE transaction_date >= '2025-03-01'
  AND transaction_date <  '2025-04-01';
```

The storage engine examines the metadata associated with the blocks.

[data-warehouse-diagram:columnar-date-block-pruning]

Only Block 3 needs to be scanned in this example.

Within that block, only the `transaction_date` and `amount` columns are logically required, and some engines may use metadata to avoid reading the date values when the predicate is guaranteed to match the entire block.

Columnar storage commonly maintains metadata such as:

| Metadata          | Purpose                                           |
| ----------------- | ------------------------------------------------- |
| Minimum value     | Eliminate irrelevant blocks                       |
| Maximum value     | Eliminate irrelevant blocks                       |
| Null count        | Optimize null-related predicates                  |
| Row count         | Support planning and some count operations        |
| Dictionary values | Help eliminate nonmatching values where supported |
| Bloom filters     | Test possible membership where supported          |

Different systems implement this optimization differently.

| System          | Storage pruning mechanism                                              |
| --------------- | ---------------------------------------------------------------------- |
| Amazon Redshift | Zone maps and block statistics                                         |
| Snowflake       | Micro-partition pruning                                                |
| BigQuery        | Partition and clustered-block pruning                                  |
| Apache Parquet  | Row-group and optional page-level statistics                           |
| Apache Iceberg  | Manifest metadata, file statistics, and underlying file-format pruning |
| Apache ORC      | Stripe and row-group statistics                                        |

Snowflake combines [micro-partition pruning with column-level scanning](https://docs.snowflake.com/en/user-guide/tables-clustering-micropartitions), while BigQuery supports [partition and clustered-block pruning](https://docs.cloud.google.com/bigquery/docs/clustered-tables).

**Important distinction:**

- Column pruning eliminates unnecessary columns.
- Block pruning eliminates unnecessary storage regions.
- Predicate pushdown moves filtering closer to the storage scan.

These techniques complement one another but are not exclusive to columnar storage.

### 3.6 Late materialization

Late materialization means delaying the reconstruction of complete records until it is necessary.

Consider:

```sql
SELECT customer_id, amount
FROM transactions
WHERE country = 'India'
  AND amount > 50000;
```

A columnar execution engine could implement the following strategy:

[data-warehouse-diagram:columnar-late-materialization]

Instead of reconstructing every record before filtering, the engine works with column values and matching row positions.

This reduces unnecessary data decoding, memory consumption, and record reconstruction. Actual physical reads depend on the storage page layout and execution engine.

## 4. How does columnar storage improve compression?

Compression works well when data contains repetition, predictable patterns, or low information entropy.

In a row-oriented database, adjacent values often belong to different data types.

```text
1001, Rahul, India, 50000, SUCCESS, 2025-01-01
1002, Aman, India, 60000, SUCCESS, 2025-01-01
1003, John, USA, 70000, FAILED, 2025-01-02
```

The compression algorithm encounters integers, strings, decimals, dates, and status values together.

In columnar storage:

```text
country:
India, India, USA

status:
SUCCESS, SUCCESS, FAILED

transaction_date:
2025-01-01, 2025-01-01, 2025-01-02
```

Each column contains values from the same domain and data type.

This allows the engine to choose compression and encoding techniques suited to each column.

| Column                  | Data characteristics        | Suitable encoding or compression |
| ----------------------- | --------------------------- | -------------------------------- |
| Country                 | Few distinct values         | Dictionary encoding              |
| Transaction status      | Repeated categorical values | Dictionary, RLE                  |
| Sequential order ID     | Small differences           | Delta encoding                   |
| Event timestamp         | Frequently increasing       | Delta encoding                   |
| Boolean flag            | Two possible values         | Bit packing, RLE                 |
| Sorted transaction date | Long runs of repeated dates | RLE                              |
| Description             | Variable-length text        | ZSTD, Snappy, LZ4                |
| Random UUID             | High cardinality            | Often limited compression        |

Row-oriented databases can also implement page compression, dictionary compression, and specialized encodings. However, columnar layouts naturally expose patterns within individual attributes.

### 4.1 Encoding vs compression

These terms are often used interchangeably, but there is an important distinction.

**Encoding** changes the representation of data to exploit its structure.

Examples include dictionary encoding, delta encoding, run-length encoding, and bit packing.

**Compression codecs** reduce the byte representation using more general-purpose algorithms.

Examples include Snappy, Zstandard, GZIP, and LZ4.

A columnar file may apply both techniques.

[data-warehouse-diagram:columnar-encoding-pipeline]

Apache Parquet supports [dictionary encoding, hybrid RLE/bit packing and delta encoding](https://parquet.apache.org/docs/file-format/data-pages/encodings/), with compatible encodings and compression selected at page scope. The diagram is a conceptual combination, not a requirement to apply every encoding to every column.

## 5. Dictionary encoding

Dictionary encoding replaces repeated values with compact integer identifiers.

It is especially effective for low-cardinality columns.

### 5.1 Example

Consider the following country column:

```text
India
USA
India
Germany
India
USA
Germany
India
India
USA
```

Instead of storing each string repeatedly, the engine creates a dictionary.

| Dictionary ID | Original value |
| ------------- | -------------- |
| 0             | India          |
| 1             | USA            |
| 2             | Germany        |

The column is then represented as:

```text
0, 1, 0, 2, 0, 1, 2, 0, 0, 1
```

[data-warehouse-diagram:columnar-dictionary-ids]

Because there are only three unique values, each identifier can theoretically be represented using two bits.

### 5.2 Compression calculation

Suppose a table contains:

- 100 million records.
- A country column with an average string length of 10 bytes.
- 200 distinct countries.
- One-byte dictionary identifiers.

Original storage:

```text
100,000,000 × 10 bytes

= 1,000 MB
```

Dictionary-encoded storage:

```text
Encoded IDs:

100,000,000 × 1 byte = 100 MB

Dictionary:

200 × 10 bytes = 2,000 bytes

Total ≈ 100 MB
```

[data-warehouse-diagram:columnar-dictionary-storage]

This calculation excludes metadata, string-length overhead, null representation, and dictionary duplication across storage segments.

### 5.3 How dictionary encoding improves query execution

Consider:

```sql
SELECT COUNT(*)
FROM transactions
WHERE country = 'India';
```

Without dictionary encoding, the engine may need to compare string values.

With dictionary encoding, an engine supporting encoded predicate evaluation can perform the following:

```text
Step 1: Resolve India to dictionary ID 0.

Step 2: Scan encoded integer values.

Step 3: Count occurrences of ID 0.
```

Integer comparisons are generally cheaper than variable-length string comparisons.

Some query engines can also perform filtering and aggregation directly over encoded data.

Amazon Redshift supports vectorized predicate evaluation over certain dictionary-encoded string columns; see [Redshift compression encodings](https://docs.aws.amazon.com/redshift/latest/dg/c_Compression_encodings.html).

### 5.4 When dictionary encoding works well

| Column                  | Cardinality               | Suitability           |
| ----------------------- | ------------------------- | --------------------- |
| Boolean flag            | 2                         | Excellent             |
| Transaction status      | 5–10                      | Excellent             |
| Currency                | Hundreds                  | Excellent             |
| Country                 | Hundreds                  | Excellent             |
| Product category        | Thousands                 | Often good            |
| Customer ID             | Millions                  | Depends on repetition |
| Unique transaction UUID | Nearly every value unique | Generally poor        |

### 5.5 Disadvantages of dictionary encoding

Dictionary encoding introduces dictionary storage, lookup costs, and dictionary construction overhead.

If every value is unique, the engine may effectively store both the original value and its identifier, potentially increasing storage size.

Dictionaries are frequently local to storage blocks or column chunks rather than global across the entire table. Consequently, the same value can have different dictionary IDs in different blocks.

Query engines must account for this when combining results.

A Parquet writer can switch away from dictionary encoding when maintaining the dictionary becomes unsuitable; this is writer behavior within the [format encoding rules](https://parquet.apache.org/docs/file-format/data-pages/encodings/).

## 6. Run-length encoding (RLE)

Run-length encoding compresses consecutive repeated values by storing the value and the number of times it occurs.

### 6.1 Example

Original transaction status column:

```text
SUCCESS, SUCCESS, SUCCESS, SUCCESS,
FAILED, FAILED,
PENDING, PENDING, PENDING
```

Encoded representation:

```text
(SUCCESS, 4)
(FAILED, 2)
(PENDING, 3)
```

[data-warehouse-diagram:columnar-rle-runs]

### 6.2 Real-world example

Consider one million transactions sorted by transaction date.

```text
2025-01-01 repeated 100,000 times
2025-01-02 repeated 100,000 times
2025-01-03 repeated 100,000 times
...
2025-01-10 repeated 100,000 times
```

Assume each date requires four bytes.

Original size:

```text
1,000,000 × 4 bytes = 4 MB
```

RLE representation, assuming four bytes for the date and four bytes for the repetition count:

```text
10 runs × (4 + 4) bytes = 80 bytes
```

This produces a theoretical compression ratio of 50,000:1 for this highly repetitive sequence.

Actual storage will be larger because of headers, metadata, storage boundaries, and other overheads.

### 6.3 Why sorting improves RLE

Consider an unsorted country column:

```text
India, USA, India, Germany, USA, India
```

RLE representation:

```text
(India, 1)
(USA, 1)
(India, 1)
(Germany, 1)
(USA, 1)
(India, 1)
```

Compression is poor.

Now suppose the table is physically sorted by country:

```text
Germany, India, India, India, USA, USA
```

RLE representation:

```text
(Germany, 1)
(India, 3)
(USA, 2)
```

Compression improves because similar values become adjacent.

When physically sorting a table, the complete records must be reordered consistently. Independently sorting each column would destroy the relationship between attributes.

### 6.4 Query execution over RLE

Suppose a column contains:

```text
(SUCCESS, 900000)
(FAILED, 70000)
(PENDING, 30000)
```

For the query:

```sql
SELECT COUNT(*)
FROM transactions
WHERE status = 'SUCCESS';
```

An engine capable of processing RLE directly could obtain the answer from the run count without expanding all 900,000 matching values.

```text
Result = 900,000
```

For some aggregations, operations can also be performed over run values and their counts.

### 6.5 Limitations of RLE

RLE performs poorly when values change frequently, data has high cardinality, values are randomly distributed, or records are physically unsorted.

For example:

```text
A, B, C, D, E, F
```

Encoding:

```text
(A, 1), (B, 1), (C, 1),
(D, 1), (E, 1), (F, 1)
```

The encoded representation may be larger than the original.

This is why some implementations combine RLE with bit packing and dynamically choose how different sequences are represented.

## 7. Delta encoding

Delta encoding stores the difference between consecutive values rather than storing every complete value.

It is particularly useful for ordered numerical values, timestamps, and sequential identifiers.

### 7.1 Example

Original values:

```text
1000001
1000003
1000005
1000008
1000010
1000012
```

Delta representation:

```text
Base value = 1000001

Deltas = +2, +2, +3, +2, +2
```

#### Delta encoding visualization

[data-warehouse-diagram:columnar-delta-sequence]

Although the original values may require 32 or 64 bits, their differences may require only a few bits.

### 7.2 Decoding

The original sequence can be reconstructed cumulatively.

```text
1000001

1000001 + 2 = 1000003

1000003 + 2 = 1000005

1000005 + 3 = 1000008

1000008 + 2 = 1000010

1000010 + 2 = 1000012
```

### 7.3 Timestamp example

Suppose a sensor generates one event every second.

```text
1735689600
1735689601
1735689602
1735689603
1735689604
```

Instead of storing every timestamp as a large integer:

```text
Base timestamp: 1735689600

Deltas: 1, 1, 1, 1
```

The delta values can be compressed further using bit packing or run-length encoding where supported.

### 7.4 Delta-of-delta encoding

Some time-series storage engines exploit differences between consecutive deltas.

Original timestamps:

```text
1000, 1010, 1020, 1030, 1040
```

First-level delta:

```text
10, 10, 10, 10
```

Delta-of-delta:

```text
0, 0, 0
```

The system needs the initial value, the initial delta, and the subsequent delta differences.

This technique is highly effective when events are generated at regular intervals.

Typical use cases include IoT sensor events, monitoring metrics, financial time-series data, and application telemetry.

### 7.5 Compression calculation

Suppose a column contains one million 64-bit sequential identifiers.

Original size:

```text
1,000,000 × 8 bytes = 8 MB
```

Assume the first identifier requires eight bytes and every subsequent difference can be represented using one byte.

```text
8 + (999,999 × 1)

≈ 1 MB
```

The approximate compression ratio is 8:1 before accounting for metadata and additional compression.

Apache Parquet supports [DELTA_BINARY_PACKED for integer values](https://parquet.apache.org/docs/file-format/data-pages/encodings/#delta-encoding-delta_binary_packed--5), using a block-based representation of differences. The simple one-byte-delta calculation above is a teaching model rather than the complete Parquet wire representation.

### 7.6 Limitations of delta encoding

Delta encoding works poorly when numerical values are randomly distributed or consecutive values have large differences.

For example:

```text
100, 90000000, 5, 80000000
```

The differences themselves are large and may require nearly as much space as the original values.

Random access can also be more expensive because reconstructing a value may require decoding preceding differences within its encoding block.

Production implementations typically introduce independent blocks and base values to limit this dependency.

## 8. Bit packing

Although not explicitly mentioned in the question, bit packing is another important columnar storage optimization.

Suppose a column contains only integers between 0 and 7.

A conventional 32-bit integer consumes four bytes.

However, these values can be represented using only three bits.

| Value | Binary representation |
| ----- | --------------------- |
| 0     | 000                   |
| 1     | 001                   |
| 2     | 010                   |
| 3     | 011                   |
| 4     | 100                   |
| 5     | 101                   |
| 6     | 110                   |
| 7     | 111                   |

For one million values:

```text
Original:

1,000,000 × 32 bits = 4 MB

Bit-packed:

1,000,000 × 3 bits = 0.375 MB
```

This gives approximately 10.67:1 theoretical compression.

Bit packing is particularly useful for dictionary identifiers, Boolean flags, small integers, and delta-encoded values.

## 9. Comparison of compression and encoding techniques

| Technique      | Core principle                      | Best suited for                         | Poorly suited for                |
| -------------- | ----------------------------------- | --------------------------------------- | -------------------------------- |
| Dictionary     | Replace values with identifiers     | Repeated strings and categorical values | Unique values                    |
| Run-length     | Store consecutive values and counts | Sorted, repetitive data                 | Frequently changing values       |
| Delta          | Store differences                   | Sequential IDs and ordered timestamps   | Random numerical values          |
| Delta-of-delta | Store differences between deltas    | Regular time-series events              | Irregular event intervals        |
| Bit packing    | Use minimum required bits           | Small integer ranges                    | Full-width random integers       |
| ZSTD           | General-purpose compression         | Broad range of data                     | Incompressible data              |
| Snappy         | Fast general-purpose compression    | Performance-sensitive pipelines         | Maximum compression requirements |

#### Choosing the appropriate encoding

| Data pattern | Candidate representation |
| --- | --- |
| Repeated categorical values | Dictionary encoding |
| Consecutive repeated values | Run-length encoding |
| Increasing numerical values | Delta encoding |
| Random high-cardinality values | Plain encoding or a codec, according to measured results |

These are selection examples, not guaranteed compression rankings.

In production, storage engines frequently combine multiple techniques rather than selecting only one algorithm.

## 10. How is columnar storage implemented internally in Apache Parquet?

Apache Parquet is an excellent example of how columnar storage works in a distributed data platform.

A common misconception is that a Parquet file stores all values of one column across the entire file, followed by all values of another column.

Instead, Parquet organizes records into row groups. Each row group contains column chunks, which are divided into pages; see the [Parquet file layout](https://parquet.apache.org/docs/file-format/).

[data-warehouse-diagram:columnar-parquet-structure]

### 10.1 Row group

A row group represents a horizontal subset of the table.

For example:

```text
Row Group 1: Records 1–1,000,000
Row Group 2: Records 1,000,001–2,000,000
Row Group 3: Records 2,000,001–3,000,000
```

Each row group contains values for all columns, stored in separate column chunks.

### 10.2 Column chunk

A column chunk contains values of one column within a row group.

```text
Row Group 1:

order_id column chunk
country column chunk
amount column chunk
transaction_date column chunk
```

This organization enables the reader to skip unneeded column chunks.

### 10.3 Data page

Column chunks are further divided into pages.

Pages are the units at which Parquet applies encoding and compression to data. A dictionary-encoded column chunk may also contain a dictionary page.

### 10.4 File metadata

The file footer contains information that enables the reader to locate the required data efficiently.

It includes schema information, row-group metadata, column-chunk locations, encodings, and statistics where available.

### 10.5 How Spark reads a Parquet file

Consider:

```python
from pyspark.sql import functions as F

result = (
    spark.read.parquet("s3://warehouse/transactions/")
    .filter(F.col("country") == "India")
    .groupBy("transaction_date")
    .agg(F.sum("amount").alias("total_amount"))
)
```

Spark logically requires only:

```text
country
transaction_date
amount
```

A typical execution involves:

1. Identify relevant files and perform partition pruning where possible.
2. Inspect Parquet file metadata.
3. Identify required columns and eligible row groups.
4. Push supported predicates into the Parquet reader.
5. Read and decompress required column pages.
6. Decode values into columnar batches where supported.
7. Apply remaining filters and partial aggregations.
8. Shuffle intermediate results when required and complete the aggregation.

You can inspect the execution plan using:

```python
result.explain("formatted")
```

Important fields in the physical plan may include:

```text
FileScan parquet

Batched: true

DataFilters:
[country = India]

PushedFilters:
[IsNotNull(country), EqualTo(country, India)]

ReadSchema:
struct<
    country:string,
    transaction_date:date,
    amount:decimal(18,2)
>
```

The exact plan depends on the Spark version, data-source implementation, partition configuration, and query optimizer. In this example `transaction_date` is stored in the data files. If it is supplied by directory partition metadata, it can appear in partition-related plan fields instead of `ReadSchema`. A pushed filter does not by itself prove a particular reduction in physical bytes read.

## 11. Columnar storage in Redshift, Snowflake, and BigQuery

### 11.1 Amazon Redshift

Redshift uses columnar storage and supports multiple column-level compression encodings.

Examples include:

| Encoding  | Typical use                                       |
| --------- | ------------------------------------------------- |
| AZ64      | Numeric and date/time data                        |
| BYTEDICT  | Repeated values, particularly categorical strings |
| RUNLENGTH | Repeated consecutive values                       |
| DELTA     | Values with small consecutive differences         |
| DELTA32K  | Values with larger consecutive differences        |
| ZSTD      | General-purpose compression                       |
| LZO       | Supported text and other data types               |
| RAW       | No compression                                    |

Redshift supports automatic encoding management through [ENCODE AUTO](https://docs.aws.amazon.com/redshift/latest/dg/c_Compression_encodings.html).

#### Example table creation

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT ENCODE AZ64,
    customer_id BIGINT ENCODE AZ64,
    transaction_date DATE ENCODE AZ64,
    country VARCHAR(50) ENCODE BYTEDICT,
    status VARCHAR(20) ENCODE BYTEDICT,
    amount DECIMAL(18,2) ENCODE AZ64,
    description VARCHAR(500) ENCODE ZSTD
)
DISTSTYLE AUTO
SORTKEY (transaction_date);
```

Here, numeric values use AZ64, categorical strings use dictionary encoding, and free-form descriptions use ZSTD. This is an explicitly configured manual-encoding example: specifying column encodings disables automatic encoding management unless `ENCODE AUTO` is explicitly enabled.

The sort key helps date-based storage pruning.

In production, I would generally start with automatic encoding management unless workload testing demonstrates a benefit from manual selection.

You can analyze compression suitability using:

```sql
ANALYZE COMPRESSION fact_transactions;
```

The command provides encoding recommendations based on sampled data rather than automatically applying those recommendations.

### 11.2 Snowflake

Snowflake stores standard analytical tables in compressed columnar micro-partitions.

Each micro-partition contains a subset of table records, with the corresponding column values stored separately. Snowflake automatically manages the [physical storage layout and column compression](https://docs.snowflake.com/en/user-guide/tables-clustering-micropartitions).

Example:

```sql
CREATE TABLE fact_transactions (
    transaction_id NUMBER,
    customer_id NUMBER,
    transaction_date DATE,
    country VARCHAR,
    amount NUMBER(18,2)
)
CLUSTER BY (transaction_date);
```

Unlike Redshift, users do not normally select an individual compression algorithm for every column in standard Snowflake tables.

The main tuning opportunities involve reducing scanned columns, improving pruning, and maintaining useful clustering for sufficiently large tables.

An explicit clustering key should be justified by query patterns because maintaining clustering consumes resources.

### 11.3 BigQuery

BigQuery uses its columnar Capacitor storage representation; see the [Google engineering explanation](https://cloud.google.com/blog/products/bigquery/inside-capacitor-bigquerys-next-generation-columnar-storage-format).

Its storage design enables selective column scanning, compression, and distributed analytical execution.

Example:

```sql
CREATE TABLE warehouse.fact_transactions (
    transaction_id INT64,
    customer_id INT64,
    transaction_date DATE,
    country STRING,
    amount NUMERIC
)
PARTITION BY transaction_date
CLUSTER BY country, customer_id;
```

Consider:

```sql
SELECT
    country,
    SUM(amount)
FROM warehouse.fact_transactions
WHERE transaction_date = '2025-03-01'
GROUP BY country;
```

BigQuery can reduce scanned data through date partition pruning and column pruning. If additional suitable clustering predicates are supplied, clustered-block pruning may also reduce scanned data.

For on-demand query pricing, reducing logical bytes processed can reduce query costs. Physical compression does not necessarily translate directly into the same reduction in billed query bytes.

### 11.4 Comparison

| Feature                      | Redshift                                           | Snowflake                                               | BigQuery                                      |
| ---------------------------- | -------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------- |
| Storage                      | Columnar                                           | Columnar micro-partitions                               | Capacitor columnar format                     |
| Compression management       | Automatic or manual                                | Automatic                                               | Automatic                                     |
| User-defined column encoding | Supported                                          | Not normally exposed                                    | Not normally exposed                          |
| Data organization            | Sort keys                                          | Automatic organization and optional clustering keys     | Partitioning and clustering                   |
| Storage pruning              | Zone maps                                          | Micro-partition metadata                                | Partition and block metadata                  |
| Execution                    | Distributed MPP                                    | Distributed execution                                   | Distributed execution                         |
| Primary optimization         | Reduce I/O, redistribution and workload contention | Reduce scanned micro-partitions and compute consumption | Reduce bytes processed and computational work |

## 12. What are the disadvantages of columnar storage?

Despite its analytical advantages, columnar storage introduces several trade-offs.

### 12.1 Inefficient single-record retrieval

Consider:

```sql
SELECT *
FROM customers
WHERE customer_id = 12345;
```

Suppose the customer table contains 100 columns.

In row-oriented storage, an index may locate the corresponding record, and the database can retrieve its attributes from a small number of pages.

In columnar storage, retrieving the complete record may involve reading and decoding data from numerous column chunks before reconstructing the record.

[data-warehouse-diagram:columnar-point-lookup]

This makes pure columnar storage less attractive for applications requiring millisecond-latency point lookups over complete records.

However, indexes, search optimization structures, caches, and hybrid storage designs can mitigate this limitation.

### 12.2 Expensive updates

Consider:

```sql
UPDATE fact_transactions
SET amount = 75000
WHERE transaction_id = 1001;
```

A compressed columnar storage segment may not support an efficient in-place modification of an individual value.

Depending on the database implementation, the system might need to locate the relevant row, create a new record version or delta entry, mark the old version as deleted, and eventually compact or rewrite storage segments.

In immutable file-based storage such as Parquet, a single-record update generally cannot modify an existing compressed page in place.

Table formats such as Apache Iceberg and Delta Lake provide higher-level mechanisms for handling updates and deletes over such files.

#### Copy-on-write vs merge-on-read

| Feature          | Copy-on-write               | Merge-on-read                             |
| ---------------- | --------------------------- | ----------------------------------------- |
| Write operation  | Rewrite affected data files | Record changes separately where supported |
| Write latency    | Generally higher            | Generally lower                           |
| Read performance | Simpler reads               | Additional merging or delete application  |
| Maintenance      | File rewrite during updates | Periodic compaction often required        |
| Suitable for     | Read-heavy workloads        | Frequent changes and CDC                  |

These are possible implementation strategies; they are not identical across table formats or warehouse products.

### 12.3 Inefficient frequent small inserts

Suppose an application inserts individual transactions:

```sql
INSERT INTO transactions VALUES (...);
```

If each insert immediately creates an independently compressed storage unit, the system can suffer from poor compression, fragmented storage, excessive metadata, increased write amplification, and reduced read efficiency.

Columnar systems therefore frequently benefit from bulk ingestion or buffered writes.

For example, the preferred analytical ingestion architecture could be:

[data-warehouse-diagram:columnar-cdc-batching]

Rather than writing one file for every incoming event, the pipeline accumulates records into appropriately sized batches.

Modern warehouses can also support low-latency streaming ingestion through internal buffering and specialized write paths.

### 12.4 Decompression overhead

Compressed data needs to be decoded before certain operations can be performed.

Highly compressed formats may consume additional CPU resources during decoding.

| Compression codec | Typical compression ratio | Typical processing speed     |
| ----------------- | ------------------------- | ---------------------------- |
| LZ4               | Lower to moderate         | Very fast                    |
| Snappy            | Moderate                  | Fast                         |
| ZSTD              | Moderate to high          | Depends on compression level |
| GZIP              | Often high                | Generally slower compression |

The actual results depend on data characteristics, compression levels, hardware, and implementation.

For an interactive analytics system, a slightly larger file that is faster to decode can sometimes outperform a more heavily compressed file.

The objective should be to minimize total execution cost, not merely maximize compression.

### 12.5 Row reconstruction overhead

Columnar storage performs particularly well for:

```sql
SELECT country, SUM(amount)
FROM transactions
GROUP BY country;
```

However, consider:

```sql
SELECT *
FROM transactions;
```

Now the database must read every requested column and reconstruct records for the output.

If the table is wide, this may require significant decompression, memory allocation, materialization, and network transfer.

This reduces the relative advantage of columnar storage, although compression and parallel processing may still provide benefits.

### 12.6 Additional maintenance requirements

In a file-based lakehouse, frequent ingestion and updates may produce many small files or delete files.

For example:

```text
1 TB table stored in approximately:

2,000 files × 500 MB
```

Compared with:

```text
1,000,000 files × 1 MB
```

Although the total data volume is approximately the same, the second layout can create much higher metadata and file-opening overhead.

Production maintenance may include file compaction, data clustering, statistics collection, delete-file maintenance, snapshot expiration, and orphan-file cleanup.

Managed warehouses automate many physical maintenance operations, whereas lakehouse platforms often expose more of these responsibilities to data engineers.

### 12.7 Less effective for high-cardinality, random data

Columnar compression is not equally effective for every attribute.

Consider a column containing encrypted payloads, random UUIDs, or cryptographic hashes.

Such values often contain little useful repetition or sequential structure.

Dictionary encoding and delta encoding may provide minimal benefit or even increase the stored size.

The workload may still benefit from column pruning, but its compression ratio could be relatively poor.

## 13. Production design considerations

### 13.1 Avoid unnecessary SELECT *

Poor query:

```sql
SELECT *
FROM fact_transactions
WHERE transaction_date = '2025-03-01';
```

Better query:

```sql
SELECT
    transaction_id,
    customer_id,
    amount
FROM fact_transactions
WHERE transaction_date = '2025-03-01';
```

Explicit projections reduce storage reads, memory consumption, decompression work, and potentially query costs.

### 13.2 Choose appropriate data types

Poor design:

```sql
CREATE TABLE transactions (
    transaction_id VARCHAR(100),
    transaction_date VARCHAR(100),
    amount VARCHAR(100),
    is_successful VARCHAR(100)
);
```

Better design:

```sql
CREATE TABLE transactions (
    transaction_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18,2),
    is_successful BOOLEAN
);
```

Using appropriate data types enables efficient representations, improves comparison semantics, and can provide better encoding and statistics.

For financial applications, fixed-precision decimals are generally preferable to floating-point types when exact monetary representation is required.

### 13.3 Partition according to access patterns

For a large financial transaction table, a common access pattern is:

```sql
WHERE transaction_date BETWEEN ...
```

Partitioning by date can eliminate irrelevant storage partitions.

However, over-partitioning can result in small files and excessive metadata.

Avoid partitioning by a high-cardinality attribute such as `transaction_id` or `customer_id` without a compelling workload-specific reason.

### 13.4 Sort or cluster frequently filtered columns

Typical candidates include:

```text
transaction_date
tenant_id
account_id
region
```

Useful physical ordering can improve block pruning, run-length encoding, delta encoding, and the locality of related records.

The trade-off is the computational cost of sorting, reclustering, or rewriting data.

For a multi-tenant financial warehouse, the appropriate order might be based on tenant and transaction date, but this should be validated against actual tenant sizes and query patterns.

### 13.5 Choose appropriate file sizes

For a Spark and Iceberg lakehouse, file sizes around 128–512 MiB can be a reasonable starting point for experimentation, rather than a universal rule.

| File size  | Potential implication                                                       |
| ---------- | --------------------------------------------------------------------------- |
| Very small | Excessive file-opening and metadata overhead                                |
| Moderate   | Good balance of parallelism and scanning efficiency                         |
| Very large | Potentially reduced scheduling flexibility, depending on file splittability |

File size and row-group size are separate configuration decisions.

Example Spark write:

```python
(
    transactions_df
    .write
    .mode("append")
    .option("compression", "zstd")
    .partitionBy("transaction_date")
    .parquet("s3://warehouse/transactions/")
)
```

For an Iceberg-managed table, an illustrative configuration is:

```sql
ALTER TABLE catalog.warehouse.fact_transactions
SET TBLPROPERTIES (
    'write.target-file-size-bytes' = '536870912',
    'write.parquet.compression-codec' = 'zstd'
);
```

This sets a target file size of 512 MiB.

It does not guarantee that every file reaches that size because output file sizes also depend on task sizes, partition boundaries, data compression, and the amount of available data.

### 13.6 Monitor the right metrics

In production, I would track:

| Metric                  | Purpose                                    |
| ----------------------- | ------------------------------------------ |
| Bytes scanned           | Evaluate pruning effectiveness             |
| Compression ratio       | Evaluate physical storage efficiency       |
| Partitions scanned      | Detect poor partition pruning              |
| Blocks or files scanned | Evaluate data clustering                   |
| Query execution time    | Measure end-to-end performance             |
| CPU utilization         | Identify expensive decoding or computation |
| File count              | Detect small-file problems                 |
| Average file size       | Evaluate ingestion and compaction          |
| Write amplification     | Measure update and rewrite overhead        |
| Compaction cost         | Evaluate maintenance expenditure           |
| Query spill             | Identify memory pressure                   |
| Network shuffle         | Identify distributed execution bottlenecks |

Columnar storage is one component of warehouse performance. Poor joins, skew, excessive shuffle, memory pressure, and inefficient data modeling can still make a columnar warehouse slow.

## 14. When should you use row-oriented, column-oriented, or hybrid storage?

| Workload                                     | Recommended architecture |
| -------------------------------------------- | ------------------------ |
| Banking transaction processing               | Row-oriented             |
| E-commerce checkout                          | Row-oriented             |
| User authentication                          | Row-oriented             |
| Account detail lookup                        | Row-oriented             |
| Financial reporting                          | Column-oriented          |
| Business intelligence dashboards             | Column-oriented          |
| Historical trend analysis                    | Column-oriented          |
| Large-scale aggregations                     | Column-oriented          |
| Real-time analytical applications            | Columnar or hybrid       |
| Mixed transactional and analytical workloads | Hybrid or HTAP           |
| Data science and feature engineering         | Column-oriented          |

### 14.1 Hybrid Transactional and Analytical Processing (HTAP)

Some organizations need both transactional and analytical capabilities.

Instead of choosing one storage architecture exclusively, they can maintain both a row-oriented representation and a column-oriented analytical representation.

[data-warehouse-diagram:columnar-separated-oltp-olap]

This architecture provides efficient transactional processing while independently scaling analytical workloads.

Strictly speaking, this is a decoupled OLTP–OLAP architecture. Integrated HTAP databases provide both capabilities within a more unified database system.

The trade-offs include duplicated storage, replication latency, consistency management, and operational complexity.

## 15. Real-world enterprise example

Consider a financial enterprise processing:

| Parameter                    | Value        |
| ---------------------------- | ------------ |
| Daily transactions           | 100 million  |
| Historical retention         | 365 days     |
| Total records                | 36.5 billion |
| Columns                      | 100          |
| Average column width         | 8 bytes      |
| Uncompressed storage         | 29.2 TB      |
| Assumed columnar compression | 5:1          |
| Estimated compressed storage | 5.84 TB      |

A financial dashboard executes:

```sql
SELECT
    country,
    SUM(amount)
FROM fact_transactions
WHERE transaction_date >= '2025-06-01'
  AND transaction_date <  '2025-07-01'
GROUP BY country;
```

Assume the data is uniformly distributed across dates.

#### Scenario 1: Row-oriented full table scan

```text
Data scanned = 29.2 TB
```

#### Scenario 2: Column pruning

Only three columns are logically required.

```text
29.2 TB × 3 / 100

= 876 GB
```

#### Scenario 3: Column pruning and compression

```text
876 GB / 5

= 175.2 GB
```

#### Scenario 4: Column pruning, compression, and date partition pruning

The query requires only 30 days of data.

```text
175.2 GB × 30 / 365

= 14.4 GB
```

[data-warehouse-diagram:columnar-combined-scan-model]

This demonstrates why modern data warehouses combine columnar storage with compression, partitioning, and distributed processing.

The numbers are illustrative, not benchmark results. The baseline assumes an uncompressed row-oriented full scan without indexes or partition pruning. A well-optimized row store could also eliminate irrelevant partitions, and actual compression ratios differ by column.

## 16. Common interview follow-up questions

#### Can row-oriented databases support compression?

Yes. Row-oriented databases can support page-level compression, dictionary compression, and other techniques. Columnar storage generally provides better opportunities for attribute-specific compression because similar values are physically grouped together.

#### Does columnar storage guarantee faster queries?

No. Point lookups, frequent updates, and complete-record retrieval can be faster in row-oriented systems. Analytical performance also depends on query planning, data distribution, sorting, partitioning, and hardware.

#### Is columnar storage the same as a column-family database?

No.

Apache Cassandra and HBase are commonly described as wide-column or column-family databases. Their data models and access patterns differ from analytical columnar formats such as Parquet and ORC.

A wide-column database is typically optimized for key-based access and distributed operational workloads, whereas an analytical column store is optimized for scanning attributes across large numbers of records.

#### Can columnar databases support ACID transactions?

Yes. ACID guarantees depend on transaction management, isolation, concurrency control, and commit protocols rather than whether the underlying data is stored by rows or columns.

Snowflake, Redshift, and transactional lakehouse table formats demonstrate that columnar storage can coexist with transactional guarantees.

#### Is columnar storage the same as partitioning?

No.

Partitioning divides a table into horizontal subsets of records. Columnar storage separates attributes within storage units.

Both techniques can be applied simultaneously.

#### Does COUNT(*) scan every column in a columnar database?

Not necessarily.

An engine may use row-count metadata or scan a minimal representation, depending on query predicates, deleted records, transaction visibility, and implementation.

#### Does compression always improve performance?

No. Compression reduces I/O but introduces decoding work. The optimal balance depends on storage bandwidth, CPU availability, encoding complexity, and query patterns.

#### Can a columnar database use indexes?

Yes. Columnar databases can use various indexing and data-skipping structures, including zone maps, bitmap indexes, Bloom filters, sparse indexes, and specialized search structures.

The available mechanisms depend on the specific database.

## 17. Interview-ready answer

Data warehouses use columnar storage because analytical workloads typically scan millions or billions of records while accessing only a small subset of their attributes.

In row-oriented storage, all attributes belonging to a record are stored together. This makes row-oriented systems efficient for transactional operations, point lookups, inserts, and updates.

In column-oriented storage, values belonging to the same attribute are stored together within storage segments. This enables column pruning, which allows the database to read only the columns required by the query.

Columnar storage also improves compression because values within a column generally share the same data type and exhibit similar patterns. Dictionary encoding replaces repeated values with compact identifiers, run-length encoding represents consecutive repeated values using counts, and delta encoding stores differences between numerical values.

Furthermore, columnar storage improves CPU cache utilization, supports vectorized execution and SIMD optimizations, and enables efficient predicate pushdown and storage pruning.

However, columnar storage is less suitable for frequent point updates, individual record retrieval, and small transactional writes because records may need to be reconstructed from multiple columns, and compressed storage segments may need to be rewritten or maintained through separate change structures.

Therefore, I would use a row-oriented database for transactional workloads and a column-oriented data warehouse or lakehouse for analytical workloads. For an enterprise requiring both capabilities, I would integrate the transactional and analytical systems using CDC-based pipelines.

**The fundamental principle is that row-oriented storage optimizes access to individual entities, whereas column-oriented storage optimizes computations across large populations of entities.**
