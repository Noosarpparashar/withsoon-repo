# How does Structured Streaming throttle Kafka or file ingestion?

Structured Streaming micro-batches use **source-specific admission controls to limit planned input**, combined with trigger settings that determine when processing is attempted. An input budget and a trigger interval are different controls; neither guarantees a fixed processing rate or memory footprint.

## 1. Kafka: limit offsets admitted per batch

```python
kafka_df = (
    spark.readStream
         .format("kafka")
         .option("kafka.bootstrap.servers", "localhost:9092")
         .option("subscribe", "events")
         .option("maxOffsetsPerTrigger", 100000)
         .load()
)
```

| Kafka option | Purpose |
| --- | --- |
| `maxOffsetsPerTrigger` | Aggregate offset budget per micro-batch across subscribed topic-partitions, allocated proportionally to available offset backlogs |
| `minOffsetsPerTrigger` | Can postpone input processing while fewer than the configured minimum offsets are available; it is not an unconditional minimum batch size |
| `maxTriggerDelay` | Limits source waiting for the minimum-offset condition when some data is available; applies only when `minOffsetsPerTrigger` is configured |

If one million offsets are available, a budget of 100,000 admits roughly that many offsets per batch instead of the entire backlog. Partition allocation and rounding can affect the planned count.

This is **not 100,000 records per second, per partition, or a fixed byte volume**. Offset spans need not equal visible record counts, and records differ in size and processing cost.

With minimum-offset waiting enabled, reaching `maxTriggerDelay` permits processing available data below the minimum. The source must have data to make progress; this is not a guarantee that an empty batch runs at that deadline. It is also not a maximum processing-duration or end-to-end latency setting.

## 2. Files: limit newly admitted files or supported byte volume

Assume the Parquet input has this example schema:

```python
file_schema = "event_time TIMESTAMP, event_type STRING"

files_df = (
    spark.readStream
         .format("parquet")
         .schema(file_schema)
         .option("maxFilesPerTrigger", 100)
         .load("s3://bucket/events/")
)
```

| File-source option | Purpose and limits |
| --- | --- |
| `maxFilesPerTrigger` | Admits up to the configured number of eligible new files per micro-batch; file count does not cap their total bytes |
| `maxBytesPerTrigger` | Where implemented by the deployed Spark version/source, uses a file-byte admission budget; it does not cap decoded memory or bytes read by every task |

With 1,000 eligible unprocessed files and a file limit of 100, the source admits up to 100 per batch. They remain separate physical files; this option does not compact them or set the number of Spark tasks.

Current Spark documentation supports a byte limit for the file source, but availability is version/connector dependent. In that implementation, choose either `maxFilesPerTrigger` or `maxBytesPerTrigger`, not both. At least one file is admitted to make progress, so a single oversized file can exceed the byte budget.

[spark-reference:kafka-file-admission-budgets]

## 3. Control trigger frequency separately

This example starts the Kafka source above as a raw Parquet landing query:

```python
query = (
    kafka_df.writeStream
            .format("parquet")
            .outputMode("append")
            .option(
                "checkpointLocation",
                "s3://bucket/checkpoints/kafka-events/"
            )
            .trigger(processingTime="10 seconds")
            .start("s3://bucket/landing/kafka-events/")
)
```

Kafka key/value columns remain binary in this landing example. The file-source definition is a separate example and needs its own sink/query to execute. Storage access and the relevant connectors must be configured for the deployment.

The trigger attempts processing on a ten-second interval. If a batch finishes early, Spark waits for the next scheduled interval. If it overruns, the next batch can start as soon as the current batch finishes; the same query does not run overlapping micro-batches.

Kafka's minimum-offset waiting rules can defer input admission as well. A ten-second trigger therefore does not guarantee new output every ten seconds. Stateful queries may also need no-data batches for state/watermark progress.

## 4. Operational limits

- Admission budgets control **input per micro-batch**, not a strict per-second rate, executor-memory limit, or sink-request rate.
- Required unprocessed records/files must remain available for later processing and recovery. Kafka retention and source lifecycle policies still apply.
- The listed limits are configured caps, not automatic processing-feedback controllers. Slower batches can change effective throughput without changing those caps.
- Ingestion throttling does not create additional capacity. Persistent arrival rates above end-to-end throughput still increase lag.
- Tune budgets with trigger duration, record/file sizes, task skew, state size, and sink capacity. Monitor both batch performance and source lag.

## Interview-ready answer

Structured Streaming throttles micro-batch input through source admission controls: Kafka uses an aggregate `maxOffsetsPerTrigger` budget, and files use `maxFilesPerTrigger` or a supported byte budget. Optional Kafka minimum-offset settings can delay small batches. Trigger intervals control scheduling separately. These settings make workload manageable but do not guarantee a records-per-second rate, fixed memory use, or increased processing capacity.
