# What is a Kafka offset?

A Kafka offset is a numerical **logical position assigned to a record within a partition**. Offsets increase as records are appended, but the records a consumer sees need not have consecutive offsets.

Consumers use offsets to track progress, resume after failures, and replay retained records. Offsets are partition-local, not unique across an entire topic, and are not physical byte addresses.

## 1. How do Kafka offsets work?

Each partition of the orders topic has an independent offset sequence:

| Topic | Partition | Offset | Message |
| - | - | - | - |
| orders | 0 | 0 | Order A |
| orders | 0 | 1 | Order B |
| orders | 0 | 2 | Order C |
| orders | 1 | 0 | Order D |
| orders | 1 | 1 | Order E |
| orders | 2 | 0 | Order F |

**Topic + partition + offset** identifies a record within a Kafka cluster and topic lifecycle. For example, orders / partition 0 / offset 1025 identifies one position. Another cluster, or a deleted and recreated topic, needs additional identity information.

## 2. Who assigns Kafka offsets?

The broker hosting the partition leader assigns offsets when appending records. Producers supply the topic, key, and value; they do not choose record offsets.

[kafka-reference:offset-assignment-lifecycle]

Replicas preserve the offsets of corresponding records. Retention, compaction, and consumer-group rebalancing do not renumber surviving records. This describes normal log operation; truncation after unsafe recovery is a separate failure case.

## 3. Different offset-related concepts

| Concept | Meaning |
| - | - |
| Log start offset | Earliest retained position in the partition log; a record need not exist at every position |
| Log end offset (LEO) | Next append position in a particular replica's local log |
| High watermark (HW) | Exclusive boundary of replication-committed data; ordinary consumers cannot read the unreplicated tail |
| Consumer position | Next position for consumption; advances as poll returns records, independently of application processing completion |
| Committed offset | Group's saved restart position for a topic-partition |
| Last stable offset (LSO) | Transactional visibility boundary, bounded by HW and the earliest open transaction |

Use **LSO for last stable offset** here; spelling out log start offset avoids an ambiguous abbreviation. Replication-committed data and consumer-committed progress are different concepts.

[kafka-reference:offset-progress-boundaries]

In this example, log start = 100, committed position = 104, consumer position = 106, HW = 108, and leader LEO = 110:

- 100–103 precede the committed restart position. They count as completed business work only if the application committed correctly.
- 104–105 have been returned to the application, but their consumption progress is uncommitted. They may still be processing.
- 106–107 are replication-committed and available under read_uncommitted isolation.
- 108–109 are in the leader's unreplicated tail and are not yet normally consumable.
- 110 is the next append position, not an existing record in this example.

For read_committed consumption, an open transaction can hold the last stable offset below HW. Aborted records and transaction markers are not delivered as ordinary application records. KafkaConsumer.endOffsets() reports HW for read_uncommitted and LSO for read_committed, rather than always reporting the leader's physical LEO.

## 4. What is a committed offset?

A committed offset saves **where to resume**, conventionally the next position after successfully completed work, rather than the last processed record's offset.

If offsets 100 through 104 were successfully processed in a contiguous example, commit 105. A replacement consumer can resume from 105, provided that commit and the required data remain available.

Kafka normally stores group commits in the internal compacted topic **__consumer_offsets**. Conceptually:

| Consumer group | Topic | Partition | Committed offset |
| - | - | - | - |
| analytics-group | orders | 0 | 105 |
| analytics-group | orders | 1 | 250 |
| billing-group | orders | 0 | 80 |
| billing-group | orders | 1 | 190 |

A commit is not proof that a database write or another external business operation succeeded. Some frameworks also manage progress externally: Spark Structured Streaming uses its checkpoint rather than Kafka group commits for query recovery.

## 5. Do different consumer groups have different offsets?

Yes. Groups maintain independent committed positions for each topic-partition. They read the same retained partition data; Kafka does not create one extra copy of each message per group.

[kafka-reference:offset-independent-group-progress]

The diagram assumes fully replicated, contiguous, nontransactional data ending at position 1,000. Its lag values are offset distances, not a general guarantee about message counts.

## 6. What is consumer lag?

Lag measures the distance between an end boundary and a group's committed position or a consumer's current position. Name both endpoints when reporting it.

**Committed offset lag = chosen end offset − committed offset**

| Parameter | Value |
| - | - |
| End offset | 10,000 |
| Committed offset | 7,500 |
| Committed offset lag | 2,500 |

Operational tools may report log-end-based group lag; a consumer API's end boundary can instead reflect HW or transactional visibility. Compare compatible boundaries, isolation levels, and observation times.

[kafka-reference:offset-lag-simulator]

Compaction, aborted transactions, control records, and other gaps mean offset distance is not necessarily the exact count of pending application messages. Consumer position lag also excludes records already returned but not yet successfully processed.

## 7. Automatic versus manual offset commits

Automatic commits are controlled by the consumer client:

```properties
enable.auto.commit=true
auto.commit.interval.ms=5000
```

The client periodically saves consumption progress as part of its operation; this is not an acknowledgement of completed business work. Polling and processing coordination matter, particularly with asynchronous workers.

For manual commits:

```properties
enable.auto.commit=false
```

A simplified synchronous Java loop commits only after all returned records have been processed successfully:

```java
// consumer is configured with enable.auto.commit=false.
// processRecord must finish successfully before returning.
while (true) {
    ConsumerRecords<String, String> records =
        consumer.poll(Duration.ofMillis(1000));

    for (ConsumerRecord<String, String> record : records) {
        processRecord(record);
    }

    consumer.commitSync();
}
```

