# How does micro-partition pruning work in Snowflake?

Snowflake uses micro-partition metadata to eliminate storage units that cannot satisfy supported predicates, reducing unnecessary scans while preserving the required query result.

## 1. What is micro-partition pruning?

Micro-partition pruning is a query optimization technique in Snowflake that allows the query engine to **skip micro-partitions that cannot contain data relevant to a query**, thereby reducing data scanning, I/O operations, compute consumption, and query execution time.

Snowflake automatically divides table data into immutable, columnar storage units called micro-partitions.

Each micro-partition:

- Contains approximately 50–500 MB of uncompressed data.
- Stores data in a compressed, columnar format.
- Maintains metadata about its contents.
- Can contain overlapping ranges of column values with other micro-partitions.
- Is automatically created and managed by Snowflake.

Unlike traditional data warehouses, Snowflake does not require users to manually define physical partitions or maintain conventional indexes on standard tables to enable partition pruning.

### How pruning works at a high level

[data-warehouse-diagram:sf-prune-overview]

In the six-range January example, equality to January 15, 2026 selects only MP3 [January 11–15] as a candidate. Five of six ranges can be eliminated: approximately 83.3% pruning.

Instead of scanning all six micro-partitions, Snowflake determines that only MP3 could contain the requested records.

This optimization becomes extremely valuable when tables contain billions of records and terabytes of data.

