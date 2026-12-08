# Why might Kafka disk usage keep growing?

**Kafka does not normally delete topic data when consumers read or commit it.** Local disk usage grows when appends, retained key state, temporary copies, or other files outpace completed storage reclamation. Growth while a retention window fills can be normal; continued growth beyond the expected model needs investigation.

## 1. Common causes

| Cause | What to verify |
| - | - |
| Long retention | More retained history requires more space. |
| No time limit | retention.ms=-1 disables that limit; a finite size limit may still apply. |
| No size limit | retention.bytes=-1 disables that limit; finite time retention may still apply. |
| Higher ingestion | Stored bytes grow faster, even if message counts look similar. |
| Higher replication | Leaders and follower copies all consume storage. |
| Segment cleanup granularity | Rolling, eligibility, checks, and physical deletion are separate stages. |
| Compaction backlog | Cleaner eligibility or throughput is insufficient. |
| Growing live-key cardinality | Compaction must preserve more current key state. |
| Poor effective compression | Stored payload is larger than the sizing assumption. |
| Reassignment or recovery | Replica movement can require temporary additional copies. |
| Uneven placement | A few brokers can fill while cluster-wide averages look acceptable. |
| More topics or partitions | Additional data and structural/index overhead accumulate. |
| Other filesystem consumption | Application logs, snapshots, indexes, or files outside the measured topic payload may explain the disk graph. |

Increasing partition count at fixed payload and RF does not multiply the payload by that count, but adds structures and can alter placement. Include internal topics and every configured log directory in the inventory.

## 2. Check effective policy and limits

| Setting | Purpose |
| - | - |
| cleanup.policy | Select delete retention, key compaction, or both. |
| retention.ms | Time-based expiry for delete-policy data; -1 disables this time limit. |
| retention.bytes | Size-based target per partition for delete policy; -1 disables this size limit. |
| segment.bytes | Segment size and rolling granularity. |
| segment.ms | Time-based rolling, including segments that are not full. |
| file.delete.delay.ms | Delay before physically deleting removed files. |
| log.retention.check.interval.ms | Broker scheduling interval for retention checks. |

With ordinary local delete-policy storage, this combination has neither time nor size expiration:

```properties
cleanup.policy=delete
retention.ms=-1
retention.bytes=-1
```

It can grow without a retention bound while new data arrives. Either -1 setting alone does not disable the other limit. When both finite limits apply, either can make old eligible segments expire; they are not an AND condition.

retention.bytes is **per partition, not per topic**, and is not a strict filesystem cap. For 100 partitions, a decimal 10 GB target per partition, and RF3, the idealized replicated target is about 3 TB, before overshoot, indexes, other topics, and operational reserve.

Inspect topic overrides and inherited broker defaults. Finite retention.ms or retention.bytes does not add a delete stage to a compact-only topic. cleanup.policy=compact,delete combines policies, but can expire the last retained value of an inactive key; validate reconstruction and recovery requirements before changing the contract.

## 3. Eligibility and physical reclamation are not instantaneous

[kafka-reference:disk-growth-cleanup-stages]

Delete retention generally removes eligible log segments rather than selecting individual expired rows. Large segments make reclamation less granular. Retention checks, deletion scheduling, filesystem errors, and temporary replacement files can delay visible recovery of disk space.

Review the deployed version's rolling rules, not just whether a segment is full. Kafka 4.4 documents retention.ms as an independent rolling trigger when its condition is satisfied. segment.ms can also roll a non-full segment, and compacted topics can roll earlier under max.compaction.lag.ms. Do not assume a low-traffic active segment waits forever solely because it has not reached segment.bytes.

Rolling or becoming eligible is not proof that cleanup has completed. Inspect broker logs, effective configuration, segment state, and filesystem usage together.

## 4. Compaction is not a fixed disk bound

```properties
cleanup.policy=compact
```

An eventual key-compaction result for a simple closed, eligible record set is:

| Offset | Key | Value | Eventual result in this example |
| - | - | - | - |
| 0 | User1 | A | Superseded |
| 1 | User2 | B | Superseded |
| 2 | User1 | C | Latest User1 value |
| 3 | User2 | D | Latest User2 value |
| 4 | User3 | E | Latest User3 value |

[kafka-reference:disk-growth-compaction]

Three live keys still require three current values. If every incoming key is new, little is superseded; growing live-key count or larger values can keep storage growing even with a healthy cleaner. Repeated-key traffic is more reclaimable, but active/uneligible data and cleaner work still take space.

Check cleaner availability, I/O, errors, dirty-ratio eligibility, and min/max compaction lag. The active segment is not compacted directly; rolling moves data into eligible segments. A maximum compaction lag helps eligibility but is not a hard wall-clock completion guarantee under insufficient cleaner capacity.

Tombstones can eventually remove key state under their own retention and cleanup rules. They are not an immediate disk erase, and deleting old state or tombstones changes what late snapshot readers can reconstruct.

## 5. Estimate stored bytes, copies, and reserve

For full-history local retention without compaction or earlier size expiry:

`Replicated retained TB ≈ stored MB/s × retention days × 86,400 × RF / 1,000,000`

The ingestion rate here is the effective stored payload **before replication**, with compression already reflected. Decimal MB/TB are used. Do not substitute raw input without accounting for compression, and do not multiply an already-summed replica inventory by RF again.

[kafka-reference:disk-growth-capacity-calculator]

At 100 stored MB/s, seven days, RF3, and ten balanced brokers, retained payload is 181.44 TB. The average is 18.14 TB per broker; daily replica appends are 25.92 TB. Dividing the per-broker payload by 0.7 gives about 25.92 TB nominal disk per broker at the 70% payload target, before additional overhead and failure/recovery reserve.

