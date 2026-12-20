# How would you implement real-time or near-real-time ingestion into Redshift?

Amazon Redshift is primarily designed as a massively parallel processing (MPP), columnar analytical data warehouse. Although traditional warehouse architectures rely on scheduled batch ingestion, Redshift also supports continuous and near-real-time ingestion through database replication, streaming ingestion, CDC pipelines, and Zero-ETL integrations.

The objective is to reduce the time between an event occurring in a source system and that event becoming available for analytical queries.

For example, in a financial services organization:

- Customer transactions should appear in analytical dashboards within seconds.
- Loan repayment updates should be reflected in outstanding balance reports within minutes.
- Fraud detection systems should have access to recent transaction data.
- Operational database changes should be replicated without repeatedly performing full table loads.

A production-grade architecture must achieve these objectives while maintaining data consistency, scalability, fault tolerance, recoverability, and cost efficiency.

## 1. Different approaches to real-time ingestion into Redshift

There are six approaches, including scheduled batch COPY as a baseline for comparison.

| Approach                      | Typical ingestion latency\* | Best use case                           |
| ----------------------------- | --------------------------- | --------------------------------------- |
| AWS DMS                       | Seconds to minutes          | Operational database replication        |
| MSK/Kafka streaming ingestion | Seconds                     | Event-driven applications               |
| Kinesis streaming ingestion   | Seconds                     | Clickstream, IoT and application events |
| Zero-ETL integration          | Seconds to minutes          | Supported AWS database replication      |
| Spark + S3 + COPY/MERGE       | Seconds to several minutes  | Custom CDC and complex transformations  |
| Scheduled batch COPY          | Minutes to hours            | Large-scale periodic ingestion          |

Latency ranges are indicative design expectations, not guaranteed AWS SLAs. Actual latency depends on throughput, compute capacity, refresh behavior, source characteristics and concurrent workloads.

The most important architectural decision is whether you need **database state replication, event ingestion, or a customized data transformation pipeline**. These are related but different requirements.

## 2. Using AWS DMS for database replication

AWS Database Migration Service (DMS) enables continuous replication from operational databases into Amazon Redshift without repeatedly scanning entire source tables.

Common source databases include:

- PostgreSQL and MySQL
- Oracle
- Microsoft SQL Server
- Amazon Aurora
- MariaDB

DMS is particularly useful when migrating legacy databases or replicating operational data into an analytical warehouse.

### 2.1. AWS DMS architecture

DMS uses Amazon S3 as an intermediate staging area when Redshift is the target, as described in the [AWS DMS Redshift target guide](https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Target.Redshift.html). It transfers bulk data into Redshift using `COPY` and applies ongoing changes to target tables. This avoids the overhead of issuing an individual SQL statement for every source transaction when batch apply is enabled.

[data-warehouse-diagram:redshift-dms-replication]

### 2.2. How DMS replication works internally

DMS provides three migration modes.

| Migration mode  | Description                                                         |
| --------------- | ------------------------------------------------------------------- |
| Full load       | Copies existing source data                                         |
| CDC only        | Replicates ongoing database changes from a starting position        |
| Full load + CDC | Copies existing records and subsequently replicates ongoing changes |

For a new production warehouse, I would generally choose **Full load + CDC**.

#### Phase 1: Initial full load

Suppose PostgreSQL contains a transactions table with 500 million records.

DMS:

1. Establishes a CDC starting position.
2. Reads existing source records.
3. Converts records into transferable files.
4. Uploads files to Amazon S3.
5. Executes bulk loads into Redshift.
6. Captures source changes occurring during the full-load process.

#### Phase 2: Apply cached changes

While the initial full load runs, users may continue inserting, updating, and deleting records in PostgreSQL.

DMS captures and buffers those changes and applies them as the corresponding target tables complete their initial load.

This bridges the gap between the initial snapshot and ongoing replication.

#### Phase 3: Continuous CDC replication

After catching up, DMS continuously reads source transaction logs.

| Source database | CDC mechanism                                  |
| --------------- | ---------------------------------------------- |
| PostgreSQL      | Write-ahead log (WAL) through logical decoding |
| MySQL           | Binary logs                                    |
| Oracle          | Redo and archived redo logs                    |
| SQL Server      | Transaction-log-based capture mechanisms       |

Unlike timestamp-based incremental extraction, log-based CDC can capture hard deletes and committed updates without repeatedly scanning source tables.

### 2.3. Example of database replication

Suppose the source PostgreSQL table contains:

| transaction_id | customer_id | amount | status  |
| -------------- | ----------- | ------ | ------- |
| 101            | 501         | 5000   | PENDING |
| 102            | 502         | 8000   | SUCCESS |

The application performs these operations:

```sql
INSERT INTO transactions
VALUES (103, 503, 12000, 'SUCCESS');

UPDATE transactions
SET status = 'SUCCESS'
WHERE transaction_id = 101;

DELETE FROM transactions
WHERE transaction_id = 102;
```

DMS captures these changes and applies them in Redshift.

The resulting target state becomes:

| transaction_id | customer_id | amount | status  |
| -------------- | ----------- | ------ | ------- |
| 101            | 501         | 5000   | SUCCESS |
| 103            | 503         | 12000  | SUCCESS |

Redshift can therefore maintain an analytical replica of the operational table.

However, this current-state replica does not necessarily preserve every intermediate version of a record. If historical changes are required, an additional event history architecture may be necessary.

### 2.4. Implementation steps

**Step 1: Configure the source database**

For PostgreSQL, configure logical replication, appropriate replication permissions, replication slots, and sufficient WAL retention.

For MySQL, configure binary logging with row-based replication and suitable log retention.

**Step 2: Configure DMS replication resources**

Choose between provisioned DMS replication instances and DMS Serverless where supported.

Size replication resources based on:

- Source transaction rate.
- Initial dataset size.
- Number of replicated tables.
- Memory requirements for buffering changes.
- Network bandwidth.
- Expected transaction bursts.

**Step 3: Configure source and target endpoints**

An illustrative endpoint configuration:

```text
Source endpoint:
    Engine: PostgreSQL
    Database: payments
    Port: 5432

Target endpoint:
    Engine: Amazon Redshift
    Database: warehouse
    Port: 5439
```

The DMS replication compute must have network access to both endpoints.

**Step 4: Configure IAM and networking**

Use private subnets where practical, security group rules allowing required database connections, S3 access permissions, encryption keys, and Secrets Manager for credentials.

If enhanced VPC routing is enabled, ensure Redshift can access the staging bucket through the configured network route.

**Step 5: Configure table mappings**

Example:

```json
{
  "rules": [
    {
      "rule-type": "selection",
      "rule-id": "1",
      "rule-name": "transactions",
      "object-locator": {
        "schema-name": "public",
        "table-name": "transactions"
      },
      "rule-action": "include"
    }
  ]
}
```

**Step 6: Enable batch apply**

An illustrative fragment of the task configuration:

```json
{
  "TargetMetadata": {
    "BatchApplyEnabled": true
  }
}
```

Batch apply is important because Redshift is optimized for set-based operations rather than individual row modifications.

AWS recommends enabling batch apply for Redshift CDC workloads and using primary keys on both source and target tables. Without suitable keys, changes may be applied individually, reducing throughput.

For production workloads, I would also pre-create important Redshift tables where appropriate to control column types, distribution styles, sort keys and permissions.

