# What causes lag in a Kafka and Spark pipeline?

**Lag is input that has arrived at Kafka but has not yet been covered by Spark's successfully completed processing.** It grows when source arrivals outpace end-to-end completed throughput. A backlog can also remain after a temporary outage even when the restarted pipeline is now faster than incoming traffic.

## 1. Measure lag with consistent offset positions

For each topic-partition, an offset-distance measure is:

**Lag = current source-visible end offset − end offset of Spark's last successfully completed batch**

Both positions are **exclusive end / next-offset positions**. For example, if the current end is 2000 and Spark has completed `[0, 1500)`, lag is 500 offset positions. Do not subtract the last processed record's offset, 1499, from an exclusive end and report 501.

Use positions from the same cluster, topic lifecycle, partition, and compatible Kafka isolation/visibility semantics. Offset gaps from compaction or transactions mean offset distance is not necessarily an exact count of readable records.

Spark's planned batch end offset is not proof of successful completion. Tie progress to a completed batch or successful query progress; inspect the checkpoint's offset and commit logs together when diagnosing recovery.

## 2. Common causes

| Cause | Why it can increase lag |
| --- | --- |
| High producer throughput | Arrivals exceed sustainable end-to-end completed throughput |
| Insufficient resources | Limited CPU, memory, or effective task slots restrict processing capacity |
| Too little Kafka read parallelism | Few active partitions can limit default scan parallelism; supported range splitting such as `minPartitions` can help, so partition count is not always a hard ceiling |
| Data skew | Large source ranges or hot downstream keys create stragglers that hold back batch completion |
| Expensive transformations | Complex joins, aggregations, sorting, or UDFs increase batch work |
| Excessive shuffle | Network transfer, serialization, sorting, and disk spilling consume processing time |
| Large streaming state | Growing state or ineffective cleanup increases state access, checkpoint, and commit cost |
| Slow downstream sink | Database, API, or storage writes delay successful micro-batch completion |
| Restrictive input limits | A low `maxOffsetsPerTrigger` can admit less work than available capacity could process |
| Long trigger intervals | Idle time between batches can reduce average consumption capacity when a backlog exists |
| Resource contention | Other workloads compete for CPU, memory, disk, network, or storage-service capacity |
| Frequent failures | Task retries, executor loss, replay, and application restart delay completed progress |

Increasing executors alone may not help if a hot partition, inefficient query, or destination bottleneck limits throughput. Input limits can also be intentional protection for a constrained sink.

## 3. Example: backlog grows to six million records

Assume zero initial backlog, production of **100,000 records/second**, and sustainable end-to-end completion of **80,000 records/second**. With comparable input/completed record counts and no loss or replay:

**Growth = 20,000 records/second = 1.2 million records/minute**

**After five minutes: 20,000 × 300 = 6,000,000 records**

[spark-reference:kafka-spark-lag-growth]

These are hypothetical record counts, not a claim that every offset span equals that many records. Catching up requires completion throughput above the subsequent arrival rate; merely matching it stops further growth but does not drain the existing backlog.

## 4. Identify the bottleneck

- **Source progress:** Compare Kafka end positions with Spark's completed positions per partition. Track both total backlog and the worst partition; include timestamps so stale samples do not look current.
- **Spark rates:** Inspect `inputRowsPerSecond` and `processedRowsPerSecond`, but interpret their measurement intervals. The first reflects rows admitted/read by Spark, not independent Kafka producer throughput; the second is a processing-time rate, not a guarantee of sustained wall-clock completion rate.
- **Batch duration:** Break down offset planning, processing, state commit, and sink/commit time. A single healthy-looking row-rate value can hide trigger idle time or a slow phase.
- **Executor metrics:** Inspect CPU, GC, memory pressure, task-duration skew, shuffle, spills, and retries.
- **State metrics:** Inspect state size, update/commit duration, watermark progress, and whether intended cleanup is occurring.
- **Sink metrics:** Measure write latency, request throttling, connection/concurrency limits, and commit failures.

Structured Streaming's Kafka source does not commit Kafka consumer-group offsets. Conventional group-commit lag dashboards can therefore be missing or misleading for Spark; use Spark query/checkpoint progress and the appropriate Kafka source positions.

Also distinguish **source offset lag** from **time-to-result latency**. Even after input is processed, a watermarked Append aggregation may wait for finalization before emitting output.

## Interview-ready answer

Kafka–Spark lag grows when arrivals exceed end-to-end completed processing, including sink commits. Causes include limited parallelism, skew, expensive transformations, shuffles, growing state, slow sinks, restrictive admission limits, and failures. Diagnose per-partition source positions, completed Spark progress, batch phases, and executor/state/sink metrics. Backpressure protects the application, but sustained lag requires fixing the actual bottleneck or increasing effective capacity while keeping source data available.
