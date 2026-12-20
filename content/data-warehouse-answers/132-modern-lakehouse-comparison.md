# How do the three platforms support modern lakehouse architectures?

Amazon Redshift, Snowflake, and Google BigQuery increasingly support modern lakehouse architectures by allowing analytical workloads to operate directly on data stored in cloud object storage, without requiring all data to be ingested into proprietary warehouse storage.

Their approaches differ significantly in terms of catalog integration, storage ownership, transaction management, interoperability, query optimization, and governance.

The three major capabilities are:

- **Amazon Redshift Spectrum:** Query external data stored in Amazon S3, including Apache Iceberg tables.
- **Snowflake Iceberg Tables:** Combine Snowflake's compute and governance capabilities with the open Apache Iceberg table format.
- **Google BigLake:** Provide a unified data lakehouse architecture connecting BigQuery, object storage, open table formats, and multiple processing engines.

## 1. What is a modern lakehouse architecture?

A data lakehouse combines the flexibility and relatively low storage cost of a data lake with the reliability, governance, transactional capabilities, and analytical performance of a data warehouse.

Traditional data architecture often involves maintaining two copies of the same data.

#### Traditional data warehouse architecture

[data-warehouse-diagram:dw-open-lake-traditional]

#### Modern open lakehouse architecture

[data-warehouse-diagram:dw-open-lake-open]

Conceptual architecture. Actual cross-platform access depends on catalog compatibility, storage location, permissions, and supported Iceberg features.

Apache Iceberg provides a table abstraction over files stored in object storage. Its capabilities include:

- ACID transactions and atomic snapshot commits.
- Schema evolution and partition evolution.
- Snapshot isolation and historical queries.
- File-level statistics and metadata-based pruning.
- Row-level updates and deletes through supported engines.
- Interoperability between independent processing engines.

The primary objective is to **decouple the analytical compute engine from the physical storage and table format**.

## 2. High-level comparison

This comparison uses documented capabilities reviewed in December 2026. Validate the exact region, deployment, catalog, format version, delete representation and feature status for the intended workload. The SQL snippets are platform-specific alternatives, not one sequential deployment script. Configure the named roles, catalogs, storage credentials, schema and connections before use.

| Feature                         | Redshift                         | Snowflake                        | BigQuery                             |
| ------------------------------- | -------------------------------- | -------------------------------- | ------------------------------------ |
| Lakehouse technology            | Spectrum and Iceberg integration | Iceberg Tables                   | BigLake and Lakehouse                |
| Primary object storage          | Amazon S3                        | S3, GCS, Azure Storage           | GCS, with cross-cloud access         |
| Open table format               | Apache Iceberg                   | Apache Iceberg                   | Apache Iceberg                       |
| Primary external catalog        | AWS Glue                         | Iceberg REST, Glue, Open Catalog | Lakehouse runtime catalog            |
| Iceberg reads                   | Yes                              | Yes                              | Yes                                  |
| Iceberg writes                  | Supported on eligible compute    | Supported for eligible catalogs  | Depends on table management mode     |
| Native and external table joins | Yes                              | Yes                              | Yes, subject to location constraints |
| Storage ownership               | Customer-managed S3              | Customer or Snowflake managed    | Customer-managed object storage      |
| Governance                      | IAM and Lake Formation           | RBAC and Horizon Catalog         | IAM and Lakehouse governance         |
| Multi-cloud interoperability    | Primarily AWS-centric            | Strong                           | Strong through cross-cloud access    |
| Primary compute                 | Nodes or RPUs                    | Virtual warehouses               | Slots                                |

## 3. Amazon Redshift Spectrum

### 3.1 What is Redshift Spectrum?

Redshift Spectrum enables Redshift to execute SQL queries against data stored in Amazon S3 without first loading it into native Redshift tables.

It supports several external data formats, including Parquet, ORC, Avro, CSV and transactional table formats such as Apache Iceberg.

### 3.2 How does query execution work?

When a user executes a query against an external table:

1. Redshift parses and optimizes the SQL query.
2. It obtains external table metadata from the catalog.
3. For Iceberg tables, it resolves snapshot and manifest metadata.
4. It identifies relevant data files using partition and file-level statistics.
5. The data lake execution engine reads the required S3 files.
6. Eligible filtering and aggregation operations are pushed into the lake scanning layer.
7. Intermediate results are processed and combined with native Redshift data when necessary.
8. The final result is returned to the client.

[data-warehouse-diagram:dw-open-lake-rs-query]

