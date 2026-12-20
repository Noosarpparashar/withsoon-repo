# How would you size compute resources across Redshift, Snowflake, and BigQuery?

Compute resource sizing is the process of determining the optimal amount of processing power, memory, storage bandwidth, network bandwidth, and workload concurrency capacity required to meet business SLAs at the lowest sustainable cost.

The objective is not simply to provision enough resources to process the entire data warehouse. It is to ensure that:

- ETL and ELT pipelines complete within their processing windows.
- Business dashboards meet response-time SLAs.
- Concurrent users do not significantly degrade performance.
- Large analytical queries receive sufficient CPU and memory.
- Unexpected workload spikes can be accommodated.
- Compute resources are not unnecessarily idle.
- The architecture supports future data and workload growth.

A 500 TB data warehouse that processes only 2 TB daily may require significantly less compute than a 50 TB warehouse that repeatedly processes 30 TB every hour.

**Compute sizing should primarily be driven by workload characteristics, processing deadlines, concurrency, and resource utilization rather than total stored data alone.**

## 1. Understanding compute resources across the three platforms

Although Redshift, Snowflake, and BigQuery are distributed analytical data warehouses, their compute provisioning models differ considerably.

[data-warehouse-diagram:compute-sizing-models]

Conceptual compute and storage architecture; physical implementation details differ by platform.

| Feature                   | Redshift                                 | Snowflake                     | BigQuery                         |
| ------------------------- | ---------------------------------------- | ----------------------------- | -------------------------------- |
| Compute unit              | Nodes or RPUs                            | Virtual warehouse             | Slots                            |
| Compute provisioning      | Provisioned or serverless                | Managed virtual warehouses    | On-demand or capacity-based      |
| Scale up                  | Larger nodes or more RPUs                | Larger warehouse              | More slot capacity               |
| Scale out                 | Additional nodes or concurrency scaling  | Additional warehouse clusters | Additional slots or reservations |
| Workload isolation        | WLM, clusters, workgroups                | Separate warehouses           | Reservations and assignments     |
| Compute billing           | Node-hours or RPU-hours                  | Credits                       | Slot-hours or bytes processed    |
| Infrastructure visibility | Relatively high for provisioned clusters | Abstracted                    | Highly abstracted                |
| Storage separation        | RA3, RG and Serverless                   | Yes                           | Yes                              |

There is no reliable direct conversion between an RPU, a Snowflake credit, a Redshift node, and a BigQuery slot. Equivalent capacity must be determined through representative workload benchmarks.

## 2. Common compute-sizing methodology

Before choosing a platform-specific configuration, I would collect functional and non-functional workload requirements.

### 2.1 Understand the data characteristics

| Parameter                   | Example enterprise workload |
| --------------------------- | --------------------------- |
| Total warehouse size        | 100 TB                      |
| Daily incremental ingestion | 2 TB                        |
| Daily updates and deletes   | 300 GB                      |
| Largest fact table          | 40 TB                       |
| Daily data growth           | 1 TB net                    |
| Data retention              | 5 years                     |
| Frequently accessed data    | 15 TB                       |
| Largest join input          | 5 TB                        |
| Monthly backfill            | 20 TB                       |

The important distinction is between:

- Total stored data.
- Frequently accessed data.
- Data processed per query.
- Intermediate data generated during execution.
- Data transferred between distributed workers.
- Data written during transformations.

A query reading 500 GB and generating 5 TB of intermediate join results can require more resources than a query scanning 2 TB and performing a simple aggregation.

[data-warehouse-diagram:compute-sizing-methodology]

### 2.2 Understand workload characteristics

| Workload                  | Volume         | SLA                                   |
| ------------------------- | -------------- | ------------------------------------- |
| Data ingestion            | 2 TB/day       | 1 hour                                |
| Heavy ETL transformations | 100 jobs/day   | 2 hours per batch window              |
| BI dashboards             | 200 users      | P95 under 5 seconds                   |
| Ad hoc analytics          | 50 users       | Under 60 seconds for standard queries |
| CDC processing            | Continuous     | Under 5 minutes                       |
| Historical backfills      | 20 TB/month    | Under 12 hours                        |
| Financial reporting       | Month-end peak | Under 1 hour                          |

I would collect at least 30 days of historical workload metrics, including month-end or quarter-end processing where applicable.

### 2.3 Calculate required processing throughput

Suppose an ETL pipeline must process 5 TB of data within two hours.

**Required logical throughput = input data volume / processing window.**

**5,000,000 decimal MB / 7,200 seconds**

**= 694.44 MB/s.**

However, this is only the logical input throughput.

Suppose the job also performs joins, sorting, aggregations, intermediate writes, and distributed redistribution, producing an effective processing amplification of 3.

**Effective throughput = logical throughput × amplification factor.**

**= 2,083.33 MB/s for three-fold amplification.**

This is a planning approximation, not a literal hardware bandwidth requirement. Actual CPU, memory, network, and storage demands should be measured separately.

With a target utilization of 70%:

**Provisioned processing capacity = effective throughput / target utilization.**

**≈ 2,976.19 MB/s at seventy percent utilization.**

[data-warehouse-diagram:compute-sizing-throughput]

Illustrative sizing model using decimal TB. Validate against actual workload measurements.

### 2.4 Conduct representative benchmarking

I would not finalize compute sizing using theoretical calculations alone.

The benchmarking process should include:

1. Select representative small, medium, and large queries.
2. Use production-scale data with realistic key distributions.
3. Execute queries independently to measure single-query performance.
4. Execute concurrent workloads to measure throughput and queuing.
5. Test multiple compute configurations.
6. Measure cold-cache and warm-cache performance separately.
7. Compare latency, resource consumption, throughput, and cost.
8. Select the least expensive configuration that consistently satisfies the SLA.

[data-warehouse-diagram:compute-sizing-benchmark]

## 3. How would you determine Redshift node count?

Amazon Redshift provides two primary compute provisioning models:

- **Provisioned Redshift:** Select node type and number of compute nodes.
- **Redshift Serverless:** Configure compute capacity using Redshift Processing Units (RPUs).

### 3.1 Understand the node architecture

In a provisioned Redshift cluster, each compute node provides CPU, memory, local storage, network capacity, and execution slices.

Each slice processes a portion of the distributed workload.

For example, an `ra3.4xlarge` node provides 12 vCPUs, 96 GiB of memory, and four default slices. Redshift also offers newer RG node families, which should be evaluated alongside RA3 for new deployments.

| Resource                  | 4 RA3.4xlarge nodes | 8 RA3.4xlarge nodes | 16 RA3.4xlarge nodes |
| ------------------------- | ------------------- | ------------------- | -------------------- |
| vCPUs                     | 48                  | 96                  | 192                  |
| Memory                    | 384 GiB             | 768 GiB             | 1,536 GiB            |
| Default slices            | 16                  | 32                  | 64                   |
| Relative compute capacity | 1x                  | 2x                  | 4x                   |

The aggregate memory is not available as a single shared memory pool. Each node and execution slice must process its assigned workload, making balanced data distribution extremely important.

[data-warehouse-diagram:compute-sizing-redshift-architecture]

### 3.2 Determine node count based on processing capacity

Assume benchmarking demonstrates that one node contributes approximately 350 MB/s of effective processing throughput for a representative workload.

Required effective throughput:

**Required effective throughput ≈ 2,083 MB/s.**

Target utilization:

**Target utilization = 70 percent.**

Estimated node count:

**N = ceil(required throughput / (measured throughput per node × target utilization)).**

**N = ceil(2,083 / (350 × 0.70)) = 9 nodes.**

Approximately nine nodes would be required under this simplified model.

However, distributed query performance does not scale perfectly linearly because of:

- Inter-node communication.
- Data redistribution during joins.
- Data skew.
- Leader-node processing.
- Storage bandwidth.
- Serial execution stages.
- Query concurrency.

Therefore, I would benchmark supported configurations around this estimate rather than automatically purchasing nine nodes.

### 3.3 Determine node count based on CPU

Suppose workload measurements estimate peak demand at 80 vCPUs.

At 70% target utilization:

**Required vCPUs = 80 / 0.70 = 114.29.**

For nodes containing 12 vCPUs each:

**Required nodes = ceil((80 / 0.70) / 12) = 10.**

Approximately ten nodes are needed from a CPU perspective, assuming reasonably balanced execution.

### 3.4 Determine node count based on memory

Consider an ETL workload containing concurrent hash joins and aggregations.

| Operation                    | Estimated working memory |
| ---------------------------- | ------------------------ |
| Large fact-to-dimension join | 120 GiB                  |
| Customer aggregation         | 80 GiB                   |
| Concurrent MERGE operations  | 100 GiB                  |
| BI query workload            | 60 GiB                   |
| Other processing             | 40 GiB                   |
| **Total**                    | **400 GiB**              |

Assuming a preliminary usable-memory target of 70%:

**Memory estimate: N = ceil(400 / (96 × 0.70)) = 6 nodes.**

Six nodes would satisfy the aggregate memory estimate.

However, six nodes might still be insufficient if a single slice receives a disproportionate amount of data or individual queries receive insufficient memory through workload management.

Actual memory sizing must be validated using query spilling metrics.

