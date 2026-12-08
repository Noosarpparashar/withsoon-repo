# Kafka messages are duplicated. Why?

**First locate the duplicate:** was the same logical event appended more than once, was one Kafka record replayed, or did the destination repeat a business effect? Retries, failures, rebalances, replay, CDC recovery, and incorrect transaction boundaries can cause different forms of duplication.

Many production pipelines deliberately use at-least-once processing and protect destination effects against replay. Kafka's delivery and exactly-once features have specific scopes; they do not make every application operation globally unique.

[kafka-reference:duplicate-record-identity]

## 1. Producer retries after a lost acknowledgement

A broker may accept a record but its acknowledgement may be lost. Without compatible idempotence, an automatic retry can append another copy.

[kafka-reference:duplicate-producer-retry]

```properties
enable.idempotence=true
acks=all
retries=2147483647
max.in.flight.requests.per.connection=5
delivery.timeout.ms=120000
```

Kafka's producer identity and sequence protocol recognizes supported retry attempts. Modern Java producers enable idempotence by default when no conflicting settings disable it. Explicitly enabling it with incompatible settings fails configuration validation rather than making the conflict safe. Verify the effective configuration and client version.

The maximum retries setting does not mean delivery waits forever: delivery.timeout.ms bounds delivery time. Idempotence protects retry-related appends under its protocol, not arbitrary application resubmissions or every producer restart. Handle completion errors and ambiguous outcomes deliberately.

## 2. A consumer crashes after the destination commits

Consider one retained input record at offset 100:

1. The consumer reads it and successfully commits a database write.
2. It crashes before saving Kafka resume position 101.
3. Recovery starts again from saved position 100.
4. A non-idempotent destination operation repeats.

Kafka still has one input record. The repeated effect is downstream.

```properties
enable.auto.commit=false
```

Commit safe progress after successful processing to avoid skipping failed work, but recognize the remaining failure window. Manual offset commits alone do not atomically coordinate an external database with Kafka. Use a destination-side idempotency or transactional deduplication protocol where repeated effects are unacceptable.

## 3. A rebalance replays completed but unsaved work

If A processed offsets 100–110 inclusive but saved **105 as the next offset to read**, progress covers 100–104. B can resume at 105 after reassignment, repeating 105–110: six records in this dense example.

[kafka-reference:duplicate-rebalance-replay]

Rebalances do not inevitably duplicate everything; the result depends on saved progress, ownership, in-flight work, and destination behavior. Tune polling and resource limits to the workload. During orderly revocation, save only safe contiguous completion while ownership permits; a crash or lost assignment may not allow a final commit. Stop or fence stale work and make destination effects replay-safe.

## 4. The application submits the same event again

These are two separate send operations, even with producer idempotence:

```java
producer.send(record);
producer.send(record);
```

Causes include duplicate API requests, application-level retries, overlapping jobs, restarts, and upstream redelivery. Assign a stable event_id once per logical event and preserve it through retries. Generating a fresh UUID on every retry defeats event-level deduplication.

Do not use customer_id or another entity ID as the event ID: legitimate later changes to that customer are different events. Kafka's message key provides routing affinity, not a uniqueness constraint. Scope identity to the intended business operation and validate that an event ID is not reused for conflicting payloads.

## 5. Replay and missing saved progress

The same retained data may be read again after an intentional offset reset, a new group with an earlier starting position, expired/missing offsets, or checkpoint loss. auto.offset.reset=earliest applies only when a reset is needed; it does not override valid committed progress.

Preserve durable progress and compatible checkpoints, control replay boundaries, and protect destination effects across the required replay horizon. Different consumer groups independently reading the same record is expected fan-out, not automatically a defect.

## 6. Kafka Connect or CDC source recovery

In an at-least-once CDC deployment, a connector can publish a database change, fail before saving source progress, and publish that change again during recovery. Connector/source positions and Kafka consumer offsets are different forms of progress.

Use exactly-once source support only when the connector, Kafka Connect runtime, deployment mode, and required configuration support it. It does not automatically protect arbitrary downstream systems. Derive stable CDC identity from the source and its documented change-position/sequence semantics; a table primary key alone would incorrectly collapse legitimate updates. Reconcile snapshots and streaming transitions as well as normal restarts.

## 7. Transaction isolation or an incomplete exactly-once boundary

```properties
isolation.level=read_committed
```

A read_uncommitted reader can observe open or aborted transactional output. If an aborted operation is retried, the reader may observe multiple representations of the logical work. read_committed filters aborted transactional output and respects the stable boundary, but does not deduplicate two separately committed transactions carrying the same event ID.

[kafka-reference:duplicate-transaction-boundary]

For supported Kafka-to-Kafka processing, atomically commit covered output records and the corresponding input offsets in the Kafka transaction, with correct transactional identities, ownership, recovery, and isolation. Do not treat read_committed alone, producer idempotence alone, or an external SQL transaction alone as an end-to-end guarantee.

## 8. Identify the root cause using identity and timing

Compare **cluster, topic lifecycle, partition, offset, event ID, consumer/business scope, and destination operation**. Offsets are local to a partition and can refer to unrelated records in another topic or cluster.

