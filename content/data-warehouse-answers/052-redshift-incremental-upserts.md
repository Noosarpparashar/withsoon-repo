# How would you implement incremental loading and upserts in Redshift?

Incremental loading in Amazon Redshift is the process of loading only new, modified, or deleted records from a source system instead of repeatedly reloading the entire dataset.

An **upsert** is an operation that combines two actions:

- **INSERT:** Insert a record if it does not exist in the target table.
- **UPDATE:** Update an existing record if its corresponding source record has changed.

A complete enterprise ingestion framework must also handle deletes, duplicate events, out-of-order events, transaction failures, historical changes, and pipeline retries.

Unlike traditional OLTP databases, Redshift is a massively parallel, column-oriented analytical database. Therefore, incremental loading should generally be implemented using **bulk ingestion, staging tables, and set-based SQL operations**, rather than individual row-level INSERT and UPDATE statements.

## 1. Architecture of an incremental loading pipeline

[data-warehouse-diagram:redshift-incremental-loading]

The pipeline consists of the following steps:

1. Extract incremental changes using timestamps, transaction logs, or source offsets.
2. Store incoming records in Amazon S3 for replay and recovery.
3. Use the Redshift `COPY` command to bulk-load records into a staging table.
4. Validate data quality and deduplicate incoming records.
5. Identify inserts, updates, and deletes.
6. Apply changes to the target table using `MERGE` or set-based SQL.
7. Validate the resulting data.
8. Commit target changes and processing metadata atomically.
9. Advance the external source checkpoint after a successful commit.

This architecture separates ingestion, validation, transformation, and target modification, making the pipeline more scalable and recoverable.

### 1.1 Incremental extraction strategies

| Strategy            | Mechanism                         | Captures deletes?             | Use case                     |
| ------------------- | --------------------------------- | ----------------------------- | ---------------------------- |
| Timestamp-based     | `updated_at` watermark            | No, unless soft deletes exist | Simple incremental pipelines |
| Increasing ID       | Last processed ID                 | No                            | Append-only tables           |
| Log-based CDC       | LSN, SCN, binlog position         | Yes                           | Transactional databases      |
| Snapshot comparison | Compare source and target         | Yes, with complete snapshots  | Legacy systems               |
| Kafka offset        | Track processed partition offsets | Yes, if represented in events | Event-driven ingestion       |

For enterprise systems, particularly financial and transactional applications, log-based CDC is generally preferable because it can capture inserts, updates, deletes, and source transaction ordering without repeatedly scanning entire source tables.

#### Timestamp-based example

```sql
SELECT *
FROM source_customers
WHERE updated_at > :last_watermark
  AND updated_at <= :upper_watermark;
```

Suppose:

| Parameter                     | Value               |
| ----------------------------- | ------------------- |
| Last successful watermark     | 10:00 AM            |
| Current batch upper watermark | 11:00 AM            |
| Source table size             | 500 million records |
| Changed records               | 200,000             |

Instead of reloading 500 million records, the pipeline extracts only the relevant 200,000 records.

However, timestamp-based extraction must account for identical timestamps, late commits, clock differences, and records that arrive after the watermark has advanced. A composite watermark, overlapping extraction windows, and idempotent target processing can help mitigate these issues.

## 2. How would you use staging tables in Redshift?

A staging table is an intermediate table that temporarily stores incoming data before it is applied to the final target table.

Directly writing incoming CDC events into production tables is generally not recommended because incoming data may contain duplicate records, invalid values, multiple updates to the same record, or older versions of existing records.

### 2.1 Advantages of staging tables

| Benefit           | Explanation                                                |
| ----------------- | ---------------------------------------------------------- |
| Bulk loading      | Enables high-throughput ingestion using COPY               |
| Deduplication     | Removes duplicate events before modifying target tables    |
| Data quality      | Validates incoming records                                 |
| Transformation    | Performs casting, normalization and enrichment             |
| Failure isolation | Invalid data does not immediately affect production tables |
| Performance       | Enables distributed, set-based joins                       |
| Recovery          | Allows failed batches to be reprocessed                    |
| Reconciliation    | Compares source and target changes                         |

### 2.2 Create the target table

Consider a customer table containing the latest state of every customer.

```sql
CREATE TABLE customers (
    customer_id BIGINT NOT NULL,
    customer_name VARCHAR(200),
    email VARCHAR(200),
    city VARCHAR(100),
    updated_at TIMESTAMP,
    source_seq BIGINT NOT NULL,
    PRIMARY KEY (customer_id)
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (customer_id);
```

Here:

- `customer_id` is the business key.
- `updated_at` represents the source modification timestamp.
- `source_seq` represents a normalized, monotonically increasing source change sequence for each customer.
- `DISTKEY` distributes customers across compute resources.
- `SORTKEY` organizes the data by customer ID to support relevant joins and lookups.

The primary key in Redshift is informational rather than enforced. The ingestion framework must maintain uniqueness.

The examples below use a simple `BIGINT` source sequence for readability. Real CDC systems may require compound ordering metadata such as transaction log position, transaction order, and event position.

### 2.3 Create a temporary staging table

```sql
CREATE TEMP TABLE stg_customers
(LIKE customers);
```

Alternatively, create a staging table explicitly with CDC metadata.

```sql
CREATE TEMP TABLE stg_customers_raw (
    customer_id BIGINT,
    customer_name VARCHAR(200),
    email VARCHAR(200),
    city VARCHAR(100),
    updated_at TIMESTAMP,
    source_seq BIGINT,
    operation CHAR(1),
    event_id VARCHAR(200),
    batch_id VARCHAR(100)
)
DISTSTYLE KEY
DISTKEY (customer_id);
```

The `operation` column identifies the source operation:

| Operation | Meaning                 |
| --------- | ----------------------- |
| I         | Insert                  |
| U         | Update                  |
| D         | Delete                  |
| R         | Initial snapshot record |

### 2.4 Load incremental records using COPY

Assume the incremental records are available in S3 in Parquet format.

```sql
COPY stg_customers_raw
FROM 's3://company-data/cdc/customers/batch_1001/'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftRole'
FORMAT AS PARQUET;
```

Redshift loads the files into staging using parallel processing.

Instead of performing millions of JDBC inserts, the pipeline can use a single bulk-loading operation followed by a small number of SQL statements.

### 2.5 Optimize staging table distribution

Suppose the target table and staging table both contain millions of records.

If both use `customer_id` as their distribution key, matching records can be processed locally on the same compute slice.

Illustrative hash distribution: matching keys are processed locally, reducing network redistribution.

