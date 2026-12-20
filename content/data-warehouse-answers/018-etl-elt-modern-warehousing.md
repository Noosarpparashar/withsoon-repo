# What are the differences between ETL and ELT, and when would you choose each?

ETL and ELT are two data integration approaches used to extract data from source systems, process it according to business requirements, and make it available for analytical consumption.

## 1. What are ETL and ELT?

The fundamental difference is **where and when the transformation takes place**.

- **ETL — Extract, Transform, Load:** Data is transformed using an external processing engine before being loaded into the target data warehouse.
- **ELT — Extract, Load, Transform:** Data is loaded into the target data warehouse first and subsequently transformed using its processing capabilities.

[data-warehouse-diagram:etl-elt-sequence]

Both approaches ultimately achieve similar business objectives, but they differ significantly in architecture, scalability, governance, operational complexity, and cost.

## 2. ETL vs ELT — Detailed comparison

| Parameter                     | ETL                                          | ELT                                           |
| ----------------------------- | -------------------------------------------- | --------------------------------------------- |
| Execution sequence            | Extract → Transform → Load                   | Extract → Load → Transform                    |
| Transformation location       | External processing engine                   | Target data platform                          |
| Processing engine             | Spark, Informatica, AWS Glue                 | Redshift, Snowflake, BigQuery                 |
| Raw data in warehouse         | Optional                                     | Usually retained in a restricted raw layer    |
| Schema enforcement            | Primarily before loading                     | Can be progressively applied after loading    |
| Initial data availability     | After preprocessing                          | After ingestion                               |
| Business-ready availability   | After loading transformed data               | After warehouse transformations               |
| Reprocessing                  | Requires retained source or staging data     | Can use retained raw warehouse data           |
| Compute utilization           | External compute infrastructure              | Warehouse compute resources                   |
| Complex procedural processing | Highly flexible                              | Depends on warehouse capabilities             |
| Security                      | Sensitive data can be removed before loading | Raw data requires strict governance           |
| Maintenance                   | Additional processing infrastructure         | Potentially simpler SQL-centric architecture  |
| Typical use case              | Complex processing and preprocessing         | Cloud-native analytical workloads             |
| Transformation languages      | Python, Scala, Java, SQL                     | Primarily SQL, with other supported languages |

ETL and ELT are architectural patterns rather than specific technologies. Spark can participate in an ELT architecture, and SQL can be used in an ETL pipeline.

## 3. How does ETL work in production?

Consider an e-commerce company that collects data from PostgreSQL, Kafka, REST APIs, and application log files.

The objective is to populate a Redshift data warehouse with customer, order, payment, and product data.

[data-warehouse-diagram:etl-production-flow]

#### Step 1: Extract

Extract data from multiple sources using mechanisms such as:

- JDBC-based incremental extraction.
- Change Data Capture using Debezium or AWS DMS.
- Kafka consumers.
- REST API ingestion.
- File-based ingestion.

Raw data can be retained in Amazon S3 for auditing, replay, and recovery.

#### Step 2: Transform

An external engine such as Apache Spark performs transformations including data cleansing, standardization, deduplication, joins, data enrichment, PII masking, data quality validation, and business-rule implementation.

Example using PySpark:

```python
from pyspark.sql import functions as F
from pyspark.sql.window import Window

orders = spark.read.parquet("s3://raw/orders/")
customers = spark.read.parquet("s3://raw/customers/")

window = Window.partitionBy("order_id").orderBy(
    F.col("source_sequence").desc(),
    F.col("updated_at").desc(),
)

clean_orders = (
    orders
    .filter(F.col("order_id").isNotNull())
    .withColumn("rn", F.row_number().over(window))
    .filter(F.col("rn") == 1)
    .drop("rn")
    .filter(F.col("amount") >= 0)
    .withColumn("order_date", F.to_date("order_timestamp"))
)

result = (
    clean_orders
    .join(
        customers.select("customer_id", "country"),
        "customer_id",
        "left",
    )
    .select("order_id", "customer_id", "order_date", "country", "amount")
)
```

This accepted-output example assumes one customer row per key and a valid source sequence that orders order changes. It ranks by that sequence before the timestamp. Validate null or conflicting sequence values, dimension uniqueness and source-image completeness. Preserve rejected keys and invalid amounts in a quarantine path and reconcile them; the illustrative nonnegative-amount rule must match the order contract, since other models can legitimately contain signed refunds or adjustments.

#### Step 3: Load

Load the processed data into Redshift.

```sql
COPY staging_orders
FROM 's3://curated/orders/batch_id=20261208/'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftRole'
FORMAT AS PARQUET;
```

The staging data can then be merged into the production fact table using the appropriate business key.

#### Advantages of ETL

- Prevents unnecessary sensitive information from entering the warehouse.
- Supports complex procedural transformations.
- Reduces warehouse storage and processing requirements when data is filtered or aggregated upstream.
- Enables reusable processing across multiple destination systems.
- Provides greater control over the external processing environment.

#### Disadvantages of ETL

- Requires additional processing infrastructure.
- Introduces another potential failure point.
- Can delay initial warehouse data availability.
- Requires maintenance of transformation code and execution environments.
- Historical reprocessing becomes difficult if raw data is not retained.

## 4. How does ELT work in production?

Consider the same e-commerce application, but instead of transforming the data in Spark, we load it directly into the warehouse and perform transformations using SQL.

