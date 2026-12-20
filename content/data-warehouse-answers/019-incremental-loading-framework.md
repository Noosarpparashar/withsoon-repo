# How would you design an incremental data loading framework?

An **incremental data loading framework** is a reusable, configurable, fault-tolerant system that identifies and processes only new, modified, or deleted records from source systems instead of reprocessing the entire dataset every time a pipeline runs.

A production-grade framework should ensure:

- Minimal impact on source databases.
- Efficient utilization of compute and storage.
- Support for inserts, updates, and deletes.
- Reliable checkpoint and watermark management.
- Idempotent execution and safe retries.
- Recovery from partial failures.
- Data consistency and completeness.
- Auditability, monitoring, and reconciliation.
- Support for historical backfills and schema evolution.

The objective is not simply to load fewer records. It is to **reliably maintain the correct target state even when pipelines fail, records arrive late, or data is processed multiple times.**

## 1. Full loads, incremental loads, and CDC loads

[data-warehouse-diagram:incremental-load-modes]

The SQL snippets use platform-specific syntax and are separate examples. Framework helpers represent required implementation contracts rather than a complete installed library.

### 1.1 Full load

A full load extracts the entire dataset from the source system and loads it into the destination.

For example, consider a customer table containing 100 million records.

Every night, the pipeline:

1. Extracts all 100 million records.
2. Loads them into a staging table.
3. Validates the staging data.
4. Replaces the existing target data through an atomic swap or transactional replacement.

A simplified extraction query:

```sql
SELECT *
FROM source.customers;
```

#### Advantages

- Simple implementation.
- No watermark or change tracking required.
- Can synchronize hard deletes when replacing the target with a consistent source snapshot.
- Easier source-to-target reconciliation.
- Useful for rebuilding corrupted target tables.

#### Disadvantages

- High network utilization.
- Expensive compute and storage operations.
- Significant source database load.
- Longer processing windows.
- Potential reporting downtime if replacement is not atomic.
- Does not automatically preserve historical changes between snapshots.

#### When would you use full loads?

- Initial data warehouse population.
- Small reference tables.
- Country, currency, and configuration tables.
- Sources without reliable change-tracking mechanisms.
- Disaster recovery and complete target reconstruction.
- Periodic reconciliation of manageable datasets.

For example, performing a full load of a 200-row country dimension is much simpler than maintaining an incremental loading mechanism for it.

### 1.2 Incremental load

An incremental load extracts records that were inserted or modified after a previously recorded checkpoint.

It generally relies on columns such as:

- `created_at`
- `updated_at`
- `last_modified_at`
- Increasing sequence number
- Source change version

#### Example

Suppose the source contains the following records:

| customer_id | name  | updated_at |
| ----------- | ----- | ---------- |
| 101         | Rahul | 09:00:00   |
| 102         | Aman  | 09:15:00   |
| 103         | Priya | 10:10:00   |
| 104         | Neha  | 10:20:00   |
| 105         | Ravi  | 10:30:00   |

The previous successful load completed with a watermark of `10:00:00`.

```sql
SELECT *
FROM source.customers
WHERE updated_at > '2026-12-08 10:00:00';
```

Only customers 103, 104, and 105 are extracted.

This is a basic implementation; a production system must also use a bounded extraction window and account for late commits and timestamp collisions.

#### Advantages

- Lower source database load when suitable indexes exist.
- Reduced network traffic.
- Lower compute costs.
- Faster processing.
- Supports frequent warehouse refreshes.

#### Disadvantages

- Requires reliable change-tracking columns.
- Hard deletes cannot normally be detected.
- Multiple updates between extraction runs may be collapsed into the latest state.
- Late transactions and timestamp collisions can cause data loss if handled incorrectly.

#### When would you use incremental loads?

- Hourly or daily warehouse refreshes.
- Large operational tables with reliable modification timestamps.
- APIs that support modified-since filters.
- Append-only transactional tables with reliable sequence-based cursors.
- Systems where log-based CDC is unavailable.

### 1.3 Change Data Capture (CDC) load

CDC captures changes occurring in a source system, including inserts, updates, and deletes.

Log-based CDC typically reads database transaction logs rather than repeatedly querying the source table for changed rows.

Examples of source change mechanisms include:

| Database   | Change mechanism          |
| ---------- | ------------------------- |
| PostgreSQL | WAL and logical decoding  |
| MySQL      | Binary log                |
| Oracle     | Redo logs                 |
| SQL Server | Transaction-log-based CDC |
| MongoDB    | Change streams            |

A CDC update event might look like this:

```json
{
  "before": {
    "customer_id": 101,
    "city": "Patna"
  },
  "after": {
    "customer_id": 101,
    "city": "Bangalore"
  },
  "op": "u",
  "source": {
    "lsn": 98234521
  }
}
```

Typical Debezium operation types:

| Operation | Meaning       |
| --------- | ------------- |
| `c`       | Create/insert |
| `u`       | Update        |
| `d`       | Delete        |
| `r`       | Snapshot read |

Unlike timestamp-based polling, log-based CDC can capture intermediate changes as well as hard deletes, subject to connector configuration, log retention, and supported source operations.

#### Advantages

- Near-real-time data replication.
- Captures inserts, updates, and deletes.
- Can preserve individual committed change events.
- Avoids repeated large source table scans.
- Supports event-driven architectures.
- Suitable for maintaining historical records.

#### Disadvantages

- More complex infrastructure.
- Requires source database configuration and permissions.
- Requires sufficient transaction log retention.
- Requires offset management.
- Introduces event ordering and schema evolution challenges.
- Requires careful coordination between initial snapshots and subsequent change events.

#### When would you use CDC?

- Financial transaction systems.
- Near-real-time analytical dashboards.
- Database replication.
- Operational data stores.
- High-volume transactional applications.
- SCD Type 2 history requiring individual changes.
- Event-driven lakehouse architectures.

A typical implementation could use:

[data-warehouse-diagram:incremental-cdc-architecture]

### 1.4 Comparison

| Feature              | Full load                                        | Timestamp incremental | Log-based CDC                 |
| -------------------- | ------------------------------------------------ | --------------------- | ----------------------------- |
| Data extracted       | Entire dataset                                   | Changed rows          | Change events                 |
| Inserts              | Yes                                              | Yes                   | Yes                           |
| Updates              | Yes                                              | Latest state          | Individual changes            |
| Hard deletes         | Through replacement                              | Normally no           | Yes                           |
| Intermediate changes | No                                               | Generally no          | Yes                           |
| Source impact        | High for large tables                            | Low to moderate       | Generally low                 |
| Latency              | Usually batch                                    | Batch or micro-batch  | Near real time                |
| Complexity           | Low                                              | Medium                | High                          |
| Checkpoint           | Optional                                         | Watermark             | Log position/offset           |
| Historical tracking  | Limited                                          | Limited               | Strong                        |
| Infrastructure cost  | Low complexity, potentially high processing cost | Moderate              | Higher operational complexity |

#### Numerical example

Assume:

- Source table: 100 million records.
- Average record size: 1 KB.
- Daily changed records: 500,000.

[data-warehouse-diagram:incremental-extraction-volume]

Incremental processing can dramatically reduce data movement. However, the actual cost savings depend on source scanning, target merge operations, file rewriting, and compute pricing.

## 2. End-to-end architecture of an incremental loading framework

I would design a **metadata-driven incremental loading framework** rather than writing separate ingestion pipelines for hundreds of source tables.

