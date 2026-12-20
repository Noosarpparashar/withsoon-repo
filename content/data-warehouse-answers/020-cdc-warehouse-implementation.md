# How would you implement CDC from a transactional database into a data warehouse?

Change Data Capture (CDC) is a data integration technique that identifies and captures changes made to a source database and propagates those changes to downstream systems without repeatedly extracting the entire dataset.

## 1. What is Change Data Capture (CDC)?

Instead of reading millions of unchanged records during every ETL execution, CDC captures:

- **INSERT:** A new record is created.
- **UPDATE:** An existing record is modified.
- **DELETE:** An existing record is removed.
- **TRUNCATE:** An entire table is cleared, where supported by the CDC mechanism.
- **Schema changes:** Table structures are modified, where supported by the connector and downstream system.

CDC is particularly useful for:

- Near-real-time data warehousing.
- Financial transaction processing.
- Customer analytics.
- Database replication.
- Operational reporting.
- Event-driven architectures.
- Data lakehouse ingestion.
- Maintaining historical records.

#### Example

Consider a PostgreSQL transactional database containing 100 million customer records.

| Metric                   | Value       |
| ------------------------ | ----------- |
| Total records            | 100 million |
| Daily inserts            | 100,000     |
| Daily updates            | 400,000     |
| Daily deletes            | 50,000      |
| Total daily changes      | 550,000     |
| Percentage changed daily | 0.55%       |

[data-warehouse-diagram:cdc-extraction-volume]

Instead of extracting 100 million records every day, CDC extracts approximately 550,000 changes.

This significantly reduces source database load, network traffic, and downstream processing requirements. Actual cost savings depend on event sizes, infrastructure, and how efficiently the target applies changes.

## 2. End-to-end CDC architecture

For a production-grade enterprise data warehouse, I would design the following architecture.

Debezium and AWS DMS represent two alternative ingestion paths. Both can feed a common downstream processing architecture.

[data-warehouse-diagram:cdc-two-capture-paths]

Configuration, SQL and Spark snippets are separate reference examples. Pin connector and provider versions, and supply the appropriate infrastructure, schemas and table definitions for the selected platform.

#### Responsibilities of each component

| Component              | Responsibility                                 |
| ---------------------- | ---------------------------------------------- |
| Transactional database | Source of truth for operational data           |
| Transaction log        | Records database changes                       |
| Debezium / AWS DMS     | Captures database changes                      |
| Kafka                  | Buffers, distributes and retains change events |
| Schema Registry        | Manages event schemas and compatibility        |
| S3                     | Durable raw storage and replay                 |
| Spark / Flink          | Deduplication, validation and transformation   |
| Iceberg / Delta Lake   | Optional intermediate ACID table storage       |
| Data warehouse         | Current-state and historical analytical models |
| Airflow                | Orchestration, reconciliation and backfills    |
| Monitoring layer       | Latency, failures, throughput and data quality |

I would generally avoid coupling the transactional database directly to complex analytical transformations. A durable intermediate layer enables independent scaling, failure recovery, reprocessing, and onboarding additional consumers.

## 3. What is the difference between timestamp-based and log-based CDC?

There are two commonly used approaches to incremental change extraction.

### 3.1 Timestamp-based CDC

Timestamp-based extraction identifies changed records using a column such as:

- `created_at`
- `updated_at`
- `last_modified_at`
- A monotonically increasing change version

Strictly speaking, timestamp-based CDC is usually an incremental polling mechanism rather than complete transaction-level change capture.

Consider the following source table:

```sql
CREATE TABLE customers (
    customer_id BIGINT PRIMARY KEY,
    customer_name VARCHAR(100),
    city VARCHAR(100),
    created_at TIMESTAMP,
    updated_at TIMESTAMP
);
```

The ETL framework maintains the timestamp of the last successfully completed extraction.

```sql
SELECT *
FROM customers
WHERE updated_at > :last_watermark
  AND updated_at <= :upper_watermark;
```

After the extracted records are successfully committed to the destination, the watermark advances.

#### Handling identical timestamps

Multiple records might have the same `updated_at` value. A composite cursor can address pagination ties:

```sql
SELECT *
FROM customers
WHERE updated_at > :last_timestamp

   OR (
       updated_at = :last_timestamp
       AND customer_id > :last_customer_id
   )

ORDER BY updated_at, customer_id

LIMIT 10000;
```

However, this does not guarantee that late-committing transactions or repeated updates to the same row with identical timestamps will be captured.

For additional protection, I would use an overlapping extraction window and idempotent upserts.

```sql
SELECT *
FROM customers
WHERE updated_at >= :last_watermark - INTERVAL '5 minutes'
  AND updated_at <= :upper_watermark;
```

The overlap reduces the risk of missing late-visible changes, but it is not an absolute guarantee when transaction delays are unbounded.

#### Advantages

- Easy to implement.
- No transaction-log access required.
- Suitable for legacy databases.
- Works with ordinary JDBC connections.
- Reasonable for low-frequency batch workloads.

#### Limitations

- Hard deletes are not captured.
- Intermediate updates can be lost.
- Depends on reliable timestamp maintenance.
- Frequent polling creates source database load.
- Long-running transactions can cause missed records.
- Does not preserve transaction boundaries.
- Requires appropriate indexes.

#### Example of lost intermediate changes

Suppose a customer's account balance changes three times between two polling executions.

| Time  | Balance |
| ----- | ------- |
| 10:00 | ₹10,000 |
| 10:01 | ₹15,000 |
| 10:02 | ₹8,000  |
| 10:03 | ₹12,000 |

A timestamp-based extraction at 10:05 might capture only the final balance of ₹12,000.

The intermediate balance changes are lost.

[data-warehouse-diagram:cdc-polling-versus-log]

For a current-state reporting table, this might be acceptable. For financial auditing or transaction history, it may not be acceptable.

### 3.2 Log-based CDC

Log-based CDC captures changes directly from the database's transaction logs or native change streams.

Different databases use different mechanisms.

| Database   | Change capture mechanism                |
| ---------- | --------------------------------------- |
| PostgreSQL | Write-Ahead Log (WAL), logical decoding |
| MySQL      | Binary log (Binlog)                     |
| Oracle     | Redo logs / archived redo logs          |
| SQL Server | Transaction log / native CDC mechanism  |
| MongoDB    | Change streams backed by the oplog      |

Whenever a transaction modifies a database record, the database generates log information. A CDC connector reads the relevant changes and publishes them to downstream systems.

A CDC event may contain the previous and new values, operation type, transaction identifier, and source-log position. The availability of before-images and other metadata depends on the source database configuration and connector.

#### Advantages

- Captures inserts, updates and deletes.
- Captures intermediate committed changes.
- Supports near-real-time replication.
- Avoids repetitive table scans.
- Supports resumable log-position checkpoints.
- Can expose transaction metadata.
- Suitable for large-scale event-driven architectures.

#### Limitations

- Requires appropriate database privileges.
- Requires log retention and replication configuration.
- Connector infrastructure must be monitored.
- Long connector outages can increase log storage.
- Database failover can complicate replication continuity.
- Schema changes require compatibility management.
- More operational complexity than timestamp polling.

#### Timestamp-based vs log-based CDC

| Feature                   | Timestamp-based               | Log-based                    |
| ------------------------- | ----------------------------- | ---------------------------- |
| Capture method            | SQL polling                   | Transaction logs             |
| Inserts                   | Yes                           | Yes                          |
| Updates                   | Latest visible state          | Individual captured changes  |
| Hard deletes              | No                            | Yes                          |
| Intermediate changes      | Usually lost                  | Captured                     |
| Source impact             | Repeated queries              | Log decoding overhead        |
| Latency                   | Polling interval              | Near-real-time               |
| Checkpoint                | Timestamp or composite cursor | Log position                 |
| Transaction metadata      | Usually unavailable           | Often available              |
| Implementation complexity | Low                           | Medium to high               |
| Audit suitability         | Limited                       | High, with durable retention |
| Scalability               | Moderate                      | High                         |

**My preferred approach for a large enterprise warehouse is log-based CDC**, particularly when deletes, historical changes, low latency, and reliable replay are important.

## 4. How would you implement CDC using Debezium and Kafka?

Debezium is an open-source CDC platform that captures database changes and publishes them as events. It is commonly deployed using Kafka Connect.

A major advantage of Debezium is that applications do not need to explicitly publish an event whenever they modify the database.

### 4.1 Architecture

Downstream consumers independently read Kafka partitions and load the changes into the warehouse.

[data-warehouse-diagram:cdc-debezium-topology]

### 4.2 Step 1: Configure PostgreSQL for logical replication

PostgreSQL must support logical decoding.

Example database configuration:

```properties
wal_level = logical
max_replication_slots = 10
max_wal_senders = 10
```

