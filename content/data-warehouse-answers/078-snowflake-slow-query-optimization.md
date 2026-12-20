# How would you optimize a slow-running Snowflake query?

Optimizing a slow-running Snowflake query requires identifying the actual bottleneck rather than immediately increasing the virtual warehouse size.

A query may be slow because of inefficient SQL, excessive data scanning, poor micro-partition pruning, insufficient memory, expensive joins, warehouse contention, ineffective caching, or unnecessary intermediate data processing.

As a Senior Data Engineer, my optimization strategy would focus on three objectives:

- **Performance:** Reduce query execution time and meet business SLAs.
- **Cost efficiency:** Reduce Snowflake credit consumption.
- **Scalability:** Ensure query performance remains acceptable as data volume and concurrent workloads increase.

## 1. Systematic approach to query optimization

The first step is to distinguish SQL execution, data organization, compute capacity and workload management.

[data-warehouse-diagram:sf-slow-triage]

Examples below are independent teaching scenarios. Provision the stated tables/warehouses, select the intended database/schema and use the required monitoring/DDL privileges first. Column names differ between scenarios. Match timestamp/time-zone contracts and complete tenant/source/business keys. Financial SUM examples assume compatible currency/units; pre-aggregation must preserve the intended grain. SQL, maintenance and warehouse DDL are review examples, not operations executed here.

### 1.1 Identify slow queries using Query History

Snowflake provides the `SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY` view for historical query analysis.

```sql
SELECT
    query_id,
    query_text,
    warehouse_name,
    warehouse_size,
    total_elapsed_time / 1000.0 AS total_seconds,
    compilation_time / 1000.0 AS compilation_seconds,
    execution_time / 1000.0 AS execution_seconds,
    queued_overload_time / 1000.0 AS overload_seconds,
    queued_provisioning_time / 1000.0 AS provisioning_seconds,
    transaction_blocked_time / 1000.0 AS blocked_seconds,
    ROUND(bytes_scanned / POWER(1024, 3), 2) AS scanned_gib,
    partitions_scanned,
    partitions_total,
    bytes_spilled_to_local_storage,
    bytes_spilled_to_remote_storage
FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD('day', -7, CURRENT_TIMESTAMP())
  AND UPPER(execution_status) = 'SUCCESS'
ORDER BY total_elapsed_time DESC
LIMIT 20;
```

