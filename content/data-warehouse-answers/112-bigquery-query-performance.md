# What techniques would you use to improve BigQuery query performance?

BigQuery query optimization requires understanding its distributed execution architecture, columnar storage, partitioning, clustering, slot allocation, and shuffle mechanisms.

Unlike traditional relational databases, where performance optimization primarily involves indexes and execution plans, BigQuery optimization focuses on **reducing data scanned, minimizing distributed data movement, efficiently utilizing compute resources, and avoiding redundant computation.**

The primary objectives are:

- Reduce the amount of data read from storage.
- Reduce intermediate data generated during execution.
- Minimize network communication and shuffle operations.
- Reduce unnecessary computation and sorting.
- Improve slot utilization and query parallelism.
- Avoid repeated execution of expensive transformations.
- Reduce query latency and overall infrastructure cost.

## 1. Understanding where BigQuery spends its resources

Different optimization techniques address different bottlenecks.

| Bottleneck                  | Optimization technique                         |
| --------------------------- | ---------------------------------------------- |
| Excessive storage reads     | Partitioning, clustering, column projection    |
| Large intermediate datasets | Early filtering, pre-aggregation               |
| Expensive joins             | Broadcast joins, deduplication, skew handling  |
| Heavy aggregation           | Approximate aggregation, precomputed summaries |
| Expensive sorting           | LIMIT, partitioned window functions            |
| Repeated computations       | Temporary tables, materialized views           |
| Compute contention          | Slot capacity and workload isolation           |
| Repeated dashboard queries  | Result caching, BI Engine, aggregate tables    |

An important distinction is that **reducing bytes scanned does not necessarily reduce execution time proportionally**. A query scanning relatively little data can still be expensive if it performs complex joins, global sorting, or high-cardinality aggregations.

[data-warehouse-diagram:bq-tuning-bottlenecks]

## 2. How do you reduce bytes scanned in BigQuery?

BigQuery uses columnar storage, meaning that values belonging to individual columns are stored together. This enables the engine to read only the columns and storage blocks required by a query.

There are several ways to exploit this architecture. The examples are independent patterns, not one sequential deployment script. Repeated CREATE statements for ecommerce.orders are **alternative definitions**; examples requiring unfiltered scans assume require_partition_filter is not enabled. Later examples assume a reviewed schema containing the additional order_timestamp TIMESTAMP, product_id INT64, product_description and payload columns they reference. The nested-items design is a separate alternative. Use compatible dataset/job locations (US in Python/metadata examples) and replace the project placeholder consistently.

Monetary examples assume one approved reporting currency, illustratively INR, consistent amount definitions and source-quality checks. SUM ignores null amounts, so a known subtotal is not proof of complete revenue. Customer dimensions are unique by customer_id for the join examples; order IDs used as tie-breakers are unique and non-null. These teaching queries do not implement CDC deduplication or replay-safe publication.

### 2.1 Use column projection

Assume an `orders` table contains:

- 10 billion records
- 100 columns
- 10 TB of logical data
- Five columns required for reporting

**Unoptimized query:**

```sql
SELECT *
FROM ecommerce.orders;
```

**Optimized query:**

```sql
SELECT
    order_id,
    customer_id,
    order_date,
    order_amount,
    order_status
FROM ecommerce.orders;
```

BigQuery can avoid reading the unreferenced columns.

[data-warehouse-diagram:bq-tuning-columns]

This improves storage I/O, reduces output size, and can lower query cost.

However, columns referenced in filters, joins, sorting, and aggregations must also be considered, even if they do not appear in the final output.

### 2.2 Use partition pruning

Partitioning divides a large table into logical segments, typically based on date, timestamp, ingestion time, or integer ranges.

For example:

```sql
CREATE TABLE ecommerce.orders
(
    order_id INT64,
    customer_id INT64,
    order_date DATE,
    order_amount NUMERIC,
    order_status STRING,
    country STRING
)
PARTITION BY order_date;
```

Without partition filtering:

```sql
SELECT SUM(order_amount)
FROM ecommerce.orders;
```

BigQuery may need to read the required column across all partitions.

With partition filtering:

```sql
SELECT SUM(order_amount)
FROM ecommerce.orders
WHERE order_date = DATE '2026-12-01';
```

BigQuery can skip unrelated partitions.

### Partition pruning

Other partitions are excluded before their data is read.

[data-warehouse-diagram:bq-tuning-partitions]

Partition pruning is particularly effective for historical datasets where most queries access recent data.

### 2.3 Use clustering for additional block pruning

Partitioning reduces the number of partitions scanned. Clustering can further reduce the number of storage blocks scanned within those partitions.

```sql
CREATE TABLE ecommerce.orders
(
    order_id INT64,
    customer_id INT64,
    order_date DATE,
    order_amount NUMERIC,
    order_status STRING,
    country STRING
)
PARTITION BY order_date
CLUSTER BY country, customer_id;
```

Consider the following query:

```sql
SELECT
    customer_id,
    SUM(order_amount) AS revenue
FROM ecommerce.orders
WHERE order_date = DATE '2026-12-01'
  AND country = 'India'
  AND customer_id = 10001
GROUP BY customer_id;
```

BigQuery can apply three levels of optimization:

1. Partition pruning based on `order_date`.
2. Block pruning based on `country` and `customer_id`.
3. Column pruning based on referenced columns.

### Partitioning combined with clustering

For the December 1 query restricted to India and customer 10001, eligible blocks within that date partition can be pruned; exact skipping depends on the physical layout.

[data-warehouse-diagram:bq-tuning-blocks]

### Clustering design considerations

| Factor                      | Recommendation                                       |
| --------------------------- | ---------------------------------------------------- |
| Frequently filtered columns | Strong clustering candidates                         |
| High-cardinality columns    | Often useful for selective block pruning             |
| Column order                | Put important, frequently filtered columns first     |
| Small tables                | Clustering may offer limited benefit                 |
| Large partitions            | Clustering can significantly improve selective reads |
| Join and aggregation keys   | Consider when supported by workload patterns         |

Clustering does not guarantee that joins become shuffle-free or that query results are globally sorted. It is primarily a storage organization and block-pruning mechanism.

### 2.4 Combined impact of optimization

Assume a table contains:

| Attribute           | Value    |
| ------------------- | -------- |
| Total data          | 10 TB    |
| Historical data     | 365 days |
| Columns             | 100      |
| Required columns    | 10       |
| Query period        | 7 days   |
| Country selectivity | 10%      |

Under simplified assumptions of uniform data distribution, equal column sizes and effective block pruning:

[data-warehouse-diagram:bq-tuning-scan-model]

Under the stated decimal-unit model, ten TB × 10/100 columns × 7/365 dates × 10% country selectivity is approximately 1.9178 GB. Column pruning gives one TB, date pruning about 19.18 GB, then effective block pruning about 1.92 GB. The unrounded reduction is about 99.9808%, or 5,214.29 to one. These assumptions are not a measured benchmark.

This demonstrates why table design can have a much larger impact than minor SQL syntax changes.

### 2.5 Use dry runs before executing queries

BigQuery supports dry runs to validate SQL and estimate bytes processed without executing the actual query.

Using the Python client:

```python
from google.cloud import bigquery

client = bigquery.Client(project="project")
query = """
SELECT customer_id, SUM(order_amount) AS revenue
FROM ecommerce.orders
WHERE order_date >= DATE '2026-12-01'
  AND order_date < DATE '2026-12-08'
GROUP BY customer_id
"""
job_config = bigquery.QueryJobConfig(dry_run=True, use_query_cache=False)
job = client.query(query, job_config=job_config, location="US")
estimated_bytes = job.total_bytes_processed
if estimated_bytes is None or estimated_bytes <= 0:
    raise ValueError("Review this query route before treating the estimate as a scan-cost bound")
print(f"Bytes processed: {estimated_bytes:,}")
print(f"GiB processed: {estimated_bytes / 1024**3:.2f}")
```

For production queries using on-demand pricing, you can also set a maximum bytes billed threshold:

```python
# Continuation of the preceding native on-demand example; this executes the query.
job_config = bigquery.QueryJobConfig(
    maximum_bytes_billed=100 * 1024**3,
    use_query_cache=False,
)
job = client.query(query, job_config=job_config, location="US")
job.result()
```

