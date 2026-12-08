# Is ZooKeeper still used by Kafka?

**Upstream Apache Kafka 4.0 and later do not support ZooKeeper mode.** These broker releases use KRaft for metadata consensus, controller authority, and cluster coordination.

Older deployed Kafka clusters can still run in ZooKeeper mode until migrated. This is a distinction between server release/mode capabilities and the continued existence of legacy installations; ZooKeeper also remains a separate project used outside Kafka.

## 1. Version-wise availability

| Kafka release range | ZooKeeper mode | KRaft mode |
| - | - | - |
| Before 2.8 | Historical Kafka coordination architecture | Not available |
| 2.8–3.2 | Available | Early access / experimental |
| 3.3–3.4 | Available | Declared production-ready for new clusters, with release-specific limitations |
| 3.5–3.9 | Deprecated but still available in those releases | Supported, with capabilities and migration maturity varying by release |
| 4.0 onward | Removed | Required server architecture |

This table describes historical mode availability, not today's maintenance or vendor-support commitments for every listed release. Production readiness for new KRaft clusters in 3.3 did not mean every ZooKeeper migration feature was already production-ready then.

Kafka 3.9 was the final 3.x feature-release line with ZooKeeper mode. **Kafka 4.0.0, released March 18, 2025, removed that mode.** A server's version and effective operating mode are separate facts for older releases that offered both modes.

## 2. Before and after removal

[kafka-reference:zookeeper-to-kraft-architecture]

Legacy Kafka coordinated a broker controller and metadata through an external ZooKeeper ensemble. KRaft uses Kafka controller voters and a replicated metadata log. Topic payloads still reside on Kafka brokers; Raft consensus does not replace ordinary topic partition replication.

KRaft eliminates the external ZooKeeper dependency, while dedicated controller infrastructure, storage, networking, and quorum availability remain operational requirements.

## 3. Why was ZooKeeper removed?

The goals included simpler deployment and maintenance, fewer external service dependencies, improved metadata scalability, a log-based metadata recovery design, and better isolation of controller and broker resources.

Standby controllers retain replicated metadata, which can reduce recovery work. Actual failover time and operational cost still depend on cluster conditions and deployment choices; removal is not a guarantee that every operation becomes faster.

## 4. What happens to existing ZooKeeper clusters?

They must complete an appropriate ZooKeeper-to-KRaft migration before upgrading to Kafka releases that no longer implement ZooKeeper mode. Kafka's documentation identifies **3.9 as the final bridge release line**.

[kafka-reference:zookeeper-final-bridge-path]

The diagram shows conceptual milestones. It does not promise a direct upgrade from every old release to any 3.9 patch, or from 3.9 to every 4.x target. Follow the source/target versions' supported upgrade paths, patch prerequisites, feature levels, migration validation, and finalization requirements. Managed services can also prescribe their own supported process.

Changing properties or starting Kafka 4.x against a ZooKeeper-based deployment is not itself a migration. Metadata conversion, broker conversion, finalization, and the later version upgrade are distinct parts of the documented process. Finalization also changes the available rollback options.

## 5. How do you identify the mode?

Inspect the **effective configuration and running state**, rather than an unused sample file.

**Typical legacy ZooKeeper-based broker identifiers:**

```properties
broker.id=1
zookeeper.connect=localhost:2181
```

**Illustrative KRaft combined-role identifiers:**

```properties
node.id=1
process.roles=broker,controller
controller.listener.names=CONTROLLER
```

Dedicated KRaft processes instead use broker-only or controller-only roles. These snippets identify relevant settings; they are not complete deployment configurations or a recommendation to combine roles in critical production environments.

Migration is an important exception to simple property detection: a KRaft controller temporarily coordinating a ZooKeeper migration can have both process.roles=controller and zookeeper.connect. Check migration flags/state, actual process roles, logs, and the applicable metadata-quorum tooling rather than treating one property as conclusive.

## 6. Should you learn ZooKeeper for Kafka interviews?

Prioritize modern Kafka architecture while retaining enough historical context to explain legacy operation and migration. Suggested study emphasis:

| Topic | Suggested priority |
| - | - |
| KRaft architecture | Very high |
| Controller quorum | Very high |
| Raft-based metadata consensus | High |
| Metadata replication and recovery | High |
| ZooKeeper versus KRaft | High |
| ZooKeeper-to-KRaft migration concepts | High |
| ZooKeeper architecture | Medium |
| ZooKeeper administration | Lower for modern-only roles; higher when maintaining legacy systems |

These priorities are a study guide, not guaranteed interview weighting. The role's actual platform, deployed versions, and migration responsibilities should determine how deeply to study administration.

## 7. Interview-ready answer

ZooKeeper was Kafka's historical external coordination dependency. KRaft first appeared in early-access form in 2.8 and was declared production-ready for new clusters in the 3.3 line, with the documented limitations of those releases.

Kafka 4.0 removed ZooKeeper mode, making KRaft the required upstream server architecture. Older deployed clusters may still use ZooKeeper, but they need a supported migration before moving to 4.x; 3.9 is the final bridge release line. Understanding ZooKeeper remains useful for legacy systems and explaining Kafka's architectural transition.
