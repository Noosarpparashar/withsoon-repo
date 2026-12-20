# What are the differences between a data warehouse, a data lake, and a data lakehouse?

Data warehouses, data lakes and lakehouses offer different ways to store, manage and serve enterprise analytical data. The choice depends on workload, reliability, governance, compatibility and total cost.

## 1. What are the differences between a data warehouse, a data lake, and a data lakehouse?

A **data warehouse** is an analytical data management system designed primarily for structured data, business intelligence, reporting, and complex analytical queries.

A **data lake** is a centralized storage repository that stores large volumes of structured, semi-structured, and unstructured data, often in its original format.

A **data lakehouse** is an architecture that combines the flexible, scalable storage of a data lake with the transactional reliability, governance, and analytical capabilities traditionally associated with data warehouses.

The fundamental difference is how these architectures store, organize, manage, process, and serve data.

[data-warehouse-diagram:platform-patterns]

#### High-level comparison

| Feature                | Data warehouse                           | Data lake                            | Data lakehouse                            |
| ---------------------- | ---------------------------------------- | ------------------------------------ | ----------------------------------------- |
| Primary purpose        | BI and analytics                         | Flexible data storage                | Unified analytics and data processing     |
| Data types             | Primarily structured and semi-structured | All types                            | All types at the platform level           |
| Storage                | Managed analytical storage               | Object or distributed storage        | Object storage with a managed table layer |
| Schema                 | Primarily schema-on-write                | Often schema-on-read                 | Supports both approaches                  |
| ACID transactions      | Native                                   | Generally not at table level         | Supported by table formats                |
| Updates and deletes    | Native                                   | Difficult without additional tooling | Supported by compatible engines           |
| Query performance      | Highly optimized                         | Engine and layout dependent          | Engine, metadata and layout dependent     |
| Storage cost           | Platform dependent                       | Generally low                        | Generally low                             |
| Governance             | Mature, integrated                       | Requires additional components       | Integrated or externally managed          |
| Machine learning       | Supported, platform dependent            | Excellent flexibility                | Excellent flexibility                     |
| Time travel            | Platform dependent                       | Not inherently supported             | Generally supported at table level        |
| Operational complexity | Low to moderate for managed services     | Moderate to high                     | Moderate to high                          |
| Examples               | Redshift, Snowflake, BigQuery            | S3, ADLS, GCS-based lakes            | Iceberg, Delta Lake, Hudi-based platforms |

Modern platforms increasingly overlap in their capabilities, so these differences represent architectural patterns rather than rigid product boundaries.

## 2. What is a data warehouse?

A data warehouse is a centralized analytical system that integrates data from multiple sources, transforms it into consistent business entities, and makes it available for analytical workloads.

Its primary objective is to enable fast, reliable, and consistent business decision-making.

#### Architecture

[data-warehouse-diagram:platform-warehouse]

#### Example: E-commerce organization

Suppose an e-commerce company has multiple operational systems.

| Source system   | Data                  |
| --------------- | --------------------- |
| PostgreSQL      | Customer orders       |
| MySQL           | Product inventory     |
| Salesforce      | Customer information  |
| Payment gateway | Payment transactions  |
| ERP             | Financial information |

The company integrates this information into a data warehouse and creates analytical tables such as:

```text
fact_orders
fact_order_lines
fact_payments
fact_returns
dim_customer
dim_product
dim_date
dim_location
```

The category-sales query uses fact_order_lines at one row per order line, with one applicable product and date row per referenced identifier. If dimensions are Type 2, resolve the intended version key rather than joining a nonunique business identifier. Keep amounts in compatible units and define revenue eligibility before aggregation.

Business users can then answer questions such as:

- What is the total revenue by region?
- Which products generate the highest profit?
- What is the customer retention rate?
- What is the year-over-year revenue growth?
- Which products have the highest return rate?

These queries may involve hundreds of millions of records.

```sql
SELECT
    d.year,
    d.month,
    p.category,
    SUM(f.sales_amount) AS total_revenue
FROM fact_order_lines f
JOIN dim_product p
    ON f.product_id = p.product_id
JOIN dim_date d
    ON f.date_id = d.date_id
GROUP BY
    d.year,
    d.month,
    p.category;
```

A data warehouse is specifically optimized for such joins, aggregations, and large-scale analytical operations.

#### Advantages of a data warehouse

| Advantage                 | Explanation                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------- |
| High query performance    | Columnar storage, parallel execution, pruning, caching and cost-based optimization |
| Data consistency          | Standardized business definitions and validated datasets                           |
| Strong governance         | Access controls, auditing, masking and security policies                           |
| Transactional reliability | Atomic changes and consistent reads                                                |
| BI integration            | Mature integration with Tableau, Power BI, Looker and other tools                  |
| Concurrency management    | Supports multiple analytical workloads and simultaneous users                      |
| Lower operational burden  | Managed platforms handle much of the underlying infrastructure                     |
| Business-friendly schemas | Dimensional models simplify analytical queries                                     |

#### Limitations of a data warehouse

**1. Potentially high compute costs**

Large joins, frequent queries, inefficient SQL and high dashboard concurrency can increase compute expenditure.

**2. Less natural for arbitrary raw data**

Modern warehouses support JSON, nested data, external tables and various AI workloads. However, large collections of images, videos, audio, and application logs may be better retained in object storage.

**3. Vendor dependency**

Native storage formats, SQL extensions, security mechanisms, and proprietary optimization features can make migration difficult.

**4. Data duplication**

Data may exist in the source system, ingestion layer, warehouse staging layer, and multiple analytical data marts.

**5. Transformation overhead**

Publishing new business-ready datasets often requires modelling, validation, transformation pipelines and governance approval.

## 3. What is a data lake?

