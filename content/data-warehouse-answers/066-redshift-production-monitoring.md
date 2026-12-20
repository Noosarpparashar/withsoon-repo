# How would you monitor a production Redshift environment?

Monitoring a production Amazon Redshift environment involves much more than monitoring CPU utilization and storage consumption. A comprehensive monitoring strategy should provide visibility into infrastructure health, query performance, workload concurrency, data distribution, transaction conflicts, ingestion pipelines, data freshness, security, and operational costs.

The objective is to identify and resolve problems before they affect business-critical workloads.

For example, in an enterprise financial data warehouse supporting hundreds of dashboards, CDC pipelines, and analytical users, I would want to answer the following questions:

- Are business dashboards meeting their latency SLAs?
- Are ETL pipelines consuming resources required by BI users?
- Are queries waiting in workload management queues?
- Are expensive joins spilling intermediate results to disk?
- Is data distributed evenly across compute resources?
- Are concurrent transactions blocking each other?
- Are compute and storage costs increasing unnecessarily?
- Is the warehouse serving accurate and up-to-date data?

## 1. Production monitoring architecture

[data-warehouse-diagram:rs-monitor-architecture]

The SQL/CLI/Python fragments are independent reference scenarios, not a deployed monitoring stack. Provision the named resources, source/control schemas, roles and IAM/database permissions first. CLI continuation syntax is Bash. Query/session IDs are illustrative: identify current real objects and ownership before any maintenance/cancellation. No AWS call, alarm, notification or SQL operation is executed by this content update.

| Monitoring layer        | What to monitor                              | Tools                        |
| ----------------------- | -------------------------------------------- | ---------------------------- |
| Infrastructure          | CPU, disk, network, availability             | CloudWatch                   |
| Query performance       | Execution time, scans, spilling              | SYS monitoring views         |
| Workload management     | Queue length, concurrency, wait time         | WLM, CloudWatch              |
| Database health         | Locks, skew, statistics, transactions        | System tables and views      |
| Business and operations | Data freshness, pipeline failures, SLA, cost | Custom metrics, Airflow, SNS |

**CloudWatch tells you that something is wrong. Redshift system views help you determine why it is wrong.**

## 2. Which CloudWatch metrics would you monitor?

Amazon Redshift publishes provisioned cluster metrics under the `AWS/Redshift` namespace and Serverless metrics under `AWS/Redshift-Serverless`.

I would organize CloudWatch dashboards into infrastructure, query performance, workload management, storage, and cost monitoring.

### 2.1 Infrastructure and cluster health

| CloudWatch metric           | Purpose                            | Example alert threshold             |
| --------------------------- | ---------------------------------- | ----------------------------------- |
| `CPUUtilization`            | CPU consumption across nodes       | Above 85% for 15 minutes            |
| `HealthStatus`              | Cluster availability and health    | Unhealthy for 2 minutes             |
| `DatabaseConnections`       | Active database connections        | Above 80% of connection capacity    |
| `MaintenanceMode`           | Whether maintenance is in progress | Unexpected maintenance activity     |
| `ReadIOPS`                  | Disk read operations               | Significant deviation from baseline |
| `WriteIOPS`                 | Disk write operations              | Sustained abnormal increase         |
| `ReadLatency`               | Disk read latency                  | More than 2× baseline               |
| `WriteLatency`              | Disk write latency                 | More than 2× baseline               |
| `NetworkReceiveThroughput`  | Incoming network traffic           | Sustained abnormal throughput       |
| `NetworkTransmitThroughput` | Outgoing network traffic           | Sustained abnormal throughput       |

These are available through CloudWatch for provisioned Redshift, subject to metric-specific dimensions and availability.

The thresholds above are illustrative starting points rather than AWS-defined recommendations.

### Why should you monitor individual nodes?

Cluster-level CPU averages can hide serious performance problems.

Consider a Redshift cluster with four compute nodes:

### CPU utilization by compute node

[data-warehouse-diagram:rs-monitor-node-cpu]

The illustrative compute-node values **98%, 32%, 28%, 34%** average **48%**; maximum is **98%**. Actual cluster CPU metrics can aggregate the leader as well as compute nodes and have their own dimensions/statistics; this unweighted compute-only example is not necessarily the displayed cluster CloudWatch average.

The average utilization appears healthy, but Node 1 is almost fully saturated.

Possible reasons include:

- Poor distribution key selection.
- Uneven table distribution.
- Join-key skew.
- Uneven intermediate result processing.
- Large aggregations concentrated on a subset of slices.

Therefore, I would monitor both aggregate CPU utilization and individual node utilization.

### 2.2 Query performance and WLM metrics

| Metric                         | What it indicates                         |
| ------------------------------ | ----------------------------------------- |
| `QueryDuration`                | Average query completion time             |
| `QueriesCompletedPerSecond`    | Query throughput                          |
| `QueryRuntimeBreakdown`        | Time spent in different processing phases |
| `WLMQueueLength`               | Queries waiting for execution             |
| `WLMQueueWaitTime`             | Aggregate queue waiting time              |
| `WLMQueryDuration`             | Average query duration for a WLM queue    |
| `WLMQueriesCompletedPerSecond` | Throughput per WLM queue                  |
| `CommitQueueLength`            | Transactions waiting to commit            |

