# How would you design a modern data platform combining a data lake and a data warehouse?

A modern enterprise data platform should combine the **scalability, flexibility, and cost efficiency of a data lake** with the **query performance, structured data modeling, governance, and analytical capabilities of a data warehouse**.

Rather than treating the data lake and warehouse as two independent systems, I would design them as complementary components of a unified data platform.

The primary design objectives would be:

- Support structured, semi-structured, and unstructured data.
- Enable batch, streaming, and CDC-based ingestion.
- Store large volumes of historical data economically.
- Provide predictable performance for business-critical analytics.
- Support BI, reporting, machine learning, and ad hoc analytics.
- Minimize unnecessary data movement and duplication.
- Maintain consistent security, governance, and data quality.
- Scale storage and compute independently.

## 1. High-level architecture

The data lake acts as the durable foundation for storing and processing enterprise data, while the warehouse acts primarily as a high-performance analytical serving layer.

However, not every dataset needs to pass through or be physically stored in both systems.

[data-warehouse-diagram:hybrid-platform-architecture]

## 2. Technology selection

The architecture should be largely technology-independent, although the implementation can be adapted to different cloud ecosystems.

| Component         | AWS                       | Snowflake ecosystem         | Google Cloud             |
| ----------------- | ------------------------- | --------------------------- | ------------------------ |
| Object storage    | Amazon S3                 | S3, Azure Blob, GCS         | Google Cloud Storage     |
| Data warehouse    | Redshift                  | Snowflake                   | BigQuery                 |
| Open table format | Apache Iceberg            | Apache Iceberg              | Apache Iceberg           |
| Batch processing  | Glue, EMR, Spark          | Snowpark, Spark, dbt        | Dataproc, Dataflow       |
| Streaming         | Kafka, MSK, Kinesis       | Kafka, Snowpipe Streaming   | Pub/Sub, Dataflow        |
| CDC               | Debezium, AWS DMS         | Debezium, CDC connectors    | Datastream, Debezium     |
| Orchestration     | Airflow, MWAA             | Airflow, Snowflake Tasks    | Cloud Composer           |
| Data catalog      | Glue Data Catalog         | Snowflake Open Catalog      | Knowledge Catalog        |
| Governance        | Lake Formation, IAM       | RBAC, governance policies   | Knowledge Catalog, IAM   |
| External querying | Redshift Spectrum, Athena | Iceberg and external tables | BigLake, external tables |
| BI                | Tableau, Power BI         | Tableau, Power BI           | Looker, Tableau          |

All three ecosystems support architectures where analytical engines can access data in object storage without necessarily importing it into native warehouse tables. However, their write capabilities, optimization features, catalog integrations, and security enforcement differ.

For the remainder of this answer, I will use an illustrative AWS architecture consisting of:

- S3 for object storage.
- Kafka and Debezium for CDC.
- Spark on EMR for large-scale processing.
- Apache Iceberg for transactional lake tables.
- Redshift for enterprise analytics.
- Trino and Athena for querying the lake.
- Airflow for orchestration.
- Glue Data Catalog and Lake Formation for governance.

The same architectural principles apply to Snowflake and BigQuery.

## 3. What data would you store in object storage?

Object storage should act as the long-term, durable foundation of the data platform.

It is particularly suitable for datasets that are large, heterogeneous, infrequently accessed, shared across processing engines, or required for historical reprocessing.

### 3.1 Raw source data

I would store source data with minimal modification.

Examples include:

| Source              | Data stored                         |
| ------------------- | ----------------------------------- |
| PostgreSQL          | Initial snapshots and CDC events    |
| Oracle              | Transaction records and change logs |
| Kafka               | Application events                  |
| REST APIs           | Original JSON responses             |
| Application servers | Application and access logs         |
| SaaS platforms      | Extracted files and records         |
| IoT devices         | Sensor measurements                 |
| Payment systems     | Transaction events                  |

For example, a Debezium CDC event might look like:

```json
{
  "before": {
    "order_id": 101,
    "status": "PENDING"
  },
  "after": {
    "order_id": 101,
    "status": "COMPLETED"
  },
  "op": "u",
  "ts_ms": 1797177600000
}
```

The JSON is a shortened illustrative CDC envelope, not the complete Debezium payload. Keep the full original source/transaction metadata and Kafka provenance. The root ts_ms must not be treated as an authoritative source sequence or assumed to be the source commit timestamp; the appropriate source fields depend on the connector. I would preserve the complete event, including available source positions, offsets, operation types and ingestion timestamps.

This enables disaster recovery, historical backfills, CDC replay, auditing, and correction of downstream transformation errors.

### 3.2 Large historical datasets

Suppose an e-commerce company generates 2 TB of compressed data every day.

[data-warehouse-diagram:hybrid-platform-storage-growth]

Illustrative cumulative volumes, assuming constant ingestion and no deletion, additional copies, or leap years.

Keeping all this data in native warehouse tables may be unnecessary if most business reports access only recent data.

I would retain historical detailed records in object storage and selectively materialize frequently accessed datasets in the warehouse.

Older raw data could be transitioned to cheaper archival storage according to retention and recovery requirements.

However, I would not independently archive files referenced by active Iceberg snapshots into storage classes that the query engines cannot read immediately. Archival must be coordinated with table metadata and lifecycle management.

### 3.3 Unstructured and semi-structured data

Object storage is a natural choice for:

- Images, videos and audio files.
- PDF documents and contracts.
- Application logs and JSON events.
- XML files and API responses.
- Machine learning training datasets.
- Embeddings and feature datasets.
- Model checkpoints and artifacts.

For example, a lending company could store loan agreement PDFs in S3 while maintaining structured loan agreement metadata in Redshift.

```text
S3:
    loan-agreements/2026/loan_1001.pdf

Warehouse:
    loan_id
    customer_id
    document_uri
    agreement_date
    loan_amount
    document_status
```

There is no reason to store the complete PDF as binary data in a conventional analytical warehouse table.

### 3.4 Large intermediate processing datasets

Some transformations produce substantial intermediate datasets.

For example, consider a Spark pipeline processing:

- 10 TB of transaction data.
- 2 TB of customer activity.
- 5 TB of historical events.

The resulting intermediate datasets can be stored temporarily in object storage when required for reusable processing, checkpointing, or recovery.

However, temporary datasets should have explicit retention policies. Intermediate output should not accumulate indefinitely.

### 3.5 Curated transactional lake tables

A modern data lake should not contain only unmanaged Parquet or JSON files.

I would use Apache Iceberg for important structured datasets.

[data-warehouse-diagram:hybrid-platform-open-tables]

Iceberg provides capabilities such as ACID table transactions, schema evolution, partition evolution, snapshot isolation, time travel and row-level changes, subject to the capabilities of the processing engine.

