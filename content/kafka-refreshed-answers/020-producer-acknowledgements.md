# What do acks=0, acks=1, and acks=all mean?

The producer's `acks` setting controls **what broker acknowledgement is required before a send is considered complete**. It affects confirmation strength and interacts with latency, throughput, replication, retries, and idempotence.

It is not a count of downstream consumers that processed the record, and it does not by itself specify an fsync policy or end-to-end exactly-once behavior.

## 1. acks=0: no broker acknowledgement

The producer sends without waiting for a broker acknowledgement. The broker may append and replicate the record, but the client has no response confirming that happened.

| Characteristic | Meaning |
| - | - |
| Acknowledgement wait | None from the broker |
| Latency implication | Avoids the broker-acknowledgement wait; not a guarantee of lowest end-to-end latency |
| Throughput | Workload and bottleneck dependent |
| Durability confirmation | No broker storage confirmation |
| Failure risk | A completed local send can still be lost before broker storage |
| Idempotent Java producer | Not compatible with enabled idempotence |

If the leader fails before receiving or appending a record, the application may never get a broker error for that record. Local serialization, buffering, or connection errors can still occur; no acknowledgement does not mean no possible client failure.

For an application deliberately accepting this delivery uncertainty, an illustrative Java producer fragment is:

```properties
acks=0
enable.idempotence=false
```

Replication can still happen with `acks=0`. The mode changes producer confirmation, not the topic's replication factor. Java delivery metadata does not confirm a broker-assigned offset; its offset is `-1` in this mode.

## 2. acks=1: leader acknowledgement

The producer waits for the partition leader to acknowledge its local append, without waiting for full follower replication.

| Characteristic | Meaning |
| - | - |
| Acknowledgement wait | Leader append |
| Latency implication | No required follower-replication wait; actual request latency varies |
| Throughput | Workload dependent; not inherently a fixed rate |
| Durability confirmation | At least the leader append was acknowledged |
| Failure risk | Leader loss before safe replication can lose an acknowledged record |
| Follower-copy confirmation | Not required |
| Idempotent Java producer | Not compatible with enabled idempotence |

For example, Broker 1 can append record A, acknowledge it, and fail before either follower copies A. If another replica becomes leader without A, the producer's earlier acknowledgement does not preserve that record. The exact failure outcome depends on available copies and election rules.

```properties
acks=1
enable.idempotence=false
```

Use this only when its leader-only confirmation matches the application's delivery requirements. Disabling idempotence can also expose duplicate or ordering problems on retries, depending on other settings.

## 3. acks=all: current ISR replication requirements

`acks=all`, also written `acks=-1`, waits for the current in-sync replica requirements to be satisfied, subject to `min.insync.replicas`. The leader counts as an ISR member.

| Characteristic | Meaning |
| - | - |
| Acknowledgement wait | Current ISR replication requirements |
| Latency implication | Includes the required replication wait; not a universal latency ranking under all loads |
| Throughput | Can remain high with appropriate batching and capacity |
| Durability confirmation | Strongest of these acknowledgement options, with suitable replica configuration |
| Failure risk | Reduced replication-related exposure, not a zero-loss guarantee |
| Leader/ISR confirmation | Yes, for a successful acknowledged write |
| Idempotent Java producer | Compatible with the other required settings |

```properties
acks=all
enable.idempotence=true
```

This is a common starting point for events requiring replicated-write confirmation. It still requires suitable replication, failure-domain design, error handling, and recovery behavior. Compatible Java idempotence settings include positive retries and at most five in-flight requests per connection.

## 4. Does all mean every assigned replica?

No. It refers to **current ISR requirements, rather than every assigned replica**. Nor does it mean acknowledgement from exactly the configured minimum.

For RF3 with minimum ISR 2:

[kafka-reference:acks-current-isr-scenarios]

With ISR size three, all three current members must satisfy replication requirements. With two, both must do so. With only one, an `acks=all` write cannot satisfy minimum ISR two.

Kafka may report `NotEnoughReplicasException` or `NotEnoughReplicasAfterAppendException`, depending on when the condition fails. An error after append also shows why a failed send is not proof that no copy was written; retry/idempotence handling matters.

These are stable-state illustrations. ISR and leadership can change during a request. Modern Eligible Leader Replica rules can also affect safe recovery eligibility; they do not turn acks=all into a promise of acknowledgement from every assigned copy.

## 5. Interactive acknowledgement simulator

[kafka-reference:acks-isr-simulator]

