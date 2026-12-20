# What are the differences between views, materialized views, aggregate tables, and cached query results?

Views, materialized views, aggregate tables, and cached query results are mechanisms used in modern data warehouses to simplify data access, improve query performance, reduce computational overhead, and optimize analytical workloads.

Although they can return identical business results, they differ significantly in **how data is stored, when computation occurs, how data is refreshed, and who is responsible for maintenance.**

For example, consider an e-commerce company with a `fact_sales` table containing 10 billion records. Thousands of users access dashboards showing daily revenue, regional sales, customer counts, and product performance.

Executing the same expensive aggregations repeatedly would consume significant computing resources. These four mechanisms provide different ways to address that problem.

## 1. Fundamental differences

| Characteristic                | View                        | Materialized view            | Aggregate table          | Cached query result      |
| ----------------------------- | --------------------------- | ---------------------------- | ------------------------ | ------------------------ |
| Physically stores result data | No                          | Yes                          | Yes                      | Temporarily              |
| When computation occurs       | Query execution             | Creation and refresh         | Pipeline execution       | Initial query execution  |
| Data freshness                | Query-time source snapshot  | Refresh and engine dependent | Pipeline dependent       | Cache validity dependent |
| Query performance             | Depends on underlying query | Generally high               | Generally high           | Very high on cache hit   |
| Additional storage            | Negligible                  | Required                     | Required                 | System managed           |
| Maintenance                   | Low                         | Partially or fully automated | User managed             | System managed           |
| Automatic query rewriting     | Generally not applicable    | Supported by some engines    | Generally not by default | Uses cache matching      |
| Business logic flexibility    | High                        | Engine dependent             | Very high                | Low                      |
| Persistence                   | Definition persists         | Result persists              | Result persists          | Temporary                |

#### How each mechanism accesses data

[data-warehouse-diagram:materialization-four-access-paths]

## 2. Standard views

### 2.1 What is a view?

A view is a virtual table defined by a SQL query. It stores the query definition rather than the result of the query.

Whenever a user queries the view, the database optimizer incorporates the view definition into the execution plan.

The SQL snippets are separate examples for the indicated engines. The sales summaries assume one row per order and amounts in a common reporting currency. For order-line data or multiple currencies, adapt the order-count logic and include currency in the grain or apply the approved conversion rules. Later examples assume the additional named business columns and tables exist.

Consider the following sales table:

```sql
CREATE TABLE fact_sales (
    sale_id BIGINT,
    customer_id BIGINT,
    product_id BIGINT,
    sale_date DATE,
    region VARCHAR(50),
    amount DECIMAL(18, 2)
);
```

Create a view that calculates daily regional revenue.

```sql
CREATE VIEW vw_daily_sales AS
SELECT
    sale_date,
    region,
    COUNT(*) AS total_orders,
    SUM(amount) AS total_revenue
FROM fact_sales
GROUP BY sale_date, region;
```

A business analyst can now execute:

```sql
SELECT *
FROM vw_daily_sales
WHERE sale_date = '2026-12-01';
```

The analyst does not need to understand the underlying aggregation logic.

### 2.2 How does a view work internally?

[data-warehouse-diagram:materialization-view-expansion]

The optimizer can potentially push filters into the underlying tables, eliminate unnecessary columns, reorder joins, and prune partitions.

For example, the previous query may effectively become:

```sql
SELECT
    sale_date,
    region,
    COUNT(*) AS total_orders,
    SUM(amount) AS total_revenue
FROM fact_sales
WHERE sale_date = '2026-12-01'
GROUP BY sale_date, region;
```

However, a standard view does not inherently eliminate the cost of scanning and aggregating data.

### 2.3 Advantages of views

- **Abstraction:** Hide complex joins and transformations from consumers.
- **Reusability:** Define business logic once and reuse it across applications.
- **Consistency:** Ensure dashboards use the same business metric definitions.
- **Security:** Expose selected rows and columns using appropriate permissions and security policies.
- **Freshness:** Reflect committed source data visible to the executing query.
- **Minimal storage:** Store only metadata and the SQL definition.

### 2.4 Disadvantages of views

- Expensive computations may be repeated for every query.
- Complex nested views can produce inefficient execution plans.
- Performance depends on underlying table organization and statistics.
- Underlying schema changes may invalidate the view.
- High dashboard concurrency can increase compute consumption.

### 2.5 When would you use a view?

Use standard views for semantic layers, business metric definitions, security abstraction, lightweight transformations, frequently changing source data, and queries that are not sufficiently expensive to justify materialization.

For example, in a financial data warehouse:

```sql
CREATE VIEW vw_active_loans AS
SELECT
    loan_id,
    customer_id,
    outstanding_balance,
    interest_rate
FROM fact_loans
WHERE loan_status = 'ACTIVE';
```

This view provides a consistent definition of active loans without duplicating the underlying data.

**A standard view is primarily an abstraction mechanism, not a performance optimization mechanism.**

## 3. Materialized views

### 3.1 What is a materialized view?

A materialized view is a database object that physically stores the precomputed results of a SQL query.

Unlike a standard view, the database does not necessarily need to execute the entire underlying query whenever someone accesses the materialized view.

```sql
CREATE MATERIALIZED VIEW mv_daily_sales AS
SELECT
    sale_date,
    region,
    COUNT(*) AS total_orders,
    SUM(amount) AS total_revenue
FROM fact_sales
GROUP BY sale_date, region;
```

For simplicity, assume that each row in `fact_sales` represents one order. If the table instead contains order-line records, `COUNT(*)` would count order lines rather than orders.

When the materialized view is created, the database executes the query and persists its results.

Users can subsequently execute:

```sql
SELECT *
FROM mv_daily_sales
WHERE sale_date = '2026-12-01';
```

The warehouse can read the precomputed results instead of aggregating billions of source records.

### 3.2 Performance improvement example

Assume the following data distribution:

| Parameter                 | Value      |
| ------------------------- | ---------- |
| Source table records      | 10 billion |
| Source table size         | 2 TB       |
| Historical data           | 1,000 days |
| Number of regions         | 100        |
| Materialized view records | 100,000    |
| Row-count reduction       | 100,000×   |

#### Illustrative query execution time

| Same daily revenue workload | Hypothetical duration |
| --- | --- |
| Standard view | 120 seconds |
| Materialized view | 2 seconds |
| Aggregate table | 1.8 seconds |
| Eligible result cache hit | 0.2 seconds |

The materialized view is 60 times faster than the standard view in this example, a 98.3% execution-time reduction. These figures are teaching assumptions, not actual warehouse benchmarks or guaranteed outcomes.

