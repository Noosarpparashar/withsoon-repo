# A Redshift query previously completed in 30 seconds but now takes 20 minutes. How would you investigate?

A query that previously completed in 30 seconds but now takes 20 minutes represents a **40× performance degradation**.

As a senior data engineer, I would not immediately resize the Redshift cluster, increase memory, run VACUUM, or rewrite the SQL. These actions might temporarily improve performance without resolving the underlying problem.

Instead, I would systematically identify what changed between the last successful execution and the current slow execution.

The performance degradation could be caused by:

- Increased data volume or changes in data distribution.
- Changes in the query execution plan.
- Missing or outdated table statistics.
- WLM queue congestion or insufficient memory allocation.
- Excessive data redistribution between compute nodes.
- Intermediate results spilling to disk.
- Unsorted data or deleted rows.
- Lock contention and long-running transactions.
- Increased concurrent workloads.
- Changes in cluster infrastructure or configuration.
- Loss of result caching or changes in storage-cache behavior.

The objective is to determine whether the query is **waiting longer, processing more data, processing data less efficiently, or receiving fewer resources**.

## 1. Overall troubleshooting approach

[data-warehouse-diagram:rs-regression-overview]

The examples are independent diagnostic scenarios, not one deployment script. Select the correct cluster/workgroup/database/schema and a monitoring identity with appropriate visibility. Query IDs are illustrative and must identify retained real executions. DDL, VACUUM, ANALYZE and settings changes are review material, not actions executed here. Capture existing session settings and restore their actual previous values after controlled testing; RESET restores the configured default, which may differ from a prior custom session value.

The most important principle is to compare a known-good execution with a degraded execution rather than investigating the slow query in isolation.

## 2. First identify where the 20 minutes are being spent

Before analyzing joins, distribution keys or table statistics, I would inspect `SYS_QUERY_HISTORY`.

This view provides query-level information including elapsed time, execution time, queue time, planning time, compilation time, lock-wait time and result-cache usage.

### Step 1: Retrieve query execution history

```sql
SELECT
    query_id,
    database_name,
    query_type,
    user_query_hash,
    generic_query_hash,
    query_hash_version,
    start_time,
    status,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    queue_time / 1000000.0 AS queue_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    planning_time / 1000000.0 AS planning_seconds,
    compile_time / 1000000.0 AS compile_seconds,
    lock_wait_time / 1000000.0 AS lock_wait_seconds,
    result_cache_hit,
    compute_type,
    query_text
FROM sys_query_history
WHERE start_time >= DATEADD(day, -7, GETDATE())
  AND query_text ILIKE '%FROM fact_transactions%'
ORDER BY start_time DESC;
```

Timing values are microseconds; divide by one million for seconds. The initial ILIKE search only discovers candidates: aliases, qualification, whitespace, comments/truncation or the diagnostic query itself can produce misses/false positives. Confirm exact query IDs, effective objects, literals, database, status and workload before comparing. Capture cluster/workgroup identity with exported history; visibility can be user-scoped and retention is finite.

### Scenario A: WLM queueing problem

| Metric             | Previous | Current   |
| ------------------ | -------- | --------- |
| Total elapsed time | 30 sec   | 1,200 sec |
| Queue time         | 2 sec    | 1,170 sec |
| Execution time     | 27 sec   | 29 sec    |
| Other overhead     | 1 sec    | 1 sec     |

[data-warehouse-diagram:rs-regression-queue-time]

**1,170 / 1,200 = 97.5%** of the current illustrative elapsed time is queueing. The table’s one-second other component is only simplified bookkeeping, not a universal decomposition of every timing field.

**Conclusion:** The query itself still performs normally. The problem is workload congestion or resource scheduling.

Rewriting the SQL is unlikely to resolve the primary issue.

### Scenario B: Actual query execution problem

| Metric             | Previous | Current   |
| ------------------ | -------- | --------- |
| Total elapsed time | 30 sec   | 1,200 sec |
| Queue time         | 2 sec    | 5 sec     |
| Execution time     | 27 sec   | 1,194 sec |
| Other overhead     | 1 sec    | 1 sec     |

[data-warehouse-diagram:rs-regression-execution-time]

**1,194 / 1,200 = 99.5%** of illustrative elapsed time is reported execution. Inspect data work, plans and received resources rather than treating all 20 minutes as waiting.

**Conclusion:** The investigation should focus on query execution, data growth, execution plans, redistribution, skew, disk spilling and infrastructure resources.

### Scenario C: Lock contention

Suppose the query spends 18 minutes waiting for a relation lock because an ETL transaction or DDL operation is blocking it.

In this situation, the SQL might be perfectly optimized, and the cluster might have sufficient compute capacity. The actual problem is transaction concurrency.

Timing categories can overlap or have different scopes; do not sum planning, compilation, queue, lock and execution blindly or infer an exact residual from their sum. An 18-minute relation-lock wait is a separate candidate, not proof of an inefficient scan.

[data-warehouse-diagram:rs-regression-waits]

### Step 2: Verify whether the previous query used result caching

Check the `result_cache_hit` column.

If the earlier query returned a cached result but the current query needs to scan and process the underlying tables, the comparison is not equivalent.

For controlled performance testing, disable result caching for the diagnostic session:

```sql
SET enable_result_cache_for_session TO off;
```

Use controlled repeated executions only where production impact is acceptable, and restore the prior enable_result_cache_for_session value afterward. A cached healthy result and a fresh current execution are not equivalent compute benchmarks.

This disables result caching for the session, not every form of caching within Redshift.

Also verify that the previous and current executions used comparable SQL parameters, date ranges, database objects, workload configurations and compute resources.

## 3. Has the data volume increased?

A query that performed well on 100 million records may not perform equally well on 5 billion records, even when the SQL has not changed.

Increasing data volume affects table scans, network transfers, hash-table sizes, sorting, aggregation, memory consumption and intermediate result sizes.

### Example

Consider a financial transaction reporting query:

```sql
SELECT
    c.customer_segment,
    SUM(t.transaction_amount) AS total_amount
FROM finance.fact_transactions t
JOIN finance.dim_customer c
    ON t.customer_id = c.customer_id
WHERE t.transaction_date >= DATEADD(day, -30, CURRENT_DATE)
GROUP BY c.customer_segment;
```

CURRENT_DATE makes the reporting cutoff move between executions even when SQL text and hashes match. Record the effective date/time-zone boundary and freeze an equivalent as-of input/window for a controlled comparison; identical text is not proof of identical input.

Suppose the transaction platform has experienced significant business growth.

### Growth in transaction data

[data-warehouse-diagram:rs-regression-growth]

Illustrative counts: January **100 million**, February **250 million**, March **600 million**, April **1.2 billion**, May **three billion**, June **five billion**. Total table growth is **50×**, while the example latency growth is **40×**. Compare actual predicate-matching/scanned input rather than attributing latency directly to total history size.

However, a 50× increase in table size does not necessarily explain a 40× runtime increase. If the query accesses only the latest 30 days and block pruning is effective, historical data growth may have little impact.

I would therefore investigate the actual amount of data processed.

### 3.1 Check table size and row counts

```sql
SELECT
    "schema",
    "table",
    tbl_rows,
    estimated_visible_rows,
    ROUND(size / 1024.0, 2) AS size_gib,
    diststyle,
    sortkey1,
    unsorted,
    stats_off,
    skew_rows
FROM svv_table_info
WHERE "schema" = 'finance'
ORDER BY size DESC;
```

Important columns:

