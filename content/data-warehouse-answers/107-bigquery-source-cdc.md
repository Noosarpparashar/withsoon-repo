# How would you implement CDC from PostgreSQL, MySQL, or Oracle into BigQuery?

**Change Data Capture (CDC)** is a mechanism for capturing inserts, updates, and deletes from a source database and incrementally propagating those changes to a downstream system, such as BigQuery, without repeatedly performing full table extracts.

For a production-grade, near-real-time replication pipeline on Google Cloud, I would primarily use **Google Cloud Datastream with native BigQuery CDC**.

This approach provides:

- Log-based replication with relatively low impact on transactional databases.
- Initial historical data replication through backfilling.
- Continuous replication of inserts, updates, and deletes.
- Managed, serverless replication infrastructure.
- Automatic application of changes in BigQuery.
- Handling of out-of-order changes using change sequencing.
- Configurable trade-offs between data freshness, query latency, and compute costs.

## 1. High-level CDC architecture

[data-warehouse-diagram:bq-cdc-architecture]

The source databases continue handling transactional workloads, while BigQuery handles analytical workloads. Datastream acts as the replication layer between these systems. These are reference configurations and independent examples, not a complete deployment script. Follow source-version and deployment-specific requirements before applying database flags, grants or capture configuration. Password strings are placeholders, and the MySQL wildcard-host example needs the restricted access policy described below. No credentials, cloud resources or database settings are changed here.

The account examples assume one approved reporting currency, illustratively INR, with consistent balance definitions. PostgreSQL source times used for end-to-end comparisons are timezone-aware and destination fields use a compatible BigQuery TIMESTAMP mapping. The native CDC table definition is a custom-ingestion illustration, not the full service-owned Datastream destination schema. Preserve that distinction when planning recovery, mutations or historical loading.

Unlike periodic JDBC-based incremental extraction, log-based CDC can capture hard deletes and changes that occur between two extraction intervals, provided the required source logs remain available.

## 2. How does Google Cloud Datastream work?

Google Cloud Datastream is a fully managed, serverless CDC and replication service. It continuously reads database transaction logs and replicates changes to supported destinations.

For BigQuery replication, we do not need to provision Kafka brokers, manage Debezium connectors, maintain Spark streaming clusters, or implement custom merge logic for ordinary replication workloads.

### 2.1 Internal working of Datastream

Datastream performs the following operations:

1. **Establishes connectivity:** Connects to the source database using a configured connection profile.
2. **Discovers metadata:** Identifies schemas, tables, columns, data types, and primary keys.
3. **Performs historical backfill:** Reads existing records from the selected tables.
4. **Captures ongoing changes:** Reads database transaction logs.
5. **Processes change events:** Converts source-specific records into a representation compatible with the destination.
6. **Tracks replication progress:** Maintains the source position necessary to continue replication.
7. **Writes to BigQuery:** Delivers changes for native CDC processing.
8. **Continues replication:** Processes new database changes as they occur.

Datastream does not guarantee ordered event delivery. For direct BigQuery replication in merge mode, ordering is handled using event metadata and internal change sequence numbers.

### 2.2 How Datastream captures changes from different databases

| Database   | CDC mechanism                              | Replication position                 |
| ---------- | ------------------------------------------ | ------------------------------------ |
| PostgreSQL | Write-Ahead Log (WAL), logical replication | LSN                                  |
| MySQL      | Row-based binary logs                      | Binlog file and position or GTID set |
| Oracle     | Redo and archived redo logs                | SCN and redo log position            |

These logs are generated as part of the database's normal transaction processing.

For example:

```sql
UPDATE accounts
SET balance = 75000
WHERE account_id = 101;
```

Instead of periodically scanning the entire `accounts` table, Datastream reads the corresponding change information from the database logs.

### 2.3 Datastream delivery modes

Datastream supports two write modes for BigQuery.

| Feature             | Merge mode               | Append-only mode             |
| ------------------- | ------------------------ | ---------------------------- |
| Purpose             | Current source state     | Change history               |
| Insert              | Creates a row            | Appends an event             |
| Update              | Modifies the logical row | Appends change events        |
| Delete              | Removes the logical row  | Appends a delete event       |
| Primary key         | Required for merging     | Not required                 |
| Historical versions | Not retained             | Retained as captured events  |
| Use case            | Operational analytics    | Auditing, event history, SCD |

Merge mode is the default. Tables without a primary key are replicated in append-only mode, even when the stream is configured for merging.

**Example:**

Suppose a customer's balance changes three times.

| Operation | Customer ID | Balance |
| --------- | ----------- | ------- |
| INSERT    | 101         | ₹10,000 |
| UPDATE    | 101         | ₹15,000 |
| UPDATE    | 101         | ₹20,000 |

Merge mode produces:

| Customer ID | Balance |
| ----------- | ------- |
| 101         | ₹20,000 |

Append-only mode retains the captured change events instead of consolidating them into one record.

For financial applications, I would generally maintain a current-state replica for reporting and a separate historical change-event pipeline when auditability is required.

[data-warehouse-diagram:bq-cdc-modes]

## 3. Configuring PostgreSQL, MySQL, and Oracle for CDC

### 3.1 PostgreSQL CDC configuration

PostgreSQL uses WAL to record database modifications. Logical replication converts the underlying WAL information into logical row changes that downstream consumers can process.

[data-warehouse-diagram:bq-cdc-postgres]

#### Step 1: Enable logical replication

Illustrative PostgreSQL configuration:

```ini
wal_level = logical
max_replication_slots = 10
max_wal_senders = 10
```

For managed Cloud SQL instances, use the corresponding Cloud SQL database flags.

Some configuration changes require a database restart.

#### Step 2: Create a replication user

```sql
CREATE ROLE datastream_user
WITH LOGIN REPLICATION PASSWORD 'secure_password';

GRANT CONNECT ON DATABASE banking
TO datastream_user;

GRANT USAGE ON SCHEMA public
TO datastream_user;

GRANT SELECT ON ALL TABLES IN SCHEMA public
TO datastream_user;
```

Additional grants or default privileges may be required for newly created tables and managed PostgreSQL deployments.

#### Step 3: Create a publication

```sql
CREATE PUBLICATION datastream_publication
FOR TABLE
    public.customers,
    public.accounts,
    public.transactions;
```

A publication defines which tables participate in logical replication.

#### Step 4: Create a replication slot

```sql
SELECT pg_create_logical_replication_slot(
    'datastream_slot',
    'pgoutput'
);
```

The replication slot helps PostgreSQL retain WAL required by the replication consumer.

#### Step 5: Configure replica identity

```sql
ALTER TABLE public.accounts
REPLICA IDENTITY DEFAULT;
```

With the default identity, PostgreSQL generally uses the primary key to identify rows affected by updates and deletes.

Where appropriate, `REPLICA IDENTITY FULL` can capture additional old-row information:

```sql
ALTER TABLE public.accounts
REPLICA IDENTITY FULL;
```

However, this can increase WAL volume significantly. It also does not automatically make a primary-key-less table eligible for Datastream's BigQuery merge mode.

#### Step 6: Monitor WAL retention

```sql
SELECT
    slot_name,
    active,
    restart_lsn,
    confirmed_flush_lsn,
    pg_size_pretty(
        pg_wal_lsn_diff(
            pg_current_wal_lsn(),
            restart_lsn
        )
    ) AS retained_wal
FROM pg_replication_slots;
```

If Datastream stops consuming WAL, PostgreSQL may continue retaining it.

For example:

- WAL generation: 20 GB/hour.
- Replication outage: 12 hours.
- Potential additional retained WAL: 240 GB.

This could exhaust source storage and affect the transactional application itself.

[data-warehouse-diagram:bq-cdc-wal]

