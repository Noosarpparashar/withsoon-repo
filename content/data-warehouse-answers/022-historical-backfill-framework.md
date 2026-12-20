# How would you design a framework for historical backfills and data reprocessing?

A **historical backfill** is the process of loading or processing historical data for a period that was previously missing, incorrectly processed, or never loaded into a data warehouse.

**Data reprocessing** involves processing previously ingested data again because of changes in business logic, data quality corrections, schema changes, transformation defects, or new business requirements.

In a production-grade data warehouse, historical backfills should be treated as a core platform capability rather than a collection of manually executed scripts.

A well-designed backfill framework must provide:

- Idempotent and repeatable execution.
- Isolation from production workloads.
- Protection against overwriting newer data.
- Configurable historical processing windows.
- Distributed and parallel execution.
- Checkpointing and failure recovery.
- Data quality validation and reconciliation.
- Resource and cost controls.
- Auditing, lineage, and observability.
- Safe publication and rollback mechanisms.

## 1. End-to-end backfill framework architecture

Consider an enterprise warehouse where historical batch ingestion and real-time CDC pipelines operate simultaneously.

The most important architectural decision is to **separate historical computation from production ingestion while coordinating writes to the final target**.

The backfill pipeline should not directly overwrite production data without staging, validation, concurrency control, and publication safeguards.

[data-warehouse-diagram:backfill-control-data-planes]

Platform-specific SQL and command snippets are separate examples. Framework functions are architectural pseudocode; the target engine must implement the stated commit, ownership and retry contracts.

## 2. When do we need historical backfills?

| Scenario                    | Example                                                  |
| --------------------------- | -------------------------------------------------------- |
| Initial warehouse migration | Migrating five years of Oracle data into Snowflake       |
| Pipeline failure            | Recovering seven days of missing transactions            |
| Business logic change       | Recalculating historical revenue using a revised formula |
| Data quality correction     | Correcting incorrectly calculated tax amounts            |
| Schema evolution            | Populating a newly introduced customer attribute         |
| Late-arriving data          | Processing transactions received after monthly closure   |
| Disaster recovery           | Reconstructing corrupted warehouse partitions            |
| New business requirement    | Creating three years of historical customer segmentation |
| CDC failure                 | Recovering records missed during a connector outage      |
| Warehouse migration         | Moving historical Redshift data into BigQuery            |

Different scenarios require different publication strategies.

Recovering missing transactions may require an insert-only operation, whereas correcting historical financial calculations may require rebuilding entire partitions and their downstream aggregates.

## 3. Types of backfill strategies

| Strategy              | Description                                         | Best use case                            |
| --------------------- | --------------------------------------------------- | ---------------------------------------- |
| Insert-only           | Insert missing records                              | Immutable transaction events             |
| Upsert-based          | Insert or update records using business keys        | Mutable entities                         |
| Partition replacement | Rebuild and replace selected partitions             | Historical fact tables                   |
| Full table rebuild    | Reconstruct an entire table                         | Major transformation changes             |
| CDC replay            | Replay archived change events                       | Reconstructing historical database state |
| Column-level backfill | Populate selected attributes                        | Schema or business logic changes         |
| Shadow table rebuild  | Build a separate table and publish after validation | Critical production tables               |

Selecting the correct strategy depends on the table's grain, mutability, partitioning, available source history, downstream dependencies, and consistency requirements.

## 4. How do you backfill several years of data?

Suppose an organization wants to backfill five years of financial transactions into its data warehouse while continuing to process live transactions through Kafka and CDC.

### 4.1 Estimate the volume and processing capacity

Assume the following requirements:

| Parameter               | Value         |
| ----------------------- | ------------- |
| Historical period       | 5 years       |
| Daily records           | 10 million    |
| Average record size     | 1 KB          |
| Daily data volume       | 10 GB         |
| Total records           | 18.25 billion |
| Total uncompressed data | 18.25 TB      |
| Target completion time  | 48 hours      |

The required average processing throughput is:

**Required throughput = 18.25 billion / (48 × 3,600) ≈ 105,613 records/second**, or about 106 MB/second at a decimal 1 KB per record.

This is approximately 106 MB/s of uncompressed input throughput.

However, the actual infrastructure must also account for:

- Source extraction limitations.
- Serialization and deserialization.
- Network bandwidth.
- Transformation complexity.
- Shuffle and sorting overhead.
- Target warehouse writes.
- Validation queries.
- Retries and infrastructure failures.

A reasonable initial engineering target might be 200,000 records per second, subject to benchmarking.

#### Illustrative backfill sizing

| Assumption or result | Value |
| --- | --- |
| Historical period | 5 × 365 days, ignoring leap days |
| Records per day | 10 million |
| Average logical record size | 1 KB, decimal |
| Total records | 18.25 billion |
| Uncompressed input volume | 18.25 TB |
| Engineering throughput target | 200,000 records/second |
| Parallel workers in the model | 10 |
| Required average contribution per worker | 20,000 records/second |
| Ideal input-processing duration at that total rate | Approximately 25.3 hours |

This first-order model excludes validation, contention, retries, publication and other overhead. End-to-end capacity must be benchmarked, not inferred from input throughput alone.

### 4.2 Select the appropriate historical data source

I would prefer historical data sources in the following order, assuming they contain the required history:

| Source                                 | Preference  | Reason                            |
| -------------------------------------- | ----------- | --------------------------------- |
| Immutable raw data lake                | Highest     | Replayable without affecting OLTP |
| Archived CDC events                    | High        | Preserves updates and deletes     |
| Database backups or restored snapshots | High        | Isolates historical extraction    |
| Database read replica                  | Moderate    | Reduces primary database load     |
| Production transactional database      | Last resort | Can impact operational workloads  |

For example:

```text
s3://enterprise-data/raw/transactions/
    year=2021/month=01/day=01/
    year=2021/month=01/day=02/
    ...
    year=2025/month=12/day=31/
```

If the raw data is already available in S3 as Parquet files, there is generally no reason to extract the same data again from the transactional database.

An important limitation is that a current database snapshot cannot reconstruct historical updates and deletes that are no longer retained. Historical reconstruction requires archived change events, temporal tables, historical snapshots, or another authoritative historical source.

### 4.3 Divide the historical period into smaller chunks

Never process five years of data as a single enormous transaction or job.

Instead, create independently executable processing windows.

```text
Backfill: 2021-01-01 to 2026-01-01

2021
 ├── January
 ├── February
 ├── March
 └── ...

2022
 ├── January
 ├── February
 └── ...

2025
 ├── January
 └── December
```

Possible chunking strategies:

| Chunking strategy    | Suitable for                   |
| -------------------- | ------------------------------ |
| Hourly               | High-volume event streams      |
| Daily                | Large fact tables              |
| Weekly               | Medium-volume transactions     |
| Monthly              | Moderate historical datasets   |
| Primary key ranges   | Tables without reliable dates  |
| Hash buckets         | Large mutable entity tables    |
| File manifests       | Object storage-based ingestion |
| Source offset ranges | CDC event replay               |