AWS recommends aligning staging and target distribution keys for large merge operations. See the [Redshift staging-table guidance](https://docs.aws.amazon.com/redshift/latest/dg/merge-create-staging-table.html). A `CREATE TABLE LIKE` statement inherits the distribution key, whereas CTAS does not necessarily inherit the source table's distribution design. Use `EXPLAIN` to verify whether joins are collocated, indicated by `DS_DIST_NONE`.

```sql
EXPLAIN
SELECT *
FROM customers t
JOIN stg_customers_raw s
    ON t.customer_id = s.customer_id;
```

### 2.6 Temporary vs permanent staging tables

| Feature                        | Temporary staging             | Permanent staging              |
| ------------------------------ | ----------------------------- | ------------------------------ |
| Lifetime                       | Database session              | Until explicitly removed       |
| Session isolation              | Yes                           | Must be implemented            |
| Recovery after session failure | Reload required               | Data can remain available      |
| Concurrent pipelines           | Naturally isolated by session | Requires batch isolation       |
| Debugging after failure        | Limited                       | Easier                         |
| Best use                       | Short-lived transformations   | Auditable enterprise ingestion |

For a large enterprise system, I would typically use three layers:

- **S3 raw layer:** Durable and immutable source changes.
- **Permanent staging:** Optional, for batch auditability and cross-session processing.
- **Temporary staging:** Deduplication, transformation and preparation of changes.

When using temporary tables through Airflow, JDBC or the Redshift Data API, ensure that dependent operations use the same database session.

## 3. How does the MERGE command work?

Redshift provides the `MERGE` command to modify a target table based on matching records in a source relation.

### 3.1 Basic MERGE syntax

```sql
MERGE INTO target_table
USING source_table AS s
ON target_table.id = s.id

WHEN MATCHED THEN
    UPDATE SET
        column1 = s.column1,
        column2 = s.column2

WHEN NOT MATCHED THEN
    INSERT (id, column1, column2)
    VALUES (s.id, s.column1, s.column2);
```

### 3.2 Example

Suppose the target table contains the following records.

**Target: customers**

| customer_id | Name  | City   |
| ----------- | ----- | ------ |
| 101         | Rahul | Delhi  |
| 102         | Aman  | Mumbai |
| 103         | Priya | Pune   |

The staging table contains:

| customer_id | Name | City      |
| ----------- | ---- | --------- |
| 102         | Aman | Bangalore |
| 104         | Neha | Hyderabad |

Execute:

```sql
MERGE INTO customers
USING stg_customers AS s
ON customers.customer_id = s.customer_id

WHEN MATCHED THEN
    UPDATE SET
        customer_name = s.customer_name,
        email = s.email,
        city = s.city,
        updated_at = s.updated_at,
        source_seq = s.source_seq

WHEN NOT MATCHED THEN
    INSERT (
        customer_id,
        customer_name,
        email,
        city,
        updated_at,
        source_seq
    )
    VALUES (
        s.customer_id,
        s.customer_name,
        s.email,
        s.city,
        s.updated_at,
        s.source_seq
    );
```

**Target after MERGE:**

| customer_id | Name  | City      | Result    |
| ----------- | ----- | --------- | --------- |
| 101         | Rahul | Delhi     | Unchanged |
| 102         | Aman  | Bangalore | Updated   |
| 103         | Priya | Pune      | Unchanged |
| 104         | Neha  | Hyderabad | Inserted  |

### 3.3 What happens internally during MERGE?

Conceptually, Redshift performs the following operations:

1. Parses and optimizes the MERGE statement.
2. Determines the join strategy between source and target.
3. Redistributes records if required.
4. Identifies matching and non-matching records.
5. Executes the specified modifications in parallel.
6. Makes committed changes visible according to transaction isolation rules.

Because Redshift uses columnar storage and multiversion concurrency control, an update generally involves marking an older row version as deleted and writing a replacement version, rather than simply modifying a field in place.

Consequently, frequent updates can increase deleted-row storage and maintenance requirements.

### 3.4 Important Redshift MERGE limitations

Redshift MERGE syntax differs from implementations in systems such as Snowflake, Delta Lake and some relational databases.

| Feature                                  | Redshift behavior                           |
| ---------------------------------------- | ------------------------------------------- |
| Matched UPDATE                           | Supported                                   |
| Matched DELETE                           | Supported                                   |
| Non-matched INSERT                       | Supported                                   |
| Multiple conditional matched branches    | Not supported by documented standard syntax |
| Direct WITH clause                       | Not supported                               |
| Multiple source rows matching one target | Fails                                       |
| Target referenced in source subquery     | Not supported                               |
| Simplified MERGE                         | Supported using `REMOVE DUPLICATES`         |

These limitations are particularly important when implementing a mixed CDC workload containing inserts, updates and deletes. See the [Redshift MERGE syntax and restrictions](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html).

For example, do not assume this Snowflake-style syntax is supported in Redshift:

```sql
-- Not supported Redshift MERGE syntax

WHEN MATCHED AND s.operation = 'D' THEN DELETE

WHEN MATCHED AND s.operation = 'U' THEN UPDATE
```

Instead, prepare the required changes in staging and execute appropriate set-based operations.

### 3.5 MERGE using REMOVE DUPLICATES

Redshift also provides a simplified mode:

```sql
MERGE INTO customers
USING stg_customers AS s
ON customers.customer_id = s.customer_id
REMOVE DUPLICATES;
```

This is useful when:

- Source and target have the same number of columns.
- Their column ordering and data types are compatible.
- Matching rows should be fully replaced.
- Incoming records are unique by business key.

Simplified mode can also clean up duplicate target rows that match incoming source rows. It does not remove every duplicate from the target and does not replace CDC event deduplication. AWS recommends this mode where its requirements fit the workload because it can offer better performance.

### 3.6 MERGE vs other upsert approaches

| Approach                   | Advantages                             | Disadvantages                             |
| -------------------------- | -------------------------------------- | ----------------------------------------- |
| MERGE                      | Concise, atomic statement              | Limited conditional syntax                |
| UPDATE + INSERT            | Flexible change detection              | Multiple SQL statements                   |
| DELETE + INSERT            | Simple full-row replacement            | Rewrites all matching records             |
| CTAS and table replacement | Useful for very large changes          | Additional storage and cutover complexity |
| Individual INSERT/UPDATE   | Simple for tiny workloads              | Poor large-scale performance              |
| REMOVE DUPLICATES          | Efficient compatible-table replacement | Schema and behavior restrictions          |

My default approach would be staging plus MERGE for straightforward upserts, and transactional multi-statement SQL for more complex CDC or historical processing.

## 4. What happens when multiple source records match the same target record?

This is one of the most common problems in CDC-based Redshift pipelines.

Suppose the target table contains:

| customer_id | City  | source_seq |
| ----------- | ----- | ---------- |
| 101         | Delhi | 100        |

The staging table contains multiple updates:

| customer_id | City      | source_seq |
| ----------- | --------- | ---------- |
| 101         | Mumbai    | 101        |
| 101         | Pune      | 102        |
| 101         | Bangalore | 103        |

If you execute MERGE directly, Redshift cannot determine which source record should update the target.

The operation fails with an error similar to:

```text
ERROR: Found multiple matches to update the same tuple.
```

Redshift does not automatically select the first or latest source record. See the [documented multiple-match behavior](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html).

### 4.1 Deduplicate using ROW_NUMBER and QUALIFY

```sql
CREATE TEMP TABLE stg_customers_latest
DISTSTYLE KEY
DISTKEY (customer_id)
AS
SELECT *
FROM stg_customers_raw AS s
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY source_seq DESC
) = 1;
```

The resulting staging table contains:

| customer_id | City      | source_seq |
| ----------- | --------- | ---------- |
| 101         | Bangalore | 103        |

Now MERGE can safely process the latest customer state.

AWS also demonstrates the use of `MERGE` and `QUALIFY` for CDC processing and validation.

### 4.2 Why not simply use DISTINCT?

Consider:

```sql
SELECT DISTINCT *
FROM stg_customers_raw;
```

This removes identical rows, but the three updates in the preceding example are different records.

All three would remain.

`ROW_NUMBER()` solves a different problem: selecting one authoritative version for each business key.

| Method               | Exact duplicates  | Multiple versions           |
| -------------------- | ----------------- | --------------------------- |
| DISTINCT             | Removes           | Does not resolve            |
| GROUP BY all columns | Removes           | Does not resolve            |
| ROW_NUMBER           | Can remove        | Selects the desired version |
| MAX(sequence) + join | Can select latest | Requires tie handling       |

### 4.3 Choosing the correct event ordering

A timestamp alone is not always sufficient.

Two updates can occur at the same timestamp, or a newer event can arrive before an older one.

A production-grade ordering strategy should use reliable source metadata.

| Source               | Ordering metadata                   |
| -------------------- | ----------------------------------- |
| PostgreSQL           | WAL LSN and event ordering metadata |
| Oracle               | SCN and transaction/event ordering  |
| MySQL                | Binlog file, position and row order |
| SQL Server           | CDC LSN and sequence metadata       |
| Kafka                | Partition and offset                |
| Timestamp extraction | Timestamp plus reliable tie-breaker |

Kafka offsets are ordered within a partition, not globally across partitions. Therefore, using offsets to determine the latest customer state requires consistent key-based routing or additional source ordering information.

If two different payloads have the same supposedly unique source sequence, the pipeline should detect and investigate the inconsistency rather than select one arbitrarily.

### 4.4 Validate staging and target uniqueness

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM stg_customers_latest
GROUP BY customer_id
HAVING COUNT(*) > 1;
```

The expected result is zero rows.

Target uniqueness must also be monitored:

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM customers
GROUP BY customer_id
HAVING COUNT(*) > 1;
```

This is especially important because Redshift does not enforce primary key uniqueness.

**Important distinction:** Keeping only the latest event per business key is appropriate for current-state tables with complete after-images. It is not appropriate for event-history tables, financial transaction ledgers, or SCD Type 2 dimensions that must preserve every intermediate change.

## 5. How would you implement CDC-based inserts, updates and deletes?

Change Data Capture identifies changes from a transactional source and propagates them into the data warehouse.

A typical CDC event contains:

```json
{
  "customer_id": 101,
  "operation": "U",
  "before": {
    "city": "Delhi"
  },
  "after": {
    "city": "Mumbai"
  },
  "source_seq": 1005,
  "event_id": "customers-1005-101",
  "event_timestamp": "2026-12-01T10:30:00Z"
}
```

A CDC pipeline can be implemented using AWS DMS, Debezium, Kafka, Spark, AWS Glue or other log-based ingestion tools.

### 5.1 Example CDC batch

Suppose the target contains:

| customer_id | Name  | City   | Sequence |
| ----------- | ----- | ------ | -------- |
| 101         | Rahul | Delhi  | 100      |
| 102         | Aman  | Mumbai | 101      |
| 103         | Priya | Pune   | 102      |

The incoming CDC batch contains:

| customer_id | Operation | City      | Sequence |
| ----------- | --------- | --------- | -------- |
| 101         | U         | Bangalore | 103      |
| 104         | I         | Hyderabad | 104      |
| 102         | D         | —         | 105      |

The expected result is:

| customer_id | City      | Sequence |
| ----------- | --------- | -------- |
| 101         | Bangalore | 103      |
| 103         | Pune      | 102      |
| 104         | Hyderabad | 104      |

Customer 101 is updated, customer 104 is inserted, and customer 102 is deleted.

### 5.2 Approach 1: DELETE followed by MERGE

After staging and deduplication, execute the following operations inside a single transaction.

```sql
BEGIN;

DELETE FROM customers
USING stg_customers_latest AS s
WHERE customers.customer_id = s.customer_id
  AND s.operation = 'D'
  AND s.source_seq > customers.source_seq;

MERGE INTO customers
USING (
    SELECT *
    FROM stg_customers_latest
    WHERE operation IN ('I', 'U', 'R')
) AS s
ON customers.customer_id = s.customer_id

WHEN MATCHED THEN
    UPDATE SET
        customer_name = s.customer_name,
        email = s.email,
        city = s.city,
        updated_at = s.updated_at,
        source_seq = s.source_seq

WHEN NOT MATCHED THEN
    INSERT (
        customer_id,
        customer_name,
        email,
        city,
        updated_at,
        source_seq
    )
    VALUES (
        s.customer_id,
        s.customer_name,
        s.email,
        s.city,
        s.updated_at,
        s.source_seq
    );

COMMIT;
```

This is a straightforward implementation when the input stream is strictly ordered per business key and older upserts cannot be replayed independently.

However, this implementation alone is **not fully protected against stale events**. An older update could overwrite a newer record, or resurrect a previously deleted customer.

For production CDC, additional version tracking is required.

### 5.3 Approach 2: Soft deletes and sequence-aware upserts

This is often the simplest robust design for current-state CDC tables.

Extend the target table:

```sql
ALTER TABLE customers
ADD COLUMN is_deleted BOOLEAN DEFAULT FALSE;
```

Instead of physically removing deleted records, preserve their latest sequence and deletion status.

[data-warehouse-diagram:redshift-cdc-tombstone]

This preserves a deletion marker, also called a tombstone, preventing obsolete events from recreating deleted records.

#### Step 1: Filter out stale and duplicate changes

```sql
BEGIN;

CREATE TEMP TABLE stg_customers_valid
DISTSTYLE KEY
DISTKEY (customer_id)
AS
SELECT s.*
FROM stg_customers_latest s
LEFT JOIN customers t
    ON s.customer_id = t.customer_id
WHERE t.customer_id IS NULL
   OR s.source_seq > t.source_seq;
```

This materialized staging table contains only:

- New customer records.
- Changes newer than the target version.
- Delete events that must advance the target state.

Materializing the result also avoids the Redshift restriction against referencing the target within the source subquery of the same MERGE statement.

#### Step 2: Apply updates, inserts and soft deletes

```sql
MERGE INTO customers
USING stg_customers_valid AS s
ON customers.customer_id = s.customer_id

WHEN MATCHED THEN
    UPDATE SET
        customer_name = CASE
            WHEN s.operation = 'D'
            THEN customers.customer_name
            ELSE s.customer_name
        END,

        email = CASE
            WHEN s.operation = 'D'
            THEN customers.email
            ELSE s.email
        END,

        city = CASE
            WHEN s.operation = 'D'
            THEN customers.city
            ELSE s.city
        END,

        updated_at = s.updated_at,
        source_seq = s.source_seq,

        is_deleted = CASE
            WHEN s.operation = 'D' THEN TRUE
            ELSE FALSE
        END

WHEN NOT MATCHED THEN
    INSERT (
        customer_id,
        customer_name,
        email,
        city,
        updated_at,
        source_seq,
        is_deleted
    )
    VALUES (
        s.customer_id,
        s.customer_name,
        s.email,
        s.city,
        s.updated_at,
        s.source_seq,
        CASE
            WHEN s.operation = 'D' THEN TRUE
            ELSE FALSE
        END
    );

COMMIT;
```

An important feature of this implementation is that even a delete event for an unknown customer can create a tombstone. This prevents an older insert from subsequently resurrecting the customer.

This example assumes complete after-images for inserts and updates, validated operations, and serialized writers for the target table. If CDC events contain only changed columns, the pipeline must reconstruct the full record or explicitly apply partial updates.

#### Step 3: Expose active records to consumers

```sql
CREATE VIEW active_customers AS
SELECT
    customer_id,
    customer_name,
    email,
    city,
    updated_at
FROM customers
WHERE is_deleted = FALSE;
```

Downstream consumers see only active customers, while the ingestion framework retains the version information necessary for replay protection.

### 5.4 Why should we not add sequence comparison directly to MERGE ON?

Consider this implementation:

```sql
-- Incorrect pattern for stale-event protection

MERGE INTO customers
USING stg_customers_latest AS s
ON customers.customer_id = s.customer_id
AND s.source_seq > customers.source_seq

WHEN MATCHED THEN
    UPDATE SET city = s.city

WHEN NOT MATCHED THEN
    INSERT (customer_id, city, source_seq)
    VALUES (s.customer_id, s.city, s.source_seq);
```

Suppose:

| Record | Customer ID | Sequence |
| ------ | ----------- | -------- |
| Target | 101         | 105      |
| Source | 101         | 103      |

The `ON` condition evaluates to false because sequence 103 is older than 105.

Redshift can consequently treat the source record as unmatched and attempt to insert it, creating a duplicate business key.

**The MERGE match condition should identify the record. The staging logic should decide whether the change is eligible to be applied.**

This is an important production design principle.

### 5.5 Approach 3: Hard deletes with a separate CDC state table

Sometimes retaining deleted customer records is undesirable because of privacy, regulatory or storage requirements.

In that case, maintain a separate state table.

```sql
CREATE TABLE customer_cdc_state (
    customer_id BIGINT NOT NULL,
    last_source_seq BIGINT NOT NULL,
    is_deleted BOOLEAN NOT NULL
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (customer_id);
```

Suppose customer 102 has been physically deleted.

The CDC state table still contains:

| customer_id | last_source_seq | is_deleted |
| ----------- | --------------- | ---------- |
| 102         | 105             | TRUE       |

The pipeline checks incoming events against this table before applying changes.

The transaction then performs:

```text
BEGIN

    Identify valid events using CDC state
    DELETE deleted records from target
    MERGE valid inserts and updates
    MERGE latest versions into CDC state
    Record successful batch

COMMIT
```

Both the target and CDC state table must be modified atomically.

For privacy-related deletion requirements, the retention of business identifiers, tombstones and raw CDC data must also comply with the applicable data-retention policy.

### 5.6 Soft delete vs hard delete

| Factor                    | Soft delete         | Hard delete with CDC state                      |
| ------------------------- | ------------------- | ----------------------------------------------- |
| Record remains in target  | Yes                 | No                                              |
| Stale-event protection    | Simple              | Requires state table                            |
| Historical investigation  | Easier              | Requires separate history                       |
| Storage overhead          | Higher              | Additional state storage                        |
| Query filtering           | Required            | Not required                                    |
| Privacy deletion          | May be insufficient | More suitable, subject to full retention policy |
| Implementation complexity | Lower               | Higher                                          |

## 6. How would you make the process idempotent?

Idempotency means that processing the same event or batch multiple times produces the same final logical state as processing it once.

For example:

```text
Initial state:
Customer 101 → Delhi

Batch 1001:
Customer 101 → Mumbai

After first execution:
Customer 101 → Mumbai

After second execution:
Customer 101 → Mumbai

After third execution:
Customer 101 → Mumbai
```

The final state does not change because the same batch is replayed.

However, a simple MERGE is not automatically sufficient for end-to-end idempotency. It might update timestamps repeatedly, overwrite newer values, generate duplicate history records, or recreate deleted records.

### 6.1 Common causes of duplicate processing

| Scenario               | Cause                                         |
| ---------------------- | --------------------------------------------- |
| Airflow retries        | Previous job failed after committing          |
| Kafka consumer restart | Offset was not committed                      |
| DMS replay             | Recovery from a source checkpoint             |
| Network timeout        | Client cannot determine whether SQL committed |
| Manual backfill        | Previously processed files are loaded again   |
| Overlapping extraction | Same records appear in multiple batches       |

### 6.2 Maintain deterministic batch IDs

A batch ID should be derived from stable input information.

For example:

```text
customers_partition_0_offsets_10000_19999
```

Or:

```text
customers_lsn_500000_599999
```

A retry of the same input should generate the same logical batch ID rather than a new random identifier.

### 6.3 Create a batch audit table

```sql
CREATE TABLE etl_batch_audit (
    pipeline_name VARCHAR(200) NOT NULL,
    batch_id VARCHAR(200) NOT NULL,
    start_checkpoint VARCHAR(200),
    end_checkpoint VARCHAR(200),
    source_count BIGINT,
    applied_count BIGINT,
    status VARCHAR(30),
    committed_at TIMESTAMP
)
DISTSTYLE AUTO
SORTKEY (pipeline_name, committed_at);
```

Example audit records:

| Pipeline      | Batch | Status  | Applied |
| ------------- | ----- | ------- | ------- |
| customers_cdc | 1001  | SUCCESS | 100,000 |
| customers_cdc | 1002  | SUCCESS | 150,000 |
| customers_cdc | 1003  | SUCCESS | 120,000 |

Before processing a batch:

```sql
SELECT COUNT(*)
FROM etl_batch_audit
WHERE pipeline_name = 'customers_cdc'
  AND batch_id = '1003'
  AND status = 'SUCCESS';
```

If a successful record exists, the orchestrator can skip reapplying that batch.

However, because Redshift does not enforce uniqueness, this check must be combined with single-writer coordination or another reliable mutual-exclusion mechanism. Otherwise, two concurrent workers could both conclude that a batch has not been processed.

### 6.4 Commit data and checkpoint metadata together

The most important step is making target modification and Redshift checkpoint recording part of the same transaction.

```sql
BEGIN;

-- Apply target changes.
-- Apply CDC sequence state.
-- Apply SCD changes if required.

INSERT INTO etl_batch_audit (
    pipeline_name,
    batch_id,
    start_checkpoint,
    end_checkpoint,
    source_count,
    applied_count,
    status,
    committed_at
)
VALUES (
    'customers_cdc',
    '1004',
    '300000',
    '400000',
    100000,
    95000,
    'SUCCESS',
    GETDATE()
);

COMMIT;
```

If any statement fails, roll back the transaction.

Once Redshift commits successfully, the external source checkpoint can be advanced.

### 6.5 What happens if Redshift commits but Kafka offset commit fails?

1. Read Kafka offsets 10,000–19,999.
2. Load the batch into Redshift staging.
3. Apply MERGE and write the batch audit record.
4. **Commit Redshift transaction — success.**
5. Commit Kafka offset — failed.
6. Consumer restarts and reads the same batch again.
7. Check the successful Redshift audit record and skip reapplying the batch.
8. Advance the Kafka checkpoint.

This provides exactly-once logical outcomes even though the external source and Redshift do not participate in a single distributed transaction.

The Kafka checkpoint must only advance across a contiguous range of successfully processed offsets.

### 6.6 Event-level idempotency

Batch-level idempotency is not enough because the same event can appear in different batches.

Example:

| Batch | Customer | Source sequence |
| ----- | -------- | --------------- |
| 1001  | 101      | 500             |
| 1002  | 101      | 500             |
| 1003  | 101      | 499             |
| 1004  | 101      | 501             |

The target should behave as follows:

| Incoming sequence | Current sequence | Action             |
| ----------------- | ---------------- | ------------------ |
| 500               | 498              | Apply              |
| 500               | 500              | Ignore duplicate   |
| 499               | 500              | Ignore stale event |
| 501               | 500              | Apply              |

This is implemented using:

```sql
s.source_seq > t.source_seq
```

in the eligibility preparation step.

For immutable event tables, a better approach is deduplication using a deterministic event ID, because all unique events must be preserved rather than just the latest version.

### 6.7 Failure recovery strategy

| Failure point                | Recovery                                     |
| ---------------------------- | -------------------------------------------- |
| Extraction fails             | Restart from previous source checkpoint      |
| S3 upload fails              | Recreate or complete immutable batch         |
| COPY fails                   | Reload staging                               |
| Validation fails             | Quarantine records and resolve the issue     |
| MERGE fails                  | Roll back and retry                          |
| Audit insert fails           | Roll back target transaction                 |
| Commit response is lost      | Check audit table before retrying            |
| External offset commit fails | Replay safely using audit and sequence state |

### 6.8 Additional idempotency best practices

- Do not generate new event IDs during retries.
- Do not advance the watermark before target commit.
- Avoid volatile values such as `GETDATE()` for business-effective timestamps.
- Keep source files immutable and identify exact batch contents.
- Do not blindly increment balances using incoming deltas without event deduplication.
- Serialize overlapping writers for the same target.
- Retain CDC version state for the entire permitted replay period.
- Avoid `TRUNCATE` inside transactions requiring atomicity because Redshift's `TRUNCATE` commits the transaction.

**Exactly-once delivery is a transport property. Exactly-once processing is an end-to-end design property.**

## 7. How would you implement SCD Type 2 efficiently in Redshift?

Slowly Changing Dimension Type 2 (SCD Type 2) is a dimensional modeling technique that preserves historical versions of dimension records.

Unlike an ordinary upsert, which overwrites existing values, SCD Type 2 creates a new record whenever a tracked business attribute changes.

This is particularly important in financial reporting, customer analytics, regulatory reporting and point-in-time analysis.

### 7.1 SCD Type 1 vs SCD Type 2

Suppose a customer changes their city from Delhi to Mumbai and subsequently to Bangalore.

[data-warehouse-diagram:redshift-scd-history]

| Feature                   | SCD Type 1    | SCD Type 2        |
| ------------------------- | ------------- | ----------------- |
| Historical data           | Not preserved | Preserved         |
| Update behavior           | Overwrite     | Expire and insert |
| Rows per business key     | One           | Multiple          |
| Storage requirement       | Lower         | Higher            |
| Surrogate key             | Optional      | Usually required  |
| Point-in-time reporting   | Limited       | Supported         |
| Implementation complexity | Low           | Higher            |

### 7.2 Design the SCD Type 2 dimension table

```sql
CREATE TABLE dim_customer (
    customer_sk BIGINT IDENTITY(1, 1),
    customer_id BIGINT NOT NULL,

    customer_name VARCHAR(200),
    email VARCHAR(200),
    city VARCHAR(100),

    row_hash VARCHAR(64),

    valid_from TIMESTAMP NOT NULL,
    valid_to TIMESTAMP NOT NULL,

    is_current BOOLEAN NOT NULL,
    source_seq BIGINT NOT NULL,

    created_at TIMESTAMP DEFAULT GETDATE(),

    PRIMARY KEY (customer_sk)
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (customer_id, valid_from);
```

#### Important columns

| Column      | Purpose                                      |
| ----------- | -------------------------------------------- |
| customer_sk | Surrogate key identifying a specific version |
| customer_id | Source business key                          |
| row_hash    | Detects changes in tracked attributes        |
| valid_from  | Beginning of version validity                |
| valid_to    | End of version validity                      |
| is_current  | Identifies the active version                |
| source_seq  | Source event version                         |
| created_at  | Warehouse ingestion timestamp                |

The surrogate key is critical because multiple historical records share the same business key.

### 7.3 Example historical dimension

| customer_sk | customer_id | City      | Valid from | Valid to   | Current |
| ----------- | ----------- | --------- | ---------- | ---------- | ------- |
| 1           | 101         | Delhi     | Jan 1      | Mar 1      | No      |
| 2           | 101         | Mumbai    | Mar 1      | Jun 1      | No      |
| 3           | 101         | Bangalore | Jun 1      | 9999-12-31 | Yes     |

Historical facts can be associated with the customer attributes that were valid when the facts occurred.

I prefer half-open validity intervals:

Use half-open intervals: **[valid_from, valid_to)**.

This means the start timestamp is inclusive and the end timestamp is exclusive.

It prevents overlapping versions without requiring artificial adjustments such as subtracting one second from the expiry timestamp.

### 7.4 Detect changed attributes efficiently

Suppose the dimension contains 50 tracked columns.

Comparing every column manually makes ETL SQL difficult to maintain.

Instead, compute a deterministic hash of the tracked attributes.

```sql
SHA2(
    COALESCE(customer_name, '<NULL>')
    || '|'
    || COALESCE(email, '<NULL>')
    || '|'
    || COALESCE(city, '<NULL>'),
    256
)
```

If the source hash differs from the current dimension hash, at least one tracked attribute has potentially changed.

| Customer | Target hash | Source hash | Action              |
| -------- | ----------- | ----------- | ------------------- |
| 101      | ABC123      | ABC123      | Ignore              |
| 102      | DEF456      | GHI789      | Create version      |
| 103      | NULL        | JKL456      | Insert new customer |

The preceding hash expression is illustrative. In production, use an unambiguous canonical representation, because delimiter characters and NULL sentinel values may also appear in actual data.

Hashing should account for NULL values, data types, decimal precision, timestamp formatting, character normalization and attribute ordering.

Only historically tracked business attributes should participate in the hash. Including ingestion timestamps or batch IDs would unnecessarily create a new historical version on every load.

AWS demonstrates hash-based change detection and staging-table techniques in its Redshift SCD implementations.

## 8. SCD Type 2 implementation using staging, UPDATE and INSERT

For straightforward SCD Type 2 processing in Redshift, I generally prefer two set-based statements inside a single transaction:

1. Expire the existing version.
2. Insert the replacement version.

A standard MERGE cannot directly perform both actions on the same matched source row.

[data-warehouse-diagram:redshift-scd-publication]

### 8.1 Prepare the incoming dimension data

Assume a staging table contains one eligible change per customer for the current processing window.

```sql
CREATE TEMP TABLE stg_customer_scd (
    customer_id BIGINT NOT NULL,
    customer_name VARCHAR(200),
    email VARCHAR(200),
    city VARCHAR(100),
    row_hash VARCHAR(64),
    source_seq BIGINT NOT NULL,
    effective_at TIMESTAMP NOT NULL,
    operation CHAR(1)
)
DISTSTYLE KEY
DISTKEY (customer_id);
```

The examples in this section assume chronologically ordered business-effective changes, one eligible change per customer per batch, and source sequences that have already been checked against CDC state.

Multiple historical changes per batch require the approach discussed in Section 9.

### 8.2 Classify the incoming changes

```sql
BEGIN;

CREATE TEMP TABLE stg_customer_changes
DISTSTYLE KEY
DISTKEY (customer_id)
AS
SELECT
    s.*,
    t.customer_sk AS existing_sk,

    CASE
        WHEN s.operation = 'D'
             AND t.customer_sk IS NOT NULL
            THEN 'D'

        WHEN s.operation = 'D'
             AND t.customer_sk IS NULL
            THEN 'N'

        WHEN t.customer_sk IS NULL
            THEN 'I'

        WHEN s.row_hash <> t.row_hash
            THEN 'U'

        ELSE 'N'
    END AS change_type

FROM stg_customer_scd s

LEFT JOIN dim_customer t
    ON s.customer_id = t.customer_id
   AND t.is_current = TRUE;
```

This classifies incoming records into four categories:

| Change type | Meaning                   | Target action     |
| ----------- | ------------------------- | ----------------- |
| I           | New customer              | Insert            |
| U           | Existing customer changed | Expire and insert |
| D           | Customer deleted          | Expire            |
| N           | No tracked change         | Ignore            |

This assumes that hashes for active records and incoming upserts are non-null.

The pipeline must also validate that the new effective timestamp is later than the current version's start timestamp before applying an ordinary forward-moving update or delete. Late historical changes need separate handling.

### 8.3 Expire existing versions

```sql
UPDATE dim_customer
SET
    valid_to = s.effective_at,
    is_current = FALSE

FROM stg_customer_changes s

WHERE dim_customer.customer_sk = s.existing_sk
  AND dim_customer.is_current = TRUE
  AND s.change_type IN ('U', 'D');
```

Suppose customer 101 moves from Delhi to Mumbai on March 1.

The existing dimension record becomes:

| SK | Customer | City  | Valid from | Valid to | Current |
| -- | -------- | ----- | ---------- | -------- | ------- |
| 1  | 101      | Delhi | Jan 1      | Mar 1    | False   |

### 8.4 Insert new versions

```sql
INSERT INTO dim_customer (
    customer_id,
    customer_name,
    email,
    city,
    row_hash,
    valid_from,
    valid_to,
    is_current,
    source_seq
)
SELECT
    customer_id,
    customer_name,
    email,
    city,
    row_hash,
    effective_at,
    TIMESTAMP '9999-12-31 00:00:00',
    TRUE,
    source_seq

FROM stg_customer_changes

WHERE change_type IN ('I', 'U');

-- Update CDC state and batch audit here.

COMMIT;
```

The resulting table contains:

| SK | Customer | City   | Valid from | Valid to   | Current |
| -- | -------- | ------ | ---------- | ---------- | ------- |
| 1  | 101      | Delhi  | Jan 1      | Mar 1      | False   |
| 2  | 101      | Mumbai | Mar 1      | 9999-12-31 | True    |

The operations must be atomic. Otherwise, a failure after expiring the old version but before inserting the new version would leave the customer without an active record.

### 8.5 How would you handle source deletes in SCD Type 2?

There are two common approaches.

**Approach A — Expire the active version without inserting another version.**

| Customer | City   | Valid from | Valid to | Current |
| -------- | ------ | ---------- | -------- | ------- |
| 101      | Delhi  | Jan 1      | Mar 1    | False   |
| 101      | Mumbai | Mar 1      | Jun 1    | False   |

Customer 101 was deleted on June 1. Historical records remain available, but there is no current dimension record.

**Approach B — Insert an explicit deleted version.**

This involves an additional `is_deleted` attribute.

| Customer | City   | Valid from | Valid to   | Current | Deleted |
| -------- | ------ | ---------- | ---------- | ------- | ------- |
| 101      | Delhi  | Jan 1      | Mar 1      | False   | False   |
| 101      | Mumbai | Mar 1      | Jun 1      | False   | False   |
| 101      | —      | Jun 1      | 9999-12-31 | True    | True    |

The second approach is useful when deletion itself represents a meaningful business state.

### 8.6 Avoid creating historical versions for unchanged data

Suppose a customer is updated ten times in the source system, but none of the historically tracked attributes changes.

The pipeline should not create ten additional dimension records.

Instead:

```text
Incoming event
      ↓
Compare tracked attribute hash
      ↓
Same hash?
  Yes → Advance CDC state only
  No  → Expire old version and insert new version
```

Notice that the CDC checkpoint should advance even when no new historical version is created.

A separate CDC state table is valuable here because the latest processed event sequence can be newer than the sequence associated with the latest historical dimension version.

## 9. Handling multiple CDC changes per key in SCD Type 2

This is an important distinction between a current-state upsert and historical CDC processing.

Suppose the following events arrive in a single batch:

| Customer | City      | Effective time | Sequence |
| -------- | --------- | -------------- | -------- |
| 101      | Delhi     | 09:00          | 100      |
| 101      | Mumbai    | 10:00          | 101      |
| 101      | Pune      | 11:00          | 102      |
| 101      | Bangalore | 12:00          | 103      |

If we use:

```sql
ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY source_seq DESC
)
```

and keep only the latest record, we lose three historical versions.

This is acceptable for a current-state customer table but incorrect for an SCD Type 2 table that is expected to preserve every business change.

### 9.1 Use LEAD to calculate validity intervals

After deduplicating events by their unique event identity and removing consecutive no-op attribute changes:

```sql
SELECT
    customer_id,
    city,
    effective_at AS valid_from,

    COALESCE(
        LEAD(effective_at) OVER (
            PARTITION BY customer_id
            ORDER BY effective_at, source_seq
        ),
        TIMESTAMP '9999-12-31 00:00:00'
    ) AS valid_to,

    source_seq

FROM stg_customer_events;
```

Output:

| Customer | City      | Valid from | Valid to |
| -------- | --------- | ---------- | -------- |
| 101      | Delhi     | 09:00      | 10:00    |
| 101      | Mumbai    | 10:00      | 11:00    |
| 101      | Pune      | 11:00      | 12:00    |
| 101      | Bangalore | 12:00      | Future   |

This is significantly more efficient than executing one UPDATE and INSERT transaction for every event.

### 9.2 Production implementation

For each affected business key:

1. Retrieve the existing current version.
2. Combine it with new, deduplicated CDC events.
3. Order the changes deterministically.
4. Use `LAG()` to identify repeated attribute states.
5. Remove consecutive no-op changes.
6. Use `LEAD()` to derive the validity end timestamp.
7. Expire the previous current target version.
8. Insert the new historical versions in bulk.
9. Advance the CDC state and batch checkpoint.

Delete events must participate in the interval calculation even if the deleted state is not persisted as a dimension row. Otherwise, an earlier version might incorrectly remain valid after deletion.

If multiple changes have the same effective timestamp, define whether the final state at that timestamp wins or whether source sequence must also form part of the historical validity model.

### 9.3 How would you handle late-arriving historical changes?

Suppose the existing dimension contains:

| City   | Valid from | Valid to |
| ------ | ---------- | -------- |
| Delhi  | Jan 1      | Mar 1    |
| Mumbai | Mar 1      | Future   |

On April 1, the pipeline receives a late-arriving record showing that the customer actually moved to Pune on February 1.

The corrected historical dimension should become:

| City   | Valid from | Valid to |
| ------ | ---------- | -------- |
| Delhi  | Jan 1      | Feb 1    |
| Pune   | Feb 1      | Mar 1    |
| Mumbai | Mar 1      | Future   |

A standard expire-current-and-insert approach will not work here.

Instead, identify the historical interval affected by the late event, split or correct that interval, and recalculate the affected timeline.

For substantial corrections, rebuild the timeline for only the affected business keys rather than rebuilding the entire dimension.

If historical fact records already reference the affected dimension surrogate keys, the pipeline must also determine whether those facts require re-keying or restatement.

For financial reporting where users must reproduce both what was historically true and what the organization knew at a specific time, consider bitemporal modeling rather than ordinary SCD Type 2.

## 10. How do fact tables use SCD Type 2 dimensions?

Suppose a fact table contains historical customer transactions.

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_sk BIGINT,
    customer_id BIGINT,
    transaction_date TIMESTAMP,
    amount DECIMAL(18, 2)
);
```

During fact ingestion, resolve the correct historical customer surrogate key.

```sql
SELECT
    f.transaction_id,
    d.customer_sk,
    f.customer_id,
    f.transaction_date,
    f.amount

