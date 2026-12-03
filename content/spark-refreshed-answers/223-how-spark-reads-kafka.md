# How does Spark read from Kafka?

**Modern Spark Kafka sources use a pull-based, receiver-less read path.** Spark plans topic-partition offset ranges, and executor-side Kafka consumers fetch the records directly from brokers. Kafka does not push each message through the Spark driver.

The streaming explanation below describes Structured Streaming's normal micro-batch path. A bounded batch read can use the same Spark SQL Kafka connector, while historical DStream integrations have separate APIs and recovery choices.

## 1. Driver planning and executor reads

[spark-reference:kafka-structured-microbatch-path]

### Discover brokers and partitions

The connector uses bootstrap addresses to discover Kafka metadata and relevant brokers. Choose one of subscribe, subscribePattern, or assign for topic selection. Both driver and executors need the appropriate broker connectivity and access configuration.

### Select offset ranges

The driver combines query recovery/initialization positions, available Kafka positions, and source limits to plan the next micro-batch. Current Spark uses Kafka AdminClient for driver-side offset fetching by default; Spark 3.1 introduced this alternative to the older consumer-based mechanism.

### Schedule source work

Planned ranges become Spark input partitions and scan tasks. The default mapping is one topic-partition range per input partition; examples assume nonempty ranges. Supported splitting options can increase the number of source tasks, while available task slots determine concurrency.

### Fetch through executor consumers

Conceptually, the connector assigns a topic partition, seeks to the range start, polls for records, and emits records up to the exclusive end:

[spark-reference:kafka-executor-range-fetch]

A poll can return multiple records, and the Kafka client can buffer/prefetch data. There is not one network request per message, or necessarily one request per poll. Spark pools consumers on executors to reduce repeated initialization; eviction and task failures can cause replacement.

### Execute and record progress

The source exposes Kafka records and metadata as rows. User-defined query expressions decode business payloads, validate and transform data, and write through a configured sink. In standard synchronous micro-batching, planned offset logs and successful completion records have different roles in checkpoint recovery.

Subsequent work can advance from the completed batch's end positions. An incomplete batch may need replay instead. The built-in Structured Streaming Kafka source does not commit consumed offsets to Kafka as its recovery mechanism.

## 2. Offset-based read example

| Topic partition | Start, inclusive | End, exclusive | Offset span |
| --- | --- | --- | --- |
| transactions-0 | 1000 | 2000 | 1000 |
| transactions-1 | 2000 | 3500 | 1500 |
| transactions-2 | 3000 | 5000 | 2000 |
| Total | — | — | 4500 |

Without a source splitting override, these three active ranges produce three input tasks in this example. [1000, 2000) includes offset 1000 but excludes 2000.

The total corresponds to 4500 returned records only when every offset position represents a visible record. Compaction, gaps, control records, or transactional visibility can make offset distance differ from row count.

## 3. PySpark examples

Assume a configured SparkSession, a compatible Spark SQL Kafka connector and dependencies, and reachable brokers.

### Streaming input

```python
kafka_df = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", "broker1:9092")
    .option("subscribe", "transactions")
    .option("startingOffsets", "earliest")
    .option("maxOffsetsPerTrigger", 100000)
    .load()
)
```

This defines the streaming input. Attach a compatible writeStream sink and start the query to execute continuous ingestion; supply its durable, query-specific checkpointLocation on the streaming write.

startingOffsets=earliest means the earliest retained positions available for a new query. A compatible existing checkpoint governs a resumed query, so changing this option does not reposition existing progress.

### Inspect text payloads without losing source identity

The source key and value are binary. For payloads known to be UTF-8 text:

```python
text_df = kafka_df.selectExpr(
    "CAST(key AS STRING) AS key_text",
    "CAST(value AS STRING) AS value_text",
    "key", "value",
    "topic", "partition", "offset",
    "timestamp AS kafka_timestamp",
)
```

The retained binary columns preserve original bytes, and topic/partition/offset support traceability. Text conversion alone does not produce typed JSON fields; use an explicit schema and validation. Avro/Protobuf require compatible schema-aware decoders and any serializer-specific framing handling rather than a simple string cast.