For the example of 10 GB per day, daily chunks provide approximately 1,825 independently manageable tasks, ignoring leap days for simplicity.

Use half-open intervals to prevent boundary duplicates.

```sql
SELECT *
FROM raw_transactions
WHERE transaction_date >= '2024-01-01'
  AND transaction_date <  '2024-02-01';
```

Avoid using inclusive `BETWEEN` predicates for adjacent timestamp windows unless the boundaries are explicitly handled.

### 4.4 Execute chunks in parallel

Each worker processes an independently checkpointed historical window.

[data-warehouse-diagram:backfill-parallel-chunks]

Parallel execution can be implemented using Spark on EMR, AWS Glue, Dataproc, Airflow dynamic task mapping, warehouse-native SQL, or a distributed worker service.

However, parallelism must respect dependencies.

For example, transaction facts for different dates can often be processed independently. SCD Type 2 dimensions, cumulative account balances, and running totals may require chronological processing or an initial state carried forward between chunks.

### 4.5 Maintain a configurable backfill request

A metadata-driven framework should allow users to submit requests without creating new application code for each backfill.

```yaml
backfill:
  run_id: "transactions_backfill_001"
  dataset: "transactions"

  source: "s3://enterprise-data/raw/transactions/"
  target: "warehouse.fact_transactions"

  start_date: "2021-01-01"
  end_date_exclusive: "2026-01-01"

  chunking_strategy: "daily"
  max_parallel_tasks: 10

  processing_mode: "upsert"
  transformation_version: "v3.2.1"

  primary_keys:
    - transaction_id

  validation:
    row_count_reconciliation: true
    duplicate_check: true
    amount_reconciliation: true

  execution:
    max_retries: 3
    priority: "low"
    isolate_compute: true
    resume_from_checkpoint: true

  publication:
    require_validation: true
    protect_newer_source_versions: true
```

The framework reads this configuration, generates processing windows, provisions workers, tracks progress, validates results, and publishes the data.

### 4.6 Reuse the existing production transformation logic

A common mistake is maintaining separate transformation implementations for live pipelines and historical pipelines.

[data-warehouse-diagram:backfill-shared-transformation]

Over time, these implementations diverge, creating inconsistent business metrics.

A shared versioned implementation avoids this divergence.

The same transformation library should support parameterized inputs:

```python
def process_transactions(
    source,
    start_date,
    end_date,
    transformation_version,
    processing_mode,
):
    df = read_source(source, start_date, end_date)
    df = standardize_schema(df)
    df = apply_business_rules(df, transformation_version)
    df = deduplicate_records(df)
    return df
```

For historical reproduction, pin the transformation version used originally. For historical corrections, deliberately select a new transformation version.

This provides consistency, maintainability, and reproducibility.

## 5. How do you prevent historical loads from affecting production workloads?

Historical processing can be extremely resource-intensive. A large backfill may consume CPU, memory, network bandwidth, storage I/O, warehouse compute capacity, and database connections.

Production SLAs should always take precedence over backfill completion time.

### 5.1 Isolate compute resources

#### Snowflake

Create dedicated virtual warehouses for different workloads.

```sql
CREATE WAREHOUSE backfill_wh
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

```sql
USE WAREHOUSE backfill_wh;
```

Example architecture:

| Warehouse     | Workload                  |
| ------------- | ------------------------- |
| `CDC_WH`      | Continuous ingestion      |
| `BI_WH`       | Business intelligence     |
| `ETL_WH`      | Scheduled transformations |
| `BACKFILL_WH` | Historical reprocessing   |

Snowflake supports dedicating separate warehouses to loading and querying workloads. This isolates compute, although concurrent modifications to the same target table can still introduce contention.

#### Amazon Redshift

Use Workload Management (WLM) queues and query priorities on provisioned Redshift clusters.

| Queue               | Priority | Workload                    |
| ------------------- | -------- | --------------------------- |
| Production CDC      | High     | Real-time ingestion         |
| BI queries          | High     | Dashboards                  |
| Scheduled ETL       | Normal   | Regular transformations     |
| Historical backfill | Low      | Large historical processing |

Redshift WLM allows workloads to be classified and prioritized. Eligible queries may also use concurrency scaling.

For stronger isolation, perform historical transformations on a separate EMR cluster, Redshift cluster, or appropriately configured Serverless workgroup, and coordinate final writes to the production warehouse.

#### Google BigQuery

Use separate reservations and project assignments.

```text
Production reservation
    ├── BI project
    └── Production ingestion project

Backfill reservation
    └── Historical processing project
```

BigQuery reservations provide workload-specific compute capacity, helping prevent backfill queries from competing directly with production queries for allocated resources.

#### Spark / AWS EMR

Use a separate transient cluster or EMR Serverless application for historical processing.

```text
Production EMR
    └── Spark Structured Streaming

Backfill EMR
    └── Historical Spark batch jobs
```

Separate compute also allows backfill jobs to use different executor configurations, memory allocations, scaling policies, and interruptible capacity where appropriate.

### 5.2 Limit concurrency

More parallelism does not always produce better performance.

Running 100 simultaneous backfill jobs might overwhelm the target database even when sufficient Spark compute is available.

Configure limits such as:

```yaml
backfill_limits:
  max_parallel_jobs: 10
  max_concurrent_target_writes: 2
  max_source_connections: 5
  max_daily_compute_budget_usd: 500
  max_chunk_runtime_minutes: 120