This runtime maximum applies to supported on-demand query analysis; a dry run alone does not enforce it. It is not an all-service currency cap or a capacity-pricing spending limit. An unavailable or zero dry-run estimate needs workload review rather than being treated as a free-query guarantee.

For clustered tables, pre-execution estimates can be higher than actual bytes processed because the exact storage blocks to be scanned may not be known until execution.

## 3. How do you optimize partition filters?

Creating a partitioned table does not automatically guarantee efficient partition pruning. Queries must contain filters that BigQuery can use to determine the relevant partitions.

### 3.1 Filter directly on the partition column

Assume the table is partitioned by `order_date`.

**Unoptimized:**

```sql
SELECT SUM(order_amount)
FROM ecommerce.orders
WHERE order_status = 'COMPLETED';
```

The query has no date restriction, so every partition may be scanned.

**Optimized, if the business requirement is December orders:**

```sql
SELECT SUM(order_amount)
FROM ecommerce.orders
WHERE order_date >= DATE '2026-12-01'
  AND order_date < DATE '2027-01-01'
  AND order_status = 'COMPLETED';
```

Only December partitions need to be considered.

### 3.2 Avoid unnecessary transformations on partition columns

Suppose the table is partitioned on `event_timestamp`.

A less desirable expression is:

```sql
SELECT COUNT(*)
FROM analytics.events
WHERE FORMAT_TIMESTAMP(
    '%Y-%m',
    event_timestamp
) = '2026-12';
```

A preferable expression is:

```sql
SELECT COUNT(*)
FROM analytics.events
WHERE event_timestamp >= TIMESTAMP '2026-12-01 00:00:00+00'
  AND event_timestamp < TIMESTAMP '2027-01-01 00:00:00+00';
```

The second query explicitly defines the timestamp range.

BigQuery supports partition pruning for certain built-in functions applied to partitioning columns. Therefore, it would be incorrect to claim that every function automatically disables pruning.

Nevertheless, direct range predicates are generally easier to understand, validate, and optimize.

### 3.3 Use constant expressions instead of dynamic subqueries

Consider an incremental pipeline that retrieves its last successful processing date from a control table.

```sql
SELECT *
FROM ecommerce.orders
WHERE order_date >= (
    SELECT MAX(last_processed_date)
    FROM metadata.pipeline_control
    WHERE pipeline_name = 'orders'
);
```

Because the filter boundary depends on another table, BigQuery cannot generally determine the relevant partitions from a constant expression before evaluating that dependency.

A better approach is to retrieve the watermark first and use it as a query parameter.

```sql
SELECT
    order_id,
    customer_id,
    order_amount
FROM ecommerce.orders
WHERE order_date >= @start_date
  AND order_date < @end_date;
```

Using Python:

```python
from datetime import date
from google.cloud import bigquery

client = bigquery.Client(project="project")
query = """
SELECT order_id, customer_id, order_amount
FROM ecommerce.orders
WHERE order_date >= @start_date
  AND order_date < @end_date
"""
job_config = bigquery.QueryJobConfig(
    query_parameters=[
        bigquery.ScalarQueryParameter("start_date", "DATE", date(2026, 12, 1)),
        bigquery.ScalarQueryParameter("end_date", "DATE", date(2026, 12, 8)),
    ],
    maximum_bytes_billed=100 * 1024**3,
)
job = client.query(query, job_config=job_config, location="US")
rows = job.result()
```

This makes the partition boundaries explicit when the query executes.

[data-warehouse-diagram:bq-tuning-filter-boundary]

Expressions such as `CURRENT_DATE()` can also support pruning; a filter does not have to contain a hardcoded literal to qualify.

### 3.4 Be careful with OR conditions

Consider:

```sql
SELECT *
FROM ecommerce.orders
WHERE order_date = DATE '2026-12-01'
   OR order_status = 'PENDING';
```

The query requires:

- Orders from December 1.
- Pending orders from any historical date.

BigQuery cannot restrict the entire scan to December 1 without potentially returning incorrect results.

If the actual requirement is pending orders on December 1, use:

```sql
SELECT
    order_id,
    customer_id,
    order_status
FROM ecommerce.orders
WHERE order_date = DATE '2026-12-01'
  AND order_status = 'PENDING';
```

Never change `OR` to `AND` purely for performance unless the resulting business logic is correct.

### 3.5 Use ingestion-time partition pseudocolumns correctly

For ingestion-time partitioned tables, BigQuery provides:

| Pseudocolumn     | Purpose                                           |
| ---------------- | ------------------------------------------------- |
| `_PARTITIONTIME` | UTC ingestion partition timestamp                 |
| `_PARTITIONDATE` | UTC ingestion partition date for daily partitions |

Example:

```sql
SELECT
    event_id,
    event_type
FROM analytics.raw_events
WHERE _PARTITIONDATE = DATE '2026-12-01';
```

A filter on an ordinary `event_timestamp` column does not necessarily prune ingestion-time partitions.

This is particularly important for CDC and streaming pipelines, where event time and ingestion time can differ significantly.

For ingestion-time partitioned tables, newly streamed data can also temporarily reside in an unpartitioned write-optimized area, where the partition pseudocolumn is `NULL`. Account for this when designing real-time reporting.

### 3.6 Enforce partition filters

You can configure BigQuery to reject queries that do not contain a qualifying partition filter.

```sql
ALTER TABLE ecommerce.orders
SET OPTIONS (
    require_partition_filter = TRUE
);
```

Alternatively, configure it during table creation:

```sql
CREATE TABLE ecommerce.orders
(
    order_id INT64,
    order_date DATE,
    customer_id INT64,
    order_amount NUMERIC
)
PARTITION BY order_date
OPTIONS (
    require_partition_filter = TRUE
);
```

This is especially valuable for:

- Multi-terabyte fact tables.
- Self-service analytics platforms.
- Shared enterprise datasets.
- BI tools generating SQL automatically.
- Data engineering pipelines where accidental full scans are costly.

However, this setting does not guarantee that the query is inexpensive. A qualifying filter covering five years can still scan five years of data.

### 3.7 Handle time zones correctly

Suppose a financial dashboard reports transactions according to Indian Standard Time.

Instead of applying a time-zone transformation to every row, define the appropriate timestamp boundaries.

```sql
SELECT SUM(transaction_amount)
FROM finance.transactions
WHERE transaction_timestamp >=
    TIMESTAMP(DATE '2026-12-01', 'Asia/Kolkata')
  AND transaction_timestamp <
    TIMESTAMP(DATE '2026-12-02', 'Asia/Kolkata');
```

For this business date, the equivalent UTC interval is:

```text
Start: 2026-11-30 18:30:00 UTC
End:   2026-12-01 18:30:00 UTC
```

This preserves the correct business-date semantics while allowing timestamp-based partition pruning.

[data-warehouse-diagram:bq-tuning-time-zones]

For workloads where almost every report uses the same business time zone, consider maintaining a separate `business_date` column and partitioning on it.

### 3.8 Choose the correct partition granularity

| Partition granularity | Suitable use case                                                |
| --------------------- | ---------------------------------------------------------------- |
| Hourly                | Very large streaming or event workloads with narrow time filters |
| Daily                 | Transactional analytics, CDC, general fact tables                |
| Monthly               | Historical datasets primarily queried over months                |
| Yearly                | Lower-volume historical data                                     |
| Integer range         | Numeric range-based access patterns                              |

Excessively granular partitioning can create unnecessary metadata overhead. Excessively coarse partitioning can increase data scanned.

Partition based on actual query patterns rather than ingestion frequency alone.

## 4. How do you optimize large GROUP BY operations?

### 4.1 Understand how distributed aggregation works

Consider the following query on a table containing one billion records:

```sql
SELECT
    customer_id,
    SUM(order_amount) AS total_amount
FROM ecommerce.orders
GROUP BY customer_id;
```

Conceptually, BigQuery may execute this aggregation through multiple stages:

Conceptual execution model. BigQuery dynamically determines the actual execution stages.

[data-warehouse-diagram:bq-tuning-aggregate]

Aggregation becomes expensive when:

- The input contains billions of records.
- Grouping keys have high cardinality.
- Intermediate results cannot be sufficiently compressed through partial aggregation.
- Certain groups require disproportionately large amounts of computation or state.
- Aggregation state consumes excessive memory.
- Shuffle data spills to disk.

