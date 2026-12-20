# How does Snowflake integrate with modern data lakehouse architectures?

Snowflake integrates with modern data lakehouse architectures by allowing organizations to store data in open table formats, access data directly from cloud object storage, integrate with external metadata catalogs, and share the same underlying datasets across multiple compute engines such as Apache Spark, Trino, Flink, and Snowflake.

Instead of requiring all analytical data to be ingested into Snowflake's native proprietary storage format, Snowflake can operate directly on Apache Iceberg tables.

This enables organizations to combine:

- **Data lake flexibility:** Scalable object storage, open file formats, and support for multiple processing engines.
- **Data warehouse capabilities:** SQL analytics, ACID transactions, governance, query optimization, and workload isolation.
- **Lakehouse interoperability:** Shared data and metadata across independently managed compute engines.

Supported external catalog configurations permit Snowflake reads and writes; externally managed is not universally read-only. Support depends on the operation, engine version, catalog, storage and table features. See [externally managed writes](https://docs.snowflake.com/en/user-guide/tables-iceberg-externally-managed-writes).

Examples are independent templates, not one deployment script. Select the intended database/schema, warehouse and roles, provision the named integrations and cloud permissions, and replace placeholder endpoints/accounts securely. The managed transactions example and the later externally cataloged transactions table are different configurations. Currency totals assume one compatible currency or prior normalization, and customer joins require the correct unique source/tenant/version key.

## 1. Snowflake in a modern lakehouse architecture

A lakehouse architecture separates the system into four logical layers.

[data-warehouse-diagram:sf-lakehouse-layers]

Compute engines resolve table metadata through the authoritative catalog and read eligible files from storage. A common table does not guarantee identical snapshots or policy behavior across simultaneous engine queries.

| Layer        | Responsibility                                          | Technologies                              |
| ------------ | ------------------------------------------------------- | ----------------------------------------- |
| Storage      | Persistent data and metadata files                      | S3, ADLS, GCS                             |
| Table format | Transactions, snapshots, schema evolution               | Apache Iceberg                            |
| Catalog      | Table discovery, metadata pointers, commit coordination | AWS Glue, Apache Polaris, Horizon Catalog |
| Compute      | Querying, transformations, ingestion                    | Snowflake, Spark, Trino, Flink            |

### Traditional Snowflake vs. Snowflake lakehouse

| Feature                  | Traditional Snowflake   | Snowflake lakehouse                                     |
| ------------------------ | ----------------------- | ------------------------------------------------------- |
| Storage format           | Snowflake native format | Open Iceberg format                                     |
| Storage ownership        | Snowflake-managed       | Customer-managed or supported Snowflake-managed storage |
| Compute engines          | Primarily Snowflake     | Multiple engines                                        |
| Metadata catalog         | Snowflake               | Snowflake or external catalog                           |
| Data portability         | Relatively limited      | Higher                                                  |
| Storage maintenance      | Highly automated        | Depends on catalog ownership                            |
| Platform feature support | Broadest                | Varies by table configuration                           |
| Vendor dependency        | Higher                  | Lower                                                   |

Snowflake can also operate in a **hybrid architecture**, where some tables are native Snowflake tables and others are Iceberg tables.

For example, a company might maintain 500 TB of historical transaction data in Iceberg while maintaining frequently accessed dashboard aggregates in native Snowflake tables.

## 2. What are external tables in Snowflake?

An external table is a Snowflake database object that allows users to query files stored in external cloud storage without first loading them into a native Snowflake table.

Snowflake maintains file-related metadata internally, but the underlying data remains in the external storage location.

### 2.1 How external tables work

Suppose transaction files are stored in S3:

```text
s3://enterprise-lake/transactions/
    year=2026/
        month=12/
            day=10/
                transactions_001.parquet
                transactions_002.parquet
            day=11/
                transactions_003.parquet
```

Snowflake registers these files through an external stage and maintains metadata describing the registered files.

When a user executes a query:

1. Snowflake parses and optimizes the SQL.
2. Snowflake identifies relevant registered files.
3. Partition and file pruning are applied where possible.
4. Virtual warehouse compute reads the required data from S3.
5. Filters, joins, aggregations, and other operations are executed.
6. Results are returned to the user.

[data-warehouse-diagram:sf-lakehouse-external-scan]

Ordinary external-table access does not require a permanent native-table copy. Warehouse compute, external storage requests and applicable transfer still contribute cost.

### 2.2 Implementation example

**Step 1: Create a storage integration**

```sql
CREATE STORAGE INTEGRATION lake_s3_integration
    TYPE = EXTERNAL_STAGE
    STORAGE_PROVIDER = 'S3'
    ENABLED = TRUE
    STORAGE_AWS_ROLE_ARN =
        'arn:aws:iam::123456789012:role/snowflake-role'
    STORAGE_ALLOWED_LOCATIONS =
        ('s3://enterprise-lake/transactions/');
```

Inspect the storage integration and configure the AWS trust identity and external ID returned by Snowflake. The account number, role ARN and bucket are placeholders, not deployment-ready permissions. Scope IAM and KMS access to the intended files.

**Step 2: Create a file format**

```sql
CREATE FILE FORMAT parquet_format
    TYPE = PARQUET;
```

**Step 3: Create an external stage**

```sql
CREATE STAGE transactions_stage
    URL = 's3://enterprise-lake/transactions/'
    STORAGE_INTEGRATION = lake_s3_integration
    FILE_FORMAT = (FORMAT_NAME = 'parquet_format');
```

**Step 4: Create an external table**

```sql
CREATE EXTERNAL TABLE ext_transactions (
    transaction_id NUMBER
        AS (VALUE:transaction_id::NUMBER),

    customer_id NUMBER
        AS (VALUE:customer_id::NUMBER),

    amount NUMBER(18,2)
        AS (VALUE:amount::NUMBER(18,2)),

    transaction_date DATE
        AS (VALUE:transaction_date::DATE)
)
WITH LOCATION = @transactions_stage
FILE_FORMAT = (TYPE = PARQUET)
AUTO_REFRESH = FALSE;
```

**Step 5: Refresh file metadata**

```sql
ALTER EXTERNAL TABLE ext_transactions REFRESH;
```

Automatic refresh requires the supported event-notification configuration. This example explicitly disables it and refreshes metadata manually. The projected transaction_date is not automatically a directory partition column; explicit external-table partition definitions and suitable layout are needed for partition pruning. Validate actual scans instead of assuming the year/month/day directories are automatically used.

**Step 6: Query the data**

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM ext_transactions
WHERE transaction_date >= DATE '2026-12-01'
  AND transaction_date < DATE '2027-01-01'
GROUP BY customer_id;
```

You can also join external tables with native Snowflake tables.

```sql
SELECT
    c.customer_name,
    SUM(t.amount) AS total_amount
FROM ext_transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
GROUP BY c.customer_name;
```

### 2.3 Advantages and limitations

| Advantages                             | Limitations                                             |
| -------------------------------------- | ------------------------------------------------------- |
| No mandatory data ingestion            | External tables are read-only                           |
| Access existing data lakes             | File metadata needs refreshing                          |
| Supports multiple file formats         | No native row-level DML                                 |
| Avoids unnecessary storage duplication | No Iceberg-style snapshot management for ordinary files |
| Joins with native Snowflake tables     | Performance depends heavily on file layout              |
| Suitable for historical data           | External storage request and transfer costs             |

### 2.4 When should you use external tables?

External tables are suitable for:

- Historical application logs.
- Immutable audit records.
- Archived financial transactions.
- Raw ingestion zones.
- Occasionally queried datasets.
- Migration from legacy data lakes.

However, if the data requires frequent updates, deletes, transactional writes, schema evolution, and multi-engine interoperability, Apache Iceberg is usually a better choice.

## 3. What is Apache Iceberg, and why is it important?

Apache Iceberg is an open table format designed for large analytical datasets in distributed storage systems.

Parquet is a **file format**, whereas Iceberg is a **table format**.

Parquet defines how individual files store data. Iceberg defines how multiple data files collectively behave like a transactional database table.

### 3.1 Iceberg internal architecture

[data-warehouse-diagram:sf-lakehouse-iceberg-metadata]

Snapshots can reference unchanged data files shared with earlier snapshots. The catalog pointer, metadata files, manifests and data/delete representations have different responsibilities.

| Component     | Responsibility                                                               |
| ------------- | ---------------------------------------------------------------------------- |
| Catalog       | Resolves a table name to its current metadata                                |
| Metadata JSON | Stores schemas, partition specifications, properties and snapshot references |
| Snapshot      | Represents a consistent version of the table                                 |
| Manifest list | References manifest files for a snapshot                                     |
| Manifest file | Tracks data and delete files, partition information and statistics           |
| Data file     | Stores actual records                                                        |
| Delete file   | Represents deleted records in supported merge-on-read configurations         |

Snowflake supports Parquet-backed Iceberg tables and Iceberg capabilities such as snapshots, schema evolution, hidden partitioning and ACID transactions.

### 3.2 How an Iceberg transaction works

Suppose Spark inserts one million transactions into an Iceberg table.

Initially:

[data-warehouse-diagram:sf-lakehouse-snapshot-commit]

Spark writes new files and prepares the metadata for a new snapshot.

After the successful example commit, S101 references unchanged file_A/file_B plus new file_C; S100 remains a historical version while its required metadata and files are retained.

The commit process is:

1. Spark reads the current table metadata.
2. Spark writes new Parquet files.
3. Spark prepares new manifest and metadata files.
4. Spark attempts an atomic catalog commit.
5. The catalog validates the commit requirements and publishes the new table metadata.
6. Other engines can discover the new snapshot.

A query that started against snapshot S100 can continue reading its consistent view while subsequent queries can read S101 after discovering the committed metadata.

This provides snapshot-based consistency without requiring a distributed database server to store every individual record.

## 4. Snowflake-managed vs. externally managed Iceberg tables

The most important distinction is **who controls the authoritative Iceberg catalog and table lifecycle**.

It is not simply where the data files are stored.

[data-warehouse-diagram:sf-lakehouse-catalog-ownership]

Catalog ownership and storage ownership are independent configuration dimensions. The supported feature matrix must be checked for the actual combination.

The following examples distinguish Snowflake as the authoritative catalog from an external catalog authority.

### 4.1 Snowflake-managed Iceberg tables

In this approach, Snowflake acts as the authoritative Iceberg catalog.

Snowflake manages:

- Table metadata and transactions.
- Schema modifications.
- Snapshot lifecycle.
- Supported storage optimization and maintenance.
- Data manipulation operations.
- Integration with Snowflake governance features.

You can use Snowflake SQL to create, populate, update, and query these tables.

#### Implementation using customer-managed S3 storage

**Step 1: Create an external volume**

```sql
CREATE EXTERNAL VOLUME lakehouse_volume
    STORAGE_LOCATIONS = (
        (
            NAME = 'lakehouse_s3'
            STORAGE_PROVIDER = 'S3'
            STORAGE_BASE_URL =
                's3://enterprise-lake/iceberg/'
            STORAGE_AWS_ROLE_ARN =
                'arn:aws:iam::123456789012:role/snowflake-iceberg'
        )
    )
    ALLOW_WRITES = TRUE;
```

An external volume is an account-level Snowflake object that defines how Snowflake accesses cloud storage containing Iceberg files.

Inspect the external volume and configure the IAM trust policy using the identity and external ID returned by Snowflake.

```sql
DESC EXTERNAL VOLUME lakehouse_volume;
```

Unlike ordinary external tables, which generally use stages and storage integrations, Iceberg tables can use external volumes or supported catalog-vended credentials.

**Step 2: Create a Snowflake-managed Iceberg table**

```sql
CREATE ICEBERG TABLE transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    amount DECIMAL(18,2),
    transaction_date DATE,
    updated_at TIMESTAMP_NTZ
)
    CATALOG = 'SNOWFLAKE'
    EXTERNAL_VOLUME = 'lakehouse_volume'
    BASE_LOCATION = 'finance/transactions';
