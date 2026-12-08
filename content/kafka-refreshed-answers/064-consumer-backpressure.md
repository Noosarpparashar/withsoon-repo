# How do you handle backpressure in Kafka consumers?

**Control admission, keep processing queues bounded, and fix the end-to-end throughput bottleneck.** Kafka consumers pull data. When production exceeds durable processing capacity, unread work accumulates in Kafka; fetching faster than workers can finish can also fill application queues and exhaust memory.

Backpressure is the response to overload, rather than simply another name for consumer lag. Kafka's retained log provides a buffer, subject to storage, retention, and cleanup policies.

## 1. Understand the throughput gap

Suppose producers publish 100,000 messages per second while consumers durably process 60,000 per second.

[kafka-reference:backpressure-throughput-gap]

Under these constant rates, backlog grows by 40,000 messages per second, or 144 million per hour. Consumers can catch up only if processing eventually exceeds incoming throughput and the required records remain available.

## 2. Control polling and fetching

| Configuration | Purpose |
| - | - |
| max.poll.records | Maximum records returned by one poll; not the broker fetch size |
| fetch.max.bytes | Fetch-response size target, subject to oversized-first-batch exceptions |
| max.partition.fetch.bytes | Per-partition fetch limit, also subject to progress exceptions |
| max.poll.interval.ms | Poll progress timeout for group-managed consumers |
| fetch.min.bytes | Minimum fetch response data the broker normally waits for |
| fetch.max.wait.ms | Bounds the broker's wait to accumulate the minimum fetch size |

Example settings for a custom Java consumer:

```properties
max.poll.records=500
fetch.max.bytes=5242880
max.partition.fetch.bytes=1048576
max.poll.interval.ms=300000
enable.auto.commit=false
```

These are tuning examples, not a complete client configuration. Kafka caches fetched records, and fetches can run in parallel. Fetch limits are not strict total consumer-memory bounds: account for compressed batches, decoded objects, cached records, queued work, and in-flight processing.

Reducing max.poll.records can shorten application batches without setting a records-per-second rate. fetch.min.bytes and fetch.max.wait.ms primarily trade latency against fetch efficiency. max.poll.interval.ms is a liveness safeguard, not an ingestion throttle.

## 3. Pause overloaded partitions and resume after recovery

Use pause() and resume() on assigned partitions when workers or the destination cannot keep up. A high and low threshold avoids repeatedly toggling at a single boundary.

[kafka-reference:backpressure-pause-resume]

The following is a control fragment for the dedicated consumer thread, with an initialized consumer and bounded queue:

```java
if (queue.size() >= HIGH_WATERMARK) {
    consumer.pause(consumer.assignment());
} else if (queue.size() <= LOW_WATERMARK) {
    consumer.resume(consumer.paused());
}

ConsumerRecords<String, String> records =
    consumer.poll(Duration.ofMillis(100));

// Route every returned record using reserved queue capacity.
// Track durable completion separately before committing.
```

Continue polling while paused. Pausing does not itself leave the group or trigger a rebalance; it does not remove already returned work. A rebalance can change assignment and does not preserve pause state, so reevaluate flow control for the new assignment.

The 80% pause and 30% resume thresholds are illustrative. Reserve capacity for a full permitted poll and any application handoff buffer, or pause earlier. Do not discard a failed enqueue, block the polling thread indefinitely, or use an unbounded queue. This fragment omits enqueueing, completion tracking, rebalance handling, and shutdown; it is not a complete processing loop.

Prefer per-partition flow control when one slow partition should not stall healthy ones. Avoid resuming a partition that another application control has intentionally paused.

## 4. Scale and optimize the actual bottleneck

For one topic with six partitions in a settled standard consumer group:

- Two consumers can each handle about three partitions.
- Six consumers can each handle one partition.
- Eight consumers leave at least two without an assignment for that topic.

The exact assignment depends on the assignor. More consumers help only when there is unused partition parallelism and processing or sink capacity. Increasing partitions can change key routing, so plan for ordering requirements and skew.

KEDA can scale Kubernetes consumers from Kafka lag, subject to configured scaling and partition constraints. Lag alone does not identify the bottleneck: adding workers to an already saturated database can increase contention.

| Bottleneck | Possible improvement |
| - | - |
| Slow database inserts | Batch or bulk writes with safe retry semantics |
| Slow REST APIs | Connection reuse, bounded concurrency, and idempotency keys |
| CPU-intensive transformations | Efficient algorithms and controlled parallel processing |
| Slow disk operations | Buffered or batched durable writes |
| Database connection exhaustion | Coordinate worker concurrency and connection-pool capacity |
| Partition skew | Revisit key distribution while preserving required ordering |
| Temporary downstream failure | Bounded retries, backoff with jitter, and circuit breaking |
| Permanently invalid records | Durable quarantine or DLQ with an explicit recovery policy |

For example, a supported bulk insert can avoid the overhead of 1,000 separate database calls. Do not acknowledge work merely because it was placed in a memory buffer; wait for the required durable effect. Quarantine must also succeed durably before its input can be treated as handled.

## 5. Separate polling from processing safely

A dedicated polling thread can hand work to bounded worker queues. Keep ordinary KafkaConsumer operations, including pause/resume and commits, on its owner thread; workers report completion back to it.

[kafka-reference:backpressure-worker-progress]

Disable auto commit and advance each partition's saved next position only through safely completed work. In the dense example, offset 101 is unfinished even though 102 has completed, so committing 103 would skip unfinished work after failure. Commit 101 instead; it is the next position needing processing.

