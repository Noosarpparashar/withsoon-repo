# How would you size partitions, brokers, replication, producers, consumers, storage, and network capacity?

**Size each resource from comparable workload measurements, then validate the combined system at peak load and under failure.** Event rate alone is insufficient: bytes, compression, retention, fan-out, key distribution, recovery, and processing costs all matter.

This is a separate illustrative scenario from question 39: it assumes 2:1 compression, different hardware, and peak-based sizing. Its 36-broker candidate does not contradict the previous scenario's different assumptions. None of the example benchmark capacities below were measured for this site.

## 1. Workload assumptions

| Parameter | Example assumption |
| - | - |
| Average events | 1,000,000/s |
| Peak events | 2,000,000/s |
| Average raw event size | 1,000 bytes |
| Replication factor | 3 |
| Effective compression | 2:1, to be verified |
| Retention | 7 days |
| Full-stream consumer groups | 3 |
| Availability zones | 3 |
| Utilization target | 70% for the modeled resources |
| Failure objective | Continue service after one zone fails, subject to tested conditions |

Use decimal units: 1 kB = 1,000 bytes, 1 MB = 1,000,000 bytes, and 1 TB = 1,000,000 MB. Distinguish payload size from encoded records, compressed batches, and actual wire bytes.

## 2. Average versus peak byte rates

Average raw ingestion is 1 GB/s; peak raw ingestion is 2 GB/s. If the assumed compression is achieved and preserved across the modeled paths:

| Metric | Average | Peak |
| - | - | - |
| Raw ingestion | 1,000 MB/s | 2,000 MB/s |
| Compressed producer data | 500 MB/s | 1,000 MB/s |
| RF3 replica log appends | 1,500 MB/s | 3,000 MB/s |
| Follower replication transfer | 1,000 MB/s | 2,000 MB/s |
| Three full-stream groups | 1,500 MB/s | 3,000 MB/s |

Peak traffic drives the throughput test; sustained average traffic drives this retention estimate. A long-lived peak changes the storage calculation too. Include protocol, indexes, metadata, retries, compaction, and recovery separately. Log appends are not a count of fsync operations.

## 3. Candidate architecture

[kafka-reference:peak-sizing-zone-layout]

The candidate uses 36 data brokers, three dedicated controllers, 90 producer workers, and 450 processing workers per full-stream standard group. For the balanced assignment example below, use 600 partitions rather than the draft's 540.

## 4. Partition sizing

| Hypothetical measured capacity | Value |
| - | - |
| Compressed append throughput per partition | 5 MB/s |
| Consumer processing including its sink | 10,000 events/s per worker |
| Target utilization | 70% |

The write bound is ceil(1,000 / (5 × 0.7)) = 286 partitions. This numerator and the 5 MB/s benchmark both use compressed append bytes. A benchmark expressed in raw bytes would require the raw peak numerator instead.

The processing bound is ceil(2,000,000 / (10,000 × 0.7)) = 286 worker equivalents. Take the larger bound, then consider growth, subscriptions, assignment granularity, and hot keys. The number 286 is a lower bound under these assumptions, not the final topology.

[kafka-reference:peak-sizing-partition-assignment]

**Why adjust 540 to 600?** After a zone failure, the planned 450 workers leave 300 survivors per group. With 540 equal-rate partitions, a two-partition worker receives about 7,407 events/s at peak, exceeding the 7,000 events/s target. Some two-partition workers also exist with all 450 workers healthy.

With 600 equal-rate partitions and 300 survivors, each can handle two partitions at about 6,667 events/s. This fits the simplified target. It still requires balanced assignment and uniform load; multiple topics, incompatible subscriptions, or key skew can invalidate that model.

| Partition metric | Balanced candidate |
| - | - |
| Logical partitions | 600 |
| Replication factor | 3 |
| Partition replicas | 1,800 |
| Average events per partition | About 1,667/s |
| Peak events per partition | About 3,333/s |
| Peak compressed bytes per partition | About 1.67 MB/s |

Use keys matching business ordering and measured distribution. More partitions can increase overhead and alter key routing; they are not an unlimited performance improvement.

## 5. Replication and durability

Example broker defaults, for topics explicitly created with RF3:

```properties
default.replication.factor=3
min.insync.replicas=2
unclean.leader.election.enable=false
```

Producer durability settings:

```properties
acks=all
enable.idempotence=true
```

acks=all waits according to the current ISR and the minimum-ISR policy, not simply a fixed two acknowledgements. Three healthy ISR members and two surviving ISR members are different cases. Writes are rejected when the required ISR is unavailable.

Verify effective topic overrides, actual rack-aware replica placement, internal identities, and controller quorum. Broker defaults do not change existing replication assignments. Continued service after a zone failure is conditional on safe leadership, healthy copies, available quorum, and remaining capacity.

