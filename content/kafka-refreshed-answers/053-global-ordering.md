# What happens if global ordering is required?

**Use a single partition when Kafka itself must provide one topic-wide append order.** All records then share one partition's offset sequence. This orders the stored log; it does not sort events by creation time or guarantee the order in which application work finishes.

Strict ordering across several partitions requires an additional application protocol. It is not a native cross-partition Kafka guarantee.

## 1. Multiple partitions have separate orders

[kafka-reference:ordering-multiple-partitions]

Each partition has its own sequence. There is no rule requiring M2 from one partition to be observed before M3 or M4 from another. Message labels, timestamps, or equal offset numbers in different partitions do not define a global order.

## 2. One partition gives one log order

Create a single-partition topic:

```bash
kafka-topics.sh --create \
  --topic ordered-events \
  --partitions 1 \
  --replication-factor 3 \
  --bootstrap-server localhost:9092
```

The command requires a reachable cluster with at least three suitable brokers and topic-creation permission. All records for this topic go to P0.

[kafka-reference:global-single-partition-pipeline]

The replication factor gives three replicas of that one log. It does not provide three independent write partitions. Replication supports recovery under appropriate durability and election settings; it does not eliminate every failure scenario.

For an existing multi-partition topic, Kafka does not support decreasing its partition count in place. Create a new single-partition topic and plan a coordinated migration, including the boundary between historical and new records. Adding partitions later would remove the single-log property for future writes.

## 3. Trade-offs

| Parameter | Single partition | Multiple partitions |
| - | - | - |
| Topic-wide log order | One append sequence by offset | Separate sequences; no native global order |
| Consumer assignment within a standard group | At most one member assigned this topic | Can assign different partitions to multiple members |
| Write throughput | One partition leader is the write path | Can distribute work across partition leaders |
| Horizontal scalability | Limited at the partition level | More partition-level scaling opportunities |
| Fault tolerance | Supported through configured replication | Supported through configured replication |
| Bottleneck risk | All traffic shares one partition | Load can spread, but skew and shared limits still matter |

Neither layout guarantees a particular throughput. One partition can batch efficiently, but more brokers or group members cannot split ownership of that one partition within a standard group. Different consumer groups can still read it independently.

## 4. Alternatives and their limits

| Approach | What it provides | Limitation |
| - | - | - |
| Global sequence numbers | An agreed application sequence across producers | Needs a reliable sequencer and rules for retries, failures, and missing positions |
| Consumer-side reordering | Buffers records and emits them in the agreed sequence | Needs completeness information, gap recovery, storage, and possibly long waits |
| Event-time watermarks | A policy for bounded lateness and result finalization in a processing engine | Does not supply a strict global order for arbitrarily late records |
| Key-based ordering | A partition sequence per related entity, such as account_id or order_id | Does not order unrelated entities globally |

[kafka-reference:global-application-sequence-buffer]

Application sequence numbers are not Kafka offsets across partitions. A strict reorderer cannot simply emit the smallest currently available number: an earlier record may still be in flight. It needs an agreed next position and a reliable way to establish that any gap is filled or intentionally resolved.

Buffering alone cannot guarantee both immediate progress and complete ordering under unbounded delay. A bounded-lateness policy accepts a different contract for sufficiently late data. Parallel preparation can still help, but publishing globally ordered effects retains a coordination point.

## 5. Preserve the order that actually matters

- **Define the requirement:** Is it Kafka append order, a source sequence, event time, or completion of business effects?
- **Coordinate writers if necessary:** Concurrent producers do not automatically produce chronological business order, even when all records reach P0.
- **Configure retries safely:** Idempotent production with compatible settings preserves a producer's partition sequence during automatic retries. It does not define an order across independent producers or prevent arbitrary application resubmissions.
- **Preserve downstream effects:** Serialize the required effects or use an ordered commit protocol. Parallel workers can finish out of order.
- **Handle recovery:** Replays can revisit earlier records; commit progress safely and make effects replay-safe when required. Ordering and exactly-once effects are separate guarantees.

The one-owner comparison concerns standard consumer groups. Share groups and manual assignment have different mechanisms and should not be treated as substitutes for ordered application processing.

## 6. Interview-ready answer

If the requirement is one Kafka topic-wide log order, use a single partition and send all of the topic's records there. It supplies one offset sequence but limits partition-level scalability and consumer assignment parallelism within a standard group.

This still does not guarantee chronological event-time order or ordered business effects. For strict order across multiple partitions, build application-level sequencing, buffering, and recovery coordination. Prefer per-entity key-based ordering when the business requirement allows it.
