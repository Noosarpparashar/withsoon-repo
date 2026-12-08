# What is a Kafka broker?

A Kafka broker is an **individual Kafka server that receives producer requests, stores partition replicas, serves consumer fetches, and participates in data replication**. Multiple brokers form the data-serving part of a Kafka cluster.

A broker can host leaders and follower replicas for many partitions across multiple topics. In KRaft, `node.id` identifies a server node and must be unique across the cluster's brokers and controllers; broker identity is distinct from a topic's partition IDs.

## 1. Kafka broker architecture

Consider the `orders` topic with three logical partitions, replication factor three, and three brokers:

[kafka-reference:topic-replica-placement]

Each partition has three copies, including its leader: nine replicas in total. Each broker hosts a copy of each partition in this example, while leadership is distributed across brokers.

A broker need not contain every partition of a topic. Its assigned replicas determine what data it stores, and it may host partitions from several topics.

## 2. Responsibilities of a Kafka broker

| Responsibility | Description |
| - | - |
| Message ingestion | Handles produce requests for partitions it leads |
| Data storage | Maintains assigned partition-replica logs |
| Message serving | Handles consumer fetch requests for eligible data |
| Replication | Followers fetch data from leaders to maintain replica copies |
| Retention | Deletes eligible old log segments according to configured policies |
| Compaction | Cleans superseded keyed records in eligible compacted logs |
| Offset management | Hosts consumer-group coordination and committed-offset storage when assigned that role |
| Transaction management | Coordinates Kafka transactions when assigned the relevant transaction-coordinator role |
| Access control | Applies configured authentication, authorization, and quotas |
| Metadata | Maintains and serves its local view of cluster metadata |

Consumer-group offsets are stored in the internal `__consumer_offsets` topic, whose partitions are themselves replicated across brokers. Transaction coordination uses internal state such as `__transaction_state`.

This does not mean every application stores its progress in Kafka. Spark Structured Streaming tracks its recovery progress in its own checkpoint rather than relying on Kafka consumer-group offset commits.

## 3. Internal architecture of a broker

[kafka-reference:broker-request-path]

Important components include network processing, request-handler threads, log and replica management, group coordinators, transaction coordinators, and background maintenance such as cleaning.

Kafka also relies on the **operating system page cache**, which is separate from the JVM heap. Appending a log record does not imply that every write immediately forces the record onto physical storage. The request path includes asynchronous processing and responses that the simplified diagram omits.

## 4. What happens when a producer sends a record?

Suppose partition 0 is led by Broker 1 and has two follower replicas:

[kafka-reference:broker-produce-replication]

1. The producer obtains metadata, often using a cached view refreshed when needed.
2. It chooses a partition using explicit selection, a key, or its partitioner.
3. It sends the produce request to that partition's leader.
4. The leader validates and appends the record batch to its log.
5. Followers fetch from the leader and append copies to their own logs.
6. The leader responds according to the requested acknowledgement setting.
7. Consumers fetch records when the replication/visibility rules make them eligible.

For `acks=all`, the write must satisfy the current in-sync replica conditions. `min.insync.replicas` sets a minimum requirement; it does not mean only that many replicas acknowledge when the current ISR is larger.

Acknowledgement is not a guarantee that all replicas fsync each individual record. Transactional records also have isolation-dependent visibility: `read_committed` consumers do not expose aborted records and must respect transaction completion. Consumer fetch visibility and the producer receiving its response are not a strict application-level timing sequence.

## 5. How does a broker store data?

A broker stores its local partition replicas under configured log directories. A simplified example is:

```text
/kafka-logs/
├── orders-0/
│   ├── 00000000000000000000.log
│   ├── 00000000000000000000.index
│   └── 00000000000000000000.timeindex
├── orders-2/
│   ├── 00000000000000000000.log
│   ├── 00000000000000000000.index
│   └── 00000000000000000000.timeindex
├── payments-1/
├── users-0/
└── __consumer_offsets-5/
```

