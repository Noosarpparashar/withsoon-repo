# Where are Kafka offsets stored in Spark Streaming?

**The storage location depends on the Kafka integration and recovery strategy.** Historical receiver consumers used ZooKeeper, modern Kafka group commits use Kafka's internal `__consumer_offsets` topic, and Structured Streaming uses its own query checkpoint for recovery progress.

Here, offset storage means saved consumption/recovery positions. Kafka's records themselves remain in its topic-partition logs. Reading a record, planning a batch, and durably completing its output are different events.

## 1. Offset storage across APIs

| Approach | Where recovery/consumer positions are maintained |
| --- | --- |
| Historical receiver-based Kafka 0.8 DStreams | High-level consumer commits in ZooKeeper, alongside Spark's separate received-block/processing recovery metadata |
| Historical direct Kafka 0.8 DStreams | Spark checkpoints or an application-managed external offset strategy |
| Direct Kafka 0.10 DStreams | Configured choice of Spark checkpoint, explicit Kafka commits, or external storage |
| Structured Streaming built-in Kafka source | Spark query checkpoint; it does not commit consumed offsets back to Kafka |
| Traditional modern Kafka consumer using group commits | Kafka's broker-managed `__consumer_offsets` topic |

These are integration-specific mechanisms, not interchangeable settings. Kafka consumer-group identifiers can still exist for a Structured Streaming source without group commits being its recovery authority.

## 2. Historical receiver-based approach

The old Kafka high-level consumer stored its consumption position in ZooKeeper. Spark separately tracked received blocks and processing progress, creating a possible gap between receiving and completing work.

For example, suppose the saved next-consumption position is 5000 but successful processing has only reached next position 4000. The range [4000, 5000) may have been received without its processing completing.

After failure, recovery depends on retained received blocks, reliable receiver storage/WAL, and the associated progress metadata. If those accepted copies are lost and consumer progress has advanced, unprocessed input can be lost. A payload WAL preserves received records; it is not the same thing as a consumer offset commit or a completed sink transaction.

This ZooKeeper behavior belongs to the historical integration, not every modern Kafka consumer or Spark source.

## 3. Direct DStream offset choices

Direct DStreams explicitly select topic-partition ranges for each batch. Applications must configure a recovery strategy appropriate to their connector:

| Storage choice | Role |
| --- | --- |
| Spark checkpoint | Recover DStream progress and applicable state, subject to checkpoint compatibility |
| Kafka commits, with the Kafka 0.10 integration | Explicitly store progress in `__consumer_offsets` after successful output |
| External durable store | Store known recovery positions; a suitable database can coordinate results and offsets in one transaction |

The Kafka 0.10 DStream API provides commitAsync() for explicit commits after output. Kafka auto-commit can advance based on polling before Spark output completes, so it is not a substitute for deliberate processing-progress management.

Committing after output still leaves a failure window between the two operations. Use idempotent output or a supported transaction coordinating results and offsets when duplicate or lost effects must be prevented. Independently writing output and offsets to two systems does not make them atomic.

## 4. Structured Streaming checkpoint storage

The built-in Structured Streaming Kafka source records its progress through Spark checkpoints, **not Kafka consumer-group offset commits**.

Assume df is a streaming DataFrame with an Append-compatible query and suitable storage access:

```python
query = (
    df.writeStream
    .format("parquet")
    .outputMode("append")
    .option("path", "s3a://bucket/transactions/")
    .option("checkpointLocation", "s3a://bucket/checkpoints/transactions/")
    .start()
)
```

The query's checkpoint is more than an offset folder: it can contain query identity, source metadata, completion logs, and state-store data.

[spark-reference:structured-kafka-checkpoint-layout]

| Checkpoint entry | Purpose |
| --- | --- |
| offsets/ | Planned source end positions for micro-batches, with relevant batch metadata |
| commits/ | Successful batch-completion records |
| sources/ | Source-specific metadata; the Kafka source can persist its initial offsets here |
| state/ | State-store data/versions for stateful operations, when applicable |
| metadata | Persistent streaming query identity |

