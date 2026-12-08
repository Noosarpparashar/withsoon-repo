# What is consumer-group rebalancing?

Consumer-group rebalancing redistributes subscribed topic partitions among group members when membership, subscriptions, or the subscribed partition set changes. In a standard group-managed assignment, a partition has at most one current owner within the group.

This supports assignment recovery and scaling. It does not move partition replicas between brokers, change their leaders, or automatically make external processing exactly-once. A broker leadership change alone does not mean consumer membership must rebalance.

## 1. How does it work?

For six partitions and three consumers, one possible redistribution after Consumer 3 fails is:

[kafka-reference:rebalance-failed-member]

Before failure:

| Consumer | Assigned partitions |
| - | - |
| Consumer 1 | P0, P1 |
| Consumer 2 | P2, P3 |
| Consumer 3 | P4, P5 |

After coordination and reassignment:

| Consumer | Assigned partitions |
| - | - |
| Consumer 1 | P0, P1, P4 |
| Consumer 2 | P2, P3, P5 |
| Consumer 3 | Unavailable |

The surviving members take over P4/P5 in this example. Exact ownership, pause duration, and state restoration depend on the protocol, assignor, subscriptions, and workload.

The rule concerns current Kafka assignment. A worker that lost ownership might still be executing an external operation, so applications may need fencing or replay-safe writes to protect those effects.

## 2. What triggers rebalancing?

| Event | Why assignment may change |
| - | - |
| A member joins | Include the new member's eligible work |
| A member crashes | Recover its assignments after failure detection |
| A member leaves | Redistribute relinquished assignments |
| Applicable session timeout | Remove a member no longer maintaining liveness |
| Poll progress limit exceeded | Treat the application as unable to keep up; static membership affects timing |
| Subscribed partitions added | Assign the newly discovered partitions |
| Topic subscriptions change | Recompute eligible topic-partition ownership |
| Deployment or scaling activity | Instances may leave, restart, or join |

Not every metadata update changes group assignment. Changing a data partition's leader is different from changing its existence or a member's subscription, and adding brokers does not directly add members or subscribed partitions.

## 3. What happens internally?

[kafka-reference:rebalance-classic-sequence]

In a classic eager example, members prepare for the rebalance, participate in JoinGroup, and receive a SyncGroup result after the selected consumer group leader runs the assignor. The coordinator manages group coordination; the selected consumer leader is not the Kafka controller.

Cooperative classic flows can retain assignments and perform incremental transfers over several rounds, so the diagram is not their exact wire sequence.

The newer `group.protocol=consumer` uses broker-side assignment and incremental reconciliation, rather than the classic JoinGroup/SyncGroup sequence. Client-side classic assignor settings and heartbeat/session controls do not apply identically to that protocol.

## 4. How is failure detected?

Classic-protocol configuration includes:

| Setting | Purpose |
| - | - |
| `heartbeat.interval.ms` | Expected heartbeat interval |
| `session.timeout.ms` | Allowed missing-heartbeat window, within broker limits |
| `max.poll.interval.ms` | Application poll-progress time limit |

Illustrative classic settings:

```properties
heartbeat.interval.ms=3000
session.timeout.ms=45000
max.poll.interval.ms=300000
```

The three-second heartbeat interval is below the 45-second session limit. These are examples, not universal tuning values.

If a consumer crashes and stops heartbeating, session expiration can remove it. A healthy-looking process can also lose its assignment if it takes too long between polls. Processing 500 records for seven minutes exceeds the example's five-minute `max.poll.interval.ms`.

With static membership, crossing the poll limit does not immediately reassign partitions: the consumer stops heartbeating, and reassignment follows the applicable session expiry. Under the newer consumer protocol, the server controls session/heartbeat timing through `group.consumer.session.timeout.ms` and `group.consumer.heartbeat.interval.ms`.

Larger timeouts can accommodate legitimate work but delay failure detection; they do not fix overloaded processing. Reduce work per poll or optimize the bottleneck when appropriate.

## 5. Eager and cooperative rebalancing

Under eager assignment, members revoke all existing assignments before the new assignment is installed. This generally creates a group-wide assignment interruption, though already dispatched external work needs separate handling.

