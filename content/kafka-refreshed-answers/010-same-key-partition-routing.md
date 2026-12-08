# How can a producer ensure that all records for the same key, such as a country, go to the same partition?

Pass the country as the **Kafka record key** and use consistent key-based partitioning. Records with the same serialized key route to the same logical partition when the partition count and partitioning rules stay unchanged.

Putting `country` inside a JSON value alone is not enough. The producer must explicitly supply it as the record key, and must not override that routing through another partitioner or an inconsistent explicit partition.

## 1. How key-based partitioning works

For the standard Java producer's built-in keyed path, with no explicit partition and keys not ignored, the calculation is:

```text
partition = toPositive(murmur2(serializedKey)) % numberOfPartitions
```

- `serializedKey` is the key's bytes, such as the UTF-8 encoding of `India`.
- `toPositive` makes the Murmur2 result non-negative; it is not simply a language's generic absolute-value function.
- `numberOfPartitions` is the topic's partition count.

Suppose `transactions` has four partitions:

[kafka-reference:country-key-routing]

This diagram uses illustrative destinations. It does not claim those are the actual Murmur2 results for the country names.

All producers must agree on the logical key representation, byte encoding, partitioner, and partition count. Values such as `India`, `india`, and `India ` are different keys unless the application canonicalizes them consistently. A stable country identifier can be preferable to a display name.

Kafka clients do not all have to use the same default partitioner. Verify cross-language compatibility instead of assuming that identical-looking strings imply identical key bytes and hashes.

## 2. Python implementation using kafka-python

This example supplies the country separately from the JSON payload:

```python
import json
from kafka import KafkaProducer

producer = KafkaProducer(
    bootstrap_servers=["localhost:9092"],
    acks="all",
    key_serializer=lambda key: key.encode("utf-8"),
    value_serializer=lambda value: json.dumps(value).encode("utf-8"),
)

records = [
    {"country": "India", "amount": 1000},
    {"country": "USA", "amount": 2000},
    {"country": "India", "amount": 3000},
    {"country": "UK", "amount": 4000},
    {"country": "USA", "amount": 5000},
]

try:
    futures = [
        producer.send(
            topic="transactions",
            key=record["country"],
            value=record,
        )
        for record in records
    ]
    producer.flush(timeout=30)
    for future in futures:
        metadata = future.get(timeout=30)
        print(metadata.topic, metadata.partition, metadata.offset)
finally:
    producer.close(timeout=30)
```

The important argument is `key=record["country"]`. The default kafka-python partitioner uses Java-compatible Murmur2 for non-null serialized keys. The two clients still need identical key bytes and a consistent topic partition count.

Checking each send future surfaces delivery failures; flushing alone waits for completion, which can include an error. The example assumes nonempty canonical country strings and a reachable, authorized cluster with the topic configured appropriately. It has not been executed against Kafka.

## 3. Java implementation

Inside a method with a configured `KafkaProducer<String, String>` named `producer` and the `ProducerRecord` class imported:

```java
ProducerRecord<String, String> record = new ProducerRecord<>(
    "transactions",
    "India",
    "{\"amount\": 1000}"
);

producer.send(record).get();
```

| Parameter | Value |
| - | - |
| Topic | transactions |
| Key | India |
| Value | {"amount": 1000} |
| Partition | Selected automatically by the configured keyed partitioning logic |

Configure compatible key/value serializers, such as `StringSerializer`, and leave key-based routing enabled. A custom partitioner or `partitioner.ignore.keys=true` can change the behavior. The blocking `get()` makes delivery success/failure visible for this single-record example; it is not a high-throughput sending pattern. Handle the checked exceptions in the calling code.

This is a Java fragment, not a standalone application, and has not been executed.

## 4. What happens when the partition count increases?

A fixed hash can produce different remainders when the divisor changes. Assume a hypothetical non-negative hash of 17 for the India label:

[kafka-reference:country-modulo-model]

| Partition count | Calculation | Destination |
| - | - | - |
| 4 | 17 % 4 | Partition 1 |
| 6 | 17 % 6 | Partition 5 |
| 8 | 17 % 8 | Partition 1 |
| 10 | 17 % 10 | Partition 7 |

Existing records remain in their original partitions. Once producers learn the expanded count, later records for a key may route to a different partition; producers can also refresh their metadata at different times during the transition.

