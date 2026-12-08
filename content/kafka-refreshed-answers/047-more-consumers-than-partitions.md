# What happens when a consumer group has more consumers than partitions?

**Extra consumers can remain idle because a partition has at most one assigned owner within a standard consumer group at a time.** More members than partitions do not create more partition-level read parallelism for that topic.

This assumes a stable, balanced, group-managed subscription to a single topic. A member with no assignment for this topic may still have work from another subscribed topic.

## 1. Example: three partitions and five consumers

Consider the orders topic with three partitions and five members of group-1:

[kafka-reference:consumer-group-idle-spares]

| Consumer | Assigned partition | Status |
| - | - | - |
| C1 | P0 | Active / assigned |
| C2 | P1 | Active / assigned |
| C3 | P2 | Active / assigned |
| C4 | None | Idle / unassigned |
| C5 | None | Idle / unassigned |

Three consumers have assignments and two do not. “Active” describes ownership here, not CPU utilization or proof that records are currently arriving. Which consumer IDs receive the partitions depends on the assignor and group state.

## 2. What if an assigned consumer fails?

The group coordinator detects the lost member and the assignment is updated. A previously idle, eligible consumer can receive the failed member's partition.

[kafka-reference:consumer-idle-member-failover]

In this example, C2 fails and C4 later receives P1. After reassignment, C1, C3, and C4 have assignments, C5 remains idle, and C2 is no longer a live member of the group.

The replacement consumer resumes from the group's committed position for that partition when the position is valid and the required data is still available. If there is no valid starting offset, the applicable offset-reset policy determines what happens; reassignment cannot restore records already removed from Kafka.

Failure detection and handoff take time. The selected replacement, partition movement, and pause behavior depend on the protocol, assignor, subscriptions, and group conditions. Processing after the last successful commit can be replayed, so duplicates are possible.

Idle members can provide spare processing capacity, but they do not increase current partition-level parallelism. Surviving assigned members can also take additional partitions; recovery does not require an idle member to exist beforehand. Idle members still consume connections and group-management resources.

## 3. General rule

| Condition | Behavior in a balanced single-topic assignment |
| - | - |
| Consumers fewer than partitions | Some consumers own several partitions |
| Consumers equal to partitions | Each consumer can own one partition |
| Consumers greater than partitions | Extra consumers have no partition assignment for this topic |

For P partitions and C healthy, eligible consumers subscribed to the topic, in a settled balanced assignment:

```text
Assigned consumers = min(C, P)
Idle consumers = max(0, C - P)
```

Use the current eligible membership count after a failure, not the original count including the failed process. Multiple-topic subscriptions, uneven eligibility, and the configured assignor can change how work is distributed.

## 4. How do you increase useful parallelism?

With three partitions already assigned to three standard group members, adding two more members cannot create five independent partition owners. More partitions can raise that topic's assignment ceiling, provided the workload, broker resources, consumer resources, and downstream systems can use the additional capacity.

Plan partition increases around key distribution and ordering requirements. Additional partitions are not a universal fix for a hot key, slow sink, or other shared bottleneck. Creating a different consumer group causes independent consumption of the retained stream rather than splitting this group's existing workload.

These rules cover standard group-managed subscriptions. Share groups and manually assigned consumers use different mechanisms.

## 5. Interview-ready answer

If a standard consumer group has more members than a topic has partitions, the extra members remain unassigned for that topic. For example, three partitions and five consumers can give three assigned consumers and two idle consumers.

An idle member can receive a partition after another consumer fails, but handoff is not instantaneous and replay can repeat processing. More members than partitions do not increase current partition-level parallelism. To raise that ceiling, consider more partitions alongside the workload's capacity, key-routing, and ordering constraints.