```

The table files will reside under a location similar to:

```text
s3://enterprise-lake/iceberg/finance/transactions/
```

**Step 3: Insert data**

```sql
INSERT INTO transactions
VALUES (
    1001,
    501,
    25000.00,
    '2026-12-12',
    CURRENT_TIMESTAMP()
);
```

**Step 4: Update data**

```sql
UPDATE transactions
SET amount = 27000.00
WHERE transaction_id = 1001;
```

[data-warehouse-diagram:sf-lakehouse-managed-write]

Snowflake publishes the applicable table metadata changes. External volume ALLOW_WRITES, cloud authorization and Snowflake DML privileges are distinct controls.

#### Using Snowflake-managed storage

Modern Snowflake also supports Iceberg tables whose files are stored in Snowflake-provided storage.

```sql
CREATE ICEBERG TABLE transactions_managed (
    transaction_id BIGINT,
    amount DECIMAL(18,2)
)
    CATALOG = 'SNOWFLAKE'
    EXTERNAL_VOLUME = 'SNOWFLAKE_MANAGED';
```

This reduces the need to manage storage buckets, IAM permissions, and infrastructure.

Permanent Iceberg tables on Snowflake-provided storage receive Fail-safe protection; customer external-volume tables do not receive that protection automatically. SNOWFLAKE_MANAGED is a reserved storage selection, not an external volume you create yourself. See [Snowflake storage for Iceberg](https://docs.snowflake.com/en/user-guide/tables-iceberg-internal-storage).

#### When should you use Snowflake-managed Iceberg?

Choose this approach when Snowflake is your primary analytical and transformation platform, but you still require an open table format and access from external compute engines.

Examples include:

- Snowflake-centric financial reporting platforms.
- SQL-based data engineering pipelines.
- Enterprise BI workloads.
- Organizations seeking open formats without operating a separate catalog service.

### 4.2 Externally managed Iceberg tables

In this approach, another catalog controls the authoritative table metadata.

Examples include:

- AWS Glue Data Catalog.
- Apache Polaris.
- Snowflake Open Catalog.
- Databricks Unity Catalog.
- Other supported Iceberg REST catalog implementations.

The external catalog coordinates table commits, while Snowflake accesses the corresponding metadata and data.

For example:

[data-warehouse-diagram:sf-lakehouse-external-authority]

With supported write-enabled integrations, Snowflake can also execute inserts, updates, deletes and merges against externally managed Iceberg tables.

The resulting changes are committed to the remote catalog rather than creating an independent authoritative version in Snowflake.

#### Important limitations

Snowflake supports compatible externally managed v2/v3 tables with configuration-specific restrictions. Its documented external-write path uses autocommit transactions rather than multi-statement transactions. Table-level ACID does not promise atomic updates across several tables or arbitrary engines.

This matters for production pipelines that require atomic updates across multiple SQL statements or tables.

### 4.3 Detailed comparison

| Feature                         | Snowflake-managed Iceberg                | Externally managed Iceberg          |
| ------------------------------- | ---------------------------------------- | ----------------------------------- |
| Catalog authority               | Snowflake                                | External catalog                    |
| Customer-managed object storage | Supported                                | Supported                           |
| Snowflake-managed storage       | Supported                                | Not supported                       |
| Metadata management             | Snowflake                                | External catalog and its clients    |
| Snowflake SQL reads             | Yes                                      | Yes                                 |
| Snowflake SQL writes            | Yes                                      | Supported configurations            |
| External engine reads           | Supported                                | Supported                           |
| External engine writes          | Supported configurations through Horizon | Depends on catalog and engine       |
| Table maintenance               | More Snowflake-managed automation        | External maintenance responsibility |
| Snapshot expiration             | Snowflake-controlled lifecycle           | External lifecycle management       |
| Snowflake feature integration   | Generally broader                        | More configuration-dependent        |
| Operational complexity          | Lower                                    | Higher                              |
| Best fit                        | Snowflake-centric platform               | Multi-engine lakehouse              |

**Key interview point:** Snowflake-managed does not mean the data must be stored in proprietary Snowflake storage. Similarly, externally managed does not necessarily mean Snowflake has read-only access.

## 5. How does Snowflake interact with external catalogs?

An Iceberg catalog provides a standardized way for processing engines to discover tables, retrieve their current metadata, and coordinate transactional changes.

Snowflake primarily integrates with external catalogs through catalog integrations and catalog-linked databases.

### 5.1 What is a catalog integration?

A catalog integration is a Snowflake object containing the configuration required to communicate with an external catalog.

It defines information such as:

| Configuration     | Purpose                                            |
| ----------------- | -------------------------------------------------- |
| Catalog source    | Identifies the catalog type                        |
| Catalog URI       | Specifies the REST API endpoint                    |
| Catalog name      | Identifies the remote catalog                      |
| Namespace         | Identifies a logical grouping of tables            |
| Authentication    | OAuth, bearer token, SigV4 or supported federation |
| Refresh interval  | Controls supported metadata refresh behavior       |
| Access delegation | Determines how storage credentials are obtained    |

### 5.2 What is the Iceberg REST Catalog API?

Historically, different query engines used catalog-specific client libraries.

For example, Spark might use an AWS Glue client while another engine uses Hive Metastore.

The Iceberg REST catalog specification provides a common API contract that compatible engines can use.

Typical catalog operations include listing namespaces, loading table metadata, creating tables, validating commits and optionally vending temporary storage credentials.

The catalog is generally not responsible for executing analytical queries. The compute engine retrieves the metadata and accesses the required data files.

### 5.3 External volume vs. catalog integration

These are separate concepts.

| External volume                   | Catalog integration                                  |
| --------------------------------- | ---------------------------------------------------- |
| Provides access to physical files | Provides access to table metadata                    |
| Connects to S3, ADLS or GCS       | Connects to a catalog service                        |
| Uses cloud storage permissions    | Uses catalog authentication                          |
| Handles storage connectivity      | Handles table discovery and metadata synchronization |

[data-warehouse-diagram:sf-lakehouse-access-planes]

Credential vending can supply file access without a separately configured external volume. Catalog authentication, storage authorization and SQL role privileges remain separate requirements.

### 5.4 Catalog-vended credentials

Credential vending allows a catalog service to issue temporary storage credentials scoped to a particular table or storage location.

For example, when Snowflake requests access to a transaction table:

1. Snowflake authenticates with the catalog.
2. The catalog verifies table permissions.
3. The catalog returns table metadata and temporary storage credentials.
4. Snowflake uses those credentials to read or write the permitted files.
5. Credentials expire after their configured lifetime.

[data-warehouse-diagram:sf-lakehouse-credential-vending]

Temporary scoped credentials reduce distributed long-lived storage credentials. Validate renewal, endpoint access, least privilege and bypass paths; vending alone does not copy every engine's masking rules to every other engine.

It also helps enforce storage-level isolation between different applications and users.

## 6. What are the advantages of using an open table format?

### 6.1 Reduced vendor lock-in

Suppose a company stores 1 PB of data in a proprietary warehouse format.

Migrating to a different processing platform might require exporting, transforming, transferring, and reloading the entire dataset.

With Iceberg, an organization can introduce a new compatible compute engine while retaining its existing data files and metadata.

[data-warehouse-diagram:sf-lakehouse-multi-engine]

This significantly reduces storage-format dependency, although catalog, security and application dependencies still need to be considered.

### 6.2 Avoiding unnecessary data duplication

Consider an organization that maintains three separate 500 TB copies of the same dataset.

### Illustrative storage comparison

[data-warehouse-diagram:sf-lakehouse-shared-storage]

Actual savings depend on compression, snapshot retention, delete files, replication requirements and whether materialized copies are still necessary.

### 6.3 ACID transactions

Iceberg supports atomic publication of table changes.

This prevents readers from seeing partially committed batches.

For example, if a Spark job writes 100 Parquet files but fails before publishing the new snapshot, readers continue using the previous committed snapshot.

The uncommitted files may remain in object storage and subsequently require orphan-file cleanup.

### 6.4 Schema evolution

Suppose an existing table contains:

```text
transaction_id
customer_id
amount
```

A new requirement introduces:

```text
transaction_currency
```

Iceberg allows compatible schema changes without rewriting every historical data file.

Iceberg tracks columns using unique field IDs, which helps distinguish column renames from unrelated columns and reduces schema-evolution errors.

However, every consuming engine must support the relevant schema change and data types.

### 6.5 Partition evolution

Traditional Hive-style partitioning often tightly couples table structure with the physical directory layout.

Iceberg supports evolving the partition specification without immediately rewriting all historical data.

For example:

```text
Old partition specification:
    month(transaction_date)

