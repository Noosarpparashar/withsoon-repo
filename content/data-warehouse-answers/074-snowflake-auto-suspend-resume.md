# How do auto-suspend and auto-resume work in Snowflake?

Snowflake provides **auto-suspend and auto-resume** to automatically manage the lifecycle of virtual warehouses based on workload demand.

Unlike traditional data warehouses, where compute infrastructure may remain active even when no queries are running, Snowflake allows compute resources to be released when they are idle and provisioned again when needed.

This is possible because Snowflake separates persistent data storage from compute resources.

The primary objectives are:

- Reduce unnecessary compute costs.
- Automatically provision compute resources when required.
- Eliminate manual warehouse lifecycle management.
- Support intermittent and unpredictable workloads.
- Balance query performance, cache utilization and infrastructure costs.

## 1. How do auto-suspend and auto-resume work?

[data-warehouse-diagram:sf-lifecycle-lifecycle]

Examples are independent teaching scenarios, not one deployment script. Provision the stated database/schema, tables, warehouses, roles and permissions first. Financial totals assume compatible currencies/units and complete reporting keys. DDL, suspension and ABORT ALL QUERIES are administrative review examples; no live object is modified here. Conventional fixed-size single-cluster examples use stated Gen1 rates, not universal rates for every product/generation.

### 1.1 Auto-suspend

Auto-suspend automatically stops a virtual warehouse after a configured period of inactivity.

For example:

```sql
CREATE WAREHOUSE analytics_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 300
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

Here:

| Parameter           | Description                                 |
| ------------------- | ------------------------------------------- |
| WAREHOUSE_SIZE      | Medium compute capacity                     |
| AUTO_SUSPEND        | Suspend after 300 seconds of inactivity     |
| AUTO_RESUME         | Automatically resume when required          |
| INITIALLY_SUSPENDED | Create without immediately starting compute |

Suppose a query completes at 10:00 AM and no additional queries arrive.

The warehouse becomes idle and is automatically suspended approximately five minutes later.

If another query arrives during those five minutes, the warehouse remains active. The inactivity countdown effectively starts again after the workload finishes.

Auto-suspend does not terminate a long-running query simply because the configured number of seconds has elapsed.

### 1.2 Auto-resume

Auto-resume automatically starts a suspended warehouse when a submitted statement requires its compute resources.

```sql
USE WAREHOUSE analytics_wh;

SELECT
    customer_id,
    SUM(order_amount)
FROM sales
GROUP BY customer_id;
```

Internally, Snowflake:

1. Receives the SQL statement.
2. Determines whether warehouse compute is required.
3. Detects that the warehouse is suspended.
4. Provisions compute resources.
5. Executes the query when sufficient resources become available.
6. Returns the results.

The user does not need to manually start the warehouse when auto-resume is enabled.

Statements that can be satisfied entirely through metadata or persisted query results may not require warehouse compute at all.

### 1.3 Important configuration parameters

Snowflake's default configuration for a standard virtual warehouse is:

| Parameter           | Default     | Purpose                         |
| ------------------- | ----------- | ------------------------------- |
| AUTO_SUSPEND        | 600 seconds | Automatically stop idle compute |
| AUTO_RESUME         | TRUE        | Automatically start compute     |
| AUTO_SUSPEND = 0    | Disabled    | Keep warehouse running          |
| AUTO_SUSPEND = NULL | Disabled    | Keep warehouse running          |

One important implementation detail is that Snowflake's background suspension process runs approximately every 30 seconds. Therefore, auto-suspend is not a precise second-by-second scheduling mechanism.

Five seconds is not an exact shutdown schedule because the standard-warehouse background check operates on roughly a 30-second interval. Zero or NULL disables automatic suspension; neither means immediate shutdown. Inspect the actual object and product rules rather than assuming inherited defaults. See [lifecycle parameters](https://docs.snowflake.com/en/sql-reference/sql/alter-warehouse).

### 1.4 Manual suspension and resumption

You can also control the warehouse explicitly.

```sql
-- Suspend the warehouse
ALTER WAREHOUSE analytics_wh SUSPEND;

-- Resume the warehouse
ALTER WAREHOUSE analytics_wh RESUME;

-- Change the inactivity threshold
ALTER WAREHOUSE analytics_wh
SET AUTO_SUSPEND = 60;