```

Separate the parallel transformation limit from the concurrent target-write limit.

For example, 20 Spark workers may prepare historical data in parallel, while only two workers publish into the warehouse at any given time.

### 5.3 Implement adaptive throttling

Instead of using fixed concurrency, dynamically adjust historical processing based on production health.

Example policy:

| Production condition        | Backfill action             |
| --------------------------- | --------------------------- |
| CDC lag below 1 minute      | Normal execution            |
| CDC lag between 1–3 minutes | Reduce concurrency          |
| CDC lag between 3–5 minutes | Run minimum workers         |
| CDC lag above 5 minutes     | Pause new backfill tasks    |
| Production SLA breach       | Suspend backfill publishing |

[data-warehouse-diagram:backfill-adaptive-throttle]

Production monitoring should include:

- Kafka consumer lag.
- Source database CPU and replica lag.
- Warehouse queue wait time.
- P95 and P99 query latency.
- Memory spills and disk utilization.
- Target transaction conflicts.
- Data freshness SLA violations.
- Compute consumption and cost.

The controller should use cooldown periods and hysteresis to avoid continuously pausing and resuming workloads when metrics fluctuate near a threshold.

### 5.4 Avoid stressing transactional databases

If the historical source is an OLTP database, do not execute unrestricted queries against the primary instance.

For example, avoid:

```sql
SELECT *
FROM transactions
WHERE transaction_date >= '2021-01-01';
```

Instead:

- Use a read replica or restored backup.
- Extract bounded primary key or date ranges.
- Use indexed predicates.
- Limit concurrent connections.
- Avoid unnecessarily long-running database transactions.
- Prefer database-native bulk export utilities.
- Monitor replica lag and transaction log retention.
- Persist extracted data in object storage before transformation.

This protects operational services from expensive historical scans.

### 5.5 Separate transformation from publication

Even if historical transformations execute on isolated compute, publishing directly to production can cause write conflicts.

Use the following pattern:

[data-warehouse-diagram:backfill-staged-publication]

The publishing stage should use smaller atomic transactions, partition-level coordination, bounded concurrency, or a single logical target writer.

This is particularly important in BigQuery, where concurrent mutating DML operations against overlapping partitions may conflict, and concurrent transactions modifying the same table can encounter additional restrictions.

**Compute isolation is not the same as write isolation.** Both must be designed independently.

## 6. How do you avoid overwriting newer CDC updates?

This is one of the most important challenges when historical backfills and real-time CDC pipelines run simultaneously.

### 6.1 Understand the race condition

Suppose a customer has the following historical changes:

| Date        | Customer ID | City      | Source version |
| ----------- | ----------- | --------- | -------------- |
| January 10  | 101         | Delhi     | 100            |
| February 15 | 101         | Mumbai    | 200            |
| March 20    | 101         | Bengaluru | 300            |

The production CDC pipeline has already processed version 300.

The current warehouse contains:

```text
customer_id = 101
city        = Bengaluru
version     = 300
```

Now, a historical backfill reads the January record:

```text
customer_id = 101
city        = Delhi
version     = 100
```

An unconditional `MERGE` would overwrite Bengaluru with Delhi.

The problem occurs because **processing time and source change order are not the same thing**.

[data-warehouse-diagram:backfill-version-race]

A record processed today is not necessarily the newest business record.

### 6.2 Store source-level version information

The warehouse should maintain technical metadata that identifies the original change ordering.

```sql
CREATE TABLE dim_customer_current (
    customer_id             BIGINT,
    customer_name           VARCHAR(200),
    city                    VARCHAR(100),
    source_version          BIGINT NOT NULL,
    source_updated_at       TIMESTAMP,
    warehouse_updated_at    TIMESTAMP,
    is_deleted              BOOLEAN,
    ingestion_run_id        VARCHAR(100)
);
```

Possible version identifiers:

| Source system          | Versioning mechanism                                |
| ---------------------- | --------------------------------------------------- |
| PostgreSQL             | WAL LSN and additional event ordering metadata      |
| MySQL                  | Binlog file, position and row sequence              |
| Oracle                 | SCN and transaction/event ordering metadata         |
| SQL Server             | LSN and sequence information                        |
| Application events     | Entity version or sequence number                   |
| Kafka                  | Partition and offset, within a comparable partition |
| Timestamp-based source | Update timestamp and deterministic tie-breaker      |

The version must establish a reliable ordering for changes to the same entity.

Kafka offsets cannot be compared globally across unrelated partitions or topics. Likewise, database log positions from independent database instances may require a source identifier and generation identifier.

The simplified examples below assume a monotonically increasing numeric source version per entity.

### 6.3 Deduplicate historical staging records

Before merging, ensure that the staging dataset contains at most one candidate record per entity for a current-state target.

```sql
CREATE TABLE stg_customer_latest AS
SELECT *
FROM (
    SELECT
        s.*,
        ROW_NUMBER() OVER (
            PARTITION BY customer_id
            ORDER BY
                source_version DESC,
                source_event_sequence DESC
        ) AS rn
    FROM stg_customer_backfill s
) ranked
WHERE rn = 1;
```

If two records have the same complete source version but conflicting payloads, treat that as a data quality issue instead of silently choosing one. The numeric `source_version` in the MERGE examples must represent the complete ordering. If an event sequence distinguishes different changes with the same numeric version, persist it and compare the full ordering tuple everywhere rather than discarding it after staging.

This latest-record reduction is appropriate for current-state tables, but not for an SCD Type 2 or event history table where intermediate changes must be preserved.

### 6.4 Implement a version-aware MERGE

The following is illustrative Snowflake/BigQuery-style SQL. Exact syntax and transaction behavior vary by warehouse.

```sql
MERGE INTO dim_customer_current AS target
USING stg_customer_latest AS source

ON target.customer_id = source.customer_id

WHEN MATCHED
     AND source.source_version > target.source_version
THEN UPDATE SET
    customer_name = source.customer_name,
    city = source.city,
    source_version = source.source_version,
    source_updated_at = source.source_updated_at,
    warehouse_updated_at = CURRENT_TIMESTAMP,
    is_deleted = source.is_deleted,
    ingestion_run_id = source.ingestion_run_id

WHEN NOT MATCHED
THEN INSERT (
    customer_id,
    customer_name,
    city,
    source_version,
    source_updated_at,
    warehouse_updated_at,
    is_deleted,
    ingestion_run_id
)
VALUES (
    source.customer_id,
    source.customer_name,
    source.city,
    source.source_version,
    source.source_updated_at,
    CURRENT_TIMESTAMP,
    source.is_deleted,
    source.ingestion_run_id
);
```

Expected behavior:

| Existing target version | Incoming version | Action                                     |
| ----------------------- | ---------------- | ------------------------------------------ |
| 300                     | 100              | Ignore stale update                        |
| 300                     | 200              | Ignore stale update                        |
| 300                     | 300              | Ignore duplicate                           |
| 300                     | 400              | Update                                     |
| No existing record      | 100              | Insert, if no newer deletion marker exists |

This provides two important properties:

1. Retrying the same historical records does not change the final business state.
2. Older historical records cannot replace newer CDC records.

Redshift implementations can use a transaction containing a version-guarded `UPDATE` followed by an `INSERT` for missing keys, with appropriate write coordination.

### 6.5 Handle concurrent CDC and backfill writes

A version predicate alone is not a complete concurrency-control mechanism.

Consider this situation:

```text
Backfill reads target version 100.
CDC reads target version 100.

Backfill intends to write version 200.
CDC intends to write version 300.
```

If both writers operate concurrently, the warehouse must ensure that the final state is version 300.

Depending on the target database and isolation semantics, this requires:

- A single logical writer.
- Per-table or per-key-range writer serialization.
- Transactional locking where supported.
- Optimistic concurrency control with conflict detection.
- Retrying aborted transactions against the latest target state.
- Enforced uniqueness or coordinated insert operations.

For example, many cloud warehouse primary key declarations are not enforced. Two concurrent writers could both conclude that a customer does not exist and insert duplicates.

I generally prefer this architecture for mutable current-state tables:

[data-warehouse-diagram:backfill-unified-writer]

The historical pipeline can perform its extraction and transformation independently, but the publication layer coordinates writes and applies the same source-version rules.

### 6.6 Prevent deleted records from being resurrected

Consider another situation.

| Event             | Source version |
| ----------------- | -------------- |
| Customer inserted | 100            |
| Customer updated  | 200            |
| Customer deleted  | 300            |

The CDC pipeline hard-deletes the customer from the warehouse.

Later, a backfill receives version 100.

Because the target row no longer exists, the `WHEN NOT MATCHED` clause inserts the old customer again.

This is called **record resurrection**.

[data-warehouse-diagram:backfill-delete-marker]

Solutions include:

**Option A: Soft deletes**

Retain the entity with:

```text
customer_id = 101
source_version = 300
is_deleted = true
```

Business queries exclude deleted records.

```sql
SELECT *
FROM dim_customer_current
WHERE is_deleted = FALSE;
```

**Option B: Separate deletion ledger**

If the business table must physically delete the record, retain permitted deletion metadata in a separate table.

```sql
CREATE TABLE customer_deletion_ledger (
    customer_id BIGINT,
    deleted_source_version BIGINT,
    deleted_at TIMESTAMP
);
```

An old historical record can only be inserted if it is newer than the applicable deletion marker.

The deletion ledger and business-table changes must be coordinated transactionally.

Deletion metadata retention should cover the possible replay horizon, subject to privacy and data retention requirements. Historical reprocessing must also respect erasure requests.

### 6.7 Use a consistent CDC high watermark

For initial historical loads while CDC continues running, establish a consistent source boundary.

Suppose the database snapshot corresponds to source position `100000`.

```text
Historical snapshot: state as of position 100000

