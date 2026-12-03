# Which ingestion, partitioning, memory, and Adaptive Query Execution settings should be tuned?

Tune **scan/admission size, partitioning, executor resources and concurrency, and AQE together**. First identify whether pressure comes from large tasks, too many simultaneous tasks, skew, state, disk, or the sink. A setting that reduces scheduling overhead can still increase per-task working memory.

The defaults below describe Apache Spark's documented settings; deployed versions and distributions can differ. None of these settings alone guarantees that a workload fits in memory.

## 1. File-scan planning and streaming admission

| Setting | Purpose and scope |
| --- | --- |
| `spark.sql.files.maxPartitionBytes` | File bytes used when planning scan partitions; default 134,217,728 bytes, or 128 MiB. Not a whole-job input cap or task-RAM limit |
| `spark.sql.files.openCostInBytes` | Estimated file-opening cost expressed as equivalent bytes; default 4 MiB. Influences small-file packing, not physical compaction |
| `maxOffsetsPerTrigger` | Kafka source's aggregate offset budget per micro-batch, not records/second, bytes, or a per-partition maximum |
| `maxFilesPerTrigger` | File source's count of eligible new files admitted per micro-batch |
| `maxBytesPerTrigger` | Source/version-specific byte admission budget; not a universal option or executor-memory limit |

For the file source in versions that implement byte admission, choose either `maxFilesPerTrigger` or `maxBytesPerTrigger`, not both. The byte budget can be exceeded to admit at least one oversized file and make progress.

For batch workloads, reduce total input through partition pruning, column pruning, supported predicate pushdown, and logical incremental ranges. Scan partition sizing alone does not reduce the amount of data selected by the query.

## 2. Partitioning and task concurrency

| Setting | Purpose and scope |
| --- | --- |
| `spark.sql.shuffle.partitions` | Initial partition count for many SQL joins/aggregations; default 200, subject to applicable AQE planning |
| `spark.default.parallelism` | Default parallelism for applicable RDD operations and related planning defaults; not an alias for SQL shuffle partitions |
| `spark.sql.files.minPartitionNum` | Suggested minimum file-scan partition count, not a guarantee |
| `spark.sql.files.maxPartitionNum` | Suggested maximum file-scan partition count where supported, not a hard cap |
| `spark.task.cpus` | CPU allocation per task; default 1. Affects task slots rather than setting a per-task memory limit |

Start with manageable scan workloads and measure actual task working sets. Roughly 100–200 MiB of scan input can be an experiment, not a universal target for scans, shuffles, cached data, or decoded memory.

Size shuffle parallelism from expected shuffled bytes and skew, not just core count. Increase useful partitions when tasks are oversized; avoid creating excessive tiny tasks. Do not assume AQE can repair every undersized initial partition count or hot key.

## 3. Memory and executor resources

| Setting | Purpose and scope |
| --- | --- |
| `spark.executor.memory` | JVM heap allocated per executor |
| `spark.executor.memoryOverhead` | Additional executor allocation for non-heap/native usage and Python where not budgeted separately; applicability and allocation rules depend on the cluster manager |
| `spark.executor.cores` | Executor CPU allocation, affecting simultaneous task slots |
| `spark.executor.instances` | Executor count for static allocation; dynamic allocation changes the interpretation |
| `spark.driver.memory` | Driver JVM heap; it does not make unbounded `collect()` safe |
| `spark.memory.fraction` | Fraction of heap after Spark's reserved-memory allowance used for unified execution/storage; default 0.6 |
| `spark.memory.storageFraction` | Fraction of the unified region protected from execution-driven storage eviction; default 0.5, not a permanent fixed cache allocation |
| `spark.local.dir` | Local scratch directories for shuffle/spill and related storage, subject to cluster-manager overrides |

For a constrained cluster, reduce simultaneous tasks per executor if memory contention is the bottleneck, allow adequate overhead, avoid unnecessary caching, and ensure sufficient local disk capacity and bandwidth. More executor cores can increase memory pressure by running more tasks at once.

