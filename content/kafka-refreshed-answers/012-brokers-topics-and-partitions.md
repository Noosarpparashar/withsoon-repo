# What is the relationship between brokers, topics, and partitions?

A **topic organizes events logically**, its **partitions are independent ordered logs**, and **brokers host copies of those logs called replicas**. Multiple brokers provide the storage and computing resources of a Kafka cluster; KRaft controller roles separately coordinate metadata.

A broker can host partition replicas from multiple topics, and a topic can span multiple brokers. A partition belongs to exactly one topic. Replication places copies of the same partition on distinct brokers without creating additional logical partitions.

## 1. Relationship between brokers, topics, and partitions

This first example has two topics, three partitions per topic, and three brokers. It uses replication factor one so each logical partition has one copy:

[kafka-reference:topic-broker-relationship]

| Relationship | Cardinality |
| - | - |
| Cluster → Brokers | One-to-many |
| Topic → Partitions | One-to-many |
| Partition → Topic | Many partitions belong to one topic; each partition belongs to exactly one |
| Broker → Partition replicas | One broker can host many replicas |
| Topic ↔ Brokers | Many-to-many across a cluster |
| Partition ↔ Brokers | Many-to-many across the cluster through replica placement; one partition can have copies on several brokers |

A topic is not inherently dedicated to one broker, and a broker is not inherently dedicated to one topic. Small configurations can still place all of a topic's data on one broker.

## 2. Example without follower replication

Now use a separate example with six partitions per topic:

| Component | Count |
| - | - |
| Brokers | 3 |
| Topics | 2 |
| Partitions per topic | 6 |
| Replication factor | 1 |
| Total logical partitions | 12 |
| Total partition replicas | 12 |

[kafka-reference:two-topics-unreplicated]

Each broker hosts four leader replicas: two from `orders` and two from `payments`. For example, Broker 1 hosts `orders-0`, `orders-1`, `payments-0`, and `payments-1`.

If Broker 1 fails, those four partitions have no other copy available to take over. They remain unavailable until their data can be served again or recovered. The other eight partitions can still have available leaders; a client operation requiring the unavailable partitions may fail or stall.

Replication factor one is still one replica per partition. “Without replication” here means without additional follower copies.

## 3. Example with replication

Consider one `orders` topic with three partitions, replication factor three, and three brokers:

[kafka-reference:topic-replica-placement]

Every partition has one leader and two followers. Across the topic there are three logical partitions, three leader replicas, and six follower replicas.

```text
Total replicas = logical partitions × replication factor
               = 3 × 3
               = 9
```

This multiplication assumes the same replication factor for all partitions. More generally, add the replica counts of individual partitions, including any internal topics relevant to cluster sizing.

Replication provides copies for fault tolerance. It does not create nine independently ordered partitions or increase the standard consumer group's partition-assignment limit from three to nine.

## 4. How producers and consumers interact with brokers

Applications name topics logically, but Kafka clients communicate with the brokers responsible for the selected partitions:

[kafka-reference:client-partition-leader-route]

1. The client uses a bootstrap address to make an initial connection.
2. It retrieves topic, partition, and broker metadata, then caches and refreshes that information as needed.
3. The producer selects a destination partition using its key, explicit selection, or partitioner.
4. It finds that partition's current leader broker.
5. It sends the record directly to the leader.
6. Followers fetch from the leader to replicate the data.
7. Consumers normally fetch eligible records from the partition leader; configured follower fetching can serve reads from an eligible replica.

The bootstrap broker is a discovery entry point, not a mandatory proxy for all subsequent traffic. Client-facing advertised broker endpoints must be reachable. Metadata changes can cause retries and rediscovery.

## 5. Partition count, broker count, and replication factor

Partition count does not have to equal broker count. These are placement examples assuming distinct eligible brokers and enough resources:

| Brokers | Logical partitions | Replication factor | Total replicas | Placement valid? |
| - | - | - | - | - |
| 3 | 1 | 1 | 1 | Yes |
| 3 | 3 | 3 | 9 | Yes |
| 3 | 12 | 3 | 36 | Yes |
| 3 | 100 | 2 | 200 | Yes |
| 3 | 2 | 3 | 6 | Yes |
| 3 | 6 | 4 | 24 requested | No: four distinct copies cannot be placed on three brokers |

The requested replication factor must not exceed the eligible broker count when creating or expanding that replica assignment. Existing topics can temporarily have fewer online brokers than their configured replication factor after a failure; that is an under-replication condition rather than the factor automatically changing.

[kafka-reference:topic-broker-distribution-model]

The simulator redraws a hypothetical settled placement. It is not Kafka's actual assignment algorithm, a live cluster view, or a guarantee of balanced traffic. It shows invalid requests rather than putting two copies of one partition on the same broker.