This allows the lake to behave more like a database rather than simply a collection of files.

### 3.6 Recommended storage formats

| Format         | Primary usage                        |
| -------------- | ------------------------------------ |
| JSON           | Raw API responses and event payloads |
| Avro           | Schema-based event serialization     |
| CSV            | Source file ingestion                |
| Parquet        | Analytical columnar storage          |
| ORC            | Analytical columnar storage          |
| Iceberg        | Transactional analytical tables      |
| Binary objects | Documents, images, videos            |
| NumPy/Parquet  | ML training and feature datasets     |

An important distinction is that **Parquet is a file format, whereas Iceberg is a table format that manages data files and table metadata.**

For structured analytical data, my preferred default would be Iceberg tables backed by compressed Parquet files.

## 4. What data would you store in the data warehouse?

The warehouse should primarily store data that requires high-performance SQL analytics, predictable concurrency, frequent access, structured business modeling, and strict reporting SLAs.

### 4.1 Fact and dimension tables

I would store business-critical dimensional models in the warehouse.

For example, an e-commerce sales model:

Star schema: a central sales fact table with conformed dimensions.

[data-warehouse-diagram:hybrid-platform-dimensional]

Examples of enterprise warehouse tables include:

```text
fact_sales
fact_payments
fact_transactions
fact_inventory
fact_loan_installments

dim_customer
dim_product
dim_employee
dim_account
dim_date
dim_location
```

These tables support efficient joins, standardized reporting, and consistent business definitions.

### 4.2 Business-specific data marts

Different business departments have different analytical needs.

| Data mart          | Example metrics                            |
| ------------------ | ------------------------------------------ |
| Finance            | Revenue, profit, operating expenses        |
| Sales              | Sales growth, conversion rate              |
| Marketing          | CAC, campaign ROI, customer lifetime value |
| Risk               | Delinquency, default rate, exposure        |
| Operations         | Delivery SLA, processing latency           |
| Customer analytics | Retention, churn, engagement               |

I would create data marts from governed enterprise datasets instead of allowing each department to independently derive metrics from raw source records.

### 4.3 Frequently accessed aggregates

Suppose a transaction table contains 10 billion records.

The aggregate illustration assumes one approved legal entity/currency scope, one transaction-grain row per key and a fixed reporting cut. Multiple entity/currency scopes multiply the number of possible aggregate groups. Distinguish gross transaction value from approved net recognized revenue; the two SQL examples illustrate different explicitly named inputs. A dashboard displays daily revenue by country and product category.

Instead of repeatedly executing:

```sql
SELECT transaction_date, country, product_category,
       CASE WHEN COUNT(*) = COUNT(transaction_amount)
            THEN SUM(transaction_amount) END AS revenue,
       COUNT(*) - COUNT(transaction_amount) AS missing_amount_rows
FROM fact_transactions
GROUP BY transaction_date, country, product_category;
```

I could maintain a smaller aggregated table:

```text
agg_daily_revenue
--------------------------
transaction_date
country
product_category
total_revenue
transaction_count
missing_amount_rows
```

Assume the business operates in 50 countries, has 100 product categories, and stores five years of daily aggregates.

**50 countries × 100 categories × 365 days × 5 years = 9,125,000 possible daily groups.**

[data-warehouse-diagram:hybrid-platform-pre-aggregation]

This does not mean query costs will decrease by exactly 99.91%, because column sizes, execution plans, pruning, refresh overhead and pricing models also matter. Nevertheless, the reduction in processing volume can be substantial.

### 4.4 Certified financial and regulatory datasets

For banking, lending, insurance and other financial organizations, I would maintain certified datasets for:

- Outstanding loan balances.
- Financial statements.
- Accounts receivable.
- Revenue recognition.
- Regulatory reporting.
- Delinquency and risk metrics.
- Month-end financial snapshots.

These datasets require strict reconciliation, controlled corrections, versioned business rules, historical reproducibility, and formal publication procedures.

### 4.5 Hot analytical data

The warehouse could contain the most frequently queried detailed data.

For example:

| Dataset                  | Warehouse retention          | Lake retention   |
| ------------------------ | ---------------------------- | ---------------- |
| Transactions             | 12 months                    | 7 years          |
| Clickstream events       | 30 days, if needed           | 2 years          |
| Customer profiles        | Current and required history | Required history |
| Daily revenue aggregates | 7 years                      | Optional         |
| Raw application logs     | None                         | 1 year           |
| ML training data         | None or selected features    | 3 years          |

These are illustrative policies. Actual retention must be determined by access patterns, business requirements, contractual obligations and applicable regulations.

The important principle is that **business value and access patterns should determine placement, not simply data age or size.**

## 5. Where would you perform transformations?

I would adopt a hybrid ETL and ELT architecture.

There is no universal requirement to perform every transformation in Spark or every transformation in the warehouse.

The decision should depend on data volume, transformation complexity, latency requirements, cost, target consumers, and available compute engines.

### 5.1 Transformation placement strategy

| Transformation                     | Preferred execution engine          |
| ---------------------------------- | ----------------------------------- |
| Parsing raw JSON                   | Spark or Flink                      |
| CDC deduplication                  | Spark or Flink                      |
| Streaming event processing         | Flink or Spark Structured Streaming |
| Large-scale historical backfill    | Spark                               |
| Processing unstructured data       | Python or Spark                     |
| ML feature engineering             | Spark or Python                     |
| Dimensional modeling               | Spark or warehouse SQL              |
| Department-specific data marts     | Warehouse SQL and dbt               |
| Dashboard aggregations             | Warehouse SQL                       |
| Lightweight ad hoc transformations | Warehouse SQL or Trino              |

### 5.2 Transformations in the data lake

I would perform large, reusable, computationally intensive transformations in the lake.

Typical operations include:

- Data type normalization.
- Schema standardization.
- Deduplication.
- CDC merge processing.
- Large-scale joins.
- Data quality validation.
- PII tokenization.
- Event sessionization.
- Historical backfills.
- File compaction.

For example, processing billions of clickstream events to calculate user sessions is often well suited to distributed Spark processing.

The resulting session dataset can be reused by BI, recommendation systems, marketing analytics and ML applications.

### 5.3 Transformations in the warehouse

I would perform SQL-centric, business-specific transformations inside the warehouse.

Examples include:

[data-warehouse-diagram:hybrid-platform-warehouse-marts]

A dbt model might calculate monthly revenue as follows:

```sql
SELECT DATE_TRUNC('month', transaction_date) AS revenue_month,
       product_category,
       CASE WHEN COUNT(*) = COUNT(net_transaction_amount)
            THEN SUM(net_transaction_amount) END AS net_revenue,
       COUNT(*) - COUNT(net_transaction_amount) AS missing_amount_rows
FROM {{ ref('fact_transactions') }}
WHERE transaction_status = 'COMPLETED'
GROUP BY DATE_TRUNC('month', transaction_date), product_category
```

