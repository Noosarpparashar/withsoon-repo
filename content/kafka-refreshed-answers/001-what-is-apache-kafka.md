# What is Apache Kafka?

**Apache Kafka is an open-source, distributed event-streaming platform for publishing, retaining, and consuming streams of events.** Its partitioned log separates systems that produce data from applications that read and process it, allowing them to progress independently within the available retention and capacity.

Kafka is designed for high throughput, low latency, horizontal scalability, durable event storage, and fault tolerance. Actual latency and durability depend on configuration, workload, and failure conditions. Stream-processing applications such as Kafka Streams or Spark Structured Streaming perform transformations and analytics; brokers primarily store and serve the event log.

## 1. How Kafka works

[kafka-reference:producer-cluster-consumers]

1. Producers publish events to a topic and select a partition using an explicit assignment, key, or partitioning strategy.
2. Brokers host the topic's partitions and append new records through each partition's leader.
3. Configured replicas copy partition data to other brokers.
4. Consumers pull records using partition positions and track their progress.
5. Retention and compaction policies govern which historical data remains available. Reading a record does not itself delete it.

Producer acknowledgements, replication, in-sync replica requirements, and failure handling determine the durability guarantee. Merely having multiple brokers does not mean every acknowledged write survives every failure.

## 2. Core components

| Component | Description |
| --- | --- |
| Producer | Client that publishes records to Kafka topics |
| Consumer | Client that reads records from assigned partitions |
| Topic | Named logical stream divided into partitions |
| Partition | Ordered log used for storage distribution and parallelism |
| Broker | Kafka server that stores and serves partition replicas |
| Cluster | Cooperating Kafka servers, with broker and metadata-controller roles |
| Offset | Record position within one topic-partition and its lifecycle; it is not a global event ID |
| Consumer group | Standard consumer coordination in which members share assigned partitions; separate groups track independent progress |
| Replication | Copies of partition data across brokers for fault tolerance |
| Leader | Partition replica that accepts writes and normally serves consumer reads |
| Follower | Replica that fetches and synchronizes data from its leader; eligible replicas may become leader |
| KRaft | Kafka's Raft-based metadata/controller quorum mechanism, distinct from replication of topic payloads |

For standard consumer groups, a partition is assigned to one active member at a time; a consumer can own several partitions. Separate groups can each consume the same topic independently. Leader-based reads are the usual path, though configured follower fetching is possible.

## 3. How Kafka stores data

Kafka organizes records as a **distributed, partitioned append-only log**. New records append at increasing offsets within a partition; different partitions have independent offset sequences.

[kafka-reference:partitioned-event-log]

- Ordering is by offset within a partition, not a total order across the topic or a guarantee of business event-time order.
- Offsets are unique only within their topic-partition scope and lifecycle. Compaction and deletion can leave gaps.
- Retention can remove old segments by time/size policy. Compaction can remove superseded records for a key according to its rules; the log is not an immutable archive of every event forever.
- Consumers can replay retained, readable history by choosing earlier positions. Consuming or committing an offset does not erase the shared log.

## 4. E-commerce CDC example

An order database records inserts, updates, and deletes. A Debezium connector captures changes and publishes them to a configured Kafka topic. Independent downstream applications then read Kafka rather than each polling the operational database.

[kafka-reference:orders-cdc-fanout]

The source database still incurs CDC/snapshot and replication-reading overhead. The benefit is avoiding a separate extraction workload for every downstream application, not eliminating all source load.

Debezium commonly runs in Kafka Connect. A separate, suitable sink connector can deliver data to a warehouse, while Spark can transform events and write an analytical lake/table. Kafka Connect is a connector framework, not an automatic built-in writer to every destination. CDC deletes, ordering, schema handling, and replay-safe updates still need a correct processing/sink design.

## 5. Why can Kafka achieve high throughput?

| Technique | Benefit and qualification |
| --- | --- |
| Sequential append I/O | Avoids random in-place updates for the normal write path |
| OS page cache | Frequently read log data can be served without repeated physical disk reads |
| Zero-copy transfer where applicable | Reduces copying on supported serving paths; this is not a guarantee for every transport/security configuration |
| Batching | Amortizes network requests and per-record overhead |
| Compression | Reduces transferred/stored bytes at a CPU cost that depends on the codec and data |
| Partitioning | Distributes storage and permits parallel producers/readers, subject to partition placement and workload skew |
| Pull-based reads | Lets consumers fetch in batches and control their pace; it does not create additional processing capacity |

High throughput does not mean unlimited capacity or constant low latency. Payload size, batching delay, replication, compression, disk/network resources, and consumer/sink performance all matter.

## 6. Kafka versus a traditional message queue

| Feature | Kafka's retained-log model | Typical acknowledgement-based work queue |
| --- | --- | --- |
| Architecture | Partitioned distributed event log | Delivery/acknowledgement-oriented queue |
| Retention | Policy-based; independent of consumption | Messages typically removed after successful acknowledgement |
| Replay | Earlier retained positions can be reread | Depends on product and retention/replay features |
| Consumption | Separate consumer groups can each read the stream | Competing workers typically share message deliveries |
| Scalability | Partition-based distribution and parallelism | Implementation-dependent |
| Common emphasis | Event history, integration, streaming applications | Task dispatch and message delivery |

This compares common models, not every product or Kafka consumption feature. Some queue systems also support retained history or replay, and Kafka supports multiple consumption patterns. The useful distinction is the retained partition log and independent processing positions.

## 7. Common use cases

- Change Data Capture and real-time ETL.
- Event-driven services and microservice integration.
- Log aggregation and operational monitoring.
- Fraud detection and real-time analytics.
- IoT and application-event ingestion.
- Event sourcing where its retention, identity, and consistency requirements are deliberately implemented.
- Streaming data into analytical lakes and warehouses.

## Interview-ready answer

Apache Kafka is a distributed event-streaming platform built around durable, partitioned logs. Producers publish records to topics, brokers store and replicate their partitions, and consumers read using offsets. Separate consumer groups can process the same events independently, and consumption does not delete the retained history. Kafka combines batching, sequential I/O, compression, and partition-level parallelism for high throughput. It is widely used for CDC, real-time pipelines, analytics, and event-driven applications, with durability and replay guarantees determined by the configured policies and processing design.
