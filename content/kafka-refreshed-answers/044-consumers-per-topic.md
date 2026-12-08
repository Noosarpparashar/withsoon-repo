# How many consumers can read from one topic?

**A Kafka topic can be read by many consumers across multiple consumer groups. There is no fixed topic-level consumer count derived from its partition count.** Configured limits and infrastructure capacity still apply.

Within one standard consumer group, partitions limit how many consumers can have assignments for that topic. Across different groups, each group can independently read the same retained partitions.

## 1. Consumers within the same standard group

A partition has at most one assigned consumer in a standard, group-managed subscription at a time. A consumer can own several partitions.

[kafka-reference:consumer-partitions-equal]

For a topic with three partitions, assuming all healthy members subscribe to that topic and assignment is balanced and settled:

| Topic partitions | Consumers in group | Active / assigned consumers | Idle / unassigned consumers |
| - | - | - | - |
| 3 | 1 | 1 | 0 |
| 3 | 2 | 2 | 0 |
| 3 | 3 | 3 | 0 |
| 3 | 5 | 3 | 2 |
| 3 | 10 | 3 | 7 |

The maximum number of assigned consumers for this topic in that standard group is three. Adding more members does not create more partition-level read parallelism for the topic within the group.

“Active” here means having at least one partition assignment, not necessarily receiving records or using CPU at that moment. If consumers subscribe to other topics, they may have other work even when they have no assignment for this topic.

## 2. Consumers across different groups

Separate groups have independent positions and can read the same available records. Each standard group has its own ownership assignment for the topic.

[kafka-reference:producer-three-group-fanout]

This example has three partitions and three groups, each containing three assigned consumers: **3 × 3 = 9 assigned consumers across the groups**. Its single producer is illustrative; the read-assignment rules do not depend on producer count.

| Topic partitions | Independent groups | Theoretical maximum assigned consumers |
| - | - | - |
| 3 | 1 | 3 |
| 3 | 5 | 15 |
| 10 | 10 | 100 |
| 20 | 50 | 1,000 |
| 100 | 100 | 10,000 |

These are partition-assignment ceilings, not measured throughput or recommended deployment sizes. They assume each group has enough eligible members to assign one distinct consumer per partition, with sufficient resources and compatible settings.

For one topic with P partitions and G groups:

```text
Assigned consumers in group g = min(P, Cg)
Assigned consumers across groups = sum of min(P, Cg) for each group g
Theoretical partition-based ceiling across groups = P × G
```

Cg is the number of healthy, eligible consumers subscribed to this topic in group g, under a balanced, settled assignment. For example, with three partitions and group sizes 3, 2, and 5, the assigned count is 3 + 2 + 3 = 8, below the nine-consumer ceiling.

Not every member of a group receives every event. Members divide that group's partitions. A record can be read independently by its partition owner in each separate group, subject to subscriptions, positions, permissions, isolation settings, and retained history.

## 3. Practical limitations

The sustainable consumer count and throughput depend on:

- Broker CPU, memory, connection handling, and fetch-request processing.
- Network bandwidth and consumer fetch rates.
- Storage read performance, page-cache effectiveness, and backlog patterns.
- Group coordinator capacity, membership changes, and rebalance work.
- Partition count, placement, hot partitions, and data skew.
- Broker quotas, connection limits, and consumer-group configuration.
- Consumer processing and downstream sink capacity.

Additional groups add read traffic even though Kafka does not create a full new topic copy for each group. Independent progress does not provide unlimited resource isolation. A slow group can also fall behind retention and lose the ability to replay required records.

More partitions can increase the potential consumer-level parallelism within a standard group, but do not guarantee higher throughput. There must be enough consumers, balanced traffic, and capacity to use the extra parallelism; partition overhead also matters.

This answer covers standard group-managed subscriptions. Share groups and manually assigned consumers follow different rules. Exclusive partition ownership alone does not guarantee exactly-once processing or output after failures and replay.

## 4. Interview-ready answer

A Kafka topic can serve multiple consumers across multiple groups. Within a standard group, at most one consumer owns a partition at a time, so the topic's partition count caps the number of assigned consumers in that group. With fewer consumers, one member can own several partitions; extra members can remain unassigned for that topic.

Different groups independently read the same retained topic. If every group has enough eligible consumers, P partitions and G groups allow up to P × G assigned consumers across them, subject to resources and configuration. Same-group membership shares one subscriber's workload; different groups provide publish-subscribe fan-out.
