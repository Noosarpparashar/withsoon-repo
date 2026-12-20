# How would you migrate a traditional on-premises data warehouse to Redshift, Snowflake, or BigQuery?

Migrating a traditional on-premises data warehouse, such as Oracle, Teradata, Microsoft SQL Server, IBM Netezza, or Greenplum, to a cloud data warehouse is not simply a database migration. It involves migrating data, schemas, transformation logic, ingestion pipelines, reporting workloads, security policies, governance, and operational processes.

The primary objectives are:

- Minimize business downtime and prevent data loss.
- Preserve business logic and historical data accuracy.
- Maintain downstream reporting compatibility.
- Improve scalability, performance, and operational efficiency.
- Optimize long-term infrastructure and processing costs.
- Introduce cloud-native capabilities where they provide measurable benefits.

For a large enterprise, I would use a phased migration strategy involving historical data loading, continuous incremental replication, parallel execution, reconciliation, and controlled production cutover.

## 1. End-to-end migration architecture

Platform-independent migration architecture. Redshift, Snowflake, and BigQuery represent alternative target platforms.

[data-warehouse-diagram:onprem-migration-overview]

The existing on-premises warehouse continues serving production workloads while the cloud warehouse is populated and validated. Consumers are redirected only after the new environment satisfies the agreed functional and non-functional requirements.

## 2. Assessing the existing on-premises warehouse

Before migrating anything, I would perform a comprehensive discovery and assessment exercise. Without understanding the existing warehouse, it is impossible to estimate migration effort, cost, dependencies, and business risk accurately.

### 2.1 Inventory all database objects

I would extract metadata from the source database system catalogs.

| Object | Assessment criteria |
| --- | --- |
| Tables | Size, row count, growth rate, ownership |
| Views | Dependencies and SQL complexity |
| Materialized views | Refresh frequency and dependencies |
| Stored procedures | Business logic and dialect compatibility |
| Functions and UDFs | Language and execution dependencies |
| Indexes | Purpose and associated query patterns |
| Partitions | Partitioning strategy and retention |
| Constraints | Primary keys, foreign keys, uniqueness |
| Triggers | Audit logic and automated transformations |
| Scheduled jobs | Frequency, dependencies, criticality |
| Users and roles | Permissions and security policies |
| External tables | External system dependencies |
| ETL pipelines | Sources, transformations, destinations |

For Oracle, for example, I would extract metadata using:

```sql
SELECT
    owner,
    segment_name,
    segment_type,
    SUM(bytes) / POWER(1024, 3) AS size_gib
FROM dba_segments
WHERE owner IN ('DW', 'STAGING', 'REPORTING')
GROUP BY owner, segment_name, segment_type
ORDER BY size_gib DESC;
```


Other useful Oracle catalog views include:

- DBA_TABLES
- DBA_TAB_COLUMNS
- DBA_VIEWS
- DBA_PROCEDURES
- DBA_DEPENDENCIES
- DBA_CONSTRAINTS
- DBA_SOURCE

Appropriate metadata access permissions would be required.

[data-warehouse-diagram:onprem-migration-inventory]

### 2.2 Understand the existing data volume

Consider an illustrative enterprise warehouse:

[data-warehouse-diagram:onprem-migration-storage]

I would determine how much data actually needs to be migrated.

For example, the enterprise may have 100 TB of data but only 35 TB accessed regularly. The remaining 65 TB could potentially be archived in inexpensive object storage, provided business, audit, and regulatory requirements permit it.

I would also measure logical data size, compressed physical size, and estimated exported size separately because they can differ substantially.

### 2.3 Analyze existing workloads

I would collect at least 30–90 days of query history, including month-end and quarter-end processing cycles.

Important metrics include:

| Metric | Purpose |
| --- | --- |
| Queries per day | Estimate workload volume |
| Peak concurrent queries | Compute capacity planning |
| P50, P95, P99 latency | Performance baseline |
| Long-running queries | Optimization opportunities |
| Most frequently joined tables | Physical design decisions |
| CPU and memory utilization | Compute requirements |
| Full table scans | Optimization opportunities |
| Daily insert/update/delete volume | CDC requirements |
| ETL execution windows | Scheduling requirements |
| Peak business hours | Cutover planning |

For Oracle, AWR and ASH reports can help understand historical database performance, subject to applicable licensing.

For Teradata, I would use Database Query Logging (DBQL).

For SQL Server, I would examine Query Store, execution plans, and relevant dynamic management views.

### 2.4 Identify dependencies and data lineage

A warehouse typically contains several interconnected layers.

If a fact table depends on five dimensions and feeds twenty dashboards, migrating that table independently could break the complete reporting ecosystem.

I would build a dependency graph using database metadata, SQL parsing, Airflow DAGs, ETL tool configurations, BI query logs, and catalog lineage.

This graph helps identify migration waves and the correct order of object deployment.

[data-warehouse-diagram:onprem-migration-lineage]

### 2.5 Classify workloads by criticality

| Priority | Example | Migration approach |
| --- | --- | --- |
| P0 – Critical | Regulatory and financial reporting | Extensive validation and rollback |
| P1 – High | Executive and revenue dashboards | Parallel production execution |
| P2 – Medium | Department-level analytics | Phased migration |
| P3 – Low | Ad hoc and historical reporting | Flexible migration schedule |
| Obsolete | Unused reports and tables | Retirement after approval |

I would not start with the most business-critical workload. I would first migrate a representative but lower-risk business domain to validate the migration framework.

[data-warehouse-diagram:onprem-migration-criticality]

### 2.6 Establish migration success criteria

Before beginning the migration, I would agree on measurable acceptance criteria.

| Requirement | Illustrative target |
| --- | --- |
| Data completeness | 100% of in-scope records |
| Financial reconciliation | Zero unexplained differences |
| CDC freshness | Under 5 minutes |
| Critical dashboard latency | P95 under 10 seconds |
| Maximum cutover downtime | 30 minutes |
| Data loss during planned cutover | Zero |
| Security validation | All mandatory controls passed |
| Operational cost | Within approved monthly budget |

These targets should be negotiated with business stakeholders rather than assumed.

## 3. Identifying incompatible SQL and stored procedures

Traditional databases and cloud warehouses use different SQL dialects, transaction models, execution architectures, and procedural programming capabilities.

A query that runs successfully in Oracle or Teradata may not execute in BigQuery, Snowflake, or Redshift. More importantly, a query can execute successfully but return different results.

### 3.1 Use automated migration assessment tools

| Capability | Redshift | Snowflake | BigQuery |
| --- | --- | --- | --- |
| Schema assessment | AWS SCT / DMS Schema Conversion | SnowConvert AI | BigQuery Migration Service |
| SQL conversion | AWS SCT / DMS Schema Conversion | SnowConvert AI | Batch and interactive SQL translation |
| Historical migration | SCT extraction agents, DMS, S3 COPY | Native or supported extraction utilities, staged COPY INTO | Data Transfer Service, GCS load jobs |
| Incremental migration | AWS DMS or external CDC | External CDC connectors and Snowpipe | Datastream or external CDC |
| Unsupported code | Manual conversion | Manual conversion | Manual conversion |

AWS provides schema conversion capabilities through AWS SCT and DMS Schema Conversion. Snowflake provides SnowConvert AI, while Google Cloud provides assessment, translation, transfer, and validation capabilities through BigQuery Migration Service. Supported features depend on the source platform. Code conversion is distinct from data migration: the documented Oracle/Teradata SnowConvert support does not imply a built-in historical or CDC transfer path. Select a supported extraction and replication mechanism independently.

### 3.2 Identify incompatible SQL functions

Common SQL incompatibilities include:

| Operation | Oracle | Redshift | Snowflake | BigQuery |
| --- | --- | --- | --- | --- |
| Current timestamp | SYSTIMESTAMP | GETDATE() | CURRENT_TIMESTAMP() | CURRENT_TIMESTAMP() |
| Null replacement | NVL() | NVL() | NVL() | IFNULL() |
| Date addition | date + 7 | DATEADD() | DATEADD() | DATE_ADD() |
| Month extraction | EXTRACT() | EXTRACT() | EXTRACT() | EXTRACT() |
| String aggregation | LISTAGG() | LISTAGG() | LISTAGG() | STRING_AGG() |
| Type conversion | TO_NUMBER() | CAST() | TO_NUMBER() | CAST() |
| Conditional mapping | DECODE() | DECODE() | DECODE() | CASE |
| Hierarchical queries | CONNECT BY | Recursive CTE | CONNECT BY / recursive CTE | Recursive CTE |