CDC stream: changes after position 100000
```

Implementation steps:

1. Establish a transactionally consistent snapshot and its corresponding CDC position.
2. Start or retain continuous change capture without leaving a gap.
3. Extract the historical snapshot into staging.
4. Publish historical data using version-aware rules.
5. Replay or consume subsequent CDC events.
6. Verify that all source changes have been applied.

The CDC position must correspond to the actual snapshot visibility boundary. Independently recording a timestamp or querying the latest log position before running an ordinary `SELECT` does not necessarily establish a consistent snapshot.

For multi-partition streams, the boundary may be a vector of offsets rather than a single scalar value.

[data-warehouse-diagram:backfill-snapshot-boundary]

### 6.8 Handle business logic corrections separately from source updates

Suppose a source transaction has version 300 and was processed using an incorrect tax calculation.

A historical reprocessing job calculates the correct tax, but the source version remains 300.

A strict version comparison:

```text
source.source_version > target.source_version
```

would reject the correction.

The framework must distinguish between:

| Version                    | Meaning                                  |
| -------------------------- | ---------------------------------------- |
| `source_version`           | Version of the original business record  |
| `transformation_version`   | Version of business transformation logic |
| `warehouse_commit_version` | Version of warehouse publication         |
| `run_id`                   | Individual execution identifier          |

For an approved transformation correction, a simplified condition could be:

```text
source.source_version > target.source_version

OR (
    source.source_version = target.source_version
    AND source.transformation_revision >
        target.transformation_revision
)
```

This permits a newer transformation of the same source record while preventing an old source record from replacing a newer one. Use an explicitly approved, comparable transformation revision; a semantic-version label or arbitrary run ID is not automatically an ordered revision.

[data-warehouse-diagram:backfill-source-transform-version]

However, production CDC must also use the approved transformation logic or otherwise prevent newer source events from reintroducing the old calculation.

For major business logic changes, rebuilding a shadow table under a pinned transformation version and then performing a coordinated cutover is often safer.

## 7. How do you validate backfilled data?

Backfill success should not be defined as the successful completion of a Spark job or SQL statement.

Success means the expected historical data is complete, correct, consistent, and safely available to downstream consumers.

### 7.1 Row count reconciliation

Compare source and target counts for each processing window.

```sql
SELECT
    transaction_date,
    COUNT(*) AS source_count
FROM raw_transactions
WHERE transaction_date >= '2024-01-01'
  AND transaction_date <  '2024-02-01'
GROUP BY transaction_date;
```

Perform the corresponding query against historical staging or the production target, depending on the reconciliation stage.

| Date  | Expected count | Actual count | Difference | Status |
| ----- | -------------- | ------------ | ---------- | ------ |
| Jan 1 | 10,000,000     | 10,000,000   | 0          | Pass   |
| Jan 2 | 9,500,000      | 9,500,000    | 0          | Pass   |
| Jan 3 | 10,200,000     | 10,150,000   | -50,000    | Fail   |
| Jan 4 | 10,100,000     | 10,100,000   | 0          | Pass   |

| January 3 reconciliation | Count |
| --- | --- |
| Expected | 10,200,000 |
| Actual | 10,150,000 |
| Missing | 50,000 |
| Result | Fail |

A difference of approximately 0.49% still represents 50,000 transactions.

Simple source-to-target counts are not always appropriate. Transformations may intentionally deduplicate, filter, aggregate, or quarantine records.

A better reconciliation equation for a row-preserving pipeline with filtering is:

**Source records = Accepted + Duplicate + Rejected + Filtered records**, for a row-preserving classification with mutually exclusive categories.

The categories must be mutually exclusive.

For upsert publication, additionally reconcile inserted, updated, unchanged, stale, and deleted candidates.

### 7.2 Financial and business metric reconciliation

For a financial warehouse, row counts are insufficient.

Two datasets can contain the same number of records but completely different monetary values.

```sql
SELECT
    transaction_date,
    currency_code,
    COUNT(*) AS record_count,
    SUM(transaction_amount) AS total_amount,
    SUM(tax_amount) AS total_tax,
    SUM(net_amount) AS total_net_amount
FROM fact_transactions
WHERE transaction_date >= '2024-01-01'
  AND transaction_date <  '2024-02-01'
GROUP BY
    transaction_date,
    currency_code;
```

Example:

| Metric             | Source    | Target     | Result |
| ------------------ | --------- | ---------- | ------ |
| Transactions       | 1,000,000 | 1,000,000  | Pass   |
| Total amount       | ₹50 crore | ₹50 crore  | Pass   |
| Total tax          | ₹5 crore  | ₹4.8 crore | Fail   |
| Distinct customers | 120,000   | 120,000    | Pass   |

For financial data, reconcile amounts at multiple levels, such as account, currency, product, legal entity, region, and accounting period.

Use exact decimal arithmetic and explicitly defined rounding policies rather than relying on floating-point equality.

### 7.3 Primary key uniqueness checks

```sql
SELECT
    transaction_id,
    COUNT(*) AS record_count
FROM fact_transactions
GROUP BY transaction_id
HAVING COUNT(*) > 1;
```

For a composite-grain fact table, validate the complete business key.

```sql
SELECT
    order_id,
    order_line_id,
    COUNT(*)
FROM fact_order_items
GROUP BY order_id, order_line_id
HAVING COUNT(*) > 1;
```

For large datasets, validate affected partitions and relevant existing keys instead of repeatedly scanning the entire warehouse.

### 7.4 Missing and unexpected record detection

Use anti-joins to detect missing records.

```sql
SELECT source.transaction_id
FROM expected_transactions source
LEFT JOIN fact_transactions target
    ON source.transaction_id = target.transaction_id
WHERE target.transaction_id IS NULL;
```

Perform the reverse anti-join to identify unexpected target records.

The expected dataset should be derived at the appropriate source snapshot or CDC watermark. Comparing an old snapshot directly with a continuously changing live target can produce misleading discrepancies.

### 7.5 Referential integrity checks

```sql
SELECT
    f.customer_sk,
    COUNT(*) AS orphan_count
