# How many consumers can be in one consumer group?

**A standard Kafka consumer group can contain more consumers than its subscribed partition count, subject to its configured membership limit.** The number of members is different from the number that can have useful partition assignments.

A partition has at most one assigned owner within a standard group, while a consumer can own multiple partitions. Therefore, the total eligible subscribed partitions bound consumer-level parallelism. Members without assignments remain idle for that workload.

## 1. Consumers fewer than partitions

[kafka-reference:consumer-partitions-fewer]

With four partitions and two consumers, both consumers have assignments. In this illustrative balanced allocation, each owns two partitions.

## 2. Consumers equal to partitions

[kafka-reference:consumer-group-equal-members]

With four partitions and four consumers, each can own one partition. This reaches the topic's standard consumer-level partition parallelism in that group, assuming a healthy, balanced, settled assignment.

It does not guarantee maximum throughput or that every consumer is busy. Traffic, processing cost, and downstream capacity can be uneven.

## 3. Consumers greater than partitions

[kafka-reference:consumer-group-extra-members]

With four partitions and six consumers subscribed only to that topic, four have assignments and two do not. Extra members do not create more partition-level parallelism for this topic.

When an assigned member leaves, reassignment can move its partitions to other eligible members, including previously idle ones. Handoff is not instantaneous, and failures or offset recovery can replay work; extra members are not an exactly-once guarantee.

## 4. Is there a maximum group-size limit?

Yes. Kafka provides broker-side membership limits for the applicable group protocols. The following are **upstream Kafka 4.1 reference defaults**:

| Broker configuration | Applicable protocol | Reference default |
| - | - | - |
| group.max.size | Classic group protocol | 2,147,483,647 |
| group.consumer.max.size | Newer consumer group protocol | 2,147,483,647 |

These values are configuration defaults, not realistic numbers of consumers to deploy or measured coordinator capacity. The applicable limit depends on the protocol and effective cluster configuration; versions and managed-service settings can differ.

A configured membership cap can prevent a group from accommodating more members even if partitions remain available. Conversely, increasing the cap does not create more partitions or processing capacity. CPU, memory, connections, coordinator work, and rebalance behavior impose practical limits well before the numerical default is useful as a sizing target.

## 5. Interactive assignment example

[kafka-reference:consumer-group-size-model]

The example starts with ten partitions and fifteen consumers: **ten have assignments, five are idle, and approximately 67% have an assignment**. The percentage measures assignment coverage, not CPU utilization or processing efficiency.

This is a single-topic, balanced, settled assignment model. Its input bounds are display limits, not Kafka's membership limits, and it does not configure or enforce a real broker's group-size settings.

## 6. What if the group subscribes to multiple topics?

Count topic-partitions across the eligible subscriptions, rather than looking at just one topic:

| Topic | Partition count |
| - | - |
| Orders | 10 |
| Payments | 8 |
| Customers | 12 |
| Total | 30 |

The group has a theoretical ceiling of **30 distinct consumers with assignments** if it has enough eligible members and an assignment strategy that spreads the topic-partitions across them. Fewer members can each own several topic-partitions.

Compatible subscriptions and the assignor matter. For example, the range assignor balances on a per-topic basis, which can put partitions from several topics on the same members. Adding the counts does not guarantee that 30 members will all receive work.

The same partition number in two topics represents two different topic-partitions. There are also transient periods during joining, failure detection, and rebalancing when the settled model does not describe current progress.

These rules concern standard group-managed subscriptions. Share groups and manually assigned consumers use different mechanisms.

## 7. Interview-ready answer

A standard Kafka consumer group can have more members than partitions, up to the applicable configured group-size limit. However, a partition has only one assigned owner in that group, so partition count limits consumer-level parallelism. Extra members can remain unassigned and may receive work during reassignment.

For several topics, consider the total eligible topic-partitions, subscriptions, and assignor. The total partition count is a ceiling on distinct assigned members, not a promise that every possible member is active. In production, choose membership from workload and coordinator capacity rather than the very large configuration default.