## 6. Broker throughput bounds

| Resource | Hypothetical per-broker capacity | Budget at 70% |
| - | - | - |
| Replica log writes | 250 MB/s | 175 MB/s |
| Mixed physical disk reads/writes | 500 MB/s | 350 MB/s |
| Network ingress | 300 MB/s | 210 MB/s |
| Network egress | 400 MB/s | 280 MB/s |
| Nominal disk | 40 TB | 28 TB retained-data budget |

[kafka-reference:peak-sizing-resource-bounds]

At peak, the replica-write bound is ceil(3,000 / 175) = 18 brokers. Ingress is 1,000 + 2,000 = 3,000 MB/s, giving ceil(3,000 / 210) = 15. Egress is 2,000 + 3,000 = 5,000 MB/s, giving ceil(5,000 / 280) = 18.

Using the largest of those bounds, ceil(18 / (2/3)) = 27 brokers preserves the modeled aggregate throughput budget after one of three equal zones is lost. This deliberately holds aggregate traffic constant, although actual replication and recovery traffic will change.

The mixed-disk row is an additional test requirement, not a capacity calculation completed by the three bounds above. Fetch bytes can come from page cache or disk; do not equate all network output with physical disk reads. Benchmark cache misses, replay, compaction, rebuilds, CPU, and memory before finalizing the count. The calculator reports only its stated modeled constraints.

## 7. Storage sizing and selected broker count

At average traffic:

- Raw daily data: 1 GB/s × 86,400 = 86.4 TB.
- After 2:1 compression: 43.2 TB/day.
- Seven days, one logical copy: 302.4 TB.
- RF3 retained replica data: 907.2 TB.
- Provisioned disk budget at 70%: 907.2 / 0.7 = 1,296 TB.

The storage bound is ceil(1,296 / 40) = 33 brokers. **33 already divides evenly across three zones.** Selecting 36 adds one broker per zone as an explicit example operating margin; it is not mathematically required merely to balance zones.

Take the larger modeled throughput/storage requirement, balance it across zones, then apply the chosen additional margin. Here that yields 36 brokers and 1,440 TB of nominal disk, with about 63% occupied by the idealized retained data before excluded overhead.

| Candidate resource | Per broker | Cluster total |
| - | - | - |
| Data brokers | — | 36 |
| vCPU | 16, subject to workload tests | 576 |
| Memory | 64 GB | 2,304 GB |
| Nominal SSD capacity | 40 TB | 1,440 TB |
| NIC | 10 Gbps class, validate actual limits | 360 Gbps nominal sum |
| Average partition leaders | About 16–17 | 600 |
| Average partition replicas | 50 | 1,800 |

The nominal NIC sum is not usable fabric bandwidth or a guarantee for any one broker. Likewise, vCPU and RAM counts do not establish the example throughput capacities. Tiered storage can change local retention economics, but needs its own implementation, policies, and remote-read tests.

## 8. Producer workers

Assume 50,000 events/s is a representative per-worker maximum and budget 35,000 at 70%. The peak requires ceil(2,000,000 / 35,000) = 58 active worker equivalents.

For this example, round the desired survivors to 60, then distribute 90 across three zones. Losing one zone leaves 60, with a modeled target capacity of 2.1 million events/s.

| Scenario | Available producers | Average offered events per producer |
| - | - | - |
| Average traffic, healthy | 90 | About 11,111/s |
| Peak traffic, healthy | 90 | About 22,222/s |
| Peak traffic after one-zone loss | 60 | About 33,333/s |

An illustrative tuning fragment for an otherwise configured, secured producer is:

```properties
acks=all
enable.idempotence=true
compression.type=lz4
batch.size=131072
linger.ms=10
buffer.memory=134217728
retries=2147483647
max.in.flight.requests.per.connection=5
delivery.timeout.ms=120000
```

Measure batching by partition, compression ratio, CPU, memory, and p99 latency. Asynchronous publishing needs bounded buffers and completion/error handling. Idempotence covers supported producer retries, not every deliberate resend or downstream effect. The values are templates, not proof of 2:1 compression or a full client configuration.

## 9. Consumer workers per group

At 10,000 measured events/s per worker and a 70% target, budget 7,000. The peak requires ceil(2,000,000 / 7,000) = 286 active equivalents.

Round the desired survivors to 300 for this policy, then distribute 450 workers per group across zones. Losing one zone leaves 300 and 2.1 million events/s of aggregate target processing, subject to the partition-assignment check above.

| Full-stream group | Candidate workers | Aggregate 70%-target capacity |
| - | - | - |
| Real-time ETL | 450 | 3.15 million events/s |
| Analytics | 450 | 3.15 million events/s |
| Lake ingestion | 450 | 3.15 million events/s |
| Total | 1,350 | 9.45 million event deliveries/s across groups |

