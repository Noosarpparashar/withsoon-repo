# A Redshift query is spilling intermediate results to disk. How would you troubleshoot it?

Investigate the operator, data grain, skew and resource contention before choosing a correction. This answer covers spill diagnostics, memory behavior, query rewriting, physical design, WLM, capacity and correctness validation.

## 1. What is disk spilling in Redshift?

Amazon Redshift executes analytical queries using a Massively Parallel Processing (MPP) architecture. Compute resources process different portions of data in parallel and use available memory to perform operations such as joins, sorting, aggregation, and window functions.

When an execution operation requires more memory than is available to it, Redshift may temporarily write intermediate results to disk or remote storage and subsequently read them back to complete the operation.

This process is known as **disk spilling**, or disk-based query execution.

### Example

Suppose Redshift is performing a large hash join.

| Parameter                         | Illustrative value |
| --------------------------------- | ------------------ |
| Memory available to the operation | 4 GB               |
| Required working memory           | 12 GB              |
| Memory shortfall                  | 8 GB               |

Redshift cannot maintain the entire working data structure in memory. It may partition the intermediate data, spill partitions to temporary storage, and process them subsequently.

The actual spill volume is not necessarily equal to the memory shortfall because intermediate data can be partitioned, compressed, written, and reread multiple times.

[data-warehouse-diagram:rs-spill-overview]

Disk spilling does not necessarily mean the query will fail. It is a mechanism that allows queries to complete despite memory constraints. However, excessive spilling can significantly increase execution time, I/O utilization, and resource contention.

## 2. Why does disk spilling occur?

Disk spilling can happen because of insufficient memory, inefficient SQL, poor table design, inaccurate optimizer estimates, or excessive workload concurrency.

### 2.1 Large hash joins

Consider two large tables:

| Table           | Rows        | Illustrative size |
| --------------- | ----------- | ----------------- |
| `fact_orders`   | 1 billion   | 500 GB            |
| `fact_payments` | 800 million | 350 GB            |

```sql
SELECT
    o.customer_id,
    SUM(p.payment_amount)
FROM fact_orders o
JOIN fact_payments p
    ON o.order_id = p.order_id
GROUP BY o.customer_id;
```

If Redshift chooses a hash join, it generally performs the following operations:

1. Reads the build-side input.
2. Builds hash tables using the join key.
3. Reads the probe-side input.
4. Looks up matching records in the hash tables.
5. Produces joined records.
6. Aggregates the results.

If the hash table cannot fit within the memory available to the execution step, parts of the join may spill.

Conceptual representation of a hash join exceeding its memory allocation.

[data-warehouse-diagram:rs-spill-hash]

Memory requirements depend on:

- Number of build-side records.
- Width of each record.
- Hash table overhead.
- Data distribution across slices.
- Join key cardinality and frequency.
- Memory allocated to the query.

A 100 GB compressed table on disk does not necessarily require 100 GB of working memory. In-memory representations, projected columns, hash structures, and distribution determine the actual requirement.

### 2.2 High-cardinality aggregations

Consider:

```sql
SELECT
    customer_id,
    product_id,
    transaction_date,
    SUM(amount)
FROM fact_transactions
GROUP BY
    customer_id,
    product_id,
    transaction_date;
```

Suppose the table contains 500 million records.

Different grouping columns can produce dramatically different numbers of aggregation groups.

#### Illustrative aggregation cardinality

[data-warehouse-diagram:rs-spill-cardinality]

Chosen distinct groups from a 500-million-row input: **100 countries**, **100,000 products**, **ten million customers**, or **200 million customer/product/date combinations**. They illustrate different state sizes, not measured cardinalities or a fixed log-scale chart.

For hash-based aggregation, Redshift needs to maintain grouping keys and aggregate states.

A conceptual formula is:

**Aggregation-state model ≈ group count × (key bytes + aggregate-state bytes + allocation/hash overhead).**

Where:

- G = Number of groups.
- K = Size of grouping keys.
- S = Size of aggregate states.
- H = Hash table and allocation overhead.

For example, assuming 100 million groups and 80 bytes of working state per group:

**100 million groups × 80 bytes/group = eight decimal GB.**

This is an illustrative aggregate memory requirement before accounting for distribution, additional buffers, or other execution operators.

### 2.3 Large sorting operations

[data-warehouse-diagram:rs-spill-sort]

```sql
SELECT *
FROM fact_transactions
ORDER BY transaction_timestamp;
```

Sorting hundreds of millions of wide records can exceed available memory.

When an external sorting operation is required, the engine can sort smaller portions of the input, write temporary sorted data, and subsequently merge those portions.

Common memory-intensive operations include:

- `ORDER BY`
- `SELECT DISTINCT`
- `COUNT(DISTINCT column)`
- `UNION`
- Window functions requiring sorting

For example:

```sql
SELECT
    customer_id,
    transaction_id,
    ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY transaction_timestamp DESC
    ) AS rn
FROM fact_transactions;
```

Large customer partitions can create memory pressure. If deterministic row numbering matters, use a validated stable tie-breaker (such as a unique transaction ID) in addition to transaction timestamp; the shown ordering alone leaves equal-timestamp rows unordered.

### 2.4 Data skew

Redshift distributes processing across slices. Ideally, each slice receives approximately equal work.

However, a poorly selected distribution key or skewed join key can cause one slice to process disproportionately large amounts of data.

#### Memory pressure across slices

[data-warehouse-diagram:rs-spill-skew]

Six illustrative demands **2.2 + 2.8 + 2.5 + twelve + 2.1 + 2.4 = 24 GB**, with **six × four = 24 GB allocated**. Slice three needs twelve GB against a four-GB allocation, a local eight-GB shortfall despite sufficient total memory in the arithmetic model. This is not a measured peak/spill-byte equivalence.

Unused memory on other slices does not automatically eliminate a local execution bottleneck.

This is why increasing overall cluster memory does not always solve spilling.

### 2.5 Excessive query concurrency

Suppose a manual WLM queue has a fixed 100 GB memory allocation.

| Concurrent query slots | Illustrative memory per slot |
| ---------------------- | ---------------------------- |
| 2                      | 50 GB                        |
| 5                      | 20 GB                        |
| 10                     | 10 GB                        |
| 20                     | 5 GB                         |
| 50                     | 2 GB                         |

