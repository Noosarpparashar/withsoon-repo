# What delivery semantics does Kafka support?

Kafka supports **at-most-once, at-least-once, and exactly-once semantics**, depending on how publication, processing, output writes, and recovery are coordinated. These guarantees apply to a defined processing path; no single producer setting guarantees every downstream business effect.

| Semantics | Skipped or lost work possible? | Duplicate committed effects possible? |
| - | - | - |
| At-most-once | Yes | Avoided by that delivery strategy; upstream duplicate events are a separate issue |
| At-least-once | No, under the required durability, retention, and recovery assumptions | Yes |
| Exactly-once | No, within the supported guarantee scope and assumptions | Prevented within that scope; internal processing can still repeat |

[kafka-reference:offset-delivery-semantics]

## 1. At-most-once delivery

A record's intended work is performed once or skipped. In a consumer implementation that saves progress before processing:

1. Read record 100.
2. Successfully commit restart position 101.
3. Crash before processing record 100.
4. Restart from 101; record 100 is skipped unless explicitly replayed.

This prevents replay caused by that consumer failure, but it does not eliminate duplicate business events already present in the input.

**Configuration and implementation:** Commit offsets before processing if this loss trade-off is intended. Producer-side publication and consumer-side processing are separate guarantees. Disabling producer retries can avoid non-idempotent retry duplicates at the cost of more publication failures; idempotent producers can instead retry without duplicating the same send. Disabling retries is not required to implement the consumer sequence above.

acks=0 accepts unconfirmed producer delivery and can lose messages, but it is not a requirement for at-most-once consumption. Acknowledged publication can still feed a consumer that skips work after an early commit.

**Possible use cases:** Non-critical telemetry, sampled metrics, or disposable clickstream data where skipped work is explicitly acceptable. Logs and analytics that require completeness need stronger guarantees.

## 2. At-least-once delivery

Every successfully published, retained input is eventually processed at least once when recovery and retries succeed. Repeated processing and output effects are possible.

1. Read record 100.
2. Successfully write its result to a database.
3. Crash before committing restart position 101.
4. Restart from the previous saved position and read 100 again.
5. The database write may repeat.

**Illustrative producer settings:**

```properties
acks=all
retries=2147483647
enable.idempotence=true
```

Idempotence protects compatible producer retries; it does not make this consume-and-write sequence exactly-once. The large retry count is not an infinite delivery guarantee: delivery.timeout.ms and fatal errors still bound or terminate a send. Modern clients generally recommend controlling delivery time rather than manually tuning retries.

acks=all must be paired with appropriate replication, minimum in-sync replica settings, and send-error handling. Source retention must also cover the recovery period.

**Illustrative consumer setting:**

```properties
enable.auto.commit=false
```

Commit only safe positions after successful processing. Disabling automatic commits alone is insufficient: never save progress past unfinished work, and handle commit failures and assignment changes.

**Common uses:** ETL, CDC, application events, and data-lake ingestion. Use stable event identity, replay-safe upserts, deduplication, or suitable uniqueness constraints when duplicate effects matter. An upsert that increments a balance is not automatically idempotent.

## 3. Exactly-once semantics (EOS)

Exactly-once means each intended input contributes its committed output effect once within the supported scope. Failed attempts may execute application logic again; the guarantee concerns the observable committed result.

For Kafka-to-Kafka consume-transform-produce processing, combine:

- An idempotent transactional producer.
- A transaction containing output records and the corresponding consumed offsets.
- Consumers using read_committed when they must not observe uncommitted or aborted transactional output.
- Correct transaction recovery, ownership/fencing, source retention, and durability settings.

[kafka-reference:delivery-transaction-boundary]

If the transaction aborts, its staged output is not exposed to read_committed consumers and its input offsets do not advance. Recovery can replay the input. If the transaction commits, both output and saved progress take effect within Kafka.

**Producer settings:**

```properties
enable.idempotence=true
acks=all
transactional.id=orders-transformer-0
```

Use a transactional.id that is unique among concurrently active producer instances and stable for the logical producer across recovery. Reusing it incorrectly can fence another producer. Idempotence alone does not deduplicate arbitrary application resends or include external database writes.

**Consumer settings:**

