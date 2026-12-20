# How would you implement an incremental CDC pipeline using Streams, Tasks, and MERGE?

An incremental **Change Data Capture (CDC)** pipeline processes only the records that have been inserted, updated, or deleted since the previous successful execution, instead of reprocessing the entire source table.

Streams, Tasks and MERGE are the three core components; transactions and stored procedures supply the supporting correctness and orchestration mechanisms.

| Component         | Responsibility                                                    |
| ----------------- | ----------------------------------------------------------------- |
| Streams           | Capture incremental changes from source tables                    |
| Tasks             | Automatically schedule or trigger CDC processing                  |
| MERGE             | Apply inserts, updates, and deletes to target tables              |
| Transactions      | Ensure atomic processing and consistent stream offset advancement |
| Stored procedures | Implement complex transformations, validation, and error handling |

Together, these components enable incremental, near-real-time data pipelines without requiring an external orchestration platform for every transformation.

## 1. Overall CDC pipeline architecture

[data-warehouse-diagram:sf-cdc-architecture]

Use separate streams for independent target consumers, or update both targets in one coordinated transaction. Examples are independent/phase-based teaching scenarios, not one deployment script. Manual MERGE and task examples are alternatives; do not schedule competing consumers on the same stream. Select the intended database/schema, create dependencies and grant the task/procedure owner only required access. SQL containing ON ... or omitted INSERT columns is a conceptual fragment.

For example, consider a financial services organization maintaining 100 million customer records.

Every day:

- 50,000 new customers are added.
- 100,000 existing customers are updated.
- 10,000 customers are deleted.

Instead of processing all 100 million records every day, the pipeline processes the incremental changes associated with these operations.

This can reduce work compared with full reloads, but incremental source consumption does not guarantee target pruning or a fixed runtime. The 160,000 listed daily operations are 0.16% of 100 million source rows; actual net change records, rewrites and query work can differ.

## 2. How would you capture source table changes?

### Step 1: Create the source table

```sql
CREATE TABLE raw_customers (
    customer_id NUMBER NOT NULL,
    customer_name VARCHAR,
    city VARCHAR,
    email VARCHAR,
    updated_at TIMESTAMP_NTZ,
    PRIMARY KEY (customer_id)
);
```

Assume this table receives data from an operational database through Kafka, Debezium, Snowpipe Streaming, or another ingestion pipeline.

Here raw_customers is a current-state table with exactly one row per immutable customer key, not an append-only event log. Upstream ingestion must apply ordered source changes correctly. Include tenant/source scope in keys when IDs are not global, and validate source/target uniqueness before committing consumption.

**Important:** Primary key constraints on standard Snowflake tables are generally informational rather than enforced. The ingestion pipeline must maintain this uniqueness invariant.

### Step 2: Create a standard stream

```sql
CREATE STREAM customer_stream
ON TABLE raw_customers
APPEND_ONLY = FALSE;
```

A standard stream captures the net effect of:

- INSERT operations.
- UPDATE operations.
- DELETE operations.
- Table truncations.

The stream maintains an offset representing the last consumed transactional version of the source table. It does not maintain a separate physical copy of all changed records.

When a consuming transaction commits successfully, the stream advances to the transaction's starting point in the source history.

### Step 3: Generate source changes

```sql
INSERT INTO raw_customers
VALUES
    (101, 'Rahul', 'Delhi',
     'rahul@example.com', CURRENT_TIMESTAMP()),

    (102, 'Aman', 'Mumbai',
     'aman@example.com', CURRENT_TIMESTAMP()),

    (103, 'Neha', 'Pune',
     'neha@example.com', CURRENT_TIMESTAMP());
```

Query the stream:

```sql
SELECT
    customer_id,
    customer_name,
    city,
    METADATA$ACTION,
    METADATA$ISUPDATE,
    METADATA$ROW_ID
FROM customer_stream;
```

Expected output:

| Customer ID | Name  | City   | ACTION | ISUPDATE |
| ----------- | ----- | ------ | ------ | -------- |
| 101         | Rahul | Delhi  | INSERT | FALSE    |
| 102         | Aman  | Mumbai | INSERT | FALSE    |
| 103         | Neha  | Pune   | INSERT | FALSE    |

Snowflake exposes three important metadata columns.

| Metadata column     | Description                                   |
| ------------------- | --------------------------------------------- |
| `METADATA$ACTION`   | INSERT or DELETE                              |
| `METADATA$ISUPDATE` | Identifies records associated with updates    |
| `METADATA$ROW_ID`   | Internal identifier for tracking a source row |

Simply executing a SELECT statement against a stream does not consume the changes or advance its offset.

## 3. How would you process inserts, updates, and deletes?

### 3.1 Understanding UPDATE representation

Assume the initial records have been loaded into the Type 1 target and consumed by a successful transaction. A simple walkthrough runs the initial MERGE after the first three inserts, then applies the later changes and runs it again. For an existing source, design a consistent bootstrap boundary (for example, an appropriate SHOW_INITIAL_ROWS strategy) rather than independently snapshotting and advancing offsets.

Now execute:

```sql
UPDATE raw_customers
SET city = 'Bangalore',
    updated_at = CURRENT_TIMESTAMP()
WHERE customer_id = 101;
```

The stream exposes the update using two records.

[data-warehouse-diagram:sf-cdc-update-pair]

The DELETE record represents the previous state, while the INSERT record represents the new state.

For a genuine deletion:

```sql
DELETE FROM raw_customers
WHERE customer_id = 103;
```

For a new customer:

```sql
INSERT INTO raw_customers
VALUES (
    104,
    'Priya',
    'Hyderabad',
    'priya@example.com',
    CURRENT_TIMESTAMP()
);
```

The resulting stream contains:

| ID  | City      | ACTION | ISUPDATE | Interpretation      |
| --- | --------- | ------ | -------- | ------------------- |
| 101 | Delhi     | DELETE | TRUE     | Update before-image |
| 101 | Bangalore | INSERT | TRUE     | Update after-image  |
| 103 | Pune      | DELETE | FALSE    | Actual deletion     |
| 104 | Hyderabad | INSERT | FALSE    | Actual insertion    |

For a current-state target, the usual processing logic is:

| Stream action | ISUPDATE | Target operation    |
| ------------- | -------- | ------------------- |
| INSERT        | FALSE    | Upsert              |
| INSERT        | TRUE     | Upsert              |
| DELETE        | FALSE    | Delete              |
| DELETE        | TRUE     | Ignore before-image |

Ignoring update before-images is appropriate here because the business key is immutable.

### 3.2 Important limitation: Streams capture net changes

A standard stream is not equivalent to an immutable database transaction log.

