# How does Redshift handle high query concurrency?

Amazon Redshift handles high query concurrency through a combination of **intelligent workload management, dynamic resource allocation, horizontal compute scaling, short-query prioritization, query monitoring, and caching**.

In an enterprise data warehouse, multiple workloads frequently execute at the same time:

- ETL pipelines performing large-scale data transformations.
- Business intelligence dashboards refreshing reports.
- Data analysts executing exploratory SQL queries.
- Data scientists performing computationally expensive aggregations.
- Applications retrieving analytical data through APIs.
- Background maintenance operations.

Without effective concurrency management, these workloads compete for CPU, memory, disk I/O, and network bandwidth, resulting in increased query latency, disk spilling, and resource starvation.

Redshift addresses these challenges using several complementary mechanisms.

| Feature                        | Primary responsibility                                                    |
| ------------------------------ | ------------------------------------------------------------------------- |
| Automatic WLM                  | Dynamically manages query concurrency and resource allocation             |
| Manual WLM                     | Provides administrator-controlled queues and memory allocation            |
| Concurrency Scaling            | Adds temporary compute capacity                                           |
| Short Query Acceleration (SQA) | Prioritizes short-running queries                                         |
| Query Monitoring Rules (QMR)   | Controls expensive and problematic queries                                |
| Result caching                 | Avoids unnecessary query execution                                        |
| Materialized views             | Reduces repeated computation                                              |
| Data sharing                   | Enables stronger workload isolation through separate compute environments |

The following discussion primarily focuses on **Redshift provisioned clusters**. Redshift Serverless handles compute scaling differently.

## 1. What happens when multiple queries arrive simultaneously?

Consider a Redshift cluster receiving the following workloads at 9:00 AM.

| Workload          | Number of queries | Typical execution time |
| ----------------- | ----------------- | ---------------------- |
| BI dashboards     | 300               | 1–5 seconds            |
| ETL pipelines     | 15                | 5–20 minutes           |
| Ad hoc analytics  | 30                | 10–120 seconds         |
| Financial reports | 10                | 30–60 seconds          |
| **Total**         | **355**           |                        |

Running all 355 queries simultaneously on the same compute resources could significantly degrade performance.

Each query requires resources such as CPU, memory for joins and aggregations, storage bandwidth, and inter-node communication.

When too many resource-intensive queries execute concurrently:

- Memory available per query decreases.
- Hash joins and aggregations may spill to disk.
- CPU contention increases.
- Network redistribution becomes expensive.
- Individual query execution times increase.
- Overall query throughput may decrease.

**Higher execution concurrency does not necessarily mean higher throughput.**

Redshift uses WLM to determine which queries should execute immediately, which should wait, and which eligible queries can be dispatched to additional compute capacity.

Conceptual query admission and execution architecture. Actual routing depends on workload, resource availability, and query eligibility.

[data-warehouse-diagram:rs-concurrency-admission]

Automatic WLM dynamically estimates query resource requirements. It can execute more lightweight queries concurrently while reducing concurrency when memory-intensive queries are running.

## 2. What is Concurrency Scaling?

Concurrency Scaling is a Redshift feature that automatically provisions additional compute capacity when the primary cluster cannot efficiently accommodate incoming eligible queries.

Instead of forcing every query to wait for resources on the main cluster, Redshift can execute eligible queries on temporary scaling clusters.

This is a form of **horizontal compute scaling**.

### 2.1 How does Concurrency Scaling work internally?

Consider a provisioned Redshift cluster with four compute nodes.

Under normal conditions, it can comfortably process the incoming workload. However, during business hours, hundreds of dashboard queries arrive simultaneously.

[data-warehouse-diagram:rs-concurrency-scaling]

The execution flow is as follows:

1. A client submits a SQL query to the existing Redshift endpoint.
2. WLM classifies the query into an appropriate workload queue.
3. Redshift evaluates available execution resources.
4. If the main cluster can accommodate the query, it can execute there.
5. Under resource contention, Redshift evaluates whether the query is eligible for Concurrency Scaling.
6. If eligible and scaling capacity is available, Redshift can route it to a scaling cluster.
7. Query results are returned transparently to the original client.
8. When demand decreases, the additional capacity is released automatically.

Applications do not need to maintain separate connection strings or explicitly decide which scaling cluster should execute a query.

Importantly, queries running on scaling clusters can access current warehouse data; administrators do not have to maintain independent copies of their analytical tables.

### 2.2 What types of queries support Concurrency Scaling?

Concurrency Scaling is not limited to read-only operations. Modern Redshift also supports several write operations on supported RG and RA3 clusters.

| Operation                          | Supported for scaling?            |
| ---------------------------------- | --------------------------------- |
| SELECT                             | Yes, subject to eligibility       |
| INSERT                             | Yes                               |
| UPDATE                             | Yes                               |
| DELETE                             | Yes                               |
| COPY                               | Yes, subject to restrictions      |
| CREATE TABLE AS (CTAS)             | Yes                               |
| Materialized view refresh          | Supported for manual refresh      |
| VACUUM                             | Supported                         |
| MERGE                              | Not currently listed as supported |
| CREATE TABLE                       | Generally no                      |
| ANALYZE                            | No                                |
| Queries accessing temporary tables | No                                |

### 2.3 Limitations of Concurrency Scaling

[data-warehouse-diagram:rs-concurrency-eligibility]

Some important restrictions include:

- Queries accessing temporary tables.
- Tables using interleaved sort keys.
- Queries using Python or Lambda UDFs.
- Queries accessing system catalog tables.
- Write operations targeting tables with identity columns.
- Write operations targeting tables using `DISTSTYLE ALL`.
- Certain restrictive VPC, VPC endpoint, and IAM configurations.
- Unsupported statements within explicit write transactions.

Therefore, enabling Concurrency Scaling does not guarantee that every queued query will execute on a scaling cluster.

This is particularly important for ETL pipelines that extensively use temporary staging tables.

### 2.4 How do you enable Concurrency Scaling?

Concurrency Scaling is configured at the WLM queue level.

**Implementation steps:**