[data-warehouse-diagram:elt-production-layers]

#### Step 1: Extract

Extract source records using CDC, ingestion connectors, APIs, or incremental batch jobs.

#### Step 2: Load

Load the records into warehouse raw tables with minimal business transformations.

```sql
CREATE TABLE raw.orders (
    order_id BIGINT,
    customer_id BIGINT,
    amount DECIMAL(18,2),
    order_timestamp TIMESTAMP,
    updated_at TIMESTAMP,
    source_sequence BIGINT,
    operation VARCHAR(10),
    ingestion_timestamp TIMESTAMP,
    batch_id VARCHAR(50)
);
```

The raw table should preserve the source information along with operational metadata.

Important metadata includes:

- Source system identifier.
- Ingestion timestamp.
- Source transaction sequence or CDC offset.
- Operation type: insert, update, or delete.
- Batch identifier.
- Source event timestamp.
- Schema version.

This metadata enables debugging, reconciliation, replay, and incremental processing.

#### Step 3: Transform

Perform data transformations inside the warehouse using SQL.

The following Redshift example processes a batch of complete order-state changes. It is separate from the Spark example; the snippets require the appropriate precreated schemas and tables.

```sql
CREATE TEMP TABLE latest_orders AS
SELECT
    order_id,
    customer_id,
    amount,
    order_timestamp,
    updated_at,
    source_sequence,
    operation
FROM raw.orders
WHERE batch_id = '20261208'
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY order_id
    ORDER BY source_sequence DESC
) = 1;
```

Next, merge the valid insert and update records.

```sql
CREATE TEMP TABLE valid_orders AS
SELECT *
FROM latest_orders
WHERE operation IN ('INSERT', 'UPDATE')
  AND amount >= 0
  AND order_id IS NOT NULL;
```

```sql
MERGE INTO warehouse.fact_orders
USING valid_orders AS source
ON warehouse.fact_orders.order_id = source.order_id

WHEN MATCHED THEN
UPDATE SET
    customer_id = source.customer_id,
    amount = source.amount,
    order_timestamp = source.order_timestamp,
    source_sequence = source.source_sequence

WHEN NOT MATCHED THEN
INSERT (
    order_id,
    customer_id,
    amount,
    order_timestamp,
    source_sequence
)
VALUES (
    source.order_id,
    source.customer_id,
    source.amount,
    source.order_timestamp,
    source.source_sequence
);
```

For simplicity, this example assumes batches are applied in source order and is scoped to validated insert/update rows. It does not implement the separate delete branch. A production implementation must reject stale events, preserve delete markers or tombstones, quarantine invalid records, and make retries idempotent. Otherwise, an older CDC event could overwrite a newer record or resurrect a deleted record.

