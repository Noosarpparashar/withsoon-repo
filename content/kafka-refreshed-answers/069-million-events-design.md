# How would you design Kafka to handle one million events per second?

**Translate event rate into bytes, benchmark the complete workload, and size partitions, brokers, storage, network, and consumers for the required failure conditions.** One million small events and one million large events are very different systems.

The following is an illustrative design, not measured capacity or a production recommendation for a particular machine type. All decimal units use 1 kB = 1,000 bytes, 1 MB = 1,000,000 bytes, and 1 TB = 1,000,000 MB.

## 1. Establish requirements

| Parameter | Example assumption |
| - | - |
| Incoming events | 1,000,000/second |
| Average event size | 1,000 bytes before modeled compression |
| Replication factor | 3 |
| Total retention | 7 days |
| Availability zones | 3 |
| Resource utilization target | 60–70%, depending on the resource |
| Delivery requirement | At-least-once with replay-safe downstream effects |
| Ordering | Per business key |
| Availability | 99.99% target to validate, not a consequence of the node count |

Also establish event-size distribution, peaks and duration, consumer fan-out, p99 latency, schema/serialization overhead, RPO/RTO, replay requirements, security, and downstream capacity. Measure actual encoded, compressed, and wire bytes separately.

## 2. Throughput, replication, and storage

### Raw logical data rate

1,000,000 events/s × 1,000 bytes/event = 1,000 MB/s = 1 GB/s.

| Metric | Example volume |
| - | - |
| Events per second | 1 million |
| Events per minute | 60 million |
| Events per hour | 3.6 billion |
| Events per day | 86.4 billion |
| Raw data per second | 1 GB |
| Raw data per hour | 3.6 TB |
| Raw data per day | 86.4 TB |
| Raw data over 7 days | 604.8 TB |

Before compression, RF3 implies approximately 1 GB/s producer ingress, 2 GB/s follower replication transfer, and 3 GB/s aggregate replica log appends. Consumer traffic is additional. Log-byte estimates are not individual fsync operations or a complete physical-device I/O model.

### Compression and retained data

Seven-day raw replicated data is 604.8 × 3 = 1,814.4 TB. If an effective 3:1 compression ratio is achieved and preserved in the stored batches, retained replica data is about 604.8 TB. At 70% disk utilization, its provisioned local-disk budget is 604.8 / 0.7 = 864 TB.

That estimate excludes indexes, segment/record overhead not included in the input size, metadata, compaction work, reassignment, recovery, and filesystem reserve. Compression must be measured; choosing LZ4 does not guarantee 3:1 compression.

Keep the models separate: the example uses compressed storage/network estimates but deliberately retains a conservative uncompressed write-rate budget for broker sizing. Do not present 3 GB/s and 1 GB/s as the same physical write measurement.

## 3. Illustrative architecture

[kafka-reference:million-events-zone-architecture]

The baseline uses 45 data brokers, three dedicated KRaft controllers, three zones, and 600 logical input partitions. These are candidate design values to test, not universal Kafka limits.

## 4. Partition count and keys

Suppose representative tests establish the following planning inputs. The numbers below are hypothetical, not results measured for this site:

| Planning input | Value |
| - | - |
| Comparable producer throughput per partition | 10 raw-equivalent MB/s |
| Durable consumer processing per task | 2,500 events/s |
| Required raw producer throughput | 1,000 MB/s |
| Required processing rate per full-stream group | 1,000,000 events/s |

Producer bound = ceil(1,000 / 10) = 100 partitions. Consumer bound = ceil(1,000,000 / 2,500) = 400 processing partitions/tasks in this simple standard-group model. Start from the larger bound and add a 50% margin: max(100, 400) × 1.5 = 600.

| Metric | Baseline |
| - | - |
| Logical input partitions | 600 |
| Replication factor | 3 |
| Partition replicas | 1,800 |
| Average events per partition | About 1,667/s |
| Average raw bytes per partition | About 1.67 MB/s |
| Standard-group active consumer bound for this complete input | At most 600, subject to subscriptions and assignment |

The total assumes contributing topics and keys can distribute load, and that each full-stream group subscribes to that input. Aggregate spare partitions elsewhere do not fix one hot topic or key. Consumer task capacity must include the actual processing and sink work.