Warehouse-native transformations are particularly attractive when the necessary data is already present inside the warehouse.

Extracting warehouse tables into Spark, transforming them, and loading them back into the warehouse creates unnecessary movement unless there is a clear performance or functional benefit.

### 5.4 ETL versus ELT

[data-warehouse-diagram:hybrid-platform-etl-elt]

I would use ETL for foundational data processing and ELT for warehouse-specific analytics, while avoiding duplicate implementations of the same business logic.

### 5.5 Decision framework

| Factor                  | Prefer lake processing         | Prefer warehouse processing                          |
| ----------------------- | ------------------------------ | ---------------------------------------------------- |
| Data size               | Large raw datasets             | Curated analytical datasets                          |
| Data format             | Mixed or unstructured          | Structured                                           |
| Transformation language | Scala, Python, Spark SQL       | SQL                                                  |
| Streaming               | Continuous processing          | Supported SQL-oriented ingestion and transformations |
| Reusability             | Multiple downstream engines    | Warehouse consumers                                  |
| ML requirements         | Extensive                      | SQL-based analytics                                  |
| Workload isolation      | Dedicated processing resources | Separate analytical compute where supported          |

Spark is not automatically cheaper than a warehouse. I would benchmark representative workloads and compare total costs, including infrastructure, storage, data transfer, engineering effort and maintenance.

[data-warehouse-diagram:hybrid-platform-transform-placement]

## 6. How would you implement Bronze, Silver and Gold layers?

I would implement the Medallion Architecture to progressively improve the quality, structure and business value of data.

An important design principle is that these layers represent **logical stages of data refinement**, not necessarily three mandatory physical copies of every dataset.

[data-warehouse-diagram:hybrid-platform-medallion]

### 6.1 Bronze layer — raw data

### Purpose

The Bronze layer captures data as received from upstream systems.

It provides a reliable historical record from which downstream datasets can be reconstructed.

### Storage organization

```text
s3://enterprise-data-lake/
    bronze/
        postgres/
            orders/
            customers/
            payments/
        oracle/
            loan_accounts/
            installments/
        kafka/
            clickstream/
            application_events/
        api/
            exchange_rates/
```

For raw file-based ingestion, I would typically organize files by source and ingestion time.

```text
bronze/postgres/orders/
    ingestion_date=2026-12-13/
        hour=10/
        hour=11/
        hour=12/
```

For Iceberg-managed tables, I would allow the table format to manage the physical file organization rather than depend on manually constructed directory paths.

### Metadata columns

```text
_ingestion_timestamp
_source_system
_source_table
_source_position
_source_instance_or_generation
_kafka_cluster
_kafka_topic
_topic_generation
_kafka_partition
_kafka_offset
_operation_type
_schema_version
_pipeline_run_id
```

These metadata fields help investigate missing events, duplicate ingestion, source schema changes, pipeline failures and late-arriving records.

[data-warehouse-diagram:hybrid-platform-bronze-metadata]

### Production considerations

Bronze data should normally be append-only, encrypted, and accessible only to authorized service accounts and engineers.

However, immutability must not prevent legally required data deletion or retention enforcement.

I would also maintain a quarantine area for malformed records and incompatible schemas.

### 6.2 Silver layer — cleaned and conformed data

### Purpose

The Silver layer converts raw records into reusable, trusted enterprise datasets.

Consider the following CDC events:

| Order ID | Status    | Operation | Source sequence |
| -------- | --------- | --------- | --------------- |
| 101      | PENDING   | INSERT    | 1001            |
| 101      | COMPLETED | UPDATE    | 1002            |
| 101      | COMPLETED | UPDATE    | 1002            |
| 102      | PENDING   | INSERT    | 1003            |
| 103      | CANCELLED | UPDATE    | 1004            |

The Silver layer should eliminate duplicate events, apply source changes in the correct order, and maintain the appropriate current state or historical representation.

[data-warehouse-diagram:hybrid-platform-cdc-state]

A simplified current-state dataset would be:

| Order ID | Status    | Last sequence |
| -------- | --------- | ------------- |
| 101      | COMPLETED | 1002          |
| 102      | PENDING   | 1003          |
| 103      | CANCELLED | 1004          |

### Silver transformation responsibilities

I would perform schema enforcement, null validation, deduplication, timestamp normalization, currency normalization where appropriate, CDC upserts and deletes, reference-data enrichment, and sensitive-data protection.

### Example Iceberg table

```sql
CREATE TABLE lake.silver.orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_status STRING,
    order_amount DECIMAL(18, 2),
    order_date DATE,
    updated_at TIMESTAMP,
    source_sequence BIGINT
)
USING iceberg
PARTITIONED BY (months(order_date))
TBLPROPERTIES (
    'format-version' = '2',
    'write.target-file-size-bytes' = '536870912'
);
```

This is illustrative Spark SQL using Iceberg integration. The table/merge assumes a single source ordering domain, global non-null order keys, normalized timestamps and one approved currency scope. Multi-tenant or multi-source entities require the full scoped key and comparable version domain. The reporting SQL is not one executable shared-schema project; populate the declared facts, controls and current dimensions through validated upstream models.

I would choose the partition strategy based on query patterns, table size, and data distribution. Monthly partitioning and a 512 MiB target file size are starting points, not universal defaults.

### Implementing CDC merges

```sql
MERGE INTO lake.silver.orders AS target
USING staged_order_changes AS source
ON target.order_id = source.order_id

WHEN MATCHED
    AND source.source_sequence > target.source_sequence
    AND source.operation = 'DELETE'
THEN DELETE

WHEN MATCHED
    AND source.source_sequence > target.source_sequence
    AND source.operation IN ('INSERT', 'UPDATE')
THEN UPDATE SET
    target.customer_id = source.customer_id,
    target.order_date = source.order_date,
    target.order_status = source.order_status,
    target.order_amount = source.order_amount,
    target.updated_at = source.updated_at,
    target.source_sequence = source.source_sequence

WHEN NOT MATCHED
    AND source.operation IN ('INSERT', 'UPDATE')
THEN INSERT (
    order_id,
    customer_id,
    order_status,
    order_amount,
    order_date,
    updated_at,
    source_sequence
)
VALUES (
    source.order_id,
    source.customer_id,
    source.order_status,
    source.order_amount,
    source.order_date,
    source.updated_at,
    source.source_sequence
);
```

The revised update preserves customer_id and order_date changes as well as status, amount, timestamp and sequence. Before executing MERGE, require one deterministic incoming full row per key, non-null comparable target/source sequences, valid operations and consistent payloads for equal versions. This SQL includes physical deletes; it is not independently replay-safe after deletion unless the following durable per-key version/tombstone mechanism participates in validation and commit.

