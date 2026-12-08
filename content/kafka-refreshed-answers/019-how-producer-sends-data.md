# How does a producer send data to Kafka?

A producer discovers broker metadata, serializes a record, chooses its destination partition, buffers it in a partition-specific batch, and sends a Produce request to that partition's leader. The standard Java producer uses background network processing and reports completion through a future or callback.

It does not choose an arbitrary broker for each write or send application copies directly to all followers. Metadata tells it which broker currently leads the chosen partition.

## 1. Producer data flow

[kafka-reference:producer-send-lifecycle]

This is a conceptual Java-client lifecycle rather than a strict network trace. Metadata may already be cached, multiple operations overlap, and other client implementations can organize their internals differently.

## 2. Step-by-step explanation

**Step 1: Bootstrap and metadata discovery.**

Configure initial broker addresses, for example:

```properties
bootstrap.servers=broker1:9092,broker2:9092,broker3:9092
```

These are example hostnames to replace with reachable cluster endpoints. The producer uses an available bootstrap endpoint to discover relevant brokers, partitions, leader identities, and advertised addresses, then caches and refreshes metadata as needed.

An illustrative topic map is:

| Topic | Partition | Leader |
| - | - | - |
| orders | P0 | Broker 1 |
| orders | P1 | Broker 2 |
| orders | P2 | Broker 3 |
| orders | P3 | Broker 1 |
| orders | P4 | Broker 2 |
| orders | P5 | Broker 3 |

The bootstrap broker is not a proxy for every later request. Clients need access to the advertised broker endpoints relevant to their work; they do not perform a fresh full discovery for every record.

**Step 2: Create and submit a record.**

The Java fragments here assume a configured, open `KafkaProducer<String, String>` named `producer` and the appropriate imports for `ProducerRecord`, `RecordMetadata`, and `Future`. They are illustrative alternatives/stages, not one standalone application to paste together.

```java
ProducerRecord<String, String> record = new ProducerRecord<>(
    "orders",
    "customer101",
    "Order Created"
);

Future<RecordMetadata> pending = producer.send(record);
```

| Field | Value |
| - | - |
| Topic | orders |
| Key | customer101 |
| Value | Order Created |
| Partition | Selected by the producer, since no explicit partition was supplied |

The call enters the send path. A returned future represents pending completion, not proof that the broker already accepted the record; arrange to inspect it or use a callback.

**Step 3: Serialize key and value.**

Kafka records contain bytes. For string keys and values, configure:

```properties
key.serializer=org.apache.kafka.common.serialization.StringSerializer
value.serializer=org.apache.kafka.common.serialization.StringSerializer
```

JSON, Avro, Protobuf, and custom binary formats need suitable serialization and any associated schema-management setup. A Java object is not automatically encoded in one of those formats merely because it is passed to a producer.

**Step 4: Select the destination partition.**

| Condition | Selection behavior |
| - | - |
| Explicit valid partition supplied | Uses that destination rather than ordinary key-based selection |
| Custom partitioner configured, with no explicit destination | Uses its logic |
| Key supplied to the built-in keyed path | Hashes serialized key bytes unless keys are configured to be ignored |
| No effective routing key | Uses the client's keyless strategy, commonly designed to improve batching |

For the standard Java producer's built-in keyed path:

```text
partition = toPositive(murmur2(serializedKey)) % partitionCount
```

The algorithm and serialized bytes must match across clients if consistent key routing is required. `partitioner.ignore.keys=true`, a custom partitioner, or explicit partition selection can bypass ordinary keyed behavior.

Suppose a non-negative hash is 137 for illustration and the topic has six partitions:

```text
Illustrative hash = 137
Partition count  = 6
137 % 6          = 5
Destination      = orders-P5, led by Broker 3 in this example
```

137 is not a claimed Murmur2 result for `customer101`. Stable keys, serialization, partitioning rules, and partition count provide routing consistency; expanding partition count can change future key destinations.

**Step 5: Accumulate partition-specific batches.**

[kafka-reference:producer-partition-accumulator]

The producer can buffer several records for one topic-partition before sending a batch. It does not mix different partitions into a single partition batch.

| Configuration | Role |
| - | - |
| `batch.size` | Normal per-partition batch-byte target, not a universal record/request limit |
| `linger.ms` | Intentional batching wait for an incomplete batch; not an end-to-end delivery-time guarantee |
| `buffer.memory` | Batch-buffer budget, not a strict bound on the entire process's memory |
| `compression.type` | Compression used for record batches |

More time or larger batches can improve efficiency but may add latency or memory pressure. Existing buffer availability, key distribution, broker readiness, and request limits also matter.

**Step 6: Build and send broker requests.**

The background sender drains eligible batches to the current partition leaders. Batch fullness, elapsed linger, or `flush()` can make data ready to send, but connection readiness, retries, in-flight limits, and backpressure still affect when a request actually leaves.

[kafka-reference:producer-broker-request-batches]

Ready batches for several partitions led by the same broker can share a Produce request. The application still calls `send()` for each record; batch count and network-request count are different concepts.

`flush()` makes earlier buffered records ready and waits for their completion, which can be success or failure. It does not make failed deliveries successful or replace checking their futures/callbacks. Do not call it from the Java producer's send callback.

**Step 7: Broker append and replication.**

