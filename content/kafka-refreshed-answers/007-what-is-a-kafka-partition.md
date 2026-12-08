# What is a Kafka partition?

A Kafka partition is an **ordered, append-only log of records** and a fundamental unit of storage, ordering, replication, and parallelism in Kafka.

Every topic contains one or more partitions, which can be distributed across brokers. Each record has an offset identifying its position within its partition. A partition is a logical log; its replicas are copies of that log on brokers.

## 1. Internal structure of a Kafka partition

Consider an `orders` topic with three partitions:

[kafka-reference:partition-log-records]

Each partition:

- Maintains its own independent offset sequence.
- Appends new records at the end rather than updating existing records in place.
- Preserves log order within the partition, with no total order across partitions.
- Can have replicas on different brokers.
- Can be read independently of the other partitions.

**Topic + partition + offset** identifies a record within a cluster and a particular topic lifecycle. Offsets are not globally unique, and deleting/recreating a topic does not preserve its old record identity.

Offsets normally increase as records are appended, but retained or visible records need not have consecutive offsets. Retention, compaction, and transactional visibility can leave gaps. Append-only does not mean records are retained forever.

## 2. Why does Kafka need partitions?

A topic with one partition has one leader handling its writes. That can constrain the topic's throughput and standard consumer-group parallelism.

[kafka-reference:partition-scale-comparison]

Multiple partitions allow independent leaders to distribute storage, read, and write work across brokers. They enable horizontal scaling and parallel consumption, provided broker/client capacity and data distribution support it.

Replication separately provides additional copies for fault tolerance. Adding partitions alone does not create replica redundancy, automatically move historical records, or guarantee a proportional throughput increase.

## 3. How does Kafka choose the destination partition?

The producer selects a partition before sending the record to its leader. Common mechanisms are:

| Mechanism | Behavior |
| - | - |
| Explicit partition | The producer specifies a partition number, overriding ordinary key-based selection |
| Key-based partitioning | A compatible producer hashes the serialized key when no explicit partition is supplied and keys are not configured to be ignored |
| Sticky partitioning | Default keyless selection groups records for batching; exact selection and adaptation depend on client version/configuration |
| Custom partitioner | Application-defined logic selects the destination |

For the standard Java producer's built-in keyed path, the calculation is:

```text
partition = toPositive(murmur2(serializedKey)) % numberOfPartitions
```

This is not a universal hash rule for every Kafka client or custom partitioner. Explicit partition selection and `partitioner.ignore.keys=true` can bypass ordinary key hashing.

[kafka-reference:partition-key-routing]

The same key routes consistently only when producers use compatible serialized key bytes and partitioning logic with a stable partition count. Different keys can hash to the same partition; a key does not receive its own dedicated partition.

For CDC, consistently keying insert, update, and delete records by the entity's primary key helps keep that entity's changes together. The key must be supplied as the Kafka record key; a field inside the payload is not automatically used for routing.

## 4. Kafka partitions and message ordering

Kafka guarantees partition-log order, not a global order across a topic or automatic sorting by event timestamp.

Suppose these events are produced for an order:

| Event | Order ID | Operation |
| - | - | - |
| E1 | ORD101 | Created |
| E2 | ORD101 | Paid |
| E3 | ORD101 | Shipped |
| E4 | ORD101 | Delivered |

With `order_id` as the record key and stable partitioning, the events can go to the same partition:

[kafka-reference:partition-order-events]

This assumes the producer establishes the intended send sequence and preserves it through retries. Multiple independent producers do not automatically establish business order. Producer idempotence and compatible in-flight/retry settings matter; retries without suitable ordering protection can reorder writes.

Consumers read the partition in offset order, but an application that processes records concurrently can complete their external effects out of order. It must preserve the sequence when the business operation requires it.

A single partition provides one topic-wide log order, at the cost of partition-level parallelism. It still does not infer the intended order of concurrent events or guarantee ordered effects in an arbitrary sink.

## 5. Partition leaders and follower replicas

Each available partition has a leader and, when its replication factor exceeds one, follower replicas. Consider three partitions, replication factor three, and three brokers:

[kafka-reference:topic-replica-placement]

There are three logical partitions and nine replicas in total: three leaders and six followers. The leader handles producer writes and normally serves consumer reads; configured follower fetching can serve reads from eligible replicas.

Followers replicate their leader's log. If the leader fails, an eligible in-sync replica can become leader under the configured election conditions. Write availability and durability depend on replica health, acknowledgements, minimum ISR, and controller availability.

Replication creates copies of existing partitions; it does not increase the number of independent ordered logs or standard consumer-group partition assignments.

## 6. Relationship between partitions and consumers

Within a standard, subscription-based Kafka consumer group, a partition is assigned to at most one member at a time. One consumer can own multiple partitions.

[kafka-reference:partition-consumer-assignment]

For one topic with six partitions and consumers all subscribing to it, a balanced illustrative allocation is:

| Partitions | Consumers | Result |
| - | - | - |
| 6 | 1 | One consumer handles all six partitions |
| 6 | 2 | Each consumer handles three partitions |
| 6 | 3 | Each consumer handles two partitions |
| 6 | 6 | Each consumer handles one partition |
| 6 | 8 | Six consumers receive a partition; two remain idle |