### 3.5 Determine node count based on storage

For older storage-coupled node families, local storage capacity is a major sizing constraint.

With RA3 and RG managed storage, storage and compute can be scaled more independently, although node-type and cluster-level managed storage limits still apply.

This means that:

- A 100 TB warehouse does not necessarily require a large compute cluster.
- Frequently accessed data and cache behavior still influence performance.
- Temporary intermediate results can consume substantial local disk resources.
- Heavy remote-storage reads can affect query latency.

### 3.6 Combine all sizing constraints

A useful preliminary sizing model is:

**Required nodes = max(CPU nodes, memory nodes, throughput nodes, storage nodes, concurrency nodes).**

[data-warehouse-diagram:compute-sizing-redshift-constraints]

This is an initial engineering estimate. The final configuration must satisfy supported cluster configurations, memory-per-query constraints, and benchmark results.

### 3.7 Benchmark different node counts

Suppose the business requires all critical ETL processing to complete within 120 minutes, while BI dashboard P95 latency must remain under five seconds.

Hypothetical benchmark results:

| Configuration | ETL duration | BI P95 latency | ETL node-hours | SLA met? |
| ------------- | ------------ | -------------- | -------------- | -------- |
| 4 nodes       | 190 min      | 14 sec         | 12.67          | No       |
| 6 nodes       | 125 min      | 8 sec          | 12.50          | No       |
| 8 nodes       | 100 min      | 5.8 sec        | 13.33          | No       |
| 10 nodes      | 80 min       | 4.2 sec        | 13.33          | Yes      |
| 12 nodes      | 72 min       | 3.8 sec        | 14.40          | Yes      |
| 16 nodes      | 65 min       | 3.5 sec        | 17.33          | Yes      |

[data-warehouse-diagram:compute-sizing-redshift-benchmark]

I would initially select ten nodes because this is the smallest tested configuration that meets both ETL and BI SLAs.

Increasing from ten to sixteen nodes increases compute capacity by 60%, but ETL execution improves by only approximately 19%.

This is an example of **diminishing returns from horizontal scaling**.

For a continuously running provisioned cluster, actual billing depends on total cluster uptime, not just the ETL node-hours shown above.

## 4. How would you determine Redshift Serverless RPU capacity?

### 4.1 What is an RPU?

RPU stands for Redshift Processing Unit.

Unlike provisioned Redshift, where users select physical node types and counts, Redshift Serverless abstracts infrastructure provisioning behind RPUs.

The important configuration parameters are:

| Parameter                  | Responsibility                                               |
| -------------------------- | ------------------------------------------------------------ |
| Base capacity              | Starting compute capacity for the workgroup                  |
| Maximum capacity           | Upper boundary for automatic compute scaling                 |
| Maximum RPU-hours          | Compute consumption limit                                    |
| Price-performance settings | Influence supported automatic resource optimization behavior |

Redshift Serverless can increase compute capacity in response to workload demand. Available configurations and minimum capacity requirements depend on workload, storage volume, and supported regional limits.

### 4.2 Benchmark different base RPU capacities

Suppose an ETL pipeline processes 2 TB of data.

Illustrative results for an isolated benchmark:

| Configured capacity | Runtime | Estimated RPU-hours | SLA: 45 min |
| ------------------- | ------- | ------------------- | ----------- |
| 32 RPUs             | 80 min  | 42.67               | Fail        |
| 64 RPUs             | 40 min  | 42.67               | Pass        |
| 128 RPUs            | 24 min  | 51.20               | Pass        |
| 256 RPUs            | 18 min  | 76.80               | Pass        |

[data-warehouse-diagram:compute-sizing-rpu-efficiency]

The cost formula for a constant-capacity test is:

**RPU-hours at constant capacity = RPUs × runtime in minutes / 60.**

For 64 RPUs:

**64 × 40 / 60 = 42.67 RPU-hours.**

For 128 RPUs:

**128 × 24 / 60 = 51.2 RPU-hours.**

I would start with 64 RPUs if the workload consistently meets its SLA. If production concurrency makes that capacity insufficient, I would increase the base or allow appropriate automatic scaling.

These calculations assume constant capacity during execution. In production, actual billed consumption must come from serverless usage records because capacity can change dynamically.

### 4.3 Configure workload-specific capacity

| Workload                      | Illustrative base RPUs | Illustrative maximum RPUs |
| ----------------------------- | ---------------------- | ------------------------- |
| Development                   | 8                      | 32                        |
| BI dashboards                 | 32                     | 128                       |
| Production ETL                | 64                     | 256                       |
| Heavy historical processing   | 128                    | 512                       |
| Financial month-end reporting | 128                    | 512                       |

These are benchmark starting points rather than universal AWS recommendations.

For different business workloads, separate workgroups and an appropriate data-sharing architecture can provide stronger compute isolation.

[data-warehouse-diagram:compute-sizing-rpu-isolation]

### 4.4 Monitor actual RPU consumption

```sql
SELECT
    DATE_TRUNC('hour', start_time) AS usage_hour,
    SUM(compute_seconds) / 3600.0 AS consumed_rpu_hours,
    SUM(charged_seconds) / 3600.0 AS charged_rpu_hours,
    MAX(compute_capacity) AS max_interval_average_rpus
FROM sys_serverless_usage
WHERE start_time >= DATEADD(day, -7, GETDATE())
GROUP BY 1
ORDER BY 1;
```

