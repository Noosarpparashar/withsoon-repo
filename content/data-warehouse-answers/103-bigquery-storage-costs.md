# How does BigQuery manage storage costs?

BigQuery separates **storage from compute**, which means that storing data and processing data are billed independently. Unlike traditional data warehouses, you do not need to provision database servers, allocate disks, or resize storage clusters as your data volume increases.

BigQuery automatically manages storage allocation, columnar compression, replication, data organization, and historical data versions.

From a storage cost perspective, BigQuery provides six major mechanisms:

- Logical and physical storage billing models.
- Active and long-term storage pricing.
- Automatic columnar compression.
- Storage-efficient table snapshots and clones.
- Table and partition expiration policies.
- Storage monitoring and usage-based billing.

Understanding these mechanisms becomes particularly important when managing enterprise data warehouses containing hundreds of terabytes or petabytes of data.

## 1. How does BigQuery storage billing work?

BigQuery stores native table data using its distributed storage infrastructure, Colossus, and its optimized columnar storage format, Capacitor.

The underlying storage architecture remains the same regardless of which billing model you choose.

BigQuery storage charges depend primarily on:

| Factor                   | Impact on storage cost                 |
| ------------------------ | -------------------------------------- |
| Data volume              | More stored bytes increase cost        |
| Billing model            | Logical or physical bytes              |
| Compression ratio        | Determines physical storage savings    |
| Last modification time   | Determines active or long-term pricing |
| Historical data versions | Can increase physical storage charges  |
| Retention period         | Determines how long data is stored     |
| Dataset location         | Determines applicable regional pricing |
| Snapshots and clones     | Can introduce additional retained data |

[data-warehouse-diagram:bq-cost-overview]

Storage usage is measured over time rather than simply taking the size of the warehouse at the end of the month.

