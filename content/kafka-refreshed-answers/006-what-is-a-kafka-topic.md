# What is a Kafka topic?

A Kafka topic is a **named logical stream of related events**. Producers publish records to a topic, and consumers read those records. A topic contains one or more partitions, each of which is an ordered, append-only log.

For example, an e-commerce application might use separate topics for orders, payments, customer activity, and inventory updates.

## 1. Kafka topic architecture

[kafka-reference:topic-architecture]

A topic organizes events logically. Its partitions are the units of ordered storage and distribution across brokers; replicas provide additional copies of those partitions.

Applications can subscribe independently through separate consumer groups. Within a standard consumer group, partitions are assigned among its consumers rather than every consumer receiving every record.

## 2. Internal structure of a Kafka topic

Consider a topic named `orders` with three partitions.

[kafka-reference:topic-orders-log]

Each partition has its own offset sequence. Offset 3 in partition 0 and offset 3 in partition 1 identify different records; their offset values do not establish an order between the partitions.

- New records are appended at the end of a partition; existing records are not updated in place.
- Ordering is guaranteed within a partition, not across the entire topic.
- An offset identifies a position within a particular topic partition, subject to that topic's lifecycle.
- Retention and compaction can remove records and leave gaps in the retained offsets.
- Reading a record does not delete it. Separate consumer groups can read the same retained records at different speeds.

Append-only describes the write model. It does not mean Kafka keeps every record permanently: cleanup policies can delete old segments or compact older values.

## 3. What does a Kafka record contain?

The application supplies a key, value, and optional metadata; the record also has a partition and an assigned offset when stored.

| Component | Description |
| - | - |
| Key | Optional serialized key, often used by a partitioner to select a partition |
| Value | Serialized message payload; it can also be null, as with a compaction tombstone |
| Timestamp | Producer creation timestamp or broker append timestamp, depending on configuration; not necessarily the business event-time field |
| Headers | Optional key/value metadata attached to the record |
| Partition | The topic partition containing the record |
| Offset | Position assigned within that partition's log |

For example, the message value could be JSON:

```json
{
  "order_id": "ORD101",
  "customer_id": "CUST501",
  "amount": 2500,
  "status": "PLACED"
}
```

The producer could separately set the record key to `CUST501`. Under stable key partitioning and a stable partition count, this routes that customer's events to the same partition. Merely including `customer_id` inside the JSON value does not make it the Kafka key.

Kafka stores serialized bytes rather than imposing this JSON structure. Partition and offset are record metadata, not fields Kafka automatically inserts into the JSON payload.

## 4. How is a topic distributed across brokers?

A topic's partitions and replicas can span multiple brokers. Consider `orders` with three partitions, replication factor three, and three brokers.

[kafka-reference:topic-replica-placement]

There are **three logical partitions and nine total partition replicas**, including the leaders. Replication factor three means three copies of each partition, not three followers in addition to a leader.

The leader handles writes for its partition, and followers replicate it. An eligible in-sync replica can take over after a leader failure. Availability and durability depend on replica health, leader election, producer acknowledgements, and minimum in-sync replica settings.

Replication does not create nine independent input partitions or nine partition assignments within a standard consumer group. Partition count and replica count serve different purposes.

## 5. How do you create a Kafka topic?

Using Kafka's shell command-line utility:

```bash
kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --create \
  --topic orders \
  --partitions 3 \
  --replication-factor 3
```

This requires at least three available brokers to place three replicas of each partition on distinct brokers. Connection security and permissions must also be configured for the cluster.

List topics:

```bash
kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --list
```

Describe the topic, including partition leaders, replicas, and in-sync replicas:

```bash
kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --describe \
  --topic orders
```

These are shell examples, not commands executed against a running cluster.

## 6. Important creation settings and topic configurations

| Setting | Purpose |
| - | - |
| `--partitions` | Creation parameter specifying the number of partitions |
| `--replication-factor` | Creation parameter specifying copies per partition, including the leader |
| `retention.ms` | Time-based retention under the delete policy |
| `retention.bytes` | Size-based retention per partition under the delete policy |
| `cleanup.policy` | Selects delete, compact, or both policies |
| `segment.bytes` | Controls log-segment size and rolling |
| `min.insync.replicas` | Minimum in-sync replicas required for successful writes when the producer uses `acks=all` |
| `max.message.bytes` | Largest accepted record batch after compression, when compression is enabled |

`--partitions` and `--replication-factor` are creation flags, not ordinary topic properties passed through `--config`. In particular, do not treat `replication.factor` as a standard topic configuration. Changing replica counts uses partition reassignment.

`min.insync.replicas=2` does not mean `acks=all` waits for exactly two replicas; it sets the minimum ISR requirement. Producer request limits and consumer fetch settings must also be compatible with the accepted record sizes.

## 7. Kafka topic retention and compaction

Kafka does not remove a record simply because a consumer acknowledges or reads it. Cleanup follows the topic policy.

**Delete policy** removes old log segments based on time or size limits:

```properties
cleanup.policy=delete
```

Deletion is segment-based and asynchronous, rather than a precise expiration timer for each record. A size limit applies per partition. Consumers must read or replay data before it becomes unavailable.

**Compaction policy** eventually removes older records for the same key, preserving the latest value for that key subject to deletion markers:

```properties
cleanup.policy=compact
```

Compaction requires meaningful record keys. A keyed record with a null value is a tombstone representing deletion; tombstones can themselves be removed after their retention period. Older values can remain until cleaning runs, so a compacted topic is not an immediately deduplicated table.

Delete policies suit event histories and logs with bounded retention. Compaction suits CDC, configuration changes, and rebuilding the latest entity state. With `cleanup.policy=compact,delete`, time/size retention can also remove the latest retained value; it is not an indefinite latest-state archive.

## 8. Topic vs partition vs broker

| Component | Responsibility |
| - | - |
| Topic | Named logical grouping of related events |
| Partition | Ordered append-only log of records within a topic |
| Segment | Physical file-based subdivision of a partition log |
| Broker | Kafka server hosting partition replicas |
| Offset | Record position within one topic partition |
| Cluster | Collection of Kafka servers working together |

## 9. Practical data engineering example

A configured Debezium connector captures PostgreSQL changes and publishes them to Kafka. Each source table can have its own topic, although topic naming and routing depend on connector configuration.

Spark Structured Streaming can consume those topics, process insert/update/delete events, and write to a data lake. Correct schema handling, delete handling, checkpoints, and replay-safe sink writes are application responsibilities; creating a topic does not implement them automatically.

## Interview-ready answer

A Kafka topic is a named logical stream of related events to which producers publish and from which consumers read. It is divided into partitions, each an ordered, append-only log with its own offsets.

Partitions can be distributed and replicated across brokers for parallelism and fault tolerance. Kafka retains records according to cleanup policies, allowing independent consumer groups to consume and replay records while they remain available.

**A topic organizes events; a partition defines their ordering, storage, replication, and standard consumer-group parallelism.**