New partition specification:
    day(transaction_date)
```

Old files retain their original partition specification, while new files can use the updated one.

An Iceberg-aware engine can interpret both.

### 6.6 Time Travel and reproducibility

Iceberg snapshots provide historical table versions.

This is useful for:

- Financial reconciliation.
- Historical reporting.
- Data pipeline debugging.
- Reproducible machine-learning datasets.
- Auditing.
- Recovering from incorrect data transformations.

Historical versions remain accessible only while the necessary snapshots and files are retained.

### 6.7 Independent compute scaling

Different processing engines can be sized independently without maintaining a separate permanent dataset for each.

For example:

- Spark scales for nightly ETL.
- Snowflake scales for dashboard concurrency.
- Trino scales for exploratory analytics.
- Flink handles continuous streaming ingestion.

### 6.8 Limitations of open table formats

Open formats introduce responsibilities that are often hidden inside a fully managed warehouse.

| Challenge               | Production impact                                  |
| ----------------------- | -------------------------------------------------- |
| Small-file accumulation | Higher query planning and storage request overhead |
| Catalog availability    | New reads and commits may fail                     |
| Snapshot accumulation   | Increasing metadata and storage consumption        |
| Concurrent writes       | Commit conflicts and retries                       |
| Engine compatibility    | Different support for Iceberg features             |
| Security consistency    | Policies may differ between engines                |
| File maintenance        | Requires compaction and cleanup                    |
| External storage        | Network latency and transfer charges               |

An open table format provides interoperability, not operational simplicity by default.

## 7. How would you share Iceberg data between Snowflake, Spark and Trino?

Consider a financial services company processing:

- 10 TB of transaction data daily.
- Real-time CDC events from PostgreSQL.
- Historical data stored in Amazon S3.
- Spark-based data engineering workloads.
- Snowflake-based enterprise reporting.
- Trino-based exploratory analytics.

The objective is to maintain a common transactional dataset without creating three independent copies.

### 7.1 Proposed architecture

I would choose an external Iceberg REST catalog as the authoritative catalog because none of the three processing engines needs to own the entire data platform.

Assume an externally hosted compatible Iceberg REST catalog, S3 and format version 2 for this example. Provider endpoint, scopes and storage delegation must be aligned across engines; the generic endpoint is not an immediately deployable Polaris configuration.

[data-warehouse-diagram:sf-lakehouse-shared-platform]

### 7.2 Step 1: Configure the shared storage

Create dedicated S3 prefixes.

```text
s3://enterprise-lake/
    iceberg/
        bronze/
            transactions_cdc/
        silver/
            transactions/
            customers/
        gold/
            customer_daily_summary/