-- Disable automatic resumption
ALTER WAREHOUSE analytics_wh
SET AUTO_RESUME = FALSE;
```

When `AUTO_RESUME = FALSE`, statements requiring warehouse compute cannot execute against a suspended warehouse until it is explicitly resumed.

This configuration can be useful for expensive warehouses that should operate only during controlled processing windows.

## 2. What happens to compute resources when a warehouse is suspended?

A Snowflake virtual warehouse consists of compute resources responsible for executing SQL queries, data loading, transformations, joins, aggregations and other operations.

When the warehouse is suspended, Snowflake shuts down its allocated compute resources.

[data-warehouse-diagram:sf-lifecycle-resources]

The illustrated resources are conceptual; persistent tables, metadata, warehouse definitions and privileges are separate from released compute.

### 2.1 Resources released and retained

| Component                        | After suspension                                 |
| -------------------------------- | ------------------------------------------------ |
| CPU resources                    | Released                                         |
| Compute memory                   | Released                                         |
| Local disk cache                 | Discarded                                        |
| Warehouse compute billing        | Stops after shutdown, subject to minimum billing |
| Persistent table data            | Retained                                         |
| Micro-partitions                 | Retained                                         |
| Table metadata                   | Retained                                         |
| Warehouse configuration          | Retained                                         |
| User permissions                 | Retained                                         |
| Eligible persisted query results | Retained independently                           |

### 2.2 Does suspending a warehouse delete data?

No.

Snowflake stores persistent table data independently of warehouse compute.

For example, suppose an X-Large warehouse processes a 10 TB sales table. Suspending that warehouse does not delete, relocate or modify the 10 TB table.

Another warehouse can continue querying the same table while the X-Large warehouse remains suspended.

### 2.3 What happens to currently running queries?

Normal suspension allows statements already executing to complete. Resources that are still processing those statements are released when they finish.

Auto-suspension normally occurs only when the warehouse is inactive.

Explicitly aborting queries is a separate operation:

```sql
ALTER WAREHOUSE analytics_wh ABORT ALL QUERIES;
```

Normal suspension allows executing work to finish or time out before those resources are released. ABORT ALL QUERIES explicitly cancels work and is not a substitute for ordinary cost-management suspension. A started suspend request is not yet a completed transition. See [event semantics](https://docs.snowflake.com/en/sql-reference/account-usage/warehouse_events_history).

### 2.4 Does suspension eliminate all Snowflake costs?

No. It eliminates ongoing compute consumption for that suspended warehouse, subject to the applicable billing minimum.

Other costs may continue:

- Persistent storage.
- Time Travel and Fail-safe storage.
- Other running warehouses.
- Serverless services such as Snowpipe.
- Applicable cloud services consumption.
- Data transfer charges.

## 3. What happens to the warehouse's local cache?

Snowflake warehouses maintain a local data cache that stores data previously retrieved from persistent storage.

When subsequent queries access overlapping data, Snowflake can potentially read it from the local cache instead of retrieving it again from remote cloud storage.

**The warehouse's local data cache is discarded when the warehouse is suspended.**

### 3.1 How the local cache works

[data-warehouse-diagram:sf-lifecycle-cache]

Consider the following queries:

```sql
SELECT region, SUM(order_amount)
FROM sales
WHERE order_date = '2026-12-01'
GROUP BY region;
```

```sql
SELECT product_category, SUM(order_amount)
FROM sales
WHERE order_date = '2026-12-01'
GROUP BY product_category;
```

Although these queries produce different results, they access overlapping portions of the same table.

The second query can reuse overlapping date/amount input, while product_category may need a read if not cached. It computes a different result and still consumes warehouse resources. Eviction and compute-cluster routing affect actual locality.

If the warehouse is suspended between the two queries, that benefit is lost.

### 3.2 Difference between Snowflake's caching mechanisms

It is important to distinguish three different caching and optimization mechanisms.

| Feature                                      | Persisted result cache                     | Warehouse local cache          | Metadata                              |
| -------------------------------------------- | ------------------------------------------ | ------------------------------ | ------------------------------------- |
| Contains                                     | Previous query results                     | Previously accessed table data | Table and micro-partition information |
| Associated with                              | Snowflake-managed result storage           | Warehouse compute              | Cloud services                        |
| Requires identical query                     | Generally yes, with eligibility conditions | No                             | No                                    |
| Survives suspension                          | Yes                                        | No                             | Yes                                   |
| Main purpose                                 | Avoid recomputing results                  | Reduce remote reads            | Optimize execution and pruning        |
| Requires warehouse compute when fully reused | No                                         | Yes                            | Depends on operation                  |

Persisted query results are generally retained for 24 hours. Eligible reuse can extend retention, up to a maximum of 31 days from the original execution.

Consequently, suspending a warehouse does not necessarily mean that every subsequent query must reread the underlying table.

## 4. Does frequent suspension affect query performance?

Yes. Frequent suspension can negatively affect performance through two primary mechanisms.

### 4.1 Compute provisioning latency

When a warehouse resumes, Snowflake must provision compute resources before executing statements that require them.

Provisioning is often quick, but its duration varies depending on resource availability and warehouse characteristics.

For example:

| Query stage          | Warm warehouse | Suspended warehouse |
| -------------------- | -------------- | ------------------- |
| Compilation          | 0.5 sec        | 0.5 sec             |
| Compute provisioning | 0 sec          | 2 sec               |
| Query execution      | 1 sec          | 1 sec               |
| Total response time  | 1.5 sec        | 3.5 sec             |

For a 30-minute batch job, an additional two seconds is insignificant.

For a two-second target, the hypothetical two-second provisioning delay is material. This is not a startup SLA. Result reuse can avoid warehouse provisioning, while actual execution can also have queueing and cold-read overhead.

[data-warehouse-diagram:sf-lifecycle-provisioning]

### 4.2 Cold-cache performance degradation

After resuming, the warehouse must rebuild its local data cache through subsequent data access.

This can make initial queries slower, particularly for workloads repeatedly scanning the same data.

### Illustrative query execution times

[data-warehouse-diagram:sf-lifecycle-rewarm]

Hypothetical sequence: first query after resume 18 seconds, then 11, seven and five; the next resume’s first query takes 19. Timing alone does not isolate cache effects; inspect controlled profiles.

The actual performance degradation depends on:

- Amount of data scanned.
- Data locality and cache hit ratio.
- Query complexity.
- Micro-partition pruning efficiency.
- Warehouse size.
- Resource availability.
- Eligibility for persisted result reuse.

### 4.3 Which workloads are most affected?

| Workload                            | Impact of frequent suspension |
| ----------------------------------- | ----------------------------- |
| Scheduled batch ETL                 | Usually low                   |
| Hourly data ingestion               | Usually low                   |
| Repetitive BI dashboards            | High                          |
| Customer-facing analytics           | Potentially very high         |
| Exploratory SQL                     | Moderate                      |
| Data science experiments            | Workload dependent            |
| Queries served by persisted results | Usually low                   |

Keeping a warehouse running also has a cost. Cache retention is valuable only when subsequent queries are likely to reuse the cached data.

## 5. How would you configure auto-suspend for batch versus interactive workloads?

There is no universally optimal auto-suspend setting. It should be determined by query frequency, idle intervals, cache reuse, cost sensitivity and performance SLAs.

The following configurations refer to conventional Snowflake virtual warehouses.

### 5.1 Batch ETL workloads

Consider an Airflow pipeline that executes every hour:

[data-warehouse-diagram:sf-lifecycle-batch]

If the pipeline runs for 10 minutes every hour, there is little reason to keep its warehouse running for the remaining 50 minutes.

**Recommended starting configuration:**

```sql
CREATE WAREHOUSE etl_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