A data lake is a centralized repository designed to store large volumes of data in its original or processed form, without requiring all data to conform to a predefined relational model before ingestion.

Typical storage platforms include Amazon S3, Azure Data Lake Storage, Google Cloud Storage and HDFS.

#### Architecture

[data-warehouse-diagram:platform-lake-zones]

#### Example

An e-commerce company generates the following data every day.

#### Illustrative daily ingestion volume

| Source | Daily volume |
| --- | --- |
| Clickstream events | 2 TB |
| Application logs | 1 TB |
| Product images and videos | 500 GB |
| Customer orders | 100 GB |
| Payment transactions | 50 GB |
| Total | 3.65 TB |

Using decimal units and 365 days, 3.65 TB/day × 365 = 1,332.25 TB/year, or approximately 1.33 PB before compression, lifecycle deletion or additional copies.

Storing all this information in native warehouse tables may be unnecessary or economically inefficient.

Instead, the organization creates an S3-based data lake.

```text
s3://enterprise-data-lake/
│
├── raw/
│   ├── orders/
│   ├── payments/
│   ├── clickstream/
│   ├── application_logs/
│   └── product_images/
│
├── processed/
│   ├── orders/
│   ├── customers/
│   └── clickstream/
│
└── curated/
    ├── daily_sales/
    └── customer_behavior/
```

Different teams consume different datasets.

| Team                  | Use case                            |
| --------------------- | ----------------------------------- |
| Data engineering      | ETL and data transformation         |
| Data science          | Recommendation models               |
| Security              | Application log analysis            |
| Marketing             | Customer behaviour analysis         |
| AI engineering        | Image processing and model training |
| Business intelligence | SQL queries on curated datasets     |

#### Advantages of a data lake

**1. Cost-effective storage**

Object storage provides scalable storage independently of processing infrastructure.

**2. Supports all data types**

It can retain relational data, JSON, CSV, Avro, Parquet, images, audio, PDFs, videos and model artifacts.

**3. Independent scaling of storage and compute**

A company can retain petabytes of data without maintaining a permanently running compute cluster.

Spark or Trino clusters can be provisioned when processing is required.

**4. Historical data retention**

Raw source data can be preserved for auditing, reprocessing, backfilling, and recovery from transformation errors.

**5. Multiple processing engines**

The same datasets can potentially be accessed through Spark, Flink, Trino, Hive, Athena and other compatible engines.

**6. Suitable for AI and machine learning**

Data scientists can access detailed historical information and data types that are not normally represented as relational tables.

#### Limitations of a traditional data lake

**1. Lack of native table-level ACID transactions**

Suppose a Spark job is writing 100 Parquet files. It fails after publishing 60 files.

Without a proper transactional publishing mechanism, consumers might read incomplete data. Consistent individual-object operations do not make a set of 100 independently written files one atomic table transaction.

**2. Difficult updates and deletes**

Suppose a Parquet dataset contains 500 million customer records and 10,000 customers change their addresses.

Parquet files are not designed for in-place row updates. A pipeline generally needs to identify and rewrite affected files or maintain a separate change layer.

**3. Poor metadata management**

A query engine may need to discover large numbers of files and partitions before executing a query.

**4. Small-file problem**

Suppose a streaming pipeline writes 100 small files every minute.

That produces:

- 6,000 files per hour.
- 144,000 files per day.
- 4.32 million files in 30 days.

This increases file discovery, metadata handling, task scheduling and object-storage request overhead.

**5. Data swamp risk**

Without ownership, documentation, governance, and validation, a data lake may accumulate duplicated, obsolete, inconsistent and untrustworthy datasets.

**6. Unpredictable query performance**

Poor partitioning, inefficient file formats, excessive small files and missing statistics can make analytical queries expensive and slow.

**7. Concurrent write challenges**

Multiple independent jobs modifying the same dataset may overwrite each other's changes unless appropriate commit and concurrency controls exist.

These limitations motivated the development of modern transactional data lake architectures.

## 4. What is a data lakehouse?

A data lakehouse combines scalable data lake storage with a transactional table management layer, analytical compute engines, governance, and business-ready datasets.

Instead of treating a directory of Parquet files as a table, it maintains explicit metadata describing the table's current and historical states.

#### Core components of a lakehouse

[data-warehouse-diagram:platform-lakehouse-stack]

Each component has a different responsibility.

| Component         | Responsibility                                                     |
| ----------------- | ------------------------------------------------------------------ |
| Object storage    | Physically stores data and metadata files                          |
| Table format      | Defines table structure, snapshots, transactions and file tracking |
| Catalog           | Resolves table names and coordinates or discovers table metadata   |
| Compute engine    | Executes SQL, ETL, streaming and analytical operations             |
| Governance layer  | Manages permissions, security, auditing and policies               |
| Semantic layer    | Defines standardized business metrics                              |
| Consumption layer | Provides dashboards, reports and AI applications                   |

#### How does a lakehouse solve the traditional data lake problem?

Consider a Spark job updating a table.

[data-warehouse-diagram:platform-atomic-commit]

Uncommitted files may remain physically present but are not part of the visible table state.

A transactional table format generally implements the following process:

1. The writer reads the current table state.
2. It writes new data or delete files.
3. It prepares updated table metadata.
4. It validates whether concurrent modifications conflict.
5. It atomically commits the new table state.
6. Readers can access the newly committed version.

If the transaction fails before the commit, readers continue using the previous committed state.

This supplies table-level transaction semantics through compatible writers, commit coordination and table-aware readers. An engine that lists every Parquet file directly can bypass the table snapshot and delete rules. Transaction isolation and write-conflict behavior vary by format, operation and implementation; a table commit is not automatically a database-wide transaction.

#### Advantages of a lakehouse