This query separates consumed compute from charged compute. Use charged RPU-hours and the applicable contracted rate for cost estimation; charged values can lag until transactions finish and include billing minimums. The reported capacity is the maximum of one-minute interval averages, not an instantaneous peak. The view retains seven days and requires suitable superuser access; aggregate closed periods and reconcile other billed services separately. [Redshift Serverless usage fields](https://docs.aws.amazon.com/redshift/latest/dg/SYS_SERVERLESS_USAGE.html).

I would analyze:

- Peak compute capacity.
- Frequency of automatic scaling.
- RPU-hours consumed.
- Query execution time.
- Query queuing.
- Local and remote disk spilling.
- ETL SLA violations.
- Cost per completed workload.

If a 32-RPU workgroup consistently requires 128 RPUs during predictable business hours, I would benchmark a higher base capacity and compare total cost, latency, and variability.

### 4.5 Provisioned versus Serverless sizing

| Workload characteristic                       | Preferred starting point |
| --------------------------------------------- | ------------------------ |
| Predictable, continuously running workload    | Provisioned              |
| Highly variable workloads                     | Serverless               |
| Infrequent analytical workloads               | Serverless               |
| Need for node-level infrastructure control    | Provisioned              |
| Rapidly changing concurrency                  | Serverless               |
| Stable workload with long-term commitments    | Evaluate provisioned     |
| Small teams with limited operational capacity | Serverless               |

The final decision should be based on measured cost and performance, not workload labels alone.

## 5. How would you select a Snowflake warehouse size?

Snowflake separates storage from compute. Multiple independent virtual warehouses can access the same underlying data without maintaining separate full copies.

Compute sizing has two dimensions:

**Vertical scaling:** Increasing the size of each warehouse cluster.

**Horizontal scaling:** Increasing the number of clusters in a multi-cluster warehouse.

[data-warehouse-diagram:compute-sizing-snowflake-scaling]

Multi-cluster warehouses are particularly useful for concurrency and are available in Enterprise Edition and higher.

### 5.1 Understand warehouse sizes

The following is the standard Gen1 warehouse credit consumption model. These generation-specific rates are documented in [Snowflake warehouse sizing](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-size); a newly created warehouse may use different generation settings, so the CREATE WAREHOUSE example does not promise these exact rates.

| Warehouse size | Credits/hour per cluster | Relative size |
| -------------- | ------------------------ | ------------- |
| X-Small        | 1                        | 1x            |
| Small          | 2                        | 2x            |
| Medium         | 4                        | 4x            |
| Large          | 8                        | 8x            |
| X-Large        | 16                       | 16x           |
| 2X-Large       | 32                       | 32x           |
| 3X-Large       | 64                       | 64x           |
| 4X-Large       | 128                      | 128x          |
| 5X-Large       | 256                      | 256x          |
| 6X-Large       | 512                      | 512x          |

Warehouse availability and consumption rates can differ by warehouse generation, cloud, and region. Gen2 warehouse rates should be checked separately.

### 5.2 Select warehouse size based on query performance

Suppose a transformation performs:

- A join between two large fact tables.
- Multiple window functions.
- Customer-level aggregation.
- A MERGE into a reporting table.

Benchmark results:

| Warehouse | Runtime | Credits consumed |
| --------- | ------- | ---------------- |
| Small     | 120 min | 4.00             |
| Medium    | 55 min  | 3.67             |
| Large     | 25 min  | 3.33             |
| X-Large   | 15 min  | 4.00             |
| 2X-Large  | 11 min  | 5.87             |

[data-warehouse-diagram:compute-sizing-snowflake-efficiency]

The compute consumption formula is:

**Credits = credits per cluster-hour × running cluster-hours.**

For a Large warehouse:

**8 × 25 / 60 = 3.33 credits.**

For an X-Large warehouse:

**16 × 15 / 60 = 4 credits.**

If the SLA is 30 minutes, the Large warehouse is the most economical tested configuration.

If the SLA is 20 minutes, the X-Large warehouse is preferable.

**A larger warehouse does not necessarily cost more per completed job.** If the job finishes proportionally faster, total compute consumption may remain constant or decrease.

The calculations assume isolated warehouse runtime without additional idle periods or other concurrent jobs.

### 5.3 Select warehouse size based on workload type

| Workload                         | Initial benchmark size                      |
| -------------------------------- | ------------------------------------------- |
| Development                      | X-Small                                     |
| Simple reporting                 | X-Small or Small                            |
| Standard BI dashboards           | Small or Medium                             |
| Incremental ETL                  | Small or Medium                             |
| Large fact-table transformations | Large or X-Large                            |
| Multi-terabyte joins             | Large to 2X-Large                           |
| Historical backfills             | X-Large or larger                           |
| High-concurrency BI              | Appropriately sized multi-cluster warehouse |

I would start with the smallest plausible warehouse and scale upward based on observed performance.

### 5.4 Detect memory limitations

Suppose a Medium warehouse executes a large join.

| Metric            | Medium | Large  |
| ----------------- | ------ | ------ |
| Execution time    | 70 min | 18 min |
| Local disk spill  | 100 GB | 10 GB  |
| Remote disk spill | 250 GB | 0 GB   |
| Estimated credits | 4.67   | 2.40   |

The Medium warehouse does not have sufficient working memory for efficient execution.

Increasing the warehouse size reduces spilling and substantially improves execution time.

In this situation, vertical scaling improves both performance and cost.

### 5.5 Detect concurrency limitations

Suppose a Medium warehouse executes an individual BI query in two seconds.

During business hours:

- 100 users access dashboards.
- Queries wait in a warehouse queue.
- Execution time remains two seconds.
- End-to-end latency increases to 25 seconds.

The problem is primarily concurrency, not individual query complexity.

Increasing the warehouse size may help, but a multi-cluster warehouse is often better suited to handling independent concurrent queries.

```sql
CREATE WAREHOUSE BI_WH
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    MIN_CLUSTER_COUNT = 1
    MAX_CLUSTER_COUNT = 4
    SCALING_POLICY = 'STANDARD'
    AUTO_SUSPEND = 300
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

This configuration allows Snowflake to start additional clusters as demand increases.

The maximum cluster count provides a cost and capacity boundary, although reaching that boundary can still result in query queuing.

### 5.6 Estimate multi-cluster warehouse consumption

Assume a Medium warehouse consumes four credits per running cluster-hour.

| Time interval | Active clusters | Duration     | Credits |
| ------------- | --------------- | ------------ | ------- |
| 6 AM–9 AM     | 1               | 3 hours      | 12      |
| 9 AM–12 PM    | 3               | 3 hours      | 36      |
| 12 PM–4 PM    | 2               | 4 hours      | 32      |
| 4 PM–6 PM     | 1               | 2 hours      | 8       |
| **Total**     |                 | **12 hours** | **88**  |

If all four clusters ran continuously for twelve hours:

**4 clusters × 4 credits/cluster-hour × 12 hours = 192 credits.**

Dynamic cluster scaling consumes 88 credits in this example instead of 192.

This represents approximately 54% lower compute consumption compared with the hypothetical four-cluster fixed-capacity configuration.

[data-warehouse-diagram:compute-sizing-multi-cluster]

### 5.7 Monitor Snowflake workload performance

```sql
SELECT
    warehouse_name,
    warehouse_size,
    COUNT(*) AS total_queries,

    AVG(execution_time) / 1000
        AS avg_execution_seconds,

    APPROX_PERCENTILE(total_elapsed_time, 0.95) / 1000
        AS p95_elapsed_seconds,

    AVG(queued_overload_time) / 1000
        AS avg_queue_seconds,

    SUM(bytes_spilled_to_local_storage)
        / POWER(1024, 3) AS local_spill_gib,

    SUM(bytes_spilled_to_remote_storage)
        / POWER(1024, 3) AS remote_spill_gib

FROM snowflake.account_usage.query_history

WHERE start_time >= DATEADD(day, -7, CURRENT_TIMESTAMP())
  AND warehouse_name IS NOT NULL
  AND execution_status = 'SUCCESS'

GROUP BY warehouse_name, warehouse_size
ORDER BY remote_spill_gib DESC;
```

Important monitoring views include:

| View                         | Purpose                                 |
| ---------------------------- | --------------------------------------- |
| `QUERY_HISTORY`              | Runtime, queuing, scanning and spilling |
| `WAREHOUSE_LOAD_HISTORY`     | Running and queued query load           |
| `WAREHOUSE_METERING_HISTORY` | Warehouse credit consumption            |
| `QUERY_ATTRIBUTION_HISTORY`  | Attributed query compute consumption    |

Snowflake exposes overload queuing, network transfer, spill volume, and approximate query compute load in query history.

The history query summarizes successful queries only. Include failed/canceled work and actual metering in the full capacity and cost review. Account Usage views can have reporting latency, so I would also use Snowsight and recent-query monitoring during an active production incident.

### 5.8 Configure auto-suspend carefully

Auto-suspend reduces idle compute costs, but suspending a warehouse also removes its local data cache.

| Workload                      | Illustrative auto-suspend policy             |
| ----------------------------- | -------------------------------------------- |
| Development                   | 60 seconds                                   |
| Infrequent ad hoc queries     | 60–120 seconds                               |
| ETL batch jobs                | 60–120 seconds                               |
| Frequently accessed BI        | 300–600 seconds                              |
| Continuous critical reporting | Based on cache and availability requirements |

Snowflake also applies a 60-second minimum billing period whenever a warehouse starts. Excessively aggressive suspension and resumption can therefore increase cost and dashboard latency.

[data-warehouse-diagram:compute-sizing-cache]

## 6. How would you estimate BigQuery slot requirements?

### 6.1 What is a BigQuery slot?

A BigQuery slot is a virtual compute unit representing resources used to execute distributed operations, including CPU, memory, and I/O.

BigQuery dynamically divides queries into stages and assigns slots to execute parallel units of work.

Unlike provisioned Redshift, users do not directly configure:

- Physical machines.
- CPU cores.
- Memory per node.
- Local disk capacity.
- Network bandwidth per worker.

Instead, capacity-based deployments use slot reservations and autoscaling configurations.

### 6.2 Understand how slots execute queries

Each execution stage uses a dynamically determined number of slots. Slot demand changes throughout query execution.

A query can consume hundreds or thousands of slots during highly parallel stages and far fewer slots during less parallel stages.

Therefore, it is incorrect to assume that every query always requires a fixed number of slots.

[data-warehouse-diagram:compute-sizing-bq-stages]

### 6.3 Estimate average slots using slot milliseconds

BigQuery provides `total_slot_ms`, representing the total slot milliseconds consumed by a job.

**Average slots = total slot-milliseconds / execution duration in milliseconds.**

Suppose a query consumes:

**Total slot-milliseconds = 18,000,000.**

Execution duration:

**Execution duration = 60,000 milliseconds.**

Therefore:

**Average slots = 18,000,000 / 60,000 = 300.**

The query consumed an average of 300 slots throughout its execution.

Its total computational work is:

**18,000,000 / 1,000 = 18,000 slot-seconds.**

The peak slot consumption could be significantly higher than 300.

### 6.4 Analyze historical slot consumption

```sql
SELECT
    job_id,
    user_email,
    creation_time,

    TIMESTAMP_DIFF(
        end_time,
        start_time,
        SECOND
    ) AS execution_seconds,

    total_bytes_processed / POW(1024, 4)
        AS processed_tib,

    total_slot_ms / 1000
        AS slot_seconds,

    SAFE_DIVIDE(
        total_slot_ms,
        TIMESTAMP_DIFF(
            end_time,
            start_time,
            MILLISECOND
        )
    ) AS average_slots

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 7 DAY
)
AND job_type = 'QUERY'
AND (statement_type IS NULL OR statement_type != 'SCRIPT')
AND state = 'DONE'
AND error_result IS NULL
AND cache_hit IS NOT TRUE