Traditional Spectrum uses a managed scanning layer; RG and Serverless use an integrated lake query engine on their compute. Their lake queries have no separate Spectrum scan charge, while applicable RA3 Spectrum queries have the separate model. Validate complete compute, storage, request and transfer costs. [Redshift lake execution](https://docs.aws.amazon.com/redshift/latest/gsg/data-lake.html), [Serverless billing](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-billing.html).

### 3.3 Implementation example

Suppose an organization stores five years of transaction history in S3 using Apache Iceberg.

```text
s3://enterprise-lake/finance/transactions/
    metadata/
    data/
```

The table is registered in AWS Glue:

```text
Database: finance_lake
Table: transactions
```

Create an external schema in Redshift:

```sql
CREATE EXTERNAL SCHEMA lake_finance
FROM DATA CATALOG
DATABASE 'finance_lake'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftLakeRole'
REGION 'us-east-1';
```

Query the Iceberg table:

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM lake_finance.transactions
WHERE transaction_date >= '2026-01-01'
GROUP BY customer_id;
```

Join external data with a native Redshift table:

```sql
SELECT
    c.customer_id,
    c.customer_name,
    c.customer_segment,
    SUM(t.amount) AS total_amount
FROM lake_finance.transactions t
JOIN warehouse.dim_customer c
    ON t.customer_id = c.customer_id
WHERE t.transaction_date >= '2026-01-01'
GROUP BY
    c.customer_id,
    c.customer_name,
    c.customer_segment;
```

The revised examples consistently use amount. The join includes customer_id in the grouping and assumes warehouse.dim_customer has one authorized current row per complete customer identity; duplicate dimension rows would multiply amounts. This is current-attribute enrichment of historical transactions. Historical/as-known segmentation requires the appropriate effective-time and availability-version join, not a raw current-dimension join. The amount examples assume a single validated INR/source/tenant scope; add currency and complete namespaces for shared multi-currency data.

### 3.4 Does Redshift support writing to Iceberg?

Historically, Redshift's Iceberg integration was primarily used for reading externally managed tables.

However, current Redshift Iceberg support includes:

```text
INSERT
UPDATE
DELETE
MERGE
```

Documented Iceberg DML is available on Serverless and eligible RG compute; RA3 Spectrum is read-only for this integration. Compatible existing tables must satisfy the supported version, Parquet, catalog and table-property restrictions. Equality-delete files are not supported by the documented read path. These are not general DML guarantees for all Spectrum external tables. [Redshift Iceberg capabilities](https://docs.aws.amazon.com/prescriptive-guidance/latest/apache-iceberg-on-aws/working-with-iceberg-tables-by-using-amazon-redshift.html).

For example:

```sql
UPDATE lake_finance.transactions
SET transaction_status = 'COMPLETED'
WHERE transaction_id = 1001;
```

This is subject to compute compatibility, table format version, catalog registration, permissions and other Iceberg restrictions.

**Important interview distinction:** Do not confuse traditional Spectrum external tables, which have significant DML restrictions, with the newer transactional Iceberg integration.

[data-warehouse-diagram:dw-open-lake-rs-write]

### 3.5 Advantages of Redshift Spectrum

- Avoids mandatory ingestion of historical data into Redshift.
- Integrates naturally with Glue, EMR, Athena, S3 and Lake Formation.
- Allows native and external data to be combined.
- Supports partition pruning and predicate pushdown.
- Enables separation of frequently accessed data from archival data.
- Supports an existing AWS-centric data engineering ecosystem.

### 3.6 Limitations

External tables generally provide less direct physical optimization control than native Redshift tables. You cannot simply assign Redshift distribution and sort keys to externally managed Iceberg files.

Other considerations include S3 access latency, file fragmentation, catalog permissions, cross-region restrictions, statistics quality and Iceberg feature compatibility.

## 4. Snowflake Iceberg Tables

### 4.1 What are Snowflake Iceberg tables?

Snowflake Iceberg tables allow Snowflake virtual warehouses to query and, in supported configurations, modify tables stored using Apache Iceberg and Parquet rather than Snowflake's conventional proprietary table representation.

They combine Snowflake's SQL engine with open-format storage.

### 4.2 Types of Snowflake Iceberg tables

There are two principal catalog management approaches.

#### A. Snowflake-managed Iceberg tables

Snowflake acts as the Iceberg catalog and manages the table lifecycle.

Snowflake is responsible for operations such as:

- Table metadata management.
- Snapshot commits.
- Data manipulation.
- Supported automatic compaction.
- File and metadata lifecycle management.

Data can reside in customer-owned object storage or supported Snowflake-managed storage.

[data-warehouse-diagram:dw-open-lake-sf-managed]

Example:

```sql
CREATE ICEBERG TABLE finance.transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount NUMBER(18,2)
)
CATALOG = 'SNOWFLAKE'
EXTERNAL_VOLUME = 'finance_volume'
BASE_LOCATION = 'transactions';
```

Users can execute familiar SQL operations:

```sql
INSERT INTO finance.transactions
VALUES (1001, 501, '2026-12-01', 2500.00);
```

Compatible external engines can access Snowflake-managed Iceberg tables using supported catalog access mechanisms, including Snowflake Horizon Catalog.

#### B. Externally managed Iceberg tables

An external catalog is responsible for maintaining the authoritative Iceberg metadata.

Examples include:

- AWS Glue Data Catalog.
- Apache Polaris.
- Snowflake Open Catalog.
- Databricks Unity Catalog.
- Other supported Iceberg REST catalogs.

Snowflake connects to the external catalog and obtains table metadata.

The November-eighteenth-2026 release made native Glue integration writes/catalog-linked databases generally available on AWS for supported Iceberg v2/v3 tables. Writes need additional Glue/storage permissions; catalog-linked write modes must be explicitly reviewed. This is a scoped feature release, not universal writes to every external catalog/table. [Snowflake Glue-write release](https://docs.snowflake.com/en/release-notes/2026/other/2026-11-18-glue-native-catalog-writes).

### 4.3 Implementation using an external catalog

The implementation typically involves five steps.

[data-warehouse-diagram:dw-open-lake-sf-external]

| Step | Configuration                                                     |
| ---- | ----------------------------------------------------------------- |
| 1    | Create or identify the object storage bucket                      |
| 2    | Configure cloud IAM permissions                                   |
| 3    | Create an external volume or configure catalog-vended credentials |
| 4    | Create a catalog integration                                      |
| 5    | Register individual tables or create a catalog-linked database    |

An illustrative AWS Glue catalog integration:

```sql
CREATE CATALOG INTEGRATION glue_catalog
    CATALOG_SOURCE = GLUE
    TABLE_FORMAT = ICEBERG
    GLUE_AWS_ROLE_ARN =
        'arn:aws:iam::123456789012:role/SnowflakeGlueRole'
    GLUE_CATALOG_ID = '123456789012'
    GLUE_REGION = 'us-east-1'
    CATALOG_NAMESPACE = 'finance_lake'
    ENABLED = TRUE;
```

Once the corresponding external volume and permissions are configured:

```sql
CREATE ICEBERG TABLE finance.transactions
    EXTERNAL_VOLUME = 'finance_volume'
    CATALOG = 'glue_catalog'
    CATALOG_TABLE_NAME = 'transactions';
```

Query the table:

```sql
SELECT
    transaction_date,
    SUM(amount) AS daily_amount
