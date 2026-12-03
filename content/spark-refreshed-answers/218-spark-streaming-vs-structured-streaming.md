# What is the difference between Spark Streaming and Structured Streaming?

**Spark Streaming is the legacy RDD-based DStream API. Structured Streaming expresses an incremental query over an unbounded table using the Spark SQL engine.**

Upstream Spark recommends Structured Streaming for new applications. The main distinction is the programming and execution model, not a simple claim that one is micro-batch and the other is real-time.

## 1. Two programming models

[spark-reference:dstream-structured-models]

A DStream represents a sequence of RDDs, one for each batch interval. Developers apply RDD transformations and explicit streaming/state operations.

For an illustrative five-second batch interval, input arriving in [0, 5) seconds belongs to the first batch, [5, 10) to the next, and [10, 15) to the third. These intervals describe input grouping, not guaranteed task completion times.

Structured Streaming treats arriving rows as an unbounded input table. Developers define a supported DataFrame/Dataset or SQL query, and Spark maintains its results incrementally, including eligible stateful operations.

**The unbounded table is a logical abstraction, not the whole stream stored in RAM.** Spark processes input incrementally and retains the intermediate state needed by the query. That state can itself grow without a bound if the query keeps all keys, windows, or other history without a suitable retention policy.

PySpark uses DataFrames; the typed Dataset API is available in Scala/Java. Both approaches ultimately execute distributed Spark tasks, but Structured Streaming integrates relational optimization, event-time handling, state stores, and sink/output semantics.

## 2. Spark Streaming example: per-batch counts

Run these as separate demonstrations, with a text-producing socket service on localhost:9999.

```python
from pyspark import SparkContext
from pyspark.streaming import StreamingContext

sc = SparkContext("local[2]", "DStreamWordCount")
ssc = StreamingContext(sc, 5)

lines = ssc.socketTextStream("localhost", 9999)
words = lines.flatMap(lambda line: line.split())
word_counts = (
    words.map(lambda word: (word, 1))
    .reduceByKey(lambda left, right: left + right)
)

word_counts.pprint()
ssc.start()
ssc.awaitTermination()
```

The five-second interval defines input batches; it is not a guarantee that each finishes in five seconds. reduceByKey here computes counts within each batch RDD. Keeping totals across batches requires an appropriate stateful operation. pprint displays a sample of each batch's results.

## 3. Structured Streaming example: running counts

```python
from pyspark.sql import SparkSession
from pyspark.sql import functions as F

spark = (
    SparkSession.builder
    .master("local[2]")
    .appName("StructuredWordCount")
    .getOrCreate()
)

lines = (
    spark.readStream
    .format("socket")
    .option("host", "localhost")
    .option("port", 9999)
    .load()
)

words = (
    lines.select(
        F.explode(F.split(F.col("value"), r"\s+")).alias("word")
    )
    .filter(F.length(F.col("word")) > 0)
)
word_counts = words.groupBy("word").count()

query = (
    word_counts.writeStream
    .outputMode("complete")
    .format("console")
    .trigger(processingTime="5 seconds")
    .start()
)
query.awaitTermination()
```

This groupBy maintains running counts across processed input. Complete mode presents the current aggregate result table on each trigger, subject to console display limits. It does not reset the counts every five seconds.

[spark-reference:streaming-word-count-semantics]

**These examples illustrate different count semantics, not a like-for-like performance benchmark.** To reproduce per-batch behavior with Structured Streaming, use appropriate foreachBatch logic on incoming rows; to maintain DStream running totals, use its stateful APIs.

Socket sources and console output are demonstration tools, not a durable, replayable production pipeline. The running word-count example also has no event-time retention bound: its state can grow with distinct words. Production queries need suitable source/sink guarantees, durable checkpoints, and deliberate state/retention design.

## 4. Feature comparison

| Feature | Spark Streaming / DStreams | Structured Streaming |
| --- | --- | --- |
| Core abstraction | Sequence of batch RDDs | Unbounded input table and incrementally maintained query result |
| Main API | RDD transformations and DStream operations | DataFrame/Dataset and SQL expressions |
| Processing model | Fixed batch interval | Micro-batch by default; other modes depend on runtime and supported queries |
| Alternative execution modes | No native non-micro-batch DStream mode | Experimental Continuous Processing and separate Real-time Mode on supporting versions, with operation and deployment constraints |
| Execution stack | RDD-centric Spark execution | Spark SQL planning and operators on Spark's distributed execution infrastructure |
| Catalyst | Not applied to ordinary RDD transformations | Optimizes supported relational expressions |
| SQL binary/code-generation optimizations | Available only when invoking applicable SQL/DataFrame work inside batches | Available on eligible Spark SQL operators; not every operator is code-generated |
| Schema | RDD records do not inherently supply a relational schema | Structured schema is part of the query |
| Event-time processing | Application-managed semantics | Native event-time operations when explicitly expressed |
| Watermarks | No equivalent native declarative watermark model | Supported for eligible stateful operations when configured |
| Late/out-of-order data | Application policy and state logic | Watermark and operator-specific handling; not automatic acceptance of all late data |
| Windows | Batch/processing-time DStream windows | Event-time windows and other supported structured operations |
| State | APIs such as updateStateByKey; availability varies by language/API | Built-in stateful operators, state stores, and supported custom-state APIs |
| Stream-stream joins | DStream joins/window joins with explicit semantics | Stateful joins with type, output, watermark, and time-bound constraints |
| Output modes | Output operations; no common Append/Update/Complete model | Append, Update, Complete where the query and sink support them |
| Fault tolerance | RDD lineage, checkpointing, and source/output-specific recovery mechanisms | Checkpointed progress, offset/completion logs, and state recovery where required |
| Exactly-once behavior | Depends on source reliability, recovery, and output implementation | Depends on execution mode, replayable source, recovery, and sink commit/deduplication semantics |
| Batch and streaming APIs | Batch RDD work plus distinct DStream operations | Shared structured query model, with streaming-specific restrictions and write APIs |
| SQL | Can convert individual batch RDDs for SQL work | A native way to express supported streaming queries |
| Development | More application-managed streaming logic | Declarative APIs can simplify common relational/stateful workloads |
| Project direction | Legacy; no longer updated according to upstream documentation | Recommended for new Spark streaming pipelines |

