# Why is backpressure needed?

Backpressure is needed to **keep admitted streaming work manageable when incoming demand exceeds processing capacity**. Otherwise, oversized batches or growing queues can increase resource pressure, processing delays, and failure risk.

Rate control helps protect the application during bursts or slowdowns. It does not remove the underlying throughput deficit or guarantee that every batch finishes within a fixed time.

## 1. Why is it important?

- **Reduce memory-exhaustion risk:** Admit less working data at once, reducing pressure from oversized batches. This is not a strict executor-memory cap.
- **Control batch workload:** Avoid allowing a large backlog to become an excessively large micro-batch in sources that support admission limits.
- **Improve stability:** Make traffic spikes and temporary processing slowdowns more manageable.
- **Protect downstream systems:** Reduce admitted work when database, API, or sink capacity is the bottleneck. Explicit sink concurrency and request-rate limits may still be necessary.
- **Manage batch latency:** Smaller batches can take less time to complete, though waiting time in Kafka may increase.
- **Use resources effectively:** Keep workload within practical capacity while avoiding an unnecessarily low input limit that leaves usable capacity idle.

## 2. Example: 100,000 in, 60,000 processed per second

Assume producers send **100,000 records/second**, while the complete Spark processing-and-sink path sustains **60,000 records/second**.

[spark-reference:streaming-backpressure-capacity]

| Without suitable input control | With suitable input control |
| --- | --- |
| Potentially oversized micro-batches | More manageable admitted batch sizes |
| Greater memory pressure from excess working data | Reduced pressure from oversized batches, subject to record and query characteristics |
| Higher risk of overload-related failures | Improved stability, without a guarantee against every failure |
| Workload may exceed practical processing or sink capacity | Admission can be tuned to the sustainable end-to-end capacity |

Under steady rates and comparable record counts, backlog grows by about **40,000 records/second**. Rate limiting keeps some of that work in Kafka rather than admitting it all into current Spark processing.

Kafka retains that backlog only within its storage and retention constraints. Slowing Spark consumption does not automatically slow producers or guarantee that unread records cannot expire.

## 3. What does this mean in Spark?

Legacy DStreams offer adaptive backpressure through `spark.streaming.backpressure.enabled`, using observed processing performance. Structured Streaming micro-batches commonly use source-specific admission controls such as Kafka's `maxOffsetsPerTrigger`.

That Kafka option is a configured aggregate **offset budget per micro-batch**, not an automatically adaptive records-per-second controller. Batch frequency, processing duration, partition allocation, and record cost determine the resulting throughput.

Input control also does not directly cap output request rate. Parallel tasks can still create a sink burst, and joins or other transformations can produce multiple outputs per input. Coordinate source admission with actual sink capacity and concurrency limits.

## 4. What backpressure cannot solve

Smaller batches do not necessarily solve skew, large individual records, unbounded state, slow external calls, or every executor OOM. Investigate the bottleneck rather than assuming rate control repairs it.

Distinguish **batch processing latency** from **end-to-end event latency**: a manageable batch can finish reliably while events wait longer in Kafka. If arrival remains above sustainable processing throughput, lag keeps growing.

For sustained overload, optimize the query or sink, resolve partition bottlenecks, scale effective capacity, or explicitly reduce upstream demand. To catch up after a temporary spike, processing must exceed the subsequent arrival rate for long enough to drain the backlog. Monitor lag, batch duration, resource pressure, and sink latency together.

## Interview-ready answer

Backpressure protects a streaming application by regulating admitted work when incoming demand exceeds processing capacity. It helps control batch sizes, resource pressure, and downstream load, improving stability during spikes. It does not increase throughput or eliminate Kafka lag. If the capacity deficit persists, optimize or scale the full pipeline, and ensure source retention covers the waiting data and recovery horizon.
