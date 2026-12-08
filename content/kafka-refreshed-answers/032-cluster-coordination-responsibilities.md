# Which brokers are alive, who leads each partition, who is the controller, and who takes over after a broker failure?

These are four related but distinct **cluster-coordination questions**: recognized broker membership, partition leadership, active-controller ownership, and recovery after failure.

Historically Kafka used ZooKeeper as its external coordination store. Modern Kafka uses KRaft's metadata/control subsystem. In either design, Kafka's controller coordinates partition-leader selection; the coordination service does not store topic message payloads.

## 1. Which brokers are alive?

**ZooKeeper-based Kafka:** Each broker establishes a session and creates an ephemeral registration. For example:

```plaintext
/brokers/ids/1
/brokers/ids/2
/brokers/ids/3
```

If Broker 2 fails and its session expires, its registration disappears:

```plaintext
/brokers/ids/1
/brokers/ids/3
```

The active Kafka controller observes the change and coordinates recovery. A short network disconnection does not immediately mean session expiry, and an expired session does not prove the physical machine has powered off. It changes recognized membership/authority under the protocol.

**KRaft-based Kafka:** Brokers send heartbeats to the active controller. When the applicable session timeout expires, the controller can fence the broker and coordinate recovery. Broker registrations and fencing changes are represented in metadata; heartbeat timing itself is runtime liveness tracking, not a separate durable metadata record for every heartbeat.

## 2. Who leads each partition?

Kafka maintains partition metadata including leaders, ordered replica assignments, ISR, and partition leader epochs. Suppose all replicas of P0/P1/P2 are initially in sync on three brokers with replication factor 3:

| Partition | Leader | Ordered replicas | ISR members |
| - | - | - | - |
| P0 | B1 | B1, B2, B3 | B1, B2, B3 |
| P1 | B2 | B2, B3, B1 | B1, B2, B3 |
| P2 | B3 | B3, B1, B2 | B1, B2, B3 |

[kafka-reference:broker-failure-scenario]

The simulator starts healthy; select Simulate Broker 1 failure to inspect one possible settled replacement. Replica copies belong to the same three logical partitions. They are not extra independent partitions.

In the legacy architecture, Kafka persisted the relevant assignments and partition state in ZooKeeper and propagated metadata through Kafka's controller/brokers. In KRaft, those authoritative changes are maintained in the replicated metadata log. Broker and client caches can temporarily lag; epochs and protocol handling help distinguish stale information.

## 3. Who is the controller?

The active Kafka controller manages cluster metadata transitions and coordinates leadership changes. It is a different role from a topic partition leader.

**ZooKeeper-based election:** Kafka brokers compete to acquire the ephemeral controller registration:

```plaintext
/controller
```

Only one successful creation establishes recognized controller ownership. In the example below, Broker 1 wins. Epoch/version checks are also part of handling stale controller authority; the ZooKeeper ensemble's own leader is not the elected Kafka controller.

[kafka-reference:coordination-controller-ownership]

**KRaft-based election:** Controller voters form a metadata quorum and select an active controller through Raft-based consensus. Other controllers replicate the metadata log and remain available as standbys. Controllers can be separate processes from data brokers; combined roles are also possible.

## 4. Who takes over after a failure?

Controller replacement and partition-leader replacement are different operations:

| Failure | Recovery responsibility |
| - | - |
| Partition leader fails | Active controller selects an available acceptable partition replica |
| Active controller fails | Controller ownership must recover through ZooKeeper coordination or the KRaft controller quorum |
| Follower fails or lags excessively | Its ISR membership is updated as the applicable conditions require |
| Broker hosting several leaders fails | Controller coordinates replacements for each affected partition |

[kafka-reference:coordination-two-failovers]

For the earlier three-partition example, a settled state after Broker 1 failure can be:

| Partition | Leader after recovery | Remaining ISR |
| - | - | - |
| P0 | B2 | B2, B3 |
| P1 | B2 | B2, B3 |
| P2 | B3 | B2, B3 |

This assumes healthy surviving replicas, connectivity, and a working coordination/controller quorum. Available safe candidates are traditionally ISR members; enabled ELR mechanisms can support additional tracked safe candidates. The configured replication factor stays 3, while live ISR membership shrinks.

If Broker 1 was also the legacy Kafka controller, another broker must obtain controller ownership before completing partition-leader recovery. With separate KRaft controllers, losing only a data broker does not itself mean the active controller failed. Losing a combined-role process can affect both roles.

All three partitions remain readable under the example's recovery assumptions. New write availability separately depends on acknowledgements and minimum ISR: with two live ISR members, minimum ISR 2 permits the modeled acks=all writes, while minimum ISR 3 blocks them. Selecting a leader is not by itself a write-availability guarantee.

## 5. Where is this information maintained?

| Information | ZooKeeper-based architecture | KRaft-based architecture |
| - | - | - |
| Recognized brokers | Session-backed /brokers/ids registrations | Metadata registrations/fencing state plus active-controller heartbeat tracking |
| Active Kafka controller | /controller ownership | Controller-quorum Raft leadership |
| Partition assignments | Metadata under /brokers/topics | Metadata log and derived metadata state |
| Partition leaders | Partition state znodes | Metadata log and derived state |
| ISR | Partition state znodes | Metadata log and derived state |
| Topic configuration | Metadata under /config/topics | Metadata log and derived state |
| Controller generation | /controller_epoch in the legacy protocol | Raft leadership epoch in the metadata-quorum protocol |

The paths are illustrative historical locations, not a complete schema for every Kafka version. The last row is a conceptual comparison, not a one-for-one property rename. Controller epochs, broker registration/incarnation epochs, and individual partition leader epochs serve different purposes.

KRaft persists authoritative metadata changes through the quorum; caches, reconstructed state, and live heartbeat observations are not all identical to the bytes in the metadata log. Kafka's topic logs remain a separate data-storage layer.

## 6. Who is responsible for what?

| Component or role | Responsibility |
| - | - |
| Coordination implementation | Legacy ZooKeeper or modern KRaft supplies the relevant metadata/ownership coordination mechanisms |
| Active Kafka controller | Coordinates partition-leader selection and cluster metadata transitions |
| Partition leader | Accepts writes and normally serves consumer reads for that partition |
| Follower replica | Fetches and replicates partition data from its leader |
| Producer | Discovers partition leadership and publishes records |
| Consumer | Discovers metadata and reads records, normally from a partition leader |

Supported follower-fetch configurations can route eligible consumer reads to a follower, so the normal read path is not a universal prohibition on follower reads. Consumer-group assignment and offset commits are also separate from the cluster controller role.

## 7. Interview-ready answer

Kafka tracks recognized brokers, partition leaders, replicas, ISR, and controller authority through its coordination and metadata system. ZooKeeper historically provided the external state/session primitives; KRaft now provides Kafka-native metadata consensus and controller coordination.

Broker-liveness tracking determines recognized membership. Partition metadata identifies each data leader. Controller election establishes the active cluster manager. After a partition leader fails, that controller selects an eligible replacement; if the controller itself failed, controller ownership must recover too.
