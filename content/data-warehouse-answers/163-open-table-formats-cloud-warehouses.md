# How do Apache Iceberg, Delta Lake, and Apache Hudi complement cloud data warehouses?

**Apache Iceberg, Delta Lake, and Apache Hudi bridge the gap between traditional data lakes and data warehouses by introducing a transactional table management layer on top of object storage.**

## 1. Introduction: Why do we need open table formats?

Traditional cloud data warehouses such as Amazon Redshift, Snowflake, and Google BigQuery provide powerful SQL processing, distributed query execution, transactional guarantees, workload management, security, and business intelligence capabilities.

However, storing all enterprise data inside a data warehouse can introduce challenges:

- Increased storage and processing costs.
- Dependency on a particular warehouse vendor.
- Duplication of data between analytics, machine learning, and data engineering platforms.
- Limited interoperability between processing engines.
- Inefficient storage of massive historical datasets.
- Additional ingestion pipelines for moving data between systems.

Traditional data lakes built on Amazon S3, Azure Data Lake Storage, or Google Cloud Storage address many of these problems but introduce their own limitations.

For example, storing Parquet files directly in S3 does not automatically provide transactional updates, consistent reads, schema management, or reliable concurrent writes.

This forms the foundation of a lakehouse architecture.

Conceptual lakehouse architecture. Engines access tables through compatible connectors and metadata mechanisms; not every engine supports every format or write operation.

[data-warehouse-diagram:open-table-lakehouse]

### 1.1 File format vs. table format vs. data warehouse

These three concepts must be clearly distinguished.

| Layer             | Examples                                           | Responsibility                                      |
| ----------------- | -------------------------------------------------- | --------------------------------------------------- |
| Object storage    | S3, GCS, ADLS                                      | Persistent storage                                  |
| File format       | Parquet, ORC, Avro                                 | Physical representation of records                  |
| Table format      | Iceberg, Delta Lake, Hudi                          | Transactions, metadata, versions, file management   |
| Catalog           | Glue Catalog, Iceberg REST Catalog, Hive Metastore | Table discovery and metadata coordination           |
| Processing engine | Spark, Flink, Trino                                | Data processing and query execution                 |
| Data warehouse    | Redshift, Snowflake, BigQuery                      | Managed analytics, SQL execution, BI and governance |

Parquet understands columns, compression, row groups, and statistics within individual files.

Iceberg, Delta Lake, and Hudi understand how multiple files collectively represent a logical table at a particular point in time.

A data warehouse provides the compute and managed services required to consume and analyze that data efficiently.

## 2. How do open table formats complement cloud data warehouses?

Open table formats do not necessarily replace data warehouses. They allow organizations to separate the authoritative analytical storage layer from the compute engines that consume it.

Consider an e-commerce enterprise with the following illustrative requirements:

| Requirement              | Volume                           |
| ------------------------ | -------------------------------- |
| Historical data          | 500 TB                           |
| Daily ingestion          | 5 TB                             |
| Kafka events             | 2 billion/day                    |
| Frequently accessed data | 30 TB                            |
| Historical retention     | 7 years                          |
| BI consumers             | 500                              |
| Processing engines       | Spark, Flink, Trino              |
| Warehouse                | Redshift, Snowflake, or BigQuery |

Instead of storing every dataset inside the warehouse, the enterprise can adopt the following architecture.

[data-warehouse-diagram:open-table-architecture]

### 2.1 Major benefits

**Storage and compute independence**

Data is stored in object storage, while different compute engines can be provisioned independently according to workload requirements.

Spark can perform a large historical backfill without consuming the compute capacity allocated to warehouse dashboards.

**Reduced data duplication**

Spark, Trino, and a compatible warehouse can access the same physical table rather than maintaining three independent copies.

**Reduced vendor lock-in**

The authoritative data is stored using an open specification. Migrating compute engines does not necessarily require migrating all underlying data.

However, SQL dialects, governance policies, catalog implementations, and engine-specific features can still create vendor dependencies.

**Cost optimization**

Historical data can remain in object storage, while frequently accessed aggregates and latency-sensitive datasets can be materialized inside native warehouse tables.

**Support for multiple workloads**

The same analytical dataset can serve batch processing, streaming ingestion, machine learning, historical analysis, regulatory reporting, and BI.

### 2.2 When should data remain inside the native warehouse?

Open tables are not always the best serving layer.

Native warehouse tables may be preferable for:

- Sub-second dashboard latency requirements.
- High-concurrency business intelligence workloads.
- Warehouse-specific query acceleration features.
- Complex transactions involving multiple tables.
- Warehouse-native materialized views.
- Advanced workload management and security requirements.

A hybrid architecture often provides the best balance: open tables for shared analytical storage and native warehouse tables for selected serving workloads.

## 3. Comparing Apache Iceberg, Delta Lake, and Apache Hudi

All three formats solve similar foundational problems but use different metadata structures and have different design priorities.

| Feature                | Apache Iceberg                                 | Delta Lake                                      | Apache Hudi                                                        |
| ---------------------- | ---------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------ |
| Primary strength       | Multi-engine analytics                         | Integrated batch and streaming                  | CDC and frequent upserts                                           |
| Transaction metadata   | Metadata files and manifests                   | Transaction log                                 | Hudi timeline                                                      |
| ACID transactions      | Yes                                            | Yes                                             | Yes                                                                |
| Time travel            | Yes                                            | Yes                                             | Yes                                                                |
| Schema evolution       | Field ID-based                                 | Schema evolution and column mapping             | Compatible evolution with additional version-specific capabilities |
| Partition evolution    | Native support                                 | Traditional repartitioning or liquid clustering | Generally requires migration or rewriting                          |
| Hidden partitioning    | Yes                                            | Not Iceberg-style                               | Not Iceberg-style                                                  |
| Copy-on-Write          | Yes                                            | Yes                                             | Yes                                                                |
| Merge-on-Read          | Yes, with supported delete mechanisms          | Similar capabilities through deletion vectors   | Native MOR tables                                                  |
| Incremental processing | Supported, with operation-specific limitations | Change Data Feed                                | Native incremental and CDC queries                                 |
| Concurrent writes      | Optimistic concurrency                         | Optimistic concurrency                          | OCC and supported non-blocking modes                               |
| Record-level indexing  | No mandatory primary-key index                 | No mandatory primary-key index                  | Rich indexing capabilities                                         |
| Typical ecosystem      | Spark, Trino, Flink, cloud warehouses          | Spark, Databricks, Fabric                       | Spark, Flink, CDC platforms                                        |
| File maintenance       | Rewrite and expiration procedures              | OPTIMIZE and VACUUM                             | Compaction, clustering and cleaning                                |

These differences are particularly important when designing a platform that must support multiple processing engines.

## 4. How do open table formats provide ACID transactions?

ACID stands for Atomicity, Consistency, Isolation, and Durability.

Traditional databases implement these guarantees using mechanisms such as transaction logs, locks, and multi-version concurrency control.

Open table formats implement similar guarantees using immutable data files, transactional metadata, versioning, and coordinated commits.

### 4.1 Why plain Parquet files are insufficient

Suppose an S3 table contains:

```text
s3://data-lake/orders/
    part-001.parquet
    part-002.parquet
    part-003.parquet
```

A Spark job wants to update 10 million orders.

It performs the following operations:

1. Reads existing files.
2. Generates replacement files.
3. Deletes old files.
4. Publishes new files.

If the Spark job crashes halfway through, another query might encounter missing records, duplicate records, or partially updated data.

Even with strongly consistent object storage, updating multiple objects does not automatically constitute a single atomic database transaction.

Open table formats solve this problem by separating physical file creation from logical transaction publication.

### 4.2 Atomicity

Atomicity means that all changes belonging to a transaction become visible together, or none of them do.

Suppose a transaction replaces files A and B with files D and E.

[data-warehouse-diagram:open-table-atomicity]

Old files can remain available for historical queries until retention policies permit deletion.

If the transaction fails before publication, D and E remain uncommitted and are not part of the logical table.

They may subsequently be removed by orphan-file cleanup.

### 4.3 Consistency

Consistency ensures that committed transactions preserve the rules enforced by the table and its transaction protocol.

Examples include:

- Valid table metadata.
- Compatible column data types.
- Schema enforcement.
- Correct references to active data files.
- Supported nullability and check constraints.

However, ACID consistency does not automatically enforce all business rules.

For example, an Iceberg table does not necessarily prevent two records from having the same `order_id`.

Primary-key uniqueness, referential integrity, financial reconciliation, and domain-specific constraints may require additional pipeline logic.