Query History separates execution from planning, queueing, provisioning and transaction blocking. Historical Account Usage data can lag; use supported immediate history interfaces for current incidents. The query normalizes status casing and labels 1024-based byte values as GiB. It lists successful statements, so inspect failures/cancellations and retries separately instead of treating it as a complete incident report. See [execution-time analysis](https://docs.snowflake.com/en/user-guide/performance-query-exploring).

| Metric                   | What it indicates                                 |
| ------------------------ | ------------------------------------------------- |
| Compilation time         | SQL parsing, optimization and planning overhead   |
| Execution time           | Actual query processing time                      |
| Queued overload time     | Warehouse resource contention                     |
| Queued provisioning time | Waiting for compute resources to become available |
| Transaction blocked time | Waiting because of transaction conflicts          |
| Bytes scanned            | Volume of data read                               |
| Partitions scanned       | Micro-partitions accessed                         |
| Local spilling           | Intermediate data written to local storage        |
| Remote spilling          | Intermediate data written to remote storage       |

### 1.2 Understand where time is being spent

Consider three queries that each take 120 seconds.

[data-warehouse-diagram:sf-slow-time]

One internally consistent hypothetical breakdown for each 120-second total:

| Query | Compilation | Queueing | Execution | Primary investigation |
| --- | --- | --- | --- | --- |
| A | 5 seconds | 5 seconds | 110 seconds | Operators and required processing |
| B | 5 seconds | 100 seconds | 15 seconds | Workload contention |
| C | 100 seconds | 0 seconds | 20 seconds | Planning complexity |

These simplified component totals omit other phases and retries; actual Query History timing fields should be interpreted under their documented definitions.

Although all three queries have identical total elapsed times, their solutions are different.

| Query   | Recommended approach                                           |
| ------- | -------------------------------------------------------------- |
| Query A | Analyze execution operators, SQL and memory usage              |
| Query B | Isolate workloads or increase concurrency capacity             |
| Query C | Investigate SQL complexity, nested views and planning overhead |

Increasing warehouse size may not help Query C because its primary bottleneck is query compilation rather than execution.

## 2. How do you use Query Profile in Snowflake?

Query Profile is Snowflake's graphical query execution analysis tool. It shows the physical execution operators and their runtime statistics, allowing engineers to identify where processing resources are being consumed.

### 2.1 How to access Query Profile

In Snowsight:

1. Navigate to Monitoring → Query History.
2. Locate the slow-running query.
3. Select its query ID.
4. Open the Query Profile tab.
5. Examine the execution graph, expensive nodes, statistics and available Query Insights.

Snowflake also provides programmatic access to operator-level statistics through `GET_QUERY_OPERATOR_STATS()`.

### 2.2 Understanding the execution graph

Consider the following query:

```sql
SELECT
    c.region,
    SUM(o.order_amount) AS total_revenue
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
WHERE o.order_date >= '2026-01-01'
GROUP BY c.region
ORDER BY total_revenue DESC;
```

An illustrative Query Profile could look like this:

[data-warehouse-diagram:sf-slow-profile]

Conceptual 120-second execution graph, not a captured Snowsight profile. Follow scan inputs toward joins, aggregation, sort and results; inspect the actual dominant operator rather than inferring it from SQL text.

In this example, the Join operator consumes the largest share of execution time. Therefore, I would investigate the join first instead of spending time optimizing the final sorting operation.

### 2.3 Important Query Profile statistics

| Statistic                     | Purpose                                  |
| ----------------------------- | ---------------------------------------- |
| Operator execution percentage | Identifies expensive processing stages   |
| Input rows                    | Number of records entering an operator   |
| Output rows                   | Number of records produced               |
| Bytes scanned                 | Data-reading volume                      |
| Partitions scanned/total      | Pruning effectiveness                    |
| Percentage scanned from cache | Effectiveness of warehouse data cache    |
| Bytes spilled                 | Memory and intermediate storage pressure |
| Network communication         | Distributed data movement                |
| Local disk I/O                | Local storage processing overhead        |
| Remote disk I/O               | Remote storage processing overhead       |

### 2.4 Query Profile vs EXPLAIN

Snowflake also supports the `EXPLAIN` command.

```sql
EXPLAIN USING TEXT
SELECT
    customer_id,
    SUM(order_amount)
FROM orders
GROUP BY customer_id;
```

| EXPLAIN                           | Query Profile                                  |
| --------------------------------- | ---------------------------------------------- |
| Available before query execution  | Runtime information from query execution       |
| Shows the planned operations      | Shows actual execution operators               |
| Provides compile-time estimates   | Provides observed runtime statistics           |
| Useful for understanding the plan | Useful for finding actual bottlenecks          |
| Cannot measure actual spilling    | Shows actual spilling statistics               |
| Does not execute the target query | Requires query execution for actual statistics |

For production performance troubleshooting, I would primarily use Query Profile and use `EXPLAIN` to understand potential changes before execution.

## 3. How do you identify expensive execution operators?

Snowflake breaks a query into multiple physical execution operators. Each operator performs a specific task.

### 3.1 Common expensive operators

| Operator       | Responsibility                     | Potential performance problem                         |
| -------------- | ---------------------------------- | ----------------------------------------------------- |
| TableScan      | Reads table data                   | Excessive scanning, poor pruning                      |
| Join           | Combines datasets                  | Large intermediate results, incorrect join conditions |
| Aggregate      | Performs grouping and aggregation  | High-cardinality grouping, memory pressure            |
| Sort           | Sorts records                      | Large datasets, disk spilling                         |
| WindowFunction | Executes analytical functions      | Large window partitions                               |
| Flatten        | Expands semi-structured data       | Excessive row multiplication                          |
| Filter         | Removes unwanted records           | Expensive expressions or late filtering               |
| UnionAll       | Combines multiple datasets         | Excessive intermediate data                           |
| WithClause     | Represents reusable CTE processing | Large intermediate results                            |
| Result         | Produces final output              | Excessively large result sets                         |

### 3.2 Identify expensive operators programmatically

Instead of manually inspecting every query through Snowsight, you can retrieve operator statistics using SQL.

```sql
SELECT
    step_id,
    operator_id,
    operator_type,
    ROUND(
        execution_time_breakdown:overall_percentage::FLOAT * 100,
        2
    ) AS execution_percentage,
    operator_statistics:input_rows::NUMBER AS input_rows,
    operator_statistics:output_rows::NUMBER AS output_rows,
    operator_attributes
FROM TABLE(
    GET_QUERY_OPERATOR_STATS('<query_id>')
)
ORDER BY execution_percentage DESC NULLS LAST;
```

GET_QUERY_OPERATOR_STATS supports completed queries in its documented 14-day window with the necessary privileges. Retain query ID plus step/operator IDs to identify a node; absent operator fields can be NULL. Parallel execution and operator timing breakdowns are diagnostic measures, not a license to sum every operator duration as independent query wall time. See [operator statistics](https://docs.snowflake.com/en/sql-reference/functions/get_query_operator_stats).

Suppose the following statistics are returned:

[data-warehouse-diagram:sf-slow-operators]

Illustrative distribution: Join 48%, TableScan 25%, Aggregate 15%, WindowFunction 7%, Sort 4%, Result 1%. The diagram summarizes these hypothetical shares rather than measured operator CPU seconds.

Here, the join and table scan account for 73% of execution time. These should be the primary optimization targets.

### 3.3 Understand why an operator is expensive

Identifying the most expensive operator is only the beginning.

For example, an expensive Join operator could be caused by:

- Incorrect join conditions.
- Duplicate join keys.
- Joining two very large fact tables.
- Excessive intermediate data.
- Network communication.
- Data skew.
- Insufficient memory.
- Non-equality join conditions.

Similarly, an expensive Aggregate operator could result from grouping billions of records, grouping on unnecessarily high-cardinality columns, or processing data multiplied by an earlier join.

**An expensive operator is not necessarily the root cause.** An aggregation may be slow because a preceding join unnecessarily generated billions of records.

Trace the data flow backward to identify where excess work first appears.

[data-warehouse-diagram:sf-slow-root-cause]

## 4. How do you identify poor micro-partition pruning?

### 4.1 What is micro-partition pruning?

Snowflake stores table data in immutable, columnar micro-partitions, typically containing approximately 50–500 MB of uncompressed data.

Snowflake maintains metadata about these micro-partitions, including column value ranges and other statistics.

When a query contains a suitable filter, Snowflake can eliminate micro-partitions that cannot contain matching records.

This reduces the amount of data that must be read and processed.

[data-warehouse-diagram:sf-slow-pruning-layout]

A March predicate can eliminate unrelated month ranges in a naturally organized layout. If every partition mixes many months, more ranges overlap and fewer can be skipped. Both layouts represent the same business data; this is a conceptual comparison.

### 4.2 Measure pruning effectiveness

In Query Profile, select the TableScan operator and inspect:

- Partitions scanned.
- Partitions total.
- Bytes scanned.
- Scan output rows.
- Percentage scanned from cache.

Snowflake explicitly exposes partition counts at the TableScan level to help evaluate pruning efficiency.

The pruning percentage can be calculated as:

**Pruning percentage = (1 − partitions scanned / total partitions) × 100, for a nonzero total.**

Consider a 10 TB table with 100,000 micro-partitions.

[data-warehouse-diagram:sf-slow-prune]

Illustrative 10 TB table with 100,000 partitions: scan 2,000 (2%), eliminate 98,000 (98%). The denominator must be nonzero; the row/byte volume and scan purpose still determine whether that percentage is appropriate.

### 4.3 Identify queries with poor pruning using SQL

```sql
SELECT
    query_id,
    warehouse_name,
    LEFT(query_text, 200) AS query_text,
    partitions_scanned,
    partitions_total,
    ROUND(
        100.0 * partitions_scanned /
        NULLIF(partitions_total, 0),
        2
    ) AS scan_percentage,
    ROUND(
        100.0 * (
            1 - partitions_scanned /
                NULLIF(partitions_total, 0)
        ),
        2
    ) AS pruning_percentage,
    ROUND(bytes_scanned / POWER(1024, 3), 2) AS scanned_gib
FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD('day', -7, CURRENT_TIMESTAMP())
  AND partitions_total > 1000
ORDER BY scan_percentage DESC, bytes_scanned DESC
LIMIT 50;
```

This is useful for identifying queries that potentially scan more data than necessary.

However, a high scan percentage is not automatically a problem. A query calculating total lifetime revenue may legitimately need to scan the entire table.

The relevant question is whether the volume of data scanned is appropriate for the business requirement.

### 4.4 Identify the specific table responsible

For queries involving multiple tables, query-level partition statistics are not sufficient. Inspect individual TableScan operators.

```sql
SELECT
    step_id,
    operator_id,
    operator_attributes:table_name::STRING AS table_name,
    operator_statistics:pruning:partitions_scanned::NUMBER
        AS partitions_scanned,
    operator_statistics:pruning:partitions_total::NUMBER
        AS partitions_total,
    ROUND(
        100 * (
            1 -
            operator_statistics:pruning:partitions_scanned::FLOAT /
            NULLIF(
                operator_statistics:pruning:partitions_total::FLOAT,
                0
            )
        ),
        2
    ) AS pruning_percentage
FROM TABLE(
    GET_QUERY_OPERATOR_STATS('<query_id>')
)
WHERE operator_type = 'TableScan';
```

This helps isolate scans within a complex query. Compare like-for-like metric sources: Query History, the operator function and Snowsight can account for scanned bytes differently. Use the scan’s own partition denominator, not an unrelated whole-query total.

### 4.5 Common reasons for poor pruning

| Cause                        | Example                                                 |
| ---------------------------- | ------------------------------------------------------- |
| Poor natural clustering      | Historical and recent records mixed together            |
| Non-selective predicates     | Filtering on a value present in most partitions         |
| Missing predicates           | Scanning an entire transaction table                    |
| Complex expressions          | Transformations that prevent effective pruning          |
| Implicit type conversions    | Comparing incompatible data types                       |
| Misaligned clustering keys   | Clustering by customer when most queries filter by date |
| Random insertion patterns    | Records from different periods inserted together        |
| Excessive historical updates | DML operations degrade existing data organization       |

### 4.6 Rewrite filters to improve pruning

Assume `order_timestamp` is a `TIMESTAMP_NTZ` column.

**Potentially inefficient query:**

```sql
SELECT *
FROM orders
WHERE TO_CHAR(order_timestamp, 'YYYY-MM') = '2026-01';
```

This introduces a transformation on the timestamp column.

**Preferred query:**

```sql
SELECT
    order_id,
    customer_id,
    order_amount
FROM orders
WHERE order_timestamp >= '2026-01-01'::TIMESTAMP_NTZ
  AND order_timestamp <  '2026-02-01'::TIMESTAMP_NTZ;
```

Advantages include simpler range predicates, column pruning, less unnecessary data processing, and a better opportunity for micro-partition elimination.

Snowflake can optimize certain function-based predicates, so applying a function does not always prevent pruning. Verify the actual behavior in Query Profile.

### 4.7 Improve clustering when SQL rewriting is insufficient

First, investigate the clustering information.

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'SALES.PUBLIC.ORDERS',
    '(TO_DATE(ORDER_TIMESTAMP))'
);
```

You can examine the returned clustering depth, overlap, partition count and depth histogram.

For a large table frequently filtered by date, consider:

```sql
ALTER TABLE sales.public.orders
CLUSTER BY (TO_DATE(order_timestamp));
```

For a multi-tenant application that frequently filters by tenant and date:

```sql
ALTER TABLE sales.public.orders
CLUSTER BY (
    tenant_id,
    TO_DATE(order_timestamp)
);
```

The date-only and tenant/date DDL snippets are alternative key designs; the second replaces the first key definition. Choose the order and expressions from real filters, selectivity/cardinality, data distribution and maintenance cost. Do not treat a particular clustering-depth value as a universal pass/fail threshold.

**Production consideration:** Automatic clustering consumes additional credits and can increase storage consumption through micro-partition rewrites and historical data retention. I would introduce clustering only after demonstrating that repeated query-performance improvements justify its maintenance costs.

## 5. What are local and remote disk spilling?

Snowflake virtual warehouses have finite compute resources, memory and local storage.

Operations such as joins, aggregations, sorting and window functions require memory to hold intermediate data.

When the available memory is insufficient, Snowflake writes intermediate data to storage. This is known as **spilling**.

### 5.1 How spilling works internally

[data-warehouse-diagram:sf-slow-spill]

### 5.2 Local disk spilling

Local spilling occurs when intermediate data cannot be accommodated in available memory and is written to the compute resources' local storage.

For example, consider a large aggregation that produces millions of distinct groups. The aggregation state may exceed available memory, forcing Snowflake to move some intermediate data to local storage.

This introduces additional overhead through disk writes, reads and intermediate data processing.

Local spilling does not necessarily indicate a severe problem. Some large analytical queries may spill locally while still meeting their performance SLAs.

### 5.3 Remote disk spilling

When local storage capacity is insufficient, Snowflake may spill intermediate data to remote cloud storage.

Remote spilling introduces additional overhead from network communication, remote storage access and serialization.

It can significantly increase execution time. Snowflake recommends considering larger warehouses or smaller processing batches when memory spilling becomes problematic.

### 5.4 Local spilling vs remote spilling

| Property             | Local spilling            | Remote spilling                              |
| -------------------- | ------------------------- | -------------------------------------------- |
| Storage location     | Warehouse local storage   | Remote cloud storage                         |
| Access speed         | Slower than memory        | Generally slower than local storage          |
| Network overhead     | Lower                     | Higher                                       |
| Performance impact   | Moderate to significant   | Potentially severe                           |
| Typical cause        | Insufficient memory       | Insufficient memory and local spill capacity |
| Remediation priority | Depends on volume and SLA | Usually high for substantial spilling        |

### 5.5 How to identify spilling

Inspect Query Profile for:

- Bytes spilled to local storage.
- Bytes spilled to remote storage.
- Operators responsible for spilling.
- Local and remote disk I/O time.

You can also identify queries with excessive spilling using Query History.

```sql
SELECT
    query_id,
    warehouse_name,
    warehouse_size,
    LEFT(query_text, 200) AS query_text,
    execution_time / 1000.0 AS execution_seconds,
    ROUND(
        bytes_spilled_to_local_storage / POWER(1024, 3),
        2
    ) AS local_spill_gib,
    ROUND(
        bytes_spilled_to_remote_storage / POWER(1024, 3),
        2
    ) AS remote_spill_gib
FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD('day', -7, CURRENT_TIMESTAMP())
  AND (
      bytes_spilled_to_local_storage > 0
      OR bytes_spilled_to_remote_storage > 0
  )
ORDER BY
    bytes_spilled_to_remote_storage DESC,
    bytes_spilled_to_local_storage DESC
LIMIT 50;
```

**QAS exception:** Eligible queries can write a small amount to remote storage when QAS is enabled, even if acceleration is not ultimately used. A nonzero value alone is not proof of a memory failure. Correlate size, operators and runtime before alerting. See [memory and spilling guidance](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-memory).

### 5.6 Common operations that cause spilling

| Operation        | Reason                                           |
| ---------------- | ------------------------------------------------ |
| Large joins      | Hash tables and intermediate join results        |
| GROUP BY         | Maintaining a large number of aggregation groups |
| COUNT(DISTINCT)  | Tracking distinct values                         |
| ORDER BY         | Sorting large datasets                           |
| Window functions | Sorting and maintaining window state             |
| UNION            | Duplicate elimination                            |
| FLATTEN          | Large expansion of semi-structured records       |

### 5.7 How to resolve disk spilling

First, reduce the amount of data processed.

**Inefficient query:**

```sql
SELECT DISTINCT
    o.*,
    c.*
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

If both tables contain numerous columns and the join produces billions of records, this can require significant intermediate memory and expensive duplicate elimination.

**Improved query, assuming the business requirement is January revenue by region:**

```sql
SELECT
    c.region,
    SUM(o.order_amount) AS revenue
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
WHERE o.order_date >= '2026-01-01'
  AND o.order_date < '2026-02-01'
GROUP BY c.region;
```

This is a different, explicitly stated analytical requirement from returning DISTINCT joined detail. It is an improvement only when January revenue by region is the intended result. Validate unique customer dimension keys, complete tenant scope and currency grain before summing; a faster incorrect aggregate is not a valid optimization.

Other remediation strategies include pre-aggregation, fixing exploding joins, reducing unnecessary sorting, isolating heavy queries, processing data in valid smaller batches and increasing warehouse size.

When using batching, ensure operations requiring global semantics—such as exact distinct counts, rankings and certain aggregations—remain correct when batch results are combined.

## 6. What is an exploding join?

An exploding join occurs when a join produces an unexpectedly large number of output records relative to its inputs.

This often happens when the join condition is incomplete, incorrect, or combines datasets with incompatible grains.

### 6.1 Example: Many-to-many join

Consider two tables:

**ORDERS**

| Customer ID | Order ID | Amount |
| ----------- | -------- | ------ |
| 101         | O1       | 100    |
| 101         | O2       | 200    |
| 101         | O3       | 300    |

**PAYMENTS**

| Customer ID | Payment ID | Amount |
| ----------- | ---------- | ------ |
| 101         | P1         | 250    |
| 101         | P2         | 350    |

Now execute:

```sql
SELECT
    o.customer_id,
    o.order_id,
    p.payment_id,
    o.amount,
    p.amount
FROM orders o
JOIN payments p
    ON o.customer_id = p.customer_id;
```

The join creates six records instead of three or two.

[data-warehouse-diagram:sf-slow-join-pairs]

For a particular non-null equality key, if one side has M matching rows and the other has N, an inner join produces:

**For one matching inner-equality key: output rows = M × N.**

For an inner equality join across all matching keys:

**Across matching keys: total output rows = sum of M(key) × N(key).**

### 6.2 Why exploding joins are dangerous

Imagine a transaction table contains one million records for a customer, and another table contains 100,000 records for the same customer.

[data-warehouse-diagram:sf-slow-join-big]

With one million rows on one side and 100,000 on the other, all sharing a matching key, an inner equality join yields **100 billion rows**. That is approximately **90,909.09×** the combined input of 1.1 million. These are mathematical cardinality estimates, not an executed join.

This creates excessive memory consumption, disk spilling, network communication, expensive downstream aggregations and potentially incorrect business metrics.

In the previous orders and payments example, aggregating order amounts after the join would produce ₹1,200 instead of the correct ₹600.

Therefore, an exploding join can be both a **performance problem and a data correctness problem**.

### 6.3 Common causes of exploding joins

**Cause 1: Missing join condition**

```sql
SELECT *
FROM orders
CROSS JOIN customers;
```

Every order is combined with every customer.

**Cause 2: Incomplete composite join key**

```sql
SELECT *
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

In a multi-tenant environment, customer IDs might only be unique within a tenant.

The correct join is:

```sql
SELECT *
FROM orders o
JOIN customers c
    ON o.tenant_id = c.tenant_id
   AND o.customer_id = c.customer_id;
```

**Cause 3: Joining fact tables at incompatible grains**

```sql
SELECT *
FROM orders o
JOIN payments p
    ON o.customer_id = p.customer_id;
```

Orders and payments can both contain multiple records per customer.

**Cause 4: Incorrect SCD Type 2 join**

```sql
SELECT *
FROM sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id;
```

If the dimension contains historical customer versions, every sale may match several versions.

The appropriate historical join could be:

```sql
SELECT
    s.sale_id,
    s.sale_amount,
    c.customer_segment
FROM sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
   AND s.sale_timestamp >= c.effective_from
   AND s.sale_timestamp < COALESCE(
       c.effective_to,
       '9999-12-31'::TIMESTAMP_NTZ
   );
```

The SCD example assumes consistent timestamp/time-zone types, valid non-overlapping half-open intervals and the complete customer identity. Include tenant/source keys when needed; define a policy for missing dimension versions and invalid timestamps. Overlapping dimension intervals must be repaired or rejected rather than hidden by DISTINCT.

### 6.4 How to identify exploding joins

In Query Profile, compare input and output rows for Join operators.

[data-warehouse-diagram:sf-slow-join-stats]

Hypothetical combined input of 15 million rows and output of two billion gives approximately 133.3× expansion. The SQL ratio uses the operator’s reported input_rows; inspect both input edges and the actual join semantics before interpreting it.

You can detect candidate exploding joins programmatically:

```sql
SELECT
    step_id,
    operator_id,
    operator_type,
    operator_statistics:input_rows::NUMBER AS input_rows,
    operator_statistics:output_rows::NUMBER AS output_rows,
    ROUND(
        operator_statistics:output_rows::FLOAT /
        NULLIF(
            operator_statistics:input_rows::FLOAT,
            0
        ),
        2
    ) AS expansion_ratio,
    operator_attributes
FROM TABLE(
    GET_QUERY_OPERATOR_STATS('<query_id>')
)
WHERE operator_type IN ('Join', 'CartesianJoin')
ORDER BY expansion_ratio DESC NULLS LAST;
```

Snowflake also provides Query Insights that can flag inefficient join conditions and exploding joins.

A large expansion ratio is a warning, not conclusive evidence of incorrect SQL. Some many-to-many joins are intentional, and an unexpected expansion can exist even when the combined output-to-input ratio is below one.

### 6.5 How to fix an exploding join

Suppose the business requirement is to calculate total order value and total payment value for each customer.

Instead of joining detailed records, aggregate both datasets to customer grain first.

```sql
WITH order_summary AS (
    SELECT
        customer_id,
        SUM(amount) AS total_order_amount
    FROM orders
    GROUP BY customer_id
),
payment_summary AS (
    SELECT
        customer_id,
        SUM(amount) AS total_payment_amount
    FROM payments
    GROUP BY customer_id
)
SELECT
    o.customer_id,
    o.total_order_amount,
    COALESCE(p.total_payment_amount, 0)
        AS total_payment_amount
FROM order_summary o
LEFT JOIN payment_summary p
    ON o.customer_id = p.customer_id;
```

[data-warehouse-diagram:sf-slow-preaggregate]

Assuming 500,000 customer groups per side, aggregation can reduce each detail input to that grain before joining. This LEFT JOIN reports customers with orders and excludes payment-only customers; use a FULL OUTER join only when the reporting contract includes both populations, as in the later reconciliation case. Null key handling and currency/tenant scope require explicit validation.

Pre-aggregation dramatically reduces intermediate data and prevents double counting.

Other techniques include validating key uniqueness, correcting the join grain, using semi-joins when checking existence, deduplicating genuinely duplicate records, and using appropriate bridge tables for intentional many-to-many relationships.

Do not blindly add `DISTINCT` after an exploding join. It can hide underlying modeling issues without eliminating the cost of producing the intermediate records.

## 7. When would you resize the warehouse?

Warehouse resizing means scaling up or down the compute resources available to execute queries.

For example:

```sql
ALTER WAREHOUSE analytics_wh
SET WAREHOUSE_SIZE = 'LARGE';
```

A larger warehouse generally provides more compute resources, aggregate memory and local storage capacity.

### 7.1 Appropriate scenarios for scaling up

| Scenario                                                  | Resize warehouse?      |
| --------------------------------------------------------- | ---------------------- |
| Correctly designed query with substantial remote spilling | Yes                    |
| Large, unavoidable analytical joins                       | Yes, benchmark first   |
| CPU-intensive transformations                             | Potentially            |
| Large, necessary aggregations                             | Potentially            |
| Insufficient compute parallelism for a large scan         | Potentially            |
| Incorrect join conditions                                 | No, fix SQL            |
| Unnecessary full-table scans                              | Optimize pruning first |
| High compilation time                                     | Usually not            |
| Transaction blocking                                      | No, resolve contention |
| Small query returning a few records                       | Usually not            |

### 7.2 Example: Memory-intensive analytical workload

Suppose a properly designed ETL query processes 5 TB of data and performs a large aggregation.

The Medium warehouse produces significant remote spilling.

[data-warehouse-diagram:sf-slow-resize]

For the same hypothetical efficient workload: Medium takes 20 minutes with 400 GB local/250 GB remote spill; Large takes seven minutes with 100 GB local/no remote spill; X-Large takes four minutes with neither spill type. The figures are workload assumptions, not a sizing promise.

In this scenario, scaling up is a valid optimization because the SQL is already reasonably efficient and memory capacity is the primary bottleneck.

### 7.3 Larger warehouses do not always cost more per completed query

Consider the following illustrative benchmark using standard Generation 1 warehouse credit rates.

| Warehouse | Credits/hour | Execution time | Estimated credits |
| --------- | ------------ | -------------- | ----------------- |
| Medium    | 4            | 20 minutes     | 1.333             |
| Large     | 8            | 7 minutes      | 0.933             |
| X-Large   | 16           | 4 minutes      | 1.067             |

The estimated compute consumption is calculated as:

**Execution-only credits = hourly credit rate × execution seconds / 3,600.**

[data-warehouse-diagram:sf-slow-resize-cost]

Illustrative execution-only consumption: Medium 1.333 credits; Large 0.933; X-Large 1.067. A faster warehouse can cost less for equivalent completed work when reduced runtime offsets its higher rate.

In this example:

- Medium is the slowest and consumes the most credits.
- Large provides the lowest estimated compute consumption.
- X-Large provides the fastest execution but costs slightly more than Large.

If the SLA is five minutes, X-Large is appropriate. If the SLA is ten minutes, Large is more cost-efficient.

Snowflake similarly recommends evaluating performance improvement against increased warehouse consumption rather than assuming larger or smaller warehouses are always more economical.

Actual billing also depends on warehouse generation, idle time, concurrent queries, minimum billing periods and additional services.

### 7.4 Worked warehouse cost estimate

[data-warehouse-diagram:sf-slow-cost]

For a Gen1 single-cluster Medium at four credits/hour running 1,200 seconds, execution-only consumption is 1.3333 credits. At an **assumed USD 3/credit**, modeled cost is **USD 4.00**. This hypothetical price is not a contract quote. Include resume minimums, idle runtime, generation, concurrency and extra services in an actual cost comparison.

### 7.5 Does resizing improve an already running query?

Generally, resizing a warehouse upward does not provide the additional compute resources to queries that are already executing.

The newly provisioned resources become available to queued and subsequent statements.

New resources generally serve queued/new statements rather than accelerate an already executing statement. Rerun the selected benchmark only after resources are available, without duplicating production DML side effects. See [warehouse resizing](https://docs.snowflake.com/en/user-guide/warehouses-overview).

### 7.6 Scaling up vs scaling out

[data-warehouse-diagram:sf-slow-scale]

| Scaling up                                      | Scaling out                               |
| ----------------------------------------------- | ----------------------------------------- |
| Increase warehouse size                         | Increase the number of warehouse clusters |
| More resources per cluster                      | More clusters for concurrent workloads    |
| Primarily improves individual query performance | Primarily improves concurrency            |
| Can reduce memory spilling                      | Can reduce query queuing                  |
| Useful for heavy ETL workloads                  | Useful for concurrent BI dashboards       |

For example, if one query takes 30 minutes because of memory spilling, scaling up may help.

If 100 dashboard queries each execute in two seconds but wait 60 seconds in a queue, scaling out or isolating workloads is generally more appropriate.

Multi-cluster warehouses require Enterprise Edition or higher.

## 8. When would you rewrite SQL instead of resizing the warehouse?

Prioritize SQL rewriting when the query performs unnecessary work.

[data-warehouse-diagram:sf-slow-rewrite]

Increasing warehouse size may temporarily hide inefficient SQL, but the underlying problem can become more expensive as data volume grows.

### 8.1 Avoid unnecessary SELECT \*

**Inefficient:**

```sql
SELECT *
FROM transactions
WHERE transaction_date = '2026-01-01';
```

**Optimized:**

```sql
SELECT
    transaction_id,
    customer_id,
    amount
FROM transactions
WHERE transaction_date = '2026-01-01';
```

Because Snowflake uses columnar storage, selecting only required columns can reduce data scanning, memory consumption and intermediate data movement.

### 8.2 Apply selective filters before expensive processing

```sql
WITH filtered_orders AS (
    SELECT
        customer_id,
        order_amount
    FROM orders
    WHERE order_date >= '2026-01-01'
      AND order_date < '2026-02-01'
)
SELECT
    c.region,
    SUM(o.order_amount) AS revenue
FROM filtered_orders o
JOIN customers c
    ON o.customer_id = c.customer_id
GROUP BY c.region;
```

The objective is to ensure that unnecessary records do not participate in expensive processing.

However, Snowflake's optimizer can already push predicates down where semantically valid. Introducing a CTE does not automatically improve performance or guarantee materialization.

Always compare execution profiles.

### 8.3 Aggregate before joining

Suppose a query joins one billion orders to a customer dimension and then aggregates revenue by customer region.

```sql
SELECT
    c.region,
    SUM(o.order_amount)
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
GROUP BY c.region;
```

If the customer dimension contains one matching record per customer, you may pre-aggregate orders by customer.

```sql
WITH customer_revenue AS (
    SELECT
        customer_id,
        SUM(order_amount) AS revenue
    FROM orders
    GROUP BY customer_id
)
SELECT
    c.region,
    SUM(r.revenue) AS revenue
FROM customer_revenue r
JOIN customers c
    ON r.customer_id = c.customer_id
GROUP BY c.region;
```

If one billion orders correspond to one million customers, this potentially reduces the number of rows entering the join by 1,000 times.

Pre-aggregation is not always faster, because aggregation itself has a cost. Benchmark both plans and verify that the transformation preserves the required business grain.

### 8.4 Replace joins with EXISTS when only existence matters

**Potentially inefficient:**

```sql
SELECT DISTINCT
    c.customer_id,
    c.customer_name
FROM customers c
JOIN orders o
    ON c.customer_id = o.customer_id;
```

**Preferred:**

```sql
SELECT
    c.customer_id,
    c.customer_name
FROM customers c
WHERE EXISTS (
    SELECT 1
    FROM orders o
    WHERE o.customer_id = c.customer_id
);
```

This expresses the business intent directly: return customers who have at least one order.

It avoids requiring one output record per matching order followed by duplicate elimination, assuming the customer table already has the desired uniqueness.

### 8.5 Use UNION ALL when duplicate elimination is unnecessary

```sql
SELECT customer_id FROM customers_india

UNION

SELECT customer_id FROM customers_usa;
```

`UNION` requires duplicate elimination.

If duplicate records are acceptable or the datasets are guaranteed to be disjoint:

```sql
SELECT customer_id FROM customers_india

UNION ALL

SELECT customer_id FROM customers_usa;
```

This avoids unnecessary duplicate elimination.

### 8.6 Optimize window functions

Consider a query that retrieves the most recent record for each customer.

```sql
SELECT
    customer_id,
    customer_status,
    updated_at
FROM customer_events
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY updated_at DESC NULLS LAST, event_id DESC NULLS LAST
) = 1;
```

`QUALIFY` allows Snowflake to filter the results of window functions directly.

Potential optimization techniques include reducing input records where semantically valid, projecting fewer columns, avoiding unnecessary window expressions and maintaining incremental current-state tables for frequently accessed latest-record workloads.

However, `QUALIFY` is not inherently faster than an equivalent subquery. Snowflake may produce similar execution plans.

Filtering before the window can change the meaning of latest. The example uses NULLS LAST, but null timestamps and conflicting equal business versions still need validation. event_id is a deterministic tie-breaker only if its ordering is part of the intended contract or repeated versions are equivalent; it does not automatically establish business chronology. Use authoritative source order and complete keys for CDC current-state maintenance.

### 8.7 Avoid expensive global sorting

**Potentially expensive:**

```sql
SELECT *
FROM transactions
ORDER BY transaction_timestamp DESC;
```

If the table contains billions of records, global sorting can consume substantial resources.

If the requirement is only to display the latest 100 transactions:

```sql
SELECT
    transaction_id,
    transaction_timestamp,
    amount