| Column                   | Purpose                                            |
| ------------------------ | -------------------------------------------------- |
| `tbl_rows`               | Rows including those marked for deletion           |
| `estimated_visible_rows` | Estimated live rows                                |
| `size`                   | Table size in 1-MB blocks                          |
| `unsorted`               | Percentage of unsorted rows                        |
| `stats_off`              | Statistics staleness indicator                     |
| `skew_rows`              | Ratio of rows in the fullest and least-full slices |
| `diststyle`              | Distribution strategy                              |
| `sortkey1`               | Leading sort key                                   |

`SVV_TABLE_INFO` provides the current table state. For historical comparison, I would maintain periodic snapshots of this view.

### 3.2 Compare historical and current scan operations

Assume the previous query ID was `10001`, and the degraded query ID is `20001`.

```sql
SELECT
    query_id,
    table_id,
    table_name,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    plan_node_id,
    TRIM(step_name) AS step_name,
    input_rows,
    output_rows,
    blocks_read,
    input_bytes,
    output_bytes,
    is_rrscan,
    local_read_io,
    remote_read_io
FROM sys_query_detail
WHERE query_id IN (10001, 20001)
  AND LOWER(TRIM(metrics_level)) = 'step'
  AND TRIM(step_name) = 'scan'
ORDER BY query_id, blocks_read DESC;
```

Example findings:

| Metric                     | Previous   | Current     |
| -------------------------- | ---------- | ----------- |
| Transaction rows processed | 10 million | 500 million |
| Blocks read                | 10,000     | 450,000     |
| Scan output rows           | 2 million  | 100 million |
| Range-restricted scan      | Yes        | No          |

The sample shows **50× processed rows**, **45× blocks** and **50× scan output**. The rrscan flag is a diagnostic indicator, not a direct count of pruned blocks or proof of a root cause. Compare the same table/scan operator, projections and predicates using stable table and plan/step identities.

[data-warehouse-diagram:rs-regression-scans]

### 3.3 Investigate why more data is being processed

Possible reasons include a larger reporting date range, historical backfills, duplicate ingestion, increased daily transaction volume, wider records, ineffective sort keys or changes in filtering logic.

For example, consider this predicate:

```sql
WHERE DATE_TRUNC('day', transaction_timestamp)
      = '2026-12-01'
```

I would test an equivalent range predicate:

```sql
WHERE transaction_timestamp >= '2026-12-01 00:00:00'
  AND transaction_timestamp <  '2026-12-02 00:00:00'
```

Test the range with equivalent typed boundaries and the column’s timestamp/time-zone semantics. A TIMESTAMPTZ business-day predicate can need explicit zone-aware bounds. The optimizer may already transform some expressions, so do not assume every DATE_TRUNC prevents pruning; verify the actual scan/profile and correct output.

### 3.4 Investigate duplicate records and join fan-out

Sometimes data volume increases because of a data engineering defect rather than legitimate business growth.

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM finance.dim_customer
GROUP BY customer_id
HAVING COUNT(*) > 1
ORDER BY record_count DESC
LIMIT 20;
```

If `dim_customer` is an SCD Type 2 dimension, multiple versions might be intentional. However, joining on only `customer_id` without selecting the appropriate version could multiply transaction records.

For example:

[data-warehouse-diagram:rs-regression-fanout]

If each of **100 million** fact rows matches **20** dimension versions instead of one, the join can produce **two billion rows**. This assumes every fact has those 20 matches; it is an illustration, not a guarantee from the dimension’s total row count.

This could introduce both a performance problem and incorrect financial totals.

Choose the join according to the business requirement. Historical as-of reporting needs a valid surrogate-key or event-time validity match with nonoverlapping intervals; current-profile reporting needs one intended current version per key. Validate missing/NULL keys, current-row uniqueness and monetary grain/currency. Correctness comes before comparing the new runtime with an old incorrect aggregate.

### 3.5 Check unsorted data and deleted rows

Continuous CDC, UPDATE, DELETE and MERGE operations can increase maintenance requirements.

```sql
SELECT
    "table",
    tbl_rows,
    estimated_visible_rows,
    unsorted,
    vacuum_sort_benefit,
    stats_off
FROM svv_table_info
WHERE "schema" = 'finance'
ORDER BY vacuum_sort_benefit DESC;
```

If unsorted data is materially affecting scans, consider:

```sql
VACUUM SORT ONLY finance.fact_transactions;
```

If accumulated deleted rows require cleanup, consider:

```sql
VACUUM DELETE ONLY finance.fact_transactions;
```

Inspect automatic maintenance and its observed benefit first. A high unsorted percentage or deleted-row count alone is not an instruction to VACUUM; weigh actual scan benefit, available capacity and production windows. Current SVV_TABLE_INFO metrics are not historical measurements unless previously captured.

[data-warehouse-diagram:rs-regression-maintenance]

## 4. Has the query execution plan changed?

Amazon Redshift uses a cost-based query optimizer.

Even when the SQL remains unchanged, the optimizer may generate a different execution plan because of changes in table sizes, data distributions, statistics, physical table design, optimizer versions or materialized-view availability.

### 4.1 Inspect the current execution plan

```sql
EXPLAIN
SELECT
    c.customer_segment,
    SUM(t.transaction_amount)
FROM finance.fact_transactions t
JOIN finance.dim_customer c
    ON t.customer_id = c.customer_id
WHERE t.transaction_date >= DATEADD(day, -30, CURRENT_DATE)
GROUP BY c.customer_segment;
```

I would examine join types, join order, estimated row counts, row widths, redistribution operations, scan predicates, aggregation operations and expensive sorts.

### 4.2 Retrieve historical execution plans

Running `EXPLAIN` today only shows a plan generated under current conditions. It does not reconstruct the plan used last week.

For historical executions, use `SYS_QUERY_EXPLAIN`, provided the relevant history remains available.

```sql
SELECT
    query_id,
    child_query_sequence,
    plan_node_id,
    plan_parent_id,
    TRIM(plan_node) AS plan_node,
    TRIM(plan_info) AS plan_info
FROM sys_query_explain
WHERE query_id IN (10001, 20001)
ORDER BY
    query_id,
    child_query_sequence,
    plan_node_id;