| File | Purpose |
| - | - |
| `.log` | Encoded record batches in a segment |
| `.index` | Sparse mapping from relative offsets to byte positions |
| `.timeindex` | Sparse timestamp-to-offset index |

Partition logs roll into multiple segments. Base-offset filenames do not imply a fixed number of records per segment, and other metadata files can exist.

Sequential appends, buffering, and the OS page cache help throughput. Old data may still require physical reads. This is the conventional broker-local layout; tiered-storage configurations can keep older segments in remote storage as well.

## 6. How do brokers provide fault tolerance?

Replication keeps copies of each partition on different brokers. In this example, all replicas start in sync and a separate controller quorum remains available:

[kafka-reference:broker-failure-scenario]

When Broker 1 fails, an eligible replica can take over partition 0 leadership. Partitions already led by Brokers 2 and 3 retain their leaders, although their copies on Broker 1 become unavailable.

With two healthy in-sync replicas per partition, `min.insync.replicas=2` and `acks=all` allow writes after failover. Raising the minimum to three blocks those writes while only two replicas are in sync, even though leaders can remain available for reads.

This is a settled-state illustration, not zero-time failover. Acknowledgements, replica lag, connectivity, election policies, and controller availability determine the actual result. Replication factor three alone does not guarantee continued writes through every failure combination.

## 7. Kafka broker vs Kafka controller

KRaft separates the data-serving broker role from the metadata control role:

[kafka-reference:broker-controller-planes]

| Kafka broker | Kafka controller |
| - | - |
| Hosts application partition replicas | Maintains cluster metadata through the controller quorum |
| Handles produce requests | Coordinates partition leadership changes |
| Handles consumer fetch requests | Tracks broker registration and liveness |
| Replicates topic data | Coordinates replica assignment metadata |
| Primarily the data plane | Primarily the control plane |
| Capacity follows data workload | Quorum size follows metadata availability and operational requirements |

`process.roles` can select `broker`, `controller`, or `broker,controller`. Combined roles can simplify development, but dedicated roles provide isolation and independent operation for critical deployments.

The three controllers shown are separate nodes from the three brokers. A majority is required for metadata-quorum progress; the metadata quorum is not the topic's replication factor. Adding controllers does not add application-data storage capacity.

## 8. Important broker configurations

| Configuration | Purpose |
| - | - |
| `node.id` | Unique KRaft node identifier |
| `process.roles` | Broker, controller, or combined roles |
| `listeners` | Listener endpoints on which the server accepts connections |
| `advertised.listeners` | Addresses published for clients and other relevant connections to reach the server |
| `log.dirs` | Local partition-data directories |
| `num.network.threads` | Network-processing thread count |
| `num.io.threads` | Request-handler thread count |
| `num.replica.fetchers` | Replica-fetching parallelism |
| `default.replication.factor` | Default replication factor where no explicit count is supplied, such as ordinary automatic topic creation |
| `num.partitions` | Default partition count for ordinary automatically created topics |
| `log.retention.hours` | Default delete-retention time, subject to more specific settings and topic overrides |
| `min.insync.replicas` | Minimum ISR requirement for writes requesting `acks=all` |
| `message.max.bytes` | Largest accepted record batch after compression when enabled; a topic can override it with `max.message.bytes` |

This is a selected reference, not a complete runnable server configuration. Listener/security protocols, controller connectivity, storage formatting, and deployment-specific settings also need configuration. Client-facing advertised addresses must be reachable by those clients.

## 9. How many brokers are required?

Size for ingestion, consumption, replication, retention, disk capacity, network, CPU, partition placement, and failure/recovery requirements.

A simplified capacity model is:

```text
B = max(B_storage, B_write, B_egress, replication_factor)
```

[kafka-reference:broker-capacity-model]

