# A CDC pipeline has missed several hours of updates. How would you recover?

## 1. Understanding the problem

When a Change Data Capture (CDC) pipeline misses several hours of updates, the primary objective is to recover all missing inserts, updates, and deletes while maintaining data consistency, preventing duplicate records, and ensuring that historical events do not overwrite newer data.

I would not immediately restart the connector or perform a full reload. First, I would determine where the data loss occurred and whether the missing changes remain recoverable.

Consider the following production architecture using PostgreSQL, Debezium, Kafka, Spark, and a data warehouse.

[data-warehouse-diagram:cdc-gap-architecture]

The failure could occur at any layer:

| Failure point        | Possible cause                              |
| -------------------- | ------------------------------------------- |
| Source database      | Transaction logs expired                    |
| Debezium connector   | Connector stopped or incorrect offsets      |
| Kafka                | Retention expiry or failed event publishing |
| Spark/Flink consumer | Incorrect checkpoint or skipped offsets     |
| Transformation layer | Records incorrectly filtered                |
| Data warehouse       | Failed MERGE or incomplete transaction      |
| Error handling       | Records redirected to a dead-letter queue   |

The recovery strategy depends on which layer has lost the data.

## 2. How would you identify the missing time or offset range?

### 2.1 Establish the incident timeline

Suppose the CDC pipeline stopped correctly processing records at 10 AM and resumed at 2 PM.

| Metric                        | Example            |
| ----------------------------- | ------------------ |
| Last known healthy processing | 10:00 AM           |
| Failure window                | 10:00 AM–2:00 PM   |
| Pipeline resumed              | 2:00 PM            |
| Missing duration              | 4 hours            |
| Average event rate            | 50,000 events/hour |
| Estimated missing events      | 200,000            |

However, timestamps alone are not sufficient to establish the precise recovery boundary.

[data-warehouse-diagram:cdc-gap-timeline]

I would collect:

- Source transaction log positions.
- Kafka Connect source offsets.
- Kafka partition offsets.
- Consumer group committed offsets.
- Spark or Flink checkpoint information.
- Last successfully committed warehouse batch.
- Connector logs, application logs, and dead-letter queue records.

### 2.2 Identify source transaction positions

Every CDC source has a mechanism for identifying its position in the transaction log.

| Database   | Transaction position                  |
| ---------- | ------------------------------------- |
| PostgreSQL | LSN — Log Sequence Number             |
| MySQL      | Binlog filename and position, or GTID |
| Oracle     | SCN — System Change Number            |
| SQL Server | LSN                                   |
| Kafka      | Topic, partition and offset           |

For PostgreSQL, I would inspect the replication slot:

```sql
SELECT
    slot_name,
    active,
    restart_lsn,
    confirmed_flush_lsn,
    wal_status,
    pg_wal_lsn_diff(
        pg_current_wal_lsn(),
        restart_lsn
    ) AS retained_wal_bytes
FROM pg_replication_slots
WHERE slot_type = 'logical';
```

Important fields:

| Field                 | Purpose                                                   |
| --------------------- | --------------------------------------------------------- |
| `restart_lsn`         | Oldest WAL position that the slot may still require       |
| `confirmed_flush_lsn` | Position acknowledged by the logical replication consumer |
| `active`              | Whether the replication slot is currently active          |
| `wal_status`          | Whether required WAL files remain available               |
| `retained_wal_bytes`  | Approximate WAL retention distance in bytes               |

The connector's acknowledged source position does not necessarily mean that the target warehouse has successfully applied those events. I would compare it against downstream processing checkpoints. WAL distance is a byte-distance diagnostic, not a row count or proof every required segment remains decodable. Match wal_status availability to the deployed PostgreSQL release. [PostgreSQL replication slots](https://www.postgresql.org/docs/current/view-pg-replication-slots.html).

### 2.3 Identify Kafka offset ranges

Kafka offsets are maintained independently for each partition.

Suppose the missing event ranges have been identified as follows:

| Partition | Start offset | End offset (exclusive) | Offset span |
| --------- | ------------ | ---------------------- | ----------- |
| 0         | 100,000      | 150,000                | 50,000      |
| 1         | 200,000      | 260,000                | 60,000      |
| 2         | 300,000      | 345,000                | 45,000      |
| 3         | 400,000      | 445,000                | 45,000      |
| **Total** |              |                        | **200,000** |

The offset span represents the number of offset positions, not necessarily the exact number of CDC records, because compaction, transactional records, and other gaps can affect the count.

I would obtain consumer group information using:

```bash
kafka-consumer-groups.sh \
  --bootstrap-server kafka:9092 \
  --describe \
  --group warehouse-cdc-consumer
```

Example output:

| Partition | Current offset | Log end offset | Lag |
| --- | --- | --- | --- |
| 0 | 150000 | 180000 | 30000 |
| 1 | 260000 | 280000 | 20000 |
| 2 | 345000 | 355000 | 10000 |
| 3 | 445000 | 485000 | 40000 |

An important production consideration is that **zero consumer lag does not guarantee data completeness**.

[data-warehouse-diagram:cdc-gap-lag]

A consumer might have committed its offsets even though:

- The warehouse write failed.
- Records were incorrectly filtered.
- Events were sent to a dead-letter queue.
- A batch was only partially processed.
- An incorrect checkpoint caused offsets to be skipped.

### 2.4 Compare ingestion audit records

Ideally, every successful batch should maintain an audit record containing:

[data-warehouse-diagram:cdc-gap-audit]

I would use these audit records to determine the last contiguous range that was successfully persisted to the target.

This is more reliable than simply checking the maximum processed timestamp or maximum offset.

### 2.5 Map timestamps to Kafka offsets

If the exact offsets are unavailable but the approximate failure timestamps are known, I can use the Kafka Consumer API.

```java
Map<TopicPartition, Long> timestamps = new HashMap<>();

for (TopicPartition partition : partitions) {
    timestamps.put(partition, failureStartTimestamp);
}

Map<TopicPartition, OffsetAndTimestamp> offsets =
    consumer.offsetsForTimes(timestamps);
```

