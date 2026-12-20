# How would you orchestrate an enterprise data warehouse using Airflow?

Apache Airflow is a workflow orchestration platform used to schedule, coordinate, execute, monitor, and manage dependencies between data pipelines.

In an enterprise data warehouse, hundreds or even thousands of pipelines may be responsible for ingesting data from transactional databases, processing CDC events, transforming raw data, maintaining dimensions and fact tables, performing data quality checks, and refreshing business dashboards.

The primary responsibility of Airflow is not to process the data itself but to ensure that:

- Pipelines execute in the correct order.
- Dependencies are satisfied before downstream processing begins.
- Failures are detected and recovered from.
- Data is delivered within business-defined freshness requirements.
- Historical data can be reprocessed safely.
- Compute resources are utilized efficiently.
- Every execution is observable and auditable.

Airflow acts as the **control plane**, while Spark, AWS Glue, EMR, Redshift, Snowflake, and BigQuery act as the data processing engines.

## 1. End-to-end enterprise data warehouse orchestration architecture

Consider an enterprise with multiple business domains, including finance, customers, sales, inventory, and payments.

Airflow coordinates the processing layers without becoming the data transport or transformation engine.

[data-warehouse-diagram:airflow-control-data-planes]

The code uses Airflow 3 conventions with separately installed providers. Short snippets assume an enclosing DAG and any shown upstream task definitions; framework functions and warehouse SQL are illustrative and must be adapted to the deployment.

A typical technology stack could be:

| Component               | Technology                                  |
| ----------------------- | ------------------------------------------- |
| Workflow orchestration  | Apache Airflow / AWS MWAA                   |
| Transactional ingestion | AWS DMS, Debezium                           |
| Streaming ingestion     | Kafka                                       |
| Raw storage             | Amazon S3                                   |
| Distributed processing  | Spark, AWS EMR, AWS Glue                    |
| Data warehouse          | Redshift, Snowflake, BigQuery               |
| SQL transformations     | dbt, warehouse-native SQL                   |
| Data quality            | Great Expectations, Soda, custom SQL checks |
| Metadata and lineage    | OpenLineage, DataHub                        |
| Monitoring              | CloudWatch, Prometheus, Grafana             |
| Incident management     | Slack, PagerDuty, email                     |
| Secrets management      | AWS Secrets Manager, Vault                  |
| Orchestration metadata  | PostgreSQL                                  |

The most important architectural principle is that Airflow should submit, coordinate, and monitor processing jobs rather than load millions of records into its own workers or transfer large datasets through XCom.

## 2. How would you design dependencies across hundreds of pipelines?

Dependency management is one of the biggest challenges in enterprise orchestration.

Suppose an organization has 500 pipelines.

| Business domain | Pipelines |
| --------------- | --------- |
| Customers       | 60        |
| Finance         | 120       |
| Sales           | 80        |
| Inventory       | 70        |
| Payments        | 90        |
| Reporting       | 80        |
| **Total**       | **500**   |

Creating a single DAG with thousands of tasks would introduce several problems:

- Large failure blast radius.
- Difficult debugging and deployment.
- Increased DAG parsing overhead.
- Complicated historical reprocessing.
- Unnecessary dependencies between independent business processes.
- Difficult ownership management across engineering teams.

Instead, I would design a **modular, domain-oriented, data-aware orchestration architecture**.

[data-warehouse-diagram:airflow-domain-dependencies]

### 2.1 Divide pipelines by business domain and data lifecycle

Example DAG naming convention:

```text
ingest.crm.customers
ingest.erp.orders
ingest.bank.payments

transform.customer.dim_customer
transform.sales.fact_orders
transform.finance.fact_payments

mart.finance.daily_revenue
mart.sales.sales_performance

publish.finance.executive_dashboard
```

Each DAG should have its own owner, retry policy, schedule, resource limits, data contract and recovery strategy.

### 2.2 Manage dependencies within a DAG

Airflow supports dependencies using the `>>` and `<<` operators.

```python
extract >> validate >> transform >> load >> publish
```

Independent tasks can execute in parallel.

```python
(
    extract
    >> [validate_schema, validate_record_count, validate_primary_keys]
    >> transform
    >> load
)
```

This reduces pipeline execution time because independent validations execute concurrently.

For large DAGs, use `TaskGroup` to logically organize related tasks.

```python
from airflow.sdk import TaskGroup
from airflow.providers.standard.operators.empty import EmptyOperator

with TaskGroup("data_quality") as dq:
    # Placeholders: replace these with actual validation operators.
    check_nulls = EmptyOperator(task_id="check_nulls")
    check_duplicates = EmptyOperator(task_id="check_duplicates")
    check_schema = EmptyOperator(task_id="check_schema")

extract >> dq >> transform >> load
```

TaskGroups improve visualization and organization, but they do not create separate DAG runs or provide independent execution isolation.

### 2.3 Manage dependencies across DAGs

There are four common approaches.

| Approach                  | Best use case                               | Limitation                                     |
| ------------------------- | ------------------------------------------- | ---------------------------------------------- |
| `ExternalTaskSensor`      | Waiting for a specific upstream DAG or task | Couples pipelines to DAG IDs and logical dates |
| `TriggerDagRunOperator`   | Explicitly initiating another workflow      | Creates producer-to-consumer coupling          |
| Asset-aware scheduling    | Data-driven dependencies                    | Requires data readiness and version management |
| Metadata-driven readiness | Complex partition-level dependencies        | Requires additional control infrastructure     |

#### Approach A: ExternalTaskSensor

Suppose `fact_orders` cannot execute until `dim_customer` has been successfully loaded.

```python
from airflow.providers.standard.sensors.external_task import ExternalTaskSensor

wait_for_customer = ExternalTaskSensor(
    task_id="wait_for_customer_dimension",
    external_dag_id="dim_customer",
    external_task_id="publish_customer",
    allowed_states=["success"],
    failed_states=["failed", "upstream_failed"],
    deferrable=True,
    timeout=3600,
)

wait_for_customer >> load_fact_orders
```

The downstream task waits for the corresponding upstream task instance.

**Production considerations:**

The upstream and downstream DAGs may have different scheduling intervals and logical dates. Therefore, you may need `execution_delta`, `execution_date_fn`, or a partition-based readiness mechanism.

For hundreds of pipelines, avoid creating large numbers of continuously polling sensors that occupy worker slots. [Deferrable operators](https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/deferring.html) release workers while waiting and delegate the waiting process to the triggerer.

#### Approach B: TriggerDagRunOperator

An upstream DAG can explicitly trigger a downstream DAG.

```python
from airflow.providers.standard.operators.trigger_dagrun import TriggerDagRunOperator

trigger_finance = TriggerDagRunOperator(
    task_id="trigger_finance_mart",
    trigger_dag_id="finance_daily_mart",
    conf={"business_date": "{{ ds }}"},
    wait_for_completion=False,
)

publish_orders >> trigger_finance
```

This is useful for workflows such as triggering a reconciliation pipeline after a financial settlement process.

However, if 20 consumers depend on the orders pipeline, the producer should not necessarily be responsible for knowing and triggering all 20 consumers.

