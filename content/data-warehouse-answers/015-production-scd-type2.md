# How would you implement an SCD Type 2 dimension in a production data warehouse?

Slowly Changing Dimension Type 2 (SCD Type 2) is a dimensional modeling technique that preserves historical changes in dimension attributes by creating a new record whenever a tracked attribute changes, rather than overwriting the existing record.

## 1. What is SCD Type 2?

Each version of a dimension record has its own surrogate key and validity period.

This enables the data warehouse to answer both:

- **Current-state questions:** Where does the customer live today?
- **Historical questions:** Where did the customer live when a particular transaction occurred?

#### Example: Customer dimension

Suppose customer `C101` initially lives in Delhi, subsequently moves to Mumbai, and finally moves to Bangalore.

The source transactional database might contain only the latest address. However, the data warehouse must preserve all three versions.

| Customer SK | Customer ID | City      | Effective start | Effective end | Is current |
| ----------- | ----------- | --------- | --------------- | ------------- | ---------- |
| 1001        | C101        | Delhi     | 2024-01-01      | 2024-06-01    | False      |
| 1002        | C101        | Mumbai    | 2024-06-01      | 2025-01-01    | False      |
| 1003        | C101        | Bangalore | 2025-01-01      | 9999-12-31    | True       |

#### SCD Type 2 — Customer history

One business entity, three historical versions, three surrogate keys and one current record.

[data-warehouse-diagram:scd2-customer-history]

Notice that:

- The business key `C101` remains unchanged.
- Every version receives a different surrogate key.
- Previous records are expired rather than deleted.
- Only the latest version is marked as current.
- Historical fact records can continue referencing the original dimension versions.

## 2. Designing an SCD Type 2 dimension table

A production-grade customer dimension could have the following structure.

```sql
CREATE TABLE dim_customer (
    customer_sk          BIGINT PRIMARY KEY,
    customer_id          VARCHAR(100) NOT NULL,

    customer_name        VARCHAR(255),
    city                 VARCHAR(100),
    state                VARCHAR(100),
    customer_segment     VARCHAR(100),

    effective_start_ts   TIMESTAMP NOT NULL,
    effective_end_ts     TIMESTAMP NOT NULL,
    is_current           BOOLEAN NOT NULL,
    is_deleted           BOOLEAN DEFAULT FALSE NOT NULL,

    attribute_hash       VARCHAR(64),

    source_event_id      VARCHAR(255),
    source_system        VARCHAR(100),
    batch_id             VARCHAR(100),

    created_at           TIMESTAMP,
    updated_at           TIMESTAMP
);
```

This is a conceptual relational schema. Constraint enforcement, timestamp types, and surrogate-key generation differ across Redshift, Snowflake, BigQuery, and Spark-based lakehouses.

#### Explanation of important columns

| Column               | Purpose                                            |
| -------------------- | -------------------------------------------------- |
| `customer_sk`        | Unique identifier for a specific dimension version |
| `customer_id`        | Stable business identifier for the customer        |
| `effective_start_ts` | When this version became valid                     |
| `effective_end_ts`   | When this version stopped being valid              |
| `is_current`         | Identifies the latest open version                 |
| `is_deleted`         | Represents logical deletion from the source        |
| `attribute_hash`     | Helps detect changes efficiently                   |
| `source_event_id`    | Supports traceability and deduplication            |
| `source_system`      | Identifies the originating system                  |
| `batch_id`           | Identifies the processing batch                    |
| `created_at`         | Warehouse insertion timestamp                      |
| `updated_at`         | Warehouse modification timestamp                   |

In a multi-tenant or multi-source environment, the business key might actually be a combination of `tenant_id`, `source_system`, and `customer_id`, unless an enterprise-wide customer identity has already been established.

## 3. End-to-end production architecture

[data-warehouse-diagram:scd2-production-pipeline]

A production pipeline generally performs the following steps:

1. Extract incremental records or consume CDC events.
2. Persist source records in an immutable staging layer.
3. Validate business keys and mandatory attributes.
4. Standardize and normalize incoming values.
5. Deduplicate repeated events.
6. Order changes using source timestamps and sequence numbers.
7. Compare incoming attributes with existing dimension versions.
8. Expire previous versions and insert new versions atomically.
9. Validate temporal integrity and data quality.
10. Publish the dimension for fact loading and reporting.

## 4. How do you detect changed records?

Change detection is the most important part of an SCD Type 2 pipeline. Creating a new version unnecessarily increases storage, processing costs, and historical complexity.

There are five common approaches.

### 4.1 Column-by-column comparison

Compare incoming attributes against the current dimension record.

```sql
SELECT s.*
FROM staging_customer s
JOIN dim_customer d
    ON s.customer_id = d.customer_id
   AND d.is_current = TRUE
WHERE
       s.customer_name IS DISTINCT FROM d.customer_name
    OR s.city IS DISTINCT FROM d.city
    OR s.state IS DISTINCT FROM d.state
    OR s.customer_segment IS DISTINCT FROM d.customer_segment;
```

`IS DISTINCT FROM` provides null-safe comparison in engines that support it.

For example:

| Existing value | Incoming value | Changed? |
| -------------- | -------------- | -------- |
| Delhi          | Mumbai         | Yes      |
| Delhi          | Delhi          | No       |
| NULL           | Delhi          | Yes      |
| Delhi          | NULL           | Yes      |
| NULL           | NULL           | No       |

Using a regular `!=` comparison can produce incorrect results when NULL values are involved.

**Advantages:** Simple, transparent, easy to debug and suitable for dimensions with relatively few attributes.

**Disadvantages:** SQL becomes lengthy for wide dimensions, and maintaining comparison logic becomes difficult as the schema evolves.

### 4.2 Hash-based change detection

This is particularly useful for large enterprise dimensions containing dozens or hundreds of attributes.

Instead of comparing every attribute individually, generate a deterministic hash from the attributes that require historical tracking.

Conceptually:

```text
attribute_hash = SHA256(
    canonical_representation(
        customer_name,
        city,
        state,
        customer_segment
    )
)
```

For example:

| Customer | City   | Segment | Hash (illustrative) |
| -------- | ------ | ------- | ------------------- |
| C101     | Delhi  | Silver  | H001                |
| C101     | Mumbai | Silver  | H002                |
| C101     | Mumbai | Gold    | H003                |
| C101     | Mumbai | Gold    | H003                |

A new historical version is required whenever the hash changes.

```sql
SELECT s.*
FROM staging_customer s
LEFT JOIN dim_customer d
    ON s.customer_id = d.customer_id
   AND d.is_current = TRUE
WHERE d.customer_sk IS NULL
   OR s.attribute_hash IS DISTINCT FROM d.attribute_hash
   OR d.is_deleted = TRUE;
```

#### Production considerations for hashing

| Consideration    | Recommendation                             |
| ---------------- | ------------------------------------------ |
| Hash algorithm   | SHA-256 is a reasonable default            |
| NULL handling    | Distinguish NULL from empty strings        |
| Column ordering  | Maintain deterministic ordering            |
| Whitespace       | Normalize according to business rules      |
| Case sensitivity | Standardize only where appropriate         |
| Timestamps       | Use consistent timezone and precision      |
| Decimals         | Normalize scale and representation         |
| Schema evolution | Version the hashing specification          |
| Metadata         | Exclude ingestion timestamps and batch IDs |

Avoid naive concatenation.

```text
["AB", "C"] → ABC
["A", "BC"] → ABC
```

These different records would generate the same input to the hashing function.

Use an unambiguous serialization format, such as a consistently ordered JSON structure, with explicit NULL handling.

Hash collisions are theoretically possible. For especially critical attributes, additional direct comparison can be performed.

### 4.3 Change Data Capture (CDC)

CDC captures database changes directly from transaction logs.

For example:

[data-warehouse-diagram:scd2-cdc-ingestion]

A CDC event might contain:

```json
{
  "before": {
    "customer_id": "C101",
    "city": "Delhi",
    "segment": "Silver"
  },
  "after": {
    "customer_id": "C101",
    "city": "Mumbai",
    "segment": "Silver"
  },
  "op": "u",
  "event_timestamp": "2025-06-15T10:30:00Z"
}
```

The pipeline identifies that the city has changed and creates a new version.

Common Debezium operation codes:

| Operation | Meaning       | SCD action                                      |
| --------- | ------------- | ----------------------------------------------- |
| `c`       | Create        | Insert initial version                          |
| `u`       | Update        | Expire and insert if tracked attributes changed |
| `d`       | Delete        | Expire or create deleted version                |
| `r`       | Snapshot read | Initialize or reconcile state                   |

