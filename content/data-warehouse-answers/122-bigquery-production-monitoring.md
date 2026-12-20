# How would you monitor a production BigQuery environment?

Monitoring a production BigQuery environment involves much more than monitoring failed SQL queries. A production-grade monitoring framework should provide visibility into query performance, compute capacity, resource contention, cost, ingestion reliability, data freshness, storage utilization, security, and workload SLAs.

Unlike traditional databases, BigQuery is a serverless, distributed data warehouse. You do not directly monitor individual database servers, CPU utilization, or worker memory. Instead, you monitor workload execution, slot consumption, distributed execution stages, shuffle operations, reservation capacity, and service-level metrics.

A comprehensive monitoring solution combines:

| Monitoring component           | Responsibility                                        |
| ------------------------------ | ----------------------------------------------------- |
| `INFORMATION_SCHEMA`           | Detailed job, query, storage and reservation metadata |
| Cloud Monitoring               | Operational metrics, dashboards and alerting          |
| Cloud Logging                  | Audit events, security and administrative activities  |
| BigQuery Job API               | Detailed query execution statistics                   |
| Query Execution Graph          | Stage-level performance troubleshooting               |
| Administrative Resource Charts | Reservation utilization and workload analysis         |
| Cloud Billing Export           | Actual infrastructure costs and financial attribution |
| Custom monitoring tables       | Historical analysis, business SLAs and reporting      |
| Looker / Grafana               | Centralized monitoring dashboards                     |

Monitoring sources differ in sampling, delay, granularity and coverage. Correlate them by workload, project, region and time; no single source represents complete health. [BigQuery monitoring overview](https://docs.cloud.google.com/bigquery/docs/monitoring).

## 1. Production monitoring architecture

Consider an enterprise using BigQuery for multiple workloads:

- Finance and regulatory reporting
- Customer-facing analytical dashboards
- Large-scale ETL and ELT transformations
- Real-time ingestion and CDC
- Data science and machine learning
- Ad hoc analytical queries

I would implement the following centralized architecture.

[data-warehouse-diagram:bq-monitor-architecture]

The architecture separates three major responsibilities:

| Layer                  | Purpose                                                      |
| ---------------------- | ------------------------------------------------------------ |
| Operational monitoring | Detect ongoing failures, saturation and SLA breaches         |
| Analytical monitoring  | Investigate historical performance and recurring bottlenecks |
| Governance monitoring  | Track access, administrative changes and expenditure         |

This separation is important because an immediate production alert should not depend entirely on a scheduled reporting pipeline that may itself be experiencing a BigQuery outage.

## 2. Which INFORMATION_SCHEMA views would you use?

`INFORMATION_SCHEMA` provides read-only system metadata views that expose internal information about BigQuery resources and workloads.

These views are the foundation of a SQL-based BigQuery monitoring framework.

### 2.1 Important INFORMATION_SCHEMA views

| View                            | Monitoring purpose                              |
| ------------------------------- | ----------------------------------------------- |
| `JOBS`                          | Job execution statistics                        |
| `JOBS_BY_PROJECT`               | All jobs within a project                       |
| `JOBS_BY_USER`                  | Jobs submitted by the current user              |
| `JOBS_BY_ORGANIZATION`          | Organization-wide job monitoring                |
| `JOBS_BY_FOLDER`                | Folder-level workload monitoring                |
| `JOBS_TIMELINE`                 | Second-level job resource consumption           |
| `JOBS_TIMELINE_BY_ORGANIZATION` | Organization-wide slot consumption              |
| `RESERVATIONS`                  | Current reservation configuration               |
| `RESERVATIONS_TIMELINE`         | Historical reservation capacity and autoscaling |
| `RESERVATION_CHANGES`           | Reservation configuration changes               |
| `ASSIGNMENTS`                   | Reservation assignments                         |
| `ASSIGNMENT_CHANGES`            | Historical assignment changes                   |
| `CAPACITY_COMMITMENTS`          | Slot capacity commitments                       |
| `CAPACITY_COMMITMENT_CHANGES`   | Commitment change history                       |
| `TABLE_STORAGE`                 | Logical and physical storage consumption        |
| `TABLE_STORAGE_BY_ORGANIZATION` | Organization-wide table storage                 |
| `PARTITIONS`                    | Partition sizes and modification information    |
| `STREAMING_TIMELINE`            | Legacy streaming ingestion statistics           |
| `WRITE_API_TIMELINE`            | Storage Write API ingestion statistics          |
| `TABLES`                        | Table inventory and metadata                    |
| `MATERIALIZED_VIEWS`            | Materialized view refresh information           |

Use job/timeline metadata for execution and reservation metadata for capacity/configuration. Folder, organization, administration-project and dataset-scoped views have different permission and location requirements; the list is not one interchangeable global schema. Verify each view's retention, which is not universally 180 days. [INFORMATION_SCHEMA introduction](https://docs.cloud.google.com/bigquery/docs/information-schema-intro).

### 2.2 Understanding the JOBS view

This view provides near-real-time metadata about BigQuery jobs.

```sql
SELECT
    job_id,
    user_email,
    job_type,
    statement_type,
    state,
    creation_time,
    start_time,
    end_time,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms,
    cache_hit,
    reservation_id,
    error_result
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 1 DAY
    )
ORDER BY creation_time DESC;
```

Important columns include:

| Column                  | Meaning                                        |
| ----------------------- | ---------------------------------------------- |
| `job_id`                | Unique job identifier within its job scope     |
| `user_email`            | User or service account submitting the job     |
| `creation_time`         | Time the job was created                       |
| `start_time`            | Time execution started                         |
| `end_time`              | Time execution completed                       |
| `total_bytes_processed` | Logical bytes processed                        |
| `total_bytes_billed`    | Bytes billed for the query                     |
| `total_slot_ms`         | Total compute consumption in slot milliseconds |
| `cache_hit`             | Whether cached results were used               |
| `reservation_id`        | Primary reservation associated with the job    |
| `error_result`          | Final job error information                    |
| `priority`              | Interactive or batch priority                  |
| `labels`                | Workload and ownership metadata                |
| `job_stages`            | Distributed execution stage information        |
| `timeline`              | Query execution timeline statistics            |
| `query_info`            | Query hashes and performance insights          |

### 2.3 Understanding JOBS_TIMELINE

The `JOBS` view provides aggregate job statistics. The `JOBS_TIMELINE` view provides finer-grained resource consumption information.

The timeline provides sampled one-second periods with state and work information. Unknown samples and a missing collection interval are different from a measured zero. [Job timeline fields](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs-timeline).

For example, suppose a query runs for five seconds.

| Second | Slots consumed during that second |
| ------ | --------------------------------- |
| 1      | 100                               |
| 2      | 500                               |
| 3      | 800                               |
| 4      | 400                               |
| 5      | 200                               |

The query consumed a total of 2,000 slot-seconds, or 2,000,000 slot milliseconds.

The aggregate job statistics tell you the total consumption. The timeline tells you when the consumption occurred.

[data-warehouse-diagram:bq-monitor-timeline]

This distinction is critical when investigating short-lived resource saturation that may not be apparent in daily or hourly averages.

### 2.4 Region and permission considerations

Most job and reservation metadata views require a regional qualifier.

```text
`region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
```

```text
`region-eu`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
```

```text
`region-asia-south1`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
```

For a specific project:

```text
`production-etl`.`region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
```

The query execution location must match the metadata view's location.

Important production considerations:

- `JOBS` metadata is generally available for the previous 180 days.
- Persist monitoring data if longer retention is required.
- Use organization-level views when monitoring multiple projects.
- Apply time filters to avoid unnecessary metadata scanning.
- Grant a monitoring service account appropriate metadata permissions, such as BigQuery Resource Viewer, at the required scope.
- Restrict access to SQL text because it can contain sensitive business logic and literal values.
- Queries against `INFORMATION_SCHEMA` themselves consume resources and can incur costs.

For multinational organizations, collect monitoring information independently in each region and centralize only the metadata permitted by data residency policies.

## 3. How do you monitor query execution time and bytes processed?

There are three different latency measurements that should be monitored independently.

### 3.1 Query latency metrics

| Metric              | Calculation                  | Interpretation                     |
| ------------------- | ---------------------------- | ---------------------------------- |
| Queue time          | `start_time - creation_time` | Waiting before execution           |
| Execution time      | `end_time - start_time`      | Active job execution duration      |
| Total job latency   | `end_time - creation_time`   | Overall server-side job duration   |
| Compute consumption | `total_slot_ms`              | Total distributed compute consumed |

Application latency can also include submission, result retrieval and client processing. The completed successful non-parent QUERY cohort below measures server-side job timing, including cache hits; monitor failures, pending/running jobs and uncached benchmarks separately. Missing or protected fields remain unavailable telemetry rather than zero.

A query may become slower because it spends more time waiting for capacity, even though its SQL execution remains equally efficient.

### 3.2 SQL to monitor individual query performance

```sql
SELECT
    project_id,
    job_id,
    user_email,
    reservation_id,
    statement_type,

    TIMESTAMP_DIFF(
        start_time, creation_time, MILLISECOND
    ) / 1000.0 AS queue_seconds,

    TIMESTAMP_DIFF(
        end_time, start_time, MILLISECOND
    ) / 1000.0 AS execution_seconds,

    TIMESTAMP_DIFF(
        end_time, creation_time, MILLISECOND
    ) / 1000.0 AS total_latency_seconds,

    ROUND(total_bytes_processed / POW(1024, 3), 2)
        AS processed_gib,

    ROUND(total_bytes_billed / POW(1024, 3), 2)
        AS billed_gib,

    total_slot_ms / 1000.0 AS slot_seconds,

    cache_hit

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 24 HOUR
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND error_result IS NULL
    AND statement_type IS DISTINCT FROM 'SCRIPT'

ORDER BY total_latency_seconds DESC;
```

Example output:

| Job     | Queue | Execution | Total latency | Data processed |
| ------- | ----- | --------- | ------------- | -------------- |
| Query A | 2s    | 120s      | 122s          | 800 GiB        |
| Query B | 90s   | 10s       | 100s          | 5 GiB          |
| Query C | 1s    | 75s       | 76s           | 1,200 GiB      |
| Query D | 0s    | 2s        | 2s            | 0 GiB          |

Interpretation:

- **Query A:** Potentially expensive computation or inefficient SQL.
- **Query B:** Execution is fast, but queueing requires investigation.
- **Query C:** Processes considerable data, but executes faster than Query A.
- **Query D:** Potentially served from the query result cache; confirm using `cache_hit`.

The amount of data processed is not sufficient by itself to determine query performance.

[data-warehouse-diagram:bq-monitor-latency]

### 3.3 Monitor latency percentiles

Monitoring only average query execution time is a common production mistake.

For the simplified sample with ninety-five queries at two seconds and five at 120 seconds, mean latency is 7.9 seconds. Inspect the distribution and tail directly; a boundary percentile such as P95 can depend on the estimator and does not by itself guarantee the five slow requests are visible. The SQL uses approximate quantiles, not exact sample-percentile guarantees.

I would monitor:

| Percentile | Purpose                               |
| ---------- | ------------------------------------- |
| P50        | Typical query experience              |
| P90        | Performance of slower workloads       |
| P95        | Operational SLA monitoring            |
| P99        | Tail latency and severe degradation   |
| Maximum    | Extreme cases requiring investigation |

```sql
WITH query_metrics AS (
    SELECT
        TIMESTAMP_TRUNC(end_time, HOUR) AS hour,
        project_id,
        TIMESTAMP_DIFF(
            end_time, start_time, MILLISECOND
        ) / 1000.0 AS execution_seconds,
        TIMESTAMP_DIFF(
            start_time, creation_time, MILLISECOND
        ) / 1000.0 AS queue_seconds
    FROM
        `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
    WHERE
        creation_time >= TIMESTAMP_SUB(
            CURRENT_TIMESTAMP(), INTERVAL 7 DAY
        )
        AND job_type = 'QUERY'
        AND state = 'DONE'
        AND error_result IS NULL
        AND statement_type IS DISTINCT FROM 'SCRIPT'
)

