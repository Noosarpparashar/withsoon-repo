# What is the difference between automatic and manual offset commits?

Automatic and manual commits determine **who controls when a Kafka consumer saves its restart position**. With automatic commits, the consumer client periodically saves consumption positions. With manual commits, the application explicitly chooses the positions and timing, usually after successful processing.

Neither mode independently verifies business completion. Correctly coordinated manual commits can represent completed work; premature manual commits are just as capable of skipping unfinished work.

## 1. Automatic offset commit

```properties
enable.auto.commit=true
auto.commit.interval.ms=5000
```

The consumer client manages periodic commits. In the classic Java consumer, the poll loop drives automatic commit activity; do not interpret the interval as an independent timer that confirms business processing. Client implementation and protocol details can differ.

[kafka-reference:commit-control-flows]

A simplified synchronous Java example:

```java
// Set these properties before constructing the consumer.
props.put("enable.auto.commit", "true");
props.put("auto.commit.interval.ms", "5000");
// Construct and subscribe consumer using props (setup omitted).

while (true) {
    ConsumerRecords<String, String> records =
        consumer.poll(Duration.ofMillis(1000));

    for (ConsumerRecord<String, String> record : records) {
        processRecord(record); // Completes synchronously before returning.
    }
}
```

There is no explicit commitSync() or commitAsync() call. Automatic commits can support at-least-once behavior when all returned records finish successfully before the next poll or close, with appropriate recovery handling. They do not inherently mean at-most-once delivery.

If a poll hands records to background workers and the consumer continues polling, its position can advance ahead of completed work. A later automatic commit may then save unsafe progress. Failure and shutdown paths also require care.

| Advantage | Limitation |
| - | - |
| Simple implementation | Limited application control over timing |
| Less application code | Not tied to business-operation success |
| Useful for straightforward consumption | Processing can repeat after failure |
| Automatic progress management | Asynchronous workflows can commit ahead of completion |

## 2. Manual offset commit

```properties
enable.auto.commit=false
```

Disabling automatic commits lets the application decide when to save progress. A simplified synchronous batch loop is:

```java
// Configure enable.auto.commit=false before constructing consumer.
while (true) {
    ConsumerRecords<String, String> records =
        consumer.poll(Duration.ofMillis(1000));

    for (ConsumerRecord<String, String> record : records) {
        processRecord(record);
        writeToDatabase(record); // Must complete successfully here.
    }

    consumer.commitSync();
}
```

The no-argument commit saves current positions, so this example requires **all records returned by the poll to complete successfully**. It omits setup, shutdown, retries, and rebalance handling. It must not be copied unchanged into an asynchronous worker design.

If an exception stops execution before the commit, that new progress is not saved. Recovery can replay from the previous valid commit. Some database writes may already have succeeded and can repeat.

Do not catch a failed record, continue polling, and later commit past it. Retry or safely resolve the unfinished work first, or stop and recover. For concurrent processing, maintain a safe completed position separately for each partition.

## 3. Automatic versus manual comparison

| Feature | Automatic commit | Manual commit |
| - | - | - |
| Configuration | enable.auto.commit=true | enable.auto.commit=false |
| Responsibility | Consumer client | Application |
| Timing | Periodic client-managed activity | Application-defined |
| Processing awareness | No independent business validation | Application can coordinate with completion |
| Complexity | Lower | Higher |
| Skipped work risk | Depends on processing and polling discipline | Depends on commit timing and positions |
| Duplicate processing | Possible | Possible |
| Error-handling control | Less explicit application control | More explicit control |
| Granularity | Consumer positions | Current positions or selected partition positions |
| Critical ETL | Requires careful coordination | Often useful with correct recovery logic |
| Financial effects | Needs additional safeguards | Also needs atomicity and replay protection |

## 4. Understanding failure scenarios

Assume one partition has retained records 100–109 and the previous committed restart position is 100. Records 100–104 finish processing before a crash.

[kafka-reference:commit-failure-windows]

**Commit before completion:** If position 110 was saved prematurely, restart begins at 110. The five unfinished records 105–109 are skipped by that group unless explicitly replayed. This can result from asynchronous automatic commits or an early manual commit.

**Process before committing:** If the saved position remains 100, restart begins at 100. Five completed records, 100–104, may repeat; 105–109 remain pending. With retained source data and correct retries, this is the usual at-least-once failure window.

## 5. Interactive offset commit simulator

[kafka-reference:commit-strategy-simulator]

Compare committing before the batch, after the entire batch, and after each successful record. The model assumes the displayed commits have succeeded. A real crash between an effect and its next commit can still replay that effect, even with per-record commits.

## 6. Types of manual offset commits

**Synchronous: commitSync()**

```java
consumer.commitSync();
```

The call waits for success or an error/timeout. A successful return confirms the commit; it does not make earlier database effects atomic with Kafka progress. Blocking latency matters when commits are frequent.

**Asynchronous: commitAsync()**

```java
consumer.commitAsync((offsets, exception) -> {
    if (exception != null) {
        System.err.println("Commit failed: " + offsets);
        // Production code needs a deliberate recovery/monitoring policy.
    }
});
```

The application does not wait for commit completion before continuing. Inspect the callback rather than treating method return as success.

[kafka-reference:commit-sync-async-flow]

| Feature | commitSync() | commitAsync() |
| - | - | - |
| Wait for completion | Yes | No |
| Throughput impact | Waiting may reduce throughput | Can overlap work; improvement is workload-dependent |
| Failure reporting | Exception or timeout | Callback for asynchronous completion failures |
| Retry handling | Eligible retries are bounded by applicable timeouts | Handle callback failures; do not assume eventual success |
| Coordination complexity | Usually simpler | More callback and progress coordination |
| Graceful shutdown | Common for final safe progress | Pending requests and failures require deliberate handling |
| Confirmation | Successful method return | Successful completion callback |

