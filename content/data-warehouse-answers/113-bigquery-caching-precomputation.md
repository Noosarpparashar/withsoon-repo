# How does BigQuery improve query performance through caching and precomputation?

BigQuery provides several optimization mechanisms that reduce repeated computation, minimize data scanning, accelerate interactive analytics, and improve query response times.

Instead of repeatedly reading terabytes of data from distributed storage, performing joins, and calculating aggregations, BigQuery can reuse previously computed results, maintain precomputed datasets, cache frequently accessed data in memory, or use indexes to locate relevant records.

The five primary techniques are:

| Optimization technique    | Primary purpose                                          |
| ------------------------- | -------------------------------------------------------- |
| Query result caching      | Reuse the final result of an identical query             |
| Materialized views        | Store and maintain precomputed query results             |
| Automatic query rewriting | Transparently use materialized views                     |
| BI Engine                 | Accelerate analytical queries using in-memory processing |
| Search indexes            | Efficiently locate specific records within large tables  |

## 1. How do BigQuery's optimization mechanisms work?

These mechanisms operate at different levels of query execution:

- **Result level:** Avoid executing the query again.
- **Computation level:** Avoid recalculating expensive aggregations and joins.
- **Memory level:** Reduce storage access and accelerate analytical computation.
- **Data access level:** Avoid scanning irrelevant records.

They operate at different layers and can have compatibility restrictions. All monetary aggregates in the examples assume one approved reporting currency (illustratively INR), with compatible amount definitions; mixed currencies require explicit currency-aware schemas/groupings. project is a placeholder to substitute consistently, analytics is an existing dataset, and US metadata/configuration examples need compatible workload placement. The sales examples assume native order rows with order_id, customer_id, order_date DATE, region, country, product_id, product_category and sales_amount NUMERIC; the separate BI daily_sales table also includes product_category.

[data-warehouse-diagram:bq-precompute-layers]

## 2. How does query result caching work?

### 2.1 What is query result caching?

BigQuery automatically stores the final results of eligible queries in temporary tables.

When an identical eligible query is executed again, BigQuery can retrieve the previously computed results instead of executing the entire distributed query.

Consider a 10 TB sales table.

```sql
SELECT
    region,
    SUM(sales_amount) AS total_sales
FROM `project.analytics.sales`
GROUP BY region;
```

### First execution — Cache miss

BigQuery performs the following operations:

1. Reads the required columns from distributed storage.
2. Allocates execution slots.
3. Performs partial aggregations.
4. Shuffles intermediate results.
5. Performs final aggregation.
6. Stores the query result in a temporary cached table.
7. Returns the result to the user.

### Second execution — Cache hit

If the query remains eligible for caching, BigQuery retrieves the existing result directly.

[data-warehouse-diagram:bq-precompute-cache-paths]

Base table computation is skipped.

### Illustrative performance improvement

| Metric                           | First execution | Cached execution |
| -------------------------------- | --------------- | ---------------- |
| Bytes processed                  | 2 TB            | 0 bytes          |
| Execution time                   | 35 seconds      | 0.5 seconds      |
| Distributed aggregation          | Required        | Skipped          |
| Shuffle                          | Required        | Skipped          |
| Additional query compute charges | Applicable      | None             |

These execution times are illustrative, not guaranteed BigQuery benchmarks.

### 2.2 Where are cached results stored?

BigQuery stores cached results in temporary tables inside anonymous datasets.

The cache normally has the following characteristics:

| Property           | Behavior                                                            |
| ------------------ | ------------------------------------------------------------------- |
| Cache lifetime     | Approximately 24 hours                                              |
| Storage charges    | None for cached result tables                                       |
| Cache scope        | Normally per user and project                                       |
| Cache management   | Automatic                                                           |
| Cache lookup       | Requires matching query text                                        |
| Cross-user caching | Supported in Enterprise and Enterprise Plus, subject to permissions |

The cache lifetime is best-effort. BigQuery can invalidate a cached result before 24 hours.

### 2.3 When does BigQuery invalidate or bypass the query result cache?

### A. Changes to the underlying table

Suppose a query has already been cached.

```sql
SELECT SUM(sales_amount)
FROM analytics.sales;
```

A pipeline subsequently inserts new sales records.

```sql
-- Independent cache-invalidation demonstration on approved test data.
INSERT INTO analytics.sales
    (order_id, customer_id, order_date, region, country, product_id, product_category, sales_amount)
VALUES
    (104, 'C104', DATE '2026-12-13', 'North', 'India', 'P101', 'Electronics', 2000);
```

The previously cached result is no longer valid for the updated table.

BigQuery must obtain the current result rather than simply returning the old result.

### B. Non-deterministic functions

```sql
SELECT
    CURRENT_TIMESTAMP(),
    COUNT(*)
FROM analytics.sales;
```

Functions such as `CURRENT_TIMESTAMP()`, `CURRENT_DATE()`, and `RAND()` can produce different results across executions, making such queries unsuitable for ordinary result caching.

### C. Changes to query text

These queries are logically equivalent:

```sql
SELECT COUNT(*) FROM analytics.sales;
```

```sql
SELECT
    COUNT(*)
FROM analytics.sales;
```

However, differences in whitespace, comments, or formatting can prevent cache reuse because query text matching is required.

### D. Explicit destination tables

When the query job specifies a destination table, BigQuery does not use the ordinary query result cache.

This commonly affects production ETL pipelines that write transformed data into persistent tables.

### E. Other restrictions

Other situations include wildcard table queries, recently streamed tables with write-optimized data, certain external sources, and tables protected by row-level security. Column-level security and masking can also restrict cache reuse.

These restrictions make result caching less predictable for continuously changing production datasets.

[data-warehouse-diagram:bq-precompute-cache-eligibility]

### 2.4 How do you verify whether a query used cached results?

BigQuery exposes cache usage through the job statistics and `INFORMATION_SCHEMA.JOBS_BY_PROJECT`.

```sql
SELECT
    job_id,
    creation_time,
    state,
    error_result,
    cache_hit,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms,
    cache_hit IS NULL AS cache_status_unknown,
    total_bytes_processed IS NULL AS processed_bytes_unknown,
    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_ms
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >=
    TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
    AND job_type = 'QUERY'
    AND statement_type = 'SELECT'
ORDER BY creation_time DESC;
```

Important fields:

| Field                   | Meaning                                   |
| ----------------------- | ----------------------------------------- |
| `cache_hit`             | Whether the final query result was reused |
| `total_bytes_processed` | Amount of data processed                  |
| `total_bytes_billed`    | Billable data under applicable pricing    |
| `total_slot_ms`         | Execution resource consumption            |
| `execution_ms`          | Query execution duration                  |

### 2.5 How do you disable query result caching?

When benchmarking query performance, always consider disabling the result cache. Otherwise, a cached response can create the false impression that partitioning, clustering, or SQL optimization improved performance.

### Using the bq CLI

```bash
bq query \
  --use_legacy_sql=false \
  --use_cache=false \
  'SELECT COUNT(*) FROM analytics.sales'
```

### Using Python

```python
from google.cloud import bigquery

client = bigquery.Client(project="project")
job_config = bigquery.QueryJobConfig(use_query_cache=False)
query = """
SELECT region, SUM(sales_amount) AS revenue
FROM analytics.sales
GROUP BY region
"""
job = client.query(query, job_config=job_config, location="US")
job.result()
print("Cache hit:", job.cache_hit)
print("Bytes processed:", job.total_bytes_processed)
```

Disabling the final result cache does not disable every internal BigQuery optimization. Materialized views and BI Engine can still accelerate eligible execution.

[data-warehouse-diagram:bq-precompute-benchmark]

### 2.6 Advantages and limitations

| Advantages                                  | Limitations                           |
| ------------------------------------------- | ------------------------------------- |
| No manual infrastructure                    | Requires matching queries             |
| No additional query compute charges on hits | Data modifications invalidate results |
| Automatic management                        | Short, best-effort lifetime           |
| Excellent for repeated queries              | Limited usefulness for dynamic SQL    |
| Avoids distributed computation              | Cannot guarantee dashboard latency    |