It is also necessary to use deterministic run identifiers or another deduplication mechanism to avoid creating duplicate downstream runs when the triggering task is retried.

#### Approach C: Asset-aware scheduling — preferred for many enterprise dependencies

Airflow supports data-aware scheduling through Datasets in Airflow 2.4+ and Assets in Airflow 3.

Instead of saying:

> Execute the finance pipeline when the order DAG succeeds.

We say:

> Execute the finance pipeline when the required order, payment and customer data assets have been updated.

Illustrative Airflow 3 implementation:

```python
import pendulum
from airflow.sdk import DAG, Asset, task

orders = Asset("warehouse://sales/fact_orders")
payments = Asset("warehouse://finance/fact_payments")
customers = Asset("warehouse://customer/dim_customer")

with DAG(
    dag_id="finance_daily_mart",
    start_date=pendulum.datetime(2026, 1, 1, tz="UTC"),
    schedule=(orders & payments & customers),
    catchup=False,
    max_active_runs=1,
):
    @task
    def build_finance_mart():
        # Verify aligned business partitions before transforming.
        # Submit warehouse work, validate and publish results.
        pass

    build_finance_mart()
```

The producer publishes an asset update using `outlets`.

```python
@task(outlets=[orders])
def publish_orders():
    # Commit validated order data.
    # Return successfully only after publication.
    pass
```

The consumer does not need to know the producer's DAG ID or implementation details.

This creates loose coupling and makes pipelines easier to replace, migrate, or reorganize. Airflow also supports conditional asset expressions using AND and OR relationships; see [asset-aware scheduling](https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/asset-scheduling.html).

However, an asset update does not by itself prove that every required upstream dataset contains the same business date. You must still enforce partition alignment, completeness, and version consistency where required.

#### Approach D: Metadata-driven dependency management

For complex enterprises, I would also maintain a central dataset readiness registry.

For example:

```sql
CREATE TABLE dataset_readiness (
    dataset_name       VARCHAR(200),
    business_date      DATE,
    status             VARCHAR(30),
    batch_id           VARCHAR(100),
    dataset_version    VARCHAR(100),
    record_count       BIGINT,
    source_watermark   TIMESTAMP,
    published_at       TIMESTAMP
);
```

Example records:

| Dataset       | Business date | Status | Records   |
| ------------- | ------------- | ------ | --------- |
| dim_customer  | 2026-12-07    | READY  | 500,000   |
| fact_orders   | 2026-12-07    | READY  | 2,400,000 |
| fact_payments | 2026-12-07    | FAILED | —         |
| fact_refunds  | 2026-12-07    | READY  | 12,000    |

The finance mart remains blocked because the payment dataset is not ready for the required date.

[data-warehouse-diagram:airflow-asset-readiness]

Once all required partitions pass validation, the downstream pipeline can proceed.

This mechanism is especially useful for:

- Financial reconciliation and month-end closing.
- Dependencies across different Airflow deployments.
- Multiple business dates and historical backfills.
- External pipelines not managed by Airflow.
- Version-specific dependencies.
- Reprocessing and invalidating previously published data.

**My preferred design is a combination of asset-aware scheduling and a partition-level metadata registry.** Airflow determines when processing should begin, while the registry verifies exactly which data is ready to be consumed.

## 3. How would you manage hundreds of DAGs efficiently?

I would build a reusable, configuration-driven orchestration framework instead of manually maintaining hundreds of nearly identical Python files.

### 3.1 Configuration-driven DAG generation

A pipeline configuration might look like this:

```yaml
pipeline:
  name: customer_daily_ingestion
  owner: customer_data_team
  schedule: "0 1 * * *"
  source: postgresql
  source_table: customers
  target: redshift
  target_table: dim_customer
  load_strategy: incremental_merge
  watermark_column: updated_at
  primary_key:
    - customer_id
  retries: 3
  freshness_minutes: 60
  pool: redshift_ingestion_pool
  max_active_runs: 1
  quality_checks:
    - primary_key_not_null
    - no_duplicate_keys
    - schema_validation
```

A DAG factory reads validated configuration and generates a workflow using reusable components.

Common functionality includes ingestion, watermark management, schema validation, Spark job submission, warehouse loading, data quality, lineage, alerting and audit logging.

Benefits:

- Reduced duplicate code.
- Consistent engineering standards.
- Faster onboarding of new data sources.
- Centralized fixes and improvements.
- Standardized monitoring and recovery.

### 3.2 Dynamic task mapping

Suppose a pipeline needs to process 50 tables, but the actual list is only known at runtime.

Instead of defining 50 tasks manually, use dynamic task mapping.

```python
from airflow.sdk import task

@task
def discover_tables():
    return ["customers", "orders", "payments"]

@task
def ingest_table(table_name):
    print(f"Ingesting {table_name}")
    # Execute the ingestion job.

ingest_table.expand(table_name=discover_tables())
```

Airflow creates separate mapped task instances at runtime.

The important distinction is:

| Dynamic DAG generation                      | Dynamic task mapping                      |
| ------------------------------------------- | ----------------------------------------- |
| Generates workflow definitions              | Generates task instances                  |
| Happens during DAG parsing                  | Happens during execution                  |
| Suitable for configuration-driven pipelines | Suitable for runtime-discovered workloads |
| Usually creates stable DAG topology         | Task instance count may vary between runs |

Avoid generating millions of Airflow tasks for individual rows, files, or events. Airflow should orchestrate meaningful units of work, while Spark or the warehouse handles fine-grained parallel processing.

### 3.3 Avoid DAG parsing bottlenecks

At enterprise scale, even poorly written top-level Python code can affect scheduler performance.

I would avoid database queries, network calls, heavy imports, and external API requests during DAG parsing.

Instead, store configuration locally with the deployed DAG code, perform runtime discovery inside tasks, generate tasks in a deterministic order, and monitor DAG parsing duration.

A centralized CI/CD pipeline should validate DAG imports, configuration schemas, dependency cycles, naming conventions, resource policies, and task definitions before deployment.

## 4. How do you manage retries, backfills, and partial failures?

A production data pipeline must assume that failures are inevitable.

The objective is not to eliminate every failure but to ensure that failures do not result in data corruption, duplicate records, inconsistent reports, or unnecessary manual intervention.

### 4.1 Retry management

Airflow supports task-level retries.

```python
from datetime import timedelta

default_args = {
    "owner": "data_engineering",
    "retries": 3,
    "retry_delay": timedelta(minutes=5),
    "retry_exponential_backoff": True,
    "max_retry_delay": timedelta(minutes=30),
    "execution_timeout": timedelta(hours=1),
}
```

Here, Airflow allows three retries after the initial attempt.

Exponential backoff increases the delay between retries, subject to the configured maximum.

#### Illustrative exponential retry strategy

[data-warehouse-diagram:airflow-retry-classification]

However, not every failure should be retried.

#### Classify failures before retrying

