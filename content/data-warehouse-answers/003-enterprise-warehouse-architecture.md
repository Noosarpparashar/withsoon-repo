# Can you explain the end-to-end architecture of a modern enterprise data warehouse?

A modern enterprise data warehouse (EDW) is not simply a centralized database where an organization stores its analytical data. It is an entire architecture responsible for collecting, ingesting, validating, transforming, integrating, securing, storing, and serving data to different business consumers.

The primary objective is to convert heterogeneous source data into **consistent, reliable, governed, and business-ready information**.

For example, an e-commerce organization may have data distributed across:

- PostgreSQL — orders and customer transactions.
- MySQL — product catalog and inventory.
- Salesforce — customer relationship management.
- SAP — finance and accounting.
- Kafka — real-time customer activity.
- REST APIs — payments and logistics.
- S3 — historical files and application logs.

An enterprise data warehouse integrates these sources so that business users can answer questions such as total revenue, customer lifetime value, profitability, inventory turnover, and regional sales performance without querying individual operational systems.

## 1. End-to-end enterprise data warehouse architecture

[data-warehouse-diagram:edw-overview]

Illustrative enterprise architecture. Layers are logical responsibilities and do not necessarily require separate physical systems.

The following are the major architectural layers:

| Layer          | Primary responsibility                            |
| -------------- | ------------------------------------------------- |
| Source systems | Generate operational and external data            |
| Ingestion      | Extract and transport data                        |
| Staging        | Temporarily hold and validate incoming data       |
| Raw            | Preserve original source data                     |
| Cleansed       | Improve quality and integrate data                |
| Curated        | Apply business logic and analytical modeling      |
| Serving        | Optimize data for specific consumers              |
| Consumption    | Deliver analytics, reporting and insights         |
| Governance     | Manage security, quality, metadata and compliance |
| Orchestration  | Coordinate and monitor pipeline execution         |

Not every organization needs every layer as a separate physical storage system. For example, staging, cleansed, curated, and serving layers can all exist as separate schemas within Snowflake, Redshift, or BigQuery.

Alternatively, the raw and cleansed layers may reside in an object-storage-based lakehouse, while curated data and data marts reside in a cloud data warehouse.

## 2. Source system layer

The source layer consists of systems where business data is originally generated.

### 2.1 Types of data sources

| Source type             | Examples                              | Data generated                   |
| ----------------------- | ------------------------------------- | -------------------------------- |
| Transactional databases | Oracle, PostgreSQL, MySQL             | Orders, payments, customers      |
| ERP                     | SAP, Oracle ERP                       | Accounting, procurement          |
| CRM                     | Salesforce                            | Customers, sales leads           |
| Event streaming         | Kafka, Kinesis                        | Clickstreams, application events |
| Object storage          | S3, GCS, ADLS                         | CSV, JSON, Parquet               |
| External APIs           | Payment gateways, logistics providers | Payments, shipment tracking      |
| IoT systems             | Sensors, connected devices            | Telemetry data                   |
| Applications            | Web and mobile apps                   | Logs, user activity              |

### 2.2 Production considerations

Source systems are generally designed for operational workloads, not analytical extraction.

For example, executing a full-table extraction of 500 million records from a production PostgreSQL database every hour could increase CPU utilization, consume network bandwidth, and affect customer-facing transactions.

To minimize source-system impact:

- Use change data capture (CDC) instead of repeated full loads.
- Use read replicas where appropriate.
- Implement incremental extraction using reliable watermarks.
- Schedule expensive extractions during low-traffic periods.
- Monitor database transaction-log retention and replication lag.
- Handle source schema changes without silently corrupting downstream data.

The objective is to decouple analytical processing from transactional workloads.

## 3. Data ingestion layer

The ingestion layer is responsible for moving data from source systems into the analytical platform.

There are three major ingestion patterns.

### 3.1 Batch ingestion

Data is extracted periodically, such as every 15 minutes, hourly, or daily.

Example:

Every night, an Airflow DAG extracts the previous day's orders from PostgreSQL and loads them into Redshift.

A simple incremental extraction might look like:

```sql
SELECT *
FROM orders
WHERE updated_at > :previous_watermark
  AND updated_at <= :current_watermark;
```

In production, timestamp-based extraction requires careful handling of late commits, identical timestamps, deletes, and clock inconsistencies. A timestamp/key cursor helps paginate ties but does not recover a transaction committed later with an older timestamp. Overlapping extraction with stable-key deduplication needs a justified overlap and reconciliation policy; CDC needs a consistent snapshot/log handoff and sufficient log retention.

**Suitable for:** financial reporting, historical analysis, daily business dashboards, and workloads without strict real-time requirements.

### 3.2 Change data capture (CDC)

CDC captures inserts, updates, and deletes from source database transaction logs.

Suppose an order is initially created with status `PENDING` and later updated to `COMPLETED`.

Rather than extracting the entire orders table, CDC captures only the relevant changes.

```json
{
  "before": {
    "order_id": 1001,
    "status": "PENDING"
  },
  "after": {
    "order_id": 1001,
    "status": "COMPLETED"
  },
  "op": "u"
}
```

Advantages include lower source-system load, reduced data movement, support for delete events, and near-real-time synchronization.

Production challenges include initial snapshot coordination, event ordering, duplicate events, schema evolution, checkpoint management, transaction-log retention, and replication lag. This JSON is a shortened update payload: preserve the source transaction/event identity, key, sequence and timestamps needed for ordering and replay. Map connector operations into one explicit contract; a delete event and a Kafka tombstone have different meanings.

### 3.3 Streaming ingestion

Streaming ingestion processes continuously arriving events.

For example:

[data-warehouse-diagram:edw-streaming]

This is particularly useful for fraud detection, real-time inventory, clickstream analytics, operational dashboards, and customer activity tracking.

### 3.4 ETL vs. ELT

Modern architectures increasingly use ELT, although both patterns remain relevant.

| Factor             | ETL                              | ELT                                  |
| ------------------ | -------------------------------- | ------------------------------------ |
| Full form          | Extract, Transform, Load         | Extract, Load, Transform             |
| Transformation     | Before loading target            | After loading target                 |
| Compute            | External processing engine       | Target analytical platform           |
| Raw data retention | Optional                         | Common                               |
| Flexibility        | More predefined                  | Easier to retransform retained data  |
| Example            | Spark → Redshift                 | Load to Snowflake → dbt              |
| Suitable for       | Complex external transformations | SQL-based analytical transformations |

A large enterprise frequently uses both.

For example, Spark may perform large-scale CDC processing and sensitive-data masking before loading data into a warehouse, while dbt performs dimensional modeling and business transformations inside the warehouse.

## 4. Staging layer

### 4.1 What is a staging layer?

A staging layer is an intermediate storage or processing area where incoming data is temporarily placed before it is loaded into downstream analytical tables.

It can be implemented using:

- Temporary warehouse tables.
- Persistent staging schemas.
- S3, GCS or Azure Data Lake Storage.
- Intermediate Parquet files.
- Intermediate Iceberg or Delta tables.

A staging layer is especially useful when data must be consolidated from multiple operational systems or prepared before updating warehouse tables.

### 4.2 Why do we need a staging layer?

#### A. Decoupling source systems from the data warehouse

Without staging:

[data-warehouse-diagram:edw-staging-without]

If the transformation fails, the pipeline may need to extract the source data again.

With staging:

[data-warehouse-diagram:edw-staging-replay]

The pipeline can retry the transformation using already extracted data, assuming staging has been retained.

This reduces operational database load and makes recovery easier.

#### B. Data validation before production loading

Suppose a source system sends one million order records.

The staging layer identifies:

| Validation                  | Result    |
| --------------------------- | --------- |
| Total received records      | 1,000,000 |
| Valid records               | 995,000   |
| Invalid records             | 3,000     |
| Duplicate records to remove | 2,000     |

[data-warehouse-diagram:edw-batch-quality]

These are mutually exclusive outcomes under the example classification policy: 995,000 accepted + 3,000 quarantined + 2,000 duplicate inputs = 1,000,000 received. Define classification order so a duplicate invalid event is not counted in two categories.

Invalid records may be redirected to a quarantine table, while valid records proceed downstream if the batch satisfies its quality thresholds.

For critical financial data, even a small number of invalid records may require blocking the entire load.