```properties
isolation.level=read_committed
enable.auto.commit=false
```

**Java transaction API sketch:**

```java
// Initialize once before transactional processing begins.
producer.initTransactions();

// records is a polled batch; every input below is handled successfully.
producer.beginTransaction();
for (ConsumerRecord<String, String> record : records) {
    producer.send(transformToOutputRecord(record));
}

// Modern Java client: next positions plus leader-epoch metadata.
producer.sendOffsetsToTransaction(
    records.nextOffsets(),
    consumer.groupMetadata()
);
producer.commitTransaction();
```

This illustrates the successful path, not a complete recovery loop. Handle abortable and fatal errors according to the API. After an abort, restore the appropriate input positions or restart safely; do not simply poll ahead and skip that batch. Do not issue a separate ordinary offset commit for the same transactional work. Fenced producers must stop, and ambiguous commit outcomes require the documented recovery behavior.

For Kafka Streams, the framework manages the supported Kafka input, state, and output coordination when configured with:

```properties
processing.guarantee=exactly_once_v2
```

This setting does not include arbitrary REST calls, emails, or external database mutations made by application code.

[kafka-reference:delivery-failure-simulator]

**Use cases:** Critical Kafka processing where duplicate committed output matters, including payment events and inventory streams. Actual transfers, charges, and external inventory mutations still need their own appropriate transactional and replay protection.

## 4. Does Kafka guarantee exactly-once delivery to external systems?

**Not automatically.** Kafka transactions do not atomically commit arbitrary changes outside Kafka.

[kafka-reference:delivery-external-boundary]

| Destination or framework | Required coordination approach |
| - | - |
| Kafka output topics | Transactional output plus consumed offsets, with appropriate downstream isolation |
| PostgreSQL | Replay-safe writes/deduplication, or atomic output and externally stored progress with correct recovery |
| Apache Iceberg | A compatible connector or sink commit/replay protocol; table atomicity alone is insufficient |
| Cassandra | Idempotent operations or application deduplication with appropriate consistency |
| REST API | A server-enforced idempotency key or equivalent replay-safe contract |
| Spark Structured Streaming | Durable checkpoints together with a sink that provides the required replay-safe behavior |

Spark Structured Streaming is a processing framework, rather than a destination database. It normally restores Kafka progress through its checkpoint instead of Kafka consumer-group commits. Its Kafka sink has at-least-once write semantics, so checkpoints do not by themselves prevent duplicate Kafka output.

For example, if a PostgreSQL write succeeds and the consumer crashes before saving Kafka progress, that input may replay. The destination must prevent duplicate effects. Transactional offset storage in the database also requires recovery to read those positions and respect partition ownership; merely inserting an offset column is insufficient.

## 5. Comparison

| Feature | At-most-once | At-least-once | Exactly-once within supported scope |
| - | - | - | - |
| Progress coordination | Save before processing in the illustrated consumer design | Save after successful processing | Commit output and progress together or use an equivalent replay-safe protocol |
| Skipped/lost work | Possible | Avoided under durability, retention, and recovery assumptions | Avoided within the guarantee's assumptions |
| Duplicate effects | Consumer replay avoided by this strategy | Possible | Prevented for covered committed effects |
| Performance overhead | Often less recovery coordination | Commit and replay costs depend on implementation | Transaction coordination can add cost; benchmark the workload |
| Implementation complexity | Simple sequence, explicit loss trade-off | Requires correct progress and replay handling | More coordination; frameworks can manage part of it |

Exactly-once does not mean zero retries, zero duplicate input events, or universal deduplication by business key. A duplicate published as a new input record can legitimately be processed as new work unless the application deduplicates it.

## Interview-ready answer

Kafka supports at-most-once, at-least-once, and exactly-once semantics. Saving consumer progress before processing can skip work after failure; saving it after processing can replay completed effects. Kafka-to-Kafka exactly-once processing uses transactions to coordinate output records and consumed offsets, with the required consumer isolation and recovery behavior.

These guarantees have a scope. External systems need suitable idempotency, deduplication, or atomic output/progress coordination. For many data-engineering pipelines, at-least-once processing with replay-safe writes is a practical design; choose the guarantee according to the consequences of skipped or repeated work.