The leader validates the request, appends accepted records, assigns offsets, and tracks replication. Followers initiate fetches and copy the returned records to their local logs. Producer completion depends on the acknowledgement policy.

The producer does not fan each write out to follower brokers. Appending is also not equivalent to forcing an individual physical-disk fsync for every record.

**Step 8: Report acknowledgement or failure.**

| Configuration | Completion meaning |
| - | - |
| `acks=0` | No broker acknowledgement awaited; local completion does not prove broker receipt |
| `acks=1` | Leader acknowledges its append, without waiting for full follower replication |
| `acks=all` | Current ISR replication requirements must be met, subject to minimum ISR |

The leader counts as an ISR member. With three current ISR members and minimum ISR two, `acks=all` still requires the current three members, rather than exactly two.

Successful acknowledged delivery can return `RecordMetadata` with topic, partition, offset, and timestamp information where available. For example:

```text
Topic: orders
Partition: 5
Offset: 10582
```

This is illustrative metadata, not output from a running cluster. With `acks=0`, broker-assigned delivery metadata is not confirmed and the offset is reported as unavailable (`-1`) in the Java client.

Eligible failures may be retried within retry and delivery-time limits. Non-retriable failures, exhausted deadlines, or unavailable resources can still end the send with an error. Idempotence with compatible settings protects producer retries; it does not deduplicate arbitrary application resends.

## 3. Synchronous or asynchronous?

The Java send API is asynchronous; callers can choose to wait on its result. The following snippets are alternatives, so running all of them for one business event would publish that event multiple times.

**Asynchronous, retaining the future:**

```java
Future<RecordMetadata> pending = producer.send(record);
// Continue useful work, then inspect completion/failure at the appropriate time.
```

**Asynchronous with callback:**

```java
producer.send(record, (metadata, error) -> {
    if (error != null) {
        error.printStackTrace();
    } else {
        System.out.println(metadata.offset());
    }
});
```

The callback reports completion under the configured `acks` policy. Printing an error is only a demonstration, not a complete production failure policy. Keep callbacks lightweight; Java producer callbacks generally run on the producer I/O thread.

**Waiting for a send result:**

```java
RecordMetadata metadata = producer.send(record).get();
```

This waits for completion or an exception, rather than making the underlying client use a different transport. Handle checked exceptions and preserve appropriate shutdown/error behavior in the calling application.

| Feature | Waiting after every send | Keeping asynchronous sends in progress |
| - | - | - |
| Application blocking | Waits for each result | Normally overlaps work, with possible metadata/buffer blocking |
| Throughput opportunity | Serial waiting can limit concurrency | Can use batching and pipelining when resources permit |
| Batching opportunity | Can be reduced by serial waiting | More opportunities with sufficient traffic and compatible settings |
| Error handling | Immediate send failure or exception on the waited future | Immediate failures plus callback/future completion |
| High-throughput use | Often unsuitable as a per-record serial pattern | Usually appropriate with bounded buffering and error handling |

Even asynchronous `send()` can wait for metadata and buffer allocation. Applicable waits are bounded by `max.block.ms`; time in user serializers or partitioners is not included in that timeout. `delivery.timeout.ms` instead bounds asynchronous delivery completion after `send()` returns, including applicable batching, acknowledgement, and retry time.

Close the producer when finished and implement bounded in-flight work. Returning from `send()` or initiating shutdown alone is not a substitute for a reliable application-level completion policy. No Java snippets here have been executed against Kafka.

## 4. What if the partition leader changes?

If Broker 3 fails while leading partition 5, the controller can elect an eligible replacement. The producer refreshes metadata and retries eligible failures against the new leader within its configured limits.

Applications normally do not manually rewrite the destination broker for each election. They must still handle final errors: failover may take time, no suitable leader may be available, and not every error is retriable.

Logical partition IDs stay the same; leader location changes. Retry ordering and duplicate protection depend on producer configuration. A clean recovery with eligible replicas preserves committed data; unsafe recovery policies can have different consequences.

## 5. What enables high throughput?

| Mechanism | Benefit, when conditions support it |
| - | - |
| Asynchronous sending | Overlaps useful work and multiple deliveries |
| Batching | Amortizes per-request and per-record processing costs |
| Compression | Can reduce bytes at a CPU/latency trade-off |
| Partition distribution | Uses different leaders and brokers for independent work |
| Persistent connections | Avoids reconnecting for each record |
| Pipelining | Keeps compatible requests outstanding within limits |
| Metadata caching | Avoids full rediscovery on every send |

Hot keys, undersized batches, exhausted client buffers, broker saturation, and slow downstream systems can still limit the workload. Neither asynchronous calls nor extra partitions guarantee a fixed rate.

## Interview-ready answer

A producer uses bootstrap servers to discover partition leaders and caches that metadata. On `send()`, it serializes the key and value, selects a partition, and buffers the record in a partition-specific batch. A background sender sends eligible batches directly to their leader brokers, possibly grouping several partition batches into one request.

Brokers append records, assign offsets, and replicate through follower fetches. Futures or callbacks report success/failure under the selected acknowledgement policy, and the producer handles eligible retries and metadata refreshes within configured limits. Asynchronous sending supports throughput, but callers must still handle blocking conditions, final errors, and shutdown correctly.
