# How do you achieve end-to-end exactly-once processing with Kafka and Spark?

Combine **replayable input, durable Spark recovery, replay-safe computation, and a sink protocol that prevents repeated effects**. Exactly once describes the intended observable result: tasks and micro-batches may execute again after failure.

A transactional sink is not sufficient merely because each retry runs inside a transaction. It must recognize retries or coordinate output with authoritative progress so that repeating the same logical work does not repeat its effect.

## 1. Requirements at each boundary

| Component | Requirement |
| --- | --- |
| Source | Required Kafka records remain available and durable for processing/replay |
| Progress | A durable, query-specific checkpoint and compatible restart configuration |
| Computation | Stable identities, replay-safe transformations, and appropriate reference-data/version semantics |
| State | Recoverable state compatible with the query and checkpoint |
| Sink | Idempotent effects or a coordinated transaction/commit protocol that recognizes repeated work |
| Recovery | Incomplete batches can run again without losing or repeating their intended effects |

State the guarantee's boundary: a committed table, database effect, Kafka message log, and downstream business action are different destinations. Success at one does not automatically certify the others.

## 2. Standard synchronous micro-batch execution

1. The driver plans Kafka topic-partition ranges.
2. Spark records planned end offsets in the checkpoint offset log.
3. Executor tasks read the selected ranges.
4. The query computes results and updates applicable managed state.
5. The sink writes/commits using its own protocol.
6. Spark records successful batch completion in its checkpoint commit log.
7. Later batches advance from the completed positions.

If completion is uncertain, recovery can replay unfinished work. This section scopes ordinary synchronous micro-batching; other modes or progress-tracking options need their own documented guarantees.

## 3. Why checkpointing alone is insufficient

| Batch ID | Kafka range [start, end) | Output written? | Spark completion recorded? |
| --- | --- | --- | --- |
| 0 | [0, 1000) | Yes | Yes |
| 1 | [1000, 2000) | Yes | Yes |
| 2 | [2000, 3000) | Yes | No: failure occurred in the gap |

[spark-reference:exactly-once-replay-effects]

Spark can replay batch 2 because its completion is missing. A blind append may repeat output already accepted by the destination. A retry-aware sink suppresses the repeated effect or makes repeating it equivalent to the original successful write.

The 1000-versus-2000 illustration assumes two complete write attempts, 1000 visible input records, and one output row per record. Aggregations, joins, filtering, and partial writes can produce different counts.

## 4. Implement an appropriate output protocol

The writer snippets illustrate separate query setups. A chosen sink protocol can combine stable-key updates with batch deduplication.

### A. Durable checkpoints and supported native sinks

Assume df is an Append-compatible streaming DataFrame:

```python
query = (
    df.writeStream
    .format("parquet")
    .outputMode("append")
    .option("checkpointLocation", "s3a://bucket/checkpoints/transactions/")
    .start("s3a://bucket/transactions/")
)
```

Spark's standard streaming file sink coordinates committed files with query progress. Use its supported recovery behavior and metadata-aware readers. An arbitrary batch append to Parquet files does not inherit this protocol.

Keep the checkpoint, source configuration, and output identity compatible across normal restarts. Checkpoints preserve planned source positions, completed-batch records, query identity/metadata, and applicable streaming state. They do not preserve expired Kafka payloads. File/table commit guarantees also do not cover uncoordinated side effects made inside transformations.

### B. Replay-safe keyed updates

An upsert must use stable, non-null identity and deterministic source selection. For this illustrative SQL, assume the sink supports MERGE, the target key is unique, the source has one canonical row per transaction_id, and non-null event_version values define the intended order:

```sql
MERGE INTO transactions AS target
USING incoming_transactions AS source
ON target.transaction_id = source.transaction_id

WHEN MATCHED AND source.event_version > target.event_version THEN
    UPDATE SET
        amount = source.amount,
        event_version = source.event_version

WHEN NOT MATCHED THEN
    INSERT (transaction_id, amount, event_version)
    VALUES (source.transaction_id, source.amount, source.event_version);
```

Repeating the same version leaves the target unchanged, while the version guard prevents an older event from overwriting a newer one. Equal-version conflicts need a defined policy, and concurrent writes still require the destination's appropriate isolation, conflict handling, and uniqueness guarantees.