FROM stg_transactions f

JOIN dim_customer d
    ON f.customer_id = d.customer_id
   AND f.transaction_date >= d.valid_from
   AND f.transaction_date < d.valid_to;
```

Suppose a customer made three purchases:

| Transaction | Transaction date | Amount  | Resolved city |
| ----------- | ---------------- | ------- | ------------- |
| T1          | Feb 15           | ₹10,000 | Delhi         |
| T2          | Apr 15           | ₹20,000 | Mumbai        |
| T3          | Jul 15           | ₹30,000 | Bangalore     |

Even if the customer currently lives in Bangalore, the historical transactions can still be correctly attributed to the customer's city at the time of each purchase.

After the surrogate key has been resolved, analytical queries can use a simpler equality join:

```sql
SELECT
    d.city,
    SUM(f.amount) AS total_amount
FROM fact_transactions f
JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
GROUP BY d.city;
```

This avoids repeatedly executing expensive temporal range joins during reporting.

## 11. Performance optimization for large-scale incremental loads

Suppose a production table contains 5 billion records, with 10 million CDC events arriving daily.

Running a full refresh would repeatedly process a massive amount of unchanged data.

| Input comparison | Records |
| --- | --- |
| Existing target / full refresh input | 5 billion |
| Daily incoming changes | 10 million |
| Incremental input as a share of full refresh | 0.2% |
| Reduction in incoming record count | 500× |

This compares input counts, not guaranteed runtime or cost improvement. MERGE may still scan substantial portions of the target.

### 11.1 Use bulk COPY instead of individual inserts

Avoid:

```text
For each CDC event:
    Execute JDBC INSERT or UPDATE
