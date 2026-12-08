# What changed when Kafka moved from ZooKeeper to KRaft?

Kafka replaced an **external ZooKeeper coordination service** with a **Kafka-native Raft-based controller quorum and replicated metadata log**. The major architectural change was in cluster metadata and controller coordination.

Topics, partitions, records, producers, consumers, offsets, retention, and partition leader/follower replication remain core Kafka concepts. This does not imply that every API, configuration, or implementation stayed identical across releases.

## 1. Architectural changes

[kafka-reference:zookeeper-to-kraft-architecture]

ZooKeeper-based Kafka operated an external coordination ensemble alongside Kafka brokers and the broker acting as controller. KRaft moves the metadata quorum and controller roles into Kafka software.

Removing the ZooKeeper service does not eliminate controller processes or their infrastructure requirements. Dedicated KRaft controllers can run separately from data brokers, with independent resource allocation and failure-domain placement.

## 2. Major differences

| Feature | ZooKeeper-based Kafka | KRaft-based Kafka |
| - | - | - |
| Metadata management | ZooKeeper stores coordination metadata | Kafka's replicated metadata log and derived state |
| Metadata replication protocol | ZooKeeper's ZAB | Raft-based Kafka metadata quorum |
| Controller election | Kafka broker controller coordinated through ephemeral ownership | Eligible controller voter selected through the Raft-based protocol |
| Controller role | One Kafka broker also acts as controller | Dedicated or combined controller processes |
| Broker registration | Session-backed ephemeral znodes | Native broker registrations and fencing metadata |
| Broker failure tracking | ZooKeeper sessions/expiry and notifications | Heartbeats/session tracking by active controller, with fencing |
| Metadata propagation | Legacy controller pushes relevant updates to brokers | Brokers fetch/apply the ordered metadata stream |
| Controller recovery | New controller reconstructs state using ZooKeeper metadata | Elected controller uses replicated log/snapshot state and recovery processing |
| Metadata scalability | Legacy metadata architecture and propagation limits | Designed for more scalable ordered metadata handling |
| Infrastructure management | Kafka plus an external ZooKeeper ensemble | Kafka broker/controller roles, with reliable quorum infrastructure still required |

## 3. Metadata storage changed

**Before: ZooKeeper znodes**

Illustrative legacy paths included:

```plaintext
/brokers/ids
/brokers/topics
/controller
/controller_epoch
/config/topics
```

Kafka's controller and related broker logic used ZooKeeper state and coordination primitives, alongside their in-memory metadata and protocol checks.

**After: an ordered metadata log**

KRaft records metadata changes in **__cluster_metadata**, commonly represented as __cluster_metadata-0 on disk. Voting controllers replicate it using Raft-based consensus; brokers fetch/apply metadata as non-voting participants. Snapshots support recovery and catch-up.

[kafka-reference:kraft-change-metadata-log]

The record sequence is illustrative, not a real captured log or a claim about the first offsets of a new cluster. Actual logs include additional records, feature state, and version-specific fields. A logged change is distinct from a committed change and from when each broker has applied it.

Ordinary application producers and consumers continue discovering topic leadership through Kafka metadata APIs. They do not need to consume the internal metadata log themselves.

## 4. Controller failure recovery changed

[kafka-reference:kraft-change-controller-recovery]

In legacy Kafka, a replacement broker first acquired controller ownership through ZooKeeper, loaded metadata, and rebuilt its controller state. In KRaft, voting standbys already replicate the metadata log, and a sufficiently eligible controller can win an election and recover using retained metadata state.

This improves the recovery design and can reduce work for large metadata sets. It is not a guarantee that every failover is faster: election time, log catch-up, storage, load, and failure conditions still affect recovery.

Both architectures require a functioning coordination/quorum path to complete the necessary control operations. Some existing data traffic can continue during metadata disruption, but additional leader changes or registrations may be blocked.

## 5. Broker failure detection changed

[kafka-reference:kraft-change-broker-detection]

ZooKeeper-based Kafka observed broker session expiry and ephemeral-registration changes. KRaft uses broker sessions/heartbeats with the active Kafka controller and records the relevant fencing/partition transitions through the metadata quorum.