A generic MERGE is not automatically exactly once: duplicate source keys, increments such as amount = amount + delta, unstable values, or repeated external triggers can violate the contract.

### C. foreachBatch with atomic batch deduplication

foreachBatch is at least once by default. Its batch_id is useful for deduplication within the same query/checkpoint lineage; it is not globally unique and can restart from zero with a new checkpoint.

The following is an integration sketch. write_transactionally is a destination-specific helper that must be implemented; it is not a Spark API:

```python
PIPELINE_ID = "transactions"
CHECKPOINT_EPOCH = "lineage-v1"  # Stable across ordinary restarts

def process_batch(batch_df, batch_id):
    commit_key = (PIPELINE_ID, CHECKPOINT_EPOCH, int(batch_id))
    write_transactionally(batch_df, commit_key=commit_key)

query = (
    df.writeStream
    .foreachBatch(process_batch)
    .option("checkpointLocation", "s3a://bucket/checkpoints/transactions_custom/")
    .start()
)
```

[spark-reference:atomic-batch-marker-commit]

Conceptual transaction logic for the helper is:

```text
Complete required Spark batch evaluation.
Optionally stage the complete output with stable identities.

BEGIN DESTINATION TRANSACTION
    Guard/serialize the unique (pipeline_id, checkpoint_epoch, batch_id).

    If its completed marker already exists:
        Suppress repeated sink effects.
    Otherwise:
        Apply all intended visible output changes.
        Insert the completed marker for that same identity.

    COMMIT output changes and marker as one atomic unit.

On a pre-commit error: roll back and propagate failure.
On an ambiguous commit result: resolve/retry using the same identity.
```

This is protocol pseudocode, not portable database SQL. The destination implementation must provide the atomicity and concurrency controls it describes.

The helper's contract must include:

- A unique, concurrency-safe commit identity; a separate check-then-write without locking/constraints is insufficient.
- All intended visible output changes and the completed-batch marker in the same atomic commit, or an equivalent supported publication protocol.
- Safe handling of partial/ambiguous writes and empty batches; failed work must not be marked complete.
- Required full consumption of stateful batch DataFrames, even when an already-committed sink effect is suppressed. Skipping the whole callback can skip necessary state evaluation.

Distributed JDBC writes on separate connections are not automatically one database transaction. Large outputs may need retry-safe staging followed by sink-owned atomic publication. Multiple independent sinks/tables also need a coordinated design if the guarantee spans all of them.

| Pipeline | Checkpoint lineage | Batch ID | Sink ledger status |
| --- | --- | --- | --- |
| transactions | lineage-v1 | 0 | Committed |
| transactions | lineage-v1 | 1 | Committed |
| transactions | lineage-v1 | 2 | Committed |

Retrying lineage-v1 batch 2 can suppress its repeated sink effect. Creating a new checkpoint requires a deliberate new lineage identity and recovery plan; merely changing that identity does not remove business duplicates from replayed history. Retain deduplication evidence for the required replay horizon.

### D. Preserve source identity and business identity

Within a Kafka cluster/topic lifecycle, topic + partition + offset identifies a source record. Namespace it when combining clusters or recreating topics:

```python
from pyspark.sql import functions as F

identified_df = (
    df.withColumn("source_namespace", F.lit("prod-a-v1"))
    .withColumn(
        "record_id",
        F.concat_ws(
            ":",
            F.col("source_namespace"),
            F.col("topic"),
            F.col("partition").cast("string"),
            F.col("offset").cast("string"),
        ),
    )
)
```

| Topic | Partition | Offset | Namespaced record ID |
| --- | --- | --- | --- |
| transactions | 0 | 1000 | prod-a-v1:transactions:0:1000 |
| transactions | 0 | 1001 | prod-a-v1:transactions:0:1001 |
| transactions | 1 | 1000 | prod-a-v1:transactions:1:1000 |

These source coordinates must be retained and non-null; the namespace is stable for the source lifecycle, not regenerated per retry. A producer publishing the same business event at different offsets requires a stable business event ID to deduplicate that event.