### 4.2 Filter records before aggregation

**Unoptimized:**

```sql
SELECT
    customer_id,
    SUM(order_amount) AS revenue
FROM ecommerce.orders
GROUP BY customer_id;
```

If the dashboard only needs completed orders from December:

```sql
SELECT
    customer_id,
    SUM(order_amount) AS revenue
FROM ecommerce.orders
WHERE order_date >= DATE '2026-12-01'
  AND order_date < DATE '2027-01-01'
  AND order_status = 'COMPLETED'
GROUP BY customer_id;
```

This reduces both the input scan where pruning applies and the number of rows entering the aggregation.

### WHERE versus HAVING

```sql
SELECT
    customer_id,
    SUM(order_amount) AS revenue
FROM ecommerce.orders
WHERE order_status = 'COMPLETED'
GROUP BY customer_id
HAVING SUM(order_amount) > 100000;
```

`WHERE` filters individual records before grouping. `HAVING` filters aggregated groups.

Use `WHERE` for record-level conditions and `HAVING` for conditions that genuinely depend on aggregate results.

### 4.3 Reduce grouping key cardinality

Consider an event table:

```sql
SELECT
    user_id,
    event_timestamp,
    event_type,
    session_id,
    COUNT(*) AS event_count
FROM analytics.events
GROUP BY
    user_id,
    event_timestamp,
    event_type,
    session_id;
```

If timestamps are highly granular, the combination of grouping keys might be nearly unique for every record.

This produces minimal reduction during aggregation.

If the actual requirement is daily event counts per user:

```sql
SELECT
    user_id,
    DATE(event_timestamp) AS event_date,
    event_type,
    COUNT(*) AS event_count
FROM analytics.events
WHERE event_timestamp >= TIMESTAMP '2026-12-01'
  AND event_timestamp < TIMESTAMP '2026-12-08'
GROUP BY
    user_id,
    event_date,
    event_type;
```

The resulting cardinality can be significantly lower.

| Grouping grain   | Illustrative number of groups |
| ---------------- | ----------------------------- |
| Event ID         | 1 billion                     |
| Session ID       | 100 million                   |
| Customer ID      | 10 million                    |
| Customer country | 200                           |
| Event type       | 50                            |

High-cardinality grouping is not inherently incorrect. However, it should be driven by the business requirement rather than unnecessarily including columns.

### 4.4 Aggregate before joining large tables

[data-warehouse-diagram:bq-tuning-join-reduce]

Suppose there are:

- 1 billion orders.
- 10 million customers.

The requirement is to calculate revenue by customer country.

**Original query:**

```sql
SELECT
    c.country,
    SUM(o.order_amount) AS revenue
FROM ecommerce.orders o
JOIN ecommerce.customers c
    ON o.customer_id = c.customer_id
GROUP BY c.country;
```

A possible optimization is to aggregate orders at the customer level before performing the join.

```sql
WITH customer_revenue AS (
    SELECT
        customer_id,
        SUM(order_amount) AS revenue
    FROM ecommerce.orders
    GROUP BY customer_id
)

SELECT
    c.country,
    SUM(r.revenue) AS revenue
FROM customer_revenue r
JOIN ecommerce.customers c
    ON r.customer_id = c.customer_id
GROUP BY c.country;
```

### Rows entering the join

Join before aggregation

**1 billion**

Aggregate before join

**10 million**

Potential 100× reduction in rows entering the fact-side join, assuming 10 million distinct customers.

This can reduce network transfer and join processing.

However, pre-aggregation itself requires computation and may introduce another shuffle stage. It is most useful when it significantly reduces the input to the join and preserves the required business grain.

Be especially careful with SCD Type 2 dimensions, where a customer can belong to different dimension versions at different transaction times.

### 4.5 Use smaller grouping keys where appropriate

Instead of repeatedly grouping by long descriptive strings:

```sql
SELECT
    product_description,
    SUM(order_amount)
FROM ecommerce.sales
GROUP BY product_description;
```

Use a numeric surrogate key when the data model permits it:

```sql
SELECT
    product_id,
    SUM(order_amount)
FROM ecommerce.sales
GROUP BY product_id;
```

The description can be added by joining the aggregated result to the product dimension.

Integer keys can reduce key width and comparison overhead. This optimization is appropriate only when the numeric key represents the intended grouping grain.

For example, two products could share the same description but have different product IDs.

### 4.6 Handle heavily skewed grouping keys

Assume a table has the following distribution:

[data-warehouse-diagram:bq-tuning-skew]

A single customer value accounts for 60% of the input.

Simple aggregations such as `SUM` and `COUNT` often benefit from local partial aggregation, meaning a frequent key does not automatically become a bottleneck. However, if the execution graph shows persistent skew or oversized aggregation state, manual intervention may help.

One technique is **key salting**.

```sql
WITH partial_aggregation AS (
    SELECT
        customer_id,

        MOD(
            MOD(
                FARM_FINGERPRINT(CAST(order_id AS STRING)),
                32
            ) + 32,
            32
        ) AS salt,

        SUM(order_amount) AS partial_revenue

    FROM ecommerce.orders

    GROUP BY customer_id, salt
)

SELECT
    customer_id,
    SUM(partial_revenue) AS total_revenue
FROM partial_aggregation
GROUP BY customer_id;
```

The heavily skewed key is divided into multiple salted groups, which can be processed separately before the final aggregation.

### Important trade-offs

Salting introduces an additional aggregation stage. It should be used after confirming that skew is causing a measurable bottleneck.

It works naturally with decomposable aggregates:

| Aggregate      | How to combine partial results               |
| -------------- | -------------------------------------------- |
| SUM            | SUM of partial sums                          |
| COUNT          | SUM of partial counts                        |
| MIN            | MIN of partial minimums                      |
| MAX            | MAX of partial maximums                      |
| AVG            | Total sum divided by total count             |
| COUNT DISTINCT | Requires deduplication or mergeable sketches |

You cannot generally calculate a correct distinct count by adding distinct counts from independently salted groups.

### 4.7 Build pre-aggregated tables

For dashboards repeatedly aggregating billions of orders, repeatedly processing raw data is inefficient.

The CTAS below is an initial-build illustration on an approved target. CREATE OR REPLACE replaces the target, so coordinate downstream publication and concurrent writers. Create a daily summary table:

```sql
CREATE OR REPLACE TABLE analytics.daily_sales
PARTITION BY order_date
CLUSTER BY country AS

SELECT
    order_date,
    country,
    COUNT(*) AS order_count,
    SUM(order_amount) AS revenue
FROM ecommerce.orders
GROUP BY
    order_date,
    country;
```

The dashboard can now execute:

```sql
SELECT
    country,
    SUM(revenue) AS monthly_revenue
FROM analytics.daily_sales
WHERE order_date >= DATE '2026-12-01'
  AND order_date < DATE '2027-01-01'
GROUP BY country;
```

If there are 200 countries and 365 days, the summary table might contain only 73,000 records per year instead of billions.

[data-warehouse-diagram:bq-tuning-rollup]

In production, the initial table should typically be created once, followed by incremental refreshes of affected partitions using scheduled queries, Airflow, Dataform, or another orchestration framework.

## 5. How do you optimize large ORDER BY operations?

### 5.1 Understand why sorting is expensive

Consider:

```sql
SELECT
    order_id,
    customer_id,
    order_amount
FROM ecommerce.orders
ORDER BY order_amount DESC;
```

If the input contains billions of rows, BigQuery must establish a globally ordered result.

Distributed sorting can involve local sorting, data redistribution, synchronization, and merging. Global ordering can also create bottlenecks in final execution stages.

Conceptual distributed sorting and final ordering.

### 5.2 Use ORDER BY with LIMIT when only top results are required

**Unoptimized:**

```sql
SELECT
    order_id,
    order_amount
FROM ecommerce.orders
ORDER BY order_amount DESC;
```

**Optimized:**

```sql
SELECT
    order_id,
    order_amount
FROM ecommerce.orders
ORDER BY
    order_amount DESC,
    order_id
LIMIT 100;
```

The optimizer may use distributed Top-N processing rather than producing a fully sorted billion-row output.

Workers can retain relevant candidates and merge them into a global Top-N result.

