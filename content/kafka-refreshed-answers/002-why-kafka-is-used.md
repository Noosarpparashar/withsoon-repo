# Why is Kafka used?

Kafka is used to **decouple event producers from downstream applications while providing a scalable, durable, replayable stream of data**. It supports near-real-time pipelines, CDC, analytics, and event-driven applications that need to progress independently.

Kafka brokers store and serve events; applications and frameworks such as Kafka Streams or Spark Structured Streaming perform the processing logic. End-to-end latency and correctness also depend on those applications and their destinations.

## 1. Decouple producers and consumers

With direct integrations, each source must deal with the availability, protocol, and delivery behavior of its downstream systems. A slow destination can propagate failures or delays unless the integrations provide their own buffering and isolation.

[kafka-reference:decoupling-comparison]

With Kafka, producers publish to an event stream and consumers subscribe independently. Producers do not need a separate delivery integration for every consumer. Consumers use the topic/event contract rather than calling each source application directly.

This reduces direct runtime coupling, but does not eliminate shared responsibilities: applications still need compatible schemas, event meanings, identity, permissions, and retention policies. Kafka itself becomes infrastructure that must be operated reliably.

## 2. High throughput

Kafka is designed for high aggregate event volumes using:

- Sequential append I/O and the operating system page cache.
- Producer/fetch batching to amortize request overhead.
- Compression to reduce network and storage bytes.
- Zero-copy transfer on supported serving paths.
- Partition-level parallelism across suitable brokers and clients.

There is no universal events-per-second capacity. Benchmark the actual payload sizes, partition distribution, replication, acknowledgements, hardware, and consumers. Batching and compression also involve latency or CPU trade-offs.

## 3. Near-real-time event processing

Events can be consumed continuously rather than waiting for a scheduled bulk extraction. Typical applications include fraud detection, live dashboards, inventory tracking, and CDC-based analytics.

[kafka-reference:orders-cdc-fanout]

The example uses independent applications for different destinations. Connector configuration, schema handling, CDC deletes, and replay-safe writes still determine the resulting behavior; Kafka does not automatically implement those business rules.

## 4. Horizontal scalability

Partition logs can be distributed across brokers, allowing storage and processing work to run in parallel.

[kafka-reference:six-partitions-three-brokers]

Add brokers when storage/network/CPU capacity is the constraint, and rebalance/reassign partition replicas as appropriate. Merely adding a broker does not automatically guarantee that existing hot partitions become balanced.

Increasing partitions can enable more useful parallelism, but also creates overhead and may change producer key-to-partition mapping. Standard consumer-group partition assignments bound that group's normal reader parallelism; adding consumers beyond the available assignments does not create extra partitions. A downstream system or hot key can remain the bottleneck.

## 5. Fault tolerance and availability

Partition replication supplies copies on multiple brokers. A replication factor of three means three replicas of each replicated partition, not three different partitions.

[kafka-reference:partition-replication-three]

If a leader fails, an eligible replica can be elected as the new leader while the required controller/quorum and replica conditions hold. Acknowledgements, minimum in-sync replicas, election policy, and the failure scenario determine whether writes remain available and whether acknowledged data is preserved. Replication reduces risk; it is not a guarantee against every failure or accidental deletion.

## 6. Durability and replayability

Consumption does not itself remove events from Kafka's retained log. Consumers can choose earlier positions for recovery, debugging, reprocessing, or backfills, provided the required records are still readable.

For example, with a seven-day retention policy, an application down for two hours may recover missed input if the records, schemas, and progress information remain available. Time retention alone is not a blanket guarantee: size limits, compaction, topic deletion, and operational conditions also matter.

A conventional consumer may resume from its committed Kafka group position. Spark Structured Streaming instead normally resumes its Kafka input from its own checkpointed progress; it does not commit source offsets to Kafka consumer groups. A replay-safe sink is still needed to prevent repeated processing from creating duplicate effects.

## 7. Multiple independent applications

Separate consumer groups can each read the same event stream at their own pace and maintain independent positions. Within one standard group, members share partition assignments rather than each receiving the entire stream.

For example, analytics, fraud detection, and warehouse ingestion can reuse the same order events. This avoids a separate source-database extraction for each application, while still consuming Kafka and downstream resources.

## 8. Buffer traffic spikes

Kafka can retain input while consumers temporarily fall behind, subject to disk capacity and retention.

[kafka-reference:traffic-spike-backlog]

In the illustrated model, **100,000 arrivals/sec − 70,000 completed records/sec = 30,000 additional waiting records/sec**. After 60 seconds, zero initial backlog grows to **1,800,000 records**.

Buffering does not increase consumer throughput or automatically slow producers. Once a spike ends, consumer capacity must exceed the new arrival rate to drain the backlog. A sustained deficit eventually runs into storage, retention, or latency requirements.

## Summary

| Feature | Why it is useful |
| --- | --- |
| Decoupling | Producers and downstream applications can operate independently through an agreed event contract |
| High throughput | Batching, efficient I/O, compression, and partitioning support large event volumes |
| Low latency | Applications can react to newly published events without scheduled bulk extraction |
| Scalability | Partition placement and useful client parallelism distribute work across capacity |
| Fault tolerance | Configured replicas and eligible leader election support recovery from broker failures |
| Durability | Retained log storage and appropriate replication/acknowledgements preserve data within the designed failure model |
| Replayability | Earlier retained input can be reread for recovery and reprocessing |
| Consumer groups | Independent applications can each process the same stream |
| Buffering | Retained backlog can absorb a temporary production/consumption mismatch |
| Ordering | Offset order is preserved within a partition, not as a global topic-wide business-event order |

## Interview-ready answer

Kafka is used to build scalable, near-real-time event pipelines that decouple producers from consumers. Its partitioned retained log supports high throughput, independent consumer groups, replay, and buffering of temporary traffic spikes. Replication and appropriate acknowledgement policies support durability and availability within a defined failure model. It is widely used for CDC, microservices, analytics, log aggregation, and data ingestion, while processing applications and sinks provide the required business logic and end-to-end correctness.
