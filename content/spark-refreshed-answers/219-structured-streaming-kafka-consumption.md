# How does Spark Structured Streaming consume data from Kafka?

Spark Structured Streaming uses the **Spark SQL Kafka connector** to expose Kafka records as a streaming DataFrame through a pull-based mechanism. In the default micro-batch model, the driver plans Kafka offset ranges, executor tasks fetch records directly from brokers, and Spark tracks progress in its checkpoint.

The connector must be available with dependencies compatible with the application's Spark release and Scala binary version. The explanation below describes the normal micro-batch path; other execution modes and progress-tracking options have their own constraints.

## 1. Kafka-to-Spark architecture

[spark-reference:kafka-structured-microbatch-path]

The driver coordinates metadata, offsets, and task scheduling. It does not relay Kafka payloads to executors during source ingestion. Executors fetch the planned ranges from brokers and execute transformations, stateful operators, and sink writes as required by the query.

Later operations such as collecting results or console output can still bring data to the driver; that is separate from Kafka source ingestion.

## 2. Read a Kafka stream

Assume a configured SparkSession named spark, reachable brokers, and the required connector:

```python
kafka_df = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", "broker1:9092,broker2:9092")
    .option("subscribe", "transactions")
    .option("startingOffsets", "earliest")
    .option("maxOffsetsPerTrigger", 100000)
    .option("failOnDataLoss", "true")
    .option("includeHeaders", "true")
    .load()
)
```

| Configuration | Purpose |
| --- | --- |
| kafka.bootstrap.servers | Bootstrap broker addresses used to discover the cluster |
| subscribe | Comma-separated topic names |
| subscribePattern | Topic subscription by regular expression |
| assign | Explicit topic/partition assignment |
| startingOffsets | Starting position for a new query; an existing checkpoint governs a resumed query |
| maxOffsetsPerTrigger | Approximate total offset budget per micro-batch, distributed across topic partitions |
| failOnDataLoss | Fail when possible source-data loss is detected; default true |
| minPartitions | Hint to split large offset ranges into more Spark input partitions |
| includeHeaders | Include headers in source rows; default false |

Specify exactly one of subscribe, subscribePattern, or assign. The example chooses subscribe. Do not use Kafka auto.offset.reset to control this source's progress; use Spark's supported starting-offset options.

## 3. Source rows and business deserialization

The Kafka source does not automatically interpret JSON, Avro, or Protobuf business fields:

| Source column | Data type | Meaning |
| --- | --- | --- |
| key | BINARY | Kafka message key |
| value | BINARY | Kafka message payload |
| topic | STRING | Topic name |
| partition | INT | Kafka topic-partition number |
| offset | LONG | Record position within that topic partition |
| timestamp | TIMESTAMP | Kafka message timestamp, not necessarily the business event time |
| timestampType | INT | Type of Kafka message timestamp |
| headers | ARRAY of STRUCT(key STRING, value BINARY) | Included when includeHeaders is true |

For UTF-8 JSON payloads, parse with an explicit schema while retaining raw content and Kafka identity:

```python
from pyspark.sql import functions as F

schema = """
    transaction_id STRING,
    customer_id STRING,
    amount DOUBLE,
    event_time TIMESTAMP,
    _corrupt_record STRING
"""

decoded = (
    kafka_df
    .withColumn("raw_value", F.col("value").cast("string"))
    .withColumn(
        "data",
        F.from_json(
            F.col("raw_value"),
            schema,
            {"mode": "PERMISSIVE",
             "columnNameOfCorruptRecord": "_corrupt_record"},
        ),
    )
)

parsed_df = decoded.select(
    "topic", "partition", "offset", "key", "headers",
    F.col("timestamp").alias("kafka_timestamp"),
    "timestampType", "value", "raw_value", "data.*",
)
```

Keep parse failures, null payloads/tombstones, required-field checks, and business validation visible in the pipeline's acceptance/quarantine policy. A null parsed field is not by itself proof that the entire message was malformed. Retaining the binary value also preserves bytes that a text conversion might not faithfully represent.

Avro and Protobuf need compatible decoders, schemas, and any serializer-specific framing handling. Casting their binary bytes to text is not a substitute. The Kafka key and topic/partition/offset metadata can be useful for tracing and idempotent processing, though business-event identity may have a different contract.

## 4. What happens in each micro-batch?

| Step | Component | Responsibility in the ordinary synchronous micro-batch path |
| --- | --- | --- |
| 1 | Driver | Discover topic partitions for the subscription or assignment |
| 2 | Driver | Obtain available Kafka offset positions |
| 3 | Driver | Plan start/end ranges subject to available data and source limits |
| 4 | Driver | Record planned batch offsets in the checkpoint and schedule range-reading tasks |
| 5 | Executor tasks | Pull records directly from Kafka brokers |
| 6 | Executor tasks | Decode, validate, transform, shuffle, join, or aggregate as required |
| 7 | Tasks and sink integration | Write results and coordinate the sink's commit protocol |
| 8 | Driver | Record successful batch completion; checkpoint query state where applicable |

In the ordinary synchronous micro-batch path, planned offsets and successful completion are tracked separately. Merely planning an end offset is not proof that its output was successfully committed.

## 5. Offset ranges and recovery positions

Kafka end offsets are exclusive:

| Topic partition | Start, inclusive | End, exclusive | Offset span |
| --- | --- | --- | --- |
| transactions-0 | 1000 | 1500 | 500 |
| transactions-1 | 2000 | 2800 | 800 |
| transactions-2 | 3000 | 3700 | 700 |
| Total | — | — | 2000 |

