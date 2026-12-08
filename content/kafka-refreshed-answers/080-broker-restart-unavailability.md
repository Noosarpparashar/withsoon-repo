# Why can a broker restart cause temporary unavailability?

A Kafka broker restart can interrupt requests because the broker may host **partition leaders, follower replicas, consumer group coordinators, and transaction coordinators**. Kafka needs time to transfer or recover these responsibilities, and clients need to discover their new endpoints. Replication reduces the disruption; it does not guarantee that every request succeeds during a restart.

## 1. Partition leadership must recover

Suppose three brokers host three partitions with replication factor 3. P0 is led by Broker 1, P1 by Broker 2, and P2 by Broker 3. Restarting Broker 1 interrupts P0's leader until a suitable replacement is ready.

[kafka-reference:broker-restart-leadership]

For an unexpected outage, the controller detects the failure, selects an eligible replacement, and publishes the metadata change. Clients refresh metadata and retry against the new leader. A graceful shutdown can transfer leadership before the broker exits and reduce disruption, provided suitable replicas remain available. Neither path gives a fixed recovery-time guarantee.

| Client observation | Possible explanation |
| - | - |
| LEADER_NOT_AVAILABLE | Leadership is temporarily unresolved. |
| NOT_LEADER_OR_FOLLOWER | The request reached a broker with stale partition-role information. |
| REQUEST_TIMED_OUT | The operation did not finish within its deadline; the write outcome may be ambiguous. |

Idempotent producer retries help handle uncertain acknowledgements. Blindly resending an event as a new application operation can still create a logical duplicate.

## 2. Losing a replica can block writes

Consider a topic created with **replication factor 3**, an effective `min.insync.replicas=2`, and producers using `acks=all`. The ISR count includes the leader.

| Healthy available ISR after failure detection | Leader ready? | acks=all writes |
| - | - | - |
| 3 | Yes | Can succeed; all three current ISR replicas acknowledge. |
| 2 after one broker restarts | Yes | Can succeed after failover and metadata recovery. |
| 1 because another replica was already out of sync | Yes | Rejected below the minimum ISR. |
| 1 after two brokers restart | Yes | Rejected below the minimum ISR. |
| 0 with all replicas offline | No | Unavailable. |

`acks=all` waits for **every current ISR replica**, not merely two acknowledgements when all three are in sync. Falling below the minimum can cause `NotEnoughReplicasException` or `NotEnoughReplicasAfterAppendException`.

[kafka-reference:broker-restart-isr-gate]

Existing committed data may remain readable when a usable leader exists even though new `acks=all` writes are blocked. This is not a guarantee that new records become committed or visible below the configured minimum.

## 3. A safe leader candidate must exist

If the restarted broker was the only safely eligible replica, the partition can remain unavailable. With unclean leader election disabled, Kafka favors preserving committed data over electing an unsafe replica. Enabling unclean election can restore availability at the cost of data loss and is not a routine restart remedy.

**Modern Kafka caveat:** when Eligible Leader Replicas (ELR) is enabled, certain replicas outside the ISR can still be safe leader candidates. Diagnose eligibility using the deployed version, feature state, and partition metadata rather than assuming every non-ISR replica is unsafe. The ISR explorer deliberately models the traditional ISR-only case.

## 4. Coordinators and the control plane can also be affected

[kafka-reference:broker-restart-coordinators]

| Responsibility on the restarting node | Temporary impact | Recovery requirement |
| - | - | - |
| Consumer group coordinator | Heartbeats, group operations, and offset commits may fail or pause. | Coordinator discovery and loading group state from __consumer_offsets. |
| Transaction coordinator | Transaction initialization, commit, or abort can be delayed. | Coordinator discovery and recovery of __transaction_state. |
| KRaft controller on a combined-role node | Cluster metadata decisions can be delayed or unavailable if quorum is affected. | A functioning controller quorum and active controller. |

A coordinator interruption **may** trigger a rebalance, depending on timing and membership. A partition leader change alone does not necessarily rebalance a consumer group.

The internal topics `__consumer_offsets` and `__transaction_state` have their own replication, minimum ISR, and recovery requirements. A healthy user topic does not prove that group commits or transactions are healthy.