This is a schematic of the ordinary micro-batch layout, not a promise that every query creates every entry. Files, retained history, and details vary with Spark version, source, state provider, and progress-tracking mode. These internals are engine-managed implementation details, not a supported API for hand-editing offsets.

## 5. Planned offsets versus completed batches

Consider two topic partitions under standard synchronous micro-batch checkpointing:

| Batch ID | Partition 0 [start, end) | Partition 1 [start, end) | Status |
| --- | --- | --- | --- |
| 0 | [0, 1000) | [0, 500) | Completed |
| 1 | [1000, 2000) | [500, 1000) | Completed |
| 2 | [2000, 3000) | [1000, 1500) | Interrupted |

[spark-reference:checkpoint-offset-commit-recovery]

offsets/2 can already contain batch 2's planned end positions even though commits/2 is absent. The previous completed end positions and the planned batch-2 ends identify the range that may need recovery/replay.

Spark recovers the incomplete work as required, including compatible state, and reads needed Kafka records again if they remain available. Output might already have been partially or fully written before the failure; the sink's commit/idempotence protocol determines whether replay repeats external effects.

**An offset-log entry is evidence of a plan, not proof of completed output.** The illustrated one-to-one comparison of batch files describes synchronous micro-batching; asynchronous progress tracking and other modes require their own documented recovery model.

## 6. Kafka commits and monitoring

The Structured Streaming Kafka source does not commit offsets back to Kafka. Therefore, a traditional group-lag display based on Kafka committed offsets may not describe this query's progress accurately.

Use query/source progress and compare appropriate source positions with available Kafka ends. A driver-side progress snapshot can be inspected after updates exist:

```python
progress = query.lastProgress
if progress is not None:
    print("batch_id:", progress.get("batchId"))
    for source in progress.get("sources", []):
        print({
            "source": source.get("description"),
            "start": source.get("startOffset"),
            "end": source.get("endOffset"),
            "latest": source.get("latestOffset"),
        })
```

Available fields depend on source/runtime; a snapshot may be absent before the query reports progress. Such metrics are observations, not a replacement for durable recovery state. Also distinguish offset distance from actual unread-record count because Kafka offsets can have gaps.

## 7. What if the checkpoint is lost or deleted?

Losing the checkpoint removes the query's normal recovery progress and any checkpointed state. Initializing a new source/query then follows its configured starting-offset policy rather than restoring that lost state:

| New-query startingOffsets policy | Possible consequence |
| --- | --- |
| earliest | Read the earliest retained data; replay can duplicate previously published effects |
| latest | Start from the initialization-time end positions; earlier unprocessed data can be skipped |
| Explicit offsets | Read from chosen topic-partition positions; correctness requires a known recovery boundary |

Changing startingOffsets while resuming a compatible existing checkpoint does not reposition that query. Losing a stateful checkpoint also cannot be fixed merely by guessing the last offsets.

A new checkpoint is not automatically a safe reset of an existing sink. Existing file-sink metadata or transactional-table state must be accounted for in the recovery plan. Keep one durable, appropriately protected checkpoint per logical query and preserve compatible source/sink configuration.

Finally, a checkpoint cannot reconstruct records removed by Kafka retention or compaction. Check source availability as well as checkpoint and sink state when planning recovery.

## 8. Interview-ready answer

> Offset storage depends on the API. Historical receiver-based Kafka 0.8 streams used ZooKeeper consumer positions. Direct DStreams can use checkpoints, explicit Kafka commits where supported, or external stores with a deliberately designed output/recovery protocol.
>
> Structured Streaming's built-in Kafka source uses Spark checkpoints. Its offset log tracks planned micro-batch end positions, while its commit log tracks completed batches, with source metadata and state stored where required.
>
> The source does not commit consumed offsets to Kafka. I treat checkpoint progress as the recovery authority, keep sink retries safe, and remember that planned offsets do not prove successful output or preserve expired Kafka records.

**Key takeaway:** Identify both the offset store and what the recorded position means—received, planned, or successfully completed work.