The default has RF3, minimum ISR two, current ISR two, and `acks=all`: success confirms the current two copies. Increase ISR to three while keeping the minimum at two, and success requires the current three.

Reduce ISR to one: `acks=all` is rejected under the modeled conditions. Switching to `acks=1` changes the confirmation to a leader append; switching to `acks=0` removes broker confirmation. Neither setting silently acquires a replicated-write guarantee from the minimum-ISR configuration.

The model assumes an available leader and stable membership with no other errors. It does not simulate lag history, transaction visibility, ELR history, or loss probabilities. Below-minimum visibility rules can still affect new records even when an acks=0/1 producer does not require an ISR acknowledgement.

## 6. Comparison

| Feature | acks=0 | acks=1 | acks=all |
| - | - | - | - |
| Waits for leader acknowledgement | No | Yes | Yes |
| Requires current ISR replication | No | No | Yes, subject to minimum ISR |
| Acknowledgement latency | No broker-response wait | Leader-response wait | Replication-response wait; actual latency varies |
| Confirmation strength | No broker confirmation | Leader append | Current ISR requirements |
| Loss exposure | Unconfirmed delivery | Leader-only exposure | Depends on replica/ISR/election configuration |
| Broker-write confirmation | No | Leader only | Successful ISR-based acknowledgement |
| Idempotence compatibility | No | No | Yes, with compatible settings |
| Use for critical delivery requirements | Requires accepting unconfirmed delivery | Requires accepting leader-only confirmation | Common starting point with suitable replication and recovery |

[kafka-reference:acks-assurance-comparison]

These are confirmation semantics, not numerical risk probabilities. In particular, `acks=all` with only the leader in ISR and minimum ISR one can confirm just one copy.

## 7. Example reliability configuration

An illustrative Java producer configuration is:

```properties
acks=all
enable.idempotence=true
retries=2147483647
max.in.flight.requests.per.connection=5
delivery.timeout.ms=120000
```

The large retry count does not imply retrying indefinitely; delivery timing and non-retriable errors can terminate a send sooner. Choose timeouts for the application's requirements and keep `delivery.timeout.ms` compatible with request timeout and linger. This is not a complete producer configuration or a universal tuning prescription.

For a new illustrative topic with three eligible brokers:

```bash
kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --create \
  --topic orders \
  --partitions 3 \
  --replication-factor 3 \
  --config min.insync.replicas=2 \
  --config unclean.leader.election.enable=false
```

RF is a creation flag, not an ordinary `replication.factor=3` topic property. Existing-topic replica-count changes use reassignment. The command and configurations have not been executed against Kafka.

RF3/minimum ISR two can continue admitting acks=all writes after one replica loss when the surviving copies are in sync, an eligible leader is available, and controller/network conditions allow recovery. This does not cover every failure combination or guarantee zero interruption.

Idempotence prevents duplicate appends from compatible producer retries. It does not identify arbitrary duplicate business events or replace application-level replay protection. Transactions and correctly designed destinations can add guarantees for appropriate workflows, but no acks setting alone provides end-to-end exactly-once effects.

## 8. Interview follow-ups

| Question | Answer |
| - | - |
| Is acks=all always slower than acks=1? | It requires more confirmation, but observed latency and throughput depend on load, batching, resources, and failures. |
| Can acks=all lose data? | Yes, with inadequate replication or failure/recovery conditions outside its guarantees. |
| Does it guarantee exactly-once processing? | No; application replay, transactions where applicable, and sink behavior still matter. |
| Does acknowledgement require fsync on each replica? | No; append/replication acknowledgement is not an individual-record fsync guarantee. |
| Can acks=all succeed with one ISR member? | Yes, when that member is the leader and minimum ISR is one. |
| Can replication happen with acks=0? | Yes; follower replication is independent of waiting for producer acknowledgements. |
| What is the default? | Modern Java producer documentation lists all; Kafka 3.0 introduced the stronger default configuration. Check the actual client/version and overrides. |

## Interview-ready answer

`acks=0` does not wait for broker confirmation. `acks=1` waits for the leader to acknowledge its append. `acks=all` waits for current ISR replication requirements, subject to minimum ISR; the leader is included in that set.

All does not mean every assigned copy or exactly the minimum. RF determines assigned copies, ISR tracks synchronized membership, minimum ISR gates the replicated-write requirement, and acks selects the producer's confirmation policy. Use suitable replication, idempotence, and recovery for the required durability; acknowledgements alone do not prove fsync, consumer processing, or exactly-once business effects.
