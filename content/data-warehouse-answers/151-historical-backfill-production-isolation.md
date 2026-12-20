# A historical backfill is affecting production dashboards. How would you resolve the problem?

A historical backfill is the process of reprocessing previously ingested data or loading missing historical data into a data warehouse. It may be required because of incorrect business logic, missing CDC events, schema changes, data quality issues, or newly introduced business metrics.

The major challenge is that historical backfills are typically resource-intensive. They compete with production workloads for CPU, memory, storage I/O, network bandwidth, query execution capacity, and database locks.

**My primary objective would be to protect production SLAs while completing the backfill in a controlled, consistent, resumable, and cost-effective manner.**

I would treat historical backfills as a separate workload class rather than ordinary ETL jobs.

## 1. Identify the root cause and stabilize production

Before changing the architecture, I would determine exactly how the backfill is affecting production dashboards.

### Potential causes

| Resource or issue          | Impact on production                    |
| -------------------------- | --------------------------------------- |
| CPU saturation             | Slow dashboard queries                  |
| Memory exhaustion          | Query spilling and failures             |
| Compute contention         | Increased query waiting time            |
| Excessive storage I/O      | Slower table scans                      |
| Network saturation         | Slow distributed joins                  |
| Concurrent writes          | Transaction conflicts                   |
| Table locks                | Blocked queries or updates              |
| Large MERGE operations     | Excessive scans and compute consumption |
| CDC processing delays      | Stale dashboard data                    |
| Partial historical updates | Inconsistent business metrics           |
| Cache invalidation         | Increased dashboard execution time      |

### Metrics I would investigate

- Dashboard P95 and P99 query latency.
- Query queue waiting time.
- CPU and memory utilization.
- Slot or warehouse utilization.
- CDC consumer lag and replication delay.
- Storage I/O and network throughput.
- Transaction conflicts and lock waiting time.
- Data freshness SLA violations.
- Query execution plans and shuffle volume.

### Example incident

Suppose an organization runs a financial data warehouse with the following workloads:

| Workload                  | Normal requirement |
| ------------------------- | ------------------ |
| Production dashboards     | 200 compute units  |
| Continuous CDC processing | 100 compute units  |
| Regular ETL               | 150 compute units  |
| Total available capacity  | 500 compute units  |
| Newly introduced backfill | 400 compute units  |

[data-warehouse-diagram:warehouse-backfill-capacity]

The workload now requires 850 compute units, but the system has only 500 available. Queries start waiting, CDC lag increases, and dashboards become slower.

### Immediate incident response

I would:

1. Pause new backfill batches.
2. Allow safe in-flight transactions to finish or cancel them if necessary.
3. Preserve backfill checkpoints.
4. Restore compute capacity for dashboards and CDC.
5. Verify that dashboard latency and data freshness return to normal.
6. Determine whether any inconsistent data has already been published.
7. Resume the backfill only after introducing appropriate workload controls.

I would not blindly restart the entire historical processing job.

[data-warehouse-diagram:warehouse-backfill-stabilize]

## 2. How would you isolate backfill compute resources?

The most effective long-term solution is **workload isolation**.

Production dashboards, continuous CDC pipelines, scheduled ETL, and historical backfills have different performance requirements. They should not compete equally for the same compute resources.

### Recommended architecture

[data-warehouse-diagram:warehouse-backfill-isolation]

This architecture allows historical data to be processed independently while production dashboards continue querying validated data.

### 2.1 Amazon Redshift

In provisioned Redshift, I would use Workload Management (WLM) to create separate query queues.

| Queue            | Priority | Workload                           |
| ---------------- | -------- | ---------------------------------- |
| Critical BI      | Highest  | Executive and financial dashboards |
| CDC              | High     | Continuous incremental updates     |
| Regular ETL      | Normal   | Scheduled transformations          |
| Backfill         | Low      | Historical reprocessing            |
| Ad hoc analytics | Low      | Exploratory queries                |

With automatic WLM, Redshift manages memory and concurrency dynamically. Query priorities influence resource allocation, while concurrency scaling can provide additional capacity for eligible queries.

A backfill session can be classified using a query group:

```sql
SET query_group TO 'historical_backfill';

INSERT INTO staging_orders (order_id, customer_id, order_date, amount)
SELECT order_id, customer_id, order_date, amount
FROM historical_orders
WHERE order_date >= DATE '2025-01-01'
  AND order_date < DATE '2025-02-01';
```