The syntax table illustrates common alternatives; equivalent functions must still be checked for return types, time-zone behavior, null handling, and edge cases.
Example: Migrating Oracle date logic
**Oracle:**

```sql
SELECT customer_id,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
       COUNT(*) AS transaction_count,
       COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM transactions
WHERE transaction_date >= DATE '2026-11-19'
  AND transaction_date < DATE '2026-12-19'
GROUP BY customer_id;
```


**Redshift:**

```sql
SELECT customer_id,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
       COUNT(*) AS transaction_count,
       COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM transactions
WHERE transaction_date >= DATE '2026-11-19'
  AND transaction_date < DATE '2026-12-19'
GROUP BY customer_id;
```


**Snowflake:**

```sql
SELECT customer_id,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
       COUNT(*) AS transaction_count,
       COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM transactions
WHERE transaction_date >= DATE '2026-11-19'
  AND transaction_date < DATE '2026-12-19'
GROUP BY customer_id;
```


**BigQuery:**

```sql
SELECT customer_id,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
       COUNT(*) AS transaction_count,
       COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM `warehouse.transactions`
WHERE transaction_date >= DATE '2026-11-19'
  AND transaction_date < DATE '2026-12-19'
GROUP BY customer_id;
```


The repaired examples compare the same thirty complete calendar days, from 2026-11-19 through but excluding 2026-12-19, instead of depending on each session’s current clock. A missing amount makes the total unknown and is counted explicitly. Financial queries assume one agreed currency/legal-entity scope and a complete input population. These examples assume a DATE column in the target. For timestamp columns, use appropriate instant boundaries and explicitly preserve the original business time zone.

### 3.3 Identify semantic incompatibilities

Semantic differences are more dangerous than syntax errors because they can silently introduce incorrect results.

| Area | Potential issue |
| --- | --- |
| NULL handling | Different function behavior |
| Empty strings | Oracle generally treats empty strings as NULL |
| Integer division | Different result types or precision |
| Timestamp handling | UTC versus local time |
| Character comparison | Case sensitivity and trailing spaces |
| Decimal arithmetic | Rounding, precision and overflow |
| Implicit casting | Different conversion rules |
| Window functions | Different ordering or default frame behavior |
| NULL sorting | Different default placement |
| Transaction isolation | Different visibility of concurrent changes |

For a financial warehouse, an incorrect decimal conversion may cause reporting differences even when source and target row counts match.

I would explicitly define these semantics in the migrated queries rather than relying on engine defaults.

[data-warehouse-diagram:onprem-migration-semantics]

### 3.4 Migrate stored procedures

Legacy warehouses often contain thousands of lines of procedural code.

Consider a procedure that performs the following:

1. Extract new transactions.
2. Loop through customers.
3. Calculate customer balances.
4. Update summary tables.
5. Insert audit records.
6. Handle exceptions.
7. Commit changes.
8. Send an email notification.

This procedure should not necessarily be converted line by line.

[data-warehouse-diagram:onprem-migration-procedure]

| Legacy functionality | Redshift | Snowflake | BigQuery |
| --- | --- | --- | --- |
| Procedural SQL | PL/pgSQL procedures | Snowflake Scripting | GoogleSQL procedures |
| Batch transformation | SQL / MERGE | SQL / MERGE | SQL / MERGE |
| Job scheduling | Airflow / AWS orchestration | Tasks / Airflow | Scheduled queries / Composer |
| Complex application logic | Glue / EMR / Lambda | Snowpark / external processing | Dataflow / Cloud Run |
| Error notification | SNS / orchestration | Notifications / orchestration | Cloud Monitoring / orchestration |

### 3.5 Replace row-by-row processing with set-based operations

Traditional databases frequently use cursors and procedural loops.

Oracle-style example:

```sql
FOR rec IN (
    SELECT customer_id FROM customers
)
LOOP

    UPDATE customer_summary
    SET total_amount = (
        SELECT SUM(amount)
        FROM transactions
        WHERE customer_id = rec.customer_id
    )
    WHERE customer_id = rec.customer_id;

END LOOP;
```


For a million customers, this approach could execute a million individual updates.

A cloud-native implementation would perform a distributed aggregation followed by a single MERGE.

```sql
MERGE INTO customer_summary AS target
USING (
    SELECT c.customer_id, SUM(t.amount) AS total_amount
    FROM customers c
    LEFT JOIN transactions t ON t.customer_id = c.customer_id
    GROUP BY c.customer_id
) AS source
ON target.customer_id = source.customer_id
WHEN MATCHED THEN
    UPDATE SET total_amount = source.total_amount;
```


The repaired set-based example matches the loop’s scope: it visits all customers, sets an existing summary to NULL when no transactions exist, leaves summaries for non-master customers untouched, and does not insert missing summaries. The original upsert changed those behaviors. Enforce unique master/summary keys. SUM still has the legacy NULL behavior; validate and reject unknown transaction amounts before certifying financial output. Inserting new summary rows or defining no-activity totals as zero requires a separately approved business change. The MERGE is a conceptual target-dialect example; adapt aliases, source staging and transaction syntax to the chosen engine.

Set-based processing allows the warehouse to distribute scans, aggregations, joins, and writes across its compute resources.

[data-warehouse-diagram:onprem-migration-set-based]

### 3.6 Classify SQL conversion complexity

For an illustrative inventory of [data-warehouse-diagram:onprem-migration-conversion]

I would maintain a conversion inventory containing the source object, target object, conversion status, estimated engineering effort, assigned owner, dependencies, test results, and business approval.

Automatic conversion is an accelerator, not proof of functional equivalence. Every business-critical converted object must be tested.

## 4. Migrating schemas and data types

Schema migration requires more than converting CREATE TABLE statements.

It must account for logical data types, physical storage design, data integrity constraints, security policies, and query patterns.

### 4.1 Data type mapping

| Traditional data type | Redshift | Snowflake | BigQuery |
| --- | --- | --- | --- |
| NUMBER(18,0) | BIGINT | NUMBER(18,0) | INT64 |
| NUMBER(18,2) | DECIMAL(18,2) | NUMBER(18,2) | NUMERIC(18,2) |
| NUMBER(38,10) | DECIMAL(38,10) | NUMBER(38,10) | BIGNUMERIC |
| VARCHAR2 | VARCHAR | VARCHAR | STRING |
| CHAR | CHAR / VARCHAR | VARCHAR | STRING |
| DATE without time | DATE | DATE | DATE |
| Oracle DATE with time | TIMESTAMP | TIMESTAMP_NTZ | DATETIME |
| TIMESTAMP WITH TIME ZONE | TIMESTAMPTZ | TIMESTAMP_TZ | TIMESTAMP |
| BLOB | VARBYTE or S3 | BINARY or external storage | BYTES or GCS |
| CLOB | VARCHAR or S3 | VARCHAR or external storage | STRING or GCS |
| JSON | SUPER | VARIANT | JSON |
| Boolean | BOOLEAN | BOOLEAN | BOOL |

These are candidate mappings, not unconditional conversions. I would profile actual values, maximum lengths, precision, scale, and time-zone requirements before finalizing them.

### 4.2 Handle precision and scale carefully

Consider an Oracle column:

```sql
loan_balance NUMBER(38,10)
```


Mapping it to BigQuery's ordinary NUMERIC type could result in rounding or overflow because standard NUMERIC supports at most nine fractional digits.

BIGNUMERIC would be a more suitable candidate. BigQuery supports parameterized decimal types within their respective limits.

For financial workloads, I would avoid replacing fixed-precision decimal fields with floating-point types.

For example:
**Incorrect migration:**

```text
DECIMAL(18,2) → FLOAT64
```


**Preferred migration:**

```text
DECIMAL(18,2) → NUMERIC(18,2)
```


Even small rounding differences could accumulate across billions of financial transactions.

[data-warehouse-diagram:onprem-migration-types]

### 4.3 Handle timestamp and time-zone differences

[data-warehouse-diagram:onprem-migration-timezone]

I would decide whether each column represents:

- An absolute instant, such as a payment event.
- A local business time, such as a branch opening time.
- A calendar date, such as an invoice due date.