1. Open the Amazon Redshift AWS console.
2. Navigate to parameter groups.
3. Select or create a custom parameter group.
4. Open the Workload Management configuration.
5. Configure workload-specific queues.
6. Set the Concurrency Scaling mode to `auto` for the desired queues.
7. Configure `max_concurrency_scaling_clusters`.
8. Associate the parameter group with the provisioned cluster.
9. Verify the applied configuration and monitor query execution.

For example:

| Queue               | Priority | Concurrency Scaling |
| ------------------- | -------- | ------------------- |
| Executive reporting | Highest  | Auto                |
| BI dashboards       | High     | Auto                |
| Critical ETL        | High     | Off                 |
| Regular ETL         | Normal   | Off                 |
| Ad hoc analytics    | Low      | Off                 |
| Historical backfill | Lowest   | Off                 |

The default maximum number of additional scaling clusters is one. The standard service quota permits up to ten, subject to quota adjustments and cluster eligibility.

I would initially configure one additional cluster and increase the limit only after observing actual workload behavior.

### 2.5 Example: Concurrency Scaling during a traffic spike

Assume the following simplified execution capacity:

- Main cluster: 30 concurrent queries.
- Each scaling cluster: 30 concurrent queries.
- Maximum scaling clusters: 2.
- Incoming workload: 120 eligible queries.

[data-warehouse-diagram:rs-concurrency-capacity]

Chosen simultaneous-query model: without scaling, **30 / 120 = 25% execute and 90 wait**. With two additional equally sized eligible clusters, **90 / 120 = 75% execute and 30 wait**. This is three times the assumed execution capacity, not a fixed Redshift slot count or a measured speedup.

Concurrency Scaling reduces queue waiting time and increases aggregate query throughput.

However, it does not necessarily make an individual expensive query faster. A poorly optimized query may still perform poorly on an additional cluster.

### 2.6 Concurrency Scaling vs cluster resizing

| Parameter                          | Concurrency Scaling                        | Cluster resizing                     |
| ---------------------------------- | ------------------------------------------ | ------------------------------------ |
| Objective                          | Handle concurrent workload spikes          | Increase baseline capacity           |
| Capacity                           | Temporary                                  | Remains until resized again          |
| Activation                         | Automatic                                  | Administrator or scheduled operation |
| Billing                            | Additional active usage                    | Provisioned capacity pricing         |
| Individual large-query performance | Not necessarily improved                   | Potentially improved                 |
| Best use case                      | Bursty dashboard workloads                 | Sustained workload growth            |
| Data redistribution                | No permanent table redistribution required | May involve redistribution           |

**Production recommendation:** Use cluster resizing to address sustained resource demand and Concurrency Scaling to address temporary fluctuations.

## 3. What is Short Query Acceleration (SQA)?

Short Query Acceleration is a Redshift feature that identifies queries expected to finish quickly and schedules them preferentially so they do not get unnecessarily delayed behind long-running queries.

SQA primarily addresses a scheduling problem known as **head-of-line blocking**.

### 3.1 Why do we need SQA?

Suppose a cluster has the following queries.

| Query | Workload               | Execution time |
| ----- | ---------------------- | -------------- |
| Q1    | Historical aggregation | 600 seconds    |
| Q2    | ETL transformation     | 300 seconds    |
| Q3    | Large fact-table join  | 180 seconds    |
| Q4    | Dashboard KPI          | 2 seconds      |
| Q5    | Customer summary       | 1 second       |

If all available regular execution resources are occupied by Q1, Q2, and Q3, Q4 and Q5 may wait unnecessarily despite requiring very little computation.

SQA provides dedicated execution space for qualifying short queries.

[data-warehouse-diagram:rs-concurrency-sqa]

The source workload has long requests of **600, 300 and 180 seconds**, followed by short requests of **two and one seconds**. SQA can schedule qualifying waiting short work in dedicated space on existing compute; these timings do not define an exact schedule or imply more physical capacity.

### 3.2 How does SQA identify short queries?

Redshift uses machine learning to predict the execution duration of eligible queries.

The general process is:

1. A query arrives in a user-defined WLM queue.
2. Redshift evaluates its eligibility and predicted duration.
3. If the query is waiting and is predicted to finish within the SQA threshold, it may be scheduled through SQA.
4. The query executes using dedicated SQA resources.
5. If it exceeds the configured SQA maximum runtime, it is moved back into the appropriate regular WLM queue.

The SQA runtime threshold can be dynamically determined by Redshift or manually configured between 1 and 20 seconds.

SQA is enabled by default for new parameter groups. Eligible statements include read-only queries and CTAS statements.

### 3.3 Example of a query suitable for SQA

```sql
SELECT
    region,
    SUM(total_revenue) AS revenue
FROM sales_daily_summary
WHERE sale_date = CURRENT_DATE
GROUP BY region;
```

Assume this query processes a relatively small daily summary table and normally completes in approximately two seconds.

It is a good candidate for SQA.

Now consider:

```sql
SELECT
    c.customer_segment,
    p.product_category,
    SUM(s.sales_amount)
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
JOIN dim_product p
    ON s.product_id = p.product_id
GROUP BY 1, 2;
```

If this query scans several terabytes and performs expensive distributed joins, Redshift is unlikely to classify it as a short query.

Classification depends on predicted execution cost, not SQL text length.

### 3.4 How do you configure SQA?

In the Redshift console:

1. Navigate to the cluster's parameter group.
2. Open the WLM configuration.
3. Enable Short Query Acceleration.
4. Select a dynamically determined maximum runtime or configure a fixed threshold.
5. Monitor accelerated queries and queries returned to regular queues.

I would initially use the dynamic threshold rather than manually specifying an arbitrary value.

### 3.5 Advantages and limitations

SQA improves interactive response times without requiring additional scaling clusters. It is particularly useful for dashboards, lookup queries, small aggregations, and lightweight reporting.

However, SQA does not create additional physical compute capacity, guarantee immediate execution, or solve sustained cluster saturation. It also cannot make inherently expensive queries lightweight.

## 4. Concurrency Scaling vs Short Query Acceleration

[data-warehouse-diagram:rs-concurrency-mechanisms]

This distinction is particularly important in interviews.

