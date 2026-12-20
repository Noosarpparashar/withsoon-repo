# An incremental pipeline is generating duplicate records. How would you troubleshoot it?

Duplicate records in an incremental data pipeline typically indicate a problem with **incremental extraction, retry handling, checkpoint management, CDC processing, transformation logic, or target-side write operations**.

A production-grade incremental pipeline should be idempotent. Processing the same input multiple times should produce the same logical target state as processing it once.

For example, if an incremental pipeline processes 100,000 transactions and fails immediately after committing them to the data warehouse, restarting the pipeline should not insert another 100,000 transactions.

My troubleshooting approach would involve identifying the duplicate pattern, tracing records across pipeline layers, isolating the root cause, repairing affected data, and implementing permanent idempotency guarantees.

Examples use independent schemas and normalized metadata. SQL dialects, parameter binding and transaction/concurrency behavior vary by warehouse; fragments and transaction outlines are explanatory. The conditional MERGE examples use Snowflake-style syntax, and a separate Redshift form is supplied below. Code has not been executed against a live warehouse or Spark cluster.

## 1. Understand the incremental pipeline architecture

Consider a CDC-based incremental data pipeline using Kafka, Spark, and a data warehouse.

Potential duplicate-generation points across an incremental pipeline.

[data-warehouse-diagram:dw-duplicates-architecture]

Duplicates can originate at any layer. Therefore, I would not immediately assume that the warehouse or MERGE statement is responsible.

| Pipeline layer   | Potential cause                                   |
| ---------------- | ------------------------------------------------- |
| Source database  | Duplicate business records                        |
| CDC connector    | Replayed change events                            |
| Kafka            | Duplicate production or consumption               |
| Raw storage      | Same files ingested multiple times                |
| Spark processing | Checkpoint reset or failed job retry              |
| Transformation   | Incorrect joins or deduplication                  |
| Staging          | Multiple records per target business key          |
| Warehouse        | Incorrect MERGE condition or repeated INSERT      |
| Orchestration    | Concurrent or overlapping pipeline executions     |
| Reporting        | Incorrect joins between fact and dimension tables |

## 2. Identify and characterize the duplicates

Before fixing anything, I would establish what constitutes a duplicate.

### 2.1 Identify the expected grain of the table

The expected grain determines whether multiple records are legitimate or erroneous.

| Table                    | Expected grain                               |
| ------------------------ | -------------------------------------------- |
| Customer dimension       | One row per customer for SCD Type 1          |
| Order fact               | One row per order                            |
| Order item fact          | One row per order item                       |
| Transaction fact         | One row per transaction                      |
| Account balance snapshot | One row per account per date                 |
| SCD Type 2 dimension     | One row per entity version                   |
| CDC event table          | One row per uniquely identified change event |

For example, consider a transaction table:

| transaction_id | customer_id | amount | updated_at |
| -------------- | ----------- | ------ | ---------- |
| T101           | C001        | 5,000  | 10:00      |
| T102           | C002        | 8,000  | 10:05      |
| T101           | C001        | 5,000  | 10:00      |
| T103           | C003        | 3,000  | 10:10      |

Here, `T101` is duplicated if the table's grain is one row per transaction.

However, two records with the same `customer_id` in an SCD Type 2 dimension may represent valid historical versions.

### 2.2 Identify duplicate business keys

```sql
SELECT
    transaction_id,
    COUNT(*) AS record_count
FROM fact_transactions
GROUP BY transaction_id
HAVING COUNT(*) > 1
ORDER BY record_count DESC;
```

For a multi-tenant warehouse, the business key may be composite:

```sql
SELECT
    tenant_id,
    transaction_id,
    COUNT(*) AS record_count
FROM fact_transactions
GROUP BY tenant_id, transaction_id
HAVING COUNT(*) > 1;
```

### 2.3 Quantify the duplicate impact

```sql
WITH key_counts AS (
    SELECT
        transaction_id,
        COUNT(*) AS record_count
    FROM fact_transactions
    GROUP BY transaction_id
)
SELECT
    SUM(record_count) AS total_records,
    COUNT(*) AS distinct_keys,
    SUM(record_count - 1) AS excess_records,
    100.0 * SUM(record_count - 1)
        / NULLIF(SUM(record_count), 0)
        AS duplicate_percentage
FROM key_counts;
```

[data-warehouse-diagram:dw-duplicates-impact]

Chosen incident: **1.2 million rows − one million distinct valid business keys = 200,000 excess rows**; excess/total is **16.67%**, while excess/distinct is **twenty percent**. Define the denominator and report NULL/invalid keys separately.

I would also calculate the financial and business impact. Duplicate transactions could inflate revenue, outstanding balances, payment amounts, customer lifetime value, and other critical KPIs.

### 2.4 Analyze the duplicate pattern

```sql
SELECT
    transaction_id,
    amount,
    source_updated_at,
    source_sequence,
    batch_id,
    pipeline_run_id,
    ingestion_timestamp
FROM fact_transactions
WHERE transaction_id = 'T101'
ORDER BY ingestion_timestamp;
```

The duplicate pattern often reveals the cause.

| Observation                          | Likely root cause                            |
| ------------------------------------ | -------------------------------------------- |
| Identical payload, different run IDs | Pipeline retry or replay                     |
| Identical source offsets             | Reprocessed CDC events                       |
| Same batch ID, multiple copies       | Repeated write within a batch                |
| Same key, different payloads         | Updates incorrectly treated as inserts       |
| Duplicates at time-window boundaries | Incorrect watermark logic                    |
| Duplicates following deployment      | Checkpoint reset or code regression          |
| Duplicates only for specific tenants | Missing tenant key in processing logic       |
| Duplicates following a join          | One-to-many or many-to-many join             |
| Duplicates following backfill        | Overlapping incremental and historical loads |

Retain source stream/generation, event and business identities, source position/version, ingestion time and logical batch/attempt identities. Apply the full tenant/source composite key consistently to profiling, joins and writes; single-key queries here assume a single identity scope. Payload hashes aid investigation but do not alone establish that two legitimate postings are duplicates.

## 3. Could retries be causing duplicate writes?

Yes. This is one of the most common causes of duplicate records in production incremental pipelines.

Distributed data pipelines frequently experience transient failures, including network timeouts, executor failures, database connection failures, orchestration timeouts, and warehouse unavailability.

Retrying failed operations is necessary for reliability. However, retries become dangerous when target write operations are not idempotent.

### 3.1 Understand the failure scenario

Suppose an Airflow DAG executes a Spark job every 15 minutes.

The Spark job reads 10,000 new transactions and inserts them into Redshift.

### Failure after target commit

[data-warehouse-diagram:dw-duplicates-retry]

The actual problem is not the retry itself. The problem is that the pipeline cannot safely repeat an operation that has already succeeded.

### 3.2 Investigate orchestration and execution logs

I would investigate:

- Airflow task retry history and attempt numbers.
- Spark application and executor logs.
- Warehouse query and transaction history.
- Database commit timestamps.
- Network and connection timeout errors.
- Manual reruns of completed pipelines.
- Overlapping scheduled executions.
- Warehouse commits followed by checkpoint failures.

For example:

| Run ID | Batch ID | Attempt | Rows inserted | Status  |
| ------ | -------- | ------- | ------------- | ------- |
| RUN001 | B101     | 1       | 10,000        | Timeout |
| RUN002 | B101     | 2       | 10,000        | Success |
| RUN003 | B102     | 1       | 12,000        | Success |

Although `RUN001` reported a timeout, the target write may have succeeded.

This is known as an **ambiguous commit outcome**: the client does not know whether the server committed the transaction.

### 3.3 Identify repeated batch writes

```sql
SELECT
    batch_id,
    COUNT(*) AS total_records,
    COUNT(DISTINCT transaction_id) AS unique_records,
    COUNT(DISTINCT pipeline_run_id) AS execution_count
FROM fact_transactions
GROUP BY batch_id
HAVING COUNT(*) > COUNT(DISTINCT transaction_id);
```

