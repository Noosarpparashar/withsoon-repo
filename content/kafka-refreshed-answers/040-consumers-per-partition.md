# How many consumers can read from one Kafka partition within a consumer group?

**Within a standard, subscription-based Kafka consumer group, a partition is assigned to at most one consumer at a time. A consumer can be assigned multiple partitions.** In a healthy, settled assignment, each subscribed partition has one owner in that group.

This provides exclusive partition ownership and supports ordered consumption. It does not guarantee that application side effects complete in order or exactly once when concurrency, failures, or replays are involved.

## 1. Consumers equal to partitions

[kafka-reference:consumer-partitions-equal]

With three partitions and three consumers, a balanced assignment gives each consumer one partition. All three consumers have work assigned, and the group can use three consumer instances for partition-level processing.

This reaches the topic's standard consumer-level partition parallelism in that group. It is not a guarantee of maximum throughput or equal processing time per consumer.

## 2. Consumers fewer than partitions

[kafka-reference:consumer-partitions-fewer]

With four partitions and two consumers, each consumer can own two partitions. A consumer can fetch records from multiple assigned partitions; actual allocation depends on the configured assignor and group state.

Owning multiple partitions does not automatically create a processing thread for each partition. Application concurrency and safe offset commits need deliberate handling. The Java KafkaConsumer client itself is not thread-safe.

## 3. Consumers greater than partitions

[kafka-reference:consumer-partitions-more]

With two partitions and four consumers subscribed only to that topic, two consumers have assignments and two are idle in the illustrated balanced assignment. Extra consumers do not add partition-level read parallelism for this topic in the same standard group.

When an assigned consumer leaves, group reassignment can transfer its partitions to other members. Idle consumers are not guaranteed an instantaneous handoff, and rebalancing can replay work from saved offsets.

## 4. What about different consumer groups?

The same partition can be read independently by consumers in different groups.

[kafka-reference:consumer-independent-partition-groups]

A fraud application, a real-time analytics application, and a data-lake ingestion application can each use a different group.id. Each group has its own committed positions and can progress at a different speed while the required data remains available.

Each group can also have multiple members; ownership is divided within each group. Independent offsets do not imply unlimited resource isolation, and adding a group does not require another full stored copy of the topic for that group.

## 5. Maximum consumer-level parallelism

For one topic, with all healthy members subscribed and a balanced, settled assignment:

```text
Consumers with an assignment = min(P, C)
Consumers without an assignment = C - min(P, C)
```

P is the number of partitions and C is the number of consumers in the group. Here, “active” means having at least one assigned partition, not necessarily being busy or using a CPU core at every moment.

| Partitions | Consumers | Active / assigned | Idle / unassigned |
| - | - | - | - |
| 6 | 1 | 1 | 0 |
| 6 | 3 | 3 | 0 |
| 6 | 6 | 6 | 0 |
| 6 | 10 | 6 | 4 |
| 12 | 20 | 12 | 8 |

This is a single-topic model. Members subscribed to other topics can have other assignments, and uneven subscriptions or assignment strategies can change the distribution.

## 6. Interactive assignment example

[kafka-reference:consumer-partition-parallelism-model]

The example starts with six partitions and four consumers: all four have assignments, and two own more than one partition. The percentage reports consumers with assignments, not CPU utilization or a throughput benchmark.

The exclusive-owner rule applies to standard group-managed subscriptions. Manually assigned consumers bypass that group assignment mechanism. Kafka share groups are also a different consumption model: they permit multiple consumers to share a partition's records, with record-level acquisition and acknowledgment rules.

## 7. Interview-ready answer

Within a standard Kafka consumer group, a partition has one assigned consumer at a time, while one consumer can own multiple partitions. For a single topic and a balanced assignment, active consumers are limited to the smaller of the partition count and consumer count. Extra consumers have no partition assignments for that topic.

Consumers in different groups can independently read the same partition using their own offsets. Exclusive assignment alone does not provide exactly-once processing: failures, rebalancing, commit timing, and external side effects can still cause duplicate processing or duplicate output.
