# A critical production warehouse table has been accidentally deleted. How would you recover it?

Accidental deletion of a production warehouse table is a critical data availability incident that can affect business dashboards, ETL pipelines, regulatory reporting, financial reconciliation, machine learning models, and downstream applications.

As a senior data engineer, my objective would not simply be to restore the table. I would ensure that:

- Recovery happens within the defined Recovery Time Objective (RTO).
- Data loss remains within the Recovery Point Objective (RPO).
- Unrelated production tables and workloads remain unaffected.
- Changes occurring after the recovery point are recovered wherever possible.
- Recovered data is accurate, complete, consistent, and secure.
- Downstream consumers can safely resume their operations.
- Preventive controls are introduced to avoid recurrence.

I would approach this as a structured production disaster recovery incident, rather than immediately executing a restore command.

## 1. Overall recovery strategy

[data-warehouse-diagram:warehouse-recovery-workflow]

## 2. Immediate incident containment and impact assessment

Before restoring anything, I would establish exactly what happened.

### 2.1 Identify the type of deletion

Different destructive operations require different recovery mechanisms.

| Operation                  | Impact                                                       |
| -------------------------- | ------------------------------------------------------------ |
| `DROP TABLE`               | Removes the table object and its active data                 |
| `TRUNCATE TABLE`           | Removes all rows while retaining the table structure         |
| `DELETE FROM table`        | Removes selected or all records                              |
| `DROP SCHEMA`              | Potentially removes multiple dependent objects               |
| `CREATE OR REPLACE TABLE`  | Replaces an existing table with another version              |
| Automatic table expiration | Removes a table according to its configured lifecycle policy |

A table that has been truncated may require a different recovery method from a table that has been dropped.

### 2.2 Establish the incident timeline

I would inspect audit logs and query execution history to determine:

- Exact deletion timestamp.
- User or service account responsible.
- SQL statement executed.
- Whether the operation was committed.
- Last successful ETL or CDC update.
- Whether a replacement table has already been created.
- Whether related tables were also modified.
- Which historical recovery points remain available.

### 2.3 Contain the incident

I would temporarily pause affected Airflow DAGs, CDC sink operations, scheduled transformations, and automated processes that might recreate or overwrite the missing table.

However, I would continue capturing incoming events in Kafka, object storage, or another durable ingestion layer wherever possible.

This prevents the recovery process from creating an additional data gap.

### 2.4 Identify downstream impact

Using the data catalog, lineage system, orchestration metadata, and query history, I would identify all dependent systems.

[data-warehouse-diagram:warehouse-recovery-impact]

For a critical financial table, I would also prevent downstream applications from publishing incorrect reports or interpreting missing data as zero revenue.

A visible reporting failure is preferable to silently publishing incorrect financial information.

## 3. Which recovery mechanisms are available on each platform?

The recovery approach differs significantly between Amazon Redshift, Snowflake, and Google BigQuery.

### 3.1 Recovery mechanism comparison

| Feature                       | Amazon Redshift                 | Snowflake                                   | BigQuery                     |
| ----------------------------- | ------------------------------- | ------------------------------------------- | ---------------------------- |
| Primary recovery mechanism    | Snapshots                       | Time Travel                                 | Time Travel                  |
| Direct undrop command         | No                              | `UNDROP TABLE`                              | No                           |
| Single-table recovery         | Yes                             | Yes                                         | Yes                          |
| Point-in-time recovery        | Snapshot or recovery point      | Timestamp or statement                      | Timestamp                    |
| Default historical protection | Depends on backup configuration | 1 day                                       | 7 days                       |
| Configurable retention        | Snapshot-dependent              | Up to 90 days for eligible permanent tables | 2–7 days                     |
| Additional Fail-safe          | Backup-dependent                | 7 days for permanent tables                 | 7 days                       |
| Zero-copy cloning             | No native equivalent            | Yes                                         | Yes                          |
| Full warehouse recovery       | Snapshot restore                | Object recovery, backups and replication    | Dataset recovery and backups |

The actual recovery window depends on the platform configuration, table type, edition, and available backups.

[data-warehouse-diagram:warehouse-recovery-platforms]

## 4. Recovering an accidentally deleted table in Amazon Redshift

Amazon Redshift primarily relies on snapshots and recovery points.

### 4.1 Available recovery mechanisms

Redshift provides:

- Automated snapshots.
- Manual snapshots.
- AWS Backup integration.
- Redshift Serverless recovery points.
- Cross-region snapshot copies.
- Independently maintained backups in Amazon S3.

Redshift supports restoring individual tables without restoring the entire warehouse.

### 4.2 Example incident

Assume the following production table:

```text
prod.sales.fact_transactions
```

Table characteristics:

| Parameter               | Value              |
| ----------------------- | ------------------ |
| Table size              | 2 TB               |
| Records                 | 500 million        |
| Last available snapshot | 09:00 AM           |
| Accidental deletion     | 10:15 AM           |
| Incident detected       | 10:20 AM           |
| Incoming CDC events     | 100,000 per minute |

The snapshot contains the table's state at 09:00 AM. Consequently, updates between 09:00 AM and the recovery cutover must be recovered separately. Times in the worked incident use one agreed clock, illustrated as UTC on 13 December 2026 to match the historical SQL examples. Actual recovery timestamps must be verified against the real incident and configured retention; these fixed example timestamps do not establish a currently available version.

[data-warehouse-diagram:warehouse-recovery-redshift]

### 4.3 Restore only the affected table

Instead of restoring the entire production cluster, I would restore the table into a restricted recovery schema under a temporary name.

Using the AWS CLI:

```bash
aws redshift restore-table-from-cluster-snapshot \
  --cluster-identifier production-cluster \
  --snapshot-identifier production-snapshot-0900 \
  --source-database-name prod \
  --source-schema-name sales \
  --source-table-name fact_transactions \
  --target-database-name prod \
  --target-schema-name recovery \
  --new-table-name fact_transactions_restored
```

This creates:

```text
prod.recovery.fact_transactions_restored
```

The existing production tables remain unchanged.

I would monitor the restoration using:

```bash
aws redshift describe-table-restore-status \
  --cluster-identifier production-cluster
```

For provisioned Redshift, this selective restoration operation requires a snapshot belonging to the target cluster. The destination table name must not already exist. If these requirements cannot be met, I would restore the snapshot into a separate recovery cluster and transfer the required table.

### 4.4 Redshift Serverless recovery

Redshift Serverless automatically maintains short-lived recovery points, generally at 30-minute intervals or after sufficient data changes, with a 24-hour retention period. Longer retention can be achieved through snapshots.

The console-based approach would be:

[data-warehouse-diagram:warehouse-recovery-serverless]

1. Open Amazon Redshift Serverless.
2. Navigate to Data backup.
3. Select the latest valid snapshot or recovery point.
4. Choose table-level restoration.
5. Specify the source and destination database, schema, and table names.
6. Monitor the recovery operation.

### 4.5 Restore metadata and dependencies

A restored Redshift table should not be assumed to be a complete operational replacement.

I would verify or recreate:

- Distribution style and distribution keys.
- Sort keys and compression encodings.
- Primary and foreign key constraints.
- Ownership.
- User and role grants.
- Row-level security.
- Dependent views and materialized views.
- Statistics.

[data-warehouse-diagram:warehouse-recovery-metadata]

Selective snapshot restoration does not automatically recreate all dependencies, grants, or foreign keys.

After data recovery and incremental replay, I would refresh statistics where necessary:

```sql
ANALYZE recovery.fact_transactions_restored;
```

