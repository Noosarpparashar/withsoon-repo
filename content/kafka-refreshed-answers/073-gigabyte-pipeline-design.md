# How would you design a Kafka-based pipeline that handles approximately 1 GB per second?

Design the pipeline from **average and peak byte rates, replication, consumer fan-out, retention, processing capacity, and a stated failure objective**. Then validate the entire path under load and failure. Incoming producer bandwidth alone is insufficient.

This is a separate illustrative scenario from questions 39 and 39.1. It uses no assumed compression benefit, three days of local retention, two full-stream groups, 32 TB per data broker, and the hypothetical capacities below. None are benchmark results from this site.

## 1. Establish requirements and units

| Parameter | Planning assumption |
| - | - |
| Average incoming raw data | 1 GB/s |
| Average event size | 1 decimal kB |
| Average event rate | 1,000,000/s |
| Peak multiplier | 2× |
| Peak incoming raw data | 2 GB/s |
| Replication factor | 3 |
| Local Kafka retention | 3 days |
| Availability zones | 3 |
| Independent full-stream groups | 2 |
| Processing delivery | At least once, with replay-safe business effects where required |
| Resource targets | 70% in this model; validate a suitable operating range |
| Ordering | Per business key |

Use decimal units: 1 kB = 1,000 bytes; 1 GB = 1,000 MB; 1 TB = 1,000,000 MB. One raw GB/s produces:

| Period | Raw data |
| - | - |
| Second | 1 GB |
| Minute | 60 GB |
| Hour | 3.6 TB |
| Day | 86.4 TB |
| 30 days | 2.592 PB |

At RF3, replica log appends correspond to 259.2 TB/day before compression and overhead. A sustained peak doubles retention demand too; the storage baseline assumes a 1 GB/s average over the retention window.

## 2. High-level architecture

[kafka-reference:gigabyte-pipeline-zones]

Producers use durable source progress and retry handling. Kafka buffers events for independently scalable applications. Group A uses Spark Structured Streaming and writes Iceberg tables backed by Parquet files on object storage. Group B needs its own processing and sink capacity. Supporting services include Schema Registry, application-managed quarantine/DLQ, authentication, authorization, encryption, and monitoring.

Use three dedicated KRaft controllers, one in each AZ, separately from the data brokers. Broker and controller counts serve different purposes.

## 3. Calculate partitions

| Capacity assumption | Value |
| - | - |
| Sustainable producer throughput per partition | 5 MB/s raw |
| Sustainable consumer processing throughput per partition | 5 MB/s raw |
| Utilization target | 70% |
| Effective planning budget per partition | 3.5 MB/s raw |

`P_min = max(ceil(2,000 / 3.5), ceil(2,000 / 3.5)) = 572`

Choose an initial **600-partition candidate**, subject to measured skew and processing behavior. This rounding is a planning choice, not a Kafka requirement.

| Metric | Candidate value |
| - | - |
| Logical partitions / leaders | 600 |
| Replication factor | 3 |
| Total replicas, including leaders | 1,800 |
| Average raw rate per partition | About 1.67 MB/s |
| Peak raw rate per partition | About 3.33 MB/s |
| Average events per partition | About 1,667/s |
| Standard-group assigned-member upper bound | 600 for this one topic |

Use a suitable business key, such as account_id, customer_id, order_id, or device_id. A simplified routing model is `positiveHash(serialized_key) % 600`. Stable serialization and routing preserve partition affinity; producer retries and consumer processing must preserve the required order too. High cardinality alone does not prevent hot keys, and multiple producers do not establish event-time order automatically. Adding partitions may change key routing while historical records remain in their original partitions.

## 4. Size brokers from several simultaneous constraints

For two full-stream groups and no compression benefit:

| Payload flow | Average | Peak |
| - | - | - |
| Producer-to-broker ingress | 1 GB/s | 2 GB/s |
| Follower replication transfer | 2 GB/s | 4 GB/s |
| Aggregate replica log appends | 3 GB/s | 6 GB/s |
| Two groups' consumer egress | 2 GB/s | 4 GB/s |
| Broker ingress, including follower receives | 3 GB/s | 6 GB/s |
| Broker egress, including replication sends | 4 GB/s | 8 GB/s |

These are modeled payload transfers and log appends, not fsync counts or exact physical-device I/O. Page cache, physical reads, metadata, and background work change actual storage behavior.

Assume representative concurrent tests establish 400 MB/s of replica log appends and 500 MB/s in each network direction per broker. At 70%, the budgets are 280 MB/s for appends and 350 MB/s for each network direction.

