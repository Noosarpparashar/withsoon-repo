# What is ZooKeeper?

Apache ZooKeeper is an open-source **distributed coordination service** providing building blocks for naming, configuration, synchronization, membership tracking, and leader-election recipes.

Historically, ZooKeeper supplied Kafka's external coordination and metadata store. **It did not store Kafka topic messages or carry normal producer/consumer payload traffic.** Kafka 4.x uses KRaft instead; the ZooKeeper-based architecture below describes older Kafka deployments.

## 1. Kafka architecture with ZooKeeper

[kafka-reference:zookeeper-kafka-architecture]

Kafka brokers store topic logs and serve produce/fetch requests. ZooKeeper stores coordination metadata, while one elected Kafka broker acts as the Kafka controller and coordinates partition leadership.

The ZooKeeper ensemble's own leader is a ZooKeeper server. It is not the Kafka controller and does not become a Kafka partition leader.

## 2. ZooKeeper's historical role in Kafka

| Responsibility | What ZooKeeper provided |
| - | - |
| Broker registration | Session-backed records identifying registered brokers |
| Failure detection | Session expiry and notifications indicating lost registrations |
| Kafka controller election | Coordination used to establish one active broker controller |
| Topic metadata | Storage for topic and partition metadata |
| Replica metadata | Storage for replica assignments and ISR state maintained by Kafka |
| Leader metadata | Storage for partition leadership information |
| Configuration | Storage for applicable cluster, broker, and topic configuration metadata |
| Access control | Storage for Kafka ACLs when using the relevant ZooKeeper-backed authorizer |

ZooKeeper supplied the coordination primitives; Kafka code interpreted the metadata and implemented controller actions. In particular, **the Kafka controller selected replacement partition leaders**, rather than the ZooKeeper ensemble independently choosing Kafka data leaders.

Consumer offset storage also depends on the Kafka/client era. Later Kafka consumer groups store committed offsets in __consumer_offsets; do not assume that every ZooKeeper-based Kafka deployment stored modern consumer progress in ZooKeeper.

## 3. How does ZooKeeper work internally?

ZooKeeper exposes a hierarchical namespace whose nodes are called **znodes**. It resembles a filesystem naming tree, but is intended for relatively small coordination data rather than bulk file storage.

Illustrative historical Kafka namespace, with many paths and fields omitted:

```plaintext
/
├── brokers
│   ├── ids
│   │   ├── 1
│   │   ├── 2
│   │   └── 3
│   └── topics
│       └── orders
├── controller
├── controller_epoch
├── config
└── admin
```

- **Persistent znodes:** Survive the creating client's disconnection or session end unless explicitly deleted.
- **Ephemeral znodes:** Belong to a client session and disappear when that session ends or expires. A brief disconnected TCP connection is not itself immediate session expiry.
- **Sequential znodes:** Receive a generated sequence suffix when created, useful in coordination recipes; sequential and ephemeral are different properties.
- **Watches:** Notify clients of relevant state changes. Traditional watches are one-shot and need re-registration; newer APIs also support persistent watches. Notifications are not a durable Kafka-like event log.

Legacy Kafka used ephemeral registrations such as /brokers/ids/1 and controller coordination through /controller. The tree is explanatory, not a complete schema for every Kafka version.

## 4. What happens when a Kafka broker fails?

[kafka-reference:zookeeper-broker-session-failure]

After a failed broker's ZooKeeper session expires, its ephemeral registration is removed and the active Kafka controller can observe the membership change. The controller chooses eligible replacement partition leaders and updates/propagates the required metadata.

If the failed broker was also the Kafka controller, another broker must establish controller ownership before completing that controller's work. Safe data recovery still depends on available replicas and Kafka's election/durability rules. ZooKeeper does not reconstruct missing Kafka messages.

## 5. How does ZooKeeper achieve fault tolerance?