FROM finance.transactions
GROUP BY transaction_date;
```

A catalog-linked database can also provide automatic discovery and synchronization of tables from a supported external catalog.

### 4.4 Advantages of Snowflake Iceberg tables

Snowflake's independent virtual warehouses can access shared Iceberg data without requiring a separate physical table copy for each workload.

For example:

[data-warehouse-diagram:dw-open-lake-sf-workloads]

Illustrative workload allocation: ETL uses an XL warehouse, BI Medium and data science Large against one authoritative compatible Iceberg transactions table. These are examples, not measured sizing requirements.

Other benefits include workload isolation, SQL-based transformations, multi-cloud storage compatibility and access to Snowflake's governance ecosystem.

### 4.5 Limitations

Compared with native Snowflake tables:

- Some platform-specific features have different support or restrictions.
- Performance depends on external file organization.
- Catalog synchronization can affect freshness.
- Storage access and cloud IAM must be maintained.
- Table maintenance responsibilities depend on the management mode.
- Not every Iceberg specification feature is supported.

Snowflake documents v2 position deletes and v3 deletion vectors, with no equality-delete support in the stated configurations. Match the actual writer output to every reader; copy-on-write configuration is a baseline, not proof that no incompatible files already exist. [Snowflake Iceberg management](https://docs.snowflake.com/en/user-guide/tables-iceberg-manage).

## 5. Google BigLake

### 5.1 What is BigLake?

BigLake is Google's technology for bringing warehouse-style analytics and governance to data stored outside traditional BigQuery native storage.

Google's broader Lakehouse architecture includes BigLake external tables, managed Iceberg tables, a runtime catalog, catalog federation and cross-cloud data access.

### 5.2 Types of BigLake and Iceberg integration

It is important to distinguish the following capabilities.

| Table type                              | Storage                  | Management                         |
| --------------------------------------- | ------------------------ | ---------------------------------- |
| Native BigQuery table                   | BigQuery-managed storage | BigQuery                           |
| Conventional BigLake external table     | External object storage  | External data producer             |
| Iceberg external table                  | Object storage           | External Iceberg engine or catalog |
| BigQuery-managed Iceberg table          | Customer-owned GCS       | BigQuery                           |
| Lakehouse runtime catalog Iceberg table | GCS                      | Shared Iceberg catalog             |
| Federated remote Iceberg table          | Remote cloud storage     | Remote catalog                     |

### 5.3 BigLake external tables

BigLake provides delegated storage access. Users can query tables through BigQuery without necessarily having direct access to the underlying storage bucket.

[data-warehouse-diagram:dw-open-lake-bq-access]

For example:

```sql
CREATE EXTERNAL TABLE
    `enterprise.finance.transactions_external`
WITH CONNECTION
    `enterprise.us.lake_connection`
OPTIONS (
    format = 'PARQUET',
    uris = [
        'gs://enterprise-lake/finance/transactions/*.parquet'
    ]
);
```

Users query the external table using ordinary SQL:

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM `enterprise.finance.transactions_external`
GROUP BY customer_id;
```

This is useful for querying conventional Parquet datasets. However, an Iceberg dataset must be accessed through its Iceberg metadata rather than by directly reading every Parquet file.

### 5.4 BigQuery-managed Iceberg tables

BigQuery also supports managed Apache Iceberg tables whose files reside in customer-owned Cloud Storage buckets.

This gives users a managed BigQuery experience while preserving open-format data storage.

An illustrative creation statement:

```sql
CREATE TABLE `enterprise.finance.transactions` (
    transaction_id INT64,
    customer_id INT64,
    transaction_date DATE,
    amount NUMERIC
)
WITH CONNECTION `enterprise.us.lake_connection`
OPTIONS (
    file_format = 'PARQUET',
    table_format = 'ICEBERG',
    storage_uri = 'gs://enterprise-lake/iceberg/transactions'
);
```

BigQuery manages the supported table operations and storage optimization.