Dedicated KRaft controllers and data brokers have separate roles. Restarting a data-only broker does not itself restart a controller; restarting a combined-role node can affect both. Partition leader selection is controller-driven, distinct from Raft consensus in the controller quorum.

## 5. Client metadata and broker recovery take time

A client may initially send a request to the old leader. It must learn the current leader or coordinator and connect to the advertised endpoint before the retry succeeds. Multiple bootstrap servers improve discovery availability, but do not replace replication, safe leadership, controller quorum, or connectivity to the actual serving brokers.

Recovery can involve log validation, metadata synchronization, replica catch-up, and cold filesystem cache. The process being up does not mean all replicas have rejoined the ISR. Surviving brokers also need spare CPU, disk, and network capacity for client traffic and recovery work.

## 6. Surviving brokers may become overloaded

For a simplified leader-serving workload of 90,000 events/second evenly divided across three brokers:

| State | Serving brokers | Average workload per serving broker |
| - | - | - |
| Before restart | 3 | 30,000 events/second |
| One broker unavailable | 2 | 45,000 events/second |

That is a **50% increase** in this modeled average workload. If survivors lack headroom, latency and lag can grow even after leaders have been elected.

[kafka-reference:broker-restart-survivor-load]

This arithmetic is a proxy for redistributed leader/client-serving demand, not a full broker resource model. With RF=3 across exactly three brokers, every broker may already host a replica of every partition. Physical replica writes, recovery traffic, coordinator work, and disk-cache effects do not automatically follow the same 50% increase.

## 7. Diagnose the specific failure

[kafka-reference:broker-restart-diagnosis]

| Metric or evidence | What it helps distinguish |
| - | - |
| OfflinePartitionsCount | Partitions without a usable leader; a different condition from reduced replication. |
| UnderReplicatedPartitions | ISR smaller than the assigned replica set. This alone does not prove writes are blocked. |
| UnderMinIsrPartitionCount | ISR smaller than the effective minimum; important for acks=all availability. |
| IsrShrinksPerSec and IsrExpandsPerSec | Replica loss and subsequent catch-up. |
| RequestHandlerAvgIdlePercent | Low values can indicate request-handler saturation. |
| NetworkProcessorAvgIdlePercent | Low values can indicate network-thread saturation. |
| Request TotalTimeMs by request type | Produce, fetch, or coordinator latency rather than a single unexplained latency number. |
| Consumer lag and application errors | Whether disruption is creating a backlog or exhausting retry deadlines. |
| Broker/controller logs and internal-topic health | Failure detection, election, state loading, and controller quorum problems. |

Example read-only inspection commands; replace endpoints and supply the appropriate authentication configuration:

```bash
kafka-topics.sh --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties --describe

kafka-topics.sh --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe --under-replicated-partitions
```

## 8. Reduce disruption during maintenance

Create or assign the topic with **RF=3** across suitable failure domains. Replication factor is part of topic creation/replica assignment, not a dynamic topic property named `replication.factor`.

Example effective topic settings:

```properties
min.insync.replicas=2
unclean.leader.election.enable=false
```

Example producer settings:

```properties
acks=all
enable.idempotence=true
```

- Restart one broker at a time using graceful shutdown.
- Verify eligible replicas, effective ISR, internal-topic health, and controller quorum before each restart.
- Wait for replica catch-up and ISR restoration before restarting the next broker.
- Spread replicas across racks or availability zones and retain failure headroom.
- Configure retry and delivery deadlines for the expected recovery envelope.
- Check that clients can reach all advertised leader and coordinator endpoints.
- Observe request errors, latency, replication, and lag throughout maintenance.

These measures reduce risk; they do not promise zero downtime or justify lowering the durability threshold to make an alert disappear.

## Interview-ready answer

A broker restart can briefly interrupt partition leaders, replicas, and coordinators. Kafka must recover leadership or coordinator state, clients must refresh metadata, and replicas may need to catch up. Writes can remain unavailable if the ISR falls below the configured minimum or no safe leader exists. Graceful rolling restarts, healthy replication and controller quorum, suitable client retries, and spare survivor capacity reduce the disruption.
