# Can one consumer read from multiple topics?

**Yes. One Kafka consumer can subscribe to several topics and fetch records from its assigned partitions across those topics.** Under standard group-managed subscriptions, the group's membership, subscriptions, and assignor determine which topic-partitions each member owns.

Reading multiple topics does not automatically create parallel application processing, and a consumer in a larger group is not guaranteed to own every partition of every subscribed topic.

## 1. Example: three topics, seven topic-partitions

Consider orders with three partitions, payments with two, and shipments with two. If there is one eligible consumer in the group, it can own all seven topic-partitions after assignment settles.

[kafka-reference:consumer-multiple-topic-assignment]

Partition zero of orders and partition zero of payments are different topic-partitions. Their offsets and ordering are independent, even though both partitions have the number zero.

## 2. Java implementation

The following excerpt assumes consumer is an already configured KafkaConsumer<String, String>, with appropriate brokers, group.id, deserializers, and offset settings:

```java
consumer.subscribe(
    Arrays.asList("orders", "payments", "shipments")
);

try {
    while (true) {
        ConsumerRecords<String, String> records =
            consumer.poll(Duration.ofMillis(100));

        for (ConsumerRecord<String, String> record : records) {
            System.out.println(
                record.topic() + " | " +
                record.partition() + " | " +
                record.value()
            );
        }
    }
} finally {
    consumer.close();
}
```

Use the Kafka consumer classes, java.util.Arrays, and java.time.Duration imports. The excerpt shows subscription and polling rather than a complete application lifecycle: provide a shutdown mechanism and appropriate error handling. For example, another thread can use wakeup() to interrupt a blocking poll, with suitable handling in the owning thread.

Printing records does not define a production commit protocol. Commit positions according to successfully completed processing and the required delivery guarantees. Avoid treating a fetched batch as proof that its business effects have committed.

## 3. Subscription and assignment methods

| Java API | Behavior |
| - | - |
| subscribe(Collection<String>) | Subscribe to named topics and receive dynamically assigned partitions; a List<String> can be passed |
| subscribe(Pattern) | Subscribe to matching topics using a Java regular expression; matching is refreshed periodically |
| assign(Collection<TopicPartition>) | Manually select explicit topic-partitions across one or several topics; bypass group-managed assignment |
| subscribe(SubscriptionPattern) | Kafka 4.1 also documents this consumer-protocol-specific regex overload, requiring RE2/J-compatible syntax |

[kafka-reference:consumer-subscription-assignment-modes]

### Pattern-based subscription

```java
consumer.subscribe(
    Pattern.compile("events-.*")
);
```

With java.util.regex.Pattern, this can discover matching topics such as events-orders, events-payments, and events-users. Discovery is periodic rather than instantaneous, and matching topics still need to be available and authorized.

The separate org.apache.kafka.clients.consumer.SubscriptionPattern overload is supported under the CONSUMER group protocol in the Kafka 4.1 API. It is a different type with its own regex compatibility requirements; check the client and broker versions in use.

### Manual assignment across topics

```java
consumer.assign(Arrays.asList(
    new TopicPartition("orders", 0),
    new TopicPartition("payments", 1),
    new TopicPartition("shipments", 0)
));
```

Use org.apache.kafka.common.TopicPartition. This selects three specific topic-partitions, not every partition of those topics. Manual assignment does not automatically redistribute ownership when another consumer joins or leaves, or automatically add new partitions. The application manages that selection.

Treat the snippets as alternatives. Do not combine manual assign() with a group-managed subscribe() on the same consumer without explicitly changing modes, such as by unsubscribing first. Subscriptions and manual assignment are not incremental additions: a new topic-list subscription or assignment replaces the previous selection for that mode.

## 4. Important considerations

- **Offsets:** Standard committed progress is keyed by consumer group and topic-partition. Positions are independent across topics and partitions.
- **Ordering:** Kafka provides log order within a partition, not a global ordering across topics or partitions. Asynchronous application work can also reorder completed effects.
- **Parallelism:** One poll loop can fetch from multiple assigned partitions without creating a processing thread for each topic. Design application concurrency deliberately.
- **Rebalancing:** Under group-managed subscriptions, membership and relevant topic changes can change assignments. Manual assignment bypasses that automatic mechanism.
- **Thread safety:** A standard Java KafkaConsumer is not thread-safe. Keep ordinary consumer operations under the owning thread's control; wakeup() is a documented cross-thread exception.
- **Shared capacity:** A high-volume topic or slow processing can delay work from other topics handled by the same consumer. More consumers or separate groups can be evaluated according to the workload.
- **Decoding:** The consumer's configured deserializers must handle the subscribed topics' record formats, or the application needs an appropriate topic-aware decoding approach.

## 5. Interview-ready answer

Yes. A single Kafka consumer can subscribe to multiple topics and consume from its assigned partitions across them. With only one eligible member in a standard group, it can own all partitions of those topics; with more members, assignments are shared according to subscriptions and the assignor.

Progress and ordering remain topic-partition-specific, and reading several topics does not automatically provide parallel processing. Topic lists and regex subscriptions use group-managed assignment, while assign() manually selects partitions and bypasses automatic group rebalancing.
