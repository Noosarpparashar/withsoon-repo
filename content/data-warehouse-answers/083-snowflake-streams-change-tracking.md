# What are Snowflake Streams, and how do they implement change tracking?

A **Snowflake Stream is a change data capture (CDC) object that tracks changes made to a source object between two transactional points in time.**

## 1. What are Snowflake Streams?

Instead of scanning an entire table every time an ETL pipeline runs, a stream allows downstream processes to identify incremental changes, including:

- Newly inserted records.
- Updated records.
- Deleted records.
- Metadata associated with changed records.

Streams are particularly useful for incremental ETL/ELT pipelines, real-time analytics, data warehouse synchronization, audit workflows, and maintaining downstream tables.

Snowflake Streams are commonly combined with Snowflake Tasks to build automated incremental data pipelines.

[data-warehouse-diagram:sf-stream-pipeline]

### Traditional processing vs stream-based processing

Suppose a customer table contains 100 million records, but only 50,000 records change every hour.

| Parameter                   | Full-load processing       | Stream-based processing      |
| --------------------------- | -------------------------- | ---------------------------- |
| Records logically processed | 100 million                | 50,000 changes               |
| Processing method           | Full refresh or comparison | Incremental CDC              |
| Compute requirement         | Generally high             | Generally lower              |
| Processing latency          | Higher                     | Lower                        |
| Delete detection            | Requires additional logic  | Native with standard streams |
| Watermark management        | Custom implementation      | Managed stream offset        |
| Downstream synchronization  | Expensive at scale         | Incremental                  |

In this example, the logical change volume is 2,000 times smaller than the complete dataset. However, actual compute savings depend on the change distribution, source micro-partitions, target table design, and execution plan.

## 2. Does a stream physically store changed data?

**No. A Snowflake Stream does not physically maintain a separate copy of changed records.**

A stream primarily maintains a transactional offset pointing to a version of its source object.

Snowflake implements change tracking using:

- Source table version history.
- Historical micro-partition data.
- Hidden change-tracking metadata columns.
- The transactional offset maintained by the stream.

When the first stream is created on a standard table, Snowflake enables the necessary change-tracking infrastructure if it is not already enabled.

When a stream is queried, Snowflake derives the changed records using the source object's historical data and change-tracking information.

[data-warehouse-diagram:sf-stream-offset-storage]

The stream stores a source position rather than an independent change table. Native standard-table examples and Iceberg/external-table examples have different source contracts.

### Does this mean streams are completely free?

No. Streams have several indirect costs.

| Cost component            | Explanation                                                |
| ------------------------- | ---------------------------------------------------------- |
| Stream object             | Minimal metadata storage                                   |
| Change-tracking columns   | Additional source table metadata                           |
| Historical data retention | Historical micro-partitions may need to be retained longer |
| Stream consumption        | Compute credits for querying and processing changes        |
| Downstream processing     | Compute and storage for MERGE, INSERT and other operations |

Creating multiple streams is relatively inexpensive compared with maintaining multiple physical CDC tables. However, a consumer that falls significantly behind can increase historical storage retention costs.

### Snowflake Streams vs Kafka

Since both technologies are associated with offsets and incremental processing, it is important to understand their differences.

| Feature               | Snowflake Streams                | Apache Kafka                  |
| --------------------- | -------------------------------- | ----------------------------- |
| Storage               | Source history and metadata      | Physical event log            |
| Offset                | Transactional source version     | Position within a partition   |
| Change representation | Usually net row-level changes    | Individual published events   |
| Consumer isolation    | Separate streams                 | Separate consumer groups      |
| Replay                | Available historical versions    | Retained log records          |
| Ordering              | No guaranteed event sequence     | Ordering within a partition   |
| Retention             | Source history retention         | Topic retention configuration |
| Primary purpose       | Incremental warehouse processing | Distributed event streaming   |

**Snowflake Streams should not be treated as a replacement for an immutable event log such as Kafka.**

## 3. How do Snowflake Stream offsets work?

A stream offset represents the transactional point from which the next set of changes should be calculated.

Unlike Kafka, it is not an incrementing message number that a consumer commits for each partition. It is a position in the version history of a Snowflake source object.

The snippets are independent teaching scenarios, not one sequential deployment script. Create named schemas/tables and the ETL_WH warehouse where referenced, use required owner/task/monitor privileges and fully qualify production names. Each operation example assumes its stated initial source/offset fixture; Section 5 is not a continuation of every prior update. Verify historical source data and change tracking before using historical offsets.

### Step 1: Create a source table

```sql
CREATE TABLE customers (
    customer_id NUMBER,
    customer_name VARCHAR(100),
    city VARCHAR(100)
);
```

### Step 2: Insert initial data

```sql
INSERT INTO customers VALUES
    (101, 'Rahul', 'Delhi'),
    (102, 'Aman', 'Mumbai');
```

### Step 3: Create a stream

```sql
CREATE STREAM customers_stream
ON TABLE customers;
```

By default, the stream starts tracking from the current source version. Existing records are not automatically returned as new inserts.

```sql
SELECT * FROM customers_stream;
```

Expected result: zero records.

### Step 4: Modify the source table

```sql
INSERT INTO customers VALUES
    (103, 'Priya', 'Bangalore');

UPDATE customers
SET city = 'Pune'
WHERE customer_id = 101;

DELETE FROM customers
WHERE customer_id = 102;
```

The source table changes, but the stream offset remains at its original position.

### Step 5: Query the stream