The `offsetsForTimes()` API identifies the earliest offset whose Kafka timestamp is at least the requested timestamp. Handle a null lookup explicitly and distinguish broker record time from source transaction time. [Kafka timestamp lookup](https://kafka.apache.org/42/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html).

However, there are several complications:

- Kafka message time may differ from database transaction time.
- A connector may publish events several minutes after the source transaction.
- Events may arrive out of order.
- Long-running database transactions may cross the incident boundaries.
- Timestamp-based lookup may return no offset.

Therefore, I would use a slightly wider recovery window and eliminate duplicate events through idempotent processing.

For example:

[data-warehouse-diagram:cdc-gap-overlap]

The overlap should be determined by observed pipeline delays and transaction durations rather than an arbitrary fixed interval.

**Reprocessing some existing records safely is preferable to permanently missing records.**

## 3. How would you choose the recovery strategy?

I would follow this decision hierarchy.

[data-warehouse-diagram:cdc-gap-strategy]

Prefer the least disruptive recovery method that can satisfy the required data completeness guarantees.

| Situation                                           | Recovery strategy                                                |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| Consumer missed events, but Kafka retains them      | Kafka replay                                                     |
| Kafka events expired, but raw archive exists        | Replay archived CDC events                                       |
| Connector missed events, but transaction logs exist | Resume CDC from valid source position                            |
| Primary logs expired, but backups contain them      | Recover using archived logs or backup environment                |
| Logs unavailable, affected keys known               | Partial snapshot                                                 |
| Logs unavailable, affected records unknown          | Full snapshot and reconciliation                                 |
| Historical events permanently unavailable           | Restore current state and explicitly report historical data loss |

## 4. Can you replay events from Kafka?

Yes. If Kafka still retains the missing CDC events, replaying Kafka is generally the preferred recovery mechanism.

It avoids querying the operational database and allows recovery to be performed independently of the CDC connector.

### 4.1 Verify Kafka retention

First, I would inspect the topic configuration.

```bash
kafka-configs.sh \
  --bootstrap-server kafka:9092 \
  --entity-type topics \
  --entity-name db.public.orders \
  --describe
```

Important configurations include:

| Configuration         | Purpose                                             |
| --------------------- | --------------------------------------------------- |
| `retention.ms`        | Time-based retention                                |
| `retention.bytes`     | Size-based retention per partition                  |
| `cleanup.policy`      | Delete, compact, or both                            |
| `delete.retention.ms` | Retention period for tombstones on compacted topics |

Suppose Kafka has seven days of retention and the incident happened four hours ago. The missing events may still be available.

However, if the topic uses log compaction, intermediate updates for a particular key might already have been removed. Therefore, a compacted topic should not be treated as a guaranteed complete historical event archive.

### 4.2 Verify earliest and latest offsets

I would compare the requested recovery offsets with the available offsets in each partition.

| Partition | Earliest available | Required start | Recoverable? |
| --------- | ------------------ | -------------- | ------------ |
| 0         | 80,000             | 100,000        | Yes          |
| 1         | 180,000            | 200,000        | Yes          |
| 2         | 320,000            | 300,000        | No — partial |
| 3         | 380,000            | 400,000        | Yes          |

Partition 2 has already lost part of the requested range.

[data-warehouse-diagram:cdc-gap-availability]

That means Kafka alone cannot guarantee complete recovery. I would recover the available events from Kafka and investigate another source for the unavailable portion.

### 4.3 Approach A: Reset the existing consumer group's offsets

For a conventional Kafka consumer, I can reset its committed offsets.

First, stop all consumers belonging to the affected group.

Then perform a dry run:

```bash
kafka-consumer-groups.sh \
  --bootstrap-server kafka:9092 \
  --group warehouse-cdc-consumer \
  --topic db.public.orders:0 \
  --reset-offsets \
  --to-offset 100000 \
  --dry-run
```

After validating the proposed offsets:

```bash
kafka-consumer-groups.sh \
  --bootstrap-server kafka:9092 \
  --group warehouse-cdc-consumer \
  --topic db.public.orders:0 \
  --reset-offsets \
  --to-offset 100000 \
  --execute
```

Repeat this for the other affected partitions and restart the consumer.

The offset-reset commands are operational examples for an inactive conventional consumer group, not actions performed here. Record old offsets and review every partition-specific reset first; this does not alter a Spark checkpoint.

**Advantages:**

- Simple implementation.
- Reuses the existing pipeline.
- No additional recovery application required.

**Disadvantages:**

- Interrupts the production consumer.
- Reprocesses already successful records.
- May generate duplicate downstream side effects.
- Can temporarily increase consumer lag.

Also, resetting Kafka consumer offsets is not sufficient for frameworks that independently maintain processing progress.

For example, Spark Structured Streaming normally resumes from its checkpoint rather than relying on Kafka consumer group committed offsets.

### 4.4 Approach B: Create an independent recovery pipeline

This is generally my preferred production approach when the pipeline has already resumed processing current events.

The recovery pipeline reads only the affected offset ranges and writes events into a separate staging area.

The production pipeline continues processing new events without interruption.

[data-warehouse-diagram:cdc-gap-parallel-replay]

### 4.5 Implement bounded Kafka replay using PySpark

Spark supports batch Kafka reads with explicit inclusive startingOffsets and exclusive endingOffsets. [Spark Kafka integration](https://spark.apache.org/docs/latest/structured-streaming-kafka-integration.html).

```python
import json
from pyspark.sql import functions as F

topic = "db.public.orders"
starting_offsets = {topic: {"0": 100000, "1": 200000, "2": 300000, "3": 400000}}
ending_offsets = {topic: {"0": 150000, "1": 260000, "2": 345000, "3": 445000}}

def stage_recovery(spark, *, recovery_id, cluster_id, topic_generation):
    # Use an isolated Spark session/application for each recovery run.
    # Manifest identities must be verified against the live cluster/topic.
    # Target table already exists with the schema below; serialize writers per run.
    recovery_df = (
        spark.read.format("kafka")
        .option("kafka.bootstrap.servers", "kafka:9092")
        .option("subscribe", topic)
        .option("startingOffsets", json.dumps(starting_offsets))
        .option("endingOffsets", json.dumps(ending_offsets))
        .option("failOnDataLoss", "true")
        .option("includeHeaders", "true")
        .option("kafka.isolation.level", "read_committed")
        .load()
    )
    staged_df = recovery_df.select(
        F.lit(recovery_id).alias("recovery_id"),
        F.lit(cluster_id).alias("kafka_cluster_id"),
        F.lit(topic_generation).alias("topic_generation"),
        "topic", "partition", "offset", "timestamp", "headers",
        F.col("key").alias("raw_key"),
        F.col("value").alias("raw_value"),
    )
    staged_df.createOrReplaceTempView("bounded_recovery_batch")
    spark.sql("""
        MERGE INTO lakehouse.recovery.kafka_events t
        USING bounded_recovery_batch s
        ON t.recovery_id = s.recovery_id
           AND t.kafka_cluster_id = s.kafka_cluster_id
           AND t.topic_generation = s.topic_generation
           AND t.topic = s.topic
           AND t.partition = s.partition
           AND t.offset = s.offset
        WHEN NOT MATCHED THEN INSERT *
    """)
    # Reconcile this persisted run against its expected event inventory before
    # decoding envelopes or advancing recovery progress. Return durable data.
    return spark.table("lakehouse.recovery.kafka_events").filter(
        (F.col("recovery_id") == recovery_id)
        & (F.col("kafka_cluster_id") == cluster_id)
        & (F.col("topic_generation") == topic_generation)
        & (F.col("topic") == topic)
    )
```

The completed example retains binary keys/values and headers without prematurely casting them to text, including null-valued Kafka tombstones. Apply JSON, Avro or Protobuf decoding with the correct writer schema afterward. An actual CDC delete envelope and a Kafka compaction tombstone are different records and need distinct validation rules. The target Iceberg staging schema must match the projected fields.

It also assumes the requested ranges remain available. For the earlier example where partition 2 has expired offsets, this job should fail rather than silently skip missing data.

### Why use a bounded batch read?

- Explicit recovery boundaries.
- No modification of production checkpoints.
- Recovery jobs can be independently audited.
- Easier testing and reconciliation.
- Predictable resource requirements.
- Failed recovery batches can be retried.

The staging MERGE uses recovery run plus cluster/topic-lifecycle/partition/offset identity so retrying the same immutable run does not append duplicate staging rows. Require verified non-NULL manifest identities, one writer per run and unchanged raw bytes for repeated coordinates; conflicting payloads are an incident. Deduplicate source-event identity again when a connector republishes at different Kafka offsets. read_committed intentionally excludes aborted/uncommitted records; reconcile the intended committed-event inventory. failOnDataLoss detects some unavailable ranges but cannot prove that compaction retained every historical event.

### 4.6 Replay through the original transformation logic

Raw events should pass through the appropriate transformation logic again.

For example:

[data-warehouse-diagram:cdc-gap-transform]

I would also verify whether business logic changed after the original incident. Historical replay may require historical transformation rules, reference data or SCD dimension versions rather than today's logic.

## 5. What happens if the source transaction logs have expired?

This is a more serious scenario, particularly if the CDC connector stopped before publishing events to Kafka.

Consider the following:

Illustrative timeline

The CDC connector last processed changes at 10 AM, but the earliest retained source log starts at 12 PM.

The connector cannot resume normally from its original position.

[data-warehouse-diagram:cdc-gap-log-gap]

### 5.1 Database-specific scenarios

| Database   | Failure scenario                                                      |
| ---------- | --------------------------------------------------------------------- |
| PostgreSQL | Required WAL segments removed or logical replication slot invalidated |
| MySQL      | Required binary logs purged                                           |
| Oracle     | Required online or archived redo logs unavailable                     |
| SQL Server | Required CDC change records removed by cleanup                        |

For PostgreSQL, Debezium might fail because the stored WAL position is no longer recoverable.

Some Debezium connectors support snapshot modes such as when_needed when the stored source position is unavailable. Confirm connector/version, slot and snapshot consistency prerequisites before using it; this is not event-history restoration. [Debezium PostgreSQL recovery and snapshots](https://debezium.io/documentation/reference/stable/connectors/postgresql.html).

However, I would not automatically enable such a recovery behavior without considering its downstream impact.

A snapshot can restore current table contents, but it cannot necessarily restore historical change events.

### 5.2 Search for alternative historical data sources

Before performing a snapshot, I would investigate:

| Alternative source           | What it could recover          |
| ---------------------------- | ------------------------------ |
| Archived WAL or binlogs      | Historical database changes    |
| Kafka raw event archive      | Original CDC events            |
| S3/GCS bronze layer          | Previously persisted events    |
| Database audit tables        | Historical modifications       |
| Application event logs       | Some business transactions     |
| Transactional outbox         | Application-level events       |
| Database backups and PITR    | Historical database states     |
| Secondary replication system | Independently captured changes |

Archived database logs are not always directly consumable by a CDC connector. For example, PostgreSQL WAL recovery and logical decoding have different prerequisites.

Depending on the database, I might need to restore a separate database instance, reconstruct historical states, or use a specialized log recovery mechanism.

I would avoid restoring the production source database to an earlier point because doing so could destroy valid newer transactions.

### 5.3 Understand the limitations of snapshot recovery

Suppose an account experienced these changes during the missing interval:

| Time     | Operation      | Account balance |
| -------- | -------------- | --------------- |
| 9:00 AM  | Existing state | ₹10,000         |
| 10:30 AM | Deposit        | ₹15,000         |
| 11:30 AM | Withdrawal     | ₹12,000         |
| 12:30 PM | Deposit        | ₹20,000         |
| 2:00 PM  | Snapshot       | ₹20,000         |

A snapshot at 2 PM only returns the current balance of ₹20,000.

It does not reveal:

- The individual deposits.
- The intermediate balances.
- The withdrawal.
- The original transaction timestamps.
- The number of modifications.

This distinction is particularly important for financial systems.

| Recovery objective             | Is a current snapshot sufficient? |
| ------------------------------ | --------------------------------- |
| Current customer attributes    | Generally yes                     |
| Latest order status            | Generally yes                     |
| Current account balance        | Potentially, after reconciliation |
| Complete transaction history   | No                                |
| Historical SCD Type 2 versions | No                                |
| Regulatory audit trail         | No                                |
| Historical event-based metrics | No                                |

**Recovering the latest state is not the same as recovering all missed CDC events.**

[data-warehouse-diagram:cdc-gap-state-history]

If no historical data source exists, I would explicitly classify that part of the incident as irreversible historical data loss rather than claim that the snapshot provided full recovery.

## 6. Would you perform a partial or full snapshot?

The decision depends on whether the affected records can be identified reliably, the size of the source tables, and the required recovery guarantees.

### 6.1 Partial snapshot

A partial snapshot extracts only affected records, tables, tenants, or primary-key ranges from the source database.

I would prefer a partial snapshot when:

- The incident window is known.
- Only a subset of tables is affected.
- The source maintains reliable modification timestamps.
- Affected primary keys can be identified.
- Source tables are very large.
- The production database cannot tolerate a full table scan.

### Example: Recovering an orders table

Suppose the `orders` table contains 500 million records, but approximately 200,000 records were modified during the incident.

A full snapshot would be unnecessarily expensive if the affected records can be identified reliably.

```sql
SELECT order_id, customer_id, order_status, order_amount,
    order_date, currency_code, legal_entity_id, created_at, updated_at
FROM orders
WHERE updated_at >= TIMESTAMP '2026-12-13 09:45:00'
  AND updated_at < TIMESTAMP '2026-12-13 14:15:00';
```

However, this query has a significant limitation.

Suppose an order was modified at 11 AM during the incident and subsequently modified at 3 PM.

Its current `updated_at` value is 3 PM, so the above query would exclude it.

For current-state recovery, a safer extraction may be:

```sql
SELECT order_id, customer_id, order_status, order_amount,
    order_date, currency_code, legal_entity_id, created_at, updated_at
FROM orders
WHERE updated_at >= TIMESTAMP '2026-12-13 09:45:00';
```

This deliberately includes records modified after the incident. The extraction should use a consistent database snapshot and be coordinated with an explicit CDC recovery boundary.

I would use this method only if `updated_at` is reliably maintained for every relevant change.

[data-warehouse-diagram:cdc-gap-timestamp-filter]

### 6.2 Identify affected primary keys using audit tables

If the source maintains an independent audit table, I can identify affected keys more accurately.

```sql
SELECT DISTINCT order_id
FROM order_audit
WHERE change_timestamp >= '2026-12-13 10:00:00'
  AND change_timestamp <  '2026-12-13 14:00:00';
```

Then retrieve the current state of those records.

```sql
SELECT o.order_id, o.customer_id, o.order_status, o.order_amount,
    o.order_date, o.currency_code, o.legal_entity_id, o.created_at, o.updated_at
FROM orders o
JOIN affected_order_ids a ON o.order_id = a.order_id;
```

This approach is particularly useful when records have been updated multiple times after the failure.

It can also help identify deleted records if the audit table retains deleted primary keys.

### 6.3 The problem of hard deletes

Consider the following source operations during the incident:

| Order ID | Operation |
| -------- | --------- |
| 101      | INSERT    |
| 102      | UPDATE    |
| 103      | DELETE    |

A partial snapshot from the current source table returns orders 101 and 102.

Order 103 no longer exists.

If the target warehouse still contains order 103, an ordinary snapshot upsert will not remove it.

To recover missing deletes, I would use one or more of the following mechanisms:

- Database audit tables.
- Soft-delete flags.
- Archived delete events.
- Deleted-record tracking tables.
- Source-to-target primary-key reconciliation.
- A complete snapshot of the affected key range followed by an anti-join.

Example:

```sql
SELECT t.order_id
FROM target_orders t
LEFT JOIN source_order_keys s
    ON t.order_id = s.order_id
WHERE s.order_id IS NULL
  AND t.is_deleted = FALSE;
```

This identifies target records that do not exist in the source.

However, `source_order_keys` must represent the complete authoritative key set for the reconciliation scope at a consistent recovery boundary. I must not compare the entire target against a partial snapshot containing only modified records.

Otherwise, I could accidentally delete millions of valid records.

[data-warehouse-diagram:cdc-gap-delete-scope]

### 6.4 Full snapshot

A full snapshot extracts the entire current state of an affected source table or database.

I would choose a full snapshot when:

- The missing transaction range cannot be established.
- Source logs are permanently unavailable.
- There is no reliable modification timestamp.
- Affected primary keys cannot be identified.
- Missing deletes cannot be isolated.
- Existing target data is broadly inconsistent.
- The affected table is reasonably small.

Consider a customer table:

[data-warehouse-diagram:cdc-gap-full-snapshot]

In this scenario, a full snapshot followed by reconciliation may provide stronger current-state correctness guarantees.

### Full snapshot recovery architecture

[data-warehouse-diagram:cdc-gap-shadow]

I would generally avoid truncating the production target and directly reloading it.

A safer approach is to extract into staging, validate the snapshot, apply a controlled repair or build a shadow target, and publish the result only after reconciliation.

### 6.5 Maintain consistency between snapshot and live CDC

Suppose the snapshot takes two hours.

During those two hours, the source database continues receiving modifications.

A naive snapshot could miss those changes or overwrite newer target values.

The recovery process must establish a consistent boundary.

The snapshot represents state at B. Changes after B are retained and subsequently applied.

The implementation would be:

1. Establish a database-supported consistent snapshot and CDC log boundary.
2. Ensure that subsequent CDC events are being captured or buffered.
3. Read the source snapshot into staging.
4. Reconcile and apply the snapshot.
5. Apply CDC events after the snapshot boundary.
6. Catch up with the live processing position.
7. Validate the recovered target.

The snapshot boundary should be established through the database or connector's supported consistency mechanism. Simply reading the current timestamp or LSN and then independently starting a query is not sufficient to guarantee consistency.

[data-warehouse-diagram:cdc-gap-snapshot-boundary]

### 6.6 Debezium incremental snapshots

Debezium supports incremental snapshots for supported connectors, which can recover selected tables while normal CDC streaming continues.

The mechanism generally involves:

- Dividing tables into primary-key chunks.
- Opening a snapshot window.
- Reading the rows belonging to a chunk.
- Detecting conflicting streaming events for the same keys.
- Suppressing stale snapshot records where necessary.
- Continuing with subsequent chunks.

This reduces conflicts between snapshot reads and concurrent database changes. Check connector support and DDL restrictions during the snapshot. [Debezium incremental snapshots](https://debezium.io/documentation/reference/stable/connectors/postgresql.html).

An illustrative Debezium signaling request is:

```sql
INSERT INTO debezium_signal (
    id,
    type,
    data
)
VALUES (
    'recovery-orders-001',
    'execute-snapshot',
    '{
        "data-collections": ["public.orders"],
        "type": "incremental"
    }'
);
```

The signaling table, connector configuration and snapshot capabilities must be configured appropriately.

An incremental snapshot does not reconstruct previously lost historical events or automatically identify records that were deleted before the snapshot started.

### 6.7 Partial snapshot vs. full snapshot

| Criteria                   | Partial snapshot              | Full snapshot                       |
| -------------------------- | ----------------------------- | ----------------------------------- |
| Source database load       | Lower                         | Higher                              |
| Recovery duration          | Generally shorter             | Generally longer                    |
| Network consumption        | Lower                         | Higher                              |
| Scope                      | Selected records or tables    | Entire affected dataset             |
| Requires affected keys     | Usually                       | No                                  |
| Missing delete detection   | More difficult                | Easier through reconciliation       |
| Current-state completeness | Depends on selection accuracy | Stronger with consistent extraction |
| Historical event recovery  | Not guaranteed                | Not guaranteed                      |
| Operational complexity     | Higher selection complexity   | Higher resource requirements        |

For a large production table, I would prefer a partial or chunked incremental snapshot whenever its scope can be established reliably.

## 7. How would you prevent overwriting newer records?

This is one of the most important considerations in CDC recovery.

When historical events are replayed after the production pipeline resumes, events can arrive in an order different from their original transaction order.

### 7.1 Understand the stale-update problem

Consider the following changes to order 101.

| Source time | Status    | Source version | Processing status |
| ----------- | --------- | -------------- | ----------------- |
| 9 AM        | CREATED   | 100            | Applied           |
| 11 AM       | CONFIRMED | 200            | Missed            |
| 1 PM        | SHIPPED   | 300            | Missed            |
| 3 PM        | DELIVERED | 400            | Applied           |

At 4 PM, the recovery pipeline replays the 11 AM and 1 PM events.

Without version-aware processing:

[data-warehouse-diagram:cdc-gap-stale-state]

The target must preserve version 400.

The older events can still be retained in a historical event table, but they must not overwrite the latest-state table.

### 7.2 Store source sequence information

I would maintain CDC metadata in the target table.

```sql
CREATE TABLE orders_current (
    order_id          BIGINT NOT NULL,
    customer_id       BIGINT,
    order_status      VARCHAR(50),
    order_amount      DECIMAL(18,2),
    order_date        DATE,
    currency_code     VARCHAR(3),
    legal_entity_id   VARCHAR(100),
    source_version    DECIMAL(38,0) NOT NULL,
    source_commit_ts  TIMESTAMP,
    kafka_cluster_id  VARCHAR(200),
    topic_generation  VARCHAR(200),
    kafka_topic       VARCHAR(200),
    kafka_partition   INTEGER,
    kafka_offset      BIGINT,
    is_deleted        BOOLEAN NOT NULL DEFAULT FALSE,
    processed_at      TIMESTAMP
);
```

The important field is source_version, a normalized comparable ordering value in this illustrative schema. The expanded payload includes date, currency and legal entity so later financial reconciliation and updates do not silently lose those fields. Enforce unique non-NULL keys, version and deletion flags in the actual write path; file/lakehouse DDL alone does not necessarily enforce uniqueness. order_id is assumed globally unique within this example's declared scope; use the full tenant/entity key otherwise.

Possible sources of ordering information include:

| Metadata                     | Suitability                                          |
| ---------------------------- | ---------------------------------------------------- |
| Database LSN                 | Strong when combined with required ordering metadata |
| Oracle SCN                   | Strong when combined with event-order metadata       |
| Application record version   | Strong if monotonically increasing                   |
| Binlog position              | Strong within the appropriate source log sequence    |
| Source transaction timestamp | Less reliable                                        |
| Kafka offset                 | Reliable within the same partition                   |
| Processing timestamp         | Not suitable for source ordering                     |

A database position alone may not uniquely order multiple events within a transaction. Depending on the connector, I would construct a composite ordering key containing source identity, transaction or log position, and intra-transaction event sequence.

I would also account for source failover, database restoration and log sequence resets.

### 7.3 Deduplicate recovery events before merging

A recovery batch may contain multiple updates for the same primary key.

For example:

| Order ID | Status    | Version |
| -------- | --------- | ------- |
| 101      | CONFIRMED | 200     |
| 101      | SHIPPED   | 300     |
| 102      | CREATED   | 150     |
| 102      | CANCELLED | 250     |

For a current-state table, I would retain the latest full record state for each key.

```sql
WITH ranked_events AS (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY order_id
            ORDER BY source_version DESC
        ) AS rn
    FROM recovery_staging
)
SELECT *
FROM ranked_events
WHERE rn = 1;
```

Output:

| Order ID | Status    | Version |
| -------- | --------- | ------- |
| 101      | SHIPPED   | 300     |
| 102      | CANCELLED | 250     |

Before ranking, reject NULL keys/versions, unknown operations and conflicting payloads at the same source version; deduplicate only identical event identities/versions. This assumes source_version provides a deterministic order and c/u/r events contain complete usable after-images. A d event may be key-only and must be normalized as a deletion without requiring an amount. Preserve the full validated event stream for historical recovery before ranking latest state.

For partial-column updates or delta-based events, keeping only the newest event may discard necessary intermediate changes. Those events must instead be applied in sequence or reconstructed into a complete state.

### 7.4 Implement a version-aware MERGE

The following is representative SQL that can be adapted to Iceberg, BigQuery, Snowflake or other warehouses supporting `MERGE`. Exact syntax varies by platform.

```sql
MERGE INTO orders_current AS target
USING recovery_latest AS source
ON target.order_id = source.order_id
WHEN MATCHED AND source.source_version > target.source_version
    AND source.operation = 'd'
THEN UPDATE SET
    is_deleted = TRUE,
    source_version = source.source_version,
    source_commit_ts = source.source_commit_ts,
    kafka_cluster_id = source.kafka_cluster_id,
    topic_generation = source.topic_generation,
    kafka_topic = source.kafka_topic,
    kafka_partition = source.kafka_partition,
    kafka_offset = source.kafka_offset,
    processed_at = CURRENT_TIMESTAMP
WHEN MATCHED AND source.source_version > target.source_version
    AND source.operation IN ('c', 'u', 'r')
THEN UPDATE SET
    customer_id = source.customer_id,
    order_status = source.order_status,
    order_amount = source.order_amount,
    order_date = source.order_date,
    currency_code = source.currency_code,
    legal_entity_id = source.legal_entity_id,
    source_version = source.source_version,
    source_commit_ts = source.source_commit_ts,
    kafka_cluster_id = source.kafka_cluster_id,
    topic_generation = source.topic_generation,
    kafka_topic = source.kafka_topic,
    kafka_partition = source.kafka_partition,
    kafka_offset = source.kafka_offset,
    is_deleted = FALSE,
    processed_at = CURRENT_TIMESTAMP
WHEN NOT MATCHED AND source.operation IN ('c', 'u', 'r', 'd')
THEN INSERT (
    order_id, customer_id, order_status, order_amount, order_date,
    currency_code, legal_entity_id, source_version, source_commit_ts,
    kafka_cluster_id, topic_generation, kafka_topic, kafka_partition, kafka_offset, is_deleted, processed_at
)
VALUES (
    source.order_id, source.customer_id, source.order_status,
    source.order_amount, source.order_date, source.currency_code,
    source.legal_entity_id, source.source_version, source.source_commit_ts,
    source.kafka_cluster_id, source.topic_generation, source.kafka_topic, source.kafka_partition, source.kafka_offset,
    CASE WHEN source.operation = 'd' THEN TRUE ELSE FALSE END,
    CURRENT_TIMESTAMP
);
```

Require one latest staged row per key, validated c/u/r/d operations and comparable non-NULL versions. The MERGE propagates the complete declared payload and provenance; a delete retains existing business attributes and inserts a versioned tombstone if the key is absent. Reject unknown operations before MERGE rather than treating a skipped invalid row as success. Snapshot r records require a separately established source ordering boundary, not their extraction timestamp. Equal versions do not apply transformation corrections; use a separately approved correction protocol when needed.

The critical condition is:

`source.source_version > target.source_version`

It prevents stale events and repeated versions from overwriting the target.

[data-warehouse-diagram:cdc-gap-version-decision]

### 7.5 Prevent deleted records from being resurrected

Suppose these events occurred:

| Time  | Operation         | Version |
| ----- | ----------------- | ------- |
| 10 AM | INSERT            | 100     |
| 11 AM | UPDATE            | 200     |
| 3 PM  | DELETE            | 400     |
| 4 PM  | Replay old UPDATE | 200     |

If the delete at version 400 physically removed the target record, the recovery update at version 200 would find no matching target record.

A normal `MERGE` might insert the record again.

This is known as **record resurrection**.

To prevent it, I would retain either:

- A soft-deleted target record with its last applied version.
- A separate delete-version ledger.
- A durable per-key CDC version registry.

Example:

| Order ID | Last applied version | Is deleted |
| -------- | -------------------- | ---------- |
| 101      | 400                  | TRUE       |

When version 200 is replayed, it is rejected because version 400 has already been processed.

The delete metadata must remain available for at least the maximum historical replay horizon. If arbitrarily old events can be replayed, version metadata may need to be retained indefinitely or protected through a global recovery boundary.

### 7.6 Handle concurrency between production and recovery jobs

Version comparison alone is insufficient if two independent writers can overwrite each other without transactional protection.

Consider this race condition:

[data-warehouse-diagram:cdc-gap-concurrent-race]

Both jobs initially evaluated their updates against version 100.

To prevent this, I would use transactional conditional writes, appropriate isolation guarantees, conflict detection and retries, or a single serialized merge process.

For an Iceberg-based architecture, I would evaluate the engine's transaction and conflict-validation behavior for concurrent `MERGE` operations and retry failed transactions against refreshed table state.

A particularly safe architecture is to let both production and recovery jobs write into staging tables while a controlled merge process owns the final target writes.

[data-warehouse-diagram:cdc-gap-single-writer]

## 8. How would you recover historical tables and SCD Type 2 dimensions?

The version-aware approach described earlier protects the latest-state table, but historical tables have different requirements.

Consider a customer whose address changed several times.

| Version | Address   | Effective time | CDC status |
| ------- | --------- | -------------- | ---------- |
| 100     | Delhi     | 9 AM           | Applied    |
| 200     | Mumbai    | 11 AM          | Missed     |
| 300     | Pune      | 1 PM           | Missed     |
| 400     | Bengaluru | 3 PM           | Applied    |

Before recovery, the SCD Type 2 table looks like this:

| Address   | Valid from | Valid to |
| --------- | ---------- | -------- |
| Delhi     | 9 AM       | 3 PM     |
| Bengaluru | 3 PM       | NULL     |

This is historically incorrect, even though the current customer address is correct.

[data-warehouse-diagram:cdc-gap-scd-history]

The recovered intermediate versions repair historical validity intervals without changing the latest customer state.

### 8.1 Reconstruct validity intervals

I would combine existing historical versions with the recovered versions, deduplicate them, and recalculate validity intervals.

```sql
SELECT
    customer_id,
    address,
    effective_timestamp AS valid_from,

    LEAD(effective_timestamp) OVER (
        PARTITION BY customer_id
        ORDER BY effective_timestamp, source_version
    ) AS valid_to,

    source_version
FROM combined_customer_history;
```

This LEAD query assumes non-NULL keys/effective times and one approved state per key/effective timestamp after event deduplication. Reject or explicitly resolve equal effective timestamps before constructing intervals; a source-version tie-breaker alone can create zero-length intervals. Model delete and re-create boundaries explicitly. I would then update affected customers' SCD Type 2 records transactionally.

Production considerations include resolving simultaneous effective timestamps, handling deletion and re-creation, preserving surrogate keys where possible, and ensuring that validity periods do not overlap.

### 8.2 Repair dependent fact tables

Suppose an order was placed at 12 PM.

Before recovery, the warehouse associates that order with the customer's Delhi dimension version.

After recovering the historical dimension changes, the correct address version is Mumbai.

Therefore, historical dimension recovery may also require recalculating foreign keys in dependent fact tables.

### 8.3 Recompute affected aggregates

A CDC recovery can affect:

| Downstream dataset      | Required repair                           |
| ----------------------- | ----------------------------------------- |
| Daily sales             | Recalculate affected date partitions      |
| Financial balances      | Reconcile transaction and balance history |
| Customer SCD dimensions | Rebuild affected validity intervals       |
| Inventory aggregates    | Recompute affected product balances       |
| Materialized datasets   | Refresh affected data                     |
| Streaming aggregations  | Backfill historical event-time windows    |
| BI dashboards           | Refresh corrected datasets                |

For stateful streaming applications, historical events may be older than the configured event-time watermark and could be dropped if sent through the existing streaming logic.

In that situation, I would use a bounded batch backfill to recalculate affected historical windows rather than depend on the live streaming state.

[data-warehouse-diagram:cdc-gap-downstream-repair]

## 9. How would you validate recovery completeness?

I would not consider a CDC incident resolved simply because the recovery job completed successfully.

Validation must establish whether the required events were recovered, whether the target reflects the correct state, and whether downstream business metrics are correct.

### 9.1 Offset-level reconciliation

For every affected Kafka partition, compare the expected recovery range with the actual events read and accounted for.

| Partition | Expected start | Expected end (exclusive) | Recovery range covered |
| --------- | -------------- | ------------------------ | ---------------------- |
| 0         | 100,000        | 150,000                  | Yes                    |
| 1         | 200,000        | 260,000                  | Yes                    |
| 2         | 300,000        | 345,000                  | Yes                    |
| 3         | 400,000        | 445,000                  | Yes                    |

I would record:

[data-warehouse-diagram:cdc-gap-range-audit]

Checking only the minimum and maximum offsets is not enough because events could be missing in the middle.

At the same time, I would not require every numeric offset to correspond to a visible application event. Kafka offset gaps may arise from normal broker behavior, transactions or compaction.

Completeness should be validated against a trustworthy event inventory, archived CDC stream, transaction metadata or independently established recovery manifest.

### 9.2 Record-count reconciliation

Compare the source and target counts at the same consistent logical boundary.

```sql
SELECT COUNT(*)
FROM source_orders_snapshot;
```

```sql
SELECT COUNT(*)
FROM target_orders_at_boundary
WHERE is_deleted = FALSE;
```

Example:

[data-warehouse-diagram:cdc-gap-counts]

However, matching record counts do not guarantee correctness.

Two datasets can have identical counts but different primary keys, incorrect amounts or stale record versions.

### 9.3 Primary-key reconciliation

Identify missing source records:

```sql
SELECT s.order_id
FROM source_orders_snapshot s
LEFT JOIN target_orders_at_boundary t
    ON s.order_id = t.order_id
   AND t.is_deleted = FALSE
WHERE t.order_id IS NULL;
```

Identify unexpected target records:

```sql
SELECT t.order_id
FROM target_orders_at_boundary t
LEFT JOIN source_orders_snapshot s
    ON t.order_id = s.order_id
WHERE s.order_id IS NULL
  AND t.is_deleted = FALSE;
```

Both results should be empty when the target is intended to mirror the source at that boundary.

### 9.4 Record-level reconciliation

Compare individual attributes.

```sql
SELECT
    s.order_id,
    s.order_status AS source_status,
    t.order_status AS target_status,
    s.order_amount AS source_amount,
    t.order_amount AS target_amount
FROM source_orders_snapshot s
JOIN target_orders_at_boundary t
    ON s.order_id = t.order_id
WHERE s.order_status IS DISTINCT FROM t.order_status
   OR s.order_amount IS DISTINCT FROM t.order_amount
   OR t.is_deleted = TRUE;
```

Using null-safe comparison is important because ordinary inequality checks may not detect differences involving null values. This SQL demonstrates status and amount only; complete sign-off must also compare required customer, date, currency, entity and other canonical fields, with missing keys checked separately and invalid NULL deletion flags rejected.

For large datasets, I would use row hashes to identify candidate mismatches efficiently.

[data-warehouse-diagram:cdc-gap-row-hash]

Both source and target must use identical normalization rules for decimal precision, timestamps, null values, column ordering and string encoding.

### 9.5 Partition-level reconciliation

For multi-terabyte tables, a full record-by-record comparison may be expensive.

I would first compare aggregate statistics by date, tenant, key range or hash bucket.

```sql
SELECT order_date, currency_code, legal_entity_id,
    COUNT(*) AS record_count,
    COUNT(DISTINCT order_id) AS distinct_orders,
    COUNT(*) - COUNT(order_amount) AS missing_amount_rows,
    CASE WHEN COUNT(*) = COUNT(order_amount)
         THEN SUM(order_amount) END AS total_amount,
    MIN(order_id) AS min_order_id,
    MAX(order_id) AS max_order_id
FROM orders_current
WHERE is_deleted = FALSE
GROUP BY order_date, currency_code, legal_entity_id;
```

Example:

| Date   | Source count | Target count | Source amount | Target amount |
| ------ | ------------ | ------------ | ------------- | ------------- |
| Dec 11 | 100,000      | 100,000      | ₹50 lakh      | ₹50 lakh      |
| Dec 12 | 120,000      | 120,000      | ₹60 lakh      | ₹60 lakh      |
| Dec 13 | 110,000      | 110,000      | ₹55 lakh      | ₹53 lakh      |

Despite matching record counts, December 13 still contains a financial discrepancy of ₹2 lakh. The query groups by date, currency and legal entity and leaves total_amount NULL if any amount is missing. Require complete declared populations and non-NULL keys/dimensions; compare source and target at the same boundary using exact decimals. Never mix currencies or certify a partial SUM that ignored NULL money.

I would perform detailed reconciliation for that partition.

Aggregate comparisons are useful for narrowing the investigation but should not replace stronger record-level validation when exact correctness is required.

### 9.6 Validate business metrics

For a financial data warehouse, I would validate business-level measures such as:

| Metric                    | Validation        |
| ------------------------- | ----------------- |
| Total outstanding balance | Source vs. target |
| Total loan disbursements  | Source vs. target |
| Total repayments          | Source vs. target |
| Interest accrued          | Source vs. target |
| Total past-due amount     | Source vs. target |
| Active loan accounts      | Source vs. target |
| Closed loan accounts      | Source vs. target |
| Currency-level totals     | Source vs. target |

For financial values, I would use exact decimal arithmetic and validate amounts separately by currency before any conversion.

For transactional ledgers, I would also verify applicable accounting invariants, such as balanced debit and credit entries.

### 9.7 Validate operation-level completeness

Suppose an independent audit source establishes that 200,000 CDC events were missing.

The recovery result could be:

| Event category            | Count       |
| ------------------------- | ----------- |
| Missing inserts           | 40,000      |
| Missing updates           | 150,000     |
| Missing deletes           | 10,000      |
| **Total expected events** | **200,000** |

[data-warehouse-diagram:cdc-gap-operations]

The recovery process may legitimately account for events in different ways.

| Recovery outcome              | Events      |
| ----------------------------- | ----------- |
| Applied to latest-state table | 175,000     |
| Already applied duplicates    | 5,000       |
| Superseded by newer versions  | 20,000      |
| Unresolved rejected events    | 0           |
| **Total accounted for**       | **200,000** |

The reconciliation equation is:

**E = A + D + S + R.**

Where:

- `E` = expected unique events.
- `A` = applied events.
- `D` = already applied duplicate identities.
- `S` = events superseded by newer state.
- `R` = unresolved rejected events.

These categories must be mutually exclusive.

[data-warehouse-diagram:cdc-gap-outcomes]

For current-state recovery, a superseded event does not need to overwrite the target. For historical recovery, however, I must still retain or apply that event to the appropriate historical dataset.

### 9.8 Define incident closure criteria

### CDC recovery sign-off checklist

- All affected source tables identified.
- All recoverable ranges accounted for, with source identity and exact boundaries.
- Missing inserts, updates and deletes reconciled.
- No unresolved primary-key differences.
- No unexplained record-level mismatches.
- No stale versions overwriting newer records.
- Financial and business metrics reconciled.
- Historical dimensions and aggregates repaired.
- Dead-letter queue reviewed and resolved.
- Production CDC caught up to the agreed SLA.
- Any irrecoverable historical gaps explicitly documented.
- Recovery approved by the relevant data owners.

Complete each applicable check before closing the incident.

## 10. How would you make CDC recovery restartable and idempotent?

The recovery process itself can fail.

For example, a recovery job might process 150,000 out of 200,000 events before the Spark driver crashes.

I would design recovery so that the job can restart without creating duplicate records or skipping incomplete batches.

### 10.1 Maintain a recovery control table

```sql
CREATE TABLE cdc_recovery_control (
    recovery_id          VARCHAR(100) NOT NULL,
    source_table         VARCHAR(200) NOT NULL,
    kafka_cluster_id     VARCHAR(200) NOT NULL,
    topic_generation     VARCHAR(200) NOT NULL,
    kafka_topic          VARCHAR(200) NOT NULL,
    partition_id         INTEGER NOT NULL,
    start_offset         BIGINT NOT NULL,
    end_offset_exclusive BIGINT NOT NULL,
    next_offset          BIGINT NOT NULL,
    manifest_uri         TEXT NOT NULL,
    transformation_version VARCHAR(100) NOT NULL,
    target_commit_id     VARCHAR(500),
    records_processed    BIGINT,
    records_applied      BIGINT,
    records_skipped      BIGINT,
    recovery_status      VARCHAR(30) NOT NULL,
    started_at           TIMESTAMPTZ,
    completed_at         TIMESTAMPTZ,
    error_message        VARCHAR(2000),
    PRIMARY KEY (recovery_id, kafka_cluster_id, topic_generation, kafka_topic, partition_id),
    CHECK (start_offset >= 0 AND end_offset_exclusive >= start_offset),
    CHECK (next_offset >= start_offset AND next_offset <= end_offset_exclusive)
);
```

Example records:

| Recovery ID | Partition | Start   | End     | Next offset | Status  |
| ----------- | --------- | ------- | ------- | ----------- | ------- |
| REC001      | 0         | 100,000 | 150,000 | 150,000     | SUCCESS |
| REC001      | 1         | 200,000 | 260,000 | 260,000     | SUCCESS |
| REC001      | 2         | 300,000 | 345,000 | 320,000     | FAILED  |
| REC001      | 3         | 400,000 | 445,000 | 445,000     | SUCCESS |

In this separate progress example, the prefix before 320,000 is assumed already recovered and accounted for, including any earlier expired portion obtained from an archive. Resume partition two from inclusive 320,000 only when a durable target commit proves that exact contiguous manifest prefix. Do not infer success from the largest observed offset, and do not edit a Spark streaming checkpoint to manufacture this state.

### 10.2 Commit progress only after durable writes

The correct order is:

[data-warehouse-diagram:cdc-gap-commit-progress]

If possible, persist the target changes and recovery progress in the same transaction.

If they are maintained in separate systems, a failure can happen after the target commit but before progress is recorded.

The next retry may reprocess the same batch.

That is why both event-level deduplication and version-aware target operations are necessary.

### 10.3 Maintain a processed-event identity

For Kafka replay, the event identity could be:

Kafka identity: structured tuple `(cluster_id, topic_generation_or_topic_id, topic, partition, offset)`, scoped to the same source lifecycle.

For source-level recovery, I would prefer a stable identity constructed from:

Source-event identity: structured tuple `(source_database_identity_and_generation, source_table, transaction_or_log_position, intra_transaction_event_sequence)`. Preserve unambiguous encoding and account for failover/restoration epochs.

Kafka offsets alone cannot deduplicate the same source event if a connector republishes it at a different Kafka offset.

## 11. How would you estimate recovery capacity?

Suppose the pipeline has missed four hours of data and normally receives 50,000 events per hour.

**Estimated backlog = 4 hours × 50,000 events/hour = 200,000 events.**

If the pipeline continues receiving new events, the processing capacity must exceed the current incoming rate.

**Estimated backlog = 4 hours × 50,000 events/hour = 200,000 events.**

[data-warehouse-diagram:cdc-gap-capacity]

For the default example:

| Metric                         | Value   |
| ------------------------------ | ------- |
| Missing events                 | 200,000 |
| Incoming events/hour           | 50,000  |
| Total processing capacity/hour | 150,000 |
| Net backlog reduction/hour     | 100,000 |
| Estimated catch-up duration    | 2 hours |

I would temporarily increase processing capacity while ensuring that the recovery workload does not overload Kafka, the operational database, the warehouse or other production consumers.

## 12. How would you prevent the incident from happening again?

### 12.1 Maintain adequate source and Kafka retention

Retention should be based on the maximum anticipated outage, incident detection time, investigation duration, recovery duration and a safety margin.

An illustrative production retention policy could be:

| Layer                   | Example retention                              |
| ----------------------- | ---------------------------------------------- |
| Source transaction logs | 3–7 days of expected changes                   |
| Kafka CDC topics        | 7–14 days                                      |
| Raw CDC archive         | 90–365 days                                    |
| Financial audit history | According to applicable retention requirements |

These are illustrative values rather than universal recommendations.

PostgreSQL replication slots require particular care because retaining excessive WAL can exhaust database disk capacity. I would monitor both the retained WAL volume and the risk of required WAL becoming unavailable.

### 12.2 Maintain an immutable CDC bronze layer

For a critical enterprise data platform, I would maintain a durable archive of raw CDC events independently of the warehouse transformation pipeline.

The bronze layer should retain:

[data-warehouse-diagram:cdc-gap-archive]

This allows historical events to be replayed even after Kafka retention expires.

For sensitive datasets, the archive must also comply with encryption, access control, data residency, privacy and deletion requirements.

### 12.3 Monitor end-to-end CDC health

| Metric                           | Detects                          |
| -------------------------------- | -------------------------------- |
| Connector status                 | Connector stopped or failed      |
| Source replication lag           | CDC falling behind database      |
| Kafka consumer lag               | Downstream processing backlog    |
| Oldest unprocessed event age     | Risk of retention expiry         |
| Source-to-target freshness       | End-to-end SLA violation         |
| WAL or binlog retention headroom | Risk of source log loss          |
| Dead-letter queue growth         | Unprocessed or invalid records   |
| Event throughput                 | Unexpected drops in event volume |
| Target commit failures           | Warehouse application failures   |
| Reconciliation mismatches        | Silent data loss                 |

I would not rely exclusively on Kafka consumer lag because it does not identify failures before Kafka or silent data loss after consumption.

### 12.4 Implement heartbeat monitoring

CDC traffic might naturally be low during certain hours.

Therefore, zero incoming business events does not necessarily mean the pipeline is broken.

I would implement heartbeat events and monitor their progression through the pipeline.

[data-warehouse-diagram:cdc-gap-heartbeat]

An example alerting policy for a near-real-time pipeline:

| Heartbeat age        | Severity            |
| -------------------- | ------------------- |
| Less than 2 minutes  | Healthy             |
| 2–5 minutes          | Warning             |
| 5–15 minutes         | Critical            |
| More than 15 minutes | Incident escalation |

Thresholds should be adjusted to the actual freshness SLA.

### 12.5 Automate periodic reconciliation

I would use an orchestration platform such as Airflow to periodically reconcile:

[data-warehouse-diagram:cdc-gap-periodic-recon]

Example schedule:

| Validation                          | Frequency            |
| ----------------------------------- | -------------------- |
| Connector health                    | Every minute         |
| Consumer lag                        | Every minute         |
| End-to-end freshness                | Every 5 minutes      |
| Batch audit validation              | Every batch          |
| Incremental record reconciliation   | Hourly               |
| Financial totals reconciliation     | Daily                |
| Full or rotating key reconciliation | Weekly or risk-based |

### 12.6 Test recovery through failure simulations

I would periodically simulate:

- CDC connector failure.
- Kafka broker failure.
- Consumer failure after writing but before checkpointing.
- Consumer failure after committing offsets prematurely.
- Source transaction log expiry.
- Duplicate event delivery.
- Out-of-order updates.
- Missing delete events.
- Schema changes during replay.
- Concurrent production and recovery writes.

The purpose is to verify recovery point objectives (RPO), recovery time objectives (RTO), and correctness guarantees before a real production incident occurs.

[data-warehouse-diagram:cdc-gap-prevention]

## 13. Complete real-world production scenario

Consider a financial services company replicating loan account information from PostgreSQL into an Iceberg data lakehouse.

### Architecture

| Component       | Technology                 |
| --------------- | -------------------------- |
| Source database | PostgreSQL                 |
| CDC connector   | Debezium                   |
| Message broker  | Kafka                      |
| Processing      | Spark Structured Streaming |
| Raw storage     | Amazon S3                  |
| Target tables   | Apache Iceberg             |
| Orchestration   | Airflow                    |
| Monitoring      | Splunk / CloudWatch        |
| Query engine    | Trino                      |

### Incident

[data-warehouse-diagram:cdc-gap-scenario]

### Recovery execution plan

| Step | Action                                          | Objective                          |
| ---- | ----------------------------------------------- | ---------------------------------- |
| 1    | Preserve logs, checkpoints and target snapshots | Retain incident evidence           |
| 2    | Identify affected tables and source positions   | Establish incident scope           |
| 3    | Identify missing Kafka partition offsets        | Define precise recovery boundaries |
| 4    | Verify Kafka retention and archive availability | Establish recoverability           |
| 5    | Launch independent Spark batch recovery         | Avoid production interruption      |
| 6    | Store raw recovery events in staging            | Enable validation and retries      |
| 7    | Deduplicate by stable event identity            | Prevent duplicate transactions     |
| 8    | Execute version-aware Iceberg MERGE             | Prevent stale overwrites           |
| 9    | Reconstruct affected SCD Type 2 histories       | Restore historical accuracy        |
| 10   | Recompute affected financial aggregates         | Correct reporting                  |
| 11   | Perform record and financial reconciliation     | Verify data completeness           |
| 12   | Document root cause and implement safeguards    | Prevent recurrence                 |

### Example recovery report

[data-warehouse-diagram:cdc-gap-report]

This represents a successful event-level recovery scenario in which all missing events were still available. If historical transaction logs and event archives had expired, I would report current-state recovery and historical completeness separately.

## 14. Interview-ready answer

If a CDC pipeline has missed several hours of updates, I would first determine whether the data loss occurred at the source transaction log, CDC connector, Kafka, processing framework or target warehouse.

I would identify the missing range using source transaction positions such as LSNs or SCNs, Kafka partition offsets, processing checkpoints and target audit records.

If Kafka retains the missing events, I would preferably launch an independent, bounded recovery pipeline rather than interrupt the production consumer. If Kafka no longer contains the events, I would investigate immutable CDC archives, source transaction logs, database backups and audit tables.

If historical events are unavailable, I would perform a partial snapshot when affected records can be reliably identified. Otherwise, I would perform a consistent full snapshot followed by source-to-target reconciliation, including missing deletes.

To prevent historical events from overwriting newer records, I would implement idempotent, version-aware upserts using source sequence information. I would retain deletion metadata to prevent previously deleted records from being resurrected and use transactional writes to protect against concurrent updates.

For historical dimensions, financial transactions and event-based aggregates, I would reconstruct the affected historical records rather than simply restore the latest state.

Finally, I would validate recovery using offset-level reconciliation, primary-key comparisons, record-level hashes, operation counts, financial totals and downstream data-quality checks.

To prevent recurrence, I would implement adequate log retention, an immutable CDC archive, end-to-end heartbeat monitoring, durable checkpoints, periodic reconciliation and automated recovery procedures.

**The fundamental principle is that CDC recovery should be replayable, idempotent, version-aware, transactionally safe and independently verifiable. Restoring the latest state and restoring complete historical change data are two distinct recovery objectives.**