Offsets can have gaps. Track the ordered records and next positions actually delivered for each partition, rather than waiting for nonexistent numeric offsets or committing the highest completion seen anywhere.

- Use partition-specific sequential processing when partition order must be preserved.
- Bound queued bytes and in-flight work as well as record count.
- On revocation, stop dispatching affected partitions and coordinate in-flight work within the allowed callback time.
- Do not commit revoked or lost ownership as though it were current. Fence stale completions and protect destination writes against concurrent old/new owners.
- Commit only durable successes; retries after a write-before-commit failure still require replay-safe output.

Moving work to threads does not automatically make processing ordered or exactly-once. Consumer liveness and worker progress both need monitoring.

### Keep within the poll budget

For sequential processing with max.poll.records=500, one second per record, and max.poll.interval.ms=300000:

```text
Processing time = 500 × 1 second = 500 seconds
Poll interval budget = 300 seconds
500 seconds > 300 seconds
```

This exceeds the poll budget before considering other overhead. Group membership can be lost; timing of reassignment also depends on membership and session settings. Reduce batch size, optimize processing, or separate polling from bounded workers. Increasing the interval may accommodate legitimate work but does not improve throughput or detect stalled workers sooner.

## 6. Spark Structured Streaming admission control

For Spark, use Kafka source options rather than treating a custom Java polling loop as Spark's recovery model. The following assumes Spark and the compatible Kafka connector are available:

```python
df = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", "broker:9092")
    .option("subscribe", "transactions")
    .option("maxOffsetsPerTrigger", 100000)
    .load()
)
```

```python
query = (
    df.writeStream
    .format("parquet")
    .outputMode("append")
    .option("path", "s3://bucket/transactions/")
    .option(
        "checkpointLocation",
        "s3://bucket/checkpoints/transactions/"
    )
    .trigger(processingTime="10 seconds")
    .start()
)

query.awaitTermination()
```

This writes the raw Kafka envelope, including binary key/value columns. Decode and validate the payload if a business schema is required. Use durable storage and a checkpoint dedicated to this query; recover the same query from its checkpoint.

maxOffsetsPerTrigger apportions an approximate total offset budget across subscribed partitions. It is not a byte limit or an automatically adaptive controller. With full 100,000-offset batches starting every ten seconds, the nominal admitted rate is about 10,000 offsets per second. That is not necessarily 10,000 business records: offsets can have gaps, and records vary in size.

If batches take longer, the next starts after the current batch finishes, reducing effective throughput. Optimize transformations, shuffle, state, skew, available task capacity, and sink writes. Monitor inputRowsPerSecond, processedRowsPerSecond, and batch duration. Spark recovery uses checkpoint progress rather than Kafka group commits.

## 7. Calculate backlog recovery

[kafka-reference:backpressure-backlog-calculator]

Use the same unit for both rates and the backlog:

- Net backlog change per second = production rate − durable processing rate.
- Recovery time = existing backlog / (processing rate − production rate), when processing exceeds production.
- Equal positive rates stop backlog growth but do not clear existing backlog.

For 10 million pending records, production at 100,000 per second, and processing at 150,000 per second, recovery takes about 200 seconds. The calculator assumes constant rates, sufficient retained input, and a comparable logical record count; it is not a prediction from Kafka offset distance.

## 8. Monitor source, queue, workers, and sink

| Metric | Purpose |
| - | - |
| records-lag-max | Maximum partition lag based on client position, not committed progress |
| Consumer group committed-offset lag | Backlog relative to saved next positions; includes work not yet committed |
| records-consumed-rate | Client consumption rate, not proof of durable sink completion |
| bytes-consumed-rate | Fetch-side data throughput |
| time-between-poll-max | Detect long gaps between poll calls |
| rebalance-rate-per-hour | Identify frequent group rebalances where this metric is exposed |
| Processing queue utilization | Detect local admission pressure and memory risk |
| Downstream latency and errors | Identify destination bottlenecks or retry storms |
| Oldest unprocessed message age | Check SLA and retention headroom |
| CPU and memory utilization | Identify compute, allocation, or resource pressure |

Metric availability varies with client version and group protocol. Combine client metrics with application completion and destination measurements. In asynchronous processing, low fetch lag can coexist with a full queue and substantial unfinished work. Offset differences are not always exact record counts.

## 9. Production strategy

1. Detect rising backlog, delayed completion, or queue pressure.
2. Locate the bottleneck across polling, workers, partitions, and destination.
3. Bound admission and pause overloaded partitions while maintaining polling.
4. Optimize processing and durable downstream writes.
5. Scale only where additional capacity can be used safely.
6. Drain the backlog, reconcile output, and verify recovery against the SLA.

Ensure retention and storage cover the outage plus catch-up period. Pausing consumers does not pause producer writes or stop Kafka retention from expiring unprocessed data.

## 10. Interview-ready answer

I handle consumer backpressure with controlled poll batches, bounded queues, pause/resume, and downstream optimization. I scale standard group consumers within useful partition parallelism and monitor both lag and durable completion.

For asynchronous workers, I preserve required ordering, handle rebalances, and commit only safe per-partition progress. In Spark, I use maxOffsetsPerTrigger and monitor micro-batch performance. Rate limits protect the application; clearing sustained lag requires processing throughput above the incoming rate, with sufficient retention and replay-safe writes.
