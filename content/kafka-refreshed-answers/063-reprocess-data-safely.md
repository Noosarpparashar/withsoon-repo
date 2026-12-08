# How do you reprocess Kafka data safely?

**Define a bounded replay, isolate its progress, and make its output safe to repeat before changing offsets.** Kafka retains data independently of consumption, so retained records can be read again without asking the original producer to resend them.

Replay requires available input, compatible schemas, correct processing state, and a destination policy that permits the intended correction without unintended repeated effects.

## 1. Capture the affected range

Suppose records through offset 105 were processed, but a bug affected records starting at 103. Capture a fixed end so the replay does not chase new live input indefinitely.

[kafka-reference:replay-fixed-offset-window]

The illustration replays orders P0 from 103 inclusive to 106 exclusive. Record 106 is outside the range. Real offsets can have gaps, so offset distance is not necessarily record count.

Record the source cluster/topic identity, partitions, start and end positions, read isolation, transformation version, and destination. Stateful recovery may require earlier history or coordinated ranges across inputs, rather than only the visibly affected records.

## 2. Choose a replay method

| Method | Typical use | Impact on production |
| - | - | - |
| Reset a standard group's offsets | Recover an existing group from a bug | Stop its members; saved progress changes |
| Use a separate consumer group | Historical backfill or isolated validation | Production offsets stay separate; resources and sinks can still be shared |
| Use consumer seek | Explicit partition-level positioning | Application manages assignment, bounds, state, and commits |
| Use a dedicated replay topic | Separate routing and replay controls | Preserve provenance and plan timestamps, retention, and downstream effects |
| Read a verified archive | Required Kafka history has expired | Validate coverage, schemas, metadata, and output consistency |

### A. Reset an existing group's offsets

Stop all members of the standard group and confirm it is inactive. Capture current offsets and relevant application state. For an existing group, export its current-position reset plan to CSV:

```bash
kafka-consumer-groups.sh \
  --bootstrap-server localhost:9092 \
  --group order-consumer \
  --topic orders \
  --reset-offsets \
  --to-current \
  --export > order-consumer-before-reset.csv
```

Inspect the export against actual committed positions, especially if a partition lacks a valid commit. It records positions, not application state or destination data. Keep the group inactive during planning and execution.

These next examples deliberately reset all retained orders data, rather than only the small range above. Prefer a narrower partition/offset scope when appropriate.

**Preview:**

```bash
kafka-consumer-groups.sh \
  --bootstrap-server localhost:9092 \
  --group order-consumer \
  --topic orders \
  --reset-offsets \
  --to-earliest \
  --dry-run
```

**Apply the reviewed reset:**

```bash
kafka-consumer-groups.sh \
  --bootstrap-server localhost:9092 \
  --group order-consumer \
  --topic orders \
  --reset-offsets \
  --to-earliest \
  --execute
```

Verify the resulting positions before restarting. Retention and available bounds can change between preview and execution, and the CLI can adjust out-of-range requests. Restoring offsets does not undo destination writes.

| Reset option | Meaning |
| - | - |
| --to-earliest | Earliest retained positions, not necessarily the original topic beginning |
| --to-latest | Move to the end; skips the backlog rather than replaying it |
| --to-offset 1000 | A numeric position for the selected partition scope; inspect available bounds |
| --shift-by -500 | Move back 500 offset positions, not necessarily 500 records |
| --to-datetime | Resolve Kafka timestamp positions using the tool's timestamp/time-zone rules |
| --from-file | Apply reviewed per-partition positions from a compatible CSV plan |

### B. Use independent progress for a backfill

For a new custom consumer group:

```properties
group.id=order-reprocessing-v1
auto.offset.reset=earliest
enable.auto.commit=false
```

[kafka-reference:replay-consumer-group-isolation]

earliest applies only when no valid starting offset is available. Reusing a group with valid commits does not rewind it. It also does not impose a fixed end: enforce the chosen partition ranges separately.

A new group leaves production offsets unchanged, but shares broker capacity and may affect the same destination. Use staging or deliberately replay-safe merges and throttle the workload.

### C. Position a consumer with seek

With an initialized custom Java consumer:

```java
TopicPartition partition =
    new TopicPartition("orders", 0);

consumer.assign(List.of(partition));
consumer.seek(partition, 103L);
```

This changes the next read position for an assigned partition. It does not by itself reset saved commits, rebuild state, or stop at the captured end. Enforce the end-exclusive range and save only safe processed positions.

Manual assign bypasses automatic group assignment. Do not layer it onto an active subscribe-based consumer or share production's committed group identity without a deliberate ownership design.

## 3. Protect output and business effects

### Version-aware, repeatable writes

For an order-state target, an illustrative merge is:

```sql
MERGE INTO target_orders AS target
USING replay_orders AS source
ON target.order_id = source.order_id

WHEN MATCHED
AND source.event_version >= target.event_version
THEN UPDATE SET
    amount = source.amount,
    event_version = source.event_version

WHEN NOT MATCHED
THEN INSERT (
    order_id, amount, event_version
)
VALUES (
    source.order_id,
    source.amount,
    source.event_version
);
```

