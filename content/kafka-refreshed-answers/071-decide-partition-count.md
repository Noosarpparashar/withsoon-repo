# How do you decide the number of Kafka partitions?

Choose the partition count from **peak throughput, measured per-partition capacity, required consumer parallelism, ordering, growth, key distribution, and broker capacity**. A partition is Kafka's unit of log ordering and an important unit of storage, replication, and parallelism.

## 1. Understand the trade-off

| Fewer partitions | More partitions |
| - | - |
| Lower potential parallelism | Higher potential parallelism |
| Lower management overhead | Higher management overhead |
| Less room for standard consumer-group scaling | More possible active consumers |
| Can constrain throughput | Can improve throughput until another resource saturates |
| Fewer replica assignments at the same replication factor | More replica assignments |

Adding partitions cannot fix saturated brokers, disks, networks, downstream systems, or a single hot key.

## 2. Estimate the initial count

Use comparable units and realistic workload measurements:

`P_base = ceil(max(Tp / Cp, Tc / Cc, Nc))`

| Parameter | Meaning |
| - | - |
| P_base | Initial logical partition requirement |
| Tp | Peak producer throughput |
| Cp | Sustainable producer throughput per partition |
| Tc | Required throughput for the consumer group being sized |
| Cc | Sustainable consumer processing throughput per partition in the tested application |
| Nc | Desired number of simultaneously assigned consumers in that standard group |

Confluent documents a throughput bound based on the larger producer-side or consumer-side requirement. Measure capacities using representative payloads, batching, compression, replication, acknowledgements, and processing logic. Nc is an additional parallelism floor in this planning model.

For multiple independent groups, evaluate each group's processing requirement and take the largest required partition count. Broker read traffic still grows with fan-out; do not simply sum all independent consumer groups into one group's partition requirement.

For explicit growth headroom h, keep the parallelism floor separate:

`P_throughput = ceil(max(Tp / Cp, Tc / Cc) × (1 + h / 100))`

`P_required = max(P_throughput, Nc)`

**30% additional capacity means multiplying by 1.3.** A 70% utilization target instead requires dividing demand by 0.7. These are different policies; avoid counting the same reserve twice if the measured capacities already include it.

## 3. Example: One million events per second

All capacities below are hypothetical inputs, not measured Kafka limits. Use decimal units: 1 kB = 1,000 bytes and 1 MB = 1,000,000 bytes. Producer and consumer capacities must use the same byte basis as the target.

| Parameter | Example value |
| - | - |
| Peak event rate | 1,000,000 events/s |
| Average event size | 1 kB |
| Incoming throughput | 1,000 MB/s |
| Producer capacity per partition | 20 MB/s |
| Consumer capacity per partition | 10 MB/s |
| Replication factor | 3 |
| Brokers | 12 |
| Additional throughput capacity | 30% |
| Desired consumer parallelism floor | 50 |

Producer bound: `1,000 / 20 = 50` partitions.

Consumer bound: `1,000 / 10 = 100` partitions.

With additional capacity: `max(50, 100) × 1.3 = 130` partitions. This exceeds the separate 50-consumer floor.

An optional planning convention is to round to a broker-count multiple: `ceil(130 / 12) × 12 = 132`. **The next multiple is 132, not 144.** Selecting 144 adds another 12 partitions as an explicit extra margin.

[kafka-reference:partition-count-bounds]

| Metric | Rounded candidate | Optional extra margin |
| - | - | - |
| Logical partitions | 132 | 144 |
| Total replicas at RF3, including leaders | 396 | 432 |
| Average leaders per broker | 11 | 12 |
| Average replicas per broker | 33 | 36 |

Kafka does not require a broker-count multiple. These are ideal averages, not guaranteed assignments or balanced traffic. Validate the 12 brokers independently for CPU, memory, storage, replication, network, and failure recovery.

## 4. Interactive partition calculator

[kafka-reference:partition-count-calculator]

The calculator uses the same full-stream producer and single-group consumer rate, applies headroom to throughput, then applies the separate consumer floor. It rounds to a broker-count multiple for illustration. The extra-margin button adds one more such multiple.

## 5. Other factors influencing the decision