ORDER BY total_slot_ms DESC;
```

This identifies expensive queries and calculates their average slot consumption.

I exclude parent SCRIPT jobs to avoid double-counting slot usage already represented by child statements. I also exclude cached query results when estimating actual compute requirements.

The region qualifier must match the location of the BigQuery jobs.

### 6.5 Estimate slots based on batch workload requirements

Suppose a production ETL pipeline has 60 jobs that must complete within one hour.

Each job consumes approximately 18,000 slot-seconds.

Total computational demand:

**60 jobs × 18,000 slot-seconds/job = 1,080,000 slot-seconds.**

Available processing window:

**Processing window = 3,600 seconds.**

Minimum average slot requirement:

**Minimum average slots = 1,080,000 / 3,600 = 300.**

With a target utilization of 70%:

**Capacity at seventy percent utilization = 300 / 0.70 = 428.57 slots.**

I would initially benchmark approximately 450–500 slots for this ETL workload.

This assumes that enough tasks can execute in parallel. Dependencies between jobs, serial stages, resource contention, and data skew can increase actual capacity requirements.

### 6.6 Estimate slots based on BI query arrival rate

Suppose:

| Parameter                      | Value            |
| ------------------------------ | ---------------- |
| Peak query arrival rate        | 5 queries/second |
| Average compute work per query | 40 slot-seconds  |
| Target utilization             | 70%              |

Required average slots:

**5 queries/second × 40 slot-seconds/query = 200 average slots.**

With utilization headroom:

**200 / 0.70 = 285.71 slots.**

Approximately 300 slots would be a reasonable initial benchmark for this BI workload.

### 6.7 Worked BigQuery capacity estimate

[data-warehouse-diagram:compute-sizing-bq-capacity]

The ETL estimate is ceil(300 / 0.70) = 429 slots and the BI estimate is ceil(200 / 0.70) = 286 slots. Adding the separately rounded estimates gives 715 slots for overlapping demand. These are average work estimates, not guaranteed peak demand; round to supported reservation settings and benchmark dependencies, bursts and contention.

### 6.8 Measure actual concurrent slot consumption

Average slots per job are insufficient for understanding reservation-level capacity because many jobs can overlap.

I would use `JOBS_TIMELINE` to measure slot usage across concurrent jobs. Each row covers one second, so SUM(period_slot_ms) / 1000 is average concurrent slots for that second. The example includes all query attempts represented by the view and excludes SCRIPT parents without excluding NULL statement types. It summarizes only seconds with job rows, not a zero-filled full-period utilization series. Scope the matching region, approved project visibility and all assigned projects appropriately. [BigQuery timeline fields](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs-timeline).

```sql
WITH slot_usage AS (
    SELECT
        period_start,
        SUM(period_slot_ms) / 1000.0
            AS slots_used

    FROM
        `region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_PROJECT

    WHERE period_start >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 7 DAY
    )
    AND job_type = 'QUERY'
    AND (statement_type IS NULL OR statement_type != 'SCRIPT')

    GROUP BY period_start
)

SELECT
    AVG(slots_used) AS avg_active_slots,

    APPROX_QUANTILES(slots_used, 100)[OFFSET(50)]
        AS p50_slots,

    APPROX_QUANTILES(slots_used, 100)[OFFSET(95)]
        AS p95_slots,

    APPROX_QUANTILES(slots_used, 100)[OFFSET(99)]
        AS p99_slots,

    MAX(slots_used) AS peak_slots

FROM slot_usage;
```

This measures aggregate slot usage for each active second in the selected project. For a full reservation assessment, I would collect usage from all assigned projects or use the appropriate organization-level views.

Idle seconds must also be included when calculating overall utilization across an entire billing period.

[data-warehouse-diagram:compute-sizing-bq-timeline]

Suppose the output is:

| Metric               | Slot consumption |
| -------------------- | ---------------- |
| Average active slots | 240              |
| P50                  | 180              |
| P95                  | 480              |
| P99                  | 650              |
| Maximum              | 950              |

I would evaluate:

- Baseline capacity of approximately 250–400 slots.
- Maximum total reservation capacity of approximately 750–1,000 slots.
- Whether additional autoscaling is necessary during predictable peaks.
- Whether heavy ETL should use a separate reservation.

One important caveat is that consumed slots may underestimate actual demand if workloads are already constrained by insufficient capacity.

Therefore, I would also investigate pending work units, slot contention, and shuffle utilization.

### 6.9 Use BigQuery Slot Estimator

BigQuery provides a native Slot Estimator that uses historical workload information to model the impact of different capacity configurations.

I would use it to evaluate:

- Expected job duration under different slot capacities.
- Historical slot utilization.
- Reservation performance.
- Potential benefits of increasing capacity.
- Whether reducing capacity would still satisfy SLAs.

It is useful for capacity planning, particularly when moving from on-demand to capacity-based pricing.

[data-warehouse-diagram:compute-sizing-slot-estimator]

### 6.10 Design separate BigQuery reservations

[data-warehouse-diagram:compute-sizing-reservations]

Separate workload reservations establish capacity boundaries; the pasted architecture does not supply numeric capacities here. The following concurrency and enterprise examples give their own independent hypothetical values.

This design protects BI capacity from heavy ETL workloads and provides separate capacity boundaries for ad hoc analytics.

Where strict isolation is required, I would configure idle-slot-sharing behavior appropriately. Where cost efficiency is more important, I would allow eligible reservations to benefit from unused capacity.

### 6.11 On-demand versus capacity-based sizing

| Workload                            | Recommended evaluation         |
| ----------------------------------- | ------------------------------ |
| Infrequent queries                  | On-demand                      |
| Unpredictable lightweight analytics | On-demand                      |
| Large recurring ETL workloads       | Capacity-based                 |
| Predictable BI concurrency          | Capacity-based                 |
| Strict workload isolation           | Capacity-based                 |
| High query frequency                | Benchmark capacity-based       |
| Experimentation and exploration     | On-demand or isolated capacity |

On-demand BigQuery charges primarily based on bytes processed for analytical queries. It does not mean that query compute resources are unlimited.

Capacity-based pricing provides more explicit control over compute capacity and workload isolation.

## 7. How would you account for ETL and BI concurrency?

Concurrency sizing is one of the most important aspects of warehouse capacity planning.

A warehouse that successfully executes one complex query may fail to meet SLAs when hundreds of queries execute simultaneously.

### 7.1 Understand the differences between ETL and BI

| Characteristic          | ETL                         | BI                        |
| ----------------------- | --------------------------- | ------------------------- |
| Query complexity        | High                        | Low to medium             |
| Execution duration      | Minutes to hours            | Seconds                   |
| Data volume             | GB to TB                    | MB to GB, sometimes TB    |
| Concurrency             | Controlled by orchestration | User-driven               |
| Memory requirement      | Often high                  | Variable                  |
| Write operations        | Frequent                    | Usually minimal           |
| SLA                     | Batch completion deadline   | Interactive response time |
| Workload predictability | Relatively predictable      | Often bursty              |

Heavy ETL operations can consume resources required by interactive dashboards.

Typical problems include CPU contention, insufficient memory, disk spilling, excessive query queues, storage contention, transaction conflicts, and network saturation.

### 7.2 Calculate expected BI concurrency

Suppose an organization has:

- 1,000 registered BI users.
- 20% active during peak hours.
- 200 concurrently active users.
- Each user refreshes a dashboard every 60 seconds.
- Each dashboard generates six SQL queries.

Query arrival rate:

**Query arrival rate λ = (200 users × 6 queries) / 60 seconds.**

**= 20 queries/second.**

Suppose average query execution time is three seconds.

Using Little's Law:

**Little’s Law: L = λ × W.**

Where:

- `L` = Average number of requests in the system.
- `λ` = Query arrival rate.
- `W` = Average time spent in the system.

Assuming negligible queue time:

**20 queries/second × 3 seconds = 60 simultaneous queries on average.**

The system needs to sustain an average of approximately 60 simultaneously executing queries during peak demand.

If target utilization is 70%:

**60 / 0.70 = 85.71 representative concurrent-query equivalents.**

I would initially benchmark capacity equivalent to approximately 86 concurrent executions of this representative query mix.

This does not mean I would configure 86 Redshift WLM slots or 86 BigQuery slots. Concurrent query count and platform compute units are different concepts.

[data-warehouse-diagram:compute-sizing-concurrency]

### 7.3 Account for synchronized dashboard refreshes

Average arrival rates can hide significant workload spikes.

Suppose all 200 users refresh dashboards at the same time.

**200 users × 6 queries = 1,200 queries in a synchronized burst.**

Instead of receiving 20 evenly distributed queries per second, the warehouse may receive 1,200 queries within a short interval.

Solutions include staggered refresh schedules, shared dashboard caching, materialized aggregates, query deduplication, admission control, and temporary compute scaling.

[data-warehouse-diagram:compute-sizing-refresh-burst]

Two hundred simultaneous dashboard refreshes generate 1,200 queries; uniformly spreading the same refreshes over sixty seconds averages twenty queries/second. The collapsed chart contains no measured arrival series, so no second-by-second peak is inferred.

Reducing synchronized workload spikes can be cheaper than provisioning enough compute to handle every possible burst.

### 7.4 Redshift concurrency management

I would use the following mechanisms.

**Automatic Workload Management (WLM):** Dynamically manage query concurrency and memory allocation in a provisioned cluster.

**Query priorities:** Prioritize business-critical reporting queries over less important processing.

**Concurrency scaling:** Provide additional capacity for supported queries when the primary cluster becomes overloaded.

**Short Query Acceleration:** Reduce the impact of long-running queries on eligible short queries.

**Separate clusters or Serverless workgroups:** Isolate workloads through data sharing or appropriate data-access architecture.

For example:

| Workload              | Priority | Execution strategy                     |
| --------------------- | -------- | -------------------------------------- |
| Executive dashboard   | Highest  | Low-latency BI capacity                |
| Operational reporting | High     | BI workload                            |
| CDC pipelines         | High     | Dedicated or controlled workload       |
| Standard ETL          | Normal   | ETL workload                           |
| Data science          | Low      | Isolated or controlled capacity        |
| Historical backfill   | Lowest   | Separate compute or off-peak execution |

I would avoid increasing query concurrency without considering per-query memory. Allowing more queries to run simultaneously can reduce available resources for each query and cause additional spilling.

### 7.5 Snowflake concurrency management

Snowflake is particularly well suited to compute isolation through separate warehouses.

[data-warehouse-diagram:compute-sizing-snowflake-isolation]

Recommended workload architecture:

| Warehouse     | Size    | Scaling                 |
| ------------- | ------- | ----------------------- |
| `INGEST_WH`   | Small   | Single cluster          |
| `ETL_WH`      | Large   | Single cluster          |
| `BI_WH`       | Medium  | Multi-cluster, 1–4      |
| `ADHOC_WH`    | Small   | Multi-cluster if needed |
| `BACKFILL_WH` | X-Large | On demand               |

Advantages:

- Backfills do not consume BI warehouse compute.
- BI warehouses can scale independently.
- Cost attribution becomes easier.
- ETL warehouses can suspend outside processing windows.

However, independent compute does not eliminate all contention. Concurrent writes, transaction locks, metadata operations, and shared service limits still need to be managed.

### 7.6 BigQuery concurrency management

In BigQuery, I would configure:

- Separate ETL and BI reservations.
- Project-level reservation assignments.
- Appropriate baseline and autoscaling capacity.
- Batch or interactive query priorities.
- Query concurrency targets where supported.
- BI Engine for suitable dashboard workloads.
- Controlled Airflow task parallelism.

For example:

| Reservation  | Baseline slots | Maximum total slots |
| ------------ | -------------- | ------------------- |
| ETL          | 300            | 600                 |
| BI           | 200            | 500                 |
| Data science | 100            | 300                 |
| Backfill     | 0              | 500                 |
| **Total**    | **600**        | **1,900**           |

The maximum capacities do not necessarily represent simultaneously guaranteed physical capacity. Availability, edition, quotas, reservation configuration, and autoscaling behavior must be considered.

### 7.7 Control concurrency at the orchestration layer

Compute scaling should be complemented by pipeline scheduling.

For example, using Airflow:

The repaired example uses Airflow 2 TaskFlow imports and demonstrates admission controls only. Its task bodies deliberately remain placeholders and submit no warehouse work. Implement actual SQL submission, monitoring and failure propagation before production use. The tasks are independent; add real dependencies when required by the data contract.

```python
from datetime import datetime
from airflow.decorators import dag, task


@dag(
    dag_id="warehouse_etl",
    start_date=datetime(2026, 1, 1),
    schedule="0 * * * *",
    catchup=False,
    max_active_runs=1,
    max_active_tasks=10,
)
def warehouse_etl():
    @task(pool="warehouse_heavy_etl", pool_slots=4)
    def process_large_fact():
        # Placeholder: implement and monitor the warehouse transformation.
        pass

    @task(pool="warehouse_standard_etl", pool_slots=1)
    def process_dimension():
        # Placeholder: implement and monitor the dimension transformation.
        pass

    process_large_fact()
    process_dimension()


warehouse_etl()
```

Airflow pools can prevent too many resource-intensive transformations from executing simultaneously.

An orchestration pool might look like this:

| Pool                     | Configured pool slots | Purpose                         |
| ------------------------ | --------------------- | ------------------------------- |
| `warehouse_heavy_etl`    | 20                    | Large joins and transformations |
| `warehouse_standard_etl` | 30                    | Standard processing             |
| `warehouse_backfill`     | 8                     | Historical processing           |
| `warehouse_cdc`          | 10                    | Critical incremental updates    |

Airflow pool slots are logical scheduling units, not warehouse CPU cores or BigQuery slots. They represent relative workload admission weights.

[data-warehouse-diagram:compute-sizing-airflow]

## 8. How much capacity headroom would you maintain?

Capacity headroom is the additional processing capacity maintained beyond expected workload demand.

Without headroom, even small workload increases can cause queue buildup, SLA violations, and pipeline failures.

### 8.1 Recommended starting headroom

These are engineering starting points, not vendor-mandated thresholds.

| Workload                          | Target utilization | Unused capacity headroom |
| --------------------------------- | ------------------ | ------------------------ |
| Predictable batch ETL             | 75–85%             | 15–25%                   |
| Interactive BI                    | 60–70%             | 30–40%                   |
| Critical financial reporting      | 60–70%             | 30–40%                   |
| Highly unpredictable workloads    | 50–65%             | 35–50%                   |
| Non-critical historical backfills | 80–90%             | 10–20%                   |
| Development environments          | Demand-driven      | Minimal fixed headroom   |

For most mixed production workloads, I would initially target **65–75% sustainable utilization**, leaving approximately 25–35% headroom.

The exact target depends on autoscaling speed, SLA criticality, workload variability, memory behavior, and cost.

### 8.2 Understand headroom calculation

Suppose peak sustained demand is 700 units of compute.

With 30% unused capacity headroom:

**Provisioned capacity = demand / (1 − unused-capacity headroom) = 700 / (1 − 0.30).**

**= 1,000 units.**

[data-warehouse-diagram:compute-sizing-headroom]

30% spare capacity is equivalent to provisioning approximately 42.9% above the expected demand.

An important distinction:

**700 × 1.30 = 910 units; unused capacity is 210 / 910 ≈ 23.1 percent.**

Provisioning 910 units adds 30% above demand, but produces only approximately 23.1% unused capacity.

These two definitions of headroom should not be confused.

### 8.3 Why running at 100% utilization is dangerous

As utilization approaches 100%, queueing delay can increase disproportionately.

For illustration, consider a simplified single-server M/M/1 queue.

**Illustrative M/M/1 response time: W = S / (1 − ρ).**

Where:

- `W` = Average total response time.
- `S` = Average service time.
- `ρ` = Resource utilization.

Assuming a one-second average service time:

[data-warehouse-diagram:compute-sizing-queueing]

| Utilization | Illustrative response time |
| ----------- | -------------------------- |
| 70%         | 3.33 sec                   |
| 80%         | 5 sec                      |
| 90%         | 10 sec                     |
| 95%         | 20 sec                     |
| 99%         | 100 sec                    |

Real data warehouses use distributed, multi-server scheduling systems, so this model is not a literal warehouse performance predictor. It demonstrates why queueing delays become increasingly sensitive to additional demand near saturation.

### 8.4 Account for future growth

Suppose:

| Parameter                 | Value             |
| ------------------------- | ----------------- |
| Current sustained demand  | 600 compute units |
| Monthly workload growth   | 5%                |
| Capacity planning horizon | 6 months          |
| Target utilization        | 70%               |

Forecast demand:

**Forecast demand = 600 × (1.05)^6 ≈ 804.06 units.**

Required future capacity:

**Future capacity = (600 × (1.05)^6) / 0.70 ≈ 1,148.65 units, retaining unrounded intermediate values.**

I would plan for approximately 1,150–1,200 equivalent compute units after six months.

[data-warehouse-diagram:compute-sizing-growth]

For elastic platforms, I would not necessarily provision all six months of forecast capacity immediately. Instead, I would ensure that quotas, budgets, maximum scaling settings, and architecture can accommodate the growth.

### 8.5 Platform-specific headroom strategy

| Platform             | Headroom implementation                                              |
| -------------------- | -------------------------------------------------------------------- |
| Redshift provisioned | Spare node capacity, WLM controls and concurrency scaling            |
| Redshift Serverless  | Base capacity plus controlled automatic scaling                      |
| Snowflake            | Appropriate warehouse size plus additional cluster capacity          |
| BigQuery             | Baseline reservation plus autoscaling and eligible idle-slot sharing |

The primary design principle is to maintain enough immediately available capacity for latency-sensitive workloads while using elastic capacity for predictable and unpredictable peaks.

## 9. How would you determine whether a workload is CPU, memory, storage, or network-bound?

Before increasing compute resources, I would identify the actual bottleneck.

Blindly scaling compute can significantly increase costs without solving the underlying performance problem.

[data-warehouse-diagram:compute-sizing-bottlenecks]

Illustrative bottleneck characteristics; managed warehouses do not expose all physical utilization metrics.

### 9.1 CPU-bound workload

A workload is CPU-bound when computational processing is the dominant limitation.

Common examples include complex expressions, regular expression processing, JSON parsing, encryption, compression, mathematical calculations, user-defined functions, and CPU-intensive aggregations.

#### Example

```sql
SELECT
    REGEXP_REPLACE(
        LOWER(customer_description),
        '[^a-z0-9]',
        ''
    ) AS normalized_description,

    COUNT(*) AS total_records

FROM customer_events

GROUP BY 1;
```

If this query processes billions of records, repeated string transformations can consume substantial CPU resources.

#### Symptoms

| Metric                       | Observation             |
| ---------------------------- | ----------------------- |
| CPU utilization              | Consistently high       |
| Disk spilling                | Low or absent           |
| I/O waiting                  | Low                     |
| Query computation time       | High                    |
| Network redistribution       | Moderate                |
| Performance after adding CPU | Significant improvement |

#### Platform-specific detection

| Platform  | Diagnostic approach                                      |
| --------- | -------------------------------------------------------- |
| Redshift  | CloudWatch CPU utilization and execution statistics      |
| Snowflake | Query Profile processing time and query compute load     |
| BigQuery  | Stage compute time, slot consumption and execution graph |

Snowflake and BigQuery do not generally expose the underlying physical CPU utilization in the same way as provisioned Redshift. CPU bottlenecks must often be inferred from execution profiles.

#### Solutions

- Precompute expensive expressions.
- Avoid repeated parsing of large semi-structured columns.
- Replace inefficient UDFs with native SQL functions.
- Filter data before computational transformations.
- Use incremental processing.
- Increase compute capacity if the query scales effectively.

### 9.2 Memory-bound workload

A workload becomes memory-bound when intermediate data structures exceed available execution memory.

Common causes include large hash joins, high-cardinality aggregations, global sorting, window functions, and exploding joins.

#### Example

```sql
SELECT
    customer_id,
    product_id,
    transaction_date,

    SUM(transaction_amount) OVER (
        PARTITION BY customer_id
        ORDER BY transaction_date
    ) AS cumulative_amount

FROM fact_transactions;
```

This window example uses the default peer-aware frame: transactions with the same transaction_date share a cumulative total. If row-by-row completion order is required, define a stable unique ordering column and an explicit ROWS frame. If customer partitions contain millions of transactions, sorting and maintaining intermediate state can require significant memory.

#### How spilling occurs

Conceptual local and remote spill behavior in engines such as Redshift and Snowflake. BigQuery manages intermediate shuffle resources differently.

[data-warehouse-diagram:compute-sizing-spill]

Memory spilling can introduce significant additional I/O and network operations.

#### Symptoms

| Metric          | Observation                  |
| --------------- | ---------------------------- |
| Local spill     | High                         |
| Remote spill    | High                         |
| Query runtime   | Increases sharply            |
| CPU utilization | May be moderate              |
| Disk I/O        | High                         |
| Query failures  | Resource exhaustion possible |

#### Redshift detection

```sql
SELECT
    query_id,
    stream_id,
    segment_id,
    step_id,
    step_name,
    duration,
    spilled_block_local_disk,
    spilled_block_remote_disk,
    data_skewness,
    time_skewness

FROM sys_query_detail

WHERE query_id = 123456
  AND step_id >= 0

ORDER BY
    spilled_block_remote_disk DESC,
    spilled_block_local_disk DESC;
```

Redshift provides local and remote spilled block counts along with data and execution-time skew metrics in `SYS_QUERY_DETAIL`.

#### Snowflake detection

```sql
SELECT
    query_id,
    warehouse_name,
    warehouse_size,
    execution_time / 1000 AS execution_seconds,

    bytes_spilled_to_local_storage
        / POWER(1024, 3) AS local_spill_gib,

    bytes_spilled_to_remote_storage
        / POWER(1024, 3) AS remote_spill_gib

FROM snowflake.account_usage.query_history

WHERE start_time >= DATEADD(day, -1, CURRENT_TIMESTAMP())
  AND (
      bytes_spilled_to_local_storage > 0
      OR bytes_spilled_to_remote_storage > 0
  )

ORDER BY remote_spill_gib DESC;
```

I would correlate spill volume with performance degradation rather than treating every nonzero spill metric as a problem. For example, certain Snowflake Query Acceleration Service behavior can produce small remote-spill values.

#### BigQuery detection

I would investigate:

- Shuffle output bytes spilled.
- Insufficient shuffle quota insights.
- Memory resource warnings.
- High-cardinality joins.
- Large intermediate results.
- Shuffle RAM utilization.
- Resource-exceeded errors.

#### Solutions

| Platform  | Solutions                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------- |
| Redshift  | Increase appropriate compute capacity, optimize WLM concurrency, improve distribution             |
| Snowflake | Increase warehouse size, reduce join input size, process smaller batches                          |
| BigQuery  | Increase available slots where helpful, reduce intermediate data, optimize joins and aggregations |

Adding more compute is effective only when additional capacity translates into usable execution memory or shuffle resources for the problematic operation.

### 9.3 Storage-bound workload

A workload is storage-bound when reading or writing data limits execution speed.

Common causes include full table scans, poor partition pruning, ineffective clustering or sorting, excessive intermediate writes, small-file overhead, and remote storage access.

#### Example

```sql
SELECT SUM(transaction_amount)
FROM fact_transactions;
```

Suppose `fact_transactions` contains 50 TB of historical data, but the business only requires the last seven days.

An optimized query would be:

```sql
SELECT SUM(transaction_amount)
FROM fact_transactions
WHERE transaction_date >= :window_start;
```

Here, `:window_start` represents a date parameter bound using the relevant platform or client syntax.

With effective partitioning, sorting, or clustering, the second query can scan substantially less data.

#### Symptoms

| Metric                 | Observation         |
| ---------------------- | ------------------- |
| Bytes scanned          | Excessively high    |
| Storage read time      | High                |
| CPU utilization        | Low to moderate     |
| Storage I/O waiting    | High                |
| Data pruning           | Ineffective         |
| Cold-cache performance | Significantly worse |

#### Platform-specific detection

| Platform  | Metrics                                                                     |
| --------- | --------------------------------------------------------------------------- |
| Redshift  | Blocks read, local/remote I/O, read latency, scanned rows                   |
| Snowflake | Bytes scanned, partitions scanned, total partitions, local cache percentage |
| BigQuery  | Bytes processed, stage read time, partition and block pruning               |

#### Optimization strategies

| Platform  | Optimization                                                                 |
| --------- | ---------------------------------------------------------------------------- |
| Redshift  | Appropriate sort keys, zone-map pruning, compression, incremental processing |
| Snowflake | Micro-partition pruning, clustering where justified, selective predicates    |
| BigQuery  | Partition filters, clustering, column projection, materialized aggregates    |

For example, suppose a daily dashboard query scans 10 TB before optimization and only 100 GB afterward.

**Scan reduction = (10,000 − 100) / 10,000 × 100 = 99 percent.**

In this situation, data-layout optimization is likely to deliver greater cost and performance improvements than simply doubling compute capacity.

[data-warehouse-diagram:compute-sizing-pruning]

For on-demand BigQuery, reducing billed bytes can also directly reduce query cost. For Redshift, Snowflake, and capacity-based BigQuery, the primary savings are usually reduced execution work and resource consumption.

### 9.4 Network-bound workload

Distributed analytical databases frequently exchange data between workers.

This happens during joins, grouping operations, repartitioning, distributed sorting, distinct aggregations, and global operations.

#### Example

Consider two large tables:

| Table           | Size |
| --------------- | ---- |
| `fact_orders`   | 5 TB |
| `fact_payments` | 3 TB |

Both tables are joined on `customer_id`.

```sql
SELECT
    o.customer_id,
    SUM(o.order_amount),
    SUM(p.payment_amount)

FROM fact_orders o

JOIN fact_payments p
    ON o.customer_id = p.customer_id

GROUP BY o.customer_id;
```

If data is not appropriately distributed, large amounts of data may need to move across workers.

Additionally, if both tables contain multiple records per customer, this join can produce a many-to-many explosion and incorrect financial totals.

[data-warehouse-diagram:compute-sizing-network]

#### Symptoms

| Metric                 | Observation           |
| ---------------------- | --------------------- |
| Shuffle bytes          | Very high             |
| Inter-node transfer    | High                  |
| Network waiting        | High                  |
| CPU utilization        | Often uneven          |
| Worker execution times | Significant variation |
| Scaling efficiency     | Poor                  |

#### Redshift detection

I would inspect the execution plan for redistribution indicators.

| Indicator        | Meaning                    |
| ---------------- | -------------------------- |
| `DS_DIST_NONE`   | No redistribution required |
| `DS_DIST_INNER`  | Inner input redistributed  |
| `DS_DIST_OUTER`  | Outer input redistributed  |
| `DS_BCAST_INNER` | Inner input broadcast      |
| `DS_DIST_BOTH`   | Both inputs redistributed  |

`DS_DIST_BOTH` involving two multi-terabyte tables is a strong candidate for optimization, although the actual cost depends on filtered input sizes and query structure.

#### Snowflake detection

I would examine:

- Query Profile network communication time.
- `bytes_sent_over_the_network`.
- Join input and output rows.
- Data spilling.
- Expensive repartitioning operations.

#### BigQuery detection

I would examine:

- Shuffle output bytes.
- Shuffle spilling.
- Stage wait times.
- High-cardinality join insights.
- Partition skew.
- Intermediate input and output row counts.

BigQuery's execution graph and performance insights can help identify slot contention, shuffle limitations, and excessive join output.

#### Solutions

For the previous orders and payments example, pre-aggregation may eliminate both the data explosion and incorrect financial totals.

```sql
WITH orders AS (
    SELECT customer_id,
           COUNT(*) AS order_rows,
           COUNT(*) - COUNT(order_amount) AS missing_order_amount_rows,
           CASE WHEN COUNT(*) = COUNT(order_amount)
                THEN SUM(order_amount) END AS total_order_amount
    FROM fact_orders
    GROUP BY customer_id
),
payments AS (
    SELECT customer_id,
           COUNT(*) AS payment_rows,
           COUNT(*) - COUNT(payment_amount) AS missing_payment_amount_rows,
           CASE WHEN COUNT(*) = COUNT(payment_amount)
                THEN SUM(payment_amount) END AS total_payment_amount
    FROM fact_payments
    GROUP BY customer_id
)
SELECT COALESCE(o.customer_id, p.customer_id) AS customer_id,
       o.total_order_amount,
       p.total_payment_amount,
       o.order_rows,
       p.payment_rows,
       o.missing_order_amount_rows,
       p.missing_payment_amount_rows
FROM orders o
FULL OUTER JOIN payments p ON o.customer_id = p.customer_id;
```

The revised example aggregates each fact independently, preserves order-only and payment-only customers with a full outer join, and exposes missing monetary inputs. A NULL total for an absent side is retained rather than asserting a zero without evidence of upstream completeness. It assumes validated non-NULL globally unique customer keys and one currency/legal-entity scope; otherwise include tenant, currency and entity in the grain. It compares customer totals and does not allocate payments to individual orders. The two preceding transaction SUM snippets illustrate scan volume only and are not certified financial reconciliation outputs. This approach is appropriate when the required business grain is customer-level totals.

Platform-specific optimization includes:

| Platform  | Optimization                                                                   |
| --------- | ------------------------------------------------------------------------------ |
| Redshift  | Compatible distribution keys, selective broadcasts, balanced data distribution |
| Snowflake | Filter and pre-aggregate before joins, eliminate exploding joins               |
| BigQuery  | Reduce shuffle input, pre-aggregate, use nested data where appropriate         |

Unlike Redshift, Snowflake and BigQuery do not expose an equivalent user-configurable distribution key for controlling physical join co-location.

## 10. Distinguish data skew from insufficient compute capacity

Data skew is especially important because average resource utilization can hide individual worker bottlenecks.

Suppose a distributed query contains eight workers.

[data-warehouse-diagram:compute-sizing-skew]

Before optimization, worker utilization is 18, 22, 20, 15, 25, 98, 19 and 21 percent. After balancing, it is 29, 32, 28, 31, 30, 33, 27 and 28 percent. Both average 29.75 percent, displayed as 29.8 percent.

Both examples contain the same aggregate utilization, but the skewed workload has one saturated worker.

The cluster appears underutilized at approximately 30%, yet one worker is operating at 98%.

The entire execution stage may need to wait for that worker.

Adding more nodes does not necessarily fix this because the problematic partition may still be assigned to a single worker.

I would investigate:

- Low-cardinality distribution keys.
- NULL-heavy join keys.
- Extremely large customers or tenants.
- Duplicate join keys.
- Hot partitions.
- Uneven partition sizes.

Possible solutions include choosing a better distribution strategy, isolating heavy keys, pre-aggregation, key salting where appropriate, and processing unusually large entities separately.

## 11. Comprehensive bottleneck detection matrix

| Bottleneck        | Primary symptoms                       | Preferred first action                   | Would scaling help? |
| ----------------- | -------------------------------------- | ---------------------------------------- | ------------------- |
| CPU               | High computation time                  | Optimize expressions and transformations | Usually             |
| Memory            | Large spills or resource errors        | Reduce intermediate working set          | Often               |
| Storage           | High scan volume and read waiting      | Improve pruning and data layout          | Sometimes           |
| Network           | High shuffle and redistribution        | Optimize joins and data exchange         | Sometimes           |
| Concurrency       | High queue time, normal execution time | Isolate or scale concurrent capacity     | Usually             |
| Data skew         | A few slow or overloaded workers       | Rebalance data processing                | Often not directly  |
| Lock contention   | Queries waiting on transactions        | Redesign write scheduling                | Usually not         |
| Serial execution  | One stage dominates execution          | Rewrite the operation                    | Limited             |
| Cold cache        | High initial read latency              | Improve cache and resume strategy        | Sometimes           |
| Query compilation | Long planning or compilation time      | Simplify query complexity                | Limited             |

### 11.1 Systematic troubleshooting decision tree

[data-warehouse-diagram:compute-sizing-decision]

The important principle is to identify the limiting resource before choosing the scaling mechanism. Multiple bottlenecks may coexist, so I would repeat the analysis after each major optimization.

## 12. How would you benchmark compute scaling efficiency?

Increasing compute does not guarantee proportional performance improvement.

### 12.1 Calculate speedup

**Speedup = original execution time / new execution time.**

Suppose:

- Four nodes: 120 minutes.
- Eight nodes: 70 minutes.

**Speedup = 120 / 70 ≈ 1.71×.**

Doubling compute produces approximately 1.71x speedup.

### 12.2 Calculate scaling efficiency

**Scaling efficiency = observed speedup / compute increase × 100.**

**Using unrounded speedup: (120 / 70) / 2 × 100**

**= 85.7 percent.**

### 12.3 Compare actual and ideal performance

| Compute capacity | Ideal runtime | Actual runtime | Scaling efficiency |
| ---------------- | ------------- | -------------- | ------------------ |
| 1x               | 120 min       | 120 min        | 100%               |
| 2x               | 60 min        | 70 min         | 85.7%              |
| 4x               | 30 min        | 45 min         | 66.7%              |
| 8x               | 15 min        | 35 min         | 42.9%              |

[data-warehouse-diagram:compute-sizing-scaling]

The workload exhibits diminishing returns because some operations cannot be fully parallelized.

### 12.4 Apply Amdahl's Law

Suppose 90% of the workload can be parallelized, while 10% must execute serially.

**Amdahl’s Law: S(N) = 1 / ((1 − P) + P / N).**

Where:

- `P` is the parallelizable fraction.
- `N` is relative parallel processing capacity.

For four times the compute:

**S(4) = 1 / (0.10 + 0.90 / 4).**

**= 3.08×.**

Even with unlimited compute, the theoretical speedup is:

**S(infinite capacity) = 1 / 0.10 = 10×.**

This explains why adding compute to serial sorting, query coordination, or certain skewed operations cannot provide unlimited performance improvements.

[data-warehouse-diagram:compute-sizing-amdahl]

## 13. Compare cost efficiency across all three platforms

The final sizing decision should optimize both business performance and cost.

### 13.1 Cost calculation models

| Platform                | Simplified compute cost model          |
| ----------------------- | -------------------------------------- |
| Redshift provisioned    | Nodes × running hours × node-hour rate |
| Redshift Serverless     | Consumed RPU-hours × RPU-hour rate     |
| Snowflake               | Consumed credits × credit price        |
| BigQuery capacity-based | Billable slot-hours × applicable rate  |
| BigQuery on-demand      | Billed TiB × applicable TiB rate       |

Actual invoices can include additional services, commitments, idle capacity, storage, data transfer, and other platform-specific charges.

### 13.2 Worked cost comparison

Assume a recurring workload processes 10 TB and must complete within two hours.

The following results and rates are entirely hypothetical and are not current vendor price quotations.

| Platform             | Configuration     | Runtime | Compute consumption        |
| -------------------- | ----------------- | ------- | -------------------------- |
| Redshift provisioned | 8 nodes           | 90 min  | 12 node-hours              |
| Redshift Serverless  | 128 RPUs constant | 75 min  | 160 RPU-hours              |
| Snowflake            | X-Large Gen1      | 60 min  | 16 credits                 |
| BigQuery             | 500 average slots | 50 min  | 416.67 consumed slot-hours |

[data-warehouse-diagram:compute-sizing-cost]

A consistent set of hypothetical rates reproducing the pasted calculator is $3/node-hour, $0.40/RPU-hour, $3/Snowflake credit and $0.06/consumed slot-hour. The isolated execution estimates are $36, $64, $48 and $25 respectively. These are attributed execution estimates, not live quotes or invoices. BigQuery consumed slot-hours can differ from billable capacity; all examples exclude idle time, billing minimums, storage, transfer, platform services and contractual discounts.

I would not conclude that one warehouse platform is universally cheaper based on one benchmark.

Instead, I would calculate metrics such as:

| Metric                          | Purpose                   |
| ------------------------------- | ------------------------- |
| Cost per TB ingested            | Ingestion efficiency      |
| Cost per TB transformed         | ETL efficiency            |
| Cost per successful query       | Query efficiency          |
| Cost per dashboard refresh      | BI efficiency             |
| Cost per million transactions   | Business-level efficiency |
| Cost per tenant                 | SaaS chargeback           |
| Cost per SLA-compliant workload | Overall efficiency        |

Cost per SLA-compliant workload is particularly useful because a cheap configuration that consistently misses its business deadline is not operationally efficient.

## 14. Production monitoring and automated right-sizing

Compute sizing should be treated as a continuous optimization process rather than a one-time infrastructure decision.

### 14.1 Build a centralized monitoring dashboard

[data-warehouse-diagram:compute-sizing-monitoring]

The sample dashboard reports 82 percent peak utilization against a 65–75 percent target, 4.2-second BI P95 against five seconds, 99.4 percent ETL SLA compliance against 99.9 percent, and 3.8 percent of queries with heavy spill. The utilization chart supplies no hourly measurements, so no hourly trend is inferred.

### 14.2 Configure alerts

| Metric               | Example initial alert condition                 |
| -------------------- | ----------------------------------------------- |
| CPU utilization      | Above 85% for 15 minutes                        |
| BI P95 latency       | Above SLA for 5 minutes                         |
| Query queue time     | More than 20% of elapsed time                   |
| ETL completion time  | Exceeds SLA                                     |
| Remote disk spilling | Sustained increase over baseline                |
| Slot contention      | Persistent pending work with saturated capacity |
| Shuffle utilization  | Sustained high utilization or spill             |
| Compute cost         | More than 20% above expected budget             |
| Autoscaling          | Maximum capacity repeatedly reached             |
| CDC freshness        | Above five-minute SLA                           |

These thresholds should be calibrated using production measurements. Not every physical resource metric is exposed by every platform.

### 14.3 Define scaling policies

**Scale up when:** Individual complex queries remain slow even when running without competing workloads, memory spilling is persistent, or compute-intensive stages dominate execution.

**Scale out when:** Query queuing increases while individual query execution times remain acceptable, independent jobs are highly parallelizable, or peak throughput is insufficient.

**Scale down when:** Capacity is consistently underutilized across representative business cycles, workloads have been optimized, or long periods of idle compute occur.

**Optimize instead of scaling when:** Queries contain exploding joins, data skew, unnecessary scans, excessive sorting, serial execution, or transaction contention.

### 14.4 Implement a safe right-sizing feedback loop

[data-warehouse-diagram:compute-sizing-feedback]

I would automate metrics collection and capacity recommendations, but require appropriate validation and approval before making significant production infrastructure changes.

Additional safeguards include cooldown periods, separate scale-up and scale-down thresholds, maximum budgets, infrastructure-as-code versioning, and rollback procedures.

For example, I would not scale down a financial reporting warehouse simply because its average utilization was low during the preceding week. Month-end demand must also be considered.

## 15. End-to-end enterprise sizing example

Consider a financial services organization operating a centralized data warehouse.

### 15.1 Requirements

| Requirement                     | Value           |
| ------------------------------- | --------------- |
| Total data                      | 200 TB          |
| Frequently accessed data        | 40 TB           |
| Daily ingestion                 | 3 TB            |
| Heavy daily ETL jobs            | 150             |
| BI users                        | 1,000           |
| Peak active BI users            | 200             |
| Peak BI query arrival rate      | 20 queries/sec  |
| BI P95 latency                  | Under 5 seconds |
| ETL completion SLA              | 2 hours         |
| CDC freshness                   | Under 5 minutes |
| Historical backfill             | 30 TB           |
| Expected annual workload growth | 50%             |

### 15.2 Redshift architecture

[data-warehouse-diagram:compute-sizing-enterprise-redshift]

Proposed initial benchmark configuration:

| Component            | Configuration                                     |
| -------------------- | ------------------------------------------------- |
| Core ETL             | 10–12 RA3.4xlarge nodes or suitable RG equivalent |
| BI                   | Dedicated Serverless workgroup                    |
| BI base/max capacity | 64/256 RPUs                                       |
| Backfill capacity    | 128/512 RPUs                                      |
| Workload management  | Automatic WLM and query priorities                |
| Peak management      | Concurrency scaling for eligible workloads        |
| Target utilization   | 65–75%                                            |

### 15.3 Snowflake architecture

[data-warehouse-diagram:compute-sizing-enterprise-snowflake]

| Warehouse           | Initial size | Cluster configuration |
| ------------------- | ------------ | --------------------- |
| Ingestion           | Medium       | 1                     |
| Production ETL      | X-Large      | 1                     |
| CDC transformations | Medium       | 1                     |
| BI                  | Medium       | 1–5 clusters          |
| Ad hoc analytics    | Small        | 1–2 clusters          |
| Historical backfill | 2X-Large     | 1                     |

This architecture provides separate compute resources for critical workloads and independent cost attribution.

### 15.4 BigQuery architecture

[data-warehouse-diagram:compute-sizing-enterprise-bq]

| Reservation         | Baseline slots | Maximum total slots |
| ------------------- | -------------- | ------------------- |
| ETL                 | 500            | 1,000               |
| BI                  | 300            | 800                 |
| CDC                 | 100            | 200                 |
| Ad hoc analytics    | 100            | 300                 |
| Historical backfill | 0              | 1,000               |
| **Total**           | **1,000**      | **3,300**           |

The actual sizing would be refined through historical slot consumption, slot contention analysis, workload replay, and the Slot Estimator.

These three configurations are **independent starting hypotheses for benchmarking**, not measured equivalent compute capacities.

### 15.5 Production acceptance criteria

| Metric                         | Acceptance target                |
| ------------------------------ | -------------------------------- |
| BI P95 latency                 | Under 5 seconds                  |
| BI P99 latency                 | Under 10 seconds                 |
| Critical ETL runtime           | Under 120 minutes                |
| CDC freshness                  | Under 5 minutes                  |
| Query failure rate             | Under 0.1%                       |
| Sustained capacity utilization | 65–75%                           |
| Heavy remote spilling          | Minimal for critical queries     |
| Workload isolation             | Backfills do not violate BI SLAs |
| Cost                           | Within approved budget           |

Only after the configuration passes these tests with realistic production concurrency would I finalize capacity.

[data-warehouse-diagram:compute-sizing-acceptance]

## 16. Final comparison: how to make scaling decisions

| Scenario                       | Redshift                                         | Snowflake                                 | BigQuery                                              |
| ------------------------------ | ------------------------------------------------ | ----------------------------------------- | ----------------------------------------------------- |
| One complex query is slow      | Larger nodes, more nodes or RPUs after diagnosis | Increase warehouse size                   | Increase slots if parallelism permits                 |
| Hundreds of concurrent queries | WLM, concurrency scaling, dedicated compute      | Multi-cluster warehouse                   | Additional reservation capacity                       |
| Heavy ETL affects BI           | Separate cluster/workgroup                       | Separate warehouses                       | Separate reservations                                 |
| Excessive memory spilling      | More usable memory, optimize WLM and joins       | Larger warehouse                          | Reduce intermediate data, increase available capacity |
| Full table scans               | Optimize sort keys and pruning                   | Improve micro-partition pruning           | Partition and cluster tables                          |
| Excessive shuffle              | Optimize distribution keys                       | Optimize joins                            | Optimize shuffle-heavy stages                         |
| Uneven data distribution       | Fix distribution skew                            | Optimize heavy-key processing             | Address partition skew                                |
| Temporary workload spike       | Serverless scaling or concurrency scaling        | Multi-cluster scaling or temporary resize | Slot autoscaling                                      |
| Low utilization                | Reduce node count or base RPUs                   | Resize or suspend warehouse               | Reduce baseline capacity                              |
| Unpredictable workloads        | Serverless                                       | Elastic virtual warehouses                | On-demand or autoscaling                              |
| Cost isolation                 | Cluster/workgroup attribution                    | Warehouse credit attribution              | Reservation/project attribution                       |

## 17. Interview-ready answer

I would approach compute sizing as a workload-driven capacity planning exercise rather than sizing solely on the total data volume.

First, I would gather requirements such as daily ingestion volume, data scanned per query, transformation complexity, ETL deadlines, BI query arrival rates, concurrency, historical growth, and latency SLAs.

For Redshift, I would estimate CPU, memory, storage throughput, and concurrency requirements, then determine the appropriate node type and node count. For Redshift Serverless, I would benchmark different base and maximum RPU configurations and measure actual RPU-hour consumption.

For Snowflake, I would select warehouse size based on individual query complexity and memory requirements. I would use larger warehouses for computationally intensive queries and multi-cluster warehouses for high-concurrency workloads. ETL, BI, and historical backfills would generally have separate warehouses.

For BigQuery, I would analyze historical slot milliseconds, concurrent slot consumption, shuffle utilization, and execution graphs. I would estimate required slots by dividing total slot-seconds by the available processing window and then use reservations and autoscaling to accommodate concurrent workloads.

I would initially maintain approximately 25–35% capacity headroom for mixed production workloads, with additional headroom for latency-sensitive and highly unpredictable workloads.

Before increasing compute, I would determine whether the bottleneck is CPU, memory, storage I/O, network redistribution, data skew, query concurrency, or transaction contention. For example, increasing compute may not resolve a many-to-many join explosion or a skewed distribution key.

Finally, I would benchmark representative production workloads across multiple configurations and select the lowest-cost configuration that consistently meets business SLAs. I would continuously monitor utilization, latency, queueing, spilling, workload growth, and compute costs to refine capacity over time.

**The fundamental principle is to scale up for resource-intensive individual queries, scale out for concurrency, optimize inefficient workloads before scaling, and maintain sufficient headroom to protect production SLAs.**

### Official references

- [Redshift provisioned node specifications and managed storage](https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-clusters.html)
- [Redshift Serverless usage and charged RPU-seconds](https://docs.aws.amazon.com/redshift/latest/dg/SYS_SERVERLESS_USAGE.html)
- [Redshift query detail and spill metrics](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html)
- [Snowflake sizing and Gen1 credit rates](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-size)
- [Snowflake warehouse cache and billing considerations](https://docs.snowflake.com/en/user-guide/warehouses-considerations)
- [BigQuery per-second job timeline](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs-timeline)
- [BigQuery Slot Estimator and its limitations](https://docs.cloud.google.com/bigquery/docs/slot-estimator)

Capacities, benchmarks, rates and dashboard values are illustrative. Documentation examples have not been executed against live cloud infrastructure. Production sizing requires representative data, supported configurations, measured concurrency and actual billing reconciliation.