A critical production consideration is that physically deleting a record also removes its last applied sequence number. An older event arriving afterward could incorrectly recreate that record.

To prevent this, I would maintain soft-delete tombstones or a separate durable per-key CDC watermark until late-event and replay guarantees allow safe cleanup.

Also, source sequence numbers must be comparable within the relevant source ordering domain. An arbitrary ingestion timestamp is not necessarily a reliable CDC ordering mechanism.

### Data quality checks

| Check                  | Example                                             |
| ---------------------- | --------------------------------------------------- |
| Primary key uniqueness | Order ID must be unique                             |
| Completeness           | Customer ID must not be null                        |
| Validity               | Status must belong to an accepted set               |
| Referential integrity  | Customer must exist or be handled as late-arriving  |
| Consistency            | Currency code must be valid                         |
| Freshness              | Data must be updated within 15 minutes              |
| Reconciliation         | Financial totals must match trusted source controls |

Invalid records should be quarantined or cause publication to fail, depending on the severity and business impact.

### 6.3 Gold layer — business-ready data

### Purpose

The Gold layer exposes business-specific datasets suitable for consumption by BI tools, analysts, operational applications and ML systems.

Gold does not necessarily have to exist entirely in object storage.

I would divide it into two categories.

**Lake Gold**

- Shared enterprise datasets
- ML training datasets
- Historical analytical tables
- Reusable feature tables
- Large cross-engine data products

**Warehouse Gold**

- Dimensional models
- Financial reporting
- BI data marts
- Certified KPIs
- Frequently used aggregates

The placement decision should be made independently for each data product.

For example:

[data-warehouse-diagram:hybrid-platform-gold-placement]

There is no need to create an identical Gold fact table in both systems unless both require physical access and the duplication is justified.

### 6.4 Layer comparison

| Property       | Bronze                  | Silver                        | Gold                                     |
| -------------- | ----------------------- | ----------------------------- | ---------------------------------------- |
| Data quality   | Raw                     | Validated                     | Business-certified                       |
| Schema         | Source-oriented         | Standardized                  | Business-oriented                        |
| Writes         | Mostly append           | Append, merge, delete         | Incremental, merge, aggregate            |
| Consumers      | Data engineers          | Engineers, analysts, ML       | BI and business users                    |
| Transformation | Minimal                 | Technical and foundational    | Business logic                           |
| Retention      | Replay and audit driven | Business and historical needs | Reporting requirements                   |
| Storage        | Object storage          | Lakehouse or warehouse        | Lakehouse, warehouse or both selectively |

## 7. How would you avoid unnecessary data duplication?

This is one of the most important architectural considerations.

A poorly designed hybrid platform can become more expensive than either a standalone warehouse or lakehouse because every processing stage creates another physical copy.

### 7.1 Establish a canonical source for each dataset

Every governed dataset should have one authoritative owner and one designated analytical source of truth.

For example:

| Dataset                     | Authoritative analytical location |
| --------------------------- | --------------------------------- |
| Raw order CDC history       | Bronze lake                       |
| Conformed order entity      | Silver Iceberg table              |
| Customer ML features        | Gold lake                         |
| Certified financial revenue | Warehouse Gold                    |
| Daily dashboard aggregate   | Warehouse Gold                    |

A physical serving replica must have clearly defined lineage and should not become an independently maintained authoritative dataset.

Operational source databases may still be the ultimate system of record for source transactions.

### 7.2 Use external tables and open table formats

Rather than importing all lake data into the warehouse, I would use external querying where performance and feature compatibility are acceptable.

[data-warehouse-diagram:hybrid-platform-shared-reading]

This pattern allows multiple compatible engines to access the same physical data without copying it into each engine's native storage.

### Redshift example

```sql
CREATE EXTERNAL SCHEMA lake_silver
FROM DATA CATALOG
DATABASE 'silver'
IAM_ROLE default;
```

The external schema can expose supported tables registered in the Glue Data Catalog.

A Redshift query could join native warehouse data with external lake data:

```sql
SELECT COALESCE(c.customer_segment, 'UNKNOWN') AS customer_segment,
       CASE WHEN COUNT(*) = COUNT(o.order_amount)
            THEN SUM(o.order_amount) END AS total_revenue,
       COUNT(*) - COUNT(o.order_amount) AS missing_amount_rows,
       SUM(CASE WHEN c.customer_id IS NULL OR c.customer_segment IS NULL THEN 1 ELSE 0 END)
           AS unknown_attribution_rows
FROM lake_silver.orders o
LEFT JOIN warehouse.dim_customer c ON o.customer_id = c.customer_id
WHERE o.order_status = 'COMPLETED'
GROUP BY COALESCE(c.customer_segment, 'UNKNOWN');
```

The repaired external query uses completed orders, retains unmatched customer attribution and exposes missing monetary values. dim_customer must have one approved current row per global customer key; as-was reporting needs stored historical keys or validated temporal joins instead. Apply real warehouse/cross-engine policies and validate one currency scope before interpreting the result. Redshift supports querying Iceberg tables registered through compatible Data Catalog integrations.

### Snowflake example

Snowflake can access Iceberg tables stored in external cloud storage through compatible catalog integrations and storage configurations.

### BigQuery example

BigQuery supports external and Iceberg lakehouse tables, allowing supported processing engines to share data stored in Cloud Storage.

### Trade-offs

External querying introduces considerations including metadata availability, file sizing, object-storage access latency, supported data types, cross-engine compatibility, and potentially different query optimization and concurrency characteristics.

Therefore, zero-copy access should be benchmarked rather than treated as inherently superior.

### 7.3 Selectively materialize high-value datasets

I would physically load or materialize data in the warehouse only when justified by measurable benefits.

Typical reasons include:

- A dashboard requires sub-second or low-second response times.
- Hundreds of concurrent users query the same dataset.
- External query performance is unpredictable.
- Native warehouse features are required.
- Repeated lake scans cost more than maintaining a serving copy.
- Financial reporting requires a stable, certified publication.

Consider a 100 TB Iceberg transaction table with ten years of history.

A selective serving strategy could be:

[data-warehouse-diagram:hybrid-platform-materialization]

The warehouse contains recent detailed records and compact historical aggregates. Rare historical investigations can access the original lake table.

This balances cost efficiency and business performance.

### 7.4 Use incremental synchronization

Avoid this pattern:

[data-warehouse-diagram:hybrid-platform-full-copy]

Prefer:

[data-warehouse-diagram:hybrid-platform-incremental-sync]

The incremental process should support inserts, updates, deletes, late-arriving data, retry safety, and failure recovery.

When consuming Iceberg changes, I would use a compatible changelog mechanism or an explicit change-event dataset. A basic incremental append scan must not be assumed to capture all updates and deletes.