At 100 decimal MB/sec sustained for seven days with replication factor three, the model stores **181.44 TB** across replicas. With 4 TB per broker and 70% target utilization, usable planned capacity is 2.8 TB per broker: `ceil(181.44 / 2.8) = 65` brokers for storage.

It models 300 MB/sec of replicated writes. Two groups each reading the full stream plus two follower copies give 400 MB/sec of outgoing data. Applying a 150 MB/sec per-broker budget at 70% independently to each traffic constraint gives three brokers for writes and four for egress. Storage dominates the resulting estimate of 65.

These are arithmetic assumptions, not measured Kafka capacity. The write and outgoing budgets are separate constraints with the same numeric input; they are not one shared bandwidth pool. Replication egress is not the same as physical disk-read traffic because the page cache may serve it.

The model does not count dedicated controllers. It also does not prove that a deployment survives a broker or rack failure within the target utilization. Benchmark independent disk/network limits, CPU, hot partitions, real compression, internal topics, segment/index overhead, rebalancing, catch-up loads, and failure headroom before choosing a production count.

## 10. What happens when a broker is added?

A new broker adds potential storage and processing capacity. Existing partitions are not necessarily redistributed just because it joins:

[kafka-reference:broker-reassignment]

Kafka partition reassignment tools or a separately configured balancing system can move replicas and adjust placement. The new broker may also receive partitions from subsequently created topics.

Moving existing replicas to a new broker does not change their logical partition IDs or record offsets. It is different from increasing a topic's partition count, which can change hash-based routing for future records.

Reassignment copies data and consumes network, disk, and CPU. Plan and monitor it to avoid overwhelming the brokers already serving traffic.

## 11. Important broker and controller monitoring metrics

| Metric | What to inspect |
| - | - |
| `BytesInPerSec` | Incoming topic-data throughput in the relevant scope |
| `BytesOutPerSec` | Outgoing topic-data throughput; also inspect replication-specific traffic counters |
| `MessagesInPerSec` | Incoming record rate |
| `UnderReplicatedPartitions` | Led partitions with fewer ISR copies than assigned replicas |
| `OfflinePartitionsCount` | Controller view of partitions lacking an available leader |
| `UnderMinIsrPartitionCount` | Led partitions below their configured minimum ISR |
| `RequestHandlerAvgIdlePercent` | Request-handler pool availability; low idle time can indicate saturation |
| `NetworkProcessorAvgIdlePercent` | Network-processing pool availability |
| `RequestQueueSize` | Backlog waiting for request processing |
| CPU utilization | CPU pressure and processing contention |
| Disk utilization | Space consumption and storage pressure; inspect I/O latency separately |
| Network utilization | Link usage, congestion, and bandwidth constraints |

Metric names, JMX object scopes, and exporter labels depend on version and collection setup. `OfflinePartitionsCount` belongs to controller monitoring, not a generic local broker counter. Correlate data rates with request latency, errors, replica lag, disk latency, and consumer progress rather than interpreting one metric alone.

## 12. Broker vs cluster vs topic vs partition

| Component | Definition |
| - | - |
| Cluster | Kafka deployment with brokers and, in KRaft, controller roles |
| Broker | Individual data-serving Kafka server |
| Topic | Named logical stream of related events |
| Partition | Independent ordered log within a topic |
| Replica | Copy of a partition hosted by a broker |
| Controller | Coordinates metadata and partition leadership through KRaft |
| Segment | File-based subdivision of a partition replica's log |

## Interview-ready answer

A Kafka broker is a server in a Kafka cluster that handles producer requests, stores partition replicas, serves consumers, and participates in replication. One broker can host leaders and followers for partitions from multiple topics.

Distributing partition replicas across brokers enables scalable storage and throughput. Eligible replicas can replace a failed leader, subject to replication health and election conditions. Brokers use sequential appends, page caching, batching, and efficient networking to serve event streams.

In KRaft, brokers provide the data plane while controllers coordinate cluster metadata. A broker is the infrastructure unit; a partition is the ordered-log unit of data storage and parallelism.