### 4.4 Isolation

Isolation prevents readers from observing incomplete transactions.

Suppose:

- A reporting query starts at 10:00 AM.
- A Spark MERGE starts at 10:01 AM.
- The MERGE commits at 10:03 AM.
- The reporting query completes at 10:05 AM.

The reporting query can continue reading the table version it selected at the beginning.

A subsequent query can access the newly committed version.

This is achieved using versioned table state and snapshot-based reading.

The exact write isolation guarantees depend on the table format, operation, engine, and configured isolation level.

[data-warehouse-diagram:open-table-isolation]

### 4.5 Durability

Once a transaction commits successfully, its metadata and referenced data files are persisted in durable storage.

The original Spark or Flink cluster is no longer required to preserve the committed transaction.

If the processing cluster terminates, another compatible engine can reconstruct the table from its committed metadata.

Durability still requires protecting the catalog, transaction history, and underlying storage from accidental deletion.

## 5. How does Apache Iceberg implement transactions internally?

Apache Iceberg uses a hierarchical metadata architecture.

Iceberg metadata hierarchy. Multiple snapshots can reuse manifests and data files, avoiding complete physical copies of a table.

[data-warehouse-diagram:open-table-iceberg-metadata]

### 5.1 Catalog

The catalog identifies the table and provides access to its current metadata.

Examples include:

- AWS Glue Data Catalog.
- Iceberg REST Catalog.
- Hive Metastore.
- JDBC Catalog.
- Compatible managed catalogs.

For multi-engine writing, the catalog's commit mechanism must provide reliable atomic coordination.

### 5.2 Metadata JSON files

The metadata file contains information such as:

- Table location and UUID.
- Current schema and historical schemas.
- Partition specifications.
- Snapshot history.
- Sort orders.
- Table properties.
- Current snapshot reference.

### 5.3 Manifest lists

Each snapshot references a manifest list that identifies the manifests belonging to that snapshot.

Manifest-level summaries can help the query engine eliminate irrelevant manifests during query planning.

### 5.4 Manifest files

A manifest tracks data files or delete files and associated metadata.

It can include file paths, partition values, record counts, and column statistics.

This enables file pruning without recursively listing every object in a large bucket.

### 5.5 Transaction commit process

Suppose Spark inserts one million records into an Iceberg table.

1. Spark obtains the current table metadata.
2. Spark writes new Parquet data files.
3. It creates manifests describing the new files.
4. It constructs a new snapshot and metadata file.
5. It validates the transaction against the current table state.
6. The catalog atomically publishes the new metadata reference.
7. New readers can access the committed snapshot.

If another writer changed the metadata during the operation, Iceberg determines whether the transaction can be retried against the updated state.

This is fundamentally an optimistic concurrency model.

[data-warehouse-diagram:open-table-iceberg-commit]

## 6. How does Delta Lake implement transactions internally?

Delta Lake maintains a transaction log in the table's storage directory.

```text
s3://lake/orders/
    part-001.parquet
    part-002.parquet
    part-003.parquet

    _delta_log/
        00000000000000000000.json
        00000000000000000001.json
        00000000000000000002.json
        ...
        00000000000000000010.checkpoint.parquet
```

### 6.1 Delta transaction log

The transaction log records actions such as:

- Adding files.
- Removing files logically.
- Updating table metadata.
- Changing protocol requirements.
- Recording transaction identifiers.

Each successful commit establishes a new table version.

[data-warehouse-diagram:open-table-delta-log]

The transaction log determines which files are active at each version.

### 6.2 Checkpoints

As transactions accumulate, reconstructing the complete table state from thousands of JSON commit files becomes expensive.

Delta periodically creates checkpoints representing accumulated table state.

For example, to read version 103, an engine may reconstruct the table using:

[data-warehouse-diagram:open-table-delta-checkpoint]

### 6.3 Transaction process

Delta follows an optimistic transaction model:

1. Read the relevant table state.
2. Prepare new or replacement files.
3. Validate against intervening committed changes.
4. Publish the next transaction-log version.
5. Expose the committed version to subsequent readers.

For correct multi-writer behavior, engines must follow both the Delta protocol and a compatible storage-level commit mechanism.

Delta also specifies minimum reader and writer protocol requirements and table features, which are particularly relevant when multiple engines share a table.

## 7. How does Apache Hudi implement transactions internally?

Apache Hudi is particularly useful for datasets receiving frequent inserts, updates, and deletes.

For example:

- Database CDC.
- Banking transactions.
- Order-status updates.
- Customer-profile updates.
- Inventory changes.
- Near-real-time operational analytics.

Hudi organizes table changes through a timeline and manages data using file groups and file slices.

```text
s3://lake/customers/
    .hoodie/
        Timeline metadata
        Table configuration

    region=IN/
        Base Parquet files
        Log files, where applicable
```

### 7.1 Hudi timeline

The timeline records actions such as:

| Action         | Responsibility                              |
| -------------- | ------------------------------------------- |
| Commit         | Publishes a completed table write           |
| Delta commit   | Publishes writes to a MOR table             |
| Compaction     | Merges accumulated log data into base files |
| Replace commit | Publishes file-group replacements           |
| Clean          | Removes obsolete file versions              |
| Rollback       | Reverts an unsuccessful write               |
| Savepoint      | Protects selected historical table state    |

Hudi tracks action states such as requested, inflight, and completed.

Readers use completed timeline actions to determine the valid table state.

[data-warehouse-diagram:open-table-hudi-timeline]

### 7.2 Copy-on-Write (COW)

In Copy-on-Write mode, updating records generally requires rewriting affected base files.

[data-warehouse-diagram:open-table-cow]

Advantages:

- Fast analytical reads.
- Simple query execution.
- Broad compatibility with analytical engines.

Disadvantages:

- Higher write amplification.
- Expensive for frequently updated large files.

### 7.3 Merge-on-Read (MOR)

MOR stores base files alongside incremental log files.

[data-warehouse-diagram:open-table-mor]

Advantages:

- Lower immediate write amplification.
- Efficient high-frequency updates.
- Suitable for CDC ingestion.

Disadvantages:

- Additional read-time merging.
- Compaction requirements.
- More complex engine compatibility.

Hudi also uses indexing mechanisms to locate existing records efficiently during upserts, rather than requiring a scan of every file in the table.

### 7.4 Choosing COW vs. MOR

| Workload                             | Preferred approach |
| ------------------------------------ | ------------------ |
| Daily financial reports              | COW                |
| Historical analytics                 | COW                |
| Frequently updated customer profiles | MOR                |
| Continuous database CDC              | MOR                |
| High-concurrency BI queries          | Generally COW      |
| Near-real-time ingestion             | Generally MOR      |

Iceberg and Delta can also defer some rewrite costs using supported delete-file or deletion-vector mechanisms. However, these mechanisms should not be treated as identical to Hudi's log-based MOR implementation.

## 8. How do snapshots and time travel work?

A snapshot represents the logical state of a table at a particular point in its transaction history.

Snapshots enable organizations to reproduce historical results, investigate data quality incidents, recover from incorrect transformations, and audit changes.

Consider a financial transactions table.

| Transaction version | Operation                   | Total records |
| ------------------- | --------------------------- | ------------- |
| 100                 | Initial state               | 10,000,000    |
| 101                 | Insert new transactions     | 10,100,000    |
| 102                 | Delete invalid transactions | 10,050,000    |
| 103                 | Insert new transactions     | 10,250,000    |
| 104                 | Accidental bulk delete      | 0             |

The data platform can query version 103 even after version 104 is committed, provided the relevant metadata and data files are retained.

[data-warehouse-diagram:open-table-history]

### 8.1 How snapshots avoid complete data duplication

Multiple versions reference existing files. Only newly added or changed data generally requires new physical files.

This makes versioning significantly more storage-efficient than creating a full backup after every transaction.

However, old files consume storage until they become eligible for cleanup.

### 8.2 Iceberg time travel

Using Spark SQL with Iceberg extensions:

```sql
SELECT *
FROM lake.finance.transactions
VERSION AS OF 987654321;
```

Here, `987654321` represents an Iceberg snapshot ID, not a sequential transaction version.

Querying by timestamp:

```sql
SELECT *
FROM lake.finance.transactions
TIMESTAMP AS OF '2026-12-01 10:00:00';
```

Inspecting snapshot history:

```sql
SELECT
    snapshot_id,
    committed_at,
    operation,
    summary
FROM lake.finance.transactions.snapshots
ORDER BY committed_at DESC;
```

Rolling back to a historical snapshot:

```sql
CALL lake.system.rollback_to_snapshot(
    'finance.transactions',
    987654321
);
```

