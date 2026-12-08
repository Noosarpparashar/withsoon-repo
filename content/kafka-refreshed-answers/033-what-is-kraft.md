# What is KRaft?

**KRaft (Kafka Raft)** is Kafka's native metadata-management and distributed-consensus subsystem. It replaces the external ZooKeeper dependency with a controller quorum and a replicated metadata log.

It supports broker registration, controller authority, partition leadership metadata, replica assignments, and failure recovery. **Raft consensus covers cluster metadata and controller leadership; ordinary topic-data replication remains Kafka's partition leader/follower protocol.**

## 1. Architecture of KRaft

[kafka-reference:kraft-metadata-architecture]

| Component | Responsibility |
| - | - |
| Active controller | Coordinates cluster metadata changes and partition-leader selection |
| Standby voting controllers | Replicate the metadata log and participate in controller elections |
| Kafka brokers | Store topic records and handle produce/fetch requests |
| Metadata log | Records ordered metadata changes and supports recovery with snapshots |
| Controller quorum | Uses Raft-based voting and replication to establish committed metadata |

Controllers and brokers are logical roles, not necessarily one process type per physical server. Separating them allows stronger resource isolation; combined roles are also supported for suitable environments.

## 2. What metadata does KRaft manage?

The metadata state includes broker registrations and fencing state, topics/partitions, partition leaders and leader epochs, ordered replica assignments, ISR, applicable dynamic configuration, ACLs with the metadata-backed authorizer, and reassignment state.

Ordered changes are stored in the internal **__cluster_metadata** log, commonly represented on disk as __cluster_metadata-0. It is not an ordinary application topic whose replication is controlled by normal topic ISR settings.

Static process settings still live in configuration files or deployment configuration. Also, a broker heartbeat's timing is runtime controller tracking; it is not a new durable metadata record for every heartbeat. Relevant registration and fencing changes become metadata.

## 3. How does KRaft work internally?

Suppose an administrator creates orders with three partitions:

[kafka-reference:kraft-topic-creation-flow]

The active controller validates and coordinates the request, while the metadata quorum establishes the committed metadata sequence. Brokers fetch/apply those changes and initialize the necessary partition state.

A committed topic definition is not a promise that every broker has applied it at the same instant or that every partition is already serving clients. Metadata propagation, replica readiness, and client discovery still matter.

## 4. How does KRaft elect a controller?

Voting controllers elect an active controller through the Raft-based protocol. A candidate needs the required majority and must satisfy the protocol's log/epoch eligibility rules. A majority of healthy, mutually communicating voters is required to make progress under the normal quorum assumptions.

| Voting controllers | Required majority | Controller failures tolerated |
| - | - | - |
| 1 | 1 | 0 |
| 3 | 2 | 1 |
| 5 | 3 | 2 |
| 7 | 4 | 3 |

[kafka-reference:kraft-controller-quorum-model]

Three or five voting controllers are common production starting points. One is a non-redundant baseline. Non-voting metadata observers do not increase the voting majority or its failure tolerance.

The simulator assumes equally eligible, caught-up surviving controllers and successful election when quorum exists. Real elections are not based on the lowest controller ID, and merely having enough running processes is insufficient if they cannot communicate or recover the required log state.

## 5. What happens when a data broker fails?

1. Broker heartbeats stop reaching the active controller.
2. Session-timeout handling identifies the broker as unavailable.
3. The controller coordinates fencing and affected partition-state changes.
4. Available acceptable replicas are selected for any required partition-leader replacements.
5. Metadata changes are committed through the quorum.
6. Surviving brokers apply the resulting metadata.
7. Clients discover the current leaders and recover eligible requests.

This is a conceptual dependency sequence, not a precise wire trace. Safe candidate rules can include supported ELR mechanisms. New acks=all write availability separately depends on minimum ISR; metadata quorum and topic ISR are different checks.

No ZooKeeper service participates. A data-only broker failure does not inherently mean a controller failed, while losing a combined-role process can affect both roles.

## 6. What if the controller quorum loses its majority?

For example, two unavailable voters in a three-controller quorum prevent normal metadata-commit progress:

| Operation | Impact while the metadata quorum cannot commit |
| - | - |
| Existing producer traffic | Some requests may continue if current data leaders, metadata, connectivity, and ISR requirements remain usable |
| Existing consumer traffic | Some fetches may continue from available eligible data replicas |
| New topic creation | Cannot complete the required new metadata commit |
| Required partition-leader election | Cannot reliably complete the required controller metadata transition |
| New broker registration | Cannot complete normal registration metadata changes |
| Other metadata modifications | Cannot make normal committed progress |