Pruning uses automatically maintained metadata; no clustering key is required. These are independent teaching examples, not one deployment script. Provision the stated schema, table/column variants, warehouse and privileges first. Later examples use columns such as status or customer_name absent from the initial orders schema, or a VARCHAR rather than numeric ID. Bare WHERE/ON fragments illustrate clauses only. Match types, time zones, collation and complete business/tenant/source keys. Financial aggregates assume consistent currency/unit. See [micro-partitions and pruning](https://docs.snowflake.com/en/user-guide/tables-clustering-micropartitions).

## 2. How does Snowflake identify which micro-partitions to scan?

Whenever data is inserted into a standard Snowflake table, Snowflake creates micro-partitions and maintains metadata describing their contents.

This metadata includes information such as:

- Minimum and maximum column values.
- Number of distinct values.
- Additional properties used for query optimization.
- Clustering and overlap information maintained across micro-partitions.

Consider the following table:

```sql
CREATE TABLE orders (
    order_id NUMBER,
    customer_id NUMBER,
    order_date DATE,
    region VARCHAR(50),
    amount NUMBER(12,2)
);
```

Assume Snowflake creates the following micro-partitions.

| Partition | Minimum order date | Maximum order date | Rows    |
| --------- | ------------------ | ------------------ | ------- |
| MP1       | Jan 1              | Jan 5              | 500,000 |
| MP2       | Jan 6              | Jan 10             | 500,000 |
| MP3       | Jan 11             | Jan 15             | 500,000 |
| MP4       | Jan 16             | Jan 20             | 500,000 |
| MP5       | Jan 21             | Jan 25             | 500,000 |
| MP6       | Jan 26             | Jan 31             | 500,000 |

Now execute:

```sql
SELECT SUM(amount)
FROM orders
WHERE order_date BETWEEN '2026-01-07'
                     AND '2026-01-12';
```

### Internal execution flow

[data-warehouse-diagram:sf-prune-range-flow]

1. **SQL submission**

   The client submits the query to Snowflake.
2. **Parsing and optimization**

   The cloud services layer identifies the table, columns, predicates and aggregation requirements.
3. **Metadata evaluation**

   Snowflake evaluates the requested date range against available partition metadata.
4. **Partition elimination**

   MP1, MP4, MP5 and MP6 are eliminated because their date ranges cannot satisfy the predicate.
5. **Distributed execution**

   Warehouse compute resources scan the required columns from MP2 and MP3, using available cache or underlying storage.
6. **Row filtering and aggregation**

   Nonmatching records are removed, partial aggregations are combined, and the final result is returned.

| Metric                   | Value  |
| ------------------------ | ------ |
| Total micro-partitions   | 6      |
| Micro-partitions scanned | 2      |
| Micro-partitions pruned  | 4      |
| Pruning efficiency       | 66.67% |

An important distinction is that Snowflake does not need to read every partition from remote storage to discover its minimum and maximum values. This information is already available as metadata.

Snowflake can also perform additional pruning during execution when runtime information becomes available.

## 3. How are minimum and maximum column values used?

Minimum and maximum values allow Snowflake to determine whether a micro-partition could possibly contain matching records.

Consider the following partition metadata for the `customer_id` column.

| Partition | Minimum customer ID | Maximum customer ID |
| --------- | ------------------- | ------------------- |
| MP1       | 1                   | 1,000               |
| MP2       | 1,001               | 2,000               |
| MP3       | 2,001               | 3,000               |
| MP4       | 3,001               | 4,000               |
| MP5       | 4,001               | 5,000               |

### 3.1 Equality predicates

```sql
SELECT *
FROM orders
WHERE customer_id = 2500;
```

Snowflake can eliminate any partition where:

**For equality, prune if the search value is below the partition minimum.**

or

**Or prune if the search value is above the partition maximum.**

Only MP3 needs to be considered for scanning.

[data-warehouse-diagram:sf-prune-equality]

### 3.2 Range predicates

```sql
SELECT *
FROM orders
WHERE customer_id BETWEEN 1500 AND 3500;
```

A partition can be eliminated if its range does not intersect the requested range.

In this case:

| Partition | Action  |
| --------- | ------- |
| MP1       | Pruned  |
| MP2       | Scanned |
| MP3       | Scanned |
| MP4       | Scanned |
| MP5       | Pruned  |

### 3.3 Multiple predicates using AND

```sql
SELECT *
FROM orders
WHERE order_date = '2026-01-15'
  AND region = 'INDIA';
```

Assume the following metadata.

| Partition | Date range | Region min–max | Action  |
| --------- | ---------- | -------------- | ------- |
| MP1       | Jan 1–10   | INDIA–USA      | Pruned  |
| MP2       | Jan 11–20  | INDIA–USA      | Scanned |
| MP3       | Jan 11–20  | UK–USA         | Pruned  |
| MP4       | Jan 21–31  | INDIA–USA      | Pruned  |

With an `AND` condition, Snowflake can eliminate a partition if metadata proves that even one of the required conditions cannot be satisfied.

For OR, a partition cannot be eliminated merely because one branch is impossible; every alternative must be ruled out by the usable metadata. Independent column ranges do not prove that all required values coexist in the same row. Residual row predicates still need evaluation where relevant.

[data-warehouse-diagram:sf-prune-boolean]

### 3.4 Minimum and maximum values do not guarantee a match

Suppose a partition contains the following customer IDs:

```text
100, 200, 300, 400, 500
```

Its metadata contains:

```text
MIN = 100
MAX = 500
```

Now execute:

```sql
SELECT *
FROM orders
WHERE customer_id = 350;
```

Based solely on minimum and maximum metadata, Snowflake cannot eliminate this partition because 350 falls within the range.

However, the actual value does not exist.

This illustrates a fundamental principle:

**Partition metadata can prove that a partition cannot contain a matching value, but minimum and maximum metadata alone cannot prove that a matching value exists.**

Additional metadata/features may narrow candidates further. The absence test is one-way: an intersecting range can be a false positive, while an eliminated partition must not contain a result row under the applicable supported semantics.

[data-warehouse-diagram:sf-prune-false-positive]

## 4. Micro-partition pruning vs column pruning vs row filtering

These are three distinct optimizations.

```sql
SELECT customer_id, amount
FROM orders
WHERE order_date = '2026-01-15';
```

[data-warehouse-diagram:sf-prune-three-layers]

| Optimization            | Purpose                                         |
| ----------------------- | ----------------------------------------------- |
| Micro-partition pruning | Eliminates irrelevant storage partitions        |
| Column pruning          | Reads only columns required by the query        |
| Row filtering           | Removes nonmatching records within scanned data |

The query requires three columns:

- `customer_id` for output.
- `amount` for output.
- `order_date` for filtering.

Snowflake can avoid reading `order_id` and `region`.

This is why a well-designed query can scan significantly fewer bytes than the total size of the candidate micro-partitions.

## 5. Why might a query scan most micro-partitions despite having a WHERE clause?

A WHERE clause does not guarantee effective pruning.

[data-warehouse-diagram:sf-prune-where]

The effectiveness depends on the physical distribution of data, predicate selectivity, available metadata, and whether the optimizer can exploit that metadata.

### 5.1 Overlapping micro-partition ranges

This is one of the most common reasons for inefficient pruning.

Consider two tables containing identical logical data.

**Table A — well-clustered data**

| Partition | Minimum customer ID | Maximum customer ID |
| --------- | ------------------- | ------------------- |
| MP1       | 1                   | 1,000               |
| MP2       | 1,001               | 2,000               |
| MP3       | 2,001               | 3,000               |
| MP4       | 3,001               | 4,000               |

**Table B — randomly distributed data**

| Partition | Minimum customer ID | Maximum customer ID |
| --------- | ------------------- | ------------------- |
| MP1       | 1                   | 3,999               |
| MP2       | 5                   | 4,000               |
| MP3       | 2                   | 3,998               |
| MP4       | 10                  | 3,990               |

Execute the same query against both tables:

```sql
SELECT *
FROM orders
WHERE customer_id = 2500;
```

[data-warehouse-diagram:sf-prune-overlap]

For customer_id = 2500, the organized four-range layout needs only its third candidate (75% eliminated). All four broad ranges in the random layout contain that value in their min/max span, so basic range pruning eliminates none.

Table B must consider all four partitions under basic min/max pruning because every partition could contain customer ID 2500.

Even if the query returns only one record, it might scan the entire table.

### 5.2 Filtering on a poorly clustered column

Suppose data is naturally organized by `order_date`.

```sql
SELECT *
FROM orders
WHERE order_date = '2026-01-15';
```

This query might achieve excellent pruning.

However:

```sql
SELECT *
FROM orders
WHERE customer_id = 987654;
```

Customer IDs might be distributed throughout all date-based micro-partitions.

Consequently, Snowflake may need to scan most partitions.

The same table can therefore have excellent pruning for one query pattern and poor pruning for another.

### 5.3 Functions applied to filter columns

Consider:

```sql
SELECT *
FROM orders
WHERE TO_CHAR(order_date, 'YYYY-MM') = '2026-01';
```

Depending on the expression and optimizer capabilities, this can make metadata-based elimination more difficult.

A more pruning-friendly alternative is:

```sql
SELECT *
FROM orders
WHERE order_date >= DATE '2026-01-01'
  AND order_date <  DATE '2026-02-01';
```

Other examples include:

```sql
WHERE UPPER(customer_name) = 'RAHUL'
```

```sql
WHERE ABS(transaction_amount) > 10000
```

```sql
WHERE TRY_TO_NUMBER(customer_id) = 1000
```

Direct comparisons against correctly typed columns generally make it easier to exploit metadata.

However, applying a function does **not always prevent pruning**. Snowflake can optimize certain expressions and derive equivalent ranges. Newer Snowflake Optima metadata capabilities can also improve pruning for recurring expression-based filters where available. Actual behavior should be confirmed using the query profile.

### 5.4 Low-selectivity predicates

Consider:

```sql
SELECT *
FROM orders
WHERE status = 'COMPLETED';
```

If 95% of the records have a status of `COMPLETED`, almost every micro-partition may contain matching records.

Even an effectively clustered table might need to scan most of its data.

This is not necessarily an optimization problem. The query genuinely requires a large proportion of the table.

### 5.5 Broad date ranges

```sql
SELECT SUM(amount)
FROM orders
WHERE order_date >= '2020-01-01';
```

If the table contains data from 2020 through 2026, this predicate covers nearly the entire table.

Pruning cannot eliminate data that the query actually requires.

### 5.6 Implicit or explicit type conversions

Suppose `customer_id` is stored as a `VARCHAR`.

```sql
SELECT *
FROM orders
WHERE TRY_TO_NUMBER(customer_id) = 12345;
```

Converting the stored values during query execution can reduce the optimizer's ability to use metadata.

If the IDs are stored in a canonical string format and string comparison has the intended semantics, use:

```sql
SELECT *
FROM orders
WHERE customer_id = '12345';
```

Alternatively, redesign the column with an appropriate numeric type if the business domain supports it.

Do not change numeric comparison to string comparison blindly, especially when values contain leading zeros or inconsistent formatting.

### 5.7 Subqueries and complex expressions

```sql
SELECT *
FROM orders
WHERE order_date = (
    SELECT MAX(processing_date)
    FROM pipeline_control
);
```

Snowflake documents limitations on using subquery predicates for micro-partition pruning, even when the subquery ultimately returns a constant.

For an ETL pipeline, one alternative is to retrieve the processing date first and supply it as a typed parameter to the main query.

Conceptually:

```sql
SET processing_date = (
    SELECT MAX(processing_date)
    FROM pipeline_control
);
```

```sql
SELECT *
FROM orders
WHERE order_date = $processing_date;
```

Measure any improvement using the actual profile. Materializing the processing date separately creates a fixed application boundary and may change behavior if control data changes between statements; require the intended consistent cutoff/snapshot. Handle an empty control table/NULL or invalid date explicitly. A typed bound value is different from runtime join-based pruning, and neither is a blanket guarantee for every query.

### 5.8 Frequent updates, deletes and MERGE operations

Snowflake micro-partitions are immutable.

When records are modified, Snowflake can create replacement micro-partitions and retire affected existing ones.

Over time, workloads involving the following can alter clustering quality:

- Random updates across historical records.
- Late-arriving events.
- CDC-based upserts.
- Historical backfills.
- Randomly ordered inserts.

This can increase the overlap between micro-partitions, resulting in deteriorating pruning performance.

## 6. How do data insertion patterns influence pruning?

Data insertion patterns significantly influence natural clustering.

Snowflake creates micro-partitions as data is loaded. Consequently, data arriving in a naturally ordered manner often achieves better pruning on the corresponding columns.

### 6.1 Sequential date-based ingestion

Consider a transaction pipeline that loads data daily.

```text
January 1 → January 2 → January 3 → January 4
```

The resulting layout might resemble:

| Partition | Minimum date | Maximum date |
| --------- | ------------ | ------------ |
| MP1       | Jan 1        | Jan 1        |
| MP2       | Jan 2        | Jan 2        |
| MP3       | Jan 3        | Jan 3        |
| MP4       | Jan 4        | Jan 4        |

A date-based query can eliminate most irrelevant partitions.

```sql
SELECT SUM(transaction_amount)
FROM transactions
WHERE transaction_date = '2026-01-03';
```

This ingestion pattern is common in:

- Time-series applications.
- Application logs.
- Kafka event pipelines.
- IoT telemetry.
- Financial transactions.
- Daily incremental ETL pipelines.

These workloads can achieve good natural clustering without an explicit clustering key.

### 6.2 Randomly ordered ingestion

Suppose historical data from an entire year is shuffled before loading.

Every micro-partition might contain records from January through December.

| Partition | Minimum date | Maximum date |
| --------- | ------------ | ------------ |
| MP1       | Jan 1        | Dec 31       |
| MP2       | Jan 2        | Dec 30       |
| MP3       | Jan 1        | Dec 31       |
| MP4       | Jan 3        | Dec 29       |

A query targeting a single day may still scan every partition.

[data-warehouse-diagram:sf-prune-insertion]

### 6.3 Loading data in sorted order

For an initial historical load, one approach is to create a table from ordered source data.

```sql
CREATE TABLE orders_optimized AS
SELECT *
FROM orders_raw
ORDER BY order_date, customer_id;
```

This can improve initial data locality.

For example:

```sql
INSERT INTO orders_optimized
SELECT *
FROM staging_orders
ORDER BY order_date, customer_id;
```

However, there are important limitations:

- Sorting consumes compute resources.
- Distributed loading may not produce perfectly ordered partitions.
- Subsequent inserts and updates can degrade the original layout.
- This does not establish a permanent physical ordering guarantee.
- Sorting each incoming batch does not eliminate overlap with previously loaded batches.

The benefit should be confirmed using clustering statistics and representative queries.

### 6.4 Late-arriving data

Consider a Kafka-based transaction ingestion pipeline.

```text
Current ingestion date: December 12
Incoming transaction dates:
    December 12
    December 11
    November 25
    September 15
```

Although the records arrive in the same ingestion batch, their business event timestamps span several months.

This can produce micro-partitions with wide event-date ranges.

An important design decision is whether to optimize for:

```text
event_timestamp
```

or:

```text
ingestion_timestamp
```

| Column              | Advantage                       | Limitation                                     |
| ------------------- | ------------------------------- | ---------------------------------------------- |
| Ingestion timestamp | Naturally follows arrival order | Poor fit for historical business-event queries |
| Event timestamp     | Better for business reporting   | Late arrivals can disrupt clustering           |
| Business date       | Useful for daily reporting      | Less granular for intraday workloads           |

For a financial transaction warehouse, business queries might primarily filter on transaction date, while ingestion timestamp is used for operational monitoring and reconciliation.

Prioritize the reporting/filter contract rather than assuming arrival time and business time are interchangeable.

[data-warehouse-diagram:sf-prune-late-data]

### 6.5 CDC and MERGE workloads

Consider an incremental CDC pipeline:

```sql
MERGE INTO transactions t
USING staging_cdc s
ON t.transaction_id = s.transaction_id

WHEN MATCHED AND s.operation = 'DELETE'
    THEN DELETE

WHEN MATCHED AND s.operation = 'UPDATE'
    THEN UPDATE SET
        t.amount = s.amount,
        t.status = s.status

WHEN NOT MATCHED AND s.operation = 'INSERT'
    THEN INSERT (
        transaction_id,
        transaction_date,
        amount,
        status
    )
    VALUES (
        s.transaction_id,
        s.transaction_date,
        s.amount,
        s.status
    );
```

If CDC events modify transactions distributed across several years, Snowflake may need to locate matching records across numerous micro-partitions.

This introduces two potential performance problems:

1. Expensive scans while identifying target records.
2. Deterioration of clustering due to repeated data modifications.

Possible solutions include batching changes, reducing unnecessary updates, deduplicating CDC events, and adding safe target-side pruning predicates where supported by business semantics.

For example:

```sql
ON t.transaction_id = s.transaction_id
AND t.transaction_date = s.transaction_date
```

The additional date match is safe only when it identifies the existing target version under an immutable-date contract, including delete/update events. A date change can miss the old row and create a duplicate; a missing date can miss a delete. This simplified MERGE illustrates scanning and layout effects, not a full replay-safe CDC implementation. Validate one source row per complete key and authoritative event order; stale events, physical deletes and replay require version-aware handling/tombstones and durable rejection evidence.

[data-warehouse-diagram:sf-prune-cdc]

## 7. What is micro-partition overlap and clustering depth?

### Micro-partition overlap

Overlap occurs when multiple micro-partitions contain intersecting value ranges for a particular column or clustering expression.

Consider:

| Partition | Minimum | Maximum |
| --------- | ------- | ------- |
| MP1       | 1       | 100     |
| MP2       | 80      | 180     |
| MP3       | 90      | 250     |
| MP4       | 200     | 300     |

A query filtering for value 95 potentially scans MP1, MP2 and MP3.

The greater the overlap, the more candidate partitions may need to be scanned.

### Clustering depth

Clustering depth describes the average depth of overlapping micro-partitions for specified columns or expressions.

A lower value generally indicates better clustering with respect to those expressions.

| Clustering depth | Illustrative interpretation                   |
| ---------------- | --------------------------------------------- |
| 1                | Excellent clustering                          |
| 2–5              | Relatively low overlap                        |
| 10–50            | Potentially significant overlap               |
| 100+             | Potentially substantial pruning opportunities |

These are illustrative interpretations, not official Snowflake thresholds. Acceptable clustering depth depends on table size, cardinality, query patterns and business SLAs.

Depth/overlap describe organization relative to particular expressions; point depth at 95 in this example is three, not the system’s table average. High depth alone is not a maintenance SLA or a reason to pay for reclustering.

[data-warehouse-diagram:sf-prune-depth]

## 8. How would you measure pruning effectiveness?

### 8.1 Calculate the partition pruning ratio

The primary metric is:

**Pruning efficiency = (1 − partitions scanned / total partitions) × 100, for a nonzero total.**

Suppose:

- Total micro-partitions: 100,000
- Scanned micro-partitions: 500

**For 500 scanned of 100,000: (1 − 500 / 100,000) × 100.**

**This yields 99.5% pruning.**

[data-warehouse-diagram:sf-prune-ratio]

100,000 total minus 500 scanned = 99,500 eliminated. Scanned fraction is 0.5%, so pruning is 99.5%. A zero total has no defined ratio.

However, pruning efficiency must be interpreted relative to query selectivity.

For example, if a query requests 50% of the table and scans 50% of its micro-partitions, that could represent excellent pruning.

If a query requests 0.01% of the data and scans 90% of its micro-partitions, that indicates a potential physical data organization problem.

### 8.2 Use Snowflake Query Profile

Navigate to:

**Snowsight → Monitoring → Query History → Select query → Query Profile**

Inspect the `TableScan` operator.

Important metrics include:

| Metric                        | What it indicates                      |
| ----------------------------- | -------------------------------------- |
| Partitions scanned            | Number of partitions accessed          |
| Partitions total              | Number of available partitions         |
| Bytes scanned                 | Volume of data scanned                 |
| Percentage scanned from cache | Data served from warehouse-local cache |
| Operator execution time       | Time spent on the operation            |
| Output rows                   | Records emitted by the operator        |
| Bytes spilled                 | Memory pressure during execution       |

Consider the following illustrative profile.

[data-warehouse-diagram:sf-prune-scan-profile]

Hypothetical TableScan: 18,500 of 20,000 partitions scanned (92.5%), 1,500 eliminated (7.5%), 740 GB scanned and 250 scan-output rows. This is a candidate for investigating a simple selective scan, not proof from final result cardinality alone.

If this is a simple selective query, scanning 740 GB to produce 250 matching rows is a strong reason to investigate table clustering and predicate efficiency.

For queries involving aggregations, joins or other transformations, a small final result alone does not prove inefficient pruning.

Snowflake recommends inspecting partition statistics at the individual table-scan level.

### 8.3 Use QUERY_HISTORY

You can automate pruning analysis using the Snowflake account usage views.

```sql
SELECT
    query_id,
    query_text,
    warehouse_name,
    partitions_total,
    partitions_scanned,

    partitions_total - partitions_scanned
        AS partitions_pruned,

    ROUND(
        100.0 * (
            1 - partitions_scanned /
                NULLIF(partitions_total, 0)
        ),
        2
    ) AS pruning_percentage,

    ROUND(
        bytes_scanned / POWER(1024, 3),
        2
    ) AS gib_scanned,

    total_elapsed_time / 1000.0
        AS elapsed_seconds

FROM snowflake.account_usage.query_history

WHERE start_time >= DATEADD(
    DAY, -7, CURRENT_TIMESTAMP()
)
AND partitions_total > 0
AND UPPER(execution_status) = 'SUCCESS'

ORDER BY bytes_scanned DESC

LIMIT 100;
```

Example output:

| Query | Total partitions | Scanned | Pruning | GB scanned |
| ----- | ---------------- | ------- | ------- | ---------- |
| Q1    | 100,000          | 500     | 99.5%   | 25         |
| Q2    | 100,000          | 85,000  | 15%     | 4,250      |
| Q3    | 50,000           | 1,000   | 98%     | 50         |
| Q4    | 80,000           | 72,000  | 10%     | 3,600      |

This identifies expensive query candidates for investigation.

Remember that query-history statistics can aggregate activity across multiple tables in a query. For complex joins, use operator-level metrics to identify the specific problematic table.

Account Usage has latency; use supported immediate interfaces for current incidents. The query normalizes status casing and labels 1024-based byte values as GiB. Query text/name matching is workload discovery, not precise table identity attribution. Compare metrics from the same source: profile/history/operator interfaces can account for bytes differently.

### 8.4 Use GET_QUERY_OPERATOR_STATS

This function enables programmatic inspection of individual execution operators.

```sql
SELECT
    step_id,
    operator_id,
    operator_type,
    operator_attributes:table_name::VARCHAR
        AS table_name,

    operator_statistics:pruning:partitions_total::NUMBER
        AS partitions_total,

    operator_statistics:pruning:partitions_scanned::NUMBER
        AS partitions_scanned,

    operator_statistics:io:bytes_scanned::NUMBER
        AS bytes_scanned

FROM TABLE(
    GET_QUERY_OPERATOR_STATS('<query_id>')
)

WHERE operator_type = 'TableScan';
```

Use query ID, step_id and operator_id together when examining multi-step execution. The function supports completed queries in its documented recent window and requires appropriate access. A missing statistic is not necessarily zero.

[data-warehouse-diagram:sf-prune-operators]

Example:

| Table             | Total partitions | Scanned | Pruning |
| ----------------- | ---------------- | ------- | ------- |
| FACT_TRANSACTIONS | 100,000          | 90,000  | 10%     |
| DIM_CUSTOMER      | 500              | 10      | 98%     |
| DIM_PRODUCT       | 200              | 4       | 98%     |

Now you can identify that the transaction fact table is the primary pruning bottleneck.

The function returns operator-specific execution statistics, which can also be integrated into custom performance-monitoring applications.

### 8.5 Use EXPLAIN

You can inspect estimated pruning without executing the full query.

```sql
EXPLAIN USING TEXT

SELECT SUM(amount)
FROM orders
WHERE order_date >= '2026-01-01'
  AND order_date <  '2026-02-01';
```

Important output fields include:

| Field                | Meaning                                         |
| -------------------- | ----------------------------------------------- |
| `partitionsTotal`    | Total partitions considered                     |
| `partitionsAssigned` | Partitions remaining after compile-time pruning |
| `bytesAssigned`      | Estimated bytes assigned for scanning           |

Example:

```text
Operation: TableScan
Partitions Total: 100000
Partitions Assigned: 1200
```

Estimated compile-time pruning:

**Estimated compile-time pruning = (1 − 1,200 / 100,000) × 100 = 98.8%.**

Assigned partitions/bytes are compile-time upper bounds; supported runtime information may further prune actual scans. EXPLAIN does not execute the target query or measure actual cache behavior, spills or achieved latency.

[data-warehouse-diagram:sf-prune-explain]

### 8.6 Use SYSTEM$CLUSTERING_INFORMATION

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'ANALYTICS.PUBLIC.ORDERS',
    '(ORDER_DATE)'
);
```

Illustrative response:

```json
{
    "cluster_by_keys": "LINEAR(ORDER_DATE)",
    "total_partition_count": 100000,
    "total_constant_partition_count": 5000,
    "average_overlaps": 85.2,
    "average_depth": 64.7,
    "partition_depth_histogram": {
        "00001": 5000,
        "00016": 10000,
        "00032": 15000,
        "00064": 30000,
        "00128": 40000
    }
}
```

Important fields:

| Field                            | Description                                              |
| -------------------------------- | -------------------------------------------------------- |
| `total_partition_count`          | Number of micro-partitions                               |
| `total_constant_partition_count` | Partitions that have reached a constant clustering state |
| `average_overlaps`               | Average overlapping partition count                      |
| `average_depth`                  | Average overlap depth                                    |
| `partition_depth_histogram`      | Distribution of clustering depth                         |

You can evaluate clustering on alternative columns without necessarily defining those columns as a permanent clustering key.

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'ANALYTICS.PUBLIC.ORDERS',
    '(CUSTOMER_ID)'
);
```

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'ANALYTICS.PUBLIC.ORDERS',
    '(ORDER_DATE, REGION)'
);
```

A simpler alternative is:

```sql
SELECT SYSTEM$CLUSTERING_DEPTH(
    'ANALYTICS.PUBLIC.ORDERS',
    '(ORDER_DATE)'
);
```

This shortened JSON illustrates Clustering Classic. Optima does not expose total_constant_partition_count or partition_depth_histogram; inspect version/available fields rather than assuming every response has them. Candidate expressions describe the current layout, not a post-reclustering simulation. See [clustering information](https://docs.snowflake.com/en/sql-reference/functions/system_clustering_information).

### 8.7 Use TABLE_PRUNING_HISTORY

For production-wide monitoring, Snowflake provides a dedicated table-level pruning history view.

```sql
SELECT
    table_id,
    database_name,
    schema_name,
    table_name,

    SUM(num_scans) AS total_scans,

    SUM(partitions_scanned)
        AS partitions_scanned,

    SUM(partitions_pruned)
        AS partitions_pruned,

    ROUND(
        100.0 * SUM(partitions_pruned) /
        NULLIF(
            SUM(partitions_scanned) +
            SUM(partitions_pruned),
            0
        ),
        2
    ) AS pruning_percentage