### 4.6 When would I restore an entire Redshift cluster?

Only when selective restoration is insufficient, such as:

- Multiple critical tables have been deleted.
- An entire database has been corrupted.
- The original cluster is unavailable.
- Recovery requires comparing many related tables at the same historical point.

Even in these cases, I would normally restore to a separate cluster first rather than replacing the live production environment.

## 5. Recovering an accidentally deleted table in Snowflake

Snowflake offers one of the simplest recovery mechanisms through Time Travel.

### 5.1 Snowflake Time Travel

Time Travel enables access to historical table versions after data modification or deletion.

| Table type                       | Time Travel                          | Fail-safe |
| -------------------------------- | ------------------------------------ | --------- |
| Permanent — Standard Edition     | 0–1 day                              | 7 days    |
| Permanent — Enterprise or higher | 0–90 days                            | 7 days    |
| Transient                        | 0–1 day                              | None      |
| Temporary                        | 0–1 day, subject to session lifetime | None      |

The retention period must be configured appropriately before the incident.

### 5.2 Recover using UNDROP TABLE

Assume someone executed:

```sql
DROP TABLE PROD.SALES.FACT_TRANSACTIONS;
```

Within the configured Time Travel period, I can restore it using:

```sql
UNDROP TABLE PROD.SALES.FACT_TRANSACTIONS;
```