A rollback should be carefully coordinated with active writers and downstream consumers.

### 8.3 Delta Lake time travel

```sql
SELECT *
FROM finance.transactions
VERSION AS OF 103;
```

Using a timestamp:

```sql
SELECT *
FROM finance.transactions
TIMESTAMP AS OF '2026-12-01 10:00:00';
```

Inspecting history:

```sql
DESCRIBE HISTORY finance.transactions;
```

Restoring a previous table version:

```sql
RESTORE TABLE finance.transactions
TO VERSION AS OF 103;
```

A restore creates a new transaction reflecting the restored state. Downstream incremental consumers must account for the changes introduced by the restore.

### 8.4 Hudi time travel

Using a compatible Spark SQL and Hudi integration:

```sql
SELECT *
FROM finance.transactions
TIMESTAMP AS OF '2026-12-01 10:00:00';
```

Hudi also supports incremental consumption based on timeline instants and CDC queries for supported configurations.

This is useful when a downstream warehouse requires only changed records rather than a complete table refresh.

### 8.5 Production considerations

Historical versions are not retained indefinitely by default.

| Format     | Maintenance mechanism                              |
| ---------- | -------------------------------------------------- |
| Iceberg    | Snapshot expiration and orphan-file removal        |
| Delta Lake | VACUUM and transaction-log retention               |
| Hudi       | Cleaner policies, timeline archival and savepoints |

Retention must account for the longest-running query, disaster recovery requirements, incremental consumer downtime, regulatory obligations, and historical reproducibility.

For example:

| Data category              | Illustrative retention                       |
| -------------------------- | -------------------------------------------- |
| Temporary staging tables   | 7 days                                       |
| Standard analytical tables | 30 days                                      |
| Critical financial tables  | 90 days                                      |
| Regulatory audit history   | According to legal and business requirements |

Time travel is not a substitute for disaster recovery backups. If the storage bucket and catalog are permanently lost, the historical versions may also be lost.

[data-warehouse-diagram:open-table-retention]

## 9. How does schema evolution work?

Schema evolution allows a table's logical structure to change without necessarily recreating the entire dataset.

Consider an orders table with 10 TB of historical records.

Original schema:

```text
order_id      BIGINT
customer_id   BIGINT
amount        DECIMAL(12,2)
order_date    DATE
```

New requirements introduce:

```text
payment_method   STRING
discount_amount  DECIMAL(12,2)
```

Rewriting 10 TB simply to introduce two nullable columns would be inefficient.

Open table formats can handle many such changes through metadata.

### 9.1 Apache Iceberg schema evolution

Iceberg assigns stable identifiers to columns.

| Field ID | Original name | Data type     |
| -------- | ------------- | ------------- |
| 1        | order_id      | BIGINT        |
| 2        | customer_id   | BIGINT        |
| 3        | amount        | DECIMAL(12,2) |
| 4        | order_date    | DATE          |

Suppose `amount` is renamed to `order_amount`.

| Field ID | New name     | Data type     |
| -------- | ------------ | ------------- |
| 1        | order_id     | BIGINT        |
| 2        | customer_id  | BIGINT        |
| 3        | order_amount | DECIMAL(12,2) |
| 4        | order_date   | DATE          |

The field ID remains unchanged.

[data-warehouse-diagram:open-table-schema-ids]

Consequently, compatible readers can associate historical data with the renamed logical column.

Supported Spark SQL examples:

```sql
ALTER TABLE lake.sales.orders
ADD COLUMN payment_method STRING;
```

```sql
ALTER TABLE lake.sales.orders
RENAME COLUMN amount TO order_amount;
```

```sql
ALTER TABLE lake.sales.orders
DROP COLUMN payment_method;
```

```sql
ALTER TABLE lake.sales.orders
ALTER COLUMN order_amount TYPE DECIMAL(18,2);
```

Iceberg supports metadata-based schema operations such as adding, dropping, renaming, reordering, and permitted type promotions.

Stable field IDs also prevent a newly added column from accidentally inheriting the historical values of a previously dropped column with the same name.

### 9.2 Delta Lake schema evolution

Delta provides schema enforcement and controlled schema evolution.

For example, Spark can append a DataFrame containing additional columns:

```python
(
    incoming_df.write
    .format("delta")
    .mode("append")
    .option("mergeSchema", "true")
    .save("s3://lake/orders")
)
```

Delta also supports column mapping, which enables certain rename and drop operations without rewriting the physical Parquet files.

However, enabling column mapping introduces protocol compatibility requirements. Older readers, streaming jobs, or connectors may require upgrades or configuration changes.

### 9.3 Apache Hudi schema evolution

Hudi supports compatible schema changes, including adding nullable fields and supported type promotions.

Support for more complex changes depends on the Hudi release, table configuration, and query engine.

For production systems, changes such as renaming fields, changing record-key definitions, or making incompatible type changes should be validated explicitly rather than automatically accepted.

### 9.4 Which schema changes should be allowed?

| Schema change               | Recommended handling                    |
| --------------------------- | --------------------------------------- |
| Add nullable column         | Allow after compatibility checks        |
| INT to BIGINT               | Generally allow if supported            |
| Increase decimal precision  | Generally allow if supported            |
| Rename column               | Coordinate with consumers               |
| Drop unused column          | Require approval and impact analysis    |
| STRING to INT               | Validate and migrate                    |
| Nullable to mandatory       | Backfill and validate first             |
| Change primary business key | Controlled migration                    |
| Change semantic meaning     | Create a new column or contract version |

Even when the table format supports a metadata-only change, downstream applications may still fail.

For example, renaming `amount` to `order_amount` can break a Power BI report that explicitly references the old column.

### 9.5 Production schema evolution workflow

I would maintain a centralized schema registry, data contracts, compatibility tests, version-controlled DDL, and an approval process for breaking changes.

Automatic schema evolution should generally be disabled or tightly controlled for critical financial datasets.

[data-warehouse-diagram:open-table-schema-governance]

## 10. How do open table formats support partition evolution?

Partition evolution refers to changing the physical partitioning strategy of an existing table as its size and access patterns change.

Consider a table that initially receives 100 MB per day.

Monthly partitioning might be sufficient.

Two years later, ingestion increases to 500 GB per day.

Monthly partitioning now creates very large logical partitions, making daily filtering less efficient.

### 10.1 Traditional Hive-style partitioning

A table may be organized as:

```text
orders/
    year=2026/month=10/day=10/
    year=2026/month=11/day=10/
    year=2026/month=12/day=10/
```

Changing to daily partitioning generally requires modifying the table definition and reorganizing data.

Queries may also depend on explicit partition columns.

```sql
SELECT *
FROM orders
WHERE year = 2026
  AND month = 12
  AND day = 10;
```

This tightly couples the query with the physical storage layout.

### 10.2 Apache Iceberg hidden partitioning

Iceberg allows partition values to be derived automatically from source columns.

For example:

```sql
CREATE TABLE lake.sales.orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_ts TIMESTAMP,
    amount DECIMAL(18,2)
)
USING iceberg
PARTITIONED BY (months(order_ts));
```

The user queries the business column directly:

```sql
SELECT *
FROM lake.sales.orders
WHERE order_ts >= TIMESTAMP '2026-12-10 00:00:00'
  AND order_ts < TIMESTAMP '2026-12-11 00:00:00';
```

Iceberg translates the predicate into applicable partition filters during scan planning.

The user does not need to maintain separate `year`, `month`, and `day` columns.

### 10.3 Iceberg partition evolution

As ingestion increases, change monthly partitioning to daily partitioning.

```sql
ALTER TABLE lake.sales.orders
REPLACE PARTITION FIELD months(order_ts)
WITH days(order_ts);
```

[data-warehouse-diagram:open-table-partition-evolution]

Historical files need not be rewritten immediately. Readers plan scans using each file's corresponding partition specification.

Iceberg maintains identifiers for different partition specifications. This allows older and newer layouts to coexist in the same table.

Additional partition transforms include:

| Transform | Example                      |
| --------- | ---------------------------- |
| Year      | `years(order_ts)`            |
| Month     | `months(order_ts)`           |
| Day       | `days(order_ts)`             |
| Hour      | `hours(order_ts)`            |
| Bucket    | `bucket(32, customer_id)`    |
| Truncate  | `truncate(4, customer_name)` |
| Identity  | `region`                     |

### Example: Introducing bucketing

Suppose queries increasingly filter by customer ID.

```sql
ALTER TABLE lake.sales.orders
ADD PARTITION FIELD bucket(32, customer_id);
```