FROM transactions
ORDER BY transaction_timestamp DESC NULLS LAST, transaction_id DESC
LIMIT 100;
```

Supported Top-K pruning can help. The example adds a transaction-ID tie-breaker and NULLS LAST so a latest-100 display has stable membership under the stated unique-ID/timestamp contract. If ties have different business semantics, specify those rather than inventing an ordering. LIMIT alone does not repair an expensive upstream plan.

If ordering is not required at all, remove the `ORDER BY`.

### 8.8 Use approximate aggregations when acceptable

Exact distinct counts can require considerable memory.

```sql
SELECT COUNT(DISTINCT customer_id)
FROM transactions;
```

For dashboards where approximate results are acceptable:

```sql
SELECT APPROX_COUNT_DISTINCT(customer_id)
FROM transactions;
```

This can reduce resource consumption using approximate distinct-count algorithms.

**Production consideration:** Approximate results may be acceptable for exploratory analytics or audience estimation but inappropriate for financial reconciliation, regulatory reporting and workloads requiring exact counts.

### 8.9 Optimize semi-structured data processing

Consider a table with a large JSON payload stored in a `VARIANT` column.

```sql
SELECT
    e.event_id,
    f.value
FROM events e,
LATERAL FLATTEN(
    INPUT => e.payload:items
) f;
```

If each event contains hundreds of array elements, `FLATTEN` can generate billions of intermediate rows.

An optimized design could filter relevant events first:

```sql
WITH filtered_events AS (
    SELECT
        event_id,
        payload
    FROM events
    WHERE event_date >= '2026-01-01'
      AND event_type = 'PURCHASE'
)
SELECT
    e.event_id,
    f.value:product_id::STRING AS product_id