FROM fact_transactions f
LEFT JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
WHERE d.customer_sk IS NULL
GROUP BY f.customer_sk;
```

Validate that:

- Every fact references a valid dimension.
- Historical facts reference the appropriate SCD version.
- Unknown dimension records are within acceptable thresholds.
- No orphaned foreign keys exist.
- Historical effective date intervals do not overlap.

### 7.6 Record-level hash validation

Create a deterministic hash of relevant business attributes.

```text
transaction_id
transaction_date
customer_id
amount
currency
status
       ↓
Canonical serialization
       ↓
SHA-256 record hash
```

Compare source and target hashes after applying the expected transformation.

Hash generation must consistently handle nulls, data types, timestamp precision, time zones, decimal scales, field delimiters, and column ordering.

Exclude volatile warehouse metadata such as load timestamps and execution IDs.

Hashes are useful for detecting content differences but do not replace key-level and business-level reconciliation.

### 7.7 Validate historical coverage

The framework must detect missing partitions or processing windows, including windows that legitimately contain zero records.

```text
Expected windows: 1,825
Completed windows: 1,824
Missing windows: 1
```

A backfill should not be declared complete merely because every submitted task succeeded. It must reconcile completed tasks against the original expected manifest.

### 7.8 Validate CDC safety

Additional checks for concurrent historical and CDC loads include:

- No target entity's source version decreased.
- Deleted entities were not resurrected.
- CDC offsets continued progressing.
- No unexpected production freshness degradation occurred.
- The number of stale historical records skipped is recorded.
- All committed target changes have corresponding audit records.

For immutable data, source and target should generally reconcile exactly after accounting for documented transformations.

For mutable data, newer target versions should be recognized as valid outcomes rather than reconciliation failures.

### 7.9 Implement a publication quality gate

| Validation                             | Required threshold | Severity    |
| -------------------------------------- | ------------------ | ----------- |
| Missing required records               | 0                  | Critical    |
| Duplicate business keys                | 0                  | Critical    |
| Financial reconciliation               | Approved tolerance | Critical    |
| Invalid schemas                        | 0                  | Critical    |
| Source version regression              | 0                  | Critical    |
| Unexpected deleted-record resurrection | 0                  | Critical    |
| Optional attribute null rate           | Dataset-specific   | Warning     |
| Processing SLA                         | Configured limit   | Operational |

Critical failures should prevent publication.

[data-warehouse-diagram:backfill-quality-gate]

Warnings may allow publication depending on predefined data quality policies and business-owner approval.

## 8. How do you make the backfill restartable?

A production-grade backfill framework must assume that failures will occur.

For example, a five-year backfill may fail after processing four years of historical data. Restarting the entire operation would waste considerable time, compute, and money.

The framework should resume from the last safely committed processing unit.

### 8.1 Maintain a backfill control table

I would maintain two levels of metadata:

- **Run-level metadata:** Represents the overall historical processing request.
- **Chunk-level metadata:** Represents each independently executable processing window.

#### Backfill run table

```sql
CREATE TABLE backfill_runs (
    run_id                  VARCHAR(100) PRIMARY KEY,
    dataset_name            VARCHAR(200),
    start_date              DATE,
    end_date                DATE,
    processing_mode         VARCHAR(50),
    transformation_version  VARCHAR(50),
    source_snapshot_id      VARCHAR(200),
    status                  VARCHAR(30),
    total_chunks            BIGINT,
    completed_chunks        BIGINT,
    failed_chunks           BIGINT,
    created_at              TIMESTAMP,
    started_at              TIMESTAMP,
    completed_at            TIMESTAMP,
    requested_by            VARCHAR(100)
);
```

#### Backfill chunk table

```sql
CREATE TABLE backfill_chunks (
    run_id                  VARCHAR(100),
    chunk_id                VARCHAR(100),
    window_start            TIMESTAMP,
    window_end              TIMESTAMP,
    status                  VARCHAR(30),
    attempt_number          INTEGER,
    source_record_count     BIGINT,
    target_record_count     BIGINT,
    inserted_count          BIGINT,
    updated_count           BIGINT,
    skipped_count           BIGINT,
    rejected_count          BIGINT,
    staging_location        VARCHAR(1000),
    target_commit_id        VARCHAR(200),
    worker_id               VARCHAR(100),
    lease_expires_at        TIMESTAMP,
    last_heartbeat_at       TIMESTAMP,
    started_at              TIMESTAMP,
    completed_at            TIMESTAMP,
    error_message           VARCHAR(4000),

    PRIMARY KEY (run_id, chunk_id)
);
```

These tables can reside in PostgreSQL or another transactional control-plane database.

For concurrent worker coordination, I prefer a database with enforced uniqueness, transactional updates, and appropriate locking capabilities.

### 8.2 Define an explicit state machine

Each processing chunk moves through a well-defined lifecycle.

[data-warehouse-diagram:backfill-chunk-lifecycle]

Additional states may include `PAUSED`, `CANCELLED`, `RETRY_WAIT`, and `QUARANTINED`.

Each state transition should be durable and auditable.

### 8.3 Resume only incomplete chunks

Suppose a historical job contains six monthly chunks.

[data-warehouse-diagram:backfill-resume-windows]

The restart query might look like:

```sql
SELECT *
FROM backfill_chunks
WHERE run_id = 'transactions_backfill_001'
  AND status IN ('PENDING', 'FAILED', 'RETRY_WAIT')
ORDER BY window_start;
```

Expired worker leases and ambiguous publication states should first be reconciled through a recovery process.

### 8.4 Implement idempotent processing

Restartability without idempotency is dangerous.

Consider this scenario:

```text
Step 1: Extract 10 million records.
Step 2: Successfully write 10 million records.
Step 3: Application crashes.
Step 4: Checkpoint is never updated.
Step 5: Framework retries the same chunk.
```

If the job uses unconditional inserts, the retry may create another 10 million records.

Instead, use an appropriate idempotent publication mechanism.

| Target type                | Idempotency strategy                               |
| -------------------------- | -------------------------------------------------- |
| Current-state dimension    | Version-aware MERGE                                |
| Immutable transaction fact | Deduplicate using transaction ID                   |
| CDC event history          | Stable source event ID                             |
| Historical date partition  | Atomic partition replacement                       |
| Aggregate table            | Recalculate and replace affected aggregate         |
| SCD Type 2                 | Stable change identity and interval reconciliation |

Avoid non-idempotent operations such as:

```sql
UPDATE account_summary
SET total_amount = total_amount + 5000
WHERE account_id = 101;
```

Retrying this statement increases the total again.

Instead, calculate the authoritative total from the relevant source records and replace the derived value, or use a transactional ledger of already-applied events.

### 8.5 Coordinate target commits and checkpoints

The safest design is to maintain a commit ledger in the same transactional system as the target data.

```sql
CREATE TABLE backfill_commit_ledger (
    run_id              VARCHAR(100),
    chunk_id            VARCHAR(100),
    target_table        VARCHAR(200),
    source_snapshot_id  VARCHAR(200),
    transformation_version VARCHAR(50),
    committed_at        TIMESTAMP,
    record_count        BIGINT,

    PRIMARY KEY (run_id, chunk_id, target_table)
);
```

Conceptually:

```sql
BEGIN;