The values should be sized according to the number of replication consumers.

Create a dedicated replication user:

```sql
CREATE ROLE debezium_user
WITH LOGIN REPLICATION PASSWORD '<secret>';

GRANT CONNECT ON DATABASE sales
TO debezium_user;

GRANT USAGE ON SCHEMA public
TO debezium_user;

GRANT SELECT ON ALL TABLES IN SCHEMA public
TO debezium_user;
```

Create a publication:

```sql
CREATE PUBLICATION sales_cdc_publication
FOR TABLE
    public.customers,
    public.orders,
    public.payments;
```

A publication defines which tables participate in logical replication.

Depending on the deployment, additional permissions, default grants for future tables, and managed database parameter changes may be necessary.

#### What is a replication slot?

A replication slot tracks the progress of a logical replication consumer.

PostgreSQL uses it to determine which WAL information must remain available for that consumer.

Suppose Debezium goes down for two hours.

During this period:

- PostgreSQL continues accepting transactions.
- WAL continues to accumulate.
- The replication slot retains required log information, subject to configured retention limits.
- Debezium resumes from its recorded position after recovery.

This is fundamental to CDC reliability.

However, an abandoned or severely lagging replication slot can consume significant database disk space. Therefore, replication-slot lag must be monitored carefully.

### 4.3 Step 2: Configure Kafka Connect and Debezium

An illustrative PostgreSQL connector configuration:

```json
{
  "name": "sales-postgres-cdc",
  "config": {
    "connector.class": "io.debezium.connector.postgresql.PostgresConnector",
    "tasks.max": "1",

    "database.hostname": "postgres.internal",
    "database.port": "5432",
    "database.user": "debezium_user",
    "database.password": "<secret>",
    "database.dbname": "sales",

    "topic.prefix": "sales",

    "plugin.name": "pgoutput",

    "slot.name": "sales_cdc_slot",
    "publication.name": "sales_cdc_publication",
    "publication.autocreate.mode": "disabled",

    "table.include.list": "public.customers,public.orders,public.payments",

    "snapshot.mode": "initial",

    "heartbeat.interval.ms": "10000",

    "provide.transaction.metadata": "true",

    "tombstones.on.delete": "true"
  }
}
```

Deploy the connector using the Kafka Connect REST API.

```bash
curl -X POST \
  http://kafka-connect:8083/connectors \
  -H "Content-Type: application/json" \
  -d @connector.json
```

In production, I would externalize credentials using a secret manager or Kafka Connect configuration provider instead of embedding passwords in configuration files.