Existing data-plane traffic is not a guarantee of indefinite operation. Session/lease behavior, current leadership, and further failures can interrupt it. A controller process can temporarily believe it is leader without having a majority capable of committing new metadata.

Recover the quorum with the correct retained metadata state. Replacing lost metadata directories with empty ones is not a safe generic repair procedure.

## 7. KRaft deployment modes

**Dedicated broker role:**

```properties
process.roles=broker
```

**Dedicated controller role:**

```properties
process.roles=controller
```

**Combined roles:**

```properties
process.roles=broker,controller
```

[kafka-reference:kraft-process-role-layouts]

These role snippets are not complete runnable configurations. Node IDs, listeners, storage formatting, security, and the appropriate quorum-discovery/membership configuration are also required; static and dynamic quorum setups differ by feature level and Kafka version.

Kafka's documentation recommends isolating controllers from brokers for critical deployments. Combined mode can simplify development and small environments, but shares resources and failure domains and prevents independent process-level scaling/rolling of the two roles.

## 8. ZooKeeper-based Kafka versus KRaft

| Feature | ZooKeeper-based Kafka | KRaft-based Kafka |
| - | - | - |
| Coordination dependency | External ZooKeeper service | Kafka-native metadata/controller subsystem |
| Metadata replication protocol | ZAB in the ZooKeeper ensemble | Raft-based metadata quorum |
| Metadata storage | Znodes | Metadata log and snapshots |
| Active Kafka controller | Broker controller coordinated through ZooKeeper ownership | Controller voter selected through the Raft-based protocol |
| Broker liveness | ZooKeeper sessions/registrations | Broker sessions and heartbeats to the active controller |
| Metadata recovery | Legacy controller reconstructs state using ZooKeeper | Committed metadata log/snapshot recovery and catch-up |
| Operational complexity | Extra coordination service and integration | Removes that dependency; controller operations remain necessary |
| Metadata scalability | Legacy metadata architecture | Designed for improved metadata scalability and recovery |
| Kafka 4.x support | ZooKeeper mode removed | Supported architecture |

KRaft's architectural benefits do not imply that every request is faster or that metadata redundancy and monitoring are optional.

## 9. Important version milestones

| Kafka release line | Milestone |
| - | - |
| 2.8 | Early-access Kafka without ZooKeeper using the internal Raft implementation |
| 3.3 | KRaft declared production-ready for new clusters, with the release's documented limitations |
| 3.9 | Final 3.x feature-release line supporting ZooKeeper mode |
| 4.0 | ZooKeeper mode removed |

Upgrade and migration support depends on the precise release and feature levels. These milestones are historical context, not an upgrade procedure.

## 10. How do you monitor the KRaft quorum?

Use the metadata-quorum tool to inspect its runtime state:

```bash
bin/kafka-metadata-quorum.sh \
  --bootstrap-server localhost:9092 \
  describe --status
```

Add the applicable authentication/client configuration when required. This command is an example to run against an accessible cluster, not output from a live cluster here.

| Field | Meaning |
| - | - |
| LeaderId | Current metadata-quorum leader/controller ID |
| LeaderEpoch | Leadership generation for this Raft quorum, not a topic partition's leader epoch |
| HighWatermark | Committed metadata-log boundary, distinct from a data partition's high watermark |
| MaxFollowerLag | Reported metadata-replication lag behind the leader |
| CurrentVoters | Voting quorum members; detailed output varies by Kafka/feature version |
| CurrentObservers | Non-voting metadata replicas, which can include brokers |

Correlate quorum state and replication lag with controller errors, metadata-apply lag, storage health, and broker/session metrics. Normal-looking produce/fetch traffic alone does not establish metadata-quorum health.

## 11. Interview-ready answer

KRaft is Kafka's native Raft-based metadata-consensus and controller-management subsystem. Voting controllers maintain a replicated metadata log, one acts as active controller, and a sufficiently healthy quorum can elect a replacement and continue committing metadata after failures.

It replaces ZooKeeper's external coordination role and improves the architecture for metadata scale and recovery, while still requiring reliable controller infrastructure. Brokers continue storing and replicating topic data using Kafka's ordinary partition protocol; KRaft is not Raft replication for every user topic.