FROM filtered_events e,
LATERAL FLATTEN(
    INPUT => e.payload:items
) f;
```

For repeated nested queries, consider typed fields or maintained child-grain tables. Preserve parent/child identity and array replacement/removal semantics; multiple independent expansions can multiply rows. Filters and changed projection in this example implement the stated PURCHASE/date subset, not an equivalent replacement for returning every event item.

[data-warehouse-diagram:sf-slow-flatten]

## 9. What other Snowflake optimization techniques would you consider?

SQL rewriting and warehouse resizing are not the only available options.

Snowflake also offers storage and compute optimization features suited to different query patterns.

| Optimization technique      | Best use case                              | Trade-off                               |
| --------------------------- | ------------------------------------------ | --------------------------------------- |
| Clustering keys             | Large tables with recurring range filters  | Clustering maintenance credits          |
| Search Optimization Service | Highly selective lookups                   | Additional storage and maintenance cost |
| Materialized views          | Frequently repeated eligible computations  | Storage and refresh cost                |
| Dynamic tables              | Repeated transformation pipelines          | Refresh compute and target lag          |
| Summary tables              | Repeated dashboard aggregations            | Pipeline maintenance and freshness      |
| Query Acceleration Service  | Eligible queries with expensive processing | Additional compute charges              |
| Larger warehouses           | Resource-intensive individual queries      | Higher hourly credit rate               |
| Multi-cluster warehouses    | High concurrent query volume               | Additional active cluster costs         |
| Warehouse caching           | Repeated access to similar datasets        | Warehouse idle-time costs               |
| Persisted result cache      | Repeated eligible queries                  | Depends on cache reuse conditions       |

### 9.1 Search Optimization Service

Suppose a 20 TB transaction table is frequently queried using highly selective transaction IDs.

```sql
SELECT
    transaction_id,
    amount,
    transaction_timestamp