SELECT
    hour,
    project_id,
    COUNT(*) AS query_count,
    COUNTIF(execution_seconds IS NULL) AS unknown_execution_jobs,
    COUNTIF(queue_seconds IS NULL) AS unknown_queue_jobs,

    ROUND(AVG(execution_seconds), 2)
        AS avg_execution_seconds,

    APPROX_QUANTILES(execution_seconds, 100)[OFFSET(50)]
        AS p50_execution,

    APPROX_QUANTILES(execution_seconds, 100)[OFFSET(95)]
        AS p95_execution,

    APPROX_QUANTILES(execution_seconds, 100)[OFFSET(99)]
        AS p99_execution,

    APPROX_QUANTILES(queue_seconds, 100)[OFFSET(95)]
        AS p95_queue

FROM query_metrics
GROUP BY hour, project_id
ORDER BY hour;
```

[data-warehouse-diagram:bq-monitor-percentiles]

The supplied chart describes a stable median with worsening upper-tail latency at peak hours but provides no actual time samples. Build the real series from comparable workloads and show incomplete current-hour buckets explicitly; this diagram does not invent hourly values.

This could indicate resource contention, expensive concurrent ETL jobs, skewed queries, or a change in workload characteristics.

### 3.4 Monitor bytes processed versus bytes billed

These metrics have different purposes.

| Metric                  | Purpose                                                              |
| ----------------------- | -------------------------------------------------------------------- |
| `total_bytes_processed` | Understand the volume of data processed                              |
| `total_bytes_billed`    | Understand billable query volume, particularly for on-demand pricing |
| `total_slot_ms`         | Understand compute consumption                                       |
| `cache_hit`             | Understand result cache effectiveness                                |

For on-demand workloads, billed bytes are directly relevant to estimating query costs. For capacity-based workloads, compute consumption and reservation billing are more important.

Two queries processing the same volume of data can consume significantly different amounts of compute.

For example:

| Query              | Data processed | Slot seconds | Execution time |
| ------------------ | -------------- | ------------ | -------------- |
| Simple aggregation | 1 TiB          | 2,000        | 20s            |
| Complex join       | 1 TiB          | 40,000       | 200s           |

The second query consumes 20 times more compute because of operations such as distributed joins, repartitioning, sorting and intermediate aggregation.

[data-warehouse-diagram:bq-monitor-compute]

### 3.5 Identify users executing expensive queries

```sql
SELECT
    user_email,
    COUNT(*) AS query_count,
    COUNTIF(error_result IS NOT NULL) AS failed_queries,
    COUNTIF(total_bytes_processed IS NULL) AS unknown_processed_jobs,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_billed_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    ROUND(
        SUM(total_bytes_processed) / POW(1024, 4), 2
    ) AS processed_tib,

    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4), 2
    ) AS billed_tib,

    ROUND(
        SUM(total_slot_ms) / 3600000.0, 2
    ) AS slot_hours

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND statement_type IS DISTINCT FROM 'SCRIPT'

GROUP BY user_email
ORDER BY billed_tib DESC;
```

Example:

| User or workload    | Queries | Billed data | Slot hours |
| ------------------- | ------- | ----------- | ---------- |
| ETL service account | 1,200   | 180 TiB     | 1,500      |
| Finance reporting   | 3,500   | 45 TiB      | 320        |
| Analyst A           | 25      | 38 TiB      | 180        |
| BI service account  | 45,000  | 12 TiB      | 250        |

These counts are illustrative. The user aggregate includes completed failed queries; the revised SQL exposes failed-job and unknown-metric counts. Byte totals with missing inputs are partial. Billed bytes are not a capacity invoice, and consumed slot-hours are not necessarily allocated/billed slot-hours. Analyst A's low request count and high scan volume is a useful investigation lead.

I would investigate missing partition filters, unnecessary `SELECT *` operations, repeated full-table scans and inefficient joins.

### 3.6 Detect query performance regressions

Comparing all queries collectively is not always useful because workload complexity changes over time.

BigQuery exposes a normalized query hash through:

```text
query_info.query_hashes.normalized_literals
```

This helps group similar query patterns, including queries whose literal values differ.

```sql
SELECT
    DATE(creation_time) AS execution_date,

    query_info.query_hashes.normalized_literals
        AS query_hash,

    COUNT(*) AS execution_count,
    COUNTIF(total_bytes_processed IS NULL) AS unknown_byte_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    AVG(
        TIMESTAMP_DIFF(
            end_time, start_time, MILLISECOND
        )
    ) / 1000.0 AS avg_execution_seconds,

    AVG(total_slot_ms) / 1000.0
        AS avg_slot_seconds,

    AVG(total_bytes_processed) / POW(1024, 3)
        AS avg_processed_gib

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 14 DAY
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND cache_hit = FALSE
    AND statement_type IS DISTINCT FROM 'SCRIPT'
    AND error_result IS NULL
    AND query_info.query_hashes.normalized_literals
        IS NOT NULL

GROUP BY execution_date, query_hash
ORDER BY execution_date DESC;
```

Suppose the same query pattern changes as follows:

| Metric           | Previous week | Current week |
| ---------------- | ------------- | ------------ |
| Execution time   | 10s           | 45s          |
| Data processed   | 50 GiB        | 52 GiB       |
| Slot consumption | 2,000s        | 2,100s       |
| Average slots    | 200           | 47           |

Since data volume and compute requirements remain similar, reduced effective parallelism is a strong candidate for investigation.

A normalized hash can change with views/implicit columns and be absent for cache hits or other jobs. It can group different parameters and input sizes. The revised regression query explicitly uses successful completed uncached non-parent QUERY jobs, retains null statement types and reports missing metrics. Compare authorization, data cut and settings alongside stable labels.

[data-warehouse-diagram:bq-monitor-regressions]

## 4. How do you monitor slot utilization?

### 4.1 What is a BigQuery slot?

A BigQuery slot is a virtual unit of computational capacity used to execute distributed SQL operations.

BigQuery dynamically assigns slots to operations such as:

- Table scans
- Filtering
- Joins
- Aggregations
- Sorting
- Data transformations

A slot should not be interpreted as a directly provisioned virtual CPU.

### 4.2 Understanding slot milliseconds

Suppose a query uses an average of 500 slots for 20 seconds.

**Total slot-ms = five hundred average slots × twenty seconds × one thousand milliseconds/second.**

**Total = ten million slot-ms.**

Therefore:

**Average consumed slots = total slot-ms / execution milliseconds.**

### Worked slot-consumption calculation

Five hundred average consumed slots for twenty seconds gives ten million slot-ms, or 2.7778 consumed slot-hours (about 2.78). This is arithmetic using the assumed measured average, not a capacity-allocation promise.

This measures compute consumption, not necessarily the amount of capacity that will be billed.

Two queries can consume the same total compute but finish at different times.

| Query | Average slots | Execution time | Slot seconds |
| ----- | ------------- | -------------- | ------------ |
| A     | 1,000         | 10s            | 10,000       |
| B     | 500           | 20s            | 10,000       |
| C     | 100           | 100s           | 10,000       |

In this simplified example, Query A completes faster because more parallel compute is available. In practice, increasing slot capacity does not guarantee linear performance improvement.

[data-warehouse-diagram:bq-monitor-slot-work]

### 4.3 Monitor average slots per query

```sql
SELECT
    job_id,
    user_email,
    reservation_id,
    state,
    error_result,

    TIMESTAMP_DIFF(
        end_time, start_time, MILLISECOND
    ) / 1000.0 AS execution_seconds,

    ROUND(total_slot_ms / 1000.0, 2)
        AS total_slot_seconds,

    ROUND(
        SAFE_DIVIDE(
            total_slot_ms,
            TIMESTAMP_DIFF(
                end_time, start_time, MILLISECOND
            )
        ),
        2
    ) AS avg_slots

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 1 DAY
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND statement_type IS DISTINCT FROM 'SCRIPT'