The performance improvement comes from reducing:

- Disk and object storage reads.
- Network shuffling.
- CPU-intensive aggregations.
- Memory requirements.
- Intermediate result sizes.
- Repeated computation across concurrent queries.

Materialized views are not limited to aggregations. Depending on the warehouse, they can also precompute filtered datasets, expressions, projections, and joins.

### 3.3 How materialized views work internally

Internally, the warehouse generally manages the view definition, physical result storage, dependencies on source tables, refresh state, and eligibility for incremental refresh or query rewriting.

[data-warehouse-diagram:materialization-maintenance-lifecycle]

### 3.4 Advantages and disadvantages

| Advantages                             | Disadvantages                                      |
| -------------------------------------- | -------------------------------------------------- |
| Faster analytical queries              | Additional storage                                 |
| Reduced repetitive computation         | Refresh compute costs                              |
| Better dashboard concurrency           | Restrictions on supported SQL                      |
| Potential automatic query rewriting    | Possible refresh delays                            |
| Database-managed maintenance           | Dependency on source schemas                       |
| Reduced resource consumption per query | Maintenance overhead on frequently changing tables |

### 3.5 When would you use materialized views?

Materialized views are particularly useful for frequently accessed dashboards, repetitive aggregations, expensive filtering operations, read-heavy workloads, and datasets where relatively small changes occur between refreshes.

Examples include daily transaction summaries, regional revenue dashboards, product-level sales statistics, and customer activity summaries.

They may not be appropriate when source data changes extremely frequently, queries rarely repeat similar computations, or the materialized view is nearly as large as the source table.

## 4. How are materialized views refreshed?

Refreshing a materialized view means updating its physically stored results to reflect changes in the underlying tables.

There are two separate dimensions to understand:

| Dimension                    | Options                                                    |
| ---------------------------- | ---------------------------------------------------------- |
| How much data is recomputed? | Full refresh or incremental refresh                        |
| What triggers the refresh?   | Manual, scheduled, automatic or on-commit, where supported |

A scheduled refresh can be incremental, and an automatically triggered refresh can perform a full recomputation. These concepts are independent.

### 4.1 Full refresh

A full refresh recomputes the entire materialized view from its underlying source tables.

In Amazon Redshift:

```sql
REFRESH MATERIALIZED VIEW mv_daily_sales;
```

The database determines whether it can perform an incremental refresh or must fully recompute the view. The command itself does not guarantee a full refresh.

Conceptually, a full refresh performs:

```sql
SELECT
    sale_date,
    region,
    COUNT(*) AS total_orders,
    SUM(amount) AS total_revenue
FROM fact_sales
GROUP BY sale_date, region;
```

The new result replaces the previous materialized result through the database's refresh mechanism.

[data-warehouse-diagram:materialization-full-versus-incremental]

**Advantages:** straightforward correctness, support for more complex transformations, and useful recovery after substantial historical corrections.

**Disadvantages:** expensive scans, high compute consumption, longer refresh durations, and potential contention with analytical workloads.

Full refreshes are appropriate for relatively small datasets, infrequent refresh requirements, unsupported incremental transformations, or situations where most of the source data has changed.

### 4.2 Incremental refresh

Incremental refresh updates the materialized view by processing only the relevant changes since its previous successful refresh, rather than recomputing the entire source dataset.

Suppose:

| Parameter                            | Value              |
| ------------------------------------ | ------------------ |
| Existing source records              | 10 billion         |
| Newly inserted records               | 10 million         |
| Full refresh input                   | 10 billion records |
| Ideal incremental refresh input      | 10 million records |
| Reduction in processed input records | 99.9%              |

The incremental refresh processes approximately 1,000 times fewer input records in this simplified append-only example.

The previous stored result is updated with calculated source changes. In this simplified example, the change input is 10 million newly inserted rows; unchanged historical rows need not be re-aggregated.

Actual incremental work can be greater than the number of changed rows, especially when joins, updates, deletes, or non-additive aggregates are involved.

#### Example: Incremental aggregation

Existing materialized view:

| Sale date  | Region | Total orders | Revenue   |
| ---------- | ------ | ------------ | --------- |
| 2026-12-01 | North  | 1,000        | ₹5,00,000 |
| 2026-12-01 | South  | 800          | ₹4,00,000 |

New transactions:

| Sale date  | Region | Amount |
| ---------- | ------ | ------ |
| 2026-12-01 | North  | ₹2,000 |
| 2026-12-01 | North  | ₹3,000 |
| 2026-12-01 | South  | ₹1,000 |

The refresh engine computes the changes:

| Region | Additional orders | Additional revenue |
| ------ | ----------------- | ------------------ |
| North  | 2                 | ₹5,000             |
| South  | 1                 | ₹1,000             |

Updated materialized view:

| Sale date  | Region | Total orders | Revenue   |
| ---------- | ------ | ------------ | --------- |
| 2026-12-01 | North  | 1,002        | ₹5,05,000 |
| 2026-12-01 | South  | 801          | ₹4,01,000 |

There is no need to aggregate the entire historical dataset again.

### 4.3 How does the database identify incremental changes?

Depending on the implementation, a warehouse can use transaction versions, internal change-tracking metadata, CDC logs, table snapshots, partition modification metadata, or row-level change information.

Conceptually:

```text
Last processed source version: 1050

Current source version: 1055

Changes to process:
    Version 1051
    Version 1052
    Version 1053
    Version 1054
    Version 1055
```

The refresh engine calculates the difference between these versions and applies it to the stored materialized results.

After a successful refresh, the materialized view's processed source version advances.

### 4.4 Handling inserts, updates, and deletes

Incremental refresh becomes more complicated when source records are modified or deleted.

Suppose an order amount changes from ₹500 to ₹800.

The warehouse must apply a net revenue adjustment of:

**Net revenue adjustment = ₹800 − ₹500 = +₹300.**

If the order is deleted, it must reverse the previous contribution.

| Operation               | Revenue adjustment | Order count adjustment |
| ----------------------- | ------------------ | ---------------------- |
| Insert order worth ₹500 | +₹500              | +1                     |
| Update ₹500 to ₹800     | +₹300              | 0                      |
| Delete order worth ₹800 | −₹800              | −1                     |

If the region changes from North to South, the old contribution must be removed from North and added to South.

Support for this behavior varies by database. Some engines incrementally maintain particular updates and deletes, while others invalidate the stored results and recompute the affected data.

### 4.5 Why are some aggregations difficult to refresh incrementally?

Different aggregation functions require different maintenance strategies.

