# How does Redshift scale to accommodate increasing data volumes and workloads?

Amazon Redshift scales using a **massively parallel processing (MPP) architecture**, in which data storage and query execution are distributed across multiple compute resources.

As data volumes, query complexity, and the number of concurrent users increase, Redshift provides several mechanisms to scale storage and compute capacity without requiring a complete redesign of the data warehouse.

A production scaling strategy should address four different requirements:

- **Storage scalability:** Accommodating increasing data volumes.
- **Compute scalability:** Providing more CPU, memory, and parallel processing capacity.
- **Concurrency scalability:** Supporting more simultaneous queries and users.
- **Operational scalability:** Increasing capacity without significantly disrupting ETL pipelines, dashboards, and reporting workloads.

## 1. Different scaling mechanisms in Amazon Redshift

Major scaling mechanisms for modern Redshift deployments using managed storage.

| Scaling mechanism   | Purpose                                                            |
| ------------------- | ------------------------------------------------------------------ |
| Horizontal scaling  | Increase or decrease the number of compute nodes                   |
| Vertical scaling    | Change to a more powerful node type                                |
| Elastic resize      | Quickly change provisioned cluster capacity                        |
| Classic resize      | Perform a more extensive cluster reconfiguration                   |
| Concurrency scaling | Temporarily add compute capacity for eligible concurrent workloads |
| Managed storage     | Grow storage independently of compute on supported configurations  |
| Data sharing        | Distribute workloads across independent clusters or workgroups     |
| Serverless scaling  | Automatically adjust compute capacity using RPUs                   |

The appropriate mechanism depends on whether the bottleneck is storage, CPU, memory, network communication, disk spilling, or query concurrency.

## 2. Horizontal scaling vs vertical scaling

### 2.1 Horizontal scaling — adding more nodes

Horizontal scaling increases the number of compute nodes in a provisioned Redshift cluster.

Conceptual example: scale from four to eight compute nodes with evenly distributed logical data. With managed storage, logical data per node is not physical local disk usage.

Assume a Redshift cluster processes 40 TB of evenly distributed data.

| Resource                   | Before      | After       |
| -------------------------- | ----------- | ----------- |
| Node type                  | ra3.4xlarge | ra3.4xlarge |
| Compute nodes              | 4           | 8           |
| Total vCPUs                | 48          | 96          |
| Total RAM                  | 384 GiB     | 768 GiB     |
| Logical data per node      | 10 TB       | 5 TB        |
| Relative base compute cost | 1x          | 2x          |

Horizontal scaling generally provides more aggregate processing power, memory, and I/O capacity. It can improve large analytical scans, distributed joins, aggregations, and batch processing.

However, doubling the nodes does not necessarily double query performance.

### 2.2 Vertical scaling — increasing node capacity

Vertical scaling involves changing to a more powerful node type.

For example:

| Specification                  | ra3.4xlarge | ra3.16xlarge |
| ------------------------------ | ----------- | ------------ |
| vCPUs per node                 | 12          | 48           |
| RAM per node                   | 96 GiB      | 384 GiB      |
| Default slices per node        | 4           | 16           |
| Managed storage limit per node | 128 TB      | 128 TB       |

These are the documented node specifications; actual slice allocations can differ following elastic resize.

Vertical scaling is particularly worth evaluating when:

- Individual nodes experience memory pressure.
- Large hash joins or aggregations spill to disk.
- A workload benefits from greater per-node processing capacity.
- A higher-capacity leader node would help address leader-side bottlenecks.

### Horizontal vs vertical scaling

| Factor                  | Horizontal                  | Vertical                             |
| ----------------------- | --------------------------- | ------------------------------------ |
| Approach                | Add nodes                   | Upgrade node type                    |
| Aggregate CPU and RAM   | Increases                   | Usually increases                    |
| Per-node resources      | Unchanged                   | Increases                            |
| Distributed parallelism | Can improve                 | Depends on configuration             |
| Network communication   | Can increase                | May decrease if fewer nodes are used |
| Migration complexity    | Usually lower               | Potentially higher                   |
| Best suited for         | Large distributed workloads | Resource-intensive operations        |

## 3. What is elastic resize?

Elastic resize is Redshift's preferred mechanism for quickly modifying the capacity of a supported provisioned cluster.

It can:

- Increase the number of nodes.
- Decrease the number of nodes.
- Change node types within supported configurations.
- Support scheduled increases and decreases in capacity.