FROM snowflake.account_usage.table_pruning_history

WHERE start_time >= DATEADD(
    DAY, -7, CURRENT_TIMESTAMP()
)

GROUP BY
    table_id,
    database_name,
    schema_name,
    table_name

ORDER BY partitions_scanned DESC;
```

Related views include:

- `TABLE_QUERY_PRUNING_HISTORY` — analyzes pruning for table and query patterns.
- `COLUMN_QUERY_PRUNING_HISTORY` — provides column-level access and pruning information.
- `SEARCH_OPTIMIZATION_BENEFITS` — measures additional pruning attributable to search optimization.

These histories support recurring workload analysis. NUM_SCANS counts scan operations (SELECT and DML), not necessarily unique queries; repeated scans are not unique physical partition counts. TABLE_PRUNING_HISTORY can lag up to six hours, excludes hybrid tables, and has a documented per-query scan capture bound. Group by stable table identity and labels, and use the weighted summed denominator rather than averaging per-query percentages. See [pruning history scope](https://docs.snowflake.com/en/sql-reference/account-usage/table_pruning_history).

## 9. How would you improve micro-partition pruning?

### 9.1 Rewrite inefficient predicates

[data-warehouse-diagram:sf-prune-improve]

Before optimization:

```sql
SELECT SUM(amount)
FROM transactions
WHERE TO_CHAR(transaction_date, 'YYYY-MM')
      = '2026-01';