#### C. Supporting UPSERT and MERGE operations

Instead of executing individual updates against a production warehouse, incoming changes can be loaded into a staging table and applied using a set-based operation.

Consider a target orders table:

| order_id | amount | status    |
| -------- | ------ | --------- |
| 101      | 5,000  | PENDING   |
| 102      | 8,000  | COMPLETED |

Incoming staging table:

| order_id | amount | status    |
| -------- | ------ | --------- |
| 101      | 5,000  | COMPLETED |
| 103      | 12,000 | PENDING   |

A simplified merge operation:

```sql
MERGE INTO silver.orders AS target
USING staging.orders AS source
ON target.order_id = source.order_id

WHEN MATCHED THEN
    UPDATE SET
        amount = source.amount,
        status = source.status

WHEN NOT MATCHED THEN
    INSERT (order_id, amount, status)
    VALUES (
        source.order_id,
        source.amount,
        source.status
    );
```

Final target table:

| order_id | amount | status    |
| -------- | ------ | --------- |
| 101      | 5,000  | COMPLETED |
| 102      | 8,000  | COMPLETED |
| 103      | 12,000 | PENDING   |

This pattern is used across cloud warehouses, but syntax varies. The example uses Snowflake-style target aliasing; [Redshift MERGE syntax](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html) does not accept a target-table alias in that position. Adapt the statement for the selected engine rather than executing the same text everywhere.

In a production CDC implementation, the source must also be deduplicated by key and source sequence, stale updates must be prevented, and delete operations must be handled. The unconditional illustrative MERGE does not implement those safeguards or coordinate concurrent writers; it assumes one applicable incoming row per order.

#### D. Improving load performance

Data warehouses are optimized for analytical processing and bulk operations.

Executing one million individual insert statements is generally less efficient than loading one million records through a bulk operation.

For example:

[data-warehouse-diagram:edw-bulk-load]

This enables parallel loading and reduces per-statement overhead.

#### E. Auditability and troubleshooting

A staging table can contain additional operational metadata:

```sql
CREATE TABLE staging.orders (
    order_id        BIGINT,
    customer_id     BIGINT,
    amount          DECIMAL(18, 2),
    status          VARCHAR(50),
    batch_id        VARCHAR(100),
    source_file     VARCHAR(500),
    ingestion_ts    TIMESTAMP,
    source_sequence BIGINT
);
```

This helps engineers determine which batch produced a record, when the record arrived, which source file contained it, and whether the batch needs to be reprocessed.

### 4.3 Staging layer retention

Retention depends on replay requirements, sensitivity, storage cost and pipeline design.

| Staging type             | Illustrative retention  |
| ------------------------ | ----------------------- |
| Temporary SQL table      | Session or job duration |
| Persistent staging table | 1–7 days                |
| Intermediate files       | 7–30 days               |
| Durable raw archive      | Months or years         |

These are example policies rather than universal standards.

### 4.4 Is a staging layer always required?

No. A separate physical staging layer is unnecessary when the raw layer already provides durable buffering, replayability and load isolation.

For example:

[data-warehouse-diagram:edw-bronze-landing]

Here, Bronze can serve the landing and staging responsibilities.

Similarly, a warehouse can transform data directly from an existing lakehouse without first copying everything into another staging schema.

**Staging is an architectural responsibility, not necessarily a separate database.**

## 5. Raw layer

The raw layer stores data as close as reasonably possible to its original source representation.

It is also commonly known as:

- Bronze layer
- Raw data zone
- Source-aligned layer
- Persistent landing zone

### 5.1 Purpose of the raw layer

The raw layer enables historical preservation, auditing, disaster recovery, replay, schema evolution handling, and future transformations that were not anticipated during ingestion.

Suppose a business initially calculates revenue without considering discounts.

Six months later, the business changes its revenue definition.

If the original order records have been preserved, historical revenue can be recalculated without extracting six months of data again from the production database.

### 5.2 Example raw CDC table

| order_id | status    | operation | source_sequence | ingestion_time |
| -------- | --------- | --------- | --------------- | -------------- |
| 101      | PENDING   | INSERT    | 1001            | 10:00          |
| 101      | COMPLETED | UPDATE    | 1002            | 10:05          |
| 102      | PENDING   | INSERT    | 1003            | 10:06          |
| 101      | CANCELLED | UPDATE    | 1004            | 10:10          |

Instead of preserving only the latest state, the raw layer can retain every relevant source change.

This supports reconstruction when the initial state and all required changes remain available. Preserve the source ordering and transaction context; ingestion order alone is not a business-effective history. A raw archive contributes recovery material, while disaster recovery still requires tested durability, restore and availability controls.

### 5.3 Storage design

Example S3 structure:

```text
s3://enterprise-data-platform/
    bronze/
        postgresql/
            orders/
                ingestion_date=2026-12-08/
                    hour=10/
                    hour=11/
        salesforce/
            customers/
        kafka/
            customer_events/
        sap/
            invoices/
```

Common storage formats include JSON, Avro, Parquet and ORC. Table formats such as Iceberg, Delta Lake and Hudi can provide table-level management capabilities on top of underlying files.

### 5.4 Production considerations

Raw data should generally be append-oriented where historical reconstruction is necessary. It should retain source metadata such as:

| Metadata                    | Purpose                                 |
| --------------------------- | --------------------------------------- |
| Source system               | Identifies data origin                  |
| Ingestion timestamp         | Measures ingestion freshness            |
| Event timestamp             | Captures actual business event time     |
| Batch ID                    | Supports retry and audit                |
| Kafka partition and offset  | Supports stream-level traceability      |
| Source transaction sequence | Supports CDC ordering                   |
| Schema version              | Supports schema evolution               |
| Operation type              | Identifies inserts, updates and deletes |

Other important considerations include encryption, restricted access, retention policies, compression, small-file management and privacy deletion requirements.

Raw data should not automatically be accessible to every analyst because it may contain personally identifiable information, incomplete records, sensitive business information or unvalidated events.

### 5.5 Staging layer vs. raw layer

These two layers are frequently confused.

| Feature                  | Staging                  | Raw                     |
| ------------------------ | ------------------------ | ----------------------- |
| Primary objective        | Prepare a load           | Preserve source data    |
| Storage duration         | Usually short-term       | Usually longer-term     |
| Data scope               | Current batch or changes | Historical source data  |
| Mutability               | Frequently overwritten   | Often append-oriented   |
| Replay                   | Limited by retention     | Historical replay       |
| Business transformations | Minimal or intermediate  | Minimal                 |
| Example                  | Redshift staging table   | S3 Bronze Iceberg table |

An architecture can combine these responsibilities or use multiple staging areas.

For example:

[data-warehouse-diagram:edw-raw-to-staging]

Therefore, staging does not always precede raw storage.

## 6. Cleansed layer

The cleansed layer contains validated, standardized, deduplicated and potentially integrated data.

It is commonly referred to as the **Silver layer**.

### 6.1 Responsibilities

| Transformation       | Example                                   |
| -------------------- | ----------------------------------------- |
| Deduplication        | Remove repeated CDC events                |
| Type conversion      | String to timestamp                       |
| Standardization      | Convert country names to country codes    |
| Null handling        | Handle missing customer attributes        |
| Schema validation    | Validate required columns                 |
| Data integration     | Combine customer data from CRM and ERP    |
| Reference validation | Validate product and customer identifiers |
| CDC processing       | Construct latest entity state             |
| Enrichment           | Add standardized geography                |
| Privacy protection   | Mask or tokenize sensitive attributes     |

### 6.2 Example: data standardization

Raw customer data:

| customer_id | name         | country | phone         |
| ----------- | ------------ | ------- | ------------- |
| 101         | RAHUL SHARMA | India   | 9876543210    |
| 101         | Rahul Sharma | INDIA   | +919876543210 |
| 102         | Aman Kumar   | IND     | 9123456789    |

Cleansed customer data:

| customer_id | name         | country_code | phone         |
| ----------- | ------------ | ------------ | ------------- |
| 101         | Rahul Sharma | IN           | +919876543210 |
| 102         | Aman Kumar   | IN           | +919123456789 |

The duplicate record is consolidated, country codes are standardized and phone numbers are normalized.

In a real implementation, name normalization and phone validation must account for locale-specific rules rather than relying on simple string transformations.

