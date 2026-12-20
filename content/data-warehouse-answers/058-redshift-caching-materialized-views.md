# How does Redshift improve performance using caching and materialized views?

Amazon Redshift improves analytical query performance by avoiding unnecessary computation, reducing data movement, reusing previously calculated results, and accelerating data-intensive operations.

Instead of repeatedly scanning billions of records, performing expensive joins, and calculating aggregations, Redshift uses several complementary optimization mechanisms.

Examples are independent reference scenarios with illustrative schemas and workloads. Repeated CREATE statements offer alternative definitions, rather than a script to execute consecutively. Establish the intended database/schema, source grain, permissions and deployment capabilities before adapting them.

| Optimization mechanism                | What it optimizes                                                |
| ------------------------------------- | ---------------------------------------------------------------- |
| Result caching                        | Avoids executing previously completed queries again              |
| Materialized views                    | Avoids repeatedly calculating joins and aggregations             |
| Automatic query rewriting             | Transparently redirects queries to suitable materialized views   |
| Automated materialized views (AutoMV) | Automatically creates and maintains useful materialized views    |
| Local SSD caching                     | Reduces remote storage access                                    |
| Compiled code caching                 | Reduces query compilation overhead                               |
| AQUA technology                       | Accelerates eligible data-intensive operations closer to storage |

The fundamental difference is that **result caching avoids query execution, materialized views reduce query execution work, and AQUA technology accelerates eligible execution operations.**

[data-warehouse-diagram:rs-cache-overview]

## 1. How does result caching work in Redshift?

Result caching is a performance optimization in which Redshift stores the final results of eligible queries in memory on the leader node.

When a subsequent query matches a valid cached result, Redshift can return that result without executing the distributed query again.

### Internal architecture

[data-warehouse-diagram:rs-cache-cache-path]

### Example

Consider an e-commerce company with a `fact_sales` table containing 2 billion records.

```sql
SELECT
    region,
    SUM(sales_amount) AS total_sales
FROM fact_sales
WHERE sale_date >= '2026-01-01'
GROUP BY region;
```

**First execution: Cache miss**

Redshift performs the following operations:

1. Parses and validates the SQL statement.
2. Checks for a valid cached result.
3. Generates an execution plan.
4. Distributes execution across compute resources.
5. Scans relevant data blocks.
6. Performs filtering and aggregation.
7. Combines intermediate results.
8. Returns the final result and potentially caches it.

**Second execution: Cache hit**

If the same query is submitted again and the cached result remains valid, Redshift returns the previously calculated result.

It avoids the distributed table scan, joins, aggregation and associated data movement.

### Illustrative query execution times

[data-warehouse-diagram:rs-cache-cache-latency]

Hypothetical **45 seconds → 0.2 seconds**: **225×** speedup and **99.56%** latency reduction. These are chosen endpoints, not an AWS benchmark or a guaranteed P95.

### Advantages of result caching

- Extremely low latency for repeated queries.
- Reduced compute CPU utilization.
- Reduced disk and network I/O.
- Improved dashboard responsiveness.
- Increased capacity for concurrent workloads.
- Potentially lower compute consumption.

For a provisioned cluster, reduced compute consumption does not automatically reduce the hourly bill, but it can help avoid unnecessary scaling.

## 2. When can cached results be reused?

Result caching does not mean that every repeated query will be served from the cache. Redshift must establish that the cached result remains correct and that the requesting user is authorized to access it.

### Conditions for result cache reuse

[data-warehouse-diagram:rs-cache-reuse]

| Condition                        | Explanation                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------- |
| Matching query                   | The submitted query must syntactically match the cached query                |
| Unchanged underlying data        | Referenced tables or views must not have been modified                       |
| Valid permissions                | The requesting user must have appropriate access                             |
| Deterministic execution          | The query must not contain functions requiring evaluation on every execution |
| Compatible session configuration | Settings that influence the result must remain unchanged                     |
| Supported data source            | Queries referencing Spectrum external tables are excluded                    |
| Suitable result size             | Redshift may decline to cache large result sets                              |
| Caching enabled                  | Result caching must be enabled for the session                               |

