# How do slot reservations and assignments work in BigQuery?

BigQuery slot reservations are a workload management mechanism that allows organizations to allocate compute resources to different workloads, isolate competing applications, control compute costs, and achieve more predictable query performance.

Unlike traditional data warehouses, where administrators provision physical compute nodes, BigQuery abstracts computational resources into **slots**. Administrators manage pools of slots rather than individual servers.

For example, an enterprise could allocate:

- 1,000 slots for production ETL pipelines.
- 500 slots for business intelligence dashboards.
- 300 slots for data science workloads.
- 100 slots for development and testing.
- Additional autoscaling capacity for unexpected workload spikes.

This prevents a computationally expensive ETL operation from consuming all the resources required by business-critical dashboards.

## 1. Understanding BigQuery slot reservation architecture

A BigQuery slot is a virtual computational unit used to execute operations such as scanning, filtering, joining, sorting and aggregating data.

BigQuery automatically determines how many slots a query can effectively use based on its execution plan, complexity, parallelism and available resources.

[data-warehouse-diagram:bq-reservations-architecture]

The sample administration project manages four pools: ETL one thousand baseline slots, BI five hundred, data science three hundred and development one hundred, totaling 1,900. Execution projects query shared raw/curated/mart storage under separate data permissions.

Illustrative architecture. Compute resources are managed independently of data storage.

There are five important concepts in this architecture:

| Component              | Responsibility                                                                 |
| ---------------------- | ------------------------------------------------------------------------------ |
| Slot                   | Virtual computational resource                                                 |
| Capacity commitment    | Contract to purchase compute capacity for a specified period                   |
| Reservation            | Logical pool of computational resources                                        |
| Assignment             | Rule determining which reservation executes a job                              |
| Administration project | Project responsible for managing reservations, commitments and related billing |

The fundamental advantage is that multiple compute pools can access the same underlying datasets without duplicating the data.

## 2. What are reservations and capacity commitments?

### 2.1 Slot reservations

A reservation is a logical pool of BigQuery compute capacity allocated to one or more workloads.

A reservation defines properties such as:

- Baseline slot capacity.
- Maximum slot capacity.
- BigQuery edition.
- Autoscaling configuration.
- Idle slot sharing behavior.
- Query concurrency configuration.
- Project, folder, organization or principal assignments.

For example:

| Reservation    | Baseline slots | Maximum slots |
| -------------- | -------------- | ------------- |
| Production ETL | 1,000          | 3,000         |
| Production BI  | 500            | 1,000         |
| Data science   | 300            | 800           |
| Development    | 100            | 300           |
| **Total**      | **1,900**      | **5,100**     |

Baseline capacity is continuously allocated to the reservation, whereas additional autoscaling capacity is provisioned according to workload demand and available system capacity.

Maximum capacity is not necessarily capacity that has been physically reserved in advance.

### 2.2 Capacity commitments

A capacity commitment is a commercial agreement to purchase a specified amount of BigQuery computational capacity for a minimum period.

Capacity commitments are optional. You can create reservations and use capacity-based pricing without purchasing a long-term commitment.

However, commitments can reduce the effective cost of consistently required baseline capacity.

For eligible BigQuery editions, commitment options include one-year and three-year terms.

### Difference between reservations and commitments

| Feature                            | Reservation             | Capacity commitment          |
| ---------------------------------- | ----------------------- | ---------------------------- |
| Primary purpose                    | Workload management     | Compute cost optimization    |
| Represents                         | Logical compute pool    | Commercial capacity purchase |
| Long-term contract                 | Not inherently required | Yes                          |
| Controls workload isolation        | Yes                     | No, not directly             |
| Supports autoscaling configuration | Yes                     | No                           |
| Determines which jobs use slots    | Through assignments     | No                           |
| Can exist without the other        | Yes                     | Yes                          |

### Example

Suppose an organization consistently requires 1,500 slots throughout the day but occasionally needs 3,000 slots.

It could purchase a commitment for 1,500 slots and distribute that baseline capacity across multiple reservations.

[data-warehouse-diagram:bq-reservations-commitment]

The example fifteen-hundred-slot commitment covers baseline allocations of ETL nine hundred, BI four hundred and data science two hundred. Another fifteen hundred slots of peak capacity could come from autoscaling, subject to service availability and configured limits.

The additional capacity can be obtained through autoscaling rather than committing to 3,000 slots for the entire year.

This balances predictable compute costs with the flexibility to handle workload spikes.

## 3. How do BigQuery reservation assignments work?

An assignment determines which reservation BigQuery uses when executing a job.

An assignment associates a reservation with a resource such as:

- A Google Cloud project.
- A Google Cloud folder.
- A Google Cloud organization.
- A supported individual principal, such as a user or service account, within a resource scope.

### 3.1 Project-level assignments

Consider the following environment:

| Execution project | Assigned reservation |
| ----------------- | -------------------- |
| `etl-production`  | `etl-reservation`    |
| `bi-production`   | `bi-reservation`     |
| `data-science`    | `ds-reservation`     |
| `development`     | `dev-reservation`    |

When a job is submitted through the `etl-production` project, BigQuery ordinarily routes that job to `etl-reservation`.

When a dashboard submits a query through `bi-production`, it uses `bi-reservation`.

**The important distinction is that the reservation is determined by the job's execution project and applicable assignment, not necessarily the project in which the queried table is stored.**

For example, a query submitted through the BI project can access:

```sql
SELECT
    customer_id,
    SUM(transaction_amount) AS revenue
FROM `enterprise-data.sales.transactions`
GROUP BY customer_id;
```

The table project does not by itself choose compute routing. The sample monetary tables assume one approved reporting currency and amount definition; mixed currencies require currency-aware schemas/aggregates. Project/folder names, IDs and region values are placeholders that require actual IAM, organization and location validation.

### 3.2 Assignment hierarchy

Assignments can be inherited through the Google Cloud resource hierarchy.

[data-warehouse-diagram:bq-reservations-hierarchy]

A Finance folder can supply the default Finance reservation, while a critical Finance project has a more specific override. Marketing can inherit a separate departmental pool.