FROM transactions
WHERE transaction_id = 'TXN-839275';
```

If the access pattern is highly selective and recurring, Search Optimization Service may be appropriate.

```sql
ALTER TABLE transactions
ADD SEARCH OPTIMIZATION ON EQUALITY(transaction_id);
```

This creates an additional maintained search access path.

It is particularly useful when naturally clustering the table by transaction ID is impractical or conflicts with more important analytical access patterns.

### 9.2 Materialized views

Suppose multiple dashboards repeatedly aggregate transaction data by date and merchant.

```sql
CREATE MATERIALIZED VIEW daily_merchant_sales AS
SELECT
    transaction_date,
    merchant_id,
    SUM(amount) AS total_amount,
    COUNT(*) AS transaction_count
FROM transactions
GROUP BY
    transaction_date,
    merchant_id;
```

Queries can potentially benefit from the precomputed results rather than repeatedly scanning the entire underlying table.

Snowflake materialized views have SQL-definition restrictions, so not every complex query is eligible.

### 9.3 Summary tables

For complex transformations involving multiple joins, incremental summary tables or dynamic tables may be more suitable.

```sql
CREATE TABLE daily_sales_summary AS
SELECT
    order_date,
    region,
    SUM(order_amount) AS total_sales,
    COUNT(*) AS total_orders