```sql
SELECT
    customer_id,
    customer_name,
    city,
    METADATA$ACTION,
    METADATA$ISUPDATE,
    METADATA$ROW_ID
FROM customers_stream;
```

Illustrative result, with simplified row IDs:

| ID  | Name  | City      | ACTION | ISUPDATE | ROW_ID |
| --- | ----- | --------- | ------ | -------- | ------ |
| 103 | Priya | Bangalore | INSERT | FALSE    | R3     |
| 101 | Rahul | Delhi     | DELETE | TRUE     | R1     |
| 101 | Rahul | Pune      | INSERT | TRUE     | R1     |
| 102 | Aman  | Mumbai    | DELETE | FALSE    | R2     |

Querying the stream repeatedly returns the same changes, provided no additional source changes occur and no consuming transaction advances its offset.

[data-warehouse-diagram:sf-stream-offset-timeline]

### Creating a stream from a historical offset

Snowflake supports initializing a stream at an earlier available transactional position.

```sql
CREATE STREAM customers_recovery_stream
ON TABLE customers
AT (OFFSET => -3600);
```

This attempts to create a stream starting one hour in the past.

You can also initialize a stream using an existing stream's position:

```sql
CREATE STREAM customers_second_stream
ON TABLE customers
AT (STREAM => 'CUSTOMERS_STREAM');
```

This is useful when adding another consumer that needs to begin from the same checkpoint.

Historical creation requires the corresponding source history and change-tracking metadata to remain available.

## 4. What are standard, append-only, and insert-only streams?

Snowflake provides three primary stream modes.

| Feature                | Standard                | Append-only                   | Insert-only                  |
| ---------------------- | ----------------------- | ----------------------------- | ---------------------------- |
| Inserts                | Yes                     | Yes                           | Yes                          |
| Updates                | Yes                     | No                            | No row-level update tracking |
| Deletes                | Yes                     | No                            | No                           |
| Truncate tracking      | Yes                     | No                            | No row-level delete tracking |
| Net change calculation | Yes                     | No                            | No                           |
| Typical source         | Native mutable tables   | Native append-oriented tables | External tables              |
| Processing overhead    | Relatively higher       | Lower                         | Workload dependent           |
| Primary use case       | CDC and synchronization | Event ingestion               | External file ingestion      |

Exact support depends on source type, Iceberg specification, catalog and write engine.

[data-warehouse-diagram:sf-stream-modes]

### 4.1 Standard streams

A standard stream is the default stream type.

It is suitable for tables where existing records can be updated or deleted.

```sql
CREATE STREAM orders_stream
ON TABLE orders
APPEND_ONLY = FALSE;
```

Equivalent to:

```sql
CREATE STREAM orders_stream
ON TABLE orders;
```

Common use cases include customer dimensions, financial loan accounts, order management systems, inventory systems, and CRM synchronization.

#### Important: Standard streams return net changes

Consider the following operations occurring before the stream is consumed.

| Operation | Customer ID | Balance |
| --------- | ----------- | ------- |
| INSERT    | 101         | ₹10,000 |
| UPDATE    | 101         | ₹15,000 |
| UPDATE    | 101         | ₹20,000 |

The stream returns the net new row:

| Customer ID | Balance | ACTION | ISUPDATE |
| ----------- | ------- | ------ | -------- |
| 101         | ₹20,000 | INSERT | FALSE    |

It does not return all three individual operations.

Similarly:

```sql
INSERT INTO customers VALUES
    (200, 'John', 'Delhi');

DELETE FROM customers
WHERE customer_id = 200;
```

If both operations happen within the same unconsumed interval, the standard stream does not return a record for customer 200.

There is no net change in the table.

[data-warehouse-diagram:sf-stream-net-changes]

This is an extremely important distinction when designing audit systems.

### 4.2 Append-only streams

An append-only stream tracks inserted rows without performing the same net update/delete reconciliation as a standard stream.

```sql
CREATE STREAM transaction_stream
ON TABLE raw_transactions
APPEND_ONLY = TRUE;
```

Ideal workloads include:

- Kafka events loaded into Snowflake.
- Application activity logs.
- Clickstream events.
- IoT telemetry.
- Immutable financial transaction events.
- API ingestion tables.

For example, suppose 10 rows are inserted and five of those rows are deleted before consumption.

[data-warehouse-diagram:sf-stream-append-comparison]

This ten-insert/five-delete example assumes newly inserted rows in a standard native Snowflake table. Do not generalize it to every Iceberg version/write pattern.

Append-only streams can perform better because they do not need to reconcile deleted and inserted row versions to construct a complete delta.

#### Production consideration: CDC events in an append-only table

Suppose Kafka delivers Debezium CDC events into a raw Snowflake table.

```json
{
  "customer_id": 101,
  "operation": "u",
  "before": {
    "city": "Delhi"
  },
  "after": {
    "city": "Pune"
  },
  "source_lsn": 984234
}
```

Although this event represents an UPDATE in PostgreSQL, it is physically inserted as a new row into the Snowflake raw table.

An append-only stream is therefore appropriate for this table.

The distinction is:

- **Source database operation:** UPDATE.
- **Snowflake raw table operation:** INSERT.
- **Downstream curated table operation:** UPDATE or MERGE.

The stream tracks physical inserted event rows; downstream code interprets the source operation. APPEND_ONLY on the stream does not enforce immutability of its source table. Retain stable event identity, complete tenant/source scope, ordered source log coordinates and original payloads; protect raw-event mutation/retention separately.

[data-warehouse-diagram:sf-stream-event-envelope]

### 4.3 Insert-only streams