```

Configure:

- IAM roles for each engine.
- Encryption using AWS KMS where required.
- Bucket and prefix-level permissions.
- Private network connectivity where supported.
- Catalog storage configuration.
- Separate development and production environments.

Avoid configuring arbitrary age-based deletion rules on active Iceberg data and metadata files. A file created several years ago might still belong to the current snapshot.

### 7.3 Step 2: Configure Spark to use the shared catalog

Install the appropriate Iceberg Spark runtime and AWS libraries compatible with your Spark and Scala versions.

Example PySpark configuration:

```python
import os
from pyspark.sql import SparkSession

spark = (
    SparkSession.builder
    .appName("IcebergLakehouse")
    .config("spark.sql.session.timeZone", "UTC")
    .config(
        "spark.sql.extensions",
        "org.apache.iceberg.spark.extensions.IcebergSparkSessionExtensions",
    )
    .config("spark.sql.catalog.lake", "org.apache.iceberg.spark.SparkCatalog")
    .config("spark.sql.catalog.lake.type", "rest")
    .config("spark.sql.catalog.lake.uri", "https://catalog.example.com/api/catalog")
    .config("spark.sql.catalog.lake.warehouse", "enterprise")
    .config("spark.sql.catalog.lake.credential", os.environ["ICEBERG_CLIENT_CREDENTIAL"])
    .config("spark.sql.catalog.lake.oauth2-server-uri", "https://catalog.example.com/oauth/tokens")
    .config("spark.sql.catalog.lake.scope", "catalog")
    .config("spark.sql.catalog.lake.header.X-Iceberg-Access-Delegation", "vended-credentials")
    .config("spark.sql.catalog.lake.io-impl", "org.apache.iceberg.aws.s3.S3FileIO")
    .getOrCreate()
)
```

The repaired Spark configuration makes the OAuth endpoint and scope explicit placeholders and requests credential vending. Configure compatible libraries, endpoint networking and a production secret-delivery mechanism; Spark configuration can appear in logs/UI unless redaction is configured. See the [Iceberg REST catalog properties](https://iceberg.apache.org/docs/latest/rest-catalog/).

Spark supports multiple Iceberg catalog implementations, including REST and Glue catalogs.

### 7.4 Step 3: Create the Iceberg table using Spark

```python
spark.sql("CREATE NAMESPACE IF NOT EXISTS lake.silver")
spark.sql("""
    CREATE TABLE IF NOT EXISTS lake.silver.transactions (
        transaction_id BIGINT,
        customer_id BIGINT,
        amount DECIMAL(18,2),
        transaction_date DATE,
        updated_at TIMESTAMP,
        source_sequence BIGINT
    )
    USING iceberg
    PARTITIONED BY (days(transaction_date))
    TBLPROPERTIES (
        'format-version' = '2',
        'write.format.default' = 'parquet',
        'write.target-file-size-bytes' = '536870912'
    )
""")
```

Here:

- `lake` is the Spark catalog name.
- `silver` is the namespace.
- `transactions` is the Iceberg table.
- `days(transaction_date)` is a hidden partition transform.
- The target file size is 512 MiB.

The appropriate file size should be determined through workload testing rather than treating 512 MiB as a universal requirement.

### 7.5 Step 4: Process CDC events using Spark

The following transformation operates on a bounded batch or foreachBatch micro-batch DataFrame cdc_df. Do not apply this arbitrary ROW_NUMBER window directly to an unbounded streaming DataFrame. It assumes globally unique transaction IDs, non-null comparable source sequences and validated INSERT/UPDATE/DELETE operations. Include source/tenant identity when keys are only locally unique. Identical version repeats can be deduplicated; conflicting payloads at one version must be quarantined instead of arbitrarily ordered.

```python
from pyspark.sql import functions as F
from pyspark.sql.window import Window

