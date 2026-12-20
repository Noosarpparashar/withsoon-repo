# How would you approach optimizing a slow SQL query in a data warehouse?

SQL query optimization in a distributed data warehouse is the process of reducing query execution time, resource consumption, network communication, disk I/O, and compute costs without compromising the correctness of the results.

Unlike traditional transactional databases, where optimization frequently revolves around indexes, distributed data warehouse optimization primarily focuses on:

- Minimizing the amount of data scanned.
- Reducing intermediate data movement between workers.
- Selecting efficient join strategies.
- Improving partition pruning and data skipping.
- Reducing expensive sorting and aggregation operations.
- Avoiding data skew and disk spilling.
- Improving resource utilization and parallelism.

These principles apply to Amazon Redshift, Snowflake, Google BigQuery, Databricks SQL, Trino, and other distributed analytical engines, although their implementations differ.

## 1. Systematic approach to SQL query optimization

A production-grade optimization process should be driven by execution metrics rather than assumptions.

### Step 1: Understand the problem

Before modifying the query, determine whether the problem is related to SQL execution or the surrounding infrastructure.

For example, a query that takes 120 seconds might spend 90 seconds waiting for compute resources and only 30 seconds executing.

| Potential problem    | Metrics to examine                           |
| -------------------- | -------------------------------------------- |
| Slow storage reads   | Bytes scanned, scan throughput               |
| Insufficient memory  | Disk spill, memory utilization               |
| Expensive joins      | Join duration, input/output rows             |
| Network bottleneck   | Shuffle bytes, redistribution                |
| Data skew            | Maximum versus average worker execution time |
| Insufficient compute | CPU utilization, available workers           |
| High concurrency     | Queue time, concurrent queries               |
| Poor query design    | Repeated scans, exploding joins              |
| Stale statistics     | Estimated versus actual cardinality          |
| Lock contention      | Transaction and lock wait time               |

Increasing compute resources might temporarily improve performance, but it will not necessarily solve an inefficient execution plan.

### Step 2: Capture baseline metrics

Suppose a reporting query has the following hypothetical execution metrics.

| Metric             | Baseline    |
| ------------------ | ----------- |
| Execution time     | 180 seconds |
| Data scanned       | 800 GB      |
| Data shuffled      | 220 GB      |
| Intermediate rows  | 1.2 billion |
| Disk spill         | 45 GB       |
| Peak worker memory | 24 GB       |

These metrics establish a baseline against which subsequent optimizations can be evaluated.

## 2. How do you analyze the execution plan?

An execution plan describes how the query engine intends to execute a SQL statement.

It provides information about:

- Table scans and filters.
- Join algorithms and join order.
- Estimated row counts.
- Sorting and aggregation.
- Data redistribution between workers.
- Intermediate results and execution stages.
- Estimated execution costs.

### 2.1 Estimated plan vs actual execution profile

| Estimated execution plan                    | Actual execution profile            |
| ------------------------------------------- | ----------------------------------- |
| Generated before query execution            | Generated during or after execution |
| Uses statistics and cardinality estimates   | Uses actual runtime measurements    |
| Shows expected execution strategy           | Shows actual execution behavior     |
| Identifies potentially expensive operations | Identifies real bottlenecks         |
| Usually does not execute the complete query | Requires query execution            |

Both are important because an optimizer can underestimate the number of rows flowing through an operator, leading to an inefficient execution strategy.

### 2.2 Execution plan tools across warehouses

| Platform        | Planning and profiling tools                                          |
| --------------- | --------------------------------------------------------------------- |
| Amazon Redshift | `EXPLAIN`, `SYS_QUERY_HISTORY`, `SYS_QUERY_DETAIL`                    |
| Snowflake       | `EXPLAIN`, Query Profile, Query History, `GET_QUERY_OPERATOR_STATS()` |
| BigQuery        | Execution Graph, Execution Details, `INFORMATION_SCHEMA.JOBS*`        |
| Spark SQL       | `EXPLAIN FORMATTED`, Spark UI                                         |
| Trino           | `EXPLAIN`, `EXPLAIN ANALYZE`                                          |
| PostgreSQL      | `EXPLAIN ANALYZE`                                                     |

Redshift provides explicit redistribution indicators in its execution plans. Snowflake exposes operator-level execution statistics, while BigQuery provides a distributed stage execution graph; see the [BigQuery query-plan guide](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation).

### 2.3 Example SQL query

Consider an e-commerce data warehouse with the following tables.

| Table         | Number of rows | Illustrative size |
| ------------- | -------------- | ----------------- |
| fact_orders   | 2 billion      | 800 GB            |
| dim_customers | 50 million     | 20 GB             |
| dim_products  | 5 million      | 2 GB              |

Business requirement: Find the top 100 customers by total purchase amount during January 2026.

The snippets are separate examples for the indicated engines, not one sequential SQL script. They assume the named columns exist. Revenue examples use a common reporting currency; retain currency in the grain or apply approved conversions when combining currencies. Align timestamp boundaries with the intended business time zone.

```sql
SELECT
    c.customer_id,
    c.customer_name,
    SUM(o.order_amount) AS total_revenue
FROM fact_orders o
JOIN dim_customers c
    ON o.customer_id = c.customer_id
WHERE EXTRACT(YEAR FROM o.order_date) = 2026
  AND EXTRACT(MONTH FROM o.order_date) = 1
GROUP BY
    c.customer_id,
    c.customer_name
ORDER BY total_revenue DESC, c.customer_id
LIMIT 100;
```

Generate the execution plan in a warehouse that supports `EXPLAIN`:

```sql
EXPLAIN
SELECT
    c.customer_id,
    c.customer_name,
    SUM(o.order_amount) AS total_revenue
FROM fact_orders o
JOIN dim_customers c
    ON o.customer_id = c.customer_id
WHERE EXTRACT(YEAR FROM o.order_date) = 2026
  AND EXTRACT(MONTH FROM o.order_date) = 1
GROUP BY
    c.customer_id,
    c.customer_name
ORDER BY total_revenue DESC, c.customer_id
LIMIT 100;
```

### 2.4 Understanding the execution plan

A simplified hypothetical physical execution plan might look like this:

[data-warehouse-diagram:sql-hypothetical-execution-plan]

Potential problems include poor date pruning, expensive redistribution, joining before aggregation, grouping on customer names, and processing millions of groups before returning only 100 records.

### 2.5 What should you look for in an execution plan?

| Indicator                                      | Possible problem                     |
| ---------------------------------------------- | ------------------------------------ |
| Large table scan                               | Ineffective partition pruning        |
| High estimated cost                            | Potentially expensive operation      |
| Large broadcast                                | Incorrect join strategy              |
| Shuffle or exchange                            | Excessive network communication      |
| Nested-loop join                               | Expensive non-equality or cross join |
| Large sort                                     | High memory and CPU requirements     |
| Disk spilling                                  | Intermediate data exceeds memory     |
| Large join output                              | Fan-out or many-to-many relationship |
| Estimated and actual rows differ significantly | Cardinality estimation problem       |
| One worker substantially slower than others    | Data skew                            |
| Repeated table scans                           | Repeated computation                 |
| High queue time                                | Workload management problem          |

Remember that an estimated cost is not necessarily execution time. Cost values are generally engine-specific and should not be interpreted directly as milliseconds.

Also, operator durations may overlap because different stages and workers can execute concurrently.

## 3. How do you identify expensive scans, joins, sorts, and aggregations?