[data-warehouse-diagram:bq-tuning-topn]

This reduces sorting state and output size.

**Important:** `LIMIT 100` does not generally reduce bytes scanned on a non-clustered table. BigQuery may still need to examine every relevant record to identify the top 100.

### 5.3 Avoid unnecessary ORDER BY inside CTEs

Consider:

```sql
WITH sorted_orders AS (
    SELECT
        customer_id,
        order_amount
    FROM ecommerce.orders
    ORDER BY order_amount DESC
)

SELECT
    customer_id,
    SUM(order_amount) AS revenue
FROM sorted_orders
GROUP BY customer_id;
```

The aggregation does not require the input to be globally sorted.

Rewrite:

```sql
SELECT
    customer_id,
    SUM(order_amount) AS revenue
FROM ecommerce.orders
GROUP BY customer_id
ORDER BY revenue DESC;
```

Sort the final, smaller result rather than the raw input.

BigQuery may optimize away redundant ordering in some cases, but unnecessary sorting should not be relied upon or explicitly introduced.

### 5.4 Aggregate before sorting

Suppose a requirement is to find the top 100 customers by total revenue.

```sql
SELECT
    customer_id,
    SUM(order_amount) AS revenue
FROM ecommerce.orders
WHERE order_date >= DATE '2026-12-01'
  AND order_date < DATE '2027-01-01'
GROUP BY customer_id
ORDER BY revenue DESC, customer_id
LIMIT 100;
```

This is preferable to sorting raw transactions and then calculating customer revenue.

The correct execution sequence is:

[data-warehouse-diagram:bq-tuning-aggregate-sort]

### 5.5 Use partitioned window functions where applicable

Consider ranking every transaction globally:

```sql
SELECT
    order_id,
    customer_id,
    order_amount,

    ROW_NUMBER() OVER (
        ORDER BY order_amount DESC, order_id
    ) AS rank

FROM ecommerce.orders;
```

This requires global ranking.

If the actual requirement is to rank transactions within each customer:

```sql
SELECT
    order_id,
    customer_id,
    order_amount,

    ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY order_amount DESC, order_id
    ) AS rank

FROM ecommerce.orders;
```

Different customer groups can be processed independently.

For the top three transactions per customer:

```sql
SELECT
    order_id,
    customer_id,
    order_amount

FROM ecommerce.orders

QUALIFY ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY order_amount DESC, order_id
) <= 3;
```

These queries have different semantics. Partitioned ranking should only replace global ranking when it satisfies the business requirement.

Large individual window partitions can still introduce memory and skew problems.

[data-warehouse-diagram:bq-tuning-window]

### 5.6 Replace sorting-based patterns with aggregation where possible

Suppose you need the latest transaction for every customer.

A typical solution is:

```sql
SELECT
    customer_id,
    order_id,
    order_timestamp
FROM ecommerce.orders
WHERE order_timestamp IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY order_timestamp DESC, order_id DESC
) = 1;
```

An alternative is:

```sql
SELECT
    customer_id,

    MAX_BY(
        order_id,
        order_timestamp
    ) AS latest_order_id,

    MAX(order_timestamp) AS latest_order_timestamp

FROM ecommerce.orders
WHERE order_timestamp IS NOT NULL
GROUP BY customer_id;
```

`MAX_BY` can avoid the need to rank every row in the group.

However, if multiple records have the same maximum timestamp, `MAX_BY` does not guarantee deterministic selection among ties.

For these latest-known-event examples, the revised queries exclude missing order_timestamp values; preserve and investigate those records separately. The ROW_NUMBER and ordered ARRAY_AGG alternatives use the unique order_id as a deterministic tie-breaker. MAX_BY retains its documented arbitrary choice among equal maximum timestamps. A deterministic alternative is:

```sql
SELECT
    customer_id,

    ARRAY_AGG(
        STRUCT(
            order_id,
            order_timestamp
        )
        ORDER BY
            order_timestamp DESC,
            order_id DESC
        LIMIT 1
    )[OFFSET(0)] AS latest_order

FROM ecommerce.orders
WHERE order_timestamp IS NOT NULL
GROUP BY customer_id;
```

This retains only one ordered result per customer.

[data-warehouse-diagram:bq-tuning-latest]

### 5.7 Avoid large OFFSET-based pagination

```sql
SELECT
    order_id,
    order_timestamp
FROM ecommerce.orders
ORDER BY order_timestamp, order_id
LIMIT 100
OFFSET 10000000;
```

The engine must logically identify and skip millions of preceding records.

Keyset pagination can be more efficient:

```sql
SELECT
    order_id,
    order_timestamp
FROM ecommerce.orders

WHERE order_date >= @start_date
  AND order_date < @end_date
  AND order_timestamp IS NOT NULL
  AND (order_timestamp > @last_timestamp
   OR (
        order_timestamp = @last_timestamp
        AND order_id > @last_order_id
   ))

ORDER BY order_timestamp, order_id
LIMIT 100;
```

The revised keyset example includes explicit half-open order_date boundaries and parentheses around the cursor condition. Bind the same date range on every page. It assumes non-null timestamps and unique non-null IDs; a mutable source can still shift between pages, so use an approved stable snapshot or page a single completed query result when consistency is required.

Keyset pagination reduces the need to skip previously returned results, but it does not turn BigQuery into an indexed OLTP database. Each page can still incur query startup and scanning costs.

For interactive pagination over large query outputs, consider executing the query once and retrieving pages of its results.

[data-warehouse-diagram:bq-tuning-pagination]

## 6. When would you use approximate aggregation functions?

Approximate aggregation functions trade a small degree of statistical accuracy for reduced memory consumption, computation, and potentially lower shuffle overhead.

They are especially useful for massive datasets where a mathematically exact answer is not a business requirement.

### 6.1 Exact versus approximate distinct counting

Consider a clickstream table containing 10 billion events.

**Exact distinct count:**

```sql
SELECT
    COUNT(DISTINCT user_id) AS unique_users
FROM analytics.events;
```

To calculate the exact result, BigQuery must account for duplicate user IDs across distributed workers.

Depending on the execution plan, this can require substantial redistribution, deduplication, and aggregation state.

**Approximate distinct count:**

```sql
SELECT
    APPROX_COUNT_DISTINCT(user_id) AS unique_users
FROM analytics.events;
```

Approximate algorithms maintain compact statistical representations instead of retaining every distinct value.

### Exact counting versus sketch-based counting

Illustrative results with a 0.24% relative error. Actual error and execution plans vary.

[data-warehouse-diagram:bq-tuning-approx]

Both queries may scan approximately the same input bytes. The main benefit of approximation is often reduced computational resource consumption.

### 6.2 BigQuery approximate aggregation functions

| Function                    | Purpose                                              |
| --------------------------- | ---------------------------------------------------- |
| `APPROX_COUNT_DISTINCT()`   | Estimate distinct values                             |
| `APPROX_QUANTILES()`        | Estimate percentile boundaries                       |
| `APPROX_TOP_COUNT()`        | Identify frequently occurring values                 |
| `APPROX_TOP_SUM()`          | Identify values with the highest accumulated weights |
| `HLL_COUNT.INIT()`          | Create a mergeable distinct-count sketch             |
| `HLL_COUNT.MERGE()`         | Merge sketches and estimate cardinality              |
| `HLL_COUNT.MERGE_PARTIAL()` | Merge sketches into another sketch                   |
| `HLL_COUNT.EXTRACT()`       | Estimate cardinality from a sketch                   |

The standard approximate aggregation functions use system-managed precision. HLL++ functions provide additional control over sketch precision and reusability.

### 6.3 Approximate percentile calculations

Suppose an application generates billions of API latency measurements.

The engineering team wants to monitor:

- Median latency.
- P90 latency.
- P95 latency.
- P99 latency.

Use:

```sql
WITH latency_quantiles AS (
    SELECT
        APPROX_QUANTILES(
            latency_ms, 100
        ) AS quantiles
    FROM monitoring.api_requests
    WHERE request_date = DATE '2026-12-01'
)

SELECT
    quantiles[OFFSET(50)] AS p50,
    quantiles[OFFSET(90)] AS p90,
    quantiles[OFFSET(95)] AS p95,
    quantiles[OFFSET(99)] AS p99
FROM latency_quantiles;
```