[kafka-reference:gigabyte-pipeline-bounds]

The largest active throughput bound is 23 brokers. To retain that capacity after losing one-third of evenly placed brokers: `ceil(23 / (2/3)) = 35`, rounded to a three-AZ candidate of 36. Twenty-four survivors have a modeled 8.4 GB/s egress budget versus 8 GB/s peak demand. That narrow allowance still needs failure testing and separate recovery capacity.

The zone calculation conservatively preserves full-RF traffic. Actual missing-replica traffic differs during an outage. It does not model additional catch-up or rebuilding traffic.

| Hardware component | Illustrative per-broker starting point |
| - | - |
| CPU | 16–32 vCPUs |
| RAM | 64–128 GB |
| JVM heap | 6–8 GB as a workload-tested starting point |
| Local storage | 32 TB nominal usable SSD capacity before the 70% operating target |
| NIC | 25 Gbps; validate effective payload throughput in each direction |
| OS | Linux |
| Controllers | Separate dedicated quorum |
| Placement | 12 data brokers per AZ |

With 36 brokers, ideal averages are 16.67 leaders and 50 replicas per broker; leaders are integer assignments, so a balanced placement uses 16 or 17. Averages do not establish traffic balance. Validate CPU, TLS, cache misses, mixed physical disk reads/writes, controller load, and other topics.

## 5. Size retention separately from peak throughput

| Storage quantity | Calculation | Result |
| - | - | - |
| Three days of logical input | 1,000 MB/s × 86,400 × 3 | 259.2 TB |
| RF3 retained copies | 259.2 × 3 | 777.6 TB |
| Provisioned disk at 70% | 777.6 / 0.7 | About 1,110.86 TB |
| Storage-only brokers | ceil(1,110.86 / 32) | 35 |
| Three-AZ candidate | 36 × 32 TB | 1,152 TB |

Healthy payload utilization is 67.5%, before indexes, segment granularity, extra topics, and transient overhead. Include those separately.

[kafka-reference:gigabyte-pipeline-calculator]

The calculator keeps raw processing throughput separate from the measured compression assumption for stored and wire payload. It does not demonstrate end-to-end performance or size every processing resource.

**AZ-loss storage limitation:** 24 surviving brokers provide 768 TB, which cannot hold all 777.6 TB of retained RF3 data. With one copy per AZ, the surviving two-copy payload is about 518.4 TB, but fault tolerance is reduced. The 36-broker candidate supports the stated healthy-retention and ongoing-throughput model; it does not prove full-RF rebuilding during an outage.

If the requirement is to hold all configured copies on surviving disks at the same 70% target, the disk-only bound is at least 54 initially balanced brokers: 36 survivors × 32 TB = 1,152 TB. Recovery I/O and restoring three independent failure domains still require a separate plan, such as replacement capacity in another domain. More disk alone does not restore a missing AZ.

For costs, evaluate shorter local retention with a separate durable archive, or Kafka tiered storage with a supported RemoteStorageManager implementation. Kafka does not bundle a production remote-storage implementation. Local retention, total Kafka replay retention, and independent archive retention are separate decisions.

## 6. Producer design and optimization

Assume a centralized ingestion producer instance sustains 40 MB/s raw in representative tests. Its 70% budget is 28 MB/s.

`Minimum active producers at peak = ceil(2,000 / 28) = 72`

80 instances are a healthy-cluster allowance, but after the worst balanced AZ loss only 53 remain, insufficient at that budget. A three-AZ candidate is **108 producers, 36 per AZ**, leaving 72 after one AZ loss. Durable source buffers, retries, source offsets, and recovery capacity are still required. This is an ingestion-service example, not a fixed Kafka client-count requirement.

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

| Configuration | Purpose |
| - | - |
| acks=all | Require acknowledgement by the current ISR under the configured durability rules |
| enable.idempotence=true | Prevent duplicates caused by supported producer retries |
| compression.type | Reduce stored and network payload if the measured ratio justifies the CPU cost |
| batch.size | Allow per-partition batching; the byte value is a starting point |
| linger.ms | Permit a batching delay, subject to latency requirements |
| buffer.memory | Bound producer buffering; it is not a durable outage buffer |

Benchmark LZ4 and Zstandard with the actual data. The baseline budgets assume no compression benefit even though the example enables LZ4; replace the 1:1 sizing assumption only after measurement. Idempotence does not deduplicate application-generated duplicate events or arbitrary writes to external systems.

