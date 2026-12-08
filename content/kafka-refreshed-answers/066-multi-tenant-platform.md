# How do you design a multi-tenant Kafka platform?

**Use a tenancy model that matches the required isolation, then enforce identity, resource permissions, quotas, governance, and operational budgets.** A shared Kafka cluster can serve multiple teams or customers efficiently, but logical controls do not create independent physical resources or failure boundaries.

## 1. High-level architecture

[kafka-reference:tenancy-shared-cluster]

Tenants own distinct resources and service identities. A platform control plane governs provisioning, capacity, security, and lifecycle operations. Shared brokers still share CPU, memory, network, storage, and maintenance events.

## 2. Choose the tenancy model

| Model | Description | Suitable for |
| - | - | - |
| Shared cluster | Separate tenant topics, identities, ACLs, and quotas on shared brokers | Workloads whose security and performance requirements permit sharing |
| Dedicated cluster | Separate cluster capacity and administration for a tenant or workload | Strict isolation, large workloads, or requirements that prohibit sharing |
| Hybrid model | Shared pools plus dedicated clusters where justified | Enterprises balancing utilization with different isolation requirements |

A hybrid architecture is a useful starting point, not a universal rule. Select boundaries from the threat model, SLA, data residency, failure tolerance, and operational cost. Separate Kafka clusters alone do not remove shared infrastructure dependencies; plan the underlying hosts, networks, storage, identities, and regions too.

## 3. Topic and namespace isolation

Use a convention such as:

```text
<environment>.<tenant>.<domain>.<event>.v<version>

prod.tenantA.payments.transactions.v1
prod.tenantA.payments.refunds.v1
prod.tenantB.analytics.clickstream.v1
prod.tenantC.orders.created.v1
```

Apply consistent ownership rules to other resources:

```text
Consumer groups:
tenantA.fraud-detection
tenantA.payment-processing
tenantB.analytics-processing

Transactional IDs:
tenantA.payment-producer-01
tenantB.analytics-producer-01
```

These are naming conventions, not native hierarchical namespaces. Enforce allowed prefixes in provisioning and ACL policies. A delimiter matters: prod.tenantA. avoids unintentionally matching prod.tenantAB. Case, allowed characters, and ownership mapping must remain consistent.

Isolate group IDs and transactional IDs as well as topics. Unrelated producers sharing a transactional ID can fence each other; coordinate stable identities and failover deliberately.

## 4. Authentication and authorization

Assign every application its own identity, mapped to an accountable tenant.

| Security layer | Implementation |
| - | - |
| Authentication | Properly configured SASL/SCRAM, OAuth, or mTLS |
| Authorization | Default-deny Kafka ACLs or the service's applicable policy system |
| Encryption in transit | TLS on client and internal communication paths |
| Encryption at rest | Protected storage, replicas, metadata, and backups |
| Network isolation | Restricted private connectivity and listeners |
| Credential management | Supported secret-manager integration and tested rotation |
| Auditing | Collected identity, authorization, and administrative evidence |

For a self-managed Kafka cluster with authorization enabled, this example grants a producer access to Tenant A's topic prefix:

```bash
kafka-acls.sh \
  --bootstrap-server broker:9093 \
  --command-config admin.properties \
  --add \
  --allow-principal User:tenantA-producer \
  --operation Write \
  --operation Describe \
  --topic prod.tenantA. \
  --resource-pattern-type prefixed
```

admin.properties supplies the administrator's authenticated TLS configuration. This is an illustrative permission change, not a complete producer or cluster configuration. Grant required group, transactional-ID, and API-specific permissions separately; avoid broad tenant administrative rights.

Review effective permissions, including wildcard grants, prefix matches, deny rules, and superuser exceptions. Naming and an allow rule alone do not prove isolation. Test both authorized access and attempted cross-tenant access.

Kafka ACLs authorize resources, not individual records. A tenant_id field does not stop an authorized topic reader from reading another tenant's records in that topic.

## 5. Resource isolation and quotas