| Advantage              | Explanation                                                      |
| ---------------------- | ---------------------------------------------------------------- |
| ACID transactions      | Prevents readers from observing partially committed table writes |
| Time travel            | Queries previous versions of a table                             |
| Schema evolution       | Allows supported schema changes without rebuilding every file    |
| Upserts and deletes    | Supports CDC, corrections and record deletion                    |
| Open data access       | Multiple compatible engines can access the same tables           |
| Reduced duplication    | BI and ML workloads can potentially share curated datasets       |
| Cost-effective storage | Uses scalable object storage                                     |
| Unified workloads      | Supports batch, streaming, analytical and ML processing          |
| Improved metadata      | Enables file pruning, partition pruning and efficient planning   |

#### Limitations of a lakehouse

A lakehouse is not automatically simpler or faster than a data warehouse.

**1. Operational complexity:** Catalogs, compute engines, table formats, access policies, maintenance processes and compatibility must be managed.

**2. Table maintenance:** Compaction, clustering, snapshot expiration, orphan-file cleanup and metadata optimization are required.

**3. Write amplification:** Updating a small number of records may require rewriting significantly larger data files.

**4. Engine compatibility:** An engine that supports reading a particular table format may not support all its write operations or newer protocol features.

**5. Concurrency conflicts:** Simultaneous writers modifying overlapping datasets may experience commit failures or retries.

**6. BI performance:** High-concurrency dashboards and latency-sensitive analytics may require dedicated serving engines, materialized views or caching.

**7. Governance complexity:** Security policies need to remain consistent across different query engines and direct object-storage access.

## 5. Can a data lakehouse replace a traditional data warehouse?

**Yes, a data lakehouse can replace a traditional data warehouse for many analytical workloads, but it should not be considered a universal replacement.**

The decision depends on query patterns, concurrency, latency requirements, governance, operational complexity and total cost of ownership.

#### Workloads suitable for replacement

| Workload                            | Lakehouse suitability                    |
| ----------------------------------- | ---------------------------------------- |
| Historical analytics                | Very high                                |
| Large-scale batch ETL               | Very high                                |
| Machine learning                    | Very high                                |
| Streaming analytics                 | High, with appropriate engines           |
| Ad hoc SQL analytics                | High                                     |
| CDC processing                      | High                                     |
| Business reporting                  | High, with suitable optimization         |
| High-concurrency BI                 | Depends on serving engine                |
| Subsecond dashboards                | Requires specialized optimization        |
| Multi-table transactional workloads | Depends heavily on platform capabilities |

#### Scenario 1: Lakehouse can replace the warehouse

Consider an organization with the following requirements:

- 500 TB of historical data.
- 5 TB of daily ingestion.
- Hundreds of Spark ETL jobs.
- Data science and machine learning workloads.
- 50 business analysts.
- BI dashboard latency requirement of 5–15 seconds.
- Multiple compute engines.

A possible architecture is:

[data-warehouse-diagram:platform-lakehouse-replacement]

If Trino satisfies query performance, security, concurrency and reliability requirements, a separate warehouse might be unnecessary.

#### Scenario 2: A dedicated warehouse remains valuable

Consider a financial organization with:

- 2,000 simultaneous analytical users at peak.
- Executive dashboards refreshing every minute.
- Hundreds of complex financial reports.
- Strict query latency SLAs.
- Existing SQL procedures and warehouse integrations.
- Regulatory auditing requirements.

A dedicated warehouse may provide a more convenient and predictable serving layer.

[data-warehouse-diagram:platform-dedicated-serving]

The lakehouse handles data ingestion, historical storage, transformations and ML workloads. Redshift serves the latency-sensitive business intelligence workloads.

#### Why not replace every warehouse?

#### A. Query performance

A mature warehouse may provide integrated optimization features such as:

- Result caching.
- Materialized views.
- Automatic physical layout optimization.
- Advanced join optimization.
- Workload management.
- Optimized distributed execution.
- Query acceleration.

Lakehouse query engines can provide many equivalent capabilities, but their effectiveness depends on the complete platform, not merely the table format.

#### B. Query concurrency

A Spark cluster may be excellent for processing terabytes of data but inefficient for serving thousands of small interactive queries.

A dedicated SQL serving engine or warehouse may handle this workload more effectively.

#### C. Operational responsibilities

With a self-managed lakehouse, the engineering team may own:

- Catalog availability.
- Compute scaling.
- Table maintenance.
- Query optimization.
- Security integration.
- Engine upgrades.
- Metadata recovery.
- Concurrency management.

A managed warehouse or managed lakehouse can remove much of this burden.

#### D. Existing ecosystem

An organization may already have thousands of reports, procedures, pipelines and access-control policies tied to a particular warehouse.

Migration introduces financial costs, business risks and engineering effort.

#### How would you evaluate a warehouse replacement?

Conduct a representative proof of concept rather than relying on vendor benchmarks.

| Evaluation metric | What to measure                                        |
| ----------------- | ------------------------------------------------------ |
| Query latency     | P50, P95 and P99 execution times                       |
| Concurrency       | Performance with realistic simultaneous users          |
| Data freshness    | Source event to queryable record                       |
| Cost              | Storage, compute, requests, maintenance and networking |
| Reliability       | Failed queries, commit failures and recovery time      |
| Governance        | Masking, access control, auditing and lineage          |
| Compatibility     | SQL features, BI tools and existing integrations       |
| Recovery          | Backup, rollback, RPO and RTO                          |

**Interview answer:** A lakehouse can replace a warehouse when it satisfies the organization's analytical SLAs, governance requirements, concurrency expectations and cost targets. Otherwise, a hybrid architecture is often more practical.

Modern AWS architectures explicitly support combining open lake storage and Redshift warehouse storage rather than requiring organizations to choose only one.

