# When would you choose Kafka instead of Pulsar?

**I would choose Kafka when its integrations, operational familiarity, partitioned event log, and Kafka Streams fit the workload and organization.** I would evaluate Pulsar when native tenant/namespace management, built-in geo-replication, subscription flexibility, or separate serving and persistent-storage layers address a concrete requirement.

Both platforms support high-throughput, durable messaging. Neither is universally faster, cheaper, or easier to operate; compare the versions, clients, deployment model, and managed-service capabilities actually available to the team.

## 1. Architectural differences

### Kafka: serving and partition logs on brokers

[kafka-reference:pulsar-comparison-kafka-architecture]

In a conventional Kafka deployment, brokers serve client requests and maintain replicated partition logs on their storage. KRaft handles cluster metadata. Partition placement, storage, and broker capacity must be planned together.

Kafka also supports tiered storage for older log segments. This can change local-disk and retention economics, but it does not make every aspect of serving and durable storage independently scalable. Self-managed deployments need a suitable remote-storage implementation and configuration; remote object storage is not automatically enabled.

### Pulsar: separate serving and persistent storage

[kafka-reference:pulsar-comparison-pulsar-architecture]

For persistent topics, Pulsar brokers serve clients and use BookKeeper bookies for durable message storage. This separates serving and storage resource pools. Pulsar also needs metadata services; the supported backend and topology depend on the version and deployment.

Calling brokers stateless refers to their relationship to durable message storage. They still handle caches, ownership, dispatch, connections, and recovery work. Independent resource pools introduce useful flexibility as well as components and failure paths to operate.

## 2. Kafka versus Pulsar

| Feature | Kafka | Pulsar |
| - | - | - |
| Architecture | Broker-centric partitioned log | Broker serving layer separate from BookKeeper storage |
| Storage | Broker storage plus optional configured tiered storage | BookKeeper plus supported tiered-storage offload |
| Metadata | KRaft in modern Kafka | Separate metadata service; backend depends on deployment |
| Scaling | Partition placement and broker capacity; tiering can reduce local storage pressure | Separate broker/bookie pools, still subject to ownership and storage constraints |
| Multi-tenancy | Resource naming, identities, ACLs, quotas, and platform controls | Native tenant and namespace administration with configured policies |
| Geo-replication | MirrorMaker 2 or supported service tooling | Built-in geo-replication with explicit topology and policy |
| Consumption | Standard consumer groups and modern share groups | Exclusive, Shared, Failover, and Key_Shared subscriptions |
| Ordering | Partition log order; share groups trade ordering for work sharing | Depends on subscription, routing, acknowledgements, and redelivery |
| Processing ecosystem | Kafka Streams plus external processing frameworks | Pulsar Functions plus external processing frameworks |
| Data integration | Kafka Connect and compatible connectors | Pulsar IO and compatible connectors |
| Schema management | Commonly an external Schema Registry | Integrated schema management and compatibility policies |
| Ecosystem fit | Strong reason to choose it when existing tools target Kafka | Check the required connectors, clients, and operational tooling |
| Operations | Brokers and KRaft roles; additional services as selected | Brokers, BookKeeper, metadata, and optional additional services |
| Delayed messaging | Commonly implemented with application or surrounding infrastructure | Native delayed delivery for supported subscription types |
| Managed deployment | Evaluate provider versions, features, support, and cost | Evaluate provider versions, features, support, and cost |

Kafka Streams and Pulsar Functions are not equivalent processing APIs. Choose a runtime from the actual state, join, windowing, recovery, and deployment requirements rather than matching product names in a table.

## 3. When Kafka is a strong fit

### Existing data engineering integrations

Kafka is a practical choice when the organization already uses Debezium on Kafka Connect, Spark Structured Streaming's Kafka source, Flink connectors, Schema Registry, and established Kafka operations. Existing integration tests and experience can reduce migration and delivery risk.

For an Iceberg destination, verify the selected processing engine and sink connector. Iceberg is the table format downstream, not a capability automatically supplied by either message broker. Debezium also supports deployment paths beyond Kafka; it does not make Kafka mandatory for every CDC system.

### Continuous, high-volume event logs

Kafka fits CDC, logs, application events, clickstream, analytics, and fraud-detection pipelines that benefit from partitioned retention and replay. Batching, compression, sequential log I/O, and partition parallelism can provide efficient throughput.

Pulsar can serve high-throughput workloads too. Message size, keys, batching, replication, durability settings, backlog, fan-out, and failure conditions determine the useful comparison.

### Familiar operational model

| Operational role | Kafka | Pulsar |
| - | - | - |
| Client serving | Kafka brokers | Pulsar brokers |
| Durable message storage | Partition replicas on brokers; optional remote tiers | BookKeeper bookies; optional offload |
| Metadata coordination | KRaft controller quorum | Supported metadata service topology |

Modern Kafka uses KRaft and does not require ZooKeeper. A conventional self-managed deployment can involve fewer component types than a comparable Pulsar deployment. That is a topology observation, not proof of lower total cost or simpler recovery for every workload.

Managed services, team expertise, security requirements, retention, and cross-region design can change the operational burden. Include the control plane, connectors, schemas, observability, upgrades, and incident response in the comparison.

### Existing expertise and infrastructure