| Use case | Candidate business key |
| - | - |
| Banking transactions | account_id |
| E-commerce order lifecycle | order_id |
| Driver events | driver_id |
| IoT telemetry | device_id |
| CDC | Source primary key |
| User activity | user_id |

Choose a key matching the ordering boundary and measured distribution. High cardinality alone does not prevent a hot key. Increasing partitions can change key routing, so plan expansion and ordering rather than treating it as a harmless tuning switch.

## 5. Broker sizing from several constraints

[kafka-reference:million-events-sizing-bounds]

Assume a broker's representative write-rate planning value is 150 MB/s. At 70% utilization, budget 105 MB/s. Using the conservative 3,000 MB/s raw replica-write model gives ceil(3,000 / 105) = 29 active broker equivalents.

Reserve capacity for losing one of three equally populated zones: ceil(29 / (2/3)) = 44. Round to equal zone populations: 45 brokers, 15 per zone. CPU, network, hot keys, read load, and recovery can require more.

Independently check disk capacity: ceil(864 TB / 24 TB) = 36 brokers for the compressed local-retention budget. The larger write/failure-domain bound selects 45 in this example, providing 45 × 24 = 1,080 TB of nominal disk.

| Resource | Candidate per-broker planning profile |
| - | - |
| CPU | 16–32 vCPUs; benchmark the actual instance |
| Memory | 64–128 GB with appropriate JVM and page-cache planning |
| Nominal disk capacity | 24 decimal TB |
| Storage performance | Benchmark sustained workload and failure/rebuild traffic |
| Network | Evaluate 10–25 Gbps class hardware against actual limits |
| Average leaders | About 13–14 for 600 evenly distributed leaders |
| Average replicas | 40 for 1,800 evenly distributed replicas |

The suggested machine profile does not prove the 150 MB/s rate. Check volume throughput/IOPS caps, NIC limits, cross-zone traffic, page cache, TLS, compression CPU, request mix, and skew. With weaker compression, storage may become the binding constraint instead.

## 6. Consumer fan-out and directional traffic

[kafka-reference:million-events-network-fanout]

With three independent groups reading the complete stream, uncompressed consumer payload transfer totals 3 GB/s. Cluster-wide broker ingress is about 1 + 2 = 3 GB/s, while egress is about 2 + 3 = 5 GB/s. Follower transfers appear on both ingress and egress because they cross broker interfaces; do not count that as two distinct copies of application data.

If effective 3:1 compression is preserved across these data paths, the corresponding estimates are about 1 GB/s broker ingress and 1.67 GB/s egress. Include protocol overhead, retransmissions, remote reads, recovery, and compression changes separately. Consumer application decoding still handles logical records, and fetched bytes are not necessarily physical disk reads.

## 7. Producer optimization

For an already secured deployment, an illustrative Java producer tuning fragment is:

```properties
acks=all
enable.idempotence=true
compression.type=lz4
batch.size=131072
linger.ms=10
buffer.memory=134217728
max.in.flight.requests.per.connection=5
retries=2147483647
delivery.timeout.ms=120000
request.timeout.ms=30000
```

| Setting or practice | Purpose |
| - | - |
| acks=all | Acknowledge according to current ISR and durability policy |
| enable.idempotence=true | Protect supported producer retries against duplicate log entries |
| compression.type=lz4 | Candidate codec to benchmark for ratio, CPU, and latency |
| batch.size=131072 | 128 KiB per-partition batch allocation target |
| linger.ms=10 | Allow batching delay subject to the latency budget |
| buffer.memory=134217728 | 128 MiB record-buffer budget, not total process memory |
| Asynchronous sends | Avoid waiting for each send while handling completion and errors |

Bound application buffering, observe delivery callbacks, and handle final failures. Large retries do not override delivery timeout or make upstream data durable. Producer idempotence does not deduplicate deliberate application resends or downstream business effects.

If a tested producer instance sustains 10,000 events/s, 100 instances cover the average offered load and 150 provide a 50% margin. That does not prove those same instances can emit a two-million-event burst. Measure the deployed application and source buffering too.

## 8. Broker durability and placement

These are example broker defaults, not a complete server configuration:

```properties
default.replication.factor=3
min.insync.replicas=2
unclean.leader.election.enable=false
auto.create.topics.enable=false
log.retention.hours=168
log.segment.bytes=1073741824
```

Configure each broker with its actual zone label, for example on a zone-1 broker:

```properties
broker.rack=az-1
```

