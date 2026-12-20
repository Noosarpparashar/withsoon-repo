# What are external tables and BigLake tables?

BigQuery supports two fundamental approaches to storing and querying data:

- **Native storage:** Data is loaded into BigQuery, and BigQuery manages its physical storage, organization, optimization, and query execution.
- **External storage:** Data remains in an external storage system, such as Google Cloud Storage (GCS), and BigQuery queries it directly without requiring a separate ingestion process.

BigLake extends external storage capabilities by introducing delegated access, fine-grained security, metadata caching for supported tables, and integration with open lakehouse technologies such as Apache Iceberg.

This allows BigQuery to serve as a warehouse and a lakehouse query engine. The monetary examples use one pre-standardized reporting currency and amount definition (illustratively INR); multi-currency data must carry currency through schemas, aggregation and joins instead. The sample project names are placeholders, and referenced datasets, connections and buckets must already exist in compatible locations unless a step explicitly creates them.

## 1. What is an external table?

An external table is a table registered in the BigQuery catalog whose actual data resides outside native BigQuery storage.

BigQuery maintains the table definition, schema, external source configuration, and relevant metadata, while the underlying data remains in the external storage system.

External table architecture: BigQuery manages the table definition and query execution, while GCS stores the actual records.

[data-warehouse-diagram:bq-external-architecture]

For example, suppose an organization stores 500 TB of transaction data in GCS. Instead of loading the entire 500 TB into BigQuery, it can create an external table pointing to those files.

Users can then execute standard SQL:

```sql
SELECT
    customer_id,
    SUM(transaction_amount) AS total_amount
FROM `finance.raw.transactions_external`
GROUP BY customer_id;
```

BigQuery reads the underlying files and performs the aggregation using its distributed query execution engine.

External tables can also access other supported data sources, including Bigtable and Google Drive. BigLake tables extend this model to Amazon S3 and Azure Blob Storage through BigQuery Omni.

### Common supported file formats in GCS

| File format            | Characteristics                                         |
| ---------------------- | ------------------------------------------------------- |
| Parquet                | Columnar, compressed, suitable for analytical workloads |
| ORC                    | Columnar, supports efficient analytical scans           |
| Avro                   | Row-oriented, useful for data exchange and ingestion    |
| CSV                    | Simple but less efficient for large-scale analytics     |
| Newline-delimited JSON | Flexible semi-structured data representation            |

For most large-scale analytical workloads, **Parquet is the preferred starting point** because of columnar projection, compression, and predicate-based read optimizations.

## 2. How does BigQuery query files stored in Google Cloud Storage?

Consider a transaction processing pipeline that writes Parquet files to GCS every day.

### Step 1: Store data in GCS

[data-warehouse-diagram:bq-external-flat-files]

Each Parquet file contains the following schema:

```text
transaction_id       STRING
customer_id          STRING
transaction_amount   NUMERIC
transaction_date     DATE
country              STRING
```

### Step 2: Create an external table

```sql
CREATE OR REPLACE EXTERNAL TABLE
    `finance.raw.transactions_external`
(
    transaction_id STRING,
    customer_id STRING,
    transaction_amount NUMERIC,
    transaction_date DATE,
    country STRING
)
OPTIONS (
    format = 'PARQUET',
    uris = [
        'gs://finance-data-lake/transactions/*.parquet'
    ]
);
```

For self-describing formats such as Parquet, BigQuery can also infer the schema.

At this point, no transaction records have been loaded into native BigQuery storage.

### Step 3: Query the external table

```sql
SELECT
    country,
    SUM(transaction_amount) AS total_amount
FROM `finance.raw.transactions_external`
WHERE transaction_date = DATE '2026-12-01'
GROUP BY country;
```

### Step 4: Understand internal query execution

[data-warehouse-diagram:bq-external-execution]

BigQuery parses SQL, resolves schema/URIs/permissions, discovers relevant objects, plans supported pruning and projection, reads/decodes files, then performs distributed filtering, shuffle and aggregation before returning results.

The important distinction is that BigQuery's compute engine remains responsible for query processing, but the scan operations access externally stored files instead of native BigQuery storage.

### Column projection

Suppose the Parquet files contain 100 columns, but the query references only three.

```sql
SELECT
    customer_id,
    transaction_amount,
    country
FROM `finance.raw.transactions_external`;
```

Because Parquet organizes data into column chunks, BigQuery can avoid reading unnecessary column data where supported.

CSV does not provide equivalent columnar storage advantages.

### Predicate pushdown

Consider:

```sql
SELECT customer_id
FROM `finance.raw.transactions_external`
WHERE transaction_amount > 100000;
```

If Parquet row-group statistics indicate that a row group's maximum transaction amount is only ₹50,000, a supported reader may skip that row group entirely.

This reduces unnecessary data reads.

However, the effectiveness of predicate pushdown depends on the file format, available statistics, data organization, and predicate expression.

[data-warehouse-diagram:bq-external-pruning]

### Joining external and native tables

External tables can participate in joins with native BigQuery tables.

```sql
SELECT
    c.customer_id,
    c.customer_name,
    SUM(t.transaction_amount) AS total_amount
FROM `finance.raw.transactions_external` t
JOIN `finance.curated.customers` c
    ON t.customer_id = c.customer_id
WHERE t.transaction_date = DATE '2026-12-01'
GROUP BY c.customer_id, c.customer_name;
```

In this example:

- Transactions are read from GCS.
- Customers are read from native BigQuery storage.
- BigQuery executes the distributed join and aggregation.
- The resulting data can optionally be persisted into a native BigQuery table.

This supports incremental migration. In the revised join, customer_id plus customer_name defines each output group, avoiding accidental merging of unrelated customers with the same name. The native customer input is assumed unique by customer_id; SCD dimensions need a valid-time join and non-overlap checks.

[data-warehouse-diagram:bq-external-join]

## 3. What is the difference between native and external BigQuery tables?

### Architectural difference

**Native table**

BigQuery owns the storage management and physical optimization.

**External table**

BigQuery accesses data stored and organized externally.

### Detailed comparison