ORDER BY total_slot_seconds DESC;
```

This measures average consumed slots over the observed job duration, not an allocation guarantee. The revised output includes state/error context for completed jobs, including failed jobs; zero duration gives a null SAFE_DIVIDE result. Investigate retries/final-attempt statistics separately and compare equivalent successful uncached cohorts for a performance baseline.

### 4.4 Monitor reservation-level slot consumption

The `JOBS_TIMELINE_BY_ORGANIZATION` view allows you to calculate slot usage across projects sharing the same reservation.

```sql
SELECT
    TIMESTAMP_TRUNC(period_start, MINUTE)
        AS minute,

    reservation_id,
    COUNTIF(period_slot_ms IS NULL) AS unknown_slot_periods,

    ROUND(
        SUM(period_slot_ms) / 60000.0, 2
    ) AS avg_slots_used,

    COUNT(DISTINCT TO_JSON_STRING(STRUCT(project_id, job_id)))
        AS jobs_in_minute

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_ORGANIZATION

WHERE
    job_creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND period_start >= TIMESTAMP_SUB(
        TIMESTAMP_TRUNC(CURRENT_TIMESTAMP(), MINUTE), INTERVAL 24 HOUR
    )
    AND period_start < TIMESTAMP_TRUNC(CURRENT_TIMESTAMP(), MINUTE)
    AND statement_type IS DISTINCT FROM 'SCRIPT'
    AND reservation_id IS NOT NULL

GROUP BY minute, reservation_id
ORDER BY minute;
```

The formula is:

**Minute-average consumed slots = sum of period_slot_ms in the full minute / 60,000.**

The denominator is sixty seconds times one thousand milliseconds. The revised minute aggregation excludes the current incomplete calendar minute, exposes unknown slot periods and counts observed project/job identities. Missing collector coverage or absent job rows require a separate coverage signal before treating an idle minute as zero. Distinct jobs in a minute are not simultaneous concurrency.

For production monitoring, ensure that the job creation-time lookback is long enough to include long-running jobs. For example, continuous queries may have started before the seven-day filter.

Read second-level resource usage alongside complete project/region coverage; state, runnable units and slot work answer different questions. [Timeline interpretation](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs-timeline).

### 4.5 Monitor reservation capacity

```sql
SELECT
    period_start,
    reservation_name,
    slot_capacity AS baseline_slots,
    autoscale.current_slots AS autoscaled_slots,
    autoscale.max_slots AS configured_max_autoscale
FROM
    `capacity-admin`.`region-us`
        .INFORMATION_SCHEMA.RESERVATIONS_TIMELINE
WHERE
    period_start >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 24 HOUR
    )
ORDER BY period_start DESC;
```

This captures historical reservation configuration and autoscaling information.

The minute reservation fields are snapshots. Use per_second_details for within-minute changes, while preserving unchanged non-autoscale minutes whose details array is empty. Baseline, autoscale additions, borrowing, configured ceilings, consumed work and charged allocation are different quantities. [Reservation timeline schema](https://docs.cloud.google.com/bigquery/docs/information-schema-reservation-timeline).

### 4.6 Calculate slot utilization

For a simplified reservation:

**Simplified utilization = co-timed average consumed slots / applicable available capacity × one hundred.**

Suppose the organization has:

| Capacity component         | Slots |
| -------------------------- | ----- |
| Baseline slots             | 500   |
| Currently autoscaled slots | 300   |
| Provisioned capacity       | 800   |
| Slots consumed             | 720   |

Utilization:

**720 consumed / (five hundred baseline + three hundred autoscaled) × one hundred = ninety percent.**

However, production reservation monitoring is more complicated because BigQuery can borrow idle slots from other reservations.

I would monitor separate values for baseline capacity, autoscaled capacity, borrowed capacity, actual usage and maximum configured capacity.

Do not assume that slot usage exceeding baseline capacity is a failure. It may represent normal autoscaling or idle-slot sharing.

[data-warehouse-diagram:bq-monitor-utilization]

### 4.7 Visualize slot utilization

Illustrative reservation utilization during a business day:

[data-warehouse-diagram:bq-monitor-capacity-trend]

The supplied chart lists a five-hundred-slot baseline, a peak consumption of 980 and peak capacity of one thousand, but no sampled values. Its hypothetical busy interval is eleven AM to noon; compare co-timed capacity/consumption and demand rather than dividing unrelated peaks.

Between 11 AM and noon, the reservation approaches its configured capacity limit.

If query latency and unmet compute demand also increase during this period, it is a strong indication of insufficient capacity.

If latency remains within SLA, high utilization alone is not necessarily problematic. It may indicate efficient use of purchased capacity.

### 4.8 Important reservation metrics

| Metric                 | Why monitor it?                           |
| ---------------------- | ----------------------------------------- |
| Baseline capacity      | Understand predictable compute allocation |
| Average slots consumed | Understand sustained demand               |
| P95 slot consumption   | Support capacity planning                 |
| Peak slot consumption  | Understand burst requirements             |
| Autoscaled slots       | Monitor additional capacity consumption   |
| Borrowed slots         | Identify dependency on idle-slot sharing  |
| Pending jobs           | Identify admission and queueing pressure  |
| Runnable units         | Identify unmet execution demand           |
| Concurrent jobs        | Understand workload competition           |
| Slot hours             | Understand compute consumption patterns   |

Administrative charts provide native capacity/workload views, subject to access and sampling scope. Their quantities need not exactly match differently aggregated metrics at every instant. [Reservation monitoring](https://docs.cloud.google.com/bigquery/docs/reservations-monitoring), [administrative charts](https://docs.cloud.google.com/bigquery/docs/admin-resource-charts).

## 5. How do you identify resource contention?

Resource contention occurs when multiple workloads compete for limited execution resources, causing slower execution, queueing or failures.

The most important types of contention in BigQuery are:

| Contention type        | Description                                             |
| ---------------------- | ------------------------------------------------------- |
| Slot contention        | Insufficient compute capacity to execute available work |
| Shuffle contention     | Insufficient distributed intermediate-data resources    |
| Concurrency contention | Too many jobs competing for execution                   |
| DML contention         | Concurrent mutations competing for table access         |
| Quota contention       | API, ingestion or workload limits are reached           |

### 5.1 Understand how slot contention occurs

Suppose a reservation has 1,000 available slots.

Three workloads begin executing simultaneously.

### Demand versus available capacity

[data-warehouse-diagram:bq-monitor-demand]

The teaching model requests eight hundred ETL, six hundred BI and four hundred ad hoc slots: eighteen hundred equivalent demand against one thousand available, a gap of eight hundred. Actual scheduling is dynamic; these are not fixed allocations or a purchase recommendation.

BigQuery's scheduler distributes available capacity among competing workloads. Some executable work may wait until resources become available.

Consequences include increased query latency, reduced per-query parallelism, growing pending-job counts and missed ETL deadlines.

### 5.2 Monitor period_estimated_runnable_units

One of the most valuable indicators of slot contention is:

```text
period_estimated_runnable_units
```

This represents units of work that are ready to execute but could benefit from additional slots during the sampled period.

Persistently positive runnable units support a contention hypothesis when correlated with demand and capacity. They are not the exact number of slots to buy. The revised aggregation retains jobs whose samples are all unknown instead of dropping them through HAVING.

```sql
SELECT
    project_id,
    job_id,
    reservation_id,

    COUNT(*) AS running_seconds,
    COUNTIF(period_estimated_runnable_units IS NULL) AS unknown_runnable_seconds,
    COUNTIF(period_slot_ms IS NULL) AS unknown_slot_seconds,

    COUNTIF(
        period_estimated_runnable_units > 0
    ) AS seconds_requesting_more_slots,

    ROUND(
        100 * SAFE_DIVIDE(
            COUNTIF(
                period_estimated_runnable_units > 0
            ),
            COUNTIF(
                period_estimated_runnable_units IS NOT NULL
            )
        ),
        2
    ) AS contention_percentage,

    MAX(period_estimated_runnable_units)
        AS peak_runnable_units,

    SUM(period_slot_ms) / 1000.0
        AS total_slot_seconds

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_ORGANIZATION