```

After optimization:

```sql
SELECT SUM(amount)
FROM transactions
WHERE transaction_date >= '2026-01-01'
  AND transaction_date <  '2026-02-01';
```

Prefer simple and logically equivalent predicates where possible.

This should generally be investigated before introducing paid storage optimization features.

### 9.2 Define an appropriate clustering key

For a very large transaction table primarily accessed by date:

```sql
ALTER TABLE transactions
CLUSTER BY (transaction_date);
```

For workloads commonly filtering by region and date:

```sql
ALTER TABLE transactions
CLUSTER BY (region, transaction_date);
```

For a high-cardinality timestamp:

```sql
ALTER TABLE transactions
CLUSTER BY (TO_DATE(transaction_timestamp));
```

Reducing timestamp granularity can make clustering maintenance more practical while preserving useful chronological organization.

A clustering key allows Snowflake to maintain data locality around the specified columns or expressions.

These DDL snippets are alternative clustering-key definitions, not multiple independent keys on the same table. Review the intended version and billing: current Optima uses ingestion-volume billing under its documented rules, while Classic uses serverless compute. Rewrites can retain old physical data. Defining a key can start asynchronous maintenance and does not instantly guarantee the intended layout or a speedup.

### 9.3 Use Search Optimization Service

Suppose the table is naturally clustered by transaction date, but applications frequently perform highly selective transaction-ID lookups.

```sql
SELECT *
FROM transactions
WHERE transaction_id = 'TXN123456789';
```

Clustering by a nearly unique transaction ID may be expensive or unsuitable for the broader analytical workload.

Search Optimization Service can be an alternative.

```sql
ALTER TABLE transactions
ADD SEARCH OPTIMIZATION
ON EQUALITY(transaction_id);
```

It maintains an additional search access structure that helps eliminate partitions for supported lookup patterns.

This is especially useful for selective equality searches on large tables.

Search optimization requires an eligible Snowflake edition and incurs maintenance and storage costs.

### 9.4 Choose the appropriate optimization technique

| Technique           | Best suited for                                | Cost considerations               |
| ------------------- | ---------------------------------------------- | --------------------------------- |
| Natural clustering  | Ordered append-only ingestion                  | Usually no dedicated maintenance  |
| Predicate rewriting | Inefficient query expressions                  | Minimal additional infrastructure |
| Explicit clustering | Repeated range-based analytics on large tables | Reclustering compute and storage  |
| Search optimization | Highly selective point lookups                 | Search access path maintenance    |
| Materialized views  | Repeated expensive query patterns              | Storage and refresh costs         |
| Larger warehouse    | CPU, memory and execution bottlenecks          | Higher compute rate               |

Increasing warehouse size is not generally the first solution to poor pruning.

A larger warehouse may process unnecessary data faster, but it does not inherently fix overlapping partition ranges.

## 10. Practical experiment: demonstrate micro-partition pruning

The following is a controlled experiment design, not an executed benchmark. Use an approved isolated scratch database/schema, a dedicated warehouse and distinct temporary names. Both tables originate from the same generated dataset, and all temp tables must remain in the same session. Sorting/randomizing and scanning consume compute; record the actual row/partition counts and restore prior session settings afterward.

[data-warehouse-diagram:sf-prune-experiment]

### Step 1: Generate test data

```sql
CREATE OR REPLACE TEMPORARY TABLE orders_base AS