| Observation | Hypothesis to test, not a verdict |
| - | - |
| Same event ID and same full record identity | Reprocessing, duplicate logging, or a repeated destination action; different groups may be intentionally independent. |
| Same event ID at different offsets | Multiple appends of a logical event; inspect retries, application resends, CDC, and intentional routing. |
| Same event ID in different partitions | Multiple appends, explicit routing, key-mapping changes, or an ID collision. |
| Effects repeat after deployment | Rebalance, restart, lost state, or overlapping workers. |
| Effects repeat after network failures | Retry/acknowledgement ambiguity; check whether idempotence actually prevented extra appends. |
| Effects repeat after checkpoint deletion | Streaming replay or changed query identity. |
| Extra effects exist only at the destination | Sink retries or non-idempotent actions may be repeating a single input. |
| The same record is read by distinct groups | Expected independent consumption, unless those groups unintentionally repeat the same business operation. |

| Metric | What it contributes |
| - | - |
| record-retry-rate | Retry activity; retries do not prove duplicate appends when idempotence works. |
| record-error-rate | Producer delivery failures and ambiguous outcomes to inspect. |
| rebalance-total or protocol-specific equivalent | Ownership transitions to correlate with processing attempts. |
| commit-rate | Saved-progress activity, not proof of successful business effects. |
| commit-latency-avg and commit errors | Delayed or failed progress persistence. |
| records-lag-max | Client current-offset lag; compare committed and application completion separately. |

Keep an event-level audit trail. An increased metric after a deployment suggests where to inspect; it does not establish causation by itself.

## 9. Protect PostgreSQL rows and business effects

For an event table storing one row per globally scoped event ID:

```sql
CREATE TABLE processed_events (
    event_id VARCHAR(100) PRIMARY KEY,
    customer_id BIGINT,
    amount DECIMAL(12, 2)
);
```

```sql
INSERT INTO processed_events (event_id, customer_id, amount)
VALUES ('EVT-1001', 101, 5000)
ON CONFLICT (event_id) DO NOTHING;
```

This prevents additional rows for that key. It does not compare conflicting payloads or protect an unrelated balance update, inventory increment, email, or API call. Validate IDs and payload consistency, and investigate collisions rather than silently treating every conflict as a harmless retry.

[kafka-reference:duplicate-destination-replay]

For non-idempotent business mutations, use a unique marker such as (business_scope, event_id) and the mutation in **one database transaction**. Execute the mutation only if that transaction newly inserts the marker. Require the intended mutation to succeed; roll back the marker too if validation, target existence, or any required operation fails. Replaying an already accepted event must not execute the mutation again.

Putting an unconditional increment inside a transaction is insufficient: replaying the transaction can increment again. External effects need their own supported idempotency keys or an appropriate outbox/delivery protocol; a PostgreSQL commit does not include an arbitrary external API. Retain deduplication identity for the required replay horizon.

## 10. Spark Structured Streaming and lakehouse sinks

For a streaming DataFrame with validated non-null event_id and timestamp-typed event_time, Spark 3.5+ supports:

```python
# valid_stream contains validated rows.
# Invalid identities/timestamps were durably quarantined upstream.
deduplicated_df = (
    valid_stream
    .withWatermark("event_time", "30 minutes")
    .dropDuplicatesWithinWatermark(["event_id"])
)
```

Use a durable, query-specific checkpoint when starting the streaming write and preserve compatible query state. This transformation is not itself a sink transaction or a complete streaming application.

[kafka-reference:duplicate-streaming-scope]

Watermark deduplication bounds retained state. Configure the delay to cover timestamp differences among expected duplicate events. Once relevant state is evicted, permanent recognition of an old event ID is not guaranteed; excessively late input can instead be dropped. Neither outcome is a durable historical deduplication ledger, and watermark-dropped records are not automatically sent to a DLQ.

For Iceberg or another lakehouse destination, a suitable MERGE can be replay-safe only with stable keys and idempotent update semantics. Repeating an additive matched update is not idempotent merely because it uses MERGE. Resolve duplicate source matches appropriately, and use version/order checks where older replays must not overwrite newer state. Iceberg limits multiple source rows updating the same target row in one MERGE. Validate the actual sink commit and recovery integration.

## 11. Prevention by layer

| Layer | Mechanism and boundary |
| - | - |
| Upstream | Stable logical-event identity and duplicate-request handling |
| Producer | Idempotence for supported producer retries |
| Kafka transactions | Atomic covered Kafka output and input-offset progress |
| Consumer | Safe contiguous completion, ownership, and controlled progress |
| Connect/CDC | Reliable source progress; supported exactly-once source configuration where applicable |
| Spark | Durable checkpoint/state recovery and appropriately bounded event deduplication |
| PostgreSQL | Unique event rows or an atomic marker plus conditionally executed business mutation |
| Iceberg/lakehouse | Stable-key, replay-safe writes and compatible commit/recovery behavior |
| End to end | Every intended effect has an explicit replay-safe boundary and sufficient identity retention |

## Interview-ready answer

Kafka duplication can mean repeated appends of one logical event, reprocessing of the same record, or repeated destination effects. I compare full record identity, stable event ID, group/business scope, and sink evidence before choosing a remedy.

Producer idempotence handles supported automatic retries, not explicit resends. Consumer crashes, rebalances, CDC recovery, and intentional replay can repeat processing. I preserve progress, use Kafka transactions within their supported boundary, and protect external effects with destination-side idempotency or atomic conditional deduplication. Spark watermarks and MERGE operations are useful tools, but their scope and update semantics must be verified.