| Parameter            | Concurrency Scaling               | SQA                                            |
| -------------------- | --------------------------------- | ---------------------------------------------- |
| Primary objective    | Increase query throughput         | Reduce short-query waiting time                |
| Problem addressed    | Insufficient execution capacity   | Scheduling delays                              |
| Additional compute   | Yes                               | No                                             |
| Execution location   | Temporary scaling clusters        | Dedicated space on the main cluster            |
| Query selection      | Eligible overflow queries         | Queries predicted to execute quickly           |
| Additional cost      | Possible                          | No separate SQA charge                         |
| Long-running queries | Can be eligible                   | Generally unsuitable                           |
| Configuration        | Per WLM queue                     | Cluster WLM configuration                      |
| Scaling mechanism    | Horizontal compute scaling        | Intelligent scheduling                         |
| Best use case        | Hundreds of simultaneous requests | Interactive queries blocked by heavy workloads |

### 4.1 Can both features work together?

Yes. They address different bottlenecks.

For example, consider a financial services warehouse serving 500 business users:

- SQA prioritizes lightweight account summaries.
- Automatic WLM manages resource allocation.
- Concurrency Scaling adds capacity for eligible overflow queries.
- QMR controls unusually expensive analytical queries.
- Materialized views reduce the computation required for dashboards.
- Result caching eliminates repeated execution where possible.

**SQA optimizes scheduling. Concurrency Scaling increases available capacity. Automatic WLM manages the allocation of that capacity.**

## 5. What are Query Monitoring Rules (QMR)?

Query Monitoring Rules are administrator-defined policies that monitor query resource consumption and automatically perform configured actions when specified thresholds are exceeded.

They act as **resource governance guardrails** for the warehouse.

Consider an analyst accidentally executing:

```sql
SELECT *
FROM fact_transactions t
CROSS JOIN dim_customer c;
```

Assume:

- `fact_transactions` contains 500 million records.
- `dim_customer` contains 10 million records.

The theoretical Cartesian product contains:

**500 million × ten million = 5 × 10^15 candidate combinations.**

That is five quadrillion candidate row combinations, not proof that all rows will be fully materialized or returned. The CROSS JOIN is an intentionally problematic independent example, not an operation run by this update.

Such a query could consume substantial CPU, memory, and temporary storage, degrading performance for other users.

QMR provides a mechanism to detect and control this behavior.

### 5.1 What metrics can QMR monitor?

For provisioned Redshift clusters, commonly used metrics include:

| Metric                       | Description                         |
| ---------------------------- | ----------------------------------- |
| `query_execution_time`       | Query execution duration in seconds |
| `query_cpu_time`             | CPU time consumed                   |
| `query_cpu_usage_percent`    | CPU utilization percentage          |
| `query_blocks_read`          | Number of 1 MB blocks read          |
| `query_temp_blocks_to_disk`  | Temporary disk usage in 1 MB blocks |
| `scan_row_count`             | Rows processed by a scan step       |
| `join_row_count`             | Rows processed by a join step       |
| `nested_loop_join_row_count` | Rows processed by nested-loop joins |
| `query_queue_time`           | Time waiting in a queue             |
| `cpu_skew`                   | Uneven CPU utilization              |
| `io_skew`                    | Uneven I/O utilization              |
| `return_row_count`           | Rows returned to the client         |

These metrics allow administrators to detect:

- Runaway queries.
- Missing or ineffective filters.
- Excessive disk spilling.
- Cartesian joins.
- Unbalanced processing across slices.
- Excessive data scanning.
- Unusually long query execution.

### 5.2 What actions can QMR perform?

| Action          | Automatic WLM | Manual WLM | Behavior                                                    |
| --------------- | ------------- | ---------- | ----------------------------------------------------------- |
| Log             | Yes           | Yes        | Records the rule violation                                  |
| Abort           | Yes           | Yes        | Cancels supported queries                                   |
| Change priority | Yes           | No         | Changes query scheduling priority                           |
| Hop             | No            | Yes        | Attempts to move eligible queries to another matching queue |

Redshift evaluates QMR metrics periodically, approximately every ten seconds. Consequently, QMR should not be treated as a precise sub-second timeout mechanism. Some operations, including COPY and certain maintenance commands, cannot be stopped by a QMR abort action.

### 5.3 How does QMR work internally?

[data-warehouse-diagram:rs-concurrency-qmr]

QMR continuously evaluates configured conditions and applies the corresponding supported action.

A rule consists of three main components:

- Rule name.
- One or more predicates.
- Action to execute when all predicates are satisfied.

Multiple rules can apply to a query. When several rules trigger during the same evaluation interval, Redshift selects the most severe applicable action.

### 5.4 Example: Abort long-running dashboard queries

Suppose the expected dashboard query execution time is less than five seconds.

Any query executing for more than 60 seconds might indicate an inefficient query or an unexpected workload.

A QMR rule fragment could be:

```json
{
  "rule_name": "abort_slow_bi_queries",
  "predicate": [
    {
      "metric_name": "query_execution_time",
      "operator": ">",
      "value": 60
    }
  ],
  "action": "abort"
}
```