Under cooperative assignment, members can retain unaffected partitions while incrementally releasing and acquiring the partitions that must move.

[kafka-reference:rebalance-eager-cooperative]

For classic cooperative sticky assignment, an illustrative client setting is:

```properties
partition.assignment.strategy=org.apache.kafka.clients.consumer.CooperativeStickyAssignor
```

Use a supported migration/configuration across group members; do not assume changing one setting arbitrarily is a zero-disruption upgrade. The newer consumer protocol uses server-side assignment rather than this classic client-side selector.

| Feature | Eager | Cooperative |
| - | - | - |
| Revocation | All current assignments revoked | Incremental release of transferred partitions |
| Processing interruption | Generally affects the group's assignments | Can retain unaffected ownership and reduce disruption |
| Partition movement | Depends on assignor; eager StickyAssignor can still minimize movement | Depends on assignor; cooperative sticky aims to limit movement |
| Lag impact | Full assignment pauses can add lag | Often less pause-related lag, not a guarantee |
| Stateful work | May require broader relinquishment/restoration | May limit work to transferred state |
| Coordination rounds | Often one successful assignment round, with retries possible | Transfers may require several rounds |

Cooperative does not mean no pause, no duplicate processing, or always faster recovery. Coordination, callbacks, state restore, and the application workload still matter.

## 6. Assignment strategies

| Classic assignor | Behavior |
| - | - |
| RangeAssignor | Assigns consecutive ranges separately per topic |
| RoundRobinAssignor | Spreads eligible partitions round-robin, subject to subscriptions |
| StickyAssignor | Balances while attempting to preserve existing ownership; uses eager revocation |
| CooperativeStickyAssignor | Sticky assignment with cooperative revocation/transfer |

With one six-partition topic, identical subscriptions, and three consumers, illustrative assignments are:

| Consumer | Range example | Round-robin example |
| - | - | - |
| C1 | P0, P1 | P0, P3 |
| C2 | P2, P3 | P1, P4 |
| C3 | P4, P5 | P2, P5 |

These are examples, not permanent member/partition identities. Multiple topics, unequal subscriptions, prior ownership, and membership can change the result.

## 7. Interactive membership and reassignment model

[kafka-reference:rebalance-membership-model]

The model begins with eight partitions and four available consumers. Select a member to fail or recover it, or add a member. Each change recomputes a settled round-robin assignment; if everyone is unavailable, partitions remain unassigned until a member is available again.

This is not a sticky/cooperative algorithm or a simulation of timeout duration. Healthy members can also change ownership in its recomputed layout. More available members than partitions leaves some without assignments for this topic.

## 8. What happens to offsets?

Kafka-managed group commits live in `__consumer_offsets` and represent restart positions. A commit of 104 means the next offset to consume is 104, not that offset 104 has necessarily been safely processed.

[kafka-reference:rebalance-offset-replay]

| Parameter | Example |
| - | - |
| Committed next offset | 104 |
| Last processed record offset | 106 |
| Failure point | After processing 106, before committing that progress |
| New owner's restart position | 104 |
| Potential repeated processing | 104, 105, 106 |

The replacement can repeat records whose effects occurred but whose progress was uncommitted. Conversely, committing ahead of completed work can skip intended processing. Offset position alone is not an atomic record of external business effects.

Applications can use `ConsumerRebalanceListener` callbacks to coordinate state and safe completed-offset handling during graceful revocation. Distinguish revocation from `onPartitionsLost`: after ownership is already lost, committing as though the old member still owns the partition is unsafe. Do not commit unfinished asynchronous work merely because a rebalance occurred.

Idempotent writes, stable event IDs/deduplication, or appropriate transactional designs can protect effects during replay. Missing/invalid commits or expired source data require offset-reset or recovery handling; an existing valid commit is not normally reset just because assignment changes.

## 9. What is a rebalance storm?

A rebalance storm is repeated membership/assignment churn in a short period, disrupting useful progress:

[kafka-reference:rebalance-storm-cycle]