| Feature                       | Native BigQuery                | Traditional external table    | BigLake external table                |
| ----------------------------- | ------------------------------ | ----------------------------- | ------------------------------------- |
| Physical storage              | BigQuery                       | GCS or other supported source | GCS, S3, Azure                        |
| Storage format                | Capacitor                      | Parquet, ORC, CSV, etc.       | Open file and table formats           |
| Storage management            | Google                         | Data engineering team         | Data engineering team                 |
| Data ingestion required       | Generally yes                  | No                            | No                                    |
| Query performance             | Generally better               | Source-dependent              | Improved with supported optimizations |
| DML operations                | Supported                      | Read-only                     | Read-only                             |
| Partitioning                  | Native partitioning            | External partition layout     | External partition layout             |
| Native clustering             | Supported                      | Not supported                 | Not supported                         |
| Metadata caching              | Internally managed             | No BigLake metadata cache     | Supported for eligible tables         |
| Access delegation             | Not required                   | No                            | Yes                                   |
| Fine-grained security         | Supported                      | More limited                  | Supported                             |
| BI Engine                     | Supported for eligible queries | No                            | No                                    |
| Time travel                   | Supported                      | Generally no                  | Iceberg snapshot-based exception      |
| Storage billing               | BigQuery                       | External storage provider     | External storage provider             |
| Multi-engine interoperability | More limited                   | High                          | High                                  |

These distinctions apply to **BigLake external tables**. BigQuery-managed Apache Iceberg tables, discussed later, are writable and have a different feature set.

### Creating a native table from an external table

```sql
CREATE OR REPLACE TABLE
    `finance.curated.transactions`
PARTITION BY transaction_date
CLUSTER BY customer_id, country
AS
SELECT *
FROM `finance.raw.transactions_external`;
```

BigQuery now physically stores a copy of the transaction data in its native storage system.

The curated table can benefit from native partitioning, clustering, DML operations, time travel, and eligible BI acceleration features.

[data-warehouse-diagram:bq-external-materialization]

### Why are native tables generally faster?

BigQuery controls the entire storage lifecycle of native tables, allowing it to optimize:

- Physical columnar encoding and compression.
- Data block organization.
- Storage metadata and statistics.
- Partition and cluster pruning.
- Background storage maintenance.
- Integration between distributed storage and compute.

External table performance, on the other hand, is influenced by object discovery, file sizes, file formats, external metadata, and the way upstream systems organize data.

A well-designed Parquet or Iceberg table can still provide excellent analytical performance, but native storage generally offers a more predictable experience for BigQuery-intensive workloads.

## 4. What is BigLake?

BigLake provides a governed, open data lakehouse approach on Google Cloud.

Its primary objective is to allow different analytical engines to access shared data stored in open formats without requiring each engine to maintain an independent copy.

BigLake external tables specifically introduce delegated access between BigQuery and the underlying storage system.

### BigLake architecture

Conceptual lakehouse architecture. Supported access paths and features vary by storage provider, catalog and compute engine.

[data-warehouse-diagram:bq-external-lakehouse]

### What problems does BigLake solve?

| Problem                                  | BigLake capability               |
| ---------------------------------------- | -------------------------------- |
| Multiple copies of the same data         | Shared external storage          |
| Direct bucket permissions for analysts   | Delegated storage access         |
| Exposure of sensitive columns            | Column security and masking      |
| Department-specific data access          | Row-level security               |
| Expensive discovery of millions of files | Metadata caching where supported |
| Vendor-specific storage formats          | Open-format interoperability     |
| Separate Spark and warehouse datasets    | Shared lakehouse architecture    |

BigLake is particularly useful when an organization uses multiple processing engines, such as Spark for data engineering and machine learning, and BigQuery for reporting and analytics.

## 5. How does BigLake support centralized access control?

This is one of the most important differences between ordinary external tables and BigLake external tables.

### 5.1 Problem with traditional external tables

Suppose transaction records contain sensitive information:

```text
customer_id
customer_name
email
phone_number
tax_identifier
transaction_amount
country
```

With a traditional GCS external table, users generally require both:

1. Permission to access the BigQuery external table.
2. Permission to read the underlying GCS objects.

The second permission creates a governance problem.

A user with direct GCS access might download the original Parquet files or read them using Spark, bypassing security restrictions implemented through BigQuery.

### 5.2 BigLake access delegation

BigLake introduces a cloud resource connection associated with a Google-managed service account.

Traditional external table

User permissions extend to the underlying storage.

BigLake external table

Only the delegated identity needs underlying storage access.

Users access the BigLake table. The connection's service account accesses GCS on their behalf.

[data-warehouse-diagram:bq-external-delegation]

This makes it possible to enforce row-level, column-level, and masking policies through the governed BigQuery access path.

### 5.3 Implementation steps

**Step 1: Enable the BigQuery Connection API**

```bash
gcloud services enable bigqueryconnection.googleapis.com \
    --project=finance
```

**Step 2: Create a cloud resource connection**

```bash
bq mk --connection \
    --location=US \
    --project_id=finance \
    --connection_type=CLOUD_RESOURCE \
    gcs_lake_connection
```

BigQuery creates a connection-associated service account.

**Step 3: Retrieve the connection details**

```bash
bq show --connection \
    finance.US.gcs_lake_connection
```

The connection information contains the service account identity.

**Step 4: Grant storage permissions to the service account**

```bash
gcloud storage buckets add-iam-policy-binding \
    gs://finance-data-lake \
    --member="serviceAccount:CONNECTION_SERVICE_ACCOUNT" \
    --role="roles/storage.objectViewer"
```

Use a dedicated read-only connection for external analytical workloads.

**Step 5: Create the BigLake table**

```sql
CREATE OR REPLACE EXTERNAL TABLE
    `finance.raw.transactions_biglake`
WITH CONNECTION `finance.us.gcs_lake_connection`
OPTIONS (
    format = 'PARQUET',
    uris = [
        'gs://finance-data-lake/transactions/*.parquet'
    ]
);
```

The key difference is:

```text
WITH CONNECTION `finance.us.gcs_lake_connection`
```

The connection enables delegated storage access.

**Step 6: Grant analysts BigQuery permissions**

Typical roles include:

| Role                             | Purpose                                                   |
| -------------------------------- | --------------------------------------------------------- |
| `roles/bigquery.dataViewer`      | Read permitted datasets or tables                         |
| `roles/bigquery.jobUser`         | Submit BigQuery jobs                                      |
| `roles/storage.objectViewer`     | Granted to the connection identity, not ordinary analysts |
| `roles/bigquery.connectionAdmin` | Administer connections                                    |
| `roles/bigquery.connectionUser`  | Use or delegate connections for authorized operations     |