BigQuery-managed Iceberg tables support BigQuery writes and supported external reads, not arbitrary external-engine writes. Lakehouse runtime-catalog tables provide open-engine reads/writes and supported BigQuery reads; BigQuery DML for that management mode is preview and needs the documented configuration. These are distinct commit owners, not interchangeable labels. [Google table-mode comparison](https://docs.cloud.google.com/bigquery/docs/lakehouse-in-bigquery).

### 5.5 Lakehouse runtime catalog

[data-warehouse-diagram:dw-open-lake-bq-modes]

Google's Lakehouse runtime catalog provides a managed catalog accessible through the Apache Iceberg REST protocol.

It enables supported engines such as Spark, Trino and BigQuery to discover open-format tables and access their metadata.

The catalog can manage Iceberg tables directly or expose data from supported remote catalogs.

The runtime catalog uses Iceberg REST with supported v2 and preview v3 tables. BigQuery DML requires the documented gcp.biglake.bigquery-dml.enabled property and preview-compatible setup. Confirm unsupported operations and maintenance ownership; do not treat the BigQuery-managed table DDL earlier as a runtime-catalog registration. [Lakehouse concepts](https://docs.cloud.google.com/lakehouse/docs/key-concepts).

### 5.6 Cross-cloud data access

BigQuery can also access data stored outside Google Cloud.

Google's current Lakehouse cross-cloud integration supports remote catalogs such as AWS Glue, Databricks Unity Catalog and Snowflake Horizon Catalog.

This means an Iceberg table stored in S3 can be discovered through its AWS Glue catalog and queried through BigQuery without requiring a permanent ingestion pipeline.

BigQuery Omni also provides supported cross-cloud external querying capabilities.

[data-warehouse-diagram:dw-open-lake-bq-crosscloud]

Current supported federated catalog connections include Glue on AWS and eligible Unity/Horizon configurations. The November-2026 release documents GA cross-cloud catalog access and optional caching. This does not eliminate transfer, topology, authentication, quota or supported-region constraints; remote-file caching creates another governed data footprint. [Lakehouse release notes](https://docs.cloud.google.com/lakehouse/docs/release-notes), [Supported cross-cloud configurations](https://docs.cloud.google.com/lakehouse/docs/regions-capabilities-cross-cloud-connections).

## 6. How does each platform integrate with external catalogs?

### 6.1 What is an Iceberg catalog?

An Iceberg catalog is not simply a repository containing table and column names.

It identifies tables, resolves their authoritative metadata locations, and coordinates metadata commits when tables are modified.

The catalog points to authoritative metadata, which determines the valid files belonging to a table snapshot.

When Spark writes a new batch of data:

1. Spark reads the current table metadata.
2. Spark writes new data files.
3. It generates updated manifests and metadata.
4. It attempts an atomic catalog commit.
5. The catalog points to the newly committed metadata.
6. Other compatible query engines discover the new snapshot.

This is how multiple engines can operate on the same logical table without relying on directory listing alone.

[data-warehouse-diagram:dw-open-lake-catalog]

### 6.2 Redshift catalog integration

Redshift primarily uses AWS Glue Data Catalog for Iceberg.

Traditional Spectrum also supports catalogs such as Apache Hive Metastore, but that does not mean every traditional catalog configuration supports transactional Iceberg operations.

AWS Glue provides table discovery, schema information, Iceberg metadata references and integrations with Lake Formation. Redshift can additionally discover supported federated Iceberg catalogs through Glue catalog federation.

### 6.3 Snowflake catalog integration

Snowflake supports multiple approaches:

| Catalog                   | Integration                                           |
| ------------------------- | ----------------------------------------------------- |
| Snowflake                 | Snowflake-managed Iceberg                             |
| AWS Glue                  | Native Glue integration or supported REST integration |
| Snowflake Open Catalog    | Iceberg REST                                          |
| Apache Polaris            | Iceberg REST                                          |
| Databricks Unity Catalog  | Supported Iceberg REST integration                    |
| Other compatible catalogs | Iceberg REST, subject to compatibility                |

Catalog discovery/commit authority and storage authorization are separate. Snowflake needs the appropriate external-volume or supported credential-vending path, while Glue permissions/trust authorize the catalog operations. A successful catalog lookup is not proof that every referenced data/delete file or encryption key is accessible. [Snowflake Glue integration](https://docs.snowflake.com/en/sql-reference/sql/create-catalog-integration-glue).

### 6.4 BigQuery catalog integration

Google provides a managed Iceberg REST catalog through its Lakehouse runtime catalog.

It also supports federating supported remote catalogs, allowing BigQuery and compatible processing engines to discover tables managed elsewhere.

An older approach is registering an Iceberg external table using a specific metadata JSON URI. The disadvantage is that the metadata URI may need to be manually updated when new snapshots are committed. Google recommends catalog-based alternatives for most such use cases.

### 6.5 Catalog comparison

| Capability                       | Redshift                           | Snowflake                                  | BigQuery                               |
| -------------------------------- | ---------------------------------- | ------------------------------------------ | -------------------------------------- |
| Native Iceberg catalog ecosystem | AWS Glue                           | Snowflake catalog                          | Lakehouse runtime catalog              |
| REST catalog integration         | Primarily through Glue ecosystem   | Supported                                  | Supported                              |
| External catalog federation      | Through Glue                       | Catalog-linked databases and integrations  | Cross-cloud catalog federation         |
| Automatic table discovery        | Supported through catalog mounting | Supported through catalog-linked databases | Supported through catalog integrations |
| Fine-grained access              | Lake Formation                     | Snowflake RBAC                             | IAM and fine-grained policies          |
| Catalog-independent architecture | Moderate                           | Strong                                     | Strong                                 |

## 7. Can all three query the same Apache Iceberg dataset?

**Yes. All three platforms can query a shared Iceberg dataset under compatible catalog, storage, permission and table-format configurations.**

However, supporting Apache Iceberg does not mean that every Iceberg table can automatically be queried by every engine.

### 7.1 Example: Shared enterprise Iceberg lakehouse

[data-warehouse-diagram:dw-open-lake-shared]

Assume an organization has the following infrastructure:

| Component           | Technology                           |
| ------------------- | ------------------------------------ |
| Storage             | Amazon S3                            |
| Table format        | Apache Iceberg v2                    |
| File format         | Parquet                              |
| Catalog             | AWS Glue                             |
| CDC ingestion       | Debezium and Kafka                   |
| Data transformation | Apache Spark                         |
| Orchestration       | Airflow                              |
| Query engines       | Redshift, Snowflake, BigQuery, Trino |

### 7.2 Step 1: Create the Iceberg table using Spark

The shared example consistently registers the Glue namespace **finance_lake**. Spark uses lake.finance_lake.transactions; Redshift exposes lake_finance.transactions; Snowflake uses its local finance.transactions alias backed by finance_lake; the BigQuery identifier is a configured federated alias. The physical table uses amount and transaction_status, and explicitly chooses the same S3 location shown earlier. The Snowflake-managed and BigQuery-managed creation examples are alternative tables/modes, not operations to run against this shared namespace in sequence.

Configure compatible Spark/Iceberg/AWS dependencies, namespace, trusted credentials, locking/commit support and permissions before the following submission properties. Protect required identity, decimal amount, date, status and update metadata through validation; this minimal example assumes one current transaction per globally qualified ID in one INR scope.

```properties
spark.sql.extensions=org.apache.iceberg.spark.extensions.IcebergSparkSessionExtensions

spark.sql.catalog.lake=org.apache.iceberg.spark.SparkCatalog

spark.sql.catalog.lake.catalog-impl=org.apache.iceberg.aws.glue.GlueCatalog

spark.sql.catalog.lake.io-impl=org.apache.iceberg.aws.s3.S3FileIO

spark.sql.catalog.lake.warehouse=s3://enterprise-lake/
```

Create the table:

```sql
CREATE TABLE lake.finance_lake.transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18,2),
    transaction_status STRING,
    updated_at TIMESTAMP
)
USING iceberg
PARTITIONED BY (months(transaction_date))
LOCATION 's3://enterprise-lake/finance/transactions/'
TBLPROPERTIES (
    'format-version' = '2',
    'write.format.default' = 'parquet',
    'write.target-file-size-bytes' = '536870912',
    'write.delete.mode' = 'copy-on-write',
    'write.update.mode' = 'copy-on-write',
    'write.merge.mode' = 'copy-on-write'
);
```

Here, copy-on-write is intentionally selected to improve compatibility by avoiding unsupported row-level delete representations.

The 512 MiB target file size is an illustrative starting point, not a universal requirement.

### 7.3 Step 2: Query from Redshift

Configure the external schema against Glue.

```sql
SELECT
    transaction_date,
    SUM(amount)
FROM lake_finance.transactions
GROUP BY transaction_date;
```

Redshift resolves the Iceberg metadata and reads the relevant files directly from S3.

### 7.4 Step 3: Query from Snowflake

Configure Glue catalog integration and storage authorization, then register the table or use a catalog-linked database.

```sql
SELECT
    transaction_date,
    SUM(amount)
FROM finance.transactions
GROUP BY transaction_date;
```

Snowflake reads the same authoritative dataset using its own virtual warehouse.

### 7.5 Step 4: Query from BigQuery

Configure a supported AWS Glue cross-cloud connection, expose the catalog through Google's Lakehouse integration and query the discovered table.

Conceptually:

```sql
SELECT
    transaction_date,
    SUM(amount)
FROM `enterprise.federated_finance.transactions`
GROUP BY transaction_date;
```

The exact table identifier depends on the configured catalog and connection.

BigQuery's current Lakehouse integration explicitly supports access to Iceberg data discovered from AWS Glue.

### 7.6 What happens when Spark writes new data?

Suppose the initial table contains 100 million transactions.

[data-warehouse-diagram:dw-open-lake-snapshot]

Illustrative append: snapshot labeled **101** has **one hundred million rows**; a committed append of **five million distinct new rows** produces snapshot labeled **102** with **105 million**. Redshift, Snowflake, BigQuery and Trino return **105,000,000** only after each resolves that same supported committed snapshot. These are example identifiers, not a rule that real Iceberg snapshot IDs are consecutive.

No full warehouse ingestion copy is required merely to read that compatible shared table. Catalog refresh, authorized metadata synchronization, optional cache maintenance and actual reader support are still required; this is not a guarantee of immediate identical visibility after every commit.

However, different catalog refresh intervals and caching mechanisms may cause temporary differences in data visibility.

### 7.7 Critical interoperability restrictions

| Compatibility area | Potential problem                                                  |
| ------------------ | ------------------------------------------------------------------ |
| Iceberg version    | Not every deployment supports every specification version          |
| Equality deletes   | Unsupported by Redshift and Snowflake in documented configurations |
| Position deletes   | Support varies by engine and version                               |
| Deletion vectors   | Require compatible Iceberg v3 support                              |
| Data types         | Decimal, timestamp and nested type mappings may differ             |
| Catalog commits    | Multiple writers require compatible commit mechanisms              |
| Encryption         | Each engine needs appropriate key access                           |
| Permissions        | Catalog access and object storage access are separate              |
| Region             | Cross-cloud or cross-region access may be restricted               |
| Schema evolution   | Changes must be compatible with all consumers                      |

Both Redshift and Snowflake have documented restrictions around equality deletes, making this especially important for CDC pipelines using Flink or Spark.

### 7.8 Why not directly query the Parquet files?

This is a common lakehouse design mistake.

Suppose the Iceberg table originally contains:

```text
data-file-A.parquet
data-file-B.parquet
```

An update rewrites the second file:

```text
data-file-A.parquet
data-file-B.parquet
data-file-C.parquet
```

The current Iceberg snapshot references only:

```text
data-file-A.parquet
data-file-C.parquet
```

The old file remains in storage for historical snapshots.

If an engine directly scans all Parquet files using a wildcard, it may read obsolete rows and produce incorrect results.

**Iceberg metadata, rather than the directory contents, defines the current logical table.**

[data-warehouse-diagram:dw-open-lake-metadata-read]

## 8. What are the advantages of avoiding proprietary storage formats?

### 8.1 Reduced vendor lock-in

A proprietary warehouse format generally makes direct file-level access from competing engines difficult.

An open Iceberg table can be accessed through multiple compatible compute engines.

For example, an organization may initially use Spark and Redshift but later introduce Trino, Snowflake or BigQuery without necessarily migrating the underlying historical dataset.

This does not eliminate vendor lock-in completely. Catalogs, security policies, SQL dialects, orchestration and platform-specific optimizations can still introduce dependencies.

### 8.2 Reduced data duplication

Consider an enterprise with a 100 TB analytical dataset.

In a traditional architecture, the organization might maintain separate copies for each platform.

[data-warehouse-diagram:dw-open-lake-duplication]

Separate logical-copy example: **one hundred TB raw lake + one hundred TB Redshift + one hundred TB Snowflake + one hundred TB BigQuery = four hundred TB**. One shared authoritative one-hundred-TB population removes **seventy-five percent of this logical duplication**. Actual physical storage includes compression, history, deletes, caches, DR, serving copies and temporary work.

Additional benefits include fewer synchronization pipelines, fewer reconciliation problems and fewer copies of sensitive information to govern.

### 8.3 Compute engine flexibility

Different engines can be selected for different workloads.

| Workload                      | Example engine |
| ----------------------------- | -------------- |
| High-volume ETL               | Spark          |
| Stateful stream processing    | Flink          |
| Interactive federated queries | Trino          |
| AWS-based BI                  | Redshift       |
| Isolated analytical workloads | Snowflake      |
| Serverless analytics and ML   | BigQuery       |

The organization does not have to use a single query engine for every type of computation.

[data-warehouse-diagram:dw-open-lake-flexibility]

### 8.4 Independent storage and compute scaling

Suppose an organization has 500 TB of historical data but queries only 5 TB regularly.

An open lakehouse allows object storage to grow independently of analytical compute.

Compute can be provisioned only when processing is needed, while historical data remains in durable object storage.

### 8.5 Easier migration

Migrating 1 PB between cloud regions or proprietary systems can introduce significant transfer costs, operational complexity and downtime.

With open tables, migration to another compatible engine may require only catalog configuration, permissions, SQL conversion and application changes, rather than a full physical data export.

This is particularly valuable when the data remains in its existing cloud and region.

### 8.6 Common data foundation for AI and machine learning

Data scientists can use Spark or Python-based processing engines to access the same curated data used by SQL analytical platforms.

For example, a financial transactions table can support:

- Revenue reporting in Redshift.
- Customer segmentation in Snowflake.
- Predictive analytics in BigQuery.
- Fraud detection feature engineering in Spark.
- Exploratory analysis in Trino.

This reduces inconsistencies between business reporting and machine learning datasets.

### 8.7 Disadvantages of open storage formats

Open formats also introduce operational responsibilities.

| Advantage                | Corresponding trade-off               |
| ------------------------ | ------------------------------------- |
| Vendor independence      | Cross-engine compatibility management |
| Shared storage           | Shared failure and corruption domain  |
| Multiple writers         | Commit conflicts                      |
| Historical snapshots     | Storage accumulation                  |
| Flexible data layout     | Compaction and optimization overhead  |
| Open catalog integration | More complex authentication           |
| Lower duplication        | Potentially higher remote query costs |
| Multiple compute engines | Governance consistency challenges     |

Open formats provide flexibility, but native managed tables generally provide a simpler operational experience.

## 9. Performance trade-offs: External tables vs native tables

### 9.1 General comparison

| Performance characteristic | Native tables              | External Iceberg tables               |
| -------------------------- | -------------------------- | ------------------------------------- |
| Storage access             | Engine-optimized           | Object storage access                 |
| Metadata                   | Tightly integrated         | Catalog and Iceberg metadata          |
| Query planning             | Usually more predictable   | Depends on metadata quality           |
| File organization          | Platform managed           | Depends on table manager              |
| Statistics                 | Deep engine integration    | Catalog and file statistics           |
| Caching                    | Platform optimized         | Engine-specific support               |
| Maintenance                | More automated             | Varies by management mode             |
| Point lookups              | Generally more predictable | Sensitive to file layout              |
| Large sequential scans     | Excellent                  | Can also be excellent                 |
| Frequent updates           | Engine optimized           | File rewrites or delete merging       |
| Concurrent BI              | Generally more predictable | Depends on compute and storage layout |
| Portability                | Lower                      | Higher                                |

Native tables do not universally outperform external Iceberg tables. A properly optimized Iceberg table can provide excellent analytical performance.

### 9.2 Metadata overhead

Before scanning an external Iceberg table, the query engine may need to resolve:

[data-warehouse-diagram:dw-open-lake-planning-path]

For a large table containing millions of files, metadata planning itself can become expensive.

Native tables generally benefit from tighter integration between metadata services and the query optimizer.

[data-warehouse-diagram:dw-open-lake-planning]

### 9.3 Small-file problem

Suppose two Iceberg tables contain the same 1 TiB of physical data.

[data-warehouse-diagram:dw-open-lake-files]

Exactly **one TiB** contains **1,048,576 one-MiB files** or **2,048 files at 512 MiB**, a **512-to-one file-count reduction**. The units are binary here, unlike the separate decimal-TB cost/scan examples. This is not a prediction of 512-times faster queries.

The poorly compacted table creates:

- More object storage requests.
- More file-open operations.
- More metadata processing.
- More scheduling overhead.
- Potentially higher query latency.

Compaction is therefore one of the most important lakehouse optimization techniques.

### 9.4 Partition pruning and file pruning

Suppose a 100 TB Iceberg table contains five years of transaction history.

A query requests only seven days.

```sql
SELECT
    customer_id,
    SUM(amount)
FROM transactions
WHERE transaction_date >= '2026-12-01'
  AND transaction_date < '2026-12-08'
GROUP BY customer_id;
```

If the table is properly partitioned, the engine can eliminate irrelevant partitions.

File-level minimum and maximum statistics can eliminate additional files.

Parquet row-group statistics and column projection can further reduce I/O.

[data-warehouse-diagram:dw-open-lake-pruning]

Source-supplied conceptual stages: **one hundred TB full dataset → four hundred GB after partition pruning → two hundred GB after file pruning → forty GB selected columns**. They are illustrative, not a derivation guaranteed by the date-only query. Under uniform data over five 365-day years, seven days would be about **383.56 decimal GB** before file/column effects. The further two-hundred-GB scope requires actual skippable data/statistics/predicates; it must not be assumed once all relevant daily files are selected. Forty GB would be twenty percent of that two-hundred-GB scope. Validate the real plan/physical bytes.

Iceberg provides important metadata for pruning, but each analytical engine decides how effectively to use it.

### 9.5 Distributed joins

Native Redshift tables can use distribution keys to colocate rows across compute nodes.

For example:

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    amount DECIMAL(18,2)
)
DISTKEY(customer_id);
```

If a large customer table uses the same distribution key, Redshift may avoid expensive network redistribution.

An external Iceberg table does not inherently share Redshift's internal slice distribution.

Consequently, external rows may need to be redistributed during joins.

Snowflake and BigQuery also have to account for the cost of retrieving, broadcasting or shuffling externally stored data.

This is one reason why repeatedly joining large external tables can be less efficient than maintaining a carefully optimized native analytical model.

[data-warehouse-diagram:dw-open-lake-joins]

### 9.6 Update and delete performance

Iceberg generally uses two approaches for row-level mutations.

**Copy-on-write**

Higher write amplification, simpler reads.

**Merge-on-read**

Lower immediate write amplification, more read complexity.

| Operation                  | Copy-on-write          | Merge-on-read                        |
| -------------------------- | ---------------------- | ------------------------------------ |
| Update                     | Rewrite affected files | Record deletes and new rows          |
| Write latency              | Generally higher       | Generally lower                      |
| Read complexity            | Lower                  | Higher                               |
| Write amplification        | Higher                 | Lower initially                      |
| Compaction                 | Beneficial             | Especially important                 |
| Cross-engine compatibility | Generally easier       | Requires delete-format compatibility |

For high-frequency CDC workloads, merge-on-read can be attractive. However, if several analytical engines must access the same table, copy-on-write may offer simpler interoperability.

[data-warehouse-diagram:dw-open-lake-mutations]

## 10. Comparing native and external performance for each platform

[data-warehouse-diagram:dw-open-lake-native]

### 10.1 Redshift

**Native advantages:**

- Distribution keys and colocated joins.
- Sort keys and zone-map pruning.
- Automatic table optimization.
- Optimized compression encodings.
- Tighter integration with Redshift query planning.

**External considerations:**

- File layout and Iceberg partitioning determine pruning effectiveness.
- External rows may require redistribution.
- Glue statistics improve optimization.
- Spectrum or integrated lake compute has different billing implications.

A practical design is to keep historical transactions in Iceberg and frequently accessed analytical aggregates in native Redshift tables.

### 10.2 Snowflake

**Native advantages:**

- Snowflake-managed micro-partitions.
- Automatic storage organization.
- Deep integration with optimizer statistics and platform features.
- Reduced external catalog and storage configuration.

**Iceberg considerations:**

- Performance depends on Parquet file organization.
- Table maintenance depends on the catalog management model.
- Delete-file accumulation can increase scanning overhead.
- Catalog synchronization and storage latency can affect performance.

Snowflake-managed Iceberg tables generally reduce operational overhead compared with externally managed tables.

### 10.3 BigQuery

**Native advantages:**

- Tight integration with BigQuery's distributed storage and execution.
- Native partitioning and clustering.
- More predictable access to BigQuery optimization features.
- Reduced dependence on external catalog and file organization.

**External considerations:**

- Object storage and remote metadata access can add overhead.
- Cross-cloud queries can introduce transfer latency.
- Partition and manifest quality determine scan efficiency.
- Feature availability depends on the external table type.

Distinguish conventional BigLake file metadata caching from Iceberg manifest/snapshot planning and cross-cloud remote-file caching. They are not one universal cache with identical freshness/security behavior. Benchmark the chosen table mode, catalog refresh and storage topology instead of assuming native optimizations apply unchanged.

## 11. Cost trade-offs between external and native tables

External storage can reduce data duplication, but that does not necessarily make the complete solution cheaper.

A fair total cost comparison should include:

**Total cost = storage + compute + data transfer + catalog + maintenance + operations, under the same measured workload and retention scope.**

For example, continuously scanning a remote Iceberg dataset from a different cloud could cost more than maintaining a local materialized copy.

[data-warehouse-diagram:dw-open-lake-cost]

Reported hypothetical monthly example: dataset **one hundred TB**, **three separate warehouse copies**, **USD 7,500 native-copy cost** versus **USD 3,300 shared-lakehouse cost**, giving **USD 4,200/month / 50,400/year** arithmetic savings. Common compute is excluded in the source model. The native total implies **USD twenty-five per TB-month per copy**, but the pasted example does not supply the object-storage rate or extra-overhead amount, so the shared total cannot be independently reconstructed. Do not invent missing price inputs.

This scope differs from the earlier four-copy logical-storage example, which includes a raw lake. A fair TCO must include or cancel common raw storage consistently and reconcile measured physical bytes, all copies, compute, transfer, requests, catalog, maintenance and operations. These reported values are not current vendor prices or validated savings.

External storage is generally most attractive when a large dataset must be shared by multiple engines but is not continuously scanned by all of them.

## 12. Production considerations for a multi-engine lakehouse

### 12.1 Establish clear write ownership

Although multiple engines may support writing to Iceberg, I would initially designate a primary writer for each table.

For example:

| Table                    | Primary writer    | Consumers                     |
| ------------------------ | ----------------- | ----------------------------- |
| Raw transaction events   | Spark Streaming   | All engines                   |
| Current transactions     | Spark             | Redshift, Snowflake, BigQuery |
| Customer SCD Type 2      | Spark             | All engines                   |
| Daily revenue aggregates | Redshift or Spark | BI applications               |
| ML feature tables        | Spark             | ML platforms                  |

This reduces concurrent commit conflicts and simplifies incident investigation.

Multi-writer access should be introduced only after validating transaction compatibility, retry behavior and concurrent updates.

[data-warehouse-diagram:dw-open-lake-ownership]

### 12.2 Implement automatic compaction

Spark Iceberg provides maintenance procedures such as:

```sql
CALL lake.system.rewrite_data_files(
    table => 'finance_lake.transactions',
    options => map(
        'target-file-size-bytes', '536870912'
    )
);
```

Rewrite manifests when their organization becomes inefficient:

```sql
CALL lake.system.rewrite_manifests(
    table => 'finance_lake.transactions'
);
```

Expire unnecessary historical snapshots:

```sql
CALL lake.system.expire_snapshots(
    table => 'finance_lake.transactions',
    older_than => TIMESTAMP '2026-11-13 00:00:00',
    retain_last => 10
);
```

Remove orphan files using carefully configured retention:

```sql
CALL lake.system.remove_orphan_files(
    table => 'finance_lake.transactions',
    older_than => TIMESTAMP '2026-12-06 00:00:00',
    dry_run => TRUE
);
```

The catalog-dependent Spark CALL examples require compatible Iceberg extensions and authorized maintenance ownership. The November-thirteenth cutoff is a fixed illustrative date, thirty days before December-thirteenth, not a dynamic retention expression. retain_last => 10 also protects the configured recent ancestor snapshots; refs/branches/tags and consumers may require more. Business-row retention is separate from retaining every intermediate snapshot.

The revised orphan example is a **dry run**, not deletion. Its December-sixth cutoff is only an example: determine a grace period longer than actual in-flight writes, readers and recovery operations, inspect reachable/reference semantics and coordinate catalogs. Never remove files merely because a directory listing or age rule calls them old. [Iceberg maintenance procedures](https://iceberg.apache.org/docs/latest/spark-procedures/).

Do not configure arbitrary S3 lifecycle rules that delete Iceberg data files still referenced by valid snapshots.

[data-warehouse-diagram:dw-open-lake-maintenance]

### 12.3 Implement schema evolution controls

Adding an optional column is generally safer than changing an existing field's data type incompatibly.

For example:

```sql
ALTER TABLE lake.finance_lake.transactions
ADD COLUMN payment_method STRING;
```

Before making major changes, test compatibility across Spark, Redshift, Snowflake, BigQuery and every other consumer.

Use stable schema contracts, automated compatibility tests and explicit schema migration policies.

### 12.4 Implement consistent governance

Suppose transaction tables contain sensitive customer information.

The organization may configure:

| Layer          | Security mechanism                             |
| -------------- | ---------------------------------------------- |
| Object storage | IAM and encryption                             |
| Catalog        | Table discovery and metadata authorization     |
| Redshift       | Lake Formation and database roles              |
| Snowflake      | RBAC, row access and masking policies          |
| BigQuery       | IAM, row access policies and column security   |
| Network        | Private connectivity and endpoint restrictions |
| Audit          | Centralized access logs                        |

A critical issue is that masking configured in one engine does not automatically apply when another engine reads the underlying files directly.

All access paths must enforce equivalent governance policies.

[data-warehouse-diagram:dw-open-lake-governance]

### 12.5 Monitor freshness and consistency

[data-warehouse-diagram:dw-open-lake-monitoring]

I would monitor the following metrics.

| Metric                     | Purpose                             |
| -------------------------- | ----------------------------------- |
| Latest Iceberg snapshot ID | Verify committed table state        |
| Snapshot age               | Detect stale data                   |
| Engine-visible snapshot    | Detect catalog refresh delays       |
| Number of data files       | Detect fragmentation                |
| Average file size          | Identify compaction requirements    |
| Delete-file count          | Detect read amplification           |
| Manifest count and size    | Monitor planning overhead           |
| Commit conflict rate       | Detect concurrent write issues      |
| Query latency P95/P99      | Monitor analytical SLAs             |
| Bytes scanned              | Monitor pruning effectiveness       |
| Cross-cloud transfer       | Monitor network costs               |
| Data reconciliation        | Validate consistency across engines |

For example, execute the same reconciliation query across all supported engines:

```sql
SELECT
    COUNT(*) AS row_count,
    COUNT(DISTINCT transaction_id) AS unique_transactions,
    SUM(amount) AS total_amount,
    SUM(CASE WHEN transaction_id IS NULL OR amount IS NULL
                   OR updated_at IS NULL THEN 1 ELSE 0 END)
        AS missing_reconciliation_values,
    MAX(updated_at) AS latest_update
FROM transactions
WHERE transaction_date = '2026-12-12';
```

Compare the same source population and committed snapshot, with the same authorized filters, decimal/currency semantics, timestamp convention and current-state grain. The revised summary includes missing required reconciliation values; COUNT DISTINCT ignores NULL, so it is not enough alone. Matching counts/SUM/MAX are useful controls, not proof of no omissions or offset gaps. Engine-visible snapshot age also does not prove source completeness or consumer-visible freshness; track expected source ranges and publication versions.

## 13. Recommended enterprise lakehouse architecture

For a large enterprise using Spark, Kafka, Iceberg and multiple data warehouses, I would generally prefer a hybrid architecture rather than storing everything exclusively in native or external tables.

Open Iceberg tables provide the authoritative data foundation. Selective native marts provide optimized serving performance.

[data-warehouse-diagram:dw-open-lake-hybrid]

### Bronze layer

Contains raw CDC events, ingestion timestamps, source sequence numbers and source payloads.

Use Iceberg for historical replay, auditability and storage flexibility.

### Silver layer

Contains cleaned, validated, deduplicated and standardized records.

Use Iceberg for transactional updates, schema evolution and sharing across engines.

### Gold layer

Contains business entities, curated facts, dimensions and standardized metrics.

Keep reusable authoritative datasets in Iceberg.

### Serving layer

Contains platform-specific optimized tables and materialized aggregates where necessary.

For example, a 50 TB transaction history can remain in Iceberg, while each BI platform maintains only a 100 GB aggregate dataset required for frequently refreshed dashboards.

This provides most of the benefits of open storage without sacrificing critical serving SLAs.

## 14. Which platform would you choose?

| Requirement                              | Preferred approach                                   |
| ---------------------------------------- | ---------------------------------------------------- |
| Existing AWS S3, Glue and EMR ecosystem  | Redshift Spectrum and Iceberg                        |
| Multi-cloud SQL analytics                | Snowflake Iceberg                                    |
| Independent analytical warehouses        | Snowflake Iceberg                                    |
| GCS-based open lakehouse                 | BigLake                                              |
| BigQuery and AI/ML ecosystem             | BigLake                                              |
| Existing Spark and Glue Iceberg platform | Retain Glue and expose compatible engines            |
| Thousands of low-latency BI queries      | Optimized native serving tables                      |
| Historical and infrequently queried data | External Iceberg tables                              |
| Maximum storage portability              | Customer-owned object storage and an open catalog    |
| Multiple processing engines              | Shared Iceberg lakehouse                             |
| Frequent row-level mutations             | Evaluate native tables or compatible managed Iceberg |
| Minimal operational complexity           | Native warehouse or managed Iceberg tables           |

The platform selection should ultimately depend on data location, workload characteristics, existing ecosystem, governance requirements, query latency and total cost.

## 15. How would you benchmark all three platforms fairly?

[data-warehouse-diagram:dw-open-lake-benchmark]

Use the same logical population, supported committed snapshot, schema, authorization scope and physical files. If an engine cannot pin an arbitrary historical snapshot, quiesce writes or expose a separately registered immutable benchmark table at the chosen cut, with a compatible catalog contract; do not pretend every engine supports identical Time Travel syntax. Keep test-region topology and remote-transfer costs explicit.

Test workloads such as:

| Test                      | Purpose               |
| ------------------------- | --------------------- |
| Full table scan           | Scan throughput       |
| Selective date filter     | Partition pruning     |
| Selective customer filter | File pruning          |
| Large distributed join    | Shuffle efficiency    |
| Complex aggregation       | Compute efficiency    |
| Repeated dashboard query  | Caching effectiveness |
| Concurrent queries        | Workload isolation    |
| CDC upserts               | Write performance     |
| Query after new snapshot  | Data freshness        |

Measure execution time, P95 and P99 latency, bytes scanned, compute cost, network transfer, maintenance costs and result correctness.

Run cold-cache and warm-cache tests separately. Also compare equivalent native tables to determine whether the performance improvements justify additional copies.

These are illustrative SQL/layout examples. Validate feature availability, catalog/storage permissions, exact dialect and transaction semantics on the selected deployment. Each table-creation management mode is an alternative using an authorized dedicated location; never let independent catalogs claim ownership of the same physical table through unrelated creates.

## 16. Final interview-ready answer

Redshift, Snowflake and BigQuery all support modern lakehouse architectures by allowing analytical compute engines to operate on data stored in open formats such as Apache Iceberg and Parquet.

Redshift provides Spectrum and newer transactional Iceberg capabilities, integrating primarily with Amazon S3, AWS Glue and Lake Formation. It is particularly suitable for AWS-centric lakehouses.

Snowflake supports both Snowflake-managed and externally managed Iceberg tables. Its independent virtual warehouses and external catalog integrations make it attractive for workload isolation and multi-engine analytical architectures.

BigQuery provides BigLake and Lakehouse capabilities, including managed Iceberg tables, an Iceberg REST catalog, fine-grained governance and cross-cloud catalog access.

All three platforms can query the same compatible Iceberg dataset, reducing mandatory data duplication and improving interoperability. However, this requires compatible Iceberg versions, catalog integrations, storage permissions, delete representations and consistent governance.

Open formats reduce storage-format vendor lock-in and allow organizations to choose different compute engines for different workloads. The trade-off is additional complexity around metadata, compaction, catalog synchronization, network transfer and cross-engine compatibility.

**For production systems, I would generally use Apache Iceberg as the authoritative, portable data layer and maintain selective native warehouse tables or materialized aggregates for business-critical workloads that require predictable, low-latency performance.** This hybrid approach balances openness, scalability, cost efficiency and analytical performance.