I would generally store event instants in UTC while retaining the original offset or time-zone identifier where required for audit and business calculations.

### 4.4 Handle character encoding and LOBs

Special attention is needed for:

- Unicode and multilingual text.
- Character length versus byte length.
- Fixed-width strings and trailing spaces.
- Embedded delimiters and newline characters.
- Binary documents and images.
- Invalid character sequences.
- Very large text fields.

For example, Redshift's character-column lengths are measured in bytes. A source column defined for 100 characters may require more than 100 bytes when converted to UTF-8.

For large PDFs, images, and documents, I would consider moving the binary content to object storage and maintaining its URI, checksum, and metadata in the warehouse.

### 4.5 Migrate constraints carefully

Traditional warehouses may enforce:

[data-warehouse-diagram:onprem-migration-constraints]

Cloud warehouse behavior differs.

| Constraint | Redshift | Snowflake standard tables | BigQuery |
| --- | --- | --- | --- |
| Primary key | Informational | Generally not enforced | Not enforced |
| Foreign key | Informational | Generally not enforced | Not enforced |
| Unique key | Informational | Generally not enforced | No equivalent UNIQUE constraint |
| NOT NULL | Enforced | Enforced | Enforced |

Snowflake hybrid tables have different constraint enforcement behavior from standard analytical tables.

Redshift and BigQuery can use declared keys for query optimization, even though they do not enforce their integrity. Incorrect key declarations can therefore lead to incorrect query results.

I would introduce explicit data quality checks for uniqueness, referential integrity, mandatory values, and valid business ranges.

### 4.6 Redesign the physical schema for the target platform

Consider an existing sales fact table.

**Redshift:**

```sql
CREATE TABLE dw.fact_sales (
    sale_id       BIGINT NOT NULL,
    customer_id   BIGINT NOT NULL,
    product_id    BIGINT NOT NULL,
    sale_date     DATE NOT NULL,
    amount        DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
COMPOUND SORTKEY(sale_date);
```


Here, the distribution key is appropriate only if customer-based joins dominate and the distribution is reasonably balanced. Otherwise, I would consider automatic distribution or an alternative key.

**Snowflake:**

```sql
CREATE TABLE dw.fact_sales (
    sale_id       NUMBER(19,0) NOT NULL,
    customer_id   NUMBER(19,0) NOT NULL,
    product_id    NUMBER(19,0) NOT NULL,
    sale_date     DATE NOT NULL,
    amount        NUMBER(18,2)
);
```


The Snowflake identifier columns are widened to NUMBER(19,0) in this example to accommodate the complete Redshift BIGINT range; eighteen digits would be a narrowing conversion. Sample DDLs and later CDC/reconciliation tables are independent illustrative contracts. Incremental extraction needs its own reliable modification metadata; tombstone targets need the version/deletion fields shown later. Snowflake manages micro-partitions automatically. For very large tables with demonstrated pruning problems, I could introduce a clustering key:

```sql
ALTER TABLE dw.fact_sales
CLUSTER BY (sale_date);
```


Clustering should be justified by query performance and maintenance cost.

**BigQuery:**

```sql
CREATE TABLE `analytics.dw.fact_sales` (
    sale_id       INT64 NOT NULL,
    customer_id   INT64 NOT NULL,
    product_id    INT64 NOT NULL,
    sale_date     DATE NOT NULL,
    amount        NUMERIC(18,2)
)
PARTITION BY sale_date
CLUSTER BY customer_id, product_id
OPTIONS (
    require_partition_filter = TRUE
);
```


BigQuery partitioning and clustering can reduce data scanned by analytical queries. Requiring a partition filter also helps prevent accidental full-history scans.

### 4.7 Physical design differences

| Physical design | Traditional warehouse | Redshift | Snowflake | BigQuery |
| --- | --- | --- | --- | --- |
| Indexing | B-tree, bitmap indexes | Sort keys and zone maps | Micro-partition pruning | Partitioning, clustering, specialized indexes |
| Data distribution | Engine-specific | Distribution keys/styles | Managed internally | Managed internally |
| Partitioning | Explicit partitions | Sort-oriented native storage | Automatic micro-partitions | Explicit logical partitions |
| Compression | DBA-managed | Encodings / automatic | Automatic | Managed internally |
| Compute scaling | Hardware upgrades | Nodes or RPUs | Virtual warehouses | Slots |
| Optimization | Index rebuilds and statistics | ATO, ANALYZE, VACUUM where needed | Clustering and other services | Managed execution and storage optimizations |

I would migrate the logical schema while adapting physical design to the target architecture. Directly recreating all legacy indexes and physical tuning decisions is unnecessary.

[data-warehouse-diagram:onprem-migration-physical]

## 5. Would you perform a lift-and-shift or redesign the data model?

There are three major migration strategies.

### 5.1 Lift-and-shift (Rehost)

In this approach, the existing logical schemas, data models, reporting structures, and business logic are migrated with minimum changes.

Advantages:

- Faster migration.
- Lower initial development effort.
- Easier source-to-target reconciliation.
- Minimal downstream application changes.
- Lower short-term business risk.

Disadvantages:

- Carries forward technical debt.
- Retains inefficient transformations.
- May not fully utilize cloud-native capabilities.
- Can result in unnecessarily high processing costs.
- Preserves outdated data models.

This approach is suitable when a data center contract is expiring, existing hardware is approaching end of life, or the enterprise has a strict migration deadline.

However, migration between different warehouse engines is never entirely a lift-and-shift because some SQL and infrastructure changes are unavoidable.

### 5.2 Replatform

Replatforming preserves the logical data model but modernizes ingestion, transformations, orchestration, and physical storage design.

For example:

| Existing technology | Modernized technology |
| --- | --- |
| Informatica / SSIS | Glue, dbt, Dataflow |
| Cron jobs | Airflow / managed orchestration |
| Full daily loads | CDC-based incremental loads |
| Database indexes | Platform-native pruning mechanisms |
| Procedural ETL | Set-based ELT |
| Local staging files | S3 / GCS / Azure Blob |
| Hardware monitoring | Cloud-native observability |

This approach delivers many cloud benefits without changing established business definitions.

### 5.3 Refactor or redesign

This approach involves redesigning the warehouse architecture and data model for cloud-native processing.

Possible improvements include:

- Replacing unnecessary normalized reporting structures with dimensional models.
- Introducing a centralized semantic layer.
- Implementing SCD Type 2 dimensions correctly.
- Replacing full loads with incremental transformations.
- Introducing immutable raw-data retention.
- Using nested and repeated structures in BigQuery where appropriate.
- Introducing workload-specific compute isolation.
- Eliminating redundant data marts and pipelines.

The disadvantage is significantly higher migration complexity. If the team changes both the database engine and business logic simultaneously, determining the cause of reconciliation differences becomes difficult.

### 5.4 Comparison of migration strategies

| Criteria | Lift-and-shift | Replatform | Redesign |
| --- | --- | --- | --- |
| Migration speed | High | Medium | Low |
| Initial engineering effort | Low | Medium | High |
| Business disruption | Low | Medium | Potentially high |
| Validation complexity | Low | Medium | High |
| Cloud-native benefits | Limited | High | Very high |
| Technical debt reduction | Low | Medium | High |
| Long-term optimization potential | Limited | High | Very high |

### 5.5 Which approach would I choose?

I would generally adopt a migrate-first, modernize-in-phases strategy.

[data-warehouse-diagram:onprem-migration-phases]

I would make exceptions for legacy components that cannot function correctly or economically on the target platform. These would need to be redesigned before cutover.

## 6. Migrating historical data

Historical data migration is often the most time-consuming part of a large warehouse migration.

For a 100 TB warehouse, inserting records through individual JDBC operations would generally be extremely inefficient.

I would use parallel extraction, compressed bulk files, cloud object storage, and native warehouse loading mechanisms.

### 6.1 Historical data migration architecture

[data-warehouse-diagram:onprem-migration-historical]

### 6.2 Establish a consistent snapshot

Before exporting historical data, I would establish a consistent source snapshot and a corresponding replication position.

Depending on the source, this could involve:

| Source | Consistency mechanism |
| --- | --- |
| Oracle | Consistent SCN-based extraction |
| SQL Server | Snapshot isolation or consistent database snapshot with CDC position |
| PostgreSQL | Consistent snapshot coordinated with WAL position |
| MySQL | Consistent snapshot coordinated with binlog position |
| Legacy analytical warehouse | Completed batch boundary, consistent export, or controlled write pause |