### Bounded batch input

For the three partitions in the offset example, assign explicit ranges:

```python
bounded_df = (
    spark.read
    .format("kafka")
    .option("kafka.bootstrap.servers", "broker1:9092")
    .option("assign", '{"transactions":[0,1,2]}')
    .option("startingOffsets", '{"transactions":{"0":1000,"1":2000,"2":3000}}')
    .option("endingOffsets", '{"transactions":{"0":2000,"1":3500,"2":5000}}')
    .option("failOnDataLoss", "true")
    .load()
)
```

An action on this batch DataFrame reads the selected bounded ranges. This is a finite range selection, not a streaming subscription that keeps advancing. Reusing offset bounds does not preserve records Kafka later removes; retained source availability still matters.

## 4. Controls at different layers

| Configuration | Where it applies | Purpose |
| --- | --- | --- |
| startingOffsets | Spark Kafka reader | Initialize a new read/query at supported starting positions |
| maxOffsetsPerTrigger | Streaming Kafka reader | Approximate total offset budget across topic partitions per micro-batch |
| minPartitions | Kafka reader | Hint to split large source ranges into additional scan partitions |
| kafkaConsumer.pollTimeoutMs | Kafka reader / executor polling | Timeout for polling Kafka in executor-side reads; not the streaming trigger interval |
| kafka.fetch.max.bytes | Kafka consumer option passed through the reader | Fetch-response size control with Kafka's documented exceptions |
| failOnDataLoss | Kafka reader | Fail on detected potential source-data loss when enabled; does not recover deleted data |
| checkpointLocation | Streaming writer/query | Durable progress and applicable state for query recovery |

Kafka can return an oversized first record batch to allow progress despite fetch.max.bytes, and consumers can perform multiple fetches in parallel. This option is therefore not an absolute application-memory or micro-batch-byte limit.

Likewise, maxOffsetsPerTrigger is not bytes, not a per-partition allowance, and not a guarantee of a fixed number of returned rows. Rate budgets, network fetch sizes, task concurrency, and downstream memory needs are different controls.

## 5. Reading does not remove Kafka records

Consuming a record does not delete it from Kafka. Retention and compaction policies operate independently of whether Spark has read it. This permits independent applications and recovery attempts to read available data again.

Replay is limited by actual source availability. A Spark checkpoint tracks progress and state, not a backup of Kafka payload history; it cannot recreate records removed by retention or compaction.

## 6. Driver versus executor responsibilities

| Driver coordination | Executor-side query work |
| --- | --- |
| Discover topic/partition and broker metadata | Fetch assigned record ranges from brokers |
| Obtain available offset positions | Emit binary keys/values and source metadata |
| Plan batch ranges and schedule tasks | Run payload-decoding and transformation expressions |
| Coordinate query progress and checkpoint recovery | Perform distributed sink/output work as required |
| Track query execution and completion | Report task results/status and applicable state progress |

During normal source ingestion, payloads are not relayed through the driver. A later collect(), console sink, or another explicit driver-side result path can bring data there, so this is a source-architecture distinction rather than a universal prohibition.

## 7. Interview-ready answer

> Spark reads Kafka by pulling records from explicit topic-partition ranges. In Structured Streaming's default micro-batch model, the driver plans ranges and executor tasks use Kafka consumers to fetch records directly from brokers, with client pooling and batched fetches reducing overhead.
>
> The source returns binary payloads plus metadata, so I decode and validate them explicitly. A batch read selects bounded ranges; a streaming query repeatedly plans new ranges from initialization/recovery progress and available input.
>
> Structured Streaming tracks progress in its checkpoint rather than Kafka source consumer commits. I distinguish offset budgets, fetch sizes, and concurrency, and verify retention and sink retry semantics before claiming safe replay or exactly-once effects.

**Key takeaway:** The driver plans reads, executors pull and process records, and query/sink protocols determine durable progress and output correctness.
