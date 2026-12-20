# How do you ensure idempotency and exactly-once outcomes in warehouse pipelines?

Idempotency and exactly-once processing are fundamental requirements for building reliable, fault-tolerant data pipelines.

In production, failures are inevitable. A Spark job may fail after writing data, an Airflow task may be retried, a Kafka consumer may restart, or a warehouse transaction may succeed even though the application receives a timeout.

A well-designed pipeline must recover from these failures without introducing duplicate records, losing data, corrupting historical records, or incorrectly calculating business metrics.

The fundamental design principle is:

**An operation may execute multiple times, but its final business outcome should be equivalent to executing it successfully once.**

## 1. What is idempotency?

An operation is idempotent if executing it multiple times with the same input produces the same final state as executing it once.

The SQL snippets use the syntax of the indicated platform. They are separate architectural examples, not one portable application; stable non-null keys, validated staging and appropriate write coordination are required.

Mathematically:

**Idempotent state operation: applying f twice has the same result as applying it once, f(f(x)) = f(x).**

#### Example: Non-idempotent pipeline

Consider a source transaction:

| transaction_id | customer_id | amount |
| -------------- | ----------- | ------ |
| T101           | C001        | ₹5,000 |

The pipeline executes:

```sql
INSERT INTO fact_transactions
VALUES ('T101', 'C001', 5000);
```

The warehouse successfully inserts the record, but the ETL job crashes before marking the batch as completed.

Airflow retries the job, executing the same statement again.

The resulting table contains:

| transaction_id | customer_id | amount |
| -------------- | ----------- | ------ |
| T101           | C001        | ₹5,000 |
| T101           | C001        | ₹5,000 |

The reported transaction amount becomes ₹10,000 instead of ₹5,000.

This operation is not idempotent.

#### Example: Idempotent pipeline

Instead, use a `MERGE` operation:

```sql
MERGE INTO fact_transactions AS target
USING staging_transactions AS source
ON target.transaction_id = source.transaction_id

WHEN NOT MATCHED THEN
    INSERT (
        transaction_id,
        customer_id,
        amount
    )
    VALUES (
        source.transaction_id,
        source.customer_id,
        source.amount
    );
```

The first execution inserts the record. Subsequent executions find the existing transaction and do not insert it again.

[data-warehouse-diagram:eos-replay-amount]

Idempotency does not mean the job executes only once. It means repeated execution does not produce unintended additional effects.

## 2. What is the difference between exactly-once delivery and exactly-once processing?

These concepts are related but operate at different layers of a distributed system.

### 2.1 Message delivery guarantees

There are three fundamental delivery semantics.

| Guarantee     | Message loss possible?                                   | Duplicate delivery possible?              |
| ------------- | -------------------------------------------------------- | ----------------------------------------- |
| At-most-once  | Yes                                                      | No, within the delivery guarantee         |
| At-least-once | No, under the assumed durability and recovery conditions | Yes                                       |
| Exactly-once  | No                                                       | No, within the guaranteed system boundary |

[data-warehouse-diagram:eos-delivery-versus-effects]

### 2.2 At-most-once delivery

A message is delivered zero or one time.

For example, a Kafka consumer commits its offset before processing the record.

[data-warehouse-diagram:eos-progress-before-output]

If the consumer crashes after committing the offset but before writing to the warehouse, the record may never be processed.

This is generally unacceptable for financial transactions, payment systems, inventory management and critical reporting pipelines.

### 2.3 At-least-once delivery

A message may be delivered multiple times, but the system is designed to avoid losing acknowledged, durable input.

[data-warehouse-diagram:eos-output-before-progress]

If the warehouse write succeeds but the consumer crashes before committing the offset, Kafka delivers the same message again.

This is often the preferred delivery model for warehouse ingestion because duplicates can be handled through idempotent processing, whereas lost data may be much harder to recover.

### 2.4 Exactly-once delivery

Exactly-once delivery means every logical message is delivered precisely once within a defined system boundary.

Achieving this across independent distributed systems is difficult because network failures can make it impossible for a sender to know whether a receiver successfully completed an operation.

For example:

[data-warehouse-diagram:eos-uncertain-acknowledgement]

The consumer cannot immediately determine whether the write succeeded or failed.

### 2.5 Exactly-once processing

Exactly-once processing means that each logical input contributes to the final committed result exactly once, even if its processing logic executes multiple times.

For example, Kafka may deliver:

```text
T101
T102
T101  -- Duplicate
T103
T102  -- Duplicate
```

But the warehouse contains:

```text
T101
T102
T103
```

The processing attempts are duplicated, but the committed business effects are not.

### 2.6 Key differences

| Aspect                     | Exactly-once delivery                | Exactly-once processing                       |
| -------------------------- | ------------------------------------ | --------------------------------------------- |
| Focus                      | Message delivery                     | Committed processing effects                  |
| Layer                      | Messaging infrastructure             | Application and storage                       |
| Duplicate input attempts   | Prevented within scope               | Can occur                                     |
| Duplicate business effects | Not independently guaranteed         | Prevented within scope                        |
| Implementation             | Messaging protocols and transactions | Idempotency, deduplication and atomic commits |
| Warehouse relevance        | Useful                               | Essential                                     |

In practice, most warehouse pipelines should aim for:

**At-least-once delivery + replay-safe processing can provide exactly-once outcomes within the stated boundary and assumptions.**

This requires stable identities, reliable replay, deterministic processing, appropriate transaction boundaries and correct handling of concurrent writes.

## 3. How do you design retry-safe MERGE operations?

A `MERGE` operation combines insert, update and, where supported, delete operations based on matching conditions between source and target tables.

However, **using MERGE alone does not guarantee idempotency.** The matching conditions, source uniqueness, version ordering and update expressions must also be correct.

### 3.1 Define the correct business key

The matching key must represent the grain of the target table.

| Target table                    | Matching key              |
| ------------------------------- | ------------------------- |
| Customer dimension — SCD Type 1 | customer_id               |
| Orders                          | order_id                  |
| Order items                     | order_id + order_item_id  |
| Payment transactions            | payment_id                |
| Daily account balance           | account_id + balance_date |
| CDC event history               | event_id                  |
| Multi-tenant customers          | tenant_id + customer_id   |

Using an incorrect matching key can overwrite valid records or introduce duplicates.

### 3.2 Use a source version or sequence number

Consider the following customer updates:

| customer_id | city      | source_version |
| ----------- | --------- | -------------- |
| C101        | Delhi     | 100            |
| C101        | Mumbai    | 101            |
| C101        | Bangalore | 102            |

Suppose version 102 is processed successfully, but version 101 arrives afterward because of a retry or delayed delivery.

A normal `MERGE` would potentially overwrite Bangalore with Mumbai.

To prevent this, store the last applied source version in the warehouse.