## 7. Topic and broker configuration

Create the main topic explicitly rather than relying on broker defaults:

```bash
kafka-topics.sh --bootstrap-server kafka-bootstrap:9092 \
  --create --topic transaction-events \
  --partitions 600 --replication-factor 3
```

Example topic overrides:

```properties
min.insync.replicas=2
retention.ms=259200000
segment.bytes=1073741824
cleanup.policy=delete
unclean.leader.election.enable=false
```

Example broker defaults and starting thread counts:

```properties
default.replication.factor=3
auto.create.topics.enable=false
num.partitions=600
num.network.threads=8
num.io.threads=16
num.replica.fetchers=4
```

Per-broker placement fragment, with a different AZ value on the appropriate brokers:

```properties
broker.rack=az-a
```

These are partial configuration examples, not complete KRaft, listener, security, or deployment files. Defaults do not resize existing topics; internal topics have their own replication settings. Verify effective overrides and actual replica placement.

With RF3, min.insync.replicas=2, acks=all, and initially healthy rack-aware replicas, losing one replica can leave writes available. Acks=all waits for the current ISR, not merely two acknowledgements when all three are in sync. Falling below the required ISR rejects writes; the controller quorum and serving brokers must remain available.

## 8. Consumer and Spark processing capacity

At an assumed 5 MB/s raw per processing slot and a 70% budget:

`Minimum active slots = ceil(2,000 / 3.5) = 572`

600 concurrent slots are a healthy-cluster candidate. They leave only 400 after an evenly distributed AZ loss, below the modeled peak requirement. For the same outage objective, use a **900-slot candidate**, leaving 600. For group A:

| Resource | Healthy AZ-aware candidate | After one AZ loss |
| - | - | - |
| Kafka input partitions | 600 | 600 logical partitions, with new leaders as needed |
| Spark executors | 225 total, 75 per AZ | 150 |
| Cores per executor | 4 | 4 |
| Total executor cores / modeled slots | 900 | 600 |
| Executor heap | 16 GB | 16 GB |
| Total executor heap | 3,600 GB | 2,400 GB |
| Checkpoints | Durable object storage, one location per query | Recover compatible query state/progress |
| Output | Iceberg tables backed by Parquet | Replay-safe sink commits |

Assume one core per task and enough available resources. Extra healthy slots do not create more than the default 600 Kafka input tasks per micro-batch; they provide the illustrated outage reserve or serve other stages. Stateful joins, shuffles, task waves, skew, overhead memory, and actual sink behavior must be measured. Group B is separately sized; these executor counts are not the total for both groups.

Use durable checkpoints, controlled Kafka admission with maxOffsetsPerTrigger, supported event-time/watermark cleanup where needed, schema validation, explicit quarantine, and replay-safe sink writes. Spark's Kafka recovery uses its checkpoint rather than Kafka group offset commits. Rate limits control batch volume and are not automatic DStream-style backpressure.

Manage Iceberg file sizes and compaction, monitor state and lag, and scale only within tested deployment and checkpoint constraints. Iceberg is a table format; Parquet is an underlying file format. Transactions must include replay protection when duplicate effects matter.

## 9. Network bandwidth planning

| Logical transfer | Average | Peak |
| - | - | - |
| Producer ingress | 8 Gbps | 16 Gbps |
| Follower replication | 16 Gbps | 32 Gbps |
| Consumer group A | 8 Gbps | 16 Gbps |
| Consumer group B | 8 Gbps | 16 Gbps |
| Sum, counting each transfer once | 40 Gbps | 80 Gbps |

[kafka-reference:gigabyte-pipeline-network]

Replication appears on both a sending broker and a receiving broker. Therefore peak aggregate broker NIC ingress is 48 Gbps and egress is 64 Gbps; their sum is 112 Gbps, not the 80 Gbps logical-transfer sum. Size directions independently, plus protocol/TLS overhead, replay, catch-up, reassignment, cross-AZ charges, and fabric limits.

## 10. Failure behavior and regional recovery

[kafka-reference:gigabyte-pipeline-failure-capacity]