This avoids requiring a fully exact percentile computation.

For operational monitoring, an approximate P99 of 502 milliseconds instead of an exact 500 milliseconds may be perfectly acceptable.

However, approximation errors near contractual SLA thresholds may matter. Validate the technique on representative data before adopting it for compliance reporting.

### 6.4 Approximate top values

Find the 10 most frequently visited pages:

```sql
SELECT
    APPROX_TOP_COUNT(
        page_url, 10
    ) AS popular_pages
FROM analytics.page_views;
```

Find the 10 products with the highest estimated revenue:

```sql
SELECT
    APPROX_TOP_SUM(
        product_id,
        order_amount,
        10
    ) AS top_products
FROM ecommerce.orders;
```

`APPROX_TOP_SUM` expects nonnegative, non-NaN weights. It is therefore unsuitable for raw signed transaction amounts containing negative refunds unless the business calculation is appropriately redesigned.

Approximate Top-N calculations are useful for identifying trends, but near-equal candidates might have uncertain rankings.

### 6.5 Use HyperLogLog++ sketches for reusable distinct counts

This is particularly important for large-scale analytical systems.

Suppose you calculate daily active users:

| Date       | Distinct users |
| ---------- | -------------- |
| December 1 | 1,000,000      |
| December 2 | 1,200,000      |
| December 3 | 1,100,000      |
| Sum        | 3,300,000      |

Can you add these values to calculate distinct users across three days?

**No.** The same users may appear on multiple days.

For example, a user who visits all three days would be counted three times.

Instead, you can create mergeable HLL++ sketches.

### Step 1: Generate daily sketches

```sql
CREATE OR REPLACE TABLE analytics.daily_user_sketches
PARTITION BY event_date AS

SELECT
    event_date,

    HLL_COUNT.INIT(
        user_id, 15
    ) AS user_sketch

FROM analytics.events

GROUP BY event_date;
```

The resulting sketch is stored as a BYTES value rather than a materialized list of users. This example assumes analytics.events has event_date DATE derived consistently from event_timestamp in the approved reporting time zone. Use the same user-ID type and intended precision across sketches. The CTAS rebuilds the target; production refreshes require coordinated publication and regeneration of corrected dates.

### Step 2: Merge daily sketches to calculate monthly active users

```sql
SELECT
    HLL_COUNT.MERGE(
        user_sketch
    ) AS monthly_active_users

FROM analytics.daily_user_sketches

WHERE event_date >= DATE '2026-12-01'
  AND event_date < DATE '2027-01-01';
```

This pattern allows you to compute weekly, monthly, quarterly, or yearly distinct counts without repeatedly scanning billions of raw events.

### Production considerations

HLL sketches are mergeable but do not support simply subtracting individual deleted users. If historical events are corrected or deleted, affected sketches may need to be regenerated.

The precision parameter controls the trade-off between sketch size and estimation accuracy. Establish accuracy requirements with business stakeholders.

[data-warehouse-diagram:bq-tuning-hll]

### 6.6 When should you use exact versus approximate aggregation?

| Use case                         | Recommended approach                       |
| -------------------------------- | ------------------------------------------ |
| Financial reconciliation         | Exact                                      |
| Customer billing                 | Exact                                      |
| Regulatory reporting             | Exact                                      |
| Bank transaction counts          | Exact                                      |
| Unique website visitors          | Approximate may be suitable                |
| Monthly active users             | Approximate may be suitable                |
| API latency monitoring           | Approximate                                |
| Real-time exploratory dashboards | Approximate                                |
| Trending products                | Approximate                                |
| Contractual SLA calculations     | Based on contractual accuracy requirements |

[data-warehouse-diagram:bq-tuning-accuracy]

For an illustrative actual count of 10,000,000 and estimate of 10,024,000, the absolute error is 24,000 and relative error is 0.2400%. Relative error = |Estimated − Actual| / Actual × 100. This is an example outcome, not a promised error bound.

## 7. Why should you avoid unnecessary SELECT \* operations?

### 7.1 BigQuery is a columnar database

In a traditional row-oriented database, entire rows are physically stored together.

In a columnar system, values from individual columns can be accessed independently.

**Row-oriented storage**

Different attributes stored together per row.

**Column-oriented storage**

Values from the same attribute stored together.

If a table contains the following columns:

| Column              | Illustrative logical size |
| ------------------- | ------------------------- |
| order_id            | 80 GB                     |
| customer_id         | 80 GB                     |
| order_amount        | 160 GB                    |
| order_date          | 80 GB                     |
| customer_address    | 500 GB                    |
| product_description | 1,000 GB                  |
| raw_json_payload    | 5,000 GB                  |
| Other columns       | 3,100 GB                  |

A query such as:

```sql
SELECT *
FROM ecommerce.orders;
```

Processes approximately 10 TB in this simplified example.

However:

```sql
SELECT
    order_id,
    order_amount
FROM ecommerce.orders;
```

Only requires approximately 240 GB of the specified columns.

[data-warehouse-diagram:bq-tuning-projection]

The listed column sizes total ten decimal TB. Reading order_id (80 GB) and order_amount (160 GB) gives 240 GB, a hypothetical 97.6% scan reduction before other predicates or billing rules.

### 7.2 SELECT \* with LIMIT is not necessarily cheaper

A common misconception is:

```sql
SELECT *
FROM ecommerce.orders
LIMIT 10;
```

Because the query returns only ten records, developers may assume it reads only ten records.

This is not generally true for a non-clustered BigQuery table. The number of returned rows and the amount of data processed are different metrics.

Some clustered table scans can stop earlier, but `LIMIT` should not be treated as a reliable scan-cost control.

For simple data exploration, use BigQuery's table preview functionality instead.

### 7.3 Use SELECT \* EXCEPT when appropriate

If most columns are genuinely required except a few large columns:

```sql
SELECT * EXCEPT (
    raw_json_payload,
    customer_address,
    product_description
)
FROM ecommerce.orders;
```

This can be more convenient than explicitly listing dozens of columns.

However, for stable production pipelines, explicit column lists are usually preferable.

### 7.4 SELECT \* introduces schema evolution risks

Assume an upstream team adds:

```sql
ALTER TABLE ecommerce.orders
ADD COLUMN debug_payload STRING;
```

Existing queries using `SELECT *` may begin retrieving the newly added column.

Consequences can include increased processing cost, larger shuffle output, unexpected downstream schema changes, and accidental exposure of sensitive data.

For production ETL pipelines, prefer:

```sql
INSERT INTO analytics.order_summary (
    order_id,
    customer_id,
    order_amount
)

SELECT
    order_id,
    customer_id,
    order_amount
FROM ecommerce.orders;
```

This establishes an explicit column contract, but the INSERT is a one-run append illustration: replay can insert duplicates. A production pipeline also needs stable keys, appropriate deduplication/idempotency, validation and a coordinated publication strategy.

### 7.5 Does SELECT \* inside a CTE always cause all columns to be scanned?

No. This is an important interview distinction.

```sql
WITH orders AS (
    SELECT *
    FROM ecommerce.orders
)

SELECT order_id
FROM orders;
```

BigQuery's optimizer may prune unnecessary columns because the outer query only needs `order_id`.

[data-warehouse-diagram:bq-tuning-cte-pruning]

Therefore, an internal `SELECT *` does not always result in a full-column scan.

Nevertheless, explicit projection is a safer production practice, particularly when intermediate datasets are materialized, reused, or exposed to downstream systems.

## 8. When would you materialize intermediate results instead of using CTEs?

### 8.1 What is a CTE?

A Common Table Expression defines a named query expression that can be referenced by another part of the same SQL statement.

```sql
WITH customer_revenue AS (
    SELECT
        customer_id,
        SUM(order_amount) AS revenue
    FROM ecommerce.orders
    GROUP BY customer_id
)

SELECT *
FROM customer_revenue
WHERE revenue > 100000;
```

CTEs improve query readability and allow complex logic to be expressed as logical processing steps.

However, a standard non-recursive BigQuery CTE is not a guaranteed materialized result.

BigQuery may inline, optimize, or evaluate its logic more than once depending on how it is referenced and how the execution plan is constructed.

### 8.2 Problem: Reusing expensive CTEs

Consider:

