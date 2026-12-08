# What is Kafka's retention policy?

**Kafka's retention and cleanup policies determine how long or how much topic data remains available, independently of whether consumers have read it.** Reading a record or committing a consumer offset does not delete that record.

Retained data enables event replay, independent consumer groups, recovery after outages, historical reprocessing, and downstream backfills. These capabilities extend only to data still available under the effective cleanup policy.

## 1. Types of retention and cleanup

Kafka provides time-based and size-based limits for delete retention, plus a separate key-based log compaction mechanism.

### A. Time-based retention

With the delete policy, old log segments become eligible for removal according to the time limit.

```properties
cleanup.policy=delete
retention.ms=604800000
```

This example uses seven days. That is the upstream default in the Kafka 4.1 configuration reference; broker defaults, topic overrides, or managed-service settings may differ. It is not a precise per-record expiration timer or a guarantee that consumers always have seven days when other limits also apply.

[kafka-reference:retention-time-window]

Kafka can delete expired data even if a consumer has not processed it. Timestamp configuration, segment boundaries, rolling, and cleanup scheduling affect actual eligibility and removal time.

### B. Size-based retention

```properties
cleanup.policy=delete
retention.bytes=10737418240
```

This configures **10 GiB per partition**, not per topic and not per broker. The upstream default is -1, meaning no size-based limit.

| Parameter | Example value |
| - | - |
| Topic partitions | 10 |
| Limit per partition | 10 GiB |
| Sum of logical partition limits | 100 GiB |
| Storage across RF=3 copies | Approximately 300 GiB before additional overhead |

This is a sizing illustration, not a disk quota. Segment granularity, asynchronous deletion, indexes, and other overhead can increase usage. Uneven partitions can expire data at different ages. **When time and size limits are both enabled, either can cause deletion**, so the effective replay window may be shorter than the time setting.

### C. Log compaction

```properties
cleanup.policy=compact
```

Compaction eventually removes superseded values for the same key from eligible log regions. It supports CDC state reconstruction, customer profiles, and configuration updates without retaining every historical change forever.

[kafka-reference:retention-key-compaction]

Compaction is asynchronous: several versions of a key can coexist before cleaning. Retained records keep their original offsets, leaving gaps. A keyed record with a null value is a tombstone that represents deletion; tombstones themselves can eventually be removed, so rebuilding consumers must respect their retention window.

Kafka can also apply both mechanisms:

```properties
cleanup.policy=compact,delete
```

Here, compaction runs alongside time/size deletion. The delete policy can remove even the latest value for a key when its segment expires; this combination is not an indefinite full-state archive.

## 2. How does Kafka physically delete data?

Under delete retention, Kafka removes **entire eligible log segments**, rather than deleting each expired record individually.

[kafka-reference:retention-segment-deletion]

Cleanup checks run periodically, and physical unlinking can be delayed. Segment rolling makes older data available for cleanup; the exact behavior depends on the Kafka release and effective configuration. Do not assume an individual record disappears at the instant its age reaches retention.ms.

## 3. Important configurations

The following are upstream Kafka 4.1 reference defaults. Topic values inherit applicable broker defaults unless overridden.

| Configuration | Reference default | Scope and purpose |
| - | - | - |
| cleanup.policy | delete | Topic cleanup policy |
| retention.ms | 604800000 / 7 days | Topic delete-retention time limit |
| retention.bytes | -1 | Topic size limit per partition; -1 disables it |
| segment.bytes | 1073741824 / 1 GiB | Topic segment size setting |
| segment.ms | 604800000 / 7 days | Topic time-based segment rolling setting |
| log.retention.check.interval.ms | 300000 / 5 minutes | Broker cleanup-check interval; not a topic override |
| delete.retention.ms | 86400000 / 24 hours | Topic tombstone retention for compaction; not general message retention |

Tiered storage adds separate local-retention settings. Removing a local segment is not necessarily deleting its remotely retained data; inspect both local and overall retention when that feature is enabled.

## 4. How do you change retention?

For example, set the orders topic's time limit to three days:

```bash
kafka-configs.sh \
  --bootstrap-server localhost:9092 \
  --entity-type topics \
  --entity-name orders \
  --alter \
  --add-config retention.ms=259200000
```

This changes the time limit, not the existing cleanup.policy. It controls time-based deletion only when delete is part of that policy. Authentication and authorization options may be needed for the actual cluster.

To disable both time-based and size-based expiration under delete retention:

```properties
cleanup.policy=delete
retention.ms=-1
retention.bytes=-1
```

These settings remove those automatic expiration limits, but do not provide unlimited disk capacity or a backup. Compaction remains a separate mechanism if enabled, and topic deletion or administrative operations can still remove data.

## 5. What if a consumer is down longer than retention?

Suppose retention is seven days, a consumer is down for ten days, producers keep publishing, and its saved restart offset now precedes the earliest available data. Kafka cannot replay those removed records.

For an ordinary Kafka consumer, auto.offset.reset controls recovery when there is no valid starting offset:

| Setting | Behavior |
| - | - |
| earliest | Resume from the earliest data still available |
| latest | Resume from the end, skipping the existing retained backlog |
| none | Raise an error instead of automatically resetting |

These are common choices, not an exhaustive list for every client release. The setting does not rewind a valid committed offset and cannot recreate deleted data. Consumer-group offset expiration is also separate from topic-data retention.

Spark Structured Streaming uses its checkpoint and connector recovery rules rather than ordinary Kafka consumer-group commits. Do not assume auto.offset.reset overrides a Spark checkpoint or resolves missing Kafka data for an existing streaming query.

Recover missing events from an independent source, archive, or backup where available. Set retention and storage capacity to cover expected outages, processing lag, recovery time, and replay requirements.

## 6. How does retention affect storage capacity?

With constant stored ingestion of 100 MB/s, seven days of retained history, and replication factor three, the simple estimate is **60.48 TB logical data and 181.44 TB across replicas**.

[kafka-reference:retention-storage-model]

The estimate assumes decimal MB/TB and a full retained history without compaction or an earlier size limit. It excludes indexes, temporary cleanup/replication work, skew, free-space headroom, and tiered-storage placement. Use measured stored bytes, not an unadjusted JSON/source payload rate, if compression or encoding changes the volume.

## 7. Interview-ready answer

Kafka retention controls how long or how much data remains in each partition, independently of consumption. Delete retention supports time and size limits; log compaction separately retains the latest keyed state after cleaning. The upstream default is seven days with no size limit, subject to effective cluster and topic settings.

Kafka deletes eligible segments rather than expiring individual records exactly on a timer. Retention enables replay and recovery, but it does not wait for slow consumers. If required data has been removed, resetting an offset cannot restore it, so storage and retention must cover the pipeline's recovery needs.
