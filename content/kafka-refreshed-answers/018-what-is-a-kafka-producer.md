# What is a Kafka producer?

A Kafka producer is a **client application or client component that publishes records to Kafka topics**. Producers can run in microservices, CDC connectors, device gateways, log collectors, or streaming applications.

The application uses a producer client to encode records, choose partitions, and send data to the appropriate leaders. Kafka brokers store and replicate the data; the producer does not write every replica itself.

## 1. Kafka producer architecture

[kafka-reference:producer-client-architecture]

The producer communicates with brokers using cluster metadata. Bootstrap addresses support initial discovery; they are not necessarily the brokers that handle every later produce request.

Batching, background network communication, and persistent connections can amortize request overhead. The internal terminology below primarily describes the standard Java producer; other client implementations can differ.

## 2. What does a producer record contain?

| Component | Description |
| - | - |
| Topic | Destination topic |
| Key | Optional serialized key, commonly used for partition selection and per-key locality |
| Value | Serialized payload; can be null, such as a keyed compaction tombstone |
| Partition | Optional explicit destination partition |
| Timestamp | Optional record timestamp; producer creation time or broker append-time behavior depends on configuration |
| Headers | Optional record metadata supplied as header key/value pairs |

For example, the value could contain an order event:

```json
{
  "order_id": "ORD1001",
  "customer_id": "C101",
  "amount": 2500,
  "status": "CREATED"
}
```

The application can publish it to `orders` with the separate Kafka record key `C101`. Merely including `customer_id` in JSON does not automatically set the Kafka key.

Consistent serialized key bytes, partitioning rules, and partition count keep a customer's events in the same partition when keyed routing is used. Explicit partition selection or a configured override can change that behavior. Per-key locality supports log order, not automatic business-event chronology among concurrent producers.

The broker assigns the record's offset when it is appended. Offset is returned in successful delivery metadata where available; it is not an application-supplied field of `ProducerRecord`.

## 3. How does the producer work internally?

[kafka-reference:producer-send-lifecycle]

The Java producer accumulates records by destination partition and a background sender builds requests. A request can include several batches for partitions led by the same broker. The application still calls `send()` per record; batching does not remove those calls or require every record to be sent alone.

`send()` normally returns a future after buffering the record. It can block while waiting for metadata or free buffer space, with applicable waits controlled by `max.block.ms`. Serialization and partitioner work are also on the calling path and are not simply eliminated by the asynchronous API.

Delivery can fail immediately or complete later with an error. Inspect futures or callbacks; merely invoking `send()` is not proof of successful broker storage. With `acks=0`, even successful client completion does not confirm broker receipt.

## 4. Important internal components

| Component | Responsibility in the Java producer |
| - | - |
| Serializer | Converts keys and values into bytes |
| Partitioner | Selects a partition when not explicitly supplied, subject to configured rules |
| Metadata management | Tracks topics, partitions, brokers, and leader changes |
| Record accumulator | Maintains partition-specific pending batches |
| Sender | Performs background request processing and communication |
| Buffer pool | Supplies batch-buffer memory |
| Retry handling | Retries eligible failures within configured delivery limits |
| Callback/future completion | Reports delivery metadata or an error |

Keep callbacks lightweight: Java producer callbacks generally execute on the producer's I/O thread. Blocking them with slow external work can delay other delivery processing. Handle application-level sequencing and backpressure separately.

## 5. Important producer configurations

| Configuration | Purpose |
| - | - |
| `bootstrap.servers` | Initial addresses used to discover the cluster |
| `key.serializer` | Encodes keys |
| `value.serializer` | Encodes values |
| `acks` | Sets the broker acknowledgement requirement |
| `batch.size` | Controls the normal per-partition batch-byte target; not a universal record-size limit |
| `linger.ms` | Allows batching time; not an end-to-end latency guarantee |
| `buffer.memory` | Controls the producer's batch-buffer budget; not a strict bound on all process memory |
| `compression.type` | Selects record-batch compression |
| `retries` | Controls eligible retry attempts, also bounded by delivery timing |
| `enable.idempotence` | Protects compatible producer retries against duplicate appends |
| `max.in.flight.requests.per.connection` | Limits outstanding requests per connection and interacts with retry ordering |
| `delivery.timeout.ms` | Bounds delivery completion after `send()` returns, including applicable batching, request, and retry time |

Also distinguish `max.block.ms`, which controls applicable metadata/buffer blocking on producer calls, from asynchronous delivery timing. Configure compatible values and verify client-version behavior rather than copying defaults from another release.

