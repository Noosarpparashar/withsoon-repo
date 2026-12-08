# How is a new partition leader selected?

The **Kafka controller coordinates partition leader selection** when the existing leader becomes unavailable. It chooses an available acceptable candidate, traditionally from the ISR. With supported ELR features enabled, safe election candidates can also include separately tracked Eligible Leader Replicas.

This is a controller-driven metadata decision, not a majority vote among the partition's data replicas. It requires a functioning controller quorum to complete the relevant metadata change.

## 1. Leader election process

Consider partition P0 with replication factor 3:

| Broker | Role | Log end offset | ISR member |
| - | - | - | - |
| Broker 1 | Leader | 1,000 | Yes |
| Broker 2 | Follower | 1,000 | Yes |
| Broker 3 | Follower | 950 | No |

Assume the high watermark is 1,000, Broker 3 exceeded the permitted lag conditions, and it is not a safe ELR candidate in this example. Log end offset is an exclusive next position, not the identifier of the last stored record.

[kafka-reference:leader-offset-failover]

When Broker 1 fails, available in-sync Broker 2 can become leader. Broker 3 is not selected in this example because it is outside the safe candidate set and lacks part of the committed log. The controller does not need to select the replica with the highest offset by comparing live offset values.

ISR membership does not require equality with the leader's latest offset at every instant. The numeric gap alone is not the rule for removing Broker 3 from ISR.

## 2. What if multiple ISR members are available?

Suppose the metadata before failure is:

```plaintext
Partition: P0
Replicas: [1, 3, 2]
Leader: 1
ISR: [1, 2, 3]
```

After Broker 1 becomes unavailable, Brokers 2 and 3 are eligible in this simplified ordinary election. The controller scans **replica assignment order**, not the displayed ISR list order, and selects Broker 3:

```plaintext
New leader: 3
Replicas: [1, 3, 2]
Remaining ISR members: {2, 3}
```

[kafka-reference:leader-assignment-order-model]

This describes the ordinary replacement path with a failed old leader and a stable eligible candidate set. An acceptable current leader can be retained; preferred elections, reassignment, broker/storage eligibility, and version-specific recovery rules introduce additional conditions.

Kafka does not ordinarily rank these candidates by lowest CPU/network usage, most free memory, highest log end offset, or fewest current partition leaders. Assignment and eligibility determine the demonstrated result. Leadership balancing is a separate operation.

## 3. Clean versus unclean leader election

| Feature | Clean or safely eligible election | Unclean election of a stale replica |
| - | - | - |
| Candidate | Available acceptable ISR member, or supported safe ELR candidate | Replica that may lack committed data |
| Committed-data safety | Preserved under the required survival and recovery assumptions | Previously committed data can be lost |
| Main trade-off | Preserve the covered data guarantee | Restore availability despite weaker data safety |
| Operational choice | Normal recovery path | Explicit risk decision rather than a general durability baseline |

With unclean election disabled:

```properties
unclean.leader.election.enable=false
```

Kafka does not generally promote an arbitrary stale replica just to restore service. If no permitted candidate/recovery path is available, the partition stays offline until suitable recovery becomes possible.

With unclean election enabled:

```properties
unclean.leader.election.enable=true
```

Kafka can select an acceptable out-of-sync candidate when the applicable election path allows it, at the risk of data loss. An available candidate is still required; the setting cannot elect a broker that is down. Timing, automatic triggers, and recovery details depend on the deployed version and enabled features.

[kafka-reference:leader-election-safety-paths]

Do not equate every outside-ISR election with unclean promotion: a tracked safe ELR is a different case. Version-specific last-known-leader recovery can also affect the fallback path, so the simple ISR-or-unclean rule is not a complete implementation description.

## 4. What is a preferred leader?

The first replica in the assignment is the **preferred replica**, and thus the intended preferred leader when eligible:

```plaintext
Replicas: [3, 1, 2]
Preferred leader: 3
```

If Broker 3 fails and Broker 1 becomes leader, Broker 3 can later regain leadership after recovery and sufficient synchronization through a preferred-leader election.

```properties
auto.leader.rebalance.enable=true
```

This controller-side setting enables automatic balancing toward eligible preferred replicas. It does not promise immediate failback when a process restarts, and eligibility still matters. Administrators can also request preferred leader elections. The intended leadership distribution comes from the assignments; it is not a live CPU-based selection algorithm.

## 5. What happens internally after selection?

[kafka-reference:leader-epoch-propagation]

Conceptually, the controller records the changed leadership, the partition leader epoch advances, brokers learn the committed metadata, followers reconcile their logs, and clients discover the current leader before affected requests resume.

The leader epoch distinguishes generations of leadership and supports rejection/detection of stale leadership information and log reconciliation. It is not the record offset or the KRaft controller's election term. A leader epoch can also advance for some metadata transitions without changing the broker ID, so it is not simply a count of broker failures.

Successful leader election does not by itself guarantee that writes are allowed: acks=all and minimum ISR requirements must still be met. Leader changes also do not inherently reset consumer offsets or require a consumer-group rebalance.

## 6. Kafka 4.x: Eligible Leader Replicas

Kafka introduced ELR support in 4.0. Kafka's documentation states that it is enabled by default on **new clusters starting with 4.1**; do not infer that every upgraded cluster has the feature enabled.

ELR tracks certain replicas outside the current ISR that remain safe under the protocol's durability rules. In the Kafka 4.1 controller path, ISR candidates are used first; when the target ISR is empty, eligible unfenced ELR candidates can be considered. The protocol also has a last-known-leader recovery fallback with its own conditions.

An ordinary lagging replica is not automatically an ELR. Check the actual cluster feature level, partition metadata, and recovery rules rather than treating all outside-ISR replicas as interchangeable.

## 7. Interview-ready answer

The Kafka controller selects a new partition leader from available acceptable replicas, traditionally the ISR, with supported ELR recovery providing additional candidates. For an ordinary failed-leader replacement with several eligible ISR members, replica assignment order guides selection rather than CPU load, ISR list order, or a highest-offset contest.

The controller updates leadership metadata and the partition leader epoch; brokers and clients discover the change and recover affected requests. If no permitted candidate is available, the partition can remain offline; unclean promotion may restore availability at a data-loss risk.

Partition leader selection is a controller decision. KRaft controller-leader election is a separate Raft-based consensus process among controller voters.
