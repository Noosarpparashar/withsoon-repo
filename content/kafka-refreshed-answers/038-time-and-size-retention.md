# How do time-based and size-based retention differ?

**Time-based retention limits the age of retained data; size-based retention limits the amount of data retained per partition.** Both operate independently of consumer progress and remove eligible log segments under the delete cleanup policy.

## 1. Time-based retention

Kafka uses the configured time limit to determine which older segments are eligible for deletion.

```properties
cleanup.policy=delete
retention.ms=604800000
retention.bytes=-1
```

This example sets a seven-day time limit and disables size-based expiration to illustrate time retention alone. The configured period stays the same when traffic changes, while the storage required changes.

[kafka-reference:retention-time-window]

At a constant stored rate of 2 GB/day, seven days of history is approximately 14 GB before replication and overhead. At 10 GB/day, it is approximately 70 GB. These decimal-unit estimates assume sufficient history has accumulated and no other mechanism removes data earlier.

The setting is **not an exact per-record expiration timer**. Segment boundaries, record timestamps, rolling, and periodic cleanup affect actual removal. When size retention is enabled too, the available history can be shorter than seven days.

## 2. Size-based retention

Kafka removes the oldest eligible segments when a partition exceeds its configured size target.

```properties
cleanup.policy=delete
retention.bytes=10737418240
retention.ms=-1
```

This example sets **10 GiB per partition** and disables time-based expiration to isolate size retention. Without that final setting, an inherited time limit can still apply.

[kafka-reference:retention-size-cleanup]

With a fixed size target, faster ingestion generally means a shorter replay window. Slower ingestion can preserve a longer period of history. For example, a 10 GiB target corresponds approximately to five days at 2 GiB/day or one day at 10 GiB/day, ignoring segment granularity and overhead.

The configured size is a cleanup target, **not a strict disk quota**. A partition can temporarily exceed it, and index files, replicas, and other storage costs must also be considered.

## 3. Key differences

| Feature | Time-based retention | Size-based retention |
| - | - | - |
| Topic configuration | retention.ms | retention.bytes |
| Cleanup trigger | Eligible segment age | Partition log size |
| Upstream Kafka 4.1 default | 604800000 ms / 7 days | -1 / no size limit |
| Storage consumption | Varies with stored ingestion rate | Approximately controlled by the size target |
| Available history | Oriented around a time limit; other limits can shorten it | Depends on the stored ingestion rate |
| Higher sustained traffic | Requires more storage for the same history | Shortens the approximate replay window |
| Lower sustained traffic | Requires less storage | Can preserve a longer replay window |
| Primary purpose | Time-oriented replay and recovery planning | Storage management |
| Deletion granularity | Entire eligible log segments | Entire eligible log segments |
| Waits for consumers? | No | No |

Defaults can be overridden at the broker or topic level, or by a managed service. These deletion limits require delete to be included in cleanup.policy; compact-only topics follow compaction rules instead.

## 4. What if both are configured?

```properties
cleanup.policy=delete
retention.ms=604800000
retention.bytes=10737418240
```

**Either limit can trigger deletion; Kafka does not wait for both.** This is often described as OR logic, subject to segment eligibility and cleanup scheduling.

| Illustrative situation | Outcome |
| - | - |
| Closed segments only 3 days old; partition exceeds 10 GiB | Size-based cleanup can remove oldest eligible segments |
| Oldest closed segment's newest record is 8 days old; partition contains 5 GiB | Time-based cleanup can remove that segment |
| All data is 3 days old or newer; partition contains 5 GiB | Neither of these limits requires cleanup yet |
| A time-expired segment exists and partition exceeds 10 GiB | Both limits can justify cleanup; they do not require duplicate deletion |

These examples assume the delete policy, suitable closed segments, and no unrelated removal mechanism. The age of just one old record does not mean its entire segment is time-expired.

## 5. Practical production example

Consider a topic with ten partitions, replication factor three, a seven-day time limit, and a **decimal 100 GB size limit per partition**. That size is 100000000000 bytes, whereas the earlier 10737418240-byte example is 10 GiB.

At 20 GB/day per partition, the size limit holds approximately five days. It takes effect before the seven-day time limit. Across ten equally loaded partitions and three copies, the resulting data estimate is **3.00 TB** before overhead.

[kafka-reference:retention-effective-window-model]

For positive, constant stored ingestion and two finite limits:

```text
Effective history ≈ min(configured days, partition size limit / daily partition ingestion)
Retained data per partition ≈ daily partition ingestion × effective history
Replicated data ≈ retained data per partition × partition count × replication factor
```

Use the same units for size and rate. This is a steady-state estimate, not a guaranteed replay duration or exact disk usage. At zero ingestion, size divided by rate is not a meaningful finite replay-window calculation; inspect the existing log and timestamps instead.

At 5 GB/day, the time limit dominates: approximately seven days and 1.05 TB across replicas. At 50 GB/day, size dominates: approximately two days and 3.00 TB. More replicas multiply storage; they do not multiply the logical replay window.

## 6. Production considerations

- retention.bytes applies separately to each partition, not to the entire topic or broker.
- Both policies delete entire eligible segments and do not wait for consumer acknowledgments or offset commits.
- Monitor the earliest available offsets and consumer lag; consumers can lose required history when either limit is reached.
- Partition skew can give different partitions different replay windows, even with identical settings.
- Setting both limits to -1 disables time-based and size-based expiration. Compaction, topic deletion, and other administrative actions are separate.
- With tiered storage, local retention and overall retention are different settings; local removal need not remove the remote copy.

## 7. Interview-ready answer

Time retention controls an age limit, while size retention controls a per-partition storage target. Under time retention, higher traffic requires more storage. Under size retention, higher traffic shortens the available replay window. When both are enabled, either limit can cause cleanup.

Both act on eligible log segments, independently of consumer progress. The configured time is not a guaranteed minimum history when size limits also apply, and the configured size is not a strict disk quota. In production, size both settings for stored ingestion, partition skew, outages, recovery, and storage headroom.
