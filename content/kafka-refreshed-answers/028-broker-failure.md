# What happens if a Kafka broker goes down?

Kafka uses **replication, leader election, and client metadata refresh** to recover from a broker failure. Availability and data safety depend on healthy replica placement, available safe leader candidates, producer acknowledgements, and the controller quorum.

A broker outage can temporarily interrupt affected requests even when failover ultimately succeeds. Replication does not promise instantaneous recovery or unconditional zero data loss.

## 1. Before broker failure

Consider three brokers, partitions P0/P1/P2, and replication factor 3. Each partition has one leader and two follower copies; assume all three copies are initially in ISR. Initially, Broker 1 leads P0, Broker 2 leads P1, and Broker 3 leads P2.

[kafka-reference:broker-failure-scenario]

Select Simulate Broker 1 failure to see one possible settled failover. Broker 2 takes over P0, keeps P1, and Broker 3 keeps P2. All three logical partitions remain available under the simulator's healthy-replica and separate-controller-quorum assumptions. The unavailable copies on Broker 1 are not necessarily erased.

## 2. Broker 1 goes down

[kafka-reference:broker-outage-sequence]

**Failure detection:** In KRaft, brokers maintain sessions through heartbeats to the active controller. Session expiry/fencing lets the controller treat an unavailable broker as offline. Network conditions and controller activity affect detection and recovery time.

**Leader election:** The controller replaces leaders on the failed broker with available eligible replicas. In this example, P0 moves from Broker 1 to Broker 2. A live follower in ISR is the normal safe candidate; enabled ELR mechanisms can also track certain safe candidates outside the current ISR. Arbitrary stale replicas are not equivalent to safe ELRs.

**ISR updates:** Broker 1 is removed from affected ISR sets. It hosted a copy of every partition in this example, so all three sets shrink:

| Partition | Previous ISR | Settled ISR after Broker 1 failure |
| - | - | - |
| P0 | B1, B2, B3 | B2, B3 |
| P1 | B1, B2, B3 | B2, B3 |
| P2 | B1, B2, B3 | B2, B3 |

Configured replication factor remains 3. The partitions are temporarily under-replicated with two live in-sync copies each. The steps above are a conceptual recovery sequence; elections and ISR metadata updates are coordinated, rather than independent application operations.

**Client recovery:** Producers and consumers discover changed leadership through request responses and metadata refresh, then connect to the new leaders.

- Producers retry eligible failed requests within retry and delivery-time limits. Idempotence protects compatible producer retries, not arbitrary application resends.
- A surviving consumer normally continues using its current partition positions. Broker failover alone does not reset its offsets.
- If the consumer application also restarts or its assignment changes, saved progress and its recovery policy determine replay.
- Latency, transient errors, and lag can rise during recovery.
- Group-coordinator disruption can require coordinator discovery and may affect group membership. A data-partition leader change alone does not necessarily trigger consumer-group rebalancing.

The failed broker may also have hosted internal-topic leaders used for group or transaction coordination. Those services have their own replicated recovery path and can temporarily delay commits or transactions.

## 3. Will data be lost?

| Configuration or condition | Impact |
| - | - |
| Replication factor 1 | No follower can take over that partition; outage causes unavailability, and permanent loss of its only stored copy can lose data |
| acks=0 | The producer has no broker-confirmed delivery; unconfirmed records may be lost |
| acks=1 | A leader-acknowledged record can be lost if failover occurs before it reaches a safe surviving copy |
| acks=all | Stronger durability with appropriate ISR, replication, election rules, and surviving storage |
| No available safe candidate | Partition can remain unavailable; check ISR, supported ELR/recovery mechanisms, and controller availability |
| Unclean election of a stale replica | Availability may improve at the cost of losing previously committed data |

The important boundary is **replication-committed data versus unreplicated or unconfirmed tail data**. Clean recovery preserves the covered committed data under the required survival assumptions; a record merely reaching an old leader is not the same guarantee.