Ordinary analysts querying an existing BigLake table do not need direct bucket permissions or broad connection administration rights.

[data-warehouse-diagram:bq-external-identities]

### 5.4 Row-level security

Suppose Indian analysts should only access transactions belonging to India.

```sql
CREATE ROW ACCESS POLICY india_transactions
ON `finance.raw.transactions_biglake`
GRANT TO (
    "group:india-analysts@example.com"
)
FILTER USING (
    country = 'IN'
);
```

European analysts can have another policy.

```sql
CREATE ROW ACCESS POLICY europe_transactions
ON `finance.raw.transactions_biglake`
GRANT TO (
    "group:europe-analysts@example.com"
)
FILTER USING (
    country IN ('DE', 'FR', 'NL', 'IT')
);
```

A user executing:

```sql
SELECT *
FROM `finance.raw.transactions_biglake`;
```

Receives rows allowed by the union of applicable row policies, subject to other controls. Membership in both groups can expose both regional sets; policy names do not make the rules mutually exclusive. The later PII field list is a separate illustrative richer schema, not columns automatically added to the five-column transaction table.

### 5.5 Column-level security

Suppose the table contains tax identifiers, email addresses and transaction amounts.

An administrator can classify sensitive columns using policy tags and grant access to appropriate security groups.

| Column             | Policy classification |
| ------------------ | --------------------- |
| customer_id        | Internal              |
| country            | Internal              |
| transaction_amount | Financial sensitive   |
| email              | PII                   |
| tax_identifier     | Highly restricted PII |

A finance analyst might have permission to access transaction amounts without being permitted to read customer tax identifiers.

### 5.6 Dynamic data masking

Masking can allow users to access useful representations of sensitive data without exposing original values.

| Original value     | Masked representation |
| ------------------ | --------------------- |
| rahul\@example.com | r\*\*\*\*@example.com |
| 9876543210         | \*\*\*\*\*\*3210      |
| ABCDE1234F         | \*\*\*\*\*\*\*\*\*\*  |

These are illustrative masking outputs; actual values depend on the configured masking rule.

### Important production consideration

BigLake access policies are not automatically universal across every possible storage access path.

If Spark or Trino reads the underlying GCS files directly using an unrestricted service account, it may bypass BigQuery's security policies.

Therefore, a production architecture should restrict direct storage permissions, use governed connector or catalog access paths, audit privileged identities, and verify which controls are enforced by each engine.

[data-warehouse-diagram:bq-external-security-paths]

## 6. How does metadata caching work in BigLake?

### 6.1 The metadata discovery problem

Suppose your data lake contains:

[data-warehouse-diagram:bq-external-discovery]

The example lake has one hundred TB, five million Parquet files and 365 daily partitions; these quantities describe a hypothetical discovery workload.

When BigQuery queries an external table, it needs to determine which files are available and relevant.

Without metadata caching, discovering and inspecting large numbers of objects can introduce substantial query planning overhead.

Even if the actual query processes relatively little data, identifying the relevant files can be expensive.

### 6.2 What does the metadata cache contain?

For supported BigLake tables, cached information can include:

- Object names and paths.
- Partition information.
- File sizes.
- Row counts.
- Column cardinality statistics for Parquet.
- Other information used by the query optimizer.

Metadata caching does not mean that BigQuery loads or caches the complete 100 TB dataset.

The actual records remain in Cloud Storage.

Cached metadata helps the query planner identify relevant files without repeating large-scale object discovery.

[data-warehouse-diagram:bq-external-metadata]

### 6.3 Enable automatic metadata caching

```sql
CREATE OR REPLACE EXTERNAL TABLE
    `finance.raw.transactions_cached`
WITH CONNECTION `finance.us.gcs_lake_connection`
OPTIONS (
    format = 'PARQUET',
    uris = [
        'gs://finance-data-lake/transactions/*.parquet'
    ],
    max_staleness = INTERVAL 2 HOUR,
    metadata_cache_mode = 'AUTOMATIC'
);
```

Important parameters:

| Parameter             | Meaning                                   |
| --------------------- | ----------------------------------------- |
| `max_staleness`       | Maximum acceptable age of cached metadata |
| `metadata_cache_mode` | Controls automatic or manual refresh      |
| `AUTOMATIC`           | BigQuery schedules cache refreshes        |
| `MANUAL`              | Your pipeline controls cache refreshes    |

Supported metadata staleness ranges from 30 minutes to seven days. Automatic refreshes typically occur every 30–60 minutes.

If the existing cache is older than the configured tolerance, BigQuery retrieves metadata directly from the underlying storage instead.

### 6.4 Understanding metadata staleness

Suppose `max_staleness` is set to two hours.

Illustrative timeline assuming no intermediate refresh occurs.

The query at 11:15 may not discover the files added at 10:30 if it uses the cached metadata from 10:00.

[data-warehouse-diagram:bq-external-freshness]

Consequently, a metadata cache configuration is both a performance decision and a data freshness decision.

Setting a two-hour staleness tolerance does not guarantee that data is refreshed precisely every two hours.

### 6.5 Manual metadata caching