```

Prefer:

```text
Collect CDC micro-batch
        ↓
Write Parquet files to S3
        ↓
COPY into staging
        ↓
Deduplicate and validate
        ↓
Set-based MERGE
```

This reduces connection overhead, transaction overhead and small-write inefficiencies.

### 11.2 Choose an appropriate batch size

| Batch frequency    | Advantages                      | Disadvantages                  |
| ------------------ | ------------------------------- | ------------------------------ |
| Every second       | Very low latency                | High transaction overhead      |
| Every minute       | Near-real-time availability     | More frequent merge operations |
| Every 5–15 minutes | Balanced throughput and latency | Moderate delay                 |
| Every hour         | High batching efficiency        | Increased freshness lag        |
| Daily              | Simplest orchestration          | High data latency              |

The optimal batch size depends on the incoming change rate, business SLA, target table size, write contention and available Redshift compute capacity.

For example, at 10 million events per day, assuming uniform arrival:

| Interval   | Approximate events per batch |
| ---------- | ---------------------------- |
| 1 minute   | 6,944                        |
| 5 minutes  | 34,722                       |
| 15 minutes | 104,167                      |
| 1 hour     | 416,667                      |

#### CDC micro-batch sizing example

With 10 million uniformly arriving events per day and 15-minute batches:

| Metric | Estimate |
| --- | --- |
| Average events per batch | 104,167 |
| Batches per day | 96 |
| Average event rate | Approximately 116/sec |
| Average buffering delay | 7.5 minutes |

These estimates exclude processing time, retries and traffic bursts.

### 11.3 Minimize unnecessary updates

Suppose a batch contains 1 million source records, but only 100,000 have actual business attribute changes.

| Batch outcome | Records |
| --- | --- |
| Incoming records | 1,000,000 |
| Unchanged business attributes | 900,000 (90%) |
| Changed business attributes | 100,000 (10%) |

By performing attribute change detection before target modification, the pipeline can avoid unnecessary row rewrites.

For current-state tables, remember that source sequence state may still need to advance even when the business attributes have not changed. A separate, narrow CDC state table can help avoid rewriting a wide target table merely to update its version metadata.

### 11.4 Optimize distribution keys

For large upsert workloads, collocate staging records with the corresponding target records whenever possible.

```sql
DISTKEY (customer_id)
```

However, the target distribution design must also consider analytical query patterns and data skew.

Do not optimize the target exclusively for ingestion if it causes significantly worse reporting performance.

### 11.5 Optimize sort keys

Choose sort keys based on the combined ingestion and analytical workload.

For example:

```sql
SORTKEY (customer_id, valid_from)
```

This may benefit business-key history lookups.

Alternatively:

```sql
SORTKEY (transaction_date)
```

may be preferable for fact tables primarily accessed through date-range filters.

Redshift sort keys are not traditional database indexes, and MERGE is not necessarily a point lookup. A small source batch can still require a large target scan.

### 11.6 Maintain table statistics and storage health

Frequent updates and deletes create obsolete row versions and can increase the unsorted portion of a table.

Redshift provides automatic maintenance capabilities, but large, frequently modified tables should still be monitored.

Useful commands include:

```sql
ANALYZE customers;
```

```sql
VACUUM DELETE ONLY customers;
```

```sql
VACUUM SORT ONLY customers;
```

Run manual maintenance only when monitoring indicates that automatic maintenance is insufficient or query performance is degrading.

```sql
SELECT
    "schema",
    "table",
    size,
    unsorted,
    stats_off,
    skew_rows,
    tbl_rows,
    estimated_visible_rows