Suppose a customer undergoes these changes between two stream consumptions:

[data-warehouse-diagram:sf-cdc-net-path]

The stream may expose only the difference between Delhi and Bangalore, rather than every intermediate update.

Similarly, if a newly inserted row is deleted before the next consumption, that row may not appear in the stream at all.

This distinction becomes particularly important when implementing financial audit trails or SCD Type 2 history.

## 4. Implementing incremental CDC using MERGE

### Step 1: Create the target table

```sql
CREATE TABLE dim_customers (
    customer_id NUMBER NOT NULL,
    customer_name VARCHAR,
    city VARCHAR,
    email VARCHAR,
    updated_at TIMESTAMP_NTZ,
    PRIMARY KEY (customer_id)
);
```

This table contains the latest state of each customer.

### Step 2: Implement MERGE

```sql
MERGE INTO dim_customers AS target

USING (
    SELECT
        customer_id,
        customer_name,
        city,
        email,
        updated_at,
        METADATA$ACTION AS action,
        METADATA$ISUPDATE AS is_update

    FROM customer_stream

    WHERE METADATA$ACTION = 'INSERT'
       OR (
           METADATA$ACTION = 'DELETE'
           AND METADATA$ISUPDATE = FALSE
       )

    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY
            CASE
                WHEN METADATA$ACTION = 'INSERT'
                THEN 1 ELSE 0
            END DESC,
            updated_at DESC NULLS LAST
    ) = 1

) AS source

ON target.customer_id = source.customer_id

WHEN MATCHED
     AND source.action = 'DELETE'
THEN DELETE

WHEN MATCHED
     AND source.action = 'INSERT'
THEN UPDATE SET
    target.customer_name = source.customer_name,
    target.city = source.city,
    target.email = source.email,
    target.updated_at = source.updated_at

WHEN NOT MATCHED
     AND source.action = 'INSERT'
THEN INSERT (
    customer_id,
    customer_name,
    city,
    email,
    updated_at
)
VALUES (
    source.customer_id,
    source.customer_name,
    source.city,
    source.email,
    source.updated_at
);
```

### How does this MERGE work?

Assume the target initially contains:

| Customer ID | Name  | City   |
| ----------- | ----- | ------ |
| 101         | Rahul | Delhi  |
| 102         | Aman  | Mumbai |
| 103         | Neha  | Pune   |

The incremental batch performs the following operations:

[data-warehouse-diagram:sf-cdc-type1-result]

Final target table:

| Customer ID | Name  | City      |
| ----------- | ----- | --------- |
| 101         | Rahul | Bangalore |
| 102         | Aman  | Mumbai    |
| 104         | Priya | Hyderabad |

Once the MERGE transaction commits, its stream consumption is committed as well.

Preferring the surviving INSERT handles delete/reinsert in this validated current-state model. It is not an ordering algorithm for an arbitrary CDC event log. Validate key uniqueness and conflicting stream/source records before ROW_NUMBER hides them. METADATA$ROW_ID is row identity, not source causality; ERROR_ON_NONDETERMINISTIC_MERGE cannot detect duplicates already discarded by ranking.

## 5. How would you automate CDC processing using Snowflake Tasks?

Instead of executing the MERGE manually, create a task that automatically processes the stream.

### Step 1: Create a dedicated warehouse

```sql
CREATE WAREHOUSE cdc_wh
WITH
    WAREHOUSE_SIZE = 'XSMALL'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

A dedicated CDC warehouse provides workload isolation from reporting, dashboard, and analytical workloads.

### Step 2: Create a triggered task

```sql
CREATE TASK customer_cdc_task
    WAREHOUSE = cdc_wh
    SUSPEND_TASK_AFTER_NUM_FAILURES = 5
    ERROR_ON_NONDETERMINISTIC_MERGE = TRUE
    WHEN SYSTEM$STREAM_HAS_DATA('customer_stream')
AS
MERGE INTO dim_customers t
USING (
    SELECT
        customer_id,
        customer_name,
        city,
        email,
        updated_at,
        METADATA$ACTION AS action
    FROM customer_stream
    WHERE METADATA$ACTION = 'INSERT'
       OR METADATA$ISUPDATE = FALSE

    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY
            IFF(METADATA$ACTION = 'INSERT', 1, 0) DESC,
            updated_at DESC NULLS LAST
    ) = 1
) s

ON t.customer_id = s.customer_id

WHEN MATCHED AND s.action = 'DELETE'
THEN DELETE

WHEN MATCHED AND s.action = 'INSERT'
THEN UPDATE SET
    t.customer_name = s.customer_name,
    t.city = s.city,
    t.email = s.email,
    t.updated_at = s.updated_at

WHEN NOT MATCHED AND s.action = 'INSERT'
THEN INSERT (
    customer_id, customer_name,
    city, email, updated_at
)
VALUES (
    s.customer_id, s.customer_name,
    s.city, s.email, s.updated_at
);
```

### Step 3: Resume the task

Newly created tasks are suspended by default.

```sql
ALTER TASK customer_cdc_task RESUME;
```

Snowflake now automatically executes the task when its stream condition indicates available changes.

### Step 4: Understand the execution lifecycle

[data-warehouse-diagram:sf-cdc-trigger]

1. Source table receives inserts, updates, or deletes.
2. Change tracking makes the incremental records available through the stream.
3. `SYSTEM$STREAM_HAS_DATA` evaluates the stream condition.
4. Snowflake starts the task when the condition is satisfied.
5. MERGE applies the changes to the target.
6. The transaction commits and advances the stream offset.
7. Snowflake checks for additional changes.

`SYSTEM$STREAM_HAS_DATA` can occasionally return true even when querying the stream produces no records. Therefore, the processing logic should safely handle empty batches.

### Scheduled task vs triggered task

Alternatively, a task can run every five minutes by including:

```sql
SCHEDULE = '5 MINUTE'
WHEN SYSTEM$STREAM_HAS_DATA('customer_stream')
```

| Feature             | Scheduled task                | Triggered task                                    |
| ------------------- | ----------------------------- | ------------------------------------------------- |
| Execution           | Fixed intervals               | Based on stream condition                         |
| Latency             | Depends on schedule           | Generally lower                                   |
| Batch size          | Usually more predictable      | Depends on arrival patterns                       |
| Empty executions    | Can skip using WHEN           | Primarily event-driven                            |
| Suitable for        | Periodic batch processing     | Near-real-time CDC                                |
| Cost considerations | Predictable execution windows | Frequent executions may increase compute overhead |

I would choose triggered tasks for operational data requiring low latency and scheduled tasks where predictable micro-batching and cost efficiency are more important.

## 6. How would you deduplicate source changes?

Deduplication is one of the most important aspects of CDC pipeline design.

Duplicates can originate from Kafka retries, connector restarts, upstream application retries, overlapping batch loads, historical reprocessing, or multiple updates to the same business key.

### 6.1 Why is deduplication necessary before MERGE?

Consider this target:

| Customer ID | City  |
| ----------- | ----- |
| 101         | Delhi |

And the incoming CDC batch:

| Customer ID | City      | Source sequence |
| ----------- | --------- | --------------- |
| 101         | Mumbai    | 1001            |
| 101         | Pune      | 1002            |
| 101         | Bangalore | 1003            |

If all three rows are passed directly into MERGE, multiple source records attempt to modify the same target record.

Snowflake may reject the MERGE as nondeterministic. Additionally, if the target does not contain the matching key, duplicate source rows can produce multiple inserts.

Consequently, `ERROR_ON_NONDETERMINISTIC_MERGE = TRUE` is useful but does not replace deduplication or uniqueness checks.

### 6.2 Deduplicate using ROW_NUMBER()

For an append-only CDC event table, select the latest event for each business key.

```sql
SELECT *
FROM raw_customer_events