The model assumes RF can be placed, uniform storage, no tiered storage, and enough sustained cleanup throughput. Cluster averages cannot prove that the fullest broker or an outage/rebuild condition fits.

[kafka-reference:disk-growth-retention-fill]

An initially empty log grows while the retention window fills. At an illustrative replicated rate of 1 TB/day and ideal seven-day expiry, payload approaches 7 TB; without time/size expiry it reaches 14 TB after fourteen days. Real segment cleanup produces steps and overshoot rather than an exact smooth cap.

## 6. Troubleshoot before changing policy

### Step 1: Identify which disks and directories grew

On a Linux broker, use the actual configured storage paths:

```bash
df -h /var/lib/kafka/data
du -sh /var/lib/kafka/data/*
```

Compare filesystem allocation with topic-log sizes. Indexes, temporary cleaner/reassignment files, application logs, other directories, or deleted-but-open files can make filesystem usage differ from a log-payload estimate. Check all relevant volumes and storage errors.

### Step 2: Inventory actual replicas

```bash
kafka-log-dirs.sh \
  --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe
```

Compare local replica sizes, broker distribution, errors, and in-progress/future copies where reported. Summing replica inventories already counts stored copies; multiplying that sum by RF again would overestimate. It is still not a complete filesystem-overhead inventory.

### Step 3: Describe effective topic configuration

```bash
kafka-configs.sh \
  --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --entity-type topics --entity-name orders \
  --describe --all
```

Verify cleanup policy, retention, rolling, compaction, inherited defaults, and any local-versus-total retention settings for tiered topics. These examples describe state; they do not alter a topic, delete data, or run against a Kafka cluster from this page.

### Step 4: Correlate metrics

| Metric or evidence | Purpose |
| - | - |
| BytesInPerSec | Ingress trend; reconcile payload/compression and replication accounting before using it as a disk estimate. |
| MessagesInPerSec | Event rate; a stable count can hide larger messages. |
| Partition Size | Log-payload concentration and growth. |
| NumLogSegments | Segment count and rolling behavior. |
| UnderReplicatedPartitions | Replication health and recovery context. |
| OfflineLogDirectoryCount | Failed or unavailable storage paths. |
| max-compaction-delay-secs | Delayed compaction eligibility/service, with the installed metric definition. |
| max-clean-time-secs | Cleaner processing duration. |
| uncleanable-partitions-count | Partitions that cannot be cleaned. |
| Filesystem usage and free space | Actual capacity pressure, including non-payload files. |

Kafka's log-cleaner documentation specifically identifies the compaction-delay, clean-time, and uncleanable-partition metrics. Confirm metric names, scope, and availability in the deployed version and monitoring exporter.

### Step 5: Inspect logs and recent operations

Look for deletion/permission failures, disk I/O errors, cleaner failures, recent RF or retention changes, new topics, high ingestion, and ongoing reassignment/recovery. Compare cluster-wide growth with one-broker hotspots.

[kafka-reference:disk-growth-diagnosis]

## 7. Apply a remedy that preserves the data contract

| Observed problem | Targeted response |
| - | - |
| Excessive retention | Re-evaluate replay, recovery, compliance, and downstream needs before shortening it. |
| Missing intended retention limits | Configure appropriate time/size bounds for a delete-policy contract. |
| Delayed cleanup | Check effective rolling, retention scheduling, errors, and version-specific eligibility. |
| Ineffective compression | Benchmark suitable LZ4/Zstandard or other supported settings with the actual payload and CPU budget. |
| Cleaner backlog | Resolve errors and test cleaner threads/I/O capacity and eligibility settings. |
| Uneven placement | Plan controlled replica movement with temporary space and bandwidth reserve. |
| Insufficient capacity | Add suitable storage/broker capacity and rebalance; merely adding an empty broker does not move existing data. |
| Long historical replay | Evaluate supported tiered storage or a separate durable archive with explicit retention/recovery semantics. |
| Unused topics | Validate dependencies and retention obligations before a planned removal. |
| Unexpected ingestion | Investigate duplicate production, unnecessary fields, and unplanned producers. |

Changing compression does not instantly rewrite all retained data. Replica movement and compaction need temporary working capacity. Tiered storage can reduce local payload but still needs active/cache/working space and healthy uploads; total retained history remains a separate cost and recovery contract. Kafka requires a supported remote-storage implementation rather than providing every object-store integration out of the box.

**Do not manually delete Kafka partition log or index files from broker disks.** Use supported management and recovery procedures; removing files directly can lose data and invalidate replica state.

## 8. Does consumer lag directly retain topic data?

Ordinary topic delete retention does not wait for every consumer's committed offset:

| Consumer condition | Ordinary topic retention behavior |
| - | - |
| Healthy | Eligible data expires under the configured policy. |
| Slow | The same retention policy still applies. |
| Stopped | The same retention policy still applies. |
| No consumers | The same retention policy still applies. |

A lagging consumer can lose access to expired records. Lag can indirectly motivate an administrator to increase retention, or a separate application to create extra retained outputs, but it is not itself the ordinary topic-deletion trigger. Compaction and tombstone snapshot guarantees also require their own reader/recovery contract.

## 9. Interview-ready answer

I first establish whether disk growth is expected retention-window filling, a cluster-wide increase in stored bytes, a broker placement issue, or failed reclamation. I inspect actual replica sizes and filesystem usage, effective cleanup/retention settings, cleaner health, and recent operations.

Retention is segment-based and scheduled, compaction retains live key state, and replication or reassignment adds copies. I size stored payload and operational reserve separately and choose a remedy that preserves replay and recovery requirements. Consumer reads do not normally cause topic data deletion.