#### Advantages of CDC

- Avoids scanning the entire source table.
- Supports near-real-time dimension updates.
- Captures intermediate changes between batch loads.
- Provides source ordering and transaction metadata.
- Supports auditing and replay.

#### Challenges

- Duplicate events.
- Out-of-order events.
- Schema evolution.
- CDC connector failures.
- Transaction ordering.
- Snapshot and streaming transition.
- Maintaining idempotency during replay.

For large-scale production systems, CDC combined with hash-based comparison is an effective design.

CDC identifies which records potentially changed, while hashing determines whether the changes actually require a new historical version.

### 4.4 Last-modified timestamp

If the source maintains an `updated_at` column, extract only records modified since the previous successful watermark.

```sql
SELECT *
FROM source_customer
WHERE updated_at > :previous_watermark
  AND updated_at <= :current_watermark;
```

This is straightforward but has limitations:

- It may not capture hard deletes.
- Multiple intermediate changes can be lost.
- Source clocks may be inconsistent.
- Some updates may not modify the timestamp.
- An update may affect only an untracked attribute.

Production systems should use a source cursor with defined visibility guarantees, handle timestamp ties and often reread a bounded overlap with deduplication. Timestamp-plus-key paging does not solve a transaction that commits later with an older updated_at value. A finite lookback cannot cover arbitrary delays; use supported CDC or reconciliation when that guarantee is required.

An updated timestamp identifies a candidate record, but it does not necessarily prove that a new SCD version is required.

### 4.5 Full snapshot comparison

Compare the complete incoming source snapshot against the current dimension.

A full outer join can classify records into four categories:

| Source record exists | Current target exists | Hash comparison | Action            |
| -------------------- | --------------------- | --------------- | ----------------- |
| Yes                  | No                    | N/A             | Insert            |
| Yes                  | Yes                   | Different       | Expire and insert |
| Yes                  | Yes                   | Same            | Ignore            |
| No                   | Yes                   | N/A             | Potential delete  |

This is suitable for relatively small source tables or systems that do not support CDC.

Missing source records should be treated as deletes only when the snapshot is authoritative and complete.

#### Comparison of change detection techniques

| Technique          | Scalability | Captures intermediate changes | Complexity |
| ------------------ | ----------- | ----------------------------- | ---------- |
| Column comparison  | Medium      | Depends on ingestion          | Low        |
| Hash comparison    | High        | Depends on ingestion          | Low–Medium |
| Log-based CDC      | Very high   | Usually yes                   | High       |
| Modified timestamp | High        | Generally no                  | Medium     |
| Full snapshot      | Low–Medium  | No                            | Medium     |

**Preferred architecture for a large enterprise:** Log-based CDC, deterministic hashing, source event sequencing, and immutable event storage.

## 5. How do you maintain effective start dates, end dates, and current-record flags?

The most important design decision is defining the temporal validity convention.

### 5.1 Use half-open time intervals

I recommend representing validity as:

**Validity interval: `[effective_start_ts, effective_end_ts)` — start inclusive, end exclusive.**

This means the start timestamp is inclusive and the end timestamp is exclusive.

A dimension version is valid when:

```sql
event_timestamp >= effective_start_ts
AND event_timestamp < effective_end_ts
```

Consider the following dimension.

#### Non-overlapping validity intervals

At exactly June 1, the Mumbai version becomes valid and the Delhi version is no longer valid.

[data-warehouse-diagram:scd2-validity-boundary]

Do not subtract one second or one millisecond from the end timestamp.

```sql
-- Not recommended
effective_end_ts = new_start_ts - INTERVAL '1 SECOND'
```

This creates artificial gaps and introduces problems when timestamp precision changes.

Instead:

```sql
effective_end_ts = new_start_ts
```

### 5.2 Initial insertion

Suppose a customer is created on January 1.

| Customer SK | City  | Start | End        | Current |
| ----------- | ----- | ----- | ---------- | ------- |
| 1001        | Delhi | Jan 1 | 9999-12-31 | True    |

The record has an open-ended validity period.

### 5.3 When a tracked attribute changes

On June 1, the customer moves to Mumbai.

Perform two operations:

1. Expire the existing version using the incoming effective timestamp.
2. Insert the new version with an open-ended validity period.

| Customer SK | City   | Start | End        | Current |
| ----------- | ------ | ----- | ---------- | ------- |
| 1001        | Delhi  | Jan 1 | Jun 1      | False   |
| 1002        | Mumbai | Jun 1 | 9999-12-31 | True    |

Both operations should be part of one atomic transaction or table commit.

### 5.4 NULL versus maximum end date

There are two commonly used approaches.

| Parameter      | NULL end date                            | Maximum end date           |
| -------------- | ---------------------------------------- | -------------------------- |
| Current record | `end_ts IS NULL`                         | `end_ts = '9999-12-31'`    |
| Temporal join  | Requires NULL handling                   | Direct comparison          |
| Readability    | Naturally represents open-ended validity | Explicit sentinel          |
| Compatibility  | Broad                                    | Depends on timestamp range |
| Query logic    | Slightly more complex                    | Simpler                    |

For a warehouse serving BI and historical fact joins, I generally prefer a supported maximum-date sentinel.

However, some client libraries cannot represent year 9999. The value must be compatible with the entire technology stack.

### 5.5 Event time versus processing time

Suppose a customer moves on June 1, but the warehouse receives the event on June 3.

| Timestamp                 | Value  |
| ------------------------- | ------ |
| Business effective time   | June 1 |
| Source event time         | June 1 |
| Warehouse ingestion time  | June 3 |
| Warehouse processing time | June 3 |

Using processing time for historical validity would incorrectly classify transactions occurring on June 1 and June 2.

Whenever reliable business effective timestamps exist, use those timestamps for the validity period and maintain separate ingestion and audit timestamps.

For applications requiring both historical business truth and what the warehouse knew at a particular time, consider **bitemporal modeling**, which maintains both business-valid time and system-recorded time.

## 6. How would you implement SCD Type 2 using SQL MERGE?

### 6.1 Why a normal MERGE is insufficient

A schematic Type 1 upsert looks like this. It omits the additional required columns and key allocation from the earlier production schema to isolate the update behavior:

```sql
MERGE INTO dim_customer d
USING staging_customer s
ON d.customer_id = s.customer_id

WHEN MATCHED THEN
    UPDATE SET city = s.city

WHEN NOT MATCHED THEN
    INSERT (customer_id, city)
    VALUES (s.customer_id, s.city);
```

This implements Type 1 behavior because it overwrites the existing city.

For Type 2, a changed record requires both an update of the old version and an insertion of the new version.

A single source row generally follows one matching action in a conventional `MERGE`. Therefore, simply adding an insert clause will not automatically insert a new version after expiring an old one.

There are two practical solutions.

### 6.2 Approach A: UPDATE and INSERT within a transaction

This is one of the clearest implementation patterns.

For the following example, assume:

- One valid incoming state per customer in the batch.
- Events arrive in chronological order.
- Duplicate source events have already been removed.
- Surrogate keys have been allocated through a reliable key-generation mechanism.
- Concurrent writes to the same business keys are prevented.
- Incoming rows are complete active-state insert/update images; delete events use the separate lifecycle path below.
- Effective timestamps are later than the existing current start, and stable version/event identity prevents already applied events from being classified again.

Multiple changes and out-of-order events require the additional processing described later.

The three SQL blocks below are one transaction, from BEGIN through COMMIT. The temporary change table must be scoped to this attempt and dropped or recreated appropriately on a new attempt. Adapt transaction, temporary-table and null-safe comparison syntax to the selected database.

#### Step 1: Identify changed and new records

```sql
BEGIN;

CREATE TEMP TABLE customer_changes AS
SELECT
    s.*,
    d.customer_sk AS old_customer_sk
FROM staging_customer s
LEFT JOIN dim_customer d
    ON s.customer_id = d.customer_id
   AND d.is_current = TRUE
WHERE d.customer_sk IS NULL
   OR s.attribute_hash IS DISTINCT FROM d.attribute_hash
   OR d.is_deleted = TRUE;
```

The staging table contains only customers requiring new versions, including reactivation from a deletion marker even when descriptive attributes are unchanged. It assumes staging_customer already contains a stable new_customer_sk, event_ts and source_event_id. Require the expected old-version closure for every changed existing key before inserting replacements; abort rather than commit an insertion after a failed closure check. Mark event completion with the target transaction or use a replay-safe equivalent.

#### Step 2: Expire existing records