```sql
WITH customer_revenue AS (
    SELECT
        customer_id,
        SUM(order_amount) AS revenue
    FROM ecommerce.orders
    GROUP BY customer_id
)

SELECT
    'HIGH_VALUE' AS segment,
    COUNT(*) AS customers
FROM customer_revenue
WHERE revenue >= 100000

UNION ALL

SELECT
    'LOW_VALUE' AS segment,
    COUNT(*) AS customers
FROM customer_revenue
WHERE revenue < 100000

UNION ALL

SELECT
    'UNKNOWN' AS segment,
    COUNT(*) AS customers
FROM customer_revenue
WHERE revenue IS NULL;
```

The CTE is referenced twice.

BigQuery may be able to reuse some computation, but it does not guarantee that the aggregation will execute only once.

[data-warehouse-diagram:bq-tuning-reuse]

### 8.3 First check whether the SQL can be simplified

For this particular example, there is an even simpler solution than materialization:

```sql
WITH customer_revenue AS (
    SELECT
        customer_id,
        SUM(order_amount) AS revenue
    FROM ecommerce.orders
    GROUP BY customer_id
)

SELECT
    COUNTIF(revenue >= 100000) AS high_value_customers,
    COUNTIF(revenue < 100000) AS low_value_customers,
    COUNTIF(revenue IS NULL) AS unknown_value_customers
FROM customer_revenue;
```

This allows the high/low counts to be calculated in one aggregation and now exposes an UNKNOWN bucket for all-null customer revenue. The two queries have the same customer-count semantics under complete, validated source amounts. A non-null SUM can still be partial if individual amounts are missing; completeness must be checked upstream rather than inferred from a non-null total.

Always look for opportunities to eliminate redundant computation before introducing additional storage.

### 8.4 Materialize using temporary tables

When multiple independent transformations genuinely need the same expensive intermediate dataset, use a temporary table.

```sql
CREATE TEMP TABLE customer_revenue AS

SELECT
    customer_id,
    SUM(order_amount) AS revenue,
    COUNT(*) AS order_count,
    COUNTIF(order_amount IS NULL) AS missing_amounts

FROM ecommerce.orders

WHERE order_date >= DATE '2026-12-01'
  AND order_date < DATE '2027-01-01'

GROUP BY customer_id;
```

Run the CREATE TEMP TABLE and its consumer statements in the same multi-statement script or an explicitly maintained session. The revised table retains missing_amounts, and segmentation emits UNKNOWN for incomplete customer totals. Now multiple queries can reuse the result within that scope.

```sql
-- Customer segmentation

SELECT
    CASE
        WHEN missing_amounts > 0 OR revenue IS NULL THEN 'UNKNOWN'
        WHEN revenue >= 100000 THEN 'HIGH'
        WHEN revenue >= 50000 THEN 'MEDIUM'
        ELSE 'LOW'
    END AS customer_segment,

    COUNT(*) AS customer_count

FROM customer_revenue
GROUP BY customer_segment;
```

```sql
-- Top customers

SELECT
    customer_id,
    revenue
FROM customer_revenue
ORDER BY revenue DESC
LIMIT 100;
```

```sql
-- Customer order statistics

SELECT
    AVG(order_count) AS average_orders
FROM customer_revenue;
```

The expensive raw-table aggregation is performed once, and subsequent statements operate on the smaller result.

[data-warehouse-diagram:bq-tuning-temp-table]

### 8.5 When does materialization improve performance?

Consider this scenario:

| Metric                          | Value |
| ------------------------------- | ----- |
| Raw source data                 | 5 TB  |
| Intermediate result             | 20 GB |
| Number of independent consumers | 5     |

If each consumer independently recomputes the intermediate result, the illustrative total source scan is:

**Five × five decimal TB = twenty-five TB.**

If the intermediate dataset is materialized once:

**Five TB + five × twenty GB = 5.1 TB in decimal units.**

[data-warehouse-diagram:bq-tuning-economics]

The supplied five-TB source, twenty-GB intermediate and five consumers give twenty-five TB of independent recomputation versus 5.1 TB with one shared materialization, a 79.6% input-volume reduction. This is not a complete cost or latency model.

Assumes full recomputation without cache or optimizer reuse. Excludes storage charges, materialization write overhead and minimum billing effects.

### 8.6 Materialize using permanent staging tables

Temporary tables are unsuitable when intermediate results must survive across independent jobs or pipeline failures.

Use a staging table with an expiration policy:

```sql
CREATE OR REPLACE TABLE staging.customer_revenue_dec
OPTIONS (
    expiration_timestamp = TIMESTAMP_ADD(
        CURRENT_TIMESTAMP(),
        INTERVAL 7 DAY
    )
)
AS

SELECT
    customer_id,
    SUM(order_amount) AS revenue

FROM ecommerce.orders

WHERE order_date >= DATE '2026-12-01'
  AND order_date < DATE '2027-01-01'

GROUP BY customer_id;
```

This is useful for restartable data engineering pipelines.

A later task can reuse an already validated staging artifact after failure if its source cut, identity and completeness are recorded and the artifact remains available. The fixed-name CREATE OR REPLACE example alone is not a checkpoint protocol or a safe concurrent publication mechanism.

In production, use run-specific identifiers or partition-based staging to avoid concurrent pipeline runs overwriting each other's data. Record source watermarks, processing status, and data quality checks.

[data-warehouse-diagram:bq-tuning-staging]

### 8.7 Use materialized views for recurring query patterns

A materialized view stores precomputed results that BigQuery can maintain and reuse.

```sql
CREATE MATERIALIZED VIEW analytics.mv_daily_revenue

AS

SELECT
    order_date,
    country,
    SUM(order_amount) AS revenue,
    COUNT(*) AS order_count

FROM ecommerce.orders

GROUP BY
    order_date,
    country;
```

Dashboard queries can read from the materialized view:

```sql
SELECT
    country,
    SUM(revenue) AS revenue
FROM analytics.mv_daily_revenue
WHERE order_date >= DATE '2026-12-01'
  AND order_date < DATE '2027-01-01'
GROUP BY country;
```

Eligible queries against the original base table may also benefit from automatic query rewriting.

Materialized views are attractive for repetitive reporting workloads, but supported SQL patterns, refresh behavior, source modifications, and freshness requirements must be considered.

[data-warehouse-diagram:bq-tuning-mv]

### 8.8 Compare CTEs, temporary tables and materialized views

| Feature                  | CTE                 | Temporary table            | Permanent staging table | Materialized view         |
| ------------------------ | ------------------- | -------------------------- | ----------------------- | ------------------------- |
| Physically stores result | Not guaranteed      | Yes                        | Yes                     | Yes                       |
| Scope                    | Single statement    | Script/session             | Multiple jobs           | Multiple queries          |
| Reuse computation        | Optimizer dependent | Explicit                   | Explicit                | Yes, when eligible        |
| Storage overhead         | No explicit table   | Temporary                  | Persistent              | Persistent                |
| Restartability           | Limited             | Limited                    | Strong                  | Not a pipeline checkpoint |
| Refresh management       | Query execution     | Manual                     | Manual/orchestrated     | BigQuery-managed          |
| Best use case            | Readable SQL        | Repeated intermediate work | Complex ETL pipelines   | Repeated analytics        |

### 8.9 When should you NOT materialize intermediate results?

Materialization is not always beneficial.

Avoid unnecessary materialization when the CTE is referenced once, the intermediate dataset is nearly as large as the source, the transformation is inexpensive, or the optimizer can efficiently combine operations and push predicates into the source scan.

Writing a table can introduce additional storage I/O, storage charges, and execution latency. It can also create a boundary that prevents the optimizer from pushing downstream filters into an earlier transformation.

The correct decision is based on measured execution performance, not simply query complexity.

## 9. Additional techniques to improve BigQuery performance

Beyond the six major areas discussed above, several other techniques are important in production environments.

### 9.1 Optimize joins

Joins between large tables can generate substantial shuffle traffic.

Use appropriate join keys, remove unintended duplicate keys, filter inputs before joining, and pre-aggregate when it preserves the required semantics.

```sql
SELECT
    o.order_id,
    c.customer_name,
    o.order_amount
FROM ecommerce.orders o

JOIN ecommerce.customers c
    ON o.customer_id = c.customer_id

WHERE o.order_date = DATE '2026-12-01';
```

