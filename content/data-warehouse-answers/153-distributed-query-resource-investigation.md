# A distributed warehouse query is consuming excessive CPU, memory, and network resources. How would you investigate?

In a distributed data warehouse such as Amazon Redshift, Snowflake, or Google BigQuery, excessive resource consumption generally indicates inefficient data access, expensive transformations, unnecessary data movement, inefficient joins, data skew, memory pressure, or resource contention.

As a senior data engineer, I would not immediately increase compute capacity. I would first determine **why the query requires so many resources, which execution stage is responsible, and whether the amount of work being performed is justified by the business requirement.**

My investigation would follow this sequence:

[data-warehouse-diagram:warehouse-resource-workflow]

## 1. Understand what is consuming the resources

Different resource consumption patterns indicate different underlying problems.

| Resource       | Potential causes                                                                       |
| -------------- | -------------------------------------------------------------------------------------- |
| CPU            | Large aggregations, sorting, complex expressions, compression, hashing, expensive UDFs |
| Memory         | Large hash tables, joins, window functions, sorting, high-cardinality aggregations     |
| Network        | Distributed joins, repartitioning, broadcasting, shuffle operations                    |
| Disk I/O       | Large table scans, intermediate data spilling, temporary results                       |
| Execution time | Resource contention, skew, inefficient execution plans, insufficient compute           |

A query can return only 100 records while processing billions of intermediate records.

The first simple SUM/JOIN examples illustrate execution cost, not certified financial output. Financial examples require a complete agreed population and one currency/legal-entity scope, or those dimensions must be carried through every join and aggregation. Preserve the intended current or historical dimension grain and validate references.

For example:

```sql
SELECT
    c.country,
    SUM(o.amount) AS total_revenue
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
GROUP BY c.country;
```

Although the final result might contain only 100 countries, the warehouse may need to scan billions of orders, redistribute records across workers, build hash tables, and perform distributed aggregations.

Therefore, **final result size is not a reliable indicator of query complexity.**

[data-warehouse-diagram:warehouse-resource-output]

### Information I would collect initially

- Query ID, SQL statement and execution plan.
- Query execution time versus queue waiting time.
- Bytes and rows scanned.
- Rows entering and leaving each execution stage.
- CPU or compute consumption.
- Memory utilization and disk spill statistics.
- Network redistribution and shuffle volume.
- Maximum versus average worker execution time.
- Concurrent workloads and available compute capacity.
- Historical metrics from previous successful executions.

If the query is affecting production SLAs, I would consider cancelling or isolating it while preserving the diagnostic information.

## 2. How would you identify the most expensive execution stage?

Distributed warehouses break SQL queries into multiple execution stages, which can contain operators such as:

- Table scan and filtering.
- Data redistribution.
- Hash table construction.
- Hash or merge joins.
- Partial and final aggregation.
- Sorting and window functions.

These stages can execute sequentially, concurrently, or in a pipelined manner, depending on their dependencies.

### 2.1 Understand the distributed execution plan

[data-warehouse-diagram:warehouse-resource-execution]

Illustrative distributed execution plan showing an unexpectedly large join output.

### 2.2 Analyze stage-level execution statistics

Suppose a query has the following execution profile:

| Stage | Operation      | Output rows  | Compute time | Shuffle    |
| ----- | -------------- | ------------ | ------------ | ---------- |
| S1    | Scan orders    | 1 billion    | 30 s         | 100 GB     |
| S2    | Scan customers | 50 million   | 10 s         | 5 GB       |
| S3    | Redistribution | 1.05 billion | 40 s         | 120 GB     |
| S4    | Hash join      | 5 billion    | 240 s        | 600 GB     |
| S5    | Aggregation    | 100          | 60 s         | 10 GB      |
| S6    | Final sort     | 100          | 1 s          | Negligible |

[data-warehouse-diagram:warehouse-resource-stage-cost]

The hash join is clearly the first operation I would investigate. However, cumulative compute time should not be confused with wall-clock execution time because multiple stages may overlap.

I would evaluate three dimensions independently:

| Dimension            | Question                                                            |
| -------------------- | ------------------------------------------------------------------- |
| Resource consumption | Which stage consumes the most compute, memory or network resources? |
| Critical path        | Which stage contributes most to the overall query latency?          |
| Root cause           | Which earlier operation causes expensive downstream processing?     |

For example, an aggregation may consume substantial CPU because a preceding join produced unnecessary duplicate records. Optimizing the aggregation alone would not resolve the underlying issue.

[data-warehouse-diagram:warehouse-resource-measurements]

### 2.3 Platform-specific investigation

| Platform        | Diagnostic tools                                                                    |
| --------------- | ----------------------------------------------------------------------------------- |
| Amazon Redshift | EXPLAIN, SYS_QUERY_HISTORY, SYS_QUERY_DETAIL, SVL_QUERY_SUMMARY, SVL_QUERY_REPORT   |
| Snowflake       | Query Profile, QUERY_HISTORY, GET_QUERY_OPERATOR_STATS                              |
| BigQuery        | Execution Graph, Query Performance Insights, INFORMATION_SCHEMA.JOBS, JOBS_TIMELINE |
| Spark SQL       | Spark UI, SQL execution plan, stage metrics, executor metrics                       |

#### Amazon Redshift

```sql
EXPLAIN
SELECT
    c.country,
    SUM(o.amount)
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
GROUP BY c.country;
```

Look for redistribution indicators:

| Indicator        | Meaning                                           |
| ---------------- | ------------------------------------------------- |
| DS_DIST_NONE     | Join inputs are colocated                         |
| DS_DIST_ALL_NONE | Replicated inner table requires no redistribution |
| DS_BCAST_INNER   | Inner table is broadcast                          |
| DS_DIST_INNER    | Inner table is redistributed                      |
| DS_DIST_OUTER    | Outer table is redistributed                      |
| DS_DIST_BOTH     | Both tables are redistributed                     |

An expensive `DS_DIST_BOTH` between two large tables deserves particular attention.

For actual execution statistics:

```sql
SELECT
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    step_name,
    duration / 1000000.0 AS duration_seconds,
    input_rows,
    output_rows,
    input_bytes,
    output_bytes,
    data_skewness,
    time_skewness,
    spilled_block_local_disk,
    spilled_block_remote_disk
FROM sys_query_detail
WHERE query_id = 123456
  AND TRIM(metrics_level) = 'Step'
ORDER BY duration DESC;
```