Source: [AWS Redshift performance documentation](https://docs.aws.amazon.com/redshift/latest/dg/c_challenges_achieving_high_performance_queries.html).

### Scenario 1: Same query, unchanged data

```sql
SELECT SUM(sales_amount)
FROM fact_sales;
```

If multiple users execute this query without any intervening data changes, Redshift can reuse the cached result, provided all users have appropriate permissions.

The cache is not restricted to the user who originally executed the query.

### Scenario 2: Underlying table is modified

```sql
SELECT SUM(sales_amount)
FROM fact_sales;
```

Suppose the result is ₹10 crore.

A new transaction is committed:

```sql
INSERT INTO fact_sales
    (sale_id, region, sale_date, sales_amount)
VALUES
    (10001, 'North', '2026-12-12', 50000);
```

Executing the original query again requires an updated result.

Redshift cannot return the old cached value because the underlying data has changed.

This is known as **cache invalidation**.

[data-warehouse-diagram:rs-cache-invalidation]

Operations that can invalidate relevant cached results include:

- INSERT
- UPDATE
- DELETE
- MERGE
- COPY
- TRUNCATE
- Relevant schema changes

An important production consideration is that even a small modification to a referenced table can invalidate a cached result. Frequent CDC ingestion can therefore significantly reduce the effectiveness of result caching.

### Scenario 3: Different filter values

```sql
SELECT SUM(sales_amount)
FROM fact_sales
WHERE region = 'North';
```

```sql
SELECT SUM(sales_amount)
FROM fact_sales
WHERE region = 'South';
```

These queries produce different results. The cached result of the first query cannot satisfy the second query.

However, both queries might benefit from the same materialized view.

### Scenario 4: Non-deterministic functions

```sql
SELECT GETDATE();
```

```sql
SELECT RANDOM();
```

These expressions need to be evaluated during execution because their output can change even when the underlying tables remain unchanged.

### Scenario 5: Large result sets

```sql
SELECT *
FROM fact_sales;
```

Returning billions of rows would consume significant cache resources.

Redshift internally determines whether a result is worth caching based on available resources and cache characteristics. There is no reason to assume that every eligible query will be cached.

### How do you enable or disable result caching?

Result caching is enabled by default.

```sql
SET enable_result_cache_for_session TO ON;
```

Disable it for the current session:

```sql
SET enable_result_cache_for_session TO OFF;
```

Check the current setting:

```sql
SHOW enable_result_cache_for_session;
```

### How do you identify whether a query used the result cache?

For modern Redshift environments, use `SYS_QUERY_HISTORY`.

```sql
SELECT
    query_id,
    result_cache_hit,
    result_cache_query_id,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    query_text
FROM sys_query_history
WHERE start_time >= DATEADD(hour, -1, GETDATE())
ORDER BY start_time DESC;
```

Illustrative output:

| Query ID | Cache hit | Source query ID | Elapsed time |
| -------- | --------- | --------------- | ------------ |
| 1003     | Yes       | 1001            | 0.15 sec     |
| 1002     | Yes       | 1001            | 0.20 sec     |
| 1001     | No        | —               | 45 sec       |

For traditional provisioned-cluster monitoring, you can also use:

```sql
SELECT
    userid,
    query,
    elapsed / 1000000.0 AS elapsed_seconds,
    source_query
FROM svl_qlog
ORDER BY query DESC
LIMIT 20;
```

A non-NULL source_query identifies the legacy source query for the reused result. SYS user query IDs and legacy query IDs are different identity families; the displayed 1001–1003 SYS rows are illustrative, not IDs to join directly to SVL_QLOG. System-view visibility may be limited to the current user. [Cache diagnostics and legacy fields](https://docs.aws.amazon.com/redshift/latest/dg/r_SVL_QLOG.html).

### How do you calculate the cache hit ratio?

[data-warehouse-diagram:rs-cache-cache-metrics]

```sql
SELECT
    COUNT(*) AS total_queries,
    SUM(
        CASE WHEN result_cache_hit = TRUE
             THEN 1 ELSE 0
        END
    ) AS cached_queries,
    ROUND(
        100.0 * SUM(
            CASE WHEN result_cache_hit = TRUE
                 THEN 1 ELSE 0
            END
        ) / NULLIF(COUNT(*), 0),
        2
    ) AS cache_hit_percentage
FROM sys_query_history
WHERE start_time >= DATEADD(day, -1, GETDATE())
  AND UPPER(TRIM(query_type)) = 'SELECT'
  AND LOWER(TRIM(status)) = 'success';
```

### Production considerations

When measuring actual execution or physical-design changes, disable result reuse for that test. When measuring a production workload that intentionally benefits from caching, test and report cache behavior separately. The revised ratio example measures successful SELECT rows visible in the chosen time window; it is not all-request success rate, a byte hit ratio or guaranteed compute/cost savings.

```sql
SET enable_result_cache_for_session TO OFF;
```

Otherwise, you might incorrectly conclude that changing a distribution key, sort key, or join strategy improved query performance when Redshift actually returned a cached result.

Disabling result caching does not disable local SSD caching, compiled code reuse, or materialized view rewriting. Those mechanisms must also be considered when designing a benchmark.

## 3. What is a materialized view?

A materialized view is a database object that physically stores the precomputed output of a SQL query.

Unlike a regular view, which primarily stores a query definition, a materialized view persists the calculated records.

### Regular view vs materialized view

[data-warehouse-diagram:rs-cache-views]

### Comparison

| Feature                         | Regular view                     | Materialized view       |
| ------------------------------- | -------------------------------- | ----------------------- |
| Stores SQL definition           | Yes                              | Yes                     |
| Stores calculated data          | No                               | Yes                     |
| Additional data storage         | No                               | Yes                     |
| Recalculates query logic        | Normally at query time           | At creation and refresh |
| Refresh required                | No                               | Yes                     |
| Data freshness                  | Current transaction-visible data | As of last refresh      |
| Complex aggregation performance | Potentially expensive            | Generally faster        |
| Distribution and sort keys      | Not independently defined        | Can be defined          |

### Practical example: Retail sales analytics

Assume the following workload:

| Parameter                 | Value     |
| ------------------------- | --------- |
| Fact table records        | 2 billion |
| Historical data           | 5 years   |
| Regions                   | 20        |
| Dashboard users           | 500       |
| Dashboard queries per day | 10,000    |

The dashboard repeatedly executes:

```sql
SELECT
    sale_date,
    region,
    COUNT(*) AS total_orders,
    SUM(sales_amount) AS total_sales
FROM fact_sales
GROUP BY
    sale_date,
    region;
```

Executing this aggregation thousands of times wastes compute resources.

### Step 1: Create a materialized view

```sql
CREATE MATERIALIZED VIEW mv_daily_region_sales
DISTSTYLE EVEN
SORTKEY (sale_date)
AUTO REFRESH YES
AS
SELECT
    sale_date,
    region,
    COUNT(*) AS total_orders,
    SUM(sales_amount) AS total_sales
FROM fact_sales
GROUP BY
    sale_date,
    region;
```

Assume one source row per counted sale/order, a DATE-valued sale_date within exactly 1,825 distinct dates, and at most twenty region values including any NULL group. COUNT(*) counts rows, not distinct business orders when the fact is at line-item grain. With those assumptions, the group-count upper bound is:

**1,825 dates × twenty region values = 36,500 groups.**

Compared with 2 billion source records, this is an enormous reduction in row volume.

[data-warehouse-diagram:rs-cache-grain]

**Two billion / 36,500 ≈ 54,795× fewer rows.** This is an upper-bound row-count illustration, not a measured speedup, compression ratio or exact five-calendar-year bound. Leap days, NULLs, wider date coverage or additional region values change it.

### Step 2: Query the materialized view

```sql
SELECT
    region,
    SUM(total_sales) AS revenue
FROM mv_daily_region_sales
WHERE sale_date >= '2026-01-01'
GROUP BY region;
```

Instead of aggregating individual sales transactions, Redshift aggregates the already calculated daily totals.

### Step 3: Refresh the materialized view

```sql
REFRESH MATERIALIZED VIEW mv_daily_region_sales;
```

After a successful refresh, the materialized data reflects the changes included in that refresh.

### Why did we use DISTSTYLE EVEN?

There are only 20 regions.

Using `region` as a distribution key could concentrate records on a relatively small number of slices in a larger cluster.

EVEN distribution avoids that specific problem. A sort key on `sale_date` helps date-range filtering. However, for such a small materialized view, physical design is usually less important than for the original fact table.

### Can a materialized view contain joins?

[data-warehouse-diagram:rs-cache-join]

Yes. For example:

```sql
CREATE MATERIALIZED VIEW mv_customer_revenue
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (customer_id)
AUTO REFRESH YES
AS
SELECT
    c.customer_id,
    c.customer_segment,
    SUM(o.order_amount) AS total_revenue,
    COUNT(*) AS total_orders
FROM fact_orders o
JOIN dim_customer c
    ON o.customer_id = c.customer_id
GROUP BY
    c.customer_id,
    c.customer_segment;
```

This materialized view precomputes both the join and aggregation. Validate one matching dim_customer row per customer_id (or the intended temporal/SCD join); multiple dimension versions otherwise multiply order counts and revenue. Keep currency, status and reversal semantics consistent.

It can accelerate customer segmentation, revenue analysis, and customer-level reporting.

### What are the disadvantages?

Materialized views introduce additional responsibilities:

- Storage consumption.
- Refresh computation.
- Potentially stale data.
- Dependencies on source tables.
- Additional maintenance during schema changes.
- Potential competition with ETL and analytical workloads.
- Security and access-control considerations.

Materialized views are particularly valuable for **expensive, frequently repeated computations**, rather than every SQL query in the warehouse.

## 4. What is the difference between incremental and full refresh?

Redshift supports two primary methods of refreshing materialized views:

1. Incremental refresh.
2. Full refresh.

Redshift determines the appropriate refresh method based on the materialized view definition, source characteristics, and operations performed on its underlying tables.

### A. Full refresh

During a full refresh, Redshift reevaluates the entire materialized view definition using the underlying relations and recomputes the materialized result.

Consider:

```sql
CREATE MATERIALIZED VIEW mv_region_sales
AS
SELECT
    region,
    SUM(sales_amount) AS total_sales
FROM fact_sales
GROUP BY region;
```

Assume:

- Existing records: 1 billion.
- Newly inserted records: 1 million.
- Total records: 1.001 billion.

With a full refresh, Redshift reevaluates the query against the entire relevant dataset, even though only a small percentage of the data changed.

### B. Incremental refresh

During an incremental refresh, Redshift identifies changes to the underlying data since the previous refresh and updates the affected materialized results.

For supported definitions, Redshift can account for inserts, updates and deletes without recalculating the entire view.

### Full refresh vs incremental refresh

[data-warehouse-diagram:rs-cache-full-incremental]

### Example of incremental aggregation

Original materialized view:

| Region | Total sales |
| ------ | ----------- |
| North  | ₹10,00,000  |
| South  | ₹8,00,000   |
| East   | ₹6,00,000   |
| West   | ₹7,00,000   |

The following changes occur:

| Operation | Region | Previous amount | New amount |
| --------- | ------ | --------------- | ---------- |
| INSERT    | North  | —               | ₹50,000    |
| UPDATE    | South  | ₹20,000         | ₹25,000    |
| DELETE    | East   | ₹10,000         | —          |

Conceptually, incremental refresh applies these changes:

- North: add ₹50,000.
- South: subtract ₹20,000 and add ₹25,000.
- East: subtract ₹10,000.
- West: unchanged.

Updated materialized view:

| Region | Total sales |
| ------ | ----------- |
| North  | ₹10,50,000  |
| South  | ₹8,05,000   |
| East   | ₹5,90,000   |
| West   | ₹7,00,000   |

This is a conceptual explanation of incremental view maintenance. Redshift manages the actual change tracking and refresh execution internally; developers do not need to write these delta calculations themselves.

[data-warehouse-diagram:rs-cache-deltas]

### Full refresh vs incremental refresh comparison

| Feature                 | Full refresh            | Incremental refresh       |
| ----------------------- | ----------------------- | ------------------------- |
| Processing scope        | Entire relevant dataset | Changes and affected data |
| Compute requirement     | Generally high          | Generally lower           |
| Refresh duration        | Usually longer          | Usually shorter           |
| Large table suitability | Expensive               | Preferable when supported |
| Complex SQL support     | Broader                 | More restrictive          |
| Frequent CDC ingestion  | Potentially inefficient | Generally suitable        |
| Storage I/O             | Potentially high        | Usually reduced           |
| Implementation          | Engine managed          | Engine managed            |

### Illustrative refresh workload

[data-warehouse-diagram:rs-cache-refresh-volume]

For one billion existing rows and **0.1% new rows**, the insert count is **one million**, full logical input **1.001 billion**, and full-input/new-row ratio **1,001×**. This compares row volumes, not actual incremental I/O, refresh time or cost.

### Which SQL operations support incremental refresh?

For conventional Redshift-managed materialized views:

| SQL operation                    | Incremental refresh support      |
| -------------------------------- | -------------------------------- |
| SELECT and WHERE                 | Yes                              |
| GROUP BY                         | Yes                              |
| INNER JOIN                       | Yes                              |
| SUM                              | Yes                              |
| COUNT                            | Yes                              |
| AVG                              | Yes                              |
| MIN and MAX                      | Yes                              |
| LEFT, RIGHT and FULL OUTER JOIN  | No                               |
| COUNT(DISTINCT ...)              | No                               |
| Window functions                 | No                               |
| Subqueries                       | Generally unsupported            |
| UNION, INTERSECT, EXCEPT         | No                               |
| UNION ALL                        | Supported only in eligible cases |
| MEDIAN                           | No                               |
| LISTAGG                          | No                               |
| Mutable functions such as RANDOM | No                               |

Eligibility depends on the complete definition, source and release. HAVING can be supported for incremental refresh even though it excludes automatic rewriting; the two eligibility tests differ. External-source and Iceberg-backed materialized views have separate restrictions. Check the actual state and refresh outcome. [Refresh constructs and limitations](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-refresh.html).

### Example: Incremental refresh eligible

```sql
CREATE MATERIALIZED VIEW mv_product_sales
AS
SELECT
    product_id,
    SUM(sales_amount) AS total_sales,
    COUNT(*) AS total_transactions
FROM fact_sales
GROUP BY product_id;
```

### Example: Full refresh required

```sql
CREATE MATERIALIZED VIEW mv_unique_customers
AS
SELECT
    region,
    COUNT(DISTINCT customer_id) AS unique_customers
FROM fact_sales
GROUP BY region;
```

The distinct aggregation prevents conventional incremental refresh.

### Can an incremental materialized view require a full refresh?

Yes. An incrementally maintainable definition does not guarantee that every refresh will be incremental.

Certain operations may force recomputation, including:

- VACUUM FORCE on a base table, or reclamation of required rows under low-disk-space conditions.
- Classic cluster resize.
- Changing the distribution key.
- Changing the sort key.
- Truncating a base table.
- Certain automatic maintenance operations.
- Extended periods without refreshing a stale materialized view.

These operations can affect incremental maintenance. Ordinary VACUUM DELETE does not universally force full recomputation: P206 changes preserve needed rows until system thresholds, while FORCE deliberately reclaims them. Verify the actual release and next refresh status. [Maintenance behavior changes](https://docs.aws.amazon.com/redshift/latest/mgmt/behavior-changes.html).

### Can you explicitly choose incremental or full refresh?

The standard refresh command is:

```sql
REFRESH MATERIALIZED VIEW mv_product_sales;
```

Redshift decides whether incremental maintenance or full recomputation is necessary.

Unlike some database engines, the standard Redshift refresh syntax does not expose separate `FAST` and `COMPLETE` refresh modes.

## 5. How do you manage materialized view refreshes in production?

There are three common refresh strategies.

[data-warehouse-diagram:rs-cache-refresh-strategy]

### Strategy 1: Manual refresh

```sql
REFRESH MATERIALIZED VIEW mv_daily_region_sales;
```

Use this when:

- Data is loaded at predictable intervals.
- Materialized views must be refreshed after successful ETL.
- Multiple datasets need coordinated publication.
- Financial reports require controlled data freshness.

### Strategy 2: Automatic refresh

```sql
CREATE MATERIALIZED VIEW mv_region_sales
AUTO REFRESH YES
AS
SELECT
    region,
    SUM(sales_amount) AS total_sales
FROM fact_sales
GROUP BY region;
```

Enable automatic refresh on an existing materialized view:

```sql
ALTER MATERIALIZED VIEW mv_region_sales
AUTO REFRESH YES;
```

Disable it:

```sql
ALTER MATERIALIZED VIEW mv_region_sales
AUTO REFRESH NO;
```

### Important 2026 Redshift update

[data-warehouse-diagram:rs-cache-interval]

AWS introduced changes to materialized view auto-refresh behavior beginning February 27, 2026.

Auto-refresh executes as user queries at normal user-query priority on provisioned CURRENT-track P198 and newer clusters. AWS says this priority change is disabled on Serverless. Do not assume identical scheduling across deployment types.

Current Redshift documentation also describes configurable refresh intervals, introduced with patch release 206.

For example, on supported releases:

```sql
ALTER MATERIALIZED VIEW mv_region_sales
AUTO REFRESH YES INTERVAL 120;
```

This configures a 120-second initiation interval on a release supporting the syntax. Omitted INTERVAL uses the cluster-wide default, initially 300 seconds but administratively changeable. Inspect the effective configuration rather than assuming it is always five minutes. [ALTER syntax and limits](https://docs.aws.amazon.com/redshift/latest/dg/r_ALTER_MATERIALIZED_VIEW.html).

| Setting                       | Value          |
| ----------------------------- | -------------- |
| Minimum configurable interval | 60 seconds     |
| Default interval              | 300 seconds    |
| Maximum configurable interval | 86,400 seconds |

A refresh is skipped when the materialized view is already current. However, an interval is not a guaranteed end-to-end freshness SLA, because refresh execution can take additional time.

Check the deployed release, track and provisioned/Serverless behavior. P206 interval controls apply to supported user-defined auto-refreshable MVs except streaming MVs; MV information views expose autorefresh_interval and has_default_autorefresh_interval. [Release-specific refresh changes](https://docs.aws.amazon.com/redshift/latest/mgmt/behavior-changes.html).

### Strategy 3: Scheduled refresh using Airflow

For a production data platform with strict SLAs, I would often orchestrate refreshes after successful ingestion and data validation.

An example schedule:

| Time  | Operation                   |
| ----- | --------------------------- |
| 08:00 | Ingest source changes       |
| 08:03 | COPY into staging           |
| 08:05 | MERGE into fact tables      |
| 08:07 | Validate data quality       |
| 08:08 | Refresh materialized views  |
| 08:10 | Publish refreshed dashboard |

This provides more predictable control over publication than relying exclusively on automatic refresh.

### Example Airflow DAG

[data-warehouse-diagram:rs-cache-orchestration]

```python
from datetime import datetime, timedelta

from airflow import DAG
from airflow.providers.common.sql.operators.sql import SQLExecuteQueryOperator

with DAG(
    dag_id="refresh_sales_materialized_views",
    start_date=datetime(2026, 1, 1),
    schedule="*/15 * * * *",
    catchup=False,
    max_active_runs=1,
    default_args={
        "retries": 3,
        "retry_delay": timedelta(minutes=2),
    },
) as dag:
    refresh_sales = SQLExecuteQueryOperator(
        task_id="refresh_daily_sales",
        conn_id="redshift_default",
        sql="REFRESH MATERIALIZED VIEW analytics.mv_daily_region_sales;",
        autocommit=True,
    )
    refresh_customer = SQLExecuteQueryOperator(
        task_id="refresh_customer_revenue",
        conn_id="redshift_default",
        sql="REFRESH MATERIALIZED VIEW analytics.mv_customer_revenue;",
        autocommit=True,
    )

    refresh_sales >> refresh_customer
```

The pasted DAG was truncated; the example below is completed with closed task definitions and an explicit dependency. It assumes Airflow 2 with a compatible common SQL provider, a Redshift connection and both views in analytics. The fifteen-minute cron is a refresh-only illustration, independent of the 08:00–08:10 publication timeline. In production, connect these tasks to successful committed ingestion and validation, then gate dashboard publication on refresh success and freshness checks. Retries can include newly committed data; use a controlled source/publication version when repeatability matters. max_active_runs=1 serializes this DAG, not other jobs, source writers or automatic refreshes.

### How do you refresh dependent materialized views?

Consider this hierarchy:

[data-warehouse-diagram:rs-cache-nested]

You could refresh them individually in dependency order:

```sql
REFRESH MATERIALIZED VIEW mv_daily_sales;

REFRESH MATERIALIZED VIEW mv_monthly_sales;

REFRESH MATERIALIZED VIEW mv_annual_sales;
```

Alternatively, for supported nested materialized views:

```sql
REFRESH MATERIALIZED VIEW mv_annual_sales CASCADE;
```

Redshift refreshes the required nested hierarchy in dependency order within a single transaction.

CASCADE supports particular local/shared-table and local/streaming-MV hierarchies, not shared MVs or arbitrary external-source chains. Verify ownership and dependency permissions. The daily → monthly → annual chain is independent of the later daily-SUM/count example. Separate refresh commands are separate transactions and can observe intervening source changes. [Nested refresh semantics](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-refresh.html).

### How do you monitor materialized view freshness?

[data-warehouse-diagram:rs-cache-freshness]

```sql
SELECT
    database_name,
    schema_name,
    name,
    is_stale,
    state,
    autorefresh,
    autorewrite
FROM svv_mv_info
ORDER BY schema_name, name;
```

Important columns:

| Column      | Meaning                                       |
| ----------- | --------------------------------------------- |
| is_stale    | Whether the materialized data is outdated     |
| state       | Refresh eligibility or validity state         |
| autorefresh | Whether automatic refresh is enabled          |
| autorewrite | Whether automatic query rewriting is eligible |

Typical state values:

| State | Meaning                        |
| ----- | ------------------------------ |
| 0     | Requires full recomputation    |
| 1     | Incrementally maintainable     |
| 101   | Underlying column dropped      |
| 102   | Underlying column type changed |
| 103   | Underlying table renamed       |
| 104   | Underlying column renamed      |
| 105   | Underlying schema renamed      |

Some schema changes make a materialized view unrefreshable. is_stale uses t/f/u (stale/current/unknown), and restart or plain external sources can limit this signal. state=1 describes maintainability, not proof that the latest refresh was incremental or successful. autorewrite describes eligibility, not proof of use by a specific query. [MV information fields](https://docs.aws.amazon.com/redshift/latest/dg/r_SVV_MV_INFO.html).

### How do you monitor refresh duration and failures?

```sql
SELECT
    database_name,
    schema_name,
    mv_name,
    refresh_type,
    status,
    start_time,
    end_time,
    duration / 1000000.0 AS duration_seconds
FROM sys_mv_refresh_history
ORDER BY start_time DESC
LIMIT 50;
```

refresh_type distinguishes manual/automatic initiation; inspect status for incremental versus recompute, failure or already-current outcomes. Duration is microseconds. Preserve database/schema/MV identity and authorized history coverage; last refresh time alone is not source-event freshness. [Refresh history fields](https://docs.aws.amazon.com/redshift/latest/dg/SYS_MV_REFRESH_HISTORY.html).

In production, monitor:

- Refresh success rate.
- Time since last successful refresh.
- Number of stale materialized views.
- Refresh duration percentiles.
- Incremental versus full refresh frequency.
- Compute consumption.
- WLM queue wait time.
- Dashboard data freshness.

## 6. How does automatic query rewriting work?

One of the most powerful features of Redshift is that applications do not necessarily need to reference materialized views explicitly.

The Redshift optimizer can identify a suitable materialized view and transparently rewrite the original query to use its precomputed results.

This is called **Automatic Query Rewriting (AQMV)**.

### Example

Assume the following materialized view exists:

```sql
CREATE MATERIALIZED VIEW mv_daily_region_sales
AUTO REFRESH YES
AS
SELECT
    sale_date,
    region,
    SUM(sales_amount) AS total_sales,
    COUNT(*) AS total_orders
FROM fact_sales
GROUP BY sale_date, region;
```

An analyst submits the following query:

```sql
SELECT
    region,
    SUM(sales_amount) AS revenue
FROM fact_sales
WHERE sale_date >= '2026-01-01'
GROUP BY region;
```

Notice that the analyst is querying `fact_sales`, not the materialized view.

Redshift may internally rewrite the query into an equivalent execution plan conceptually represented by:

```sql
SELECT
    region,
    SUM(total_sales) AS revenue
FROM mv_daily_region_sales
WHERE sale_date >= '2026-01-01'
GROUP BY region;
```

The original SQL statement submitted by the application remains unchanged.

### Internal execution flow

[data-warehouse-diagram:rs-cache-rewrite]

### How does the optimizer determine whether a materialized view can be used?

Conceptually, the optimizer evaluates several properties.

| Evaluation                | Purpose                                                      |
| ------------------------- | ------------------------------------------------------------ |
| Semantic equivalence      | Ensures the materialized view can produce the correct result |
| Column availability       | Ensures all required columns are available or derivable      |
| Aggregation compatibility | Determines whether existing aggregates can be rolled up      |
| Predicate compatibility   | Ensures the requested filters can be satisfied               |
| Freshness                 | Ensures the materialized result is up to date                |
| Permissions               | Ensures the rewritten execution path is authorized           |
| Execution cost            | Determines whether rewriting is beneficial                   |

### Can one materialized view accelerate multiple different queries?

Yes. This is a major advantage over result caching.

Given the daily regional sales materialized view, the following queries could potentially benefit from it.

**Query 1: Total sales by region**

```sql
SELECT
    region,
    SUM(sales_amount)
FROM fact_sales
GROUP BY region;
```

**Query 2: Total sales by date**

```sql
SELECT
    sale_date,
    SUM(sales_amount)
FROM fact_sales
GROUP BY sale_date;
```

**Query 3: Total sales for North region**

```sql
SELECT SUM(sales_amount)
FROM fact_sales
WHERE region = 'North';
```

**Query 4: Total number of transactions**

```sql
SELECT COUNT(*)
FROM fact_sales;
```

The fourth query can logically be answered by summing the stored transaction counts.

Whether Redshift actually performs each rewrite depends on its supported rewrite patterns and optimizer decisions.

### What happens when the required column is missing?

Suppose the materialized view contains:

```text
sale_date
region
total_sales
total_orders
```

An analyst executes:

```sql
SELECT
    product_id,
    SUM(sales_amount)
FROM fact_sales
GROUP BY product_id;
```

The materialized view cannot satisfy this query because individual product information was lost during aggregation.

The optimizer must use another suitable materialized view or access the base table.

### What happens when the materialized view is stale?

This is an important interview question.

**Redshift only considers fresh materialized views for automatic query rewriting.**

However, directly querying a materialized view can return stale data. The revenue comparison below assumes separate comparable statements after the base-table change is committed and before refresh; transaction snapshots can alter visibility. [Rewrite freshness and permissions](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-auto-rewrite.html).

| Scenario                                  | Behavior                                   |
| ----------------------------------------- | ------------------------------------------ |
| Query explicitly references a fresh MV    | Reads the materialized view                |
| Query explicitly references a stale MV    | Reads the previously materialized data     |
| Base-table query with a suitable fresh MV | May use automatic rewriting                |
| Base-table query with only a stale MV     | Falls back to another valid execution path |

For example, assume:

- Base table revenue: ₹1.10 crore.
- Last refreshed materialized view revenue: ₹1 crore.

```sql
SELECT SUM(total_sales)
FROM mv_daily_region_sales;
```

Result:

```text
₹1 crore
```

Whereas:

```sql
SELECT SUM(sales_amount)
FROM fact_sales;
```

Result:

```text
₹1.10 crore
```

Automatic query rewriting does not sacrifice result correctness to improve performance.

[data-warehouse-diagram:rs-cache-stale]

### How do you verify automatic query rewriting?

Use `EXPLAIN`:

```sql
EXPLAIN
SELECT
    region,
    SUM(sales_amount)
FROM fact_sales
GROUP BY region;
```

Without rewriting, an illustrative execution plan might look like:

```text
XN HashAggregate
  -> XN Seq Scan on fact_sales
```

With rewriting:

```text
XN HashAggregate
  -> XN Seq Scan on
     mv_tbl__mv_daily_region_sales__0
```

The materialized view's internal relation appearing in the plan indicates that Redshift selected the materialized view.

You can also inspect rewrite decisions through:

```sql
SELECT
    query_id,
    database_name,
    schema_name,
    mv_name,
    decision,
    detail
FROM sys_mv_aqmv_history
WHERE query_id = 1001;
```

This view reports decisions for user-created MVs; stale candidates or rewrite timeouts may leave no row. The revised example filters illustrative SYS user query ID 1001 and retains MV identity and decision/detail. Substitute the actual query ID; absence is not proof that no useful MV exists. [Rewrite decision diagnostics](https://docs.aws.amazon.com/redshift/latest/dg/SYS_MV_AQMV_HISTORY.html).

### How do you disable automatic query rewriting?

```sql
SET mv_enable_aqmv_for_session TO FALSE;
```

Enable it again:

```sql
SET mv_enable_aqmv_for_session TO TRUE;
```

This setting is particularly useful when benchmarking materialized view improvements.

### Limitations of automatic query rewriting

Materialized view definitions containing certain constructs are not eligible for automatic query rewriting.

Common examples include:

- Outer joins.
- Subqueries.
- Window functions.
- DISTINCT aggregations.
- Set operations.
- HAVING clauses.
- Nested materialized views.
- Shared table sources and external tables other than eligible Apache Iceberg sources.

Incremental refresh eligibility and automatic query rewriting eligibility are different concepts. A materialized view may support incremental refresh but not automatic rewriting.

Also, carefully review permissions when granting access to materialized views. AWS documents cases where authorization to access a materialized view allows a base-table query to succeed through rewriting, even when direct base-table access is restricted.

## 7. What are automated materialized views (AutoMV)?

Traditional materialized views require data engineers to identify expensive workloads and manually create optimization objects.

Redshift's Automated Materialized Views feature automates part of this process.

Redshift analyzes workload patterns and identifies expensive, frequently repeated computations that could benefit from materialization.

### How AutoMV works

[data-warehouse-diagram:rs-cache-automv]

### Example

Suppose Redshift observes the following workload over several days:

| Query pattern               | Executions/day | Average runtime |
| --------------------------- | -------------- | --------------- |
| Daily sales by region       | 5,000          | 25 seconds      |
| Monthly sales by region     | 3,000          | 40 seconds      |
| Product revenue aggregation | 2,000          | 35 seconds      |
| Customer transaction lookup | 500            | 0.5 seconds     |

Redshift might identify the recurring sales aggregations as candidates for automated materialization.

The inexpensive customer lookup might not justify additional storage and refresh overhead.

AutoMV is cost-benefit driven. Redshift can also remove automatically created views when they no longer provide sufficient workload benefit.

AutoMV uses spare background resources and prioritizes user work; AWS documents a separate lifecycle from explicit user-created MV refresh scheduling. Eligible queries do not guarantee AutoMV creation. AWS lists limits of 200 AutoMVs per database, no new creation at 80% storage capacity, potential removal at 90%, and excludes external/shared/federated sources. Creation/refresh compute has no extra charge under the documented automatic optimization capability; stored AutoMVs incur regular storage charges. [AutoMV behavior and billing](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-auto-mv.html).

### How do you identify AutoMV usage?

```sql
EXPLAIN
SELECT
    region,
    SUM(sales_amount)
FROM fact_sales
GROUP BY region;
```

Look for relation names containing:

```text
_auto_mv_
```

The presence of such an internal relation indicates AutoMV usage in the execution plan.

### Manual MV vs AutoMV

| Feature                                | User-created MV                       | AutoMV                |
| -------------------------------------- | ------------------------------------- | --------------------- |
| Creation                               | Explicit SQL                          | Redshift managed      |
| Definition                             | Developer controlled                  | Workload driven       |
| Refresh strategy                       | Configurable within supported options | System managed        |
| Removal                                | Developer controlled                  | System managed        |
| Predictability                         | Higher                                | Workload dependent    |
| Maintenance effort                     | Higher                                | Lower                 |
| Suitable for critical business KPIs    | Yes                                   | Less explicit control |
| Suitable for changing ad hoc workloads | Requires ongoing tuning               | Yes                   |

For business-critical dashboards, I would still create explicit materialized views with controlled refresh schedules. AutoMV is useful as a complementary optimization rather than a replacement for deliberate warehouse design.

## 8. What is AQUA in Amazon Redshift?

AQUA stands for **Advanced Query Accelerator**.

AWS introduced AQUA on April 14, 2021, as a distributed, hardware-accelerated caching and processing technology for Redshift RA3 architecture.

Its primary objective was to move eligible computation closer to the data, reducing network traffic and offloading work from compute-node CPUs.

Unlike result caching, AQUA accelerates operations that still need to be executed.

### Why was AQUA introduced?

Traditional distributed warehouses face several bottlenecks when processing extremely large datasets:

- Storage I/O.
- Network bandwidth.
- CPU utilization.
- Data decompression overhead.
- Large-scale filtering.
- Aggregation of billions of records.

Separating compute and storage solves scalability problems, but it can also introduce additional data transfer requirements.

For example, consider a query that reads 1 TB of records and ultimately returns a few megabytes of aggregated results.

Moving the entire relevant dataset to compute nodes before filtering can consume considerable network bandwidth.

AQUA's design addresses this problem through near-data processing.

### Traditional architecture vs AQUA architecture

[data-warehouse-diagram:rs-cache-aqua-path]

This is the historical near-data-processing concept, not an assured modern physical path for every query.

### What technologies were used in AQUA?

The original AQUA design incorporated:

- AWS Nitro technology.
- FPGA-based hardware acceleration.
- Distributed caching.
- High-bandwidth storage connectivity.
- Parallel data processing.
- Near-storage filtering and aggregation.

The key idea is **moving computation to the data rather than unnecessarily moving data to computation**.

### What types of queries can benefit from AQUA?

Scan-intensive queries involving large amounts of data reduction were particularly suited to the original design.

For example:

```sql
SELECT
    COUNT(*),
    SUM(transaction_amount)
FROM fact_transactions
WHERE description LIKE '%insurance%'
   OR description LIKE '%investment%';
```

Suppose this table contains 20 billion financial transactions.

Eligible filtering and aggregation operations can be accelerated nearer to the storage layer, reducing the data that needs to be transferred for further processing.

### Illustrative data movement reduction

[data-warehouse-diagram:rs-cache-aqua-volume]

Chosen data-transfer example: **1,000 → fifty GB**, **950 GB / 95%** less. This is not a measured Redshift result, a guaranteed AQUA benefit or a change to query semantics.

### Does AQUA improve every query?

No.

| Workload                                | Potential benefit from original AQUA technology                          |
| --------------------------------------- | ------------------------------------------------------------------------ |
| Large table scans                       | High                                                                     |
| Selective filtering over large datasets | High                                                                     |
| Large-scale aggregations                | Potentially high                                                         |
| Supported string filtering operations   | Potentially high                                                         |
| Small dimension table queries           | Limited                                                                  |
| Queries served from result cache        | Unnecessary                                                              |
| Leader-node bottlenecks                 | Limited                                                                  |
| WLM queue delays                        | No direct improvement                                                    |
| Data distribution skew                  | Does not directly resolve it                                             |
| Complex join redistribution             | May help eligible scan operations, but does not eliminate redistribution |

AWS launch materials described up-to-tenfold improvements for selected workloads; this is historical marketing context, not a current sizing or latency guarantee. [AQUA launch architecture](https://aws.amazon.com/blogs/aws/new-aqua-advanced-query-accelerator-for-amazon-redshift/).

### Do we still need to enable AQUA manually?

**No. This is an important distinction between historical Redshift architecture and modern Redshift.**

Originally, administrators could explicitly enable AQUA on supported RA3 clusters.

AWS has since retired the individual AQUA configuration operation. Modern Redshift automatically determines whether to apply acceleration techniques leveraging AQUA technology.

The old configuration fields included:

```text
AquaConfigurationStatus
AquaStatus
```

These fields are now retired.

Older tutorials instructing engineers to set AQUA manually are outdated. AWS marks the cluster AquaConfiguration field retired and determines acceleration automatically; the historical diagram is not an enablement instruction or proof that a query used a particular accelerator. [Current cluster API](https://docs.aws.amazon.com/redshift/latest/APIReference/API_Cluster.html).

## 9. How does AQUA fit into Redshift's architectural evolution?

Redshift has progressively evolved from a traditional distributed data warehouse toward a more independently scalable and automatically optimized cloud analytical platform.

2013 onward

**Traditional Redshift MPP architecture**

Distributed compute, node-local storage, columnar compression and parallel query execution.

2019

**RA3 and Redshift Managed Storage**

Independent compute and storage scaling, SSD-based caching and S3-backed durable storage.

2020 onward

**Materialized view optimization**

Persisted computations, transparent query rewriting and eventually automated materialization.

April 2021

**AQUA**

Distributed hardware acceleration and near-data processing to reduce data movement.

2022 onward

**Redshift Serverless**

Managed compute capacity and workload-responsive resource allocation.

Modern Redshift — 2026

**Increasingly autonomous architecture**

Automatic acceleration decisions, RG and RA3 managed storage architectures, automated physical optimization and improved refresh controls.

Modern Redshift RG and RA3 nodes both use high-performance local SSD storage alongside S3-backed managed storage. RG additionally introduces Graviton-based compute options.

The broader architectural progression is:

[data-warehouse-diagram:rs-cache-evolution]

AQUA represents an important architectural step toward reducing the cost of moving and processing large volumes of analytical data.

## 10. What other caching mechanisms does Redshift use?

[data-warehouse-diagram:rs-cache-layers]

Result caching is only one form of caching in Redshift.

### A. Local SSD data caching

With RA3 and RG architectures, Redshift manages frequently accessed data blocks in high-performance local SSD storage.

Less frequently accessed data can reside in managed storage backed by Amazon S3.

Suppose an organization stores 100 TB of historical transaction data, but 80% of queries access only the most recent month.

Redshift can cache frequently accessed blocks locally, reducing remote storage reads for those workloads.

Unlike result caching, the query still executes. Only the data access path becomes faster.

### B. Compiled code caching

Redshift generates optimized executable code for distributed query operations.

Code compilation itself introduces overhead, especially for complex queries.

Redshift can reuse previously compiled code where applicable, reducing compilation latency for subsequent executions.

This is one reason a second execution can be faster with result caching disabled. Current documentation also describes composition of pre-existing logic while optimized code compiles in the background, plus local and remote compiled-code caches. Warm data blocks and rewriting are additional causes; repeated timing alone does not identify which mechanism contributed. [Compilation and code reuse](https://docs.aws.amazon.com/redshift/latest/dg/c_challenges_achieving_high_performance_queries.html).

Compiled code reuse does not return old query results. The query still processes transaction-visible data.

### C. Materialized result reuse

Materialized views can also be thought of as a persistent computation reuse mechanism.

However, unlike an ordinary cache, they are explicit database objects with definitions, storage, refresh behavior, ownership and lifecycle management.

### Comparison of all performance mechanisms

| Mechanism                 | What is reused?                        | Query executes?          | Data freshness                   |
| ------------------------- | -------------------------------------- | ------------------------ | -------------------------------- |
| Result cache              | Final query output                     | No distributed execution | Validated before reuse           |
| SSD cache                 | Data blocks                            | Yes                      | Current transaction-visible data |
| Compiled code cache       | Executable code                        | Yes                      | Current transaction-visible data |
| Materialized view         | Precomputed dataset                    | Yes, against the MV      | Last refresh                     |
| Automatic query rewriting | Existing materialized computation      | Yes                      | Fresh MV required                |
| AQUA technology           | Cached data and accelerated processing | Yes                      | Current transaction-visible data |

## 11. When should you use result caching versus materialized views?

Consider four different production scenarios.

[data-warehouse-diagram:rs-cache-choice]

### Scenario 1: Executive dashboard

Characteristics:

- Same SQL queries repeatedly executed.
- Data refreshed once per day.
- Small result sets.
- Hundreds of dashboard consumers.

**Recommended mechanism:** Result caching, potentially combined with materialized views.

Because the source data changes infrequently, cached results can remain reusable for significant periods.

### Scenario 2: Interactive analytical dashboard

Characteristics:

- Users select different date ranges.
- Users select different regions and products.
- Expensive joins and aggregations.
- SQL filter values change frequently.

**Recommended mechanism:** Materialized views.

Different query parameters reduce exact result-cache reuse, but a suitably designed materialized view can support many related queries.

### Scenario 3: Near-real-time financial analytics

Characteristics:

- Kafka CDC ingestion every minute.
- Large transactional fact tables.
- Strict data freshness requirements.
- Frequently changing records.

**Recommended mechanism:** Incrementally refreshed materialized views.

Frequent data changes can invalidate result caches. Incremental maintenance can avoid repeatedly scanning historical transaction data.

The refresh cadence must satisfy the actual reporting SLA.

### Scenario 4: Ad hoc analysis over historical data

Characteristics:

- Queries vary considerably.
- Few repeated SQL statements.
- Large data scans.
- Unpredictable access patterns.

**Recommended mechanism:** Efficient base-table design, automatic acceleration, SSD caching and AutoMV where appropriate.

Creating a materialized view for every possible ad hoc query would introduce excessive storage and maintenance costs.

## 12. How do you determine whether a materialized view is worth creating?

A senior data engineer should evaluate the benefit of a materialized view against its maintenance cost.

A materialized view is valuable when:

**Query savings should exceed refresh and other maintenance costs.**

Assuming similar resource utilization, a simplified daily compute-time estimate is:

**Daily cumulative-time savings S = Q × (Tb − Tm) − R × Tr.**

Where:

- Q = number of queries per day.
- Tb = query runtime against the base table.
- Tm = query runtime using the materialized view.
- R = number of refreshes per day.
- Tr = runtime of each refresh.

### Illustrative materialized-view benefit

[data-warehouse-diagram:rs-cache-benefit]

At **10,000 queries/day**, thirty-second base time and half-second MV time, plus **96 refreshes/day × sixty seconds**, base work totals **300,000 seconds (83.33 hours)**; MV queries plus refresh total **10,760 seconds (2.99 hours)**. Savings **289,240 seconds (80.34 hours), 96.41%**. These are cumulative operation-times, not elapsed day length, cluster billing hours or measured dollars. Overlapping work, storage, initial creation, cache-hit workload and differing capacity/utilization can change economics.

For the default example:

| Metric                         | Value           |
| ------------------------------ | --------------- |
| Queries per day                | 10,000          |
| Base query runtime             | 30 seconds      |
| MV query runtime               | 0.5 seconds     |
| Refresh interval               | 15 minutes      |
| Refresh duration               | 60 seconds      |
| Original cumulative query time | 83.33 hours/day |
| Query and refresh time with MV | 2.99 hours/day  |
| Cumulative time saved          | 80.34 hours/day |
| Reduction                      | 96.41%          |

This is why materialized views can dramatically increase the effective capacity of an analytical warehouse.

## 13. How would you benchmark materialized view performance in production?

### Step 1: Establish a baseline

Disable both result caching and automatic query rewriting.

```sql
SET enable_result_cache_for_session TO OFF;

SET mv_enable_aqmv_for_session TO FALSE;
```

Execute:

```sql
SELECT
    region,
    SUM(sales_amount)
FROM fact_sales
GROUP BY region;
```

Record:

- Execution time.
- Planning time.
- Queue time.
- Blocks scanned.
- Data redistribution.
- Disk spilling.
- CPU and compute consumption.

### Step 2: Refresh the materialized view

```sql
REFRESH MATERIALIZED VIEW mv_daily_region_sales;
```

### Step 3: Test direct materialized view access

```sql
SELECT
    region,
    SUM(total_sales)
FROM mv_daily_region_sales
GROUP BY region;
```

### Step 4: Test automatic query rewriting

```sql
SET mv_enable_aqmv_for_session TO TRUE;
```

Execute the original query again:

```sql
SELECT
    region,
    SUM(sales_amount)
FROM fact_sales
GROUP BY region;
```

Use `EXPLAIN` to confirm whether rewriting occurred.

### Step 5: Test result caching independently

```sql
SET enable_result_cache_for_session TO ON;
```

Run the same query multiple times and verify cache hits using `SYS_QUERY_HISTORY`.

### Step 6: Compare results

### Illustrative benchmark

[data-warehouse-diagram:rs-cache-benchmark]

Hypothetical endpoints: base execution **45 s**, warm blocks **thirty s**, direct MV **0.8 s**, rewrite **0.9 s**, result hit **0.15 s**. No observed samples or logarithmic plot are implied.

Each optimization should be isolated to avoid attributing cache benefits to a different mechanism.

For a reliable benchmark, run several iterations under comparable concurrency and data conditions. Compare median and P95 latencies rather than relying on a single execution.

Also measure refresh overhead and correctness against the same committed source version, including NULLs, currencies and source-grain counts. Capture the original session settings and restore those exact values afterward; enabling TRUE/ON is not restoration if the original value was disabled. Disabling result reuse and rewriting does not flush SSD or code caches. Use safe representative workloads and include queueing, refreshes and failures in production-level results.

## 14. Production best practices

| Best practice                                     | Reason                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| Materialize expensive recurring computations      | Maximizes performance benefit                                    |
| Prefer incremental-refresh-compatible definitions | Reduces maintenance overhead                                     |
| Avoid unnecessarily detailed materialized views   | Reduces storage consumption                                      |
| Choose appropriate aggregation grain              | Supports more related queries                                    |
| Avoid excessive materialized views                | Prevents refresh amplification                                   |
| Monitor refresh failures and freshness            | Prevents outdated reporting                                      |
| Refresh after committed ETL transactions          | Ensures intended source changes are visible                      |
| Use Airflow for strict freshness SLAs             | Provides dependency management and retries                       |
| Review WLM resource consumption                   | Prevents refresh workloads from competing excessively with users |
| Disable result caching during benchmarks          | Ensures accurate comparisons                                     |
| Validate query rewriting using EXPLAIN            | Confirms optimizer behavior                                      |
| Reconcile aggregates against source tables        | Ensures data correctness                                         |
| Review materialized view permissions              | Prevents unintended data exposure                                |
| Remove unused materialized views                  | Reduces unnecessary maintenance                                  |
| Monitor full recomputation events                 | Detects unexpected refresh overhead                              |

### Additional consideration: Non-additive measures

[data-warehouse-diagram:rs-cache-weighted-average]

Suppose you materialize daily average transaction amounts.

```sql
SELECT
    sale_date,
    AVG(sales_amount) AS average_sales
FROM fact_sales
GROUP BY sale_date;
```

You cannot reliably calculate a monthly average by simply averaging the daily averages because each day can contain a different number of transactions.

Instead, store the numerator and denominator.

```sql
CREATE MATERIALIZED VIEW mv_daily_sales
AS
SELECT
    sale_date,
    SUM(sales_amount) AS total_sales,
    COUNT(sales_amount) AS transaction_count
FROM fact_sales
GROUP BY sale_date;
```

Calculate the monthly average:

```sql
SELECT
    DATE_TRUNC('month', sale_date) AS sale_month,
    CAST(SUM(total_sales) AS DECIMAL(38, 6))
        / NULLIF(SUM(transaction_count), 0)
        AS average_transaction_amount
FROM mv_daily_sales
GROUP BY 1;
```

The revised final query casts the summed numerator to DECIMAL(38,6), avoiding integer division when sales_amount is integral. Choose precision and scale appropriate to the business domain and tested Redshift decimal-division rules. COUNT(sales_amount), rather than COUNT(*), matches AVG ignoring NULL amounts; an all-NULL/empty denominator yields NULL. Reconcile decimal rounding/overflow as well as row counts. This supports reusable, mathematically sound rollups.

The same principle applies to financial ratios, conversion rates, percentages, weighted averages and other non-additive business measures.

The SQL examples throughout this answer use illustrative schemas and workloads. They are based on documented Redshift capabilities, but have not been executed against a live Redshift cluster.

## 15. Important interview follow-up questions

| Question                                                     | Answer                                                     |
| ------------------------------------------------------------ | ---------------------------------------------------------- |
| Is result caching enabled by default?                        | Yes.                                                       |
| Can multiple users share cached query results?               | Yes, subject to permissions and eligibility.               |
| Does INSERT invalidate relevant cached results?              | Yes.                                                       |
| Does disabling result caching disable SSD caching?           | No.                                                        |
| Does a regular view physically store data?                   | No.                                                        |
| Does a materialized view physically store data?              | Yes.                                                       |
| Are materialized views always up to date?                    | No, freshness depends on refresh execution.                |
| Can materialized views contain joins?                        | Yes.                                                       |
| Does every materialized view support incremental refresh?    | No.                                                        |
| Can incremental refresh handle deletes?                      | Yes, for eligible definitions and sources.                 |
| Can VACUUM trigger full recomputation?                       | Yes, under certain conditions.                             |
| Can Redshift automatically create materialized views?        | Yes, through AutoMV.                                       |
| Can a query use a materialized view without referencing it?  | Yes, through automatic query rewriting.                    |
| Can automatic rewriting use stale materialized views?        | No.                                                        |
| Can explicitly querying a stale MV return old data?          | Yes.                                                       |
| Is AQUA the same as result caching?                          | No.                                                        |
| Do administrators need to enable AQUA manually today?        | No, Redshift manages acceleration decisions automatically. |
| Does AQUA eliminate the need for distribution and sort keys? | No.                                                        |
| Can materialized views increase warehouse costs?             | Yes, through storage and refresh computation.              |

## 16. Final interview-ready answer

Amazon Redshift improves query performance through multiple layers of caching, precomputation and hardware acceleration.

**Result caching** stores eligible query results in leader-node memory. When a matching query is submitted and its underlying data, permissions and relevant configuration remain valid, Redshift returns the cached result without executing the distributed query again.

**Materialized views** physically store the precomputed output of expensive SQL operations such as joins and aggregations. Instead of repeatedly scanning billions of records, subsequent queries can operate on a substantially smaller dataset.

Redshift supports **incremental refresh**, which processes changes and affected results, and **full refresh**, which recomputes the materialized dataset. Incremental refresh is preferable for large datasets with frequent incremental ingestion, provided the materialized view definition supports it.

**Automatic query rewriting** allows the optimizer to transparently use suitable, fresh materialized views without requiring changes to application SQL. Redshift also supports **AutoMV**, which identifies beneficial materialized views based on workload patterns and manages them automatically.

**AQUA**, or Advanced Query Accelerator, was introduced to accelerate eligible data-intensive operations closer to storage using distributed caching and specialized hardware. It reduces network traffic and compute-node processing overhead. Modern Redshift automatically manages the use of AQUA-related acceleration technologies rather than requiring explicit configuration.

In production, I would combine appropriate distribution and sort keys, result caching, incremental materialized views, automatic query rewriting, workload management and automated refresh monitoring to achieve low query latency, high concurrency, predictable data freshness and efficient resource utilization.

The ultimate performance optimization principle is:

**Avoid computation when possible, reuse computation when available, minimize data movement when execution is necessary, and accelerate the remaining work.**
