# What is backpressure?

**Backpressure is flow control that slows input consumption when a streaming system cannot keep up with incoming work.** Feedback-based backpressure adjusts the admitted rate to processing performance. Configured input limits serve a related workload-control purpose, but are not necessarily adaptive feedback mechanisms.

The aim is to keep admitted work manageable rather than letting processing delays or resource pressure grow unchecked. It does not increase the system's processing capacity.

## 1. Kafka → Spark example

Suppose producers publish **100,000 records/second**, while the complete Spark pipeline can sustainably process and commit **60,000 records/second**.

[spark-reference:streaming-backpressure-capacity]

If those rates persist, the backlog grows by approximately **40,000 records/second**, or **2.4 million records/minute**. This assumes comparable source/processed record counts, steady rates, and no drops or replay.

Unconsumed records remain in Kafka while retention permits. Slowing Spark's consumption does not automatically slow Kafka producers, eliminate lag, or guarantee that records remain available indefinitely.

Without suitable workload control, large input batches can increase latency, memory pressure, and recovery cost. A smaller admitted batch may stabilize execution while leaving a larger source backlog.

## 2. How do Spark's streaming APIs handle it?

| Streaming framework | Mechanism |
| --- | --- |
| Legacy Spark Streaming / DStreams | `spark.streaming.backpressure.enabled=true` enables adaptive receiving-rate control using batch scheduling delays and processing times, for supported input paths; configured receiver/Kafka maximum rates can also bound ingestion |
| Structured Streaming micro-batches | Source-specific admission limits, such as Kafka's `maxOffsetsPerTrigger`, restrict planned input per micro-batch; this option is configured rather than automatically adapted to measured processing capacity |

The DStream setting does not enable an equivalent adaptive controller for Structured Streaming. Select controls supported by the actual API and source.

## 3. Structured Streaming Kafka example

```python
kafka_df = (
    spark.readStream
         .format("kafka")
         .option("kafka.bootstrap.servers", "localhost:9092")
         .option("subscribe", "transactions")
         .option("maxOffsetsPerTrigger", 100000)
         .load()
)
```

This defines the source. A compatible streaming sink must be started to run the query; use durable checkpointing for recovery.

`maxOffsetsPerTrigger=100000` sets an aggregate Kafka offset budget across the subscribed topic-partitions for a micro-batch. It is **not 100,000 records per second**, a per-partition limit, a byte limit, or a strict memory cap. Partition allocation and rounding can affect the actual planned offset count, and offset spans need not equal visible record counts.

For illustration, if a batch contains 100,000 visible records and processing sustains 60,000 records/second, processing alone takes about **1.67 seconds**, before other overhead. A one-second trigger does not force this work to finish in one second or make the same query run overlapping micro-batches.

## 4. Why is workload control useful?

- Reduces the risk from oversized batches and excessive temporary working data.
- Helps protect processing resources and downstream sinks from bursts.
- Makes micro-batch sizes and recovery workloads more manageable.
- Lets a durable source absorb temporary input/processing mismatches within its retention capacity.
- Improves stability while operators diagnose or scale bottlenecks.

It does not prevent every executor OOM. Skewed partitions, growing state, large individual records, joins, or a slow sink can still cause problems even with a small input budget.

## 5. What if lag keeps growing?

Compare source arrival rate with sustainable end-to-end throughput, including sink commits. Monitor Kafka lag, batch duration, processed rate, state size, spills, and sink latency. Tune the input budget together with trigger behavior and the acceptable recovery horizon.

For a temporary spike, retained Kafka data may provide enough buffering. For a sustained deficit, optimize processing, resolve partition or sink bottlenecks, scale effective capacity, or reduce admitted production through an explicit upstream policy. Once the spike ends, spare processing capacity is needed to drain the backlog.

## Interview-ready answer

Backpressure regulates consumption when incoming work exceeds processing capacity. Legacy DStreams support adaptive rate control, while Structured Streaming commonly uses source-specific controls such as Kafka's configured `maxOffsetsPerTrigger` budget per micro-batch. These controls help keep workload manageable, but do not increase throughput or eliminate lag. If production remains faster than processing, optimize or scale the full pipeline and ensure source retention covers the backlog.