Attach this fragment to the intended queue inside a reviewed full WLM configuration. A rule name alone does not classify BI requests. The ten-second evaluation and rewritten-child scope mean the rule is not an exact whole-request deadline. [QMR evaluation and scope](https://docs.aws.amazon.com/redshift/latest/dg/cm-c-wlm-query-monitoring-rules.html).

Note that `query_execution_time` excludes queue waiting time. Therefore, this rule is not equivalent to a 60-second end-to-end client timeout.

### 5.5 Example: Detect excessive disk spilling

```json
{
  "rule_name": "log_excessive_disk_spill",
  "predicate": [
    {
      "metric_name": "query_temp_blocks_to_disk",
      "operator": ">",
      "value": 100000
    }
  ],
  "action": "log"
}
```

The threshold is **100,000 one-MB blocks**, conventionally described here as about 100 decimal GB; do not confuse block count with bytes or GiB. Validate the documented metric unit before comparing it with other spill telemetry.

Administrators can investigate whether the query is performing large hash joins, sorts, aggregations, or processing skewed data.

### 5.6 Example: Abort an expensive ad hoc query

```json
{
  "rule_name": "abort_expensive_adhoc",
  "predicate": [
    {
      "metric_name": "query_execution_time",
      "operator": ">",
      "value": 300
    },
    {
      "metric_name": "query_blocks_read",
      "operator": ">",
      "value": 500000
    }
  ],
  "action": "abort"
}
```

This rule triggers when both conditions are satisfied:

- The query executes for more than five minutes.
- It reads more than 500,000 blocks, approximately 500 GB.

The predicates are combined with AND. Crossing only the execution or block-read threshold does not trigger this rule; even both conditions can identify legitimate work, so validate exception handling and rollout in logging mode first.

### 5.7 Example: Lower query priority in Automatic WLM

Instead of immediately aborting expensive ad hoc queries, you can reduce their priority.

```json
{
  "rule_name": "lower_expensive_query_priority",
  "predicate": [
    {
      "metric_name": "query_execution_time",
      "operator": ">",
      "value": 120
    }
  ],
  "action": "change_query_priority",
  "value": "low"
}
```

This allows an expensive query to continue while making resources more readily available to higher-priority workloads.

### 5.8 How do you monitor QMR violations?

Use `STL_WLM_RULE_ACTION` on provisioned Redshift.

```sql
SELECT
    query,
    service_class,
    rule,
    action,
    recordtime
FROM stl_wlm_rule_action
WHERE recordtime >= DATEADD(
    day, -1, GETDATE()
)
ORDER BY recordtime DESC;
```

To identify frequently triggered rules:

```sql
SELECT
    rule,
    action,
    COUNT(*) AS violation_count
FROM stl_wlm_rule_action
WHERE recordtime >= DATEADD(
    day, -7, GETDATE()
)
GROUP BY rule, action
ORDER BY violation_count DESC;
```

To inspect configured rules:

```sql
SELECT *
FROM stv_wlm_qmr_config;
```

These system objects expose rule configurations and recorded actions.

### 5.9 Production QMR strategy

Different workloads require different thresholds.

| Workload         | Example threshold             | Action         |
| ---------------- | ----------------------------- | -------------- |
| BI dashboards    | Runtime > 30 seconds          | Log            |
| BI dashboards    | Runtime > 120 seconds         | Abort          |
| Ad hoc analytics | Runtime > 120 seconds         | Lower priority |
| Ad hoc analytics | Runtime > 600 seconds         | Abort          |
| ETL              | Runtime > 1,800 seconds       | Log            |
| ETL              | Temporary disk usage > 100 GB | Log            |
| Backfill         | Runtime > 7,200 seconds       | Log            |

These are illustrative thresholds, not AWS defaults.

In production, I would first enable rules in logging mode, observe normal query distributions, identify legitimate exceptions, and then introduce abort or priority-changing rules.

Aggressive QMR policies can interrupt business-critical reports or transformations. ETL pipelines must also be transactionally safe and retryable if their statements are canceled.

## 6. How would you handle hundreds of concurrent dashboard users?

Consider an enterprise financial data warehouse with the following requirements.

| Requirement                | Value               |
| -------------------------- | ------------------- |
| Registered users           | 2,000               |
| Peak active users          | 500                 |
| Queries per dashboard      | 8                   |
| Dashboard refresh interval | 60 seconds          |
| Warehouse data volume      | 20 TB               |
| Target query latency       | P95 below 3 seconds |
| Data freshness SLA         | 15 minutes          |
| Concurrent ETL pipelines   | 20                  |

I would address this problem through multiple architectural layers rather than relying exclusively on additional Redshift compute.

### 6.1 Step 1: Estimate actual query demand

The number of concurrent users is not necessarily equal to the number of concurrent database queries.

[data-warehouse-diagram:rs-concurrency-demand]

At **500 users × eight queries = 4,000 requests/minute**, mean demand is **66.6667 QPS**. With two-second mean execution and no queueing, execution-only Little's Law gives **133.333 mean active executions** (ceiling **134** if expressing a whole-number lower-bound illustration).

With an assumed **70% effective execution-avoiding cache rate**, **2,800 requests/minute** avoid execution and **1,200/minute = 20 QPS** execute, giving **40 mean active executions**. Compute from unrounded inputs: the pasted 41 arose from rounding the arrival rate before applying a ceiling. These means are not a safe pool-size, physical concurrency guarantee or P95 capacity target. Include bursts, variable runtimes and all remaining ETL load in load tests.

### 6.2 Step 2: Separate workloads using Automatic WLM

I would configure workload-specific database identities and WLM queues.

| Queue          | Workload                      | Priority | Scaling       |
| -------------- | ----------------------------- | -------- | ------------- |
| `executive_bi` | Critical financial dashboards | Highest  | Auto          |
| `business_bi`  | Regular dashboards            | High     | Auto          |
| `critical_etl` | SLA-sensitive ingestion       | High     | Off initially |
| `batch_etl`    | Scheduled transformations     | Normal   | Off           |
| `adhoc`        | Exploratory analysis          | Low      | Off           |
| `backfill`     | Historical reprocessing       | Lowest   | Off           |

For example, dashboard connections can be associated with a query group:

```sql
SET query_group TO 'business_bi';
```

ETL connections can use another query group:

```sql
SET query_group TO 'critical_etl';
```

The WLM configuration must contain corresponding routing rules.

Database permissions should be managed independently through appropriate roles and grants. WLM classification is not a security boundary.

This allows Redshift to distinguish business-critical workloads from background processing.

### 6.3 Step 3: Enable SQA

Most optimized dashboard queries should execute quickly.

SQA helps prevent lightweight operations such as total revenue, active customer counts, and daily transaction summaries from waiting behind expensive batch transformations.

However, dashboard queries should first be optimized so that they genuinely qualify as short-running queries.

### 6.4 Step 4: Enable Concurrency Scaling selectively

I would enable Concurrency Scaling for the business and executive reporting queues.

During peak hours, eligible overflow queries can be redirected to additional compute clusters.

I would not initially enable scaling for unrestricted ad hoc analytics or historical backfills because these workloads can consume additional compute for prolonged periods and increase costs substantially.

### 6.5 Step 5: Create materialized views and aggregate tables

[data-warehouse-diagram:rs-concurrency-materialized]

A common dashboard design mistake is repeatedly querying raw transaction-level fact tables.

Suppose every dashboard executes:

```sql
SELECT
    DATE_TRUNC('day', transaction_ts) AS day,
    region_id,
    SUM(transaction_amount) AS revenue,
    COUNT(*) AS transaction_count
FROM fact_transactions
GROUP BY 1, 2;
```

If `fact_transactions` contains billions of records, repeatedly computing the same aggregates is inefficient.

Instead, create a materialized view.

```sql
CREATE MATERIALIZED VIEW mv_daily_revenue
DISTSTYLE KEY
DISTKEY(region_id)
SORTKEY(transaction_day)
AUTO REFRESH YES
AS
SELECT
    DATE_TRUNC(
        'day', transaction_ts
    ) AS transaction_day,
    region_id,
    SUM(transaction_amount) AS revenue,
    COUNT(*) AS transaction_count
FROM fact_transactions
GROUP BY 1, 2;
```

Dashboard queries become:

```sql
SELECT
    transaction_day,
    SUM(revenue) AS total_revenue
FROM mv_daily_revenue
WHERE transaction_day >= DATEADD(
    day, -30, CURRENT_DATE
)
GROUP BY transaction_day
ORDER BY transaction_day;
```

Consider the potential improvement:

| Metric                        | Raw fact table       | Daily aggregate |
| ----------------------------- | -------------------- | --------------- |
| Rows                          | 2 billion            | 365,000         |
| Illustrative total table size | 10 TB                | 50 MB           |
| Aggregation                   | Recomputed per query | Precomputed     |
| CPU consumption               | High                 | Low             |
| Dashboard suitability         | Poorer               | Better          |

Two billion rows versus 365,000 is an illustrative **5,479.45×** row-count ratio. The ten-TB versus 50-MB table sizes are separate chosen inputs, not a derived scan or runtime ratio. Validate region distribution skew, metric grain, currency/status rules and exact dashboard semantics. Actual scans depend on predicates, columns, layout and compression.

For a strict freshness SLA, I would not rely solely on automatic refresh timing. I would orchestrate and monitor explicit refreshes where appropriate:

```sql
REFRESH MATERIALIZED VIEW mv_daily_revenue;
```

### 6.6 Step 6: Leverage result caching

If hundreds of users request identical reports and the underlying data remains unchanged, there is no reason to repeatedly perform the same computation.

Redshift result caching is normally enabled. It can be enabled for a session with:

```sql
SET enable_result_cache_for_session TO ON;
```

Consider a 70% effective cache hit rate.

### Impact of caching on 4,000 requests per minute

[data-warehouse-diagram:rs-concurrency-cache]

At the assumed 70% effective hit rate, **2,800 are served from cache** and **1,200 execute**, changing execution demand from **66.6667 to 20 QPS**. Native result-cache eligibility/invalidation is workload-dependent; external application-cache hits and database result-cache hits are different populations. Do not count the same avoided execution twice.

A dashboard application can additionally use BI extracts, application-level caching, Redis, or a semantic-layer cache.

External caches must account for data freshness, tenant isolation, row-level security, user permissions, and cache invalidation.

Never serve one customer's cached financial data to another customer.

### 6.7 Step 7: Implement connection pooling and admission control

[data-warehouse-diagram:rs-concurrency-pooling]

Five hundred dashboard users do not necessarily require five hundred continuously active database connections.

Connection pooling helps reduce:

- Connection establishment overhead.
- Authentication overhead.
- Excessive idle sessions.
- Uncontrolled SQL submission.
- Client-side connection resource consumption.

Depending on the architecture, you can implement bounded JDBC connection pools, BI-platform connection management, or application-level database access services.

The pool size should be determined by benchmarking rather than equating it directly with the number of users.

When using pooled sessions, reset session-specific state such as query groups and security-related settings before reusing a connection.

### 6.8 Step 8: Prevent synchronized dashboard refreshes

Suppose all 500 users refresh their dashboards exactly at 9:00 AM.

With eight queries per dashboard:

**500 × eight = 4,000 simultaneous dashboard requests in this synchronized-burst example.**

The system receives a burst of 4,000 SQL requests.

Instead, introduce refresh staggering and randomized jitter.

[data-warehouse-diagram:rs-concurrency-stagger]

Illustrative evenly distributed alternative: **4,000 / twelve five-second bins = 333.333 requests/bin on average**, rather than all 4,000 at the first instant. Jitter changes burst shape; it does not reduce total requests or establish a guaranteed completion latency.

### 6.9 Step 9: Physically isolate workloads using Redshift Data Sharing

WLM provides logical workload isolation, but different queues still share underlying compute resources.

For stronger isolation, I would consider separate compute environments using Redshift Data Sharing.

Separate Redshift compute environments access shared data without requiring independent ETL copies for each analytical workload.

[data-warehouse-diagram:rs-concurrency-sharing]

The producer cluster handles ingestion and transformations. Consumer clusters or workgroups handle independent analytical workloads.

Advantages include stronger compute isolation, independent scaling, workload-specific cost attribution, and reduced interference between BI and ETL.

The trade-off is additional compute cost and greater infrastructure and governance complexity.

I would choose this architecture when a single cluster with WLM and Concurrency Scaling cannot consistently satisfy critical workload SLAs.

### 6.10 Step 10: Perform production-like load testing

I would simulate multiple concurrency levels using Locust, JMeter, or a custom Python load-testing framework.

| Test              | Simulated workload               |
| ----------------- | -------------------------------- |
| Baseline          | 50 dashboard users               |
| Normal load       | 200 dashboard users              |
| Expected peak     | 500 dashboard users              |
| Stress test       | 1,000 dashboard users            |
| Mixed workload    | 500 users plus 20 ETL jobs       |
| Burst test        | 4,000 near-simultaneous requests |
| Cold-cache test   | Cache unavailable                |
| Budget exhaustion | Concurrency Scaling disabled     |

During testing, monitor P50, P95 and P99 response times, execution throughput, queue waiting time, disk spills, lock contention, scaling usage, query failures, cache hit rate, and ETL data freshness.

The objective is to identify the maximum sustainable workload that meets both latency and cost requirements.

## 7. How would you monitor high query concurrency?

### 7.1 Identify queries running on additional scaling clusters

[data-warehouse-diagram:rs-concurrency-monitoring]

Use `SYS_QUERY_HISTORY`.

```sql
SELECT
    query_id,
    database_name,
    service_class_id,
    query_label,
    TRIM(compute_type) AS compute_type,
    TRIM(service_class_name) AS queue_name,
    TRIM(query_priority) AS priority,
    queue_time / 1000000.0 AS queue_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    result_cache_hit
FROM sys_query_history
WHERE start_time >= DATEADD(
    hour, -1, GETDATE()
)
AND UPPER(TRIM(query_type)) = 'SELECT'
ORDER BY start_time DESC;
```

The `compute_type` field identifies the execution environment.

| Value           | Meaning                                         |
| --------------- | ----------------------------------------------- |
| `primary`       | Main cluster                                    |
| `primary-scale` | Concurrency Scaling cluster                     |
| `secondary`     | Secondary compute environment, where applicable |

The time fields are recorded in microseconds, which is why the SQL divides them by one million.

### 7.2 Monitor queue-level performance

```sql
SELECT
    service_class_id,
    TRIM(service_class_name) AS queue_name,
    COUNT(*) AS total_queries,

    AVG(queue_time) / 1000000.0
        AS avg_queue_seconds,

    AVG(execution_time) / 1000000.0
        AS avg_execution_seconds,

    PERCENTILE_CONT(0.95)
        WITHIN GROUP (
            ORDER BY queue_time / 1000000.0
        ) AS p95_queue_seconds

FROM sys_query_history
WHERE start_time >= DATEADD(
    hour, -24, GETDATE()
)
AND status = 'success'
AND UPPER(TRIM(query_type)) = 'SELECT'
GROUP BY service_class_id, service_class_name
ORDER BY p95_queue_seconds DESC;
```

Example output:

| Queue        | Queries | Avg wait | Avg execution | P95 wait |
| ------------ | ------- | -------- | ------------- | -------- |
| Executive BI | 8,000   | 0.05s    | 1.2s          | 0.2s     |
| Business BI  | 85,000  | 0.4s     | 2.5s          | 1.8s     |
| Ad hoc       | 2,500   | 12s      | 45s           | 60s      |
| Backfill     | 300     | 90s      | 600s          | 180s     |

The displayed cohort has **95,800 successful SELECTs**; success-only percentiles exclude failed/canceled work and may include cache hits. A queue-wait P95 is not query or dashboard end-to-end P95. Report failures, caching and workload mix separately, and validate the actual three-second query / 15-minute freshness objectives.

### 7.3 Monitor SQA effectiveness

```sql
SELECT
    TRIM(short_query_accelerated) AS sqa_enabled,
    COUNT(*) AS query_count,

    AVG(queue_time) / 1000000.0
        AS avg_queue_seconds,

    AVG(execution_time) / 1000000.0
        AS avg_execution_seconds

FROM sys_query_history
WHERE start_time >= DATEADD(
    hour, -24, GETDATE()
)
AND status = 'success'
AND UPPER(TRIM(query_type)) = 'SELECT'
GROUP BY 1;
```

Accelerated and non-accelerated cohorts differ in complexity, so this grouping is not a causal speedup estimate. The field is character-valued with true/false/NULL; inspect completed versus evicted SQA work and provisioned service-class 14 evidence where appropriate. [SQA monitoring](https://docs.aws.amazon.com/redshift/latest/dg/wlm-short-query-acceleration.html).

### 7.4 Monitor result cache hit rate

```sql
SELECT
    COUNT(*) AS total_queries,

    SUM(
        CASE WHEN result_cache_hit
             THEN 1 ELSE 0 END
    ) AS cache_hits,

    ROUND(
        100.0 * SUM(
            CASE WHEN result_cache_hit
                 THEN 1 ELSE 0 END
        ) / NULLIF(COUNT(*), 0),
        2
    ) AS cache_hit_percentage

FROM sys_query_history
WHERE start_time >= DATEADD(
    day, -1, GETDATE()
)
AND UPPER(TRIM(query_type)) = 'SELECT'
AND status = 'success';
```

### 7.5 Monitor Concurrency Scaling usage

```sql
SELECT
    DATE_TRUNC('day', start_time) AS usage_day,
    SUM(queries) AS scaled_queries,
    SUM(usage_in_seconds) AS usage_seconds,

    ROUND(
        SUM(usage_in_seconds) / 3600.0,
        2
    ) AS scaling_cluster_hours

FROM svcs_concurrency_scaling_usage
WHERE start_time >= DATEADD(
    day, -7, GETDATE()
)
GROUP BY 1
ORDER BY 1;
```

SVCS_CONCURRENCY_SCALING_USAGE records per-scaling-cluster active intervals; three overlapping 20-minute intervals total one cluster-hour. The view has restricted visibility. Deduplicate collected intervals and distinguish operational usage from credits, activation minima and the final bill. [Usage view scope](https://docs.aws.amazon.com/redshift/latest/dg/r_SVCS_CONCURRENCY_SCALING_USAGE.html).

This query attributes each recorded interval to its starting date. For exact daily accounting, intervals crossing midnight need to be split.

### 7.6 CloudWatch monitoring

I would create a centralized operational dashboard containing:

| Metric                             | Purpose                           |
| ---------------------------------- | --------------------------------- |
| `CPUUtilization`                   | Identify compute saturation       |
| `DatabaseConnections`              | Monitor connection pressure       |
| `WLMQueueLength`                   | Detect query backlog              |
| `WLMQueueWaitTime`                 | Detect scheduling delays          |
| `WLMRunningQueries`                | Monitor active execution          |
| `ConcurrencyScalingActiveClusters` | Monitor additional compute        |
| `ConcurrencyScalingSeconds`        | Monitor accumulated scaling usage |
| Read and write latency             | Detect storage bottlenecks        |
| Query latency                      | Track user-facing SLA             |

Review metric dimensions, units and statistics before correlating signals. WLMQueueWaitTime totals milliseconds over its documented period; it is not a per-query P95. Query history times are microseconds, and elapsed/queue/execution/lock fields are not an exhaustive nonoverlapping wall-clock equation. Monitor user-facing time separately.

## 8. How would you control the additional costs of Concurrency Scaling?

Concurrency Scaling is convenient, but unrestricted usage can significantly increase warehouse compute costs.

### 8.1 Understand the pricing model

A running provisioned Redshift cluster accumulates approximately one hour of free Concurrency Scaling credits for every 24 hours of main-cluster operation.

For a continuously running cluster:

**Thirty continuous operating days can earn thirty cluster-hours, subject to accrual and credit-balance rules.**

Unused credits can accumulate subject to AWS credit terms.

After available credits are exhausted, scaling compute is charged at the applicable on-demand rate, calculated per second with a one-minute minimum per activation. Credits apply to eligible read and write scaling workloads.

### 8.2 Understand parallel cluster consumption

[data-warehouse-diagram:rs-concurrency-cluster-hours]

Suppose three scaling clusters are active for 20 minutes each.

| Scaling cluster   | Active duration        |
| ----------------- | ---------------------- |
| Scaling cluster 1 | 20 minutes             |
| Scaling cluster 2 | 20 minutes             |
| Scaling cluster 3 | 20 minutes             |
| **Total**         | **60 cluster-minutes** |

Even though only 20 minutes of wall-clock time elapsed, the total scaling consumption is one cluster-hour.

This distinction is important for cost estimation.

### 8.3 Example: Monthly Concurrency Scaling cost

Assume:

- Main cluster operates continuously.
- Monthly accrued free credits: 30 hours.
- Average scaling usage: 3 cluster-hours per day.
- Month length: 30 days.
- Illustrative scaling cluster rate: $12 per hour.

[data-warehouse-diagram:rs-concurrency-cost]

Chosen model: **three cluster-hours/day × 30 days = 90 cluster-hours**. Assuming 30 applicable credits are already available when needed, **60 paid hours × $12/hour = $720**. Nominal credit value is **$360**.

This excludes base-cluster charges, minimum activation charges, taxes and credit-accrual timing. A continuously running cluster earns credits over time; monthly netting is a simplified estimate, not a guarantee that early bursts are covered. The retained credit balance is capped under AWS terms, so earning 30 hours is different from accumulating an unlimited balance.

### 8.4 Limit the number of scaling clusters

Configure:

```text
max_concurrency_scaling_clusters = 1
```

This prevents Redshift from provisioning more than one additional scaling cluster at a time.

Increase it only when load tests and production metrics demonstrate that additional capacity is necessary.

For example:

| Environment                 | Example maximum scaling clusters |
| --------------------------- | -------------------------------- |
| Development                 | 0                                |
| Testing                     | 0–1                              |
| Standard production         | 1–2                              |
| High-concurrency production | 3–5, if justified                |

A maximum-cluster setting limits simultaneous capacity, not total monthly usage. Even one scaling cluster can accumulate significant charges if it runs throughout the day.

### 8.5 Configure Redshift usage limits

[data-warehouse-diagram:rs-concurrency-usage-limits]

Redshift supports daily, weekly, and monthly Concurrency Scaling usage limits.

When a threshold is reached, the available actions include:

| Action          | Behavior                                                              |
| --------------- | --------------------------------------------------------------------- |
| Log             | Records the usage-limit violation                                     |
| Alert           | Sends a notification through SNS                                      |
| Disable feature | Disables Concurrency Scaling until the applicable usage period resets |

The first two actions are informational. Only the disable action prevents continued feature usage under that limit.

For example:

| Period  | Usage threshold | Action          |
| ------- | --------------- | --------------- |
| Daily   | 60 minutes      | Log             |
| Daily   | 120 minutes     | Alert           |
| Monthly | 50 hours        | Alert           |
| Monthly | 60 hours        | Disable feature |

These limits should be aligned with available free credits, acceptable paid usage, and business-critical performance requirements.

### 8.6 Configure usage limits through the AWS CLI

Emit the usage-limit metric when daily scaling usage exceeds two hours; configure a corresponding CloudWatch alarm and approved SNS integration separately:

```bash
aws redshift create-usage-limit \
  --cluster-identifier prod-redshift \
  --feature-type concurrency-scaling \
  --limit-type time \
  --amount 120 \
  --period daily \
  --breach-action emit-metric
```

Create a monthly limit that disables scaling after 60 hours:

```bash
aws redshift create-usage-limit \
  --cluster-identifier prod-redshift \
  --feature-type concurrency-scaling \
  --limit-type time \
  --amount 3600 \
  --period monthly \
  --breach-action disable
```

The `amount` parameter represents minutes for time-based limits. Configure the corresponding monitoring and notification integrations for the alert action.

When scaling is disabled, the main cluster continues serving queries, but queue waiting times may increase.

A usage limit controls feature consumption; it is not an exact monetary billing cap.

### 8.7 Enable scaling only for business-critical workloads

Consider two workloads:

| Workload            | Scaling consumption | Business impact |
| ------------------- | ------------------- | --------------- |
| Customer-facing BI  | 30 minutes/day      | High            |
| Historical backfill | 5 hours/day         | Low             |

Enabling scaling for both workloads could unnecessarily increase costs.

I would enable scaling for business-critical interactive workloads and schedule backfills during off-peak hours.

### 8.8 Optimize before scaling

Concurrency Scaling can temporarily conceal inefficient query designs.

Before increasing additional compute, investigate:

- Missing predicates and full-table scans.
- Incorrect distribution keys.
- Expensive data redistribution.
- Stale statistics.
- Disk spilling.
- Repeated computations.
- Excessive dashboard refresh frequency.
- Unnecessary parallel ETL jobs.
- Poorly designed joins and aggregations.

For example, reducing average query execution time from ten seconds to two seconds represents an 80% reduction in execution duration.

This can materially reduce concurrency demand without adding hardware.

### 8.9 Compare sustained scaling costs against permanent capacity

Suppose Concurrency Scaling is active for eight hours every day.

[data-warehouse-diagram:rs-concurrency-sustained]

For **eight cluster-hours/day × 30 = 240 total hours**, subtracting 30 applicable free hours gives **210 paid hours**, or **$2,520** at the separately assumed $12/hour rate. Compare useful-work cost, failure/freshness/latency outcomes and sustained baseline alternatives. This is a different demand level from the $720 example.

At this point, I would evaluate:

- Increasing baseline cluster capacity.
- Scheduled resizing.
- A dedicated BI consumer cluster.
- Redshift Serverless for isolated, variable workloads.
- Further query optimization and materialization.

Concurrency Scaling is generally most attractive for bursty demand. Sustained scaling usage may indicate that the primary cluster is undersized or the workload is inefficient.

## 9. How would you troubleshoot a high-concurrency production incident?

Suppose users report:

> Dashboard queries normally finish in two seconds, but during business hours they take 90 seconds.

I would first distinguish queueing problems from execution problems.

### 9.1 Analyze query latency components

| Scenario | Queue time | Execution time          | Likely issue                          |
| -------- | ---------- | ----------------------- | ------------------------------------- |
| A        | 88s        | 2s                      | Insufficient admission capacity       |
| B        | 1s         | 89s                     | Expensive execution                   |
| C        | 0s         | 2s, with long lock wait | Transaction contention                |
| D        | 45s        | 45s                     | Both scheduling and execution         |
| E        | 0s         | 2s                      | Investigate client or network latency |

These are conceptual alternative symptoms, not mutually exclusive timing decompositions. A long relation-lock wait can dominate a request even when its reported service-class execution is small; inspect lock_wait_time, planning, elapsed time and client tracing. Do not blindly sum reported counters.

If execution itself is slow, Concurrency Scaling may not resolve the underlying problem.

### 9.2 Troubleshooting decision tree

[data-warehouse-diagram:rs-concurrency-incident]

### 9.3 Common production scenarios

| Problem                                   | Possible root cause                                     | Resolution                                     |
| ----------------------------------------- | ------------------------------------------------------- | ---------------------------------------------- |
| Scaling enabled but queries remain queued | Ineligible query or capacity limit reached              | Check query eligibility and scaling limits     |
| Scaling costs increase suddenly           | Expensive ad hoc or ETL workloads use scaling           | Restrict scaling-enabled queues                |
| SQA does not accelerate dashboards        | Queries are predicted to be expensive                   | Optimize SQL and create aggregate tables       |
| CPU is low but latency is high            | Locks, queue restrictions, or I/O bottlenecks           | Inspect query waits and transactions           |
| Frequent disk spilling                    | Insufficient query memory or large intermediate results | Optimize joins and reduce memory contention    |
| BI is fast but ETL misses SLA             | Incorrect workload priorities                           | Increase ETL priority or isolate compute       |
| Hundreds of queries fail                  | Aggressive QMR policies                                 | Review rules and retry behavior                |
| Scaling clusters continually active       | Sustained overload                                      | Resize baseline capacity or separate workloads |
| Morning latency spike                     | Synchronized dashboard refreshes                        | Stagger refreshes and introduce caching        |

## 10. How does Redshift Serverless handle concurrency differently?

[data-warehouse-diagram:rs-concurrency-serverless]

Redshift Serverless automatically manages and scales compute capacity using Redshift Processing Units (RPUs).

It does not require the same provisioned-cluster Concurrency Scaling configuration, and there is no separate Concurrency Scaling charge. Instead, scaled compute contributes to RPU-hour consumption.

| Parameter              | Provisioned Redshift                      | Redshift Serverless                                |
| ---------------------- | ----------------------------------------- | -------------------------------------------------- |
| Baseline compute       | Provisioned nodes                         | Base RPU capacity                                  |
| Additional capacity    | Concurrency Scaling clusters              | Automatic RPU scaling                              |
| Billing                | Node-hours and applicable scaling charges | RPU-hours                                          |
| Scaling cost controls  | Cluster count and usage limits            | Maximum capacity and RPU-hour limits               |
| SQA configuration      | Available                                 | Not exposed as the same configurable feature       |
| Query monitoring rules | Supported                                 | Supported with different configuration and metrics |
| Workload isolation     | Queues and separate clusters              | Queues and separate workgroups                     |

For Serverless workloads, I would configure base RPU capacity, maximum RPU capacity, maximum RPU-hour usage limits, query monitoring rules, and workload-specific workgroups where stronger isolation is needed.

## 11. Recommended enterprise production architecture

For a large-scale enterprise Redshift deployment, my initial design would be:

[data-warehouse-diagram:rs-concurrency-enterprise]

My production priorities would be to reduce unnecessary query submissions, reduce the computational cost of each query, isolate workloads, prioritize critical reports, scale compute for temporary demand, and enforce resource and cost guardrails.

The sample workload sizes, query thresholds, SQL examples, and cost rates used throughout this answer are illustrative design choices. They have not been benchmarked against a live cluster and should be calibrated using actual production workload statistics.

## 12. Interview-ready answer

Amazon Redshift handles high query concurrency using Automatic Workload Management, Short Query Acceleration, Concurrency Scaling, and Query Monitoring Rules.

Automatic WLM dynamically manages memory allocation and query admission based on workload complexity and priority.

Concurrency Scaling automatically adds temporary compute clusters when eligible queries cannot be accommodated by the main cluster. It increases aggregate throughput and reduces queue waiting time during traffic spikes.

Short Query Acceleration uses machine learning to identify short-running queries and schedules them preferentially on the main cluster. Unlike Concurrency Scaling, it does not provision additional compute resources.

Query Monitoring Rules allow administrators to monitor execution time, CPU consumption, disk spilling, scan volume, and other resource metrics. They can log, abort, lower priority, or redirect queries depending on the WLM mode.

To support hundreds of dashboard users, I would implement workload-specific WLM queues, enable SQA and selective Concurrency Scaling, optimize queries, introduce materialized views, use result caching and connection pooling, stagger dashboard refreshes, and consider separate consumer compute environments through Redshift Data Sharing.

To control costs, I would limit the number of scaling clusters, configure usage limits and alerts, restrict scaling to business-critical queues, monitor free-credit consumption, and compare sustained scaling usage against permanent compute capacity.

**The fundamental objective is not to execute the maximum number of queries simultaneously. It is to maximize useful query throughput while maintaining predictable latency, data freshness, workload isolation, and acceptable infrastructure cost.**