This sketch omits setup, shutdown, and error/rebalance handling. It is unsuitable unchanged for asynchronous processing: track the completed position of each partition and commit only safe progress. Commit failures and repeated external effects still need handling.

| Feature | Automatic commit | Manual commit |
| - | - | - |
| Offset control | Consumer client | Application |
| Implementation | Simpler | More coordination |
| Processing coordination | Depends on poll/processing discipline | Explicitly controllable |
| Skipped work risk | Possible if committed ahead of completion | Possible with an unsafe commit strategy |
| Repeated processing | Possible | Possible |
| Critical ETL | Requires careful coordination | Often useful when correctly implemented |

commitAsync() is another manual option, with different completion and error-handling considerations. Neither API makes external writes atomic with offset commits.

## 8. How do offsets affect delivery semantics?

Commit timing is one part of the guarantee; source retention, processing, and destination behavior must also support it.

[kafka-reference:offset-delivery-semantics]

| Delivery semantics | Loss or skipped work | Repeated processing/effects |
| - | - | - |
| At-most-once | Possible when committing before processing | This strategy avoids replay after that commit |
| At-least-once | Avoided under the required durability and recovery assumptions | Processing may repeat before a successful commit |
| Exactly-once | Avoided within the guarantee's defined scope | Replay may execute internally, while committed output effects are protected |

Kafka-to-Kafka transactional processing can commit produced records and consumed offsets together, with consumers using the required transactional isolation. This does not automatically cover PostgreSQL, object storage, or arbitrary API calls. External destinations need an appropriate idempotency or atomic deduplication/commit mechanism.

## 9. What is auto.offset.reset?

It selects a starting policy when a partition has no usable saved position or that position is out of range, for example after retention.

```properties
auto.offset.reset=earliest
```

| Policy | Behavior |
| - | - |
| earliest | Resume at the earliest available position |
| latest | Start at the current end and skip the existing backlog |
| none | Fail instead of automatically selecting a position |
| by_duration:duration | Version-dependent option; select using an ISO-8601 duration relative to the current timestamp, supported in Kafka 4.1 |

For example, by_duration:PT1H requests a timestamp-relative reset policy. **earliest does not replay everything on every restart:** a valid committed position normally takes precedence. An explicit seek can also override the current consumer position.

## 10. Can offsets be reset manually?

Yes. Inspect group progress first:

```bash
kafka-consumer-groups.sh \
  --bootstrap-server localhost:9092 \
  --describe \
  --group analytics-group
```

Simplified output:

| Partition | Current offset | Log end offset | Lag |
| - | - | - | - |
| 0 | 7,500 | 10,000 | 2,500 |
| 1 | 9,000 | 10,000 | 1,000 |
| 2 | 9,800 | 10,000 | 200 |

Stop the group's consumers before using the administrative reset operation. Preview the change:

```bash
kafka-consumer-groups.sh \
  --bootstrap-server localhost:9092 \
  --group analytics-group \
  --topic orders \
  --reset-offsets \
  --to-earliest \
  --dry-run
```

Apply the reviewed reset:

```bash
kafka-consumer-groups.sh \
  --bootstrap-server localhost:9092 \
  --group analytics-group \
  --topic orders \
  --reset-offsets \
  --to-earliest \
  --execute
```

| Option | Purpose |
| - | - |
| --to-earliest | Replay available retained history |
| --to-latest | Skip existing backlog |
| --to-offset | Request a specific position |
| --shift-by | Move saved positions forward or backward |
| --to-datetime | Select using a timestamp |

Resetting group progress changes future consumption; it does not restore deleted data or undo previous sink effects. seek() changes an assigned consumer's current position and does not itself change the stored group commit.

## 11. What happens when old messages are deleted?

Retention advances the beginning of the available log without resetting the offsets of surviving records.

[kafka-reference:offset-retention-without-renumbering]

After the illustrated cleanup, offsets 5–9 retain those identifiers, log start is 5, and log end is 10. The next append uses 10. This is a conceptual segment-retention example, not a promise that Kafka deletes individual records at a requested offset.

Resuming at deleted offset 2 requires the configured reset behavior or an error. Compaction can instead leave holes within the retained offset range, also without renumbering remaining records.

## 12. Important interview questions

| Question | Answer |
| - | - |
| Unique across a topic? | No; offsets are partition-local. |
| Who assigns offsets? | The partition leader broker during append. |
| Can producers assign them? | No. |
| Where are normal group commits stored? | __consumer_offsets. |
| Always contiguous? | No; the records visible to consumers can have gaps. |
| Does consumption delete a record? | No; retention and compaction are independent. |
| Does rebalancing reset offsets? | No; new owners normally restore committed positions. |
| Same offsets on replicas? | Corresponding replicated records preserve their offsets. |
| Can old offsets be read? | If records remain retained and visible to that consumer. |
| Can a consumer move backward? | Yes; seek changes its current position, and administrative resets can change group progress. |
| Does compaction renumber offsets? | No. |
| Physical byte position? | No; an offset is a logical position. |
| Does a commit prove processing succeeded? | No; application commit discipline determines that. |

## 13. Interview-ready answer

A Kafka offset is a partition-local logical record position assigned by the partition leader. Offsets increase but need not be consecutive among visible records. Consumers use them to track position, replay retained data, and recover after failures.

Each consumer group maintains independent committed restart positions for its topic-partitions, normally stored in __consumer_offsets. A commit represents the next position to resume from, rather than the last processed record. Correct commit timing and replay-safe sink behavior determine the resulting delivery guarantees.

Partitions provide parallelism, offsets provide positioning, and committed offsets provide saved progress. Consumer lag measures offset distance and must be interpreted alongside processing completion and data visibility.