Idempotence requires compatible settings, including `acks=all`, positive retries, and at most five in-flight requests per connection in the standard Java client. Explicit conflicts can cause configuration errors. It does not automatically deduplicate an application resending a business event after a restart.

## 6. Producer acknowledgements and reliability

[kafka-reference:producer-acknowledgement-options]

An example producer configuration is:

```properties
acks=all
enable.idempotence=true
```

For a new illustrative topic with RF3 and minimum ISR 2:

```bash
kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --create \
  --topic orders \
  --partitions 3 \
  --replication-factor 3 \
  --config min.insync.replicas=2
```

Replication factor is a creation flag here, not an ordinary `replication.factor=3` topic property. The command requires at least three eligible brokers. Changing an existing topic's replica count uses reassignment.

The leader is included in ISR. If three replicas are currently in sync, `acks=all` requires their replication acknowledgement even when minimum ISR is two. Offline assigned copies do not automatically have to acknowledge, and an append acknowledgement does not mean every replica fsyncs each record individually.

Transactions provide additional Kafka-level atomic publishing capabilities when correctly configured and used, with consumer isolation also relevant. Idempotence alone is not a complete end-to-end exactly-once guarantee for arbitrary external systems.

## 7. Java producer example

With a compatible Kafka client dependency and a reachable cluster, this class sends one string record, reports callback status, and waits for delivery failure/success before exiting:

```java
import java.util.Properties;
import java.util.concurrent.Future;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.clients.producer.RecordMetadata;
import org.apache.kafka.common.serialization.StringSerializer;

public class OrderProducer {
    public static void main(String[] args) throws Exception {
        Properties props = new Properties();
        props.put("bootstrap.servers", "localhost:9092");
        props.put("key.serializer", StringSerializer.class.getName());
        props.put("value.serializer", StringSerializer.class.getName());
        props.put("acks", "all");
        props.put("enable.idempotence", "true");

        try (KafkaProducer<String, String> producer = new KafkaProducer<>(props)) {
            ProducerRecord<String, String> record = new ProducerRecord<>(
                "orders", "C101", "Order Created"
            );

            Future<RecordMetadata> delivery = producer.send(record, (metadata, error) -> {
                if (error != null) {
                    error.printStackTrace();
                } else {
                    System.out.println(
                        "Partition: " + metadata.partition()
                        + ", Offset: " + metadata.offset()
                    );
                }
            });

            delivery.get();
        }
    }
}
```

This example's value is the plain string `Order Created`, not the earlier JSON event. The key is supplied separately as `C101`.

The blocking `get()` is deliberate for this single-record demonstration: an asynchronous failure also reaches `main` instead of only being printed. A high-throughput application would normally keep a bounded number of sends in progress and handle completions without blocking after every record. Try-with-resources closes the producer; real deployments also need appropriate security and operational error handling.

The Java example and topic command have not been executed against Kafka.

## 8. How producers achieve high throughput

- **Partition-specific batching:** Amortizes overhead across records; a request can contain multiple batches.
- **Asynchronous sending:** Allows useful work and multiple sends to overlap rather than waiting for each acknowledgement.
- **Compression:** Can reduce bytes at a CPU and latency cost that depends on payloads and settings.
- **Partition distribution:** Can use several leaders and brokers when traffic is suitably distributed.
- **Persistent connections:** Avoids reconnecting for every record.
- **Pipelining:** Keeps multiple compatible requests in flight without exceeding resource or reliability constraints.

None of these removes backpressure or guarantees a throughput rate. Excessively scattered keys, small batches, hot partitions, slow brokers, and unbounded application queues can still limit performance.

## 9. Does a producer send every record to all brokers?

No. In this illustrative placement:

| Destination partition | Leader broker |
| - | - |
| Partition 0 | Broker 1 |
| Partition 1 | Broker 2 |
| Partition 2 | Broker 3 |

A record selected for partition 1 goes to Broker 2. Followers replicate by fetching from the leader; the application producer does not fan the record out to follower brokers.

The producer may communicate with several brokers for different partitions, metadata, or coordination. Leadership can change, so it refreshes metadata and handles applicable retries rather than treating broker addresses as permanent partition ownership.

## Interview-ready answer

A Kafka producer is a client that publishes records to topics. It discovers cluster metadata, serializes keys and values, selects partitions, batches records, and sends requests to the appropriate partition leaders. In the Java client, network sending occurs in the background, with completion reported through futures and callbacks.

Batching, compression, persistent connections, and partition-level concurrency support throughput. Acknowledgements, compatible retries, idempotence, and correctly used transactions provide different reliability mechanisms. The producer publishes; brokers store and replicate. Applications must still check failures and meet their own sequencing and recovery requirements.