A production PostgreSQL CDC deployment must therefore monitor replication slot health, retained WAL, disk utilization, long-running transactions, and failover behavior.

### 3.2 MySQL CDC configuration

MySQL uses binary logs to record database changes.

For CDC, row-based binary logging is preferable because it represents affected rows rather than relying on the downstream system to reproduce the original SQL statements.

#### Step 1: Enable binary logging

Illustrative MySQL configuration:

```ini
[mysqld]
server-id = 1001
log_bin = mysql-bin
binlog_format = ROW
binlog_row_image = FULL
binlog_expire_logs_seconds = 604800
```

Here, the binary log retention period is seven days.

Actual configuration depends on whether MySQL runs on Cloud SQL, Amazon RDS, self-managed infrastructure, or another supported deployment.

#### Step 2: Create a replication user

```sql
CREATE USER 'datastream_user'@'%'
IDENTIFIED BY 'secure_password';

GRANT REPLICATION SLAVE,
      REPLICATION CLIENT
ON *.*
TO 'datastream_user'@'%';

GRANT SELECT ON banking.*
TO 'datastream_user'@'%';
```

Use restricted network access and the minimum required privileges in production rather than permitting unrestricted connections.

#### Step 3: Verify binary logging

```sql
SHOW VARIABLES LIKE 'log_bin';

SHOW VARIABLES LIKE 'binlog_format';

SHOW VARIABLES LIKE 'binlog_row_image';

SHOW VARIABLES LIKE 'binlog_expire_logs_seconds';

SHOW BINARY LOGS;
```

#### Step 4: Track the replication position

A typical binlog-based position is:

```text
File: mysql-bin.000125
Position: 84562391
```

Datastream tracks its progress so that replication can continue from an appropriate position after interruptions.

GTID-based replication is another supported approach in applicable configurations.

The primary production risk is premature binary log expiration. If MySQL purges logs before Datastream processes them, there may be an unrecoverable gap in the original change history.

### 3.3 Oracle CDC configuration

Oracle records database changes in redo logs.