Use az-2 and az-3 for brokers in those zones, and verify replica placement. A label alone does not move infrastructure into a failure domain. Explicitly create intended topics with RF3 and inspect effective topic settings; broker defaults do not rewrite existing topic replication or overrides.

| Control | Intended role |
| - | - |
| Replication factor 3 | Three eligible broker copies per partition |
| Minimum ISR 2 | Reject acks=all writes when the required ISR is unavailable |
| Unclean election disabled | Avoid deliberately selecting an unsafe out-of-sync leader |
| Auto creation disabled | Route topic provisioning through governed administration |
| Rack-aware assignment | Spread replicas across available failure domains |
| Retention target 168 hours | Configure the intended history with sufficient storage and no conflicting limits |

Three controllers across three zones can retain a majority after one zone fails, if initially healthy and reachable. Keep controller quorum requirements separate from partition ISR requirements. Secure client, replication, and controller paths and apply appropriate quotas.

## 9. Consumer capacity and safe progress

At a measured 2,500 events/s per task, a full-stream group needs 400 processing-task equivalents for average traffic. A 50% margin gives 600, or 1.5 million events/s in this simplified model. Three full-stream groups each need their own processing and destination capacity.

A custom consumer might test:

```properties
enable.auto.commit=false
fetch.min.bytes=1048576
fetch.max.wait.ms=100
max.partition.fetch.bytes=4194304
fetch.max.bytes=52428800
max.poll.records=2000
```

Fetch settings trade batching and latency; max.poll.records limits poll delivery, not cached fetch bytes. Match processing time to the poll interval, keep queues bounded, and use pause/resume without stopping necessary polling. Commit safe per-partition progress after corresponding durable work, with replay-safe sink handling.

For Spark Structured Streaming, manage ingestion through supported source controls such as maxOffsetsPerTrigger and recover progress from its checkpoint. Do not substitute a custom consumer's offset-commit policy for Spark's checkpoint/sink protocol.

## 10. Traffic spikes and backlog recovery

[kafka-reference:million-events-burst-recovery]

The burst illustration assumes Kafka and producers can actually accept two million events/s while consumers durably process 1.5 million/s. For ten minutes, backlog grows by 500,000 × 600 = 300 million events. Once input returns to one million/s, the same spare 500,000/s clears it in another ten minutes, if those rates persist and input remains available.

This is a separate peak scenario, not a capacity promise from the baseline. At two million events/s, the conservative RF3 write model becomes 6,000 MB/s. The healthy 45-broker example budgets 45 × 105 = 4,725 MB/s under that model, so peak admission needs further validation, more capacity, or upstream rate control. A simultaneous zone loss is more demanding.

Use Kafka buffering within storage/retention limits, quotas, bounded queues, consumer flow control, tested autoscaling, and durable retry/quarantine policies. Dropping or committing unfinished work is not backpressure. Rate limits protect the pipeline but do not create processing capacity.

## 11. Fault tolerance

| Failure | Recovery design |
| - | - |
| Producer failure | Durable source buffering, retry policy, and delivery-error handling |
| Broker failure | Safe leader recovery and sufficient surviving capacity |
| Zone failure | Validated rack placement, healthy ISR, controller quorum, and remaining capacity |
| Consumer failure | Progress recovery/rebalancing plus replay-safe effects |
| Duplicate input/effects | Stable identity and appropriate idempotency/deduplication |
| Destination outage | Bounded retries, backpressure, and retained input |
| Invalid records | Durable quarantine with diagnostic metadata and recovery |
| Regional outage | Tested secondary-region replication and explicit RPO/RTO |
| Accidental deletion | Independent archive/backup and verified reconstruction |

Losing one zone leaves 30 of 45 data brokers. RF3 with a healthy copy in each zone can leave two ISR members, permitting acks=all writes with min.insync.replicas=2, provided quorum, leadership, and capacity remain healthy.

That is reduced redundancy. Restoring a third independent failure-domain copy requires the zone's recovery or another suitable domain and enough rebuild headroom. Do not assume the 70% normal disk budget also covers rebuilding all copies onto only the surviving disks.

## 12. Local tiers and an independent archive

[kafka-reference:million-events-storage-tiers]

At the same input, RF3, 3:1 compression, and 70% disk target, seven days of local data budget 864 TB; one day budgets about 123.43 TB. That is an 85.7% reduction in this local-retention estimate, not an 85.7% reduction in total infrastructure cost or required broker count.