For Oracle, assuming the required privileges and sufficient undo retention, an extraction might use:

```sql
SELECT *
FROM dw.fact_sales AS OF SCN 987654321
WHERE sale_date >= DATE '2025-01-01'
  AND sale_date < DATE '2025-02-01';
```


All related exports must represent a compatible data state.

[data-warehouse-diagram:onprem-migration-snapshot]

If the source cannot maintain a long-running consistent snapshot, I would consider exporting from a restored backup, a suitable replica, or immutable completed historical partitions, followed by an incremental reconciliation strategy.

### 6.3 Perform parallel extraction

I would divide large tables by natural extraction boundaries such as business date, partition, or non-overlapping key ranges.

For example, a 24 TB transactions table could be divided into monthly or daily extraction units.

[data-warehouse-diagram:onprem-migration-files]

Each extraction unit should be independently restartable and should have a manifest recording the exact files produced.

I would prefer Parquet or Avro when supported because they preserve schema information and offer efficient compression. CSV remains useful when legacy extraction tools or data-type compatibility require it.

I would avoid both extremely small files and excessively large files. A starting point of a few hundred megabytes per file is reasonable for testing, but the final file size should be selected through benchmarking.

### 6.4 Calculate network transfer requirements

Assume the actual exported data volume after serialization and compression is 100 TB.

[data-warehouse-diagram:onprem-migration-network]

At 70% effective bandwidth utilization:

| Network bandwidth | 100 TB transfer duration |
| --- | --- |
| 500 Mbps | 26.5 days |
| 1 Gbps | 13.2 days |
| 5 Gbps | 2.65 days |
| 10 Gbps | 31.7 hours |
| 25 Gbps | 12.7 hours |

For very large migrations, I would evaluate AWS Direct Connect, Google Cloud Interconnect, Azure ExpressRoute, dedicated private connectivity, or supported offline transfer services.

Network throughput must be measured rather than assumed. Source disk throughput, serialization, compression, parallelism, and target loading could become bottlenecks even with sufficient network bandwidth.

### 6.5 Load historical data into Redshift

Possible approaches include:

- AWS SCT data extraction agents.
- AWS DMS for supported source systems.
- Custom parallel extraction using Spark, Python, or database-native exporters.
- Amazon S3 followed by Redshift COPY.

AWS DMS can use S3 as an intermediate staging location when migrating data into Redshift.

**Example:**

```sql
COPY dw.fact_sales
FROM 's3://migration-bucket/fact_sales/batch-202501/manifest.json'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftLoadRole'
FORMAT AS PARQUET
MANIFEST;
```


