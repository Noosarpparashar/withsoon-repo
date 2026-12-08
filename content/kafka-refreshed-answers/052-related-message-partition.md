# How do you ensure related messages go to the same partition?

**Give related events the same non-null message key and use consistent key-aware partitioning.** For example, key banking events by account_id so that one account's events share a partition sequence.

The producers must agree on the topic, serialized key bytes, partitioning algorithm, and partition count. A matching key value alone is insufficient if clients use different routing rules.

## 1. Key-based partitioning

The Kafka Java producer's built-in keyed routing uses Murmur2 over the serialized key bytes, converts the result to a non-negative value, and applies the partition-count remainder:

```text
partition = toPositive(murmur2(serializedKey)) % numberOfPartitions
```

This describes built-in key-aware routing, not every Kafka client or custom partitioner. An explicit partition, a key-ignoring setting, or a custom partitioner can override key-based selection.

## 2. Banking example

Suppose bank-transactions has three partitions. The following destinations are illustrative, not computed Murmur2 results:

| Message key | Event | Illustrative partition |
| - | - | - |
| ACC101 | Deposit ₹10,000 | P0 |
| ACC102 | Deposit ₹5,000 | P1 |
| ACC101 | Withdraw ₹2,000 | P0 |
| ACC103 | Deposit ₹8,000 | P2 |
| ACC101 | Withdraw ₹1,000 | P0 |
| ACC102 | Withdraw ₹500 | P1 |

[kafka-reference:related-account-partition-affinity]

All ACC101 events share P0 in this example and can be read in their stored order. Different keys can also share a partition; Kafka does not allocate one partition per account.

## 3. Producer implementations

### Java

This method assumes an initialized KafkaProducer using StringSerializer for UTF-8 keys and values, the built-in key-aware partitioner, and compatible producer settings. It waits for each send result; callers must handle failures.

```java
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;

static void sendAccountEvents(
    KafkaProducer<String, String> producer
) throws Exception {
    producer.send(new ProducerRecord<>(
        "bank-transactions",
        "ACC101",
        "Deposit 10000"
    )).get();

    producer.send(new ProducerRecord<>(
        "bank-transactions",
        "ACC101",
        "Withdraw 2000"
    )).get();
}
```

Waiting per record is simple but reduces batching opportunities; production applications can use asynchronous delivery handling while preserving the required ordering.

### Python with confluent-kafka

The underlying librdkafka default partitioner uses CRC32 for non-empty keys, whereas Java's built-in routing uses Murmur2. Set murmur2_random to match Java for the same non-null key bytes and partition count. The Java-only partitioner.ignore.keys property is not the Python setting.

```python
from confluent_kafka import Producer

producer = Producer({
    "bootstrap.servers": "localhost:9092",
    "partitioner": "murmur2_random",
    "enable.idempotence": True,
})

failures = []

def on_delivery(error, message):
    if error is not None:
        failures.append(str(error))

for event in ("Deposit 10000", "Withdraw 2000"):
    producer.produce(
        topic="bank-transactions",
        key="ACC101".encode("utf-8"),
        value=event.encode("utf-8"),
        on_delivery=on_delivery,
    )

remaining = producer.flush(10)
if remaining:
    raise TimeoutError(f"{remaining} messages still queued")
if failures:
    raise RuntimeError("; ".join(failures))
```

The delivery callback checks failures as flush serves callbacks; an empty queue alone is not proof that every record succeeded. These examples require an existing reachable topic, suitable access, and the relevant client libraries. They do not force ACC101 to P0.

## 4. Choose the key from the ordering requirement

| Use case | Candidate key |
| - | - |
| Banking transactions | account_id |
| E-commerce order events | order_id |
| Customer activity | customer_id |
| Driver location events | driver_id |
| IoT sensor events | device_id |
| CDC database events | Source primary key, according to connector configuration |
| Chat application | conversation_id |
| Stock market events | stock_symbol, if it matches the ordering scope |

Consider key cardinality and traffic distribution. A heavily used account or device can still create a hot partition even when there are many distinct keys. Salting may spread traffic but gives up one partition sequence for the original key unless the application reconstructs it.

## 5. What if the partition count increases?

Using a hypothetical non-negative hash of 17:

| Partition count | Calculation | Destination |
| - | - | - |
| 3 | 17 % 3 | P2 |
| 5 | 17 % 5 | P2 |
| 6 | 17 % 6 | P5 |
| 10 | 17 % 10 | P7 |

[kafka-reference:related-account-modulo-model]

Some expansions leave this particular remainder unchanged, while others change it. Existing records remain in their original partitions; newly routed records may use another partition. Producers can also learn the new partition count at different times.

For strict per-key ordering, coordinate an expansion or migration rather than assuming that adding partitions preserves the old routing history. Plan how old records are drained and how consumers recognize the transition.

## 6. Production considerations

- Use a consistent non-null key for the intended ordering scope.
- Match key bytes, partitioning logic, and topic partition metadata across producers.
- Avoid explicit partition overrides or key-ignoring settings that conflict with that policy.
- Plan partition expansion and watch for skew and hot keys.
- Use safe producer retry settings and preserve ordered processing in consumers.

Example Java producer properties:

```properties
enable.idempotence=true
acks=all
max.in.flight.requests.per.connection=5
partitioner.ignore.keys=false
```

Idempotence also requires positive retries; the current Java default satisfies that condition. At most five in-flight requests is supported, not a requirement to use exactly five. These settings address automatic producer retries, not arbitrary application resubmissions or business-side exactly-once effects.

Multiple producers using the same key and routing policy obtain partition affinity. They do not automatically agree on chronological business-event order. Use a source sequence or version when that order must be validated, and do not let uncontrolled worker concurrency reorder the resulting effects.

## 7. Interview-ready answer

Assign related events a consistent message key, such as account_id or order_id, and ensure all producers serialize and partition that key consistently. Under stable key-aware routing and partition count, the events go to one partition and share its log order.

When mixing clients, verify their hash algorithms and key encoding. Partition expansion, routing overrides, retries, concurrent producers, and consumer processing all need consideration when the requirement is end-to-end business ordering.
