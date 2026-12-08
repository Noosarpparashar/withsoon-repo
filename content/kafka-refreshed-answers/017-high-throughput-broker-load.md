# What happens to broker load at very high throughput, such as 1 GB per second?

At high throughput, Kafka must sustain **producer traffic, replica writes and transfers, consumer fetches, and retained storage**. CPU, memory, page cache, networking, and request processing can all become limiting resources.

Replication and consumer fan-out can make the cluster's work much larger than unique application ingestion. Use explicit units: this example means **1 decimal GB/sec = 1,000 MB/sec**, not 1 GiB/sec.

## 1. How is 1 GB/sec distributed across brokers?

Assume evenly busy partitions, balanced leaders/followers, healthy replicas, and one consumer group reading every record once at the production rate:

| Parameter | Value |
| - | - |
| Application producer throughput | 1,000 MB/s |
| Brokers | 5 |
| Logical partitions | 100 |
| Replication factor | 3 |
| Full-stream consumer groups | 1 |
| Average throughput per partition | 10 MB/s |
| Leaders per broker | 20 |
| Follower replicas per broker | 40 |

Each broker hosts sixty copies in this balanced example. It averages 200 MB/sec of client produce data and 400 MB/sec of incoming follower-replication data, yielding **600 MB/sec of record-data log appends**.

These are averages, not worst-case broker values. Uneven partition sizes, hot leaders, consumer placement, failures, and recovery can make individual loads much higher. The calculations assume the same encoded record-byte rate for storage and data transfers, with no further compression transformation.

## 2. Network bandwidth impact

RF3 requires two additional data copies. The ideal data-path accounting is:

| Operation | Cluster data rate | Average per broker |
| - | - | - |
| Producer ingress | 1,000 MB/s | 200 MB/s |
| Follower replication ingress | 2,000 MB/s | 400 MB/s |
| Leader replication egress | 2,000 MB/s | 400 MB/s |
| Consumer egress, one full-stream group | 1,000 MB/s | 200 MB/s |
| Total ingress | 3,000 MB/s | 600 MB/s |
| Total egress | 3,000 MB/s | 600 MB/s |

The same replication transfer appears at the sending broker's egress and the receiving broker's ingress. These are endpoint/direction totals, not two independent copies to add again to the storage calculation.

At 600 decimal MB/sec, each broker averages **4.8 Gbps ingress and 4.8 Gbps egress**, excluding request/response framing, fetch requests, acknowledgements, TLS, retries, and other traffic.

A full-duplex 10 Gbps interface has a nominal rate in each direction; do not add 4.8 + 4.8 and compare that sum with a single-direction limit. Nor does this arithmetic prove that a 10 Gbps broker or its network path can sustain the workload. Actual NIC throughput, cross-zone links, CPU, skew, spikes, and recovery headroom must be tested.

## 3. Disk and log-write impact

```text
Replica log-write data = application rate × RF
                      = 1,000 × 3 = 3,000 MB/s
Average per broker    = 3,000 / 5 = 600 MB/s
```

[kafka-reference:high-throughput-operation-loads]

These are record-data append rates across leader and follower logs, not exact physical device-write throughput. Filesystem behavior, indexes, compaction, flush/writeback, and storage implementation add or reshape I/O; an acknowledged append is not necessarily an individual record fsync.

Consumer fetches do not necessarily cause physical disk reads. Caught-up readers can often read recent data from the OS page cache. Follower fetches also read leader data, so the leader serves 2,000 MB/sec of replication data in addition to the 1,000 MB/sec consumer fetch stream in this example.

Historical replay, slow readers whose working sets no longer fit in cache, and replica catch-up can increase physical reads significantly. With tiered storage, older reads can involve the remote tier. Avoid deriving disk-read demand only from the consumer count or assuming cache always eliminates reads.

## 4. CPU and memory impact

| Resource | Potential high-throughput cost |
| - | - |
| CPU | Protocol handling, validation/checksums, TLS, and applicable compression or format-conversion work |
| JVM heap | Request buffers, metadata, producer state, and other broker objects |
| OS page cache | Recently appended and frequently fetched log data |
| Network-processing threads | Produce, fetch, and replication network processing |
| Request-handler threads | Request execution and associated storage/coordination work |
| Request queues | Waiting work when arrival exceeds service capacity |
| Garbage collection | Latency and pauses when allocation/heap pressure is excessive |

More heap is not automatically better: the broker also needs OS memory for caching and other allocations. Conversely, an undersized heap can cause its own failures. Tune from measured heap/GC, OS pressure, cache effectiveness, and latency rather than a universal heap fraction.

Not every compressed batch requires full broker recompression. Producer settings, topic compression policy, conversions, and the actual serving path determine CPU work.

## 5. What happens when brokers overload?

[kafka-reference:high-throughput-overload-flow]

If replica progress falls behind, ISR membership can shrink. With `acks=all`, writes are rejected when current ISR cannot satisfy `min.insync.replicas`; failures and timeouts also have other possible causes.