The actual mapping depends on the assignor and subscriptions. Adding members beyond the assigned partition count cannot raise partition-level parallelism within that standard group. Separate groups can independently consume the same partitions.

This rule does not describe every Kafka consumption model: share groups use record-sharing semantics, and manual partition assignment bypasses normal group assignment. It also does not imply that Spark must always create exactly one input task per Kafka partition; Structured Streaming can split offset ranges.

## 7. How is a partition physically stored on disk?

Each broker-local partition replica is divided into log segments rather than one indefinitely growing file. A segment has a base offset and associated index files.

[kafka-reference:partition-segment-layout]

A simplified directory layout is:

```text
/kafka-logs/orders-0/
├── 00000000000000000000.log
├── 00000000000000000000.index
├── 00000000000000000000.timeindex
├── 00000000000001000000.log
├── 00000000000001000000.index
├── 00000000000001000000.timeindex
├── 00000000000002000000.log
├── 00000000000002000000.index
└── 00000000000002000000.timeindex
```

| File or segment state | Purpose |
| - | - |
| `.log` | Stores encoded record batches |
| `.index` | Sparse index from relative offsets to byte positions; reads may scan forward from an indexed position |
| `.timeindex` | Sparse timestamp-to-offset index used to locate records by time |
| Active segment | Receives new appends and remains readable |
| Closed segments | Retained history, eligible for policy-driven deletion or compaction when applicable |

The example uses illustrative base offsets, not a fixed million-record segment size. Other metadata files may exist, and configured log directories can differ. Segment rolling is controlled by factors such as size and time.

Indexes help locate records. Delete retention can remove old segments, while compaction rewrites eligible segments to discard superseded keyed records; it does not update old records in place.

## 8. How many partitions should you create?

Choose a count based on measured peak write/read throughput, required consumer parallelism, payload size, key distribution, broker capacity, growth, and ordering requirements.

A simplified starting estimate is:

```text
P = max(ceil(Tp / Rp), ceil(Tc / Rc))
```

| Variable | Meaning |
| - | - |
| P | Starting partition count, before extra headroom or parallelism constraints |
| Tp | Target producer throughput |
| Rp | Measured sustainable write throughput per partition |
| Tc | Target throughput for the consumer workload being sized |
| Rc | Measured sustainable processing throughput per partition for that workload |

Use consistent units and representative payloads, replication, acknowledgements, and hardware. Evaluate each required consumer workload and provision aggregate broker/network capacity for all readers and replicas.

[kafka-reference:partition-sizing-calculator]

With a shared target of 500,000 events/sec, hypothetical write capacity of 20,000 and read capacity of 10,000 events/sec per partition, the requirements are 25 and 50 partitions. Adding 30% to the larger requirement gives `ceil(50 × 1.30) = 65` partitions.

This is additional capacity above the target, not a claim of 30% spare utilization. Balanced keys and sufficient shared resources are assumptions. A single hot key remains in one partition under stable key routing; extra partitions alone cannot split it while preserving its per-key order.

## 9. Can partition counts increase or decrease?

**Increase: yes.** For an existing topic with fewer than twelve partitions:

```bash
kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --alter \
  --topic orders \
  --partitions 12
```

The command sets the total to twelve; it does not add twelve more. It is a shell example and has not been executed against a cluster.

**Decrease: not natively for an existing topic.** A typical approach is to create a topic with the desired partition count and migrate data with an explicit cutover and offset/ordering plan.

Increasing the count can change hash-based routing. Suppose the positive key hash is 17:

| Partition count | Calculation | Destination |
| - | - | - |
| 3 | 17 % 3 | Partition 2 |
| 6 | 17 % 6 | Partition 5 |
| 12 | 17 % 12 | Partition 5 |

The value 17 is a hypothetical hash, not the computed hash of any customer shown above. Existing records stay in their original partitions; later records for the same key may go elsewhere. Kafka does not merge those two logs into a per-key order, so expansion needs care when ordering matters.

## 10. What happens with too many partitions?

More partitions can increase broker memory usage, file descriptors, metadata, replica-management work, recovery time, and consumer coordination overhead. Costs depend on both logical partitions and replicas, as well as workload and implementation.

Too few partitions can limit distribution and standard consumer parallelism; too many can consume resources without increasing useful throughput. Benchmark and monitor instead of assuming more is always better.

## 11. Topic vs partition vs segment vs offset

| Component | Definition | Example |
| - | - | - |
| Topic | Named logical collection of events | orders |
| Partition | Independent ordered log within a topic | orders partition 0 |
| Segment | File-based subdivision of a partition replica's log | 00000000000000000000.log |
| Offset | Record position within a partition | 10501 |
| Replica | Copy of a partition on a broker | Partition 0 on Broker 2 |
| Broker | Server hosting partition replicas | Broker 1 |

## Interview-ready answer

A Kafka partition is an ordered, append-only log and a fundamental unit of storage, replication, ordering, and parallelism. Topics contain one or more partitions that can be distributed across brokers.

Records have partition-local offsets, and Kafka guarantees order within a partition rather than across a topic. Producers choose partitions using explicit selection, keys, or partitioner logic. Replicas provide fault tolerance without creating additional logical partitions.

Within a standard consumer group, each partition is assigned to at most one consumer at a time, so partition count bounds that group's partition-level parallelism. Partitions are stored as segments, and their count should balance measured capacity, key distribution, ordering, and operational overhead.