| Failure                           | Retry?      | Recommended action                       |
| --------------------------------- | ----------- | ---------------------------------------- |
| Network timeout                   | Yes         | Exponential backoff                      |
| Database connection failure       | Yes         | Retry within defined limits              |
| API rate limit                    | Yes         | Respect rate limits and retry delay      |
| Warehouse temporarily unavailable | Yes         | Retry with backoff                       |
| Spot instance termination         | Yes         | Resubmit or reconnect to job             |
| Invalid SQL syntax                | No          | Fix transformation code                  |
| Missing mandatory column          | No          | Investigate schema contract violation    |
| Invalid credentials               | Usually no  | Investigate credentials                  |
| Duplicate primary keys            | Usually no  | Quarantine and investigate               |
| Data reconciliation failure       | Usually no  | Investigate business inconsistency       |
| Out-of-memory error               | Conditional | Retry with approved resource adjustments |

For non-retryable errors, Airflow provides `AirflowFailException`.

```python
from airflow.exceptions import AirflowFailException

def validate_schema(columns):
    required = {"customer_id", "updated_at"}
    if not required.issubset(columns):
        raise AirflowFailException("Mandatory source columns are missing")
```

This prevents wasting compute resources by repeatedly executing tasks that cannot succeed without intervention.

### 4.2 Ensure all retryable tasks are idempotent

Consider this pipeline:

[data-warehouse-diagram:airflow-replay-boundary]

Suppose the load successfully writes 1 million records to Redshift, but the Airflow worker crashes before recording task success.

Airflow retries the load task.

If the load uses a normal `INSERT`, another 1 million records may be inserted.

[data-warehouse-diagram:airflow-replay-safe-load]

Instead, I would use one of the following strategies:

| Strategy                        | Use case                            |
| ------------------------------- | ----------------------------------- |
| Idempotent MERGE                | Incremental inserts and updates     |
| Partition overwrite             | Complete daily or hourly partitions |
| Transactional delete and insert | Replacing a bounded dataset         |
| Deterministic batch identifiers | Batch deduplication and recovery    |
| Event identifiers               | CDC deduplication                   |
| Staging and atomic publication  | Large transformations               |

Example warehouse MERGE pattern, using Snowflake-style conditional matching and aliases. This is not directly portable to Redshift, whose target-alias and MERGE-clause rules differ:

```sql
MERGE INTO fact_orders AS target
USING staging_orders AS source
ON target.order_id = source.order_id

WHEN MATCHED
     AND source.source_version > target.source_version
THEN UPDATE SET
    order_amount = source.order_amount,
    source_version = source.source_version

WHEN NOT MATCHED
THEN INSERT (
    order_id,
    order_amount,
    source_version
)
VALUES (
    source.order_id,
    source.order_amount,
    source.source_version
);
```

The staging dataset must first be deduplicated to contain at most one applicable source record per target key. Validate target key uniqueness, reject ambiguous or null business keys, and use a reliable, comparable source-version policy. A MERGE operation by itself is not proof of replay safety.

The precise MERGE syntax varies across warehouse engines.

Airflow's official best practices similarly recommend designing tasks as transaction-like, repeatable units of work.

**Airflow retries do not guarantee exactly-once processing. Exactly-once business outcomes must be implemented by the underlying data pipeline.**

### 4.3 How do you handle partial failures?

Consider a DAG containing multiple warehouse dimensions.

[data-warehouse-diagram:airflow-partial-failure]

There is no reason to re-extract all data or reload the two successful dimensions if their outputs remain valid.

The recovery process should:

1. Identify the failed task.
2. Verify the previously committed intermediate results.
3. Retry or clear the failed task.
4. Resume blocked downstream tasks.
5. Perform final reconciliation.
6. Publish the final dataset only after all mandatory checks succeed.

Airflow maintains individual task instance states, enabling selective recovery instead of restarting every task.

#### Trigger rules

Trigger rules determine whether downstream tasks should execute based on upstream task states.

| Trigger rule                  | Behavior                                           |
| ----------------------------- | -------------------------------------------------- |
| `all_success`                 | All upstream tasks must succeed                    |
| `all_failed`                  | All upstream tasks must fail or be upstream-failed |
| `all_done`                    | All upstream tasks must finish                     |
| `one_success`                 | At least one upstream task succeeds                |
| `one_failed`                  | At least one upstream task fails                   |
| `none_failed`                 | No upstream task fails                             |
| `none_failed_min_one_success` | No failures and at least one success               |

Example:

```python
load_data >> validate_data >> publish_data
[load_data, validate_data, publish_data] >> cleanup
```

The cleanup task can use:

```python
trigger_rule="all_done"
```

This allows temporary resources to be cleaned up even after a failure.

**Important production issue:** A successful cleanup task using `all_done` can unintentionally cause a DAG run to be marked successful if it is the only leaf task.

Airflow evaluates [DAG run status using leaf task states](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dag-run.html). To prevent failure masking, use appropriate teardown semantics or a failure-watcher task with `one_failed` that depends directly on the relevant tasks and explicitly fails when triggered.

#### Atomic publication

Even if some intermediate tables have loaded successfully, business users should not see an incomplete financial report.

I would implement a publication boundary:

[data-warehouse-diagram:airflow-atomic-publication]

Publication can be implemented through warehouse transactions where supported, versioned datasets, atomic table replacement, or a published-version pointer.

The previous successfully published version remains available until the new version has been validated.

### 4.4 How do you manage historical backfills?

Suppose a business discovers that a revenue calculation has been incorrect for the last three years.

We must reprocess approximately 1,095 daily partitions without affecting the normal production workload.

#### Understand the difference between catchup and backfill

| Feature       | Catchup                                            | Backfill                                  |
| ------------- | -------------------------------------------------- | ----------------------------------------- |
| Purpose       | Automatically schedule missed historical intervals | Explicitly reprocess historical intervals |
| Initiated by  | Scheduler                                          | Engineer, API or CLI                      |
| Configuration | `catchup=True`                                     | Date range and reprocessing policy        |
| Typical use   | Newly deployed or resumed scheduled DAG            | Historical corrections                    |
| Control       | Schedule-driven                                    | Explicit operational control              |

#### Use deterministic data intervals

A daily pipeline should process its assigned historical interval rather than the current system date.

Incorrect:

```python
from datetime import datetime

# Intentionally incorrect for historical interval selection:
processing_date = datetime.now().date()
```

If this runs during a historical backfill, every execution could process today's data.

Correct approach:

```python
from airflow.sdk import get_current_context

# Run inside a task with an appropriate data-interval timetable.
context = get_current_context()
start = context["data_interval_start"]
end = context["data_interval_end"]
```

Use those boundaries to extract data:

```sql
SELECT *
FROM orders
WHERE event_timestamp >= :interval_start
  AND event_timestamp < :interval_end;
```

The half-open interval avoids duplicating records that fall exactly on the boundary between two intervals.

For interval-based batch processing, explicitly configure an appropriate data-interval timetable. In Airflow 3, a bare cron schedule defaults to trigger-based timetable semantics rather than the historical Airflow 2 data-interval defaults; see [timetable comparisons](https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/timetable.html).

For asset-triggered and manually triggered DAGs, I would pass or resolve the explicit business partition from event metadata or the control registry rather than assume a calendar interval exists.

#### Airflow 3 backfill example

