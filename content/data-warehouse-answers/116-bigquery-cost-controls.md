# How would you prevent unexpected BigQuery costs?

BigQuery uses a serverless, distributed architecture that allows users to execute analytical queries over terabytes or petabytes of data without provisioning infrastructure manually. However, this flexibility also means that poorly optimized queries, uncontrolled user access, inefficient pipelines, and excessive compute capacity can generate unexpectedly large bills.

In a production environment, I would implement cost management across six layers:

- **Preventive controls:** Dry runs, maximum bytes billed, and custom query quotas.
- **Query optimization:** Partition pruning, clustering, column pruning, and efficient transformations.
- **Compute management:** Slot reservations, autoscaling limits, and workload isolation.
- **Cost observability:** Information Schema, Cloud Monitoring, and billing exports.
- **Cost attribution:** Labels, projects, departments, and workload-level chargeback.
- **Architectural optimization:** Incremental processing, materialized views, caching, and pre-aggregated tables.

The objective is not simply to minimize costs but to achieve the **lowest sustainable cost while meeting business requirements for performance, concurrency, data freshness, and availability.**

## 1. Understanding where BigQuery costs originate

Before implementing cost controls, it is important to understand the different sources of expenditure.

| Cost component         | Billing basis                         | Common reason for unexpected costs               |
| ---------------------- | ------------------------------------- | ------------------------------------------------ |
| On-demand queries      | Bytes billed                          | Repeated full-table scans                        |
| Capacity-based queries | Billable slot capacity over time      | Excessive autoscaling or overprovisioning        |
| Storage                | Stored data volume and billing model  | Unnecessary historical data and duplicate tables |
| Streaming ingestion    | Applicable ingestion charges          | High-volume continuous ingestion                 |
| Data transfer          | Applicable network transfer charges   | Cross-region data movement                       |
| BI Engine              | Reserved acceleration capacity        | Oversized reservations                           |
| Background processing  | Applicable compute or service charges | Frequent CDC application or maintenance jobs     |

Cost controls must be selected according to the pricing model. A bytes-based query limit, for example, does not directly control slot-based compute expenditure.

[data-warehouse-diagram:bq-cost-controls-layers]

## 2. What is a dry run in BigQuery?

A dry run validates a SQL query and estimates the amount of data it will process without actually executing the query.

It is useful for identifying potentially expensive queries before they consume production resources.

### 2.1 How does a dry run work internally?

[data-warehouse-diagram:bq-cost-controls-dry-run]

BigQuery analyzes the query using available metadata and determines the estimated input volume. It does not execute the distributed processing stages to generate the query result.

Dry runs are free and do not consume query execution slots.

### 2.2 Example: Identifying an expensive query

Assume we have an orders table with the following characteristics:

| Parameter                | Value      |
| ------------------------ | ---------- |
| Total table size         | 100 TiB    |
| Number of partitions     | 1,000      |
| Average partition size   | 102.4 GiB  |
| Partition column         | order_date |
| Illustrative query price | $6.25/TiB  |

Consider the following query:

```sql
SELECT *
FROM `enterprise.sales.orders`;
```

Estimated processing volume:

**100 TiB.**

Estimated cost:

**100 × 6.25 = 625 dollars.**

Now introduce a partition filter:

```sql
SELECT *
FROM `enterprise.sales.orders`
WHERE order_date = DATE '2026-12-01';
```

Assuming approximately uniform partition sizes, the query processes only 0.1 TiB.

Estimated cost:

**0.1 × 6.25 = 0.625 dollars.**

[data-warehouse-diagram:bq-cost-controls-partition-cost]

At the explicitly assumed $6.25 per TiB, a hundred-TiB scan is $625 versus $0.625 for one of a thousand equal partitions: 99.9% less input. These are standard-analysis arithmetic examples, not observed invoices or a current regional quote.

The dry run allows the engineer to identify this difference before executing either query.

### 2.3 Performing a dry run using the CLI

```bash
bq --location=US query \
  --use_legacy_sql=false \
  --dry_run \
  'SELECT *
   FROM `enterprise.sales.orders`
   WHERE order_date = DATE "2026-12-01"'
```

Illustrative output:

```text
Query successfully validated.

Assuming the tables are not modified,
running this query will process
109951162778 bytes of data.
```

### 2.4 Performing a dry run using Python

```python
from google.cloud import bigquery

client = bigquery.Client(project="analytics-prod")
sql = """
SELECT customer_id, SUM(order_amount) AS revenue
FROM `enterprise.sales.orders`
WHERE order_date = DATE '2026-12-01'
GROUP BY customer_id
"""
job_config = bigquery.QueryJobConfig(dry_run=True, use_query_cache=False)
job = client.query(sql, job_config=job_config, location="US")
bytes_processed = job.total_bytes_processed
if bytes_processed is None:
    raise ValueError("No usable byte estimate; use the workload-specific review path")
tib_processed = bytes_processed / (1024 ** 4)
price_per_tib = 6.25  # Illustrative standard analysis rate only.
print(f"Bytes processed: {bytes_processed}")
print(f"TiB processed: {tib_processed:.4f}")
print(f"Estimated standard analysis cost: {tib_processed * price_per_tib:.4f} USD")
```

The rate is illustrative. Use applicable regional pricing, SKU and contract terms for real estimates. The monetary data examples assume one pre-standardized reporting currency (such as INR); multi-currency sources require currency in schemas, groupings and joins. The cost figures are separately labeled USD estimates, not transaction currency. The repaired Python examples use placeholder projects/datasets with compatible US placement.

### 2.5 Limitations of dry runs

| Limitation              | Explanation                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------- |
| Clustered tables        | Estimates can exceed actual scans because block pruning is determined during execution. |
| Federated queries       | External source processing might not be accurately estimated.                           |
| Row-level security      | Byte estimates can be suppressed for security reasons.                                  |
| Multi-statement scripts | Dynamic SQL, control flow and intermediate table changes can make estimates incomplete. |
| Capacity pricing        | Estimated bytes do not directly predict slot consumption or compute charges.            |
| Query execution time    | A dry run does not reveal actual runtime, skew or shuffle spilling.                     |
| Changing data           | The table could grow between validation and execution.                                  |

For these reasons, I would combine dry runs with execution-time safeguards instead of treating them as exact billing predictions.

[data-warehouse-diagram:bq-cost-controls-estimate-limits]

## 3. What is maximum bytes billed?

`maximum_bytes_billed` is a query-level safeguard that prevents an on-demand query from executing when its estimated billable data volume exceeds a specified threshold.

Unlike a dry run, which provides information, maximum bytes billed actively enforces a limit.

### 3.1 How does it work?

[data-warehouse-diagram:bq-cost-controls-bytes-gate]

If the estimate exceeds the configured limit, BigQuery rejects the query before normal execution. For clustered tables, the conservative estimate can cause rejection even when the actual scan would have been smaller.

### 3.2 Setting maximum bytes billed using CLI

```bash
bq query \
  --use_legacy_sql=false \
  --maximum_bytes_billed=1099511627776 \
  'SELECT customer_id, SUM(order_amount)
   FROM `enterprise.sales.orders`
   GROUP BY customer_id'
```

Here:

```text
1,099,511,627,776 bytes = 1 TiB
```