WITH generated AS (
    SELECT
        ROW_NUMBER() OVER (ORDER BY SEQ4())
            AS order_id
    FROM TABLE(
        GENERATOR(ROWCOUNT => 10000000)
    )
)

SELECT
    order_id,

    MOD(order_id, 1000000)
        AS customer_id,

    DATEADD(
        DAY,
        MOD(order_id, 365),
        DATE '2025-01-01'
    ) AS order_date,

    MOD(order_id, 10000) / 10.0
        AS amount

FROM generated;
```

### Step 2: Create an ordered table

```sql
CREATE OR REPLACE TEMPORARY TABLE orders_sorted AS

SELECT *
FROM orders_base
ORDER BY order_date;
```

### Step 3: Create a randomly ordered table

```sql
CREATE OR REPLACE TEMPORARY TABLE orders_random AS

SELECT *
FROM orders_base
ORDER BY RANDOM();
```

### Step 4: Disable persisted result reuse

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

This disables persisted query-result reuse, but does not disable the warehouse's local data cache.

### Step 5: Execute equivalent queries

```sql
SELECT SUM(amount)
FROM orders_sorted
WHERE order_date = DATE '2025-06-15';
```

```sql
SELECT SUM(amount)
FROM orders_random
WHERE order_date = DATE '2025-06-15';
```

### Step 6: Compare the query profiles

Illustrative expected results:

### Sorted vs randomly distributed data

[data-warehouse-diagram:sf-prune-experiment-results]

Hypothetical: 100 partitions in each table, with one candidate in the sorted layout (1% scanned, 99% pruned) versus 100 in the random layout (100% scanned). A compact ten-million-row table may have far fewer than 100 actual partitions; this number is not an expected output of the generator.

| Metric                 | Sorted table | Random table |
| ---------------------- | ------------ | ------------ |
| Total partitions       | 100          | 100          |
| Scanned partitions     | 1            | 100          |
| Pruning efficiency     | 99%          | 0%           |
| Result correctness     | Identical    | Identical    |
| Expected scanning cost | Lower        | Higher       |

These partition counts and results are illustrative, not measured benchmark results. Actual counts depend on compression, row size, Snowflake's physical layout and optimizer behavior. If the generated table has too few partitions to show a meaningful difference, increase the dataset size.

Control data/results, warehouse generation/size/clusters, concurrency, local cold/warm cache, QAS/Optima, roles/settings and maintenance. USE_CACHED_RESULT = FALSE alone does not make the local cache cold. Repeat representative filters, use actual profile counts, validate equal outputs, and restore prior settings. ORDER BY during CTAS is a locality tactic, not a permanent partition/order guarantee.

## 11. Production scenario: a 10 TB financial transaction table

Suppose you manage a financial data warehouse with the following characteristics.

| Characteristic    | Value                     |
| ----------------- | ------------------------- |
| Table size        | 10 TB                     |
| Records           | 20 billion                |
| Data retention    | 5 years                   |
| Daily ingestion   | 50 GB                     |
| Primary queries   | Daily and monthly reports |
| Secondary queries | Transaction ID lookups    |
| Updates           | Continuous CDC            |
| Current query SLA | 10 seconds                |

A daily reporting query takes 120 seconds.

```sql
SELECT
    region,
    SUM(transaction_amount)

