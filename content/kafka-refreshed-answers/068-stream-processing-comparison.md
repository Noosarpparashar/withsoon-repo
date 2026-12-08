# What are the differences among Kafka Streams, Spark Streaming, and Flink?

**Kafka Streams is an application library, Spark Structured Streaming is a distributed engine built on Spark SQL, and Flink is a distributed engine designed around stateful stream processing.** Choose from the required APIs, state, latency, connectors, recovery behavior, and deployment model.

Here, Spark means Structured Streaming. Legacy Spark Streaming uses DStreams and is a different, previous-generation API; Apache Spark recommends Structured Streaming for new streaming applications.

## 1. Comparison

| Feature | Kafka Streams | Spark Structured Streaming | Apache Flink |
| - | - | - | - |
| Type | Kafka-native JVM application library | Distributed engine using Spark SQL | Distributed streaming and batch engine |
| Execution | Processes records through application tasks | Micro-batch by default; other modes are version-dependent | Long-running streaming operators; bounded execution also supported |
| Latency | No micro-batch boundary; buffering, state, and commits still matter | Trigger/scheduling and processing matter; supported lower-latency modes also exist | No micro-batch boundary; buffering, state, checkpoints, and sinks still matter |
| Throughput | Depends on topology, partitions, hardware, and durability | Depends on query, resources, batching, and sink | Depends on job, resources, state, and sink |
| Deployment | Application instances in the team's runtime | Driver and distributed executors | JobManager and TaskManagers |
| Cluster requirement | Kafka and application compute; no separate Streams processing service | Distributed compute for production workloads | Distributed compute for production workloads |
| Languages/APIs | Java API, usable from JVM languages such as Scala | Python, Scala, Java, SQL and supported APIs | Java, Python, SQL and supported APIs |
| Sources | Kafka-centric | Multiple supported sources | Multiple supported sources |
| State | Local stores, including persistent RocksDB stores | Executor state-store providers, including RocksDB | Operator/keyed state with supported heap, RocksDB, or other backends |
| Recovery | Task restoration, Kafka state logs, and input replay | Durable checkpoint progress/state and source replay | Consistent checkpoints, state restoration, and source replay |
| Exactly-once | Supported within configured Kafka processing boundaries | Requires suitable mode, source, and sink semantics | Requires suitable checkpoint, source, and sink semantics |
| Event time | Timestamp-based stream time and window semantics | Event-time operations with watermarks and state | Event time, watermarks, timers, and windows |
| Late-event control | Window grace and operation-specific stream-time rules | Watermarks and operator/output-mode rules | Watermarks, timers, and operator-specific lateness rules |
| Complex event processing | Implement patterns through chosen APIs/application logic | Implement patterns through supported query/state APIs | Dedicated CEP library and SQL pattern capabilities |
| Batch | No general-purpose distributed batch engine | Shared batch and streaming data-processing APIs | Bounded input and batch execution supported |
| Operations | Own app deployment, state, scaling, and Kafka operations | Own or use managed Spark compute, state, and recovery | Own or use managed Flink compute, state, and recovery |
| Common fit | Kafka-centric services and transformations | ETL, lakehouse ingestion, and analytics | Stateful event-driven jobs and complex event-time requirements |

These are architectural distinctions, not a latency or throughput ranking. Millisecond latency targets require measurements under the actual workload, durability, state, and sink settings. A record-oriented engine can still batch network traffic and delay visible output.

## 2. Architecture

[kafka-reference:stream-engine-architectures]

Kafka Streams runs inside application instances. It does not supply a separate resource manager: the team still provides application hosts or containers and a Kafka cluster.

Spark's driver coordinates executors and query progress. The default execution mode schedules available work as micro-batches. Stateful operators maintain distributed partitions of state with durable recovery information.

Flink's JobManager coordinates the job, while TaskManagers execute operator subtasks. State is partitioned across the relevant operators, and checkpoints record consistent recovery information. Task slots and operator parallelism need deliberate resource planning.

## 3. Record-oriented processing versus micro-batches

[kafka-reference:stream-engine-execution-timeline]

The illustration uses six synthetic arrival times and a one-second micro-batch schedule by default. It shows potential waiting for the next boundary, not measured processing or output completion time. Actual Spark batches can run longer than the trigger interval; later batches then wait for available execution capacity.

Kafka Streams and Flink do not require waiting for that Spark micro-batch boundary. They still have queues, buffering, backpressure, state operations, and sink behavior. Neither guarantees that every arrival immediately becomes a durable visible result.

### Modern Spark execution modes

Do not equate all Structured Streaming execution with micro-batches. Spark 4.3 documents Real-time Mode, introduced in 4.1, for supported lower-latency queries. Its supported stateful operations and APIs differ by version; it is not a drop-in mode for every query.

The older experimental Continuous Processing mode has different restrictions and at-least-once guarantees. Real-time Mode's processing guarantees must also be distinguished from external sink delivery. Verify the exact Spark distribution, connectors, query shape, and mode rather than quoting a universal latency number.

## 4. State and fault tolerance

| Aspect | Kafka Streams | Spark | Flink |
| - | - | - | - |
| Working state | Local task state stores | State partitions managed on executors | Keyed and operator state on subtasks |
| State restoration | Logged stores/changelogs or applicable replayable source state | Durable checkpointed state through the configured provider | Configured checkpoint state storage and backend |
| Input progress | Kafka task input positions | Source positions recorded in query checkpoints | Source positions included in recovery snapshots |
| Planned changes | Compatible application/topology/state restoration rules | Checkpoint restart subject to query and state compatibility | Savepoints and compatible state/operator mappings |
| Custom state | Processor and state-store APIs | Supported stateful query and custom-state APIs | Keyed/operator state, timers, and supported APIs |