Choose the documented metric, dimensions, period and statistic for the deployment. QueryDuration/WLMQueryDuration are averages in microseconds; QueryRuntimeBreakdown and WLMQueueWaitTime use milliseconds, and the latter totals query waiting rather than reporting per-query P95. Several query metrics have five-minute publication intervals or single-node restrictions. Do not compare units/denominators as if they were interchangeable. See [provisioned metrics](https://docs.aws.amazon.com/redshift/latest/mgmt/metrics-listing.html).

### Example: Identifying a concurrency bottleneck

Suppose the business reports that dashboards that normally load within five seconds are suddenly taking two minutes.

### BI query queue during peak hours

[data-warehouse-diagram:rs-monitor-queue]

Explicit illustrative timing decomposition consistent with the pasted totals: normal **one second queue + four execution = five seconds**; peak **110 queue + five execution = 115 seconds**, approximately two minutes. The lost chart samples are not reconstructed. These are chosen inputs, not measured mutually exclusive categories for all Redshift counters.

The query execution time has increased by only one second, but queue waiting time has increased dramatically.

This is primarily a **workload concurrency problem rather than a SQL execution problem**.

Possible solutions include increasing concurrency capacity, enabling concurrency scaling, rescheduling ETL workloads, introducing materialized views, or separating BI workloads using Redshift Data Sharing.

### 2.3 Storage and cost monitoring

| Metric                                | Purpose                            |
| ------------------------------------- | ---------------------------------- |
| `PercentageDiskSpaceUsed`             | Disk pressure                      |
| `RedshiftManagedStorageTotalCapacity` | Managed storage capacity           |
| `TotalTableCount`                     | Growth in database objects         |
| `ConcurrencyScalingActiveClusters`    | Additional active compute clusters |
| `ConcurrencyScalingSeconds`           | Additional compute usage           |

For RA3 and other managed-storage configurations, local disk pressure and overall managed-storage consumption should be treated as separate concerns.

I would additionally use AWS Cost Explorer, AWS Budgets, and Redshift usage limits to monitor expenditure.

### 2.4 Redshift Serverless metrics

Serverless does not require customers to manage individual compute nodes. Consequently, monitoring focuses more on workload performance, allocated capacity, and resource consumption.

| Metric                  | Purpose                         |
| ----------------------- | ------------------------------- |
| `ComputeCapacity`       | Allocated RPU capacity          |
| `ComputeSeconds`        | RPU-seconds consumed            |
| `QueriesRunning`        | Concurrent running queries      |
| `QueriesQueued`         | Queries waiting for resources   |
| `QueryDuration`         | Query latency                   |
| `QueryRuntimeBreakdown` | Time spent in processing stages |
| `DatabaseConnections`   | Active connections              |
| `DataStorage`           | Storage consumption             |

The compute metrics are primarily associated with workgroups, while storage metrics are associated with namespaces.

ComputeSeconds measures RPU-seconds, not elapsed seconds; documented ComputeCapacity is a rounded interval-average allocation, not an instantaneous peak. Some Serverless compute metrics summarize the past 30 minutes, while query metrics use their own dimensions. Avoid adding overlapping rolling windows as unique consumption or treating a single capacity point as an exact invoice. If consumption doubles at unchanged useful throughput, investigate query/input changes, spills, scaling and cost scope. See [Serverless metrics](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-audit-logging.html).

[data-warehouse-diagram:rs-monitor-serverless]

## 3. What are SYS, STL, STV, SVL and SVV monitoring views?

Redshift provides internal system tables and views that expose database activity, execution statistics, resource consumption, and transaction information.

### 3.1 Differences between system view families

| Prefix | Purpose                                           | Nature                         | Examples             |
| ------ | ------------------------------------------------- | ------------------------------ | -------------------- |
| `SYS`  | Modern monitoring interface                       | Current and historical         | `SYS_QUERY_HISTORY`  |
| `STL`  | Historical system logs                            | Persisted logs                 | `STL_QUERY`          |
| `STV`  | Current system state                              | Transient snapshots            | `STV_INFLIGHT`       |
| `SVL`  | Detailed system log views                         | Derived monitoring information | `SVL_QUERY_SUMMARY`  |
| `SVV`  | System and catalog information                    | Current or combined metadata   | `SVV_TABLE_INFO`     |
| `SVCS` | Monitoring including concurrency scaling activity | Execution information          | `SVCS_QUERY_SUMMARY` |

Prefer supported SYS views for consistent monitoring, while using legacy provisioned views for their applicable diagnostic scope. Not every view or column supports every deployment/permission level; system-defined monitoring roles and restricted views can differ in coverage.

[data-warehouse-diagram:rs-monitor-view-families]

### 3.2 Important SYS monitoring views

| System view                 | Purpose                                       |
| --------------------------- | --------------------------------------------- |
| `SYS_QUERY_HISTORY`         | Query status, duration, queue time and errors |
| `SYS_QUERY_DETAIL`          | Execution steps, spilling, I/O and skew       |
| `SYS_QUERY_TEXT`            | Full query text                               |
| `SYS_QUERY_EXPLAIN`         | Query execution plans                         |
| `SYS_TRANSACTION_HISTORY`   | Transaction outcomes                          |
| `SYS_SESSION_HISTORY`       | Database sessions                             |
| `SYS_CONNECTION_LOG`        | Connection activity                           |
| `SYS_LOAD_HISTORY`          | Data ingestion history                        |
| `SYS_LOAD_ERROR_DETAIL`     | COPY operation errors                         |
| `SYS_UNLOAD_HISTORY`        | Data export history                           |
| `SYS_VACUUM_HISTORY`        | Vacuum operations                             |
| `SYS_ANALYZE_HISTORY`       | Statistics maintenance                        |
| `SYS_MV_REFRESH_HISTORY`    | Materialized view refresh history             |
| `SYS_EXTERNAL_QUERY_DETAIL` | External query execution                      |
| `SYS_SERVERLESS_USAGE`      | Serverless resource usage                     |

### 3.3 STL — Historical logging

STL tables are particularly useful when investigating events that have already occurred.

| Table                 | Purpose                          |
| --------------------- | -------------------------------- |
| `STL_QUERY`           | Historical query execution       |
| `STL_QUERYTEXT`       | SQL statement text               |
| `STL_WLM_QUERY`       | WLM queue and execution history  |
| `STL_ALERT_EVENT_LOG` | Query performance alerts         |
| `STL_LOAD_ERRORS`     | COPY failures                    |
| `STL_TR_CONFLICT`     | Historical transaction conflicts |
| `STL_COMMIT_STATS`    | Commit statistics                |
| `STL_WLM_RULE_ACTION` | Query monitoring rule actions    |

Example:

```sql
SELECT
    query,
    userid,
    starttime,
    endtime,
    aborted,
    DATEDIFF(second, starttime, endtime) AS duration_seconds,
    querytxt
FROM stl_query
WHERE starttime >= DATEADD(hour, -1, GETDATE())
ORDER BY duration_seconds DESC
LIMIT 20;
```

This helps identify historical expensive queries.

### 3.4 STV — Real-time system state

STV views expose transient operational information.

| View                        | Purpose                                 |
| --------------------------- | --------------------------------------- |
| `STV_INFLIGHT`              | Queries currently executing             |
| `STV_RECENTS`               | Running and recently completed queries  |
| `STV_LOCKS`                 | Current table locking activity          |
| `STV_WLM_QUERY_STATE`       | Current WLM query state                 |
| `STV_WLM_QUERY_QUEUE_STATE` | Queries waiting in WLM queues           |
| `STV_QUERY_METRICS`         | Resource consumption of running queries |
| `STV_SLICES`                | Slice information                       |

Example:

```sql
SELECT
    query,
    service_class,
    TRIM(state) AS query_state,
    queue_time / 1000000.0 AS queue_seconds,
    exec_time / 1000000.0 AS execution_seconds
FROM stv_wlm_query_state
ORDER BY queue_time DESC;
```

This is useful for real-time investigation of a provisioned cluster's WLM state.

### 3.5 SVL — Detailed execution analysis

| View                        | Purpose                            |
| --------------------------- | ---------------------------------- |
| `SVL_QUERY_SUMMARY`         | Query execution steps              |
| `SVL_QUERY_REPORT`          | Slice-level execution statistics   |
| `SVL_QUERY_METRICS_SUMMARY` | Query resource consumption summary |
| `SVL_QUERY_QUEUE_INFO`      | Queue performance                  |
| `SVL_S3QUERY_SUMMARY`       | Spectrum execution statistics      |

For example, if a query takes 20 minutes, `SVL_QUERY_SUMMARY` can help identify expensive scan, join, sort, redistribution, and disk-based operations.

### 3.6 Important production considerations

System monitoring data has limited retention. I would not treat the native monitoring views as a permanent observability repository.

I would periodically export monitoring data into S3 or a separate monitoring platform for 90-day or one-year historical analysis.

Another important consideration is query identifiers.

SYS user-query IDs and legacy STL/SVL child-query IDs have different scopes; do not directly join them by equality. Preserve deployment, query UUID where available, child sequence, plan IDs and collection time, and use supported child/text mapping evidence when crossing view families. Current STV states are snapshots rather than a durable event history.

[data-warehouse-diagram:rs-monitor-history]

## 4. How do you identify long-running and queued queries?

A long-running query is not necessarily computationally expensive. Its total latency can include multiple processing phases.

### Query lifecycle

[data-warehouse-diagram:rs-monitor-query-lifecycle]

Conceptual request lifecycle: planning, admission, execution and delivery, with possible lock/provisioning/other delays. Reported timing scopes can overlap; do not sum every field to recreate wall-clock elapsed time.

### 4.1 Identify currently active long-running queries

The preferred modern approach is `SYS_QUERY_HISTORY`.

```sql
SELECT
    query_id,
    session_id,
    user_id,
    database_name,
    TRIM(status) AS status,
    start_time,

    DATEDIFF(
        second, start_time, GETDATE()
    ) AS active_age_seconds,

    queue_time / 1000000.0 AS queue_seconds,

    execution_time / 1000000.0 AS execution_seconds,

    lock_wait_time / 1000000.0 AS lock_wait_seconds,

    TRIM(query_text) AS query_text

FROM sys_query_history

WHERE status IN (
    'running',
    'queued',
    'planning',
    'returning'
)

AND start_time < DATEADD(minute, -5, GETDATE())

ORDER BY start_time;
```

The predicate is strictly older than five minutes. The illustrative queued row with a rounded age of 300 seconds can represent an actual age just over 300 (for example 300.5), but a request exactly at the cutoff is not selected. GETDATE() and session/system timestamps must use the intended consistent time basis.

The wall-clock age is calculated separately because runtime counters for active queries may not yet contain their final accumulated values.

### Example output

| Query ID | Status  | Age    | Queue | Execution | Lock wait |
| -------- | ------- | ------ | ----- | --------- | --------- |
| 1001     | Running | 1,200s | 2s    | 1,198s    | 0s        |
| 1002     | Queued  | 300s   | 300s  | 0s        | 0s        |
| 1003     | Running | 600s   | 1s    | 599s      | 590s      |
| 1004     | Running | 900s   | 5s    | 895s      | 0s        |

Each query requires a different investigation.

| Query | Likely problem      | Next action                          |
| ----- | ------------------- | ------------------------------------ |
| 1001  | Expensive execution | Inspect execution plan               |
| 1002  | Resource contention | Investigate WLM                      |
| 1003  | Lock contention     | Identify blocking transaction        |
| 1004  | Expensive execution | Investigate spilling, scans and skew |

Lock-wait measurements can overlap with other elapsed-time categories; these counters should not always be treated as mutually exclusive.

### 4.2 Identify queued queries

```sql
SELECT
    query_id,
    session_id,
    user_id,
    start_time,

    DATEDIFF(
        second, start_time, GETDATE()
    ) AS age_seconds,

    queue_time / 1000000.0 AS queue_seconds,

    TRIM(query_text) AS query_text

FROM sys_query_history

WHERE status = 'queued'

ORDER BY start_time;
```

For provisioned clusters, the dedicated WLM queue view also provides queue-entry information.

```sql
SELECT
    service_class,
    position,
    task,
    start_time,
    DATEDIFF(
        second, start_time, GETDATE()
    ) AS waiting_seconds
FROM stv_wlm_query_queue_state
ORDER BY waiting_seconds DESC;
```

This helps determine how long queries have been waiting for WLM resources.

### 4.3 Identify historical slow queries

```sql
SELECT
    query_id,
    query_type,
    status,
    start_time,

    elapsed_time / 1000000.0 AS elapsed_seconds,

    queue_time / 1000000.0 AS queue_seconds,

    execution_time / 1000000.0 AS execution_seconds,

    lock_wait_time / 1000000.0 AS lock_seconds,

    TRIM(query_text) AS query_text

FROM sys_query_history

WHERE start_time >= DATEADD(day, -1, GETDATE())

AND status IN ('success', 'failed', 'canceled')

ORDER BY elapsed_time DESC

LIMIT 50;
```

This produces a list of queries that are candidates for optimization.

### 4.4 Monitor P95 and P99 query latency

Average query latency is insufficient for production monitoring because a few extremely slow queries can have a significant impact on user experience.

```sql
SELECT
    DATE_TRUNC('hour', start_time) AS hour,

    COUNT(*) AS query_count,

    AVG(elapsed_time) / 1000000.0 AS avg_seconds,

    PERCENTILE_CONT(0.95)
        WITHIN GROUP (ORDER BY elapsed_time)
        / 1000000.0 AS p95_seconds,

    PERCENTILE_CONT(0.99)
        WITHIN GROUP (ORDER BY elapsed_time)
        / 1000000.0 AS p99_seconds

FROM sys_query_history

WHERE start_time >= DATEADD(day, -1, GETDATE())

AND status = 'success'

AND query_type = 'SELECT'

GROUP BY 1

ORDER BY 1;
```

In production, I would calculate percentiles separately for BI, ETL, and ad hoc workloads.

### Example query latency distribution

[data-warehouse-diagram:rs-monitor-percentiles]

Illustrative success-latency distribution: **P50 2.1 seconds**, **mean 4.8**, **P95 18**, **P99 120**. Quantiles can be interpolated/rounded and ties matter, so P99 does not literally prove exactly one percent of rows are at least 120 seconds. Inspect the real tail and business workload.

Although the average latency is below five seconds, approximately 1% of queries take two minutes or longer.

I would also monitor failed and canceled queries separately to prevent successful-query latency statistics from hiding failures.

### 4.5 Investigate query execution steps

After identifying a problematic query, examine `SYS_QUERY_DETAIL`.

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS step_name,

    duration / 1000000.0 AS segment_duration_seconds,

    input_rows,
    output_rows,
    input_bytes,
    output_bytes,

    data_skewness,
    time_skewness,

    spilled_block_local_disk,
    spilled_block_remote_disk

FROM sys_query_detail

WHERE query_id = 1001

AND LOWER(TRIM(metrics_level)) = 'step'

ORDER BY duration DESC;
```

This helps identify expensive joins, excessive scanning, sort operations, data skew, and local or remote disk spilling.

Keep explicit step-level filters and compound query/child/stream/segment/step identities for counters. SYS duration/start/end are recorded at segment granularity even on step rows; duration cannot be summed across steps as wall time or assigned as one operator’s exclusive time. Parallel segments overlap too. Inspect plan/operator mapping and actual counters.

[data-warehouse-diagram:rs-monitor-steps]

### 4.6 Troubleshooting based on observed symptoms

| Observation               | Likely cause                                | Recommended action                     |
| ------------------------- | ------------------------------------------- | -------------------------------------- |
| High queue time           | Workload contention                         | Adjust WLM or scaling                  |
| High execution time       | Expensive SQL                               | Inspect execution plan                 |
| High lock wait            | Blocking transaction                        | Investigate locks                      |
| High disk spilling        | Memory pressure                             | Rewrite joins or aggregations          |
| High data skewness        | Uneven distribution                         | Investigate join and distribution keys |
| High compile time         | Query complexity or compilation overhead    | Review query generation patterns       |
| High returning time       | Large result set or slow client consumption | Reduce returned data                   |
| High external scan volume | Inefficient Spectrum query                  | Improve partition pruning              |

## 5. How do you monitor storage utilization?

Storage monitoring should happen at both cluster and table levels.

### 5.1 Cluster-level monitoring

For provisioned clusters, I would monitor:

- Disk utilization.
- Individual node disk pressure.
- Managed-storage consumption and capacity.
- Daily and weekly storage growth.
- Temporary storage consumption.
- Storage usage associated with snapshots and backups.

For dense-compute configurations such as DC2, local disk availability directly limits persistent data storage.

For RA3, persistent managed storage is decoupled from compute capacity. However, local storage and temporary execution pressure can still affect query performance.

### 5.2 Identify the largest tables

```sql
SELECT
    table_id,
    "schema" AS schema_name,
    "table" AS table_name,
    size AS size_mb,

    ROUND(
        size / 1024.0, 2
    ) AS size_gib,

    pct_used,
    tbl_rows,
    estimated_visible_rows,
    unsorted,
    stats_off,
    skew_rows,
    diststyle

FROM svv_table_info

ORDER BY size DESC

LIMIT 20;
```

`SVV_TABLE_INFO` provides table size, distribution, compression, sorting, and statistics information for non-empty user tables and materialized views in the connected database.

### Example output

### Largest warehouse tables

[data-warehouse-diagram:rs-monitor-large-tables]

Illustrative decimal table volumes: fact_transactions **2,400 GB**, fact_payments **1,200**, fact_events **850**, fact_accounts **350**, dim_customer **80**; sum **4,880 GB**. These are stated display inputs, separate from the SQL’s reported MB-block/1024 GiB-style conversion and from total billable managed storage/backups.

This allows the operations team to identify which tables are driving storage consumption.

### 5.3 Monitor deleted rows and storage reclamation

Redshift updates and deletes can leave obsolete row versions that consume storage until cleanup occurs.

```sql
SELECT
    table_id,
    "schema",
    "table",
    tbl_rows,
    estimated_visible_rows,

    tbl_rows - estimated_visible_rows
        AS estimated_deleted_rows,

    ROUND(
        100.0 *
        (tbl_rows - estimated_visible_rows)
        / NULLIF(tbl_rows, 0),
        2
    ) AS estimated_deleted_pct,

    size AS size_mb

FROM svv_table_info

WHERE tbl_rows > 0

ORDER BY estimated_deleted_rows DESC;
```

Suppose a CDC-based payments table has the following statistics:

| Attribute                     | Value       |
| ----------------------------- | ----------- |
| Total physical rows           | 500 million |
| Estimated visible rows        | 350 million |
| Estimated obsolete rows       | 150 million |
| Estimated obsolete percentage | 30%         |

Possible causes include frequent MERGE operations, UPDATE statements, hard deletes, and insufficient cleanup.

The **500 million physical − 350 million estimated visible = 150 million / 30%** illustration is a derived estimate, not an exact transaction-consistent deleted-row count. Metadata can lag, denominators can be NULL/zero and collection states can differ; investigate anomalous/negative estimates rather than treating them as valid negative obsolete rows. Inspect automatic cleanup and actual scan/storage benefit first.

[data-warehouse-diagram:rs-monitor-maintenance]

### 5.4 Monitor unsorted rows and stale statistics

```sql
SELECT
    table_id,
    "schema",
    "table",
    size AS size_mb,
    unsorted,
    stats_off,
    vacuum_sort_benefit

FROM svv_table_info

WHERE unsorted > 20
   OR stats_off > 20

ORDER BY size DESC;
```

Interpretation:

| Column                   | Meaning                                                       |
| ------------------------ | ------------------------------------------------------------- |
| `unsorted`               | Percentage of unsorted rows                                   |
| `stats_off`              | Degree of statistics staleness                                |
| `vacuum_sort_benefit`    | Estimated potential scan-performance improvement from sorting |
| `tbl_rows`               | Row count including obsolete rows                             |
| `estimated_visible_rows` | Estimated currently visible rows                              |

The `stats_off` value ranges from zero for current statistics to 100 for maximally stale statistics.

Possible maintenance commands:

```sql
ANALYZE public.fact_transactions;
```

```sql
VACUUM SORT ONLY public.fact_transactions;
```

```sql
VACUUM DELETE ONLY public.fact_transactions;
```

However, I would not automatically vacuum every table that crosses an arbitrary unsorted-row threshold. Table size, query frequency, expected performance benefit, automatic maintenance activity, and available capacity should determine the action.

### 5.5 Forecast storage exhaustion

Instead of waiting until disk utilization reaches a critical threshold, monitor the growth rate.

### Storage capacity forecasting calculator

[data-warehouse-diagram:rs-monitor-capacity]

Fixed-capacity model: **10,000 GB capacity**, **8,200 used**, **100 GB/day net growth**. Utilization **82%**, remaining **1,800 GB**, estimated **18 days**. This assumes positive constant net growth, no reclamation and unchanged capacity. It is not a prediction of local SSD cache exhaustion for automatically managed RMS or a complete account quota model.

For the default example, storage exhaustion is estimated to occur in 18 days. An alert can be generated well before the actual capacity limit is reached.

## 6. How do you monitor distribution skew?

Redshift distributes data across compute slices. Ideally, each slice should process a reasonably balanced amount of data.

There are two important types of skew.

| Type            | Description                                 |
| --------------- | ------------------------------------------- |
| Storage skew    | Uneven distribution of stored table data    |
| Processing skew | Uneven distribution of query execution work |

### 6.1 Storage skew

### Balanced versus skewed distribution

[data-warehouse-diagram:rs-monitor-storage-skew]

Balanced **25/25/25/25 million rows** gives max/min **1.0**; skewed **70/10/10/10 million** gives **7.0**. Each totals **100 million**, but the slowest required slice can dominate completion.

Although both tables contain 100 million rows, the skewed table places 70 million rows on a single slice.

Parallel operations can be limited by the slowest slice.

### 6.2 Identify skewed tables

```sql
SELECT
    table_id,
    "schema",
    "table",
    diststyle,
    skew_rows,
    tbl_rows,
    size AS size_mb

FROM svv_table_info

WHERE skew_rows > 2

ORDER BY skew_rows DESC;
```

The `skew_rows` metric represents the ratio between the maximum and minimum row counts across slices.

**Storage-skew illustration = maximum slice rows / minimum slice rows**, when the minimum is nonzero. Empty slices/NULL or nonapplicable metadata require separate interpretation rather than dividing blindly.

Example interpretation:

| Skew ratio | Illustrative interpretation             |
| ---------- | --------------------------------------- |
| 1.0        | Perfectly balanced                      |
| 1.0–1.2    | Generally well balanced                 |
| 1.2–2.0    | Moderate skew                           |
| 2.0–5.0    | Requires investigation for large tables |
| Above 5.0  | Potentially severe skew                 |

These are operational heuristics, not official severity thresholds.

### 6.3 Identify the cause of skew

Suppose `fact_transactions` is distributed on `country_code`.

```sql
SELECT
    country_code,
    COUNT(*) AS row_count
FROM fact_transactions
GROUP BY country_code
ORDER BY row_count DESC;
```

Example:

| Country | Rows        |
| ------- | ----------- |
| IN      | 700 million |
| US      | 100 million |
| UK      | 80 million  |
| DE      | 70 million  |
| Others  | 50 million  |

Because one distribution-key value accounts for 70% of the data, hashing on that value can concentrate most of the rows on one slice.

Possible solutions include selecting a higher-cardinality distribution key such as `customer_id` or `account_id`, using `DISTSTYLE EVEN`, or allowing automatic table optimization to manage distribution.

The country counts total **one billion**, with IN **70%**; a single key’s hash can concentrate its rows, while other keys can collide too. Select distribution from measured joins, key types, NULL/hot-key frequencies and scan behavior. Balanced storage alone does not guarantee balanced execution or minimum redistribution.

### 6.4 Monitor processing skew

A table can be evenly distributed at rest but become skewed during query execution.

For example:

```sql
SELECT
    merchant_id,
    SUM(transaction_amount)
FROM fact_transactions
GROUP BY merchant_id;
```

If one merchant generates most transactions, redistribution and aggregation operations may concentrate work on a subset of slices.

Identify processing skew using:

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS step_name,
    data_skewness,
    time_skewness,
    input_rows,
    output_rows,
    duration / 1000000.0 AS segment_duration_seconds

FROM sys_query_detail

WHERE query_id = 1001

AND LOWER(TRIM(metrics_level)) = 'step'

ORDER BY time_skewness DESC;
```

SYS data/time skewness values are percentage-style metrics, different from the SVV row ratio. The revised query includes child/stream identities and an explicit metrics-level filter. Segment duration is shared on step rows, not exclusive step runtime.

[data-warehouse-diagram:rs-monitor-processing-skew]

### 6.5 Slice-level analysis for provisioned clusters

```sql
SELECT
    slice,
    segment,
    step,
    label,
    rows,
    bytes,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    is_diskbased

FROM svl_query_report

WHERE query = 12345

ORDER BY segment, step, elapsed_time DESC;
```

This can reveal that one slice is processing substantially more rows than others or spending much longer on the same execution step.

Here, 12345 is an illustrative legacy child-query ID, not the SYS ID 1001. Identify the actual mapped record and deployment scope; repeated legacy timings also need their documented execution granularity.

### 6.6 Resolving skew in production

| Problem                          | Solution                                                    |
| -------------------------------- | ----------------------------------------------------------- |
| Low-cardinality distribution key | Choose a higher-cardinality key                             |
| NULL-heavy distribution key      | Evaluate a different distribution key                       |
| Hot customer or merchant         | Pre-aggregate or redesign processing                        |
| Intermediate join skew           | Filter or aggregate before joining                          |
| Small dimension redistribution   | Consider `DISTSTYLE ALL`                                    |
| Large skewed table               | Evaluate redistribution or automatic optimization           |
| Temporary query-specific skew    | Materialize intermediate results with suitable distribution |

Changing the distribution style of a multi-terabyte table can require substantial resources and data movement. I would validate the improvement on representative workloads before modifying a critical production table.

## 7. How do you detect locking and transaction conflicts?

Redshift uses transaction isolation, MVCC, and locking to maintain consistency during concurrent database operations.

However, concurrent ETL pipelines, DDL operations, long transactions, and overlapping writes can introduce contention.

### 7.1 Understand different transaction problems

| Problem                | Meaning                                                         |
| ---------------------- | --------------------------------------------------------------- |
| Lock waiting           | A transaction is waiting for an incompatible lock               |
| Blocking               | One transaction prevents another from acquiring a required lock |
| Deadlock               | Transactions have circular lock dependencies                    |
| Serialization conflict | Concurrent operations violate required isolation guarantees     |
| Commit contention      | Transactions are delayed during commit processing               |

These are related but not identical problems.

### 7.2 Example of a blocking transaction

Session A:

```sql
BEGIN;

LOCK TABLE fact_transactions;

UPDATE fact_transactions
SET processing_status = 'COMPLETED'
WHERE transaction_date = CURRENT_DATE;

-- Transaction remains open.
```

Session B:

```sql
SELECT SUM(transaction_amount)
FROM fact_transactions;
```

Because Session A explicitly holds an exclusive table lock, Session B can be blocked until the lock is released.

This demonstration intentionally leaves an exclusive-lock transaction open. Use isolated test data, verify ownership and explicitly roll back/commit when finished; it is not an unattended production script. Ordinary MVCC read/write interaction differs from this explicit exclusive-lock case.

[data-warehouse-diagram:rs-monitor-locking]

### 7.3 Identify current transactions and locks

```sql
SELECT
    txn_owner,
    txn_db,
    xid,
    pid,
    txn_start,

    DATEDIFF(
        second, txn_start, GETDATE()
    ) AS transaction_age_seconds,

    lock_mode,
    lockable_object_type,
    relation,
    granted

FROM svv_transactions

ORDER BY txn_start;
```

Important columns:

| Column      | Meaning                            |
| ----------- | ---------------------------------- |
| `xid`       | Transaction identifier             |
| `pid`       | Process/session identifier         |
| `txn_start` | Transaction start time             |
| `lock_mode` | Lock requested or held             |
| `relation`  | Table identifier                   |
| `granted`   | Whether the lock has been acquired |

A `granted = false` record indicates a pending lock request.

### 7.4 Identify potential blocking sessions

```sql
SELECT
    waiting.txn_db AS database_name,
    waiting.pid AS waiting_pid,
    waiting.xid AS waiting_xid,
    waiting.txn_owner AS waiting_user,
    waiting.lock_mode AS requested_lock,

    holding.pid AS potential_blocking_pid,
    holding.xid AS blocking_xid,
    holding.txn_owner AS blocking_user,
    holding.lock_mode AS held_lock,

    waiting.relation AS table_id,

    DATEDIFF(
        second,
        waiting.txn_start,
        GETDATE()
    ) AS waiting_transaction_age_seconds

FROM svv_transactions waiting

JOIN svv_transactions holding

    ON waiting.txn_db = holding.txn_db
    AND waiting.relation = holding.relation
    AND waiting.pid <> holding.pid

WHERE waiting.granted = false

AND holding.granted = true

AND waiting.lockable_object_type = 'relation'
AND holding.lockable_object_type = 'relation'

ORDER BY waiting.txn_start;
```

Example output:

| Waiting PID | Potential blocker | Table ID | Transaction age |
| ----------- | ----------------- | -------- | --------------- |
| 30221       | 30110             | 109820   | 540s            |
| 30222       | 30110             | 109820   | 380s            |
| 30225       | 30110             | 109820   | 210s            |

This identifies candidate blocking sessions sharing the same relation. Actual blocking depends on lock-mode compatibility, so the results require verification.

Transaction age is not exact lock-wait duration, and compatible holders are not necessarily blockers. Match database/object identity, lock mode and live transaction/session evidence, especially if identifiers can be reused across collection windows.

### 7.5 Investigate what the blocking session is doing

```sql
SELECT
    query_id,
    session_id,
    transaction_id,
    status,
    start_time,
    end_time,
    TRIM(query_text) AS query_text

FROM sys_query_history

WHERE session_id = 30110

ORDER BY start_time DESC

LIMIT 20;
```

Sometimes the blocking session is not executing any SQL. It may have completed an UPDATE but forgotten to commit the transaction.

This is why monitoring only running queries is insufficient. Open transaction age must also be monitored.

### 7.6 Detect historical transaction conflicts

For provisioned clusters:

```sql
SELECT *
FROM stl_tr_conflict
ORDER BY abort_time DESC
LIMIT 50;
```

`STL_TR_CONFLICT` records transaction conflicts associated with canceled transactions.

For modern transaction monitoring:

```sql
SELECT
    transaction_id,
    user_id,
    isolation_level,
    status,
    transaction_start_time,
    commit_start_time,
    commit_end_time

FROM sys_transaction_history

WHERE status = 'rolledback'

AND transaction_start_time >=
    DATEADD(day, -1, GETDATE())

ORDER BY transaction_start_time DESC;
```

A rollback is not necessarily a transaction conflict. It could be an explicit application rollback or the result of another error. I would correlate transaction outcomes with query error messages.

### 7.7 Detect queries that succeeded but transactions that failed

A SQL statement can execute successfully while its enclosing transaction ultimately rolls back.

```sql
SELECT
    q.query_id,
    q.transaction_id,
    q.query_type,
    q.status AS query_status,
    t.status AS transaction_status,
    TRIM(q.query_text) AS query_text

FROM sys_query_history q

JOIN sys_transaction_history t
    ON q.transaction_id = t.transaction_id

WHERE q.status = 'success'

AND t.status = 'rolledback'

AND q.start_time >=
    DATEADD(hour, -24, GETDATE());
```

A successful statement in a rolled-back enclosing transaction did not publish its business effect. Correlate transaction outcome and committed source/output progress, rather than considering a query success sufficient pipeline success. SYS_TRANSACTION_HISTORY is a restricted view; provide authorized coverage rather than assuming SYS:MONITOR alone exposes everything.

[data-warehouse-diagram:rs-monitor-transactions]

### 7.8 Resolve blocking transactions

First, determine whether the blocking transaction belongs to a critical ETL or business process.

If appropriate, an authorized operator can cancel an active query:

```sql
CANCEL 30110;
```

Alternatively, terminate the session:

```sql
SELECT PG_TERMINATE_BACKEND(30110);
```

Canceling a query does not necessarily resolve an idle open transaction. Terminating a session forces its uncommitted work to roll back, although rollback and cleanup may take time.

Revalidate the current PID/session/transaction, identity and affected workload before an authorized cancellation; PIDs are not permanent object identifiers. The sample CANCEL/PG_TERMINATE_BACKEND is illustrative. Cancellation may leave an idle open transaction and rollback/cleanup can take time; elapsed age alone does not establish a safe kill decision.

### 7.9 Prevent locking and transaction conflicts

I would adopt the following design principles:

- Keep transactions short.
- Avoid waiting for external API calls inside database transactions.
- Commit or roll back explicitly.
- Avoid overlapping MERGE operations against the same target table when unnecessary.
- Access tables in a consistent order across ETL pipelines.
- Schedule disruptive DDL operations during maintenance windows.
- Implement bounded retries with exponential backoff for retryable transaction conflicts.
- Ensure CDC and MERGE operations are idempotent so transaction retries do not introduce duplicates.

## 8. How would you implement automated alerts?

I would implement automated alerting at three levels:

1. Native CloudWatch alarms for infrastructure and workload metrics.
2. SQL-based custom monitoring for database-specific problems.
3. Query Monitoring Rules for controlling resource-intensive queries.

### 8.1 Native CloudWatch alarms

**Amazon Redshift**

CPU, queues, disk, health

**Amazon CloudWatch**

Metrics and alarm evaluation

**Amazon SNS**

Notification distribution

Email

Slack / Teams

On-call system

Chat and incident-management delivery can use an appropriate notification integration or Lambda adapter.

### Example alarm configuration

Using AWS CLI:

```bash
aws cloudwatch put-metric-alarm \
  --region ap-south-1 \
  --alarm-name redshift-prod-high-cpu \
  --namespace AWS/Redshift \
  --metric-name CPUUtilization \
  --dimensions Name=ClusterIdentifier,Value=prod-redshift \
  --statistic Average \
  --period 300 \
  --evaluation-periods 3 \
  --datapoints-to-alarm 3 \
  --threshold 85 \
  --comparison-operator GreaterThanThreshold \
  --treat-missing-data missing \
  --alarm-actions arn:aws:sns:ap-south-1:123456789012:redshift-alerts
```

This creates the reviewed cluster-level metric alarm configuration; it is not a per-second CPU guarantee. Three breaching five-minute period averages can satisfy the three-of-three policy, subject to CloudWatch evaluation/missing-data behavior. The explicit Region matches the sample SNS ARN. Verify topic permissions/subscriptions, appropriate statistic/dimensions and separate recovery/missing-collector alarms.

[data-warehouse-diagram:rs-monitor-alarms]

For production, I would deploy such alarms using Terraform, AWS CDK, or CloudFormation rather than configuring them manually.

I would additionally configure individual node alarms, because this example monitors cluster-level CPU.

### 8.2 Recommended production alert thresholds

The following is an illustrative starting configuration.

| Monitoring condition        | Warning                    | Critical                   |
| --------------------------- | -------------------------- | -------------------------- |
| CPU utilization             | Above 75% for 15 min       | Above 90% for 10 min       |
| Fixed-capacity disk usage   | Above 75%                  | Above 90%                  |
| Cluster health              | Transient unhealthy status | Sustained unhealthy status |
| BI queue size               | Above 20                   | Above 50                   |
| BI queue waiting time (P95) | Above 10 sec               | Above 30 sec               |
| BI query latency (P95)      | Above 5 sec                | Above 15 sec               |
| ETL query duration          | Above 1.5× baseline        | Above 2× baseline          |
| Lock wait                   | Above 60 sec               | Above 300 sec              |
| Open transaction age        | Above 15 min               | Above 30 min               |
| Large table storage skew    | Above 2                    | Above 4                    |
| Transaction conflict rate   | Above baseline             | Sustained failures         |
| Data freshness              | Approaching SLA            | SLA breached               |
| Compute expenditure         | Above 80% of budget        | Above 100% of budget       |

These values must be calibrated for workload size, latency requirements, business criticality, and available resources.

For example, a 30-minute ETL query may be normal, whereas a 30-second interactive dashboard query could be unacceptable.

## 9. Implement SQL-based custom monitoring using Lambda

CloudWatch's native metrics do not expose every database-specific condition required for production observability.

For example, I may want to monitor:

- Number of blocked transactions.
- Oldest open transaction.
- Number of long-running BI queries.
- Number of heavily skewed tables.
- Number of tables with stale statistics.
- Number of failed COPY operations.
- Data freshness lag.
- Materialized view refresh failures.

These can be collected through SQL and published as custom CloudWatch metrics.

### 9.1 Architecture

[data-warehouse-diagram:rs-monitor-collector]

Scheduler → bounded SQL collector through the asynchronous Redshift Data API → validated custom gauges and success heartbeat → configured alarms and notification integrations. A failed collection is unknown, not a healthy zero. No actual notifications or deployment are performed here.

### 9.2 Monitoring SQL

```sql
SELECT
    COUNT(*) AS long_running_queries,

    COALESCE(
        MAX(
            DATEDIFF(
                second, start_time, GETDATE()
            )
        ),
        0
    ) AS oldest_query_seconds

FROM sys_query_history

WHERE status = 'running'

AND start_time < DATEADD(minute, -10, GETDATE())

AND session_id <> PG_BACKEND_PID();
```

### 9.3 Example Lambda implementation

```python
import hashlib
import json
import os
import time
from datetime import datetime, timezone

import boto3
from botocore.config import Config

SDK = Config(connect_timeout=2, read_timeout=3,
             retries={"mode": "standard", "total_max_attempts": 1})
redshift = boto3.client("redshift-data", config=SDK)
cloudwatch = boto3.client("cloudwatch", config=SDK)
DATABASE = os.environ["DATABASE"]
SECRET_ARN = os.environ["SECRET_ARN"]
CLUSTER = os.environ.get("CLUSTER_IDENTIFIER")
WORKGROUP = os.environ.get("WORKGROUP_NAME")
if bool(CLUSTER) == bool(WORKGROUP):
    raise ValueError("Configure exactly one cluster or workgroup")
TARGET = ({"ClusterIdentifier": CLUSTER} if CLUSTER
          else {"WorkgroupName": WORKGROUP})
WAREHOUSE = CLUSTER or WORKGROUP
SQL = """SELECT
    COUNT(*) AS long_running_queries,

    COALESCE(
        MAX(
            DATEDIFF(
                second, start_time, GETDATE()
            )
        ),
        0
    ) AS oldest_query_seconds

FROM sys_query_history

WHERE status = 'running'

AND start_time < DATEADD(minute, -10, GETDATE())

AND session_id <> PG_BACKEND_PID();"""

def integer_cell(cell):
    if "longValue" in cell:
        return int(cell["longValue"])
    if "stringValue" in cell:
        return int(cell["stringValue"])
    raise ValueError("Expected non-null integer monitoring result")

def lambda_handler(event, context):
    # Stable retry input; do not replace an EventBridge event ID on retry.
    event_id = event.get("id") or context.aws_request_id
    token = hashlib.sha256(json.dumps(
        [str(event_id), TARGET, DATABASE, SECRET_ARN, SQL], sort_keys=True
    ).encode()).hexdigest()
    budget = min(40.0, context.get_remaining_time_in_millis() / 1000 - 30)
    if budget <= 0:
        raise TimeoutError("Insufficient collector time budget")
    deadline = time.monotonic() + budget
    statement_id = None
    terminal = False
    try:
        response = redshift.execute_statement(
            **TARGET, Database=DATABASE, SecretArn=SECRET_ARN,
            Sql=SQL, ClientToken=token
        )
        statement_id = response["Id"]
        while time.monotonic() < deadline:
            state = redshift.describe_statement(Id=statement_id)["Status"]
            if state == "FINISHED":
                terminal = True
                break
            if state in {"FAILED", "ABORTED"}:
                terminal = True
                raise RuntimeError("Monitoring statement " + state)
            time.sleep(min(1.0, max(0.0, deadline - time.monotonic())))
        else:
            raise TimeoutError("Monitoring statement exceeded polling budget")

        result = redshift.get_statement_result(Id=statement_id)
        records = result.get("Records", [])
        if result.get("NextToken") or len(records) != 1 or len(records[0]) != 2:
            raise ValueError("Unexpected monitoring result shape")
        count, oldest = map(integer_cell, records[0])
        if count < 0 or oldest < 0:
            raise ValueError("Invalid negative monitoring gauge")
        dimensions = [{"Name": "Warehouse", "Value": WAREHOUSE}]
        observed_at = datetime.now(timezone.utc)
        cloudwatch.put_metric_data(
            Namespace="Custom/RedshiftMonitoring",
            MetricData=[
                {"MetricName": "LongRunningQueryCount", "Value": count,
                 "Unit": "Count", "Dimensions": dimensions,
                 "Timestamp": observed_at},
                {"MetricName": "OldestLongRunningQueryAge", "Value": oldest,
                 "Unit": "Seconds", "Dimensions": dimensions,
                 "Timestamp": observed_at},
                {"MetricName": "CollectorSuccessHeartbeat", "Value": 1,
                 "Unit": "Count", "Dimensions": dimensions,
                 "Timestamp": observed_at}
            ]
        )
        return {"statement_id": statement_id, "long_running_queries": count}
    except Exception:
        if statement_id and not terminal:
            try:
                # Best effort: only this collector's own diagnostic statement.
                redshift.cancel_statement(Id=statement_id)
            except Exception:
                pass  # Monitor failed invocations/orphaned statement IDs separately.
        raise
```

The completed reference supports exactly one CLUSTER_IDENTIFIER or WORKGROUP_NAME, plus DATABASE and SECRET_ARN. It polls terminal Data API state before fetching the one-row aggregate, publishes gauges only after validation and best-effort cancels only its own unfinished diagnostic on failure/timeout. Set a Lambda timeout of at least 120 seconds for this bounded sample and review SDK/remaining-time budgets, permissions and failure destinations.

This is a locally syntax/control-flow checked reference, not a deployment-tested production Lambda. Configure Data API execute/describe/result/cancel, Secrets Manager/KMS access, CloudWatch publication and the database monitoring role separately. The stable EventBridge event ID supplies an idempotency-token input; retain the same event on retry within the API token lifetime. A hard timeout/ambiguous API failure can still leave work needing reconciliation. Metrics are gauges: prefer Maximum/appropriate gauge aggregation, not Sum as a count of incidents. Exact once-only metric publication would require additional durable coordination.

### 9.4 Production implementation considerations

| Consideration            | Recommended approach                                                    |
| ------------------------ | ----------------------------------------------------------------------- |
| Authentication           | IAM and Secrets Manager                                                 |
| Database permissions     | Dedicated monitoring identity                                           |
| Cross-user visibility    | Appropriate monitoring privileges                                       |
| Monitoring frequency     | Frequent for locks and query status; less frequent for table statistics |
| Query timeout            | Bound monitoring query execution                                        |
| Failure handling         | Retries, error alarms, failure destinations                             |
| High-cardinality metrics | Keep query IDs in logs rather than CloudWatch dimensions                |
| Duplicate execution      | Control Lambda concurrency and make collection retry-safe               |
| Collector availability   | Publish and monitor a heartbeat                                         |
| Sensitive information    | Restrict or redact SQL text and error details                           |

Bound collector concurrency and load. Monitor Lambda Errors, failures and missing success heartbeat independently; no zero healthy gauge should be emitted when collection/parse/publication fails. Keep stable deployment dimensions, not per-query IDs, and redact sensitive diagnostic details.

[data-warehouse-diagram:rs-monitor-collector-health]

For cross-user query monitoring, Redshift supports the `SYS:MONITOR` role, although some restricted system views may still require additional privileges.

## 10. Query Monitoring Rules (QMR)

CloudWatch alarms detect infrastructure or workload conditions and initiate notifications. Query Monitoring Rules allow Redshift to take action against individual queries that violate resource limits.

### 10.1 Metrics used by QMR

For provisioned Redshift, relevant QMR metrics include:

| Metric                      | Purpose                              |
| --------------------------- | ------------------------------------ |
| `query_execution_time`      | Query execution duration             |
| `query_queue_time`          | Queue waiting duration               |
| `query_cpu_time`            | Total CPU time                       |
| `query_cpu_usage_percent`   | CPU consumption                      |
| `query_blocks_read`         | Amount of data read                  |
| `query_temp_blocks_to_disk` | Intermediate results written to disk |
| `join_row_count`            | Join output volume                   |
| `scan_row_count`            | Rows scanned                         |
| `cpu_skew`                  | CPU imbalance                        |
| `io_skew`                   | I/O imbalance                        |
| `spectrum_scan_size_mb`     | External data scanned                |

Metric and action availability varies between provisioned Redshift, manual WLM, automatic WLM, and Serverless.

### 10.2 Example: Cancel runaway ad hoc queries

The following is an illustrative rule fragment for a provisioned WLM configuration:

```json
{
  "rule_name": "abort_long_adhoc_queries",
  "predicate": [
    {
      "metric_name": "query_execution_time",
      "operator": ">",
      "value": 1800
    }
  ],
  "action": "abort"
}
```

This rule fragment must be attached only to the intended reviewed ad hoc queue/workload; its name alone does not classify queries. QMR evaluates periodically (documented ten-second intervals) and applies at rewritten child-query scope, so it is not an exact 1,800-second whole-request deadline. COPY and certain maintenance actions have restrictions. See [QMR scope/actions](https://docs.aws.amazon.com/redshift/latest/dg/cm-c-wlm-query-monitoring-rules.html).

Another rule:

```json
{
  "rule_name": "log_large_disk_spills",
  "predicate": [
    {
      "metric_name": "query_temp_blocks_to_disk",
      "operator": ">",
      "value": 10240
    }
  ],
  "action": "log"
}
```

This logs queries that exceed approximately 10 GiB of temporary disk blocks.

### 10.3 QMR actions

| Action                  | Purpose                                                        |
| ----------------------- | -------------------------------------------------------------- |
| `log`                   | Record the violation                                           |
| `abort`                 | Terminate an eligible offending query                          |
| `hop`                   | Move an eligible query to another matching queue in manual WLM |
| `change_query_priority` | Adjust query priority in automatic WLM                         |

I would initially configure most rules in logging mode. After observing normal workload behavior, I would introduce more aggressive actions for clearly undesirable ad hoc workloads.

### 10.4 CloudWatch alarms versus QMR

| Feature         | CloudWatch alarms                       | QMR                                 |
| --------------- | --------------------------------------- | ----------------------------------- |
| Scope           | Cluster, node, queue, custom metrics    | Individual query                    |
| Primary purpose | Detection and notification              | Workload protection                 |
| Evaluation      | Metric periods and thresholds           | Query resource metrics              |
| Actions         | Notifications, integrations, automation | Log, abort or supported WLM actions |
| Example         | CPU above 90%                           | Query executing for over 30 minutes |

Use service alarms for condition detection and reviewed query rules for eligible workload protection. Verify metric/action availability by deployment and queue mode; log before introducing disruptive actions, and reconcile failed/cancelled business work.

[data-warehouse-diagram:rs-monitor-qmr]

## 11. Monitor data ingestion and business-level SLAs

A warehouse may be technically healthy while serving outdated or incomplete business data.

For example, a financial dashboard might load within two seconds but display yesterday's transaction information.

From an infrastructure perspective, everything appears healthy. From a business perspective, the platform has failed.

### 11.1 Monitor COPY failures

```sql
SELECT *
FROM sys_load_error_detail
WHERE start_time >=
    DATEADD(hour, -1, GETDATE())
ORDER BY start_time DESC;
```

I would monitor:

- Failed ingestion jobs.
- Rejected or malformed records.
- Unexpected changes in loaded row counts.
- Loading throughput.
- Source-to-target reconciliation.
- Schema compatibility failures.

### 11.2 Monitor data freshness

Assume a pipeline control table records the latest successfully committed source watermark.

```sql
SELECT
    table_name,

    MAX(source_watermark)
        AS latest_source_watermark,

    DATEDIFF(
        minute,
        MAX(source_watermark),
        GETDATE()
    ) AS freshness_lag_minutes

FROM monitoring.pipeline_control

WHERE load_status = 'SUCCESS'

GROUP BY table_name

ORDER BY freshness_lag_minutes DESC;
```

Example monitoring dashboard:

### Data freshness monitoring

[data-warehouse-diagram:rs-monitor-freshness]

Illustrative lag against a 60-minute objective: transactions **12**, payments **18**, customer **seven**, accounts **52** (at risk), loan balances **94 minutes** (breached). Define the warning margin operationally; 52 is still below the formal 60-minute threshold.

In this example, `fact_loan_balances` requires immediate investigation despite the Redshift infrastructure potentially being healthy.

The control table must represent a **contiguous committed source position** with a timestamp meaning suitable for lag; MAX(event_time) is not proof that gaps or all source partitions are complete. Use stable deployment/pipeline/fully qualified target identity. Track expected sources independently so a missing/no-success control row does not disappear from the dashboard; alert NULL/future/clock-skewed values. For idle sources use confirmed heartbeats/extraction positions; data quality and source/target reconciliation remain separate from freshness.

[data-warehouse-diagram:rs-monitor-business]

### 11.3 Monitor materialized view refreshes

```sql
SELECT *
FROM sys_mv_refresh_history
ORDER BY start_time DESC
LIMIT 50;
```

Monitor refresh failures, refresh duration, refresh frequency, and the freshness of underlying source data.

### 11.4 Monitor security and access

I would enable Redshift database audit logging and monitor connection activity, authentication failures, privilege changes, unexpected access, unusual exports, and destructive DDL statements.

Relevant sources include `SYS_CONNECTION_LOG`, `SYS_USERLOG`, database user-activity logs, and AWS CloudTrail for AWS management API activity.

CloudWatch Logs can be used for centralized audit-log monitoring, metric filters, and security alerts.

Sensitive SQL text should be protected using appropriate access controls and retention policies.

## 12. Centralized monitoring framework for an enterprise

Suppose an enterprise operates:

- One production ETL cluster.
- Two BI consumer clusters.
- Three Serverless workgroups.
- Hundreds of scheduled Airflow DAGs.
- Multiple CDC ingestion pipelines.
- Multiple business domains and downstream applications.

Monitoring each environment independently would be difficult to maintain.

I would build a centralized observability platform.

### 12.1 Historical monitoring data model

I would maintain the following logical monitoring datasets.

| Dataset                  | Grain                      | Purpose                       |
| ------------------------ | -------------------------- | ----------------------------- |
| `cluster_metrics`        | Cluster/node/minute        | Resource utilization trends   |
| `query_metrics`          | Warehouse/query            | Query performance             |
| `query_step_metrics`     | Query/execution step       | Deep execution diagnostics    |
| `table_metrics`          | Table/collection timestamp | Storage, skew, statistics     |
| `transaction_metrics`    | Transaction                | Conflicts and commit analysis |
| `pipeline_metrics`       | Pipeline execution         | ETL performance               |
| `data_freshness_metrics` | Table/collection timestamp | Business SLA                  |
| `incident_history`       | Incident                   | Operational RCA               |
| `cost_metrics`           | Resource/time period       | Cost optimization             |

This architecture supports historical analysis such as:

- Which queries consumed the most resources last month?
- Which table is growing fastest?
- Which pipeline regularly causes transaction contention?
- Which workloads trigger concurrency scaling?
- Which dashboards have degraded since the previous deployment?
- Which business domain is responsible for the highest warehouse expenditure?

I would store detailed monitoring history outside the primary monitored warehouse where practical, so it remains accessible even during a Redshift outage.

### 12.2 Recommended collection frequencies

| Monitoring data           | Frequency       |
| ------------------------- | --------------- |
| Infrastructure health     | 1 minute        |
| Active queries            | 1–2 minutes     |
| Lock contention           | 1 minute        |
| WLM queue statistics      | 1–5 minutes     |
| Query latency percentiles | 5 minutes       |
| Data freshness            | 5 minutes       |
| Query history export      | 5–15 minutes    |
| Table size and skew       | 30–60 minutes   |
| Statistics and sorting    | Hourly or daily |
| Storage growth            | Daily           |
| Cost analysis             | Daily           |

Use overlap and idempotent upserts keyed by deployment/query identity, with mutable running records refreshed through completion. A start-time-only watermark can permanently miss a long-running query that completes outside the overlap: explicitly revisit tracked active IDs and collection gaps. Store step records with child/stream/segment/step identity and metrics level; retain raw collection time/status/coverage.

[data-warehouse-diagram:rs-monitor-history-model]

### 12.3 Avoid alert fatigue

Generating hundreds of individual alerts during a single infrastructure incident is counterproductive.

I would implement severity classification, alert deduplication, composite alarms, maintenance-window suppression, workload-specific thresholds, anomaly detection, and recovery notifications.

Correlate related CPU, queue and latency signals when evidence supports one incident, while retaining independent collector/data-freshness/security alarms. Use reviewed maintenance suppression and recovery notifications without treating missing telemetry as healthy.

[data-warehouse-diagram:rs-monitor-alert-noise]

## 13. Real-world production troubleshooting scenario

Consider a financial data warehouse where hundreds of dashboards become slow every morning at 9 AM.

### Monitoring observations

[data-warehouse-diagram:rs-monitor-incident]

Hypothetical 09:15 observation: CPU **91%** (normal 45), BI queue **78** (normal three), P95 **145 seconds** (normal four), disk **62%** (normal 60), zero observed blockers and four long ETL requests. These values suggest candidate saturation; they do not establish the full causal chain without query/plan/transaction evidence.

### Investigation workflow

1. **Check CloudWatch metrics**

   High CPU and WLM queue growth indicate workload saturation.
2. **Inspect SYS_QUERY_HISTORY**

   Identify four long-running ETL MERGE operations competing with BI workloads.
3. **Inspect SYS_QUERY_DETAIL**

   Discover large hash joins, excessive intermediate rows, and significant disk spilling.
4. **Inspect SVV_TABLE_INFO**

   Identify a large transaction table with distribution skew and stale statistics.
5. **Validate locking**

   No meaningful lock contention is detected, eliminating transaction blocking as the primary cause.
6. **Apply corrective measures**

   Optimize the MERGE queries, improve distribution, refresh statistics, separate workload priorities, and reschedule expensive batch processing.
7. **Validate the improvement**

   Compare P95 latency, queue depth, CPU utilization, ETL execution time, data freshness, and total compute cost.

### Illustrative results after optimization

[data-warehouse-diagram:rs-monitor-outcomes]

| Metric | Before | After | Relative reduction |
| --- | --- | --- | --- |
| BI P95 | 145 seconds | Six seconds | 95.86% |
| Queued BI requests | 78 | Four | 94.87% |
| CPU utilization | 91% | 54% | 40.66% (37 percentage points) |
| ETL duration | 90 minutes | 35 minutes | 61.11% |

Six-second P95 is an improvement, but it would still miss a five-second target if that is the workload’s agreed SLA. The example’s normal four-second baseline is not yet fully restored. Cumulative interventions do not isolate each causal contribution.

Hypothetical results illustrating how to measure the effectiveness of remediation.

The important point is that increasing cluster capacity alone would not necessarily resolve the underlying query inefficiencies.

## 14. Production monitoring checklist

### Production readiness checklist

**Infrastructure**

- Cluster health and availability

- Cluster and individual node CPU

- Storage utilization and growth

- Disk and network performance

- Serverless RPU consumption

**Query performance**

- P50, P95 and P99 query latency

- Long-running and failed queries

- WLM queue length and waiting time

- Disk spilling and large scans

- Query throughput

**Database health**

- Storage and processing skew

- Unsorted rows and stale statistics

- Long-running transactions

- Blocking locks and transaction conflicts

- Vacuum and analyze activity

**Data pipelines and governance**

- COPY failures and ingestion throughput

- Data freshness and reconciliation

- Materialized view refresh status

- Audit logging and access monitoring

- Pipeline SLA compliance

**Operational automation**

- CloudWatch alarms and SNS integration

- SQL-based custom metrics

- Query Monitoring Rules

- Historical monitoring retention

- Monitoring collector heartbeat

- Incident runbooks and cost alerts

## 15. Interview-ready answer

If I were asked this question in a Senior Data Engineer or Lead Data Engineer interview, I would summarize my approach as follows:

> I would implement a multilayer monitoring framework for Amazon Redshift covering infrastructure health, query performance, workload management, storage, transaction consistency, data freshness, security, and cost.
>
> At the infrastructure level, I would use CloudWatch to monitor CPU utilization, disk pressure, database connections, I/O latency, WLM queue length, query duration, and concurrency scaling consumption. For Redshift Serverless, I would additionally monitor RPU capacity and compute consumption.
>
> At the database level, I would primarily use modern SYS monitoring views such as SYS_QUERY_HISTORY, SYS_QUERY_DETAIL, and SYS_TRANSACTION_HISTORY. For provisioned clusters, I would also use legacy STL, STV, and SVL views wherever deeper operational diagnostics are required.
>
> I would use SVV_TABLE_INFO to identify large tables, distribution skew, stale statistics, obsolete rows, and sorting issues. For transaction monitoring, I would use SVV_TRANSACTIONS to identify pending locks and potential blocking sessions, and historical transaction views to detect rollbacks and conflicts.
>
> For automated alerting, I would configure CloudWatch alarms with SNS notifications and implement EventBridge-triggered Lambda functions to execute monitoring SQL through the Redshift Data API. These functions would publish custom metrics for conditions that native CloudWatch metrics do not directly expose.
>
> I would also configure Query Monitoring Rules to protect production workloads from runaway queries, retain monitoring history in S3 for root cause analysis and capacity planning, and maintain workload-specific latency and data freshness SLAs.
>
> Finally, I would correlate infrastructure metrics with query execution and business-level metrics rather than treating them independently. My objective would be proactive incident detection, predictable performance, reliable data delivery, and optimized operational costs.

**The key principle is that a production Redshift monitoring framework must explain not only whether the warehouse is healthy, but also why performance is degrading, which workloads are responsible, what the business impact is, and what corrective action should be taken.**

The examples have not been executed against a live AWS account. Metric snapshots, thresholds, capacities and remediation outcomes are illustrative.