latest_event_window = (
    Window.partitionBy("transaction_id")
    .orderBy(F.col("source_sequence").desc())
)
deduplicated_df = (
    cdc_df
    .withColumn("rn", F.row_number().over(latest_event_window))
    .filter(F.col("rn") == 1)
    .drop("rn")
)
deduplicated_df.createOrReplaceTempView("incoming_transactions")
```

Use a source sequence that reliably represents change ordering for the business key, such as an appropriate database log position or source version.

Execute an Iceberg `MERGE`:

```sql
MERGE INTO lake.silver.transactions t
USING incoming_transactions s
ON t.transaction_id = s.transaction_id

WHEN MATCHED
    AND s.operation = 'DELETE'
    AND s.source_sequence > t.source_sequence
THEN DELETE

WHEN MATCHED
    AND s.operation IN ('INSERT', 'UPDATE')
    AND s.source_sequence > t.source_sequence
THEN UPDATE SET
    t.customer_id = s.customer_id,
    t.amount = s.amount,
    t.transaction_date = s.transaction_date,
    t.updated_at = s.updated_at,
    t.source_sequence = s.source_sequence

WHEN NOT MATCHED
    AND s.operation IN ('INSERT', 'UPDATE')
THEN INSERT (
    transaction_id,
    customer_id,
    amount,
    transaction_date,
    updated_at,
    source_sequence
)
VALUES (
    s.transaction_id,
    s.customer_id,
    s.amount,
    s.transaction_date,
    s.updated_at,
    s.source_sequence
);
```

[data-warehouse-diagram:sf-lakehouse-cdc-replay]

Spark commits through the shared catalog; checkpoint progress and source retention still need recovery design. The simplified MERGE now accepts only recognized insert/update operations for live row changes.

**Production consideration:** This example does not fully protect against an older insert event arriving after a physical delete. Once the target row is deleted, its last source sequence is lost. For robust CDC processing, maintain tombstones, a separate key-version ledger, or use soft deletes until the replay window expires.

### 7.6 Step 5: Connect Snowflake to the shared catalog

Create a Snowflake REST catalog integration.

```sql
CREATE CATALOG INTEGRATION enterprise_catalog
    CATALOG_SOURCE = ICEBERG_REST
    TABLE_FORMAT = ICEBERG

    REST_CONFIG = (
        CATALOG_URI =
            'https://catalog.example.com/api/catalog'
        CATALOG_NAME = 'enterprise'
        ACCESS_DELEGATION_MODE = VENDED_CREDENTIALS
    )

    REST_AUTHENTICATION = (
        TYPE = OAUTH
        OAUTH_TOKEN_URI =
            'https://catalog.example.com/oauth/tokens'
        OAUTH_CLIENT_ID = '<client_id>'
        OAUTH_CLIENT_SECRET = '<client_secret>'
        OAUTH_ALLOWED_SCOPES = ('catalog')
    )

    ENABLED = TRUE;
```

The authentication endpoint, OAuth scopes and catalog name are provider-specific. Production credentials should be provisioned through a secure deployment process.

Next, create a catalog-linked database.

```sql
CREATE DATABASE lakehouse
    LINKED_CATALOG = (
        CATALOG = 'enterprise_catalog'
    );
```

Snowflake discovers permitted remote namespaces/tables and synchronizes their objects; inspect link and refresh status before treating discovery as complete. Provider case rules matter: the SQL below quotes lowercase remote schema/table/column names for the case-sensitive example. See [catalog-linked databases](https://docs.snowflake.com/en/user-guide/tables-iceberg-catalog-linked-database).

You do not need to manually create a Snowflake table object for every remote Iceberg table.

Snowflake also supports catalog-linked databases using supported AWS Glue Data Catalog integrations.

If the catalog does not vend storage credentials, configure an external volume and associate it with the catalog-linked database.

### 7.7 Step 6: Query the Iceberg table from Snowflake

```sql
SELECT
    "customer_id",
    COUNT(*) AS transaction_count,
    SUM("amount") AS total_amount
FROM lakehouse."silver"."transactions"
WHERE "transaction_date" >= DATE '2026-12-01'
  AND "transaction_date" < DATE '2027-01-01'
GROUP BY "customer_id";
```

Snowflake executes the query using its virtual warehouse while accessing the Iceberg table in external storage.

You can also join the Iceberg table with a native Snowflake table:

```sql
SELECT
    c.customer_segment,
    SUM(t."amount") AS total_amount
FROM lakehouse."silver"."transactions" t

JOIN native_dw.public.dim_customer c
    ON t."customer_id" = c.customer_id

GROUP BY c.customer_segment;
```

This allows a hybrid warehouse-and-lakehouse architecture.

### 7.8 Step 7: Configure Trino

Create a catalog configuration file on the Trino deployment.

```text
etc/catalog/lake.properties
```

Example configuration:

```properties
connector.name=iceberg

iceberg.catalog.type=rest

iceberg.rest-catalog.uri=https://catalog.example.com/api/catalog

iceberg.rest-catalog.warehouse=enterprise

iceberg.rest-catalog.security=OAUTH2

iceberg.rest-catalog.oauth2.credential=<client_id>:<client_secret>
iceberg.rest-catalog.oauth2.server-uri=https://catalog.example.com/oauth/tokens
iceberg.rest-catalog.oauth2.scope=catalog

