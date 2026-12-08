# What is a Kafka consumer group?

A Kafka consumer group is a **set of consumers sharing a `group.id` that divide the work of reading subscribed topic partitions**. Within a standard subscription-based group, a partition is assigned to at most one member at a time; a member can own several partitions.

Groups provide distributed consumption and recoverable assignment. Separate group IDs maintain separate progress, while members using the same ID participate in the same group within that cluster.

## 1. Consumer group architecture

| Parameter | Example |
| - | - |
| Topic | orders |
| Partitions | 6 |
| Consumer group ID | order-processing |
| Consumers | 3 |

[kafka-reference:consumer-group-architecture]

One possible assignment is:

| Consumer | Partitions |
| - | - |
| Consumer 1 | P0, P1 |
| Consumer 2 | P2, P3 |
| Consumer 3 | P4, P5 |

Members can process their different partitions concurrently. This is partition ownership, not a promise that every member completes records in timestamp order or that a business event is executed only once.

These rules describe standard consumer groups using managed subscriptions. Share groups use different record-sharing semantics, and manually assigned consumers bypass normal group assignment.

## 2. Why use consumer groups?

| Feature | Benefit and condition |
| - | - |
| Parallel processing | Members divide independent partition work |
| Scalability | More members can help while there are assignable partitions and downstream capacity |
| Assignment balancing | The configured mechanism distributes eligible partitions among members |
| Failure recovery | Lost membership can trigger assignment to surviving members |
| Offset management | Each group can store its own restart positions |
| Independent applications | Different group IDs can read the same retained topic independently |

Independence of group progress is not isolation from shared broker, network, or sink bottlenecks. All readers still consume resources.

## 3. Partitions and consumer count

[kafka-reference:partition-consumer-assignment]

The earlier diagram uses a contiguous assignment; this simulator uses an illustrative round-robin allocation. Neither predicts every assignor's exact output.

For six partitions and members all subscribed to that one topic:

| Partitions | Consumers | Balanced illustrative result |
| - | - | - |
| 6 | 1 | One member owns all six |
| 6 | 2 | Three partitions per member |
| 6 | 3 | Two partitions per member |
| 6 | 6 | One partition per member |
| 6 | 10 | Six active for this topic, four without an assignment |

Adding members above this topic's partition count cannot increase its standard-group partition assignments. A group subscribing to other topics may give those members useful work elsewhere.

Partition count is not a universal processing-task count. For example, Spark Structured Streaming can split Kafka offset ranges into multiple input tasks and keeps recovery progress in its own checkpoint.

## 4. Can separate groups consume the same topic?

Yes. Each group can read retained records according to its subscriptions, starting/committed offsets, permissions, and isolation settings:

[kafka-reference:consumer-groups-independent]

| Group | Example responsibility |
| - | - |
| analytics-group | Reporting |
| fraud-detection-group | Fraud signals |
| billing-group | Billing events |
| notification-group | Notifications |
| data-lake-group | Lake ingestion |

Kafka does not store a separate full topic copy for each group. Groups have separate progress metadata, and their members divide the group's assignments.

| Messaging pattern | Kafka arrangement |
| - | - |
| Shared-work queue style | Several consumers in one standard group divide partitions |
| Publish-subscribe style | Independent groups can each read the stream |

These are consumption patterns, not a claim that records are deleted after acknowledgement. Kafka retention/compaction governs data availability. A new group starting at the latest position will not automatically read all history.

## 5. What happens when a consumer fails?

[kafka-reference:consumer-group-failover]

When Consumer 2 loses membership, its partitions can move to surviving members after group coordination. Rebalancing can be triggered by joins, departures, detected failures, applicable poll/session timeouts, subscription changes, or new subscribed partitions.

Timing and pause behavior depend on protocol, assignor, and static membership. Do not assume every membership change stops all consumers simultaneously or that failure detection is instantaneous.

Assignment recovery is not exactly-once business execution. A consumer may process a record and fail before committing its offset, causing replay. An old worker may also continue external work after ownership changes unless the application fences or otherwise protects those effects.

## 6. How are group offsets managed?

Kafka-managed committed offsets are stored in the replicated internal `__consumer_offsets` topic, keyed by group and topic-partition. A committed offset conventionally names the **next position to read**, rather than the last record already completed.

[kafka-reference:consumer-group-offsets]

With a valid committed position, a replacement member can resume there. Committing after successful synchronous processing supports replay of unfinished work, but a failure between an external effect and the commit can still duplicate that effect. Committing ahead of successful processing can instead skip intended work.

The current consumer position and committed position differ: polling advances the client position, while commits separately update restart metadata. Neither automatically proves an external sink finished its work.

Required data must remain retained. If a commit is absent or no longer valid, configured offset-reset behavior applies or an error is raised. Frameworks may manage recovery positions outside Kafka; do not assume Kafka commits describe every application's progress.

## 7. What is the group coordinator?

The coordinator is the broker serving a particular group's coordination. Clients discover it through Kafka's coordinator-discovery mechanism. Group IDs map to partitions of `__consumer_offsets`, whose leadership determines the broker serving that coordination responsibility.