FROM svv_table_info
WHERE "table" IN (
    'customers',
    'dim_customer'
);
```

Monitor unsorted data, obsolete rows, stale statistics, and distribution skew.

Loading data in suitable sort-key order can reduce subsequent sorting overhead.

### 11.7 Manage concurrent writers

Two CDC jobs modifying the same target can encounter locking conflicts or inconsistent application behavior.

For example:

```text
Job A: Customer 101 → Sequence 105
Job B: Customer 101 → Sequence 106
```

Without proper coordination, Job A could overwrite Job B's newer state or both jobs could attempt to insert a previously unknown customer.

My preferred implementation is:

- Allow concurrent extraction and S3 staging.
- Serialize conflicting target-table modification transactions.
- Retry transaction conflicts with bounded exponential backoff.
- Use consistent table access ordering across transactions.
- Keep target-modification transactions short.
- Recompute eligibility against committed target state after a transaction retry.

Redshift supports concurrent workloads, but combinations of COPY, INSERT, UPDATE, DELETE and MERGE can introduce lock contention or deadlocks.

### 11.8 When should you rebuild instead of MERGE?

Incremental MERGE is not always the most efficient solution.

Suppose a 1 TB target table needs 700 GB of its data replaced.

In this case, a CTAS-based rebuild followed by a controlled cutover may be faster than modifying 70% of the existing table.

| Percentage of changed data | Candidate approach                       |
| -------------------------- | ---------------------------------------- |
| Less than 1%               | Incremental MERGE                        |
| 1–10%                      | Incremental MERGE                        |
| 10–30%                     | Benchmark MERGE against bulk replacement |
| 30–70%                     | Consider CTAS-based rebuilding           |
| More than 70%              | Rebuild may be advantageous              |

These are illustrative starting points, not official Redshift thresholds. The actual crossover depends on table design, row width, update distribution, available compute, storage and concurrent workloads.

Table replacement also requires careful management of grants, dependent views, constraints, concurrent writes and the cutover procedure.

## 12. Data quality and reconciliation

Incremental ingestion is incomplete without validating the resulting data.

### 12.1 Validate business key uniqueness

```sql
SELECT
    customer_id,
    COUNT(*)