Advantages:

- Minimal idle compute costs.
- Automatic availability for scheduled pipelines.
- No manual infrastructure management.
- Limited impact of provisioning latency on long-running jobs.
- Independent lifecycle from reporting workloads.

However, consider gaps between pipeline stages.

For example, if an Airflow DAG alternates between Snowflake transformations and three-minute external validation steps, a 60-second suspension threshold may cause repeated shutdowns and restarts within the same pipeline.

In that situation, increase the threshold to 300 seconds or restructure the pipeline to execute Snowflake operations closer together.

### 5.2 Cost calculation for a batch warehouse

Assume:

- Medium standard warehouse: 4 credits/hour.
- Pipeline frequency: once every hour.
- Pipeline execution time: 10 minutes.
- Auto-suspend threshold: 60 seconds.
- Single cluster.

[data-warehouse-diagram:sf-lifecycle-batch-cost]

Idealized Gen1 Medium at four credits/hour: always on = 96 credits/day. Twenty-four hourly ten-minute jobs plus one minute idle each = 264 minutes = 4.4 hours = 17.6 credits/day, approximately 81.7% lower. Every activation already exceeds 60 seconds. Excludes variable provisioning/polling, retries, other workloads and non-warehouse services.

Over 30 days:

| Metric                | Always running | Auto-suspend |
| --------------------- | -------------- | ------------ |
| Daily compute hours   | 24             | 4.4          |
| Monthly compute hours | 720            | 132          |
| Monthly credits       | 2,880          | 528          |
| Monthly credits saved | —              | 2,352        |

This demonstrates why auto-suspend is particularly beneficial for periodic batch workloads.

### 5.3 Interactive BI workloads

Consider 200 employees accessing Power BI, Tableau or Looker dashboards throughout the business day.

The warehouse receives queries at irregular intervals:

```text
09:00 → Dashboard query
09:02 → Dashboard query
09:05 → Dashboard query
09:08 → Dashboard query
09:12 → Dashboard query
09:14 → Dashboard query
```

If auto-suspend is configured for 60 seconds, the warehouse could repeatedly become suspended between user requests.

This introduces provisioning overhead and discards reusable cached data.

A better starting configuration would be:

```sql
CREATE WAREHOUSE bi_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 600
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

A ten-minute inactivity threshold can keep the warehouse available between closely spaced dashboard requests without requiring it to remain active overnight.

Evaluate longer idle windows for repeated BI work than for sporadic engineering/science work, using actual workload and metering. This is not a rule to keep every BI warehouse active overnight. See [cache guidance](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-cache).

[data-warehouse-diagram:sf-lifecycle-interactive]

### 5.4 Visual comparison

[data-warehouse-diagram:sf-lifecycle-timeout-compare]

For three-minute starts and short queries, a 60-second timeout can suspend between requests while a ten-minute timeout can retain the same active cluster’s locality. Actual arrivals, runtimes, polling and eviction determine the outcome.

The shorter timeout reduces idle billing, while the longer timeout can improve response times through cache reuse.

### 5.5 Data science and exploratory workloads

Data scientists frequently execute queries, examine results, modify code and then execute another operation.

The gaps between queries may range from a few seconds to several minutes.

```sql
CREATE WAREHOUSE data_science_wh
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 300
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