## 6. When would you use both a data lake and a data warehouse?

A hybrid architecture is useful when an organization has different types of data, workloads and performance requirements.

The data lake becomes the foundational storage and processing layer, while the data warehouse becomes a specialized analytical serving layer.

#### Production architecture on AWS

[data-warehouse-diagram:platform-hybrid-aws]

Airflow orchestrates ingestion, transformations, quality checks and publishing across the platform.

#### Implementation steps

#### Step 1: Ingest source data

Use Debezium and Kafka to capture changes from transactional databases.

Retain events in the raw layer along with information such as:

```text
operation_type
source_table
event_timestamp
source_log_position
transaction_id
before_image
after_image
ingestion_timestamp
```

Preserving source change metadata helps with replay, auditing and event ordering.

#### Step 2: Create the bronze layer

Store source records with minimal transformations.

The bronze layer provides a durable replay mechanism and preserves historical source information.

#### Step 3: Create the silver layer

Use Spark to perform:

- Deduplication.
- Schema validation.
- Data type conversions.
- CDC merges.
- Null handling.
- Data quality checks.
- Standardization.

Store these datasets as Iceberg, Delta Lake or Hudi tables.

#### Step 4: Create the gold layer

Generate business-ready datasets:

```text
gold.fact_sales
gold.fact_payments
gold.dim_customer
gold.dim_product
gold.daily_revenue
gold.customer_lifetime_value
```

The gold layer establishes consistent business definitions.

#### Step 5: Publish warehouse tables

Load frequently queried gold datasets into Redshift, Snowflake or BigQuery when native warehouse serving provides sufficient benefits.

Alternatively, query compatible external tables directly without copying every dataset into native warehouse storage. Publishing a separate copy requires a reproducible change set, including deletes where needed, safe transfer progress and reconciliation; appending only newly discovered files from a mutable table is not a complete CDC protocol.

#### Step 6: Establish governance

Implement cataloguing, data lineage, role-based access control, PII masking, encryption, auditing and retention policies.

#### Step 7: Implement monitoring

Monitor data freshness, reconciliation counts, schema changes, pipeline failures, query performance and table maintenance.

#### What data should be stored where?

| Dataset                | Data lake          | Warehouse                      |
| ---------------------- | ------------------ | ------------------------------ |
| Raw CDC events         | Yes                | Usually unnecessary            |
| Application logs       | Yes                | Selected aggregates            |
| Product images         | Yes                | Metadata only, if required     |
| Historical clickstream | Yes                | Frequently queried subsets     |
| Customer dimensions    | Yes                | Yes, when needed for BI        |
| Sales fact tables      | Yes                | Yes, when needed for BI        |
| Daily revenue          | Yes                | Yes, for frequent reporting    |
| ML training data       | Yes                | Optional                       |
| Regulatory reports     | Yes, for retention | Yes, for serving and reporting |

#### Storage duplication trade-off

Consider an illustrative organization retaining 1 PB of historical data, but only 100 TB is regularly queried by business users.

#### Retained data by architecture

[data-warehouse-diagram:platform-hybrid-storage]

Illustrative logical volumes, assuming the 100 TB warehouse subset duplicates lake data. Excludes compression, snapshots, replication and intermediate datasets.

Although the hybrid architecture stores an additional 100 TB, it may still reduce overall expenditure by retaining most data in lower-cost object storage and avoiding unnecessary warehouse computation.

However, copying data between systems introduces synchronization delays, reconciliation overhead and duplicate storage costs.

The organization must establish which dataset is authoritative for each business entity and metric.

## 7. How do Apache Iceberg, Delta Lake and Apache Hudi fit into this architecture?

Apache Iceberg, Delta Lake and Apache Hudi are open-source transactional table technologies that enable warehouse-like table management over data lake storage.

They address a fundamental problem:

> Object storage understands files and objects, but it does not inherently understand database tables, rows, transactions, schema evolution or table versions.

These technologies introduce a metadata and transaction management layer between the physical files and the processing engines.

[data-warehouse-diagram:platform-responsibilities]

#### File format vs. table format vs. query engine

This is an important interview distinction.

| Technology category | Examples                           | Responsibility                              |
| ------------------- | ---------------------------------- | ------------------------------------------- |
| Storage system      | S3, ADLS, GCS                      | Stores physical objects                     |
| File format         | Parquet, ORC, Avro                 | Defines how records are encoded             |
| Table format        | Iceberg, Delta Lake, Hudi          | Defines how files form transactional tables |
| Catalog             | Glue Catalog, Iceberg REST Catalog | Discovers and manages table metadata        |
| Compute engine      | Spark, Trino, Flink                | Processes and queries data                  |
| Orchestration       | Airflow                            | Schedules and coordinates workflows         |
| BI tool             | Power BI, Tableau                  | Presents analytical results                 |

**Iceberg is not a replacement for Parquet, Spark, S3 or Redshift.** It serves a different architectural responsibility.

## 8. Apache Iceberg

Apache Iceberg is an open table format designed for large-scale analytical datasets and interoperability across multiple processing engines.

It is particularly attractive for organizations building open, multi-engine lakehouse platforms.

### 8.1 Iceberg architecture

Multiple snapshots can reference unchanged manifests and data files, avoiding complete copies of the table.

[data-warehouse-diagram:platform-iceberg-metadata]

The metadata hierarchy consists of:

| Component     | Purpose                                                                      |
| ------------- | ---------------------------------------------------------------------------- |
| Catalog       | Resolves the table and its current metadata location                         |
| Metadata JSON | Stores schema, partition specifications, properties and snapshot information |
| Snapshot      | Represents a committed table state                                           |
| Manifest list | Identifies manifests associated with a snapshot                              |
| Manifest file | Tracks data or delete files and associated statistics                        |
| Data file     | Stores actual table records                                                  |
| Delete file   | Represents deleted rows using supported delete mechanisms                    |