Increasing concurrency reduces the memory available per slot in manual WLM.

A query that runs successfully during the night may spill significantly during business hours because of differences in workload scheduling, available execution resources, and concurrent resource contention.

### 2.6 Other common causes

| Cause                       | Impact                                                                   |
| --------------------------- | ------------------------------------------------------------------------ |
| Stale table statistics      | Incorrect cardinality estimates and unsuitable execution plans           |
| `SELECT *`                  | Larger intermediate records when unnecessary columns are carried forward |
| Many-to-many joins          | Exploding intermediate result sets                                       |
| Missing filters             | Excessive input to joins and aggregations                                |
| Poor distribution keys      | Redistribution and processing skew                                       |
| Large broadcasts            | Replication of intermediate data across compute nodes                    |
| Undersized cluster          | Insufficient working resources                                           |
| Unnecessary `DISTINCT`      | Additional sorting or aggregation                                        |
| Complex SQL transformations | Multiple memory-intensive execution stages                               |

AWS identifies joins, sorting, aggregation and window operations as common sources of spilling. It also documents local spill storage and overflow to Amazon S3.

## 3. How do you identify disk-based query execution?

The SQL statements, identifiers and numeric scenarios are independent reference examples. They have not been run against a live warehouse. Prepare the named source objects, authorized monitoring access and intended workload before adapting them. My investigation starts with execution evidence rather than immediately increasing compute capacity.

### Step 1: Identify the slow query

Use `SYS_QUERY_HISTORY`.

```sql
SELECT
    query_id,
    status,
    start_time,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    queue_time / 1000000.0 AS queue_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    result_cache_hit,
    query_text
FROM sys_query_history
WHERE start_time >= DATEADD(hour, -24, GETDATE())
ORDER BY execution_time DESC
LIMIT 20;
```

This helps distinguish between:

- Queries spending time waiting in a queue.
- Queries spending time actually executing.
- Queries benefiting from result caching.
- Failed or long-running queries.

For example:

| Query ID | Queue time | Execution time | Total time |
| -------- | ---------- | -------------- | ---------- |
| 101      | 2 sec      | 240 sec        | 242 sec    |
| 102      | 180 sec    | 10 sec         | 190 sec    |
| 103      | 1 sec      | 600 sec        | 601 sec    |

Queries 101 and 103 require execution-level investigation.

Query 102 primarily has a workload scheduling problem.

The displayed queue + execution totals are simplified chosen components; actual elapsed/queue/execution/planning/lock counters are not necessarily an exhaustive nonoverlapping sum. Microsecond units need explicit conversion, and active-query metrics may still be incomplete. Record deployment, database/query identity, status and observation time.

### Step 2: Identify spilling operators using SYS_QUERY_DETAIL

This is the preferred modern approach for examining query execution across Redshift deployment models.

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS operation,
    duration / 1000000.0 AS segment_duration_seconds,
    input_rows,
    output_rows,
    input_bytes,
    output_bytes,
    spilled_block_local_disk AS local_spill_blocks,
    spilled_block_remote_disk AS remote_spill_blocks,
    data_skewness,
    time_skewness
FROM sys_query_detail
WHERE query_id = 123456
  AND LOWER(TRIM(metrics_level)) = 'step'
  AND (
      COALESCE(spilled_block_local_disk, 0) > 0
      OR COALESCE(spilled_block_remote_disk, 0) > 0
  )
ORDER BY
    remote_spill_blocks DESC,
    local_spill_blocks DESC;
```

Use the explicit LOWER(TRIM(metrics_level)) = step filter in the revised example. Preserve child/stream/segment/step identity and avoid mixing hierarchy levels. Segment duration repeats on step-level rows; the alias now makes that scope explicit. [SYS detail semantics](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html).

Important columns:

| Column                      | Purpose                         |
| --------------------------- | ------------------------------- |
| `step_name`                 | Execution operation             |
| `input_rows`                | Input cardinality               |
| `output_rows`               | Output cardinality              |
| `input_bytes`               | Input data volume               |
| `output_bytes`              | Output data volume              |
| `spilled_block_local_disk`  | Blocks spilled to local storage |
| `spilled_block_remote_disk` | Blocks spilled to S3            |
| `data_skewness`             | Imbalance in output data        |
| `time_skewness`             | Imbalance in processing time    |

Illustrative results:

| Operation | Local spill blocks | Remote spill blocks |
| --------- | ------------------ | ------------------- |
| Hash      | 24,000             | 8,000               |
| Aggregate | 12,000             | 0                   |
| Sort      | 4,000              | 0                   |

#### Spill volume by execution step

[data-warehouse-diagram:rs-spill-operators]

At the chosen comparable scope, local totals **24,000 + 12,000 + 4,000 = 40,000 blocks** and remote totals **8,000**. Hash contributes **32,000 of 48,000 combined displayed blocks (66.67%)**; aggregate twelve thousand and sort four thousand. These block counters are not cumulative read/write I/O bytes or an end-to-end cost calculation.

The hash operation should be investigated first in this example because it accounts for the largest spill and includes remote spill.

One subtle point: the `duration` field in this view is recorded at segment level, so do not simply sum durations across every step to calculate total query execution time.

### Step 3: Use SVL_QUERY_SUMMARY

The legacy examples use illustrative child ID **34567**, separate from SYS user query **123456**. Map the actual submitted query to its legacy child records; do not equate these ID families. Keep statement/segment/step scope and authorized coverage. The revised workmem / 1,048,576 aliases use MiB, while workmem itself is assigned bytes.

```sql
SELECT
    query,
    stm,
    seg,
    step,
    TRIM(label) AS operation,
    rows,
    bytes,
    workmem / 1048576.0 AS allocated_working_mib,
    is_diskbased,
    maxtime / 1000000.0 AS max_time_seconds
FROM svl_query_summary
WHERE query = 34567
ORDER BY stm, seg, step;
```

The most important column is:

```text
is_diskbased = 't'
```

This indicates that the operation was disk-based on at least one node.

To retrieve only spilling operations:

```sql
SELECT
    query,
    stm,
    seg,
    step,
    label,
    rows,
    workmem,
    is_diskbased
