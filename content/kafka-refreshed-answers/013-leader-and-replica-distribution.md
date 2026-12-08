# How are partition leaders and replicas distributed across brokers?

Kafka assigns copies of each partition to **distinct brokers** and designates one available replica as its current leader. Followers fetch records from that leader. Placement and leadership distribution help spread work and provide redundancy, but equal replica counts do not guarantee equal load.

The leader handles producer writes and normally serves consumer reads; eligible follower fetching can serve some reads. A partition has at most one authoritative active leader and can temporarily have none while unavailable.

## 1. Partition leader and replica distribution

Consider three brokers, one `orders` topic, six partitions, and replication factor three:

[kafka-reference:replica-six-partition-placement]

There are six logical partitions, six leader copies, and twelve follower copies. Each broker hosts six replicas, including two leaders and four followers.

```text
Total replicas = partitions × replication factor
               = 6 × 3 = 18
```

Replication factor includes the leader. Eighteen copies do not create eighteen independent ordered logs or eighteen standard consumer-group partition assignments.

## 2. How does Kafka assign replicas to brokers?

The active controller manages the cluster's assignment metadata. Topic creation can use automatic placement or an explicit replica assignment supplied through administrative tooling.

Placement generally aims to keep copies of one partition on different brokers, spread replica and preferred-leader counts, and use different racks or availability zones when configured and feasible.

An illustrative ordered assignment is:

| Partition | Assigned replicas, in order | Preferred replica |
| - | - | - |
| P0 | B1, B2, B3 | B1 |
| P1 | B2, B3, B1 | B2 |
| P2 | B3, B1, B2 | B3 |
| P3 | B1, B3, B2 | B1 |
| P4 | B2, B1, B3 | B2 |
| P5 | B3, B2, B1 | B3 |

The first entry is the preferred replica. It is normally the initial leader when eligible, but the current leader can differ after failures or elections. Preferred does not mean always active, always online, or automatically in sync.

This is a teaching assignment, not Kafka's exact placement algorithm or a prediction of a particular cluster. Explicit assignments and later reassignments can also produce different layouts.

## 3. What if broker count exceeds replication factor?

For five brokers, five partitions, and replication factor three, one possible layout is:

| Partition | B1 | B2 | B3 | B4 | B5 |
| - | - | - | - | - | - |
| P0 | L | F | F | — | — |
| P1 | — | L | F | F | — |
| P2 | — | — | L | F | F |
| P3 | F | — | — | L | F |
| P4 | F | F | — | — | L |

`L` means leader, `F` follower, and `—` no assigned copy. Each partition has three copies on three distinct brokers; each broker has three replicas and one leader in this example.

Kafka does not place every partition on every broker unless that partition's replication factor equals the eligible broker count. The assignment still needs enough distinct eligible brokers to satisfy the requested factor.

## 4. Why distribute partition leaders?

[kafka-reference:replica-leader-balance]

Concentrating all leaders on one broker can concentrate produce and normal consumer-fetch traffic there, even when follower copies are spread across brokers. Followers still perform replication and storage work.

Spreading leaders can distribute CPU, network, and request processing. However, one hot partition may cost more than several quiet partitions, so monitor bytes, requests, latency, and replica traffic rather than relying on leader count alone.

## 5. How does replication work between brokers?

[kafka-reference:broker-produce-replication]

1. A producer sends a record batch to the chosen partition's leader.
2. The leader validates and appends it to the local log.
3. Followers initiate fetch requests to that leader.
4. Followers append the returned records to their own logs.
5. The leader tracks follower progress and replication state.
6. The produce request completes according to its acknowledgement requirements.

This is pull-based replication: the leader returns data to a follower's fetch request rather than the application producer writing directly to each follower. Batching and asynchronous requests mean this is a conceptual sequence, not a strict per-record network trace.

`acks=all` waits for the current ISR replication requirements, subject to minimum ISR. It does not mean all assigned copies must be online, nor that each replica fsyncs every record individually.

## 6. What are in-sync replicas?

The ISR is the set of replicas Kafka currently considers sufficiently synchronized and live under its replication rules. For an available partition it includes the leader; a healthy follower can briefly lag while remaining in the ISR.

[kafka-reference:replica-isr-progress]

Here, assigned replicas are `[1, 2, 3]`, but the ISR is `[1, 2]`. The example assumes Broker 3 exceeded the permitted lag time. Being a few records behind alone does not define ISR membership.