A failed or timed-out produce request can have an uncertain outcome: it is not proof that the record was never appended. Handle retries and duplicate effects appropriately. Broker replication also does not replace backups or protect against every correlated storage loss or administrative deletion.

## 4. What happens with minimum ISR?

Use replication factor 3 at topic creation or through replica assignment, then configure the appropriate topic and producer settings:

```properties
# Topic settings
min.insync.replicas=2
unclean.leader.election.enable=false

# Producer settings (separate client configuration)
acks=all
enable.idempotence=true
```

Replication factor is selected with a topic-creation option such as --replication-factor 3, or changed through replica reassignment. replication.factor is not a general topic configuration property to paste into the settings above.

[kafka-reference:replica-availability-model]

For one RF=3 partition whose surviving copies remain safe and in sync:

| Failed partition replicas | Remaining ISR | Reads of eligible previously committed data | New acks=all writes, minimum ISR 2 |
| - | - | - | - |
| 0 | 3 | Available | Available |
| 1 | 2 | Available after any required successful election | Available |
| 2 | 1 | Possible with a safe available leader | Rejected below minimum ISR |
| 3 | 0 | Unavailable | Unavailable |

**The table assumes an available controller quorum, successful safe election when needed, connectivity, and retained eligible data.** It is not a universal statement that two failures in a three-server cluster preserve reads. If those same three servers also host the only three controllers, two failures remove the controller majority and can prevent required elections and metadata recovery.

Older committed records can remain readable below minimum ISR while new acks=all writes fail. New appends are not automatically readable just because a leader exists; high-watermark and visibility rules still apply.

When minimum ISR cannot be met, errors can include NotEnoughReplicasException or NotEnoughReplicasAfterAppendException, depending on timing. acks=all waits for current ISR replication requirements; minimum ISR is an admission threshold, not an instruction to stop waiting after exactly two copies when three remain in sync.

## 5. What happens when the broker comes back?

[kafka-reference:broker-rejoin-sequence]

The broker restores or refreshes its controller registration and reconciles its replicas with current leaders. It fetches missing retained records and, where necessary, truncates divergent uncommitted log tails. Once it satisfies synchronization requirements, its replicas can rejoin ISR and full replication can be restored.

Returning does not immediately restore every old leadership role. The broker commonly catches up as a follower; automatic or administrative preferred-leader election can subsequently rebalance leadership when appropriate. Recovery requires available source replicas and sufficient disk/network capacity.

## 6. Production impact and monitoring

Even when failover succeeds, an outage can cause increased CPU, disk, and network load on surviving brokers, higher request latency, under-replication, consumer lag, and uneven leadership. Reduced replica redundancy persists until recovery or reassignment completes.

Monitor UnderReplicatedPartitions, UnderMinIsrPartitionCount, ISR shrink/expand rates, controller-observed OfflinePartitionsCount, produce errors and latency, replication lag, and consumer processing lag. Metric scopes and labels vary by deployment; the controller offline-partition metric is not a broker-local ISR count.

Maintain headroom for failover and replica catch-up, spread replicas across relevant failure domains, and verify controller-quorum health. If a broker will not return, use a controlled reassignment to restore copies on other brokers. Merely adding a replacement broker does not automatically move every existing replica to it.

## Interview-ready answer

When a Kafka broker fails, the controller detects the outage and coordinates replacement leaders for affected partitions using safe available replicas. Clients refresh metadata and reconnect, with transient retries or delays. The configured replication factor stays the same while the live ISR may shrink.

With initially healthy RF=3 replicas, minimum ISR 2, acks=all, and an available controller quorum, one replica failure can preserve reads and writes after recovery. With too few in-sync copies, Kafka may reject new writes or leave a partition unavailable to protect durability. A returning broker catches up and rejoins ISR; it does not necessarily regain leadership immediately.