FROM svl_query_summary
WHERE query = 34567
  AND is_diskbased = 't';
```

workmem represents assigned working memory, not measured peak consumption. is_diskbased indicates that a supported step used disk on at least one node, without establishing spill volume, frequency or the sole latency cause. [Legacy summary columns](https://docs.aws.amazon.com/redshift/latest/dg/r_SVL_QUERY_SUMMARY.html).

### Step 4: Identify slice-level skew

Use `SVL_QUERY_REPORT` where applicable.

```sql
SELECT
    slice,
    segment,
    step,
    TRIM(label) AS operation,
    rows,
    bytes,
    workmem / 1048576.0 AS workmem_mib,
    is_diskbased,
    elapsed_time / 1000000.0 AS elapsed_seconds
FROM svl_query_report
WHERE query = 34567
ORDER BY segment, step, slice;
```

Suppose a particular hash step produces:

| Slice | Output rows | Disk-based | Time    |
| ----- | ----------- | ---------- | ------- |
| 0     | 5 million   | No         | 8 sec   |
| 1     | 6 million   | No         | 9 sec   |
| 2     | 5 million   | No         | 8 sec   |
| 3     | 90 million  | Yes        | 180 sec |

This strongly suggests processing skew rather than uniform memory shortage.

[data-warehouse-diagram:rs-spill-slice-evidence]

The four displayed slices output **106 million rows**, with **90 million / 84.91%** on slice three and max/min **18×**. SVL_QUERY_REPORT rows/bytes are step outputs, while elapsed_time is recorded for the segment; do not call these exclusive per-operator runtimes. Inspect key frequencies, NULLs, exchanges and actual critical-path evidence. [Slice report semantics](https://docs.aws.amazon.com/redshift/latest/dg/r_SVL_QUERY_REPORT.html).

### Step 5: Identify historically expensive spilling queries

For provisioned clusters, use:

```sql
SELECT
    query,
    query_execution_time,
    query_temp_blocks_to_disk,
    query_temp_blocks_to_disk / 1024.0
        AS temp_disk_gib_approx
FROM svl_query_metrics_summary
WHERE query_temp_blocks_to_disk > 0
ORDER BY query_temp_blocks_to_disk DESC
LIMIT 20;
```

This metric is temporary space in documented one-MB blocks, not cumulative spill write/read traffic. The blocks / 1,024 conversion is labeled approximate GiB under a binary MB-block convention; retain the raw count and documented unit when comparing other views or billing data.

For Serverless and broader execution coverage, prefer the `SYS` monitoring views over legacy `STL` and `SVL` views.

## 4. Analyze the query execution plan using EXPLAIN

[data-warehouse-diagram:rs-spill-plan]

Once I know which operator is spilling, I examine the query plan.

```sql
EXPLAIN
SELECT
    o.customer_id,
    SUM(p.payment_amount)
FROM fact_orders o
JOIN fact_payments p
    ON o.order_id = p.order_id
GROUP BY o.customer_id;
```

An illustrative execution plan:

```text
XN HashAggregate
  -> XN Hash Join DS_DIST_BOTH
       Hash Cond: (o.order_id = p.order_id)

       -> XN Seq Scan on fact_orders

       -> XN Hash
            -> XN Seq Scan on fact_payments
```

Potential problems include:

| Plan operation              | Potential problem                            |
| --------------------------- | -------------------------------------------- |
| `XN Hash`                   | Large hash table                             |
| `XN Hash Join DS_DIST_BOTH` | Both inputs require redistribution           |
| `XN HashAggregate`          | High-cardinality aggregation state           |
| `XN Sort`                   | Large sorting workload                       |
| `DS_BCAST_INNER`            | Broadcasting a potentially large inner input |
| `XN Nested Loop`            | Potentially expensive pairwise comparisons   |

The distinction between estimated and actual execution is important.

**EXPLAIN does not execute the query and does not directly prove that spilling occurred.** It exposes the planned execution strategy, estimated cardinality, and estimated cost. Runtime system views reveal what happened during execution.

I would correlate the execution plan with `SYS_QUERY_DETAIL` or `SVL_QUERY_SUMMARY` to identify the problematic operation.

## 5. How do large joins and aggregations affect memory consumption?

### 5.1 Hash join memory consumption

The build-side hash table is a major contributor to memory consumption.

A simplified conceptual formula is:

**Build-side hash-state model ≈ build records × (projected payload bytes + per-record overhead).**

Where:

- N = Number of build-side records.
- W = Projected record width.
- H = Hash table overhead per record.

Suppose a hash table is built using 100 million records.

| Component                | Value       |
| ------------------------ | ----------- |
| Number of records        | 100 million |
| Projected record width   | 100 bytes   |
| Assumed hash overhead    | 32 bytes    |
| Estimated working memory | 13.2 GB     |

If projection reduces the record width from 100 bytes to 24 bytes:

**100 million × (24 + 32) bytes = 5.6 decimal GB.**

This represents an illustrative memory reduction of approximately 58%.

#### Impact of column projection

[data-warehouse-diagram:rs-spill-projection]

Using decimal GB: **100 million × (100-byte payload + 32 overhead) = 13.2 GB**; narrowing payload to 24 bytes gives **100 million × 56 = 5.6 GB**. The **7.6-GB / 57.58%** reduction is a chosen working-state model, not measured Redshift memory or a scan-time guarantee.

Actual Redshift memory usage depends on its execution implementation, distribution, and memory management.

### 5.2 Many-to-many joins and intermediate result explosion

[data-warehouse-diagram:rs-spill-fanout]

Consider two tables:

- `fact_orders`: Multiple order line items per order.
- `fact_payments`: Multiple payment transactions per order.

Suppose an order has 10 line items and 5 payment records.

```sql
SELECT *
FROM fact_orders o
JOIN fact_payments p
    ON o.order_id = p.order_id;
```

The join produces:

**Ten items × five payments = fifty combinations per order.**

For 10 million orders:

**Ten million orders × fifty combinations = 500 million joined rows.**

Assuming every order contains 10 line items and 5 payments.

This creates two problems:

- Increased memory and temporary storage requirements.
- Incorrect financial metrics due to double-counting.

Even if the final query returns just 100 rows, the intermediate join may process hundreds of millions of records.

**Final result size is not a reliable indicator of query memory consumption.**

### 5.3 Aggregation cardinality

Compare these two queries:

```sql
SELECT
    country,
    SUM(amount)