Datastream supports LogMiner and its binary log reader (Preview) under the supported deployment/feature matrix. The reader choice matters: the Datastream LogMiner path uses archived redo and can expose uncommitted changes followed by compensating rollback events, while the binary-reader path has different commit and datatype behavior. Raw capture must not automatically be treated as a validated financial event ledger. [Oracle reader behavior](https://docs.cloud.google.com/datastream/docs/sources-oracle).

#### Step 1: Verify archive log mode

```sql
SELECT log_mode
FROM v$database;
```

Expected:

```text
ARCHIVELOG
```

Archived redo logs help preserve the historical changes necessary for replication recovery.

#### Step 2: Enable supplemental logging

A representative configuration is:

```sql
ALTER DATABASE
ADD SUPPLEMENTAL LOG DATA;
```

Table-level supplemental logging may also be necessary:

```sql
ALTER TABLE banking.accounts
ADD SUPPLEMENTAL LOG DATA (ALL) COLUMNS;
```

The precise logging configuration should follow the requirements for the selected Oracle CDC reader, database version, and deployment type.

[data-warehouse-diagram:bq-cdc-oracle]

#### Step 3: Configure the replication user

Depending on the selected capture method, the user needs appropriate access to:

- Source tables.
- Database metadata.
- Redo and archived redo information.
- Relevant Oracle system views.
- LogMiner functionality when using LogMiner.

#### Step 4: Monitor SCN

Oracle uses System Change Numbers to represent logical database progression.

```sql
SELECT current_scn
FROM v$database;
```

Datastream uses source replication metadata to continue processing changes.

Oracle production considerations include archive log retention, supplemental logging overhead, RAC configurations, long-running transactions, large objects, and database failover.

### Comparison of the three approaches

| Consideration          | PostgreSQL                  | MySQL                  | Oracle                   |
| ---------------------- | --------------------------- | ---------------------- | ------------------------ |
| Change source          | WAL                         | Binary logs            | Redo logs                |
| Position               | LSN                         | File/offset or GTID    | SCN                      |
| Main configuration     | Logical replication         | Full row-based logging | Supplemental logging     |
| Consumer tracking      | Replication slot            | Replication position   | Redo/SCN position        |
| Major retention risk   | WAL accumulation or removal | Binlog expiration      | Archived redo expiration |
| Operational complexity | Moderate                    | Moderate               | Generally higher         |

## 4. How would you configure Datastream in Google Cloud?

### Step 1: Enable the required APIs

```bash
gcloud services enable \
    datastream.googleapis.com \
    bigquery.googleapis.com \
    bigquerystorage.googleapis.com
```

### Step 2: Configure network connectivity

Datastream must be able to communicate with the source database.

| Connectivity method                           | Suitable scenario                              |
| --------------------------------------------- | ---------------------------------------------- |
| IP allowlisting                               | Simple deployments with public endpoints       |
| Forward SSH tunnel                            | Databases accessible through a bastion host    |
| Private connectivity                          | Production databases with private IP addresses |
| Private connectivity with VPN or Interconnect | On-premises or external cloud databases        |

For enterprise production environments, I would prefer private connectivity wherever possible.

[data-warehouse-diagram:bq-cdc-connectivity]

### Step 3: Create a source connection profile

For example:

```yaml
connectionProfile:
  name: banking-postgres-source
  databaseType: PostgreSQL
  hostname: postgres.internal
  port: 5432
  database: banking
  username: datastream_user
```

The configuration above is illustrative rather than a deployable Datastream API payload.

The connection profile defines how Datastream authenticates and connects to the source database.

### Step 4: Create a BigQuery destination connection profile

Configure the destination project and required permissions.

For example:

```text
Project: banking-analytics-prod

Datasets:
    raw_customers
    raw_accounts
    raw_transactions
```

### Step 5: Create a Datastream stream

Configure:

| Parameter           | Example                           |
| ------------------- | --------------------------------- |
| Stream name         | banking-cdc-prod                  |
| Source              | PostgreSQL                        |
| Destination         | BigQuery                          |
| Publication         | datastream_publication            |
| Replication slot    | datastream_slot                   |
| Included tables     | customers, accounts, transactions |
| Historical backfill | Enabled                           |
| Write mode          | Merge                             |
| Data staleness      | 15 minutes                        |
| Connectivity        | Private                           |

### Step 6: Validate and start the stream

Datastream validates connectivity and relevant source configurations before starting replication.

### Step 7: Monitor replication

Monitor both:

- Historical backfill progress.
- Continuous CDC replication progress.

A stream being in a running state does not necessarily mean that every destination table has completed its initial backfill.

The complete configuration can also be automated through Terraform, Google Cloud CLI, or the Datastream REST API.

## 5. How would you manage the initial snapshot?

CDC captures ongoing changes, but an existing database might already contain hundreds of millions of records.

For example:

| Source table | Existing records |
| ------------ | ---------------- |
| Customers    | 10 million       |
| Accounts     | 30 million       |
| Transactions | 500 million      |
| Payments     | 200 million      |
| **Total**    | **740 million**  |

Starting CDC without loading existing records would result in an incomplete BigQuery replica.

The initial historical load is called **backfill**, also commonly referred to as an initial snapshot.

### 5.1 Why initial snapshots are challenging

Consider the following situation:

```text
10:00 AM — Historical extraction begins
10:05 AM — Customer 101 is updated
10:10 AM — Customer 102 is deleted
10:15 AM — Customer 103 is inserted
11:00 AM — Historical extraction completes
11:01 AM — CDC starts
```

If CDC starts only after the snapshot completes, the changes occurring during the extraction window may be missed.

This creates inconsistencies between the source and destination.

### 5.2 Datastream automatic backfill

Datastream can execute historical backfill and ongoing CDC concurrently.

### Initial backfill and concurrent CDC

Changes occurring during historical extraction are captured rather than ignored.

[data-warehouse-diagram:bq-cdc-backfill]

Datastream handles the overlap between historical records and newly captured changes for supported replication configurations.

For most tables, I would use this built-in functionality instead of implementing custom snapshot coordination.

### 5.3 Handling very large initial snapshots

Suppose the database contains:

```text
Database size:       10 TB
Transactions table:   7 TB
Other tables:         3 TB
```

A large backfill may introduce:

- Excessive database read I/O.
- Increased CPU utilization.
- Network saturation.
- Transactional query slowdown.
- Increased WAL, binlog, or redo retention pressure.
- Higher replication costs.

I would manage this through controlled backfill concurrency, table prioritization, off-peak execution where appropriate, monitoring source workload, and using separate streams for particularly demanding tables.

### 5.4 Manual initial snapshot for very large tables

If Datastream's built-in backfill is unsuitable, a separate bulk-loading strategy can be used.

[data-warehouse-diagram:bq-cdc-manual-copy]

Implementation steps:

1. Establish a consistent snapshot boundary and capture the corresponding source replication position.
2. For PostgreSQL, prepare the replication slot before beginning the copy.
3. Export existing source data.
4. Load historical data into correctly configured BigQuery tables.
5. Start CDC from the retained source position without repeating the built-in backfill.
6. Allow CDC to catch up.
7. Validate the source and destination.
8. Expose the destination to downstream consumers.

The precreated tables need the exact compatible Datastream schema and configuration, including metadata and mode requirements. Finish the approved historical population before activating CDC; do not assume ordinary DML or a later load can safely repair an active service-owned CDC table. Retain the required logs and coordinate the precise snapshot/log boundary under the source-specific existing-table migration procedure. [Existing-table migration](https://docs.cloud.google.com/datastream/docs/best-practices-cdc-existing-table).

### 5.5 Estimating initial snapshot duration

Assume an effective sustained backfill throughput of 100 MB/s.

[data-warehouse-diagram:bq-cdc-backfill-math]

Ten decimal TB at a sustained effective one hundred MB/s is one hundred thousand seconds, approximately 27.8 hours or 1.16 days.

Theoretical estimate using decimal storage units and sustained effective throughput. Excludes retries, contention, catch-up time, and validation.

For a 10 TB database, the estimated backfill time is approximately 27.8 hours.

The source log retention period must accommodate the snapshot duration, possible interruptions, and subsequent replication catch-up.

## 6. How are inserts, updates, and deletes propagated?

Consider the following PostgreSQL source table:

```sql
CREATE TABLE accounts (
    account_id BIGINT PRIMARY KEY,
    customer_name VARCHAR(100),
    balance DECIMAL(18, 2),
    status VARCHAR(20),
    updated_at TIMESTAMP WITH TIME ZONE
);
```

The corresponding BigQuery table might look like:

```sql
CREATE TABLE `banking_raw.accounts` (
    account_id INT64 NOT NULL,
    customer_name STRING,
    balance NUMERIC,
    status STRING,
    updated_at TIMESTAMP,
    PRIMARY KEY (account_id) NOT ENFORCED
)
CLUSTER BY account_id
OPTIONS (
    max_staleness = INTERVAL 15 MINUTE
);
```

This is a simplified table definition for demonstrating native CDC. Datastream-managed destination tables also include service-generated metadata.

### 6.1 INSERT operation

Source database:

```sql
INSERT INTO accounts
VALUES (
    101,
    'Rahul',
    50000,
    'ACTIVE',
    CURRENT_TIMESTAMP
);
```

Conceptually, Datastream submits a CDC mutation equivalent to:

```json
{
    "account_id": 101,
    "customer_name": "Rahul",
    "balance": 50000,
    "status": "ACTIVE",
    "_CHANGE_TYPE": "UPSERT"
}
```

Since account 101 does not exist, BigQuery inserts a new row.

### 6.2 UPDATE operation

Source database:

```sql
UPDATE accounts
SET balance = 75000,
    updated_at = CURRENT_TIMESTAMP
WHERE account_id = 101;
```

Conceptual CDC event:

```json
{
    "account_id": 101,
    "customer_name": "Rahul",
    "balance": 75000,
    "status": "ACTIVE",
    "_CHANGE_TYPE": "UPSERT"
}
```

BigQuery matches the primary key and updates the logical row.

### 6.3 DELETE operation

Source database:

```sql
DELETE FROM accounts
WHERE account_id = 101;
```

Conceptual CDC event:

```json
{
    "account_id": 101,
    "_CHANGE_TYPE": "DELETE"
}
```

BigQuery removes the matching row from the current logical table state when the change is applied.

The JSON bodies are abbreviated conceptual mutations, not complete protobuf write requests or proof that missing fields are preserved. Custom UPSERT writers must supply the intended full row under the approved schema and ordering contract. Native ingestion uses the Storage Write API default stream with protobuf, and service-managed Datastream destinations use their own compatible metadata/configuration.

### 6.4 Complete lifecycle

[data-warehouse-diagram:bq-cdc-lifecycle]

The illustrative lifecycle inserts account 101 at fifty thousand, updates it to seventy-five thousand, and deletes its current logical row when the delete is applied. The source SQL and conceptual mutations above show each step.

### 6.5 What happens if a primary key changes?

Suppose:

```sql
UPDATE accounts
SET account_id = 201
WHERE account_id = 101;
```

This cannot be treated as an ordinary upsert using only the new primary key. Otherwise, account 101 could remain in BigQuery.

Datastream represents the primary key change through two logical events:

| Operation           | Primary key |
| ------------------- | ----------- |
| Delete old identity | 101         |
| Insert new identity | 201         |

This ensures the old row is removed and the new row is created.

[data-warehouse-diagram:bq-cdc-key-change]

### 6.6 What happens if a table does not have a primary key?

Consider:

```sql
CREATE TABLE activity_log (
    customer_id BIGINT,
    activity STRING,
    activity_time TIMESTAMP
);
```

Without a stable unique identifier, BigQuery cannot reliably determine which destination row corresponds to a source update or delete.

Possible solutions include:

- Add a stable primary key at the source before replication.
- Use append-only replication.
- Implement custom business-key matching downstream.
- Treat immutable event tables as append-only datasets.

For mutable transactional tables, I strongly prefer a stable source primary key.

## 7. How does native BigQuery CDC apply changes?

Traditionally, implementing CDC in a data warehouse required a staging table and a scheduled `MERGE` operation.

For example:

[data-warehouse-diagram:bq-cdc-manual-vs-native]

Native BigQuery CDC removes the need for manually managing staging tables and merge jobs for supported current-state replication.

### 7.1 Native CDC prerequisites

For custom native CDC ingestion, BigQuery requires:

| Requirement       | Description                             |
| ----------------- | --------------------------------------- |
| Storage Write API | gRPC ingestion                          |
| Write stream      | Default stream                          |
| Serialization     | Protocol Buffers                        |
| Primary key       | Declared on the target table            |
| Change operation  | `_CHANGE_TYPE`                          |
| Compute capacity  | Sufficient resources to apply mutations |

BigQuery supports composite primary keys containing up to 16 columns.

The primary key constraint is **NOT ENFORCED**, meaning the application and ingestion pipeline remain responsible for maintaining valid unique keys.

### 7.2 Special CDC pseudocolumns

| Pseudocolumn              | Purpose                            |
| ------------------------- | ---------------------------------- |
| `_CHANGE_TYPE`            | Specifies UPSERT or DELETE         |
| `_CHANGE_SEQUENCE_NUMBER` | Specifies logical event precedence |

These are ingestion pseudocolumns rather than ordinary business columns that must be manually added to the target table.

### 7.3 Internal processing model

[data-warehouse-diagram:bq-cdc-native-apply]

Conceptually, BigQuery maintains a previously applied table state and receives new mutations through streaming ingestion.

It determines which changes should affect each primary key and resolves them either through background processing or, when necessary, during query execution.

### 7.4 Native CDC versus manual MERGE

| Feature                    | Native CDC                 | Manual MERGE           |
| -------------------------- | -------------------------- | ---------------------- |
| Staging table management   | Managed                    | User-managed           |
| Change application         | Automatic                  | Scheduled or triggered |
| Event ordering             | Native sequence support    | Custom logic           |
| Data freshness             | Near real-time             | Depends on schedule    |
| Operational overhead       | Lower                      | Higher                 |
| Transformation flexibility | Lower                      | Higher                 |
| SCD Type 2 implementation  | Separate processing needed | Highly customizable    |
| Replay control             | Managed replication        | User-controlled        |

I would use native CDC for direct source replication and custom `MERGE` pipelines when complex transformations, business rules, or historical versioning are required.

## 8. How are change sequence numbers used to resolve out-of-order changes?

This is one of the most important concepts in CDC architecture.

Distributed systems cannot always guarantee that events arrive in the same order in which they occurred.

Events can arrive out of order because of network delays, retries, parallel processing, connector restarts, historical backfills, and transient failures.

### 8.1 Example of an out-of-order event problem

Suppose account 101 undergoes the following changes.

| Source time | Balance | Logical sequence |
| ----------- | ------- | ---------------- |
| 10:00       | ₹50,000 | 100              |
| 10:01       | ₹75,000 | 101              |
| 10:02       | ₹90,000 | 102              |

However, BigQuery receives the events in a different order.

[data-warehouse-diagram:bq-cdc-sequence]

Source changes are balances fifty thousand at sequence one hundred, seventy-five thousand at 101 and ninety thousand at 102. Arrival order 102, 100, 101 would incorrectly leave seventy-five thousand under arrival-only application; sequence precedence leaves ninety thousand.

If BigQuery simply applies the last arriving event, the final balance becomes incorrect.

The solution is to use `_CHANGE_SEQUENCE_NUMBER`.

### 8.2 How _CHANGE_SEQUENCE_NUMBER works

BigQuery accepts a sequence number encoded as a hexadecimal string.

For the same primary key, a mutation with a higher sequence number has precedence over one with a lower sequence number.

Conceptual events:

```json
{
    "account_id": 101,
    "balance": 50000,
    "_CHANGE_TYPE": "UPSERT",
    "_CHANGE_SEQUENCE_NUMBER": "64"
}
```

```json
{
    "account_id": 101,
    "balance": 75000,
    "_CHANGE_TYPE": "UPSERT",
    "_CHANGE_SEQUENCE_NUMBER": "65"
}
```

```json
{
    "account_id": 101,
    "balance": 90000,
    "_CHANGE_TYPE": "UPSERT",
    "_CHANGE_SEQUENCE_NUMBER": "66"
}
```

Here:

| Decimal sequence | Hexadecimal sequence |
| ---------------- | -------------------- |
| 100              | `64`                 |
| 101              | `65`                 |
| 102              | `66`                 |

Regardless of the illustrated arrival order, sequence 102 represents the latest logical state.

### 8.3 Sequence number format

BigQuery supports up to four hexadecimal sections separated by `/`, each containing up to 16 hexadecimal characters.

For example:

```text
00000001/0000ABCD/00000002
```

A custom CDC pipeline might represent:

```text
Source epoch / Log position / Event index
```

BigQuery compares each section numerically, starting with the first section.

For example:

```text
A/FF
B/01
```

`B/01` has higher precedence because hexadecimal `B` is greater than hexadecimal `A`.

[data-warehouse-diagram:bq-cdc-seq-format]

When sequence numbers are equal, the later BigQuery ingestion takes precedence. Therefore, separate conflicting mutations should not share an identical sequence number.

### 8.4 Generating custom sequence numbers

For a custom Debezium-based CDC pipeline, an illustrative Python function would be:

```python
def build_change_sequence_number(
    source_epoch: int, log_position: int, event_index: int
) -> str:
    parts = (source_epoch, log_position, event_index)
    if any(type(value) is not int for value in parts):
        raise TypeError("Sequence components must be integers, excluding booleans")
    if any(value < 0 or value > 0xFFFFFFFFFFFFFFFF for value in parts):
        raise ValueError("Each sequence component must fit unsigned 64-bit range")
    return "/".join(f"{value:X}" for value in parts)
```

Example:

```python
build_change_sequence_number(
    source_epoch=1, log_position=125000, event_index=3
)
```

Output:

```text
1/1E848/3
```

The repaired helper rejects booleans, non-integers, negative values and components above unsigned 64-bit range; it formats only three components, not a complete source-position design. Epoch/log/event values must preserve the connector's true per-key ordering and failover semantics. A timestamp or arbitrary UUID is not a substitute for a valid ordering contract.

| Source             | Possible ordering metadata              |
| ------------------ | --------------------------------------- |
| PostgreSQL         | WAL LSN, transaction ordering metadata  |
| MySQL              | Binlog file sequence, offset, row index |
| Oracle             | SCN and redo or event ordering metadata |
| Custom application | Monotonic application sequence          |

A database failover or source recreation can reset or alter the meaning of source positions. A custom ordering design must account for such changes.

When using Datastream directly with BigQuery, Datastream manages the sequence numbers automatically.

### 8.5 Handling out-of-order DELETE events

Suppose the source generates:

| Sequence | Operation | Balance |
| -------- | --------- | ------- |
| 100      | INSERT    | ₹50,000 |
| 101      | UPDATE    | ₹75,000 |
| 102      | DELETE    | —       |

But the destination receives:

```text
DELETE 102
UPSERT 100
UPSERT 101
```

Without ordering protection, an older update could recreate a deleted record.

With correct sequence handling and within the supported reconciliation window, the delete takes precedence over the older upserts.

**Final state: The account remains deleted.**

BigQuery uses a default 48-hour reconciliation buffer when custom change sequencing is enabled. This protects against late mutations but also increases the amount of data that background processing may need to examine.

This is not an unlimited replay guarantee. A pipeline that replays very old events must explicitly address the risk of resurrecting deleted rows.

[data-warehouse-diagram:bq-cdc-delete-window]

## 9. How would you handle duplicate CDC events?

Duplicate events can occur because a replication component writes an event successfully but fails before recording that the operation succeeded.

For example:

```text
1. Datastream reads change event E101.
2. E101 is delivered to the destination.
3. A transient failure occurs.
4. E101 is retried.
```

### 9.1 Merge-mode idempotency

Consider:

```json
{
    "account_id": 101,
    "balance": 75000,
    "_CHANGE_TYPE": "UPSERT",
    "_CHANGE_SEQUENCE_NUMBER": "65"
}
```

If the same mutation arrives three times, the intended final current state is still:

```text
account_id = 101
balance = 75000
```

This is logically idempotent because it assigns an absolute state rather than performing an incremental operation.

Compare:

```text
SET balance = 75000
```

with:

```text
SET balance = balance + 25000
```

Repeating the second operation would incorrectly increase the balance multiple times.

### 9.2 Deduplicating append-only change events

Append-only replication may require explicit deduplication.

Datastream exposes metadata such as:

```text
datastream_metadata.UUID
datastream_metadata.SOURCE_TIMESTAMP
datastream_metadata.CHANGE_SEQUENCE_NUMBER
datastream_metadata.CHANGE_TYPE
datastream_metadata.SORT_KEYS
```

The metadata fields shown above apply to the appropriate append-only destination schema; merge-mode metadata has a smaller field set. UUID alone is not a universal event identity: replay can generate fresh UUIDs, and initial backfill records can share a UUID/sequence. The revised history query validates identity and payload consistency, then deduplicates by account key, change sequence and change type. It retains separate before/after operation types instead of collapsing history into current state.

```sql
ASSERT NOT EXISTS (
    SELECT 1 FROM `banking_raw.accounts_history`
    WHERE account_id IS NULL
       OR datastream_metadata.CHANGE_SEQUENCE_NUMBER IS NULL
       OR datastream_metadata.CHANGE_TYPE IS NULL
) AS 'Invalid history identity: quarantine or reconcile before deduplication';

ASSERT NOT EXISTS (
    SELECT account_id,
           datastream_metadata.CHANGE_SEQUENCE_NUMBER,
           datastream_metadata.CHANGE_TYPE
    FROM `banking_raw.accounts_history`
    GROUP BY account_id,
             datastream_metadata.CHANGE_SEQUENCE_NUMBER,
             datastream_metadata.CHANGE_TYPE
    HAVING COUNT(DISTINCT TO_JSON_STRING(STRUCT(
        account_id, customer_name, balance, status, updated_at
    ))) > 1
) AS 'Conflicting payloads for the same captured event identity';

SELECT *
FROM `banking_raw.accounts_history`
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY account_id,
                 datastream_metadata.CHANGE_SEQUENCE_NUMBER,
                 datastream_metadata.CHANGE_TYPE
    ORDER BY datastream_metadata.SOURCE_TIMESTAMP DESC,
             datastream_metadata.UUID DESC
) = 1;
```

The query assumes the typed account history fields plus the documented append-only metadata, with a compatible source-table identity. For a union of source tables, include that table identity and every primary-key component. Null identity/sequence/type or contradictory payloads fail validation and require quarantine/reconciliation; an arbitrary chosen row must not hide them. [Datastream ordering and event identity](https://docs.cloud.google.com/datastream/docs/events-and-streams).

[data-warehouse-diagram:bq-cdc-dedup]

Datastream also has limitations around capturing intermediate changes to certain large-object columns in append-only mode, so an append-only stream should not automatically be treated as a perfect regulatory audit log.

### 9.3 Is native BigQuery CDC exactly-once?

An important interview distinction is that these are different guarantees:

| Guarantee                    | Meaning                                           |
| ---------------------------- | ------------------------------------------------- |
| Exactly-once event delivery  | Every event is delivered exactly once             |
| At-least-once delivery       | Events may be delivered multiple times            |
| Idempotent state application | Repeated mutations produce the same logical state |

Native BigQuery CDC uses the Storage Write API default stream, which does not provide the offset-based exactly-once mechanism of application-created write streams.

However, correctly designed primary-key upserts, deletes, and sequence numbers can provide effectively-once current-state results under the supported processing conditions.

I would not claim that the entire CDC pipeline provides unconditional exactly-once delivery.

[data-warehouse-diagram:bq-cdc-state-vs-event]

## 10. What is the relationship between CDC freshness and query performance?

This is a critical performance and cost consideration in BigQuery CDC.

There are two separate concerns:

- How quickly changes reach BigQuery.
- How quickly BigQuery applies those changes to the table state queried by users.

### **10.1 Understanding **`max_staleness`

BigQuery provides a table option called `max_staleness`.

```sql
ALTER TABLE `banking_raw.accounts`
SET OPTIONS (
    max_staleness = INTERVAL 15 MINUTE
);
```

This tells BigQuery how much staleness is acceptable when querying the table's ingested data.

It allows BigQuery to avoid applying every pending change during every query when the previously applied data is sufficiently recent.

### 10.2 Scenario 1: Maximum freshness

```sql
ALTER TABLE `banking_raw.accounts`
SET OPTIONS (
    max_staleness = INTERVAL 0 MINUTE
);
```

Suppose:

```text
Last applied table state: 10:00
Latest ingested changes:  10:08
Query submitted:          10:10
```

BigQuery may need to reconcile pending changes during query execution.

Advantages:

- The query reflects the latest available ingested changes at query start.
- Useful for freshness-sensitive analytical workloads.

Disadvantages:

- Higher query execution latency.
- Additional compute consumption.
- Potentially expensive scans.

Note that maximum freshness in BigQuery does not eliminate replication delay at the source.

### 10.3 Scenario 2: Queries within the staleness window

Assume:

```text
max_staleness:             15 minutes
Last background apply:     10:00
Query submitted:           10:10
```

The existing baseline is only 10 minutes old.

BigQuery can serve the query without necessarily applying the pending changes at query time.

### 10.4 Scenario 3: Queries outside the staleness window

Assume:

```text
max_staleness:             15 minutes
Last background apply:     10:00
Query submitted:           10:25
```

The baseline is 25 minutes old.

BigQuery may perform a runtime merge to satisfy the configured staleness requirement.

The runtime merge does not necessarily need to apply every change up to the exact query start time when nonzero staleness is acceptable.

[data-warehouse-diagram:bq-cdc-staleness]

With fifteen-minute max_staleness, a baseline applied at 10:00 can serve a 10:10 query within the allowance in this simplified scenario. At 10:25, if no newer apply completed and pending changes exist, query-time reconciliation may be required. This tolerance applies to ingested changes, not an end-to-end source SLA.

### 10.5 Why runtime merges can be expensive

Suppose a BigQuery table contains 5 TB of data and is partitioned by transaction date.

A normal analytical query might be:

```sql
SELECT SUM(amount)
FROM `banking_raw.transactions`
WHERE transaction_date = CURRENT_DATE();
```

With partition pruning, the query may only need to examine today's partition.

However, when a runtime CDC merge is required, BigQuery may need to process the baseline across partitions because pending mutations can affect records in different partitions.

This can bypass the normal partition-pruning benefit.

Consequently, even a small analytical query against a large CDC table can become expensive when it triggers runtime reconciliation.

[data-warehouse-diagram:bq-cdc-query-pruning]

### 10.6 Freshness versus performance trade-off

Larger tolerated staleness can reduce query-time merge pressure and allow more reuse of an applied baseline, while permitting older visible state. Total background/runtime compute still depends on mutation volume, apply duration, table design and available resources. The source trends are conceptual, not a measured cost curve.

### 10.7 Choosing a staleness value

Example business requirements:

| Use case                     | Potential starting staleness setting |
| ---------------------------- | ------------------------------------ |
| Freshness-critical analytics | 0–2 minutes                          |
| Operational monitoring       | 5–10 minutes                         |
| Customer dashboards          | 10–15 minutes                        |
| Management reporting         | 15–30 minutes                        |
| Hourly analytical reports    | 30–60 minutes                        |

These are illustrative starting points, not guaranteed BigQuery performance targets.

Google's sizing guidance uses approximately twice the p95 background apply duration plus a seven-minute buffer.

For example, if the p95 apply duration is four minutes:

**Twice four minutes plus seven minutes = fifteen minutes in the illustrative sizing calculation.**

If the business requires fresher data than the system can apply efficiently, I would investigate compute capacity and table design rather than simply increasing the staleness allowance.

### 10.8 Separating replication and query workloads

BigQuery supports dedicated reservations for CDC background processing.

[data-warehouse-diagram:bq-cdc-reservations]

The separate capacity illustration uses two hundred slots for background application and five hundred for analytical queries. Actual assignments and workload measurements determine isolation and sizing.

Background application jobs can use `BACKGROUND` or `BACKGROUND_CHANGE_DATA_CAPTURE` reservation assignments, whereas query-triggered runtime merges consume query resources.

This helps isolate CDC processing from analytical workloads and makes costs more predictable.

## 11. How would you recover from a replication failure?

Replication failures can occur at multiple levels.

| Failure category       | Example                                       |
| ---------------------- | --------------------------------------------- |
| Source database        | Database unavailable                          |
| Network                | VPN failure                                   |
| Authentication         | Expired credentials                           |
| Transaction logs       | Required logs deleted                         |
| PostgreSQL replication | Slot dropped or invalidated                   |
| Schema                 | Unsupported schema change                     |
| Destination            | BigQuery permission failure                   |
| Compute                | Insufficient resources for timely application |

The most important question is:

**Are the source transaction logs required for recovery still available?**

### 11.1 Recovery decision tree

[data-warehouse-diagram:bq-cdc-recovery]

### 11.2 Scenario A: Temporary network failure

Suppose:

```text
10:00 — VPN connectivity fails
10:30 — VPN connectivity restored
```

If the source transaction logs remain available:

1. Restore connectivity.
2. Allow the stream to retry or resume it if required.
3. Continue from its retained replication position.
4. Process accumulated changes.
5. Monitor replication lag until it returns to normal.
6. Validate affected tables.

A new full snapshot should not normally be required.

### 11.3 Scenario B: PostgreSQL replication slot failure

Suppose the replication slot is accidentally deleted.

```sql
SELECT *
FROM pg_replication_slots;
```

If the original slot and necessary changes cannot be recovered, creating a new replication slot establishes a new replication boundary.

```sql
SELECT pg_create_logical_replication_slot(
    'datastream_recovery_slot',
    'pgoutput'
);
```

The new slot can be supplied during Datastream recovery.

However, changes between the old replication position and the new slot's available position may be missing.

I would then identify affected tables and perform reconciliation, targeted recovery, or a complete rebuild as necessary.

[data-warehouse-diagram:bq-cdc-new-position]

### 11.4 Scenario C: MySQL binary logs have expired

Suppose:

```text
Last processed log: mysql-bin.000105
Earliest available: mysql-bin.000110
```

The replication stream cannot retrieve the missing events from files 105–109.

Possible recovery approaches:

| Approach                              | Consequence                           |
| ------------------------------------- | ------------------------------------- |
| Restore missing logs                  | Preferred when feasible               |
| Resume from next available log        | Missing event interval                |
| Resume from latest position           | Potentially larger missing interval   |
| Resume from a selected log and offset | Controlled recovery boundary          |
| Rebuild affected tables               | Restores current state at higher cost |

Restoring the required logs and retrying from the existing position is preferable to skipping missing changes.

### 11.5 Scenario D: Oracle archived redo logs are unavailable

Suppose:

```text
Last replicated SCN: 1500000
Earliest available:  1700000
```

Changes in the intervening range may no longer be accessible.

I would investigate whether the archived redo logs can be restored from backup. If not, I would recover from an available SCN and reconcile the missing interval.

Datastream provides source-specific stream recovery options for PostgreSQL, MySQL, and Oracle.

### 11.6 Why rerunning backfill may not fix missing deletes

Consider the following scenario:

```text
10:00 — Replication fails
10:10 — Account 101 is deleted at the source
11:00 — Required source logs are lost
12:00 — Historical backfill is restarted
```

During backfill, account 101 no longer exists in the source database.

Therefore, there may be no record in the new snapshot that instructs BigQuery to delete the stale destination row.

The row could incorrectly remain in BigQuery.

[data-warehouse-diagram:bq-cdc-missed-delete]

This is an important production issue.

Possible solutions include:

- Comparing source and destination primary keys.
- Identifying destination-only records.
- Submitting corrective CDC delete mutations through a supported recovery workflow.
- Rebuilding a fresh destination replica.
- Switching consumers to the rebuilt table after validation.

A snapshot can recover the current state, but it cannot necessarily reconstruct every historical change event that occurred while logs were unavailable.

### 11.7 Blue-green table recovery

For critical tables, I would prefer a blue-green rebuild instead of immediately destroying the existing replica.

[data-warehouse-diagram:bq-cdc-green]

Switch the consumer-facing view to the green replica only after reconciliation succeeds.

This minimizes disruption and provides a rollback path.

## 12. How would you monitor a production CDC pipeline?

I would monitor three distinct layers:

[data-warehouse-diagram:bq-cdc-monitor-layers]

### 12.1 Datastream monitoring metrics

| Metric             | What it indicates                                     |
| ------------------ | ----------------------------------------------------- |
| Data freshness     | Delay between source change and Datastream reading it |
| System latency     | Processing delay within the replication service       |
| Total latency      | Source-to-destination replication delay               |
| Throughput         | Data volume transferred per unit time                 |
| Events processed   | Change event processing rate                          |
| Unsupported events | Events the service cannot process                     |
| Backfill status    | Historical replication progress                       |
| Stream state       | Operational health                                    |

These metrics help distinguish source-side replication problems from destination-side bottlenecks.

### 12.2 Monitoring BigQuery apply lag

BigQuery exposes the `upsert_stream_apply_watermark` through `INFORMATION_SCHEMA.TABLES`.

```sql
WITH expected_tables AS (
    SELECT table_name
    FROM UNNEST(['customers', 'accounts', 'transactions']) AS table_name
)
SELECT
    expected.table_name,
    t.upsert_stream_apply_watermark,
    CASE
        WHEN t.table_name IS NULL THEN 'MISSING_TABLE'
        WHEN t.upsert_stream_apply_watermark IS NULL THEN 'UNKNOWN_OR_NOT_APPLIED'
        WHEN t.upsert_stream_apply_watermark > CURRENT_TIMESTAMP() THEN 'METADATA_AHEAD'
        ELSE 'OBSERVED'
    END AS apply_status,
    CASE WHEN t.upsert_stream_apply_watermark <= CURRENT_TIMESTAMP()
         THEN TIMESTAMP_DIFF(CURRENT_TIMESTAMP(), t.upsert_stream_apply_watermark, SECOND)
    END AS apply_lag_seconds
FROM expected_tables AS expected
LEFT JOIN `banking_raw.INFORMATION_SCHEMA.TABLES` AS t
    ON expected.table_name = t.table_name
ORDER BY apply_lag_seconds DESC;
```

Example:

| Table        | Apply watermark | Apply lag     |
| ------------ | --------------- | ------------- |
| customers    | 10:28           | 120 seconds   |
| accounts     | 10:25           | 300 seconds   |
| transactions | 10:10           | 1,200 seconds |

The transactions table may require investigation.

The revised report starts with an explicit expected-table inventory, retaining missing tables and unknown/not-yet-applied watermarks. Time since a watermark is not necessarily pending backlog: an idle table and a stalled table need different evidence. Correlate pending changes, heartbeat and connector metrics. The watermark measures background application progress, not complete source-to-query freshness, particularly with runtime merges.

### 12.3 Monitoring CDC background jobs

```sql
SELECT
    project_id,
    job_id,
    parent_job_id,
    destination_table,
    reservation_id,
    creation_time,
    start_time,
    end_time,
    state,
    total_slot_ms,
    total_bytes_processed,
    total_slot_ms IS NULL AS slot_statistics_unknown,
    total_bytes_processed IS NULL AS processed_bytes_unknown,
    error_result
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE
    job_id LIKE '%cdc_background%'
    AND creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 24 HOUR
    )
ORDER BY creation_time DESC;
```

Replace `region-us` with the appropriate BigQuery location.

This helps identify failed background jobs, increased execution times, high slot consumption, growing data scan volume, and resource contention.

### 12.4 End-to-end freshness monitoring

Consider the following event lifecycle:

[data-warehouse-diagram:bq-cdc-latency]

The supplied lifecycle is source commit 10:00:00, capture 10:00:20, delivery 10:00:45, apply completion 10:03:00 and dashboard refresh 10:04:00. Its additive phases are twenty, twenty-five, 135 and sixty seconds, totaling four minutes. This is an illustrative timeline, not measured telemetry.

For reliable monitoring, I would also implement a small source heartbeat table.

```sql
CREATE TABLE cdc_heartbeat (
    heartbeat_id INT PRIMARY KEY,
    source_timestamp TIMESTAMP WITH TIME ZONE NOT NULL
);
```

An application or scheduled job updates the heartbeat every minute.

The BigQuery replica can then be queried to calculate source-to-destination visibility lag.

```sql
SELECT
    COUNT(*) AS heartbeat_rows,
    COUNTIF(source_timestamp IS NULL) AS unknown_timestamp_rows,
    CASE
        WHEN COUNT(*) = 0 THEN 'MISSING'
        WHEN COUNT(*) > 1 THEN 'DUPLICATE_KEY'
        WHEN COUNT(source_timestamp) = 0 THEN 'UNKNOWN_TIMESTAMP'
        WHEN MAX(source_timestamp) > CURRENT_TIMESTAMP() THEN 'CLOCK_AHEAD'
        ELSE 'OBSERVED'
    END AS heartbeat_status,
    CASE
        WHEN COUNT(*) = 1 AND COUNT(source_timestamp) = 1
          AND MAX(source_timestamp) <= CURRENT_TIMESTAMP()
        THEN TIMESTAMP_DIFF(CURRENT_TIMESTAMP(), MAX(source_timestamp), SECOND)
    END AS heartbeat_lag_seconds
FROM `banking_raw.cdc_heartbeat`
WHERE heartbeat_id = 1;
```

The revised heartbeat query always emits one monitoring row, distinguishing a missing heartbeat, duplicate key, unknown timestamp, clock-ahead timestamp and observed lag. Seed exactly one source heartbeat row and update it under the agreed producer schedule. Use the intended staleness settings for the probe and compatible synchronized clocks; visible heartbeat age includes its update cadence and query semantics, not just transport time.

[data-warehouse-diagram:bq-cdc-heartbeat]

### 12.5 Automated alerts

Example alert thresholds:

| Condition                     | Warning       | Critical          |
| ----------------------------- | ------------- | ----------------- |
| Source-to-destination latency | 5 min         | 15 min            |
| CDC apply lag                 | 15 min        | 30 min            |
| Source disk utilization       | 75%           | 90%               |
| Unsupported events            | Above 0       | Sustained growth  |
| Stream failure                | —             | Immediate         |
| Background apply failures     | First failure | Repeated failures |
| Heartbeat lag                 | 5 min         | 15 min            |

These thresholds should be customized according to the agreed business SLA and workload characteristics.

Alerts can be integrated with Cloud Monitoring, Slack, PagerDuty, or enterprise incident-management systems.

## 13. How would you ensure data consistency?

A running replication stream does not guarantee that the source and target contain identical data.

I would implement multiple levels of reconciliation.

### 13.1 Row count validation

Source:

```sql
SELECT COUNT(*)
FROM accounts;
```

Destination:

```sql
SELECT COUNT(*)
FROM `banking_raw.accounts`;
```

Example:

| System     | Record count |
| ---------- | ------------ |
| PostgreSQL | 10,000,000   |
| BigQuery   | 9,999,750    |
| Difference | 250          |

The difference may be expected replication lag, missing events, or another replication issue.

Source and target comparisons must use a comparable replication boundary or a controlled reconciliation window.

### 13.2 Primary key uniqueness

```sql
SELECT
    account_id,
    COUNT(*) AS record_count
FROM `banking_raw.accounts`
GROUP BY account_id
HAVING COUNT(*) > 1;
```

Expected result:

```text
0 rows
```

This is particularly important because BigQuery does not enforce primary key constraints.

### 13.3 Aggregate reconciliation

For financial tables, row counts alone are insufficient.

```sql
SELECT
    status,
    COUNT(*) AS account_count,
    COUNTIF(balance IS NULL) AS missing_balances,
    IF(COUNTIF(balance IS NULL) > 0, NULL, SUM(balance)) AS total_balance
FROM `banking_raw.accounts`
GROUP BY status;
```

The revised aggregate exposes missing balances and leaves total_balance unknown for an incomplete group instead of certifying a partial SUM. Compare equivalent source-side aggregates at a compatible reconciliation boundary and currency definition.

### 13.4 Primary key and checksum reconciliation

For very large tables, I would divide validation into manageable primary-key ranges and compare counts, sums, and canonicalized record hashes.

This avoids repeatedly comparing billions of individual rows across the network.

[data-warehouse-diagram:bq-cdc-reconciliation]

### 13.5 Transactional consistency across tables

Suppose a single source transaction performs:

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

The source database guarantees transactional atomicity.

However, the destination replication and application processes should not be assumed to expose every related mutation across multiple BigQuery tables atomically.

For financial reporting requiring strict cross-table consistency, I would introduce an additional processing layer with transaction-aware reconciliation, validated reporting boundaries, or coordinated analytical snapshots.

[data-warehouse-diagram:bq-cdc-cross-table]

## 14. How would you manage schema evolution?

Source schemas change over time.

Examples:

```sql
ALTER TABLE accounts
ADD COLUMN risk_category VARCHAR(20);
```

```sql
ALTER TABLE accounts
ALTER COLUMN balance TYPE DECIMAL(25, 4);
```

```sql
ALTER TABLE accounts
DROP COLUMN status;
```

Schema changes may affect replication and downstream consumers differently.

| Schema change                 | Typical risk     |
| ----------------------------- | ---------------- |
| Add nullable column           | Lower            |
| Add mandatory column          | Moderate         |
| Change numeric precision      | Moderate to high |
| Rename column                 | High             |
| Drop column                   | High             |
| Change primary key            | Very high        |
| Change incompatible data type | Very high        |

Datastream supports certain schema changes, but it does not transparently accommodate every DDL operation.

My production strategy would include schema compatibility checks before deployment, source migration notifications, controlled schema changes, replication error monitoring, versioned consumer-facing views, and a documented rebuild procedure for incompatible changes.

I would especially avoid uncoordinated primary key changes on active CDC tables.

[data-warehouse-diagram:bq-cdc-schema]

## 15. When would you choose Datastream versus Debezium and Kafka?

Datastream is not necessarily the best solution for every CDC use case.

[data-warehouse-diagram:bq-cdc-tool-choice]

Managed direct replication follows database → Datastream → BigQuery. An event backbone can use source databases → Debezium/Kafka Connect → Kafka, with independent streaming processing, microservices, event archives and BigQuery consumers.

### Comparison

| Feature                        | Datastream                             | Debezium + Kafka             |
| ------------------------------ | -------------------------------------- | ---------------------------- |
| Infrastructure management      | Low                                    | Medium to high               |
| BigQuery integration           | Native                                 | Connector or custom pipeline |
| Transformation flexibility     | Limited                                | High                         |
| Event replay control           | Managed, limited by configuration      | Highly configurable          |
| Multiple independent consumers | Requires additional architecture       | Natural fit                  |
| Cloud portability              | GCP-centric                            | Higher                       |
| Custom routing                 | Limited                                | Extensive                    |
| Operational complexity         | Lower                                  | Higher                       |
| Event-driven microservices     | Less suitable for direct BigQuery mode | Highly suitable              |

Given your experience with Debezium, Kafka Connect, Spark, and CDC pipelines, an important interview distinction is that Datastream replaces much of the replication infrastructure, while BigQuery native CDC replaces the custom current-state application layer.

If the requirement is simply to replicate operational databases into BigQuery, I would choose Datastream.

If the requirement is to build an enterprise-wide event backbone with multiple downstream consumers, custom transformation logic, event replay, and cross-platform integration, I would consider Debezium and Kafka.

A middle-ground architecture is also possible:

[data-warehouse-diagram:bq-cdc-archive-path]

This is useful when custom processing and durable change-event storage are important.

## 16. Complete production architecture example

Consider a banking platform with the following requirements:

| Requirement               | Value                     |
| ------------------------- | ------------------------- |
| Source databases          | PostgreSQL, MySQL, Oracle |
| Existing data             | 10 TB                     |
| Replicated tables         | 500                       |
| Average change rate       | 10,000 events/sec         |
| Peak change rate          | 50,000 events/sec         |
| Operational freshness SLA | 5 minutes                 |
| Reporting freshness SLA   | 30 minutes                |
| Audit history             | 7 years                   |
| Availability requirement  | 24×7                      |

### Proposed architecture

[data-warehouse-diagram:bq-cdc-enterprise]

The proposed platform connects PostgreSQL customer, MySQL payment and Oracle core-banking sources through separately configured Datastream capture. Native CDC serves current-state BigQuery replicas. A separately designed archive/capture branch retains history in Cloud Storage. A Dataform/SQL layer provides reconciliation, quality, business transformations and SCD products for operational BI, risk and reporting. Monitoring, IAM, encryption and recovery span the platform.

The archive branch requires a separate replication stream or another explicitly designed capture mechanism. Do not assume one stream writes to both destinations. The earlier fifteen-minute staleness example cannot establish the proposed five-minute operational end-to-end SLA: budget capture, delivery, application and consumer refresh separately, then benchmark a stricter operational serving profile. Reporting can use its separately approved thirty-minute profile.

### 16.1 Capacity estimation

Assume the average CDC event size is 2 KB.

Average throughput:

**Ten thousand events/s × two decimal KB/event = twenty MB/s.**

Peak throughput:

**Fifty thousand events/s × two decimal KB/event = one hundred MB/s.**

Daily change volume:

**Twenty MB/s × 86,400 seconds = 1,728,000 MB/day = 1.728 decimal TB/day.**

[data-warehouse-diagram:bq-cdc-capacity]

The example yields twenty MB/s average, one hundred MB/s peak, 1.728 decimal TB/day and 51.84 TB over thirty days.

This is an illustrative uncompressed event-volume estimate using a 30-day month. Actual transaction log generation, storage volume, and billable data can differ.

### 16.2 Recovery retention sizing

Suppose I want to tolerate a 48-hour replication outage.

Assuming the source transaction logs are also generated at an average rate of 20 MB/s:

**Twenty MB/s × forty-eight hours × 3,600 seconds/hour = 3.456 decimal TB.**

Approximately 3.46 TB of transaction logs would need to be retained, excluding additional safety margins.

With a 50% capacity margin:

**3.456 TB × 1.5 = 5.184 TB with the stated fifty-percent capacity margin.**

This illustrates why log retention is a capacity-planning problem, not merely a configuration setting.

[data-warehouse-diagram:bq-cdc-retention]

### 16.3 Production design decisions

| Area               | Design                                                  |
| ------------------ | ------------------------------------------------------- |
| Source replication | Separate streams by database and workload               |
| PostgreSQL         | Dedicated replication slots for high-volume streams     |
| Connectivity       | Private networking                                      |
| Initial load       | Controlled automatic or manual backfill                 |
| Current state      | BigQuery merge mode                                     |
| Historical events  | Separate durable archive                                |
| Ordering           | Datastream-managed change sequence numbers              |
| Freshness          | Table-specific staleness settings                       |
| Compute isolation  | Dedicated CDC background reservations                   |
| Data quality       | Counts, keys, checksums, business aggregates            |
| Recovery           | Log-position recovery and blue-green rebuilds           |
| Security           | Least-privilege IAM, encryption and restricted datasets |
| Monitoring         | Source, replication, application and consumer latency   |

These are proposed architectural choices based on the hypothetical requirements. Actual stream counts, slot capacity, retention periods, and freshness settings should be determined through load testing.

## 17. Important interview traps

| Interview question                                                    | Correct understanding                                        |
| --------------------------------------------------------------------- | ------------------------------------------------------------ |
| Does Datastream guarantee ordered event delivery?                     | No. Ordering metadata enables downstream reconciliation.     |
| Does BigQuery enforce primary keys?                                   | No. Primary keys are declared but not enforced.              |
| Does native CDC use application-created committed streams?            | Native CDC uses the Storage Write API default stream.        |
| Is Dataflow mandatory between Datastream and BigQuery?                | No. Direct integration is supported.                         |
| Are source updates immediately applied to BigQuery's baseline table?  | Not necessarily. Background application can be asynchronous. |
| Is `max_staleness` an end-to-end replication SLA?                     | No. It governs acceptable query staleness for ingested data. |
| Can CDC capture hard deletes?                                         | Yes, when supported delete events are captured and applied.  |
| Can backfill recover every lost historical event?                     | No. It primarily recovers existing source state.             |
| Does merge mode maintain historical versions?                         | No. It maintains current logical state.                      |
| Does partitioning eliminate CDC merge costs?                          | No. CDC application and runtime merges may bypass pruning.   |
| Does CDC automatically provide cross-table transactional consistency? | It should not be assumed.                                    |
| Does sequence-based ordering guarantee unlimited safe replay?         | No. Retention and reconciliation boundaries matter.          |

## 18. Final interview-ready answer

I would implement CDC from PostgreSQL, MySQL, or Oracle into BigQuery using Google Cloud Datastream and BigQuery's native CDC capabilities.

Datastream performs log-based replication by reading PostgreSQL WAL, MySQL binary logs, or Oracle redo logs. I would configure source replication permissions, private connectivity, appropriate transaction log retention, and the required source replication metadata.

For initial data migration, I would use Datastream's automatic backfill, which can operate concurrently with ongoing CDC. For very large tables, I would consider a separate historical bulk load coordinated with a consistent source replication position.

Datastream propagates source inserts and updates as logical upserts and deletes as delete mutations. BigQuery receives these through its native CDC ingestion mechanism and applies them using primary key matching and change sequence numbers.

Change sequence numbers prevent older events from incorrectly overwriting newer states within the supported reconciliation conditions, while idempotent mutations help maintain correctness during retries.

I would configure `max_staleness` according to the business freshness requirements, balancing background merge costs, query performance, and data freshness. For large production workloads, I would consider dedicated background reservations to isolate CDC processing from analytical workloads.

For failure recovery, I would first determine whether the required transaction logs remain available. If they do, I would resume replication from the appropriate position. Otherwise, I would perform targeted reconciliation or rebuild affected tables, explicitly accounting for missed deletes and unrecoverable historical events.

Finally, I would monitor source log retention, Datastream latency, BigQuery apply watermarks, background job performance, and end-to-end heartbeat freshness. I would also implement data reconciliation and schema governance to ensure that the pipeline is not only operational but also correct.

**The fundamental architectural principle is that CDC is not merely about moving changes quickly. It is about reproducing the correct source state reliably despite retries, failures, concurrent changes, and out-of-order event delivery.**

### Official documentation

- [Datastream BigQuery destination and metadata](https://docs.cloud.google.com/datastream/docs/destination-bigquery)
- [Events, ordering and delivery](https://docs.cloud.google.com/datastream/docs/events-and-streams)
- [Native BigQuery CDC](https://docs.cloud.google.com/bigquery/docs/change-data-capture)
- [PostgreSQL source setup](https://docs.cloud.google.com/datastream/docs/configure-your-source-postgresql-database)
- [MySQL source setup](https://docs.cloud.google.com/datastream/docs/configure-your-source-mysql-database)
- [Oracle capture behavior](https://docs.cloud.google.com/datastream/docs/sources-oracle)
- [Existing-table migration](https://docs.cloud.google.com/datastream/docs/best-practices-cdc-existing-table)
- [Datastream monitoring](https://docs.cloud.google.com/datastream/docs/monitor-a-stream)