### 6.3 Example: CDC deduplication

```sql
WITH ranked_orders AS (
    SELECT *,
        ROW_NUMBER() OVER (
            PARTITION BY order_id
            ORDER BY source_sequence DESC,
                     ingestion_ts DESC
        ) AS rn
    FROM bronze.orders_cdc
)

SELECT
    order_id,
    customer_id,
    amount,
    status,
    source_sequence
FROM ranked_orders
WHERE rn = 1
  AND operation <> 'DELETE';
```

This example ranks the complete retained history before excluding the latest DELETE, so it does not resurrect an earlier non-deleted version. It assumes normalized uppercase operation values, non-null identifiers and source sequences that establish a valid per-order order. Resolve duplicate events and reject conflicting ties before this step; ingestion_ts alone does not establish source causality. Scope keys by source or enterprise identity when order_id values can collide.

In production:

- Process incremental changes instead of scanning the entire history every time.
- Use a source sequence that correctly orders changes for the same business key.
- Prevent an older event from overwriting a newer target record.
- Apply deletes explicitly.
- Retain enough history to rebuild the latest state.

### 6.4 Master data integration

Suppose the same customer exists in multiple systems.

| System     | Customer ID | Customer name |
| ---------- | ----------- | ------------- |
| Salesforce | CRM-101     | Rahul Sharma  |
| PostgreSQL | 5001        | Rahul Sharma  |
| SAP        | SAP-786     | Rahul S.      |

A master data management process may produce:

| enterprise_customer_id | CRM ID  | Order system ID | SAP ID  |
| ---------------------- | ------- | --------------- | ------- |
| CUST-0001              | CRM-101 | 5001            | SAP-786 |

This enterprise-level identity enables cross-system analytics.

However, names alone are not sufficient for reliable identity matching. An enterprise implementation may use verified identifiers, deterministic matching, probabilistic matching and manual review of ambiguous cases.

### 6.5 Production considerations

The cleansed layer is usually the foundation for multiple downstream applications. Therefore, its data contracts and quality expectations should be stronger than those of the raw layer.

Typical expectations include uniqueness, completeness, schema compatibility, referential integrity, freshness and valid domain values.

The cleansed layer should generally remain reusable rather than embedding every department's specific reporting logic.

## 7. Curated layer

The curated layer contains integrated, business-ready data designed to answer analytical questions.

It is commonly associated with the **Gold layer**.

While the cleansed layer establishes technically reliable data, the curated layer establishes business meaning.

For example, a cleansed orders table contains valid order records. A curated revenue model defines which orders contribute to revenue, how refunds are handled, how currency conversion works, and which accounting date is applicable.

### 7.1 Business logic

Suppose the business wants to calculate net sales.

An illustrative definition is:

**Illustrative net sales = Gross sales − Discounts − Returns.**

The actual formula must be agreed upon with the relevant business and accounting teams.

Without centralized metric definitions:

| Department | Revenue calculation            | Reported revenue |
| ---------- | ------------------------------ | ---------------- |
| Sales      | All order amounts              | ₹1.20 crore      |
| Finance    | Completed orders minus refunds | ₹1.05 crore      |
| Marketing  | Attributed customer purchases  | ₹1.12 crore      |

The differences may reflect genuinely different business concepts, but they should not all be presented under the same unqualified metric name.

A curated model defines approved metrics, their scope, owners and calculation rules.

### 7.2 Dimensional modeling

A curated layer frequently implements fact tables and dimension tables.

[data-warehouse-diagram:edw-curated-star]

#### Fact table

A fact table stores measurable business events.

For example, `fact_sales`:

| order_line_id | customer_key | product_key | date_key | quantity | net_amount |
| ------------- | ------------ | ----------- | -------- | -------- | ---------- |
| 10001         | 801          | 701         | 20261208 | 2        | 5,000      |
| 10002         | 502          | 702         | 20261208 | 1        | 8,000      |

#### Dimension table

A dimension table stores descriptive business attributes.

For example, `dim_customer`:

| customer_key | customer_id | customer_name | segment  |
| ------------ | ----------- | ------------- | -------- |
| 801          | C101        | Rahul         | Premium  |
| 502          | C102        | Aman          | Standard |

Using the fact and dimension tables, analysts can calculate revenue by customer segment, product, region or time period.

```sql
SELECT
    c.segment,
    SUM(f.net_amount) AS total_net_sales
FROM gold.fact_sales f
JOIN gold.dim_customer c
    ON f.customer_key = c.customer_key
GROUP BY c.segment;
```

### 7.3 Defining the grain

One of the most important decisions when designing a fact table is defining its grain.

The grain specifies what a single row represents.

Examples:

| Fact table             | Grain                                  |
| ---------------------- | -------------------------------------- |
| fact_orders            | One row per order                      |
| fact_sales             | One row per order line                 |
| fact_payments          | One row per payment transaction        |
| fact_inventory         | One row per product, warehouse and day |
| fact_customer_activity | One row per customer event             |

Mixing different grains can cause incorrect aggregations.

For example, joining an order-level amount of ₹10,000 to five order-line records and summing that amount produces ₹50,000 instead of ₹10,000.

[data-warehouse-diagram:edw-grain-fanout]

The grain must be defined before selecting dimensions and measures.

### 7.4 Historical tracking

The curated layer may implement Slowly Changing Dimensions (SCDs).

For example, a customer moves from Delhi to Mumbai.

An SCD Type 2 dimension preserves both versions:

| customer_key | customer_id | city   | valid_from | valid_to   | current |
| ------------ | ----------- | ------ | ---------- | ---------- | ------- |
| 501          | C101        | Delhi  | 2024-01-01 | 2026-01-01 | No      |
| 801          | C101        | Mumbai | 2026-01-01 | NULL       | Yes     |

Using half-open validity intervals, the first version applies before January 1, 2026, and the second applies from that date onward.

Historical sales can therefore be associated with the customer's location at the time of the transaction. The December 2026 example uses key 801 for C101, matching the Mumbai version shown here. Resolve exactly one applicable version with an inclusive start and exclusive end, explicitly allowing valid_to IS NULL; overlapping intervals or unresolved members require validation and handling.

### 7.5 Curated layer modeling alternatives

| Model                   | Best suited for                         | Trade-off                      |
| ----------------------- | --------------------------------------- | ------------------------------ |
| Star schema             | BI and reporting                        | Requires dimensional design    |
| Snowflake schema        | Reusable normalized dimensions          | More joins                     |
| Third normal form (3NF) | Integrated enterprise data              | Less intuitive for analysts    |
| Data Vault              | Historical integration and auditability | Complex query patterns         |
| Wide tables             | Specific consumption workloads          | Redundant storage and logic    |
| Aggregated tables       | Repeated dashboard queries              | Reduced analytical flexibility |

A large enterprise may maintain a Data Vault or normalized enterprise integration model and build dimensional models on top of it.

## 8. Serving layer

The serving layer delivers data in a form optimized for particular consumers.

A curated fact table may contain 10 billion records, but an executive dashboard may only need monthly sales by region.

Instead of scanning billions of records whenever someone opens the dashboard, the serving layer can maintain precomputed results.

### 8.1 Aggregated tables

```sql
CREATE TABLE serving.monthly_regional_sales AS
SELECT
    d.year,
    d.month,
    s.region,
    SUM(f.net_amount) AS total_revenue,
    COUNT(DISTINCT c.customer_id) AS customers
FROM gold.fact_sales f
JOIN gold.dim_date d
    ON f.date_key = d.date_key
JOIN gold.dim_store s
    ON f.store_key = s.store_key
JOIN gold.dim_customer c
    ON f.customer_key = c.customer_key
GROUP BY
    d.year,
    d.month,
    s.region;
```

The customer count uses the durable customer_id from the dimension, assuming that identifier remains stable across Type 2 versions within this governed enterprise domain. A customer_key counts dimension versions instead. Dimension keys must be unique, unknown-customer policy must be explicit, and distinct customer counts cannot generally be summed across months or regions. Refresh the aggregate safely when late data, deletes or classification changes affect prior reporting groups.

The resulting table may contain only thousands of rows rather than billions.

[data-warehouse-diagram:edw-serving-reduction]

Actual performance improvements depend on query patterns, storage layout, caching and execution engines.

### 8.2 Components of the serving layer