The repaired Redshift load uses one immutable chunk manifest rather than an open-ended prefix. For Parquet/ORC entries, include the required meta.content_length, full object URLs and a mandatory-file policy. Reconcile an uncertain load outcome and the chunk ledger before resubmitting: COPY append is not inherently replay-safe. [Redshift manifests](https://docs.aws.amazon.com/redshift/latest/dg/loading-data-files-using-manifest.html). For production, use exact manifests or isolated batch prefixes, monitor load errors, verify table statistics/distribution and run maintenance where necessary.

I would also isolate migration workloads from business-critical workloads using workload management or a dedicated migration environment.

### 6.6 Load historical data into Snowflake

Historical data can be loaded through an internal or external stage.

```sql
CREATE STAGE migration_stage
URL = 's3://migration-bucket/'
STORAGE_INTEGRATION = migration_integration
FILE_FORMAT = (TYPE = PARQUET);
```



```sql
COPY INTO dw.fact_sales
FROM @migration_stage/fact_sales/
FILE_FORMAT = (TYPE = PARQUET)
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
PATTERN = '.*[.]parquet'
ON_ERROR = 'ABORT_STATEMENT';
```


I would temporarily allocate a dedicated virtual warehouse for historical loading and independently size transformation and BI warehouses.

Once the migration finishes, the temporary warehouse can be suspended or removed.

### 6.7 Load historical data into BigQuery

For BigQuery, I would upload extracted files to Google Cloud Storage and use native load jobs.

```bash
bq --location=US --job_id=migration_fact_sales_202501_v1 load \
  --source_format=PARQUET \
  analytics:dw.fact_sales \
  'gs://migration-bucket/fact_sales/*.parquet'
```


The bucket and dataset locations must satisfy BigQuery's location requirements. The repaired command gives this immutable chunk attempt a deterministic job ID. Resolve an ambiguous result by inspecting that job in the same project/location, and persist committed chunk state beyond job-history retention. A known failed attempt requires a coordinated retry policy; issuing another ID without reconciling the old attempt can duplicate an append.

For Teradata, Google provides a migration agent integrated with BigQuery Data Transfer Service that can assist with schema and data migration.

I would use:

- WRITE_APPEND for controlled, non-overlapping historical batches.
- WRITE_TRUNCATE for authorized replacement of an entire staging table or appropriate partition.
- WRITE_EMPTY where loading must fail if the destination already contains data.

The target schema and physical design should be created before loading when specific partitioning, clustering, and data types are required.

[data-warehouse-diagram:onprem-migration-load-paths]

### 6.8 Make historical migration restartable

A migration involving thousands of tables cannot depend on manually remembering which tables have been loaded.

I would create a migration control table.

```sql
CREATE TABLE migration_control (
    migration_id       VARCHAR(100),
    source_table       VARCHAR(200),
    target_table       VARCHAR(200),
    batch_id           VARCHAR(100),
    snapshot_position  VARCHAR(200),
    manifest_uri       VARCHAR(2048),
    content_version    VARCHAR(100),
    attempt_id         VARCHAR(100),
    source_row_count   BIGINT,
    target_row_count   BIGINT,
    file_count         INTEGER,
    status             VARCHAR(30),
    retry_count        INTEGER,
    started_at         TIMESTAMP,
    completed_at       TIMESTAMP,
    error_message      VARCHAR(4000)
);
```


[data-warehouse-diagram:onprem-migration-progress]

The migration state machine would be:

[data-warehouse-diagram:onprem-migration-state]

The control table is metadata, not an implemented exactly-once coordinator. Use an enforced durable claim/commit mechanism, attempt identities and immutable manifests; cloud warehouse informational keys alone cannot prevent concurrent claims. Retain separate source/target validation evidence and safely resolve partial or unknown outcomes. A failed load should be safely retryable without re-extracting completed batches or introducing duplicate records.

I would achieve this through immutable file manifests, deterministic batch IDs, staging tables, transactional publication where supported, and idempotent target writes.

[data-warehouse-diagram:onprem-migration-control]

## 7. Migrating incremental data

Historical migration could take several weeks. During that period, the existing on-premises warehouse continues receiving new data.

If I migrated only the original historical snapshot, the cloud warehouse would be outdated by the time historical loading completed.

Therefore, historical migration must be coordinated with incremental replication.

### 7.1 Historical snapshot plus CDC architecture

[data-warehouse-diagram:onprem-migration-snapshot-cdc]

### 7.2 Snapshot and CDC coordination

The sequence would be:

1. Configure CDC and ensure sufficient transaction log retention.
2. Establish a consistent historical snapshot and its corresponding source log position, P0.
3. Durably capture all changes after P0 while historical extraction continues.
4. Load the historical snapshot into the target.
5. Apply buffered incremental changes in the appropriate source order.
6. Continue replication until the target catches up with the source.
7. Monitor replication lag until production cutover.

**Example:**

[data-warehouse-diagram:onprem-migration-sequence]

The final target must represent the latest valid source state, not merely the last event received over the network.

### 7.3 Platform-specific CDC mechanisms

| Platform | CDC implementation |
| --- | --- |
| Redshift | AWS DMS, Debezium with Kafka, custom staged micro-batch processing |
| Snowflake | Supported CDC connectors, Debezium/Kafka, Snowpipe or Snowpipe Streaming, Streams and Tasks |
| BigQuery | Google Cloud Datastream for supported sources, Kafka/Dataflow, Storage Write API |

Datastream supports sources including Oracle, SQL Server, PostgreSQL, and MySQL, with direct replication into BigQuery for supported configurations.

In Snowflake, Snowpipe and Snowpipe Streaming handle continuous ingestion, while Streams and Tasks can support downstream incremental transformations. Snowflake Streams alone do not capture external Oracle or SQL Server transaction logs.

### 7.4 Handle sources that do not support CDC

Not every traditional analytical warehouse exposes usable transaction-log-based CDC.

For these systems, I would consider alternatives.

| Method | Advantages | Limitations |
| --- | --- | --- |
| Log-based CDC | Captures inserts, updates and deletes | Source support required |
| Timestamp watermark | Simple implementation | Hard deletes may be missed |
| Increasing batch ID | Reliable for controlled ETL batches | Requires upstream coordination |
| Partition replacement | Efficient for bounded updates | Difficult with arbitrary historical changes |
| Snapshot comparison | Can identify deleted records | Computationally expensive |
| Dual ingestion | Avoids dependence on legacy warehouse CDC | Requires pipeline modernization |

For a batch-oriented Teradata warehouse, it may be more practical to feed both warehouses from the original upstream ingestion pipelines rather than trying to capture every warehouse-level SQL modification.

### 7.5 Watermark-based incremental extraction

For example:

```sql
SELECT *
FROM fact_sales
WHERE last_updated_at >= :lower_watermark
  AND last_updated_at < :upper_watermark;
```


I would use fixed extraction boundaries, a controlled overlap window, deterministic deduplication, and a persisted checkpoint.

The watermark should advance only after the corresponding target changes have been durably committed.

Watermark-based ingestion requires reliable modification timestamps. Separate delete tracking or periodic snapshot reconciliation is required to detect hard deletes.

### 7.6 Apply incremental changes safely

The CDC staging table could contain:

```text
transaction_id
operation
source_sequence
source_commit_timestamp
amount
customer_id
ingestion_timestamp
```


Before applying changes, require non-NULL entity IDs and comparable source versions, validate I/U/D operation codes, and reject conflicting payloads at the same entity/version. A commit SCN alone may need an intra-transaction ordering component. Deduplicate exact repeats, then select the latest comparable version per transaction ID. The ROW_NUMBER example assumes these checks have already succeeded; arbitrary tie-breaking would conceal a source conflict.

```sql
WITH ranked_changes AS (
    SELECT *,
        ROW_NUMBER() OVER (
            PARTITION BY transaction_id
            ORDER BY source_sequence DESC
        ) AS rn
    FROM staging.transaction_cdc
)
SELECT *
FROM ranked_changes
WHERE rn = 1;
```


This latest-event approach assumes complete after-images for current-state replication. Partial updates must be reconstructed or replayed appropriately.

For a target table retaining deletion tombstones, a simplified conceptual MERGE pattern would be:

```sql
MERGE INTO fact_transactions AS target
USING deduplicated_cdc AS source
ON target.transaction_id = source.transaction_id
WHEN MATCHED AND source.source_sequence > target.source_sequence THEN
    UPDATE SET
        amount = CASE WHEN source.operation = 'D' THEN target.amount ELSE source.amount END,
        customer_id = CASE WHEN source.operation = 'D' THEN target.customer_id ELSE source.customer_id END,
        is_deleted = CASE WHEN source.operation = 'D' THEN TRUE ELSE FALSE END,
        source_sequence = source.source_sequence
WHEN NOT MATCHED THEN
    INSERT (transaction_id, amount, customer_id, is_deleted, source_sequence)
    VALUES (source.transaction_id, source.amount, source.customer_id,
            CASE WHEN source.operation = 'D' THEN TRUE ELSE FALSE END,
            source.source_sequence);
```


Exact MERGE syntax must be adapted to the target engine. For example, Redshift may require separate staging and transactional update/insert steps for conditional logic not supported by its MERGE syntax.

The repaired MERGE carries customer_id as well as amount through full after-image updates/inserts. Both source and target versions must be non-NULL, and target keys must be unique. A delete preserves an existing payload while advancing its tombstone; an unmatched delete must still record a version, using a target contract allowing absent deleted payloads or a separate version ledger. Consumers exclude tombstones. Serialize overlapping writers or use a proven atomic conflict/retry protocol. The retained source sequence prevents an older event from overwriting a newer record. Tombstones also prevent delayed updates from unintentionally recreating deleted records.

[data-warehouse-diagram:onprem-migration-cdc-apply]

I would retain tombstones for at least the required replay and late-arrival horizon. For SCD Type 2 or audit-history tables, I would retain all relevant ordered changes rather than collapsing them to the latest event.

### 7.7 Estimate CDC catch-up capacity

Suppose the warehouse receives 500 GB of incremental changes every day, and historical migration takes 20 days.

[data-warehouse-diagram:onprem-migration-catchup]

Illustrative model assuming CDC application starts after historical loading and throughput remains constant.
**Catch-up duration = backlog / (application throughput − ongoing arrivals).**

**Ten decimal TB / (2 − 0.5) TB/day ≈ 6.67 days.**

If the incremental processing capacity is equal to or lower than the source arrival rate, the target will never catch up.

I would temporarily scale the migration compute resources, apply changes to already-loaded tables where safe, and throttle non-critical workloads to accelerate catch-up.

## 8. Validating migrated data and query results

Validation is the most critical phase of a warehouse migration.

A successful migration is not defined by whether all tables were copied. It is defined by whether the target warehouse produces correct, complete, consistent, secure, and timely business information.

I would implement an automated, multi-level validation framework.

[data-warehouse-diagram:onprem-migration-validation]

### 8.1 Schema validation

I would compare source and target metadata against an approved schema mapping.

Validation should cover table names, column names, data types, precision, scale, nullability, default values, constraints, and expected physical design.

For example:

| Column | Oracle | BigQuery | Result |
| --- | --- | --- | --- |
| customer_id | NUMBER(18,0) | INT64 | Pass |
| balance | NUMBER(18,2) | NUMERIC(18,2) | Pass |
| created_at | TIMESTAMP | DATETIME | Pass |
| interest_rate | NUMBER(38,12) | NUMERIC | Fail |
| customer_name | VARCHAR2 | STRING | Pass |

The failed interest_rate mapping must be corrected before production acceptance.

### 8.2 Row-count validation

The simplest validation is comparing source and target row counts.

```sql
SELECT COUNT(*)
FROM fact_transactions
WHERE transaction_date >= DATE '2015-01-01'
  AND transaction_date < DATE '2027-01-01';
```


However, global counts are insufficient.

Consider:

| Month | Source | Target | Difference |
| --- | --- | --- | --- |
| January | 10,000,000 | 10,000,000 | 0 |
| February | 12,000,000 | 11,999,500 | -500 |
| March | 15,000,000 | 15,000,500 | +500 |
| Total | 37,000,000 | 37,000,000 | 0 |

The overall count matches, but 500 records are missing from February and an unexpected 500 records exist in March.

[data-warehouse-diagram:onprem-migration-counts]

Therefore, I would compare counts at the partition, business date, tenant, source system, and extraction-batch levels.

```sql
SELECT
    transaction_date,
    COUNT(*) AS row_count
FROM fact_transactions
WHERE transaction_date >= DATE '2015-01-01'
  AND transaction_date < DATE '2027-01-01'
GROUP BY transaction_date
ORDER BY transaction_date;
```


For the tombstone design, reconcile the agreed live business population through validated live-row views, and compare deletion/version evidence separately; do not include retained deleted payloads in live financial totals. The bounded reconciliation examples use an illustrative 2015-01-01 to 2027-01-01 half-open date range. Replace it with the complete agreed migration population, separately handle NULL/out-of-range dates, and use matching partition predicates on targets that require them. Key uniqueness must cover the entire intended entity scope, not just one arbitrarily chosen day. Both systems must be compared at the same logical snapshot or applied replication watermark. Otherwise, ongoing CDC could produce false reconciliation failures.

### 8.3 Aggregate-level validation

For financial tables, I would compare business-critical measures.

```sql
SELECT
    transaction_date,
    COUNT(*) AS transaction_count,
    CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
    COUNT(*) - COUNT(amount) AS missing_amount_rows,
    MIN(amount) AS minimum_amount,
    MAX(amount) AS maximum_amount,
    COUNT(DISTINCT customer_id) AS customer_count
FROM fact_transactions
WHERE transaction_date >= DATE '2015-01-01'
  AND transaction_date < DATE '2027-01-01'
GROUP BY transaction_date;
```


Important measures include total revenue, outstanding balance, total payments, interest, taxes, refunds, credit exposure, and account counts.

For financial values stored as exact decimals, I would generally require exact reconciliation after agreed rounding rules. An arbitrary percentage tolerance could hide substantial financial discrepancies.

### 8.4 Record-level checksum validation

For very large tables, comparing every column directly across two database engines is expensive.

I would generate deterministic row hashes after converting data into a canonical representation.

```text
Canonical row:

customer_id       = 101
name              = "Rahul"
balance           = 15000.00
event_timestamp   = "2026-01-01T10:00:00Z"
status            = "ACTIVE"

row_hash = SHA256(canonical_serialized_row)
```


Canonicalization must standardize decimal scale, timestamp formats, time zones, column ordering, Unicode, NULL representation, and string serialization.

A simple concatenation with delimiters is not sufficient unless delimiter collisions and NULL handling are addressed. The fingerprint example is pseudocode; supply one versioned, unambiguous encoder and the same ordered fields on both sides before comparing standard digests.

I would divide tables into deterministic key ranges or hash buckets and compare counts and checksums for each bucket. For mismatched buckets, I would drill down into individual records.

This makes reconciliation scalable while avoiding unnecessary cross-system data transfers.

[data-warehouse-diagram:onprem-migration-hash]

### 8.5 Compare individual records

For mismatched datasets, I would extract source and target keys and canonical row hashes into a common reconciliation environment.

The comparison could then use:

```sql
SELECT COALESCE(s.transaction_id, t.transaction_id) AS transaction_id,
       CASE WHEN s.transaction_id IS NULL THEN 'UNEXPECTED_TARGET_RECORD'
            WHEN t.transaction_id IS NULL THEN 'MISSING_TARGET_RECORD'
            WHEN s.row_hash IS NULL OR t.row_hash IS NULL THEN 'INVALID_ROW_HASH'
            WHEN s.row_hash <> t.row_hash THEN 'DATA_MISMATCH'
       END AS mismatch_type
FROM source_reconciliation s
FULL OUTER JOIN target_reconciliation t ON s.transaction_id = t.transaction_id
WHERE s.transaction_id IS NULL OR t.transaction_id IS NULL
   OR s.row_hash IS NULL OR t.row_hash IS NULL
   OR s.row_hash <> t.row_hash;
```


The repaired full outer comparison reports invalid NULL hashes, including when both hashes are NULL. Require non-NULL unique transaction IDs before this join. For non-unique business keys, reconcile at the correct composite grain or use a multiset comparison rather than assuming one record per key.

### 8.6 Validate data integrity

**Duplicate primary keys:**

```sql
SELECT
    transaction_id,
    COUNT(*) AS duplicate_count
FROM fact_transactions
WHERE transaction_date >= DATE '2015-01-01'
  AND transaction_date < DATE '2027-01-01'
GROUP BY transaction_id
HAVING COUNT(*) > 1;
```


**Orphaned foreign keys:**

```sql
SELECT COUNT(*) AS orphan_records
FROM fact_transactions f
LEFT JOIN dim_customer d
    ON f.customer_id = d.customer_id
WHERE f.transaction_date >= DATE '2015-01-01'
  AND f.transaction_date < DATE '2027-01-01'
  AND d.customer_id IS NULL;
```


Expected unknown-member conventions and nullable foreign keys should be handled according to the data model.

For SCD Type 2 dimensions, I would also check overlapping effective periods, multiple current records for the same business key, invalid start/end dates, and fact-to-dimension historical associations.

### 8.7 Validate converted SQL queries

I would build a golden query set using actual production query history and business-critical reporting logic.

For an enterprise, the golden set might contain:

| Query category | Number of test queries |
| --- | --- |
| Financial reporting | 100 |
| Executive dashboards | 50 |
| Operational reporting | 100 |
| Complex joins | 50 |
| Window functions | 40 |
| Stored procedure outputs | 60 |
| Historical reporting | 50 |
| Edge cases | 50 |
| Total | 500 |

For each query, execute the original SQL against the source and the converted SQL against the target using equivalent parameters and consistent data snapshots.

Compare result schemas, row counts, business keys, individual values, aggregates, decimal precision, timestamps, and ordering where ordering is part of the query contract.

Example results:

| Query | Source result | Target result | Status |
| --- | --- | --- | --- |
| Total revenue | ₹125 crore | ₹125 crore | Pass |
| Active customers | 2,500,000 | 2,500,000 | Pass |
| Outstanding balance | ₹820 crore | ₹819.98 crore | Fail |
| Daily transactions | 1,250,000 | 1,250,000 | Pass |
| Total refunds | ₹45 lakh | ₹45 lakh | Pass |

A difference of ₹0.02 crore in outstanding balance represents ₹2 lakh. Even though the percentage difference is small, it is a significant financial discrepancy.

[data-warehouse-diagram:onprem-migration-query-regression]

### 8.8 Implement an automated validation framework

A configuration-driven framework could use YAML. This is an illustrative custom contract, not an installed product schema. It explicitly rejects missing financial amounts; an equal partial SUM on both sides is not a complete financial reconciliation:

```yaml
table: fact_transactions

primary_key:
  - transaction_id

partition_column: transaction_date
comparison_scope: agreed_snapshot_or_applied_watermark
canonicalization_version: 1

validations:
  - type: row_count
    tolerance: 0

  - type: unique_key
    tolerance: 0

  - type: aggregate
    column: amount
    function: sum
    tolerance: 0

  - type: not_null
    column: transaction_id

  - type: not_null
    column: amount

  - type: checksum
    columns:
      - transaction_id
      - customer_id
      - amount
      - transaction_date
```


Airflow can orchestrate validation jobs, while Spark can perform distributed comparisons for very large datasets. dbt tests, Great Expectations, Deequ, or custom SQL checks can provide additional quality controls.

### 8.9 Validate performance

Data correctness alone does not guarantee production readiness.

I would replay representative production workloads and compare:

| Metric | On-premises | Cloud target | Improvement |
| --- | --- | --- | --- |
| Dashboard P95 latency | 45 sec | 8 sec | 5.6x |
| Daily ETL duration | 6 hours | 2 hours | 3x |
| Concurrent BI queries supported | 50 | 250 | 5x |
| Financial reporting query | 20 min | 4 min | 5x |
| Data freshness | 4 hours | 5 min | 48x |

These are illustrative benchmark results, not guaranteed platform performance.

I would test cold and warm caches, concurrent workloads, peak business hours, large joins, month-end processing, CDC activity, and compute scaling behavior.

I would also measure the cost of achieving the performance improvement. Running an oversized cloud warehouse may produce excellent benchmarks but unacceptable operational costs.

[data-warehouse-diagram:onprem-migration-performance]

### 8.10 Validate security and governance

| Requirement | Redshift | Snowflake | BigQuery |
| --- | --- | --- | --- |
| Authentication | IAM / federated identity | SSO / federated identity | Google Cloud IAM |
| Object permissions | RBAC | RBAC | IAM |
| Row-level security | Row-level security policies | Row access policies | Row access policies |
| Data masking | Dynamic data masking | Masking policies | Data masking policies |
| Encryption | AWS KMS | Encryption / Tri-Secret Secure where applicable | Cloud KMS |
| Private connectivity | VPC / PrivateLink | Private connectivity | Private Google Access / PSC where applicable |
| Auditing | Audit logs / CloudWatch | Access and query history | Cloud Audit Logs |

I would test positive and negative authorization scenarios. A finance analyst should be able to access authorized financial information, while an unauthorized user must be prevented from accessing the same data.

Security policies should be validated independently rather than assuming legacy database grants translate directly to the cloud platform.

[data-warehouse-diagram:onprem-migration-security]

## 9. Planning the production cutover

Production cutover is the point where applications, dashboards, and data pipelines begin using the new cloud warehouse as the authoritative platform.

For a critical enterprise warehouse, I would never perform an untested big-bang cutover.

### 9.1 Run both warehouses in parallel

During the parallel-run period, the old warehouse remains authoritative while the cloud warehouse receives equivalent data and executes comparable workloads.

I would run both platforms for an appropriate period, potentially two to four weeks or longer for highly regulated workloads.

The parallel period should include relevant daily, weekly, month-end, and regulatory processing cycles. Calendar duration alone is not sufficient.

Shadow execution must not duplicate external side effects such as sending financial reports, triggering payments, or publishing downstream notifications.

[data-warehouse-diagram:onprem-migration-parallel]

### 9.2 Perform migration in waves

Instead of switching all 120 dashboards and 350 pipelines simultaneously, I would group them into business domains.

| Wave | Workload | Risk |
| --- | --- | --- |
| Wave 0 | Pilot analytical workloads | Low |
| Wave 1 | Historical and ad hoc reporting | Low |
| Wave 2 | Marketing analytics | Medium |
| Wave 3 | Sales and operational reporting | Medium |
| Wave 4 | Customer and transaction analytics | High |
| Wave 5 | Finance and regulatory reporting | Critical |

Shared dimensions, common transformations, and cross-domain dependencies must be available before dependent workloads are migrated.

Each wave should have its own acceptance criteria, cutover plan, and rollback procedure.

[data-warehouse-diagram:onprem-migration-waves]

### 9.3 Prepare a detailed cutover runbook

For an illustrative Sunday migration window:

| Time | Activity |
| --- | --- |
| 00:00 | Open incident/change coordination bridge |
| 00:05 | Verify source backup and target health |
| 00:10 | Pause legacy warehouse writes at a safe batch boundary |
| 00:12 | Record final source replication position |
| 00:15 | Drain remaining CDC changes |
| 00:20 | Perform final incremental reconciliation |
| 00:25 | Execute critical query smoke tests |
| 00:30 | Go/no-go decision |
| 00:35 | Switch BI and application connections |
| 00:40 | Enable target production processing |
| 00:45 | Validate dashboards and data freshness |
| 01:00 | Confirm business acceptance |
| 01:30 onward | Enhanced production monitoring |

The exact timing must be determined through rehearsals, applied CDC progress, dependencies and approved downtime. In this illustration, legacy writes pause at 00:10 and target processing starts at 00:40: the thirty-minute writer pause already consumes the entire illustrative maximum, with no contingency margin. The 01:00 acceptance and later monitoring are part of a longer maintenance window. Define customer-facing downtime separately, rehearse abort/resume time and revise the runbook before asserting a thirty-minute business outage SLA.

### 9.4 Freeze source writes and capture the final position

I would temporarily pause writes into the legacy warehouse, not necessarily the upstream operational applications.

Upstream transactions could continue accumulating in a durable Kafka topic, CDC log, or ingestion queue.

The process is:

1. Pause legacy warehouse writers.
2. Wait for in-flight transactions to finish.
3. Capture final source log position Pfinal.
4. Replicate every change through Pfinal.
5. Confirm target applied position = Pfinal.
6. Validate final source and target state.
7. Switch warehouse ownership and ingestion.
8. Resume processing buffered upstream events.

The target must confirm that every required change through the final position has been applied, not merely received.

A reported CDC lag of zero is helpful but insufficient if there are unapplied events, failed transactions, or incomplete table checkpoints.

[data-warehouse-diagram:onprem-migration-checkpoint]

### 9.5 Define go/no-go criteria

[data-warehouse-diagram:onprem-migration-gates]

The pasted unchecked widget describes ten release prerequisites, not a completed readiness assessment. Preserve evidence for validated critical tables; resolved P0/P1 defects; CDC applied through the final position; reconciled financial/regulatory totals; dashboard smoke tests; permissions/masking; SLAs; verified backup/rollback; ready integrations; and authorized business/technical acceptance.

Actual production approval requires supporting evidence and authorized stakeholder sign-off. Copy checklist

### 9.6 Switch downstream connections

Applications and reporting tools may connect to the warehouse through JDBC, ODBC, semantic layers, APIs, or managed connectors.

I would prefer centrally managed connection configurations.
**Before cutover:**


```ini
WAREHOUSE_PROVIDER=ORACLE
WAREHOUSE_CONNECTION=legacy_dw
```


**After cutover:**


```ini
WAREHOUSE_PROVIDER=SNOWFLAKE
WAREHOUSE_CONNECTION=cloud_dw
```


A cross-platform migration requires more than changing a hostname. Drivers, authentication mechanisms, SQL dialects, object naming conventions, connection parameters, and BI-generated SQL must be tested beforehand.

Where appropriate, compatibility views can preserve downstream table and column contracts.

[data-warehouse-diagram:onprem-migration-connections]

## 10. Designing a rollback strategy

Every production migration must have a rollback plan.

However, switching BI dashboards back to the old warehouse is only sufficient if the old warehouse still contains the necessary current data.

### 10.1 Rollback before and after cutover

| Failure point | Recovery strategy |
| --- | --- |
| Before source freeze | Continue using legacy warehouse |
| During CDC drain | Resume legacy processing |
| Before consumer switch | Abort cutover |
| After consumer switch, before target-only writes | Redirect consumers to legacy warehouse |
| After target-only writes | Reconcile and replay target-only changes before switching |
| After legacy decommissioning | Restore or reconstruct according to disaster recovery plan |

### 10.2 Preserve rollback capability

I would retain the legacy environment for an agreed stabilization period and maintain either synchronized standby data or a tested mechanism to replay all changes since cutover.

If the new warehouse accepts manual updates or warehouse-native writes, those changes must also be captured for rollback.

I would explicitly prevent split-brain scenarios where both warehouses independently accept authoritative writes and generate conflicting business states.

### 10.3 Define automatic escalation thresholds

| Metric | Example rollback trigger |
| --- | --- |
| Critical data corruption | Any confirmed occurrence |
| Financial reconciliation | Any unexplained discrepancy |
| Critical dashboards | Unavailable beyond approved window |
| CDC lag | Sustained above agreed maximum |
| Security breach | Unauthorized data exposure |
| Query performance | Severe sustained SLA violation |
| ETL processing | Critical batch cannot complete |

Not every operational incident should trigger rollback. The incident commander should consider whether forward recovery is safer and faster.

[data-warehouse-diagram:onprem-migration-rollback]

## 11. Post-migration monitoring and stabilization

After cutover, I would enter a hypercare period with enhanced monitoring and dedicated engineering support.

### 11.1 Monitor platform-specific metrics

| Monitoring area | Redshift | Snowflake | BigQuery |
| --- | --- | --- | --- |
| Query performance | SYS_QUERY_HISTORY | QUERY_HISTORY | INFORMATION_SCHEMA.JOBS |
| Data loading | SYS_LOAD_HISTORY | COPY_HISTORY | INFORMATION_SCHEMA.JOBS |
| Resource contention | WLM / CloudWatch | WAREHOUSE_LOAD_HISTORY | JOBS_TIMELINE |
| Compute consumption | Node or RPU metrics | Warehouse metering | Slot usage and billing |
| Storage consumption | Managed storage metrics | STORAGE_USAGE | TABLE_STORAGE |
| Audit and security | Redshift audit logging | ACCESS_HISTORY | Cloud Audit Logs |

Specific views, retention, edition requirements, and permissions should be confirmed for the deployed platform.

I would also monitor pipeline failures, CDC lag, data quality, missing partitions, dashboard freshness, reconciliation failures, and unexpected cost increases.

### 11.2 Monitor migration costs

The migration budget should include more than target warehouse compute.

[data-warehouse-diagram:onprem-migration-cost]

Hypothetical budget allocation, not vendor pricing or an industry benchmark.
After production stabilization, I would remove temporary migration compute, archive staging files according to retention policies, and rightsize permanent warehouse resources.

## 12. Decommissioning the legacy warehouse

The on-premises warehouse should not be decommissioned immediately after successful cutover.

I would decommission it only after the agreed stabilization period and after all business domains have formally accepted the new platform.

Activities would include:

- Confirming that no consumers are querying the legacy warehouse.
- Disabling legacy ETL jobs and scheduled reports.
- Archiving required historical data, SQL code, metadata, and audit logs.
- Preserving backups according to compliance requirements.
- Revoking obsolete service accounts and credentials.
- Removing redundant network connections.
- Updating architecture documentation, operational runbooks, and data catalogs.
- Terminating unnecessary licenses and infrastructure contracts.

Data deletion must follow legal retention, security, and organizational disposal requirements.

[data-warehouse-diagram:onprem-migration-retirement]

## 13. End-to-end platform-specific migration designs

### 13.1 Oracle or Teradata to Amazon Redshift

| Component | Technology |
| --- | --- |
| Schema conversion | AWS SCT / DMS Schema Conversion |
| Historical extraction | SCT agents / native export |
| Incremental capture | DMS for supported sources |
| Staging | Amazon S3 |
| Transformation | Redshift SQL, dbt, Glue, EMR |
| Orchestration | Airflow / MWAA |
| Monitoring | CloudWatch / Redshift system views |
| Security | IAM, KMS, VPC |
| Optimization | Distribution, sorting, compression, WLM |

### 13.2 SQL Server or Teradata to Snowflake

| Component | Technology |
| --- | --- |
| SQL conversion | SnowConvert AI |
| Historical extraction | Native export / supported migration utilities |
| Incremental capture | External CDC connectors |
| Staging | Internal or external stages |
| Continuous ingestion | Snowpipe / Snowpipe Streaming |
| Transformation | SQL, dbt, Streams and Tasks |
| Security | RBAC, masking policies, row access policies |
| Optimization | Virtual warehouse sizing, pruning, clustering |

### 13.3 Oracle or Teradata to BigQuery

| Component | Technology |
| --- | --- |
| Assessment | BigQuery Migration Service |
| SQL conversion | Batch SQL Translator |
| Historical data | GCS / Data Transfer Service |
| Incremental capture | Datastream for supported sources / custom CDC |
| Transformation | BigQuery SQL, Dataform, dbt, Dataflow |
| Orchestration | Cloud Composer |
| Monitoring | Cloud Logging / Cloud Monitoring |
| Security | IAM, policy tags, VPC Service Controls |
| Optimization | Partitioning, clustering, slot reservations |

The architectures are reference designs. In particular, AWS DMS and Google Datastream do not support every legacy warehouse as a CDC source. For unsupported platforms such as Teradata in these CDC designs, I would evaluate batch-based replication, compatible third-party connectors, or direct ingestion from upstream systems.

[data-warehouse-diagram:onprem-migration-targets]

## 14. Example enterprise migration timeline

Consider the illustrative 100 TB warehouse containing 2,500 tables, 600 stored procedures, 350 pipelines, and 120 dashboards.
Illustrative 24-week migration roadmap

[data-warehouse-diagram:onprem-migration-roadmap]

Decommissioning is conditional on business acceptance, rollback retention, and compliance requirements. Actual schedules depend on complexity, staffing, and transfer capacity.
Notice that historical loading, SQL conversion, CDC implementation, and validation overlap. They do not need to be executed sequentially.

For a large migration, I would establish dedicated workstreams for cloud infrastructure, security, data extraction, SQL conversion, pipeline modernization, reconciliation, BI migration, and production operations.

## 15. Common migration mistakes and preventive measures

| Common mistake | Consequence | Preventive measure |
| --- | --- | --- |
| Migrating every legacy table | Unnecessary storage and cost | Usage and retention assessment |
| Directly copying physical design | Poor cloud performance | Platform-specific optimization |
| Trusting automated SQL conversion | Incorrect business results | Golden query testing |
| Starting CDC after bulk migration | Missing incremental changes | Coordinated snapshot and CDC |
| Comparing only global row counts | Undetected corruption | Multi-level reconciliation |
| Using floating-point financial fields | Rounding discrepancies | Exact decimal types |
| Ignoring source delete events | Stale target data | CDC deletes or tombstones |
| Hardcoding database connections | Difficult cutover | Centralized configuration |
| Performing big-bang migration | Large failure impact | Domain-based migration waves |
| No rollback strategy | Extended production outage | Tested recovery and replay |
| Oversizing target compute | Excessive cloud costs | Workload benchmarking |
| Ignoring access policies | Data leakage | Security validation |
| Early legacy decommissioning | Loss of recovery capability | Approved stabilization period |
| Changing business logic during migration | Difficult reconciliation | Separate migration and modernization |

## 16. Which migration approach is best for each platform?

| Criteria | Redshift | Snowflake | BigQuery |
| --- | --- | --- | --- |
| Existing cloud ecosystem | AWS | Multi-cloud organizations | Google Cloud |
| Schema conversion | AWS SCT / DMS Schema Conversion | SnowConvert AI | BigQuery Migration Service |
| Bulk ingestion | S3 COPY | Stages and COPY INTO | GCS load jobs |
| CDC | DMS / external CDC | External CDC connectors | Datastream / external CDC |
| Physical design considerations | Distribution and sort optimization | Micro-partition pruning and clustering | Partitioning and clustering |
| Workload isolation | WLM / separate compute environments | Independent virtual warehouses | Slot reservations |
| Infrastructure management | Low to moderate, depending on deployment | Low | Low |
| Existing Spark integration | Strong AWS EMR integration | Snowflake Spark connector / Snowpark | Dataproc and BigQuery connectors |
| Suitable migration scenario | AWS-centric enterprise warehouse | Enterprise workload isolation and multi-cloud needs | GCP-centric large-scale analytics |

Platform selection should be based on representative workload benchmarks, security requirements, cloud ecosystem integration, total cost of ownership, operational complexity, and migration compatibility rather than data volume alone.
### Official migration documentation

| Platform | Documentation |
| --- | --- |
| Redshift | AWS SCT warehouse migration |
| Redshift | AWS DMS Redshift target |
| Snowflake | SnowConvert AI |
| Snowflake | Data loading mechanisms |
| BigQuery | BigQuery Migration Service |
| BigQuery | Google Cloud Datastream |

## 17. Interview-ready answer

If I were responsible for migrating a traditional on-premises data warehouse to Redshift, Snowflake, or BigQuery, I would adopt a phased, metadata-driven migration strategy.

First, I would assess the existing warehouse by collecting schemas, table sizes, SQL workloads, stored procedures, ETL dependencies, access policies, and business SLAs. I would classify workloads according to business criticality and identify obsolete objects that do not need to be migrated.

Next, I would use platform-specific schema and SQL conversion tools such as AWS SCT, SnowConvert AI, or BigQuery Migration Service. I would identify incompatible SQL functions, procedural logic, data types, transaction semantics, and physical design elements. Wherever possible, I would replace row-by-row procedural operations with distributed, set-based transformations.

I would generally preserve the existing logical data model during the initial migration while adapting the physical design to the target platform. Major architectural modernization would follow after functional equivalence had been established.

For historical migration, I would establish a consistent source snapshot, perform parallel extraction into compressed files, transfer the files to cloud object storage, and use native bulk-loading mechanisms. I would implement a metadata-driven, restartable migration framework with deterministic batch IDs and file manifests.

Simultaneously, I would capture incremental changes using log-based CDC or suitable batch-based alternatives. I would coordinate historical snapshots and incremental replication using source checkpoints, preserve deletes, and ensure idempotent application of updates.

For validation, I would compare schemas, partition-level row counts, record-level checksums, financial aggregates, business KPIs, and actual production query results. I would also benchmark performance, concurrency, security, data freshness, and operational costs.

Before production cutover, I would run the source and target warehouses in parallel. During the final cutover, I would pause legacy warehouse writes, drain incremental changes through the final source checkpoint, perform reconciliation, obtain stakeholder approval, and redirect consumers to the new warehouse.

Finally, I would maintain a tested rollback mechanism, conduct post-cutover hypercare, optimize cloud resources, and decommission the legacy warehouse only after business acceptance and compliance requirements had been satisfied.

The key principle is that warehouse migration is successful not when the data has been copied, but when the new platform can reliably replace the old platform without compromising data correctness, business continuity, security, or operational SLAs.

### Official references

- [AWS DMS Schema Conversion with Redshift](https://docs.aws.amazon.com/dms/latest/userguide/data-providers-redshift.html)
- [SnowConvert source capabilities and data-migration distinction](https://docs.snowflake.com/en/migrations/snowconvert-docs/general/about)
- [Datastream source-specific support](https://docs.cloud.google.com/datastream/docs/sources)
- [Redshift MERGE syntax](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html)
- [Redshift Parquet load manifests](https://docs.aws.amazon.com/redshift/latest/dg/loading-data-files-using-manifest.html)
- [BigQuery decimal and time types](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/data-types)
- [Redshift character widths in bytes](https://docs.aws.amazon.com/redshift/latest/dg/r_Character_types.html)

All figures, timelines and benchmarks are illustrative. The snippets are documentation; no cloud loading, CDC deployment, access changes or production cutover has been performed.