Storage billing is independent of whether you use on-demand query pricing or capacity-based compute pricing. [Storage overview](https://docs.cloud.google.com/bigquery/docs/storage_overview) explains the dataset-level choice and its operational constraints.

## 2. What is the difference between logical and physical storage billing?

BigQuery supports two storage billing models, configurable at the **dataset level**.

### 2.1. Logical storage billing

Logical storage billing charges based on the uncompressed size of the data, calculated using BigQuery's data type size rules.

Even though BigQuery internally compresses the data, the storage bill is based on its logical representation.

For example:

| Data type  | Logical size                 |
| ---------- | ---------------------------- |
| BOOL       | 1 byte                       |
| INT64      | 8 bytes                      |
| FLOAT64    | 8 bytes                      |
| DATE       | 8 bytes                      |
| TIMESTAMP  | 8 bytes                      |
| NUMERIC    | 16 bytes                     |
| BIGNUMERIC | 32 bytes                     |
| STRING     | 2 bytes + UTF-8 encoded size |
| BYTES      | 2 bytes + value size         |
| NULL       | 0 bytes                      |

Consider a transaction table:

```sql
CREATE TABLE finance.transactions (
    transaction_id INT64,
    customer_id INT64,
    amount NUMERIC,
    transaction_timestamp TIMESTAMP,
    status STRING
);
```

Assume that the average status value occupies 10 UTF-8 bytes.

| Column                | Logical bytes per row |
| --------------------- | --------------------- |
| transaction_id        | 8                     |
| customer_id           | 8                     |
| amount                | 16                    |
| transaction_timestamp | 8                     |
| status                | 12                    |
| **Total**             | **52 bytes**          |

For one billion records:

**1,000,000,000 × 52 = 52 billion bytes**

The logical storage size is approximately 48.43 GiB.

Even if BigQuery compresses this data to 15 GiB, logical billing is still based on approximately 48.43 GiB.

**Advantages:**

- Predictable storage costs based on data volume and schema.
- Compression variability does not affect billing.
- Time travel and fail-safe storage are included in the storage rate.
- Suitable for workloads that frequently update or delete records.

### 2.2. Physical storage billing

Physical storage billing charges based on compressed storage consumption.

BigQuery's columnar storage engine compresses data using internal encoding and compression techniques.

Data that often compresses well includes repetitive categorical values, sequential identifiers, sparse columns, repeated timestamps, and similar values stored together.

Consider the following example.

[data-warehouse-diagram:bq-cost-compression]

Under physical billing, the current compressed data occupies 25 TiB. Additional historical storage consumption must also be considered.

### 2.3. Logical vs. physical pricing

The following are the published storage rates for Iowa (`us-central1`), expressed as approximate monthly rates using 730 hours per month, as checked on December 12, 2026.

| Storage category   | Price per GiB/month | Price per TiB/month |
| ------------------ | ------------------- | ------------------- |
| Active logical     | $0.023              | $23.552             |
| Long-term logical  | $0.016              | $16.384             |
| Active physical    | $0.040              | $40.960             |
| Long-term physical | $0.020              | $20.480             |

The [published pricing page](https://cloud.google.com/bigquery/pricing) lists hourly regional rates. The monthly rates here are rounded 730-hour equivalents; calculations use those stated rounded rates, constant volumes and no free allowance or discounts. Pricing varies by location. The dataset configuration examples use US, while the cost examples and dataset forecast use Iowa; run the forecast in the region actually being measured.

Notice that physical storage is more expensive **per billed GiB**, but fewer GiB may need to be billed because of compression.

### 2.4. Cost comparison example

Assume:

- Logical storage: 100 TiB.
- Physical storage: 25 TiB.
- All data is active.
- No additional historical storage overhead.

**Logical billing:**

**100 × 1024 × $0.023**

**=$2,355.20/month**

**Physical billing:**

**25 × 1024 × $0.040**

**=$1,024/month**

[data-warehouse-diagram:bq-cost-comparison]

Assumes unchanged storage volume, no historical storage overhead, and the stated Iowa reference rates.

### 2.5. What is the break-even compression ratio?

For active storage, ignoring historical data overhead:

**L × R_L=P × R_P**

Where:

- L = logical storage size.
- P = physical storage size.
- R_L = logical storage rate.
- R_P = physical storage rate.

Therefore:

**(L / P)=(0.040 / 0.023)=1.74**

For the example region, physical billing becomes cheaper for active data when the compression ratio exceeds approximately **1.74:1**, assuming no additional historical storage costs.

For long-term data:

**(0.020 / 0.016)=1.25**

| Compression ratio | Active logical cost (100 TiB) | Active physical cost | Cheaper model |
| ----------------- | ----------------------------- | -------------------- | ------------- |
| 1:1               | $2,355                        | $4,096               | Logical       |
| 1.5:1             | $2,355                        | $2,731               | Logical       |
| 2:1               | $2,355                        | $2,048               | Physical      |
| 3:1               | $2,355                        | $1,365               | Physical      |
| 4:1               | $2,355                        | $1,024               | Physical      |
| 5:1               | $2,355                        | $819                 | Physical      |

[data-warehouse-diagram:bq-cost-break-even]

These break-even ratios vary with regional pricing and historical data consumption. For all-active data, physical billing is cheaper only when (current compressed bytes + time travel bytes + fail-safe bytes) × physical rate is below logical bytes × logical rate. Compare dataset totals under the appropriate active/long-term mix.

### 2.6. Time travel and fail-safe storage

One of the most important differences between the billing models is how they account for historical data.

BigQuery retains previous versions of modified or deleted data to support recovery.

#### Data recovery lifecycle

[data-warehouse-diagram:bq-cost-recovery]

| Feature             | Logical billing           | Physical billing                      |
| ------------------- | ------------------------- | ------------------------------------- |
| Current table data  | Uncompressed bytes        | Compressed bytes                      |
| Time travel storage | Included                  | Additional active physical bytes      |
| Fail-safe storage   | Included                  | Additional active physical bytes      |
| Frequent updates    | More predictable          | Can increase historical storage costs |
| High compression    | No direct billing benefit | Significant potential savings         |

The [data retention guide](https://docs.cloud.google.com/bigquery/docs/time-travel) describes the default seven-day time-travel window, configurable from two to seven days, followed by a nonconfigurable seven-day fail-safe period. Fail-safe is an emergency table-recovery mechanism, not an ordinary historical-query window. Plan recovery completion before its deadline.

#### Example: Frequently modified CDC table

Consider a dataset with:

| Storage component          | Size    |
| -------------------------- | ------- |
| Logical data               | 100 TiB |
| Current compressed data    | 25 TiB  |
| Time travel data           | 30 TiB  |
| Fail-safe data             | 20 TiB  |
| Total physical consumption | 75 TiB  |

Assuming active rates:

Logical billing:

**100 × 1024 × 0.023=$2,355.20**

Physical billing:

**75 × 1024 × 0.040=$3,072**

[data-warehouse-diagram:bq-cost-mutation-overhead]

In this scenario, logical billing is cheaper despite the current data having a 4:1 compression ratio.

This is particularly relevant for CDC pipelines that execute frequent `MERGE`, `UPDATE`, and `DELETE` operations. Rewriting storage blocks can generate historical data considerably larger than the incoming change events.

### 2.7. How do you configure the storage billing model?

Physical billing can be configured when creating a dataset.

```sql
CREATE SCHEMA `my_project.analytics`
OPTIONS (
    location = 'US',
    storage_billing_model = 'PHYSICAL'
);
```

To modify an existing dataset:

```sql
ALTER SCHEMA `my_project.analytics`
SET OPTIONS (
    storage_billing_model = 'PHYSICAL'
);
```

To switch back:

```sql
ALTER SCHEMA `my_project.analytics`
SET OPTIONS (
    storage_billing_model = 'LOGICAL'
);
```

Important considerations:

- Logical billing is the standard default unless overridden by configuration.
- The billing model applies at dataset level, not individual table level.
- Billing model changes take 24 hours to become effective.
- You must wait 14 days before changing the model again.
- Changing the billing model does not reset existing long-term storage eligibility.

The opposite ALTER statements above illustrate alternative configurations, not an immediate switch-back sequence. Observe the documented waiting periods and confirm organization-level restrictions, including any legacy flat-rate commitments in the dataset region, before enrolling in physical billing.

### 2.8. When should you choose each model?

| Workload                         | Starting recommendation |
| -------------------------------- | ----------------------- |
| Append-only application logs     | Physical                |
| Historical transaction archive   | Physical                |
| IoT and clickstream events       | Physical                |
| Highly compressible fact tables  | Physical                |
| Frequently updated CDC tables    | Evaluate logical first  |
| Operational current-state tables | Evaluate logical first  |
| Poorly compressible data         | Logical                 |
| Frequent full-table replacements | Evaluate logical first  |

These are starting recommendations, not universal rules. The final decision should be based on observed compression, mutation patterns and recovery storage consumption.

## 3. What are active and long-term storage?

BigQuery classifies stored data into active and long-term categories based on the time since its last modification.

### 3.1. Active storage

A table or partition that has been written to or modified within the previous 90 days is billed at the active storage rate.

Examples include newly loaded transaction records, streaming events, recently updated customer records, and tables rebuilt by daily ETL jobs.

### 3.2. Long-term storage

When a table or partition remains unchanged for 90 consecutive days, it automatically qualifies for discounted storage pricing.

No manual migration or configuration is required.

[data-warehouse-diagram:bq-cost-long-term]

### 3.3. Does long-term storage affect query performance?

No. Long-term storage is a billing classification, not a separate cold-storage system.

| Characteristic                   | Active  | Long-term  |
| -------------------------------- | ------- | ---------- |
| Query performance                | Same    | Same       |
| Data availability                | Same    | Same       |
| Durability                       | Same    | Same       |
| SQL functionality                | Full    | Full       |
| Restore required before querying | No      | No         |
| Storage rate                     | Regular | Discounted |

Unlike archived objects in traditional cold-storage systems, long-term BigQuery data can be queried directly without a restoration process.

Querying long-term data does not return it to active storage. Normal query compute charges still apply.

Google applies the discounted pricing automatically and prorates charges when data crosses the 90-day threshold during a billing cycle.

### 3.4. How does partitioning improve long-term storage savings?

BigQuery evaluates long-term eligibility independently for each partition of a partitioned table.

Consider a transaction table containing 12 months of data.

[data-warehouse-diagram:bq-cost-partitions]

Illustrative state: nine monthly partitions have been unchanged for at least 90 days; only three have been modified more recently. Eligibility follows last modification, not the month label.

Assume each partition contains 10 TiB of logical data.

**Without partitioning:**

If the table receives new data every day, the entire 120 TiB remains active.

**120 × 1024 × 0.023 =$2,826.24/month**

**With partitioning:**

Active storage:

**30 × 1024 × 0.023=$706.56**

Long-term storage:

**90 × 1024 × 0.016=$1,474.56**

Total:

**$706.56+$1,474.56=$2,181.12**

| Design              | Monthly storage cost |
| ------------------- | -------------------- |
| Unpartitioned table | $2,826.24            |
| Partitioned table   | $2,181.12            |
| Monthly savings     | $645.12              |
| Annualized savings  | $7,741.44            |

Partitioning therefore provides two independent benefits:

- Reduced query compute costs through partition pruning.
- Reduced storage costs through partition-level long-term eligibility.

## 4. How do data modifications affect long-term storage eligibility?

The 90-day timer is based on **data modification, not data access**.

### 4.1. Which operations reset the timer?

| Operation                            | Resets eligibility?                             |
| ------------------------------------ | ----------------------------------------------- |
| INSERT                               | Yes                                             |
| UPDATE                               | Yes                                             |
| DELETE                               | Yes, for affected retained table/partition data |
| MERGE                                | Yes, for modified data                          |
| Append load job                      | Yes                                             |
| Streaming ingestion                  | Yes                                             |
| Overwriting table data               | Yes                                             |
| CREATE OR REPLACE TABLE              | Yes                                             |
| SELECT                               | No                                              |
| Exporting data                       | No                                              |
| Creating a view                      | No                                              |
| Copying data out of the source table | No, for the source                              |
| Updating table metadata              | No                                              |

For partitioned tables, data-changing operations reset eligibility for the affected partitions rather than automatically resetting every partition.

### 4.2. Example: Updating historical records

Assume a partition has not been modified for 120 days.

If a historical partition is updated on day 120, it becomes active again. It qualifies for long-term pricing on day 210, assuming no further modifications.

[data-warehouse-diagram:bq-cost-reset-timer]

### 4.3. Production example: CDC pipeline

Suppose a transaction table is partitioned by transaction date.

```sql
CREATE TABLE finance.transactions (
    transaction_id INT64,
    customer_id INT64,
    transaction_date DATE,
    amount NUMERIC,
    status STRING
)
PARTITION BY transaction_date
CLUSTER BY customer_id, transaction_id;
```

You receive CDC changes every hour.

An inefficient implementation would rebuild the entire table repeatedly:

```sql
CREATE OR REPLACE TABLE finance.transactions
PARTITION BY transaction_date
CLUSTER BY customer_id, transaction_id
AS
SELECT *
FROM staging.complete_transaction_data;
```

This approach repeatedly recreates historical data, potentially preventing it from qualifying for long-term pricing.

It also increases compute usage, write amplification, and historical storage overhead.

A better approach is a partition-aware incremental `MERGE`.

```sql
MERGE finance.transactions AS target
USING (
    SELECT *
    FROM staging.transaction_changes
    WHERE transaction_date = DATE '2026-12-12'
) AS source

ON target.transaction_id = source.transaction_id
AND target.transaction_date = source.transaction_date
AND target.transaction_date = DATE '2026-12-12'

WHEN MATCHED AND source.operation = 'DELETE' THEN
    DELETE

WHEN MATCHED THEN
    UPDATE SET
        customer_id = source.customer_id,
        amount = source.amount,
        status = source.status

WHEN NOT MATCHED AND source.operation != 'DELETE' THEN
    INSERT (
        transaction_id,
        customer_id,
        transaction_date,
        amount,
        status
    )
    VALUES (
        source.transaction_id,
        source.customer_id,
        source.transaction_date,
        source.amount,
        source.status
    );
```

This is a simplified partition-aware example, not a complete replay-safe CDC implementation. Require a non-null, source-scoped transaction identity, one validated source change per key and date, and operation values from an explicit allowlist. Maintain source versions in both staging and target, reject stale/conflicting changes, coordinate writers, and preserve delete tombstones or a version ledger so old upserts cannot resurrect deleted records. The shown SQL lacks those version controls. It assumes transaction_date is immutable; separately process late historical changes and partition-key moves.

### 4.4. Recommended CDC storage architecture

[data-warehouse-diagram:bq-cost-cdc-layout]

By separating high-mutation current-state tables from immutable historical data into different datasets, you can select the most economical billing model for each workload.

## 5. How do snapshots and clones affect storage consumption?

BigQuery provides table snapshots and table clones to create storage-efficient representations of existing tables without immediately duplicating all underlying data.

Both use shared storage and copy-on-write-style behavior.

### 5.1. What is a table snapshot?

A table snapshot is a read-only representation of a table at a specific point in time.

Typical use cases include:

- Financial month-end reporting.
- Audit and regulatory requirements.
- Backup before a production deployment.
- Preserving data beyond the time travel window.
- Historical reconciliation.

Creating a snapshot:

```sql
CREATE SNAPSHOT TABLE finance_backup.transactions_snapshot
CLONE finance.transactions
OPTIONS (
    expiration_timestamp =
        TIMESTAMP_ADD(CURRENT_TIMESTAMP(), INTERVAL 90 DAY)
);
```

You can also create a snapshot of an earlier table state, provided that state is available within the time travel window.

```sql
CREATE SNAPSHOT TABLE finance_backup.transactions_yesterday
CLONE finance.transactions
FOR SYSTEM_TIME AS OF
    TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY);
```

### 5.2. How do snapshots share storage internally?

Assume the original table occupies four storage blocks.

[data-warehouse-diagram:bq-cost-snapshot-sharing]

The example illustrates storage sharing conceptually. Actual BigQuery block sizes and rewritten byte volumes are determined internally.

A snapshot initially incurs no additional data storage charge for shared data. However, when the source data changes or is deleted, blocks required by the snapshot must be retained.

### 5.3. What is a table clone?

A table clone is a lightweight, writable copy of an existing table.

Unlike a snapshot, you can modify a clone independently.

```sql
CREATE TABLE finance_dev.transactions_test
CLONE finance.transactions
OPTIONS (
    expiration_timestamp =
        TIMESTAMP_ADD(CURRENT_TIMESTAMP(), INTERVAL 14 DAY)
);
```

You can execute test operations:

```sql
UPDATE finance_dev.transactions_test
SET amount = amount * 1.10
WHERE customer_id = 1001;
```

The production table remains unaffected.

BigQuery charges for additional data introduced by the clone and data that must be retained when the base table changes.

The clone UPDATE is an illustrative test on a nonproduction clone, not a financial repricing policy. Snapshots and clones share the source location; cross-region operations that create full copies have different storage and transfer implications.

### 5.4. Snapshot vs. clone vs. full copy

| Feature                      | Snapshot              | Clone                 | Full copy                |
| ---------------------------- | --------------------- | --------------------- | ------------------------ |
| Writable                     | No                    | Yes                   | Yes                      |
| Initially shares storage     | Yes                   | Yes                   | Independent copy         |
| Preserves point-in-time data | Yes                   | Yes                   | Yes                      |
| Additional storage           | Changed/retained data | Changed/retained data | Full copied data         |
| Backup and auditing          | Excellent             | Possible              | Possible                 |
| Development and testing      | Limited               | Excellent             | Supported                |
| Independent regional copy    | No                    | No                    | Supported where eligible |

### 5.5. Cost example: Development environments

Assume:

- Production table: 100 TiB physical.
- Five development environments.
- Each development environment independently modifies 2 TiB of physical storage.
- Production remains unchanged.
- All storage is active.

With full copies:

**100+(5 × 100)=600 TiB**

With clones:

**100+(5 × 2)=110 TiB**

[data-warehouse-diagram:bq-cost-clones]

The example includes production and assumes 2 TiB of additional stored divergence per clone, an unchanged base and no time-travel or fail-safe overhead. Modifying 2 TiB of logical records does not guarantee only 2 TiB of physical divergence.

### 5.6. When can snapshots and clones become expensive?

Snapshots and clones are not permanently free.

**Scenario 1: Frequent production updates**

If a production table is repeatedly rewritten, long-lived snapshots must retain previous data versions.

**Scenario 2: Automatic reclustering**

Reclustering can reorganize underlying storage blocks. Even relatively small logical changes can result in substantial additional snapshot or clone storage.

**Scenario 3: Deleting the source table**

If you delete the base table while retaining a snapshot or clone, the retained data must still be stored and billed.

**Scenario 4: Excessive snapshot retention**

Daily snapshots of heavily modified tables retained indefinitely can accumulate substantial historical storage.

**Scenario 5: Multiple snapshots**

When multiple snapshots retain the same historical data, BigQuery avoids charging each snapshot independently for identical shared bytes. Charges for shared historical data can be attributed to the oldest applicable snapshot.

### 5.7. Production best practices

- Configure automatic expiration for development clones.
- Prefer partitioned tables to limit the scope of rewritten blocks.
- Avoid unnecessary full-table replacements.
- Retain only snapshots required for recovery or compliance.
- Monitor snapshot and clone storage consumption separately.
- Use independent regional backups or replication for regional disaster recovery.
- Account for recently streamed data that may not yet be included in a snapshot.

A particularly important consideration is that creating a snapshot does not preserve the source table's partition expiration configuration. The destination dataset's defaults can apply instead. Review those defaults before creation. [Snapshot documentation](https://docs.cloud.google.com/bigquery/docs/table-snapshots-intro) also explains shared-byte charging and streamed-data limitations. [Clone documentation](https://docs.cloud.google.com/bigquery/docs/table-clones-intro) describes writable storage divergence.

## 6. How would you implement data retention and expiration policies?

Data retention determines how long different categories of data should remain available.

A good retention strategy balances storage costs, query requirements, regulatory obligations, recovery requirements, and historical analytics.

### 6.1. Different types of retention policies

| Policy                               | Purpose                                           |
| ------------------------------------ | ------------------------------------------------- |
| Dataset default table expiration     | Automatically expires newly created tables        |
| Dataset default partition expiration | Default lifecycle for new time-partitioned tables |
| Table expiration                     | Deletes an entire table at a specified time       |
| Partition expiration                 | Removes individual expired partitions             |
| Time travel window                   | Controls self-service historical recovery         |
| Snapshot expiration                  | Controls backup retention                         |
| Cloud Storage lifecycle              | Archives or deletes exported objects              |

### 6.2. Configure dataset-level retention

For temporary staging tables:

```sql
CREATE SCHEMA `my_project.staging`
OPTIONS (
    location = 'US',
    default_table_expiration_days = 7
);
```

Every newly created table without an overriding expiration policy will have a default lifetime of seven days.

For an existing dataset:

```sql
ALTER SCHEMA `my_project.staging`
SET OPTIONS (
    default_table_expiration_days = 7
);
```

Updating the default does not retroactively change the expiration of existing tables.

This is useful for temporary ETL tables, intermediate transformation results, data validation tables, and development workloads.

### 6.3. Configure table-level expiration

Create a temporary reconciliation table that expires after three days.

```sql
CREATE TABLE staging.transaction_reconciliation
OPTIONS (
    expiration_timestamp =
        TIMESTAMP_ADD(CURRENT_TIMESTAMP(), INTERVAL 3 DAY)
)
AS
SELECT *
FROM finance.transactions
WHERE transaction_date = CURRENT_DATE();
```

Modify an existing table:

```sql
ALTER TABLE staging.transaction_reconciliation
SET OPTIONS (
    expiration_timestamp =
        TIMESTAMP_ADD(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
);
```

Remove the expiration:

```sql
ALTER TABLE staging.transaction_reconciliation
SET OPTIONS (
    expiration_timestamp = NULL
);
```

### 6.4. Configure partition-level expiration

For large continuously growing tables, partition expiration is generally more suitable than table expiration.

```sql
CREATE TABLE analytics.application_events (
    event_id STRING,
    event_timestamp TIMESTAMP,
    user_id STRING,
    event_type STRING,
    payload JSON
)
PARTITION BY DATE(event_timestamp)
CLUSTER BY event_type, user_id
OPTIONS (
    partition_expiration_days = 365,
    require_partition_filter = TRUE
);
```

Every time partition expires according to its partition boundary and the configured 365-day retention period.

#### Rolling 365-day retention

[data-warehouse-diagram:bq-cost-expiration]

Partition expiration follows age relative to the partition boundary; it does not require new partitions to arrive. Expiration starts deletion under the configured lifecycle, while retained recovery data can remain billable.

Update partition retention:

```sql
ALTER TABLE analytics.application_events
SET OPTIONS (
    partition_expiration_days = 180
);
```

Configure a dataset-level default:

```sql
ALTER SCHEMA `my_project.analytics`
SET OPTIONS (
    default_partition_expiration_days = 365
);
```

**Important production considerations:**

- Partition expiration is calculated from the UTC partition boundary, not the time a record was inserted.
- Reducing the expiration period can immediately make existing historical partitions eligible for deletion.
- Late-arriving data inserted into already-expired time partitions may expire immediately.
- Integer-range partitions do not support partition expiration.
- An entire table's expiration takes precedence if it occurs before its partitions expire.
- Deleted partition data may remain temporarily in recovery storage.

The [partition management guide](https://docs.cloud.google.com/bigquery/docs/managing-partitioned-tables#set_the_partition_expiration) documents UTC-boundary expiration and its precedence. Shortening retention affects existing partitions; first validate the eligible partition inventory and required recovery coverage.

### 6.5. Configure the time travel window

For a frequently modified staging dataset where only short-term recovery is required:

```sql
ALTER SCHEMA `my_project.staging`
SET OPTIONS (
    max_time_travel_hours = 48
);
```

For critical financial datasets:

```sql
ALTER SCHEMA `my_project.finance`
SET OPTIONS (
    max_time_travel_hours = 168
);
```

| Configuration | Recovery window |
| ------------- | --------------- |
| 48 hours      | 2 days          |
| 72 hours      | 3 days          |
| 120 hours     | 5 days          |
| 168 hours     | 7 days          |

Reducing the time travel window can reduce historical storage costs under physical billing. However, this also reduces the time available for self-service recovery.

The additional seven-day fail-safe period remains mandatory.

### 6.6. Implement a multi-tier retention architecture

Consider an enterprise processing 10 TiB of event data every day.

Keeping every raw event indefinitely would eventually become expensive. Instead, you can define a multi-tier data lifecycle.

[data-warehouse-diagram:bq-cost-retention-tiers]

Example retention policy:

| Dataset                      | Retention            | Storage approach                 |
| ---------------------------- | -------------------- | -------------------------------- |
| Raw staging                  | 7 days               | Expiring BigQuery tables         |
| CDC event history            | 90 days              | Partitioned BigQuery tables      |
| Application logs             | 180 days             | Physical billing candidate       |
| Detailed transactions        | 365 days or longer   | Partitioned BigQuery tables      |
| Financial aggregates         | 7 years, if required | Long-term BigQuery storage       |
| Development clones           | 14 days              | Automatic expiration             |
| Monthly backups              | Policy dependent     | Snapshots or independent backups |
| Rarely accessed raw archives | Policy dependent     | Cloud Storage                    |

These are illustrative retention periods, not legal requirements. Actual policies must be approved by the organization's data governance and compliance teams.

### 6.7. Aggregate old data before deleting detailed records

Suppose a company needs transaction-level data for one year, but only monthly customer-level metrics for older periods.

Create an aggregated table:

```sql
CREATE TABLE finance.monthly_customer_metrics
PARTITION BY report_month
CLUSTER BY customer_id
AS
SELECT
    DATE_TRUNC(transaction_date, MONTH) AS report_month,
    customer_id,
    COUNT(*) AS transaction_count,
    SUM(amount) AS total_amount,
    AVG(amount) AS average_amount
FROM finance.transactions
GROUP BY
    report_month,
    customer_id;
```

In production, this table should be maintained incrementally, with reconciliation for late-arriving transactions. The example assumes one compatible currency and one fact row per transaction. If several currencies exist, retain a currency grouping or normalize under a governed exchange-rate policy. Preserve SUM and COUNT for correctly weighted rollups; averaging monthly averages is generally incorrect.

Assume:

| Data representation         | Size    |
| --------------------------- | ------- |
| Detailed transaction data   | 100 TiB |
| Monthly customer aggregates | 2 TiB   |
| Storage reduction           | 98%     |

Aggregating historical data can produce much greater savings than simply changing the billing model.

However, raw data should only be deleted when detailed investigations, audit obligations and future reprocessing requirements no longer require it.

### 6.8. Archive old data to Cloud Storage

BigQuery supports exporting data in formats such as Parquet and Avro.

```sql
EXPORT DATA OPTIONS (
    uri = 'gs://finance-archive/transactions/year=2025/*.parquet',
    format = 'PARQUET',
    overwrite = TRUE
)
AS
SELECT *
FROM finance.transactions
WHERE transaction_date >= DATE '2025-01-01'
  AND transaction_date < DATE '2026-01-01';
```

The Cloud Storage bucket can have lifecycle rules that transition objects into Nearline, Coldline or Archive storage.

The production workflow should be:

[data-warehouse-diagram:bq-cost-archive]

Use a unique immutable export prefix and record the exact resulting object set for each archival attempt. EXPORT overwrite does not remove every old object under a prefix; stale shards can survive a rerun. Compare row identities, counts, measures, schema and archive-file integrity, and test restore before deleting source partitions. File checksums cannot by themselves establish logical equality between different encodings.

Do not assume Cloud Storage is always cheaper overall. Consider retrieval fees, minimum storage durations, network transfer, external query performance, operational complexity and restoration requirements.

For historical data that is regularly queried, BigQuery long-term storage can be preferable.

## 7. How would you estimate storage costs for a petabyte-scale dataset?

At petabyte scale, small differences in compression, retention and storage classification can result in annual cost differences of hundreds of thousands of dollars.

### 7.1. Establish the storage requirements

Assume an enterprise data warehouse contains the following:

| Parameter                    | Assumption        |
| ---------------------------- | ----------------- |
| Total logical data           | 1 PiB             |
| Active data                  | 30%               |
| Long-term data               | 70%               |
| Compression ratio            | 3:1               |
| Time travel physical storage | 12 TiB            |
| Fail-safe physical storage   | 8 TiB             |
| Pricing location             | Iowa, us-central1 |

For this example, we use binary storage units:

**1 PiB=1024 TiB=1,048,576 GiB**

A decimal petabyte (PB) is different from a pebibyte (PiB), so the units must be explicitly established before preparing cost estimates.

### 7.2. Calculate logical storage costs

Active logical data:

**1,048,576 × 30%=314,572.8 GiB**

Long-term logical data:

**1,048,576 × 70%=734,003.2 GiB**

Active storage cost:

**314,572.8 × 0.023=$7,235.17**

Long-term storage cost:

**734,003.2 × 0.016=$11,744.05**

Total monthly storage cost:

**$7,235.17+$11,744.05**

**$18,979.23/month**

### 7.3. Calculate physical storage costs

With a compression ratio of 3:1:

**(1,048,576 / 3)=349,525.33 GiB**

Assuming the same compression ratio for active and long-term data:

Active current physical data:

**(314,572.8 / 3)=104,857.6 GiB**

Long-term current physical data:

**(734,003.2 / 3)=244,667.73 GiB**

| Component                       | Monthly cost  |
| ------------------------------- | ------------- |
| Active current physical storage | $4,194.30     |
| Long-term physical storage      | $4,893.35     |
| Time travel: 12 TiB             | $491.52       |
| Fail-safe: 8 TiB                | $327.68       |
| **Total**                       | **$9,906.86** |

### 7.4. Compare the two billing models

[data-warehouse-diagram:bq-cost-pib-comparison]

Using unrounded intermediate values, logical billing is $18,979.23/month and physical billing is $9,906.86/month. Savings are $9,072.37/month, approximately $108,868.40/year or 47.8%. The annual physical estimate is $118,882.30.

### 7.5. Worked cost-model sensitivity

Use these calculations to vary dataset size, compression, active share and retained history. Let L be logical GiB, a the active share, r the compression ratio, and H additional time-travel plus fail-safe GiB. Under the same compression ratio in both tiers:

- Logical cost = L × (a × active logical rate + (1 − a) × long-term logical rate).
- Physical cost = (L / r) × (a × active physical rate + (1 − a) × long-term physical rate) + H × active physical rate.

| Compression ratio | Current physical TiB | Physical monthly cost | Logical monthly cost |
| --- | --- | --- | --- |
| 2:1 | 512.00 | $14,450.69 | $18,979.23 |
| 3:1 | 341.33 | $9,906.86 | $18,979.23 |
| 4:1 | 256.00 | $7,634.94 | $18,979.23 |

All rows hold logical volume at 1 PiB, active share at 30%, history at 12 TiB time travel plus 8 TiB fail-safe, and rates at the stated Iowa monthly equivalents. Estimates assume constant monthly storage and nonnegative inputs. Excludes compute, ingestion, network, independent backup copies, taxes, free allowances and negotiated discounts.

### 7.6. How does data growth affect storage costs?

Suppose the organization starts with 1 PiB and grows by 10% every month without deleting data.

**S_n=S_0(1+g)^n**

Where:

- S_0 = initial storage.
- g = monthly growth rate.
- n = number of months.

After 12 months:

**1 × (1.10)^{12}=3.1384 PiB**

[data-warehouse-diagram:bq-cost-growth]

Without retention, logical data more than triples within one year.

The 1.5 PiB cap in the illustration assumes sufficient data can be safely removed or archived. Actual storage growth depends on daily ingestion, retention and update patterns.

For a constant daily ingestion rate and fixed retention period, an approximate steady-state estimate is:

**Retained data= Daily ingestion × Retention days**

For example:

| Daily ingestion | Retention | Retained logical data |
| --------------- | --------- | --------------------- |
| 5 TiB           | 90 days   | 450 TiB               |
| 5 TiB           | 180 days  | 900 TiB               |
| 5 TiB           | 365 days  | 1,825 TiB             |
| 5 TiB           | 730 days  | 3,650 TiB             |

This model is useful for capacity planning before deploying a pipeline.

## 8. How would you monitor and estimate actual storage costs using INFORMATION_SCHEMA?

In production, theoretical compression assumptions should be replaced with measured storage metrics.

### 8.1. Important storage monitoring views

| View                            | Purpose                                   |
| ------------------------------- | ----------------------------------------- |
| `TABLE_STORAGE`                 | Current table storage consumption         |
| `TABLE_STORAGE_BY_PROJECT`      | Project-level table storage inventory     |
| `TABLE_STORAGE_BY_ORGANIZATION` | Organization-wide storage inventory       |
| `TABLE_STORAGE_USAGE_TIMELINE`  | Historical storage usage                  |
| `PARTITIONS`                    | Partition-level size and storage tier     |
| `TABLE_OPTIONS`                 | Expiration and table configuration        |
| `SCHEMATA_OPTIONS`              | Dataset-level configuration               |
| Cloud Billing export            | Actual billed costs and SKU-level charges |

### 8.2. Inspect table storage metrics

```sql
SELECT
    table_catalog AS project_id,
    table_schema AS dataset_name,
    table_name,

    ROUND(total_logical_bytes / POW(1024, 3), 2)
        AS logical_gib,

    ROUND(current_physical_bytes / POW(1024, 3), 2)
        AS current_physical_gib,

    ROUND(time_travel_physical_bytes / POW(1024, 3), 2)
        AS time_travel_gib,

    ROUND(fail_safe_physical_bytes / POW(1024, 3), 2)
        AS fail_safe_gib,

    ROUND(
        SAFE_DIVIDE(
            total_logical_bytes,
            current_physical_bytes
        ), 2
    ) AS compression_ratio

FROM
    `region-us`.INFORMATION_SCHEMA.TABLE_STORAGE

WHERE deleted = FALSE

ORDER BY logical_gib DESC;
```

Example result:

| Table        | Logical GiB | Current physical GiB | Time travel GiB | Compression |
| ------------ | ----------- | -------------------- | --------------- | ----------- |
| transactions | 100,000     | 25,000               | 2,000           | 4.0         |
| customers    | 20,000      | 8,000                | 15,000          | 2.5         |
| events       | 500,000     | 100,000              | 500             | 5.0         |
| documents    | 50,000      | 45,000               | 200             | 1.11        |

Interpretation:

- `events` is a strong physical billing candidate because of its compression and low historical overhead.
- `customers` requires careful evaluation because historical storage is large relative to its current size.
- `documents` is poorly compressible and may be cheaper under logical billing.
- `transactions` is another promising physical billing candidate.

Remember that individual table findings must be aggregated at dataset level before selecting a billing model. The sample rows omit fail-safe values and active/long-term splits, so they indicate candidates rather than establish the cheaper model.

### 8.3. Compare logical and physical billing at dataset level

The following query estimates monthly costs under both billing models for base tables. It intentionally retains physical recovery bytes for deleted tables while excluding deleted tables from logical current-data charges. Use a query execution location matching the regional view; US and us-central1 are different BigQuery locations.

Replace the example rates and query region with the appropriate configuration for your deployment.

```sql
WITH dataset_storage AS (
    SELECT
        table_catalog AS project_id,
        table_schema AS dataset_name,

        SUM(
            IF(deleted = FALSE, active_logical_bytes, 0)
        ) / POW(1024, 3) AS active_logical_gib,

        SUM(
            IF(deleted = FALSE, long_term_logical_bytes, 0)
        ) / POW(1024, 3) AS long_term_logical_gib,

        SUM(active_physical_bytes)
            / POW(1024, 3) AS active_physical_gib,

        SUM(long_term_physical_bytes)
            / POW(1024, 3) AS long_term_physical_gib,

        SUM(time_travel_physical_bytes)
            / POW(1024, 3) AS time_travel_gib,

        SUM(fail_safe_physical_bytes)
            / POW(1024, 3) AS fail_safe_gib

    FROM
        `region-us-central1`.INFORMATION_SCHEMA.TABLE_STORAGE_BY_PROJECT

    WHERE table_type = 'BASE TABLE'

    GROUP BY
        project_id,
        dataset_name
),

cost_estimation AS (
    SELECT
        *,

        active_logical_gib * 0.023
        + long_term_logical_gib * 0.016
            AS logical_cost,

        (active_physical_gib + fail_safe_gib) * 0.040
        + long_term_physical_gib * 0.020
            AS physical_cost

    FROM dataset_storage
)

SELECT
    project_id,
    dataset_name,

    ROUND(active_logical_gib, 2)
        AS active_logical_gib,

    ROUND(long_term_logical_gib, 2)
        AS long_term_logical_gib,

    ROUND(time_travel_gib, 2)
        AS time_travel_gib,

    ROUND(fail_safe_gib, 2)
        AS fail_safe_gib,

    ROUND(logical_cost, 2)
        AS estimated_logical_monthly_cost,

    ROUND(physical_cost, 2)
        AS estimated_physical_monthly_cost,

    ROUND(
        logical_cost - physical_cost, 2
    ) AS potential_physical_savings,

    CASE
        WHEN physical_cost < logical_cost
            THEN 'PHYSICAL'
        WHEN logical_cost < physical_cost
            THEN 'LOGICAL'
        ELSE 'EQUAL'
    END AS estimated_cheaper_model

FROM cost_estimation

ORDER BY ABS(logical_cost - physical_cost) DESC;
```

**Important technical detail:** `active_physical_bytes` already includes `time_travel_physical_bytes`.

Therefore:

**C_{physical}={}(ActivePhysical+FailSafe) × ActiveRate +LongTermPhysical × LongTermRate**

[data-warehouse-diagram:bq-cost-metric-accounting]

Do not add time travel bytes again because that would double-count them. This formula uses the INFORMATION_SCHEMA active_physical_bytes metric. Earlier examples use current active bytes and therefore add historical bytes explicitly; those two definitions must not be mixed.

The [TABLE_STORAGE reference](https://docs.cloud.google.com/bigquery/docs/information-schema-table-storage) explains metric definitions, observation lag and cost forecasting. Also, `TABLE_STORAGE` can report snapshots and clones as though they were full-sized tables. For this reason, the example forecast deliberately includes base tables only. It is not a complete dataset invoice forecast. Historical usage views and Cloud Billing should be used to reconcile the remaining storage charges.

### 8.4. Monitor active and long-term partitions

```sql
SELECT
    table_name,
    partition_id,
    storage_tier,
    last_modified_time,

    ROUND(
        total_logical_bytes / POW(1024, 3), 2
    ) AS logical_gib,

    TIMESTAMP_DIFF(
        CURRENT_TIMESTAMP(),
        last_modified_time,
        DAY
    ) AS days_since_last_write

FROM
    `my_project.finance.INFORMATION_SCHEMA.PARTITIONS`

WHERE table_name = 'transactions'

ORDER BY partition_id DESC;
```

Example:

| Partition | Logical GiB | Days since last write | Storage tier |
| --------- | ----------- | --------------------- | ------------ |
| 20261212  | 1,200       | 0                     | ACTIVE       |
| 20261211  | 1,150       | 1                     | ACTIVE       |
| 20261101  | 1,180       | 41                    | ACTIVE       |
| 20260801  | 1,210       | 133                   | LONG_TERM    |
| 20260101  | 1,050       | 345                   | LONG_TERM    |

The reported storage tier should be treated as authoritative rather than reconstructing it solely from timestamps, because certain deletion operations might not be reflected in the partition's last-modified timestamp.

### 8.5. Monitor retention configuration

```sql
SELECT
    table_name,
    option_name,
    option_value
FROM
    `my_project.finance.INFORMATION_SCHEMA.TABLE_OPTIONS`
WHERE option_name IN (
    'expiration_timestamp',
    'partition_expiration_days',
    'require_partition_filter'
)
ORDER BY table_name, option_name;
```

This query lists explicitly reported options; an absent option is not returned as a row. To find tables without an expiration policy, join the complete TABLES inventory to TABLE_OPTIONS and review inherited SCHEMATA_OPTIONS defaults, partition retention and approved exemptions. Absence of table expiration alone does not establish a policy violation.

## 9. How would you implement production-level storage cost monitoring?

I would implement a centralized FinOps monitoring architecture.

[data-warehouse-diagram:bq-cost-finops]

### 9.1. Key metrics to monitor

| Metric                       | Purpose                                      |
| ---------------------------- | -------------------------------------------- |
| Total logical bytes          | Overall warehouse growth                     |
| Current physical bytes       | Compressed data consumption                  |
| Active storage percentage    | Identify opportunities for long-term pricing |
| Long-term storage percentage | Measure historical storage savings           |
| Compression ratio            | Evaluate billing model                       |
| Time travel bytes            | Identify mutation-related overhead           |
| Fail-safe bytes              | Understand retained historical storage       |
| Snapshot and clone usage     | Identify excessive backup costs              |
| Daily storage growth         | Forecast future spending                     |
| Cost per dataset             | Attribute costs to owners                    |
| Tables without expiration    | Identify lifecycle issues                    |

### 9.2. Example production dashboard

### Illustrative storage dashboard

[data-warehouse-diagram:bq-cost-dashboard]

| Example allocation | Monthly forecast |
| --- | --- |
| Transactions | $4,200 |
| Event history | $2,900 |
| Customer analytics | $1,600 |
| Reporting | $850 |
| Staging / development | $357 |
| Total rounded allocation | $9,907 |

The allocation is illustrative and sums to the rounded forecast; it is not a measured dataset-level billing result.

### 9.3. Configure storage cost alerts

Example thresholds:

| Condition                                           | Action                             |
| --------------------------------------------------- | ---------------------------------- |
| Daily storage increases by more than 10%            | Investigate abnormal ingestion     |
| Monthly forecast exceeds budget by 15%              | Notify FinOps team                 |
| Recovery bytes exceed 30% of current physical bytes | Investigate excessive mutations    |
| Historical partitions unexpectedly become active    | Investigate backfills and rewrites |
| Staging tables have no expiration                   | Notify pipeline owner              |
| Development clones exceed retention policy          | Review and clean up                |
| Compression ratio drops significantly               | Investigate schema or data changes |

Thresholds should be calibrated against historical workload behavior rather than used as universal limits.

Cloud Billing budgets can be used for notifications, but budget alerts do not automatically stop storage spending.

## 10. How would you investigate a sudden increase in BigQuery storage costs?

Suppose the storage bill doubles even though the business ingestion volume has not changed.

I would investigate the following possibilities.

| Potential root cause                 | Investigation                                       |
| ------------------------------------ | --------------------------------------------------- |
| Billing model changed                | Inspect dataset configuration and audit logs        |
| Compression ratio deteriorated       | Compare logical and physical byte trends            |
| Time travel increased                | Identify large UPDATE, DELETE and MERGE jobs        |
| Fail-safe storage increased          | Investigate table replacement and deletion activity |
| Long-term partitions became active   | Identify historical backfill operations             |
| Snapshots accumulated                | Inspect snapshot creation and retention             |
| Clones accumulated                   | Identify temporary environments                     |
| Retention was removed                | Inspect table and partition options                 |
| Duplicate data was ingested          | Reconcile source and destination counts             |
| New materialized or aggregate tables | Compare storage inventory                           |
| Regional pricing or billing changes  | Inspect Cloud Billing SKU history                   |

### Example: Historical partition backfill

Assume a 1 PiB logical warehouse has 70% long-term data.

A development team runs a complete historical backfill that rewrites every partition.

Before the backfill:

**C=1,048,576 × (0.3 × 0.023+0.7 × 0.016)**

**=$18,979.23/month**

After all partitions become active:

**C=1,048,576 × 0.023**

**=$24,117.25/month**

Monthly increase:

**$24,117.25-$18,979.23=$5,138.02**

If the data remains unchanged afterward, the additional logical storage costs can persist for approximately 90 days until the historical partitions qualify again.

Under physical billing, there may also be substantial temporary overhead from old storage blocks retained for time travel and fail-safe.

[data-warehouse-diagram:bq-cost-backfill-impact]

The critical lesson is that a backfill can have a **continuing storage cost impact even after the computation has completed**.

## 11. Best practices for optimizing BigQuery storage costs

| Optimization                            | Storage cost impact | Production consideration                     |
| --------------------------------------- | ------------------- | -------------------------------------------- |
| Select appropriate billing model        | High                | Evaluate compression and historical overhead |
| Partition large historical tables       | High                | Isolate active and immutable data            |
| Use incremental ETL                     | High                | Avoid unnecessary historical rewrites        |
| Set partition expiration                | Very high           | Validate business retention requirements     |
| Remove unused tables                    | High                | Check downstream dependencies                |
| Use clones instead of full copies       | High                | Monitor storage divergence                   |
| Expire temporary clones                 | Medium to high      | Avoid abandoned environments                 |
| Aggregate historical data               | Very high           | Loss of transaction-level granularity        |
| Archive rarely queried data             | High                | Consider retrieval and recovery costs        |
| Optimize time travel window             | Medium to high      | Balance cost against recoverability          |
| Avoid duplicate datasets                | High                | Maintain clear data ownership                |
| Monitor Cloud Billing                   | Operational         | Detect cost anomalies early                  |
| Separate mutable and immutable datasets | High                | Allows independent billing models            |
| Use appropriate data types              | Workload dependent  | Avoid unnecessary logical size               |

## 12. Interview-ready answer

BigQuery separates storage and compute billing and supports logical and physical storage models at the dataset level. Logical billing is based on uncompressed data size, whereas physical billing is based on compressed storage consumption, including additional historical storage used for time travel and fail-safe.

BigQuery also provides active and long-term storage pricing. If a table or partition remains unchanged for 90 consecutive days, it automatically qualifies for discounted long-term pricing without affecting query performance or data availability.

Data-changing operations such as INSERT, UPDATE, MERGE and DELETE reset the long-term eligibility timer for affected tables or partitions, while read operations do not. Partitioning is therefore valuable because historical partitions can remain eligible for discounted storage even when new partitions are continuously updated.

Snapshots and clones reduce duplication through shared storage. They initially require little or no additional data storage, but their costs increase as source or cloned data diverges and historical blocks must be retained.

For production workloads, I would implement dataset-level billing policies, partition expiration, incremental CDC processing, snapshot lifecycle management and appropriate time travel windows. I would separate frequently modified datasets from append-only historical datasets to independently optimize their billing models.

For a petabyte-scale warehouse, I would use `INFORMATION_SCHEMA.TABLE_STORAGE` to measure active and long-term logical bytes, compressed physical bytes, time travel and fail-safe consumption. I would calculate costs under both billing models using regional pricing, reconcile the forecasts against Cloud Billing exports, and establish automated monitoring for storage growth and cost anomalies.

**The most important principle is that BigQuery storage optimization is not simply about compression. It is about managing the entire data lifecycle, including how data is written, modified, retained, duplicated and eventually deleted.**

### Official documentation

| Resource                         | Documentation                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| BigQuery storage pricing         | [Google Cloud pricing](https://cloud.google.com/bigquery/pricing)                                      |
| Storage architecture and billing | [Storage overview](https://docs.cloud.google.com/bigquery/docs/storage_overview)                       |
| Storage monitoring               | [TABLE_STORAGE](https://docs.cloud.google.com/bigquery/docs/information-schema-table-storage)          |
| Time travel and fail-safe        | [Data retention](https://docs.cloud.google.com/bigquery/docs/time-travel)                              |
| Table snapshots                  | [Snapshot documentation](https://docs.cloud.google.com/bigquery/docs/table-snapshots-intro)            |
| Table clones                     | [Clone documentation](https://docs.cloud.google.com/bigquery/docs/table-clones-intro)                  |
| Partition expiration             | [Managing partitioned tables](https://docs.cloud.google.com/bigquery/docs/managing-partitioned-tables) |

All cost calculations above are illustrative storage-only estimates using the published Iowa rates and stated assumptions. Actual invoices depend on time-weighted usage, regional pricing, measured compression, historical storage, additional table types and applicable contractual discounts.