FROM customers
GROUP BY customer_id
HAVING COUNT(*) > 1;
```

Expected result: zero rows.

### 12.2 Validate SCD current records

An active business key should not have multiple current versions.

```sql
SELECT
    customer_id,
    COUNT(*) AS active_versions
FROM dim_customer
WHERE is_current = TRUE
GROUP BY customer_id
HAVING COUNT(*) > 1;
```

Expected result: zero rows.

A deleted customer may legitimately have zero current versions, depending on the deletion model.

### 12.3 Validate historical intervals

```sql
SELECT *
FROM dim_customer
WHERE valid_from >= valid_to;
```

Expected result: zero rows for the non-zero-duration interval model.

### 12.4 Detect overlapping SCD versions

```sql
WITH historical_versions AS (
    SELECT
        customer_id,
        customer_sk,
        valid_from,
        valid_to,

        MAX(valid_to) OVER (
            PARTITION BY customer_id
            ORDER BY valid_from, customer_sk
            ROWS BETWEEN UNBOUNDED PRECEDING
                     AND 1 PRECEDING
        ) AS previous_max_valid_to

    FROM dim_customer
)

SELECT *
FROM historical_versions
WHERE valid_from < previous_max_valid_to;
```

Expected result: zero rows.

Using the maximum preceding validity end also detects overlaps caused by long historical intervals spanning several subsequent records.

### 12.5 Reconcile batch processing counts

Consider a current-state CDC batch of 1 million events.

#### Example CDC batch reconciliation

| Mutually exclusive event outcome | Count |
| --- | --- |
| Inserts | 200,000 |
| Updates | 550,000 |
| Deletes | 100,000 |
| Duplicates | 80,000 |
| Stale events | 50,000 |
| Rejected events | 20,000 |
| Total incoming | 1,000,000 |

**Applied: 850,000. Not applied: 150,000.**

The reconciliation rule is:

**Incoming = Inserts + Updates + Deletes + Duplicates + Stale events + Rejected events.**

In a real pipeline, also track superseded events and valid no-op events separately if those categories apply.

These must be mutually exclusive classifications so that the reconciliation does not double-count events.

Financial pipelines should additionally validate amounts, account balances, transaction totals and source-to-target control totals.

## 13. Production monitoring and troubleshooting

| Metric                     | What it indicates               |
| -------------------------- | ------------------------------- |
| CDC replication lag        | Source-to-warehouse delay       |
| Batch duration             | Ingestion efficiency            |
| COPY duration              | File-loading performance        |
| MERGE duration             | Target modification performance |
| Source event count         | Incoming workload               |
| Applied record count       | Actual changes                  |
| Duplicate count            | Replay or delivery behavior     |
| Stale event count          | Ordering problems               |
| Rejected records           | Data quality problems           |
| Lock wait time             | Concurrent write contention     |
| Deleted-row accumulation   | Storage maintenance requirement |
| SCD overlap count          | Historical data corruption      |
| Current-version duplicates | Dimension integrity failure     |

Useful Redshift system views include:

| System view             | Purpose                        |
| ----------------------- | ------------------------------ |
| `SYS_QUERY_HISTORY`     | Query execution history        |
| `SYS_QUERY_DETAIL`      | Detailed execution information |
| `SYS_LOAD_HISTORY`      | COPY and load history          |
| `SYS_LOAD_ERROR_DETAIL` | Load failures                  |
| `SVV_TABLE_INFO`        | Table storage and statistics   |
| `SVV_TRANSACTIONS`      | Active transactions and locks  |

For example:

```sql
SELECT
    query_id,
    query_type,
    status,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    queue_time / 1000000.0 AS queue_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    start_time