iceberg.rest-catalog.vended-credentials-enabled=true

fs.native-s3.enabled=true

s3.region=ap-south-1
```

Trino coordinator/workers need catalog and storage connectivity. The repaired configuration specifies the OAuth endpoint and scope and uses a secret placeholder rather than a real credential. Install a compatible version, configure secret substitution/redaction and validate both catalog and S3 access. See [Trino REST metastore settings](https://trino.io/docs/current/object-storage/metastores.html).

Query the same Iceberg table:

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM lake.silver.transactions
GROUP BY customer_id
ORDER BY total_amount DESC
LIMIT 100;
```

### 7.9 Final result

All three engines can now access the same logical Iceberg table.

| Engine    | Table identifier                | Primary responsibility         |
| --------- | ------------------------------- | ------------------------------ |
| Spark     | `lake.silver.transactions`      | CDC processing and ETL         |
| Snowflake | `lakehouse.silver.transactions` | BI and enterprise analytics    |
| Trino     | `lake.silver.transactions`      | Interactive SQL and federation |

The local table identifiers differ, but the engines resolve the same authoritative Iceberg table and its underlying files.

There is no requirement to maintain separate permanent copies of the transaction dataset.

## 8. Can Snowflake, Spark and Trino write to the same Iceberg table simultaneously?

Yes, provided that the catalog, engine versions, Iceberg format version and operations support the required write semantics.

However, this requires careful concurrency management.

### 8.1 Optimistic concurrency control

Iceberg uses optimistic concurrency control for table commits.

Consider two concurrent append operations.

[data-warehouse-diagram:sf-lakehouse-concurrent-commit]

Concurrent appends may be revalidated against a newer metadata pointer. Overlapping row changes can require recomputation or failure rather than a blind metadata retry.

If Spark commits first, Snowflake's original commit assumptions may no longer be valid.

Snowflake can refresh the metadata, revalidate the operation and retry where supported.

However, if both engines update or delete overlapping records, a simple metadata retry might not be sufficient.

The operation may need to be recomputed against the latest table version.

### 8.2 Recommended production ownership model

Although multiple engines can write to compatible Iceberg tables, I would avoid unrestricted multi-engine writes unless the business requirement justifies the complexity.

| Table                     | Primary writer | Readers          |
| ------------------------- | -------------- | ---------------- |
| Bronze CDC                | Flink or Spark | Spark, Trino     |
| Silver transactions       | Spark          | Snowflake, Trino |
| Silver customers          | Spark          | Snowflake, Trino |
| Gold financial aggregates | Snowflake      | Spark, Trino     |
| ML feature tables         | Spark          | Snowflake, Spark |

This model provides multi-engine interoperability while reducing:

- Conflicting updates.
- Duplicate compaction operations.
- Schema-change conflicts.
- Operational ownership ambiguity.
- Commit retry overhead.
- Difficult-to-debug data inconsistencies.

**One primary writer per table, multiple readers** is a sensible default. It is an architectural choice, not an Iceberg technical limitation.

## 9. Alternative architecture: Snowflake as the authoritative catalog

An external catalog is not mandatory.

If an organization primarily uses Snowflake, it can create Snowflake-managed Iceberg tables and expose them through **Snowflake Horizon Catalog** using the Iceberg REST interface.

[data-warehouse-diagram:sf-lakehouse-horizon-routing]

Supported external engines access the appropriate tables through Horizon's REST endpoint. Do not register the same physical table independently in another authoritative catalog and assume the two commit histories stay synchronized.

Current Snowflake documentation also supports external engine reads and writes for supported Iceberg v2 and v3 configurations.

