# Snowflake credit consumption has doubled, but the business workload has remained unchanged. How would you investigate?

If Snowflake credit consumption suddenly doubles despite an apparently unchanged business workload, I would treat it as a **production cost regression incident**.

An unchanged business workload does not necessarily mean unchanged computational requirements. The number of customers, dashboards, reports, and ETL pipelines might remain the same, while the underlying infrastructure configuration, data distribution, query efficiency, or background processing costs have changed.

## 1. Investigation strategy

I would investigate the following six dimensions:

| Investigation area       | Potential root cause                                       |
| ------------------------ | ---------------------------------------------------------- |
| Warehouse runtime        | Warehouses remain active unnecessarily                     |
| Warehouse configuration  | Increased size or additional clusters                      |
| Query performance        | Queries take longer or consume more resources              |
| Data organization        | Poor clustering and micro-partition pruning                |
| Serverless services      | Increased background maintenance or ingestion              |
| Workload characteristics | Duplicate executions, retries, cache misses or data growth |

The objective is to identify exactly which component contributed to the additional credits, determine when the regression started, correlate it with configuration or workload changes, and resolve it without compromising business SLAs.

[data-warehouse-diagram:sf-cost-investigation]

First confirm that the doubled quantity is comparable billed credits, rather than currency spend, raw credits or a partial reporting window. Match accounts, timezones, weekdays and completed data windows; distinguish a price/contract change from increased resource consumption.

## 2. Understand how Snowflake consumes credits

Before investigating the regression, it is important to understand the main sources of credit consumption.

### 2.1 Virtual warehouse compute

For conventional Gen1 standard virtual warehouses, compute consumption depends primarily on:

- Warehouse size.
- Warehouse running duration.
- Number of active clusters.
- Frequency of warehouse startup.
- Minimum billing duration.

| Warehouse size | Credits per hour per cluster |
| -------------- | ---------------------------- |
| X-Small        | 1                            |
| Small          | 2                            |
| Medium         | 4                            |
| Large          | 8                            |
| X-Large        | 16                           |
| 2X-Large       | 32                           |
| 3X-Large       | 64                           |
| 4X-Large       | 128                          |

