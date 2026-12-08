# Why might a Spark job reprocess old Kafka data after a restart?

**Spark Structured Streaming recovers Kafka source progress from its checkpoint, not Kafka consumer-group offset commits.** Reprocessing can be expected recovery of an incomplete micro-batch, or historical replay caused by a changed, missing, or older recovery identity. First distinguish those cases from a recovery error.

The examples below assume ordinary micro-batch execution with synchronous progress tracking, compatible query state, and retained source data. Asynchronous progress tracking and other execution modes have different recovery constraints.

## 1. What the checkpoint records

[kafka-reference:spark-restart-checkpoint-records]

The offset log records selected source offsets; the commit log records successful batch completion. Stateful queries also need their saved operator state. Metadata identifies the query. Source-specific metadata may also be present.

An offset-log entry alone does not prove the batch's sink effects were committed, and a destination write alone does not prove Spark recorded batch completion. The sink's own commit/replay protocol matters.

## 2. Common reasons for seeing old data again

### A. The checkpoint is missing

If the configured location is genuinely empty or lost and Spark initializes a new query, its new-query starting options determine the source position. With startingOffsets=earliest, it can read retained history again. With latest, it starts from the applicable current end instead; that may skip unprocessed history rather than fix correctness.

A checkpoint that exists but cannot be read because of permissions, corruption, or incompatible state should not be confused with an empty new location. Recovery normally fails in those situations; do not assume Spark silently falls back to earliest.

### B. The checkpoint path changed

Changing from s3://bucket/checkpoints/orders/ to an unused s3://bucket/checkpoints/orders_v2/ starts a different recovery identity. It does not move the old query's saved progress to the new location.

[kafka-reference:spark-restart-checkpoint-paths]

Verify the effective path after deployment, including environment, resolved filesystem, credentials, and storage lifecycle. Another query's populated path is not a valid substitute. Preserve one checkpoint identity per active query and the compatible destination/commit metadata too.

### C. Storage was ephemeral or unsupported

A path such as /tmp/checkpoints/orders/ can disappear with a driver, container, or cluster. Use durable storage supported by the runtime and filesystem connector, such as an appropriately configured object store or HDFS, and verify access and retention. A durable-looking URI alone does not establish a working recovery contract.

### D. A micro-batch did not finish its commit protocol

[kafka-reference:spark-restart-incomplete-batch]

In the example, batches 100 and 101 completed offsets [0, 200). Batch 102 selected [200, 300), its external write may have succeeded, and Spark failed before recording completion. Recovery normally replays that incomplete batch, including offsets 200–299, rather than only the portion after the crash.

This is normal recovery, not proof that checkpointing is broken. Compatible sinks must recognize already committed work or make repeated writes safe. A plain foreachBatch JDBC append can repeat effects even with an intact checkpoint.

### E. The query changed incompatibly

Changes to subscribed sources, aggregation keys, stateful operators, stored-state schema, or some sink parameters can make checkpoint recovery unsupported or ill-defined. Changing a file sink's output directory while reusing its checkpoint is also not supported.

Validate changes against the runtime's recovery rules. An incompatible change does not itself mean Spark safely rewinds; recovery may fail. If a deployment then switches to a new checkpoint, the new initialization policy can replay old data.

### F. An older checkpoint was restored

Suppose destination effects exist through next offset 10,000, but a consistent restored checkpoint resumes at 7,000. Offsets [7000, 10000), or 7,000–9,999, may be revisited across subsequent batches.

Restore and reconcile the whole recovery contract: metadata, offset/commit logs, operator state, source availability, and destination progress. A lone offset file is not a complete backup. Restored batch IDs and changed source ranges must be reconciled with any destination ledger; do not assume a batch number alone proves identical input.

### G. It is a batch read, not a streaming query

```python
snapshot = (
    spark.read
    .format("kafka")
    .option("kafka.bootstrap.servers", "broker:9092")
    .option("subscribe", "orders")
    .option("startingOffsets", "earliest")
    .option("endingOffsets", "latest")
    .load()
)
```

Each invocation selects a batch snapshot. This code does not maintain Structured Streaming progress between runs, so repeated runs can read retained history again unless an external progress/replay protocol supplies controlled bounds. endingOffsets is a batch-read option, not a streaming restart control.

### H. The query discovered another partition

Newly discovered Kafka partitions during an existing streaming query start at their earliest offsets. Old-looking events from such a partition do not necessarily mean the existing partitions were rewound. Correlate cluster, topic lifecycle, partition, offset, and event identity before diagnosing replay.

## 3. What startingOffsets controls

| Checkpoint condition | startingOffsets | Expected behavior |
| - | - | - |
| Valid and compatible | earliest | Recover checkpoint progress, including any incomplete batch |
| Valid and compatible | latest | Recover checkpoint progress; latest does not replace it |
| New empty location | earliest | Initialize from retained earliest offsets |
| New empty location | latest | Initialize at the applicable current end |
| New empty location | Specific valid offsets | Initialize from those specified positions |
| Valid older backup | Any | Recover the older saved state/progress, subject to compatibility and source availability |
| Unreadable, corrupted, or incompatible | Any | Recovery can fail; no guaranteed automatic reset |