### 3.1 Identifying expensive scans

A scan becomes expensive when the warehouse reads substantially more data than the query requires.

Consider a table with five years of transaction history.

```sql
SELECT *
FROM fact_transactions
WHERE CAST(transaction_timestamp AS DATE)
      = DATE '2026-01-15';
```

Potential problems:

- The query retrieves all columns.
- A function is applied to the timestamp column.
- Partition pruning or block pruning may become less effective, depending on the optimizer.
- Only a small fraction of the table is required.

An improved query:

```sql
SELECT
    transaction_id,
    customer_id,
    transaction_amount
FROM fact_transactions
WHERE transaction_timestamp >= TIMESTAMP '2026-01-15 00:00:00'
  AND transaction_timestamp < TIMESTAMP '2026-01-16 00:00:00';
```

This allows compatible storage layouts to eliminate irrelevant blocks or partitions and avoids reading unnecessary columns.

If the table is explicitly partitioned by a separate `transaction_date` column, filter that column directly.

#### Scan metrics

| Metric                     | What it tells you                   |
| -------------------------- | ----------------------------------- |
| Bytes scanned              | Storage data processed              |
| Partitions scanned         | Effectiveness of partition pruning  |
| Blocks read                | Effectiveness of block elimination  |
| Columns scanned            | Effectiveness of projection pruning |
| Rows read vs rows returned | Filter selectivity                  |
| Scan duration              | Time spent reading data             |
| Cache hit statistics       | Benefit from cached storage reads   |

Suppose a query reads 9,800 out of 10,000 partitions but returns only one day of transactions.

That is a strong indication that the physical layout or filtering strategy should be investigated.

### 3.2 Identifying expensive joins

Joins become expensive when they process large inputs, redistribute large datasets, build oversized hash tables, or generate excessive output rows.

Consider:

```sql
SELECT
    o.order_id,
    p.payment_amount,
    s.shipment_id
FROM orders o
JOIN payments p
    ON o.order_id = p.order_id
JOIN shipments s
    ON o.order_id = s.order_id;
```

Suppose a single order has four payments and three shipments.

The result contains:

**One order × four payments × three shipments = 12 joined rows.**

This is a fan-out join.

At warehouse scale, it can generate billions of intermediate records and also produce incorrect business metrics.

[data-warehouse-diagram:sql-order-join-fanout]

If the required output is one row per order, aggregate the individual facts before joining:

```sql
WITH payment_summary AS (
    SELECT
        order_id,
        SUM(payment_amount) AS total_payment
    FROM payments
    GROUP BY order_id
),
shipment_summary AS (
    SELECT
        order_id,
        COUNT(*) AS shipment_count
    FROM shipments
    GROUP BY order_id
)
SELECT
    o.order_id,
    p.total_payment,
    s.shipment_count
FROM orders o
LEFT JOIN payment_summary p
    ON o.order_id = p.order_id
LEFT JOIN shipment_summary s
    ON o.order_id = s.order_id;
```

Now the joined result has at most one row per order, assuming `orders.order_id` is unique.

The rewritten query intentionally produces a different grain from the original query. It is appropriate when the business requirement is an order-level summary.

#### Join metrics

- Number of input rows on each side.
- Number of output rows.
- Build-side hash table size.
- Join algorithm.
- Broadcast and redistribution bytes.
- Disk spill.
- Worker-level execution skew.

A join receiving 100 million and 20 million rows but returning 2 billion rows deserves investigation, even when that expansion is logically valid.

### 3.3 Identifying expensive sorts

Sorting is expensive because it requires CPU, memory, and potentially network communication.

A comparison-based sort generally has time complexity:

**Comparison-sort complexity is generally O(N log N).**

Consider:

```sql
SELECT *
FROM fact_transactions
ORDER BY transaction_amount DESC;
```

If the table contains one billion rows, the warehouse may need to perform distributed sorting and merge the sorted results.

If the business requirement is only the top 100 transactions:

```sql
SELECT
    transaction_id,
    transaction_amount
FROM fact_transactions
ORDER BY transaction_amount DESC
LIMIT 100;
```

Many distributed engines can implement this using a Top-N strategy.

[data-warehouse-diagram:sql-distributed-top-n]

Each worker computes its local Top-N, and the final stage merges the candidates rather than globally sorting every row.

The underlying table may still need to be scanned in its entirety, but sorting and communication costs can be substantially reduced.

#### Common causes of expensive sorting

- Unnecessary `ORDER BY` inside intermediate queries.
- Window functions with large partitions.
- Sorting wide records.
- Global sorting of billions of rows.
- `DISTINCT` operations that use sort-based deduplication.
- Very large `OFFSET` values.

### 3.4 Identifying expensive aggregations

Consider:

```sql
SELECT
    customer_id,
    product_id,
    transaction_timestamp,
    SUM(transaction_amount)
FROM fact_transactions
GROUP BY
    customer_id,
    product_id,
    transaction_timestamp;
```

This aggregation may produce almost as many groups as the input records because the timestamp and other grouping columns create high cardinality.

The engine may need to maintain millions or billions of aggregate states.

For hash-based aggregation, approximate memory consumption depends on:

**Approximate aggregation state = Number of groups × State size per group, before execution overhead.**

For illustration, 100 million groups with an average state size of 100 bytes require approximately 10 GB before additional execution overhead.

If aggregate states exceed available worker memory, the warehouse may spill data to disk.

#### Aggregation metrics

| Metric                     | Interpretation                          |
| -------------------------- | --------------------------------------- |
| Input rows                 | Amount of data processed                |
| Output groups              | Grouping cardinality                    |
| Partial aggregation output | Effectiveness of local aggregation      |
| Shuffle bytes              | Cost of combining groups across workers |
| Peak memory                | Size of aggregate state                 |
| Disk spill                 | Memory pressure                         |
| CPU time                   | Aggregation computation cost            |

A `GROUP BY` that reduces one billion rows to 100 groups is generally much easier to manage than one producing 500 million groups.

## 4. How do you detect unnecessary data redistribution?

In a distributed data warehouse, data is processed across multiple compute nodes or workers.

When related records are not located on the same worker, the execution engine may need to move records across the network.

This process is called:

- Shuffle.
- Exchange.
- Redistribution.
- Repartitioning.

Data redistribution is necessary for many distributed joins, aggregations, and window functions. However, excessive redistribution can become one of the largest performance bottlenecks.

### 4.1 Example of unnecessary redistribution

Suppose two tables contain:

```text
fact_orders     : 800 GB
dim_customers   :  20 GB
```

The tables are physically distributed using different columns.

```text
fact_orders     → order_id
dim_customers   → customer_id
```

The query joins them using `customer_id`.

```sql
SELECT
    c.customer_name,
    SUM(o.order_amount)
FROM fact_orders o
JOIN dim_customers c
    ON o.customer_id = c.customer_id
GROUP BY c.customer_name;
```

The warehouse may need to redistribute records so that matching customer IDs are processed by the same worker.

[data-warehouse-diagram:sql-shuffle-versus-colocation]

Compatible distribution on the join key can eliminate join-time network redistribution in engines that support colocated joins.

### 4.2 Detecting redistribution in Amazon Redshift

Redshift provides explicit distribution indicators in its execution plans.