```

For provisioned main-cluster queries, `STL_EXPLAIN` is another option, but SYS views are generally preferable for broader coverage.

### 4.3 Compare the previous and current plans

Consider the following simplified execution plans.

[data-warehouse-diagram:rs-regression-plans]

| Hypothetical plan feature | Healthy example | Degraded example |
| --- | --- | --- |
| Duration | 30 seconds | 20 minutes |
| Join | Hash join, DS_DIST_NONE | Hash join, DS_DIST_BOTH |
| Fact input | 10 million | 500 million |
| Customer input | One million | 20 million |
| Exchange | Co-located input | Large input redistribution |

These are illustrative plan/input observations, not a captured real EXPLAIN output or a proof that one indicator alone caused the regression.

Important plan regressions include:

| Previous plan             | Current plan              | Possible problem                                |
| ------------------------- | ------------------------- | ----------------------------------------------- |
| `DS_DIST_NONE`            | `DS_DIST_BOTH`            | Both join inputs redistributed                  |
| Hash join                 | Nested-loop join          | Inefficient join condition or changed estimates |
| Small dimension broadcast | Large dimension broadcast | Excessive network movement                      |
| Selective scan            | Large table scan          | Poor filtering or pruning                       |
| Materialized-view access  | Base-table access         | Query rewrite no longer applicable              |
| Small hash input          | Large hash input          | Increased memory consumption                    |
| Early aggregation         | Late aggregation          | Larger intermediate results                     |

### 4.4 Understand estimated cost versus actual execution

Consider this plan output:

```text
XN Hash Join DS_BCAST_INNER
(cost=1000.00..850000.00 rows=50000 width=128)
```

The optimizer estimates 50,000 output rows.

However, runtime statistics might show that the join actually produced 80 million rows.

That discrepancy is a strong reason to investigate statistics, data distribution, join cardinality and data quality.

The example **50,000 estimated versus 80 million actual rows** is a **1,600× discrepancy** to investigate. EXPLAIN costs are optimizer estimates, not seconds. Current EXPLAIN is not last week’s plan; match historical plan nodes to actual retained execution steps using query/child/node identifiers.

[data-warehouse-diagram:rs-regression-estimates]

## 5. Are table statistics stale?

Statistics help the optimizer estimate the number of rows that satisfy predicates, column value distributions, distinct values, join cardinalities and intermediate result sizes.

If statistics are inaccurate, the optimizer may choose an inefficient join order, broadcast a large table, select the wrong hash-table input or underestimate resource requirements.

### 5.1 How stale statistics cause performance degradation

Suppose `dim_customer` originally contained 100,000 records.

A bulk migration subsequently increased it to 100 million records, but its statistics did not adequately reflect this change.

### Estimated versus actual join size

[data-warehouse-diagram:rs-regression-statistics]

The illustrative dimension grows from **100,000** to **100 million** rows, a **1,000×** size difference. This is distinct from the preceding 50,000/80-million join-output example. Statistics/cardinality errors, physical design and workload requirements all affect plan choice.

The optimizer may continue choosing a broadcast join based on inaccurate cardinality estimates.

At runtime, the operation transfers far more data than expected, consumes memory and potentially spills intermediate results.

### 5.2 Identify stale statistics

```sql
SELECT
    "schema",
    "table",
    tbl_rows,
    stats_off,
    unsorted
FROM svv_table_info
WHERE "schema" = 'finance'
ORDER BY stats_off DESC;
```

Example:

| Table             | Rows        | stats_off |
| ----------------- | ----------- | --------- |
| fact_transactions | 5 billion   | 42.5      |
| dim_customer      | 100 million | 85.0      |
| dim_product       | 500,000     | 1.2       |
| dim_date          | 10,000      | 0.0       |

`stats_off` ranges from 0 to 100. Higher values indicate greater staleness, but it is not a direct measurement of the percentage of rows changed.

### 5.3 Check ANALYZE history

```sql
SELECT
    database_name,
    schema_name,
    table_id,
    table_name,
    is_automatic,
    status,
    start_time,
    end_time,
    rows,
    modified_rows,
    last_analyze_time
FROM sys_analyze_history
WHERE schema_name = 'finance'
ORDER BY start_time DESC;
```

Use database/table identity plus schema/name context and actual maintenance outcomes; a row marked Skipped is not a completed refresh of every relevant statistic. SYS_ANALYZE_HISTORY requires suitable elevated visibility, and documentation examples can expose schema_name even when a column summary omits it. Confirm the live view schema in the target version.

### 5.4 Refresh statistics

```sql
ANALYZE finance.fact_transactions;

ANALYZE finance.dim_customer;
```

For a large table, you can target relevant columns:

```sql
ANALYZE finance.fact_transactions
(
    customer_id,
    transaction_date,
    transaction_amount
);
```

Alternatively:

```sql
ANALYZE finance.fact_transactions
PREDICATE COLUMNS;
```

Redshift has a default analyze threshold of 10% changed rows. A table may therefore be skipped during an ANALYZE operation if its changed-row percentage is below the configured threshold.

For a justified, targeted refresh:

```sql
SET analyze_threshold_percent TO 0;

ANALYZE finance.dim_customer;

RESET analyze_threshold_percent;
```

### Production considerations

Consider a table containing 1 billion records. If 5 million newly inserted rows belong to a previously rare customer segment, the overall change is only 0.5%, but the distribution of values relevant to a particular query may have changed considerably.

Therefore, a low percentage of changed rows does not guarantee accurate estimates for every predicate.

For production pipelines, I would incorporate targeted statistics maintenance following substantial backfills, bulk migrations, major distribution changes or other loads that materially alter query selectivity.

After a justified targeted ANALYZE, compare estimates, actual cardinalities and business-correct outputs under controlled conditions. Restore the actual prior analyze_threshold_percent session setting; a default RESET is not necessarily restoration of a custom value. Five million / one billion is approximately **0.5%**, but a rare value’s distribution can still change materially.

## 6. Is the query waiting in a WLM queue?

Workload Management controls how Redshift schedules queries and allocates resources among concurrent workloads.

A query that takes 20 minutes from submission to completion may only require 30 seconds of actual execution.

### 6.1 How WLM congestion happens

Suppose several workloads run on the same cluster during the morning reporting window.

### Illustrative WLM contention

[data-warehouse-diagram:rs-regression-wlm]

Illustrative arrivals: ETL eight + BI 30 + ad hoc 12 = **50 requests**. In a simplified manual queue with five occupied one-query slots, other eligible requests wait. This picture is not automatic WLM’s memory/admission algorithm.

The five-slot example describes manual WLM. Automatic WLM dynamically manages concurrency and memory instead of relying on that simple fixed-slot model.

### 6.2 Identify queries currently waiting

```sql
SELECT
    query_id,
    status,
    start_time,
    service_class_id,
    service_class_name,
    query_priority,
    queue_time / 1000000.0 AS queue_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    query_text
FROM sys_query_history
WHERE status IN ('queued', 'running')
ORDER BY start_time;
```

Queue-related information is particularly useful in provisioned Redshift environments. Some service-class fields are not applicable to Serverless.

### 6.3 Analyze historical queue performance

```sql
SELECT
    TRIM(service_class_name) AS queue_name,
    COUNT(*) AS query_count,
    ROUND(
        AVG(queue_time) / 1000000.0, 2
    ) AS avg_queue_seconds,
    ROUND(
        MAX(queue_time) / 1000000.0, 2
    ) AS max_queue_seconds,
    ROUND(
        AVG(execution_time) / 1000000.0, 2
    ) AS avg_execution_seconds
FROM sys_query_history
WHERE start_time >= DATEADD(hour, -2, GETDATE())
  AND status = 'success'
