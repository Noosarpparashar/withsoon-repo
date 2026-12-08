# How do brokers and partitions scale throughput and storage together?

Kafka scales through **brokers supplying physical resources and partitions providing independently ordered logs that distribute work**. Replication adds redundant copies, consuming storage, disk-write capacity, and network bandwidth.

Adding brokers or partitions alone does not guarantee higher throughput. Useful scaling requires enough independent work, appropriate placement, and capacity across producers, brokers, consumers, and sinks.

## 1. How brokers and partitions work together

[kafka-reference:joint-cluster-expansion]

In this illustration, two brokers with 4 TB each provide 8 TB of raw disk; four provide 16 TB. Increasing partitions from four to eight creates more independent logs that can be distributed over those resources.

Doubling the hardware doubles the stated raw disk capacity. Throughput might approach twice the previous rate under suitable placement and workload assumptions, but that is not an automatic consequence of the counts. Replication, hot keys, clients, and shared infrastructure can limit it.

## 2. How partitions scale throughput

Suppose a representative benchmark sustains 20,000 records/sec per partition, and there is enough independent broker and client capacity:

[kafka-reference:partition-throughput-model]

```text
Potential partition capacity = partitions × capacity per partition
T = P × Tp
```

The plotted values are arithmetic extrapolations, not measured Kafka results. Partitions share CPU, storage, and network resources; one broker with 100 partitions does not gain 100 brokers' worth of capacity.

Partition traffic must also be distributable. A hot key routed consistently to one partition cannot use every other partition's spare write capacity while preserving one country-wide or entity-wide log order.

## 3. How brokers scale throughput

Assume identical brokers each sustain 150 decimal MB/sec of physical log writes in the chosen workload:

| Brokers | Aggregate physical disk-write capacity |
| - | - |
| 1 | 150 MB/s |
| 2 | 300 MB/s |
| 4 | 600 MB/s |
| 8 | 1,200 MB/s |
| 16 | 2,400 MB/s |

This includes the capacity needed for leader and follower writes. It is not all available for unique application data. A pooled write-only upper bound is:

```text
Application ingestion ceiling ≈ brokers × write capacity per broker / RF
8 × 150 MB/s / 3 = 400 MB/s
```

This assumes balanced replica writes and no other limiting resources. Applying headroom lowers the usable allowance, and reads, replication traffic, CPU, storage capacity, network, and producer behavior can lower actual throughput further. Measure comparable encoded byte sizes rather than mixing compressed disk bytes with uncompressed application bytes.

## 4. What if only partitions are added?

[kafka-reference:partition-only-expansion]

The partition count rises from four to twelve, but the two brokers still have a combined hypothetical 300 MB/sec physical write budget. More partitions can improve utilization or standard consumer-group parallelism if that was the bottleneck.

Once the hardware is saturated, extra partitions can add metadata, files, replication work, and coordination overhead. They do not add disk space, CPU cores, or network capacity. Partition expansion can also remap hashed keys for future records; existing records stay in their original partitions.

## 5. What if only brokers are added?

[kafka-reference:broker-only-expansion]

After appropriate reassignment, four existing partition leaders can use four brokers instead of two, reducing resource contention. At the assumed 150 MB/sec per broker, aggregate physical write capacity rises from 300 to 600 MB/sec.

The topic still has four logical partitions, so its partition-assignment limit remains four members in a standard consumer group. More broker resources do not automatically create more independent logs.

Adding a broker does not necessarily move existing partitions to it. Reassignment or a separately configured balancing mechanism is needed to use the new capacity for existing data. Consumer frameworks can have different task arrangements; partition count is not a universal Spark task-count rule.

## 6. How storage scales

For constant average ingestion of stored bytes, a simple replicated-data estimate is:

```text
Replicated storage = average stored-byte ingestion × 86,400 × days × RF
100 MB/s × 86,400 × 7 × 3 = 181.44 TB
```

All units here are decimal: one TB is 1,000,000 MB.

| Metric | Value |
| - | - |
| Average ingestion | 100 MB/s |
| Daily one-copy ingestion | 8.64 TB |
| Retention | 7 days |
| Logical retained data | 60.48 TB |
| Replication factor | 3 |
| Data stored across replica copies | 181.44 TB |