The [Debezium PostgreSQL connector](https://debezium.io/documentation/reference/stable/connectors/postgresql.html) uses one capture task, so increasing `tasks.max` does not directly parallelize WAL consumption. Downstream Kafka processing can scale independently.

### 4.4 Step 3: Understand Debezium CDC events

Suppose the application executes:

```sql
UPDATE customers
SET city = 'Delhi'
WHERE customer_id = 101;
```

Debezium may generate an event like the following.

Kafka message key:

```json
{
  "customer_id": 101
}
```

Kafka message value, simplified for illustration:

```json
{
  "before": {
    "customer_id": 101,
    "customer_name": "Rahul",
    "city": "Mumbai"
  },
  "after": {
    "customer_id": 101,
    "customer_name": "Rahul",
    "city": "Delhi"
  },
  "source": {
    "db": "sales",
    "schema": "public",
    "table": "customers",
    "lsn": 987654321,
    "txId": 12345
  },
  "op": "u",
  "ts_ms": 1796742000000
}
```

#### Debezium operation types

| Operation | Code | Meaning                           |
| --------- | ---- | --------------------------------- |
| Read      | `r`  | Snapshot record                   |
| Create    | `c`  | Insert                            |
| Update    | `u`  | Update                            |
| Delete    | `d`  | Delete                            |
| Truncate  | `t`  | Table truncation, where supported |

#### Understanding before and after values

| Operation | Before                        | After           |
| --------- | ----------------------------- | --------------- |
| Snapshot  | NULL                          | Existing record |
| Insert    | NULL                          | Inserted record |
| Update    | Previous values, if available | Updated values  |
| Delete    | Previous values or key        | NULL            |

For PostgreSQL, the availability of previous values depends on `REPLICA IDENTITY`.

```sql
ALTER TABLE customers
REPLICA IDENTITY FULL;
```

This enables richer old-row information but can increase WAL volume. I would enable it selectively when complete before-images are genuinely required.

Another important consideration is PostgreSQL TOAST columns. Unchanged large column values may not be fully represented in some update events. The processing layer must distinguish unavailable values from actual SQL NULLs; see [Debezium TOAST handling](https://debezium.io/documentation/reference/stable/connectors/postgresql.html#postgresql-toasted-values).

### 4.5 Step 4: Publish events to Kafka topics

Debezium commonly produces separate topics for source tables.

```text
sales.public.customers
sales.public.orders
sales.public.payments
```

The Kafka message key should identify the source record, generally using its primary key.

[data-warehouse-diagram:cdc-key-ordering]

Kafka provides ordering within an individual partition, not globally across all partitions.

Therefore, consistent primary-key partitioning is important.

#### Recommended Kafka production configurations

| Configuration             | Illustrative value                   |
| ------------------------- | ------------------------------------ |
| Replication factor        | 3                                    |
| Minimum in-sync replicas  | 2                                    |
| Producer acknowledgements | `all`                                |
| Producer idempotence      | Enabled                              |
| Retention                 | 7–30 days, based on recovery SLA     |
| Raw event topic cleanup   | Time/size-based retention            |
| Compression               | LZ4 or Zstandard, after benchmarking |
| Security                  | TLS and authenticated clients        |

A separate compacted topic may be useful for maintaining the latest state of each key.

I would not rely exclusively on a compacted topic for historical reporting because compaction may remove intermediate changes.

### 4.6 Step 5: Consume and load CDC data

There are several implementation options.

| Technology                 | When to use                                      |
| -------------------------- | ------------------------------------------------ |
| Kafka Connect Sink         | Straightforward replication                      |
| Spark Structured Streaming | Complex transformations and lakehouse processing |
| Apache Flink               | Low-latency stateful processing                  |
| Warehouse-native ingestion | Simple pipelines with minimal infrastructure     |
| Micro-batch SQL            | Cost-efficient warehouse upserts                 |

For a complex enterprise pipeline, I would generally preserve raw CDC events in S3 and then build current-state and historical tables from those events.

This separates ingestion correctness from transformation correctness.

## 5. How would you implement CDC using AWS DMS?

AWS Database Migration Service is a managed AWS service that supports initial database migration and ongoing change replication.

Unlike Debezium, AWS DMS does not require you to independently operate Kafka Connect.

### 5.1 AWS DMS architecture

[data-warehouse-diagram:cdc-dms-staging]

### 5.2 Implementation steps

**Step 1: Configure the source database**

Enable the appropriate replication mechanism.

For example:

| Source     | Prerequisite                                           |
| ---------- | ------------------------------------------------------ |
| PostgreSQL | Logical replication                                    |
| MySQL      | Binary logging and appropriate row-image configuration |
| Oracle     | Supplemental logging and required log access           |
| SQL Server | Supported transaction-log or CDC configuration         |

**Step 2: Create DMS replication infrastructure**

Depending on the workload, use provisioned DMS replication infrastructure or DMS Serverless where supported.

Configure networking, VPC connectivity, security groups, IAM roles, and encryption.

**Step 3: Create source and target endpoints**

For example:

```text
Source: RDS PostgreSQL
Target: Amazon S3
```

**Step 4: Create a replication task**

AWS DMS supports three principal migration modes.

| Migration mode  | Purpose                                                  |
| --------------- | -------------------------------------------------------- |
| Full load       | Copy existing records                                    |
| CDC only        | Capture ongoing changes from a valid starting position   |
| Full load + CDC | Copy existing records and continuously replicate changes |

For a new warehouse, I would generally choose **Full load + CDC**.

**Step 5: Define table mappings**

```json
{
  "rules": [
    {
      "rule-type": "selection",
      "rule-id": "1",
      "rule-name": "include-customers",
      "object-locator": {
        "schema-name": "public",
        "table-name": "customers"
      },
      "rule-action": "include"
    }
  ]
}
```

**Step 6: Write raw data into S3**

An illustrative folder organization:

```text
s3://enterprise-raw/
    sales/
        customers/
            full_load/
            cdc/
                year=2026/
                    month=12/
                        day=08/
```

The exact directory structure depends on DMS endpoint settings and any downstream organization applied.

### 5.3 AWS DMS CDC output

A simplified CDC file might contain:

```csv
op,customer_id,customer_name,city
I,101,Rahul,Mumbai
U,101,Rahul,Delhi
I,102,Aman,Pune
D,102,Aman,Pune
```

Where:

- `I` means insert.
- `U` means update.
- `D` means delete.

AWS DMS supports CSV and Parquet for S3 ingestion, subject to configuration and feature restrictions.

One important trade-off is that [DMS S3 PreserveTransactions](https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Target.S3.html) writes ordered CDC changes as CSV regardless of the Parquet format setting. It also has endpoint-setting restrictions, including incompatibility with date partitioning and added column headers; the displayed CSV and folders are conceptual examples, not that exact configured output.

I would retain sufficient source ordering metadata rather than assuming S3 file creation time or filename order represents database transaction order.

### 5.4 Direct DMS replication to a warehouse vs S3 staging

| Factor                  | Direct replication       | Through S3                     |
| ----------------------- | ------------------------ | ------------------------------ |
| Architecture            | Simpler                  | More components                |
| Replay                  | More limited             | Flexible                       |
| Raw event retention     | Depends on target design | Excellent                      |
| Complex transformations | Limited                  | Extensive                      |
| Multiple consumers      | Less flexible            | Highly flexible                |
| Latency                 | Potentially lower        | Depends on processing interval |
| Recovery and backfill   | More tightly coupled     | Independent                    |

For enterprise analytics, I generally prefer durable raw storage before applying business transformations.

## 6. Debezium vs Kafka vs AWS DMS

It is important to understand that Kafka is not a direct replacement for Debezium.

- **Debezium:** Captures database changes.
- **Kafka:** Stores and distributes change events.
- **AWS DMS:** Managed database migration and change replication.

Debezium and Kafka are complementary technologies.

#### Debezium + Kafka vs AWS DMS

| Factor                         | Debezium + Kafka                             | AWS DMS                                        |
| ------------------------------ | -------------------------------------------- | ---------------------------------------------- |
| Deployment                     | Self-managed or managed platforms            | AWS-managed service                            |
| Infrastructure effort          | Higher                                       | Lower                                          |
| Cloud independence             | High                                         | AWS-centric                                    |
| Event-driven applications      | Excellent                                    | Supported through appropriate targets          |
| Multiple independent consumers | Native Kafka capability                      | Depends on destination                         |
| Replay                         | Kafka retention and raw archive              | Depends on destination                         |
| Event customization            | High                                         | Moderate                                       |
| Schema Registry integration    | Natural Kafka ecosystem integration          | Requires additional design                     |
| Initial snapshot               | Supported                                    | Supported                                      |
| Continuous CDC                 | Supported                                    | Supported                                      |
| Operational responsibility     | More control, more responsibility            | Reduced infrastructure management              |
| Cost model                     | Broker, connector, storage and compute costs | Replication capacity and related service costs |

#### When would I choose which?

| Scenario                                       | Preferred approach                |
| ---------------------------------------------- | --------------------------------- |
| Existing Kafka-based ecosystem                 | Debezium + Kafka                  |
| Operational event-driven microservices         | Debezium + Kafka                  |
| Multiple real-time consumers                   | Debezium + Kafka                  |
| Straightforward RDS-to-Redshift replication    | AWS DMS                           |
| AWS-centric team with limited Kafka expertise  | AWS DMS                           |
| Large enterprise lakehouse                     | Either, depending on requirements |
| Cloud-neutral architecture                     | Debezium + Kafka                  |
| One-time migration plus continuous replication | AWS DMS is a strong candidate     |

## 7. How do you transition from an initial snapshot to continuous CDC?

This is one of the most important CDC design problems.

Transaction logs generally do not contain the complete historical state of a database. They contain changes retained within the configured log history.

Therefore, a new CDC pipeline typically requires two phases:

1. Initial snapshot.
2. Continuous change capture.

### 7.1 The naive approach and its problem

Suppose the initial snapshot starts at 10:00 AM and completes at 10:30 AM.

During these 30 minutes, applications continue modifying the database.

If CDC starts only from the current log position at 10:30, changes that occurred during the snapshot might be permanently missed.

### 7.2 Correct approach: Consistent snapshot with log position

The correct design coordinates a consistent database snapshot with a corresponding transaction-log position.

Suppose the snapshot boundary is source position `LSN 1000`.

#### Implementation sequence

**Step 1:** Establish a replication starting point.

**Step 2:** Establish a consistent snapshot coordinated with that starting point.

**Step 3:** Ensure subsequent changes remain available in the source log or are captured into a durable buffer.

**Step 4:** Extract existing records.

**Step 5:** Load snapshot records into the target.

**Step 6:** Process changes following the coordinated snapshot boundary.

**Step 7:** Continue processing incoming events.

**Step 8:** Validate the target once the replication backlog has been processed.

The exact coordination protocol is database- and connector-specific. Simply obtaining a current LSN and then opening an unrelated JDBC snapshot is not necessarily safe.

[data-warehouse-diagram:cdc-snapshot-handoff]

### 7.3 Example

Initial snapshot:

| Customer ID | City    | Snapshot position |
| ----------- | ------- | ----------------- |
| 101         | Mumbai  | 1000              |
| 102         | Pune    | 1000              |
| 103         | Chennai | 1000              |

Changes occurring during the snapshot:

| Position | Operation | Customer ID | City  |
| -------- | --------- | ----------- | ----- |
| 1001     | UPDATE    | 101         | Delhi |
| 1002     | DELETE    | 102         | —     |
| 1003     | INSERT    | 104         | Patna |

After applying the snapshot and subsequent changes:

| Customer ID | City    |
| ----------- | ------- |
| 101         | Delhi   |
| 103         | Chennai |
| 104         | Patna   |

No committed change is lost, provided that the snapshot boundary is correct and all necessary change records remain available.

#### How Debezium handles this

With:

```text
"snapshot.mode": "initial"
```

Debezium establishes its initial snapshot and associated source position. After completing the snapshot, it resumes change streaming from the appropriate recorded position.

AWS DMS provides a similar outcome through its Full load + CDC mode, using its own replication and change-buffering mechanism.

### 7.4 What if the source table contains one billion rows?

A single long-running initial snapshot may create problems:

- Long-running database transactions.
- Increased WAL retention.
- Database disk pressure.
- MVCC cleanup delays.
- High network utilization.
- Excessive snapshot duration.
- Extended time before the warehouse becomes available.

I would evaluate incremental snapshots, controlled chunk sizes, snapshot throttling, and replica-based extraction where supported.

Debezium incremental snapshots can divide tables into primary-key ranges and coordinate snapshot reads with concurrent streaming changes.

This requires the connector's snapshot reconciliation protocol. Independently querying arbitrary chunks while CDC runs is not sufficient because older snapshot rows could overwrite newer updates.

## 8. How do you handle out-of-order CDC events?

Out-of-order events occur when changes arrive at the downstream processing layer in an order different from their original source order.

### 8.1 Why do out-of-order events occur?

Common causes include:

- Multiple Kafka partitions.
- Parallel consumers.
- Asynchronous processing.
- Network delays.
- Consumer retries.
- Concurrent Spark jobs.
- Reprocessing older files.
- Different micro-batch completion times.
- Changes to Kafka partitioning.
- Snapshot and streaming event overlap.

#### Example

Suppose a customer's account balance changes three times.

| Source sequence | Operation | Balance |
| --------------- | --------- | ------- |
| 100             | INSERT    | ₹10,000 |
| 110             | UPDATE    | ₹15,000 |
| 120             | UPDATE    | ₹20,000 |

However, the warehouse receives the events in this order:

| Arrival order | Source sequence | Balance |
| ------------- | --------------- | ------- |
| 1             | 100             | ₹10,000 |
| 2             | 120             | ₹20,000 |
| 3             | 110             | ₹15,000 |

If the warehouse blindly applies events in arrival order, the final balance becomes ₹15,000, which is incorrect.

The correct balance is ₹20,000.

[data-warehouse-diagram:cdc-out-of-order-state]

### 8.2 Solution 1: Partition Kafka by primary key

Use the source primary key as the Kafka message key.

```text
customer_id = 101 → Partition 0
customer_id = 102 → Partition 1
customer_id = 103 → Partition 2
```

With stable partitioning, events belonging to the same primary key are routed to the same partition.

However, Kafka partition ordering alone is insufficient if downstream processing runs concurrently or older events are replayed.

### 8.3 Solution 2: Maintain source sequence information

Every target record should retain the ordering information associated with its last successfully applied event.

For example:

```sql
CREATE TABLE customer_current (
    customer_id       BIGINT,
    customer_name     VARCHAR(100),
    city              VARCHAR(100),
    is_deleted        BOOLEAN,
    last_source_seq   DECIMAL(38, 0),
    last_updated_at   TIMESTAMP
);
```

The processing rule is:

```text
If incoming_sequence > target_sequence:
    Apply event

Otherwise:
    Ignore event for current-state projection
```

This prevents stale events from overwriting newer records.

#### What should be used as the sequence?

| Source     | Ordering information                                        |
| ---------- | ----------------------------------------------------------- |
| PostgreSQL | WAL position and connector-provided event ordering metadata |
| MySQL      | Binlog file, position and row/event ordinal                 |
| Oracle     | SCN and additional connector ordering metadata              |
| SQL Server | Commit LSN, change LSN and event sequence                   |
| Kafka      | Partition and offset, within the same partition             |

A single LSN or SCN might not uniquely identify every changed row. Multiple changes can share log-position information.

I would normalize the connector's source metadata into a deterministic, comparable event-ordering key. This might be a tuple rather than a single integer.

For example:

```text
(source_epoch, log_position, event_ordinal)
```

The source epoch helps distinguish source-log histories across controlled failovers or source replacements.

For the following SQL examples, assume `source_seq` is an already normalized, strictly ordered per-key version.

### 8.4 Solution 3: Deduplicate each micro-batch before MERGE

Suppose the staging table contains:

| Customer ID | City    | Sequence |
| ----------- | ------- | -------- |
| 101         | Mumbai  | 100      |
| 101         | Delhi   | 110      |
| 101         | Pune    | 120      |
| 102         | Chennai | 130      |

For a current-state table, retain the latest event per primary key.

```sql
SELECT
    customer_id,
    customer_name,
    city,
    operation,
    source_seq
FROM (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY customer_id
            ORDER BY source_seq DESC
        ) AS rn
    FROM staging_customer_cdc
) ranked
WHERE rn = 1;
```

Result:

| Customer ID | City    | Sequence |
| ----------- | ------- | -------- |
| 101         | Pune    | 120      |
| 102         | Chennai | 130      |

This also avoids multiple source rows matching the same target row during a warehouse `MERGE`, which can cause errors or nondeterministic results.

**Important:** Selecting the latest event is appropriate for current-state replication when events contain complete usable after-images. It is not appropriate for historical event tables or partial-update events that must be applied sequentially.

### 8.5 Handling cross-table transaction ordering

Suppose a banking transaction performs:

```sql
BEGIN;

UPDATE accounts
SET balance = balance - 5000
WHERE account_id = 101;

UPDATE accounts
SET balance = balance + 5000
WHERE account_id = 102;

INSERT INTO transfers
VALUES (9001, 101, 102, 5000);

COMMIT;
```

These changes might be routed to different Kafka partitions or topics.

Consequently, the warehouse could temporarily see the debit without the credit.

For ordinary analytical workloads, temporary eventual consistency may be acceptable.

For financial reconciliation, it may not be acceptable.

In that case, I would capture transaction metadata, buffer events until the transaction is complete, verify the expected event count, and apply the complete transaction atomically where the target supports it.

Debezium supports [transaction boundary metadata](https://debezium.io/documentation/reference/stable/connectors/postgresql.html) for supported connectors, including event ordering information within transactions.

[data-warehouse-diagram:cdc-transaction-boundary]

## 9. How do you handle duplicate CDC events?

Most production CDC architectures should be designed with the assumption that events can be delivered more than once.

### 9.1 Why do duplicates occur?

Consider the following sequence:

1. A consumer reads Kafka offset 500.
2. The consumer successfully writes the record into the warehouse.
3. The consumer crashes before committing the next offset, 501.
4. The consumer restarts.
5. Offset 500 is processed again.

This is an expected consequence of at-least-once processing.

The important objective is not necessarily to eliminate duplicate deliveries. It is to prevent duplicate business effects.

### 9.2 Different types of duplication

| Duplicate type         | Example                                                 | Solution                                   |
| ---------------------- | ------------------------------------------------------- | ------------------------------------------ |
| Transport duplicate    | Same Kafka record consumed twice                        | Topic, partition and offset tracking       |
| Source-event duplicate | Same database event republished at a new Kafka offset   | Stable source event identifier             |
| Batch duplicate        | Airflow retries a completed batch                       | Batch manifest and idempotent processing   |
| Business duplicate     | Application inserts the same business transaction twice | Business-level uniqueness rules            |
| Snapshot duplicate     | Record appears in snapshot and CDC                      | Snapshot-aware ordering and reconciliation |

### 9.3 Maintain a unique event identifier

A CDC event identifier should be derived from stable source metadata.

For example:

```text
event_id = HASH(
    source_system,
    source_epoch,
    source_table,
    transaction_identifier,
    log_position,
    event_ordinal
)
```

Snapshot events may require a separate identity strategy using the snapshot generation, table, and primary key.

Kafka metadata is also useful:

```text
topic + partition + offset
```

However, Kafka offsets identify Kafka records, not necessarily unique source database changes.

If the connector republishes the same change at a different Kafka offset, offset-based deduplication alone will not detect it.

### 9.4 Deduplicate immutable event history

```sql
SELECT *
FROM (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY event_id
            ORDER BY ingestion_timestamp
        ) AS rn
    FROM raw_customer_cdc
) events
WHERE rn = 1;
```

For a historical table, I would preserve all distinct business changes while removing repeated deliveries of the same event.

Consider:

| Event ID | Customer ID | Operation | City   |
| -------- | ----------- | --------- | ------ |
| E100     | 101         | INSERT    | Mumbai |
| E101     | 101         | UPDATE    | Delhi  |
| E101     | 101         | UPDATE    | Delhi  |
| E102     | 101         | UPDATE    | Pune   |

After deduplication:

| Event ID | Customer ID | Operation | City   |
| -------- | ----------- | --------- | ------ |
| E100     | 101         | INSERT    | Mumbai |
| E101     | 101         | UPDATE    | Delhi  |
| E102     | 101         | UPDATE    | Pune   |

Do not deduplicate historical changes using only the customer ID. That would destroy valid history.

[data-warehouse-diagram:cdc-event-history-dedup]

### 9.5 Idempotent warehouse processing

Idempotency means executing an operation multiple times produces the same logical result as executing it once.

For example:

```sql
UPDATE customers
SET balance = 20000
WHERE customer_id = 101;
```

Executing this statement twice leaves the same balance.

However:

```sql
UPDATE customers
SET balance = balance + 5000
WHERE customer_id = 101;
```

Executing this statement twice adds ₹10,000 instead of ₹5,000.

The second operation is not idempotent unless it is protected by a unique processed-event identifier.

For CDC pipelines, assigning absolute after-image values is generally easier to make idempotent than repeatedly applying relative changes.

### 9.6 Exactly-once delivery vs exactly-once processing

These are different concepts.

| Concept               | Meaning                                                       |
| --------------------- | ------------------------------------------------------------- |
| At-most-once          | An event may be lost but is not retried                       |
| At-least-once         | An event is retried but may be delivered repeatedly           |
| Exactly-once delivery | Each event is delivered once within a defined system boundary |
| Exactly-once effect   | Each logical change affects the final business state once     |

Kafka transactions provide strong guarantees within supported Kafka processing workflows. They do not automatically make writes to an external data warehouse exactly-once.

External database writes must be coordinated with processing checkpoints or made safely repeatable.

My preferred design is:

**At-least-once delivery + stable event identity + idempotent target writes = effectively exactly-once business results**, subject to the correctness of the complete pipeline.

## 10. How do you propagate hard deletes?

Hard deletes are one of the biggest advantages of log-based CDC.

Suppose the source executes:

```sql
DELETE FROM customers
WHERE customer_id = 101;
```

A timestamp-based pipeline cannot normally detect this deletion because the record no longer exists.

A log-based CDC connector captures the deletion from the transaction log.

### 10.1 Debezium delete event

A simplified delete event:

```json
{
  "before": {
    "customer_id": 101,
    "customer_name": "Rahul",
    "city": "Delhi"
  },
  "after": null,
  "op": "d",
  "source": {
    "lsn": 987654321
  }
}
```

Depending on replica identity configuration, the before-image might contain only the primary key rather than all previous values.

### 10.2 Delete events vs tombstone events

Debezium can publish two Kafka records for a deletion.

| Event           | Key             | Value                    |
| --------------- | --------------- | ------------------------ |
| Delete event    | Customer ID 101 | CDC envelope with `op=d` |
| Tombstone event | Customer ID 101 | NULL                     |

The delete event communicates the database change.

The tombstone allows Kafka log compaction to eventually remove records associated with that key; see [Debezium delete and tombstone behavior](https://debezium.io/documentation/reference/stable/connectors/postgresql.html).

[data-warehouse-diagram:cdc-delete-semantics]

A tombstone is not simply another ordinary database delete record. The consumer must handle it according to the event contract without accidentally double-applying the deletion.

### 10.3 Three strategies for warehouse deletes

[data-warehouse-diagram:cdc-delete-strategies]

#### Strategy A: Physical delete

```sql
DELETE FROM customer_current
WHERE customer_id = 101;
```

Suitable for source-mirroring tables where the destination must exactly represent the source's current records.

Advantages:

- Removes obsolete records.
- Simple current-state queries.
- Mirrors operational state.

Disadvantages:

- Can destroy historical information.
- Can affect historical fact-to-dimension relationships.
- Can allow old events to recreate deleted records.
- Makes historical reconciliation harder.

#### Strategy B: Logical delete

```sql
UPDATE customer_current
SET
    is_deleted = TRUE,
    deleted_at = CURRENT_TIMESTAMP
WHERE customer_id = 101;
```

The active customer view becomes:

```sql
CREATE VIEW active_customers AS
SELECT *
FROM customer_current
WHERE is_deleted = FALSE;
```

Advantages include preserving history, enabling recovery, and retaining sequence metadata for deduplication.

This is generally my preference for an internal replicated-state table unless physical deletion is required.

#### Strategy C: Expire an SCD Type 2 record

```sql
UPDATE dim_customer
SET
    effective_end_at = :source_delete_time,
    is_current = FALSE
WHERE customer_id = 101
  AND is_current = TRUE;
```

The dimension record remains available for historical reporting, but it is no longer active.

For example:

| Surrogate key | Customer ID | City   | Start date | End date | Current |
| ------------- | ----------- | ------ | ---------- | -------- | ------- |
| 1001          | 101         | Mumbai | Jan 1      | Feb 1    | No      |
| 1002          | 101         | Delhi  | Feb 1      | Mar 1    | No      |

Historical transactions can still reference their original dimension surrogate keys.

For late-arriving deletes, the appropriate historical interval may need to be reconstructed rather than simply closing whichever row is currently active.

### 10.4 The deleted-record resurrection problem

This is a common senior-level interview scenario.

Consider the following events:

| Source sequence | Operation | Customer ID |
| --------------- | --------- | ----------- |
| 100             | INSERT    | 101         |
| 110             | UPDATE    | 101         |
| 120             | DELETE    | 101         |

The warehouse processes the delete and physically removes customer 101.

Later, an older event with sequence 110 is replayed.

Because customer 101 no longer exists, a naive `MERGE` treats the event as a new insert.

The deleted customer is incorrectly resurrected.

#### Solution: Maintain a deletion ledger

```sql
CREATE TABLE customer_delete_ledger (
    customer_id BIGINT,
    delete_sequence DECIMAL(38, 0),
    deleted_at TIMESTAMP
);
```

Before applying an insert or update, check whether its source version is newer than the recorded deletion version.

Alternatively, retain a logically deleted record in the current-state table.

A legitimate later insert with sequence 130 should be permitted. An older replay with sequence 110 should be rejected.

This is why maintaining sequence information even for deleted records is critical.

### 10.5 Regulatory deletion requirements

A business deletion is different from a legally required data-erasure request.

If sensitive personal data must be permanently erased, the deletion workflow may need to cover:

- Current-state tables.
- Historical tables.
- Raw CDC archives.
- Kafka records and retention policies.
- Lakehouse snapshots and expired files.
- Backups, subject to applicable retention requirements.
- Derived analytical datasets.

A logical deletion flag alone does not constitute permanent data erasure.

## 11. Implementing CDC using SQL MERGE

Consider a normalized staging table:

```sql
CREATE TABLE staging_customer_cdc (
    event_id       VARCHAR(200),
    customer_id    BIGINT,
    customer_name  VARCHAR(100),
    city           VARCHAR(100),
    operation      VARCHAR(1),
    source_seq     DECIMAL(38, 0),
    source_ts      TIMESTAMP,
    ingestion_ts   TIMESTAMP
);
```

Assume the normalization layer has converted source-specific operation codes into:

```text
I = Insert
U = Update
D = Delete
R = Snapshot read
```

Before ranking, reject null business keys, missing event identities, invalid operations, unorderable sequences and conflicting payloads that claim the same complete event identity or source version. The target must have valid non-null sequence state for existing rows.

#### Step 1: Remove duplicate deliveries

```sql
CREATE TEMP TABLE unique_events AS
SELECT *
FROM (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY event_id
            ORDER BY ingestion_ts
        ) AS rn
    FROM staging_customer_cdc
) x
WHERE rn = 1;
```

#### Step 2: Select the latest event per primary key

```sql
CREATE TEMP TABLE latest_events AS
SELECT *
FROM (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY customer_id
            ORDER BY source_seq DESC
        ) AS latest_rn
    FROM unique_events
) x
WHERE latest_rn = 1;
```

#### Step 3: Apply inserts, updates and deletes

The following is a Snowflake-style `MERGE` implementation using logical deletion.

```sql
MERGE INTO customer_current AS target
USING latest_events AS source

ON target.customer_id = source.customer_id

WHEN MATCHED
    AND source.source_seq > target.last_source_seq
    AND source.operation = 'D'

THEN UPDATE SET
    target.is_deleted = TRUE,
    target.last_source_seq = source.source_seq,
    target.last_updated_at = source.source_ts

WHEN MATCHED
    AND source.source_seq > target.last_source_seq
    AND source.operation IN ('I', 'U', 'R')

THEN UPDATE SET
    target.customer_name = source.customer_name,
    target.city = source.city,
    target.is_deleted = FALSE,
    target.last_source_seq = source.source_seq,
    target.last_updated_at = source.source_ts

WHEN NOT MATCHED
    AND source.operation = 'D'

THEN INSERT (
    customer_id,
    customer_name,
    city,
    is_deleted,
    last_source_seq,
    last_updated_at
)
VALUES (
    source.customer_id,
    NULL,
    NULL,
    TRUE,
    source.source_seq,
    source.source_ts
)

WHEN NOT MATCHED
    AND source.operation IN ('I', 'U', 'R')

THEN INSERT (
    customer_id,
    customer_name,
    city,
    is_deleted,
    last_source_seq,
    last_updated_at
)
VALUES (
    source.customer_id,
    source.customer_name,
    source.city,
    FALSE,
    source.source_seq,
    source.source_ts
);
```

[data-warehouse-diagram:cdc-sequence-merge]

#### Why is this implementation reliable?

It handles several important scenarios.

| Scenario                        | Result                |
| ------------------------------- | --------------------- |
| New record arrives              | Insert                |
| Newer update arrives            | Update                |
| Older update arrives            | Ignore                |
| Duplicate event arrives         | Ignore                |
| Delete arrives                  | Mark deleted          |
| Delete arrives before an insert | Store deletion marker |
| Old insert arrives after delete | Ignore                |
| Legitimate newer insert arrives | Reactivate record     |

The unmatched-delete clause is particularly important. It prevents older inserts from resurrecting a record even if the delete is the first event observed for that primary key.

#### Implementation considerations

The example assumes:

- Complete after-images for inserts and updates.
- A deterministic source sequence.
- One logical target row per primary key.
- Correct normalization of snapshot events.
- Serialized or otherwise safely coordinated concurrent writers.

Warehouse SQL syntax and transaction behavior vary. Snowflake, Redshift, BigQuery and Iceberg-based engines may require different implementations of the same logical algorithm.

## 12. How would you implement CDC using Spark Structured Streaming?

Spark Structured Streaming is useful when CDC events require complex transformations, data-quality checks, enrichment, and lakehouse integration.

#### Step 1: Read Kafka events

```python
from pyspark.sql import functions as F

raw_stream = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", "broker1:9092,broker2:9092")
    .option("subscribe", "sales.public.customers")
    .option("startingOffsets", "earliest")
    .option("failOnDataLoss", "true")
    .load()
)

raw_events = raw_stream.select(
    F.col("key").alias("event_key_bytes"),
    F.col("value").alias("event_value_bytes"),
    F.col("key").cast("string").alias("event_key"),
    F.col("value").cast("string").alias("event_value"),
    F.col("topic"),
    F.col("partition"),
    F.col("offset"),
    F.col("timestamp").alias("kafka_timestamp"),
    F.current_timestamp().alias("ingestion_ts"),
)
```

The `startingOffsets` setting applies when initializing a new streaming query. Existing checkpoint state normally determines the resume position.

The text fields in this raw example assume JSON/text serialization. Original binary key/value columns are also retained so string casts cannot destroy the replay payload. For Avro or Protobuf, use the appropriate schema-aware deserializer; the text representation is not a substitute.

[data-warehouse-diagram:cdc-raw-and-curated]

#### Step 2: Persist raw events

For example, using an appropriately configured Delta Lake environment:

```python
raw_query = (
    raw_events.writeStream
    .format("delta")
    .outputMode("append")
    .option("checkpointLocation", "s3://checkpoints/customers/raw/")
    .start("s3://raw-cdc/customers/")
)
```

This creates a durable replay layer.

#### Step 3: Normalize CDC events

The normalization layer extracts:

```text
event_id
customer_id
operation
before_image
after_image
source_sequence
transaction_id
source_timestamp
ingestion_timestamp
schema_version
```

Primary keys must remain available for delete events even when the after-image is NULL.

#### Step 4: Apply changes using foreachBatch

```python
from pyspark.sql import functions as F
from pyspark.sql.window import Window

def process_cdc_batch(batch_df, batch_id):
    invalid = (
        F.col("event_id").isNull()
        | F.col("customer_id").isNull()
        | F.col("source_seq").isNull()
        | F.col("operation").isNull()
        | (~F.col("operation").isin("I", "U", "D", "R"))
    )
    if batch_df.filter(invalid).limit(1).count():
        raise ValueError("Invalid normalized CDC identity, operation or sequence")

    # Conflicting duplicate payloads must already have been rejected.
    unique_events = batch_df.dropDuplicates(["event_id"])
    window = (
        Window.partitionBy("customer_id")
        .orderBy(F.col("source_seq").desc(), F.col("event_id").desc())
    )
    latest_events = (
        unique_events
        .withColumn("rn", F.row_number().over(window))
        .filter(F.col("rn") == 1)
        .drop("rn")
    )
    latest_events.createOrReplaceTempView("customer_cdc_batch")

    spark.sql("""
        MERGE INTO warehouse.customer_current AS t
        USING customer_cdc_batch AS s

        ON t.customer_id = s.customer_id

        WHEN MATCHED
            AND s.source_seq > t.last_source_seq
            AND s.operation = 'D'

        THEN UPDATE SET
            is_deleted = TRUE,
            last_source_seq = s.source_seq,
            last_updated_at = s.source_ts

        WHEN MATCHED
            AND s.source_seq > t.last_source_seq
            AND s.operation IN ('I', 'U', 'R')

        THEN UPDATE SET
            customer_name = s.customer_name,
            city = s.city,
            is_deleted = FALSE,
            last_source_seq = s.source_seq,
            last_updated_at = s.source_ts

        WHEN NOT MATCHED
            AND s.operation = 'D'

        THEN INSERT (
            customer_id,
            customer_name,
            city,
            is_deleted,
            last_source_seq,
            last_updated_at
        )
        VALUES (
            s.customer_id,
            NULL,
            NULL,
            TRUE,
            s.source_seq,
            s.source_ts
        )

        WHEN NOT MATCHED
            AND s.operation IN ('I', 'U', 'R')

        THEN INSERT (
            customer_id,
            customer_name,
            city,
            is_deleted,
            last_source_seq,
            last_updated_at
        )
        VALUES (
            s.customer_id,
            s.customer_name,
            s.city,
            FALSE,
            s.source_seq,
            s.source_ts
        );
    """)
```

Start the processing stream:

```python
query = (
    normalized_cdc_stream.writeStream
    .foreachBatch(process_cdc_batch)
    .option("checkpointLocation", "s3://checkpoints/customers/curated/")
    .trigger(processingTime="1 minute")
    .start()
)

query.awaitTermination()
```

Here, `normalized_cdc_stream` represents the validated and decoded stream built from the durable raw layer.

The target must use a storage format and Spark integration that support `MERGE`, such as a correctly configured Iceberg or Delta Lake environment. The completed example uses complete normalized after-images for I/U/R and key-preserving D events; partial patches, unavailable TOAST values and table-wide operations require their own handling before this step.

#### Important production considerations

`foreachBatch` can rerun a batch following a failure. Therefore, it must not assume a batch executes only once.

The sequence-guarded `MERGE` makes reapplication safe for the current-state projection under the stated source-validation, target-uniqueness and writer-coordination assumptions. If concurrent commits conflict, retry or reconcile against current target state. Spark [foreachBatch](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) does not independently provide exactly-once external writes.

For immutable event-history tables, I would separately enforce event-level idempotency.

I would also avoid writing to multiple independent systems inside `foreachBatch` and assuming Spark provides atomic commits across all of them.

## 13. How do you handle schema evolution?

Transactional database schemas change over time.

Applications introduce new columns, rename fields, change data types, and remove obsolete attributes.

A CDC pipeline must handle these changes without silently corrupting downstream data.

### 13.1 Common schema changes

| Schema change                       | Risk level     | Recommended handling               |
| ----------------------------------- | -------------- | ---------------------------------- |
| Add nullable column                 | Low            | Evolve downstream schema           |
| Add required column without default | High           | Coordinated migration              |
| Remove column                       | Medium to high | Consumer migration and deprecation |
| Rename column                       | High           | Treat as a contract change         |
| INT to BIGINT                       | Relatively low | Validate type compatibility        |
| STRING to INTEGER                   | High           | Validate and explicitly convert    |
| Decimal precision change            | Medium to high | Check financial precision          |
| Change primary key                  | Very high      | Repartition and migrate identities |
| Split a table                       | Very high      | Explicit model migration           |

Compatibility depends on the serialization format, warehouse engine, and consumer expectations.

### 13.2 Use a Schema Registry

A Schema Registry stores versioned event schemas and validates compatibility rules.

Common formats include Avro, Protobuf and JSON Schema.

### 13.3 Schema compatibility modes

| Compatibility mode  | Meaning                                                          |
| ------------------- | ---------------------------------------------------------------- |
| BACKWARD            | New consumers can read data written using the previous schema    |
| FORWARD             | Existing consumers can read data written using the new schema    |
| FULL                | Both backward and forward compatibility                          |
| BACKWARD_TRANSITIVE | New consumers can read data using all earlier registered schemas |
| FORWARD_TRANSITIVE  | Earlier registered schemas can read new data                     |
| FULL_TRANSITIVE     | Both directions across the complete registered history           |
| NONE                | Compatibility checks are disabled                                |

These compatibility rules are format-specific. For long-retention CDC topics, transitive compatibility is particularly useful because consumers may need to replay multiple generations of historical schemas.

### 13.4 Example: Adding a column

Original source schema:

```sql
CREATE TABLE customers (
    customer_id BIGINT,
    customer_name VARCHAR(100),
    city VARCHAR(100)
);
```

The application adds a new column:

```sql
ALTER TABLE customers
ADD COLUMN email VARCHAR(200);
```

Schema version 1 event:

```json
{
  "customer_id": 101,
  "customer_name": "Rahul",
  "city": "Delhi"
}
```

Schema version 2 event:

```json
{
  "customer_id": 101,
  "customer_name": "Rahul",
  "city": "Delhi",
  "email": "rahul@example.com"
}
```

An appropriate nullable Avro field definition would be:

```json
{
  "name": "email",
  "type": ["null", "string"],
  "default": null
}
```

The new consumer can read older events using the default NULL value.

The older consumer can continue reading recognized fields when its serialization and schema-resolution configuration support this change.

### 13.5 How do you evolve the warehouse schema?

I would implement a schema management component that compares:

[data-warehouse-diagram:cdc-schema-boundaries]

For a compatible additive change:

```sql
ALTER TABLE customer_current
ADD COLUMN email VARCHAR(200);
```

The processing framework can either automatically apply approved additive schema changes or generate migration requests for review.

For existing customer rows, the new column may remain NULL until another change occurs or a backfill is performed.

Adding a source column with a default value does not necessarily generate a row-level CDC event for every existing record. Therefore, historical population of a newly introduced field must be designed explicitly.

### 13.6 Handling breaking changes

Suppose the application renames:

```text
customer_name → full_name
```

A naive pipeline may interpret this as:

```text
Drop customer_name
Add full_name
```

This can break consumers, dashboards, data transformations, and historical reprocessing.

I would use an expand-and-contract migration.

1. **Expand**

   Add `full_name` while retaining `customer_name`.
2. **Dual population**

   Populate both fields during the transition.
3. **Backfill**

   Populate the new field for existing records.
4. **Migrate consumers**

   Update warehouse transformations and dashboards.
5. **Validate**

   Confirm that downstream consumers no longer depend on the old field.
6. **Contract**

   Deprecate and eventually remove `customer_name`.

For incompatible changes, I might introduce a new event topic or a new schema subject:

```text
sales.public.customers.v1
sales.public.customers.v2
```

This is preferable to forcing all consumers to migrate simultaneously.

### 13.7 Does CDC automatically propagate DDL changes?

Not universally.

Schema evolution and DDL replication are different concepts.

Some connectors detect or expose schema changes through event metadata. Others provide dedicated schema-change mechanisms. Support varies by database.

For example, PostgreSQL logical decoding does not provide a general stream of arbitrary SQL DDL statements for Debezium to replay directly.

AWS DMS supports certain DDL operations, but behavior depends on the source, target, and replication settings.

I would therefore maintain an explicit schema migration process rather than assuming that all source DDL can be safely replayed against the warehouse.

### 13.8 Schema Registry is not sufficient by itself

Schema compatibility does not guarantee semantic compatibility.

Suppose a financial application changes:

```text
interest_rate = 8.5
```

to:

```text
interest_rate = 0.085
```

The field remains a decimal. The schema is technically compatible.

However, its business meaning has changed from percentage representation to fractional representation.

A downstream report could become incorrect by a factor of 100.

Therefore, enterprise CDC requires data contracts covering field meaning, units, nullability, precision, valid ranges, ownership, and change-management procedures.

## 14. How do you recover from failures and ensure no data loss?

I would maintain independent checkpoints across the pipeline.

Each pipeline stage has its own recovery boundary. A Kafka offset is not the same as a database log position.

[data-warehouse-diagram:cdc-recovery-boundaries]

### 14.1 Failure scenarios

| Failure                             | Recovery strategy                                         |
| ----------------------------------- | --------------------------------------------------------- |
| Debezium crashes                    | Resume from stored source offsets                         |
| Kafka broker fails                  | Replicated partitions and leader failover                 |
| Spark job fails                     | Restart from durable checkpoint                           |
| Warehouse MERGE fails               | Roll back and retry                                       |
| MERGE succeeds but checkpoint fails | Reprocess safely using idempotency                        |
| Invalid schema arrives              | Quarantine or pause affected processing                   |
| Source WAL is no longer available   | Re-establish baseline using a controlled snapshot         |
| Kafka retention expires             | Replay from durable raw archive                           |
| Warehouse corruption                | Rebuild from raw events or validated snapshots            |
| Source database failover            | Validate log continuity and replication-slot availability |

### 14.2 Commit checkpoints only after durable processing

The safe logical ordering is:

[data-warehouse-diagram:cdc-durable-progress]

Never advance a processing checkpoint before the required target data has been durably committed.

When possible, commit the target changes and processed-batch manifest in the same warehouse transaction. Otherwise, rely on recoverable commit metadata and idempotent replay.

### 14.3 Handling unavailable transaction logs

Suppose Debezium is offline for several days and PostgreSQL can no longer provide the log position from which the connector needs to resume.

Simply resetting the offset to the newest position would lose changes.

I would:

1. Identify the last verified source position.
2. Check Kafka and raw storage for already captured events.
3. Determine the missing interval.
4. Perform a coordinated resnapshot or targeted source reconciliation.
5. Establish a new valid replication boundary.
6. Catch up and validate the target.

A fresh snapshot can restore current-state consistency, but it cannot reconstruct intermediate historical changes that are no longer available anywhere.

For financial auditing, this distinction is critical.

### 14.4 Dead-letter queues

A dead-letter queue or quarantine table can store failed events.

```sql
CREATE TABLE cdc_failed_events (
    event_id VARCHAR(200),
    source_table VARCHAR(100),
    raw_payload VARCHAR,
    error_message VARCHAR,
    source_position VARCHAR(200),
    failed_at TIMESTAMP,
    retry_count INTEGER,
    status VARCHAR(30)
);
```

Typical reasons include deserialization failures, incompatible schemas, missing primary keys, invalid data types, and transformation errors.

However, I would not blindly send invalid records to a DLQ and continue processing.

If a failed event affects financial balances or a sequence of dependent changes, subsequent events may become inconsistent.

The framework should distinguish between:

| Error category                   | Action                           |
| -------------------------------- | -------------------------------- |
| Recoverable infrastructure error | Retry                            |
| Temporary warehouse failure      | Retry with backoff               |
| Invalid individual event         | Quarantine if correctness allows |
| Breaking schema change           | Pause affected processing        |
| Source-log continuity failure    | Stop and reconcile               |
| Critical financial data error    | Fail closed and investigate      |

## 15. How would you build a generic metadata-driven CDC framework?

For an enterprise with hundreds of source tables, I would avoid creating a separate custom pipeline for every table.

Instead, I would maintain a central CDC configuration table.

```sql
CREATE TABLE cdc_table_config (
    source_system          VARCHAR(100),
    source_schema          VARCHAR(100),
    source_table           VARCHAR(100),
    target_table           VARCHAR(200),
    primary_keys           VARCHAR(500),
    ingestion_type         VARCHAR(30),
    target_load_strategy   VARCHAR(30),
    delete_strategy        VARCHAR(30),
    schema_policy          VARCHAR(30),
    expected_latency_sec   INTEGER,
    enabled                BOOLEAN
);
```

Example configuration:

| Source table         | Primary key    | Target strategy      | Delete strategy |
| -------------------- | -------------- | -------------------- | --------------- |
| Customers            | customer_id    | SCD Type 2           | Expire          |
| Orders               | order_id       | Upsert               | Logical         |
| Payments             | payment_id     | Upsert + history     | Retain audit    |
| Account transactions | transaction_id | Event history        | Controlled      |
| Products             | product_id     | Current-state upsert | Logical         |

#### Framework components

The framework should provide reusable modules for connector management, event deserialization, schema evolution, deduplication, sequencing, upserts, historical modeling, delete propagation, checkpoint management, monitoring, reconciliation, and backfills.

[data-warehouse-diagram:cdc-framework-modules]

#### Audit table

```sql
CREATE TABLE cdc_batch_audit (
    pipeline_id VARCHAR(100),
    batch_id VARCHAR(100),
    source_table VARCHAR(100),

    checkpoint_start VARCHAR(200),
    checkpoint_end VARCHAR(200),

    records_received BIGINT,
    records_inserted BIGINT,
    records_updated BIGINT,
    records_deleted BIGINT,
    duplicate_records BIGINT,
    stale_records BIGINT,
    rejected_records BIGINT,

    started_at TIMESTAMP,
    completed_at TIMESTAMP,
    status VARCHAR(30),
    error_message VARCHAR
);
```

For a partitioned Kafka source, I would maintain checkpoint ranges per partition in a separate child table rather than representing the entire topic with one offset.

This makes operational recovery, auditing, and data-quality investigations much easier.

## 16. How would you design a CDC pipeline processing 10,000 events per second?

Suppose an enterprise has the following requirements.

| Requirement                   | Value                           |
| ----------------------------- | ------------------------------- |
| CDC throughput                | 10,000 events/second            |
| Average serialized event size | 2 KB                            |
| Data freshness SLA            | Under 5 minutes                 |
| Source tables                 | 200                             |
| Kafka replication factor      | 3                               |
| Warehouse                     | Redshift, Snowflake or BigQuery |

#### Capacity estimation

#### Illustrative CDC sizing

| Assumption or result | Value |
| --- | --- |
| Events per second | 10,000 |
| Serialized bytes per event | 2 KB, decimal |
| Logical ingestion rate | 20 MB/second |
| Daily events | 864 million |
| Daily raw data | 1.728 TB |
| Kafka retention | 7 days |
| Replication factor | 3 |
| Modeled replicated retention storage | 36.288 TB |
| Events per minute | 600,000 |
| Events per five minutes | 3,000,000 |

This excludes compression effects, indexes, protocol overhead, cleanup delay and capacity headroom.

For the default workload:

**Logical ingestion rate = 10,000 events/second × 2 KB/event = 20 MB/second**, using decimal units.

Daily data volume:

**Daily raw data = 20 MB/second × 86,400 seconds/day = 1,728,000 MB/day = 1.728 TB/day.**

For seven days of Kafka retention and replication factor three:

**Modeled replicated storage = 1.728 TB/day × 7 days × 3 replicas = 36.288 TB.**

This is an uncompressed logical storage estimate, not the final provisioned broker disk requirement.

#### Production design decisions

| Component          | Design                                                 |
| ------------------ | ------------------------------------------------------ |
| Source database    | Monitor logical decoding capacity and WAL growth       |
| Debezium           | Distributed Kafka Connect deployment                   |
| Kafka              | Replicated brokers and workload-based partition sizing |
| Raw storage        | S3 with compressed columnar files where appropriate    |
| Processing         | Spark Structured Streaming or Flink                    |
| Target loading     | Bulk staging and micro-batch MERGE                     |
| Historical storage | Append-only deduplicated event tables                  |
| Warehouse          | Workload isolation and efficient table organization    |
| Monitoring         | End-to-end freshness and completeness tracking         |

#### Why not issue 10,000 warehouse INSERT or UPDATE statements per second?

Analytical warehouses are generally optimized for bulk, distributed processing rather than individual transactional mutations.

Applying every CDC event as a separate SQL statement can cause:

- Excessive query overhead.
- High warehouse compute costs.
- Write contention.
- Small-file creation.
- Repeated table scans.
- Poor throughput.

Instead, I would collect events into micro-batches.

At 10,000 events per second:

| Batch interval | Number of events |
| -------------- | ---------------- |
| 10 seconds     | 100,000          |
| 30 seconds     | 300,000          |
| 1 minute       | 600,000          |
| 5 minutes      | 3,000,000        |

I would benchmark a 30–60-second batch interval initially, leaving sufficient time for processing, retries and warehouse commits within the five-minute SLA.

[data-warehouse-diagram:cdc-sized-microbatches]

#### Lakehouse table optimization

If Iceberg is used as an intermediate table format, frequent CDC upserts can generate small data files, delete files, and metadata growth.

I would schedule appropriate data-file compaction, delete-file maintenance, snapshot expiration, orphan-file cleanup, and manifest optimization.

Compaction and retention policies must preserve the required replay and time-travel guarantees.

## 17. How do you monitor and validate a production CDC pipeline?

A successful connector status does not necessarily mean that the warehouse is correct or current.

I would monitor every stage independently.

### 17.1 End-to-end latency

**CDC latency = Warehouse commit time − Source commit time**, using the intended timestamp semantics and a consistent clock basis.

#### Illustrative CDC monitoring snapshot

| Metric | Example value |
| --- | --- |
| Throughput | 10,240 events/second |
| P95 end-to-end latency | 48 seconds |
| Kafka lag | 18,420 offsets behind, under the monitored definition |
| Source WAL retained | 8.4 GB |
| Failed events | 0 |
| Duplicate events ignored | 1,284 |
| Source-target reconciliation | Passed at the verified boundary |

These are hypothetical metrics, not live infrastructure data. Compute latency from the intended source-commit timestamp and aligned clock semantics; a connector processing timestamp can measure a different interval.

### 17.2 Important monitoring metrics

| Layer           | Metrics                                                    |
| --------------- | ---------------------------------------------------------- |
| Source database | WAL growth, replication-slot lag, CPU, disk                |
| Debezium        | Connector status, snapshot progress, source lag, errors    |
| AWS DMS         | Source CDC latency, target CDC latency, task errors        |
| Kafka           | Consumer lag, throughput, ISR, under-replicated partitions |
| Spark           | Batch duration, input rate, processing rate, state size    |
| Warehouse       | MERGE duration, query failures, scan volume                |
| Data quality    | Missing keys, duplicates, null violations, rejected events |
| Business        | Financial totals, row-level reconciliation, freshness      |

### 17.3 Source-target reconciliation

I would validate:

- Row counts at an agreed consistency boundary.
- Primary-key completeness.
- Missing and unexpected records.
- Hash totals across key ranges.
- Insert, update and delete counts.
- Financial amounts and transaction totals.
- Latest source positions.
- Deleted-record correctness.

Example:

```sql
SELECT
    COUNT(*) AS active_customer_count,
    COUNT(DISTINCT customer_id) AS unique_customers
FROM customer_current
WHERE is_deleted = FALSE;
```

Check for duplicate target keys:

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM customer_current
GROUP BY customer_id
HAVING COUNT(*) > 1;
```

For a payment table:

```sql
SELECT
    payment_date,
    COUNT(*) AS payment_count,
    SUM(payment_amount) AS total_payment_amount
FROM fact_payments
GROUP BY payment_date;
```

These results should be compared against the source at a consistent replication boundary.

Comparing a continuously changing source with a lagging warehouse without aligning their positions can generate misleading reconciliation failures.

## 18. Important edge cases in production CDC

A senior data engineer should also consider the following scenarios.

| Edge case                             | Recommended solution                                          |
| ------------------------------------- | ------------------------------------------------------------- |
| Table without primary key             | Establish a stable unique key or use a specialized strategy   |
| Primary key changes                   | Process old-key deletion and new-key creation                 |
| Source transaction rollback           | Only apply committed changes                                  |
| Multiple updates within a transaction | Preserve event order when history is required                 |
| Long-running transactions             | Monitor log retention and transaction buffering               |
| TRUNCATE operation                    | Explicit table-level event handling and ordering barriers     |
| Database failover                     | Verify source offsets, slot availability and continuity       |
| New source table                      | Coordinated initial or incremental snapshot                   |
| Large binary columns                  | Evaluate payload limits and LOB handling                      |
| Partial after-image                   | Preserve unchanged fields and apply patches in order          |
| Hot Kafka partition                   | Investigate key skew and downstream processing design         |
| Multiple databases using same ID      | Namespace keys using source-system identity                   |
| Source and target type differences    | Explicit type mapping and precision validation                |
| Concurrent warehouse writers          | Serialize or coordinate conflicting key updates               |
| Old events replayed after deletion    | Persistent deletion marker                                    |
| Schema evolution during snapshot      | Follow connector-specific restrictions and migration controls |
| Source-log retention exhausted        | Reconcile and establish a new consistent baseline             |

## 19. Security considerations

CDC events can contain highly sensitive information because they may include both previous and new values.

For example, updating a customer's email address could expose both addresses in a single event.

I would implement the following security controls.

| Security requirement    | Implementation                                |
| ----------------------- | --------------------------------------------- |
| Database access         | Dedicated least-privilege replication account |
| Credential management   | Secrets Manager or equivalent                 |
| Network isolation       | Private subnets, restricted security groups   |
| Encryption in transit   | TLS                                           |
| Encryption at rest      | KMS-managed encryption                        |
| Kafka authorization     | Topic-level ACLs                              |
| Warehouse authorization | RBAC and appropriate row/column access        |
| Sensitive fields        | Masking, tokenization or exclusion            |
| Raw CDC access          | Restricted ingestion and audit roles          |
| Data retention          | Business and regulatory retention policies    |
| Auditability            | Access logs and pipeline audit records        |

For financial systems, I would explicitly classify account identifiers, payment details, customer PII, transaction amounts, and sensitive operational metadata before allowing them into a shared CDC platform.

## 20. Recommended production architecture across cloud warehouses

| Component           | AWS / Redshift    | Snowflake                           | GCP / BigQuery                    |
| ------------------- | ----------------- | ----------------------------------- | --------------------------------- |
| Source capture      | DMS / Debezium    | Debezium or supported managed CDC   | Datastream / Debezium             |
| Messaging           | Amazon MSK        | Kafka                               | Kafka where required              |
| Raw storage         | S3                | External object storage             | GCS                               |
| Processing          | Glue / EMR        | Spark / Snowflake SQL               | Dataflow / Dataproc               |
| Ingestion           | COPY into staging | Snowpipe / streaming ingestion      | Storage Write API or load jobs    |
| Apply changes       | MERGE             | MERGE                               | MERGE or supported native CDC     |
| Historical modeling | SQL / Iceberg     | SQL / Dynamic Tables where suitable | SQL / incremental transformations |
| Orchestration       | Airflow / MWAA    | Airflow / Tasks                     | Cloud Composer / Airflow          |
| Monitoring          | CloudWatch        | Warehouse and pipeline monitoring   | Cloud Monitoring                  |

Given a stack involving Spark, Kafka, Debezium, AWS EMR, Iceberg and Airflow, the following architecture is a natural fit for a reusable enterprise CDC platform.

[data-warehouse-diagram:cdc-production-platform]

This architecture supports multiple consumers, replay, independent transformations, historical modeling, incremental ingestion, and separation of storage and compute.

The design is illustrative: actual connector versions, warehouse SQL dialects, ordering metadata, retention periods, and compute capacity must be validated against the deployed database and workload. The code examples demonstrate the processing logic rather than a tested, drop-in production deployment.

## 21. Final interview answer

If an interviewer asks me how I would design a production-grade CDC pipeline, I would summarize my approach as follows:

> I would design a log-based CDC architecture using Debezium with Kafka or AWS DMS, depending on the infrastructure and operational requirements.
>
> I would begin with a consistent initial snapshot coordinated with a transaction-log position to ensure that no committed changes are missed during the transition to continuous replication.
>
> Each CDC event would contain the primary key, operation type, available before and after values, source ordering metadata, transaction information, and schema information.
>
> I would persist raw CDC events in durable storage to support replay, auditing, reconciliation, and disaster recovery.
>
> Kafka events would be partitioned by primary key to preserve per-key ordering. However, I would also maintain source sequence information in the target to prevent stale events from overwriting newer records.
>
> Since duplicate delivery is possible, I would implement stable event identifiers, deterministic deduplication, idempotent MERGE operations, and durable checkpoints to achieve effectively exactly-once business results.
>
> Hard deletes would be handled through physical deletion, logical deletion, or SCD Type 2 expiration, depending on the business requirements. I would retain deletion sequence metadata to prevent old events from resurrecting deleted records.
>
> Schema evolution would be managed through versioned event schemas, compatibility policies, data contracts, and controlled warehouse schema migrations.
>
> Finally, I would implement comprehensive monitoring, source-target reconciliation, failure recovery, security controls, and metadata-driven configuration to scale the framework across hundreds of source tables.

**The fundamental principle of CDC is that capturing changes is only the first step. A reliable CDC framework must also preserve ordering, completeness, idempotency, recoverability, and business consistency across the entire data pipeline.**