### 7.5 Use views where physical storage is unnecessary

Suppose three departments require different subsets of the same customer dataset.

Instead of creating:

```text
finance_customer_copy
marketing_customer_copy
operations_customer_copy
```

I could expose:

```text
finance_customer_view
marketing_customer_view
operations_customer_view
```

Views can provide department-specific columns, filtering and governed access without maintaining redundant full copies.

Materialized views should be introduced only when their performance benefits justify their storage and refresh costs.

[data-warehouse-diagram:hybrid-platform-views]

### 7.6 Avoid duplicated business logic

Duplication is not limited to physical data.

Consider three independent definitions of revenue:

[data-warehouse-diagram:hybrid-platform-metric-drift]

All three calculations could produce different results.

I would define a central metric contract:

```yaml
metric: net_revenue
owner: finance
version: 1.0

grain:
  - transaction_date
  - legal_entity
  - currency

definition: >
  Gross recognized revenue
  minus approved discounts
  minus recognized refunds.

exclusions:
  - cancelled_transactions
  - test_transactions
```

This definition should be implemented through shared transformation models or a governed semantic layer.

The goal is **one authoritative business definition, multiple authorized consumers**.

### 7.7 Quantifying duplication savings

Consider the following illustrative platform.

[data-warehouse-diagram:hybrid-platform-storage-cost]

The pasted cost estimates are consistent with inferred hypothetical unit rates of $23 per decimal TB/month for lake storage and $50 for warehouse storage. For a 500 TB reference dataset, the full-copy baseline has 1,500 TB in the lake plus 500 TB in the warehouse: $59,500/month. The optimized scenario has Bronze 200 TB, Silver 300 TB, lake Gold 50 TB and warehouse serving 50 TB: $15,150/month. Monthly savings are $44,350 (about 74.5 percent), annual savings $532,200, and total physical volume falls from 2,000 to 600 TB (70 percent). These ratios are scenario assumptions, not a universal medallion compression guarantee or current vendor prices. Compute, requests, egress, backups and maintenance are excluded.

The optimized design does not need to eliminate every copy. It eliminates copies that do not provide sufficient business value.

Necessary replicas for disaster recovery, security isolation, regulatory compliance and high-performance serving are legitimate architectural decisions.

## 8. How would you maintain consistent governance across both systems?

Governance becomes significantly more complicated when data is accessible through multiple storage systems, compute engines and consumption tools.

For example, masking a customer's email address in Redshift provides little protection if the same user can directly read the unmasked Iceberg Parquet files from S3.

Therefore, governance must cover the entire data access path rather than individual platforms in isolation.

### 8.1 Establish a unified governance architecture

[data-warehouse-diagram:hybrid-platform-governance]

Central policy definitions must be enforced at every supported access path; a shared catalog is not itself proof of uniform authorization.

I would separate governance into two components:

**Control plane:** Defines ownership, classifications, access policies, retention, business definitions and compliance requirements.

**Data plane:** Enforces these policies when users, applications or processing engines read and write data.

### 8.2 Centralized data catalog

Every important dataset should be registered in a searchable catalog.

The catalog should maintain:

| Metadata           | Example                            |
| ------------------ | ---------------------------------- |
| Dataset name       | silver.orders                      |
| Description        | Validated enterprise order records |
| Data owner         | Sales data domain                  |
| Technical owner    | Data engineering team              |
| Storage location   | S3 Iceberg table                   |
| Primary key        | order_id                           |
| Classification     | Confidential                       |
| Freshness SLA      | 15 minutes                         |
| Retention          | 7 years, subject to policy         |
| Schema version     | Version 5                          |
| Upstream lineage   | PostgreSQL orders                  |
| Downstream lineage | Finance and sales marts            |
| Quality status     | Passed                             |
| Last updated       | Publication timestamp              |

I would distinguish between a technical table catalog and an enterprise governance catalog.

An Iceberg catalog manages table identifiers and metadata references. An enterprise governance catalog manages broader discovery, business semantics, ownership, classifications and lineage.

They can be integrated, but they are not necessarily the same system.

[data-warehouse-diagram:hybrid-platform-catalog]

### 8.3 Centralized identity management

Users should authenticate using the enterprise identity provider.

For example:

[data-warehouse-diagram:hybrid-platform-identity]

I would use role-based access control (RBAC) and, where appropriate, attribute-based access control (ABAC).

| Role              | Bronze                | Silver             | Gold               |
| ----------------- | --------------------- | ------------------ | ------------------ |
| Data engineer     | Authorized read/write | Read/write         | Controlled write   |
| Finance analyst   | No access             | Restricted         | Finance read       |
| Marketing analyst | No access             | Restricted         | Marketing read     |
| Data scientist    | Normally restricted   | Approved datasets  | Approved datasets  |
| Auditor           | Approved read-only    | Approved read-only | Approved read-only |

Pipeline service accounts should have separate identities with narrowly scoped permissions.

I would avoid shared credentials and broad administrator permissions for production applications.

### 8.4 Consistent row-level and column-level security

Consider a multi-tenant lending platform.

```text
customer_id
tenant_id
customer_name
email
tax_identifier
loan_amount
outstanding_balance
```

The security requirements might include:

- Tenant A must never access Tenant B's records.
- Marketing users cannot access tax identifiers.
- Finance analysts can access balances but not necessarily customer PII.
- Auditors receive approved read-only access.
- Engineers access sensitive raw data only when authorized.

These rules must be enforced consistently in the lake and warehouse.

| Security requirement | Lake implementation                    | Warehouse implementation        |
| -------------------- | -------------------------------------- | ------------------------------- |
| Tenant isolation     | Governed row filters                   | Row-level security              |
| PII restrictions     | Column policies or restricted datasets | Masking policies                |
| Dataset permissions  | Catalog and storage authorization      | Grants and roles                |
| Encryption           | KMS and object-storage controls        | Warehouse encryption            |
| Audit                | Storage and query-engine logs          | Warehouse query and access logs |

On AWS, Lake Formation supports fine-grained permissions across integrated analytics services, including Redshift Spectrum, Athena, Glue and EMR. Redshift-native warehouse tables still require appropriate warehouse-side controls.

Snowflake can apply warehouse-native access policies to supported native and Iceberg table workflows. BigQuery and Google Cloud's Knowledge Catalog support governed lakehouse access across supported integrations.

### Prevent direct storage access bypass

This is critical.

If Lake Formation, a warehouse, or Trino enforces column restrictions but users have unrestricted S3 object read permissions, they may bypass the governed query interface.

I would restrict direct access to underlying storage, use authorized service identities, enforce bucket and KMS policies, and test every supported engine for security-policy compliance.

A central catalog alone does not automatically guarantee identical authorization behavior across every processing engine.