| Indicator           | Meaning                                     | Performance implication    |
| ------------------- | ------------------------------------------- | -------------------------- |
| `DS_DIST_NONE`      | Join inputs are colocated                   | Usually efficient          |
| `DS_DIST_ALL_NONE`  | Inner table is already replicated           | No redistribution required |
| `DS_BCAST_INNER`    | Inner input broadcast to compute nodes      | Good for small inputs      |
| `DS_DIST_INNER`     | Inner input redistributed                   | Depends on input size      |
| `DS_DIST_OUTER`     | Outer input redistributed                   | Potentially expensive      |
| `DS_DIST_BOTH`      | Both inputs redistributed                   | Potentially very expensive |
| `DS_DIST_ALL_INNER` | Inner input redistributed to a single slice | Poor parallelism           |

These indicators describe data movement rather than absolute query performance. A small broadcast can be cheaper than repartitioning a large fact table. See [Redshift redistribution indicators](https://docs.aws.amazon.com/redshift/latest/dg/c_data_redistribution.html).

For example:

```text
XN Hash Join DS_DIST_BOTH
    -> XN Seq Scan fact_orders
    -> XN Hash
        -> XN Seq Scan dim_customers
```

This indicates that both inputs need redistribution.

If this is a frequent, expensive join, consider compatible distribution keys.

Illustrative Redshift table definitions:

```sql
CREATE TABLE fact_orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_date DATE,
    order_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(order_date);
```

```sql
CREATE TABLE dim_customers (
    customer_id BIGINT,
    customer_name VARCHAR(200)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

An eligible join between these tables can avoid redistributing either input.

However, changing the distribution key may improve customer joins while making product joins more expensive. Distribution keys must be selected based on the overall workload, cardinality, and skew rather than a single query.

### 4.3 Detecting redistribution in BigQuery and Snowflake

| Platform  | What to examine                                                                         |
| --------- | --------------------------------------------------------------------------------------- |
| BigQuery  | Shuffle output bytes, spilled shuffle bytes, stage input/output records, partition skew |
| Snowflake | Network communication, join operator statistics, operator execution time, spilling      |
| Redshift  | Distribution indicators, distribution steps, data movement metrics                      |
| Spark SQL | Exchange operators, shuffle read/write bytes                                            |
| Trino     | Remote exchanges, repartitioning, broadcast distribution                                |

BigQuery uses distributed shuffle between execution stages. Unlike Redshift, BigQuery and Snowflake do not expose equivalent user-defined node-level `DISTKEY` controls for their standard tables. Their engines manage execution placement automatically.

### 4.4 Techniques to reduce redistribution

| Technique                  | Benefit                           | Trade-off                             |
| -------------------------- | --------------------------------- | ------------------------------------- |
| Filter before shuffle      | Fewer records transferred         | Depends on filter selectivity         |
| Project required columns   | Narrower intermediate records     | Requires careful column selection     |
| Broadcast small dimensions | Avoids shuffling large fact input | Replicates small input across workers |
| Colocate joins             | Avoids join redistribution        | Engine-specific; may introduce skew   |
| Preaggregate before joins  | Reduces intermediate records      | Must preserve business semantics      |
| Materialize common joins   | Avoids repeated computation       | Additional storage and refresh costs  |
| Handle hot keys            | Improves parallelism              | Additional implementation complexity  |

#### Example: reducing the width of shuffled records

Suppose a join redistributes 500 million records.

| Record width | Logical data volume |
| ------------ | ------------------- |
| 500 bytes    | 250 GB              |
| 100 bytes    | 50 GB               |
| 32 bytes     | 16 GB               |

By retaining only the join key and required measures, the logical volume can be reduced from 250 GB to 16 GB.

Actual network bytes depend on compression, encoding, execution strategy, and how much data is already local.

## 5. How do you reduce the amount of scanned data?

Reducing data scanned is particularly important in columnar cloud data warehouses because it can improve performance and reduce compute consumption or scan-based billing.

### 5.1 Use partition pruning

Suppose `fact_orders` contains five years of data and is partitioned by `order_date`.

Potentially inefficient query:

```sql
SELECT SUM(order_amount)
FROM fact_orders
WHERE EXTRACT(YEAR FROM order_date) = 2026
  AND EXTRACT(MONTH FROM order_date) = 1;
```

Prefer direct date-range predicates:

```sql
SELECT SUM(order_amount)
FROM fact_orders
WHERE order_date >= DATE '2026-01-01'
  AND order_date < DATE '2026-02-01';
```

This makes the intended date range explicit and is generally more portable across optimizers.

Some engines can automatically rewrite the first query into a pruning-friendly predicate, so verify the actual scan statistics before concluding that the rewrite is necessary. See [BigQuery partition pruning](https://docs.cloud.google.com/bigquery/docs/querying-partitioned-tables).

| Illustrative monthly partition scan | Partitions |
| --- | --- |
| Without effective pruning | 60 |
| With the known month selected | 1 |
| Skipped | 59 of 60 |

If the monthly partitions are equally sized, scanning only one out of 60 partitions reduces the relevant data volume by approximately 98.3%.

### 5.2 Use projection pruning

Avoid:

```sql
SELECT *
FROM fact_orders;
```

Prefer:

```sql
SELECT
    order_date,
    customer_id,
    order_amount
FROM fact_orders;
```

Columnar storage allows the engine to read only the referenced columns.

Consider a simplified table with 100 equally sized columns and 1 TB of data.

Reading three columns might require approximately 30 GB rather than 1 TB, ignoring differences in compression, column sizes, metadata, and other referenced columns.

Note that `SELECT * LIMIT 100` is not a reliable method of minimizing bytes scanned in an analytical warehouse.

### 5.3 Use clustering, sorting, and data skipping

Physical data organization determines how effectively a warehouse can eliminate irrelevant data blocks.

Suppose a table is sorted or clustered by `customer_id`.

```sql
SELECT SUM(order_amount)
FROM fact_orders
WHERE customer_id = 1001;
```

Conceptually, storage blocks contain the following ranges:

| Block   | Minimum customer ID | Maximum customer ID | Action |
| ------- | ------------------- | ------------------- | ------ |
| Block 1 | 1                   | 999                 | Skip   |
| Block 2 | 1,000               | 1,999               | Scan   |
| Block 3 | 2,000               | 2,999               | Skip   |
| Block 4 | 3,000               | 3,999               | Skip   |

Only the block whose range could contain customer 1001 needs to be examined.

#### Warehouse-specific implementation

| Platform                | Physical optimization                                                 |
| ----------------------- | --------------------------------------------------------------------- |
| Redshift                | Sort keys, automatic table optimization, zone maps                    |
| Snowflake               | Micro-partition pruning, clustering keys, Search Optimization Service |
| BigQuery                | Partitioning, clustering, clustered block pruning                     |
| Iceberg-based lakehouse | Partition transforms, file statistics, sorted data, compaction        |

These techniques have different maintenance and cost implications. For example, reclustering a large table consumes resources, while excessive partitioning can introduce metadata overhead.

### 5.4 Avoid unnecessary functions and implicit conversions

Consider a join between mismatched key types.

```sql
SELECT *
FROM fact_orders o
JOIN dim_customers c
    ON CAST(o.customer_id AS VARCHAR(30))
       = c.customer_id;
```

Potential problems include:

- Per-row conversion overhead.
- Less effective pruning.
- Reduced opportunities for colocated joins.
- Less accurate cardinality estimation in some engines.

Prefer consistent types across the warehouse:

```sql
ON o.customer_id = c.customer_id
```

Ideally, standardize data types during ingestion and transformation rather than repeatedly converting billions of records during reporting.

### 5.5 Avoid repeated scans

Consider:

```sql
SELECT
    (SELECT SUM(order_amount)
     FROM fact_orders
     WHERE status = 'COMPLETED') AS completed_amount,

    (SELECT SUM(order_amount)
     FROM fact_orders
     WHERE status = 'CANCELLED') AS cancelled_amount,

    (SELECT SUM(order_amount)
     FROM fact_orders
     WHERE status = 'PENDING') AS pending_amount;
```

Depending on the optimizer, this may scan the same table multiple times.

An improved version uses conditional aggregation:

```sql
SELECT
    SUM(
        CASE WHEN status = 'COMPLETED'
             THEN order_amount END
    ) AS completed_amount,

    SUM(
        CASE WHEN status = 'CANCELLED'
             THEN order_amount END
    ) AS cancelled_amount,

    SUM(
        CASE WHEN status = 'PENDING'
             THEN order_amount END
    ) AS pending_amount
FROM fact_orders;
```

All three measures can now be computed during one logical scan.

The omission of `ELSE 0` also preserves the original `SUM` behavior when no matching non-NULL amounts exist.

### 5.6 Use materialized views and aggregate tables

Suppose an executive dashboard repeatedly queries a transaction table containing two billion records.

```sql
SELECT
    order_date,
    region_id,
    SUM(order_amount)
FROM fact_orders
GROUP BY order_date, region_id;
```

Rather than scanning historical transaction records every time, maintain a daily aggregate:

```sql
CREATE TABLE agg_daily_regional_sales AS
SELECT
    order_date,
    region_id,
    SUM(order_amount) AS total_sales,
    COUNT(*) AS total_orders
FROM fact_orders
GROUP BY order_date, region_id;
```

Dashboard query:

```sql
SELECT
    order_date,
    SUM(total_sales) AS revenue
FROM agg_daily_regional_sales
WHERE order_date >= DATE '2026-01-01'
GROUP BY order_date;
```

Assuming five years of history and 100 regions:

| Dataset                  | Approximate rows      |
| ------------------------ | --------------------- |
| Transaction table        | 2 billion             |
| Daily regional aggregate | 182,600               |
| Row reduction            | Approximately 10,950× |

Materialized views may also allow supported warehouses to perform automatic query rewrites and incremental refreshes.

Production considerations include refresh frequency, late-arriving records, CDC updates, historical corrections, additional storage costs, and whether the aggregate table supports the required reporting grain.

## 6. How would you optimize window functions?

Window functions perform calculations across related rows while retaining individual records.

Examples include:

```sql
ROW_NUMBER()
RANK()
DENSE_RANK()
LAG()
LEAD()
SUM() OVER (...)
AVG() OVER (...)
```

They are widely used for deduplication, running totals, historical comparisons, sessionization, and financial reporting.

However, they can become expensive because distributed engines often need to repartition, sort, and buffer records.

### 6.1 Understand how window functions execute internally

Consider:

```sql
SELECT
    customer_id,
    order_id,
    order_date,
    order_amount,
    ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY order_date DESC
    ) AS rn
