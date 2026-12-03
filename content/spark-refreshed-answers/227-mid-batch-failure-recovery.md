# What happens if a Spark job fails in the middle of a batch?

In Structured Streaming, **Spark first attempts task/stage recovery; if the query terminates, restart it with the same durable checkpoint to recover incomplete work**. Recovery depends on retained source records, a compatible query and state, and the sink's replay guarantees. Checkpointing alone does not guarantee no data loss or duplicate effects.

This answer scopes ordinary synchronous micro-batch execution.

## 1. If a task or executor fails

- Spark retries failed tasks on available executors, subject to retry limits and resource availability.
- Available shuffle data may be reused. Lost cached or shuffle data can require recomputing upstream partitions or stages.
- If recovery succeeds, the micro-batch can finish without restarting the application.
- If failures exhaust recovery attempts or the error is unrecoverable, the streaming query can terminate. Deterministic bad-record or code errors will not necessarily disappear on retry.

A successful task is not a successful micro-batch commit. Side effects performed by a task can repeat even when other work in that batch failed.

## 2. If the driver or application fails

The deployment system or operator must restart the application/query; Spark checkpointing is not itself an application restart service.

With the same checkpoint and compatible query, recovery uses:

1. **Offset logs:** The input positions planned for each batch.
2. **Completion logs:** Which batches finished successfully.
3. **Managed state:** Compatible state-store versions needed for aggregations, joins, or deduplication.
4. **Replayable input:** Required Kafka records can be read again for the incomplete range.
5. **Sink recovery:** Its protocol decides how to handle previously committed or partially accepted output.

Planned end offsets are not proof of completion. Spark does not use a record-by-record success cursor to resume an incomplete micro-batch at whichever record happened to be processing when it crashed.

## 3. Example: failure around offset 2500

[spark-reference:mid-batch-full-range-replay]

One Kafka partition has completed ranges `[0, 1000)` and `[1000, 2000)`. The next batch plans `[2000, 3000)` but the application fails around offset 2500 before successful batch completion is recorded.

Recovery treats **`[2000, 3000)` as the incomplete batch's logical input range**, rather than assuming `[2000, 2500)` is safely committed and reading only the remaining suffix.

This does not require every physical operation to run again: available intermediate data may be reused, and a sink that already committed this batch may recognize its identity and suppress repeated writes. Previously completed batches are not normally replayed as new output.

The example uses one-based batch labels for readability. Ranges are start-inclusive and end-exclusive; offset spans do not necessarily equal visible record counts.

## 4. What happens to partially written data?

| Sink type | Behavior during recovery/reprocessing |
| --- | --- |
| Non-idempotent external append | Already accepted rows can remain; retry may append duplicates |
| Correctly designed idempotent sink | Repeating identified writes preserves the intended final result, within its effect and ordering contract |
| Transactional sink with atomic deduplication | Recognizes completed work and prevents repeated effects; aborts or recovers incomplete writes according to its protocol |
| Built-in Kafka sink | At-least-once writes can produce duplicate messages; a stable key supports downstream deduplication but does not itself remove duplicates from the log |

Native file/table sink protocols can coordinate visible output and batch identity, but arbitrary database writes, HTTP requests, or messages are not automatically rolled back when Spark fails. An ordinary transaction per attempt also does not prevent replay from committing twice.

## 5. Conditions for reliable recovery

- Keep the checkpoint intact and restart a compatible query from it. Deleting it creates a different recovery situation.
- Retain the actual Kafka records needed for replay; a checkpoint cannot recreate data removed by retention or compaction.
- Preserve compatible managed state and replay-safe transformation/reference-data semantics.
- Use an idempotent or replay-aware sink and retain deduplication history for the supported recovery horizon.
- Verify the recovered batch identity, source ranges, sink commits, and resulting data before declaring recovery complete.

For Structured Streaming's Kafka source, progress comes from Spark's checkpoint rather than Kafka consumer-group offset commits. Changing `startingOffsets` does not override an existing query's checkpointed recovery position.

## Interview-ready answer

Spark retries failed tasks first. If the streaming application fails, restarting the same compatible query with its durable checkpoint recovers progress and state and handles the incomplete micro-batch again. Recovery uses the batch's planned offset range rather than the last record seen by a failed task. The source must still be replayable, and the sink must tolerate retries: checkpointing alone cannot prevent duplicate external writes.
