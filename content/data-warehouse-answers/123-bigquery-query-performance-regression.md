# A BigQuery query that previously took one minute now takes 30 minutes. How would you troubleshoot it?

A BigQuery query experiencing a **30× performance degradation** does not necessarily mean that the SQL query itself is inefficient. The problem could be related to data growth, partition pruning, execution plan changes, join cardinality, data skew, insufficient compute capacity, workload contention, or changes in the underlying infrastructure configuration.

As a Senior Data Engineer, I would approach this as a production performance regression incident rather than immediately rewriting the query or increasing the number of slots.

The first objective is to distinguish between three fundamental problems:

- **More data:** Is BigQuery reading more data than before?
- **More computation:** Is BigQuery performing more work on the same amount of data?
- **Less available capacity:** Is BigQuery performing approximately the same work but receiving fewer computational resources?

Once this distinction is established, identifying the root cause becomes significantly easier.

[data-warehouse-diagram:bq-regression-overview]

## 1. Overall troubleshooting approach

My investigation would use the following BigQuery tools:

| Tool                                       | Purpose                                   |
| ------------------------------------------ | ----------------------------------------- |
| `INFORMATION_SCHEMA.JOBS`                  | Historical job statistics                 |
| `INFORMATION_SCHEMA.JOBS_TIMELINE`         | Second-by-second resource utilization     |
| `INFORMATION_SCHEMA.PARTITIONS`            | Partition sizes and data growth           |
| `INFORMATION_SCHEMA.COLUMNS`               | Partitioning and clustering configuration |
| `INFORMATION_SCHEMA.RESERVATIONS_TIMELINE` | Historical reservation capacity           |
| `INFORMATION_SCHEMA.JOBS_BY_ORGANIZATION`  | Cross-project workload analysis           |
| Query Execution Graph                      | Stage-level execution analysis            |
| Query Performance Insights                 | Automated bottleneck identification       |
| Cloud Monitoring                           | Resource utilization and alerting         |
| Cloud Logging                              | Administrative and configuration changes  |
| Google Cloud Service Health                | Infrastructure incidents                  |