FROM fact_orders;
```

The engine generally performs the following operations unless the required distribution or ordering is already available.

[data-warehouse-diagram:sql-window-execution-stages]

Repartitioning and sorting are often the most expensive stages.

### 6.2 Filter data before applying window functions

Potentially inefficient approach:

```sql
WITH ranked_orders AS (
    SELECT
        customer_id,
        order_id,
        order_date,
        ROW_NUMBER() OVER (
            PARTITION BY customer_id
            ORDER BY order_date DESC, order_id DESC
        ) AS rn
    FROM fact_orders
)
SELECT *
FROM ranked_orders
WHERE rn = 1
  AND order_date >= DATE '2026-01-01'
  AND order_date < DATE '2026-02-01';
```

This calculates the latest order across the complete history of each customer and then checks whether that order belongs to January.

If the actual requirement is to retrieve each customer's latest order **within January**, filter before applying the window function.

```sql
WITH ranked_orders AS (
    SELECT
        customer_id,
        order_id,
        order_date,
        ROW_NUMBER() OVER (
            PARTITION BY customer_id
            ORDER BY order_date DESC, order_id DESC
        ) AS rn
    FROM fact_orders
    WHERE order_date >= DATE '2026-01-01'
      AND order_date < DATE '2026-02-01'
)
SELECT *
FROM ranked_orders
WHERE rn = 1;
```

If the original table contains two billion records and January contains 40 million records, only 2% of the original records need to participate in the window calculation.

**Important:** These two queries have different semantics. Filter placement must be determined by the business requirement.

### 6.3 Use QUALIFY where supported

BigQuery, Snowflake, and Redshift support the `QUALIFY` clause.

```sql
SELECT
    customer_id,
    order_id,
    order_date
FROM fact_orders
WHERE order_date >= DATE '2026-01-01'
  AND order_date < DATE '2026-02-01'
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY order_date DESC, order_id DESC
) = 1;
```

This simplifies window-based filtering and eliminates the need for an explicit outer query.

However, `QUALIFY` is primarily a syntactic convenience. It does not guarantee faster execution than an equivalent subquery.

### 6.4 Avoid global window partitions when unnecessary

Consider:

```sql
SELECT
    customer_id,
    order_amount,
    SUM(order_amount) OVER (
        ORDER BY order_date
        ROWS BETWEEN UNBOUNDED PRECEDING
                 AND CURRENT ROW
    ) AS running_total
FROM fact_orders;
```

There is no `PARTITION BY` clause. The query calculates a global running total.

Depending on the engine, this can introduce a substantial global ordering and coordination bottleneck.

If the requirement is a running total for each customer:

```sql
SELECT
    customer_id,
    order_date,
    order_amount,
    SUM(order_amount) OVER (
        PARTITION BY customer_id
        ORDER BY order_date, order_id
        ROWS BETWEEN UNBOUNDED PRECEDING
                 AND CURRENT ROW
    ) AS customer_running_total
FROM fact_orders;
```

Different customer partitions can be processed in parallel.

However, adding `PARTITION BY` changes the meaning of the calculation and must not be done solely to improve performance.

### 6.5 Reduce the number of rows using preaggregation

Suppose the business needs daily cumulative revenue.

A less efficient approach might calculate cumulative revenue at the transaction level and subsequently derive daily values.

A better approach is to aggregate by date first:

```sql
WITH daily_sales AS (
    SELECT
        order_date,
        SUM(order_amount) AS daily_revenue
    FROM fact_orders
    GROUP BY order_date
)
SELECT
    order_date,
    daily_revenue,
    SUM(daily_revenue) OVER (
        ORDER BY order_date
        ROWS BETWEEN UNBOUNDED PRECEDING
                 AND CURRENT ROW
    ) AS cumulative_revenue