The final row counts repeated deliveries to independent applications, not additional unique input events. A standard group with 450 compatible members can assign all of them work from a 600-partition topic, but exact assignments and processing demand still need measurement.

For Spark, translate these rates into source tasks, executor slots, processing partitions, state, and sink performance; 450 is not an instruction to start 450 standalone Spark consumer applications. Preserve framework-specific checkpoint and replay-safe sink guarantees.

## 10. Directional network sizing

| Peak transfer | MB/s | Gbps |
| - | - | - |
| Producer input | 1,000 | 8 |
| Follower input | 2,000 | 16 |
| Follower output | 2,000 | 16 |
| Consumer output, three groups | 3,000 | 24 |
| Broker ingress total | 3,000 | 24 |
| Broker egress total | 5,000 | 40 |

[kafka-reference:peak-sizing-directional-network]

| Per-broker ideal average | 36 healthy brokers | 24 surviving brokers |
| - | - | - |
| Ingress | 83.33 MB/s | 125 MB/s |
| Egress | 138.89 MB/s | 208.33 MB/s |
| Ingress bandwidth | About 0.67 Gbps | 1 Gbps |
| Egress bandwidth | About 1.11 Gbps | About 1.67 Gbps |

The failure column conservatively retains the same aggregate transfer. Size directions separately and include skew, overhead, recovery, remote fetches, TLS, and NIC/volume caps. A nominal 10 Gbps interface alone does not establish usable end-to-end throughput. Follower transfer appears in both directions because it crosses broker interfaces; do not add total rows to their components again.

## 11. Interactive sizing model

[kafka-reference:peak-sizing-capacity-calculator]

The model separates theoretical minimum workers from the example's rounded surviving-worker policy. It also lets you change the planned partitions and warns when the uniform-load assignment would exceed a worker's target. It does not simulate actual assignors, hot keys, checkpoints, or every broker bottleneck.

## 12. Candidate summary

| Component | Example plan |
| - | - |
| Average/peak events | 1 million/s / 2 million/s |
| Availability zones | 3 |
| Data brokers | 36, including the stated extra operating margin |
| Dedicated controllers | 3 |
| Data brokers per zone | 12 |
| Planned partitions | 600 for the balanced assignment variant |
| Replication factor/minimum ISR | 3 / 2 |
| Partition replicas | 1,800 |
| Producer workers | 90 |
| Consumer workers per full-stream group | 450 |
| Consumer groups/total workers | 3 / 1,350 |
| Memory/vCPU per broker | 64 GB / 16, to validate |
| Nominal disk per broker | 40 TB |
| Nominal allocated disk | 1,440 TB = 1.44 decimal PB |
| NIC class | 10 Gbps, not a performance guarantee |
| Retention | 7 days |
| Compression | Assumed 2:1; candidate codec LZ4 |
| Resource target | 70%, with skew and recovery tests |

During a zone outage, the example continues with two surviving replica copies where all prerequisites hold. Restoring all three copies onto the remaining 24 disks would occupy 907.2 / 960 = 94.5% before overhead, above the 70% target. Restoring a third independent zone copy also needs a suitable failure domain, not just free bytes.

## 13. Monitoring and validation

| Metric | Example alert or investigation trigger |
| - | - |
| CPU | Sustained above the modeled 70% target |
| Disk usage | Approaching the budget, with growth/time-to-full |
| Disk throughput | Approaching the representative measured limit |
| Network | Pressure against actual interface/fabric limits |
| Under-replicated partitions | Above zero sustained |
| Offline partitions | Above zero |
| Under-minimum ISR | Above zero |
| Backlog/age | Growing without sufficient catch-up capacity |
| Producer p99 latency | Application SLA violation |
| Key/partition skew | Material deviation from the uniform model |
| Producer errors | Delivery-error SLO violation |
| Request-handler spare time | Low sustained headroom; validate an example 30% trigger |

Test average, peak, broker loss, zone loss, hot keys, replay, destination failures, and replica restoration using representative applications and data. Confirm average and tail behavior after rebalancing, not only the cluster-wide totals. The sample alert thresholds and hardware values are not universal Kafka limits.

## 14. Interview-ready answer

I calculate average and peak encoded byte rates, replication/fan-out traffic, retained storage, and processing demand. I take the largest modeled broker constraint, then test the full system with skew and the required failures.

For this example, the stated assumptions lead to a 36-broker candidate, 90 producer workers, and 450 workers per full-stream group. I use 600 partitions in the balanced variant because aggregate processing headroom alone does not prove that integer partition assignments fit each worker.

I keep the minimums, chosen operating margins, and conditional availability claims explicit. Final sizing follows representative throughput, recovery, and sink tests rather than an events-per-second slogan.