-- Check commit ledger with appropriate concurrency control.
-- Execute only if the chunk has not already committed.

MERGE INTO target_table
USING historical_staging
ON ...;

INSERT INTO backfill_commit_ledger (
    run_id,
    chunk_id,
    target_table,
    committed_at,
    record_count
)
VALUES (
    'backfill_001',
    '2024_01_01',
    'fact_transactions',
    CURRENT_TIMESTAMP,
    10000000
);

COMMIT;
```

The target mutation and commit ledger entry must succeed or fail together.

[data-warehouse-diagram:backfill-commit-recovery]

This assumes the platform supports both operations within the same transaction and that concurrent executions of the same chunk are prevented.

#### Failure scenarios

| Failure point                             | Recovery action                                |
| ----------------------------------------- | ---------------------------------------------- |
| Before extraction                         | Restart extraction                             |
| During extraction                         | Retry incomplete input range                   |
| During transformation                     | Restart transformation                         |
| After staging                             | Reuse validated durable staging                |
| During validation                         | Rerun validation or correct data               |
| During target write                       | Verify transaction outcome and retry if needed |
| After target commit but before checkpoint | Inspect commit ledger and mark completed       |
| After checkpoint                          | Skip completed chunk                           |

If the target warehouse and orchestration metadata database are separate systems, they usually cannot participate in one ordinary database transaction.

In that case:

1. Write target data and target-side commit evidence atomically.
2. Confirm the target commit.
3. Update the external control database.
4. On recovery, reconcile the control database against the target commit ledger.
5. Make target operations independently idempotent.

This provides effectively exactly-once outcomes despite at-least-once execution attempts.

### 8.6 Implement worker leases and heartbeats

Multiple workers should not accidentally claim the same historical processing chunk.

For example, a PostgreSQL-based control plane can claim a chunk using [row-level locks and SKIP LOCKED](https://www.postgresql.org/docs/current/sql-select.html). The SELECT and ownership update must occur in the same short transaction; releasing the lock without updating the claim is insufficient.

```sql
BEGIN;

SELECT run_id, chunk_id
FROM backfill_chunks
WHERE status = 'PENDING'
ORDER BY window_start
LIMIT 1
FOR UPDATE SKIP LOCKED;

-- Update the selected row to RUNNING.
-- Assign worker ID, attempt number and lease expiry.

COMMIT;
```

The worker periodically updates its heartbeat.

```text
Worker ID: worker-17
Chunk ID: 2024-01-01

Last heartbeat: 10:00:30
Lease expires:  10:05:30
```

If the worker crashes, the lease expires and the recovery service can reclaim the chunk.

However, lease expiry alone is not sufficient. The original worker may still be running due to a network partition.

Use fencing tokens, attempt-specific staging paths, coordinated publication, or target-side commit guards to prevent an expired worker from publishing stale output.

[data-warehouse-diagram:backfill-lease-fencing]

### 8.7 Preserve intermediate outputs

Use durable, run-specific staging locations.

```text
s3://backfill-staging/
    dataset=transactions/
    run_id=backfill_001/
    chunk_id=2024-01-01/
    attempt=1/
        part-00001.parquet
        part-00002.parquet
        manifest.json
```

A completed manifest might contain:

```json
{
  "chunk_id": "2024-01-01",
  "source_snapshot_id": "snapshot_12345",
  "record_count": 10000000,
  "transformation_version": "v3.2.1",
  "files": 40,
  "status": "COMPLETE"
}
```

If the publishing job fails, the framework can reuse previously validated staging output rather than performing the entire historical extraction and transformation again.

Incomplete attempts should not be treated as valid input.

### 8.8 Pin input and transformation versions

A retry should not silently process different input data or different application logic.

Capture:

| Metadata                | Purpose                         |
| ----------------------- | ------------------------------- |
| Source snapshot ID      | Reproduce original input        |
| Source offsets          | Identify exact CDC event ranges |
| File manifest           | Identify exact historical files |
| Transformation version  | Reproduce business logic        |
| Schema version          | Interpret historical records    |
| Container or Git commit | Reproduce executable code       |
| Reference-data version  | Reproduce lookup results        |
| Configuration hash      | Detect parameter changes        |

If the business wants to process a different source snapshot or transformation version, create a new logical backfill run rather than treating it as an ordinary retry.

## 9. Partition replacement versus MERGE

Selecting the right publication mechanism has a significant impact on performance and correctness.

### 9.1 MERGE-based backfill

Use a `MERGE` when historical data contains a mixture of inserts and updates, or when the target partition also contains records that are not being rebuilt.

```sql
MERGE INTO fact_transactions target
USING stg_transactions source

ON target.transaction_id = source.transaction_id

WHEN MATCHED
     AND source.source_version > target.source_version
THEN UPDATE SET
    amount = source.amount,
    source_version = source.source_version

WHEN NOT MATCHED
THEN INSERT (
    transaction_id,
    amount,
    source_version
)
VALUES (
    source.transaction_id,
    source.amount,
    source.source_version
);
```

Advantages include targeted modifications, version-aware updates, and compatibility with mutable data.

Disadvantages include expensive target scans, matching overhead, possible write conflicts, and storage rewrite amplification.

### 9.2 Partition replacement

Suppose a January 2024 sales partition was calculated incorrectly and must be rebuilt completely.

[data-warehouse-diagram:backfill-partition-replacement]

An illustrative transactional SQL implementation:

```sql
BEGIN;

DELETE FROM fact_sales
WHERE sale_date >= '2024-01-01'
  AND sale_date <  '2024-02-01';

INSERT INTO fact_sales
SELECT *
FROM stg_corrected_january_sales;