FROM sys_query_history
WHERE start_time >= DATEADD(hour, -24, GETDATE())
ORDER BY elapsed_time DESC;
```

This helps distinguish whether a slow ingestion operation is caused by queueing, SQL execution or broader workload contention.

## 14. Real-world enterprise implementation

Consider a financial services company with the following requirements.

| Requirement            | Value                     |
| ---------------------- | ------------------------- |
| Source databases       | PostgreSQL and Oracle     |
| Existing warehouse     | 20 TB                     |
| Customer dimension     | 100 million customers     |
| Transaction fact table | 5 billion records         |
| Incoming CDC           | 20 million events/day     |
| Freshness SLA          | 15 minutes                |
| Historical reporting   | Required                  |
| Delete propagation     | Required                  |
| Recovery               | Replay without duplicates |

I would implement the following architecture.

[data-warehouse-diagram:redshift-incremental-platform]

### 14.1 Airflow DAG design

```python
(
    extract_or_discover_batch
    >> validate_batch_manifest
    >> create_staging
    >> copy_from_s3
    >> validate_raw_records
    >> deduplicate_events
    >> apply_transaction
    >> reconcile_target
    >> advance_external_checkpoint
    >> cleanup_staging
)
```

The `apply_transaction` task should handle target modifications, CDC state updates, critical transactional validations and successful batch audit recording within one transaction.

If temporary tables are used, the related steps must execute within a shared database session; alternatively, use persistent batch-isolated staging tables.

For the 15-minute SLA, I would initially use five-minute ingestion windows, leaving sufficient time for processing, validation and retries. This choice would then be validated through load testing.

### 14.2 Separate processing strategies by table type

| Table                         | Loading strategy                              |
| ----------------------------- | --------------------------------------------- |
| Customer current state        | Sequence-aware MERGE                          |
| Customer historical dimension | SCD Type 2                                    |
| Financial transactions        | Append with event-level deduplication         |
| Account current balance       | CDC-based upsert                              |
| Account balance history       | Historical snapshots or temporal model        |
| Deleted customer state        | Tombstone table                               |
| Aggregated KPIs               | Incremental aggregation or materialized views |
| Audit tables                  | Append-only batch records                     |

A single generic upsert implementation should not be blindly applied to every table. The loading strategy must reflect the business meaning of the data.

## 15. Choosing the right loading strategy

| Requirement                             | Recommended approach                        |
| --------------------------------------- | ------------------------------------------- |
| Append-only records                     | COPY / INSERT                               |
| Latest state only                       | MERGE                                       |
| Full-row replacement                    | MERGE REMOVE DUPLICATES                     |
| Mixed inserts, updates and hard deletes | Transactional DELETE + MERGE with CDC state |
| Replay-safe current state               | Sequence-aware MERGE with tombstones        |
| Historical attribute changes            | SCD Type 2                                  |
| Multiple historical changes per batch   | LAG/LEAD interval generation                |
| Late historical changes                 | Rebuild affected historical timelines       |
| Full event history                      | Append-only event table                     |
| Very large percentage of changed rows   | Benchmark CTAS rebuild                      |
| Financial audit history                 | Immutable events plus temporal modeling     |

## 16. Key questions and answers

| Question                                              | Answer                                                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Does MERGE enforce primary key uniqueness?            | No. The pipeline must ensure uniqueness.                                                     |
| Can multiple source rows update the same target row?  | No. MERGE fails on ambiguous matches.                                                        |
| Does MERGE automatically remove duplicate CDC events? | No. Deduplicate before applying changes.                                                     |
| Is MERGE automatically idempotent?                    | No. Version checks and checkpoint management are required.                                   |
| Can MERGE handle deletes?                             | Yes, but Redshift's branch syntax restricts mixed conditional operations.                    |
| Can you implement SCD Type 2 with a simple MERGE?     | Not directly when a matched event must both expire an existing row and insert a replacement. |
| Should SCD Type 2 keep only the latest CDC event?     | No, when intermediate changes must be preserved.                                             |
| What happens if an old event arrives after a delete?  | A tombstone or separate CDC state prevents resurrection.                                     |
| Should staging and target use the same DISTKEY?       | Generally beneficial for large joins when the distribution design is appropriate.            |
| Why not use row-by-row updates?                       | They introduce excessive transaction and execution overhead.                                 |
| Can MERGE eliminate the need for VACUUM?              | No. Frequent modifications can still create obsolete row versions.                           |
| How do you prevent overlapping historical records?    | Half-open intervals, deterministic ordering, atomic updates and validation.                  |

## 17. Interview-ready answer

If I were implementing incremental loading and upserts in Amazon Redshift, I would design a CDC-based micro-batch architecture using immutable S3 storage, staging tables, and set-based SQL operations.

I would capture inserts, updates and deletes using a log-based CDC mechanism such as Debezium or AWS DMS. Incoming data would be written to S3 and bulk-loaded into Redshift staging tables using COPY.

Before applying changes, I would validate the data, deduplicate events and use source transaction sequences to identify valid updates. For current-state tables, I would use MERGE to perform bulk upserts. Since Redshift MERGE fails when multiple source records match the same target record, I would ensure staging contains one eligible record per business key.

For delete processing, I would either maintain soft-delete tombstones or use a separate CDC state table with hard deletes. This would prevent delayed or replayed events from resurrecting deleted records.

To guarantee idempotency, I would use deterministic batch IDs, event identifiers, source sequence checks and transactional checkpoint metadata. Target modifications and successful batch audit records would be committed together, while external offsets would advance only after a successful warehouse commit.

For SCD Type 2 dimensions, I would use surrogate keys, effective start and end timestamps, current flags and deterministic hashes to detect attribute changes. I would expire existing versions and insert new versions within a single transaction. If multiple historical changes arrive within a batch, I would use window functions such as LAG and LEAD to generate validity intervals without losing intermediate states.

Finally, I would optimize performance through bulk COPY, collocated distribution keys, appropriate sort keys, reasonable micro-batch sizing, change detection, workload isolation and monitoring of table maintenance.

**The key objective is not merely to perform upserts efficiently, but to build an incremental ingestion framework that is scalable, transactionally consistent, replay-safe, historically accurate and recoverable under production failures.**