Both APIs have operation restrictions. Structured Streaming is not an unrestricted batch DataFrame on an infinite dataset, and a watermark is not a universal cleanup switch for every query shape or output mode.

## 5. Micro-batch, triggers, and low-latency modes

**Both frameworks commonly use micro-batches.** Structured Streaming's default starts another micro-batch as soon as the preceding one completes and input/progress work is available.

| Structured Streaming trigger/mode | Behavior |
| --- | --- |
| Default micro-batch | Run successive small batches as soon as possible |
| Processing Time | Schedule micro-batches at an interval; overrunning batches delay later work |
| Available Now | Drain available input in one or more micro-batches and terminate, with source-support constraints |
| Continuous Processing | Experimental low-latency mode with narrow operation support and at-least-once guarantees |
| Real-time Mode on supporting versions | A separate execution mode for low-latency record flow; check supported operations, sources, sinks, and deployment requirements |

Current Spark documentation describes Real-time Mode as introduced in Spark 4.1.0, with additional stateful support in 4.3.0. It is distinct from the older experimental Continuous Processing mode. Do not assume either is available or suitable on an older or differently packaged runtime.

Trigger intervals are not end-to-end latency SLAs. State finalization, watermark progress, backlog, resources, and sink behavior also affect when a result becomes visible.

## 6. Fault tolerance and exactly-once qualifications

Structured Streaming can recover progress and state from durable checkpoints, but end-to-end effects depend on the whole source-to-sink path. Re-executed tasks or replayed batches must not create duplicate external effects.

For example, Spark's Kafka sink is at least once, and foreachBatch is at least once by default unless the sink logic deduplicates or commits idempotently. A checkpoint alone does not turn arbitrary external writes into exactly-once delivery. DStreams also require source/output-specific reliability design.

Use a unique checkpoint location per production query, retain required source history, and test supported restart behavior. Migrating DStreams requires reconsidering state, windows, offsets, checkpoints, and output semantics rather than mechanically translating transformations.

## 7. Why Structured Streaming is preferred

- **Relational optimization:** Catalyst can optimize supported built-in query expressions instead of treating the pipeline as arbitrary RDD logic.
- **Shared batch/streaming model:** DataFrames, schemas, and SQL provide familiar building blocks across both workloads, while streaming restrictions remain explicit.
- **Event-time policy:** Event-time windows and configured watermarks express late-data and state-retention choices where supported.
- **Managed state:** Stateful aggregations, joins, and deduplication reduce application-managed plumbing for supported query shapes.
- **Recovery and observability:** Query progress, state, and durable checkpoints provide integrated operational mechanisms; sink correctness still requires deliberate design.
- **Maintainability and project direction:** Declarative operations can simplify common pipelines, and upstream Spark recommends this API for new streaming work.

These advantages do not mean every query is faster, every late record is accepted, or every source/sink combination is exactly once.

## 8. Which should you use?

| Use case | Starting choice |
| --- | --- |
| New Kafka pipeline | Structured Streaming with supported connectors and recovery design |
| Fraud detection or alerting | Structured Streaming; validate latency, state, and mode constraints |
| CDC ingestion/application | Structured Streaming with explicit decoding, ordering, and sink update semantics |
| Running aggregations | Structured Streaming with the intended output and state policy |
| Event-time windows | Structured Streaming with deliberate watermark/late-data rules |
| Stream-stream joins | Structured Streaming with supported join and state-bounding conditions |
| Existing stable DStream application | Maintain as needed while evaluating a tested migration |

## 9. Interview-ready answer

> Spark Streaming is the legacy DStream API, representing a stream as a sequence of RDD batches. Structured Streaming represents an unbounded table and incrementally executes supported DataFrame/Dataset or SQL queries through the Spark SQL engine.
>
> Structured Streaming is recommended for new applications because it integrates relational optimization, event-time operations, watermarks, state stores, output modes, and checkpoint-based recovery.
>
> DStreams use micro-batches, and Structured Streaming defaults to micro-batches; its low-latency alternatives have version and operation constraints. Exactly-once external effects still depend on source, sink, recovery, and retry semantics.

**Key takeaway:** Choose Structured Streaming for modern Spark pipelines, and compare query semantics and delivery guarantees—not just API syntax or latency labels.