WHERE
    job_creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND period_start >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 24 HOUR
    )
    AND state = 'RUNNING'
    AND job_type = 'QUERY'
    AND statement_type IS DISTINCT FROM 'SCRIPT'

GROUP BY project_id, job_id, reservation_id

ORDER BY contention_percentage DESC NULLS LAST;
```

Example results:

| Job   | Observed running time | Time requesting slots | Contention indicator |
| ----- | --------------------- | --------------------- | -------------------- |
| ETL A | 120s                  | 108s                  | 90%                  |
| BI B  | 60s                   | 45s                   | 75%                  |
| ETL C | 300s                  | 15s                   | 5%                   |
| BI D  | 10s                   | 0s                    | 0%                   |

ETL A and BI B are strong candidates for slot-contention investigation.

However, a contention percentage of 90% does **not** mean that 90% of execution time was wasted or that doubling slots will necessarily improve performance by 90%. It means that additional runnable work existed during 90% of the observed samples.

[data-warehouse-diagram:bq-monitor-contention]

### 5.3 Monitor concurrent and pending jobs

```sql
SELECT
    TIMESTAMP_TRUNC(period_start, MINUTE) AS minute,
    reservation_id,

    COUNT(DISTINCT IF(
        state = 'RUNNING',
        TO_JSON_STRING(STRUCT(project_id, job_id)),
        NULL
    )) AS distinct_running_jobs,

    COUNT(DISTINCT IF(
        state = 'PENDING',
        TO_JSON_STRING(STRUCT(project_id, job_id)),
        NULL
    )) AS distinct_pending_jobs

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_ORGANIZATION

WHERE
    job_creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND period_start >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 6 HOUR
    )
    AND statement_type IS DISTINCT FROM 'SCRIPT'
    AND job_type = 'QUERY'

GROUP BY minute, reservation_id
ORDER BY minute;
```

This returns distinct jobs observed within each minute, not exact simultaneous concurrency.

For exact concurrency at the available sampling resolution, aggregate by `period_start` first and calculate the average or maximum across those second-level observations.

Increasing pending-job counts can result from concurrency limits, scheduling policies or unavailable resources.

[data-warehouse-diagram:bq-monitor-concurrency]

### 5.4 Identify shuffle resource contention

BigQuery uses distributed shuffle operations for joins, grouping, sorting and repartitioning.

The following join is illustrative and uses transactions/customer tables in the selected default dataset. Assume additive amounts grouped by currency and one intended customer row per key; an SCD dimension needs the proper current/as-of predicate. Without that contract, the aggregation can be wrong as well as expensive:

```sql
SELECT
    c.customer_segment,
    t.currency,
    SUM(t.transaction_amount) AS total_amount
FROM transactions t
JOIN customers c
    ON t.customer_id = c.customer_id
GROUP BY c.customer_segment, t.currency;
```

If both tables are large, BigQuery may need to redistribute significant volumes of intermediate data across workers.

Large intermediate datasets and uneven distribution can create shuffle bottlenecks.

Important indicators include:

- High shuffle output bytes.
- High shuffle bytes spilled to disk.
- Significant differences between maximum and average worker execution time.
- Insufficient shuffle quota insights.
- High shuffle RAM usage.
- Unexpectedly large intermediate record counts.

You can investigate job-stage statistics using:

```sql
SELECT
    j.job_id,
    s.id AS stage_id,
    s.name AS stage_name,

    s.records_read,
    s.records_written,

    ROUND(
        s.shuffle_output_bytes / POW(1024, 3), 2
    ) AS shuffle_gib,

    ROUND(
        s.shuffle_output_bytes_spilled / POW(1024, 3), 2
    ) AS spilled_gib,

    s.wait_ratio_avg,
    s.wait_ratio_max,
    s.compute_ratio_avg,
    s.compute_ratio_max

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT AS j
CROSS JOIN
    UNNEST(j.job_stages) AS s

WHERE
    j.creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 1 DAY
    )
    AND j.job_id = 'YOUR_JOB_ID'

ORDER BY shuffle_gib DESC;
```

Example output:

| Stage       | Records read | Shuffle output | Spilled |
| ----------- | ------------ | -------------- | ------- |
| Scan        | 500 million  | 20 GiB         | 0 GiB   |
| Join        | 450 million  | 850 GiB        | 220 GiB |
| Aggregation | 600 million  | 50 GiB         | 5 GiB   |

The join stage is the obvious candidate for further investigation.

Potential solutions include pre-aggregating data, filtering before joining, deduplicating join keys, correcting many-to-many joins and reducing the width of intermediate records.

Some execution statistics can be unavailable for queries involving row-level security policies. Missing values should be treated as unavailable telemetry, not automatically as zero.

[data-warehouse-diagram:bq-monitor-shuffle]

### 5.5 Use BigQuery performance insights

BigQuery provides automated performance insights for eligible query jobs.

These insights can help identify conditions such as slot contention, insufficient shuffle quota, high-cardinality joins and partition skew.

```sql
SELECT
    job_id,
    creation_time,
    user_email,
    reservation_id,
    query_info.performance_insights

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND query_info.performance_insights IS NOT NULL

ORDER BY creation_time DESC;
```

I would use these results to build a recurring query optimization backlog.

Insights are diagnostic leads, not exhaustive health checks or proof of causation. The stage query uses wait/compute ratios rather than assuming absolute API millisecond fields are present in the selected metadata schema. Protected or absent stages remain unknown. [Performance insight interpretation](https://docs.cloud.google.com/bigquery/docs/query-insights).

### 5.6 Distinguish capacity problems from inefficient SQL

| Observation                                                | Likely problem                                  | Recommended action                     |
| ---------------------------------------------------------- | ----------------------------------------------- | -------------------------------------- |
| High queue time, normal execution time                     | Admission or concurrency pressure               | Review concurrency configuration       |
| High latency, stable slot consumption, high runnable units | Slot contention                                 | Review reservation capacity            |
| High bytes processed                                       | Excessive scanning                              | Partition pruning and column selection |
| High slot consumption, stable bytes                        | Computationally expensive SQL                   | Optimize joins and aggregations        |
| High shuffle spilling                                      | Shuffle pressure                                | Reduce intermediate data               |
| One stage much slower than others                          | Skew or stage bottleneck                        | Examine execution graph                |
| Increased errors during concurrent updates                 | DML contention                                  | Consolidate and schedule mutations     |
| High autoscaling without SLA improvement                   | Inefficient or insufficiently parallel workload | Optimize queries before scaling        |

### 5.7 Production incident example

Suppose the BI team's dashboard SLA is five seconds.

At 10 AM, an Airflow DAG starts 200 large ETL transformations in the same reservation used by BI queries.

[data-warehouse-diagram:bq-monitor-incident]

The hypothetical incident begins with two hundred ETL transformations at ten AM. BI P95 rises from three to sixty seconds against a five-second target; input bytes remain two GiB. No time-sampled points were supplied for the chart.

Monitoring reveals:

| Metric                                | Before incident | During incident |
| ------------------------------------- | --------------- | --------------- |
| BI P95 latency                        | 3s              | 60s             |
| Concurrent ETL jobs                   | 10              | 200             |
| Slot utilization                      | 45%             | 98%             |
| BI runnable-unit contention indicator | 2%              | 85%             |
| BI average data scanned               | 2 GiB           | 2 GiB           |

Unchanged scanned bytes, higher runnable demand, concurrent ETL and near-saturation support a shared-capacity hypothesis. They do not alone prove identical SQL work or a final root cause: compare slot-ms, stage cardinality and an equivalent isolation test before making the change permanent.

I would resolve the issue by introducing separate BI and ETL reservations.

[data-warehouse-diagram:bq-monitor-isolation]

The baseline example divides the same one thousand slots into seven hundred ETL and three hundred BI slots. Validate assignments, autoscale/idle-sharing rules, demand and latency; a separate reservation does not automatically prove the five-second SLA is met.

Additional corrective actions would include limiting Airflow task concurrency, staggering expensive transformations, reviewing reservation autoscaling and ensuring that reservation assignments map workloads correctly.

The key principle is to optimize workload isolation before blindly increasing total capacity.

## 6. How do you integrate Cloud Logging and Cloud Monitoring?

Cloud Logging and Cloud Monitoring serve different purposes.

| Cloud Logging                     | Cloud Monitoring                 |
| --------------------------------- | -------------------------------- |
| Discrete events and audit records | Time-series metrics              |
| Who performed an operation?       | How is the service performing?   |
| What resource was accessed?       | Is latency increasing?           |
| Who changed permissions?          | Is compute capacity saturated?   |
| Which table was deleted?          | Are ingestion errors increasing? |
| Security investigations           | Operational alerting             |

Use job/timeline metadata for execution dynamics and audit logs for identities, actions and configuration events. Event presence is not a substitute for a sampled performance metric. [Monitoring versus auditing](https://docs.cloud.google.com/bigquery/docs/introduction-audit-workloads).

### 6.1 Integrating Cloud Logging

BigQuery audit logs contain several categories of events.

| Log category   | Examples                                                          |
| -------------- | ----------------------------------------------------------------- |
| Admin Activity | Dataset creation, configuration changes, permission modifications |
| Data Access    | Query submission, job changes, table reads and writes             |
| System Event   | System-initiated resource changes                                 |
| Policy Denied  | Requests denied by applicable security policies                   |

BigQuery audit events commonly use the `BigQueryAuditMetadata` structure.

Important event types include:

| Event             | Purpose                  |
| ----------------- | ------------------------ |
| `JobInsertion`    | Query or job submission  |
| `JobChange`       | Job lifecycle changes    |
| `TableDataRead`   | Table data access        |
| `TableDataChange` | Table data modifications |
| `TableCreation`   | New table creation       |
| `TableDeletion`   | Table deletion           |
| `TableChange`     | Table metadata changes   |

### 6.2 Query BigQuery audit logs

Navigate to:

**Google Cloud Console → Logging → Logs Explorer**

Filter BigQuery audit activity:

```text
protoPayload.serviceName="bigquery.googleapis.com"
```

Filter BigQuery table deletion events:

```text
protoPayload.serviceName="bigquery.googleapis.com"
protoPayload.metadata.tableDeletion:*
```

Filter failed completed job events, then classify QUERY/LOAD/etc from job configuration:

```text
protoPayload.serviceName="bigquery.googleapis.com"
protoPayload.metadata.jobChange.job.jobStatus.jobState="DONE"
protoPayload.metadata.jobChange.job.jobStatus.errorResult:*
```

Filter table-read events:

```text
protoPayload.serviceName="bigquery.googleapis.com"
protoPayload.metadata.tableDataRead:*
```

Filter reservation administration:

```text
protoPayload.serviceName="bigqueryreservation.googleapis.com"
```

These events can help investigate unexpected table deletions, unauthorized access attempts, capacity changes and job failures.

[data-warehouse-diagram:bq-monitor-auditing]

### 6.3 Centralize logs using Cloud Logging sinks

In an organization with 30 projects, it is inefficient to investigate each project's logs separately.

I would create an organization-level or folder-level aggregated logging sink.

This bash example defines an aggregated **audit-log** sink for BigQuery, Reservation API and Storage API services. It is a configuration example, not an executed deployment. Precreate the destination in an approved location and verify the sink writer, audit coverage and organization/folder permissions:

```bash
gcloud logging sinks create bigquery-audit-sink \
  bigquery.googleapis.com/projects/monitoring-project/datasets/audit_logs \
  --organization=ORGANIZATION_ID \
  --include-children \
  --use-partitioned-tables \
  --log-filter='logName:"cloudaudit.googleapis.com" AND (protoPayload.serviceName="bigquery.googleapis.com" OR protoPayload.serviceName="bigqueryreservation.googleapis.com" OR protoPayload.serviceName="bigquerystorage.googleapis.com")'