### 2.5. Monitoring DMS replication

Important CloudWatch metrics include:

| Metric                    | Purpose                                 |
| ------------------------- | --------------------------------------- |
| `CDCLatencySource`        | Delay in capturing source changes       |
| `CDCLatencyTarget`        | Delay in applying changes to the target |
| `CDCIncomingChanges`      | Pending change backlog                  |
| `CPUUtilization`          | Replication compute utilization         |
| `FreeableMemory`          | Available memory                        |
| `FreeStorageSpace`        | Available replication storage           |
| `CDCThroughputRowsTarget` | Rate of applying records to target      |

Consider the following hypothetical monitoring example.

### Diagnosing DMS replication lag

| Illustrative metric | Value | Interpretation |
| --- | --- | --- |
| Source latency | 4 seconds | Source changes are being captured promptly |
| Target latency | 300 seconds | The downstream transfer or target apply path is falling behind |

I would investigate Redshift query contention, commit queue pressure, batch sizes, table keys, locks, network bandwidth and replication compute capacity.

### 2.6. Advantages and limitations of DMS

| Advantages                                 | Limitations                                         |
| ------------------------------------------ | --------------------------------------------------- |
| Managed CDC infrastructure                 | Replication lag can increase during peak workloads  |
| Supports multiple database engines         | Limited complex transformations                     |
| Supports initial loads and ongoing changes | Source log retention must be managed                |
| Handles inserts, updates and deletes       | Source and target data types may differ             |
| Reduces custom pipeline development        | Frequent updates can increase warehouse maintenance |
| Useful for legacy database integration     | Does not inherently provide complete event history  |

DMS is a strong choice for operational database replication, particularly when native Zero-ETL integration is unavailable or unsuitable.

## 3. How Redshift streaming ingestion works

Redshift streaming ingestion allows Redshift to directly consume events from streaming platforms without requiring an intermediate S3 staging layer.

Supported streaming sources include:

- Amazon Kinesis Data Streams.
- Amazon MSK Provisioned.
- Amazon MSK Serverless.
- Supported self-managed Apache Kafka deployments.
- Confluent Cloud Kafka.

Both provisioned Redshift and Redshift Serverless support streaming ingestion.

### 3.1. Internal architecture

[data-warehouse-diagram:redshift-native-streaming]

The central component is a **streaming materialized view**. See the [AWS streaming ingestion architecture](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-streaming-ingestion.html).

Unlike a traditional materialized view that is populated from warehouse tables, a streaming materialized view consumes data directly from an external stream.

The ingestion process works as follows:

1. Producers publish events to Kafka partitions or Kinesis shards.
2. Redshift establishes connections to the streaming platform.
3. During materialized view refresh, Redshift consumes available records in parallel.
4. Records are persisted within the materialized view.
5. Redshift tracks the consumed stream positions.
6. Subsequent refreshes consume incremental records.
7. Users query the materialized view using SQL.

The materialized view is effectively a persisted analytical landing layer.

## 4. Streaming ingestion using Apache Kafka and Amazon MSK

Consider a payment platform that publishes transaction events to Kafka.

### 4.1. Example Kafka event

Topic: `payment_events`

```json
{
  "event_id": "evt_10001",
  "transaction_id": 5001,
  "customer_id": 101,
  "amount": 15000,
  "currency": "INR",
  "status": "SUCCESS",
  "event_time": "2026-12-09T10:30:00Z"
}
```

Kafka provides durable event buffering and allows multiple independent consumers to process the same event stream.

For example, the same Kafka topic could feed Redshift, a fraud detection engine, a notification service and an S3 data lake independently.

### 4.2. Step 1: Configure IAM and network connectivity

For MSK IAM authentication, create an IAM role that Redshift can assume and grant appropriate cluster and topic permissions.

Relevant permissions include:

```text
kafka-cluster:Connect
kafka-cluster:DescribeTopic
kafka-cluster:ReadData
```

Additional discovery and authentication permissions depend on the configuration.

Ensure that the Redshift environment can resolve and reach the Kafka brokers, and that security groups, routes and TLS settings allow the connection.

For external Kafka deployments, use a supported TLS or mutual TLS configuration. MSK username/password authentication is not supported by native Redshift streaming ingestion.

### 4.3. Step 2: Create an external schema

For an IAM-authenticated MSK cluster:

```sql
CREATE EXTERNAL SCHEMA kafka_source
FROM KAFKA
IAM_ROLE 'arn:aws:iam::123456789012:role/redshift-streaming'
AUTHENTICATION IAM
URI 'b-1.example.kafka.amazonaws.com:9098,b-2.example.kafka.amazonaws.com:9098';
```

This external schema establishes the connection between Redshift and Kafka.

The ARN and broker endpoints are illustrative placeholders.

### 4.4. Step 3: Create a streaming materialized view

I would initially retain the raw event payload rather than performing complex transformations during ingestion.

```sql
CREATE MATERIALIZED VIEW raw_payment_events
AUTO REFRESH YES
AS
SELECT
    kafka_partition,
    kafka_offset,
    kafka_timestamp,
    kafka_key,
    kafka_value,
    refresh_time
FROM kafka_source."payment_events";
```

This preserves both event data and Kafka metadata.

Important metadata columns are:

| Column            | Purpose                                   |
| ----------------- | ----------------------------------------- |
| `kafka_partition` | Partition from which the event originated |
| `kafka_offset`    | Position within the partition             |
| `kafka_timestamp` | Kafka record timestamp                    |
| `kafka_key`       | Kafka message key                         |
| `kafka_value`     | Raw message payload                       |
| `refresh_time`    | Start time of the ingestion refresh       |

The combination of topic, partition and offset identifies a physical Kafka record.

The SQL syntax and available metadata are documented by AWS.

### 4.5. Step 4: Refresh the materialized view

Automatic refresh is enabled through:

```sql
AUTO REFRESH YES
```

You can also initiate a refresh manually.

```sql
REFRESH MATERIALIZED VIEW raw_payment_events;
```

Automatic refresh is not equivalent to a guaranteed fixed refresh interval. Refresh scheduling and completion depend on available resources and workload conditions.

### 4.6. Step 5: Parse JSON payloads

Redshift supports the `SUPER` data type for semi-structured data.

Create a downstream view:

```sql
CREATE VIEW parsed_payment_events AS
SELECT
    kafka_partition,
    kafka_offset,
    kafka_timestamp,
    CASE
        WHEN CAN_JSON_PARSE(kafka_value)
        THEN JSON_PARSE(kafka_value)
        ELSE NULL
    END AS payload
FROM raw_payment_events;
```

Extract business attributes:

```sql
SELECT
    payload.event_id::VARCHAR AS event_id,
    payload.transaction_id::BIGINT AS transaction_id,
    payload.customer_id::BIGINT AS customer_id,
    payload.amount::DECIMAL(18,2) AS amount,
    payload.status::VARCHAR AS status
FROM parsed_payment_events
WHERE payload IS NOT NULL;
```

In production, business-field type validation should also be implemented to handle malformed or incompatible values.

### 4.7. Step 6: Build near-real-time analytics