[kafka-reference:retention-replication-storage]

For 10 TB of disk per broker and a target of 70% usage, the pooled storage lower bound is:

```text
ceil(181.44 TB / (10 TB × 0.70)) = 26 brokers
```

Whole-replica placement, unequal partition sizes, and overhead can require more. Partitions divide the retained dataset into separate logs; brokers supply additional physical disk. More partitions do not shrink the total retained bytes merely by dividing them differently.

This estimate excludes extra compression savings, indexes, filesystem/internal-topic overhead, segment-cleanup granularity, temporary copies, recovery headroom, and tiered storage. Delete retention is segment-based rather than an exact per-record timer. Compacted workloads need a model suited to their retained keyed state.

## 7. Interactive joint throughput and storage planner

[kafka-reference:joint-capacity-planner]

At the supplied defaults, eight brokers provide 64 TB raw disk. Forty equal partitions at RF3 create 120 replica copies, with fifteen per broker in the modeled placement.

At 70% resource utilization, the model has 14.93 TB of logical retained-data capacity, a 280 MB/sec broker-write allowance, and a 400 MB/sec partition allowance. Seven-day retention limits ingestion to approximately **24.69 MB/sec**, or **2.13 TB/day**, so storage and retention dominate.

The planner rotates leaders across brokers and puts followers on subsequent distinct brokers. It computes disk and write limits from the busiest broker's replica count, so spare brokers or uneven copy counts are not treated as a perfectly pooled resource.

All partitions are assumed equally sized and equally busy, and the per-partition benchmark is assumed suitable for its intended operating point. The result is a modeled ceiling under the included constraints, not a guarantee of sustainable production ingestion. CPU, networking, consumers, skew, controller capacity, and failures are not modeled.

## 8. Worked capacity-planning example

Use these hypothetical requirements and measured-capacity assumptions:

| Requirement | Value |
| - | - |
| Application event rate | 500,000 events/sec |
| Average encoded event size before replication | 1 decimal kB, or 1,000 bytes |
| Application ingestion | 500 MB/s |
| Retention | 3 days |
| Replication factor | 3 |
| Disk per broker | 16 TB |
| Physical write capacity per broker | 150 MB/s |
| Target resource utilization | 70% |
| Consumer processing capacity per partition | 10,000 events/sec |
| Producer capacity per partition | 20,000 events/sec |

Using 1 KiB instead would produce 512 MB/sec, not 500. This example assumes the stated rate is sustained for storage calculations and that no further compression changes the bytes.

**Step 1: Estimate partitions.**

```text
Write requirement = ceil(500,000 / 20,000) = 25 partitions
Read requirement  = ceil(500,000 / 10,000) = 50 partitions
Base requirement  = max(25, 50) = 50
With 30% additional partition capacity = ceil(50 × 1.30) = 65
```

The 30% uplift is additional capacity relative to the base count. It is not the same as operating at 70% utilization. Partition capacities must reflect the actual payloads and processing, and different consumer workloads may require different counts.

**Step 2: Estimate the write-capacity broker requirement.**

```text
Replicated writes = 500 × 3 = 1,500 MB/s
Per-broker allowance = 150 × 0.70 = 105 MB/s
Pooled write requirement = ceil(1,500 / 105) = 15 brokers
```

**Step 3: Estimate storage.**

```text
Logical retained data = 500 × 86,400 × 3 / 1,000,000 = 129.6 TB
Across RF3 copies = 129.6 × 3 = 388.8 TB
Per-broker disk allowance = 16 × 0.70 = 11.2 TB
Pooled storage requirement = ceil(388.8 / 11.2) = 35 brokers
```

**Step 4: Combine pooled constraints, then validate placement.**

```text
Pooled broker lower bound = max(write requirement, storage requirement, RF)
                         = max(15, 35, 3) = 35
```

[kafka-reference:worked-cluster-sizing]

The preliminary combination is 35 brokers, 65 logical partitions, and 195 replica copies. But this pooled calculation misses the fact that copies are indivisible:

- Each equal partition holds `129.6 / 65 ≈ 1.994 TB` per copy.
- An 11.2 TB broker allowance fits only five such copies; six require about 11.96 TB.
- Keeping 65 equal partitions therefore needs at least `ceil(195 / 5) = 39` brokers to satisfy that disk target, with suitable placement.
- Alternatively, 70 equal partitions create 210 copies. Balanced across 35 brokers, each stores six copies totaling about 11.11 TB, within the 11.2 TB allowance before other overhead.

These are placement refinements, not complete production designs. Unequal partitions, network/consumer traffic, maintenance, and failure capacity still require validation. More partitions can improve packing granularity here, but they do not reduce the total 388.8 TB of retained replica data.

## 9. How replication affects scalability

For 100 MB/sec of application data with no extra compression or protocol overhead:

| RF | Logical ingestion | Aggregate replica writes | Inter-broker replication data |
| - | - | - | - |
| 1 | 100 MB/s | 100 MB/s | 0 MB/s |
| 2 | 100 MB/s | 200 MB/s | 100 MB/s |
| 3 | 100 MB/s | 300 MB/s | 200 MB/s |
| 4 | 100 MB/s | 400 MB/s | 300 MB/s |

Replication traffic counts the additional follower copies, while aggregate replica writes include the leader copy too. Consumer fetch traffic is additional; actual wire bytes also depend on compression, batching, and protocol overhead.

Higher RF provides more redundant copies at additional cost. Durability and availability still depend on ISR, acknowledgements, election rules, and failure-domain placement; do not reduce redundancy solely to improve a throughput number without assessing those requirements.

## 10. What limits scalability?

| Bottleneck | Possible response after measurement |
| - | - |
| Broker CPU saturation | Optimize costly work or distribute it over more resources |
| Disk-write saturation | Add useful broker capacity or faster storage |
| Storage space exhausted | Add disk/brokers or adjust retention/tiered storage when appropriate |
| Network saturation | Increase network capacity or distribute traffic; check replication and readers |
| Insufficient standard-group parallelism | Add partitions and suitable consumer members if resources support them |
| Hot partition | Revisit keys or subdivide the ordering domain if business semantics allow it |
| Concentrated leaders | Rebalance eligible leadership and measure actual traffic |
| Uneven replica placement | Plan reassignment and account for copying load |
| Excessive replication cost | Check encoding/compression and design against required redundancy |
| Slow consumers or sinks | Optimize or scale the actual downstream bottleneck |

Adding brokers cannot automatically split one hot partition's leader writes. Adding partitions cannot create free disk on brokers whose storage is already full. Increasing ingestion can make lag and resource pressure worse if the limiting consumer or sink remains unchanged.

## 11. Brokers vs partitions vs replication

| Characteristic | More brokers | More partitions | Higher replication factor |
| - | - | - | - |
| Physical storage | Adds potential disk capacity | Adds no hardware capacity | Consumes more disk for copies |
| CPU capacity | Adds server resources | Adds no cores | Adds replication work |
| Network capacity | Adds potential links/resources | Adds no bandwidth | Adds replica traffic |
| Independent logical logs | Unchanged by broker count alone | Increases | Unchanged |
| Standard consumer-group assignment limit | Unchanged for existing topics | Can increase | Unchanged |
| Potential throughput | Can rise after useful placement | Can rise within resource/key limits | May lower application capacity under fixed resources |
| Fault tolerance | Enables more placement options | Does not itself add redundant copies | Adds copies, subject to ISR and failure-domain rules |
| Stable key-to-partition mapping | Unchanged if rules/count stay fixed | May change | Unchanged if routing rules/count stay fixed |

## Interview-ready answer

Brokers supply physical CPU, memory, disk, and network resources, while partitions provide independent ordered logs and potential parallelism. Distributing leaders and followers across brokers lets the workload use that capacity.

More partitions can improve parallelism and placement granularity but do not create hardware resources. More brokers add resources but need useful partition placement. Replication adds redundancy while consuming storage, writes, and network traffic.

Size the combination using measured workloads, retention, encoded byte sizes, replica placement, and failure headroom. Treat pooled arithmetic as a starting bound, then validate whole-copy placement and the real limiting resource.

[kafka-reference:scaling-principles]