[kafka-reference:spark-restart-offset-explorer]

This table assumes no higher-priority timestamp starting option. For new-query initialization, startingTimestamp and startingOffsetsByTimestamp can take precedence over startingOffsets. Initialization options do not override a valid recovery checkpoint.

Kafka retention or topic recreation can make saved offsets unavailable. With failOnDataLoss enabled by default, Spark can fail when it detects possible missing data. Disabling that check does not reconstruct lost records or make replay effects safe; it can allow unavailable ranges to be skipped.

## 4. Inspect recovery evidence

A schematic checkpoint might contain:

```text
checkpoints/orders/
├── metadata
├── offsets/
│   ├── 100
│   ├── 101
│   └── 102
├── commits/
│   ├── 100
│   └── 101
├── sources/       # Source-specific metadata where applicable
└── state/         # Stateful operators only
```

Here batch 102 has a selected-offset record but no completion record. In this synchronous micro-batch illustration, it is a candidate for recovery replay. Validate actual file contents, driver logs, sink metadata, and the runtime mode; directory names alone are not a complete diagnosis. Preserve evidence rather than manually editing checkpoint logs to hide a problem.

```python
print(query.lastProgress)
print(query.id)
print(query.runId)
```

| Field or evidence | Interpretation |
| - | - |
| batchId with query identity | Repeated batch numbers are meaningful only within their scope |
| sources[].startOffset | Source-specific start positions for the reported trigger |
| sources[].endOffset | Reported exclusive source-end positions |
| numInputRows | Trigger input row count, not proof of a destination effect |
| sources[].latestOffset | Source/runtime-dependent latest-offset reporting, when available |
| query.id | Persists across compatible restarts from the same checkpoint |
| query.runId | Changes on each execution; not a stable deduplication key |
| Sink commit and completion evidence | Establish what actually became visible at the destination |

lastProgress is recent query telemetry, not a durable audit log of every attempted or failed batch. Persist monitoring evidence where needed and correlate it with checkpoint and destination commits. Kafka's conventional group-commit report does not substitute for this Spark progress.

## 5. Keep recovery and destination effects safe

This illustrative raw Kafka-to-Parquet query places initialization on the reader and the durable checkpoint on the writer:

```python
raw = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", "broker:9092")
    .option("subscribe", "orders")
    .option("startingOffsets", "earliest")
    .load()
)

query = (
    raw.writeStream
    .format("parquet")
    .outputMode("append")
    .option("path", "s3://example-data/orders-raw/")
    .option("checkpointLocation", "s3://example-checkpoints/orders-raw/")
    .start()
)
```

The example assumes a configured Spark/Kafka connector and supported storage access. Recover a compatible instance using the same intended checkpoint and output contract. Do not run independent writers against one checkpoint, and do not generalize the built-in file sink's commit behavior to arbitrary external writes.

| Mechanism | Purpose and condition |
| - | - |
| Durable supported checkpoint storage | Preserve recoverable progress and state, with working permissions and lifecycle rules |
| Consistent checkpoint path | Recover the same query instead of accidentally initializing a new one |
| One checkpoint per active query | Avoid conflicting recovery ownership |
| Replay-safe sink | Prevent repeated committed effects from valid retries |
| Iceberg/Delta MERGE where suitable | Use stable keys, idempotent updates, and required version checks; MERGE alone is not deduplication |
| Scoped foreachBatch ledger | Couple data/effects and the marker atomically under stable query/batch identity and compatible input semantics |
| Event-level identity | Protect the business operation across the required replay horizon; watermark state alone is bounded |
| Checkpoint and sink monitoring | Detect missing progress, failures, and restoration inconsistencies |
| Graceful stop and tested deployment | Reduce interrupted work without pretending failures or retries cannot happen |

[kafka-reference:spark-restart-diagnosis]

## 6. Common interview traps

### Does changing Kafka group.id cause Spark to replay old data?

It is not the recovery-position mechanism: the Kafka source does not use Kafka group commits to recover Structured Streaming progress. A custom Kafka group ID can still affect authorization, consumer coordination, or interference between concurrent queries, so do not treat it as irrelevant configuration. Diagnose checkpoint identity and source offsets first.

### Can an exactly-once contract re-execute a micro-batch?

Yes. Computation can retry; the supported source, recovery, and sink protocol must make the committed result equivalent to one intended execution. This does not automatically hold for an arbitrary sink or every execution mode.

### Does startingOffsets=latest fix duplicates?

It does not change valid checkpoint recovery. With a fresh checkpoint, it may skip historical records that still needed processing. Choose source bounds from the business recovery contract, not as a way to make duplicates disappear from a graph.

## Interview-ready answer

Spark may replay an incomplete micro-batch even with a healthy checkpoint. Broader history can also return when a checkpoint is missing, changed, ephemeral, or restored from an older snapshot, or when a batch read or new partition is mistaken for normal streaming recovery.

I inspect the effective checkpoint path, query identity, selected offset ranges, completed batches, state compatibility, source retention, and destination commits. startingOffsets initializes a new query; it does not override a valid checkpoint. I preserve compatible durable state and make destination effects replay-safe rather than trying to eliminate every retry.