**Production consideration:** Treat result caching as an opportunistic optimization rather than the foundation of a strict performance SLA.

## 3. What are materialized views in BigQuery?

A materialized view is a database object that physically stores precomputed data derived from one or more underlying tables.

Unlike a conventional logical view, which executes its underlying SQL whenever queried, a materialized view allows BigQuery to reuse previously computed aggregations or other supported transformations.

BigQuery manages the refresh process automatically.

### 3.1 Logical view vs. materialized view

Consider a sales table containing 10 billion transactions.

### Logical view

```sql
CREATE VIEW analytics.daily_sales_view AS
SELECT
    order_date,
    region,
    SUM(sales_amount) AS revenue,
    COUNT(*) AS transaction_count
FROM analytics.sales
GROUP BY order_date, region;
```

Whenever a user queries this view, BigQuery evaluates the underlying SQL, unless another optimization applies.

```sql
SELECT *
FROM analytics.daily_sales_view
WHERE order_date = DATE '2026-12-01';
```

### Materialized view

```sql
CREATE MATERIALIZED VIEW analytics.daily_sales_mv
AS
SELECT
    order_date,
    region,
    SUM(sales_amount) AS revenue,
    COUNT(*) AS transaction_count
FROM analytics.sales
GROUP BY order_date, region;
```

The CREATE statements below that reuse daily_sales_mv are **alternative definitions**, not a sequential deployment script. Choose one approved definition on a fresh target or manage an explicit migration; different examples use transaction_count/order_count names. Products in the join example are assumed unique by product_id. Mutations demonstrate effects on a test source, not a production CDC implementation; the sample MERGE requires a unique reviewed staging row per order_id.

Illustrative example: ten regions and ten years of daily aggregates reduce billions of transactions to approximately 36,500 summary records.

The materialized view can be significantly smaller than the original table.

[data-warehouse-diagram:bq-precompute-precompute]

| Feature                           | Logical view   | Materialized view                        |
| --------------------------------- | -------------- | ---------------------------------------- |
| Physically stores computed data   | No             | Yes                                      |
| Computes underlying SQL on demand | Normally       | Only as necessary                        |
| Additional storage cost           | No             | Yes                                      |
| Automatic refresh                 | Not applicable | Supported                                |
| SQL flexibility                   | High           | Restricted for incremental views         |
| Repeated aggregation performance  | Lower          | Generally higher                         |
| Automatic query rewriting         | No             | Supported for eligible incremental views |

### 3.2 How does a materialized view work internally?

Assume that a materialized view maintains the following aggregated data:

| Date  | Region | Revenue    | Orders |
| ----- | ------ | ---------- | ------ |
| Dec 1 | North  | ₹10,00,000 | 1,000  |
| Dec 1 | South  | ₹15,00,000 | 1,500  |
| Dec 2 | North  | ₹12,00,000 | 1,200  |

A new batch of transactions arrives:

| Date  | Region | Revenue   | Orders |
| ----- | ------ | --------- | ------ |
| Dec 2 | North  | ₹2,00,000 | 200    |

For eligible incremental processing, BigQuery does not need to recompute all historical transactions.

It calculates the new contribution and combines it with the existing aggregate.

**1,200,000 + 200,000 = 1,400,000 in the agreed currency; 1,200 + 200 = 1,400 orders.**

The resulting aggregate becomes:

| Date  | Region | Revenue    | Orders |
| ----- | ------ | ---------- | ------ |
| Dec 2 | North  | ₹14,00,000 | 1,400  |

This is significantly more efficient than repeatedly aggregating the complete base table.

[data-warehouse-diagram:bq-precompute-delta]

### 3.3 How does BigQuery return fresh data before the next refresh?

This is an important distinction between BigQuery materialized views and a conventional scheduled aggregate table.

Suppose:

- The materialized view was refreshed at 10:00 AM.
- New transactions arrived at 10:05 AM.
- A user queries the materialized view at 10:10 AM.
- The next background refresh has not occurred.

For an eligible incremental materialized view without an explicit staleness allowance, BigQuery can combine the existing materialization with unprocessed changes from the underlying table.

If changes invalidate the materialization, BigQuery can fall back to reading the underlying data.

Therefore, **the materialized view's last refresh time does not necessarily determine the freshness of its query results.** However, an overdue refresh can increase query latency and compute consumption.

[data-warehouse-diagram:bq-precompute-freshness]

### 3.4 Configuring automatic refresh

```sql
CREATE MATERIALIZED VIEW analytics.daily_sales_mv
OPTIONS (
    enable_refresh = TRUE,
    refresh_interval_minutes = 30
)
AS
SELECT
    order_date,
    region,
    SUM(sales_amount) AS revenue,
    COUNT(*) AS order_count
FROM analytics.sales
GROUP BY order_date, region;
```

The refresh interval controls how frequently automatic refreshes may occur.

| Configuration                      | Value      |
| ---------------------------------- | ---------- |
| Default refresh frequency cap      | 30 minutes |
| Minimum configurable interval      | 1 minute   |
| Maximum configurable interval      | 7 days     |
| Manual refresh                     | Supported  |
| Guaranteed refresh completion time | No         |

Automatic refreshes execute as background work. Resource constraints can delay them.

[data-warehouse-diagram:bq-precompute-refresh]

### Modify the refresh interval

```sql
ALTER MATERIALIZED VIEW analytics.daily_sales_mv
SET OPTIONS (
    refresh_interval_minutes = 60
);
```

### Manually refresh a materialized view

```sql
CALL BQ.REFRESH_MATERIALIZED_VIEW(
    'project.analytics.daily_sales_mv'
);
```

Manual refresh is particularly useful after large data loads or controlled backfills.

### 3.5 Partitioning and clustering materialized views

Materialized views can also benefit from partitioning and clustering.

Assume that the base table is partitioned by `order_date`.

```sql
CREATE MATERIALIZED VIEW analytics.daily_sales_mv
PARTITION BY order_date
CLUSTER BY region
OPTIONS (
    enable_refresh = TRUE,
    refresh_interval_minutes = 15
)
AS
SELECT
    order_date,
    region,
    SUM(sales_amount) AS revenue,
    COUNT(*) AS order_count
FROM analytics.sales
GROUP BY order_date, region;
```

### Benefits

Partitioning enables queries and maintenance operations to focus on relevant dates. Clustering can further narrow the amount of materialized data read for regional filters.

Partition alignment is particularly important because modifications to one underlying partition may invalidate only the corresponding materialized view partition rather than the entire materialization.

[data-warehouse-diagram:bq-precompute-partition-align]

### 3.6 What is max_staleness?

Some dashboards do not need the latest transaction to appear immediately.

For example:

- Executive dashboards can tolerate 30 minutes of delay.
- Marketing reports can tolerate two hours.
- Daily business reporting can tolerate several hours.

BigQuery supports explicitly bounded staleness.

```sql
CREATE MATERIALIZED VIEW analytics.regional_sales_mv
OPTIONS (
    enable_refresh = TRUE,
    refresh_interval_minutes = 30,
    max_staleness = INTERVAL 2 HOUR
)
AS
SELECT
    order_date,
    region,
    SUM(sales_amount) AS revenue
FROM analytics.sales
GROUP BY order_date, region;
```

If the last materialization is within the acceptable staleness interval, BigQuery can serve it without necessarily reading newer changes.

This can provide more predictable query latency and lower compute consumption.

| Configuration              | Priority                               |
| -------------------------- | -------------------------------------- |
| Default freshness behavior | Latest available underlying data       |
| `max_staleness = 2 HOUR`   | Performance with bounded staleness     |
| Frequent refresh           | Smaller unprocessed changes            |
| Infrequent refresh         | Potentially lower maintenance overhead |

The supported `max_staleness` interval is between 30 minutes and three days. Direct queries against the materialized view can use this allowance; smart tuning of queries against base tables does not automatically relax their freshness requirements.