If one input creates several legitimate outputs, include the output's own identity/discriminator rather than discarding all but one using the input record ID. Choose keys for the actual effect being protected.

## 5. Guarantees depend on the sink integration

| Destination/path | Guarantee and conditions |
| --- | --- |
| Spark streaming Parquet/file sink | Exactly-once committed-file output through its supported streaming commit protocol; requires a compatible Append query, checkpoint, and metadata-aware readers/recovery |
| Native Delta Lake streaming writer | Exactly-once table writes through the supported native transactional streaming integration and stable recovery identity; custom foreachBatch logic has its own obligations |
| Apache Iceberg streaming writer | Exactly-once effects with a validated native query/epoch commit-and-replay protocol; verify connector, mode, checkpoint identity, and required commit history |
| PostgreSQL/MySQL or another database | Stable keys plus enforced idempotence, or atomic output-and-deduplication commits |
| Spark's built-in Kafka sink | At-least-once output; duplicate messages are possible |
| Custom foreachBatch writer | At least once by default; implement and validate the sink protocol |
| REST or external action | Destination-supported idempotency keys/deduplication covering the retry horizon and the intended action |

Use the actual sink protocol, not its storage-format name, as the guarantee boundary. A native transactional writer does not make a separate database call, counter increment, or message publication part of the same transaction.

For example, Iceberg's Spark native streaming implementation records query and epoch identity in snapshot metadata and skips epochs already committed for that query. That concrete replay mechanism matters; an atomic snapshot alone does not identify a retried operation. Validate the supported implementation and retained recovery metadata for the deployed version.

## 6. Kafka's own exactly-once features are not automatic Spark coordination

[spark-reference:kafka-spark-kafka-effects]

Kafka idempotent producers suppress certain producer retry duplicates. Transactions and committed-transaction isolation provide additional Kafka guarantees, but do not automatically coordinate Spark's checkpoint with arbitrary Kafka output writes.

A replayed Spark batch can publish messages again even when producer idempotence is enabled. The built-in Spark Kafka sink remains at least once; stable output keys can support downstream deduplication but do not by themselves prevent duplicate entries in the Kafka log.

## 7. Delivery terms and assumptions

| Claimed guarantee | Intended effects can be lost? | The same logical effect can be repeated through retries? |
| --- | --- | --- |
| At most once | Yes | Not through an at-most-once delivery policy |
| At least once | No, under its durability/recovery assumptions | Yes |
| Exactly once | No, under its full stated assumptions | No, within the validated effect boundary |

These statements assume required retention, durable systems, eventual successful recovery, stable identities, and the corresponding protocol. They do not automatically remove duplicate business events already present as distinct input records or define a data-quality acceptance policy.

## 8. Validate the contract in production

- Start with the supported synchronous micro-batch patterns shown here; verify other execution/progress modes separately.
- Preserve Kafka history for the recovery horizon and keep checkpoints/state compatible and durable.
- Make generated identities, rule/reference versions, and transformations replay-safe; avoid uncoordinated external side effects inside retried transformations.
- Test partial sink failures, duplicate attempts, concurrent writers, and failure after sink commit but before Spark completion. Also test how checkpoint loss and unavailable source history are handled.
- Verify uniqueness and business totals, not just job success. Monitor source progress, lag, quarantine/late-data decisions, duplicate effects, and source-to-target reconciliation.
- Treat multi-sink publication, checkpoint resets, and deduplication-record expiration as explicit parts of the design.

## 9. Interview-ready answer

> End-to-end exactly once means retries do not repeat the intended destination effect. I combine replayable Kafka input, durable checkpoint/state recovery, replay-safe processing, and a sink protocol that recognizes repeated work.
>
> Spark can replay a batch whose sink write succeeded before Spark recorded completion. I therefore use a supported native streaming commit protocol, stable-key/version-aware updates, or atomic batch deduplication whose marker commits with all intended output.
>
> foreachBatch and Spark's built-in Kafka sink are at least once by default. I scope identities to the query/checkpoint lineage or business event, account for partial and multi-sink writes, and prove the boundary with failure/replay tests.

**Key takeaway:** Exactly once is a validated source-to-effect contract, not a promise that user code executes only once or that checkpoints make every sink transactional.
