# How does Kafka guarantee message ordering?

**Kafka guarantees log order within a partition, not across the partitions of a topic.** Records receive increasing offsets as they are appended. A consumer reading forward observes the available records in that partition's offset order; application processing and external side effects must preserve that order separately.

## 1. Ordering within a partition

If M1, M2, M3, M4, and M5 are appended to the same partition in that order, a consumer reading forward sees that sequence.

[kafka-reference:ordering-single-partition]

Offsets identify positions within a topic-partition, not a global message sequence. They need not be consecutive in what a consumer sees: compaction, retention, and transaction visibility can leave gaps. Seeking backward or recovering from a prior commit can replay earlier records.

## 2. Ordering across partitions

Consider three independent partition logs:

[kafka-reference:ordering-multiple-partitions]

Kafka preserves M1 → M4 → M7 within P0, M2 → M5 → M8 within P1, and M3 → M6 → M9 within P2. It does not guarantee that a consumer or downstream application observes M1 before M2 or M3.

The labels represent illustrative records, not a global Kafka sequence number. Reading several partitions in one consumer also does not create a cross-partition ordering guarantee.

## 3. Use message keys for related events

With key-aware hash partitioning, a stable serialized non-null key maps to the same partition while the partition count and routing rules remain unchanged.

Conceptually:

```text
partition = positiveHash(serializedKey) % numberOfPartitions
```

This is a routing model, not a universal partitioner implementation. Explicit partition selection, custom partitioners, key-ignoring settings, or different key serialization can change the result. Adding partitions can also remap a key, so plan such changes when per-entity ordering matters.

For banking events, use account_id as the key:

| Event | Message key | Illustrative partition | Offset |
| - | - | - | - |
| Deposit ₹10,000 | ACC101 | 0 | 0 |
| Deposit ₹5,000 | ACC102 | 1 | 0 |
| Withdraw ₹2,000 | ACC101 | 0 | 1 |
| Withdraw ₹1,000 | ACC102 | 1 | 1 |
| Deposit ₹3,000 | ACC101 | 0 | 2 |

[kafka-reference:ordering-account-keys]

The destinations are hypothetical, not computed hashes. Different keys can share a partition. Each account has a consistent partition-log order; Kafka does not infer the intended business sequence from timestamps or coordinate independent producers' account updates. Use source sequence/version checks where that distinction matters.

## 4. How retries can change a producer's intended order

Without idempotence, retries combined with multiple in-flight requests can cause a later batch to be appended first:

| Step | Operation | Outcome in this example |
| - | - | - |
| 1 | Send batch A | Transient failure; A is not appended |
| 2 | Send batch B while A is unresolved | B is appended |
| 3 | Retry batch A | A is appended after B |

[kafka-reference:ordering-producer-retries]

The log remains ordered, but its B → A sequence differs from the intended A → B send sequence.

Example Java producer settings:

```properties
enable.idempotence=true
acks=all
retries=2147483647
max.in.flight.requests.per.connection=5
```

For this client, idempotence uses producer identity and sequence tracking to handle automatic retries in order. Its supported settings require positive retries, acks=all, and at most five in-flight requests per connection. Five is an allowed value, not a requirement to use exactly five.

The large retry count does not mean retries continue forever: delivery.timeout.ms still bounds delivery attempts. In current Java clients, compatible defaults already enable idempotence. Check the client version and effective configuration.

Idempotence does not establish cross-producer business order or deduplicate arbitrary application resubmissions. If it is disabled, limiting in-flight requests to one avoids this particular retry-reordering pattern, with a throughput trade-off.

## 5. What can affect ordering?

| Scenario | Ordering guarantee or limitation |
| - | - |
| Available records in the same partition log | Ordered by offset |
| Records across different partitions | No global order |
| Same key with stable key-aware routing | Same partition; log order, not inferred business order |
| Increasing partition count | Can change a key's destination and disrupt a single per-key sequence |
| Concurrent consumer-side work | Completion and side-effect order can differ from read order |
| Retries without idempotence and multiple in-flight requests | Can reorder a producer's intended sequence |
| Idempotent automatic retries with supported settings | Preserve that producer's partition order |
| Independent producers publishing related events | No agreed business sequence unless the application supplies one |
| Event timestamps | Do not determine Kafka append order |
| A topic with one partition | One topic-wide log order; downstream processing must still preserve it |

When dispatching records to workers, serialize work for the required ordering scope and commit only progress that is safely processed. A single partition owner does not by itself guarantee ordered external effects or exactly-once processing.

## 6. What if the entire topic needs one order?

Use one partition to obtain one topic-wide append sequence:

```bash
kafka-topics.sh --create \
  --topic transactions \
  --partitions 1 \
  --replication-factor 3 \
  --bootstrap-server localhost:9092
```

This example requires a reachable cluster with at least three suitable brokers and topic-creation permission. Replication factor three means three replicas of the one partition, not three independent write partitions.

One partition limits partition-level write scalability and allows at most one assigned consumer for that topic within a standard consumer group. Other groups can still read independently. Preserve serial processing where required; even this layout does not sort events by business time or by calls made concurrently from different producers.

Per-entity ordering often provides a better scaling trade-off than requiring a single order for every event.

## 7. Common ordering keys

| Use case | Candidate message key |
| - | - |
| Banking transactions | account_id |
| E-commerce order lifecycle | order_id |
| CDC events, such as Debezium | Source record primary key, according to connector configuration |
| Ride-sharing events | trip_id |
| Inventory updates | product_id, or product/location identity if that is the ordering scope |
| IoT sensor readings | device_id |
| Customer activities | customer_id |
| Stock market updates | stock_symbol, if that matches the required sequence |

Choose the key from the business ordering requirement and consider hot keys. These are examples, not a guarantee that every connector or application uses those fields by default.

## 8. Interview-ready answer

Kafka orders records within each partition through an append-only log and increasing offsets. Use a consistent key and stable partition routing to place related events together, configure producer retries safely, and preserve processing order in the consumer application.

Kafka does not guarantee order across partitions, across independent producers' business events, or by event timestamp. A single-partition topic supplies one log order but reduces partition-level scalability. Per-entity ordering usually allows more parallelism.