Possible causes include slow sinks, expensive processing, GC pauses, network instability, deployment churn, unstable autoscaling, and overly aggressive timing. Increased lag, state restore, and replay can compound the problem.

This is a diagnostic pattern rather than a proof of one specific cause. Correlate application processing time, time between polls, membership events, and dependency latency before changing limits.

## 10. How can unnecessary disruption be reduced?

| Strategy | Benefit and limit |
| - | - |
| Appropriate cooperative/incremental protocol | Can reduce unaffected assignment revocation; does not remove all rebalances |
| Static membership | Can preserve membership through qualifying brief restarts; needs stable unique identities |
| Tune poll timing | Allows legitimate processing while balancing failure detection |
| Reduce `max.poll.records` | Can reduce work returned per poll; not a direct fetch-memory or source-rate limit |
| Optimize downstream operations | Reduces blocking, processing delay, and repeated timeouts |
| Graceful shutdown | Helps orderly completion and relinquishment where possible |
| Stable scaling/deployment policies | Reduces unnecessary membership churn |
| Address JVM/GC pressure | Reduces pauses when it is the actual cause |
| Replay-safe downstream effects | Protects correctness when repeats occur; does not itself prevent rebalancing |

For static membership, each instance needs its own stable identity:

```properties
group.instance.id=consumer-instance-01
```

Do not give every replica the same value. Preservation depends on protocol, supported client/broker behavior, and applicable timeout windows. Static membership trades delayed reassignment against restart stability; it cannot eliminate all deployment or failure disruption.

## 11. Production monitoring

| Metric | Purpose |
| - | - |
| `rebalance-total` | Rebalances participated in, in the relevant client/protocol scope |
| `rebalance-rate-per-hour` | Frequency of churn |
| `rebalance-latency-avg` | Average coordination/rebalance time |
| `rebalance-latency-max` | Worst observed duration in the metric window |
| `failed-rebalance-total` | Failed rebalance attempts |
| `assigned-partitions` | Current assignment count |
| `last-poll-seconds-ago` | Time since the last application poll |
| `records-lag-max` | Maximum fetch lag in the client's metric scope, not necessarily uncompleted business work |
| `heartbeat-response-time-max` | Heartbeat response latency where exposed |

Availability, names, scopes, and definitions vary with the Kafka client version, protocol, and exporter. These client metrics are not universally controller metrics. Pair them with processing latency, GC, dependency latency, state restore, and commit failures.

## 12. Interview follow-ups

| Question | Answer |
| - | - |
| Who coordinates it? | The group coordinator, with assignment roles depending on protocol. |
| Is it a Kafka controller operation? | No; broker metadata leadership and consumer-group coordination are different responsibilities. |
| Does it change data partition leaders? | No; it changes consumer ownership. |
| Does it copy partition data between brokers? | Not by itself; replica reassignment is different. |
| Does it delete records? | No; retention/compaction is separate. |
| Does it reset offsets? | Not normally; valid committed positions remain available for restoration. |
| Can it cause repeated effects? | Yes, when work occurred beyond committed progress or old workers overlap external work. |
| Does adding a consumer change assignment? | Generally, if it joins the group and is eligible for subscribed work. |
| Does adding a broker directly rebalance consumers? | Not simply because broker count rose. |
| Does adding subscribed topic partitions affect assignment? | Yes, after the group discovers/reconciles the new partition set. |
| Does everyone always stop? | Eager revocation generally interrupts all assignments; cooperative/incremental approaches can retain unaffected ownership. |

## Interview-ready answer

Rebalancing redistributes subscribed partitions when consumer membership or eligible subscribed partitions change. The group coordinator manages coordination, with client-side assignment in classic groups or server-side assignment in the newer consumer protocol.

Standard group assignment gives each partition at most one current owner. New owners establish their positions from valid commits where applicable, so processed-but-uncommitted work can repeat. Rebalancing changes consumer ownership, not broker replica placement or partition leadership.

Reduce unnecessary disruption through suitable protocols/assignors, stable membership, measured timeout and batch sizing, graceful operation, and efficient processing. Protect external effects against replay; assignment recovery alone does not guarantee exactly-once execution.