| Component | Responsibility |
| - | - |
| KRaft controller | Cluster metadata and partition leadership coordination |
| Group coordinator | Group membership/protocol coordination and committed-offset requests |
| Data partition leader | Serves the topic partition's data |
| Consumer | Fetches records and performs application processing |

The coordinator need not lead the data partitions that group members read. Coordinating a group does not mean proxying all of its record fetches.

In the classic protocol, client-side assignment mechanisms participate in the rebalance. In the newer consumer protocol, assignment is server-side. Both are different from the controller choosing topic replica leaders.

## 8. Java consumer example

This bounded demonstration makes up to ten poll calls, processes returned records synchronously by printing them, commits after each completed batch, and closes the consumer:

```java
import java.time.Duration;
import java.util.Collections;
import java.util.Properties;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.ConsumerRecords;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.serialization.StringDeserializer;

public class OrderConsumer {
    public static void main(String[] args) {
        Properties props = new Properties();
        props.put("bootstrap.servers", "localhost:9092");
        props.put("group.id", "order-processing");
        props.put("group.protocol", "classic");
        props.put("key.deserializer", StringDeserializer.class.getName());
        props.put("value.deserializer", StringDeserializer.class.getName());
        props.put("enable.auto.commit", "false");
        props.put("auto.offset.reset", "earliest");

        try (KafkaConsumer<String, String> consumer = new KafkaConsumer<>(props)) {
            consumer.subscribe(Collections.singletonList("orders"));

            for (int batch = 0; batch < 10; batch++) {
                ConsumerRecords<String, String> records =
                    consumer.poll(Duration.ofSeconds(1));

                for (ConsumerRecord<String, String> record : records) {
                    System.out.println(record.value());
                }

                consumer.commitSync();
            }
        }
    }
}
```

While three instances run concurrently with the same `group.id`, they participate in one group. Assignment occurs through subscription/poll coordination; `subscribe()` does not immediately return a final assignment.

`earliest` applies when there is no valid committed offset; it does not override an existing valid commit on every restart. This example assumes a compatible Java client, reachable Kafka, the expected string format, and appropriate permissions. It has not been executed against Kafka.

Printing is only demonstration processing. Real synchronous work must succeed before committing; asynchronous work needs explicit completion tracking and safe per-partition commit positions. Commit failures and rebalances need handling, and external writes need replay protection where duplicates are unacceptable.

A production service normally uses a long-running loop with controlled shutdown rather than ten poll calls. The Java consumer is generally not thread-safe; use its supported `wakeup()` mechanism when another thread must interrupt blocking consumption, and close it on the consumer's owning thread.

## 9. Important group configurations

| Configuration | Purpose |
| - | - |
| `group.id` | Group identity shared by participating members |
| `enable.auto.commit` | Enables periodic Kafka offset commits; not proof of business processing completion |
| `auto.offset.reset` | Behavior when no valid committed offset exists |
| `session.timeout.ms` | Classic-protocol client session timeout, within broker limits |
| `heartbeat.interval.ms` | Classic-protocol heartbeat interval |
| `max.poll.interval.ms` | Application poll-interval limit, with protocol/static-membership nuances |
| `max.poll.records` | Maximum records returned by one poll, not an overall fetch-buffer size or rate limit |
| `partition.assignment.strategy` | Classic-protocol client assignment strategy configuration |
| `group.instance.id` | Static membership identity; must be unique per instance within a group |
| `group.protocol` | Selects classic or the newer consumer group protocol when supported |
| `group.remote.assignor` | Optional server-side assignor selection under the consumer protocol |

With `group.protocol=consumer`, heartbeat and session timing are broker-controlled through `group.consumer.heartbeat.interval.ms` and `group.consumer.session.timeout.ms`. The classic heartbeat/session/assignment client settings do not apply in the same way; check the deployed version and protocol before tuning.

## 10. Interview follow-ups

| Question | Answer |
| - | - |
| Can two members own the same partition simultaneously? | Not in a settled standard group-managed assignment; overlapping old/new application effects still need protection. |
| Can one consumer own multiple partitions? | Yes. |
| Can different groups read the same partition? | Yes, with independent progress. |
| Can a group subscribe to multiple topics? | Yes, subject to member subscriptions and assignment rules. |
| Can consumers outnumber partitions? | Yes; some may have no work for that topic, though other subscribed topics may supply work. |
| Does reading delete the record? | No; retention/compaction governs removal. |
| Does each group get another full record copy? | No; separate progress does not duplicate the stored topic per group. |
| Does a group guarantee exactly-once processing? | No; commit strategy, application effects, and appropriate transactions/replay protection matter. |
| What if all members stop? | Data remains subject to retention/compaction, and committed-offset retention also matters for later recovery. |
| Can a new group read old records? | Yes, if retained and its configured/selected starting positions include them. |

## Interview-ready answer

A standard Kafka consumer group consists of consumers sharing a group ID that divide subscribed topic partitions. Each partition is assigned to at most one member at a time, and a member can own several partitions. This provides distributed consumption and assignment recovery when membership changes.

Groups maintain separate committed restart positions, allowing different applications to read the same retained stream. The coordinator manages group protocol and offsets; data comes from the relevant partition brokers. Consumer count helps only within available assignments and resources, and group ownership alone does not guarantee exactly-once business processing.