| Aggregation       | Incremental complexity | Reason                                         |
| ----------------- | ---------------------- | ---------------------------------------------- |
| `SUM()`           | Low                    | Add or subtract contributions                  |
| `COUNT()`         | Low                    | Increment or decrement counters                |
| `AVG()`           | Low to moderate        | Maintain sum and count                         |
| `MIN()`           | Moderate               | Deleting the minimum may require recomputation |
| `MAX()`           | Moderate               | Deleting the maximum may require recomputation |
| `COUNT(DISTINCT)` | High                   | Track duplicate values across changes          |
| `MEDIAN()`        | High                   | Maintain distribution or ordering              |
| Window functions  | High                   | One change may affect many output rows         |

For example, average revenue should be maintained using the underlying sum and count:

**Average = Total sum / Non-null value count.**

You cannot reliably update an existing average by simply averaging it with the average of newly arrived records.

Similarly, consider:

```text
Existing values: 10, 20, 30, 40

MAX = 40
```

If `40` is deleted, the engine must determine that `30` is now the maximum.

This may require additional internal state or rescanning the relevant group.

These are algorithmic considerations, not a universal list of SQL functions supported by materialized view implementations.

### 4.6 Manual refresh

A manual refresh is explicitly triggered by an administrator or pipeline.

Amazon Redshift:

```sql
REFRESH MATERIALIZED VIEW mv_daily_sales;
```

BigQuery:

```sql
CALL BQ.REFRESH_MATERIALIZED_VIEW(
    'my_project.analytics.mv_daily_sales'
);
```

Manual refresh provides control over when computation occurs.

For example, an Airflow DAG can refresh a materialized view only after the upstream fact and dimension tables have successfully completed their loads.

### 4.7 Scheduled refresh

A scheduled refresh occurs according to a defined interval.

For example:

| Time     | Operation                          |
| -------- | ---------------------------------- |
| 01:00 AM | Load sales data                    |
| 01:15 AM | Validate sales data                |
| 01:20 AM | Refresh materialized views         |
| 01:30 AM | Publish dashboard freshness status |

Scheduled refreshes are useful when reporting requires predictable update times or when expensive computation should occur outside business hours.

### 4.8 Automatic refresh

Some warehouses automatically detect source table changes and refresh their materialized views.

Redshift example:

```sql
CREATE MATERIALIZED VIEW mv_daily_sales
AUTO REFRESH YES
AS
SELECT
    sale_date,
    region,
    SUM(amount) AS total_revenue
FROM fact_sales
GROUP BY sale_date, region;
```

Automatic refresh reduces operational overhead but does not necessarily guarantee that the physical result is updated immediately after every source transaction.

BigQuery and Snowflake can also use current base-table data to compensate for changes that have not yet been incorporated into an eligible materialized view. Redshift, by contrast, returns the stored result when a materialized view is queried directly, which can be stale until refreshed.

**Refresh frequency and query-result freshness are therefore not always the same thing.**

## 5. Aggregate tables

### 5.1 What is an aggregate table?

An aggregate table is a regular physical database table that stores precomputed business metrics at a higher grain than the original fact table.

Unlike materialized views, aggregate tables are typically maintained through custom ETL or ELT pipelines.

```sql
CREATE TABLE agg_daily_sales (
    sale_date DATE,
    region VARCHAR(50),
    total_orders BIGINT,
    total_revenue DECIMAL(38, 2),
    last_updated_at TIMESTAMP
);
```

Populate the table:

```sql
INSERT INTO agg_daily_sales
SELECT
    sale_date,
    region,
    COUNT(*) AS total_orders,
    SUM(amount) AS total_revenue,
    CURRENT_TIMESTAMP
FROM fact_sales
GROUP BY sale_date, region;
```

Users can query the aggregate table directly:

```sql
SELECT
    region,
    SUM(total_revenue) AS revenue
FROM agg_daily_sales
GROUP BY region;
```

The warehouse treats `agg_daily_sales` as an ordinary table. It generally does not automatically know that the table represents an aggregation of `fact_sales`.

### 5.2 Aggregate table architecture

[data-warehouse-diagram:materialization-aggregate-pipeline]

### 5.3 Why use aggregate tables instead of materialized views?

Aggregate tables provide complete control over business logic and data processing.

For example, a financial institution might calculate customer profitability using multiple sources:

- Loan interest income.
- Service fees.
- Operating expenses.
- Credit losses.
- Risk provisions.
- Currency conversions.
- Historical exchange rates.
- Regulatory adjustments.

Such calculations may involve multiple joins, window functions, complex conditional logic, point-in-time dimensions, and historical corrections.

A native materialized view may not support all these operations. An aggregate table maintained by a custom pipeline provides greater flexibility.

### 5.4 How do you incrementally maintain an aggregate table?

A reliable technique is to identify the affected business dates and recompute only those dates.

Suppose the latest CDC batch includes changes to:

```text
2026-12-06
2026-12-07
2026-12-08
```

Instead of processing five years of historical data, rebuild the aggregate for those three days.

The following is a Redshift-style transactional SQL example. Assume that `affected_dates` contains distinct dates identified from CDC before-images and after-images, and `fact_sales` represents the latest committed source state.

```sql
BEGIN;

DELETE FROM agg_daily_sales
WHERE sale_date IN (
    SELECT sale_date
    FROM affected_dates
);

INSERT INTO agg_daily_sales
SELECT
    f.sale_date,
    f.region,
    COUNT(*) AS total_orders,
    SUM(f.amount) AS total_revenue,
    CURRENT_TIMESTAMP
FROM fact_sales f
JOIN affected_dates d
    ON f.sale_date = d.sale_date
GROUP BY
    f.sale_date,
    f.region;

COMMIT;
```

#### Why is this approach useful?

It handles late-arriving records, source updates, hard deletes, historical corrections, and repeated pipeline executions.

If every order for a particular date and region is deleted, the obsolete aggregate disappears as well.

The operation is also logically idempotent for the business metrics when repeated against the same source snapshot, although operational fields such as `last_updated_at` will change. Coordinate overlapping writers and keep the affected-date set and source boundary stable for the transaction.

#### Why not simply add incremental values?

Consider the following naive update:

```sql
UPDATE agg_daily_sales
SET total_revenue = total_revenue + 5000
WHERE sale_date = '2026-12-08'
  AND region = 'North';
```

If the pipeline fails after committing this statement but before updating its checkpoint, a retry could add another ₹5,000.

This produces incorrect revenue.

Delta-based aggregation can be efficient, but it requires event deduplication, stable event identifiers, transactional checkpoint coordination, or another mechanism that guarantees exactly-once business outcomes.