```sql
MERGE INTO dim_customer AS t
USING staging_customer AS s
ON t.customer_id = s.customer_id

WHEN MATCHED
     AND s.source_version > t.source_version
THEN UPDATE SET
    city = s.city,
    customer_name = s.customer_name,
    source_version = s.source_version

WHEN NOT MATCHED THEN
    INSERT (
        customer_id,
        customer_name,
        city,
        source_version
    )
    VALUES (
        s.customer_id,
        s.customer_name,
        s.city,
        s.source_version
    );
```

The behavior is now:

| Incoming version | Stored version | Action             |
| ---------------- | -------------- | ------------------ |
| 100              | No record      | Insert             |
| 101              | 100            | Update             |
| 102              | 101            | Update             |
| 102              | 102            | Ignore duplicate   |
| 101              | 102            | Ignore stale event |
| 103              | 102            | Update             |

This protects the target from both duplicated and out-of-order events.

The source version could be a database change sequence, transaction log position with an event sequence, application-generated version number, or Kafka offset if every change for that key is guaranteed to remain within the same partition.

Kafka offsets from different partitions cannot be compared to establish global event ordering.

### 3.3 Avoid non-idempotent update expressions

Consider an account balance update:

```sql
WHEN MATCHED THEN
UPDATE SET
    balance = t.balance + s.amount;
```

Suppose:

- Existing balance: ₹10,000
- Incoming deposit: ₹5,000
- First execution: ₹15,000
- Retry: ₹20,000

Even though we are using `MERGE`, the operation is not idempotent.

If the source provides the complete resulting balance, use:

```sql
WHEN MATCHED
     AND s.source_version > t.source_version
THEN UPDATE SET
    balance = s.new_balance,
    source_version = s.source_version;
```

If the source only provides transaction deltas, store each transaction using its unique transaction ID and derive the balance from the deduplicated transaction history. Alternatively, atomically record each applied event and update the balance within the same database transaction.

Do not simply discard older delta events based on the maximum version, because an older, previously unseen deposit may still need to contribute to the balance.

### 3.4 Deduplicate the source before MERGE

Suppose a staging table contains:

| customer_id | city      | source_version |
| ----------- | --------- | -------------- |
| C101        | Delhi     | 100            |
| C101        | Mumbai    | 101            |
| C101        | Bangalore | 102            |
| C101        | Bangalore | 102            |

Multiple source records match the same target row.

For a current-state customer table, select the latest version before merging.

```sql
WITH ranked AS (
    SELECT *,
        ROW_NUMBER() OVER (
            PARTITION BY customer_id
            ORDER BY source_version DESC,
                     event_id DESC
        ) AS rn
    FROM staging_customer
)
SELECT *
FROM ranked
WHERE rn = 1;
```

The ordering must be deterministic. If two events claim the same source version but contain conflicting payloads, investigate or quarantine them rather than silently choosing one.