COMMIT;
```

In BigQuery, a [partition-scoped MERGE](https://docs.cloud.google.com/bigquery/docs/using-dml-with-partitioned-tables) can implement atomic replacement, with suitable filters to reduce scanning. The delete-and-insert illustration assumes compatible schemas; production code should name target and source columns explicitly and validate the complete replacement interval.

For Iceberg, use an appropriate atomic overwrite operation scoped to the intended partitions and handle concurrent commit conflicts correctly.

#### Important production concern

A partition replacement can erase newer CDC changes, even if the partition represents an old business date.

For example, a December 2023 transaction might receive a correction today.

Therefore, partition replacement requires one of the following safeguards:

- Temporarily coordinate or pause writes affecting that partition.
- Rebuild from a consistent current source snapshot.
- Capture and incorporate all changes occurring after the snapshot.
- Detect concurrent modifications and rebuild or retry against the latest state.
- Publish through a single coordinated writer.

Never assume that a historical partition is immutable simply because its business date is old.

### 9.3 Comparison

| Consideration                       | MERGE                    | Partition replacement               |
| ----------------------------------- | ------------------------ | ----------------------------------- |
| Small number of changed rows        | Preferred                | Inefficient                         |
| Entire historical partition rebuild | May be expensive         | Preferred                           |
| Requires business key matching      | Yes                      | Not necessarily                     |
| Protection against stale records    | Version predicates       | Snapshot and write coordination     |
| Intermediate source completeness    | Partial input acceptable | Complete partition required         |
| Best for                            | Mutable entities         | Complete historical fact partitions |

## 10. How do you perform a full table rebuild without downtime?

For critical production tables, I would use a shadow-table or blue-green publication strategy.

[data-warehouse-diagram:backfill-shadow-cutover]

Implementation steps:

1. Record a consistent source snapshot and CDC watermark.
2. Create a new physical table with the desired schema.
3. Backfill historical data into the new table.
4. Continue retaining changes that occur during the rebuild.
5. Apply those changes to the new table.
6. Validate both tables at a comparable source boundary.
7. Establish a final cutover watermark and coordinate active writers.
8. Switch consumer access and future CDC writes to the new table.
9. Retain the original table for an approved rollback period.

In Snowflake, an [ALTER TABLE swap](https://docs.snowflake.com/en/sql-reference/sql/alter-table) may be suitable:

```sql
ALTER TABLE fact_sales
SWAP WITH fact_sales_rebuilt;
```

Other systems may use table renaming, transactional metadata changes, or a stable consumer-facing view.

Before cutover, verify grants, masking policies, row-level security, dependencies, materialized views, streams, scheduled jobs, and downstream consumers.

Rollback also requires care. If the new production table has received subsequent CDC updates, switching back to the old table without replaying those updates could lose data.

## 11. How do you handle downstream dependencies?

Historical reprocessing is rarely limited to one table.

Suppose historical transactions are corrected.

A correction to the historical transaction table may affect:

| Downstream dataset        | Required reprocessing                           |
| ------------------------- | ----------------------------------------------- |
| Daily sales               | Affected days                                   |
| Monthly sales             | Affected months                                 |
| Annual revenue            | Affected years                                  |
| Customer lifetime value   | Affected customers                              |
| Rolling 30-day metrics    | Affected dates and subsequent rolling windows   |
| Cumulative balances       | Affected date onward                            |
| Machine learning features | Relevant feature windows                        |
| Financial reports         | Affected periods, subject to restatement policy |

For example, correcting a transaction on January 1 can affect a 30-day rolling metric until January 30. A cumulative account balance may be affected for every subsequent date.

The framework should maintain dataset lineage and calculate the **impact window**, which may be larger than the original backfill window.

[data-warehouse-diagram:backfill-downstream-impact]

In finance, closed accounting periods may require controlled adjustments or approved restatements rather than silently rewriting previously published reports.

## 12. Implementing the framework using Airflow, Spark and a warehouse

A practical technology stack could be:

| Component          | Technology                                  |
| ------------------ | ------------------------------------------- |
| Orchestration      | Apache Airflow                              |
| Control database   | PostgreSQL                                  |
| Historical storage | Amazon S3                                   |
| Transformation     | Spark / AWS EMR                             |
| Streaming CDC      | Debezium and Kafka                          |
| Staging            | Iceberg or Parquet                          |
| Warehouse          | Snowflake, Redshift or BigQuery             |
| Data validation    | SQL, Great Expectations or custom framework |
| Monitoring         | Prometheus, Grafana, CloudWatch or Splunk   |
| Notifications      | Slack or email                              |
| Code versioning    | Git and container registry                  |

### 12.1 Airflow DAG design

For DAGs with appropriate time-based schedules and historical processing intervals, [Airflow 3 supports native backfill execution](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/backfill.html) with reprocessing policies and backfill-specific concurrency. Configure an explicit data-interval timetable when contiguous batch windows are required.

An illustrative command is:

```bash
airflow backfill create \
  --dag-id historical_transactions \
  --from-date 2024-01-01 \
  --to-date 2024-12-31 \
  --reprocess-behavior failed \
  --max-active-runs 5
```

For large enterprise use cases, I would still maintain a dedicated backfill control plane because Airflow task success does not necessarily guarantee warehouse transaction success or business-level data correctness.

### 12.2 Generic execution logic

```python
def execute_backfill_chunk(chunk):
    # Atomic claim; helper returns None if another worker owns the chunk.
    lease = claim_chunk(chunk)
    if lease is None:
        return

    try:
        # Commit identity includes the pinned input and processing version.
        if target_commit_exists(chunk):
            verify_target_commit(chunk)
            mark_completed(chunk, lease=lease)
            return

        check_production_health()

        if valid_staging_exists(chunk):
            staged_data = load_staging(chunk)
        else:
            source_data = extract_source(
                start=chunk.window_start,
                end=chunk.window_end,
                snapshot_id=chunk.snapshot_id,
            )
            transformed_data = transform(
                source_data,
                version=chunk.transformation_version,
            )
            staged_data = write_durable_staging(
                transformed_data, chunk, attempt=lease.attempt_number
            )
            mark_staged(chunk, lease=lease)

        validation_result = validate(staged_data, chunk)
        if not validation_result.passed:
            raise DataQualityException("Backfill quality gate failed")

        assert_current_lease(chunk, lease)
        commit_id = publish_atomically(
            staged_data,
            chunk,
            fencing_token=lease.fencing_token,
        )
        verify_target_commit(chunk, commit_id=commit_id)
        mark_completed(chunk, lease=lease, target_commit_id=commit_id)

    except DataQualityException as error:
        mark_quarantined(chunk, lease=lease, error=str(error))
        raise
    except ProductionHealthPause as error:
        mark_paused(chunk, lease=lease, reason=str(error))
        raise
    except Exception as error:
        # A timeout may conceal a successful commit: reconcile before retrying.
        mark_recovery_required(chunk, lease=lease, error=str(error))
        raise
    finally:
        # Conditional release must never release another attempt's ownership.
        release_chunk_lease(chunk, lease=lease)