Compare historical job timing, input/work, stage graphs, runnable work, capacity and retries. Capture job IDs, parameters, data cut, location, identity and result correctness before testing a fix. [BigQuery slow-query troubleshooting](https://docs.cloud.google.com/bigquery/docs/troubleshoot-queries).

## 2. Compare the previous successful execution with the slow execution

Before changing anything, I would retrieve the job ID of a previous healthy execution and the job ID of the slow execution.

I would ideally compare several healthy executions against several slow executions rather than relying on a single historical run.

### 2.1 Retrieve historical job metrics

```sql
SELECT
    job_id,
    creation_time,
    start_time,
    end_time,
    user_email,
    state,
    error_result,
    job_type,
    statement_type,
    parent_job_id,
    priority,
    reservation_id,
    edition,
    cache_hit,

    TIMESTAMP_DIFF(
        start_time, creation_time, MILLISECOND
    ) / 1000.0 AS queue_seconds,

    TIMESTAMP_DIFF(
        end_time, start_time, MILLISECOND
    ) / 1000.0 AS execution_seconds,

    TIMESTAMP_DIFF(
        end_time, creation_time, MILLISECOND
    ) / 1000.0 AS total_seconds,

    total_bytes_processed / POW(1024, 3)
        AS processed_gib,

    total_bytes_billed / POW(1024, 3)
        AS billed_gib,

    total_slot_ms,

    SAFE_DIVIDE(
        total_slot_ms,
        TIMESTAMP_DIFF(
            end_time, start_time, MILLISECOND
        )
    ) AS average_slots,

    query_info.resource_warning,
    query_info.performance_insights,
    query

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 30 DAY
)
AND job_id IN (
    'previous_fast_job_id',
    'current_slow_job_id'
);
```

Run each metadata query in the matching processing location and project, with the necessary IAM permissions. The revised job comparison includes state, error and statement/parent identity: pending/running/failed jobs, cached jobs and parent SCRIPT jobs are not comparable completed uncached SELECT benchmarks. Use the same logical child query when a script is involved. Null or protected byte/stage statistics mean unknown, not zero; an empty lookup may mean scope/retention/IAM mismatch rather than absence of work.

### 2.2 Understand the important metrics

| Metric                  | Interpretation                             |
| ----------------------- | ------------------------------------------ |
| Queue time              | Time spent waiting before execution starts |
| Execution time          | Time between job start and completion      |
| Total time              | Queue time plus execution time             |
| Bytes processed         | Amount of input data processed             |
| Bytes billed            | Data volume used for on-demand billing     |
| Total slot milliseconds | Total computational slot time consumed     |
| Average slots           | Average slot consumption during execution  |
| Cache hit               | Whether cached query results were returned |
| Reservation ID          | Compute reservation used by the job        |
| Performance insights    | BigQuery-detected performance problems     |

The most important calculation is:

**Average consumed slots = total slot milliseconds / execution duration in milliseconds.**

For example, a query consuming 60,000,000 slot milliseconds over 60 seconds uses an average of 1,000 slots.

### 2.3 Interpret different regression patterns

Consider the following illustrative scenarios:

| Metric         | Healthy job | Scenario A | Scenario B | Scenario C |
| -------------- | ----------- | ---------- | ---------- | ---------- |
| Execution time | 60 s        | 1,800 s    | 1,800 s    | 1,800 s    |
| Data processed | 100 GiB     | 3,000 GiB  | 100 GiB    | 100 GiB    |
| Slot-ms        | 60 M        | 1,800 M    | 1,800 M    | 60 M       |
| Average slots  | 1,000       | 1,000      | 1,000      | 33         |

**Scenario A:** Input data increased by 30×. Investigate partition pruning, data growth and changes in table selection.

**Scenario B:** Input data remained unchanged, but computational work increased by 30×. Investigate joins, intermediate results, aggregations, UDFs and shuffle operations.

**Scenario C:** Input data and computational work remained approximately unchanged, but average slot consumption dropped dramatically. Investigate slot contention, reduced reservation capacity or limited execution parallelism.

### Three different causes of the same slowdown

[data-warehouse-diagram:bq-regression-patterns]

Against the healthy job: A reads thirty times the bytes and consumes thirty times the slot-ms at similar average consumption; B reads the same bytes but uses thirty times the slot-ms; C uses similar bytes/work but only one-thirtieth the average slots (approximately 0.0333 times).

These patterns are diagnostic indicators, not conclusive proof. For example, fewer average slots could also indicate a serial execution bottleneck rather than insufficient capacity.

### 2.4 Differentiate queueing from slow execution

A 30-minute query could have spent most of its time waiting to start.

[data-warehouse-diagram:bq-regression-queue]

Scenario 1 spends twenty-nine minutes waiting and one executing. Scenario 2 waits ten seconds and executes for twenty-nine minutes fifty seconds. Both total thirty minutes; creation-to-start time alone does not identify which scheduler/configuration caused the delay.

In Scenario 1, SQL optimization is unlikely to be the primary solution. I would investigate concurrency limits, query priorities and reservation configuration.

In Scenario 2, I would investigate execution stages, data volume and compute availability.

## 3. Has partition pruning stopped working?

Partition pruning is one of the first things I would investigate if the amount of data processed has increased significantly.

BigQuery uses partition pruning to exclude partitions that are irrelevant to a query.

Suppose we have an `orders` table with the following characteristics:

| Property              | Value        |
| --------------------- | ------------ |
| Total table size      | 30 TB        |
| Partition column      | `order_date` |
| Partition granularity | Daily        |
| Daily data volume     | 100 GB       |
| Total partitions      | 300          |

The orders examples assume one row per order at the intended business grain, additive order_amount values grouped by currency, and order_date/order_timestamp with agreed business-time semantics. Required fields include order_id, customer_id, order_date, order_timestamp, order_status, order_amount and currency. Customer versions contain customer_id, customer_segment, is_current, valid_from and nullable valid_to. Validate uniqueness and temporal intervals; no primary-key enforcement or data-quality preflight is implied by these snippets.

### 3.1 Efficient query with partition pruning

```sql
SELECT
    customer_id,
    currency,
    SUM(order_amount) AS total_amount
FROM `production.sales.orders`
WHERE order_date = DATE '2026-12-12'
  AND order_status = 'COMPLETED'
GROUP BY customer_id, currency;
```

An eligible one-day predicate allows BigQuery to eliminate the other 299 date partitions. The revised query also filters completed orders and keeps currencies separate.

### 3.2 Query without partition pruning

```sql
SELECT
    customer_id,
    currency,
    SUM(order_amount) AS total_amount
FROM `production.sales.orders`
WHERE order_status = 'COMPLETED'
GROUP BY customer_id, currency;
```

Both examples now select completed orders with the same customer/currency/amount projection, but the second asks for all dates. That is a **different historical scope**, not a semantically equivalent rewrite. It can read selected columns across all 300 partitions; after the later require_partition_filter guardrail it is an intentionally rejected anti-example. Do not narrow a required history window just to make a query faster.

### Impact of partition pruning

[data-warehouse-diagram:bq-regression-pruning]

The separate decimal-unit model has three hundred equal daily partitions: one hundred GB each gives thirty TB overall. A valid one-day requirement selects one of three hundred, a 99.6667% reduction in eligible partition volume before column projection, clustering and other work. These are not actual job byte estimates.

### 3.3 Common reasons partition pruning stops working

| Cause                           | Explanation                                                       |
| ------------------------------- | ----------------------------------------------------------------- |
| Missing partition filter        | A developer removed the date condition                            |
| Dynamic filter                  | The partition value depends on data from another table            |
| Incorrect column                | Query filters `created_at` instead of `order_date`                |
| Complex expression              | An unsupported expression prevents partition elimination          |
| View modification               | An underlying view no longer exposes a usable partition predicate |
| Table recreation                | An ETL pipeline recreated the table without partitioning          |
| Increased date range            | A report changed from one day to one year                         |
| Incorrect ingestion-time filter | Query filters business date instead of `_PARTITIONDATE`           |

For example, a dynamic expression like this may prevent pruning:

```sql
SELECT *
FROM `production.sales.orders`
WHERE order_date = (
    SELECT MAX(processing_date)
    FROM `production.control.pipeline_status`
);
```

Instead, I would retrieve the processing date separately and pass it as a query parameter.

```sql
SELECT *
FROM `production.sales.orders`
WHERE order_date = @processing_date;
```

Read the intended processing date from a validated control record, then bind a DATE parameter using the same published cut. A global MAX across unrelated/failed pipelines may select the wrong date. Some supported expressions can still prune; inspect actual behavior instead of banning every function. [Partition predicate guidance](https://docs.cloud.google.com/bigquery/docs/querying-partitioned-tables).

### 3.4 Verify table partitioning and clustering

```sql
SELECT
    table_name,
    column_name,
    data_type,
    is_partitioning_column,
    clustering_ordinal_position
FROM `production.sales.INFORMATION_SCHEMA.COLUMNS`
WHERE table_name = 'orders'
ORDER BY ordinal_position;
```

Representative configuration rows (the full example schema has additional fields):

| Column       | Partition column | Clustering position |
| ------------ | ---------------- | ------------------- |
| order_id     | NO               | NULL                |
| order_date   | YES              | NULL                |
| customer_id  | NO               | 1                   |
| order_status | NO               | 2                   |
| order_amount | NO               | NULL                |

If `order_date` is no longer a partitioning column, I would investigate recent table creation, migration or replacement operations.

### 3.5 Verify partition pruning using a dry run

A dry run validates a query and estimates the amount of data it would process without executing it.

```python
from google.cloud import bigquery

client = bigquery.Client(project="production")
sql = """
SELECT customer_id, currency, SUM(order_amount) AS total_amount
FROM `production.sales.orders`
WHERE order_date = DATE '2026-12-12'
  AND order_status = 'COMPLETED'
GROUP BY customer_id, currency
"""
job_config = bigquery.QueryJobConfig(dry_run=True, use_query_cache=False)
job = client.query(sql, job_config=job_config, location="US")
estimated_bytes = job.total_bytes_processed
if estimated_bytes is None:
    raise ValueError("Missing byte estimate; inspect the job before benchmarking")
print("Estimated GiB:", estimated_bytes / 1024**3)
```

I would perform a dry run for both the healthy SQL and the current SQL against the same current dataset.

Use identical parameters, projection and business semantics for a rewrite comparison. In this decimal-unit illustration one hundred GB is about 93.13 GiB and thirty TB about 27,939.68 GiB, matching the Python output unit. A much larger estimate on the same current data can indicate changed SQL/view scan scope; it is not proof of the root cause without inspecting the actual query. The repaired dry run rejects an unknown estimate and does not execute the query.

Dry-run estimates can be less precise for clustered tables because block pruning may only be determined during execution.

### 3.6 Prevent this problem in production

For large partitioned tables, I would enable mandatory partition filters.

```sql
ALTER TABLE `production.sales.orders`
SET OPTIONS (
    require_partition_filter = TRUE
);
```

This prevents queries from executing without an eligible partition filter.

However, it does not guarantee an inexpensive query. A filter covering 300 days could still scan 300 partitions.

Additional safeguards include maximum bytes billed where applicable, automated dry-run checks in CI/CD, SQL review, and alerts for unexpected increases in processed bytes.

## 4. Has the amount of scanned data increased?

Even when partition pruning works correctly, a query can become slower because the partitions themselves have grown.

For example, a company may have expanded into new markets, onboarded new tenants or started collecting more detailed event data.

### 4.1 Compare partition sizes

```sql
SELECT
    partition_id,
    SUM(total_rows) AS total_rows,
    ROUND(
        SUM(total_logical_bytes) / POW(1024, 3),
        2
    ) AS size_gib,
    MAX(last_modified_time) AS last_modified_time
FROM `production.sales.INFORMATION_SCHEMA.PARTITIONS`
WHERE table_name = 'orders'
GROUP BY partition_id
ORDER BY partition_id DESC
LIMIT 30;
```

Suppose we observe the following:

[data-warehouse-diagram:bq-regression-growth]

The supplied endpoints are one hundred GB/day previously and three TB/day now, a thirty-fold decimal-unit increase. No daily sample values were supplied for December 6–12, so the diagram shows the comparison rather than inventing a growth curve.

Here, the query is still reading one partition. However, that partition has grown approximately 30 times larger.

The root cause is data growth, not failed partition pruning.

PARTITIONS is current metadata. Summing by partition_id handles possible active/long-term storage-tier rows for the same ID; retain special null/unpartitioned identifiers. Persist dated snapshots to prove historical growth rather than inferring past sizes from this view alone. [Partition metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-partitions).

### 4.2 Investigate the reason behind data growth

I would examine whether:

- An ingestion pipeline is accidentally inserting duplicate records.
- A CDC pipeline has replayed historical events.
- A backfill has written historical data into today's ingestion-time partition.
- A source application has started generating significantly more events.
- A new tenant or data source has been onboarded.
- A schema change has introduced large JSON, STRING or repeated fields.
- A query now selects additional columns through `SELECT *`.

### 4.3 Check for duplicate records

```sql
SELECT
    COUNT(*) AS total_records,
    APPROX_COUNT_DISTINCT(order_id) AS distinct_orders
FROM `production.sales.orders`
WHERE order_date = DATE '2026-12-12';
```

Example:

| Metric                         | Value       |
| ------------------------------ | ----------- |
| Total records                  | 300 million |
| Approximate distinct orders    | 10 million  |
| Approximate duplication factor | 30×         |

This suggests an ingestion or data-quality problem if the expected table grain is one row per order.

I would follow up with an exact duplicate check on the relevant business keys before concluding that the pipeline introduced duplicates.

[data-warehouse-diagram:bq-regression-duplicates]

### 4.4 Remediation

| Root cause                      | Solution                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| Duplicate ingestion             | Correct ingestion idempotency and deduplicate affected partitions                          |
| Genuine business growth         | Increase processing capacity or redesign transformations                                   |
| Excessive historical scans      | Introduce incremental processing                                                           |
| Large columns                   | Use column projection                                                                      |
| Repeated dashboard aggregations | Create aggregate tables or materialized views                                              |
| Tenant-specific queries         | Consider clustering by tenant identifier                                                   |
| Oversized daily partitions      | Evaluate finer-grained partitioning if compatible with query patterns and partition limits |

In production, I would periodically capture partition metadata into a monitoring table. The current `PARTITIONS` view alone cannot reconstruct the full historical evolution of partition sizes.

## 5. Has the query execution plan changed?

BigQuery uses a distributed query execution engine that converts SQL into a graph of stages and operations.

The optimizer may generate different execution plans even when the SQL text remains unchanged.

Possible causes include changes in data distribution, table sizes, underlying views, available optimization opportunities and runtime execution conditions.

### 5.1 Compare the execution graphs

In the Google Cloud console:

**BigQuery → Job history → Select query → Execution graph**

I would open both the healthy and slow executions and compare their stages.

[data-warehouse-diagram:bq-regression-plans]

The source describes a sixty-second healthy plan and a thirty-minute slow plan, potentially changing from a small-dimension join to larger redistribution. Verify the actual chosen operators; dimension growth alone does not prove a strategy change.

### 5.2 Retrieve stage-level statistics using SQL

```sql
SELECT
    j.job_id,
    s.id AS stage_id,
    s.name AS stage_name,

    (s.end_ms - s.start_ms) / 1000.0
        AS stage_duration_seconds,

    s.slot_ms,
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

    s.parallel_inputs,
    s.completed_parallel_inputs,

    s.wait_ratio_avg,
    s.wait_ratio_max,
    s.compute_ratio_avg,
    s.compute_ratio_max

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT j
CROSS JOIN UNNEST(j.job_stages) AS s

WHERE j.creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 30 DAY
)
AND j.job_id IN (
    'previous_fast_job_id',
    'current_slow_job_id'
)
ORDER BY j.job_id, stage_duration_seconds DESC;
```

The Jobs API also exposes statistics.query.queryPlan. Read stage timing/resource fields from the actual jobs; no output can also reflect unavailable/protected stage details, not an empty execution.

### 5.3 Important stage-level metrics

| Metric                         | What it helps identify                 |
| ------------------------------ | -------------------------------------- |
| Stage duration                 | Long-running stages                    |
| Stage slot-ms                  | Computationally expensive stages       |
| Records read                   | Increased input cardinality            |
| Records written                | Intermediate result expansion          |
| Shuffle output bytes           | Data redistribution overhead           |
| Shuffle spilled bytes          | Shuffle data spilled to disk           |
| Average vs maximum worker time | Potential skew or stragglers           |
| Wait ratio                     | Workers waiting to be scheduled        |
| Parallel inputs                | Available units of parallelizable work |

Stages can change while execution is running, including repartition/coalesce work. Inspect records, shuffle, waits and worker imbalance with the graph/API rather than inferring an immutable physical plan from SQL text. [Query-plan interpretation](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation).

### 5.4 Example execution-stage comparison

| Stage          | Previous duration | Current duration |
| -------------- | ----------------- | ---------------- |
| Scan orders    | 15 s              | 20 s             |
| Scan customers | 5 s               | 40 s             |
| Shuffle        | 5 s               | 300 s            |
| Join           | 20 s              | 1,200 s          |
| Aggregate      | 15 s              | 240 s            |

[data-warehouse-diagram:bq-regression-stages]

The join is clearly the primary candidate for investigation.

In real execution plans, stages can overlap, so individual stage durations should not simply be added together to calculate total query runtime. I would examine the critical execution path as well as total resource consumption.

## 6. Is a join generating excessive shuffle data?

A query can process the same amount of input data as before but produce significantly more intermediate data.

This is particularly common in distributed joins.

### 6.1 How shuffle works in BigQuery

When two large tables are joined, BigQuery may redistribute their records across workers using the join key.

Records with matching keys are routed to the appropriate workers so that the join can be performed locally.

Distributed hash join: both inputs can require redistribution across workers.

[data-warehouse-diagram:bq-regression-shuffle]

Redistribution and intermediate data can consume substantial shuffle resources. Insufficient shuffle quota, disk spill and high-cardinality output are related diagnostic signals, not identical measurements or guaranteed outcomes. [Shuffle and join insights](https://docs.cloud.google.com/bigquery/docs/query-insights).

### 6.2 High-cardinality or exploding joins

Consider this query:

```sql
SELECT
    o.order_id,
    o.customer_id,
    c.customer_segment
FROM `production.sales.orders` o
JOIN `production.sales.customers` c
    ON o.customer_id = c.customer_id
WHERE o.order_date = DATE '2026-12-12';
```

Originally, the customers table contained exactly one row per customer.

However, a recent pipeline change introduced multiple historical versions of each customer.

| Table                    | Previous state   | Current state    |
| ------------------------ | ---------------- | ---------------- |
| Orders                   | 100 million rows | 100 million rows |
| Customer records per key | 1                | 50               |
| Potential joined rows    | 100 million      | 5 billion        |

The join now generates 50 times more intermediate records for keys with 50 matching versions.

This can happen even if the dimension table is relatively small in terms of scanned bytes.

### 6.3 Why many-to-many joins are dangerous

[data-warehouse-diagram:bq-regression-explosion]

For one matching non-null key, one thousand left rows plus fifty right rows means 1,050 input rows but fifty thousand inner-join output rows. With one hundred million orders and fifty matching dimension versions per order, the potential output is five billion rows.

For an inner equijoin, the output cardinality can be expressed as:

**Inner-join output rows = sum over matching keys of (left rows for key × right rows for key).**

Where `L_k` and `R_k` are the numbers of records associated with key `k` on the left and right sides.

### 6.4 Identify duplicate join keys

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM `production.sales.customers`
GROUP BY customer_id
HAVING COUNT(*) > 1
ORDER BY record_count DESC
LIMIT 100;
```

For a dimension expected to have one record per customer, duplicate keys are a data-quality issue.

For an SCD Type 2 dimension, however, duplicate business keys are expected. The issue would be an incorrect join condition.

### 6.5 Fix an incorrect SCD Type 2 join

If we only require the current customer version:

```sql
SELECT
    o.order_id,
    o.customer_id,
    c.customer_segment
FROM `production.sales.orders` o
JOIN `production.sales.customers` c
    ON o.customer_id = c.customer_id
    AND c.is_current = TRUE
WHERE o.order_date = DATE '2026-12-12';
```

If historical accuracy is required:

```sql
SELECT
    o.order_id,
    o.customer_id,
    c.customer_segment
FROM `production.sales.orders` o
JOIN `production.sales.customers` c
    ON o.customer_id = c.customer_id
    AND o.order_timestamp >= c.valid_from
    AND (c.valid_to IS NULL OR o.order_timestamp < c.valid_to)
WHERE o.order_date = DATE '2026-12-12';
```

The revised historical join uses a half-open interval [valid_from, valid_to), treating a null valid_to as open-ended. Require non-null valid_from, comparable timestamps, at most one current row and no overlapping intervals for each customer. The inner joins intentionally omit unmatched orders; choose an explicit unknown-member/LEFT JOIN policy when those must be retained. Current-segment and historical-segment answers are different business questions.

Using `DISTINCT` after an exploding join is generally not a good solution because BigQuery has already performed the expensive join, and the deduplication could hide an underlying correctness problem.

[data-warehouse-diagram:bq-regression-scd]

### 6.6 Reduce shuffle by aggregating before joining

Suppose the requirement is to calculate total revenue by customer segment.

An inefficient approach may join every individual order and aggregate afterward.

```sql
SELECT
    c.customer_segment,
    o.currency,
    SUM(o.order_amount) AS revenue
FROM `production.sales.orders` o
JOIN `production.sales.customers` c
    ON o.customer_id = c.customer_id
WHERE o.order_date = DATE '2026-12-12'
    AND c.is_current = TRUE
GROUP BY c.customer_segment, o.currency;
```

An alternative is to aggregate orders at customer level before joining:

```sql
WITH customer_revenue AS (
    SELECT
        customer_id,
        currency,
        SUM(order_amount) AS revenue
    FROM `production.sales.orders`
    WHERE order_date = DATE '2026-12-12'
    GROUP BY customer_id, currency
)
SELECT
    c.customer_segment,
    r.currency,
    SUM(r.revenue) AS revenue
FROM customer_revenue r
JOIN `production.sales.customers` c
    ON r.customer_id = c.customer_id
    AND c.is_current = TRUE
GROUP BY c.customer_segment, r.currency;
```

Both revised aggregations keep currency and apply the same current-dimension inner join, with exactly one current row per customer. Under those assumptions they preserve the intended totals; an as-of historical segment requires a different grain and temporal join. The revenue alias is illustrative and does not define recognized accounting revenue.

If 100 million orders belong to one million customers, the number of rows entering the join could potentially be reduced by 99%.

[data-warehouse-diagram:bq-regression-preaggregate]

One hundred million fact rows becoming one million customer/currency groups is a 99% fact-side row reduction in this model. One million customers does not guarantee one million groups when customers transact in several currencies.

The trade-off is that the pre-aggregation itself may require shuffle. I would benchmark total shuffle, slot consumption and execution time rather than assume the rewritten query is always faster.

## 7. Is data skew causing the query to run slowly?

Data skew occurs when certain join keys contain significantly more records than other keys.

Even if hundreds of slots are available, a disproportionately expensive partition or a small number of straggling tasks can determine the completion time.

### Balanced distribution versus data skew

[data-warehouse-diagram:bq-regression-skew]

The separate five-worker illustration assigns one hundred million records evenly at twenty million each, or ninety million to one hot worker and ten million collectively to the others. The key-frequency table below is another example with a seventy-percent UNKNOWN key; it is not the same distribution.

### 7.1 Detect skewed keys

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count,
    ROUND(
        100.0 * COUNT(*) / SUM(COUNT(*)) OVER (),
        2
    ) AS percentage_of_records
FROM `production.sales.orders`
WHERE order_date = DATE '2026-12-12'
GROUP BY customer_id
ORDER BY record_count DESC
LIMIT 20;
```

Example:

| Customer ID | Records    | Percentage |
| ----------- | ---------- | ---------- |
| UNKNOWN     | 70,000,000 | 70%        |
| C1001       | 2,000,000  | 2%         |
| C1002       | 1,000,000  | 1%         |
| C1003       | 500,000    | 0.5%       |

A recent data-quality change may have assigned millions of missing customer IDs to the same placeholder value, `UNKNOWN`.

If the placeholder participates in the join, it can create a hot key and potentially a many-to-many explosion.

### 7.2 Detect skew in the execution plan

I would look for the following indicators:

| Indicator                                            | Interpretation                      |
| ---------------------------------------------------- | ----------------------------------- |
| Maximum worker compute time much higher than average | Potential straggler or skew         |
| Partition skew performance insight                   | Uneven distribution detected        |
| Repartitioning stages                                | Runtime redistribution is occurring |
| Many workers finish while a few remain active        | Uneven processing workload          |
| Low slot utilization near query completion           | Limited remaining parallelism       |

BigQuery can dynamically redistribute data to mitigate skew, but not all skew-related workloads can be eliminated automatically.

### 7.3 Resolve data skew

Depending on the cause, I would consider correcting invalid join keys, handling hot keys separately, pre-aggregating records, deduplicating dimensions, changing the logical join design, or using selective key salting for particularly problematic joins.

Key salting distributes records associated with a hot key across multiple buckets. However, it increases query complexity and may require replication of matching records from the other side of the join.

I would treat salting as an advanced optimization after investigating simpler alternatives.

Adding more slots is not necessarily effective when the bottleneck is insufficient parallelism rather than insufficient capacity.

## 8. Is there insufficient slot capacity?

A BigQuery slot is a unit of computational capacity used to execute query tasks. It represents an abstraction of compute, memory and I/O resources.

If a query requires substantial parallel processing but cannot obtain sufficient slots, its execution time can increase dramatically.

### 8.1 Understand the relationship between slots and execution time

Consider a query requiring 60 million slot milliseconds.

[data-warehouse-diagram:bq-regression-capacity]

The simple fixed-work model divides sixty million slot-ms by average consumed slots. At one thousand average slots this is sixty seconds; at one hundred it is six hundred seconds; at 33.3333 it is eighteen hundred seconds. Average consumed slots is measured work/time, not a guaranteed allocation or a complete performance model.

Real BigQuery queries do not necessarily scale linearly because of dependencies, shuffle, skew, I/O and serial operations.

| Average slots | Approximate execution time |
| ------------- | -------------------------- |
| 2,000         | 30 seconds                 |
| 1,000         | 1 minute                   |
| 500           | 2 minutes                  |
| 100           | 10 minutes                 |
| 50            | 20 minutes                 |
| 33.3          | 30 minutes                 |

This demonstrates how the same computational workload could experience a 30× slowdown without any SQL or data changes.

### 8.2 Analyze slot contention using JOBS_TIMELINE

`INFORMATION_SCHEMA.JOBS_TIMELINE` provides one row per second of job execution.

Important columns include:

| Column                            | Description                                     |
| --------------------------------- | ----------------------------------------------- |
| `period_start`                    | Start of the one-second interval                |
| `period_slot_ms`                  | Slot milliseconds consumed during that interval |
| `period_estimated_runnable_units` | Work units ready for execution                  |
| `period_shuffle_ram_usage_ratio`  | Shuffle resource utilization ratio              |
| `reservation_id`                  | Reservation associated with the job             |

```sql
SELECT
    job_id,
    COUNT(*) AS execution_periods,
    COUNTIF(period_slot_ms IS NULL) AS unknown_slot_periods,
    COUNTIF(period_estimated_runnable_units IS NULL) AS unknown_runnable_periods,

    ROUND(
        AVG(period_slot_ms) / 1000,
        2
    ) AS average_slots,

    ROUND(
        MAX(period_slot_ms) / 1000,
        2
    ) AS peak_one_second_average_slots,

    ROUND(
        100.0 * SAFE_DIVIDE(
            COUNTIF(period_estimated_runnable_units > 0),
            COUNTIF(period_estimated_runnable_units IS NOT NULL)
        ),
        2
    ) AS runnable_wait_percentage,

    AVG(period_estimated_runnable_units)
        AS average_runnable_units,

    MAX(period_estimated_runnable_units)
        AS max_runnable_units,

    MAX(period_shuffle_ram_usage_ratio)
        AS peak_shuffle_usage_ratio

FROM `region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_PROJECT

WHERE job_creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 7 DAY
)
AND job_id IN (
    'previous_fast_job_id',
    'current_slow_job_id'
)
AND state = 'RUNNING'

GROUP BY job_id;
```

### 8.3 Interpret the results

| Metric                           | Healthy job | Slow job |
| -------------------------------- | ----------- | -------- |
| Average slots                    | 1,000       | 33       |
| Peak slots                       | 1,800       | 100      |
| Time with runnable units waiting | 3%          | 96%      |
| Maximum runnable units           | 150         | 2,500    |
| Execution time                   | 60 s        | 1,800 s  |

This is strong evidence of slot contention.

The query had work ready to execute during most of its runtime but was unable to obtain sufficient resources.

A high fraction of observed execution seconds with runnable work supports a capacity-contention hypothesis. Missing runnable/slot samples must remain unknown; the revised query reports their counts and computes the percentage over known runnable samples. period_shuffle_ram_usage_ratio is zero for an autoscaling reservation with zero baseline, so zero is not general proof of no shuffle pressure. [Timeline fields and runnable-work diagnosis](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs-timeline).

However, runnable units are not an exact measurement of how many additional slots must be purchased.

[data-warehouse-diagram:bq-regression-contention]

### 8.4 Visualize slot consumption over time

```sql
SELECT
    TIMESTAMP_TRUNC(period_start, MINUTE)
        AS execution_minute,

    COUNT(*) AS observed_running_seconds,
    COUNTIF(period_slot_ms IS NULL) AS unknown_slot_periods,
    AVG(period_slot_ms) / 1000.0 AS average_slots_over_known_seconds,

    SUM(period_slot_ms) / 60000.0
        AS average_slots_over_full_calendar_minute,

    MAX(period_estimated_runnable_units)
        AS peak_runnable_units

FROM `region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_PROJECT

WHERE job_creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 1 DAY
)
AND job_id = 'current_slow_job_id'
AND state = 'RUNNING'

GROUP BY execution_minute
ORDER BY execution_minute;
```

### Allocated slots versus outstanding work

[data-warehouse-diagram:bq-regression-demand]

There are no supplied sampled values for the thirty-minute plot. The revised SQL shows both a full sixty-second calendar-bucket average and an average across the known observed RUNNING seconds; partial boundary minutes have different denominators. Neither is an instantaneous peak or allocated-capacity gauge.

### 8.5 Differentiate capacity problems from parallelism problems

| Situation                       | Slot consumption | Runnable units | Likely cause                    |
| ------------------------------- | ---------------- | -------------- | ------------------------------- |
| High demand, low allocation     | Low              | High           | Slot contention                 |
| Low demand, low allocation      | Low              | Low            | Limited parallelism             |
| High allocation, long execution | High             | Variable       | Expensive computation           |
| Low allocation near completion  | Low              | Low            | Stragglers or serial operations |
| High shuffle spilling           | Variable         | Variable       | Shuffle pressure                |

This distinction is critical because increasing reservation capacity only helps when additional capacity can actually be utilized.

### 8.6 How would I resolve insufficient capacity?

Depending on the pricing model and workload requirements, I would consider:

- Increasing baseline reservation capacity.
- Increasing the maximum capacity available through autoscaling.
- Reviewing reservation scaling mode and idle-slot sharing.
- Scheduling expensive batch jobs outside interactive reporting hours.
- Reducing unnecessary concurrent executions.
- Optimizing resource-intensive SQL queries.
- Moving critical workloads into dedicated reservations.
- Evaluating capacity-based pricing for workloads that require predictable performance.

I would validate the effectiveness and additional cost of any capacity change before making it permanent.

## 9. Is another workload competing for the same reservation?

This is one of the most common scenarios in a shared enterprise data warehouse.

Suppose BI dashboards, ETL transformations, ad hoc analytics and historical backfills all use the same reservation.

### 9.1 Example production environment

### Shared BigQuery reservation

[data-warehouse-diagram:bq-regression-shared]

The sample observed workload allocation is one hundred BI slots, four hundred ETL slots and fifteen hundred backfill slots, totaling two thousand. This is a workload-level observation, not a scheduling guarantee or the allocation of the single affected query.

Previously, the BI query obtained sufficient slots because the reservation was relatively idle.

Today, a historical backfill is consuming a large share of the reservation's resources.

The BI query has not changed, but its performance has deteriorated.

### 9.2 Identify concurrent jobs in the same reservation

I would use an organization-level view because multiple projects can be assigned to the same reservation.

```sql
WITH target_job AS (
    SELECT
        project_id,
        job_id,
        start_time,
        COALESCE(
            end_time,
            CURRENT_TIMESTAMP()
        ) AS end_time,
        reservation_id
    FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
    WHERE creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND job_id = 'current_slow_job_id'
)

SELECT
    j.project_id,
    j.job_id,
    j.user_email,
    j.job_type,
    j.statement_type,
    j.reservation_id,
    j.start_time,
    j.end_time,
    j.total_slot_ms,

    j.total_slot_ms / 3600000.0
        AS total_slot_hours,

    j.labels

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_ORGANIZATION j
CROSS JOIN target_job t

WHERE j.creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 8 DAY
)
AND j.reservation_id = t.reservation_id
AND j.start_time < t.end_time
AND COALESCE(
    j.end_time,
    CURRENT_TIMESTAMP()
) > t.start_time

AND NOT (
    j.project_id = t.project_id
    AND j.job_id = t.job_id
)

AND (
    j.statement_type != 'SCRIPT'
    OR j.statement_type IS NULL
)

ORDER BY total_slot_ms DESC;
```

This bounded search finds jobs overlapping the target interval in the same non-null reservation, excluding the target itself and parent SCRIPT rows. Confirm the target resolves uniquely to the intended project/job and has a start time; a pending target, missing row or NULL reservation does not produce a useful reservation equality cohort. On-demand or reassigned workloads need separate analysis.

The reported whole-job slot-hours can extend outside the overlap and can be partial for running jobs. The timeline query below restricts second buckets to the target interval, includes the target workload in the reservation-wide total and excludes parent SCRIPT rows. Its first/last buckets have up to a second of boundary imprecision; it is not a subsecond attribution or billed capacity. Both examples have explicit bounded creation-time lookbacks: check for older overlapping jobs before claiming complete coverage.

### 9.3 Calculate resource consumption during the affected interval

```sql
WITH target_job AS (
    SELECT
        project_id,
        job_id,
        start_time,
        COALESCE(
            end_time,
            CURRENT_TIMESTAMP()
        ) AS end_time,
        reservation_id
    FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
    WHERE creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND job_id = 'current_slow_job_id'
)

SELECT
    j.project_id,
    j.user_email,
    COUNTIF(j.period_slot_ms IS NULL) AS unknown_slot_periods,

    COUNT(DISTINCT j.job_id)
        AS overlapping_jobs,

    ROUND(
        SUM(j.period_slot_ms) / 3600000.0,
        2
    ) AS overlapping_slot_hours

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_ORGANIZATION j
CROSS JOIN target_job t

WHERE j.job_creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 8 DAY
)
AND j.period_start >= TIMESTAMP_TRUNC(
    t.start_time, SECOND
)
AND j.period_start < t.end_time
AND j.reservation_id = t.reservation_id

AND (
    j.statement_type != 'SCRIPT'
    OR j.statement_type IS NULL
)

GROUP BY
    j.project_id,
    j.user_email

ORDER BY overlapping_slot_hours DESC;
```

Example result:

| Project        | Workload              | Slot hours during incident |
| -------------- | --------------------- | -------------------------- |
| historical-etl | Historical backfill   | 750                        |
| production-etl | Daily transformations | 200                        |
| analytics-bi   | Dashboard queries     | 50                         |

### Resource consumption during the incident

[data-warehouse-diagram:bq-regression-incident-share]

The example totals one thousand slot-hours: seven hundred fifty backfill (75%), two hundred ETL (20%) and fifty BI (5%). If measured over the example thirty-minute interval, this corresponds to two thousand average consumed slots across the reservation, while the affected query receives only part of the BI share.

This provides evidence that the backfill is a major competing workload, although resource consumption alone does not prove it caused the regression.

I would also correlate the BI query's runnable units, wait times and execution speed with the backfill's execution window.

### 9.4 Check historical reservation capacity

From the reservation administration project:

```sql
SELECT
    period_start,
    reservation_name,
    reservation_id,
    slot_capacity AS baseline_slots,
    slots_assigned,
    slots_max_assigned,
    max_slots,
    scaling_mode,
    period_autoscale_slot_seconds
FROM
    `reservation-admin`.`region-us`
        .INFORMATION_SCHEMA.RESERVATIONS_TIMELINE
WHERE period_start >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 24 HOUR
)
AND reservation_name = 'shared-reservation'
ORDER BY period_start DESC;
```

I would investigate whether the baseline capacity was reduced, autoscaling limits changed, reservation assignments modified, idle slots became unavailable or workloads were reassigned.

The reservation timeline exposes minute rows and per_second_details. Unchanged non-autoscale minutes can have an empty details array, so an unconditional CROSS JOIN UNNEST would drop valid capacity history. The minute query below preserves those rows. max_slots is a configured ceiling, not consumed slots; period_autoscale_slot_seconds is a minute autoscale charge-related quantity, not the same unit as instantaneous slots. [Reservation timeline schema](https://docs.cloud.google.com/bigquery/docs/information-schema-reservation-timeline).

### 9.5 Resolve the problem through workload isolation

Instead of allowing all workloads to compete inside a single reservation, I would separate workloads according to their performance requirements.

### Recommended workload isolation architecture

Example allocation of the same 2,000 baseline slots across three independent workload reservations.

| Reservation          | Baseline slots | Priority                      |
| -------------------- | -------------- | ----------------------------- |
| BI reservation       | 500            | Critical interactive queries  |
| ETL reservation      | 1,000          | Production transformation SLA |
| Backfill reservation | 500            | Flexible completion time      |

Each reservation can have separate capacity and autoscaling configurations, subject to its edition and scaling settings.

The trade-off is that strict isolation improves predictability but may reduce overall resource utilization. Idle-slot sharing can improve utilization when appropriate, while dedicated baseline capacity protects critical workloads.

[data-warehouse-diagram:bq-regression-isolation]

## 10. Use BigQuery Query Performance Insights

BigQuery automatically identifies several common performance issues and exposes them through Query Performance Insights.

These insights are available in the execution graph and the `query_info.performance_insights` field.

### 10.1 Retrieve performance insights

```sql
SELECT
    job_id,
    creation_time,
    query_info.resource_warning,

    query_info.performance_insights
        .avg_previous_execution_ms,

    query_info.performance_insights
        .stage_performance_standalone_insights,

    query_info.performance_insights
        .stage_performance_change_insights

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 7 DAY
)
AND job_id = 'current_slow_job_id';
```

### 10.2 Important performance insights

| Insight                    | Meaning                                           | Potential solution                           |
| -------------------------- | ------------------------------------------------- | -------------------------------------------- |
| Slot contention            | Insufficient slots for ready work                 | Increase capacity or isolate workloads       |
| Insufficient shuffle quota | Insufficient shuffle resources                    | Reduce intermediate data or improve capacity |
| High-cardinality joins     | Join produces excessive output rows               | Correct join conditions or pre-aggregate     |
| Partition skew             | Uneven distribution of work                       | Investigate hot keys                         |
| Input data change          | Stage reads more records than previous runs       | Investigate data growth                      |
| BI Engine reasons          | BI Engine acceleration was limited or unavailable | Review acceleration eligibility and capacity |

Insights narrow the search but are neither exhaustive nor proof of causation. Check the actual structured arrays/flags and corroborate them with job/stage evidence; their absence or an empty stage expansion does not establish healthy performance. [Performance insight interpretation](https://docs.cloud.google.com/bigquery/docs/query-insights).

### 10.3 Detect jobs with specific performance issues

```sql
SELECT
    j.job_id,
    j.creation_time,
    j.reservation_id,

    i.stage_id,
    i.slot_contention,
    i.insufficient_shuffle_quota,
    i.high_cardinality_joins,
    i.partition_skew,
    i.bi_engine_reasons

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT j

CROSS JOIN UNNEST(
    j.query_info.performance_insights
        .stage_performance_standalone_insights
) AS i

WHERE j.creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 1 DAY
)
AND j.job_id = 'current_slow_job_id';
```

This helps identify which execution stage is associated with each performance warning.

[data-warehouse-diagram:bq-regression-insights]

## 11. Investigate other potential causes

Not every performance regression can be attributed to partitioning, joins or slots.

### 11.1 Was the previous query served from the result cache?

If the previous execution used cached results but the current execution did not, the two runs are not directly comparable.

```sql
SELECT
    job_id,
    cache_hit,
    total_bytes_processed,
    total_slot_ms,
    TIMESTAMP_DIFF(
        end_time, start_time, MILLISECOND
    ) / 1000.0 AS execution_seconds
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 7 DAY
)
AND job_id IN (
    'previous_fast_job_id',
    'current_slow_job_id'
);
```

During benchmarking, I would disable query result caching.

```python
from google.cloud import bigquery

# Configuration snippet; apply it to the intended controlled benchmark query.
job_config = bigquery.QueryJobConfig(use_query_cache=False)
```

Disabling the query result cache does not necessarily disable every internal caching or acceleration mechanism.

[data-warehouse-diagram:bq-regression-cache]

### 11.2 Has the underlying view changed?

Consider:

```sql
SELECT *
FROM `production.reporting.customer_summary`;
```

The application SQL may remain unchanged while the view definition introduces additional joins, aggregations or historical data processing.

I would inspect the current definition:

```sql
SELECT
    table_name,
    view_definition
FROM `production.reporting.INFORMATION_SCHEMA.VIEWS`
WHERE table_name = 'customer_summary';
```

I would compare it against previous definitions stored in Git, deployment artifacts or audit logs.

[data-warehouse-diagram:bq-regression-view]

### 11.3 Other causes and diagnostic approaches

| Potential cause                    | Investigation                                                |
| ---------------------------------- | ------------------------------------------------------------ |
| Materialized view no longer used   | Inspect materialized view statistics and rejection reasons   |
| BI Engine acceleration unavailable | Compare BI Engine statistics                                 |
| Clustering effectiveness reduced   | Compare filter patterns and actual bytes processed           |
| Global `ORDER BY`                  | Investigate sorting stages and limited parallelism           |
| Large window operations            | Examine repartitioning and sorting requirements              |
| Expensive JavaScript UDF           | Inspect compute-intensive stages                             |
| External table performance         | Investigate file layout, object storage and metadata caching |
| Federated database query           | Inspect source database load and network latency             |
| CDC runtime merge                  | Examine `max_staleness` and CDC apply watermark              |
| Internal retries                   | Compare job statistics and final execution-attempt duration  |
| DML concurrency                    | Investigate pending mutations and transaction conflicts      |
| Large result set                   | Check destination writes and client-side result retrieval    |
| Infrastructure incident            | Check Google Cloud Service Health                            |

For configuration changes, I would use Cloud Audit Logs to investigate activities related to table replacement, view updates, reservation modifications, assignment changes and pipeline deployments.

## 12. How would you systematically isolate the root cause?

My approach would be to perform controlled experiments, changing one variable at a time.

### Step 1: Establish a historical baseline

Identify previous healthy runs using the query hash.

```sql
WITH target AS (
    SELECT
        query_info.query_hashes.normalized_literals
            AS query_hash
    FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
    WHERE creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND job_id = 'current_slow_job_id'
)

SELECT
    DATE(creation_time) AS execution_date,

    COUNT(*) AS executions,
    COUNTIF(total_bytes_processed IS NULL) AS unknown_byte_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    APPROX_QUANTILES(
        TIMESTAMP_DIFF(
            end_time, start_time, MILLISECOND
        ) / 1000.0,
        100
    )[OFFSET(50)] AS p50_execution_seconds,

    APPROX_QUANTILES(
        TIMESTAMP_DIFF(
            end_time, start_time, MILLISECOND
        ) / 1000.0,
        100
    )[OFFSET(95)] AS p95_execution_seconds,

    AVG(total_bytes_processed) / POW(1024, 3)
        AS average_processed_gib,

    AVG(total_slot_ms)
        AS average_slot_ms

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
CROSS JOIN target

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 30 DAY
)
AND query_info.query_hashes.normalized_literals
    = target.query_hash

AND job_type = 'QUERY'
AND state = 'DONE'
AND error_result IS NULL
AND cache_hit = FALSE
AND statement_type IS DISTINCT FROM 'SCRIPT'

GROUP BY execution_date
ORDER BY execution_date;
```

The normalized query hash helps identify structurally similar queries even when literal values or parameter values differ.

A normalized hash may change with view/schema changes and is missing for some jobs, including cache hits. It can also group different parameter values: comparable baselines need the intended data volume, authorization and job configuration. An absent/null target hash or no matching cohort requires a labels/pipeline-history fallback, not a conclusion that there were no previous runs. The revised query keeps unknown statement types and exposes missing byte/slot metrics. [Job history and query hashes](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs).

### Step 2: Identify exactly when the regression started

### Historical query performance

[data-warehouse-diagram:bq-regression-change-point]

The supplied example identifies December 10 as the hypothetical onset, but gives no dated sample values. Review actual healthy/slow cohorts and change records at that point; no time-series measurements are invented here.

Once the regression timestamp is known, I would correlate it with deployment history, data-volume changes, scheduled workloads, reservation changes and source-system incidents.

### Step 3: Compare old and new query against old and new data

This is one of the most effective isolation techniques.

Where historical data is still accessible through BigQuery Time Travel or retained table snapshots, I can compare executions using different combinations.

| Experiment | SQL version | Data version |
| ---------- | ----------- | ------------ |
| A          | Old SQL     | Old data     |
| B          | Old SQL     | Current data |
| C          | Current SQL | Old data     |
| D          | Current SQL | Current data |

All experiments should use comparable compute capacity, query parameters and cache settings.

Possible observations:

| Experiment                | SQL regression | Data regression |
| ------------------------- | -------------- | --------------- |
| A — Old SQL, old data     | 1 min          | 1 min           |
| B — Old SQL, current data | 1 min          | 30 min          |
| C — New SQL, old data     | 30 min         | 1 min           |
| D — New SQL, current data | 30 min         | 30 min          |

In the first scenario, the SQL change is responsible.

In the second scenario, the data change is responsible.

If only experiment D is slow, the regression may be caused by an interaction between the new SQL and new data.

[data-warehouse-diagram:bq-regression-experiments]

For native BigQuery tables, historical data can be accessed using:

```sql
SELECT
    customer_id,
    currency,
    SUM(order_amount) AS total_amount
FROM `production.sales.orders`
FOR SYSTEM_TIME AS OF
    TIMESTAMP '2026-12-09 10:00:00 UTC'
WHERE order_date = DATE '2026-12-08'
GROUP BY customer_id, currency;
```

The December-9 timestamp is fixed for a reproducible example and must still fall inside the configured retention window when executed. Ensure the requested table/version existed then and retain suitable snapshots for longer history. Pin every relevant dependency to a consistent intended cut where the experiment needs it. [Historical table queries](https://docs.cloud.google.com/bigquery/docs/access-historical-data).

Historical table contents do not recreate the historical optimizer, reservation configuration or historical view definitions. Those must be controlled separately.

[data-warehouse-diagram:bq-regression-history]

### Step 4: Run the slow query in an isolated reservation

I would execute the same query, against the same data, using a test project assigned to an isolated reservation with sufficient capacity.

| Metric          | Shared reservation | Isolated reservation |
| --------------- | ------------------ | -------------------- |
| Data processed  | 100 GB             | 100 GB               |
| Execution time  | 30 min             | 65 s                 |
| Slot-ms         | 60 M               | 61 M                 |
| Average slots   | 33                 | 938                  |
| Slot contention | 96%                | 2%                   |

This would provide strong evidence that the primary cause is resource contention rather than SQL complexity.

I would ensure the test uses equivalent query configuration, authorization and data access, including any applicable row-level policies.

[data-warehouse-diagram:bq-regression-isolated]

### Step 5: Isolate expensive query stages

For complex queries, I would break the logical processing into separate components.

[data-warehouse-diagram:bq-regression-split]

The separate diagnostic experiments report eighteen seconds filtering facts, eight reading the dimension, twenty-four minutes joining, four minutes aggregating and thirty-five seconds sorting/writing. These isolated measurements total 1,741 seconds (twenty-nine minutes one second) if serialized; they are not a reconstruction of the original overlapped plan.

For example, I might materialize a filtered intermediate result:

```sql
CREATE TEMP TABLE filtered_orders AS
SELECT
    order_id,
    customer_id,
    order_amount
FROM `production.sales.orders`
WHERE order_date = DATE '2026-12-12';
```

Run the following count in the **same BigQuery multi-statement script/session** as CREATE TEMP TABLE so filtered_orders is in scope. This deliberately uses the original unqualified history join to diagnose multiplicity; it is not the corrected current/as-of business query:

```sql
SELECT
    COUNT(*) AS joined_rows
FROM filtered_orders o
JOIN `production.sales.customers` c
    ON o.customer_id = c.customer_id;
```

If the join alone takes 24 minutes and returns billions of records, I have narrowed the problem to a specific operation.

However, materializing intermediate results changes the optimizer's opportunities. Therefore, I would use these tests as diagnostic experiments, not as exact reproductions of the original execution plan.

## 13. Root cause decision matrix

I would use the following decision matrix during a production incident.

| Observation                                           | Most likely cause             | Next investigation                         |
| ----------------------------------------------------- | ----------------------------- | ------------------------------------------ |
| Queue time increased significantly                    | Concurrency or scheduling     | Pending jobs and reservation configuration |
| Bytes processed increased 30×                         | Increased input volume        | Partition pruning and partition sizes      |
| Bytes unchanged, slot-ms increased                    | More computational work       | Execution graph                            |
| Bytes unchanged, slot-ms unchanged, runtime increased | Capacity or parallelism issue | Slot timeline and runnable units           |
| Join output rows increased                            | Cardinality explosion         | Join keys and dimension grain              |
| Shuffle bytes increased                               | Large redistribution          | Join and aggregation stages                |
| Shuffle spill increased                               | Shuffle resource pressure     | Shuffle quota and intermediate data        |
| Maximum worker time far exceeds average               | Data skew or stragglers       | Join-key distribution                      |
| Multiple queries slowed simultaneously                | Shared resource issue         | Reservation utilization and service health |
| Only one query slowed                                 | Query-specific problem        | SQL, inputs and execution plan             |
| Query runs normally in isolated reservation           | Workload contention           | Reservation isolation                      |
| Historical execution was a cache hit                  | Invalid comparison            | Benchmark without result caching           |

The root cause can also be a combination of multiple factors.

For example, a growing dimension table may trigger a shuffle join, which consumes more resources and creates contention for other workloads in the same reservation.

[data-warehouse-diagram:bq-regression-matrix]

## 14. Worked production-incident scenario

Consider an e-commerce company running daily revenue and sales dashboards on BigQuery.

### Initial environment

| Component            | Configuration       |
| -------------------- | ------------------- |
| Orders table         | 50 TB               |
| Partitioning         | Daily               |
| Clustering           | Customer ID, region |
| Daily relevant input | 200 GB              |
| Shared reservation   | 2,000 slots         |
| Normal query runtime | 60 seconds          |
| Reporting SLA        | 5 minutes           |

One morning, the dashboard query starts taking 30 minutes.

### Investigation 1: Compare job statistics

| Metric          | Healthy | Slow    |
| --------------- | ------- | ------- |
| Queue time      | 2 s     | 3 s     |
| Bytes processed | 200 GB  | 201 GB  |
| Slot-ms         | 48 M    | 49 M    |
| Average slots   | 800     | 27.2    |
| Execution time  | 60 s    | 1,800 s |

Partition pruning and input growth are unlikely to explain the regression.

### Investigation 2: Compare execution plans

Both queries have similar scan, join and aggregation stages. There is no significant increase in join output cardinality or shuffle bytes.

### Investigation 3: Analyze slot contention

The timeline shows that the slow query had runnable work waiting during 97% of its execution.

### Investigation 4: Analyze the reservation

A new historical reconciliation pipeline is executing hundreds of concurrent transformation queries in the same reservation.

### Reservation utilization during the incident

[data-warehouse-diagram:bq-regression-case]

The supplied plot has no complete before/after numeric samples. The stated evidence is approximately equal input/work, low consumption by the affected query, runnable work during 97% of execution, a new shared backfill and a sixty-four-second isolated test. These are hypothetical teaching observations, not a live incident investigation.

### Investigation 5: Perform a controlled test

Run the affected dashboard query in an isolated reservation.

It completes in 64 seconds using approximately the same amount of data and computational work.

### Root cause

A newly introduced historical reconciliation workload caused severe slot contention in a shared reservation.

The SQL query was not the primary problem.

### Immediate remediation

I would coordinate with the workload owner to throttle or reschedule noncritical backfill jobs, temporarily increase capacity if justified, and restore the reporting SLA.

### Permanent remediation

Create separate reservations for BI and batch processing, introduce concurrency controls for backfills, implement slot-contention alerts, and enforce workload-specific resource budgets.

### Expected outcome

[data-warehouse-diagram:bq-regression-outcome]

A hypothetical fall from eighteen hundred seconds to sixty-four seconds is a 96.4444% runtime reduction and 28.125-times speedup. In this scenario no SQL change was required. Verify actual result correctness and the five-minute service/freshness boundary rather than treating execution time alone as a full SLA measurement.

This example demonstrates why immediately optimizing SQL would have addressed the wrong problem.

## 15. How would I prevent similar incidents in production?

I would establish a centralized query-performance monitoring framework.

### 15.1 Define monitoring metrics and alerts

| Metric                   | Example alert threshold                          |
| ------------------------ | ------------------------------------------------ |
| P95 query execution time | More than 2× historical baseline                 |
| Critical query SLA       | More than 5 minutes                              |
| Bytes processed          | More than 150% of historical baseline            |
| Slot-ms consumption      | More than 2× historical baseline                 |
| Slot contention          | Runnable units waiting for over 50% of execution |
| Queue time               | More than 60 seconds                             |
| Reservation utilization  | Above 90% of usable capacity for 10 minutes      |
| Shuffle spill            | Significant increase from historical baseline    |
| Join cardinality         | Unexpected increase in output-to-input ratio     |
| Partition growth         | More than 2× expected daily volume               |

These are illustrative thresholds. Actual production thresholds should be based on workload characteristics, historical behavior and business SLAs.

### 15.2 Centralized monitoring architecture

I would maintain monitoring tables such as:

| Monitoring table                        | Purpose                              |
| --------------------------------------- | ------------------------------------ |
| `monitoring.query_execution_history`    | Historical query-level statistics    |
| `monitoring.query_performance_baseline` | P50, P95 and P99 execution time      |
| `monitoring.query_stage_metrics`        | Join, shuffle and stage statistics   |
| `monitoring.reservation_utilization`    | Historical capacity and consumption  |
| `monitoring.partition_growth_history`   | Partition-level data growth          |
| `monitoring.performance_incidents`      | Detected regressions and root causes |

BigQuery job metadata has limited historical retention, so exporting important telemetry into persistent monitoring tables is useful for long-term analysis.

Organization-level monitoring also requires appropriate IAM permissions. Some statistics, including execution-stage details, can be unavailable for queries involving row-level security.

[data-warehouse-diagram:bq-regression-monitoring]

### 15.3 Production troubleshooting checklist

[data-warehouse-diagram:bq-regression-checklist]

This planning runbook has no implied completed status.

- Check Google Cloud Service Health.
- Identify healthy and slow job IDs.
- Compare queue time and execution time.
- Verify cache hit and acceleration status.
- Compare bytes processed and slot-ms.
- Validate partition pruning using dry runs.
- Check partition sizes and data growth.
- Compare execution graphs and stage statistics.
- Investigate join cardinality, shuffle and skew.
- Analyze slot contention using JOBS_TIMELINE.
- Identify competing workloads in the reservation.
- Check recent deployments and configuration changes.
- Perform a controlled isolation experiment.
- Apply remediation and validate data correctness.
- Verify the reporting SLA and establish preventive alerts.

## 16. Interview-ready answer

If I were answering this question in a Senior Data Engineer or Lead Data Engineer interview, I would summarize my approach as follows:

> If a BigQuery query that previously completed in one minute now takes 30 minutes, I would first compare the historical and current job statistics using INFORMATION_SCHEMA.JOBS.
>
> I would compare queue time, execution time, bytes processed, total slot milliseconds, average slot consumption, reservation ID and cache status.
>
> If bytes processed have increased, I would investigate partition pruning, changes in partition sizes, underlying views and data growth. I would use dry runs to verify whether partition elimination is working.
>
> If bytes processed remain approximately unchanged but slot milliseconds increase, I would compare the execution graphs to identify expensive stages, high-cardinality joins, excessive shuffle, data skew and intermediate result growth.
>
> If both bytes processed and slot milliseconds remain approximately unchanged but execution time increases significantly, I would investigate slot contention and limited parallelism using INFORMATION_SCHEMA.JOBS_TIMELINE.
>
> I would then analyze concurrent workloads across all projects assigned to the same reservation and check reservation capacity, autoscaling and workload isolation.
>
> Finally, I would perform controlled experiments using historical data, previous SQL versions and an isolated reservation to establish the actual root cause before implementing a permanent solution.
>
> After resolving the incident, I would establish historical performance baselines and automated alerts to detect similar regressions proactively.

**The most important principle is to distinguish increased input data, increased computational work and reduced available computational capacity before deciding how to optimize the query.**

Increasing slots, rewriting joins or changing partitioning without establishing the root cause can increase costs without solving the underlying problem.

The SQL examples and incident metrics above are illustrative; they have not been executed against a live BigQuery environment. Project identifiers, regional qualifiers, time windows, permissions and alert thresholds should be adapted to the actual production environment.