These are conventional Gen1 standard-warehouse examples, not universal rates for every generation or warehouse type. Check the actual service configuration and [warehouse documentation](https://docs.snowflake.com/en/user-guide/warehouses-overview) before applying the model.

For a warehouse with a constant size and cluster count:

**Compute credits ≈ credit rate per cluster-hour × running hours × active clusters (constant configuration).**

For example, a Medium warehouse running for 10 hours consumes 40 credits, assuming one cluster and no additional startup billing effects.

The same warehouse could consume 80 credits if:

- Its size increases from Medium to Large.
- Its runtime increases from 10 to 20 hours.
- Two Medium clusters run instead of one for the entire period.

The business workload could remain identical in all three scenarios.

[data-warehouse-diagram:sf-cost-model]

At a constant 4 credits/hour for 10 hours and one cluster, the example consumes 40 credits/day or 1,200 over 30 days. Startup minimums, changing allocations, cloud services and separately metered features are excluded.

### 2.2 Serverless compute

Snowflake also consumes credits independently of conventional user-managed warehouses through services such as:

- Automatic Clustering.
- Snowpipe and Snowpipe Streaming.
- Serverless Tasks.
- Materialized View maintenance.
- Search Optimization Service.
- Query Acceleration Service.
- Cortex AI services.
- Other managed compute services.

Consequently, warehouse configurations may remain unchanged while total account credit consumption increases substantially.

### 2.3 Cloud services

Cloud services perform operations such as authentication, metadata management, query compilation, optimization, and transaction coordination.

Warehouse-related cloud services usage is subject to daily adjustments. Reconcile raw usage with `CREDITS_BILLED` in [METERING_DAILY_HISTORY](https://docs.snowflake.com/en/sql-reference/account-usage/metering_daily_history), rather than adding overlapping detail views together.

The examples use UTC for comparable time boundaries. Set the timezone in each collector session; run historical comparisons after the slowest required metadata has arrived. Use roles with the required account-wide visibility and verify edition/warehouse support. The SQL snippets are independent diagnostic examples, not a sequence of production configuration changes.

## 3. Step 1 — Identify which service is responsible for the increase

I would not start by resizing warehouses or rewriting queries. First, I would establish where the additional credits are being consumed.

### 3.1 Compare daily credit consumption

Snowflake provides the following account usage view:

```text
SNOWFLAKE.ACCOUNT_USAGE.METERING_DAILY_HISTORY
```

This is the starting point for an account-level cost investigation.

```sql
ALTER SESSION SET TIMEZONE = 'UTC';

SELECT
    usage_date,
    ROUND(SUM(credits_used_compute), 2) AS compute_credits,
    ROUND(SUM(credits_used_cloud_services), 2) AS cloud_credits,
    ROUND(SUM(credits_adjustment_cloud_services), 2) AS adjustment,
    ROUND(SUM(credits_billed), 2) AS billed_credits
FROM snowflake.account_usage.metering_daily_history
WHERE usage_date >= DATEADD(day, -30, CURRENT_DATE())
  AND usage_date < CURRENT_DATE()
GROUP BY usage_date
ORDER BY usage_date;
```

#### Example result

[data-warehouse-diagram:sf-cost-daily-step]

Illustrative incident: daily consumption increases from 200 to 400 credits beginning December 1. These dates and values are not measured production data.

This establishes the incident's approximate start date.

A sudden increase generally suggests a configuration change, deployment, new background service, or scheduled backfill.

A gradual increase is more likely to be associated with growing data volumes, deteriorating pruning, increasing concurrency, or progressively expensive maintenance.

### 3.2 Compare consumption by service type

I would compare two equivalent seven-day periods, excluding the incomplete current day.

```sql
WITH service_cost AS (
    SELECT
        service_type,

        SUM(
            CASE
                WHEN usage_date >= DATEADD(day, -7, CURRENT_DATE())
                THEN credits_billed
                ELSE 0
            END
        ) AS current_credits,

        SUM(
            CASE
                WHEN usage_date < DATEADD(day, -7, CURRENT_DATE())
                THEN credits_billed
                ELSE 0
            END
        ) AS previous_credits

    FROM snowflake.account_usage.metering_daily_history
    WHERE usage_date >= DATEADD(day, -14, CURRENT_DATE())
      AND usage_date < CURRENT_DATE()
    GROUP BY service_type
)
SELECT
    service_type,
    ROUND(previous_credits, 2) AS previous_credits,
    ROUND(current_credits, 2) AS current_credits,
    ROUND(current_credits - previous_credits, 2) AS extra_credits,
    ROUND(
        100 * (current_credits - previous_credits)
        / NULLIF(previous_credits, 0), 2
    ) AS percentage_increase
FROM service_cost
ORDER BY extra_credits DESC;
```

#### Example output

The following values are illustrative seven-day totals.

| Service              | Previous  | Current   | Increase   |
| -------------------- | --------- | --------- | ---------- |
| Warehouse compute    | 1,000     | 2,000     | +1,000     |
| Automatic clustering | 100       | 350       | +250       |
| Serverless tasks     | 100       | 200       | +100       |
| Snowpipe             | 150       | 180       | +30        |
| Other services       | 50        | 70        | +20        |
| **Total**            | **1,400** | **2,800** | **+1,400** |

[data-warehouse-diagram:sf-cost-service-contribution]

#### Interpretation

Warehouse compute accounts for approximately 71.4% of the additional credits, while automatic clustering accounts for 17.9%.

Therefore, I would prioritize warehouse investigation, followed by automatic clustering and serverless tasks.

This is more effective than randomly optimizing SQL queries because it quantifies the contribution of each service.

## 4. Are warehouses running unnecessarily?

One of the most common causes of increased Snowflake consumption is paying for warehouse compute when little or no useful processing is taking place.

### 4.1 How idle warehouses consume credits

A running warehouse consumes compute credits even when no queries are executing.

[data-warehouse-diagram:sf-cost-idle-runtime]

A Medium warehouse at 4 credits/hour costs 32 credits for eight hours, versus 96 for 24 hours. The workload still needs eight hours; extra runtime can add 64 credits/day under this simplified model.

Potential causes include disabled auto-suspend, increased auto-suspend intervals, frequent health-check queries, BI dashboard refreshes, manually resumed warehouses and development environments running overnight.

### 4.2 Identify warehouses with high idle credit consumption

Use:

```text
SNOWFLAKE.ACCOUNT_USAGE.WAREHOUSE_METERING_HISTORY
```

The important columns are:

| Column                               | Purpose                               |
| ------------------------------------ | ------------------------------------- |
| `WAREHOUSE_ID`                       | Unique warehouse identifier           |
| `WAREHOUSE_NAME`                     | Warehouse name                        |
| `START_TIME`                         | Start of metering interval            |
| `CREDITS_USED_COMPUTE`               | Total warehouse compute credits       |
| `CREDITS_ATTRIBUTED_COMPUTE_QUERIES` | Credits attributed to query execution |
| `CREDITS_USED_CLOUD_SERVICES`        | Cloud services consumption            |

Idle credits can be estimated using:

**Estimated idle credits = warehouse compute credits − query-attributed compute credits.**

```sql
SELECT
    warehouse_id,
    warehouse_name,

    ROUND(SUM(credits_used_compute), 2) AS total_compute_credits,

    ROUND(
        SUM(credits_attributed_compute_queries), 2
    ) AS query_credits,

    ROUND(
        SUM(credits_used_compute)
        - SUM(credits_attributed_compute_queries), 2
    ) AS idle_credits,

    ROUND(
        100 * (
            SUM(credits_used_compute)
            - SUM(credits_attributed_compute_queries)
        ) / NULLIF(SUM(credits_used_compute), 0), 2
    ) AS idle_percentage

FROM snowflake.account_usage.warehouse_metering_history
WHERE start_time >= DATEADD(day, -7, CURRENT_DATE())
  AND end_time <= CURRENT_DATE()
GROUP BY warehouse_id, warehouse_name
HAVING COUNT(credits_attributed_compute_queries) = COUNT(*)
ORDER BY idle_credits DESC;
```

Use this residual only when query-attribution data is complete. The attribution column can arrive later than compute metering and is null for Adaptive Warehouses; missing values must not be treated as zero. See [WAREHOUSE_METERING_HISTORY](https://docs.snowflake.com/en/sql-reference/account-usage/warehouse_metering_history).

#### Example output

| Warehouse | Total credits | Query credits | Idle credits | Idle % |
| --------- | ------------- | ------------- | ------------ | ------ |
| DEV_WH    | 300           | 30            | 270          | 90%    |
| BI_WH     | 500           | 200           | 300          | 60%    |
| ETL_WH    | 800           | 720           | 80           | 10%    |
| DS_WH     | 200           | 80            | 120          | 60%    |

[data-warehouse-diagram:sf-cost-idle-attribution]

This measures credit attribution, not physical CPU utilization.

DEV_WH is the least efficient warehouse proportionally, while BI_WH incurs the highest absolute idle cost.

However, high idle consumption is not automatically a defect. Some latency-sensitive workloads deliberately keep compute warm. I would compare idle credits with the previous period before making changes.

### 4.3 Identify the hours during which warehouses are idle

```sql
SELECT
    warehouse_name,
    start_time,
    credits_used_compute,
    credits_attributed_compute_queries,

    credits_used_compute
        - credits_attributed_compute_queries AS idle_credits

FROM snowflake.account_usage.warehouse_metering_history
WHERE start_time >= DATEADD(day, -7, CURRENT_DATE())
  AND end_time <= CURRENT_DATE()
  AND credits_used_compute > 0
  AND credits_attributed_compute_queries = 0
ORDER BY warehouse_name, start_time;
```

If a warehouse consumes credits consistently between midnight and 6 AM but has no attributed query execution, it is a strong indication of unnecessary runtime.

I would also check query and task history for very short queries, long-running statements and automated jobs.

### 4.4 Inspect auto-suspend configuration

```sql
SHOW WAREHOUSES;
```

To inspect the result programmatically:

```sql
SELECT
    "name",
    "state",
    "size",
    "auto_suspend",
    "auto_resume",
    "min_cluster_count",
    "max_cluster_count",
    "scaling_policy"
FROM TABLE(RESULT_SCAN(LAST_QUERY_ID()));
```

Example:

| Warehouse | Auto-suspend | Auto-resume |
| --------- | ------------ | ----------- |
| ETL_WH    | 60 seconds   | TRUE        |
| BI_WH     | 600 seconds  | TRUE        |
| DEV_WH    | NULL         | TRUE        |

`NULL` or `0` for auto-suspend means automatic suspension is disabled.

A disabled auto-suspend configuration could explain why DEV_WH remains active for 24 hours.

#### Remediation

```sql
ALTER WAREHOUSE DEV_WH SET
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;
```

After confirming there is no active critical workload:

```sql
ALTER WAREHOUSE DEV_WH SUSPEND;
```

#### Recommended starting configurations

| Workload              | Auto-suspend starting point                |
| --------------------- | ------------------------------------------ |
| Batch ETL             | 60 seconds                                 |
| Development           | 60 seconds                                 |
| Ad hoc analytics      | 60–120 seconds                             |
| Interactive BI        | 300–600 seconds                            |
| Continuous processing | Based on workload and latency requirements |

These are starting points, not universal production defaults.

### 4.5 Investigate frequent warehouse suspension and resumption

Snowflake generally applies a 60-second minimum compute charge when conventional warehouse compute starts, followed by per-second billing.

Consider a Small warehouse executing a five-second query every two minutes, with a 60-second auto-suspend setting.

There are approximately 30 executions per hour.

If the warehouse runs for approximately 65 seconds per execution, including the idle timeout:

**30 starts × 65 billed running seconds = 1,950 seconds/hour.**

**2 credits/hour × 1,950 / 3,600 ≈ 1.083 credits/hour.**

The actual useful query execution is only 150 seconds.

[data-warehouse-diagram:sf-cost-resume-cycle]

This shows the cost of repeated short work plus idle time. Actual suspension timing and startup billing need measurement; the example is not an exact billing schedule.

I would investigate:

- Application polling frequency.
- Airflow sensor implementation.
- BI dashboard auto-refresh intervals.
- JDBC connection validation queries.
- Monitoring jobs that repeatedly execute warehouse-dependent SQL.

Potential solutions include batching requests, using event-driven processing, reducing polling frequency and using metadata operations that do not require warehouse compute where possible.

**Production trade-off:** Aggressively suspending a warehouse saves idle credits but discards its local data cache and introduces warehouse provisioning overhead. The correct configuration minimizes total cost while meeting latency requirements.

## 5. Have warehouse sizes or scaling policies changed?

A warehouse configuration change can significantly increase costs without any increase in business demand.

### 5.1 Vertical scaling — Scale up

Suppose someone resized the ETL warehouse from Medium to Large to improve a particular pipeline.

| Metric          | Before   | After    |
| --------------- | -------- | -------- |
| Warehouse size  | Medium   | Large    |
| Credits/hour    | 4        | 8        |
| Daily runtime   | 10 hours | 10 hours |
| Daily credits   | 40       | 80       |
| Monthly credits | 1,200    | 2,400    |

The warehouse now consumes twice as many credits.

However, resizing is not necessarily inefficient. If the Large warehouse completes the same workload in five hours, the total cost remains unchanged.

| Warehouse | Execution time | Credits consumed |
| --------- | -------------- | ---------------- |
| Medium    | 10 hours       | 40               |
| Large     | 7 hours        | 56               |
| Large     | 5 hours        | 40               |
| Large     | 3 hours        | 24               |

[data-warehouse-diagram:sf-cost-scale-up]

The objective is to optimize **credits per completed workload** while satisfying latency and concurrency requirements.

### 5.2 Horizontal scaling — Scale out

Multi-cluster warehouses provision additional clusters to handle concurrent workloads.

Suppose a Medium warehouse originally had:

```text
MIN_CLUSTER_COUNT = 1
MAX_CLUSTER_COUNT = 1
```

Someone subsequently changed it to:

```text
MIN_CLUSTER_COUNT = 2
MAX_CLUSTER_COUNT = 5
```

Even during periods of low concurrency, the warehouse maintains at least two clusters while running.

[data-warehouse-diagram:sf-cost-cluster-baseline]

Other configuration changes that could increase consumption include increasing the maximum cluster count, switching scaling policies, changing warehouse type or hardware generation, and enabling Query Acceleration Service.

### 5.3 Identify the warehouses responsible for additional credits

```sql
WITH warehouse_cost AS (
    SELECT
        warehouse_id,
        warehouse_name,

        SUM(
            IFF(
                start_time >= DATEADD(day, -7, CURRENT_DATE()),
                credits_used_compute,
                0
            )
        ) AS current_credits,

        SUM(
            IFF(
                start_time < DATEADD(day, -7, CURRENT_DATE()),
                credits_used_compute,
                0
            )
        ) AS previous_credits

    FROM snowflake.account_usage.warehouse_metering_history
    WHERE start_time >= DATEADD(day, -14, CURRENT_DATE())
      AND end_time <= CURRENT_DATE()
    GROUP BY warehouse_id, warehouse_name
)
SELECT
    warehouse_name,
    ROUND(previous_credits, 2) AS previous_credits,
    ROUND(current_credits, 2) AS current_credits,
    ROUND(current_credits - previous_credits, 2) AS extra_credits
FROM warehouse_cost
ORDER BY extra_credits DESC;
```

Example:

| Warehouse | Previous credits | Current credits | Increase |
| --------- | ---------------- | --------------- | -------- |
| BI_WH     | 400              | 1,100           | +700     |
| ETL_WH    | 400              | 600             | +200     |
| DEV_WH    | 100              | 200             | +100     |
| DS_WH     | 100              | 100             | 0        |

BI_WH alone accounts for 70% of the additional warehouse consumption.

I would focus my investigation on this warehouse first.

### 5.4 Investigate historical warehouse configuration changes

`SHOW WAREHOUSES` provides the current configuration, but it does not tell us when a configuration was changed.

For historical events, use:

```text
SNOWFLAKE.ACCOUNT_USAGE.WAREHOUSE_EVENTS_HISTORY
```

```sql
SELECT
    timestamp,
    warehouse_name,
    cluster_number,
    event_name,
    event_reason,
    event_state,
    user_name,
    role_name,
    query_id,
    size,
    cluster_count
FROM snowflake.account_usage.warehouse_events_history
WHERE warehouse_name = 'BI_WH'
  AND timestamp >= DATEADD(day, -30, CURRENT_TIMESTAMP())
ORDER BY timestamp DESC;
```

Important events include:

| Event                  | Meaning                                            |
| ---------------------- | -------------------------------------------------- |
| `RESIZE_WAREHOUSE`     | Warehouse size changed                             |
| `ALTER_WAREHOUSE`      | Warehouse properties changed                       |
| `RESUME_WAREHOUSE`     | Warehouse started                                  |
| `SUSPEND_WAREHOUSE`    | Warehouse suspended                                |
| `SPINUP_CLUSTER`       | Additional cluster started                         |
| `SPINDOWN_CLUSTER`     | Cluster shut down                                  |
| `WAREHOUSE_CONSISTENT` | Warehouse configuration reached a consistent state |

Events can produce several related rows. SIZE and CLUSTER_COUNT are populated for WAREHOUSE_CONSISTENT events; nulls on other event types do not imply zero capacity. Correlate events with metering and configuration snapshots, not a charge per event. See [WAREHOUSE_EVENTS_HISTORY](https://docs.snowflake.com/en/sql-reference/account-usage/warehouse_events_history).

#### Identify who changed the configuration

```sql
SELECT
    query_id,
    start_time,
    user_name,
    role_name,
    query_text,
    execution_status
FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD(day, -30, CURRENT_TIMESTAMP())
  AND query_text ILIKE '%ALTER%WAREHOUSE%'
ORDER BY start_time DESC;
```

Suppose the result contains:

```sql
ALTER WAREHOUSE BI_WH SET
    MIN_CLUSTER_COUNT = 3
    MAX_CLUSTER_COUNT = 5
    SCALING_POLICY = 'STANDARD';
```

A successful statement just before the regression is a candidate cause, not proof. The broad text search can also match comments or monitoring statements; inspect statement type, success, query ID and the resulting warehouse events.

I would correlate the change with infrastructure-as-code deployments, release tickets, administrator activity, and the original reason for making the change.

### 5.5 Have scaling policies changed?

Snowflake supports two scaling policies for auto-scaling multi-cluster warehouses.

| Characteristic       | Standard               | Economy                  |
| -------------------- | ---------------------- | ------------------------ |
| Priority             | Query performance      | Credit efficiency        |
| Cluster provisioning | More aggressive        | More conservative        |
| Query queuing        | Generally lower        | Potentially higher       |
| Cost                 | Potentially higher     | Potentially lower        |
| Suitable workloads   | Interactive dashboards | Delay-tolerant workloads |

Switching from Economy to Standard can increase cluster usage under the same query arrival pattern.

However, Standard is not inherently a bad choice. Interactive financial dashboards may require low response times, making additional clusters worthwhile.

### 5.6 Monitor actual warehouse load

Use:

```text
SNOWFLAKE.ACCOUNT_USAGE.WAREHOUSE_LOAD_HISTORY
```

```sql
SELECT
    warehouse_name,
    DATE_TRUNC('hour', start_time) AS usage_hour,

    AVG(avg_running) AS running_query_load,
    AVG(avg_queued_load) AS queued_query_load,
    AVG(avg_queued_provisioning) AS provisioning_load,
    AVG(avg_blocked) AS blocked_query_load

FROM snowflake.account_usage.warehouse_load_history
WHERE start_time >= DATEADD(day, -7, CURRENT_TIMESTAMP())
  AND warehouse_name = 'BI_WH'
GROUP BY warehouse_name, usage_hour
ORDER BY usage_hour;
```

Interpretation:

| Metric                    | What it indicates                             |
| ------------------------- | --------------------------------------------- |
| `AVG_RUNNING`             | Concurrent query execution load               |
| `AVG_QUEUED_LOAD`         | Queries waiting because of warehouse overload |
| `AVG_QUEUED_PROVISIONING` | Queries waiting for compute provisioning      |
| `AVG_BLOCKED`             | Queries blocked by transaction locks          |

These are query-load measurements, not direct CPU utilization percentages.

A warehouse with three continuously running clusters, low running-query load, and almost no queuing is a candidate for downsizing.

#### Possible remediation

```sql
ALTER WAREHOUSE BI_WH SET
    MIN_CLUSTER_COUNT = 1
    MAX_CLUSTER_COUNT = 3
    SCALING_POLICY = 'ECONOMY';
```

I would apply this only after confirming that the resulting query latency and concurrency satisfy the business SLA.

## 6. Has query execution time increased?

Even if the warehouse configuration and number of queries have remained unchanged, longer-running queries can increase compute consumption.

### 6.1 Example

Suppose a pipeline executes 100 sequential queries every day on a Medium warehouse.

| Metric                      | Before     | After       |
| --------------------------- | ---------- | ----------- |
| Number of queries           | 100        | 100         |
| Average execution time      | 30 seconds | 60 seconds  |
| Total execution time        | 50 minutes | 100 minutes |
| Approximate compute credits | 3.33       | 6.67        |

Assuming continuous execution without idle gaps or additional startup costs, consumption doubles.

[data-warehouse-diagram:sf-cost-query-regression]

The business operation count is unchanged in this sequential example. With concurrent queries or a warehouse already running continuously, doubled query duration does not necessarily double the warehouse bill.

### 6.2 Compare query performance before and after

Use:

```text
SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
```

```sql
SELECT
    warehouse_name,

    IFF(
        start_time >= DATEADD(day, -7, CURRENT_DATE()),
        'CURRENT',
        'PREVIOUS'
    ) AS period,

    COUNT(*) AS query_count,

    COUNT_IF(LOWER(execution_status) = 'success') AS successful_queries,

    ROUND(AVG(total_elapsed_time) / 1000, 2)
        AS avg_elapsed_seconds,

    ROUND(AVG(execution_time) / 1000, 2)
        AS avg_execution_seconds,

    ROUND(
        PERCENTILE_CONT(0.95)
        WITHIN GROUP (ORDER BY execution_time) / 1000, 2
    ) AS p95_execution_seconds,

    ROUND(AVG(queued_overload_time) / 1000, 2)
        AS avg_queue_seconds,

    ROUND(AVG(bytes_scanned) / POWER(1024, 3), 2)
        AS avg_gib_scanned,

    ROUND(
        SUM(bytes_spilled_to_remote_storage)
        / POWER(1024, 3), 2
    ) AS remote_spill_gib

FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD(day, -14, CURRENT_DATE())
  AND start_time < CURRENT_DATE()
  AND warehouse_name IS NOT NULL
GROUP BY warehouse_name, period
ORDER BY warehouse_name, period;
```

#### Example result

| Metric                 | Previous period | Current period |
| ---------------------- | --------------- | -------------- |
| Query count            | 100,000         | 100,200        |
| Average execution time | 2 seconds       | 4 seconds      |
| P95 execution time     | 8 seconds       | 25 seconds     |
| Average data scanned   | 0.5 GiB          | 2 GiB           |
| Remote spilling        | 5 GiB            | 400 GiB         |
| Average queue time     | 0.1 seconds     | 0.2 seconds    |

The query count has increased by only 0.2%, but execution time has doubled.

This indicates that the cost increase is more likely related to query efficiency than query volume.

### 6.3 Distinguish execution time from total elapsed time

A query's total elapsed time includes several components.

[data-warehouse-diagram:sf-cost-elapsed-time]

Important `QUERY_HISTORY` columns include:

| Column                     | Purpose                                   |
| -------------------------- | ----------------------------------------- |
| `TOTAL_ELAPSED_TIME`       | End-to-end query duration                 |
| `EXECUTION_TIME`           | Actual execution duration                 |
| `COMPILATION_TIME`         | Query compilation duration                |
| `QUEUED_OVERLOAD_TIME`     | Warehouse capacity-related waiting        |
| `QUEUED_PROVISIONING_TIME` | Compute provisioning-related waiting      |
| `TRANSACTION_BLOCKED_TIME` | Transaction lock-related waiting          |
| `QUERY_RETRY_TIME`         | Time spent retrying actionable failures   |
| `FAULT_HANDLING_TIME`      | Time spent handling non-actionable faults |

These fields use milliseconds. The diagram is a simplified non-overlapping breakdown; do not add every diagnostic timing column and assume it must exactly equal elapsed time.

The distinction is important because a query taking longer due to queuing does not necessarily consume proportionally more compute credits itself. However, queuing could cause additional clusters to be provisioned, indirectly increasing costs.

### 6.4 Identify expensive queries using actual credit attribution

Execution time alone is not a reliable measure of query cost.

For example:

| Query   | Warehouse | Runtime    | Approximate standalone credits |
| ------- | --------- | ---------- | ------------------------------ |
| Query A | X-Small   | 10 minutes | 0.167                          |
| Query B | X-Large   | 2 minutes  | 0.533                          |

Query B completes five times faster but consumes more credits in this simplified example.

For actual attributed warehouse compute consumption, use:

```text
SNOWFLAKE.ACCOUNT_USAGE.QUERY_ATTRIBUTION_HISTORY
```

```sql
SELECT
    a.query_id,
    a.warehouse_name,
    a.user_name,
    q.query_tag,
    q.query_text,

    ROUND(a.credits_attributed_compute, 4)
        AS compute_credits,

    ROUND(COALESCE(a.credits_used_query_acceleration, 0), 4)
        AS acceleration_credits,

    ROUND(
        a.credits_attributed_compute
        + COALESCE(a.credits_used_query_acceleration, 0),
        4
    ) AS attributed_credits,

    ROUND(q.execution_time / 1000, 2)
        AS execution_seconds,

    ROUND(q.bytes_scanned / POWER(1024, 3), 2)
        AS gib_scanned

FROM snowflake.account_usage.query_attribution_history a
LEFT JOIN snowflake.account_usage.query_history q
    ON a.query_id = q.query_id
   AND q.start_time >= DATEADD(day, -8, CURRENT_DATE())

WHERE a.start_time >= DATEADD(day, -7, CURRENT_DATE())
  AND a.start_time < CURRENT_DATE()

ORDER BY attributed_credits DESC
LIMIT 50;
```

This is preferable to estimating cost from warehouse size multiplied by query execution time, because concurrent queries share warehouse resources.

[data-warehouse-diagram:sf-cost-query-attribution]

Attribution shares compute among concurrent queries using resource usage. It is not the same as adding warehouse rate × elapsed time for every overlapping query. See [QUERY_ATTRIBUTION_HISTORY](https://docs.snowflake.com/en/sql-reference/account-usage/query_attribution_history).

Important limitations:

- Warehouse idle credits are excluded.
- Very short queries, approximately 100 milliseconds or less, may be absent.
- The view can have up to eight hours of latency.
- Adaptive Warehouses use `QUERY_METERING_HISTORY` for per-query metering.
- Storage, data transfer and most serverless costs are not included.

### 6.5 Identify recurring query patterns whose cost has increased

A single expensive query is sometimes less significant than a moderately expensive query executed thousands of times.

For example:

| Query           | Credits per execution | Executions/day | Daily credits |
| --------------- | --------------------- | -------------- | ------------- |
| Monthly report  | 10                    | 1              | 10            |
| Dashboard query | 0.05                  | 10,000         | 500           |
| ETL MERGE       | 2                     | 24             | 48            |

The dashboard query should receive higher optimization priority.

Snowflake provides `QUERY_PARAMETERIZED_HASH`, which helps group structurally similar queries that differ in certain literal values.

For example:

```sql
SELECT *
FROM transactions
WHERE customer_id = 1001;
```

```sql
SELECT *
FROM transactions
WHERE customer_id = 2005;
```

These can belong to the same parameterized query family.

#### Compare recurring query costs

```sql
WITH query_cost AS (
    SELECT
        warehouse_name,
        query_parameterized_hash,
        query_parameterized_hash_version,

        SUM(IFF(
            start_time >= DATEADD(day, -7, CURRENT_DATE()),
            1, 0
        )) AS current_count,

        SUM(IFF(
            start_time < DATEADD(day, -7, CURRENT_DATE()),
            1, 0
        )) AS previous_count,

        SUM(IFF(
            start_time >= DATEADD(day, -7, CURRENT_DATE()),
            credits_attributed_compute,
            0
        )) AS current_credits,

        SUM(IFF(
            start_time < DATEADD(day, -7, CURRENT_DATE()),
            credits_attributed_compute,
            0
        )) AS previous_credits

    FROM snowflake.account_usage.query_attribution_history
    WHERE start_time >= DATEADD(day, -14, CURRENT_DATE())
      AND start_time < CURRENT_DATE()
      AND query_parameterized_hash IS NOT NULL
    GROUP BY warehouse_name, query_parameterized_hash, query_parameterized_hash_version
)
SELECT
    warehouse_name,
    query_parameterized_hash,
    query_parameterized_hash_version,
    previous_count,
    current_count,

    ROUND(previous_credits, 4) AS previous_credits,
    ROUND(current_credits, 4) AS current_credits,

    ROUND(
        previous_credits / NULLIF(previous_count, 0), 4
    ) AS previous_cost_per_query,

    ROUND(
        current_credits / NULLIF(current_count, 0), 4
    ) AS current_cost_per_query,

    ROUND(
        current_credits - previous_credits, 4
    ) AS extra_credits

FROM query_cost
ORDER BY extra_credits DESC
LIMIT 30;
```

Example:

| Query family       | Previous count | Current count | Previous credits | Current credits |
| ------------------ | -------------- | ------------- | ---------------- | --------------- |
| Customer dashboard | 10,000         | 10,000        | 100              | 300             |
| Daily MERGE        | 168            | 168           | 100              | 250             |
| Reporting query    | 500            | 500           | 50               | 60              |

This identifies query families with unchanged execution frequency but increased cost per execution.

The family queries include the parameterized-hash version so changes in hash algorithms are not merged blindly. Also scope by workload tags and comparable predicate ranges. Family counts here cover attributed executions, not every submitted statement or persisted-result reuse; reconcile with QUERY_HISTORY before concluding submission frequency is unchanged.

### 6.6 Investigate Query Profile

Once expensive query families have been identified, I would select representative query IDs from both periods and compare their Query Profiles.

I would examine:

| Query Profile metric  | Potential problem                         |
| --------------------- | ----------------------------------------- |
| TableScan             | Excessive data scanning                   |
| Join                  | Exploding joins or poor join conditions   |
| Aggregate             | Expensive grouping or distinct operations |
| Sort                  | Unnecessary sorting                       |
| Remote disk spill     | Insufficient execution memory             |
| Local disk spill      | Memory pressure                           |
| Network communication | Expensive redistribution                  |
| Partitions scanned    | Ineffective pruning                       |
| Cache usage           | Repeated remote storage reads             |

Query operator statistics can also be obtained programmatically:

```sql
SELECT
    operator_id,
    operator_type,
    operator_statistics,
    execution_time_breakdown,
    operator_attributes
FROM TABLE(
    GET_QUERY_OPERATOR_STATS('<query_id>')
);
```

This supports operator diagnostics for eligible recent queries. Check query age, privileges and supported execution types in [GET_QUERY_OPERATOR_STATS](https://docs.snowflake.com/en/sql-reference/functions/get_query_operator_stats). Use AGGREGATE_QUERY_HISTORY for short hybrid-table workloads that QUERY_HISTORY does not fully represent.

## 7. Has clustering or micro-partition pruning deteriorated?

This is particularly important in Snowflake because query performance depends heavily on the ability to avoid scanning unnecessary micro-partitions.

### 7.1 How pruning affects compute consumption

Snowflake stores table data in immutable micro-partitions and maintains metadata about their contents.

When a query contains a selective predicate, Snowflake can use this metadata to eliminate irrelevant micro-partitions before scanning them.

Consider:

```sql
SELECT
    customer_id,
    SUM(amount)
FROM transactions
WHERE transaction_date = '2026-12-01'
GROUP BY customer_id;
```

Suppose the table contains 100,000 micro-partitions.

[data-warehouse-diagram:sf-cost-pruning]

At a fixed 100,000 total partitions, moving from 5,000 scanned to 60,000 scanned changes pruning from 95% to 40% and increases scanned partition count 12-fold. Credits need not grow in the same proportion.

The query and business requirements remain unchanged, but Snowflake now reads substantially more data.

This increases I/O, CPU processing, execution duration, memory pressure and potentially warehouse scaling activity.

### 7.2 Why does clustering deteriorate?

Common causes include:

- Randomly ordered inserts.
- Large historical backfills.
- Frequent UPDATE, DELETE and MERGE operations.
- Late-arriving data.
- Changes in ingestion patterns.
- Automatic clustering being suspended.
- Clustering keys no longer matching query access patterns.
- Continuous ingestion rewriting data across many date ranges.

#### CDC pipeline example

Consider a Kafka and Debezium CDC pipeline that continuously updates a Snowflake fact table.

Initially, transactions arrive approximately in chronological order. Micro-partitions naturally contain narrow transaction-date ranges.

Later, the pipeline begins replaying historical events and performing frequent updates across several years of transaction history.

Newly written micro-partitions may contain overlapping date ranges.

| Micro-partition | Minimum date | Maximum date |
| --------------- | ------------ | ------------ |
| P1              | January 1    | January 2    |
| P2              | January 3    | January 4    |
| P3              | January 5    | January 6    |

After unordered historical updates:

| Micro-partition | Minimum date | Maximum date |
| --------------- | ------------ | ------------ |
| P1              | January 1    | December 30  |
| P2              | January 2    | November 25  |
| P3              | January 5    | December 15  |

[data-warehouse-diagram:sf-cost-date-overlap]

A particular date can now overlap all three example ranges. These are new versions of illustrative ranges; immutable micro-partition files are replaced rather than edited in place.

### 7.3 Measure pruning effectiveness

Pruning percentage can be calculated as:

**Pruning percentage = (1 − partitions scanned / partitions total) × 100.**

#### SQL implementation

```sql
SELECT
    warehouse_name,
    query_parameterized_hash,
    query_parameterized_hash_version,

    IFF(
        start_time >= DATEADD(day, -7, CURRENT_DATE()),
        'CURRENT',
        'PREVIOUS'
    ) AS period,

    COUNT(*) AS query_count,

    ROUND(AVG(partitions_scanned), 2)
        AS avg_partitions_scanned,

    ROUND(AVG(partitions_total), 2)
        AS avg_total_partitions,

    ROUND(
        100 * (
            1 - SUM(partitions_scanned)
                / NULLIF(SUM(partitions_total), 0)
        ), 2
    ) AS pruning_percentage,

    ROUND(AVG(bytes_scanned) / POWER(1024, 3), 2)
        AS avg_gib_scanned,

    ROUND(AVG(execution_time) / 1000, 2)
        AS avg_execution_seconds

FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD(day, -14, CURRENT_DATE())
  AND start_time < CURRENT_DATE()
  AND partitions_total > 0
  AND query_parameterized_hash IS NOT NULL
GROUP BY warehouse_name, query_parameterized_hash, query_parameterized_hash_version, period
ORDER BY query_parameterized_hash, period;
```

#### Example result

| Metric                 | Previous   | Current    |
| ---------------------- | ---------- | ---------- |
| Total partitions       | 100,000    | 105,000    |
| Partitions scanned     | 5,000      | 63,000     |
| Pruning efficiency     | 95%        | 40%        |
| Average data scanned   | 20 GiB      | 240 GiB     |
| Average execution time | 12 seconds | 85 seconds |

Although the table has grown by only 5% in partition count, the number of scanned partitions has increased more than twelvefold.

That suggests a pruning regression rather than ordinary table growth.

Comparisons must use representative queries with similar predicate selectivity. Two queries with the same parameterized hash may access very different data ranges.

### 7.4 Identify tables with deteriorating pruning

Snowflake also exposes table-level pruning history.

```sql
SELECT
    database_name,
    schema_name,
    table_name,

    SUM(num_scans) AS scan_count,

    SUM(partitions_scanned) AS partitions_scanned,

    SUM(partitions_pruned) AS partitions_pruned,

    ROUND(
        100 * SUM(partitions_pruned)
        / NULLIF(
            SUM(partitions_pruned + partitions_scanned), 0
        ), 2
    ) AS pruning_percentage

FROM snowflake.account_usage.table_pruning_history
WHERE start_time >= DATEADD(day, -7, CURRENT_DATE())
  AND start_time < CURRENT_DATE()
GROUP BY database_name, schema_name, table_name
ORDER BY partitions_scanned DESC;
```

[TABLE_PRUNING_HISTORY](https://docs.snowflake.com/en/sql-reference/account-usage/table_pruning_history) records scan operations, not distinct queries; one query may scan a table multiple times. It excludes hybrid tables and can lag. TABLE_QUERY_PRUNING_HISTORY and COLUMN_QUERY_PRUNING_HISTORY provide finer scope.

This is useful when a single expensive SQL statement joins many large tables.

### 7.5 Inspect clustering depth and overlap

Use:

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'PROD_DB.CORE.TRANSACTIONS',
    '(TRANSACTION_DATE)'
);
```

The function returns clustering information in JSON format.

An illustrative response:

```json
{
  "total_partition_count": 100000,
  "total_constant_partition_count": 5000,
  "average_overlaps": 45.5,
  "average_depth": 28.7
}
```

Important metrics:

| Metric                           | Meaning                                                                |
| -------------------------------- | ---------------------------------------------------------------------- |
| `total_partition_count`          | Total micro-partitions                                                 |
| `average_overlaps`               | Average overlap among partition key ranges                             |
| `average_depth`                  | Average overlapping depth                                              |
| `total_constant_partition_count` | Partitions considered constant for the evaluated clustering dimensions |
| `partition_depth_histogram`      | Distribution of partition depths                                       |

Lower clustering depth generally indicates better organization for the evaluated columns. However, there is no universal acceptable clustering-depth threshold.

Interpret depth with table size, predicate selectivity and observed pruning, using [SYSTEM$CLUSTERING_INFORMATION](https://docs.snowflake.com/en/sql-reference/functions/system_clustering_information). Query-history pruning aggregates are workload-weighted scan opportunities, not the percentage of unique physical table files ever read.

#### Track clustering information historically

```sql
CREATE TABLE IF NOT EXISTS monitoring.clustering_metrics (
    captured_at TIMESTAMP_LTZ,
    table_name VARCHAR,
    clustering_info VARIANT
);
```

Capture periodically:

```sql
INSERT INTO monitoring.clustering_metrics
SELECT
    CURRENT_TIMESTAMP(),
    'PROD_DB.CORE.TRANSACTIONS',
    PARSE_JSON(
        SYSTEM$CLUSTERING_INFORMATION(
            'PROD_DB.CORE.TRANSACTIONS',
            '(TRANSACTION_DATE)'
        )
    );
```

Then extract the historical metrics:

```sql
SELECT
    captured_at,
    table_name,
    clustering_info:average_depth::FLOAT
        AS average_depth,
    clustering_info:average_overlaps::FLOAT
        AS average_overlaps
FROM monitoring.clustering_metrics
ORDER BY captured_at;
```

Without historical snapshots, current clustering information can identify poor organization, but it cannot by itself establish when the deterioration began.

### 7.6 Remediation options

#### Option A — Improve SQL predicates

Instead of relying on expressions that may make pruning difficult:

```sql
SELECT *
FROM transactions
WHERE TO_CHAR(transaction_timestamp, 'YYYY-MM-DD')
      = '2026-12-01';
```

Prefer a directly bounded timestamp range:

```sql
SELECT *
FROM transactions
WHERE transaction_timestamp >= '2026-12-01 00:00:00'
  AND transaction_timestamp <  '2026-12-02 00:00:00';
```

Snowflake may optimize some expressions automatically; confirm the actual plan. The timestamp range assumes UTC session interpretation matches the timestamp type and business date. For local business days, construct correctly typed timezone-aware boundaries before comparing these queries.

#### Option B — Define an appropriate clustering key

```sql
ALTER TABLE transactions
CLUSTER BY (TO_DATE(transaction_timestamp));
```

This may be beneficial if the table is large and most queries filter on transaction dates.

#### Option C — Resume automatic clustering

If clustering was previously suspended:

```sql
ALTER TABLE transactions RESUME RECLUSTER;
```

This can incur substantial catch-up maintenance costs.

#### Option D — Optimize CDC processing

Instead of performing one MERGE for every individual CDC event, where business latency allows:

- Accumulate changes into micro-batches.
- Deduplicate events using primary keys and source sequence numbers.
- Apply only genuine record changes.
- Avoid updating unchanged records.
- Restrict MERGE operations to relevant data ranges where correctness permits.
- Separate historical backfills from continuous ingestion.

This reduces unnecessary micro-partition rewriting and potentially improves both query and clustering costs.

#### Option E — Benchmark the net benefit

Suppose automatic clustering produces the following daily results:

| Metric                | Before clustering | After clustering |
| --------------------- | ----------------- | ---------------- |
| Query compute credits | 200               | 80               |
| Clustering credits    | 0                 | 30               |
| Total credits         | 200               | 110              |

Net savings:

**200 − (80 + 30) = 90 credits/day saved.**

However, if clustering consumes 150 credits per day while saving only 120 warehouse credits, total consumption increases.

[data-warehouse-diagram:sf-cost-maintenance-net]

**Evaluate combined maintenance and query costs.** Also include catch-up costs and future DML patterns, not only a favorable steady-state measurement.

## 8. Are serverless services consuming additional credits?

An important mistake during Snowflake cost investigations is assuming that all compute expenses originate from virtual warehouses.

Serverless services can incur additional costs even when user-managed warehouses are suspended.

### 8.1 Identify serverless consumption

Use the hourly metering view:

```text
SNOWFLAKE.ACCOUNT_USAGE.METERING_HISTORY
```

```sql
SELECT
    service_type,
    name,

    ROUND(SUM(credits_used_compute), 2)
        AS compute_credits,

    ROUND(SUM(credits_used_cloud_services), 2)
        AS cloud_services_credits,

    ROUND(SUM(credits_used), 2)
        AS total_credits_used

FROM snowflake.account_usage.metering_history
WHERE start_time >= DATEADD(day, -7, CURRENT_DATE())
  AND end_time <= CURRENT_DATE()
GROUP BY service_type, name
ORDER BY total_credits_used DESC;
```

Use this view to identify services and resources responsible for consumption. Reconcile the total billed credits against `METERING_DAILY_HISTORY`, since raw metering credits may include cloud services usage that is subsequently adjusted.

### 8.2 Automatic Clustering

Automatic clustering runs using Snowflake-managed compute resources.

A sudden increase may occur because:

- A new clustering key was introduced on a large table.
- Historical data was backfilled.
- A large table was heavily updated.
- Automatic clustering was resumed after being suspended.
- Many tables were configured for automatic clustering unnecessarily.

#### Diagnostic SQL

```sql
SELECT
    database_name,
    schema_name,
    table_name,

    ROUND(SUM(credits_used), 2)
        AS clustering_credits,

    ROUND(
        SUM(num_bytes_reclustered) / POWER(1024, 3), 2
    ) AS gib_reclustered,

    SUM(num_rows_reclustered)
        AS rows_reclustered

FROM snowflake.account_usage.automatic_clustering_history
WHERE start_time >= DATEADD(day, -7, CURRENT_DATE())
  AND end_time <= CURRENT_DATE()
GROUP BY database_name, schema_name, table_name
ORDER BY clustering_credits DESC;
```

Example:

| Table           | Clustering credits | Data reclustered |
| --------------- | ------------------ | ---------------- |
| TRANSACTIONS    | 200                | 25 TB            |
| CUSTOMER_EVENTS | 80                 | 10 TB            |
| PAYMENTS        | 20                 | 2 TB             |

If the TRANSACTIONS table accounts for most clustering credits, I would examine its clustering-key history, DML frequency and data-ingestion patterns.

Snowflake can incur significant maintenance charges when initially clustering a table or catching up after clustering has been suspended.

#### Remediation

If justified:

```sql
ALTER TABLE transactions SUSPEND RECLUSTER;
```

Or, if the clustering key is permanently unnecessary:

```sql
ALTER TABLE transactions DROP CLUSTERING KEY;
```

These changes must be evaluated carefully because reducing maintenance credits may increase downstream query costs.

### 8.3 Snowpipe

Snowpipe credits can increase because of:

- Increased billable ingestion volume.
- Unexpected duplicate files.
- Replayed historical data.
- Additional pipes loading overlapping datasets.
- Changes in ingestion architecture.
- Data compaction and maintenance.
- External table or directory table metadata refresh activity.

Use:

```sql
SELECT
    pipe_id,
    pipe_name,

    ROUND(SUM(credits_used), 2)
        AS pipe_credits,

    ROUND(SUM(bytes_billed) / POWER(1024, 3), 2)
        AS gib_billed,

    SUM(files_inserted::NUMBER)
        AS files_loaded,

    ROUND(
        SUM(bytes_inserted) / POWER(1024, 3), 2
    ) AS gib_loaded,

    ROUND(
        SUM(credits_used) /
        NULLIF(SUM(bytes_inserted) / POWER(1024, 3), 0),
        4
    ) AS credits_per_gib

FROM snowflake.account_usage.pipe_usage_history
WHERE start_time >= DATEADD(day, -7, CURRENT_DATE())
  AND end_time <= CURRENT_DATE()
GROUP BY pipe_id, pipe_name
ORDER BY pipe_credits DESC;
```

#### Example

| Metric                   | Previous   | Current    |
| ------------------------ | ---------- | ---------- |
| Logical business records | 10 million | 10 million |
| Files loaded             | 1,000      | 10,000     |
| Bytes inserted           | 500 GiB     | 500 GiB     |
| Credits                  | 30         | 50         |

The increased file count is worth investigating, but it does not independently prove why credits increased.

I would examine the applicable Snowpipe pricing model, billable bytes, file characteristics, duplicate ingestion, maintenance activity and ingestion history. Snowpipe pricing and billing models can change, so a file-count-based cost formula should not be assumed universally.

The SQL includes BYTES_BILLED alongside BYTES_INSERTED. Credits per inserted GiB is an operational ratio, not necessarily a tariff. Maintenance and metadata refresh can consume credits without inserted files; null pipe IDs need service-specific interpretation. See [PIPE_USAGE_HISTORY](https://docs.snowflake.com/en/sql-reference/account-usage/pipe_usage_history).

### 8.4 Serverless Tasks

Serverless Tasks use Snowflake-managed compute rather than a designated user-managed virtual warehouse.

Their consumption can increase when:

- Task execution frequency increases.
- Task execution time increases.
- Task retries increase.
- Additional task graphs are deployed.
- Target completion requirements become more aggressive.
- Tasks execute even when there are no meaningful changes to process.

#### Identify expensive serverless tasks

```sql
SELECT
    database_name,
    schema_name,
    task_name,

    ROUND(SUM(credits_used::NUMBER(38, 9)), 4)
        AS task_credits

FROM snowflake.account_usage.serverless_task_history
WHERE start_time >= DATEADD(day, -7, CURRENT_DATE())
  AND end_time <= CURRENT_DATE()
GROUP BY database_name, schema_name, task_name
ORDER BY task_credits DESC;
```

The credits column is explicitly cast from the documented character type in [SERVERLESS_TASK_HISTORY](https://docs.snowflake.com/en/sql-reference/account-usage/serverless_task_history). An invalid cast should surface a collector/data-contract issue rather than silently dropping consumption.

#### Investigate execution frequency and failures

```sql
SELECT
    database_name,
    schema_name,
    name AS task_name,

    COUNT(*) AS task_history_records,

    COUNT_IF(state = 'SUCCEEDED')
        AS successful_runs,

    COUNT_IF(state = 'FAILED')
        AS failed_runs,

    COUNT_IF(state = 'SKIPPED')
        AS skipped_runs,

    ROUND(
        AVG(
            DATEDIFF(
                'second',
                query_start_time,
                completed_time
            )
        ), 2
    ) AS avg_execution_seconds

FROM snowflake.account_usage.task_history
WHERE scheduled_time >= DATEADD(day, -7, CURRENT_DATE())
  AND scheduled_time < CURRENT_DATE()
GROUP BY database_name, schema_name, name
ORDER BY task_history_records DESC;
```

#### Example: task scheduling regression

Suppose a task was originally scheduled every 15 minutes.

A deployment changed it to run every minute.

| Metric                       | Before     | After     |
| ---------------------------- | ---------- | --------- |
| Execution interval           | 15 minutes | 1 minute  |
| Runs/day                     | 96         | 1,440     |
| Business records/day         | 1 million  | 1 million |
| Execution frequency increase | —          | 15×       |

[data-warehouse-diagram:sf-cost-task-frequency]

The same daily records are processed through smaller, more frequent batches. This can increase fixed overhead; a 15-fold frequency increase does not itself establish a 15-fold credit increase.

If the task performs expensive fixed-cost operations on every execution, this can significantly increase consumption.

#### Remediation: conditional execution

```sql
CREATE TASK process_cdc
    USER_TASK_MANAGED_INITIAL_WAREHOUSE_SIZE = 'XSMALL'
    SCHEDULE = '5 MINUTES'
    WHEN SYSTEM$STREAM_HAS_DATA('TRANSACTION_STREAM')
AS
    CALL process_transaction_changes();
```

The example explicitly selects serverless task sizing and assumes the stream and stored procedure exist in the intended current schema. New tasks start suspended; configure grants and intentionally enable the approved task before relying on its schedule. WHEN can avoid unnecessary processing, but its cloud-services checks and possible false positives mean the procedure must safely handle empty input and retries.

If supported by the pipeline's requirements, a triggered task may be preferable to continuous polling.

### 8.5 Other serverless and managed services

| Service              | Relevant usage view                 | Potential cause                     |
| -------------------- | ----------------------------------- | ----------------------------------- |
| Automatic Clustering | `AUTOMATIC_CLUSTERING_HISTORY`      | Frequent micro-partition rewriting  |
| Snowpipe             | `PIPE_USAGE_HISTORY`                | Increased ingestion or maintenance  |
| Snowpipe Streaming   | `METERING_HISTORY`                  | Higher streaming consumption        |
| Serverless Tasks     | `SERVERLESS_TASK_HISTORY`           | Increased frequency or runtime      |
| Materialized views   | `MATERIALIZED_VIEW_REFRESH_HISTORY` | Frequent base-table changes         |
| Search Optimization  | `SEARCH_OPTIMIZATION_HISTORY`       | Search access path maintenance      |
| Query Acceleration   | `QUERY_ACCELERATION_HISTORY`        | More accelerated queries            |
| Cortex AI            | Applicable Cortex usage views       | Increased inference or token usage  |
| Replication          | `DATABASE_REPLICATION_USAGE_HISTORY` / `REPLICATION_GROUP_USAGE_HISTORY`         | More frequent or larger replication |

Snowflake's metering views provide different levels of detail depending on the service.

#### Materialized view example

A materialized view was created to accelerate five dashboards, but the underlying fact table receives frequent CDC updates.

The result could be:

| Component                      | Credits/day |
| ------------------------------ | ----------- |
| Original dashboard query cost  | 100         |
| Optimized dashboard query cost | 30          |
| Materialized view maintenance  | 150         |
| New total cost                 | 180         |

Although query performance improves, 30 query credits + 150 maintenance credits = 180, an 80% increase over 100. This is a separate hypothetical example from the clustering-savings scenario.

The right decision may be to remove the materialized view or redesign the underlying aggregation pipeline.

#### Dynamic Tables

Dynamic Tables should also be investigated, although their regular refresh compute generally runs on assigned warehouses.

Potential causes of increased cost include reduced `TARGET_LAG`, full refreshes, reinitialization, expensive incremental changes and additional refresh dependencies.

I would correlate warehouse query history with dynamic table refresh history rather than assuming that every managed feature is billed as serverless compute.

## 9. Additional causes despite unchanged business workload

### 9.1 Underlying data volume has increased

Business workload and data workload are different concepts.

For example:

| Metric             | Before    | After     |
| ------------------ | --------- | --------- |
| Dashboard users    | 500       | 500       |
| Dashboards         | 20        | 20        |
| Queries/day        | 10,000    | 10,000    |
| Fact table size    | 2 TB      | 8 TB      |
| Historical records | 1 billion | 4 billion |

The same queries may now process substantially more historical data.

I would investigate table growth using `TABLE_STORAGE_METRICS`, table statistics and historical snapshots collected by the monitoring platform.

```sql
SELECT
    table_catalog,
    table_schema,
    table_name,

    ROUND(active_bytes / POWER(1024, 3), 2)
        AS active_gib,

    ROUND(time_travel_bytes / POWER(1024, 3), 2)
        AS time_travel_gib,

    ROUND(failsafe_bytes / POWER(1024, 3), 2)
        AS failsafe_gib

FROM snowflake.account_usage.table_storage_metrics
WHERE deleted = FALSE
ORDER BY active_bytes DESC;
```

Time Travel and Fail-safe storage are primarily storage costs rather than warehouse compute credits. However, unnecessary table rewriting that creates additional historical storage may also indicate inefficient DML processing.

### 9.2 Cache effectiveness has deteriorated

Snowflake has different caching mechanisms, including persisted query results and warehouse-local data caching.

Suppose the original dashboard workload obtained many results from the persisted result cache.

After a deployment:

- SQL text changes more frequently.
- Underlying tables are updated more frequently.
- Queries use non-deterministic expressions.
- Warehouses suspend more often.
- Workloads move between warehouses.

[data-warehouse-diagram:sf-cost-cache-layers]

Separate persisted-result eligibility from local storage caching. Warehouse suspension primarily discards local data cache; it does not by itself invalidate eligible persisted query results. Table/SQL/session changes can affect result reuse independently.

#### Investigate warehouse-local cache usage

```sql
SELECT
    warehouse_name,

    IFF(
        start_time >= DATEADD(day, -7, CURRENT_DATE()),
        'CURRENT',
        'PREVIOUS'
    ) AS period,

    ROUND(
        100 * SUM(
            bytes_scanned * percentage_scanned_from_cache
        ) / NULLIF(SUM(bytes_scanned), 0),
        2
    ) AS weighted_local_cache_percentage

FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD(day, -14, CURRENT_DATE())
  AND start_time < CURRENT_DATE()
  AND bytes_scanned > 0
  AND warehouse_name IS NOT NULL
GROUP BY warehouse_name, period
ORDER BY warehouse_name, period;
```

`PERCENTAGE_SCANNED_FROM_CACHE` measures warehouse-local data cache usage as a fraction between zero and one. It is not the persisted result cache hit rate.

For persisted result reuse, I would investigate representative query profiles, execution behavior and changes to the underlying objects.

### 9.3 Duplicate query execution or orchestration retries

An application may perform the same business operation while executing more SQL statements internally.

For example, an Airflow task may fail after committing a successful Snowflake transaction. The orchestrator retries and submits the same expensive MERGE again.

The final business output remains unchanged, but compute consumption increases.

```sql
SELECT
    user_name,
    warehouse_name,
    query_tag,
    query_parameterized_hash,

    COUNT(*) AS execution_count,

    COUNT_IF(LOWER(execution_status) = 'success')
        AS successful_queries,

    COUNT_IF(LOWER(execution_status) IN ('fail', 'incident'))
        AS unsuccessful_queries,

    ROUND(SUM(execution_time) / 1000, 2)
        AS total_execution_seconds,

    ROUND(SUM(query_retry_time) / 1000, 2)
        AS internal_retry_seconds

FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD(day, -7, CURRENT_DATE())
  AND start_time < CURRENT_DATE()
GROUP BY
    user_name,
    warehouse_name,
    query_tag,
    query_parameterized_hash
ORDER BY total_execution_seconds DESC
LIMIT 50;
```

I would distinguish Snowflake's internal query retries from external application retries, because the latter appear as separate query submissions.

Solutions include making pipelines idempotent, tracking batch execution IDs, implementing checkpointing, restricting retry policies and preventing overlapping backfills.

### 9.4 Exploding joins

Consider the following query:

```sql
SELECT *
FROM transactions t
JOIN customer_history c
    ON t.customer_id = c.customer_id;
```

Originally, the customer table contained one row per customer.

After implementing SCD Type 2, each customer may have multiple historical versions.

| Metric                         | Before      | After       |
| ------------------------------ | ----------- | ----------- |
| Transaction rows               | 100 million | 100 million |
| Customer versions per customer | 1           | 10          |
| Potential join output          | 100 million | 1 billion   |

The SQL text is unchanged, but the query produces significantly more intermediate data.

This can increase CPU usage, network communication, memory pressure and disk spilling.

A corrected temporal join might be:

```sql
SELECT *
FROM transactions t
JOIN customer_history c
    ON t.customer_id = c.customer_id
   AND t.transaction_timestamp >= c.valid_from
   AND (
       t.transaction_timestamp < c.valid_to
       OR c.valid_to IS NULL
   );
```

[data-warehouse-diagram:sf-cost-temporal-join]

This assumes non-overlapping half-open effective intervals, compatible timestamp semantics and the intended point-in-time business behavior. Add source/tenant keys when customer IDs are not globally unique; define handling for facts with no dimension match.

### 9.5 Cloud services usage increased

Snowflake cloud services consumption can increase because of excessive metadata operations, frequent compilation, massive numbers of small queries, polling, and object creation or deletion activity.

```sql
SELECT
    usage_date,

    ROUND(SUM(credits_used_compute), 2)
        AS compute_credits,

    ROUND(SUM(credits_used_cloud_services), 2)
        AS raw_cloud_credits,

    ROUND(SUM(credits_adjustment_cloud_services), 2)
        AS cloud_adjustment,

    ROUND(
        SUM(
            credits_used_cloud_services
            + credits_adjustment_cloud_services
        ), 2
    ) AS net_cloud_credits

FROM snowflake.account_usage.metering_daily_history
WHERE usage_date >= DATEADD(day, -14, CURRENT_DATE())
  AND usage_date < CURRENT_DATE()
GROUP BY usage_date
ORDER BY usage_date;
```

For applicable warehouse-related cloud services billing, Snowflake provides a daily allowance based on warehouse compute consumption. Investigating the net adjustment is essential to determine whether the additional cloud services usage actually contributed to the bill.

### 9.6 Unauthorized or unexpected workloads

If none of the expected business pipelines explain the additional consumption, I would check for unexpected users, service accounts, roles, query tags and warehouses.

Potential causes include unapproved development workloads, forgotten data science experiments, misconfigured applications, external integrations or compromised credentials.

```sql
SELECT
    user_name,
    role_name,
    warehouse_name,
    query_tag,

    COUNT(*) AS query_count,

    ROUND(SUM(execution_time) / 1000, 2)
        AS total_execution_seconds

FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD(day, -7, CURRENT_TIMESTAMP())
GROUP BY
    user_name,
    role_name,
    warehouse_name,
    query_tag
ORDER BY total_execution_seconds DESC;
```

If suspicious activity is detected, I would investigate login history, access history and identity-provider logs, and coordinate containment with the security team.

## 10. How would you identify the root cause using Account Usage views?

The key is to use different views in a systematic top-down investigation.

### 10.1 Master reference for Account Usage views

| Account Usage view             | Investigation purpose                                           |
| ------------------------------ | --------------------------------------------------------------- |
| `METERING_DAILY_HISTORY`       | Total billed credits and service-level breakdown                |
| `METERING_HISTORY`             | Hourly consumption by service and resource                      |
| `WAREHOUSE_METERING_HISTORY`   | Warehouse consumption and idle credits                          |
| `WAREHOUSE_EVENTS_HISTORY`     | Resume, suspend, resize and scaling events                      |
| `WAREHOUSE_LOAD_HISTORY`       | Query load, concurrency and queuing                             |
| `QUERY_HISTORY`                | Execution time, scans, retries, spills and users                |
| `QUERY_ATTRIBUTION_HISTORY`    | Credits attributed to individual conventional warehouse queries |
| `QUERY_METERING_HISTORY`       | Per-query credits for Adaptive Warehouses                       |
| `TABLE_PRUNING_HISTORY`        | Table-level pruning efficiency                                  |
| `TABLE_QUERY_PRUNING_HISTORY`  | Query-pattern-level pruning                                     |
| `AUTOMATIC_CLUSTERING_HISTORY` | Clustering maintenance credits                                  |
| `PIPE_USAGE_HISTORY`           | Snowpipe ingestion and associated credits                       |
| `SERVERLESS_TASK_HISTORY`      | Serverless task credits                                         |
| `TASK_HISTORY`                 | Task frequency, failures and duration                           |
| `TABLE_STORAGE_METRICS`        | Table storage and historical data retention                     |
| `LOGIN_HISTORY`                | Authentication activity                                         |
| `ACCESS_HISTORY`               | Object access and lineage, subject to edition and privileges    |

### 10.2 Create a diagnostic decision tree

[data-warehouse-diagram:sf-cost-decision-tree]

### 10.3 Build a warehouse-level diagnostic report

The following query combines credit consumption and query performance into a single daily report.

```sql
WITH warehouse_cost AS (
    SELECT
        TO_DATE(start_time) AS usage_date,
        warehouse_id,
        MAX(warehouse_name) AS warehouse_name,

        SUM(credits_used_compute)
            AS compute_credits,

        CASE
            WHEN COUNT(credits_attributed_compute_queries) = COUNT(*)
            THEN SUM(credits_attributed_compute_queries)
        END AS query_credits

    FROM snowflake.account_usage.warehouse_metering_history
    WHERE start_time >= DATEADD(day, -30, CURRENT_DATE())
      AND end_time <= CURRENT_DATE()
    GROUP BY usage_date, warehouse_id
),

query_metrics AS (
    SELECT
        TO_DATE(start_time) AS usage_date,
        warehouse_id,

        COUNT(*) AS query_count,

        COUNT_IF(LOWER(execution_status) = 'success')
            AS successful_queries,

        AVG(execution_time) / 1000
            AS avg_execution_seconds,

        AVG(queued_overload_time) / 1000
            AS avg_queue_seconds,

        SUM(bytes_scanned) / POWER(1024, 3)
            AS gib_scanned,

        SUM(bytes_spilled_to_remote_storage) / POWER(1024, 3)
            AS remote_spill_gib,

        100 * (
            1 - SUM(partitions_scanned)
                / NULLIF(SUM(partitions_total), 0)
        ) AS pruning_percentage

    FROM snowflake.account_usage.query_history
    WHERE start_time >= DATEADD(day, -30, CURRENT_DATE())
      AND start_time < CURRENT_DATE()
      AND warehouse_id IS NOT NULL
    GROUP BY usage_date, warehouse_id
)

SELECT
    w.usage_date,
    w.warehouse_name,

    ROUND(w.compute_credits, 2) AS compute_credits,
    ROUND(w.query_credits, 2) AS query_credits,

    ROUND(
        w.compute_credits - w.query_credits, 2
    ) AS idle_credits,

    ROUND(
        100 * (w.compute_credits - w.query_credits)
        / NULLIF(w.compute_credits, 0), 2
    ) AS idle_percentage,

    COALESCE(q.query_count, 0) AS query_count,

    ROUND(
        w.compute_credits / NULLIF(q.query_count, 0), 6
    ) AS compute_credits_per_statement,

    ROUND(q.avg_execution_seconds, 2)
        AS avg_execution_seconds,

    ROUND(q.avg_queue_seconds, 2)
        AS avg_queue_seconds,

    ROUND(q.gib_scanned, 2) AS gib_scanned,

    ROUND(q.remote_spill_gib, 2) AS remote_spill_gib,

    ROUND(q.pruning_percentage, 2)
        AS pruning_percentage

FROM warehouse_cost w
LEFT JOIN query_metrics q
    ON w.warehouse_id = q.warehouse_id
   AND w.usage_date = q.usage_date

ORDER BY w.usage_date DESC, compute_credits DESC;
```

This report provides a consolidated view of:

- Total compute consumption.
- Idle credit consumption.
- Query execution frequency.
- Cost per submitted statement.
- Execution-time regressions.
- Queuing.
- Data scanned.
- Disk spilling.
- Pruning effectiveness.

I would use warehouse IDs rather than names alone because warehouses can be renamed or recreated.

Query metrics use submission/start date while metering assigns credits to usage intervals. Cross-midnight jobs therefore create boundary differences. Compute credits per statement includes idle time and workload mix; it is not per-query attribution. The join keeps metered warehouse-days, so investigate unmatched query-only days and missing metadata separately.

### 10.4 How to interpret combinations of metrics

| Observed pattern                                      | Likely cause                              |
| ----------------------------------------------------- | ----------------------------------------- |
| Credits ↑, query count unchanged, idle credits ↑      | Unnecessary warehouse runtime             |
| Credits ↑, execution time unchanged, warehouse size ↑ | Warehouse resizing                        |
| Credits ↑, query count unchanged, cluster count ↑     | Multi-cluster scaling                     |
| Credits ↑, bytes scanned ↑, pruning ↓                 | Data organization regression              |
| Credits ↑, remote spilling ↑                          | Memory pressure or expensive operators    |
| Credits ↑, query count ↑, business volume unchanged   | Retries, duplicate processing or polling  |
| Warehouse credits unchanged, clustering credits ↑     | Background table maintenance              |
| Warehouse credits unchanged, task credits ↑           | Serverless task frequency or runtime      |
| Query count unchanged, cache usage ↓                  | Reduced caching effectiveness             |
| Query cost unchanged, cloud services credits ↑        | Metadata, compilation or polling activity |

This diagnostic matrix makes the investigation hypothesis-driven rather than relying on trial-and-error optimization.

### 10.5 Account Usage data latency

Account Usage views are not real-time.

| View                                      | Typical documented maximum latency |
| ----------------------------------------- | ---------------------------------- |
| `METERING_DAILY_HISTORY`                  | 3 hours                            |
| `WAREHOUSE_METERING_HISTORY`              | 3 hours                            |
| Warehouse cloud-services and query-attribution columns | 6 hours                            |
| `WAREHOUSE_EVENTS_HISTORY`                | 3 hours                            |
| `QUERY_HISTORY`                           | 45 minutes                         |
| `QUERY_ATTRIBUTION_HISTORY`               | 8 hours                            |
| `SERVERLESS_TASK_HISTORY`                 | 3 hours                            |
| `PIPE_USAGE_HISTORY`                      | 3 hours                            |

For immediate troubleshooting, I would supplement Account Usage with current warehouse state, Snowsight, applicable Information Schema history functions and application monitoring.

Use complete UTC windows after the slowest required view/column has arrived. Excluding the current day is insufficient immediately after midnight: yesterday can still be incomplete. Check collector freshness and reconcile against later snapshots.

Many Account Usage history views retain approximately one year of data, although retention, latency, access requirements and supported features differ by view.

## 11. Real-world production incident example

Suppose I manage a Snowflake platform supporting financial dashboards, CDC ingestion and batch transformation pipelines.

The business workload remains unchanged, but daily consumption increases from 200 to 400 credits.

### 11.1 Initial metrics

| Metric                      | Previous  | Current   |
| --------------------------- | --------- | --------- |
| Daily business transactions | 5 million | 5 million |
| Dashboard users             | 1,000     | 1,000     |
| Daily SQL statements        | 50,000    | 51,000    |
| Daily credits               | 200       | 400       |

### 11.2 Investigation findings

After analyzing Account Usage history, I discover four independent regressions.

[data-warehouse-diagram:sf-cost-incident-contribution]

Hypothetical incremental contributions: 70 + 50 + 30 + 50 = 200 credits/day, raising the baseline from 200 to 400. Validate each attribution with metering, configuration changes and a controlled comparison; interacting effects cannot always be added independently.

#### Root cause 1 — BI warehouse minimum cluster count changed

```text
MIN_CLUSTER_COUNT = 3
```

This configuration was introduced during a temporary performance test but never reverted.

Additional consumption: 70 credits/day.

Remediation:

```sql
ALTER WAREHOUSE BI_WH SET
    MIN_CLUSTER_COUNT = 1;
```

#### Root cause 2 — ETL micro-partition pruning deteriorated

A historical CDC backfill introduced overlapping transaction-date ranges.

Pruning decreased from 95% to 45%, increasing ETL query execution duration.

Additional consumption: 50 credits/day.

Remediation: improve the MERGE predicates, deduplicate staged changes, optimize ingestion batches and benchmark the clustering strategy.

#### Root cause 3 — Development warehouse remains active overnight

Auto-suspend was disabled during debugging.

Additional consumption: 30 credits/day.

Remediation:

```sql
ALTER WAREHOUSE DEV_WH SET
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;
```

#### Root cause 4 — Automatic Clustering introduced on large tables

Automatic clustering was enabled on multiple large tables without evaluating the overall cost-benefit ratio.

Additional consumption: 50 credits/day.

Remediation: retain clustering only on tables where the resulting query savings and performance improvements justify the maintenance expenses.

### 11.3 Post-remediation results

[data-warehouse-diagram:sf-cost-remediation-savings]

The hypothetical result improves from 400 to 215 credits/day: a 185-credit daily saving, or 5,550 over 30 days. The remaining 15 credits above the original 200-credit baseline still need an explanation or an accepted service benefit.

#### Estimate monetary savings

At an illustrative uniform contract price of **USD 3 per credit**:

| Period | Calculation | Estimated savings |
| --- | --- | --- |
| Day | 185 × USD 3 | USD 555 |
| 30 days | 185 × 30 × USD 3 | USD 16,650 |
| 365 days | 185 × 365 × USD 3 | USD 202,575 |

These are constant-rate credit estimates, not a public list price or invoice forecast. Contracts, service pricing types and changing consumption can alter realized monetary savings.

## 12. How would you prevent this problem in production?

Root-cause resolution is incomplete without implementing preventive controls.

### 12.1 Build a FinOps monitoring architecture

[data-warehouse-diagram:sf-cost-finops]

### 12.2 Define cost-related KPIs

Monitoring absolute credit consumption is not sufficient. I would normalize consumption against useful business output.

| KPI                                | Purpose                        |
| ---------------------------------- | ------------------------------ |
| Daily billed credits               | Overall consumption            |
| Credits per warehouse              | Resource-level accountability  |
| Idle credit percentage             | Unnecessary runtime            |
| Credits per 1,000 queries          | Query efficiency               |
| Credits per million transactions   | Business processing efficiency |
| Credits per TB ingested            | Ingestion efficiency           |
| Credits per successful ETL batch   | Pipeline efficiency            |
| Credits per dashboard refresh      | BI efficiency                  |
| P95 query execution time           | Performance SLA                |
| Micro-partition pruning percentage | Scan efficiency                |
| Remote spill volume                | Memory-related regression      |
| Serverless credit percentage       | Background service consumption |

The most valuable metric in this scenario is:

**Unit cost = total credits consumed / useful business operations completed.**

For example:

| Metric                           | Before    | After     |
| -------------------------------- | --------- | --------- |
| Transactions/day                 | 5 million | 5 million |
| Credits/day                      | 200       | 400       |
| Credits per million transactions | 40        | 80        |

Unit-cost monitoring detects the regression even when business throughput remains unchanged.

### 12.3 Implement automated anomaly detection

Example query comparing yesterday's consumption with the preceding seven-day average:

```sql
WITH daily_usage AS (
    SELECT
        usage_date,
        SUM(credits_billed) AS daily_credits
    FROM snowflake.account_usage.metering_daily_history
    WHERE usage_date >= DATEADD(day, -8, CURRENT_DATE())
      AND usage_date < CURRENT_DATE()
    GROUP BY usage_date
),

baseline AS (
    SELECT
        AVG(daily_credits) AS baseline_credits,
        COUNT(*) AS baseline_days
    FROM daily_usage
    WHERE usage_date < DATEADD(day, -1, CURRENT_DATE())
)

SELECT
    d.usage_date,
    d.daily_credits,
    b.baseline_credits,

    ROUND(
        100 * (d.daily_credits - b.baseline_credits)
        / NULLIF(b.baseline_credits, 0), 2
    ) AS percentage_increase

FROM daily_usage d
CROSS JOIN baseline b
WHERE d.usage_date = DATEADD(day, -1, CURRENT_DATE())
  AND b.baseline_days = 7
  AND b.baseline_credits > 0
  AND d.daily_credits > b.baseline_credits * 1.30;
```

After data completeness is verified, this example identifies yesterday's consumption more than 30% above a seven-day baseline. It requires seven visible baseline dates; missing dates, missing yesterday, zero baselines and delayed metering need separate data-health alerts. Do not interpret an empty result as proof of normal cost.

#### Recommended initial alert thresholds

| Condition                       | Example threshold              |
| ------------------------------- | ------------------------------ |
| Daily consumption increase      | Above 30%                      |
| Idle credit percentage          | Above 30%                      |
| Cost per query increase         | Above 50%                      |
| Query P95 latency increase      | Above 50%                      |
| Pruning efficiency decrease     | More than 20 percentage points |
| Serverless consumption increase | Above 30%                      |
| Unexpected warehouse resize     | Any unauthorized change        |

These thresholds should be calibrated against historical behavior.

For mature platforms, I would use same-day-of-week comparisons, rolling medians, seasonality-aware baselines, minimum absolute credit thresholds and workload-normalized metrics to reduce false positives.

### 12.4 Configure resource monitors

Resource monitors can notify administrators and suspend assigned warehouses when consumption crosses configured quotas.

```sql
CREATE RESOURCE MONITOR bi_monthly_monitor
    WITH CREDIT_QUOTA = 2000
    FREQUENCY = MONTHLY
    START_TIMESTAMP = IMMEDIATELY

    TRIGGERS
        ON 70 PERCENT DO NOTIFY
        ON 90 PERCENT DO NOTIFY
        ON 100 PERCENT DO SUSPEND;
```

Assign the monitor:

```sql
ALTER WAREHOUSE BI_WH
SET RESOURCE_MONITOR = bi_monthly_monitor;
```

Resource monitors help prevent uncontrolled virtual warehouse usage.

Resource monitors are not strict account-wide financial caps and do not control all serverless features. DO SUSPEND lets running queries complete, so spending can exceed the threshold; SUSPEND_IMMEDIATE has different cancellation behavior. Validate notification recipients and business impact using the [resource-monitor reference](https://docs.snowflake.com/en/sql-reference/sql/create-resource-monitor).

For critical production warehouses, I would generally prioritize warning notifications and carefully approved suspension policies.

### 12.5 Configure Snowflake Budgets

Budgets complement resource monitors by tracking credit consumption for supported warehouse and serverless services and notifying teams about spending.

| Feature                           | Resource monitor          | Budget                          |
| --------------------------------- | ------------------------- | ------------------------------- |
| Warehouse consumption monitoring  | Yes                       | Yes                             |
| Serverless consumption monitoring | Limited/no direct control | Supported services              |
| Spending notifications            | Yes                       | Yes                             |
| Warehouse suspension              | Yes                       | Not a general hard spending cap |
| Consumption forecasting           | Not its primary purpose   | Yes                             |

I would use account-level and team-level budgets where appropriate, while retaining resource monitors for warehouse-specific enforcement.

### 12.6 Enforce configuration governance

Warehouse settings should ideally be maintained through infrastructure as code rather than uncontrolled manual changes.

For example, version-control the approved configuration:

```yaml
warehouse:
  name: BI_WH
  warehouse_size: MEDIUM
  min_cluster_count: 1
  max_cluster_count: 3
  scaling_policy: STANDARD
  auto_suspend: 300
  auto_resume: true

  owner_team: analytics
  environment: production
  monthly_credit_budget: 2000
```

A change from Medium to X-Large, or an increase in minimum cluster count, should require approval and an estimated cost impact.

I would also collect daily warehouse configuration snapshots so historical changes can be compared directly, including settings not fully represented in warehouse event records.

### 12.7 Apply query tagging

Every production pipeline and application should set meaningful query tags.

```sql
ALTER SESSION SET QUERY_TAG =
'{
    "team": "data_engineering",
    "pipeline": "transaction_cdc",
    "environment": "production",
    "application": "airflow"
}';
```

Query tags support workload ownership and deployment correlation. Set/reset tags for each workload when pooling sessions and keep secrets or regulated payloads out of metadata. The YAML above is an illustrative configuration contract, not provider-specific Terraform syntax.

For orchestration systems, useful additional identifiers include DAG ID, task ID, batch ID, run ID and deployment version.

This helps correlate cost increases with specific releases and pipeline executions.

## 13. Production considerations and design trade-offs

| Optimization                           | Benefit                              | Potential disadvantage                |
| -------------------------------------- | ------------------------------------ | ------------------------------------- |
| Reduce auto-suspend interval           | Lower idle credits                   | Cold cache and provisioning latency   |
| Reduce warehouse size                  | Lower hourly rate                    | Longer execution and memory spills    |
| Reduce minimum cluster count           | Lower baseline cost                  | Increased concurrency queues          |
| Economy scaling policy                 | Fewer additional clusters            | Higher query latency                  |
| Suspend automatic clustering           | Lower maintenance costs              | Deteriorating pruning                 |
| Increase batch size                    | Lower execution overhead             | Higher ingestion latency              |
| Disable Query Acceleration             | Lower serverless credits             | Longer execution for eligible queries |
| Increase dynamic table target lag      | Fewer refresh demands                | Reduced data freshness                |
| Disable unnecessary materialized views | Lower maintenance cost               | Slower dashboard queries              |
| Introduce resource monitor suspension  | Prevent uncontrolled warehouse usage | Potential business interruption       |

I would never make a production cost optimization solely because it decreases credits.

Every change must be validated against data freshness, query latency, pipeline completion time, concurrency, data correctness, availability and operational SLAs.

The example metrics and savings throughout this investigation are hypothetical. The SQL is intended as a production diagnostic starting point based on Snowflake's documented views; it has not been executed against a live Snowflake account.

## 14. Interview-ready answer

If Snowflake credit consumption doubled while the business workload remained unchanged, I would first determine whether the increase originated from warehouse compute, serverless services or cloud services using `METERING_DAILY_HISTORY`.

I would compare equivalent historical periods and identify the services and warehouses contributing the most additional credits.

Next, I would use `WAREHOUSE_METERING_HISTORY` to distinguish query-attributed compute from idle consumption. I would examine auto-suspend settings, unnecessary warehouse runtime, repeated resume operations and inefficient application polling.

I would investigate `WAREHOUSE_EVENTS_HISTORY` to determine whether warehouse sizes, minimum cluster counts, scaling policies or other configuration properties changed. I would correlate those changes with administrative queries and deployment history.

If warehouse configurations remained unchanged, I would analyze `QUERY_HISTORY` and `QUERY_ATTRIBUTION_HISTORY` to identify queries whose execution time or credit consumption increased. I would compare query counts, parameterized query hashes, bytes scanned, partition pruning, disk spilling, retries, queuing and cache effectiveness.

I would then investigate table organization using pruning history and `SYSTEM$CLUSTERING_INFORMATION`. Poor clustering, historical backfills and frequent CDC updates can increase data scanning even when the business workload is unchanged.

Separately, I would analyze serverless features using `AUTOMATIC_CLUSTERING_HISTORY`, `PIPE_USAGE_HISTORY`, `SERVERLESS_TASK_HISTORY` and other feature-specific usage views. Increased clustering activity, ingestion costs, task execution frequency, materialized view maintenance or Query Acceleration could explain additional consumption.

Finally, I would quantify the contribution of each root cause, implement targeted remediation, and verify that credit consumption decreases without compromising performance, data correctness or business SLAs.

To prevent recurrence, I would implement cost anomaly detection, workload-normalized KPIs, query tagging, configuration governance, resource monitors, budgets and automated alerts.

**The fundamental principle is to optimize cost per successful business operation, rather than simply reducing warehouse size or total credit consumption.**
