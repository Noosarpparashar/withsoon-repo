# How do data warehouses minimize the amount of data scanned by a query?

Modern data warehouses such as Amazon Redshift, Snowflake, and Google BigQuery are designed to process terabytes or petabytes of data efficiently.

However, the fundamental principle of query optimization is not simply processing large amounts of data faster. It is **avoiding reading unnecessary data in the first place.**

Data warehouses achieve this through a combination of physical storage organization, metadata, query optimization, and storage-level filtering.

The major techniques include:

| Technique              | Primary purpose                                              |
| ---------------------- | ------------------------------------------------------------ |
| Partition pruning      | Eliminate irrelevant partitions                              |
| Data skipping          | Eliminate irrelevant files or storage blocks                 |
| Predicate pushdown     | Apply filters as close to the storage layer as possible      |
| Projection pushdown    | Read only the required columns                               |
| Zone maps              | Identify storage blocks that cannot contain matching records |
| Min-max statistics     | Determine whether a storage unit can satisfy a filter        |
| Clustering and sorting | Organize related values together to improve data skipping    |
| Materialized views     | Avoid repeatedly scanning and aggregating underlying data    |

## 1. How data scan optimization works

Consider an enterprise transaction table containing:

| Property            | Value            |
| ------------------- | ---------------- |
| Total records       | 10 billion       |
| Total storage       | 10 TB            |
| Historical data     | 5 years          |
| Number of columns   | 100              |
| Partitioning column | transaction_date |
| Clustering column   | customer_id      |

The snippets are separate examples for the indicated engines. Monetary aggregations assume a common reporting currency or an approved conversion policy.

Suppose a user executes the following query:

```sql
SELECT customer_id, SUM(amount)
FROM fact_transactions
WHERE transaction_date = '2026-11-15'
  AND customer_id = 10001
GROUP BY customer_id;
```

Without optimization, the warehouse might need to examine the entire table.

With optimization, the query engine can eliminate irrelevant data at multiple levels.

[data-warehouse-diagram:scan-layered-pruning]

Instead of reading 10 TB, the warehouse may read only a few megabytes or less, depending on data organization, compression, filter selectivity, and the storage engine.

This reduces:

- Disk and object storage I/O.
- CPU utilization and decompression overhead.
- Memory consumption.
- Network transfers between workers.
- Query execution time.
- Query cost in scan-based pricing models.
- Resource contention between concurrent workloads.

## 2. What is partition pruning?

Partition pruning is an optimization technique in which the query engine eliminates entire partitions that cannot contain records satisfying the query predicate.

Instead of scanning a complete table, the warehouse scans only the relevant partitions.

### 2.1. How partition pruning works

Consider a sales table partitioned by `order_date`.

#### Table: fact_sales

[data-warehouse-diagram:scan-six-date-partitions]

The warehouse maintains metadata describing the partitions and their associated values.

| Partition | Partition value | Size  |
| --------- | --------------- | ----- |
| P1        | 2026-12-01      | 10 GB |
| P2        | 2026-12-02      | 10 GB |
| P3        | 2026-12-03      | 10 GB |
| P4        | 2026-12-04      | 10 GB |
| P5        | 2026-12-05      | 10 GB |
| P6        | 2026-12-06      | 10 GB |

Query:

```sql
SELECT SUM(amount)
FROM fact_sales
WHERE order_date = DATE '2026-12-03';
```

The optimizer determines that only partition P3 can contain matching records.

| Metric                            | Without pruning | With pruning |
| --------------------------------- | --------------- | ------------ |
| Partitions scanned                | 6               | 1            |
| Candidate data size               | 60 GB           | 10 GB        |
| Partitions eliminated             | 0               | 5            |
| Scan reduction at partition level | 0%              | 83.33%       |

Further column pruning and block skipping can reduce the scan even more.

### 2.2. Implementing partition pruning in BigQuery

```sql
CREATE TABLE warehouse.fact_transactions
(
    transaction_id INT64,
    customer_id INT64,
    transaction_date DATE,
    amount NUMERIC,
    country STRING,
    status STRING
)
PARTITION BY transaction_date
CLUSTER BY customer_id, country
OPTIONS (
    require_partition_filter = TRUE
);
```

Optimized query:

```sql
SELECT SUM(amount)
FROM warehouse.fact_transactions
WHERE transaction_date >= DATE '2026-12-01'
  AND transaction_date < DATE '2026-12-08';
```

Only partitions corresponding to December 1–7 need to be considered.