```

Implementation steps:

1. Create a centralized audit dataset.
2. Configure the aggregated sink with relevant filters.
3. Grant the generated sink writer identity permission to write to the destination dataset.
4. Configure partitioning and retention policies.
5. Validate that audit events are received from the expected projects.
6. Build security and governance dashboards.

The revised filter includes Reservation API service events that do not necessarily use BigQueryAuditMetadata, plus relevant Storage API audit services. Confirm actual log names, required event categories, exclusions, permissions and expected projects; a sink is not proof that all desired access/denial events were emitted and delivered.

Sinks route new matching entries after configuration and do not backfill historical logs automatically. Monitor writer/destination delivery errors and independently validate event coverage. [Aggregated sinks](https://docs.cloud.google.com/logging/docs/export/aggregated_sinks).

[data-warehouse-diagram:bq-monitor-log-sink]

### 6.4 Integrating Cloud Monitoring

Cloud Monitoring provides time-series metrics, dashboards, notification channels and alerting policies.

Important native BigQuery metrics include:

| Metric                                          | Purpose                       |
| ----------------------------------------------- | ----------------------------- |
| `bigquery.googleapis.com/query/count`           | Query throughput              |
| `bigquery.googleapis.com/query/execution_times` | Query execution latency       |
| `bigquery.googleapis.com/job/num_in_flight`     | Jobs in flight                |
| `bigquery.googleapis.com/slots/allocated`       | Allocated slot usage          |
| `bigquery.googleapis.com/slots/total_available` | Available slot capacity       |
| Scanned bytes                                   | Query data processing volume  |
| Scanned bytes billed                            | Billable processing volume    |
| Stored bytes                                    | Dataset storage consumption   |
| Storage Write API quota metrics                 | Ingestion capacity and limits |

Match metric kind, resource type, dimensions and time alignment. Native query/execution_times describes successful completed queries and has sampling/visibility delay; it is not an immediate failed-query or end-to-end-latency measure. slots/allocated has documented accuracy limitations, especially by reservation; use administrative charts and metadata to corroborate it. Byte metrics can arrive much later, so choose alert lookback/absence policies accordingly. [Metric definitions and latency](https://docs.cloud.google.com/monitoring/api/metrics_gcp_a_b).

### 6.5 Configure a centralized metrics scope

A Cloud Monitoring metrics scope allows a central project to visualize metrics from multiple monitored projects.

For example:

[data-warehouse-diagram:bq-monitor-metrics-scope]

Implementation:

1. Create a dedicated monitoring project.
2. Configure its Cloud Monitoring metrics scope.
3. Add the production projects.
4. Grant monitoring users appropriate viewer permissions.
5. Build dashboards grouped by project, workload and reservation where supported.
6. Configure centralized alert policies and notification channels.

Add consuming projects as well as the capacity-administration project to the intended metrics scope. A scope makes permitted time series visible; it is not the log sink or the historical SQL collector. [Dashboard scope requirements](https://docs.cloud.google.com/bigquery/docs/monitoring-dashboard).

### 6.6 Create alerting policies

I would define alert thresholds based on business requirements instead of applying the same thresholds to every workload.

Example production alert policies:

| Metric                    | Warning               | Critical                   |
| ------------------------- | --------------------- | -------------------------- |
| BI P95 latency            | Above 5s for 10 min   | Above 15s for 5 min        |
| Slot utilization          | Above 80% for 15 min  | Above 95% with contention  |
| Queue time P95            | Above 15s             | Above 60s                  |
| Query failure rate        | Above 2%              | Above 5%                   |
| Streaming data freshness  | Above 5 min           | Above 15 min               |
| CDC replication lag       | Above 2 min           | Above 10 min               |
| ETL completion            | Approaching deadline  | SLA missed                 |
| Daily query cost          | Above expected budget | Significant budget overrun |
| Sensitive table deletion  | —                     | Immediate investigation    |
| Monitoring data freshness | Above 10 min          | Above 30 min               |

These are illustrative thresholds, not Google Cloud defaults. Actual thresholds should be determined from historical workload behavior and agreed SLAs.

### 6.7 Use custom metrics for business-specific monitoring

Not all important metrics are available natively.

For example, BigQuery does not automatically know that a finance reporting pipeline must publish a reconciled dataset by 7 AM.

I would publish custom Cloud Monitoring metrics such as:

```text
custom.googleapis.com/data_platform/pipeline/freshness_seconds

custom.googleapis.com/data_platform/pipeline/sla_missed

custom.googleapis.com/data_platform/bigquery/query_failure_rate

custom.googleapis.com/data_platform/bigquery/slot_contention_ratio

custom.googleapis.com/data_platform/monitoring/collector_lag_seconds
```

A scheduled query, Airflow task or Cloud Run service can calculate these metrics and publish them through the Cloud Monitoring API.

I would use low-cardinality labels such as project, environment, pipeline and reservation. Job IDs, query text and individual user emails should generally remain in analytical tables rather than become custom metric labels.

This prevents excessive metric cardinality and unnecessary monitoring costs.

[data-warehouse-diagram:bq-monitor-custom-metrics]

### 6.8 Alert routing and incident management

Different failures require different owners.

| Incident                    | Responsible team                 |
| --------------------------- | -------------------------------- |
| Slot contention             | Data platform team               |
| ETL pipeline failure        | Data engineering team            |
| BI dashboard slowdown       | BI and platform teams            |
| Unauthorized data access    | Security team                    |
| Excessive cloud expenditure | FinOps team                      |
| CDC replication failure     | Data engineering / database team |

I would route critical alerts through PagerDuty or another incident-management system, operational warnings to Slack, and periodic cost and governance reports to email.

Every alert should contain the affected workload, metric value, threshold, incident start time, dashboard link and relevant troubleshooting runbook.

## 7. How would you build a centralized monitoring dashboard?

For an enterprise environment, I would build a dedicated **BigQuery Observability Platform** rather than relying exclusively on individual project dashboards.

The platform would combine operational metrics, historical query statistics, cost information, pipeline SLAs and governance data.

### 7.1 Centralized monitoring data model

I would create a dedicated GCP project:

```text
enterprise-observability
```

With the following datasets and tables:

[data-warehouse-diagram:bq-monitor-model]

The raw layer contains job_history, job_timeline, reservation_timeline, table_storage_history and ingestion_history. The curated layer contains query_performance_hourly, reservation_utilization_minute, query_regressions, pipeline_sla_metrics and workload_cost_daily. Restricted governance tables contain audit_events, table_access_history and security_incidents; configuration contains project_registry, workload_registry, sla_configuration and ownership_mapping.

### 7.2 Build a centralized job history table

```sql
CREATE TABLE IF NOT EXISTS
    `enterprise-observability.monitoring_raw.job_history`