```sql
UPDATE dim_customer d
SET
    effective_end_ts = c.event_ts,
    is_current = FALSE,
    updated_at = CURRENT_TIMESTAMP
FROM customer_changes c
WHERE d.customer_sk = c.old_customer_sk
  AND d.is_current = TRUE;
```

#### Step 3: Insert the new versions

```sql
INSERT INTO dim_customer (
    customer_sk,
    customer_id,
    customer_name,
    city,
    state,
    customer_segment,
    attribute_hash,
    effective_start_ts,
    effective_end_ts,
    is_current,
    is_deleted,
    source_event_id,
    created_at
)
SELECT
    new_customer_sk,
    customer_id,
    customer_name,
    city,
    state,
    customer_segment,
    attribute_hash,
    event_ts,
    TIMESTAMP '9999-12-31 00:00:00',
    TRUE,
    FALSE,
    source_event_id,
    CURRENT_TIMESTAMP
FROM customer_changes;

COMMIT;
```

#### Why is the transaction important?

Consider a failure occurring after the old record is expired but before the new version is inserted.

Without atomicity:

[data-warehouse-diagram:scd2-atomic-version-change]

With atomicity, both changes either succeed or roll back together.

The change classification must also be protected against concurrent writes. Depending on the database, this means preparing the change set under the same consistent transaction or obtaining exclusive ownership of the affected business keys before classification.

### 6.3 Approach B: Single MERGE using staged actions

This alternative starts from a fresh, protected customer_changes classification against the intended target snapshot; do not first execute Approach A and then reuse its expired plan. It transforms every changed record into two staging records.

[data-warehouse-diagram:scd2-staged-actions]

Suppose the target contains:

| Customer SK | Customer ID | City  | Current |
| ----------- | ----------- | ----- | ------- |
| 1001        | C101        | Delhi | True    |

Incoming record:

| New SK | Customer ID | City   |
| ------ | ----------- | ------ |
| 1002   | C101        | Mumbai |

Prepare the following staging data:

| Match SK | New SK | Customer ID | City   | Action |
| -------- | ------ | ----------- | ------ | ------ |
| 1001     | 1002   | C101        | Mumbai | EXPIRE |
| 1002     | 1002   | C101        | Mumbai | INSERT |

The first row matches the old version. The second row matches no existing record when applied for the first time.

#### Step 1: Generate staged actions

```sql
CREATE TEMP TABLE staged_actions AS

SELECT
    old_customer_sk AS match_sk,
    'EXPIRE' AS action,
    c.*
FROM customer_changes c
WHERE old_customer_sk IS NOT NULL

UNION ALL

SELECT
    new_customer_sk AS match_sk,
    'INSERT' AS action,
    c.*
FROM customer_changes c;
```

#### Step 2: Perform MERGE

```sql
MERGE INTO dim_customer d
USING staged_actions s
ON d.customer_sk = s.match_sk

WHEN MATCHED
    AND s.action = 'EXPIRE'
    AND d.is_current = TRUE
THEN UPDATE SET
    effective_end_ts = s.event_ts,
    is_current = FALSE,
    updated_at = CURRENT_TIMESTAMP

WHEN NOT MATCHED
    AND s.action = 'INSERT'
THEN INSERT (
    customer_sk,
    customer_id,
    customer_name,
    city,
    state,
    customer_segment,
    attribute_hash,
    effective_start_ts,
    effective_end_ts,
    is_current,
    is_deleted,
    source_event_id,
    created_at
)
VALUES (
    s.new_customer_sk,
    s.customer_id,
    s.customer_name,
    s.city,
    s.state,
    s.customer_segment,
    s.attribute_hash,
    s.event_ts,
    TIMESTAMP '9999-12-31 00:00:00',
    TRUE,
    FALSE,
    s.source_event_id,
    CURRENT_TIMESTAMP
);
```

Some implementations use a NULL merge key to force the insertion. Using a stable, preallocated version surrogate key instead provides an additional replay safeguard: if the new version already exists, the insert action matches it and performs no operation.

This still requires ordered processing, deterministic version identity, and concurrency control. A stale staged batch must not be allowed to insert an obsolete current version.

#### Warehouse-specific considerations

| Platform        | Recommended implementation                                                       |
| --------------- | -------------------------------------------------------------------------------- |
| Amazon Redshift | Transactional UPDATE + INSERT, or adapt staged actions to supported MERGE syntax |
| Snowflake       | Staged MERGE or transactional UPDATE + INSERT                                    |
| BigQuery        | Staged MERGE or multi-statement transaction                                      |
| Delta Lake      | Staged MERGE                                                                     |
| Apache Iceberg  | Spark SQL MERGE with compatible runtime and catalog                              |