The command below targets a separate time-scheduled `finance_daily_interval_mart` DAG. The earlier `finance_daily_mart` example is asset-scheduled; Airflow calendar backfill does not apply directly to an asset-only DAG. Use explicit business partitions and the readiness registry for those historical requests.

```bash
airflow backfill create \
  --dag-id finance_daily_interval_mart \
  --from-date 2023-01-01 \
  --to-date 2025-12-31 \
  --reprocess-behavior completed \
  --max-active-runs 3
```

Airflow 3 supports different backfill policies:

| Reprocessing behavior | Purpose                                                      |
| --------------------- | ------------------------------------------------------------ |
| `none`                | Create runs only for missing intervals                       |
| `failed`              | Reprocess missing and failed intervals                       |
| `completed`           | Reprocess missing and terminal completed or failed intervals |

Airflow 3 also supports dry runs and backfill-specific concurrency limits. The backfill concurrency limit is independent of the regular DAG's `max_active_runs`; see [Airflow backfill behavior](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/backfill.html).

#### Isolate production and backfill resources

[data-warehouse-diagram:airflow-backfill-isolation]

I would use dedicated Airflow pools, lower scheduling priority, separate warehouse compute resources, separate staging locations, partition-level locks and a maximum backfill concurrency limit.

Warehouse-specific isolation options include:

| Platform    | Isolation strategy                          |
| ----------- | ------------------------------------------- |
| Redshift    | WLM queues or separate compute environments |
| Snowflake   | Dedicated virtual warehouse for backfills   |
| BigQuery    | Reservations and workload assignments       |
| Spark / EMR | Separate clusters or job environments       |

Airflow pools control task admission, but they do not physically reserve warehouse compute. True resource isolation must also be implemented in the processing engine.

#### Prevent backfills from overwriting newer data

Suppose a customer record has the following versions:

| Execution            | Source version | Customer city |
| -------------------- | -------------- | ------------- |
| Historical backfill  | 100            | Patna         |
| Current CDC pipeline | 150            | Bengaluru     |

If the backfill finishes after the CDC pipeline, a naive update could overwrite Bengaluru with Patna.

The target should accept the historical record only when it is appropriate for the target's temporal model.

For a current-state table:

```sql
WHEN MATCHED
AND source.source_version > target.source_version
THEN UPDATE ...
```

For historical SCD Type 2 tables, the backfill should reconstruct or correct the relevant effective-date ranges rather than simply reject older business-effective records.

#### Make backfills restartable

Maintain a dedicated control table.

```sql
CREATE TABLE backfill_control (
    backfill_id       VARCHAR(100),
    pipeline_name     VARCHAR(100),
    partition_date    DATE,
    status            VARCHAR(30),
    attempt_count     INTEGER,
    records_processed BIGINT,
    started_at        TIMESTAMP,
    completed_at      TIMESTAMP,
    error_message     VARCHAR(2000)
);
```

Example:

| Partition  | Status  | Attempts |
| ---------- | ------- | -------- |
| 2023-01-01 | SUCCESS | 1        |
| 2023-01-02 | SUCCESS | 1        |
| 2023-01-03 | FAILED  | 3        |
| 2023-01-04 | SUCCESS | 1        |
| 2023-01-05 | PENDING | 0        |

The recovery process can selectively reprocess failed or pending partitions, provided that the partitions are independent and their upstream data versions are still valid.

## 5. How do you implement data freshness SLAs?

A data freshness SLA specifies when data must become available and how up-to-date that data must be.

For example:

| Dataset              | Frequency  | Maximum freshness lag | Priority |
| -------------------- | ---------- | --------------------- | -------- |
| Fraud transactions   | 5 minutes  | 10 minutes            | Critical |
| Payment transactions | 15 minutes | 30 minutes            | Critical |
| Customer dimension   | Hourly     | 2 hours               | High     |
| Sales dashboard      | Daily      | Available by 7 AM     | High     |
| Marketing analytics  | Daily      | 24 hours              | Medium   |
| Historical archive   | Weekly     | 7 days                | Low      |

These are illustrative business requirements.

### 5.1 Differentiate task runtime from data freshness

These are not the same thing.

Suppose a pipeline executes successfully at 10:05 AM but loads source data only up to 8:00 AM.

| Metric                          | Value       |
| ------------------------------- | ----------- |
| Pipeline execution duration     | 5 minutes   |
| Pipeline status                 | SUCCESS     |
| Latest covered source timestamp | 8:00 AM     |
| Current time                    | 10:05 AM    |
| Data freshness lag              | 125 minutes |

The pipeline is technically successful but the data is stale.

[data-warehouse-diagram:airflow-freshness-versus-success]

Therefore, I would monitor several metrics separately.

| Metric               | Meaning                                              |
| -------------------- | ---------------------------------------------------- |
| Source ingestion lag | Delay between source changes and ingestion           |
| Scheduling delay     | Delay before Airflow begins a scheduled run          |
| Queue time           | Time spent waiting for worker capacity               |
| Processing duration  | Actual processing time                               |
| Data freshness lag   | Current time minus trusted source coverage watermark |
| Availability delay   | Time between expected and actual publication         |
| End-to-end latency   | Delay from source event to consumer availability     |

### 5.2 Calculate freshness using a trusted watermark

A simple implementation could be:

```sql
SELECT MAX(source_updated_at)
FROM fact_orders;
```

However, this is not sufficient for all production use cases.

Suppose one recent record has arrived but thousands of older records are still missing. The maximum timestamp will make the dataset appear fresh even though it is incomplete.

I would maintain a verified coverage watermark that represents the source position up to which the pipeline has successfully processed all expected data.

```sql
CREATE TABLE data_freshness_registry (
    dataset_name          VARCHAR(200),
    source_watermark      TIMESTAMP,
    target_watermark      TIMESTAMP,
    last_published_at     TIMESTAMP,
    sla_minutes           INTEGER,
    status                VARCHAR(30)
);
```

The freshness calculation is:

**Freshness lag = Current time − Verified coverage watermark**, using a consistent time basis.

A verified coverage watermark can advance even when no business transactions occur, provided the source system confirms that processing is complete through that point.

This prevents false freshness alerts during periods of legitimate inactivity.

#### Illustrative freshness budget

| Metric | Example |
| --- | --- |
| Periodic scheduling interval | 15 minutes |
| Allowed freshness lag | 30 minutes |
| Actual measured end-to-end lag | 25 minutes |
| Current SLA status | Within SLA |
| Remaining measured headroom | 5 minutes |
| Worst-case budget after a 15-minute scheduling wait | Approximately 15 minutes |

The final budget must cover ingestion, queuing, processing and publication. This simplified example assumes continuously arriving data and no scheduling jitter.

### 5.3 Native Airflow SLA and deadline mechanisms

There is an important version-specific difference.

| Airflow version | Mechanism                        |
| --------------- | -------------------------------- |
| Airflow 2.x     | Task SLA and `sla_miss_callback` |
| Airflow 3.0     | Legacy SLA mechanism removed     |
| Airflow 3.1+    | Deadline Alerts introduced       |