Recomputing affected partitions is often simpler and safer.

### 5.5 Designing the grain of aggregate tables

The most important design decision is selecting the aggregation grain.

| Aggregate table            | Grain            |
| -------------------------- | ---------------- |
| `agg_daily_sales`          | Day + Region     |
| `agg_monthly_sales`        | Month + Region   |
| `agg_product_sales`        | Day + Product    |
| `agg_customer_revenue`     | Month + Customer |
| `agg_branch_profitability` | Month + Branch   |
| `agg_portfolio_risk`       | Day + Portfolio  |

The grain determines which queries the aggregate table can answer.

For example, an aggregate table containing daily regional revenue can answer monthly regional revenue queries.

However, it cannot answer product-level revenue queries because the product dimension has been removed during aggregation.

### 5.6 Avoid incorrect aggregation of aggregated data

This is a particularly important production consideration.

Suppose:

| Day     | Orders | Average order value |
| ------- | ------ | ------------------- |
| Monday  | 100    | ₹500                |
| Tuesday | 1,000  | ₹800                |

Incorrect overall average:

**Incorrect unweighted average = (₹500 + ₹800) / 2 = ₹650.**

Correct weighted average:

**Correct weighted average = (100 × ₹500 + 1,000 × ₹800) / 1,100 ≈ ₹772.73.**

Therefore, store the underlying additive components.

```sql
SELECT
    SUM(total_revenue)
    / NULLIF(SUM(total_orders), 0)
        AS avg_order_value
FROM agg_daily_sales;
```

The same principle applies to conversion rates, profit margins, percentages, and other ratios. The order-value example assumes non-null amounts. To reproduce SQL `AVG(amount)` when amounts can be null, store and combine `SUM(amount)` and `COUNT(amount)`, rather than using the count of all orders as its denominator.

Also, daily distinct customer counts cannot simply be summed to produce monthly distinct customer counts because the same customer may appear on multiple days. For approximate distinct counts, mergeable sketches such as HyperLogLog can be stored where supported.

### 5.7 Advantages and disadvantages

| Advantages                           | Disadvantages                             |
| ------------------------------------ | ----------------------------------------- |
| Complete control over business logic | Custom maintenance required               |
| Complex joins and transformations    | Additional pipeline dependencies          |
| Supports historical snapshots        | Potential stale data                      |
| Flexible partitioning and clustering | Additional storage costs                  |
| Custom CDC and backfill strategies   | Higher engineering effort                 |
| Explicit data quality validation     | Risk of synchronization errors            |
| Portable across warehouse platforms  | Consumers may need to query it explicitly |

**Aggregate tables are particularly suitable for enterprise-level business metrics that require explicit control over correctness, historical reproducibility, and data freshness.**

## 6. Cached query results

### 6.1 What is a query result cache?

A query result cache temporarily stores the final output of a previously executed query.

When the same eligible query is executed again, the warehouse checks whether a valid cached result exists.

If it does, the warehouse can return that result without executing the underlying query again.

Consider:

```sql
SELECT
    region,
    SUM(amount) AS total_revenue
FROM fact_sales
GROUP BY region;
```

#### First execution — cache miss

The warehouse parses and optimizes the query, scans the source data, performs distributed aggregation, returns the result, and stores the output in the result cache.

#### Second execution — cache hit

If the cached result is still valid and the query meets the reuse conditions, the warehouse returns the previous output without repeating the expensive computation.

#### Query result cache workflow

[data-warehouse-diagram:materialization-result-cache-path]

### 6.2 When does a cached result become invalid?

A warehouse may invalidate or refuse to reuse a cached result when:

- Underlying source data changes.
- The cache retention period expires.
- SQL text or query parameters change.
- Permissions or security policies change.
- The query uses non-deterministic functions.
- Relevant session configuration changes.
- The cache is evicted or its reuse conditions are not satisfied.

For example:

```sql
SELECT CURRENT_TIMESTAMP;
```

The result changes over time, making conventional result caching inappropriate.

Similarly:

```sql
SELECT *
FROM fact_sales
WHERE region = 'North';
```

And:

```sql
SELECT *
FROM fact_sales
WHERE region = 'South';
```

These queries return different results and cannot share the same final result cache entry.

However, both might benefit from the same materialized view if it contains the necessary data.

### 6.3 Result cache versus data cache versus execution plan cache

These are three different caching mechanisms.

| Cache type           | What is stored?                       | What computation is avoided?          |
| -------------------- | ------------------------------------- | ------------------------------------- |
| Result cache         | Final query output                    | Most or all query execution           |
| Data cache           | Previously read data blocks or files  | Remote storage reads                  |
| Execution plan cache | Compiled or optimized execution plans | Some parsing, planning or compilation |

For example, a data cache may allow the warehouse to read previously accessed data from local SSD storage instead of remote object storage.

However, filtering, joins, sorting, and aggregation may still need to be executed.

A result cache can avoid those operations entirely when an eligible cached result exists.

### 6.4 Result cache behavior across warehouses

| Warehouse       | Result caching mechanism                                            |
| --------------- | ------------------------------------------------------------------- |
| Amazon Redshift | Reuses eligible valid query results cached on the leader node       |
| Snowflake       | Persists query results for reuse, subject to eligibility conditions |
| BigQuery        | Temporarily stores eligible query results in cached result tables   |