### 8.2 Hidden partitioning

Traditional Hive-style partitioning often requires users to know the physical partition columns.

For example:

```sql
SELECT *
FROM orders
WHERE order_year = 2026
  AND order_month = 12
  AND order_day = 8;
```

With Iceberg, you can define a partition transformation over the original timestamp column.

```sql
CREATE TABLE lake.sales.orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_timestamp TIMESTAMP,
    amount DECIMAL(18, 2)
)
USING iceberg
PARTITIONED BY (days(order_timestamp));
```

The user can query the original business column:

```sql
SELECT *
FROM lake.sales.orders
WHERE order_timestamp >= TIMESTAMP '2026-12-08 00:00:00'
  AND order_timestamp < TIMESTAMP '2026-12-09 00:00:00';
```

Iceberg and the compatible query engine can derive the relevant partition filters automatically.

The user does not need to understand the physical partition layout.

### 8.3 Partition evolution

Suppose initially a table receives 10 GB of data per day. Daily partitioning is sufficient.

After two years, ingestion increases to 2 TB per day. Hourly partitioning may become more appropriate.

Iceberg allows the partition specification to evolve.

[data-warehouse-diagram:platform-partition-evolution]

Both partition specifications can coexist. Historical files do not need to be rewritten merely to introduce the new specification.

### 8.4 Schema evolution

Iceberg supports operations such as adding, dropping, renaming and reordering columns, as well as supported type promotions.

It tracks columns using field IDs rather than relying exclusively on column names or positions.

This helps prevent incorrect column mappings when schemas evolve.

### 8.5 Time travel

A user can query a historical snapshot.

```sql
SELECT *
FROM lake.sales.orders
VERSION AS OF 123456789;
```

Use cases include reproducing historical reports, debugging incorrect transformations, auditing changes and recovering from accidental writes.

The historical snapshot must still be retained.