Transformation workflows can be managed through dbt, Airflow, Dataform, stored procedures, or platform-native scheduling capabilities. [BigQuery Dataform](https://docs.cloud.google.com/dataform/docs/overview) supports developing, testing and version-controlling SQL transformation workflows.

#### Advantages of ELT

- Faster initial availability of source data.
- Easier historical reprocessing.
- Reduced external processing infrastructure.
- Greater flexibility when business requirements change.
- SQL-based transformation development.
- Centralized data lineage and governance when properly implemented.
- Ability to leverage warehouse-native query optimization.

#### Disadvantages of ELT

- Additional storage for raw and intermediate datasets.
- Potentially expensive warehouse compute consumption.
- Greater exposure of sensitive information if raw data is poorly governed.
- Resource contention between transformations and analytical queries.
- Potential vendor lock-in through proprietary SQL features.

## 5. Why do modern cloud data warehouses favor ELT?

Traditional data warehouses had relatively expensive storage, limited computing capacity, and tightly coupled infrastructure. Therefore, organizations frequently processed data outside the warehouse before loading it.

Modern cloud data warehouses have changed this architectural assumption.

### 5.1 Separation of storage and compute

Platforms such as Snowflake, BigQuery, and modern Redshift architectures allow storage and compute to scale with greater independence.

This means organizations can retain substantial volumes of raw data without permanently provisioning transformation compute at the same scale.

For example, Snowflake can use [separate virtual warehouses](https://docs.snowflake.com/en/user-guide/warehouses-overview) for transformation and reporting workloads while accessing shared database storage. Redshift Managed Storage also separates persistent storage from the compute layer on supported architectures.

### 5.2 Massively parallel processing

Cloud warehouses are designed to execute analytical operations across distributed computing resources.

They efficiently support operations such as:

- Large-scale joins.
- Window functions.
- Aggregations.
- Sorting.
- Deduplication.
- Incremental updates.
- Dimensional modeling.
- Complex analytical SQL.

Previously, engineers might have used a separate Spark cluster to execute these operations because the warehouse lacked sufficient capacity.

Modern warehouses can perform many of these transformations natively.

### 5.3 Relatively inexpensive storage

Retaining raw data is valuable because business requirements continuously change.

Suppose an organization initially calculates revenue as:

```text
revenue = order_amount
```

Six months later, the business changes its definition:

```text
revenue = order_amount - discount - refund_amount
```

If the necessary raw attributes have been retained, the historical revenue calculations can be rebuilt without re-extracting data from operational systems.

This is particularly important when source systems have short retention periods or no longer contain historical records.

However, retaining everything indefinitely is not necessarily desirable. Storage costs, privacy regulations, retention policies, and business requirements must be considered.

### 5.4 SQL-based development

SQL is widely understood by data engineers, analytics engineers, analysts, and data architects.

Many warehouse transformations do not require general-purpose programming.

For example:

```sql
SELECT
    customer_id,
    COUNT(*) AS total_orders,
    SUM(amount) AS lifetime_revenue,
    MAX(order_timestamp) AS last_order_timestamp
FROM warehouse.fact_orders
GROUP BY customer_id;
```

There is usually little benefit in exporting warehouse-resident data to Spark just to perform this aggregation and then loading the result back into the warehouse.

SQL-based tools also enable modular transformation models, dependency management, automated tests, documentation, and version control.

### 5.5 Reduced data movement

Consider a traditional architecture where Spark reads 500 GB from a warehouse, transforms it, and writes 100 GB back.

At least 600 GB of logical data is transferred between the warehouse and external processing layer in this illustrative example, before accounting for intermediate processing.

Warehouse-native transformations can avoid that external round trip.

This reduces serialization overhead, connector overhead, network transfer, temporary storage requirements, and operational complexity.

### 5.6 Faster onboarding of new data sources

With traditional ETL, the transformation logic may need to be developed before the data becomes available inside the warehouse.

With ELT, teams can load source-aligned data into restricted raw tables and develop business transformations independently.

This decouples ingestion from transformation.

A temporary transformation failure does not necessarily need to stop raw data ingestion, although backlog and retention must still be managed.

### 5.7 Easier historical reprocessing

Imagine discovering that a financial calculation has been incorrect for the past three years.

In ELT, if sufficient raw data and metadata are retained, you can correct the transformation and rebuild affected periods inside the warehouse.

ETL can provide the same capability if it maintains an immutable raw data lake, but ELT generally makes warehouse-resident reprocessing more direct.

## 6. When should transformations happen outside the warehouse?

ELT should not be treated as a universal solution. Several workloads are better handled by external processing engines.

### 6.1 Sensitive data must be removed before loading

Consider a banking application containing:

| Attribute                        | Handling               |
| -------------------------------- | ---------------------- |
| Customer ID                      | Retain                 |
| Transaction amount               | Retain                 |
| Credit card number               | Tokenize or remove     |
| Government identification number | Mask or remove         |
| Password hash                    | Exclude if unnecessary |
| Medical information              | Restrict or exclude    |

If the security policy prohibits raw sensitive information from entering the analytical environment, it must be removed, masked, or tokenized upstream.

[data-warehouse-diagram:etl-sensitive-boundary]

Warehouse dynamic masking alone may not satisfy this requirement because the underlying sensitive data is still stored in the warehouse.

Also, simple hashing is not always sufficient for identifiers with a small or predictable domain. Depending on the requirement, use approved tokenization, keyed hashing, or encryption.

### 6.2 Large volumes of semi-structured or unstructured data

External processing is often appropriate for:

- PDF documents.
- Images and video.
- Binary files.
- Complex XML documents.
- Proprietary file formats.
- Large nested application logs.
- Compressed archives.

Modern warehouses support many semi-structured formats, including JSON. However, support for JSON does not mean that every complex parsing or extraction workload should execute inside the warehouse.

For example, extracting text from millions of PDF documents and generating embeddings would generally be better suited to specialized processing infrastructure.

### 6.3 Complex procedural transformations

Some processing involves algorithms that are difficult to express efficiently or maintainably using SQL.

Examples include fuzzy entity matching, complex graph traversal, custom statistical algorithms, specialized encryption, machine learning feature engineering, and custom libraries.

Spark allows engineers to use Python, Scala, Java, and SQL within a distributed processing environment.

Warehouses increasingly support non-SQL programming as well, but library compatibility, execution restrictions, resource limits, and costs must be evaluated.

### 6.4 High-volume data reduction

Suppose an IoT platform generates 10 TB of data every day, but the warehouse only requires hourly device-level aggregates totaling 100 GB.

[data-warehouse-diagram:etl-volume-reduction]

An external Spark job could aggregate the raw events before loading them into the warehouse.

The original events could remain in low-cost object storage if detailed historical analysis or replay is required.

This can significantly reduce warehouse ingestion, storage, and transformation workloads, although the external processing itself has a cost.

### 6.5 Real-time stream processing

For workloads involving continuous event processing, external stream-processing engines may be more appropriate.

Examples include:

- Stateful event processing.
- Event-time windowing.
- Watermark-based late-event handling.
- Streaming joins.
- Fraud detection.
- Sessionization.
- Real-time event enrichment.

Spark Structured Streaming and Apache Flink are designed for these kinds of workloads. Spark Structured Streaming provides distributed stream processing using the Spark SQL engine, with capabilities such as checkpointing and event-time processing.

Warehouses also offer streaming ingestion and incremental transformation capabilities, but loading data continuously is not necessarily equivalent to performing arbitrary stateful stream processing.

### 6.6 Transform once, publish to multiple systems

Suppose an organization needs the same cleansed customer dataset in:

- Redshift for BI reporting.
- Iceberg for data lake analytics.
- A machine learning feature store.
- OpenSearch for search applications.
- Kafka for downstream event consumers.

Performing the core transformation in Spark allows the organization to publish a reusable canonical dataset rather than tightly coupling the transformation to one warehouse.

### 6.7 Protecting warehouse workloads

If a warehouse is supporting critical financial dashboards, operational reporting, or thousands of concurrent users, a large transformation job can consume resources needed for those queries.

Options include isolating transformation compute, scheduling processing during off-peak periods, allocating separate capacity, or moving heavy processing to an external engine.

The appropriate solution depends on the warehouse's workload isolation capabilities and pricing model.

## 7. When would you choose Spark over warehouse-native SQL?

Both Apache Spark and modern cloud data warehouses are distributed processing systems.

The decision should not simply be based on data volume. Modern warehouses can process terabytes and petabytes of data efficiently.

Instead, the decision should be based on **data location, transformation complexity, execution requirements, cost, and downstream consumption patterns.**

### 7.1 Spark vs warehouse-native SQL

| Parameter                 | Apache Spark                                   | Warehouse-native SQL                                      |
| ------------------------- | ---------------------------------------------- | --------------------------------------------------------- |
| Primary purpose           | General-purpose distributed processing         | Analytical and relational processing                      |
| Programming languages     | Scala, Python, Java, SQL, R                    | Primarily SQL                                             |
| Data sources              | Object storage, Kafka, databases, files        | Internal tables, external tables and supported connectors |
| Batch processing          | Excellent                                      | Excellent for relational workloads                        |
| Stateful streaming        | Extensive support                              | Platform-dependent                                        |
| Custom algorithms         | Highly flexible                                | Platform-dependent                                        |
| Machine learning          | MLlib and external libraries                   | Native ML or external integrations                        |
| Infrastructure management | Requires some execution environment management | Mostly managed                                            |
| Open table formats        | Strong Iceberg, Delta and Hudi ecosystem       | Platform-dependent                                        |
| Execution control         | Extensive                                      | Relatively abstracted                                     |
| Portability               | Generally higher                               | Potential vendor lock-in                                  |
| Operational complexity    | Generally higher                               | Generally lower                                           |
| Warehouse-resident joins  | May require data extraction                    | Native execution                                          |

### 7.2 Choose Spark when data primarily resides in a data lake

Suppose the enterprise uses the following architecture:

- Amazon S3 as the primary storage layer.
- Apache Iceberg as the table format.
- AWS Glue Data Catalog for metadata.
- Spark on EMR for data processing.
- Redshift for business reporting.

If the raw and intermediate datasets already reside in Iceberg, it may be more efficient to process them using Spark rather than loading all intermediate data into Redshift.

[data-warehouse-diagram:etl-lakehouse-reuse]

Spark becomes a shared transformation engine, while Redshift becomes one of several consumption engines.

### 7.3 Choose warehouse SQL when data already resides in the warehouse

Suppose Snowflake contains the following tables:

```text
raw.customers       50 GB
raw.orders         800 GB
raw.payments       300 GB
raw.products        10 GB
```

The requirement is to build a daily customer revenue data mart.

A warehouse-native SQL transformation would generally be the natural choice. First build a validated current-state order model from the raw changes; directly aggregating raw CDC envelopes can count repeated versions or deleted orders.

[data-warehouse-diagram:etl-resident-compute]

```sql
CREATE TABLE mart.customer_daily_revenue AS
SELECT
    customer_id,
    CAST(order_timestamp AS DATE) AS revenue_date,
    SUM(amount) AS total_revenue,
    COUNT(*) AS total_orders
FROM warehouse.fact_orders
GROUP BY
    customer_id,
    CAST(order_timestamp AS DATE);
```

There is generally no reason to extract the orders table into Spark merely to perform a standard aggregation, unless benchmarking or specific architectural constraints justify it.

### 7.4 Choose Spark when extensive execution control is required

Spark provides engineers with control over various aspects of distributed execution, including:

- Executor memory and cores.
- Number of executors.
- Shuffle partitions.
- Broadcast join thresholds.
- Data partitioning.
- Persistence and caching.
- Adaptive Query Execution.
- Dynamic resource allocation.
- Serialization and spilling.

For example, when joining a large dataset with a sufficiently small dimension:

```python
from pyspark.sql.functions import broadcast

result = transactions.join(
    broadcast(customer_dimension),
    "customer_id",
    "left",
)
```

This can avoid shuffling the large transaction dataset, provided the broadcast dimension fits safely within executor resources.

Spark's Adaptive Query Execution can also adjust execution plans using runtime statistics, including certain join and partitioning decisions.

Warehouse engines perform many similar optimizations automatically, but engineers generally have less direct control over low-level execution.

### 7.5 Practical workload-based selection

| Workload                                               | Preferred starting point             |
| ------------------------------------------------------ | ------------------------------------ |
| Building fact and dimension tables from warehouse data | Warehouse SQL                        |
| SCD Type 2 on warehouse tables                         | Warehouse SQL                        |
| Daily financial reporting                              | Warehouse SQL                        |
| Standard joins and aggregations                        | Warehouse SQL                        |
| Processing raw Kafka events                            | Spark or Flink                       |
| Processing deeply nested logs in S3                    | Spark                                |
| Maintaining large Iceberg tables                       | Spark or compatible lakehouse engine |
| Complex graph algorithms                               | Spark or specialized engine          |
| Custom ML feature engineering                          | Spark or ML processing engine        |
| Processing binary files                                | External processing                  |
| Large warehouse-resident relational joins              | Warehouse SQL                        |
| Sensitive data sanitization before loading             | External ETL                         |
| Generating reusable datasets for multiple platforms    | Spark or lakehouse engine            |

**A senior data engineer should choose the simplest execution engine that satisfies the business requirements and production SLAs.**

## 8. Cost trade-offs between ETL and ELT

Neither ETL nor ELT is universally cheaper.

The total cost depends on the amount of data processed, transformation frequency, compute utilization, data movement, storage, infrastructure management, and engineering effort.

### 8.1 ETL cost components

For a Spark-based ETL pipeline, the total cost may include:

**ETL cost = Extraction + External compute + Storage + Transfer + Loading + Operations.**

Examples include EMR EC2 instances, Glue DPUs, serverless compute, S3 storage, temporary intermediate files, warehouse ingestion, monitoring, and engineering maintenance.

### 8.2 ELT cost components

**ELT cost = Extraction + Loading + Storage + Warehouse compute + Operations.**

ELT removes the need for a separate general-purpose transformation engine in many cases, but increases warehouse compute consumption.

### 8.3 How different warehouses charge for transformations

| Platform             | Main compute pricing mechanism            | Important optimization                               |
| -------------------- | ----------------------------------------- | ---------------------------------------------------- |
| Snowflake            | Compute credits                           | Warehouse sizing, auto-suspend, incremental models   |
| BigQuery             | Bytes processed or capacity-based compute | Partition pruning, column selection, slot management |
| Redshift provisioned | Provisioned compute capacity              | WLM, distribution, workload scheduling               |
| Redshift Serverless  | RPU-based compute usage                   | Capacity configuration and incremental processing    |
| Spark on EMR         | Infrastructure and EMR charges            | Executor sizing, Spot capacity, shuffle optimization |
| AWS Glue             | DPU-based processing                      | Worker sizing and job duration                       |

Snowflake virtual warehouses consume credits while running, whereas BigQuery supports both on-demand data-processing pricing and capacity-based pricing. These differences are important when evaluating the cost of SQL transformations.

### 8.4 Example: Processing 5 TB per day

Assume a company needs to process 5 TB of data every day.

The following hypothetical comparison uses a 30-day month. It preserves the stated monthly totals; hourly rates and runtime inputs are not specified, so these are not measured or vendor-priced engine benchmarks.

| Processing option | Equivalent assumed daily cost | Monthly total |
| --- | --- | --- |
| Spark ETL | $75 | $2,250 |
| Warehouse ELT | $110 | $3,300 |
| Difference | $35 | $1,050 |

Under these assumptions, Spark ETL is approximately 31.8% lower. Shared expenses and any omitted operational costs must be added consistently.

However, if the warehouse completes the same transformation much faster, or the organization has unused prepaid warehouse capacity, ELT may be cheaper.

A meaningful comparison must use equivalent transformation logic, output correctness, data volumes, and SLA requirements.

### 8.5 Full refresh vs incremental processing

One of the biggest cost optimization opportunities is often not choosing between Spark and SQL. It is eliminating unnecessary processing.

Suppose a table contains 100 TB of historical data and receives 500 GB of new records every day.

[data-warehouse-diagram:etl-incremental-savings]

Actual compute savings may be lower because incremental merges, joins, historical lookups, and maintenance operations can still scan existing data.

Whether using Spark or ELT, implement CDC, incremental models, partition pruning, appropriate clustering, and selective recomputation.

### 8.6 Hidden costs that architects must consider

Compute pricing alone does not represent the total cost of ownership.

Consider engineering effort, infrastructure maintenance, failed-job retries, idle resources, schema evolution, observability, security administration, temporary storage, network transfer, backfills, and on-call support.

A solution that saves $500 per month in compute costs but requires substantially more engineering maintenance may not be economically justified.

## 9. Security trade-offs between ETL and ELT

### 9.1 Security comparison

| Security aspect         | ETL                                       | ELT                                           |
| ----------------------- | ----------------------------------------- | --------------------------------------------- |
| Raw sensitive data      | Can be excluded before loading            | May reside in raw warehouse tables            |
| Data minimization       | Easier at ingestion boundary              | Requires controlled ingestion                 |
| Access management       | Distributed across multiple services      | More centralized within the warehouse         |
| Temporary data exposure | External staging and processing           | Raw and intermediate warehouse tables         |
| Auditing                | Multiple systems must be monitored        | Warehouse-level auditing is more centralized  |
| Data movement           | Potentially more                          | Potentially less                              |
| Data residency          | Must govern external processing locations | Must govern warehouse and ingestion locations |
| Encryption              | Across every processing and storage layer | Across ingestion and warehouse layers         |

### 9.2 Secure ELT architecture

A production ELT architecture should not provide unrestricted access to raw data.

[data-warehouse-diagram:elt-governed-access]

Production security controls should include role-based access control, least-privilege service accounts, column-level masking, row-level security, encryption at rest and in transit, private network connectivity, audit logging, retention policies, and controlled export permissions.

### 9.3 Example: Financial data warehouse

Assume a financial organization ingests loan application data containing customer identity, credit history, salary, outstanding loan amounts, and bank account details.

The processing strategy could be:

| Attribute                  | Transformation location           |
| -------------------------- | --------------------------------- |
| Bank account number        | Tokenize before loading           |
| Government ID              | Remove or tokenize before loading |
| Customer identifier        | Preserve approved identifier      |
| Loan amount                | Warehouse SQL                     |
| Outstanding balance        | Warehouse SQL                     |
| Delinquency bucket         | Warehouse SQL                     |
| Portfolio risk aggregation | Warehouse SQL                     |

This is an example of a hybrid ETL and ELT architecture.

Security-sensitive transformations happen upstream, while analytical transformations happen inside the warehouse.

### 9.4 Data deletion and retention

If an individual requests deletion of personal data, or an organization's retention policy requires deletion, the organization must identify all applicable copies of that information.

This may include raw S3 files, warehouse raw tables, intermediate tables, curated datasets, temporary files, snapshots, and downstream exports.

ELT can introduce additional retained copies, while ETL can distribute copies across more infrastructure. Both approaches require explicit data lifecycle governance.

## 10. Performance trade-offs between ETL and ELT

Performance should be evaluated from an end-to-end perspective rather than considering transformation execution time alone.

**Sequential pipeline duration = Extraction + Transfer + Transformation + Loading + Validation.**

The formula represents sequential stages; actual latency can be lower when stages overlap or execute in parallel.

### 10.1 Data movement overhead

Consider two approaches to transforming warehouse-resident data.

[data-warehouse-diagram:etl-external-roundtrip]

Warehouse-native processing frequently wins when most of the data already resides inside the warehouse.

### 10.2 Query optimization

Modern warehouses use several optimization techniques, including:

- Columnar storage.
- Predicate pushdown.
- Partition pruning.
- Cost-based optimization.
- Distributed joins.
- Compression.
- Materialized views.
- Caching.
- Parallel aggregations.

Spark supports many equivalent optimizations through Catalyst, its execution engine, Adaptive Query Execution, and data source integrations.

The actual performance depends on data layout, join cardinality, skew, statistics, query complexity, and available resources.

### 10.3 Compute startup overhead

A transient Spark cluster may require startup time before execution begins. Serverless Spark can reduce infrastructure management, although initialization and resource provisioning overhead can still occur.

A warehouse with available compute resources can often begin executing SQL immediately or after minimal scheduling delay.

For small transformations that run every few minutes, startup overhead can be more significant than the actual processing time.

### 10.4 Workload concurrency

Consider an organization running 500 BI dashboard queries while executing a large historical backfill.

If both workloads share the same compute resources, users may experience slow queries.

Different platforms provide different workload isolation mechanisms.

[data-warehouse-diagram:etl-workload-isolation]

| Platform  | Workload isolation strategy                                                    |
| --------- | ------------------------------------------------------------------------------ |
| Snowflake | Separate virtual warehouses for BI and ELT                                     |
| BigQuery  | Separate reservations, assignments and capacity management                     |
| Redshift  | WLM, concurrency scaling for eligible workloads, separate compute environments |
| Spark     | Separate clusters, applications, queues or serverless jobs                     |

Snowflake can also use multi-cluster warehouses to address concurrent workload demand, while BigQuery manages distributed computational capacity through slots.

### 10.5 Performance tuning comparison

| Problem                  | Spark optimization                    | Warehouse optimization                                   |
| ------------------------ | ------------------------------------- | -------------------------------------------------------- |
| Large table scan         | Partition pruning, predicate pushdown | Partition pruning, clustering, sort keys                 |
| Data skew                | AQE, salting, repartitioning          | Distribution strategy, pre-aggregation, query redesign   |
| Small dimension join     | Broadcast join                        | Optimizer-selected broadcast or replicated distribution  |
| Repeated computation     | Cache or persist                      | Materialized views, materialized tables, eligible caches |
| Excessive shuffle        | Partitioning and join optimization    | Data distribution and join optimization                  |
| High concurrency         | Separate applications and clusters    | Compute isolation and workload management                |
| Large historical refresh | Incremental Spark processing          | Incremental SQL models and MERGE                         |

### 10.6 How would you benchmark both approaches?

For a production architecture decision, execute equivalent transformations on representative data.

Measure:

| Metric                     | Purpose                              |
| -------------------------- | ------------------------------------ |
| End-to-end latency         | Determine SLA compliance             |
| Compute cost per execution | Compare direct processing expense    |
| Cost per TB processed      | Evaluate scalability                 |
| Bytes scanned              | Identify unnecessary reads           |
| Network and shuffle volume | Measure data redistribution overhead |
| Peak memory utilization    | Identify resource constraints        |
| Failure and retry rate     | Evaluate reliability                 |
| P95 dashboard latency      | Measure impact on consumers          |
| Backfill completion time   | Evaluate historical recovery         |
| Output reconciliation      | Verify equivalent results            |

The fastest engine is not necessarily the best engine if it produces higher operational costs or negatively affects critical business workloads.

## 11. How do ETL and ELT fit into medallion architecture?

Medallion architecture organizes data into progressively refined layers: Bronze, Silver, and Gold.

An enterprise can combine external ETL and warehouse-native ELT within these layers.

[data-warehouse-diagram:etl-medallion-hybrid]

In this architecture:

**Bronze to Silver** transformations use Spark because they operate on large-scale raw data, heterogeneous formats, and common enterprise cleansing rules.

**Silver to Gold** transformations use warehouse-native SQL because they primarily involve relational operations, dimensional modeling, aggregations, and business-specific metrics.

From the data warehouse's perspective, preprocessing before the warehouse load is ETL. Subsequent transformations of warehouse-resident data are ELT-style transformations.

The combination is commonly called a **hybrid ETL/ELT architecture**.

## 12. Production architecture example — Financial services enterprise

Suppose a financial services organization has the following requirements:

| Requirement              | Assumption                           |
| ------------------------ | ------------------------------------ |
| Daily transaction events | 2 billion                            |
| Raw data volume          | 5 TB/day                             |
| Source systems           | PostgreSQL, Oracle, Kafka, REST APIs |
| Reporting refresh SLA    | 30 minutes                           |
| Historical reporting     | 7 years                              |
| Sensitive information    | Banking and customer identity data   |
| Consumers                | BI, risk, finance, compliance, ML    |

I would design a hybrid architecture.

[data-warehouse-diagram:etl-financial-platform]

#### Layer 1: Ingestion

Use Debezium or AWS DMS for incremental database changes, Kafka for event ingestion, and connectors for API data.

Preserve source offsets, transaction identifiers, ingestion timestamps, and change operation types.

#### Layer 2: Raw storage

Store source-aligned records in a restricted S3 environment using appropriate file and table formats.

Retain data according to regulatory requirements and approved retention policies.

This layer supports disaster recovery, auditing, and historical replay.

#### Layer 3: External Spark transformations

Perform common enterprise transformations such as schema normalization, security sanitization, deduplication, CDC ordering, malformed record handling, and shared data quality checks.

Write validated records into canonical Iceberg tables.

#### Layer 4: Warehouse ingestion

Load approved Silver datasets incrementally into Redshift staging tables.

Track batch identifiers and committed source offsets to prevent data loss and duplicate processing.

#### Layer 5: Warehouse-native transformations

Use SQL and dbt to create analytical models such as:

```text
dim_customer
dim_loan
dim_product
dim_branch
dim_date

fact_transactions
fact_loan_payments
fact_daily_account_balance
fact_loan_delinquency

mart_portfolio_risk
mart_financial_revenue
mart_customer_profitability
```

Business calculations remain close to the warehouse data and are version-controlled.

#### Layer 6: Orchestration

Airflow coordinates ingestion, Spark jobs, warehouse loads, transformations, data quality validation, reconciliation, and publication.

An example dependency graph:

[data-warehouse-diagram:etl-orchestration-gates]

Each stage must be restartable without incorrectly repeating previously committed business operations.

## 13. Important production considerations

### 13.1 Idempotency

Running the same pipeline twice should not produce duplicate business records.

Use deterministic business keys, batch identifiers, source sequences, deduplication, transactional writes, and idempotent MERGE operations.

For example, retrying a batch containing 10,000 payments should not insert another 10,000 copies of those payments.

### 13.2 Incremental processing

Avoid full-table transformations wherever practical.

Use CDC offsets, source transaction sequences, high-watermark columns, incremental dbt models, partition-level processing, and Iceberg snapshots where applicable.

Timestamp-based watermarks require particular care because multiple records may share the same timestamp or arrive out of order.

### 13.3 Schema evolution

A source system may add a new column, rename an attribute, change a data type, or modify a nested structure.

ELT can make additive schema changes easier to accommodate because source data can potentially be retained before downstream business models are updated.

However, neither approach automatically handles incompatible schema changes safely.

Use schema contracts, compatibility checks, controlled migrations, and alerts.

### 13.4 Data quality

Data quality should be implemented throughout the pipeline rather than only at the final destination.

| Layer                | Validation                                           |
| -------------------- | ---------------------------------------------------- |
| Ingestion            | Schema, record parsing, source offsets               |
| Raw                  | Completeness, ingestion counts                       |
| Silver               | Deduplication, null checks, data types               |
| Warehouse staging    | Load completeness, business key uniqueness           |
| Facts and dimensions | Referential integrity, grain, historical correctness |
| Data marts           | Business metric reconciliation                       |

For financial data, record count validation alone is insufficient.

You should also reconcile transaction amounts, debit and credit totals, account balances, and business-specific control totals.

### 13.5 Failure recovery

Consider the following failure scenario:

[data-warehouse-diagram:etl-resume-sql]

The pipeline should restart from the failed SQL transformation rather than unnecessarily extracting and processing the source data again.

This requires persistent intermediate states and reliable tracking of committed batches.

### 13.6 Historical backfills

Separate regular incremental processing from large historical recomputations.

Backfills should operate on explicit date ranges or snapshot versions, have isolated compute resources where necessary, and publish results only after successful validation.

For historical financial reports, retain transformation code versions and relevant input snapshots so previously published metrics can be reproduced.

### 13.7 Observability

Track data freshness, processing duration, ingestion lag, CDC offset lag, data quality failures, rejected records, warehouse compute consumption, Spark executor failures, query queue times, and SLA breaches.

A pipeline can be technically successful while delivering stale or incorrect business data.

Therefore, monitor both operational health and business correctness.

### 13.8 Avoiding duplicated business logic

A common problem in hybrid architectures is implementing the same business rule in Spark and SQL.

For example:

```text
Spark revenue calculation:
amount - discount

Warehouse revenue calculation:
amount - discount - refund
```

This can result in conflicting revenue figures across departments.

Define clear transformation ownership.

| Transformation category         | Owner                                |
| ------------------------------- | ------------------------------------ |
| Source format normalization     | Ingestion or Spark                   |
| Security sanitization           | External processing                  |
| Enterprise-wide data cleansing  | Silver processing                    |
| Dimensional modeling            | Warehouse transformation             |
| Financial business metrics      | Governed warehouse or semantic layer |
| Dashboard-specific presentation | Serving layer                        |

Maintain a single authoritative definition for each business metric.

## 14. What is Zero-ETL, and does it replace ETL or ELT?

Zero-ETL refers to managed data integration capabilities that reduce or eliminate the need to build custom data replication pipelines between supported systems.

Supported [Amazon RDS zero-ETL integrations](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/zero-etl.html) can replicate operational data into Redshift without maintaining a traditional custom capture and loading pipeline.

[data-warehouse-diagram:etl-managed-zero-integration]

Zero-ETL does not eliminate the need for business transformations, dimensional modeling, data quality checks, security policies, or business metric calculations.

It primarily simplifies the integration and replication portions of the architecture.

In many cases, Zero-ETL becomes an ingestion mechanism within a broader ELT architecture.

## 15. Decision framework: How do you choose between ETL and ELT?

These are preferred starting points, not absolute rules. Multiple conditions can apply to the same pipeline.

| Scenario                                                   | Recommended approach          |
| ---------------------------------------------------------- | ----------------------------- |
| Modern cloud warehouse with SQL-based transformations      | ELT                           |
| Strict security requirements before loading                | ETL                           |
| Complex custom algorithms                                  | External ETL                  |
| Streaming event enrichment                                 | External stream processing    |
| Raw data predominantly in Iceberg                          | Spark or lakehouse processing |
| Building warehouse facts and dimensions                    | ELT                           |
| Existing warehouse-resident data                           | ELT                           |
| Heavy data reduction before loading                        | Consider ETL                  |
| Multiple downstream consumption engines                    | Hybrid                        |
| Large enterprise with heterogeneous requirements           | Hybrid                        |
| Small analytics team with limited infrastructure expertise | ELT                           |

## 16. Common architectural mistakes

| Mistake                                       | Consequence                                    |
| --------------------------------------------- | ---------------------------------------------- |
| Using Spark for every transformation          | Unnecessary infrastructure and data movement   |
| Using ELT for every workload                  | Potentially expensive or unsuitable processing |
| Loading unnecessary PII into raw tables       | Security and compliance risks                  |
| Running full refreshes every day              | Excessive compute costs                        |
| Sharing all compute between BI and ELT        | Resource contention                            |
| Not retaining required raw data               | Inability to replay historical changes         |
| Duplicating business logic across engines     | Inconsistent business metrics                  |
| Ignoring out-of-order CDC events              | Incorrect warehouse state                      |
| Selecting an engine based only on data volume | Suboptimal architecture                        |
| Measuring compute cost alone                  | Incorrect total cost assessment                |
| Assuming Zero-ETL eliminates transformations  | Missing business logic and analytical models   |

## 17. Interview-ready answer

**Question: What are the differences between ETL and ELT, and when would you choose each?**

ETL transforms data before loading it into the target data warehouse, whereas ELT loads source-aligned data into the warehouse first and performs transformations using warehouse-native compute.

Modern cloud warehouses favor ELT because they provide scalable distributed compute, separation of storage and compute, efficient SQL optimization, and relatively inexpensive storage. This allows organizations to retain raw data, simplify transformation pipelines, and support historical reprocessing without maintaining a separate processing cluster for every workload.

However, I would choose external ETL when sensitive data must be sanitized before entering the warehouse, when transformations require complex procedural logic or specialized libraries, when stateful streaming is required, or when large volumes of data can be reduced before ingestion.

I would choose Spark when processing large datasets already stored in a data lake, handling Kafka streaming workloads, performing complex transformations, maintaining open-format lakehouse tables, or generating reusable datasets for multiple downstream systems.

Conversely, if the data already resides in Redshift, Snowflake, or BigQuery and the transformations primarily involve joins, aggregations, window functions, dimensional modeling, or business calculations, I would prefer warehouse-native SQL to minimize data movement and operational complexity.

For a large enterprise, I would generally recommend a hybrid architecture where Spark handles raw data processing, security sanitization, and common enterprise transformations, while warehouse-native SQL handles fact and dimension modeling, business metrics, and analytical data marts.

The final decision should be based on end-to-end latency, total cost of ownership, security requirements, data locality, workload isolation, maintainability, and business SLAs rather than data volume alone.

## 18. Key points to remember

| Principle              | Explanation                                                |
| ---------------------- | ---------------------------------------------------------- |
| ETL                    | Transform before loading                                   |
| ELT                    | Transform after loading                                    |
| Spark                  | Flexible general-purpose distributed processing            |
| Warehouse SQL          | Efficient relational transformations close to the data     |
| Data locality          | Avoid unnecessary movement between processing systems      |
| Security               | Sanitize data before loading when required                 |
| Incremental processing | Often a greater cost optimization than changing engines    |
| Workload isolation     | Protect analytical workloads from heavy transformations    |
| Hybrid architecture    | Combine engines according to their strengths               |
| Zero-ETL               | Simplifies integration, not business transformation        |
| Final objective        | Correct, reliable, secure and cost-efficient data delivery |

**The most important architectural principle is to move computation to the data whenever practical, rather than moving large volumes of data to computation.**