The `require_partition_filter` option requires a qualifying partition filter, but does not guarantee that it is selective; see [BigQuery partition-filter requirements](https://docs.cloud.google.com/bigquery/docs/managing-partitioned-tables).

### 2.3. Static partition pruning

Static partition pruning happens when the engine can determine the relevant partitions before scanning the table.

```sql
SELECT *
FROM fact_sales
WHERE order_date = DATE '2026-12-01';
```

The date is known during planning, allowing the optimizer to eliminate unrelated partitions.

This is straightforward and generally predictable.

### 2.4. Dynamic partition pruning

Dynamic partition pruning determines which partitions are required using information discovered during query execution.

Consider:

```sql
SELECT SUM(f.amount)
FROM fact_sales f
JOIN dim_date d
    ON f.order_date = d.calendar_date
WHERE d.fiscal_year = 2026
  AND d.fiscal_quarter = 4;
```

The fact table does not have an explicit date-range predicate.

An engine supporting dynamic partition pruning may:

1. Filter the small date dimension.
2. Identify matching calendar dates.
3. Generate a runtime filter.
4. Apply that filter to the fact table's partition scan.
5. Read only relevant partitions.

Apache Spark supports [dynamic partition pruning](https://spark.apache.org/docs/latest/configuration.html). Other distributed engines have their own runtime filtering mechanisms.

However, dynamic pruning is not guaranteed for every join, table format, connector, or warehouse. An explicit fact-table partition filter is generally more predictable when the date range is already known.

### 2.5. Limitations of partition pruning

Partition pruning becomes less effective when:

- Queries do not filter the partitioning column.
- Queries access most historical partitions.
- The partitioning column does not align with common access patterns.
- Unsupported expressions prevent the optimizer from identifying relevant partitions.
- Excessive partitioning creates metadata overhead and small files.

Partition pruning also operates at partition granularity. If a partition contains 100 GB of data and only one record is required, additional block-level optimization is necessary.

## 3. What is data skipping?

Data skipping is the process of avoiding reading storage units that cannot contain matching records based on available metadata or auxiliary indexes.

Storage units may include:

| Storage technology | Skippable storage unit         |
| ------------------ | ------------------------------ |
| Amazon Redshift    | Storage block                  |
| Snowflake          | Micro-partition                |
| BigQuery           | Clustered storage block        |
| Apache Iceberg     | Manifest or data file          |
| Apache Parquet     | Row group and potentially page |
| Apache ORC         | Stripe and indexed row group   |

Partition pruning and data skipping are related concepts. Partition pruning can be considered a coarse-grained form of data skipping, but in practice, data skipping often refers to finer-grained storage elimination.

### 3.1. Example

Suppose a daily transaction partition contains four data files.

| File   | Minimum customer_id | Maximum customer_id | Size |
| ------ | ------------------- | ------------------- | ---- |
| File 1 | 1                   | 10,000              | 1 GB |
| File 2 | 10,001              | 20,000              | 1 GB |
| File 3 | 20,001              | 30,000              | 1 GB |
| File 4 | 30,001              | 40,000              | 1 GB |

Query:

```sql
SELECT SUM(amount)
FROM fact_transactions
WHERE transaction_date = DATE '2026-12-01'
  AND customer_id = 15000;
```

Partition pruning first identifies the December 1 partition.

Data skipping then examines file-level statistics.

[data-warehouse-diagram:scan-four-file-pruning]

Only File 2 needs to be examined.

The important point is that the engine can eliminate the other files without reading their actual records.

### 3.2. What metadata enables data skipping?

| Metadata                  | Purpose                                                            |
| ------------------------- | ------------------------------------------------------------------ |
| Minimum value             | Identify the lower boundary                                        |
| Maximum value             | Identify the upper boundary                                        |
| Null count                | Optimize predicates involving NULL                                 |
| Record count              | Identify empty units and support certain metadata queries          |
| Distinct-value statistics | Support estimation and, where sufficiently precise, pruning        |
| Bloom filters             | Identify values that are definitely absent                         |
| Dictionaries              | Identify values stored in dictionary-encoded data, where supported |

Not every warehouse or storage format maintains or uses all these metadata types.

### 3.3. Bloom filters

Min-max statistics are effective for ordered and range-based data, but they can be ineffective for randomly distributed identifiers.

For example:

```sql
WHERE transaction_id = 'TXN-89A7B2'
```

A Bloom filter is a probabilistic structure that can determine whether a value:

- Is definitely absent.
- Might be present.

It permits false positives but, when implemented and maintained correctly, does not permit false negatives.

If a Bloom filter indicates that a value is absent, the engine can safely skip the corresponding storage unit.

Bloom filters are useful for selective equality searches involving high-cardinality identifiers.

Their disadvantages include additional metadata storage, maintenance overhead, and false positives.

## 4. What are predicate pushdown and projection pushdown?

Both techniques move query operations closer to the storage or source layer so that unnecessary data does not travel through the entire execution pipeline.

However, they solve different problems.

| Optimization        | Reduces                   |
| ------------------- | ------------------------- |
| Predicate pushdown  | Unnecessary rows          |
| Projection pushdown | Unnecessary columns       |
| Partition pruning   | Unnecessary partitions    |
| Data skipping       | Unnecessary storage units |

### 4.1. Predicate pushdown

A predicate is a Boolean condition used to filter records.

For example:

```sql
WHERE amount > 10000
  AND status = 'SUCCESS'
```

Predicate pushdown means passing supported filter conditions to the underlying scan operator, storage reader, or remote data source instead of applying them only after loading all records into the compute engine.

Consider:

```sql
SELECT customer_id, amount
FROM fact_transactions
WHERE amount > 10000;
```

[data-warehouse-diagram:scan-pushdown-versus-reads]

Predicate pushdown can reduce network transfer, memory consumption, intermediate results and downstream processing.

**Important distinction:** Predicate pushdown does not necessarily reduce physical bytes read from storage.

A source might still need to scan every record to evaluate the predicate. Physical scan reduction occurs when the source can additionally exploit partitions, indexes, min-max statistics, or other storage-level optimizations.

### 4.2. Predicate pushdown in Spark and Parquet

```python
from pyspark.sql import functions as F

df = (
    spark.read.parquet("s3://warehouse/transactions/")
    .filter(F.col("amount") > 10000)
    .select("customer_id", "amount")
)

df.explain("formatted")
```

An illustrative physical plan might contain:

```text
FileScan parquet

PushedFilters:
  IsNotNull(amount)
  GreaterThan(amount,10000)

ReadSchema:
  customer_id: bigint
  amount: decimal(18,2)
```

`PushedFilters` indicates that Spark has passed supported predicates to the data source.

The Parquet reader can use row-group statistics to eliminate row groups where the maximum amount is less than or equal to 10,000.

Spark may still evaluate the predicate after reading the remaining row groups to ensure correctness; see [Parquet filter pushdown](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html).

### 4.3. Predicate pushdown in federated queries

Suppose a warehouse queries a remote PostgreSQL database.

```sql
SELECT customer_id, balance
FROM external_accounts
WHERE balance > 100000;
```

Without predicate pushdown, the remote database might return all account records to the warehouse, which then filters them.

With predicate pushdown, the connector can potentially send:

```sql
SELECT customer_id, balance
FROM accounts
WHERE balance > 100000;
```

PostgreSQL performs the filtering before returning the records.

If PostgreSQL has a suitable index, it may also avoid scanning the complete source table.

This is particularly valuable when working with:

- JDBC data sources.
- Federated warehouses.
- External object storage.
- Redshift Spectrum.
- Spark and Trino connectors.

However, pushing expensive operations into an operational database can increase the load on production systems. Pushdown is not automatically beneficial when the source has limited resources.

### 4.4. Projection pushdown

Projection pushdown means reading only the columns required to execute a query.

Consider a transaction table containing the following columns:

[data-warehouse-diagram:scan-required-column-projection]

Inefficient query:

```sql
SELECT *
FROM fact_transactions;
```

Optimized query:

```sql
SELECT customer_id, SUM(amount)
FROM fact_transactions
GROUP BY customer_id;
```

Suppose the table is 10 TB and contains 100 equally sized columns. If the query requires only two columns:

| Equal-sized-column illustration | Candidate column data |
| --- | --- |
| All 100 columns | 10 TB |
| Two required columns | 200 GB |
| Theoretical reduction | 98% |

Actual bytes depend on types, compression, metadata, encoding and every column needed to execute the query.

### 4.5. Projection includes filter and join columns

Consider:

```sql
SELECT customer_id, SUM(amount)
FROM fact_transactions
WHERE status = 'SUCCESS'
GROUP BY customer_id;
```

Although the result contains only `customer_id` and `amount`, the execution engine also requires `status` to evaluate the predicate, unless it can be resolved entirely from metadata or another optimization.

Columns required by the following operations must also be considered:

- WHERE predicates.
- JOIN conditions.
- GROUP BY.
- ORDER BY.
- Window functions.
- Security policies and computed expressions.

Therefore, projection pushdown is based on all columns required for query execution, not simply the final SELECT clause.

### 4.6. Why SELECT * LIMIT 10 is not necessarily efficient

```sql
SELECT *
FROM fact_transactions
LIMIT 10;
```

A LIMIT clause restricts the number of output records. It does not inherently restrict the columns or storage units scanned.

Some engines can terminate a scan early, but this behavior is engine-dependent.

In BigQuery, adding LIMIT to a `SELECT *` query is not a reliable way to reduce bytes processed.

For production queries, explicitly select the required columns and use meaningful filters.

## 5. How do zone maps and min-max statistics work?

### 5.1. What is a zone map?

A zone map is a lightweight metadata structure that summarizes column values within a storage region, commonly through minimum and maximum values.

Unlike a traditional B-tree index, a zone map does not maintain a searchable entry for every record.

Instead, it maintains summary information for groups of records.

For a column named `amount`, metadata could look like this:

| Storage block | Minimum amount | Maximum amount |
| ------------- | -------------- | -------------- |
| Block 1       | 100            | 900            |
| Block 2       | 901            | 1,800          |
| Block 3       | 1,801          | 2,700          |
| Block 4       | 2,701          | 3,600          |
| Block 5       | 3,601          | 4,500          |

Query:

```sql
SELECT *
FROM transactions
WHERE amount BETWEEN 2000 AND 2500;
```

Only Block 3 has a range that overlaps the query predicate.

[data-warehouse-diagram:scan-zone-map-interval]

### 5.2. Internal elimination algorithm

For an equality predicate:

```sql
WHERE amount = 2500
```

A block can be skipped if:

```text
2500 < block_min
OR
2500 > block_max
```

For a range predicate:

```sql
WHERE amount BETWEEN 2000 AND 2500
```

A block can be skipped if:

```text
block_max < 2000
OR
block_min > 2500
```

Otherwise, the block must be treated as potentially matching.

### 5.3. Min-max statistics cannot guarantee that a record exists

Consider a block containing:

```text
100, 200, 300, 400, 500
```

Its metadata is:

```text
Minimum = 100
Maximum = 500
```

Query:

```sql
WHERE amount = 350
```

The engine cannot eliminate the block because 350 falls within its minimum and maximum range.

However, the value 350 does not actually exist in the block.

This illustrates an important principle:

**Min-max statistics establish that a value cannot exist outside a range, but they do not establish that every value inside the range exists.**

The engine must read the candidate block and evaluate the actual records.

### 5.4. Zone maps versus traditional indexes

| Characteristic                  | Zone map                                 | B-tree index                    |
| ------------------------------- | ---------------------------------------- | ------------------------------- |
| Granularity                     | Storage block                            | Indexed keys and row references |
| Storage overhead                | Generally low                            | Higher                          |
| Maintenance overhead            | Generally lower                          | Higher                          |
| Point lookup                    | Depends on data organization             | Usually efficient               |
| Range scan                      | Efficient when well organized            | Efficient                       |
| Dependence on physical ordering | High for effective pruning               | Generally lower                 |
| Large analytical workloads      | Well suited                              | Depends on selectivity          |
| Transactional workloads         | Limited as a standalone access mechanism | Well suited                     |

Modern analytical warehouses favor lightweight metadata-based pruning because they need to scan enormous datasets efficiently without maintaining traditional indexes on every column.

Some warehouses also offer specialized access paths for highly selective searches.

## 6. Why does sorting and clustering improve data skipping?

Zone maps become more effective when similar values are physically grouped together.

Consider two tables containing identical data but different physical organizations.

[data-warehouse-diagram:scan-sorted-overlap]

In the unsorted table, almost every block contains a broad range of customer IDs.

In the sorted table, each block contains a narrower range of customer IDs.

The sorted table therefore provides much better pruning efficiency.

### 6.1. Implementation in Amazon Redshift

```sql
CREATE TABLE fact_transactions
(
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE AUTO
COMPOUND SORTKEY (
    transaction_date,
    customer_id
);
```

Redshift maintains block-level minimum and maximum values. Sorting by frequently filtered columns improves block elimination; see the [sort-key guidance](https://docs.aws.amazon.com/redshift/latest/dg/c_best-practices-sort-key.html).

The ordering of compound sort-key columns is important.

A query filtering by `transaction_date` will generally benefit from the leading sort key. Queries filtering only by `customer_id` may receive less benefit if customer ranges overlap across date groups.

### 6.2. Implementation in Snowflake

```sql
CREATE TABLE fact_transactions
(
    transaction_id NUMBER,
    customer_id NUMBER,
    transaction_date DATE,
    amount NUMBER(18,2)
)
CLUSTER BY (
    transaction_date,
    customer_id
);
```

Snowflake automatically organizes tables into micro-partitions and maintains metadata for them.

An explicit clustering key can improve pruning for sufficiently large tables with recurring selective access patterns.

However, automatic reclustering consumes additional credits and may increase storage usage temporarily through rewritten micro-partitions and retention mechanisms.

Clustering should therefore be justified by measurable workload improvements; see [Snowflake micro-partitions and clustering](https://docs.snowflake.com/en/user-guide/tables-clustering-micropartitions).

### 6.3. Implementation in BigQuery

```sql
CREATE TABLE warehouse.fact_transactions
(
    transaction_id INT64,
    customer_id INT64,
    transaction_date DATE,
    amount NUMERIC
)
PARTITION BY transaction_date
CLUSTER BY customer_id;
```

BigQuery first organizes data into date partitions and then clusters records within each partition.

Filters on the partition column eliminate partitions, while filters on clustered columns can eliminate storage blocks. The clustering-column order also influences pruning effectiveness; see [querying clustered BigQuery tables](https://docs.cloud.google.com/bigquery/docs/querying-clustered-tables).

## 7. Why might a query scan the entire table despite having a filter?

Having a WHERE clause does not guarantee efficient scanning.

A filter may reduce the number of returned records without reducing the amount of data read.

### 7.1. Filtering on a non-partitioned column

Consider a table partitioned by `transaction_date`.

```sql
SELECT *
FROM fact_transactions
WHERE customer_id = 10001;
```

The customer might have transactions on any date.

Therefore, all date partitions may need to be considered.

If the data is also poorly clustered by customer ID, most storage blocks may need to be scanned.

An improved query, when the business requirement permits it:

```sql
SELECT *
FROM fact_transactions
WHERE customer_id = 10001
  AND transaction_date >= DATE '2026-12-01'
  AND transaction_date < DATE '2027-01-01';
```

Do not add a date restriction merely to improve performance if it would change the required business result.

### 7.2. Poor physical data organization

Suppose customer ID ranges look like this:

| Block   | Minimum customer_id | Maximum customer_id |
| ------- | ------------------- | ------------------- |
| Block 1 | 1                   | 999,000             |
| Block 2 | 10                  | 998,000             |
| Block 3 | 20                  | 999,999             |
| Block 4 | 5                   | 997,000             |

Query:

```sql
WHERE customer_id = 500000
```

Every block potentially contains customer 500000.

The filter might return only one row, but every block must be examined.

The problem is not filter selectivity alone. The problem is poor physical locality.

### 7.3. Low-selectivity predicates

```sql
SELECT *
FROM fact_transactions
WHERE status = 'SUCCESS';
```

Suppose 98% of transactions have a successful status.

Even if the data is perfectly organized, most records still satisfy the query.

There is little opportunity for scan reduction.

In fact, a full scan of the required columns may be the most efficient execution strategy.

### 7.4. OR conditions

```sql
SELECT *
FROM fact_transactions
WHERE transaction_date = DATE '2026-12-01'
   OR customer_id = 10001;
```

The date condition restricts one branch of the predicate.

However, the customer ID condition may match records in any partition.

The optimizer cannot safely eliminate other dates unless additional metadata proves that neither condition can match.

Compare that with:

```sql
WHERE transaction_date = DATE '2026-12-01'
  AND customer_id = 10001
```

The AND condition allows the date predicate to restrict the entire query.

### 7.5. Leading wildcard searches

```sql
WHERE customer_name LIKE '%kumar%'
```

Min-max statistics and ordinary ordered indexes generally cannot efficiently identify all strings containing an arbitrary substring.

The warehouse may need to scan every relevant storage unit.

A prefix search:

```sql
WHERE customer_name LIKE 'Kumar%'
```

may be easier to optimize, depending on collation, storage metadata and engine support.

For frequent substring searches, specialized search indexes or search optimization services may be more appropriate.

### 7.6. Runtime values and subqueries

```sql
SELECT *
FROM fact_transactions
WHERE transaction_date = (
    SELECT MAX(process_date)
    FROM pipeline_control
);
```

The filter value is obtained from another query.

Some engines cannot use this expression for static partition pruning. Snowflake, for example, documents [subquery-predicate limitations](https://docs.snowflake.com/en/user-guide/tables-clustering-micropartitions) for micro-partition pruning.

A more predictable implementation is to retrieve the date first and then pass it as a typed query parameter.

```sql
SELECT *
FROM fact_transactions
WHERE transaction_date = :process_date;
```

Parameter syntax depends on the warehouse and client.

### 7.7. User-defined functions

```sql
WHERE custom_risk_category(amount, country) = 'HIGH'
```

The optimizer may not understand the function's internal logic or derive the ranges of input values that could satisfy it.

As a result, the function may need to be executed against a large number of rows.

For frequently used business classifications, consider calculating and persisting them during ingestion or transformation.

```sql
WHERE risk_category = 'HIGH'
```

This creates more opportunities for storage-level pruning, especially when the derived column is part of an appropriate physical layout.

### 7.8. Partitioning by ingestion time instead of business time

Suppose a table is partitioned by:

```text
ingestion_date
```

But the query filters:

```sql
WHERE transaction_date = DATE '2026-12-01'
```

Because transactions can arrive late, the transaction date does not necessarily identify the ingestion partition.

The warehouse may need to examine many ingestion partitions.

For analytical workloads primarily organized around business events, partitioning by business event date can be preferable.

However, ingestion-time partitioning may still be useful for raw landing tables and operational data processing.

### 7.9. Missing or insufficient metadata

In external lakehouse tables, skipping may be less effective because:

- File-level statistics were not collected.
- Column statistics are missing.
- Files have overlapping value ranges.
- Statistics are truncated or too coarse.
- The connector cannot use the available metadata.
- Files have been written using an unsuitable physical layout.

There is also a distinction between optimizer statistics and storage-level statistics. Outdated optimizer statistics can lead to poor join plans and cardinality estimates, but they do not necessarily invalidate automatically maintained block-level min-max metadata.

## 8. How do functions affect partition pruning and data skipping?

Functions applied to filtered columns can prevent the optimizer from directly comparing the predicate with the stored column metadata.

This is related to the concept of **SARGability**.

SARG stands for Search ARGument.

A SARGable predicate is one that an engine can efficiently use with an applicable access path, such as an index, partition boundary, or storage block range.

Not every nontrivial expression prevents pruning. Modern optimizers can rewrite certain functions into equivalent range predicates.

Nevertheless, direct column comparisons are generally more predictable.

### 8.1. Applying DATE() to a timestamp

Potentially inefficient:

```sql
SELECT *
FROM fact_transactions
WHERE CAST(transaction_ts AS DATE) = DATE '2026-12-01';
```

The engine may need to evaluate the conversion before determining which records satisfy the predicate.

More pruning-friendly:

```sql
SELECT *
FROM fact_transactions
WHERE transaction_ts >= TIMESTAMP '2026-12-01 00:00:00'
  AND transaction_ts < TIMESTAMP '2026-12-02 00:00:00';
```

This allows direct comparison with timestamp statistics.

AWS specifically documents cases in which casting a timestamp sort key to a date prevents effective use of that sort key. BigQuery, on the other hand, supports pruning for certain recognized date and timestamp functions.

The behavior depends on the engine and expression. Preserve timestamp type, business time zone and exact date boundaries when comparing the original and rewritten predicates.

### 8.2. Applying YEAR() or EXTRACT()

Potentially inefficient:

```sql
WHERE EXTRACT(YEAR FROM transaction_date) = 2026
```

More predictable:

```sql
WHERE transaction_date >= DATE '2026-01-01'
  AND transaction_date < DATE '2027-01-01'
```

The rewritten query exposes a continuous range that can be compared directly against partition or block boundaries.

### 8.3. Mathematical operations

Potentially inefficient:

```sql
WHERE amount * 2 > 10000
```

Optimized:

```sql
WHERE amount > 5000
```

Another example:

```sql
WHERE customer_id + 1 = 10001
```

Optimized:

```sql
WHERE customer_id = 10000
```

Some optimizers can perform these algebraic transformations automatically. However, decimal precision, rounding, overflow and data types can affect whether a transformation is valid.

### 8.4. String transformations

Potentially inefficient:

```sql
WHERE UPPER(country) = 'INDIA'
```

If stored values contain inconsistent capitalization, metadata based on the original values may not be sufficient to eliminate blocks.

A production solution is to maintain a normalized field:

```text
country_normalized = INDIA
```

Then query:

```sql
WHERE country_normalized = 'INDIA'
```

The normalized field can also be used as a clustering column if the query workload justifies it.

### 8.5. Common expressions and their alternatives

| Potentially inefficient predicate       | More pruning-friendly predicate             |
| --------------------------------------- | ------------------------------------------- |
| `YEAR(order_date) = 2026`               | Direct date range                           |
| `MONTH(order_date) = 12`                | Explicit December ranges for required years |
| `CAST(customer_id AS VARCHAR) = '1001'` | `customer_id = 1001`                        |
| `amount + 100 > 500`                    | `amount > 400`                              |
| `UPPER(country) = 'INDIA'`              | Filter on a normalized country column       |
| `DATE(transaction_ts) = :date`          | Timestamp range                             |
| `ABS(amount) > 1000`                    | `amount > 1000 OR amount < -1000`           |

Function names and rewrite support vary across SQL dialects. These alternatives must preserve the original query semantics.

### 8.6. Why half-open date ranges are preferable

Avoid:

```sql
WHERE transaction_ts BETWEEN
    TIMESTAMP '2026-12-01 00:00:00'
    AND TIMESTAMP '2026-12-01 23:59:59'
```

This can miss transactions with fractional seconds, such as:

```text
2026-12-01 23:59:59.999999
```

Prefer:

```sql
WHERE transaction_ts >= TIMESTAMP '2026-12-01 00:00:00'
  AND transaction_ts < TIMESTAMP '2026-12-02 00:00:00'
```

This is a half-open interval:

```text
[start, end)
```

It is also useful for incremental pipelines, backfills and historical reporting because consecutive ranges do not overlap.

### 8.7. Time zone considerations

Suppose timestamps are stored in UTC, but the business reports transactions according to Indian Standard Time.

An IST business day of December 1 corresponds to the following UTC range:

```text
Start: 2026-11-30 18:30:00 UTC
End:   2026-12-01 18:30:00 UTC
```

Instead of converting every stored timestamp into IST inside the predicate, calculate the UTC boundaries and compare the stored timestamp directly.

For regions observing daylight saving time, derive boundaries using the relevant time-zone rules rather than a fixed UTC offset.

[data-warehouse-diagram:scan-business-day-boundary]

## 9. How do implicit type conversions affect pruning?

Implicit type conversion happens when the SQL engine automatically converts one data type into another to evaluate a comparison.

Consider:

```text
customer_id BIGINT
```

Query:

```sql
WHERE customer_id = '10001'
```

The column is numeric, but the literal is a string.

Depending on the warehouse's coercion rules, the engine might:

- Convert the string literal to a numeric value.
- Convert the numeric column to a string.
- Reject the comparison because the types are incompatible.

These outcomes have different implications.

### 9.1. Conversion of the literal

Conceptually:

```sql
WHERE customer_id = CAST('10001' AS BIGINT)
```

The conversion may be evaluated once, during planning or execution initialization.

The optimizer can still compare the numeric value directly with numeric column statistics.

Pruning can remain effective.

### 9.2. Conversion of the column

Conceptually:

```sql
WHERE CAST(customer_id AS VARCHAR) = '10001'
```

The engine may need to convert many column values before evaluating the condition.

Numeric min-max statistics may no longer be directly applicable.

Additionally, numeric ordering and string ordering are different.

| Example ordering | Sequence |
| --- | --- |
| Numeric magnitude | 2, 10, 100 |
| Illustrative lexicographic string order | '10', '100', '2' |

Therefore, the engine cannot always translate string comparisons into equivalent numeric ranges.

### 9.3. Example involving numeric columns stored as strings

Suppose a raw table stores customer IDs as `VARCHAR`.

```sql
WHERE CAST(customer_id AS BIGINT) = 10001
```

This introduces several problems:

- Repeated conversion overhead.
- Possible invalid numeric values.
- Reduced pruning opportunities.
- Potential changes to identifier semantics.

If the business identifier is genuinely numeric, a curated warehouse table should use an appropriate numeric data type.

If leading zeros are significant, such as customer ID `'00010001'`, it should remain a string.

Choosing the correct type is a data modeling decision, not just a performance decision.

### 9.4. Implicit conversions in joins

Consider:

```sql
SELECT *
FROM fact_transactions f
JOIN dim_customer d
    ON CAST(f.customer_id AS VARCHAR) = d.customer_id;
```

If the fact table contains billions of records, converting its join key introduces additional computation and may interfere with storage pruning or certain optimized join strategies.

The preferred solution is to standardize key types across fact and dimension tables.

```sql
SELECT *
FROM fact_transactions f
JOIN dim_customer d
    ON f.customer_id = d.customer_id;
```

Potential consequences of incompatible join-key types include:

- Additional CPU usage.
- Reduced runtime filtering opportunities.
- Reduced opportunities for optimized colocated or ordered joins.
- Incorrect matching semantics.
- Conversion failures.

### 9.5. Production recommendations

| Data element             | Recommended practice                          |
| ------------------------ | --------------------------------------------- |
| Customer and account IDs | Consistent types across related tables        |
| Financial amounts        | Appropriate DECIMAL or NUMERIC precision      |
| Business dates           | DATE rather than arbitrary strings            |
| Event timestamps         | Consistent timestamp and time-zone semantics  |
| Query parameters         | Match the filtered column's data type         |
| Raw source data          | Validate and normalize before curated storage |
| Join keys                | Avoid repeated runtime casting                |

A useful general rule is:

**When a conversion is necessary, convert the constant or parameter rather than the large stored column, provided the conversion preserves the intended semantics.**

## 10. How different warehouses implement scan optimization

| Feature                        | Amazon Redshift                                                                      | Snowflake                             | Google BigQuery                           | Apache Iceberg                                     |
| ------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------- | ----------------------------------------- | -------------------------------------------------- |
| Explicit table partitioning    | External tables support partitioning; native tables primarily use block organization | Automatic micro-partitions            | Date, time and integer-range partitioning | Partition specifications and transforms            |
| Physical organization          | Sort keys                                                                            | Clustering                            | Clustering                                | Sort order and partition transforms                |
| Fine-grained skipping          | Zone maps                                                                            | Micro-partition metadata              | Block metadata                            | File and column statistics                         |
| Projection pushdown            | Columnar storage                                                                     | Columnar storage                      | Columnar storage                          | Depends on file format and reader                  |
| Predicate pushdown             | Internal and external scans                                                          | Supported scan predicates             | Supported scan predicates                 | Depends on query engine and connector              |
| Additional search optimization | Engine-specific optimizations                                                        | Search Optimization Service           | Search indexes                            | File-format and engine-specific indexes or filters |
| Physical maintenance           | Automatic optimization and vacuuming where necessary                                 | Automatic clustering where configured | Automatic reclustering                    | Compaction and file rewriting                      |

### 10.1. Amazon Redshift

Redshift's principal scan reduction techniques include block-level zone maps, sort keys, columnar storage, and scan predicates.

It can additionally prune external table partitions and push supported operations into external scan processing.

A Redshift distribution key mainly determines how rows are distributed across compute resources. It is primarily used to improve data locality and join efficiency, rather than serving as a substitute for date partition pruning or zone-map elimination.

### 10.2. Snowflake

Snowflake automatically divides table data into micro-partitions.

For each micro-partition, metadata is maintained that helps the engine eliminate unnecessary storage regions.

Overlapping micro-partition value ranges can reduce pruning effectiveness.

For large tables with recurring selective queries, explicit clustering or specialized search optimization may improve performance.

### 10.3. BigQuery

BigQuery combines explicit partitioning with clustered storage blocks and column-level scanning.

Reducing bytes processed is particularly important under on-demand pricing.

Under capacity-based pricing, the primary benefit is improved resource efficiency, throughput and potentially lower execution time.

### 10.4. Apache Iceberg

Consider an Iceberg table created using Spark SQL:

```sql
CREATE TABLE prod.warehouse.fact_transactions
(
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_ts TIMESTAMP,
    amount DECIMAL(18,2)
)
USING iceberg
PARTITIONED BY (
    days(transaction_ts)
);
```

Query:

```sql
SELECT customer_id, SUM(amount)
FROM prod.warehouse.fact_transactions
WHERE transaction_ts >= TIMESTAMP '2026-12-01 00:00:00'
  AND transaction_ts < TIMESTAMP '2026-12-02 00:00:00'
GROUP BY customer_id;
```

Iceberg supports [hidden partitioning](https://iceberg.apache.org/docs/latest/partitioning/), allowing the engine to derive partition predicates from filters on the original timestamp column without requiring a separately queried partition-date field.

[data-warehouse-diagram:access-lakehouse-pruning]

The engine can progressively eliminate irrelevant manifests, data files, row groups and columns.

For Iceberg-based warehouse architectures, maintaining appropriate file sizes, useful file-level statistics, sort order and periodic compaction is important.

## 11. How much data can these techniques save together?

Consider a hypothetical enterprise transaction table.

| Property          | Value            |
| ----------------- | ---------------- |
| Total table size  | 100 TB           |
| History           | 1,000 days       |
| Daily data volume | 100 GB           |
| Number of columns | 100              |
| Partition column  | transaction_date |
| Clustering column | customer_id      |

Query:

```sql
SELECT SUM(amount)
FROM fact_transactions
WHERE transaction_date = DATE '2026-12-01'
  AND customer_id = 50001;
```

Assume:

- Daily partitions are equally sized.
- Block pruning eliminates 99% of the selected partition.
- The remaining data requires columns representing 3% of its size.

| Optimization stage  | Estimated data remaining |
| ------------------- | ------------------------ |
| Original table      | 100 TB                   |
| Partition pruning   | 100 GB                   |
| Block skipping      | 1 GB                     |
| Projection pushdown | 30 MB                    |

#### Combined scan-reduction example

[data-warehouse-diagram:scan-combined-pruning-model]

Under the stated assumptions, 30 MB remains from a 100 TB table: **99.99997% of the original logical volume is eliminated**, or about **3,333,333× less data**. This decimal-unit model assumes 1,000 uniform daily partitions, one selected day, 99% further block elimination and a 3% required-column byte share. It excludes metadata overhead, compression differences, billing minimums and correlations in physical layout.

This explains why improving table organization and query predicates can sometimes deliver significantly larger performance gains than simply increasing compute capacity.

However, a 1,000-fold reduction in scan volume does not necessarily produce a 1,000-fold improvement in execution time. Query startup, joins, aggregation, network communication and other fixed costs still exist.

## 12. How do you verify whether pruning and pushdown are working?

In a production environment, you should never assume that pruning is effective simply because a table is partitioned or clustered.

You must verify the execution plan and actual scan statistics.

[data-warehouse-diagram:scan-pruning-verification]

### 12.1. BigQuery

Use a dry run to estimate query processing volume.

```bash
bq query \
  --use_legacy_sql=false \
  --dry_run \
  'SELECT SUM(amount)
   FROM warehouse.fact_transactions
   WHERE transaction_date = DATE "2026-12-01"'
```

You can also examine job-level metrics.

```sql
SELECT
    job_id,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms,
    cache_hit
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 1 DAY
)
ORDER BY total_bytes_processed DESC
LIMIT 20;
```

Use the region corresponding to your BigQuery jobs.

Important metrics include bytes processed, bytes billed, slot milliseconds and execution-stage information.

Partition pruning can support pre-execution scan estimates. Clustered block pruning may not be fully reflected in dry-run estimates because actual block elimination is determined during execution.

### 12.2. Snowflake

Use Snowsight Query Profile and inspect the TableScan operator.

Relevant metrics include:

| Metric                        | Meaning                                         |
| ----------------------------- | ----------------------------------------------- |
| Partitions scanned            | Micro-partitions read                           |
| Partitions total              | Total candidate table micro-partitions reported |
| Bytes scanned                 | Reported data scan volume                       |
| Rows produced                 | Rows emitted by an operator                     |
| Percentage scanned from cache | Cache contribution                              |

Snowflake exposes pruning information through [Query Profile and query history](https://docs.snowflake.com/en/user-guide/ui-snowsight-activity).

```sql
SELECT
    query_id,
    bytes_scanned,
    partitions_scanned,
    partitions_total,
    ROUND(
        100.0 * (
            1 - partitions_scanned /
            NULLIF(partitions_total, 0)
        ),
        2
    ) AS pruning_percentage
FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
WHERE start_time >= DATEADD(
    day, -1, CURRENT_TIMESTAMP()
)
  AND partitions_total > 0
ORDER BY bytes_scanned DESC;
```

For queries joining multiple tables, use individual TableScan operators to isolate pruning effectiveness for each table.

### 12.3. Amazon Redshift

Inspect the query execution plan:

```sql
EXPLAIN
SELECT SUM(amount)
FROM fact_transactions
WHERE transaction_date = DATE '2026-12-01';
```

Then inspect actual scan metrics:

```sql
SELECT
    query_id,
    table_name,
    step_name,
    input_rows,
    output_rows,
    input_bytes,
    output_bytes,
    blocks_read
FROM sys_query_detail
WHERE query_id = 123456
  AND step_name = 'scan';
```

Redshift's [SYS_QUERY_DETAIL](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html) provides execution-step metrics, including storage blocks read. Compare the same metric level when assessing scan work.

An EXPLAIN plan alone does not establish exactly how much storage was read.

A sequential scan operator can still benefit from block-level pruning.

### 12.4. Apache Spark

```python
df = (
    spark.read.parquet("s3://warehouse/transactions/")
    .filter("transaction_date = '2026-12-01'")
    .filter("amount > 10000")
    .select("customer_id", "amount")
)

df.explain("formatted")
```

For a dataset directory-partitioned by `transaction_date`, look for an illustrative plan such as:

```text
PartitionFilters:
  transaction_date = 2026-12-01

PushedFilters:
  IsNotNull(amount)
  GreaterThan(amount,10000)

ReadSchema:
  customer_id
  amount
```

| Plan component              | What it indicates                            |
| --------------------------- | -------------------------------------------- |
| PartitionFilters            | Filters considered for partition elimination |
| PushedFilters               | Predicates passed to the storage reader      |
| ReadSchema                  | Columns requested from the file reader       |
| DataFilters                 | Data predicates associated with the scan     |
| Dynamic pruning expressions | Potential runtime partition elimination      |

Here the partition date can be supplied by directory metadata. If the date is an ordinary stored data column instead, reading it for the filter can also appear in `ReadSchema`. Then verify actual input bytes, files read, records read, task metrics and scan duration in the Spark UI.

A predicate appearing under `PushedFilters` does not guarantee that it eliminated any row groups.

## 13. Important production considerations

### 13.1. Select physical layout based on workload

Analyze actual query history before choosing partitioning, sorting or clustering columns.

Suppose the workload distribution is:

Illustrative query dimensions include transaction date, customer ID, account ID, country and status. Queries can contain multiple predicates, so do not assume these categories form disjoint percentages; measure actual query history.

A reasonable starting design might be:

```text
Partition column: transaction_date
Primary clustering column: customer_id
Secondary clustering column: account_id
```

However, column selectivity, table size, query importance, update frequency and maintenance costs must also be considered.

### 13.2. Manage clustering degradation

Consider a financial transaction table clustered by transaction date.

New CDC events may contain historical transactions and updates.

If those events are inserted into newly written storage units, the physical date ranges can overlap existing storage ranges.

Over time, this can degrade data skipping.

Illustrative pattern: repeated late and historical writes can increase overlapping ranges over time; an appropriate reorganization can improve locality again. Measure the actual overlap, pruning benefit and maintenance cost rather than assuming a fixed degradation curve.

Potential solutions include Redshift automatic sorting or vacuuming, Snowflake automatic clustering, BigQuery automatic reclustering, and Iceberg sorted data-file rewrites.

These operations have compute, storage and maintenance costs.

### 13.3. Avoid over-partitioning

Partitioning a table by millions of unique customer IDs may result in excessive partition metadata or small data files, depending on the storage system.

Instead of:

```text
Partition by transaction_date and customer_id
```

Consider:

```text
Partition by transaction_date
Cluster or sort by customer_id
```

This combines coarse-grained partition elimination with fine-grained block skipping.

### 13.4. Use precomputed columns for frequent transformations

Suppose many reports contain:

```sql
WHERE LOWER(TRIM(customer_email)) = :email
```

Rather than repeatedly normalizing billions of values, maintain:

```text
customer_email_normalized
```

during ingestion.

Then:

```sql
WHERE customer_email_normalized = :email
```

This reduces repeated computation and makes the predicate easier to optimize.

The trade-off is additional storage and responsibility for keeping the derived column consistent with its source.

### 13.5. Introduce scan-cost guardrails

For large enterprise warehouses, establish appropriate limits and monitoring around expensive queries.

Examples include:

- Required partition filters.
- BigQuery maximum bytes billed settings.
- Query execution timeouts.
- Warehouse workload management.
- Alerts for unusually large scans.
- SQL linting rules for problematic predicates.
- Restrictions on unrestricted `SELECT *` queries against very large tables.
- Performance regression tests for important dashboards.

### 13.6. Track scan amplification

A useful production metric is:

**Scan amplification = Rows examined / Rows matching the filter, measured at a consistent scan-operator boundary.**

Suppose a simple table scan examines 100 million rows to find 10,000 matching rows.

**Example amplification = 100,000,000 / 10,000 = 10,000×.**

The scan amplification factor is 10,000.

This may indicate an unsuitable physical layout, missing pruning predicates, or an inherently difficult access pattern.

Calculate this metric at a consistent scan-operator level. Comparing scanned rows against final aggregated output rows can be misleading because aggregation intentionally reduces row counts.

Other useful operational KPIs include:

| KPI                                 | Purpose                                           |
| ----------------------------------- | ------------------------------------------------- |
| Partition pruning percentage        | Measure coarse-grained elimination                |
| Block pruning percentage            | Measure fine-grained elimination                  |
| Bytes scanned per query             | Identify expensive workloads                      |
| Bytes scanned per dashboard refresh | Track BI efficiency                               |
| P95 query latency                   | Monitor user experience                           |
| File count per partition            | Identify small-file problems                      |
| Clustering overlap or depth         | Detect poor physical organization where supported |
| Reclustering and compaction cost    | Measure maintenance overhead                      |

### 13.7. Compare performance before and after optimization

Use a controlled benchmark.

Keep the dataset, query semantics and compute configuration consistent. Account for result caching and storage caching when comparing runs.

For example:

#### Illustrative optimization benchmark

| Metric | Before | After |
| --- | --- | --- |
| Bytes scanned | 1,000 GB | 10 GB |
| Execution time | 120 seconds | 8 seconds |
| CPU consumption | 600 CPU-seconds | 50 CPU-seconds |

These are hypothetical values for demonstrating benchmark methodology, not measured warehouse results.

The objective is to minimize total workload cost and improve performance, not to maximize the pruning percentage at any cost.

## 14. Scenario-based interview follow-up questions

#### Q1. A query returns one row but scans 10 TB. Why?

The matching record may be located anywhere in the table. If the filtered column is not partitioned, clustered, sorted or supported by an appropriate access path, the warehouse may need to scan most storage blocks.

High query selectivity does not automatically imply high pruning efficiency.

#### Q2. Does predicate pushdown always reduce bytes scanned?

No. It can reduce the number of rows returned from the storage or source layer without reducing physical I/O.

Physical scan reduction requires additional capabilities such as partition pruning, indexes, zone maps or file-level statistics.

#### Q3. Can partition pruning work without a WHERE clause?

Yes, in some circumstances. The optimizer may derive predicates from joins, views, security policies or runtime filtering.

However, it is engine-dependent.

#### Q4. Is a zone map an index?

It can be considered a lightweight storage-level indexing structure, but it is not equivalent to a traditional B-tree index.

It summarizes storage regions rather than locating individual records.

#### Q5. Why not maintain zone maps only on sorted columns?

Unsorted columns can still provide useful elimination opportunities, especially when their natural values correlate with the physical layout.

For example, shipment date may correlate with order date even when the table is sorted only by order date.

#### Q6. Does increasing the warehouse size reduce bytes scanned?

Not inherently.

Increasing compute capacity may allow the warehouse to process the same amount of data faster.

Improving partitioning, clustering, projection and predicates addresses the actual scan volume.

#### Q7. Does a high-cardinality column improve data skipping?

It can, particularly when used for selective equality or range predicates and when records are well organized.

A randomly distributed high-cardinality column can produce overlapping min-max ranges and poor skipping.

High cardinality is neither universally good nor universally bad.

#### Q8. Can a function on a partition column still allow pruning?

Yes. Some optimizers recognize supported functions, monotonic transformations, and equivalent date ranges.

However, arbitrary expressions and UDFs can prevent pruning. Verify the plan instead of assuming all functions behave identically.

#### Q9. Why does a query show a full table scan in EXPLAIN despite using a sort key?

A scan operator may still eliminate storage blocks internally.

The operator name alone does not indicate that every block was read. Check actual block and byte scan metrics.

#### Q10. What happens when a query genuinely needs the entire table?

Pruning provides little benefit if every record is required.

Other optimizations become important, including:

- Column projection.
- Compression.
- Vectorized execution.
- Parallel processing.
- Materialized views.
- Precomputed aggregations.
- Efficient join algorithms.
- Appropriate compute sizing.

Full scans are not inherently bad in analytical databases. Unnecessary full scans are the problem.

## 15. Final interview-ready answer

Modern data warehouses minimize the amount of data scanned through multiple layers of optimization.

**Partition pruning** eliminates complete partitions using partition metadata. **Data skipping** eliminates smaller storage units such as files, blocks, micro-partitions and row groups using metadata such as minimum and maximum values.

**Predicate pushdown** moves filtering closer to the storage or data source layer, reducing unnecessary row processing and data transfer. **Projection pushdown** ensures that only columns required by the query are read.

Zone maps maintain minimum and maximum values for storage blocks, allowing the engine to determine whether a block can possibly satisfy a predicate. Sorting and clustering improve their effectiveness by physically grouping similar values and reducing overlap between storage units.

A query can still scan the complete table despite having a filter if the predicate is not aligned with the physical layout, the filter is insufficiently selective, the data is poorly clustered, or the optimizer cannot derive a usable storage-level predicate.

Functions, UDFs and implicit type conversions applied to stored columns can interfere with pruning. Therefore, I prefer direct, correctly typed predicates, half-open timestamp ranges and consistent data types across warehouse tables.

In production, I would design partitioning and clustering based on actual workload patterns, monitor physical layout degradation, maintain appropriate storage statistics, introduce scan-cost guardrails, and verify optimization effectiveness using actual query execution metrics.

The fundamental distinction I would emphasize in an interview is:

**Filtering determines which records are returned. Pruning determines which records or storage units do not need to be read at all.**
