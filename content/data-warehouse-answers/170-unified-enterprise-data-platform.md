# How would you design a unified enterprise data platform using Kafka, Spark, Iceberg, Airflow, Trino, and a cloud data warehouse?

A unified enterprise data platform is an architecture that supports multiple data workloads through a common foundation for ingestion, storage, processing, governance, and consumption.

## 1. Introduction

A well-designed platform should support:

- Real-time and near-real-time data ingestion.
- Batch ingestion from databases, APIs, and external systems.
- Change Data Capture (CDC).
- Large-scale distributed data processing.
- Historical data storage and reprocessing.
- Interactive and ad hoc analytics.
- Enterprise reporting and business intelligence.
- Machine learning and AI applications.
- Centralized security, governance, and metadata management.
- Disaster recovery, observability, and cost optimization.

The objective is not simply to integrate multiple technologies. It is to assign each technology a clear responsibility while avoiding overlapping functionality, unnecessary data movement, duplicated business logic, and excessive infrastructure complexity.

**The fundamental design principle is to separate ingestion, storage, processing, orchestration, and consumption while maintaining a common governed data foundation.**

## 2. High-level architecture

I would use AWS as the reference cloud platform, with Amazon S3 as object storage and Amazon Redshift as the cloud data warehouse. The same architectural principles can be adapted to Snowflake, BigQuery, Azure, or GCP.

[data-warehouse-diagram:enterprise-platform-architecture]

### 2.1 Technology stack

| Layer                 | Technology                                  | Responsibility                       |
| --------------------- | ------------------------------------------- | ------------------------------------ |
| CDC ingestion         | Debezium                                    | Capture database changes             |
| Event ingestion       | Apache Kafka                                | Durable event transport              |
| Integration           | Kafka Connect                               | Source and sink connectors           |
| Batch processing      | Apache Spark                                | Distributed transformations          |
| Stream processing     | Spark Structured Streaming                  | Continuous data processing           |
| Physical storage      | Amazon S3                                   | Durable object storage               |
| Table format          | Apache Iceberg                              | ACID transactions and table metadata |
| Technical catalog     | AWS Glue Data Catalog                       | Table discovery and metadata         |
| Orchestration         | Apache Airflow                              | Workflow scheduling and dependencies |
| Interactive analytics | Trino                                       | Distributed SQL queries              |
| Enterprise serving    | Amazon Redshift                             | BI and analytical workloads          |
| Governance            | Lake Formation and engine-specific policies | Data access control                  |
| Business metadata     | DataHub or OpenMetadata                     | Discovery, ownership and lineage     |
| Monitoring            | CloudWatch, Prometheus, Grafana             | Operational observability            |
| Consumption           | Power BI, Tableau, AI applications          | Business insights                    |

The supporting technologies are illustrative choices. Select managed services and reuse existing enterprise capabilities where justified. These are architecture and implementation fragments, not a deployable platform or a measured benchmark. Pin engine/connector versions, configure catalogs, identities, schemas and storage, and test the exact combinations before production use.

## 3. What would be the responsibility of each component?

### 3.1 Apache Kafka — Event ingestion and distribution

Kafka acts as the central event-streaming backbone of the platform.

Its responsibilities include:

- Receiving application events.
- Receiving CDC events from transactional databases.
- Decoupling producers from consumers.
- Buffering data during downstream failures.
- Supporting multiple independent consumers.
- Supporting event replay within configured retention.
- Preserving ordering within individual partitions.
- Absorbing temporary differences between ingestion and processing throughput.

### Example

An e-commerce enterprise produces the following Kafka topics:

```text
cdc.postgres.customers
cdc.postgres.orders
cdc.postgres.payments

events.website.clickstream
events.mobile.sessions
events.inventory.updated
events.shipments.updated
```

Multiple applications can consume the same topic independently.

Each consumer group maintains its own offsets, so the data lake consumer can process events independently of fraud detection or notifications.

### Production configuration

| Configuration            | Illustrative starting point |
| ------------------------ | --------------------------- |
| Replication factor       | 3                           |
| Producer acknowledgments | `all`                       |
| Minimum in-sync replicas | 2                           |
| Producer idempotence     | Enabled                     |
| Event retention          | 7–14 days                   |
| Serialization            | Avro or Protobuf            |
| Schema management        | Schema Registry             |
| Partition key            | Business entity identifier  |
| Encryption               | TLS and encryption at rest  |
| Availability             | Multiple availability zones |

These values must be adjusted based on throughput, availability requirements, recovery objectives, and event sizes.

### What Kafka should not do

Kafka should not be treated as the primary analytical database or the permanent historical archive of the enterprise.

Kafka is optimized for event distribution and sequential consumption, not arbitrary historical SQL queries.

### 3.2 Apache Spark — Distributed data processing

Spark is the primary processing engine for large-scale data transformations.

### Batch responsibilities

Spark would perform historical processing, data cleansing, large joins, aggregations, dimensional modeling, deduplication, data reconciliation, historical backfills, and machine learning feature engineering.

For example:

[data-warehouse-diagram:enterprise-platform-spark-batch]

### Streaming responsibilities

Spark Structured Streaming would handle:

- Kafka event consumption.
- Event deserialization.
- Streaming validation.
- Event-time processing.
- Stateful aggregations.
- Duplicate event handling.
- Streaming enrichment.
- CDC processing.
- Incremental writes to Iceberg.

### Deployment strategy

| Workload             | Deployment option                                      |
| -------------------- | ------------------------------------------------------ |
| Continuous streaming | Long-running EMR or supported managed Spark deployment |
| Scheduled batch      | EMR Serverless or transient EMR                        |
| Historical backfills | Temporary dedicated compute                            |
| Development          | Small isolated Spark environments                      |
| Table maintenance    | Scheduled Spark jobs                                   |

I would avoid running all batch, streaming, and backfill workloads on one shared Spark cluster because a resource-intensive backfill could affect critical streaming freshness SLAs.

### 3.3 Apache Iceberg — Unified analytical table format

Apache Iceberg provides a transactional table abstraction over data files stored in object storage.

A distinction that is important in interviews:

- **Amazon S3 stores the physical files.**
- **Parquet is the file format.**
- **Iceberg is the table format.**
- **AWS Glue is the technical catalog.**
- **Spark and Trino are processing and query engines.**

[data-warehouse-diagram:enterprise-platform-storage-stack]

### Iceberg responsibilities

Iceberg provides:

- Atomic table commits and consistent snapshots.
- Schema evolution.
- Partition evolution.
- Snapshot isolation for readers.
- Time travel.
- Rollback to retained snapshots.
- Metadata-based file pruning.
- Row-level changes through compatible engines.
- Concurrent operations using optimistic concurrency controls.
- Multi-engine access to shared datasets.

This allows Spark to write a table and Trino to query that same table without requiring a second copy of the data.

### Example

```sql
CREATE TABLE glue_catalog.silver.orders_current (
    order_id BIGINT,
    customer_id BIGINT,
    order_date DATE,
    region STRING,
    currency STRING,
    amount DECIMAL(18, 2),
    net_amount DECIMAL(18, 2),
    status STRING,
    is_deleted BOOLEAN,
    source_sequence DECIMAL(38, 0),
    updated_at TIMESTAMP
)
USING iceberg
PARTITIONED BY (days(order_date))
TBLPROPERTIES ('format-version' = '2', 'write.format.default' = 'parquet');
```

The same table can be exposed through Spark, Trino, and compatible warehouse integrations, subject to their supported Iceberg features.

### Production considerations

Iceberg tables require lifecycle maintenance:

| Maintenance operation   | Purpose                          |
| ----------------------- | -------------------------------- |
| Data file compaction    | Combine small files              |
| Manifest rewriting      | Reduce query planning overhead   |
| Snapshot expiration     | Remove obsolete snapshots        |
| Orphan file cleanup     | Remove unreferenced files        |
| Delete-file maintenance | Reduce row-level delete overhead |
| Statistics collection   | Improve query optimization       |

Frequent streaming commits can create large numbers of files, manifests, and snapshots. These maintenance operations must be designed into the platform rather than introduced only after performance degradation.

[data-warehouse-diagram:enterprise-platform-maintenance]

### 3.4 Apache Airflow — Workflow orchestration

Airflow is the control plane for finite data workflows.

Its responsibilities include:

- Scheduling batch pipelines.
- Managing task dependencies.
- Submitting Spark jobs.
- Running warehouse SQL transformations.
- Executing data quality checks.
- Coordinating historical backfills.
- Scheduling Iceberg maintenance.
- Managing retries and failure notifications.
- Publishing validated datasets.
- Tracking pipeline execution.

### Example DAG

[data-warehouse-diagram:enterprise-platform-orchestration]

### What Airflow should not do

Airflow should not process millions of records inside Python operators or act as the continuous stream-processing engine.

It should submit and monitor jobs running in the appropriate processing systems. Kafka Connect and long-running Spark streaming jobs should have their own deployment, supervision, and recovery mechanisms.

Airflow is designed primarily for finite, batch-oriented workflows rather than continuously running streaming applications.

### 3.5 Trino — Interactive distributed SQL engine

Trino is a distributed SQL engine that can query data across multiple storage systems.

