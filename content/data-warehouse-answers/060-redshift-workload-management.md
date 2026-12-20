# How does Workload Management (WLM) work in Redshift?

WLM classifies and admits queries, manages available resources and governs workloads sharing a warehouse. This answer covers automatic/manual modes, queues, memory, priorities, ETL/BI isolation, starvation prevention, scaling and production monitoring.

## 1. What is Workload Management in Redshift?

Workload Management (WLM) is Amazon Redshift's mechanism for managing concurrent queries, allocating memory, controlling query admission, prioritizing workloads, and preventing resource-intensive queries from negatively affecting other workloads.

In a production data warehouse, multiple applications and users access Redshift simultaneously.

For example:

| Workload              | Example                                   | Requirement                   |
| --------------------- | ----------------------------------------- | ----------------------------- |
| ETL                   | Loading and transforming 500 GB of data   | High throughput and memory    |
| BI dashboards         | Revenue and financial reporting           | Low latency                   |
| Ad hoc analytics      | Exploratory SQL queries                   | Flexible execution            |
| Data science          | Complex aggregations over historical data | High compute capacity         |
| Operational reporting | Customer-facing reports                   | Predictable response time     |
| Maintenance           | Table maintenance operations              | Minimal production disruption |

Without effective workload management, a large ETL query could consume significant memory and CPU resources, resulting in slow dashboards, disk spilling, and increased query waiting times.

WLM addresses this problem through:

- Query classification and routing.
- Query queues and admission control.
- Memory allocation.
- Concurrency management.
- Query prioritization.
- Query monitoring rules (QMR).
- Short Query Acceleration (SQA).
- Integration with concurrency scaling.

The primary objective is to **maximize overall warehouse throughput while meeting the performance requirements and SLAs of different workloads.**

## 2. How does WLM work internally?

[data-warehouse-diagram:rs-wlm-architecture]

When a user submits a query, the following happens:

1. Redshift receives the SQL statement.
2. WLM classifies the query based on configured routing rules.
3. The query is assigned to an appropriate service class or queue.
4. WLM determines whether sufficient execution resources are available.
5. If resources are unavailable, the query may wait in the queue.
6. Once admitted, the query executes across compute nodes and slices.
7. WLM monitors resource consumption and execution metrics.
8. Depending on configured monitoring rules, Redshift can log, reprioritize, or abort problematic queries.
9. Resources are released when the query completes.

An important distinction is that **a WLM queue is a logical workload-management boundary, not a dedicated group of physical compute nodes.**

## 3. Automatic WLM vs Manual WLM

Amazon Redshift supports two WLM modes for provisioned clusters. AWS recommends Automatic WLM for most production workloads.

### 3.1 Automatic Workload Management

Automatic WLM dynamically determines how much memory each query requires and how many queries should execute concurrently.

It considers factors such as query complexity, estimated resource requirements, current workloads and configured priorities.

Suppose the following queries arrive simultaneously.

| Query | Operation                          | Resource requirement |
| ----- | ---------------------------------- | -------------------- |
| Q1    | Simple aggregation                 | Low                  |
| Q2    | Dashboard report                   | Low                  |
| Q3    | Join between two large fact tables | Very high            |
| Q4    | Historical data transformation     | High                 |
| Q5    | Filtered table scan                | Low                  |

Instead of assigning equal memory to every query, Automatic WLM makes resource allocation and admission decisions based on the workload.

### Illustrative automatic memory allocation

[data-warehouse-diagram:rs-wlm-auto-memory]

Chosen shares **8% + 7% + 45% + 35% + 5% = 100%** for Q1 through Q5. These illustrate unequal needs; they are not configured Automatic-WLM percentages or an observed allocation.

When many lightweight queries arrive, Redshift can increase concurrency. When several memory-intensive queries arrive, it can reduce concurrency so that individual queries receive sufficient resources.

Automatic WLM uses machine learning to assist with workload resource management. Provisioned clusters support up to eight user-configurable automatic WLM queues.

**Advantages:**

- Dynamic memory allocation.
- Adaptive query concurrency.
- Better utilization under changing workload patterns.
- Support for query priorities.
- Reduced administrative overhead.
- Better handling of mixed analytical workloads.

**Limitations:**

- No direct configuration of fixed memory percentages per queue.
- No direct control over the number of concurrent queries per queue.
- Does not provide dedicated physical compute isolation.
- Cannot compensate for every poorly written query or inefficient data model.

### 3.2 Manual Workload Management

Manual WLM allows administrators to explicitly configure the amount of memory and number of execution slots assigned to each queue.

Consider a Redshift cluster with a hypothetical 200 GB of WLM-managed query memory.

| Queue     | Memory allocation | Available memory | Query slots | Memory per slot |
| --------- | ----------------- | ---------------- | ----------- | --------------- |
| ETL       | 50%               | 100 GB           | 2           | 50 GB           |
| BI        | 30%               | 60 GB            | 6           | 10 GB           |
| Ad hoc    | 15%               | 30 GB            | 3           | 10 GB           |
| Default   | 5%                | 10 GB            | 2           | 5 GB            |
| **Total** | **100%**          | **200 GB**       | **13**      | —               |

### Manual WLM memory distribution

[data-warehouse-diagram:rs-wlm-manual-memory]

The aggregate illustration allocates **100 + 60 + 30 + ten = 200 GB** across **two + six + three + two = 13 slots**. Actual memory is managed per node/slice with additional engine/system constraints.

If three ETL queries arrive:

- Query 1 occupies the first slot.
- Query 2 occupies the second slot.
- Query 3 waits until sufficient slots become available.

Meanwhile, BI queries can continue executing using their assigned queue capacity, although they still compete for shared CPU, I/O and network resources.

The main drawback is that fixed allocations may become inefficient when workload demand changes throughout the day.

For example, the ETL queue may have significant unused allocated memory during business hours while the BI queue experiences heavy demand.

Administrators can also leave some memory unallocated, allowing Redshift to manage that portion dynamically. AWS recommends configuring manual WLM with a total of 15 or fewer query slots in most cases, even though higher limits are supported.

### 3.3 Detailed comparison

| Feature                     | Automatic WLM            | Manual WLM                         |
| --------------------------- | ------------------------ | ---------------------------------- |
| Memory allocation           | Dynamic                  | Administrator-defined              |
| Query concurrency           | Adaptive                 | Configured slots                   |
| Query priorities            | Supported                | Not supported                      |
| Query routing               | Supported                | Supported                          |
| Query monitoring rules      | Supported                | Supported                          |
| Queue hopping               | Not supported            | Supported                          |
| Short Query Acceleration    | Supported                | Supported                          |
| Concurrency scaling         | Supported                | Supported                          |
| Administrative overhead     | Lower                    | Higher                             |
| Workload adaptability       | High                     | Limited                            |
| Explicit memory reservation | No                       | Yes                                |
| Best suited for             | Dynamic, mixed workloads | Specialized, predictable workloads |
| AWS recommendation          | Preferred in most cases  | Specific use cases                 |

**My production approach:** Start with Automatic WLM. Consider Manual WLM only when benchmarking demonstrates a clear requirement for explicit memory allocation or fixed concurrency.

## 4. How do query queues work?

A query queue is a logical collection of queries governed by a particular workload configuration.