QUALIFY ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY source_sequence DESC NULLS LAST, event_id DESC
) = 1;
```

[data-warehouse-diagram:sf-cdc-latest-key]

This is appropriate for SCD Type 1 because only the latest customer state is required.

However, for SCD Type 2, discarding the Mumbai and Pune events would lose historical information if they represent genuine business changes.

### 6.3 Choosing a reliable ordering column

| Ordering mechanism          | Reliability considerations                                          |
| --------------------------- | ------------------------------------------------------------------- |
| Application `updated_at`    | Clock differences and timestamp collisions                          |
| Ingestion timestamp         | Does not necessarily represent source ordering                      |
| Kafka partition and offset  | Reliable ordering within the same partition                         |
| PostgreSQL WAL/LSN          | Source log position; may require additional event-order information |
| MySQL binlog position       | Source ordering when combined with relevant log identifiers         |
| Application version number  | Reliable when strictly increasing per business key                  |
| Source transaction sequence | Strong choice when it establishes deterministic event order         |

For a Debezium and Kafka architecture, I would preserve the source log coordinates, transaction metadata, Kafka partition and offset, and an event identifier.

I would also partition Kafka messages by the business key where appropriate, so changes for the same customer retain their partition-level ordering.

**Do not use METADATA$ROW_ID as a source event sequence number.** It identifies a tracked row, not the chronological order of its changes.

### 6.4 Event deduplication vs business-key deduplication

These are two different requirements.

| Deduplication type         | Purpose                                           |
| -------------------------- | ------------------------------------------------- |
| Event deduplication        | Remove repeated delivery of the same source event |
| Business-key deduplication | Retain only the desired state per business entity |

Event deduplication:

```sql
SELECT *
FROM raw_customer_events

QUALIFY ROW_NUMBER() OVER (
    PARTITION BY event_id
    ORDER BY ingested_at DESC
) = 1;
```

Business-key deduplication:

```sql
SELECT *
FROM deduplicated_events

QUALIFY ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY source_sequence DESC NULLS LAST, event_id DESC
) = 1;
```

For an SCD Type 1 pipeline, both may be appropriate.

[data-warehouse-diagram:sf-cdc-dedup-types]

For a complete historical CDC pipeline, remove duplicate events but retain distinct business changes.

If payloads conflict under the same event identity or authoritative per-key sequence, reject/quarantine them before selecting winners. Ordering fields and complete business keys must be non-null and comparable. Stable event IDs can break ties among already validated equivalent events; they do not establish business causality. Preserve rejected records and audit evidence in the consuming transaction so advancing the stream does not silently lose them.

## 7. How do you ensure idempotent processing?

Idempotency means processing the same logical input multiple times produces the same final target state.

For example:

[data-warehouse-diagram:sf-cdc-idempotent]

The target should not contain duplicate records or incorrectly applied changes.

### 7.1 Use business-key-based MERGE

```sql
MERGE INTO dim_customers t
USING customer_changes s

ON t.customer_id = s.customer_id

WHEN MATCHED THEN
    UPDATE SET t.city = s.city

WHEN NOT MATCHED THEN
    INSERT (customer_id, city)
    VALUES (s.customer_id, s.city);
```

Unlike blindly inserting every incoming row, MERGE identifies existing records before deciding whether to insert or update.

However, this guarantees idempotent final values only under suitable source uniqueness and ordering assumptions.

MERGE alone does not guarantee protection against out-of-order events, duplicate target keys, or non-idempotent expressions.

For example:

```text
UPDATE SET t.balance = t.balance + s.amount
```

Replaying this event could increase the balance twice. Financial transaction pipelines require event-level deduplication or an applied-event ledger for such operations.

### 7.2 Protect against out-of-order events

Consider a target with the following state:

| Customer ID | City      | Last sequence |
| ----------- | --------- | ------------- |
| 101         | Bangalore | 1003          |

A delayed event arrives:

| Customer ID | City   | Source sequence |
| ----------- | ------ | --------------- |
| 101         | Mumbai | 1001            |

A conventional MERGE might overwrite Bangalore with Mumbai, incorrectly reverting the customer's state.

Prevent this by maintaining the last processed source sequence.

```text
WHEN MATCHED
     AND s.source_sequence > t.last_source_sequence
THEN UPDATE SET
    t.city = s.city,
    t.last_source_sequence = s.source_sequence
```

[data-warehouse-diagram:sf-cdc-version-guard]

### 7.3 Use soft deletes to prevent record resurrection

Hard deletes introduce an additional problem in event-based pipelines.

Suppose customer 101 is deleted by event 1005. Later, an old insert event 1002 is replayed.

Because the target record no longer exists, MERGE might insert the obsolete record again.

A solution is to retain a deletion marker and the last source sequence.

```sql
CREATE TABLE customer_state (
    customer_id NUMBER NOT NULL,
    customer_name VARCHAR,
    city VARCHAR,
    is_deleted BOOLEAN DEFAULT FALSE,
    last_source_sequence NUMBER,
    PRIMARY KEY (customer_id)
);
```

When processing a delete:

```text
UPDATE SET
    t.is_deleted = TRUE,
    t.last_source_sequence = s.source_sequence
```

For a newer insert or update:

```text
UPDATE SET
    t.customer_name = s.customer_name,
    t.city = s.city,
    t.is_deleted = FALSE,
    t.last_source_sequence = s.source_sequence