Kafka does not combine the old and new partitions into one ordered per-key stream. Plan partition expansion and any cutover carefully when strict ordering matters. A consistent explicit mapping can avoid ordinary modulo remapping for those keys, but managing that mapping becomes an application responsibility.

## 5. Does every country get a separate partition?

No. **Same key to same partition does not mean one partition per key.** Many different keys can share a destination.

[kafka-reference:country-shared-partitions]

If a dataset has hundreds of country identifiers and a topic has four partitions, those identifiers necessarily share partitions. Hashing is a many-to-one mapping; the illustration above is not a computed country-hash table.

## 6. What if every country needs a dedicated partition?

Use a custom partitioner or an explicit country-to-partition map. For a topic with at least four partitions, this fragment reuses the Python producer and serializers above:

```python
country_partition_map = {
    "India": 0,
    "USA": 1,
    "UK": 2,
    "Germany": 3,
}

record = {"country": "India", "amount": 1000}
country = record["country"]
if country not in country_partition_map:
    raise ValueError(f"Unmapped country: {country}")

metadata = producer.send(
    topic="transactions",
    key=country,
    value=record,
    partition=country_partition_map[country],
).get(timeout=30)
```

Run such a fragment while the producer is open, before its shutdown. This mapping is a separate explicit-routing example: India goes to partition 0 here instead of the illustrative hash-routing destination above.

All producers must use the same mapping and handle unknown keys consistently. Every mapped partition must exist; truly dedicated partitions require enough distinct partitions and protection against other keys being routed into them. Changing the map can create the same ordering problem as changing a hash mapping.

## 7. Data skew and hot partitions

Country is a relatively low-cardinality key and traffic can be uneven. In this separate hypothetical scenario, each country maps to a distinct partition:

[kafka-reference:country-traffic-skew]

A partition carrying 70% of events can bottleneck even while other brokers and consumers have spare capacity. Actual record sizes and processing costs also matter; event-count share is not necessarily byte or CPU share.

If country-wide ordering is unnecessary, a finer-grained composite key can spread the work:

```python
key = f"{country}_{customer_id}"
```

This can retain customer-level locality under a stable mapping, but no longer puts every event for one country in a single partition. Use an unambiguous encoding for composite fields in production.

Another approach is salting a hot key into variants such as `India_0`, `India_1`, `India_2`, and `India_3`. Their hashes may still collide, so four salts do not guarantee four separate partitions. Randomly changing a record's salt also gives up a stable per-entity order; choose a deterministic subkey if that order matters.

Both approaches trade country-level ordering for more potential parallelism. They are alternatives to the original same-country/same-partition requirement.

## 8. Conditions for consistent routing

| Scenario | Does same-key routing stay stable? |
| - | - |
| Same serialized bytes, keyed partitioner, partition count, and no override | Yes |
| Multiple producers using identical effective routing rules and key bytes | Yes |
| Partition count changes | Not guaranteed |
| Key serialization or canonicalization changes | Not guaranteed |
| Hash algorithm or partitioner configuration changes | Not guaranteed |
| Explicit partition overrides disagree with the normal mapping | Not guaranteed |
| Broker failure or leader reassignment, with routing rules/count unchanged | Logical partition mapping stays the same; delivery may retry or fail |
| Consumer-group rebalance, with routing rules/count unchanged | Producer key mapping stays the same; the owning consumer may change |

Leader placement and consumer assignment are separate from logical partition selection. Moving a leader to another broker does not renumber the partition.

Same-partition routing provides a common log order, not automatic business-event chronology. Concurrent producers, retry configuration, and asynchronous processing can affect the intended sequence or its downstream effects. Use appropriate producer idempotence/retry settings and application sequencing where required.

## Interview-ready answer

Set the country as the Kafka record key, rather than only including it in the payload. With consistent serialized key bytes, partitioning logic, and partition count, keyed hashing routes records for that country to the same partition.

The standard Java producer's built-in keyed path uses a non-negative Murmur2 hash modulo the partition count. Compatible clients can use the same scheme, while custom or explicit routing can override it.

Partition expansion can remap keys, and country-based routing can create hot partitions. Keeping records together supports partition-log order, but business-event sequencing still needs appropriate producer and application behavior.