Future writes can use the updated partition specification.

Historical files retain their original specification until they are rewritten.

### Important consideration

Metadata-only partition evolution avoids an immediate rewrite, but it does not automatically improve historical file organization.

If old monthly partitions are frequently queried by day, rewriting historical files into the new specification may still be beneficial.

Also, dynamic partition overwrite semantics can change when the partition specification changes. Existing overwrite pipelines must be reviewed carefully.

### 10.4 Delta Lake partition evolution

Traditional Delta partitioning does not provide the same mixed-partition-specification model as Iceberg.

Changing traditional partition columns generally involves rewriting or recreating the physical layout.

However, Delta Lake provides liquid clustering, which supports evolving clustering keys.

```sql
CREATE TABLE orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_ts TIMESTAMP,
    amount DECIMAL(18,2)
)
USING DELTA
CLUSTER BY (customer_id, order_ts);
```

Later:

```sql
ALTER TABLE orders
CLUSTER BY (order_ts);
```

Existing files do not all need to be rewritten immediately when clustering keys change. Subsequent clustering operations can reorganize eligible data.

Liquid clustering is a flexible alternative to rigid partitioning, but it is not equivalent to Iceberg's partition-spec evolution. It also introduces table feature compatibility requirements.

[data-warehouse-diagram:open-table-delta-clustering]

### 10.5 Apache Hudi partition evolution

Hudi commonly organizes records using partition paths.

For example:

```text
region=IN/date=2026-12-01/
region=IN/date=2026-12-02/
```

Changing the partition-path strategy may affect indexes, record placement, update routing, and downstream consumers.

For substantial changes, I would generally create a new partition layout, rewrite or migrate the data, validate it, and switch consumers to the new table.

Hudi clustering can optimize the organization of files, but it should not be confused with Iceberg's native partition-spec evolution.

**Interview conclusion:** Iceberg is especially attractive when partitioning requirements are expected to evolve over the lifetime of a large analytical dataset.

## 11. How do open table formats handle concurrent reads and writes?

A production lakehouse may have many independent workloads accessing the same table.

For example:

| Workload          | Operation            |
| ----------------- | -------------------- |
| Flink             | Continuous ingestion |
| Spark             | CDC MERGE            |
| Trino             | Ad hoc SELECT        |
| Redshift          | BI queries           |
| Spark maintenance | File compaction      |
| Airflow backfill  | Historical updates   |

Without transactional coordination, these workloads could overwrite each other's changes or read inconsistent data.

Open table formats address this through multi-version concurrency control (MVCC), optimistic concurrency control (OCC), and format-specific coordination mechanisms.

### 11.1 Multi-Version Concurrency Control (MVCC)

MVCC allows multiple logical table versions to exist simultaneously.

Readers select a committed version, while writers prepare a new version.

Reader A continues using snapshot 100, even though the writer publishes snapshot 101 during query execution.

Reader B starts after the commit and can read snapshot 101.

This enables analytics and ingestion to run concurrently without readers observing partially written files.

[data-warehouse-diagram:open-table-mvcc]

### 11.2 Optimistic Concurrency Control (OCC)

OCC allows writers to perform work without exclusively locking the entire table for the duration of their operations.

The transaction is validated at commit time.

Consider two Spark jobs.

[data-warehouse-diagram:open-table-occ]

The numbers 100, 101 and 102 in this concurrency illustration are logical version labels, not ordered Iceberg snapshot IDs. The catalog must validate whether a retry can safely preserve both writers' changes.

### Case 1: Independent append operations

Writer A inserts January transactions.

Writer B inserts February transactions.

Both operations can generally succeed after commit coordination and any necessary metadata retry.

### Case 2: Conflicting updates

Writer A updates:

```sql
UPDATE orders
SET amount = 500
WHERE order_id = 101;
```

Writer B updates:

```sql
UPDATE orders
SET amount = 900
WHERE order_id = 101;
```

Depending on the format, isolation level, and engine, one operation may fail validation or require recomputation against the newly committed table state.

The conflict should not be resolved by blindly overwriting another writer's changes.

### 11.3 Iceberg concurrency

Iceberg coordinates concurrent writes through atomic catalog commits and transaction validation.

It distinguishes between:

- **Metadata commit conflicts:** Another writer changed the current metadata reference. The operation may be safely rebased and retried.
- **Data conflicts:** Another transaction modified files or rows relevant to the operation. The transaction may need to be aborted and replanned.

Supported row-level operations can use serializable or snapshot isolation, subject to engine capabilities and table properties.

Serializable isolation performs stronger validation against concurrent changes, while snapshot isolation may permit more concurrent operations at the expense of weaker guarantees for certain conflicts.

Example:

```sql
ALTER TABLE lake.sales.orders
SET TBLPROPERTIES (
    'write.merge.isolation-level' = 'serializable'
);
```

This is particularly valuable for concurrent CDC and backfill workloads.

### 11.4 Delta Lake concurrency

Delta writers validate their changes against transactions committed since the version they originally read.

Potential conflicts arise when concurrent jobs read, add, remove, or rewrite overlapping data, or modify the table schema.

Where supported, row-level concurrency can reduce unnecessary file-level conflicts. This capability depends on the runtime and enabled table features.

An important consideration is the storage-specific commit implementation.

Two engines may individually support Delta Lake but use incompatible commit-coordination methods. Their concurrent writes may therefore be unsafe despite both understanding the transaction log.

### 11.5 Hudi concurrency

Hudi distinguishes writers, readers, and background table services.

It supports concurrency models including:

| Mode                     | Description                                                                   |
| ------------------------ | ----------------------------------------------------------------------------- |
| Single writer            | One coordinated writer owns table mutations                                   |
| Optimistic concurrency   | Multiple writers validate conflicting operations                              |
| Non-blocking concurrency | Supported configurations allow concurrent writes with record-merging behavior |

Distributed lock providers can coordinate timeline actions and commits. Depending on the deployment, these may use DynamoDB, ZooKeeper, or other supported mechanisms.

Hudi also needs coordination between ingestion, cleaning, compaction, clustering, and indexing services.

Otherwise, a compaction operation could conflict with an active writer modifying the same file groups.

### 11.6 Production concurrency strategies

| Scenario                     | Recommended approach                                |
| ---------------------------- | --------------------------------------------------- |
| Multiple append pipelines    | Allow compatible concurrent writes                  |
| Continuous CDC updates       | Establish a designated mutation owner               |
| Large historical backfill    | Isolate affected dates and validate source versions |
| Schema changes               | Coordinate through a deployment process             |
| Compaction                   | Use a designated maintenance service                |
| Conflicting MERGE operations | Partition or serialize workloads                    |
| Warehouse BI queries         | Prefer read-only access to shared tables            |
| Unknown commit outcome       | Reconcile transaction status before retrying        |

I would also use bounded retries with exponential backoff, idempotent batch identifiers, transaction monitoring, and application-level CDC sequence validation.

## 12. How would multiple query engines access the same dataset?

One of the biggest advantages of open table formats is that a dataset can be physically stored once and accessed through multiple compute engines.

Consider an AWS-based architecture using Apache Iceberg.

Recommended starting architecture: designated write services and multiple read engines using shared catalog metadata and object storage.

[data-warehouse-diagram:open-table-multi-engine]

### 12.1 Step 1: Establish a shared catalog

The shared catalog ensures compatible engines discover the same logical table and authoritative metadata.

I would define:

```text
Catalog authority: AWS Glue (same AWS account and region)
Engine-local catalog alias: lake
Namespace: sales
Table: orders
Storage: s3://enterprise-lake/sales/orders/
Format: Apache Iceberg
```

Using independent catalogs to manage the same table location can create conflicting metadata histories.

For Iceberg, I would ensure all authorized writers use the same catalog commit authority.

For Delta and Hudi, shared discovery alone is insufficient; engines must also respect the authoritative log or timeline and its coordination protocol.

[data-warehouse-diagram:open-table-commit-authority]

### 12.2 Step 2: Configure Spark for table creation and writing

Illustrative Spark configuration using Iceberg and AWS Glue:

```python
from pyspark.sql import SparkSession

spark = (
    SparkSession.builder
    .appName("EnterpriseLakehouse")
    .config("spark.sql.extensions", "org.apache.iceberg.spark.extensions.IcebergSparkSessionExtensions")
    .config("spark.sql.catalog.lake", "org.apache.iceberg.spark.SparkCatalog")
    .config("spark.sql.catalog.lake.catalog-impl", "org.apache.iceberg.aws.glue.GlueCatalog")
    .config("spark.sql.catalog.lake.io-impl", "org.apache.iceberg.aws.s3.S3FileIO")
    .config("spark.sql.catalog.lake.client.region", "ap-south-1")
    .config("spark.sql.catalog.lake.warehouse", "s3://enterprise-lake/")
    .config("spark.sql.session.timeZone", "UTC")
    .getOrCreate()
)
```