```

The tombstone remembers version 1005 so a guarded writer can reject an old 1002 event. Every update/delete/reinsert branch, including insertion of a missing tombstone, must use the valid source-version contract. The snippets are branch fragments rather than a complete version-aware MERGE; a separate version ledger is another option.

[data-warehouse-diagram:sf-cdc-tombstone]

For analytics, expose active customers through a view:

```sql
CREATE VIEW active_customers AS
SELECT *
FROM customer_state
WHERE is_deleted = FALSE;
```

If regulations or data retention requirements demand physical deletion, maintain the required sequence or tombstone information separately, provided that doing so is permitted.

### 7.4 Use atomic stream consumption

The key Snowflake-native guarantee is committing required target effects with stream consumption. Filtered-out rows can still be passed by the committed consumption boundary, so keep required rejects and audit evidence in the same transaction. Use one consistent session/procedure transaction scope and wait for all required actions.

[data-warehouse-diagram:sf-cdc-transaction]

```text
BEGIN TRANSACTION;

-- Consume stream and update target.

MERGE INTO target_table
USING source_stream
ON ...

COMMIT;
```

If the transaction is rolled back, its target modifications are undone, and its stream position is preserved.

### 7.5 Maintain a CDC audit table

```sql
CREATE TABLE cdc_audit_log (
    batch_id VARCHAR,
    pipeline_name VARCHAR,
    batch_started_at TIMESTAMP_LTZ,
    batch_completed_at TIMESTAMP_LTZ,
    records_processed NUMBER,
    records_inserted NUMBER,
    records_updated NUMBER,
    records_deleted NUMBER,
    status VARCHAR,
    error_message VARCHAR
);
```

This helps with operational auditing, reconciliation, troubleshooting, monitoring, and historical reprocessing.

Successful batch audit records should generally be committed together with target changes. Failure audit records must be written after rollback or through an independent logging mechanism if they need to survive the failed transaction.

## 8. What happens if a task fails before committing a transaction?

Snowflake Streams provide transactional consumption semantics.

Suppose the current stream offset is at version V10, and the source table has reached version V15.

The task begins processing changes between these versions.

### Stream offset and transaction recovery

A successful commit publishes target changes and stream progress together. Rollback leaves both uncommitted.

The next execution can reprocess the unconsumed changes, including any additional source changes committed before the new transaction begins.

### Scenario 1: Task completes successfully

[data-warehouse-diagram:sf-cdc-commit]

Both the target changes and stream consumption become permanent.

### Scenario 2: Task fails before COMMIT

[data-warehouse-diagram:sf-cdc-rollback]

The uncommitted target changes are rolled back, and the stream remains available for another attempt.

If the source has reached V18 before retrying, the next execution may process the net changes between V10 and V18 rather than exactly the original V10–V15 batch.

This is because the retry starts a new transaction with a new upper boundary.

### Scenario 3: Task fails after an earlier statement committed

Consider this incorrectly designed multi-statement process:

```text
-- Transaction 1
INSERT INTO staging_table
SELECT * FROM customer_stream;

-- Transaction 2
MERGE INTO target_table
USING staging_table
ON ...;
```

With autocommit enabled, the first INSERT can commit independently and advance the stream offset before MERGE runs.

If MERGE fails, reading the stream again will not recover that already consumed batch.

The records may be recoverable from staging only if it is durable and its batch identity/status supports recovery. Re-reading a now-advanced stream cannot reconstruct that staging batch by itself.

[data-warehouse-diagram:sf-cdc-autocommit-gap]

### Correct approach

```text
BEGIN TRANSACTION;

INSERT INTO staging_table
SELECT * FROM customer_stream;

MERGE INTO target_table
USING staging_table
ON ...;

INSERT INTO cdc_audit_log (...);

COMMIT;
```

Create staging beforehand, use explicit columns and scope every staging read/write to the intended batch. The skeleton must not MERGE unrelated rows from prior batches. Avoid implicit-commit DDL/CTAS inside the atomic DML transaction; the transaction must begin/end within a valid procedure/caller scope. Persist a success audit in the same commit and failure evidence only after rollback or through an independent mechanism.

Also, a failed statement inside an explicit transaction does not necessarily roll back all previous successful statements. Your stored procedure must handle exceptions and explicitly roll back the transaction.

### Scenario 4: COMMIT succeeds, but the application receives an error

This is an ambiguous acknowledgement problem.

The target changes may already be committed even though the caller believes the task failed.

If the pipeline retries using the same stream, previously committed changes are no longer pending. For externally replayed events, the sequence checks and event deduplication mechanisms provide additional protection.

### Does this provide exactly-once processing?

| Scope                                              | Guarantee                                |
| -------------------------------------------------- | ---------------------------------------- |
| Stream consumption and transactional target writes | Atomic                                   |
| Retry before commit                                | Safe rollback and reprocessing           |
| Duplicate events originating upstream              | Requires deduplication                   |
| Out-of-order source events                         | Requires sequence validation             |
| External API calls or notifications                | Requires separate idempotency mechanisms |
| End-to-end database-to-Snowflake CDC               | Depends on the complete architecture     |

I would describe this as **exactly-once transactional consumption within the Snowflake boundary**, not unconditional end-to-end exactly-once delivery.

## 9. How would you implement SCD Type 2 using Streams and Tasks?

Slowly Changing Dimension Type 2 preserves historical versions of dimension records instead of overwriting previous values.

This is particularly useful in financial services, insurance, banking, retail, and customer analytics, where historical reporting must reflect the state of an entity at a particular point in time.

### 9.1 SCD Type 1 vs SCD Type 2

Suppose Rahul changes his city from Delhi to Mumbai and then Bangalore.

[data-warehouse-diagram:sf-cdc-type1-type2]

SCD Type 2 requires closing the previous version and inserting a new version whenever a tracked attribute changes.

### 9.2 Create the SCD Type 2 dimension

```sql
CREATE TABLE dim_customers_scd2 (
    customer_sk NUMBER AUTOINCREMENT,
    customer_id NUMBER NOT NULL,
    customer_name VARCHAR,
    city VARCHAR,
    email VARCHAR,

    valid_from TIMESTAMP_LTZ NOT NULL,
    valid_to TIMESTAMP_LTZ,
    is_current BOOLEAN NOT NULL,

    PRIMARY KEY (customer_sk)
);
```

### Purpose of each column

| Column        | Purpose                                        |
| ------------- | ---------------------------------------------- |
| `customer_sk` | Surrogate key identifying a historical version |
| `customer_id` | Business key identifying the customer          |
| `valid_from`  | Beginning of the version's validity            |
| `valid_to`    | End of the version's validity                  |
| `is_current`  | Identifies the active version                  |

I would use half-open validity intervals:

```text
[valid_from, valid_to)
```

This ensures that one version ends exactly when the next version begins, without overlapping validity periods.

### 9.3 Create a separate stream

```sql
CREATE STREAM customer_scd2_stream
ON TABLE raw_customers
APPEND_ONLY = FALSE
SHOW_INITIAL_ROWS = TRUE;
```

`SHOW_INITIAL_ROWS = TRUE` allows the initial consumption to include the existing source rows, which is useful when bootstrapping a new dimension.

A separate stream is required because the Type 1 and Type 2 pipelines are independent consumers.

If both tasks consume the same stream independently, the first successful consumer can advance its offset before the second consumer receives those changes.

### 9.4 Understand the SCD Type 2 processing algorithm

| Incoming change     | Existing active record    | Action                                    |
| ------------------- | ------------------------- | ----------------------------------------- |
| New customer        | No                        | Insert new active version                 |
| Updated customer    | Yes, attributes changed   | Expire old version and insert new version |
| Updated customer    | Yes, attributes unchanged | Ignore                                    |
| Deleted customer    | Yes                       | Expire current version                    |
| Deleted customer    | No                        | Ignore                                    |
| Reinserted customer | No active version         | Insert new active version                 |

Unlike a conventional upsert, a changed customer requires two target modifications.

1. Close the existing version.
2. Insert the new version.

Both operations must succeed or fail together.

[data-warehouse-diagram:sf-cdc-scd-algorithm]

### 9.5 Implement a transactional SCD Type 2 stored procedure

The procedure reads the same stream change set twice within one explicit transaction; ordinary target-table reads can see that transaction's own prior changes. It assumes serialized dimension writers, at most one active target version per complete key and validated unique current source state. The reference omits production conflict/quarantine/audit handling; add those gates before advancing the stream. Owner-rights execution requires controlled EXECUTE/ownership privileges and fully qualified production objects.

[data-warehouse-diagram:sf-cdc-scd-procedure]

```sql
CREATE PROCEDURE process_customer_scd2()
RETURNS VARCHAR
LANGUAGE SQL
EXECUTE AS OWNER
AS
$$
DECLARE
    batch_ts TIMESTAMP_LTZ;