| Factor | Consideration |
| - | - |
| Producer throughput | Accommodate peak ingestion and measured producer behavior. |
| Consumer throughput | Meet processing SLAs with the real transformation and sink. |
| Consumer parallelism | Enough partitions must exist for the desired standard-group assignments. |
| Message ordering | A single partition provides topic-wide log order; processing must preserve it. |
| Partition key | Avoid hot keys and low-cardinality distributions. |
| Future growth | Include an explicit, justified growth allowance. |
| Broker capacity | Check CPU, memory, disk, and network independently. |
| Replication factor | More copies increase storage, replication traffic, and management work. |
| Recovery SLA | Test election, catch-up, reassignment, and rebalance behavior. |
| Downstream systems | Databases, Spark jobs, APIs, and other sinks must sustain the rate. |

If strict global ordering conflicts with the throughput estimate, reassess the requirement and single-partition capacity. Merely increasing partitions does not preserve global order.

## 6. Consumer parallelism is a floor, not a throughput guarantee

For one topic in a standard consumer group, the assignment upper bound is `min(partitions, consumers)`. A consumer may own several partitions; surplus consumers can remain idle.

[kafka-reference:partition-count-consumer-assignment]

If you want 50 simultaneously assigned consumers in a future group, provision at least 50 partitions. However, having 132 partitions does not prove that 50 workers can process 1,000 MB/s. Benchmark the number of partitions per worker, the assignment strategy, processing cost, sink, and skew. Share groups and manually assigned consumers follow different rules.

## 7. Avoid excessive partitioning

Over-partitioning can introduce:

- More open files and log segments.
- More broker and controller metadata.
- More producer buffering.
- Smaller batches and less efficient compression.
- More replica-management work.
- Longer recovery and rebalancing under some workloads.
- Higher memory consumption.

Creating 1,000 partitions when 100 meet the tested requirements can add overhead without improving throughput. Consider the whole cluster's partition replicas, not just one topic's count.

## 8. Plan future partition changes

| Operation | Behavior |
| - | - |
| Increase partition count | Supported. |
| Decrease partition count | Not directly; migration to another topic is needed. |
| Automatically redistribute old records | Not performed when partitions are added. |
| Preserve old partition offsets | Existing records keep their offsets, subject to normal retention and cleanup. |
| Keep key-to-partition mapping unchanged | Not guaranteed when partition count changes. |

For a simplified positive-hash model, `partition = positiveHash(key) % N`:

[kafka-reference:partition-count-key-expansion]

These hashes are illustrative, not actual key-hash calculations. Old records stay in their original partitions while new records for the same key may move. Plan expansion carefully for CDC, banking, and order processing; coordinate routing, draining, or migration where ordering matters. Also verify how consumers initialize offsets for newly discovered partitions.

## 9. Validate with production-like tests

Use `kafka-producer-perf-test.sh` and `kafka-consumer-perf-test.sh` for suitable baseline tests, then test the actual consumer application and sink. A synthetic client benchmark alone does not validate business processing.

| Metric | Purpose |
| - | - |
| Consumer lag | Detect a processing throughput deficit. |
| BytesInPerSec | Observe incoming traffic. |
| BytesOutPerSec | Observe outgoing traffic. |
| UnderReplicatedPartitions | Identify replication health problems. |
| Request latency | Detect broker or request-path pressure. |
| Partition-level throughput | Find hot partitions and skew. |
| CPU and disk utilization | Locate compute and storage bottlenecks. |
| Network utilization | Check bandwidth limits. |
| ISR shrink rate | Detect replication instability. |

Test peak traffic, realistic key distributions, broker and consumer failures, backlog recovery, and growth. Include other topics competing for the same resources. No Kafka performance tests are executed by the calculator on this page.

## 10. Interview-ready answer

I size Kafka partitions from peak producer throughput, sustainable per-partition capacity, consumer processing requirements, desired consumer parallelism, and ordering. I take the largest throughput bound, add explicit growth capacity, and ensure the desired consumer parallelism fits.

For example, 1,000 MB/s with 20 MB/s producer capacity and 10 MB/s consumer capacity per partition needs 100 partitions before reserve. Adding 30% gives 130. On 12 brokers, an optional broker-multiple rounding gives 132; 144 is a separate extra-margin choice.

I then validate key distribution, broker resources, replication overhead, downstream capacity, and recovery. Partitions cannot be directly reduced, and adding them can change key routing, so the final decision must be supported by load and failure testing.