FROM fact_transactions

WHERE transaction_date = '2026-12-10'

GROUP BY region;
```

Query Profile indicates:

- Total partitions: 200,000.
- Scanned partitions: 160,000.
- Pruning efficiency: 20%.

The query requests one day but scans 80% of the partitions in the hypothetical layout.

[data-warehouse-diagram:sf-prune-case]

### Step 1: Identify the root cause

Check the query profile, predicate data types, clustering information, historical loading patterns and the frequency of late-arriving data.

Determine whether the issue is caused by poor clustering, ineffective predicates, or both.

### Step 2: Evaluate candidate clustering expressions

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'FINANCE.PUBLIC.FACT_TRANSACTIONS',
    '(TRANSACTION_DATE)'
);
```

### Step 3: Implement clustering if justified

```sql
ALTER TABLE fact_transactions
CLUSTER BY (transaction_date);
```

Allow Snowflake's clustering maintenance mechanism to reorganize data as appropriate.

### Step 4: Optimize transaction-ID lookups separately

```sql
ALTER TABLE fact_transactions
ADD SEARCH OPTIMIZATION
ON EQUALITY(transaction_id);
```

This allows different optimization mechanisms to support different access patterns.

### Step 5: Measure before-and-after performance

[data-warehouse-diagram:sf-prune-case-results]

