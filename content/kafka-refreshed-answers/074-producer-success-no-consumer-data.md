# A producer reports success, but the consumer sees no data. Why?

**Producer success does not establish consumer receipt or successful business processing.** First determine what “success” means, then trace the same cluster, topic, partition, offset, and event identity through visibility, consumer progress, deserialization, and the sink.

[kafka-reference:missing-record-guarantee-stages]

## 1. Common reasons

| Reason | What to investigate |
| - | - |
| Wrong topic | Producer metadata differs from the consumer subscription. |
| Wrong cluster | Clients reach different clusters or environments; compare cluster identity, not just bootstrap hostnames. |
| Saved offset is past the record | Normal forward consumption resumes after the target record. |
| New group starts at latest | A group without valid saved progress starts at the end and misses earlier retained records. |
| Another member owns the partition | A standard consumer group distributes assignments; this instance may not receive that partition's data. |
| No assignment | The consumer is idle, joining, rebalancing, or subscribed incorrectly. |
| Open or aborted transaction | read_committed hides open transactional output and filters aborted output. |
| Replication visibility | A leader-only acknowledgement need not mean a record is already available at the consumer's readable boundary. |
| Consumer lag | Processing or fetch progress is behind; inspect actual position as well as committed progress. |
| Deserialization | Schema, Schema Registry, bytes, or client deserializers do not agree. |
| Retention or compaction | The original record is no longer retained, or the topic was deleted and recreated. |
| Security or connectivity | Authentication, topic/group authorization, advertised broker addresses, or network paths fail. |
| Application or sink behavior | A filter, paused partition, failed handler, premature commit, DLQ route, or sink failure hides the effect. |
| Only local send success | send() returned or acks=0 completed without confirming broker receipt. |

## 2. Check the starting offset

A committed offset is normally the **next position to resume from**, not the offset of the last successfully processed record. If the target is offset 5 but the group resumes at 8, ordinary forward consumption will not return offset 5.

[kafka-reference:missing-record-offset-explorer]

For a consumer without a valid committed offset, auto.offset.reset=latest starts at the applicable end boundary. If messages were published before that starting position was determined, it can skip them. For read_committed, an open transaction can make the stable end differ from the replicated log end.

An earliest policy starts at the earliest retained readable data when a reset is needed:

```properties
auto.offset.reset=earliest
```

**Changing auto.offset.reset does not override a valid committed offset.** Explicit seek or offset-reset operations have different effects. Investigate before changing production progress; a reset can replay effects or skip work. For Spark Structured Streaming, inspect the query's checkpoint and source offsets instead of assuming Kafka group commits control recovery.

## 3. Confirm broker delivery rather than an optimistic log

This Java fragment logs before asynchronous delivery has been confirmed:

```java
producer.send(record);
System.out.println("Submitted to producer; delivery is not confirmed yet");
```

Inspect completion metadata and errors:

```java
producer.send(record, (metadata, exception) -> {
    if (exception != null) {
        exception.printStackTrace();
        return;
    }
    System.out.printf(
        "topic=%s partition=%d offset=%d%n",
        metadata.topic(), metadata.partition(), metadata.offset()
    );
});
```

Also handle synchronous send failures, such as serialization errors. Keep the producer alive long enough to complete delivery and close it correctly. A callback is evidence under the configured acknowledgement mode; it is not a sink-success receipt.

| Setting | What successful completion establishes |
| - | - |
| acks=0 | No broker acknowledgement; returned offset is -1, so it cannot locate a confirmed stored record. |
| acks=1 | The leader accepted the append without waiting for all followers; failure before replication can lose it. |
| acks=all | The current ISR acknowledged under the effective durability rules; still no application-processing guarantee. |

For a durable baseline, verify producer settings such as:

```properties
acks=all
enable.idempotence=true
```

Also inspect the topic's actual replication assignment and effective min.insync.replicas, for example RF3 and minimum ISR 2 with appropriate failure-domain placement. RF is set through topic creation or replica assignment; it is not a dynamic topic property named replication.factor. Acknowledgement is not necessarily an fsync on every replica, indefinite retention, or a completed Kafka transaction.

## 4. Check transactional visibility

A transactional send can receive a successful broker acknowledgement while its transaction remains open. The transaction must commit successfully before read_committed consumers can return that transactional output.

```java
producer.initTransactions();
producer.beginTransaction();
producer.send(record).get(); // Delivery completed; transaction is still open.
// Complete the intended transaction, with appropriate error handling.
producer.commitTransaction();
```

This fragment assumes a properly configured transactional producer. Production code must handle failures, aborts, and fatal transaction errors according to the client API. Inspect transaction outcomes; do not blindly commit an unfamiliar producer's transaction to make a diagnostic reader see data.

```properties
isolation.level=read_committed
```

[kafka-reference:missing-record-transaction-visibility]

An open transaction can hold back later records in the same partition too, including later nontransactional records. Aborting excludes the transaction's records for read_committed readers while allowing later readable records to progress once the boundary advances. read_uncommitted can expose open or aborted transactional data, so its output does not prove transaction commit.

## 5. Troubleshoot from exact evidence

### Step 1: Capture producer metadata and identity

```text
cluster: expected production cluster identity
topic: orders
partition: 3
offset: 15025
exception: none
acknowledgements: all
```

