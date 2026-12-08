# What does KRaft do?

KRaft provides Kafka's **metadata/control subsystem**: a controller quorum, metadata consensus, and the controller logic that coordinates cluster state. It covers broker registration, controller authority, topic/partition metadata, leadership changes, and recovery coordination without ZooKeeper.

Raft establishes committed metadata and controller leadership. The active controller uses that state to coordinate Kafka operations; ordinary topic messages still use Kafka's partition leader/follower replication protocol.

## 1. Core responsibilities

| Responsibility | What the KRaft subsystem does |
| - | - |
| Broker registration | Records brokers joining the cluster and their applicable registration state |
| Broker failure tracking | Tracks sessions/heartbeats and coordinates fencing when required |
| Controller election | Establishes active-controller authority through the Raft-based quorum protocol |
| Topic management | Coordinates topic creation, deletion, and configuration metadata |
| Partition management | Maintains partition definitions and ordered replica assignments |
| Partition leader selection | Coordinates selection of available acceptable replacement leaders |
| ISR metadata | Records/coordinates reported in-sync membership changes |
| Metadata replication | Replicates metadata through voting controllers under Raft rules |
| Metadata distribution | Makes committed changes available for brokers to fetch and apply |
| Access-control metadata | Maintains ACL state with the metadata-backed authorizer; request-serving nodes enforce it |

Broker registration/fencing changes are durable metadata; heartbeat timing is runtime session tracking rather than a new durable record for every heartbeat. The controller also does not replace follower fetches or inspect every topic payload to perform data replication.

## 2. How does it manage the cluster?

[kafka-reference:kraft-metadata-architecture]

Controllers coordinate metadata state, while brokers store topic logs and serve data requests. Broker and controller are logical roles: they can be dedicated processes or combined where appropriate. A majority of healthy, connected voting controllers is required for normal new metadata-commit progress.

A committed metadata change and its application by every broker are different milestones. Metadata caches can lag; the relevant epochs and protocol rules help identify stale authority.

## 3. Example: a broker fails

Assume P0 has three initially healthy in-sync copies:

```plaintext
Partition: P0
Leader: Broker 1
Replicas: [1, 2, 3]
ISR members: [1, 2, 3]
```

After Broker 1 becomes unavailable, one possible recovery is:

[kafka-reference:kraft-responsibility-broker-failure]

The settled metadata can become:

```plaintext
Partition: P0
Leader: Broker 2
Replicas: [1, 2, 3]
ISR members: [2, 3]
```

The assigned replica count remains three. This example assumes an available controller quorum, healthy acceptable surviving copies, and successful recovery. Supported ELR rules can provide additional safe candidates in newer deployments; a stale follower is not automatically safe to promote.

With minimum ISR 2 and acks=all, the modeled two-member ISR permits new writes once the required recovery completes. A different minimum ISR or loss of the controller quorum can change availability. The sequence is conceptual, not a precise wire trace or a promise of instant failover.

## 4. What does KRaft store?

KRaft's internal **__cluster_metadata** log contains ordered records describing cluster state. Selected illustrative records might look like this:

| Example slot | Metadata record type | Purpose |
| - | - | - |
| 0 | RegisterBrokerRecord | Register Broker 1 |
| 1 | RegisterBrokerRecord | Register Broker 2 |
| 2 | TopicRecord | Define orders topic |
| 3 | PartitionRecord | Define partition P0 |
| 4 | BrokerRegistrationChangeRecord | Change broker registration state, such as fencing |
| 5 | PartitionChangeRecord | Change partition state, such as leadership |

Slots 0–5 are presentation labels, not captured offsets or a complete valid bootstrap history. Real logs have additional records, fields, epochs, and feature-dependent details.

Metadata snapshots preserve a checkpoint of metadata state so recovery can load that state and replay the required subsequent records. These snapshots do not contain application topic payloads or replace consumer progress storage.

## 5. Who handles payloads, progress, and storage policies?

[kafka-reference:kraft-operation-paths]

| Operation | Component that carries it out |
| - | - |
| Store topic messages | Kafka broker log/storage subsystem |
| Serve produce requests | Broker hosting the relevant partition leader |
| Serve consumer fetches | Kafka brokers, normally the leader; supported follower-fetch paths can differ |
| Replicate topic messages | Topic partition leader and follower replicas |
| Save standard consumer-group offsets | Broker group coordinator and __consumer_offsets |
| Execute retention cleanup | Broker log/storage subsystem using the configured policy |
| Execute topic-log compaction | Broker log cleaner using the configured policy |
| Coordinate authoritative cluster metadata | KRaft controller/metadata subsystem |

KRaft can store configuration and coordinate changes to topics, retention policy, or ACLs while brokers perform the corresponding storage or request-serving work. For example, storing a retention setting is different from deleting an eligible log segment, and storing ACL metadata is different from authorizing each data request.

A consumer offset commit normally goes to its group coordinator and the internal offsets topic, not directly into the KRaft metadata log. A group coordinator and the active cluster controller are different roles, even when processes share physical servers. Frameworks such as Spark Structured Streaming can manage recovery progress through their own checkpoint mechanisms.

## 6. Interview-ready answer

KRaft manages Kafka's cluster metadata and control coordination through a Raft-based controller quorum. It supports broker registration and fencing, controller authority, topic and partition metadata, replica assignments, partition-leader recovery, ISR metadata, and distribution of committed metadata to brokers.

The controller quorum maintains recoverable metadata state, while brokers and their coordinators perform topic-data storage, produce/fetch serving, ordinary data replication, cleanup, and standard consumer-offset commits. Raft consensus in KRaft is for metadata and controller leadership, not every user-topic record.