| Component          | Purpose                             |
| ------------------ | ----------------------------------- |
| Data marts         | Department-specific analytics       |
| Materialized views | Precomputed query results           |
| Aggregation tables | Faster repeated reporting           |
| Semantic models    | Standardized dimensions and metrics |
| BI extracts        | Optimized dashboard consumption     |
| SQL endpoints      | Interactive analytical access       |
| Feature stores     | Reusable machine learning features  |
| Data APIs          | Programmatic data consumption       |

### 8.3 Semantic layer

The semantic layer abstracts physical storage and SQL complexity from business users.

Instead of requiring every analyst to write:

```sql
SELECT SUM(net_amount)
FROM gold.fact_sales
WHERE accounting_date >= DATE '2026-12-01'
  AND accounting_date < DATE '2027-01-01';
```

A semantic model exposes standardized business concepts such as:

```text
Metrics
    Net Revenue
    Gross Profit
    Active Customers
    Average Order Value

Dimensions
    Date
    Product
    Geography
    Customer Segment
```

Examples of semantic-layer technologies include Looker LookML, Power BI semantic models, dbt Semantic Layer and Cube.

The semantic layer reduces inconsistent metric definitions and enables users to perform governed self-service analytics.

### 8.4 Curated layer vs. serving layer

| Feature           | Curated                                | Serving                  |
| ----------------- | -------------------------------------- | ------------------------ |
| Primary objective | Business correctness                   | Consumption efficiency   |
| Data granularity  | Often detailed business facts          | Detailed or aggregated   |
| Audience          | Multiple business domains              | Specific consumers       |
| Modeling          | Facts, dimensions, integrated entities | Views, marts, aggregates |
| Optimization      | Reusability and correctness            | Latency and concurrency  |
| Example           | fact_sales                             | executive_monthly_sales  |

These layers may physically coexist. A data mart can be part of the Gold layer rather than a completely separate storage system.

## 9. Medallion architecture

### 9.1 What is medallion architecture?

Medallion architecture is a data design pattern that organizes data into multiple layers of progressively increasing quality, structure and business relevance.