FROM transactions
GROUP BY country;
```

```sql
SELECT
    customer_id,
    transaction_id,
    SUM(amount)
FROM transactions
GROUP BY customer_id, transaction_id;
```

The first query might maintain fewer than 200 aggregation groups.

The second could maintain hundreds of millions of groups.

Both queries may scan the same amount of source data, but the second can require substantially more aggregation memory.

### 5.4 Multiple memory-intensive operators

Consider the following execution flow:

[data-warehouse-diagram:rs-spill-pipeline]

Some execution operations can overlap or retain intermediate state while other operations execute. Consequently, memory consumption depends on the overall physical execution strategy, not simply the largest source table.

## 6. Would increasing compute capacity solve the problem?

**Yes, in some cases. But scaling should not be the default solution.**

There are several ways to provide more execution resources.

### 6.1 Horizontal scaling: Add more compute nodes

Suppose a query processes an evenly distributed 400 GB working dataset.

#### Horizontal scaling

[data-warehouse-diagram:rs-spill-horizontal]

For a perfectly balanced **400-GB working dataset**, four equivalent nodes receive **100 GB each**, while eight receive **50 GB each**. This is a distribution illustration, not a guarantee that each operator scales linearly or that one hot key is split.

Adding nodes can provide more total memory, parallel execution resources, network bandwidth and temporary storage.

It is effective when the workload is genuinely large and evenly distributed.

However, if one join key accounts for 40% of all records, adding more nodes may not resolve the hotspot because those records may still be assigned to the same slice during hash distribution.

### 6.2 Vertical scaling: Use larger node types

Moving to a larger supported node type can provide more memory and processing resources.

This can help when:

- Individual execution partitions require more memory.
- Large joins are unavoidable.
- Aggregations have inherently high cardinality.
- The workload is already optimized.
- The cluster repeatedly experiences resource pressure.

When selecting node types, consider memory and CPU resources per slice, not only the total memory of each node.

Larger nodes also increase infrastructure costs.

### 6.3 Increase Redshift Serverless capacity

For Redshift Serverless, compute capacity is measured in Redshift Processing Units (RPUs).

Increasing base capacity, or adjusting scaling limits when they are restrictive, can provide additional resources to complex workloads.

For example, an experiment could compare:

| Configuration | Base capacity |
| ------------- | ------------- |
| Existing      | 32 RPU        |
| Test 1        | 64 RPU        |
| Test 2        | 128 RPU       |

Higher RPU capacity can improve query performance, but the actual benefit depends on query complexity, data distribution, and how Redshift allocates resources.

### 6.4 When scaling helps and when it does not

| Problem                       | Would scaling help? | Preferred approach      |
| ----------------------------- | ------------------- | ----------------------- |
| Uniform memory shortage       | Yes                 | Increase capacity       |
| Large unavoidable aggregation | Often               | Optimize, then scale    |
| High concurrent workload      | Often               | WLM and capacity        |
| Severe join skew              | Limited             | Fix distribution        |
| Cartesian join                | Limited             | Fix SQL                 |
| Many-to-many explosion        | Limited             | Correct join grain      |
| Unnecessary sorting           | Possibly            | Remove unnecessary sort |
| Stale statistics              | Not directly        | ANALYZE                 |
| Poor distribution design      | Limited             | Redesign distribution   |

### 6.5 Capacity planning and cost trade-offs

### Compute scaling cost model

[data-warehouse-diagram:rs-spill-cost]

Explicit chosen comparison consistent with the pasted outputs: baseline **one compute unit × 100 seconds = 100 unit-seconds**; doubled capacity at **40 seconds** uses **80 unit-seconds**. That is **2.5× speedup**, **0.8× consumption / 20% lower** under this model. This does not include idle provisioned time, billing minima, shared work, storage or other charges, and does not reconstruct missing slider state.

Doubling capacity is not necessarily more expensive per completed query if runtime decreases sufficiently. However, the economics differ between an always-running provisioned cluster and Serverless usage-based billing.

## 7. How can query rewriting reduce disk spilling?

Query rewriting is generally the first optimization I would attempt after identifying the problematic operator.

### 7.1 Apply filters as early as possible

[data-warehouse-diagram:rs-spill-filters]

Consider an expensive query that calculates daily customer revenue by joining all historical records.

```sql
SELECT
    o.customer_id,
    SUM(p.payment_amount)
FROM fact_orders o
JOIN fact_payments p
    ON o.order_id = p.order_id
GROUP BY o.customer_id;
```

If the business requirement is limited to December orders, use a restrictive date range.

```sql
SELECT
    o.customer_id,
    SUM(p.payment_amount)
FROM fact_orders o
JOIN fact_payments p
    ON o.order_id = p.order_id
WHERE o.order_date >= DATE '2026-12-01'
  AND o.order_date <  DATE '2027-01-01'
GROUP BY o.customer_id;
```

If there are appropriate business constraints on payment dates, filter those as well.

However, do not arbitrarily apply the same date range to payments because an order placed in December may be paid in January.

Early filtering reduces input cardinality and potentially hash table size, redistribution volume and aggregation work.

### 7.2 Avoid functions on filter columns where possible

Less efficient:

```sql
SELECT
    customer_id,
    SUM(amount)
FROM transactions
WHERE DATE_TRUNC('month', transaction_timestamp)
      = TIMESTAMP '2026-12-01 00:00:00'
GROUP BY customer_id;
```

Prefer:

```sql
SELECT
    customer_id,
    SUM(amount)
FROM transactions
WHERE transaction_timestamp >= TIMESTAMP '2026-12-01 00:00:00'
  AND transaction_timestamp <  TIMESTAMP '2027-01-01 00:00:00'
GROUP BY customer_id;
```

The second form is generally more favorable for block elimination when the timestamp is an appropriate sort key.

Reducing scan volume helps spilling when it also reduces the number or width of rows reaching memory-intensive operators.

### 7.3 Select only required columns

Inefficient:

```sql
SELECT *
FROM fact_orders o
JOIN fact_payments p
    ON o.order_id = p.order_id;
