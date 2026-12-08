# How do throughput, consumer parallelism, ordering, future growth, and key distribution affect the decision?

**Throughput sets a capacity bound, consumer parallelism sets an assignment floor, ordering constrains routing, growth adds future demand, and key distribution determines whether the available capacity is usable.** Size partitions from all five factors, then validate broker resources and the actual processing application.

## 1. Throughput requirements

A partition provides parallel work for producers, brokers, and consumers. More partitions can distribute work, but cannot increase throughput after another shared resource saturates.

For one full-stream consumer group, an initial bound is:

`P_throughput = max(ceil(T / Pt), ceil(T / Ct))`

T is the required topic throughput; Pt and Ct are sustainable producer and consumer processing throughput per partition. Use comparable units and byte bases. These are measured workload capacities, not universal Kafka limits.

| Parameter | Illustrative value |
| - | - |
| Incoming throughput | 1,000 MB/s |
| Producer throughput per partition | 20 MB/s |
| Consumer throughput per partition | 10 MB/s |
| Producer requirement | 50 partitions |
| Consumer requirement | 100 partitions |
| Throughput minimum | 100 partitions |

Benchmark representative payloads, compression, replication, acknowledgements, processing logic, and sinks. Evaluate independent consumer groups separately and use the largest partition requirement; account for all groups' broker read traffic independently.

## 2. Consumer parallelism

Within a standard consumer group, a partition has at most one assigned member at a time. One member may own multiple partitions.

| Partitions | Consumers | Illustrative result |
| - | - | - |
| 12 | 4 | Three partitions each with balanced assignment |
| 12 | 6 | Two partitions each with balanced assignment |
| 12 | 12 | One partition each |
| 12 | 20 | Eight members have no partition for this topic |

[kafka-reference:partition-factors-consumer-assignment]

To have 100 simultaneously assigned members for one topic, provision at least 100 partitions. This is an assignment floor, not proof of processing throughput. Test each worker's complete assignment: a worker owning two partitions must handle their combined load. Actual assignment, subscriptions, skew, and sink limits matter. Share groups and manual assignments have different semantics.

## 3. Ordering requirements

Kafka preserves log order within a partition, not across partitions. Consumers must preserve the required processing order too.

| Requirement | Partition strategy |
| - | - |
| Topic-wide log order | A single partition |
| Customer-level ordering | A consistent customer_id key |
| Account-level ordering | A consistent account_id key |
| Order-level ordering | A consistent order_id key |
| Device-level ordering | A consistent device_id key |
| No entity-order constraint | A suitable balanced routing strategy |

[kafka-reference:partition-factors-ordering]

For banking, route each account's events consistently while allowing different accounts to be processed independently. Keep serialization and partitioning consistent across producers, and use safe retry/idempotence settings. Several producers using the same key do not establish business-event chronological order by themselves.

If a strict global-order requirement conflicts with the throughput bound, reassess the requirement or single-partition capacity. Extra partitions do not solve that conflict automatically.

## 4. Future growth and routing changes

Kafka supports adding partitions, but not directly reducing a topic's partition count. For simplified key-based routing:

```text
partition = positive_hash(serialized_key) % number_of_partitions
```

Using a hypothetical positive hash of 12345:

| Partition count | Calculation | Destination for new records |
| - | - | - |
| 10 | 12345 % 10 | P5 |
| 20 | 12345 % 20 | P5 |
| 30 | 12345 % 30 | P15 |
| 40 | 12345 % 40 | P25 |

This is illustrative arithmetic, not a hash calculated for a named customer. Historical records remain in their original partitions. New records for an existing key may move, affecting ordering across that key's history. Plan draining, routing transitions, or topic migration where needed, and check initial offsets for newly discovered partitions.

[kafka-reference:partition-factors-growth-routing]

With 100,000 events/s today and a constant sustainable limit of 10,000 events/s per partition, doubling traffic annually gives requirements of 10, 20, 40, and 80 partitions. Starting with 24 or 32 can accommodate some forecast growth, but neither covers the year-three 80-partition requirement. Choose a planning horizon and balance it against overhead; these are throughput-only bounds before reserves and other constraints.

## 5. Key distribution and skew

A topic receiving 100,000 events/s across five partitions has an average of 20,000 events/s per partition. However, the distribution may be very uneven.

[kafka-reference:partition-factors-key-skew]

In the skewed example, P0 receives 70,000 events/s: 3.5 times the average. With a 25,000 events/s per-partition processing limit, P0 accumulates 45,000 events/s of backlog even though nominal total capacity is 125,000 events/s. Spare capacity on other partitions does not automatically transfer to P0.