Classic Java asynchronous commits are commonly described as not retrying failed commits automatically; details depend on the client implementation and version. In either case, failed asynchronous progress needs a deliberate policy. API misuse or fencing can also cause immediate exceptions.

Do not blindly resubmit an old failed offset map after newer progress has succeeded: that new request can move saved progress backward. Normal ordered asynchronous calls are not themselves a promise that arbitrary application retries are safe. Rebalance ownership must also be respected.

## 7. Can you commit offsets for individual partitions?

Yes. Explicit maps allow independently completed partitions to save their own safe positions:

```java
// Only commit these positions after the corresponding work is complete
// and while these partitions are valid for this consumer to commit.
Map<TopicPartition, OffsetAndMetadata> offsets = new HashMap<>();

offsets.put(
    new TopicPartition("orders", 0),
    new OffsetAndMetadata(105)
);
offsets.put(
    new TopicPartition("orders", 1),
    new OffsetAndMetadata(250)
);

consumer.commitSync(offsets);
```

| Partition | Last successfully processed in this example | Committed restart position |
| - | - | - |
| P0 | 104 | 105 |
| P1 | 249 | 250 |

For this contiguous example, **restart position = last safely processed offset + 1**. More generally, save the next position that must be read. When a complete partition batch is finished, modern Java clients expose ConsumerRecords.nextOffsets(), which also provides leader-epoch metadata.

With parallel workers, advance only past an unbroken sequence of **completed delivered records**. If offset 104 is unfinished while 105 has completed, do not commit past 104. Numeric gaps caused by compaction or transactional filtering do not mean missing work must be processed.

KafkaConsumer is not generally thread-safe. Keep consumer API access and worker-completion coordination on an appropriate owning thread; simply calling commits from every worker is not a safe concurrency design.

## 8. What is the impact of commit frequency?

Frequent commits create more coordinator requests and updates to __consumer_offsets. Infrequent commits can increase replay after failure.

[kafka-reference:commit-frequency-model]

At a constant processing rate of 10,000 records/second:

| Commit interval | Approximate maximum interval's work to replay | Scheduled commits per hour |
| - | - | - |
| 1 second | 10,000 records | 3,600 |
| 5 seconds | 50,000 records | 720 |
| 10 seconds | 100,000 records | 360 |
| 30 seconds | 300,000 records | 120 |
| 60 seconds | 600,000 records | 60 |

These are idealized values for one consumer, constant throughput, timely successful commits, and a crash near the end of an interval. Commit failures, delayed polling, in-flight work, and retries can enlarge the replay window. Interval × rate is an estimate, not a production upper bound.

Batch-level commits often balance coordinator load and replay cost better than a commit per record. Choose a policy using measured commit latency and acceptable replay, rather than a universal interval.

## 9. Relationship with delivery semantics

[kafka-reference:offset-delivery-semantics]

- **At-most-once:** Commit before processing; a crash can skip unfinished work.
- **At-least-once:** Process, then commit; effects may repeat after a crash.
- **Exactly-once effects:** Coordinate output and progress within a supported atomic or replay-safe mechanism.

Manual commits alone do not guarantee exactly-once processing. Kafka-to-Kafka transactions can include output records and consumed offsets together, with downstream transactional isolation. External systems need appropriate idempotency, deduplication, or atomic output/progress coordination. Checkpointing alone does not make an arbitrary sink replay-safe.

## 10. Real-world data engineering example

[kafka-reference:commit-cdc-progress]

For a custom Kafka consumer writing CDC changes to Iceberg, advance Kafka progress only after the corresponding table write commits successfully. If the table write fails, do not advance its offsets. If the table write succeeds but the Kafka commit fails, replay remains possible.

Protect the replay window with stable event identity and an appropriate deduplication or version-aware MERGE policy. A MERGE is not automatically idempotent: replaying an increment, or accepting an older update over a newer one, can still corrupt results.

**Spark Structured Streaming is different:** it normally restores Kafka consumption progress from its checkpoint directory rather than standard Kafka consumer-group commits. Use its checkpoint and the selected sink's supported commit/replay protocol; adding consumer.commitSync() is not the Structured Streaming recovery mechanism.

## 11. Important interview questions

| Question | Answer |
| - | - |
| Where are standard group commits stored? | __consumer_offsets. |
| Does committing delete messages? | No. |
| Does Kafka validate business completion? | No. |
| Does automatic commit guarantee at-most-once? | No; processing and polling discipline determine the failure window. |
| Does manual commit guarantee exactly-once? | No. |
| Can manual commits skip work? | Yes, if saved progress passes unfinished work. |
| Can manual commits allow duplicates? | Yes, when effects succeed before progress is saved. |
| Can selected partitions be committed? | Yes, using explicit safe positions. |
| Commit after every record? | Often too costly for high-throughput workloads; it also does not remove every replay window. |
| What if a consumer never commits? | It can continue within the current session, but restart/reassignment uses an older valid commit or the reset policy. |
| Is auto.offset.reset automatic committing? | No; it selects a starting position when saved progress is missing or invalid. |

## 12. Interview-ready answer

Automatic commits let the Kafka consumer client periodically save consumption positions without explicit application commit calls. They simplify code but do not independently establish that business processing completed.

Manual commits give the application control through commitSync(), commitAsync(), and explicit partition positions. Saving only safe progress after processing supports at-least-once recovery under appropriate source and failure-handling assumptions, but previously successful effects may replay.

For critical pipelines, coordinate completed work and saved progress, handle commit failures and rebalances, and use replay-safe destination writes. The choice of commit API alone does not provide exactly-once guarantees.
