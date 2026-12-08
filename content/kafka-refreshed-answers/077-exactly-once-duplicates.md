# Why might an exactly-once pipeline still produce duplicates?

**Exactly-once is a guarantee about the committed result of a defined computation within a defined boundary.** It does not mean an event is physically processed only once, that duplicate source events disappear, or that every external call is covered.

If the promised guarantee actually holds, retries cannot add extra committed effects inside that boundary. Apparent duplicates therefore call for checking source identity, transformation cardinality, destination scope, configuration, recovery identity, and the sink protocol. A label saying “exactly once” is not evidence that the entire pipeline satisfies that contract.

## 1. Draw the transactional boundary

[kafka-reference:eos-defined-boundary]

Kafka Streams' supported Kafka-to-Kafka exactly-once mode coordinates output records, input progress, and recoverable state/changelog handling. It does not automatically include PostgreSQL, an HTTP API, or an email service in that Kafka transaction.

```properties
processing.guarantee=exactly_once_v2
```

This is a Kafka Streams configuration fragment, not a universal Spark or arbitrary-consumer setting. Verify the application's effective configuration and the integration's actual guarantee.

## 2. Why apparent duplicates still occur

### A. The source contains two records for one logical event

| Kafka offset | Event ID | Amount |
| - | - | - |
| 100 | TXN_001 | ₹5,000 |
| 101 | TXN_001 | ₹5,000 |

For one cluster, topic lifecycle, and partition, these are distinct input records. A correct exactly-once computation can process both. Producer idempotence does not collapse two explicit application-level send operations into one event.

[kafka-reference:eos-input-and-cardinality]

Create stable event identity once per logical event and preserve it across retries. Use the intended business scope and compare payload consistency. An entity key such as account_id is not an event ID; later legitimate account events must remain distinct.

### B. The external sink is outside the guarantee

In Kafka → Spark Structured Streaming → PostgreSQL, a database commit can succeed before Spark records batch completion. A retry can repeat a non-idempotent insert or update. Kafka transactions and the database transaction are separate boundaries unless the specific integration provides a compatible protocol.

For storing one row per event, an example table needs a real uniqueness constraint:

```sql
CREATE TABLE transactions (
    event_id VARCHAR(100) PRIMARY KEY,
    amount DECIMAL(12, 2) NOT NULL
);
```

```sql
INSERT INTO transactions (event_id, amount)
VALUES ('TXN_001', 5000)
ON CONFLICT (event_id) DO NOTHING;
```

This protects the event row. It does not protect an unrelated increment, email, or API action. For a non-idempotent database mutation, atomically insert a unique business-scope/event marker and execute the mutation only when that transaction newly accepts the event. Roll back the marker if any required operation fails, and investigate conflicting payloads rather than hiding ID collisions.

A custom consumer can use a properly designed database protocol that stores destination changes and source progress atomically, then recovers from that stored progress. Merely recording an offset in a table while continuing to recover from unrelated Kafka commits does not create that protocol. For Spark, use a sink strategy compatible with its checkpoint/replay behavior.

### C. A reader observes aborted transactional output

```properties
isolation.level=read_uncommitted
```

Such a reader can observe transactional output that is later aborted. If processing retries and commits another result, it may observe both representations of the logical work.

```properties
isolation.level=read_committed
```

Committed-only consumption filters aborted Kafka transactional output and respects the stable boundary. It does not deduplicate two separately committed records with the same event ID, and it is not a transaction for external effects.

### D. Recovery changes the progress or query identity

Deleting a checkpoint, resetting offsets, starting another group, replaying history, or restoring an older disaster-recovery state can revisit earlier input. This may be a new processing contract rather than recovery inside the original guarantee.

Preserve durable compatible checkpoints and destination identity. Define replay and restore behavior explicitly. A new identity or checkpoint can reuse batch numbers, while old destination effects still exist.

### E. foreachBatch writes are not replay-safe

Spark's foreachBatch uses micro-batches and provides at-least-once writes by default; the callback must implement any stronger destination protocol.

```python
def write_batch(batch_df, batch_id):
    # Plain JDBC append is not a replay-safe sink protocol.
    batch_df.write.jdbc(
        url=jdbc_url,
        table="transactions",
        mode="append",
        properties=properties,
    )
```

This fragment assumes the surrounding JDBC values and query exist. If the write commits and Spark fails before recording completion, the batch can be invoked again. A task retry or partial distributed write also needs to be handled by the sink.

[kafka-reference:eos-batch-scope-explorer]

A batch ledger must use a stable query/checkpoint scope plus batch_id, with accepted data and the ledger entry committed through an atomic destination protocol. A non-atomic “check marker, append rows, write marker” sequence leaves race and failure windows. Spark JDBC writes can use multiple connections; a transaction opened only on the driver does not automatically enclose every executor's JDBC write. Consider appropriately staged transactional publication or event-level replay protection instead of assuming batch-wide atomicity.

Spark's query.id persists when restarting from the same checkpoint; runId changes on each start. Do not use runId as the durable deduplication scope. A fresh checkpoint can create a new query identity and reuse batch IDs. Scoped batch deduplication protects retries of the covered batch; it does not recognize every old business event in a new query. Retained event-level identity may be required across those replays.