```

Improved:

```sql
SELECT
    o.customer_id,
    p.payment_amount
FROM fact_orders o
JOIN fact_payments p
    ON o.order_id = p.order_id;
```

This reduces the amount of data that needs to be carried through the execution plan.

Redshift can already eliminate unnecessary columns in many plans. Therefore, removing `SELECT *` from an inner subquery will not necessarily improve performance if the optimizer was already pruning those columns.

### 7.4 Pre-aggregate before joining

This is particularly important when joining two large fact tables.

Suppose we need order-level revenue and payment amounts.

Instead of joining line items directly with payment transactions, aggregate both tables to a common order-level grain.

```sql
WITH order_summary AS (
    SELECT
        order_id,
        SUM(order_amount) AS total_order_amount
    FROM fact_order_items
    GROUP BY order_id
),
payment_summary AS (
    SELECT
        order_id,
        SUM(payment_amount) AS total_payment_amount
    FROM fact_payments
    GROUP BY order_id
)
SELECT
    o.order_id,
    o.total_order_amount,
    COALESCE(p.total_payment_amount, 0)
        AS total_payment_amount
FROM order_summary o
LEFT JOIN payment_summary p
    ON o.order_id = p.order_id;
```

#### Before and after optimization

[data-warehouse-diagram:rs-spill-preaggregate]

Under ten million orders with ten items and five payments each: **100 million order items**, **50 million payments**, and **500 million raw joined rows**. One row per order on each side gives **ten million joined rows**, a **50× / 98%** reduction. This assumes that the output grain is correct and every order has those source matches; outer-join coverage and absent payments require their stated semantics.

Pre-aggregation can itself require considerable memory, but it avoids an even larger downstream join.

This technique also prevents financial double-counting and is an important warehouse modeling practice.

### 7.5 Replace unnecessary joins with EXISTS

[data-warehouse-diagram:rs-spill-rewrites]

Suppose we want to find customers who have made at least one payment.

Inefficient approach:

```sql
SELECT DISTINCT
    c.customer_id
FROM dim_customer c
JOIN fact_payments p
    ON c.customer_id = p.customer_id;
```

Improved:

```sql
SELECT
    c.customer_id
FROM dim_customer c
WHERE EXISTS (
    SELECT 1
    FROM fact_payments p
    WHERE p.customer_id = c.customer_id
);
```

Assuming `dim_customer` has one record per customer, the second query avoids the need to produce every matching customer-payment combination and subsequently deduplicate it.

The optimizer may implement this using a semi-join strategy.

### 7.6 Replace UNION with UNION ALL where appropriate

```sql
SELECT customer_id FROM customers_india
UNION
SELECT customer_id FROM customers_usa;
```

`UNION` requires duplicate elimination.

If duplicates are acceptable or the datasets are guaranteed to be disjoint:

```sql
SELECT customer_id FROM customers_india
UNION ALL
SELECT customer_id FROM customers_usa;
```

This avoids unnecessary deduplication work.

Never make this replacement unless the business semantics permit it.

### 7.7 Use approximate distinct counting where acceptable

Exact:

```sql
SELECT COUNT(DISTINCT customer_id)
FROM fact_transactions;
```

Approximate:

```sql
SELECT APPROXIMATE COUNT(DISTINCT customer_id)
FROM fact_transactions;
```

Approximate distinct counting uses a probabilistic cardinality estimation approach based on HyperLogLog and can be beneficial for very large distinct populations.

It is suitable for exploratory analytics, unique visitor dashboards and approximate audience measurements.

It may be unsuitable for regulatory reports, financial reconciliation, billing and contractual calculations requiring exact results.

### 7.8 Break complex queries into temporary tables

[data-warehouse-diagram:rs-spill-staging]

A large query with many joins and aggregations may benefit from explicitly materialized intermediate stages.

```sql
CREATE TEMP TABLE tmp_filtered_orders
DISTSTYLE KEY
DISTKEY(order_id)
SORTKEY(order_id)
AS
SELECT
    order_id,
    customer_id
FROM fact_orders
WHERE order_date >= DATE '2026-12-01'
  AND order_date <  DATE '2027-01-01';
```

Next, create an order-level payment summary.

```sql
CREATE TEMP TABLE tmp_payment_summary
DISTSTYLE KEY
DISTKEY(order_id)
SORTKEY(order_id)
AS
SELECT
    p.order_id,
    SUM(p.payment_amount) AS total_payment
FROM fact_payments p
JOIN (
    SELECT DISTINCT order_id
    FROM tmp_filtered_orders
) o
    ON p.order_id = o.order_id
GROUP BY p.order_id;
```

CTAS tables are normally analyzed automatically, but statistics can be refreshed if needed, especially after subsequent modifications.

```sql
ANALYZE tmp_filtered_orders;
ANALYZE tmp_payment_summary;
```

Finally:

```sql
SELECT
    o.customer_id,
    SUM(p.total_payment) AS total_payment
FROM tmp_filtered_orders o
JOIN tmp_payment_summary p
    ON o.order_id = p.order_id
GROUP BY o.customer_id;
```

This temporary-table scenario assumes one row per order. The earlier line-item fact example has a different grain; verify uniqueness rather than treating its rows as order headers. Temporary tables persist within the creating session and can make queries ineligible for Concurrency Scaling. Include CTAS, maintenance and all downstream queries in the cost/freshness comparison.

Advantages include smaller execution scopes, explicit distribution strategies, easier debugging and improved control over intermediate data.

Disadvantages include additional writes, storage usage, multiple query executions and potentially reduced optimizer flexibility.

A CTE alone does not guarantee a materialization boundary. Redshift may optimize it as part of the overall query.

AWS also recommends evaluating intermediate result materialization when complex queries spill excessively.

## 8. How can table design reduce spilling?

### 8.1 Optimize distribution keys

Suppose:

```text
fact_orders     DISTKEY(customer_id)
fact_payments   DISTKEY(payment_id)
```

But the frequently executed join is:

```text
ON fact_orders.order_id = fact_payments.order_id
```

Redshift might need to redistribute both inputs.

A possible redesign is:

```text
fact_orders     DISTKEY(order_id)
fact_payments   DISTKEY(order_id)
```

[data-warehouse-diagram:rs-spill-distribution]

The desired execution plan may contain:

```text
XN Hash Join DS_DIST_NONE
```

Colocation eliminates redistribution for that join, although the hash table can still spill if it remains too large.

Before changing distribution keys, inspect their frequency distribution.

```sql
SELECT
    order_id,
    COUNT(*) AS row_count