[data-warehouse-diagram:hybrid-platform-access-policies]

### 8.5 Data classification and PII protection

I would establish organization-wide data classifications.

| Classification | Example                                             |
| -------------- | --------------------------------------------------- |
| Public         | Public product catalog                              |
| Internal       | Operational performance metrics                     |
| Confidential   | Sales and financial data                            |
| Restricted     | Tax identifiers, payment information, sensitive PII |

Sensitive information could be protected through encryption, masking, tokenization, pseudonymization, restricted data products, and column-level permissions.

For example:

| Field          | Original value        | Restricted consumer view  |
| -------------- | --------------------- | ------------------------- |
| Customer email | customer\@example.com | c\*\*\*\*\*\*@example.com |
| Tax identifier | ABCDE1234F            | XXXXX1234X                |
| Customer ID    | 10001                 | tok_a72b91                |
| Loan amount    | ₹5,00,000             | ₹5,00,000                 |

When analysts need to join customers across systems without accessing original identifiers, I would use governed, consistent tokenization.

Simply hashing a predictable identifier without appropriate safeguards may not provide sufficient privacy protection.

### 8.6 End-to-end data lineage

I would capture both technical lineage and business lineage.

[data-warehouse-diagram:hybrid-platform-lineage]

If an upstream order amount column changes from integer to decimal, lineage should help identify affected pipelines, tables, metrics, dashboards and ML datasets.

Useful tools include OpenLineage, DataHub, OpenMetadata, Collibra, and platform-native lineage capabilities.

For critical financial metrics, I would additionally capture column-level lineage and transformation versions.

### 8.7 Centralized data quality framework

The platform should use consistent quality definitions across the lake and warehouse.

For example:

```yaml
dataset: silver.orders

checks:
  - name: unique_order_id
    type: uniqueness
    column: order_id
    severity: critical

  - name: valid_order_status
    type: accepted_values
    column: order_status
    values:
      - PENDING
      - COMPLETED
      - CANCELLED
    severity: critical

  - name: customer_id_completeness
    type: not_null
    column: customer_id
    severity: critical

  - name: data_freshness
    type: freshness
    maximum_delay_minutes: 15
    severity: critical
```

The YAML is an illustrative platform contract, not configuration automatically enforced by a named testing tool. Implement its rules and severity through real checks and release gates. I would implement quality checks at each publication boundary.

| Boundary          | Validation                             |
| ----------------- | -------------------------------------- |
| Source to Bronze  | Ingestion completeness, schema checks  |
| Bronze to Silver  | Deduplication, types, mandatory fields |
| Silver to Gold    | Business rules, reconciliation         |
| Lake to warehouse | Counts, totals, versions, deletes      |
| Gold to BI        | KPI consistency and freshness          |

Tools such as Great Expectations, Deequ, Soda and dbt tests can support different parts of this framework.

Critical checks should block publication. Noncritical checks can generate warnings or quarantine affected records, according to defined policies.

[data-warehouse-diagram:hybrid-platform-quality]

### 8.8 Consistent retention and deletion policies

Suppose a customer deletion request must be honored.

Deleting only the warehouse customer record is insufficient.

The platform must identify affected data across:

- Bronze and Silver datasets.
- Gold lake datasets.
- Warehouse tables and materialized views.
- Historical snapshots.
- ML feature stores.
- Exported files and downstream systems.
- Backups, subject to applicable retention and legal requirements.

I would implement a centralized deletion workflow with lineage-based impact analysis, verifiable execution and audit tracking.

Iceberg snapshot expiration and orphan-file cleanup must be configured carefully so obsolete files are removed when permitted without compromising required recovery history.

[data-warehouse-diagram:hybrid-platform-deletion]

### 8.9 Centralized auditing and compliance

I would collect audit events from the storage layer, processing engines, catalog, warehouse and BI systems.

An audit record might contain:

```text
event_timestamp
user_identity
role
dataset_name
operation
query_id
processing_engine
source_ip
access_decision
execution_status
```

These logs could be centralized into a security monitoring platform such as Splunk.

This enables detection of unusual access patterns, unauthorized access attempts, bulk exports, policy violations and privilege changes.

[data-warehouse-diagram:hybrid-platform-audit]

## 9. End-to-end implementation example

Consider an enterprise lending platform processing loan accounts, customers, payments, installment schedules, and financial reporting.

Assume the following illustrative requirements.

| Requirement                     | Target                     |
| ------------------------------- | -------------------------- |
| Daily ingestion                 | 2 TB                       |
| Peak CDC throughput             | 50,000 events/second       |
| Operational reporting freshness | 5 minutes                  |
| Financial reporting freshness   | 15 minutes                 |
| Critical dashboard P95 latency  | Under 3 seconds            |
| Concurrent BI users             | 500                        |
| Historical retention            | 7 years, subject to policy |

### 9.1 Complete data flow

[data-warehouse-diagram:hybrid-platform-enterprise]

### 9.2 Data ingestion

Debezium captures database changes and publishes them to Kafka.

Consumers persist raw events in Bronze, together with source positions and Kafka metadata.

For streaming ingestion, I would configure durable checkpoints, appropriate Kafka retention, retries, dead-letter handling and lag monitoring.

Periodic reconciliation against source systems would detect changes that ingestion monitoring alone may miss.

### 9.3 Silver processing

Spark processes incremental CDC events and maintains Iceberg tables for:

```text
silver.customers
silver.loan_accounts
silver.loan_installments
silver.payments
silver.account_transactions
```

Each table has explicit schema, key, source ordering, data quality and ownership definitions.

The CDC processing framework should be idempotent and reusable across source tables.

### 9.4 Gold processing

Risk-related ML datasets remain in object storage:

```text
gold.customer_risk_features
gold.repayment_behavior
gold.historical_default_training_data
```

Financial and operational models are materialized in Redshift:

```text
warehouse.fact_loan_balance
warehouse.fact_payment
warehouse.dim_customer
warehouse.dim_loan_product

warehouse.mart_delinquency
warehouse.mart_financial_revenue
warehouse.mart_portfolio_exposure
```

This prevents ML training workloads from competing directly with critical financial dashboard compute.

### 9.5 Warehouse synchronization

For Redshift, I could use a staging-based incremental load:

1. Read the required committed lake snapshot or changelog range.
2. Write a bounded set of incremental records to S3 staging.
3. Load the records using Redshift `COPY`.
4. Deduplicate and validate staging data.
5. Execute transactional merges and deletes.
6. Record the source snapshot or change range.
7. Validate reconciliation before publishing the batch.
8. Advance the orchestration checkpoint safely.

The warehouse should not advance its source watermark when a load or publication fails.

## 10. How would you maintain consistency between the lake and warehouse?