Its responsibilities include:

- Interactive SQL queries on Iceberg.
- Ad hoc data exploration.
- Data engineering investigations.
- Cross-system federated queries.
- Data lake analytics.
- Read-oriented analytical workloads.
- Providing SQL access without loading every dataset into a warehouse.

### Example

```sql
SELECT c.customer_segment, o.currency,
       COUNT(*) AS total_orders, SUM(o.net_amount) AS net_revenue
FROM iceberg.gold.fact_orders o
JOIN iceberg.gold.dim_customer c ON o.customer_key = c.customer_key
WHERE o.order_date >= DATE '2026-01-01'
GROUP BY c.customer_segment, o.currency;
```

Trino can query Iceberg data directly through its connector, catalog, and object storage integration.

It does not require all historical data to be copied into proprietary warehouse storage.

### Production considerations

Trino should have workload management for different classes of users:

| Workload                        | Resource priority |
| ------------------------------- | ----------------- |
| Critical interactive analytics  | High              |
| Data analyst exploration        | Medium            |
| Data engineering investigations | Medium            |
| Large historical queries        | Low               |
| Uncontrolled ad hoc queries     | Restricted        |

I would configure resource groups, query timeouts, memory limits, concurrency limits, and query auditing.

### 3.6 Cloud data warehouse — Enterprise analytical serving

The cloud data warehouse serves workloads that benefit from a managed, optimized analytical environment.

Examples include:

- Executive dashboards.
- Financial reporting.
- Regulatory reporting.
- High-concurrency BI.
- Department-specific data marts.
- Frequently accessed aggregate tables.
- Predictable business reporting SLAs.
- Warehouse-native semantic and analytical capabilities.

For example:

[data-warehouse-diagram:enterprise-platform-warehouse-serving]

The warehouse should not automatically contain a complete copy of the data lake.

Instead, it should contain selected datasets where physical materialization provides a measurable performance, concurrency, security, or operational benefit.

## 4. How would you implement batch and streaming ingestion?

I would implement a common ingestion framework supporting both batch and streaming workloads, with standardized metadata, schema validation, error handling, observability, and recovery mechanisms.

The ingestion mechanism may differ, but both approaches should converge on the same governed storage layer.

### 4.1 Batch ingestion architecture

Batch ingestion is suitable for sources that do not require immediate processing or do not expose continuous changes.

Typical sources include ERP exports, SFTP files, third-party APIs, CSV files, historical database extracts, and external vendor feeds.

[data-warehouse-diagram:enterprise-platform-batch-ingest]

### Implementation steps

1. Airflow triggers the ingestion pipeline according to its schedule.
2. Extract records from the source system using a suitable connector.
3. Store original files in S3 when required for auditing or recovery.
4. Validate file completeness, schema, and checksums.
5. Execute a Spark ingestion job.
6. Add standardized ingestion metadata.
7. Write records into Bronze Iceberg tables.
8. Reconcile source and target counts.
9. Update the ingestion control table.
10. Trigger downstream transformations.

### Incremental batch extraction

Instead of extracting the entire source table daily, use a bounded incremental query.

```sql
SELECT *
FROM orders
WHERE updated_at >= :previous_watermark
  AND updated_at < :current_watermark;
```

The ingestion framework should maintain a control table.

| Pipeline  | Previous watermark | Current watermark | Status  |
| --------- | ------------------ | ----------------- | ------- |
| orders    | 10:00              | 11:00             | SUCCESS |
| customers | 09:00              | 10:00             | SUCCESS |
| payments  | 10:00              | 11:00             | FAILED  |

The watermark must advance only after successful target publication.

However, timestamp-based extraction can miss hard deletes, backdated updates, and transactions that commit after the extraction boundary. I would use overlapping extraction windows, deterministic deduplication, and source-consistent boundaries where appropriate. For transactional tables that require complete change history, log-based CDC is preferable.

### 4.2 Streaming ingestion architecture

Streaming ingestion would use Kafka as the event transport and Spark Structured Streaming as the processing engine.

[data-warehouse-diagram:enterprise-platform-stream-ingest]

### Example Spark streaming pipeline

```python
from pyspark.sql.functions import col, current_timestamp, lit

kafka_df = (
    spark.readStream.format("kafka")
    .option("kafka.bootstrap.servers", kafka_servers)
    .option("subscribe", "cdc.postgres.orders")
    .option("startingOffsets", "earliest")
    .option("failOnDataLoss", "true")
    .option("includeHeaders", "true")
    .load()
)
bronze_df = kafka_df.select(
    col("key").alias("event_key"), col("value").alias("event_payload"),
    col("headers").alias("event_headers"),
    col("topic"), col("partition"), col("offset"),
    lit("production-kafka-a").alias("source_cluster"),
    lit("orders-topic-v1").alias("topic_generation"),
    col("timestamp").alias("kafka_timestamp"),
    current_timestamp().alias("ingestion_timestamp"),
)
query = (
    bronze_df.writeStream.format("iceberg").outputMode("append")
    .trigger(processingTime="1 minute")
    .option("checkpointLocation", "s3://enterprise-checkpoints/orders-cdc/")
    .toTable("glue_catalog.bronze.orders_cdc")
)
```