(
    project_id STRING NOT NULL,
    location STRING NOT NULL,
    job_id STRING NOT NULL,
    user_email STRING,

    job_type STRING,
    statement_type STRING,
    priority STRING,
    state STRING,

    reservation_id STRING,

    creation_time TIMESTAMP NOT NULL,
    start_time TIMESTAMP,
    end_time TIMESTAMP,

    total_bytes_processed INT64,
    total_bytes_billed INT64,
    total_slot_ms INT64,

    cache_hit BOOL,
    error_reason STRING,

    query_hash STRING,

    labels ARRAY<
        STRUCT<key STRING, value STRING>
    >,

    collected_at TIMESTAMP NOT NULL
)
PARTITION BY DATE(creation_time)
CLUSTER BY project_id, reservation_id, job_type, job_id
OPTIONS (
    partition_expiration_days = 365,
    require_partition_filter = TRUE
);
```

Design decisions:

| Decision                           | Reason                                            |
| ---------------------------------- | ------------------------------------------------- |
| Partition by creation date         | Efficient historical queries and retention        |
| Cluster by project and reservation | Efficient workload-level analysis                 |
| Retain one year                    | Capacity planning and year-over-year analysis     |
| Store query hash                   | Identify recurring query patterns                 |
| Store labels                       | Ownership and cost attribution                    |
| Store location                     | Regional monitoring and unique job identification |
| Avoid raw SQL by default           | Reduce sensitive information exposure             |

Raw SQL can be stored separately under tighter access when required. Precreate the datasets in the matching approved location; CREATE TABLE IF NOT EXISTS does not migrate an incompatible existing table. The revised DDL makes project/location/job/creation/observation identity fields non-null, but does not enforce key uniqueness. Validate a single row per scoped job and serialize/reconcile collectors before using the MERGE.

### 7.3 Implement incremental metadata collection

I would run a collector every five minutes to retrieve recent job metadata.

This is a bounded US collector for a matching-US destination and a single controlled owner. Its source view must contain one row per scoped job, and existing target keys must be unique. The revised MERGE lists insert columns explicitly, updates current metadata, rejects older observation timestamps and prevents DONE→RUNNING/PENDING or RUNNING→PENDING regressions. Observation time is not an authoritative job version; validate final states with the jobs source/API and reconcile late or inconsistent observations.

```sql
MERGE
    `enterprise-observability.monitoring_raw.job_history` AS t

USING (
    SELECT
        project_id,
        'US' AS location,
        job_id,
        user_email,
        job_type,
        statement_type,
        priority,
        state,
        reservation_id,
        creation_time,
        start_time,
        end_time,
        total_bytes_processed,
        total_bytes_billed,
        total_slot_ms,
        cache_hit,
        error_result.reason AS error_reason,
        query_info.query_hashes.normalized_literals
            AS query_hash,
        labels,
        CURRENT_TIMESTAMP() AS collected_at

    FROM
        `region-us`.INFORMATION_SCHEMA.JOBS_BY_ORGANIZATION

    WHERE
        creation_time >= TIMESTAMP_SUB(
            CURRENT_TIMESTAMP(), INTERVAL 2 DAY
        )
        AND statement_type IS DISTINCT FROM 'SCRIPT'
) AS s

ON
    t.project_id = s.project_id
    AND t.location = s.location
    AND t.job_id = s.job_id
    AND t.creation_time = s.creation_time
    AND t.creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 2 DAY
    )

WHEN MATCHED
    AND (t.collected_at IS NULL OR s.collected_at > t.collected_at)
    AND (CASE s.state WHEN 'PENDING' THEN 0 WHEN 'RUNNING' THEN 1 WHEN 'DONE' THEN 2 ELSE -1 END) >= (CASE t.state WHEN 'PENDING' THEN 0 WHEN 'RUNNING' THEN 1 WHEN 'DONE' THEN 2 ELSE -1 END)
THEN
    UPDATE SET
        t.user_email = s.user_email,
        t.job_type = s.job_type,
        t.statement_type = s.statement_type,
        t.priority = s.priority,
        t.reservation_id = s.reservation_id,
        t.state = s.state,
        t.start_time = s.start_time,
        t.end_time = s.end_time,
        t.total_bytes_processed = s.total_bytes_processed,
        t.total_bytes_billed = s.total_bytes_billed,
        t.total_slot_ms = s.total_slot_ms,
        t.cache_hit = s.cache_hit,
        t.error_reason = s.error_reason,
        t.query_hash = s.query_hash,
        t.labels = s.labels,
        t.collected_at = s.collected_at

WHEN NOT MATCHED THEN
    INSERT (project_id, location, job_id, user_email, job_type, statement_type, priority, state, reservation_id, creation_time, start_time, end_time, total_bytes_processed, total_bytes_billed, total_slot_ms, cache_hit, error_reason, query_hash, labels, collected_at)
    VALUES (s.project_id, s.location, s.job_id, s.user_email, s.job_type, s.statement_type, s.priority, s.state, s.reservation_id, s.creation_time, s.start_time, s.end_time, s.total_bytes_processed, s.total_bytes_billed, s.total_slot_ms, s.cache_hit, s.error_reason, s.query_hash, s.labels, s.collected_at);
```

The overlapping collection window is intentional.

Consider the following scenario:

| Time  | Source job state | Central monitoring state |
| ----- | ---------------- | ------------------------ |
| 10:00 | PENDING          | Not collected            |
| 10:05 | RUNNING          | RUNNING                  |
| 10:10 | RUNNING          | RUNNING                  |
| 10:15 | DONE             | DONE                     |

If the collector simply appends newly created jobs, it may capture a job while it is still running and never collect its final execution statistics.

Using `MERGE` allows previously collected job metadata to be updated as execution progresses.

[data-warehouse-diagram:bq-monitor-collector]

#### Production improvements

The simplified two-day lookback should be enhanced in a large deployment with:

- Durable collection checkpoints.
- An overlapping recovery window.
- A registry of unfinished jobs.
- Separate handling of long-running continuous queries.
- Periodic historical reconciliation.
- Retry and backfill mechanisms.
- Duplicate detection using project, location and job ID.
- Collector execution labels to identify monitoring-generated workloads.
- Regional collectors for geographically distributed environments.

The two-day creation lookback misses unfinished jobs older than that bound; an unfinished registry/reconciliation path is required. The creation-date TTL can also expire an exceptionally long-lived job even if observations are recent: define an active-job/observation-date retention exception when needed. Parent SCRIPT rows are excluded from statement resource totals here; collect their end-to-end status separately. The examples do not implement those additional collectors, uniqueness gates or orchestration ownership, and have not been executed against a live GCP environment.

### 7.4 Define collection frequency

Different types of metadata require different refresh intervals.

| Monitoring data            | Collection frequency      | Suggested retention  |
| -------------------------- | ------------------------- | -------------------- |
| Query job history          | Every 5 minutes           | 365 days             |
| Slot timeline aggregates   | Every 1–5 minutes         | 365 days             |
| Raw second-level timelines | Every 5 minutes           | 14–30 days           |
| Reservation history        | Every 5 minutes           | 365 days             |
| Failed job summaries       | Every 1–5 minutes         | 365 days             |
| Storage utilization        | Every hour or daily       | 365 days             |
| Audit events               | Continuous log routing    | Compliance-dependent |
| Billing information        | As billing export arrives | 1–3 years            |
| Pipeline freshness         | Every 1–5 minutes         | 365 days             |

These retention periods are suggested policies for the centralized monitoring tables, not the retention guarantees of the underlying BigQuery system views.

Retaining every second-level timeline record for an entire year can become expensive. I would retain high-resolution records for short-term troubleshooting and minute-level aggregates for long-term capacity planning.

[data-warehouse-diagram:bq-monitor-retention]

## 8. What should the centralized dashboard contain?

I would organize the dashboard into seven major sections.

### 8.1 Executive operational overview

The first page should immediately answer:

- Is the data platform healthy?
- Are critical workloads meeting their SLAs?
- Are there active incidents?
- Is compute capacity sufficient?
- Are costs within budget?

The following is an illustrative dashboard layout using synthetic production metrics.

[data-warehouse-diagram:bq-monitor-overview]

| Last-24-hour indicator | Illustrative value |
| --- | --- |
| Completed QUERY jobs | 125,430 |
| Successful completed queries | 99.72%, rounded |
| Failed completed queries | 351 |
| P95 execution time | 4.8 seconds for the stated comparable cohort |
| Average slot utilization | 78%, with a recorded denominator/scope |
| Daily attributed cost | $1,240, reconciled to the selected billing scope |

The sample is degraded because ETL has capacity pressure and finance CDC freshness is delayed, while the example critical reporting pipelines have no declared SLA breach. These are synthetic observations, not live platform health. Query counts, success rate and failed count share one completed-query cohort; pending jobs and missing collection coverage have separate states.

### 8.2 Query performance dashboard

This section should focus on SQL execution efficiency.

| Visualization                    | Purpose                                |
| -------------------------------- | -------------------------------------- |
| Query count over time            | Understand workload growth             |
| P50, P95 and P99 execution time  | Monitor latency                        |
| Queue time distribution          | Identify scheduling pressure           |
| Top 20 slowest queries           | Investigate individual queries         |
| Top queries by slot hours        | Identify computationally expensive SQL |
| Top queries by bytes processed   | Identify excessive data scans          |
| Query hash regressions           | Detect recurring query degradation     |
| Cache hit ratio                  | Understand result cache effectiveness  |
| Failed queries by error category | Identify reliability problems          |

Every slow-query record should provide a drill-down to its job ID and BigQuery execution graph.

### 8.3 Compute and reservation dashboard

### Reservation performance

[data-warehouse-diagram:bq-monitor-reservations]

| Reservation | Used / capacity | Utilization | Known running samples with runnable work |
| --- | --- | --- | --- |
| ETL | 960 / 1,000 | 96% | 75% |
| BI | 210 / 300 | 70% | 8% |
| ML | 240 / 600 | 40% | 2% |
| Ad hoc | 150 / 200 | 75% | 18% |

This is a separate co-timed snapshot, not the overview's daily average. Its capacity-weighted consumption is 1,560 / 2,100 = about 74.29%; do not average the four percentages or label it 78%.

The dashboard should also include baseline versus autoscaled capacity, borrowed slots, concurrent workloads, reservation assignment changes, capacity utilization by hour and idle capacity trends.

I would use these metrics to determine whether to increase baseline capacity, increase autoscaling limits, redistribute workloads or reduce unnecessary commitments.

Use the current supported slot-estimation/recommendation tools with representative history; validate service levels and actual billing before changing capacity. Historical estimates are not guaranteed future query latency. [Capacity monitoring](https://docs.cloud.google.com/bigquery/docs/reservations-monitoring).

### 8.4 Cost and FinOps dashboard

Monitor cost by project, department, pipeline, workload, environment and business application.

Example daily cost allocation:

[data-warehouse-diagram:bq-monitor-costs]

The daily example totals $1,240: ETL $720 (58.1%), BI/reporting $350 (28.2%), ad hoc $100 (8.1%) and ML $70 (5.6%), using rounded shares. These are hypothetical allocated costs, not job-slot-hour charges.

I would use job labels such as:

```text
department=finance
environment=production
pipeline=daily_revenue
cost_center=fin001
workload=etl
```

SQL for workload attribution:

```sql
WITH job_cost_metrics AS (
    SELECT
        project_id,
        DATE(creation_time) AS usage_date,

        COALESCE(
            (
                SELECT value
                FROM UNNEST(labels)
                WHERE key = 'department'
                LIMIT 1
            ),
            'unallocated'
        ) AS department,

        total_bytes_billed,
        total_slot_ms

    FROM
        `region-us`.INFORMATION_SCHEMA.JOBS_BY_ORGANIZATION

    WHERE
        creation_time >= TIMESTAMP_SUB(
            CURRENT_TIMESTAMP(), INTERVAL 7 DAY
        )
        AND job_type = 'QUERY'
        AND state = 'DONE'
        AND statement_type IS DISTINCT FROM 'SCRIPT'
)