The framework should support multiple source systems, extraction strategies, target platforms, and processing frequencies through configuration.

[data-warehouse-diagram:incremental-framework-architecture]

### 2.1 Metadata-driven configuration

Instead of hardcoding source tables, watermark columns, primary keys, and target tables, I would maintain a centralized configuration table.

#### Pipeline configuration table

```sql
CREATE TABLE ingestion_config (
    pipeline_id          VARCHAR(100) PRIMARY KEY,
    source_system        VARCHAR(100),
    source_schema        VARCHAR(100),
    source_table         VARCHAR(100),
    target_schema        VARCHAR(100),
    target_table         VARCHAR(100),
    load_type            VARCHAR(30),
    watermark_column     VARCHAR(100),
    primary_key_columns  VARCHAR(500),
    lookback_minutes     INTEGER,
    batch_size           BIGINT,
    delete_strategy      VARCHAR(30),
    schedule_expression  VARCHAR(100),
    is_active            BOOLEAN
);
```

Example configuration:

| Pipeline     | Load type   | Watermark      | Key            | Delete strategy       |
| ------------ | ----------- | -------------- | -------------- | --------------------- |
| Customers    | Incremental | updated_at     | customer_id    | Soft delete           |
| Orders       | CDC         | Log offset     | order_id       | Hard delete           |
| Payments     | CDC         | Log offset     | payment_id     | Tombstone             |
| Countries    | Full        | N/A            | country_id     | Replace               |
| Transactions | Incremental | change_version | transaction_id | Ignore if append-only |

The framework dynamically reads this configuration and selects the appropriate extraction and loading strategy.

For instance, onboarding a new table should ideally require adding configuration rather than developing a new pipeline from scratch.

### 2.2 Main framework components

| Component             | Responsibility                                     |
| --------------------- | -------------------------------------------------- |
| Source connector      | Connect to JDBC databases, APIs, Kafka, or files   |
| Extraction engine     | Execute full, incremental, or CDC extraction       |
| Checkpoint manager    | Maintain committed processing positions            |
| Raw landing layer     | Preserve extracted data for replay                 |
| Schema manager        | Validate schemas and manage compatible changes     |
| Transformation engine | Clean, enrich, and standardize records             |
| Loading engine        | Append, overwrite, merge, or delete records        |
| Data quality engine   | Validate completeness, uniqueness, and correctness |
| Audit manager         | Record execution metrics and failures              |
| Orchestrator          | Manage dependencies, scheduling, and retries       |
| Monitoring engine     | Track SLA, lag, failures, and anomalies            |

## 3. How do you maintain a high watermark?

### 3.1 What is a high watermark?

A high watermark is a persisted checkpoint that represents the source position up to which data has been successfully processed under the framework's extraction guarantees.

It can be represented by:

| Watermark type          | Example                     |
| ----------------------- | --------------------------- |
| Timestamp               | `2026-12-08 10:00:00`       |
| Sequence number         | `10578921`                  |
| PostgreSQL log position | LSN                         |
| Oracle                  | SCN                         |
| MySQL                   | Binlog position or GTID     |
| Kafka                   | Offset per topic-partition  |
| Composite cursor        | `(updated_at, customer_id)` |
| Source change version   | `98234521`                  |
| API cursor              | Continuation token          |

A watermark should not simply represent the time when a pipeline last executed.

It should represent a **successfully processed source boundary**.

### 3.2 Watermark control table

```sql
CREATE TABLE ingestion_checkpoint (
    pipeline_id          VARCHAR(100) PRIMARY KEY,
    watermark_ts         TIMESTAMP,
    watermark_id         BIGINT,
    source_position      VARCHAR(1000),
    last_success_run_id  VARCHAR(100),
    last_success_at      TIMESTAMP,
    checkpoint_version   BIGINT DEFAULT 0
);
```

Example:

| pipeline_id | watermark_ts        | watermark_id |
| ----------- | ------------------- | ------------ |
| customers   | 2026-12-08 10:00:00 | 1050         |
| orders      | 2026-12-08 10:15:00 | 8901         |
| payments    | 2026-12-08 10:30:00 | 7732         |

For CDC pipelines, I would store connector-specific source positions or maintain a separate checkpoint table for every Kafka topic-partition.

### 3.3 Watermark processing lifecycle

Consider an hourly customer ingestion pipeline.

The previous committed watermark is:

```text
2026-12-08 09:00:00
```

The new extraction boundary is:

```text
2026-12-08 10:00:00
```

Extract the bounded interval (09:00, 10:00]. Advance the committed watermark only after successful processing.

[data-warehouse-diagram:incremental-watermark-lifecycle]

#### Step 1: Read the previous committed watermark

```sql
SELECT watermark_ts
FROM ingestion_checkpoint
WHERE pipeline_id = 'customers';
```

#### Step 2: Determine the upper extraction boundary

A simple implementation uses:

```sql
SELECT MAX(updated_at)
FROM source.customers;
```

Alternatively, use a source-generated safe cutoff, change version, or committed transaction-log position.

A timestamp obtained using `MAX(updated_at)` is not automatically a safe completeness boundary. Concurrent transactions can introduce records with older timestamps later.

#### Step 3: Extract the bounded incremental dataset

```sql
SELECT *
FROM source.customers
WHERE updated_at > :old_watermark
  AND updated_at <= :new_watermark;
```

The lower bound is exclusive, and the upper bound is inclusive.