When joining a large fact table with a sufficiently small dimension table, BigQuery may choose a broadcast join instead of redistributing both inputs.

The optimizer makes this decision; placing the smaller table on a particular side does not guarantee a broadcast join.

[data-warehouse-diagram:bq-tuning-join-cardinality]

### 9.2 Avoid unnecessary expensive functions

Regular expressions generally require more computation than simple pattern matching.

Instead of:

```sql
SELECT customer_id
FROM ecommerce.customers
WHERE REGEXP_CONTAINS(
    email, r'@gmail\.com$'
);
```

Use:

```sql
SELECT customer_id
FROM ecommerce.customers
WHERE ENDS_WITH(email, '@gmail.com');
```

If both expressions satisfy the requirement, the simpler function is preferable.

Similarly, avoid repeatedly parsing JSON, normalizing strings, converting data types, and performing complex calculations across billions of rows.

Frequently used deterministic transformations can be performed during ingestion or curated-layer processing.

### 9.3 Use nested and repeated fields where appropriate

Instead of storing orders and order items as separate tables requiring frequent distributed joins:

```text
orders
    order_id
    customer_id

order_items
    order_id
    product_id
    quantity
    price
```

Store line items in an array of structs:

```text
orders
    order_id
    customer_id
    items ARRAY<STRUCT<
        product_id INT64,
        quantity INT64,
        price NUMERIC
    >>
```

This independent nested-orders alternative assumes valid item quantities/prices in the approved reporting currency. SUM over an empty array produces NULL; the revised query reports that with its item count rather than silently asserting a known zero. Validate missing item values before publishing complete order totals. The total amount of an order can be calculated locally:

```sql
SELECT
    order_id,
    ARRAY_LENGTH(items) AS item_count,

    (
        SELECT SUM(item.quantity * item.price)
        FROM UNNEST(items) AS item
    ) AS order_total

FROM ecommerce.orders;
```

This can avoid a distributed join followed by regrouping on `order_id`.

[data-warehouse-diagram:bq-tuning-nested]

Nested data is particularly useful for hierarchical one-to-many relationships that are frequently queried together.

### 9.4 Use BigQuery result caching

BigQuery can reuse cached results for eligible repeated queries when relevant underlying data has not changed and other cache requirements are satisfied.

For example, identical queries repeatedly executed against stable datasets may return cached results rather than recomputing them.

Result caching is useful for repeated analytical queries but should not be treated as a guaranteed performance strategy for frequently changing datasets.

When benchmarking optimization changes, disable result caching:

```python
job_config = bigquery.QueryJobConfig(
    use_query_cache=False
)
```

Otherwise, you may incorrectly attribute a cache hit to your SQL optimization.

### 9.5 Use BI Engine for interactive dashboards

[data-warehouse-diagram:bq-tuning-acceleration]

BI Engine provides in-memory acceleration for supported BigQuery analytical workloads.

Consider it for:

- Frequently accessed dashboards.
- Interactive business reporting.
- Repeated aggregation and filtering.
- High-concurrency analytical workloads requiring low latency.

BI Engine does not remove the need for good partitioning, clustering, data modeling, and SQL optimization.

### 9.6 Optimize slot allocation and workload isolation

Sometimes a query is already optimized but still performs poorly because of resource contention.

### Workload isolation using reservations

Illustrative reservation capacity. Actual allocation should be based on workload measurements, autoscaling configuration and idle-slot sharing policies.

Workload separation helps prevent large ETL jobs from consuming resources required by critical dashboards.

Before increasing compute capacity, investigate whether the bottleneck is actually slot contention. Adding slots may not solve global sorting, skewed processing, or unnecessarily large intermediate results.

[data-warehouse-diagram:bq-tuning-reservations]

## 10. Production approach: How would you troubleshoot a slow BigQuery query?

As a senior data engineer, I would follow a measurement-driven optimization process rather than immediately rewriting the query or increasing compute capacity.

### Step 1: Establish baseline performance

Capture the following metrics:

| Metric                  | What it indicates                                        |
| ----------------------- | -------------------------------------------------------- |
| `total_bytes_processed` | Logical input data processed                             |
| `total_bytes_billed`    | Billed bytes, particularly relevant to on-demand pricing |
| `total_slot_ms`         | Cumulative compute resource consumption                  |
| Execution duration      | Actual processing time                                   |
| Pre-execution delay | Time from job creation to start; not a direct isolated queue-wait measurement |
| Shuffle output bytes    | Intermediate data movement                               |
| Shuffle bytes spilled   | Intermediate data spilled to disk                        |
| Records read/written    | Data reduction or expansion                              |
| Cache hit               | Whether previous results were reused                     |
| Performance insights    | Detected contention, skew and related issues             |

### Step 2: Identify expensive queries using INFORMATION_SCHEMA

```sql
SELECT
    project_id,
    job_id,
    user_email,
    creation_time,

    TIMESTAMP_DIFF(
        start_time,
        creation_time,
        MILLISECOND
    ) AS pre_execution_delay_ms,

    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_ms,

    ROUND(
        total_bytes_processed / POW(1024, 3),
        2
    ) AS scanned_gib,

    ROUND(
        total_bytes_billed / POW(1024, 3),
        2
    ) AS billed_gib,

    ROUND(
        total_slot_ms / 1000,
        2
    ) AS slot_seconds,

    total_bytes_processed IS NULL AS processed_bytes_unknown,
    total_bytes_billed IS NULL AS billed_bytes_unknown,
    total_slot_ms IS NULL AS slot_statistics_unknown,
    cache_hit,
    query

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 7 DAY
)

AND job_type = 'QUERY'
AND state = 'DONE'
AND error_result IS NULL
AND IFNULL(statement_type, '') != 'SCRIPT'
AND cache_hit IS FALSE

ORDER BY total_slot_ms DESC

LIMIT 50;
```

This identifies successful, known-uncached query jobs by recorded slot consumption. Failed jobs and unknown cache states are intentionally outside that cohort and need separate monitoring. Pre-execution delay can include admission/initialization work; use reservation timeline and contention evidence before attributing it wholly to queueing. Missing byte/slot statistics remain unknown.

The `region-us` qualifier must be replaced with the appropriate BigQuery processing region. Script parent jobs are excluded to avoid double-counting resource usage when analyzing their child statements.

### Step 3: Analyze execution stages

```sql
SELECT
    j.project_id,
    j.job_id,
    s.id IS NULL AS stage_statistics_unavailable,

    s.id AS stage_id,
    s.name AS stage_name,

    s.records_read,
    s.records_written,

    ROUND(
        s.shuffle_output_bytes / POW(1024, 3),
        2
    ) AS shuffle_gib,

    ROUND(
        s.shuffle_output_bytes_spilled / POW(1024, 3),
        2
    ) AS spilled_gib,

    s.slot_ms

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT j

LEFT JOIN UNNEST(j.job_stages) AS s ON TRUE

WHERE j.creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 7 DAY
)

AND j.job_id = @job_id
AND j.job_type = 'QUERY'
AND IFNULL(j.statement_type, '') != 'SCRIPT'

ORDER BY s.slot_ms DESC;
```

The revised stage query retains a job even when its stage array is empty or unavailable, with an explicit stage_statistics_unavailable flag. Empty stage statistics can occur for row-level-security queries and must not be interpreted as zero work. Project and job identity are retained. [JOBS metadata visibility](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs). This helps identify stages responsible for substantial resource consumption.

Inspect the execution graph in BigQuery Studio to understand stage dependencies and determine the critical path. The stage with the highest slot consumption is not necessarily the stage responsible for the greatest wall-clock delay.

### Step 4: Map the symptoms to possible solutions

[data-warehouse-diagram:bq-tuning-diagnosis]