| Key | Typical cardinality | Skew consideration |
| - | - | - |
| Country | Low | Few destinations and uneven country traffic |
| Order status | Very low | Common statuses can dominate |
| Tenant ID | Workload-dependent | A large tenant can dominate |
| Customer ID | Often high | Heavy customers can still create hot keys |
| Transaction ID | Often very high | Good spread may sacrifice account-level affinity |
| Device ID | Often high | Device activity can vary greatly |

High cardinality alone does not guarantee balanced traffic. Inspect key frequencies and per-partition load. Possible remedies include carefully chosen composite keys, isolated high-volume tenants, custom routing, salting, or two-stage aggregation.

**Preserve the business ordering boundary.** Salting an account key or using a transaction ID may split an account's events across partitions. Native per-account ordering is then lost unless additional sequencing and coordination restore it. Adding partitions does not split one indivisible hot key while retaining its partition affinity.

## 6. Complete sizing example

| Parameter | Assumption |
| - | - |
| Current peak | 1,000,000 events/s |
| Average event size | 1 decimal kB |
| Expected growth | 50% |
| Additional capacity | 30% |
| Producer capacity per partition | 20,000 events/s |
| Consumer capacity per partition | 10,000 events/s |
| Desired consumer parallelism | 100 assigned members |
| Ordering | Account-level |
| Key | account_id |

Separate the forecast from the reserve:

`Projected peak = 1,000,000 × 1.5 = 1,500,000 events/s`

`Capacity planning rate = 1,500,000 × 1.3 = 1,950,000 events/s`

The reserve adds 30% capacity; it is not the same policy as a 70% utilization target. Avoid applying the same reserve twice if benchmark capacities already include it.

| Bound | Calculation | Partitions |
| - | - | - |
| Producer | ceil(1,950,000 / 20,000) | 98 |
| Consumer | ceil(1,950,000 / 10,000) | 195 |
| Assignment floor | Desired assigned consumers | 100 |
| Final minimum | max(98, 195, 100) | 195 |
| At RF3 | 195 × 3 | 585 replicas, including leaders |

[kafka-reference:partition-factors-sizing-calculator]

195 is the arithmetic lower bound under these assumptions. Selecting a larger count is an explicit planning choice, not proof of performance:

| Candidate | Interpretation | RF3 replicas |
| - | - | - |
| 200 | Optional round-number choice; also a multiple of 10 brokers | 600 |
| 204 | Next multiple of 12 brokers above 195 | 612 |
| 216 | An additional 12-partition margin beyond 204 | 648 |

Broker-count multiples are optional and do not ensure balanced traffic. These broker counts are examples, not independently sized recommendations. Likewise, 100 consumer workers are not automatically enough: verify their combined partition assignments against a separately measured worker budget. Validate skew, failure recovery, and downstream capacity before selecting a count.

## 7. Avoid both under-partitioning and unnecessary overhead

| Factor | Too few partitions | Too many partitions |
| - | - | - |
| Throughput | Can restrict parallel work | More potential parallelism, until another bottleneck |
| Consumer parallelism | Fewer possible assigned members | More possible assignments, not guaranteed throughput |
| Broker memory | Lower per-partition overhead | Higher per-partition overhead |
| File descriptors | Fewer log files | More log files and indexes |
| Metadata | Less partition metadata | More metadata to manage |
| Replication | Fewer assignments | More replica-management overhead at the same RF |
| Recovery | Fewer partitions to coordinate | Potentially more election, catch-up, and rebalance work |
| Producer batching | More opportunity to fill batches | Batches may become smaller for the same traffic |

200 partitions at RF3 create 600 replicas. At fixed data volume and replication factor, increasing partitions does not multiply payload storage by the partition-count ratio; it adds structural and management overhead.

## Interview-ready answer

I size Kafka partitions from peak producer and consumer throughput, desired consumer parallelism, ordering, growth, and key distribution. I apply explicit growth and capacity allowances, then select a key that preserves business ordering without concentrating too much traffic.

For the example, the future peak is 1.5 million events/s, and the capacity target with reserve is 1.95 million. The producer bound is 98, the consumer bound is 195, and the assignment floor is 100, giving a minimum of 195 partitions before optional layout margins.

I validate the actual workers, per-partition lag, broker resources, sinks, and failure recovery. The objective is a sustainable count that satisfies business requirements with justified reserve and manageable operational overhead.