SELECT
    usage_date,
    department,
    COUNT(*) AS query_count,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_billed_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    SUM(total_bytes_billed) / POW(1024, 4)
        AS billed_tib,

    SUM(total_slot_ms) / 3600000.0
        AS slot_hours

FROM job_cost_metrics
GROUP BY usage_date, department
ORDER BY usage_date DESC, billed_tib DESC;
```

This query rolls up completed non-parent query consumption across organization projects by day/department, including failed jobs. Its missing-metric counts identify partial sums. Add project/workload dimensions for those reports; use aligned UTC/business-day boundaries.

**Important:** Slot hours measure consumption, not necessarily billed capacity.

Actual cost reporting should use Cloud Billing Export because capacity pricing can include commitments, autoscaling, shared capacity, idle capacity, discounts and other charges that cannot be calculated accurately from job consumption alone.

### 8.5 Ingestion and data freshness dashboard

Successful BigQuery queries do not necessarily mean that the underlying data is fresh.

For example, a dashboard can return results in 200 milliseconds while displaying data that is six hours old.

I would monitor:

| Pipeline              | Expected freshness | Current freshness | Status       |
| --------------------- | ------------------ | ----------------- | ------------ |
| Transaction streaming | 60s                | 25s               | Healthy      |
| Customer CDC          | 120s               | 310s              | Delayed      |
| Finance daily ETL     | By 7 AM            | Completed 6:42 AM | Healthy      |
| Inventory streaming   | 300s               | 1,200s            | SLA breached |
| Risk aggregation      | 900s               | 600s              | Healthy      |

Relevant ingestion metrics include ingestion throughput, source replication lag, rejected records, duplicate rates, Storage Write API errors, Dataflow backlog, Pub/Sub backlog and pipeline processing latency.

A basic freshness query might look like:

```sql
WITH recent_ingestion AS (
    SELECT COUNT(*) AS recent_partition_rows,
        MAX(ingestion_timestamp) AS latest_ingestion
    FROM `production.transactions.events`
    WHERE event_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY)
      AND event_date < DATE_ADD(CURRENT_DATE(), INTERVAL 1 DAY)
)
SELECT recent_partition_rows, latest_ingestion,
    CASE
        WHEN recent_partition_rows = 0 THEN 'NO_RECENT_PARTITION_ROWS'
        WHEN latest_ingestion IS NULL THEN 'MISSING_INGESTION_TIMESTAMPS'
        WHEN latest_ingestion > CURRENT_TIMESTAMP() THEN 'FUTURE_INGESTION_TIMESTAMP'
        ELSE 'OBSERVED_MAX_INGESTION_AGE'
    END AS observation_status,
    CASE WHEN latest_ingestion <= CURRENT_TIMESTAMP()
        THEN TIMESTAMP_DIFF(CURRENT_TIMESTAMP(), latest_ingestion, SECOND)
    END AS freshness_seconds
FROM recent_ingestion;
```

For genuine end-to-end freshness, I would compare source watermarks with destination watermarks and use heartbeat or control records.

The revised recent-partition query distinguishes no rows, all-null timestamps, future timestamps and an observed maximum-ingestion age. It examines only yesterday/today UTC event_date partitions, excluding future event dates; late writes into older event-date partitions are outside this scope. Even a recent MAX can hide stalled tenants/partitions or gaps. Compare source/destination contiguous progress and per-critical-subset heartbeats plus publication/reconciliation evidence; this query alone does not establish end-to-end freshness.

[data-warehouse-diagram:bq-monitor-freshness]

### 8.6 Storage utilization dashboard

Use `INFORMATION_SCHEMA.TABLE_STORAGE` to identify large tables, storage growth and opportunities for retention optimization.

```sql
SELECT
    table_schema,
    table_name,
    deleted,

    ROUND(
        total_logical_bytes / POW(1024, 3), 2
    ) AS logical_gib,

    ROUND(current_physical_bytes / POW(1024, 3), 2) AS current_physical_gib,
    ROUND(time_travel_physical_bytes / POW(1024, 3), 2) AS time_travel_gib,
    ROUND(fail_safe_physical_bytes / POW(1024, 3), 2) AS fail_safe_gib,

    ROUND(
        total_physical_bytes / POW(1024, 3), 2
    ) AS physical_including_time_travel_gib,

    ROUND(
        active_logical_bytes / POW(1024, 3), 2
    ) AS active_logical_gib,

    ROUND(
        long_term_logical_bytes / POW(1024, 3), 2
    ) AS long_term_logical_gib

FROM
    `region-us`.INFORMATION_SCHEMA.TABLE_STORAGE

WHERE total_logical_bytes > 0
   OR total_physical_bytes + fail_safe_physical_bytes > 0