The corresponding WLM configuration routes this workload to the backfill queue; setting query_group alone does not create a queue. The four explicitly projected order columns illustrate a declared staging schema, not a complete universal order model. Use retry-safe batch writes and record the immutable input range. [Redshift automatic WLM](https://docs.aws.amazon.com/redshift/latest/dg/automatic-wlm.html).

However, WLM provides workload management within shared compute. It does not provide complete physical isolation.

For stronger isolation, I would consider a separate Redshift cluster or Serverless workgroup, using Redshift data sharing where appropriate. This allows analytical consumers to use independent compute resources while accessing shared data. Write access requires additional configuration and supported deployment conditions. [Redshift multi-warehouse write considerations](https://docs.aws.amazon.com/redshift/latest/dg/considerations-datashare-reads-writes.html).

### 2.2 Snowflake

Snowflake makes compute isolation relatively straightforward because virtual warehouses have independent compute resources.

I would create separate warehouses.

```sql
CREATE WAREHOUSE BI_WH
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 300
    AUTO_RESUME = TRUE;

CREATE WAREHOUSE CDC_WH
WITH
    WAREHOUSE_SIZE = 'SMALL'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;

CREATE WAREHOUSE BACKFILL_WH
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    MAX_CONCURRENCY_LEVEL = 2;
```

Backfill sessions would use:

```sql
USE WAREHOUSE BACKFILL_WH;
```

[data-warehouse-diagram:warehouse-backfill-snowflake]

Even though the workloads access the same underlying data, their compute clusters are independent.

However, separate warehouses do not eliminate concurrent DML conflicts, shared service bottlenecks, or the risk of publishing inconsistent data. MAX_CONCURRENCY_LEVEL controls warehouse query concurrency rather than guaranteeing isolation of target writes. [Snowflake concurrency control](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-max-concurrency).

### 2.3 Google BigQuery

In BigQuery, I would create separate projects or workload assignments and assign them to independent slot reservations.

| Reservation            | Illustrative capacity | Purpose                 |
| ---------------------- | --------------------- | ----------------------- |
| `bi_reservation`       | 500 slots             | Production dashboards   |
| `cdc_reservation`      | 200 slots             | CDC processing          |
| `etl_reservation`      | 300 slots             | Regular transformations |
| `backfill_reservation` | 100 slots             | Historical processing   |

BigQuery reservations allow workloads to be assigned to different compute pools. Idle-slot sharing, autoscaling limits, and query concurrency targets can be configured according to the isolation requirements.

For native BigQuery CDC, I would also consider dedicated `BACKGROUND_CHANGE_DATA_CAPTURE` assignments for background change application jobs.

For predictable isolation, I would configure appropriate baseline and maximum slot capacities and control idle-slot sharing. Native CDC background application uses BACKGROUND or BACKGROUND_CHANGE_DATA_CAPTURE assignments; runtime change application for freshness-sensitive queries can use QUERY capacity, so isolate and monitor that path too. [BigQuery CDC reservations](https://docs.cloud.google.com/bigquery/docs/change-data-capture), [reservation controls](https://docs.cloud.google.com/bigquery/docs/reservations-tasks).

### 2.4 Spark, EMR and Data Lake

For a Spark-based architecture, I would avoid running historical backfills on the same cluster that processes streaming CDC data.

| Workload                   | Compute environment          |
| -------------------------- | ---------------------------- |
| Spark Structured Streaming | Dedicated persistent cluster |
| Daily ETL                  | Scheduled EMR cluster        |
| Historical backfill        | Temporary EMR cluster        |
| Trino dashboards           | Dedicated query cluster      |
| Compaction                 | Separate maintenance compute |

The temporary cluster can use Spot instances for fault-tolerant workers, provided the backfill supports retries and checkpoint-based recovery.

I would also isolate Kafka consumer groups, staging locations, database connection pools and orchestration worker pools.

**Important:** Isolating compute alone is insufficient. Shared storage, source databases, metadata catalogs and target tables can still become bottlenecks.

[data-warehouse-diagram:warehouse-backfill-shared-dependencies]

## 3. How would you throttle historical processing?

A historical backfill should consume only the resources allocated to it or capacity that production workloads can safely spare.

I would implement throttling at multiple levels.

### 3.1 Process data in smaller batches

Suppose I need to reprocess three years of order data.

| Parameter            | Value      |
| -------------------- | ---------- |
| Historical period    | 3 years    |
| Total data           | 120 TB     |
| Average daily volume | 110 GB     |
| Total records        | 60 billion |

Instead of processing the entire dataset in a single transaction, I would divide it into daily or weekly partitions.

```sql
SELECT order_id, customer_id, order_date, amount
FROM raw_orders
WHERE order_date >= DATE '2025-01-01'
  AND order_date < DATE '2025-01-02';
```

The batch size can be based on dates, primary key ranges, source offsets, file sizes, tenant IDs or estimated processing volume.

Smaller batches provide:

- Shorter transactions and lock durations.
- Predictable memory requirements.
- Easier validation and recovery.
- Reduced retry costs.
- More opportunities to pause processing.
- Better control over target-table contention.

However, excessively small batches introduce scheduling, metadata, transaction and file-management overhead.

[data-warehouse-diagram:warehouse-backfill-batching]

### 3.2 Limit parallel execution

Suppose each batch requires approximately 50 compute units.

[data-warehouse-diagram:warehouse-backfill-concurrency]

If my safe backfill allocation is 200 units, I would allow no more than four concurrent batches initially.

In Airflow, I would use a dedicated pool.

```python
from datetime import timedelta
from airflow.providers.standard.operators.python import PythonOperator

# Airflow 3 / standard-provider task fragment inside an existing DAG.
# Supply the real, retry-safe callable and create a four-slot pool first.
process_partition = PythonOperator(
    task_id="process_historical_partition",
    python_callable=process_partition_data,
    pool="historical_backfill_pool",
    pool_slots=1,
    retries=3,
    retry_delay=timedelta(minutes=5),
)
```

If the Airflow pool has four slots, only four such tasks can execute concurrently through that pool. The task fragment uses the standard provider import; match it to the installed Airflow/provider release and supply the actual callable inside a DAG. [Airflow PythonOperator](https://airflow.apache.org/docs/apache-airflow-providers-standard/stable/_api/airflow/providers/standard/operators/python/index.html).

Additional controls include `max_active_runs`, `max_active_tasks`, task execution timeouts, retry backoff and external compute limits.

### 3.3 Schedule backfills during off-peak hours

I would analyze historical production workload patterns before defining the backfill schedule.

[data-warehouse-diagram:warehouse-backfill-off-peak]

I would avoid periods such as month-end financial closing, executive reporting, regulatory reporting deadlines and peak business hours.

For global businesses, fixed nighttime scheduling may not be effective because different regions operate at different times.

### 3.4 Implement adaptive throttling

A more sophisticated solution is to dynamically adjust backfill processing according to production health.

For example:

| Metric                 | Healthy   | Warning | Pause backfill |
| ---------------------- | --------- | ------- | -------------- |
| Dashboard P95 latency  | Under 3s  | 3–5s    | Over 5s        |
| CDC lag                | Under 30s | 30–120s | Over 120s      |
| Shared CPU utilization | Under 65% | 65–85%  | Over 85%       |
| BI query queue time    | Under 1s  | 1–5s    | Over 5s        |

These thresholds are illustrative and should be derived from actual SLAs. This generic table permits CDC lag up to 120 seconds before pausing; the end-to-end example later requires under sixty seconds, so its controller must use a stricter SLA-aligned policy. Verify metric timestamps and pause on stale telemetry as well as missing values.

The control logic could look like this:

```python
import math

def adjust_backfill_concurrency(metrics, concurrency, max_concurrency=4):
    if type(max_concurrency) is not int or max_concurrency < 0:
        raise ValueError("Invalid concurrency cap")
    if type(concurrency) is not int or concurrency < 0:
        raise ValueError("Invalid concurrency state")
    keys = ("dashboard_p95", "cdc_lag_seconds", "cpu_utilization", "bi_queue_seconds")
    values = [metrics.get(key) for key in keys]
    if any(type(v) not in (int, float) or not math.isfinite(v) or v < 0 for v in values):
        return 0  # Missing/invalid telemetry: do not submit more work.
    latency, lag, cpu, queue = values
    if cpu > 100 or latency > 5 or lag > 120 or cpu > 85 or queue > 5:
        return 0
    current = min(concurrency, max_concurrency)
    if latency >= 3 or lag >= 30 or cpu >= 65 or queue >= 1:
        return current // 2
    return min(current + 1, max_concurrency)
```

### Adaptive backfill controller

[data-warehouse-diagram:warehouse-backfill-adaptive]

In production, I would add hysteresis, cooldown periods, rolling metric averages and multiple consecutive healthy intervals before resuming processing. Otherwise, concurrency may fluctuate continuously.

Pausing means stopping new batch submissions, not necessarily terminating active transactions.

## 4. How would you prioritize business-critical queries?

Not every workload has the same business importance.

A financial dashboard used for executive decisions cannot have the same priority as a historical transformation that can finish tomorrow.

### 4.1 Define workload classifications

| Priority | Workload                                    | Example SLA              |
| -------- | ------------------------------------------- | ------------------------ |
| P0       | Regulatory and critical financial reporting | Query latency under 2s   |
| P1       | CDC and operational dashboards              | Data freshness under 60s |
| P2       | Scheduled business ETL                      | Completion within 1 hour |
| P3       | Ad hoc analytics                            | Best effort              |
| P4       | Historical backfill                         | Completion within 7 days |

The actual priorities should be agreed upon with business stakeholders.

### 4.2 Implement platform-specific prioritization

| Platform   | Prioritization mechanism                                                               |
| ---------- | -------------------------------------------------------------------------------------- |
| Redshift   | Automatic WLM priorities, query monitoring rules, short query acceleration             |
| Snowflake  | Dedicated warehouses, independent sizing and concurrency limits                        |
| BigQuery   | Reservations, baseline capacity, concurrency targets, interactive and batch priorities |
| Spark      | Dedicated clusters, scheduler pools and resource limits                                |
| Airflow    | Pools, priority weights and concurrency controls                                       |
| Kubernetes | Resource quotas, requests, limits and priority classes                                 |

In BigQuery, for example, I would submit historical processing jobs with batch priority:

```python
from google.cloud import bigquery

def submit_backfill_query(client, backfill_sql, *, job_id, location, run_id):
    # Use a durable unique ID for this logical attempt; inspect/reconcile an
    # existing job after an ambiguous timeout instead of blindly resubmitting.
    job_config = bigquery.QueryJobConfig(
        priority=bigquery.QueryPriority.BATCH,
        labels={"workload": "backfill", "pipeline": "orders", "run_id": run_id},
    )
    job = client.query(
        backfill_sql, job_id=job_id, location=location, job_config=job_config,
    )
    return job.result()

# client = bigquery.Client(project="historical-backfill-project")
# Submit with recorded run/attempt identity and the assigned workload location.
```

Batch priority helps control admission and scheduling, but it is not a substitute for dedicated compute reservations or guaranteed runtime resource isolation.

[data-warehouse-diagram:warehouse-backfill-priority]

### 4.3 Protect the dashboard-serving layer

I would avoid making critical dashboards query large tables that are continuously being rewritten.

Instead:

[data-warehouse-diagram:warehouse-backfill-serving]

Historical aggregates should be rebuilt in staging and published only after validation.

This protects dashboards from both performance degradation and partially updated business metrics.

Where the business accepts it, the affected historical metrics may temporarily display the last validated version with a clearly visible freshness timestamp.

## 5. How would you prevent conflicts with ongoing CDC updates?

This is one of the most important aspects of historical backfill design.

Even if compute isolation is perfect, incorrect concurrent writes can corrupt production data.

### 5.1 Understand the stale overwrite problem

Suppose a customer record has the following history:

| Time     | Operation                     | Balance | Source sequence |
| -------- | ----------------------------- | ------- | --------------- |
| 9:00 AM  | Historical record             | ₹10,000 | 100             |
| 10:00 AM | CDC update                    | ₹15,000 | 150             |
| 11:00 AM | CDC update                    | ₹20,000 | 200             |
| 12:00 PM | Backfill processes old record | ₹10,000 | 100             |

The correct production balance is ₹20,000.

However, an unconditional backfill `MERGE` could overwrite it with ₹10,000.

[data-warehouse-diagram:warehouse-backfill-stale-overwrite]

### 5.2 Use source sequence numbers

Every current-state record should maintain its latest applied source version.

Depending on the source system, this could be:

| Source             | Ordering metadata                                |
| ------------------ | ------------------------------------------------ |
| PostgreSQL         | WAL LSN with appropriate event ordering metadata |
| MySQL              | Binlog file, position and event order            |
| Oracle             | SCN with additional ordering metadata            |
| Kafka              | Partition and offset                             |
| Application events | Monotonic entity version                         |

Kafka offsets are comparable only within the same partition. They should not be treated as globally ordered sequence numbers.

I would normalize source metadata into an appropriate comparable version for each entity.

### 5.3 Implement version-aware MERGE operations

The following is illustrative SQL for a current-state table. Require non-NULL comparable source versions, one declared key scope, unique target keys, full-row normalized staged images and one latest staged record per key. Reject conflicting equal-version payloads before deduplication. is_deleted must be non-NULL, key-only deletes must be normalized without requiring a monetary payload, and consumers must exclude tombstones. Use the full tenant/entity key where customer_id alone is not unique.

```sql
MERGE INTO customer_target AS t
USING customer_backfill_staging AS s
ON t.customer_id = s.customer_id

WHEN MATCHED
    AND s.source_version > t.source_version
THEN UPDATE SET
    balance = s.balance,
    customer_status = s.customer_status,
    is_deleted = s.is_deleted,
    source_version = s.source_version,
    updated_at = s.updated_at

WHEN NOT MATCHED
THEN INSERT (
    customer_id,
    balance,
    customer_status,
    is_deleted,
    source_version,
    updated_at
)
VALUES (
    s.customer_id,
    s.balance,
    s.customer_status,
    s.is_deleted,
    s.source_version,
    s.updated_at
);
```

This ensures that an older event cannot overwrite a newer record.

For equal source versions, I would normally perform no update unless an explicitly authorized transformation correction is required.

The merge must execute with appropriate transactional guarantees. Concurrent-write conflicts should be retried against the latest committed target state or serialized through a single writer.

### 5.4 Prevent deleted records from being resurrected

Consider the following situation:

| Source version | Operation                            |
| -------------- | ------------------------------------ |
| 100            | Customer created                     |
| 150            | Customer updated                     |
| 200            | Customer deleted                     |
| 100            | Historical backfill replays creation |

If the CDC pipeline physically deleted the customer, the backfill might interpret the missing target record as a new customer and insert it again.

To prevent this, I would maintain soft deletes or a durable deletion ledger.

[data-warehouse-diagram:warehouse-backfill-tombstone]

The backfill event with version 100 is rejected because the latest known version is 200.

Deletion metadata must be retained for at least the period during which historical events can be replayed, subject to applicable privacy and retention requirements.

### 5.5 Use a snapshot watermark and replay CDC changes

For a major historical rebuild, I would use a snapshot-and-catch-up approach.

Implementation steps:

1. Capture a consistent source snapshot and its corresponding CDC position, W0.
2. Continue normal CDC ingestion into production and retain raw CDC events.
3. Rebuild the historical table in a separate staging environment as of W0.
4. Replay all source changes after W0 into the rebuilt table.
5. Establish a final cutover watermark W1.
6. Validate that the rebuilt table is complete through W1.
7. Coordinate a short write barrier or equivalent transactional handoff.
8. Publish the rebuilt version and resume applying CDC changes after W1.

This avoids losing updates that occurred during the backfill.

The watermark may be a vector of offsets or source positions rather than a single global value.

[data-warehouse-diagram:warehouse-backfill-snapshot-catchup]

### 5.6 Use partition-level isolation

Suppose the backfill processes historical orders from 2023, while CDC primarily updates current orders from 2026.

I can process and publish non-overlapping partitions independently.

However, I must not assume that historical partitions are immutable.

For example, a customer might receive a refund today for an order created last year. That CDC update affects a historical partition.

For Iceberg-based tables, I would use snapshot isolation, appropriate conflict validation, bounded retries and coordinated writes or partition ownership where necessary.

I would avoid unconditional partition overwrites if CDC can modify those same partitions.

[data-warehouse-diagram:warehouse-backfill-partition-overlap]

### 5.7 Handle business logic corrections differently

Version-aware merging works well when replaying historical source events, but it does not solve every backfill scenario.

Suppose the source version is 200, and I discover that the interest calculation applied to that version was incorrect.

The source version has not changed, but the derived result must change.

I would separately maintain:

Maintain `source_version`, `transformation_version`, `pipeline_run_id` and `processed_at` separately.

For example:

| Source version | Transformation version | Interest |
| -------------- | ---------------------- | -------- |
| 200            | 1                      | ₹1,000   |
| 200            | 2                      | ₹1,200   |

A correction with the same source version and a newer approved transformation version may replace the derived result.

However, transformation version 2 applied to source version 100 must not overwrite current-state data derived from source version 200.

For SCD Type 2, I would reconstruct the affected historical intervals, validate their boundaries and update dependent facts where required, rather than simply applying current-state merge rules.

[data-warehouse-diagram:warehouse-backfill-logic-correction]

## 6. How would you make the backfill resumable?

A large backfill may execute for hours or days. Failures are inevitable.

The system should be designed such that restarting a backfill does not mean restarting from the beginning.

### 6.1 Create a backfill control table

```sql
CREATE TABLE backfill_control (
    run_id                 VARCHAR(100) NOT NULL,
    batch_id               VARCHAR(100) NOT NULL,
    table_name             VARCHAR(200) NOT NULL,
    range_start            TIMESTAMPTZ NOT NULL,
    range_end              TIMESTAMPTZ NOT NULL,
    snapshot_watermark     VARCHAR(200) NOT NULL,
    input_manifest         TEXT NOT NULL,
    schema_version         VARCHAR(50) NOT NULL,
    transformation_version VARCHAR(50) NOT NULL,
    configuration_version  VARCHAR(50) NOT NULL,
    status                 VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    attempt_count          INTEGER NOT NULL DEFAULT 0,
    worker_id              VARCHAR(100),
    fencing_token          BIGINT NOT NULL DEFAULT 0,
    lease_expires_at       TIMESTAMPTZ,
    target_commit_id       VARCHAR(500),
    records_read           BIGINT,
    records_written        BIGINT,
    started_at             TIMESTAMPTZ,
    completed_at           TIMESTAMPTZ,
    error_message          VARCHAR(4000),
    PRIMARY KEY (run_id, batch_id),
    CHECK (range_end > range_start),
    CHECK (attempt_count >= 0 AND fencing_token >= 0),
    CHECK (status IN ('PENDING', 'RUNNING', 'FAILED', 'COMPLETED'))
);
```

The control table stores execution progress for each batch.

I would preferably keep this metadata in a transactional control store that enforces uniqueness and supports atomic task claiming.

### 6.2 Track progress at batch level

[data-warehouse-diagram:warehouse-backfill-progress]

Example control records:

| Batch | Date  | Status    | Attempts | Records |
| ----- | ----- | --------- | -------- | ------- |
| B001  | Jan 1 | COMPLETED | 1        | 10M     |
| B002  | Jan 2 | COMPLETED | 1        | 12M     |
| B003  | Jan 3 | FAILED    | 2        | —       |
| B004  | Jan 4 | PENDING   | 0        | —       |
| B005  | Jan 5 | PENDING   | 0        | —       |

After a restart, the orchestrator processes B003, B004 and B005. It does not reprocess B001 and B002 unnecessarily.

### 6.3 Define a batch execution state machine

A batch should be marked completed only after its assigned output has been durably committed and validated. For a staged rebuild, COMPLETED means a validated staging batch; global production publication is a separate coordinated state after every required batch and CDC catch-up have passed. Do not expose individually completed staging batches as a partially rebuilt financial product.

[data-warehouse-diagram:warehouse-backfill-batch-state]

### 6.4 Make operations idempotent

Consider the following failure:

- A batch writes 10 million records successfully.
- The application crashes before updating the checkpoint.
- The orchestrator retries the batch.
- Another 10 million records are inserted.

The result is 10 million duplicate records.

To prevent this, I would implement deterministic batch IDs, idempotent `MERGE` operations, unique event identifiers, transactional publication and repeatable partition replacement where safe.

Example batch ID:

Use a canonical structured identity such as `(run_id, table_name, range_start, range_end)` bound to an immutable manifest, schema, configuration and transformation version. Encode it unambiguously; reuse the same logical run/batch identity on retry. The short B003-style labels below are illustrative control IDs.

When the target data and checkpoint reside in the same transactional system, they can sometimes be committed together. The following is a transaction outline, not an executable recovery script: the commented MERGE must be replaced with the real target write plus target-side batch commit marker, and the completion update must validate the live claim/fence and affect exactly the intended row. Never run a marker-only outline to report an unwritten batch as completed.

```text
BEGIN;

-- Perform the idempotent target MERGE.

UPDATE backfill_control
SET status = 'COMPLETED',
    completed_at = CURRENT_TIMESTAMP
WHERE run_id = 'BF001'
  AND batch_id = 'B003';

COMMIT;
```

If the checkpoint resides in PostgreSQL and the data resides in Iceberg or another warehouse, this transaction is not automatically atomic across both systems.

I would then use a durable target-side commit marker or snapshot identifier, combined with reconciliation during retries.

[data-warehouse-diagram:warehouse-backfill-commit-gap]

### 6.5 Prevent duplicate task execution

Multiple workers should not claim the same batch simultaneously.

For a PostgreSQL control store, I could use transactional row claiming. Bind :run_id and :worker_id through the database driver; the named placeholders below are not literal server SQL. Keep the claim transaction short. This example adds a worker lease and incrementing fencing token to the control table:

```sql
WITH next_batch AS (
    SELECT run_id, batch_id
    FROM backfill_control
    WHERE status = 'PENDING'
      AND run_id = :run_id
    ORDER BY range_start, batch_id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
)
UPDATE backfill_control AS c
SET status = 'RUNNING',
    attempt_count = c.attempt_count + 1,
    fencing_token = c.fencing_token + 1,
    worker_id = :worker_id,
    lease_expires_at = CURRENT_TIMESTAMP + INTERVAL '5 minutes',
    started_at = CURRENT_TIMESTAMP
FROM next_batch AS b
WHERE c.run_id = b.run_id
  AND c.batch_id = b.batch_id
RETURNING c.*;
```

In production, I would also implement worker leases, heartbeats, fencing tokens and expired-lease recovery so a crashed worker does not leave a batch permanently in the `RUNNING` state.

[data-warehouse-diagram:warehouse-backfill-fencing]

### 6.6 Freeze the backfill inputs

Every batch should process a deterministic set of inputs.

I would store the source snapshot ID, CDC offset range, input file manifest, schema version, transformation code version and configuration version.

Otherwise, a retry might process different data from the original attempt, making reconciliation and debugging difficult.

[data-warehouse-diagram:warehouse-backfill-frozen-inputs]

## 7. How would you estimate the additional processing cost?

Historical backfills can be significantly more expensive than normal incremental processing.

The cost is not simply the amount of historical data multiplied by a storage or compute rate.

### 7.1 Identify all cost components

**Total cost = compute + storage + network + requests + maintenance + retries + validation + downstream refreshes.** Include source/target scan charges in the applicable compute or scan component without double-counting them.

| Cost component        | Description                                     |
| --------------------- | ----------------------------------------------- |
| Compute               | Spark workers, warehouses, nodes, slots or RPUs |
| Storage               | Staging tables, snapshots, intermediate outputs |
| Network               | Cross-region or cross-cloud transfers           |
| API requests          | Object storage reads and writes                 |
| Warehouse scans       | Source and target table scans                   |
| Maintenance           | Compaction, clustering, vacuuming               |
| Validation            | Counts, checksums and reconciliation queries    |
| Retries               | Failed and repeated processing                  |
| Downstream processing | Aggregate and materialized view refreshes       |

### 7.2 Run a representative pilot batch

Suppose the full backfill contains 120 TB of data.

I would first process a representative 1 TB sample.

| Metric                    | Pilot result |
| ------------------------- | ------------ |
| Data processed            | 1 TB         |
| Execution time            | 30 minutes   |
| Compute workers           | 20           |
| Worker cost               | $0.40/hour   |
| Total worker compute cost | $4           |
| Output data               | 300 GB       |

Calculation:

**Pilot worker compute = 20 workers × 0.5 hours × $0.40/worker-hour = $4.**

Estimated cost for 120 TB:

**Linear worker-compute estimate = 120 × $4 = $480.**

Adding a 25% contingency:

**Worker compute with 25% contingency = $480 × 1.25 = $600.**

The $600 estimate covers worker compute with contingency, not the complete backfill cost.

[data-warehouse-diagram:warehouse-backfill-cost-scope]

I would conduct pilot batches across representative data sizes and skew patterns, because execution time may not scale linearly with volume.

### 7.3 Interactive backfill cost and duration estimation

[data-warehouse-diagram:warehouse-backfill-cost-duration]

This estimate excludes storage, driver nodes, network, warehouse-side work, validation and maintenance. Changing worker count requires remeasuring aggregate throughput.


### 7.4 Estimate costs for BigQuery

For on-demand BigQuery workloads:

**On-demand query cost = billable TiB × applicable price per TiB.**

Suppose the estimated billable scans are:

| Operation                    | Data scanned |
| ---------------------------- | ------------ |
| Read historical source       | 120 TiB      |
| Target MERGE scans           | 180 TiB      |
| Intermediate transformations | 60 TiB       |
| Validation                   | 20 TiB       |
| Total                        | 380 TiB      |

Assuming an illustrative rate of $6.25/TiB:

**Illustrative on-demand scan cost = 380 TiB × $6.25/TiB = $2,375.**

The source data is only 120 TiB, but multiple transformation and merge operations result in 380 TiB of total scans.

I would use dry runs, maximum bytes billed, partition pruning and job-level billing metrics to estimate and control this cost.

For capacity-based pricing, costs depend on provisioned and autoscaled capacity over time rather than directly on the bytes scanned by each query.

For example:

**Illustrative additional slot cost = 200 billable slots × 30 hours × $0.06/slot-hour = $360.**

This assumes 200 additionally billable slots for 30 hours at a hypothetical rate of $0.06 per slot-hour.

[data-warehouse-diagram:warehouse-backfill-billing-model]

### 7.5 Estimate costs for Snowflake

Snowflake warehouse compute cost can be estimated using credit consumption.

**Warehouse compute cost = credits/hour × billable hours × price/credit.**

Suppose a standard Medium warehouse consumes four credits per hour and runs for 40 hours.

At an assumed price of $3 per credit:

**Illustrative Snowflake cost = 4 credits/hour × 40 hours × $3/credit = $480.**

For the standard warehouse in this example, runtime billing includes a sixty-second minimum on start/resume and per-second billing afterward; account for warehouse type and generation when estimating the actual rate. [Snowflake compute billing](https://docs.snowflake.com/en/user-guide/cost-understanding-compute).

I would also attach a resource monitor to the dedicated backfill warehouse and configure alerts and suspension thresholds.

### 7.6 Estimate costs for Redshift

For additional provisioned capacity:

**Additional provisioned cost = nodes × hours × node hourly rate.**

Example:

**Illustrative provisioned cost = 4 nodes × 40 hours × $3/node-hour = $480.**

For Redshift Serverless:

**Serverless compute cost = billable RPU-hours × RPU hourly rate.**

Example:

**Illustrative Serverless cost = 64 RPUs × 20 billable hours × $0.40/RPU-hour = $512.**

These rates are hypothetical examples, not current provider quotations. Actual costs depend on region, edition, node type, contractual discounts, existing capacity and workload behavior.

### 7.7 Distinguish marginal cost from allocated cost

Suppose the company already pays for 500 committed BigQuery slots and has 200 unused slots overnight.

The backfill might consume the idle slots without increasing the immediate compute bill.

However, it still has:

- Opportunity cost.
- Potential interference with unexpected workloads.
- Additional storage and maintenance costs.
- An attributable share of committed capacity.

I would report both the incremental cloud bill and the total attributable cost of the backfill.

[data-warehouse-diagram:warehouse-backfill-marginal-cost]

### 7.8 Implement cost controls

I would configure a maximum backfill budget, job labels or query tags, resource monitors, reservation autoscaling limits, maximum worker counts, temporary data retention and cost alerts.

I would also implement a budget-aware scheduler that stops submitting additional batches once the approved budget is exhausted, allowing authorized operators to review and resume the workload.

## 8. How would you validate the backfill without disrupting dashboards?

Completing the processing successfully does not guarantee that the resulting data is correct.

I would validate the output in staging before publishing it.

### Validation framework

| Validation                   | Purpose                                   |
| ---------------------------- | ----------------------------------------- |
| Record counts                | Detect missing or unexpected records      |
| Distinct primary key counts  | Detect duplicates                         |
| Source version comparison    | Detect stale overwrites                   |
| Financial aggregates         | Validate monetary correctness             |
| Partition completeness       | Detect missing historical ranges          |
| Delete reconciliation        | Prevent deleted records from reappearing  |
| Referential integrity        | Detect orphaned facts                     |
| CDC watermark reconciliation | Ensure concurrent updates are preserved   |
| SCD interval validation      | Detect overlaps and missing versions      |
| Dashboard regression tests   | Validate business metrics and performance |

For a financial data warehouse, I would compare revenue, principal balances, outstanding amounts, interest, repayments and transaction totals against authoritative source data and approved business definitions.

Example:

```sql
WITH transaction_totals AS (
    SELECT business_date, currency_code, legal_entity_id,
        COUNT(*) AS transaction_count,
        COUNT(*) - COUNT(transaction_amount) AS missing_amount_rows,
        CASE WHEN COUNT(*) = COUNT(transaction_amount)
             THEN SUM(transaction_amount) END AS total_amount
    FROM staging_financial_transactions
    GROUP BY business_date, currency_code, legal_entity_id
), balance_totals AS (
    SELECT business_date, currency_code, legal_entity_id,
        COUNT(*) AS account_snapshot_count,
        COUNT(*) - COUNT(outstanding_balance) AS missing_balance_rows,
        CASE WHEN COUNT(*) = COUNT(outstanding_balance)
             THEN SUM(outstanding_balance) END AS total_balance
    FROM staging_account_balance_snapshots
    GROUP BY business_date, currency_code, legal_entity_id
)
SELECT
    COALESCE(t.business_date, b.business_date) AS business_date,
    COALESCE(t.currency_code, b.currency_code) AS currency_code,
    COALESCE(t.legal_entity_id, b.legal_entity_id) AS legal_entity_id,
    t.transaction_count, t.missing_amount_rows, t.total_amount,
    b.account_snapshot_count, b.missing_balance_rows, b.total_balance
FROM transaction_totals t
FULL OUTER JOIN balance_totals b
    ON t.business_date = b.business_date
    AND t.currency_code = b.currency_code
    AND t.legal_entity_id = b.legal_entity_id;
```

The example deliberately separates transaction flow from balance snapshots. Require one validated transaction row per transaction key and one account balance row per account/as-of date/currency/legal entity; never sum a repeated account balance once per transaction or across dates. Require non-NULL grouping keys and complete source populations before aggregation. The FULL OUTER JOIN retains transaction-only and balance-only groups; missing components remain NULL, and any missing monetary input blocks certification through its count. Compare against authoritative totals at the same grain, currency, entity, business rules and source watermark. Counts alone cannot detect a wholly missing group, so reconcile against an expected manifest/population too.

[data-warehouse-diagram:warehouse-backfill-financial-validation]

I would publish the corrected dataset through an atomic or coordinated version switch where supported, retaining the prior version for rollback.

If rollback is required after new CDC events have been applied, those events must be preserved and replayed against the restored version. Simply restoring an older snapshot could lose valid production updates.

[data-warehouse-diagram:warehouse-backfill-publication]

## 9. End-to-end production implementation example

Suppose an incorrect revenue calculation has affected three years of financial data.

### Requirements

| Parameter                        | Requirement                 |
| -------------------------------- | --------------------------- |
| Historical data                  | 120 TB                      |
| Production dashboard P95 latency | Under 3 seconds             |
| CDC freshness                    | Under 60 seconds            |
| Backfill deadline                | 10 days                     |
| Data consistency                 | No missing or stale updates |
| Maximum additional budget        | $2,000                      |

I would implement the following workflow.

[data-warehouse-diagram:warehouse-backfill-end-to-end]

The backfill orchestrator would look conceptually like this:

```python
def run_backfill_controller(services, *, initial_concurrency=0, max_concurrency=4):
    # Conceptual service interface: not a standalone scheduler implementation.
    current_concurrency = initial_concurrency
    while services.has_pending_or_running_batches():
        metrics = services.collect_fresh_production_metrics()
        current_concurrency = adjust_backfill_concurrency(
            metrics, current_concurrency, max_concurrency,
        )
        # Include cost already incurred AND reserved for in-flight work.
        if services.budget_exhausted_including_reservations():
            services.pause_new_submissions()
            services.alert_operations_team()
            break
        if current_concurrency == 0:
            services.pause_new_submissions()
            services.wait_for_next_health_interval()
            continue
        available = max(0, current_concurrency - services.running_batch_count())
        # Claim transactionally with leases/fencing and reserve estimated budget.
        batches = services.claim_with_budget_reservation(limit=available)
        for batch in batches:
            services.submit_backfill_task(batch)
        services.wait_for_next_health_interval()
```

Each individual task would:

```python
def execute_backfill_batch(batch, services):
    # COMPLETED here means a validated staging batch, not global publication.
    # The final snapshot/CDC handoff is coordinated after all required batches.
    commit = services.find_staging_commit(batch.id, batch.input_version)
    if commit is not None:
        services.validate_existing_commit(commit, batch)
        services.reconcile_checkpoint(batch, commit)
        return
    services.assert_current_lease_and_fence(batch)
    source_data = services.read_frozen_inputs(batch)
    transformed_data = services.transform(
        source_data, version=batch.transformation_version,
    )
    staging_data = services.write_isolated_candidate(transformed_data, batch.id)
    services.validate_data(staging_data, batch)
    # Persist the data and its immutable batch/input/transform commit marker.
    # The target must enforce the fence at commit time, not only in this process.
    commit = services.commit_staging_idempotently(staging_data, batch)
    services.mark_batch_completed_if_current_fence(batch, commit)
```

These functions illustrate injected service interfaces; they are not a standalone scheduler. Implement transactional claims, budget reservations, fresh telemetry, hysteresis/cooldowns, target-side fencing, error handling and asynchronous task reconciliation in those services. The controller updates its concurrency target each interval and includes already-running tasks when calculating new submissions. A reduced cap drains work by withholding new submissions rather than killing transactions. Staging batch completion does not authorize production publication; use the separate CDC-aligned final handoff.

## 10. Production monitoring and alerting

I would create a centralized monitoring dashboard containing both production health and backfill progress.

[data-warehouse-diagram:warehouse-backfill-monitoring]

Alerts would cover dashboard SLA violations, increasing CDC lag, failed batches, stalled progress, transaction conflicts, unexpected data discrepancies, excessive costs and predicted deadline violations.

## 11. Important design trade-offs

| Design decision            | Advantage                                    | Disadvantage                                |
| -------------------------- | -------------------------------------------- | ------------------------------------------- |
| Dedicated compute          | Strong workload isolation                    | Additional compute cost                     |
| Shared idle compute        | Lower incremental cost                       | Potential resource contention               |
| Small batches              | Easy recovery and short transactions         | Higher orchestration overhead               |
| Large batches              | Higher potential throughput                  | Expensive retries and longer locks          |
| Fixed throttling           | Simple implementation                        | Cannot adapt to changing demand             |
| Adaptive throttling        | Better production protection                 | More operational complexity                 |
| Direct production MERGE    | Lower temporary storage                      | Greater contention and consistency risks    |
| Staging and version switch | Consistent publication and easier validation | Additional storage and cutover complexity   |
| Off-peak execution         | Reduced production impact                    | Longer completion time                      |
| Continuous execution       | Faster overall completion                    | Requires stronger resource isolation        |
| Physical deletes           | Lower retained metadata                      | Risk of historical record resurrection      |
| Soft deletes or tombstones | Reliable replay and ordering                 | Additional storage and retention management |

## 12. Common mistakes to avoid

1. Running historical backfills on the production CDC cluster without resource limits.
2. Processing several years of data in a single transaction.
3. Assuming separate compute eliminates concurrent-write conflicts.
4. Performing unconditional `MERGE` operations that overwrite newer records.
5. Using processing timestamps instead of reliable source ordering metadata.
6. Overwriting historical partitions that still receive CDC updates.
7. Restarting the entire backfill after a partial failure.
8. Marking batches completed before data is durably committed.
9. Publishing partially rebuilt financial aggregates.
10. Estimating costs using only raw source data volume.
11. Ignoring deletion events and resurrecting deleted records.
12. Restoring older snapshots without accounting for subsequent CDC changes.

[data-warehouse-diagram:warehouse-backfill-guardrails]

## 13. Interview-ready answer

If a historical backfill is affecting production dashboards, I would first pause new backfill batches and analyze whether the problem is caused by compute contention, storage I/O, transaction conflicts, excessive query scans, or increased CDC lag.

I would then isolate the backfill workload using dedicated Snowflake warehouses, BigQuery slot reservations, Redshift WLM queues or separate Spark clusters, depending on the architecture.

I would divide historical processing into smaller deterministic batches and implement adaptive throttling based on dashboard latency, CDC freshness, resource utilization and query queue times. Business-critical workloads would receive dedicated capacity or higher scheduling priority.

To prevent conflicts with ongoing CDC updates, I would use source sequence numbers, version-aware merges, deletion tombstones and transactional publication. For large-scale rebuilds, I would capture a consistent snapshot watermark, rebuild data in staging, replay subsequent CDC events and perform a coordinated cutover.

I would make the backfill resumable using a durable control table, batch-level checkpoints, idempotent transformations and commit reconciliation. Failed batches could be retried independently without duplicating data or restarting the entire job.

Finally, I would estimate processing costs using representative pilot batches, monitor actual resource consumption and enforce budget limits. Before publishing the corrected data, I would validate record-level completeness, financial aggregates, CDC watermarks and dashboard performance.

**The fundamental design principle is that a historical backfill should be treated as a low-priority, independently managed, restartable workload that must preserve production availability and data correctness throughout its execution.**