FROM daily_sales;
```

| Window calculation grain | Illustrative input rows |
| --- | --- |
| Transaction-level window | 2 billion |
| Daily-level window over the stated five-year period | About 1,826 |

The aggregation still processes the source transactions, but the window sorting and calculation operate on only approximately 1,826 records.

This is especially useful for financial reporting, daily account summaries, revenue trends, and cumulative KPIs.

### 6.6 Reuse compatible window specifications

Consider:

```sql
SELECT
    customer_id,
    order_date,

    SUM(order_amount) OVER (
        PARTITION BY customer_id
        ORDER BY order_date, order_id
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS running_sum,

    AVG(order_amount) OVER (
        PARTITION BY customer_id
        ORDER BY order_date, order_id
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS running_avg,

    COUNT(*) OVER (
        PARTITION BY customer_id
        ORDER BY order_date, order_id
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS running_count

FROM fact_orders;
```

All three window functions use compatible partitioning, ordering and frames. This example defines row-by-row cumulative metrics with a stable order-ID tie-breaker. A default or explicit `RANGE` frame can instead include all peers with the same ordering value, so choose frames according to the required result. Redshift requires an explicit frame for ordered aggregate windows; see [window-function syntax](https://docs.aws.amazon.com/redshift/latest/dg/c_Window_functions.html).

A capable optimizer may reuse the same redistribution and sorting work.

In contrast, window functions with unrelated specifications may require separate sorts or exchanges:

```sql
ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY order_date
)
```

```sql
ROW_NUMBER() OVER (
    PARTITION BY product_id
    ORDER BY order_amount DESC
)
```

```sql
ROW_NUMBER() OVER (
    PARTITION BY region_id
    ORDER BY order_date DESC
)
```

These calculate different business metrics and may require three different data organizations.

Where the SQL dialect supports named windows, they can help maintain consistent specifications. They do not inherently guarantee physical sort reuse.

### 6.7 Use bounded window frames when appropriate

Consider a rolling average over the latest seven observations.

```sql
SELECT
    customer_id,
    order_date,
    order_amount,
    AVG(order_amount) OVER (
        PARTITION BY customer_id
        ORDER BY order_date, order_id
        ROWS BETWEEN 6 PRECEDING
                 AND CURRENT ROW
    ) AS rolling_avg
FROM fact_orders;
```

A bounded frame can reduce buffering requirements for some window operations.

BigQuery specifically recommends examining large analytic partitions and using appropriate bounded frames when addressing window-related memory problems; see [window-related memory troubleshooting](https://docs.cloud.google.com/bigquery/docs/troubleshoot-queries).

However:

- Seven rows are not necessarily seven calendar days.
- `ROWS` and `RANGE` have different semantics.
- The engine might already execute cumulative aggregates using constant-size state.
- Bounded frames do not necessarily eliminate the preceding sort.

### 6.8 Handle skewed window partitions

Suppose customer transaction counts are distributed as follows:

| Customer   | Transactions |
| ---------- | ------------ |
| Customer A | 10,000       |
| Customer B | 15,000       |
| Customer C | 12,000       |
| Customer D | 500 million  |

If the query uses:

```sql
PARTITION BY customer_id
```

Customer D's partition can dominate execution time and memory consumption.

Possible solutions include preaggregating data, isolating unusually large partitions, using specialized incremental calculations, and choosing finer partitioning where the business semantics permit it.

Blindly salting a window partition is not safe. Functions such as `ROW_NUMBER`, `LAG`, and running totals depend on ordering across the entire logical partition.

## 7. How would you optimize large GROUP BY operations?

Distributed aggregations generally involve local aggregation, redistribution by grouping keys, and final aggregation.

Consider:

```sql
SELECT
    customer_id,
    SUM(order_amount)
FROM fact_orders
GROUP BY customer_id;
```

[data-warehouse-diagram:sql-local-final-aggregation]

The following techniques help optimize this process.

### 7.1 Reduce grouping cardinality

Potentially expensive query:

```sql
SELECT
    customer_id,
    customer_name,
    customer_email,
    customer_address,
    SUM(order_amount) AS revenue
FROM sales
GROUP BY
    customer_id,
    customer_name,
    customer_email,
    customer_address;
```

Grouping on wide strings increases hash key size, comparison costs, and memory requirements.

Where the dimension attributes are functionally dependent on a unique customer key and the required semantics permit it, aggregate using the customer ID and join the attributes afterward.

```sql
WITH customer_sales AS (
    SELECT
        customer_id,
        SUM(order_amount) AS revenue
    FROM fact_orders
    GROUP BY customer_id
)
SELECT
    c.customer_id,
    c.customer_name,
    c.customer_email,
    c.customer_address,
    s.revenue
FROM customer_sales s
JOIN dim_customers c
    ON s.customer_id = c.customer_id;
```

Benefits include smaller grouping keys, narrower intermediate records, and potentially fewer rows participating in the dimension join.

If `dim_customers` is an SCD Type 2 dimension, use the appropriate surrogate key or explicitly select the correct dimension version. Otherwise, the rewritten query could duplicate historical revenue or associate it with incorrect attributes.

### 7.2 Choose the correct aggregation grain

Suppose the business wants daily revenue.

Avoid grouping at unnecessary levels of detail:

```sql
SELECT
    transaction_timestamp,
    customer_id,
    product_id,
    SUM(transaction_amount)
FROM fact_transactions
GROUP BY
    transaction_timestamp,
    customer_id,
    product_id;
```

Instead:

```sql
SELECT
    transaction_date,
    SUM(transaction_amount) AS revenue
FROM fact_transactions
GROUP BY transaction_date;
```

The first query may create hundreds of millions of groups, while the second may create fewer than 2,000 groups across five years.

Grouping cardinality is one of the most important factors determining aggregation resource requirements.

### 7.3 Preaggregate before large joins

Suppose `fact_orders` contains two billion records and `dim_customers` contains 50 million customers.

Original query:

```sql
SELECT
    c.region_id,
    SUM(o.order_amount) AS revenue
FROM fact_orders o
JOIN dim_customers c
    ON o.customer_id = c.customer_id
GROUP BY c.region_id;
```

An alternative:

```sql
WITH customer_sales AS (
    SELECT
        customer_id,
        SUM(order_amount) AS revenue
    FROM fact_orders
    GROUP BY customer_id
)
SELECT
    c.region_id,
    SUM(s.revenue) AS revenue
FROM customer_sales s
JOIN dim_customers c
    ON s.customer_id = c.customer_id
GROUP BY c.region_id;
```

If the aggregation reduces two billion records to 50 million customers, the join processes a 40-times smaller fact input.

This technique works particularly well for additive measures and many-to-one dimension joins.

It is not universally faster. If a dimension filter eliminates 99% of customers, joining or semijoin filtering before aggregation may be preferable.

### 7.4 Use approximate aggregations when exactness is unnecessary

Exact distinct counting can be expensive:

```sql
SELECT
    event_date,
    COUNT(DISTINCT user_id) AS unique_users
FROM fact_events
GROUP BY event_date;
```

For exploratory analytics, consider an approximate cardinality function where supported.

```sql
SELECT
    event_date,
    APPROX_COUNT_DISTINCT(user_id) AS unique_users
FROM fact_events
GROUP BY event_date;
```

Approximate algorithms such as HyperLogLog maintain compact, mergeable summaries instead of tracking every distinct value.

| Property or workload | Exact distinct count | Approximate distinct count |
| --- | --- | --- |
| Result | Exact | Estimated |
| State at high cardinality | Can be large | Compact mergeable sketch |
| Scaling cost | Can be expensive | Often lower |
| Financial reconciliation | Preferred when exactness is required | Use only if explicitly approved |
| Website and exploratory analytics | Valid when exactness is needed | Often a useful trade-off |

The `APPROX_COUNT_DISTINCT` example follows dialects such as BigQuery and Snowflake. Redshift uses its own syntax, such as `APPROXIMATE COUNT(DISTINCT user_id)`.

Approximate results are useful for active users, unique visitors, monitoring, and exploratory dashboards.

Do not substitute approximate results for exact values in regulatory reporting, billing, financial reconciliation, or contractual KPIs unless explicitly permitted.

### 7.5 Handle skewed GROUP BY keys using salting

Suppose the distribution of orders by region is:

| Illustrative grouping key | Share of orders |
| --- | --- |
| India | 70% |
| USA | 10% |
| UK | 8% |
| Germany | 7% |
| Others | 5% |

If the engine redistributes raw records by region, the India group may send a disproportionate amount of data to one worker.

For mergeable aggregations such as `SUM`, salting can distribute the hot key across multiple intermediate groups.

Conceptual SQL using a dialect-dependent `HASH` function:

```sql
WITH salted_data AS (
    SELECT
        region,
        MOD(
            MOD(HASH(order_id), 16) + 16,
            16
        ) AS salt,
        order_amount
    FROM fact_orders
),
partial_aggregation AS (
    SELECT
        region,
        salt,
        SUM(order_amount) AS partial_amount
    FROM salted_data
    GROUP BY region, salt
)
SELECT
    region,
    SUM(partial_amount) AS total_amount
FROM partial_aggregation
GROUP BY region;
```

[data-warehouse-diagram:sql-salted-aggregation]

The final aggregation merges the 16 partial sums into the original India group.

Salting is appropriate for mergeable calculations such as `SUM`, `COUNT`, `MIN`, and `MAX`. For `AVG`, maintain both partial sum and partial count.

It is more complicated for exact distinct counts, medians, and order-dependent functions.

Also, modern engines may already perform effective local aggregation, making manual salting unnecessary. Always inspect the runtime profile before introducing it.

### 7.6 Maintain incremental aggregate tables

Suppose a daily job recomputes five years of revenue every morning:

```sql
SELECT
    order_date,
    region_id,
    SUM(order_amount)
FROM fact_orders
GROUP BY order_date, region_id;
```

Instead, maintain an incremental aggregate table and recompute only affected dates or groups.

For example, calculate the latest affected day:

```sql
SELECT
    order_date,
    region_id,
    SUM(order_amount) AS total_revenue
FROM fact_orders
WHERE order_date = DATE '2026-12-07'
GROUP BY order_date, region_id;
```

Then atomically replace or merge the corresponding aggregate records.

Production requirements include idempotent updates, historical correction handling, delete propagation, late-arriving data, and periodic reconciliation with the source facts.

## 8. How do statistics and cardinality estimation affect query performance?

A cost-based optimizer uses table and column statistics to select an execution strategy.

Relevant statistics include:

- Total number of rows.
- Number of distinct values.
- Minimum and maximum values.
- NULL percentages.
- Value distributions.
- Average row width.
- Estimated predicate selectivity.

### Example: incorrect broadcast join selection

Suppose the optimizer estimates that a filtered customer table contains only 10,000 records.

However, the actual filtered result contains 50 million records.

| Metric                          | Estimated | Actual     |
| ------------------------------- | --------- | ---------- |
| Customer records                | 10,000    | 50 million |
| Input size at 200 bytes per row | 2 MB      | 10 GB      |
| Cardinality estimation error    | —         | 5,000×     |

The optimizer might select a broadcast join based on the expected 2 MB input, even though broadcasting 10 GB to every compute node could be expensive.

Consequences include excessive network communication, oversized hash tables, memory pressure, and disk spilling.

### How do you resolve this?

In Amazon Redshift, refresh statistics where necessary:

```sql
ANALYZE fact_orders;
ANALYZE dim_customers;
```

Also investigate unsorted data and table maintenance requirements.

```sql
VACUUM SORT ONLY fact_orders;
```

Redshift supports automatic statistics collection and automatic vacuum operations, so manual maintenance should be based on observed table conditions rather than blindly scheduled for every table.

Snowflake and BigQuery manage much of their optimizer metadata automatically. In these systems, focus more on query structure, data organization, declared constraints where appropriate, and actual execution behavior.

Other causes of inaccurate cardinality estimates include correlated predicates, highly skewed distributions, complex expressions, and user-defined functions.

## 9. How do you identify and resolve disk spilling?

Distributed operators such as hash joins, hash aggregations, and sorts require execution memory.

When intermediate results exceed available memory, the engine may write temporary data to local disk or remote storage.

This is known as spilling.

[data-warehouse-diagram:sql-spill-working-state]

Spilling allows queries to continue instead of immediately failing, but repeated disk reads and writes can substantially increase execution time.

Remote spilling is particularly expensive because it also involves network communication.

### Platform-specific monitoring

| Platform  | Spill indicators                                           |
| --------- | ---------------------------------------------------------- |
| Redshift  | Local and remote spilled blocks in `SYS_QUERY_DETAIL`      |
| Snowflake | Bytes spilled to local and remote storage in Query Profile |
| BigQuery  | Shuffle output bytes spilled to disk                       |
| Spark SQL | Memory bytes spilled, disk bytes spilled                   |

Redshift exposes local and remote spilled-block statistics, while Snowflake provides operator-level spilling details.

### Optimization strategies

First, reduce the amount of intermediate data through filtering, projection, preaggregation, better join strategies, and skew mitigation.

If the query is already efficient but its legitimate working set exceeds available memory, consider increasing compute resources.

| Problem                                      | Appropriate scaling approach                    |
| -------------------------------------------- | ----------------------------------------------- |
| Individual Snowflake query needs more memory | Larger warehouse                                |
| Snowflake queries waiting due to concurrency | Multi-cluster warehouse or workload isolation   |
| BigQuery compute contention                  | Evaluate slot capacity and reservations         |
| Redshift memory pressure                     | Evaluate WLM, concurrency, and compute capacity |
| Excessive intermediate data                  | Optimize query rather than immediately scaling  |

Scaling resources can be a legitimate optimization, but the additional cost should be justified by improved SLA compliance or overall workload throughput.

## 10. End-to-end SQL query optimization example

Consider the original business requirement:

**Find the top 100 customers by total purchase amount during January 2026.**

Assume the following conditions:

- `fact_orders` contains two billion records.
- `order_date` is a pruning-friendly storage column.
- `dim_customers` contains one unique record per customer.
- Every order has a valid matching customer.
- Revenue must be calculated exactly.

### 10.1 Original query

```sql
SELECT
    c.customer_id,
    c.customer_name,
    SUM(o.order_amount) AS total_revenue
FROM fact_orders o
JOIN dim_customers c
    ON o.customer_id = c.customer_id
WHERE EXTRACT(YEAR FROM o.order_date) = 2026
  AND EXTRACT(MONTH FROM o.order_date) = 1
GROUP BY
    c.customer_id,
    c.customer_name
ORDER BY total_revenue DESC, c.customer_id
LIMIT 100;
```

Potential inefficiencies include poor pruning, large join inputs, wider grouping keys, and unnecessary processing of customer attributes.

### 10.2 Optimized query

```sql
WITH customer_revenue AS (
    SELECT
        customer_id,
        SUM(order_amount) AS total_revenue
    FROM fact_orders
    WHERE order_date >= DATE '2026-01-01'
      AND order_date < DATE '2026-02-01'
    GROUP BY customer_id
),
top_customers AS (
    SELECT
        customer_id,
        total_revenue
    FROM customer_revenue
    ORDER BY
        total_revenue DESC,
        customer_id
    LIMIT 100
)
SELECT
    c.customer_id,
    c.customer_name,
    t.total_revenue
FROM top_customers t
JOIN dim_customers c
    ON t.customer_id = c.customer_id
ORDER BY
    t.total_revenue DESC,
    c.customer_id;
```

Both baseline and optimized queries use `customer_id` for the same deterministic tie-breaking policy. Without a shared policy, equal-revenue customers at the Top-100 boundary can produce different valid result sets.

### 10.3 Execution strategy comparison

[data-warehouse-diagram:sql-top-customers-strategy]

The optimized strategy reduces the fact-side join input from 100 million records to 100 records.

That is a one-million-times reduction in fact-side join cardinality.

However, this does not guarantee a one-million-times improvement in execution time. The source scan and aggregation still need to execute, and the customer dimension may still require a substantial scan.

#### When is this rewrite unsafe?

The rewrite is not necessarily equivalent if:

- Some customer IDs do not have matching dimension records.
- The customer dimension contains duplicate IDs.
- The customer dimension is SCD Type 2 with multiple historical versions.
- The query filters customers by region, status, or eligibility before ranking.
- Revenue allocation depends on dimension attributes.

For example, if the requirement is the top 100 active customers, selecting the top 100 before filtering active customers could return fewer than 100 records and exclude eligible customers.

Therefore, optimization must preserve business semantics before improving performance.

## 11. How do you measure whether your optimization was successful?

Optimization should be evaluated using several dimensions:

1. Query execution time.
2. Resource consumption.
3. Infrastructure cost.
4. Result correctness.
5. Performance under realistic concurrency.

### 11.1 Compare execution metrics

Suppose the following hypothetical results were obtained after optimizing the query.

The following values are an illustrative benchmark, not measurements from a live warehouse. Execution time falls from 180 to 12 seconds, a 15× speedup.

| Metric             | Before      | After      | Reduction |
| ------------------ | ----------- | ---------- | --------- |
| Execution time     | 180 sec     | 12 sec     | 93.3%     |
| Data scanned       | 800 GB      | 45 GB      | 94.4%     |
| Data shuffled      | 220 GB      | 8 GB       | 96.4%     |
| Intermediate rows  | 1.2 billion | 25 million | 97.9%     |
| Disk spill         | 45 GB       | 0 GB       | 100%      |
| Peak worker memory | 24 GB       | 5 GB       | 79.2%     |

A successful optimization generally reduces the amount of work performed, not merely the time taken to perform the same amount of work.

### 11.2 Calculate speedup and percentage improvement

**Speedup = Original execution time / Optimized execution time.**

**Time reduction (%) = (Original time − Optimized time) / Original time × 100.**

For the example, speedup = 180 / 12 = **15×**, and time reduction = (180 − 12) / 180 × 100 = **93.33%**. The query saves **168 seconds per execution**.

### 11.3 Control caching and benchmarking conditions

A common mistake is comparing a cold execution of the original query with a cached execution of the optimized query.

For a fair benchmark, use comparable conditions:

| Factor                | Requirement                          |
| --------------------- | ------------------------------------ |
| Data                  | Same source snapshot                 |
| Compute               | Same warehouse size or slot capacity |
| Concurrency           | Similar workload conditions          |
| Result cache          | Disabled or measured separately      |
| Storage cache         | Comparable warm or cold conditions   |
| SQL parameters        | Same values                          |
| User permissions      | Same access and filtering policies   |
| Execution repetitions | Multiple runs                        |

For Snowflake, disable persisted query result reuse for the session:

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

For Redshift:

```sql
SET enable_result_cache_for_session TO OFF;
```

For BigQuery, set `useQueryCache` to `false` in the query job configuration.

Disabling result caching does not necessarily disable lower-level storage or data caches.

Ideally, execute both queries multiple times and compare median and tail latencies rather than relying on a single execution.

### 11.4 Measure P50, P95, and P99 latency

Suppose a dashboard executes the query thousands of times daily.

Compare percentile measurements from repeated runs under comparable conditions; no measured percentile values are assumed here.

| Percentile | Meaning                                   |
| ---------- | ----------------------------------------- |
| P50        | Median query execution time               |
| P95        | 95% of executions finish within this time |
| P99        | 99% of executions finish within this time |

For production systems, P95 and P99 are often more meaningful than average execution time because they expose intermittent resource contention, skew, and queueing problems.

### 11.5 Validate result correctness

Performance improvements are meaningless if the optimized query produces incorrect results.

Validate:

- Output row counts.
- Business keys and uniqueness.
- Aggregate totals.
- NULL handling.
- Duplicate handling.
- Historical dimension associations.
- Decimal precision.
- Date boundaries.
- Ranking and tie-breaking.

For exact output comparison, use set differences in both directions:

```sql
WITH old_result AS (
    -- Original query
),
new_result AS (
    -- Optimized query
)
SELECT *
FROM (
    SELECT * FROM old_result
    EXCEPT DISTINCT
    SELECT * FROM new_result
) old_minus_new

UNION ALL

SELECT *
FROM (
    SELECT * FROM new_result
    EXCEPT DISTINCT
    SELECT * FROM old_result
) new_minus_old;
```

The expected result is zero records.

The syntax above uses `EXCEPT DISTINCT`; in engines that use plain `EXCEPT`, adjust accordingly.

Because set differences eliminate duplicates, this validation alone does not guarantee identical duplicate multiplicities. For results containing duplicate rows, additionally compare grouped row counts or use `EXCEPT ALL` where supported.

### 11.6 Measure financial impact

Suppose an illustrative BigQuery on-demand workload is billed at $6.25 per TiB processed, and the query runs 1,000 times per day.

Assume billed data decreases from 0.8 TiB to 0.045 TiB per execution.

#### Illustrative warehouse cost savings

| Explicit billing-model input | Value |
| --- | --- |
| Billed volume before | 0.8 TiB/query |
| Billed volume after | 0.045 TiB/query |
| Assumed charge | $6.25/TiB |
| Executions per day | 1,000 |

| Result | Estimate |
| --- | --- |
| Original daily cost | $5,000.00 |
| Optimized daily cost | $281.25 |
| Daily savings | $4,718.75 |
| Savings over 30 days | $141,562.50 |

These billed-volume assumptions are separate from the earlier GB execution-profile examples. The calculation assumes every execution is billed for the specified volume and excludes discounts, free usage, cache hits and other charges.

This is a hypothetical pricing model, not a verified current regional price quotation.

Different warehouses require different cost measurement approaches.

| Warehouse               | Cost optimization metrics                                       |
| ----------------------- | --------------------------------------------------------------- |
| BigQuery on-demand      | Bytes billed                                                    |
| BigQuery capacity-based | Slot consumption, reservation utilization                       |
| Snowflake               | Credit consumption, warehouse runtime, attributed compute costs |
| Redshift provisioned    | Cluster runtime, resource utilization, workload throughput      |
| Redshift Serverless     | RPU consumption and execution duration                          |
| Spark on EMR            | Instance-hours, executor utilization, storage requests          |

A faster query does not necessarily translate into proportional monetary savings in a fixed-capacity warehouse. It might instead improve throughput, reduce contention, or allow the organization to reduce provisioned capacity.

## 12. How do you monitor slow SQL queries in production?

In an enterprise warehouse, SQL optimization should be an ongoing engineering process rather than a one-time manual activity.

### 12.1 Amazon Redshift

Identify expensive recent queries:

```sql
SELECT
    query_id,
    status,
    start_time,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    queue_time / 1000000.0 AS queue_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    query_text
FROM sys_query_history
WHERE start_time >= DATEADD(day, -1, GETDATE())
  AND status = 'success'
ORDER BY execution_time DESC
LIMIT 20;
```

Investigate individual execution steps:

```sql
SELECT *
FROM sys_query_detail
WHERE query_id = 123456;
```

Look for expensive scan, join, distribute, sort, and aggregation steps, including local and remote spilling.

### 12.2 Snowflake

```sql
SELECT
    query_id,
    query_text,
    total_elapsed_time / 1000.0 AS elapsed_seconds,
    execution_time / 1000.0 AS execution_seconds,
    bytes_scanned,
    partitions_scanned,
    partitions_total,
    bytes_spilled_to_local_storage,
    bytes_spilled_to_remote_storage
FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD(day, -1, CURRENT_TIMESTAMP())
  AND execution_status = 'SUCCESS'
ORDER BY execution_time DESC
LIMIT 20;
```

Retrieve operator-level statistics for an eligible query:

```sql
SELECT *
FROM TABLE(
    GET_QUERY_OPERATOR_STATS('<query_id>')
);
```

Snowflake Query Profile provides operator-level information to help identify exploding joins, ineffective pruning, and memory spilling; see [GET_QUERY_OPERATOR_STATS](https://docs.snowflake.com/en/sql-reference/functions/get_query_operator_stats). The function requires an eligible completed query, available history and appropriate warehouse privileges.

### 12.3 Google BigQuery

```sql
SELECT
    job_id,
    user_email,
    creation_time,
    TIMESTAMP_DIFF(
        start_time,
        creation_time,
        MILLISECOND
    ) AS queue_ms,
    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_ms,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms,
    cache_hit,
    query
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 1 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND error_result IS NULL
ORDER BY total_slot_ms DESC
LIMIT 20;
```

Replace `region-us` with the applicable data location.

Use the execution graph to identify expensive stages, high-cardinality joins, shuffle pressure, and worker imbalance; see [BigQuery performance insights](https://docs.cloud.google.com/bigquery/docs/query-insights).

These monitoring queries require appropriate permissions, and history availability or reporting latency varies by platform.

### 12.4 Build a centralized query performance monitoring framework

[data-warehouse-diagram:sql-performance-monitoring-loop]

Maintain a centralized table such as `warehouse_query_performance` containing:

| Column            | Purpose                             |
| ----------------- | ----------------------------------- |
| query_id          | Individual execution identifier     |
| query_fingerprint | Normalized query identity           |
| warehouse_name    | Execution environment               |
| user_name         | Workload owner                      |
| execution_time_ms | Runtime                             |
| queue_time_ms     | Resource contention                 |
| bytes_scanned     | Scan efficiency                     |
| bytes_shuffled    | Network efficiency, where available |
| spill_bytes       | Memory pressure                     |
| compute_consumed  | Resource consumption                |
| estimated_cost    | Cost attribution                    |
| execution_date    | Historical trend analysis           |
| query_status      | Success or failure                  |

Example alerting thresholds:

| Alert               | Illustrative threshold                 |
| ------------------- | -------------------------------------- |
| Query regression    | P95 latency increases by more than 50% |
| SLA violation       | Execution exceeds 300 seconds          |
| Excessive scanning  | Data scanned exceeds 1 TB              |
| Memory pressure     | Remote spilling detected               |
| Concurrency problem | Queue time exceeds 60 seconds          |
| Cost anomaly        | Daily query cost doubles               |

Thresholds should be configured according to the workload rather than applied universally.

Query fingerprints allow you to identify repeated query patterns even when individual executions use different literal values. Restrict access to query texts because they may contain sensitive business information.

## 13. Common SQL performance problems and their solutions

| Performance problem             | Recommended investigation or optimization              |
| ------------------------------- | ------------------------------------------------------ |
| Full table scan                 | Partition pruning, sort keys, clustering               |
| Reading unnecessary columns     | Projection pruning                                     |
| Excessive shuffle               | Filter, preaggregate, reduce record width              |
| Large broadcast join            | Review build-side cardinality and join strategy        |
| Exploding join                  | Validate join grain and key uniqueness                 |
| Expensive global sorting        | Top-N, remove unnecessary ordering                     |
| High-cardinality aggregation    | Reduce grouping dimensions and key width               |
| Expensive exact distinct count  | Approximate algorithms where permitted                 |
| Large window partitions         | Filter or preaggregate where semantically valid        |
| Skewed join keys                | Hot-key isolation, adaptive execution, salting         |
| Disk spilling                   | Reduce intermediate state or increase available memory |
| Repeated table scans            | Conditional aggregation or materialization             |
| Expensive recurring dashboards  | Materialized views or aggregate tables                 |
| Incorrect cardinality estimates | Statistics and query structure                         |
| High queue time                 | Workload management and isolation                      |
| Repeated transformations        | Persist reusable intermediate datasets                 |
| Implicit type conversion        | Standardize column data types                          |
| Large pagination offset         | Keyset pagination where appropriate                    |
| Excessive compute costs         | Reduce work and right-size compute                     |

## 14. Production query optimization checklist

#### SQL optimization checklist

**Diagnosis**

- Capture baseline execution metrics

- Separate execution time from queue time

- Analyze estimated and actual execution plans

- Identify bottlenecks on the execution critical path

**Query and storage optimization**

- Verify partition and column pruning

- Inspect join cardinality and fan-out

- Reduce unnecessary data redistribution

- Check expensive sorts and window functions

- Review GROUP BY cardinality

- Investigate skew and disk spilling

- Evaluate statistics and physical table layout

**Validation and deployment**

- Compare results against the original query

- Benchmark under comparable conditions

- Measure P50, P95 and P99 latency

- Compare compute consumption and cost

- Test under realistic concurrency

- Deploy with regression monitoring and rollback capability

## 15. Interview-ready answer

If I encounter a slow SQL query in a distributed data warehouse, I first capture baseline metrics such as execution time, queue time, bytes scanned, shuffle volume, intermediate row counts, memory consumption, and disk spilling.

I then analyze the estimated execution plan and actual runtime profile to identify whether the bottleneck is caused by inefficient scans, join strategies, data redistribution, sorting, high-cardinality aggregations, data skew, or resource contention.

For scan optimization, I focus on partition pruning, projection pruning, clustering, sort keys, and pruning-friendly predicates. For joins, I examine cardinality estimates, join strategies, distribution, and potential fan-out. Wherever business semantics allow, I filter and preaggregate datasets before joining.

For window functions, I reduce the input data volume, avoid unnecessary global sorting, reuse compatible window specifications, and manage large or skewed partitions. For aggregations, I reduce grouping cardinality, leverage partial aggregation, maintain incremental aggregate tables, and use approximate algorithms only when exact results are unnecessary.

If intermediate results spill to storage, I first attempt to reduce memory requirements through query optimization. If the legitimate working set still exceeds available resources, I evaluate compute scaling and workload management.

Finally, I validate the correctness of the optimized results, benchmark both queries under comparable conditions, and measure improvements in execution latency, scan volume, shuffle volume, compute consumption, and cost. I also test under realistic production concurrency to ensure the optimization does not negatively affect other workloads.

**The fundamental principle of distributed SQL optimization is to read less data, move less data, maintain less intermediate state, perform less computation, and maximize parallelism while preserving business correctness.**