At the assumed $6.25/TiB, one TiB corresponds to about $6.25 standard on-demand analysis. This is not an all-service monetary cap. EXTERNAL_QUERY federation does not support maximum bytes billed; use specialized source controls and admission policies for that route. [Query limits and estimates](https://docs.cloud.google.com/bigquery/docs/best-practices-costs), [federation limits](https://docs.cloud.google.com/bigquery/docs/federated-queries-intro#quotas_and_limits).

### 3.3 Setting maximum bytes billed using Python

```python
from google.cloud import bigquery

client = bigquery.Client(project="analytics-prod")
job_config = bigquery.QueryJobConfig(
    maximum_bytes_billed=100 * 1024 ** 3,
    use_query_cache=True,
)
query_job = client.query(
    """
    SELECT customer_id, SUM(order_amount)
    FROM `enterprise.sales.orders`
    WHERE order_date = DATE '2026-12-01'
    GROUP BY customer_id
    """,
    job_config=job_config,
    location="US",
)
results = query_job.result()
```

The maximum permitted volume is 100 GiB.

[data-warehouse-diagram:bq-cost-controls-query-limit]

The hundred-GiB example is 107,374,182,400 bytes, or 100/1,024 TiB. At the assumed $6.25/TiB, its standard analysis arithmetic is about $0.6104. Other SKUs, free allowances, discounts and non-query charges are outside this illustration.

### 3.5 Production workload policies

Different workloads should have different thresholds.

| Workload             | Example maximum bytes per query |
| -------------------- | ------------------------------- |
| Development          | 10 GiB                          |
| Ad hoc analytics     | 100 GiB                         |
| BI dashboards        | 20 GiB                          |
| Incremental ETL      | 500 GiB                         |
| Daily reconciliation | 2 TiB                           |
| Historical backfill  | Explicitly approved limit       |

These are example thresholds, not BigQuery defaults.

In production, I would determine appropriate thresholds from historical usage, legitimate query requirements and business SLAs.

### 3.6 Dry run vs. maximum bytes billed

| Feature                          | Dry run                        | Maximum bytes billed        |
| -------------------------------- | ------------------------------ | --------------------------- |
| Estimates processing volume      | Yes                            | Uses an estimate internally |
| Executes the query               | No                             | If within the limit         |
| Prevents expensive execution     | Only through application logic | Yes                         |
| Used for SQL validation          | Yes                            | Not its primary purpose     |
| Direct slot-cost control         | No                             | No                          |
| Suitable for CI/CD validation    | Yes                            | Yes                         |
| Suitable for runtime enforcement | Indirectly                     | Yes                         |

**Important production consideration:** Users who can submit queries directly might omit the maximum-bytes setting. A centrally managed query submission framework, restricted execution projects and project-level quotas provide additional enforcement.

[data-warehouse-diagram:bq-cost-controls-enforcement]

## 4. How do custom query quotas work?

Custom query quotas allow administrators to restrict aggregate query processing at the project and per-user level for on-demand workloads.

BigQuery exposes two important daily query quotas.

| Quota                     | Purpose                                               | Default   |
| ------------------------- | ----------------------------------------------------- | --------- |
| `QueryUsagePerDay`        | Combined daily query usage within a project           | 200 TiB   |
| `QueryUsagePerUserPerDay` | Daily query usage for each principal within a project | Unlimited |

These quotas reset at midnight Pacific Time. They apply to users and service accounts, but an administrator cannot configure a different native per-user quota for each individual principal.

Custom quotas are on-demand query-usage safeguards rather than all-service currency caps. Check actual project overrides; the per-user setting applies uniformly to principals rather than permitting a distinct native limit for each named person. Do not infer a precise invoice from TiB usage: special operations, normalized quota accounting, free allowances and non-query charges differ. [Custom query quota behavior](https://docs.cloud.google.com/bigquery/docs/custom-quotas).

### 4.1 Example: Project-level and user-level quotas

Assume an analytics project has the following configuration:

```text
Project quota: 20 TiB/day
Per-user quota: 5 TiB/day
```

Five analysts execute queries throughout the day.

[data-warehouse-diagram:bq-cost-controls-quota]

Five analysts use five, three, five, four and three TiB, totaling the twenty-TiB project allowance. The individual five-TiB setting does not override the shared project limit.

Even analysts who have remaining individual quota are normally prevented from submitting further billable queries.

This illustrates why individual limits alone are insufficient and why shared production workloads should not depend on an unrestricted analyst project.

### 4.2 How to configure custom quotas

In Google Cloud Console:

1. Navigate to **IAM & Admin → Quotas & System Limits**.
2. Filter the service to BigQuery API.
3. Locate Query usage per day and Query usage per day per user.
4. Select the required quota and edit it.
5. Enter the desired daily TiB allowance.
6. Submit the quota change request.
7. Monitor quota utilization and quota-exceeded errors.

Quota violations typically result in a `quotaExceeded` error.

### 4.3 Preventing quotas from disrupting production

Consider an organization that has the following workloads:

- Critical financial reporting.
- Scheduled ETL pipelines.
- Development and testing.
- Ad hoc data exploration.
- Historical backfills.

If all workloads execute within one Google Cloud project, an analyst could exhaust the shared project quota and cause a financial reporting pipeline to fail.

I would separate the query execution projects while allowing controlled access to shared datasets.

[data-warehouse-diagram:bq-cost-controls-projects]

The example execution projects allow one hundred TiB/day for production ETL, thirty for production BI, twenty for exploration and five for development. Controlled dataset access can be shared while query submission boundaries remain separate. These are proposed policies, not service defaults.

With this architecture, development or exploratory workloads cannot consume the production reporting project's query quota.

For capacity-based workloads, I would achieve similar isolation using reservation assignments and capacity limits rather than bytes-based quotas.

### 4.4 Custom quotas vs. maximum bytes billed vs. budgets

| Feature                        | Maximum bytes billed | Custom query quota         | Standard budget alert |
| ------------------------------ | -------------------- | -------------------------- | --------------------- |
| Scope                          | Individual query     | Project or user            | Billing scope         |
| Measurement                    | Billable bytes       | Daily query usage          | Monetary expenditure  |
| Preventive                     | Yes                  | Yes, approximately         | No                    |
| Rejects expensive queries      | Yes                  | Yes                        | No                    |
| Applies directly to slot costs | No                   | No                         | Monitors expenditure  |
| Primary purpose                | Query protection     | Aggregate usage protection | Financial monitoring  |

These controls complement each other rather than replace each other.

## 5. How would you identify users executing expensive queries?

BigQuery provides multiple mechanisms for monitoring expensive queries:

- `INFORMATION_SCHEMA.JOBS_BY_PROJECT`
- `INFORMATION_SCHEMA.JOBS_BY_ORGANIZATION`
- `INFORMATION_SCHEMA.JOBS_TIMELINE`
- Cloud Logging and BigQuery audit logs
- Cloud Monitoring
- Cloud Billing exports
- BigQuery administrative resource charts

I would primarily use `INFORMATION_SCHEMA` for operational monitoring and Cloud Billing exports for financial reconciliation.

### 5.1 Understanding important job-level metrics

| Column                                        | Description                                    |
| --------------------------------------------- | ---------------------------------------------- |
| `job_id`                                      | Unique job identifier                          |
| `user_email`                                  | User or service account executing the query    |
| `query`                                       | SQL statement                                  |
| `total_bytes_processed`                       | Total input data processed                     |
| `total_bytes_billed`                          | Billable data volume for on-demand analysis    |
| `total_slot_ms`                               | Compute resources consumed                     |
| `creation_time`                               | Job submission time                            |
| `start_time`                                  | Execution start time                           |
| `end_time`                                    | Job completion time                            |
| `cache_hit`                                   | Whether cached results were used               |
| `reservation_id`                              | Reservation associated with the job            |
| `labels`                                      | Business attribution metadata                  |
| `error_result`                                | Job failure information                        |
| `query_info.query_hashes.normalized_literals` | Identifier for grouping similar query patterns |

The project-level jobs view provides up to 180 days of job history. Access requires appropriate IAM permissions, and queries must execute in the same location as the regional Information Schema view.

### 5.2 Identify users with the highest on-demand query consumption

```sql
SELECT
    user_email,

    COUNT(*) AS total_queries,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_byte_jobs,
    COUNTIF(error_result IS NOT NULL) AS failed_jobs,
    COUNTIF(cache_hit IS TRUE) AS cache_hit_jobs,

    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4),
        2
    ) AS total_tib_billed,

    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4) * 6.25,
        2
    ) AS estimated_cost_usd,

    ROUND(
        AVG(total_bytes_billed) / POW(1024, 3),
        2
    ) AS avg_gib_per_query

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 7 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND statement_type IS DISTINCT FROM 'SCRIPT'
AND reservation_id IS NULL

GROUP BY user_email

ORDER BY total_tib_billed DESC;
```

Example output:

| User        | Queries | TiB billed | Estimated cost |
| ----------- | ------- | ---------- | -------------- |
| etl-service | 1,200   | 800        | $5,000         |
| analyst-a   | 450     | 240        | $1,500         |
| analyst-b   | 300     | 120        | $750           |
| bi-service  | 8,000   | 80         | $500           |
| analyst-c   | 150     | 40         | $250           |

[data-warehouse-diagram:bq-cost-controls-principals]

These hypothetical values rank known standard-analysis usage. The revised monitoring queries retain counts of unavailable byte/slot metrics, failed jobs and cache hits; a missing metric is not zero cost. A null reservation_id is a diagnostic on-demand candidate, not authoritative SKU classification. Reconcile actual billing and reservation/edition assignments before allocating charges.

However, high expenditure does not necessarily indicate inefficiency. The ETL service might be processing essential business data, whereas an analyst might be repeatedly scanning unnecessary historical partitions.

### 5.3 Identify the most expensive individual queries

```sql
SELECT
    job_id,
    user_email,
    creation_time,
    state,
    cache_hit,
    error_result,
    total_bytes_billed IS NULL AS billed_bytes_unknown,

    ROUND(
        total_bytes_billed / POW(1024, 4),
        2
    ) AS tib_billed,

    ROUND(
        total_bytes_billed / POW(1024, 4) * 6.25,
        2
    ) AS estimated_cost_usd,

    TIMESTAMP_DIFF(
        end_time,
        start_time,
        SECOND
    ) AS execution_seconds,

    query

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 7 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND statement_type IS DISTINCT FROM 'SCRIPT'
AND reservation_id IS NULL

ORDER BY total_bytes_billed DESC

LIMIT 20;
```

This allows me to examine expensive SQL statements individually.

For each query, I would investigate whether it contains unnecessary full-table scans, missing partition filters, inefficient joins, repeated aggregations, excessive intermediate data, unnecessary columns or unbounded historical processing.

### 5.4 Identify expensive query patterns rather than individual queries

Sometimes no individual query is particularly expensive, but a query executed thousands of times becomes a major source of expenditure.

For example:

| Query                     | Cost per execution | Daily executions | Daily cost |
| ------------------------- | ------------------ | ---------------- | ---------- |
| Historical reconciliation | $100               | 1                | $100       |
| Dashboard refresh         | $0.20              | 10,000           | $2,000     |
| Analyst exploration       | $10                | 20               | $200       |

The dashboard query is individually inexpensive but collectively much more expensive.

I would group queries using their normalized query hash.

```sql
SELECT
    query_info.query_hashes.normalized_literals
        AS query_hash,

    COUNT(*) AS execution_count,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_byte_jobs,
    COUNTIF(error_result IS NOT NULL) AS failed_jobs,
    COUNTIF(cache_hit IS TRUE) AS cache_hit_jobs,

    ANY_VALUE(query) AS sample_query,

    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4),
        2
    ) AS total_tib_billed,

    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4) * 6.25,
        2
    ) AS estimated_cost_usd

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 7 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND statement_type IS DISTINCT FROM 'SCRIPT'
AND reservation_id IS NULL
AND query_info.query_hashes.normalized_literals
    IS NOT NULL

GROUP BY query_hash

ORDER BY total_tib_billed DESC

LIMIT 20;
```

The normalized hash helps group structurally similar queries even when their literal values differ. It is particularly useful for discovering repetitive dashboard and application queries.

[data-warehouse-diagram:bq-cost-controls-patterns]

### 5.5 Identify expensive users under capacity-based pricing

Under capacity-based pricing, bytes scanned are not the primary measure of compute expenditure.

Instead, I would monitor:

**Consumed slot hours = total slot milliseconds / 3,600,000.**

```sql
SELECT
    user_email,
    reservation_id,

    COUNT(*) AS total_queries,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,
    COUNTIF(error_result IS NOT NULL) AS failed_jobs,

    ROUND(
        SUM(total_slot_ms) / 3600000.0,
        2
    ) AS consumed_slot_hours,

    ROUND(
        AVG(total_slot_ms) / 1000.0,
        2
    ) AS avg_slot_seconds_per_query

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 7 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND statement_type IS DISTINCT FROM 'SCRIPT'
AND reservation_id IS NOT NULL

GROUP BY
    user_email,
    reservation_id

ORDER BY consumed_slot_hours DESC;
```

Consider two queries:

| Metric                | Query A    | Query B     |
| --------------------- | ---------- | ----------- |
| Data processed        | 1 TiB      | 1 TiB       |
| Average slots         | 100        | 500         |
| Execution time        | 60 seconds | 300 seconds |
| Slot seconds consumed | 6,000      | 150,000     |
| Slot hours consumed   | 1.67       | 41.67       |

Query B consumes 25 times more computational resources despite processing the same input data volume.

Possible reasons include complex joins, data skew, expensive UDFs, large sorts, window functions and intermediate result expansion.

**Important:** Consumed slot hours are not necessarily identical to billed slot hours. Billing depends on baseline capacity, commitments, autoscaling and idle capacity.

[data-warehouse-diagram:bq-cost-controls-slot-work]

### 5.6 Production considerations for job monitoring

When creating an operational cost monitoring system, I would account for the following:

| Consideration           | Solution                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| Multi-statement scripts | Exclude parent `SCRIPT` jobs from aggregate consumption calculations to avoid double-counting. |
| Multiple regions        | Collect regional job metadata independently.                                                   |
| Multiple projects       | Use organization-level views or centralized collection.                                        |
| Shared service accounts | Add application-level labels or use dedicated workload identities.                             |
| Historical retention    | Persist job metadata into dedicated monitoring tables.                                         |
| Row-level security      | Account for unavailable byte statistics.                                                       |
| Pricing differences     | Reconcile estimates with actual billing data.                                                  |
| Sensitive SQL text      | Restrict access and redact sensitive literals where necessary.                                 |

The preceding SQL examples estimate standard analysis expenditure. They do not fully capture special SKUs, free-tier usage, billing adjustments, unavailable statistics or contractual discounts.

## 6. How would you implement cost attribution using labels?

Cost attribution is the process of identifying which department, application, team, pipeline or business process is responsible for cloud resource expenditure.

This is a critical part of enterprise **FinOps**, which combines financial accountability with engineering and operational practices.

### 6.1 Why are labels necessary?

Suppose an organization receives a monthly BigQuery bill of $50,000.

Without attribution, management only knows the total expenditure.

With attribution, management can identify exactly which business areas are responsible for consumption.

[data-warehouse-diagram:bq-cost-controls-departments]

The $50,000 hypothetical allocation is finance $18,000 (36%), sales $12,000 (24%), marketing $9,000 (18%), operations $7,000 (14%) and engineering $4,000 (8%). Labels identify proposed ownership; they do not establish effective access or billing proof.

This enables departments to understand and take responsibility for their resource consumption.

### 6.2 Define an enterprise labeling strategy

I would establish a standardized label taxonomy.

| Label key      | Example value      | Purpose                    |
| -------------- | ------------------ | -------------------------- |
| `department`   | `finance`          | Departmental attribution   |
| `cost_center`  | `cc_1001`          | Financial reporting        |
| `environment`  | `prod`             | Production vs. development |
| `application`  | `loan_analytics`   | Application ownership      |
| `workload`     | `etl`              | Workload categorization    |
| `pipeline`     | `daily_revenue`    | Pipeline-level attribution |
| `team`         | `data_engineering` | Engineering ownership      |
| `data_product` | `customer_360`     | Data product economics     |
| `criticality`  | `tier_1`           | Business importance        |
| `tenant`       | `tenant_001`       | Multi-tenant attribution   |

A production query might have the following labels:

```json
{
  "department": "finance",
  "cost_center": "cc_1001",
  "environment": "prod",
  "workload": "etl",
  "pipeline": "daily_revenue",
  "team": "data_engineering"
}
```

I would avoid storing personal information, customer names, credentials or other sensitive information in labels.

[data-warehouse-diagram:bq-cost-controls-labels]

### 6.3 Add labels to BigQuery query jobs using Python

```python
from google.cloud import bigquery

client = bigquery.Client(project="finance-prod-etl")
job_config = bigquery.QueryJobConfig(
    labels={
        "department": "finance", "cost_center": "cc_1001",
        "environment": "prod", "workload": "etl", "pipeline": "daily_revenue",
    },
    maximum_bytes_billed=500 * 1024 ** 3,
    query_parameters=[bigquery.ScalarQueryParameter("report_date", "DATE", "2026-12-01")],
)
sql = """
SELECT order_date, SUM(order_amount) AS revenue
FROM `enterprise.sales.orders`
WHERE order_date = @report_date
GROUP BY order_date
"""
job = client.query(sql, job_config=job_config, location="US")
job.result()
```

The repaired example submits labels with the job. The fixed report-date parameter makes a retry target the same business day; production orchestration must bind that date from the run rather than the wall clock. Labels are mutable input supplied by a caller at submission, so derive and validate ownership from an authenticated registry instead of trusting a self-declared department.

### 6.4 Add labels through the BigQuery CLI

```bash
bq query \
  --use_legacy_sql=false \
  --label department:finance \
  --label environment:prod \
  --label workload:etl \
  --label pipeline:daily_revenue \
  'SELECT COUNT(*)
   FROM `enterprise.sales.orders`'
```

For BigQuery sessions, labels can also be configured using a system variable.

```sql
SET @@query_label =
    "department:finance,workload:analytics";
```

Subsequent queries within the session can inherit the configured labels.

Job labels must be supplied when the job is submitted; they cannot be retroactively modified on an existing job.

### 6.5 Integrate labels into Airflow pipelines

Instead of requiring developers to manually label every query, I would enforce labeling through the reusable orchestration framework.

```python
from airflow.providers.google.cloud.operators.bigquery import BigQueryInsertJobOperator

# Use inside an approved daily UTC DAG; data_interval_start supplies the fixed run date.
daily_revenue = BigQueryInsertJobOperator(
    task_id="daily_revenue",
    project_id="finance-prod-etl",
    location="US",
    configuration={
        "query": {
            "query": """
                SELECT order_date, SUM(order_amount) AS revenue
                FROM `enterprise.sales.orders`
                WHERE order_date = @run_date
                GROUP BY order_date
            """,
            "useLegacySql": False,
            "maximumBytesBilled": str(500 * 1024 ** 3),
            "parameterMode": "NAMED",
            "queryParameters": [{
                "name": "run_date",
                "parameterType": {"type": "DATE"},
                "parameterValue": {"value": "{{ data_interval_start | ds }}"},
            }],
        },
        "labels": {
            "department": "finance", "environment": "prod",
            "pipeline": "daily_revenue", "workload": "etl",
        },
    },
)
```

In an enterprise framework, these values could be derived automatically from DAG metadata, pipeline configuration and the environment.

### 6.6 Calculate query usage by department using labels

```sql
WITH labeled_jobs AS (

    SELECT
        COALESCE(
            (
                SELECT NULLIF(TRIM(value), '')
                FROM UNNEST(labels)
                WHERE key = 'department'
            ),
            'unallocated'
        ) AS department,

        total_bytes_billed,
        total_slot_ms,
        reservation_id

    FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

    WHERE creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 30 DAY
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND statement_type IS DISTINCT FROM 'SCRIPT'
)

SELECT
    department,

    COUNT(*) AS query_count,
    COUNTIF(reservation_id IS NULL AND total_bytes_billed IS NULL) AS unknown_on_demand_byte_jobs,
    COUNTIF(reservation_id IS NOT NULL AND total_slot_ms IS NULL) AS unknown_capacity_slot_jobs,

    ROUND(
        SUM(
            IF(
                reservation_id IS NULL,
                total_bytes_billed,
                0
            )
        ) / POW(1024, 4),
        2
    ) AS on_demand_tib_billed,

    ROUND(
        SUM(
            IF(
                reservation_id IS NULL,
                total_bytes_billed,
                0
            )
        ) / POW(1024, 4) * 6.25,
        2
    ) AS estimated_on_demand_cost,

    ROUND(
        SUM(
            IF(
                reservation_id IS NOT NULL,
                total_slot_ms,
                0
            )
        ) / 3600000.0,
        2
    ) AS capacity_slot_hours

FROM labeled_jobs

GROUP BY department

ORDER BY estimated_on_demand_cost DESC;
```

The `unallocated` category is particularly important because it helps identify workloads that do not comply with the organization's labeling policy.

### 6.7 Export Cloud Billing data into BigQuery

`INFORMATION_SCHEMA` provides operational usage information. However, finance teams need actual monetary expenditure.

For this, I would enable Cloud Billing export.

The implementation steps are to create a dedicated FinOps dataset, navigate to Cloud Billing's billing export settings, enable standard or detailed usage cost export, optionally enable pricing export, and build reporting tables and dashboards on top of the exported data.

[data-warehouse-diagram:bq-cost-controls-finops]

Job metadata explains operational consumption. Cloud Billing supplies delayed financial charges/credits. Reconcile them in a controlled FinOps dataset for dashboards, alerts and allocation.

Example billing export query:

```sql
SELECT
    DATE(usage_start_time) AS usage_date,

    project.id AS project_id,

    service.description AS service_name,
    currency,
    cost_type,
    sku.id AS sku_id,
    sku.description AS sku_name,

    COALESCE(
        (
            SELECT NULLIF(TRIM(value), '')
            FROM UNNEST(labels)
            WHERE key = 'department'
            LIMIT 1
        ),
        'unallocated'
    ) AS department,

    ROUND(SUM(cost), 2) AS cost_before_credits,

    ROUND(
        SUM(
            cost + IFNULL(
                (
                    SELECT SUM(c.amount)
                    FROM UNNEST(credits) AS c
                ),
                0
            )
        ),
        2
    ) AS net_cost

FROM
    `finops.billing.gcp_billing_export_v1_XXXXXX`

WHERE service.description IN (
    'BigQuery',
    'BigQuery Reservation API'
)
AND usage_start_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 30 DAY
)

GROUP BY
    usage_date,
    project_id,
    service_name,
    currency, cost_type, sku_id, sku_name,
    department

ORDER BY net_cost DESC;
```

The revised billing query preserves currency, cost type and SKU, and subtracts no credits twice. It is a trailing usage-date report, not an invoice-month reconciliation: late adjustments, invoice periods, export coverage and service/SKU allowlists need separate review. A job label is not automatically copied to every storage/capacity SKU. [Billing export schema](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery-tables/detailed-usage).

### 6.8 How does cost attribution work with slot reservations?

This is an important interview distinction.

For on-demand pricing, job labels can be used to associate query charges with workloads.

For capacity-based pricing, the actual compute expenditure is associated primarily with reserved capacity rather than the cost of each individual query.

Traditionally, organizations allocate these shared costs using slot consumption.

Assume a reservation costs $20,000 per month.

| Department  | Consumed slot hours | Usage share | Allocated cost |
| ----------- | ------------------- | ----------- | -------------- |
| Finance     | 80,000              | 40%         | $8,000         |
| Sales       | 60,000              | 30%         | $6,000         |
| Marketing   | 40,000              | 20%         | $4,000         |
| Engineering | 20,000              | 10%         | $2,000         |
| **Total**   | **200,000**         | **100%**    | **$20,000**    |

The internal allocation formula is:

**Allocated department cost = department consumed slot hours / all consumed slot hours × reservation cost.**

However, this is an internal accounting policy, not necessarily the actual marginal cost generated by each department.

[data-warehouse-diagram:bq-cost-controls-allocation]

The documented opt-in billed compute cost attribution feature is Preview and can shift compute charges to query projects; unused/unallocated capacity can remain on the administration project. This is distinct from an internal consumed-slot allocation and from per-job label billing. [Reservation attribution behavior](https://docs.cloud.google.com/bigquery/docs/reservations-monitoring#attribute_compute_costs_to_individual_projects).

### 6.9 Showback vs. chargeback

| Model      | Description                                                                          |
| ---------- | ------------------------------------------------------------------------------------ |
| Showback   | Departments receive visibility into their resource consumption and associated costs. |
| Chargeback | Departments are financially responsible for their allocated costs.                   |

I would generally introduce showback first to improve awareness and establish accurate ownership. Once attribution is reliable, the organization can introduce formal chargeback.

## 7. How would you reduce costs without compromising reporting SLAs?

This is the most important architectural aspect of BigQuery cost optimization.

Reducing costs by simply limiting compute capacity can result in missed ETL deadlines, stale dashboards and poor user experience.

Instead, I would eliminate unnecessary work while protecting business-critical workloads.

### 7.1 Define reporting SLAs before optimizing costs

For example:

| Workload              | Latency SLA         | Freshness SLA  | Priority |
| --------------------- | ------------------- | -------------- | -------- |
| Executive dashboard   | P95 under 3 seconds | 15 minutes     | Critical |
| Financial reporting   | Under 30 seconds    | Daily by 7 AM  | Critical |
| Operational dashboard | P95 under 5 seconds | 5 minutes      | High     |
| Ad hoc analytics      | Under 2 minutes     | As required    | Medium   |
| Historical backfill   | Within 24 hours     | Not applicable | Low      |
| Development           | Best effort         | Not applicable | Low      |

Once these constraints are established, cost optimization becomes a measurable engineering activity.

[data-warehouse-diagram:bq-cost-controls-slas]

### 7.2 Use partitioning and require partition filters

Suppose an enterprise transaction table contains 100 TiB of historical data.

Instead of maintaining a single unpartitioned table, create a date-partitioned and clustered table.

```sql
CREATE TABLE `enterprise.sales.transactions`
(
    transaction_id STRING,
    transaction_date DATE,
    customer_id STRING,
    country STRING,
    amount NUMERIC
)

PARTITION BY transaction_date

CLUSTER BY country, customer_id

OPTIONS (
    require_partition_filter = TRUE
);
```

The required partition filter prevents queries that lack a qualifying partition-elimination predicate.

An optimized query would look like:

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount

FROM `enterprise.sales.transactions`

WHERE transaction_date BETWEEN
    DATE '2026-12-01'
    AND DATE '2026-12-07'

AND country = 'IN'

GROUP BY customer_id;
```

This combines partition pruning, cluster block pruning and column pruning.

The result is reduced input processing, lower compute requirements and potentially faster execution.

Note that requiring a partition filter does not guarantee that the filter is selective. A query covering the entire retention period can still be expensive.

[data-warehouse-diagram:bq-cost-controls-pruning]

### 7.3 Avoid unnecessary column scans

Consider a table containing 100 columns, but a dashboard requires only three.

I would avoid:

```sql
SELECT *
FROM `enterprise.sales.transactions`
WHERE transaction_date = CURRENT_DATE();
```

Instead:

```sql
SELECT
    customer_id,
    country,
    amount
FROM `enterprise.sales.transactions`
WHERE transaction_date = CURRENT_DATE();
```

BigQuery's columnar storage allows unnecessary columns to be skipped.

Adding a `LIMIT 100` to an unclustered full-table `SELECT *` generally does not reduce the amount of data billed.

### 7.4 Replace full-load processing with incremental transformations

Assume a transaction table contains 20 TiB of history and receives 200 GiB of new data every day.

A poorly designed ETL pipeline processes the entire 20 TiB every night.

An incremental pipeline processes only new and modified records.

| Processing strategy    | Daily volume | 30-day volume | Illustrative monthly cost |
| ---------------------- | ------------ | ------------- | ------------------------- |
| Full processing        | 20 TiB       | 600 TiB       | $3,750                    |
| Incremental processing | 200 GiB      | 5.86 TiB      | $36.62                    |

[data-warehouse-diagram:bq-cost-controls-incremental]

At the assumed $6.25/TiB for thirty days: twenty TiB/day gives six hundred TiB and $3,750; two hundred GiB/day gives 5.859375 TiB and about $36.62. The difference is about $3,713.38 (99.02% of this input-scan model). This excludes target scans, apply work and all other charges.

For production pipelines, I would use CDC, high-water marks, partition-based transformations, partition-aware `MERGE` operations, deduplication and controlled late-arrival lookback windows.

An incremental implementation must account for updates and deletes, not just new records. Otherwise, cost reductions could come at the expense of data correctness.

### 7.5 Use pre-aggregated tables for dashboard queries

Consider a dashboard that calculates daily sales across 5 billion transaction records.

If every dashboard refresh scans the original transactions, cost and latency will grow with user concurrency.

Instead, I would create an aggregation table.

```sql
CREATE TABLE `enterprise.reporting.daily_sales`

PARTITION BY sales_date

CLUSTER BY country

AS

SELECT
    transaction_date AS sales_date,
    country,
    COUNT(*) AS transaction_count,
    SUM(amount) AS total_revenue

FROM `enterprise.sales.transactions`
WHERE transaction_date >= DATE '2026-12-01'
  AND transaction_date < DATE '2026-12-08'

GROUP BY
    sales_date,
    country;
```

The CTAS now uses a fixed December 1–8 half-open seed range, satisfying the required base partition filter. It is a one-time example, not an automatically maintained reporting table. A production refresh needs a complete-source publication contract and replay-safe partition replacement or version-aware upserts, including late corrections. The following query reads whichever range has actually been published.

```sql
SELECT
    sales_date,
    country,
    total_revenue

FROM `enterprise.reporting.daily_sales`

WHERE sales_date >= DATE_SUB(
    CURRENT_DATE(),
    INTERVAL 30 DAY
);
```

[data-warehouse-diagram:bq-cost-controls-serving]

Instead of five hundred BI users repeating raw scans, one reviewed incremental aggregation can update compact reporting metrics every fifteen minutes in the proposed design. Users then query the serving result.

The trade-off is additional storage, transformation overhead and potential data staleness.

However, this is often beneficial because one incremental transformation replaces thousands of repeated computations.

### 7.6 Use materialized views

For supported aggregation patterns, BigQuery materialized views can simplify precomputation.

```sql
CREATE MATERIALIZED VIEW
    `enterprise.reporting.mv_daily_sales`
PARTITION BY transaction_date

AS

SELECT
    transaction_date,
    country,
    COUNT(*) AS transaction_count,
    SUM(amount) AS revenue

FROM `enterprise.sales.transactions`
WHERE transaction_date >= DATE '2026-12-01'

GROUP BY
    transaction_date,
    country;
```

The revised materialized view is partition-aligned with the base and explicitly covers dates from December 1 onward, a separate pattern from the fixed-week CTAS. Consumers must still supply qualifying partition filters when required; refresh eligibility and smart tuning are conditional. [Partitioned materialized views](https://docs.cloud.google.com/bigquery/docs/materialized-views-create), [required filters](https://docs.cloud.google.com/bigquery/docs/managing-partitioned-tables#require-filter).

Benefits include reduced input processing, reduced repetitive aggregation and improved reporting latency.

Production considerations include refresh costs, supported SQL patterns, changes to underlying tables, incremental refresh eligibility and freshness requirements.

I would compare the savings from serving queries against the ongoing maintenance and storage cost of the materialized view.

[data-warehouse-diagram:bq-cost-controls-materialization]

### 7.7 Leverage query result caching

BigQuery can reuse eligible cached query results without rerunning the original computation.

Suppose a 500 GiB query executes 1,000 times per day.

Without caching, the daily input volume is approximately 488 TiB.

If 90% of executions are eligible cache hits, only approximately 48.8 TiB needs to be billed.

However, cache reuse depends on factors such as query equivalence, changes to underlying data, cache eligibility and security restrictions.

I would not design a critical SLA around an assumed cache hit rate because cache reuse is not guaranteed.

For predictable dashboard performance, I would combine caching with serving tables, materialized views or BI Engine where appropriate.

[data-warehouse-diagram:bq-cost-controls-cache]

### 7.8 Optimize slot reservations and isolate workloads

For predictable enterprise workloads, I would separate ETL, BI and exploratory queries into dedicated reservations.

Example configuration:

| Reservation | Baseline slots | Maximum total slots\* | Purpose                   |
| ----------- | -------------- | --------------------- | ------------------------- |
| BI          | 300            | 600                   | Critical dashboards       |
| ETL         | 200            | 800                   | Scheduled transformations |
| Ad hoc      | 0              | 300                   | Analyst exploration       |
| Development | 0              | 100                   | Testing                   |
| Backfill    | 0              | 500                   | Historical processing     |

\*Illustrative configured capacity limits, subject to the applicable reservation scaling mode and idle-slot sharing configuration.

[data-warehouse-diagram:bq-cost-controls-capacity]

The source table proposes baseline/maximum totals of BI 300/600, ETL 200/800, ad hoc 0/300, development 0/100 and backfill 0/500. Treat these as reviewed configured capacity intentions under the actual scaling/sharing mode, not universal instantaneous ceilings or invoice guarantees.

This provides several advantages:

- BI workloads have dedicated baseline capacity.
- ETL can scale during peak processing windows.
- Development does not consume the BI reservation's dedicated capacity.
- Historical backfills have controlled resource limits.
- Unused baseline capacity may be shared when permitted.

I would carefully configure autoscaling because unconstrained scaling can increase expenditure substantially. Conversely, aggressive capacity limits can increase query queue times and cause SLA violations.

Capacity billing depends on allocated or billable capacity rather than simply the slots actively used by queries.

### 7.9 Schedule heavy workloads outside peak reporting hours

Consider the following workload schedule:

Illustrative daily workload schedule (local business time)

[data-warehouse-diagram:bq-cost-controls-schedule]

Scheduling noncritical workloads outside peak reporting periods reduces contention and may reduce the need for autoscaled slots.

I would also consider batch query priority for nonurgent workloads. Batch priority changes scheduling behavior; it does not inherently provide a lower standard on-demand price per byte.

### 7.10 Optimize storage costs

Compute is not the only source of expenditure.

| Optimization               | Benefit                                         | Production consideration                     |
| -------------------------- | ----------------------------------------------- | -------------------------------------------- |
| Partition expiration       | Removes unnecessary historical partitions       | Respect regulatory retention                 |
| Table expiration           | Automatically removes temporary tables          | Avoid deleting required outputs              |
| Long-term storage          | Lower storage rates for eligible unchanged data | Modifications can reset eligibility          |
| Storage billing model      | Optimize logical vs. physical storage costs     | Consider compression and recovery overhead   |
| External archival          | Store rarely accessed data separately           | Retrieval latency and processing costs       |
| Eliminate redundant copies | Reduce duplicated storage                       | Preserve recovery and isolation requirements |
| Table snapshots and clones | Avoid unnecessary full copies                   | Subsequent changes can increase storage      |

BigQuery automatically applies long-term storage pricing to eligible data that has not been modified for 90 consecutive days. For partitioned tables, eligibility is evaluated at the partition level.

### 7.11 Choose the appropriate pricing model

I would periodically compare on-demand and capacity-based expenditure using historical workloads.

The following illustration compares explicitly assumed rates and billable capacity.

[data-warehouse-diagram:bq-cost-controls-pricing]

The hypothetical thirty-day model uses two hundred billed TiB/day × $6.25 = $37,500/month, versus five hundred average **billable** slots × twenty-four hours/day × thirty days × an assumed $0.06/slot-hour = $21,600. The difference is 42.4%. These rates are illustrative and exclude storage, allowances, special SKUs, commitments, billing granularity and discounts; equal workload performance is unproven.

The decision should not be based solely on the estimated monthly charge. I would also evaluate latency, concurrency, capacity requirements, workload variability and predictable expenditure.

## 8. How would you implement cost monitoring and automated alerts?

Cost monitoring should operate at two levels: operational monitoring using job statistics, and financial monitoring using billing data.

### 8.1 Cloud Billing budgets

Suppose the organization has a monthly BigQuery budget of $30,000.

I would configure the following alert thresholds.

| Budget utilization | Amount  | Action                            |
| ------------------ | ------- | --------------------------------- |
| 50%                | $15,000 | Notify FinOps dashboard           |
| 75%                | $22,500 | Notify workload owners            |
| 90%                | $27,000 | Investigate abnormal consumption  |
| 100%               | $30,000 | Escalate to platform leadership   |
| Forecasted 100%    | $30,000 | Initiate preventive investigation |

**An important distinction:** Standard alerts-only Cloud Billing budgets do not automatically stop spending. They generate notifications rather than enforcing a hard expenditure limit.

[data-warehouse-diagram:bq-cost-controls-budgets]

### 8.2 Automated cost anomaly detection

I would establish historical baselines for individual workloads.

For example, an ETL pipeline normally processes between 180 GiB and 220 GiB daily.

[data-warehouse-diagram:bq-cost-controls-anomaly]

The supplied illustrative baseline is 180–220 GiB/day and the spike is 1,800 GiB. No daily chart values were supplied, so this diagram does not invent a measured time series.

A sudden increase to 1,800 GiB could indicate a missing partition filter, a failed watermark, an unintended historical reload, a schema change or duplicated execution.

Instead of waiting for the monthly invoice, the engineering team should detect this immediately through operational metrics.

### 8.3 Example: Detect abnormal pipeline consumption

For a whole-day detector, first maintain an authenticated active pipeline registry and a unique per-pipeline/day usage rollup. The collector must deduplicate scoped job identities, exclude SCRIPT parents, classify on-demand usage, retain unknown-byte counts and mark collection complete only after its metadata watermark/coverage is verified. An explicit known zero differs from an absent day. These illustrative control tables are populated by that collector, not by the detector:

```sql
CREATE TABLE `finops.monitoring.pipeline_registry` (
    pipeline_name STRING NOT NULL,
    active BOOL NOT NULL
);

CREATE TABLE `finops.monitoring.pipeline_daily_usage` (
    pipeline_name STRING NOT NULL,
    usage_date DATE NOT NULL,
    total_bytes_billed INT64,
    unknown_byte_jobs INT64 NOT NULL,
    collection_complete BOOL NOT NULL
);
```

```sql
DECLARE evaluation_date DATE DEFAULT DATE_SUB(CURRENT_DATE('UTC'), INTERVAL 1 DAY);
ASSERT NOT EXISTS (
    SELECT pipeline_name FROM `finops.monitoring.pipeline_registry`
    GROUP BY pipeline_name HAVING COUNT(*) > 1
) AS 'Duplicate pipeline registry key';
ASSERT NOT EXISTS (
    SELECT pipeline_name, usage_date FROM `finops.monitoring.pipeline_daily_usage`
    WHERE usage_date BETWEEN DATE_SUB(evaluation_date, INTERVAL 30 DAY) AND evaluation_date
    GROUP BY pipeline_name, usage_date HAVING COUNT(*) > 1
) AS 'Duplicate daily usage key';
WITH calendar AS (
    SELECT p.pipeline_name, usage_date
    FROM `finops.monitoring.pipeline_registry` p
    CROSS JOIN UNNEST(GENERATE_DATE_ARRAY(
        DATE_SUB(evaluation_date, INTERVAL 30 DAY), evaluation_date)) AS usage_date
    WHERE p.active IS TRUE
), daily_usage AS (
    SELECT c.pipeline_name, c.usage_date,
        CASE WHEN d.collection_complete IS TRUE AND d.unknown_byte_jobs = 0
                  AND d.total_bytes_billed >= 0
             THEN d.total_bytes_billed / POW(1024, 3) END AS daily_gib
    FROM calendar c
    LEFT JOIN `finops.monitoring.pipeline_daily_usage` d
      ON c.pipeline_name = d.pipeline_name AND c.usage_date = d.usage_date
), historical_baseline AS (
    SELECT pipeline_name, COUNT(daily_gib) AS known_days,
        AVG(daily_gib) AS avg_daily_gib,
        STDDEV_SAMP(daily_gib) AS stddev_daily_gib
    FROM daily_usage WHERE usage_date < evaluation_date
    GROUP BY pipeline_name
)
SELECT d.pipeline_name, d.daily_gib AS current_gib,
    h.known_days, h.avg_daily_gib,
    ROUND(SAFE_DIVIDE(d.daily_gib, h.avg_daily_gib), 2) AS usage_multiplier,
    CASE WHEN d.daily_gib IS NULL THEN 'UNKNOWN_CURRENT_USAGE'
         WHEN h.known_days != 30 THEN 'INSUFFICIENT_BASELINE'
         WHEN d.daily_gib > h.avg_daily_gib + 3 * COALESCE(h.stddev_daily_gib, 0)
          AND d.daily_gib > 2 * h.avg_daily_gib THEN 'ANOMALY'
         ELSE 'NORMAL' END AS status
FROM daily_usage d JOIN historical_baseline h USING (pipeline_name)
WHERE d.usage_date = evaluation_date;
```

The revised detector evaluates the preceding completed UTC day against thirty complete known days. It surfaces unknown current usage or insufficient baseline coverage instead of silently dropping those pipelines. No-row/missing telemetry is not zero consumption. Bind evaluation_date to the scheduler run for repeatable investigations. The SQL assumes unique registry and daily rollup keys; duplicate-key ASSERT checks reject ambiguous inputs.

In production, I would additionally account for weekday seasonality, partial-day usage, month-end financial processing, scheduled backfills and expected increases in business transaction volumes.

### 8.4 Automated remediation architecture

[data-warehouse-diagram:bq-cost-controls-remediation]

Possible remediation actions include cancelling runaway noncritical queries, reducing development reservation limits, suspending historical backfills, notifying pipeline owners and temporarily restricting exploratory workloads.

Query cancellation is not guaranteed to be immediate and may still incur charges.

I would avoid automatically disabling billing for a production project because this could cause widespread service interruption and missed reporting SLAs.

## 9. How would you implement a centralized query execution framework?

For a large organization, relying entirely on developers to remember cost-management best practices is insufficient.

I would implement a reusable query execution framework that enforces standardized policies.

[data-warehouse-diagram:bq-cost-controls-framework]

The approved application path authenticates identity, resolves workload policies, validates registered SQL/parameters and labels, dry-runs, checks usable estimates, applies execution limits, submits the job and captures progress.

### 9.1 Example implementation

```python
import datetime
import json
import re
from google.cloud import bigquery

GIB = 1024 ** 3
APPROVED_REPORT_SQL = """SELECT customer_id, SUM(order_amount) AS revenue
FROM `enterprise.sales.orders`
WHERE order_date = @report_date
GROUP BY customer_id"""
WORKLOAD_POLICIES = {
    "bi": {"max_bytes": 20 * GIB, "project": "finance-prod-bi"},
    "etl": {"max_bytes": 500 * GIB, "project": "finance-prod-etl"},
    "adhoc": {"max_bytes": 100 * GIB, "project": "finance-analytics"},
    "development": {"max_bytes": 10 * GIB, "project": "finance-dev"},
}

def execute_query(sql, workload, department, pipeline, project_id,
                  report_date, job_id, location="US"):
    # An authenticated server resolves/authorizes these ownership and workload inputs.
    if workload not in WORKLOAD_POLICIES:
        raise ValueError("Unknown registered workload")
    policy = WORKLOAD_POLICIES[workload]
    if project_id != policy["project"] or location != "US":
        raise ValueError("Unapproved execution project/location")
    if sql.strip() != APPROVED_REPORT_SQL.strip():
        raise ValueError("Use a reviewed registered SQL template")
    if not isinstance(report_date, datetime.date) or isinstance(report_date, datetime.datetime):
        raise ValueError("Expected the fixed business report date")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", job_id):
        raise ValueError("Invalid stable job ID")
    labels = {"department": department, "pipeline": pipeline, "workload": workload}
    if any(not isinstance(v, str) or not re.fullmatch(r"[a-z][a-z0-9_-]{0,62}", v)
           for v in labels.values()):
        raise ValueError("Invalid registered ownership labels")
    parameters = [bigquery.ScalarQueryParameter("report_date", "DATE", report_date)]
    client = bigquery.Client(project=project_id)
    dry_config = bigquery.QueryJobConfig(
        dry_run=True, use_query_cache=False, query_parameters=parameters,
    )
    dry_job = client.query(sql, job_config=dry_config, location=location)
    estimate = dry_job.total_bytes_processed
    if not isinstance(estimate, int) or isinstance(estimate, bool) or estimate <= 0:
        raise ValueError("Unavailable/zero estimate requires a separate reviewed path")
    if estimate > policy["max_bytes"]:
        raise ValueError("Estimated scan exceeds the workload limit")
    run_config = bigquery.QueryJobConfig(
        maximum_bytes_billed=policy["max_bytes"], use_query_cache=True,
        query_parameters=parameters, labels=labels,
        priority=bigquery.QueryPriority.INTERACTIVE,
    )
    # No automatic resubmission with a fresh ID on conflict or an ambiguous failure.
    job = client.query(sql, job_config=run_config, location=location, job_id=job_id)
    job.result()
    print(json.dumps({"project": project_id, "location": location, "job_id": job.job_id,
                      "bytes_billed": job.total_bytes_billed, "slot_ms": job.slot_millis}))
    return job
```

### 9.2 Production enhancements

The original wrapper was truncated; the replacement is complete Python for one **registered native-table SELECT** with a DATE parameter. It validates an approved workload/project mapping and conservative ASCII label syntax, rejects unusable estimates, and applies maximum bytes at execution too. It deliberately routes even a zero estimate to review; this does not mean every zero-estimate query costs money. The caller must authenticate/authorize the workload and derive ownership before invoking it. The sample registry assumes its projects remain on-demand and its table contract/estimation eligibility are reviewed; it is not a general SQL parser, capacity limiter or security boundary. Reusing job_id never silently submits a new paid job: production recovery must inspect the existing scoped job and verify its configuration rather than switching IDs on conflict.

In production, I would add the following:

| Enhancement                   | Purpose                                        |
| ----------------------------- | ---------------------------------------------- |
| SQL validation using a parser | Detect disallowed query patterns               |
| Centralized workload registry | Maintain approved resource policies            |
| Parameterized queries         | Prevent SQL injection                          |
| Identity-based authorization  | Prevent users selecting unauthorized workloads |
| Dedicated service accounts    | Improve security and attribution               |
| Policy versioning             | Audit changes to resource thresholds           |
| Exception approval workflow   | Allow legitimate expensive workloads           |
| Deterministic job IDs         | Prevent duplicate submissions during retries   |
| Structured logging            | Support centralized observability              |
| Query cancellation policies   | Control runaway workloads                      |
| Capacity-aware policies       | Handle slot-based workloads separately         |
| Concurrency controls          | Prevent excessive parallel execution           |

One important limitation is that a dry run returning zero bytes does not always imply a free query. Some external queries and security-protected tables have restricted or unavailable estimates, so these workloads require specialized handling.

The framework should also prevent users from bypassing enforcement by submitting jobs directly through unauthorized execution projects.

## 10. Real-world scenario: Reduce a $50,000 monthly BigQuery bill

Assume I inherit an enterprise BigQuery platform with the following workload distribution.

| Workload             | Current monthly cost |
| -------------------- | -------------------- |
| Daily ETL processing | $18,000              |
| BI dashboard queries | $15,000              |
| Ad hoc analytics     | $8,000               |
| Storage              | $6,000               |
| Development          | $3,000               |
| **Total**            | **$50,000**          |

The business requires daily ETL completion by 7 AM, dashboard freshness within 15 minutes, P95 dashboard latency under 3 seconds and uninterrupted financial reporting.

### Phase 1: Establish observability

Collect 30–90 days of job statistics and billing data. Identify high-cost users, SQL patterns, repeated scans, slot utilization, expensive transformations and unallocated expenditure.

### Phase 2: Introduce guardrails

Implement per-query limits, custom development and analyst quotas, mandatory labels, budget notifications and separate workload execution projects.

Critical pipelines should initially be monitored against proposed thresholds before enforcement is introduced, so legitimate workloads are not accidentally blocked.

### Phase 3: Optimize data processing

Convert full-load pipelines into incremental transformations, eliminate unnecessary historical scans, introduce reporting aggregates and optimize expensive joins.

### Phase 4: Optimize compute allocation

Analyze reservation utilization and autoscaling patterns. Protect BI capacity, schedule batch transformations appropriately and reduce unused capacity.

### Phase 5: Validate business SLAs

Compare the before-and-after metrics for each workload, including query latency, data freshness, processing completeness, failure rates and cost per business operation.

[data-warehouse-diagram:bq-cost-controls-results]

The proposed total goes from $50,000 to $24,500, saving $25,500/month (51%) or $306,000 annualized. No per-workload after-cost series was supplied, so none is inferred.

| Performance metric    | Before      | After       | SLA              |
| --------------------- | ----------- | ----------- | ---------------- |
| Daily ETL completion  | 6:45 AM     | 5:50 AM     | By 7 AM          |
| Dashboard P95 latency | 2.8 seconds | 1.9 seconds | Under 3 seconds  |
| Dashboard freshness   | 12 minutes  | 10 minutes  | Under 15 minutes |
| Monthly expenditure   | $50,000     | $24,500     | Reduced          |

These results are hypothetical examples of what a successful optimization initiative could achieve, not measured results from an actual implementation.

The key is that eliminating unnecessary computational work can improve both cost and performance simultaneously.

## 11. Important production cost-management metrics

I would maintain a centralized FinOps dashboard containing the following KPIs.

| Metric                         | Purpose                                                    |
| ------------------------------ | ---------------------------------------------------------- |
| Daily expenditure              | Identify sudden cost spikes                                |
| Monthly forecasted expenditure | Predict budget overruns                                    |
| Bytes billed per workload      | Monitor on-demand consumption                              |
| Consumed slot hours            | Identify computationally expensive workloads               |
| Billable slot hours            | Monitor actual capacity allocation                         |
| Baseline slot utilization      | Detect overprovisioning                                    |
| Autoscaling expenditure        | Identify expensive compute bursts                          |
| Query cache hit ratio          | Measure repetitive computation avoidance                   |
| Cost per pipeline execution    | Track ETL efficiency                                       |
| Cost per million transactions  | Normalize cost against business growth                     |
| Cost per dashboard refresh     | Measure BI efficiency                                      |
| Unallocated cost percentage    | Track labeling compliance                                  |
| Query queue time               | Detect insufficient capacity                               |
| Reporting SLA compliance       | Ensure cost optimization does not harm business operations |
| Storage growth rate            | Detect uncontrolled retention and duplication              |

One particularly useful metric is **unit economics**.

For example:

**Cost per million transactions = monthly processing cost / (monthly transactions / 1,000,000).**

| Metric                        | November    | December    |
| ----------------------------- | ----------- | ----------- |
| Monthly transactions          | 100 million | 200 million |
| BigQuery processing cost      | $10,000     | $15,000     |
| Cost per million transactions | $100        | $75         |

Although the total expenditure increased by 50%, business volume doubled and the cost per million transactions decreased by 25%.

This indicates improved efficiency rather than necessarily uncontrolled spending.

[data-warehouse-diagram:bq-cost-controls-unit-economics]

## 12. Summary of BigQuery cost-control techniques

| Technique                   | Preventive or corrective | Primary benefit                        |
| --------------------------- | ------------------------ | -------------------------------------- |
| Dry run                     | Preventive               | Estimate query processing volume       |
| Maximum bytes billed        | Preventive               | Reject unexpectedly expensive queries  |
| Custom query quotas         | Preventive               | Restrict aggregate on-demand usage     |
| Required partition filters  | Preventive               | Reduce unintended historical scans     |
| IAM and execution projects  | Preventive               | Enforce workload boundaries            |
| Reservation capacity limits | Preventive               | Control compute scaling                |
| Job labels                  | Observability            | Attribute workload consumption         |
| Information Schema          | Observability            | Identify expensive SQL and users       |
| Billing exports             | Observability            | Reconcile actual expenditure           |
| Budget alerts               | Observability            | Identify potential budget overruns     |
| Incremental processing      | Optimization             | Eliminate unnecessary reprocessing     |
| Materialized views          | Optimization             | Reuse precomputed results              |
| Query caching               | Optimization             | Avoid repeated computation             |
| Pre-aggregated tables       | Optimization             | Improve dashboard cost and latency     |
| Storage expiration          | Optimization             | Reduce unnecessary retention           |
| Workload isolation          | Architectural            | Protect business-critical SLAs         |
| Automated anomaly detection | Corrective               | Identify and mitigate unexpected usage |

All rates, sample outputs, quotas, schedules and savings figures are illustrative unless explicitly documented as service behavior. Local checks do not configure quotas, train a cost model, enforce IAM/reservations, reproduce billing or measure reporting SLAs in Google Cloud.

## 13. Interview-ready answer

**How would you prevent unexpected BigQuery costs?**

I would implement a multilayered cost governance strategy rather than relying on a single mechanism.

For on-demand workloads, I would use dry runs to estimate data processing, maximum bytes billed to reject expensive individual queries, and project-level and user-level custom quotas to control aggregate daily usage.

For capacity-based workloads, I would configure dedicated reservations, appropriate baseline capacity, controlled autoscaling limits and workload isolation so that noncritical workloads cannot interfere with production reporting.

I would monitor `INFORMATION_SCHEMA.JOBS` and reservation metrics to identify expensive users, repetitive query patterns, excessive data scans and computationally intensive workloads. I would also enable Cloud Billing exports and enforce standardized job labels to establish department-level, application-level and pipeline-level cost attribution.

From an architectural perspective, I would reduce unnecessary computation through partitioning, clustering, incremental transformations, materialized views, pre-aggregated reporting tables and result caching.

Finally, I would implement budget alerts, cost anomaly detection, centralized query execution policies and controlled remediation mechanisms.

**The fundamental principle is to reduce unnecessary resource consumption rather than simply reduce available resources. This enables us to optimize BigQuery expenditure without compromising data correctness, reporting freshness, query latency or production SLAs.**