[Iceberg evolution documentation](https://iceberg.apache.org/docs/latest/evolution/) explains how field IDs and partition specifications support compatible schema and layout changes. Engine support still determines which operations are available; set a consistent timestamp/time-zone contract for the Spark partitioning and query examples. VERSION AS OF uses an illustrative snapshot ID, which must exist and remain retained in the target table.

### 8.6 When would you choose Iceberg?

Iceberg is a strong choice when:

- You use multiple processing engines such as Spark, Flink and Trino.
- You want an open analytical storage architecture.
- You manage very large tables.
- Partition requirements evolve over time.
- You want to reduce dependency on a single compute vendor.
- You need historical snapshots, CDC merges and analytical queries.

## 9. Delta Lake

Delta Lake provides transactional table management on data lake storage using a transaction log.

It is particularly attractive for Spark-centric environments and organizations heavily invested in the Databricks ecosystem.

### 9.1 Delta Lake architecture

```text
s3://data-lake/orders/
│
├── part-00001.parquet
├── part-00002.parquet
├── part-00003.parquet
│
└── _delta_log/
    ├── 00000000000000000000.json
    ├── 00000000000000000001.json
    ├── 00000000000000000002.json
    └── ...checkpoint.parquet
```

The transaction log tracks table modifications, file additions, file removals, schema changes and transaction versions.

A Delta-compatible engine uses the log and checkpoints to reconstruct the table state.

#### Delta Lake transaction history

[data-warehouse-diagram:platform-delta-history]

In this simplified copy-on-write example, the latest active data files are C and D. Removed files may remain physically available until eligible for cleanup.

### 9.2 Important capabilities

Delta Lake supports:

- ACID table transactions.
- Optimistic concurrency control.
- Schema enforcement and evolution.
- MERGE, UPDATE and DELETE operations.
- Time travel.
- Batch and streaming integration.
- Change Data Feed.

The transaction log defines the active table state; compatible readers apply its supported protocol features rather than reading every file in the directory.

### 9.3 Change Data Feed

Suppose a Delta table contains 100 million customer records, and 10,000 customers are modified today.

Instead of processing the entire table again, downstream applications can use Change Data Feed, when enabled, to consume relevant changes.

These changes can include inserted records, deleted records, and before-and-after images of updates.

[Delta Change Data Feed](https://docs.delta.io/delta-change-data-feed/) records changes after it is enabled; it is not a reconstruction of every earlier change. Consumers must checkpoint compatible versions and stay within retained history. Archive required change history separately when its business retention exceeds the feed window.

### 9.4 When would you choose Delta Lake?

Delta Lake is a strong choice when the organization uses Spark extensively, relies on Databricks, needs integrated streaming and batch processing, or requires incremental downstream processing using Change Data Feed.

Open-source Delta Lake capabilities and additional managed Databricks features should be evaluated separately.

## 10. Apache Hudi

Apache Hudi is a transactional data lake technology with a strong emphasis on incremental data processing, record-level upserts, indexing and frequently changing datasets.

It is especially useful for CDC pipelines and mutable analytical datasets.

### 10.1 Hudi table types

Hudi supports two primary table types:

**Copy-on-Write (COW)** and **Merge-on-Read (MOR)**.

#### Copy-on-Write

When records are updated, affected base files are rewritten.

Advantages:

- Efficient analytical reads.
- Lower read-time merging overhead.
- Suitable for read-heavy workloads.

The main disadvantage is write amplification when files must be repeatedly rewritten.

#### Merge-on-Read

Instead of immediately rewriting the entire base file, changes can be written into separate log files.

Readers merge the base data and changes when necessary. Periodic compaction incorporates those changes into new base files.

[data-warehouse-diagram:platform-hudi-cow-mor]

#### COW vs. MOR

| Feature             | Copy-on-Write                | Merge-on-Read               |
| ------------------- | ---------------------------- | --------------------------- |
| Write latency       | Generally higher             | Generally lower for updates |
| Read latency        | Generally lower              | May incur merge overhead    |
| Update mechanism    | Rewrites affected base files | Appends changes to logs     |
| Write amplification | Potentially high             | Deferred or amortized       |
| Compaction          | No MOR-style log compaction  | Required periodically       |
| Best for            | Read-heavy analytics         | Frequent updates and CDC    |

[Hudi table and query types](https://hudi.apache.org/docs/table_types/) distinguish snapshot reads, which include applicable recent log changes, from read-optimized reads of base files. The latter can expose an older consistent view depending on compaction. Latest-state incremental queries return the latest values for changed keys; a supported CDC query provides a different change-event contract, including deletes when configured.

### 10.2 Incremental queries

Suppose a Hudi customer table contains 100 million records.

A downstream pipeline wants only records changed since its last successful processing checkpoint.

Hudi supports incremental processing using its timeline, allowing the downstream pipeline to avoid scanning the entire dataset.

Hudi also supports CDC query mechanisms for use cases requiring more detailed change information.

### 10.3 When would you choose Hudi?

Hudi is a strong candidate when the platform has high-frequency CDC ingestion, frequent record-level updates, incremental downstream pipelines, and requirements for efficiently locating records during upserts.

## 11. Apache Iceberg vs. Delta Lake vs. Apache Hudi

| Feature                       | Iceberg                                            | Delta Lake                                   | Hudi                                      |
| ----------------------------- | -------------------------------------------------- | -------------------------------------------- | ----------------------------------------- |
| Primary strength              | Open multi-engine analytics                        | Transactional Spark-centric analytics        | CDC and incremental processing            |
| Metadata architecture         | Snapshots and manifests                            | Transaction log and checkpoints              | Timeline and table metadata               |
| ACID transactions             | Yes                                                | Yes                                          | Yes                                       |
| Schema evolution              | Yes                                                | Yes                                          | Yes                                       |
| Partition evolution           | Native strength                                    | Depends on layout and platform capabilities  | More constrained; configuration dependent |
| Time travel                   | Yes                                                | Yes                                          | Yes, subject to retention                 |
| Record-level upserts          | Yes                                                | Yes                                          | Yes                                       |
| Incremental processing        | Supported, with engine and change-type limitations | Change Data Feed                             | Incremental and CDC queries               |
| Write optimization            | COW and supported MOR-style operations             | File rewrites and supported deletion vectors | COW and MOR table types                   |
| Streaming support             | Yes                                                | Yes                                          | Yes                                       |
| Multi-engine interoperability | Major design strength                              | Supported, feature dependent                 | Supported, feature dependent              |
| Maintenance                   | Compaction, snapshot and metadata cleanup          | Optimization and vacuum                      | Compaction, clustering and cleaning       |
| Typical ecosystem             | Spark, Trino, Flink, AWS                           | Spark, Databricks and compatible engines     | Spark, Flink and CDC pipelines            |

All three technologies have overlapping capabilities. The choice should not be based on a simple assumption that only Hudi supports CDC, only Delta supports streaming, or only Iceberg supports large analytical workloads.

Actual read/write compatibility varies by engine, table-format version and enabled features.

#### Selection guide

[data-warehouse-diagram:platform-format-selection]

**Apache Iceberg**

Open, multi-engine analytical platform

Choose when interoperability, analytical scale and partition evolution are major priorities.

**Delta Lake**

Spark and Databricks-centric platform

Choose when integrated Spark processing, streaming and the Delta ecosystem are central to the architecture.

**Apache Hudi**

Update-heavy and incremental platform

Choose when frequent upserts, CDC, incremental queries and ingestion latency are major priorities.

## 12. Production implementation example: PostgreSQL CDC to Iceberg lakehouse

Suppose a financial services company has 50 transactional database tables and requires near-real-time analytical data.

The requirements are illustrative.

| Requirement          | Target           |
| -------------------- | ---------------- |
| Source               | PostgreSQL       |
| Tables               | 50               |
| Daily CDC volume     | 500 GB           |
| Data freshness       | Within 5 minutes |
| Historical retention | 3 years          |
| Processing           | Spark            |
| Analytical engine    | Trino            |
| Storage              | Amazon S3        |
| Table format         | Iceberg          |
| Catalog              | AWS Glue         |

#### End-to-end architecture

[data-warehouse-diagram:platform-cdc-architecture]

### 12.1 Create the Iceberg table

The following is illustrative Spark SQL, assuming the Iceberg catalog and required Spark extensions have already been configured.

```sql
CREATE TABLE lake.silver.customers (
    customer_id BIGINT NOT NULL,
    customer_name STRING,
    city STRING,
    email STRING,
    updated_at TIMESTAMP,
    source_sequence BIGINT NOT NULL,
    is_deleted BOOLEAN NOT NULL
)
USING iceberg
PARTITIONED BY (bucket(32, customer_id))
TBLPROPERTIES (
    'format-version' = '2',
    'write.target-file-size-bytes' = '536870912'
);
```

The table uses:

- Bucket partitioning on customer ID.
- Iceberg format version 2.
- A target file size of 512 MiB.
- Source sequence information to prevent stale updates.
- Soft deletion to retain the latest known event version.

The bucket count and file size are starting assumptions, not universal recommendations. They must be benchmarked against data volume and query patterns.

### 12.2 Process incoming CDC events

Before merging, select the latest relevant event for each customer within a micro-batch.

```sql
CREATE OR REPLACE TEMP VIEW latest_customer_cdc AS
SELECT
    customer_id,
    customer_name,
    city,
    email,
    updated_at,
    source_sequence,
    operation
FROM (
    SELECT *,
        ROW_NUMBER() OVER (
            PARTITION BY customer_id
            ORDER BY source_sequence DESC
        ) AS rn
    FROM customer_cdc_batch
)
WHERE rn = 1;
```

Here, source_sequence represents a normalized, deterministic ordering of source changes for each customer. Construct it from the correct log position, transaction ordering and record ordering; a timestamp alone may not supply a total order. Reject null keys/sequences, invalid operations and conflicting same-version payloads before ranking. Scope customer identity by source or enterprise domain where necessary.

These statements operate on one bounded customer_cdc_batch, for example inside a carefully implemented foreachBatch callback. Keeping its latest event per key maintains current state; preserve every required source event in Bronze when historical changes or SCD Type 2 construction are needed. Normalize delete rows to retain their key and source sequence even if the after image is null.

### 12.3 Merge the CDC events

```sql
MERGE INTO lake.silver.customers AS target
USING latest_customer_cdc AS source
ON target.customer_id = source.customer_id

WHEN MATCHED
    AND source.source_sequence > target.source_sequence
THEN UPDATE SET
    target.customer_name = source.customer_name,
    target.city = source.city,
    target.email = source.email,
    target.updated_at = source.updated_at,
    target.source_sequence = source.source_sequence,
    target.is_deleted = (source.operation = 'd')

WHEN NOT MATCHED
THEN INSERT (
    customer_id,
    customer_name,
    city,
    email,
    updated_at,
    source_sequence,
    is_deleted
)
VALUES (
    source.customer_id,
    source.customer_name,
    source.city,
    source.email,
    source.updated_at,
    source.source_sequence,
    source.operation = 'd'
);
```

This example uses soft deletes so the latest source sequence is preserved even after a customer is deleted.

[data-warehouse-diagram:platform-sequence-guard]

The greater-than predicate makes a replayed or stale source version a no-op under the stated key and ordering contract. Coordinate writers for overlapping keys and validate uniqueness: Iceberg commit atomicity does not enforce a business primary key. Existing target data must satisfy the same non-null sequence contract. Soft deletion retains ordering state; access, payload retention and authorized privacy deletion need their own policies.

Without retaining deletion history, an older delayed insert event could potentially recreate a previously deleted record.

The consumer-facing view excludes logically deleted records.

```sql
CREATE VIEW lake.silver.active_customers AS
SELECT *
FROM lake.silver.customers
WHERE is_deleted = FALSE;
```

### 12.4 Why use Iceberg rather than plain Parquet?

| Operation          | Plain Parquet dataset          | Iceberg table                  |
| ------------------ | ------------------------------ | ------------------------------ |
| Insert             | Write additional files         | Transactional append           |
| Update             | Custom rewrite logic           | Supported MERGE or UPDATE      |
| Delete             | Custom rewrite logic           | Supported DELETE               |
| Failure recovery   | Custom publishing and recovery | Committed snapshot consistency |
| Schema change      | Reader and writer coordination | Managed schema evolution       |
| Concurrent writers | Custom coordination            | Optimistic concurrency control |
| Historical queries | Manually maintained versions   | Snapshot-based time travel     |

## 13. Production considerations for a lakehouse

### 13.1 Small-file compaction

Streaming pipelines frequently produce many small files.

Suppose a pipeline generates 10,000 files averaging 5 MB.

[data-warehouse-diagram:platform-compaction]

Approximately 50 GB of data in either case, assuming unchanged compression. Illustrative file counts.

For Iceberg with Spark, a maintenance operation might look like:

```sql
CALL lake.system.rewrite_data_files(
    table => 'silver.customers'
);
```

Compaction reduces file discovery and task scheduling overhead. However, it consumes compute resources and can conflict with other writers.

### 13.2 Snapshot expiration

Every retained table version may reference historical files.

If snapshots are never expired, storage consumption and metadata overhead can grow significantly.

```sql
CALL lake.system.expire_snapshots(
    table => 'silver.customers',
    older_than => TIMESTAMP '2026-11-01 00:00:00',
    retain_last => 10
);
```

The retention configuration should account for long-running queries, audit requirements, recovery objectives and downstream consumers of historical snapshots. This fixed cutoff demonstrates procedure syntax rather than the three-year raw-history policy. Raw event retention, historical snapshot retention and downstream checkpoints are separate requirements.

### 13.3 Orphan-file cleanup

Failed writes can leave files that are not referenced by committed table metadata.

A periodic cleanup operation may be required. The example first previews candidate files using dry_run; review the candidates and choose a cutoff beyond active-write durations and required history before any real deletion.

```sql
CALL lake.system.remove_orphan_files(
    table => 'silver.customers',
    dry_run => true
);
```

Use conservative retention thresholds and ensure the operation cannot delete files belonging to active writes. Never manually delete table files simply because they appear unused. [Iceberg maintenance procedure documentation](https://github.com/apache/iceberg/blob/main/docs/docs/spark-procedures.md) describes preview and retention controls; verify the supported arguments for the deployed release.

[data-warehouse-diagram:platform-maintenance]

### 13.4 Partition design

Poor partitioning can be just as harmful in a lakehouse as in a traditional data lake.

| Partition strategy    | Suitable workload                                     |
| --------------------- | ----------------------------------------------------- |
| Daily partitioning    | Time-series analytics                                 |
| Hourly partitioning   | High-volume event ingestion                           |
| Bucket by customer ID | Distributed customer-centric workloads                |
| Region partitioning   | Geographic filters with suitable cardinality          |
| No partitioning       | Small tables or workloads without predictable filters |

Avoid excessive partition cardinality, skewed partitions and partitions too small to justify their metadata overhead.

### 13.5 Concurrency management

Suppose Spark job A updates customer records while Spark job B compacts files containing those records.

Both may initially read the same table state. If one commits first, the other must validate whether its planned changes are still safe.

A conflicting operation may need to retry or fail.

Production strategies include limiting overlapping writers, scheduling maintenance during lower-traffic periods, implementing retries and monitoring commit conflicts.

### 13.6 Data consistency and exactly-once processing

Table-level ACID transactions do not automatically guarantee end-to-end exactly-once processing.

A reliable CDC pipeline also requires durable checkpoints, deterministic event ordering, deduplication, idempotent writes, correct retry behaviour and reconciliation against source systems.

For example, a failed Spark micro-batch may be replayed after restarting. The target table's merge logic must tolerate that replay without producing incorrect results.

### 13.7 Security and governance

Implement security across the complete architecture.

| Security layer     | Implementation                            |
| ------------------ | ----------------------------------------- |
| Object storage     | IAM policies and restricted bucket access |
| Encryption         | KMS and encryption in transit             |
| Table access       | Catalog and governance permissions        |
| Row-level security | Engine or governance-layer policies       |
| Column masking     | Protect sensitive attributes              |
| Auditing           | Access and query logs                     |
| Data lineage       | Cataloguing and pipeline lineage          |
| Retention          | Business and regulatory policies          |

An important production concern is preventing users from bypassing table-level access controls by directly accessing underlying Parquet files.

### 13.8 Disaster recovery

A lakehouse recovery strategy should protect more than its data files.

It must account for table metadata, catalog state, encryption keys, streaming checkpoints, schema definitions, orchestration configurations and governance policies.

Time travel is useful for recovering from logical errors, but it is not a substitute for a complete disaster recovery strategy.

Similarly, table-level ACID guarantees should not be confused with database-wide transactions across multiple tables.

## 14. How do you decide which architecture to choose?

#### Architecture selection guide

Illustrative subjective five-point scores for typical implementations, not benchmark results or universal rankings:

| Requirement | Warehouse | Lake | Lakehouse |
| --- | --- | --- | --- |
| Business intelligence | 5/5 | 2/5 | 4/5 |
| Raw and unstructured data | 2/5 | 5/5 | 5/5 |
| Machine learning | 3/5 | 5/5 | 5/5 |
| Transactional table management | 5/5 | 1/5 | 5/5 |
| Multi-engine flexibility | 2/5 | 5/5 | 5/5 |
| Managed operational simplicity | 5/5 | 3/5 | 3/5 |
| High-concurrency SQL serving | 5/5 | 2/5 | 4/5 |
| Low-cost historical retention | 3/5 | 5/5 | 5/5 |

These ratings are qualitative architectural judgments. A fully managed lakehouse, for example, may have significantly lower operational complexity than a self-managed platform.

#### Workload-based starting choices

[data-warehouse-diagram:platform-architecture-choice]

Validate this starting recommendation against real SLAs, workload benchmarks and total cost.

## 15. Common interview traps

| Incorrect statement                                | Correct understanding                                                                                    |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| A data lake stores only unstructured data.         | It can store structured, semi-structured and unstructured data.                                          |
| A warehouse cannot store JSON.                     | Modern warehouses support semi-structured data.                                                          |
| A data lake is always cheaper.                     | Storage may be cheaper, but inefficient queries and maintenance can increase total cost.                 |
| Iceberg is a query engine.                         | Iceberg is a table format.                                                                               |
| Parquet provides ACID transactions.                | Parquet is a file format, not a transactional table management system.                                   |
| A lakehouse eliminates ETL.                        | Data still requires ingestion, transformation and validation.                                            |
| A lakehouse eliminates dimensional modelling.      | Star schemas and business-friendly models remain useful.                                                 |
| Time travel is equivalent to backup.               | Historical snapshots are retention-dependent and do not replace disaster recovery.                       |
| ACID guarantees exactly-once CDC.                  | End-to-end processing guarantees require additional controls.                                            |
| A lakehouse always replaces a warehouse.           | The choice depends on workload, performance, governance and cost.                                        |
| Open table formats eliminate vendor lock-in.       | They can reduce storage-format dependency, but catalog, engine and feature dependencies can remain.      |
| Medallion architecture and lakehouse are the same. | Bronze, Silver and Gold describe data organization; lakehouse describes a broader architectural pattern. |

## 16. Final interview-ready answer

A data warehouse, a data lake and a data lakehouse solve different aspects of enterprise analytical data management.

A data warehouse primarily focuses on structured, business-ready data and provides optimized SQL execution, mature governance, concurrency management and business intelligence capabilities. However, native warehouse storage and compute can become expensive for large raw datasets and workloads outside traditional analytics.

A data lake provides scalable, cost-effective storage for structured, semi-structured and unstructured data. It separates storage from compute and supports multiple processing engines. However, a traditional file-based data lake lacks native transactional table management, making concurrent writes, updates, deletes, schema evolution and reliable data publishing more difficult.

A data lakehouse addresses these limitations by introducing transactional table technologies such as Apache Iceberg, Delta Lake and Apache Hudi over data lake storage. These technologies provide capabilities such as ACID transactions, time travel, metadata management, schema evolution and efficient incremental processing.

Iceberg is particularly attractive for open, multi-engine analytical architectures. Delta Lake is a strong choice for Spark-centric and Databricks environments. Hudi is particularly useful for update-heavy CDC and incremental processing workloads.

A lakehouse can replace a traditional data warehouse when it meets the required query latency, concurrency, governance and reliability SLAs. However, many enterprises benefit from a hybrid architecture where the lakehouse manages foundational data, transformations and AI workloads, while a dedicated warehouse serves performance-sensitive business intelligence applications.

**Ultimately, the objective is not to select the newest architecture. It is to satisfy business requirements with the lowest sustainable cost, acceptable operational complexity, reliable data and predictable performance.**