Internally, Redshift uses service classes to represent WLM queues and internal workloads.

### 4.1 Query classification

Redshift can route queries based on database user groups, database roles and session query-group labels.

Suppose an organization has the following groups:

| Database group  | WLM queue     |
| --------------- | ------------- |
| `etl_users`     | ETL queue     |
| `bi_users`      | BI queue      |
| `analyst_users` | Ad hoc queue  |
| Unmatched users | Default queue |

Create database groups:

```sql
CREATE GROUP etl_users;
CREATE GROUP bi_users;
CREATE GROUP analyst_users;
```

Assign existing database users to the appropriate group:

```sql
ALTER GROUP etl_users
ADD USER airflow_service;

ALTER GROUP bi_users
ADD USER tableau_service;

ALTER GROUP analyst_users
ADD USER analyst_01;
```

The groups must then be mapped to the corresponding queues in the WLM configuration.

Database roles can also be used for classification in a role-based access control environment.

### 4.2 Query group-based routing

An application can assign a query-group label at the session level.

```sql
SET query_group TO 'etl_batch';

INSERT INTO fact_sales
SELECT *
FROM staging_sales;

RESET query_group;
```

For BI reporting:

```sql
SET query_group TO 'bi_reporting';

SELECT
    region,
    SUM(sales_amount) AS total_sales
FROM fact_sales
GROUP BY region;

RESET query_group;
```

If the WLM configuration contains matching query-group definitions, Redshift routes the queries accordingly.

An Airflow job could set the label before executing transformation SQL, while a BI application's database connection could use a reporting label.

### 4.3 Queue assignment order

When multiple queues match a query, Redshift generally assigns it to the first matching queue in the configured order. If no user-defined queue matches, it uses the default queue. Special system and superuser routing rules also exist.

For example:

[data-warehouse-diagram:rs-wlm-routing]

**Production consideration:** Query-group labels should not be treated as security boundaries. Use database permissions for authorization and restrict access to privileged service accounts. Otherwise, users may be able to label their workloads to obtain more favorable routing.

### 4.4 What happens when a queue is full?

Suppose a manual WLM queue has three execution slots and receives five queries, each requesting one slot.

### Query execution and waiting

[data-warehouse-diagram:rs-wlm-queue-full]

Three manual slots receiving five one-slot requests can admit three and leave two waiting. This is a chosen manual configuration; Automatic WLM has adaptive admission instead.

When an executing query finishes, another eligible query can be admitted.

With Automatic WLM, there is no administrator-defined fixed slot count. Redshift determines admission capacity dynamically.

If concurrency scaling is enabled and the waiting query is eligible, Redshift can also execute it on additional scaling compute.

## 5. How are memory and compute resources allocated?

### 5.1 Manual WLM memory allocation

The approximate memory available per slot is:

**Modeled memory per slot = WLM-managed memory × queue fraction ÷ configured slots.**

Where:

- WLM-managed memory is the illustrative available query-memory pool.
- Queue fraction is the configured share in this Manual-WLM model.
- Slot count is the configured Manual-WLM queue concurrency.

Consider an ETL queue with 100 GB of allocated memory and five execution slots.

**100 GB ÷ five slots = 20 GB per slot.**

Suppose a query needs considerably more memory to perform a large hash join. The available memory may be insufficient, causing intermediate data to spill to disk.

One solution in Manual WLM is to reduce concurrency, thereby increasing memory per query.

[data-warehouse-diagram:rs-wlm-slot-memory]

For the independent **200-GB managed-memory × 50% queue share / five slots = 20 GB/slot** illustration, a one-slot query has a modeled 20 GB allocation and four remaining slots. This does not reserve a physical node or CPU core.

Notice that increasing concurrency without increasing memory reduces the amount of memory available per slot.

This is why higher concurrency does not necessarily improve overall performance.

### 5.2 Allocating multiple slots to one query

[data-warehouse-diagram:rs-wlm-multi-slot]

In Manual WLM, a session can temporarily request multiple execution slots using `wlm_query_slot_count`.

```sql
SET wlm_query_slot_count TO 3;

CREATE TABLE aggregated_sales AS
SELECT
    customer_id,
    SUM(sales_amount) AS total_sales
FROM fact_sales
GROUP BY customer_id;

RESET wlm_query_slot_count;
```

Suppose the queue has five slots and 100 GB of memory.

| Requested slots | Approximate query memory | Remaining slots |
| --------------- | ------------------------ | --------------- |
| 1               | 20 GB                    | 4               |
| 2               | 40 GB                    | 3               |
| 3               | 60 GB                    | 2               |
| 4               | 80 GB                    | 1               |
| 5               | 100 GB                   | 0               |

The query requesting three slots can receive a larger memory allocation, potentially reducing disk spilling.

However, it must wait until three slots are available. Other queries have fewer opportunities to execute concurrently.

This parameter is used for Manual WLM, not Automatic WLM. A request exceeding the configured queue capacity fails.

### 5.3 Automatic WLM memory allocation

Automatic WLM handles this problem without requiring administrators to calculate slots manually.

It may:

- Admit fewer memory-intensive queries simultaneously.
- Admit more lightweight queries simultaneously.
- Allocate different amounts of memory to different queries.
- Queue queries when resource demand exceeds available capacity.
- Consider workload priority when distributing resources.

This is particularly useful when ETL pipelines perform unpredictable combinations of joins, aggregations, sorting, CDC processing and `MERGE` operations.

### 5.4 CPU, network and disk resources

Memory is only one component of workload performance.

| Resource           | Example contention                          |
| ------------------ | ------------------------------------------- |
| CPU                | Multiple complex aggregations               |
| Memory             | Large hash joins and sorting                |
| Network            | Redistribution between compute nodes        |
| Disk I/O           | Intermediate query results spilling to disk |
| Storage throughput | Concurrent large table scans                |
| Locks              | Conflicting writes to the same table        |

WLM influences resource allocation and execution concurrency, but it does not dedicate a specific CPU core, disk or compute node to each queue.

Even a queue with substantial memory allocation can experience slow execution because of network contention, data skew, storage bottlenecks or locking.

## 6. How do query priorities affect execution?

Query priority is a feature of Automatic WLM that allows administrators to express the relative importance of different workloads.

### 6.1 Available priority levels

[data-warehouse-diagram:rs-wlm-priorities]

The five standard queue priorities are `HIGHEST`, `HIGH`, `NORMAL`, `LOW` and `LOWEST`.

A special `CRITICAL` priority is available to superusers through supported priority-management mechanisms. It is not a normal configurable queue priority.

### 6.2 Example

Suppose a cluster is executing these workloads:

| Query | Operation                       | Priority |
| ----- | ------------------------------- | -------- |
| Q1    | Financial reporting             | High     |
| Q2    | Customer dashboard              | High     |
| Q3    | Hourly CDC transformation       | Normal   |
| Q4    | Historical exploratory analysis | Low      |
| Q5    | Non-urgent backfill             | Lowest   |

When resources become constrained, Redshift gives preferential treatment to higher-priority workloads.

A high-priority workload can receive greater preference in resource allocation and scheduling. Lower-priority workloads may experience slower execution or longer queue times.

However:

- Higher priority does not guarantee a specific response time.
- Higher priority does not guarantee completion before every lower-priority query.
- Higher priority does not automatically cancel lower-priority queries.
- Higher priority cannot bypass database locks.
- Priority is not a fixed percentage of cluster capacity.

### 6.3 Dynamic priority adjustment

Using Query Monitoring Rules, Automatic WLM can change the priority of a running query based on its observed behavior.

For example, a BI query may initially receive `HIGH` priority. If it runs for more than five minutes, it may be inappropriate for an interactive dashboard workload.

An administrator can define a rule to reduce its priority.

```json
{
  "rule_name": "demote_long_bi_query",
  "predicate": [
    {
      "metric_name": "query_execution_time",
      "operator": ">",
      "value": 300
    }
  ],
  "action": "change_query_priority",
  "value": "low"
}
```

The query can continue executing at a lower priority, reducing its impact on other business-critical queries.

## 7. How would you isolate ETL, BI and ad hoc workloads?

Consider an enterprise data warehouse with the following requirements:

- 20 TB of historical data.
- 500 concurrent business users during peak hours.
- Hourly CDC and ETL pipelines orchestrated through Airflow.
- Power BI and Tableau dashboards.
- Data analysts performing historical analysis.
- Weekly and monthly historical backfills.

The objective is to ensure that heavy analytical workloads do not affect dashboard performance or data freshness.

### 7.1 Define workload-specific SLAs

Before configuring WLM, understand the business requirements.

| Workload                | Target SLA                 | Priority |
| ----------------------- | -------------------------- | -------- |
| Customer-facing reports | Under 3 seconds            | Highest  |
| Business dashboards     | Under 10 seconds           | High     |
| Critical CDC pipelines  | Complete within 15 minutes | High     |
| Regular ETL             | Complete within 30 minutes | Normal   |
| Ad hoc analytics        | Complete within 5 minutes  | Low      |
| Historical backfills    | Complete within 12 hours   | Lowest   |

These are illustrative business targets, not guarantees provided by Redshift.

### 7.2 Design the WLM queues

I would initially configure five Automatic WLM queues.

### Enterprise WLM architecture

[data-warehouse-diagram:rs-wlm-enterprise]

### 7.3 Example Automatic WLM configuration

[data-warehouse-diagram:rs-wlm-configuration]

Redshift stores provisioned WLM configuration in the `wlm_json_configuration` parameter of a cluster parameter group.

```json
[
  {
    "name": "critical_etl",
    "user_group": ["etl_users"],
    "query_group": ["etl_batch"],
    "queue_type": "auto",
    "priority": "high",
    "concurrency_scaling": "off"
  },
  {
    "name": "business_intelligence",
    "user_group": ["bi_users"],
    "query_group": ["bi_reporting"],
    "queue_type": "auto",
    "priority": "high",
    "concurrency_scaling": "auto",
    "rules": [
      {
        "rule_name": "demote_long_bi_query",
        "predicate": [
          {
            "metric_name": "query_execution_time",
            "operator": ">",
            "value": 120
          }
        ],
        "action": "change_query_priority",
        "value": "normal"
      }
    ]
  },
  {
    "name": "historical_backfill",
    "user_group": ["backfill_users"],
    "query_group": ["backfill"],
    "queue_type": "auto",
    "priority": "lowest",
    "concurrency_scaling": "off"
  },
  {
    "name": "ad_hoc_analytics",
    "user_group": ["analyst_users"],
    "query_group": ["ad_hoc"],
    "queue_type": "auto",
    "priority": "low",
    "concurrency_scaling": "off",
    "rules": [
      {
        "rule_name": "abort_long_ad_hoc",
        "predicate": [
          {
            "metric_name": "query_execution_time",
            "operator": ">",
            "value": 900
          }
        ],
        "action": "abort"
      }
    ]
  },
  {
    "name": "default",
    "queue_type": "auto",
    "priority": "normal",
    "auto_wlm": true
  },
  {
    "short_query_queue": true,
    "max_execution_time": 0
  }
]
```

The important design decisions here are:

| Configuration                  | Reason                            |
| ------------------------------ | --------------------------------- |
| Critical ETL at high priority  | Protect data freshness            |
| BI at high priority            | Protect dashboard latency         |
| BI concurrency scaling enabled | Handle unpredictable demand       |
| Backfill at lowest priority    | Minimize disruption               |
| Ad hoc execution limit         | Prevent runaway queries           |
| Dynamic SQA threshold          | Accelerate eligible short queries |
| Default queue                  | Handle unclassified workloads     |