The repaired job appends original Kafka key/value bytes plus headers and provenance to a precreated compatible Bronze Iceberg table. Configure authentication, the Glue catalog and checkpoint ownership; run one active query per checkpoint. The one-minute trigger is illustrative and does not establish a freshness SLA. startingOffsets applies when initializing a new query; preserve the established checkpoint for recovery and investigate failOnDataLoss errors rather than silently skipping retained history. Validation/quarantine and CDC normalization are downstream stages, not implemented by this raw byte-preservation snippet. [Iceberg streaming writes](https://iceberg.apache.org/docs/latest/spark-structured-streaming/).

### Why preserve Kafka metadata?

The combination of topic, partition, and offset identifies a Kafka record within a particular topic incarnation.

It helps with replay, auditing, duplicate detection, investigating missing records, and establishing processing boundaries.

However, the same source database change can be published more than once at different Kafka offsets. Therefore, Kafka metadata alone is insufficient for identifying duplicate source-level changes.

[data-warehouse-diagram:enterprise-platform-source-identity]

### 4.3 Batch versus streaming ingestion

| Characteristic       | Batch                               | Streaming                       |
| -------------------- | ----------------------------------- | ------------------------------- |
| Processing frequency | Hourly or daily                     | Continuous or micro-batch       |
| Latency              | Minutes to hours                    | Seconds to minutes              |
| Input                | Files or bounded extracts           | Kafka events                    |
| State management     | Watermarks and control tables       | Checkpoints and streaming state |
| Infrastructure       | On-demand compute                   | Often long-running compute      |
| Failure recovery     | Rerun a batch                       | Resume or replay events         |
| Cost                 | Generally lower for infrequent data | Higher baseline operating cost  |
| Complexity           | Lower                               | Higher                          |
| Example              | Daily ERP reference data            | Payment transactions            |

I would not implement streaming for every dataset.

If a business team consumes a report once per day, implementing a continuous pipeline for that report increases operating costs without necessarily providing business value.

### 4.4 Metadata-driven ingestion framework

Rather than develop a separate application for every source table, I would build a reusable configuration-driven ingestion framework.

```yaml
pipeline_name: orders_cdc

source:
  type: kafka
  topic: cdc.postgres.orders
  format: avro

target:
  catalog: glue_catalog
  database: bronze
  table: orders_cdc

processing:
  mode: streaming
  trigger_interval: 1 minute

schema:
  registry_subject: orders-value
  compatibility: backward

data_quality:
  required_fields:
    - order_id
    - operation

  invalid_record_action: quarantine

sla:
  freshness_minutes: 5

checkpoint:
  location: s3://enterprise-checkpoints/orders-cdc/
```

This YAML is an application-owned configuration contract, not native Spark or Debezium configuration. The framework must validate and version it. Required order_id/operation checks apply after connector-specific decoding and normalization; retain valid delete keys even when the Debezium after image is null. Tombstone messages with a null Kafka value are distinct from source delete events. The raw Bronze stage preserves them for the approved downstream handling.

### Benefits

- Faster onboarding of new data sources.
- Consistent logging and error handling.
- Reduced code duplication.
- Standardized monitoring.
- Centralized configuration.
- Easier testing and deployment.

For an enterprise with hundreds of tables, reusable pipelines generally provide much greater operational value than hundreds of independently implemented ingestion applications.

## 5. Where would CDC events be stored?

I would store CDC data at three different levels, each serving a distinct purpose.

[data-warehouse-diagram:enterprise-platform-cdc-retention]

Retention periods are illustrative and must comply with business and regulatory requirements.

### 5.1 CDC capture using Debezium

Debezium provides source-specific change capture for supported databases. Configure transaction, snapshot, source-log retention and connector recovery semantics for the actual source; the simplified envelope below is illustrative rather than a complete connector wire schema.

| Database   | Change capture mechanism                       |
| ---------- | ---------------------------------------------- |
| PostgreSQL | Write-Ahead Log through logical decoding       |
| MySQL      | Binary log                                     |
| Oracle     | Redo logs through supported capture mechanisms |
| SQL Server | SQL Server CDC change tables                   |

Debezium connectors publish change records into Kafka, commonly through Kafka Connect.

Consider an order initially created with an amount of ₹5,000 and subsequently updated to ₹7,000.

A simplified Debezium update event might look like:

```json
{
  "before": {
    "order_id": 101,
    "amount": 5000,
    "status": "PENDING"
  },
  "after": {
    "order_id": 101,
    "amount": 7000,
    "status": "COMPLETED"
  },
  "source": {
    "db": "commerce",
    "table": "orders",
    "lsn": 985120
  },
  "op": "u",
  "ts_ms": 1797148800000
}
```

Actual source metadata differs by database connector.

Typical Debezium operation codes include:

| Operation | Meaning       |
| --------- | ------------- |
| `c`       | Create        |
| `u`       | Update        |
| `d`       | Delete        |
| `r`       | Snapshot read |

### 5.2 Store the original CDC history in Bronze

The Bronze layer should preserve the source events without collapsing all changes into the latest record.

Example:

| Order ID | Operation | Amount | Status    | Source sequence |
| -------- | --------- | ------ | --------- | --------------- |
| 101      | Insert    | ₹5,000 | PENDING   | 100             |
| 101      | Update    | ₹7,000 | COMPLETED | 105             |
| 102      | Insert    | ₹3,000 | PENDING   | 110             |
| 101      | Delete    | —      | —         | 115             |

This allows the enterprise to reconstruct historical states, replay failed transformations, audit changes, and recover even after Kafka retention has expired.

I would retain source metadata, before and after images where available and permitted, source transaction identifiers, Kafka metadata, schema versions, and ingestion timestamps.

Kafka compaction can be useful for topics intended to retain the latest value per key. However, it should not be the sole mechanism for retaining complete CDC history because intermediate changes can be removed.

### 5.3 Maintain the latest state in Silver

The Silver layer maintains the latest valid state of each business entity.

```text
silver.orders_current
silver.customers_current
silver.payments_current
```

For the previous CDC example:

| Order ID | Amount | Status  | Is deleted | Sequence |
| -------- | ------ | ------- | ---------- | -------- |
| 101      | —      | —       | True       | 115      |
| 102      | ₹3,000 | PENDING | False      | 110      |

A consumer-facing view can exclude deleted records.

```sql
-- Spark-session example; provision equivalent consumer views per serving engine.
CREATE OR REPLACE TEMP VIEW orders_active AS
SELECT * FROM glue_catalog.silver.orders_current
WHERE is_deleted = false;
```

Keeping deletion markers in the state table prevents delayed older events from accidentally recreating deleted records.

[data-warehouse-diagram:enterprise-platform-tombstones]

### 5.4 Apply CDC using Iceberg MERGE

First, deduplicate incoming changes so that only the newest source change for each primary key is applied to the current-state table.

```sql
-- Requires prior key, operation, equal-version consistency and after-image validation.
CREATE OR REPLACE TEMP VIEW latest_changes AS
SELECT * FROM (
    SELECT *, ROW_NUMBER() OVER (
        PARTITION BY order_id ORDER BY source_sequence DESC
    ) AS rn
    FROM incoming_changes
) AS ranked
WHERE rn = 1;
```

Then execute an Iceberg `MERGE` through Spark SQL.

```sql
MERGE INTO glue_catalog.silver.orders_current t
USING latest_changes s ON t.order_id = s.order_id
WHEN MATCHED AND s.source_sequence > t.source_sequence
THEN UPDATE SET
    t.customer_id = CASE WHEN s.operation = 'd' THEN NULL ELSE s.customer_id END,
    t.order_date = CASE WHEN s.operation = 'd' THEN NULL ELSE s.order_date END,
    t.region = CASE WHEN s.operation = 'd' THEN NULL ELSE s.region END,
    t.currency = CASE WHEN s.operation = 'd' THEN NULL ELSE s.currency END,
    t.amount = CASE WHEN s.operation = 'd' THEN NULL ELSE s.amount END,
    t.net_amount = CASE WHEN s.operation = 'd' THEN NULL ELSE s.net_amount END,
    t.status = CASE WHEN s.operation = 'd' THEN NULL ELSE s.status END,
    t.is_deleted = (s.operation = 'd'),
    t.source_sequence = s.source_sequence,
    t.updated_at = s.updated_at
WHEN NOT MATCHED THEN
    INSERT (order_id, customer_id, order_date, region, currency, amount, net_amount, status, is_deleted, source_sequence, updated_at)
    VALUES (s.order_id,
        CASE WHEN s.operation = 'd' THEN NULL ELSE s.customer_id END,
        CASE WHEN s.operation = 'd' THEN NULL ELSE s.order_date END,
        CASE WHEN s.operation = 'd' THEN NULL ELSE s.region END,
        CASE WHEN s.operation = 'd' THEN NULL ELSE s.currency END,
        CASE WHEN s.operation = 'd' THEN NULL ELSE s.amount END,
        CASE WHEN s.operation = 'd' THEN NULL ELSE s.net_amount END,
        CASE WHEN s.operation = 'd' THEN NULL ELSE s.status END,
        s.operation = 'd', s.source_sequence, s.updated_at);
```

The repaired DDL, active-row view and MERGE share one Spark Silver schema, including the date, region, currency, net amount, delete marker and source version required later. The sequence is a validated DECIMAL(38,0) illustration for one logical source namespace; derive a total per-key order from the correct log position, transaction event ordinal and source generation. Do not concatenate numbers ambiguously, use event arrival time, or compare unrelated source epochs. Composite ordering can instead require separately typed components.

Before ranking or writing, reject missing keys/versions, unknown operations, inconsistent equal-version payloads and invalid live after-images; validate existing target key uniqueness and versions. Upserts require a complete normalized after-image with approved currency/net-amount semantics. Deletes need only the key, valid newer sequence and normalized change timestamp: the example clears mutable fields and retains a minimal tombstone. It also inserts a tombstone when a delete arrives before its create. Equal versions must already have matching business payloads. The examples assume coordinated write ownership; an unguarded retry loop is insufficient. The view shown is a Spark-session illustration, with consumer views and authorization provisioned separately in each serving engine. [Iceberg MERGE requirements](https://iceberg.apache.org/docs/latest/spark-writes/).

### Why compare source sequences?

Suppose the following events arrive:

| Arrival order | Source sequence | Amount |
| ------------- | --------------- | ------ |
| First         | 105             | ₹7,000 |
| Second        | 100             | ₹5,000 |
| Third         | 105             | ₹7,000 |

Without sequence validation, the second event could overwrite newer data.

With sequence validation, only events newer than the stored state are applied.

[data-warehouse-diagram:enterprise-platform-cdc-ordering]

### Important considerations

For current-state tables, retaining only the final change per key in a micro-batch may be sufficient if events contain complete required state. For SCD Type 2, auditing, and historical reconstruction, every relevant intermediate change must be preserved and processed appropriately.

Source-specific handling is also necessary for partial update images, snapshot events, transaction boundaries, and primary-key changes.

### 5.5 How would you guarantee reliable CDC processing?

I would implement source-level idempotency rather than assume that Kafka and Spark automatically guarantee end-to-end exactly-once behavior.

| Failure scenario                | Recovery mechanism                            |
| ------------------------------- | --------------------------------------------- |
| Debezium restarts               | Resume from stored source offsets             |
| Kafka consumer fails            | Resume from checkpointed progress             |
| Spark fails before committing   | Reprocess incomplete micro-batch              |
| Spark fails after target commit | Idempotent target processing                  |
| Events arrive out of order      | Source sequence validation                    |
| Duplicate source events         | Source event identity and deduplication       |
| Kafka retention expires         | Replay retained Bronze events                 |
| Source transaction logs expire  | Consistent partial or full resnapshot         |
| Backfill overlaps live CDC      | Sequence-aware writes and isolated processing |

Spark's `foreachBatch` provides at-least-once write guarantees by default. Additional sink-side controls are required to make custom writes idempotent.

I would also avoid writing to multiple independent target systems inside a single streaming operation while assuming those writes constitute one atomic transaction.

Iceberg table commits are atomic at the table level, but a successful commit to one table does not automatically guarantee a successful commit to another table or the warehouse.

## 6. Where would business transformations be executed?

I would implement a layered transformation architecture using Bronze, Silver, and Gold Iceberg tables.

[data-warehouse-diagram:enterprise-platform-layers]

### 6.1 Bronze — Minimal transformations

Bronze ingestion should retain source fidelity.

Typical operations include serialization and deserialization, adding ingestion metadata, basic schema checks, routing corrupt records to quarantine, and preserving original event payloads.

I would avoid applying financial calculations or complex business rules at this layer because those rules may change later.

### 6.2 Silver — Technical and domain transformations

Spark would be the primary engine for Silver transformations.

Examples include:

- Standardizing date formats and time zones.
- Converting data types.
- Removing duplicate records.
- Applying CDC updates and deletes.
- Validating mandatory fields.
- Resolving source-system identifiers.
- Standardizing currency and country codes.
- Masking or tokenizing sensitive fields.
- Implementing slowly changing dimensions.
- Enforcing domain-level quality rules.

For example:

[data-warehouse-diagram:enterprise-platform-identity]

This creates conformed entities that can be reused across business domains.

### 6.3 Gold — Business transformations

Gold tables represent certified, business-ready data products.

Examples:

| Data product               | Grain                             |
| -------------------------- | --------------------------------- |
| `fact_orders`              | One row per order                 |
| `fact_order_items`         | One row per order item            |
| `fact_payments`            | One row per payment transaction   |
| `dim_customer`             | One row per customer version      |
| `daily_sales`              | One row per date and sales region |
| `monthly_customer_revenue` | One row per customer and month    |

For example:

```sql
SELECT order_date, region, currency,
       COUNT(*) AS completed_orders, SUM(net_amount) AS net_revenue
FROM glue_catalog.silver.orders_current
WHERE status = 'COMPLETED' AND is_deleted = false
GROUP BY order_date, region, currency;
```

The revised query groups by currency so it does not add unlike monetary units. Accepted live order rows must have valid non-null amount and net_amount values; unknown financial inputs require a failed quality check or quarantine rather than a partial SUM presented as certified revenue. net_amount is an approved derived business field, not inferred from the simplified Debezium envelope. Reconstruct intermediate changes separately for SCD2 and financial history; the current-state MERGE intentionally collapses versions.

### 6.4 Should all transformations execute in Spark?

No. I would choose the engine according to workload characteristics while assigning a single implementation owner for each business transformation.

| Transformation                    | Preferred engine                |
| --------------------------------- | ------------------------------- |
| Large raw data cleansing          | Spark                           |
| Multi-terabyte joins              | Spark or benchmarked SQL engine |
| Streaming transformations         | Spark Structured Streaming      |
| CDC MERGE into Iceberg            | Spark                           |
| Historical backfills              | Spark                           |
| Complex stateful processing       | Spark                           |
| Interactive SQL exploration       | Trino                           |
| Lightweight analytical SQL        | Trino or warehouse              |
| Warehouse-specific serving tables | Warehouse-native SQL            |
| Materialized dashboard aggregates | Cloud warehouse                 |
| ML feature engineering            | Spark                           |

For example, copying 10 TB of Iceberg data into Redshift solely to perform a transformation may be unnecessary if Spark can efficiently process the data in place.

Conversely, if a transformation involves two small tables already present in Redshift, moving them into Spark for processing introduces unnecessary data movement.

[data-warehouse-diagram:enterprise-platform-engine-choice]

### 6.5 Where should business logic reside?

Business logic should be managed in version-controlled transformation models, not independently recreated in Spark jobs, Trino queries, Redshift procedures, and BI dashboards.

For example:

```text
Business metric: Net Revenue

Definition:
Gross sales
- Discounts
- Returns
- Refunds

Excludes:
Cancelled orders
Indirect taxes

Owner:
Finance Analytics

Version:
3.1
```

The metric definition should be reviewed, tested, documented, and exposed through a certified Gold dataset or semantic layer.

If the metric changes, the enterprise updates its canonical definition rather than modifying dozens of independent dashboards.

## 7. Which component would serve interactive analytical queries?

I would support two analytical serving paths:

- Trino for direct lakehouse queries and flexible data exploration.
- A cloud data warehouse for managed, performance-sensitive enterprise BI.

These engines have overlapping capabilities, so their coexistence must be justified by actual workload requirements.

### 7.1 Trino for lakehouse analytics

Trino is particularly useful when analysts need to access large historical datasets without physically moving them into another storage system.

For example:

```sql
WITH spending AS (
    SELECT customer_id, currency, SUM(net_amount) AS net_spend_since_2020
    FROM iceberg.gold.fact_orders
    WHERE order_date >= DATE '2020-01-01'
    GROUP BY customer_id, currency
), ranked AS (
    SELECT *, ROW_NUMBER() OVER (
        PARTITION BY currency ORDER BY net_spend_since_2020 DESC, customer_id
    ) AS currency_rank
    FROM spending
)
SELECT customer_id, currency, net_spend_since_2020, currency_rank
FROM ranked WHERE currency_rank <= 100
ORDER BY currency, currency_rank;
```

The queries read certified one-row-per-order facts with approved net amounts, group monetary results by currency and name the date-bounded measure explicitly. The customer query returns up to one hundred ranked customers per currency since 2020; it is not lifetime spend before 2020 or a currency-converted global ranking. Validate non-null approved financial fields and unique stored customer-version keys before joins and aggregation. These queries can operate directly on Iceberg data stored in S3.

Other examples include investigating data discrepancies, analyzing raw application logs, exploring historical transactions, performing federated joins, and supporting natural-language-to-SQL applications through a governed read-only interface.

### 7.2 Warehouse for predictable enterprise BI

Consider an executive dashboard used by 2,000 employees, with hundreds of concurrent users during business hours.

The dashboard requires:

| Requirement        | Illustrative SLA                 |
| ------------------ | -------------------------------- |
| Dashboard response | Under 3 seconds at p95           |
| Data freshness     | Under 15 minutes                 |
| Peak concurrency   | 300 queries                      |
| Availability       | 99.9%                            |
| Security           | Department-level access controls |

A dedicated cloud warehouse may be preferable when workload isolation, materialized aggregates, result caching, managed scaling, and BI integrations provide measurable benefits.

### 7.3 Three warehouse integration options

[data-warehouse-diagram:enterprise-platform-serving-options]

I would begin with direct access and introduce selective materialization when measurements justify it.

Redshift can query Glue-cataloged Iceberg tables, and supported deployments also offer Iceberg writes. Verify instance/serverless, table-format and feature restrictions rather than assuming identical behavior across every deployment. Keep write ownership deliberate even where multiple engines support writes. [Redshift Iceberg integration](https://docs.aws.amazon.com/prescriptive-guidance/latest/apache-iceberg-on-aws/working-with-iceberg-tables-by-using-amazon-redshift.html).

### 7.4 Trino versus cloud warehouse

| Characteristic            | Trino                                         | Cloud warehouse                      |
| ------------------------- | --------------------------------------------- | ------------------------------------ |
| Direct open lake access   | Core use case                                 | Platform dependent                   |
| Federated querying        | Strong                                        | Platform dependent                   |
| Native managed storage    | Generally external storage through connectors | Available                            |
| Infrastructure management | Self-managed or managed offering              | Generally managed                    |
| High-concurrency BI       | Requires appropriate sizing and tuning        | Often strong                         |
| Historical exploration    | Strong                                        | Strong, with workload-dependent cost |
| Materialized serving      | Connector dependent                           | Native capabilities                  |
| Vendor portability        | Generally higher                              | Platform dependent                   |

**My design decision:** Trino would serve broad, flexible lakehouse analytics, while Redshift would serve curated workloads that benefit from warehouse-native optimization.

If one engine can meet both sets of requirements economically, I would eliminate the other.

## 8. How would you maintain a single source of truth?

A single source of truth does not necessarily mean that the enterprise has only one physical copy of every record.

It means that every business entity and metric has a clearly defined authoritative representation, with controlled downstream derivatives.

I would implement this at five levels.

### 8.1 Establish Iceberg as the canonical analytical storage layer

The Iceberg lakehouse would contain the authoritative analytical datasets.

| Dataset                       | Authoritative location |
| ----------------------------- | ---------------------- |
| Raw order change history      | Bronze Iceberg         |
| Latest analytical order state | Silver Iceberg         |
| Historical customer versions  | Silver Iceberg         |
| Certified sales fact          | Gold Iceberg           |
| Certified revenue metrics     | Gold / Semantic layer  |
| Executive dashboard mart      | Derived Redshift table |

The transactional database remains the operational system of record. Iceberg becomes the canonical analytical representation.

Redshift serving tables should be treated as reproducible derivatives rather than independent authoritative datasets.

[data-warehouse-diagram:enterprise-platform-authority]

Multiple consumers access the same authoritative data product, either directly or through controlled derivatives.

### 8.2 Establish a common technical catalog

Spark, Trino, and Redshift should discover the same Iceberg tables through a supported shared catalog integration.

[data-warehouse-diagram:enterprise-platform-catalog]

The catalog provides consistent table discovery, schema information, table identifiers, and access to current Iceberg metadata.

I would avoid maintaining independent Hive metastores and separate catalog registrations for the same physical Iceberg table.

Multiple independent catalogs managing the same table location can create inconsistent metadata pointers and conflicting commits.

### 8.3 Implement explicit write ownership

Although several engines may support Iceberg writes, unrestricted multi-engine writing increases operational complexity.

| Table                   | Authorized writer              | Other consumers |
| ----------------------- | ------------------------------ | --------------- |
| Bronze CDC              | Spark ingestion framework      | Read-only       |
| Silver current state    | Spark CDC framework            | Read-only       |
| Gold sales fact         | Sales transformation pipeline  | Read-only       |
| Gold customer dimension | Customer domain pipeline       | Read-only       |
| Redshift finance mart   | Warehouse publication pipeline | Read-only       |

This avoids situations where Spark, Trino, and Redshift independently apply different business rules to the same table.

Multiple coordinated writers may be justified in some workloads, but they require compatible commit semantics, conflict handling, and tested interoperability.

### 8.4 Implement a centralized semantic layer

Suppose Finance defines revenue differently from Sales.

| Department | Calculation                       | Reported value |
| ---------- | --------------------------------- | -------------- |
| Sales      | Total order amount                | ₹1.20 crore    |
| Finance    | Sales minus discounts and refunds | ₹1.05 crore    |
| Operations | Completed order value             | ₹1.10 crore    |

These may all be legitimate metrics, but they should not all be called simply “revenue.”

The semantic layer should define:

```yaml
metrics:
  - name: gross_sales
    aggregation: sum
    expression: gross_amount

  - name: net_revenue
    aggregation: sum
    expression: net_amount
    owner: finance

  - name: completed_order_value
    aggregation: sum
    expression: order_amount
    filter: status = 'COMPLETED'
```

Each metric must have a defined grain, formula, dimensions, time semantics, ownership, and version.

A semantic layer also prevents AI applications and natural-language query systems from generating conflicting business calculations.

### 8.5 Maintain consistency between Iceberg and warehouse tables

Suppose the canonical Iceberg fact table contains 100 million records, with approximately 500,000 changes every hour.

Instead of reloading 100 million records every hour, the warehouse publication framework would synchronize only the necessary inserts, updates, and deletes.

The framework should maintain a publication control table.

| Dataset       | Source snapshot | Publication ID | Warehouse status |
| ------------- | --------------- | -------------- | ---------------- |
| fact_sales    | 981005          | PUB-1001       | SUCCESS          |
| dim_customer  | 981012          | PUB-1002       | SUCCESS          |
| fact_payments | 981015          | PUB-1003       | FAILED           |

### Synchronization process

1. Identify the last successfully published source boundary.
2. Determine the changes up to a new consistent boundary.
3. Load changes into warehouse staging tables.
4. Validate schema and deduplicate staged changes.
5. Apply inserts, updates, and deletes transactionally.
6. Reconcile source and target totals.
7. Record the published source snapshot or watermark.
8. Expose the validated warehouse data to consumers.

An Iceberg snapshot ID identifies a table snapshot but should not be treated as a monotonically increasing business sequence.

Also, ordinary incremental append scans are not sufficient for tables containing updates and deletes. Such tables require an appropriate changelog mechanism, explicit change tables, CDC-based publication, or affected-partition reconciliation.

[data-warehouse-diagram:enterprise-platform-publication]

### 8.6 Maintain consistency across multiple tables

Iceberg commits are atomic at the table level, not automatically across a collection of independent tables.

Consider:

```text
fact_orders       → Published at 10:00
dim_customer      → Published at 10:05
fact_payments     → Published at 09:55
```

A financial dashboard joining these tables could observe inconsistent business states.

For critical reporting, I would introduce a publication manifest:

```yaml
publication_id: FINANCE_2026_12_13_1000

datasets:
  fact_orders:
    snapshot_id: 891100

  dim_customer:
    snapshot_id: 891105

  fact_payments:
    snapshot_id: 891108

business_cutoff: "2026-12-13T10:00:00Z"

validation_status: passed
publication_status: published
```

Consumers requiring repeatable results would use the approved publication boundary through supported snapshot reads, versioned datasets, or transactionally published serving tables.

The manifest describes an approved read boundary; it does not create a cross-table transaction or prove business consistency by itself. Validate source-cut completeness and cross-table reconciliation before publication, ensure each consumer actually reads the pinned table versions or an atomically published serving cut, and retain/tag all referenced snapshots through the publication lifetime. A snapshot that merely committed later can still omit required source changes or include events outside the intended business cutoff.

[data-warehouse-diagram:enterprise-platform-multi-table]

## 9. How would you implement governance and metadata management?

Enterprise governance must cover the complete data lifecycle, from source ingestion to analytical consumption.

I would divide governance into technical metadata, business metadata, security, lineage, data quality, and lifecycle management.

[data-warehouse-diagram:enterprise-platform-governance]

### 9.1 Technical metadata management

I would use AWS Glue Data Catalog as the primary technical catalog for lakehouse tables.

Technical metadata includes:

| Metadata                | Example                       |
| ----------------------- | ----------------------------- |
| Table name              | `gold.fact_sales`             |
| Schema                  | Column names and data types   |
| Partition specification | Month of order date           |
| Table format            | Iceberg V2                    |
| Storage location        | S3 table directory            |
| Metadata location       | Current Iceberg metadata file |
| Data owner              | Sales data engineering team   |
| Classification          | Confidential                  |
| Retention policy        | Seven years, if required      |

Glue stores catalog-level information and references to Iceberg metadata. Iceberg itself maintains the detailed snapshot, manifest, and file-level metadata.

### 9.2 Business metadata management

A technical catalog alone is not sufficient for business users.

I would introduce an enterprise metadata platform such as DataHub or OpenMetadata, or reuse an existing enterprise data catalog.

For every certified dataset, I would maintain a data contract.

```yaml
dataset: gold.fact_sales

description: >
  Certified sales transactions used for enterprise
  financial and operational reporting.

owner: sales-data-team

business_owner: finance-analytics

grain: one row per order item

primary_key:
  - order_item_id

freshness_sla: 15 minutes

classification: confidential

columns:
  net_amount:
    description: >
      Net sales amount after applicable discounts
      and allocated refunds.
    type: decimal(18,2)

  customer_id:
    classification: personal_identifier
```

The metadata platform should expose dataset discovery, ownership, business terminology, schema history, quality status, usage statistics, downstream dependencies, and certification status.

### 9.3 Centralized identity and access management

I would integrate the platform with enterprise SSO and identity groups.

For example:

| Role                   | Bronze         | Silver         | Gold             | Warehouse      |
| ---------------------- | -------------- | -------------- | ---------------- | -------------- |
| Ingestion service      | Write          | None           | None             | None           |
| Transformation service | Read           | Write          | Authorized write | None           |
| Finance analyst        | None           | Restricted     | Finance read     | Finance read   |
| Sales analyst          | None           | Restricted     | Sales read       | Sales read     |
| Data scientist         | Restricted     | Approved read  | Read             | Restricted     |
| AI application         | None           | None           | Approved read    | Approved read  |
| Platform administrator | Administrative | Administrative | Administrative   | Administrative |

Infrastructure administrators should not automatically receive unrestricted access to sensitive business data. Privileged access should be separately controlled and audited.

### 9.4 Fine-grained security

I would implement authorization at multiple layers.

| Layer           | Security mechanism                                |
| --------------- | ------------------------------------------------- |
| Network         | Private subnets, VPC endpoints, firewall controls |
| Kafka           | TLS, authentication and topic-level ACLs          |
| S3              | IAM, bucket policies, encryption                  |
| Data catalog    | Catalog permissions                               |
| Lakehouse       | Lake Formation and supported engine controls      |
| Trino           | System and catalog access-control policies        |
| Redshift        | RBAC, row-level security and masking              |
| BI applications | User identity and business access controls        |

Lake Formation supports centralized fine-grained access management for S3-backed cataloged data, in conjunction with IAM.

However, registering a table in Lake Formation does not automatically guarantee that every third-party engine enforces identical row-level or column-level policies.

I would verify each connector's authorization behavior and prevent users from bypassing security by reading underlying S3 files directly.

[data-warehouse-diagram:enterprise-platform-authorization]

### 9.5 Row-level and column-level security

Consider a multinational enterprise where analysts can only access transactions from their assigned region.

| User                  | Allowed region         |
| --------------------- | ---------------------- |
| India finance analyst | India                  |
| EU finance analyst    | Europe                 |
| US finance analyst    | United States          |
| Global CFO            | All authorized regions |

Row-level security would restrict records based on the user's assigned geography or business unit.

Column-level security would restrict sensitive fields such as customer email, phone number, government identifiers, and bank account information.

A masked customer dataset might look like:

| Customer ID | Name       | Email             | Account number   |
| ----------- | ---------- | ----------------- | ---------------- |
| 1001        | Customer A | a\*\*\*@email.com | \*\*\*\*\*\*4512 |
| 1002        | Customer B | b\*\*\*@email.com | \*\*\*\*\*\*7821 |

The same security expectations must apply whether users access data through Trino, Redshift, Spark, BI tools, or an AI application.

### 9.6 Data lineage

I would implement automated lineage collection using OpenLineage integrations and available query-engine metadata.

[data-warehouse-diagram:enterprise-platform-lineage]

OpenLineage provides integrations for Airflow and Spark that can associate transformation jobs with their input and output datasets.

Additional instrumentation may be necessary for Kafka connectors, custom transformations, and BI applications.

Lineage helps answer questions such as:

- Which dashboards will be affected if a source column changes?
- Which pipeline generated an incorrect revenue value?
- Which systems contain sensitive customer information?
- Which datasets are no longer used?
- Which upstream failure caused a downstream freshness violation?

### 9.7 Data quality management

Data quality checks should run throughout the platform.

| Layer     | Validation                                     |
| --------- | ---------------------------------------------- |
| Source    | Connectivity, schema compatibility             |
| Kafka     | Serialization, required fields                 |
| Bronze    | Record counts, event completeness              |
| Silver    | Uniqueness, nullability, referential integrity |
| Gold      | Business rules, financial reconciliation       |
| Warehouse | Source-to-target reconciliation                |
| BI        | Metric consistency and freshness               |

Example data quality query:

```sql
SELECT order_id, COUNT(*) AS record_count
FROM silver.orders_current
GROUP BY order_id
HAVING COUNT(*) > 1;
```

Any result indicates a potential uniqueness violation.

For financial data:

```text
Source transaction total:  ₹15,00,00,000
Gold transaction total:    ₹15,00,00,000
Warehouse total:           ₹15,00,00,000

Reconciliation status:     PASSED
```

The comparison must use consistent time boundaries, currency definitions, and filters.

Critical validation failures should prevent publication. Non-critical violations may be quarantined or accepted according to documented thresholds.

### 9.8 Data retention and compliance

Every dataset should have a documented retention policy.

| Data category             | Illustrative retention              |
| ------------------------- | ----------------------------------- |
| Kafka events              | 7–14 days                           |
| Raw CDC history           | 1–7 years                           |
| Application clickstream   | 90–365 days                         |
| Financial transactions    | According to applicable obligations |
| Iceberg snapshots         | 7–30 days                           |
| Temporary processing data | 1–7 days                            |
| Audit logs                | According to security requirements  |

Retention must be determined by legal, regulatory, privacy, audit, and recovery requirements rather than adopting one policy for every dataset.

For personal-data deletion requests, deleting a record from the current Iceberg snapshot is not necessarily sufficient. Historical snapshots, underlying files, Kafka retention, backups, warehouse replicas, and downstream derivatives must also be considered.

## 10. How would you monitor the entire platform?

I would implement centralized observability covering infrastructure health, pipeline execution, data freshness, data quality, query performance, security, and cost.

The most important distinction is that **infrastructure health does not guarantee data health.**

A Spark application can be running successfully while a business dashboard contains six-hour-old data.

### 10.1 Monitoring architecture

[data-warehouse-diagram:enterprise-platform-observability]

### 10.2 Component-level monitoring

| Component       | Critical metrics                                                  |
| --------------- | ----------------------------------------------------------------- |
| Kafka           | Consumer lag, throughput, under-replicated partitions, disk usage |
| Kafka Connect   | Connector state, failed tasks, source replication delay           |
| Spark Streaming | Input rate, processing rate, batch duration, state size           |
| Spark Batch     | Job duration, executor failures, shuffle, spill, skew             |
| Iceberg         | File count, average file size, snapshot count, delete files       |
| Airflow         | Failed DAGs, queue time, task duration, scheduler health          |
| Trino           | Query latency, queued queries, memory, spill, failed queries      |
| Redshift        | Query latency, queue time, utilization, storage, compute cost     |
| S3              | Storage growth, request errors, request costs                     |
| Data quality    | Duplicate rate, null rate, reconciliation differences             |

### 10.3 Monitor end-to-end data freshness

Suppose an order is created at 10:00 AM.

[data-warehouse-diagram:enterprise-platform-latency]

The hypothetical event spends two seconds source-to-Kafka, twenty-eight to Bronze, fifty to Silver, sixty to Gold and forty to warehouse publication: 180 seconds, or three minutes against a five-minute example target.

The freshness calculation is:

**End-to-end latency = consumer-visible publication time − source commit time, using valid comparable clocks.**

However, using only the maximum available source timestamp is insufficient. A newly processed event may conceal thousands of older missing records.

I would additionally monitor completeness watermarks, offset progress, source heartbeats, missing partitions, and per-domain freshness.

### 10.4 Define enterprise SLAs and SLOs

| Data product             | Freshness   | Availability target |
| ------------------------ | ----------- | ------------------- |
| Real-time payments       | 2 minutes   | 99.95%              |
| Orders                   | 5 minutes   | 99.9%               |
| Customer analytics       | 15 minutes  | 99.9%               |
| Financial reporting      | 1 hour      | 99.9%               |
| Daily management reports | Before 7 AM | 99.9%               |

These are illustrative targets, not guarantees provided by the technologies.

Each dataset should have a defined SLA owner, monitoring mechanism, escalation policy, recovery runbook, and business impact classification.

### 10.5 Example: Centralized operational dashboard

[data-warehouse-diagram:enterprise-platform-dashboard]

The supplied hypothetical dashboard reports 2.4 TB/day, 99.8% pipeline success, 125,000 Kafka records of lag against a one-hundred-thousand threshold and Trino P95 of 2.8 seconds against a five-second target. Domain freshness is payments 1.2/2 minutes, orders 3/5, customers 8/15 and inventory 12/5. Inventory freshness is breached and its lag is growing; these are illustrative observations, not live telemetry.

### 10.6 Standardized alerting

An alert should provide enough context for an engineer to investigate immediately.

```text
ALERT: DATA_FRESHNESS_SLA_BREACH

Dataset: gold.inventory_status
Pipeline: inventory_cdc
Environment: Production

Expected freshness: 5 minutes
Actual freshness: 12 minutes

Kafka lag: 125,000 records
Spark processing rate: 8,000 records/sec
Input rate: 12,000 records/sec

Probable issue: Processing throughput deficit

Owner: Inventory Data Engineering
Runbook: inventory-cdc-recovery
```

I would correlate related infrastructure and data alerts to avoid sending dozens of notifications for a single incident.

### 10.7 Monitor processing capacity and backpressure

Consider a streaming pipeline receiving 12,000 events per second but processing only 8,000 events per second.

[data-warehouse-diagram:enterprise-platform-backlog]

At twelve thousand incoming events/sec and eight thousand processed, additional backlog grows by four thousand/sec. Over ten minutes this is 2.4 million additional events, excluding existing lag.

At the default rates, the pipeline accumulates 2.4 million unprocessed events every 10 minutes.

I would investigate partition distribution, Spark executor utilization, shuffle bottlenecks, state growth, Iceberg commit latency, throttling, and downstream storage performance before blindly adding compute capacity.

## 11. How would you eliminate unnecessary infrastructure complexity?

This is one of the most important aspects of enterprise architecture.

A technology is not justified simply because it is popular or because it supports a particular feature.

Every additional component introduces infrastructure costs, deployment pipelines, security configurations, monitoring requirements, failure scenarios, upgrade dependencies, and operational ownership.

### 11.1 Assign one primary responsibility to each component

| Responsibility          | Primary component              |
| ----------------------- | ------------------------------ |
| Event transportation    | Kafka                          |
| Distributed processing  | Spark                          |
| Analytical table format | Iceberg                        |
| Physical storage        | S3                             |
| Workflow orchestration  | Airflow                        |
| Interactive lake SQL    | Trino                          |
| Enterprise BI serving   | Redshift                       |
| Technical metadata      | Shared catalog                 |
| Business metadata       | Enterprise metadata platform   |
| Monitoring              | Central observability platform |

I would avoid overlapping platforms unless there is a measurable requirement.

For example, I would not introduce Flink, Kafka Streams, and Spark Structured Streaming simultaneously unless distinct latency or processing requirements justify all three.

### 11.2 Avoid unnecessary data duplication

Consider an enterprise storing the same dataset in:

```text
Kafka
S3 raw files
Hive tables
Iceberg tables
Redshift
Snowflake
Elasticsearch
```

Each copy increases cost, security exposure, synchronization complexity, and the probability of inconsistent business results.

The preferred model is:

[data-warehouse-diagram:enterprise-platform-selective-path]

Some duplication is legitimate, including disaster recovery copies, audit history, materialized aggregates, and performance-optimized serving tables.

The objective is controlled duplication, not zero duplication.

### Storage cost illustration

[data-warehouse-diagram:enterprise-platform-copies]

For five hundred TB, three complete logical copies are 1,500 TB; one canonical copy plus ten-percent serving materialization is 550 TB. The difference is 950 TB, about 63.3 percent, assuming equal compression and excluding other retained representations.

With a 500 TB canonical dataset, reducing three full copies to one canonical dataset plus a 10% serving copy reduces logical storage from 1,500 TB to 550 TB.

Actual cost savings depend on compression, storage prices, access patterns, and infrastructure costs.

### 11.3 Use managed services where appropriate

I would prefer managed infrastructure when it provides a favorable trade-off between cost, reliability, flexibility, and operational effort.

| Self-managed option         | Managed alternative                       |
| --------------------------- | ----------------------------------------- |
| Kafka on EC2                | Amazon MSK                                |
| Persistent Spark clusters   | EMR Serverless for suitable workloads     |
| Self-managed Airflow        | Amazon MWAA                               |
| Self-managed Hive Metastore | AWS Glue Data Catalog                     |
| Custom Iceberg maintenance  | Managed table maintenance where supported |
| Provisioned warehouse       | Serverless warehouse where economical     |

Managed services reduce infrastructure responsibilities but may introduce service limitations, additional charges, and vendor dependency.

I would compare total cost of ownership, not just compute charges.

### 11.4 Avoid unnecessary streaming pipelines

Suppose the enterprise has 1,000 source tables.

An illustrative workload classification might be:

[data-warehouse-diagram:enterprise-platform-workloads]

Of one thousand hypothetical tables, fifty require real-time processing, 150 near-real-time, three hundred hourly batch and five hundred daily batch.

Only 20% of the tables in this example require real-time or near-real-time availability.

I would not deploy 1,000 continuously running Spark applications.

Instead, I would group compatible streaming workloads by domain, throughput, security boundary, and freshness requirement, and use scheduled batch compute for remaining tables.

### 11.5 Avoid unnecessary query engines

I would regularly evaluate whether both Trino and Redshift are necessary.

| Enterprise requirement            | Potential architecture          |
| --------------------------------- | ------------------------------- |
| Primarily open lake analytics     | Iceberg + Trino                 |
| Primarily traditional BI          | Iceberg + Cloud warehouse       |
| Large transformations and BI      | Spark + Iceberg + Warehouse     |
| Streaming and federated analytics | Kafka + Spark + Iceberg + Trino |
| Diverse enterprise workloads      | Full architecture, if justified |

If Redshift can efficiently query Iceberg and serve all required analytical workloads, Trino may be unnecessary.

Similarly, if Trino meets enterprise BI performance, security, and concurrency requirements, an additional warehouse may not be needed.

### 11.6 Standardize development and deployment

I would create reusable frameworks rather than one-off solutions.

```text
enterprise-data-platform/
│
├── ingestion-framework/
│   ├── batch/
│   ├── kafka/
│   └── cdc/
│
├── transformation-framework/
│   ├── silver/
│   └── gold/
│
├── orchestration/
│   ├── dag-templates/
│   └── configurations/
│
├── warehouse-publication/
│
├── data-contracts/
│
├── data-quality/
│
├── infrastructure/
│   └── terraform/
│
├── observability/
│
└── tests/
```

New pipelines should primarily require configuration, domain-specific transformation logic, and data quality rules.

Infrastructure would be managed using Infrastructure as Code, with standardized CI/CD pipelines and automated tests.

### 11.7 Standardize Iceberg interoperability

One significant challenge in multi-engine lakehouse architectures is that different versions of Spark, Trino, and cloud warehouses do not necessarily support the same Iceberg features.

I would maintain a compatibility matrix.

| Feature                | Platform requirement          |
| ---------------------- | ----------------------------- |
| Iceberg format version | Common supported version      |
| Schema evolution       | Tested across engines         |
| Partition evolution    | Tested across engines         |
| Position deletes       | Reader compatibility verified |
| Equality deletes       | Reader compatibility verified |
| Decimal precision      | Consistent behavior           |
| Timestamp semantics    | Standardized                  |
| Concurrent writes      | Controlled                    |
| Catalog authentication | Compatible and secure         |

For the reference architecture, Iceberg V2 would be a conservative starting point, subject to verification against deployed engine versions.

Newer table-format features should only be enabled after interoperability testing. AWS documentation identifies differences in Iceberg V3 support across its analytical services.

[data-warehouse-diagram:enterprise-platform-interoperability]

### 11.8 Prefer incremental processing

Repeatedly scanning complete tables increases compute consumption and network overhead.

For example:

[data-warehouse-diagram:enterprise-platform-incremental]

One hundred GB of changed input versus a ten-thousand-GB full table is ninety-nine percent less input. This is not a ninety-nine-percent guarantee for total scan, rewrite or compute cost.

Target table scans, joins, delete processing, and file rewrites can increase actual processing volume.

I would use CDC, incremental transformations, partition pruning, and incremental warehouse synchronization whenever appropriate.

## 12. Capacity planning for the unified platform

Consider a large enterprise with the following illustrative requirements.

| Requirement                          | Volume    |
| ------------------------------------ | --------- |
| Source databases                     | 50        |
| Source tables                        | 1,000     |
| Daily streaming ingestion            | 2 TB      |
| Daily batch ingestion                | 3 TB      |
| Total daily ingestion                | 5 TB      |
| Peak streaming throughput multiplier | 5x        |
| Historical lakehouse data            | 500 TB    |
| Concurrent analytical users          | 300       |
| Critical data freshness              | 5 minutes |
| Kafka retention                      | 7 days    |

### 12.1 Kafka capacity planning

Average streaming throughput:

**Average streaming payload = 2,000,000 MB / 86,400 seconds ≈ 23.148 MB/sec.**

Peak throughput at five times average:

**Five-times average peak ≈ 115.741 decimal MB/sec.**

Seven-day logical Kafka storage:

**Seven-day logical Kafka payload = two TB/day × seven = fourteen TB.**

With replication factor 3:

**Replicated Kafka payload = fourteen × three = forty-two TB.**

Assuming a target disk utilization of 70%:

**Capacity at seventy-percent utilization = forty-two / 0.7 = sixty TB.**

[data-warehouse-diagram:enterprise-platform-kafka-capacity]

At two decimal TB/day, seven days retain fourteen TB logically and forty-two TB at replication factor three. Seventy-percent disk utilization calls for sixty TB of provisioned capacity before additional overhead. Five-times average producer throughput is about 115.74 MB/sec.

Actual broker count must also account for consumer fan-out, replication traffic, partition throughput, disk bandwidth, network capacity, availability-zone failures, and broker recovery time.

### 12.2 Spark capacity planning

Suppose a benchmark establishes that one executor can sustainably process 8 MB/sec for the representative transformation workload.

At peak throughput of approximately 116 MB/sec:

**Illustrative baseline = 116 MB/sec / eight MB/sec per executor = 14.5 executors.**

Rounding the illustrative 14.5 executor requirement upward gives fifteen under the assumed conditions; this is not a measurement performed here.

With a target utilization of 70%:

**Conservative rounded allocation = ceiling(fifteen / 0.7) = twenty-two executors.**

The two-stage rounded model gives twenty-two as a conservative starting point; directly rounding 116 / (8 × 0.7) upward gives twenty-one. The extra executor is rounding/headroom, not a different throughput guarantee. Benchmark both steady processing and catch-up capacity before choosing the production allocation.

[data-warehouse-diagram:enterprise-platform-spark-sizing]

This is not a universal Spark sizing rule. Stateful processing, joins, serialization, shuffle, file writes, event sizes, and processing skew can significantly change the result.

Batch transformations should use independently sized compute resources.

### 12.3 Iceberg storage planning

At 5 TB of daily ingestion, annual incoming data volume is:

**Annual incoming payload = five TB/day × 365 = 1,825 TB.**

Assuming an illustrative 3:1 compression ratio for a single retained representation:

**One representation at three-to-one compression ≈ 608.3 TB/year.**

Additional capacity must be accounted for across Bronze, Silver, Gold, historical snapshots, delete files, temporary compaction outputs, backups, and serving replicas.

[data-warehouse-diagram:enterprise-platform-storage-sizing]

### 12.4 Warehouse storage planning

If the canonical dataset is 500 TB and only 10% requires native warehouse materialization:

**Selected warehouse materialization = five hundred TB × ten percent = fifty TB.**

This avoids automatically transferring all 500 TB into the warehouse.

Actual compute requirements would be determined using representative query benchmarks, concurrency testing, latency SLAs, and cost measurements.

## 13. Production failure handling and disaster recovery

The architecture must be designed under the assumption that every component can eventually fail.

### 13.1 Failure recovery matrix

| Failure                      | Recovery strategy                                       |
| ---------------------------- | ------------------------------------------------------- |
| Source database unavailable  | Resume CDC when the source recovers                     |
| Debezium connector failure   | Restart from persisted source offsets                   |
| Kafka broker failure         | Replica leadership and broker recovery                  |
| Spark driver failure         | Restart from durable checkpoint                         |
| Spark executor failure       | Retry affected tasks                                    |
| Iceberg commit conflict      | Controlled retry or conflict resolution                 |
| Airflow scheduler failure    | Highly available orchestration and metadata DB recovery |
| Trino worker failure         | Query retry where supported or resubmission             |
| Redshift publication failure | Retry idempotent staging and publication                |
| Catalog unavailable          | Restore catalog access and metadata consistency         |
| Data corruption              | Recover retained snapshots or reconstruct from Bronze   |
| Regional outage              | Tested cross-region recovery architecture               |

### 13.2 Disaster recovery objectives

| Component           | Illustrative RPO | Illustrative RTO |
| ------------------- | ---------------- | ---------------- |
| Kafka               | 5 minutes        | 30 minutes       |
| Raw analytical data | 15 minutes       | 1 hour           |
| Silver datasets     | 15 minutes       | 2 hours          |
| Gold datasets       | 30 minutes       | 2 hours          |
| Warehouse serving   | 30 minutes       | 2 hours          |
| Metadata catalog    | 15 minutes       | 1 hour           |

RPO is the maximum acceptable data loss measured in time.

RTO is the maximum acceptable recovery duration.

These objectives require appropriate replication, backup mechanisms, infrastructure recovery automation, and regular disaster recovery testing. They are not automatically guaranteed by selecting the listed technologies.

### 13.3 Iceberg disaster recovery

Replicating S3 data files alone is not sufficient.

Recovery also requires:

- Iceberg metadata files and manifests.
- Consistent catalog entries.
- Valid storage references.
- Encryption keys and permissions.
- Replicated files referenced by retained snapshots.
- Recovery checkpoints and publication state.

A replicated catalog pointer must not reference files that have not yet been replicated.

I would periodically test restoration of complete datasets rather than assuming that successful object replication guarantees recoverability.

[data-warehouse-diagram:enterprise-platform-recovery]

## 14. CI/CD for the unified enterprise platform

All platform artifacts should be version controlled.

This includes Spark code, Airflow DAGs, Kafka configurations, schemas, Iceberg table definitions, warehouse SQL, data contracts, access-control policies, and infrastructure definitions.

[data-warehouse-diagram:enterprise-platform-cicd]

Production deployments should be reproducible and reversible where possible.

For stateful streaming applications, rollback requires special attention because changes to schemas, state structures, partitioning, or query logic may not be compatible with an existing checkpoint.

I would test checkpoint compatibility before upgrades and maintain a controlled migration or replay procedure when compatibility cannot be preserved.

## 15. Complete real-world example: Financial lending enterprise

Consider an enterprise that provides loans, equipment leasing, and payment services.

The platform receives data from:

| Source                  | Data                                        |
| ----------------------- | ------------------------------------------- |
| Loan origination system | Loan applications                           |
| Loan management system  | Contracts and repayment schedules           |
| Payment gateway         | Payment transactions                        |
| CRM                     | Customer information                        |
| Collections system      | Delinquency and recovery                    |
| ERP                     | Accounting entries                          |
| External APIs           | Credit bureau and exchange-rate information |

### 15.1 Ingestion

Debezium captures changes from loan management and payment databases into Kafka.

External credit bureau files and daily accounting extracts are ingested through Airflow-managed batch pipelines.

```text
cdc.loan.contracts
cdc.loan.repayment_schedule
cdc.payment.transactions
cdc.collection.activities
events.loan.applications
```

### 15.2 Bronze layer

```text
bronze.loan_contracts_cdc
bronze.payment_transactions_cdc
bronze.repayment_schedule_cdc
bronze.credit_bureau_files
bronze.accounting_entries_raw
```

The Bronze layer retains the original source representation and ingestion metadata.

### 15.3 Silver layer

```text
silver.customers_current
silver.customer_history
silver.loan_contracts_current
silver.repayment_schedule_current
silver.payments_validated
silver.collection_activities
```

Spark applies CDC, deduplication, customer identity resolution, schema standardization, payment validation, and currency normalization.

### 15.4 Gold layer

```text
gold.fact_loan_contracts
gold.fact_payments
gold.fact_daily_loan_balance
gold.fact_delinquency_snapshot
gold.dim_customer
gold.dim_contract
gold.dim_date
gold.portfolio_risk_metrics
```

Certified metrics include outstanding principal, total past due, delinquency rate, collection efficiency, portfolio exposure, net interest income, and payment recovery rate.

Point-in-time financial calculations must use appropriate business dates, historical balances, repayment schedules, adjustments, and metric definitions rather than simply aggregating the current state.

[data-warehouse-diagram:enterprise-platform-finance]

### 15.5 Analytical consumption

Risk analysts use Trino to explore historical loan performance directly from Iceberg.

Finance executives use Redshift serving marts for monthly reports and financial dashboards.

AI applications use governed SQL access and the enterprise semantic layer to answer questions such as:

> What was the total outstanding principal for commercial equipment loans in the previous quarter?

The application retrieves the approved metric definition, identifies the correct Gold dataset and historical boundary, validates generated SQL, executes a read-only query, and returns the result with its business context.

### 15.6 End-to-end business flow

[data-warehouse-diagram:enterprise-platform-repayment]

Both analytical serving paths use the same certified financial data rather than calculating loan balances independently.

## 16. Key architectural trade-offs

| Design decision               | Benefit                                 | Trade-off                                        |
| ----------------------------- | --------------------------------------- | ------------------------------------------------ |
| Kafka for CDC                 | Decoupling, replay, scalability         | Additional operating cost                        |
| Spark for batch and streaming | Common processing framework             | Long-running streaming resource requirements     |
| Iceberg as canonical storage  | Open format and multi-engine access     | Table maintenance and compatibility management   |
| Airflow orchestration         | Central dependency management           | Not suitable as a stream-processing engine       |
| Trino for direct queries      | Flexible analytics without copying data | Distributed query tuning and resource management |
| Cloud warehouse for BI        | Managed analytical serving              | Additional cost and possible data duplication    |
| Central catalog               | Consistent table discovery              | Critical shared dependency                       |
| Central semantic layer        | Consistent business metrics             | Requires governance and ownership                |
| Incremental processing        | Lower compute and data movement         | More complex recovery and state management       |
| Single write ownership        | Predictable data consistency            | Reduced flexibility                              |
| Managed infrastructure        | Lower operational burden                | Vendor dependency and service constraints        |

## 17. Recommended implementation roadmap

I would implement the platform incrementally rather than deploy every component on the first day.

| Phase | Implementation                       | Outcome                              |
| ----- | ------------------------------------ | ------------------------------------ |
| 1     | S3, Iceberg, catalog, security       | Common storage foundation            |
| 2     | Spark batch and Airflow              | Reliable batch processing            |
| 3     | Kafka and Debezium                   | Continuous CDC ingestion             |
| 4     | Spark Structured Streaming           | Near-real-time processing            |
| 5     | Silver and Gold data products        | Certified business datasets          |
| 6     | Trino                                | Interactive lakehouse analytics      |
| 7     | Selective warehouse integration      | Optimized enterprise reporting       |
| 8     | Metadata, lineage and semantic layer | Enterprise discovery and consistency |
| 9     | Advanced monitoring and optimization | Operational maturity                 |

Baseline security, monitoring, data quality, and recovery controls should be implemented from the first phase. Later phases expand their sophistication rather than introduce them for the first time.

[data-warehouse-diagram:enterprise-platform-roadmap]

## 18. Final interview-ready answer

> I would design a unified enterprise data platform using a lakehouse-centric architecture in which Kafka provides the event-streaming backbone, Spark performs distributed batch and streaming transformations, and Apache Iceberg on object storage provides the canonical analytical storage layer.
>
> Database changes would be captured using Debezium and published into Kafka. Spark Structured Streaming would consume these events and persist the original change history into Bronze Iceberg tables. The Silver layer would maintain cleaned, deduplicated, and conformed business entities using incremental processing and sequence-aware MERGE operations. Gold tables would contain certified facts, dimensions, and business metrics.
>
> Airflow would orchestrate finite batch workflows, incremental transformations, data quality checks, backfills, warehouse publication, and Iceberg maintenance. Continuous streaming workloads would be independently supervised rather than executed as long-running Airflow tasks.
>
> Trino would provide interactive SQL access directly against Iceberg tables, while a cloud data warehouse such as Redshift would serve performance-sensitive enterprise BI and reporting workloads. I would avoid copying the entire lakehouse into the warehouse and materialize only datasets that demonstrate a measurable performance or operational benefit.
>
> To maintain a single source of truth, I would establish canonical Iceberg datasets, a shared technical catalog, explicit write ownership, centralized business metric definitions, and controlled warehouse synchronization. Governance would include enterprise identity management, fine-grained authorization, data lineage, schema contracts, encryption, data quality, and retention policies.
>
> I would monitor the platform using centralized observability covering Kafka lag, Spark processing throughput, Iceberg table health, Airflow workflow execution, analytical query performance, financial reconciliation, data freshness, and infrastructure cost.
>
> Finally, I would reduce infrastructure complexity by using reusable metadata-driven frameworks, managed services where appropriate, incremental processing, workload isolation, and a minimal number of processing and serving engines. Every additional component must be justified by a measurable business or technical requirement.

## 19. Final architecture summary

| Technology         | Primary purpose            | Architectural principle               |
| ------------------ | -------------------------- | ------------------------------------- |
| **Kafka**          | Move events reliably       | Decouple producers and consumers      |
| **Debezium**       | Capture database changes   | Avoid unnecessary full loads          |
| **Spark**          | Process data at scale      | Unify batch and streaming processing  |
| **Iceberg**        | Manage analytical tables   | Establish canonical open storage      |
| **S3**             | Store physical data        | Separate storage from compute         |
| **Airflow**        | Orchestrate workflows      | Separate orchestration from execution |
| **Trino**          | Query the lakehouse        | Bring compute to data                 |
| **Redshift**       | Serve enterprise analytics | Optimize selected workloads           |
| **Shared catalog** | Manage technical metadata  | Consistent table discovery            |
| **Semantic layer** | Define business metrics    | Single version of business truth      |
| **Governance**     | Secure and control data    | Consistent policy enforcement         |
| **Observability**  | Monitor reliability        | End-to-end accountability             |

**The most important architectural principle is to build one governed data foundation with multiple specialized processing and consumption engines—not multiple independent data platforms that happen to exchange data.**

### Official references

- [Iceberg Structured Streaming](https://iceberg.apache.org/docs/latest/spark-structured-streaming/)
- [Iceberg Spark writes](https://iceberg.apache.org/docs/latest/spark-writes/)
- [Trino Iceberg connector](https://trino.io/docs/current/connector/iceberg.html)
- [Redshift Iceberg integration](https://docs.aws.amazon.com/prescriptive-guidance/latest/apache-iceberg-on-aws/working-with-iceberg-tables-by-using-amazon-redshift.html)