The three primary layers are Bronze, Silver and Gold. [Databricks describes the medallion pattern](https://learn.microsoft.com/en-us/azure/databricks/lakehouse/medallion) as progressive refinement into trusted business data. The logical boundaries can also be implemented using schemas or datasets in a cloud warehouse.

Each successive layer increases data quality and business usability.

### 9.2 Mapping traditional data warehousing to medallion architecture

| Traditional architecture           | Medallion architecture |
| ---------------------------------- | ---------------------- |
| Landing and persistent raw storage | Bronze                 |
| Staging transformations            | Bronze or Silver       |
| Cleansed and standardized data     | Silver                 |
| Integrated enterprise data         | Silver or Gold         |
| Dimensional models                 | Gold                   |
| Data marts                         | Gold                   |
| Business aggregations              | Gold                   |
| Semantic layer                     | Gold or above Gold     |

There is no mandatory one-to-one mapping. The exact boundaries depend on architectural decisions and business requirements.

### 9.3 End-to-end example

Consider the following order events.

**Bronze — original events**

| order_id | amount | status    | operation          |
| -------- | ------ | --------- | ------------------ |
| 101      | 5000   | PENDING   | INSERT             |
| 101      | 5000   | COMPLETED | UPDATE             |
| 102      | 8000   | COMPLETED | INSERT             |
| 102      | 8000   | COMPLETED | INSERT (duplicate) |
| 103      | -500   | COMPLETED | INSERT             |

**Silver — cleaned latest order state**

| order_id | amount | status    |
| -------- | ------ | --------- |
| 101      | 5,000  | COMPLETED |
| 102      | 8,000  | COMPLETED |

The pipeline deduplicates order 102, applies the latest update to order 101 and quarantines order 103, assuming negative amounts are prohibited for this particular order type.

**Gold — business aggregation**

| metric                      | value   |
| --------------------------- | ------- |
| Completed orders            | 2       |
| Total completed order value | ₹13,000 |
| Average order value         | ₹6,500  |

[data-warehouse-diagram:edw-medallion-example]

### 9.4 Advantages of medallion architecture

| Advantage              | Explanation                                       |
| ---------------------- | ------------------------------------------------- |
| Replayability          | Downstream layers can be rebuilt from Bronze      |
| Separation of concerns | Each layer has a defined responsibility           |
| Reusability            | Multiple Gold models can use the same Silver data |
| Data quality           | Validation happens progressively                  |
| Troubleshooting        | Engineers can isolate the failing layer           |
| Governance             | Access policies can differ across layers          |
| Scalability            | Processing can scale independently                |
| Flexibility            | New use cases can reuse historical data           |

### 9.5 Limitations

Medallion architecture also introduces complexity.

- Multiple physical copies can increase storage consumption.
- Every additional transformation may increase end-to-end latency.
- Pipeline orchestration becomes more complicated.
- Schema changes must be managed across dependent layers.
- Multiple copies can complicate privacy deletion requirements.
- Additional processing increases compute costs.
- A poorly governed Gold layer can still produce inconsistent business metrics.

For a small organization with three source tables and one daily dashboard, three separate materialized layers may be unnecessary.

Medallion architecture should be treated as a **design principle, not a rule requiring three physical copies of every dataset**.

## 10. Enterprise Data Warehouse (EDW)

### 10.1 What is an EDW?

An Enterprise Data Warehouse is an integrated analytical data repository designed to support organization-wide reporting, decision-making and historical analysis.

Unlike departmental databases, it establishes consistent data definitions across multiple business functions.

### 10.2 Characteristics of an EDW

The classical four characteristics of a data warehouse are particularly important for an EDW.

| Characteristic   | Explanation                                                             |
| ---------------- | ----------------------------------------------------------------------- |
| Subject-oriented | Organized around business subjects such as customers, sales and finance |
| Integrated       | Combines and standardizes multiple source systems                       |
| Time-variant     | Maintains historical information                                        |
| Non-volatile     | Primarily supports controlled loading and analytical reading            |

Non-volatile does not mean that a modern EDW cannot support updates or deletes. It means the system is not primarily designed for arbitrary, user-driven transactional modifications.

### 10.3 Why do organizations need an EDW?

Consider a multinational retailer with:

- 20 million customers.
- 500 retail stores.
- 10 countries.
- Multiple ERP and CRM systems.
- E-commerce and physical sales channels.

The CEO wants to understand overall profitability across all countries and sales channels.

Without integration, individual departments may use different customer identifiers, product classifications, exchange rates and financial definitions.

The EDW establishes common standards for enterprise customers, products, stores, fiscal calendars, currencies and business measures.

### 10.4 Conformed dimensions

A conformed dimension is a dimension shared consistently across multiple analytical models.

For example:

[data-warehouse-diagram:edw-conformed-models]

The sales team and customer-support team use the same enterprise customer dimension.

This enables cross-functional questions such as:

- Do customers with frequent support issues generate less revenue?
- Does customer satisfaction correlate with retention?
- What is the profitability of each customer segment?

Without conformed dimensions or equivalent semantic integration, cross-department reporting becomes significantly harder.

### 10.5 Does an EDW have to be a single physical database?

No.

An EDW can be implemented using:

- Multiple schemas within one warehouse.
- Multiple warehouses connected through data sharing.
- A lakehouse with governed analytical tables.
- A distributed platform with centralized governance and shared data contracts.

The EDW represents enterprise-wide analytical integration, not necessarily one physical server or database.

## 11. Data marts

### 11.1 What is a data mart?

A data mart is a business-domain-specific subset or presentation of analytical data designed for a particular department, subject area or workload.

For example:

| Data mart    | Typical contents                         |
| ------------ | ---------------------------------------- |
| Sales        | Revenue, orders, sales targets           |
| Finance      | General ledger, expenses, profitability  |
| Marketing    | Campaigns, attribution, acquisition cost |
| HR           | Employee headcount, attrition, payroll   |
| Supply chain | Inventory, shipments, suppliers          |
| Risk         | Credit exposure, defaults, risk scores   |

Data marts make enterprise data easier to consume by reducing complexity and exposing relevant business concepts.

### 11.2 Types of data marts

**Dependent data mart**

Derived from governed EDW data. Provides consistent enterprise definitions and reduces duplicated integration logic.

**Independent data mart**

Loads directly from source systems. Faster to establish independently, but may create inconsistent definitions and data silos.

**Hybrid data mart**

Combines enterprise data with additional domain-specific sources, such as external credit bureau information.

### 11.3 Physical vs. logical data marts

A data mart does not necessarily require copying the underlying data.

| Physical data mart                 | Logical data mart               |
| ---------------------------------- | ------------------------------- |
| Separate materialized tables       | Views or semantic models        |
| Additional storage required        | Minimal additional storage      |
| Can optimize data independently    | Reuses underlying storage       |
| Requires refresh pipelines         | Queries underlying data         |
| Useful for predictable performance | Useful for reducing duplication |

For example, a sales mart could simply expose governed views:

```sql
CREATE VIEW sales_mart.completed_orders AS
SELECT
    order_id,
    customer_key,
    order_date,
    net_amount
FROM gold.fact_orders
WHERE order_status = 'COMPLETED';
```

When performance or workload isolation requires it, the mart can use materialized tables instead.

### 11.4 EDW vs. data mart

| Feature        | EDW                                | Data mart                     |
| -------------- | ---------------------------------- | ----------------------------- |
| Scope          | Entire enterprise                  | Specific department or domain |
| Users          | Multiple business functions        | Targeted user groups          |
| Data volume    | Usually larger                     | Usually smaller               |
| Integration    | Cross-functional                   | Domain-specific               |
| Complexity     | Higher                             | Typically lower               |
| Ownership      | Enterprise or federated governance | Domain or department          |
| Main objective | Enterprise analytical consistency  | Targeted analytical usability |
| Example        | Enterprise finance and sales data  | Marketing campaign analytics  |

A data mart complements an EDW rather than necessarily replacing it.

## 12. Operational Data Store (ODS)

### 12.1 What is an ODS?

An Operational Data Store is an integrated repository that primarily maintains current or near-current operational data from multiple source systems.

An EDW focuses heavily on historical analytics and strategic decisions, while an ODS focuses on current business operations and tactical decisions.

An ODS may feed the EDW, although modern architectures can populate both independently from the same CDC pipeline.

### 12.2 Example: e-commerce ODS

Imagine a customer contacts support and asks:

> I placed an order ten minutes ago. Has my payment been received, and when will my order be shipped?

The information is distributed across multiple systems.

| Source           | Information        |
| ---------------- | ------------------ |
| Order database   | Order confirmed    |
| Payment service  | Payment successful |
| Inventory system | Product reserved   |
| Shipping system  | Shipment pending   |

An ODS integrates this information into a unified operational view.

| order_id | payment_status | inventory_status | shipment_status |
| -------- | -------------- | ---------------- | --------------- |
| 10001    | SUCCESS        | RESERVED         | PENDING         |

The customer-support application can query the ODS rather than integrating four production systems on every request. Independently arriving source updates do not automatically form one atomic cross-system snapshot. Expose source freshness and unresolved states, and define how operational decisions handle incomplete or stale information.

### 12.3 Financial services example

A lending organization may maintain:

[data-warehouse-diagram:edw-ods-loans]

The ODS answers questions such as:

- What is the current outstanding loan balance?
- Which payments failed today?
- Which accounts are currently overdue?
- Which loans require immediate collection action?

The EDW answers different questions, such as how delinquency rates have changed over five years or whether default rates differ between loan origination cohorts.

### 12.4 ODS vs. EDW vs. data mart

| Feature          | ODS                                        | EDW                                 | Data mart                  |
| ---------------- | ------------------------------------------ | ----------------------------------- | -------------------------- |
| Primary purpose  | Operational decisions                      | Enterprise analytics                | Domain analytics           |
| Data perspective | Current state                              | Historical state and trends         | Business-specific          |
| Freshness        | Seconds or minutes, typically              | Seconds to daily                    | Depends on SLA             |
| History          | Limited or selectively retained            | Extensive                           | Relevant history           |
| Updates          | Frequent                                   | Controlled batch or streaming loads | Derived refreshes          |
| Modeling         | Often normalized or operationally oriented | Dimensional, 3NF or Data Vault      | Often dimensional          |
| Workload         | Operational lookups and reporting          | Large analytical queries            | Focused analytical queries |
| Users            | Operations and support                     | Analysts and management             | Departmental users         |
| Example          | Current loan balance                       | Five-year loan performance          | Credit risk analytics      |

These characteristics are typical rather than absolute. Modern EDWs can also provide near-real-time analytics.

### 12.5 Technologies used for an ODS

Depending on workload characteristics:

| Technology           | Suitable workload                                    |
| -------------------- | ---------------------------------------------------- |
| PostgreSQL           | Relational operational views                         |
| Aurora               | Managed relational operational queries               |
| DynamoDB             | High-throughput key-based lookups                    |
| Cassandra            | Distributed operational workloads                    |
| OpenSearch           | Operational search and filtering                     |
| ClickHouse           | Near-real-time operational analytics                 |
| Cloud data warehouse | SQL-based operational reporting when latency permits |

A Redis cache may accelerate ODS lookups, but it is not necessarily the authoritative operational repository.

### 12.6 Is an ODS the same as a Silver layer?

Not exactly.

A Silver layer can maintain the latest cleaned state of business entities, making its contents similar to those of an ODS.

However, their objectives differ.

Silver data is primarily designed to support reusable analytical processing. An ODS is designed to support operational consumers with specific freshness, latency and availability requirements.

For example:

[data-warehouse-diagram:edw-operational-analytical]

Using the same CDC stream allows operational and analytical systems to be populated independently.

If the warehouse pipeline fails, operational consumers may continue functioning through the ODS.

### 12.7 When would you avoid an ODS?

An ODS may be unnecessary if:

- The organization only needs historical reporting.
- Existing operational databases already provide the required integrated view.
- Operational queries are simple and infrequent.
- The existing warehouse satisfies latency and concurrency requirements.
- The additional synchronization and infrastructure costs outweigh the benefits.

## 13. Major enterprise data warehouse architectural approaches

There are several established approaches to organizing enterprise data.

### 13.1 Inmon architecture — top-down approach

The Inmon approach traditionally builds an integrated enterprise warehouse, often using a normalized relational model, and then creates dependent dimensional data marts.

Advantages include strong enterprise integration, reduced logical redundancy and consistent cross-functional data.

Limitations include greater upfront design effort, more complex analytical joins and potentially longer time to deliver initial business value.

### 13.2 Kimball architecture — dimensional bus approach

The Kimball approach builds dimensional models incrementally around business processes, integrating them using conformed dimensions.

Advantages include faster incremental delivery, intuitive business models and efficient analytical queries.

The main challenge is coordinating shared dimensions and business definitions across teams.

Kimball does not mean building unrelated departmental data silos. The enterprise bus architecture is what enables those incremental models to remain integrated.

### 13.3 Data Vault architecture

Data Vault separates business keys, relationships and descriptive history.

| Component | Purpose                            | Example                    |
| --------- | ---------------------------------- | -------------------------- |
| Hub       | Business keys                      | Hub Customer               |
| Link      | Relationships                      | Link Customer Account      |
| Satellite | Descriptive attributes and history | Satellite Customer Address |

A typical architecture is:

[data-warehouse-diagram:edw-vault-marts]

Data Vault is particularly useful when source systems change frequently, historical traceability is critical, and multiple systems contribute data to enterprise business entities.

However, it introduces additional tables, joins, modeling complexity and engineering overhead. A dimensional serving layer is frequently needed for efficient business consumption.

### 13.4 Modern lakehouse-based warehouse

[data-warehouse-diagram:edw-lakehouse-layers]

The lakehouse combines scalable object storage with table management, transactional capabilities and analytical query engines.

A Gold lakehouse model can itself serve as an enterprise warehouse, or it can feed a separate cloud data warehouse.

### 13.5 Comparison

| Architecture | Key strength                                | Key limitation                                   |
| ------------ | ------------------------------------------- | ------------------------------------------------ |
| Inmon        | Enterprise integration                      | Upfront complexity                               |
| Kimball      | Business-friendly analytics                 | Conformed dimension coordination                 |
| Data Vault   | Auditability and adaptability               | Modeling and query complexity                    |
| Lakehouse    | Open storage and workload flexibility       | Platform optimization and operational complexity |
| Hybrid       | Best-fit components for different workloads | Additional integration and governance overhead   |

These are not mutually exclusive. For instance, a modern lakehouse can use a Data Vault integration model and Kimball-style information marts.

Medallion architecture describes data refinement, whereas Kimball, Inmon and Data Vault primarily address data integration and modeling strategy.

## 14. Cross-cutting architectural components

A production-grade enterprise warehouse requires much more than ingestion pipelines and storage tables.

Several components operate across all architectural layers.

### 14.1 Orchestration layer

The orchestration layer manages dependencies, scheduling, retries, backfills and pipeline execution.

Common technologies include Apache Airflow, Dagster, Prefect, AWS Step Functions and cloud-native workflow services.

[data-warehouse-diagram:edw-orchestration]

Example Airflow DAG dependency structure. The fact table is built only after its required data and dimensions are ready.

Production orchestration should support:

- Automatic retries with exponential backoff.
- Idempotent task execution.
- Dependency management.
- Historical backfills.
- Failure notifications.
- SLA monitoring.
- Parameterized execution.
- Concurrency limits.
- Recovery from partial failures.

Airflow should primarily coordinate execution rather than perform heavy distributed data processing inside the scheduler or ordinary orchestration tasks. Spark, SQL engines and other compute services should execute the actual large-scale transformations.

### 14.2 Data quality layer

Data quality checks should be distributed across the architecture.

| Layer     | Data quality checks                      |
| --------- | ---------------------------------------- |
| Ingestion | File completeness, schema compatibility  |
| Staging   | Record counts, malformed records         |
| Bronze    | Source completeness, ingestion freshness |
| Silver    | Uniqueness, nulls, valid values          |
| Gold      | Business rules, reconciliation           |
| Serving   | Metric consistency, freshness            |

For example:

```sql
-- Duplicate customer keys
SELECT customer_key, COUNT(*)
FROM gold.dim_customer
GROUP BY customer_key
HAVING COUNT(*) > 1;
```

```sql
-- Orphan customer references
SELECT COUNT(*)
FROM gold.fact_sales f
LEFT JOIN gold.dim_customer c
    ON f.customer_key = c.customer_key
WHERE c.customer_key IS NULL;
```

Technologies include dbt tests, Great Expectations, Deequ and custom validation frameworks.

For financial workloads, source-to-target reconciliation is especially important.

| Reconciliation metric    | Source    | Warehouse | Status |
| ------------------------ | --------- | --------- | ------ |
| Payment count            | 100,000   | 100,000   | Pass   |
| Payment amount           | ₹50 crore | ₹50 crore | Pass   |
| Missing transaction IDs  | 0         | 0         | Pass   |
| Unexpected duplicate IDs | 0         | 125       | Fail   |

A successful ETL job does not necessarily mean that the data is correct. Matching row counts and total amounts can coexist with duplicates and offsetting missing records; the 125 unexpected duplicate IDs still fail this reconciliation.

### 14.3 Metadata management and data catalog

A data catalog maintains information about enterprise data assets.

For example:

| Metadata attribute  | Value                               |
| ------------------- | ----------------------------------- |
| Table name          | gold.fact_sales                     |
| Description         | Order-line-level sales transactions |
| Owner               | Sales Data Engineering              |
| Business owner      | Finance                             |
| Grain               | One row per order line              |
| Refresh frequency   | Every 15 minutes                    |
| Classification      | Confidential                        |
| Upstream table      | silver.orders                       |
| Downstream consumer | Executive sales dashboard           |

Common technologies include AWS Glue Data Catalog, DataHub, OpenMetadata, Microsoft Purview, Apache Atlas and Unity Catalog.

Metadata should cover technical metadata, business definitions, operational metadata, data ownership and security classification.

### 14.4 Data lineage

Data lineage describes how data moves and transforms throughout the platform.

If the finance dashboard displays incorrect revenue, lineage allows engineers to trace the issue back to its source.

Column-level lineage can additionally identify which source columns contribute to an individual metric.

[data-warehouse-diagram:edw-lineage]

### 14.5 Security and governance

Security should be enforced throughout the data platform.

| Security mechanism    | Purpose                               |
| --------------------- | ------------------------------------- |
| IAM                   | Authenticate and authorize identities |
| RBAC                  | Role-based access control             |
| ABAC                  | Attribute-based access control        |
| Column masking        | Protect sensitive columns             |
| Row-level security    | Restrict visible records              |
| Encryption at rest    | Protect stored data                   |
| Encryption in transit | Protect network communication         |
| Private networking    | Reduce public exposure                |
| Audit logs            | Track access and modifications        |
| Retention policies    | Manage data lifecycle                 |
| Tokenization          | Protect sensitive identifiers         |

For example, a regional sales manager should only access records belonging to their region, while an HR analyst should not automatically receive access to sensitive finance data.

Security policies must also apply to backups, historical snapshots, staging tables, exports and non-production environments.

### 14.6 Observability

Data observability goes beyond infrastructure monitoring.

| Monitoring category | Metrics                                |
| ------------------- | -------------------------------------- |
| Freshness           | Time since last successful data update |
| Volume              | Rows, files, events, bytes processed   |
| Schema              | Added, removed or modified columns     |
| Distribution        | Changes in statistical characteristics |
| Quality             | Nulls, duplicates, invalid values      |
| Pipeline            | Duration, failures, retries            |
| Streaming           | Kafka lag, checkpoint progress         |
| Warehouse           | CPU, memory, queue time, query latency |
| Cost                | Compute usage, storage, scanned bytes  |

For example, if a pipeline normally ingests 10 million orders per day but suddenly ingests only one million, the job might technically succeed while producing incomplete business reports.

Expected volume: 10 million orders/day. Observed volume: 1 million orders/day, a 90% decline under this illustrative baseline.

Anomaly detection should identify this unexpected volume reduction. The pipeline should then verify whether it represents legitimate business behavior or a data ingestion failure.

## 15. Implementing a modern enterprise warehouse on AWS

Consider an enterprise architecture using PostgreSQL, Debezium, Kafka, Spark, Apache Iceberg, Redshift and Airflow.

This hybrid architecture supports both large-scale data engineering and traditional SQL-based business intelligence.

[data-warehouse-diagram:edw-aws-architecture]

### 15.1 Implementation steps

| Step | Implementation                                              |
| ---- | ----------------------------------------------------------- |
| 1    | Enable PostgreSQL logical replication                       |
| 2    | Configure Debezium and Kafka Connect                        |
| 3    | Configure Kafka topics, schemas and retention               |
| 4    | Ingest source events using Spark Structured Streaming       |
| 5    | Store raw CDC history in Bronze Iceberg tables              |
| 6    | Register tables in Glue Data Catalog                        |
| 7    | Process CDC ordering, deduplication and schema validation   |
| 8    | Maintain Silver Iceberg tables using incremental merges     |
| 9    | Transfer incremental changes into Redshift staging          |
| 10   | Build enterprise dimensions and fact tables                 |
| 11   | Create departmental data marts and semantic models          |
| 12   | Configure Airflow orchestration and dependencies            |
| 13   | Implement IAM, encryption and access policies               |
| 14   | Configure monitoring, data quality and reconciliation       |
| 15   | Expose business data through BI and analytical applications |

For the Iceberg-to-Redshift transfer, one possible implementation is to export the required incremental change set to Parquet files, load those files using Redshift `COPY`, and merge from a staging table.

Read Iceberg through a compatible table-aware reader rather than loading every Parquet file from the storage directory. Its metadata determines the valid snapshot and delete semantics. A current-state Silver table's append-only incremental scan is not a complete CDC feed: updates, deletes and overwrites need a supported change-capture path or the retained source events. [Iceberg documents append-snapshot limits for Structured Streaming reads](https://iceberg.apache.org/docs/latest/spark-structured-streaming/). Export a durable, replayable change set containing the required deletes and source versions, and advance its transfer progress only under a safe sink publication protocol.

### 15.2 Equivalent architecture on other platforms

| Component        | AWS                   | Google Cloud          | Snowflake-based stack           |
| ---------------- | --------------------- | --------------------- | ------------------------------- |
| Object storage   | S3                    | GCS                   | S3, GCS or ADLS                 |
| Batch ingestion  | Glue / DMS            | Datastream / Dataflow | COPY / connectors               |
| Streaming        | MSK / Kinesis         | Pub/Sub               | Snowpipe Streaming / Kafka      |
| Data processing  | EMR / Glue            | Dataproc / Dataflow   | Snowpark / SQL / external Spark |
| Table management | Iceberg               | BigLake / Iceberg     | Native or Iceberg tables        |
| Data warehouse   | Redshift              | BigQuery              | Snowflake                       |
| Transformation   | dbt / SQL             | Dataform / dbt        | dbt / SQL                       |
| Orchestration    | MWAA                  | Cloud Composer        | Tasks / Airflow                 |
| Governance       | Glue / Lake Formation | Dataplex              | Snowflake governance            |
| BI               | QuickSight            | Looker                | Tableau / Power BI / Looker     |

These are representative technology choices, not exact feature-for-feature equivalents.

### 15.3 Why use both Iceberg and Redshift?

In this example, Iceberg provides open-format storage and large-scale engineering capabilities, while Redshift provides a dedicated analytical serving environment.

| Iceberg lakehouse             | Redshift warehouse                  |
| ----------------------------- | ----------------------------------- |
| Long-term raw history         | Business-ready analytical data      |
| Open table format             | Managed warehouse environment       |
| Multiple processing engines   | SQL-centric analytical processing   |
| Streaming and batch workloads | BI and reporting workloads          |
| Large-scale historical replay | Curated analytical models           |
| Flexible data processing      | Workload and concurrency management |

However, the duplication introduces additional storage, transfer and synchronization costs.

If Trino, Athena or another lakehouse SQL engine satisfies the organization's BI performance, governance and concurrency requirements, a separate Redshift copy may not be necessary.

## 16. Production scenario: designing for 2 TB of data per day

Assume an enterprise retailer generates the following daily data.

| Workload input | Value |
| --- | --- |
| Daily ingestion | 2 TB |
| Source systems | 50+ |
| Gold freshness SLA | 15 minutes |
| BI users | 500 |

| Daily source data | Volume |
| --- | --- |
| Clickstream events | 1,000 GB |
| Application logs | 500 GB |
| Order transactions | 200 GB |
| Inventory updates | 150 GB |
| Payments | 100 GB |
| Customer data | 50 GB |
| Total | 2,000 GB = 2 TB |

### 16.1 Storage capacity planning

Using decimal units:

**Annual raw input = 2 TB/day × 365 days = 730 TB/year.**

Assume the following illustrative storage requirements after compression and filtering.

| Layer              | Daily stored volume | Retention | Estimated storage |
| ------------------ | ------------------- | --------- | ----------------- |
| Staging            | 2 TB                | 3 days    | 6 TB              |
| Bronze             | 1 TB                | 365 days  | 365 TB            |
| Silver history     | 500 GB              | 365 days  | 182.5 TB          |
| Gold history       | 100 GB              | 365 days  | 36.5 TB           |
| Serving aggregates | 10 GB               | 365 days  | 3.65 TB           |
| **Total**          |                     |           | **593.65 TB**     |

Actual storage depends on compression, update frequency, snapshot retention, history policies, materialization, delete files, backups and replication.

The estimate assumes retained daily history rather than only current-state Silver tables.

#### Worked retained-storage estimate

[data-warehouse-diagram:edw-storage-budget]

Daily input is 2 TB; Bronze retains 50% of those input bytes, Silver 25%, Gold 5% and serving 0.5% under these compression/materialization assumptions. Staging retains three days, and historical layers retain 365 days.

Total = 6 + 365 + 182.5 + 36.5 + 3.65 = 593.65 TB. This assumes retained daily history, not only current-state entities, and excludes backups, replication, snapshot overhead and other physical costs. Bronze compression must retain the source fidelity required for replay.

### 16.2 Throughput planning

For 2 TB per day:

**Average input = 2 × 10¹² bytes ÷ 86,400 seconds ≈ 23.15 MB/s, using decimal units.**

The average ingestion throughput is approximately 23 MB/s.

However, capacity should be designed around peak workloads rather than average throughput.

Assuming a 10× peak factor:

**Assumed 10× peak ≈ 231.5 MB/s, rounded to about 232 MB/s for the stated benchmark scenario.**

The ingestion and processing platform should therefore be benchmarked against approximately 232 MB/s of peak incoming data under this assumption, with additional capacity for failures, retries and growth.

Processing throughput and network throughput may be significantly higher due to replication, shuffles and multiple transformation stages.

### 16.3 Freshness SLA planning

Suppose Gold data must become available within 15 minutes of the source transaction.

[data-warehouse-diagram:edw-freshness-budget]

| Stage | Budget |
| --- | --- |
| Source ingestion | 2 minutes |
| Bronze processing | 3 minutes |
| Silver transformation | 4 minutes |
| Gold transformation | 4 minutes |
| Serving publication | 1 minute |
| Buffer | 1 minute |
| Total | 15 minutes |

Each layer must have an explicit latency budget.

An important design consideration is scheduling delay. If Bronze, Silver and Gold are independently scheduled to run every 15 minutes, the total freshness delay can approach 45 minutes even before processing time is included.

Dependency-triggered execution, continuous processing or coordinated micro-batches can reduce this delay.

The SLA should be measured from source commit time to successful consumer availability, not merely from job start to job completion.

## 17. Production design trade-offs

### 17.1 Batch vs. streaming architecture

| Factor               | Batch                      | Streaming                           |
| -------------------- | -------------------------- | ----------------------------------- |
| Freshness            | Minutes to hours           | Seconds to minutes                  |
| Complexity           | Lower                      | Higher                              |
| Compute utilization  | Scheduled                  | Often continuous                    |
| Late data handling   | Relatively straightforward | More complex                        |
| State management     | Limited                    | Frequently required                 |
| Operational overhead | Lower                      | Higher                              |
| Suitable for         | Scheduled reporting        | Operational and real-time analytics |

Streaming should be introduced based on actual business latency requirements, not simply because it is a modern technology.

A monthly accounting report does not necessarily require a continuously running Spark streaming application.

### 17.2 Centralized vs. domain-oriented architecture

A centralized warehouse is operated primarily by a central data engineering team.

[data-warehouse-diagram:edw-centralized]

A domain-oriented architecture distributes ownership.

[data-warehouse-diagram:edw-domain-owned]

Domain-oriented ownership is commonly associated with data mesh principles.

| Centralized                        | Domain-oriented                                    |
| ---------------------------------- | -------------------------------------------------- |
| Easier centralized standardization | Greater domain autonomy                            |
| Central engineering bottleneck     | Distributed engineering ownership                  |
| Consistent platform practices      | Requires strong interoperability                   |
| Simpler initial governance         | Federated governance complexity                    |
| Suitable for smaller organizations | Useful for large organizations with mature domains |

Data mesh and medallion architecture can coexist. Each business domain may maintain its own Bronze, Silver and Gold data products.

### 17.3 Materialization vs. virtualization

| Materialized layer             | Virtual layer                          |
| ------------------------------ | -------------------------------------- |
| Stores transformation results  | Computes results at query time         |
| Predictable read performance   | Lower storage duplication              |
| Requires refresh processes     | Reflects available underlying data     |
| Additional storage and compute | Potentially repeated query processing  |
| Useful for heavy workloads     | Useful for lightweight transformations |

For example, a simple column renaming transformation may only require a view, while a complex aggregation across billions of transactions may justify a materialized table.

### 17.4 Single warehouse vs. multiple warehouses

A single warehouse is easier to manage but may experience resource contention.

For example, a large historical backfill could increase dashboard query latency.

Workload isolation can be achieved using separate compute resources, reservations, workload management, queues or multiple warehouses, depending on the platform.

| Workload             | Compute requirements             |
| -------------------- | -------------------------------- |
| Ingestion            | Sustained write throughput       |
| ETL transformations  | CPU, memory and shuffle capacity |
| Executive dashboards | Low latency                      |
| Ad hoc queries       | Flexible compute                 |
| Historical backfills | Large temporary capacity         |
| Machine learning     | Specialized processing           |

The objective is to prevent one workload from negatively affecting another.

## 18. Failure scenarios and recovery mechanisms

Senior data engineering interviews frequently focus on what happens when an architecture fails.

### 18.1 Source extraction fails halfway

**Problem:** An extraction job fails after loading 60% of a batch.

**Solution:** Track batch state, mark incomplete loads as unpublished, retry idempotently and validate source-to-target counts before promotion.

A typical batch control table:

```sql
CREATE TABLE pipeline_control (
    batch_id           VARCHAR(100),
    source_name        VARCHAR(100),
    start_time         TIMESTAMP,
    end_time           TIMESTAMP,
    watermark_from     VARCHAR(100),
    watermark_to       VARCHAR(100),
    records_extracted  BIGINT,
    records_loaded     BIGINT,
    status             VARCHAR(30)
);
```

Advance the extraction watermark only after the required durable processing has completed successfully.

### 18.2 Duplicate records after job restart

**Problem:** A pipeline writes data successfully but fails before committing its checkpoint.

After restarting, it processes the same records again.

**Solution:** Design for idempotency using stable business or event identifiers, source offsets, sequence-aware merges, and atomic commits where supported.

Exactly-once behavior must be evaluated across the complete source-processing-sink pipeline, not only within Kafka or Spark.

### 18.3 Silver layer succeeds but Gold fails

[data-warehouse-diagram:edw-gold-recovery]

The system should retry Gold using the previously committed Silver data rather than unnecessarily re-extracting source data.

Depending on the consumer requirements, the serving layer should continue exposing the last successful version and publish a freshness warning.

### 18.4 Source schema changes unexpectedly

Suppose the orders table introduces a new column named `discount_amount`.

The platform should detect the schema change, preserve source data, determine whether the change is compatible, update transformations and validate affected business metrics.

Additive nullable columns can often be handled automatically. Renames, incompatible type changes and changes in business meaning generally require stronger controls.

### 18.5 Late-arriving data

A transaction that occurred on December 1 arrives on December 8.

If the December 1 financial report has already been generated, the platform must decide whether to restate that date or recognize the transaction in a later accounting period.

The solution involves preserving both event time and ingestion time, defining late-arrival policies, reprocessing affected partitions and refreshing relevant aggregates.

For financial reporting, this decision should be governed by accounting rules rather than an engineering assumption.

### 18.6 Incorrect business logic deployed

Suppose the Gold layer calculates revenue incorrectly for seven days.

With sufficient raw history, versioned transformation code and deterministic processing:

[data-warehouse-diagram:edw-logic-repair]

This is one of the major benefits of layered warehouse architecture.

### 18.7 Partial publication of related tables

Suppose the pipeline publishes a new fact table before its corresponding dimension table is updated.

Consumers may see inconsistent results or unresolved foreign keys.

Possible solutions include transactional publication, snapshot-based consistency, versioned tables, atomic schema or view switching where supported, or consumer-visible publication manifests.

Individual table-level ACID guarantees do not automatically provide atomic consistency across multiple tables.

[data-warehouse-diagram:edw-publication]

## 19. Recommended architecture based on organization size

| Organization              | Typical architecture                                                             |
| ------------------------- | -------------------------------------------------------------------------------- |
| Small startup             | Source → Cloud warehouse → dbt → BI                                              |
| Growing company           | Sources → Raw storage → Silver → Gold → BI                                       |
| Large enterprise          | CDC + Batch → Lakehouse → EDW → Marts                                            |
| Financial institution     | Governed ingestion → Historical integration model → EDW → Risk and Finance marts |
| Real-time platform        | Kafka → Streaming → ODS + Lakehouse → Analytics                                  |
| AI-intensive organization | Object storage → Lakehouse → SQL analytics + ML platforms                        |

For a large enterprise already using Spark, Kafka, Iceberg and Airflow, a lakehouse-first hybrid architecture is a reasonable starting point, with a dedicated warehouse added where BI performance, SQL usability or workload isolation justify it.

It would be a mistake to introduce an ODS, Data Vault, three physical medallion layers, separate departmental warehouses and multiple streaming platforms without specific requirements for each.

## 20. Frequently asked follow-up interview questions

| Question                                               | Expected answer                                                                                    |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Can Bronze and staging be the same?                    | Yes, when Bronze provides the necessary landing, buffering and replay capabilities.                |
| Can Silver contain historical data?                    | Yes. Silver can contain both current-state entities and validated historical records.              |
| Does Gold always contain aggregated data?              | No. Gold can contain detailed dimensional fact tables.                                             |
| Is an EDW always the Gold layer?                       | No. An EDW may encompass multiple integration and presentation layers.                             |
| Is an ODS mandatory?                                   | No. It depends on operational data integration and freshness requirements.                         |
| Can BI directly query Silver?                          | Yes, if appropriate for the use case and permitted by governance policies.                         |
| Can data skip a medallion layer?                       | Yes, provided the required validation and governance responsibilities are satisfied.               |
| Should every table exist in all three layers?          | No. Unnecessary duplication should be avoided.                                                     |
| Can a data mart be implemented using views?            | Yes. Data marts can be physical or logical.                                                        |
| Is medallion architecture exclusive to Databricks?     | No. It is a technology-independent data refinement pattern.                                        |
| Can an EDW be built entirely using Iceberg?            | Yes, when suitable compute engines, modeling, governance and serving capabilities are provided.    |
| Can we use Snowflake or BigQuery for all layers?       | Yes. Separate schemas or datasets can implement logical architectural boundaries.                  |
| Is data mesh an alternative to medallion architecture? | No. Data mesh addresses ownership and organizational design, while medallion addresses refinement. |
| Can an ODS feed a warehouse?                           | Yes, but both can also receive data independently from shared ingestion pipelines.                 |
| Is a data catalog the same as a semantic layer?        | No. A catalog describes data assets; a semantic layer defines business-facing analytical concepts. |

## 21. Final interview-ready answer

If an interviewer asks, **"How would you design the end-to-end architecture of a modern enterprise data warehouse?"**, a strong answer would be:

> I would design a layered enterprise data platform that separates ingestion, storage, transformation, business modeling and consumption.
>
> At the source layer, data would originate from transactional databases, ERP systems, APIs, files and event-streaming platforms. Depending on latency requirements, I would use batch ingestion, CDC or streaming.
>
> Incoming data would be persisted in a raw or Bronze layer with sufficient source fidelity and metadata to support auditing and historical replay. A staging area would be used wherever load isolation, validation or bulk merge operations are required.
>
> The Silver layer would handle schema validation, deduplication, CDC processing, standardization, data quality and cross-system integration.
>
> The Gold layer would contain business-ready analytical models, including fact tables, conformed dimensions, enterprise metrics and historical business data. Depending on enterprise integration requirements, I might use dimensional modeling, a normalized enterprise model or Data Vault.
>
> On top of the integrated warehouse, I would build departmental data marts, materialized views and semantic models to optimize business consumption.
>
> If operational applications require near-real-time integrated data, I would introduce an ODS, potentially populated independently using the same CDC events.
>
> Across the entire architecture, I would implement orchestration, data lineage, metadata management, access controls, data quality, observability, idempotent processing, disaster recovery and cost optimization.
>
> For technology implementation, I could use Kafka and Debezium for CDC, Spark for transformations, S3 and Iceberg for lakehouse storage, Redshift for analytical serving and Airflow for orchestration.
>
> Finally, I would choose physical storage boundaries, processing frequencies and compute resources based on data volume, freshness SLAs, query concurrency, recovery requirements and business needs rather than blindly implementing every architectural layer.

## 22. Key concepts to remember

| Component      | Fundamental responsibility                        |
| -------------- | ------------------------------------------------- |
| Ingestion      | Move the data                                     |
| Staging        | Prepare and isolate the data load                 |
| Bronze         | Preserve the original data                        |
| Silver         | Make the data technically trustworthy             |
| Gold           | Make the data meaningful to the business          |
| EDW            | Integrate analytical data across the enterprise   |
| Data mart      | Make data useful for a particular business domain |
| ODS            | Provide integrated current operational data       |
| Semantic layer | Establish consistent analytical definitions       |
| Orchestration  | Coordinate pipeline execution                     |
| Governance     | Ensure controlled, secure and accountable usage   |
| Observability  | Ensure reliable data delivery                     |

**The ultimate objective of enterprise data warehouse architecture is not simply to store large volumes of data. It is to deliver the right data, with the right business meaning, to the right consumer, at the right time, with predictable performance, reliability and cost.**