Insert-only streams are primarily intended for external data sources, such as external tables.

```sql
CREATE STREAM external_orders_stream
ON EXTERNAL TABLE external_orders
INSERT_ONLY = TRUE;
```

Suppose an external table references the following S3 files:

[data-warehouse-diagram:sf-stream-external-files]

When another file is added and the external table metadata reflects the addition:

```text
orders_004.parquet
```

The insert-only stream can expose rows from that newly registered file.

However, if an existing file is removed, the stream does not generate equivalent row-level DELETE events.

If a file is overwritten, its replacement may be interpreted as newly added data rather than a precise comparison of old and new rows.

#### Production considerations

Use immutable file names, ensure external table metadata refreshes reliably, and maintain a file-level or business-key deduplication mechanism.

Do not rely on an insert-only stream for accurate row-level synchronization of mutable external datasets.

Externally managed Iceberg v3 supports standard and insert-only streams under documented requirements. Correct external row-ID handling is necessary for standard change tracking, and MAX_DATA_EXTENSION_TIME_IN_DAYS does not extend externally managed v3 history. Snapshot retention must be managed appropriately in the external system. See [Iceberg v3 support](https://docs.snowflake.com/en/user-guide/tables-iceberg-v3-specification-support).

## 5. How are UPDATE and DELETE operations represented?

A Snowflake standard stream exposes three important metadata columns.

| Metadata column     | Description                                       |
| ------------------- | ------------------------------------------------- |
| `METADATA$ACTION`   | INSERT or DELETE                                  |
| `METADATA$ISUPDATE` | Indicates whether a row belongs to an update pair |
| `METADATA$ROW_ID`   | Snowflake-generated row identifier                |

There is no separate `UPDATE` value in `METADATA$ACTION`.

### 5.1 INSERT operation

```sql
INSERT INTO customers VALUES
    (104, 'Vikram', 'Patna');
```

Stream output:

| ID  | Name   | City  | ACTION | ISUPDATE |
| --- | ------ | ----- | ------ | -------- |
| 104 | Vikram | Patna | INSERT | FALSE    |

### 5.2 UPDATE operation

Suppose customer 101 already exists at the stream's offset.

```sql
UPDATE customers
SET city = 'Hyderabad'
WHERE customer_id = 101;
```

Snowflake represents the update using two records.

[data-warehouse-diagram:sf-stream-update-pair]

Both records describe the same logical source row before and after its update.

This representation allows downstream systems to access both the previous and new values.

### 5.3 DELETE operation

```sql
DELETE FROM customers
WHERE customer_id = 104;
```

Assuming customer 104 existed when the stream interval began:

| ID  | Name   | City  | ACTION | ISUPDATE |
| --- | ------ | ----- | ------ | -------- |
| 104 | Vikram | Patna | DELETE | FALSE    |

### 5.4 Distinguishing operations

```sql
SELECT
    *,
    CASE
        WHEN METADATA$ACTION = 'INSERT'
             AND NOT METADATA$ISUPDATE
            THEN 'NEW_INSERT'

        WHEN METADATA$ACTION = 'INSERT'
             AND METADATA$ISUPDATE
            THEN 'UPDATE_AFTER'

        WHEN METADATA$ACTION = 'DELETE'
             AND METADATA$ISUPDATE
            THEN 'UPDATE_BEFORE'

        WHEN METADATA$ACTION = 'DELETE'
             AND NOT METADATA$ISUPDATE
            THEN 'DELETE'
    END AS change_type
FROM customers_stream;
```

### 5.5 What is METADATA$ROW_ID?

`METADATA$ROW_ID` identifies a source row independently of its business key.

It can help associate the before and after versions of an updated row.

However, it should not be confused with a globally unique event ID or an application primary key. Its stability has limitations, including when change tracking is disabled and subsequently enabled.

Use the complete stable business key for synchronization. METADATA$ROW_ID is neither an authoritative event sequence nor a globally scoped event identity; distinguish equal row identity from ordered source changes.

[data-warehouse-diagram:sf-stream-row-identity]

## 6. When does a stream offset advance?

This is one of the most important Snowflake Streams interview questions.

**A stream offset advances when the stream is consumed by a qualifying DML transaction that commits successfully. A SELECT statement alone does not advance the offset.**

### 6.1 Operations that advance the offset

| Operation                                    | Offset advances? |
| -------------------------------------------- | ---------------- |
| `SELECT * FROM stream`                       | No               |
| `SELECT COUNT(*) FROM stream`                | No               |
| `INSERT INTO target SELECT ... FROM stream`  | Yes, on commit   |
| `MERGE INTO target USING stream`             | Yes, on commit   |
| `CREATE TABLE AS SELECT ... FROM stream`     | Yes, on success  |
| `COPY INTO location FROM (...)` using stream | Yes, on success  |
| DML followed by ROLLBACK                     | No               |
| Failed consuming transaction                 | No               |
| `SYSTEM$STREAM_HAS_DATA()`                   | No               |

CTAS and COPY INTO location can also consume a stream, but they are not interchangeable with target DML inside a larger atomic transaction. DDL can implicitly commit, and external files/API effects require their own replay-safe delivery contract. Precreate staging before transactional consumption where appropriate.

[data-warehouse-diagram:sf-stream-consumption]

### 6.2 Reading without consuming

```sql
SELECT * FROM customers_stream;

SELECT * FROM customers_stream;

SELECT COUNT(*) FROM customers_stream;
```

None of these statements consumes the stream.

This allows engineers to inspect pending changes, debug transformations and validate data without losing their current position.

### 6.3 Consuming through INSERT

Create a table to store change records:

```sql
CREATE TABLE customer_change_log (
    customer_id NUMBER,
    customer_name VARCHAR,
    city VARCHAR,
    action VARCHAR,
    is_update BOOLEAN,
    row_id VARCHAR,
    processed_at TIMESTAMP_LTZ
);
```

Consume the stream:

```sql
INSERT INTO customer_change_log (
    customer_id, customer_name, city, action, is_update, row_id, processed_at
)
SELECT
    customer_id,
    customer_name,
    city,
    METADATA$ACTION,
    METADATA$ISUPDATE,
    METADATA$ROW_ID,
    CURRENT_TIMESTAMP()
FROM customers_stream;
```

After a successful commit:

```sql
SELECT * FROM customers_stream;
```

The stream returns no records if the source has not changed again.

### 6.4 What happens if a transaction fails?

Consider:

```sql
BEGIN TRANSACTION;

INSERT INTO customer_change_log (
    customer_id, customer_name, city, action, is_update, row_id, processed_at
)
SELECT
    customer_id,
    customer_name,
    city,
    METADATA$ACTION,
    METADATA$ISUPDATE,
    METADATA$ROW_ID,
    CURRENT_TIMESTAMP()
FROM customers_stream;

ROLLBACK;
```

After the rollback:

- The change-log inserts are rolled back.
- The stream offset remains unchanged.
- The original CDC records remain available for retry.

A failed statement does not necessarily roll back earlier successful statements in an explicit transaction. Handle exceptions with an appropriate ROLLBACK and propagate the error; successful consumption/audit/required rejection writes need the intended commit boundary.

[data-warehouse-diagram:sf-stream-rollback]

### 6.5 Does the offset advance to the transaction start or commit time?

For an explicit consuming transaction, the change interval ends at the transactional point when the transaction began.

Consider the following illustrative timeline:

[data-warehouse-diagram:sf-stream-transaction-boundary]

At 10:10, when the transaction commits, the stream advances to the position associated with 10:05.

The new source insert committed at 10:06 is not lost. It remains eligible for the next consumption cycle.

This allows source-table ingestion to continue while downstream CDC processing takes place.

### 6.6 What happens if only some stream records are selected?

Consider a stream containing 1,000 changed records.

```sql
INSERT INTO customer_target
SELECT
    customer_id,
    customer_name,
    city
FROM customers_stream
WHERE city = 'Delhi';
```

Suppose only 200 records match the condition.

| Metric                               | Records |
| ------------------------------------ | ------- |
| Pending stream records               | 1,000   |
| Records matching the filter          | 200     |
| Records inserted into target         | 200     |
| Records covered by consumed interval | 1,000   |
| Remaining records from that interval | 0       |

**The stream offset advances for the entire interval, not just the 200 records selected by the filter.**

The remaining 800 records are no longer pending in that stream.

[data-warehouse-diagram:sf-stream-filter-boundary]

The same issue applies when consuming a stream using `LIMIT`.

If multiple downstream operations require different subsets of the same change data, use separate streams, a durable staging table, or multiple DML operations inside a single explicit transaction.

## 7. What happens when multiple consumers use the same stream?

A Snowflake Stream has one shared offset.

It does not maintain separate consumer-group offsets like Kafka.

### 7.1 Incorrect architecture: Multiple independent consumers sharing one stream

[data-warehouse-diagram:sf-stream-shared-stream]

Illustrative sequential execution, assuming no additional source changes.

Consumer A advances the offset when it commits.

Consumers B and C cannot independently consume the same original change interval afterward.

If new source changes arrive, they might consume a different interval, leading to inconsistent downstream datasets.

### 7.2 Recommended architecture: One stream per independent consumer

```sql
CREATE STREAM customers_bi_stream
ON TABLE customers;

CREATE STREAM customers_risk_stream
ON TABLE customers;

CREATE STREAM customers_audit_stream
ON TABLE customers;
```

Each stream has an independent offset and schedule/deadline. Application/task retry behavior must still be designed; separate streams do not themselves deduplicate upstream events.

[data-warehouse-diagram:sf-stream-independent-consumers]

This is Snowflake's recommended architecture for independent consumers.

### 7.3 Can multiple DML statements consume the same stream?

Yes, when executed inside one explicit transaction.

```sql
BEGIN TRANSACTION;

INSERT INTO target_a
SELECT customer_id, customer_name, city
FROM customers_stream
WHERE METADATA$ACTION = 'INSERT';

INSERT INTO target_b
SELECT customer_id, customer_name, city
FROM customers_stream
WHERE METADATA$ACTION = 'INSERT';

COMMIT;
```

Both DML statements see the same change interval.

The stream advances only when the transaction commits.

Snowflake locks the stream during the consuming transaction, preventing competing consumers from independently advancing its position.

This couples target availability and transaction duration. Preserve required deletes/rejects too: these demonstration INSERTs project only INSERT records and are not full table synchronization. Use a controlled consuming transaction, not competing independent readers as a work queue.

[data-warehouse-diagram:sf-stream-transaction-fanout]

### 7.4 Alternative: Materialize changes once and distribute them

For many independent consumers, consider persistent batch-identified CDC staging with durable downstream checkpoints.

[data-warehouse-diagram:sf-stream-durable-fanout]

This architecture provides better replay capabilities, longer retention, easier debugging and operational decoupling.

The trade-off is additional storage and responsibility for downstream checkpoint management.

Also, persisting a standard stream's output does not recover intermediate source events that were already collapsed into its net delta.

## 8. What causes a stream to become stale?

A stream becomes stale when the historical information required to reconstruct its unconsumed changes is no longer available.

A stream does not own a separate durable change log. Its ability to return changes depends on the required retained history.

[data-warehouse-diagram:sf-stream-staleness]

### Example

Suppose a stream was last consumed on December 1, and its effective historical retention window is 14 days.

After the staleness deadline, the stream can no longer be relied upon. Historical data might remain accessible briefly, but it can disappear at any time.

Once the stream is actually stale, the missing changes cannot be consumed through that stream.

### 8.1 Important retention parameters

#### DATA_RETENTION_TIME_IN_DAYS

Controls the normal Time Travel history retention of the source table.

```sql
ALTER TABLE customers
SET DATA_RETENTION_TIME_IN_DAYS = 7;
```

The permitted retention period depends on the Snowflake edition and table type.

#### MAX_DATA_EXTENSION_TIME_IN_DAYS

Controls how far Snowflake may extend source-data retention to protect an unconsumed stream.

```sql
ALTER TABLE customers
SET MAX_DATA_EXTENSION_TIME_IN_DAYS = 14;
```

The default maximum extension setting is 14 days. Snowflake can retain additional history when needed to protect eligible streams.

The effective deadline is generally determined by the greater of these two retention settings, rather than their sum. Streams on shared objects have additional restrictions.

### Worked retention estimate

[data-warehouse-diagram:sf-stream-retention-model]

For the simplified eligible-native-table example, max(one-day retention, 14-day extension setting) is a 14-day window. At three days since the reference consumption, arithmetic headroom is 11 days. This is not a recovery guarantee or an exact production deadline: use actual STALE_AFTER, source type, access permissions and retention state.

### 8.2 Common causes of staleness

| Cause                          | Explanation                                    |
| ------------------------------ | ---------------------------------------------- |
| Suspended tasks                | No process consumes the stream                 |
| Long-running pipeline failures | Offset repeatedly fails to advance             |
| Insufficient retention         | Required source history expires                |
| Inactive consumers             | Changes remain unprocessed for too long        |
| SELECT-only inspection         | Reading does not advance the offset            |
| Source object replacement      | Original history or object association is lost |
| Shared source retention        | Consumer may not control retention settings    |

Source replacement is particularly dangerous.

```sql
CREATE OR REPLACE TABLE customers (
    customer_id NUMBER,
    customer_name VARCHAR,
    city VARCHAR
);
```

Even though the new table has the same name, it is a different underlying object. Existing streams are not automatically associated with the replacement table's history.

Incompatible schema changes can also break stream queries, even without ordinary time-based staleness.

### 8.3 How do you identify stale streams?

```sql
SHOW STREAMS IN ACCOUNT;
```

Important output columns include:

| Column           | Purpose                                       |
| ---------------- | --------------------------------------------- |
| `name`           | Stream name                                   |
| `table_name`     | Source object                                 |
| `mode`           | Stream mode                                   |
| `stale`          | Expected staleness status                     |
| `stale_after`    | Predicted staleness deadline                  |
| `invalid_reason` | Reason the stream is invalid, when applicable |

You can immediately query the SHOW command output:

```sql
SELECT
    "database_name",
    "schema_name",
    "name",
    "table_name",
    "stale",
    "stale_after",
    DATEDIFF(
        'minute',
        CURRENT_TIMESTAMP(),
        "stale_after"
    ) AS minutes_until_stale
FROM TABLE(RESULT_SCAN(LAST_QUERY_ID()))
ORDER BY minutes_until_stale ASC NULLS FIRST;
```

Run SHOW and RESULT_SCAN consecutively in the same session; an intervening command changes LAST_QUERY_ID(). NULL deadlines and inaccessible retention metadata need separate investigation, rather than assuming a stream is healthy. A future deadline does not revive a stream that is already stale.

For account-level historical monitoring, Snowflake also provides:

```sql
SELECT *
FROM SNOWFLAKE.ACCOUNT_USAGE.STREAMS
WHERE DELETED IS NULL;
```

Account Usage views can have reporting latency. For urgent operational decisions, use `SHOW STREAMS` or `DESCRIBE STREAM` directly.

### 8.4 How do you prevent stream staleness?

One useful system function is:

```sql
SELECT SYSTEM$STREAM_HAS_DATA(
    'CUSTOMERS_STREAM'
);
```

This returns a Boolean indicating whether changes may be available.

Important characteristics:

- It does not consume the stream.
- It is designed to avoid false negatives for valid streams.
- It may return true even when the stream contains no rows.
- If the stream is empty and the function returns false, calling it helps prevent staleness.

If unconsumed data exists, merely calling this function does not replace actual consumption.

Other preventive measures include frequent consumption, task failure alerts, appropriate retention settings, independent consumer monitoring, avoiding unnecessary source replacement, and retaining upstream CDC events for disaster recovery.

### 8.5 How do you recover a stale stream?

Once a stream is truly stale, its unavailable historical delta cannot be recovered simply by resetting its offset.

A recovery process should look like this:

[data-warehouse-diagram:sf-stream-stale-recovery]

Recreating the stream is straightforward:

```sql
CREATE OR REPLACE STREAM customers_stream
ON TABLE customers;
```

However, this only establishes a new tracking position. It does not automatically repair missing downstream data.

For a financial data warehouse, skipping the lost interval could lead to incorrect outstanding balances, missing payments or inaccurate loan delinquency metrics.

A full reconciliation or upstream replay is therefore essential.

## 9. How would you implement an incremental CDC pipeline using Streams and Tasks?

Consider a pipeline that synchronizes validated current customer state into a Type 1 dimension. Manual MERGE and its task are alternative execution paths, not simultaneous independent consumers. Validate source/target uniqueness before consumption; task nondeterministic-MERGE checking alone does not prevent duplicate inserts from an unmatched source key.

[data-warehouse-diagram:sf-stream-cdc-pipeline]

### Step 1: Create the source table

```sql
CREATE TABLE raw_customers (
    customer_id NUMBER NOT NULL,
    customer_name VARCHAR,
    email VARCHAR,
    city VARCHAR,
    updated_at TIMESTAMP_LTZ
);
```

For this example, assume the upstream ingestion pipeline maintains the current customer state in `raw_customers`, rather than appending raw CDC envelopes.

### Step 2: Create the target table

```sql
CREATE TABLE dim_customer (
    customer_id NUMBER NOT NULL,
    customer_name VARCHAR,
    email VARCHAR,
    city VARCHAR,
    source_updated_at TIMESTAMP_LTZ,
    processed_at TIMESTAMP_LTZ
);
```

### Step 3: Create the standard stream

```sql
CREATE STREAM customer_cdc_stream
ON TABLE raw_customers
APPEND_ONLY = FALSE
SHOW_INITIAL_ROWS = TRUE;
```

`SHOW_INITIAL_ROWS = TRUE` makes the first consumption expose the initial source rows, supporting initialization of an empty downstream target. Subsequent consumption follows normal incremental behavior.

### Step 4: Implement MERGE logic

```sql
MERGE INTO dim_customer AS target
USING (
    SELECT
        customer_id,
        customer_name,
        email,
        city,
        updated_at,
        METADATA$ACTION AS action,
        METADATA$ISUPDATE AS is_update
    FROM customer_cdc_stream
    WHERE NOT (
        METADATA$ACTION = 'DELETE'
        AND METADATA$ISUPDATE = TRUE
    )
) AS source

ON target.customer_id = source.customer_id

WHEN MATCHED
    AND source.action = 'DELETE'
THEN DELETE

WHEN MATCHED
    AND source.action = 'INSERT'
THEN UPDATE SET
    target.customer_name = source.customer_name,
    target.email = source.email,
    target.city = source.city,
    target.source_updated_at = source.updated_at,
    target.processed_at = CURRENT_TIMESTAMP()

WHEN NOT MATCHED
    AND source.action = 'INSERT'
THEN INSERT (
    customer_id,
    customer_name,
    email,
    city,
    source_updated_at,
    processed_at
)
VALUES (
    source.customer_id,
    source.customer_name,
    source.email,
    source.city,
    source.updated_at,
    CURRENT_TIMESTAMP()
);
```

### Why do we exclude UPDATE before images?

An update produces two records: one old version and one new version.

If both are passed into a simple MERGE, the same target customer may match multiple source records, resulting in ambiguous processing.

For a Type 1 dimension with immutable customer IDs, we need only the after image for an update.

| Stream record | Process? | Target action         |
| ------------- | -------- | --------------------- |
| INSERT, FALSE | Yes      | Insert or upsert      |
| INSERT, TRUE  | Yes      | Update or upsert      |
| DELETE, FALSE | Yes      | Delete                |
| DELETE, TRUE  | No       | Ignore previous image |

**Important assumption:** This MERGE is designed for a source containing at most one logical row per immutable customer ID and at most one applicable change per key after filtering.

Standard-table key constraints are generally informational. This simple MERGE is valid only under the stated one-applicable-row-per-key contract; delete/reinsert and conflicting duplicates require validated normalization or a different algorithm. Do not hide conflicts with an arbitrary ROW_NUMBER. If keys can change, remove the old key. Replay of external historical events also needs source-version/tombstone protection; updated_at here is not an authoritative ordering implementation.

### Step 5: Create a task

```sql
CREATE TASK customer_cdc_task
WAREHOUSE = ETL_WH
SCHEDULE = '1 MINUTE'
ERROR_ON_NONDETERMINISTIC_MERGE = TRUE
WHEN SYSTEM$STREAM_HAS_DATA(
    'CUSTOMER_CDC_STREAM'
)
AS

MERGE INTO dim_customer AS target
USING (
    SELECT
        customer_id,
        customer_name,
        email,
        city,
        updated_at,
        METADATA$ACTION AS action
    FROM customer_cdc_stream
    WHERE NOT (
        METADATA$ACTION = 'DELETE'
        AND METADATA$ISUPDATE = TRUE
    )
) AS source

ON target.customer_id = source.customer_id

WHEN MATCHED
    AND source.action = 'DELETE'
THEN DELETE

WHEN MATCHED
    AND source.action = 'INSERT'
THEN UPDATE SET
    target.customer_name = source.customer_name,
    target.email = source.email,
    target.city = source.city,
    target.source_updated_at = source.updated_at,
    target.processed_at = CURRENT_TIMESTAMP()

WHEN NOT MATCHED
    AND source.action = 'INSERT'
THEN INSERT (
    customer_id,
    customer_name,
    email,
    city,
    source_updated_at,
    processed_at
)
VALUES (
    source.customer_id,
    source.customer_name,
    source.email,
    source.city,
    source.updated_at,
    CURRENT_TIMESTAMP()
);
```

Enable the task:

```sql
ALTER TASK customer_cdc_task RESUME;
```

The task is configured to evaluate the stream condition every minute and execute the MERGE when changes may be available.

Snowflake also supports triggered tasks that omit the schedule and rely on the stream condition.

### Step 6: Monitor task execution

```sql
SELECT
    NAME,
    STATE,
    SCHEDULED_TIME,
    QUERY_START_TIME,
    COMPLETED_TIME,
    ERROR_CODE,
    ERROR_MESSAGE
FROM TABLE(
    INFORMATION_SCHEMA.TASK_HISTORY(
        TASK_NAME => 'CUSTOMER_CDC_TASK',
        RESULT_LIMIT => 100
    )
)
ORDER BY SCHEDULED_TIME DESC;
```

This helps identify failed executions, execution delays, growing processing durations and recurring resource issues.

## 10. Do Snowflake Streams provide exactly-once processing?

Snowflake Streams provide **transactionally consistent consumption**, which can support exactly-once effects within a properly designed Snowflake pipeline.

Consider three scenarios.

| Scenario                                               | Target data | Stream offset |
| ------------------------------------------------------ | ----------- | ------------- |
| MERGE succeeds and commits                             | Persisted   | Advanced      |
| MERGE fails and transaction rolls back                 | Unchanged   | Unchanged     |
| MERGE runs successfully but transaction is rolled back | Unchanged   | Unchanged     |

The consuming transaction aligns its required Snowflake target effects with progress. It does not enforce uniqueness, event deduplication or source ordering automatically.

[data-warehouse-diagram:sf-stream-atomic-boundary]

However, this does not automatically provide end-to-end exactly-once guarantees across external systems.

For example:

[data-warehouse-diagram:sf-stream-external-effects]

An external API operation is not automatically atomic with Snowflake's stream consumption transaction.

If the external API succeeds but Snowflake's consuming transaction fails, retrying the pipeline could repeat the API operation.

For distributed exactly-once effects, use idempotency keys, durable staging, transactional outbox patterns, upstream event identifiers and destination-side deduplication.

## 11. Are Snowflake Streams suitable for SCD Type 2 implementation?

Yes. Standard streams are commonly used to identify changes that require new versions of dimension records.

Suppose a customer's city changes from Delhi to Pune.

### Before processing

| Customer | City  | Valid from | Valid to | Current |
| -------- | ----- | ---------- | -------- | ------- |
| 101      | Delhi | Jan 1      | NULL     | TRUE    |

### After SCD Type 2 processing

| Customer | City  | Valid from | Valid to | Current |
| -------- | ----- | ---------- | -------- | ------- |
| 101      | Delhi | Jan 1      | Jun 1    | FALSE   |
| 101      | Pune  | Jun 1      | NULL     | TRUE    |

A typical implementation uses one transaction to expire the existing dimension version using update-before records and insert the new version using update-after records.

However, there is an important limitation.

Suppose the source changes three times before the stream is consumed.

If the stream's previous offset corresponds to the Delhi state, the next consumption may capture only the transition from Delhi to Pune.

If the business requires every intermediate historical state, such as for financial audit or regulatory reporting, use an immutable upstream CDC event table with source timestamps and sequence numbers.

An append-only stream on retained validated event rows can process distinct business events, with delivery deduplication, reliable order, explicit timestamps, late-event handling and delete semantics.

[data-warehouse-diagram:sf-stream-scd-history]

## 12. Streams vs the CHANGES clause

Snowflake also provides the `CHANGES` clause for querying change history without maintaining a dedicated stream checkpoint.

First, enable change tracking if necessary:

```sql
ALTER TABLE customers
SET CHANGE_TRACKING = TRUE;
```

Query changes from an earlier point:

```sql
SELECT *
FROM customers
CHANGES (INFORMATION => DEFAULT)
AT (OFFSET => -3600);
```

This retrieves the available net change information for the requested historical interval.

| Feature                             | Streams                          | CHANGES clause                    |
| ----------------------------------- | -------------------------------- | --------------------------------- |
| Persistent offset                   | Yes                              | No                                |
| Offset management                   | Snowflake managed                | Application managed               |
| Automatic transactional consumption | Yes                              | No                                |
| Arbitrary historical interval       | Limited by stream position       | Explicitly configurable           |
| Recurring ETL                       | Excellent                        | Requires checkpoint logic         |
| Ad hoc investigation                | Supported                        | Particularly useful               |
| Replay and reconciliation           | Supported with available history | Flexible within available history |

Streams maintain recurring consumption progress; CHANGES leaves interval/checkpoint management to the caller. Neither recreates unavailable history, and enabling CHANGE_TRACKING now does not backfill metadata for arbitrary earlier times. The one-hour example requires that history and tracking were already available.

[data-warehouse-diagram:sf-stream-changes-clause]

## 13. How do Streams affect performance and cost?

Although creating a stream is lightweight, processing it is not necessarily inexpensive.

### 13.1 Standard stream processing overhead

A standard stream may need to examine different row versions and reconcile inserts and deletes.

Large update/delete workloads can increase the amount of change processing required.

### 13.2 Downstream MERGE performance

Even if a stream contains only 10,000 changed records, a MERGE into a 10-billion-row target table can be expensive if Snowflake must scan a significant portion of the target.

The size of the change set is only one component of the total execution cost.

Target micro-partition pruning, clustering, join conditions, data distribution and warehouse size also matter.

### 13.3 Consumption frequency trade-offs

Consider a pipeline receiving 12 million changes per hour.

### Batch size by consumption frequency

[data-warehouse-diagram:sf-stream-batch-frequency]

Frequent processing reduces latency and backlog size but may increase execution overhead and warehouse resume costs.

Less frequent processing improves batching efficiency but increases end-to-end latency, change accumulation and potentially recovery time.

Actual credit consumption must be benchmarked rather than inferred solely from the number of executions.

### 13.4 Additional historical storage

If a high-volume source undergoes frequent updates and deletes, a lagging stream may cause Snowflake to retain older data versions longer.

This can increase storage charges substantially, even though the stream object itself remains lightweight.

## 14. Production best practices

| Area                   | Recommended practice                                        |
| ---------------------- | ----------------------------------------------------------- |
| Stream type            | Use append-only streams when source records are immutable   |
| Consumer isolation     | Create separate streams for independent pipelines           |
| Transaction management | Consume changes and update targets atomically               |
| Business keys          | Ensure stable and unique merge keys                         |
| CDC ordering           | Retain upstream sequence numbers for event-based processing |
| Data retention         | Configure retention according to recovery requirements      |
| Staleness monitoring   | Alert well before `STALE_AFTER`                             |
| Task monitoring        | Monitor failures, latency and skipped executions            |
| Replay                 | Maintain durable upstream CDC or raw event history          |
| Schema evolution       | Coordinate incompatible changes with stream consumers       |
| Deployment             | Avoid accidentally recreating streams and source tables     |
| Data quality           | Validate source-to-target reconciliation                    |
| Security               | Restrict access to historical and changed sensitive records |
| Cost                   | Monitor compute usage and extended historical storage       |

### Suggested production alerts

For a pipeline configured to process changes every five minutes, illustrative alerting thresholds could be:

| Metric                          | Warning               | Critical                      |
| ------------------------------- | --------------------- | ----------------------------- |
| Last successful processing      | 15 minutes            | 30 minutes                    |
| Consecutive task failures       | 2                     | 5                             |
| Time until staleness            | 48 hours              | 24 hours                      |
| Processing duration             | Above 5 minutes       | Above 15 minutes              |
| Source-to-target reconciliation | Unexpected difference | Material business discrepancy |
| Stream state                    | Approaching staleness | Stale                         |

These thresholds are examples and should be adjusted to workload volumes, business SLAs and recovery objectives.

## 15. Common interview traps

| Question                                                                             | Correct answer                                                                  |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Does a stream physically store CDC rows?                                             | No, it stores a transactional position and derives changes from source history. |
| Does SELECT consume a stream?                                                        | No.                                                                             |
| Does UPDATE appear as an UPDATE action?                                              | No, an existing row's update is represented using DELETE and INSERT images.     |
| Does a standard stream capture every historical operation?                           | No, it captures net changes across an interval.                                 |
| Does a failed MERGE advance the offset?                                              | No, if the transaction does not commit.                                         |
| Can multiple consumers share one stream independently?                               | No, they share the same offset.                                                 |
| Does filtering a stream consume only matching records?                               | No, the entire interval is consumed on successful commit.                       |
| Does an append-only stream track source-table deletes?                               | No.                                                                             |
| Can a stale stream always be recovered using Time Travel?                            | No, the required history may already be unavailable.                            |
| Does `SYSTEM$STREAM_HAS_DATA()` consume changes?                                     | No.                                                                             |
| Does creating a stream return existing data by default?                              | No, use `SHOW_INITIAL_ROWS` where supported.                                    |
| Can a stream replace Kafka?                                                          | Not for general-purpose durable event streaming.                                |
| Does recreating a stale stream recover lost changes?                                 | No, it establishes a new checkpoint.                                            |
| Does dropping and recreating the source with the same name preserve stream tracking? | No.                                                                             |

## 16. Interview-ready answer

Snowflake Streams are CDC objects that allow incremental processing of changes made to source tables and other supported objects. Unlike traditional CDC log tables, a stream does not physically store changed rows. It maintains a transactional offset and uses source-version history and change-tracking metadata to derive changes.

Snowflake provides standard, append-only and insert-only streams. Standard streams capture inserts, updates and deletes as net changes. Append-only streams capture inserted rows and are more efficient for immutable event-ingestion workloads. Insert-only streams are used with supported external data sources.

An update to an existing row is represented as a DELETE before image and an INSERT after image, with `METADATA$ISUPDATE` set to true.

A stream's offset advances only when a consuming transaction commits successfully. A SELECT statement does not consume the stream, and a rollback preserves its original offset. This allows reliable transactional processing using MERGE and INSERT operations.

Each stream maintains one shared offset, so independent consumers should have separate streams. Streams become stale when the source history required to reconstruct their unconsumed changes expires. In production, staleness is prevented through regular consumption, retention configuration and monitoring.

I would typically combine Snowflake Streams with Tasks, idempotent MERGE logic, durable upstream CDC storage, schema-evolution controls and automated monitoring to implement a scalable and fault-tolerant incremental data warehouse pipeline.

### Official documentation

- [Introduction to Snowflake Streams](https://docs.snowflake.com/en/user-guide/streams-intro)
- [CREATE STREAM](https://docs.snowflake.com/en/sql-reference/sql/create-stream)
- [Managing Streams](https://docs.snowflake.com/en/user-guide/streams-manage)
- [SYSTEM$STREAM_HAS_DATA](https://docs.snowflake.com/en/sql-reference/functions/system_stream_has_data)
- [SHOW STREAMS](https://docs.snowflake.com/en/sql-reference/sql/show-streams)
- [CHANGES clause](https://docs.snowflake.com/en/sql-reference/constructs/changes)

The SQL examples are illustrative implementations verified against Snowflake's documentation, rather than queries executed against a live Snowflake account.