Redshift exposes step-level data volumes, skew and spill information through this view. Note that its duration is recorded at the segment level, so it must not be summed across steps as if each value represented independent operator execution time.

#### Snowflake

Open Snowsight → Query History → Query Profile.

Investigate the most expensive operators, the number of records flowing between operators, partition scanning statistics and spilling.

You can also retrieve operator-level statistics programmatically:

```sql
SELECT *
FROM TABLE(
    GET_QUERY_OPERATOR_STATS('<query_id>')
);
```

The operator-stats function covers supported completed queries from the recent documented history window and requires suitable warehouse monitoring permissions; it is not a live running-query profiler. This is especially useful for automated inefficient-join and expensive-work detection. [Snowflake operator statistics](https://docs.snowflake.com/en/sql-reference/functions/get_query_operator_stats).

#### BigQuery

```sql
SELECT
    j.job_id,
    s.id AS stage_id,
    s.name AS stage_name,
    s.records_read,
    s.records_written,
    s.slot_ms,
    s.shuffle_output_bytes,
    s.shuffle_output_bytes_spilled
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS AS j,
    UNNEST(j.job_stages) AS s
WHERE j.job_id = 'your_job_id'
ORDER BY s.slot_ms DESC;
```

Important metrics include slot consumption, shuffle output, spill volume, input/output records and worker timing differences.

Match the jobs project, region and approved visibility. Stage details can be empty for queries reading tables with row-level access policies; missing stages do not prove no work occurred. Slot milliseconds represent cumulative slot resource consumption rather than pure CPU time. [BigQuery job-stage metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs).

## 3. Is excessive data being scanned?

The first principle of distributed query optimization is:

**The cheapest data to process is the data you never read.**

Scanning unnecessary records increases storage I/O, decompression, CPU usage, memory consumption and potentially downstream network traffic.

### 3.1 Investigate partition pruning

Assume an orders table contains five years of historical data.

[data-warehouse-diagram:warehouse-resource-pruning]

The uniform decimal example assumes one hundred TB spread over 1,825 days; seven days are approximately 383.56 GB. The December SQL below independently illustrates a full calendar-month filter, not that seven-day reporting range.

A potentially inefficient predicate:

```sql
SELECT
    customer_id,
    SUM(amount)
FROM orders
WHERE EXTRACT(YEAR FROM order_timestamp) = 2026
  AND EXTRACT(MONTH FROM order_timestamp) = 12
GROUP BY customer_id;
```

A generally more pruning-friendly predicate:

```sql
SELECT
    customer_id,
    SUM(amount)
FROM orders
WHERE order_timestamp >= TIMESTAMP '2026-12-01 00:00:00'
  AND order_timestamp <  TIMESTAMP '2027-01-01 00:00:00'
GROUP BY customer_id;
```

If the table is explicitly partitioned by `order_date`, filter that column directly:

```sql
WHERE order_date >= DATE '2026-12-01'
  AND order_date <  DATE '2027-01-01'
```

Functions and implicit casts on filter columns can interfere with pruning, although the exact behavior depends on the optimizer.

### 3.2 Investigate column pruning

Columnar warehouses benefit significantly from reading only the required columns.

**Inefficient:**

```sql
SELECT *
FROM orders
WHERE order_date = DATE '2026-12-01';
```

**Optimized:**

```sql
SELECT
    order_id,
    customer_id,
    amount
FROM orders
WHERE order_date = DATE '2026-12-01';
```

Suppose the table has 200 columns, including large text and JSON fields, while the business requirement needs only three columns.

Selecting unnecessary columns can increase:

- Storage bytes read.
- Decompression overhead.
- Intermediate row width.
- Memory required for joins.
- Network data transfer.

The reduction depends on the actual compressed sizes of the selected columns, not just the number of columns.

[data-warehouse-diagram:warehouse-resource-projection]

### 3.3 Investigate repeated table scans

Consider a dashboard query that calculates three different metrics.

**Inefficient:**

```sql
SELECT
    (SELECT CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END
     FROM orders WHERE status = 'COMPLETED') AS revenue,
    (SELECT COUNT(*) FROM orders WHERE status = 'COMPLETED') AS completed_orders,
    (SELECT COUNT(*) FROM orders WHERE status = 'CANCELLED') AS cancelled_orders,
    (SELECT COUNT(*) - COUNT(amount)
     FROM orders WHERE status = 'COMPLETED') AS missing_completed_amount_rows;
```

Depending on the optimizer, this could require multiple table scans.

**Optimized:**

```sql
SELECT
    CASE WHEN COUNT(CASE WHEN status = 'COMPLETED' THEN 1 END)
                   = COUNT(CASE WHEN status = 'COMPLETED' THEN amount END)
         THEN SUM(CASE WHEN status = 'COMPLETED' THEN amount END)
    END AS revenue,
    COUNT(CASE WHEN status = 'COMPLETED' THEN 1 END) AS completed_orders,
    COUNT(CASE WHEN status = 'CANCELLED' THEN 1 END) AS cancelled_orders,
    COUNT(CASE WHEN status = 'COMPLETED' THEN 1 END)
        - COUNT(CASE WHEN status = 'COMPLETED' THEN amount END)
        AS missing_completed_amount_rows
FROM orders;
```

The repaired pair has the same NULL and empty-input behavior: completed/cancelled counts are zero on empty input, revenue is NULL when no completed amount exists, and any missing completed amount produces NULL revenue plus a completeness count. These rules are explicit rather than an accidental change caused by CASE ... ELSE 0. Both examples assume the status domain has already been validated. All metrics can now be calculated during a single logical scan.

[data-warehouse-diagram:warehouse-resource-conditional-scan]

### 3.4 Investigate physical data organization

| Platform  | What to investigate                                                              |
| --------- | -------------------------------------------------------------------------------- |
| Redshift  | Sort keys, zone-map pruning, unsorted rows, compression and stale statistics     |
| Snowflake | Micro-partitions scanned versus total, clustering quality and filter selectivity |
| BigQuery  | Partition pruning, clustering block pruning and bytes processed                  |

For Redshift, I would also check whether substantial updates or deletes have degraded table organization and whether statistics maintenance or vacuum operations are necessary.

For Snowflake, I would consider clustering large tables with recurring selective access patterns, while accounting for clustering maintenance costs.

For BigQuery, I would use suitable partitioning and clustering, dry-run estimates and maximum bytes billed where applicable.

## 4. Is a join generating unexpectedly large intermediate results?

Join explosion is one of the most common reasons distributed analytical queries consume excessive resources.

### 4.1 Understand join cardinality

For an inner equijoin, the number of matching output records for a particular key is:

**Inner equijoin output for key k = left row count for k × right row count for k; sum over matching keys.**

The total join output is the sum of these products across matching keys.

For example:

| Customer ID | Orders records | Customer records | Join output |
| ----------- | -------------- | ---------------- | ----------- |
| 101         | 1,000          | 1                | 1,000       |
| 102         | 2,000          | 5                | 10,000      |
| 103         | 5,000          | 20               | 100,000     |
| 104         | 10,000         | 100              | 1,000,000   |

A relatively small number of duplicate join keys can create millions of intermediate records.

[data-warehouse-diagram:warehouse-resource-join-explosion]

For one matching key, one hundred thousand fact rows multiplied by fifty dimension rows produces five million rows: fiftyfold fact-side amplification. At an illustrative two hundred uncompressed bytes/output row this is one decimal GB. Actual compression, projection and execution strategy change physical network/storage work.

### 4.2 Common causes of exploding joins

| Cause                       | Example                                         |
| --------------------------- | ----------------------------------------------- |
| Missing join condition      | Accidental Cartesian product                    |
| Incomplete composite key    | Joining by customer ID without tenant ID        |
| Duplicate dimension records | Multiple records for one customer               |
| SCD Type 2 dimensions       | Joining every historical customer version       |
| Many-to-many relationships  | Joining two transaction-level fact tables       |
| Range joins                 | A record matches multiple overlapping intervals |
| Array expansion             | Multiple independent UNNEST operations          |

Snowflake's Query Insights and BigQuery's execution statistics can help identify unusually high join cardinality.

### 4.3 Check join key uniqueness

Suppose `dim_customer` should contain exactly one record per customer.

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM dim_customer
GROUP BY customer_id
HAVING COUNT(*) > 1
ORDER BY record_count DESC;
```

If a large number of customers have duplicate records, I would investigate whether these are legitimate historical versions, source duplicates or an incorrect dimension grain.

### 4.4 Estimate join output before executing the full join

```sql
WITH left_counts AS (
    SELECT
        customer_id,
        COUNT(*) AS cnt
    FROM orders
    WHERE customer_id IS NOT NULL
    GROUP BY customer_id
),
right_counts AS (
    SELECT
        customer_id,
        COUNT(*) AS cnt
    FROM dim_customer
    WHERE customer_id IS NOT NULL
    GROUP BY customer_id
)
SELECT
    l.customer_id,
    l.cnt AS left_count,
    r.cnt AS right_count,
    CAST(l.cnt AS DECIMAL(38, 0))
        * r.cnt AS expected_join_rows
FROM left_counts l
JOIN right_counts r
    ON l.customer_id = r.customer_id
ORDER BY expected_join_rows DESC
LIMIT 100;
```

The count-product example uses Redshift/Snowflake-style DECIMAL(38,0); adapt the type for the chosen engine, for example suitable BIGNUMERIC in BigQuery. Validate complete composite keys and the intended comparison window. This identifies large amplification keys without materializing every matching record.

For very large tables, I would initially restrict the investigation to representative partitions or use existing frequency statistics to avoid creating another expensive production query.

[data-warehouse-diagram:warehouse-resource-cardinality]

### 4.5 Fix incorrect SCD Type 2 joins

Assume the customer dimension stores historical versions.

| Customer ID | Country | Valid from | Valid to   |
| ----------- | ------- | ---------- | ---------- |
| 101         | India   | 2024-01-01 | 2025-01-01 |
| 101         | USA     | 2025-01-01 | 2026-01-01 |
| 101         | UK      | 2026-01-01 | 9999-12-31 |

The following join matches all three versions:

```sql
SELECT
    o.order_id,
    o.amount,
    c.country
FROM orders o
JOIN dim_customer c
    ON o.customer_id = c.customer_id;
```

This creates three records for every matching order and may triple reported revenue.

The correct historical join is:

```sql
SELECT
    o.order_id,
    o.amount,
    c.country
FROM orders o
JOIN dim_customer c
    ON o.customer_id = c.customer_id
   AND o.order_timestamp >= c.valid_from
   AND o.order_timestamp <  c.valid_to;
```

This assumes the dimension has non-overlapping validity intervals.

[data-warehouse-diagram:warehouse-resource-scd]

An even better dimensional model, when appropriate, stores the resolved customer surrogate key in the fact table during ingestion.

```sql
SELECT
    o.order_id,
    o.amount,
    c.country
FROM fact_orders o
JOIN dim_customer c
    ON o.customer_sk = c.customer_sk;
```

This replaces an expensive temporal join with a simpler equality join.

[data-warehouse-diagram:warehouse-resource-sk-join]

## 5. Is the join strategy causing excessive network usage?

Even when join cardinality is correct, moving large amounts of data between workers can make a join expensive.

### 5.1 Understand distributed join strategies

[data-warehouse-diagram:warehouse-resource-network-strategies]

**A. Broadcast join**

Replicate a small input to workers processing partitions of the larger input.

**B. Shuffle join**

Redistribute records from the join inputs according to the join key.

**C. Colocated join**

Matching keys are already distributed together, avoiding join-input redistribution.

### 5.2 Quantify network overhead

Suppose the warehouse has 100 workers and is joining a 10 TB fact table with a 100 MB dimension table.

| Strategy                   | Illustrative network volume       |
| -------------------------- | --------------------------------- |
| Broadcast 100 MB dimension | Approximately 10 GB               |
| Shuffle both inputs        | Potentially close to 10 TB        |
| Colocated join             | Minimal join-input redistribution |

These are simplified estimates. Actual network usage depends on filtering, compression, existing distribution and engine implementation.

Broadcasting the smaller dimension could be significantly more efficient. However, broadcasting a large dimension can create memory pressure on every worker.

For example, broadcasting a 20 GB dimension to 100 workers could require approximately 2 TB of aggregate data replication, before accounting for hash table overhead.

[data-warehouse-diagram:warehouse-resource-network-volume]

### 5.3 How would I optimize network movement?

I would reduce data before the join by applying selective filters, projecting only necessary columns and performing safe pre-aggregation.

I would also investigate whether the optimizer selected an unsuitable strategy because its row-count or cardinality estimates were inaccurate.

Platform-specific approaches:

| Platform  | Optimization                                                                                               |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| Redshift  | Compatible distribution keys, small replicated dimensions, AUTO distribution and current statistics        |
| Snowflake | Reduce join inputs, improve pruning and simplify the model; physical distribution is managed by the engine |
| BigQuery  | Filter and aggregate before joining, reduce row width and use suitable nested structures                   |
| Spark     | Broadcast hints where appropriate, repartitioning and Adaptive Query Execution                             |

An important distinction is that Snowflake clustering and BigQuery clustering are not equivalent to Redshift distribution keys. Clustering can improve data access but does not guarantee colocated distributed joins.

## 6. Is data skew responsible?

Data skew occurs when work is distributed unevenly across workers.

A distributed stage can only finish after its slowest required task finishes. Therefore, a single overloaded worker can delay the entire stage even when other workers are idle.

### 6.1 Example of skew

Suppose 100 million records are distributed across eight workers.

[data-warehouse-diagram:warehouse-resource-skew]

The busiest worker handles 5.2 times the average workload.

Compared with perfectly balanced distribution, the busiest worker has substantially more records to process.

Consequences include high memory usage, disk spilling, slow hash joins, uneven CPU utilization and poor overall compute efficiency.

### 6.2 Different types of skew

| Skew type        | Explanation                                                   |
| ---------------- | ------------------------------------------------------------- |
| Storage skew     | Physical data is unevenly distributed across nodes or slices  |
| Join skew        | A few join keys contain disproportionately many records       |
| Aggregation skew | A few grouping keys receive most input records                |
| Processing skew  | Similar record counts require different computational effort  |
| Input skew       | Some partitions or files are significantly larger than others |

A table may have balanced physical storage but still experience runtime join skew after being repartitioned on a different key.

### 6.3 Detect skew from execution metrics

I would compare maximum, average and median worker metrics.

For example:

| Metric            | Average worker | Maximum worker |
| ----------------- | -------------- | -------------- |
| Records processed | 12.5 million   | 65 million     |
| Execution time    | 40 seconds     | 210 seconds    |
| Memory usage      | 2 GB           | 16 GB          |
| Disk spill        | 500 MB         | 40 GB          |

A useful diagnostic ratio is:

**Diagnostic skew ratio = maximum worker load / average worker load.**

A ratio greater than 3 or 5 could justify investigation, but these are illustrative alert thresholds rather than universal standards.

BigQuery exposes maximum and average worker timing metrics, while Redshift provides data and time skew statistics.

### 6.4 Identify hot keys

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count,
    ROUND(
        100.0 * COUNT(*) /
        SUM(COUNT(*)) OVER (),
        2
    ) AS percentage_of_records
FROM orders
GROUP BY customer_id
ORDER BY record_count DESC
LIMIT 20;
```

Possible output:

| Customer ID | Records    | Percentage |
| ----------- | ---------- | ---------- |
| -1          | 40,000,000 | 40%        |
| NULL        | 15,000,000 | 15%        |
| 1001        | 5,000,000  | 5%         |
| 1002        | 500,000    | 0.5%       |

Here, the default customer identifier `-1` is a hot key.

If the engine hash-partitions records by customer ID, those 40 million records may be assigned to the same logical hash partition.

NULL values can also concentrate work in grouping, redistribution or NULL-safe joins. Ordinary equality inner joins do not match NULL keys.

### 6.5 Solution 1: Choose a better distribution key

In Redshift, I would avoid distribution keys with:

- Very low cardinality.
- Highly concentrated values.
- Excessive NULL records.
- Significant distribution skew within commonly queried date ranges.

For example:

[data-warehouse-diagram:warehouse-resource-distribution]

This may be unsuitable because some countries can contain a disproportionately large share of the data.

A better candidate might be:

`DISTKEY(customer_id)`

However, high cardinality alone does not guarantee balance. The key must also have a reasonably uniform frequency distribution and align with important join workloads.

If no suitable distribution key exists, EVEN or AUTO distribution may be preferable.

### 6.6 Solution 2: Apply key salting

Salting distributes a hot key across multiple logical partitions.

Suppose customer ID `-1` has 40 million records.

[data-warehouse-diagram:warehouse-resource-salting]

Ideally, the hot key is split into eight roughly equal groups.

A stable hash of `order_id` can be used to assign each fact record to a salt bucket.

For a join, the smaller matching input must be replicated across those salt values.

Example using BigQuery SQL:

```sql
WITH salted_orders AS (
    SELECT
        order_id,
        customer_id,
        amount,
        CASE
            WHEN customer_id = -1 THEN
                MOD(
                    MOD(
                        FARM_FINGERPRINT(
                            CAST(order_id AS STRING)
                        ),
                        8
                    ) + 8,
                    8
                )
            ELSE 0
        END AS salt
    FROM orders
),
salted_customers AS (
    SELECT
        c.*,
        salt
    FROM dim_customer c
    CROSS JOIN UNNEST(
        IF(
            customer_id = -1,
            GENERATE_ARRAY(0, 7),
            [0]
        )
    ) AS salt
)
SELECT
    o.order_id,
    o.amount,
    c.country
FROM salted_orders o
JOIN salted_customers c
    ON o.customer_id = c.customer_id
   AND o.salt = c.salt;
```

Only the identified hot dimension key is replicated. Require a stable non-NULL order identifier for the salt and a dimension at the intended join grain. Salting distributes work; it does not correct duplicate dimension keys or an incorrect temporal join. Ordinary equality joins still exclude NULL customer keys unless the business contract supplies a deliberate alternative.

**Trade-offs:** Salting increases query complexity and replication overhead. It can also interfere with existing data organization. Managed warehouses may already apply internal skew mitigation, so I would use manual salting only when runtime evidence demonstrates a persistent problem.

### 6.7 Solution 3: Process hot keys separately

For a small number of exceptional keys, I could use separate processing paths:

```text
-- Process normal keys
SELECT ...
FROM orders
WHERE customer_id <> -1

UNION ALL

-- Process the hot key using specialized logic
SELECT ...
FROM orders
WHERE customer_id = -1;
```

This is useful when the hot key has a different business meaning, such as anonymous customers or an unknown dimension member.

The hot-key UNION example is schematic text with omitted SELECT lists, not executable SQL. NULL records need a separate branch when the intended population includes them.

[data-warehouse-diagram:warehouse-resource-hot-paths]

### 6.8 Solution 4: Use two-phase aggregation

Instead of sending every raw record for a hot grouping key to one final aggregation task:

Partial aggregation reduces the amount of data transferred to the final aggregation stage.

Most distributed optimizers already perform partial aggregation for suitable functions.

If skew remains, I would consider explicitly introducing salted groups followed by a second aggregation.

This works well for decomposable operations such as `SUM`, `COUNT`, `MIN` and `MAX`. For `AVG`, partial sums and counts must be combined. Exact distinct counts and percentiles require more careful treatment.

[data-warehouse-diagram:warehouse-resource-partial-aggregation]

## 7. Is the query spilling to disk?

### 7.1 What is disk spilling?

Distributed query operators use memory to store intermediate state.

Examples include hash tables for joins, sorting buffers, aggregation maps and window-function partitions.

If the available memory is insufficient, the execution engine may write intermediate data to temporary storage and read it back later.

[data-warehouse-diagram:warehouse-resource-spill]

Conceptual spill progression. Actual spill volume may exceed the memory deficit because of repeated passes and engine-specific algorithms.

Disk spilling can significantly increase query latency because operations that could have been performed in memory now require additional storage reads and writes.

Remote spilling can be even more expensive because it adds network and remote-storage I/O.

### 7.2 What causes spilling?

Common causes include:

- Large hash join build inputs.
- High-cardinality aggregations.
- Sorting billions of records.
- Large window-function partitions.
- Excessively wide intermediate records.
- Data skew.
- Too many concurrent queries sharing resources.
- Insufficient memory or shuffle capacity.

### 7.3 Detect spilling

| Platform  | Metrics                                                                                            |
| --------- | -------------------------------------------------------------------------------------------------- |
| Redshift  | `spilled_block_local_disk`, `spilled_block_remote_disk`, `is_diskbased` in applicable legacy views |
| Snowflake | `BYTES_SPILLED_TO_LOCAL_STORAGE`, `BYTES_SPILLED_TO_REMOTE_STORAGE`                                |
| BigQuery  | `shuffle_output_bytes_spilled`, shuffle capacity utilization                                       |
| Spark     | Memory bytes spilled, disk bytes spilled                                                           |

Redshift and Snowflake distinguish local and remote spilling, while BigQuery exposes spill information associated with its distributed shuffle system.

#### Snowflake example

```sql
SELECT
    query_id,
    warehouse_name,
    total_elapsed_time / 1000 AS duration_seconds,
    bytes_scanned,
    bytes_spilled_to_local_storage,
    bytes_spilled_to_remote_storage
FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD(
    'hour', -24, CURRENT_TIMESTAMP()
)
ORDER BY bytes_spilled_to_remote_storage DESC
LIMIT 20;
```

For an active incident, I would use the more immediate Query History interface or appropriate Information Schema functions, since Account Usage views can have reporting latency.

### 7.4 How would I resolve disk spilling?

| Root cause                   | Resolution                                                  |
| ---------------------------- | ----------------------------------------------------------- |
| Large join build side        | Reduce rows and columns or change the join strategy         |
| Join explosion               | Correct cardinality and join conditions                     |
| Data skew                    | Mitigate hot keys                                           |
| Large sorting operation      | Remove unnecessary sorting or use top-N processing          |
| High-cardinality aggregation | Pre-aggregate or use approximate functions where acceptable |
| Concurrent memory pressure   | Isolate workloads or reduce concurrency                     |
| Legitimately large operator  | Increase appropriate compute or memory capacity             |

If the business requirement only needs one hundred rows, a top-100 query may permit a smaller execution strategy than returning a global ordering of every record. That changes the output requirement and is not an equivalent replacement when the full result is needed. Define tie-breaking when selection at the boundary must be deterministic.

```sql
SELECT
    customer_id,
    total_revenue
FROM customer_revenue
ORDER BY total_revenue DESC
LIMIT 100;
```

Not every instance of spilling is a production problem. Small amounts may be acceptable. I would prioritize large, repeated spills that threaten SLAs, reliability or cost efficiency.

[data-warehouse-diagram:warehouse-resource-spill-remedies]

## 8. Would additional compute capacity solve the problem?

Additional compute may improve performance, but only if resource availability is the actual bottleneck.

I would distinguish between an inefficient execution plan and a legitimate workload that exceeds available capacity.

[data-warehouse-diagram:warehouse-resource-capacity]

### 8.1 When additional compute helps

| Situation                                          | Will more compute help?             |
| -------------------------------------------------- | ----------------------------------- |
| All workers are CPU-saturated and work is balanced | Usually                             |
| Large legitimate parallel scans                    | Usually                             |
| Insufficient memory causing widespread spilling    | Often                               |
| Query waiting for available execution resources    | Yes, or isolate competing workloads |
| Insufficient distributed shuffle capacity          | Potentially                         |
| Accidental Cartesian join                          | Not the correct solution            |
| Severe single-key skew                             | Often limited improvement           |
| Unnecessary historical scans                       | May accelerate wasteful processing  |
| Serial execution bottleneck                        | Usually limited                     |

### 8.2 Scale-up versus scale-out

| Scaling method      | Meaning                                                                                  | Appropriate use                    |
| ------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------- |
| Scale-up            | Increase resources available to the workload, potentially including per-worker resources | Memory-intensive operations        |
| Scale-out           | Increase parallel workers or execution capacity                                          | Large, divisible workloads         |
| Concurrency scaling | Add capacity for simultaneous queries                                                    | Query queueing and competing users |
| Workload isolation  | Separate compute pools                                                                   | Protect business-critical queries  |

### 8.3 Platform-specific capacity decisions

**Amazon Redshift:** Consider node sizing, node count, workload management, concurrency scaling and Serverless RPU capacity. First distinguish execution-resource shortages from query queueing.

**Snowflake:** Increase warehouse size for resource-intensive individual queries. Use multi-cluster warehouses primarily for concurrency rather than expecting multiple clusters to combine their resources for one query.

**BigQuery:** Investigate slot contention, runnable tasks, reservation utilization and shuffle limitations. Increase reservation capacity or autoscaling limits when insufficient available slots are the bottleneck.

### 8.4 Measure scaling efficiency and cost

Assume a query takes 600 seconds on 32 hypothetical compute units.

[data-warehouse-diagram:warehouse-resource-scale-model]

The model doubles capacity from thirty-two to sixty-four units and assumes ninety percent parallelizable work. Runtime is 600 × (0.10 + 0.90 / 2) = 330 seconds, speedup about 1.82× and consumption 64 × 330 / 3,600 = 5.87 unit-hours. At a uniform unit-hour price this is 1.10× the baseline resource cost. The separate measured-candidate table below uses different hypothetical runtimes.

The principle behind this example is Amdahl's Law:

**Amdahl speedup = 1 / ((1 − parallelizable fraction P) + P / capacity multiplier N).**

Where:

- `P` is the parallelizable fraction of the workload.
- `N` is the compute capacity multiplier.

Increasing compute capacity provides diminishing returns when parts of the execution remain serial or poorly parallelizable.

### 8.5 Perform a controlled benchmark

I would execute the same query against the same data snapshot using different capacity configurations.

| Compute units | Runtime | Compute unit-hours |
| ------------- | ------- | ------------------ |
| 32            | 600 s   | 5.33               |
| 64            | 340 s   | 6.04               |
| 128           | 230 s   | 8.18               |
| 256           | 200 s   | 14.22              |

[data-warehouse-diagram:warehouse-resource-benchmark]

In this hypothetical benchmark, increasing from 128 to 256 compute units improves runtime by only 30 seconds while significantly increasing resource consumption.

I would choose the least expensive configuration that consistently meets the required SLA, considering the platform's actual billing model.

## 9. How would you redesign the query?

Once the bottleneck is identified, I would reduce unnecessary computation before making infrastructure changes.

### 9.1 Filter data before joining

Consider:

```sql
SELECT
    c.country,
    SUM(o.amount)
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
WHERE o.order_date >= DATE '2026-12-01'
  AND o.order_date < DATE '2027-01-01'
GROUP BY c.country;
```

Modern optimizers generally push eligible filters into scans.

However, if a complex view, function or transformation prevents effective predicate pushdown, I would simplify the query:

```sql
WITH filtered_orders AS (
    SELECT
        customer_id,
        amount
    FROM orders
    WHERE order_date >= DATE '2026-12-01'
      AND order_date <  DATE '2027-01-01'
)
SELECT
    c.country,
    SUM(o.amount)
FROM filtered_orders o
JOIN customers c
    ON o.customer_id = c.customer_id
GROUP BY c.country;
```

The repaired before/after pair now uses the identical half-open December 2026 interval. The original first query had no upper bound, so the CTE example could otherwise silently remove later rows. The CTE makes the intended reduction explicit but does not guarantee materialization or a different execution plan. Verify actual runtime behavior and the same logical reporting requirement.

[data-warehouse-diagram:warehouse-resource-filter]

### 9.2 Aggregate before joining

Suppose the orders table contains one billion records and 10 million distinct customers.

The original query:

```sql
SELECT c.country,
       CASE WHEN COUNT(*) = COUNT(o.amount) THEN SUM(o.amount) END AS revenue,
       COUNT(*) AS order_rows,
       COUNT(*) - COUNT(o.amount) AS missing_amount_rows,
       SUM(CASE WHEN c.customer_id IS NULL THEN 1 ELSE 0 END) AS missing_customer_rows
FROM orders o
LEFT JOIN customers c ON o.customer_id = c.customer_id
GROUP BY c.country;
```

An optimized version:

```sql
WITH customer_sales AS (
    SELECT customer_id,
           SUM(amount) AS total_amount,
           COUNT(*) AS order_rows,
           COUNT(amount) AS known_amount_rows
    FROM orders
    GROUP BY customer_id
)
SELECT c.country,
       CASE WHEN SUM(s.order_rows) = SUM(s.known_amount_rows)
            THEN SUM(s.total_amount) END AS revenue,
       SUM(s.order_rows) AS order_rows,
       SUM(s.order_rows) - SUM(s.known_amount_rows) AS missing_amount_rows,
       SUM(CASE WHEN c.customer_id IS NULL THEN s.order_rows ELSE 0 END) AS missing_customer_rows
FROM customer_sales s
LEFT JOIN customers c ON s.customer_id = c.customer_id
GROUP BY c.country;
```

[data-warehouse-diagram:warehouse-resource-preaggregate]

The repaired pre-aggregation pair preserves missing customer matches, order counts and monetary completeness. Require at most one customer row at the intended current-state join grain. Both use a LEFT JOIN and retain a NULL country group for missing attributes rather than losing facts; missing customer rows are counted. A missing amount produces an unknown certified total, including when recombining pre-aggregates.

This can significantly reduce join processing, memory consumption and network redistribution.

However, it is correct only when the aggregation preserves the required business grain and join semantics. If customer country changes historically, for example, aggregating by customer ID alone before an SCD Type 2 join could produce incorrect results.

### 9.3 Replace unnecessary joins with EXISTS

Suppose the business requirement is to find customers who have placed at least one order.

**Inefficient:**

```sql
SELECT DISTINCT
    c.customer_id,
    c.customer_name
FROM customers c
JOIN orders o
    ON c.customer_id = o.customer_id;
```

The join may generate many rows per customer, followed by an expensive deduplication.

**Better:**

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

Assuming the customer table is unique at customer grain, a semi-join can avoid materializing all matching order records.

[data-warehouse-diagram:warehouse-resource-exists]

### 9.4 Avoid joining two fact tables at incompatible grains

Suppose the warehouse contains:

- `fact_orders`: one row per order.
- `fact_payments`: one row per payment transaction.

The following query can create many-to-many amplification:

```sql
SELECT
    o.customer_id,
    SUM(o.amount) AS order_amount,
    SUM(p.amount) AS payment_amount
FROM fact_orders o
JOIN fact_payments p
    ON o.customer_id = p.customer_id
GROUP BY o.customer_id;
```

If one customer has 100 orders and 50 payments, the join generates 5,000 rows.

Instead, aggregate both facts to a common grain.

```sql
WITH orders_agg AS (
    SELECT customer_id,
           CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS order_amount,
           COUNT(*) AS order_rows,
           COUNT(*) - COUNT(amount) AS missing_order_amount_rows
    FROM fact_orders GROUP BY customer_id
),
payments_agg AS (
    SELECT customer_id,
           CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS payment_amount,
           COUNT(*) AS payment_rows,
           COUNT(*) - COUNT(amount) AS missing_payment_amount_rows
    FROM fact_payments GROUP BY customer_id
)
SELECT o.customer_id, o.order_amount, p.payment_amount,
       o.order_rows, p.payment_rows,
       o.missing_order_amount_rows, p.missing_payment_amount_rows
FROM orders_agg o
LEFT JOIN payments_agg p ON o.customer_id = p.customer_id;
```

The repaired result keeps the intended orders-customer cohort and exposes missing amounts and absent payment populations, without assuming NULL payment totals equal zero. Interpret no-payment as zero only after confirming upstream completeness and business rules. The left join intentionally excludes payment-only customers; use a full outer join or customer dimension when those belong to the required population. This avoids multiplication of financial measures while preserving the declared grain.

[data-warehouse-diagram:warehouse-resource-fact-grain]

### 9.5 Optimize expensive DISTINCT operations

An unnecessary `DISTINCT` over billions of records can require extensive distributed aggregation and shuffle.

```sql
SELECT DISTINCT *
FROM transaction_events;
```

Instead, define the business deduplication key and deterministic ordering.

```sql
WITH ranked_events AS (
    SELECT
        event_id,
        customer_id,
        amount,
        ROW_NUMBER() OVER (
            PARTITION BY event_id
            ORDER BY
                source_sequence DESC,
                ingestion_id DESC
        ) AS rn
    FROM transaction_events
)
SELECT
    event_id,
    customer_id,
    amount
FROM ranked_events
WHERE rn = 1;
```

The ranking example implements a declared latest-version-per-event contract, not an automatically equivalent replacement for DISTINCT over every column. Validate non-NULL keys/source versions and stable tie-breakers, and reject conflicting equal-version payloads before ranking. Keep all required changes for event history or SCD processing rather than collapsing them without a matching business contract. Window functions also cost resources, so incremental deduplication during ingestion can avoid repeated full-history work.

[data-warehouse-diagram:warehouse-resource-dedup]

### 9.6 Use approximate aggregations when acceptable

For analytical dashboards, an exact distinct count over billions of records can be expensive.

```sql
SELECT COUNT(DISTINCT customer_id)
FROM clickstream_events;
```

In BigQuery and Snowflake, an alternative is:

```sql
SELECT APPROX_COUNT_DISTINCT(customer_id)
FROM clickstream_events;
```

Approximate algorithms such as HyperLogLog-style sketches can reduce memory and network requirements.

I would use approximate calculations for product analytics, traffic metrics and exploratory dashboards where an accepted error margin exists.

I would not replace exact financial reconciliation, regulatory reporting or billing metrics with approximate values without explicit business approval.

[data-warehouse-diagram:warehouse-resource-approximation]

### 9.7 Avoid repeated expensive transformations

Repeated JSON parsing, regular-expression extraction, type conversions and custom UDFs can consume significant CPU.

For example:

```sql
SELECT
    JSON_VALUE(payload, '$.customer_id'),
    JSON_VALUE(payload, '$.country'),
    JSON_VALUE(payload, '$.amount')
FROM raw_events;
```

Instead, parse the fields once during ingestion or a curated transformation and store them as typed columns.

```sql
SELECT
    customer_id,
    country,
    amount
FROM curated_events;
```

This shifts recurring computation from every analytical query into a reusable transformation pipeline.

[data-warehouse-diagram:warehouse-resource-curated]

## 10. How would you redesign the underlying data model?

If inefficient access patterns occur repeatedly across many queries, the problem may be architectural rather than SQL-specific.

### 10.1 Adopt a dimensional model

Suppose reports repeatedly join operational tables such as customers, addresses, countries, orders, order items, products, categories and payments.

An analytical star schema simplifies these relationships.

Star schema with a clearly defined fact grain and dimension surrogate keys.

[data-warehouse-diagram:warehouse-resource-star]

Benefits include fewer runtime joins, predictable cardinality, simplified analytical SQL, consistent business metrics and improved opportunities for physical optimization.

The trade-off is additional ingestion complexity and dimension maintenance.

### 10.2 Introduce aggregate tables

If a dashboard repeatedly calculates daily revenue from a table containing billions of transactions, I would create a daily aggregate table.

```sql
CREATE TABLE agg_daily_country_sales AS
SELECT
    order_date,
    country,
    CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_revenue,
    COUNT(*) AS total_orders,
    COUNT(amount) AS known_amount_count
FROM curated_orders
GROUP BY
    order_date,
    country;
```

The dashboard now queries:

```sql
SELECT country,
       CASE WHEN SUM(total_orders) = SUM(known_amount_count)
            THEN SUM(total_revenue) END AS total_revenue,
       SUM(total_orders) AS total_orders,
       SUM(total_orders) - SUM(known_amount_count) AS missing_amount_rows
FROM agg_daily_country_sales
WHERE order_date >= DATE '2026-12-01'
  AND order_date < DATE '2027-01-01'
GROUP BY country;
```

Suppose there are 100 million transaction records per day across 100 countries.

[data-warehouse-diagram:warehouse-resource-aggregate]

The source example assumes one hundred million daily facts and one hundred daily-country aggregates within one currency/entity scope: a millionfold row-count difference, not a guaranteed runtime/cost improvement. The repaired summary stores known-amount counts, and its consumer recombines those counts before certifying a rollup. Its December interval is explicit and bounded.

The aggregate table should be maintained incrementally, with support for CDC changes, late-arriving transactions, historical corrections and reconciliation against base data.

### 10.3 Use materialized views

Materialized views can precompute frequently used joins or aggregations, subject to the platform's supported SQL and refresh rules.

They are particularly useful for repeated dashboard queries and commonly accessed analytical metrics.

| Advantage                           | Trade-off                      |
| ----------------------------------- | ------------------------------ |
| Faster repeated queries             | Additional storage             |
| Lower query-time computation        | Refresh compute cost           |
| Potential automatic query rewriting | Platform-specific restrictions |
| Reduced dashboard latency           | Freshness considerations       |

I would evaluate total query savings against the cost of refreshing the materialized view.

[data-warehouse-diagram:warehouse-resource-refresh]

### 10.4 Optimize physical table design

| Design objective             | Redshift                                   | Snowflake                                         | BigQuery                                                    |
| ---------------------------- | ------------------------------------------ | ------------------------------------------------- | ----------------------------------------------------------- |
| Reduce scan volume           | Sort keys and compression                  | Micro-partition pruning and clustering            | Partitioning and clustering                                 |
| Reduce join redistribution   | Distribution keys or replicated dimensions | Reduce join inputs and simplify joins             | Reduce join inputs and use nested structures where suitable |
| Accelerate recurring metrics | Materialized views                         | Materialized views or maintained aggregate tables | Materialized views                                          |
| Isolate expensive workloads  | WLM and dedicated capacity                 | Separate virtual warehouses                       | Slot reservations                                           |

Physical design should be based on recurring query patterns rather than a single anomalous query.

### 10.5 Introduce workload-specific serving layers

[data-warehouse-diagram:warehouse-resource-serving]

This prevents business-critical dashboards from repeatedly performing expensive transformations directly on raw historical data.

## 11. End-to-end production troubleshooting example

Consider an enterprise financial warehouse where a daily revenue dashboard suddenly starts taking 40 minutes instead of two minutes.

### Step 1: Capture execution metrics

| Metric                      | Previous execution | Current execution |
| --------------------------- | ------------------ | ----------------- |
| Runtime                     | 2 minutes          | 40 minutes        |
| Bytes scanned               | 500 GB             | 8 TB              |
| Join output                 | 50 million rows    | 4 billion rows    |
| Shuffle volume              | 30 GB              | 700 GB            |
| Disk spill                  | 0 GB               | 250 GB            |
| Maximum/average worker time | 1.4×               | 8.2×              |

These illustrative metrics indicate several possible problems rather than a simple compute shortage.

### Step 2: Identify the root causes

Investigation reveals that a query change removed an effective date-partition filter. The customer dimension was also converted to SCD Type 2 without updating downstream join conditions. Finally, a default customer identifier contains a substantial percentage of transactions.

The resulting failure chain is:

[data-warehouse-diagram:warehouse-resource-chain]

### Step 3: Implement the corrections

Restore the date predicate, correct the historical dimension join, reduce unnecessary columns, handle hot keys and introduce a pre-aggregated serving table.

Temporarily isolate the dashboard workload if necessary to protect production SLAs.

### Step 4: Compare the results

[data-warehouse-diagram:warehouse-resource-results]

The hypothetical correction reduces forty-minute runtime to two minutes, twentyfold, and eight decimal TB scanned to five hundred GB, a 93.75 percent reduction. Shuffle changes from seven hundred to twenty-five GB and spill from 250 GB to zero. These are illustrative validation results, not production measurements.

This example demonstrates why optimizing the underlying execution plan can deliver much larger improvements than simply increasing compute capacity.

## 12. How would you prevent the problem from recurring?

In production, I would implement automated query monitoring, performance regression testing and workload governance.

### 12.1 Monitor query-level KPIs

| Metric              | Example alert condition                          |
| ------------------- | ------------------------------------------------ |
| Query duration      | More than 2× historical baseline                 |
| Bytes scanned       | More than 2× expected volume                     |
| Compute consumption | More than 2× normal consumption                  |
| Join amplification  | Unexpected output exceeding expected cardinality |
| Shuffle volume      | Significant increase over baseline               |
| Remote disk spill   | Large or recurring spill                         |
| Data skew           | Maximum worker load exceeds average by 5×        |
| Query queue time    | Exceeds workload SLA                             |
| Dashboard latency   | P95 latency exceeds SLA                          |
| Query cost          | Exceeds defined per-query or workload budget     |

These thresholds are starting points and should be calibrated against workload history.

### 12.2 Implement performance regression testing

Before deploying a significant SQL or data-model change, I would compare the old and new query against representative data.

The test should validate:

- Record counts, financial totals and business correctness.
- Execution plans and intermediate cardinality.
- Bytes scanned, shuffle volume and disk spilling.
- Runtime and compute consumption.
- Performance under realistic concurrency.

Performance tests should include representative hot keys, large tenants, historical records and peak data volumes rather than only small development datasets.

### 12.3 Introduce query guardrails

| Platform  | Guardrail examples                                                                                |
| --------- | ------------------------------------------------------------------------------------------------- |
| Redshift  | WLM query monitoring rules, query priorities and execution limits                                 |
| Snowflake | Statement timeouts, dedicated warehouses and resource monitors                                    |
| BigQuery  | Maximum bytes billed, custom query quotas, partition-filter requirements and reservation controls |

I would also enforce data-quality checks for dimension uniqueness, SCD validity overlap, fact grain and unexpected changes in join-key frequency.

Preventing an invalid dimension or duplicate key from entering the warehouse is often much cheaper than detecting its consequences during analytical query execution.

### 12.4 Validate optimization correctness

Performance optimization must never silently change business results.

For a financial warehouse, I would reconcile the original and optimized query by reporting date, tenant, currency and business entity. I would compare exact measures, not just total record counts.

If the original query is itself incorrect, I would reconcile the corrected query against an authoritative source rather than requiring it to reproduce the incorrect historical result.

[data-warehouse-diagram:warehouse-resource-guardrails]

## 13. Final troubleshooting decision tree

[data-warehouse-diagram:warehouse-resource-decision]

The decision tree is an investigation sequence, not a set of mutually exclusive conditions. A single query can exhibit several of these problems simultaneously.

## 14. Interview-ready answer

If a distributed warehouse query is consuming excessive CPU, memory and network resources, I would start by analyzing its actual execution profile rather than immediately increasing compute capacity.

I would identify the most expensive execution stages using stage-level metrics such as records processed, compute consumption, network shuffle, memory pressure and disk spilling. I would then investigate whether partition pruning, column pruning or predicate pushdown is ineffective.

Next, I would examine join cardinality to identify accidental many-to-many joins, duplicate dimension records, incorrect SCD Type 2 joins or unnecessary data redistribution. I would compare maximum and average worker processing times to detect data skew and investigate hot keys.

If the query is spilling to disk, I would determine whether it is caused by large intermediate results, skew, expensive sorting, high-cardinality aggregations or insufficient resources.

I would optimize the query through early filtering, column projection, pre-aggregation, appropriate join strategies and elimination of unnecessary transformations. For recurring workloads, I would consider redesigning the underlying data model using dimensional modeling, aggregate tables, materialized views and suitable physical table organization.

Only after eliminating avoidable processing would I evaluate additional compute capacity through controlled benchmarking.

Finally, I would validate result correctness, execution time, resource utilization and total cost, and introduce monitoring and regression tests to prevent similar incidents.

**The fundamental principle is to reduce the amount of data scanned, processed, moved and stored in intermediate stages before increasing the resources available to process it.**

### Official references

- [Redshift detail metrics and segment-level duration](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html)
- [Snowflake completed-query operator statistics](https://docs.snowflake.com/en/sql-reference/functions/get_query_operator_stats)
- [BigQuery jobs, stages and visibility](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs)

Sizes, timelines, resource figures and benchmarks are illustrative. The SQL is documentation and has not been executed against a live warehouse, query profile or billing environment.