Kafka tiered storage needs a suitable implementation, local/total retention policy, object-store controls, and tested remote reads. Seven-day total retention includes the hot interval; it is not seven remote days plus one local day by definition. Remote object durability and physical copies need a separate model from RF3 local replicas.

An independent archival consumer can retain raw events, schemas, and provenance in S3 or build appropriate Iceberg history for analytics. A mutable current-state table is not automatically a complete event archive, and reading an archive is not the same as resuming original Kafka offsets. Test lifecycle deletion, recovery coverage, access controls, and replay.

## 13. Monitoring

| Metric | Illustrative alert condition |
| - | - |
| CPU | Above 70% sustained, interpreted with workload limits |
| Disk usage | Approaching the planned budget, with growth and time-to-full |
| Network | Sustained pressure near the validated interface limit |
| Under-replicated partitions | Above zero sustained |
| Offline partitions | Above zero |
| Under-minimum ISR partitions | Above zero |
| Producer errors | Above the defined delivery-error budget; 0.1% is only an example |
| Producer p99 latency | Above the application SLA |
| Consumer backlog/age | Beyond the recovery or retention/SLA budget |
| Backlog growth | Sustained growth without adequate catch-up capacity |
| Partition skew | Material imbalance against expected distribution |
| Request-handler idle time | Low sustained spare capacity; validate an example 20% threshold |
| KRaft health | Unhealthy quorum, voters, or metadata progress |

Correlate broker, client, source, and sink observations. Configure alert routing and test failure detection; the sample thresholds are not universal Kafka recommendations.

## 14. Capacity calculator

[kafka-reference:million-events-capacity-calculator]

The calculator uses the stated model, not live measurements. It takes the larger of the conservative write/zone estimate and compressed local-storage estimate, rounds data brokers to equal three-zone groups, and retains a minimum three-broker layout. It does not model every bottleneck or automatically validate availability.

## 15. Validate with representative tests

Use suitable Kafka performance tools or OpenMessaging Benchmark together with the real producer, consumer, and sink applications. Synthetic producer-only results are insufficient.

| Test | Evidence required |
| - | - |
| Sustained one million events/s | Stable end-to-end throughput and latency under the defined durability policy |
| 1.5-million-event offered peak | Capacity or explicit throttling behavior within the agreed SLA |
| Two-million-event burst | Validated admission/buffering rather than an assumed acceptance rate |
| Single broker failure | Verified acknowledged-data and availability behavior under tested settings |
| Zone failure | Actual replica/quorum survival and remaining service capacity |
| Consumer restart | Correct progress recovery and duplicate-effect handling |
| 24-hour endurance | No progressive resource exhaustion or unexplained backlog |
| Historical replay | Controlled impact on live workloads and correct output |
| Skewed keys | Identified hot partitions and an acceptable mitigation |
| Concurrent production/consumption | Stable fan-out, replication, and destination behavior |

## 16. Baseline design summary

| Component | Illustrative value |
| - | - |
| Incoming events | One million/s |
| Daily events | 86.4 billion |
| Raw ingestion | 1 GB/s |
| Raw daily bytes | 86.4 TB |
| Data brokers | 45 candidate brokers |
| Dedicated KRaft controllers | 3 |
| Logical input partitions | 600 |
| Partition replicas | 1,800 |
| Zones | 3 |
| Replication factor | 3 |
| Minimum ISR | 2 |
| Producer instances | 150 at the assumed measured per-instance rate |
| Consumer task capacity | Up to 600 per full-stream standard group in this model |
| Nominal allocated broker disk | 1,080 TB = 1.08 decimal PB |
| One-day local-retention alternative | About 123.43 TB local-disk budget; other constraints still apply |

## 17. Interview-ready answer

I first translate event rate into bytes and define ordering, latency, fan-out, durability, retention, and failure requirements. With the example's 1,000-byte events, one million events/s means one raw GB/s.

Using hypothetical benchmark inputs, I start with 600 partitions and a 45-broker, three-zone candidate, plus three dedicated controllers. I separately model compressed storage and network, conservative replica-write capacity, consumer/sink throughput, skew, and recovery headroom.

I then validate batching, compression, idempotent production, rack placement, progress recovery, backpressure, and archival/tiering behavior through sustained and failure tests. The broker count is an output of those assumptions and measurements, not a fixed Kafka requirement for one million events/s.