BEGIN

    BEGIN TRANSACTION;

    batch_ts := CURRENT_TIMESTAMP();

    -- Step 1:
    -- Close existing versions for changed or deleted customers.

    MERGE INTO dim_customers_scd2 t

    USING (
        SELECT
            customer_id,
            customer_name,
            city,
            email,
            METADATA$ACTION AS action

        FROM customer_scd2_stream

        WHERE METADATA$ACTION = 'INSERT'
           OR (
               METADATA$ACTION = 'DELETE'
               AND METADATA$ISUPDATE = FALSE
           )

        QUALIFY ROW_NUMBER() OVER (
            PARTITION BY customer_id
            ORDER BY
                IFF(METADATA$ACTION = 'INSERT', 1, 0) DESC,
                updated_at DESC NULLS LAST
        ) = 1
    ) s

    ON t.customer_id = s.customer_id
       AND t.is_current = TRUE

    WHEN MATCHED AND (
        s.action = 'DELETE'

        OR (
            s.action = 'INSERT'
            AND (
                t.customer_name IS DISTINCT FROM s.customer_name
                OR t.city IS DISTINCT FROM s.city
                OR t.email IS DISTINCT FROM s.email
            )
        )
    )

    THEN UPDATE SET
        t.valid_to = :batch_ts,
        t.is_current = FALSE;


    -- Step 2:
    -- Insert new versions for new or changed customers.

    INSERT INTO dim_customers_scd2 (
        customer_id,
        customer_name,
        city,
        email,
        valid_from,
        valid_to,
        is_current
    )

    SELECT
        s.customer_id,
        s.customer_name,
        s.city,
        s.email,
        :batch_ts,
        NULL,
        TRUE

    FROM (
        SELECT
            customer_id,
            customer_name,
            city,
            email

        FROM customer_scd2_stream

        WHERE METADATA$ACTION = 'INSERT'

        QUALIFY ROW_NUMBER() OVER (
            PARTITION BY customer_id
            ORDER BY updated_at DESC NULLS LAST
        ) = 1
    ) s

    WHERE NOT EXISTS (
        SELECT 1
        FROM dim_customers_scd2 t
        WHERE t.customer_id = s.customer_id
          AND t.is_current = TRUE
    );

    COMMIT;

    RETURN 'SCD Type 2 processing successful';

EXCEPTION
    WHEN OTHER THEN
        ROLLBACK;
        RAISE;

END;
$$;
```

### Why does this implementation work?

The first MERGE expires existing records only when tracked attributes change or an actual deletion occurs.

The second INSERT creates active versions for customers that no longer have an active record, including newly added customers.

If the customer's attributes have not changed, the existing version remains active, and the `NOT EXISTS` condition prevents an unnecessary historical version.

If the customer was deleted, there is no INSERT after-image, so the procedure does not create a replacement version.

Both operations are atomic, and the stream is consumed only when the transaction commits successfully.

### Why use IS DISTINCT FROM?

A conventional comparison such as:

```text
t.email <> s.email
```

does not reliably detect changes involving NULL values.

For example:

| Old value | New value | `<>`  | `IS DISTINCT FROM` |
| --------- | --------- | ----- | ------------------ |
| Delhi     | Mumbai    | TRUE  | TRUE               |
| Delhi     | Delhi     | FALSE | FALSE              |
| NULL      | Delhi     | NULL  | TRUE               |
| Delhi     | NULL      | NULL  | TRUE               |
| NULL      | NULL      | NULL  | FALSE              |

`IS DISTINCT FROM` provides NULL-safe change detection.

### 9.6 Create the SCD Type 2 task

```sql
CREATE TASK customer_scd2_task
    WAREHOUSE = cdc_wh
    SUSPEND_TASK_AFTER_NUM_FAILURES = 5
    ERROR_ON_NONDETERMINISTIC_MERGE = TRUE
    WHEN SYSTEM$STREAM_HAS_DATA('customer_scd2_stream')
AS
    CALL process_customer_scd2();
```

Enable the task:

```sql
ALTER TASK customer_scd2_task RESUME;
```

The Type 2 dimension is now automatically maintained as new changes become available.

## 10. SCD Type 2 — complete execution example

These changes occur in separate successful batches. Jan/Mar/Jun/Sep are illustrative processing-boundary labels, not values generated by running CURRENT_TIMESTAMP() repeatedly today. Surrogate key numbers are illustrative rather than guaranteed AUTOINCREMENT output.

### Batch 1: Customer is created

```sql
INSERT INTO raw_customers
VALUES (
    201,
    'Rahul',
    'Delhi',
    'rahul@example.com',
    CURRENT_TIMESTAMP()
);
```

Dimension:

| SK | ID  | City  | Valid from | Valid to | Current |
| -- | --- | ----- | ---------- | -------- | ------- |
| 1  | 201 | Delhi | Jan 1      | NULL     | TRUE    |

### Batch 2: Customer moves to Mumbai

```sql
UPDATE raw_customers
SET city = 'Mumbai',
    updated_at = CURRENT_TIMESTAMP()