Snowflake normally retains a persisted query result for 24 hours. Eligible reuse can extend that retention period, up to 31 days from the original execution; see [persisted query results](https://docs.snowflake.com/en/user-guide/querying-persisted-results). BigQuery typically retains cached results for approximately 24 hours on a best-effort basis; see [cached query results](https://docs.cloud.google.com/bigquery/docs/cached-results).

#### Disabling result caching for performance testing

**Amazon Redshift:**

```sql
SET enable_result_cache_for_session TO OFF;
```

**Snowflake:**

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

**BigQuery:**

Use this query-job configuration fragment alongside the SQL and other required job fields:

```json
{
    "configuration": {
        "query": {
            "useQueryCache": false
        }
    }
}
```

Disabling result caching does not necessarily disable other caching layers, such as local data caching.

### 6.5 Advantages and disadvantages

| Advantages                            | Disadvantages                                |
| ------------------------------------- | -------------------------------------------- |
| Extremely fast cache hits             | Performance is unpredictable on cache misses |
| Minimal engineering effort            | Temporary retention                          |
| Avoids repetitive computation         | Invalidated by relevant source changes       |
| Reduced compute consumption           | Limited reuse across different queries       |
| Useful for repeated dashboard queries | Cannot be relied upon as durable storage     |
| Generally automatic maintenance       | Limited control over eviction                |

### 6.6 When would you use cached query results?

Result caching is particularly beneficial when multiple users access identical dashboards, data changes infrequently, analysts repeatedly execute identical SQL statements, or applications repeatedly request the same result.

However, you should not depend on result caching to meet a critical performance SLA.

If a dashboard must respond within three seconds even immediately after a data load, a materialized view or aggregate table may be a better foundation.

## 7. What is automatic query rewriting?

Automatic query rewriting is an optimization technique in which the query optimizer transparently modifies the execution plan to use an existing materialized view instead of scanning the original base tables.

The user does not need to explicitly reference the materialized view.

[data-warehouse-diagram:materialization-query-rewrite]

### 7.1 Example

Suppose we have the following materialized view:

```sql
CREATE MATERIALIZED VIEW mv_daily_sales AS
SELECT
    sale_date,
    region,
    SUM(amount) AS total_revenue
FROM fact_sales
GROUP BY sale_date, region;
```

An analyst executes:

```sql
SELECT
    region,
    SUM(amount) AS total_revenue
FROM fact_sales
WHERE sale_date = '2026-12-01'
GROUP BY region;
```

Without automatic query rewriting, the warehouse scans `fact_sales` and performs the aggregation.

With automatic query rewriting, the optimizer may execute a plan equivalent to:

```sql
SELECT
    region,
    total_revenue
FROM mv_daily_sales
WHERE sale_date = '2026-12-01';
```

The original query remains unchanged from the user's perspective.

The optimizer chooses an eligible, cost-effective execution plan rather than executing both alternatives.

### 7.2 Can a materialized view answer a different query?

Yes. A materialized view can potentially serve multiple related queries through filtering, projection, and further aggregation.

This is sometimes called query subsumption or aggregate subsumption.

Suppose the materialized view contains:

```text
sale_date
region
product_id
total_revenue
total_orders
```

The following queries may be answerable from it.

**Daily regional revenue:**

```sql
SELECT
    sale_date,
    region,
    SUM(total_revenue)
FROM mv_product_sales
GROUP BY sale_date, region;
```

**Monthly regional revenue:**

```sql
SELECT
    DATE_TRUNC('month', sale_date),
    region,
    SUM(total_revenue)
FROM mv_product_sales
GROUP BY
    DATE_TRUNC('month', sale_date),
    region;
```

**Total product revenue:**

```sql
SELECT
    product_id,
    SUM(total_revenue)
FROM mv_product_sales
GROUP BY product_id;
```

A single materialized view can potentially accelerate an entire family of related analytical queries.

This is one of its biggest advantages over a final query result cache.

### 7.3 When can automatic query rewriting occur?

The optimizer generally considers whether the materialized view:

1. Contains the required columns and expressions.
2. Contains all relevant source records.
3. Uses compatible filtering conditions.
4. Has a compatible aggregation grain.
5. Meets the query's freshness and consistency requirements.
6. Preserves access control and security semantics.
7. Provides a cheaper execution plan.
8. Satisfies engine-specific rewrite restrictions.

### 7.4 When is automatic query rewriting not possible?

Suppose a materialized view contains only Indian sales:

```sql
CREATE MATERIALIZED VIEW mv_india_sales AS
SELECT
    sale_date,
    region,
    SUM(amount) AS total_revenue
FROM fact_sales
WHERE country = 'India'
GROUP BY sale_date, region;
```

Now a user requests US sales:

```sql
SELECT SUM(amount)
FROM fact_sales
WHERE country = 'USA';
```

The materialized view cannot answer this query because it does not contain US data.

Similarly, a daily regional aggregate cannot answer customer-level questions if customer identifiers have been removed.

### 7.5 How do you verify automatic query rewriting?

Use the execution plan or query profile.

```sql
EXPLAIN
SELECT
    region,
    SUM(amount)
FROM fact_sales
GROUP BY region;
```

Conceptual execution plan without rewriting:

```text
Final Aggregate
    Exchange
        Partial Aggregate
            Scan fact_sales
```

Conceptual execution plan with rewriting:

```text
Final Aggregate
    Scan mv_daily_sales
```

Inspect the actual plan and execution metrics for the materialized view scan, bytes scanned, aggregation stages, network redistribution, and execution time.

The exact execution plan notation differs across warehouse platforms.

## 8. Materialized views in Redshift, Snowflake, and BigQuery

These three platforms support materialized views, but their refresh mechanisms, SQL restrictions, and freshness guarantees differ.

### 8.1 Comparison

| Feature                            | Amazon Redshift             | Snowflake                     | BigQuery                         |
| ---------------------------------- | --------------------------- | ----------------------------- | -------------------------------- |
| Physical materialization           | Yes                         | Yes                           | Yes                              |
| Automatic refresh                  | Supported                   | System managed                | Supported                        |
| Manual refresh                     | Supported                   | Normally system managed       | Supported                        |
| Incremental maintenance            | Eligible definitions        | System managed                | Eligible definitions and changes |
| Automatic query rewriting          | Yes                         | Yes                           | Smart tuning                     |
| Direct query may return stale data | Yes                         | Normally no                   | Configurable staleness           |
| Joins in MV definitions            | Supported with restrictions | Not supported in standard MVs | Supported with restrictions      |
| Additional storage charges         | Yes                         | Yes                           | Yes                              |
| Maintenance compute cost           | Yes                         | Yes                           | Yes                              |

### 8.2 Amazon Redshift

Redshift supports manually triggered and automatic materialized view refresh, and it can incrementally maintain eligible materialized views.

```sql
CREATE MATERIALIZED VIEW mv_daily_sales
AUTO REFRESH YES
AS
SELECT
    sale_date,
    region,
    COUNT(*) AS total_orders,
    SUM(amount) AS total_revenue
FROM fact_sales
GROUP BY sale_date, region;
```

Refresh explicitly:

```sql
REFRESH MATERIALIZED VIEW mv_daily_sales;
```

Monitor materialized view metadata:

```sql
SELECT *
FROM STV_MV_INFO;
```

Inspect refresh history:

```sql
SELECT *
FROM SVL_MV_REFRESH_STATUS;
```

These system views provide information that can help investigate refresh state, refresh failures, and whether incremental maintenance is being used. Also consult the applicable `SYS_MV_STATE` and `SYS_MV_REFRESH_HISTORY` views for your deployment. See the [Redshift refresh reference](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-refresh.html).

An important distinction is that directly querying a stale Redshift materialized view may return older data. Automatic rewriting generally requires an up-to-date eligible materialized view. See [Redshift materialized-view query behavior](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-query.html) and [automatic rewriting](https://docs.aws.amazon.com/prescriptive-guidance/latest/materialized-views-redshift/automatic-query-rewriting.html).

### 8.3 Snowflake

Snowflake automatically maintains materialized views.

```sql
CREATE MATERIALIZED VIEW mv_daily_sales AS
SELECT
    sale_date,
    region,
    SUM(amount) AS total_revenue
FROM fact_sales
GROUP BY sale_date, region;
```

Inspect materialized views:

```sql
SHOW MATERIALIZED VIEWS;
```

Inspect maintenance costs:

```sql
SELECT *
FROM SNOWFLAKE.ACCOUNT_USAGE
    .MATERIALIZED_VIEW_REFRESH_HISTORY;
```

Important considerations include the Enterprise Edition requirement, single-base-table restriction, lack of joins in standard materialized view definitions, and additional storage and maintenance charges.

Snowflake can compensate for unprocessed changes using the underlying table, so maintenance lag can affect query performance without necessarily making the query results stale; see the freshness notes for [SHOW MATERIALIZED VIEWS](https://docs.snowflake.com/en/sql-reference/sql/show-materialized-views).

#### Snowflake dynamic tables

For more complex materialized transformation pipelines, Snowflake also offers dynamic tables.

```sql
CREATE DYNAMIC TABLE daily_sales
TARGET_LAG = '10 minutes'
WAREHOUSE = transformation_wh
AS
SELECT
    sale_date,
    region,
    SUM(amount) AS total_revenue
FROM fact_sales
GROUP BY sale_date, region;
```

Dynamic tables are particularly useful for declarative transformation pipelines involving more complex logic and dependencies.

`TARGET_LAG` describes a freshness objective, not an unconditional guarantee that every refresh completes within that time. Dynamic tables also should not be assumed to provide the same automatic base-table query rewriting behavior as materialized views. See the [dynamic-table target lag guidance](https://docs.snowflake.com/en/user-guide/dynamic-tables/target-lag).

### 8.4 Google BigQuery

BigQuery supports automatic materialized view refresh and automatic query rewriting through a feature called **Smart Tuning**.

```sql
CREATE MATERIALIZED VIEW
    `analytics.mv_daily_sales`
OPTIONS (
    enable_refresh = TRUE,
    refresh_interval_minutes = 30
)
AS
SELECT
    sale_date,
    region,
    COUNT(*) AS total_orders,
    SUM(amount) AS total_revenue
FROM `analytics.fact_sales`
GROUP BY sale_date, region;
```

You can explicitly refresh it:

```sql
CALL BQ.REFRESH_MATERIALIZED_VIEW(
    'my_project.analytics.mv_daily_sales'
);
```

Monitor refresh metadata:

```sql
SELECT *
FROM `analytics.INFORMATION_SCHEMA.MATERIALIZED_VIEWS`;
```

BigQuery can use stored materialized data together with eligible newly arrived data from base tables. If certain source changes invalidate incremental reuse, it can instead execute against the underlying tables.

Automatic refresh runs on a best-effort basis, and a configured refresh interval should not be interpreted as a strict freshness SLA. See [using BigQuery materialized views](https://docs.cloud.google.com/bigquery/docs/materialized-views-use) and [refresh management](https://docs.cloud.google.com/bigquery/docs/materialized-views-manage).

## 9. Freshness, storage, and maintenance trade-offs

### 9.1 Data freshness

Assume a source table receives a new transaction at 10:05 AM, while the last materialization occurred at 10:00 AM and the next scheduled refresh is at 10:30 AM.

#### Data freshness timeline

[data-warehouse-diagram:materialization-freshness-boundary]

| Mechanism                           | Freshness characteristics                                      |
| ----------------------------------- | -------------------------------------------------------------- |
| Standard view                       | Reads the committed data visible to the query                  |
| Snapshot-based materialized view    | Reflects the last successful refresh                           |
| Materialized view with compensation | May combine stored results with recent changes                 |
| Aggregate table                     | Depends on the last successful pipeline execution              |
| Result cache                        | Reused only while the stored result remains eligible and valid |

A view can still return old business data if the ingestion pipeline itself has not loaded the latest source transactions.

Therefore, end-to-end freshness must account for ingestion lag, transformation lag, materialization lag, and serving-layer behavior.

### 9.2 Storage trade-offs

Suppose an enterprise has the following warehouse objects:

| Object                               | Additional storage |
| ------------------------------------ | ------------------ |
| Source fact table                    | 2,000 GB           |
| Standard view                        | Negligible         |
| Daily revenue materialized view      | 2 GB               |
| Customer aggregate table             | 30 GB              |
| Product aggregate table              | 15 GB              |
| Precomputed transaction-detail table | 500 GB             |

The example adds 547 GB of materialized and aggregate data beyond the existing 2,000 GB source table (2 + 30 + 15 + 500 GB). These are illustrative sizes; actual storage depends on grain, cardinality, compression and physical organization.

Materialization is most effective when a relatively small amount of stored data can replace a large amount of repetitive computation.

Creating hundreds of materialized views without evaluating their benefit can lead to unnecessary storage and maintenance expenses.

### 9.3 Compute and maintenance trade-offs

Materialization shifts computation from query time to refresh time.

It does not eliminate computation completely.

Without materialization:

**Without materialization: Total cost = N × Base-query cost.**

With materialization:

**With materialization: Total cost = N × Optimized-query cost + R × Refresh cost + Storage cost.**

Where:

- N = number of queries per period.
- R = number of refreshes per period.
- C = corresponding monetary cost.

The initial creation cost should also be included or amortized over the expected lifetime of the materialized object.

#### Illustrative materialization cost model

| Explicit daily-model input | Value |
| --- | --- |
| Queries per day | 1,000 |
| Original query cost | $0.50/query |
| Materialized query cost | $0.02/query |
| Refresh frequency | 24/day |
| Refresh cost | $3/refresh |
| Storage cost | $1/day |

| Result under these assumptions | Amount |
| --- | --- |
| Without materialization: 1,000 × $0.50 | $500/day |
| With materialization: 1,000 × $0.02 + 24 × $3 + $1 | $93/day |
| Daily savings | $407 (81.4%) |
| Annual savings at a constant 365-day workload | $148,555 |
| First whole query volume producing savings | 153 queries/day |

Break-even is (24 × $3 + $1) / ($0.50 − $0.02), or about 152.08 queries/day. This explicit illustrative input set reproduces the example totals; it is not a current platform price quote. Initial creation cost is excluded and should be amortized in a production decision.

With these illustrative assumptions, materialization reduces daily operating costs from $500 to $93, producing savings of $407 per day.

However, if query frequency decreases or refresh frequency increases substantially, materialization may become more expensive than executing the original queries.

## 10. When would you choose each approach?

| Business requirement                                       | Recommended approach                   |
| ---------------------------------------------------------- | -------------------------------------- |
| Hide complex SQL from business users                       | Standard view                          |
| Provide controlled access to sensitive columns             | Standard or secure view                |
| Provide a reusable semantic layer                          | Standard view                          |
| Accelerate repetitive expensive aggregations               | Materialized view                      |
| Transparently optimize existing SQL queries                | Materialized view                      |
| Implement complex multi-table business logic               | Aggregate table                        |
| Support custom incremental CDC processing                  | Aggregate table                        |
| Maintain regulatory reporting snapshots                    | Aggregate or historical snapshot table |
| Support historical corrections and backfills               | Aggregate table                        |
| Reuse identical dashboard query results                    | Result cache                           |
| Support unpredictable ad hoc queries                       | Base tables and standard views         |
| Accelerate different queries using shared precomputed data | Materialized view or aggregate table   |
| Meet predictable cold-query performance SLAs               | Materialized view or aggregate table   |
| Avoid additional persistent storage                        | Standard view or result cache          |

#### Decision guide

| Decision | Starting point |
| --- | --- |
| Need reusable definitions or controlled access without persisting results? | Standard or secure view |
| Repeated expensive SQL fits native materialization and freshness rules? | Materialized view; verify refresh and rewrite eligibility |
| Need complex logic, historical versions or custom CDC correction? | Pipeline-managed aggregate or snapshot table |
| Repeating the same eligible query over unchanged data? | Use result caching as an additional optimization |

These mechanisms are complementary. A production architecture can use all four together.

## 11. Production architecture using all four mechanisms

Consider an enterprise financial data warehouse processing loan accounts, payments, customer information, repayment schedules, and delinquency events.

The business requires current outstanding balances, daily collection performance, monthly portfolio profitability, overdue loan summaries, historical regulatory reports, and real-time executive dashboards.

A suitable hybrid architecture would be:

[data-warehouse-diagram:materialization-enterprise-layers]

### 11.1 Define standard views for business semantics

```sql
CREATE VIEW vw_active_loans AS
SELECT
    loan_id,
    customer_id,
    branch_id,
    outstanding_balance
FROM fact_loans
WHERE loan_status = 'ACTIVE';
```

This establishes a consistent business definition for active loans.

### 11.2 Create materialized views for repetitive KPIs

```sql
CREATE MATERIALIZED VIEW mv_daily_collections AS
SELECT
    payment_date,
    branch_id,
    SUM(payment_amount) AS total_collection,
    COUNT(*) AS payment_count
FROM fact_payments
GROUP BY
    payment_date,
    branch_id;
```

This accelerates daily collection dashboards and potentially other compatible analytical queries.

### 11.3 Create aggregate tables for complex metrics

```sql
CREATE TABLE agg_monthly_portfolio_profitability (
    reporting_month DATE,
    portfolio_id BIGINT,
    interest_income DECIMAL(38, 2),
    fee_income DECIMAL(38, 2),
    operating_cost DECIMAL(38, 2),
    credit_loss DECIMAL(38, 2),
    net_profit DECIMAL(38, 2),
    last_updated_at TIMESTAMP
);
```

This table is maintained through a controlled transformation pipeline with reconciliation, historical correction, and audit capabilities.

For regulatory use cases, I would additionally maintain a reporting version or system-recorded timestamp so previously published reports can be reproduced.

### 11.4 Use result caching for repeated dashboard queries

When hundreds of executives open the same dashboard using the same eligible query and security context, the warehouse can potentially reuse an existing cached result.

This further reduces repeated computation.

The four mechanisms work together rather than replacing one another.

## 12. How would you manage materialization in production?

### 12.1 Identify high-value candidates

Before creating materialized views or aggregate tables, analyze warehouse query history.

Look for high-frequency queries, expensive joins, repeated aggregations, large scanned data volumes, dashboard concurrency, and common filtering patterns.

For example:

| Query                  | Daily executions | Average duration | Candidate priority      |
| ---------------------- | ---------------- | ---------------- | ----------------------- |
| Daily revenue          | 10,000           | 30 sec           | Very high               |
| Customer profitability | 2,000            | 120 sec          | Very high               |
| Product summary        | 500              | 20 sec           | High                    |
| Annual audit extract   | 1                | 300 sec          | Depends on business SLA |
| Customer lookup        | 20,000           | 0.1 sec          | Low                     |

Do not materialize every slow query. Consider total workload cost, latency requirements, and maintenance overhead.

### 12.2 Establish freshness SLAs

Different business metrics have different freshness requirements.

| Dataset                       | Illustrative freshness SLA   |
| ----------------------------- | ---------------------------- |
| Fraud monitoring              | Under 1 minute               |
| Payment collections           | 5 minutes                    |
| Outstanding balance dashboard | 15 minutes                   |
| Executive revenue dashboard   | 30 minutes                   |
| Customer profitability        | 24 hours                     |
| Regulatory snapshot           | Month-end reporting deadline |

For a five-minute SLA, scheduling a refresh every five minutes may be insufficient because refresh execution and upstream ingestion also require time.

### 12.3 Orchestrate dependencies

For explicitly managed materializations, an Airflow DAG can follow this architecture:

[data-warehouse-diagram:materialization-publication-workflow]

Avoid unnecessarily scheduling manual refreshes for warehouses that already provide appropriate automatic maintenance.

### 12.4 Implement data quality validation

Compare aggregate results against detailed source records.

```sql
SELECT SUM(amount) AS source_revenue
FROM fact_sales
WHERE sale_date = '2026-12-08';
```

```sql
SELECT SUM(total_revenue) AS aggregate_revenue
FROM agg_daily_sales
WHERE sale_date = '2026-12-08';
```

Compare both datasets at the same source snapshot or processing boundary.

Additional validations should cover record counts, duplicate aggregate keys, missing partitions, unexpected changes, null values, freshness violations, and financial reconciliation.

### 12.5 Monitor operational metrics

| Metric                             | Purpose                                |
| ---------------------------------- | -------------------------------------- |
| Last successful refresh            | Identify stale materializations        |
| Refresh duration                   | Detect performance degradation         |
| Refresh lag                        | Measure freshness                      |
| Refresh failure count              | Monitor reliability                    |
| Full refresh frequency             | Detect loss of incremental eligibility |
| Rows processed per refresh         | Understand maintenance overhead        |
| Query rewrite hit rate             | Measure optimizer adoption             |
| Result cache hit rate              | Measure cache effectiveness            |
| P95 query latency                  | Measure user experience                |
| Storage size                       | Control storage overhead               |
| Compute credits or bytes processed | Control operational costs              |
| Reconciliation differences         | Detect incorrect results               |

### 12.6 Handle concurrent refreshes and source updates

Production systems should prevent overlapping custom refresh operations that could overwrite each other's results.

Use transactional writes, stable source snapshots, orchestration locks, idempotent transformations, and appropriate workload isolation.

If multiple aggregate tables serve the same dashboard, individually fresh tables do not necessarily guarantee cross-table consistency.

For example, revenue might reflect the 10:00 AM source state while refunds reflect the 9:30 AM source state.

For critical reports, publish a common batch identifier, reporting watermark, or snapshot version across the relevant datasets.

### 12.7 Handle schema evolution

If the source schema changes, materialized views and aggregate tables may become invalid or produce incorrect business results.

Production practices include explicit column definitions instead of `SELECT *`, schema compatibility checks, dependency tracking, version-controlled DDL, automated testing, and controlled rebuild procedures.

Schema changes should be evaluated for both technical compatibility and business-semantic compatibility.

### 12.8 Ensure security and tenant isolation

This is particularly important in financial and multi-tenant enterprise warehouses.

Suppose an aggregate table combines data belonging to different customers or tenants.

Even if individual records are removed, the aggregated results can still disclose sensitive business information.

Where necessary, include `tenant_id` in the aggregation grain:

```sql
SELECT
    tenant_id,
    sale_date,
    region,
    SUM(amount) AS total_revenue
FROM fact_sales
GROUP BY
    tenant_id,
    sale_date,
    region;
```

Apply appropriate access controls and row-level security to materialized objects. Do not assume that security policies on the original tables automatically propagate to every derived physical object.

### 12.9 Periodically remove unused materializations

A materialized view that is refreshed every five minutes but accessed only once a month may be wasting considerable compute resources.

Review materialized objects periodically using query history, rewrite utilization, maintenance costs, storage consumption, and business ownership.

Remove unnecessary materializations after validating their dependencies.

## 13. Common interview follow-up questions

| Question                                                       | Answer                                                                                                                                         |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Can a standard view improve performance?                       | Indirectly, through optimization, pruning, and simplification, but it does not inherently precompute results.                                  |
| Can a materialized view contain stale data?                    | Yes, depending on the warehouse and whether it compensates for unrefreshed source changes.                                                     |
| Is a materialized view always faster than a table?             | No. Performance depends on data size, physical organization, refresh state, and query patterns.                                                |
| Can materialized views contain joins?                          | Depends on the engine. Redshift and BigQuery support certain joins, while standard Snowflake materialized views are limited to one base table. |
| Can an aggregate table be refreshed incrementally?             | Yes, using CDC, MERGE, affected-partition recomputation, or custom change processing.                                                          |
| Is a materialized view always an aggregate?                    | No. It can also represent eligible filters, projections, joins, or expressions.                                                                |
| Can we insert records directly into a materialized view?       | Generally no. Its contents are maintained from the defining query.                                                                             |
| Can a cached result serve a different query?                   | Generally not through final-result caching unless the engine recognizes it as an eligible equivalent query.                                    |
| Can a materialized view serve different queries?               | Yes, through compatible filtering, aggregation, and automatic query rewriting.                                                                 |
| Can an aggregate table preserve historical business snapshots? | Yes, if its grain and versioning strategy are designed accordingly.                                                                            |
| Does incremental refresh guarantee exactly-once processing?    | No. Correct incremental maintenance depends on the engine or pipeline's transactional guarantees.                                              |
| Does automatic refresh guarantee real-time freshness?          | No. Refresh scheduling, workload capacity, and query semantics determine freshness.                                                            |
| Should we materialize every expensive query?                   | No. Evaluate frequency, cost, storage, freshness, and maintenance overhead.                                                                    |
| Can result caching distort benchmark results?                  | Yes. Disable result caching when measuring actual query execution performance.                                                                 |

## 14. Senior data engineer interview answer

> Views, materialized views, aggregate tables, and cached query results serve different purposes in a data warehouse.
>
> A standard view is a logical abstraction that stores a SQL definition without physically storing its results. I use views primarily for semantic consistency, reusable business logic, and controlled data access.
>
> A materialized view physically stores precomputed results. It improves performance by reducing repeated scans, joins, and aggregations. Depending on the warehouse, materialized views can be refreshed manually, automatically, incrementally, or through full recomputation.
>
> Incremental refresh processes relevant source changes instead of rebuilding the entire result. This significantly reduces maintenance costs for large, append-heavy datasets, although complex joins, updates, deletes, and non-additive aggregations can make incremental maintenance more difficult.
>
> Automatic query rewriting allows the optimizer to transparently substitute an eligible materialized view for the original base-table query, without requiring consumers to modify their SQL.
>
> An aggregate table is a regular physical table maintained through ETL or ELT pipelines. I prefer aggregate tables for complex business transformations, custom CDC processing, historical snapshots, regulatory reporting, and explicit data quality requirements.
>
> A query result cache temporarily stores the final output of an executed query and reuses it when an eligible identical query is submitted again. It offers excellent performance on cache hits, but I would not rely on it alone for predictable performance SLAs.
>
> In production, I select the appropriate mechanism based on query frequency, computational cost, aggregation grain, freshness SLA, storage overhead, and maintenance complexity. I monitor refresh lag, query rewrite utilization, cache hit rates, reconciliation metrics, and total operating costs.
>
> For a large enterprise warehouse, I generally use a hybrid architecture: views for abstraction, materialized views for repetitive analytical computations, aggregate tables for complex business metrics, and result caching for repeated query execution.

## 15. Quick revision cheat sheet

**View — store the SQL**

Compute at query time. Best for abstraction, security, and reusable business logic.

**Materialized view — store the computed data**

Database-managed maintenance. Best for accelerating repetitive analytical workloads.

**Aggregate table — store business summaries**

Pipeline-managed maintenance. Best for complex metrics, historical reporting, and custom processing.

**Result cache — store the previous answer**

Temporary system-managed reuse. Best for repeated eligible queries.

**Incremental refresh — process the changes**

Avoid recomputing unchanged historical data wherever possible.

**Automatic query rewriting — transparently select precomputed data**

Accelerate existing queries without requiring users to explicitly reference materialized views.

**The most important principle:** Materialization is a trade-off between computation at query time and computation ahead of query time. A well-designed data warehouse minimizes total workload cost while preserving the required level of freshness, correctness, and performance.