Illustrative 200,000-partition table: before, 160,000 scanned (20% pruned), 120 seconds; after, 600 scanned (99.7% pruned), eight seconds. Partition-count ratio is about 266.7× and runtime ratio is 15×. This is not a measured guarantee or proof that multiple enabled features each caused the same speedup.

Notice that a 266.7x reduction in partitions scanned does not necessarily produce a 266.7x performance improvement.

Query execution also involves compilation, warehouse provisioning, joins, aggregation, network communication, caching and result processing.

### Step 6: Evaluate the cost-benefit ratio

Suppose the following hypothetical daily credit consumption.

| Component                       | Before      | After      |
| ------------------------------- | ----------- | ---------- |
| Query compute                   | 200 credits | 50 credits |
| Clustering maintenance          | 0           | 20 credits |
| Search optimization maintenance | 0           | 10 credits |
| Total                           | 200 credits | 80 credits |

Net savings:

**Modeled recurring net savings = 200 − 80 = 120 credits/day.**

**Modeled recurring cost reduction = 120 / 200 × 100 = 60%.**

The modeled recurring comparison is 200 query credits before versus 50 query + 20 clustering + 10 SOS after = 80, saving 120 credits/day (60%). Include initial build, actual applicable service rates, storage and idle metering; avoid double-counting attribution and already included service totals.

[data-warehouse-diagram:sf-prune-cost]

