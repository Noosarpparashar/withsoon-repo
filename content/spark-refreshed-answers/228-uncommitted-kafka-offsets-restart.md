# What happens to uncommitted Kafka offsets after restart?

In Structured Streaming, **input belonging to an incomplete micro-batch is eligible for replay when the same compatible query restarts from its durable checkpoint**. Here, “uncommitted” means Spark has not recorded successful batch completion; it does not mean an outstanding Kafka consumer-group offset commit.

Spark's Kafka source does not commit consumer-group offsets. It manages recovery through its own checkpointed offset and completion logs.

## 1. What happens during restart?

For ordinary synchronous micro-batch execution:

1. Spark reads the existing checkpoint and recovers query progress.
2. It compares planned input positions in the offset log with successful batches in the commit log.
3. If a planned batch has no corresponding successful completion, Spark recovers its input range using the preceding end positions and its planned end positions.
4. It restores applicable managed state and handles the incomplete batch again, reading required records from Kafka as needed.
5. After successful processing and sink execution under the sink's protocol, Spark records completion before advancing to later work.

The offset log records **what Spark planned to process**, not proof that all output was committed. A checkpoint can therefore contain a batch's planned end offsets without a matching completion record.

## 2. Single-partition example

| Micro-batch | Kafka range: start inclusive, end exclusive | Status before restart |
| --- | --- | --- |
| Batch 1 | `[0, 1000)` | Completion recorded |
| Batch 2 | `[1000, 2000)` | Completion recorded |
| Batch 3 | `[2000, 3000)` | Planned but incomplete |
| Batch 4 | `[3000, 4000)` | Illustrative next range; not processed |

After restart, **the incomplete third batch's logical range starts at offset 2000**. Spark does not treat offset 2500 as a recovery cursor merely because a task reached it before failure.

[spark-reference:mid-batch-full-range-replay]

Batch labels are illustrative and one-based. Batch 4's eventual range depends on available input and query options; it is not necessarily already logged. Offset spans are not guaranteed record counts.

Replaying the logical range does not mean every physical step must rerun. Intermediate results may be reusable, and a sink may recognize an already committed batch and suppress repeated writes. Earlier completed batches are not normally replayed as new output.

## 3. Important considerations

- **Retained input:** Required records must still exist in Kafka. A checkpoint stores positions and query state, not a backup of Kafka payloads. Retention, compaction, or topic deletion can break recovery.
- **Possible data loss:** `failOnDataLoss=true` is the default and can fail the query when missing data is detected. Disabling it does not recover missing records or preserve a no-loss guarantee.
- **Possible duplicates:** Some sink writes may already be visible before Spark recorded completion. Use idempotency, atomic deduplication, or a supported replay-aware commit protocol; an ordinary transaction alone is insufficient.
- **Existing checkpoint:** A new `startingOffsets` value does not override an existing query's checkpointed recovery position.
- **Deleted checkpoint:** A new query uses its configured initial-position policy, but previous state and progress are lost. Existing sink data and commit metadata still need reconciliation; deletion is not a normal resume mechanism.
- **Multiple partitions:** Recovery tracks positions for each topic-partition. Offset 2000 in this example is not a global Kafka cursor.

## Interview-ready answer

Structured Streaming tracks Kafka progress in its own checkpoint rather than Kafka consumer-group commits. On restart with the same compatible query and checkpoint, Spark identifies an incomplete micro-batch and recovers its original logical input range. Some records or sink effects may be repeated, so reliable recovery also requires retained Kafka data, compatible state, and a replay-safe sink. Checkpointing alone does not guarantee duplicate-free output or restore expired records.