[data-warehouse-diagram:bq-precompute-staleness]

## 4. How does automatic query rewriting work?

Automatic query rewriting in BigQuery is also known as **smart tuning**.

It enables the optimizer to identify whether an existing materialized view can satisfy all or part of a query submitted against its underlying tables.

The user does not need to explicitly reference the materialized view.

### 4.1 Example of automatic query rewriting

Suppose the following materialized view exists:

```sql
CREATE MATERIALIZED VIEW analytics.daily_sales_mv
AS
SELECT
    order_date,
    region,
    SUM(sales_amount) AS revenue,
    COUNT(*) AS order_count
FROM analytics.sales
GROUP BY order_date, region;
```

A dashboard submits the following query:

```sql
SELECT
    region,
    SUM(sales_amount) AS total_revenue
FROM analytics.sales
WHERE order_date BETWEEN
    DATE '2026-12-01' AND DATE '2026-12-07'
GROUP BY region;
```

The query references the original sales table.

However, BigQuery may recognize that it can produce the same result using daily precomputed aggregates.

Conceptually, it can use an execution strategy equivalent to:

```sql
SELECT
    region,
    SUM(revenue) AS total_revenue
FROM analytics.daily_sales_mv
WHERE order_date BETWEEN
    DATE '2026-12-01' AND DATE '2026-12-07'
GROUP BY region;
```

Any necessary base-table changes are incorporated according to the query's freshness requirements.

Illustrative scan reduction, assuming a suitable materialized view and negligible unprocessed changes.

This allows organizations to optimize workloads without modifying hundreds of existing dashboard queries.

[data-warehouse-diagram:bq-precompute-rewrite]

### 4.2 How does the optimizer determine whether rewriting is possible?

The optimizer evaluates whether the materialized view contains enough information to reconstruct the requested result.

Important conditions include:

| Condition                 | Explanation                                                         |
| ------------------------- | ------------------------------------------------------------------- |
| Base-table compatibility  | The required underlying tables must match                           |
| Column coverage           | Required columns and aggregate information must be available        |
| Row coverage              | The view must cover the requested data                              |
| Aggregation compatibility | Requested results must be derivable from existing aggregates        |
| Project eligibility       | The materialized view must satisfy project and edition requirements |
| Permissions               | Access-control requirements must be preserved                       |
| Cost benefit              | The alternative plan must be beneficial                             |

BigQuery does not necessarily use a materialized view simply because one exists.

### 4.3 When does query rewriting fail?

### Scenario A: Missing dimension

The materialized view contains:

```sql
SELECT
    order_date,
    region,
    SUM(sales_amount) AS revenue
FROM analytics.sales
GROUP BY order_date, region;
```

The user executes:

```sql
SELECT
    product_category,
    SUM(sales_amount)
FROM analytics.sales
GROUP BY product_category;
```

Rewriting cannot reconstruct the product-category distribution because that information was removed during preaggregation.

### Scenario B: Materialized view filters out required rows

```sql
CREATE MATERIALIZED VIEW analytics.india_sales_mv
AS
SELECT
    order_date,
    region,
    SUM(sales_amount) AS revenue
FROM analytics.sales
WHERE country = 'India'
GROUP BY order_date, region;
```

A query requesting worldwide sales cannot be satisfied entirely by this materialization.

### Scenario C: Incorrect aggregation granularity

A materialized view stores monthly revenue.

A query requests hourly revenue.

Monthly aggregates cannot reconstruct the original hourly transactions.

[data-warehouse-diagram:bq-precompute-coverage]

The reverse direction is generally possible for additive metrics: hourly revenue can be aggregated into monthly revenue.

### Scenario D: Incompatible distinct counts

Assume a materialized view stores:

| Date  | Distinct customers |
| ----- | ------------------ |
| Dec 1 | 100                |
| Dec 2 | 150                |

The total unique customers across both days is not necessarily 250 because customers may appear on both days.

For such workloads, consider mergeable aggregation states such as HyperLogLog sketches when approximate results are acceptable.

[data-warehouse-diagram:bq-precompute-distinct]

### Scenario E: Unsupported materialized view types

Smart tuning has restrictions for non-incremental views, views referencing logical views, views referencing CDC-enabled tables, and materialized views using `UNION ALL` or `LEFT OUTER JOIN`. It is also unavailable for queries running in projects assigned to Standard reservations.

### 4.4 How do you verify whether a materialized view was used?

You can inspect the query execution plan in the BigQuery console or examine materialized view statistics.

```sql
SELECT
    project_id,
    job_id,
    mv.table_reference,
    mv.chosen,
    mv.rejected_reason,
    total_bytes_processed,
    total_slot_ms
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
LEFT JOIN
    UNNEST(
        materialized_view_statistics.materialized_view
    ) AS mv ON TRUE
WHERE
    creation_time >=
        TIMESTAMP_SUB(
            CURRENT_TIMESTAMP(),
            INTERVAL 1 DAY
        )
    AND job_type = 'QUERY'
    AND statement_type = 'SELECT'
    AND state = 'DONE'
    AND error_result IS NULL;
```

The important fields are:

| Field             | Purpose                                    |
| ----------------- | ------------------------------------------ |
| `table_reference` | Identifies the candidate materialized view |
| `chosen`          | Indicates whether it was selected          |
| `rejected_reason` | Explains why a candidate was rejected      |