The [October 29, 2026 release note](https://docs.snowflake.com/en/release-notes/2026/other/2026-10-29-externally-managed-iceberg-tables-horizon-irc-ga) confirms general availability of externally managed table access through Horizon. It also describes deployment exclusions and a preview qualification for externally managed tables protected by Snowflake data-protection policies; validate that path before designing cross-engine enforcement.

### Horizon Catalog vs. Snowflake Open Catalog

These should not be confused.

| Feature                         | Horizon Catalog                             | Snowflake Open Catalog                |
| ------------------------------- | ------------------------------------------- | ------------------------------------- |
| Primary purpose                 | Integrated Snowflake catalog and governance | Interoperable Iceberg catalog service |
| Catalog implementation          | Includes Iceberg REST capabilities          | Based on Apache Polaris               |
| Snowflake platform relationship | Integrated into Snowflake                   | Separately configured catalog service |
| External engines                | Supported                                   | Supported                             |
| Best fit                        | Snowflake-centric or unified governance     | Open multi-engine lakehouse           |

Snowflake currently recommends direct Horizon access for third-party engines accessing Snowflake-managed Iceberg tables in most supported scenarios, instead of separately synchronizing those tables into Open Catalog.

## 10. Production considerations for a multi-engine Iceberg lakehouse

### 10.1 Metadata freshness and synchronization

Suppose Spark commits a new snapshot at 10:00:00 AM.

Snowflake might not immediately expose the new data if the relevant metadata has not yet been refreshed.

[data-warehouse-diagram:sf-lakehouse-metadata-freshness]

Freshness depends on catalog synchronization and engine caching, not only the time at which the writer committed.

For individually registered externally managed Iceberg tables, Snowflake supports metadata refresh operations such as:

```sql
ALTER ICEBERG TABLE externally_registered_transactions REFRESH;
```

The REFRESH example refers to a separately registered externally managed table named externally_registered_transactions, not the earlier Snowflake-managed transactions example. Catalog-linked databases provide their own supported discovery/synchronization controls; do not assume this command is the right refresh mechanism for every configuration.

For strict financial reconciliation, record the source batch ID, source high-watermark, Iceberg snapshot ID and publication timestamp. Do not assume simultaneous queries in different engines automatically use identical snapshots.

### 10.2 Small-file management and compaction

Streaming workloads frequently generate small files.

For example, a 1 TiB dataset stored in 1 MiB files would contain 1,048,576 files.

The same dataset stored in 512 MiB files would contain approximately 2,048 files.

[data-warehouse-diagram:sf-lakehouse-file-count]

Uniform-size illustration excluding metadata and delete files. A 512 MiB target is not a guarantee that every file has exactly that size.

Excessively small files result in higher object storage request costs, larger manifests, increased query planning time and less efficient scan execution.

For externally managed tables, an Iceberg maintenance job can compact data files.

Example using Spark:

```sql
CALL lake.system.rewrite_data_files(
    table => 'silver.transactions',
    options => map(
        'target-file-size-bytes',
        '536870912'
    )
);
```

A reasonable initial target for many analytical workloads is 128–512 MiB per data file, subsequently tuned using query patterns and benchmarks.

### 10.3 Snapshot expiration

[data-warehouse-diagram:sf-lakehouse-snapshot-lifecycle]

Data-changing commits can create new snapshots. Metadata-only operations need not create a new data snapshot; use actual snapshot history rather than counting every SQL statement.

If a streaming ingestion pipeline commits once per minute:

```text
Snapshots per hour = 60

Snapshots per day = 1,440

Snapshots in 30 days = 43,200
```

Snapshot accumulation increases metadata volume and can retain old data files.

Configure expiration based on:

- Required Time Travel history.
- Audit and regulatory requirements.
- Maximum reader execution time.
- CDC replay requirements.
- Recovery objectives.
- Storage costs.

Example for an externally maintained Iceberg table:

```sql
CALL lake.system.expire_snapshots(
    table => 'silver.transactions',
    older_than => TIMESTAMP '2026-11-12 00:00:00',
    retain_last => 100
);
```

The external catalog and maintenance processes control the retention of externally managed Iceberg snapshots.

Do not run independent, conflicting snapshot-expiration jobs from multiple engines.

### 10.4 Orphan-file cleanup

An ingestion job may write data files before attempting its catalog commit.

If the job fails, these files may remain in S3 without being referenced by any committed snapshot.

They are called orphan files.

Use supported Iceberg maintenance operations to identify and remove them.

```sql
CALL lake.system.remove_orphan_files(
    table => 'silver.transactions',
    older_than => TIMESTAMP '2026-12-05 00:00:00',
    dry_run => TRUE
);
```

The example is a dry run that lists candidates rather than deleting them. Fixed dates are explanatory, not a current retention policy. Before an actual cleanup, validate all table locations, URI normalization, active writers, retained snapshot/branch/tag references and the required recovery horizon. Use one maintenance owner; an old file can still be live. See [Iceberg Spark procedures](https://iceberg.apache.org/docs/latest/spark-procedures/).

### 10.5 Copy-on-write vs. merge-on-read

Iceberg supports different approaches for handling row-level changes, depending on engine and table configuration.

[data-warehouse-diagram:sf-lakehouse-write-modes]

| Characteristic         | Copy-on-write                | Merge-on-read                                            |
| ---------------------- | ---------------------------- | -------------------------------------------------------- |
| Update/delete behavior | Rewrites affected data files | Uses supported row-level delete structures and new files |
| Write latency          | Generally higher             | Generally lower                                          |
| Read performance       | Typically simpler and faster | Additional delete processing                             |
| Write amplification    | Higher                       | Lower initially                                          |
| Compaction requirement | Moderate                     | Often higher                                             |
| Suitable workload      | Read-heavy analytics         | Frequent CDC updates                                     |

For a CDC-heavy financial transactions table, merge-on-read may reduce ingestion overhead. For frequently accessed reporting tables, copy-on-write may provide more predictable read performance.

Before selecting a write mode, verify that Snowflake, Spark and Trino all support the generated delete representation and Iceberg specification version.

### 10.6 Security and governance

A major challenge in a multi-engine architecture is consistent security enforcement.

Suppose Snowflake applies a masking policy to a customer's credit card number.

If Spark can independently access the underlying Parquet files through an unrestricted IAM role, Spark might read the unmasked value.

[data-warehouse-diagram:sf-lakehouse-governance]

Snowflake SQL policies do not automatically protect unrestricted direct file access by another engine. Validate the documented catalog-mediated protection path separately from raw storage credentials.

I would implement security across four levels:

| Level        | Controls                                                     |
| ------------ | ------------------------------------------------------------ |
| Identity     | IAM roles, OAuth, service principals, federation             |
| Catalog      | Namespace permissions, table permissions, credential vending |
| Storage      | Bucket policies, prefix restrictions, KMS encryption         |
| Query engine | RBAC, masking, row filtering, auditing                       |

For highly sensitive data, tokenization or encryption before writing to the shared storage layer can provide additional protection regardless of the consuming engine.

Where supported, centralized catalog governance can reduce inconsistent access policies, but bypass paths must still be tested and restricted.

### 10.7 Performance optimization

Iceberg-backed Snowflake queries and native Snowflake queries do not necessarily have identical performance characteristics.

I would optimize the lakehouse using:

| Optimization           | Purpose                           |
| ---------------------- | --------------------------------- |
| Parquet column pruning | Avoid reading unnecessary columns |
| Partition pruning      | Avoid unrelated partition ranges  |
| Manifest pruning       | Skip irrelevant manifests         |
| File statistics        | Eliminate unnecessary file scans  |
| Compaction             | Reduce small-file overhead        |
| Appropriate sort order | Improve file-level filtering      |
| Warehouse sizing       | Provide sufficient CPU and memory |
| Metadata refresh       | Maintain current table visibility |
| Data locality          | Reduce transfer latency and costs |

For a frequently queried financial reporting dataset, benchmark native Snowflake tables against Iceberg tables using representative queries.

Do not assume that storing everything in Iceberg will always be cheaper or faster.

### 10.8 Monitoring and alerting

A production monitoring framework should cover all three engines and the shared catalog.

| Metric                     | What it detects                          |
| -------------------------- | ---------------------------------------- |
| Catalog API latency        | Metadata-service bottlenecks             |
| Catalog API failure rate   | Connectivity and authentication problems |
| Commit failure rate        | Write contention or catalog failures     |
| Snapshot age               | Stale table publication                  |
| Snapshot count             | Excessive commit frequency or retention  |
| Average data file size     | Small-file problems                      |
| Delete-file count          | Merge-on-read overhead                   |
| Data freshness             | SLA breaches                             |
| Snowflake credits consumed | Warehouse and service costs              |
| Spark processing time      | ETL performance regressions              |
| Trino query latency        | Interactive workload degradation         |
| Object storage requests    | Excessive file operations                |
| Cross-region transfer      | Unexpected network charges               |

I would correlate these metrics using table identifiers, snapshot IDs, pipeline run IDs and source batch identifiers.

### 10.9 Disaster recovery

Iceberg snapshots are not equivalent to disaster recovery.

If all the data files referenced by every snapshot are deleted, the metadata alone cannot restore the data.

A production recovery strategy should include:

- Object storage protection and controlled versioning or replication.
- Catalog backup and recovery.
- Snapshot retention.
- Protection against unauthorized table deletion.
- Cross-region replication where required.
- Periodic recovery tests.
- Defined RPO and RTO.

[data-warehouse-diagram:sf-lakehouse-recovery]

Recover catalog state and referenced files consistently. Metadata alone cannot reconstruct deleted data files; snapshot history, source replay and independent storage/catalog protection serve different purposes.

## 11. External tables vs. Iceberg tables vs. native Snowflake tables

| Feature                       | External table              | Iceberg table                               | Native Snowflake table      |
| ----------------------------- | --------------------------- | ------------------------------------------- | --------------------------- |
| Storage                       | External files              | Object storage or Snowflake-managed storage | Snowflake-managed storage   |
| Table format                  | File-based external mapping | Open Iceberg                                | Snowflake native            |
| Inserts and updates           | No                          | Supported configurations                    | Yes                         |
| ACID table transactions       | No                          | Yes                                         | Yes                         |
| Schema evolution              | More manual                 | Iceberg-based                               | Yes                         |
| Snapshot-based Time Travel    | Not generally available     | Supported within retention                  | Yes                         |
| Multi-engine interoperability | File-level                  | Table-level                                 | More limited                |
| Storage maintenance           | Customer                    | Depends on ownership                        | Snowflake                   |
| Snowflake feature support     | Limited                     | Configuration-dependent                     | Broadest                    |
| Best use case                 | Archives and raw files      | Multi-engine lakehouse                      | Warehouse-centric analytics |

## 12. Which architecture would you choose in different scenarios?

| Scenario                                          | Recommended approach                | Reason                                              |
| ------------------------------------------------- | ----------------------------------- | --------------------------------------------------- |
| Existing S3 archive containing Parquet files      | External tables                     | Simple read-only access                             |
| Spark-based lakehouse with Snowflake BI           | Externally managed Iceberg          | Shared catalog and storage                          |
| Existing EMR, Glue and Trino platform             | Glue-managed Iceberg                | Reuses the existing AWS ecosystem                   |
| Snowflake-centric enterprise                      | Snowflake-managed Iceberg           | Lower operational overhead and open-format access   |
| High-performance Snowflake-only dashboards        | Native Snowflake tables             | Broad platform optimization capabilities            |
| Enterprise-wide multi-engine platform             | Iceberg with shared REST catalog    | Interoperability and centralized metadata           |
| Strict customer ownership of physical files       | Iceberg with external storage       | Data remains in the customer's cloud account        |
| Heavy CDC and streaming processing                | Iceberg with Spark or Flink writers | Flexible ingestion and incremental processing       |
| Financial reporting requiring predictable latency | Hybrid architecture                 | Open historical storage and optimized serving layer |

### Recommended hybrid enterprise architecture

[data-warehouse-diagram:sf-lakehouse-hybrid]

Choose the native/open serving mix through representative latency, freshness, cost and feature tests. Maintain defined lineage and publication rules for derived native aggregates so a hybrid design does not create conflicting business definitions.

This provides a balance between openness, performance, operational simplicity, governance and cost.

The implementation examples above are illustrative and have not been executed against a live Snowflake, Spark or Trino environment. Catalog authentication, engine versions, cloud permissions and feature compatibility must be validated before production deployment.

## 13. Common interview mistakes

| Incorrect statement                                   | Correct explanation                                                 |
| ----------------------------------------------------- | ------------------------------------------------------------------- |
| Iceberg is a file format                              | Iceberg is a table format; Parquet is a file format                 |
| Iceberg stores all data in its catalog                | The catalog resolves metadata; records reside in data files         |
| Snowflake-managed Iceberg must use Snowflake storage  | It can also use customer-managed object storage                     |
| Externally managed Iceberg is always read-only        | Supported integrations allow Snowflake writes                       |
| Multiple engines need separate copies of Iceberg data | Compatible engines can access the same table                        |
| Iceberg eliminates all concurrency conflicts          | Optimistic concurrency still requires validation and retries        |
| Snowflake masking protects every S3 access path       | Direct storage access requires independent security controls        |
| External tables and Iceberg tables are identical      | Iceberg introduces transactions, snapshots and table-level metadata |
| Iceberg automatically guarantees exactly-once CDC     | Source ordering, idempotency and recovery must also be designed     |
| Iceberg snapshots replace backups                     | Snapshot history does not replace disaster recovery                 |

## 14. Interview-ready answer

Snowflake integrates with modern lakehouse architectures through external tables, Apache Iceberg tables, external catalog integrations, catalog-linked databases and the Iceberg REST interface provided through Horizon Catalog.

External tables allow Snowflake to query files directly from cloud storage without loading them into native Snowflake tables. However, ordinary external tables are read-only and do not provide the same transactional capabilities as Iceberg.

Iceberg provides an open transactional table format supporting ACID transactions, snapshot isolation, schema evolution, partition evolution and Time Travel.

Snowflake-managed Iceberg tables use Snowflake as the authoritative catalog, whereas externally managed Iceberg tables use catalogs such as AWS Glue, Apache Polaris or Databricks Unity Catalog. Modern Snowflake supports both reads and writes to compatible externally managed tables.

To build a multi-engine lakehouse, I would store Iceberg data in Amazon S3 and configure a shared Iceberg REST catalog. Spark would handle CDC ingestion and large-scale transformations, Snowflake would provide enterprise analytics and BI, and Trino would support interactive and federated SQL queries.

All engines would access the same authoritative table metadata and underlying data files, avoiding unnecessary data duplication. For production, I would establish primary writer ownership, monitor metadata freshness, implement compaction and snapshot expiration, validate cross-engine compatibility, and enforce centralized security and disaster recovery controls.

**The fundamental advantage is that storage, table management and compute become independently selectable components rather than being tightly coupled to a single data warehouse platform.**

### Official documentation

- [Snowflake Apache Iceberg tables](https://docs.snowflake.com/en/user-guide/tables-iceberg)
- [Snowflake external tables](https://docs.snowflake.com/en/user-guide/tables-external-intro)
- [Externally managed Iceberg write support](https://docs.snowflake.com/en/user-guide/tables-iceberg-externally-managed-writes)
- [Snowflake catalog-linked databases](https://docs.snowflake.com/en/user-guide/tables-iceberg-catalog-linked-database)
- [Apache Iceberg Spark configuration](https://iceberg.apache.org/docs/latest/spark-configuration/)
- [Trino Iceberg connector](https://trino.io/docs/current/connector/iceberg.html)