AUTOMATIC and MANUAL definitions are alternatives for the same transactions_cached name; choose the intended definition rather than replacing a secured production object blindly. Preserve/reapply and verify existing policies when changing a definition. For a predictable pipeline, manual refresh can follow validated file publication. [Metadata cache behavior](https://docs.cloud.google.com/bigquery/docs/metadata-caching-external-tables).

```sql
CREATE OR REPLACE EXTERNAL TABLE
    `finance.raw.transactions_cached`
WITH CONNECTION `finance.us.gcs_lake_connection`
OPTIONS (
    format = 'PARQUET',
    uris = [
        'gs://finance-data-lake/transactions/*.parquet'
    ],
    max_staleness = INTERVAL 4 HOUR,
    metadata_cache_mode = 'MANUAL'
);
```

Refresh the metadata after successful ingestion:

```sql
CALL BQ.REFRESH_EXTERNAL_METADATA_CACHE(
    'finance.raw.transactions_cached'
);
```

For eligible BigLake tables, selective refreshes can target specific subdirectories rather than refreshing metadata for the entire dataset.

### Airflow orchestration example

Refreshing metadata should occur only after the expected files have been successfully published and validated.

[data-warehouse-diagram:bq-external-orchestration]

### 6.6 Monitoring metadata refresh jobs

```sql
SELECT
    job_id,
    creation_time,
    start_time,
    end_time,
    state,
    total_slot_ms,
    error_result
FROM `region-us.INFORMATION_SCHEMA.JOBS_BY_PROJECT`
WHERE job_id LIKE '%metadata_cache_refresh%'
  AND creation_time >= TIMESTAMP_SUB(
      CURRENT_TIMESTAMP(),
      INTERVAL 24 HOUR
  )
ORDER BY creation_time DESC;
```

Monitor cache refresh failures, duration, age, slot consumption and downstream data freshness.

Metadata refresh jobs consume compute resources, so large production deployments should consider dedicated background capacity where appropriate.

## 7. How does partition pruning work for external tables?

Partition pruning eliminates irrelevant partitions before the underlying data is scanned.

Unlike native BigQuery tables, traditional file-based external tables generally depend on the partition layout created by upstream systems.

### 7.1 Hive-style partitioning

Suppose Spark writes data to GCS using the following directory structure:

[data-warehouse-diagram:bq-external-hive-layout]

This is known as Hive-style partitioning because the directory structure uses the `key=value` convention.

### 7.2 Creating partitioned data using Spark

```python
(
    transactions_df.write
    .mode("append")
    .partitionBy("transaction_date", "country")
    .parquet("gs://finance-data-lake/transactions/")
)
```

Spark writes the partition values into the directory structure.

### 7.3 Registering the partitioned BigLake table

```sql
CREATE OR REPLACE EXTERNAL TABLE
    `finance.raw.transactions_partitioned`
WITH PARTITION COLUMNS (
    transaction_date DATE,
    country STRING
)
WITH CONNECTION `finance.us.gcs_lake_connection`
OPTIONS (
    format = 'PARQUET',

    uris = [
        'gs://finance-data-lake/transactions/*'
    ],

    hive_partition_uri_prefix =
        'gs://finance-data-lake/transactions/',

    require_hive_partition_filter = TRUE,

    max_staleness = INTERVAL 2 HOUR,

    metadata_cache_mode = 'AUTOMATIC'
);
```

The partition column definitions must align with the external directory layout.

### 7.4 Query with partition pruning

```sql
SELECT
    customer_id,
    SUM(transaction_amount) AS total_amount
FROM `finance.raw.transactions_partitioned`
WHERE transaction_date = DATE '2026-12-02'
  AND country = 'IN'
GROUP BY customer_id;
```

BigQuery can identify the relevant partition:

```text
transaction_date=2026-12-02/country=IN/
```

Other dates and countries can be excluded.

[data-warehouse-diagram:bq-external-selected-partition]

### 7.5 Performance and cost example

Assume:

- Total dataset: 365 TB.
- Daily data volume: 1 TB.
- Five equally sized country partitions per day.
- A query requires one country for one day.

[data-warehouse-diagram:bq-external-scan-volume]

For 365 days × one decimal TB/day and five equal country partitions/day, one day/one country selects 0.2 TB (200 GB), versus one TB with date pruning alone and 365 TB unpruned. This is 1,825-fold less candidate data and about 99.9452% eliminated (99.95% rounded). Compression, column selection, row-group pruning and pricing still determine actual work and charges.

### 7.6 What is the difference between metadata caching and partition pruning?

| Metadata caching                            | Partition pruning                          |
| ------------------------------------------- | ------------------------------------------ |
| Optimizes metadata discovery                | Eliminates irrelevant data partitions      |
| Reduces query planning overhead             | Reduces unnecessary data scans             |
| Can avoid repeated object listings          | Uses query predicates                      |
| May introduce metadata freshness trade-offs | Depends on physical partition organization |
| Can operate without partition filters       | Requires suitable partition predicates     |

Both techniques complement each other.

A metadata cache helps BigQuery identify partitions efficiently, while partition pruning determines which partitions actually need to be read.

### 7.7 Production partitioning considerations

Avoid choosing extremely high-cardinality partition keys.

For example:

```python
.partitionBy("customer_id")
```

If there are 100 million customers, this may create an excessive number of directories and tiny files.

A more appropriate design might be:

```python
.partitionBy("transaction_date")
```

Or, when justified by query patterns:

```python
.partitionBy("transaction_date", "country")
```

Within the partitions, data can be physically sorted by frequently filtered columns to improve file-level and row-group pruning.

For large datasets, a practical initial file-size target is 256–512 MiB, subsequently adjusted using benchmarks. This is an engineering heuristic, not a mandatory BigQuery limit.

[data-warehouse-diagram:bq-external-partition-design]

## 8. How does BigQuery integrate with Apache Iceberg?

### 8.1 What is Apache Iceberg?

Apache Iceberg is an open table format for large analytical datasets stored in object storage.

It is important to distinguish a file format from a table format.

| File format | Table format   |
| ----------- | -------------- |
| Parquet     | Apache Iceberg |
| ORC         | Apache Hudi    |
| Avro        | Delta Lake     |

Parquet defines how records are physically encoded in an individual file.

Iceberg defines how potentially millions of files collectively represent a consistent logical table.

Iceberg provides capabilities such as atomic snapshot commits, schema evolution, partition evolution, time travel, transaction semantics and metadata-based query planning.

### 8.2 Apache Iceberg internal architecture

Simplified Iceberg metadata hierarchy. A query resolves a snapshot and reads its referenced data and applicable delete files.

[data-warehouse-diagram:bq-external-iceberg-metadata]

The main metadata components are:

| Component      | Responsibility                                        |
| -------------- | ----------------------------------------------------- |
| Catalog        | Resolves the current table metadata                   |
| Metadata JSON  | Tracks schema, partition specifications and snapshots |
| Snapshot       | Represents a committed table state                    |
| Manifest list  | Identifies manifests associated with a snapshot       |
| Manifest files | Describe data or delete files and relevant statistics |
| Data files     | Store physical records                                |
| Delete files   | Represent applicable row-level deletions              |

### Why is Iceberg better than directly querying a Parquet directory?

Consider a traditional external table pointing to:

```text
gs://finance-data-lake/transactions/*
```

If an ETL job overwrites several files while a query is running, the query might observe an inconsistent combination of old and new files.

Iceberg addresses this through snapshot-based table state management.

A writer prepares new files and commits an updated snapshot. A reader can continue reading a previously selected snapshot rather than discovering an arbitrary mixture of files.

[data-warehouse-diagram:bq-external-atomicity]

## 9. What are the different ways to use Iceberg with BigQuery?

There are two important approaches from the BigQuery perspective.

### Approach 1: Apache Iceberg external tables

The Iceberg table is managed externally, for example by Spark or Flink, and BigQuery queries it through an external table or supported catalog integration.

This architecture is useful when an organization already operates an Iceberg lakehouse using Spark, Flink, Trino or similar technologies.

### Registering an Iceberg external table

```sql
CREATE EXTERNAL TABLE
    `finance.lakehouse.transactions_iceberg`
WITH CONNECTION `finance.us.gcs_lake_connection`
OPTIONS (
    format = 'ICEBERG',
    uris = [
        'gs://finance-data-lake/iceberg/transactions/metadata/00042.metadata.json'
    ]
);
```

Notice that BigQuery points to an Iceberg metadata JSON file, not directly to every Parquet file.

BigQuery resolves the snapshot and relevant files from Iceberg metadata.

### Querying Iceberg

```sql
SELECT
    customer_id,
    SUM(transaction_amount) AS total_amount
FROM `finance.lakehouse.transactions_iceberg`
WHERE transaction_date >= DATE '2026-12-01'
GROUP BY customer_id;
```

### Time travel

When the required historical snapshot remains available in Iceberg metadata:

```sql
SELECT *
FROM `finance.lakehouse.transactions_iceberg`
FOR SYSTEM_TIME AS OF
    TIMESTAMP '2026-12-01 10:00:00 UTC';
```

Historical access requires the selected snapshot and its referenced files to remain available in the Iceberg metadata. Ordinary BigQuery Time Travel/fail-safe windows do not protect external files. Coordinate snapshot expiration and orphan-file cleanup across all readers. [Historical Iceberg access](https://docs.cloud.google.com/bigquery/docs/iceberg-external-tables#query_historical_data).

### Important issue: metadata pointer synchronization

Suppose Spark commits a new snapshot.

[data-warehouse-diagram:bq-external-pointer]

If the BigQuery external table directly references `00042.metadata.json`, it does not automatically discover every subsequent commit merely because new metadata files exist.

The external table definition must be synchronized with the latest metadata pointer.

Google Cloud also provides catalog-based Iceberg integration, including the Lakehouse runtime catalog and Iceberg REST catalog endpoint. For supported architectures, this is preferable to maintaining individual JSON metadata paths manually.

### Does Iceberg require BigLake metadata caching?

No. The BigLake file metadata cache described earlier is not supported for Iceberg external tables because Iceberg already maintains manifests, partition information and file statistics.

### Approach 2: BigQuery-managed Apache Iceberg tables

Previously referred to as BigLake tables for Apache Iceberg in BigQuery, these are now documented as **Apache Iceberg managed tables**.

In this model:

- BigQuery manages the table lifecycle.
- BigQuery supports SQL-based data mutations.
- Physical data is stored in your GCS bucket.
- Compatible external engines can access exported Iceberg snapshots.

### Creating a managed Iceberg table

```sql
CREATE TABLE `finance.lakehouse.transactions_managed`
(
    transaction_id STRING,
    customer_id STRING,
    transaction_amount NUMERIC,
    transaction_date DATE,
    country STRING
)
WITH CONNECTION `finance.us.iceberg_write_connection`
OPTIONS (
    file_format = 'PARQUET',
    table_format = 'ICEBERG',
    storage_uri =
        'gs://finance-iceberg-managed/transactions/'
);
```

The managed-table example uses a separate iceberg_write_connection with reviewed write/management access to a dedicated approved storage prefix. Do not expand the earlier read-only external connection simply to enable this example.

Unlike ordinary external tables, BigQuery can write into managed Iceberg tables.

```sql
INSERT INTO `finance.lakehouse.transactions_managed`
(
    transaction_id,
    customer_id,
    transaction_amount,
    transaction_date,
    country
)
VALUES
(
    'TXN001',
    'CUST001',
    25000,
    DATE '2026-12-01',
    'IN'
);
```

Supported UPDATE, DELETE and MERGE operations use the managed writer. The sample TXN001 INSERT is a one-time demonstration into an appropriate test target; repeating it is not idempotent, and key constraints alone do not provide replay protection.

BigQuery manages background operations such as compaction, clustering, garbage collection and metadata generation. These operations can incur separate management compute charges.

### Production considerations

Do not assume that every native BigQuery feature is available for managed Iceberg tables.

Current documented limitations include materialized views, authorized views, certain data types, table cloning and native snapshot operations. Recently streamed records may also take longer to appear in exported Iceberg metadata than they take to become available in BigQuery.

Furthermore, external-engine read interoperability does not mean arbitrary external engines should concurrently write to a BigQuery-managed table's underlying files.

The supported writer and catalog ownership model must be respected.

[data-warehouse-diagram:bq-external-writer-ownership]

### Comparison of all four table types

| Feature                  | Native BigQuery    | BigLake external files           | Iceberg external          | BigQuery-managed Iceberg        |
| ------------------------ | ------------------ | -------------------------------- | ------------------------- | ------------------------------- |
| Physical storage         | BigQuery           | GCS or supported external store  | Object storage            | GCS                             |
| Open table format        | No                 | Not required                     | Yes                       | Yes                             |
| BigQuery DML             | Yes                | No                               | No                        | Yes                             |
| Atomic table snapshots   | Managed internally | No table-level snapshot protocol | Yes                       | Yes                             |
| File maintenance         | BigQuery           | Customer                         | External engine           | BigQuery                        |
| Multi-engine file access | Limited            | Yes                              | Yes                       | Supported                       |
| Governance               | BigQuery           | BigLake                          | BigLake/catalog           | BigQuery/catalog                |
| Metadata management      | BigQuery           | File metadata/cache              | Iceberg manifests/catalog | BigQuery                        |
| Primary use case         | Data warehouse     | Governed data lake               | Existing open lakehouse   | BigQuery-centric open lakehouse |

## 10. How does partition pruning work in Apache Iceberg?

Iceberg supports hidden partitioning, where the physical partition specification is managed by the table format rather than exposed solely through directory names.

For example, a Spark Iceberg table might use:

```sql
CREATE TABLE lakehouse.finance.transactions (
    transaction_id STRING,
    customer_id STRING,
    transaction_timestamp TIMESTAMP_LTZ,
    transaction_amount DECIMAL(18, 2)
)
USING iceberg
PARTITIONED BY (
    days(transaction_timestamp)
);
```

This timestamp-partitioned Spark example is a **separate schema variant** from the earlier DATE-based transaction table. It explicitly uses TIMESTAMP_LTZ, an instant type, mapping through Iceberg timestamptz to BigQuery TIMESTAMP; the query uses UTC instant bounds. TIMESTAMP_NTZ/Iceberg timestamp instead maps to BigQuery DATETIME and needs matching civil-time bounds. The BigQuery registration must resolve the correct schema variant before querying it. [Spark/Iceberg types](https://iceberg.apache.org/docs/latest/spark-getting-started/), [BigQuery Iceberg mapping](https://docs.cloud.google.com/bigquery/docs/iceberg-external-tables#data_mapping).

A user querying through BigQuery can write:

```sql
SELECT
    customer_id,
    SUM(transaction_amount)
FROM `finance.lakehouse.transactions_iceberg`
WHERE transaction_timestamp >=
        TIMESTAMP '2026-12-01 00:00:00 UTC'
  AND transaction_timestamp <
        TIMESTAMP '2026-12-02 00:00:00 UTC'
GROUP BY customer_id;
```

Using supported partition transformations and metadata, BigQuery can identify the relevant partitions without the user needing to reference a separate physical directory-derived partition column.

### Multiple levels of pruning

[data-warehouse-diagram:bq-external-iceberg-pruning]

Planning resolves the selected snapshot, prunes manifests and data files using partition/statistics metadata, then applies supported row-group and column pruning. The diagram is conceptual, not measured scan percentages.

Iceberg also supports partition evolution.

For example, an organization might initially partition a table by month and later switch to daily partitions as its data volume increases.

Iceberg metadata tracks the partition specification associated with different files, allowing engines to interpret historical and newer partitions together without necessarily rewriting the entire dataset immediately.

This makes Iceberg particularly attractive for long-lived, petabyte-scale tables.

## 11. When would you choose external storage over native BigQuery storage?

The decision should be based on query frequency, performance SLAs, mutability, governance, interoperability and total cost of ownership.

### Scenario 1: Large historical datasets

Suppose a financial organization stores seven years of transaction records for regulatory compliance.

| Data classification | Volume | Access pattern       |
| ------------------- | ------ | -------------------- |
| Recent 90 days      | 30 TB  | Frequently queried   |
| Previous 12 months  | 120 TB | Occasionally queried |
| Older history       | 2 PB   | Rarely queried       |

I would consider native BigQuery storage for frequently accessed data and GCS-backed BigLake tables for less frequently accessed historical data.

The historical files remain queryable without duplicating the complete archive into native storage.

However, storage classes with retrieval and minimum-duration charges should only be selected after analyzing access frequency.

### Scenario 2: Existing Spark or Iceberg lakehouse

Suppose the organization already uses:

[data-warehouse-diagram:bq-external-shared-engines]

Spark and Trino already consume the same Iceberg tables.

If BigQuery is introduced for analytics, Iceberg external tables allow it to query existing data without building another complete ingestion pipeline.

This reduces duplicate storage, synchronization failures and differences between analytical systems.

### Scenario 3: Data science and machine learning

Data science teams may need to access shared datasets using:

- PySpark.
- Python.
- Apache Trino.
- BigQuery.
- Machine learning training frameworks.

Open formats provide greater flexibility for these heterogeneous workloads.

### Scenario 4: Migration from an existing data lake

Suppose an organization wants to migrate 5 PB from an existing Parquet-based data lake.

Instead of migrating everything immediately, it can expose the existing files through external tables, identify frequently queried datasets, and selectively materialize them into native BigQuery tables.

This supports incremental migration.

### Scenario 5: High-concurrency dashboards

Suppose a reporting platform has:

- 2,000 business users.
- 500 concurrent queries.
- Dashboard refresh every five minutes.
- Strict query response-time requirements.
- Repeated aggregations and joins.

For this workload, I would generally choose native BigQuery tables for the reporting layer.

Native tables provide more predictable integration with BigQuery's storage and optimization mechanisms.

BigLake can still serve as the raw or historical data layer.

### Scenario 6: Frequent updates, deletes and CDC

Suppose customer account records are updated continuously through CDC.

Ordinary external Parquet tables are not appropriate as a BigQuery-managed upsert destination.

Better choices include native BigQuery tables or BigQuery-managed Iceberg tables. Externally managed Iceberg is also suitable when Spark or Flink owns the write path and BigQuery is a consumer.

### Decision matrix

| Requirement                             | Recommended starting point         |
| --------------------------------------- | ---------------------------------- |
| One-time analysis of GCS files          | External table                     |
| Governed access to shared Parquet files | BigLake external table             |
| Shared Spark and Trino data lakehouse   | Iceberg external table             |
| BigQuery writes with open storage       | Managed Iceberg table              |
| High-concurrency BI dashboards          | Native BigQuery                    |
| Frequently updated warehouse facts      | Native BigQuery or managed Iceberg |
| Low-frequency historical analytics      | BigLake external table             |
| Open-format portability                 | Iceberg                            |
| Maximum BigQuery feature coverage       | Native BigQuery                    |
| Gradual data lake migration             | BigLake plus native BigQuery       |

## 12. Cost considerations: Is external storage always cheaper?

No. External storage eliminates the requirement to maintain a native BigQuery copy, but it does not eliminate query processing costs.

### Native table total cost

**Native total cost = storage + compute + ingestion + applicable maintenance.**

### External table total cost

**External total cost = object storage + compute + storage operations + retrieval + applicable maintenance.**

Additional transfer or metadata processing charges may apply depending on the architecture.

### Illustrative workload comparison

Suppose an organization has 100 TB of historical data and a frequently accessed 2 TB reporting dataset derived from it.

| Metric                             | External-only design | Hybrid design |
| ---------------------------------- | -------------------- | ------------- |
| External storage                   | 100 TB               | 100 TB        |
| Native storage                     | 0 TB                 | 2 TB          |
| Data processed per reporting query | 500 GB               | 20 GB         |
| Monthly reporting queries          | 10,000               | 10,000        |
| Monthly reporting data processed   | 5,000 TB             | 200 TB        |

[data-warehouse-diagram:bq-external-cost-volume]

Ten thousand monthly queries × 500 GB gives five thousand decimal TB for external-only reporting; × twenty GB gives two hundred TB for the native serving layer, a ninety-six-percent scan-volume reduction. The additional two TB native table and its refresh/maintenance work are excluded from that reduction.

The hybrid design pays for an additional 2 TB of native storage but significantly reduces repeated query processing.

This is why storage cost alone should never drive the architecture.

For capacity-based pricing, also measure slot-hours, utilization and whether faster queries allow the organization to operate with smaller reservations.

## 13. How would you design a production data lakehouse using BigLake and BigQuery?

Consider a financial enterprise with 2 PB of historical data and daily ingestion of 5 TB.

Requirements include batch ingestion, real-time CDC, Spark transformations, machine learning, regulatory reporting and high-concurrency BI.

### Recommended architecture

[data-warehouse-diagram:bq-external-layers]

### Bronze layer

Store immutable source records, original CDC events and historical extracts in GCS.

Responsibilities include source replay, auditability, disaster recovery and historical retention.

### Silver layer

Use externally managed Apache Iceberg tables to provide cleaned and conformed business data.

Responsibilities include deduplication, CDC application, schema evolution, data validation, compaction and snapshot management.

Spark or Flink can own the write path, while BigQuery consumes the data through governed Iceberg external tables.

### Gold layer

Use native BigQuery tables for business-facing datasets such as:

```text
fact_transactions
fact_payments
fact_customer_balance
dim_customer
dim_account
dim_product
daily_revenue_kpi
monthly_risk_metrics
```

These tables are optimized for reporting through partitioning, clustering, precomputation and workload isolation.

### Incremental gold-layer materialization

For complete authoritative data covering three closed days, the revised example binds a fixed half-open date range and a retained Iceberg snapshot. Before staging, validate the publication manifest, expected partition coverage (including intentionally empty partitions), schema and source version. Use a controlled/fenced gold writer and withhold older runs from replacing newer publications. These orchestration preconditions are not implemented by the SQL transaction itself:

```sql
DECLARE start_date DATE DEFAULT DATE '2026-12-10';
DECLARE end_date DATE DEFAULT DATE '2026-12-13';
DECLARE source_snapshot_ts TIMESTAMP DEFAULT TIMESTAMP '2026-12-13 00:00:00 UTC';

-- Preconditions: approved complete publication/partition manifest, retained snapshot,
-- matching schema, validated stage totals, fenced writer and publication ordering.
CREATE TEMP TABLE refreshed_transactions AS
SELECT transaction_id, customer_id, transaction_amount, transaction_date, country
FROM `finance.silver.transactions_iceberg`
FOR SYSTEM_TIME AS OF source_snapshot_ts
WHERE transaction_date >= start_date AND transaction_date < end_date;

ASSERT (SELECT COUNT(*) = COUNT(DISTINCT transaction_id)
        FROM refreshed_transactions) AS 'Duplicate or null transaction key';
ASSERT (SELECT COUNTIF(customer_id IS NULL OR transaction_amount IS NULL
                       OR country IS NULL) = 0
        FROM refreshed_transactions) AS 'Missing required transaction fields';

BEGIN TRANSACTION;
DELETE FROM `finance.gold.fact_transactions`
WHERE transaction_date >= start_date AND transaction_date < end_date;
INSERT INTO `finance.gold.fact_transactions`
    (transaction_id, customer_id, transaction_amount, transaction_date, country)
SELECT transaction_id, customer_id, transaction_amount, transaction_date, country
FROM refreshed_transactions;
COMMIT TRANSACTION;
```

Given the same verified source snapshot and fixed range, rerunning replaces the same partitions. Key/null validation occurs before mutation, and delete/insert is atomic within the target transaction. Source files remain externally managed: freeze the chosen snapshot/files until extraction completes, and verify staged counts/aggregates against the publication manifest before opening the transaction.

This example assumes the source contains the complete authoritative data for the refreshed partitions. For CDC corrections affecting older records, use affected-partition tracking, sequence-based processing, `MERGE`, or an explicit backfill strategy.

[data-warehouse-diagram:bq-external-partition-replace]

## 14. Production challenges and how to handle them

| Challenge              | Root cause                                    | Solution                                          |
| ---------------------- | --------------------------------------------- | ------------------------------------------------- |
| Small-file problem     | Frequent writes producing tiny files          | Compaction and optimized writer configuration     |
| Slow query planning    | Millions of GCS objects                       | Metadata caching or Iceberg manifests             |
| Stale query results    | Outdated cache or Iceberg pointer             | Refresh orchestration and catalog synchronization |
| Excessive scan costs   | Missing partition predicates                  | Partition pruning and mandatory partition filters |
| Inconsistent reads     | Files modified during queries                 | Immutable publishing or Iceberg snapshots         |
| Schema mismatch        | Upstream writers change schema                | Schema contracts and compatibility validation     |
| Security bypass        | Direct storage access                         | Restrict bucket IAM and use governed access paths |
| Slow dashboards        | Repeated external scans                       | Native reporting tables and preaggregation        |
| Storage growth         | Retained snapshots and orphan files           | Iceberg retention and garbage collection          |
| Cross-region issues    | Incompatible dataset and bucket locations     | Co-location and regional architecture             |
| Cache refresh failures | Insufficient compute or concurrency conflicts | Monitoring, retries and appropriate capacity      |
| Metadata pointer drift | External Iceberg commits not synchronized     | Catalog integration or automated pointer updates  |

### 14.1 Small-file problem

Suppose Spark writes 1 TB of data.

| Average file size | Approximate file count |
| ----------------- | ---------------------- |
| 1 MB              | 1,000,000              |
| 10 MB             | 100,000                |
| 100 MB            | 10,000                 |
| 256 MB            | 3,907                  |
| 512 MB            | 1,954                  |

[data-warehouse-diagram:bq-external-small-files]

The table uses decimal TB/MB and ceilings for fractional files: 1,000,000; 100,000; 10,000; 3,907; and 1,954 for the stated sizes. These units differ from the earlier MiB file-size heuristic.

Reading one million small objects introduces much more metadata and file-opening overhead than reading several thousand appropriately sized objects.

A compaction strategy is therefore essential for streaming-generated data lakes.

### 14.2 Monitoring external query performance

```sql
SELECT
    user_email,
    job_id,
    statement_type,
    parent_job_id,
    total_bytes_billed IS NULL AS billed_bytes_unknown,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms,
    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_ms,
    query
FROM `region-us.INFORMATION_SCHEMA.JOBS_BY_PROJECT`
WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 7 DAY
)
AND job_type = 'QUERY'
AND (statement_type IS NULL OR statement_type != 'SCRIPT')
AND state = 'DONE'
AND error_result IS NULL
ORDER BY total_slot_ms DESC
LIMIT 20;
```

For production workloads, correlate these metrics with file counts, file sizes, metadata refresh status, snapshot age and GCS storage operations.

A slow external query is not always a compute capacity problem. Adding more slots might not resolve excessive object discovery, poorly sized files or stale metadata.

### 14.3 Data residency

For a European financial workload with strict regional requirements, one possible design is:

[data-warehouse-diagram:bq-external-residency]

Validate the location compatibility rules, backup policies, encryption keys and downstream data-transfer paths.

Using externally stored data does not automatically guarantee regulatory compliance.

## 15. Frequently asked interview follow-up questions

### Q1. Does creating an external table copy the data into BigQuery?

No. It registers a table definition that points to the external data.

### Q2. Can we perform INSERT, UPDATE, DELETE or MERGE on an external table?

Not on ordinary external tables or BigLake external tables. BigQuery-managed Iceberg tables are a different writable table type.

### Q3. Does BigLake replace BigQuery?

No. BigLake complements BigQuery by providing governed external storage access and open lakehouse capabilities.

### Q4. Can we convert an external table into a BigLake table?

Yes. For supported GCS external tables, associate the table definition with a cloud resource connection and configure the connection's storage permissions.

### Q5. Is BigLake metadata caching the same as query result caching?

No.

| Metadata cache                        | Query result cache                              |
| ------------------------------------- | ----------------------------------------------- |
| Stores external file metadata         | Stores previous query results                   |
| Optimizes planning and discovery      | Avoids eligible query re-execution              |
| Does not store complete query results | Stores the result dataset                       |
| Has configurable staleness            | Has separate eligibility and invalidation rules |

### Q6. Can BigQuery query new files automatically?

For wildcard-based external tables, matching new files can be discovered during live metadata retrieval.

For metadata-cached tables, visibility can depend on cache refresh timing. For Iceberg tables, files must belong to the snapshot being queried.

### Q7. Can we cluster external tables?

Traditional external tables and BigLake external tables do not support native BigQuery clustering.

However, upstream systems can physically sort and organize their files. BigQuery-managed Iceberg tables have their own supported clustering capabilities.

### Q8. Can we create materialized views on BigLake tables?

Yes, for eligible BigLake external tables with the required metadata caching or Iceberg configurations, subject to materialized view restrictions.

This does not mean that all table types support materialized views. BigQuery-managed Iceberg tables currently have a separate restriction.

### Q9. Does Iceberg store actual records inside its metadata files?

No. Iceberg metadata describes the table state and references physical data and delete files.

### Q10. Does external storage mean zero data duplication?

Not necessarily. Iceberg may retain historical files for snapshots, and downstream reporting tables may deliberately duplicate selected records or aggregates.

The objective is to avoid unnecessary duplication, not to eliminate all physical copies regardless of performance or recovery requirements.

### Q11. Can external tables guarantee transactional consistency?

Traditional file-based external tables do not provide table-level snapshot consistency guarantees.

Iceberg provides snapshot-based consistency when its catalog and commit protocols are used correctly.

### Q12. Are dry-run estimates always accurate for external queries?

No. External scans can be difficult to estimate before execution. Some dry runs can report a lower bound of zero bytes despite the executed query processing data.

Use partition filters, query cost controls and actual workload measurements rather than relying exclusively on dry-run estimates.

## 16. Final interview-ready answer

External tables in BigQuery allow us to query data stored outside native BigQuery storage, such as Parquet files in Google Cloud Storage, without physically loading the data into the warehouse. BigQuery maintains the table definition and executes SQL using its distributed query engine, while the physical data remains in object storage.

BigLake extends this architecture by introducing access delegation through cloud resource connections. Instead of granting every analyst direct GCS permissions, we grant storage access to a connection-associated service account and enforce fine-grained access policies through BigQuery, including row-level security, column-level security and data masking.

For large data lakes, BigLake metadata caching reduces file discovery overhead, while Hive-style partition pruning and columnar file optimizations reduce unnecessary data scanning.

BigQuery also integrates with Apache Iceberg, which provides snapshot-based consistency, schema evolution, hidden partitioning and open-format interoperability. We can query externally managed Iceberg tables or create BigQuery-managed Iceberg tables that support BigQuery write operations while storing data in customer-owned GCS buckets.

In production, I would choose external or Iceberg storage for large historical datasets, shared multi-engine workloads and open lakehouse architectures. I would generally choose native BigQuery storage for frequently queried datasets, high-concurrency reporting and workloads that require broad BigQuery feature support.

**For large enterprise architectures, a hybrid approach is often the most practical: an open, governed data lake for shared and historical data, combined with optimized native BigQuery tables for business-critical serving workloads.**

The implementation examples above use illustrative project names, regions, schemas and workload sizes. They have been checked against documented capabilities but have not been executed against a live Google Cloud project.

### Official documentation

- [BigQuery external tables](https://docs.cloud.google.com/bigquery/docs/external-tables)
- [BigLake external tables and access delegation](https://docs.cloud.google.com/bigquery/docs/biglake-intro)
- [Metadata caching](https://docs.cloud.google.com/bigquery/docs/metadata-caching-external-tables)
- [Hive-partitioned external data](https://docs.cloud.google.com/bigquery/docs/hive-partitioned-queries)
- [Apache Iceberg external tables](https://docs.cloud.google.com/bigquery/docs/iceberg-external-tables)
- [Apache Iceberg managed tables](https://docs.cloud.google.com/bigquery/docs/biglake-iceberg-tables-in-bigquery)