Prevent one tenant's traffic spike from overwhelming others through layered admission controls.

| Quota | Purpose |
| - | - |
| producer_byte_rate | Limit producer byte rate for the selected quota group, per broker |
| consumer_byte_rate | Limit consumer byte rate for the selected quota group, per broker |
| request_percentage | Limit measured network/request-handler thread time, not reserve total broker CPU |
| controller_mutation_rate | Limit partition mutations from supported topic/partition administrative operations |

Example for the authenticated principal tenantB-producer:

```bash
kafka-configs.sh \
  --bootstrap-server broker:9093 \
  --command-config admin.properties \
  --alter \
  --entity-type users \
  --entity-name tenantB-producer \
  --add-config \
  'producer_byte_rate=10485760,consumer_byte_rate=20971520'
```

This sets a 10 MiB/s producer and 20 MiB/s consumer quota per broker for that selected user quota group. It is not a cluster-wide tenant budget and does not grant permission to produce or consume. Multiple connections sharing the applicable quota entity share its allowance on each broker.

A tenant with many independent service identities needs deliberate allocation across them. Do not assume an entity called tenantB automatically covers tenantB-producer and tenantB-consumer. Account for user/client-ID override precedence, and do not rely solely on a client-selected client.id as an untrusted tenant's security boundary.

### Noisy neighbor illustration

[kafka-reference:tenancy-noisy-neighbor]

The chart uses independent decimal MB/s examples, rather than the binary MiB/s settings above. Byte-rate throttling delays work; it does not reserve throughput for other tenants or guarantee their latency. Prolonged delays can cause client timeouts, requiring appropriate retry and delivery-error handling. Administrative mutation quotas can reject operations with quota errors, so provisioning must handle those outcomes too.

Also limit connection pressure and administrative churn. Quotas do not provide complete disk, memory, compute, or failure isolation.

## 6. Storage and partition budgets

Define a service tier with explicit resource budgets. These values are illustrative platform policy, not Kafka defaults:

| Resource | Standard tenant | Enterprise tenant |
| - | - | - |
| Maximum topics | 50 | 200 |
| Maximum total logical partitions | 200 | 1,000 |
| Allocated producer rate per broker | 10 MB/s | 50 MB/s |
| Retention period | 3 days | 14 days |
| Accounted storage budget | 500 GB | 5 TB |
| Replication factor | 3 | 3 |

Define whether storage accounting includes replicas, indexes, remote copies, and backups. A topic-level deletion policy might be:

```properties
retention.ms=259200000
retention.bytes=10737418240
cleanup.policy=delete
```

This is three days and a 10 GiB size target per partition. Time or size eligibility can trigger segment deletion; the effective replay window may be shorter than three days. Retention is not a strict disk cap, and it does not wait for consumers.

The control plane should enforce aggregate topic, partition, and storage budgets, reserve capacity against concurrent requests, and reconcile actual usage. Consider replica count and skew rather than only logical partition count. Monitor capacity before a tenant or cluster reaches a hard resource limit.

## 7. Schema Registry and governance

Use separately governed subjects, for example under Confluent's TopicNameStrategy:

```text
prod.tenantA.payments.transactions.v1-value
prod.tenantB.analytics.clickstream.v1-value
```

For a registry with a Confluent-compatible configuration API, an example per-subject policy request body at PUT /config/<subject> is:

```json
{
  "compatibility": "BACKWARD_TRANSITIVE"
}
```

This allows new readers to read all previous schema versions according to the schema format's rules. It does not guarantee old readers can read new data. Choose forward/full policies when deployment requirements demand them; do not treat BACKWARD_TRANSITIVE as mandatory for every tenant.

Authenticate registry APIs and restrict subject, context, and administrative operations using that implementation's supported authorization. Kafka topic ACLs do not automatically protect Registry APIs. Record ownership, classification, schema versions, compatibility evidence, and lineage.