Tune task sizes and executor resources before changing internal memory fractions. Disk spill only helps supported operators; large records, non-spillable allocations, and Python/native memory can still cause failure.

## 4. Adaptive Query Execution

| Setting | Purpose and important details |
| --- | --- |
| `spark.sql.adaptive.enabled` | Umbrella AQE switch; enabled by default in modern Spark |
| `spark.sql.adaptive.coalescePartitions.enabled` | Allows coalescing of small post-shuffle partitions |
| `spark.sql.adaptive.advisoryPartitionSizeInBytes` | Advisory shuffle size, default 64 MiB; not a guaranteed partition size or memory cap |
| `spark.sql.adaptive.coalescePartitions.parallelismFirst` | Controls whether coalescing prioritizes parallelism over the advisory size; inspect the resulting task count and size |
| `spark.sql.adaptive.skewJoin.enabled` | Enables supported adaptive skew-join optimization |
| `spark.sql.adaptive.skewJoin.skewedPartitionFactor` | Relative skew threshold, default 5 times the median partition size |
| `spark.sql.adaptive.skewJoin.skewedPartitionThresholdInBytes` | Absolute skew threshold, default 256 MiB; the partition must exceed both this and the relative threshold |
| `spark.sql.adaptive.autoBroadcastJoinThreshold` | AQE-specific runtime broadcast threshold; a chosen build side still needs to fit safely on executors |

For eligible batch SQL/DataFrame workloads, AQE uses runtime statistics to coalesce small shuffle partitions, handle supported skew, and change join strategies. It can help a small cluster, but it is not a substitute for enough memory, disk, or an appropriate initial plan.

**Streaming support is version- and mode-dependent.** Spark 4.1 added AQE support for stateless streaming workloads, controlled by `spark.sql.adaptive.streaming.stateless.enabled`. Do not extend that to all stateful streaming queries. Current Real-time Mode does not support AQE. Eligible batch operations inside `foreachBatch` can also benefit from batch AQE, without making the entire upstream streaming plan adaptive.

For stateful queries, preserve checkpoint-compatible state partitioning and state-provider settings across ordinary restarts. A deliberate migration is different from tuning a fresh batch application.

[spark-reference:spark-tuning-control-scopes]

## 5. Illustrative startup configuration

The following is an example for a **batch workload with static executor allocation**. Set resource properties at application startup, such as through submission configuration; changing a running session does not recreate executors with new heap/core allocations.

```properties
# File-scan planning
spark.sql.files.maxPartitionBytes=128m

# Initial shuffle planning and task CPU allocation
spark.sql.shuffle.partitions=800
spark.task.cpus=1

# Static executor resources
spark.dynamicAllocation.enabled=false
spark.executor.instances=4
spark.executor.cores=4
spark.executor.memory=8g
spark.executor.memoryOverhead=2g

# Eligible adaptive SQL execution
spark.sql.adaptive.enabled=true
spark.sql.adaptive.coalescePartitions.enabled=true
spark.sql.adaptive.advisoryPartitionSizeInBytes=128m
spark.sql.adaptive.coalescePartitions.parallelismFirst=false
spark.sql.adaptive.skewJoin.enabled=true
```

This example requests **16 executor cores and 32 GiB of executor heap**. On container-based deployments that apply the listed overhead, heap plus overhead totals approximately **40 GiB**, before driver/cluster services and any separately configured memory allocations. It must fit the actual hosts and deployment limits; it is not a recommendation for a cluster with less capacity.

The initial 800 shuffle partitions are illustrative. Validate against shuffled bytes, task skew, peak memory, spills, local disk usage, GC, and runtime. AQE may change the final count, and its 128 MiB advisory target is not an exact size guarantee.

## Interview-ready answer

Tune the amount admitted per micro-batch or planned scan task, initial shuffle parallelism, executor heap/overhead and task concurrency, then applicable AQE coalescing/skew/join controls. Keep their units and scope separate: bytes per scan partition, offsets/files per batch, task slots, and JVM/native resource budgets are different limits. Use execution metrics to tune them together, preserve streaming checkpoint compatibility, and verify AQE support for the deployed Spark version and mode.