| Term | Meaning |
| - | - |
| Assigned replicas | All brokers assigned to host copies of the partition |
| Leader | Current authoritative leader replica |
| Preferred replica | First replica in the ordered assignment |
| ISR | Replicas currently satisfying synchronization and liveness requirements |
| Out-of-sync replica | Assigned copy that is not currently in the ISR |

`replica.lag.time.max.ms` contributes to lag-based ISR removal; broker liveness also matters. A replica remains assigned when it leaves ISR, and it can rejoin after catching up and satisfying the required conditions.

## 7. What happens when a broker fails?

This six-partition simulator uses the ordered assignments from section 2:

[kafka-reference:replica-leader-failures]

The controller detects a failed broker, identifies affected leaders, chooses eligible replacements, and publishes updated metadata. Producers and consumers refresh their metadata and retry or resume against the new leaders.

The model assumes surviving copies are in sync and a separate controller quorum remains available. Only the two partitions led by the failed broker change leaders; unaffected leaders stay in place. Actual election choices and timing may differ.

Logical partition IDs and existing committed offsets remain unchanged in the clean recovery illustrated here. Unclean leader election can lose data and is not modeled.

Modern Kafka also supports **Eligible Leader Replicas (ELR)**: certain replicas outside the current ISR can be safe election candidates under tracked eligibility rules. Therefore, “every non-ISR replica is always ineligible” is too broad. The examples use surviving ISR candidates and do not simulate ELR history.

## 8. What happens when the failed broker returns?

For partition 0, suppose Broker 1 is preferred and Broker 2 took over:

| Stage | Broker 1 | Broker 2 | Broker 3 |
| - | - | - | - |
| Normal operation | Leader | Follower | Follower |
| Broker 1 fails | Offline | New leader | Follower |
| Broker 1 returns | Follower, catching up | Leader | Follower |
| Broker 1 catches up | In-sync follower | Leader | Follower |
| Successful preferred leader election | Leader | Follower | Follower |

A restart does not necessarily restore leadership immediately. Catch-up and eligibility come first. Automatic preferred-leader balancing or an administrative preferred election can later restore leadership; it is not a promise of immediate failback.

Relevant KRaft settings include:

```properties
auto.leader.rebalance.enable=true
leader.imbalance.check.interval.seconds=300
```

These are example values, not a complete server configuration. The pasted `leader.imbalance.per.broker.percentage` setting belongs to legacy ZooKeeper-mode behavior and was removed in KRaft; do not include it as a current KRaft tuning setting.

Preferred leader balancing changes who leads existing copies. It does not automatically migrate replicas onto a newly added broker or balance actual workload by bytes.

## 9. Rack-aware replica distribution

Use `broker.rack` to describe a broker's failure domain, such as an availability zone. Placement can then spread a partition's copies across the available domains:

[kafka-reference:replica-rack-placement]

For each broker in AZ A, set this in that broker's own configuration:

```properties
broker.rack=az-a
```

Use `broker.rack=az-b` for Brokers 3 and 4, and `broker.rack=az-c` for Brokers 5 and 6. A broker gets one actual zone value; these are not three values to paste into the same file.

With three suitable zones and RF3, appropriate placement can put one copy of each partition in each zone. Fewer available failure domains cannot provide three-domain isolation, and explicit assignments must also respect the intended layout.

Surviving a zone outage depends on healthy copies, minimum ISR, remaining capacity, networking, and a surviving controller majority. Rack labels do not automatically distribute the metadata quorum or rebalance all historical assignments.

## 10. Replication factor, ISR, and acknowledgements

For a new illustrative six-partition topic, configure replication factor through the creation command:

```bash
kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --create \
  --topic orders \
  --partitions 6 \
  --replication-factor 3 \
  --config min.insync.replicas=2
```

`replication.factor=3` is not an ordinary topic property to pass with `--config`. Changing an existing assignment's replica count uses reassignment. The example requires at least three eligible brokers.

Example Java producer properties are:

```properties
acks=all
enable.idempotence=true
```

Use compatible retry and in-flight settings for idempotence. These properties are only a fragment; serializers, broker addresses, and any required security settings are also needed.

With three current ISR members, `acks=all` requires all three, even if minimum ISR is two. Minimum ISR is the admission requirement, not the exact acknowledgement count.

[kafka-reference:replica-availability-model]

For RF3 and minimum ISR 2, with every surviving copy in sync and successful clean election:

| Failed replicas | Remaining ISR | Writes with acks=all | Reads of eligible committed data |
| - | - | - | - |
| 0 | 3 | Available | Available |
| 1 | 2 | Available | Available |
| 2 | 1 | Rejected below min ISR | Available |
| 3 | 0 | Unavailable | Unavailable |