AWS documents an average elastic resize time of approximately **10 minutes**, although actual duration and workload impact vary. See the [resize guide](https://docs.aws.amazon.com/redshift/latest/mgmt/resizing-cluster.html).

### 3.1 How elastic resize works internally

For an in-place resize that retains the same node type:

[data-warehouse-diagram:redshift-elastic-resize-workflow]

1. **Create cluster snapshot**

   Establish a recoverable state before resizing.
2. **Allocate new compute capacity**

   Add or remove nodes according to the requested configuration.
3. **Migrate cluster metadata**

   A short period of unavailability occurs. Some queries may be interrupted.
4. **Resume database operations**

   Connections and queries are restored where possible.
5. **Redistribute slice assignments and data**

   Background work continues while the database serves reads and writes.
6. **Complete resize**

   Redshift emits a completion event.

When changing the node type, elastic resize can instead provision a replacement cluster from a snapshot. Writes are restricted during the transfer, and existing connections are interrupted at cutover.

Therefore, an elastic resize is a **low-disruption operation, not a guaranteed zero-downtime operation**.

### 3.2 Elastic resize limits

Elastic resize does not support arbitrary changes in cluster capacity.

For selected node types:

| Original node type | Maximum growth | Maximum reduction |
| ------------------ | -------------- | ----------------- |
| ra3.large          | 2x             | To 50%            |
| ra3.xlplus         | 2x             | To 25%            |
| ra3.4xlarge        | 4x             | To 25%            |
| ra3.16xlarge       | 4x             | To 25%            |
| rg.large           | 2x             | To 50%            |
| rg.xlarge          | 2x             | To 50%            |
| rg.4xlarge         | 4x             | To 25%            |
| rg.12xlarge        | 4x             | To 25%            |

These limits are subject to the original configuration or last classic resize, supported node ranges, regional availability, and account quotas. Repeated elastic resizing does not necessarily reset the growth limit.

### 3.3 Example: Resize a four-node cluster to eight nodes

Existing configuration:

```text
Cluster: production-redshift
Node type: ra3.4xlarge
Number of nodes: 4
```

Target configuration:

```text
Cluster: production-redshift
Node type: ra3.4xlarge
Number of nodes: 8
```

Using the AWS Management Console:

1. Open Amazon Redshift.
2. Navigate to Provisioned Clusters.
3. Select the production cluster.
4. Choose **Actions → Resize**.
5. Select elastic resize and the target node count.
6. Initiate or schedule the operation.
7. Monitor resize events and application health.

Using AWS CLI:

```bash
aws redshift resize-cluster \
    --cluster-identifier production-redshift \
    --node-type ra3.4xlarge \
    --number-of-nodes 8 \
    --no-classic
```

Monitor resize status:

```bash
aws redshift describe-resize \
    --cluster-identifier production-redshift
```

### 3.4 Advantages and disadvantages

| Advantages                                 | Disadvantages                                                 |
| ------------------------------------------ | ------------------------------------------------------------- |
| Relatively fast                            | Restricted target configurations                              |
| Limited interruption                       | Some queries can be terminated                                |
| Supports scheduled resizing                | Temporary performance degradation                             |
| Can retain sessions for same-type resizing | Background redistribution overhead                            |
| Useful for predictable workload peaks      | Does not automatically resolve table skew or sorting problems |

### 3.5 When would you use elastic resize?

Consider an enterprise financial warehouse with moderate daily workloads but intensive month-end processing.

#### Illustrative monthly cluster capacity

During month-end closing:

- Increase capacity from 4 to 12 nodes.
- Execute financial reconciliation and reporting workloads.
- Complete expensive historical aggregations.
- Return to 4 nodes once the workload normalizes.

This avoids paying for 12 nodes throughout the entire month.

## 4. What is classic resize?

Classic resize is used when the desired cluster configuration cannot be reached through elastic resize.

It is particularly useful for major changes involving node types, node counts, or slice topology.

### 4.1 How classic resize works

Unlike an in-place elastic resize, classic resize creates a replacement cluster and migrates the database to the new configuration.

Modern classic resize can permit writes during background migration when AWS's prerequisites are met. However, both the initial restart and final cutover can disconnect applications.

This is an important distinction from older classic resize behavior, which could impose an extended read-only period. Always verify eligibility for the intended source and target configurations. The current [classic-resize checklist](https://docs.aws.amazon.com/redshift/latest/mgmt/resizing-cluster.html) includes data below 2 PB, a manual snapshot no more than ten hours old, snapshot-use restrictions and a VPC deployment.

### 4.2 Example

Suppose a four-node `ra3.xlplus` cluster needs to grow to 16 nodes. This exceeds its normal 2x elastic growth limit.

Classic resize can be used, assuming the target configuration is supported.

```bash
aws redshift resize-cluster \
    --cluster-identifier production-redshift \
    --node-type ra3.xlplus \
    --number-of-nodes 16 \
    --classic
```

### 4.3 When would you use classic resize?

- Major capacity expansion beyond elastic resize limits.
- Migration from a single-node to a supported multi-node configuration.
- Changing to a configuration unavailable through elastic resize.
- Establishing a different slice topology.
- Long-term architectural changes rather than temporary workload spikes.

## 5. Elastic resize vs classic resize

| Feature                 | Elastic resize                           | Classic resize                               |
| ----------------------- | ---------------------------------------- | -------------------------------------------- |
| Typical duration        | Minutes                                  | Potentially hours or longer                  |
| Target configurations   | Restricted                               | More flexible                                |
| Same-type resizing      | Can be in-place                          | Replacement cluster                          |
| Node type changes       | Supported combinations                   | Broader supported combinations               |
| Total slice count       | Generally retained for in-place resizing | Can change                                   |
| Connection interruption | Limited, but possible                    | Expected during restart and cutover          |
| Read/write availability | Resumes quickly for in-place resize      | Depends on prerequisites and migration stage |
| System log retention    | Generally retained                       | Not retained in the new cluster              |
| Cancellation            | Not supported                            | Not supported                                |
| Best use case           | Routine capacity adjustment              | Major reconfiguration                        |

**Production recommendation:** Prefer elastic resize when it supports the required configuration. Choose classic resize when elastic resize is insufficient, and plan explicitly for connection interruption, data migration, and recovery.

## 6. How does resizing affect existing data distribution?

This is one of the most important internal aspects of Redshift scaling.

Redshift distributes data across **node slices**, rather than simply distributing it across physical compute nodes.

A slice is a logical execution unit that receives a portion of the node's memory, processing capacity, and data.

### 6.1 Data distribution during elastic resize

During an in-place elastic resize, Redshift can preserve the total number of slices while changing their allocation across compute nodes.

Consider four `ra3.4xlarge` nodes, each initially having four slices.

[data-warehouse-diagram:redshift-elastic-slice-reassignment]

| Resource                | Before  | After   |
| ----------------------- | ------- | ------- |
| Nodes                   | 4       | 8       |
| Total slices            | 16      | 16      |
| Average slices per node | 4       | 2       |
| Total vCPUs             | 48      | 96      |
| Total memory            | 384 GiB | 768 GiB |

The existing slices can benefit from increased resources even though the logical slice count remains unchanged.

This explains why elastic resize can be faster than rebuilding the entire data distribution from scratch. See the [AWS benchmarking explanation of slice reallocation](https://aws.amazon.com/blogs/big-data/building-high-quality-benchmark-tests-for-redshift-using-open-source-tools-best-practices/).

### 6.2 Data distribution during classic resize

Classic resize can establish a new slice topology.

[data-warehouse-diagram:redshift-classic-slice-topology]

When the slice topology changes, Redshift may need to redistribute existing rows across the new slices.

For conceptual understanding, assume a distribution key uses a simplified hash mapping:

```text
slice_id = hash(customer_id) % total_slices
```

Before resizing:

```text
hash(customer_id) = 25

25 % 16 = Slice 9
```

After resizing:

```text
25 % 32 = Slice 25
```

The row must be assigned to a different slice.

This is an illustrative hashing model, not the exact proprietary Redshift distribution algorithm.

### 6.3 Impact on different distribution styles

| Distribution style | Impact of resizing                                                                 |
| ------------------ | ---------------------------------------------------------------------------------- |
| EVEN               | Rows or existing slice assignments are redistributed across the target topology    |
| KEY                | Key-based placement is maintained or reconstructed                                 |
| ALL                | Complete table copies must be available on the target compute nodes                |
| AUTO               | Redshift manages the effective distribution strategy and may optimize it over time |

Consider two tables:

```sql
CREATE TABLE customers (
    customer_id BIGINT,
    customer_name VARCHAR(100)
)
DISTSTYLE KEY
DISTKEY (customer_id);

CREATE TABLE transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    amount DECIMAL(18, 2)
)
DISTSTYLE KEY
DISTKEY (customer_id);
```

Both tables are distributed using `customer_id`.

```sql
SELECT
    c.customer_id,
    SUM(t.amount)
FROM customers c
JOIN transactions t
    ON c.customer_id = t.customer_id
GROUP BY c.customer_id;
```

Once the intended distribution is fully established, matching customer records can be processed locally on the corresponding slices, minimizing network redistribution.

During classic resize, KEY-distributed tables may temporarily use EVEN distribution while Redshift reconstructs their original layout. This can temporarily affect join performance.

### 6.4 Impact on sort keys

Resizing can also affect how well data remains physically sorted.

In a classic resize:

| Change                  | KEY distribution              | EVEN distribution             |
| ----------------------- | ----------------------------- | ----------------------------- |
| Increasing total slices | May become partially unsorted | Generally remains sorted      |
| Decreasing total slices | May become partially unsorted | May become partially unsorted |

Automatic vacuum can gradually restore sort order. Elastic resize itself is not a replacement for vacuuming.

### 6.5 Monitoring table health after resizing

```sql
SELECT
    "schema",
    "table",
    diststyle,
    sortkey1,
    size AS size_mb,
    skew_rows,
    unsorted,
    stats_off
FROM svv_table_info
ORDER BY size DESC;
```

Important columns:

| Column      | Meaning                                       |
| ----------- | --------------------------------------------- |
| `diststyle` | Current distribution strategy                 |
| `skew_rows` | Degree of row distribution imbalance          |
| `unsorted`  | Percentage of unsorted rows                   |
| `stats_off` | Degree to which table statistics are outdated |
| `size`      | Table storage size in MB                      |

Depending on the results, targeted maintenance may be appropriate:

```sql
ANALYZE transactions;

VACUUM SORT ONLY transactions;
```

Do not run expensive manual vacuum operations indiscriminately after every resize. Evaluate automatic maintenance progress, table health, and workload requirements first.

## 7. Does increasing the number of nodes always improve performance?

**No. Increasing the number of nodes improves available resources, but it does not guarantee proportional query performance improvements.**

Performance depends on how effectively a workload can use those resources.

### 7.1 Linear scaling vs actual scaling

Suppose a large analytical query takes 120 seconds on a two-node cluster.

The following runtimes are illustrative, not measured AWS performance.

| Nodes | Runtime | Speedup | Efficiency |
| ----- | ------- | ------- | ---------- |
| 2     | 120s    | 1.00x   | 100.0%     |
| 4     | 70s     | 1.71x   | 85.7%      |
| 8     | 45s     | 2.67x   | 66.7%      |
| 16    | 35s     | 3.43x   | 42.9%      |
| 32    | 32s     | 3.75x   | 23.4%      |

As cluster capacity increases, diminishing returns may appear because some components of query execution cannot be fully parallelized.

### 7.2 Amdahl's law

Amdahl's law explains the theoretical limits of parallel processing.

**Theoretical speedup S(N) = 1 / ((1 − P) + P / N).**

Where:

- `P` = parallelizable fraction of the workload.
- `N` = relative processing capacity.
- `S(N)` = theoretical speedup.

| Amdahl model assumption / result | Value |
| --- | --- |
| Parallelizable workload | 90% |
| Relative compute capacity | 8× |
| Theoretical speedup | 4.71× |
| Runtime from a 120-second baseline | 25.5 seconds |
| Parallel efficiency | 58.8% |
| Maximum theoretical speedup with unlimited capacity | 10× |

This simplified model excludes network overhead, cache effects, and resource contention.

If 10% of the execution is inherently sequential, even unlimited processing capacity cannot theoretically improve the query by more than 10x under this model.

### 7.3 Data skew

Suppose a four-node cluster processes one billion records.

[data-warehouse-diagram:redshift-resize-skew]

Both clusters process one billion records, but the skewed cluster is constrained by its busiest execution resources.

If 70% of the records share the same distribution key, adding more nodes may not solve the problem because those records can still be concentrated on one slice.

Better solutions include choosing a more balanced distribution key, using `DISTSTYLE EVEN` or `AUTO` where appropriate, pre-aggregating hot keys, and redesigning joins.

### 7.4 Network redistribution overhead

Consider:

```sql
SELECT *
FROM transactions t
JOIN payments p
    ON t.payment_id = p.payment_id;
```

Suppose the tables are distributed using incompatible keys.

Redshift may need to transfer large amounts of intermediate data between compute nodes.

Increasing the number of nodes adds processing capacity, but distributed communication can remain expensive or become more complex.

Inspect the execution plan:

```sql
EXPLAIN
SELECT *
FROM transactions t
JOIN payments p
    ON t.payment_id = p.payment_id;
```

Important distribution indicators:

| Execution plan indicator | Meaning                                                |
| ------------------------ | ------------------------------------------------------ |
| `DS_DIST_NONE`           | Matching data is already colocated                     |
| `DS_DIST_ALL_NONE`       | No redistribution required because of ALL distribution |
| `DS_BCAST_INNER`         | Inner table is broadcast                               |
| `DS_DIST_INNER`          | Inner table is redistributed                           |
| `DS_DIST_OUTER`          | Outer table is redistributed                           |
| `DS_DIST_BOTH`           | Both tables are redistributed                          |

`DS_DIST_BOTH` for two very large tables is generally a warning sign.

Optimizing table distribution can provide a greater improvement than purchasing additional compute resources.

### 7.5 Leader node bottlenecks

The leader node coordinates distributed execution, performs certain processing operations, and returns results to clients.

Workloads involving large result transfers, coordination-heavy queries, cursors, or leader-side operations can become constrained by the leader node.

Adding compute nodes does not proportionally increase leader-node resources.

Potential solutions include reducing result-set sizes, moving suitable exports to `UNLOAD`, optimizing query structure, and evaluating larger node types.

### 7.6 Lock contention

Consider two ETL jobs attempting conflicting changes to the same table.

```text
Job A: MERGE INTO transactions
Job B: MERGE INTO transactions
```

Job B may wait for Job A because of transaction or locking conflicts.

Increasing the cluster size does not eliminate the underlying conflict.

Instead, redesign the transaction boundaries, serialize conflicting writes, reduce transaction duration, or coordinate jobs through Airflow.

### 7.7 Memory spilling

Large joins, sorts, and aggregations can exceed available execution memory.

Intermediate results then spill to disk, potentially including remote storage.

Adding nodes may help if the work is distributed effectively, but the appropriate solution could instead be:

- Increasing memory available per operation.
- Adjusting workload management.
- Filtering unnecessary records before joins.
- Pre-aggregating data.
- Eliminating data skew.
- Choosing a larger node type.

### 7.8 Poor query design

Consider a table sorted by `transaction_date`.

Potentially inefficient query:

```sql
SELECT SUM(amount)
FROM transactions
WHERE EXTRACT(YEAR FROM transaction_date) = 2026;
```

More pruning-friendly query:

```sql
SELECT SUM(amount)
FROM transactions
WHERE transaction_date >= '2026-01-01'
  AND transaction_date <  '2027-01-01';
```

The second query allows Redshift to more directly exploit block metadata and sort order.

Scanning substantially less data on four nodes could be faster and cheaper than scanning the entire table on sixteen nodes.

### 7.9 Scaling efficiency and cost

Assume identical node types and an illustrative compute price of $1 per node-hour.

| Nodes | Query runtime | Compute cost per query\* |
| ----- | ------------- | ------------------------ |
| 4     | 100 sec       | $0.111                   |
| 8     | 55 sec        | $0.122                   |
| 16    | 40 sec        | $0.178                   |
| 32    | 35 sec        | $0.311                   |

\*Simplified allocation of cluster compute cost to an isolated query. Provisioned Redshift is billed for active cluster capacity, not individually for each query.

Moving from 16 to 32 nodes improves runtime by only 12.5%, while increasing the allocated compute cost by approximately 75%.

The fastest configuration is not necessarily the most economical configuration.

## 8. How do you determine the appropriate Redshift cluster size?

Cluster sizing should be a **workload-driven capacity planning exercise**, not simply a calculation based on total data volume.

### 8.1 Understand workload requirements

Consider an enterprise financial data warehouse with the following illustrative requirements.

| Requirement               | Value     |
| ------------------------- | --------- |
| Current compressed data   | 50 TB     |
| Daily net data growth     | 500 GB    |
| Retention                 | 7 years   |
| Daily ingestion           | 1 TB      |
| Registered BI users       | 500       |
| Peak concurrent queries   | 100       |
| Daily ETL jobs            | 200       |
| Dashboard P95 latency SLA | 5 seconds |
| ETL completion SLA        | 2 hours   |
| Month-end workload        | 3x normal |

The distinction between daily ingestion and net growth matters. Not all ingested data represents additional retained storage; some records may be updates, replacements, or duplicates.

### 8.2 Estimate storage capacity

A simplified storage forecast is:

**Future retained data = Current retained data + (Daily net growth × Planning days).**

Assuming 50 TB of existing compressed data and 500 GB of daily net growth:

| Time           | Estimated retained data |
| -------------- | ----------------------- |
| Current        | 50 TB                   |
| After 30 days  | 65 TB                   |
| After 90 days  | 95 TB                   |
| After 180 days | 140 TB                  |
| After 365 days | 232.5 TB                |

| Storage planning example | Value |
| --- | --- |
| Current compressed data | 50 TB |
| Net daily growth | 500 GB |
| Planning horizon | 365 days |
| Projected storage | 232.5 TB |
| Additional capacity headroom | 25% |
| Storage planning target | Approximately 290.6 TB |
| Storage-only minimum at 128 TB per ra3.4xlarge node | 3 nodes |

This is a storage calculation, not a compute recommendation. Supported target configurations, compute requirements and quotas must be evaluated separately.

For RA3 and RG clusters, managed storage allows storage and compute to scale separately, subject to documented storage capacity limits.

Therefore, a warehouse containing 200 TB of data does not necessarily need a large compute cluster if only a small portion is frequently queried.

### 8.3 Estimate required compute capacity

Consider an eight-node `ra3.4xlarge` cluster.

```text
CPU per node = 12 vCPUs
RAM per node = 96 GiB

Total CPU = 8 × 12 = 96 vCPUs
Total RAM = 8 × 96 = 768 GiB
```

However, the total RAM is not entirely available to any single query. Redshift divides resources among its internal processes and concurrent workloads.

Compute sizing should consider peak CPU utilization, memory pressure, query complexity, scan volume, execution parallelism, network throughput, and workload concurrency.

### 8.4 Estimate required scan throughput

Suppose a nightly ETL operation needs to scan 20 TB within one hour.

**Required scan throughput = 20,000 GB / 3,600 seconds.**

**Required scan throughput ≈ 5.56 GB/second.**

Assume benchmark testing measures an effective scan throughput of 700 MB/sec per node for this particular workload.

**Illustrative minimum nodes = ceiling(5,556 MB/second / 700 MB/second per node) = 8.**

Adding approximately 25% capacity headroom gives an initial candidate of 10 nodes.

These numbers are illustrative. Effective scan throughput depends on compression, cache locality, query operations, storage reads, and contention.

### 8.5 Measure concurrency requirements

Five hundred registered users do not necessarily mean five hundred simultaneously executing queries.

A useful capacity-planning approximation is Little's law:

**Little’s law: L = λ × W.**

Where:

- `L` = average number of queries in the system.
- `λ` = average query arrival rate.
- `W` = average time spent in the system.

Suppose:

```text
Query arrival rate = 20 queries/sec
Average response time = 3 seconds
```

Then:

**Average queries in the system = 20 queries/second × 3 seconds = 60.**

Approximately 60 queries would be executing or waiting at a time under steady-state assumptions.

You need to test whether the cluster can sustain this arrival rate without an ever-growing queue.

### 8.6 Monitor CloudWatch metrics

| Metric                      | What it indicates                    |
| --------------------------- | ------------------------------------ |
| `CPUUtilization`            | Compute pressure                     |
| `ReadIOPS`                  | Storage read activity                |
| `WriteIOPS`                 | Storage write activity               |
| `ReadLatency`               | Read operation latency               |
| `NetworkReceiveThroughput`  | Incoming network traffic             |
| `NetworkTransmitThroughput` | Outgoing network traffic             |
| `WLMQueueLength`            | Queries waiting for execution        |
| `WLMQueueWaitTime`          | Time spent waiting for resources     |
| `WLMQueryDuration`          | Query execution duration             |
| `ConcurrencyScalingSeconds` | Additional scaling capacity consumed |
| `PercentageDiskSpaceUsed`   | Disk utilization pressure            |

Monitor individual nodes as well as aggregate cluster metrics. Cluster averages can hide node-level skew.

The following dashboard represents a hypothetical overloaded warehouse.

| Hypothetical monitoring indicator | Observed value | Target / context |
| --- | --- | --- |
| Peak CPU utilization | 92% | Investigate sustained saturation |
| BI P95 latency | 18 seconds | 5-second target |
| Queued queries | 127 | During peak usage |
| ETL completion time | 3.4 hours | 2-hour target |

### 8.7 Analyze query execution statistics

Use `SYS_QUERY_HISTORY` to distinguish query execution time from queue waiting time.

```sql
SELECT
    TRIM(query_type) AS query_type,
    COUNT(*) AS query_count,
    AVG(elapsed_time) / 1000000.0
        AS avg_elapsed_seconds,
    AVG(queue_time) / 1000000.0
        AS avg_queue_seconds,
    AVG(execution_time) / 1000000.0
        AS avg_execution_seconds,
    AVG(lock_wait_time) / 1000000.0
        AS avg_lock_wait_seconds
FROM sys_query_history
WHERE start_time >= DATEADD(day, -7, GETDATE())
  AND status = 'success'
  AND result_cache_hit = FALSE
GROUP BY 1
ORDER BY avg_elapsed_seconds DESC;
```

Example interpretation:

| Workload              | Queue time | Execution time | Likely problem                  |
| --------------------- | ---------- | -------------- | ------------------------------- |
| BI dashboards         | 20 sec     | 2 sec          | Concurrency pressure            |
| Financial aggregation | 1 sec      | 180 sec        | Execution bottleneck            |
| ETL MERGE             | 2 sec      | 600 sec        | Expensive processing or locking |
| Ad hoc reporting      | 45 sec     | 10 sec         | Workload contention             |

For percentile latency:

```sql
SELECT
    DATE_TRUNC('hour', start_time) AS query_hour,
    COUNT(*) AS query_count,
    PERCENTILE_CONT(0.95)
        WITHIN GROUP (
            ORDER BY elapsed_time
        ) / 1000000.0 AS p95_seconds
FROM sys_query_history
WHERE start_time >= DATEADD(day, -7, GETDATE())
  AND query_type = 'SELECT'
  AND status = 'success'
GROUP BY 1
ORDER BY 1;
```

Redshift exposes elapsed, queue, execution, planning, and lock-wait measurements through this monitoring view.

### 8.8 Identify skew and spilling

```sql
SELECT
    query_id,
    step_name,
    duration,
    blocks_read,
    data_skewness,
    time_skewness,
    spilled_block_local_disk,
    spilled_block_remote_disk
FROM sys_query_detail
WHERE query_id = 123456
ORDER BY duration DESC;
```

This helps distinguish between insufficient compute capacity and inefficient query execution.

### 8.9 Get supported configuration options

Redshift provides an API to identify candidate configurations for an existing cluster.

```bash
aws redshift describe-node-configuration-options \
    --cluster-identifier production-redshift \
    --action-type resize-cluster
```

The response provides possible node types, node counts, and estimated storage utilization.

Treat this as a configuration compatibility and sizing aid, not a substitute for performance benchmarking.

### 8.10 Benchmark multiple configurations

Restore a representative production snapshot into a separate test environment and replay representative workloads.

Suppose the results are:

| Configuration | BI P95 | ETL runtime | Peak CPU | Relative base compute cost |
| ------------- | ------ | ----------- | -------- | -------------------------- |
| 4 nodes       | 18s    | 3.4h        | 92%      | 1x                         |
| 8 nodes       | 7s     | 1.9h        | 76%      | 2x                         |
| 12 nodes      | 4.2s   | 1.4h        | 61%      | 3x                         |
| 16 nodes      | 3.8s   | 1.2h        | 48%      | 4x                         |

The table compares hypothetical measurements against the five-second BI latency and two-hour ETL completion targets.

In this example, **12 nodes represent the lowest-cost tested configuration that satisfies both SLAs.**

However, eight nodes combined with concurrency scaling or SQL optimization might deliver an even better cost-performance balance.

During benchmarking, control for result caching, cold versus warm data caches, concurrency, data volume, WLM configuration, software versions, and workload composition.

For execution-focused tests, result caching can be disabled at the session level:

```sql
SET enable_result_cache_for_session TO OFF;
```

Also benchmark normal production behavior with caching enabled.

## 9. How do you scale without significantly disrupting production workloads?

A good production architecture uses multiple scaling techniques rather than performing a resize whenever demand increases.

### 9.1 Concurrency scaling

Concurrency scaling automatically provides additional compute capacity for eligible queries during periods of heavy demand.

Unlike elastic resize, concurrency scaling does not permanently change the main cluster's node count.

It is most useful when:

- Queries spend significant time waiting in queues.
- BI usage increases unpredictably.
- Hundreds of users access dashboards simultaneously.
- The base cluster is adequately sized for normal demand.

Concurrency scaling supports eligible read queries and certain write workloads. Not every SQL operation or cluster configuration qualifies.

**Implementation steps:**

1. Configure workload management queues.
2. Enable automatic concurrency scaling for appropriate queues.
3. Configure the maximum additional scaling capacity.
4. Define usage limits and cost alerts.
5. Monitor queue latency and scaling consumption.

Concurrency scaling is primarily a throughput and concurrency solution. It should not be assumed to accelerate one individual slow query by distributing that query across several independent clusters.

### 9.2 Scheduled elastic resize

For predictable workload peaks, schedule capacity changes in advance.

Example schedule:

| Time        | Workload         | Cluster nodes |
| ----------- | ---------------- | ------------- |
| 00:00–06:00 | Nightly ETL      | 12            |
| 06:00–08:00 | Data validation  | 8             |
| 08:00–18:00 | BI and analytics | 12            |
| 18:00–00:00 | Light usage      | 4             |

| Illustrative daily capacity | Node-hours |
| --- | --- |
| Fixed 12-node capacity for 24 hours | 288 |
| Scheduled capacity above | 232 |
| Relative reduction in base compute capacity | 19.4% |

This theoretical saving excludes transition time, managed storage costs, reservations, and concurrency scaling charges.

Frequent daily resizing is not always advisable. If transitions interfere with production workloads or cache performance, maintaining stable base capacity and using concurrency scaling may be preferable.

### 9.3 Workload isolation using Redshift data sharing

For large enterprise environments, separate ETL and analytics compute resources.

With this architecture:

[data-warehouse-diagram:redshift-sharing-compute-isolation]

| Warehouse             | Responsibility                         |
| --------------------- | -------------------------------------- |
| Producer              | Data ingestion and transformation      |
| BI consumer           | Dashboards and operational reporting   |
| Finance consumer      | Financial reconciliation and reporting |
| Data science consumer | Exploration and analytical processing  |

Each consumer can scale independently without maintaining its own complete physical copy of the shared data.

Benefits include workload isolation, independent compute budgets, and reduced contention between ETL and BI.

However, data sharing does not eliminate every dependency. Resizing a producer can temporarily affect connected consumers, and concurrent writes against shared data still require careful transaction design.

### 9.4 Redshift Serverless

For unpredictable workloads, Serverless provides automatic compute scaling without manually managing cluster node counts.

Automatic compute allocation follows workload demand within configured service and workgroup limits. It does not use a manually selected provisioned-node schedule.

Serverless lets you configure base capacity, maximum capacity, and usage limits. It automatically adjusts resources for workload demand, including supported AI-driven price-performance optimization.

Changing the base capacity itself can interrupt some running queries, so it should still be treated as a controlled production change.

Serverless is particularly attractive for intermittent workloads, unpredictable BI demand, development environments, and independently scaled analytical consumers.

## 10. Production-safe cluster resizing strategy

Assume you need to resize a production warehouse from four to twelve nodes while maintaining data freshness and dashboard availability.

### Phase 1: Pre-resize assessment

Collect baseline metrics for at least one representative business cycle.

| Area          | Validation                                      |
| ------------- | ----------------------------------------------- |
| Performance   | P50, P95 and P99 query latency                  |
| Workloads     | ETL schedules and BI usage                      |
| Storage       | Current and projected data volumes              |
| Configuration | Supported resize options                        |
| Security      | IAM, KMS, networking and security groups        |
| Dependencies  | Airflow, JDBC, BI tools and data sharing        |
| Recovery      | Snapshot availability and restoration procedure |
| Cost          | Node pricing, storage and reservations          |

Also check whether any zero-ETL integrations require resynchronization following the proposed configuration change.

### Phase 2: Create a recovery point

```bash
aws redshift create-cluster-snapshot \
    --cluster-identifier production-redshift \
    --snapshot-identifier pre-resize-snapshot
```

Verify that the snapshot is available before proceeding.

A snapshot protects warehouse state at a particular point in time. It does not independently capture all future writes, so post-snapshot data must remain recoverable through source systems, CDC logs, or ingestion storage.

### Phase 3: Protect data ingestion

For a Kafka-based CDC architecture:

[data-warehouse-diagram:redshift-resize-ingestion-recovery]

During the resize:

- Allow source databases to continue processing transactions.
- Continue capturing CDC events into Kafka.
- Persist replayable batches in S3.
- Temporarily delay warehouse writes if necessary.
- Resume loading from the last successfully committed checkpoint.
- Apply idempotent merges to prevent duplicate records.

For example, if ingestion produces 100 GB per hour and a warehouse interruption lasts 15 minutes, approximately 25 GB must be buffered.

The transactional applications remain operational even when analytical warehouse ingestion pauses briefly.

### Phase 4: Initiate resize during a low-traffic window

For example:

```text
01:00 — Pause new Redshift load jobs
01:05 — Drain active transactions
01:10 — Initiate elastic resize
         Monitor resize and cluster health
         Resume workloads after readiness checks
         Validate ingestion and dashboard performance
```

The timings are an illustrative maintenance schedule, not guaranteed resize completion times.

### Phase 5: Monitor resize progress

```bash
aws redshift describe-resize \
    --cluster-identifier production-redshift
```

Also monitor cluster status:

```bash
aws redshift describe-clusters \
    --cluster-identifier production-redshift \
    --query 'Clusters[0].{
        Status:ClusterStatus,
        NodeType:NodeType,
        Nodes:NumberOfNodes
    }'
```

During applicable classic resize operations:

```sql
SELECT *
FROM sys_restore_state;
```

Monitor Redshift events, CloudWatch metrics, connection errors, data-sharing availability, and application health.

### Phase 6: Resume and validate workloads

Perform post-resize checks:

| Validation        | Expected result               |
| ----------------- | ----------------------------- |
| Cluster status    | Available                     |
| Compute nodes     | Target configuration          |
| Row counts        | Match reconciled source state |
| Financial totals  | Match expected balances       |
| CDC checkpoint    | No missing committed events   |
| Data freshness    | Within SLA                    |
| BI queries        | Successful                    |
| Data distribution | Acceptable skew               |
| Query latency     | Meets target                  |
| Failed queries    | Return to normal levels       |

For financial data, row counts alone are insufficient.

Example reconciliation:

```sql
SELECT
    transaction_date,
    COUNT(*) AS transaction_count,
    SUM(amount) AS total_amount
FROM transactions
WHERE transaction_date >= CURRENT_DATE - 7
GROUP BY transaction_date
ORDER BY transaction_date;
```

Compare the results against a trusted source or a pre-resize control dataset at the same logical cutoff.

### Phase 7: Recovery and rollback

Neither elastic nor classic resize should be treated as an operation that can simply be canceled.

If a completed resize introduces significant problems, the recovery approach may include another supported resize to the previous configuration or restoring a snapshot to a replacement cluster and replaying subsequent changes.

Define rollback criteria before the operation.

For example:

```text
Rollback or remediate if:

- Critical dashboards remain unavailable.
- Data reconciliation fails.
- Ingestion cannot recover its committed checkpoint.
- Query P95 latency exceeds the agreed threshold.
- The new configuration cannot satisfy business SLAs.
```

## 11. Blue-green resizing for mission-critical workloads

When even brief production interruptions are unacceptable, consider a parallel-cluster migration.

### Implementation steps

[data-warehouse-diagram:redshift-blue-green-cutover]

| Step | Activity                                                    |
| ---- | ----------------------------------------------------------- |
| 1    | Create a consistent snapshot of the existing cluster        |
| 2    | Restore into a separate target cluster                      |
| 3    | Configure the desired node type and count                   |
| 4    | Restore security, networking and operational configuration  |
| 5    | Replay all post-snapshot inserts, updates and deletes       |
| 6    | Benchmark target cluster performance                        |
| 7    | Validate data and business metrics                          |
| 8    | Briefly fence source writes and replay the final changes    |
| 9    | Redirect applications to the target cluster                 |
| 10   | Retain the old environment for a controlled rollback period |

AWS documents a snapshot, restore, and resize approach for reducing write interruptions when normal elastic resizing is unsuitable.

### Important production considerations

Blue-green migration requires reliable incremental synchronization. You must preserve transaction ordering, schema changes, hard deletes, and committed ingestion checkpoints.

Application cutover can be managed through a controlled connection configuration change or supported endpoint transition.

Connection pools must reconnect and re-resolve endpoints appropriately.

If the new warehouse starts accepting writes, reverting to the old warehouse requires reconciling those new writes. Simply switching the endpoint back could lose data.

### Trade-offs

| Advantage                                             | Disadvantage                              |
| ----------------------------------------------------- | ----------------------------------------- |
| Minimal production interruption                       | Temporary duplicate compute costs         |
| Independent performance testing                       | Additional synchronization complexity     |
| Controlled application cutover                        | More operational coordination             |
| Existing environment remains available during testing | Rollback becomes complex after new writes |
| Suitable for major configuration changes              | Requires comprehensive validation         |

## 12. Automated scaling decision framework

An enterprise can implement a controlled scaling controller using CloudWatch, EventBridge, Lambda, and Step Functions.

Example scaling policies:

| Condition                                     | Action                                    |
| --------------------------------------------- | ----------------------------------------- |
| CPU above 80% for 30 minutes and SLA breaches | Evaluate sustained compute scaling        |
| High queue wait but low execution time        | Evaluate WLM and concurrency scaling      |
| High disk spilling                            | Investigate memory and query optimization |
| High execution skew                           | Optimize distribution strategy            |
| Predictable month-end workload                | Schedule elastic resize                   |
| CPU below 25% for several days                | Evaluate scale-in                         |
| Resize already in progress                    | Block another resize request              |
| Critical financial closing period             | Prevent unapproved capacity changes       |

These thresholds are illustrative starting points, not AWS defaults.

A production scaling controller should implement hysteresis, cooldown periods, minimum and maximum capacity, cost limits, distributed locking, approval gates, idempotent API calls, and post-change SLA validation.

Avoid scaling solely based on short-lived CPU spikes.

## 13. How to choose the correct scaling mechanism

[data-warehouse-diagram:redshift-scaling-selection]

| Measured bottleneck | Recommended starting point |
| --- | --- |
| Increasing storage volume | Evaluate managed-storage capacity separately from compute |
| Sustained high CPU and execution-time SLA breaches | Benchmark supported horizontal or vertical resizing |
| High queue wait with short execution time | Tune WLM and concurrency scaling for eligible queries |
| Memory pressure and spilling | Optimize SQL, WLM, skew and memory capacity |
| Uneven data distribution | Fix distribution strategy and hot keys |
| Major unsupported elastic target | Evaluate classic resize or a parallel-cluster migration |
| Unpredictable workload demand | Evaluate Serverless capacity controls and budgets |
| ETL and BI contention | Isolate compute using data sharing where suitable |
| Transaction lock contention | Coordinate conflicting writers and shorten transactions |

## 14. Common production mistakes

| Mistake                                        | Consequence                               |
| ---------------------------------------------- | ----------------------------------------- |
| Scaling solely based on data volume            | Overprovisioned compute                   |
| Assuming twice the nodes means twice the speed | Poor cost-performance efficiency          |
| Ignoring data skew                             | Persistent execution bottlenecks          |
| Assuming elastic resize has zero downtime      | Unexpected application failures           |
| Resizing during peak ETL processing            | Interrupted transactions and delayed data |
| Ignoring cache warm-up                         | Misleading post-resize benchmarks         |
| Not checking supported node configurations     | Failed resize requests                    |
| Ignoring reserved node commitments             | Unexpected infrastructure costs           |
| Scaling down without evaluating memory         | Increased spilling and slower queries     |
| Not preserving ingestion checkpoints           | Missing or duplicate records              |
| Not validating financial aggregates            | Undetected data correctness problems      |
| Automating resize without cooldown periods     | Repeated and disruptive capacity changes  |

## 15. Interview-ready answer

Amazon Redshift scales using its massively parallel processing architecture, managed storage, horizontal and vertical compute scaling, concurrency scaling, and independent compute warehouses through data sharing.

For provisioned clusters, AWS provides two primary resize mechanisms:

**Elastic resize** is preferred for routine capacity adjustments. It can rapidly add or remove nodes and support certain node-type changes. In-place resizing can preserve the existing logical slice count while reallocating slices across compute nodes, minimizing the amount of restructuring required.

**Classic resize** is used for major configuration changes that cannot be supported through elastic resize. It creates a replacement cluster, migrates the database, and can establish a different slice topology, requiring more extensive redistribution.

Increasing the number of nodes does not always improve performance because query execution may be constrained by data skew, network redistribution, locking, leader-node processing, inefficient SQL, or insufficient parallelism.

To determine the appropriate cluster size, I would analyze data growth, query complexity, CPU utilization, memory spilling, concurrency, queue latency, and business SLAs. I would then benchmark multiple configurations using representative production workloads and select the lowest-cost configuration that satisfies performance and availability requirements.

For production-safe scaling, I would combine scheduled elastic resizing, concurrency scaling, workload isolation, durable CDC buffering, retry-safe ingestion pipelines, snapshots, controlled application cutover, and post-resize reconciliation.

For particularly critical systems, I would consider a blue-green migration to validate the target configuration before redirecting production traffic.

**The fundamental principle is that scaling should solve a measured resource bottleneck, rather than compensate for inefficient data modeling or query execution.**

All workload measurements, benchmark results, cost calculations, and architecture schedules above are illustrative. Actual production sizing requires workload testing and verification of supported configurations, regional availability, service quotas, and resize prerequisites.

### Official AWS references

- [Resizing an Amazon Redshift cluster](https://docs.aws.amazon.com/redshift/latest/mgmt/resizing-cluster.html)
- [Amazon Redshift provisioned cluster specifications](https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-clusters.html)
- [Concurrency scaling](https://docs.aws.amazon.com/redshift/latest/dg/concurrency-scaling.html)
- [Redshift performance monitoring metrics](https://docs.aws.amazon.com/redshift/latest/mgmt/metrics-listing.html)
- [SYS_QUERY_HISTORY](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_HISTORY.html)
- [SYS_QUERY_DETAIL](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html)
- [Redshift Serverless compute capacity](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-capacity.html)