```sql
SELECT
    DATE_TRUNC('minute', kafka_timestamp) AS minute,
    COUNT(*) AS event_count,
    SUM(payload.amount::DECIMAL(18,2)) AS total_amount
FROM parsed_payment_events
WHERE payload.status::VARCHAR = 'SUCCESS'
  AND kafka_timestamp >= DATEADD(
      minute, -15, GETDATE()
  )
GROUP BY 1
ORDER BY 1;
```

This query can power an operational dashboard displaying recent successful payment events.

For financial reporting, the aggregation should instead use validated, business-deduplicated records and the appropriate business event timestamp.

### 4.8. Why native streaming ingestion can be faster than S3-based ingestion

| Path | Flow | Sources of latency |
| --- | --- | --- |
| Traditional S3-based ingestion | Kafka → consumer → S3 files → COPY → Redshift | File buffering, upload, orchestration and loading |
| Native streaming ingestion | Kafka → Redshift streaming materialized view | Source fetch, refresh scheduling and warehouse processing |

However, S3 staging remains valuable when long-term replay, data lake integration, independent recovery, or extensive transformations are required.

## 5. Streaming ingestion using Amazon Kinesis

Amazon Kinesis Data Streams is an AWS-managed streaming service commonly used for application logs, clickstream events, IoT telemetry, and real-time application analytics.

Conceptually, Kafka partitions and Kinesis shards serve similar parallelism purposes.

| Kafka                       | Kinesis                              |
| --------------------------- | ------------------------------------ |
| Topic                       | Data stream                          |
| Partition                   | Shard                                |
| Offset                      | Sequence number within a shard       |
| Message key                 | Partition key                        |
| Kafka broker infrastructure | AWS-managed streaming infrastructure |

### 5.1. Implementation

Suppose an e-commerce application publishes order events to a Kinesis stream called `order_events`.

Example event:

```json
{
  "order_id": 9001,
  "customer_id": 301,
  "order_amount": 2500,
  "event_type": "ORDER_CREATED"
}
```

Configure a Redshift IAM role with stream read permissions, such as `kinesis:GetRecords`, `kinesis:GetShardIterator` and `kinesis:ListShards`.

For encrypted streams, configure the necessary KMS permissions. For private connectivity, consider a Kinesis interface VPC endpoint.

Create the external schema:

```sql
CREATE EXTERNAL SCHEMA kinesis_source
FROM KINESIS
IAM_ROLE 'arn:aws:iam::123456789012:role/redshift-kinesis';
```

Create a streaming materialized view:

```sql
CREATE MATERIALIZED VIEW raw_order_events
AUTO REFRESH YES
AS
SELECT
    approximate_arrival_timestamp,
    partition_key,
    shard_id,
    sequence_number,
    kinesis_data,
    refresh_time
FROM kinesis_source.order_events;
```

Refresh the view:

```sql
REFRESH MATERIALIZED VIEW raw_order_events;
```

Query recent data:

```sql
SELECT
    approximate_arrival_timestamp,
    JSON_PARSE(kinesis_data) AS payload
FROM raw_order_events
WHERE CAN_JSON_PARSE(kinesis_data);
```

Redshift tracks the consumed records using stream, shard and sequence-number identities.

### 5.2. Kafka vs Kinesis: Which should you choose?

| Factor                 | Kafka / MSK                             | Kinesis                                             |
| ---------------------- | --------------------------------------- | --------------------------------------------------- |
| Portability            | High                                    | AWS-specific                                        |
| Ecosystem              | Kafka Connect, Streams, Debezium, Flink | AWS-native services                                 |
| Operational complexity | Depends on deployment                   | Generally lower                                     |
| CDC ecosystem          | Extensive                               | Supported through AWS services and custom producers |
| Partitioning unit      | Partition                               | Shard                                               |
| Ideal use case         | Enterprise event backbone               | AWS-native streaming applications                   |
| Redshift ingestion     | Native                                  | Native                                              |

For a large enterprise already using Kafka, Debezium, Spark and Flink, I would generally retain Kafka or MSK as the central event-streaming platform.

For an AWS-native application that requires a simpler managed streaming service, Kinesis can be a better fit.

## 6. What is Redshift Zero-ETL integration?

Zero-ETL integration is a managed AWS capability that automatically replicates data from supported source systems into Amazon Redshift, eliminating the need to build and operate a separate ingestion pipeline.

Traditional replication requires operating capture connectors, transfer infrastructure, staging and warehouse loading. With Zero-ETL, AWS manages the supported source-to-Redshift replication pipeline.

AWS handles much of the underlying change capture, initial synchronization, replication infrastructure, health monitoring and recovery.

### 6.1. Supported Zero-ETL sources

AWS offers Redshift Zero-ETL integrations across sources including:

| Source category        | Examples                                                                        |
| ---------------------- | ------------------------------------------------------------------------------- |
| Amazon Aurora          | Aurora MySQL, Aurora PostgreSQL                                                 |
| Amazon RDS             | Supported MySQL, PostgreSQL and Oracle configurations                           |
| NoSQL                  | Amazon DynamoDB                                                                 |
| Self-managed databases | Supported MySQL, PostgreSQL, SQL Server and Oracle integrations through AWS DMS |
| Enterprise databases   | Oracle Database@AWS                                                            |
| SaaS applications      | Salesforce, SAP, ServiceNow, Zendesk and others                                 |

