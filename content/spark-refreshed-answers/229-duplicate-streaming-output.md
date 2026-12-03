# Why can duplicate output still occur?

Duplicate output can occur because **an external sink commit and Spark's checkpoint completion record are not necessarily one atomic operation**. If the destination accepts output but Spark cannot confirm batch completion, recovery may replay the same logical work. An unprotected sink can apply its effects again.

This does not mean every sink duplicates output: supported native commit protocols can recognize replay. Custom `foreachBatch` writes are at-least-once by default unless their implementation adds replay protection.

## 1. The sink/checkpoint failure window

Consider an ordinary synchronous micro-batch reading one Kafka partition:

1. Spark plans offsets `[1000, 2000)` and records the planned end position.
2. It processes the input and writes output to a database.
3. The database commits the write.
4. The driver crashes before Spark records successful batch completion.
5. The same compatible query restarts from its checkpoint and recovers the incomplete range.
6. A blind append writes the same output again.

[spark-reference:streaming-duplicate-output-gap]

Assuming exactly 1,000 distinct visible inputs, one output row per input, an empty target, and two complete successful writes, blind append leaves **2,000 rows instead of 1,000 intended rows**. These are illustrative counts; offset spans alone do not establish record counts.

## 2. Other causes of duplicate effects

- **Task retries:** A task's external write succeeds, but its success acknowledgement is lost. A new attempt repeats the write.
- **Partial writes:** Some rows or requests succeed before the remaining work fails. Retry can repeat the already accepted subset.
- **Speculative execution:** When enabled and applicable, Spark may launch another attempt of a slow task. Uncoordinated external writes from both attempts can take effect. This is a risk for custom side effects, not proof that a correctly implemented sink commit protocol duplicates output. Speculation is disabled by default.
- **Ambiguous acknowledgements:** A database or API may commit even though the client sees a timeout. Retrying without stable identity can repeat the effect.
- **Checkpoint loss or replacement:** A new query may reread previously processed input, depending on its starting policy. Existing destination data does not disappear with the checkpoint.
- **Source-level business duplicates:** A producer can publish the same business event at different Kafka offsets. Exactly-once handling of each source record does not automatically deduplicate those separate records.

Arbitrary writes inside a UDF or transformation are especially difficult to coordinate with batch completion. Killing a failed or speculative attempt cannot undo effects already accepted by an external service.

## 3. How can duplicates be prevented?

| Mechanism | Required behavior and limits |
| --- | --- |
| Idempotent writes | Repeating the same identified output preserves the intended result, including any side effects covered by the contract |
| Upsert or `MERGE` | Use stable keys and appropriate version/order checks; an increment or stale overwrite is not made replay-safe merely by using an upsert |
| Batch ID deduplication | Scope identity to the pipeline and checkpoint lineage; coordinate the completed marker atomically with all effects it represents |
| Replay-aware sink commit protocol | Use the connector's supported query/batch identity and commit/recovery protocol; validate the actual write mode and effect boundary |
| Unique constraints | Enforce suitable non-null event/output keys with concurrency-safe conflict handling; rejecting a duplicate alone may stop recovery rather than complete it |

Transactions alone do not close the replay gap: the same batch can commit in two separate transactions. A marker written before output can cause skipped effects; a marker written after output in a separate transaction can allow duplicates. The required coordination must cover both.

For partially accepted batches, use record-level idempotency or an appropriate staging/atomic-publication protocol. Independent worker database connections and multiple sinks are not automatically one transaction.

## 4. Verify the intended boundary

Preserve source identity and stable business/output identity where needed. For Kafka offsets, include cluster/topic-lifecycle scope along with topic, partition, and offset. One input that generates multiple outputs may need an output discriminator.

The built-in Kafka sink provides at-least-once writes. A stable message key can support downstream deduplication, but it does not itself prevent duplicate messages in the Kafka log.

Validate recovery with controlled failures after destination commit, before Spark completion, and during partial writes. Inspect sink effects and identities as well as row counts; matching counts alone cannot prove that the right events were applied once.

## Interview-ready answer

Duplicate output can occur when the sink accepts data but Spark fails before recording batch completion. Spark replays incomplete work to recover, and a non-idempotent sink repeats the write. Task retries, partial writes, ambiguous acknowledgements, and speculative attempts can create similar gaps. Prevent repeated effects with stable identities, idempotency, or a replay-aware commit protocol that atomically coordinates output and deduplication. Checkpointing alone does not make arbitrary external writes exactly once.