If brokers outnumber logical partitions, some brokers may have no leaders for that topic, yet still host follower copies. Replicas can use additional brokers for redundancy and eligible follower reads, but they do not create extra logical partitions for standard consumer assignment.

## 6. What happens when a broker fails?

For three brokers, three partitions, and replication factor three, assume healthy in-sync copies and an available controller quorum:

[kafka-reference:partition-leader-failover]

The controller can elect an eligible follower to replace a failed leader. In the illustration, Broker 2 takes over partition 0 while continuing to lead partition 1; Broker 3 retains partition 2.

The topic name, logical partition IDs, and existing committed offsets remain the same. Key-based routing also stays stable if the serialized keys, partitioner, and partition count are unchanged. Producers and consumers refresh metadata and connect to the new leader.

Failover takes time. Continued writes depend on the ISR, `acks`, minimum ISR, connectivity, and election policies. Avoid treating three replicas as an unconditional availability guarantee; unclean elections can sacrifice data safety.

## 7. Increasing brokers vs increasing partitions

| Characteristic | Increase brokers | Increase topic partitions |
| - | - | - |
| Physical storage capacity | Adds potential capacity | Does not add hardware capacity |
| Available computing resources | Adds server resources | Does not add server resources |
| Logical partition count | Unchanged | Increases |
| Standard consumer-group partition parallelism limit | Unchanged for the existing topics | Can increase when those partitions are assigned to that group |
| Stable key-to-partition mapping | Unchanged if routing rules/count stay the same | May change under modulo-based hashing |
| Existing data placement | May need replica reassignment to use the new capacity | Historical records stay in their original partitions |
| Potential throughput | Can improve after useful workload placement | Can improve when resources and workload distribution support it |

Adding brokers addresses resource capacity and placement. Adding partitions adds independently ordered logs and potential partition-level parallelism. Neither automatically guarantees higher measured throughput, and one hot key can remain a bottleneck under stable key routing.

The standard consumer-group rule is not a universal task-count rule: share groups and frameworks such as Spark Structured Streaming can have different processing arrangements.

## 8. How replication affects storage

Assume an `orders` topic has 600 decimal GB of retained data measured once, split into six equally sized partitions:

| Metric | Value |
| - | - |
| Logical retained topic data | 600 GB |
| Logical partitions | 6 |
| Average data per partition | 100 GB |
| Replication factor | 3 |
| Total partition replicas | 18 |
| Data across replica copies | 1,800 GB, or 1.8 TB |

[kafka-reference:replicated-storage-example]

With three brokers and this balanced placement, each broker holds approximately 600 GB in six partition replicas. That can include both leaders and followers.

This estimate multiplies the one-copy retained data size, not the original uncompressed source size or a number that already includes replicas. Indexes, metadata, filesystem overhead, temporary copies during reassignment, recovery headroom, and tiered storage can change actual space requirements.

## 9. Common interview questions

| Question | Answer |
| - | - |
| Can a broker contain data from multiple topics? | Yes; it hosts their assigned partition replicas. |
| Can a topic span multiple brokers? | Yes; its partitions and replicas can be distributed. |
| Can one partition belong to multiple topics? | No; its identity includes its topic. |
| Can a partition exist on multiple brokers? | Yes; as separate replicas of the same logical log. |
| Can a partition have multiple active leaders? | It has at most one authoritative leader; it can have none while unavailable. |
| Can partitions outnumber brokers? | Yes. |
| Can brokers outnumber partitions? | Yes; some may host followers or no replica of that topic. |
| Does replication increase consumer parallelism? | It does not increase standard group partition assignments; eligible follower reads can distribute read serving. |
| Does adding brokers change existing offsets? | No. |
| Does adding brokers change key partitioning? | Not when the logical partition count, serialized key, and partitioning rules stay unchanged. |
| Can a requested replication factor exceed eligible brokers? | Not for a valid placement on distinct brokers; failures can leave an existing configured factor under-replicated. |

## Interview-ready answer

A topic is a logical stream of events, divided into ordered partitions. Brokers provide the servers that host the partition replicas. One broker can host replicas from many topics, and one topic can span several brokers; each partition belongs to exactly one topic.

Each available partition has a leader and may have follower copies on other brokers. Partitioning provides independent logs and potential parallelism, brokers provide resources, and replication provides redundancy. Replication factor includes the leader and does not increase logical partition count.

| Component | Primary purpose |
| - | - |
| Topic | Event organization |
| Partition | Ordered storage and partition-level parallelism |
| Broker | Data-serving infrastructure |
| Replication | Redundancy for fault tolerance |
| Cluster | The cooperating distributed deployment |