Availability depends on database engine version, integration type, AWS Region and target warehouse configuration. Check the [supported Zero-ETL sources](https://docs.aws.amazon.com/redshift/latest/mgmt/zero-etl-using.html) and [source-specific limitations](https://docs.aws.amazon.com/redshift/latest/mgmt/zero-etl.reqs-lims.html).

An important distinction is that **Zero-ETL does not always mean real-time ingestion**.

For example, AWS documents a minimum replication latency of 15 minutes for DynamoDB integrations and one hour for application-source integrations. See the [source-specific Zero-ETL latency considerations](https://docs.aws.amazon.com/redshift/latest/mgmt/zero-etl.reqs-lims.html).

### 6.2. How Zero-ETL works internally

Consider an Aurora MySQL database containing:

```text
customers
transactions
accounts
loan_payments
```

At a conceptual level, Zero-ETL performs the following operations.

1. **Initial synchronization** — Existing source records are copied into the Redshift destination database.
2. **Change capture** — Supported source change mechanisms identify inserts, updates and deletes.
3. **Managed replication** — AWS transfers incremental changes to Redshift.
4. **Target synchronization** — Replicated tables are updated to reflect source state.
5. **Continuous analytics** — Users query synchronized data and build analytical models.

The exact capture and transfer mechanisms depend on the source. For example, DynamoDB integrations use an initial export followed by incremental exports, rather than behaving like a traditional relational transaction-log consumer.

### 6.3. Implementation steps using Aurora

#### Step 1: Prepare the Aurora source

Choose a supported engine and version, configure required database parameters, ensure tables have valid primary keys, and enable encryption and source permissions as required.

#### Step 2: Prepare Redshift

Create a supported Redshift provisioned warehouse or Serverless namespace.

Configure:

- Encryption.
- Integration resource policies.
- Case-sensitive identifiers where required.
- Source authorization.
- Sufficient compute capacity.

#### Step 3: Create the Zero-ETL integration

Using the AWS Management Console:

1. Select the Aurora source.
2. Create a Zero-ETL integration.
3. Select the target Redshift warehouse.
4. Configure filters if supported.
5. Wait for the integration to become active.

#### Step 4: Create a destination database

Retrieve the integration identifier:

```sql
SELECT integration_id
FROM SVV_INTEGRATION;
```

For an illustrative Aurora MySQL integration:

```sql
CREATE DATABASE operational_replica
FROM INTEGRATION
'12345678-1234-1234-1234-123456789012';
```

Aurora PostgreSQL integrations additionally require the appropriate source database name.

AWS documents the database creation process in its Redshift developer guide.

#### Step 5: Query the replicated tables

```sql
SELECT *
FROM operational_replica.sales.transactions;
```

Cross-database queries allow you to combine replicated operational data with warehouse data.

```sql
SELECT
    c.customer_name,
    SUM(t.amount) AS total_transaction_amount
FROM operational_replica.sales.transactions t
JOIN warehouse.analytics.dim_customer c
    ON t.customer_id = c.customer_id
GROUP BY c.customer_name;
```

I would treat the replicated database as a managed landing layer and create business transformations and dimensional models in a separate warehouse database.

### 6.4. Does Zero-ETL eliminate transformations?

No.

This is one of the most important interview points.

Zero-ETL eliminates much of the engineering effort involved in moving and synchronizing data. It does not eliminate the need for business transformations.

[data-warehouse-diagram:redshift-zero-etl-modeling]

Data cleansing, dimensional modeling, SCD processing, financial reconciliation, KPI calculations and data governance still need to be implemented.

Zero-ETL is therefore often an enabler of an **ELT architecture**, rather than a replacement for data engineering.

### 6.5. Historical data and Zero-ETL history mode

By default, a replicated table generally represents the current source state.

However, Redshift also supports history mode for applicable Zero-ETL integrations.

An example configuration is:

```sql
CREATE DATABASE operational_history
FROM INTEGRATION
'12345678-1234-1234-1234-123456789012'
SET HISTORY_MODE = TRUE;
```

History mode allows previous record versions to be retained.

For example:

| customer_id | status   | Active record |
| ----------- | -------- | ------------- |
| 101         | SILVER   | No            |
| 101         | GOLD     | No            |
| 101         | PLATINUM | Yes           |

This can reduce the need for custom historical replication logic.

However, it is not necessarily a replacement for business-specific SCD Type 2 modeling or a complete transaction audit log. Historical coverage can also be affected by full resynchronization, and retained record versions increase storage requirements.

## 7. Zero-ETL vs traditional CDC pipelines

Consider these alternative architectures.

[data-warehouse-diagram:redshift-cdc-comparison]

| Feature                   | Traditional CDC pipeline                  | Zero-ETL                                               |
| ------------------------- | ----------------------------------------- | ------------------------------------------------------ |
| Infrastructure            | Multiple independently managed components | Managed integration                                    |
| Development effort        | High                                      | Lower                                                  |
| Operational control       | High                                      | Limited                                                |
| In-flight transformations | Highly customizable                       | Limited or unavailable                                 |
| Event history             | Can preserve every captured event         | Current state by default; history mode where supported |
| Replay                    | Custom offset-based or S3-based replay    | Managed synchronization                                |
| Multiple consumers        | Naturally supported with Kafka            | Primarily target-oriented replication                  |
| Schema evolution          | Customizable                              | Managed within supported behavior                      |
| Source compatibility      | Broad connector ecosystem                 | Supported integration sources                          |
| Vendor dependency         | Potentially lower                         | Higher                                                 |
| Monitoring                | Custom end-to-end monitoring              | Managed metrics and integration status                 |
| Complex business logic    | Highly flexible                           | Implemented downstream                                 |

### 7.1. When would I choose Zero-ETL?

I would choose Zero-ETL when the source database supports it, the primary objective is warehouse replication, transformations can happen after ingestion, and there is no requirement for an independent event bus.

Example:

```text
Aurora MySQL
    → Zero-ETL
    → Redshift
    → SQL transformations
    → QuickSight
```

This architecture is particularly attractive for an AWS-native analytical system with a small data engineering team.

### 7.2. When would I choose traditional CDC?

I would choose Debezium, Kafka and a custom ingestion framework when:

- Multiple downstream systems consume the same changes.
- Full event-level replay is required.
- Events need enrichment or masking before reaching Redshift.
- Complex stream processing is required.
- Source-specific transformations are necessary.
- Historical auditing is critical.
- The organization has a multi-cloud or hybrid architecture.

For example, a financial transaction platform may have multiple independent consumers.

In this situation, Kafka is not merely a data ingestion tool. It is a shared integration platform that decouples producers from downstream applications.

Replacing it with Zero-ETL would not satisfy the same architectural requirements.

## 8. How would you handle duplicate events?

Duplicate events are common in distributed data systems.

They can occur because of producer retries, consumer failures, connector restarts, network timeouts, checkpoint recovery, historical replay, or upstream application bugs.

### 8.1. Physical duplicates vs business duplicates

This distinction is extremely important.

Suppose Kafka contains:

| Partition | Offset | Event ID | Amount |
| --------- | ------ | -------- | ------ |
| 0         | 100    | EVT-001  | 5000   |
| 0         | 101    | EVT-002  | 8000   |
| 0         | 102    | EVT-001  | 5000   |

There are three distinct physical Kafka records but only two unique business events.

Native Redshift streaming ingestion provides exactly-once ingestion for individual stream records, identified by their Kafka or Kinesis positions.

However, the two instances of `EVT-001` have different Kafka offsets.

Both can therefore legitimately be ingested.

**Exactly-once stream ingestion does not automatically guarantee exactly-once business processing.**

### 8.2. Financial impact of duplicates

| Payment event total | Amount |
| --- | --- |
| Without business deduplication | ₹18,000 |
| After business deduplication | ₹13,000 |
| Duplicate amount | ₹5,000 |

Without deduplication, dashboards overstate payment volume by approximately 38.5%.

### 8.3. Strategy 1: Generate a unique event identifier

Every event should contain a stable identifier.

```json
{
  "event_id": "payment-5001-version-3",
  "transaction_id": 5001,
  "source_version": 3,
  "status": "SUCCESS"
}
```

The same event should retain the same identifier during producer retries.

For CDC, event identities can be constructed using appropriate source log positions, transaction identifiers, operation sequence information and record keys.

### 8.4. Strategy 2: Deduplicate with window functions

```sql
SELECT *
FROM staging_payment_events
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY event_id
    ORDER BY ingestion_timestamp DESC,
             kafka_partition DESC,
             kafka_offset DESC
) = 1;
```

The `ROW_NUMBER()` function assigns a ranking to duplicate records.

Only one record per event identifier is retained.

This assumes duplicate events have identical business content. If the same event identifier contains conflicting payloads, I would quarantine the conflict rather than silently choosing one.

### 8.5. Strategy 3: Idempotent target writes

Create an analytical event table:

```sql
CREATE TABLE fact_payment_events (
    event_id VARCHAR(100) NOT NULL,
    transaction_id BIGINT NOT NULL,
    amount DECIMAL(18,2),
    event_time TIMESTAMP,
    PRIMARY KEY (event_id)
)
DISTSTYLE AUTO
SORTKEY (event_time);
```

Insert only new event identifiers from a deduplicated staging table. Serialize overlapping writers as described below:

```sql
INSERT INTO fact_payment_events (
    event_id,
    transaction_id,
    amount,
    event_time
)
SELECT
    source.event_id,
    source.transaction_id,
    source.amount,
    source.event_time
FROM deduplicated_payment_events AS source
WHERE NOT EXISTS (
    SELECT 1
    FROM fact_payment_events
    WHERE fact_payment_events.event_id = source.event_id
);
```

If the batch is replayed, an existing event is not inserted again.

However, Redshift primary key constraints are informational rather than enforced.

Therefore, I would also:

- Deduplicate source batches.
- Validate existing target uniqueness.
- Serialize overlapping writes to the same logical target.
- Maintain a processed-batch ledger.
- Commit target changes and progress records together.

Merely declaring a primary key is insufficient.

### 8.6. Handling failures after a successful commit

Consider this failure scenario:

```text
1. Spark consumes Kafka offsets 100–200.
2. Spark stages records in Redshift.
3. Redshift commits the target changes.
4. Spark crashes.
5. Spark checkpoint was not updated.
6. Spark restarts and reprocesses offsets 100–200.
```

Without an idempotent sink, duplicate records could be inserted.

A correctly implemented pipeline replays the batch safely because event identities and source versions prevent duplicate or stale modifications.

For custom consumers, I would update the Redshift ingestion ledger within the same database transaction as the target writes. The external consumer checkpoint is advanced only after the warehouse commit succeeds.

This provides exactly-once business outcomes despite potentially repeated delivery.

## 9. How would you handle out-of-order events?

Out-of-order events occur when their arrival sequence differs from the actual order of source changes.

Consider a payment status update.

| Source version | Status     | Event time | Arrival order |
| -------------- | ---------- | ---------- | ------------- |
| 1              | PENDING    | 10:00:00   | 1             |
| 2              | PROCESSING | 10:00:05   | 3             |
| 3              | SUCCESS    | 10:00:10   | 2             |

The events arrive in this sequence:

[data-warehouse-diagram:redshift-version-order]

If records are applied purely in arrival order, the final payment status incorrectly becomes `PROCESSING`.

### 9.1. Why events become out of order

Typical causes include network delays, concurrent producers, multiple Kafka partitions, distributed processing, retries, historical backfills and asynchronous upstream services.

Kafka guarantees ordering within a partition, not globally across the topic.

Even within a partition, append order does not necessarily represent the original business-event order when multiple producers or retries are involved.

### 9.2. Strategy 1: Use the business key as the partition key

For a transaction system:

```python
producer.send(
    "payment_events",
    key=str(transaction_id).encode(),
    value=event,
)
```

Events for the same transaction are normally routed to the same partition when partitioning remains consistent.

| Illustrative partition | Entity key | Versions in partition order |
| --- | --- | --- |
| P0 | Transaction 101 | V1 → V2 → V3 |
| P1 | Transaction 202 | V1 → V2 → V3 |
| P2 | Transaction 303 | V1 → V2 → V3 |

Partition numbers are illustrative; they depend on the serialized key and partitioner.

Ordering is maintained independently within each partition.

This is an effective first line of defense, but version-aware application is still necessary.

### 9.3. Strategy 2: Use source sequence numbers

Maintain an ordering attribute such as:

| Source            | Possible ordering attribute                    |
| ----------------- | ---------------------------------------------- |
| PostgreSQL        | WAL LSN and event sequence metadata            |
| MySQL             | Binlog file, position and row sequence         |
| Oracle            | SCN and additional operation ordering metadata |
| SQL Server        | LSN and event sequence                         |
| Application event | Monotonic entity version                       |
| Kafka             | Partition and offset                           |

A Kafka offset is useful for consumer progress and transport ordering, but it is not a universal business version.

Source-specific positions also need to be normalized correctly. For example, a PostgreSQL LSN should not be compared as an arbitrary string.

### 9.4. Strategy 3: Apply only newer versions

Create a current-state table:

```sql
CREATE TABLE payment_current (
    transaction_id BIGINT NOT NULL,
    status VARCHAR(30),
    amount DECIMAL(18,2),
    source_version BIGINT NOT NULL,
    is_deleted BOOLEAN NOT NULL,
    PRIMARY KEY (transaction_id)
)
DISTKEY (transaction_id);
```

Assume the staging records contain complete after-images, with a monotonically increasing source version for each transaction.

Deduplicate each micro-batch:

```sql
CREATE TEMP TABLE latest_payment_changes AS
SELECT *
FROM staging_payment_changes
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY transaction_id
    ORDER BY source_version DESC,
             ingestion_timestamp DESC
) = 1;
```

Apply changes in a transaction:

```sql
BEGIN;

UPDATE payment_current AS target
SET
    status = source.status,
    amount = source.amount,
    source_version = source.source_version,
    is_deleted = source.is_deleted
FROM latest_payment_changes AS source
WHERE target.transaction_id = source.transaction_id
  AND source.source_version > target.source_version;

INSERT INTO payment_current (
    transaction_id,
    status,
    amount,
    source_version,
    is_deleted
)
SELECT
    source.transaction_id,
    source.status,
    source.amount,
    source.source_version,
    source.is_deleted
FROM latest_payment_changes AS source
WHERE NOT EXISTS (
    SELECT 1
    FROM payment_current AS target
    WHERE target.transaction_id = source.transaction_id
);

COMMIT;
```

This pattern should run under a single-writer or appropriate concurrency-control mechanism for the target table.

If version 3 arrives before version 2, the later arrival of version 2 does not overwrite version 3.

The approach of keeping only the newest record in a batch is appropriate for full after-image current-state replication. Partial-update events may require ordered application of multiple changes.

### 9.5. Strategy 4: Preserve delete tombstones

Hard deletes introduce another ordering problem.

Suppose:

```text
Version 1: INSERT customer 101
Version 2: UPDATE customer 101
Version 3: DELETE customer 101
```

If version 3 physically deletes the target record, a delayed version 2 may subsequently arrive and recreate the deleted customer.

#### Preventing stale record resurrection

| Operation | Stored target state                 |
| --------- | ----------------------------------- |
| INSERT V1 | Customer 101, version 1             |
| DELETE V3 | Customer 101, version 3, deleted    |
| UPDATE V2 | Ignored because V2 is older than V3 |

Instead of immediately deleting all state, retain either a soft-delete record or a separate tombstone/version ledger.

Expose active records through a view:

```sql
CREATE VIEW active_payments AS
SELECT *
FROM payment_current
WHERE is_deleted = FALSE;
```

Delete tombstones can be purged only after the system's replay and late-arrival guarantees make older events impossible or safely rejectable.

### 9.6. Strategy 5: Use event-time watermarks

For time-window aggregations, stream processors such as Spark Structured Streaming or Flink can use event-time watermarks.

Example in PySpark:

```python
from pyspark.sql import functions as F

aggregated_df = (
    events_df
    .withWatermark("event_time", "10 minutes")
    .groupBy(F.window("event_time", "1 minute"))
    .agg(F.sum("amount").alias("total_amount"))
)
```

This allows the engine to maintain aggregation state for delayed events within the configured event-time tolerance.

Events arriving beyond the watermark may be dropped from stateful calculations, depending on the operation and engine behavior.

For financial workloads, I would preserve raw events and implement a late-event reconciliation process rather than silently discarding them.

Watermarks solve late-event aggregation problems; source versions solve stale-update problems. They are not interchangeable.

## 10. What are the limitations of continuous ingestion into Redshift?

Although Redshift supports continuous ingestion, it remains an analytical warehouse rather than a transactional database or a general-purpose stream processing engine.

### 10.1. Redshift is not optimized for individual row writes

Consider an application generating 100,000 events per second.

Issuing an individual statement for every event:

```sql
INSERT INTO transactions VALUES (...);
```

would result in significant overhead related to transaction processing, commits, locks, query execution and storage maintenance.

Instead, I would use streaming materialized views or batch-oriented writes.

### Continuous ingestion capacity example

Assume 100,000 events per second, a 30-second micro-batch interval and 1 KiB per event.

| Metric | Estimate |
| --- | --- |
| Events per micro-batch | 3,000,000 |
| Incoming payload throughput | 97.66 MiB/s |
| Raw payload per micro-batch | 2.86 GiB |
| Events per day | 8.64 billion |
| Individual writes per day if written one-by-one | 8.64 billion |
| Micro-batches per day | 2,880 |

These uncompressed payload estimates exclude replication, protocol overhead, metadata and transformation costs. Actual warehouse transaction counts depend on the implementation.

At 100,000 events per second with 30-second micro-batches, each batch would contain approximately 3 million records.

Batching substantially reduces the number of database operations required, although the warehouse still needs sufficient capacity to process the data volume.

### 10.2. Ingestion latency versus throughput

There is an inherent trade-off between freshness and ingestion efficiency.

### Micro-batch design trade-off

Short intervals improve responsiveness; larger batches generally amortize execution overhead. Validate the balance with representative loads.

| Batch interval | Advantages                      | Disadvantages                           |
| -------------- | ------------------------------- | --------------------------------------- |
| 1–5 seconds    | Very low buffering latency      | Frequent execution overhead             |
| 10–30 seconds  | Balanced freshness and batching | Requires continuous resources           |
| 1–5 minutes    | Efficient bulk processing       | Higher data latency                     |
| 15–60 minutes  | Lower orchestration overhead    | Unsuitable for time-sensitive analytics |

For many enterprise analytical workloads, a reliable 30–60 second freshness target is more valuable than attempting sub-second updates at significantly higher operational cost.

### 10.3. Streaming materialized view limitations

Native streaming ingestion has several important restrictions.

| Limitation                                                    | Production consideration                            |
| ------------------------------------------------------------- | --------------------------------------------------- |
| One source stream or topic per base streaming MV              | Create downstream models for multi-stream analytics |
| Direct joins in base streaming MVs are unsupported            | Perform joins in downstream views or tables         |
| Incremental maintainability is required                       | Keep ingestion logic simple                         |
| Limited replay based on stream retention                      | Maintain a durable S3 archive                       |
| Multiple streaming MVs on the same topic increase consumption | Prefer a shared raw ingestion MV                    |
| Automatic refresh depends on resources                        | Monitor refresh lag                                 |
| Malformed records can cause ingestion errors                  | Preserve raw payloads and quarantine failures       |
| Stream message size and authentication restrictions           | Validate producer and source configurations         |

These restrictions are documented in the AWS streaming ingestion guide.

### 10.4. Stream retention and replay limitations

Suppose Kafka retains events for seven days.

Redshift streaming ingestion becomes unavailable for ten days.

Assuming seven-day retention, the earliest three days of unconsumed events may no longer be recoverable directly from Kafka.

A production-grade system should maintain an independent durable archive.

```text
Kafka
  ├── Redshift streaming ingestion
  └── S3 raw event archive
```

The S3 archive could use partitioned Parquet files or Apache Iceberg tables.

If streaming ingestion fails beyond the retention window, missing data can be recovered from the archive and reconciled against the warehouse.

For custom CDC, version-aware writes ensure that replayed historical records do not overwrite newer records.

### 10.5. Frequent updates and deletes increase storage maintenance

Redshift uses columnar storage, and row modifications can create obsolete row versions that eventually need to be reclaimed.

Consider a customer table where each customer record is updated several times per minute.

Potential consequences include:

- Increased storage maintenance.
- Higher unsorted data percentages.
- Additional transaction overhead.
- Increased vacuum requirements.
- More expensive concurrent analytical queries.

Redshift provides automatic maintenance capabilities, but highly update-intensive workloads can still create performance pressure.

I would separate append-oriented events from mutable current-state tables.

```text
Raw transaction events:
    Append-oriented history

Current transaction state:
    Periodic version-aware upserts

Aggregated reporting tables:
    Incremental transformations
```

This separates the high-throughput ingestion workload from the expensive mutable analytical workload.

### 10.6. Ingestion competes with analytical workloads

Streaming ingestion consumes warehouse resources, including compute, memory, network bandwidth and storage I/O.

At the same time, BI dashboards and analytical workloads use many of the same resources.

For example, a daily financial reconciliation query may consume substantial compute while a high-volume streaming workload is attempting to refresh.

I would manage this through appropriate workload management, query priorities, scheduling, compute scaling and, where necessary, separate compute environments.

On supported provisioned configurations, WLM can help prioritize and isolate workloads. Redshift Serverless provides its own workload and capacity-management mechanisms.

For stronger isolation, data sharing between a producer warehouse and separate consumer warehouses can be considered.

### 10.7. Schema evolution

Suppose an application initially publishes:

```json
{
  "transaction_id": 1001,
  "amount": 5000
}
```

Later, the application changes the schema:

```json
{
  "transaction_id": 1001,
  "amount": "5000",
  "currency": "INR"
}
```

Potential problems include type conversion failures, malformed records, missing fields, failed downstream transformations and incorrect financial calculations.

I would implement a schema registry, backward-compatible data contracts, schema-version metadata, raw event retention, explicit type validation and quarantine handling.

Using `SUPER` for raw ingestion can make the landing layer more resilient, but it does not remove the need for downstream schema validation.

### 10.8. Cost of continuous ingestion

A continuous pipeline may require permanently running resources even during periods of low event volume.

| Component            | Cost driver                                             |
| -------------------- | ------------------------------------------------------- |
| MSK                  | Broker or serverless capacity, storage and transfer     |
| Kinesis              | Capacity mode, ingestion and retrieval                  |
| DMS                  | Replication instances or serverless capacity            |
| Redshift provisioned | Warehouse compute and storage                           |
| Redshift Serverless  | RPU consumption and storage                             |
| S3                   | Archive storage, requests and lifecycle                 |
| Spark/Flink          | Continuous processing compute                           |
| Zero-ETL             | Source, target and applicable integration-related usage |

Zero-ETL reduces operational complexity but does not imply zero infrastructure cost.

I would choose the freshness SLA based on the business value of receiving data earlier.

There is little benefit in paying for five-second ingestion if the business dashboard only refreshes once every hour.

### 10.9. Cross-table consistency and transaction boundaries

Suppose a financial transfer performs two updates within a source database transaction:

```sql
BEGIN;

UPDATE accounts
SET balance = balance - 10000
WHERE account_id = 101;

UPDATE accounts
SET balance = balance + 10000
WHERE account_id = 202;

COMMIT;
```

If a custom CDC pipeline processes the two changes independently and exposes them immediately, a dashboard could temporarily observe an incomplete transfer.

This is particularly important for:

- Financial balances.
- Accounting ledgers.
- Loan outstanding amounts.
- Inventory movements.
- Order and payment reconciliation.

I would preserve source transaction metadata where available, use transaction-aware processing where required, and publish reconciled analytical results only after the relevant data is complete.

Low ingestion latency alone does not guarantee a consistent business snapshot.

### 10.10. Zero-ETL specific limitations

Zero-ETL also has source-dependent constraints.

These include supported engine versions and Regions, data type compatibility, primary key requirements for relational sources, source-aligned replication, limited in-flight transformations and possible resynchronization after particular failures or infrastructure changes.

Consequently, I would validate source compatibility and recovery behavior before selecting it for critical financial or compliance workloads.

## 11. Designing an enterprise-grade near-real-time Redshift architecture

Consider the following hypothetical financial services requirements.

| Requirement               | Value                                  |
| ------------------------- | -------------------------------------- |
| Average event throughput  | 100,000 events/sec                     |
| Peak event throughput     | 300,000 events/sec                     |
| Average event size        | 1 KiB                                  |
| Analytics freshness SLA   | Under 60 seconds                       |
| Sources                   | PostgreSQL, Oracle, application events |
| Historical retention      | 7 years                                |
| Hard delete support       | Required                               |
| Event-level audit history | Required                               |
| Duplicate handling        | Required                               |
| Historical replay         | Required                               |

### 11.1. Proposed architecture

[data-warehouse-diagram:redshift-realtime-platform]

### 11.2. Responsibilities of each component

| Component                     | Responsibility                                              |
| ----------------------------- | ----------------------------------------------------------- |
| Debezium                      | Log-based PostgreSQL CDC                                    |
| AWS DMS                       | Replicate supported legacy database changes to Kafka        |
| Amazon MSK                    | Durable buffering and event distribution                    |
| Schema Registry               | Schema management and compatibility                         |
| Spark/Flink                   | Validation, enrichment, deduplication and stream processing |
| Amazon S3                     | Durable raw history and replay                              |
| Apache Iceberg                | Historical data management and analytical access            |
| Redshift streaming MV         | Fast access to recent raw events                            |
| Redshift staging              | Validated micro-batch data                                  |
| Redshift current-state tables | Version-aware updates and deletes                           |
| Redshift fact tables          | Reliable analytical models                                  |
| Airflow                       | Reconciliation, backfills and scheduled maintenance         |
| CloudWatch                    | Operational monitoring and alerting                         |

The direct streaming path and the curated processing path serve different requirements. I would avoid having both independently write the same canonical fact table.

### 11.3. Capacity estimation

At an average rate of 100,000 events per second and 1 KiB per event:

**Payload throughput = 100,000 × 1,024 = 102,400,000 bytes/sec.**

**This equals 102.4 MB/sec in decimal units.**

Daily data volume:

**Daily payload = 102.4 MB/sec × 86,400 sec = approximately 8.847 TB/day.**

| Uncompressed payload metric | Estimate |
| --- | --- |
| Average throughput | 102.4 MB/sec |
| Peak throughput | 307.2 MB/sec |
| Daily raw volume | 8.85 TB |
| Annual raw volume | 3.23 PB |

Estimates assume a constant average rate, decimal storage units and no compression.

For seven years, this would amount to approximately 22.6 PB of uncompressed event payloads.

Therefore, I would not automatically retain all raw event history inside Redshift.

Instead, I would keep a useful hot analytical window in Redshift and store long-term history in compressed S3/Iceberg storage.

### 11.4. Kafka partition sizing

Suppose load testing establishes a sustainable throughput of 5 MB/sec per partition for this workload, and we want to operate at no more than 70% of that rate.

**Effective partition throughput = 5 MB/sec × 0.70 = 3.5 MB/sec.**

At peak load:

**Required partitions = ceiling(307.2 / 3.5) = 88.**

I might initially evaluate approximately 96–120 partitions, followed by end-to-end load testing.

This is an illustrative capacity estimate, not a universal Kafka partition throughput limit. Actual sizing depends on message sizes, producer batching, replication factor, compression, broker resources, consumer parallelism and key skew.

### 11.5. Design the latency budget

### Target end-to-end latency budget

| Stage | Target |
| --- | --- |
| Source CDC capture | 3 seconds |
| Kafka publication | 2 seconds |
| Micro-batch buffering and processing | 15 seconds |
| Redshift ingestion | 10 seconds |
| Validation and transformation | 10 seconds |
| Dashboard refresh | 5 seconds |
| Total target | 45 seconds |
| Remaining headroom within a 60-second SLA | 15 seconds |

These are proposed engineering targets. They must be validated at peak throughput and under failure conditions.

I would define the SLA using end-to-end percentiles such as P95 and P99 rather than relying only on average latency.

## 12. Monitoring and alerting strategy

Continuous ingestion requires continuous observability.

### 12.1. Redshift system monitoring

Inspect streaming ingestion scan states:

```sql
SELECT *
FROM SYS_STREAM_SCAN_STATES
LIMIT 100;
```

Inspect streaming ingestion errors:

```sql
SELECT *
FROM SYS_STREAM_SCAN_ERRORS
LIMIT 100;
```

Inspect materialized view refresh history:

```sql
SELECT *
FROM SYS_MV_REFRESH_HISTORY
ORDER BY start_time DESC
LIMIT 20;
```

Monitor Zero-ETL integration status:

```sql
SELECT *
FROM SVV_INTEGRATION;
```

Inspect replicated table states:

```sql
SELECT *
FROM SVV_INTEGRATION_TABLE_STATE;
```

These system views help identify ingestion failures, refresh behavior, synchronization problems and integration health.

### 12.2. Measure end-to-end ingestion latency

Every event should ideally preserve:

```text
source_commit_timestamp
event_timestamp
kafka_timestamp
warehouse_ingestion_timestamp
processing_timestamp
```

For a curated table with these fields, measure latency as follows:

```sql
SELECT
    AVG(
        DATEDIFF(
            millisecond,
            source_commit_timestamp,
            warehouse_ingestion_timestamp
        )
    ) / 1000.0 AS avg_latency_seconds
FROM fact_payment_events
WHERE warehouse_ingestion_timestamp >=
      DATEADD(minute, -15, GETDATE());
```

For percentile-based monitoring:

```sql
SELECT
    PERCENTILE_CONT(0.95)
    WITHIN GROUP (
        ORDER BY DATEDIFF(
            millisecond,
            source_commit_timestamp,
            warehouse_ingestion_timestamp
        )
    ) / 1000.0 AS p95_latency_seconds
FROM fact_payment_events
WHERE warehouse_ingestion_timestamp >=
      DATEADD(minute, -15, GETDATE());
```

However, latency calculated only from successfully ingested records can hide missing or stalled ingestion.

Therefore, I would also monitor source progress, consumer lag, latest processed positions, heartbeat events and source-to-target count reconciliation.

### 12.3. Example operational dashboard

### Redshift ingestion health

Illustrative dashboard values, not live production metrics.

| Metric | Example |
| --- | --- |
| Incoming events/sec | 100,240 |
| Kafka consumer lag | 12,450 records |
| P95 ingestion latency | 32.4 seconds |
| P99 ingestion latency | 48.2 seconds |
| Duplicate event rate | 0.03% |
| Rejected event rate | 0.002% |

Track end-to-end P95 and P99 latency trends against the freshness SLA, alongside source progress and record reconciliation.

### 12.4. Alerting thresholds

| Metric                          | Warning            | Critical            |
| ------------------------------- | ------------------ | ------------------- |
| P95 ingestion latency           | Above 45 sec       | Above 60 sec        |
| Kafka lag age                   | Above 30 sec       | Above 60 sec        |
| Failed ingestion refreshes      | 1 failure          | Repeated failures   |
| Duplicate event rate            | Above 0.1%         | Above 1%            |
| Rejected event rate             | Above 0.01%        | Above 0.1%          |
| Source-to-target reconciliation | Temporary mismatch | Persistent mismatch |
| Replication task status         | Degraded           | Failed or stopped   |

These thresholds are illustrative. Actual thresholds should be based on historical baselines, source behavior, business risk and contractual SLAs.

## 13. Failure scenarios and recovery strategies

A senior data engineer should design the recovery process before the first production failure occurs.

| Failure scenario                 | Recovery strategy                                                  |
| -------------------------------- | ------------------------------------------------------------------ |
| Source database unavailable      | Resume from retained source transaction logs                       |
| DMS replication failure          | Restart from a valid replication checkpoint                        |
| Kafka broker failure             | Use replicated partitions and producer retries                     |
| Redshift temporarily unavailable | Buffer events in Kafka or Kinesis                                  |
| Spark processing failure         | Recover using durable checkpoints                                  |
| Duplicate micro-batch            | Replay using idempotent target writes                              |
| Out-of-order CDC updates         | Apply only valid newer source versions                             |
| Malformed events                 | Preserve raw payload and quarantine invalid data                   |
| Schema incompatibility           | Pause affected processing, migrate schema and replay               |
| Stream retention expired         | Recover from S3 archive or source snapshot                         |
| Accidental target deletion       | Restore and replay using a controlled recovery boundary            |
| Zero-ETL synchronization failure | Diagnose integration state and perform supported resynchronization |
| Historical backfill overlaps CDC | Apply source-version conflict protection                           |

A robust ingestion pipeline should be designed for recovery without permanent data loss, not merely successful execution under normal conditions.

## 14. How to select the appropriate ingestion architecture

| Business requirement                   | Recommended approach                                     |
| -------------------------------------- | -------------------------------------------------------- |
| Replicate supported Aurora databases   | Zero-ETL                                                 |
| Replicate legacy operational databases | AWS DMS or supported Zero-ETL                            |
| Real-time clickstream analytics        | Kinesis or MSK streaming ingestion                       |
| IoT telemetry analytics                | Kinesis streaming ingestion                              |
| Existing Kafka-based architecture      | Native Redshift streaming ingestion                      |
| Complex CDC transformations            | Debezium + Kafka + Spark/Flink                           |
| Financial audit history                | CDC + durable S3/Iceberg archive                         |
| Multi-consumer event processing        | Kafka/MSK                                                |
| Sub-second fraud detection             | Dedicated stream processor or operational serving system |
| Large periodic data loads              | S3 + COPY                                                |
| Minimal pipeline maintenance           | Zero-ETL where supported                                 |

## 15. Production readiness checklist

### Source and CDC

- Configure source log retention and replication permissions.
- Validate source keys and schema compatibility.
- Define initial snapshot and CDC boundaries.

### Reliability

- Implement stable event identifiers.
- Implement idempotent target writes.
- Protect against stale updates and deletes.
- Maintain durable checkpoints and replay history.
- Test failures, restarts and historical backfills.

### Performance

- Size Kafka partitions or Kinesis capacity.
- Benchmark Redshift ingestion at peak throughput.
- Optimize staging, distribution and sort keys.
- Isolate ingestion from analytical workloads.

### Security and governance

- Configure least-privilege IAM roles.
- Enable encryption and private connectivity.
- Implement data masking and access controls.
- Configure retention and audit policies.

### Observability

- Monitor source lag and warehouse freshness.
- Configure data quality and reconciliation checks.
- Implement actionable alerts and recovery runbooks.

## 16. Important interview concepts to remember

| Concept                    | Key understanding                                                |
| -------------------------- | ---------------------------------------------------------------- |
| AWS DMS                    | Managed database migration and continuous replication            |
| Native streaming ingestion | Direct ingestion from Kafka or Kinesis into materialized views   |
| Zero-ETL                   | Managed synchronization from supported sources                   |
| CDC                        | Captures incremental source changes                              |
| Exactly-once ingestion     | Prevents repeated ingestion of the same physical stream record   |
| Business deduplication     | Prevents repeated processing of the same logical event           |
| Idempotency                | Reprocessing produces the same correct outcome                   |
| Source version             | Prevents older updates from overwriting newer state              |
| Tombstone                  | Prevents deleted records from being incorrectly recreated        |
| Watermark                  | Controls late-event processing and aggregation state             |
| Micro-batching             | Balances throughput, freshness and transaction overhead          |
| Replay                     | Enables recovery and historical reprocessing                     |
| Backpressure               | Flow control that limits consumption when downstream processing falls behind |

## 17. Interview-ready answer

**How would you implement real-time or near-real-time ingestion into Redshift?**

I would first evaluate the source systems, expected throughput, freshness requirements, transformation complexity, data consistency requirements and historical replay needs.

For operational database replication, I would use AWS DMS with full-load and continuous CDC capabilities, enabling batch apply to efficiently synchronize changes into Redshift. For supported database sources, I would evaluate Zero-ETL integration because it significantly reduces ingestion infrastructure and operational complexity.

For application events, Kafka, MSK or Kinesis, I would use Redshift native streaming ingestion, which directly consumes stream records into streaming materialized views without requiring S3 as an intermediate staging layer.

If complex transformations, transaction-aware processing, enrichment or custom CDC handling are required, I would introduce Spark Structured Streaming or Flink and use micro-batch ingestion through staging tables and set-based Redshift operations.

To guarantee correctness, I would implement stable event identifiers, deduplication, idempotent writes, source-version-based conflict resolution, delete tombstones and durable progress tracking. I would preserve raw events in S3 or Apache Iceberg to support disaster recovery, historical backfills and audit requirements.

I would monitor source replication lag, Kafka consumer lag, Redshift refresh latency, end-to-end data freshness, duplicate rates and source-to-target reconciliation.

Finally, I would avoid treating Redshift as an OLTP database or a low-latency stream processing engine. Instead, I would exploit its MPP and columnar architecture through efficient ingestion, incremental transformations and workload isolation.

**The objective is not simply to ingest data as quickly as possible. It is to make accurate, consistent, recoverable and trusted data available within the required business SLA at a sustainable cost.**

The SQL examples and capacity estimates above are illustrative designs, not results from an executed Redshift deployment. Source-specific prerequisites, permissions, engine compatibility and throughput should be verified before production implementation.

### Official AWS references

- [AWS DMS with Amazon Redshift as a target](https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Target.Redshift.html)
- [Redshift streaming ingestion architecture](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-streaming-ingestion.html)
- [Streaming ingestion from Apache Kafka and MSK](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-streaming-ingestion-getting-started-MSK.html)
- [Streaming ingestion from Kinesis Data Streams](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-streaming-ingestion-getting-started.html)
- [Redshift Zero-ETL integrations](https://docs.aws.amazon.com/redshift/latest/mgmt/zero-etl-using.html)
- [Zero-ETL considerations and limitations](https://docs.aws.amazon.com/redshift/latest/mgmt/zero-etl.reqs-lims.html)