The flattened Spark builder is repaired with explicit Glue region and UTC session time zone. The deployment still needs compatible Iceberg/Spark/AWS libraries, identities, Glue namespace creation and storage permissions. lake is the local catalog alias: Spark and Trino must resolve it to the same AWS account, region and Glue table authority; use a lake.properties catalog file for the shown Trino names. These snippets are independent examples, not one migration script to execute in sequence. All monetary examples assume one approved currency/book and global business keys, with validated typed non-null required amounts unless a diagnostic explicitly reports missing values.

Create the table:

```sql
CREATE TABLE lake.sales.orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_ts TIMESTAMP,
    amount DECIMAL(18,2),
    status STRING,
    source_sequence BIGINT
)
USING iceberg
PARTITIONED BY (days(order_ts))
TBLPROPERTIES (
    'format-version' = '2',
    'write.target-file-size-bytes' = '536870912'
);
```

Insert records:

```sql
INSERT INTO lake.sales.orders
VALUES (
    101,
    1001,
    TIMESTAMP '2026-12-13 10:00:00',
    1500.00,
    'COMPLETED',
    10001
);
```

I deliberately use Iceberg format version 2 in this example as a conservative interoperability baseline. A newer version may be appropriate once all participating engines have been validated.

### 12.3 Step 3: Configure Trino

An illustrative Trino catalog configuration:

```ini
connector.name=iceberg
iceberg.catalog.type=glue
hive.metastore.glue.region=ap-south-1
fs.native-s3.enabled=true
s3.region=ap-south-1
```

Trino then queries the table directly.

```sql
SELECT status, COUNT(*) AS order_count,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
       COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM lake.sales.orders
GROUP BY status;
```

The Iceberg connector performs the required metadata interpretation, partition pruning, and supported delete processing. Trino supports both reading and writing Iceberg tables, subject to connector capabilities.

### 12.4 Step 4: Configure Amazon Redshift

Create an external schema associated with the Glue database:

```sql
CREATE EXTERNAL SCHEMA lake_sales
FROM DATA CATALOG
DATABASE 'sales'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftLakeRole'
REGION 'ap-south-1';
```

Query the Iceberg table:

```sql
SELECT DATE_TRUNC('month', order_ts) AS month,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS revenue,
       COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM lake_sales.orders
WHERE status = 'COMPLETED'
GROUP BY 1;
```

Redshift can combine external lakehouse data with native warehouse tables.

```sql
-- dim_customer must have one approved current row per global customer key.
SELECT COALESCE(c.customer_segment, 'UNKNOWN') AS customer_segment,
       CASE WHEN COUNT(*) = COUNT(o.amount) THEN SUM(o.amount) END AS revenue,
       COUNT(*) - COUNT(o.amount) AS missing_amount_rows,
       SUM(CASE WHEN c.customer_id IS NULL OR c.customer_segment IS NULL THEN 1 ELSE 0 END)
           AS unknown_attribution_rows
FROM lake_sales.orders o
LEFT JOIN warehouse.dim_customer c ON o.customer_id = c.customer_id
WHERE o.status = 'COMPLETED'
GROUP BY COALESCE(c.customer_segment, 'UNKNOWN');
```

