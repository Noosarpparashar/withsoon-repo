# How many consumer groups can a topic have?

**Kafka has no fixed per-topic consumer-group limit in the standard consumer-group model.** Many groups can subscribe to the same topic, each with its own assignments and progress. The usable number depends on cluster capacity, configuration, and any service-specific limits.

The partition count limits partition ownership within each standard group; it does not limit how many independent groups can read the topic.

## 1. Example: three partitions, four groups

Suppose orders contains three partitions and four independent applications subscribe using different group IDs:

[kafka-reference:topic-four-consumer-groups]

| Consumer group | Partitions collectively consumed | Purpose |
| - | - | - |
| Billing | All 3 | Payment processing |
| Analytics | All 3 | Business reporting |
| Notifications | All 3 | Customer notifications |
| Fraud Detection | All 3 | Fraud monitoring |

If 1,000 records are available and each group reads that same range once, the groups perform **4 × 1,000 = 4,000 logical record deliveries in total**. Each group receives 1,000 records across its members, rather than each member receiving all 1,000.

This example assumes suitable subscriptions, starting positions, permissions, isolation settings, and retained data. A new group does not automatically replay all history. Retries and replay can increase actual deliveries; the calculation is not an exactly-once guarantee or a network-byte estimate.

## 2. What limits the number of groups in practice?

- **Broker network bandwidth:** Each independent reader adds fetch traffic and response bytes.
- **Broker CPU and storage I/O:** Fetch requests, authorization, cache misses, and log reads consume resources. A shared page cache can serve some reads without another physical disk read.
- **Coordinator capacity:** Membership tracking, heartbeats, assignments, and group changes add work.
- **Offset metadata:** Broker-managed commits add records to the compacted __consumer_offsets topic. Commit frequency and the number of group/topic/partition positions affect that workload.
- **Membership churn:** Frequent joins, departures, and failures add coordination and reassignment work. Another group's rebalance does not itself reassign this group's members.
- **Deployment constraints:** Quotas, connection limits, group configuration, managed-service policies, and application resources can impose additional limits.

Monitor broker outbound throughput, fetch latency, coordinator load, offset-commit latency, and each group's progress before increasing fan-out. Independent progress still uses shared infrastructure.

## 3. Consumer groups versus consumers

| Parameter | Limit or behavior |
| - | - |
| Standard consumer groups reading one topic | No fixed per-topic group limit; capacity and deployment limits apply |
| Members in one consumer group | Subject to protocol-specific group-size configuration and resources |
| Members assigned this topic's partitions in one standard group | At most its partition count; actual assignment depends on subscriptions and the assignor |
| Independent groups reading the same partition | Not restricted to one group; each group has its own assignment |
| Broker-committed offset identity | Separate progress for each group, topic, and partition |

For orders with three partitions, one group can have at most three members assigned partitions from orders. Four groups can therefore have up to twelve members assigned this topic if every group has enough eligible members and assignments are suitably distributed. This is an assignment ceiling, not a throughput or CPU-utilization guarantee.

The comparison concerns standard group-managed subscriptions. Share groups and manual assignment have different behavior. Frameworks that track recovery progress externally may not use Kafka commits as their authoritative progress record.

## 4. Does each group require another topic copy?

No. Consumer groups read the same logical partition logs; Kafka does not create another full topic copy for every group. Configured replication is separate from the number of readers.

Consuming records or committing offsets does not delete the topic data. Retention and compaction control available history, so a slow group must still keep up within its recovery requirements.

## 5. Interview-ready answer

A Kafka topic has no fixed per-topic limit on standard consumer groups. Each group can read the same available data using its own assignments and progress. Partitions bound useful consumer parallelism within a group, rather than the number of groups subscribing to the topic.

In practice, broker bandwidth, CPU, storage I/O, coordinator capacity, offset metadata, and deployment policies determine how many groups the system can support. Describe this as no fixed per-topic limit rather than unlimited production capacity.