Pruning reduces processing work, but Snowflake warehouse billing is not directly proportional to the number of bytes scanned. Savings materialize through reduced warehouse runtime, higher throughput, smaller compute requirements, or reduced scaling requirements.

## 12. Production monitoring strategy

For a large Snowflake environment, I would establish the following monitoring framework.

| Metric                    | Purpose                               | Example alert condition               |
| ------------------------- | ------------------------------------- | ------------------------------------- |
| Partition scan ratio      | Detect inefficient scans              | Above 50% for known selective queries |
| Bytes scanned             | Detect increasing scan volumes        | 2x historical baseline                |
| Clustering depth          | Detect physical degradation           | Sustained increase over baseline      |
| Query P95 latency         | Monitor business SLA                  | Above 10 seconds                      |
| Clustering credits        | Control maintenance costs             | Above daily budget                    |
| Search optimization costs | Evaluate lookup optimization          | Cost exceeds measured benefit         |
| Cache utilization         | Distinguish cache and pruning effects | Significant decline                   |
| Query frequency           | Prioritize optimization opportunities | High-frequency expensive queries      |

These thresholds are examples and should be established from actual workload baselines.

A production monitoring pipeline could look like this:

[data-warehouse-diagram:sf-prune-monitoring]

Group patterns using parameterized hashes with their versions and relevant warehouse/data/role/selectivity context. Include failures and user-visible latency alongside successful execution stats. A growing table can have a lower scan fraction yet more absolute bytes, so monitor both work volume and ratios.

This makes it possible to detect whether a frequently executed query is gradually scanning more partitions as data grows or clustering deteriorates.

## 13. Micro-partition pruning vs traditional partition pruning

| Feature                      | Snowflake micro-partition pruning       | Traditional partition pruning                |
| ---------------------------- | --------------------------------------- | -------------------------------------------- |
| Partition creation           | Automatic                               | Commonly user-defined                        |
| Partition size               | Fine-grained storage units              | Depends on partitioning strategy             |
| Metadata                     | Automatically maintained                | Depends on database and format               |
| Partitioning columns         | Metadata supports multiple columns      | Usually explicitly defined partition columns |
| Overlapping ranges           | Possible                                | Often disjoint for range partitions          |
| Manual partition maintenance | Not required                            | May be required                              |
| Data reorganization          | Clustering mechanisms                   | Engine-specific maintenance                  |
| User control                 | Indirect through loading and clustering | More explicit                                |

For example, in a traditional Hive-style data lake:

```text
s3://transactions/year=2026/month=12/day=10/
```

A query filtering on the partition columns can eliminate entire directories or corresponding partition entries.

Snowflake instead manages the physical micro-partitions internally and uses their metadata to determine which storage units are relevant.

Snowflake's approach reduces manual partition management while supporting fine-grained elimination.

## 14. Common interview follow-up questions

| Question                                                              | Answer                                                                          |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Does Snowflake require a clustering key for pruning?                  | No. Automatic metadata-based pruning works without an explicit clustering key.  |
| Can Snowflake prune partitions without reading their actual contents? | Yes, when metadata is sufficient to eliminate them.                             |
| Does a WHERE clause guarantee pruning?                                | No. It depends on data organization, metadata and predicate characteristics.    |
| Does high cardinality guarantee better pruning?                       | No. Randomly distributed high-cardinality values may produce extensive overlap. |
| Can Snowflake prune multiple columns?                                 | Yes, it can leverage metadata for different columns and supported predicates.   |
| Does increasing warehouse size improve clustering?                    | No. Warehouse resizing does not reorganize existing table storage.              |
| Does SELECT \* prevent partition pruning?                             | No, but it can reduce column-pruning benefits.                                  |
| Does warehouse suspension destroy partition metadata?                 | No. Micro-partition metadata is independent of warehouse-local cache.           |
| Can MERGE benefit from pruning?                                       | Yes, when target-side predicates allow irrelevant partitions to be eliminated.  |
| Is 99% pruning always excellent?                                      | Not necessarily. It must be evaluated relative to the amount of data requested. |
| Is clustering required for every large table?                         | No. Natural clustering may already provide satisfactory performance.            |
| Can additional pruning happen at runtime?                             | Yes, for supported execution patterns.                                          |

## 15. Interview-ready answer

Micro-partition pruning is Snowflake's automatic storage-level optimization mechanism that reduces query processing by eliminating irrelevant micro-partitions.

Snowflake maintains metadata for micro-partitions, including column value ranges and other optimization properties. When a query is submitted, the optimizer evaluates its predicates against available metadata to identify which partitions could contain matching records.

For example, if a table contains five years of transactions and a query requests transactions for a single day, Snowflake can skip partitions whose date ranges do not intersect the requested day.

The effectiveness of pruning depends heavily on physical data organization. Sequential ingestion generally produces good natural clustering, whereas random ingestion, late-arriving data, historical backfills and frequent CDC updates can increase overlapping partition ranges.

A query can therefore contain a highly selective `WHERE` clause and still scan most of the table.

In production, I would measure pruning using Query Profile, `QUERY_HISTORY`, `GET_QUERY_OPERATOR_STATS`, `TABLE_PRUNING_HISTORY`, and `SYSTEM$CLUSTERING_INFORMATION`. I would evaluate partitions scanned, bytes scanned, clustering depth, query selectivity, execution time and compute costs.

If pruning is inefficient, I would first investigate predicate rewriting and ingestion patterns. For large tables with recurring range-based queries, I would evaluate clustering keys. For highly selective point lookups, I would consider Search Optimization Service.

**The fundamental objective is not simply to execute queries using more compute resources, but to avoid reading unnecessary data in the first place.**

The examples have not been executed against a live Snowflake account. Performance, layout and cost examples are illustrative.