Snowflake restores the dropped table to its most recent state before deletion. UNDROP restores into the original database/schema, so keep affected writers/consumers controlled and quarantine or validate the recovered object before reopening access. It cannot redirect an undrop into an arbitrary recovery schema. This is different from restoring an older scheduled backup. [Snowflake UNDROP behavior](https://docs.snowflake.com/en/sql-reference/sql/undrop-table).

[data-warehouse-diagram:warehouse-recovery-snowflake]

This is especially useful when:

- The table is very large.
- The deletion is detected immediately.
- Minimal data loss is acceptable.
- A physical full-table reload would take several hours.

### 5.3 Identify the dropped table

Before recovery:

```sql
SHOW TABLES HISTORY LIKE 'FACT_TRANSACTIONS'
IN SCHEMA PROD.SALES;
```

I would inspect query history to identify the destructive statement:

```sql
SELECT
    query_id,
    user_name,
    role_name,
    query_text,
    start_time,
    end_time
FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
WHERE query_text ILIKE '%FACT_TRANSACTIONS%'
  AND start_time >= DATEADD(
      'day', -1, CURRENT_TIMESTAMP()
  )
ORDER BY start_time DESC;
```

For immediate investigation, I would also use the Information Schema query history functions because Account Usage views can have reporting latency.

### 5.4 What if another table with the same name already exists?

Suppose an automated pipeline recreated the deleted table. The next line is placeholder syntax describing that incident, not an executable table definition:

```text
CREATE TABLE PROD.SALES.FACT_TRANSACTIONS (...);
```

I would pause the pipeline and preserve this replacement table because it might contain newly ingested records.

```sql
ALTER TABLE PROD.SALES.FACT_TRANSACTIONS
RENAME TO PROD.SALES.FACT_TRANSACTIONS_NEW;
```

Then:

```sql
UNDROP TABLE PROD.SALES.FACT_TRANSACTIONS;
```

The replacement table can subsequently be reconciled against the recovered table.

I would not simply drop the replacement table because doing so could destroy changes received after the original deletion.

[data-warehouse-diagram:warehouse-recovery-snowflake-conflict]

### 5.5 Recovering from an accidental DELETE or TRUNCATE

If the table still exists but records were removed, I would create a historical clone.

```sql
CREATE TABLE PROD.RECOVERY.FACT_TRANSACTIONS_RESTORED
CLONE PROD.SALES.FACT_TRANSACTIONS
BEFORE (
    STATEMENT => '<destructive_query_id>'
);
```

Alternatively, use a historical timestamp:

```sql
CREATE TABLE PROD.RECOVERY.FACT_TRANSACTIONS_RESTORED
CLONE PROD.SALES.FACT_TRANSACTIONS
AT (
    TIMESTAMP =>
    '2026-12-13 10:14:59 +00:00'::TIMESTAMP_TZ
);
```

The timestamp must correspond to a valid historical version before the destructive operation.

Historical cloning is particularly valuable because Snowflake can initially share existing immutable storage rather than physically copying all table data.

A historical clone references retained micro-partitions. Subsequent changes can introduce additional storage consumption.

[data-warehouse-diagram:warehouse-recovery-clone]

### 5.6 Snowflake Fail-safe

If Time Travel has expired, permanent tables have an additional seven-day Fail-safe period.

However:

- Fail-safe is not a self-service Time Travel feature.
- Snowflake Support must assist with recovery.
- Recovery is best-effort rather than an assured operational RTO.
- Temporary and transient tables do not have Fail-safe protection.

Therefore, I would not use Fail-safe as the primary business recovery strategy.

[data-warehouse-diagram:warehouse-recovery-failsafe]

## 6. Recovering an accidentally deleted table in BigQuery

BigQuery provides Time Travel, table snapshots, table clones, and Fail-safe protection.

### 6.1 Available recovery mechanisms

| Mechanism        | Purpose                                             |
| ---------------- | --------------------------------------------------- |
| Time Travel      | Access recently modified or deleted data            |
| Table snapshots  | Preserve historical table states beyond Time Travel |
| Table clones     | Create lightweight independent writable copies      |
| Fail-safe        | Emergency recovery beyond Time Travel               |
| GCS backups      | Independently retained historical data              |
| Raw event replay | Recover or reconstruct missing changes              |

BigQuery's Time Travel window defaults to seven days and can be configured between two and seven days.

### 6.2 Restore a dropped table using Time Travel

Assume this table was deleted:

```sql
DROP TABLE `production.sales.fact_transactions`;
```

A deleted BigQuery table cannot be queried directly using Time Travel. It must first be recovered through a table copy operation.

Using the `bq` CLI:

```bash
bq cp --no_clobber \
  'production:sales.fact_transactions@-3600000' \
  'production:recovery.fact_transactions_restored'
```

Here, `-3600000` represents one hour before the current time.

In production, I would prefer an absolute timestamp to avoid ambiguity and ensure repeatable recovery.

```bash
bq cp --no_clobber \
  "production:sales.fact_transactions@${RECOVERY_TS_MS}" \
  "production:recovery.fact_transactions_restored"
```

`RECOVERY_TS_MS` is the verified recovery timestamp expressed as Unix epoch milliseconds.

The timestamp must fall before deletion and within the available historical window. Choose the correct project/location, a new destination and a stable verified source timestamp; inspect ambiguous copy outcomes before retrying. The absolute timestamp version is the repeatable production pattern. [BigQuery deleted-table recovery](https://docs.cloud.google.com/bigquery/docs/restore-deleted-tables).

[data-warehouse-diagram:warehouse-recovery-bq-restore]

### 6.3 Recover an existing table after accidental deletion of records

If only records were deleted and the table still exists, I can use `FOR SYSTEM_TIME AS OF`.

```sql
SELECT *
FROM `production.sales.fact_transactions`
FOR SYSTEM_TIME AS OF
    TIMESTAMP('2026-12-13 10:14:59+00');
```

To recover the data into an isolated table:

```sql
CREATE TABLE
    `production.recovery.fact_transactions_restored`
AS
SELECT *
FROM `production.sales.fact_transactions`
FOR SYSTEM_TIME AS OF
    TIMESTAMP('2026-12-13 10:14:59+00');
```

For a production replacement, I would explicitly recreate any required partitioning and clustering settings rather than assuming CTAS preserves them.

### 6.4 Recover using table snapshots

For critical tables, I would maintain periodic snapshots.

```sql
CREATE SNAPSHOT TABLE
    `backup.sales.fact_transactions_20261213`
CLONE
    `production.sales.fact_transactions`;
```

A writable replacement can be created from the snapshot:

```sql
CREATE TABLE
    `production.recovery.fact_transactions_restored`
CLONE
    `backup.sales.fact_transactions_20261213`;
```

Snapshots are particularly useful when:

- Historical retention must exceed seven days.
- Accidental corruption might not be detected immediately.
- Month-end financial reporting requires historical versions.
- Critical data must be protected before major deployments.

### 6.5 BigQuery Fail-safe

BigQuery retains eligible deleted data for an additional seven days after Time Travel expires.

Under the current recovery procedure, I would contact Google Cloud Customer Care to obtain temporary Fail-safe recovery access, then execute a timestamp-based table copy. Large restores can require multiple retries, so recovery must begin sufficiently early to finish within the available Fail-safe window.

[data-warehouse-diagram:warehouse-recovery-bq-window]

The default example has seven days of Time Travel followed by seven days of Fail-safe. The configured Time Travel window can be two to seven days. Fail-safe requires temporary recovery access granted by Cloud Customer Care, followed by the supported fixed-timestamp table copy; it is not a directly queryable backup. Multi-terabyte restoration may need retries using the same source timestamp and sufficient time before expiry. Independent backups have their own retention. [Current BigQuery procedure](https://docs.cloud.google.com/bigquery/docs/time-travel).

### 6.6 Restore BigQuery table metadata

I would verify the recovered table's:

- Partitioning and clustering configuration.
- Partition expiration.
- Table expiration.
- Dataset and table-level IAM permissions.
- Row-level access policies.
- Policy tags and column masking.
- Labels and descriptions.
- Encryption configuration.
- CDC and ingestion settings.

Historical data recovery is not equivalent to full metadata recovery.

This is particularly important for sensitive financial or personally identifiable data.

[data-warehouse-diagram:warehouse-recovery-bq-metadata]

## 7. How would you restore the table without affecting unrelated data?

The fundamental principle is **selective recovery instead of global rollback.**

Suppose the production warehouse contains:

| Table               | Status  |
| ------------------- | ------- |
| `dim_customer`      | Healthy |
| `dim_product`       | Healthy |
| `dim_date`          | Healthy |
| `fact_transactions` | Deleted |
| `fact_payments`     | Healthy |
| `fact_inventory`    | Healthy |

Restoring the entire warehouse to an earlier snapshot could revert valid transactions in all the healthy tables.

For example, if the backup is six hours old, a global rollback could discard six hours of valid customer, payment, and inventory changes simply to recover one table.

### 7.1 Create an isolated recovery environment

[data-warehouse-diagram:warehouse-recovery-isolation]

The recovery schema would have restricted access, independent processing jobs, and sufficient storage capacity.

### 7.2 Isolate recovery compute resources

Restoration itself might consume warehouse resources, particularly when recovering multi-terabyte tables and replaying millions of CDC events.

| Platform            | Isolation approach                                                           |
| ------------------- | ---------------------------------------------------------------------------- |
| Redshift            | Dedicated recovery cluster or workload management queue for recovery queries |
| Redshift Serverless | Separate recovery namespace/workgroup where applicable                       |
| Snowflake           | Dedicated recovery virtual warehouse                                         |
| BigQuery            | Dedicated reservation or recovery project assigned separate capacity         |

This prevents recovery queries from causing an additional production performance incident.

For Redshift, native snapshot restoration may still consume resources on the target cluster. A separate query queue does not guarantee complete isolation of the underlying restore operation.

### 7.3 Restore only necessary objects

I would avoid rebuilding unrelated tables and would restore:

- The affected table.
- Its required metadata.
- Broken dependent objects.
- Affected materialized views.
- Aggregations calculated during the incident window.

Dependent tables that remain valid should not be unnecessarily reprocessed.

### 7.4 Perform a controlled cutover

Once recovery is complete, I would:

1. Keep affected production writers paused.
2. Complete CDC catch-up to an agreed source checkpoint.
3. Validate recovered data.
4. Restore the production table name or redirect the consumer-facing interface.
5. Verify permissions and dependencies.
6. Execute downstream smoke tests.
7. Resume incremental pipelines.
8. Monitor production freshness and correctness.

For Redshift, use a supported rename of an already prepared candidate in the final schema. Redshift does not support the PostgreSQL-style ALTER TABLE ... SET SCHEMA sequence removed from this example. To avoid a physical schema transfer, prepare a restricted candidate by selective restore with target-schema-name sales and new-table-name fact_transactions_candidate, instead of the earlier recovery-schema variant. Alternatively copy with an approved schema/column mapping and account for that extra work in RTO. Replay, validate metadata/grants/dependencies and certify the candidate before this short cutover. The original name must be free; preserve a conflicting replacement separately. [Redshift ALTER TABLE](https://docs.aws.amazon.com/redshift/latest/dg/r_ALTER_TABLE.html).

```sql
BEGIN;

-- The validated candidate already exists in the final schema.
-- The production name is free and publication dependencies are checked.
ALTER TABLE sales.fact_transactions_candidate
RENAME TO fact_transactions;

COMMIT;
```

The actual cutover procedure must be adapted to the database's DDL transaction semantics and object dependencies.

Snowflake, for example, supports atomic table swaps where both tables exist:

```sql
ALTER TABLE PROD.SALES.FACT_TRANSACTIONS
SWAP WITH PROD.RECOVERY.FACT_TRANSACTIONS_RESTORED;
```

The repaired swap references the actual recovery schema used by the clone example and applies only when both objects exist. Verify privileges, streams, dependencies and policies and retain a tested rollback state. A swap is not a substitute for reconciling post-restore writes.

BigQuery does not provide the same transactional multi-table DDL or table swap mechanism. I would use a controlled maintenance window, validated table copy, or a stable consumer-facing view.

[data-warehouse-diagram:warehouse-recovery-cutover]

## 8. How would you recover changes that occurred after the last backup?

This is one of the most important parts of the recovery process.

Restoring a backup does not necessarily restore the latest business state.

### 8.1 Example scenario

Assume the following timeline:

| Event                     | Time     |
| ------------------------- | -------- |
| Last successful backup    | 09:00 AM |
| Table deleted             | 10:15 AM |
| Incident detected         | 10:20 AM |
| Historical table restored | 10:45 AM |
| CDC catch-up completed    | 11:00 AM |
| Production resumed        | 11:15 AM |

The historical table contains data until the snapshot's consistent recovery point at approximately 09:00 AM.

However, source transactions continued throughout the incident.

Therefore, I must recover changes not only between 09:00 AM and 10:15 AM, but also changes occurring during the recovery operation.

Recovery must bridge the historical backup and the final production checkpoint.

[data-warehouse-diagram:warehouse-recovery-recovery-timeline]

At 100,000 CDC events/minute, the 09:00–11:00 replay interval contains approximately twelve million events. Clearing the 10.5-million-event backlog at 10:45 while arrivals continue through a fifteen-minute replay needs about 800,000 events/minute total application capacity. This is a hypothetical assumption behind the main incident timeline. Continue controlled incremental application while validating a consistent checkpoint, then coordinate the final handoff. The later calculator is a separate scenario with a lower replay rate and a thirty-minute catch-up time.

### 8.2 Identify the exact recovery checkpoint

I would prefer source-specific positions rather than relying only on timestamps.

| Source         | Recovery checkpoint                          |
| -------------- | -------------------------------------------- |
| PostgreSQL     | WAL Log Sequence Number (LSN)                |
| MySQL          | Binlog position or GTID                      |
| Oracle         | System Change Number (SCN)                   |
| SQL Server     | CDC LSN                                      |
| Kafka          | Topic, partition and offset                  |
| Batch pipeline | Batch ID and committed watermark             |
| Apache Iceberg | Snapshot ID combined with ingestion metadata |

Ideally, every successful ingestion batch would record its source checkpoint alongside the warehouse transaction or in a transactionally coordinated audit mechanism.

Example control table:

```sql
CREATE TABLE ingestion_checkpoint (
    pipeline_name       VARCHAR(200),
    source_cluster     VARCHAR(200),
    source_topic       VARCHAR(200),
    source_generation  VARCHAR(100),
    recovery_version   VARCHAR(200),
    warehouse_commit_id VARCHAR(200),
    source_partition    INTEGER,
    next_offset         BIGINT,
    batch_id            VARCHAR(100),
    committed_at        TIMESTAMP,
    records_processed   BIGINT,
    status              VARCHAR(30)
);
```

Example checkpoint state:

| Partition | Next offset to read |
| --------- | --------------------- |
| 0         | 125000                |
| 1         | 138000                |
| 2         | 142000                |

The repaired checkpoint schema records source cluster, topic and generation as well as partition, batch and warehouse commit identity. next_offset is the inclusive starting position for the next read, not the last processed record. Bind every partition checkpoint to the committed warehouse version represented by the restored data, and retain enough historical checkpoint evidence to reconstruct it. This metadata table alone is not an implemented atomic ingestion protocol. After restoring the table, identify that version's checkpoint and replay subsequent events.

The latest checkpoint in the live metadata store may be ahead of the restored table. Using it blindly would skip data that needs to be recovered.

[data-warehouse-diagram:warehouse-recovery-checkpoints]

### 8.3 Replay CDC events from Kafka

A typical architecture would look like this:

[data-warehouse-diagram:warehouse-recovery-kafka]

I would create a separate recovery consumer group rather than resetting the offsets of the existing production consumer group.

Benefits include:

- Production checkpoint preservation.
- Independent recovery monitoring.
- Controlled processing rate.
- Safe retries.
- Minimal impact on unrelated consumers.

### 8.4 Handle inserts, updates, and deletes

Assume the recovered table contains:

| transaction_id | amount | status    | source_version |
| -------------- | ------ | --------- | -------------- |
| 101            | 500    | PENDING   | 100            |
| 102            | 750    | COMPLETED | 101            |
| 103            | 900    | PENDING   | 102            |

The missing CDC events are:

| transaction_id | Operation | amount | status    | source_version |
| -------------- | --------- | ------ | --------- | -------------- |
| 101            | UPDATE    | 500    | COMPLETED | 103            |
| 102            | DELETE    | —      | —         | 104            |
| 104            | INSERT    | 1200   | COMPLETED | 105            |

Expected recovered state:

| transaction_id | amount | status    | source_version |
| -------------- | ------ | --------- | -------------- |
| 101            | 500    | COMPLETED | 103            |
| 103            | 900    | PENDING   | 102            |
| 104            | 1200   | COMPLETED | 105            |

The recovery process must apply all three operation types. Simply appending missing records would introduce incorrect results.

[data-warehouse-diagram:warehouse-recovery-replay]

### 8.5 Make CDC replay idempotent

During recovery, jobs can fail and restart multiple times.

Therefore, I would use a source version or sequence number to prevent older events from overwriting newer state.

First, deduplicate incoming events:

```sql
SELECT transaction_id,
       transaction_date, currency, customer_key, amount, tax_amount, net_amount, status,
       operation, source_version
FROM recovery.cdc_events
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY transaction_id
    ORDER BY source_version DESC
) = 1;
```

The repaired example carries the complete illustrative payload used by subsequent validation: transaction date, currency, customer key, amount, tax, net amount and status. Map the actual approved table contract rather than inserting NULLs for fields absent from an event. Normalize status to the agreed uppercase domain. Require non-NULL unique entity keys and comparable versions, validate INSERT/UPDATE/DELETE operations, remove exact repeats and reject conflicting payloads at an equal version before ranking. Commit positions may need an intra-transaction sequence. The example assumes full row after-images and a reliable, uniquely ordered version for each key.

For partial updates, event-by-event application or reconstruction of the complete row may be necessary.

An illustrative Snowflake/BigQuery-style merge using logical deletion:

```sql
MERGE INTO recovery.fact_transactions_restored t
USING recovery.cdc_latest_events s
ON t.transaction_id = s.transaction_id
WHEN MATCHED AND s.source_version > t.source_version THEN
    UPDATE SET
        transaction_date = CASE WHEN s.operation = 'DELETE' THEN t.transaction_date ELSE s.transaction_date END,
        currency = CASE WHEN s.operation = 'DELETE' THEN t.currency ELSE s.currency END,
        customer_key = CASE WHEN s.operation = 'DELETE' THEN t.customer_key ELSE s.customer_key END,
        amount = CASE WHEN s.operation = 'DELETE' THEN t.amount ELSE s.amount END,
        tax_amount = CASE WHEN s.operation = 'DELETE' THEN t.tax_amount ELSE s.tax_amount END,
        net_amount = CASE WHEN s.operation = 'DELETE' THEN t.net_amount ELSE s.net_amount END,
        status = CASE WHEN s.operation = 'DELETE' THEN t.status ELSE s.status END,
        source_version = s.source_version,
        is_deleted = CASE WHEN s.operation = 'DELETE' THEN TRUE ELSE FALSE END
WHEN NOT MATCHED THEN
    INSERT (transaction_id, transaction_date, currency, customer_key, amount, tax_amount, net_amount, status, source_version, is_deleted)
    VALUES (s.transaction_id, s.transaction_date, s.currency, s.customer_key, s.amount, s.tax_amount, s.net_amount, s.status,
            s.source_version, CASE WHEN s.operation = 'DELETE' THEN TRUE ELSE FALSE END);
```

The consumer-facing interface filters deleted records.

```sql
SELECT *
FROM recovery.fact_transactions_restored
WHERE is_deleted = FALSE;
```

Why retain deletion markers?

Suppose version 105 deletes a record, but a delayed version 103 insert arrives afterward.

If version 105 physically removed the row and its version information, the older insert could recreate the deleted record.

The revised update preserves the existing payload on DELETE and advances deletion/version evidence, while a newer complete INSERT/UPDATE replaces all agreed payload fields. An unmatched delete still needs a version-bearing tombstone with an appropriately nullable deleted payload, or a separate ledger. Restore/validate version metadata, reject NULL versions, enforce target-key uniqueness, and coordinate overlapping writers through a proven atomic commit/retry protocol. Active-only quality checks do not replace separate validation of tombstone keys, versions and deletion flags. Maintaining a tombstone or a separate per-key version ledger prevents this problem.

[data-warehouse-diagram:warehouse-recovery-tombstones]

For Redshift, I would adapt the implementation using staging tables, version-filtered updates, inserts, and deletes within an appropriate transaction because its `MERGE` syntax differs.

### 8.6 Estimate CDC catch-up time

[data-warehouse-diagram:warehouse-recovery-catchup]

In this separate scenario, 120 minutes at 100,000 arrivals/minute produces twelve million backlog events. Replay at 500,000/minute while arrivals remain 100,000/minute removes 400,000/minute, requiring thirty minutes. This is not the fifteen-minute replay assumption in the main incident timeline.

The underlying formula is:

**Catch-up time = backlog events / (replay application rate − ongoing arrival rate).**

For example:

- Backlog: 12 million events.
- Incoming rate: 100,000 events/minute.
- Replay capacity: 500,000 events/minute.
- Effective backlog reduction: 400,000 events/minute.
- Estimated catch-up time: 30 minutes.

Actual recovery time will additionally include validation, retries, transaction overhead, and cutover time.

### 8.7 What if Kafka retention has expired?

I would investigate alternative recovery sources in the following order.

| Priority | Recovery source              | Approach                                   |
| -------- | ---------------------------- | ------------------------------------------ |
| 1        | Source transaction logs      | Replay missing WAL, binlog or redo changes |
| 2        | Raw CDC archive              | Reprocess archived events from S3 or GCS   |
| 3        | Raw data lake                | Reconstruct from retained historical data  |
| 4        | Source incremental extract   | Extract records modified after the backup  |
| 5        | Source snapshot              | Rebuild current state                      |
| 6        | Upstream database backup     | Recover missing historical information     |
| 7        | Business transaction archive | Reconstruct from independent records       |

An important limitation is that an incremental query using `updated_at` generally does not detect physically deleted source records.

Recovering those deletions requires transaction logs, audit tables, tombstones, or source-to-target reconciliation.

[data-warehouse-diagram:warehouse-recovery-alternatives]

### 8.8 What if the deleted table is derived?

If the deleted table is an aggregated fact table rather than a direct source replica, I may not need a warehouse backup.

For example:

[data-warehouse-diagram:warehouse-recovery-rebuild]

If the daily revenue table is deleted, I can potentially rebuild it from the retained raw or clean data.

However, I must preserve:

- Historical transformation logic.
- Exchange rates.
- SCD Type 2 dimension versions.
- Historical business rules.
- Deduplication logic.
- Input data versions.

Rebuilding historical data with today's business rules may produce different financial results.

## 9. How would you validate the recovered data?

Restoration success does not mean data correctness.

A table can have the expected record count while containing incorrect amounts, duplicate records, missing deletes, or inconsistent historical relationships.

I would perform validation at multiple levels.

[data-warehouse-diagram:warehouse-recovery-validation]

### 9.1 Structural validation

Compare the recovered schema against the expected production schema.

```sql
SELECT
    column_name,
    data_type,
    is_nullable,
    ordinal_position
FROM information_schema.columns
WHERE LOWER(table_schema) = 'recovery'
  AND LOWER(table_name) = 'fact_transactions_restored'
ORDER BY ordinal_position;
```

I would verify:

| Validation        | Example                                   |
| ----------------- | ----------------------------------------- |
| Column names      | `transaction_id` exists                   |
| Data types        | Amount uses expected decimal precision    |
| Nullability       | Mandatory fields are not nullable         |
| Constraints       | Expected primary and foreign keys         |
| Physical design   | Distribution, partitioning and clustering |
| Security          | Grants, policies and masking              |
| Business metadata | Descriptions and ownership                |

The repaired generic metadata query looks up fact_transactions_restored, matching the recovered name. Qualify Information Schema and identifier casing for the chosen engine; BigQuery needs the appropriate dataset-level COLUMNS view. The validation SQL is a logical example against a complete recovery scope. For a target requiring partition filters, supply explicit approved bounds covering the entire intended population, with separate checks for NULL/out-of-range dates. For tenant-scoped identities, include the full tenant/entity grain. Where keys are informational rather than enforced, explicitly validate the underlying data.

### 9.2 Record count validation

```sql
SELECT COUNT(*) AS total_records
FROM recovery.fact_transactions_restored
WHERE is_deleted = FALSE;
```

For large tables, I would reconcile counts by partition or business date.

```sql
SELECT
    transaction_date,
    COUNT(*) AS record_count
FROM recovery.fact_transactions_restored
WHERE is_deleted = FALSE
GROUP BY transaction_date
ORDER BY transaction_date;
```

Example:

| Date   | Expected count | Recovered count | Status |
| ------ | -------------- | --------------- | ------ |
| Dec 10 | 1,000,000      | 1,000,000       | Pass   |
| Dec 11 | 1,200,000      | 1,200,000       | Pass   |
| Dec 12 | 1,150,000      | 1,150,000       | Pass   |
| Dec 13 | 750,000        | 749,850         | Fail   |

The discrepancy of 150 records must be investigated before publication.

[data-warehouse-diagram:warehouse-recovery-counts]

### 9.3 Financial reconciliation

For financial tables, record counts are insufficient.

```sql
SELECT transaction_date, currency,
       COUNT(*) AS transaction_count,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
       CASE WHEN COUNT(*) = COUNT(tax_amount) THEN SUM(tax_amount) END AS total_tax,
       CASE WHEN COUNT(*) = COUNT(net_amount) THEN SUM(net_amount) END AS net_amount,
       COUNT(*) - COUNT(amount) AS missing_amount_rows,
       COUNT(*) - COUNT(tax_amount) AS missing_tax_rows,
       COUNT(*) - COUNT(net_amount) AS missing_net_rows
FROM recovery.fact_transactions_restored
WHERE is_deleted = FALSE
GROUP BY transaction_date, currency;
```

Example reconciliation:

| Metric            | Expected  | Recovered |
| ----------------- | --------- | --------- |
| Transaction count | 1,000,000 | 1,000,000 |
| Gross revenue     | ₹50 crore | ₹50 crore |
| Refund amount     | ₹2 crore  | ₹2 crore  |
| Net revenue       | ₹48 crore | ₹48 crore |

The repaired aggregates retain currency in the grain and expose missing amount, tax and net values; an incomplete component returns NULL instead of a misleading partial financial total. Treat tax or adjustments as zero only when upstream business rules positively establish zero. Include legal entity/tenant scope and required rounding in the actual contract. I would compare against authoritative source systems, financial control reports, or independently captured ingestion metrics.

The comparison must use the same logical source checkpoint. Comparing a recovered 10:55 AM snapshot with a source database that has received additional changes at 11:30 AM would produce misleading differences.

[data-warehouse-diagram:warehouse-recovery-financial]

### 9.4 Duplicate detection

```sql
SELECT
    transaction_id,
    COUNT(*) AS occurrences
FROM recovery.fact_transactions_restored
WHERE is_deleted = FALSE
GROUP BY transaction_id
HAVING COUNT(*) > 1;
```

The expected result is zero rows for a table whose grain is one row per transaction.

For tables with composite business keys, I would validate the complete grain.

### 9.5 Null and domain validation

```sql
SELECT
    COUNT(*) AS total_records,
    COUNT(*) - COUNT(transaction_date) AS null_transaction_dates,
    COUNT(*) - COUNT(currency) AS null_currencies,
    COUNT(*) - COUNT(customer_key) AS null_customer_keys,
    COUNT(*) - COUNT(tax_amount) AS null_tax_amounts,
    COUNT(*) - COUNT(net_amount) AS null_net_amounts,
    COUNT(*) - COUNT(source_version) AS null_live_versions,

    SUM(
        CASE WHEN transaction_id IS NULL
             THEN 1 ELSE 0 END
    ) AS null_transaction_ids,

    SUM(
        CASE WHEN amount IS NULL
             THEN 1 ELSE 0 END
    ) AS null_amounts,

    SUM(
        CASE WHEN status NOT IN (
            'PENDING',
            'COMPLETED',
            'FAILED',
            'REFUNDED'
        ) OR status IS NULL
        THEN 1 ELSE 0 END
    ) AS invalid_statuses

FROM recovery.fact_transactions_restored
WHERE is_deleted = FALSE;
```

### 9.6 Referential integrity validation

```sql
SELECT COUNT(*) AS orphan_records
FROM recovery.fact_transactions_restored f
LEFT JOIN sales.dim_customer d
    ON f.customer_key = d.customer_key
WHERE d.customer_key IS NULL
  AND f.is_deleted = FALSE;
```

For historical facts, I would also ensure that the dimension surrogate keys correspond to the correct historical dimension versions.

An orphaned or incorrectly linked customer record can cause incorrect financial attribution even if transaction amounts are accurate.

### 9.7 Record-level reconciliation

For critical discrepancies, I would perform a full outer join between an independently prepared expected dataset and the recovered table.

```sql
SELECT
    COALESCE(
        s.transaction_id,
        t.transaction_id
    ) AS transaction_id,

    s.amount AS expected_amount,
    t.amount AS recovered_amount,

    CASE
        WHEN s.transaction_id IS NULL
            THEN 'EXTRA_IN_TARGET'

        WHEN t.transaction_id IS NULL
            THEN 'MISSING_IN_TARGET'

        WHEN s.amount <> t.amount
          OR (s.amount IS NULL AND t.amount IS NOT NULL)
          OR (s.amount IS NOT NULL AND t.amount IS NULL)
            THEN 'AMOUNT_MISMATCH'

        ELSE 'AMOUNT_MATCHED'
    END AS reconciliation_status

FROM recovery.expected_transactions s

FULL OUTER JOIN recovery.actual_transactions t
    ON s.transaction_id = t.transaction_id;
```

Both inputs should represent active records at the same recovery checkpoint, with validated non-NULL unique keys. This example checks amount only: AMOUNT_MATCHED does not certify status, currency, dates, tax, net amount, customer attribution or source version. Compare all required fields or valid canonical full-row fingerprints before certifying record-level equivalence.

[data-warehouse-diagram:warehouse-recovery-row-comparison]

For billion-row tables, a complete full outer join may be expensive. I would first use partition-level counts, aggregates, and deterministic checksums, then perform record-level comparisons on mismatched partitions.

Checksums require canonical handling of nulls, timestamps, decimals, and column ordering across systems.

### 9.8 CDC completeness validation

I would verify:

- Expected source offset ranges have been consumed.
- No unprocessed gaps remain.
- Failed records have been resolved.
- Dead-letter queues are reconciled.
- Delete events have been applied.
- Per-key versions have not regressed.
- The final warehouse checkpoint agrees with the planned source checkpoint.
- No duplicate CDC processing has changed the business result.

### 9.9 Downstream business validation

Before reopening production access, I would execute representative consumer queries:

```sql
SELECT transaction_date, currency,
       CASE WHEN COUNT(*) = COUNT(net_amount) THEN SUM(net_amount) END AS daily_revenue,
       COUNT(*) AS transaction_count,
       COUNT(*) - COUNT(net_amount) AS missing_net_rows
FROM sales.fact_transactions
WHERE is_deleted = FALSE
GROUP BY transaction_date, currency
ORDER BY transaction_date DESC, currency;
```

I would verify that financial reports, executive dashboards, operational dashboards, data APIs, and dependent transformations return expected results.

### 9.10 Production recovery approval checklist

[data-warehouse-diagram:warehouse-recovery-readiness]

The twelve prerequisites are: restored historical data; verified schema/physical design; reconciled counts; reconciled financial totals; unique keys; valid references; applied CDC through the final checkpoint; valid deletes/tombstones; restored permissions/policies; tested consumers; a rollback procedure; and authorized data-owner/incident-command acceptance. The pasted unchecked widget does not represent completed approval.

## 10. How would you notify affected consumers?

Communication is an essential part of production incident management.

A technical team might restore a table successfully while business users continue relying on stale or incomplete reports.

### 10.1 Identify affected stakeholders

| Stakeholder            | Responsibility                                |
| ---------------------- | --------------------------------------------- |
| Data engineering       | Technical recovery                            |
| Platform engineering   | Infrastructure support                        |
| Incident commander     | Incident coordination                         |
| Data product owner     | Business impact assessment                    |
| BI and analytics teams | Dashboard validation                          |
| Finance team           | Financial reconciliation                      |
| Application teams      | API and application validation                |
| Security team          | Investigate unauthorized destructive activity |
| Leadership             | Business risk and escalation                  |

### 10.2 Initial incident notification

I would send an initial notification as soon as the scope is reasonably understood.

**Example:**

> **P1 Incident – Production Transaction Warehouse Table Unavailable**
>
> At 10:15 AM, the production `fact_transactions` table was accidentally deleted.
>
> Transaction reporting dashboards and dependent financial pipelines are currently impacted. Upstream transaction processing and CDC capture remain operational.
>
> Affected warehouse pipelines have been paused to prevent further inconsistencies. Table restoration and incremental data recovery are in progress.
>
> Please avoid using affected reports for financial decision-making until recovery and validation are complete.
>
> The next incident update will be provided in 30 minutes by the incident management team.

I would communicate an estimated restoration time only when there is sufficient evidence to support it.

### 10.3 Maintain regular incident updates

Example incident communication timeline:

| Time              | Communication                  |
| ----------------- | ------------------------------ |
| 10:20 AM          | Initial incident declaration   |
| 10:30 AM          | Impact assessment completed    |
| 10:45 AM          | Historical table restored      |
| 10:55 AM          | CDC replay progressing         |
| 11:10 AM          | Data reconciliation completed  |
| 11:20 AM          | Incident resolved notification |
| Next business day | Root cause analysis            |

These times are illustrative. Actual communication cadence should depend on incident severity and organizational SLA.

[data-warehouse-diagram:warehouse-recovery-communication]

### 10.4 Notify consumers after recovery

The final notification should include:

- Incident start and resolution time.
- Affected data products.
- Recovered data freshness.
- Whether any data was permanently lost.
- Validation results.
- Whether consumers need to rerun reports.
- Any remaining limitations.

**Example:**

> **Resolved – Production Transaction Warehouse Incident**
>
> The transaction fact table has been restored, and missing CDC events have been successfully replayed.
>
> Record-level reconciliation, financial totals, and downstream dashboard validations have passed.
>
> Production reporting has resumed. No permanent data loss was identified for the validated recovery window.
>
> Reports generated during the incident window should be refreshed before use.
>
> A root cause analysis will document the corrective and preventive actions.

### 10.5 Prevent silent downstream corruption

I would also identify reports, extracts, aggregates, and model inputs produced during the incident.

For example, a dashboard might have cached an incomplete result, or a downstream ETL pipeline might have interpreted missing records as zero transactions.

Even after the primary table is restored, those downstream outputs may remain incorrect.

I would invalidate affected caches, rebuild impacted aggregates, and rerun affected downstream jobs.

[data-warehouse-diagram:warehouse-recovery-downstream]

## 11. What preventive controls would you introduce?

The best disaster recovery strategy combines prevention, detection, recovery, and continuous testing.

[data-warehouse-diagram:warehouse-recovery-controls]

### 11.1 Implement least-privilege access

Developers, analysts, and routine ingestion jobs should not have unrestricted destructive permissions on critical production tables.

I would design roles such as:

| Role                      | SELECT      | INSERT      | UPDATE      | DELETE      | DROP       |
| ------------------------- | ----------- | ----------- | ----------- | ----------- | ---------- |
| BI reader                 | Yes         | No          | No          | No          | No         |
| ETL service               | Yes         | Yes         | As required | As required | No         |
| Data engineer             | Yes         | Restricted  | Restricted  | Restricted  | No         |
| Deployment role           | As required | As required | As required | Approved    | Controlled |
| Break-glass administrator | Yes         | Yes         | Yes         | Yes         | Yes        |

This is a logical permission model. Its implementation differs across platforms.

In Snowflake, for example, controlling the `OWNERSHIP` privilege is particularly important. In BigQuery, I would avoid unnecessarily broad IAM roles that include table deletion permissions.

The break-glass administrator role should require controlled activation, auditing, and approval.

### 11.2 Introduce approval workflows for destructive DDL

The following operations should be subject to additional scrutiny in production:

[data-warehouse-diagram:warehouse-recovery-destructive-operations]

I would implement SQL parsing and deployment policy checks in CI/CD.

[data-warehouse-diagram:warehouse-recovery-ddl-policy]

I would use an SQL parser such as SQLGlot to inspect the SQL abstract syntax tree rather than relying exclusively on regular expressions.

However, CI/CD validation is not sufficient by itself. Direct console access, API-based deletion, stored procedures, dynamic SQL, and automated lifecycle operations must also be controlled through permissions and auditing.

### 11.3 Create backups before risky deployments

Before a major schema migration or destructive transformation, I would create a recoverable historical version.

| Platform  | Pre-deployment protection                          |
| --------- | -------------------------------------------------- |
| Redshift  | Manual snapshot                                    |
| Snowflake | Zero-copy clone                                    |
| BigQuery  | Table snapshot                                     |
| Data lake | Retained table snapshot or versioned object backup |

Snowflake example:

```sql
CREATE TABLE BACKUP.SALES.FACT_TRANSACTIONS_PRE_DEPLOY
CLONE PROD.SALES.FACT_TRANSACTIONS;
```

BigQuery example:

```sql
CREATE SNAPSHOT TABLE
    `backup.sales.fact_transactions_pre_deploy`
CLONE
    `production.sales.fact_transactions`;
```

For critical tables, I would protect the backup environment using separate roles, accounts, or projects wherever appropriate.

A backup that can be deleted by the same unrestricted production principal offers limited protection against administrative mistakes.

[data-warehouse-diagram:warehouse-recovery-prebackup]

### 11.4 Configure retention according to table criticality

Not all warehouse tables require the same retention policy.

Example policy:

| Data classification             | Backup retention | RPO        | RTO        |
| ------------------------------- | ---------------- | ---------- | ---------- |
| Tier 0: Financial transactions  | 90 days          | 5 minutes  | 30 minutes |
| Tier 1: Business-critical facts | 30 days          | 15 minutes | 1 hour     |
| Tier 2: Analytical aggregates   | 7 days           | 1 hour     | 4 hours    |
| Tier 3: Rebuildable staging     | Minimal          | 24 hours   | 24 hours   |

These are illustrative design targets, not guarantees from the warehouse platforms.

A five-minute RPO cannot be achieved by daily snapshots alone. It may require continuous CDC capture, durable event archives, and frequent checkpoints.

For retention longer than a platform's native historical recovery period, I would maintain independent backups or snapshots.

[data-warehouse-diagram:warehouse-recovery-retention]

### 11.5 Maintain immutable raw data

I would design pipelines such that the warehouse is not the only copy of critical business data.

[data-warehouse-diagram:warehouse-recovery-raw-archive]

Alternative warehouse destinations can be reconstructed from independently retained source data where complete histories and supported formats exist.

Benefits:

- Warehouse tables can be reconstructed.
- Historical changes can be replayed.
- Recovery is less dependent on native warehouse retention.
- Data can be migrated between platforms.
- Historical transformations can be reproduced.

Where required, I would use object versioning, retention locks, and restricted backup deletion privileges.

Raw-data retention must also comply with privacy, data residency, and regulatory deletion requirements.

### 11.6 Configure real-time deletion alerts

I would monitor destructive operations across all three platforms.

| Platform  | Monitoring mechanism                                                            |
| --------- | ------------------------------------------------------------------------------- |
| Redshift  | Database audit logging, CloudWatch Logs, CloudTrail for relevant API operations |
| Snowflake | Query History and audit monitoring                                              |
| BigQuery  | Cloud Audit Logs, Cloud Logging and job metadata                                |

Example alert (illustrative custom configuration; not a deployed monitor or a known vendor schema):

```yaml
alert:
  name: critical_production_table_deleted
  severity: P1

  conditions:
    environment: production
    table_classification: tier_0
    operation:
      - DROP_TABLE
      - TRUNCATE_TABLE
      - DROP_SCHEMA
      - TABLE_DELETE_API

  actions:
    - notify_data_oncall
    - create_incident
    - preserve_audit_logs
    - trigger_impact_analysis
```

Monitoring must cover both SQL-based deletion and API-based operations.

For immediate response, I would not rely solely on audit views that have significant reporting latency.

[data-warehouse-diagram:warehouse-recovery-alerts]

### 11.7 Introduce pre-execution and post-execution data quality checks

Every critical pipeline should validate the existence and expected state of its target.

```sql
SELECT COUNT(*)
FROM information_schema.tables
WHERE LOWER(table_schema) = 'sales'
  AND LOWER(table_name) = 'fact_transactions';
```

If the table is unexpectedly absent, the pipeline should fail safely and alert the on-call engineer.

It should not automatically create an empty production table and continue processing.

For example, automatically recreating a deleted table could cause reporting systems to publish only the most recent day's data as if it represented the entire transaction history.

[data-warehouse-diagram:warehouse-recovery-existence]

### 11.8 Maintain a metadata backup

Data recovery alone is insufficient.

I would version-control:

- Table DDL.
- Schema definitions.
- Grants and ownership.
- Row-level security policies.
- Column masking.
- Materialized view definitions.
- Partitioning, clustering and distribution settings.
- Airflow DAGs.
- Transformation SQL.
- Data contracts.
- Lineage information.

A Git repository or infrastructure-as-code system should serve as a reproducible source of expected configuration.

### 11.9 Conduct disaster recovery drills

I would periodically simulate:

- Accidental table deletion.
- Accidental truncation.
- Large-scale incorrect updates.
- Missing CDC history.
- Expired Time Travel retention.
- Corrupted backups.
- Deletion of multiple dependent tables.
- Regional infrastructure failure.

Example recovery drill results:

| Test                       | Target RTO | Actual RTO | Result |
| -------------------------- | ---------- | ---------- | ------ |
| Snowflake undrop           | 10 min     | 3 min      | Pass   |
| BigQuery table recovery    | 30 min     | 18 min     | Pass   |
| Redshift snapshot recovery | 60 min     | 75 min     | Fail   |
| CDC replay                 | 30 min     | 22 min     | Pass   |

[data-warehouse-diagram:warehouse-recovery-drills]

The purpose is to measure actual recovery capability instead of assuming that backups will satisfy business requirements.

## 12. How would you measure RPO and RTO?

### 12.1 Recovery Point Objective (RPO)

RPO represents the maximum acceptable amount of data loss measured in time.

Suppose:

- Last recoverable state: 09:00 AM.
- Failure occurred: 10:15 AM.

Without CDC recovery, the potential data loss is 75 minutes.

If all missing committed source changes are subsequently recovered, the effective data loss can be reduced to zero for the validated recovery scope.

[data-warehouse-diagram:warehouse-recovery-rpo]

### 12.2 Recovery Time Objective (RTO)

RTO represents the maximum acceptable duration of service unavailability.

Suppose:

| Recovery activity       | Duration       |
| ----------------------- | -------------- |
| Incident detection      | 5 minutes      |
| Impact assessment       | 5 minutes      |
| Snapshot restoration    | 20 minutes     |
| CDC replay              | 15 minutes     |
| Data validation         | 10 minutes     |
| Production cutover      | 5 minutes      |
| **Total recovery time** | **60 minutes** |

[data-warehouse-diagram:warehouse-recovery-rto]

If the business RTO is 30 minutes, this recovery strategy fails the requirement even if no data is permanently lost.

I would then investigate faster native recovery mechanisms, more frequent snapshots, pre-provisioned recovery capacity, parallel CDC replay, and automated reconciliation.

## 13. Production challenges and design trade-offs

| Challenge                       | Recommended approach                          | Trade-off                           |
| ------------------------------- | --------------------------------------------- | ----------------------------------- |
| Very large tables               | Native historical recovery                    | Limited by retention                |
| Old backup                      | CDC replay                                    | Additional processing time          |
| Expired CDC events              | Raw data or source reconstruction             | Higher processing cost              |
| Concurrent incoming updates     | Isolated recovery and checkpoint coordination | Additional orchestration            |
| Strict RTO                      | Dedicated recovery compute                    | Higher infrastructure cost          |
| Strict RPO                      | Frequent checkpoints and durable CDC          | Higher storage and operational cost |
| Sensitive information           | Restricted recovery schemas                   | Additional governance               |
| Historical data dependencies    | Consistent historical dimension versions      | More complex reconciliation         |
| Long-term protection            | Independent immutable backups                 | Additional storage cost             |
| Immediate consumer availability | Stable views and controlled cutover           | Additional abstraction layer        |

### 13.1 Recovery strategy decision tree

[data-warehouse-diagram:warehouse-recovery-decision]

If no native recovery, backup, historical raw data, or authoritative source history is available, complete recovery may be impossible. I would explicitly quantify unrecoverable data and escalate the business impact rather than claiming successful recovery.

## 14. Platform-specific preventive configuration

| Control                     | Redshift                      | Snowflake                              | BigQuery              |
| --------------------------- | ----------------------------- | -------------------------------------- | --------------------- |
| Historical protection       | Automated snapshots           | Time Travel retention                  | Dataset Time Travel   |
| Long-term recovery          | Manual snapshots / AWS Backup | Independent backups or retained clones | Table snapshots       |
| Deployment protection       | Pre-deployment snapshot       | Zero-copy clone                        | Table snapshot        |
| DDL authorization           | Database roles and ownership  | RBAC and ownership                     | IAM permissions       |
| Deletion monitoring         | Audit logs                    | Query History                          | Cloud Audit Logs      |
| Recovery workload isolation | Separate cluster or WLM       | Dedicated warehouse                    | Dedicated reservation |
| Independent raw archive     | S3                            | External object storage                | GCS                   |
| Metadata recovery           | Git / IaC                     | Git / IaC                              | Git / IaC             |

Example Snowflake retention configuration for an eligible permanent table:

```sql
ALTER TABLE PROD.SALES.FACT_TRANSACTIONS
SET DATA_RETENTION_TIME_IN_DAYS = 30;
```

Example BigQuery dataset retention configuration:

```sql
ALTER SCHEMA `production.sales`
SET OPTIONS (
    max_time_travel_hours = 168
);
```

These settings must be configured before an incident. Increasing retention afterward cannot bring back historical data that has already been permanently purged.

## 15. Root cause analysis (RCA)

After recovery, I would conduct a blameless post-incident review focused on the failure of technical and procedural controls.

Example:

| RCA field           | Finding                                                   |
| ------------------- | --------------------------------------------------------- |
| Incident            | Accidental production table deletion                      |
| Severity            | P1                                                        |
| Root cause          | Destructive SQL executed in production instead of staging |
| Contributing factor | Excessive production permissions                          |
| Detection mechanism | Downstream pipeline failure                               |
| Detection time      | 5 minutes                                                 |
| Recovery mechanism  | Native backup and CDC replay                              |
| Downtime            | 60 minutes                                                |
| Permanent data loss | None identified after reconciliation                      |
| Preventive action 1 | Remove destructive privileges from developer roles        |
| Preventive action 2 | Introduce CI/CD destructive DDL validation                |
| Preventive action 3 | Configure immediate deletion alerts                       |
| Preventive action 4 | Require pre-deployment backups                            |
| Preventive action 5 | Conduct quarterly recovery drills                         |

Every corrective action should have an owner, a target completion date, and a measurable acceptance criterion.

The RCA should not conclude merely that someone executed the wrong command. It should explain why that command was permitted, why preventive controls failed, and why detection and recovery took as long as they did.

[data-warehouse-diagram:warehouse-recovery-rca]

## 16. Interview-ready answer

> If a critical production warehouse table were accidentally deleted, I would first declare an incident, identify the exact deletion time and affected dependencies, and pause impacted warehouse writers while preserving upstream CDC capture.
>
> My recovery mechanism would depend on the warehouse platform. In Redshift, I would perform a selective table restoration from a snapshot or Serverless recovery point. In Snowflake, I would use UNDROP TABLE or historical cloning through Time Travel. In BigQuery, I would recover the deleted table using a timestamp-based table copy or an independently retained table snapshot.
>
> I would avoid rolling back the entire warehouse because that could destroy valid changes in unrelated tables. Wherever practical, I would restore the affected table into an isolated recovery schema.
>
> Next, I would identify the source checkpoint represented by the recovered data and replay missing inserts, updates, and deletes from Kafka, CDC logs, or archived raw data. The replay would be idempotent and version-aware to prevent duplicates and older updates from overwriting newer records.
>
> Before production cutover, I would validate the recovered schema, record counts, financial aggregates, referential integrity, source checkpoints, access policies, and downstream business queries.
>
> I would coordinate with affected consumers, communicate data freshness and recovery status, and invalidate or rebuild any downstream outputs generated during the incident.
>
> Finally, I would introduce least-privilege access, destructive DDL approval workflows, automated backups, immutable raw data retention, real-time deletion alerts, and regular disaster recovery drills.
>
> My ultimate objective would be to restore a consistent and trustworthy business state within the defined RPO and RTO, without introducing additional data loss or disrupting unrelated production workloads.

**Key interview takeaway:** A successful recovery is not merely getting the deleted table back. It is restoring the correct data, recovering every required subsequent change, validating business correctness, re-establishing security, and safely returning downstream consumers to operation.

The commands and incident metrics above are illustrative. In a real production environment, I would verify the configured retention, warehouse edition, available backups, table dependencies, and recovery permissions before executing the relevant recovery procedure.

### Official references

- [Redshift selective table restoration and restrictions](https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-snapshot-restore-table-from-snapshot.html)
- [Redshift supported ALTER TABLE syntax](https://docs.aws.amazon.com/redshift/latest/dg/r_ALTER_TABLE.html)
- [Serverless table restore from a snapshot or recovery point](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-table-restore.html)
- [Snowflake UNDROP restrictions](https://docs.snowflake.com/en/sql-reference/sql/undrop-table)
- [BigQuery restore of deleted tables](https://docs.cloud.google.com/bigquery/docs/restore-deleted-tables)
- [BigQuery historical retention and Fail-safe procedure](https://docs.cloud.google.com/bigquery/docs/time-travel)

No cloud restoration, replay, permission change, incident notification or production cutover has been performed. Examples document a recovery design and require native-platform validation, compatible configuration and actual operational evidence.