Neither mechanism is instantaneous proof that a physical server stopped running. Both use protocol state and timeouts to establish recognized authority. A heartbeat observation is runtime tracking; it does not mean every heartbeat is appended as a durable metadata record.

The active Kafka controller still coordinates replacement partition leaders from acceptable candidates. A partition leader change is separate from electing the active controller, and safe candidate rules can include enabled ELR mechanisms in newer releases.

## 6. Configuration and operational tools changed

**Illustrative ZooKeeper-based broker settings:**

```properties
broker.id=1
zookeeper.connect=zk1:2181,zk2:2181,zk3:2181
```

**Illustrative KRaft broker settings for a static quorum:**

```properties
node.id=1
process.roles=broker
controller.quorum.voters=101@c1:9093,102@c2:9093,103@c3:9093
controller.listener.names=CONTROLLER
```

These are partial role/discovery examples, not complete server configurations. Listeners, security mappings, storage/cluster identity, and the corresponding controller configuration must also be correct. Real node IDs must be unique as required across the roles.

Kafka 3.9 introduced dynamic controller-quorum membership. For applicable dynamic-quorum configurations, discovery uses bootstrap endpoints such as:

```properties
controller.quorum.bootstrap.servers=c1:9093,c2:9093,c3:9093
```

Bootstrap endpoints do not by themselves define or change the voter membership. Kafka 4.1 added support for converting an existing static quorum to a dynamic one through the supported feature-upgrade procedure. Use the configuration and procedure for the deployed feature level; replacing one property is not that conversion.

ZooKeeper-specific settings and tools were removed or replaced, and Kafka provides native metadata-quorum inspection/membership tools. **Changing configuration files alone does not migrate an existing ZooKeeper cluster.** ZooKeeper-to-KRaft migration must be completed through a supported migration release/process before moving to a Kafka version that no longer supports ZooKeeper mode.

## 7. What remained conceptually familiar?

| Component or concept | Architectural impact |
| - | - |
| Topics | Retained as named record streams |
| Partitions | Retained as ordered data logs |
| Producers | Continue publishing through Kafka's client/broker APIs |
| Consumers | Continue fetching and tracking progress |
| Consumer groups | Remain an independent consumption/assignment concept |
| Consumer offsets | Continue representing partition positions and saved progress |
| Topic partition replication | Retains Kafka's partition leader/follower replication mechanism |
| Message retention | Remains a data-log lifecycle concept |
| Log compaction | Remains a data-log cleanup mechanism |
| Producer acknowledgements | Remain part of publication/durability coordination |
| Distributed metadata management | Replaced with the KRaft metadata-log/quorum architecture |
| Active controller election | Replaced with the Raft-based controller-quorum mechanism |

KRaft does not apply Raft voting to every ordinary topic partition. Client compatibility, consumer-group implementation changes, and new features still depend on Kafka release versions; a familiar concept does not guarantee that all old clients or operational procedures remain compatible.

## 8. Benefits of the new architecture

KRaft removes a separate service dependency, provides an ordered metadata-log recovery model, and supports an architecture designed for larger metadata sets. Voting standbys maintain replicated metadata, while dedicated controller roles allow isolation from broker data workloads.

These changes can simplify deployment, security, monitoring, and controller recovery. They do not remove the need for quorum capacity, durable storage, correct metadata recovery, or attention to lag between committed and applied metadata.

## 9. Version timeline

[kafka-reference:kraft-change-version-timeline]

Kafka 2.8 introduced early access, the 3.3 line marked readiness for new clusters with its documented limitations, 3.9 was the final 3.x feature-release line supporting ZooKeeper mode, and 4.0 removed ZooKeeper mode. These milestones are historical context rather than a complete upgrade/migration plan.

## 10. Interview-ready answer

Kafka moved metadata coordination from an external ZooKeeper service into a Raft-based Kafka controller quorum. Metadata moved from znodes to an ordered replicated log; controller election, broker registration, failure tracking, metadata propagation, and recovery changed accordingly.

The core distributed-log concepts remain: topics, partitions, client APIs, offsets, and ordinary partition leader/follower replication. KRaft modernized Kafka's metadata/control architecture while retaining those messaging foundations.