A distributed data platform does not automatically provide one global ACID transaction spanning Kafka, Iceberg and the warehouse.

I would design for **controlled eventual consistency with explicit publication boundaries**.

### 10.1 Versioned publication

Suppose the Silver Iceberg table has committed a new snapshot.

```text
Dataset: silver.orders
Snapshot ID: 1098765
Batch ID: orders_20261213_1000
Processing status: SUCCESS
```

The warehouse loading process records:

```text
Target: warehouse.fact_sales
Source snapshot: 1098765
Batch ID: orders_20261213_1000
Publication status: PUBLISHED
```

This allows consumers and operators to determine exactly which source version a warehouse dataset represents.

Bind each opaque snapshot ID to its table/catalog identity, input boundary, model/contract version and release ID. The one-table example must become an approved vector of compatible source versions when a warehouse fact depends on several tables. A snapshot ID identifies a version; it should not be treated as a monotonically increasing CDC sequence number.

[data-warehouse-diagram:hybrid-platform-publication]

### 10.2 Idempotent processing

Every batch should have a deterministic identifier and a reproducible input range.

A control table might look like:

| Batch ID  | Source snapshot | Target     | Status  |
| --------- | --------------- | ---------- | ------- |
| batch_001 | 1098765         | fact_sales | SUCCESS |
| batch_002 | 1098766         | fact_sales | FAILED  |
| batch_003 | 1098767         | fact_sales | PENDING |

In an ordered pipeline, the failed batch would be recovered before publishing dependent changes unless the later batch explicitly includes and reconciles the failed range.

Warehouse mutations and their corresponding load-control records should be committed atomically where possible.

If the warehouse commit succeeds but Airflow fails before recording task success, a retry should detect that the batch was already committed rather than blindly append duplicate records.

### 10.3 Cross-system reconciliation

Record counts alone are insufficient.

I would compare record counts, primary key uniqueness, financial totals, inserts and deletes, business status distributions, source versions, and partition-level checksums where practical.

Example:

| Validation        | Silver     | Warehouse  | Status |
| ----------------- | ---------- | ---------- | ------ |
| Record count      | 10,000,000 | 10,000,000 | PASS   |
| Total loan amount | ₹500 Cr    | ₹500 Cr    | PASS   |
| Total outstanding | ₹320 Cr    | ₹319 Cr    | FAIL   |
| Duplicate IDs     | 0          | 0          | PASS   |

The comparison must use equivalent business definitions, matching record scope, and the same source publication point.

Despite matching counts, the financial discrepancy should block certification of the affected dataset.

[data-warehouse-diagram:hybrid-platform-reconciliation]

### 10.4 Freshness tracking

Freshness must be monitored at every stage.

[data-warehouse-diagram:hybrid-platform-latency]

The sequential budget is fifteen seconds source-to-Kafka, thirty seconds Kafka-to-Bronze, ninety seconds Bronze-to-Silver, ninety seconds Silver-to-warehouse and forty-five seconds BI-cache refresh: 270 seconds total, leaving thirty seconds of a five-minute SLA. These budgets are not measured percentile latencies.

5-minute target. These are sequential design-budget allocations, not measured production percentile latencies.

I would measure actual end-to-end freshness using source commit timestamps or equivalent source progress markers, rather than assuming that a recently completed pipeline necessarily contains the latest data.

## 11. Production considerations

### 11.1 Small-file management

Streaming ingestion can generate thousands of small files in object storage.

For example:

[data-warehouse-diagram:hybrid-platform-compaction]

The number of files decreases by 99.8% in this simplified example.

Compaction can reduce file-open overhead, metadata processing, object-storage requests and query planning costs.

However, compaction itself consumes compute resources and must be scheduled intelligently.

For Iceberg, I would maintain scheduled or threshold-based jobs for data-file compaction, snapshot expiration, manifest rewriting and orphan-file cleanup. These operations are supported by Iceberg maintenance tooling.

Orphan-file cleanup must use safe retention thresholds to avoid deleting files belonging to active or incomplete writes.

### 11.2 Workload isolation

I would separate compute resources according to workload characteristics.

| Workload             | Compute strategy                                |
| -------------------- | ----------------------------------------------- |
| Streaming CDC        | Dedicated continuous processing                 |
| Batch ETL            | Autoscaling Spark resources                     |
| Historical backfills | Isolated, lower-priority compute                |
| BI dashboards        | Dedicated warehouse capacity or workload queues |
| Data science         | Separate Spark or ML resources                  |
| Ad hoc analytics     | Trino, Athena or isolated warehouse resources   |
| Maintenance          | Scheduled or isolated maintenance jobs          |

A 100 TB historical backfill should not cause a production dashboard to miss its three-second query SLA.

[data-warehouse-diagram:hybrid-platform-workload-isolation]

### 11.3 Disaster recovery

For the data lake, I would protect both data files and the metadata required to reconstruct table state.

For the warehouse, I would use platform-supported backups, snapshots, replication and recovery mechanisms.

Illustrative recovery objectives:

| Component                       | RPO        | RTO      |
| ------------------------------- | ---------- | -------- |
| Raw ingestion                   | 5 minutes  | 1 hour   |
| Silver tables                   | 15 minutes | 2 hours  |
| Critical warehouse marts        | 15 minutes | 1 hour   |
| Noncritical historical datasets | 24 hours   | 24 hours |

RPO defines acceptable data loss, while RTO defines acceptable recovery duration.

Object-storage durability alone does not protect against accidental deletion, incorrect transformations, credential compromise or catalog corruption.

I would regularly test recovery rather than merely confirm that backups exist.

[data-warehouse-diagram:hybrid-platform-recovery]

### 11.4 Schema evolution

Changes should propagate through controlled data contracts.

| Schema change            | Recommended handling                       |
| ------------------------ | ------------------------------------------ |
| New nullable column      | Automatically accept where compatible      |
| New mandatory column     | Validate defaults and compatibility        |
| Compatible type widening | Controlled evolution                       |
| Column rename            | Explicit migration and consumer assessment |
| Column deletion          | Deprecation process                        |
| Incompatible type change | Quarantine or fail publication             |

Iceberg supports schema evolution, but downstream warehouse schemas, views, BI models and application contracts must also be considered.

A successful Iceberg schema update does not imply that every downstream consumer is compatible.

[data-warehouse-diagram:hybrid-platform-schema]

### 11.5 Monitoring and observability

I would build a centralized operational dashboard covering the entire platform.

[data-warehouse-diagram:hybrid-platform-monitoring]

Illustrative metrics: 2.1 TB/day ingestion against a 2 TB target; twelve-second CDC lag against sixty seconds; Silver freshness 2.3 minutes and Gold 4.1 minutes against five minutes; BI P95 2.4 seconds against three seconds; quality pass rate 99.8 percent against 99.9 percent; 730 TB lake storage and 45 TB warehouse storage. Ingestion, Silver, synchronization and dashboard availability are shown as healthy, while data quality is below target and requires investigation. A high overall pass rate does not excuse a failed critical release gate.