This old-to-new watermark pattern is also used by [Azure Data Factory incremental copy](https://learn.microsoft.com/en-us/azure/data-factory/tutorial-incremental-copy-overview).

#### Step 4: Land the extracted data

```text
s3://enterprise-data/raw/customers/
    load_date=2026-12-08/
    batch_id=customers_20261208_100000/
        part-00001.parquet
        part-00002.parquet
        manifest.json
```

#### Step 5: Validate and load the target

Perform schema validation, deduplication, transformations, target merge, and reconciliation.

#### Step 6: Advance the watermark

```sql
UPDATE ingestion_checkpoint
SET watermark_ts = :new_watermark,
    last_success_run_id = :run_id,
    last_success_at = CURRENT_TIMESTAMP,
    checkpoint_version = checkpoint_version + 1
WHERE pipeline_id = 'customers'
  AND checkpoint_version = :expected_version;
```

The checkpoint version protects against concurrent modification of the checkpoint only when the expected version is pinned correctly and a zero-row compare-and-set result is handled as a conflict. It does not by itself serialize target writes or fence an expired worker.

**Never advance the watermark before the corresponding target data has been successfully committed.**

## 4. How do you handle multiple records with identical timestamps?

This is one of the most common pitfalls in timestamp-based incremental loading.

### 4.1 The problem

Consider the following source records:

| customer_id | updated_at |
| ----------- | ---------- |
| 101         | 10:00:00   |
| 102         | 10:00:00   |
| 103         | 10:00:00   |
| 104         | 10:00:01   |
| 105         | 10:00:02   |

Assume the extraction batch size is two records.

```sql
SELECT *
FROM source.customers
WHERE updated_at > :watermark
ORDER BY updated_at
LIMIT 2;
```

The pipeline processes customers 101 and 102 and saves the following watermark:

```text
10:00:00
```

The next execution uses:

```sql
SELECT *
FROM source.customers
WHERE updated_at > '2026-12-08 10:00:00';
```

Customer 103 is permanently skipped unless another mechanism recovers it.

[data-warehouse-diagram:incremental-timestamp-collision]

### 4.2 Solution: Composite watermark

Use both the timestamp and a unique tie-breaking column.

```text
(updated_at, customer_id)
```

The previous processing position becomes:

```text
(10:00:00, 102)
```

The next extraction uses:

```sql
SELECT *
FROM source.customers
WHERE
    updated_at > :last_timestamp
    OR (
        updated_at = :last_timestamp
        AND customer_id > :last_customer_id
    )
ORDER BY updated_at, customer_id
LIMIT :batch_size;
```

Now the next batch correctly retrieves customers 103 and 104.

The following batch retrieves customer 105.

[data-warehouse-diagram:incremental-composite-pages]

For databases supporting row-value comparisons, such as PostgreSQL, this can be simplified:

```sql
SELECT *
FROM source.customers
WHERE (updated_at, customer_id)
      > (:last_timestamp, :last_customer_id)
ORDER BY updated_at, customer_id
LIMIT :batch_size;
```

For production, I would also bound this query by a fixed upper cursor for the current extraction run.

#### Source indexing

```sql
CREATE INDEX idx_customers_incremental
ON customers(updated_at, customer_id);
```

This helps the database perform efficient range scans rather than repeatedly scanning the complete source table.

### 4.3 Alternative: Process the entire timestamp boundary

If the framework does not paginate by timestamps, it can process every record associated with the same timestamp before advancing the watermark.

However, this can produce very large batches when timestamps have low precision.

### 4.4 Alternative: Overlapping extraction windows

Instead of starting exactly from the previous timestamp, reprocess a configurable period.

```sql
SELECT *
FROM source.customers
WHERE updated_at >=
      :watermark - INTERVAL '15 minutes'
  AND updated_at <= :upper_watermark;
```

The target performs idempotent upserts to eliminate duplicates.

#### Important limitation

A composite watermark solves timestamp collisions among records in a stable extraction dataset.

It does not automatically solve:

- Late commits.
- Backdated updates.
- Multiple changes to the same primary key with identical timestamps.
- Source clock skew.
- Records becoming visible behind the committed cursor.

For these cases, additional safeguards or log-based CDC are necessary.

## 5. How do you handle late-arriving records and concurrent source transactions?

### 5.1 The late-commit problem

Consider the following transaction lifecycle.

| Time  | Event                                           |
| ----- | ----------------------------------------------- |
| 10:00 | Source transaction begins                       |
| 10:01 | Customer record receives `updated_at = 10:01`   |
| 10:05 | Incremental pipeline extracts available records |
| 10:06 | Pipeline advances watermark to 10:05            |
| 10:08 | Source transaction commits                      |
| 10:10 | Next incremental pipeline starts                |

The customer record becomes visible at 10:08, but its modification timestamp is 10:01.

The next pipeline executes:

```sql
SELECT *
FROM source.customers
WHERE updated_at > '2026-12-08 10:05:00';
```

The record is missed.

[data-warehouse-diagram:incremental-late-commit]

A consistent database snapshot makes extraction internally consistent, but it does not guarantee that transactions committing afterward have timestamps greater than the watermark.

PostgreSQL uses [snapshot visibility and isolation rules](https://www.postgresql.org/docs/current/transaction-iso.html) to determine which committed transactions a query can see.

### 5.2 Solution 1: Lookback window

Reprocess the previous 30 minutes.

```sql
SELECT *
FROM source.customers
WHERE updated_at >=
      :last_watermark - INTERVAL '30 minutes'
  AND updated_at <= :upper_watermark;
```

If the previous watermark is 10:05, the next extraction starts from 09:35.

The late-committed record with timestamp 10:01 is recovered.

#### Trade-offs

A larger lookback window improves tolerance to late records but increases:

- Source reads.
- Network utilization.
- Duplicate processing.
- Target merge costs.

The lookback duration should be determined using observed transaction duration, replication lag, clock skew, and business correction patterns.

**A finite lookback window cannot guarantee completeness if records can arrive arbitrarily late.**

### 5.3 Solution 2: Safety delay

Use a cutoff slightly behind the source database's current time.

```sql
SELECT CURRENT_TIMESTAMP - INTERVAL '10 minutes';
```

At 10:30, process data only up to 10:20.

This gives most in-flight transactions additional time to commit.

It reduces the probability of missing records but introduces latency and does not protect against arbitrarily long transactions.

### 5.4 Solution 3: Source-generated change sequence

Some source systems provide a reliable change-tracking version that can be queried incrementally.

```sql
SELECT *
FROM source_change_table
WHERE change_version > :last_version
  AND change_version <= :upper_version;
```

However, an ordinary auto-incrementing sequence is not necessarily assigned in commit order.

For example:

- Transaction A obtains sequence 100.
- Transaction B obtains sequence 101.
- Transaction B commits first.
- Pipeline advances to sequence 101.
- Transaction A commits afterward.

Sequence 100 can be missed.

Therefore, the source must provide a change cursor with appropriate visibility and ordering guarantees.

### 5.5 Solution 4: Log-based CDC

This is the preferred approach when strong completeness guarantees and low-latency replication are required.

Instead of depending on application timestamps, the connector tracks database changes using transaction-log positions and transaction boundaries.

CDC still requires correct configuration, durable checkpoints, sufficient log retention, and duplicate-safe consumption.

## 6. How do you process inserts and updates?

For most current-state warehouse tables, I would use an **UPSERT or MERGE operation**.

### 6.1 Example

Existing target customer table:

| customer_id | name  | city   | source_version |
| ----------- | ----- | ------ | -------------- |
| 101         | Rahul | Delhi  | 10             |
| 102         | Aman  | Mumbai | 12             |

Incoming incremental data:

| customer_id | name  | city      | source_version |
| ----------- | ----- | --------- | -------------- |
| 101         | Rahul | Bangalore | 15             |
| 103         | Priya | Pune      | 16             |

Expected result:

| customer_id | name  | city      | source_version |
| ----------- | ----- | --------- | -------------- |
| 101         | Rahul | Bangalore | 15             |
| 102         | Aman  | Mumbai    | 12             |
| 103         | Priya | Pune      | 16             |

Customer 101 is updated, customer 103 is inserted, and customer 102 remains unchanged.

[data-warehouse-diagram:incremental-upsert-state]

### 6.2 SQL MERGE implementation

```sql
MERGE INTO warehouse.dim_customer AS target
USING staging.customer_changes AS source

ON target.customer_id = source.customer_id

WHEN MATCHED
     AND source.source_version > target.source_version
THEN UPDATE SET
    name = source.name,
    city = source.city,
    updated_at = source.updated_at,
    source_version = source.source_version

WHEN NOT MATCHED
THEN INSERT (
    customer_id,
    name,
    city,
    updated_at,
    source_version
)
VALUES (
    source.customer_id,
    source.name,
    source.city,
    source.updated_at,
    source.source_version
);
```

The source version prevents older or replayed events from overwriting newer data.

The exact `MERGE` syntax and transaction capabilities vary across Redshift, Snowflake, BigQuery, Iceberg, and other target platforms.

### 6.3 Why is the version comparison important?

Suppose the warehouse has already processed:

```text
Customer 101
City: Bangalore
Version: 15
```

An older event is subsequently replayed:

```text
Customer 101
City: Delhi
Version: 10
```

Without a version check, the older event could overwrite the newer customer state.

With:

```text
source.source_version > target.source_version
```

the older event is ignored.

This makes current-state processing resilient to retries, overlapping windows, and out-of-order events, provided the source version correctly orders changes for the key.

### 6.4 Deduplicate before MERGE

Consider three events arriving for the same customer:

| customer_id | city      | source_version |
| ----------- | --------- | -------------- |
| 101         | Delhi     | 10             |
| 101         | Mumbai    | 11             |
| 101         | Bangalore | 12             |

For a current-state target, only version 12 needs to be applied.

```sql
WITH ranked_changes AS (
    SELECT *,
           ROW_NUMBER() OVER (
               PARTITION BY customer_id
               ORDER BY source_version DESC
           ) AS rn
    FROM staging.customer_changes
)
SELECT *
FROM ranked_changes
WHERE rn = 1;
```

Passing multiple matching source rows directly into a `MERGE` can produce errors or nondeterministic behavior depending on the warehouse. [Snowflake documents this duplicate-match issue](https://docs.snowflake.com/en/sql-reference/sql/merge). Reject conflicting equal-version payloads and validate non-null business keys, source versions and target uniqueness before selecting a current-state winner.

#### Important distinction

For an SCD Type 1 or current-state table, keeping the latest full-row change is appropriate.

For an SCD Type 2 historical dimension or financial event ledger, discarding intermediate changes may destroy required history.

Similarly, partial-update events must first be applied in order or reconstructed into complete row images.

## 7. How do you process deletes?

Deletes require special consideration because a timestamp-based extraction cannot normally retrieve a row that no longer exists.

There are several approaches.

### 7.1 Soft deletes

The source marks a record as deleted instead of physically removing it.

```sql
UPDATE customers
SET is_deleted = TRUE,
    deleted_at = CURRENT_TIMESTAMP,
    updated_at = CURRENT_TIMESTAMP
WHERE customer_id = 101;
```

The incremental framework extracts the record because `updated_at` has changed.

The target can preserve it as:

| customer_id | name  | is_deleted |
| ----------- | ----- | ---------- |
| 101         | Rahul | true       |
| 102         | Aman  | false      |

Reporting queries exclude deleted records.

```sql
SELECT *
FROM dim_customer
WHERE is_deleted = FALSE;
```

#### Advantages

Soft deletion preserves audit information, simplifies incremental processing, and supports restoration.

#### Disadvantages

It increases storage requirements and introduces filtering complexity. Soft deletion alone may also be insufficient for regulatory or privacy-driven physical deletion requirements.

### 7.2 Hard deletes through CDC

A CDC connector captures the source delete operation.

```json
{
  "before": {
    "customer_id": 101,
    "name": "Rahul"
  },
  "after": null,
  "op": "d"
}
```

A basic loading strategy is:

```sql
MERGE INTO target.customers AS t
USING staging.customer_cdc AS s
ON t.customer_id = s.customer_id

WHEN MATCHED AND s.op = 'd'
THEN DELETE

WHEN MATCHED AND s.op IN ('c', 'u')
THEN UPDATE SET
    name = s.name,
    city = s.city

WHEN NOT MATCHED AND s.op IN ('c', 'u', 'r')
THEN INSERT (customer_id, name, city)
VALUES (s.customer_id, s.name, s.city);
```

This simplified implementation assumes correctly ordered and deduplicated events. Production systems should also maintain source-version checks and deletion markers.

### 7.3 The resurrection problem

Consider the following sequence.

1. **Version 10 — Insert**

   Customer 101 is created.

   Customer 101 · Active
2. **Version 20 — Delete**

   Customer 101 is physically removed.

   Record does not exist
3. **Version 15 — Delayed update**

   An older event is replayed after the delete.

   Customer 101 incorrectly recreated

If the target physically deletes a record, it loses the latest processed version for that key.

An older update may then be treated as a new insert.

#### Solution: Maintain a deletion tombstone

| customer_id | last_source_version | is_deleted |
| ----------- | ------------------- | ---------- |
| 101         | 20                  | true       |

When version 15 arrives:

```text
Incoming version: 15
Stored version:   20

Result: Reject stale event
```

This tombstone can reside in the target table or a separate key-version ledger.

[data-warehouse-diagram:incremental-delete-tombstone]

Tombstones must be retained for at least the maximum supported replay or out-of-order processing horizon.

### 7.4 Delete audit table

If log-based CDC is unavailable, the application can populate a deletion audit table using triggers or application logic.

```sql
CREATE TABLE customer_delete_log (
    customer_id BIGINT,
    deleted_at TIMESTAMP,
    change_version BIGINT
);
```

The ingestion framework incrementally reads this table and deletes or marks corresponding target records.

The delete audit entry should be committed atomically with the original source deletion.

### 7.5 Periodic snapshot reconciliation

Periodically compare the complete source key set with target keys.

```sql
SELECT target.customer_id
FROM target_customers AS target
LEFT JOIN source_snapshot AS source
    ON target.customer_id = source.customer_id
WHERE source.customer_id IS NULL;
```

These are candidate deleted records.

Before applying deletes, ensure that the source snapshot is complete and consistent.

**Never compare an incremental staging dataset against the entire target to infer deletions.**

For example, if an incremental batch contains only 100 changed customers out of 10 million customers, the other 9,999,900 customers are not necessarily deleted.

### 7.6 Delete strategy selection

| Scenario                        | Recommended approach                                  |
| ------------------------------- | ----------------------------------------------------- |
| Source supports soft deletes    | Incremental soft-delete processing                    |
| CDC available                   | Capture delete events                                 |
| Source supports triggers        | Deletion audit table                                  |
| Small reference table           | Full replacement                                      |
| Large legacy system without CDC | Periodic key reconciliation                           |
| Historical dimension            | Expire the active record                              |
| Regulatory deletion request     | Controlled physical deletion across applicable layers |

## 8. How do you recover from a partially completed load?

A production pipeline must assume that failures are inevitable.

Failures can happen during extraction, file writing, transformation, target loading, checkpoint updates, or even after the pipeline has completed but before the orchestrator records success.

### 8.1 Maintain a batch execution audit table

```sql
CREATE TABLE ingestion_audit (
    run_id              VARCHAR(100) PRIMARY KEY,
    pipeline_id         VARCHAR(100),
    lower_watermark     VARCHAR(1000),
    upper_watermark     VARCHAR(1000),
    status              VARCHAR(30),
    extracted_count     BIGINT,
    inserted_count      BIGINT,
    updated_count       BIGINT,
    deleted_count       BIGINT,
    duplicate_count     BIGINT,
    rejected_count      BIGINT,
    target_commit_id    VARCHAR(1000),
    start_time          TIMESTAMP,
    end_time            TIMESTAMP,
    retry_count         INTEGER,
    error_message       VARCHAR(4000)
);
```

### 8.2 Batch state machine

Each successful stage updates the persisted batch status.

[data-warehouse-diagram:incremental-batch-state]

The retry logic resumes from the last verified durable stage rather than automatically starting from scratch.

### 8.3 Failure scenario 1: Extraction fails halfway

Suppose:

```text
Expected records: 1,000,000
Extracted records: 600,000
```

The extraction process fails.

#### Recovery

1. Do not advance the watermark.
2. Mark the batch as failed.
3. Keep incomplete files isolated.
4. Retry using the same extraction boundaries.
5. Reuse successfully completed partitions only when their consistency can be verified.
6. Publish the batch manifest only after extraction is complete.

For mutable sources, rerunning the same timestamp range may not reproduce the same dataset. A durable CDC log, immutable change table, or consistent retained snapshot provides stronger replay guarantees.

### 8.4 Failure scenario 2: Extraction succeeds but transformation fails

If the raw data has already been landed successfully, there is no need to query the source again.

[data-warehouse-diagram:incremental-raw-recovery]

The framework reuses the immutable raw dataset and restarts transformation.

This reduces source database impact and makes debugging easier.

### 8.5 Failure scenario 3: Target loading fails halfway

Suppose 1 million records need to be loaded and a failure occurs after 600,000 records.

There are two possible approaches.

#### Approach A: Atomic target transaction

```sql
BEGIN;

-- Apply inserts, updates and deletes.

MERGE INTO target.customers
USING staging.customers
ON ...;

COMMIT;
```

If the transaction fails before commit, the target changes are rolled back.

This is generally preferred when the target supports the required transactional scope.

#### Approach B: Idempotent target loading

For very large datasets or distributed systems where a single transaction is not practical, load data in independently recoverable chunks.

Each chunk has:

```text
batch_id
chunk_id
lower_bound
upper_bound
status
record_count
target_commit_id
```

A retry reprocesses uncommitted or uncertain chunks.

The target must be designed so that replaying a successfully committed chunk does not duplicate or corrupt data.

### 8.6 Failure scenario 4: Target commit succeeds, but watermark update fails

This is one of the most important failure scenarios.

[data-warehouse-diagram:incremental-commit-checkpoint-gap]

The next retry can extract or replay the same 100,000 records.

If the target uses a simple append operation, the records could be duplicated.

If the target uses an idempotent version-aware merge, reprocessing produces the same final state.

#### Preferred solution: Atomic target and checkpoint commit

If the checkpoint resides in the same transactional system as the target:

```sql
BEGIN;

-- Apply data changes.
MERGE INTO target.customers
USING staging.customers
ON ...;

-- Update committed processing position.
UPDATE ingestion_checkpoint
SET watermark_ts = :upper_watermark,
    checkpoint_version = checkpoint_version + 1
WHERE pipeline_id = 'customers'
  AND checkpoint_version = :expected_version;

-- Verify exactly one checkpoint row was updated.
-- Record the successful batch commit.

COMMIT;
```

Both the target change and the checkpoint either succeed together or fail together.

#### When the checkpoint is in a different system

For example:

```text
Target: Apache Iceberg
Checkpoint: PostgreSQL
```

A normal SQL transaction cannot atomically commit across both systems.

I would use:

- A stable batch ID.
- Target commit metadata or a durable commit ledger.
- Idempotent writes.
- Checkpoint compare-and-set operations.
- Recovery logic that verifies uncertain commits.
- A single active writer or appropriate concurrency control.

This provides effectively-once processing without assuming that distributed cross-system transactions are available.

### 8.7 Failure scenario summary

| Failure point                 | Recovery strategy                          |
| ----------------------------- | ------------------------------------------ |
| Before extraction             | Restart batch                              |
| During extraction             | Retry incomplete extraction                |
| After raw landing             | Reuse landed dataset                       |
| During transformation         | Restart transformation                     |
| During target transaction     | Roll back and retry                        |
| After partial chunk commits   | Resume or replay chunks idempotently       |
| After target commit           | Verify commit or replay idempotently       |
| After checkpoint commit       | Verify batch state and repair audit status |
| During downstream publication | Retry publication independently            |

## 9. How do you ensure data is neither missed nor duplicated?

This is fundamentally a question of processing guarantees.

There are three common delivery semantics.

### 9.1 At-most-once processing

Each record is processed zero or one time.

[data-warehouse-diagram:incremental-progress-first]

If the pipeline fails after advancing the checkpoint but before writing the target, the record is lost.

This is generally unsuitable for critical warehouse ingestion.

### 9.2 At-least-once processing

Each record is processed one or more times.

[data-warehouse-diagram:incremental-output-first]

If the pipeline fails after writing the target but before advancing the checkpoint, the record may be processed again.

There is potential duplication, but the framework avoids acknowledging uncommitted work.

### 9.3 Exactly-once or effectively-once processing

Each logical change affects the target correctly once, even if the underlying data is delivered multiple times.

In practice, many distributed ingestion frameworks use:

**At-least-once delivery + replay-safe processing can provide effectively-once outcomes under the stated capture, identity, ordering, commit and concurrency guarantees.**

This depends on reliable source capture, stable event identities, deterministic processing, correct ordering rules, and durable target commits.

### 9.4 Make target operations idempotent

An operation is idempotent if executing it repeatedly has the same logical effect as executing it once.

#### Non-idempotent operation

```sql
INSERT INTO target.orders
SELECT *
FROM staging.orders;
```

Running the same batch twice can duplicate every order.

#### Idempotent operation

```sql
MERGE INTO target.orders AS t
USING staging.orders AS s
ON t.order_id = s.order_id

WHEN MATCHED
     AND s.source_version > t.source_version
THEN UPDATE SET
    amount = s.amount,
    status = s.status,
    source_version = s.source_version

WHEN NOT MATCHED
THEN INSERT (
    order_id,
    amount,
    status,
    source_version
)
VALUES (
    s.order_id,
    s.amount,
    s.status,
    s.source_version
);
```

### 9.5 Distinguish entity identity from event identity

This distinction is critical.

| Identity        | Example                         | Purpose                         |
| --------------- | ------------------------------- | ------------------------------- |
| Entity key      | customer_id = 101               | Identifies a customer           |
| Event ID        | customer_101_version_15         | Identifies an individual change |
| Batch ID        | customers_20261208_100000       | Identifies an ingestion batch   |
| Source position | Kafka partition 3, offset 98521 | Identifies a delivery position  |

A current-state customer dimension deduplicates by entity key and source version.

An event history table deduplicates by individual event identity.

Using only `customer_id` to deduplicate an event history table would incorrectly discard legitimate customer updates.

Possible event identities include transaction identifiers combined with event sequence numbers, source log positions combined with row-level event identifiers, and application-generated immutable event IDs.

### 9.6 Avoid non-idempotent financial updates

Consider a payment event:

```text
payment_id = P100
account_id = A101
amount = ₹5,000
```

A dangerous implementation is:

```sql
UPDATE accounts
SET balance = balance + 5000
WHERE account_id = 'A101';
```

If the event is replayed, the balance increases by ₹10,000 instead of ₹5,000.

A better approach is to maintain an immutable payment ledger.

```sql
CREATE TABLE payment_ledger (
    payment_id VARCHAR(100) PRIMARY KEY,
    account_id VARCHAR(100),
    amount DECIMAL(18, 2),
    event_time TIMESTAMP
);
```

Insert each payment exactly once logically using an enforced unique constraint or an equivalent atomic deduplication mechanism.

Then derive the relevant signed movement total from the ledger. To interpret that sum as a complete account balance, include the correct opening balance and the required debit/credit history under the business model.

```sql
SELECT account_id,
       SUM(amount) AS balance
FROM payment_ledger
GROUP BY account_id;
```

For large-scale systems, incremental balance updates are also possible, but the event deduplication and balance update must be coordinated atomically.

### 9.7 Prevent concurrent pipeline executions

Consider two instances of the same pipeline.

```text
Pipeline A reads watermark 10:00
Pipeline B reads watermark 10:00
```

Both process overlapping data.

Pipeline A advances the watermark to 11:00.

Pipeline B may subsequently overwrite it with 10:30 or advance it past work that was not fully completed.

To prevent this, use a combination of:

- Airflow concurrency restrictions.
- Database advisory locks.
- Distributed locks with fencing tokens.
- Optimistic concurrency control.
- Checkpoint version comparisons.
- Single-writer ownership for each target or source partition.

A scheduler-level restriction alone may not protect against manual runs, independent applications, or expired lock holders.

### 9.8 Reconciliation

Even with reliable processing, I would implement periodic reconciliation to detect silent data inconsistencies.

| Validation                    | Purpose                             |
| ----------------------------- | ----------------------------------- |
| Source-to-target record count | Detect missing or additional rows   |
| Primary key uniqueness        | Detect duplicate entities           |
| Event ID uniqueness           | Detect repeated events              |
| Partition-level counts        | Identify localized gaps             |
| Checksums or row hashes       | Detect incorrect record values      |
| Financial control totals      | Validate monetary accuracy          |
| Null checks                   | Detect missing mandatory attributes |
| Source-position continuity    | Detect incomplete processing        |
| Freshness checks              | Detect delayed ingestion            |

Reconciliation should compare equivalent source and target boundaries.

Comparing a continuously changing production database against an older warehouse snapshot can create false discrepancies.

## 10. How would you implement CDC-based incremental loading using Kafka?

The CDC strategy combines a coordinated initial snapshot, keyed event transport, per-partition progress and replay-safe target publication.

### 10.1 Initial snapshot

The CDC connector first establishes a consistent initial snapshot and the corresponding streaming position.

It then reads subsequent transaction-log changes without leaving a gap between the snapshot and streaming phases.

The [Debezium PostgreSQL connector](https://debezium.io/documentation/reference/stable/connectors/postgresql.html) coordinates its snapshot-to-stream transition and tracks source-log progress.

Avoid independently running a full table extraction and starting CDC afterward without coordinating the boundary. Changes occurring during the full extraction could otherwise be missed.

### 10.2 Kafka partitioning strategy

Publish CDC events using the source primary key as the Kafka message key.

```text
Kafka key = customer_id
```

This helps route changes for the same key to the same partition under a stable partitioning configuration.

Kafka ordering is guaranteed within a partition, not across all partitions.

If cross-table or cross-key transaction atomicity is required, additional transaction-aware buffering and publication mechanisms may be necessary.

### 10.3 Kafka checkpoint management

Offsets must be maintained separately for each partition.

| Topic     | Partition | Next offset to process |
| --------- | --------- | ---------------------- |
| customers | 0         | 15001                  |
| customers | 1         | 18201                  |
| customers | 2         | 16701                  |

A single global Kafka offset is incorrect because every partition has its own offset sequence.

### 10.4 Spark Structured Streaming implementation

An illustrative PySpark implementation:

```python
from pyspark.sql import SparkSession, Window
from pyspark.sql.functions import col, row_number

spark = SparkSession.builder.getOrCreate()

def process_batch(batch_df, batch_id):
    if batch_df.isEmpty():
        return

    # Complete normalized I/U/R images; key-preserving D events.
    invalid = (
        col("customer_id").isNull()
        | col("event_id").isNull()
        | col("source_version").isNull()
        | col("operation").isNull()
        | (~col("operation").isin("I", "U", "D", "R"))
    )
    if batch_df.filter(invalid).limit(1).count():
        raise ValueError("Invalid normalized identity, source version or operation")

    window_spec = (
        Window.partitionBy("customer_id")
        .orderBy(col("source_version").desc(), col("event_id").desc())
    )
    deduplicated = (
        batch_df
        .withColumn("rn", row_number().over(window_spec))
        .filter(col("rn") == 1)
        .drop("rn")
    )
    deduplicated.createOrReplaceTempView("customer_changes")

    spark.sql("""
        MERGE INTO warehouse.customers AS t
        USING customer_changes AS s
        ON t.customer_id = s.customer_id

        WHEN MATCHED
             AND s.source_version > t.source_version
             AND s.operation = 'D'
        THEN UPDATE SET
            is_deleted = TRUE,
            source_version = s.source_version,
            updated_at = s.updated_at

        WHEN MATCHED
             AND s.source_version > t.source_version
             AND s.operation IN ('I', 'U', 'R')
        THEN UPDATE SET
            name = s.name,
            city = s.city,
            updated_at = s.updated_at,
            is_deleted = FALSE,
            source_version = s.source_version

        WHEN NOT MATCHED AND s.operation = 'D'
        THEN INSERT (customer_id, updated_at, is_deleted, source_version)
        VALUES (s.customer_id, s.updated_at, TRUE, s.source_version)

        WHEN NOT MATCHED AND s.operation IN ('I', 'U', 'R')
        THEN INSERT (customer_id, name, city, updated_at, is_deleted, source_version)
        VALUES (s.customer_id, s.name, s.city, s.updated_at, FALSE, s.source_version)
    """)
```

The streaming execution:

```python
query = (
    parsed_cdc_df.writeStream
    .foreachBatch(process_batch)
    .option("checkpointLocation", "s3://warehouse-checkpoints/customers/")
    .trigger(processingTime="1 minute")
    .start()
)

query.awaitTermination()
```

This example assumes that:

- `parsed_cdc_df` contains normalized CDC records.
- `source_version` reliably orders changes for each key.
- The target supports Spark SQL `MERGE`.
- Delete events have been normalized appropriately.
- The target stores deletion tombstones.
- Current-state records contain complete row images or have been reconstructed.

The checkpoint allows Spark to recover its streaming progress. [Custom foreachBatch writes](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) must still be idempotent because a micro-batch can be retried. The reference assumes a validated stateless normalized input, coordinated target writers and a target table containing the shown name, city, updated_at, is_deleted and source_version fields. It rejects missing identities or operations; conflicting source events require validation before latest-state ranking.

The example implements current-state replication, not full SCD Type 2 history.

### 10.5 Production considerations for CDC

Monitor the following:

- PostgreSQL WAL retention and replication slot growth.
- Connector replication lag.
- Kafka consumer lag.
- Kafka topic retention.
- Schema compatibility.
- Missing before-images or unchanged large-column values.
- Duplicate change events.
- Snapshot completion status.
- Primary key changes.
- Database failover and connector recovery.
- Transaction ordering requirements.
- Iceberg commit conflicts.
- Small-file accumulation and compaction.

If the required transaction logs or Kafka events expire before the consumer recovers, a controlled resnapshot or backfill may be necessary.

## 11. How would you implement a generic batch ingestion framework?

I would implement a common execution interface supporting multiple strategies.

```python
class IngestionFramework:
    def run(self, pipeline_id):
        config = self.load_config(pipeline_id)

        with self.acquire_pipeline_lock(pipeline_id) as ownership:
            checkpoint = self.get_checkpoint(pipeline_id)
            batch = self.resume_or_create_batch(config, checkpoint)

            try:
                if not self.raw_data_committed(batch):
                    self.extract_data(
                        config=config,
                        lower_bound=batch.lower_bound,
                        upper_bound=batch.upper_bound,
                        batch_id=batch.batch_id,
                    )
                    self.validate_raw_data(batch)
                    self.commit_raw_manifest(batch)

                self.transform_data(config, batch)
                self.validate_transformed_data(batch)

                # Enforce ownership at publication and preserve commit evidence.
                target_commit = self.load_target(
                    config, batch, ownership=ownership
                )
                self.reconcile_data(config, batch)
                self.verify_target_commit(config, batch, target_commit)

                # Target-first cross-system protocol; helper must handle CAS
                # conflicts and an already completed checkpoint safely.
                self.advance_checkpoint_if_safe(
                    config,
                    batch,
                    target_commit=target_commit,
                    ownership=ownership,
                )
                self.mark_batch_completed(batch, ownership=ownership)

            except Exception as error:
                # Unknown target outcomes require reconciliation before retry.
                self.record_recovery_required(
                    batch, error=error, ownership=ownership
                )
                raise
```

The extraction strategy is selected dynamically.

```python
def extract_data(self, config, **kwargs):
    strategy = config["load_type"]
    if strategy == "FULL":
        return self.full_extractor.extract(config, **kwargs)
    elif strategy == "INCREMENTAL":
        return self.watermark_extractor.extract(config, **kwargs)
    elif strategy == "CDC":
        return self.cdc_extractor.extract(config, **kwargs)
    else:
        raise ValueError(f"Unsupported load type: {strategy}")
```

Likewise, loading strategies can be separated.

```text
LoadStrategy
    ├── AppendStrategy
    ├── FullReplaceStrategy
    ├── MergeStrategy
    ├── PartitionOverwriteStrategy
    ├── SCDType1Strategy
    └── SCDType2Strategy
```

This is a conceptual target-first implementation. The critical correctness mechanisms are inside the lock manager, source boundary selection, durable manifest publication, target commit logic, and checkpoint manager. The ownership context must renew and fence its lease; all state transitions must verify ownership. `load_target` must be atomic or replay-safe and return durable commit evidence. `advance_checkpoint_if_safe` must verify that evidence, compare against the pinned checkpoint version, recognize an already completed update and never regress progress. If target and checkpoint share a supported transaction, combine their writes atomically instead. A recovery audit failure must not mask the original error.

## 12. What is the role of the immutable raw landing layer?

I would avoid tightly coupling source extraction with target transformation.

Instead of:

[data-warehouse-diagram:incremental-immutable-raw]

A durable landing boundary separates extraction from repeatable downstream work.

An immutable raw layer provides:

- Replayability.
- Historical auditing.
- Failure recovery without rereading the source.
- Independent transformation retries.
- Reprocessing after business logic changes.
- Schema evolution support.
- Forensic investigation.
- Disaster recovery.

#### Example batch manifest

```json
{
  "pipeline_id": "customers",
  "batch_id": "customers_20261208_100000",
  "lower_watermark": "2026-12-08T09:00:00Z",
  "upper_watermark": "2026-12-08T10:00:00Z",
  "record_count": 125000,
  "file_count": 12,
  "schema_version": 3,
  "status": "COMPLETE"
}
```

The downstream pipeline reads only batches whose manifests indicate successful completion.

For object stores, the manifest can serve as the publication boundary rather than depending on directory renames or partially visible collections of files.

Raw retention must also respect encryption, access restrictions, privacy obligations, and deletion requirements.

## 13. How would you implement the framework using AWS?

For a large enterprise using AWS, I would consider the following architecture.

| Requirement       | AWS technology         |
| ----------------- | ---------------------- |
| Database CDC      | AWS DMS or Debezium    |
| Event streaming   | Amazon MSK             |
| Batch processing  | AWS Glue or EMR        |
| Raw storage       | Amazon S3              |
| Table format      | Apache Iceberg         |
| Data warehouse    | Amazon Redshift        |
| Metadata database | Amazon RDS or DynamoDB |
| Orchestration     | Airflow / Amazon MWAA  |
| Monitoring        | CloudWatch             |
| Alerting          | SNS                    |
| Secret management | Secrets Manager        |
| Encryption        | AWS KMS                |

The same conceptual framework can be implemented with BigQuery or Snowflake as the analytical target.

## 14. How do you optimize incremental load performance?

Incremental extraction is only one part of the performance optimization. Target writes can still be expensive.

### 14.1 Index source watermark columns

```sql
CREATE INDEX idx_orders_updated_at
ON orders(updated_at, order_id);
```

Without an appropriate index, extracting 10,000 changed records may still require scanning hundreds of millions of source records.

### 14.2 Use bounded extraction windows

Avoid continuously reading an unbounded source dataset.

```sql
WHERE updated_at > :lower_boundary
  AND updated_at <= :upper_boundary
```

Fixed boundaries make processing predictable and simplify recovery.

### 14.3 Parallelize extraction

For large tables, use non-overlapping key ranges or source partitions.

```text
Worker 1: IDs 1–1,000,000
Worker 2: IDs 1,000,001–2,000,000
Worker 3: IDs 2,000,001–3,000,000
Worker 4: IDs 3,000,001–4,000,000
```

Each worker applies the same incremental boundary.

If a globally consistent extraction is required, coordinate workers using a shared database snapshot or an equivalent source mechanism.

The global watermark advances only after all required partitions complete successfully.

[data-warehouse-diagram:incremental-parallel-boundary]

### 14.4 Use target partition pruning

Suppose an orders table contains five years of data, but only recent orders have changed.

A target merge that scans the entire five-year dataset could be expensive.

Where correctness permits, restrict the operation to affected target partitions.

```sql
MERGE INTO target.orders AS t
USING staging.orders AS s
ON t.order_id = s.order_id
AND t.order_date = s.order_date
...
```

However, this additional condition is safe only if the partition key is immutable or the framework correctly handles rows moving between partitions.

Otherwise, an update could accidentally create a duplicate record.

### 14.5 Batch small changes together

Running one merge for every individual event is inefficient.

Use micro-batches sized according to latency and throughput requirements.

| Batch interval | Runs per day |
| -------------- | ------------ |
| 1 minute       | 1,440        |
| 5 minutes      | 288          |
| 15 minutes     | 96           |
| 30 minutes     | 48           |
| 1 hour         | 24           |

Smaller batches improve freshness but can increase orchestration overhead, warehouse startup costs, commit contention, and small-file creation.

### 14.6 Compact lakehouse files

Frequent incremental writes to Iceberg can create:

- Small data files.
- Delete files.
- Additional metadata.
- More table snapshots.

Schedule appropriate compaction, snapshot expiration, manifest maintenance, and orphan-file cleanup.

Retention settings must accommodate recovery, active writers, and historical reporting requirements.

### 14.7 Choose an appropriate target loading strategy

| Data pattern                     | Loading strategy    |
| -------------------------------- | ------------------- |
| Immutable transaction events     | Deduplicated append |
| Mutable customer records         | Version-aware MERGE |
| Complete daily partition refresh | Partition overwrite |
| Small reference tables           | Full replacement    |
| Historical dimensions            | SCD Type 2          |
| High-frequency CDC               | Micro-batch merge   |

## 15. How do you handle historical backfills?

Historical backfills should be supported independently of regular incremental processing.

Suppose the regular pipeline has processed through December 8, but the business discovers incorrect records from November 1 through November 15.

The backfill execution should specify:

```json
{
  "pipeline_id": "orders",
  "mode": "BACKFILL",
  "start_date": "2026-11-01",
  "end_date_exclusive": "2026-11-16",
  "update_checkpoint": false
}
```

The backfill should not reset or advance the regular production watermark. The example uses an exclusive November 16 end boundary to include all of November 15.

[data-warehouse-diagram:incremental-backfill-isolation]

#### Production considerations

- Prevent historical data from overwriting newer current-state records.
- Reuse the same deduplication and validation logic.
- Isolate backfill compute from regular SLA-sensitive processing.
- Coordinate concurrent writes to overlapping partitions.
- Rebuild affected downstream aggregates.
- Record the backfill reason and affected date ranges.
- Preserve the distinction between historical corrections and newly observed changes.

If the source retains only current-state records, historical backfills cannot necessarily reconstruct previous versions. Historical source snapshots or retained CDC events may be required.

## 16. How would you monitor the incremental loading framework?

I would maintain a centralized operational dashboard.

The following is an illustrative dashboard for an hourly ingestion pipeline.

#### Illustrative customer-ingestion snapshot

| Metric | Example value |
| --- | --- |
| Records extracted | 125,000 |
| Processing duration | 4 minutes 32 seconds |
| Duplicate deliveries removed | 1,500 |
| Reported freshness lag | 3 minutes 12 seconds |
| Committed extraction boundary | 10:00:00 |

| Processing outcome | Count |
| --- | --- |
| Inserted | 35,000 |
| Updated | 85,000 |
| Deleted | 3,000 |
| Duplicates | 1,500 |
| Quarantined | 500 |

The mutually exclusive illustrative outcomes sum to 125,000. Quarantine requires durable recovery and a dataset-specific completeness policy; these metrics alone do not establish that a critical batch may advance its watermark.

#### Important monitoring metrics

| Metric                     | Why it matters                          |
| -------------------------- | --------------------------------------- |
| Records extracted          | Detect unexpected source volume changes |
| Records inserted           | Measure new entity growth               |
| Records updated            | Track change volume                     |
| Records deleted            | Detect unusual deletion activity        |
| Duplicate records          | Monitor replay and delivery duplication |
| Rejected records           | Detect schema and data quality issues   |
| Watermark lag              | Measure processing backlog              |
| Source replication lag     | Detect source-side delays               |
| Extraction duration        | Identify source performance degradation |
| Target merge duration      | Identify target performance issues      |
| Retry count                | Detect operational instability          |
| Last successful execution  | Detect freshness SLA violations         |
| Reconciliation difference  | Detect silent inconsistencies           |
| CDC log retention headroom | Prevent unrecoverable log gaps          |

Rejected records must not be silently discarded.

For critical financial tables, I would generally fail the batch if a required record cannot be processed. For less critical datasets, quarantining records may be acceptable if they are durably retained, monitored, and eventually corrected.

## 17. Incremental load capacity estimation

| Assumption or result | Value |
| --- | --- |
| Source table | 100 million rows |
| Changed records per day | 1%, or 1 million rows |
| Average row size | 1 KB, decimal |
| Daily full extraction | 100 GB |
| Daily changed-row extraction | 1 GB |
| Modeled daily reduction | 99% |
| Modeled data movement avoided over 30 days | 2.97 TB |

Assumes one full extraction per day versus extracting each changed row once daily, with uncompressed decimal units. Source scanning, CDC envelopes, repeated changes and target processing can produce different actual cost savings.

## 18. Common mistakes in incremental loading

| Mistake                                             | Consequence                               | Solution                         |
| --------------------------------------------------- | ----------------------------------------- | -------------------------------- |
| Using pipeline execution time as watermark          | Missing source records                    | Persist reliable source boundary |
| Updating watermark before target commit             | Permanent data loss                       | Commit checkpoint after data     |
| Using only timestamps for paginated extraction      | Missing records with identical timestamps | Composite cursor                 |
| Assuming sequence allocation equals commit order    | Missing late-committed rows               | Commit-aware change tracking     |
| Ignoring hard deletes                               | Stale target records                      | CDC or delete reconciliation     |
| Using append for mutable entities                   | Duplicate records                         | Idempotent MERGE                 |
| Ignoring source versions                            | Older events overwrite newer records      | Version comparison               |
| Physically deleting version information             | Deleted records resurrected               | Retain tombstones                |
| Running overlapping pipeline instances              | Checkpoint races                          | Locks and concurrency control    |
| No immutable raw layer                              | Expensive or impossible recovery          | Durable staging                  |
| No reconciliation                                   | Silent data corruption                    | Periodic consistency checks      |
| Keeping only latest CDC event for historical tables | Lost historical changes                   | Preserve individual events       |
| Inferring deletes from incremental batches          | Accidental mass deletion                  | Compare complete snapshots       |
| Resetting watermark during backfill                 | Reprocessing or skipped data              | Independent backfill state       |
| Assuming CDC alone guarantees exactly-once          | Duplicate target changes                  | End-to-end idempotency           |
| Insufficient log retention                          | Unrecoverable change gaps                 | Retention monitoring             |

## 19. How would you test the framework before production?

I would perform failure-injection testing in addition to standard functional testing.

| Test case                                  | Expected behavior                                  |
| ------------------------------------------ | -------------------------------------------------- |
| Same batch executed twice                  | Identical final target state                       |
| Multiple records with identical timestamps | All records processed                              |
| Older event arrives after newer event      | Older event ignored for current state              |
| Late transaction commits behind watermark  | Recovered within supported lookback or through CDC |
| Delete followed by replayed older update   | Deleted record remains deleted                     |
| Pipeline killed during extraction          | No incomplete batch published                      |
| Pipeline killed after target commit        | Safe retry without duplicate effects               |
| Checkpoint database unavailable            | No unsafe checkpoint advancement                   |
| Concurrent pipeline execution              | One writer rejected or safely coordinated          |
| Source schema adds a nullable column       | Compatible evolution handled                       |
| Source schema changes incompatibly         | Controlled failure or quarantine                   |
| Historical backfill overlaps live pipeline | No incorrect current-state overwrite               |
| Source transaction log expires             | Gap detected and recovery initiated                |
| Empty incremental batch                    | Successful no-op and safe boundary handling        |
| Source primary key changes                 | Old and new identities handled correctly           |

The most important test is deliberately terminating the pipeline **after the target commit but before checkpoint persistence**, and then verifying that restarting the pipeline does not cause duplication or incorrect aggregates.

## 20. Final interview-ready answer

If I were answering this question in a Senior Data Engineer or Lead Data Engineer interview, I would summarize my approach as follows:

> I would design a metadata-driven incremental ingestion framework supporting full loads, watermark-based incremental loads, and log-based CDC.
>
> For each source table, I would maintain configuration containing the primary keys, extraction strategy, watermark columns, target table, deletion strategy, and processing frequency.
>
> For watermark-based ingestion, I would read the last successfully committed watermark, establish a bounded upper extraction boundary, and extract the corresponding incremental dataset. I would use composite watermarks to handle identical timestamps and configurable lookback windows to recover bounded late-arriving changes.
>
> For systems requiring stronger completeness guarantees, intermediate change history, and hard-delete processing, I would prefer log-based CDC.
>
> I would first land extracted data in an immutable raw storage layer so that downstream failures could be recovered without repeatedly querying the source.
>
> Before loading the target, I would validate and deduplicate the incoming records. For current-state tables, I would use version-aware MERGE operations to prevent duplicates and stale updates. For historical dimensions, I would preserve individual changes and implement the appropriate SCD strategy.
>
> I would maintain deletion tombstones to prevent out-of-order events from recreating deleted records.
>
> The checkpoint would advance only after successful target processing. Where possible, I would commit the target changes and checkpoint atomically. Otherwise, I would use durable batch identifiers, commit metadata, idempotent writes, and safe retries to achieve effectively-once processing.
>
> Finally, I would implement centralized audit logs, data quality checks, source-to-target reconciliation, concurrency control, monitoring, alerting, and independent historical backfill capabilities.

The key production design principle is:

[data-warehouse-diagram:incremental-reliability-conditions]

**A watermark alone does not guarantee correctness.** A reliable incremental loading framework must account for source transaction visibility, event ordering, deletes, duplicate deliveries, partial failures, and recovery throughout the entire data pipeline.