Registry compatibility checks do not automatically validate every record Kafka accepts. Govern serializer and ingestion paths so clients cannot silently bypass the intended data contract. Kafka does not bundle a Schema Registry.

## 8. Self-service onboarding through a control plane

[kafka-reference:tenancy-onboarding-control-plane]

Use authenticated platform APIs backed by Terraform, Kafka AdminClient, or suitable operators such as Strimzi. Validate the caller's tenant, naming policy, SLA, throughput, retention, and capacity allocation.

Provision topics, permissions, quotas, schema policy, credentials, and monitoring through a recoverable workflow. Use idempotent steps, audit changes, and reconcile partial failures. Expose tenant readiness only after policy and isolation checks pass; return bootstrap details and secret references through approved channels.

For controlled creation, a broker setting is:

```properties
auto.create.topics.enable=false
```

This disables implicit broker topic creation through normal client activity. It does not remove an administrator's explicit CreateTopics permission. Restrict explicit creation and configuration changes through authorization and the platform workflow as well.

## 9. High availability and disaster recovery

Distribute brokers across appropriate failure domains, configure rack-aware replica placement, maintain a healthy KRaft controller quorum, and keep enough spare capacity for failures.

For critical topics created with replication factor 3, a baseline is:

```properties
# Topic settings
min.insync.replicas=2
unclean.leader.election.enable=false
```

```properties
# Producer settings
acks=all
enable.idempotence=true
```

These settings assume initially healthy replicas and do not eliminate every loss scenario. Low ISR can stop writes to protect durability. Broker replication is not cross-region disaster recovery.

Use MirrorMaker 2 or supported managed replication where required, with explicit RPO/RTO. Validate schemas, permissions, consumer progress, state, duplicate handling, and failover/failback procedures. Asynchronous replication does not imply zero data loss or automatic end-to-end exactly-once failover.

## 10. Capacity planning

For the draft's baseline example:

| Parameter | Value |
| - | - |
| Tenants | 100 |
| Average ingestion per tenant | 2 MB/s |
| Aggregate average ingestion | 200 MB/s |
| Peak multiplier | 3× |
| Aggregate peak ingestion | 600 MB/s |
| Replication factor | 3 |
| Approximate peak aggregate replica writes | 1,800 MB/s = 1.8 GB/s |
| Retention | 7 days |

Using decimal units, estimated retained replicated data is 200 × 86,400 × 7 × 3 / 1,000,000 = 362.88 TB. Dividing by a 70% target disk utilization gives 518.40 TB of provisioned disk.

[kafka-reference:tenancy-capacity-calculator]

The simplified model multiplies a consistent incoming byte rate by time and replication factor. It excludes indexes, segment overhead, metadata, reassignments, backups, compaction effects, and additional compression changes. Average traffic sizes retention; short peak traffic sizes throughput. Sustained peaks require revisiting the storage estimate.

Do not multiply ingress by replication factor and label it total network traffic. Model replication transfer, producer traffic, consumer fan-out, remote storage, and failure/recovery traffic separately. Broker sizing also depends on disk throughput, partitions, request mix, and skew. Validate with representative load and failure tests.

## 11. Tenant observability

| Metric | Purpose |
| - | - |
| Bytes in/out by accountable tenant | Usage and capacity attribution |
| Consumer lag and oldest unfinished event | Processing delay and retention risk |
| Produce latency | Producer SLA |
| Fetch latency | Consumer performance |
| Throttle time | Quota pressure |
| Storage per tenant | Budget and disk utilization |
| Partition and replica counts | Resource allocation |
| Under-replicated partitions | Replication health |
| Offline partitions | Availability |
| Authentication/authorization failures | Security incidents or policy mistakes |
| Schema compatibility failures | Contract changes that need attention |

Tenant attribution is a platform mapping from identities, topics, groups, and registry resources, not a universal built-in Kafka tenant label. Combine broker/JMX, client, and application metrics. Protect dashboard data and route tenant alerts separately while preserving centralized platform visibility.

## 12. Cost allocation and chargeback