Correlate the event ID and timestamp with that metadata and the producer's effective configuration. Check the resolved cluster and topic lifecycle on both sides. Different bootstrap addresses can reach the same cluster, and similar names can reach different ones.

### Step 2: Describe the topic

```bash
kafka-topics.sh \
  --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe --topic orders
```

Check topic identity, leaders, replicas, and ISR. Use the installed distribution's help for exact CLI options. The diagnostic properties file supplies appropriate client security settings without embedding credentials in command text.

### Step 3: Request the target offset independently

Use manual partition selection, disable auto-commit, and match the application's isolation. Do not attach a diagnostic reader to the production consumer group.

```bash
kafka-console-consumer.sh \
  --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --command-property enable.auto.commit=false \
  --command-property auto.offset.reset=none \
  --isolation-level read_committed \
  --topic orders --partition 3 --offset 15025 \
  --max-messages 1 --timeout-ms 10000 \
  --formatter-property print.offset=true \
  --formatter-property print.partition=true \
  --formatter-property print.value=false
```

These are modern CLI option names. Older distributions may use consumer.config, consumer-property, or property forms; check --help. Use a diagnostic file without group.id for this manual-partition console command, and do not include a --group option. No offset reset is executed by this example.

**Verify the returned partition and offset equal 3 and 15025.** A fetch from a missing offset can return the next available readable record after a gap. One returned record is not proof that the requested record exists. Match event identity through controlled payload/header inspection or application logs as needed; the example intentionally prints metadata without the business value.

| Observation | Interpretation |
| - | - |
| Returned offset is exactly 15025 | The retained record is readable under this reader's identity and isolation at this time. |
| Returned offset is greater than 15025 | The requested offset was not returned; investigate gaps, compaction, aborted transactions, and identity. |
| No record before timeout | Inconclusive: visibility, retention, access, connectivity, and progress all need investigation. |
| Offset-out-of-range or other error | Inspect log bounds and the actual error; reset=none avoids silently selecting another start. |

To test an open-transaction hypothesis, a separately authorized diagnostic read_uncommitted read can compare visibility. Label its output accordingly; do not treat it as committed business data or change production isolation as a shortcut.

### Step 4: Inspect group progress

```bash
kafka-consumer-groups.sh \
  --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe --group order-consumer
```

| Partition | Committed next offset | Reported end offset | Offset difference |
| - | - | - | - |
| 0 | 10000 | 10000 | 0 |
| 1 | 12000 | 12000 | 0 |
| 2 | 8000 | 8000 | 0 |
| 3 | 14000 | 16000 | 2000 |

For P3, committed progress is behind target 15025. **This does not prove the live consumer has not fetched or processed it.** In-memory position and completed work may be ahead of the last commit. Conversely, a premature commit can be ahead of work that never succeeded. Check application-level acknowledgements and sink effects.

The difference 2000 is an offset-distance measure, not necessarily 2000 deliverable records. Compaction, transaction/control records, isolation, and offset gaps matter. Compare consistent end boundaries and timestamps when interpreting lag.

### Step 5: Inspect ownership

```bash
kafka-consumer-groups.sh \
  --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe --group order-consumer --members --verbose
```

Confirm which standard-group member owns P3 and whether the expected instance has any assignment. A different member may correctly be processing the record. This command and committed-offset analysis do not substitute for Spark checkpoint inspection or describe every share-group/manual-assignment model.

### Step 6: Trace application processing

Inspect deserializer and Schema Registry exceptions, authentication and authorization, fetch/network failures, rebalances, max.poll.interval.ms violations, paused partitions, filters, validation, DLQ routes, premature commits, and sink retries or failures. Trace the same event ID from poll to the business effect.

## 6. Evidence-driven troubleshooting explorer

[kafka-reference:missing-record-diagnostic-explorer]

Choose what you have actually observed. Each branch suggests the next check; it does not diagnose or modify a live Kafka cluster. Preserve evidence before changing offsets, groups, or transaction settings.

## 7. Monitoring

| Layer | Useful evidence |
| - | - |
| Producer | Callback errors and metadata; record-error-rate, record-send-rate, record-retry-rate |
| Broker | MessagesInPerSec, BytesInPerSec, ISR/replication health, readable log boundaries |
| Consumer | records-lag-max, records-consumed-rate, fetch-rate, current position, deserialization errors |
| Group | Committed next offsets, assignment, member identity, rebalances |
| Application | Successful processing, filters, failed records, DLQ routing, sink commits and failures |

Metrics locate a stage; matching record identity and destination evidence establish what happened to a particular event.

## 8. Interview-ready answer

A producer acknowledgement confirms only the delivery condition configured for that producer. I first inspect completion metadata and errors, then verify cluster, topic, partition, offset, and event identity. I use an independent reader with matching isolation and check the actual returned offset, because a missing offset can lead to a later record.

If the record is readable, I investigate group ownership, saved and in-memory offsets, lag, deserialization, filters, and sink processing. I also check open or aborted transactions and retention. I avoid resetting production offsets until the root cause and replay effects are understood.

**The distinct questions are: was it submitted, acknowledged, readable, fetched, and successfully applied to the business destination?** Each requires its own evidence.