Watermarks, stream time, and grace periods are related event-time concepts, but they are not interchangeable APIs. Confirm when the chosen operator accepts late events, emits updates, finalizes output, and removes state.

Flink is worth evaluating for extensive custom timers, long-lived state, complex event patterns, and event-time control. Kafka Streams can simplify state recovery in a Kafka-centric application. Spark can simplify stateful analytics that share its broader data engineering stack.

State size, key skew, checkpoint duration, restoration time, schema/serializer compatibility, and rescaling behavior matter for all three. A savepoint or checkpoint does not make arbitrary code and state changes compatible, and a state store is not automatically a permanent system of record.

## 5. Exactly-once scope

| Technology | Mechanism and boundary |
| - | - |
| Kafka Streams | Configured Kafka transactions coordinate covered output, input progress, and state recovery |
| Spark | Recoverable progress/state, replayable input, and a compatible sink protocol |
| Flink | Consistent checkpoints, replayable source progress, and a compatible sink protocol |

Kafka Streams can use:

```properties
processing.guarantee=exactly_once_v2
```

This is a processing configuration, not a guarantee for arbitrary external database calls. All three may retry internal work after failure; exactly-once concerns consistent state or covered observable effects, not executing application code only once.

For example, Spark's built-in Kafka sink has at-least-once writes and can emit duplicates. Database writes, notifications, and APIs need suitable idempotency or transactional replay protection. Flink and Spark end-to-end guarantees likewise depend on the particular source/sink connector, mode, and configuration.

## 6. Scaling

| Technology | Scaling units |
| - | - |
| Kafka Streams | Application instances, stream threads, and available topology tasks |
| Spark | Executor/task capacity and input/shuffle partitions |
| Flink | TaskManager resources, task slots, operator parallelism, and source splits |

For a simple Kafka Streams source subtopology reading one 100-partition topic, there are 100 partition-based source tasks. Extra instances or threads beyond the available active tasks do not increase that stage's input parallelism. More complicated topologies and repartition topics need their own task analysis.

For Spark's default Kafka micro-batch mapping, source partitioning follows Kafka partitions, but minPartitions can split offset ranges to increase read tasks. Downstream repartitioning changes later processing rather than that original read stage. This is not a universal one-partition/one-core rule for every Spark mode.

Flink's Kafka source also maps topic-partition work to source readers; its downstream operator parallelism can differ. Adding downstream workers does not automatically fix source skew, a slow sink, hot keys, or expensive state recovery.

## 7. Choosing an engine

**Kafka Streams** fits Kafka-to-Kafka filtering, routing, enrichment, joins, and stateful services when JVM application deployment is a good match. Lightweight describes the library model, not a promise that all stateful workloads are operationally trivial.

**Spark Structured Streaming** fits ETL, CDC processing, lakehouse ingestion, and analytics when Spark's APIs and execution modes meet the SLA. Shared batch/streaming skills can also help with backfills and reconciliation.

**Flink** fits workloads needing explicit state, timers, event-time behavior, CEP, or continuously executing event-driven operators. Validate the chosen Java, Python, or SQL path because feature and connector support differ.

Benchmark the whole path, including backpressure, state growth, checkpoint/recovery cost, failure behavior, and sink visibility. A framework label alone does not establish an SLA.

## 8. Banking example

[kafka-reference:stream-engine-banking-roles]

| Requirement | Example choice |
| - | - |
| Validate and enrich Kafka transaction events | Kafka Streams |
| Evaluate fraud rules with a strict response-time target | Flink, subject to measured end-to-end latency |
| Maintain keyed working state for transaction rules | Flink with defined state lifecycle and recovery |
| Ingest validated transactions into Iceberg | Spark with a compatible sink path |
| Generate hourly business reports | Spark batch/SQL workflows |
| Run historical backfills | Spark batch processing and controlled correction writes |

These roles can coexist, but deploying all three is not mandatory. Independent branches need their own identities, progress, state, and sink guarantees. Durable customer history may belong in a separate database or table store rather than only in a processor's working state.

## 9. Workload-fit matrix

This qualitative guide replaces numerical scores that could look like benchmark results.

| Need | Kafka Streams | Spark | Flink |
| - | - | - | - |
| Low response latency | Evaluate topology, buffering, and commit behavior | Evaluate the supported execution mode and query | Evaluate operators, state, buffering, and sink |
| Batch analytics | Requires another batch engine for general analytics | Strong fit for existing Spark analytics | Supported bounded/batch execution |
| Complex custom state | Processor/state-store APIs | Supported custom-state APIs, with mode constraints | Keyed/operator state and timer APIs |
| Application deployment | Embedded JVM library; operate app instances | Driver/executor runtime | JobManager/TaskManager runtime |
| Data engineering integration | Kafka-focused library and ecosystem | Broad Spark SQL/data-processing ecosystem | Evaluate required connectors and APIs |
| Kafka-native processing | Direct Kafka Streams fit | Kafka source/sink connector semantics | Kafka connector semantics |
| CEP patterns | Application implementation | Supported query or custom-state implementation | Dedicated CEP library and SQL patterns |

## 10. Interview-ready answer

Kafka Streams is a Kafka-native JVM library deployed as application instances. Spark Structured Streaming is a distributed engine using Spark SQL, with micro-batches by default and supported lower-latency modes in newer versions. Flink is a distributed engine with continuous streaming operators, state, event time, timers, and CEP support.

I choose Kafka Streams for Kafka-centric services, Spark for ETL and analytics that fit its APIs and SLA, and Flink when its stateful/event-time controls suit the application. I verify end-to-end latency, connector guarantees, recovery, scaling, and operational cost rather than assuming an engine guarantees speed or exactly-once output everywhere.
