# How do you reduce that lag?

Reduce Kafka–Spark lag by **finding the bottleneck and raising sustainable end-to-end completed throughput above the incoming rate**. Matching arrivals stops further growth; clearing an existing backlog requires spare capacity after processing new arrivals.

## 1. Measure the bottleneck first

Compare Kafka source-visible end positions with Spark's successfully completed positions per topic-partition, using consistent next-offset semantics. Inspect both total backlog and the worst partition.

Use Spark UI and query progress to examine:

- `inputRowsPerSecond` and `processedRowsPerSecond`, with their measurement intervals. Spark's admitted input rate is not independent producer throughput, and its processing-time rate is not automatically sustained wall-clock completion throughput.
- Batch duration and time spent in offset planning, execution, state commits, and sink writes.
- Executor CPU, GC, memory pressure, task skew, shuffle, disk spill, and failures.
- State size, watermark progress, checkpoint/storage latency, and destination write latency.

If the sink dominates batch duration, more Spark executors may simply create more sink contention. If available CPU is idle because admission is too restrictive, adding memory is unlikely to address the bottleneck.

## 2. Apply the appropriate optimization

| Bottleneck | Targeted action and conditions |
| --- | --- |
| Insufficient computing resources | Increase executors, task slots, or memory according to measured CPU/memory pressure and useful parallelism |
| Limited Kafka read parallelism | Consider source range splitting with `minPartitions`, a hint, or a planned Kafka partition increase; downstream `repartition()` does not increase source scan parallelism |
| Data skew | Fix hot keys or source-range imbalance; use repartitioning or salting only where the query supports it and the required shuffle actually redistributes work |
| Expensive transformations | Prefer equivalent built-in expressions over UDFs; prune columns and filter early where business and event-time semantics permit |
| Expensive joins | Reduce unnecessary join work; benchmark a supported broadcast join with a genuinely small static side, rather than broadcasting streaming state |
| Excessive shuffle | Remove avoidable wide transformations and choose suitable partition sizes/counts, respecting stateful checkpoint compatibility |
| Large streaming state | Use supported event-time cleanup with a business-appropriate watermark and join/deduplication rules; do not shorten lateness merely to hide a completeness problem |
| Slow state management | Benchmark RocksDB for large state/JVM-GC pressure; assess native memory, local disk, checkpoint cost, and migration constraints |
| Slow downstream sink | Use appropriate bulk operations, batching, indexes, and bounded write concurrency while preserving idempotency/commit guarantees |
| Restrictive ingestion limits | Increase `maxOffsetsPerTrigger` incrementally only if Spark and the sink have capacity; compare completed throughput, lag, and failures after the change |
| Inefficient trigger interval | Balance scheduling overhead against idle time and latency; the interval does not force a slow batch to finish sooner |
| Frequent failures | Resolve OOMs, deterministic errors, contention, and infrastructure instability so recovery work does not repeatedly consume capacity |

Treat RocksDB as a workload-dependent state-management choice, not a universal speed switch. It manages state using native memory and local disk and can reduce JVM GC pressure, but does not eliminate storage or checkpoint work.

For a stateful query, Spark documents that the state-store provider and state partition count must remain compatible with the existing checkpoint. Do not casually change `spark.sql.streaming.stateStore.providerClass` or the stateful `spark.sql.shuffle.partitions` setting on restart. A migration/new-query cutover needs an explicit state, source-position, and sink-replay plan; deleting the checkpoint is not a lag optimization.

## 3. Drain the accumulated backlog

Assume:

- New arrivals: **100,000 records/second**.
- Initial backlog: **6,000,000 records**.
- Optimized sustainable completion: **150,000 records/second**.

**Net drain rate = 150,000 − 100,000 = 50,000 records/second**

**Estimated catch-up time = 6,000,000 ÷ 50,000 = 120 seconds**

[spark-reference:kafka-spark-lag-drain]

This assumes constant rates, comparable source/completed record counts, no loss or replay, and sufficient source retention. It is a continuous-rate planning estimate; actual micro-batch progress is committed in steps and can vary with state, skew, and sink behavior.

If completion throughput is equal to arrivals, the backlog stays roughly constant. If it is lower, the backlog continues growing. Measure spare completed throughput rather than treating all processing capacity as available for old data.

## 4. Prevent recurrence

- Alert on per-partition backlog, oldest waiting data where measurable, batch duration, failures, and sink throttling.
- Maintain tested capacity headroom for expected peaks and recovery work.
- Use admission limits to keep work manageable, without unnecessarily starving available capacity.
- Keep Kafka retention sufficient for the maximum planned outage, backlog, and recovery horizon.
- Use autoscaling where supported, accounting for scale-up time, state reload cost, source parallelism, and sink limits.

Validate changes against the same workload and correctness requirements. Do not declare success solely because `processedRowsPerSecond` rises; confirm that completed source lag falls without increasing data loss, duplicate effects, or unacceptable latency.

## Interview-ready answer

First identify whether lag is caused by source parallelism, query work, skew, state management, resources, or the sink. Apply a targeted optimization and verify sustainable completed throughput. To clear existing lag, that throughput must exceed new arrivals: six million waiting records drain in an estimated 120 seconds when spare capacity is 50,000 records/second. Backpressure protects stability, but fixing sustained lag requires addressing the real bottleneck and preserving recovery guarantees.