ZooKeeper runs as an **ensemble**. In normal quorum operation, it has one ensemble leader and voting followers; optional observers do not vote. ZooKeeper uses the ZooKeeper Atomic Broadcast (**ZAB**) protocol to order and replicate updates.

For a standard, equally weighted majority ensemble of N voting servers:

**Required quorum = floor(N / 2) + 1**

**Voting-server failures tolerated = N − required quorum**

| Voting servers | Required quorum | Failures tolerated |
| - | - | - |
| 1 | 1 | 0 |
| 2 | 2 | 0 |
| 3 | 2 | 1 |
| 4 | 3 | 1 |
| 5 | 3 | 2 |
| 7 | 4 | 3 |

[kafka-reference:zookeeper-quorum-model]

The one-server row is a mathematical baseline, not a production fault-tolerant ensemble. Three or five voting servers are common starting choices because an even-sized majority ensemble adds a server without increasing tolerated failures over the preceding odd size. Spread voters across appropriate failure domains and size them for the workload.

The formula excludes observers and specialized quorum configurations. A numerical majority must also be healthy and able to communicate; server count alone is not a guarantee of service availability.

## 6. What if ZooKeeper loses quorum?

Without a working majority, normal ZooKeeper coordination updates cannot proceed. In legacy Kafka this affects new broker registrations, controller election, partition-leader recovery, configuration changes, and topic metadata operations.

Existing brokers with valid cached metadata may continue some produce/fetch traffic temporarily. That does **not** mean Kafka can operate indefinitely or handle subsequent failures normally. Session state, controller availability, replication, and the operations being attempted determine the impact.

Optional ZooKeeper read-only behavior is not a substitute for the normal coordination guarantees Kafka needs. Restore quorum and verify controller/replica health rather than relying on temporarily working data traffic as proof that the cluster is healthy.

## 7. Why did Kafka remove ZooKeeper?

An external ZooKeeper dependency meant operating two distributed systems, coordinating their security and monitoring, and managing additional metadata propagation and controller-recovery complexity. KRaft moves Kafka metadata coordination into Kafka using a replicated metadata log and a controller quorum.

**Kafka 4.0.0, released March 18, 2025, removed ZooKeeper mode.** ZooKeeper itself remains a separate Apache coordination project used by other systems.

[kafka-reference:zookeeper-to-kraft-architecture]

KRaft removes the separate ZooKeeper ensemble requirement; it does not remove the need to provision reliable controllers, storage, networking, monitoring, or a functioning metadata quorum.

## 8. ZooKeeper versus KRaft in Kafka

| Feature | ZooKeeper-based Kafka | KRaft-based Kafka |
| - | - | - |
| Architecture | External ZooKeeper coordination service | Kafka-native metadata/controller subsystem |
| Metadata replication protocol | ZooKeeper's ZAB protocol | Raft-based Kafka metadata quorum |
| Metadata storage | ZooKeeper znodes | Replicated Kafka metadata log |
| Active Kafka controller | A Kafka broker coordinated through ZooKeeper | Active controller selected through the controller quorum |
| Infrastructure | Kafka brokers plus a ZooKeeper ensemble | Kafka broker/controller roles; dedicated controllers are still infrastructure |
| Operational complexity | Extra service and integration to operate | Removes that dependency, with controller/quorum duties remaining |
| Metadata scalability | Legacy metadata/control architecture | Designed to improve metadata scalability and recovery |
| Kafka 4.x support | No ZooKeeper mode | Supported architecture |

## 9. Interview-ready answer

ZooKeeper is a distributed coordination service historically used by Kafka for broker membership, controller election, configuration, and metadata storage. It uses an ensemble and ZAB replication, with a majority of voting servers required for normal quorum operation.

ZooKeeper coordinated the metadata and sessions; Kafka brokers stored messages, and the Kafka controller handled partition leadership. Modern Kafka replaces the ZooKeeper dependency with KRaft; Kafka 4.0 and later no longer support ZooKeeper mode.