The revised candidate query uses LEFT JOIN UNNEST to retain jobs with no candidate record; absent statistics are not proof that a candidate was evaluated and rejected. Count chosen **jobs** under a defined query cohort when reporting selection rate, rather than dividing chosen candidate rows by all candidate rows. Rejections can reflect coverage or cost. [Materialized-view diagnostics](https://docs.cloud.google.com/bigquery/docs/materialized-views-monitor).

[data-warehouse-diagram:bq-precompute-mv-evidence]

**Production consideration:** After creating a materialized view, validate whether important production queries actually use it. Otherwise, the organization may pay storage and maintenance costs without receiving meaningful performance benefits.

## 5. What are the limitations of incremental materialized view refresh?

Incremental refresh is efficient when BigQuery can derive the updated result from the previous materialization and new changes.

Not every SQL transformation or data modification supports this behavior.

### 5.1 Append-only workloads are ideal

Consider a materialized view calculating total revenue:

```sql
SELECT
    region,
    SUM(sales_amount) AS revenue
FROM analytics.sales
GROUP BY region;
```

When new records arrive, BigQuery can add their contribution to the existing aggregate.

This makes incremental materialized views particularly suitable for event streams, clickstream analytics, application logs, immutable transaction histories, and IoT telemetry.

### 5.2 UPDATE and DELETE can invalidate incremental processing

Consider the following source records:

| Order ID | Region | Amount |
| -------- | ------ | ------ |
| 101      | North  | 1,000  |
| 102      | North  | 2,000  |
| 103      | North  | 3,000  |

The materialized result is:

```text
North = 6,000
```

Now execute:

```sql
DELETE FROM analytics.sales
WHERE order_id = 102;
```

The correct result becomes:

```text
North = 4,000
```

BigQuery cannot treat the deletion as a simple append.

Similarly, the following operations can invalidate incremental reuse:

```sql
UPDATE analytics.sales
SET sales_amount = 5000
WHERE order_id = 101;
```

```sql
MERGE analytics.sales AS target
USING analytics.staging_sales AS source
ON target.order_id = source.order_id
WHEN MATCHED THEN
    UPDATE SET
        sales_amount = source.sales_amount;
```

When existing records are modified, BigQuery may need to fall back to the underlying query until the affected materialization is refreshed.

[data-warehouse-diagram:bq-precompute-mutation]

### 5.3 Limitations with joins

Consider a fact table joined with a dimension table.

```sql
CREATE MATERIALIZED VIEW analytics.product_sales_mv
AS
SELECT
    s.order_date,
    p.category,
    SUM(s.sales_amount) AS revenue
FROM analytics.sales AS s
JOIN analytics.products AS p
    ON s.product_id = p.product_id
GROUP BY
    s.order_date,
    p.category;
```

The sales table receives new transactions frequently.

The product dimension changes occasionally.

New fact-table records

Incremental processing can remain possible.

Dimension-table changes

Previously materialized join results can become invalid.

Suppose product `P101` changes its category from Electronics to Appliances.

All historical sales associated with that product could now belong to a different category.

This can invalidate previously computed results.

For incremental materialized views involving joins, append-only changes on the left-side table can support incremental processing, while changes to right-side tables can invalidate it.

Therefore, place the frequently appended fact table on the left side of the materialized view join where applicable.

[data-warehouse-diagram:bq-precompute-dimension]

### 5.4 SQL syntax restrictions

Incremental materialized views support a restricted SQL subset.

### Examples of supported aggregate functions

| Function                  | Use case                             |
| ------------------------- | ------------------------------------ |
| `SUM()`                   | Revenue and total quantities         |
| `COUNT()`                 | Transaction counts                   |
| `COUNTIF()`               | Conditional event counts             |
| `MIN()`                   | Minimum value                        |
| `MAX()`                   | Maximum value                        |
| `AVG()`                   | Average transaction value            |
| `APPROX_COUNT_DISTINCT()` | Approximate unique users             |
| `HLL_COUNT.INIT()`        | Mergeable distinct-count sketches    |
| `ARRAY_AGG()`             | Supported array aggregation patterns |

### Restricted or unsupported operations

| Operation                                     | Incremental MV support              |
| --------------------------------------------- | ----------------------------------- |
| Window functions                              | No                                  |
| Self-joins                                    | No                                  |
| `RIGHT OUTER JOIN`                            | No                                  |
| `FULL OUTER JOIN`                             | No                                  |
| Non-deterministic functions                   | No                                  |
| User-defined functions                        | No                                  |
| Expressions calculated from aggregate outputs | Restricted                          |
| `LEFT OUTER JOIN`                             | Supported with preview restrictions |
| `UNION ALL`                                   | Supported with preview restrictions |

Google documents additional syntax restrictions and limitations for preview features.

### Example: Unsupported window function

```sql
-- Unsupported incremental-MV anti-example; choose an eligible alternative below.
CREATE MATERIALIZED VIEW analytics.customer_rank_mv
AS
SELECT
    customer_id,
    sales_amount,
    ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY order_date DESC
    ) AS rn
FROM analytics.sales;
```

This does not meet the SQL requirements of an incremental materialized view.

### Workaround: Layer a logical view over a materialized view

First, materialize the supported aggregations.

```sql
CREATE MATERIALIZED VIEW analytics.customer_sales_mv
AS
SELECT
    customer_id,
    SUM(sales_amount) AS revenue,
    COUNT(*) AS transaction_count,
    COUNT(sales_amount) AS amount_count
FROM analytics.sales
GROUP BY customer_id;
```

Then perform additional calculations in a logical view.

```sql
CREATE VIEW analytics.customer_rank_view
AS
SELECT
    customer_id,
    revenue,
    SAFE_DIVIDE(
        revenue,
        amount_count
    ) AS avg_order_value,
    transaction_count - amount_count AS missing_amounts,
    DENSE_RANK() OVER (
        ORDER BY revenue DESC
    ) AS customer_rank
FROM analytics.customer_sales_mv;
```

The revised aggregate also stores amount_count. Its logical overlay divides revenue by non-null amounts, preserving the distinction from transaction_count when values are missing, and exposes missing_amounts. Validate completeness before treating a known-amount average as the whole business population. More complex calculations can then run over the smaller aggregate.

[data-warehouse-diagram:bq-precompute-sql-layers]

### 5.5 Time-travel window limitations

BigQuery relies on underlying table change information for incremental maintenance.

If the materialized view has accumulated unprocessed changes beyond the base table's configured time-travel window, incremental processing may no longer be possible.

This could occur because of prolonged refresh failures, insufficient compute capacity, or a materialized view being left unrefreshed for an extended period.

[data-warehouse-diagram:bq-precompute-time-window]

### 5.6 Partition expiration and truncation

Operations such as the following can invalidate materialized data:

- Table truncation.
- Partition truncation.
- Automatic partition expiration.
- Replacement of underlying data.
- Changes to referenced schemas.

Properly aligned partitioned materialized views can limit the impact of certain modifications to the affected partitions.

### Example

[data-warehouse-diagram:bq-precompute-partition-invalidation]

Both example tables have aligned December 1–5 partitions. A change affecting December 3 can require recomputation of that aligned partition while retaining reuse of unaffected partitions.

The affected December 3 partition can require recomputation while other partitions remain reusable.

### 5.7 Non-incremental materialized views

BigQuery also supports materialized views with more flexible SQL definitions.

```sql
CREATE MATERIALIZED VIEW analytics.customer_rank_mv
OPTIONS (
    allow_non_incremental_definition = TRUE,
    enable_refresh = TRUE,
    refresh_interval_minutes = 60,
    max_staleness = INTERVAL 4 HOUR
)
AS
SELECT
    customer_id,
    SUM(sales_amount) AS revenue,
    RANK() OVER (
        ORDER BY SUM(sales_amount) DESC
    ) AS customer_rank
FROM analytics.sales
GROUP BY customer_id;
```

These views can support more complex computations, but refreshes recompute the full underlying query.

| Feature                          | Incremental MV                        | Non-incremental MV                  |
| -------------------------------- | ------------------------------------- | ----------------------------------- |
| SQL flexibility                  | Restricted                            | Broader                             |
| Incremental refresh              | Yes, when eligible                    | No                                  |
| Full refresh required every time | No                                    | Yes                                 |
| Smart tuning                     | Supported for eligible views          | No                                  |
| Freshness behavior               | Fresh by default                      | Governed by staleness configuration |
| Maintenance cost                 | Generally lower for append-heavy data | Potentially higher                  |
| Best workload                    | Repetitive aggregations               | Complex precomputed transformations |

For highly customized transformations, a scheduled aggregate table maintained through Airflow, Dataform, or another orchestrator may provide greater flexibility than a non-incremental materialized view.

[data-warehouse-diagram:bq-precompute-full-refresh]

### 5.8 Monitoring materialized view refreshes

```sql
SELECT
    table_name,
    last_refresh_time,
    refresh_watermark,
    last_refresh_status
FROM
    `project.analytics.INFORMATION_SCHEMA.MATERIALIZED_VIEWS`;
```

Monitor the following:

| Metric                           | Why it matters                    |
| -------------------------------- | --------------------------------- |
| Last refresh time                | Detect overdue maintenance        |
| Refresh watermark                | Understand the changes processed  |
| Last refresh status              | Detect failed automatic refreshes |
| Refresh bytes processed          | Control maintenance costs         |
| Refresh slot consumption         | Detect resource pressure          |
| Materialized view selection rate | Validate actual utilization       |

A non-null `last_refresh_status` indicates an unsuccessful last automatic refresh. Manual refresh status is not reflected in this field.

## 6. What is BigQuery BI Engine?

BigQuery BI Engine is a managed in-memory analytical acceleration service designed to improve the performance of interactive SQL workloads.

It is particularly useful for:

- Looker dashboards.
- Looker Studio dashboards.
- Tableau and Power BI reporting.
- Interactive business analytics applications.
- High-concurrency analytical queries.

Unlike query result caching, BI Engine does not require users to execute exactly the same SQL.

It caches frequently accessed underlying data and accelerates supported query operations.

### 6.1 How does BI Engine work internally?

When queries arrive, BI Engine can load frequently used data into memory and accelerate supported filtering, aggregations, sorting, calculations, and joins.

Its execution model is designed to efficiently process batches of columnar data rather than processing individual rows sequentially.

If some operations cannot run in BI Engine, those operations can execute using regular BigQuery resources.

This provides transparent fallback instead of causing the entire query to fail.

[data-warehouse-diagram:bq-precompute-bi-engine]

### 6.2 BI Engine vs. query result caching

Suppose three users execute different dashboard queries.

**User 1:**

```sql
SELECT
    region,
    SUM(revenue)
FROM analytics.daily_sales
WHERE order_date = DATE '2026-12-01'
GROUP BY region;
```

**User 2:**

```sql
SELECT
    region,
    SUM(revenue)
FROM analytics.daily_sales
WHERE order_date = DATE '2026-12-02'
GROUP BY region;
```

**User 3:**

```sql
SELECT
    product_category,
    SUM(revenue)
FROM analytics.daily_sales
GROUP BY product_category;
```

These queries have different SQL text and may require different results.

Query result caching cannot reuse one query's final result for another.

BI Engine, however, can reuse frequently accessed underlying columns and partitions across these queries.

[data-warehouse-diagram:bq-precompute-bi-vs-cache]

| Feature                      | Query result cache | BI Engine                      |
| ---------------------------- | ------------------ | ------------------------------ |
| Caches                       | Final query output | Frequently accessed input data |
| Identical SQL required       | Yes                | No                             |
| Dynamic dashboard filters    | Limited benefit    | Suitable                       |
| Dedicated memory reservation | No                 | Yes                            |
| Query computation            | Skipped on hit     | Accelerated                    |
| Configurable capacity        | No                 | Yes                            |

### 6.3 How do you configure BI Engine?

### Step 1: Identify the workload

Suppose the organization has:

| Dataset                     | Size   |
| --------------------------- | ------ |
| Historical transaction data | 20 TB  |
| Recent transaction data     | 500 GB |
| Daily aggregate tables      | 40 GB  |
| Product dimensions          | 5 GB   |
| Regional dimensions         | 1 GB   |

Caching the entire 20 TB historical dataset is unnecessary if dashboards primarily query recent aggregate data.

### Step 2: Create a BI Engine reservation

Using GoogleSQL:

```sql
ALTER BI_CAPACITY
    `project.region-us.default`
SET OPTIONS (
    size_gb = 64,
    preferred_tables = [
        'project.analytics.daily_sales',
        'project.analytics.product_dimension',
        'project.analytics.region_dimension'
    ]
);
```

The first ALTER BI_CAPACITY example configures the separate daily_sales serving-table/dimension scenario. The later definition for the same default capacity is an **alternative configuration**, not an additive second reservation. Preferred-table mode limits eligible acceleration to the configured set; materialized-view acceleration requires its base tables in the set too. The later example includes both daily_revenue_mv and transaction_events. [Preferred-table requirements](https://docs.cloud.google.com/bigquery/docs/bi-engine-intro#preferred_tables).

The appropriate reservation size should be determined through workload testing, not simply by adding the full logical sizes of every warehouse table.

[data-warehouse-diagram:bq-precompute-working-set]

### Step 3: Execute representative queries

Run dashboard queries covering realistic filters, date ranges, joins, concurrency levels, and refresh patterns.

Disable final-result caching during performance testing so that the observed improvements actually reflect BI Engine acceleration.

### Step 4: Monitor utilization

```sql
SELECT *
FROM
    `region-us`.INFORMATION_SCHEMA.BI_CAPACITIES;
```

Use Cloud Monitoring to compare memory usage against reserved capacity.

BI Engine loads data on demand, evicts less recently used data under memory pressure, and may maintain additional copies of frequently accessed data to handle concurrent computation.

### 6.4 How do you determine whether BI Engine accelerated a query?

```sql
SELECT
    job_id,
    creation_time,
    bi_engine_statistics.bi_engine_mode AS bi_engine_mode,
    bi_engine_statistics.acceleration_mode
        AS acceleration_mode,
    bi_engine_statistics.bi_engine_reasons
        AS acceleration_reasons,
    total_bytes_processed,
    total_slot_ms
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE
    creation_time >=
        TIMESTAMP_SUB(
            CURRENT_TIMESTAMP(),
            INTERVAL 1 DAY
        )
    AND job_type = 'QUERY';
```

Important acceleration modes include:

| Mode         | Meaning                                 |
| ------------ | --------------------------------------- |
| `FULL_QUERY` | Entire query accelerated                |
| `FULL_INPUT` | All input-processing stages accelerated |
| `PARTIAL_INPUT` | Only some input stages accelerated |
| `BI_ENGINE_DISABLED` | Acceleration attempted but disabled |

The table now uses acceleration_mode values. The separate bi_engine_mode field uses FULL, PARTIAL and DISABLED; do not mix those enum names in comparisons. Null/missing statistics are distinct from an explicit disabled reason. Partial acceleration can still be useful. [BI Engine monitoring enums](https://docs.cloud.google.com/bigquery/docs/bi-engine-monitor).

### 6.5 What happens when BI Engine runs out of memory?

Suppose the reservation is 64 GiB, but the workload attempts to access a substantially larger active working set.

BI Engine may evict less recently used data, reload required data, or use standard BigQuery execution for portions it cannot accelerate.

This can create inconsistent performance across queries.

For example:

[data-warehouse-diagram:bq-precompute-memory]

The independent memory illustration allocates sixty-four GiB as sales forty, dimensions sixteen and other eight. Another thirty-two GiB of requested working set creates pressure. These are not a conversion of the preceding logical GB dataset sizes into guaranteed physical memory requirements.

BI Engine may evict existing cached data or fall back to standard execution where necessary.

This is why sizing should account for both active data and concurrent query behavior.

### 6.6 Limitations of BI Engine

BI Engine does not accelerate every BigQuery operation.

Limitations include unsupported external-table workloads, row-level security restrictions, certain UDFs, search-index-accelerated queries, and restrictions on complex joins and window functions.

For example, eligible leaf-stage joins can involve a large fact table and up to four smaller dimension tables, subject to documented size and row-count restrictions.

BI Engine is generally less useful for:

| Workload                                  | Reason                                     |
| ----------------------------------------- | ------------------------------------------ |
| Large one-time ETL transformations        | Little opportunity to reuse cached data    |
| Full historical scans                     | Working set may exceed memory capacity     |
| Highly unpredictable analytical workloads | Frequent cache eviction                    |
| Complex multi-stage queries               | Limited acceleration coverage              |
| Massive batch joins                       | Distributed execution may remain necessary |

### 6.7 Combining BI Engine with materialized views

One of the most effective approaches for interactive analytics is to combine materialized views and BI Engine.

Suppose an enterprise has 10 TB of raw sales data.

Rather than configuring BI Engine around the entire raw dataset, create a materialized view containing 20 GB of aggregated sales data and prioritize it for BI Engine acceleration.

[data-warehouse-diagram:bq-precompute-mv-bi]

In the separate conceptual example, ten decimal TB of raw sales produces twenty GB of materialized aggregates. BI Engine can accelerate eligible work over that smaller active representation; actual memory and concurrency still need measurement.

The materialized view reduces computation and data volume. BI Engine accelerates eligible processing on the reduced working set.

This combination is particularly valuable for high-concurrency dashboards.

## 7. What are BigQuery search indexes?

BigQuery search indexes are managed data structures designed to accelerate selective lookups in large datasets.

Traditional BigQuery execution is optimized for distributed analytical scans.

However, sometimes the requirement is to retrieve a small number of records from billions of rows.

Examples include finding a particular transaction ID, customer email, IP address, application error, request identifier, or value buried in a JSON payload.

Search indexes are designed for these access patterns.

### 7.1 Why are search indexes required?

Consider an application logs table containing 50 TB of historical data.

```sql
SELECT
    event_timestamp,
    request_id,
    log_message
FROM analytics.application_logs
WHERE request_id = 'REQ-928127';
```

Without an appropriate optimization, BigQuery may need to scan the relevant columns across many storage blocks to find matching records.

With a search index, BigQuery can identify candidate storage files containing the relevant value and avoid reading substantial amounts of unrelated data.

### 7.2 How does a search index work internally?

Conceptually, search indexes use an inverted-index approach.

Instead of storing data only in the following direction:

| Record   | Terms            |
| -------- | ---------------- |
| Record 1 | payment, success |
| Record 2 | payment, timeout |
| Record 3 | login, failure   |
| Record 4 | payment, failure |

An inverted index maps searchable terms to locations containing those terms.

Conceptual inverted index: searching for “timeout” identifies a candidate location without scanning every location.

BigQuery still evaluates the necessary query predicates and returns matching records. The index helps narrow down the data access.

The diagram represents the logical indexing approach, not a guarantee of BigQuery's exact proprietary physical index format.

[data-warehouse-diagram:bq-precompute-inverted]

### 7.3 Creating a search index

### Index specific columns

```sql
CREATE SEARCH INDEX logs_search_idx
ON analytics.application_logs (
    request_id,
    log_message,
    payload
);
```

### Index all eligible columns

```sql
CREATE SEARCH INDEX logs_search_idx
ON analytics.application_logs (
    ALL COLUMNS
);
```

Treat the shown index definitions for each table as alternative designs and review existing indexes/limits before applying a change. The column-list and ALL COLUMNS definitions reuse a name; later analyzer/index examples are not a script to execute as additional layers on the same table. Broader indexing can increase storage and maintenance. [Search-index configuration](https://docs.cloud.google.com/bigquery/docs/search-index).

In production, indexing frequently searched columns is generally preferable when access patterns are known.

### 7.4 Searching indexed data

### A. Using the SEARCH function

```sql
SELECT
    event_timestamp,
    request_id,
    log_message
FROM analytics.application_logs
WHERE SEARCH(
    log_message,
    'timeout'
);
```

### B. Searching JSON data

```sql
SELECT
    event_timestamp,
    payload
FROM analytics.application_logs
WHERE SEARCH(
    payload,
    'payment_failed'
);
```

### C. Searching an exact transaction ID

```sql
SELECT
    transaction_id,
    customer_id,
    amount,
    transaction_date
FROM analytics.transactions
WHERE transaction_date >= DATE '2026-12-01'
  AND transaction_date < DATE '2026-12-08'
  AND transaction_id = 'TXN-928172';
```

BigQuery can use search indexes for eligible predicates beyond the `SEARCH()` function.

Depending on the analyzer, data type, and predicate, these can include:

| Operator or function | Example                                |
| -------------------- | -------------------------------------- |
| `=`                  | `request_id = 'REQ-101'`               |
| `IN`                 | `request_id IN ('REQ-101', 'REQ-102')` |
| `LIKE`               | `request_id LIKE 'REQ-10%'`            |
| `STARTS_WITH()`      | `STARTS_WITH(request_id, 'REQ')`       |
| `ENDS_WITH()`        | Eligible suffix matching               |
| `SEARCH()`           | Token-based lookup                     |

Index usage is selected by the optimizer and is not guaranteed for every predicate.

### 7.5 What are search index analyzers?

An analyzer determines how searchable data is transformed into index tokens.

### LOG_ANALYZER

The default analyzer is designed for token-based search, including machine-generated logs and common observability-related values.

```sql
CREATE SEARCH INDEX message_idx
ON analytics.application_logs(log_message)
OPTIONS (
    analyzer = 'LOG_ANALYZER'
);
```

### NO_OP_ANALYZER

Useful when values should be preserved for exact matching.

```sql
CREATE SEARCH INDEX transaction_idx
ON analytics.transactions(transaction_id)
OPTIONS (
    analyzer = 'NO_OP_ANALYZER'
);
```

Suitable use cases include transaction IDs, UUIDs, customer identifiers, and standardized reference codes.

### PATTERN_ANALYZER

Extracts tokens using configurable regular-expression patterns.

It can be useful for domain-specific text formats.

[data-warehouse-diagram:bq-precompute-analyzers]

### 7.6 Indexing numeric and timestamp data

Search indexes are not limited exclusively to string data.

BigQuery also supports explicitly configured additional data types.

```sql
CREATE SEARCH INDEX transaction_lookup_idx
ON analytics.transactions (
    transaction_id,
    customer_id,
    event_timestamp
)
OPTIONS (
    data_types = [
        'STRING',
        'INT64',
        'TIMESTAMP'
    ]
);
```

This is useful when lookup predicates involve supported numeric identifiers or timestamp values rather than only free-form text.

### 7.7 Search indexes vs. partitioning vs. clustering

These mechanisms solve different data-access problems.

**Partitioning**

**Clustering**

**Search index**

| Feature                  | Partitioning            | Clustering              | Search index            |
| ------------------------ | ----------------------- | ----------------------- | ----------------------- |
| Primary mechanism        | Partition pruning       | Storage-block pruning   | Indexed lookup          |
| Ideal filter             | Date or partition range | Repeated column filters | Highly selective values |
| Text search              | No                      | Limited usefulness      | Supported               |
| JSON search              | No                      | Limited usefulness      | Supported               |
| Additional index storage | No                      | No separate index       | Yes                     |
| Broad analytical scans   | Effective with pruning  | Sometimes effective     | Usually less beneficial |

These techniques can complement one another.

For example, a logs table can be partitioned by event date, clustered by service name, and indexed by request ID and log message.

```sql
SELECT
    event_timestamp,
    service_name,
    request_id,
    log_message
FROM analytics.application_logs
WHERE event_date = DATE '2026-12-01'
    AND service_name = 'payment-service'
    AND request_id = 'REQ-928127';
```

This allows BigQuery to consider multiple opportunities for reducing data access.

[data-warehouse-diagram:bq-precompute-access-paths]

### 7.8 Search index maintenance

BigQuery manages search index maintenance automatically as the underlying table changes.

However, indexes may not immediately have full data coverage after large ingestion operations.

Inspect index metadata:

```sql
SELECT
    table_name,
    index_name,
    index_status,
    coverage_percentage,
    last_refresh_time
FROM
    `project.analytics.INFORMATION_SCHEMA.SEARCH_INDEXES`;
```

| Field                 | Meaning                          |
| --------------------- | -------------------------------- |
| `index_status`        | Current index availability       |
| `coverage_percentage` | Percentage of table data indexed |
| `last_refresh_time`   | Most recent index refresh        |
| `index_name`          | Index identifier                 |

You can also inspect `search_statistics` in the job metadata to determine whether an index was used.

Possible usage modes include `FULLY_USED`, `PARTIALLY_USED`, and `UNUSED`.

[data-warehouse-diagram:bq-precompute-index-health]

### 7.9 Limitations of search indexes

Search indexes have several important production limitations.

| Limitation                            | Impact                                                          |
| ------------------------------------- | --------------------------------------------------------------- |
| Tables smaller than 10 GB             | Index is not populated                                          |
| Additional storage                    | Increases warehouse storage costs                               |
| Background maintenance                | Requires resources as data changes                              |
| Low-selectivity predicates            | Scan-based execution may be preferable                          |
| Fuzzy search and typo correction      | Not supported                                                   |
| Direct indexing of views              | Not supported                                                   |
| Direct indexing of materialized views | Not supported                                                   |
| BI Engine compatibility               | Search-index-optimized queries are not accelerated by BI Engine |
| Organization-level indexing limits    | Large deployments may require dedicated capacity                |

Search indexes should not be treated as a replacement for Elasticsearch, OpenSearch, or an OLTP database when those systems' broader capabilities are required.

### When should you avoid a search index?

Suppose 80% of application logs contain the word `success`.

```sql
SELECT *
FROM analytics.application_logs
WHERE SEARCH(log_message, 'success');
```

The index cannot eliminate much of the dataset because most records match the predicate.

In contrast, searching for a unique request ID may eliminate nearly all irrelevant data.

**Search indexes are most valuable when the query is highly selective.**

## 8. When would you use each optimization technique?

### 8.1 Comprehensive comparison

| Feature                          | Result cache               | Materialized view | BI Engine                     | Search index         |
| -------------------------------- | -------------------------- | ----------------- | ----------------------------- | -------------------- |
| Main purpose                     | Reuse exact output         | Reuse computation | Accelerate processing         | Locate specific data |
| Identical SQL needed             | Yes                        | No                | No                            | No                   |
| Precomputes aggregations         | Final result only          | Yes               | Not as a persistent aggregate | No                   |
| In-memory acceleration           | Not its defining mechanism | No                | Yes                           | No                   |
| Storage overhead                 | No direct charge           | Yes               | Reserved memory               | Yes                  |
| Automatic maintenance            | Yes                        | Yes               | Yes                           | Yes                  |
| Handles dynamic filters          | Poorly                     | Yes, when covered | Yes                           | Yes                  |
| Useful for point lookups         | Sometimes                  | Usually no        | Sometimes                     | Excellent            |
| Useful for repeated aggregations | Yes                        | Excellent         | Excellent                     | Limited              |
| Useful for complex batch ETL     | Limited                    | Depends on SQL    | Limited                       | Limited              |
| Additional configuration         | Minimal                    | Required          | Required                      | Required             |

### 8.2 Decision framework

Starting points depend on the workload and supported features:

| Workload | Starting point |
| --- | --- |
| Repeated identical queries | Eligible final-result cache |
| Frequent append-heavy aggregations | Incremental materialized views |
| Interactive dashboards with varying filters | Precompute reusable data, then evaluate BI Engine |
| Transaction/log lookups | Suitable search index with selective predicates |
| Complex SQL and window functions | Logical overlay, maintained aggregate or eligible non-incremental MV |
| Frequent CDC corrections/deletes | Explicit version-aware serving transformations |
| Ad hoc historical analytics | Pruning, appropriate native/open storage and measured execution |

[data-warehouse-diagram:bq-precompute-selector]

## 9. Real-world production architecture

Assume you are designing an enterprise financial analytics platform.

### Requirements

| Requirement                 | Scale                         |
| --------------------------- | ----------------------------- |
| Historical transaction data | 100 TB                        |
| New transaction ingestion   | 500 GB/day                    |
| Dashboard users             | 1,000                         |
| Peak concurrent users       | 200                           |
| Dashboard latency target    | Under 2 seconds               |
| Dashboard freshness target  | Under 15 minutes              |
| Transaction investigation   | Individual transaction lookup |
| Financial reconciliation    | Exact results                 |

Using a single optimization technique would not address all these requirements.

### 9.1 Proposed architecture

[data-warehouse-diagram:bq-precompute-architecture]

### 9.2 Base-table design

```sql
CREATE TABLE analytics.transactions (
    transaction_id STRING,
    customer_id STRING,
    transaction_date DATE,
    event_timestamp TIMESTAMP,
    region STRING,
    merchant_category STRING,
    amount NUMERIC,
    transaction_status STRING
)
PARTITION BY transaction_date
CLUSTER BY
    region,
    merchant_category,
    customer_id
OPTIONS (
    require_partition_filter = TRUE
);
```

The partitioning and clustering choices should be based on actual filter patterns.

For this example, assume regional and merchant-category filters are common.

### 9.3 Create a materialized view

Assume a separate approved native transaction_events table, partitioned by transaction_date, containing unique immutable event IDs plus transaction_date, region, merchant_category, amount and event_type. Capture deduplication and non-null monetary quality before publication. The view below sums PAYMENT_CAPTURED events: this is **gross captured payments**, not net revenue after refunds, chargebacks or ledger corrections. Those require an explicit signed-event/business reconciliation model. Its schema is separate from the current-state transactions table:

```sql
CREATE MATERIALIZED VIEW analytics.daily_revenue_mv
PARTITION BY transaction_date
CLUSTER BY region, merchant_category
OPTIONS (
    enable_refresh = TRUE,
    refresh_interval_minutes = 5
)
AS
SELECT
    transaction_date,
    region,
    merchant_category,
    SUM(amount) AS total_revenue,
    COUNT(*) AS transaction_count
FROM analytics.transaction_events
WHERE event_type = 'PAYMENT_CAPTURED'
GROUP BY
    transaction_date,
    region,
    merchant_category;
```

This allows frequent dashboards to avoid reaggregating all historical payment events.

For authoritative current-state balances that receive frequent updates and deletes, I would instead evaluate an explicitly maintained aggregate table using incremental transformations.

### 9.4 Configure BI Engine

```sql
ALTER BI_CAPACITY
    `project.region-us.default`
SET OPTIONS (
    size_gb = 64,
    preferred_tables = [
        'project.analytics.daily_revenue_mv',
        'project.analytics.transaction_events'
    ]
);
```

The 64 GiB reservation is an illustrative starting point. Benchmark with realistic concurrency before finalizing capacity.

### 9.5 Configure transaction search

```sql
CREATE SEARCH INDEX transaction_id_idx
ON analytics.transactions (
    transaction_id,
    customer_id
)
OPTIONS (
    analyzer = 'NO_OP_ANALYZER'
);
```

This provides a separate access path for transaction investigations.

Because the table requires a partition filter, lookup queries must still include an eligible date filter.

```sql
SELECT
    transaction_id,
    customer_id,
    amount,
    transaction_status
FROM analytics.transactions
WHERE transaction_date BETWEEN
    DATE '2026-12-01' AND DATE '2026-12-07'
    AND transaction_id = 'TXN-982781';
```

If users must search by transaction ID without knowing the transaction date, consider a dedicated lookup table or another appropriate serving system instead of forcing broad historical scans.

### 9.6 Expected performance improvement

The following numbers are hypothetical and intended to illustrate the relative benefits.

[data-warehouse-diagram:bq-precompute-latency]

The supplied hypothetical latencies are thirty seconds unoptimized, eight with partitioning/clustering, two with a materialized view, 0.8 with eligible MV/BI Engine acceleration and 0.3 for a final-result cache hit. These are not measured benchmarks. Keep cache-hit and executed-query cohorts separate; two seconds alone does not meet a strict under-two-second target.

Actual latency depends on query complexity, freshness, data volume, available resources, and concurrent workloads.

A result cache hit is potentially the fastest option, but materialized views and BI Engine are more useful when different users submit different analytical queries.

## 10. How do you evaluate the cost savings of materialized views?

Materialized views introduce additional costs:

- Storage of precomputed data.
- Automatic or manual refresh computation.
- Execution of queries against the materialization and any required base-table changes.

Therefore, a materialized view should be created when the savings from query execution exceed the maintenance overhead.

### Example

Suppose an analytical query processes 2 TB of data and runs 500 times per day.

Without a materialized view:

\**Two decimal TB/query × five hundred queries/day = one thousand TB/day.**

With a materialized view, each query processes 10 GB, and daily maintenance processes another 100 GB.

\**Ten GB/query × five hundred + one hundred GB maintenance = 5,100 GB/day.**

This is approximately 5.1 TB/day instead of 1,000 TB/day.

[data-warehouse-diagram:bq-precompute-economics]

In the decimal input-volume model, one thousand TB/day falls to 5.1 TB/day including the stated refresh work, a 99.49% reduction. Storage, actual billed-byte rules, cache hits and capacity pricing effects are excluded. Do not treat the ratio as measured monetary savings.

For on-demand pricing, reducing bytes processed can reduce query charges.

For capacity-based pricing, evaluate changes in slot consumption, autoscaling requirements, throughput, and latency instead of converting bytes processed directly into monetary savings.

## 11. Production monitoring and troubleshooting

A senior data engineer should evaluate these techniques using actual workload metrics rather than relying solely on estimated improvements.

| Metric                             | Purpose                           |
| ---------------------------------- | --------------------------------- |
| Cache hit ratio                    | Measure identical-query reuse     |
| Materialized view selection rate   | Verify smart tuning effectiveness |
| Materialized view refresh failures | Detect maintenance problems       |
| Materialized view refresh lag      | Identify overdue computation      |
| BI Engine memory utilization       | Detect memory pressure            |
| BI Engine acceleration mode        | Measure acceleration coverage     |
| Search index coverage              | Detect incomplete indexing        |
| Search index usage rate            | Validate indexed access patterns  |
| Bytes processed                    | Evaluate data-access efficiency   |
| Total slot milliseconds            | Evaluate computational efficiency |
| P95/P99 query latency              | Validate production SLAs          |

### Example: Calculate query cache hit ratio

```sql
SELECT
    DATE(creation_time) AS execution_date,

    COUNT(*) AS total_queries,
    COUNT(cache_hit) AS known_cache_jobs,
    COUNTIF(cache_hit IS NULL) AS unknown_cache_jobs,

    COUNTIF(cache_hit = TRUE)
        AS cached_queries,

    ROUND(
        100 * SAFE_DIVIDE(
            COUNTIF(cache_hit = TRUE),
            COUNT(cache_hit)
        ),
        2
    ) AS cache_hit_percentage

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >=
        TIMESTAMP_SUB(
            CURRENT_TIMESTAMP(),
            INTERVAL 7 DAY
        )
    AND job_type = 'QUERY'
    AND statement_type = 'SELECT'
    AND state = 'DONE'
    AND error_result IS NULL

GROUP BY execution_date
ORDER BY execution_date DESC;
```

### Example: Measure dashboard query latency

```sql
SELECT
    DATE(creation_time) AS execution_date,

    COUNT(*) AS query_count,
    COUNTIF(start_time IS NULL OR end_time IS NULL) AS unknown_execution_duration_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    ROUND(
        AVG(
            TIMESTAMP_DIFF(
                end_time,
                start_time,
                MILLISECOND
            )
        ),
        2
    ) AS avg_latency_ms,

    APPROX_QUANTILES(
        TIMESTAMP_DIFF(
            end_time,
            start_time,
            MILLISECOND
        ),
        100
    )[OFFSET(95)] AS p95_latency_ms,

    APPROX_QUANTILES(
        TIMESTAMP_DIFF(
            end_time,
            start_time,
            MILLISECOND
        ),
        100
    )[OFFSET(99)] AS p99_latency_ms,

    APPROX_QUANTILES(
        TIMESTAMP_DIFF(end_time, creation_time, MILLISECOND), 100
    )[OFFSET(95)] AS p95_submission_to_completion_ms,

    SUM(total_slot_ms) AS known_total_slot_ms

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >=
        TIMESTAMP_SUB(
            CURRENT_TIMESTAMP(),
            INTERVAL 7 DAY
        )
    AND job_type = 'QUERY'
    AND statement_type = 'SELECT'
    AND cache_hit = FALSE
    AND state = 'DONE'
    AND error_result IS NULL

GROUP BY execution_date
ORDER BY execution_date DESC;
```

The revised cache ratio uses known cache-state successful SELECT jobs as its denominator and exposes unknown states; it is not restricted to a separately proven cache-eligible subset. The latency query separates known uncached execution from submission-to-completion timing, exposing unknown duration/slot metrics. Filter by dashboard labels, identities or execution projects and monitor failures separately.

This example measures query execution duration rather than complete end-user response time. To include queueing delays, measure from `creation_time` to `end_time`, and separately monitor BI-tool rendering and network latency.

[data-warehouse-diagram:bq-precompute-monitoring]

## 12. Important interview follow-up questions

| Question                                                            | Answer                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Does BigQuery cache query results automatically?                    | Yes, for eligible queries.                                                            |
| How long does the result cache last?                                | Approximately 24 hours, on a best-effort basis.                                       |
| Are cached query results charged?                                   | No additional query compute charges apply to eligible cache hits.                     |
| Does changing whitespace affect caching?                            | Yes, it can prevent cache reuse.                                                      |
| Is a materialized view always stale until refreshed?                | No. Eligible incremental views can combine materialized data with base-table changes. |
| Does querying a materialized view trigger a refresh?                | No, query execution and background refresh are separate.                              |
| Can materialized views use joins?                                   | Yes, subject to incremental SQL and refresh restrictions.                             |
| Can materialized views support window functions?                    | Non-incremental views can support them; incremental views cannot.                     |
| What happens after a base-table DELETE?                             | Incremental reuse may be invalidated, requiring fallback or recomputation.            |
| Can BigQuery automatically select a materialized view?              | Yes, through smart tuning when eligibility and cost conditions are met.               |
| Does BI Engine require identical SQL queries?                       | No.                                                                                   |
| Does BI Engine replace normal BigQuery slots?                       | No. Non-accelerated processing can still use regular execution resources.             |
| Can materialized views and BI Engine work together?                 | Yes.                                                                                  |
| Can search indexes improve equality predicates?                     | Yes, for eligible indexed data and predicates.                                        |
| Are search indexes useful for full-table aggregations?              | Generally not.                                                                        |
| Can search indexes and BI Engine accelerate the same indexed query? | Search-index-optimized queries are not accelerated by BI Engine.                      |
| Can disabling result caching disable materialized views?            | No. They are separate optimization mechanisms.                                        |
| Are materialized views always cost-effective?                       | No. Query savings must exceed storage and maintenance costs.                          |

## 13. Senior data engineer interview answer

If asked this question in an interview, I would answer:

> BigQuery improves query performance through multiple optimization mechanisms operating at different layers of query execution.
>
> Query result caching stores the final results of eligible queries for approximately 24 hours. If the same query is executed against unchanged underlying data, BigQuery can return the cached result without repeating distributed computation.
>
> Materialized views physically maintain precomputed data. For append-heavy workloads, BigQuery can incrementally process new records and combine them with existing materialized aggregates. Through smart tuning, the optimizer can transparently rewrite eligible queries against base tables to use materialized views.
>
> However, incremental refresh has limitations involving updates, deletes, dimension-table changes, complex SQL, and the availability of historical change information. For complex or frequently updated workloads, I would consider explicitly maintained aggregate tables or non-incremental materialized views.
>
> BI Engine provides in-memory analytical acceleration by caching frequently accessed data and accelerating supported SQL operations. It is particularly effective for interactive dashboards where users execute different queries against a common working set.
>
> Search indexes optimize highly selective lookups, such as finding transaction identifiers, application logs, customer references, and values in JSON documents without unnecessarily scanning large datasets.
>
> In production, I would first optimize partitioning, clustering, and query patterns. I would then introduce materialized views for recurring aggregations, BI Engine for latency-sensitive analytical workloads, and search indexes for selective investigations. Finally, I would monitor query latency, bytes processed, slot consumption, refresh overhead, and optimization usage to ensure that these techniques deliver measurable performance and cost benefits.

## 14. Key takeaways

Remember the fundamental distinction between these optimization mechanisms:

| Technique                     | What does it avoid?                                      |
| ----------------------------- | -------------------------------------------------------- |
| **Query result caching**      | Executing the same query again                           |
| **Materialized views**        | Recomputing expensive transformations                    |
| **Automatic query rewriting** | Manually modifying SQL to use precomputed data           |
| **BI Engine**                 | Repeated storage access and slower supported computation |
| **Search indexes**            | Scanning irrelevant data                                 |
| **Partitioning**              | Reading unnecessary partitions                           |
| **Clustering**                | Reading unnecessary storage blocks                       |

The most effective BigQuery architecture typically combines several compatible optimization techniques rather than relying on a single one.

### Official Google Cloud documentation

- [BigQuery query result caching](https://docs.cloud.google.com/bigquery/docs/cached-results)
- [Introduction to materialized views](https://docs.cloud.google.com/bigquery/docs/materialized-views-intro)
- [Creating materialized views](https://docs.cloud.google.com/bigquery/docs/materialized-views-create)
- [Smart tuning and incremental updates](https://docs.cloud.google.com/bigquery/docs/materialized-views-use)
- [BigQuery BI Engine](https://docs.cloud.google.com/bigquery/docs/bi-engine-intro)
- [BI Engine capacity configuration](https://docs.cloud.google.com/bigquery/docs/bi-engine-reserve-capacity)
- [BigQuery search indexes](https://docs.cloud.google.com/bigquery/docs/search-index)

All performance figures and capacity examples above are illustrative design assumptions, not measured benchmarks from a live BigQuery environment.