If Kafka already meets the requirements and the team has tested monitoring, permissions, backup/recovery, and deployment practices, moving platforms needs a measurable benefit. Migration also changes clients, schemas, subscription behavior, progress tracking, and operational procedures.

### Kafka Streams stateful applications

Kafka is particularly attractive when Kafka Streams is the chosen library for windowed aggregations, stream joins, table joins, state stores, and supported Kafka-to-Kafka exactly-once processing.

Those guarantees depend on the processing configuration and covered boundaries. External database or API effects still need their own replay protection. A generic function runtime is not automatically a replacement for an existing stateful topology.

## 4. When Pulsar deserves evaluation

| Requirement | Reason to evaluate Pulsar |
| - | - |
| Many independent tenants | Native tenants and namespaces can simplify policy administration |
| Several geographic regions | Built-in geo-replication may fit the required topology |
| Separate storage growth | BookKeeper and broker pools can scale for different resource needs |
| Large consumer backlogs | Test the serving/storage split against the actual retention and catch-up workload |
| Flexible consumption | Several subscription types expose different dispatch and ownership models |
| Delayed delivery | Supported subscriptions can use native delayed-message features |
| Individual acknowledgements | Useful for suitable subscription-based messaging workloads |
| Frequent serving-layer scaling | Brokers do not own durable message logs in the same way Kafka brokers do |

Native tenancy does not automatically mean physical or failure isolation. Configure identities, authorization, quotas, and placement controls. Built-in geo-replication also needs a recovery plan: asynchronous replication does not promise zero RPO or global event ordering.

Pulsar Shared subscriptions do not preserve an ordered stream in the same way as a single ordered reader. Key_Shared supports key-based dispatch with appropriate keys and producer batching; redelivery and application concurrency still require care. In the Pulsar 4.1 documentation, delayed delivery is supported by Shared and Key_Shared subscriptions, not every subscription type.

### Account for modern Kafka features

Kafka share groups became production-ready in Kafka 4.2. They support multiple consumers processing records from the same partitions with individual acknowledgements, at the expense of ordered-stream semantics. This is a separate consumption model, not an automatic behavior change for standard consumer groups or Spark's usual Kafka source.

Kafka tiered storage also makes remote storage part of the comparison. Queue-style consumption and remote tiers should therefore not be presented as exclusive Pulsar capabilities. Verify broker/client versions, feature configuration, and provider support before relying on either platform's feature set.

## 5. Example: an enterprise CDC pipeline

| Requirement | Example value |
| - | - |
| Source databases | 100 |
| Source tables | 5,000 |
| Peak throughput | 200,000 events/second |
| Retention | 7 days |
| Processing | Spark Structured Streaming |
| Destination | Apache Iceberg |
| Infrastructure | AWS |
| Deployment | Single region, multiple availability zones |

[kafka-reference:pulsar-comparison-cdc-pipeline]

I would start with Kafka for this scenario when the organization wants to reuse the established Kafka Connect/Debezium and Spark path, and the selected AWS deployment meets the required features and cost. The existing stack is the reason for the preference; 200,000 events per second alone does not choose the platform.

Benchmark with representative message sizes, snapshots and change traffic, partition skew, schemas, failure recovery, and sink commits. Check Kafka retention and checkpoint recovery as well as Iceberg write semantics. Exactly-once business effects do not follow merely from drawing this pipeline.

If the same project also needs independent tenants across continents, materially different subscription policies, and separate serving/storage growth, evaluate Pulsar against those requirements and its available integrations.

## 6. Decision matrix

| Scenario | Starting preference |
| - | - |
| CDC with an established Kafka connector stack | Kafka |
| Analytics already integrated with Kafka | Kafka |
| Event-driven microservices | Evaluate both against delivery and operations needs |
| Existing Spark-to-lakehouse Kafka pipeline | Kafka if it meets the requirements |
| Existing, healthy Kafka infrastructure | Kafka unless a concrete migration benefit is demonstrated |
| Global tenant messaging with namespace-level policies | Evaluate Pulsar and Kafka platform alternatives |
| Native delayed delivery | Evaluate Pulsar's supported subscription modes |
| Separate serving and persistent-storage scaling | Evaluate Pulsar; assess Kafka tiering against the actual constraint |
| Messaging as a service | Evaluate tenancy, isolation, subscriptions, and operational cost on both |
| Stateful Kafka Streams applications | Kafka |
| Queue-style task processing | Evaluate Pulsar and supported modern Kafka share groups |

[kafka-reference:pulsar-comparison-scenario-explorer]

These are architectural starting points, not a benchmark ranking. Test sustained throughput and p99 latency under equivalent durability, acknowledgements, ordering, batching, retention, and hardware assumptions. Include broker/storage failures, backlog catch-up, tenant interference, upgrades, replication lag, operator effort, and total cost.

## 7. Interview-ready answer

I choose Kafka when its partitioned log, ecosystem integrations, existing operational expertise, and Kafka Streams meet the requirements with lower delivery and migration risk. A Debezium–Kafka–Spark–Iceberg pipeline is a good example when that stack is already established.

I evaluate Pulsar when native tenants and namespaces, geo-replication, subscription flexibility, or separate serving and storage address a specific need. I also account for modern Kafka share groups and tiered storage rather than relying on outdated comparisons.

The decision depends on measured workload behavior, reliability, integration fit, and operational cost. Neither architecture is universally superior.