Five minutes is a reasonable starting point because these users may repeatedly query the same dataset, but they may also leave their notebooks idle for extended periods.

### 5.6 Mission-critical, low-latency applications

For customer-facing analytics with strict response-time requirements, it may be appropriate to keep a warehouse continuously available during business hours.

```sql
ALTER WAREHOUSE critical_analytics_wh
SET
    AUTO_SUSPEND = 0
    AUTO_RESUME = TRUE;
```

Be careful: this warehouse will continue consuming compute credits even without incoming queries.

A scheduler can suspend outside operating hours, but AUTO_RESUME = TRUE lets a later permitted compute request start it again. Enforcing closed hours also needs an appropriate admission/access/orchestration or auto-resume policy; manual suspension alone is not an access restriction.

### 5.7 Recommended configuration by workload

| Workload                         | Starting auto-suspend | Auto-resume |
| -------------------------------- | --------------------- | ----------- |
| Isolated scheduled ETL           | 30–60 seconds         | TRUE        |
| Multi-stage ETL pipeline         | 60–300 seconds        | TRUE        |
| Infrequent ingestion             | 30–60 seconds         | TRUE        |
| Development/testing              | 60–300 seconds        | TRUE        |
| Data science                     | 300 seconds           | TRUE        |
| Interactive BI dashboards        | 600–900 seconds       | TRUE        |
| Frequently accessed analytics    | 600–1,800 seconds     | TRUE        |
| Strict low-latency application   | Disabled or scheduled | TRUE        |
| Controlled, expensive batch jobs | 60 seconds            | FALSE       |

These are initial engineering recommendations, not mandatory Snowflake settings. They should be adjusted using measured workload behavior.

### 5.8 Special case: Snowflake Interactive Warehouses

Do not confuse an ordinary virtual warehouse serving interactive BI queries with Snowflake's dedicated **Interactive Warehouse** product.

Dedicated Interactive Warehouses have different lifecycle and billing characteristics.

| Property                     | Conventional warehouse    | Interactive Warehouse             |
| ---------------------------- | ------------------------- | --------------------------------- |
| Minimum compute billing      | 60 seconds                | 1 hour                            |
| Default auto-suspend | Inspect actual conventional settings | Inspect actual Interactive settings |
| Minimum enabled auto-suspend | Short intervals supported | 3,600 seconds                     |
| Typical use                  | General SQL, ETL and BI   | Low-latency interactive analytics |