Choose a documented model for storage, compute allocation, network, and platform overhead. The following shares are illustrative:

| Tenant | Ingestion | Storage | Example cost share |
| - | - | - | - |
| Tenant A | 20 MB/s | 10 TB | 20% |
| Tenant B | 50 MB/s | 25 TB | 50% |
| Tenant C | 30 MB/s | 15 TB | 30% |

[kafka-reference:tenancy-cost-allocation]

These proportions happen to align for both example usage dimensions. Real charges depend on rates, regions, replication, consumer fan-out, reserved capacity, and the chosen allocation policy. Traffic percentages alone are not a billing formula.

## 13. Isolate the surrounding ecosystem

| Component | Isolation strategy |
| - | - |
| Kafka brokers | Identities, ACLs, quotas, and dedicated clusters where needed |
| Schema Registry | Supported subject/context permissions and administration boundaries |
| Kafka Connect | Separate workers and trust boundaries for untrusted tenants/plugins |
| Kafka Streams | Unique application IDs and scoped internal-topic permissions |
| Spark streaming | Separate queries, credentials, checkpoints, and compute budgets |
| Dead-letter queues | Tenant-owned topics and restricted access |
| Replay/backfill | Isolated progress plus identity quotas and safe destinations |
| Monitoring | Access-controlled tenant views and platform dashboards |
| Disaster recovery | Governed replication and tested recovery policies |

Do not run arbitrary untrusted connector code beside other tenants' credentials. Separate worker processes or clusters only help when their underlying compute, secret, network, and administrative access is also isolated.

## 14. Handling thousands of tenants

Per-customer topic creation can multiply rapidly:

```text
10,000 tenants × 10 topics × 6 partitions
= 600,000 logical partitions

At replication factor 3:
600,000 × 3 = 1,800,000 partition replicas
```

This is arithmetic, not a recommended cluster size. Measure metadata, memory, file, replication, and recovery overhead before selecting resource counts.

[kafka-reference:tenancy-scale-tiers]

For tiny customers behind a trusted service, shared topics can work only if the application enforces tenant authorization on every access path. Untrusted tenants must not receive direct broker read credentials to those shared topics. Partition keys and consumer-side filters are not confidentiality controls.

Medium tenants may use dedicated topics in shared clusters. Large or strictly isolated tenants may need dedicated clusters and infrastructure boundaries. Choose tiers from requirements and measured load, rather than customer count alone.

## 15. Common challenges

| Challenge | Response |
| - | - |
| Noisy neighbor | Bandwidth/request quotas and admission controls |
| Cross-tenant leakage | Effective authorization, resource separation, and isolation testing |
| Excessive topic creation | Governed provisioning and restricted creation APIs |
| Disk exhaustion | Retention, accounting, headroom, and storage budgets |
| Excessive partitions | Enforced platform budgets and measured capacity |
| Schema conflicts | Scoped subjects and compatibility governance |
| Consumer group conflicts | Owned group prefixes and independent progress |
| Unauthorized replay | Read authorization, replay quotas, and audited workflows |
| Uneven broker utilization | Reviewed reassignment or suitable balancing automation |
| Cluster-wide failure | Independent failure domains and tested recovery |
| Regulatory requirements | Appropriate regional, access, and infrastructure boundaries |
| Cost attribution | Consistent tenant metering and allocation policy |

## 16. Interview-ready answer

I choose shared or dedicated Kafka infrastructure according to the required trust, performance, and failure boundaries. In a shared pool I enforce unique service identities, owned topic/group/transactional-ID prefixes, least-privilege permissions, quotas, and platform-level partition and storage budgets.

A self-service control plane validates capacity and policy, provisions resources safely, and verifies tenant isolation before declaring readiness. I include schemas, connectors, streaming jobs, monitoring, recovery, and cost attribution in the same design.

Kafka offers useful logical controls, but shared brokers still share resources and failures. I use dedicated clusters and appropriate infrastructure isolation where the requirements demand stronger boundaries.