[Snowflake MERGE](https://docs.snowflake.com/en/sql-reference/sql/merge#duplicate-join-behavior) can reject or produce nondeterministic updates when several source rows match one target, depending on configuration. Other engines also impose matching restrictions; for example, [Iceberg Spark MERGE](https://iceberg.apache.org/docs/latest/spark-writes/#merge-into) permits only one source row to update each target row. Validate uniqueness and ordering before executing the staged plan. These conditional MERGE examples require a supporting dialect; they are not Redshift MERGE syntax unchanged.

## 7. How would you implement SCD Type 2 using Apache Spark?

For a Spark-based lakehouse, I would implement SCD Type 2 using PySpark or Scala with Apache Iceberg or Delta Lake.

Ordinary Parquet files alone do not provide the transactional row-level mutation capabilities required for a reliable concurrent SCD pipeline.

### 7.1 Spark-based architecture

[data-warehouse-diagram:scd2-spark-processing]

### 7.2 Read and prepare incoming data

```python
from pyspark.sql import functions as F
from pyspark.sql.window import Window

spark.conf.set("spark.sql.session.timeZone", "UTC")

source_df = spark.read.parquet("s3://data-lake/staging/customer/")
```

Normalize incoming attributes.

```python
source_df = (
    source_df
    .withColumn("customer_id", F.trim(F.col("customer_id")))
    .withColumn("city", F.trim(F.col("city")))
    .withColumn("state", F.trim(F.col("state")))
    .withColumn("event_ts", F.to_timestamp("event_ts"))
)
```

Invalid business keys, timestamps, and incomplete records should be quarantined rather than silently processed.

### 7.3 Generate attribute hashes

```python
tracked_columns = [
    "customer_name",
    "city",
    "state",
    "customer_segment",
]

source_df = source_df.withColumn(
    "attribute_hash",
    F.sha2(
        F.to_json(
            F.struct(*[F.col(c) for c in tracked_columns]),
            options={"ignoreNullFields": "false"},
        ),
        256,
    ),
)
```

Only attributes that require historical tracking should be included in the hash. Both source and target must use the same canonicalization and hash-specification version. The examples track customer_name, city, state and customer_segment. Schema or hash-rule changes require a controlled comparison migration, not an unexplained new version for every key.

For example, if an email address is maintained as Type 1 but customer segment is maintained as Type 2, an email-only change should not create a new historical record. That Type 1 field still needs its own update policy; excluding it from the hash does not update it automatically.

### 7.4 Deduplicate incoming records

For a pipeline that requires only the latest state per customer in each batch:

```python
window_spec = Window.partitionBy("customer_id").orderBy(
    F.col("event_ts").desc(),
    F.col("source_sequence").desc(),
)

latest_source_df = (
    source_df
    .withColumn("row_num", F.row_number().over(window_spec))
    .filter(F.col("row_num") == 1)
    .drop("row_num")
)
```

**Important:** This is appropriate only when intermediate changes within the batch do not need to be preserved.

If a customer changes from Delhi to Mumbai and then to Bangalore within the same micro-batch, retaining only the latest row would lose the Mumbai version.

For complete CDC history, deduplicate by source event identity and process all meaningful changes in sequence. Validate non-null keys, event identities and ordering values before ranking, and reject different payloads claiming the same authoritative event/version. The latest-state example below is explicitly lossy for intermediate history and is not the complete CDC implementation.

### 7.5 Read current dimension records

```python
current_df = (
    spark.table("warehouse.dim_customer")
    .filter(F.col("is_current"))
    .select(
        "customer_sk",
        "customer_id",
        "attribute_hash",
        "effective_start_ts",
        "is_deleted",
    )
)
```

### 7.6 Identify changed records

```python
changes_df = (
    latest_source_df.alias("s")
    .join(
        current_df.alias("d"),
        F.col("s.customer_id") == F.col("d.customer_id"),
        "left",
    )
    .filter(
        F.col("d.customer_sk").isNull()
        | F.col("d.is_deleted")
        | ~F.col("s.attribute_hash").eqNullSafe(F.col("d.attribute_hash"))
    )
    .select("s.*", F.col("d.customer_sk").alias("old_customer_sk"))
)
```

Spark's `eqNullSafe()` provides null-safe equality comparison.

Before proceeding, verify that changed records have effective timestamps strictly greater than the current version's start timestamp. Route older or conflicting timestamps to historical reconciliation.

### 7.7 Generate surrogate keys

In distributed environments, surrogate-key generation requires careful design.

| Technique                | Advantage                  | Limitation                             |
| ------------------------ | -------------------------- | -------------------------------------- |
| Database sequence        | Compact numeric keys       | Central coordination                   |
| Identity column          | Convenient where supported | Engine-specific                        |
| UUID                     | Distributed generation     | Larger storage and joins               |
| Deterministic SHA-256    | Stable during replay       | Larger keys and theoretical collisions |
| Allocated numeric ranges | Distributed numeric keys   | Requires range-management service      |

For a numeric surrogate key, use a persisted key-allocation mechanism mapping a stable version identity to a `BIGINT`.

For a lakehouse using string surrogate keys, a deterministic SHA-256 key could be generated as follows:

```python
changes_df = changes_df.withColumn(
    "new_customer_sk",
    F.sha2(
        F.to_json(
            F.struct(
                F.col("source_system"),
                F.col("customer_id"),
                F.col("source_event_id"),
            ),
            options={"ignoreNullFields": "false"},
        ),
        256,
    ),
)
```

This alternative requires changing the earlier BIGINT customer_sk schema, the corresponding fact foreign keys and any staged match keys to a compatible string type. It must not be mixed with numeric existing keys in the same example. Include the actual tenant, source lifecycle and entity scope in the version identity where required, and use the same canonicalization on retries.

The same logical event produces the same version key during retries.

Do not use Spark's `monotonically_increasing_id()` as a persistent replay-stable surrogate key. Its generated values depend on execution partitioning.

Similarly, avoid:

```sql
SELECT MAX(customer_sk) + 1
FROM dim_customer;
```

Concurrent jobs could allocate the same key.

### 7.8 Create staged expire and insert actions

```python
expire_df = (
    changes_df
    .filter(F.col("old_customer_sk").isNotNull())
    .withColumn("match_sk", F.col("old_customer_sk"))
    .withColumn("action", F.lit("EXPIRE"))
)

insert_df = (
    changes_df
    .withColumn("match_sk", F.col("new_customer_sk"))
    .withColumn("action", F.lit("INSERT"))
)

staged_df = expire_df.unionByName(insert_df)
staged_df.createOrReplaceTempView("staged_customer_changes")
```

In production, materialize an immutable staged change set when needed so that repeated evaluation of lazy Spark transformations cannot unexpectedly change the rows or generated identifiers.

### 7.9 Execute MERGE into Iceberg

```python
spark.sql("""
MERGE INTO warehouse.dim_customer d
USING staged_customer_changes s
ON d.customer_sk = s.match_sk

WHEN MATCHED
    AND s.action = 'EXPIRE'
    AND d.is_current = TRUE
THEN UPDATE SET
    effective_end_ts = s.event_ts,
    is_current = FALSE,
    updated_at = current_timestamp()

WHEN NOT MATCHED
    AND s.action = 'INSERT'
THEN INSERT (
    customer_sk,
    customer_id,
    customer_name,
    city,
    state,
    customer_segment,
    attribute_hash,
    effective_start_ts,
    effective_end_ts,
    is_current,
    is_deleted,
    source_event_id,
    created_at
)
VALUES (
    s.new_customer_sk,
    s.customer_id,
    s.customer_name,
    s.city,
    s.state,
    s.customer_segment,
    s.attribute_hash,
    s.event_ts,
    TIMESTAMP '9999-12-31 00:00:00',
    TRUE,
    FALSE,
    s.source_event_id,
    current_timestamp()
);
""")
```

This requires an [Iceberg-enabled Spark runtime and SQL extensions](https://iceberg.apache.org/docs/latest/spark-writes/#merge-into), appropriate catalog configuration, and a table supporting the required row-level operations. The completed MERGE is the same in-order active-state staged-action pattern as Approach B. Validate the complete plan against its source snapshot under writer ownership; deterministic insert keys alone do not make a stale plan safe.

### 7.10 Spark Structured Streaming implementation

A streaming pipeline could apply the same logic using `foreachBatch`.

```python
def process_customer_batch(batch_df, batch_id):
    # Application function, not a built-in Spark API:
    # 1. Validate and deduplicate source events.
    # 2. Normalize tracked attributes and calculate hashes.
    # 3. Read affected dimension versions under writer ownership.
    # 4. Order events and classify ordinary versus historical changes.
    # 5. Allocate stable keys and build every meaningful interval.
    # 6. Validate the staged timeline, then perform a replay-safe atomic commit.
    # 7. Reconcile committed temporal integrity and record durable evidence.
    # 8. Publish for fact loading only after required validation succeeds.
    apply_scd_type2(batch_df, batch_id)

query = (
    kafka_customer_stream.writeStream
    .foreachBatch(process_customer_batch)
    .option("checkpointLocation", "s3://checkpoints/customer-scd2/")
    .trigger(processingTime="1 minute")
    .start()
)
```

This is an orchestration skeleton; `apply_scd_type2` must implement the full processing logic, including multiple changes and late-event handling.

foreachBatch can replay a micro-batch following a failure. Consequently, the target write must be idempotent. Checkpointing alone does not guarantee exactly-once business-level effects. Scope batch deduplication by a stable query/checkpoint generation because a new checkpoint can restart batch numbering. Pin and persist the source event/version identity, staged plan and target commit evidence needed for recovery.

For supported managed Databricks environments, [AUTO CDC](https://docs.databricks.com/aws/en/ldp/cdc) provides SCD Type 2 processing with sequencing, deletion handling and history-column selection. It is a managed pipeline capability with platform requirements, rather than a built-in feature of arbitrary open-source Spark jobs.

## 8. How do you handle multiple changes to a record on the same day?

This is a common production scenario, especially in finance, insurance, telecommunications, and CDC-driven pipelines.

Suppose customer `C101` changes their address three times on June 15.

| Event time | City      |
| ---------- | --------- |
| 09:00:00   | Delhi     |
| 11:30:00   | Mumbai    |
| 16:45:00   | Bangalore |

If the dimension uses only a `DATE` column, all three versions have the same effective date.

This makes accurate intraday historical reporting impossible.

### 8.1 Use timestamps instead of dates

The correct representation is:

| SK   | City      | Effective start | Effective end | Current |
| ---- | --------- | --------------- | ------------- | ------- |
| 1001 | Delhi     | 09:00:00        | 11:30:00      | False   |
| 1002 | Mumbai    | 11:30:00        | 16:45:00      | False   |
| 1003 | Bangalore | 16:45:00        | Open          | True    |

#### Intraday dimension history

June 15 — three customer versions

[data-warehouse-diagram:scd2-intraday-history]

### 8.2 Use source sequence numbers

Timestamps alone might not be sufficient.

Consider:

| Event timestamp | Source sequence | City      |
| --------------- | --------------- | --------- |
| 10:30:00.123    | 501             | Delhi     |
| 10:30:00.123    | 502             | Mumbai    |
| 10:30:00.123    | 503             | Bangalore |

All three changes have identical timestamps.

The pipeline should use an additional ordering mechanism, such as:

- Database log sequence number (LSN).
- Oracle system change number (SCN).
- Transaction identifier and event sequence.
- Application-maintained version number.
- Kafka partition and offset, where ordering per business key is guaranteed.

The logical ordering becomes:

```sql
ORDER BY event_ts, source_sequence
```

However, ordering by sequence alone does not solve timestamp-range ambiguity if multiple versions have exactly the same effective timestamp.

Two valid design choices exist:

**Timestamp plus sequence validity:** Maintain composite version boundaries using both timestamp and sequence. Fact records must have compatible ordering information if they need to identify intermediate versions.

**Final state at each timestamp:** Preserve every event in the raw CDC layer but expose only the final dimension state for each identical effective timestamp.

Do not invent additional milliseconds unless synthetic timestamps are an explicitly accepted business convention.

[data-warehouse-diagram:scd2-equal-timestamp-policy]

### 8.3 Process multiple changes using LAG and LEAD

Instead of merging each CDC event individually, process the complete ordered change history.

Suppose the input contains:

| Customer | Time  | City      | Hash |
| -------- | ----- | --------- | ---- |
| C101     | 09:00 | Delhi     | H1   |
| C101     | 10:00 | Delhi     | H1   |
| C101     | 11:30 | Mumbai    | H2   |
| C101     | 14:00 | Mumbai    | H2   |
| C101     | 16:45 | Bangalore | H3   |

The records at 10:00 and 14:00 do not represent meaningful attribute changes.

The timestamp-range SQL below assumes duplicate events have been removed and each effective timestamp has one authoritative state. Resolve identical timestamps with the final-state policy first, or use a separately implemented composite-boundary model. Treat deletion status as part of the state comparison when lifecycle events are included.

[data-warehouse-diagram:scd2-window-building]

#### Step 1: Identify actual changes using LAG

```sql
CREATE TEMP VIEW meaningful_changes AS
WITH ordered_events AS (
    SELECT
        *,
        LAG(attribute_hash) OVER (
            PARTITION BY customer_id
            ORDER BY event_ts, source_sequence
        ) AS previous_hash,

        ROW_NUMBER() OVER (
            PARTITION BY customer_id
            ORDER BY event_ts, source_sequence
        ) AS rn

    FROM staged_customer_events
),

meaningful_changes AS (
    SELECT *
    FROM ordered_events
    WHERE rn = 1
       OR attribute_hash IS DISTINCT FROM previous_hash
)

SELECT *
FROM meaningful_changes;
```

The first SQL block creates the meaningful_changes temporary view used by the next block; it does not rely on a CTE remaining visible after its statement ends.

#### Step 2: Calculate validity ranges using LEAD

```sql
WITH version_boundaries AS (
    SELECT
        customer_id,
        city,
        attribute_hash,
        event_ts AS effective_start_ts,

        LEAD(event_ts) OVER (
            PARTITION BY customer_id
            ORDER BY event_ts, source_sequence
        ) AS next_start_ts

    FROM meaningful_changes
)

SELECT
    customer_id,
    city,
    attribute_hash,
    effective_start_ts,

    COALESCE(
        next_start_ts,
        TIMESTAMP '9999-12-31 00:00:00'
    ) AS effective_end_ts,

    CASE
        WHEN next_start_ts IS NULL THEN TRUE
        ELSE FALSE
    END AS is_current

FROM version_boundaries;
```

Result:

| City      | Start | End   | Current |
| --------- | ----- | ----- | ------- |
| Delhi     | 09:00 | 11:30 | False   |
| Mumbai    | 11:30 | 16:45 | False   |
| Bangalore | 16:45 | Open  | True    |

#### Production considerations

For incremental processing, this window calculation must include the previous target version as an anchor.

Otherwise, the first event in each micro-batch could incorrectly become a new historical version even when nothing has changed.

For an in-order batch:

1. Read the current dimension versions for affected keys.
2. Union them with all new CDC events.
3. Deduplicate events using their stable identities.
4. Order events by business time and source sequence.
5. Remove consecutive duplicate states.
6. Calculate effective end timestamps using `LEAD`.
7. Update the previous version's validity period.
8. Insert every new meaningful version with its calculated validity period.

Notice that only the final inserted version is marked current.

This set-based approach is much more efficient than issuing thousands of individual MERGE statements.

## 9. How do you handle late-arriving and out-of-order changes?

This is one of the most important differences between a basic SCD implementation and a production-grade implementation.

Suppose the dimension already contains:

| SK   | City      | Start | End   | Current |
| ---- | --------- | ----- | ----- | ------- |
| 1001 | Delhi     | Jan 1 | Apr 1 | False   |
| 1002 | Bangalore | Apr 1 | Open  | True    |

On May 1, a late-arriving event informs us that the customer actually moved to Mumbai on March 1.

A naive SCD implementation would expire the Bangalore record and insert Mumbai as the current state.

That would be incorrect because the Mumbai event belongs to the historical timeline.

The correct result is:

| SK   | City      | Start | End   | Current |
| ---- | --------- | ----- | ----- | ------- |
| 1001 | Delhi     | Jan 1 | Mar 1 | False   |
| 1003 | Mumbai    | Mar 1 | Apr 1 | False   |
| 1002 | Bangalore | Apr 1 | Open  | True    |

#### Historical interval splitting

[data-warehouse-diagram:scd2-late-interval]

### 9.1 Find the historical interval

```sql
SELECT *
FROM dim_customer
WHERE customer_id = 'C101'
  AND TIMESTAMP '2025-03-01 00:00:00'
        >= effective_start_ts
  AND TIMESTAMP '2025-03-01 00:00:00'
        < effective_end_ts;
```

This identifies the Delhi version.

### 9.2 Split the interval

Expire the affected historical record at the incoming effective timestamp and insert the missing version.

The new historical version inherits the old interval's previous end timestamp, which is April 1.

Both operations should be atomic.

### 9.3 Reconcile affected histories

For multiple late changes, it is usually easier to reconstruct the timeline for the affected business keys from reliable source history.

Use `LAG` and `LEAD` to recompute validity ranges and reconcile the result with existing versions.

However, do not blindly delete and regenerate all surrogate keys. Existing fact tables may reference those keys.

Preserve surrogate keys for unchanged logical versions and allocate new keys only for genuinely new versions.

### 9.4 Correct historical fact records

Suppose an order placed on March 15 was previously assigned customer SK `1001`, representing Delhi.

After the late event, that order should potentially reference customer SK `1003`, representing Mumbai.

Whether the fact should be restated depends on reporting requirements.

| Reporting requirement       | Treatment                               |
| --------------------------- | --------------------------------------- |
| Corrected business history  | Reassign affected fact surrogate keys   |
| Originally reported history | Preserve the original assignment        |
| Regulatory audit            | Preserve original and corrected history |
| Current-state analytics     | Join through a stable customer identity |

Financial systems may require both originally reported and corrected values. Bitemporal modeling or explicit restatement versions can be useful in such cases.

## 10. How do you prevent duplicate active records and overlapping date ranges?

An SCD Type 2 dimension must maintain strict temporal integrity.

[data-warehouse-diagram:scd2-integrity-gates]

For a dimension that uses logical deletion markers, every known business key should have exactly one open version, including deleted entities. If deletion simply closes the last version without creating a tombstone, deleted entities should have zero open versions.

### 10.1 Define data integrity invariants

| Rule                      | Expected condition                               |
| ------------------------- | ------------------------------------------------ |
| Surrogate-key uniqueness  | Every version has a unique surrogate key         |
| Version uniqueness        | No duplicate logical versions                    |
| Current-record uniqueness | At most one current record per business key      |
| Valid intervals           | Start timestamp is strictly before end timestamp |
| Non-overlapping intervals | No two versions are valid simultaneously         |
| Flag consistency          | Current flag agrees with the open-ended interval |
| Historical continuity     | Previous end equals next start, where required   |
| Idempotency               | Reprocessing does not create additional versions |

### 10.2 Detect duplicate current records

```sql
SELECT
    customer_id,
    COUNT(*) AS active_record_count
FROM dim_customer
WHERE is_current = TRUE
GROUP BY customer_id
HAVING COUNT(*) > 1;
```

Expected result: zero records.

To enforce exactly one current record for every known customer under the tombstone approach:

```sql
SELECT
    customer_id,
    SUM(
        CASE WHEN is_current = TRUE
             THEN 1 ELSE 0 END
    ) AS current_count
FROM dim_customer
GROUP BY customer_id
HAVING SUM(
    CASE WHEN is_current = TRUE
         THEN 1 ELSE 0 END
) <> 1;
```

### 10.3 Detect overlapping validity ranges

Consider an incorrect dimension:

An overlapping interval can cause a single fact record to match multiple dimension versions, resulting in double-counting.

A scalable window-based validation uses the maximum end timestamp of all previous versions.

```sql
WITH ordered_versions AS (
    SELECT
        customer_id,
        customer_sk,
        effective_start_ts,
        effective_end_ts,

        MAX(effective_end_ts) OVER (
            PARTITION BY customer_id
            ORDER BY
                effective_start_ts,
                customer_sk
            ROWS BETWEEN UNBOUNDED PRECEDING
                     AND 1 PRECEDING
        ) AS previous_max_end

    FROM dim_customer
)

SELECT *
FROM ordered_versions
WHERE previous_max_end > effective_start_ts;
```

Expected result: zero records.

Using the running maximum instead of only `LAG(effective_end_ts)` helps detect overlaps involving intervals that completely contain other intervals.

### 10.4 Detect invalid validity periods

```sql
SELECT *
FROM dim_customer
WHERE effective_start_ts IS NULL
   OR effective_end_ts IS NULL
   OR effective_start_ts >= effective_end_ts;
```

This detects null boundaries as well as zero-duration and negative-duration versions. Validate non-null business keys, current/deletion flags and surrogate keys separately, including when the engine does not enforce the conceptual schema.

This validation assumes ordinary timestamp-based validity rather than composite timestamp-and-sequence boundaries.

### 10.5 Detect gaps between historical versions

```sql
WITH ordered_versions AS (
    SELECT
        customer_id,
        customer_sk,
        effective_start_ts,
        effective_end_ts,

        LAG(effective_end_ts) OVER (
            PARTITION BY customer_id
            ORDER BY effective_start_ts, customer_sk
        ) AS previous_end_ts

    FROM dim_customer
)

SELECT *
FROM ordered_versions
WHERE previous_end_ts < effective_start_ts;
```

Gaps are not always errors. For example, a deleted customer might be recreated several months later.

Whether gaps are acceptable depends on the deletion and lifecycle modeling strategy.

### 10.6 Validate current-record flags

```sql
SELECT *
FROM dim_customer
WHERE
    (
        is_current = TRUE
        AND effective_end_ts <>
            TIMESTAMP '9999-12-31 00:00:00'
    )
    OR
    (
        is_current = FALSE
        AND effective_end_ts =
            TIMESTAMP '9999-12-31 00:00:00'
    );
```

### 10.7 Enforce database constraints where supported

In PostgreSQL, a partial unique index can prevent multiple current versions.

```sql
CREATE UNIQUE INDEX uq_customer_current
ON dim_customer (customer_id)
WHERE is_current = TRUE;
```

A check constraint can prevent invalid intervals.

```sql
ALTER TABLE dim_customer
ADD CONSTRAINT valid_effective_range
CHECK (
    effective_start_ts < effective_end_ts
);
```

PostgreSQL can also use exclusion constraints to prevent overlapping temporal ranges.

However, many analytical warehouses do not enforce uniqueness constraints in the same way as transactional databases.

[Redshift key constraints](https://docs.aws.amazon.com/redshift/latest/dg/t_Defining_constraints.html) and [BigQuery primary and foreign keys](https://docs.cloud.google.com/bigquery/docs/primary-foreign-keys) are not enforced. The ingestion pipeline must maintain their validity.

Declaring a primary key without maintaining actual uniqueness can also lead to incorrect optimizer assumptions.

## 11. How do you handle concurrent updates?

Suppose two Spark jobs simultaneously process changes for customer `C101`.

| Time | Job A                    | Job B                       |
| ---- | ------------------------ | --------------------------- |
| T1   | Reads current SK 1001    | Reads current SK 1001       |
| T2   | Identifies Mumbai change | Identifies Bangalore change |
| T3   | Expires SK 1001          | Attempts to expire SK 1001  |
| T4   | Inserts SK 1002          | Inserts SK 1003             |

Without sufficient concurrency control, both new records could be marked current.

### 11.1 Single-writer architecture

For many dimensions, the simplest and most reliable approach is a single logical writer.

[data-warehouse-diagram:scd2-single-writer]

A single Spark application can still process millions of records using many executors. A single writer does not mean single-threaded processing.

It means one coordinated pipeline owns updates to the target dimension.

### 11.2 Key-based ownership

When multiple processing workers or pipelines are necessary, assign exclusive ownership of business keys.

For example:

[data-warehouse-diagram:scd2-key-ownership]

All events for a particular customer must be handled by the same logical writer.

This requires stable routing, coordinated ownership during failover, and target-level transactional conflict handling.

### 11.3 Optimistic concurrency control

Modern transactional lakehouse formats use optimistic concurrency mechanisms.

The conceptual process is:

1. Read a consistent table snapshot.
2. Calculate the required mutations.
3. Attempt to commit the changes.
4. Detect conflicting modifications.
5. Refresh the affected records.
6. Recalculate the changes and retry.

Do not blindly retry an old MERGE against a new table snapshot without revalidating its assumptions.

ACID transactions protect the atomicity of table operations, but they do not automatically guarantee business-level uniqueness across every possible concurrent insert pattern.

## 12. How do you handle deletes in SCD Type 2?

There are four common approaches.

### 12.1 Approach A: Expire the current record

Suppose a customer is deleted on July 1.

Before deletion:

| SK   | Customer | City  | Start | End  | Current |
| ---- | -------- | ----- | ----- | ---- | ------- |
| 1001 | C101     | Delhi | Jan 1 | Open | True    |

After deletion:

| SK   | Customer | City  | Start | End   | Current |
| ---- | -------- | ----- | ----- | ----- | ------- |
| 1001 | C101     | Delhi | Jan 1 | Jul 1 | False   |

Implementation:

```sql
UPDATE dim_customer
SET
    effective_end_ts = :delete_event_ts,
    is_current = FALSE,
    updated_at = CURRENT_TIMESTAMP
WHERE customer_id = :customer_id
  AND is_current = TRUE;
```

The customer now has no current version.

**Advantages:** Simple, preserves historical fact references, and removes the customer from current-state reporting.

**Disadvantages:** A current-record query cannot distinguish between a deleted customer and a customer that never existed without examining history.

### 12.2 Approach B: Insert a logical deletion version

This is generally my preferred approach when the complete lifecycle of the entity needs to be tracked.

Expire the existing active version and insert a new version with `is_deleted = TRUE`.

| SK   | City  | Start | End   | Current | Deleted |
| ---- | ----- | ----- | ----- | ------- | ------- |
| 1001 | Delhi | Jan 1 | Jul 1 | False   | False   |
| 1002 | Delhi | Jul 1 | Open  | True    | True    |

The current version is now a deletion marker, also called a tombstone version.

[data-warehouse-diagram:scd2-deletion-lifecycle]

Here, `is_current` means that the row is the latest open historical version. It does not mean that the customer remains an active business entity.

Current active customers can be retrieved using:

```sql
SELECT *
FROM dim_customer
WHERE is_current = TRUE
  AND is_deleted = FALSE;
```

Deleted customers:

```sql
SELECT *
FROM dim_customer
WHERE is_current = TRUE
  AND is_deleted = TRUE;
```

#### Advantages

- Preserves an explicit deletion timestamp.
- Maintains one open version per known business key.
- Supports lifecycle auditing.
- Simplifies customer reactivation.
- Distinguishes deleted records from nonexistent records.

Include deletion status in change classification. Otherwise, a recreated record with the same descriptive attributes as its tombstone might incorrectly be treated as unchanged.

Also, retaining descriptive attributes in a tombstone should be subject to privacy and data-retention policies.

### 12.3 Approach C: Handle deletion and subsequent reactivation

Suppose a customer is deleted in July and recreated in September.

The resulting dimension would be:

| SK   | Start | End   | Current | Deleted |
| ---- | ----- | ----- | ------- | ------- |
| 1001 | Jan 1 | Jul 1 | False   | False   |
| 1002 | Jul 1 | Sep 1 | False   | True    |
| 1003 | Sep 1 | Open  | True    | False   |

When the customer returns, expire the deletion version and insert a new active version.

If the source system reuses business identifiers for unrelated entities, do not automatically treat the recreated record as the same customer. Introduce a durable entity identifier or lifecycle identifier.

### 12.4 Approach D: Physical deletion

```sql
DELETE FROM dim_customer
WHERE customer_id = 'C101';
```

Physical deletion is generally inappropriate for ordinary SCD Type 2 processing because:

- Historical information is lost.
- Historical fact references may become orphaned.
- Previously generated reports may change.
- Auditability is compromised.

However, physical deletion or irreversible anonymization may be required under applicable privacy, retention, or legal-erasure requirements.

In a lakehouse environment, deleting the current table rows may not remove historical data from snapshots, old files, backups, or downstream replicas. A proper erasure workflow must account for those locations.

## 13. How do you detect deleted records from the source?

### 13.1 CDC-based deletion

Debezium provides deletion events when supported and correctly configured for the source.

```json
{
  "before": {
    "customer_id": "C101",
    "city": "Delhi"
  },
  "after": null,
  "op": "d"
}
```

The SCD pipeline should interpret this as a business deletion and either expire the existing version or insert a deletion marker.

A Kafka tombstone used for log compaction is distinct from a business deletion event and should be handled accordingly.

### 13.2 Full snapshot comparison

If CDC is unavailable, use an anti-join against a complete source snapshot.

```sql
SELECT d.customer_id
FROM dim_customer d
LEFT JOIN staging_customer_full s
    ON d.customer_id = s.customer_id
WHERE d.is_current = TRUE
  AND d.is_deleted = FALSE
  AND s.customer_id IS NULL;
```

These customers exist in the warehouse but not in the source snapshot.

#### Critical production risk

Suppose the source normally contains one million customers, but an extraction failure returns only 100,000.

A naive snapshot comparison could incorrectly delete 900,000 customers.

Before applying snapshot-based deletes, validate snapshot completeness, expected record counts, source extraction status, tenant coverage, and deletion-volume thresholds.

An incremental feed cannot generally be used to infer deletion from missing records.

[data-warehouse-diagram:scd2-snapshot-delete-gate]

## 14. How do you join fact tables with an SCD Type 2 dimension?

Consider the customer dimension:

| Customer SK | Customer ID | City   | Start | End   |
| ----------- | ----------- | ------ | ----- | ----- |
| 1001        | C101        | Delhi  | Jan 1 | Jun 1 |
| 1002        | C101        | Mumbai | Jun 1 | Open  |

And incoming orders:

| Order ID | Customer ID | Order date | Amount |
| -------- | ----------- | ---------- | ------ |
| O101     | C101        | Mar 15     | ₹5,000 |
| O102     | C101        | Jul 20     | ₹8,000 |

### 14.1 Perform a temporal lookup during fact loading

```sql
SELECT
    f.order_id,
    d.customer_sk,
    f.order_ts,
    f.order_amount
FROM staging_orders f
LEFT JOIN dim_customer d
    ON f.customer_id = d.customer_id

   AND f.order_ts >= d.effective_start_ts
   AND f.order_ts < d.effective_end_ts

   AND d.is_deleted = FALSE;
```

Result:

| Order ID | Customer SK | Amount |
| -------- | ----------- | ------ |
| O101     | 1001        | ₹5,000 |
| O102     | 1002        | ₹8,000 |

Store the resolved surrogate key in the fact table. Preserve the original business key for reconciliation and handle unmatched facts explicitly through a special member, inferred member or quarantine policy. A sale during a deleted interval may be an exception under the contract; filtering deleted dimension versions does not justify silently dropping that sale. Require at most one applicable match.

### 14.2 Query historical revenue

```sql
SELECT
    d.city,
    SUM(f.order_amount) AS total_revenue
FROM fact_order f
JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
GROUP BY d.city;
```

#### Revenue by historical customer city

| Historical city | Revenue |
| --- | --- |
| Delhi | ₹5,000 |
| Mumbai | ₹8,000 |
| Total | ₹13,000 |

If the dimension were joined using only `customer_id`, each order would match both historical versions.

The incorrect total would become ₹26,000 instead of ₹13,000.

This is why historical fact tables should normally reference the dimension's surrogate key rather than merely its business key.

## 15. How do you make SCD Type 2 processing idempotent?

Idempotency means that processing the same logical input repeatedly produces the same final state.

Suppose a pipeline successfully processes one million CDC records, commits the dimension, and then crashes before checkpoint completion.

When restarted, Spark might replay those records.

Without idempotency, the replay could create duplicate historical versions.

[data-warehouse-diagram:scd2-replay-recovery]

#### Production safeguards

| Mechanism                      | Purpose                                     |
| ------------------------------ | ------------------------------------------- |
| Stable source event ID         | Identify previously processed events        |
| Deterministic version identity | Prevent duplicate historical versions       |
| Attribute hash                 | Ignore unchanged states                     |
| Source sequence tracking       | Detect stale and out-of-order events        |
| Atomic MERGE                   | Prevent partially applied dimension changes |
| Kafka offset management        | Track source consumption                    |
| Immutable raw events           | Support recovery and replay                 |
| Stable surrogate-key mapping   | Reuse the same key for the same version     |
| Batch audit metadata           | Track processing and reconciliation         |

A batch audit table might look like:

```sql
CREATE TABLE etl_batch_audit (
    pipeline_name       VARCHAR(100),
    batch_id            VARCHAR(100),
    source_start_offset VARCHAR(255),
    source_end_offset   VARCHAR(255),
    records_read        BIGINT,
    records_inserted    BIGINT,
    records_expired     BIGINT,
    records_unchanged   BIGINT,
    records_deleted     BIGINT,
    status              VARCHAR(20),
    started_at          TIMESTAMP,
    completed_at        TIMESTAMP
);
```

Where the audit table and dimension cannot participate in the same transaction, do not assume an audit record alone guarantees exactly-once processing.

Use replay-safe dimension writes and reconcile audit state with committed target state.

## 16. Performance optimization for large-scale SCD Type 2 dimensions

Consider a customer dimension with:

- 100 million unique customers.
- Five historical versions per customer on average.
- 500 million dimension rows.
- One million daily customer changes.

Scanning and comparing all 500 million rows for every incremental batch would be unnecessarily expensive.

### 16.1 Estimate historical data growth

#### Illustrative SCD Type 2 capacity estimate

This is a separate long-term growth model starting from 100 million initial current rows, rather than from the 500-million-row operating example above.

| Assumption | Value |
| --- | --- |
| Constant customer population | 100 million |
| Daily version-generating change rate | 1% |
| New versions per day | 1 million |
| New versions per modeled year | 365 million |
| Modeled retention duration | Five 365-day years |
| Uncompressed row size | 500 bytes |

| Modeled year | Total retained rows |
| --- | --- |
| 0 | 100 million |
| 1 | 465 million |
| 2 | 830 million |
| 3 | 1,195 million |
| 4 | 1,560 million |
| 5 | 1,925 million, approximately 1.93 billion |

Estimated raw storage is 1.925 billion × 500 bytes = 962.5 GB, or approximately 0.96 TB in decimal units. The model assumes one version per counted change, no history purging and a constant population; it excludes compression, indexes, snapshots and file metadata. Actual calendar years and correction-generated interval splits can change the result.

Even a relatively small daily change rate can create billions of historical dimension records over several years.

### 16.2 Filter current records and affected keys

Instead of comparing the incoming batch against the entire dimension, restrict the lookup to business keys affected by the batch.

```sql
SELECT d.*
FROM dim_customer d
JOIN (
    SELECT DISTINCT customer_id
    FROM staging_customer
) s
    ON d.customer_id = s.customer_id
WHERE d.is_current = TRUE;
```

This helps reduce the amount of data participating in comparison and joining. Actual physical scan reduction depends on storage layout and query optimization.

### 16.3 Maintain separate current and historical tables

For extremely large dimensions, another design is:

[data-warehouse-diagram:scd2-current-history-storage]

A unified view can expose the complete dimension.

```sql
CREATE VIEW dim_customer_all AS

SELECT * FROM dim_customer_current

UNION ALL

SELECT * FROM dim_customer_history;
```

| Advantages                          | Disadvantages                |
| ----------------------------------- | ---------------------------- |
| Smaller current-state lookup        | Additional table maintenance |
| Faster operational dimension access | More complicated atomicity   |
| Independent storage optimization    | Potential consistency issues |
| Efficient historical retention      | More complicated lineage     |

This approach is useful when current-state queries are dominant and the historical dimension is very large.

However, moving records between two independent lakehouse tables can introduce cross-table consistency problems. A single transactional dimension table is often simpler.

### 16.4 Partitioning and clustering

| Platform   | Optimization approach                             |
| ---------- | ------------------------------------------------- |
| Redshift   | Appropriate distribution and sort keys            |
| Snowflake  | Micro-partition pruning and selective clustering  |
| BigQuery   | Suitable partitioning and business-key clustering |
| Iceberg    | Bucket transforms, sorting, file pruning          |
| Delta Lake | Clustering and file-level data skipping           |
| PostgreSQL | Business-key and temporal indexes                 |

Avoid partitioning directly by a high-cardinality customer ID.

For Iceberg, bucketing by customer ID may be useful for update-heavy workloads. Partitioning by effective start date may help historical scans but may be less effective for locating current versions of customers created many years ago.

The correct layout depends on update frequency, lookup patterns, data skew, and file sizes.

### 16.5 Copy-on-write versus merge-on-read

For an Iceberg-based implementation:

| Parameter           | Copy-on-write                | Merge-on-read                                                 |
| ------------------- | ---------------------------- | ------------------------------------------------------------- |
| Updates             | Rewrite affected data files  | Record changes using supported delete mechanisms and new rows |
| Write latency       | Generally higher             | Generally lower                                               |
| Read latency        | Generally lower              | May require additional reconciliation                         |
| Write amplification | Higher for scattered updates | Often lower initially                                         |
| Maintenance         | File compaction              | Compaction and delete-file management                         |
| Suitable workload   | Read-heavy analytics         | Frequent incremental mutations                                |

For frequent CDC updates, merge-on-read may reduce immediate write amplification, while scheduled compaction helps maintain read performance.

The exact behavior depends on the Iceberg runtime, table format version, and configured write modes.

### 16.6 Additional optimization considerations

| Problem                        | Solution                                            |
| ------------------------------ | --------------------------------------------------- |
| Small files                    | Periodic compaction                                 |
| Data skew                      | Key-distribution analysis and skew mitigation       |
| Expensive joins                | Pruning and appropriate join strategies             |
| Repeated source scans          | Materialized incremental staging                    |
| Frequently changing attributes | Mini-dimensions or separate history tables          |
| Excessive snapshots            | Snapshot expiration according to retention policies |
| Schema evolution               | Controlled schema and hash-version migrations       |
| Large MERGE operations         | Batch mutations and optimize target-file locality   |

Avoid tracking highly volatile operational metadata as Type 2 attributes. For example, tracking a customer's `last_login_timestamp` could create a historical version every time the customer logs in.

Such information is generally better represented as an event fact table.

## 17. Monitoring and data quality in production

A production SCD Type 2 pipeline should monitor both infrastructure health and business-level correctness.

### 17.1 Example batch processing dashboard

Illustrative daily SCD Type 2 processing metrics, not benchmark results:

| Metric | Value |
| --- | --- |
| Incoming records | 1,000,000 |
| Processing duration | 8 minutes 24 seconds |
| New historical versions | 100,000 |
| Duplicate active records | 0 |
| Temporal overlaps | 0 |
| Invalid date ranges | 0 |
| Missing dimension references | 0 |

| Input classification | Records | Share |
| --- | --- | --- |
| Unchanged | 900,000 | 90% |
| Changed customers | 80,000 | 8% |
| New customers | 15,000 | 1.5% |
| Deleted customers | 5,000 | 0.5% |

This example assumes that deletions create tombstone versions.

Therefore:

- 80,000 changed customers generate 80,000 expirations and insertions.
- 15,000 new customers generate 15,000 insertions.
- 5,000 deleted customers generate 5,000 expirations and tombstone insertions.
- Total inserted versions: 100,000.
- Total expired versions: 85,000.
- Net dimension row growth: 100,000.

### 17.2 Important monitoring metrics

| Category              | Metrics                                         |
| --------------------- | ----------------------------------------------- |
| Ingestion             | CDC lag, Kafka consumer lag, events received    |
| Processing            | Batch duration, throughput, retry count         |
| Change detection      | Changed, unchanged, inserted, deleted counts    |
| Data quality          | Null business keys, invalid timestamps          |
| Temporal integrity    | Overlaps, invalid intervals, unexpected gaps    |
| Uniqueness            | Duplicate surrogate keys and active records     |
| Referential integrity | Facts without matching dimensions               |
| Storage               | Table growth, file count, average file size     |
| Transactions          | Commit failures, concurrent write conflicts     |
| Freshness             | Last successful processing time                 |
| Late data             | Late-arriving events and historical corrections |

### 17.3 Production test cases

Before releasing an SCD Type 2 pipeline, I would test the following scenarios.

#### Production testing checklist

1. New customer insertion
2. Existing customer without changes
3. Single tracked attribute change
4. Multiple tracked attributes changed
5. NULL to non-NULL transition
6. Non-NULL to NULL transition
7. Change to an untracked attribute
8. Duplicate source event
9. Complete batch replay
10. Multiple changes on the same day
11. Identical timestamps with different sequence numbers
12. Late-arriving historical change
13. Out-of-order CDC events
14. Source record deletion
15. Deleted customer reactivation
16. Concurrent updates to the same business key
17. Failure between expiration and insertion
18. Source schema evolution
19. Incomplete source snapshot
20. Historical fact-to-dimension reconciliation

## 18. Common mistakes in SCD Type 2 implementation

| Mistake                                         | Consequence                    | Correct approach                     |
| ----------------------------------------------- | ------------------------------ | ------------------------------------ |
| Updating attributes directly                    | Historical data lost           | Insert a new version                 |
| Using business key as primary key               | Cannot store multiple versions | Use version surrogate keys           |
| Using DATE for intraday changes                 | Ambiguous history              | Use precise timestamps               |
| Using processing time as business time          | Incorrect historical reporting | Use reliable effective time          |
| Subtracting one second from end date            | Gaps in validity               | Use half-open intervals              |
| Comparing attributes without NULL handling      | Changes missed                 | Null-safe comparison                 |
| Hashing all metadata columns                    | Unnecessary versions           | Hash tracked attributes              |
| Retaining only latest CDC event                 | Intermediate history lost      | Process all meaningful changes       |
| Separate non-atomic update and insert           | Missing current record         | Atomic transaction or MERGE          |
| Using MAX(SK) + 1                               | Duplicate surrogate keys       | Stable key allocation                |
| Ignoring late-arriving events                   | Incorrect historical timeline  | Reconcile affected intervals         |
| Assuming checkpoints ensure exactly-once writes | Duplicate versions             | Idempotent target mutations          |
| Inferring deletes from incomplete snapshots     | Mass accidental deletion       | Validate authoritative snapshots     |
| Joining facts by business key alone             | Double-counting                | Resolve historical surrogate key     |
| Allowing uncontrolled concurrent writers        | Multiple current versions      | Coordinated key ownership            |
| Regenerating all keys during backfill           | Broken fact references         | Preserve existing version identities |

## 19. Recommended enterprise architecture

For a large-scale AWS-based data platform using Kafka, Spark, Iceberg, Airflow, and Trino, I would implement the following architecture.

[data-warehouse-diagram:scd2-enterprise-platform]

#### Key architectural decisions

| Component           | Design choice                                           |
| ------------------- | ------------------------------------------------------- |
| Source ingestion    | Log-based CDC                                           |
| Message transport   | Kafka, partitioned by business key where appropriate    |
| Raw storage         | Immutable Iceberg event tables                          |
| Processing          | Spark on EMR                                            |
| Change detection    | SHA-256 of tracked attributes                           |
| Event ordering      | Business timestamp and source sequence                  |
| Validity convention | Half-open timestamp intervals                           |
| Surrogate keys      | Persisted numeric mapping or deterministic version keys |
| Dimension writes    | Atomic MERGE                                            |
| Delete strategy     | Logical deletion versions                               |
| Late events         | Reconcile affected historical timelines                 |
| Recovery            | Immutable source replay and idempotent writes           |
| Data quality        | Uniqueness, overlap and referential-integrity checks    |
| Orchestration       | Airflow for batch jobs and reconciliation               |
| Query engine        | Trino or compatible warehouse engines                   |

The example implementations above assume reliable source event identities and effective timestamps. The basic SQL MERGE and PySpark examples cover the in-order, single-change-per-key case; complete CDC history requires the additional sequencing, interval-building, and historical reconciliation logic described in Sections 8 and 9. They are reference implementations rather than tested, deployment-ready pipelines for every warehouse dialect.

## 20. Interview-ready answer

**Question: How would you implement an SCD Type 2 dimension in a production data warehouse?**

I would design the dimension with a stable business key, a unique surrogate key for every historical version, effective start and end timestamps, a current-record flag, deletion status, and an attribute hash.

For ingestion, I would prefer log-based CDC using Debezium and Kafka. The incoming events would be persisted in an immutable raw layer to support replay, recovery, and auditing.

During transformation, I would normalize the attributes, deduplicate source events, order them using source timestamps and sequence numbers, and calculate a deterministic hash of the Type 2 attributes.

I would compare incoming records against the relevant dimension versions and classify them as new, changed, unchanged, deleted, or late-arriving.

For changed records, I would expire the previous version by setting its effective end timestamp to the new version's effective start timestamp and marking it non-current. I would then insert the new version with a unique surrogate key. Both operations would execute atomically using a transactional UPDATE and INSERT or a staged MERGE.

To support multiple changes within a day, I would use high-precision timestamps and source sequencing. When multiple changes occur in the same batch, I would use window functions such as LAG and LEAD to construct the complete validity timeline rather than retaining only the latest state.

For late-arriving events, I would reconcile the affected historical intervals while preserving existing surrogate keys wherever possible.

I would handle deletes using logical deletion versions so that historical data and entity lifecycle information remain available.

To prevent duplicate current records and overlapping validity ranges, I would implement coordinated writes, replay-stable version identities, atomic transactions, and automated temporal data-quality validations.

Finally, I would resolve dimension surrogate keys based on the fact's business event timestamp during fact loading, ensuring that historical transactions reference the correct dimension version.

**The biggest challenge in production SCD Type 2 is not writing the MERGE statement. It is maintaining a correct, consistent, ordered, and replay-safe historical timeline under failures, concurrency, duplicate events, and late-arriving data.**