For matching assignments at equal precedence, hierarchy favors project over folder over organization. Current conditional-assignment/precedence functionality is Preview: a higher matching precedence can override hierarchy, and authorized explicit job-level selection takes its own route. At equal hierarchy and precedence, principal-specific routing can take priority over a general rule. The simple examples assume no conflicting higher-precedence conditions or runtime override. [Assignment evaluation rules](https://docs.cloud.google.com/bigquery/docs/reservations-assignments#assignment_logic_and_criteria).

At each level, applicable principal-specific assignments are checked before general assignments. Explicit runtime reservation selection is also supported for authorized workloads.

This enables centralized administration while supporting application-level exceptions.

### 3.3 Assignment job types

BigQuery supports different assignment types based on the workload.

| Assignment type | Purpose                                                                    |
| --------------- | -------------------------------------------------------------------------- |
| `QUERY`         | SQL queries, DML, SQL transformations and supported query-based operations |
| `PIPELINE`      | Load and extract jobs using assigned capacity                              |
| `BACKGROUND`    | Supported background processing operations                                 |
| `ML_EXTERNAL`   | Supported externally trained BigQuery ML workloads                         |

This distinction matters because not every data engineering operation uses the `QUERY` reservation.

[data-warehouse-diagram:bq-reservations-job-types]

For example:

- A SQL `MERGE` transformation uses query compute capacity.
- A batch load job can use a pipeline assignment.
- Background CDC application can use applicable background capacity.

Without an applicable reservation assignment, jobs can use their default processing model, such as on-demand query pricing or the shared load-job resource pool, depending on the job type.

### 3.4 Edition and regional restrictions

Reservations are location-specific. A reservation created in the US multi-region cannot provide slots to a query executing in the EU multi-region or the Mumbai region.

There are also differences between editions:

| Feature                             | Standard | Enterprise | Enterprise Plus |
| ----------------------------------- | -------- | ---------- | --------------- |
| Autoscaling                         | Yes      | Yes        | Yes             |
| Baseline slots                      | No       | Yes        | Yes             |
| Capacity commitments                | No       | Yes        | Yes             |
| Project-level assignments           | Yes      | Yes        | Yes             |
| Folder and organization assignments | No       | Yes        | Yes             |
| Advanced workload management        | Limited  | Yes        | Yes             |

For the enterprise workload isolation examples below, I will use the Enterprise edition.

## 4. How does slot autoscaling work?

Slot autoscaling allows BigQuery to dynamically increase or decrease compute capacity according to workload demand.

Unlike manually resizing a traditional data warehouse cluster, BigQuery manages this process automatically.

### 4.1 Types of slot capacity

| Capacity          | Description                                    | Billing                                        |
| ----------------- | ---------------------------------------------- | ---------------------------------------------- |
| Baseline slots    | Continuously allocated capacity                | Charged continuously                           |
| Committed slots   | Capacity purchased under a commitment          | Charged throughout commitment                  |
| Idle slots        | Unused eligible baseline or committed capacity | No additional autoscaling charge for borrowing |
| Autoscaling slots | Additional capacity provisioned dynamically    | Charged for scaled capacity and duration       |

Committed capacity can cover baseline capacity; these are not necessarily separate, additive resources.

### 4.2 Slot allocation sequence

For the illustrated configuration that permits borrowing and autoscaling, additional demand can be served by the following capacity sources. A mode that disables borrowing or autoscaling skips that path:

[data-warehouse-diagram:bq-reservations-allocation-order]

### 4.3 Autoscaling example

Consider the following reservation:

```text
Reservation: production-etl
Baseline slots: 500
Maximum reservation size: 2,000
Maximum autoscaling slots: 1,500
Idle slot sharing: Disabled
```

Its workload changes throughout the day.

[data-warehouse-diagram:bq-reservations-autoscale]

The following five sample points illustrate demand versus allocated capacity with five hundred baseline slots, fifteen hundred additional autoscaling slots and no borrowing. They do not specify a full measured daily curve.

| Time  | Slot demand | Baseline | Autoscaled | Allocated |
| ----- | ----------- | -------- | ---------- | --------- |
| 12 AM | 200         | 500      | 0          | 500       |
| 4 AM  | 900         | 500      | 400        | 900       |
| 6 AM  | 1,800       | 500      | 1,300      | 1,800     |
| 8 AM  | 2,400       | 500      | 1,500      | 2,000     |
| 2 PM  | 300         | 500      | 0          | 500       |

At 8 AM, the workload requires more capacity than the reservation can provision.

BigQuery may distribute available slots among running queries, queue additional execution work, or queue newly submitted jobs.

The consequence is typically increased query latency rather than an automatic switch to on-demand pricing.

### 4.4 Autoscaling granularity and billing

Under standard autoscaling:

- Capacity increases in increments of 50 slots.
- Increased capacity is normally retained for a minimum 60-second scale-down window.
- Reaching a new scaling peak resets that window.
- Charges are based on provisioned autoscaling capacity, not merely the slots actively executing tasks.

BigQuery also supports **fluid scaling**, an opt-in capability that removes the standard one-minute minimum and allows second-by-second scaling, while retaining the 50-slot scaling increment.

For example, suppose a short query burst requires 400 additional slots for 10 seconds.

Under standard autoscaling, assuming an isolated scaling event, the billable additional capacity would be:

**400 × 60 / 3,600 ≈ 6.67 slot-hours.**

With fluid scaling, if that capacity were provisioned for exactly 10 seconds:

**400 × 10 / 3,600 ≈ 1.11 slot-hours.**

This difference can be significant for short, bursty workloads.

[data-warehouse-diagram:bq-reservations-granularity]

[data-warehouse-diagram:bq-reservations-cost]

For an illustrative pay-as-you-go rate of $0.06/slot-hour: five hundred baseline slots × twenty-four hours is $720/day, and one thousand extra slots × four hours is $240/day. Total $960/day or $28,800 per thirty matching days. This excludes commitment discounts, storage, ingestion and other charges; the rate is an assumption rather than a regional quote.

### 4.6 Can autoscaling always provide the requested capacity?

No. Autoscaling capacity is not guaranteed to be immediately available.

It depends on factors such as regional capacity availability, applicable quotas, edition and reservation configuration.

For a critical financial year-end processing workload, I would increase baseline capacity sufficiently in advance rather than relying entirely on autoscaling.

## 5. How are idle slots shared?

Idle slot sharing improves the overall utilization of purchased computational resources.

When one reservation is not using all its baseline slots, eligible reservations can temporarily borrow the unused capacity.

### 5.1 Example of idle slot sharing

Suppose we have three Enterprise reservations in the same location and administration project.

| Reservation  | Baseline  | Current demand |
| ------------ | --------- | -------------- |
| ETL          | 1,000     | 300            |
| BI           | 500       | 900            |
| Data science | 300       | 500            |
| **Total**    | **1,800** | **1,700**      |

The ETL reservation has 700 idle slots.

The BI reservation needs 400 additional slots, and the data science reservation needs 200 additional slots.

[data-warehouse-diagram:bq-reservations-idle-sharing]

ETL uses three hundred of its thousand baseline slots, leaving seven hundred idle. BI borrows four hundred and data science two hundred, using six hundred of the idle pool. Overall consumption is 1,700/1,800 baseline slots, about 94.4%, with a hundred still idle and no modeled autoscaling.

In this scenario, no additional autoscaling capacity is needed because the existing baseline capacity can satisfy the total workload.

### 5.2 What happens when the original reservation needs its slots back?

Suppose the ETL workload suddenly increases from 300 to 1,000 slots.

BigQuery can reclaim borrowed capacity for ETL.

The BI and data science workloads would then need to:

- Use their own baseline capacity.
- Borrow slots from other eligible reservations.
- Autoscale if configured.
- Continue with reduced parallelism or queue until capacity becomes available.

Idle slots are therefore **opportunistic, preemptible resources**, not guaranteed additional capacity.

[data-warehouse-diagram:bq-reservations-reclaim]

[data-warehouse-diagram:bq-reservations-borrowing]

In the separate two-reservation example, ETL demand three hundred leaves seven hundred idle; BI demand nine hundred uses its five hundred baseline plus four hundred borrowed. If ETL reclaims capacity, BI needs another permitted resource source or accepts lower parallelism/queueing.

### 5.4 How to disable idle slot borrowing

A reservation can be configured with:

```text
ignore_idle_slots = TRUE
```

An important interview distinction is that this setting prevents the reservation from **borrowing** idle capacity. It does not prevent other eligible reservations from borrowing that reservation's unused baseline capacity.

Idle capacity is generally shared only between eligible reservations within the same administration project, location and edition. Autoscaled capacity is not ordinarily shared as idle baseline capacity.

### 5.5 Can a reservation have zero baseline slots?

Yes. For example:

```text
Reservation: development
Baseline slots: 0
Autoscaling slots: 0
Ignore idle slots: false
```

This reservation can execute jobs using idle slots from other eligible reservations.

The advantage is minimal incremental compute cost. The disadvantage is that when no idle capacity exists, development jobs may stall, queue or eventually time out.

This configuration is useful for noncritical development and exploratory workloads, but inappropriate for strict production SLAs.

### 5.6 Does the maximum reservation size include borrowed slots?

This is an important distinction between traditional reservation configuration and the newer predictable reservation configuration.

Consider:

```text
Baseline: 500
Maximum autoscaling slots: 1,000
Available borrowed slots: 300
```

A conventional reservation can potentially consume:

**500 baseline + 1,000 additional autoscaling + 300 borrowed = 1,800 slots in the illustrative conventional configuration.**

Even though its configured baseline-plus-autoscaling size is only 1,500 slots.

BigQuery's predictable reservation configuration provides more explicit boundaries.

| Scaling mode      | Behavior                                                                   |
| ----------------- | -------------------------------------------------------------------------- |
| `ALL_SLOTS`       | Uses baseline, idle and autoscaling capacity within the configured maximum |
| `IDLE_SLOTS_ONLY` | Uses baseline and eligible idle capacity within the configured maximum     |
| `AUTOSCALE_ONLY`  | Uses baseline and autoscaling capacity without borrowing idle slots        |

Predictability uses max_slots together with scaling_mode. ALL_SLOTS and IDLE_SLOTS_ONLY require ignore_idle_slots=FALSE; AUTOSCALE_ONLY requires TRUE. max_slots must exceed baseline capacity for these configurations. Do not mix a legacy additional-autoscaler limit with a total maximum as though they mean the same thing. [Reservation configurations](https://docs.cloud.google.com/bigquery/docs/reservations-tasks), [reservation metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-reservations).

[data-warehouse-diagram:bq-reservations-modes]

BigQuery also supports reservation groups to prioritize idle capacity sharing between related reservations and reservation-based fairness to distribute idle capacity across reservations rather than individual projects.

## 6. How does BigQuery distribute slots among concurrent queries?

BigQuery uses fair scheduling to distribute available resources among active workloads.

A reservation does not normally assign a permanent, fixed number of slots to each query.

The scheduler dynamically distributes capacity among projects and their jobs, depending on demand and the amount of parallelizable work.

### Example

Suppose a reservation has 1,000 available slots and two active projects.

[data-warehouse-diagram:bq-reservations-fairness]

The simplified example gives each of two active projects five hundred of a thousand slots. Project A splits its share across two queries (250 each); Project B has one query using five hundred. Real allocation changes with runnable work and scheduler configuration.

Simplified fair scheduling example assuming all queries can use their allocated capacity.

If Project A completes its queries, Project B can potentially use more of the reservation's available capacity.

Actual allocation is dynamic because different execution stages have different parallelism requirements.

### Query concurrency versus slot capacity

These are separate controls.

| Parameter               | Controls                                                     |
| ----------------------- | ------------------------------------------------------------ |
| Slot capacity           | Available computational resources                            |
| Query concurrency       | Number of queries admitted for simultaneous execution        |
| Query queue             | Queries waiting to execute                                   |
| Project slot cap        | Maximum slot consumption for a particular project            |
| Project concurrency cap | Maximum concurrent queries admitted for a particular project |

Increasing concurrency without increasing compute capacity may make every query slower.

For example, admitting 100 computationally intensive queries into a 500-slot reservation can produce worse latency than admitting 10 at a time.

By default, BigQuery dynamically determines appropriate query concurrency. Administrators can override this behavior where needed.

[data-warehouse-diagram:bq-reservations-concurrency]

## 7. How would you allocate separate resources for ETL and BI?

ETL and BI workloads have fundamentally different computational characteristics.

### 7.1 Understand the workload characteristics

| Characteristic   | ETL / ELT                         | BI                             |
| ---------------- | --------------------------------- | ------------------------------ |
| Query duration   | Seconds to hours                  | Usually seconds                |
| Query complexity | Often high                        | Low to moderate                |
| Concurrency      | Controlled by orchestration       | Potentially hundreds of users  |
| Operations       | MERGE, JOIN, INSERT, aggregation  | SELECT, filtering, aggregation |
| Resource demand  | Large and bursty                  | Frequent and latency-sensitive |
| Primary SLA      | Pipeline completion and freshness | Response time                  |
| Scheduling       | Scheduled or event-driven         | User-driven                    |

If both workloads use the same reservation, heavy ETL operations can create slot contention and degrade dashboard performance.

### 7.2 Recommended architecture

[data-warehouse-diagram:bq-reservations-etl-bi]

ETL orchestration submits through its execution project to the one-thousand-baseline/three-thousand-nominal-maximum pool. BI tools submit through their project to the five-hundred-baseline/one-thousand-configured-maximum pool. Both access the central storage project under reviewed permissions.

The design separates compute resources without requiring separate copies of enterprise data.

### 7.3 Step 1: Create execution projects

Create three Google Cloud projects:

```text
enterprise-bq-admin
enterprise-etl-prod
enterprise-bi-prod
```

You can optionally maintain an independent storage project:

```text
enterprise-data-prod
```

Their responsibilities are:

| Project                | Responsibility                              |
| ---------------------- | ------------------------------------------- |
| `enterprise-bq-admin`  | Reservation management and capacity billing |
| `enterprise-etl-prod`  | SQL transformation job execution            |
| `enterprise-bi-prod`   | Dashboard query execution                   |
| `enterprise-data-prod` | Shared enterprise datasets                  |

### 7.4 Step 2: Enable the required APIs

```bash
gcloud services enable \
  bigquery.googleapis.com \
  bigqueryreservation.googleapis.com \
  --project=enterprise-bq-admin
```

Configure the appropriate IAM permissions for reservation administrators.

Typical administrative roles include:

```text
roles/bigquery.resourceAdmin
roles/bigquery.resourceEditor
```

Workload service accounts should receive only the job execution and dataset permissions they require, rather than reservation administration privileges.

### 7.5 Step 3: Create the ETL reservation

Using GoogleSQL:

```sql
CREATE RESERVATION
  `enterprise-bq-admin.region-us.etl-prod`
OPTIONS (
  edition = 'ENTERPRISE',
  slot_capacity = 1000,
  autoscale_max_slots = 2000,
  ignore_idle_slots = FALSE
);
```

Configuration:

```text
Baseline slots:         1,000
Additional autoscaling: 2,000
Nominal maximum:        3,000
Idle slot borrowing:    Enabled
```

The ETL workload can use baseline resources continuously and scale during large transformations.

With conventional idle sharing, its effective consumption can exceed the nominal maximum through borrowing.

### 7.6 Step 4: Create the BI reservation

```sql
CREATE RESERVATION
  `enterprise-bq-admin.region-us.bi-prod`
OPTIONS (
  edition = 'ENTERPRISE',
  slot_capacity = 500,
  autoscale_max_slots = 500,
  ignore_idle_slots = TRUE
);
```

Configuration:

```text
Baseline slots:         500
Additional autoscaling: 500
Maximum configured:     1,000
Idle slot borrowing:    Disabled
```

BI receives its own baseline compute allocation and does not depend on unpredictable borrowed resources.

Disabling borrowing is a design choice for more predictable performance modeling; BI could also borrow unused slots to improve performance and utilization.

### 7.7 Step 5: Create reservation assignments

Assign ETL query jobs:

```sql
CREATE ASSIGNMENT
  `enterprise-bq-admin.region-us.etl-prod.etl-query`
OPTIONS (
  assignee = 'projects/enterprise-etl-prod',
  job_type = 'QUERY'
);
```

Assign BI query jobs:

```sql
CREATE ASSIGNMENT
  `enterprise-bq-admin.region-us.bi-prod.bi-query`
OPTIONS (
  assignee = 'projects/enterprise-bi-prod',
  job_type = 'QUERY'
);
```

Once the assignments propagate, applicable jobs submitted through these projects will use their respective reservations.

### 7.8 Step 6: Configure Airflow or Cloud Composer

An Airflow DAG should explicitly submit its BigQuery jobs through the ETL execution project.

```python
from airflow.providers.google.cloud.operators.bigquery import BigQueryInsertJobOperator

# Inside an approved daily UTC DAG with complete source publication and fenced writers.
transform_sales = BigQueryInsertJobOperator(
    task_id="transform_sales",
    project_id="enterprise-etl-prod",
    location="US",
    configuration={
        "query": {
            "query": """
                CREATE TEMP TABLE sales_for_date AS
                SELECT DATE(order_timestamp, 'UTC') AS order_date,
                       SUM(amount) AS revenue,
                       COUNTIF(amount IS NULL) AS missing_amounts
                FROM `enterprise-data-prod.raw.orders`
                FOR SYSTEM_TIME AS OF @source_cut
                WHERE order_timestamp >= TIMESTAMP(@run_date, 'UTC')
                  AND order_timestamp < TIMESTAMP(DATE_ADD(@run_date, INTERVAL 1 DAY), 'UTC')
                GROUP BY order_date;
                ASSERT (SELECT COUNTIF(missing_amounts > 0) = 0 FROM sales_for_date)
                  AS 'Unknown source amount; reconcile before publishing';
                BEGIN TRANSACTION;
                DELETE FROM `enterprise-data-prod.curated.daily_sales`
                WHERE order_date = @run_date;
                INSERT INTO `enterprise-data-prod.curated.daily_sales` (order_date, revenue)
                SELECT order_date, revenue FROM sales_for_date;
                COMMIT TRANSACTION;
            """,
            "useLegacySql": False,
            "priority": "BATCH",
            "parameterMode": "NAMED",
            "queryParameters": [
                {"name": "run_date", "parameterType": {"type": "DATE"},
                 "parameterValue": {"value": "{{ data_interval_start | ds }}"}},
                {"name": "source_cut", "parameterType": {"type": "TIMESTAMP"},
                 "parameterValue": {"value": "{{ data_interval_end.isoformat() }}"}},
            ],
        },
        "labels": {"workload": "etl", "pipeline": "transform_sales"},
    },
)
```

Under the reviewed QUERY assignment and absence of conflicting routing/overrides, the script and its query work execute through the ETL project. The repaired operator uses a fixed run_date and source_cut, stages a complete approved source publication and transactionally replaces that reporting day. The source is a native timestamp-based orders table; the target has order_date DATE and revenue NUMERIC in one reporting currency.

The dataset containing the source or destination table does not determine the compute pool.

The scheduler must supply a consistent UTC interval and retain the source snapshot through retries, or persist an approved staging result for recovery beyond Time Travel. Validate complete input counts/totals (including legitimately empty days), fence concurrent target writers, and prevent an older run from replacing newer published data. The SQL transaction does not implement that orchestration contract.

[data-warehouse-diagram:bq-reservations-airflow]

### 7.9 Step 7: Configure the BI tool

Configure the BI connector to submit BigQuery jobs through:

```text
enterprise-bi-prod
```

While accessing tables from:

```text
enterprise-data-prod
```

For example:

```sql
SELECT
    order_date,
    revenue
FROM `enterprise-data-prod.curated.daily_sales`
WHERE order_date >= DATE_SUB(
    CURRENT_DATE(),
    INTERVAL 30 DAY
)
ORDER BY order_date;
```

The resulting query uses BI capacity, independently of the ETL query reservation.

### 7.10 Step 8: Verify workload isolation

```sql
SELECT
    project_id,
    reservation_id,
    COUNT(*) AS job_count,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,
    ROUND(SUM(total_slot_ms) / 3600000, 2)
        AS consumed_slot_hours
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_ORGANIZATION
WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 1 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND COALESCE(statement_type, '') != 'SCRIPT'
GROUP BY
    project_id,
    reservation_id
ORDER BY
    consumed_slot_hours DESC;
```

Illustrative output:

| Project             | Reservation | Jobs   | Consumed slot-hours |
| ------------------- | ----------- | ------ | ------------------- |
| enterprise-etl-prod | etl-prod    | 350    | 8,400               |
| enterprise-bi-prod  | bi-prod     | 15,200 | 3,100               |

The actual `reservation_id` field contains a qualified reservation identifier.

Use the result to verify expected scoped reservation IDs and investigate unknown/missing metrics, rather than treating a sample table as evidence of live routing. The revised totals include only completed non-SCRIPT query jobs and expose unknown slot metrics. Consumed slot-hours are utilization, not billed capacity.

### 7.11 Production considerations

Separate reservations solve compute contention, but they do not solve every performance problem.

ETL and BI can still be affected by shared table modifications, stale data, inefficient SQL, DML concurrency limitations, regional resource constraints and other service quotas.

I would additionally use partitioned and clustered tables, preaggregated BI data marts, materialized views, BI Engine where appropriate, controlled Airflow concurrency and separate workload-specific monitoring.

## 8. How would you implement department-level workload isolation?

Consider a large financial enterprise with five departments:

- Finance.
- Risk management.
- Marketing.
- Operations.
- Data science.

Each department has different SLAs, budgets, concurrency patterns and computational requirements.

A single organization-wide reservation makes it difficult to guarantee capacity and attribute costs to individual departments.

### 8.1 Department-level architecture

[data-warehouse-diagram:bq-reservations-departments]

The separate departmental plan proposes baseline/maximum pairs: Finance 500/1,000, Risk 800/2,000, Marketing 200/800, Operations 400/1,000 and Data science 0/1,500. They total 1,900 baseline and 6,300 nominal configured maximum before later additions. Conventional borrowing can change actual consumption boundaries.

### 8.2 Organize projects using folders

[data-warehouse-diagram:bq-reservations-folders]

The organization contains Platform (administration and central data projects), Finance (BI/ETL/analytics), Risk (modeling/reporting), Marketing (BI/analytics), Operations (analytics) and Data Science (experiments/production) folders.

Each department folder can have a corresponding reservation.

New projects created within that folder can inherit its reservation assignment, reducing administrative overhead and preventing accidental on-demand execution.

### 8.3 Create department reservations

```sql
CREATE RESERVATION
  `enterprise-bq-admin.region-us.finance`
OPTIONS (
  edition = 'ENTERPRISE',
  slot_capacity = 500,
  autoscale_max_slots = 500,
  ignore_idle_slots = FALSE
);
```

```sql
CREATE RESERVATION
  `enterprise-bq-admin.region-us.risk`
OPTIONS (
  edition = 'ENTERPRISE',
  slot_capacity = 800,
  autoscale_max_slots = 1200,
  ignore_idle_slots = TRUE
);
```

```sql
CREATE RESERVATION
  `enterprise-bq-admin.region-us.marketing`
OPTIONS (
  edition = 'ENTERPRISE',
  slot_capacity = 200,
  autoscale_max_slots = 600,
  ignore_idle_slots = FALSE
);
```

Risk management receives greater baseline capacity because risk reporting and regulatory processing may have more stringent execution deadlines.

Marketing receives a smaller baseline with more flexibility to autoscale.

### 8.4 Assign reservations at the folder level

Assuming the Finance folder ID is `123456789012`:

```sql
CREATE ASSIGNMENT
  `enterprise-bq-admin.region-us.finance.finance-folder`
OPTIONS (
  assignee = 'folders/123456789012',
  job_type = 'QUERY'
);
```

Similarly, assign the Risk folder:

```sql
CREATE ASSIGNMENT
  `enterprise-bq-admin.region-us.risk.risk-folder`
OPTIONS (
  assignee = 'folders/234567890123',
  job_type = 'QUERY'
);
```

All applicable projects within those folders inherit the relevant reservation unless a more specific assignment overrides it.

### 8.5 Handle critical workloads within departments

Suppose the Finance department normally shares 500 baseline slots, but its regulatory reporting workload requires dedicated resources.

Create another reservation:

```sql
CREATE RESERVATION
  `enterprise-bq-admin.region-us.finance-regulatory`
OPTIONS (
  edition = 'ENTERPRISE',
  slot_capacity = 300,
  autoscale_max_slots = 200,
  ignore_idle_slots = TRUE
);
```

Assign the regulatory reporting project directly:

```sql
CREATE ASSIGNMENT
  `enterprise-bq-admin.region-us.finance-regulatory.regulatory`
OPTIONS (
  assignee = 'projects/finance-regulatory-reporting',
  job_type = 'QUERY'
);
```

The project-level assignment overrides the inherited Finance folder assignment.

This adds another 300 baseline slots to the organization's original allocation unless capacity is redistributed from existing reservations.

### 8.6 Implement maximum compute boundaries

For departments with strict resource consumption boundaries, I would use predictable reservations where supported.

```sql
CREATE RESERVATION
  `enterprise-bq-admin.region-us.marketing-capped`
OPTIONS (
  edition = 'ENTERPRISE',
  slot_capacity = 200,
  max_slots = 800,
  scaling_mode = 'ALL_SLOTS',
  ignore_idle_slots = FALSE
);
```

This configuration sets a maximum that includes baseline capacity, borrowed capacity and autoscaling capacity.

For more granular isolation, administrators can configure project scheduling policies.

For example:

```sql
-- Routing and a scheduling cap are distinct assignment resources.
CREATE ASSIGNMENT
  `enterprise-bq-admin.region-us.marketing-capped.experiments-query`
OPTIONS (
  assignee = 'projects/marketing-experiments',
  job_type = 'QUERY'
);

CREATE ASSIGNMENT
  `enterprise-bq-admin.region-us.marketing-capped.marketing-cap`
OPTIONS (
  assignee = 'projects/marketing-experiments',
  scheduling_policy_max_slots = 100,
  scheduling_policy_concurrency = 10
);
```

The revised example separately creates QUERY routing into marketing-capped and a project scheduling cap under that same reservation. The cap limits the project to a hundred slots and ten concurrent queries; the cap assignment alone does not route jobs or grant capacity. marketing-capped is an alternative/additional two-hundred-slot baseline pool, not an in-place modification of the earlier marketing pool; remove/reallocate unused capacity deliberately. [Project cap assignments](https://docs.cloud.google.com/bigquery/docs/reservations-assignments#create_project_cap_assignments).

[data-warehouse-diagram:bq-reservations-caps]

This allows multiple projects to share a departmental reservation without giving an experimental project unrestricted access to the entire pool.

### 8.7 Department-level cost attribution and chargeback

Capacity billing may be centralized in the administration project, while individual departments consume the resources.

A FinOps reporting framework should distinguish between:

| Cost category       | Attribution approach                          |
| ------------------- | --------------------------------------------- |
| Baseline capacity   | Reservation ownership                         |
| Commitment cost     | Departmental allocation of committed capacity |
| Autoscaling cost    | Reservation-level billed scaling activity     |
| Idle capacity cost  | Agreed shared cost allocation policy          |
| Borrowed capacity   | Internal usage-based attribution, if required |
| Storage cost        | Data-owning project or dataset                |
| Streaming ingestion | Relevant ingestion or billing project         |

For example:

| Department   | Monthly compute cost | Consumed slot-hours |
| ------------ | -------------------- | ------------------- |
| Finance      | $25,000              | 350,000             |
| Risk         | $40,000              | 600,000             |
| Marketing    | $10,000              | 120,000             |
| Operations   | $18,000              | 250,000             |
| Data science | $8,000               | 100,000             |
| **Total**    | **$101,000**         | **1,420,000**       |

These are illustrative numbers, not actual Google Cloud pricing estimates.

Distinguish informational consumed-slot attribution from the opt-in billed compute attribution feature (Preview), which shifts supported actual charges to query projects. Unused/unallocated capacity can remain on the administration project. Reconcile billing currency, SKU, commitments and idle allocation rather than treating a departmental slot total as an invoice. [Compute attribution](https://docs.cloud.google.com/bigquery/docs/reservations-monitoring#attribute_compute_costs_to_individual_projects).

### 8.8 Is workload isolation the same as data security?

No.

Reservations control computational resource allocation. They do not determine which data a user is authorized to access.

For a financial enterprise, I would implement both.

| Compute isolation       | Data security               |
| ----------------------- | --------------------------- |
| Reservations            | Dataset IAM                 |
| Reservation assignments | Authorized views            |
| Baseline capacity       | Row-level access policies   |
| Autoscaling limits      | Column-level security       |
| Concurrency controls    | Data masking                |
| Project slot caps       | Service account permissions |
| Departmental chargeback | Audit logging               |

I would also restrict the ability of users to override reservation assignments or submit queries through other departments' execution projects.

Otherwise, users could unintentionally or deliberately bypass the intended workload routing.

[data-warehouse-diagram:bq-reservations-security]

## 9. How would you determine the appropriate reservation capacity?

This is one of the most important production architecture questions.

I would never determine reservation size solely from the total amount of data stored in BigQuery.

A company storing 1 PB of infrequently accessed data may require less compute capacity than a company storing 10 TB of data queried continuously by thousands of users.

Reservation sizing should be based on actual computational demand, concurrency, workload characteristics, SLA requirements and cost constraints.

### 9.1 Factors influencing reservation sizing

| Factor                      | Impact on capacity                             |
| --------------------------- | ---------------------------------------------- |
| Data scanned                | Influences scan workload                       |
| Query complexity            | Influences computational requirements          |
| Join cardinality            | Influences intermediate processing and shuffle |
| Aggregations                | Influence compute and memory requirements      |
| Query concurrency           | Influences simultaneous slot demand            |
| Data skew                   | Reduces effective parallelism                  |
| Partitioning and clustering | Can reduce unnecessary processing              |
| Query frequency             | Determines sustained resource demand           |
| Pipeline SLA                | Determines required throughput                 |
| Dashboard SLA               | Determines acceptable query latency            |
| Seasonal traffic            | Determines peak capacity                       |
| Workload growth             | Determines future requirements                 |

### 9.2 Step 1: Collect historical workload metrics

I would collect at least 7–30 days of job execution history, including normal traffic, peak traffic and major batch processing windows.

For a financial organization, I would additionally include month-end and quarter-end processing periods.

Important metrics include:

```text
total_slot_ms
total_bytes_processed
creation_time
start_time
end_time
reservation_id
project_id
statement_type
cache_hit
job_type
```

These metrics can be obtained from:

```text
INFORMATION_SCHEMA.JOBS_BY_PROJECT
INFORMATION_SCHEMA.JOBS_BY_ORGANIZATION
INFORMATION_SCHEMA.JOBS_TIMELINE_BY_ORGANIZATION
INFORMATION_SCHEMA.RESERVATIONS
INFORMATION_SCHEMA.RESERVATIONS_TIMELINE
```

### 9.3 Step 2: Calculate average slot consumption per query

The average number of slots consumed during a query's execution can be calculated as:

**Average consumed slots = total slot milliseconds / execution duration in milliseconds.**

For example, assume:

```text
Total slot milliseconds: 60,000,000
Execution duration:      120 seconds
```

Then:

**60,000,000 / 120,000 = 500 average slots.**

The query consumed an average of 500 slots during its execution.

However, it might have consumed 100 slots during one stage and 1,000 slots during another.

Average utilization does not reveal peak demand. The revised job query labels creation-to-start duration as pre_execution_delay_ms: it is a useful delay proxy that can include setup/admission work, not a precise queue-time breakdown. Zero/null execution duration yields an unknown average rather than division failure.

### SQL to calculate average slot consumption

```sql
SELECT
    job_id,
    project_id,
    reservation_id,
    total_slot_ms,
    total_slot_ms IS NULL AS slot_usage_unknown,

    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_ms,

    ROUND(
        SAFE_DIVIDE(
            total_slot_ms,
            TIMESTAMP_DIFF(
                end_time,
                start_time,
                MILLISECOND
            )
        ),
        2
    ) AS average_slots,

    TIMESTAMP_DIFF(
        start_time,
        creation_time,
        MILLISECOND
    ) AS pre_execution_delay_ms

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_ORGANIZATION

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 7 DAY
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND error_result IS NULL
    AND COALESCE(statement_type, '') != 'SCRIPT'
    AND COALESCE(cache_hit, FALSE) = FALSE

ORDER BY
    total_slot_ms DESC;
```

Illustrative output:

| Job                   | Execution time | Slot milliseconds | Average slots |
| --------------------- | -------------- | ----------------- | ------------- |
| ETL customer merge    | 120 sec        | 60,000,000        | 500           |
| ETL sales aggregation | 300 sec        | 90,000,000        | 300           |
| BI sales dashboard    | 3 sec          | 90,000            | 30            |
| Risk calculation      | 600 sec        | 480,000,000       | 800           |

This allows us to identify computationally expensive workloads.

[data-warehouse-diagram:bq-reservations-query-slots]

### 9.4 Step 3: Measure concurrent slot consumption

Calculating the average slot requirement of individual queries is insufficient because multiple queries can execute simultaneously.

For example:

| Query                   | Average slots |
| ----------------------- | ------------- |
| Customer transformation | 400           |
| Sales aggregation       | 300           |
| Transaction merge       | 600           |
| Risk calculation        | 500           |

If these queries run sequentially, their individual requirements may be satisfied with considerably fewer resources than when they execute concurrently.

If all four sustain their average usage simultaneously:

**400 + 300 + 600 + 500 = 1,800 slots if those averages are sustained simultaneously.**

However, adding query averages is only an approximation. Actual overlapping execution must be measured using timeline data.

### SQL to measure concurrent slot usage

```sql
WITH slot_usage_per_second AS (
    SELECT
        period_start,
        reservation_id,

        COUNTIF(period_slot_ms IS NULL) AS unknown_slot_rows,
        CASE WHEN COUNTIF(period_slot_ms IS NULL) = 0
             THEN SUM(period_slot_ms) / 1000.0 END AS slots_used

    FROM
        `region-us`
        .INFORMATION_SCHEMA.JOBS_TIMELINE_BY_ORGANIZATION

    WHERE
        period_start >= TIMESTAMP_SUB(
            CURRENT_TIMESTAMP(),
            INTERVAL 30 DAY
        )
        AND job_creation_time >= TIMESTAMP_SUB(
            CURRENT_TIMESTAMP(),
            INTERVAL 31 DAY
        )
        AND job_type = 'QUERY'
        AND COALESCE(statement_type, '') != 'SCRIPT'

    GROUP BY
        period_start,
        reservation_id
)

SELECT
    reservation_id,
    COUNT(*) AS observed_seconds,
    COUNT(slots_used) AS known_usage_seconds,
    COUNTIF(slots_used IS NULL) AS unknown_usage_seconds,
    SUM(unknown_slot_rows) AS unknown_slot_rows,

    ROUND(AVG(slots_used), 2)
        AS average_slots_known_active_samples,

    APPROX_QUANTILES(slots_used, 100)[OFFSET(50)]
        AS p50_slots_known_active_samples,

    APPROX_QUANTILES(slots_used, 100)[OFFSET(90)]
        AS p90_slots_known_active_samples,

    APPROX_QUANTILES(slots_used, 100)[OFFSET(95)]
        AS p95_slots_known_active_samples,

    APPROX_QUANTILES(slots_used, 100)[OFFSET(99)]
        AS p99_slots_known_active_samples,

    MAX(slots_used)
        AS peak_slots

FROM slot_usage_per_second

GROUP BY reservation_id;
```

The timeline view reports execution metrics at one-second granularity, making it more suitable for analyzing overlapping job activity.

The revised query labels its output as known active timeline samples and counts unknown slot rows/seconds; an unknown component makes that second unknown. It does not generate an idle-inclusive continuous series. Fill a missing second with zero only after verifying complete collection for the intended reservation scope and lifetime; otherwise mark it unknown. The job_creation_time lookback can omit older long-running jobs, so widen coverage when needed. Consumption under existing contention can understate unconstrained demand.

[data-warehouse-diagram:bq-reservations-timeline]

Additionally, historical consumption can underestimate actual demand when a workload was already constrained by insufficient slots.

### 9.5 Step 4: Analyze peak and percentile utilization

Suppose the results are:

| Metric  | ETL   | BI    | Data science |
| ------- | ----- | ----- | ------------ |
| Average | 650   | 220   | 180          |
| P50     | 500   | 200   | 50           |
| P90     | 1,200 | 400   | 600          |
| P95     | 1,600 | 550   | 900          |
| P99     | 2,200 | 800   | 1,400        |
| Maximum | 2,800 | 1,100 | 2,200        |

[data-warehouse-diagram:bq-reservations-percentiles]

The preceding percentile table is hypothetical, not the output of a measured reservation test. Its six values per workload should be interpreted with the stated observation coverage.

Based on these illustrative workload measurements, I might begin with:

| Reservation  | Baseline  | Maximum   | Reason                           |
| ------------ | --------- | --------- | -------------------------------- |
| ETL          | 800       | 3,000     | Sustained demand and large peaks |
| BI           | 500       | 1,200     | Low-latency requirements         |
| Data science | 100       | 2,000     | Highly variable demand           |
| **Total**    | **1,400** | **6,200** |                                  |

These are starting configurations that require performance testing, not universally optimal settings.

Notice that BI receives a baseline considerably higher than its median consumption. This is intentional because its latency SLA is stricter than that of exploratory data science.

### 9.6 Step 5: Size capacity based on pipeline SLAs

Suppose a daily ETL pipeline consumes:

```text
Total slot milliseconds: 10,800,000,000
Required completion time: 2 hours
```

Convert the workload to slot-hours:

**10,800,000,000 / 3,600,000 = 3,000 consumed slot-hours.**

The theoretical average slot requirement is:

**3,000 slot-hours / two hours = 1,500 theoretical average slots.**

Adding 25% headroom:

**1,500 × 1.25 = 1,875 slots before rounding.**

I might initially test approximately 1,900 slots.

[data-warehouse-diagram:bq-reservations-etl-sizing]

For three thousand slot-hours, a two-hour deadline, assumed hundred-percent effective utilization and twenty-five-percent headroom, the computed 1,875 slots rounds up to 1,900 in fifty-slot increments.

This is a capacity planning approximation, not a guaranteed performance forecast.

In practice, doubling slots does not necessarily halve execution time.

Some query execution stages cannot scale linearly because of data skew, shuffle bottlenecks, serial processing steps, limited parallelism, dependencies between stages and I/O constraints.

Therefore, the calculated capacity is a starting point for benchmarking.

### 9.7 Step 6: Size BI capacity based on concurrency

Suppose a company has 500 dashboard users.

Assume:

```text
Peak incoming query rate: 20 queries/second
Average query duration:   5 seconds
Average slots per query:  25
```

Using Little's Law:

**Concurrent queries ≈ arrival rate × representative execution duration under a stable workload.**

**20 queries/second × five seconds = 100 concurrent queries.**

Estimated computational demand:

**100 × twenty-five average slots/query = 2,500 slots.**

Adding 20% headroom:

**2,500 × 1.20 = 3,000 slots with twenty-percent headroom.**

I would test approximately 3,000 slots under this assumed workload.

This model assumes stable arrivals and that the query duration and average slot usage remain representative at the targeted concurrency. Real dashboard traffic can arrive in synchronized bursts, so load testing is necessary.

Also, 500 users do not necessarily mean 500 concurrent queries. One dashboard refresh may issue multiple SQL queries, while cached dashboards may issue fewer.

[data-warehouse-diagram:bq-reservations-bi-sizing]

## 10. How would you use the BigQuery Slot Estimator?

BigQuery provides a Slot Estimator to help administrators understand how reservation capacity influences workload performance.

It analyzes historical execution metrics and models the potential impact of different slot configurations.

### Implementation steps

1. Open the Google Cloud Console.
2. Navigate to BigQuery workload administration.
3. Open the Slot Estimator or capacity planning interface.
4. Select the administration project and location.
5. Select the reservation or applicable workload.
6. Analyze historical capacity and utilization.
7. Compare estimated performance at different slot configurations.
8. Validate the recommendation against workload SLAs and cost requirements.

Google recommends collecting at least seven days of workload history for meaningful reservation sizing analysis.

### Example of modeled capacity versus performance

The following supplied values are a hypothetical benchmark illustration, not a result observed from the Slot Estimator or this implementation:

[data-warehouse-diagram:bq-reservations-estimator]

| Capacity    | Pipeline duration |
| ----------- | ----------------- |
| 250 slots   | 115 minutes       |
| 500 slots   | 65 minutes        |
| 750 slots   | 46 minutes        |
| 1,000 slots | 36 minutes        |
| 1,500 slots | 28 minutes        |
| 2,000 slots | 25 minutes        |
| 3,000 slots | 23 minutes        |

If the SLA is 30 minutes, 1,500 slots might provide a reasonable balance between performance and cost, subject to sufficient headroom.

Increasing capacity from 1,500 to 3,000 slots doubles the available compute but improves pipeline duration by only five minutes.

This is an example of diminishing returns.

The goal is not to maximize slots. The goal is to achieve the required SLA at the lowest sustainable cost.

## 11. How would you determine whether a reservation is undersized?

High slot utilization alone does not mean a reservation is undersized.

A reservation running at 95% utilization while consistently meeting its SLAs may be sized efficiently.

I would look for a combination of symptoms.

| Symptom                             | Interpretation                                          |
| ----------------------------------- | ------------------------------------------------------- |
| Consistently high slot utilization  | Possible capacity pressure                              |
| Increasing job queue time           | Admission or capacity contention                        |
| Frequent autoscaling to maximum     | Maximum capacity may be too low                         |
| Increasing P95/P99 query latency    | Possible performance degradation                        |
| Persistent runnable work            | More work is ready than available resources can execute |
| Frequent reliance on borrowed slots | Baseline might be insufficient                          |
| ETL deadline violations             | Insufficient capacity or inefficient workload           |
| Low slot usage with slow execution  | Possible skew, serial stages or other bottlenecks       |

### Identifying slot contention using timeline metrics

```sql
SELECT
    project_id,
    job_id,
    reservation_id,

    COUNT(*) AS observed_seconds,
    COUNT(period_estimated_runnable_units) AS known_runnable_seconds,
    COUNTIF(period_estimated_runnable_units IS NULL) AS unknown_runnable_seconds,
    COUNTIF(period_slot_ms IS NULL) AS unknown_slot_rows,

    COUNTIF(
        period_estimated_runnable_units > 0
    ) AS contention_seconds,

    ROUND(
        100 * SAFE_DIVIDE(
            COUNTIF(
                period_estimated_runnable_units > 0
            ),
            COUNT(period_estimated_runnable_units)
        ),
        2
    ) AS contention_percentage,

    ROUND(
        SUM(period_slot_ms) / 1000.0,
        2
    ) AS consumed_slot_seconds

FROM
    `region-us`
    .INFORMATION_SCHEMA.JOBS_TIMELINE_BY_ORGANIZATION

WHERE
    period_start >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 1 DAY
    )
    AND job_creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 2 DAY
    )
    AND state = 'RUNNING'
    AND job_type = 'QUERY'
    AND COALESCE(statement_type, '') != 'SCRIPT'

GROUP BY
    project_id,
    job_id,
    reservation_id

ORDER BY
    contention_percentage DESC;
```

`period_estimated_runnable_units` indicates execution work that could be scheduled immediately during the observed period.

A sustained positive value suggests that additional available capacity might improve execution performance.

The revised contention query groups by project plus job and reservation, counts unknown runnable/slot observations, and divides by known runnable samples rather than treating null as no contention. Percentages describe observed RUNNING timeline samples in the selected lookback, not guaranteed full job lifetime. Correlate with actual reservation capacity and execution plans before buying more slots.

[data-warehouse-diagram:bq-reservations-contention]

### Example diagnosis

| Job               | Duration | Contention percentage | Diagnosis                                     |
| ----------------- | -------- | --------------------- | --------------------------------------------- |
| Customer MERGE    | 600 sec  | 85%                   | Strong indication of slot contention          |
| Sales aggregation | 300 sec  | 2%                    | Likely another execution bottleneck           |
| BI dashboard      | 15 sec   | 70%                   | Possible concurrent workload contention       |
| Risk calculation  | 900 sec  | 0%                    | Investigate plan, skew or limited parallelism |

For the customer MERGE, increasing available capacity may help.

For the risk calculation, adding slots may have little impact if a single execution stage limits parallelism.

## 12. How would you monitor reservations in production?

I would create separate operational and FinOps dashboards.

### 12.1 Capacity monitoring

[data-warehouse-diagram:bq-reservations-monitoring]

The hypothetical snapshot has baseline one thousand, configured maximum three thousand, current usage 2,850 (95%), P95 queue time 12.4 seconds, forty-two running queries, eighteen queued, two thousand autoscaling slots and no borrowed slots. No complete timestamped chart data was supplied.

### 12.2 Monitoring existing reservation configurations

```sql
SELECT
    reservation_name,
    edition,
    slot_capacity,
    ignore_idle_slots,
    autoscale.current_slots AS current_autoscale_slots,
    autoscale.max_slots AS maximum_autoscale_slots,
    max_slots,
    scaling_mode

FROM
    `enterprise-bq-admin.region-us`
    .INFORMATION_SCHEMA.RESERVATIONS;
```

This view exposes reservation configuration and current autoscaling information.

For predictable reservations, the total maximum and scaling mode should also be considered when interpreting the capacity.

### 12.3 Recommended alerting thresholds

| Metric                   | Example alert condition                             |
| ------------------------ | --------------------------------------------------- |
| Slot utilization         | Above 90% for 15 minutes, with contention           |
| Autoscaling saturation   | Maximum reached for 10 minutes                      |
| BI query latency         | P95 above 5 seconds                                 |
| Query queue time         | P95 above 10 seconds                                |
| ETL completion           | Pipeline exceeds its SLA                            |
| Query failure rate       | Above 2%                                            |
| Compute spending         | Above daily cost forecast by 20%                    |
| Borrowed slot dependency | Persistent borrowing in an SLA-critical reservation |
| Reservation routing      | Critical workload uses an unexpected reservation    |

These thresholds are illustrative. Production thresholds should reflect the organization's actual service-level objectives.

For monitoring, I would use BigQuery administrative resource charts, Cloud Monitoring, Cloud Logging, `INFORMATION_SCHEMA` views and Cloud Billing exports.

## 13. How would you choose between baseline slots, autoscaling slots and commitments?

Different workload patterns require different strategies.

### Workload A: Continuous and predictable

[data-warehouse-diagram:bq-reservations-continuous]

Example: A continuously running transaction processing and analytical platform.

Configuration:

```text
Baseline:   1,000 slots
Commitment: 1,000 slots
Maximum:    1,500 slots
```

A capacity commitment can provide cost savings because the baseline is consistently needed.

### Workload B: Scheduled and bursty

[data-warehouse-diagram:bq-reservations-scheduled]

Example: A large daily ETL pipeline that runs for a few hours.

Configuration:

```text
Baseline:   100 slots
Commitment: Optional
Maximum:    3,000 slots
```

Autoscaling avoids paying continuously for peak capacity that is only needed during scheduled processing windows.

For strict completion deadlines, I would test whether the required autoscaling capacity is consistently available.

### Workload C: Unpredictable exploratory analytics

[data-warehouse-diagram:bq-reservations-exploratory]

Example: Data scientists occasionally executing large exploratory queries.

Configuration:

```text
Baseline:   0 slots
Commitment: None
Maximum:    2,000 slots
```

Alternatively, on-demand pricing may be more economical if queries are sufficiently infrequent and scan relatively small amounts of data.

### Decision matrix

| Workload             | Baseline strategy  | Autoscaling         | Commitment             |
| -------------------- | ------------------ | ------------------- | ---------------------- |
| Continuous ETL       | High               | Moderate            | Consider               |
| Nightly ETL          | Low to moderate    | High                | Possibly partial       |
| Business-critical BI | Moderate to high   | Moderate            | Consider               |
| Ad hoc analytics     | Zero or low        | High                | Usually unnecessary    |
| Development          | Zero or low        | Limited             | Usually unnecessary    |
| Regulatory reporting | Sufficient for SLA | Additional headroom | Depends on frequency   |
| Data science         | Low                | High                | Depends on utilization |

## 14. How would you optimize capacity commitment costs?

The decision to purchase commitments should be based on sustained baseline requirements, not the highest observed peak.

Suppose the company has the following baseline allocation:

| Reservation     | Baseline  |
| --------------- | --------- |
| ETL             | 800       |
| BI              | 500       |
| Risk management | 400       |
| Development     | 100       |
| **Total**       | **1,800** |

However, after reviewing seasonal demand, the organization expects only 1,500 slots to remain necessary throughout the entire commitment term.

I would consider committing to 1,500 slots rather than all 1,800.

```text
Committed slots:            1,500
Uncommitted baseline:         300
Additional autoscaling: As needed
```

The remaining baseline and autoscaling capacity can use pay-as-you-go pricing.

### Illustrative monthly cost calculation

Assume:

```text
Pay-as-you-go rate:        $0.060 per slot-hour
Assumed committed rate:    $0.048 per slot-hour
Committed slots:           1,500
Uncommitted baseline:        300
Hours per month:             730
```

Committed baseline cost:

**1,500 × 730 × $0.048 = $52,560.**

Uncommitted baseline cost:

**300 × 730 × $0.060 = $13,140.**

[data-warehouse-diagram:bq-reservations-commitment-cost]

The assumed constant-baseline model is $78,840 per 730-hour month without commitment versus $65,700 with partial commitment, saving $13,140/month. Multiplying by twelve gives $157,680 annualized under the same monthly convention. Rates are hypothetical and exclude autoscaling, storage and other charges.

An important distinction is that capacity commitment discounts cover eligible baseline capacity, not autoscaling capacity.

Unused committed capacity can remain available for eligible idle sharing, but the commercial commitment remains payable throughout its term.

## 15. Production troubleshooting scenarios

### Scenario 1: BI dashboards become slow whenever ETL runs

**Possible cause:** ETL and BI are using the same reservation or BI depends excessively on idle slots from ETL.

**Investigation:** Check reservation IDs, concurrent slot utilization, queue times and runnable execution units.

**Solution:** Create separate reservations, increase the BI baseline where justified, configure workload-specific autoscaling and optimize heavy ETL queries.

### Scenario 2: A reservation has 1,000 slots, but monitoring shows 1,600 slots being used

**Possible cause:** The reservation is using additional autoscaling or borrowed idle capacity.

For example:

```text
Baseline:    1,000
Borrowed:      400
Autoscaled:    200
Total:       1,600
```

**Solution:** This may be expected behavior. If total compute consumption must remain within a specific boundary, use an appropriate predictable reservation configuration.

### Scenario 3: The reservation reaches its maximum, but queries do not fail

**Explanation:** BigQuery can distribute available capacity across existing queries and queue execution work or newly submitted queries.

Running out of additional slots generally causes performance degradation before it causes failures.

Queries can eventually fail because of timeouts, queue limits or other resource constraints.

**Solution:** Increase the maximum if necessary, optimize SQL, reduce concurrent ETL activity and adjust workload scheduling.

### Scenario 4: A project unexpectedly incurs on-demand charges

**Possible causes:** Incorrect execution project, missing reservation assignment, incorrect job type, assignment propagation delay, regional mismatch or explicit reservation override.

**Investigation:**

```sql
SELECT
    project_id,
    reservation_id,
    state,
    COUNT(*) AS jobs,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_byte_jobs,
    SUM(total_bytes_billed) AS bytes_billed
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_ORGANIZATION
WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 1 DAY
    )
    AND job_type = 'QUERY'
    AND COALESCE(statement_type, '') != 'SCRIPT'
GROUP BY
    project_id,
    reservation_id,
    state;
```

A missing reservation ID is an investigation clue, not proof of a particular billed SKU. The revised query groups job states and exposes unknown byte metrics; compare scoped jobs, assignment propagation, overrides and actual Cloud Billing.

**Solution:** Correct the assignment, execution project or location. Remember that US and EU reservation assignments are independent.

### Scenario 5: Increasing the reservation from 1,000 to 2,000 slots does not improve performance

**Possible causes:** Data skew, limited execution parallelism, excessive shuffle, high-cardinality joins, inefficient SQL, serial pipeline dependencies or other bottlenecks.

**Solution:** Examine execution graphs and stage-level metrics before purchasing more capacity.

More compute resources cannot fix every architectural problem.

### Scenario 6: Development jobs stop progressing during production processing

**Possible cause:** Development is configured as an idle-only reservation with zero baseline capacity.

When production reservations reclaim their slots, development no longer has sufficient computational resources.

**Solution:** Provide development with a small baseline, configure limited autoscaling or use on-demand pricing for appropriate exploratory workloads.

### Scenario 7: Autoscaling charges are unexpectedly high despite low average utilization

**Possible cause:** Short, repeated bursts trigger standard autoscaling retention windows.

**Solution:** Examine autoscaled capacity timelines rather than relying on query-level slot consumption. Consider fluid scaling, workload consolidation, improved scheduling and a more economical baseline where sustained demand justifies it.

## 16. BigQuery reservation management best practices

| Best practice                                      | Reason                                                    |
| -------------------------------------------------- | --------------------------------------------------------- |
| Separate execution projects                        | Enables consistent workload routing                       |
| Separate ETL and BI reservations                   | Protects latency-sensitive applications                   |
| Allocate baseline capacity for critical SLAs       | Reduces reliance on unpredictable capacity                |
| Use autoscaling for temporary peaks                | Avoids paying continuously for peak resources             |
| Purchase commitments for sustained demand          | Reduces long-term compute costs                           |
| Share idle capacity when appropriate               | Improves resource utilization                             |
| Use predictable reservations for bounded capacity  | Controls total slot consumption                           |
| Use folder-level assignments                       | Simplifies departmental administration                    |
| Apply project-level scheduling caps                | Prevents individual projects from dominating shared pools |
| Restrict reservation overrides                     | Prevents workload isolation bypass                        |
| Monitor queue time and contention                  | Identifies genuine capacity shortages                     |
| Optimize SQL before adding capacity                | Prevents unnecessary spending                             |
| Benchmark against actual SLAs                      | Avoids theoretical sizing mistakes                        |
| Review capacity regularly                          | Accounts for workload growth and seasonal changes         |
| Manage reservations through infrastructure as code | Supports reproducibility and governance                   |

## 17. BigQuery reservations versus Redshift WLM and Snowflake virtual warehouses

| Feature                        | BigQuery                                | Amazon Redshift                                 | Snowflake                                           |
| ------------------------------ | --------------------------------------- | ----------------------------------------------- | --------------------------------------------------- |
| Compute abstraction            | Slots                                   | Nodes or RPUs                                   | Virtual warehouses                                  |
| Workload management            | Reservations and assignments            | WLM and compute scaling                         | Separate warehouses                                 |
| Workload isolation             | Separate slot pools                     | WLM queues or separate compute resources        | Separate virtual warehouses                         |
| Compute scaling                | Slot autoscaling                        | Resize, serverless scaling, concurrency scaling | Warehouse resizing and multi-cluster warehouses     |
| Idle resource sharing          | Supported between eligible reservations | Shared cluster resources through WLM            | Separate warehouses generally do not borrow compute |
| Storage and compute separation | Native                                  | RA3/RG and Serverless                           | Native                                              |
| Compute capacity unit          | Slots                                   | Nodes/RPUs                                      | Warehouse sizes and credits                         |
| Long-term cost optimization    | Capacity commitments                    | Reserved nodes and other pricing options        | Contracted capacity                                 |

BigQuery reservations are conceptually similar to Snowflake virtual warehouses in terms of separating workloads that access shared storage.

However, BigQuery provides a slot-based scheduling model with eligible idle capacity sharing between reservations, which is an important architectural distinction.

The examples describe proposed configurations and hypothetical capacity/cost models. Local validation does not create reservations, enforce scheduling/IAM, run a cloud pipeline, prove routing or measure a production SLA. Benchmark and reconcile the actual assignment, edition, location, capacity and billing boundaries.

## 18. Interview-ready answer

BigQuery slot reservations are logical pools of computational resources that allow administrators to manage capacity, isolate workloads and control compute spending. Reservations are configured with baseline slots, autoscaling limits, edition-specific capabilities and idle slot sharing behavior.

Capacity commitments are optional commercial agreements that reduce the cost of eligible, consistently required baseline capacity. Assignments associate projects, folders, organizations or supported principals with reservations, determining which compute pool executes their jobs.

When a workload requires additional resources, BigQuery generally consumes baseline slots first, then eligible idle capacity, and finally autoscaling slots. If demand exceeds available capacity, BigQuery distributes resources using fair scheduling and queues additional execution work.

For production architecture, I would create separate reservations and execution projects for ETL, BI, data science and other workloads. This prevents heavy transformations from affecting business-critical dashboards. For department-level isolation, I would use folder-level assignments, project-level overrides, project scheduling caps, IAM controls and departmental cost attribution.

To size reservations, I would analyze historical slot milliseconds, concurrent slot consumption, P95 and P99 utilization, queue times, runnable execution units and workload SLAs. I would use the BigQuery Slot Estimator, benchmark different capacity configurations and continuously monitor both performance and cost.

**The fundamental design principle is to allocate sufficient baseline capacity for predictable and SLA-critical workloads, use autoscaling for temporary peaks, and share idle resources wherever doing so does not compromise operational requirements.**
