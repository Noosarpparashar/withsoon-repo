# Where is backpressure supported in Spark Streaming and Structured Streaming?

**Legacy Spark Streaming / DStreams provide adaptive, feedback-based backpressure. Structured Streaming uses a different execution model and source-specific admission controls; fixed options such as Kafka's `maxOffsetsPerTrigger` are not the DStream adaptive controller.**

Distinguish a rate in records per second from an input budget per micro-batch. The supported controls also depend on the source, connector, Spark version, and execution mode.

## 1. Spark Streaming / DStreams

Enable the legacy controller before creating the streaming application context:

```ini
spark.streaming.backpressure.enabled=true
```

It uses batch processing times and scheduling delays to estimate a manageable receiving rate. The setting is disabled by default. Support includes receiver-based inputs that implement the mechanism and the direct Kafka DStream integration; direct Kafka does not need a receiver to use its rate estimator.

| Configuration | Purpose and scope |
| --- | --- |
| `spark.streaming.backpressure.enabled` | Enables adaptive DStream backpressure |
| `spark.streaming.backpressure.initialRate` | Initial receiving rate before useful feedback is available; documented per receiver and also used by the direct Kafka implementation as its initial estimate |
| `spark.streaming.receiver.maxRate` | Configured records-per-second ceiling per receiver |
| `spark.streaming.kafka.maxRatePerPartition` | Configured records-per-second ceiling per Kafka partition for the direct DStream approach |

The direct Kafka controller allocates its estimated rate across partitions and combines it with configured partition limits when planning batches. A configured maximum is a ceiling, not a promise of achievable throughput. Do not assume that every custom DStream input automatically implements adaptive control.

[spark-reference:dstream-vs-structured-admission]

## 2. Structured Streaming micro-batches

The DStream `spark.streaming.backpressure.*` settings do not activate the same controller for a Structured Streaming query. Common sources instead offer input admission budgets.

**Kafka example:**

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

This defines a source; start a compatible streaming sink to execute it and use durable checkpointing for recovery.

| Option | Source / availability | What it controls |
| --- | --- | --- |
| `maxOffsetsPerTrigger` | Kafka micro-batch source | Aggregate offset budget across topic-partitions per micro-batch; allocation and rounding can affect the actual planned count |
| `maxFilesPerTrigger` | Streaming file source | Number of new files admitted per micro-batch |
| `maxBytesPerTrigger` | File source in Spark versions that implement it, or other connectors only where documented | Source-specific byte admission budget; not a universal Spark setting or executor-memory limit |

Current Spark documentation lists `maxBytesPerTrigger` for the file source. In that implementation, choose either it or `maxFilesPerTrigger`, not both. At least one file is admitted to make progress, so an oversized file can exceed the byte budget. Check the deployed version and connector rather than assuming all releases share these rules.

For Kafka, `100000` means a configured offset budget per batch, **not 100,000 records per second or per Kafka partition**. Offset spans also need not equal visible record counts. A slower batch reduces effective consumption rate without automatically changing this configured budget.

## 3. Key differences

| Feature | Spark Streaming / DStreams | Structured Streaming micro-batches |
| --- | --- | --- |
| Adaptive backpressure controller | Built in for supported input paths | Does not use the DStream controller |
| Rate adjustment | Feedback adjusts estimated receiving rate, subject to limits | Listed admission budgets are explicitly configured |
| Typical control unit | Records/second per receiver or allocated Kafka-partition rate | Offsets, files, or source-defined bytes per batch |
| Additional adaptive behavior | Processing/scheduling feedback is built in | Depends on a separate controller or source-specific facility; fixed admission caps alone do not provide it |

These examples concern micro-batch admission. Do not assume their settings apply unchanged to every Structured Streaming execution mode. Trigger timing, batch budgets, task parallelism, and downstream sink limits are separate controls.

Neither mechanism raises physical processing capacity or guarantees a memory bound. If input production remains faster than sustainable processing, source backlog continues growing and retention must cover it.

## Interview-ready answer

Traditional DStreams support adaptive backpressure for supported receiver-based inputs and direct Kafka streams, enabled with `spark.streaming.backpressure.enabled`. Structured Streaming does not use that controller; it commonly limits micro-batch admission using source-specific options such as Kafka's `maxOffsetsPerTrigger` or a file source's file/byte budgets where supported. Those fixed limits control work per batch rather than automatically adapting a records-per-second rate to processing feedback.