Important metrics would include ingestion throughput, Kafka lag, end-to-end freshness, processing duration, data quality failures, Iceberg file counts, warehouse queue time, query latency, compute utilization, storage growth and cost per data product.

I would establish alert thresholds based on business impact rather than generating alerts for every minor infrastructure fluctuation.

## 12. Traditional lake + warehouse versus modern lakehouse + warehouse

There are three major architectural approaches.

[data-warehouse-diagram:hybrid-platform-architecture-options]

| Factor                 | Traditional hybrid           | Pure lakehouse      | Modern hybrid                     |
| ---------------------- | ---------------------------- | ------------------- | --------------------------------- |
| Data duplication       | Often high                   | Relatively low      | Selective                         |
| Storage flexibility    | High                         | High                | High                              |
| BI concurrency         | Warehouse-oriented           | Engine-dependent    | Strong with appropriate sizing    |
| ML integration         | Good                         | Strong              | Strong                            |
| Vendor lock-in         | Moderate to high             | Potentially lower   | Moderate                          |
| Operational complexity | Moderate                     | Engine-dependent    | Higher                            |
| Workload flexibility   | Good                         | High                | High                              |
| Governance             | Fragmented unless integrated | Potentially unified | Requires cross-system integration |

For an enterprise with substantial existing BI workloads, large-scale historical data, CDC pipelines and machine learning requirements, I would generally prefer the modern hybrid architecture.

However, if a pure lakehouse can satisfy all required performance, security, governance and operational SLAs, introducing an additional warehouse may be unnecessary.

## 13. Major architectural trade-offs

| Decision                                   | Benefit                                  | Trade-off                                       |
| ------------------------------------------ | ---------------------------------------- | ----------------------------------------------- |
| Store raw history in object storage        | Replayability and economical retention   | Additional governance and lifecycle management  |
| Use Iceberg                                | Open format and transactional tables     | Metadata and file maintenance                   |
| Use Spark for foundational transformations | Flexible distributed processing          | Infrastructure and tuning complexity            |
| Use warehouse-native ELT                   | SQL productivity and native optimization | Compute cost and vendor-specific dependencies   |
| Query external tables                      | Reduced duplication                      | Potential performance variability               |
| Materialize warehouse tables               | Predictable serving performance          | Storage, refresh costs and synchronization      |
| Centralize governance                      | Consistent enterprise policies           | Complex cross-engine enforcement                |
| Use incremental processing                 | Lower processing volume                  | More complicated state and recovery management  |
| Separate workloads                         | Better SLA isolation                     | Potentially higher baseline infrastructure cost |
| Maintain historical snapshots              | Auditability and recovery                | Additional retention and deletion complexity    |

These decisions should be evaluated against measurable business requirements rather than adopted simply because they are considered modern architectural patterns.

## 14. Implementation roadmap

I would implement the platform incrementally instead of migrating every workload at once.

| Phase                          | Implementation                                                             |
| ------------------------------ | -------------------------------------------------------------------------- |
| Phase 1 — Requirements         | Identify data domains, consumers, volumes, SLAs, security and retention    |
| Phase 2 — Foundation           | Configure object storage, encryption, networking, identity and catalogs    |
| Phase 3 — Ingestion            | Implement batch ingestion, Kafka, CDC and Bronze persistence               |
| Phase 4 — Processing           | Build reusable Spark pipelines, Iceberg Silver tables and quality checks   |
| Phase 5 — Serving              | Implement warehouse integration, dimensional models and Gold data products |
| Phase 6 — Governance           | Integrate classifications, lineage, policies and business definitions      |
| Phase 7 — Observability        | Implement SLA dashboards, auditing, alerts and cost attribution            |
| Phase 8 — Optimization         | Introduce incremental loading, compaction and selective materialization    |
| Phase 9 — Production readiness | Test recovery, security, concurrency, reconciliation and failure scenarios |

Security and governance foundations should begin in Phase 2 and be refined throughout implementation, rather than postponed until Phase 6.

I would initially implement one representative business domain end to end, validate its architecture against actual production workloads, and then standardize the framework for other domains.

[data-warehouse-diagram:hybrid-platform-roadmap]

## 15. Final interview-ready answer

> I would design a modern hybrid lakehouse and data warehouse architecture in which object storage acts as the durable analytical data foundation, while the warehouse acts as a high-performance serving layer for business-critical analytics.
>
> I would store raw source snapshots, CDC events, logs, unstructured data, historical records and large reusable datasets in object storage. For structured lake datasets, I would use an open transactional table format such as Apache Iceberg to support schema evolution, snapshots and incremental data processing.
>
> I would implement the Medallion Architecture, with Bronze preserving source fidelity, Silver providing cleaned and conformed enterprise data, and Gold exposing business-ready datasets. Gold data products could reside in the lake or warehouse depending on their consumption requirements.
>
> I would perform large-scale foundational transformations, CDC processing, historical backfills and machine learning feature engineering using distributed engines such as Spark. Business-specific SQL transformations, dimensional modeling and dashboard aggregations could be performed inside the warehouse.
>
> To minimize duplication, I would establish a canonical source for each dataset, leverage external tables and open table formats, synchronize warehouse data incrementally, and materialize only datasets requiring predictable performance or warehouse-native capabilities.
>
> For consistent governance, I would implement centralized identity management, data catalogs, access policies, classification, lineage, quality checks, retention and audit logging. I would ensure that policies cannot be bypassed through direct object-storage access.
>
> Finally, I would maintain consistency through versioned publication, idempotent processing, explicit checkpoints, cross-system reconciliation and end-to-end freshness monitoring. I would isolate workloads and benchmark the architecture against business SLAs, total cost and recovery requirements before scaling it across the enterprise.

**The fundamental design principle is to store data once wherever practical, process it using the most appropriate compute engine, materialize it only where justified, and govern it consistently across the entire platform.**

### Official references

- [Redshift Iceberg integration](https://docs.aws.amazon.com/redshift/latest/dg/querying-iceberg.html)
- [Snowflake Iceberg tables](https://docs.snowflake.com/en/user-guide/tables-iceberg)
- [AWS Lake Formation access controls](https://docs.aws.amazon.com/lake-formation/latest/dg/what-is-lake-formation.html)
- [Google Cloud Knowledge Catalog](https://docs.cloud.google.com/knowledge-catalog/docs/introduction)

Examples, prices, retention periods, recovery objectives and SLAs are illustrative. The snippets describe independent implementation patterns; they have not been deployed or executed against live warehouse, catalog or streaming infrastructure.