| Observation                             | Likely problem                                   | Optimization                                       |
| --------------------------------------- | ------------------------------------------------ | -------------------------------------------------- |
| Very high bytes scanned                 | Missing pruning                                  | Partition filters, clustering, projection          |
| High shuffle bytes                      | Large joins or aggregations                      | Pre-aggregation, filtering                         |
| High shuffle spill                      | Excessive intermediate data or resource pressure | Reduce input, optimize joins, investigate capacity |
| Records written far exceed records read | Exploding join or UNNEST                         | Fix join cardinality                               |
| High sorting-stage latency              | Global ORDER BY                                  | Top-N, aggregate first                             |
| Expensive distinct counting             | Large aggregation state                          | Approximate aggregation                            |
| Long-running individual workers         | Data skew                                        | Isolate skewed keys, salting if justified          |
| Repeated expensive stages               | Repeated transformations                         | Simplify SQL, materialize                          |
| High queue time                         | Concurrency or capacity limitations              | Reservations, workload isolation                   |
| Repeated expensive dashboard queries    | Redundant computation                            | Materialized views, BI Engine                      |

### Step 5: Validate the optimization

After making changes, compare the original and optimized queries under similar conditions.

An illustrative benchmark might look like this:

| Metric          | Before   | After  | Reduction |
| --------------- | -------- | ------ | --------- |
| Bytes processed | 8 TB     | 400 GB | 95%       |
| Shuffle data    | 1,200 GB | 80 GB  | 93.3%     |
| Shuffle spilled | 200 GB   | 0 GB   | 100%      |
| Slot seconds    | 120,000  | 9,000  | 92.5%     |
| Execution time  | 180 sec  | 15 sec | 91.7%     |

[data-warehouse-diagram:bq-tuning-benchmark]

The supplied before/after table is hypothetical: eight TB to four hundred GB is 95% less, 1,200 GB to eighty GB shuffle is about 93.3% less, two hundred GB spill to zero is 100% less, 120,000 to 9,000 slot-seconds is 92.5% less and 180 to fifteen seconds is about 91.7% less (12× faster). No live BigQuery benchmark was performed.

Also validate data correctness. Compare record counts, aggregate values, duplicate counts, null handling, and business KPIs.

A faster query that returns incorrect financial or business metrics is not a successful optimization.

## 11. BigQuery versus Spark performance optimization

Given your Spark background, the following comparison is particularly useful for understanding BigQuery's optimization model.

| Concept                  | Apache Spark                           | BigQuery                                        |
| ------------------------ | -------------------------------------- | ----------------------------------------------- |
| Column pruning           | Catalyst optimizer, Parquet projection | Columnar projection                             |
| Partition pruning        | Partitioned Parquet/Iceberg tables     | Native table partitions                         |
| Additional data skipping | File statistics, Iceberg metadata      | Clustered block pruning                         |
| Distributed execution    | Executors and tasks                    | Slots and execution stages                      |
| Shuffle                  | Shuffle exchange                       | Distributed shuffle                             |
| Adaptive execution       | Adaptive Query Execution               | Dynamic execution planning                      |
| Broadcast join           | Broadcast hash join                    | Optimizer-selected broadcast join               |
| Intermediate persistence | `cache()` / `persist()`                | Temporary or materialized tables                |
| Approximate distinct     | `approx_count_distinct()`              | `APPROX_COUNT_DISTINCT()`                       |
| Skew management          | AQE, salting                           | Dynamic optimization, SQL-level skew mitigation |
| Global sorting           | Distributed sort and exchange          | Distributed sorting and final ordering          |
| Workload isolation       | Separate clusters, scheduling pools    | Reservations and assignments                    |
| Execution monitoring     | Spark UI                               | BigQuery execution graph                        |
| Compute tuning           | Executors, cores, memory               | Reservations, slots, autoscaling                |

The fundamental distributed computing problems are similar.

The main difference is that Spark exposes significantly more control over physical execution and cluster configuration, whereas BigQuery abstracts much of that infrastructure management away from the user.

## 12. BigQuery production optimization checklist

Use this static review checklist for the actual workload:

- Select only required columns.
- Use qualifying partition filters.
- Choose suitable partition granularity.
- Configure clustering based on query patterns.
- Use dry runs and supported scan limits.
- Filter before expensive processing.
- Pre-aggregate before joins where beneficial and correct.
- Avoid unnecessary high-cardinality grouping.
- Investigate exploding joins and skew.
- Avoid unnecessary global sorting.
- Use ORDER BY with LIMIT for genuine Top-N requirements.
- Use approximate aggregation only when acceptable.
- Avoid repeated expensive CTE calculations.
- Materialize reusable intermediate results where justified.
- Build appropriately refreshed aggregate tables.
- Evaluate materialized views and BI Engine eligibility.
- Monitor bytes and slot milliseconds, preserving unknown metrics.
- Inspect shuffle and spill.
- Correlate slot contention with pre-execution delay.
- Disable result caching for executed-query benchmarks.
- Validate business results after every optimization.

[data-warehouse-diagram:bq-tuning-checklist]

## 13. Common interview follow-up questions

| Question                                                              | Answer                                                                           |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Does LIMIT reduce bytes scanned?                                      | Not generally for non-clustered tables.                                          |
| Does every WHERE clause reduce bytes scanned?                         | No. It may reduce downstream rows without reducing storage reads.                |
| Does clustering eliminate shuffle?                                    | No. It primarily enables block pruning and may benefit some processing patterns. |
| Are CTEs always materialized?                                         | No. Non-recursive CTE results are not guaranteed to be materialized.             |
| Can increasing slots fix every slow query?                            | No. Some queries are limited by skew, serial processing or inefficient SQL.      |
| Is approximate counting always faster?                                | No. Benefits depend on input size, cardinality and execution plans.              |
| Does approximate aggregation reduce scan charges?                     | Not necessarily. It primarily reduces computational overhead.                    |
| Can we sum daily distinct counts to calculate monthly distinct users? | No. Use exact deduplication or mergeable sketches.                               |
| Does partitioning automatically improve every query?                  | No. Queries must use suitable partition filters.                                 |
| Does clustering guarantee sorted query output?                        | No. Explicit ORDER BY is needed for guaranteed output ordering.                  |
| Is a query scanning fewer bytes always faster?                        | No. Shuffle, computation and contention also influence latency.                  |
| Is SELECT \* inside a CTE always expensive?                           | No. The optimizer may prune unreferenced columns.                                |
| Should every complex CTE be materialized?                             | No. Materialization introduces additional I/O and optimization trade-offs.       |

## 14. Final interview-ready answer

To optimize BigQuery query performance, I would focus on three fundamental areas: **storage efficiency, distributed computation efficiency, and computation reuse.**

At the storage level, I would reduce bytes scanned using explicit column projection, partition pruning, clustering, and appropriate table design. I would ensure that queries use qualifying partition predicates and use dry runs to estimate scan costs before execution.

At the computation level, I would minimize shuffle and intermediate data by filtering early, pre-aggregating large datasets before joins where appropriate, reducing unnecessary grouping cardinality, avoiding exploding joins, and investigating data skew. For large sorting operations, I would use Top-N optimization, aggregate before sorting, and avoid unnecessary global ordering.

For workloads that do not require mathematically exact results, I would use approximate aggregation functions such as `APPROX_COUNT_DISTINCT` and `APPROX_QUANTILES`. For reusable distinct-count metrics, I would consider HyperLogLog++ sketches.

For repeated expensive transformations, I would evaluate temporary tables, persistent staging tables, materialized views, and pre-aggregated reporting tables rather than assuming that CTEs automatically cache their results.

Finally, I would use BigQuery execution graphs, `INFORMATION_SCHEMA` monitoring views, slot consumption, shuffle metrics, and execution duration to identify bottlenecks and measure improvements.

**The objective is not simply to make a query faster. It is to achieve predictable latency, efficient resource utilization, lower processing cost, scalability under concurrent workloads, and correct business results.**

### Official documentation

- [BigQuery — Optimize query computation](https://cloud.google.com/bigquery/docs/best-practices-performance-compute)
- [BigQuery — Introduction to query performance optimization](https://cloud.google.com/bigquery/docs/best-practices-performance-overview)
- [BigQuery — Query partitioned tables](https://cloud.google.com/bigquery/docs/querying-partitioned-tables)
- [BigQuery — Approximate aggregate functions](https://cloud.google.com/bigquery/docs/reference/standard-sql/approximate_aggregate_functions)
- [BigQuery — HyperLogLog++ functions](https://cloud.google.com/bigquery/docs/reference/standard-sql/hll_functions)
- [BigQuery — Query plan and timeline](https://cloud.google.com/bigquery/docs/query-plan-explanation)