ORDER BY total_logical_bytes DESC;
```

The revised storage snapshot includes retained deleted objects as well as live rows. current_physical_bytes differs from total_physical_bytes, which already includes time travel and excludes fail-safe; do not add time travel twice. Use matching billing-model units, byte-time history and actual billing rather than a current snapshot to estimate a monthly charge. [Storage metadata interpretation](https://docs.cloud.google.com/bigquery/docs/information-schema-table-storage).

Storage metadata is not necessarily updated immediately, so it is not an appropriate primary signal for real-time ingestion alerting.

[data-warehouse-diagram:bq-monitor-storage]

### 8.7 Security and governance dashboard

Using Cloud Audit Logs, I would build dashboards covering:

| Metric                            | Purpose                                          |
| --------------------------------- | ------------------------------------------------ |
| Sensitive table reads             | Monitor confidential data access                 |
| Access denied events              | Detect security violations and misconfigurations |
| IAM policy changes                | Detect unexpected privilege changes              |
| Table deletions                   | Investigate destructive operations               |
| Large data exports                | Investigate potential exfiltration               |
| Service account usage             | Identify abnormal usage                          |
| Reservation configuration changes | Identify unexpected capacity changes             |
| Cross-project data access         | Understand governance boundaries                 |

The dashboard should be restricted to authorized governance and security users.

Audit logs alone are not a complete exfiltration prevention solution. They should complement IAM, VPC Service Controls, policy tags, masking and other preventive controls.

[data-warehouse-diagram:bq-monitor-governance]

## 9. Which dashboard technology would you choose?

| Technology                     | Best suited for                                               | Limitations                                             |
| ------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------- |
| Cloud Monitoring dashboards    | Operational monitoring and alerting                           | Less flexible for complex historical business analytics |
| BigQuery administrative charts | Native workload and capacity troubleshooting                  | Primarily BigQuery-focused                              |
| Looker                         | Enterprise analytics, governed reporting and cost attribution | Additional modeling and administration                  |
| Looker Studio                  | Lightweight SQL-based monitoring dashboards                   | Less suitable as the primary incident-management system |
| Grafana                        | Unified operational monitoring across multiple services       | Requires integration and maintenance                    |
| Custom web application         | Highly specialized observability workflows                    | Higher development and operational cost                 |

I would generally choose a hybrid architecture.

**Cloud Monitoring** would handle operational alerts and near-real-time service health.

**Looker or Grafana** would provide historical analysis, workload comparison, cost attribution and executive reporting.

**BigQuery administrative charts and execution graphs** would remain the primary tools for deep query and reservation troubleshooting.

[data-warehouse-diagram:bq-monitor-hybrid]

## 10. How would you troubleshoot a slow BigQuery production workload?

Suppose users report that queries previously completed in 10 seconds but now take two minutes.

I would follow a structured investigation.

### Step 1: Determine the blast radius

Is the problem affecting one query, one user, one project, one reservation or the entire organization?

If multiple unrelated queries in the same reservation become slow simultaneously, shared-resource contention becomes more likely.

### Step 2: Compare historical execution metrics

Compare queue time, execution time, bytes processed, slot milliseconds and average slots against previous successful executions.

### Step 3: Inspect slot demand

Check `JOBS_TIMELINE`, reservation utilization, pending-job counts, concurrent workloads and estimated runnable units.

### Step 4: Analyze the query execution graph

Identify the slowest execution stage, shuffle output, spilled bytes, record amplification and skewed processing.

### Step 5: Review recent changes

Inspect deployment history and audit logs for changes to SQL, table schemas, partitioning, reservation assignments, autoscaling limits and newly introduced workloads.

### Step 6: Check external dependencies

For federated and external queries, inspect source database performance, network connectivity and external file layout.

### Step 7: Resolve and validate

Apply the appropriate fix, rerun representative workloads and compare P95 latency, queue time, slot consumption, error rates and cost against the previous baseline.

[data-warehouse-diagram:bq-monitor-troubleshooting]

## 11. Production monitoring best practices

### 11.1 Define workload-specific SLAs

Different workloads have different performance requirements.

| Workload                | Example SLA                     |
| ----------------------- | ------------------------------- |
| Customer-facing BI      | P95 latency below 5 seconds     |
| Internal BI             | P95 latency below 15 seconds    |
| Streaming ingestion     | Data freshness below 60 seconds |
| CDC replication         | Lag below 120 seconds           |
| Hourly ETL              | Complete within 15 minutes      |
| Daily finance reporting | Available before 7 AM           |
| Data science            | Best-effort execution           |

It would be inappropriate to alert on a 60-second execution time for a large overnight ETL transformation simply because that threshold is unacceptable for an interactive dashboard.

### 11.2 Avoid alert fatigue

Alerts should represent actionable conditions.

Instead of alerting whenever slot utilization exceeds 90%, use a combination of signals:

[data-warehouse-diagram:bq-monitor-alerts]

The example alert requires utilization above ninety percent **and** known runnable-work indicator above thirty percent **and** BI P95 above five seconds, sustained for ten minutes. Align these signals to the same workload/reservation and windows, enforce sample/coverage requirements, and route missing telemetry as its own condition. It is pseudologic, not a deployed alert policy.

This reduces unnecessary alerts during periods of high but healthy compute utilization.

Implementing such an alert may require custom metrics or a suitable multi-condition alerting policy.

### 11.3 Monitor the monitoring system

The observability platform itself can fail.

Monitor its collector execution status, last successful collection time, missing project telemetry, failed scheduled queries, log-sink delivery problems, dashboard data freshness and custom metric publication.

A dashboard showing zero failed queries because the collector stopped running is more dangerous than a dashboard reporting failures.

[data-warehouse-diagram:bq-monitor-self-monitor]

### 11.4 Avoid double-counting BigQuery script jobs

A multi-statement SQL script can have a parent job and multiple child jobs.

If you aggregate statistics from both, bytes and slot consumption may be counted twice.

For statement-level resource aggregation, a common approach is:

```text
AND statement_type IS DISTINCT FROM 'SCRIPT'
```

For end-to-end script latency and script success monitoring, retain parent jobs separately.

### 11.5 Monitor monitoring costs

The observability platform should not become a major source of BigQuery expenditure.

| Technique                            | Benefit                                  |
| ------------------------------------ | ---------------------------------------- |
| Incremental metadata extraction      | Avoid repeated historical scanning       |
| Partitioned monitoring tables        | Reduce dashboard bytes scanned           |
| Clustered monitoring tables          | Improve workload filtering               |
| Pre-aggregated metrics               | Reduce repetitive analytical computation |
| Short raw timeline retention         | Reduce storage volume                    |
| Longer aggregate retention           | Preserve historical trends               |
| Low-cardinality custom metrics       | Control Monitoring costs                 |
| Dedicated monitoring workload labels | Identify observability expenditure       |

For high-volume organizations, I would also isolate monitoring workloads from business-critical reservations where appropriate.

### 11.6 Secure the monitoring platform

Monitoring metadata can expose sensitive information, including user identities, SQL literals, business table names, customer identifiers, audit events and business workload schedules.

I would implement least-privilege IAM, separate restricted audit datasets, authorized reporting views, appropriate encryption, retention controls and monitoring of the observability project's own access logs.

### 11.7 Infrastructure as code

I would manage the monitoring infrastructure using Terraform or an equivalent infrastructure-as-code framework.

This includes metrics scopes, alerting policies, dashboards, notification channels, logging sinks, IAM bindings, datasets, service accounts and scheduled collectors.

This makes monitoring configuration reproducible, version-controlled and consistent across development, staging and production environments.

## 12. Complete production implementation roadmap

| Phase | Implementation                                 | Outcome                        |
| ----- | ---------------------------------------------- | ------------------------------ |
| 1     | Inventory projects, workloads and reservations | Complete monitoring scope      |
| 2     | Define SLAs and workload ownership             | Business-driven monitoring     |
| 3     | Configure Cloud Monitoring metrics scope       | Central operational visibility |
| 4     | Configure aggregated audit logging sinks       | Central governance visibility  |
| 5     | Build INFORMATION_SCHEMA collectors            | Historical job telemetry       |
| 6     | Build partitioned monitoring tables            | Efficient metadata storage     |
| 7     | Implement custom metrics                       | Business SLA monitoring        |
| 8     | Build query and capacity dashboards            | Performance visibility         |
| 9     | Integrate Cloud Billing Export                 | Financial attribution          |
| 10    | Configure alert policies                       | Proactive incident detection   |
| 11    | Integrate Slack and incident management        | Automated escalation           |
| 12    | Create troubleshooting runbooks                | Faster incident resolution     |
| 13    | Implement regression detection                 | Proactive query optimization   |
| 14    | Review capacity and cost periodically          | Continuous improvement         |

## 13. Interview-ready answer

In a production BigQuery environment, I would implement a centralized observability framework covering performance, capacity, reliability, cost, data freshness and governance.

I would use `INFORMATION_SCHEMA.JOBS_BY_ORGANIZATION` to collect query-level metrics such as execution time, queue time, bytes processed, bytes billed, slot milliseconds, job failures and query hashes. I would use `JOBS_TIMELINE_BY_ORGANIZATION` for granular slot consumption and resource contention analysis, and `RESERVATIONS_TIMELINE` to monitor historical capacity and autoscaling.

For query performance, I would track P50, P95 and P99 latency instead of relying only on averages. I would compare recurring query patterns to detect regressions and use execution graphs to investigate expensive joins, shuffle spilling and skew.

To identify slot contention, I would correlate reservation utilization, concurrent jobs, queue time and `period_estimated_runnable_units`. This helps distinguish insufficient compute capacity from inefficient SQL.

I would integrate Cloud Monitoring for native and custom metrics, dashboards and real-time operational alerting, while using Cloud Logging and aggregated audit sinks to monitor administrative activity, resource access and security events.

For centralized reporting, I would create a dedicated observability project containing partitioned and clustered historical monitoring tables, populated through incremental metadata collectors. I would integrate Cloud Billing Export for actual cost reporting and implement workload-level attribution using job labels.

Finally, I would build dashboards using Cloud Monitoring and Looker or Grafana, configure workload-specific alerts, integrate incident-management channels and establish troubleshooting runbooks.

**The objective is not simply to monitor whether BigQuery queries succeed. It is to ensure that the entire data platform remains reliable, predictable, cost-efficient, secure and capable of meeting business SLAs.**

## 14. Important official documentation

| Documentation                | Reference                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| BigQuery monitoring overview | [Google Cloud documentation](https://cloud.google.com/bigquery/docs/monitoring)                         |
| Job metadata                 | [INFORMATION_SCHEMA.JOBS](https://cloud.google.com/bigquery/docs/information-schema-jobs)               |
| Slot consumption timeline    | [JOBS_TIMELINE](https://cloud.google.com/bigquery/docs/information-schema-jobs-timeline)                |
| Reservation history          | [RESERVATIONS_TIMELINE](https://cloud.google.com/bigquery/docs/information-schema-reservation-timeline) |
| Reservation monitoring       | [Monitor BigQuery reservations](https://cloud.google.com/bigquery/docs/reservations-monitoring)         |
| Dashboards and alerts        | [Cloud Monitoring for BigQuery](https://cloud.google.com/bigquery/docs/monitoring-dashboard)            |
| Audit logging                | [BigQuery audit logs](https://cloud.google.com/bigquery/docs/reference/auditlogs)                       |
| Query troubleshooting        | [Troubleshoot query issues](https://cloud.google.com/bigquery/docs/troubleshoot-queries)                |
| Capacity planning            | [BigQuery slot estimator](https://cloud.google.com/bigquery/docs/slot-estimator)                        |