FROM sales
GROUP BY
    order_date,
    region;
```

Instead of processing billions of detailed records for every dashboard request, the dashboard queries a comparatively small summary table.

The engineering challenge shifts from query-time performance to refresh correctness, incremental processing, freshness and operational maintenance.

## 10. Real-world production case study

Suppose you manage a financial data warehouse with the following datasets.

| Table             | Records    | Storage |
| ----------------- | ---------- | ------- |
| FACT_TRANSACTIONS | 5 billion  | 8 TB    |
| FACT_PAYMENTS     | 2 billion  | 3 TB    |
| DIM_CUSTOMER      | 50 million | 100 GB  |
| DIM_MERCHANT      | 2 million  | 10 GB   |

A daily reconciliation query previously took three minutes but now takes 35 minutes.

### 10.1 Initial investigation

Query History reveals:

| Metric             | Value              |
| ------------------ | ------------------ |
| Total elapsed time | 35 minutes         |
| Compilation time   | 5 seconds          |
| Queue time         | 10 seconds         |
| Warehouse size     | Medium             |
| Data scanned       | 4.2 TB             |
| Total partitions   | 100,000            |
| Partitions scanned | 82,000             |
| Local spilling     | 500 GB             |
| Remote spilling    | 300 GB             |
| Join output        | 12 billion records |

These are illustrative diagnostic measurements.

[data-warehouse-diagram:sf-slow-case-before]

The problem is predominantly query execution, not warehouse provisioning, queuing or compilation.

### 10.2 Original query

```sql
SELECT
    t.customer_id,
    SUM(t.amount) AS total_transactions,
    SUM(p.amount) AS total_payments
FROM fact_transactions t
JOIN fact_payments p
    ON t.customer_id = p.customer_id
WHERE TO_CHAR(t.transaction_timestamp, 'YYYY-MM-DD')
      = '2026-12-11'
GROUP BY t.customer_id;
```

### 10.3 Identify root causes

The query has three significant problems.

**Problem 1: Poor micro-partition pruning.** The timestamp transformation may make pruning less effective.

**Problem 2: Unbounded payment data.** Transactions are restricted to one day, but payment records are not restricted to a corresponding reporting period.

**Problem 3: Exploding join.** Both transaction and payment tables contain multiple records per customer. Joining them at their detailed grain causes record multiplication and potentially incorrect financial totals.

### 10.4 Rewrite the query

Assume the actual business requirement is to calculate customer-level transaction and payment totals for the same reporting day, including customers with activity in either dataset.

```sql
WITH transaction_summary AS (
    SELECT
        customer_id,
        SUM(amount) AS total_transactions
    FROM fact_transactions
    WHERE transaction_timestamp >= '2026-12-11'::TIMESTAMP_NTZ
      AND transaction_timestamp <  '2026-12-12'::TIMESTAMP_NTZ
    GROUP BY customer_id
),
payment_summary AS (
    SELECT
        customer_id,
        SUM(amount) AS total_payments
    FROM fact_payments
    WHERE payment_timestamp >= '2026-12-11'::TIMESTAMP_NTZ
      AND payment_timestamp <  '2026-12-12'::TIMESTAMP_NTZ
    GROUP BY customer_id
)
SELECT
    COALESCE(t.customer_id, p.customer_id) AS customer_id,
    COALESCE(t.total_transactions, 0) AS total_transactions,
    COALESCE(p.total_payments, 0) AS total_payments,
    COALESCE(t.total_transactions, 0)
        - COALESCE(p.total_payments, 0) AS outstanding_amount
FROM transaction_summary t
FULL OUTER JOIN payment_summary p
    ON t.customer_id = p.customer_id;
```

[data-warehouse-diagram:sf-slow-case-rewrite]

This corrects the stated reporting logic and therefore can intentionally differ from the original query’s incorrect totals. Assume validated non-null customer keys, consistent TIMESTAMP_NTZ source cutoffs, compatible currencies and the appropriate tenant/source scope. COALESCE to zero means no qualifying side under that contract; do not use it to conceal invalid/missing amounts.

In an actual financial system, transaction date and payment date may not be interchangeable. If reconciliation requires settlement against historical transactions, outstanding balances, payment allocation or specific time-zone cutoffs, the business logic must account for those requirements.

### 10.5 Improve physical data organization

After examining recurring query patterns and clustering information, consider clustering large transaction and payment tables by their relevant reporting dates.

```sql
ALTER TABLE fact_transactions
CLUSTER BY (TO_DATE(transaction_timestamp));