### F. The deduplication horizon is bounded

Watermark-based deduplication is not an eternal ledger of event IDs. Whether a record is filtered, accepted, or dropped depends on event time, the effective watermark, and retained operator state, not simply elapsed wall-clock time.

| Record event time | Required condition in this illustration | Result |
| - | - | - |
| 10:00, TXN_001 | First valid occurrence | Accepted |
| 10:10, TXN_001 | ID state retained and duplicate covered by the 30-minute delay | Filtered as duplicate |
| 11:30, TXN_001 | Prior ID state already evicted; this timestamp is eligible | May pass again |
| 10:00, TXN_001 arriving much later | Timestamp is beyond the operator's effective lateness cutoff | May be dropped as too late instead |

[kafka-reference:eos-deduplication-horizon]

The table assumes the stated conditions; it does not predict an exact eviction batch or imply that a 30-minute timer runs from arrival. Choose a suitable event-time delay, retain raw data for reconciliation where needed, and enforce durable business uniqueness for the required replay horizon. Spark does not automatically route watermark-dropped rows to a DLQ.

### G. Independent pipelines repeat the same intended operation

Two consumer groups can each correctly consume one record and write the same destination operation. Their local guarantees do not automatically create a single global sink owner.

Coordinate ownership or use a shared destination identity for the same business operation. Preserve distinct scopes for genuinely different intended operations; global event-ID suppression across unrelated operations can incorrectly drop valid work.

### H. A transformation produces multiple rows

A join with multiple matching dimension rows, explode, or flatMap can intentionally or incorrectly expand one input into several outputs. Exactly-once processing can faithfully commit that expansion once. Define expected output cardinality and validate join keys, reference-data uniqueness, and transformation logic before calling every repeated-looking row a delivery duplicate.

## 3. Trace identity and the observed boundary

| Observation | Hypothesis to investigate |
| - | - |
| Same event ID at different full Kafka record identities | Duplicate logical source events, intentional routing, or an ID collision |
| Same full input identity processed again | Retry, replay, or recovery; inspect whether the final effect was protected |
| Same input in different groups | Independent pipelines or expected fan-out |
| Aborted and committed transaction output observed | Reader isolation or transaction interpretation |
| Same scoped Spark batch invoked again | Expected retry possibility; inspect sink atomicity and replay handling |
| Repetition after a long interval | State eviction, replay, changed identity, or another cause; time alone is not proof |
| Repetition after deployment or restore | Checkpoint, query/group identity, saved progress, and destination-ledger changes |
| Unique input with several output rows | Intended or erroneous transformation fan-out |

Correlate cluster, topic lifecycle, partition, offset, event ID, business scope, query identity, batch_id, transaction outcome, and destination commit. Duplicate callback invocations or log lines are not by themselves proof of duplicated committed business effects.

## 4. Design a replay-safe end-to-end contract

| Layer | Mechanism and condition |
| - | - |
| Source | Stable logical-event IDs and a replayable, sufficiently retained source |
| Producer | Idempotence for supported automatic retries, not arbitrary resends |
| Kafka | Transactions for the covered Kafka output/progress contract where needed |
| Consumer | Appropriate isolation; read_committed for committed transactional output |
| Processor | Durable compatible recovery state and a validated processing contract |
| Deduplication | Identity state retained for the required business/replay horizon |
| PostgreSQL | Unique event rows or atomic markers with conditional business effects |
| Iceberg | Stable-key, replay-safe commit/MERGE semantics; additive updates are not automatically idempotent |
| External API | A supported, correctly scoped idempotency or delivery protocol |
| Reprocessing | Explicit source bounds, identity, destination version/order rules, and reconciliation |
| Monitoring | Measure committed destination effects, duplicates, omissions, and freshness |

Do not adopt every mechanism blindly. Match the protocol to the intended computation and destination, then test failures before, during, and after each commit boundary. Both duplicate effects and silently suppressed legitimate events are correctness failures.

## 5. Exactly-once and logical-event deduplication

| Exactly-once processing contract | Business-level deduplication contract |
| - | - |
| Makes retries equivalent to one correct committed computation within its scope | Recognizes repeated representations of one intended logical event |
| Can execute work more than once during recovery | Requires stable identity and a defined identity-retention horizon |
| May legitimately emit zero, one, or many rows per input | Applies to a specified business operation, not every use of an event globally |
| Uses the integration's supported recovery/commit protocol | Uses uniqueness, conditional effects, or other replay-safe business rules |
| Does not inherently collapse two distinct source records with the same event ID | Can suppress those logical duplicates when the identity contract says they are the same event |

## 6. Troubleshooting explorer

[kafka-reference:eos-duplicate-cause-explorer]

## Interview-ready answer

Exactly-once means the committed result matches one correct execution of the intended computation within a defined contract. It does not mean physical work happens only once or that every business event appears only once everywhere.

I check duplicate source events, external sink boundaries, isolation, recovery identity, foreachBatch replay handling, deduplication-state retention, independent writers, and transformation fan-out. I then use correctly scoped identity and atomic or idempotent destination protocols, and test both duplicate prevention and protection against lost legitimate work.