GROUP BY service_class_name
ORDER BY avg_queue_seconds DESC;
```

Example output:

| Queue  | Queries | Avg. wait | Avg. execution |
| ------ | ------- | --------- | -------------- |
| BI     | 450     | 720 sec   | 28 sec         |
| ETL    | 25      | 5 sec     | 400 sec        |
| Ad hoc | 80      | 300 sec   | 90 sec         |

This successful-query sample suggests BI queue congestion, not a complete availability picture. Inspect currently queued/running and failed/cancelled work, priority, query type and time windows separately; long queries crossing the window can affect the interpretation. Provisioned service-class fields are not a meaningful Serverless queue model.

### 6.4 How would I resolve WLM congestion?

| Solution                            | Purpose                                            | Trade-off                                               |
| ----------------------------------- | -------------------------------------------------- | ------------------------------------------------------- |
| Automatic WLM                       | Dynamically allocate memory and concurrency        | Less direct control over individual allocations         |
| Separate workload queues            | Isolate BI, ETL and ad hoc queries                 | Requires workload classification                        |
| Query priorities                    | Prefer business-critical workloads                 | Lower-priority queries may wait longer                  |
| Short Query Acceleration            | Accelerate eligible short queries                  | Not suitable for every query                            |
| Concurrency Scaling                 | Provide additional capacity for eligible workloads | Additional cost beyond available credits                |
| Query Monitoring Rules              | Restrict resource-intensive queries                | Incorrect thresholds may interrupt legitimate workloads |
| Reschedule ETL                      | Reduce contention during BI hours                  | May affect data freshness SLAs                          |
| Separate compute using data sharing | Strong workload isolation                          | Additional compute cost                                 |

AWS generally recommends automatic WLM for most provisioned workloads. Manual WLM is appropriate when predictable, explicit queue allocations are necessary.

More admitted concurrency can divide working memory, increase spill and lower useful throughput. Distinguish queue controls within shared compute from independent consumer compute, and test latency/freshness and cost for eligible scaling paths.

[data-warehouse-diagram:rs-regression-concurrency]

## 7. Is excessive data redistribution occurring?

Redshift uses massively parallel processing, distributing table data across compute-node slices.

For a join to execute efficiently, the participating rows need to be available on the appropriate compute resources.

When two tables are not distributed compatibly, Redshift may need to transfer data between nodes before performing the join.

This operation is called **data redistribution** or data shuffling.

### 7.1 Efficient co-located join

Suppose both tables are distributed by `customer_id`.

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_amount DECIMAL(18,2),
    transaction_date DATE
)
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(transaction_date);
```

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT,
    customer_name VARCHAR(200),
    customer_segment VARCHAR(100),
    is_current BOOLEAN
)
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(customer_id);
```

### Co-located join — DS_DIST_NONE

Conceptual slice-level layout: matching compatible key types/distribution can colocate the customer join. Actual row skew, filtering and optimizer choices still matter.

[data-warehouse-diagram:rs-regression-colocation]

The optimizer may choose:

```text
XN Hash Join DS_DIST_NONE
```

No redistribution of the join inputs is necessary.

### 7.2 Inefficient distributed join

Suppose the fact table is subsequently recreated with `transaction_id` as its distribution key, while the dimension table remains distributed by `customer_id`.

The join is still performed using `customer_id`.

### Distributed join — network shuffling

Changing fact distribution to transaction_id can break customer_id colocation. Inspect the selected exchange and filtered/projected input rather than inferring the exact transfer from table size alone.

[data-warehouse-diagram:rs-regression-redistribution]

With billions of rows, network movement can become a significant bottleneck.

### 7.3 Identify redistribution in EXPLAIN

| Distribution indicator | Meaning                                                              | Performance implication          |
| ---------------------- | -------------------------------------------------------------------- | -------------------------------- |
| `DS_DIST_NONE`         | Neither join input redistributed                                     | Generally desirable              |
| `DS_DIST_ALL_NONE`     | Inner table already replicated                                       | Generally desirable              |
| `DS_BCAST_INNER`       | Inner input broadcast to compute nodes                               | Efficient for small inputs       |
| `DS_DIST_INNER`        | Inner input redistributed                                            | Depends on input size            |
| `DS_DIST_OUTER`        | Outer input redistributed                                            | Potentially expensive            |
| `DS_DIST_BOTH`         | Both inputs redistributed                                            | Often expensive for large inputs |
| `DS_DIST_ALL_INNER`    | Inner input sent to a single slice because of outer ALL distribution | Can severely reduce parallelism  |

A broadcast operation is not inherently bad. Broadcasting a 2 MB dimension can be more efficient than redistributing a 500 GB fact table.

The problem arises when the redistributed input becomes large.

### 7.4 Measure redistribution during actual execution

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS step_name,
    input_rows,
    output_rows,
    input_bytes,
    output_bytes,
    duration / 1000000.0 AS duration_seconds
FROM sys_query_detail
WHERE query_id IN (10001, 20001)
  AND LOWER(TRIM(metrics_level)) = 'step'
  AND (
      step_name ILIKE '%dist%'
      OR step_name ILIKE '%broadcast%'
  )
ORDER BY query_id, output_bytes DESC;
```

These step metrics help quantify the scale of redistribution. They should not be interpreted as an exact measurement of physical network bytes without considering how the operation is represented.

For older provisioned-cluster diagnostics:

```sql
SELECT
    query,
    stm,
    seg,
    step,
    TRIM(label) AS operation,
    rows,
    bytes,
    maxtime / 1000000.0 AS max_seconds,
    is_diskbased
FROM svl_query_summary
WHERE query = 30001 -- Illustrative mapped legacy child ID; not SYS query_id 20001.
ORDER BY maxtime DESC;
```