ALTER TABLE fact_payments
CLUSTER BY (TO_DATE(payment_timestamp));
```

This should be evaluated independently because clustering introduces additional maintenance costs.

### 10.6 Compare the results

The following is a hypothetical outcome after SQL rewriting and improved data organization, using the same Medium warehouse.

[data-warehouse-diagram:sf-slow-case-after]

Hypothetical same-Medium outcome: 35 → 2.5 minutes (about 92.9% less); 4.2 TB → 180 GB scanned (about 95.7% less using decimal units); 300 GB remote spill → zero; 12 billion join rows → two million (6,000× smaller). Execution-only Gen1 compute at four credits/hour changes from 2.333 to 0.167 credits/run (92.9% lower). This is an illustrative combined SQL/data-organization scenario, not a measured causal A/B result. Add clustering maintenance, storage, idle time and other services.

In this case, resizing the warehouse alone would have been the wrong first approach. The primary issues were SQL logic, data modeling and unnecessary data processing.

## 11. How would you benchmark query optimization properly?

Benchmarking requires control of caching, concurrency, data snapshot, workload and automatic features.

[data-warehouse-diagram:sf-slow-benchmark]

### 11.1 Disable persisted result caching

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

This prevents the query from reusing previously persisted query results.

However, it does **not** disable the virtual warehouse's local data cache.

### 11.2 Create an isolated benchmark warehouse

```sql
CREATE WAREHOUSE IF NOT EXISTS benchmark_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

```sql
USE WAREHOUSE benchmark_wh;

ALTER SESSION SET USE_CACHED_RESULT = FALSE;

ALTER SESSION SET QUERY_TAG = 'QUERY_OPTIMIZATION_BASELINE';
```

Execute the original query, capture its query ID and collect the relevant statistics.

Tag the rewrite with QUERY_OPTIMIZATION_REWRITE before executing it, record exact query IDs for both runs and use equivalent conditions. IF NOT EXISTS does not reconfigure an already existing benchmark warehouse: verify its size, generation, clusters and service settings rather than assuming the CREATE statement established them.

### 11.3 Compare cold-cache and warm-cache performance

| Test                 | Purpose                                                      |
| -------------------- | ------------------------------------------------------------ |
| Cold warehouse cache | Measure performance without previously cached warehouse data |
| Warm warehouse cache | Measure repeated workload performance                        |
| Result cache enabled | Measure potential end-user cache benefits                    |
| Isolated execution   | Identify intrinsic query performance                         |
| Concurrent execution | Measure realistic production behavior                        |

For cold-cache testing, suspend and resume a dedicated benchmark warehouse.

```sql
ALTER WAREHOUSE benchmark_wh SUSPEND;

ALTER WAREHOUSE benchmark_wh RESUME;
```

This clears its warehouse-local data cache. Cloud services metadata and other platform-level optimizations may still be available.

Do not suspend a shared production warehouse merely to benchmark a query.

### 11.4 Compare different warehouse sizes

Run the optimized query using Small, Medium, Large and X-Large warehouses as appropriate.

Keep the dataset, SQL, caching conditions, session settings and relevant services consistent.

Repeat representative tests and compare median/tail latency and correct results. Record generation, cluster count, QAS, Optima, warehouse size, sessions/roles, maintenance, data distribution and selected literal values. Restore previous QUERY_TAG, USE_CACHED_RESULT and benchmark configuration when finished. A cold warehouse cache does not remove every platform optimization.

### 11.5 Measure the actual compute attribution

Snowflake provides `QUERY_ATTRIBUTION_HISTORY` for query-level compute credit attribution.

```sql
SELECT
    q.query_id,
    q.warehouse_size,
    q.query_tag,
    q.execution_time / 1000.0 AS execution_seconds,
    a.credits_attributed_compute,
    a.credits_used_query_acceleration
FROM snowflake.account_usage.query_history q
LEFT JOIN snowflake.account_usage.query_attribution_history a
    ON q.query_id = a.query_id
   AND a.start_time >= DATEADD('day', -7, CURRENT_TIMESTAMP())
WHERE q.start_time >= DATEADD('day', -7, CURRENT_TIMESTAMP())
AND q.query_tag IN (
    'QUERY_OPTIMIZATION_BASELINE',
    'QUERY_OPTIMIZATION_REWRITE'
)
ORDER BY q.start_time DESC;
```