```

This is architectural pseudocode. The publication, leasing, transaction handling, validation and exception classes must be implemented for the selected engines. `publish_atomically` must enforce fencing and write target data plus commit evidence together; a pre-publication lease check alone cannot close a race. Run a lease-renewal heartbeat during long operations, reconcile ambiguous commit outcomes, and make state transitions owner-conditional. Cleanup and audit failures must not hide the original error. The shared transformation example accepts `processing_mode` for framework configuration; publication policy is applied by the orchestrator, not by that illustrative transformation body.

## 13. Production monitoring and observability

The backfill framework should expose operational metrics and business validation results.

#### Illustrative backfill monitoring snapshot

| Metric | Example |
| --- | --- |
| Overall record progress | Approximately 73.4% |
| Processed records | 13.4 billion of 18.25 billion |
| Current throughput | 205,000 records/second |
| Ideal remaining duration at a constant rate | Approximately 6.6 hours |
| Production CDC lag | 24 seconds |
| Completed chunks | 1,340 / 1,825 |
| Failed chunks | 2 |
| Stale records skipped | 42,105 |
| Duplicate target records detected | 0 |
| Financial reconciliation difference | ₹0 |

These are hypothetical metrics. The remaining-time estimate excludes retries, validation and publication delays; a healthy throughput value does not override failed chunks or incomplete business validation.

Important operational alerts include stalled progress, repeated chunk failures, expired worker leases, CDC lag increases, excessive target transaction conflicts, validation failures, unexpected costs, and missing historical partitions.

Every published record or partition should be traceable to its source snapshot, processing run, transformation version, and publication commit.

## 14. Common failure scenarios and solutions

| Failure scenario                               | Recommended solution                                  |
| ---------------------------------------------- | ----------------------------------------------------- |
| Backfill overwrites newer CDC update           | Source-version-aware publication                      |
| Historical load creates duplicates             | Stable business keys and idempotent writes            |
| Deleted records reappear                       | Soft deletes or deletion ledger                       |
| Production dashboards become slow              | Separate compute and workload prioritization          |
| Source database becomes overloaded             | Read replicas, archived data and bounded extraction   |
| Job fails after writing data                   | Target-side commit ledger and reconciliation          |
| Worker crashes during processing               | Leases, heartbeats and checkpoint recovery            |
| Expired worker continues writing               | Fencing tokens and coordinated publishing             |
| Some historical dates are missing              | Expected-window manifest reconciliation               |
| Historical files change during execution       | Immutable snapshots and versioned manifests           |
| Schema changes across historical years         | Schema-version-aware transformation                   |
| Same record arrives from two pipelines         | Deterministic deduplication and write coordination    |
| Entire partition replacement loses CDC changes | Snapshot reconciliation and coordinated replacement   |
| Historical correction does not reach reports   | Dependency-aware downstream reprocessing              |
| Backfill executes old business logic           | Pin approved transformation version                   |
| Historical data has been legally erased        | Enforce deletion and retention policies during replay |
| Backfill costs exceed budget                   | Cost limits, throttling and resource monitoring       |
| Rollback loses recent transactions             | Preserve and replay post-cutover CDC changes          |

## 15. Complete production example

Suppose I need to backfill five years of loan transactions into a financial data warehouse.

The platform uses:

[data-warehouse-diagram:backfill-history-capture]

The warehouse contains customer dimensions, loan dimensions, transaction facts, daily loan balances, payment summaries, and financial reporting marts.

I would implement the backfill in the following sequence.

| Phase                     | Implementation                                                        |
| ------------------------- | --------------------------------------------------------------------- |
| 1. Planning               | Identify affected tables, historical windows, volume and dependencies |
| 2. Source preparation     | Pin immutable S3 manifests and consistent CDC positions               |
| 3. Registration           | Create backfill run and chunk metadata                                |
| 4. Pilot execution        | Process one representative historical day                             |
| 5. Capacity testing       | Measure throughput, cost and production impact                        |
| 6. Historical execution   | Process daily windows using isolated Spark workers                    |
| 7. Staging                | Persist transformed data in run-specific staging paths                |
| 8. Validation             | Reconcile transaction counts, amounts, currencies and keys            |
| 9. Publication            | Use version-aware MERGE or coordinated partition replacement          |
| 10. Checkpointing         | Record target commit evidence for each completed chunk                |
| 11. CDC reconciliation    | Verify that no newer changes were overwritten or missed               |
| 12. Downstream processing | Recalculate affected balances, aggregates and financial reports       |
| 13. Final reconciliation  | Validate historical coverage and business metrics                     |
| 14. Closure               | Record audit results and clean up expired staging data                |

For financial account balances, I would additionally validate:

**Closing balance = Opening balance + Credits − Debits**, using the stated account convention.

This example assumes the stated credit/debit convention; actual accounting rules depend on the account type and business model.

For historical loan balances, I would verify that corrected transactions flow into subsequent balance snapshots and derived delinquency metrics rather than updating only the original transaction date.

## 16. Key design trade-offs

| Design decision         | Benefit                           | Trade-off                                       |
| ----------------------- | --------------------------------- | ----------------------------------------------- |
| Smaller chunks          | Easier retries and recovery       | More orchestration overhead                     |
| Larger chunks           | Better bulk-processing efficiency | Expensive failure recovery                      |
| Higher parallelism      | Faster completion                 | Greater contention and cost                     |
| Separate compute        | Protects production resources     | Additional infrastructure cost                  |
| Shadow table rebuild    | Safer publication                 | Temporary storage duplication                   |
| Version-aware MERGE     | Prevents stale updates            | Matching and write overhead                     |
| Partition replacement   | Efficient bulk rebuild            | Requires complete and consistent partition data |
| Detailed checkpointing  | Reliable recovery                 | Additional metadata complexity                  |
| Strict validation       | Higher data correctness           | Longer completion time                          |
| Raw history retention   | Enables reproducibility           | Storage and governance overhead                 |
| Single logical writer   | Simplifies correctness            | Potential publication bottleneck                |
| Parallel target writers | Higher write throughput           | More concurrency-control complexity             |

There is no universally optimal chunk size, worker count, or publication strategy. These should be selected through representative benchmarking and the consistency guarantees of the chosen warehouse.

## 17. Interview-ready answer

If asked this question in a senior data engineer or data architect interview, I would answer:

> I would design a metadata-driven, distributed, idempotent historical backfill framework that separates historical processing from production ingestion.
>
> For several years of historical data, I would first estimate the volume and required throughput, identify an authoritative historical source, and divide the data into independently executable processing windows based on dates, primary key ranges, file manifests, or source offsets.
>
> I would use Airflow for orchestration, Spark or warehouse-native SQL for transformation, durable staging storage, and a transactional control database for execution metadata and checkpoints.
>
> To protect production workloads, I would use isolated compute resources, workload prioritization, bounded write concurrency, and adaptive throttling based on production CDC lag and query latency.
>
> To prevent historical records from overwriting newer CDC updates, I would maintain source-level version information and implement conditional, version-aware MERGE operations. I would also coordinate concurrent target writes and preserve deletion markers to prevent deleted records from being resurrected.
>
> Before publishing, I would perform row-count reconciliation, financial metric validation, duplicate checks, referential integrity checks, historical coverage validation, and source-version regression checks.
>
> To make the framework restartable, I would maintain chunk-level checkpoints, durable staging manifests, worker leases, and target-side commit ledgers. If a job successfully writes data but fails before updating its checkpoint, the recovery process would identify the existing target commit and avoid duplicate publication.
>
> For major transformation changes, I would rebuild shadow tables, synchronize subsequent CDC changes, validate at a common source watermark, and perform a coordinated cutover.
>
> Finally, I would identify all affected downstream tables and reports through data lineage and reprocess their impact windows.
>
> The objective is not merely to reload historical data quickly. It is to guarantee completeness, correctness, reproducibility, restartability, and production stability.

**The fundamental design principle is that backfill execution can be at-least-once, but its observable effect on the data warehouse should be effectively exactly-once.**