FROM fact_payments
GROUP BY order_id
ORDER BY row_count DESC
LIMIT 20;
```

A good distribution key should balance data across slices while supporting important joins.

A distribution key optimized for one join may negatively affect another workload, so evaluate the full workload rather than just one query.

### 8.2 Use appropriate sort keys

Sort keys help Redshift eliminate unnecessary data blocks and may enable more efficient join and aggregation strategies.

For example:

```sql
CREATE TABLE fact_orders_optimized (
    order_id       BIGINT,
    customer_id    BIGINT,
    order_date     DATE,
    order_amount   DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(order_id)
SORTKEY(order_date, order_id);
```

This design favors order-date filtering and colocated order-level joins when the other table has a compatible distribution key.

If both large tables are appropriately sorted and distributed on their join keys, the optimizer may choose a merge join, potentially avoiding the need for a large hash table. A merge join is not guaranteed merely because sort and distribution keys are configured.

### 8.3 Enable one-phase aggregation where possible

Suppose a table uses:

```text
DISTKEY(customer_id)
SORTKEY(customer_id, transaction_date)
```

The following query may qualify for one-phase aggregation:

```sql
SELECT
    customer_id,
    transaction_date,
    SUM(amount)
FROM fact_transactions
GROUP BY
    customer_id,
    transaction_date;
```

Because the grouping includes the distribution key and an appropriate leading sequence of sort-key columns, Redshift may perform aggregation more efficiently.

Compare that with a distributed two-phase aggregation:

[data-warehouse-diagram:rs-spill-aggregation]

Look for `XN GroupAggregate` in the plan as an indicator of one-phase aggregation.

### 8.4 Update stale statistics

[data-warehouse-diagram:rs-spill-statistics]

Inspect the table metadata:

```sql
SELECT
    table_id,
    "schema",
    "table",
    tbl_rows,
    size AS size_mb,
    stats_off,
    skew_rows,
    unsorted,
    diststyle,
    sortkey1
FROM svv_table_info
ORDER BY stats_off DESC;
```

Suppose Redshift estimates that a filtered input contains 1 million records, but the actual input contains 100 million records.

The optimizer may select an inappropriate join order, build side or redistribution strategy.

Refresh statistics when necessary:

```sql
ANALYZE fact_orders;
ANALYZE fact_payments;
```

Alternatively, analyze relevant predicate columns:

```sql
ANALYZE fact_orders PREDICATE COLUMNS;
```

A 100,000-row estimate versus 100 million actual rows is a **1,000×** discrepancy. Analyze the intended current database/table and check column/data-distribution changes. Statistics can change build/probe, join order and exchanges, but ANALYZE does not itself allocate more memory.

### 8.5 Use materialized views for repeated aggregations

If a dashboard repeatedly executes the same large aggregation, compute the summary once and reuse it.

```sql
CREATE MATERIALIZED VIEW mv_customer_daily_sales
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(order_date)
AS
SELECT
    customer_id,
    order_date,
    SUM(order_amount) AS total_sales,
    COUNT(*) AS order_count
FROM fact_orders
GROUP BY
    customer_id,
    order_date;
```

Refresh when required:

```sql
REFRESH MATERIALIZED VIEW mv_customer_daily_sales;
```

Dashboard queries can then access the summarized data:

```sql
SELECT
    customer_id,
    SUM(total_sales)
FROM mv_customer_daily_sales
WHERE order_date >= DATE '2026-12-01'
GROUP BY customer_id;
```

This moves expensive computation away from repeated dashboard requests.

The materialized view refresh itself can still spill, so refresh scheduling, incremental-refresh eligibility and data freshness must be considered.

## 9. How can workload management configuration help?

Redshift Workload Management (WLM) controls how workloads are scheduled and how execution resources are managed.

### 9.1 Automatic WLM

Automatic WLM dynamically manages memory allocation and query concurrency.

Instead of statically assigning the same amount of memory to every query, Redshift can manage resource allocation based on workload characteristics.

It is generally preferable for mixed workloads containing:

| Workload            | Characteristics                             |
| ------------------- | ------------------------------------------- |
| BI dashboards       | Short, frequent queries                     |
| ETL pipelines       | Large joins and transformations             |
| Financial reporting | Complex aggregations                        |
| Ad hoc analytics    | Unpredictable resource usage                |
| Backfills           | Long-running, resource-intensive operations |

Automatic WLM also supports query priorities on provisioned clusters. Priority influences scheduling and resource management but does not guarantee a particular memory allocation.

### 9.2 Manual WLM

In manual WLM, memory is divided among configured queues and their query slots.

Suppose a queue receives 100 GB of memory and has 10 slots.

**100 GB ÷ ten manual slots = ten GB per slot.**

If a large query needs more memory, the session can request additional slots using `wlm_query_slot_count`.

```sql
SET wlm_query_slot_count TO 3;

SELECT
    customer_id,
    SUM(amount)
FROM fact_transactions
GROUP BY customer_id;

RESET wlm_query_slot_count;
```

Conceptually, the query now receives the memory associated with three slots.

[data-warehouse-diagram:rs-spill-manual-wlm]

For the chosen **100 GB / ten slots = ten GB/slot** model, a three-slot request represents **30 GB** and leaves **seven slots**. Actual step/slice memory is engine-managed; no physical node is reserved by this arithmetic.

The trade-off is reduced concurrency. A query consuming three slots leaves fewer slots available for other queries and may need to wait until sufficient slots become available.

`wlm_query_slot_count` applies to manual WLM, not automatic WLM or Redshift Serverless.

### 9.3 Separate ETL and BI workloads

Suppose the same cluster runs:

- Customer-facing dashboards.
- Hourly CDC transformations.
- Daily financial reconciliation.
- Historical backfills.

A large backfill query can consume temporary storage bandwidth and degrade dashboard response times.

A conceptual workload architecture would be:

[data-warehouse-diagram:rs-spill-isolation]

An example configuration for automatic WLM on provisioned Redshift:

| Queue     | Workload                  | Priority |
| --------- | ------------------------- | -------- |
| Reporting | Dashboard queries         | High     |
| ETL       | Scheduled transformations | Normal   |
| Ad hoc    | Exploratory queries       | Low      |
| Backfill  | Historical reprocessing   | Low      |

WLM provides logical workload management, but queues still share physical infrastructure. For stronger isolation, consider separate compute environments where architecture, data-sharing support, and cost permit.

### 9.4 Does concurrency scaling solve spilling?

Concurrency scaling provides additional compute capacity for eligible concurrent workloads.

However, it primarily addresses workload concurrency rather than increasing memory indefinitely for a single problematic query.

| Scenario                      | Concurrency scaling effectiveness |
| ----------------------------- | --------------------------------- |
| Hundreds of dashboard queries | High                              |
| Queries waiting for execution | Often high                        |
| Resource contention           | Potentially useful                |
| Single enormous hash join     | Limited                           |
| Severely skewed join          | Limited                           |
| Exploding Cartesian join      | Limited                           |

I would use concurrency scaling to address overall throughput and concurrency pressure, not as the primary solution for an inefficient individual query.

## 10. How do you proactively monitor and prevent spilling?

### 10.1 Configure Query Monitoring Rules (QMR)

[data-warehouse-diagram:rs-spill-qmr]

Redshift provides the following useful monitoring metric:

```text
query_temp_blocks_to_disk
```

An example rule that logs queries using more than 50,000 MB of temporary disk space:

```json
{
  "rule_name": "log_high_disk_spill",
  "predicate": [
    {
      "metric_name": "query_temp_blocks_to_disk",
      "operator": ">",
      "value": 50000
    }
  ],
  "action": "log"
}
```

For noncritical ad hoc workloads, a more restrictive policy could abort extremely expensive queries.

```json
{
  "rule_name": "abort_excessive_disk_spill",
  "predicate": [
    {
      "metric_name": "query_temp_blocks_to_disk",
      "operator": ">",
      "value": 200000
    },
    {
      "metric_name": "query_execution_time",
      "operator": ">",
      "value": 600
    }
  ],
  "action": "abort"
}
```

The second rule requires both conditions:

- Temporary disk usage above 200,000 MB.
- Execution time above 600 seconds.

The two abort predicates are ANDed: both more than 200,000 one-MB temporary blocks and more than 600 seconds execution are required. Attach fragments to the intended supported queue; rule names do not classify workloads. Ten-second evaluations and rewritten-child scope are not precise client deadlines. Roll out logging first and review unsupported cancellation cases and transaction recovery. These are illustrative thresholds, not universal settings.

QMR thresholds should be calibrated against cluster capacity, workload criticality, and observed historical behavior. Both provisioned and Serverless deployments support relevant monitoring rules, although configuration and supported actions differ.

### 10.2 Implement operational monitoring

Given a typical Redshift, Airflow and centralized monitoring architecture, I would implement the following monitoring pipeline.

[data-warehouse-diagram:rs-spill-monitoring]

Track the following metrics:

| Metric                     | Purpose                             |
| -------------------------- | ----------------------------------- |
| Local spill blocks         | Identify memory pressure            |
| Remote spill blocks        | Identify severe spill conditions    |
| Number of spilling queries | Detect workload degradation         |
| P95 execution time         | Measure query performance           |
| P95 queue time             | Detect workload congestion          |
| Query abort count          | Identify resource protection events |
| Data and time skewness     | Detect uneven processing            |
| Input/output cardinality   | Detect exploding joins              |
| Capacity utilization       | Support scaling decisions           |

### 10.3 Implement workload-specific alert policies

| Workload                 | Suggested policy                                         |
| ------------------------ | -------------------------------------------------------- |
| BI dashboards            | Alert on sustained latency or unexpected spill           |
| Hourly ETL               | Alert on SLA risk and spill growth                       |
| Financial reconciliation | Log, alert and investigate before aborting               |
| Ad hoc queries           | Abort extreme resource consumption where appropriate     |
| Historical backfills     | Allow controlled spilling within defined resource limits |

Not every query that spills should be terminated. Some large analytical operations can spill while still meeting their SLA and remaining economically efficient.

## 11. Real-world production troubleshooting example

### Problem statement

An hourly financial reporting pipeline executes a query joining orders, payments, and refunds.

| Parameter              | Value               |
| ---------------------- | ------------------- |
| Orders                 | 1 billion records   |
| Payments               | 800 million records |
| Refunds                | 150 million records |
| Existing query runtime | 45 minutes          |
| Target SLA             | 10 minutes          |
| Temporary disk usage   | 180 GB              |

### Existing query

```sql
SELECT
    o.customer_id,
    SUM(o.order_amount) AS sales,
    SUM(p.payment_amount) AS payments,
    SUM(r.refund_amount) AS refunds
FROM fact_orders o
LEFT JOIN fact_payments p
    ON o.order_id = p.order_id
LEFT JOIN fact_refunds r
    ON o.order_id = r.order_id
WHERE o.order_date >= DATE '2026-12-01'
GROUP BY o.customer_id;
```

### Investigation findings

Assume runtime diagnostics show the following illustrative results.

| Finding                                              | Impact                         |
| ---------------------------------------------------- | ------------------------------ |
| Payments and refunds have multiple records per order | Many-to-many join explosion    |
| `DS_DIST_BOTH` in execution plan                     | Expensive redistribution       |
| Hash and aggregate operators spill                   | Insufficient working memory    |
| Outdated statistics                                  | Unsuitable optimizer estimates |
| Query runs alongside historical backfills            | Resource contention            |

### Optimized query

This independent financial scenario assumes one validated order-header row per order, consistent customer ownership, currency/status rules and the intended reporting period. The earlier ten-line-item example must first be aggregated to this grain. The optimized CTEs rely on unique filtered order IDs so their joins do not multiply payments or refunds.

```sql
WITH filtered_orders AS (
    SELECT
        order_id,
        customer_id,
        order_amount
    FROM fact_orders
    WHERE order_date >= DATE '2026-12-01'
),
payment_summary AS (
    SELECT
        p.order_id,
        SUM(p.payment_amount) AS total_payment
    FROM fact_payments p
    JOIN filtered_orders o
        ON p.order_id = o.order_id
    GROUP BY p.order_id
),
refund_summary AS (
    SELECT
        r.order_id,
        SUM(r.refund_amount) AS total_refund
    FROM fact_refunds r
    JOIN filtered_orders o
        ON r.order_id = o.order_id
    GROUP BY r.order_id
)
SELECT
    o.customer_id,
    SUM(o.order_amount) AS sales,
    SUM(COALESCE(p.total_payment, 0)) AS payments,
    SUM(COALESCE(r.total_refund, 0)) AS refunds
FROM filtered_orders o
LEFT JOIN payment_summary p
    ON o.order_id = p.order_id
LEFT JOIN refund_summary r
    ON o.order_id = r.order_id
GROUP BY o.customer_id;
```

The query now aligns all datasets to an order-level grain before final aggregation.

[data-warehouse-diagram:rs-spill-financial]

The next changes would be evaluating order-level distribution keys, refreshing statistics, isolating backfill workloads, and materializing summaries if the CTE execution plan remains expensive.

### Illustrative optimization results

[data-warehouse-diagram:rs-spill-outcomes]

Only endpoint values are available: **45 → 4.5 minutes**, a **tenfold speedup / 90% runtime reduction**, and **180 → two GB temporary space**, **98.89% lower**. The **4.5-minute** result is **5.5 minutes below the ten-minute deadline** in this hypothetical case. Missing per-stage chart samples are not reconstructed, and cumulative changes do not isolate a single causal contribution.

These are hypothetical benchmark results to demonstrate the troubleshooting approach, not measurements from an actual Redshift cluster.

The important outcome is that the query meets its SLA without increasing cluster capacity.

## 12. How would you validate the optimization?

Disable result caching during execution benchmarks so cached results do not distort comparisons.

```sql
SET enable_result_cache_for_session TO OFF;
```

Execute the original and optimized queries under comparable workload conditions, then compare:

| Metric                      | Expected improvement |
| --------------------------- | -------------------- |
| Execution time              | Decrease             |
| Queue time                  | Stable or decrease   |
| Local spill                 | Decrease             |
| Remote spill                | Decrease             |
| Intermediate row count      | Decrease             |
| Redistribution              | Decrease             |
| Processing skew             | Decrease             |
| Concurrent workload latency | Stable or improve    |
| Infrastructure cost         | Stable or justified  |

Restore the exact previous session cache setting after benchmarking; RESET returns the configured default, which may differ from the previous value. Disabling result reuse does not make data caches cold. Compare fixed input snapshots, equivalent semantics, workload mix and compilation behavior; do not repeatedly run the known-explosive query on production just to obtain a baseline.

Run multiple trials rather than relying on a single execution.

After benchmarking:

```sql
RESET enable_result_cache_for_session;
```

Validate against independently reconciled source-grain order counts and sales/payment/refund totals. The original fan-out query can be wrong, so equality with its inflated totals is not a correctness requirement. Also test no-payment/no-refund orders, multiple transactions per order, reversals, NULLs and period/currency rules.

A query that executes ten times faster but produces incorrect financial results is not a successful optimization.

## 13. Complete troubleshooting decision tree

[data-warehouse-diagram:rs-spill-decision]

## 14. Important Redshift system views for interview preparation

| System view                 | Purpose                                       |
| --------------------------- | --------------------------------------------- |
| `SYS_QUERY_HISTORY`         | Query execution, queue time and status        |
| `SYS_QUERY_DETAIL`          | Execution steps, spill blocks and skewness    |
| `SYS_QUERY_EXPLAIN`         | Recorded execution plan                       |
| `SVL_QUERY_SUMMARY`         | Step-level execution statistics               |
| `SVL_QUERY_REPORT`          | Slice-level execution statistics              |
| `SVL_QUERY_METRICS_SUMMARY` | Historical query resource metrics             |
| `STL_ALERT_EVENT_LOG`       | Traditional execution performance alerts      |
| `STL_WLM_QUERY`             | Traditional WLM execution and queue metrics   |
| `STL_WLM_RULE_ACTION`       | Actions triggered by monitoring rules         |
| `SVV_TABLE_INFO`            | Table size, distribution, skew and statistics |
| `SVV_QUERY_STATE`           | Current execution step information            |

Prefer modern `SYS` monitoring views for broader compatibility. Legacy views have deployment and execution-location coverage limitations.

## 15. Interview-ready answer

If a Redshift query is spilling intermediate results to disk, I would first determine whether the problem is caused by insufficient working memory, data skew, inefficient SQL, poor table design, or workload contention.

I would use `SYS_QUERY_HISTORY` to distinguish queue time from execution time and then examine `SYS_QUERY_DETAIL`, particularly the local and remote spill block metrics. On provisioned clusters, I would also use `SVL_QUERY_SUMMARY` to identify disk-based operators and `SVL_QUERY_REPORT` to determine whether the issue is concentrated on particular slices.

Next, I would analyze the execution plan using `EXPLAIN` to identify large hash joins, expensive redistribution, high-cardinality aggregations and unnecessary sorting.

My optimization priorities would be:

1. Reduce intermediate data through filtering and column projection.
2. Pre-aggregate large fact tables before joining.
3. Eliminate many-to-many join explosions.
4. Optimize distribution and sort keys.
5. Refresh outdated statistics.
6. Materialize intermediate results when beneficial.
7. Tune WLM memory allocation, workload concurrency and isolation.
8. Increase compute capacity if the optimized workload still requires additional resources.

Finally, I would compare runtime, disk spilling, network redistribution, workload throughput, business correctness and cost before and after optimization. I would also configure Query Monitoring Rules to prevent unusually expensive queries from affecting production workloads.

**The fundamental principle is that disk spilling is a symptom of intermediate working data exceeding available execution memory. The best solution is often to reduce the amount of work Redshift performs, rather than simply providing more memory to an inefficient query.**
