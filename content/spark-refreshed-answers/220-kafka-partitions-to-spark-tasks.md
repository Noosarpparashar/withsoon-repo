# How are Kafka partitions mapped to Spark tasks?

In the normal Structured Streaming micro-batch Kafka source, **the default mapping is one Kafka topic-partition offset range to one Spark input partition, processed by one logical scan task.** Source options can split large ranges into additional input partitions.

Kafka source partitions determine the baseline scan work. Available Spark task slots determine how much of that work runs concurrently. Downstream shuffles can establish a different partition count.

## 1. Default partition-to-task mapping

For a topic with four active partitions and two executors offering two single-core task slots each, the driver plans a separate offset range for each topic partition:

[spark-reference:kafka-default-task-mapping]

| Kafka topic partition | Planned range [start, end) | Illustrative scan task |
| --- | --- | --- |
| transactions-0 | [0, 1000) | Task 0 |
| transactions-1 | [0, 2000) | Task 1 |
| transactions-2 | [0, 1500) | Task 2 |
| transactions-3 | [0, 3000) | Task 3 |

The end offset is exclusive: [0, 1000) includes offsets 0 through 999. Each task fetches its assigned range from Kafka brokers. Offset span is not necessarily a returned-record count when there are gaps or visibility restrictions.

Task labels are illustrative. One logical task can have multiple attempts after retries or speculation; the diagram is not a permanent executor assignment or a count of all tasks in the complete query.

## 2. Input tasks versus concurrent tasks

Assume every Kafka partition has data in the planned batch, no source splitting override, one CPU per task, and enough otherwise available resources:

[spark-reference:kafka-task-parallelism-simulator]

With 20 active Kafka partitions and 8 available cores, the default model has 20 scan tasks, up to 8 concurrent tasks, and 3 idealized waves: 8, 8, and 4 tasks. Its initial slot occupancy is 100%, which is not a claim that observed CPU usage will be 100%.

| Kafka topic partitions | Available task slots / cores | Planned input tasks | Concurrent input tasks, up to |
| --- | --- | --- | --- |
| 4 | 16 | 4 | 4 |
| 16 | 16 | 16 | 16 |
| 32 | 16 | 32 | 16 |
| 100 | 20 | 100 | 20 |

With four scan tasks and sixteen available single-core slots, this scan cannot run sixteen useful tasks at once. Additional work waits in waves when tasks outnumber slots. Other queries, or later stages with more partitions, may use the remaining capacity.

Actual task slots depend on executor resources, spark.task.cpus, scheduling, and other workload demands. Empty ranges, source limits, and split options also affect the useful scan work; configured Kafka partition count alone is not a measurement of CPU utilization.

## 3. Multiple tasks can read one Kafka partition

minPartitions can ask the source to split large offset ranges:

```python
kafka_df = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", "localhost:9092")
    .option("subscribe", "transactions")
    .option("minPartitions", 4)
    .load()
)
```

For one Kafka partition with a planned range [0, 100000), a possible four-way split is:

[spark-reference:kafka-one-partition-split-tasks]

| Kafka topic partition | Assigned range [start, end) | Illustrative scan task |
| --- | --- | --- |
| transactions-0 | [0, 25000) | Task 1 |
| transactions-0 | [25000, 50000) | Task 2 |
| transactions-0 | [50000, 75000) | Task 3 |
| transactions-0 | [75000, 100000) | Task 4 |

The tasks read disjoint subranges of the same Kafka partition. The topic still has one partition; Spark has divided this batch's source work rather than repartitioning Kafka itself.

**minPartitions is a hint, not an exact task-count guarantee.** Rounding, the volume distribution, and partitions without new data can change the count. Splitting also requires enough available task slots and useful work to improve concurrency. Broker, network, decoding, and sink bottlenecks can limit any speedup.

Some connector versions also provide maxRecordsPerPartition for source-range splitting. Verify availability and behavior in the deployed connector rather than assuming every release supports the same controls.

## 4. repartition() changes downstream work

```python
kafka_df = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", "localhost:9092")
    .option("subscribe", "transactions")
    .load()
)

downstream_df = kafka_df.repartition(100)
```

In the ordinary micro-batch plan, the source tasks first read their Kafka ranges and feed a shuffle. repartition(100) establishes the requested downstream partitioning; it does not retroactively create 100 Kafka scan ranges.

For example, ten active Kafka partitions can produce ten source tasks that feed a shuffle with 100 downstream partitions. This may help later processing, but the source-reading stage still has its separately planned task count and the shuffle adds work.

| Control | Main effect |
| --- | --- |
| More Kafka topic partitions | Can raise default source parallelism when traffic is distributed across them |
| minPartitions | Hint to split source offset ranges into more Spark scan partitions |
| maxRecordsPerPartition, where supported | Additional source-range splitting control |
| repartition(n) | Requests a shuffle and downstream partitioning |
| spark.sql.shuffle.partitions | Default partition count for eligible SQL shuffles, not the Kafka source mapping |
| maxOffsetsPerTrigger | Approximate total offset budget for a micro-batch, not a task-count or byte limit |

Use the physical plan and Spark UI to distinguish source tasks from tasks after an Exchange. An explicit repartition count and the default SQL shuffle count serve different planning roles.

## 5. Executor assignment is not permanent

Spark schedules tasks according to resources and scheduling decisions. A Kafka topic partition can be read by different executors in different batches or attempts. Consumer caching/locality can influence placement without guaranteeing permanent ownership.

Spark manages explicit source offset ranges and checkpointed query progress. Its Kafka source does not commit consumer offsets back to Kafka as the recovery mechanism. A manually shared kafka.group.id is not the way to allocate one Spark executor to each topic partition.

## 6. Kafka partition skew can create scan-task skew

Without source-range splitting, a topic partition with much more work can produce a long-running scan task:

[spark-reference:kafka-source-volume-skew]

In this illustrative batch, partition 3 supplies 100000 records while the other partitions supply 10000, 12000, and 8000. If costs per record are similar, that larger range can become a straggler. Actual work also depends on record bytes, decoding cost, broker throughput, and transformations; equal record counts do not guarantee equal task times.

Potential remedies include improving producer partition-key distribution, splitting large ranges with supported source options, or adding Kafka partitions where traffic can be distributed effectively. Preserve the intended key-ordering contract when changing producer/partitioning behavior.

More Spark cores alone do not divide one unsplit source range. Conversely, source-range splitting does not automatically fix a hot-key bottleneck introduced later by a groupBy or join shuffle. Inspect source volume and downstream shuffle skew separately.

## 7. Ordering requires an application contract

Kafka provides an offset order within each partition, not a global order across partitions. Parallel range reads, task completion order, shuffles, and sink writes do not establish an end-to-end ordered output DataFrame.

Retain topic, partition, and offset for source-relative ordering and traceability. If the business needs per-key sequencing, use the appropriate event identity/order and state/sink design. A local sort or range read alone does not impose a total order on distributed output or coordinate effects from separate tasks.

## 8. Interview-ready answer

> By default, each Kafka topic-partition range maps to a Spark input partition and one logical scan task in a micro-batch. Available task slots determine how many of those tasks run concurrently.
>
> This mapping can be split: minPartitions, and other controls where supported, allow several tasks to read disjoint ranges from one Kafka partition. The requested count is a hint rather than a guaranteed speedup.
>
> repartition() changes processing after a shuffle, not source-reading parallelism. Tasks are not permanently bound to executors, and parallel processing requires explicit ordering and retry semantics at the application boundary.

**Key takeaway:** Keep Kafka partitions, Spark scan partitions, concurrent task slots, and downstream shuffle partitions distinct.