Adapt syntax and concurrency behavior to the engine. The example assumes comparable non-null versions and one applicable, deterministic source row per order after deduplication. Older versions cannot overwrite newer target state through this condition.

The equal-version branch requires a defined correction/tie policy and stable results for the selected transformation version. Conflicting equal-version payloads must not win arbitrarily. For corrected transformation logic, track the calculation version or use an approved bounded rebuild so deduplication does not discard the intended correction.

An upsert is not automatically replay-safe. Enforce uniqueness and ordering, coordinate concurrent live writes, and handle CDC deletes without resurrecting stale data. This example does not implement deletes or external actions.

### Identity and safe progress

Use event IDs, transaction IDs, primary key plus CDC sequence, or original source cluster/topic/partition/offset identity within its lifecycle. Preserve provenance through archives and replay topics; a new replay-topic offset is not the original event identity.

Producer idempotence protects supported producer retries, not intentional consumer replay. A fresh transaction or replay run does not automatically deduplicate an already processed business event.

For a custom consumer, commit after the corresponding durable work succeeds:

```properties
enable.auto.commit=false
```

Output may repeat if a crash occurs after writing but before committing progress. Use appropriate atomic deduplication or idempotency. Kafka transactions can coordinate Kafka output and consumed offsets; external destinations require their own protocol.

Protect side effects separately: rebuilding a table should not automatically charge payments or resend emails and notifications. Historical reconstruction and external-action deduplication may require different policies.

## 4. Spark Structured Streaming replay

Use a separate replay query, a new unused checkpoint path, and a replay-safe destination. These examples assume spark, brokers, and a correctly implemented process_and_merge callback are defined:

```python
df = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", brokers)
    .option("subscribe", "orders")
    .option("startingOffsets", "earliest")
    .option("failOnDataLoss", "true")
    .option("maxOffsetsPerTrigger", 100000)
    .load()
)
```

```python
query = (
    df.writeStream
    .foreachBatch(process_and_merge)
    .option(
        "checkpointLocation",
        "s3://checkpoints/orders-replay-v1/"
    )
    .trigger(availableNow=True)
    .start()
)

query.awaitTermination()
```

[kafka-reference:replay-spark-checkpoint-isolation]

With a supported source and Spark version, AvailableNow processes input available for that run, potentially through multiple micro-batches, and terminates. It does not substitute for a separately captured exact offset map.

Restarting an existing query restores checkpoint progress; changing startingOffsets does not rewind it. Reuse the checkpoint to recover the same run, and use another unused path for a distinct replay. Do not delete the production checkpoint to force replay, especially for stateful jobs.

foreachBatch is at-least-once by default. The callback must decode, validate, deduplicate, durably apply replay-safe writes, and propagate failures. Batch IDs are scoped to query progress and can restart with another checkpoint. Use suitable run/batch identity for retry tracking and event/business identity where effects must be protected across replay runs.

### Exact ranges can use a batch read

For the single-partition range above:

```python
bounded = (
    spark.read
    .format("kafka")
    .option("kafka.bootstrap.servers", brokers)
    .option("assign", '{"orders": [0]}')
    .option("startingOffsets", '{"orders": {"0": 103}}')
    .option("endingOffsets", '{"orders": {"0": 106}}')
    .option("failOnDataLoss", "true")
    .load()
)
```

This uses spark.read, not readStream: endingOffsets is a batch-source option. Apply transformation and staged/replay-safe writes separately. Available positions and read isolation must match the intended range.

## 5. Validate before promoting corrected output

- Verify retained or archived coverage and historical schemas. Compacted logs may no longer contain the complete original event history.
- Capture every relevant partition's bounds and account for state dependencies and read isolation.
- Throttle reads/writes, bound concurrency, and monitor production as well as replay.
- Reconcile input, rejected records, corrected business state, and expected results according to the transformation.
- Record run scope, logic version, source identities, target, errors, and completion evidence.
- Validate stateful aggregates, joins, watermarks, ordering, and CDC deletes before applying historical changes to live results.

## 6. Common mistakes

| Mistake | Consequence |
| - | - |
| Reset a group while its members are active | Reset failure or racing progress |
| Append replayed records without required deduplication | Duplicate destination records or effects |
| Replay old CDC state without version and delete rules | Stale overwrites or resurrected data |
| Commit before durable processing completes | Unfinished records skipped on recovery |
| Delete a production checkpoint | Lost progress/state and changed recovery behavior |
| Replay without throttling or capacity checks | Broker or downstream overload |
| Assume exactly-once automatically protects intentional replay | Duplicate business effects |
| Reprocess stateful work with inconsistent initial state | Incorrect aggregates or joins |

## 7. Interview-ready answer

I identify affected partitions, capture bounded start/end positions, verify available history and schemas, and define the intended correction and state recovery. For backfills, I prefer independent progress and staging so production offsets stay unchanged.

For an existing-group reset, I stop its members, capture current positions, preview and verify the plan, then apply it and check the results. Output needs stable identity, version/tie rules, and protection against repeated effects; progress is saved after durable work.

For Spark, I isolate checkpoints and understand checkpoint recovery versus starting offsets. Finally, I throttle, monitor, reconcile, and validate the corrected output before promotion. Kafka provides replayable input; the application supplies safe replay semantics.