| Failure | Handling and conditions |
| - | - |
| Producer instance | Restart and retry from durable source progress; deduplicate where necessary |
| Partition leader broker | Controller selects a safely eligible replica; clients refresh metadata |
| One AZ | Healthy replicas, surviving controller quorum, and sufficient capacity at every layer |
| Consumer process | Reassignment or compatible checkpoint recovery |
| Downstream sink | Bounded retries and Kafka backlog, subject to retention and storage |
| Invalid record | Application quarantine/DLQ with source metadata and safe reprocessing |
| Network path | Retries and bounded buffering; delivery can fail after timeout |
| Disk | Replica recovery with space, bandwidth, and failure-domain planning |
| Region | Separate regional cluster and asynchronous replication with explicit RPO/RTO |

MirrorMaker 2 or equivalent replication is not a zero-RPO or transparent cross-region exactly-once guarantee. Test topic availability, offset translation, schema dependencies, application failover, and reconciliation.

## 11. Consumer lag and recovery

[kafka-reference:gigabyte-pipeline-backlog]

At 1,000 MB/s input and 800 MB/s consumption, lag grows by 200 MB/s, reaching 720 GB in one hour. At 1,500 MB/s consumption, the net recovery rate is 500 MB/s, clearing it in 1,440 seconds, or 24 minutes, while input continues. Constant rates are assumed.

Retention must cover the oldest unprocessed data through the outage and recovery period. Matching input throughput only stops further lag growth; draining backlog requires spare processing capacity.

## 12. Monitor and alert across the pipeline

| Metric | Illustrative alert, to tune to the SLA |
| - | - |
| Under-replicated partitions | Sustained nonzero value |
| Offline partitions | Any unavailable partition |
| Under-min-ISR partitions | Any affected partition |
| Broker CPU | Sustained above 75% |
| Local disk usage | Above the chosen 70% operating target |
| Network utilization | Sustained above the measured budget |
| Producer error rate | Above 0.1%, with timeout and retry context |
| Lag age | Exceeds the recovery or freshness SLA |
| Partition throughput skew | Above 2× average as an investigation trigger |
| Request-handler idle percentage | Below 20% as an investigation trigger |
| ISR shrink rate | Abnormally high |
| End-to-end event latency | Exceeds the SLA |

Use Prometheus/Grafana or equivalent monitoring and centralized logs. Correlate Kafka offsets with successfully completed Spark progress and sink commits. Prioritize lag age and bytes as well as event counts; conventional group lag alone does not describe Spark progress.

## 13. Load and failure tests

Use kafka-producer-perf-test.sh and kafka-consumer-perf-test.sh for appropriate baselines, then run the actual end-to-end application. Validate sustained 1 GB/s, 2 GB/s peaks, broker and AZ failures, skew, rebalances, historical replay, sink outages, recovery I/O, and storage pressure. Test simultaneous contention, not isolated component maxima.

These examples do not run a benchmark or deploy a Kafka cluster. The final design is acceptable only if measured throughput, latency, correctness, and recovery satisfy the chosen SLA.

## 14. Candidate capacity summary

| Component | Illustrative candidate |
| - | - |
| Raw input | 1 GB/s average, 2 GB/s peak |
| Average events | 1,000,000/s at 1 decimal kB |
| Kafka partitions | 600; modeled minimum 572 |
| Data brokers | 36, 12 per AZ |
| KRaft controllers | 3 dedicated, one per AZ |
| Replication / total replicas | RF3 / 1,800 replicas |
| Central ingestion producers | 108 total, 72 after one AZ loss |
| Full-stream groups | 2, independently provisioned |
| Spark group A executors | 225 total, 150 after one AZ loss |
| Spark group A cores | 900 total, 600 after one AZ loss |
| Data-broker RAM / NIC | 64–128 GB / 25 Gbps starting points |
| Local disk | 32 TB per broker, 1,152 TB total |
| Local retention | 3 days at the stated average |
| Separate archive | Object storage, independently retained |
| Delivery | At least once; replay-safe effects where required |
| Limitation | Full-RF outage rebuild and replacement-domain capacity need a separate plan |

## 15. Interview-ready answer

I start with average and peak raw bytes, event size, replication, fan-out, retention, and failure requirements. At 1 GB/s average, RF3, and three days' retention, replicated payload is 777.6 TB before reserve. The assumed peak budgets lead to a 600-partition, 36-broker candidate across three AZs.

I size producers and processing for the same failure objective: this example uses 108 ingestion producers and 900 Spark slots for group A, leaving 72 producers and 600 slots after an AZ loss. I also plan durable checkpoints, replay-safe sinks, schema validation, security, and quarantine.

Finally, I validate the whole system under peak traffic and failure. Ongoing throughput capacity is different from full replica-rebuild capacity; the storage and replacement failure-domain plan must be explicit.
