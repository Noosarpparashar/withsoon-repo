# What must the source, Spark processing layer, and sink each guarantee?

End-to-end exactly-once processing requires **durable, replayable input; consistent Spark recovery; and a sink that prevents repeated output effects**. Tasks and micro-batches may run more than once after failures. The guarantee concerns the intended observable result at a defined output boundary.

## 1. Source: durability and replayability

The source must retain the actual records needed for initial processing and recovery, and allow Spark to read them again from recorded positions.

For Kafka, this requires:

- **Durability:** Configure producer acknowledgements, replication, and broker durability settings for the required failure tolerance.
- **Replayability:** Required topic-partition offset ranges remain readable.
- **Scoped identity:** A record can be identified by topic, partition, and offset within a particular cluster and topic lifecycle. Include that namespace when using offsets as deduplication keys.
- **Adequate retention:** Preserve records throughout the designed outage, lag, and replay horizon. Retention or compaction can remove required records even if their offsets are known.

For example, after an interrupted batch covering offsets `[1000, 2000)` in one partition, the source must still supply the required records in that range. The end offset is exclusive; an offset span does not necessarily equal a record count.

**Primary guarantee:** No loss of source records required by the agreed processing and recovery contract. Producer-created business duplicates at different offsets require separate event identity and deduplication rules.

## 2. Spark: consistent, recoverable processing

For ordinary synchronous Structured Streaming micro-batches, Spark needs:

- **Durable progress tracking:** A query-specific checkpoint records planned input positions and successful batch completion separately.
- **Recoverable state:** Restore compatible aggregation, join, and deduplication state alongside progress.
- **Replay-safe computation:** Reprocessing the same logical input produces consistent results, using stable identities and appropriate reference-data versions.
- **Successful sink execution:** Record batch completion after the sink reports success under its commit protocol.
- **Reliable replay:** Recover incomplete batches using the checkpoint and retained source data.

The same compatible query must restart from its existing checkpoint. A new `startingOffsets` option does not override that recovery position. A checkpoint does not make arbitrary code changes or incompatible state-schema changes safe.

Task retries and replay can repeat UDF calls and other transformation code. External side effects inside that code need their own retry protection.

**Primary guarantee:** Consistent progress and managed-state recovery. Spark's checkpoint alone cannot atomically commit arbitrary external writes.

## 3. Sink: one intended observable effect

The sink must recognize repeated logical work or make repeating it harmless. Suitable designs include:

- **Idempotent writes:** Reapplying the same identified output leaves the intended final state unchanged.
- **Event-level deduplication:** Stable output keys and concurrency-safe constraints prevent repeated effects.
- **Transactional batch deduplication:** Commit all effects covered by the batch contract and its completed-batch marker atomically.
- **A supported native sink protocol:** Coordinate query/batch identity with committed output according to the connector's documented guarantees.

**Transactions alone are insufficient.** Replaying a committed batch in a new transaction can still insert the same rows again. A batch identity must be scoped to the pipeline and checkpoint lineage; a batch number alone is not globally unique.

For a transactional marker design, storing the marker separately from the output leaves a failure gap. Independently committed JDBC worker connections or writes to multiple sinks do not automatically form one atomic transaction. Row-level idempotency can provide a narrower effect guarantee without making the entire batch atomically visible.

**Primary guarantee:** Exactly one observable effect for each intended output, within the stated commit and identity boundary.

## 4. How all three components work together

[spark-reference:source-spark-sink-contract]

Suppose the sink commits a batch, but Spark fails before recording its completion. On recovery, the source replays the required range and Spark restores consistent processing state. The sink recognizes the repeated work or applies it idempotently, preserving the intended result.

## 5. What if a guarantee is missing?

| Missing guarantee | Consequence |
| --- | --- |
| Source replayability | Required unprocessed or interrupted-batch records may be unavailable |
| Source durability | Records may be lost before Spark can process them |
| Durable Spark checkpointing | Query progress and managed state may be unavailable for normal recovery |
| Replay-safe computation | Replayed input may produce inconsistent logical output |
| Sink idempotency or deduplication | Retried work may create duplicate effects |
| Atomic coordination required by the sink protocol | Partial effects or a gap between output and its completion marker may cause duplicates or skipped effects |

## 6. Responsibility summary

| Layer | Fundamental guarantee | Typical mechanism |
| --- | --- | --- |
| Source | Durable, replayable required input | Kafka offsets, replication, and sufficient record retention |
| Spark | Consistent progress, computation, and state recovery | Durable checkpoint logs, compatible state, and replay-safe logic |
| Sink | One intended observable effect despite retries | Idempotency, transactional deduplication, or a supported commit protocol |

These guarantees do not replace business validation or define which late events a query intentionally discards. State the accepted input, output boundary, and supported recovery horizon when claiming exactly-once behavior.

## Interview-ready answer

The source must guarantee durability and replayability. Spark must recover progress and state consistently through a durable checkpoint and replay-safe computation. The sink must make retries harmless through idempotency or a commit protocol that deduplicates repeated work. Physical execution may occur more than once, while the intended output has one observable effect. A transaction that does not recognize replay is not sufficient.