The dedicated Interactive product has a documented one-hour minimum enabled timeout and separate warm-up/billing rules. The November 17, 2026 change describes a one-hour default/minimum rollout; inspect current SQL-reference behavior and actual retained settings rather than inferring them from ordinary CREATE WAREHOUSE. Existing objects may retain earlier settings. See [Interactive lifecycle change](https://docs.snowflake.com/en/release-notes/bcr-bundles/un-bundled/bcr-2473) and [SQL reference](https://docs.snowflake.com/en/sql-reference/sql/create-interactive-warehouse).

[data-warehouse-diagram:sf-lifecycle-products]

The remaining billing examples in this answer assume conventional virtual warehouses.

## 6. How do minimum billing periods influence this decision?

Snowflake uses per-second compute billing for conventional warehouses, with a **minimum billing period of 60 seconds every time compute starts or resumes.**

After those first 60 seconds, consumption is billed by the second until compute shuts down.

### 6.1 Understanding the billing formula

For a conventional single-cluster warehouse of fixed size:

**Fixed-size single-cluster activation credits = max(60, active seconds) / 3,600 × hourly rate.**

Where:

- T = actual compute running time in seconds.
- R = hourly warehouse credit consumption rate.

Apply this simplified formula to each uninterrupted fixed-size single-cluster activation. Upsizing can impose a separate minimum for newly added resources, and multi-cluster/product-specific billing needs the relevant resource intervals. One warehouse resume count times a flat rate is not an exact bill. See [compute billing](https://docs.snowflake.com/en/user-guide/cost-understanding-compute).

[data-warehouse-diagram:sf-lifecycle-minimum]

| Actual running time | Billed time |
| ------------------- | ----------- |
| 5 seconds           | 60 seconds  |
| 15 seconds          | 60 seconds  |
| 45 seconds          | 60 seconds  |
| 60 seconds          | 60 seconds  |
| 61 seconds          | 61 seconds  |
| 90 seconds          | 90 seconds  |
| 300 seconds         | 300 seconds |

The 60-second minimum is not a rounding rule for every minute. A warehouse running for 61 seconds is billed for 61 seconds, not 120 seconds.

### 6.2 Worked conventional-warehouse cost comparison

[data-warehouse-diagram:sf-lifecycle-activation]

Assume fixed Gen1 Medium four credits/hour, ten-second non-overlapping queries, starts every 300 seconds and no result-reuse bypass. Exactly 288 starts occur at seconds 0 through 86,100, with no further arrivals:

| Idle timeout | Activation pattern | Modeled workload credits |
| --- | --- | --- |
| 30 seconds | 288 activations; 40 active seconds each, billed at 60 | 19.20 |
| 60 seconds | 288 activations of 70 seconds | 22.40 |
| 300 seconds | One activation through second 86,410 | Approximately 96.01 |
| 600 seconds | One activation through second 86,710 | Approximately 96.34 |

The 60-second example gives 22.40 credits per finite modeled workload and 672 for 30 identical independent workloads. Longer-timeout totals include a final idle tail beyond the 24-hour start window and are not all totals for an identical calendar billing window. Always on for exactly 24 hours is the separate 96-credit baseline.

Assumes exact suspension, no provisioning/retries, one cluster and no other requests. A continuous repeated workload can join adjacent days into one activation. Use actual meter intervals for production billing.

### 6.3 When frequent suspension increases cost

Consider three queries, each taking 10 seconds, arriving at 0, 45 and 90 seconds.

Suppose an external scheduler immediately suspends the warehouse after every query.

**Scenario A: Suspend after every query**

| Query   | Actual runtime | Billed runtime |
| ------- | -------------- | -------------- |
| Query 1 | 10 sec         | 60 sec         |
| Query 2 | 10 sec         | 60 sec         |
| Query 3 | 10 sec         | 60 sec         |
| Total   | 30 sec         | 180 sec        |

**Scenario B: Keep the warehouse running across all three queries**

The warehouse starts at second 0 and is explicitly suspended after the final query completes at second 100.

Total billed runtime = 100 seconds.

**Repeated suspension**

**180 seconds**

**Continuous execution**

**100 seconds**

44.4% lower billed compute time

Idealized externally scheduled suspension example, not AUTO_SUSPEND = 0.

[data-warehouse-diagram:sf-lifecycle-repeat]

In this example, aggressively shutting down compute is actually more expensive than leaving it running.

However, that does not mean keeping compute alive is always cheaper.

If the same queries arrive 30 minutes apart, suspension is generally much more economical.

### 6.4 When the 60-second minimum stops being important

Consider an ETL query that takes 20 minutes.

If the warehouse suspends immediately after the job, it has already exceeded its minimum billing period.

The next scheduled execution takes another 20 minutes.

Here, the minimum billing rule has little practical effect. The major cost consideration is how much idle time is billed after each execution.

### 6.5 Does configuring auto-suspend below 60 seconds make sense?

Sometimes.

For example, assume an infrequent job runs for 50 seconds.

| Auto-suspend | Approximate running time | Billed time |
| ------------ | ------------------------ | ----------- |
| 30 seconds   | 80 seconds               | 80 seconds  |
| 60 seconds   | 110 seconds              | 110 seconds |
| 300 seconds  | 350 seconds              | 350 seconds |

Although the minimum billing period is 60 seconds, the warehouse has already been running for 50 seconds when its idle countdown begins.

A 30-second inactivity threshold can therefore reduce costs compared with a 60-second threshold.

**The minimum billing period starts when compute is activated, whereas the auto-suspend countdown starts when the warehouse becomes inactive.**

They are two independent mechanisms.

Actual timing varies with polling and ongoing work. The billing clock starts at activation; the idle timeout begins after inactivity. A 50-second task plus 30 idle seconds is an 80-second interval.

[data-warehouse-diagram:sf-lifecycle-clocks]

## 7. How would you implement this in a production environment?

I would create independent warehouses for different workload categories instead of using a single shared warehouse with one auto-suspend policy.

[data-warehouse-diagram:sf-lifecycle-architecture]

### 7.1 Create workload-specific warehouses

```sql
CREATE WAREHOUSE etl_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;

CREATE WAREHOUSE bi_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 600
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;

CREATE WAREHOUSE data_science_wh
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 300
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

### 7.2 Implement role-based warehouse access

```sql
GRANT USAGE ON WAREHOUSE etl_wh
TO ROLE etl_role;

GRANT USAGE ON WAREHOUSE bi_wh
TO ROLE bi_role;

GRANT USAGE ON WAREHOUSE data_science_wh
TO ROLE data_science_role;
```

Application users should generally have permission to use their assigned warehouse without unnecessary permissions to resize it or change its lifecycle configuration.

Separate USAGE from unnecessary MODIFY/ownership or warehouse-management rights. Explicit suspend/resume/cancellation needs the applicable OPERATE/administrative privileges; ordinary permitted usage with auto-resume is a different path. Object/role creation and monitoring permissions remain prerequisites.

### 7.3 Configure multi-cluster warehouses

For a high-concurrency BI workload:

```sql
CREATE WAREHOUSE enterprise_bi_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    MIN_CLUSTER_COUNT = 1
    MAX_CLUSTER_COUNT = 5
    SCALING_POLICY = 'STANDARD'
    AUTO_SUSPEND = 600
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

Multi-cluster warehouses require Enterprise Edition or higher.

An important distinction is that auto-suspend and auto-resume operate at the **warehouse level**, whereas multi-cluster scaling policies manage the number of running clusters within that warehouse.

The entire warehouse becomes eligible for auto-suspension when it has scaled down to its minimum cluster count and remains inactive for the configured interval.

Additional clusters can stop through scaling policy while the warehouse remains available. Per-cluster cold caches and billing can differ; inspect cluster events and actual service settings, including QAS, before estimating cost.

[data-warehouse-diagram:sf-lifecycle-clusters]

### 7.4 Configure resource monitors

Auto-suspend prevents unnecessary idle consumption, but it cannot prevent an actively running warehouse from consuming excessive credits.

A resource monitor provides another level of protection.

```sql
CREATE RESOURCE MONITOR etl_monitor
WITH
    CREDIT_QUOTA = 500
    FREQUENCY = MONTHLY
    START_TIMESTAMP = IMMEDIATELY
TRIGGERS
    ON 70 PERCENT DO NOTIFY
    ON 90 PERCENT DO NOTIFY
    ON 100 PERCENT DO SUSPEND;

ALTER WAREHOUSE etl_wh
SET RESOURCE_MONITOR = etl_monitor;
```

In production, configure notification recipients and determine whether exceeding the quota should suspend processing or merely generate an alert.

Monitor-triggered suspension can block new work. DO SUSPEND permits current statements to finish under its documented behavior; immediate cancellation is a different action. Polling/ongoing work means this is not an exact cap, and auto-resume does not override an exhausted monitor policy. Resource monitors do not cap every serverless service; use appropriate separate budgets/alerts.

[data-warehouse-diagram:sf-lifecycle-budget]

## 8. How would you monitor and optimize auto-suspend settings?

I would monitor both cost and performance rather than optimizing solely for minimum credit consumption.

### 8.1 Inspect warehouse configurations

```sql
SHOW WAREHOUSES;
```

Review the warehouse state, size, auto-suspend setting, auto-resume setting and cluster configuration.

This helps identify warehouses that have accidentally been configured to run continuously.

### 8.2 Identify frequent suspend and resume events

Snowflake exposes warehouse lifecycle events through `WAREHOUSE_EVENTS_HISTORY`.

```sql
SELECT
    warehouse_id,
    warehouse_name,
    DATE_TRUNC('DAY', timestamp) AS event_day,
    COUNT_IF(
        event_name = 'RESUME_WAREHOUSE'
    ) AS resume_count,
    COUNT_IF(
        event_name = 'SUSPEND_WAREHOUSE'
    ) AS suspend_count
FROM snowflake.account_usage.warehouse_events_history
WHERE timestamp >= DATEADD(
    DAY, -7, CURRENT_TIMESTAMP()
)
AND event_state = 'STARTED'
AND event_name IN (
    'RESUME_WAREHOUSE',
    'SUSPEND_WAREHOUSE'
)
GROUP BY 1, 2, 3
ORDER BY event_day DESC, resume_count DESC;
```

Suppose the results look like this:

| Warehouse | Daily resumes | Daily suspensions |
| --------- | ------------- | ----------------- |
| ETL_WH    | 24            | 24                |
| BI_WH     | 180           | 180               |
| DS_WH     | 12            | 12                |

Twenty-four resume events for an hourly ETL pipeline may be perfectly normal.

However, 180 resume events for a repetitive BI workload could indicate that its inactivity threshold is too aggressive.

Count transition starts deliberately: RESUME_WAREHOUSE/SUSPEND_WAREHOUSE use EVENT_STATE = STARTED in the current model. WAREHOUSE_CONSISTENT reports eventual completion and can coalesce changes. Starts are not completed billable intervals. Inspect reasons and cluster events; group by stable WAREHOUSE_ID plus readable name/day. See [event states](https://docs.snowflake.com/en/sql-reference/account-usage/warehouse_events_history).

[data-warehouse-diagram:sf-lifecycle-events]

### 8.3 Monitor query provisioning time and cache utilization

```sql
SELECT
    warehouse_id,
    warehouse_name,
    COUNT(*) AS query_count,

    ROUND(
        AVG(queued_provisioning_time) / 1000,
        2
    ) AS avg_provisioning_seconds,

    ROUND(
        PERCENTILE_CONT(0.95)
        WITHIN GROUP (
            ORDER BY total_elapsed_time
        ) / 1000,
        2
    ) AS p95_query_seconds,

    ROUND(
        100.0 *
        SUM(
            bytes_scanned *
            percentage_scanned_from_cache
        ) /
        NULLIF(SUM(CASE
            WHEN percentage_scanned_from_cache IS NOT NULL
                THEN bytes_scanned
        END), 0),
        2
    ) AS cache_hit_percentage

FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD(
    DAY, -7, CURRENT_TIMESTAMP()
)
AND warehouse_name IS NOT NULL
AND UPPER(execution_status) = 'SUCCESS'
GROUP BY warehouse_id, warehouse_name
ORDER BY avg_provisioning_seconds DESC;
```

Important metrics:

| Metric                        | Interpretation                                                |
| ----------------------------- | ------------------------------------------------------------- |
| QUEUED_PROVISIONING_TIME      | Time waiting for compute provisioning                         |
| QUEUED_OVERLOAD_TIME          | Time waiting due to insufficient available execution capacity |
| TOTAL_ELAPSED_TIME            | Overall statement duration                                    |
| EXECUTION_TIME                | Time spent executing the query                                |
| BYTES_SCANNED                 | Volume of data scanned                                        |
| PERCENTAGE_SCANNED_FROM_CACHE | Fraction of scanned data retrieved from local cache           |

High provisioning latency combined with frequent resume events suggests a warehouse lifecycle problem.

Overload queueing suggests contention/capacity rather than only resume latency. Also monitor failures and workload-specific elapsed/queue tails so cheap result-reused requests do not hide cold starts. The byte-weighted cache metric uses known telemetry; report unknowns separately rather than treating NULL as a miss.

[data-warehouse-diagram:sf-lifecycle-observability]

### 8.4 Identify idle compute consumption

```sql
SELECT
    warehouse_id,
    warehouse_name,

    ROUND(
        SUM(credits_used_compute), 2
    ) AS total_compute_credits,

    ROUND(
        SUM(credits_attributed_compute_queries), 2
    ) AS query_compute_credits,

    ROUND(
        SUM(credits_used_compute) -
        SUM(credits_attributed_compute_queries),
        2
    ) AS unattributed_compute_credits,

    ROUND(
        100.0 * (
            SUM(credits_used_compute) -
            SUM(credits_attributed_compute_queries)
        ) /
        NULLIF(
            SUM(credits_used_compute), 0
        ),
        2
    ) AS unattributed_percentage

FROM snowflake.account_usage.warehouse_metering_history
WHERE start_time >= DATEADD(
    DAY, -7, CURRENT_TIMESTAMP()
)
AND end_time <= DATEADD(
    HOUR, -8, CURRENT_TIMESTAMP()
)
AND credits_attributed_compute_queries IS NOT NULL
GROUP BY warehouse_id, warehouse_name
ORDER BY unattributed_compute_credits DESC;
```

This estimates unattributed compute in the selected settled, known-attribution hours; it is an investigation signal, not an exact universal waste measure. Exclude unknown attribution and report excluded coverage. Align identities, time zones/windows and service/compute scopes. See [metering fields and latency](https://docs.snowflake.com/en/sql-reference/account-usage/warehouse_metering_history).

Account Usage views have reporting delays, so they are better suited to historical optimization than immediate operational monitoring. The example excludes recent hours to reduce incomplete attribution effects.

### 8.5 Compare configurations experimentally

Suppose a BI warehouse is tested with four different inactivity thresholds.

### Cost versus performance trade-off

[data-warehouse-diagram:sf-lifecycle-tradeoff]

Hypothetical seven-day trial with a three-second P95 target. The following credits, locality and latency are illustrative observations, not predictions from the timeout alone.

| Auto-suspend | Daily credits | Cache utilization | P95 latency | Meets SLA? |
| ------------ | ------------- | ----------------- | ----------- | ---------- |
| 60 sec       | 12            | 10%               | 9.2 sec     | No         |
| 300 sec      | 15            | 45%               | 5.8 sec     | No         |
| 600 sec      | 19            | 78%               | 2.6 sec     | Yes        |
| 1,800 sec    | 28            | 85%               | 2.3 sec     | Yes        |

If the business SLA requires P95 latency below three seconds, I would select 600 seconds.

It satisfies the SLA while consuming fewer credits than the 1,800-second configuration.

The objective is not simply to minimize cost or maximize performance. It is to **minimize cost while satisfying the required performance SLA.**

## 9. How would you benchmark cold-cache versus warm-cache performance?

Persisted query results can interfere with performance testing because Snowflake may return a previously computed result without executing the underlying query.

Disable persisted result reuse for the benchmarking session:

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

Then perform a controlled cold-cache and warm-cache experiment on a dedicated test warehouse.

```sql
-- Clear warehouse-local cache through suspension
ALTER WAREHOUSE benchmark_wh SUSPEND;

ALTER WAREHOUSE benchmark_wh RESUME;

USE WAREHOUSE benchmark_wh;

-- First execution: cold cache
SELECT
    customer_id,
    SUM(order_amount)
FROM sales
GROUP BY customer_id;

-- Second execution: potentially warm cache
SELECT
    customer_id,
    SUM(order_amount)
FROM sales
GROUP BY customer_id;
```

Compare the two queries using Snowsight Query Profile and Query History.

| Metric                              | Cold cache | Warm cache |
| ----------------------------------- | ---------- | ---------- |
| Data scanned                        | 50 GB      | 50 GB      |
| Percentage scanned from local cache | 0%         | 85%        |
| Execution time                      | 25 sec     | 9 sec      |
| Performance improvement             | —          | 64%        |

These measurements are illustrative.

Repeat controlled trials with correct results, stable data, generation/size/clusters, QAS/Optima, roles/settings and concurrency. Verify full suspension/readiness on dedicated compute; inspect actual profile cache fractions and recorded query IDs. Restore prior QUERY_TAG, USE_CACHED_RESULT and test warehouse policy.

[data-warehouse-diagram:sf-lifecycle-benchmark]

Because this example explicitly resumes compute before executing the query, it primarily measures cache effects. To measure end-to-end auto-resume latency, submit the query against a suspended warehouse with auto-resume enabled.

## 10. Common mistakes in production

| Mistake                                                 | Consequence                                        | Solution                                 |
| ------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------- |
| Setting AUTO_SUSPEND = 0 expecting immediate suspension | Warehouse runs continuously                        | Use a short positive value               |
| Using one warehouse for every workload                  | Conflicting lifecycle and performance requirements | Separate warehouses                      |
| Setting an extremely short BI timeout                   | Cold starts and cache loss                         | Increase the timeout                     |
| Setting a long timeout for hourly batch jobs            | Excessive idle compute charges                     | Reduce the timeout                       |
| Assuming every resume is free                           | Repeated minimum billing                           | Account for activation frequency         |
| Assuming suspension clears every cache                  | Incorrect benchmarking conclusions                 | Distinguish result and local data caches |
| Ignoring gaps between Airflow tasks                     | Frequent starts within one pipeline                | Match timeout to pipeline structure      |
| Disabling auto-resume without orchestration             | Queries fail against suspended compute             | Enable auto-resume or explicitly resume  |
| Optimizing only average latency                         | Poor performance for some users                    | Monitor P95 and P99 latency              |
| Relying exclusively on auto-suspend for cost control    | Expensive active queries remain uncontrolled       | Add resource monitors and query controls |

## 11. Frequently asked interview follow-up questions

### Can a warehouse suspend while a 60-minute query is running if AUTO_SUSPEND is 60 seconds?

No. The threshold measures inactivity, not query execution duration.

### Does every query trigger a new 60-second billing period?

No. The billing minimum applies when compute is activated, not when every query starts.

Multiple queries executed during one continuous warehouse activation do not each incur a separate 60-second minimum.

### Does increasing auto-suspend improve performance?

Potentially. It can preserve local cached data and reduce repeated provisioning delays. However, it does not directly increase CPU, memory or processing capacity.

### Can one warehouse use the local cache of another warehouse?

No. Conventional warehouse-local caches belong to their respective compute resources. Both warehouses can access the same persistent tables, but they do not share the same local data cache.

### Can Snowflake answer a query without resuming a suspended warehouse?

Yes. Certain metadata-only operations and queries eligible for persisted result reuse may not require warehouse compute.

### Is a running but idle warehouse billed?

Yes. An active conventional warehouse consumes compute credits even when no queries are executing.

### Does suspending a warehouse affect other warehouses?

Generally, no. Independent warehouses have independent compute lifecycles. Other warehouses can continue accessing the shared persistent data.

### Is AUTO_SUSPEND = 60 always the most cost-effective setting?

No. The optimal setting depends on query arrival patterns, execution times, minimum billing, cache reuse and performance requirements.

## 12. Final interview-ready answer

Snowflake's auto-suspend and auto-resume features automatically manage virtual warehouse compute based on workload demand.

Auto-suspend shuts down a warehouse after a configurable period of inactivity, while auto-resume provisions compute when a new statement requires it.

When a warehouse is suspended, CPU, memory and local data-cache resources are released. Persistent table data, metadata, warehouse configuration and eligible persisted query results remain available because storage is independent of compute.

Frequent suspension can negatively impact query performance due to provisioning latency and loss of the warehouse-local cache. This is particularly important for repetitive BI workloads and customer-facing analytics.

For periodic batch ETL workloads, I would generally start with an auto-suspend interval of 30–60 seconds. For data science workloads, I would start with five minutes, and for repetitive BI workloads, I would consider ten minutes or more.

Snowflake's conventional virtual warehouses have a 60-second minimum billing period for every activation, followed by per-second billing. Therefore, repeatedly suspending and resuming short-lived workloads can sometimes cost more than keeping the warehouse running between closely spaced queries.

In production, I would isolate workloads using separate warehouses, monitor lifecycle events, cache utilization, provisioning latency, idle compute consumption and P95 query response times, and tune auto-suspend settings accordingly.

**The fundamental principle is to balance three factors: compute cost, cache retention and query latency.**

### Official Snowflake documentation

- [Warehouse considerations](https://docs.snowflake.com/en/user-guide/warehouses-considerations)
- [Optimizing the warehouse cache](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-cache)
- [Understanding compute cost](https://docs.snowflake.com/en/user-guide/cost-understanding-compute)
- [CREATE WAREHOUSE reference](https://docs.snowflake.com/en/sql-reference/sql/create-warehouse)
- [Warehouse Events History](https://docs.snowflake.com/en/sql-reference/account-usage/warehouse_events_history)
- [Snowflake Interactive Analytics](https://docs.snowflake.com/en/user-guide/interactive)

The examples have not been executed against a live Snowflake account. Performance and billing scenarios are illustrative.