Read availability here refers to previously eligible committed records. It does not mean new writes become readable below minimum ISR or that a transaction is committed. The table assumes the controller and network are available and does not cover every lag or ELR recovery history.

Idempotence protects compatible producer retries; it does not automatically deduplicate business events resent by an application after a restart.

## 11. How do you inspect leader and replica distribution?

Describe the topic:

```bash
kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --describe \
  --topic orders
```

Simplified illustrative output for the same six-partition assignment:

```text
Topic: orders  PartitionCount: 6  ReplicationFactor: 3

Partition: 0  Leader: 1  Replicas: 1,2,3  Isr: 1,2,3
Partition: 1  Leader: 2  Replicas: 2,3,1  Isr: 2,3,1
Partition: 2  Leader: 3  Replicas: 3,1,2  Isr: 3,1,2
Partition: 3  Leader: 1  Replicas: 1,3,2  Isr: 1,3,2
Partition: 4  Leader: 2  Replicas: 2,1,3  Isr: 2,1,3
Partition: 5  Leader: 3  Replicas: 3,2,1  Isr: 3,2,1
```

After Broker 1 fails and the illustrated elections finish:

```text
Partition: 0  Leader: 2  Replicas: 1,2,3  Isr: 2,3
Partition: 1  Leader: 2  Replicas: 2,3,1  Isr: 2,3
Partition: 2  Leader: 3  Replicas: 3,1,2  Isr: 3,2
Partition: 3  Leader: 3  Replicas: 1,3,2  Isr: 3,2
Partition: 4  Leader: 2  Replicas: 2,1,3  Isr: 2,3
Partition: 5  Leader: 3  Replicas: 3,2,1  Isr: 3,2
```

The assigned lists and configured replication factor remain unchanged. The ISR shrinks, two leaders change, and available redundancy decreases. ISR list order does not define the preferred replica; use the ordered assigned-replica list for that concept.

Commands and outputs are examples, not executed cluster operations. Actual CLI fields, ELR information, and formatting depend on version and feature levels.

## 12. Leader election vs partition reassignment

| Characteristic | Leader election | Partition reassignment |
| - | - | - |
| Changes current leader | Yes, when electing another replica | May do so |
| Changes assigned broker list | No | Yes, or changes replica ordering |
| Needs bulk replica copying | Normally no; candidates may still need recovery/catch-up | Often, when adding or moving copies |
| Changes partition ID | No | No |
| Changes replication factor | No | Can do so |
| Main purpose | Leadership availability or preferred leadership | Replica placement, capacity, or redundancy changes |
| Used after broker failure | Yes, for affected leaders | Sometimes, to restore placement/redundancy |
| Enough to use a newly added broker | No, if it has no assigned replica | Reassignment or another configured placement mechanism is needed |

Adding a fourth broker does not imply existing copies move there automatically. Use Kafka reassignment tools or a separately configured balancing system, and account for the traffic required to copy data.

## 13. Important monitoring metrics

| Metric | Purpose and scope |
| - | - |
| `LeaderCount` | Local partition leaders on a broker |
| `PartitionCount` | Local partition replicas, including leaders and followers |
| `UnderReplicatedPartitions` | Led partitions with fewer ISR members than assigned replicas |
| `UnderMinIsrPartitionCount` | Led partitions below configured minimum ISR |
| `OfflinePartitionsCount` | Controller view of partitions without an available leader |
| `PreferredReplicaImbalanceCount` | Controller view of partitions not led by their preferred replica |
| `IsrShrinksPerSec` | Rate of ISR shrink events; not necessarily a count of individual departing replicas |
| `IsrExpandsPerSec` | Rate of ISR expansion events |
| `UncleanLeaderElectionsPerSec` | Unclean-election rate in the applicable controller/implementation scope |

Check version-specific JMX/exporter definitions and correlate these with traffic, request latency, replica lag, and resource use. A balanced leader count can coexist with severe workload skew.

## Interview-ready answer

Kafka places replicas of each partition on distinct brokers according to its replication factor. Each available partition has a current leader and may have followers, which fetch and replicate data from that leader. The controller manages assignment and leadership metadata; preferred replicas and actual leaders can differ.

Placement can spread copies and preferred leadership across brokers and failure domains. If a leader fails, an eligible replacement can take over, subject to synchronization, election rules, and controller availability. Preferred election changes leadership; reassignment changes replica placement or ordering.

Partitioning provides independent logs, replication provides redundancy, and leadership distribution spreads leader-side work. Actual balance and availability still depend on traffic, ISR, acknowledgements, and failure-domain design.