Minimum ISR is not the exact acknowledgement count. An `acks=all` write must meet the current ISR replication requirements, even when the minimum is lower than that ISR's size.

Consumer lag can also come from slow application processing or sinks while the brokers remain healthy. Diagnose the limiting layer before adding brokers or raising ingestion.

## 6. Retained storage at sustained 1 GB/sec

Treat 1,000 MB/sec as the stored encoded record-data rate after compression, before replication:

| Retention | One-copy retained data | Across RF3 copies |
| - | - | - |
| 1 minute | 60 GB | 180 GB |
| 1 hour | 3.6 TB | 10.8 TB |
| 1 day | 86.4 TB | 259.2 TB |
| 3 days | 259.2 TB | 777.6 TB |
| 7 days | 604.8 TB | 1,814.4 TB, or 1.8144 PB |
| 30 days | 2,592 TB, or 2.592 PB | 7,776 TB, or 7.776 PB |

These decimal-unit calculations assume the rate is sustained for the entire interval. A short-lived peak should not automatically be used as a measured average for retention sizing.

Indexes, internal data, filesystem overhead, segment-cleanup granularity, maintenance copies, and recovery capacity are excluded. Compacted topics need a retained-state model, and tiered storage changes broker-local disk requirements. The table is not a safe disk-capacity target.

## 7. Interactive broker-load calculator

[kafka-reference:high-throughput-load-calculator]

At the defaults, five brokers average 600 MB/sec each in log writes, 4.8 Gbps ingress, 4.8 Gbps egress, and 362.9 TB of replica record data each over seven days. The cluster retains 1,814.4 TB across copies before additional overhead or headroom.

Increase full-stream consumer groups to see outgoing traffic grow without changing producer ingress or replicated retention. Change RF to see its write, transfer, and storage cost. The calculator rejects RF placements requiring more distinct brokers than supplied.

These are ideal balanced averages, not a prediction of the busiest broker. The model assumes enough suitable partitions and balanced replicas/readers; it does not simulate actual placement, hardware limits, cache misses, or failures.

## 8. How can Kafka scale for this workload?

| Strategy | Benefit and condition |
| - | - |
| Add brokers | More resource capacity when useful leaders/replicas are placed on them |
| Add partitions where needed | More independent logs and potential parallelism, with overhead and possible key remapping |
| Use faster storage such as suitable NVMe SSDs | More storage bandwidth/IOPS when storage is the bottleneck |
| Increase network capacity, such as suitable 25/100 Gbps links | More network allowance when end-to-end paths and hosts support it |
| Benchmark LZ4 or Zstandard compression | Can reduce bytes at a CPU/latency trade-off; actual ratio matters |
| Tune producer batching | Can reduce per-record request overhead while respecting latency requirements |
| Balance leadership and replica placement | Avoid concentrating actual bytes and work on a few brokers |
| Reserve operational headroom | Accommodate spikes, failed brokers, maintenance, and catch-up |
| Use tiered storage where suitable | Offload older segments, with remote-read and operational trade-offs |

Since the model already treats input as compressed stored bytes, enabling compression cannot be applied as an additional assumed saving without changing the measured input rate. Choose hardware and settings through representative benchmarks rather than these arithmetic rates alone.

## 9. Production metrics

| Metric | Purpose and scope |
| - | - |
| `BytesInPerSec` | Record-data ingress from clients in the selected topic/broker scope |
| `BytesOutPerSec` | Record-data egress to clients in the selected scope |
| `ReplicationBytesInPerSec` | Data received from other brokers |
| `ReplicationBytesOutPerSec` | Data sent to other brokers |
| `UnderReplicatedPartitions` | Led partitions with fewer ISR copies than assigned |
| `UnderMinIsrPartitionCount` | Led partitions below minimum ISR |
| `RequestHandlerAvgIdlePercent` | Request-handler pool availability |
| `NetworkProcessorAvgIdlePercent` | Network-processing pool availability |
| `RequestQueueSize` | Waiting request backlog |
| `TotalTimeMs` | Request-type latency distribution in its metric scope |
| Consumer lag | Application progress versus source availability; account for the framework's offset tracking |
| Disk utilization and latency | Space, bandwidth/IOPS pressure, and device response time |

Check version/exporter-specific definitions and OS/NIC counters. Kafka record-byte counters are not necessarily total on-wire NIC traffic. Monitor individual brokers and latency distributions, not only cluster averages.

## Interview-ready answer

At 1 GB/sec, broker load includes replica writes, replication transfers, consumer fan-out, and retained data, rather than just incoming producer bytes. With five balanced brokers and RF3, the example averages 600 MB/sec of log writes per broker. With one full-stream group, average network traffic is 4.8 Gbps in each direction per broker before overhead.

CPU, storage, networking, page cache, and request processing can become bottlenecks. Saturation can increase latency and lag and may reduce ISR or cause write failures. Size and validate the cluster for measured encoded data rates, retention, fan-out, placement skew, and failure/recovery conditions.