WHERE customer_id = 201;
```

Dimension:

| SK | ID  | City   | Valid from | Valid to | Current |
| -- | --- | ------ | ---------- | -------- | ------- |
| 1  | 201 | Delhi  | Jan 1      | Mar 1    | FALSE   |
| 2  | 201 | Mumbai | Mar 1      | NULL     | TRUE    |

### Batch 3: Customer moves to Bangalore

```sql
UPDATE raw_customers
SET city = 'Bangalore',
    updated_at = CURRENT_TIMESTAMP()
WHERE customer_id = 201;
```

Dimension:

| SK | ID  | City      | Valid from | Valid to | Current |
| -- | --- | --------- | ---------- | -------- | ------- |
| 1  | 201 | Delhi     | Jan 1      | Mar 1    | FALSE   |
| 2  | 201 | Mumbai    | Mar 1      | Jun 1    | FALSE   |
| 3  | 201 | Bangalore | Jun 1      | NULL     | TRUE    |

### Batch 4: Customer is deleted

```sql
DELETE FROM raw_customers
WHERE customer_id = 201;
```

Final dimension:

| SK | ID  | City      | Valid from | Valid to | Current |
| -- | --- | --------- | ---------- | -------- | ------- |
| 1  | 201 | Delhi     | Jan 1      | Mar 1    | FALSE   |
| 2  | 201 | Mumbai    | Mar 1      | Jun 1    | FALSE   |
| 3  | 201 | Bangalore | Jun 1      | Sep 1    | FALSE   |

Historical records remain available, but the customer no longer has an active version.

### Customer history: point-in-time lookup

[data-warehouse-diagram:sf-cdc-history-lookup]

### Query the current customer state

```sql
SELECT *
FROM dim_customers_scd2
WHERE customer_id = 201
  AND is_current = TRUE;
```

### Query historical customer state

The :reporting_timestamp expression requires an appropriate bound parameter/Snowflake Scripting context; use the correct variable syntax for a worksheet or driver.

```sql
SELECT *
FROM dim_customers_scd2
WHERE customer_id = 201
  AND valid_from <= :reporting_timestamp
  AND (
      valid_to > :reporting_timestamp
      OR valid_to IS NULL
  );
```

### Join a fact table with the historical dimension

```sql
SELECT
    f.transaction_id,
    f.transaction_timestamp,
    f.amount,
    d.customer_sk,
    d.city

FROM fact_transactions f

JOIN dim_customers_scd2 d
    ON f.customer_id = d.customer_id

   AND f.transaction_timestamp >= d.valid_from

   AND (
       f.transaction_timestamp < d.valid_to
       OR d.valid_to IS NULL
   );
```

This allows transactions to be associated with the customer's historically appropriate dimension version.

For large data warehouses, I would normally resolve and store the relevant dimension surrogate key during fact ingestion to reduce repeated temporal range joins.

## 11. Can a standard Snowflake Stream capture complete SCD Type 2 history?

**Not necessarily. This is one of the most important architectural considerations in a production CDC pipeline.**

Consider the following changes occurring before the stream is consumed:

| Time     | Customer city     |
| -------- | ----------------- |
| 10:00 AM | Delhi             |
| 10:01 AM | Mumbai            |
| 10:02 AM | Pune              |
| 10:03 AM | Bangalore         |
| 10:05 AM | CDC task executes |

[data-warehouse-diagram:sf-cdc-net-history]

A standard stream may expose only Delhi and Bangalore.

The intermediate Mumbai and Pune versions would never be captured by the SCD Type 2 procedure.

Running the task more frequently reduces the opportunity for intermediate changes to be collapsed, but does not guarantee complete event history.

### 11.1 Production architecture for complete historical CDC

[data-warehouse-diagram:sf-cdc-event-log]

For a financial or regulatory application requiring every source change, I would instead preserve an immutable CDC event log.

### 11.2 Create an immutable event table

```sql
CREATE TABLE raw_customer_cdc_events (
    event_id VARCHAR NOT NULL,
    customer_id NUMBER NOT NULL,
    operation VARCHAR,

    before_data VARIANT,
    after_data VARIANT,

    source_sequence NUMBER,
    source_event_time TIMESTAMP_NTZ,

    kafka_partition NUMBER,
    kafka_offset NUMBER,

    ingested_at TIMESTAMP_LTZ
        DEFAULT CURRENT_TIMESTAMP()
);
```

Create an append-only stream:

```sql
CREATE STREAM customer_event_stream
ON TABLE raw_customer_cdc_events
APPEND_ONLY = TRUE;
```

Even source UPDATE and DELETE operations are inserted into the event table as new event rows.

For example:

| Event ID | Customer ID | Operation | City      | Sequence |
| -------- | ----------- | --------- | --------- | -------- |
| E001     | 101         | INSERT    | Delhi     | 1000     |
| E002     | 101         | UPDATE    | Mumbai    | 1001     |
| E003     | 101         | UPDATE    | Pune      | 1002     |
| E004     | 101         | UPDATE    | Bangalore | 1003     |
| E005     | 101         | DELETE    | NULL      | 1004     |

All five events remain in the underlying append-only event store under the designed retention/archive process. CREATE TABLE and APPEND_ONLY on a stream do not enforce immutability of the source table: restrict mutation privileges and protect replay history. Time Travel retention is not automatic expiry of active event rows. Include cluster/topic lifecycle and source/tenant scope where event IDs or Kafka coordinates are not globally unique.

### 11.3 Generate validity intervals using window functions

For ordered, deduplicated events, we can calculate the next event's effective timestamp using `LEAD()`.

```sql
WITH deduplicated AS (
    SELECT *
    FROM raw_customer_cdc_events

    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY event_id
        ORDER BY ingested_at DESC
    ) = 1
),

ordered_events AS (
    SELECT
        customer_id,
        event_id,
        operation,
        after_data:city::VARCHAR AS city,

        source_event_time AS valid_from,

        LEAD(source_event_time) OVER (
            PARTITION BY customer_id
            ORDER BY source_sequence
        ) AS valid_to

    FROM deduplicated
)

SELECT
    customer_id,
    event_id,
    city,
    valid_from,
    valid_to,
    valid_to IS NULL AS is_current

