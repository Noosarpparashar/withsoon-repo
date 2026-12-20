# How would you migrate from one cloud data warehouse to another?

Migrating a cloud data warehouse is not simply a process of copying tables from one platform to another. It involves migrating the entire analytical ecosystem, including data, schemas, SQL transformations, ingestion pipelines, security policies, orchestration workflows, dashboards, and business logic.

The biggest challenge is that different cloud data warehouses have fundamentally different storage architectures, execution engines, optimization techniques, and pricing models.

For example, Amazon Redshift relies on data distribution and sort keys for many physical optimizations, whereas Snowflake uses micro-partitions and BigQuery uses managed distributed storage with optional partitioning and clustering.

My primary migration objectives would be:

- Preserve data integrity and business metric correctness.
- Minimize production downtime.
- Maintain existing reporting and data freshness SLAs.
- Achieve comparable or better performance.
- Control migration and long-term operating costs.
- Maintain a reliable rollback mechanism.
- Reduce unnecessary vendor lock-in.

## 1. Overall migration architecture

Consider an enterprise migrating a 500 TB Amazon Redshift warehouse to Snowflake or BigQuery.

Migration architecture showing two alternative target platforms. Only the selected destination needs to be deployed.

[data-warehouse-diagram:warehouse-migration-overview]

I would divide the migration into the following phases.

| Phase                          | Activities                                             |
| ------------------------------ | ------------------------------------------------------ |
| 1. Discovery                   | Inventory tables, queries, dependencies and workloads  |
| 2. Assessment                  | Identify compatibility issues and migration complexity |
| 3. Target design               | Design schemas, storage, compute and security          |
| 4. Code conversion             | Convert SQL, procedures and pipelines                  |
| 5. Historical migration        | Export and load existing data                          |
| 6. Incremental synchronization | Replicate new inserts, updates and deletes             |
| 7. Validation                  | Reconcile data and business metrics                    |
| 8. Performance testing         | Compare latency, throughput and cost                   |
| 9. Parallel production         | Run both warehouses simultaneously                     |
| 10. Cutover                    | Redirect consumers to the new warehouse                |
| 11. Decommissioning            | Retire the old platform after the rollback window      |

### 1.1 Discovery and assessment

Before migrating anything, I would build a complete inventory of the existing Redshift environment.

| Category        | Information to collect                          |
| --------------- | ----------------------------------------------- |
| Tables          | Size, row counts, data types, growth rate       |
| Physical design | Distribution styles, sort keys, compression     |
| SQL             | Views, UDFs, procedures, transformation queries |
| Pipelines       | Airflow DAGs, Glue jobs, Spark jobs             |
| Workloads       | Query frequency, latency, concurrency           |
| Security        | Users, roles, grants, masking policies          |
| Dependencies    | Dashboards, APIs, applications                  |
| Costs           | Compute, storage, network, optimization         |
| Reliability     | SLAs, RPO, RTO, recovery procedures             |

For Redshift, I would analyze system views such as:

```sql
SELECT
    "schema",
    "table",
    size,
    diststyle,
    sortkey1,
    skew_rows,
    unsorted
FROM svv_table_info
ORDER BY size DESC;
```

I would also analyze query history using views such as `SYS_QUERY_HISTORY` and `SYS_QUERY_DETAIL`.

The objective is to determine which tables and workloads actually matter. There is little benefit in migrating thousands of obsolete tables or unused dashboards.

[data-warehouse-diagram:warehouse-migration-discovery]

### 1.2 Migration strategies

| Strategy       | Description                                                       | Trade-off                                               |
| -------------- | ----------------------------------------------------------------- | ------------------------------------------------------- |
| Lift and shift | Preserve the existing logical architecture                        | Faster migration but potentially inefficient            |
| Replatform     | Preserve business logic while optimizing platform-specific design | Balanced effort and performance                         |
| Refactor       | Redesign pipelines, schemas and transformations                   | Higher effort but potentially better long-term benefits |

I would generally choose **replatforming**, followed by selective refactoring after migration.

Changing the warehouse platform and redesigning every business process simultaneously makes it much harder to identify the root cause of discrepancies.

[data-warehouse-diagram:warehouse-migration-strategy]

## 2. How would you migrate Redshift to Snowflake or BigQuery?

### 2.1 Redshift to Snowflake

[data-warehouse-diagram:warehouse-migration-snowflake-path]

Snowflake documents a migration approach using Redshift `UNLOAD` to export Parquet files into S3, followed by loading those files through a Snowflake external stage.

### Step 1: Prepare the Snowflake environment

Create databases, schemas, virtual warehouses, roles and storage integrations.

```sql
CREATE DATABASE analytics;

CREATE SCHEMA analytics.sales;

CREATE WAREHOUSE migration_wh
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;

USE WAREHOUSE migration_wh;
USE DATABASE analytics;
USE SCHEMA sales;
```

I would use a dedicated migration warehouse to avoid interference with production BI or ETL workloads.

### Step 2: Export data from Redshift to S3

```sql
UNLOAD ('
    SELECT
        order_id,
        customer_id,
        order_date,
        amount
    FROM sales.fact_orders
    WHERE order_date >= ''2025-01-01''
      AND order_date < ''2025-02-01''
')
TO 's3://warehouse-migration/fact_orders/2025-01/'
IAM_ROLE 'arn:aws:iam::123456789012:role/redshift-export'
FORMAT AS PARQUET
MANIFEST
PARALLEL ON
MAXFILESIZE 512 MB;
```

For large tables, I would export data in independent chunks based on date ranges, key ranges or another stable logical boundary.

Parquet is preferable for most large analytical datasets because it preserves structured types better than CSV, supports compression and provides efficient columnar reads.

However, complex data types such as Redshift `SUPER` require explicit mapping and testing.

### Step 3: Configure the Snowflake external stage

After configuring the storage integration and AWS trust policy:

```sql
CREATE STAGE analytics.sales.migration_stage
    URL = 's3://warehouse-migration/'
    STORAGE_INTEGRATION = migration_s3_integration
    FILE_FORMAT = (TYPE = PARQUET);
```

A storage integration avoids embedding long-lived AWS credentials in SQL scripts.

### Step 4: Create target tables

```sql
CREATE TABLE analytics.sales.fact_orders (
    order_id NUMBER(19, 0),
    customer_id NUMBER(19, 0),
    order_date DATE,
    amount NUMBER(18, 2)
);
```

### Step 5: Load the data

```sql
COPY INTO analytics.sales.fact_orders
FROM @analytics.sales.migration_stage/fact_orders/2025-01/
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
PATTERN = '.*[.]parquet'
ON_ERROR = ABORT_STATEMENT;
```

The file pattern prevents accidentally attempting to load the Redshift manifest as a Parquet data file.

For large migrations, I would run multiple independent load operations while controlling warehouse utilization and source extraction pressure.

### Step 6: Validate and synchronize

After each load, record the source row count, destination row count, financial aggregates, file manifest, load status and validation status.

A durable migration control table should track each chunk independently so that failed batches can be retried without reloading the entire warehouse. Bind immutable object names and file lists to a snapshot ID, chunk range and content version. Claim chunks under a replay-safe coordinator and reconcile ambiguous load outcomes before retrying. Snowflake file-load history alone is not an indefinite deduplication contract; do not force reloads or rename previously loaded files without accounting for existing target effects.

[data-warehouse-diagram:warehouse-migration-chunks]

### 2.2 Redshift to BigQuery

[data-warehouse-diagram:warehouse-migration-bq-path]

There are two primary approaches.

### Approach A: BigQuery Migration Service

Google Cloud provides migration capabilities covering assessment, SQL translation, schema and data transfer, and validation.

The BigQuery Data Transfer Service supports migration from Amazon Redshift, including a managed workflow that uses CSV staging.

This approach is suitable when the migration requirements fit the managed service's supported capabilities.

### Approach B: Custom Parquet-based migration

For a complex enterprise migration, I would also consider a custom bulk-transfer pipeline for better control over chunking, retries, file formats, reconciliation and resource utilization.

The implementation would be:

1. Export Redshift data into S3 using `UNLOAD`.
2. Transfer Parquet files from S3 to GCS.
3. Create optimized BigQuery tables.
4. Load files using BigQuery batch load jobs.
5. Validate each migrated chunk.
6. Apply incremental changes until cutover.