Attribution excludes idle time and has reporting delays and coverage limits; NULL attribution is not automatically zero cost. Very short queries can be absent, and Adaptive Warehouses use their documented QUERY_METERING_HISTORY path. Reconcile warehouse metering plus separately applicable maintenance/storage, and do not add QAS twice when it is already included in a chosen total. Use exact recorded query IDs and aligned bounded windows for an actual experiment. See [query attribution scope](https://docs.snowflake.com/en/sql-reference/account-usage/query_attribution_history).

### 11.6 Validate result correctness

Performance optimization is incomplete unless the optimized query produces the intended business result.

For an equivalent rewrite, validate row counts, key uniqueness, aggregate totals, NULL handling, duplicate behavior, date boundaries and representative edge cases.

For set-level comparison, you can use:

```sql
SELECT * FROM baseline_result

MINUS

SELECT * FROM optimized_result;
```

And the reverse comparison:

```sql
SELECT * FROM optimized_result

MINUS

SELECT * FROM baseline_result;
```

Both should return zero records when set equivalence is expected.

[data-warehouse-diagram:sf-slow-correctness]

Since `MINUS` uses set semantics, also verify duplicate multiplicities where duplicate rows are meaningful.

If the rewrite intentionally fixes incorrect business logic, the results may differ from the baseline. Validate them against an independently established correct result instead.

## 12. How would you implement continuous query performance monitoring?

In a production environment, I would implement automated monitoring rather than manually troubleshooting every slow query.

### 12.1 Monitor recurring query patterns

[data-warehouse-diagram:sf-slow-monitoring]

Snowflake provides `QUERY_HASH` and `QUERY_PARAMETERIZED_HASH` to help group similar query patterns.

```sql
SELECT
    query_parameterized_hash,
    query_parameterized_hash_version,
    warehouse_id,
    warehouse_name,
    COUNT(*) AS execution_count,

    ROUND(
        AVG(execution_time) / 1000.0,
        2
    ) AS avg_execution_seconds,

    ROUND(
        APPROX_PERCENTILE(execution_time, 0.95) / 1000.0,
        2
    ) AS p95_execution_seconds,

    ROUND(
        AVG(queued_overload_time) / 1000.0,
        2
    ) AS avg_queue_seconds,

    ROUND(
        SUM(bytes_spilled_to_remote_storage) / POWER(1024, 3),
        2
    ) AS total_remote_spill_gib,

    ROUND(
        SUM(bytes_scanned) / POWER(1024, 3),
        2
    ) AS total_scanned_gib

FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD('day', -7, CURRENT_TIMESTAMP())
  AND UPPER(execution_status) = 'SUCCESS'
  AND query_parameterized_hash IS NOT NULL
GROUP BY
    query_parameterized_hash,
    query_parameterized_hash_version,
    warehouse_id,
    warehouse_name
HAVING COUNT(*) >= 5
ORDER BY p95_execution_seconds DESC;
```

The query includes hash version and warehouse identity as well as readable name; otherwise renamed/recreated objects and hash-version changes can confound groups. Binary byte totals are labeled GiB. Parameter selectivity, policies, data and generation still matter within one hash. Track failures/cancellations separately, and alert on end-to-end elapsed/queue latency as well as execution time so contention is not hidden by fast successful executions.

### 12.2 Define operational alerting thresholds

The following are example thresholds, not universal Snowflake recommendations.

| Metric                   | Example alert condition                               |
| ------------------------ | ----------------------------------------------------- |
| Query latency regression | P95 execution time exceeds 2× historical baseline     |
| Query SLA violation      | Execution time exceeds workload SLA                   |
| Remote spilling          | More than 10 GB per execution                         |
| Local spilling           | More than 100 GB per execution                        |
| Poor pruning             | Scans over 80% for an expected highly selective query |
| Warehouse queuing        | P95 queue time exceeds 30 seconds                     |
| Credit consumption       | More than 50% above workload baseline                 |
| Join expansion           | Unexpected output-to-input ratio exceeds 10×          |
| Compilation time         | Exceeds 30 seconds for normally simple queries        |

For production alerting, I would establish different thresholds for interactive dashboards, batch ETL, ad hoc analytics and critical financial reporting.

The monitoring pipeline should also account for Account Usage reporting delays. For more immediate troubleshooting, use Snowsight or appropriate Information Schema query-history functions.

## 13. Snowflake query optimization decision matrix

[data-warehouse-diagram:sf-slow-decision]

| Observation                    | Likely cause                                    | Recommended action                          |
| ------------------------------ | ----------------------------------------------- | ------------------------------------------- |
| High compilation time          | Complex SQL or nested views                     | Simplify query structure                    |
| High warehouse queue time      | Compute contention                              | Isolate workloads or scale out              |
| High provisioning time         | Warehouse startup or provisioning               | Review suspend/resume configuration         |
| High transaction blocked time  | Concurrent transaction conflicts                | Investigate transaction patterns            |
| High bytes scanned             | Unnecessary data access                         | Filter data and select required columns     |
| Poor partition pruning         | Inefficient predicates or physical organization | Rewrite predicates or improve clustering    |
| Large local spilling           | Memory pressure                                 | Reduce intermediate data or scale up        |
| Large remote spilling          | Substantial resource pressure                   | Fix SQL or increase warehouse size          |
| Exploding join                 | Incorrect conditions or incompatible grains     | Correct joins and pre-aggregate             |
| Expensive aggregate            | High cardinality or large input                 | Reduce input or precompute summaries        |
| Expensive sort                 | Large global ordering                           | Remove unnecessary sorting or limit results |
| Expensive FLATTEN              | Excessive semi-structured expansion             | Filter before expansion                     |
| Expensive repeated calculation | Repeated computation                            | Materialized view or summary table          |
| Slow selective lookup          | Inefficient data access path                    | Search Optimization Service                 |
| High remote reading            | Ineffective warehouse caching                   | Review workload and cache strategy          |
| High compute credits           | Inefficient execution or sizing                 | Benchmark SQL and warehouse alternatives    |

## 14. Comparison with Spark query optimization

Many Snowflake performance concepts have equivalents in Apache Spark.

| Apache Spark                         | Snowflake                                                 |
| ------------------------------------ | --------------------------------------------------------- |
| Spark UI                             | Snowflake Query Profile                                   |
| SQL execution DAG                    | Query execution operator graph                            |
| Executor memory pressure             | Warehouse memory pressure                                 |
| Shuffle spill                        | Local or remote intermediate-data spilling                |
| Partition pruning                    | Micro-partition pruning                                   |
| Shuffle read/write                   | Distributed network communication                         |
| Broadcast/hash join analysis         | Physical join analysis                                    |
| Increase executor resources          | Increase warehouse size                                   |
| Increase workload execution capacity | Warehouse scale-out or isolation                          |
| Spark event logs                     | Query History and operator statistics                     |
| Data file organization               | Natural clustering and clustering keys                    |
| DataFrame cache                      | Warehouse data cache, with different management semantics |

The fundamental optimization principle is similar: minimize unnecessary scans, avoid excessive intermediate data, reduce expensive data movement and ensure sufficient resources for legitimate processing.

The main difference is that Snowflake manages much more of the underlying distributed execution infrastructure. Engineers generally optimize SQL, physical data organization, warehouse configuration and workload architecture rather than manually configuring executor memory, shuffle partitions or worker nodes.

## 15. Common interview traps

| Interview question                                                                   | Correct answer                                                                       |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Does a larger warehouse always make queries faster?                                  | No. Performance depends on the bottleneck and available parallelism.                 |
| Does a WHERE clause guarantee partition pruning?                                     | No. Predicate characteristics and data organization matter.                          |
| Does a CTE always improve performance?                                               | No. It may produce an equivalent or different physical plan.                         |
| Does SELECT DISTINCT fix an exploding join?                                          | It may hide duplicate output without fixing the root cause.                          |
| Is all disk spilling unacceptable?                                                   | No. Its volume and impact on SLA and cost determine severity.                        |
| Is all remote spilling evidence of insufficient memory?                              | No. Small remote writes can be associated with Query Acceleration Service.           |
| Does disabling result caching disable all caching?                                   | No. Warehouse-local data caching remains separate.                                   |
| Does a multi-cluster warehouse accelerate a single query?                            | Generally, its primary purpose is concurrency scaling.                               |
| Does resizing help queries already executing?                                        | Newly provisioned resources are generally used for queued and subsequent statements. |
| Should every large table have a clustering key?                                      | No. Natural clustering may be sufficient, and maintenance consumes credits.          |
| Is a full-table scan always inefficient?                                             | No. Some analytical requirements legitimately need all records.                      |
| Does defining a primary key prevent duplicate records in a standard Snowflake table? | No. Standard-table primary keys are generally informational rather than enforced.    |

## 16. Final interview-ready answer

> When troubleshooting a slow-running Snowflake query, I first analyze Query History to separate compilation time, warehouse queuing, provisioning delays, transaction blocking and actual execution time.
>
> If query execution is the bottleneck, I inspect Query Profile to identify expensive operators such as table scans, joins, aggregations, sorting and window functions.
>
> For expensive table scans, I compare partitions scanned against total partitions to determine whether micro-partition pruning is effective. If pruning is poor relative to the query's selectivity, I investigate predicates, data organization and clustering.
>
> For expensive joins, I compare input and output cardinality to detect exploding joins, incomplete join conditions, duplicate keys and incompatible fact-table grains. I reduce intermediate data using appropriate filtering, pre-aggregation and correct join conditions.
>
> I also examine local and remote disk spilling. Local spilling indicates intermediate data has exceeded available memory, while substantial remote spilling can indicate more severe resource pressure. If the SQL is already efficient and the workload legitimately requires more resources, I benchmark a larger warehouse.
>
> If the problem is high concurrency rather than individual query execution, I consider multi-cluster warehouses or workload isolation instead of simply increasing warehouse size.
>
> Finally, I benchmark the original and optimized queries under controlled caching conditions, validate business correctness, compare execution time and credit consumption, and implement monitoring to detect future performance regressions.

**The most important principle is to reduce unnecessary work before allocating additional compute. A well-optimized Snowflake query should meet its performance SLA, produce correct results and consume an appropriate number of credits.**

The benchmark figures and alert thresholds throughout this answer are illustrative engineering examples, not measurements from an actual Snowflake environment.

### Official Snowflake documentation

- [Query Profile and common query performance problems](https://docs.snowflake.com/en/user-guide/ui-snowsight-activity)
- [GET_QUERY_OPERATOR_STATS](https://docs.snowflake.com/en/sql-reference/functions/get_query_operator_stats)
- [Troubleshooting memory and disk spilling](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-memory)
- [Query Insights](https://docs.snowflake.com/en/user-guide/query-insights)
- [Increasing warehouse size](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-size)
- [Optimizing query performance](https://docs.snowflake.com/en/user-guide/performance-query-options)

The examples have not been executed against a live Snowflake account.