FROM ordered_events
WHERE operation IN ('INSERT', 'UPDATE', 'SNAPSHOT');
```

The DELETE participates in LEAD before filtering, closing the preceding version without becoming an active customer row. Validate normalized operations and full key/version/timestamp contracts first; preserve conflicts rather than arbitrarily selecting a payload.

[data-warehouse-diagram:sf-cdc-event-intervals]

This query illustrates interval derivation for the available event history. A fully incremental implementation must also consider the existing open version, previously processed event identities, late-arriving events, unchanged attributes, and affected historical intervals.

The example assumes that effective timestamps and source sequence ordering are consistent and that `source_sequence` uniquely orders changes for a customer. Real source systems may require composite log coordinates.

### 11.4 Processing time vs event time

The earlier SCD Type 2 procedure uses:

```text
valid_from = CURRENT_TIMESTAMP()
```

This represents when Snowflake processed the change, not necessarily when the business change occurred.

| Time concept                | Example  |
| --------------------------- | -------- |
| Business effective time     | 10:00 AM |
| Source database commit time | 10:02 AM |
| Kafka arrival time          | 10:03 AM |
| Snowflake ingestion time    | 10:04 AM |
| SCD processing time         | 10:05 AM |

For regulatory and financial reporting, I would generally retain source event time, business effective time when available, and processing time.

If users need to answer both *what was true on a given date* and *what did the organization know on that date*, a bi-temporal data model may be appropriate.

## 12. How would you handle late-arriving CDC events in SCD Type 2?

Suppose the dimension currently contains:

| City      | Valid from | Valid to |
| --------- | ---------- | -------- |
| Delhi     | Jan 1      | Jun 1    |
| Bangalore | Jun 1      | NULL     |

In July, a delayed event arrives indicating that the customer moved to Mumbai on March 1.

Incorrect processing would simply expire Bangalore and create Mumbai as the current record.

The correct history is:

[data-warehouse-diagram:sf-cdc-late-correction]

| City      | Valid from | Valid to | Current |
| --------- | ---------- | -------- | ------- |
| Delhi     | Jan 1      | Mar 1    | FALSE   |
| Mumbai    | Mar 1      | Jun 1    | FALSE   |
| Bangalore | Jun 1      | NULL     | TRUE    |

My production approach would be to identify the affected business keys, retrieve their relevant event history, recompute the validity intervals, reconcile historical versions, and validate that no intervals overlap.

If fact tables reference dimension surrogate keys, historical corrections must preserve existing references where possible and explicitly correct affected fact-to-dimension relationships when necessary.

This is more expensive than an ordinary current-state upsert but is necessary when historical accuracy is a business requirement.

## 13. Production monitoring and operational considerations

[data-warehouse-diagram:sf-cdc-monitoring]

### 13.1 Monitor task execution

```sql
SELECT
    name,
    state,
    scheduled_time,
    completed_time,
    query_id,
    error_code,
    error_message

FROM TABLE(
    INFORMATION_SCHEMA.TASK_HISTORY(
        TASK_NAME => 'CUSTOMER_CDC_TASK',
        RESULT_LIMIT => 100
    )
)

ORDER BY scheduled_time DESC;
```

Important task monitoring metrics include execution duration, execution failures, retries, timeout frequency, last successful completion, queueing time, and processing latency.

Snowflake also provides configurable task failure suspension and automatic retry capabilities for supported task configurations.

### 13.2 Monitor stream staleness

```sql
SHOW STREAMS;
```

Pay particular attention to:

| Attribute     | Purpose                             |
| ------------- | ----------------------------------- |
| `stale`       | Whether the stream has become stale |
| `stale_after` | Estimated deadline before staleness |
| `table_name`  | Source object                       |
| `mode`        | Standard or append-only tracking    |

A stream can become stale when the historical source versions necessary to reconstruct its changes are no longer retained.

This commonly occurs when pipelines remain suspended, tasks repeatedly fail, consumers are abandoned, or retention settings are inadequate.

Once the required source history is unavailable, recovery generally requires rebuilding the stream and reconciling or replaying missing data from another retained source.

I would configure alerts well before the `STALE_AFTER` timestamp.

### 13.3 Monitor stream backlog

```sql
SELECT *
FROM TABLE(SYSTEM$STREAM_BACKLOG('customer_stream'));
```

SYSTEM$STREAM_BACKLOG is a table function reporting source versions and estimated CDC records, not a scalar exact count of business events. Net changes, update images and retries differ from upstream event volume. See [backlog function](https://docs.snowflake.com/en/sql-reference/functions/system_stream_backlog).

I would also monitor the age of the oldest unprocessed upstream event, because a small record backlog can still violate a latency SLA.

### 13.4 Validate data quality

### Check duplicate business keys

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count

FROM dim_customers

GROUP BY customer_id
HAVING COUNT(*) > 1;
```

Expected result: zero records.

### Check multiple active SCD Type 2 versions

```sql
SELECT
    customer_id,
    COUNT(*) AS active_versions

FROM dim_customers_scd2

WHERE is_current = TRUE

GROUP BY customer_id
HAVING COUNT(*) > 1;
```

Expected result: zero records.

### Check invalid validity intervals

```sql
SELECT *
FROM dim_customers_scd2

WHERE valid_to IS NOT NULL
  AND valid_to <= valid_from;
```

Expected result: zero records, assuming the design does not permit zero-duration versions.

### Check overlapping historical intervals

```sql
WITH versions AS (
    SELECT
        customer_id,
        valid_from,
        valid_to,

        LEAD(valid_from) OVER (
            PARTITION BY customer_id
            ORDER BY valid_from, customer_sk
        ) AS next_valid_from

    FROM dim_customers_scd2
)

SELECT *
FROM versions

WHERE next_valid_from IS NOT NULL
  AND (
      valid_to IS NULL
      OR valid_to > next_valid_from
  );
```

Expected result: zero records.

### 13.5 Handle schema evolution

Suppose the upstream system adds a new column:

```sql
ALTER TABLE raw_customers
ADD COLUMN customer_segment VARCHAR;
```

The CDC pipeline must determine whether the new attribute is required in the target and whether changes to it should create new SCD Type 2 versions.

I would prefer explicit column mappings rather than `SELECT *`, version-controlled database migrations, backward-compatible schema changes, and coordinated task deployments.

Incompatible source schema changes can also affect a stream's ability to read historical changes.

### 13.6 Optimize MERGE performance

Although Streams limit the source change set, MERGE may still scan a large portion of the target.

For example, a batch containing 10,000 changed customers does not automatically guarantee that Snowflake reads only 10,000 target records.