SYS user query IDs and legacy STL/SVL child-query IDs belong to different identifier scopes and must not be joined by equality. The legacy query below uses **30001 as an explicitly mapped illustrative child ID**, not the SYS value 20001. Identify the actual mapping from supported query-text/child tracking and retained evidence in the target deployment. Step/segment timings can overlap; neither SUM(duration) nor SUM(maxtime) reconstructs wall time. See [query identifier scope](https://docs.aws.amazon.com/redshift/latest/dg/r_STL_QUERY.html).

### 7.5 Check whether data skew is contributing

Redistribution can be particularly expensive when the data contains highly frequent join-key values.

For example, a large proportion of transaction records might have a default `customer_id = -1`.

Even though the table is distributed by a logically appropriate key, many rows may be concentrated on one slice.

### Balanced versus skewed execution

[data-warehouse-diagram:rs-regression-skew]

Balanced slice durations **7, 8, 7, 8 seconds** have an eight-second slowest path; skewed **3, 4, 40, 3** have a 40-second slowest path, five times as long. Critical-path completion is not the sum or mean of parallel slice times.

Although most compute resources finish quickly, the parallel processing stage cannot complete until the slowest participating slice finishes.

I would check:

```sql
SELECT
    query_id,
    TRIM(step_name) AS step_name,
    data_skewness,
    time_skewness,
    output_rows,
    spilled_block_local_disk,
    spilled_block_remote_disk
FROM sys_query_detail
WHERE query_id = 20001
  AND LOWER(TRIM(metrics_level)) = 'step'
ORDER BY data_skewness DESC, time_skewness DESC;
```

I would also examine key frequencies on the tables involved, preferably in a controlled diagnostic workload.

```sql
SELECT
    customer_id,
    COUNT(*) AS row_count
FROM finance.fact_transactions
GROUP BY customer_id
ORDER BY row_count DESC
LIMIT 20;
```

On a multi-billion-row table, even this diagnostic aggregation can be expensive. Restrict it to relevant partitions of time or use existing profiling statistics where available.

### 7.6 How would I reduce redistribution?

| Approach                     | When to use                                          |
| ---------------------------- | ---------------------------------------------------- |
| Compatible distribution keys | Large tables frequently joined using the same key    |
| `DISTSTYLE ALL`              | Small, relatively stable dimensions                  |
| `DISTSTYLE AUTO`             | Allow Redshift to optimize physical design           |
| `DISTSTYLE EVEN`             | No suitable distribution key or highly skewed keys   |
| Pre-aggregation              | Large datasets can be reduced before joining         |
| Filter before joining        | Only a small portion of input data is required       |
| Distributed staging tables   | Expensive recurring joins need temporary co-location |

For example:

```sql
CREATE TEMP TABLE filtered_transactions
DISTSTYLE KEY
DISTKEY(customer_id)
AS
SELECT
    customer_id,
    SUM(transaction_amount) AS total_amount
FROM finance.fact_transactions
WHERE transaction_date >= DATEADD(day, -30, CURRENT_DATE)
GROUP BY customer_id;
```

```sql
SELECT
    c.customer_segment,
    SUM(t.total_amount)
FROM filtered_transactions t
JOIN finance.dim_customer c
    ON t.customer_id = c.customer_id
GROUP BY c.customer_segment;
```

Here, pre-aggregation may substantially reduce the number of rows entering the join.

Pre-aggregation by customer alone is safe only for the intended additive metric and a compatible one-row-per-customer join contract. For historical SCD membership that changes during the period, preserve the date/version/surrogate-key grain needed for the correct as-of join; aggregating it away first cannot reconstruct that history. The simplified second SELECT does not itself choose a current or as-of version.

Changing the permanent distribution key of a multi-terabyte table is a significant operation. Before doing so, I would assess its impact on other queries, test with representative workloads and plan for the necessary redistribution and operational overhead.

## 8. Is the query spilling to disk?

Disk spilling occurs when intermediate query operations require more working memory than is available.

Redshift may write intermediate data to local storage and, when necessary, spill to remote Amazon S3 storage. This introduces additional I/O and increases execution time.

### 8.1 Why spilling happens

Common causes include large hash joins, high-cardinality aggregations, sorting billions of records, window functions over large datasets, excessive row widths, join fan-out, data skew and insufficient memory allocation.

### How disk spilling occurs

[data-warehouse-diagram:rs-regression-memory]

Conceptual required working set **20 GB**, available memory **five GB**, shortfall **15 GB**. This arithmetic is not measured spill volume; algorithms, buffers, compression and partitioning change the actual I/O.

The memory figures illustrate the concept; actual spill volume depends on the execution algorithm and partitioning behavior.

### 8.2 Identify spilling using SYS_QUERY_DETAIL

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS step_name,
    duration / 1000000.0 AS duration_seconds,
    input_rows,
    output_rows,
    spilled_block_local_disk,
    spilled_block_remote_disk,
    data_skewness,
    time_skewness
FROM sys_query_detail
WHERE query_id IN (10001, 20001)
  AND LOWER(TRIM(metrics_level)) = 'step'
  AND (
      spilled_block_local_disk > 0
      OR spilled_block_remote_disk > 0
  )
ORDER BY
    query_id,
    spilled_block_remote_disk DESC,
    spilled_block_local_disk DESC;
```

Example findings:

| Operation   | Previous spill | Current local spill | Current remote spill |
| ----------- | -------------- | ------------------- | -------------------- |
| Hash join   | 0              | 120,000 blocks      | 80,000 blocks        |
| Aggregation | 0              | 15,000 blocks       | 0                    |
| Sort        | 0              | 5,000 blocks        | 0                    |

This indicates that the hash join is a primary candidate for investigation.

Keep the step-level filter for step counters and include query, child, stream, segment and step identity. duration/start/end are segment-level fields repeated on steps; ranking a step by that value identifies a shared segment, not necessarily that operator’s exclusive runtime. Parallel segments also overlap. Use segment-level records/critical-path evidence for elapsed-time analysis rather than summing repeated step durations. See [metric granularity](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html).

[data-warehouse-diagram:rs-regression-spill]

### 8.3 Determine why the hash join started spilling

Suppose the previous execution built an in-memory hash table for 1 million dimension records.

The current execution needs to build a hash table for 100 million records.

The operation may no longer fit into its working memory.

Alternatively, the data size and execution plan might be unchanged, but the query now shares compute resources with more concurrent workloads.

| Factor                        | Previous | Current |
| ----------------------------- | -------- | ------- |
| Concurrent workloads          | 5        | 25      |
| Hash input size               | 4 GB     | 4 GB    |
| Illustrative memory available | 8 GB     | 2 GB    |
| Disk spilling                 | No       | Yes     |

The same four-GB input can stop fitting when illustrative available memory falls from eight GB to two under greater concurrency. That suggests resource contention but still needs profile and allocation evidence; the table is not a promise of proportional memory per query.

### 8.4 Reduce intermediate result sizes

Avoid unnecessarily wide projections:

```sql
SELECT *
FROM finance.fact_transactions t
JOIN finance.dim_customer c
    ON t.customer_id = c.customer_id;
```

Instead, select only the required columns and apply relevant filters:

```sql
SELECT
    t.customer_id,
    t.transaction_amount,
    c.customer_segment
FROM finance.fact_transactions t
JOIN finance.dim_customer c
    ON t.customer_id = c.customer_id
WHERE t.transaction_date >= DATEADD(day, -30, CURRENT_DATE);
```

The narrowed SELECT/filter changes the output contract compared with SELECT * over all dates. Apply it only when omitted columns/rows are outside the intended result, and reconcile the correct row/amount totals. Faster non-equivalent results are not a successful optimization.

Other effective techniques include correcting many-to-many joins, eliminating unnecessary sorts, pre-aggregating data, reducing high-cardinality grouping dimensions and selecting only the columns necessary for the reporting requirement.

### 8.5 Increase query memory where appropriate

For manual WLM, a query may be assigned multiple slots from its queue.

```sql
SET wlm_query_slot_count TO 3;

-- Execute the memory-intensive query.

RESET wlm_query_slot_count;
```

This can allocate more of the queue's memory to that query, subject to the configured queue capacity.

The trade-off is reduced concurrency for other queries. This is a manual WLM technique, not a general method for controlling memory under automatic WLM or Serverless.

### 8.6 Would increasing cluster capacity solve the problem?

Potentially, but not always.

| Root cause                    | Will scaling help?                     |
| ----------------------------- | -------------------------------------- |
| Insufficient aggregate memory | Often                                  |
| Sustained compute saturation  | Often                                  |
| High concurrent workload      | Often                                  |
| Incorrect many-to-many join   | May help temporarily                   |
| Severe distribution-key skew  | May provide limited benefit            |
| Stale statistics              | Does not fix the underlying issue      |
| Transaction lock              | Generally no                           |
| Unnecessary full-table scan   | May improve runtime, but inefficiently |

I would scale only when the query is reasonably optimized and evidence indicates that the existing compute capacity is insufficient for the workload.

## 9. Investigate locking and transaction contention

Even though locking is not always the first suspected cause of analytical query degradation, it should be ruled out.

A long-running transaction, uncommitted ETL operation or DDL statement can hold locks that prevent other queries from proceeding.

### 9.1 Identify queries experiencing lock waits

```sql
SELECT
    query_id,
    transaction_id,
    session_id,
    status,
    start_time,
    lock_wait_time / 1000000.0 AS lock_wait_seconds,
    query_text
FROM sys_query_history
WHERE start_time >= DATEADD(hour, -2, GETDATE())
  AND lock_wait_time > 0
ORDER BY lock_wait_time DESC;
```

### 9.2 Identify active transactions and requested locks

```sql
SELECT
    txn_owner,
    txn_db,
    xid,
    pid,
    txn_start,
    lock_mode,
    lockable_object_type,
    relation,
    granted
FROM svv_transactions
ORDER BY txn_start;
```

`granted = false` indicates a lock request that has not been granted. Investigate other transactions holding conflicting locks on the same relation.

### Example

**ETL transaction — Session A**

Acquires an exclusive table lock

Transaction remains open

**fact_transactions**

Conflicting lock held for 18 minutes

**Reporting query — Session B**

Waiting for lock release

Possible resolutions include shortening transaction boundaries, ensuring transactions commit promptly, scheduling incompatible DDL operations outside reporting windows and investigating idle sessions holding locks.

Relate waiting/granted entries using database/object/transaction identity and compatible lock modes; every lock on the same relation is not necessarily a blocker. Inspect ownership, active work and rollback consequences before any authorized intervention. No cancellation/termination is executed by this content change.

[data-warehouse-diagram:rs-regression-locks]

## 10. How would you distinguish an infrastructure problem from a SQL problem?

This is one of the most important parts of the investigation.

A slow query does not necessarily mean the SQL is inefficient. Similarly, high infrastructure utilization does not necessarily mean the cluster is undersized. One badly written query could be responsible for saturating the entire cluster.

I would combine query-level diagnostics, workload-level analysis and infrastructure monitoring.

### 10.1 Determine whether other queries are also slow

If only one query has degraded, investigate its SQL, input parameters, underlying tables and execution plan first.

If many unrelated queries become slow simultaneously, investigate workload contention, infrastructure changes and shared dependencies.

```sql
SELECT
    TRIM(generic_query_hash) AS query_hash,
    query_hash_version,
    database_name,
    COUNT(*) AS executions,
    ROUND(
        AVG(elapsed_time) / 1000000.0, 2
    ) AS avg_elapsed_seconds,
    ROUND(
        AVG(queue_time) / 1000000.0, 2
    ) AS avg_queue_seconds,
    ROUND(
        AVG(execution_time) / 1000000.0, 2
    ) AS avg_execution_seconds
FROM sys_query_history
WHERE start_time >= DATEADD(hour, -2, GETDATE())
  AND status = 'success'
  AND query_type = 'SELECT'
  AND result_cache_hit = false
GROUP BY generic_query_hash, query_hash_version, database_name
ORDER BY avg_elapsed_seconds DESC;
```

The family summary now groups by hash **version and database** as well as generic structure. Different literals can produce very different input volumes and plans, so the mean is not an exact same-query baseline. Preserve user hashes, parameters, time window, role, engine/compute and object versions for controlled comparisons; include failures and tail latency separately.

### Example A: Query-specific degradation

### Only one query becomes slow

[data-warehouse-diagram:rs-regression-query-scope]

Illustrative query-specific pairings: A **30 → 1,200 seconds**, B **40 → 42**, C **60 → 65**, D **25 → 26**, E **20 → 21**.

This suggests a query-specific issue such as plan regression, data growth, stale statistics, skew or spilling.

### Example B: System-wide degradation

### Many unrelated queries become slow

[data-warehouse-diagram:rs-regression-system-scope]

Illustrative wider pairings: A **30 → 1,200 seconds**, B **40 → 900**, C **60 → 1,000**, D **25 → 700**, E **20 → 800**. Multiple affected families suggest shared pressure, but one runaway query or common data dependency can be its source.

This suggests a shared resource or infrastructure problem, although a single runaway query could still be responsible for the broader degradation.

### 10.2 Compare CloudWatch metrics

For provisioned Redshift, I would examine CloudWatch metrics during the previous healthy execution and the current degraded execution.

| CloudWatch metric                  | What it helps identify              |
| ---------------------------------- | ----------------------------------- |
| `CPUUtilization`                   | Compute saturation or CPU imbalance |
| `ReadLatency`                      | Slow storage reads                  |
| `WriteLatency`                     | Slow storage writes                 |
| `ReadIOPS`                         | Increased read operations           |
| `WriteIOPS`                        | Increased write operations          |
| `ReadThroughput`                   | Storage read throughput             |
| `WriteThroughput`                  | Storage write throughput            |
| `PercentageDiskSpaceUsed`          | Disk utilization pressure           |
| `NetworkReceiveThroughput`         | Increased network traffic           |
| `NetworkTransmitThroughput`        | Potential communication bottlenecks |
| `WLMQueueLength`                   | Query backlog                       |
| `WLMQueueWaitTime`                 | Time waiting in queues              |
| `WLMRunningQueries`                | Concurrent execution workload       |
| `DatabaseConnections`              | Connection growth                   |
| `HealthStatus`                     | Cluster health                      |
| `MaintenanceMode`                  | Cluster maintenance activity        |
| `ConcurrencyScalingActiveClusters` | Additional compute clusters in use  |

These metrics are available through the Redshift monitoring and CloudWatch interfaces, with availability and dimensions depending on the deployment configuration.

### 10.3 Correlate query degradation with infrastructure metrics

Consider this hypothetical incident:

### Incident timeline

[data-warehouse-diagram:rs-regression-timeline]

Hypothetical incident observations: CPU reaches **96%** and query latency **1,200 seconds** after heavier ETL begins. Correlation identifies a time window and candidate cause, not a causal finding by itself.

Suppose that:

- At 08:00, the reporting query completes in 30 seconds.
- At 08:25, several heavy ETL jobs begin.
- CPU utilization increases to 96%.
- Reporting queries begin taking several minutes.
- After ETL workloads finish, query performance returns to normal.

The evidence points toward resource contention. However, I would also identify which ETL operations consumed those resources before concluding that cluster capacity is insufficient.

### 10.4 Examine individual compute nodes

Cluster-level CPU utilization can hide skew.

### Compute-node CPU utilization

[data-warehouse-diagram:rs-regression-node-skew]

Node CPU values **25%, 30%, 100%, 25%** average **45%**. Node three is saturated despite the moderate unweighted illustration. Actual CloudWatch aggregation/dimensions and hardware comparability matter.

Node 3 is saturated even though average CPU utilization appears moderate.

Adding more nodes may not adequately solve this problem if a highly skewed distribution key continues sending most of the work to one slice.

I would correlate node-level utilization with `data_skewness`, `time_skewness`, redistribution and spill metrics.

### 10.5 Check infrastructure and configuration changes

I would inspect Redshift events, CloudTrail management events, deployment logs and configuration history.

| Change                                    | Possible performance impact                      |
| ----------------------------------------- | ------------------------------------------------ |
| Cluster resized to fewer nodes            | Reduced aggregate compute and memory             |
| Node type changed                         | Different CPU, memory and storage performance    |
| WLM configuration modified                | Different scheduling or resource allocation      |
| Concurrency Scaling disabled              | Increased query backlog                          |
| Serverless capacity configuration changed | Different available compute capacity             |
| Redshift engine updated                   | Possible optimizer or execution behavior changes |
| Maintenance or node replacement           | Temporary performance disruption                 |
| Cluster restored or resized               | Reduced storage-cache effectiveness              |
| New ETL pipelines deployed                | Increased resource competition                   |
| Physical table design changed             | Redistribution or pruning regression             |

For Serverless, I would additionally examine RPU consumption, base capacity, maximum capacity and workload behavior using the corresponding Serverless monitoring metrics rather than assuming all provisioned-cluster metrics apply.

### 10.6 Investigate remote storage reads and cache behavior

Redshift environments using managed storage can read data from local cache or remote storage.

A query can become slower after changes in cache residency, such as a large backfill, workload change, resize or restore.

```sql
SELECT
    query_id,
    SUM(local_read_io) AS local_blocks_read,
    SUM(remote_read_io) AS remote_blocks_read
FROM sys_query_detail
WHERE query_id IN (10001, 20001)
  AND LOWER(TRIM(metrics_level)) = 'step'
  AND TRIM(step_name) = 'scan'
GROUP BY query_id;
```

Example:

| Metric             | Previous  | Current   |
| ------------------ | --------- | --------- |
| Local blocks read  | 950,000   | 50,000    |
| Remote blocks read | 50,000    | 950,000   |
| Total blocks       | 1,000,000 | 1,000,000 |

The SQL and total scan volume may be unchanged, but the storage access pattern is materially different.

In the example, remote-read share rises **5% → 95%** at unchanged total one-million block reads. This does not by itself prove a specific cache policy caused the latency. Record identical scan input/compute and working-set conditions; final-result cache settings do not clear managed-storage local caches.

[data-warehouse-diagram:rs-regression-cache]

### 10.7 Execute a controlled diagnostic test

I would test the query under comparable conditions, using the same SQL, parameters, data snapshot where possible, user permissions and result-cache setting.

| Test condition              | Runtime | Interpretation                               |
| --------------------------- | ------- | -------------------------------------------- |
| Peak workload               | 20 min  | Current production problem                   |
| Off-peak workload           | 32 sec  | Strong evidence of contention                |
| Isolated equivalent compute | 31 sec  | Further evidence of shared resource pressure |
| Optimized SQL during peak   | 18 min  | SQL changes did not resolve primary issue    |

Alternatively:

| Test condition                          | Runtime |
| --------------------------------------- | ------- |
| Peak workload                           | 20 min  |
| Off-peak workload                       | 19 min  |
| Larger isolated compute                 | 15 min  |
| Corrected join and refreshed statistics | 35 sec  |

The two tables are hypothetical diagnostic patterns, not proof from one run. SQL, correctness, data, cache, query priority and concurrent resource conditions must be comparable. A corrected join can intentionally change an old erroneous result; validate against the business-correct reference rather than only comparing runtimes.

[data-warehouse-diagram:rs-regression-experiments]

Repeatedly running an expensive query on a saturated production warehouse may worsen the incident. Where possible, use existing execution history or isolated test compute.

## 11. End-to-end production troubleshooting SQL

I would use the following three diagnostic queries as a starting point for investigating a performance regression.

### Query 1: Compare historical executions

```sql
WITH target_query AS (
    SELECT
        generic_query_hash,
        user_query_hash,
        database_name,
        query_hash_version
    FROM sys_query_history
    WHERE query_id = 20001
)
SELECT
    h.query_id,
    h.user_query_hash,
    h.generic_query_hash,
    h.query_hash_version,
    h.database_name,
    h.start_time,
    h.status,
    h.elapsed_time / 1000000.0 AS total_sec,
    h.queue_time / 1000000.0 AS queue_sec,
    h.execution_time / 1000000.0 AS execution_sec,
    h.lock_wait_time / 1000000.0 AS lock_sec,
    h.planning_time / 1000000.0 AS planning_sec,
    h.compile_time / 1000000.0 AS compile_sec,
    h.result_cache_hit,
    h.returned_rows,
    h.returned_bytes,
    h.compute_type,
    h.redshift_version
FROM sys_query_history h
JOIN target_query t
    ON h.generic_query_hash = t.generic_query_hash
   AND h.query_hash_version = t.query_hash_version
   AND h.user_query_hash = t.user_query_hash
   AND h.database_name = t.database_name
WHERE h.start_time >= DATEADD(day, -7, GETDATE())
ORDER BY h.start_time DESC;
```

The detailed comparison matches generic and **literal-sensitive user hash, hash version and database**. These are candidate matching controls, not a substitute for checking effective objects, security policies, snapshots and parameters. If query 20001 is absent/expired the CTE returns no candidates. To inspect the wider family deliberately relax the user-hash match and report literal/input differences rather than mixing them silently.

### Query 2: Identify expensive execution segments

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS operation,
    table_id,
    plan_node_id,
    TRIM(table_name) AS table_name,
    duration / 1000000.0 AS segment_duration_sec,
    input_rows,
    output_rows,
    ROUND(input_bytes / 1073741824.0, 2) AS input_gib,
    ROUND(output_bytes / 1073741824.0, 2) AS output_gib,
    blocks_read,
    blocks_write,
    data_skewness,
    time_skewness,
    spilled_block_local_disk,
    spilled_block_remote_disk,
    alert
FROM sys_query_detail
WHERE query_id = 20001
  AND LOWER(TRIM(metrics_level)) = 'step'
ORDER BY duration DESC, input_bytes DESC;
```

This exposes step counters with shared segment duration and GiB byte labels. Preserve compound identities and use table/plan IDs to disambiguate repeated scans. Unknown/nonapplicable counters are not zero; execution success also does not prove the containing write transaction committed.

### Query 3: Identify underlying table problems

```sql
SELECT
    "schema",
    "table",
    ROUND(size / 1024.0, 2) AS size_gib,
    tbl_rows,
    estimated_visible_rows,
    diststyle,
    sortkey1,
    unsorted,
    stats_off,
    skew_rows,
    vacuum_sort_benefit
FROM svv_table_info
WHERE "schema" = 'finance'
ORDER BY size DESC;
```

Together, these three queries provide visibility into query history, actual execution and physical table design.

An appropriately authorized monitoring identity is required for full visibility across user workloads.

## 12. Complete production scenario: diagnosing a 40× performance regression

Consider a financial services organization running daily transaction reports.

### Original environment

| Component              | Configuration                    |
| ---------------------- | -------------------------------- |
| Warehouse              | Provisioned Redshift RA3         |
| Transaction table      | 500 million records              |
| Customer dimension     | 5 million records                |
| Distribution key       | `customer_id`                    |
| Sort key               | `transaction_date` on fact table |
| Workload management    | Automatic WLM                    |
| Original query runtime | 30 seconds                       |
| Reporting SLA          | 60 seconds                       |

### Production changes

A historical data migration is introduced. The customer dimension receives millions of new historical versions, the transaction table increases significantly in size, and maintenance has not yet caught up with the changes.

### Investigation results

| Metric                | Healthy execution | Degraded execution |
| --------------------- | ----------------- | ------------------ |
| Elapsed time          | 30 sec            | 1,200 sec          |
| Queue time            | 2 sec             | 8 sec              |
| Execution time        | 27 sec            | 1,190 sec          |
| Fact table rows       | 500M              | 2B                 |
| Dimension rows        | 5M                | 80M                |
| Dimension `stats_off` | 2                 | 85                 |
| Join output           | 20M               | 600M               |
| Join strategy         | Co-located        | Broadcast          |
| Redistribution volume | Minimal           | 140 GB             |
| Remote spilling       | None              | Significant        |

The investigation reveals that a table recreation also changed its physical distribution design, while an incorrect historical dimension join multiplied fact records.

### Root cause chain

[data-warehouse-diagram:rs-regression-root-cause]

The hypothetical evidence links migration/recreation, changed physical distribution, stale estimates and an incorrect historical dimension join. Those can increase broadcast/redistribution, intermediate rows, working-memory pressure and spill. Validate each link with historical configuration, plans and actual counts; the sequence is an explanatory causal hypothesis, not a live RCA finding.

### Corrective actions

I would first correct the dimension join to match the intended reporting grain, then refresh the relevant statistics and test a compatible distribution design.

For current-customer reporting, a possible correction is:

```sql
SELECT
    c.customer_segment,
    SUM(t.transaction_amount)
FROM finance.fact_transactions t
JOIN finance.dim_customer c
    ON t.customer_id = c.customer_id
   AND c.is_current = true
WHERE t.transaction_date >= DATEADD(day, -30, CURRENT_DATE)
GROUP BY c.customer_segment;
```

For current-profile reporting, validate exactly one intended is_current row per customer and the missing-key policy. Historical financial reporting needs the appropriate validity/surrogate-key join; substituting the current profile can change history incorrectly. Standard-table declared keys are not a substitute for actual uniqueness/reconciliation checks.

After correcting the SQL:

```sql
ANALYZE finance.dim_customer;

ANALYZE finance.fact_transactions;
```

I would then validate the revised physical design and schedule any necessary table maintenance.

### Illustrative performance after remediation

[data-warehouse-diagram:rs-regression-remediation]

| Illustrative cumulative step | Runtime |
| --- | --- |
| Degraded original | 1,200 seconds |
| Refresh statistics | 600 seconds |
| Correct join cardinality | 180 seconds |
| Optimize distribution | 65 seconds |
| Improve filtering/sorting | 35 seconds |

**1,200/35 = 34.29× faster** than the degraded example, with **97.08% lower elapsed time**. Thirty-five seconds meets the stated 60-second SLA but is still 16.67% slower than the original 30-second baseline. These cumulative figures do not isolate individual causal contributions, and the correctness fix can change an erroneous output contract.

The timings above are illustrative, not measured benchmarks. The actual improvement from each intervention would need to be established experimentally.

Most importantly, the incident is resolved through correcting data processing and physical design rather than automatically purchasing a larger cluster.

## 13. How would I prevent similar incidents in production?

Troubleshooting should not end once the query returns to normal. I would implement proactive performance regression monitoring.

### 13.1 Maintain historical query-performance baselines

Periodically capture relevant metrics in a monitoring repository:

| Metric category | Information captured                               |
| --------------- | -------------------------------------------------- |
| Query identity  | Query hash, query ID, workload, application        |
| Latency         | Elapsed, queue, execution, lock and planning times |
| Data processing | Rows and blocks read, intermediate result sizes    |
| Memory pressure | Local and remote spill blocks                      |
| Distribution    | Data skew, time skew, redistribution indicators    |
| Physical design | Table size, sort key, distribution style           |
| Maintenance     | Statistics staleness, unsorted rows, deleted rows  |
| Infrastructure  | Compute capacity, CPU, I/O, concurrency            |
| Execution plan  | Plan nodes and join strategies                     |

Redshift monitoring history should not be treated as indefinite storage. Periodically exporting diagnostic information allows comparison against older healthy executions.

### 13.2 Implement performance regression alerts

Example operational thresholds:

| Condition                | Example alert                             |
| ------------------------ | ----------------------------------------- |
| Query latency            | More than 3× historical baseline          |
| Critical dashboard query | Exceeds 60-second SLA                     |
| Queue time               | Above 60 seconds for sustained periods    |
| Execution time           | More than 2× historical median            |
| CPU utilization          | Above 85% for 15 minutes                  |
| Statistics staleness     | Above 30 on a critical table              |
| Distribution skew        | `skew_rows` above 3                       |
| Remote disk spilling     | Material sustained increase               |
| Unsorted rows            | Above 20% with significant vacuum benefit |
| Join output              | Unexpected multiplication of rows         |

These are example thresholds, not universal Redshift recommendations. They should be tuned using workload behavior, business SLAs and historical baselines.

### 13.3 Automated monitoring architecture

[data-warehouse-diagram:rs-regression-monitoring]

Collect authorized SYS/plan and infrastructure evidence into a historical repository, compare comparable workloads against baselines and send configured alerts/dashboards. These are example architecture channels; no actual SNS/Slack message is sent here. Include failed/retried work, source/object changes and retention/collection coverage so a missing history row is not mistaken for no incident.

A production alert should include the query ID, previous baseline, current execution time, queue time, affected workload, spill information, relevant table details and likely diagnostic category.

I would also use Query Monitoring Rules to identify unusually expensive queries. Initially, rules should log suspicious behavior before introducing aggressive cancellation thresholds.

## 14. Interactive query regression diagnostic

The following simplified calculator demonstrates how the investigation changes depending on the source of latency.

[data-warehouse-diagram:rs-regression-diagnostic]

Worked heuristic inputs: previous **30 seconds**, current **1,200**, reported WLM queue **eight**, relation-lock wait **zero**, execution **1,190**. Regression = **40×**; queue/current = **0.67%**, execution/current = **99.17%**. The original widget’s plan-change/spill/scan-growth toggles had no recoverable selected state, so no definitive automatic verdict is inferred. Inspect actual plan, input and working-memory evidence. Timing categories can overlap; these ratios are separate diagnostics, not an exact stacked accounting chart.

## 15. Final troubleshooting decision matrix

| Observation                    | Likely root cause                          | Diagnostic source               | Corrective action                              |
| ------------------------------ | ------------------------------------------ | ------------------------------- | ---------------------------------------------- |
| High queue time                | WLM congestion                             | `SYS_QUERY_HISTORY`             | Workload isolation, scheduling or scaling      |
| High lock-wait time            | Blocking transaction                       | `SVV_TRANSACTIONS`              | Resolve transaction contention                 |
| Increased scan volume          | Data growth or poor pruning                | `SYS_QUERY_DETAIL`              | Optimize filtering and sort keys               |
| Execution plan changed         | Optimizer regression                       | `SYS_QUERY_EXPLAIN`             | Investigate statistics and physical design     |
| High `stats_off`               | Stale statistics                           | `SVV_TABLE_INFO`                | Targeted ANALYZE                               |
| High unsorted percentage       | Ineffective table sorting                  | `SVV_TABLE_INFO`                | Evaluate VACUUM and load patterns              |
| `DS_DIST_BOTH` on large inputs | Incompatible distribution                  | `EXPLAIN`                       | Optimize distribution strategy                 |
| Large broadcast input          | Poor join strategy or data growth          | Query plan and runtime metrics  | Refresh statistics or redesign join            |
| High local or remote spill     | Insufficient working memory                | `SYS_QUERY_DETAIL`              | Reduce intermediate data or allocate resources |
| One compute node saturated     | Data or processing skew                    | CloudWatch and query detail     | Redesign distribution or address hot keys      |
| All queries slow               | Shared workload or infrastructure pressure | CloudWatch                      | Identify contention and capacity requirements  |
| Only one query slow            | Query-specific issue                       | Query history and plan          | Optimize SQL, data and table design            |
| Increased remote reads         | Reduced local-cache effectiveness          | `SYS_QUERY_DETAIL`              | Investigate working-set and capacity changes   |
| Previous result-cache hit      | Non-equivalent benchmark                   | `SYS_QUERY_HISTORY`             | Compare uncached executions                    |
| Huge intermediate row count    | Join fan-out                               | Query detail and data profiling | Correct join grain and cardinality             |

## 16. Interview-ready answer

If I were answering this question in a senior data engineering interview, I would summarize my approach as follows:

> If a Redshift query that previously completed in 30 seconds suddenly takes 20 minutes, I would treat it as a performance regression and compare a known-good execution with the degraded execution.
>
> First, I would use `SYS_QUERY_HISTORY` to determine whether the additional latency comes from WLM queueing, lock contention, planning, compilation or actual execution. I would also verify that the previous execution was not simply served from the result cache.
>
> If execution time has increased, I would inspect `SYS_QUERY_DETAIL` and historical execution plans from `SYS_QUERY_EXPLAIN`. I would compare scan volumes, join cardinalities, redistribution operations, data skew and disk spilling.
>
> Next, I would use `SVV_TABLE_INFO` to investigate data growth, stale statistics, unsorted rows and distribution changes. If necessary, I would refresh statistics, optimize join conditions, improve filtering, correct data distribution or reduce intermediate result sizes.
>
> To distinguish an infrastructure problem from a SQL problem, I would examine whether unrelated queries are also affected and correlate the incident with CloudWatch CPU, network, storage and WLM metrics. I would also check for cluster resizing, maintenance, configuration changes and concurrent ETL workloads.
>
> Finally, I would validate the identified root cause through controlled testing, implement the least disruptive corrective action and establish automated performance regression alerts.

**The key principle:** Never optimize a query based solely on its total execution duration. First establish where the time is being spent, then identify why that part of the execution has changed. Optimize the SQL and data processing when they are responsible, and increase infrastructure capacity only when the evidence justifies it.

The SQL examples have not been executed against a live Redshift environment. Query IDs, diagnostic observations and remediation timings are illustrative.