Redshift also provides supported Iceberg writes; deployed instance/workgroup, catalog, format and operation support must be checked rather than treating every external schema as a universal write interface. [Redshift Iceberg capabilities](https://docs.aws.amazon.com/prescriptive-guidance/latest/apache-iceberg-on-aws/working-with-iceberg-tables-by-using-amazon-redshift.html).

### 12.5 Step 5: Integrate Snowflake

Snowflake can access Iceberg tables stored in external object storage through suitable catalog integrations and storage-access configurations.

A typical implementation includes:

1. Configure an external volume or supported credential mechanism.
2. Configure the external catalog integration.
3. Register or discover the Iceberg table.
4. Configure metadata synchronization or refresh as applicable.
5. Grant access to analytical workloads.

Once registered, the table can be queried using Snowflake SQL.

```sql
SELECT status,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
       COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM sales.orders_iceberg
GROUP BY status;
```

Snowflake supports eligible externally managed Iceberg writes through configured REST/Glue catalog integrations. A registered Snowflake name alone does not prove compatible DML, storage access or multi-writer behavior. [Externally managed write support](https://docs.snowflake.com/en/user-guide/tables-iceberg-externally-managed-writes).

### 12.6 Step 6: Integrate Google BigQuery

BigQuery provides Iceberg integration through external and managed table options.

The two ownership models must be distinguished.

| Model                            | Ownership                                          |
| -------------------------------- | -------------------------------------------------- |
| Externally managed Iceberg table | External services manage table metadata and writes |
| BigQuery-managed Iceberg table   | BigQuery manages the table and its writes          |

Compatible engines may read BigQuery-managed Iceberg tables, but external engines must not independently modify files belonging to tables whose write lifecycle is owned by BigQuery.

BigQuery also supports Delta Lake external integration. The Hudi BigQuery manifest integration is limited to supported hive-style COW or read-optimized MOR tables: it publishes base-file manifests and does not merge uncompacted MOR logs into a latest snapshot. Track manifest refresh and compaction freshness. [Hudi BigQuery integration](https://hudi.apache.org/docs/gcp_bigquery/). BigQuery-managed Iceberg ingestion can use supported BigQuery APIs/connectors while preserving BigQuery ownership; this does not authorize another engine to rewrite managed objects or independently commit table metadata. [Managed Iceberg lifecycle](https://docs.cloud.google.com/bigquery/docs/biglake-iceberg-tables-in-bigquery).

### 12.7 Cross-engine compatibility overview

| Engine          | Iceberg                           | Delta Lake           | Hudi                           |
| --------------- | --------------------------------- | -------------------- | ------------------------------ |
| Spark           | Read/write                        | Read/write           | Read/write                     |
| Flink           | Read/write                        | Connector-dependent  | Read/write                     |
| Trino           | Read/write                        | Read/write           | Primarily read                 |
| Amazon Redshift | Read and supported writes         | External integration | Supported external integration |
| Snowflake       | Read and supported writes         | External integration | Integration-dependent          |
| BigQuery        | External reads and managed writes | External reads       | Supported manifest-based reads |

This is a high-level capability matrix, not a guarantee that all DDL, DML, concurrency modes, file types, and table features are interoperable.

The exact engine version, catalog implementation, table protocol, deployment region, and storage configuration must be checked before production deployment.

[data-warehouse-diagram:open-table-warehouses]

## 13. What challenges arise when multiple engines have different write capabilities?

This is one of the most important challenges in enterprise lakehouse architecture.

**Supporting the same table format does not mean that two engines support the same operations, features, isolation guarantees, or commit mechanisms.**

A table may be readable by five engines but safely writable by only two.

### 13.1 Different table-format versions

Suppose an organization has the following illustrative environment.

| Engine              | Supported Iceberg versions |
| ------------------- | -------------------------- |
| Spark               | V1, V2, V3                 |
| Flink               | V1, V2                     |
| Trino deployment    | V1, V2                     |
| Warehouse connector | V1, V2                     |

If Spark upgrades a shared table to format version 3, some of the other engines may no longer support it.

A similar problem occurs when Delta Lake enables newer reader or writer protocol features.

### Solution

Maintain a centralized compatibility matrix and establish an approved table-format version for each shared dataset.

For example:

```yaml
table: sales.orders

format: iceberg
format_version: 2
file_format: parquet

allowed_readers:
  - spark
  - flink
  - trino
  - redshift

allowed_writers:
  - spark_cdc

maintenance_owner:
  - spark_maintenance

allow_protocol_upgrade: false
```

This YAML is an illustrative governance contract, not an installed engine ACL or an automatically enforced table property. Implement its restrictions through real catalog/storage permissions and release controls. Any protocol upgrade should be treated as a coordinated production deployment rather than an individual team's configuration change.

[data-warehouse-diagram:open-table-capability-gate]

### 13.2 Different support for deletes and updates

Consider an Iceberg table initially containing:

| order_id | amount |
| -------- | ------ |
| 101      | 500    |
| 102      | 800    |
| 103      | 900    |

A writer deletes order 102 using a supported delete-file mechanism.

The underlying original Parquet file may still contain all three records.

A compatible Iceberg reader applies the delete metadata and returns:

| order_id | amount |
| -------- | ------ |
| 101      | 500    |
| 103      | 900    |

However, an incompatible reader that simply scans the raw Parquet file may incorrectly return the deleted record.

[data-warehouse-diagram:open-table-delete-aware]

For the supplied example, a compatible reader applies the deletion of order 102 and totals ₹500 + ₹900 = ₹1,400. A raw Parquet scan can return the stale ₹800 row too, incorrectly totaling ₹2,200.

### Solution

Use only format-aware, feature-compatible connectors.

Never treat the physical storage location of a transactional table as an ordinary directory of Parquet files.

For example, avoid:

```python
spark.read.parquet("s3://lake/orders/")
```

Instead:

```python
spark.read.format("iceberg").load("lake.sales.orders")
```

This is especially important for financial reporting, customer deletion requests, and regulatory compliance.

### 13.3 Different commit mechanisms

Consider two engines writing an Iceberg table.

Engine A uses AWS Glue Catalog.

Engine B independently manages the same S3 table location through a separate catalog.

Both engines could publish different metadata histories.

The result may be:

- Lost updates.
- Divergent snapshots.
- Incorrect query results.
- Unreferenced files.
- Data corruption risks.

### Solution

Use one authoritative catalog and a common commit-coordination mechanism for the table.

For Delta Lake, ensure every writer uses a compatible transaction-log commit implementation.

For Hudi, ensure writers and background services use compatible timeline, lock, and record-merging configurations.

Catalog synchronization or file-format compatibility alone does not establish safe multi-writer behavior.

### 13.4 Different SQL semantics

Two engines may implement the same SQL operation differently.

Consider:

```sql
MERGE INTO orders t
USING incoming_orders s
ON t.order_id = s.order_id

WHEN MATCHED THEN
    UPDATE SET amount = s.amount

WHEN NOT MATCHED THEN
    INSERT (order_id, amount)
    VALUES (s.order_id, s.amount);
```

Differences may arise around:

- Multiple matching source records.
- NULL comparisons.
- Implicit data type conversion.
- Decimal precision.
- Timestamp handling.
- UPDATE and DELETE behavior.
- Transaction isolation.
- Schema enforcement.

For example, Spark and a warehouse engine may interpret a timestamp without timezone information differently.

This can create discrepancies in daily financial totals or partition placement.

### Solution

Define standardized business semantics, explicit data types, a canonical timezone, and deterministic deduplication rules.

Maintain cross-engine integration tests.

For financial calculations, use appropriate decimal types rather than floating-point data types.

### 13.5 Different record-merging semantics

Consider two incoming CDC events.

| Order ID | Status     | Source sequence | Arrival order |
| -------- | ---------- | --------------- | ------------- |
| 101      | COMPLETED  | 105             | First         |
| 101      | PROCESSING | 104             | Second        |

The second event arrives later but represents an older source state.

A writer that blindly updates records according to arrival order incorrectly changes the order status to `PROCESSING`.

A writer that understands source sequencing preserves `COMPLETED`.

### Solution

Every writer must follow the same business-level record-merging rules.

Example:

```sql
MERGE INTO lake.sales.orders t
USING staging_orders s ON t.order_id = s.order_id
WHEN MATCHED AND s.source_sequence > t.source_sequence THEN UPDATE SET
    customer_id = s.customer_id, order_ts = s.order_ts,
    status = s.status, amount = s.amount, source_sequence = s.source_sequence
WHEN NOT MATCHED THEN INSERT (
    order_id, customer_id, order_ts, amount, status, source_sequence
) VALUES (
    s.order_id, s.customer_id, s.order_ts, s.amount, s.status, s.source_sequence
);
```

The repaired MERGE writes all six columns from the earlier Iceberg schema, including customer_id and order_ts on inserts and updates. Deduplicate staging to one authoritative full row per business key, require comparable non-null source/target sequences and reject conflicting payloads at equal versions. The SQL illustrates upserts only; coordinate writers and retain delete-version evidence for delete/recreate handling.

Delete operations require additional care. If an order is physically deleted, an older replayed insert could recreate it. A durable tombstone or separate sequence-tracking mechanism can prevent this.

ACID transactions protect transaction integrity, but they do not automatically guarantee correct business-level CDC ordering.

[data-warehouse-diagram:open-table-cdc-order]

### 13.6 Conflicts between ingestion and compaction

Consider a continuously updated 100 TB Iceberg table.

At the same time:

- Flink writes new records.
- Spark applies CDC updates.
- A maintenance job rewrites small files.
- A backfill rewrites historical records.

The compaction job might attempt to replace files modified by another writer.

This can cause transaction failures, wasted compute, and retries.

### Solution

I would designate a single maintenance owner, use incremental compaction, avoid unnecessarily rewriting actively updated partitions, and coordinate overlapping workloads.

Maintenance schedules should be based on observed file sizes, delete-file accumulation, query performance, and workload patterns.

[data-warehouse-diagram:open-table-maintenance-conflict]

### 13.7 Metadata caching and freshness

Different engines can cache metadata for different durations.

Suppose:

| Engine      | Visible table version |
| ----------- | --------------------- |
| Spark       | 105                   |
| Trino       | 105                   |
| Warehouse A | 104                   |
| Warehouse B | 103                   |

Every engine may return a consistent result for its selected version, but their results differ because the snapshots differ.

This creates problems when business users compare dashboards across systems.

### Solution

I would establish:

- Metadata refresh SLAs.
- Maximum permitted snapshot lag.
- Automated freshness checks.
- Snapshot-aware reconciliation.
- Explicit snapshot pinning for reproducible reports, where supported.

Iceberg snapshot identifiers are opaque and table-scoped; do not subtract numeric IDs to calculate lag. Track table identity, snapshot ancestry, commit/source time and the approved release manifest. For critical financial close processes, every participating engine should query the same approved snapshot or equivalent published data version.

[data-warehouse-diagram:open-table-freshness]

### 13.8 Different security and governance capabilities

Suppose a Snowflake user can access only masked customer data.

The same user has direct permission to read the underlying S3 bucket through Spark.

The user could bypass Snowflake masking by accessing the physical files.

### Solution

Use centralized identity management, restricted object-storage permissions, catalog-aware authorization, consistent access policies, and approved service identities.

The open table format manages table state. It does not automatically provide identical row-level security or column masking across all engines.

[data-warehouse-diagram:open-table-governance]

## 14. How would I design a safe multi-engine write architecture?

There are three common approaches.

### 14.1 Model A: Single writer, multiple readers

[data-warehouse-diagram:open-table-single-writer]

Advantages:

- Simplified transaction management.
- Consistent business rules.
- Lower risk of incompatible writes.
- Easier schema governance.
- Easier incident recovery.

Disadvantages:

- Dependency on the designated writer service.
- Less flexibility for individual teams.
- Potential ingestion bottleneck if the service is poorly designed.

This would be my default architecture for business-critical enterprise datasets.

A single logical writer service can still use distributed Spark executors and parallel processing. It does not imply processing all data on one machine.

### 14.2 Model B: Multiple coordinated writers

[data-warehouse-diagram:open-table-multi-writer]

Advantages:

- Greater flexibility.
- Multiple ingestion technologies.
- Independent team delivery.
- Support for different processing workloads.

Disadvantages:

- More complex conflict handling.
- Higher risk of incompatible features.
- More demanding operational testing.
- Difficult ownership and debugging.

I would adopt this model only after validating interoperability and business-level correctness.

### 14.3 Model C: Separate write tables with consolidated publishing

[data-warehouse-diagram:open-table-consolidation]

Advantages:

- Independent ingestion pipelines.
- Reduced write conflicts.
- Centralized business rules.
- Easier quality validation and replay.

Disadvantages:

- Additional intermediate storage.
- Extra processing.
- Potential increase in end-to-end latency.

This is useful when multiple source systems require independent ingestion but cannot safely mutate the same final table.

| Design criterion       | Single writer | Multiple writers     | Consolidated publishing |
| ---------------------- | ------------- | -------------------- | ----------------------- |
| Operational simplicity | High          | Low                  | Medium                  |
| Engine flexibility     | Medium        | High                 | High                    |
| Write-conflict risk    | Low           | High                 | Low                     |
| Additional storage     | Low           | Low                  | Medium                  |
| Additional latency     | Low           | Low when uncontended | Medium                  |
| Governance complexity  | Low           | High                 | Medium                  |

## 15. How would you maintain open table formats in production?

Unlike fully managed native warehouse tables, open tables may require the platform team to manage portions of the physical optimization lifecycle.

### 15.1 Small-file management

For the following file-count illustration, use exactly 1 TiB of physical data per day, not one decimal TB.

[data-warehouse-diagram:open-table-small-files]

| Average file size | Files/day for 1 TiB |
| --- | --- |
| 1 MiB | 1,048,576 |
| 16 MiB | 65,536 |
| 128 MiB | 8,192 |
| 256 MiB | 4,096 |
| 512 MiB | 2,048 |
| 1,024 MiB | 1,024 |

At 512 MiB/file, this gives 61,440 files in thirty days. Counts assume uniform physical file sizes and omit partition/metadata overhead.

One million small files per day can introduce substantial metadata overhead, storage API requests, excessive task scheduling, and inefficient scans.

I would initially benchmark file sizes between 128 MiB and 512 MiB for analytical workloads, adjusting them for partition sizes, query patterns, and ingestion frequency.

### Iceberg maintenance

```sql
CALL lake.system.rewrite_data_files(
    table => 'sales.orders'
);
```

```sql
CALL lake.system.rewrite_manifests(
    table => 'sales.orders'
);
```

### Delta Lake maintenance

```sql
OPTIMIZE sales.orders;
```

```sql
VACUUM sales.orders RETAIN 168 HOURS;
```

The retention value is illustrative. Seven days may be insufficient for some production workloads.

### Hudi maintenance

Hudi uses table services including compaction, clustering, cleaning, and metadata maintenance.

For MOR tables, compaction frequency should balance ingestion efficiency against query freshness and read performance.

### 15.2 Snapshot expiration

Retaining every historical version indefinitely increases storage and metadata costs.

Iceberg example:

```sql
CALL lake.system.expire_snapshots(
    table => 'sales.orders',
    older_than => TIMESTAMP '2026-11-13 00:00:00',
    retain_last => 100
);
```

Orphan-file removal must also be performed carefully.

Deleting files before active writers, long-running readers, or delayed incremental consumers no longer need them can lead to failures and possible data loss.

I would not use independent object-storage lifecycle rules to delete active transactional table files solely based on object age.

[data-warehouse-diagram:open-table-maintenance]

### 15.3 Monitoring

I would establish table-level monitoring covering the following metrics.

| Metric                       | What it indicates                     |
| ---------------------------- | ------------------------------------- |
| Average file size            | Physical storage efficiency           |
| Number of data files         | Scan and metadata overhead            |
| Number of delete files       | Read-time merge overhead              |
| Snapshot count               | Metadata and retention growth         |
| Commit latency               | Transaction performance               |
| Commit conflict rate         | Writer contention                     |
| Compaction backlog           | Maintenance health                    |
| Metadata refresh lag         | Cross-engine freshness                |
| Query planning time          | Metadata efficiency                   |
| Data freshness               | End-to-end ingestion SLA              |
| Orphan-file volume           | Failed writes and storage waste       |
| Cross-engine result mismatch | Correctness or compatibility problems |

Illustrative operational targets:

| Metric                              | Initial target              |
| ----------------------------------- | --------------------------- |
| Data freshness                      | Under 5 minutes             |
| Commit success rate                 | Above 99.9%                 |
| Snapshot lag across serving engines | Under 5 minutes             |
| Average analytical file size        | 128–512 MiB                 |
| Query result mismatch               | Zero unexplained mismatches |
| Failed compaction jobs              | Alert and investigate       |

These are example engineering targets, not universal defaults.

## 16. How would you test multi-engine interoperability?

Before authorizing an engine to access a shared production table, I would run a compatibility test suite.

| Test case                      | Expected outcome                              |
| ------------------------------ | --------------------------------------------- |
| Spark creates table            | All approved readers discover it              |
| Spark inserts records          | Identical record counts                       |
| Flink appends records          | Correct visibility after commit               |
| Spark updates records          | Updated values across engines                 |
| Spark deletes records          | Deleted records absent everywhere             |
| Concurrent append operations   | No lost or duplicate transactions             |
| Concurrent conflicting updates | Correct conflict handling                     |
| Add nullable column            | Compatible readers continue working           |
| Rename column                  | Expected metadata and consumer behavior       |
| Partition evolution            | Correct reads across old and new layouts      |
| File compaction                | Logical results remain unchanged              |
| Snapshot rollback              | Correct historical state                      |
| Writer crash before commit     | No partially committed records                |
| Writer crash after commit      | Retry does not duplicate committed data       |
| Metadata refresh delay         | Alert when freshness SLA is violated          |
| Protocol upgrade               | Unsupported clients are identified or blocked |

For data validation, I would compare record counts, distinct business keys, aggregate measures, canonicalized checksums, null counts, and sampled record-level results.

Example reconciliation query:

```sql
SELECT COUNT(*) AS total_records,
       COUNT(DISTINCT order_id) AS distinct_orders,
       COUNT(*) - COUNT(order_id) AS missing_order_ids,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
       COUNT(*) - COUNT(amount) AS missing_amount_rows,
       MIN(order_ts) AS earliest_order, MAX(order_ts) AS latest_order
FROM sales.orders
WHERE order_ts >= TIMESTAMP '2026-12-01 00:00:00'
  AND order_ts < TIMESTAMP '2026-12-02 00:00:00';
```

The repaired reconciliation keeps unknown amounts visible as NULL with a count, and reports missing business IDs rather than letting COUNT(DISTINCT) hide them. Compare the same approved table identity, snapshot, timestamp precision/time zone and single currency in every engine. Counts and sums alone do not establish record equality. This should be executed against equivalent snapshots in each participating engine.

Matching results for a single query are not sufficient to certify interoperability. Updates, deletes, schema changes, failure recovery, and concurrent operations must also be tested.

[data-warehouse-diagram:open-table-interoperability]

## 17. How would you choose between Iceberg, Delta Lake, and Hudi?

### 17.1 Choose Apache Iceberg when:

- Multiple analytical engines need access to shared datasets.
- Redshift, Snowflake, BigQuery, Trino, Spark, or Flink interoperability is important.
- Partition evolution is a major requirement.
- Large historical datasets are retained in object storage.
- Vendor independence is a priority.
- SQL analytics and shared enterprise data models dominate the workload.

**Example:** A 500 TB enterprise analytical lakehouse consumed by Spark, Trino, Redshift, and machine learning applications.

### 17.2 Choose Delta Lake when:

- Databricks or Microsoft Fabric is central to the architecture.
- Spark-based engineering dominates the workload.
- Unified batch and streaming processing is important.
- Change Data Feed is needed for incremental downstream processing.
- The organization benefits from integrated optimization capabilities.
- Participating readers support the enabled Delta table features.

**Example:** An enterprise running Databricks for ingestion, transformations, machine learning, and BI.

### 17.3 Choose Apache Hudi when:

- Continuous CDC ingestion is the primary workload.
- Records are frequently updated.
- Efficient record-key-based indexing is important.
- Incremental queries are a major requirement.
- Low write latency is required.
- The team can manage compaction and other table services.

**Example:** A near-real-time replication platform processing frequent changes from PostgreSQL, Oracle, and MySQL into analytical storage.

### 17.4 Decision matrix

The pasted scores are illustrative engineering judgments, not benchmark measurements or universal capability rankings.

| Requirement | Iceberg | Delta | Hudi |
| --- | --- | --- | --- |
| Multi-engine analytics | 5/5 | 4/5 | 3/5 |
| Partition evolution | 5/5 | 3/5 | 2/5 |
| Spark integration | 5/5 | 5/5 | 5/5 |
| Frequent upserts | 4/5 | 4/5 | 5/5 |
| CDC ingestion | 4/5 | 4/5 | 5/5 |
| Incremental processing | 3/5 | 5/5 | 5/5 |
| Cloud warehouse interoperability | 5/5 | 3/5 | 2/5 |
| Integrated Databricks workflows | 4/5 | 5/5 | 3/5 |

Five indicates a particularly strong fit, three a viable fit with considerations, and one a generally weak fit under the assumed ecosystem. Validate the actual deployed versions and workload.

[data-warehouse-diagram:open-table-selection]

I would avoid introducing all three table formats into an organization unless there is a genuine workload-specific justification.

Supporting multiple formats increases the burden of connector upgrades, governance, maintenance, operational expertise, and integration testing.

## 18. Real-world system design example: Enterprise financial lakehouse

Suppose a financial services organization has the following requirements:

| Requirement               | Scale                         |
| ------------------------- | ----------------------------- |
| Historical financial data | 500 TB                        |
| Daily ingestion           | 2 TB                          |
| CDC throughput            | 50,000 events/sec at peak     |
| Data freshness            | Under 5 minutes               |
| BI users                  | 1,000                         |
| Historical retention      | 7 years                       |
| Compute engines           | Spark, Flink, Trino, Redshift |
| Auditability              | Mandatory                     |

### 18.1 Proposed architecture

[data-warehouse-diagram:open-table-enterprise]

### 18.2 Architectural decisions

| Component                   | Design decision                               |
| --------------------------- | --------------------------------------------- |
| Authoritative table format  | Iceberg                                       |
| Interoperability baseline   | Format version 2                              |
| Storage                     | Amazon S3                                     |
| Catalog                     | AWS Glue Data Catalog                         |
| CDC                         | Debezium and Kafka                            |
| Transformations             | Spark and Flink on separate processing stages |
| Silver mutations            | Designated writer per table                   |
| Historical data             | Iceberg on object storage                     |
| High-concurrency dashboards | Redshift native aggregates where justified    |
| Ad hoc analytics            | Trino                                         |
| Orchestration               | Airflow                                       |
| Governance                  | IAM, Lake Formation and engine-level controls |
| Compaction                  | Dedicated maintenance jobs                    |
| Schema evolution            | Controlled through data contracts             |
| Financial reconciliation    | Snapshot-aware validation                     |

### 18.3 Why not store all 500 TB inside Redshift?

The organization requires multiple processing engines, extensive historical retention, and access to raw and curated data for machine learning.

Storing everything inside the warehouse could increase duplication or require additional extraction pipelines for external processing.

Iceberg provides a shared storage foundation, while Redshift provides an optimized analytical serving layer.

Frequently accessed aggregates can still be materialized in Redshift to satisfy demanding dashboard SLAs.

### 18.4 Illustrative storage optimization

Suppose the existing architecture maintains three complete physical copies of a 500 TB dataset.

[data-warehouse-diagram:open-table-storage]

Assumes equivalent compressed data sizes, three original full copies, one 500 TB shared dataset, and 30 TB of warehouse serving tables. Excludes backups, staging, historical file versions and metadata overhead.

This is a storage-volume illustration, not a guaranteed 64.7% reduction in total platform cost.

Actual savings depend on compression, storage pricing, query compute, object-storage requests, maintenance, data transfer, and operational overhead.

## 19. Important advanced interview considerations

### 19.1 Do open table formats guarantee exactly-once processing?

Not automatically.

ACID guarantees that a particular table commit is applied atomically according to the transaction protocol.

However, consider a pipeline that:

1. Reads 10,000 Kafka events.
2. Successfully commits them to Iceberg.
3. Crashes before updating its Kafka checkpoint.
4. Restarts and processes the same events again.

Without idempotency or coordinated checkpointing, duplicate records may be introduced.

Exactly-once outcomes require appropriate source-offset tracking, deterministic event IDs, idempotent writes, connector-specific checkpoint guarantees, and replay handling.

[data-warehouse-diagram:open-table-exactly-once]

### 19.2 Do they support multi-table ACID transactions?

The fundamental open table format guarantees generally apply at the individual table level.

For example, updating `orders`, `payments`, and `inventory` as a single indivisible transaction is not automatically guaranteed simply because all three are Iceberg tables.

Some catalogs and platforms provide additional multi-table transaction capabilities, but these should be explicitly verified.

For a portable architecture, I would implement coordinated batch IDs, publishing manifests, orchestration, validation gates, and approved snapshot references.

[data-warehouse-diagram:open-table-multi-table]

### 19.3 Can different table formats write the same Parquet files?

Generally, independent Iceberg, Delta, and Hudi writers should not manage the same physical data files as though they independently own them.

Each format maintains different transaction metadata and file lifecycle rules.

Some interoperability technologies can expose compatible metadata representations over shared files. Delta UniForm is an example of this general approach.

However, metadata interoperability does not automatically imply safe independent bidirectional writes.

One authoritative transaction and file-lifecycle mechanism must be preserved.

[data-warehouse-diagram:open-table-metadata-interop]

### 19.4 Are open table formats suitable for OLTP?

Generally, they are designed for analytical and large-scale data processing workloads rather than conventional OLTP.

They are not direct replacements for PostgreSQL, MySQL, or Oracle when applications require high-frequency individual row transactions, immediate constraint enforcement, efficient point updates, and complex transactional dependencies.

Hudi is optimized for frequent analytical upserts, but that does not make it a universal substitute for an operational database.

### 19.5 Does using Iceberg eliminate vendor lock-in?

It reduces storage-format lock-in but does not eliminate every dependency.

Potential remaining dependencies include:

- Cloud-specific object storage.
- Catalog APIs and authentication.
- SQL dialects.
- IAM and security policies.
- Engine-specific optimization features.
- Orchestration services.
- Proprietary governance integrations.

A portable architecture requires more than choosing an open table format.

## 20. Final comparison

| Requirement                          | Recommended starting choice                 |
| ------------------------------------ | ------------------------------------------- |
| Enterprise multi-engine lakehouse    | Apache Iceberg                              |
| Flexible partition evolution         | Apache Iceberg                              |
| Large-scale shared analytical tables | Apache Iceberg                              |
| Databricks-centric platform          | Delta Lake                                  |
| Fabric-centric lakehouse             | Delta Lake                                  |
| Unified Spark batch and streaming    | Delta Lake                                  |
| High-frequency CDC ingestion         | Apache Hudi                                 |
| Record-key-based upserts             | Apache Hudi                                 |
| Native log-based Merge-on-Read       | Apache Hudi                                 |
| Sub-second BI dashboards             | Native warehouse or optimized serving layer |
| Complex OLTP transactions            | Relational operational database             |
| Reduced storage vendor dependency    | Open table formats with portable catalogs   |

## 21. Interview-ready answer

If I were designing a modern enterprise data platform, I would use Apache Iceberg, Delta Lake, or Apache Hudi to introduce transactional capabilities into object storage while retaining cloud data warehouses as powerful analytical compute and serving layers.

These formats provide ACID transactions through versioned metadata, immutable data files, transaction logs or timelines, and atomic commit mechanisms. They support consistent concurrent reads, historical queries, schema evolution, and controlled updates and deletes.

Apache Iceberg uses a hierarchical metadata architecture consisting of snapshots, manifests, and table metadata. Its hidden partitioning, native partition evolution, and multi-engine interoperability make it particularly suitable for enterprise analytical lakehouses.

Delta Lake uses a versioned transaction log and provides strong integration with Spark, batch and streaming processing, schema enforcement, and incremental change processing.

Apache Hudi uses a transactional timeline, record indexing, Copy-on-Write and Merge-on-Read storage strategies, making it especially useful for CDC and frequently updated datasets.

To enable multiple query engines, I would establish an authoritative catalog or metadata service, compatible connectors, standardized table features, centralized governance, and explicit read/write permissions.

I would not allow every engine to write to every table simply because it supports the underlying format. Different engines may support different protocol versions, delete mechanisms, concurrency controls, schema operations, and transaction semantics.

For critical datasets, I would initially implement a single-writer, multiple-reader architecture with designated maintenance services, idempotent CDC processing, snapshot-aware reconciliation, and cross-engine compatibility testing.

**The ultimate objective is to achieve the scalability and flexibility of a data lake, the reliability of transactional tables, and the analytical performance of a cloud data warehouse without maintaining unnecessary copies of enterprise data.**

### Official documentation for further study

| Technology      | Documentation                                                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Apache Iceberg  | [Iceberg table specification](https://iceberg.apache.org/spec/)                                                                                                         |
| Delta Lake      | [Delta transaction protocol](https://github.com/delta-io/delta/blob/master/PROTOCOL.md)                                                                                 |
| Apache Hudi     | [Hudi technical specification](https://hudi.apache.org/tech-specs/)                                                                                                     |
| Trino           | [Iceberg connector](https://trino.io/docs/current/connector/iceberg.html)                                                                                               |
| Amazon Redshift | [Working with Iceberg tables](https://docs.aws.amazon.com/prescriptive-guidance/latest/apache-iceberg-on-aws/working-with-iceberg-tables-by-using-amazon-redshift.html) |
| Snowflake       | [Externally managed Iceberg write support](https://docs.snowflake.com/en/user-guide/tables-iceberg-externally-managed-writes)                                           |
| Google BigQuery | [Iceberg managed tables](https://docs.cloud.google.com/bigquery/docs/biglake-iceberg-tables-in-bigquery)                                                                |

The SQL examples, workload sizes, compatibility policies, and performance targets above are illustrative. Exact connector capabilities and production configurations should be verified against the deployed software versions before implementation.