| Optimization                                         | Benefit                                                     |
| ---------------------------------------------------- | ----------------------------------------------------------- |
| Deduplicate before MERGE                             | Reduces join input and unnecessary writes                   |
| Skip unchanged records                               | Reduces micro-partition rewrites                            |
| Maintain effective target clustering where justified | Improves pruning for suitable workloads                     |
| Batch very small changes                             | Reduces repeated task and DML overhead                      |
| Right-size the warehouse                             | Balances processing latency and cost                        |
| Use dedicated CDC compute                            | Prevents reporting workload contention                      |
| Stage large change sets once                         | Avoids repeated stream scans and transformations            |
| Inspect Query Profile                                | Identifies scans, spilling, expensive joins and bottlenecks |

For the Type 1 MERGE, unnecessary updates can be avoided using:

```text
WHEN MATCHED
     AND s.action = 'INSERT'
     AND (
         t.customer_name IS DISTINCT FROM s.customer_name
         OR t.city IS DISTINCT FROM s.city
         OR t.email IS DISTINCT FROM s.email
         OR t.updated_at IS DISTINCT FROM s.updated_at
     )
THEN UPDATE SET
    t.customer_name = s.customer_name,
    t.city = s.city,
    t.email = s.email,
    t.updated_at = s.updated_at
```

This is particularly useful for high-volume workloads where many incoming records contain no meaningful changes.

## 14. How would you design this pipeline for an enterprise-scale financial application?

Assume the following illustrative requirements.

[data-warehouse-diagram:sf-cdc-enterprise-volume]

I would implement a layered architecture.

[data-warehouse-diagram:sf-cdc-enterprise-layers]

### Recommended design decisions

| Requirement              | Implementation                                           |
| ------------------------ | -------------------------------------------------------- |
| Complete source history  | Log-based CDC with immutable event storage               |
| Incremental processing   | Snowflake Streams                                        |
| Near-real-time execution | Triggered Tasks or scheduled micro-batches               |
| Current-state tables     | Sequence-aware MERGE                                     |
| Historical dimensions    | Transactional SCD Type 2 procedures                      |
| Duplicate prevention     | Stable event identifiers and deterministic deduplication |
| Ordering                 | Authoritative source sequence                            |
| Delete handling          | Tombstones or historical version expiration              |
| Failure recovery         | Atomic transactions and durable replay                   |
| Backfill                 | Replay retained CDC events                               |
| Monitoring               | Task history, stream staleness and lag metrics           |
| Data quality             | Uniqueness, reconciliation and temporal checks           |
| Security                 | RBAC, masking policies and restricted raw-data access    |
| Cost management          | Warehouse sizing, auto-suspend and micro-batching        |

The average event rate is relatively modest, but warehouse sizing should be based on peak event throughput, target table size, change distribution, payload size, MERGE complexity, and the freshness SLA rather than daily averages alone.

## 15. Common mistakes in Snowflake CDC pipelines

| Mistake                                                      | Consequence                                       |
| ------------------------------------------------------------ | ------------------------------------------------- |
| Multiple independent tasks consuming the same stream         | Consumers may miss changes                        |
| Treating every DELETE as an actual deletion                  | Update before-images incorrectly delete records   |
| Ignoring business-key changes                                | Obsolete target records may remain                |
| Passing duplicate keys into MERGE                            | Nondeterministic updates or duplicate inserts     |
| Assuming primary keys are enforced                           | Duplicate target records                          |
| Using ingestion timestamps as source ordering                | Incorrect state after delayed events              |
| Using `METADATA$ROW_ID` as an event sequence                 | Incorrect deduplication or ordering               |
| Hard deleting without retaining sequence information         | Old events may resurrect deleted records          |
| Committing stream consumption before target processing       | Potential data loss without durable staging       |
| Executing DDL inside CDC transactions                        | Unexpected implicit commits                       |
| Using `SELECT DISTINCT` as the entire deduplication strategy | Multiple distinct versions of the same key remain |
| Ignoring stream staleness                                    | Loss of access to pending changes                 |
| Recreating streams during deployments                        | Unprocessed offsets may be lost                   |
| Using standard Streams as complete transaction logs          | Missing intermediate historical states            |
| Keeping only the latest event for SCD Type 2                 | Historical information loss                       |
| Updating unchanged attributes                                | Unnecessary compute and storage costs             |

The SQL examples above assume immutable business keys, unique source rows, serialized target writers, and controlled initial loading. They are reference implementations, not scripts tested against a live Snowflake account. Production deployments should add validation, permissions, observability, replay procedures, and workload-specific performance testing.

## 16. Interview-ready answer

**Question: How would you implement an incremental CDC pipeline using Streams, Tasks, and MERGE in Snowflake?**

I would create a standard Snowflake Stream on the source table to capture incremental inserts, updates, and deletes. Since Snowflake represents updates using before-images and after-images, I would use the metadata columns to distinguish actual deletions from update-related deletion records.

I would normalize and deduplicate the changes before passing them into a MERGE statement. For current-state processing, MERGE would insert new records, update existing records, and delete or soft-delete removed records.

I would automate the pipeline using a Snowflake Task with a `SYSTEM$STREAM_HAS_DATA` condition, allowing processing to execute when incremental changes become available.

To ensure idempotency, I would use business keys, stable event identifiers, deterministic source sequence numbers, and appropriate deletion markers. I would ensure that target modifications and stream consumption occur within the same transaction. If the transaction fails before committing, target changes are rolled back and the stream offset remains unchanged, allowing safe reprocessing.

For SCD Type 2, I would implement a transactional stored procedure that first expires changed or deleted dimension versions and then inserts new active versions using surrogate keys, validity timestamps, and an `is_current` flag.

However, standard Snowflake Streams capture net changes rather than guaranteeing every intermediate source event. Therefore, for financial applications requiring complete historical accuracy, I would use log-based CDC through Debezium and Kafka, preserve every event in an append-only Snowflake table, and process those events using an append-only stream.

Finally, I would implement monitoring for task failures, stream staleness, processing lag, duplicate records, historical interval overlaps, and compute consumption to maintain reliability, accuracy, and cost efficiency.

### Official Snowflake references

- [Introduction to Streams](https://docs.snowflake.com/en/user-guide/streams-intro)
- [Introduction to Streams and Tasks](https://docs.snowflake.com/en/user-guide/data-pipelines-intro)
- [Triggered Tasks](https://docs.snowflake.com/en/user-guide/tasks-triggered)
- [MERGE SQL Reference](https://docs.snowflake.com/en/sql-reference/sql/merge)
- [Transactions](https://docs.snowflake.com/en/sql-reference/transactions)
- [Managing Streams](https://docs.snowflake.com/en/user-guide/streams-manage)