Create the target table:

```sql
CREATE TABLE `enterprise-analytics.sales.fact_orders`
(
    order_id INT64,
    customer_id INT64,
    order_date DATE,
    amount NUMERIC(18, 2)
)
PARTITION BY order_date
CLUSTER BY customer_id, order_id
OPTIONS (
    require_partition_filter = TRUE
);
```

Load the exported Parquet files:

```bash
bq --location=US --job_id=migration_fact_orders_202501_v1 load \
  --source_format=PARQUET \
  --noreplace \
  enterprise-analytics:sales.fact_orders \
  'gs://warehouse-migration/fact_orders/2025-01/*.parquet'
```

The repaired bq example includes a stable job ID for this immutable chunk attempt. On an ambiguous submission, inspect that job in the same project and location rather than inventing another ID. Persist the chunk’s committed state in a durable ledger beyond job-history retention. A confirmed failed attempt needs an explicitly coordinated retry policy; changing input files under the same ID is not safe. This single load command is not a complete exactly-once migration implementation. [BigQuery job ID flag](https://docs.cloud.google.com/bigquery/docs/reference/bq-cli-reference).

For production, I would assign deterministic load job identifiers, reconcile ambiguous job outcomes, and maintain a chunk-level control ledger to prevent duplicate appends.

The GCS bucket and BigQuery dataset must have compatible locations.

### 2.3 Comparison of migration paths

| Component               | Redshift → Snowflake      | Redshift → BigQuery         |
| ----------------------- | ------------------------- | --------------------------- |
| Export                  | Redshift UNLOAD           | Redshift UNLOAD             |
| Intermediate storage    | S3                        | S3 and GCS                  |
| Preferred custom format | Parquet                   | Parquet                     |
| Target ingestion        | COPY INTO                 | Batch load jobs             |
| SQL conversion          | Snowflake migration tools | BigQuery Migration Service  |
| Compute isolation       | Virtual warehouses        | Slot reservations           |
| Incremental processing  | Staging + MERGE           | Staging + MERGE             |
| Physical optimization   | Micro-partition pruning   | Partition and block pruning |
| Cross-cloud transfer    | Depends on deployment     | AWS-to-GCP transfer         |

Deploying Snowflake in the same AWS region as Redshift and S3 may reduce cross-cloud transfer complexity and associated network charges.

### 2.4 Migrating incremental changes during historical migration

For a 500 TB warehouse, the initial migration could take several days or weeks. During that period, production systems will continue generating new records, updates and deletes.

Therefore, I would implement two independent processing paths.

[data-warehouse-diagram:warehouse-migration-dual-path]

### Where would I capture CDC?

An important consideration is that **Redshift is an analytical warehouse, not a conventional OLTP database exposing a standard transaction-log CDC interface like PostgreSQL or MySQL.**

I would not assume that Debezium can directly capture Redshift changes from a PostgreSQL-style WAL.

Instead, I would choose one of the following approaches.

| Approach                     | Suitable scenario                                     |
| ---------------------------- | ----------------------------------------------------- |
| Upstream CDC from Kafka      | Operational database changes are already captured     |
| Existing raw data lake       | Historical and incremental events are retained in S3  |
| Dual-target ETL              | Existing pipelines can write to both warehouses       |
| Change audit tables          | Warehouse transformations explicitly record mutations |
| Watermark-based extraction   | Reliable modification timestamps are available        |
| Partition replacement        | Data is updated in identifiable historical partitions |
| Periodic snapshot comparison | Reliable incremental change tracking is unavailable   |

My preferred architecture would be to consume from the same upstream CDC stream rather than making the new warehouse dependent on Redshift.

Warehouse-generated records, such as manual adjustments, derived facts, surrogate keys and historical dimension changes, must also be captured or reproduced. Upstream CDC alone may not contain all of them.

### Implementation steps

1. Establish a consistent source snapshot and its corresponding change-stream position or batch watermark.
2. Persist subsequent changes while exporting historical data.
3. Load the historical snapshot into the target.
4. Replay buffered changes in the correct sequence.
5. Deduplicate events using event IDs and source versions.
6. Apply inserts, updates and deletes through staging tables.
7. Compare source and target at a common processing watermark.
8. Continue synchronization until cutover.

For example:

| Order ID | Operation | Source version | Amount |
| -------- | --------- | -------------- | ------ |
| 1001     | INSERT    | 100            | ₹5,000 |
| 1001     | UPDATE    | 105            | ₹5,500 |
| 1001     | UPDATE    | 110            | ₹6,000 |
| 1001     | DELETE    | 115            | —      |

The destination must apply version 115 as the final state, even if version 105 arrives late.

For correctness, I would retain delete tombstones or a separate last-applied-version ledger so that replaying an older event cannot recreate a deleted record.

[data-warehouse-diagram:warehouse-migration-versions]

I would also ensure that multiple independent historical exports do not produce an inconsistent snapshot across fact and dimension tables. Depending on the source architecture, this may require exporting from an isolated snapshot-restored cluster or coordinating ETL batch boundaries.

## 3. How would you translate distribution and sort keys into partitioning or clustering strategies?

This is one of the most important aspects of cross-platform warehouse migration.

**Redshift distribution keys, Redshift sort keys, Snowflake clustering keys and BigQuery partitioning are not interchangeable concepts.**

### 3.1 Understand the underlying architecture

[data-warehouse-diagram:warehouse-migration-physical-models]

### 3.2 Physical design mapping

| Redshift feature    | Snowflake equivalent                     | BigQuery equivalent                                 |
| ------------------- | ---------------------------------------- | --------------------------------------------------- |
| DISTKEY             | No direct equivalent                     | No direct equivalent                                |
| DISTSTYLE ALL       | Optimizer-managed joins                  | Optimizer-managed broadcast joins where appropriate |
| DISTSTYLE EVEN      | Managed storage                          | Managed storage                                     |
| DISTSTYLE AUTO      | Managed physical architecture            | Managed physical architecture                       |
| Compound SORTKEY    | Natural data locality or clustering keys | Partitioning and/or clustering                      |
| Interleaved SORTKEY | Workload-based clustering strategy       | Workload-based clustering columns                   |
| Column ENCODE       | Automatic compression                    | Automatic compression                               |
| Zone maps           | Micro-partition metadata                 | Partition and block pruning                         |
| VACUUM              | No direct manual equivalent              | Managed storage maintenance                         |
| ANALYZE             | Managed optimizer metadata               | Managed optimizer metadata                          |

Snowflake and BigQuery manage storage placement internally. Neither provides a direct replacement for Redshift's user-defined hash distribution across compute slices.

### 3.3 Example: Migrating a large fact table

Assume the following Redshift table.

```sql
CREATE TABLE fact_orders (
    order_id BIGINT,
    customer_id BIGINT,
    product_id BIGINT,
    order_date DATE,
    region VARCHAR(50),
    amount DECIMAL(18, 2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
COMPOUND SORTKEY(order_date, region);
```

The rationale behind this Redshift design is:

- `DISTKEY(customer_id)` reduces redistribution when joining with a similarly distributed customer dimension.
- `SORTKEY(order_date, region)` improves date-range filtering and region-based filtering.
- Related rows are physically distributed and ordered to improve query execution.

### Snowflake target

```sql
CREATE TABLE fact_orders (
    order_id NUMBER(19, 0),
    customer_id NUMBER(19, 0),
    product_id NUMBER(19, 0),
    order_date DATE,
    region VARCHAR(50),
    amount NUMBER(18, 2)
)
CLUSTER BY (order_date, region);
```

I would not automatically include `customer_id` in the clustering key merely because it was the Redshift distribution key.

Snowflake clustering primarily improves pruning and locality. It does not guarantee that rows from two different tables are physically colocated for joins.

For smaller tables or naturally date-ordered ingestion, I would initially omit explicit clustering and evaluate query profiles before enabling it.

Automatic clustering introduces additional compute consumption, so its benefits must justify its cost.

### BigQuery target

```sql
CREATE TABLE `analytics.sales.fact_orders`
(
    order_id INT64,
    customer_id INT64,
    product_id INT64,
    order_date DATE,
    region STRING,
    amount NUMERIC(18, 2)
)
PARTITION BY order_date
CLUSTER BY region, customer_id
OPTIONS (
    require_partition_filter = TRUE
);
```

This design provides:

- Partition pruning using `order_date`.
- Block pruning using `region` and potentially `customer_id`.
- Managed data distribution.
- Protection against accidental full-table queries through mandatory partition filters.

BigQuery supports up to four clustering columns, and their ordering affects pruning efficiency.

### 3.4 How would I choose the correct partition and clustering columns?

I would use actual workload patterns rather than copying the source configuration.

Suppose the following query patterns are observed.

[data-warehouse-diagram:warehouse-migration-filter-mix]

Date filters appear in eighty-five percent of queries, region in sixty percent, customer in thirty-five percent, product in fifteen percent and order ID in five percent. Queries can use multiple filters, so these percentages are not mutually exclusive shares.

For this workload, my initial design would be:

| Platform  | Optimization                                            |
| --------- | ------------------------------------------------------- |
| Redshift  | SORTKEY(order_date, region)                             |
| Snowflake | CLUSTER BY(order_date, region) if beneficial            |
| BigQuery  | PARTITION BY order_date, CLUSTER BY region, customer_id |

However, if customer-specific queries are business-critical and region filtering has limited selectivity, I may prioritize `customer_id` over `region`.

### Decision framework

| Workload characteristic           | Recommended approach                            |
| --------------------------------- | ----------------------------------------------- |
| Frequent date-range queries       | Time-based partitioning or clustering           |
| Selective customer queries        | Customer clustering                             |
| Frequent regional reporting       | Region clustering if sufficiently selective     |
| Small dimension tables            | Usually no explicit clustering                  |
| Append-only time-series tables    | Date partitioning or natural ordering           |
| Large immutable historical tables | Optimize once and minimize reclustering         |
| Frequently updated tables         | Evaluate maintenance cost carefully             |
| Point lookups                     | Consider platform-specific search optimizations |

I would also avoid excessively granular partitions, such as daily partitions for tables containing very little data per day.

BigQuery supports combining partitioning with clustering, allowing a query to eliminate irrelevant partitions first and then unnecessary storage blocks within those partitions.

### 3.5 What happens to join optimization?

Consider two large Redshift tables:

[data-warehouse-diagram:warehouse-migration-join-placement]

Redshift can potentially perform a colocated join without redistributing both tables.

After migration, applying `CLUSTER BY customer_id` to both tables does not guarantee the same execution behavior.

I would investigate the new execution plans and consider:

- Filtering both inputs before joining.
- Preaggregating data before joining.
- Reducing unnecessary columns.
- Denormalizing frequently accessed dimension attributes.
- Creating materialized aggregates for common reporting patterns.
- Addressing skewed join keys.
- Increasing compute capacity only when necessary.

The objective is to preserve query performance, not to reproduce the old platform's physical implementation.

## 4. How would you migrate platform-specific SQL functions?

SQL conversion involves two different challenges:

**Syntactic compatibility:** Can the target platform execute the query?

**Semantic compatibility:** Does the query return the same business result?

A successfully compiled query can still produce incorrect revenue, customer counts or outstanding balances.

[data-warehouse-diagram:warehouse-migration-conversion]

### 4.1 SQL function mapping

| Operation              | Redshift                        | Snowflake                       | BigQuery                      |
| ---------------------- | ------------------------------- | ------------------------------- | ----------------------------- |
| Current date           | `CURRENT_DATE`                  | `CURRENT_DATE()`                | `CURRENT_DATE()`              |
| Current timestamp      | `GETDATE()`                     | `CURRENT_TIMESTAMP()`           | `CURRENT_TIMESTAMP()`         |
| Add days               | `DATEADD(day, 7, d)`            | `DATEADD(day, 7, d)`            | `DATE_ADD(d, INTERVAL 7 DAY)` |
| Date difference        | `DATEDIFF(day, a, b)`           | `DATEDIFF(day, a, b)`           | `DATE_DIFF(b, a, DAY)`        |
| Truncate date          | `DATE_TRUNC('month', d)`        | `DATE_TRUNC('month', d)`        | `DATE_TRUNC(d, MONTH)`        |
| Replace NULL           | `NVL(a, b)`                     | `NVL(a, b)`                     | `IFNULL(a, b)`                |
| Conditional expression | `CASE WHEN`                     | `CASE WHEN`                     | `CASE WHEN`                   |
| Conditional shorthand  | `CASE WHEN`                     | `IFF()`                         | `IF()`                        |
| String aggregation     | `LISTAGG()`                     | `LISTAGG()`                     | `STRING_AGG()`                |
| Approximate distinct   | `APPROXIMATE COUNT(DISTINCT x)` | `APPROX_COUNT_DISTINCT(x)`      | `APPROX_COUNT_DISTINCT(x)`    |
| Extract JSON scalar    | `JSON_EXTRACT_PATH_TEXT()`      | `PARSE_JSON()` with path access | `JSON_VALUE()`                |
| Safe conversion        | `TRY_CAST()`                    | `TRY_CAST()` / `TRY_TO_*()`     | `SAFE_CAST()`                 |
| Window filtering       | `QUALIFY`                       | `QUALIFY`                       | `QUALIFY`                     |

These mappings are starting points. Argument types, error behavior, return types, timezone semantics and edge cases still require validation.

Google and Snowflake both provide detailed Redshift SQL conversion references.

### 4.2 Example: Migrating a date-based revenue query

### Redshift

```sql
SELECT
    CAST(DATE_TRUNC('month', order_date) AS DATE) AS order_month,
    CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS revenue,
    COUNT(*) AS order_rows,
    COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM fact_orders
WHERE order_date >= DATE '2026-09-20'
  AND order_date < DATE '2026-12-19'
GROUP BY 1
ORDER BY 1;
```

### Snowflake

```sql
SELECT
    CAST(DATE_TRUNC('month', order_date) AS DATE) AS order_month,
    CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS revenue,
    COUNT(*) AS order_rows,
    COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM fact_orders
WHERE order_date >= DATE '2026-09-20'
  AND order_date < DATE '2026-12-19'
GROUP BY 1
ORDER BY 1;
```

### BigQuery

```sql
SELECT
    DATE_TRUNC(order_date, MONTH) AS order_month,
    CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS revenue,
    COUNT(*) AS order_rows,
    COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM `analytics.sales.fact_orders`
WHERE order_date >= DATE '2026-09-20'
  AND order_date < DATE '2026-12-19'
GROUP BY 1
ORDER BY 1;
```

The revised three queries use the identical half-open reporting interval from 2026-09-20 through, but excluding, 2026-12-19: ninety complete days. Month keys are DATE values on each engine. A missing amount produces an unknown revenue total plus an explicit missing-input count, instead of converting unknown money to zero. Financial examples assume the same complete population and one currency/legal-entity scope; adapt the grain where required. These and the earlier basic-transfer/enriched-table examples are separate illustrations, not one executable schema migration. In particular later status-based examples require a mapped status column in their own enriched fact contract. All three queries express the same intended reporting logic under these assumptions.

However, the following aspects must be verified:

- Whether `order_month` is returned as a date or timestamp.
- Session timezone versus UTC.
- Decimal precision.
- Evaluation time of current-date functions.
- Null handling.
- Whether the 90-day interval includes the intended reporting boundaries.

For reproducible financial reporting, I would prefer passing an explicit `as_of_date` parameter rather than relying on the current system date.

### 4.3 Example: Migrating JSON transformations

Suppose Redshift contains the following JSON document in a VARCHAR column.

```json
{
  "customer": {
    "id": 1001,
    "name": "Rahul"
  },
  "payment": {
    "method": "UPI",
    "amount": 1500
  }
}
```

Redshift:

```sql
SELECT
    JSON_EXTRACT_PATH_TEXT(
        payload,
        'payment',
        'method'
    ) AS payment_method
FROM events;
```

Snowflake, assuming `payload` is a VARCHAR:

```sql
SELECT
    PARSE_JSON(payload):payment.method::STRING
        AS payment_method
FROM events;
```

BigQuery:

```sql
SELECT
    JSON_VALUE(payload, '$.payment.method')
        AS payment_method
FROM `analytics.raw.events`;
```

I would explicitly test missing attributes, invalid JSON, JSON null values, SQL NULL values, nested arrays and numeric conversion.

For frequently queried attributes, I would consider extracting them into typed columns rather than parsing JSON during every analytical query.

### 4.4 Migrating data types

| Redshift     | Snowflake           | BigQuery              | Important consideration        |
| ------------ | ------------------- | --------------------- | ------------------------------ |
| SMALLINT     | NUMBER              | INT64                 | Original range constraints     |
| INTEGER      | NUMBER              | INT64                 | Integer range                  |
| BIGINT       | NUMBER(19,0)        | INT64                 | Overflow behavior              |
| DECIMAL(p,s) | NUMBER(p,s)         | NUMERIC or BIGNUMERIC | Precision and scale limits     |
| FLOAT        | FLOAT               | FLOAT64               | Approximation differences      |
| VARCHAR      | VARCHAR             | STRING                | Length constraints             |
| BOOLEAN      | BOOLEAN             | BOOL                  | Casting rules                  |
| DATE         | DATE                | DATE                  | Supported date ranges          |
| TIMESTAMP    | TIMESTAMP_NTZ       | DATETIME or TIMESTAMP | Timezone semantics             |
| TIMESTAMPTZ  | TIMESTAMP_LTZ or TZ | TIMESTAMP             | Absolute time versus offset    |
| SUPER        | VARIANT             | JSON or STRUCT/ARRAY  | Semi-structured representation |
| VARBYTE      | BINARY              | BYTES                 | Binary encoding                |

### Financial data example

Suppose a Redshift table uses:

```sql
amount DECIMAL(38, 18)
```

Mapping it directly to BigQuery `NUMERIC` would be inappropriate because standard `NUMERIC` does not support that scale.

I would evaluate `BIGNUMERIC`, which can accommodate this example, and verify overflow, multiplication and rounding behavior.

Using floating-point types for financial amounts simply to make migration easier is generally a poor design decision.

[data-warehouse-diagram:warehouse-migration-types]

### 4.5 Migrating platform-specific database objects

| Redshift object     | Snowflake migration                             | BigQuery migration                         |
| ------------------- | ----------------------------------------------- | ------------------------------------------ |
| Regular views       | Rewrite and recreate                            | Rewrite and recreate                       |
| Materialized views  | Recreate supported designs                      | Recreate supported designs                 |
| Late-binding views  | Redesign dependency handling                    | Redesign dependency handling               |
| PL/pgSQL procedures | Snowflake Scripting or other supported handlers | GoogleSQL procedures or external workflows |
| Python/Lambda UDFs  | Compatible UDFs or external services            | SQL/JavaScript UDFs or remote functions    |
| Temporary tables    | Snowflake temporary tables                      | BigQuery temporary tables                  |
| COPY commands       | Snowflake COPY INTO                             | Load jobs or ingestion APIs                |
| UNLOAD commands     | COPY INTO location                              | EXPORT DATA                                |
| IDENTITY columns    | Identity columns or sequences                   | Explicit key-generation strategy           |
| Spectrum tables     | External tables or Iceberg                      | BigLake or external tables                 |
| Workload management | Virtual warehouses                              | Reservations and assignments               |
| Row-level security  | Row access policies                             | Row access policies                        |

Stored procedures, dynamic SQL, exception handling and transaction boundaries typically require more manual work than ordinary SELECT queries.

I would move complex multi-step workflow orchestration into Airflow where practical, while retaining efficient set-based transformations inside the warehouse.

### 4.6 Automating SQL conversion

For thousands of queries, manual conversion is neither efficient nor scalable.

Tools I would evaluate include BigQuery Migration Service, Snowflake migration tooling, SQLGlot, dbt adapters and custom automated test frameworks.

For example, SQLGlot can provide a first-pass dialect translation:

```python
import sqlglot

source_sql = """
SELECT DATEADD(day, -7, CURRENT_DATE) AS start_date
"""
target_sql = sqlglot.transpile(
    source_sql,
    read="redshift",
    write="bigquery",
    pretty=True,
)[0]
print(target_sql)
```

The repaired Python snippet performs first-pass translation only. Pin and validate the chosen translator version in the migration tooling. I would treat generated SQL as a migration candidate, not production-ready code.

[data-warehouse-diagram:warehouse-migration-translation]

For planning purposes, I would classify queries by complexity.

| Complexity | Example                                 | Conversion method         |
| ---------- | --------------------------------------- | ------------------------- |
| Low        | Basic SELECT, JOIN, GROUP BY            | Automated                 |
| Medium     | Date functions, windows, JSON           | Automated with review     |
| High       | Dynamic SQL, complex MERGE              | Manual review and rewrite |
| Very high  | Procedures, UDFs, transaction workflows | Architectural redesign    |

## 5. How would you validate equivalent query behavior?

Validation is the most critical stage of the migration, especially for financial, regulatory and business-critical reporting workloads.

I would implement validation at five levels.

[data-warehouse-diagram:warehouse-migration-validation]

### 5.1 Schema validation

I would compare column names, column order where relevant, data types, precision, scale, nullability, default values, keys, constraints and access policies.

Example:

| Column           | Redshift      | BigQuery      | Status                             |
| ---------------- | ------------- | ------------- | ---------------------------------- |
| order_id         | BIGINT        | INT64         | Pass                               |
| amount           | DECIMAL(18,2) | NUMERIC(18,2) | Pass                               |
| customer_name    | VARCHAR(100)  | STRING        | Length semantics differ            |
| transaction_time | TIMESTAMP     | TIMESTAMP     | Timezone validation required       |
| metadata         | SUPER         | JSON          | Transformation validation required |

Even when schemas appear equivalent, the platforms may enforce constraints differently.

For example, primary and foreign keys in BigQuery are not enforced. Standard Snowflake tables also generally do not enforce primary and foreign key constraints.

I would implement independent uniqueness and referential integrity tests.

### 5.2 Table-level validation

The first validation would compare basic statistical properties.

```sql
SELECT COUNT(*) AS total_records,
       COUNT(DISTINCT order_id) AS unique_orders,
       COUNT(*) - COUNT(order_id) AS null_order_ids,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
       COUNT(*) - COUNT(amount) AS missing_amount_rows,
       MIN(order_date) AS min_date,
       MAX(order_date) AS max_date,
       SUM(CASE WHEN customer_id IS NULL THEN 1 ELSE 0 END) AS null_customers
FROM fact_orders
WHERE order_date >= DATE '2015-01-01'
  AND order_date < DATE '2027-01-01';
```

Example output:

| Metric         | Redshift      | Target        | Status |
| -------------- | ------------- | ------------- | ------ |
| Record count   | 500,000,000   | 500,000,000   | Pass   |
| Unique orders  | 500,000,000   | 500,000,000   | Pass   |
| Total amount   | ₹85,000 crore | ₹85,000 crore | Pass   |
| NULL customers | 1,250         | 1,250         | Pass   |
| Earliest date  | 2015-01-01    | 2015-01-01    | Pass   |
| Latest date    | 2026-12-12    | 2026-12-12    | Pass   |

The repaired reconciliation queries use an explicit date range compatible with a required BigQuery partition filter. Replace the illustrative 2015-01-01 to 2027-01-01 half-open range with boundaries covering the agreed migration population, including a separate strategy for NULL or out-of-range partition keys. Compare a frozen snapshot or identical processed watermark on both sides; a date predicate alone does not establish consistency. Missing amounts and NULL primary keys are exposed, and financial acceptance must reject them or resolve them under an approved policy.

However, matching table-level aggregates does not guarantee that individual records are correct.

Two incorrect financial adjustments could cancel each other out and produce the same total.

### 5.3 Partition-level reconciliation

For very large tables, I would validate smaller logical partitions.

```sql
SELECT order_date,
       COUNT(*) AS record_count,
       COUNT(DISTINCT order_id) AS unique_orders,
       COUNT(*) - COUNT(order_id) AS null_order_ids,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount,
       COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM fact_orders
WHERE order_date >= DATE '2015-01-01'
  AND order_date < DATE '2027-01-01'
GROUP BY order_date
ORDER BY order_date;
```

Example:

| Date       | Source records | Target records | Amount difference |
| ---------- | -------------- | -------------- | ----------------- |
| 2026-12-10 | 2,500,000      | 2,500,000      | ₹0                |
| 2026-12-11 | 2,700,000      | 2,700,000      | ₹0                |
| 2026-12-12 | 2,800,000      | 2,799,950      | ₹25,000           |

This immediately identifies December 12 as the affected partition.

Instead of comparing an entire 50 TB table again, I can investigate a much smaller range.

For particularly large daily partitions, I would further divide validation into deterministic hash buckets or primary-key ranges.

[data-warehouse-diagram:warehouse-migration-reconciliation]

### 5.4 Record-level validation using hashes

For billions of records, comparing every individual column across networks is expensive.

A scalable approach is to generate deterministic row fingerprints.

Conceptually:

```text
row_hash = SHA256(
    canonical_encode(
        order_id,
        customer_id,
        order_date,
        amount,
        status
    )
)
```

The hashing snippet is conceptual pseudocode, not a supplied canonical encoder. Freeze the ordered field list, encoding version and algorithm in the validation contract; use key/field comparisons to investigate mismatches. The important word is **canonical**.

Before generating hashes, both platforms must use identical conventions for:

| Data characteristic | Normalization                            |
| ------------------- | ---------------------------------------- |
| NULL                | Explicit null marker                     |
| Decimal             | Fixed scale                              |
| Timestamp           | UTC and agreed precision                 |
| String              | Agreed encoding and whitespace semantics |
| Date                | ISO representation                       |
| JSON                | Deterministic key ordering               |
| Binary              | Common encoding                          |
| Column boundaries   | Unambiguous length-prefixed encoding     |

Otherwise, two logically identical records could produce different hashes.

[data-warehouse-diagram:warehouse-migration-hash-contract]

I would export primary keys and normalized hashes into a common reconciliation environment, such as Spark, and perform a distributed full outer join.

```python
from pyspark.sql import functions as F

comparison = (
    source_hashes.alias("s")
    .join(
        target_hashes.alias("t"),
        F.col("s.order_id") == F.col("t.order_id"),
        "full_outer",
    )
    .select(
        F.coalesce(F.col("s.order_id"), F.col("t.order_id")).alias("order_id"),
        F.col("s.row_hash").alias("source_row_hash"),
        F.col("t.row_hash").alias("target_row_hash"),
        F.when(F.col("s.order_id").isNull(), F.lit("unexpected_target"))
        .when(F.col("t.order_id").isNull(), F.lit("missing_target"))
        .when(
            F.col("s.row_hash").isNull() | F.col("t.row_hash").isNull(),
            F.lit("invalid_hash"),
        )
        .when(
            ~F.col("s.row_hash").eqNullSafe(F.col("t.row_hash")),
            F.lit("mismatched"),
        )
        .otherwise(F.lit("match"))
        .alias("comparison_status"),
    )
)
differences = comparison.filter(F.col("comparison_status") != F.lit("match"))
```

This assumes `order_id` is unique and non-null and row hashes have already been generated with identical normalization rules. The repaired PySpark comparison explicitly flags NULL hashes, including when both hashes are NULL, rather than allowing SQL three-valued inequality to omit them. It classifies missing target records, unexpected target records, invalid hashes and mismatches; validate key uniqueness before joining.

The resulting differences can be classified as missing records, unexpected records or mismatched records.

[data-warehouse-diagram:warehouse-migration-hash-differences]

For critical tables, I would perform full key-level reconciliation. Sampling is more suitable for lower-risk datasets and preliminary validation.

### 5.5 Query-level regression testing

I would build a **golden query set** from existing production queries.

Suppose an organization has 10,000 distinct analytical queries. An illustrative initial test suite could contain:

| Query category             | Number of test queries |
| -------------------------- | ---------------------- |
| Financial reporting        | 100                    |
| Executive dashboards       | 75                     |
| Operational dashboards     | 100                    |
| ETL transformations        | 150                    |
| Customer analytics         | 75                     |
| Complex analytical queries | 100                    |
| Security and access tests  | 50                     |
| **Total**                  | **650**                |

The actual size of the regression suite should depend on business criticality, query coverage and workload complexity.

For each test, I would execute the original query against Redshift and the translated query against the destination at the same data watermark.

The comparison engine should validate:

- Result-set schema and data types.
- Row counts and duplicate multiplicity.
- Exact values for integers and financial decimals.
- Approved tolerances for floating-point values.
- Null semantics.
- Result ordering when explicitly required.
- Error behavior for invalid inputs.

SQL results without an `ORDER BY` clause have no guaranteed ordering. Therefore, the comparison should normally treat results as multisets rather than comparing rows by their original position.

[data-warehouse-diagram:warehouse-migration-regression]

### 5.6 Semantic differences to investigate

| Issue                   | Potential problem                         |
| ----------------------- | ----------------------------------------- |
| Integer division        | Different fractional or truncated results |
| Decimal arithmetic      | Different rounding and precision          |
| Timezones               | Reporting dates shift                     |
| Week boundaries         | Sunday versus Monday                      |
| NULL ordering           | Different ranking results                 |
| Case sensitivity        | Different filtering and grouping          |
| String collation        | Different comparison and sorting          |
| Implicit casting        | Different conversion behavior             |
| Approximate aggregation | Different estimates                       |
| Duplicate MERGE matches | Errors or nondeterministic updates        |
| Window function ties    | Different records selected                |
| Transaction semantics   | Different partial-failure behavior        |

### Example: NULL ordering

```sql
SELECT
    customer_id,
    amount,
    ROW_NUMBER() OVER (
        ORDER BY amount DESC
    ) AS ranking
FROM fact_orders;
```

The position of NULL values may differ between platforms.

I would explicitly define the desired behavior using a portable expression and deterministic tie-breaker.

```sql
ROW_NUMBER() OVER (
    ORDER BY
        CASE
            WHEN amount IS NULL THEN 1
            ELSE 0
        END,
        amount DESC,
        customer_id,
        order_id
)
```

This is particularly important when using window functions for deduplication, latest-record selection or SCD Type 2 processing.

### 5.7 Business metric validation

Technical validation must be followed by business validation.

For a financial data warehouse, I would validate:

| Business metric                | Acceptance criterion                     |
| ------------------------------ | ---------------------------------------- |
| Total revenue                  | Exact match at agreed decimal scale      |
| Outstanding principal          | Exact match                              |
| Total past due                 | Exact match                              |
| Interest accrued               | Exact match under agreed rounding rules  |
| Active loan accounts           | Exact match                              |
| Customer count                 | Exact match                              |
| Currency-converted balances    | Match using identical rates and rounding |
| Approximate distinct estimates | Approved statistical tolerance           |
| Historical balances            | Match at each reporting cutoff           |

If an executive dashboard shows ₹500 crore in outstanding principal on Redshift and ₹499 crore on Snowflake, the fact that all SQL statements compiled successfully is irrelevant.

The migration is not ready until that discrepancy is understood and resolved.

[data-warehouse-diagram:warehouse-migration-business-gate]

### 5.8 Validation acceptance criteria

| Validation category          | Illustrative release requirement              |
| ---------------------------- | --------------------------------------------- |
| Critical table completeness  | 100%                                          |
| Primary-key uniqueness       | No violations                                 |
| Critical financial measures  | Exact match                                   |
| Critical query regression    | 100% passed                                   |
| Noncritical query regression | 100% passed or documented exceptions approved |
| Unauthorized data access     | Zero violations                               |
| Data freshness               | Within existing SLA                           |
| Incremental synchronization  | No unresolved missing events                  |

Google Cloud also provides data warehouse migration validation tooling that can assist with systematic source-to-target comparisons.

## 6. How would you compare performance and costs before and after migration?

A warehouse migration should be justified by measurable improvements, not simply by the reputation of the new technology.

I would compare both performance and total cost of ownership.

### 6.1 Establish a Redshift performance baseline

Before migration, I would collect at least one representative business cycle of production workload history, including month-end reporting if relevant.

| Metric                 | Purpose                     |
| ---------------------- | --------------------------- |
| P50 query latency      | Typical user experience     |
| P95 query latency      | Slow-query experience       |
| P99 query latency      | Tail latency                |
| Query throughput       | Workload capacity           |
| Queue waiting time     | Resource contention         |
| ETL completion time    | Pipeline efficiency         |
| Data freshness         | SLA compliance              |
| Concurrent queries     | Scalability                 |
| Bytes scanned          | Read efficiency             |
| Spill volume           | Memory pressure             |
| Network redistribution | Distributed join efficiency |
| Failure rate           | Reliability                 |
| Monthly cost           | Economic baseline           |

Platform monitoring sources would include:

| Redshift          | Snowflake                   | BigQuery                |
| ----------------- | --------------------------- | ----------------------- |
| SYS_QUERY_HISTORY | ACCOUNT_USAGE.QUERY_HISTORY | INFORMATION_SCHEMA.JOBS |
| SYS_QUERY_DETAIL  | Query Profile               | Execution graph         |
| SVV_TABLE_INFO    | TABLE_STORAGE_METRICS       | TABLE_STORAGE views     |
| CloudWatch        | WAREHOUSE_METERING_HISTORY  | Cloud Monitoring        |
| AWS Cost Explorer | METERING_HISTORY            | Cloud Billing export    |
| WLM metrics       | QUERY_ATTRIBUTION_HISTORY   | JOBS_TIMELINE           |

Snowflake query history provides metrics for elapsed time, scanning, micro-partition pruning and spilling. BigQuery job history provides processed bytes, billed bytes and slot consumption, among other execution metrics.

### 6.2 Design a fair performance benchmark

I would run identical logical workloads against all three platforms.

| Workload              | Example                       |
| --------------------- | ----------------------------- |
| Point lookup          | Retrieve a specific customer  |
| Selective query       | Orders from one day           |
| Full historical scan  | Five-year revenue analysis    |
| Large join            | Orders joined with payments   |
| Aggregation           | Revenue by region and product |
| Window operations     | Customer transaction ranking  |
| Incremental ETL       | Process daily changes         |
| Large backfill        | Reprocess six months of data  |
| Dashboard concurrency | 100 simultaneous users        |
| Mixed workload        | ETL running alongside BI      |

For a fair comparison, I would use the same logical data, business rules, query parameters and data watermark.

I would benchmark both cold and warm execution, separately measure cached results, and test realistic production concurrency rather than running only isolated queries.

In addition, I would perform two comparisons:

**Baseline migration:** How does the target perform immediately after translation?

**Optimized migration:** How does the target perform after platform-specific tuning?

This distinguishes architectural advantages from the benefits of rewriting inefficient queries.

[data-warehouse-diagram:warehouse-migration-benchmark]

### 6.3 Example performance comparison

The following is a hypothetical benchmark illustrating how I would present results. It is not a measured comparison of the three products.

[data-warehouse-diagram:warehouse-migration-performance]

| Metric                            | Redshift | Snowflake | BigQuery |
| --------------------------------- | -------- | --------- | -------- |
| P50 latency                       | 8 sec    | 4 sec     | 3 sec    |
| P95 latency                       | 45 sec   | 22 sec    | 18 sec   |
| P99 latency                       | 120 sec  | 65 sec    | 75 sec   |
| Daily ETL duration                | 180 min  | 100 min   | 90 min   |
| Supported concurrent users at SLA | 100      | 250       | 300      |
| Data freshness lag                | 20 min   | 8 min     | 5 min    |

It is entirely possible for BigQuery to perform better for some queries while Snowflake performs better for others.

The final decision should depend on the workload distribution, required SLAs and cost of the configurations used in the benchmark.

### 6.4 Understand different pricing models

### Amazon Redshift

Depending on the deployment model, costs can include provisioned node hours, Redshift Serverless RPU usage, managed storage, concurrency scaling, snapshots, data transfers and external data scanning.

For provisioned Redshift:

**Provisioned Redshift compute cost = node count × operating hours × applicable node-hour rate.**

Where `H` is the number of operating hours.

### Snowflake

Snowflake generally separates compute and storage billing.

Compute cost depends on the credits consumed and the contracted price per credit.

**Snowflake compute cost = consumed credits × contracted price per credit.**

Additional costs may arise from automatic clustering, Snowpipe, serverless features, replication, storage and data transfer.

Standard virtual warehouse compute is billed per second, subject to a 60-second minimum when compute starts.

### BigQuery

BigQuery offers two principal query compute pricing approaches.

**On-demand pricing:**

**BigQuery on-demand query cost = billed TiB × applicable price per TiB.**

**Capacity-based pricing:**

**BigQuery capacity cost = billed slot-hours × applicable slot-hour price.**

Additional costs can include storage, streaming ingestion, replication, data transfers and other services.

These models cannot be directly compared using node counts, warehouse sizes or slot counts alone.

### 6.5 Compare monthly total cost of ownership

Assume a company operates a 500 TB analytical warehouse.

The following costs are hypothetical monthly estimates, not actual vendor quotations.

| Cost component          | Redshift    | Snowflake   | BigQuery    |
| ----------------------- | ----------- | ----------- | ----------- |
| BI compute              | $25,000     | $18,000     | $15,000     |
| ETL compute             | $20,000     | $16,000     | $14,000     |
| Storage                 | $12,000     | $11,000     | $10,000     |
| Optimization services   | $3,000      | $4,000      | $2,000      |
| Ingestion               | $2,000      | $3,000      | $3,000      |
| Network and replication | $3,000      | $2,000      | $3,000      |
| Operational overhead    | $10,000     | $6,000      | $5,000      |
| **Total monthly TCO**   | **$75,000** | **$60,000** | **$52,000** |

[data-warehouse-diagram:warehouse-migration-tco]

This comparison should also consider differences in storage compression, retention, replicas, disaster recovery capabilities, support agreements and workload isolation.

The cheapest configuration is not necessarily acceptable if it cannot meet production SLAs.

### 6.6 Include one-time migration costs

Migration costs are often underestimated.

| One-time expense             | Example cost |
| ---------------------------- | ------------ |
| Historical data extraction   | $15,000      |
| Cross-cloud data transfer    | $25,000      |
| Temporary staging storage    | $10,000      |
| Migration compute            | $20,000      |
| SQL and pipeline conversion  | $60,000      |
| Parallel warehouse operation | $45,000      |
| Testing and training         | $25,000      |
| **Total**                    | **$200,000** |

For Snowflake:

**Snowflake simple payback = $200,000 / ($75,000 − $60,000) ≈ 13.33 months.**

For BigQuery:

**BigQuery simple payback = $200,000 / ($75,000 − $52,000) ≈ 8.70 months.**

The actual migration cost for each destination would be different. I have used the same illustrative migration cost here to demonstrate the calculation.

### 6.7 Worked migration ROI example

[data-warehouse-diagram:warehouse-migration-roi]

For the BigQuery illustration, current TCO is $75,000/month, target TCO is $52,000/month and one-time migration cost is $200,000. Savings are $23,000/month or $276,000/year, simple payback is about 8.70 months, and three-year undiscounted net savings are 36 × $23,000 − $200,000 = $628,000. Cumulative cost at month m is $75,000 × m for the old platform or $200,000 + $52,000 × m for the target. The same assumptions yield $2.7 million versus $2.072 million after thirty-six months. Costs are hypothetical, constant, and exclude discounting and future growth.

### 6.8 Normalize costs by business workload

Instead of comparing only monthly bills, I would calculate unit economics.

| Metric                            | Formula                                           |
| --------------------------------- | ------------------------------------------------- |
| Cost per query                    | Analytical compute cost / successful queries      |
| Cost per dashboard refresh        | BI compute cost / dashboard refreshes             |
| Cost per TB processed             | Workload compute cost / standardized TB processed |
| Cost per million records ingested | Ingestion cost / millions of records              |
| Cost per customer                 | Total allocated cost / active customers           |
| Cost per pipeline execution       | ETL cost / successful executions                  |

For example, if the old warehouse processes 10 million monthly queries for $75,000 and the new warehouse processes 20 million monthly queries for $80,000:

- Old cost per 1,000 queries = $7.50.
- New cost per 1,000 queries = $4.00.
- Unit cost improvement = 46.7%.

Although the monthly bill increased, the warehouse became more cost-efficient per query. This comparison is meaningful only when the workload mix and quality of service are comparable.

## 7. How would you minimize vendor lock-in in the new architecture?

Vendor lock-in occurs when migrating away from a platform becomes prohibitively expensive because data, business logic, integrations and operational processes depend on proprietary services.

I would not attempt to eliminate vendor-specific features completely. That would prevent the organization from taking advantage of valuable native optimizations.

Instead, I would isolate platform-specific dependencies.

### 7.1 Adopt a storage-independent architecture

Portable reference architecture. The three warehouse engines represent alternative or optional consumers, not a requirement to operate all three.

[data-warehouse-diagram:warehouse-migration-portable-architecture]

The canonical data can remain in an open storage layer, while the warehouse becomes a serving and compute engine.

For example, historical transaction data could be stored in Apache Iceberg tables backed by Parquet files on S3 or GCS. Different analytical engines could then consume supported representations of that data.

### 7.2 Use open file and table formats

| Technology     | Purpose                            |
| -------------- | ---------------------------------- |
| Apache Parquet | Columnar analytical storage        |
| Apache Avro    | Structured event serialization     |
| Apache Iceberg | Open analytical table format       |
| Apache Arrow   | Columnar in-memory data exchange   |
| JSON           | Interoperable semi-structured data |
| Apache Kafka   | Portable event-streaming ecosystem |

Apache Iceberg is particularly useful because it provides table metadata, snapshot management, schema evolution, partition evolution and transactional table operations.

[data-warehouse-diagram:warehouse-migration-iceberg]

This can reduce the need to extract all historical data from a proprietary warehouse whenever an additional analytical engine is introduced.

However, open table formats do not completely eliminate lock-in. Catalog integrations, supported Iceberg versions, write semantics, delete-file support, cloud network costs and security models can still differ.

I would validate interoperability instead of assuming that every engine can read and write every Iceberg table configuration.

### 7.3 Use portable SQL wherever practical

Prefer widely supported SQL operations in core business transformations.

| More portable             | Potentially platform-specific        |
| ------------------------- | ------------------------------------ |
| CASE WHEN                 | IFF / DECODE                         |
| COALESCE                  | Vendor-specific null functions       |
| INNER JOIN                | Proprietary join extensions          |
| GROUP BY                  | Specialized aggregation functions    |
| Standard window functions | Vendor-specific analytical functions |
| Common table expressions  | Proprietary scripting                |
| Explicit CAST             | Vendor-specific implicit conversion  |

For example:

```sql
SELECT customer_id,
       CASE WHEN SUM(CASE WHEN status = 'COMPLETED' AND amount IS NULL
                          THEN 1 ELSE 0 END) = 0
            THEN SUM(CASE WHEN status = 'COMPLETED' THEN amount ELSE 0 END)
       END AS completed_amount,
       SUM(CASE WHEN status = 'COMPLETED' AND amount IS NULL
                THEN 1 ELSE 0 END) AS missing_completed_amount_rows,
       SUM(CASE WHEN status IS NULL THEN 1 ELSE 0 END) AS unknown_status_rows
FROM fact_orders
WHERE order_date >= DATE '2026-09-20'
  AND order_date < DATE '2026-12-19'
GROUP BY customer_id;
```

The revised portable example preserves unknown completed amounts and exposes missing status values rather than treating every missing input as zero. Resolve unknown status before certifying the result. Its explicit reporting bounds also satisfy a date-partition filter where applicable. This is generally easier to migrate than a transformation built from numerous vendor-specific functions.

### 7.4 Use dbt with platform adapters and macros

A transformation framework such as dbt can isolate SQL dialect differences.

For example, business logic can reference a reusable date function.

```sql
SELECT customer_id,
       {{ month_start('order_date') }} AS order_month,
       CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS revenue,
       COUNT(*) AS order_rows,
       COUNT(*) - COUNT(amount) AS missing_amount_rows
FROM {{ ref('fact_orders') }}
WHERE order_date >= DATE '2026-09-20'
  AND order_date < DATE '2026-12-19'
GROUP BY 1, 2
```

A simplified adapter-specific macro could be:

```jinja
{% macro month_start(column) %}

    {% if target.type == 'bigquery' %}

        DATE_TRUNC({{ column }}, MONTH)

    {% else %}

        CAST(
            DATE_TRUNC('month', {{ column }})
            AS DATE
        )

    {% endif %}

{% endmacro %}
```

Instead of modifying hundreds of transformations during the next migration, the organization can update shared macros and adapters.

For larger projects, I would use dbt's adapter-dispatch mechanism to organize platform-specific implementations more cleanly.

The repaired dbt model uses the same explicit reporting range and monetary completeness checks as the SQL comparison. The sample macro covers the three discussed dialects; validate its date-column assumption and use adapter dispatch as the project grows. The transformation models should still undergo cross-platform regression testing. dbt reduces dialect migration effort but does not guarantee identical query behavior.

[data-warehouse-diagram:warehouse-migration-dbt]

### 7.5 Keep orchestration independent

I would avoid placing every production workflow entirely inside warehouse-specific scheduling and procedural systems.

A portable orchestration architecture could use Airflow.

The DAG defines business workflow dependencies, while operators or adapters implement warehouse-specific execution.

For example:

```python
from typing import Protocol


class WarehouseAdapter(Protocol):
    def execute_sql(self, sql: str):
        ...

    def load_files(self, table: str, files: list):
        ...

    def get_query_metrics(self, query_id: str):
        ...
```

Separate implementations can encapsulate authentication, SQL execution, ingestion APIs and monitoring for each platform.

[data-warehouse-diagram:warehouse-migration-orchestration]

This is an abstraction boundary, not a reason to build a generic engine that hides every useful native feature.

### 7.6 Externalize business definitions

One of the most dangerous forms of vendor lock-in is business logic hidden inside proprietary stored procedures and dashboards.

Consider a financial metric such as:

[data-warehouse-diagram:warehouse-migration-metric]

I would maintain its definition in a version-controlled metric registry or semantic layer.

```yaml
metric:
  name: total_past_due
  description: Outstanding overdue obligations
  owner: finance_team
  grain: account_id
  formula: >
    overdue_principal
    + overdue_interest
    + applicable_fees
    - eligible_adjustments
  currency: INR
  null_handling: reject_missing_inputs
```

This YAML is an illustrative metric contract, not configuration for an installed semantic-layer product. The repaired null policy rejects missing inputs; zero is valid only when upstream rules positively establish that no obligation or adjustment exists. Define reporting cutoff, unique account scope, currency, eligibility, rounding and versioned business rules consistently before implementation. The metric definition should remain consistent even when the underlying SQL implementation changes.

This is especially valuable for financial reporting, where different teams must not independently reinterpret the same business KPI.

### 7.7 Maintain portable infrastructure and security definitions

I would manage infrastructure using version-controlled configuration and tools such as Terraform.

This includes role definitions, warehouse configurations, storage integrations, networking policies, environment configurations and monitoring.

However, Terraform does not make cloud resources automatically portable.

AWS IAM, Google Cloud IAM and Snowflake RBAC remain different security systems. I would maintain a common logical access-control model with platform-specific implementations.

| Logical role    | Intended access                          |
| --------------- | ---------------------------------------- |
| Finance analyst | Approved financial reporting tables      |
| Data engineer   | Pipeline staging and transformation      |
| Auditor         | Historical reporting and audit records   |
| Tenant analyst  | Tenant-specific rows only                |
| Administrator   | Restricted infrastructure administration |

Automated access tests should verify that each platform implements the same intended policy.

### 7.8 Maintain an exit strategy

Every enterprise warehouse architecture should have an exit plan, even if no migration is currently planned.

I would periodically verify that critical datasets can be exported, schemas can be reconstructed, business transformations can be reproduced, and retained change streams can rebuild current state.

An illustrative exit-readiness checklist:

[data-warehouse-diagram:warehouse-migration-exit-checklist]

Review these ten capabilities: open-format export; version-controlled schemas; external business definitions; replayable change streams; SQL regression tests; logical security policies; documented cross-cloud costs; tested recovery/export; an inventory of proprietary dependencies; and an evaluated alternative engine. The pasted unchecked 0/10 widget represents no actual assessment result.

### 7.9 Balance portability with native optimization

| Architecture approach             | Portability                  | Native optimization       | Complexity     |
| --------------------------------- | ---------------------------- | ------------------------- | -------------- |
| Fully proprietary warehouse       | Low                          | High                      | Initially low  |
| ANSI SQL everywhere               | High                         | Limited in some workloads | Medium         |
| Open lakehouse architecture       | High                         | Engine-dependent          | Medium to high |
| Portable core with native serving | High for core data and logic | High                      | Medium         |

My preferred design is a **portable core with a platform-optimized serving layer**.

Use open formats and portable transformations for critical data assets, while selectively adopting native warehouse features when they provide measurable business value.

[data-warehouse-diagram:warehouse-migration-portable-core]

## 8. How would you perform production cutover?

Once data migration, SQL conversion and performance testing are complete, I would run both warehouses in parallel before redirecting production consumers.

### 8.1 Parallel production runs

During parallel operation:

- Both warehouses receive equivalent input data.
- Both execute their corresponding ETL transformations.
- Dashboard and financial metrics are reconciled.
- Performance, data freshness and failure rates are compared.
- The old warehouse remains the authoritative production system until cutover approval.

For a financial warehouse, I would include a representative month-end reporting cycle where feasible.

[data-warehouse-diagram:warehouse-migration-parallel]

### 8.2 Canary-based cutover

Rather than migrating all consumers simultaneously, I would gradually redirect workloads.

[data-warehouse-diagram:warehouse-migration-canary]

At every stage, I would evaluate latency, errors, business correctness and security.

The percentages represent an illustrative rollout, not a mandatory schedule. Stateful ETL workloads and financial reporting dependencies may require domain-level migration instead of percentage-based traffic routing.

### 8.3 Final cutover sequence

1. Temporarily freeze incompatible schema changes and deployments.
2. Establish a final common processing watermark.
3. Pause or drain warehouse-writing pipelines where necessary.
4. Apply all remaining incremental changes.
5. Perform final financial and technical reconciliation.
6. Redirect write pipelines to the new warehouse.
7. Update JDBC/ODBC connections, dashboards, APIs and semantic-layer configurations.
8. Resume production processing.
9. Monitor data freshness, correctness, latency and costs.
10. Retain the old warehouse and rollback synchronization during the agreed stability period.

With correctly designed parallel synchronization, the business-facing downtime can often be reduced to the final switching window.

[data-warehouse-diagram:warehouse-migration-cutover]

## 9. How would you implement rollback?

A rollback strategy must be designed before the migration begins.

Simply retaining the old Redshift cluster is not sufficient if it stops receiving updates after cutover.

### 9.1 Rollback conditions

| Condition                        | Action                                  |
| -------------------------------- | --------------------------------------- |
| Critical financial discrepancy   | Stop cutover or roll back               |
| Unauthorized data exposure       | Immediately isolate affected access     |
| Missing critical records         | Stop affected workloads and investigate |
| Sustained SLA violation          | Investigate and potentially roll back   |
| Repeated pipeline failures       | Pause rollout                           |
| Unmanageable cost increase       | Throttle, resize or roll back           |
| Incorrect transaction processing | Roll back after state reconciliation    |

### 9.2 Keep the source synchronized

During the rollback window, I would continue maintaining the old warehouse from the same retained event streams or dual-target pipelines.

Both warehouses remain synchronized, allowing consumers to return to the original platform if necessary.

Any changes generated exclusively in the new warehouse must also be reproducible in Redshift before rollback.

Otherwise, rollback may result in data loss.

### 9.3 Rollback execution

If rollback is required, I would stop affected writes to the destination, establish a final checkpoint, replay missing changes into Redshift, validate Redshift freshness and correctness, redirect consumers back, and restore the original processing configuration.

A single authoritative write path or explicit dual-write coordination is important to avoid split-brain behavior.

[data-warehouse-diagram:warehouse-migration-rollback]

Only after the target platform has remained stable for the agreed observation period would I archive final recovery data and decommission Redshift.

[data-warehouse-diagram:warehouse-migration-retirement]

## 10. Production risks and mitigation strategies

| Risk                              | Mitigation                                          |
| --------------------------------- | --------------------------------------------------- |
| Inconsistent historical snapshots | Consistent snapshot and common watermark            |
| Missing incremental updates       | Durable CDC retention and checkpointing             |
| Duplicate data loads              | Idempotent jobs and migration ledger                |
| Incorrect SQL translation         | Golden query regression testing                     |
| Decimal precision loss            | Explicit type and rounding validation               |
| Timezone discrepancies            | Standardized timezone semantics                     |
| Poor query performance            | Workload-driven physical redesign                   |
| Unexpected compute costs          | Resource budgets and monitoring                     |
| Cross-cloud egress charges        | Transfer cost estimation and compression            |
| Security regression               | Access-policy mapping and automated tests           |
| Production disruption             | Dedicated migration compute                         |
| Failed cutover                    | Parallel operation and canary rollout               |
| Rollback data loss                | Continued source synchronization                    |
| Vendor lock-in                    | Open formats, portable transformations and adapters |

## 11. Final platform comparison

| Dimension             | Amazon Redshift                   | Snowflake                                          | BigQuery                                 |
| --------------------- | --------------------------------- | -------------------------------------------------- | ---------------------------------------- |
| Architecture          | MPP, provisioned or serverless    | Independent virtual warehouses and managed storage | Serverless distributed analytical engine |
| Distribution control  | Explicit or automatic             | Managed internally                                 | Managed internally                       |
| Physical optimization | Distribution and sort keys        | Micro-partition pruning and clustering             | Partitioning and clustering              |
| Workload isolation    | WLM and deployment-level controls | Separate virtual warehouses                        | Reservations and assignments             |
| SQL dialect           | Redshift SQL                      | Snowflake SQL                                      | GoogleSQL                                |
| Historical loading    | COPY                              | COPY INTO                                          | Batch load jobs                          |
| Compute billing       | Node hours or RPUs                | Credits                                            | Bytes billed or slot capacity            |
| Cloud integration     | AWS-centric                       | Multi-cloud deployment options                     | GCP-centric                              |
| Operational model     | Depends on deployment             | Managed                                            | Managed serverless                       |
| Portability strategy  | External storage and open formats | External storage and Iceberg                       | External storage, BigLake and Iceberg    |

I would select the destination based on representative benchmark results, ecosystem alignment, security requirements, operational complexity, business SLAs and long-term total cost of ownership.

There is no universally superior warehouse for every enterprise workload.

## 12. Interview-ready answer

If I were responsible for migrating an enterprise data warehouse from Redshift to Snowflake or BigQuery, I would approach it as a controlled replatforming project rather than a simple data-copy operation.

I would start by inventorying tables, physical design, SQL transformations, pipelines, dashboards, dependencies, security policies and existing performance metrics.

For historical migration, I would export Redshift tables into compressed Parquet files on S3 using parallel UNLOAD operations. For Snowflake, I would use external stages and COPY INTO. For BigQuery, I would transfer the files into GCS and execute parallel batch load jobs, or use the managed BigQuery migration tooling.

I would synchronize incremental changes from upstream CDC streams, existing ingestion pipelines or warehouse change audit tables. This would ensure that inserts, updates and deletes occurring during the historical migration are not lost.

I would redesign physical storage according to the target architecture. Redshift distribution keys have no direct equivalent in Snowflake or BigQuery. I would translate sort-key requirements into Snowflake clustering or BigQuery partitioning and clustering based on actual query access patterns.

For SQL migration, I would automate dialect translation wherever possible, followed by manual conversion of complex procedures, UDFs and platform-specific features.

I would validate correctness using schema comparisons, partition-level reconciliation, record-level hashes, golden query regression tests and business KPI validation. For critical financial metrics, I would require exact agreement under consistent reporting and rounding rules.

Next, I would benchmark query latency, throughput, concurrency, ETL duration, data freshness and total cost of ownership against the existing Redshift environment.

Before cutover, I would run both warehouses in parallel and gradually migrate consumers. I would maintain a synchronized Redshift environment during the rollback window.

Finally, to minimize vendor lock-in, I would maintain critical datasets in open formats such as Parquet and Apache Iceberg where appropriate, use portable SQL, isolate dialect-specific logic through adapters and macros, externalize business metrics, and maintain replayable ingestion streams.

**The key principle is to migrate the business capabilities and correctness guarantees of the existing warehouse, while redesigning its physical implementation to take advantage of the destination platform.**

### Official references

- [Snowflake migration from Redshift](https://docs.snowflake.com/en/migrations/aim-for-datawarehouses/data-migration-validation/migrate-redshift)
- [BigQuery managed Redshift migration and CSV staging](https://docs.cloud.google.com/bigquery/docs/migration/redshift)
- [BigQuery load-job identity flags](https://docs.cloud.google.com/bigquery/docs/reference/bq-cli-reference)
- [BigQuery clustering columns and order](https://docs.cloud.google.com/bigquery/docs/creating-clustered-tables)

All benchmarks and financial figures are hypothetical. The snippets are documentation and have not migrated data, changed access, submitted cloud jobs or performed a production cutover.