Different engines handle ambiguous source matches differently. [Snowflake MERGE](https://docs.snowflake.com/en/sql-reference/sql/merge) can encounter nondeterministic updates and duplicate inserts; [Iceberg Spark MERGE](https://iceberg.apache.org/docs/latest/spark-writes/) restricts multiple source updates to one target row.

**Important:** Keeping only the latest record per business key is appropriate for current-state tables. It is not appropriate for transaction history, CDC audit tables or SCD Type 2 dimensions where intermediate changes must be preserved.

### 3.5 Handle deletes without resurrecting old records

Consider these events:

| customer_id | operation        | version |
| ----------- | ---------------- | ------- |
| C101        | INSERT           | 100     |
| C101        | UPDATE           | 101     |
| C101        | DELETE           | 102     |
| C101        | UPDATE — delayed | 101     |

If the delete physically removes the target row, the delayed update may find no matching record and insert the customer again.

This is known as record resurrection.

A common solution is to maintain a soft-delete marker.

```sql
MERGE INTO dim_customer AS t
USING deduplicated_cdc AS s
ON t.customer_id = s.customer_id

WHEN MATCHED
     AND s.source_version > t.source_version
THEN UPDATE SET
    customer_name = s.customer_name,
    city = s.city,
    is_deleted = CASE
        WHEN s.operation = 'DELETE' THEN TRUE
        ELSE FALSE
    END,
    source_version = s.source_version

WHEN NOT MATCHED THEN
    INSERT (
        customer_id,
        customer_name,
        city,
        is_deleted,
        source_version
    )
    VALUES (
        s.customer_id,
        s.customer_name,
        s.city,
        CASE
            WHEN s.operation = 'DELETE' THEN TRUE
            ELSE FALSE
        END,
        s.source_version
    );
```

The deleted customer remains logically deleted at version 102. The delayed version 101 update is ignored.

Consumers query a view such as:

```sql
CREATE VIEW active_customers AS
SELECT *
FROM dim_customer
WHERE is_deleted = FALSE;
```

If physical deletion is mandatory, maintain a separate minimal deletion ledger containing the business key and last applied version, subject to privacy and retention requirements.

### 3.6 Make transformations deterministic

Retrying the same input should produce the same logical output.

| Potentially non-deterministic expression | Retry-safe alternative            |
| ---------------------------------------- | --------------------------------- |
| `CURRENT_TIMESTAMP`                      | Persisted batch timestamp         |
| `RAND()`                                 | Deterministic seeded calculation  |
| Random UUID on every execution           | Stable event-derived ID           |
| Unordered `ROW_NUMBER()`                 | Explicit deterministic ordering   |
| Joining against changing reference data  | Versioned reference-data snapshot |
| Reading an external API again            | Persisted raw API response        |

Operational fields such as attempt timestamps can legitimately differ, but business values and logical record identities should remain consistent.

### 3.7 Handle concurrent MERGE operations

Suppose two jobs simultaneously process the same customer.

Both check the target and find that the customer does not exist. Depending on the database's concurrency and constraint enforcement, both may attempt to insert the customer.

Production safeguards include:

- Enforced unique constraints where available.
- Serializable transactions or suitable locking.
- Single-writer architecture per table or key range.
- Partitioning processing by business key.
- Optimistic concurrency control with conflict detection.
- Retrying failed transactions against the latest target state.
- Preventing overlapping Airflow DAG runs where necessary.

Do not assume a declared warehouse primary key is necessarily enforced.

## 4. How do you deduplicate events?

Deduplication ensures that multiple copies of the same logical event contribute only once to the target.

### 4.1 Understand different types of duplicates

| Duplicate type         | Example                                               | Deduplication key                      |
| ---------------------- | ----------------------------------------------------- | -------------------------------------- |
| Transport duplicate    | Kafka record consumed twice                           | Topic + partition + offset             |
| Source event duplicate | CDC connector republishes the same change             | Source change-event identity           |
| Business duplicate     | Same payment submitted twice                          | Payment ID or idempotency key          |
| Batch duplicate        | Airflow reruns an already committed batch             | Pipeline ID + batch ID                 |
| File duplicate         | Same source file ingested twice                       | Object identity/version or manifest ID |
| Semantic duplicate     | Two records represent the same real-world transaction | Business-specific matching rules       |

These duplicate types require different solutions.

[data-warehouse-diagram:eos-identity-scopes]

Namespace transport identities by cluster and topic lifecycle where relevant. The same topic name, partition and offset in a recreated topic or another cluster is not automatically the same source record.

### 4.2 Assign a globally stable event ID

An incoming event might look like:

```json
{
  "event_id": "PAYMENT-P101",
  "payment_id": "P101",
  "customer_id": "C101",
  "amount": 5000,
  "event_time": "2026-12-08T10:30:00Z",
  "source_version": 1052,
  "operation": "INSERT"
}
```

The producer should generate the event ID once and preserve it across retries.

For CDC events, a stable identity can be constructed from source-specific metadata, for example:

```text
source_system
+ source_table
+ transaction_log_position
+ event_sequence
```

The exact combination depends on the database and CDC connector. A transaction log position or transaction ID alone may not uniquely identify every row change.

### 4.3 Deduplication using SQL window functions

```sql
WITH ranked_events AS (
    SELECT *,
        ROW_NUMBER() OVER (
            PARTITION BY event_id
            ORDER BY ingestion_timestamp,
                     topic,
                     partition_id,
                     kafka_offset
        ) AS rn
    FROM staging_events
)
SELECT *
FROM ranked_events
WHERE rn = 1;
```

This removes duplicates within the staging dataset.

It does not remove duplicates across previously completed batches. For that, merge against the persistent target or use a durable processed-event ledger.

### 4.4 Persistent event deduplication

Create an event ledger:

```sql
CREATE TABLE processed_events (
    pipeline_id VARCHAR(100),
    event_id VARCHAR(200),
    processed_at TIMESTAMP,
    batch_id VARCHAR(100),
    PRIMARY KEY (pipeline_id, event_id)
);
```

For each incoming event:

1. Check whether its identity has already been recorded.
2. Apply the business operation only if it is new.
3. Record the event as processed.
4. Commit the business change and ledger record atomically.

The ledger must not be written independently before or after the business operation without an appropriate recovery mechanism.

Otherwise, either the ledger may indicate success for an event that was never applied, or the business change may be applied again because the ledger write failed.

Where uniqueness constraints are not enforced, use serialized processing or other concurrency controls.

### 4.5 Streaming deduplication using Spark

Spark Structured Streaming can maintain state to identify previously observed events.

```python
deduplicated_df = (
    events_df
    .withWatermark("event_time", "24 hours")
    .dropDuplicatesWithinWatermark(["event_id"])
)
```

This provides bounded stateful deduplication, based on the configured watermark and event-time behavior.

[data-warehouse-diagram:eos-bounded-streaming-dedup]

#### Why is watermarking required?

Without bounded state, Spark may need to retain every previously observed event ID indefinitely.

For high-volume pipelines, this becomes expensive.

#### Illustrative raw deduplication state

| Assumption or result | Value |
| --- | --- |
| Unique input rate | 10,000 events/second |
| Modeled retention window | 24 hours |
| Event identities | 864,000,000 |
| Assumed raw bytes per identity | 64 |
| Raw state estimate | 55.296 GB, decimal |

Actual state-store usage and eviction depend on watermark progression, uniqueness, serialization, indexes, compression and implementation overhead.

At 10,000 unique events per second, a 24-hour deduplication window can represent 864 million event identities.

This is why streaming deduplication often combines bounded state with persistent target-level idempotency.

The [dropDuplicatesWithinWatermark API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.dropDuplicatesWithinWatermark.html) is available from Spark 3.5. Its guarantee depends on duplicate-event timestamp distances staying within the watermark delay; older-than-watermark input can be dropped. A watermark is not an unlimited deduplication guarantee. Very late records may be dropped, and duplicates outside the retained state may not be recognized. Critical financial pipelines should therefore retain a durable event history and support reconciliation or replay.

### 4.6 Why Kafka offsets alone are insufficient

Consider a Debezium connector that publishes a database change twice during recovery.

| event_id | Kafka partition | Kafka offset |
| -------- | --------------- | ------------ |
| CDC101   | 2               | 500          |
| CDC101   | 2               | 501          |

These are two different Kafka records but represent the same underlying database change.

Deduplication using Kafka offsets would retain both records.

Deduplication using the source event identity would retain only one.

Therefore, transport-level identity and business-level identity should be tracked separately.

## 5. What happens if a job successfully writes data but fails before updating its checkpoint?

This is one of the most important failure scenarios in distributed data engineering.

Consider a pipeline:

```text
Kafka → Spark → Data Warehouse
```

The last successfully completed input position is 1000, representing the next offset to consume. For Spark this refers to completed query progress in its checkpoint, not a Kafka consumer-group commit. Its offset log can already contain a planned batch end of 2000 while the commit log still lacks that batch completion.

Spark processes the following micro-batch:

```text
Start offset: 1000
End offset:   2000 (exclusive)
Records:      1000
```

The expected execution is:

1. Read records from offsets 1000–1999.
2. Transform the records.
3. Write records to the warehouse.
4. Commit the warehouse transaction.
5. Record successful batch completion in the checkpoint.

However, the application crashes between steps 4 and 5.

[data-warehouse-diagram:eos-commit-checkpoint-gap]

### 5.1 What happens on restart?

The processing engine determines that the micro-batch was not successfully completed.

It processes offsets 1000–1999 again.

Without idempotency:

```text
First execution:  1,000 records inserted
Second execution: 1,000 records inserted
Total:            2,000 records
```

With idempotency:

```text
First execution:  1,000 records inserted
Second execution: Existing records recognized
Total:            1,000 records
```

### 5.2 Solution 1: Idempotent target writes

Use a stable event or business key and a retry-safe `MERGE`.

```sql
MERGE INTO fact_payments AS t
USING staging_payments AS s
ON t.payment_id = s.payment_id

WHEN NOT MATCHED THEN
    INSERT (
        payment_id,
        customer_id,
        amount
    )
    VALUES (
        s.payment_id,
        s.customer_id,
        s.amount
    );
```

When the job restarts, existing payments are ignored.

This is often the simplest and most practical solution for warehouse pipelines.

### 5.3 Solution 2: Maintain a batch commit ledger

Create a table that records successfully committed batches.

```sql
CREATE TABLE pipeline_batch_commits (
    pipeline_id VARCHAR(100),
    batch_id VARCHAR(100),
    source_offsets VARCHAR(8000),
    record_count BIGINT,
    committed_at TIMESTAMP,
    PRIMARY KEY (pipeline_id, batch_id)
);
```

Example:

| pipeline_id  | batch_id | Offset range | Records |
| ------------ | -------- | ------------ | ------- |
| payments_cdc | B001     | 0–999        | 1,000   |
| payments_cdc | B002     | 1000–1999    | 1,000   |
| payments_cdc | B003     | 2000–2999    | 1,000   |

On restart, the pipeline checks whether the batch already exists in the commit ledger.

If it exists, the target write has already been completed and the application can safely acknowledge batch completion.

However, this design is reliable only when:

- The data and commit ledger are written within the same atomic transaction.
- The batch identity remains stable across retries.
- Concurrent workers cannot independently claim the same batch.
- The ledger entry accurately identifies the source range and intended target operation.

### 5.4 Why not update the checkpoint before writing?

Consider the opposite execution sequence:

```text
1. Read records.
2. Update checkpoint.
3. Write records.
```

If the application crashes after step 2, the next execution starts from offset 2000 even though offsets 1000–1999 were never written.

This creates permanent data loss unless a separate reconciliation and replay mechanism detects the gap.

**Duplicate processing is generally preferable to silent data loss because duplicates can be neutralized through idempotency.**

### 5.5 Failure scenario matrix

| Failure point                      | Target committed? | Progress committed? | Recovery            |
| ---------------------------------- | ----------------- | ------------------- | ------------------- |
| Before reading                     | No                | No                  | Read normally       |
| During transformation              | No                | No                  | Reprocess batch     |
| During atomic target write         | No                | No                  | Retry transaction   |
| After target commit                | Yes               | No                  | Safely replay       |
| During checkpoint update           | Yes               | Uncertain           | Recover and verify  |
| After both commits                 | Yes               | Yes                 | Process next batch  |
| Checkpoint committed before target | No                | Yes                 | Potential data loss |

The most important invariant is that durable source progress must never move beyond successfully persisted processing effects.

## 6. How do you coordinate source offsets and target commits?

The fundamental challenge is that the source system and target system are usually independent.

Kafka manages its offsets, while Redshift, Snowflake, BigQuery or Iceberg manages its own commits.

There is generally no shared transaction coordinator across all these systems.

### 6.1 Approach 1: Commit the target first, then acknowledge source progress

This is the most commonly used practical approach.

Pseudocode:

```python
# Configured custom-consumer and warehouse helpers; architectural pseudocode.
consumer = KafkaConsumer("payments", enable_auto_commit=False)

while True:
    records = consumer.poll()
    if not records:
        continue

    transformed = transform(records)
    try:
        warehouse.begin_transaction()
        warehouse.merge(transformed)
        warehouse.commit()
        consumer.commit(
            offsets=successfully_processed_offsets(records)
        )
    except Exception:
        # Helper rolls back only a still-open transaction.
        # A failed acknowledgement can follow a successful commit.
        warehouse.rollback_if_open()
        raise
```

If the warehouse commit succeeds but the Kafka commit fails, the same records may be delivered again.

The idempotent warehouse operation makes this safe.

For an asynchronously processing consumer, commit only the highest contiguous successfully processed offset per partition. Do not commit past unfinished records.

### 6.2 Approach 2: Store source offsets in the target warehouse transaction

Instead of relying exclusively on Kafka's consumer-group offsets, store source progress inside the same database transaction as the target records.

Create a source-progress table:

```sql
CREATE TABLE pipeline_offsets (
    pipeline_id VARCHAR(100),
    topic VARCHAR(200),
    partition_id INTEGER,
    next_offset BIGINT,
    updated_at TIMESTAMP,
    PRIMARY KEY (
        pipeline_id,
        topic,
        partition_id
    )
);
```

Example:

| pipeline_id      | topic    | partition_id | next_offset |
| ---------------- | -------- | ------------ | ----------- |
| payment_pipeline | payments | 0            | 10500       |
| payment_pipeline | payments | 1            | 11200       |
| payment_pipeline | payments | 2            | 9800        |

Execute both operations within the same transaction:

```sql
BEGIN;

MERGE INTO fact_payments AS t
USING staging_payments AS s
ON t.payment_id = s.payment_id

WHEN NOT MATCHED THEN
    INSERT (payment_id, amount)
    VALUES (s.payment_id, s.amount);

UPDATE pipeline_offsets
SET next_offset = 10500,
    updated_at = CURRENT_TIMESTAMP
WHERE pipeline_id = 'payment_pipeline'
  AND topic = 'payments'
  AND partition_id = 0
  AND next_offset = 10000;

-- Application must verify the expected
-- progress row was updated successfully.

COMMIT;
```

The transaction should roll back if the expected starting offset does not match or if the worker no longer owns the partition.

[data-warehouse-diagram:eos-atomic-data-progress]

Now there are only two valid outcomes:

| Transaction result | Target data   | Offset    |
| ------------------ | ------------- | --------- |
| Commit             | Persisted     | Advanced  |
| Rollback           | Not persisted | Unchanged |

Upon restart, the custom Kafka consumer reads its authoritative offsets from the warehouse and seeks to those positions.

[Kafka design documentation](https://kafka.apache.org/42/design/design/) discusses storing output and consumer progress together when coordinating external processing effects.

#### Advantages

Data and progress are atomically committed, recovery is deterministic, and the application can prove which input ranges have been persisted.

#### Disadvantages

It requires custom offset management, partition ownership and fencing, database transactions, and careful handling of consumer-group rebalancing.

It is easier to implement with a custom consumer than with an engine such as Spark Structured Streaming, which manages its own offsets.

### 6.3 Approach 3: Kafka transactions

Kafka supports transactions that can atomically coordinate consumed offsets and produced records within Kafka.

Consider:

[data-warehouse-diagram:eos-kafka-transaction-scope]

The producer can:

```java
producer.initTransactions();

producer.beginTransaction();

producer.send(outputRecord);

producer.sendOffsetsToTransaction(
    offsets,
    consumer.groupMetadata()
);

producer.commitTransaction();
```

The downstream consumer should use:

```properties
isolation.level=read_committed
```

If the transaction commits, the output records become available to read-committed consumers and the corresponding input offsets are committed.

If the transaction aborts, those output records are not visible to read-committed consumers, and input processing can be retried.

However, [Kafka transactions](https://kafka.apache.org/42/design/design/) do not automatically include external warehouse operations.

```text
Kafka → Kafka       : Kafka transactional guarantees
Kafka → Snowflake   : Additional sink coordination required
Kafka → Redshift    : Additional sink coordination required
Kafka → Iceberg     : Additional sink coordination required
```

This distinction is frequently tested in senior data engineering interviews.

### 6.4 Approach 4: Two-phase commit (2PC)

Two-phase commit attempts to coordinate transactions across multiple participating systems.

**Phase 1 — Prepare:** The coordinator asks all participants whether they are prepared to commit.

**Phase 2 — Commit:** If all participants are ready, the coordinator records a commit decision and instructs them to commit. Otherwise, it decides to abort.

Potential disadvantages include increased latency, prolonged resource locking, coordinator failure recovery, blocking transactions and reduced availability.

Moreover, not all warehouse systems expose compatible distributed transaction interfaces.

For most analytical pipelines, I would prefer idempotent writes and replay over introducing a general-purpose distributed 2PC mechanism.

### 6.5 Comparison of approaches

| Approach                       | Complexity  | Main guarantee                       | Recommended use                   |
| ------------------------------ | ----------- | ------------------------------------ | --------------------------------- |
| Idempotent MERGE + checkpoint  | Low–medium  | Replay-safe target                   | Most warehouse pipelines          |
| Target-side offset transaction | Medium–high | Atomic data and progress             | Transactional database sinks      |
| Kafka transactions             | Medium      | Atomic Kafka processing effects      | Kafka-to-Kafka pipelines          |
| Transactional batch ledger     | Medium      | Retry-safe batch commits             | Batch and micro-batch pipelines   |
| Native transactional sink      | Medium      | Sink-specific atomic writes          | Supported connectors              |
| Two-phase commit               | High        | Distributed transaction coordination | Specialized transactional systems |

## 7. How would you implement exactly-once outcomes using Spark Structured Streaming?

Consider the following architecture:

[data-warehouse-diagram:eos-streaming-architecture]

### 7.1 Read from Kafka

```python
from pyspark.sql import SparkSession

spark = SparkSession.builder.appName("PaymentCDC").getOrCreate()

kafka_df = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", "broker1:9092,broker2:9092")
    .option("subscribe", "payments")
    .option("startingOffsets", "earliest")
    .option("failOnDataLoss", "true")
    .load()
)
```

The starting offset configuration applies when starting a new query without existing checkpoint progress. A recovered query resumes from its checkpoint.

Spark Structured Streaming manages Kafka source offsets internally rather than relying on Kafka consumer-group offset commits.

### 7.2 Parse events and preserve metadata

```python
from pyspark.sql.functions import col, from_json

parsed_df = (
    kafka_df
    .select(
        from_json(col("value").cast("string"), event_schema).alias("event"),
        col("value").cast("string").alias("raw_payload"),
        col("topic"),
        col("partition"),
        col("offset"),
    )
    .select("event.*", "raw_payload", "topic", "partition", "offset")
)
```

Preserving Kafka metadata allows us to audit individual records, investigate failures, reconcile source ranges and perform controlled replays.

The payload should additionally contain a stable business or source event ID. Define `event_schema` with the expected fields, including `payment_id`, `event_id`, a correctly typed monetary `amount`, `status` and an ordered numeric `source_version`. Preserve raw payloads and quarantine or stop on malformed input rather than silently converting it into target rows.

### 7.3 Implement foreachBatch with idempotent MERGE

```python
from pyspark.sql import Window
from pyspark.sql.functions import row_number, col

def process_batch(batch_df, batch_id):
    invalid_required = (
        col("payment_id").isNull()
        | col("event_id").isNull()
        | col("source_version").isNull()
        | col("amount").isNull()
        | col("status").isNull()
    )
    if batch_df.filter(invalid_required).limit(1).count():
        # Preserve raw input and route to the configured recovery process.
        raise ValueError("Missing required payment fields or source version")

    window = (
        Window.partitionBy("payment_id")
        .orderBy(col("source_version").desc(), col("event_id").desc())
    )
    deduplicated = (
        batch_df
        .withColumn("rn", row_number().over(window))
        .filter(col("rn") == 1)
        .drop("rn")
    )
    deduplicated.createOrReplaceTempView("staging_payments")

    spark.sql("""
        MERGE INTO catalog.finance.fact_payments AS t
        USING staging_payments AS s
        ON t.payment_id = s.payment_id

        WHEN MATCHED AND s.source_version > t.source_version
        THEN UPDATE SET
            amount = s.amount,
            status = s.status,
            source_version = s.source_version

        WHEN NOT MATCHED THEN
            INSERT (payment_id, amount, status, source_version)
            VALUES (s.payment_id, s.amount, s.status, s.source_version)
    """)
```

This example assumes the target represents the latest state of each payment, incoming events contain complete state, source versions are correctly ordered and contradictory events have already been validated.

It also assumes Iceberg and its Spark SQL extensions are correctly configured, target keys are valid and unique, and competing writers are coordinated. This example applies complete payment upserts; delete events need the versioned tombstone handling described earlier. Conflicting equal-version payloads must be rejected before the ranking step.

### 7.4 Configure persistent checkpointing

```python
query = (
    parsed_df.writeStream
    .foreachBatch(process_batch)
    .option("checkpointLocation", "s3://company-checkpoints/payment-cdc/v1/")
    .trigger(processingTime="30 seconds")
    .start()
)

query.awaitTermination()
```

If the application fails after the Iceberg `MERGE` succeeds, Spark may execute the same micro-batch again.

The `MERGE` ignores equal or older source versions, preserving the correct business state.

[Spark foreachBatch](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) provides at-least-once writes by default. Exactly-once outcomes require sink-specific deduplication or idempotency.

### 7.5 Can batch_id guarantee exactly-once processing?

Spark passes a batch ID to the `foreachBatch` function.

For example:

```text
Batch 0
Batch 1
Batch 2
Batch 3
```

When a micro-batch is retried from the same checkpoint lineage, the batch ID can be used to recognize previously committed writes.

However, consider the following:

```text
Original checkpoint:

Batch 0 → Offsets 0–999
Batch 1 → Offsets 1000–1999
Batch 2 → Offsets 2000–2999
```

If someone deletes the checkpoint and starts the query again, batch IDs may restart at zero.

Therefore, `batch_id` alone is not a globally unique ingestion identifier.

[data-warehouse-diagram:eos-checkpoint-lineage]

Use an identity such as:

```text
pipeline_id + checkpoint_lineage_id + batch_id
```

Or derive a stable identifier from the source topic and partition offset ranges.

Persistent event-level deduplication provides an additional layer of protection when performing historical backfills or recreating checkpoints.

### 7.6 Checkpointing production considerations

| Practice                                 | Reason                                  |
| ---------------------------------------- | --------------------------------------- |
| Use durable distributed storage          | Survive driver or cluster failures      |
| Dedicated checkpoint per streaming query | Avoid metadata corruption               |
| Protect checkpoint directories           | Prevent accidental deletion             |
| Retain source data sufficiently long     | Enable recovery and replay              |
| Avoid incompatible query changes         | Preserve state recovery compatibility   |
| Use controlled checkpoint migrations     | Prevent missing or duplicate processing |
| Monitor checkpoint failures              | Detect incomplete progress              |

Checkpointing is necessary for streaming recovery, but it does not automatically make arbitrary external writes exactly-once.

## 8. How would you implement idempotency in different data warehouses?

### 8.1 Amazon Redshift

A common architecture is:

```text
Kafka / AWS DMS
        ↓
Spark / AWS Glue
        ↓
S3 staging files
        ↓
Redshift COPY
        ↓
Staging table
        ↓
MERGE into target
```

A production workflow would:

1. Assign a stable batch identity.
2. Persist immutable input files and a manifest.
3. Load the batch into an isolated staging table.
4. Deduplicate and validate incoming records.
5. Merge records into the target.
6. Write the batch commit ledger.
7. Commit the transaction.
8. Advance external pipeline progress.

For conditional version updates that are not directly supported by the Redshift `MERGE` syntax, use transactionally coordinated `UPDATE` and `INSERT` statements.

```sql
BEGIN;

UPDATE fact_payments
SET
    amount = s.amount,
    source_version = s.source_version
FROM staging_payments AS s
WHERE fact_payments.payment_id = s.payment_id
  AND s.source_version > fact_payments.source_version;

INSERT INTO fact_payments (
    payment_id,
    amount,
    source_version
)
SELECT
    s.payment_id,
    s.amount,
    s.source_version
FROM staging_payments AS s
WHERE NOT EXISTS (
    SELECT 1
    FROM fact_payments AS t
    WHERE t.payment_id = s.payment_id
);

INSERT INTO pipeline_batch_commits (
    pipeline_id,
    batch_id,
    committed_at
)
VALUES (
    'payment_pipeline',
    'B1001',
    CURRENT_TIMESTAMP
);

COMMIT;
```

This assumes the staging dataset is deduplicated, the batch has not already committed, and competing writers are appropriately controlled.

**Important Redshift consideration:** Primary key, foreign key and unique constraints are informational rather than enforced. Therefore, the pipeline itself must preserve uniqueness.

### 8.2 Snowflake

A typical architecture is:

```text
Kafka / S3
     ↓
Snowpipe / Connector
     ↓
Raw table
     ↓
Streams and Tasks / Transformation job
     ↓
MERGE
     ↓
Curated table
```

Use stable event identities, deduplicated staging datasets, conditional source-version updates, transactional audit tables, and appropriately coordinated stream consumption.

```sql
MERGE INTO fact_payments AS t
USING (
    SELECT *
    FROM raw_payments
    WHERE batch_id = 'B1001'
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY payment_id
        ORDER BY source_version DESC,
                 event_id DESC
    ) = 1
) AS s
ON t.payment_id = s.payment_id

WHEN MATCHED
     AND s.source_version > t.source_version
THEN UPDATE SET
    amount = s.amount,
    source_version = s.source_version

WHEN NOT MATCHED THEN
    INSERT (
        payment_id,
        amount,
        source_version
    )
    VALUES (
        s.payment_id,
        s.amount,
        s.source_version
    );
```

Snowflake standard tables do not enforce primary key and unique constraints. Hybrid tables have different constraint enforcement behavior.

File-ingestion deduplication also should not be confused with business-event deduplication. Different files can contain the same logical payment.

### 8.3 Google BigQuery

BigQuery supports multiple approaches, including staging-table `MERGE`, multi-statement transactions, and Storage Write API stream offsets.

```sql
MERGE `finance.fact_payments` AS t
USING (
    SELECT *
    FROM `finance.staging_payments`
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY payment_id
        ORDER BY source_version DESC,
                 event_id DESC
    ) = 1
) AS s
ON t.payment_id = s.payment_id

WHEN MATCHED
     AND s.source_version > t.source_version
THEN UPDATE SET
    amount = s.amount,
    source_version = s.source_version

WHEN NOT MATCHED THEN
    INSERT (
        payment_id,
        amount,
        source_version
    )
    VALUES (
        s.payment_id,
        s.amount,
        s.source_version
    );
```

The BigQuery Storage Write API supports exactly-once append semantics using application-created streams and supplied stream offsets.

For example:

[data-warehouse-diagram:eos-write-api-offset]

The [BigQuery Storage Write API](https://docs.cloud.google.com/bigquery/docs/write-api-grpc) default stream provides at-least-once writes. Application-created committed streams with correctly managed offsets support exactly-once appends within that stream.

This does not automatically deduplicate the same logical event written through different streams or at different stream offsets.

### 8.4 Apache Iceberg

Iceberg provides atomic table snapshot commits and optimistic concurrency control.

Readers see a committed table snapshot rather than a partially updated collection of data files.

However, atomicity and idempotency are different properties.

If a Spark job appends the same 1,000 records twice, Iceberg can successfully commit two snapshots containing duplicate logical records.

Therefore, use:

- Stable event identities.
- Deduplicated source records.
- Conditional `MERGE INTO` operations.
- Optimistic concurrency conflict handling.
- Persistent streaming checkpoints.
- Snapshot and batch auditing.
- Safe orphan-file cleanup.

[Iceberg Spark MERGE](https://iceberg.apache.org/docs/latest/spark-writes/) requires that no more than one source record updates a particular target row.

Also, separate Iceberg tables do not automatically participate in a shared atomic transaction. Writing a target table and a separate batch ledger is not inherently atomic.

## 9. How do you make aggregate calculations idempotent?

Aggregate tables are particularly vulnerable to duplicate processing.

[data-warehouse-diagram:eos-aggregate-strategies]

Consider:

| event_id | transaction_date | amount |
| -------- | ---------------- | ------ |
| T101     | 2026-12-08       | ₹5,000 |
| T102     | 2026-12-08       | ₹3,000 |

The correct daily revenue is ₹8,000.

#### Incorrect approach

```sql
UPDATE daily_revenue
SET revenue = revenue + 8000
WHERE revenue_date = '2026-12-08';
```

Retrying this statement increases the revenue again.

#### Correct approach 1: Recompute affected aggregates

Maintain a deduplicated transaction fact table.

```sql
SELECT
    transaction_date,
    SUM(amount) AS revenue
FROM fact_transactions
WHERE transaction_date = '2026-12-08'
GROUP BY transaction_date;
```

Then replace the calculated value.

```sql
MERGE INTO daily_revenue AS t
USING daily_revenue_staging AS s
ON t.revenue_date = s.revenue_date

WHEN MATCHED THEN
    UPDATE SET revenue = s.revenue

WHEN NOT MATCHED THEN
    INSERT (revenue_date, revenue)
    VALUES (s.revenue_date, s.revenue);
```

Reprocessing the same fact-table snapshot produces the same result.

Ensure concurrent aggregation jobs cannot overwrite a newer aggregate with one derived from an older fact-table snapshot.

#### Correct approach 2: Maintain an atomic event ledger

If recomputing aggregates is expensive, maintain a ledger of applied transaction IDs.

```text
BEGIN TRANSACTION

Identify previously unapplied transactions
Apply their contributions to daily revenue
Record their event identities

COMMIT
```

The ledger and aggregate must be committed atomically.

#### Correct approach 3: Store batch-level contributions

| date  | batch_id | revenue |
| ----- | -------- | ------- |
| Dec 8 | B001     | ₹8,000  |
| Dec 8 | B002     | ₹12,000 |
| Dec 8 | B003     | ₹5,000  |

Each batch contribution is written using an idempotent key:

```text
date + batch_id
```

Total revenue:

**Batch contributions: 8,000 + 12,000 + 5,000 = 25,000.**

Retrying batch B002 replaces its existing contribution rather than adding another ₹12,000.

This works when batches represent non-overlapping logical events or have already undergone cross-batch event deduplication.

## 10. How do you ensure idempotency in SCD Type 2 dimensions?

A simple current-state `MERGE` is not sufficient for historical dimensions.

Consider a customer history:

| customer_sk | customer_id | city   | valid_from | valid_to | is_current |
| ----------- | ----------- | ------ | ---------- | -------- | ---------- |
| 101         | C001        | Delhi  | Jan 1      | Jun 1    | False      |
| 102         | C001        | Mumbai | Jun 1      | NULL     | True       |

Now suppose a CDC event indicates:

```text
Customer: C001
New city: Bangalore
Effective date: September 1
Event ID: E103
```

The pipeline must expire the Mumbai record and insert a new Bangalore version.

If the event is retried incorrectly, the warehouse may create multiple Bangalore versions or expire a record that was already created by the same event.

[data-warehouse-diagram:eos-scd-history]

A retry-safe SCD Type 2 design should:

- Preserve a stable source change-event identity.
- Use a stable version identifier.
- Detect whether the specific change has already been applied.
- Expire and insert records atomically where supported.
- Prevent multiple active records.
- Validate non-overlapping effective intervals.
- Reconstruct affected history when previously unseen historical changes arrive late.

A suitable logical version key could be:

```text
customer_id + source_change_event_id
```

Alternatively:

```text
customer_id + effective_timestamp + change_sequence
```

The surrogate key should remain stable once assigned to a historical version.

Importantly, unlike a current-state table, an SCD Type 2 pipeline cannot blindly ignore every event older than the latest source version. A previously unseen older event might represent a legitimate historical change that must be inserted into the correct validity interval.

## 11. How do you make batch pipelines and Airflow DAGs idempotent?

Consider a daily ingestion pipeline:

[data-warehouse-diagram:eos-batch-publication]

An Airflow task may be retried because of a timeout, worker termination, network failure or cluster failure.

The retry must operate on the same logical input.

### 11.1 Use deterministic batch IDs

```python
batch_id = f"{pipeline_name}_{data_interval_start}"
```

Avoid generating a random identity for each attempt.

```python
# Incorrect for logical batch identity:
batch_id = str(uuid.uuid4())
```

A random execution-attempt ID is useful for logging, but it should be separate from the logical batch ID.

### 11.2 Freeze the extraction boundaries

Suppose the previous watermark is 10:00 AM and the current upper watermark is 11:00 AM.

```sql
SELECT *
FROM source_orders
WHERE updated_at > :last_watermark
  AND updated_at <= :upper_watermark;
```

Persist both boundaries before executing the load.

If the job fails, retry the same range rather than calculating a new upper watermark.

For timestamp-based incremental extraction, a composite watermark, overlap window or consistent source snapshot may also be necessary to handle tied timestamps and late-visible transactions.

### 11.3 Use deterministic staging paths

```text
s3://data-lake/staging/
    orders/
        batch_id=2026-12-08-10/
            part-0001.parquet
            part-0002.parquet
            manifest.json
```

A retry should reuse validated immutable input or rebuild the staging dataset safely.

Do not blindly append additional files to a previously completed batch directory.

### 11.4 Use partition replacement when appropriate

For complete daily datasets, partition replacement can be simpler than row-level `MERGE`.

```sql
INSERT OVERWRITE TABLE daily_sales
PARTITION (sales_date = '2026-12-08')
SELECT *
FROM staging_sales;
```

This can be idempotent when:

- The input contains the complete intended partition.
- The replacement is atomic.
- Partition boundaries remain consistent.
- Concurrent writers are controlled.
- The retry uses the same input snapshot.

This is particularly useful for daily reporting tables and periodic snapshot fact tables.

Do not overwrite an entire partition using a partial incremental dataset, because valid existing records could be lost.

## 12. End-to-end production architecture

For a large-scale enterprise CDC pipeline, I would design multiple independent layers of protection.

[data-warehouse-diagram:eos-layered-platform]

| Layer           | Reliability responsibility                     |
| --------------- | ---------------------------------------------- |
| Source database | Durable committed transactions                 |
| Debezium        | Resumable CDC and stable change identity       |
| Kafka           | Durable event transport and replay             |
| Bronze          | Recoverable raw history                        |
| Silver          | Deduplication and transformation               |
| Gold            | Correct business-level outcomes                |
| Control plane   | Durable processing progress                    |
| Observability   | Detect missing, duplicate or inconsistent data |

The raw layer may intentionally preserve multiple copies of received events for auditing. Exactly-once business outcomes are enforced in the curated layer.

## 13. Performance and cost trade-offs

Idempotency introduces additional computational, storage and operational overhead.

| Technique              | Benefit                                  | Cost or limitation                     |
| ---------------------- | ---------------------------------------- | -------------------------------------- |
| Append-only ingestion  | High write throughput                    | Duplicate handling required downstream |
| MERGE                  | Retry-safe inserts and updates           | Target scans and file rewrites         |
| Event ledger           | Persistent deduplication                 | Additional storage and lookups         |
| Stateful deduplication | Low-latency duplicate filtering          | State-store overhead                   |
| Large transactions     | Stronger atomicity                       | Locking and resource contention        |
| Partition overwrite    | Efficient full-partition replacement     | Requires complete partition data       |
| Version checks         | Protect current state from stale updates | Additional metadata                    |
| Two-phase commit       | Cross-system coordination                | Complexity and reduced availability    |

#### Example: Processing 100 million events per day

Suppose:

- Daily volume: 100 million events.
- Duplicate rate: 1%.
- Deduplication identity: 64 bytes of estimated raw state.
- Retention period: 30 days.

The approximate storage overhead for 3 billion event identities would be:

**Raw identity storage = 100,000,000 identities/day × 30 days × 64 bytes/identity**

**= 192 GB in decimal units, before database and replication overhead.**

This excludes database indexes, metadata, replication and other overhead.

#### Estimated raw identity storage by retention period

| Retention | Modeled raw bytes at 100 million unique identities/day |
| --- | --- |
| 1 day | 6.4 GB |
| 7 days | 44.8 GB |
| 14 days | 89.6 GB |
| 30 days | 192 GB |
| 90 days | 576 GB |

Decimal-unit sizing assumes 64 raw bytes per unique identity. The illustrative 1% duplicate rate is not subtracted in this conservative model; if the daily volume includes repeated identities, measure the actual distinct count. Indexes, replication and format overhead add storage.

For high-volume systems, I would combine:

1. Short-term streaming deduplication.
2. Persistent event identities in the target fact table.
3. Source-version checks for current-state tables.
4. Durable batch metadata.
5. Raw event retention for reconciliation and recovery.

This provides stronger protection without necessarily maintaining an unlimited standalone event ledger.

## 14. How do you validate exactly-once outcomes?

Exactly-once guarantees should be demonstrated through automated testing and data reconciliation, not merely assumed from the architecture.

### 14.1 Check target-key uniqueness

```sql
SELECT
    payment_id,
    COUNT(*) AS record_count
FROM fact_payments
GROUP BY payment_id
HAVING COUNT(*) > 1;
```

Expected result: zero records for a table whose grain is one row per payment.

### 14.2 Reconcile source and target

```sql
SELECT
    COUNT(*) AS total_records,
    COUNT(DISTINCT payment_id) AS unique_payments,
    SUM(amount) AS total_amount
FROM fact_payments;
```

Compare these metrics against the appropriate deduplicated source dataset, using the same source cutoff and business filters.

For CDC pipelines, event counts and current-state row counts are not necessarily equal. Inserts, updates and deletes must be reconciled according to their semantics.

### 14.3 Test idempotency explicitly

Execute the same batch repeatedly.

| Execution        | Target records | Total amount |
| ---------------- | -------------- | ------------ |
| First execution  | 10,000         | ₹50,00,000   |
| Second execution | 10,000         | ₹50,00,000   |
| Third execution  | 10,000         | ₹50,00,000   |
| Fourth execution | 10,000         | ₹50,00,000   |

The business result should remain unchanged.

### 14.4 Perform fault-injection testing

#### Production reliability test checklist

- Crash before the target write.
- Crash during the target transaction.
- Crash after the target commit but before checkpoint completion.
- Lose the warehouse commit acknowledgement.
- Retry an already completed batch.
- Deliver duplicate CDC events at different Kafka offsets.
- Deliver old events after newer events.
- Deliver an old update after a delete.
- Run concurrent batches against the same keys.
- Rebalance the Kafka consumer group.
- Restart Spark from an existing checkpoint.
- Backfill a range overlapping live ingestion.
- Recover after an extended source outage.
- Test partial completion across multiple target tables.

### 14.5 Monitor production metrics

| Metric                          | Purpose                                            |
| ------------------------------- | -------------------------------------------------- |
| Source consumer lag             | Detect processing delays                           |
| Duplicate event rate            | Identify excessive source or transport duplication |
| Stale event count               | Detect out-of-order delivery                       |
| Target duplicate keys           | Detect idempotency violations                      |
| Batch retry count               | Identify unstable jobs                             |
| Offset reconciliation           | Detect incomplete or skipped input ranges          |
| Checkpoint age                  | Detect stalled streaming progress                  |
| Target commit failures          | Identify transaction or infrastructure problems    |
| Source-target amount difference | Detect financial inconsistencies                   |
| Quarantined records             | Detect malformed or conflicting source data        |
| Late event count                | Evaluate watermark suitability                     |

For financial systems, I would prioritize control totals and transaction-level reconciliation in addition to simple row-count comparisons.

## 15. Common mistakes in implementing exactly-once pipelines

| Mistake                                                  | Consequence                                     |
| -------------------------------------------------------- | ----------------------------------------------- |
| Assuming MERGE is always idempotent                      | Repeated additive updates                       |
| Committing offsets before data                           | Silent data loss                                |
| Using random event IDs on every retry                    | Duplicate logical records                       |
| Using timestamps as unique event IDs                     | Legitimate events accidentally discarded        |
| Comparing Kafka offsets across partitions                | Incorrect event ordering                        |
| Deduplicating only within one batch                      | Cross-batch duplicates                          |
| Depending on unenforced primary keys                     | Duplicate target records                        |
| Physically deleting records without version tracking     | Resurrection of deleted records                 |
| Deleting Spark checkpoints casually                      | Unexpected replay or data loss                  |
| Keeping only the latest CDC event for historical tables  | Lost history                                    |
| Assuming Kafka transactions include warehouse commits    | Incorrect exactly-once guarantees               |
| Writing data and audit records in unrelated transactions | Inconsistent processing state                   |
| Using watermarking as permanent deduplication            | Unrecognized duplicates or dropped late records |
| Retrying non-deterministic transformations               | Different results for identical inputs          |

## 16. Important interview follow-up: Is end-to-end exactly-once processing really possible?

Yes, within a clearly defined system boundary and under explicit assumptions.

For a pipeline to guarantee exactly-once business outcomes, the following conditions are necessary:

[data-warehouse-diagram:eos-guarantee-boundary]

However, if the pipeline includes multiple independent databases, external REST APIs, email notifications, payment processing or other irreversible side effects, every such side effect must have its own idempotency or transaction mechanism.

A warehouse transaction does not automatically make an external API call exactly-once.

Exactly-once is therefore a property of the complete processing design, not simply a feature enabled by one configuration parameter.

## 17. Interview-ready answer

> In production data warehouse pipelines, I generally design for at-least-once delivery with exactly-once business outcomes rather than assuming that every message will be delivered only once.
>
> I assign stable event IDs, define target business keys according to the table grain, and use deduplicated, retry-safe MERGE operations. For mutable records, I maintain source-version information so that duplicate or out-of-order events cannot overwrite newer data.
>
> If a job successfully commits data but fails before updating its checkpoint, the same batch may be replayed. Since the target write is idempotent, replay does not create duplicate records or incorrectly increment business metrics.
>
> Where the target supports suitable transactions, I atomically commit the target data together with source offsets or a processed-batch ledger. Otherwise, I commit target data first and advance the source checkpoint only after the target commit succeeds.
>
> In Spark Structured Streaming, I use durable checkpoints and implement idempotency inside foreachBatch because checkpointing alone does not guarantee exactly-once writes to arbitrary external systems.
>
> I also preserve raw CDC events, handle deletes through version-aware tombstones, control concurrent writers, and validate reliability through source-target reconciliation and fault-injection testing.
>
> The objective is not to ensure that every computation executes exactly once. The objective is to ensure that every logical business event has exactly one intended effect on the final warehouse state, regardless of retries, failures or reprocessing.

The SQL and Spark examples above illustrate architectural patterns rather than a complete deployable application. Exact transaction syntax, constraint enforcement, connector configuration and concurrency guarantees must be adapted to the chosen warehouse.

**The golden rule of reliable data engineering: design every pipeline assuming that any step can fail and any input can be processed again.**