For a current-state transaction table, this helps identify batches containing repeated business keys. For an event-history table, I would instead compare unique event identities.

### 3.4 Replace non-idempotent INSERT operations

**Problematic implementation:**

```sql
INSERT INTO fact_transactions
SELECT *
FROM staging_transactions;
```

Every execution appends records, regardless of whether they already exist.

**Version-aware implementation — Snowflake-style conditional MERGE:**

This first single-key example assumes one tenant/source identity scope and a target without duplicate keys. Conditional WHEN MATCHED AND is supported in Snowflake/BigQuery-style MERGE, but is not the documented Redshift MERGE form. The Redshift adaptation in section 10.3 puts the version guard inside assigned expressions. [Snowflake MERGE](https://docs.snowflake.com/en/sql-reference/sql/merge), [Redshift MERGE](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html).

```sql
MERGE INTO fact_transactions AS target
USING staging_transactions AS source

ON target.transaction_id = source.transaction_id

WHEN MATCHED
     AND source.source_sequence > target.source_sequence
THEN UPDATE SET
    amount = source.amount,
    status = source.status,
    source_sequence = source.source_sequence

WHEN NOT MATCHED THEN
    INSERT (
        transaction_id,
        amount,
        status,
        source_sequence
    )
    VALUES (
        source.transaction_id,
        source.amount,
        source.status,
        source.source_sequence
    );
```

This assumes that staging contains at most one record per transaction and that source sequences are comparable and non-null.

When the same batch is processed again, existing records are matched rather than inserted. Older events cannot overwrite newer records.

### 3.5 Implement a batch execution ledger

I would maintain a control table that records successfully committed logical batches.

```sql
CREATE TABLE pipeline_batch_control (
    pipeline_name       VARCHAR(200),
    batch_id            VARCHAR(200),
    lower_watermark     TIMESTAMP,
    upper_watermark     TIMESTAMP,
    source_record_count BIGINT,
    status              VARCHAR(30),
    started_at          TIMESTAMP,
    committed_at        TIMESTAMP
);
```

Example:

| Pipeline     | Batch ID | Watermark range | Status    |
| ------------ | -------- | --------------- | --------- |
| Transactions | B101     | 10:00–10:15     | COMMITTED |
| Transactions | B102     | 10:15–10:30     | COMMITTED |
| Transactions | B103     | 10:30–10:45     | FAILED    |
| Transactions | B104     | 10:45–11:00     | PENDING   |

The batch ID must identify the logical input range, not the execution attempt. A retried batch must reuse the same logical identity.

[data-warehouse-diagram:dw-duplicates-ledger]

Atomically commit target effects and the ledger when the same system supports it. The table DDL alone does not enforce unique batch claims or implement the commented ownership/check steps; use warehouse-appropriate serialization or enforced uniqueness. Commit only contiguous completed source ranges, never advance a single cursor past the failed B103 merely because a later batch succeeded. The following transaction is a protocol outline.

```text
BEGIN;

-- Acquire appropriate batch ownership or write lock.

-- Verify that the batch is not already committed.

-- Execute idempotent target MERGE.

-- Record successful batch completion.

-- Advance the extraction watermark.

COMMIT;
```

If any operation fails before the transaction commits, the entire transaction rolls back.

Where the control table and target reside in different systems, I cannot assume atomicity between them. I would instead rely on idempotent target writes, durable commit metadata, and reconciliation during recovery.

## 4. Could the watermark or checkpoint be incorrect?

Yes. Incorrect watermark or checkpoint management can cause both duplicate processing and permanent data loss.

### 4.1 Understand the different types of watermarks

The term watermark can refer to different mechanisms.

| Mechanism            | Purpose                                                      |
| -------------------- | ------------------------------------------------------------ |
| Extraction watermark | Tracks the last successfully extracted source position       |
| Event-time watermark | Controls late-event processing and streaming state retention |
| Kafka offset         | Tracks position within a Kafka partition                     |
| CDC log position     | Tracks progress through database transaction logs            |
| Spark checkpoint     | Stores streaming progress, state, and recovery information   |
| Processing timestamp | Records when the pipeline processed a record                 |

These mechanisms should not be treated as interchangeable.

### 4.2 Incorrect timestamp boundary conditions

Consider a pipeline using `updated_at` for incremental extraction.

```sql
SELECT *
FROM source_transactions
WHERE updated_at >= :last_watermark
  AND updated_at <= :current_watermark;
```

Suppose the pipeline runs with the following boundaries.

A transaction updated exactly at 10:15 is extracted by both batches.

[data-warehouse-diagram:dw-duplicates-boundaries]

One solution is to use half-open intervals.

```sql
SELECT *
FROM source_transactions
WHERE updated_at >= :lower_watermark
  AND updated_at < :upper_watermark;
```

| Batch | Lower boundary  | Upper boundary  |
| ----- | --------------- | --------------- |
| B101  | 10:00 inclusive | 10:15 exclusive |
| B102  | 10:15 inclusive | 10:30 exclusive |
| B103  | 10:30 inclusive | 10:45 exclusive |

However, correct boundary conditions alone do not protect against late commits, unreliable source timestamps, or retries.

### 4.3 Multiple records sharing the same timestamp

Suppose the source contains:

| transaction_id | updated_at |
| -------------- | ---------- |
| T101           | 10:15:00   |
| T102           | 10:15:00   |
| T103           | 10:15:00   |
| T104           | 10:15:01   |

The pipeline processes T101 and T102 before reaching its extraction limit.

If the watermark is advanced to `10:15:00`, using the following condition can skip T103:

```text
WHERE updated_at > '10:15:00'
```

Using `>=` could reprocess T101 and T102.

For a stable source snapshot, use a non-NULL composite cursor with deterministic timestamp precision, timezone, ID type and collation, ideally inside a captured upper boundary. A live mutable source can move records across pages; a timestamp/ID cursor alone cannot provide a complete change log or recover hard deletes.

```sql
SELECT *
FROM source_transactions
WHERE (
    updated_at > :last_updated_at
    OR (
        updated_at = :last_updated_at
        AND transaction_id > :last_transaction_id
    )
)
ORDER BY updated_at, transaction_id
LIMIT 100000;
```

The pipeline persists both:

```text
last_updated_at     = 10:15:00
last_transaction_id = T102
```

This resolves timestamp ties during ordered pagination, although it does not solve late commits or records whose timestamps move backward.

Where possible, I prefer a reliable database change-log position or monotonically ordered source change sequence over application-generated timestamps.

### 4.4 Watermark updated at the wrong time

There are two common failure scenarios.

| Operation sequence                          | Failure                | Consequence                         |
| ------------------------------------------- | ---------------------- | ----------------------------------- |
| Advance watermark → write target            | Target write fails     | Data loss                           |
| Write target → advance watermark            | Watermark update fails | Data replay and possible duplicates |
| Atomic target write and watermark update    | Transaction fails      | Safe rollback                       |
| Idempotent target write → advance watermark | Watermark update fails | Safe replay                         |

If a single atomic transaction is unavailable, I would generally prefer the fourth approach.

Reprocessing data safely is better than silently skipping it.

### 4.5 Intentional lookback windows

Real-world source systems can contain delayed transactions, clock differences, and late database commits.

To handle this, pipelines often intentionally reprocess a historical interval.

```sql
SELECT *
FROM source_transactions
WHERE updated_at >= :last_watermark
                    - INTERVAL '30 minutes'
  AND updated_at < :upper_watermark;
```

For example:

| Scheduled run | Extraction window |
| ------------- | ----------------- |
| 10:15         | 09:30–10:15       |
| 10:30         | 09:45–10:30       |
| 10:45         | 10:00–10:45       |

These intervals assume the previously committed watermark equals the prior scheduled boundary: at 10:15, last watermark 10:00 minus thirty minutes gives 09:30. They deliberately overlap; the effective extraction interval is forty-five minutes for each fifteen-minute run in this illustration.

The overlapping extraction is not a design problem if the target write is idempotent.

The lookback duration should be based on measured source lateness. Records arriving beyond the lookback window require reconciliation or a separate recovery mechanism.

### 4.6 Spark Structured Streaming checkpoint problems

[data-warehouse-diagram:dw-duplicates-checkpoint]

Consider the following streaming pipeline:

```python
query = (
    kafka_df.writeStream
    .foreachBatch(process_batch)
    .option(
        "checkpointLocation",
        "s3://data-platform/checkpoints/transactions/"
    )
    .start()
)
```

Potential causes of duplicate processing include:

- Accidentally deleting the checkpoint directory.
- Changing the checkpoint path during deployment.
- Restoring an old checkpoint backup.
- Starting multiple streaming queries against the same target.
- Restarting without the original progress information.
- Reusing a checkpoint for an incompatible streaming query.
- Committing target data before Spark records batch completion.

foreachBatch is at-least-once by default and depends on sink implementation for replay-safe effects. Its callback must durably write/validate the intended batch before returning success, and propagate failures. Keep a unique durable checkpoint per compatible query and preserve sink identity across recovery. [Spark foreachBatch semantics](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html).

I would investigate Spark query progress metrics such as:

```json
{
  "batchId": 101,
  "numInputRows": 10000,
  "sources": [
    {
      "startOffset": {
        "transactions": {
          "0": 50000
        }
      },
      "endOffset": {
        "transactions": {
          "0": 60000
        }
      }
    }
  ]
}
```

If multiple executions process the same offset range, I would determine whether it was a legitimate recovery operation or an unintended checkpoint reset.

Namespace batch IDs with the pipeline/query generation and durable source manifest; batch numbering can restart after checkpoint replacement. Kafka end offsets are exclusive: [50,000, 60,000) spans ten thousand offset positions in the JSON example, but offsets need not map one-for-one to returned rows under compaction/transactions. Kafka identities also need cluster and topic lifecycle scope; republished source changes can have different Kafka identities.

### 4.7 Streaming watermark-based deduplication

[data-warehouse-diagram:dw-duplicates-stream-dedup]

Spark supports stateful deduplication within an event-time watermark horizon.

For example, in a compatible Spark version:

```python
deduplicated_df = (
    events_df
    .withWatermark("event_time", "2 hours")
    .dropDuplicatesWithinWatermark(["event_id"])
)
```

This API requires a supported Spark release and a valid event-time column. Pick a watermark delay that exceeds the expected timestamp difference between duplicate deliveries, and validate invalid/future timestamps. It offers bounded-state suppression, not permanent business-key uniqueness or sink commit coordination. [Spark streaming deduplication](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html).

However, it is not a permanent uniqueness guarantee. Events outside the retained state horizon may be dropped as late, or duplicates outside the remembered identity horizon may not be recognized.

Therefore, warehouse-level idempotency is still required.

## 5. Could duplicate records exist in the CDC source?

Yes. CDC systems must generally be designed with the possibility of repeated event delivery.

### 5.1 Understand CDC delivery semantics

Consider a PostgreSQL database with Debezium capturing changes from the Write-Ahead Log.

A connector may successfully publish events to Kafka but fail before durably recording its latest source position.

After restarting, it resumes from an earlier position and may publish the same changes again.

Debezium documents repeated events during PostgreSQL connector recovery under relevant delivery configurations. Inspect the actual connector/Kafka Connect guarantees and stored source offsets rather than assuming a universal exactly-once pipeline. [Connector recovery behavior](https://debezium.io/documentation/reference/stable/connectors/postgresql.html).

### 5.2 Distinguish event duplicates from legitimate changes

Consider the following CDC events.

| Order ID | Operation | Source sequence | Amount |
| -------- | --------- | --------------- | ------ |
| O101     | INSERT    | 1001            | 5,000  |
| O101     | UPDATE    | 1002            | 6,000  |
| O101     | UPDATE    | 1002            | 6,000  |
| O101     | UPDATE    | 1003            | 7,000  |
| O101     | DELETE    | 1004            | —      |

There are five delivered records but only four distinct source changes.

[data-warehouse-diagram:dw-duplicates-event-order]

The repeated event with sequence `1002` is a duplicate.

The other events represent legitimate changes to the same order.

If I simply execute:

```python
df.dropDuplicates(["order_id"])
```

I could incorrectly discard valid updates and deletes.

I must distinguish:

| Identity type  | Example                       | Purpose                          |
| -------------- | ----------------------------- | -------------------------------- |
| Business key   | O101                          | Identifies the order             |
| Event identity | O101 + source change position | Identifies a particular change   |
| Kafka identity | Topic + partition + offset    | Identifies a Kafka record        |
| Source version | Ordered change sequence       | Determines which change is newer |
| Batch identity | B101                          | Identifies an extraction unit    |

### 5.3 Inspect raw CDC metadata

I would ensure the raw layer preserves metadata such as:

```json
{
  "source_system": "postgres-finance",
  "source_table": "public.transactions",
  "transaction_id": "T101",
  "operation": "u",
  "source_position": "123456789",
  "source_transaction_id": "87901",
  "source_event_sequence": 4,
  "kafka_topic": "finance.transactions",
  "kafka_partition": 5,
  "kafka_offset": 950023,
  "source_timestamp": "2026-12-13T10:00:00Z"
}
```

This is an illustrative normalized metadata structure. Exact fields depend on the CDC connector and database.

A robust event identity might be derived from:

```text
source system
+ source log generation or stream identity
+ table
+ source log position
+ intra-transaction event sequence
+ business key
```

The exact combination must uniquely identify a change for the specific database and connector.

A log position or transaction ID alone is not necessarily unique for every changed row.

[data-warehouse-diagram:dw-duplicates-cdc-identity]

### 5.4 Detect duplicate CDC events

```sql
SELECT
    source_system,
    source_table,
    event_id,
    COUNT(*) AS delivery_count
FROM raw_cdc_transactions
GROUP BY
    source_system,
    source_table,
    event_id
HAVING COUNT(*) > 1;
```

I would then compare the source identity with Kafka offsets.

| Event ID | Partition | Offset | Interpretation                     |
| -------- | --------- | ------ | ---------------------------------- |
| E1001    | 2         | 5001   | Original delivery                  |
| E1001    | 2         | 5001   | Consumer or sink replay            |
| E1002    | 2         | 5002   | Original delivery                  |
| E1002    | 2         | 5010   | Duplicate production or CDC replay |

This helps distinguish where the duplication occurred.

### 5.5 Investigate source database duplicates

Sometimes the CDC system is working correctly, but the application itself creates duplicate business transactions.

For example:

| Database primary key | Payment reference | Amount |
| -------------------- | ----------------- | ------ |
| 1001                 | PAY001            | 10,000 |
| 1002                 | PAY001            | 10,000 |

The database primary keys are different, so CDC correctly publishes two inserts.

However, `PAY001` may be expected to be unique from a business perspective.

```sql
SELECT
    payment_reference,
    COUNT(*) AS record_count
FROM source_payments
GROUP BY payment_reference
HAVING COUNT(*) > 1;
```

In this case, the root cause is upstream application logic, potentially caused by a repeated API request without an idempotency key.

The fix may require application-level idempotency and an enforced source database uniqueness constraint.

The warehouse should not silently discard these records without confirming the business rules.

### 5.6 Kafka exactly-once versus warehouse exactly-once

An idempotent Kafka producer can prevent certain duplicates caused by producer retries.

However, it does not automatically prevent duplicates caused by:

- A CDC connector replaying a source change as a new Kafka record.
- A consumer restarting from an earlier offset.
- Spark reprocessing an already committed batch.
- A warehouse executing the same INSERT twice.
- An application generating the same business transaction twice.

**Exactly-once processing is an end-to-end property, not simply a Kafka configuration.**

## 6. Could the MERGE condition be incorrect?

Yes. Incorrect MERGE logic is another major cause of duplicates, particularly in CDC pipelines and incremental data warehouse transformations.

A MERGE statement is not inherently idempotent. Its correctness depends on the matching key, source uniqueness, version handling, and concurrency controls.

### 6.1 Using mutable columns in the matching condition

[data-warehouse-diagram:dw-duplicates-merge-key]

Consider a target customer table.

| Customer ID | Email            | City  |
| ----------- | ---------------- | ----- |
| C101        | old\@example.com | Delhi |

A new CDC record contains:

| Customer ID | Email            | City   |
| ----------- | ---------------- | ------ |
| C101        | new\@example.com | Mumbai |

An incorrect MERGE statement might use:

```sql
MERGE INTO dim_customer AS target
USING staging_customer AS source

ON target.customer_id = source.customer_id
AND target.email = source.email

WHEN MATCHED THEN
    UPDATE SET city = source.city

WHEN NOT MATCHED THEN
    INSERT (customer_id, email, city)
    VALUES (
        source.customer_id,
        source.email,
        source.city
    );
```

Because the email changed, the matching condition evaluates to false.

The warehouse inserts a new customer instead of updating the existing one.

| Customer ID | Email            | City   |
| ----------- | ---------------- | ------ |
| C101        | old\@example.com | Delhi  |
| C101        | new\@example.com | Mumbai |

For an SCD Type 1 dimension, the correct matching condition is:

```text
ON target.customer_id = source.customer_id
```

Mutable attributes should generally belong to update conditions, not record identity.

### 6.2 Including the source version in the MERGE condition

Another common mistake is:

```text
ON target.transaction_id = source.transaction_id
AND target.source_sequence = source.source_sequence
```

Whenever a new version arrives, it does not match the existing record and is inserted.

For a current-state table, the correct approach is:

```text
ON target.transaction_id = source.transaction_id

WHEN MATCHED
     AND source.source_sequence > target.source_sequence
THEN UPDATE ...
```

For an event-history table, matching on the event identity or version may be correct. The table grain determines the appropriate condition.

### 6.3 Missing a composite business key

In a multi-tenant system, customer IDs may only be unique within each tenant.

| Tenant ID | Customer ID |
| --------- | ----------- |
| TENANT_A  | C101        |
| TENANT_B  | C101        |

An incorrect condition is:

```text
ON target.customer_id = source.customer_id
```

The correct condition is:

```text
ON target.tenant_id = source.tenant_id
AND target.customer_id = source.customer_id
```

Missing tenant keys can cause incorrect updates, cross-tenant data corruption, and incorrect matching behavior.

This is both a data quality issue and a security concern.

### 6.4 NULL values in matching columns

In SQL:

```text
NULL = NULL
```

does not evaluate to true.

Therefore, a nullable matching key can cause the same record to be inserted repeatedly.

```text
ON target.external_id = source.external_id
```

If `external_id` is null in both records, they do not match.

The preferred solution is to enforce non-null business keys and quarantine invalid records.

Where nulls are legitimately part of a composite identity, I would use an appropriate null-safe comparison supported by the warehouse.

For example:

```text
ON target.external_id
   IS NOT DISTINCT FROM source.external_id
```

However, treating all missing identifiers as the same entity can also corrupt data, so null-safe equality must reflect actual business semantics.

### 6.5 Multiple source records matching the same target

Suppose staging contains:

| Transaction ID | Amount | Source sequence |
| -------------- | ------ | --------------- |
| T101           | 5,000  | 1001            |
| T101           | 6,000  | 1002            |
| T101           | 7,000  | 1003            |

The target is a current-state table containing one row per transaction.

Passing all three records directly to MERGE is unsafe.

Different warehouses handle ambiguous source matches differently.

| Warehouse       | Multiple source rows matching a target                                                    |
| --------------- | ----------------------------------------------------------------------------------------- |
| Amazon Redshift | Standard MERGE can fail due to multiple matches                                           |
| Snowflake       | Ambiguous updates can fail or be nondeterministic depending on configuration              |
| BigQuery        | Relevant UPDATE/DELETE MERGE operations can fail when multiple source rows match a target |

Deduplicate source keys even for initially empty targets: Snowflake can insert every unmatched source copy, and BigQuery determines matches from statement-start target state rather than newly inserted rows. A default nondeterministic-match error is not a source-uniqueness constraint. [Snowflake duplicate handling](https://docs.snowflake.com/en/sql-reference/sql/merge), [BigQuery matching rules](https://cloud.google.com/bigquery/docs/reference/standard-sql/dml-syntax).

Therefore, I would deduplicate staging before MERGE.

[data-warehouse-diagram:dw-duplicates-multiple-matches]

```sql
WITH ranked_source AS (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY tenant_id, transaction_id
            ORDER BY
                source_sequence DESC,
                ingestion_timestamp DESC,
                event_id DESC
        ) AS rn
    FROM staging_transactions
)
SELECT *
FROM ranked_source
WHERE rn = 1;
```

The result:

| Transaction ID | Amount | Source sequence |
| -------------- | ------ | --------------- |
| T101           | 7,000  | 1003            |

The latest-version approach is appropriate when the target stores current state and each change contains sufficient information to reconstruct that state.

For partial updates, event history, or additive ledger events, I may need to preserve and apply all unique events in their correct order.

Before either ROW_NUMBER example, reject conflicting business payloads at the same authoritative version/event identity. Ingestion time, event_id and physical_row_id only break ties between validated equivalent copies; they do not establish business truth. Normalize source versions to a correctly ordered type and generation scope, rather than sorting numeric strings lexicographically.

### 6.6 Incorrect partition predicates

Consider this MERGE:

```text
ON target.transaction_id = source.transaction_id
AND target.transaction_date = source.transaction_date
```

Suppose an existing transaction has its date corrected from December 12 to December 13.

The transaction ID matches, but the date does not.

Consequently, the corrected record may be inserted into a new partition while the original remains in the old partition.

Partition filters are valuable for performance, but they must not change the logical identity of the record.

If records can move between partitions, the design must locate the previous record or maintain an appropriate key-to-partition mapping.

### 6.7 Out-of-order CDC events

Consider the following arrival sequence:

| Arrival order | Transaction ID | Amount | Source version |
| ------------- | -------------- | ------ | -------------- |
| 1             | T101           | 7,000  | 103            |
| 2             | T101           | 5,000  | 101            |
| 3             | T101           | 6,000  | 102            |

The correct final amount is 7,000.

If the MERGE blindly applies every incoming update, the final amount becomes 6,000.

This may not generate physical duplicates, but it produces incorrect state.

The solution is version-aware MERGE logic.

```text
WHEN MATCHED
     AND source.source_sequence > target.source_sequence
THEN UPDATE SET ...
```

### 6.8 Concurrent MERGE operations

Suppose two pipeline executions process the same transaction simultaneously.

Depending on the warehouse's concurrency and transaction semantics, one transaction might fail, be serialized, or both writes might produce conflicting data.

Potential solutions include single-writer ownership, target transaction isolation, enforced unique constraints where available, atomic batch claims, and preventing overlapping backfills and incremental loads.

Setting Airflow `max_active_runs=1` can reduce overlapping runs of a particular DAG, but it does not prevent writes from other DAGs or external applications.

[data-warehouse-diagram:dw-duplicates-concurrency]

## 7. Could transformations be generating duplicates?

Even if CDC ingestion and MERGE logic are correct, transformation logic can introduce duplicates.

### 7.1 Incorrect one-to-many joins

Consider an orders table:

| Order ID | Amount |
| -------- | ------ |
| O101     | 10,000 |

And a payments table:

| Payment ID | Order ID | Amount |
| ---------- | -------- | ------ |
| P001       | O101     | 6,000  |
| P002       | O101     | 4,000  |

The following query produces two records for order O101.

```sql
SELECT
    o.order_id,
    o.amount AS order_amount,
    p.payment_id
FROM orders o
JOIN payments p
    ON o.order_id = p.order_id;
```

Result:

| Order ID | Order amount | Payment ID |
| -------- | ------------ | ---------- |
| O101     | 10,000       | P001       |
| O101     | 10,000       | P002       |

If this is inserted into a fact table with one row per order, it creates duplicates and inflates order revenue.

The correct approach is to aggregate the child table to the expected grain before joining.

[data-warehouse-diagram:dw-duplicates-fanout]

```sql
WITH payment_summary AS (
    SELECT
        order_id,
        SUM(amount) AS total_paid
    FROM payments
    GROUP BY order_id
)
SELECT
    o.order_id,
    o.amount AS order_amount,
    p.total_paid
FROM orders o
LEFT JOIN payment_summary p
    ON o.order_id = p.order_id;
```

### 7.2 Incorrect joins with SCD Type 2 dimensions

[data-warehouse-diagram:dw-duplicates-scd]

Suppose a customer dimension contains three historical versions of a customer.

Joining a transaction to this dimension using only `customer_id` may return three matches.

```text
JOIN dim_customer d
    ON f.customer_id = d.customer_id
```

The correct historical join should include the effective time range.

```text
JOIN dim_customer d
    ON f.customer_id = d.customer_id
   AND f.transaction_timestamp >= d.valid_from
   AND (
       f.transaction_timestamp < d.valid_to
       OR d.valid_to IS NULL
   )
```

Validate non-overlapping intervals per complete entity key, unique version identities, intended timezone and boundary semantics. Include tenant/source keys in the join when customer_id is not globally unique. A correct half-open time predicate does not fix overlapping source history.

### 7.3 Validate cardinality after every critical transformation

I would capture metrics at each stage.

| Transformation stage | Row count | Distinct transaction IDs |
| -------------------- | --------- | ------------------------ |
| Raw source           | 100,000   | 100,000                  |
| Cleaned records      | 100,000   | 100,000                  |
| Customer enrichment  | 100,000   | 100,000                  |
| Payment enrichment   | 145,000   | 100,000                  |
| Target write         | 145,000   | 100,000                  |

The payment enrichment stage is clearly responsible for the unexpected row multiplication.

[data-warehouse-diagram:dw-duplicates-cardinality]

I would not use `SELECT DISTINCT` as a universal fix because it can hide modeling errors and may remove legitimate records.

## 8. How would you identify the exact layer responsible?

I would perform record-level lineage analysis using several affected business keys and source event IDs.

For example, transaction T101 appears twice in the warehouse.

| Layer                       | Records for event E101 | Interpretation   |
| --------------------------- | ---------------------- | ---------------- |
| Source transaction log      | 1                      | Valid            |
| Kafka                       | 1                      | Valid            |
| Raw lake                    | 1                      | Valid            |
| Spark input across attempts | 2                      | Replay occurred  |
| Staging across attempts     | 2                      | Reprocessed data |
| Warehouse                   | 2                      | Duplicate write  |

In this scenario, Spark replayed the event, but the actual design defect is that the warehouse could not safely handle the replay.

The earliest repeated delivery is not necessarily the underlying correctness failure.

### Root-cause isolation decision tree

[data-warehouse-diagram:dw-duplicates-lineage]

For historical investigations, I would correlate pipeline logs with deployment timestamps, checkpoint modifications, source outages, connector restarts, and backfill executions.

## 9. How would you repair existing duplicates?

Repairing duplicate records requires caution, especially when the warehouse supports financial, lending, accounting, or regulatory reporting.

Deleting records without understanding their business significance can cause more damage than the original incident.

### 9.1 Contain the incident

[data-warehouse-diagram:dw-duplicates-repair]

Before repairing the target, I would:

- Pause affected writers or establish an isolated repair snapshot.
- Preserve the raw CDC events and checkpoint information.
- Take a warehouse backup, snapshot, or clone where supported.
- Identify affected tables, partitions, tenants, and reporting periods.
- Notify downstream consumers about potentially incorrect metrics.
- Fix or contain the root cause before resuming ingestion.

### 9.2 Determine the correct surviving record

Consider a current-state transaction table.

| Physical row ID | Transaction ID | Amount | Source version | Ingested at |
| --------------- | -------------- | ------ | -------------- | ----------- |
| 1               | T101           | 5,000  | 101            | 10:00       |
| 2               | T101           | 6,000  | 102            | 10:15       |
| 3               | T101           | 6,000  | 102            | 10:20       |
| 4               | T101           | 7,000  | 103            | 10:30       |

The correct surviving record is row 4 because it has the latest authoritative source version.

I would rank the records:

```sql
SELECT
    *,
    ROW_NUMBER() OVER (
        PARTITION BY tenant_id, transaction_id
        ORDER BY
            source_sequence DESC,
            ingestion_timestamp DESC,
            physical_row_id DESC
    ) AS rn
FROM fact_transactions;
```

| Physical row ID | Transaction ID | Amount | Rank |
| --------------- | -------------- | ------ | ---- |
| 4               | T101           | 7,000  | 1    |
| 3               | T101           | 6,000  | 2    |
| 2               | T101           | 6,000  | 3    |
| 1               | T101           | 5,000  | 4    |

For a current-state table, retain rank 1.

[data-warehouse-diagram:dw-duplicates-survivor]

For an event-history table, retain each unique event rather than only the latest business key.

### 9.3 Approach 1: Delete duplicate physical rows

This approach is suitable when the affected records are relatively small in number and a unique physical row identifier exists.

```sql
DELETE FROM fact_transactions
WHERE physical_row_id IN (
    SELECT physical_row_id
    FROM (
        SELECT
            physical_row_id,
            ROW_NUMBER() OVER (
                PARTITION BY tenant_id, transaction_id
                ORDER BY
                    source_sequence DESC,
                    ingestion_timestamp DESC,
                    physical_row_id DESC
            ) AS rn
        FROM fact_transactions
    ) ranked
    WHERE rn > 1
);
```

The shown physical_row_id must be an actual stored, unique, non-NULL column for the entire repair scope, not an assumed hidden row identifier available in every warehouse. Pause/coordinate writers, validate candidate identities and enforce a recoverable publication boundary. The SQL shown is repair reference content, not an executed deletion.

I would first run the inner SELECT independently, validate the candidate rows, and preserve them in a repair audit table.

**Advantages:** Minimal data movement and potentially lower repair cost.

**Disadvantages:** Large deletes may be expensive, generate storage maintenance overhead, or conflict with ongoing workloads.

### 9.4 Approach 2: Rebuild the table

For widespread duplication, rebuilding the table may be safer and more efficient.

```sql
CREATE TABLE fact_transactions_clean AS
SELECT
    tenant_id,
    transaction_id,
    customer_id,
    amount,
    status,
    source_sequence,
    ingestion_timestamp
FROM (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY tenant_id, transaction_id
            ORDER BY
                source_sequence DESC,
                ingestion_timestamp DESC,
                physical_row_id DESC
        ) AS rn
    FROM fact_transactions
) ranked
WHERE rn = 1;
```

After validating the clean table, I would publish it through a warehouse-supported swap, transactional rename, or controlled view-pointer change.

Before publication, I would ensure that the rebuilt table preserves required metadata, including:

- Column types and defaults.
- Distribution, partitioning, and sort configuration.
- Compression and clustering.
- Constraints and table descriptions.
- Access permissions, masking, and row-level policies.
- Dependent views and downstream integrations.

This projection assumes the simplified repair schema. Retain is_deleted, source generation/event identity and all required version/deletion-registry fields when repairing the later tombstone-aware schema; dropping them can remove replay protection. A CREATE TABLE AS SELECT does not automatically preserve all required metadata.

### 9.5 Approach 3: Rebuild affected partitions

Suppose the warehouse contains five years of transactions, but duplication occurred only during a two-day incident.

Rebuilding the entire table would be unnecessarily expensive.

Instead, I would identify and reconstruct the affected partitions from the authoritative source or immutable raw layer.

[data-warehouse-diagram:dw-duplicates-partitions]

In the chosen seven-day illustration, December four–five are rebuilt from complete authoritative input; other dates remain outside that replacement. Replace only the intended complete scope atomically where supported, and reconcile missing keys and records that moved dates. Redshift does not offer a native BigQuery-style partition-overwrite primitive; use a target-supported repair strategy.

I would also check whether affected business keys have duplicates in other partitions. Otherwise, repairing only the obvious partitions may leave incorrect records elsewhere.

### 9.6 Approach 4: Reconstruct from immutable CDC history

If the target contains conflicting versions, incorrect deletes, or corrupted business keys, deduplicating the existing target may not restore correctness.

In that case, I would rebuild from:

[data-warehouse-diagram:dw-duplicates-reconstruct]

This is generally the most trustworthy option when the raw history is complete and reliable.

### 9.7 Special handling for financial and SCD tables

Different table types require different repair strategies.

| Table type           | Repair strategy                                                         |
| -------------------- | ----------------------------------------------------------------------- |
| SCD Type 1 dimension | Retain correct latest state                                             |
| SCD Type 2 dimension | Deduplicate versions and rebuild validity intervals                     |
| Transaction fact     | Retain authoritative transaction record                                 |
| CDC event history    | Retain one record per unique source event                               |
| Financial ledger     | Preserve legitimate postings and use audited corrections where required |
| Daily snapshot       | Rebuild one row per entity per snapshot date                            |
| Aggregate table      | Recalculate from repaired atomic facts                                  |
| Materialized view    | Refresh after underlying data repair                                    |

For a financial ledger, I would not simply delete rows based on equal amounts or payment references without confirming whether they represent legitimate independent postings.

Where accounting or audit policy requires immutable history, corrective or reversal entries may be necessary.

### 9.8 Validate the repaired data

I would validate:

```sql
SELECT
    tenant_id,
    transaction_id,
    COUNT(*)
FROM fact_transactions_clean
GROUP BY tenant_id, transaction_id
HAVING COUNT(*) > 1;
```

Expected result:

```text
0 rows
```

I would also reconcile row counts, distinct business keys, source versions, deleted entities, amount totals, balances, and historical reporting aggregates.

For example:

### Illustrative financial reconciliation

[data-warehouse-diagram:dw-duplicates-finance]

Chosen totals: source **fifty crore**, pre-repair target **sixty-two crore**, post-repair **fifty crore**. The excess is **twelve crore / twenty-four percent of source**, with zero aggregate difference after repair. This is hypothetical reconciliation, not an observed financial incident.

Matching financial totals alone is insufficient because missing and duplicated records can cancel each other out. I would perform record-level reconciliation as well.

Finally, I would rebuild affected data marts, invalidate caches, refresh materialized views, and regenerate impacted reports.

## 10. How would you guarantee idempotency going forward?

Idempotency should be an architectural principle rather than an isolated deduplication operation.

Mathematically, if F represents the pipeline's target modification:

**F(F(S, B), B) = F(S, B): applying the same batch twice preserves the same logical target state.**

Where:

- S is the existing target state.
- B is the input batch.
- F(S,B) is the resulting target state.

Applying the same batch again should not change the logical result.

### 10.1 Design an end-to-end idempotent architecture

[data-warehouse-diagram:dw-duplicates-idempotency]

### 10.2 Implement deterministic deduplication in Spark

For a current-state transaction target:

```python
from pyspark.sql import functions as F
from pyspark.sql.window import Window

def prepare_batch(batch_df):
    """Consolidate a prevalidated full-state batch; return rejected keys too."""
    valid_condition = (
        F.col("source_system").isNotNull()
        & F.col("tenant_id").isNotNull()
        & F.col("transaction_id").isNotNull()
        & F.col("event_id").isNotNull()
        & F.col("source_sequence").isNotNull()
    )

    valid_df = batch_df.filter(valid_condition)
    quarantine_df = batch_df.filter(~valid_condition)

    event_window = (
        Window
        .partitionBy("source_system", "event_id")
        .orderBy(
            F.col("ingestion_timestamp").desc(),
            F.col("kafka_partition").desc(),
            F.col("kafka_offset").desc()
        )
    )

    unique_events = (
        valid_df
        .withColumn(
            "rn",
            F.row_number().over(event_window)
        )
        .filter(F.col("rn") == 1)
        .drop("rn")
    )

    business_window = (
        Window
        .partitionBy("tenant_id", "transaction_id")
        .orderBy(
            F.col("source_sequence").desc(),
            F.col("event_id").desc()
        )
    )

    latest_records = (
        unique_events
        .withColumn(
            "rn",
            F.row_number().over(business_window)
        )
        .filter(F.col("rn") == 1)
        .drop("rn")
    )

    return {"accepted": latest_records, "quarantine": quarantine_df}
```

This implements two separate deduplication stages:

[data-warehouse-diagram:dw-duplicates-stages]

| Stage                      | Purpose                                        |
| -------------------------- | ---------------------------------------------- |
| Event-level deduplication  | Remove repeated deliveries of the same change  |
| Business-key consolidation | Select the latest state for each target entity |

The revised helper returns accepted and quarantine DataFrames separately, including invalid source_system identities. Persist both through a replay-safe callback before advancing progress. It assumes the caller already validates normalized version ordering, complete full-state payloads, conflicting event/version payloads and target identity scope; it is not a full conflict detector. event_id must encode the required stream/table/generation identity within source_system. If tenant/transaction IDs collide across sources, extend the business key consistently. Stable ranking does not repair conflicting payloads.

Also, this latest-record consolidation assumes full-state CDC images. It is not suitable for an event ledger where every unique event must be applied.

### 10.3 Implement version-aware MERGE with delete protection

A common mistake is physically deleting a target record immediately when receiving a CDC delete.

Consider:

| Event              | Source version | Result                         |
| ------------------ | -------------- | ------------------------------ |
| INSERT T101        | 100            | Record created                 |
| UPDATE T101        | 101            | Record updated                 |
| DELETE T101        | 102            | Record deleted                 |
| Replay INSERT T101 | 100            | Record incorrectly resurrected |

If the delete physically removes the record, the warehouse loses its knowledge of version 102.

A safer current-state design is to preserve a deletion marker and the latest source version.

[data-warehouse-diagram:dw-duplicates-tombstone]

```sql
MERGE INTO fact_transactions AS t
USING staging_transactions_clean AS s

ON t.tenant_id = s.tenant_id
AND t.transaction_id = s.transaction_id

WHEN MATCHED
     AND s.source_sequence > t.source_sequence
THEN UPDATE SET
    amount = CASE
        WHEN s.operation = 'd' THEN t.amount
        ELSE s.amount
    END,
    status = CASE
        WHEN s.operation = 'd' THEN t.status
        ELSE s.status
    END,
    is_deleted = CASE
        WHEN s.operation = 'd' THEN TRUE
        ELSE FALSE
    END,
    source_sequence = s.source_sequence

WHEN NOT MATCHED THEN
    INSERT (
        tenant_id,
        transaction_id,
        amount,
        status,
        is_deleted,
        source_sequence
    )
    VALUES (
        s.tenant_id,
        s.transaction_id,
        s.amount,
        s.status,
        CASE
            WHEN s.operation = 'd' THEN TRUE
            ELSE FALSE
        END,
        s.source_sequence
    );
```

This conditional MERGE uses Snowflake-style clauses; Redshift uses the separate assigned-expression form below. Both assume one valid staged row per complete business key, a clean target, comparable non-NULL source versions and controlled writers. Validate and normalize the allowed operation codes before writing; NULL/unknown operations must not advance target state. Reject equal-version conflicting payloads rather than treating them as safe replay. Delete markers may have NULL business attributes.

Consumers can query an active-record view:

```sql
CREATE VIEW active_transactions AS
SELECT *
FROM fact_transactions
WHERE is_deleted = FALSE;
```

The retained source version prevents stale events from resurrecting deleted records.

[data-warehouse-diagram:dw-duplicates-replay]

When sensitive payloads must be removed, use a governed minimal version/deletion registry and update it atomically with the target. Retain replay protection for the entire supported source replay/backfill horizon; removing tombstones earlier can allow old inserts to resurrect deleted entities. A genuinely newer authorized insert may reactivate a key.

#### Redshift-compatible version guard

The following independent Redshift example uses no target alias or conditional MATCHED clause. Each assigned expression preserves newer/equal target state. Replays can still cause physical UPDATE work and new row versions even when logical state is unchanged. Maintain clean keys and writer ownership; an atomic MERGE alone is not an enforced uniqueness constraint. [Redshift MERGE syntax](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html).

```sql
MERGE INTO fact_transactions
USING staging_transactions_clean AS s
ON fact_transactions.tenant_id = s.tenant_id
AND fact_transactions.transaction_id = s.transaction_id
WHEN MATCHED THEN UPDATE SET
    amount = CASE
        WHEN s.source_sequence > fact_transactions.source_sequence
             AND s.operation <> 'd' THEN s.amount
        ELSE fact_transactions.amount
    END,
    status = CASE
        WHEN s.source_sequence > fact_transactions.source_sequence
             AND s.operation <> 'd' THEN s.status
        ELSE fact_transactions.status
    END,
    is_deleted = CASE
        WHEN s.source_sequence > fact_transactions.source_sequence
            THEN CASE WHEN s.operation = 'd' THEN TRUE ELSE FALSE END
        ELSE fact_transactions.is_deleted
    END,
    source_sequence = CASE
        WHEN s.source_sequence > fact_transactions.source_sequence
            THEN s.source_sequence
        ELSE fact_transactions.source_sequence
    END
WHEN NOT MATCHED THEN INSERT
    (tenant_id, transaction_id, amount, status, is_deleted, source_sequence)
VALUES
    (s.tenant_id, s.transaction_id, s.amount, s.status,
     CASE WHEN s.operation = 'd' THEN TRUE ELSE FALSE END, s.source_sequence);
```

### 10.4 Understand the behavior under replay

### Illustrative retry comparison

[data-warehouse-diagram:dw-duplicates-retry-model]

Three deliveries of the same ten-thousand-key batch yield **thirty thousand appended rows / twenty thousand excess** with unconditional INSERT, versus **ten thousand logical current-state rows / zero excess** under the stated idempotent-key, clean-target and controlled-writer assumptions.

### 10.5 Use stable batch identities and durable staging

A logical batch identity can be generated from its input boundaries.

For a Kafka-based pipeline:

```text
pipeline_name
+ source_stream_identity
+ partition_offset_ranges
```

For a timestamp-based pipeline:

```text
pipeline_name
+ source_table
+ lower_watermark
+ upper_watermark
```

For file-based ingestion:

```text
source_file_path
+ immutable_object_version_or_content_identity
```

I would persist an immutable batch manifest so the same batch can be reconstructed during recovery.

The staging table should isolate records by batch, and MERGE should read only the intended batch.

This prevents stale records from previous failed executions from accidentally entering the current load.

[data-warehouse-diagram:dw-duplicates-batches]

### 10.6 Use transactional or atomic write operations

The choice depends on the target architecture.

| Target system        | Idempotency strategy                                          |
| -------------------- | ------------------------------------------------------------- |
| PostgreSQL           | Enforced unique keys and `ON CONFLICT`                        |
| Redshift             | Deduplicated staging and controlled transactional MERGE       |
| Snowflake            | Deduplicated staging and deterministic MERGE                  |
| BigQuery             | Deduplicated staging and atomic MERGE                         |
| Apache Iceberg       | Version-aware MERGE, snapshot commits and concurrency control |
| Delta Lake           | MERGE and appropriate transactional write identities          |
| File-based data lake | Immutable batch identity and atomic manifest publication      |

An ACID table format protects transaction consistency, but an atomic append can still append duplicate business records if the same batch is executed again.

Similarly, I would not rely solely on declared primary keys in analytical warehouses where uniqueness constraints may not be enforced.

### 10.7 Make aggregates idempotent

[data-warehouse-diagram:dw-duplicates-aggregate]

Suppose a pipeline updates daily revenue using:

```sql
UPDATE daily_revenue
SET total_revenue = total_revenue + :batch_revenue
WHERE revenue_date = :batch_date;
```

This is not idempotent.

If a batch contributes ₹1 lakh and is processed three times, the aggregate increases by ₹3 lakh.

A safer approach is to calculate revenue from unique authoritative fact records and replace the aggregate value.

```sql
MERGE INTO daily_revenue AS t
USING (
    SELECT
        CAST(:affected_date AS DATE) AS transaction_date,
        COALESCE(SUM(amount), 0) AS total_revenue
    FROM fact_transactions
    WHERE transaction_date = :affected_date
      AND is_deleted = FALSE
) AS s

ON t.revenue_date = s.transaction_date

WHEN MATCHED THEN
    UPDATE SET total_revenue = s.total_revenue

WHEN NOT MATCHED THEN
    INSERT (revenue_date, total_revenue)
    VALUES (s.transaction_date, s.total_revenue);
```

The revised aggregate source has no GROUP BY, so it emits one explicit affected-date row with COALESCE(SUM(amount), 0), including an empty/all-deleted day. Bind the date using the driver's supported typed-parameter syntax; the shown MERGE uses a dialect supporting a subquery source and target alias. Recompute the complete tenant/currency/reporting scope, including both old and new dates if a record moves. Serialize publications or use a source-version guard so a stale recalculation cannot overwrite a newer result.

For very large aggregations, an alternative is to apply unique event contributions transactionally using an event-processing ledger.

### 10.8 Handle SCD Type 2 idempotently

[data-warehouse-diagram:dw-duplicates-scd-idempotency]

SCD Type 2 requires special consideration because legitimate historical versions intentionally repeat the business key.

Consider:

| Customer ID | City   | Valid from | Valid to | Current |
| ----------- | ------ | ---------- | -------- | ------- |
| C101        | Delhi  | Jan 1      | Feb 1    | False   |
| C101        | Mumbai | Feb 1      | NULL     | True    |

If the February 1 event is replayed, the pipeline must not create another Mumbai version.

I would maintain a stable source event identity or source version for every historical record and check whether the version has already been applied.

Important invariants are:

- Exactly one current record per active business key.
- Unique historical version identities.
- Non-overlapping effective intervals.
- Deterministic handling of retroactive changes.
- Atomic closure of the previous version and insertion of the new version.

If an older event arrives late, I may need to reconstruct the affected historical intervals rather than simply closing the current record.

## 11. How would I prevent duplicate records through monitoring and data quality?

The pipeline should not report success merely because the SQL statement or Spark job completed successfully.

A successful execution must also satisfy data correctness requirements.

### 11.1 Implement uniqueness validation

```sql
SELECT
    tenant_id,
    transaction_id,
    COUNT(*) AS record_count
FROM fact_transactions
GROUP BY tenant_id, transaction_id
HAVING COUNT(*) > 1;
```

For large tables, I would validate affected keys and partitions during every incremental run, followed by scheduled broader reconciliation.

### 11.2 Implement SCD Type 2 validations

```sql
SELECT
    customer_id,
    COUNT(*) AS current_records
FROM dim_customer
WHERE is_current = TRUE
GROUP BY customer_id
HAVING COUNT(*) > 1;
```

Additional tests should identify active entities without a current record and overlapping historical intervals.

### 11.3 Capture pipeline-level metrics

| Metric                       | Purpose                         | Illustrative alert condition       |
| ---------------------------- | ------------------------------- | ---------------------------------- |
| Source duplicate events      | Detect repeated CDC delivery    | Significant increase from baseline |
| Target duplicate keys        | Detect uniqueness violation     | Greater than zero                  |
| Null business keys           | Detect invalid entity identity  | Greater than zero                  |
| Batch replay count           | Identify excessive retries      | More than three attempts           |
| Duplicate event ratio        | Identify ingestion anomalies    | Above 1%                           |
| Out-of-order event count     | Monitor source ordering         | Abnormal increase                  |
| Checkpoint lag               | Detect incomplete processing    | Above freshness SLA                |
| Source-target reconciliation | Detect missing or extra records | Unexpected difference              |
| Concurrent write conflicts   | Identify overlapping writers    | Repeated conflicts                 |
| Unexpected join expansion    | Detect transformation errors    | Above expected cardinality         |

The thresholds are illustrative. Production thresholds should reflect actual workload behavior and business requirements.

### 11.4 Build a centralized monitoring dashboard

### Incremental pipeline monitoring

[data-warehouse-diagram:dw-duplicates-monitoring]

Chosen counters: **1,025,000 deliveries**, **one million unique source events**, **25,000 repeated deliveries removed**, **zero duplicate target keys**. Duplicate-delivery ratio is **2.44% of deliveries**, or **2.5% relative to unique events**; these denominators differ. The pasted hourly chart has no samples, so none are reconstructed.

A delivery spike requires investigation even if target deduplication protects the warehouse.

I would integrate these metrics with a centralized observability platform using CloudWatch, Prometheus, Grafana, Splunk, or similar systems.

### 11.5 Implement failure-injection testing

An idempotent pipeline should be tested under failure conditions, not just normal execution.

| Test scenario                                      | Expected outcome                           |
| -------------------------------------------------- | ------------------------------------------ |
| Process the same batch twice                       | Target state remains unchanged             |
| Fail before target commit                          | No partially committed changes             |
| Fail after target commit but before acknowledgment | Safe replay                                |
| Fail before watermark update                       | No duplicate target records after recovery |
| Restart Spark with existing checkpoint             | Resume safely                              |
| Replay old Kafka offsets                           | No duplicate logical events                |
| Deliver an older CDC version                       | Latest target state remains unchanged      |
| Replay an event after deletion                     | Deleted record is not resurrected          |
| Run simultaneous writers                           | No duplicate keys or lost updates          |
| Overlap backfill and incremental processing        | Consistent final state                     |
| Deliver duplicate CDC events                       | Event identity deduplication works         |
| Deliver conflicting payloads for the same version  | Validation failure or quarantine           |
| Retry an aggregate update                          | Aggregate remains unchanged                |

I would include these tests in CI/CD and periodically execute recovery drills in a controlled environment.

[data-warehouse-diagram:dw-duplicates-failure]

## 12. Production design trade-offs

There is no single deduplication strategy suitable for every workload.

| Strategy                      | Advantages                                      | Limitations                                       |
| ----------------------------- | ----------------------------------------------- | ------------------------------------------------- |
| Append-only INSERT            | High throughput and simple implementation       | Unsafe under replay without unique event handling |
| `SELECT DISTINCT`             | Simple exact-row deduplication                  | Cannot reliably resolve historical versions       |
| Window-based deduplication    | Deterministic latest-record selection           | Sorting and shuffle overhead                      |
| MERGE                         | Supports inserts and updates                    | Target scanning and concurrency costs             |
| Partition overwrite           | Efficient for bounded historical reconstruction | Dangerous if replacement data is incomplete       |
| Event-processing ledger       | Strong event-level replay protection            | Additional storage and transactional complexity   |
| Streaming state deduplication | Low-latency duplicate suppression               | Bounded state and watermark limitations           |
| Enforced unique constraints   | Strong target-side protection                   | Not available or enforced in every warehouse      |

For high-volume transaction processing, I would generally combine event-level deduplication, batch-level tracking, deterministic current-state consolidation, and version-aware MERGE.

For immutable financial events, I would preserve every distinct posting and deduplicate using event identity rather than selecting only the latest business record.

## 13. Example production incident and resolution

Suppose a finance platform uses the following architecture:

[data-warehouse-diagram:dw-duplicates-incident]

The hypothetical pipeline processes two million changes/hour; the incident batch contains 500,000 unique intended target records, independently of that hourly average. Two committed append attempts produce one million batch rows and 500,000 excess. Kafka/Spark logs and warehouse commits are chosen evidence for this example, not live findings.

### Incident

A Spark streaming application writes 500,000 transactions to Redshift. The warehouse commits the operation, but Spark fails before recording successful batch completion.

The application restarts using its checkpoint and reprocesses the incomplete micro-batch.

Because the target implementation uses append-only INSERT, another 500,000 records are inserted.

The dashboards show inflated transaction counts and financial amounts.

### Investigation

| Evidence                     | Finding                                 |
| ---------------------------- | --------------------------------------- |
| PostgreSQL transaction log   | No duplicate source changes             |
| Kafka                        | Original events present once            |
| Spark execution history      | Same input offset range processed twice |
| Warehouse query history      | Both INSERT operations committed        |
| Target uniqueness validation | 500,000 excess records                  |
| MERGE implementation         | Not implemented                         |

### Root cause

The pipeline had at-least-once processing behavior combined with a non-idempotent warehouse sink.

The Spark failure triggered the incident, but the underlying design defect was unsafe target-side write behavior.

### Resolution

I would temporarily stop the affected writer, identify duplicated transactions using source event metadata, reconstruct the correct target state, reconcile financial totals, replace the affected data, and refresh downstream reports.

I would then replace append-only target writes with an appropriate deduplicated MERGE or unique-event insertion mechanism, implement batch tracking, protect checkpoints, prevent overlapping writers, and add automated failure-recovery tests.

## 14. Final production troubleshooting checklist

### Production incident checklist

#### Incident investigation

- Identify the expected table grain and business key.
- Quantify duplicate records and affected financial metrics.
- Trace duplicate records through source, CDC, raw, staging and target.
- Inspect retry history and warehouse transaction commits.
- Validate watermarks, Kafka offsets and Spark checkpoints.
- Check source CDC event identities and duplicate business records.
- Validate MERGE conditions and staging uniqueness.
- Investigate join cardinality and concurrent writers.

#### Data repair

- Contain affected pipeline writes.
- Preserve backups and immutable source history.
- Determine authoritative surviving records or reconstruct events.
- Repair affected records, partitions or tables.
- Reconcile source and target counts, versions and financial amounts.
- Refresh impacted downstream data marts and reports.

#### Permanent prevention

- Implement stable business keys and event identities.
- Use deterministic source deduplication.
- Implement version-aware idempotent target writes.
- Maintain durable batch manifests and commit metadata.
- Protect against stale events and deleted-record resurrection.
- Implement writer ownership and concurrency controls.
- Add automated uniqueness and reconciliation tests.
- Test replay, retry and crash-recovery scenarios.

## 15. Interview-ready answer

If an interviewer asks how I would troubleshoot duplicate records in an incremental pipeline, I would answer:

> I would first establish the target table's expected grain and business key to differentiate actual duplicates from legitimate historical versions. Then I would quantify the duplicates and trace affected records through the source database, CDC layer, raw storage, transformation layer, staging table, and warehouse.
>
> I would investigate pipeline retries, especially cases where a target transaction committed successfully but the job failed before updating its checkpoint. I would also examine watermark boundary conditions, Kafka offset reprocessing, CDC connector restarts, overlapping backfills, and incorrect MERGE conditions.
>
> Before MERGE, I would ensure that staging contains the appropriate number of records per target key. For current-state tables, I would select the latest authoritative source version. For event-history tables, I would preserve all legitimate changes while removing repeated event identities.
>
> To repair existing duplicates, I would contain the incident, preserve backups, determine the authoritative records, rebuild the affected data, and reconcile the result against the source. I would also refresh downstream aggregates and dashboards.
>
> To prevent recurrence, I would implement stable business keys, unique source event identities, version-aware MERGE operations, durable checkpoints, batch execution ledgers, concurrency controls, and automated uniqueness checks. I would test the pipeline by deliberately replaying batches and simulating failures after target commits.

**The most important principle is that duplicate delivery is often unavoidable in distributed systems, but duplicate business effects should be preventable.**

A reliable incremental pipeline should be designed to tolerate retries, restarts, replays, late-arriving events, and historical backfills without compromising the correctness of the target data.