The older SLA feature should not be used as the primary design for a new Airflow 3 deployment. [Deadline Alerts](https://airflow.apache.org/docs/apache-airflow/stable/howto/deadline-alerts.html) were introduced in Airflow 3.1 and are documented as experimental. The SDK imports in the example below target Airflow 3.2+; pin and verify the installed Airflow and provider versions.

An Airflow 3 deadline configuration conceptually looks like this:

```python
from datetime import timedelta
from airflow.sdk import AsyncCallback, DeadlineAlert, DeadlineReference
from airflow.providers.slack.notifications.slack_webhook import SlackWebhookNotifier

# Pass this value to the DAG constructor as deadline=deadline.
# Configure the Slack webhook connection for the installed provider.
deadline = DeadlineAlert(
    reference=DeadlineReference.DAGRUN_LOGICAL_DATE,
    interval=timedelta(hours=2),
    callback=AsyncCallback(
        SlackWebhookNotifier,
        kwargs={"text": "Finance DAG missed its deadline"},
    ),
)
```

The reference point must be selected carefully according to the timetable and business deadline. Deadline Alerts can notify while an execution remains unfinished rather than relying on the old SLA-checking behavior.

However, neither task deadlines nor DAG deadlines replace independent data freshness monitoring.

### 5.4 Implement a centralized freshness monitoring pipeline

I would build a monitoring DAG that executes every five minutes and checks the freshness of every critical dataset.

```python
@task
def check_data_freshness():
    datasets = read_freshness_registry()
    for dataset in datasets:
        lag = calculate_freshness_lag(dataset)
        if lag > dataset["sla_minutes"]:
            create_freshness_incident(dataset, lag)
```

For critical workloads, I would additionally run monitoring outside the primary Airflow deployment. Otherwise, an Airflow outage could prevent both the production pipeline and its monitoring DAG from executing.

### 5.5 Implement end-to-end SLA budgeting

Suppose an executive finance dashboard must be available by 7 AM.

#### Finance dashboard SLA timeline

[data-warehouse-diagram:airflow-sla-critical-path]

The critical path is:

**Critical-path budget = 45 + 45 + 30 + 20 + 10 = 150 minutes.**

Total available time:

**Available window = 180 minutes**, from 4 AM to 7 AM.

Remaining safety buffer:

**Safety buffer = 180 − 150 = 30 minutes.**

If ingestion takes 75 minutes instead of 45 minutes, the entire safety buffer is consumed.

I would trigger warnings before the final deadline is violated by monitoring critical-path progress and predicted completion time.

In real production planning, these budgets should be based on observed P95/P99 processing times and dependency behavior rather than average execution times alone.

## 6. How do you prevent overlapping pipeline executions?

Overlapping executions can cause serious correctness and performance problems.

Suppose a pipeline runs every 15 minutes but takes 25 minutes to complete.

[data-warehouse-diagram:airflow-overlap-capacity]

Potential consequences include duplicate loads, race conditions, conflicting MERGE operations, inconsistent watermarks, warehouse locking, and excessive compute usage.

### 6.1 Use max_active_runs

```python
with DAG(
    dag_id="customer_incremental",
    schedule="*/15 * * * *",
    max_active_runs=1,
    catchup=False,
):
    # Add the workflow tasks here.
    pass
```

This prevents multiple regular runs of the same DAG from executing concurrently.

#### Serialized DAG execution

For an interval-preserving schedule, if a pipeline continuously takes 25 minutes while new work arrives every 15 minutes, serialization creates an increasing backlog.

Concurrency control prevents conflicts; it does not solve insufficient processing capacity.

#### Capacity calculation

| Metric | Simplified value |
| --- | --- |
| Schedule interval | 15 minutes: 4 required runs/hour |
| Processing duration | 25 minutes: 2.4 sequential runs/hour |
| Demand / sequential capacity | 166.7% |
| Backlog growth when every interval is required | 1.6 runs/hour |
| Theoretical concurrent capacity required | At least 2 independent runs |

Concurrency is useful only when the data model and available compute support it. These constant-duration estimates omit retries, scheduling overhead and contention.

### 6.2 Use Airflow pools

Pools control concurrency across multiple DAGs that share a resource.

Suppose 50 DAGs load data into Redshift, but the warehouse can efficiently handle only 10 concurrent loads.

Create a pool named:

```text
redshift_load_pool
```

Configure the pool with 10 slots.

```python
from airflow.providers.common.sql.operators.sql import SQLExecuteQueryOperator

load_orders = SQLExecuteQueryOperator(
    task_id="load_orders",
    conn_id="redshift_default",
    sql="sql/load_orders.sql",
    pool="redshift_load_pool",
    pool_slots=2,
)
```

This task consumes two pool slots while holding its pool allocation.

[data-warehouse-diagram:airflow-weighted-pool]

For asynchronous external jobs, configure pool behavior carefully. A deferred Airflow task may release its pool slots while the external compute job is still running, depending on pool configuration.

Example pool design:

| Pool                       | Slots | Purpose                         |
| -------------------------- | ----- | ------------------------------- |
| `redshift_load_pool`       | 10    | Warehouse loading               |
| `snowflake_transform_pool` | 20    | SQL transformations             |
| `source_database_pool`     | 5     | Protect transactional databases |
| `emr_job_pool`             | 15    | Distributed processing          |
| `backfill_pool`            | 3     | Historical processing           |
| `api_ingestion_pool`       | 5     | Protect API capacity            |

### 6.3 Understand Airflow concurrency controls

| Configuration              | Scope                                                         |
| -------------------------- | ------------------------------------------------------------- |
| `max_active_runs`          | Concurrent regular runs of a DAG                              |
| `max_active_tasks`         | DAG task concurrency, with scope dependent on Airflow version |
| `parallelism`              | Scheduler-level task execution capacity                       |
| `max_active_tis_per_dag`   | Concurrent instances of a particular task across DAG runs     |
| Airflow pools              | Shared resources across tasks and DAGs                        |
| `pool_slots`               | Weighted resource consumption per task                        |
| `depends_on_past`          | Dependency on the previous instance of the same task          |
| Backfill `max_active_runs` | Concurrent backfill runs                                      |
| `priority_weight`          | Scheduling priority for eligible tasks                        |

These controls should be configured together rather than relying on one global concurrency limit.

### 6.4 Use distributed locking for shared target tables

Consider two independent DAGs:

```text
customer_cdc_pipeline
customer_historical_backfill
```

Both write to `dim_customer`.

Setting `max_active_runs=1` on both DAGs does not prevent them from running simultaneously.

[data-warehouse-diagram:airflow-cross-dag-locks]

For cross-DAG write coordination, I would use an external locking or ownership mechanism.

Possible implementations:

- PostgreSQL advisory locks when the critical section can be held in the same database session.
- DynamoDB conditional writes with leases and fencing tokens.
- Redis-based distributed locking with carefully designed failure handling.
- Warehouse-native transactional concurrency controls.
- A centralized partition ownership registry.

Example conceptual lock registry:

| Resource                 | Owner           | Status    |
| ------------------------ | --------------- | --------- |
| dim_customer             | CDC job 101     | LOCKED    |
| fact_orders/2026-12-07   | Backfill job 35 | LOCKED    |
| fact_payments/2026-12-07 | —               | AVAILABLE |

The correct locking granularity is important.

A table-level lock is simpler but restricts concurrency. Partition-level locks allow independent partitions to be processed simultaneously, assuming the warehouse's write semantics support this.

Production locking should include atomic acquisition, ownership checks, expiry or renewal policies, crash recovery and fencing where stale writers could otherwise continue committing data.

## 7. How do you implement alerting and automated recovery?

Enterprise orchestration requires more than sending an email whenever a DAG fails.

An effective solution should detect problems, classify incidents, attempt safe recovery, notify the correct team, and validate the recovered data.

### 7.1 Use Airflow callbacks

Airflow provides multiple callback mechanisms.

| Callback              | Purpose                               |
| --------------------- | ------------------------------------- |
| `on_failure_callback` | Notify about final failure            |
| `on_retry_callback`   | Record retry events                   |
| `on_success_callback` | Record successful execution           |
| `on_execute_callback` | Record task start                     |
| `on_skipped_callback` | Handle applicable runtime skip events |
| Deadline callback     | Notify about a missed deadline        |

Example:

```python
def failure_callback(context):
    ti = context["task_instance"]
    incident = {
        "dag_id": ti.dag_id,
        "task_id": ti.task_id,
        "run_id": ti.run_id,
        "attempt": ti.try_number,
        "error": str(context.get("exception")),
        "log_url": ti.log_url,
    }
    send_incident_notification(incident)
```

Attach it to tasks:

```python
default_args = {
    "retries": 3,
    "on_failure_callback": failure_callback,
    "on_retry_callback": retry_callback,
}
```

The notification function should be implemented using an approved Slack, PagerDuty, email, or incident-management integration.

[Callbacks have limitations](https://airflow.apache.org/docs/apache-airflow/stable/administration-and-deployment/logging-monitoring/callbacks.html). For example, manually changing a task's state through the Airflow UI or CLI does not necessarily invoke the corresponding execution callback. Therefore, callbacks should be supplemented with independent monitoring and incident reconciliation.

### 7.2 Create actionable alerts

A bad alert looks like this:

> finance_pipeline failed.

A good alert includes enough context to begin investigating immediately.

#### Finance warehouse incident

P1

| DAG            | finance_daily_mart                           |
| -------------- | -------------------------------------------- |
| Failed task    | load_fact_payments                           |
| Environment    | Production                                   |
| Business date  | 2026-12-07                                   |
| Failure reason | Warehouse connection timeout                 |
| Attempts       | 4 of 4                                       |
| Freshness lag  | 72 minutes                                   |
| Freshness SLA  | 30 minutes                                   |
| Impact         | Finance dashboard and reconciliation reports |
| Owner          | Finance Data Engineering                     |

**Recommended remediation**

Verify warehouse connectivity, inspect external job and commit status, and retry the failed batch using its existing batch identifier.

Illustrative incident payload

Production alerts should contain links to logs, lineage information, affected datasets, runbooks and the corresponding incident.

They should not contain credentials, personally identifiable information or sensitive financial records.

### 7.3 Implement severity-based alert routing

| Severity | Example                          | Response                    |
| -------- | -------------------------------- | --------------------------- |
| P0       | Enterprise warehouse unavailable | Immediate incident response |
| P1       | Critical finance SLA violated    | Page on-call engineer       |
| P2       | Non-critical pipeline failed     | Team notification           |
| P3       | Task retrying successfully       | Monitoring event            |
| P4       | Minor performance degradation    | Dashboard or ticket         |

If a pipeline retries once and succeeds, it generally does not require an engineer to be paged.

If a critical payment pipeline fails and downstream reconciliation becomes stale, the response should be immediate.

### 7.4 Prevent alert storms

Suppose one customer dimension fails and 100 downstream DAGs become blocked.

Sending 101 independent alerts would overwhelm the engineering team.

Instead, I would correlate failures using the dependency graph.

An incident deduplication key could be based on:

```text
root_cause_dataset
+ business_partition
+ failure_category
```

The monitoring system maintains one primary incident while continuously updating the list of affected consumers.

[data-warehouse-diagram:airflow-correlated-incidents]

## 8. How do you implement automated recovery?

I would build a recovery framework with predefined remediation policies rather than blindly restarting every failed workflow.

### 8.1 Recovery policies

| Failure category                  | Automated recovery                              |
| --------------------------------- | ----------------------------------------------- |
| Network error                     | Retry with backoff                              |
| Spot instance termination         | Reattach or resubmit processing job             |
| Temporary warehouse outage        | Retry after connectivity is restored            |
| API throttling                    | Delay and reduce request concurrency            |
| Missing upstream partition        | Wait until the required partition arrives       |
| Worker termination                | Reconcile external job status                   |
| Partial staging load              | Rebuild affected staging partition              |
| Expired temporary credentials     | Refresh credentials through approved mechanisms |
| Out-of-memory                     | Bounded retry with larger resources             |
| Schema contract violation         | Quarantine and escalate                         |
| Financial reconciliation mismatch | Block publication and investigate               |

### 8.2 Handle the external job submission problem

Consider Airflow submitting a Spark job to EMR.

[data-warehouse-diagram:airflow-external-job-recovery]

The original EMR job may still be running.

If Airflow blindly submits another job, both executions may write to the same destination.

The solution is to use a deterministic execution key.

```python
execution_key = (
    f"{pipeline_name}:"
    f"{business_partition}:"
    f"{processing_version}"
)
```

Store the relationship between the execution key and external job ID.

```sql
CREATE TABLE pipeline_execution_registry (
    execution_key    VARCHAR(200),
    external_job_id  VARCHAR(200),
    pipeline_name    VARCHAR(100),
    business_date    DATE,
    status           VARCHAR(30),
    attempt_count    INTEGER,
    started_at       TIMESTAMP,
    completed_at     TIMESTAMP
);
```

On retry:

| External job state | Airflow action                                   |
| ------------------ | ------------------------------------------------ |
| RUNNING            | Reattach and continue monitoring                 |
| SUCCESS            | Verify target commit and complete task           |
| FAILED             | Submit an authorized new attempt                 |
| NOT FOUND          | Reconcile submission before creating another job |
| UNKNOWN            | Investigate rather than blindly resubmit         |

Where the external processing API supports idempotency tokens, use them to close the failure window between job submission and recording the returned job ID.

The registry alone cannot guarantee exactly-once submission if the external job is accepted before its ID is persisted.

### 8.3 Automated recovery DAG

I would introduce a centralized recovery service or dedicated recovery DAG.

```python
@task
def discover_recoverable_failures():
    return get_failed_pipeline_executions()

@task
def classify_failure(execution):
    # Determine whether automated recovery is safe.
    return recovery_policy(execution)

@task
def recover_execution(execution):
    # Verify external job and target state.
    # Acquire recovery ownership and retry only if safe.
    pass

@task
def verify_recovery(execution):
    # Validate target data and watermark, then update the incident.
    pass
```

[data-warehouse-diagram:airflow-bounded-recovery]

The recovery service should use supported Airflow APIs to inspect or clear eligible task instances rather than directly modifying Airflow's internal metadata database.

### 8.4 Prevent infinite recovery loops

Automated recovery must have safeguards.

For example:

```yaml
recovery_policy:
  max_recovery_attempts: 2
  cooldown_minutes: 15
  max_incident_age_minutes: 120

  recoverable_errors:
    - connection_timeout
    - spot_instance_termination
    - temporary_service_unavailable

  non_recoverable_errors:
    - schema_contract_violation
    - invalid_sql
    - reconciliation_mismatch

  require_idempotent_pipeline: true
  require_partition_ownership: true
  require_human_approval_for_destructive_actions: true
```

Additional controls include circuit breakers, resource budgets, audit logs, duplicate recovery prevention and escalation after retry exhaustion.

If a warehouse is unavailable, automatically restarting 500 failed DAGs simultaneously can create a thundering-herd problem when the warehouse recovers.

Recovery should therefore be gradual, prioritized and capacity-aware.

## 9. Maintain centralized orchestration metadata

Airflow's internal metadata database tracks workflow execution. However, it does not automatically provide every piece of business-level processing metadata required by a warehouse.

I would maintain a separate orchestration control schema.

| Control table                 | Responsibility                       |
| ----------------------------- | ------------------------------------ |
| `pipeline_config`             | Pipeline configuration and ownership |
| `pipeline_dependency`         | Dataset and pipeline dependencies    |
| `pipeline_run_audit`          | Execution history                    |
| `pipeline_checkpoint`         | Source offsets and watermarks        |
| `dataset_readiness`           | Validated partition availability     |
| `data_quality_results`        | Quality check outcomes               |
| `data_freshness_registry`     | Freshness SLA monitoring             |
| `backfill_control`            | Historical processing state          |
| `pipeline_execution_registry` | External job tracking                |
| `resource_lock_registry`      | Shared write coordination            |
| `incident_registry`           | Failures and recovery attempts       |

For example:

```sql
CREATE TABLE pipeline_run_audit (
    pipeline_name        VARCHAR(200),
    run_id               VARCHAR(200),
    business_date        DATE,
    batch_id             VARCHAR(100),
    status               VARCHAR(30),
    records_extracted    BIGINT,
    records_inserted     BIGINT,
    records_updated      BIGINT,
    records_deleted      BIGINT,
    records_rejected     BIGINT,
    watermark_start      TIMESTAMP,
    watermark_end        TIMESTAMP,
    started_at           TIMESTAMP,
    completed_at         TIMESTAMP,
    processing_version   VARCHAR(100),
    error_message        VARCHAR(2000)
);
```

This metadata allows engineers to answer operational and business questions:

- How many records were processed?
- Which business date was affected?
- Which processing code version produced the data?
- Was the batch successfully committed?
- Which source positions were consumed?
- Which reports are impacted?
- Can the same batch be safely replayed?

Audit metadata should also have appropriate retention, access controls, uniqueness constraints and transactional update semantics.

## 10. How do you scale Airflow for an enterprise data warehouse?

Airflow itself must be operated as a production platform.

[data-warehouse-diagram:airflow-platform-components]

### 10.1 Choose an appropriate executor

| Executor           | Suitable use case                             |
| ------------------ | --------------------------------------------- |
| LocalExecutor      | Smaller single-machine deployments            |
| CeleryExecutor     | Distributed worker environments               |
| KubernetesExecutor | Isolated task execution using Kubernetes pods |

For hundreds of pipelines with external warehouse and Spark processing, I would evaluate managed Airflow or a distributed Airflow deployment with appropriately scaled workers and schedulers.

Celery provides reusable worker capacity, while Kubernetes execution offers stronger task-level isolation at the cost of pod startup overhead and additional infrastructure complexity.

### 10.2 Estimate orchestration capacity

Suppose we have:

- 500 DAGs.
- Average 15 tasks per DAG.
- Average 24 runs per DAG per day.

Total daily task instances:

**Daily task instances = 500 × 15 × 24 = 180,000.**

Average task arrival rate:

**Average arrival rate = 180,000 / 86,400 ≈ 2.0833 tasks/second.**

Assume an average active worker occupancy of 60 seconds.

Using Little's Law:

**Little’s Law: Average occupied slots = Average arrival rate × Average worker occupancy time.**

**Average occupied slots = (180,000 / 86,400) × 60 = 125.**

Approximately 125 concurrently occupied worker slots would be required on average under these assumptions.

[data-warehouse-diagram:airflow-capacity-model]

The peak requirement could be much larger because enterprise pipelines often start together during overnight processing windows.

I would stagger schedules where possible and prefer deferrable waiting for external processing jobs.

### 10.3 High availability and production considerations

The platform should include redundant schedulers, highly available metadata storage, scalable workers, remote log storage, sufficient triggerer capacity, disaster recovery, secrets management, role-based access control, and separate development, staging and production environments.

Airflow supports multiple schedulers for high availability and increased scheduling throughput, although the shared metadata database can become a bottleneck.

### 10.4 Monitor Airflow itself

| Metric                    | Indicates                          |
| ------------------------- | ---------------------------------- |
| Scheduler heartbeat       | Scheduler availability             |
| DAG parsing duration      | DAG definition performance         |
| DAG import errors         | Deployment or code failures        |
| Queued task count         | Worker capacity pressure           |
| Task queue duration       | Scheduling or execution bottleneck |
| Worker utilization        | Compute saturation                 |
| Pool utilization          | Resource contention                |
| Triggerer utilization     | Deferred task capacity             |
| Metadata DB connections   | Database pressure                  |
| Task failure rate         | Pipeline reliability               |
| Zombie task count         | Worker or heartbeat problems       |
| Deadline violations       | Operational delays                 |
| Data freshness violations | Business impact                    |

The objective is to identify whether the bottleneck exists in Airflow, the source system, the processing engine, or the warehouse.

## 11. Complete production DAG design example

Consider an incremental customer dimension pipeline that must extract changes, validate records, update a warehouse dimension, maintain a checkpoint, and publish an asset.

The reference below explicitly pins a 30-minute data-interval timetable and passes only metadata between tasks. The application functions accept and return serializable batch metadata; the framework must implement that contract. Quality checks and reconciliation must raise on failure so failed validation cannot be mistaken for task success.

[data-warehouse-diagram:airflow-production-dag]

Illustrative Airflow 3 DAG:

```python
import pendulum
from datetime import timedelta
from airflow.sdk import DAG, Asset, task, get_current_context
from airflow.timetables.interval import CronDataIntervalTimetable

# Illustrative application functions, not an installed Airflow package.
from enterprise_framework import (
    resolve_batch,
    extract_to_storage,
    run_quality_checks,
    transform_batch,
    merge_dimension,
    reconcile_and_checkpoint,
    register_publication,
    failure_callback,
    retry_callback,
)

customer_asset = Asset("warehouse://customer/dim_customer")

default_args = {
    "owner": "customer_data_team",
    "retries": 3,
    "retry_delay": timedelta(minutes=5),
    "retry_exponential_backoff": True,
    "max_retry_delay": timedelta(minutes=30),
    "execution_timeout": timedelta(hours=1),
    "on_failure_callback": failure_callback,
    "on_retry_callback": retry_callback,
}

with DAG(
    dag_id="customer_incremental_pipeline",
    start_date=pendulum.datetime(2026, 1, 1, tz="UTC"),
    schedule=CronDataIntervalTimetable("*/30 * * * *", timezone="UTC"),
    catchup=False,
    max_active_runs=1,
    default_args=default_args,
    tags=["warehouse", "customer"],
):
    @task
    def resolve():
        context = get_current_context()
        return resolve_batch(
            interval_start=context["data_interval_start"].isoformat(),
            interval_end=context["data_interval_end"].isoformat(),
        )

    @task
    def extract(batch):
        return extract_to_storage(batch)

    @task
    def validate(batch):
        run_quality_checks(batch)
        return batch

    @task
    def transform(batch):
        return transform_batch(batch)

    @task(pool="redshift_load_pool", pool_slots=2)
    def merge(batch):
        merge_dimension(batch)
        return batch

    @task
    def reconcile(batch):
        reconcile_and_checkpoint(batch)
        return batch

    @task(outlets=[customer_asset])
    def publish(batch):
        register_publication(batch)

    batch = resolve()
    extracted = extract(batch)
    validated = validate(extracted)
    transformed = transform(validated)
    merged = merge(transformed)
    reconciled = reconcile(merged)
    publish(reconciled)
```

#### Important implementation details

The functions should pass only lightweight metadata through XCom, such as:

```json
{
    "batch_id": "customer_20261208_1000",
    "staging_path": "s3://warehouse/staging/customer/batch_1000",
    "watermark_start": "2026-12-08T09:30:00Z",
    "watermark_end": "2026-12-08T10:00:00Z",
    "record_count": 125000
}
```

The actual data remains in object storage or the warehouse.

In the implementation:

- `resolve_batch()` must establish deterministic source boundaries and batch identity.
- `extract_to_storage()` must safely reproduce the same immutable batch.
- `merge_dimension()` must be transaction-safe and idempotent.
- `reconcile_and_checkpoint()` must verify the committed target before advancing the source checkpoint.
- `register_publication()` must be idempotent and publish only validated data.
- External Spark jobs should use reattachment-aware, preferably deferrable operators when available.

If checkpointing and target writes happen in different systems, I would use a committed-batch ledger and reconciliation protocol to recover safely from failures between the two operations.

The code is a reference architecture using illustrative framework functions, not a standalone executable deployment. The actual warehouse APIs, connection IDs, pools, security policies and Airflow provider versions must be supplied and tested for the chosen environment.

## 12. Common enterprise production scenarios

| Scenario                                       | Recommended design                                    |
| ---------------------------------------------- | ----------------------------------------------------- |
| 100 downstream DAGs depend on one table        | Asset-aware scheduling and readiness registry         |
| Source database is overloaded                  | Source-specific Airflow pool and ingestion limits     |
| Spark job continues after worker crashes       | External job registry and idempotent submission       |
| Daily pipeline takes longer than its schedule  | Optimize processing or safely increase parallelism    |
| Historical backfill competes with production   | Dedicated pools and warehouse compute                 |
| Pipeline succeeds but data is stale            | Independent freshness monitoring                      |
| Two DAGs update the same table                 | Partition ownership and transactional coordination    |
| Failed upstream causes hundreds of alerts      | Dependency-aware incident correlation                 |
| Warehouse commit succeeds but checkpoint fails | Idempotent writes and committed-batch reconciliation  |
| Airflow scheduler becomes unavailable          | High availability and external heartbeat monitoring   |
| Financial report fails validation              | Block publication and preserve last validated version |
| Thousands of sensors wait simultaneously       | Deferrable sensors and scalable triggerers            |
| Pipeline contains millions of small tasks      | Consolidate work inside Spark or warehouse processing |
| Source schema changes unexpectedly             | Data contracts, quarantine and escalation             |
| Large number of pipelines retry after outage   | Circuit breaker and rate-limited recovery             |

## 13. What mistakes should you avoid when using Airflow?

| Anti-pattern                                       | Better approach                           |
| -------------------------------------------------- | ----------------------------------------- |
| One massive enterprise DAG                         | Modular, domain-oriented DAGs             |
| Passing DataFrames through XCom                    | Pass storage paths and metadata           |
| Using `datetime.now()` for batch selection         | Deterministic processing intervals        |
| Blindly retrying every exception                   | Failure classification                    |
| Assuming retries guarantee exactly-once            | Idempotent target writes                  |
| Using hardcoded sleep for dependencies             | Sensors or asset-aware scheduling         |
| Treating DAG success as data freshness             | Independent freshness validation          |
| Using a single global resource limit               | Resource-specific pools                   |
| Unlimited backfill concurrency                     | Isolated and bounded historical workloads |
| Directly modifying Airflow metadata tables         | Supported Airflow APIs                    |
| Publishing data before validation                  | Atomic, quality-gated publication         |
| Running heavy Spark transformations inside workers | Submit jobs to external compute           |
| Storing credentials in DAG code                    | Connections and secrets backends          |
| Automatically marking failed tasks successful      | Verify target state and recover correctly |

## 14. Interview-ready answer

If I were designing Airflow orchestration for an enterprise data warehouse, I would treat Airflow as the centralized control plane responsible for scheduling, dependency management, execution coordination, observability and recovery, while delegating actual data processing to Spark, EMR, Glue or warehouse-native SQL engines.

For hundreds of pipelines, I would organize DAGs by business domain and dataset ownership and implement a configuration-driven DAG factory. Within a DAG, I would use task dependencies and TaskGroups. Across DAGs, I would prefer asset-aware scheduling combined with a partition-level readiness registry to reduce coupling and guarantee that downstream pipelines consume the correct business partitions.

For reliability, I would design every retryable task to be idempotent using deterministic batch identifiers, transactional MERGE operations, partition overwrites and committed-batch tracking. Partial failures would be recovered at the task or partition level rather than rerunning complete pipelines unnecessarily.

Historical backfills would use deterministic processing intervals, isolated compute resources, dedicated concurrency limits, version-aware writes and restartable partition-level tracking.

For freshness SLAs, I would monitor both Airflow execution deadlines and actual source-to-target data freshness. Successful DAG execution alone would not be considered sufficient because a pipeline can succeed while producing stale or incomplete data.

To prevent overlapping executions, I would combine `max_active_runs`, task concurrency limits, Airflow pools and distributed partition ownership mechanisms. I would also ensure that normal CDC pipelines and historical backfills cannot overwrite each other's data incorrectly.

For observability, I would implement centralized audit metadata, data quality monitoring, lineage, structured alerts, severity-based escalation and dependency-aware incident correlation. Automated recovery would classify failures, safely retry transient issues, reconnect to existing external processing jobs and escalate permanent failures without creating infinite recovery loops.

Finally, I would deploy Airflow as a highly available platform with scalable workers, redundant schedulers, a reliable metadata database, deferrable operators, CI/CD and independent infrastructure monitoring.

The fundamental principle is:

**A production-grade Airflow architecture should not merely guarantee that pipelines execute. It should ensure that correct, complete, consistent and validated data reaches business consumers within the required time, even when individual components fail.**