[spark-reference:kafka-offset-range-resume]

These spans correspond to 2000 records only if each offset position represents a returned record. Compaction, gaps, control records, or transaction visibility can make offset differences differ from the actual returned-row count.

After this batch completes successfully, subsequent planned ranges can begin at 1500, 2800, and 3700. If completion is uncertain, Spark may replay the incomplete batch instead. **The Kafka source does not commit consumer offsets back to Kafka; Spark's checkpoint governs recovery.**

### Starting-offset choices for a new query

| startingOffsets choice | Behavior |
| --- | --- |
| earliest | Start from the earliest retained positions available in Kafka, not necessarily offset zero |
| latest | Start at the positions determined when the query initializes; consume subsequently available records |
| Explicit offsets | Start from specified per-topic/per-partition positions using the supported JSON configuration |

startingOffsets applies when creating a new query. For streaming reads its default is latest; this example explicitly selects earliest. Restarting a compatible query from an existing checkpoint resumes its recorded progress rather than honoring a new startingOffsets value. Newly discovered subscribed partitions start at earliest under the documented source behavior.

## 6. Kafka partitions and Spark parallelism

The default scan mapping is approximately one Spark input partition per Kafka topic partition with work:

| Kafka topic partitions | Available single-core task slots | Illustrative scan tasks | Concurrent scan tasks, up to |
| --- | --- | --- | --- |
| 10 | 20 | 10 | 10 |
| 20 | 20 | 20 | 20 |
| 100 | 20 | 100 | 20 |

These examples assume active partitions, sufficient data, and no split override or other resource constraints. Kafka partition count is not an absolute cap on Spark scan tasks:

```python
kafka_df = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", "broker1:9092,broker2:9092")
    .option("subscribe", "transactions")
    .option("minPartitions", 100)
    .load()
)
```

This is an independent reader example. minPartitions is a hint, not an exact task-count or performance guarantee; Spark can split large ranges, and rounding or empty partitions affect the result. Downstream shuffles independently change task counts. Processing records in parallel also does not establish a global event order across Kafka partitions.

## 7. Checkpointed output and failures

For the first example's parsed_df, this append-only query writes a decoded landing dataset with source and diagnostic columns:

```python
query = (
    parsed_df.writeStream
    .format("parquet")
    .outputMode("append")
    .option("path", "s3a://bucket/transactions_landing/")
    .option("checkpointLocation", "s3a://bucket/checkpoints/transactions_landing/")
    .trigger(processingTime="30 seconds")
    .start()
)
query.awaitTermination()
```

This is landing output, not a claim that every decoded row passed business validation. Apply acceptance/quarantine and completeness gates before curated publication. A 30-second trigger is a scheduling interval, not an end-to-end latency guarantee.

On restart, Spark uses the compatible query's durable checkpoint to recover progress and state, replay unfinished work when needed, and continue. Use a separate checkpoint per query. Starting with a different checkpoint is a new recovery identity and can lead to replay or different starting positions.

### Example: failure during the fourth batch

This separate example follows one Kafka topic partition across five illustrative batches. The first three completed, the fourth was interrupted, and the fifth has not run:

[spark-reference:kafka-incomplete-batch-recovery]

Restart can resume/retry the fourth batch's planned range [3000, 4000) before advancing. Its planned end offset may already exist in the offset log even though no successful completion was recorded. The sink may also have performed some work before the failure; its commit or idempotence protocol must make retry safe.

For stateful queries, compatible checkpointed state also participates in recovery. A checkpoint records progress and state, but cannot replace Kafka records already removed by retention.

End-to-end guarantees depend on the source, execution/progress mode, sink, and commit/retry design. The standard Spark file sink has checkpoint-aware commits; arbitrary external writes need their own idempotence/transaction design. Kafka output and foreachBatch writes are at least once by default, so duplicate effects remain possible without appropriate deduplication.

## 8. Rate limits, lag, and retention

maxOffsetsPerTrigger=100000 sets an approximate total source budget across subscribed topic partitions for a micro-batch—not 100000 per partition, a byte limit, or a RAM limit. It controls Spark's intake; it does not throttle Kafka producers or automatically solve persistent lag.

Compare Spark's query/source progress with Kafka's latest available positions rather than assuming normal consumer-group committed offsets describe Spark's progress. Tune processing parallelism, skew, expensive operators, and sink throughput alongside the batch budget.

If required records expire under Kafka retention, a checkpoint cannot reconstruct them. failOnDataLoss=true can surface detected loss; setting it false does not restore missing records or prove completeness.

## 9. Consumer-group configuration

Spark normally generates consumer-group identifiers, so applications usually do not need a manual kafka.group.id. Independent queries can read the same topic independently with separate checkpoints and normal generated identities.

A shared manually forced group ID can cause interference between queries or quick restarts. Configure a specific ID only when the deployment requires it and its implications are understood. Changing a group ID does not replace Spark checkpoint-based offset management.

## 10. Interview-ready answer

> Structured Streaming uses the Spark SQL Kafka connector to expose binary records and Kafka metadata as a streaming DataFrame. In the default micro-batch model, the driver plans offset ranges and executor tasks pull the records directly from brokers.
>
> I explicitly decode and validate payloads, retain source identity, and write through a sink with a durable query checkpoint. Spark tracks offsets and batch completion itself rather than committing consumer offsets to Kafka.
>
> I tune the total offset budget and scan parallelism, monitor lag against retention, and verify sink/retry semantics before claiming exactly-once external effects.

**Key takeaway:** Kafka stores and serves records; Spark plans incremental reads and checkpointed progress; the full pipeline determines correctness and delivery guarantees.