This complete JSON is an independent starting configuration, not a deployed setting. Create the named database identities/groups/roles first and validate overlapping routing matches, default handling and the exact parameter schema. The earlier standalone rule demotes after 300 seconds to low; this full configuration deliberately uses a different 120-second-to-normal BI rule. Use one reviewed version. [WLM JSON properties](https://docs.aws.amazon.com/redshift/latest/mgmt/workload-mgmt-config.html).

### 7.4 Implementation through the AWS Console

1. Open the Amazon Redshift console.
2. Navigate to Configurations and Workload Management.
3. Create or select a custom parameter group.
4. Enable Automatic WLM.
5. Configure workload-specific queues.
6. Assign database groups, roles or query groups.
7. Configure priorities.
8. Enable concurrency scaling where appropriate.
9. Configure Query Monitoring Rules.
10. Enable Short Query Acceleration.
11. Associate the parameter group with the cluster.
12. Validate queue assignment and query performance.

### 7.5 Implementation using AWS CLI

The snippets assume the named local/external source objects, existing SQL users and appropriate administrators. They do not create the complete warehouse or apply any AWS setting here. The append INSERT is illustrative, not an idempotent production load.

Store the reviewed WLM configuration in `wlm.json`.

Generate the parameter structure:

```python
import json

with open("wlm.json", encoding="utf-8") as source:
    wlm_config = json.load(source)

parameters = [
    {
        "ParameterName": "wlm_json_configuration",
        "ParameterValue": json.dumps(wlm_config)
    }
]

with open("parameters.json", "w", encoding="utf-8") as destination:
    json.dump(parameters, destination, indent=2)
```

Apply the configuration to an existing custom parameter group:

```bash
aws redshift modify-cluster-parameter-group \
  --parameter-group-name production-wlm \
  --parameters file://parameters.json
```

Associate the parameter group with the cluster if necessary:

```bash
aws redshift modify-cluster \
  --cluster-identifier production-redshift \
  --cluster-parameter-group-name production-wlm
```

**Production consideration:** Switching between Automatic and Manual WLM requires a cluster reboot. Changing the associated parameter group can also require a reboot. Many individual WLM changes, including monitoring rules, can be applied dynamically. Check the parameter application status before making production changes.

In an enterprise environment, I would manage this configuration through Terraform or CloudFormation and version-control all changes.

## 8. What is Short Query Acceleration (SQA)?

Short Query Acceleration prevents lightweight queries from unnecessarily waiting behind long-running queries.

Consider the following workload:

| Query                        | Expected execution time |
| ---------------------------- | ----------------------- |
| Q1 — ETL transformation      | 10 minutes              |
| Q2 — Historical aggregation  | 8 minutes               |
| Q3 — Complex fact table join | 5 minutes               |
| Q4 — Dashboard query         | 2 seconds               |
| Q5 — Lookup query            | 1 second                |

If the regular execution capacity is occupied by Q1, Q2 and Q3, the two lightweight queries may experience unnecessary delays.

SQA identifies eligible queries predicted to finish quickly and schedules them in a dedicated execution space.

[data-warehouse-diagram:rs-wlm-sqa]

The displayed long requests are ten, eight and five minutes; short requests are two and one seconds. Dedicated SQA space can accelerate eligible waiting short queries on the existing cluster, without promising an exact timeline or extra physical nodes.

### 8.1 How does SQA work internally?

Redshift uses a prediction mechanism to estimate whether an eligible query will complete within the SQA runtime threshold.

If it qualifies, the query can be accelerated instead of waiting in its regular queue.

Administrators can configure a fixed threshold between 1 and 20 seconds or allow Redshift to determine the threshold dynamically.

SQA uses service class `14` in provisioned Redshift.

### 8.2 SQA vs Automatic WLM

| Feature            | SQA                          | Automatic WLM                 |
| ------------------ | ---------------------------- | ----------------------------- |
| Primary purpose    | Accelerate short queries     | Manage overall workloads      |
| Memory management  | Dedicated acceleration space | Adaptive query allocation     |
| Query selection    | Predicted execution duration | Resource needs and priorities |
| Scope              | Eligible lightweight queries | General workloads             |
| Adds compute nodes | No                           | No, not by itself             |

SQA and Automatic WLM complement each other.

**Important:** A simple-looking SQL statement is not necessarily a short query.

```sql
SELECT COUNT(*)
FROM fact_transactions;
```

Although this statement is syntactically simple, it may need to process billions of records. SQA eligibility depends on predicted execution behavior, not SQL length.

## 9. How does concurrency scaling work with WLM?

Concurrency scaling allows Redshift to provision additional temporary compute capacity to handle concurrent workloads.

Suppose a provisioned Redshift cluster can efficiently execute 30 queries concurrently, but 100 dashboard queries arrive during peak business hours.

Without additional capacity, many queries may have to wait.

With concurrency scaling enabled on the BI queue, eligible overflow queries can execute on additional scaling clusters.

[data-warehouse-diagram:rs-wlm-scaling]

The chosen workload split is **30 main + 35 scaling cluster one + 35 scaling cluster two = 100 queries**. These different counts are schematic allocations, not fixed capacities or an eligibility guarantee.

Concurrency scaling supports eligible read queries and certain write operations, subject to Redshift's eligibility requirements.

### 9.1 When should concurrency scaling be enabled?

It is particularly useful for unpredictable dashboard traffic, peak-hour reporting, temporary concurrency spikes and business workloads with strict response-time requirements.

I would avoid enabling it indiscriminately for every low-priority workload because additional scaling compute can incur charges after available free usage credits are exhausted.

### 9.2 Concurrency scaling vs cluster resizing

| Feature                     | Concurrency scaling               | Cluster resizing                    |
| --------------------------- | --------------------------------- | ----------------------------------- |
| Purpose                     | Handle concurrent workloads       | Increase baseline capacity          |
| Compute capacity            | Temporary                         | Persistent until resized again      |
| Best for                    | Traffic spikes                    | Sustained resource demand           |
| Improves single heavy query | Generally not its primary purpose | Potentially                         |
| Cost                        | Usage-based beyond credits        | Ongoing cluster capacity cost       |
| Trigger                     | Workload demand                   | Administrative or scheduled scaling |

If one query itself takes 45 minutes because of an inefficient join, concurrency scaling is unlikely to address the root cause.

If 100 individually efficient queries are waiting because the main cluster is busy, concurrency scaling is much more appropriate.

## 10. What are Query Monitoring Rules (QMR)?

[data-warehouse-diagram:rs-wlm-qmr]

Query Monitoring Rules allow Redshift to monitor query behavior and automatically take action when configured thresholds are exceeded.

They are particularly important for preventing runaway queries from consuming excessive resources.

### 10.1 Important QMR metrics

| Metric                       | Purpose                              |
| ---------------------------- | ------------------------------------ |
| `query_execution_time`       | Time spent executing                 |
| `query_queue_time`           | Time spent waiting                   |
| `query_cpu_time`             | CPU consumption                      |
| `query_cpu_usage_percent`    | CPU utilization                      |
| `query_temp_blocks_to_disk`  | Intermediate results spilled to disk |
| `query_blocks_read`          | Blocks scanned                       |
| `scan_row_count`             | Rows processed by scans              |
| `join_row_count`             | Rows processed by joins              |
| `nested_loop_join_row_count` | Expensive nested-loop activity       |
| `cpu_skew`                   | Uneven CPU consumption across slices |
| `io_skew`                    | Uneven I/O across slices             |

### 10.2 Supported actions

| Action                        | Automatic WLM | Manual WLM |
| ----------------------------- | ------------- | ---------- |
| Log                           | Yes           | Yes        |
| Abort                         | Yes           | Yes        |
| Hop to another matching queue | No            | Yes        |
| Change query priority         | Yes           | No         |

QMRs are periodically evaluated rather than continuously enforcing an exact instantaneous resource limit. The abort action also has limitations, including exceptions for `COPY` and certain maintenance operations in provisioned Redshift.

### 10.3 Rule 1: Detect excessive disk spilling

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

Since this metric counts 1 MB blocks, the threshold represents approximately 100 GB of temporary data.

This helps identify memory-intensive queries, inefficient joins and queries producing unexpectedly large intermediate results.

### 10.4 Rule 2: Abort runaway ad hoc queries

```json
{
  "rule_name": "abort_runaway_query",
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

Queries exceeding approximately 30 minutes of execution become eligible for cancellation.

This is appropriate for exploratory workloads but may be inappropriate for critical ETL.

### 10.5 Rule 3: Detect expensive nested-loop joins

```json
{
  "rule_name": "log_expensive_nested_loop",
  "predicate": [
    {
      "metric_name": "nested_loop_join_row_count",
      "operator": ">",
      "value": 100000000
    }
  ],
  "action": "log"
}
```

Consider a query accidentally written without a proper join condition:

```sql
SELECT *
FROM fact_orders o
CROSS JOIN fact_payments p;
```

If both tables contain millions of rows, the Cartesian product can become enormous.

The shown nested-loop rule logs only; it does not itself abort the CROSS JOIN. Any cancellation requires a separately reviewed supported action. QMR evaluation is periodic and at rewritten-child scope, so it cannot guarantee that no large intermediate work occurs before detection.

### 10.6 Rule 4: Detect long queue waits

```json
{
  "rule_name": "log_long_queue_wait",
  "predicate": [
    {
      "metric_name": "query_queue_time",
      "operator": ">",
      "value": 60
    }
  ],
  "action": "log"
}
```

This rule helps identify workload congestion and potential SLA violations.

### 10.7 QMR execution time vs statement timeout

[data-warehouse-diagram:rs-wlm-timeouts]

These two mechanisms solve related but different problems.

| Feature                | QMR execution-time rule | `statement_timeout`               |
| ---------------------- | ----------------------- | --------------------------------- |
| Configuration scope    | Workload queue          | Session or database configuration |
| Includes queue waiting | No                      | Yes                               |
| Includes planning time | No                      | Yes                               |
| Supported actions      | Multiple actions        | Cancellation                      |
| Purpose                | Resource governance     | Limit total statement duration    |

Example:

```sql
SET statement_timeout TO 120000;
```

120,000 milliseconds equals 120 seconds. Configure and restore the intended session value (including pooled/error paths). This is a database statement limit, not a complete dashboard/client SLA or a promise that cancellation/rollback finishes immediately.

For a dashboard with a strict end-to-end latency requirement, execution-time rules alone are insufficient because a query might spend a long time waiting before execution begins.

### 10.8 Production considerations

I would initially configure monitoring rules in logging mode and observe actual behavior before enabling cancellation.

Automatically aborting an ETL transaction can require rollback, retries and downstream pipeline recovery. A low threshold might also cancel perfectly valid monthly financial reports.

Therefore, thresholds should be based on historical workload measurements rather than arbitrary values.

## 11. How would you prevent resource starvation?

Resource starvation occurs when a workload is unable to obtain sufficient resources to make meaningful progress or consistently meet its SLA.

For example, if ETL jobs continuously consume most warehouse resources, interactive BI queries may experience excessive delays.

Similarly, if BI requests constantly receive preferential treatment, background ETL jobs may fail their freshness targets.

AWS documents that Automatic WLM's priority mechanism allows lower-priority queries to continue making progress rather than completely starving them. However, slower progress can still lead to unacceptable business delays.

### 11.1 Use workload-specific queues

Do not place all workloads into a single undifferentiated queue when they have significantly different requirements.

Create queues for critical ETL, BI, ad hoc analysis and backfills.

This enables different priorities and monitoring policies.

### 11.2 Avoid assigning high priority to everything

If every workload receives `HIGHEST` priority, the priority mechanism becomes ineffective at distinguishing business importance.

A reasonable initial configuration is:

| Workload                | Priority |
| ----------------------- | -------- |
| Business-critical ETL   | High     |
| Interactive reporting   | High     |
| Regular transformations | Normal   |
| Exploratory analytics   | Low      |
| Non-urgent backfill     | Lowest   |

Priorities should reflect business dependencies.

For instance, dashboards are not useful if the upstream ETL process has failed to refresh the data. Giving BI permanent precedence over all ETL workloads can therefore be counterproductive.

### 11.3 Avoid excessive concurrency

Consider a manual queue with 120 GB of memory.

| Query slots | Memory per slot |
| ----------- | --------------- |
| 2           | 60 GB           |
| 4           | 30 GB           |
| 8           | 15 GB           |
| 12          | 10 GB           |
| 20          | 6 GB            |
| 30          | 4 GB            |

[data-warehouse-diagram:rs-wlm-concurrency]

If queries require 15 GB each to execute efficiently, increasing concurrency from 8 to 30 could introduce disk spilling.

The result may be worse performance despite more queries running simultaneously.

Consider this hypothetical benchmark:

| Metric                       | 8 concurrent queries | 30 concurrent queries |
| ---------------------------- | -------------------- | --------------------- |
| Average execution time       | 20 seconds           | 120 seconds           |
| Queries completed per minute | 24                   | 15                    |
| Temporary disk usage         | Low                  | High                  |
| Resource contention          | Moderate             | High                  |

Under the chosen continuously occupied model, **eight / 20 seconds × 60 = 24 queries/minute** versus **30 / 120 × 60 = 15/minute**. More slots coincides with **37.5% lower throughput**, not a measured causal result. Actual queueing, mixture, resources and skew require representative load tests.

**The objective is to maximize completed work per unit of time, not the number of simultaneously running queries.**

### 11.4 Control concurrency at the orchestration layer

WLM should not be the only mechanism controlling workload concurrency.

For Airflow pipelines, I would configure Airflow pools to limit the number of simultaneous resource-intensive warehouse tasks.

```python
from airflow.providers.common.sql.operators.sql import (
    SQLExecuteQueryOperator
)

transform_sales = SQLExecuteQueryOperator(
    task_id="transform_sales",
    conn_id="redshift_prod",
    sql="sql/transform_sales.sql",
    pool="redshift_heavy_etl",
    pool_slots=2
)
```

Example Airflow pool configuration:

| Airflow pool           | Pool capacity |
| ---------------------- | ------------- |
| `redshift_heavy_etl`   | 8             |
| `redshift_cdc`         | 6             |
| `redshift_backfill`    | 2             |
| `redshift_maintenance` | 1             |

If every heavy ETL task requests two pool slots, a pool of eight slots permits four such tasks to run concurrently.

Airflow pool slots are independent of Redshift WLM slots. Airflow controls workload submission, while WLM controls warehouse execution.

This creates two layers of protection.

[data-warehouse-diagram:rs-wlm-airflow]

### 11.5 Schedule resource-intensive workloads intelligently

Avoid running historical backfills, large table rewrites and non-urgent transformations during business reporting peaks.

### Illustrative daily workload schedule

Keep continuous CDC active while moving non-urgent resource-intensive jobs outside peak reporting hours.

[data-warehouse-diagram:rs-wlm-schedule]

For global organizations where there is no meaningful off-peak window, scheduling alone is insufficient. Separate compute environments may be necessary.

### 11.6 Enable concurrency scaling selectively

Enable concurrency scaling for workloads with unpredictable concurrency requirements, particularly customer-facing and BI queries.

Monitor scaling usage, cost and query eligibility.

### 11.7 Optimize inefficient queries

Workload management cannot fix all query inefficiencies.

For example, the following query could consume significant resources:

```sql
SELECT *
FROM fact_orders o
JOIN fact_payments p
    ON o.customer_id = p.customer_id;
```

If each customer has many orders and payments, this can introduce a massive many-to-many join.

Depending on the intended business logic, solutions could include pre-aggregation, joining at the correct grain, filtering before joins, selecting required columns, optimizing distribution keys and using materialized views.

Reducing unnecessary resource consumption benefits every workload.

### 11.8 Prevent lock-related starvation

Suppose a low-priority ETL transaction holds an exclusive table lock while a high-priority reporting query requires an incompatible lock.

Increasing the reporting query's WLM priority does not resolve the blocking transaction.

I would investigate long-running transactions, uncommitted writes, conflicting DDL operations and table locks.

Keep write transactions short, avoid idle transactions and separate transformation stages where practical.

## 12. What if WLM does not provide sufficient workload isolation?

WLM provides logical isolation, not complete physical compute isolation.

Consider an organization where regulatory reporting must complete within a strict deadline regardless of concurrent ETL or data science activity.

In such cases, I would consider Redshift Data Sharing with separate compute environments.

[data-warehouse-diagram:rs-wlm-sharing]

Each consumer uses separate compute capacity to query shared data.

Redshift Data Sharing allows separate clusters or serverless workgroups to access shared live data without manually replicating datasets. It is particularly useful for read workload isolation.

### WLM vs physical compute isolation

| Feature                | WLM queues               | Separate warehouses |
| ---------------------- | ------------------------ | ------------------- |
| Compute                | Shared                   | Independent         |
| CPU isolation          | Limited                  | Much stronger       |
| Memory isolation       | Logical                  | Independent         |
| Scaling                | Shared baseline capacity | Independent         |
| Cost attribution       | More difficult           | Easier              |
| Infrastructure cost    | Generally lower          | Generally higher    |
| SLA predictability     | Moderate to high         | Higher              |
| Operational complexity | Lower                    | Higher              |

Separate compute is useful for multi-tenant platforms, strict regulatory SLAs, unpredictable data science workloads and departmental cost attribution.

I would begin with WLM and move to separate warehouses when workload measurements demonstrate that shared compute cannot reliably satisfy business requirements.

## 13. How do you monitor and troubleshoot WLM in production?

Redshift provides system tables, monitoring views, CloudWatch metrics and console-based monitoring.

### 13.1 Important system views

| System view                    | Purpose                                         |
| ------------------------------ | ----------------------------------------------- |
| `SYS_QUERY_HISTORY`            | Query history, queue time, execution time       |
| `SYS_QUERY_DETAIL`             | Execution-step metrics and disk spilling        |
| `STV_WLM_QUERY_STATE`          | Current provisioned WLM query state             |
| `STV_WLM_SERVICE_CLASS_CONFIG` | Service class configuration                     |
| `STV_WLM_QUERY_QUEUE_STATE`    | Queries waiting in provisioned queues           |
| `STL_WLM_QUERY`                | Historical provisioned WLM execution statistics |
| `STL_WLM_RULE_ACTION`          | Monitoring rule actions                         |
| `SVL_QUERY_METRICS_SUMMARY`    | Historical query resource consumption           |
| `STV_QUERY_METRICS`            | Current query execution metrics                 |

The newer `SYS` monitoring views are generally preferable for broad query monitoring. Legacy `STL`, `STV` and `SVL` views have coverage limitations, especially for Serverless and concurrency scaling workloads.

### 13.2 Identify currently queued queries

[data-warehouse-diagram:rs-wlm-monitoring]

```sql
SELECT
    query_id,
    database_name,
    service_class_id,
    username,
    status,
    TRIM(service_class_name) AS queue_name,
    TRIM(query_priority) AS priority,
    queue_time / 1000000.0 AS queue_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    start_time,
    LEFT(query_text, 200) AS sql_text
FROM sys_query_history
WHERE status IN ('queued', 'running')
ORDER BY queue_time DESC;
```

Example output:

| Query ID | Queue  | Status  | Queue time | Execution time |
| -------- | ------ | ------- | ---------- | -------------- |
| 101      | BI     | Queued  | 180 sec    | 0 sec          |
| 102      | ETL    | Running | 0 sec      | 420 sec        |
| 103      | Ad hoc | Running | 5 sec      | 800 sec        |
| 104      | BI     | Queued  | 120 sec    | 0 sec          |

These illustrative live snapshots suggest BI admission delay, but active-query counters can be incomplete. Preserve deployment/database/query/service-class identity, collection time and visibility; a missing row is not proof of no work.

### 13.3 Analyze average and P95 queue time

```sql
SELECT
    service_class_id,
    TRIM(service_class_name) AS queue_name,
    COUNT(*) AS total_queries,

    AVG(queue_time) / 1000000.0
        AS avg_queue_seconds,

    PERCENTILE_CONT(0.95)
        WITHIN GROUP (ORDER BY queue_time)
        / 1000000.0 AS p95_queue_seconds,

    AVG(execution_time) / 1000000.0
        AS avg_execution_seconds,

    MAX(queue_time) / 1000000.0
        AS max_queue_seconds

FROM sys_query_history

WHERE start_time >= DATEADD(hour, -24, GETDATE())
  AND status = 'success'
  AND result_cache_hit = false

GROUP BY service_class_id, service_class_name
ORDER BY p95_queue_seconds DESC;
```

Illustrative output:

| Queue    | Queries | Average wait | P95 wait | Average execution |
| -------- | ------- | ------------ | -------- | ----------------- |
| Backfill | 150     | 180 sec      | 600 sec  | 900 sec           |
| BI       | 12,000  | 12 sec       | 95 sec   | 3 sec             |
| ETL      | 400     | 5 sec        | 20 sec   | 120 sec           |
| Ad hoc   | 2,000   | 3 sec        | 15 sec   | 45 sec            |

The most concerning result is the BI queue.

Although its average execution time is only three seconds, users may wait much longer for admission.

The problem is workload congestion rather than necessarily inefficient BI SQL.

Track canceled and failed queries separately because a successful-query-only report can hide starvation, timeouts and aborts.

### 13.4 Distinguish queue time from execution time

### Understanding query latency

[data-warehouse-diagram:rs-wlm-latency]

Chosen additive teaching examples all total **100 seconds**: A **90 queue + five execution + five other**, B **five queue + 90 execution + five other**, C **40 queue + 55 execution + five other**. These are conceptual components, not a promise that all actual SYS counters are disjoint or additive.

| Observation                         | Likely problem                            | Solution                            |
| ----------------------------------- | ----------------------------------------- | ----------------------------------- |
| High queue time, low execution time | Concurrency saturation                    | WLM or concurrency scaling          |
| Low queue time, high execution time | Inefficient SQL or insufficient resources | Query optimization                  |
| High queue and execution times      | Overall resource contention               | Optimize and scale                  |
| High lock wait                      | Blocking transactions                     | Resolve lock contention             |
| High disk spilling                  | Memory pressure or large intermediates    | Optimize joins or memory allocation |

`SYS_QUERY_HISTORY` exposes queue, execution, planning, compilation and lock-wait metrics in microseconds.

### 13.5 Identify queries spilling to disk

```sql
SELECT
    query,
    service_class,
    query_cpu_time,
    query_execution_time,
    query_temp_blocks_to_disk,
    cpu_skew,
    io_skew
FROM svl_query_metrics_summary
WHERE query_temp_blocks_to_disk > 0
ORDER BY query_temp_blocks_to_disk DESC
LIMIT 20;
```

Example output:

| Query ID | Execution time | Spilled blocks |
| -------- | -------------- | -------------- |
| 10001    | 900 sec        | 450,000        |
| 10002    | 600 sec        | 200,000        |
| 10003    | 120 sec        | 25,000         |

For detailed spill investigation, use:

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    step_name,
    spilled_block_local_disk,
    spilled_block_remote_disk
FROM sys_query_detail
WHERE query_id = 20001
  AND LOWER(TRIM(metrics_level)) = 'step'
  AND (
      spilled_block_local_disk > 0
      OR spilled_block_remote_disk > 0
  )
ORDER BY spilled_block_local_disk DESC,
         spilled_block_remote_disk DESC;
```

The revised detail example uses illustrative SYS query 20001, separate from legacy query 10001; map real user/child identities rather than joining the two ID families directly. Filter explicit step-level rows and retain child/stream/segment/step identity to avoid duplicated metrics. These counters are not an automatically additive elapsed-time breakdown.

[data-warehouse-diagram:rs-wlm-spill]

### 13.6 Monitor Query Monitoring Rule actions

```sql
SELECT
    query,
    service_class,
    rule,
    action,
    recordtime
FROM stl_wlm_rule_action
WHERE recordtime >= DATEADD(day, -1, GETDATE())
ORDER BY recordtime DESC;
```

Example output:

| Query | Rule                       | Action          |
| ----- | -------------------------- | --------------- |
| 101   | `abort_long_ad_hoc`        | Abort           |
| 102   | `log_excessive_disk_spill` | Log             |
| 103   | `demote_long_bi_query`     | Change priority |

Repeated aborts from the same rule should be investigated rather than accepted as normal production behavior.

### 13.7 Check whether concurrency scaling is being used

```sql
SELECT
    TRIM(compute_type) AS compute_type,
    COUNT(*) AS query_count,
    AVG(queue_time) / 1000000.0
        AS avg_queue_seconds,
    AVG(execution_time) / 1000000.0
        AS avg_execution_seconds
FROM sys_query_history
WHERE start_time >= DATEADD(day, -1, GETDATE())
  AND status = 'success'
  AND compute_type IS NOT NULL
GROUP BY 1;
```

This helps determine whether queries are executing on the primary or additional scaling compute.

### 13.8 Monitor CloudWatch metrics

I would configure a dashboard containing the following metrics:

| Metric                         | Indicates                        |
| ------------------------------ | -------------------------------- |
| `WLMQueueLength`               | Number of waiting queries        |
| `WLMQueueWaitTime`             | Time queries spend waiting       |
| `WLMRunningQueries`            | Active workload concurrency      |
| `WLMQueryDuration`             | Query execution duration         |
| `WLMQueriesCompletedPerSecond` | Workload throughput              |
| `CPUUtilization`               | Compute utilization              |
| `ReadIOPS`                     | Read I/O demand                  |
| `WriteIOPS`                    | Write I/O demand                 |
| `PercentageDiskSpaceUsed`      | Disk space pressure              |
| `ConcurrencyScalingSeconds`    | Additional scaling compute usage |

Metric availability, dimensions, period and units vary by deployment. WLMQueueWaitTime is a total in milliseconds, not the P95 queue-wait distribution in the alert table; derive/export that distribution from suitable query history. WLMQueryDuration and SYS query counters use their documented units.

An illustrative alerting configuration:

| Alert                   | Threshold                          | Severity |
| ----------------------- | ---------------------------------- | -------- |
| BI queue wait           | P95 above 10 seconds for 5 minutes | High     |
| ETL queue wait          | Above 60 seconds for 10 minutes    | Medium   |
| CDC freshness           | Above 15 minutes                   | Critical |
| Cluster CPU             | Above 90% for 15 minutes           | High     |
| Excessive disk spilling | Above workload-specific baseline   | Medium   |
| QMR query aborts        | More than 10 in 15 minutes         | High     |

Alerts can be integrated with CloudWatch, SNS, Slack and incident management systems.

## 14. How does WLM work in Redshift Serverless?

[data-warehouse-diagram:rs-wlm-serverless]

Redshift Serverless differs significantly from provisioned Redshift.

Serverless automatically manages compute provisioning, query concurrency, memory allocation and scaling.

Administrators configure capacity and workload governance primarily at the workgroup level.

| Feature                      | Provisioned Redshift           | Redshift Serverless   |
| ---------------------------- | ------------------------------ | --------------------- |
| Automatic WLM                | Supported                      | Always automatic      |
| Manual WLM                   | Supported                      | Not supported         |
| Manual memory percentages    | Supported in Manual WLM        | Not supported         |
| Fixed query slots            | Supported in Manual WLM        | Not supported         |
| Queue priorities             | Supported in Automatic WLM     | Not supported         |
| Query queues                 | Supported                      | Supported             |
| Queue-based monitoring rules | Supported                      | Supported             |
| Queue hopping                | Manual WLM only                | Not supported         |
| Compute scaling              | Resize and concurrency scaling | Automatic RPU scaling |
| Compute isolation            | Separate clusters              | Separate workgroups   |

An important distinction is that **Redshift Serverless supports workload-specific query queues**, but these queues do not expose the same memory, concurrency and priority controls available in provisioned Redshift.

Serverless queues can be configured using user roles, query groups and monitoring rules with actions such as `log` and `abort`. AWS documents support for up to eight queues and 25 monitoring rules across those queues.

Example Serverless queue configuration:

```json
[
  {
    "name": "dashboard",
    "user_role": ["bi_role"],
    "query_group": ["bi_reporting"],
    "rules": [
      {
        "rule_name": "dashboard_timeout",
        "predicate": [
          {
            "metric_name": "query_execution_time",
            "operator": ">",
            "value": 60
          }
        ],
        "action": "abort"
      }
    ]
  },
  {
    "name": "etl",
    "user_role": ["etl_role"],
    "rules": [
      {
        "rule_name": "log_long_etl",
        "predicate": [
          {
            "metric_name": "query_execution_time",
            "operator": ">",
            "value": 3600
          }
        ],
        "action": "log"
      }
    ]
  },
  {
    "name": "default"
  }
]
```

For stronger isolation in Serverless, I would configure separate workgroups for ETL and BI, with separate capacity and cost controls, and use data sharing where required.

**Production consideration:** Enabling Serverless query queues is documented as permanent. The JSON is a reviewable reference; this content update does not enable it. Do not copy provisioned queue_type, priority, auto_wlm, memory/slot, SQA or scaling keys into it. Adapt monitoring because provisioned service-class/priority columns are empty or sentinel-valued on Serverless. [Serverless queue restrictions](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-workgroup-query-queues.html).

## 15. Real-world troubleshooting scenario

### Problem statement

Suppose an enterprise operates an eight-node Redshift cluster containing 20 TB of data.

Every morning at 9 AM, dashboard performance deteriorates significantly.

[data-warehouse-diagram:rs-wlm-incident]

Hypothetical snapshot: **120-second BI P95** against a five-second target, **95-second average queue wait**, **95% CPU** and **150 queued queries**. The later active-workload snapshot totals **20 + ten + 50 + 15 = 95 active requests**; active and queued counts are different populations.

### Step 1: Identify the bottleneck

Query `SYS_QUERY_HISTORY` to determine whether the problem is queueing or actual execution.

Suppose the investigation shows that BI queries execute in approximately 3–5 seconds when admitted, but many wait more than 90 seconds.

This points toward workload saturation.

### Step 2: Identify competing workloads

Investigation reveals the following concurrent workloads:

| Workload      | Active queries |
| ------------- | -------------- |
| Heavy ETL     | 20             |
| Backfills     | 10             |
| BI dashboards | 50             |
| Ad hoc        | 15             |

The backfill and ETL workloads are competing with dashboard requests.

### Step 3: Investigate resource-heavy queries

Examine query monitoring metrics, disk spilling, data skew and execution plans.

Suppose several ETL queries are spilling hundreds of gigabytes of intermediate results.

This indicates that simply increasing concurrency would probably worsen the problem.

### Step 4: Redesign WLM

Implement Automatic WLM with separate workload queues:

| Workload     | Priority | Concurrency scaling |
| ------------ | -------- | ------------------- |
| Critical ETL | High     | Off initially       |
| BI           | High     | On                  |
| Standard ETL | Normal   | Off                 |
| Ad hoc       | Low      | Off                 |
| Backfill     | Lowest   | Off                 |

Enable SQA and workload-specific monitoring rules.

### Step 5: Apply upstream concurrency control

Configure Airflow pools to prevent dozens of memory-intensive ETL jobs from executing simultaneously.

Move historical backfills outside business reporting hours.

### Step 6: Optimize the queries

Investigate the highest-consuming ETL statements.

Potential improvements include pre-aggregating data, avoiding unnecessary redistribution, filtering earlier, eliminating many-to-many joins, optimizing sort and distribution keys and using incremental processing.

### Step 7: Measure the results

The following represents a hypothetical successful optimization outcome.

### Before and after optimization

[data-warehouse-diagram:rs-wlm-outcomes]

| Metric | Before | After | Change |
| --- | --- | --- | --- |
| BI P95 | 120 seconds | Five seconds | 95.83% lower |
| Average queue wait | 95 seconds | 1.5 seconds | 98.42% lower |
| CPU | 95% | 70% | 25 percentage points / 26.32% relative reduction |
| Queued queries | 150 | Twelve | 92% lower |

Hypothetical combined changes, not measured performance or attribution to one setting. A five-second P95 reaches the stated five-second target, with no demonstrated headroom. Validate failure rate and freshness as well.

I would also validate ETL freshness, backfill completion, scaling cost, throughput and failed-query rates. Improving BI performance at the expense of missed ETL SLAs is not a successful overall optimization.

## 16. Common WLM configuration mistakes

| Mistake                                         | Consequence                               |
| ----------------------------------------------- | ----------------------------------------- |
| Assigning every queue high priority             | Ineffective prioritization                |
| Configuring too many manual query slots         | Insufficient memory per query             |
| Using a single queue for all workloads          | Workload interference                     |
| Assuming queues provide dedicated nodes         | Incorrect isolation guarantees            |
| Ignoring query waiting time                     | Misdiagnosing performance problems        |
| Enabling concurrency scaling everywhere         | Unexpected compute costs                  |
| Aborting critical ETL indiscriminately          | Pipeline failures and rollbacks           |
| Using the superuser queue for normal workloads  | Loss of effective workload governance     |
| Ignoring table locks                            | Persistent blocking despite high priority |
| Scheduling backfills during peak hours          | SLA violations                            |
| Increasing compute before investigation         | Unnecessary infrastructure cost           |
| Ignoring query optimization                     | Persistent resource inefficiency          |
| Failing to reset session labels                 | Incorrect routing in connection pools     |
| Applying provisioned WLM settings to Serverless | Unsupported configuration                 |

## 17. Production implementation checklist

### Production WLM readiness

[data-warehouse-diagram:rs-wlm-validation]

- [ ] Define workload-specific latency and freshness SLAs

- [ ] Collect baseline queue, execution and lock-wait metrics

- [ ] Enable Automatic WLM

- [ ] Create separate ETL, BI, ad hoc and backfill queues

- [ ] Configure database group or role-based routing

- [ ] Assign priorities based on business dependencies

- [ ] Enable Short Query Acceleration where appropriate

- [ ] Enable concurrency scaling selectively

- [ ] Configure QMR logging rules

- [ ] Validate thresholds before enabling abort actions

- [ ] Configure Airflow pools and submission limits

- [ ] Monitor disk spilling and data skew

- [ ] Monitor P95 and P99 query latency

- [ ] Configure CloudWatch alerts

- [ ] Monitor scaling usage and compute costs

- [ ] Version-control WLM configuration

- [ ] Load-test under representative concurrent workloads

- [ ] Evaluate separate warehouses for strict isolation

## 18. Important interview follow-up questions

| Question                                                  | Answer                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Can a query belong to multiple WLM queues simultaneously? | Normally, it is assigned to one applicable execution queue at a time.          |
| Can WLM queues have dedicated compute nodes?              | No. They share the underlying cluster resources.                               |
| Can I increase memory for an individual query?            | In Manual WLM, use `wlm_query_slot_count`.                                     |
| Does higher concurrency always improve throughput?        | No. It can introduce memory pressure and disk spilling.                        |
| Does Automatic WLM support fixed memory percentages?      | No. Memory allocation is managed dynamically.                                  |
| Can I configure priorities in Manual WLM?                 | No. Query priority is an Automatic WLM feature.                                |
| Can a high-priority query bypass a table lock?            | No. Transaction locking operates independently.                                |
| Can WLM terminate long-running queries?                   | Yes, using supported QMR abort actions.                                        |
| Can WLM move queries between queues?                      | Manual WLM supports queue hopping for eligible operations.                     |
| Does SQA require additional compute nodes?                | No.                                                                            |
| Does concurrency scaling fix a slow individual query?     | Generally, it addresses concurrency rather than individual query inefficiency. |
| Does changing WLM mode require a reboot?                  | Yes, for provisioned clusters.                                                 |
| Does Serverless support manual WLM?                       | No.                                                                            |
| How do you achieve independent compute isolation?         | Separate clusters or workgroups, potentially using data sharing.               |

## 19. Interview-ready answer

**Workload Management in Amazon Redshift is a mechanism for controlling concurrent query execution, allocating resources, managing query queues and prioritizing workloads to ensure that critical business processes meet their SLAs.**

Redshift provisioned clusters support Automatic and Manual WLM. In Manual WLM, administrators explicitly configure queue memory percentages and concurrency slots. The memory assigned to a queue is divided among its slots, and individual queries can request additional slots using `wlm_query_slot_count`.

In Automatic WLM, Redshift dynamically determines query memory requirements and concurrency. Administrators configure workload classification and relative priorities instead of fixed resource allocations. Automatic WLM is generally preferred because enterprise workloads change throughout the day.

In a production environment, I would create separate queues for critical ETL, BI reporting, ad hoc analytics and historical backfills. I would assign priorities based on business SLAs, enable Short Query Acceleration for lightweight queries and selectively enable concurrency scaling for unpredictable reporting demand.

To prevent resource starvation, I would configure Query Monitoring Rules to detect excessive execution time, disk spilling and resource consumption. I would also control upstream workload submission through Airflow pools, optimize expensive queries and schedule non-urgent backfills outside peak business hours.

For monitoring, I would use `SYS_QUERY_HISTORY`, `SYS_QUERY_DETAIL`, WLM system views and CloudWatch metrics to distinguish queueing problems from execution, memory and locking problems.

Finally, if logical workload isolation through WLM is insufficient, I would use separate Redshift clusters or Serverless workgroups with Data Sharing to achieve stronger compute isolation.

**The fundamental principle is that workload management should optimize overall throughput, resource utilization, data freshness and SLA compliance—not simply maximize query concurrency.**

### Official AWS documentation

- [Amazon Redshift Workload Management](https://docs.aws.amazon.com/redshift/latest/dg/cm-c-implementing-workload-management.html)
- [Automatic WLM](https://docs.aws.amazon.com/redshift/latest/dg/automatic-wlm.html)
- [Manual WLM](https://docs.aws.amazon.com/redshift/latest/dg/cm-c-defining-query-queues.html)
- [Query Priority](https://docs.aws.amazon.com/redshift/latest/dg/query-priority.html)
- [Query Monitoring Rules](https://docs.aws.amazon.com/redshift/latest/dg/cm-c-wlm-query-monitoring-rules.html)
- [Concurrency Scaling](https://docs.aws.amazon.com/redshift/latest/dg/concurrency-scaling.html)
- [Redshift Serverless Query Queues](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-workgroup-query-queues.html)
