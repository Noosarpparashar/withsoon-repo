# Compare the data ingestion and CDC capabilities of all three platforms.

Amazon Redshift, Snowflake, and Google BigQuery support batch ingestion, continuous streaming, incremental processing, and Change Data Capture (CDC). However, they differ significantly in how they ingest data, manage ingestion compute, capture source changes, maintain target tables, and guarantee delivery semantics.

Their fundamental approaches are:

[data-warehouse-diagram:dw-ingest-layers]

- **Redshift:** AWS-native integration, parallel bulk loading, streaming materialized views, and managed database replication.
- **Snowflake:** Independent ingestion compute, automated file ingestion, direct row streaming, and incremental processing through Streams and Tasks.
- **BigQuery:** Serverless batch ingestion, high-throughput streaming APIs, and native primary-key-based CDC processing.

## 1. High-level comparison

| Feature                       | Amazon Redshift                     | Snowflake                                  | BigQuery                                 |
| ----------------------------- | ----------------------------------- | ------------------------------------------ | ---------------------------------------- |
| Batch ingestion               | COPY                                | COPY INTO                                  | Load jobs                                |
| Primary object storage        | Amazon S3                           | S3, Azure Blob, GCS                        | Google Cloud Storage                     |
| Automated file ingestion      | Auto-copy / COPY JOB                | Snowpipe                                   | Scheduled or event-driven load jobs      |
| Direct streaming              | Streaming ingestion                 | Snowpipe Streaming                         | Storage Write API                        |
| Messaging integration         | Kafka/MSK, Kinesis                  | Kafka connector                            | Pub/Sub, Kafka via connectors            |
| Managed database replication  | Zero-ETL, AWS DMS                   | Openflow and external CDC connectors       | Datastream                               |
| Native incremental processing | Materialized views, MERGE           | Streams and Tasks                          | CDC, MERGE                               |
| Updates and deletes           | Zero-ETL or SQL DML                 | Streams and MERGE                          | Native CDC or SQL DML                    |
| Delivery-level deduplication  | Source offsets for native streaming | Channel offset tokens                      | Stream offsets                           |
| Business-level deduplication  | MERGE, SQL                          | MERGE, SQL                                 | Primary-key CDC, MERGE, SQL              |
| Infrastructure management     | Provisioned or serverless           | Managed warehouses and serverless services | Serverless ingestion and query execution |

The most important distinction for an interview is that **Redshift Zero-ETL, Snowflake Streams and Tasks, and BigQuery CDC do not operate at exactly the same architectural layer.** Zero-ETL replicates external source changes, Snowflake Streams tracks changes to Snowflake objects, and BigQuery CDC applies externally supplied row mutations.

## 2. Batch ingestion: Redshift COPY vs Snowflake COPY INTO vs BigQuery load jobs

Consider an organization that generates 1 TB of transaction data every day and needs to load it into its analytical warehouse.

All three platforms can ingest the data in parallel, but their execution mechanisms differ.

[data-warehouse-diagram:dw-ingest-batch]

Redshift loads S3 files using its MPP compute; Snowflake COPY uses a warehouse against a stage; BigQuery standard load jobs use managed ingestion capacity against compatible Cloud Storage. Each commits the defined successful load, while business-key deduplication and retry ledgers remain separate responsibilities.

### 2.1 Amazon Redshift COPY

The `COPY` command is Redshift's primary mechanism for high-throughput bulk data ingestion.

It uses Redshift's massively parallel processing (MPP) architecture to load data from multiple files concurrently rather than inserting records individually.

### How COPY works internally

1. The client submits a COPY command.
2. Redshift validates the target table and source permissions.
3. Input files are identified from the S3 path or manifest.
4. Available compute resources read and process files in parallel.
5. Records are distributed according to the target table's distribution strategy.
6. Data is encoded, organized into columnar blocks, and persisted.
7. The load transaction is committed.

### Example

```sql
CREATE TABLE transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(transaction_date);
```

```sql
COPY transactions
FROM 's3://finance-bucket/transactions/2026/12/13/'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftRole'
FORMAT AS PARQUET;
```

Redshift supports formats including CSV, JSON, Avro, Parquet, and ORC, subject to format-specific restrictions.

### Manifest-based loading

A manifest explicitly identifies which files belong to a particular ingestion batch.

```json
{
  "entries": [
    {
      "url": "s3://finance-bucket/transactions/file1.csv",
      "mandatory": true
    },
    {
      "url": "s3://finance-bucket/transactions/file2.csv",
      "mandatory": true
    }
  ]
}
```

```sql
COPY transactions
FROM 's3://finance-bucket/manifests/batch_001.json'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftRole'
MANIFEST
CSV
IGNOREHEADER 1;
```

A manifest fixes the intended immutable input set for a backfill or reconciliation. Repeating an ordinary COPY against it can still append those rows twice: combine the manifest with a transactional batch ledger or staged publication. For Parquet/ORC entries, include the required `meta.content_length`; the shown CSV manifest is a separate format example.

For Parquet and ORC manifests, additional file metadata is required.

### Automated ingestion using COPY JOB

Redshift also supports automated ingestion of newly created S3 objects using COPY JOB and S3 event integration.

```sql
COPY transactions
FROM 's3://finance-bucket/transactions/'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftRole'
FORMAT AS PARQUET
JOB CREATE transactions_copy_job
AUTO ON;
```

COPY JOB tracks files for automatic ingestion, but setup also requires the supported S3 event integration, permissions and compatible regional deployment. It is not a substitute for business-event deduplication across different objects. [COPY JOB](https://docs.aws.amazon.com/redshift/latest/dg/r_COPY-JOB.html).

### Production considerations

| Consideration      | Recommendation                                                    |
| ------------------ | ----------------------------------------------------------------- |
| File sizing        | Use multiple reasonably sized files                               |
| Parallelism        | Provide sufficient files or splittable data for available compute |
| Distribution       | Avoid low-cardinality or heavily skewed distribution keys         |
| Compression        | Prefer efficient columnar formats where appropriate               |
| Idempotency        | Maintain a batch ledger or use tracked automated ingestion        |
| Error handling     | Monitor `SYS_LOAD_ERROR_DETAIL`                                   |
| Monitoring         | Monitor `SYS_LOAD_HISTORY`                                        |
| Workload isolation | Prevent heavy ingestion from degrading critical BI workloads      |

A common mistake is repeatedly executing a conventional COPY command against the same S3 prefix. Unlike tracked automated ingestion, ordinary COPY does not automatically guarantee that previously loaded business records will be excluded.

### 2.2 Snowflake COPY INTO

Snowflake uses the `COPY INTO` command to load files from internal or external stages into native Snowflake tables.

A stage is a Snowflake object or storage location from which files can be loaded.

Snowflake supports external stages backed by:

- Amazon S3.
- Azure Blob Storage.
- Google Cloud Storage.

### How COPY INTO works internally

1. A virtual warehouse executes the COPY command.
2. Snowflake discovers eligible files in the stage.
3. Load metadata is checked to identify previously processed files.
4. Files are read and parsed in parallel.
5. Snowflake performs supported transformations and validations.
6. Records are organized into immutable micro-partitions.
7. Table metadata is updated.

Unlike Redshift, the developer does not specify how records are distributed among compute nodes.

### Example

Assume a storage integration named `s3_integration` has already been configured.

```sql
CREATE STAGE transactions_stage
URL = 's3://finance-bucket/transactions/'
STORAGE_INTEGRATION = s3_integration
FILE_FORMAT = (TYPE = PARQUET);
```

```sql
CREATE TABLE transactions (
    transaction_id NUMBER,
    customer_id NUMBER,
    transaction_date DATE,
    amount NUMBER(18,2)
);
```

```sql
COPY INTO transactions
FROM @transactions_stage
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
ON_ERROR = ABORT_STATEMENT;
```

The following transformed COPY and FORCE example are alternatives for illustration, not a sequence of loads to append repeatedly to the same target. Reconcile every deliberately reloaded file against the publication ledger.

### Transformation during loading

Snowflake can also perform supported column-level transformations while loading files.

```sql
COPY INTO transactions
FROM (
    SELECT
        $1:transaction_id::NUMBER,
        $1:customer_id::NUMBER,
        $1:transaction_date::DATE,
        $1:amount::NUMBER(18,2)
    FROM @transactions_stage
)
FILE_FORMAT = (TYPE = PARQUET);
```

This can eliminate simple preprocessing jobs for column extraction and type conversion.

### Automatic file deduplication

An important advantage of Snowflake COPY INTO is its file-loading metadata.

Snowflake normally avoids reloading files that it recognizes as already loaded into the target table. However, the metadata has retention-related limitations, and this mechanism does not deduplicate identical business records contained in different files.

The following option deliberately bypasses normal file-load protection:

```sql
COPY INTO transactions
FROM @transactions_stage
FORCE = TRUE;
```

It is useful for controlled reprocessing but can introduce duplicate rows.

### Production considerations

| Consideration    | Recommendation                                           |
| ---------------- | -------------------------------------------------------- |
| Warehouse sizing | Scale according to file volume and ingestion SLA         |
| File sizing      | Avoid excessive tiny files                               |
| Cost isolation   | Use a dedicated ingestion warehouse                      |
| Security         | Use storage integrations instead of embedded credentials |
| Deduplication    | Combine file metadata with business-key validation       |
| Schema evolution | Control automatic schema changes                         |
| Monitoring       | Use `COPY_HISTORY` and load history                      |

For example, you can use separate warehouses:

[data-warehouse-diagram:dw-ingest-snowcompute]

ETL, BI and data-science warehouses access the same authorized storage with independent warehouse compute. Separate warehouses do not remove conflicts caused by concurrent changes to the same data objects.

This provides strong compute isolation without maintaining three separate copies of the dataset.

### 2.3 BigQuery load jobs

BigQuery primarily uses asynchronous load jobs to ingest batch data from Google Cloud Storage or local files.

Unlike conventional Redshift COPY and Snowflake COPY INTO, BigQuery does not require you to provision a cluster or start a virtual warehouse for a standard load job.

Google manages the underlying ingestion infrastructure.

### Internal execution

1. The application submits a load job.
2. BigQuery validates permissions, schema, and source files.
3. Google-managed workers process the files in parallel.
4. Records are converted into BigQuery's managed columnar storage representation.
5. Partitioning and clustering organization is applied as configured.
6. The load is committed atomically.

### Example: Create the destination table

```sql
CREATE TABLE finance.transactions (
    transaction_id INT64,
    customer_id INT64,
    transaction_date DATE,
    amount NUMERIC
)
PARTITION BY transaction_date
CLUSTER BY customer_id;
```

### Load using the bq CLI

```bash
bq load \
  --source_format=PARQUET \
  finance.transactions \
  'gs://finance-bucket/transactions/2026/12/13/*.parquet'
```

### Load using Python

```python
from google.cloud import bigquery

client = bigquery.Client(project="my_project")
job_config = bigquery.LoadJobConfig(
    source_format=bigquery.SourceFormat.PARQUET,
    write_disposition=bigquery.WriteDisposition.WRITE_APPEND,
)
job = client.load_table_from_uri(
    "gs://finance-bucket/transactions/2026/12/13/*.parquet",
    "my_project.finance.transactions",
    job_config=job_config,
    job_id="transactions_20261213_batch001",
    location="US",
)
job.result()
```

Use the same job ID, project and location to look up the existing job after an ambiguous response or already-exists conflict; verify its configuration and immutable input manifest, then wait for its outcome. The shown example submits one load and waits. It does not implement recovery lookup, a permanent business-event ledger or deduplication across newly named jobs. The CLI example is an alternative submission, not an extra append after Python.

### Write dispositions

| Write disposition | Behavior                                              |
| ----------------- | ----------------------------------------------------- |
| `WRITE_APPEND`    | Append records to the target                          |
| `WRITE_TRUNCATE`  | Replace existing target data on successful completion |
| `WRITE_EMPTY`     | Fail if the destination already contains data         |

BigQuery batch load jobs support atomic completion and the listed formats, subject to their options and quotas. Shared-pool load compute can be free while storage, transfer and explicitly allocated load capacity have their own charges. The Python US location must match compatible bucket/dataset placement. [Batch loading](https://docs.cloud.google.com/bigquery/docs/batch-loading-data).

### Production considerations

| Consideration  | Recommendation                                                                         |
| -------------- | -------------------------------------------------------------------------------------- |
| Cost           | Standard batch loads using shared load capacity do not incur ingestion compute charges |
| File format    | Prefer Parquet or Avro                                                                 |
| Job quotas     | Combine small files into fewer load jobs                                               |
| Retry safety   | Use deterministic job IDs                                                              |
| Deduplication  | Use staging tables and MERGE when necessary                                            |
| Data residency | Ensure compatible bucket and dataset locations                                         |
| Monitoring     | Use `INFORMATION_SCHEMA.JOBS` and Cloud Logging                                        |

### 2.4 Batch ingestion comparison

| Characteristic        | Redshift COPY                                    | Snowflake COPY INTO                    | BigQuery load jobs                                                |
| --------------------- | ------------------------------------------------ | -------------------------------------- | ----------------------------------------------------------------- |
| Compute               | Redshift compute                                 | Virtual warehouse                      | Google-managed load infrastructure                                |
| Execution             | SQL command                                      | SQL command                            | Asynchronous job                                                  |
| Physical organization | Distribution and sort strategy                   | Micro-partitions                       | Managed storage, partitions and clustering                        |
| File tracking         | Manual for ordinary COPY; automatic for COPY JOB | Built-in load metadata                 | Job-level retry protection                                        |
| Cost model            | Provisioned compute or serverless usage          | Warehouse credits                      | Standard shared-pool batch loading is free                        |
| Transformation        | Parsing and limited conversion                   | Supported SQL transformations          | Schema conversion; complex transformations usually follow loading |
| Main advantage        | AWS integration and physical control             | Compute isolation and flexible loading | Operational simplicity                                            |

For a conventional daily batch pipeline, all three platforms are suitable. BigQuery generally requires the least ingestion infrastructure management, while Snowflake offers flexible warehouse isolation and Redshift offers more control over physical data organization.

## 3. Continuous streaming ingestion

Scheduled batch suits hour-level freshness; short micro-batches can also meet some minute-level SLAs. Continuous ingestion is appropriate when the required freshness and workload justify it. Measure the whole path rather than choosing solely from the batch/streaming label.

Typical use cases include fraud detection, financial transaction monitoring, customer activity tracking, logistics monitoring, and operational dashboards.

[data-warehouse-diagram:dw-ingest-streaming]

Redshift consumes supported source streams into streaming materialized views; Snowflake ingests rows through its selected streaming channel model; BigQuery ingests through the Storage Write API. Transformations, mutation application and consumer publication can add latency after ingestion.

### 3.1 Redshift streaming ingestion

Redshift supports native streaming ingestion from sources including Amazon Kinesis Data Streams, Amazon MSK, Apache Kafka, and supported Confluent Cloud Kafka configurations.

The traditional architecture was:

[data-warehouse-diagram:dw-ingest-rsfiles]

This introduces additional latency because the consumer must accumulate records, create files, upload them, and execute COPY.

Native streaming ingestion removes the intermediate S3 requirement.

[data-warehouse-diagram:dw-ingest-rsdirect]

### Implementation example

**Step 1: Create an external schema**

Replace the illustrative ARN/region/account and grant the required access. The CLUSTER_ARN path is supported for compatibility; AWS recommends the bootstrap-broker URI approach for current Kafka configurations. [External-schema options](https://docs.aws.amazon.com/redshift/latest/dg/r_CREATE_EXTERNAL_SCHEMA.html).

```sql
CREATE EXTERNAL SCHEMA kafka_schema
FROM MSK
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftMSKRole'
AUTHENTICATION IAM
CLUSTER_ARN 'arn:aws:kafka:region:account:cluster/example/id';
```

**Step 2: Create a streaming materialized view**

```sql
CREATE MATERIALIZED VIEW transaction_events_mv
AUTO REFRESH YES
AS
SELECT
    kafka_partition,
    kafka_offset,
    kafka_timestamp,
    kafka_key,
    kafka_value
FROM kafka_schema."transactions";
```

**Step 3: Manually refresh if required**

```sql
REFRESH MATERIALIZED VIEW transaction_events_mv;
```

**Step 4: Query the ingested data**

```sql
SELECT
    kafka_partition,
    kafka_offset,
    JSON_PARSE(kafka_value) AS transaction_data
FROM transaction_events_mv
WHERE CAN_JSON_PARSE(kafka_value);
```

### How it works internally

Redshift maintains progress against the source stream, retrieves new records during refresh operations, and incrementally updates the streaming materialized view.

For Kafka, a record's ingestion identity can be associated with:

```text
Topic + Partition + Offset
```

The native ingestion guarantee is scoped to source record identities, such as Kafka topic/partition/offset; include source cluster and topic lifecycle when constructing a durable cross-system identity. Recreated ingestion state, expired retention, intentionally filtered records and business duplicates need separate recovery policies. [Redshift streaming ingestion](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-streaming-ingestion.html).

### Advantages and limitations

| Advantages                           | Limitations                                      |
| ------------------------------------ | ------------------------------------------------ |
| No intermediate S3 requirement       | Materialized-view-based ingestion                |
| Native Kafka and Kinesis integration | Refresh latency depends on available resources   |
| Managed stream progress              | Additional processing for business-level upserts |
| Low-latency analytical access        | Ingestion can compete with warehouse queries     |
| Supports provisioned and serverless  | Source retention must accommodate outages        |

### Production recommendation

Keep the base streaming materialized view relatively simple. Perform complex transformations, joins, and business-level deduplication downstream.

The filtered JSON query exposes parseable records; invalid payloads are still present in the simple raw MV and must be separately inspected/quarantined with their source identity. A WHERE filter alone does not create a DLQ. Keep the source retention and raw archive sufficient for replay.

### 3.2 Snowflake continuous ingestion

Snowflake provides two major continuous ingestion mechanisms:

- Snowpipe for continuous file ingestion.
- Snowpipe Streaming for direct row ingestion.

### A. Snowpipe

Snowpipe automatically ingests newly arriving files from cloud storage using Snowflake-managed compute.

[data-warehouse-diagram:dw-ingest-snowpipe]

New staged files trigger cloud notifications to Snowpipe, which loads the target using managed compute. Configure notification routing, integrations and permissions outside the pipe definition.

### Implementation

```sql
CREATE PIPE transactions_pipe
AUTO_INGEST = TRUE
AS
COPY INTO transactions
FROM @transactions_stage
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
ON_ERROR = SKIP_FILE;
```

The pipe uses `ON_ERROR = SKIP_FILE`: Snowpipe does not support the ordinary COPY option `ABORT_STATEMENT`. A malformed file is skipped and must trigger monitoring, reconciliation and a controlled reload after correction. This is a file-integrity policy, not a guarantee that every source row was loaded. [CREATE PIPE options](https://docs.snowflake.com/en/sql-reference/sql/create-pipe).

Monitor the pipe using:

```sql
SELECT SYSTEM$PIPE_STATUS('TRANSACTIONS_PIPE');
```

Inspect loading history using:

```sql
SELECT *
FROM TABLE(
    INFORMATION_SCHEMA.COPY_HISTORY(
        TABLE_NAME => 'TRANSACTIONS',
        START_TIME => DATEADD(
            'HOUR', -1, CURRENT_TIMESTAMP()
        )
    )
);
```

Snowpipe is appropriate when producers generate files frequently and the freshness requirement is approximately one or several minutes, depending on workload conditions.

### B. Snowpipe Streaming

Snowpipe Streaming removes the file-staging requirement and allows applications to write rows directly into Snowflake.

[data-warehouse-diagram:dw-ingest-sfstream]

Applications can also integrate through supported SDKs and APIs.

Named Channels support per-channel ordering and source-offset recovery when the writer coordinates commits correctly. Elastic Channels simplify scaling but provide at-least-once delivery without offset tokens, server-side deduplication or ordered appends. Do not apply the Named Channel recovery example to an Elastic Channel. [Channel-type comparison](https://docs.snowflake.com/en/user-guide/snowpipe-streaming/snowpipe-streaming-choosing-channel-type).

Treat low-seconds ingestion-to-query visibility as a feature/workload target, not the end-to-end source-commit SLA. Benchmark the selected connector, channel type, acknowledgment/visibility boundary, transformations and reporting path.

### Exactly-once ingestion using offset tokens

Suppose a Kafka partition contains these records:

| Kafka offset | Event         |
| ------------ | ------------- |
| 100          | Transaction A |
| 101          | Transaction B |
| 102          | Transaction C |
| 103          | Transaction D |

Assume Snowflake has committed records through offset 102, and the connector crashes.

After restarting, the connector retrieves the last committed offset token, resumes from the appropriate position, and continues processing offset 103.

Correct recovery requires a replayable source, durable channel identity, and proper offset management.

[data-warehouse-diagram:dw-ingest-tokens]

### Snowpipe vs Snowpipe Streaming

| Feature                     | Snowpipe                          | Snowpipe Streaming             |
| --------------------------- | --------------------------------- | ------------------------------ |
| Input                       | Files                             | Individual rows or row batches |
| Intermediate object storage | Required for staged files         | Not required                   |
| Trigger                     | File arrival                      | Application writes             |
| Latency                     | Typically around a minute or more | Potentially seconds            |
| Deduplication               | File-loading metadata             | Channel offset management      |
| Compute                     | Snowflake-managed                 | Snowflake-managed              |
| Best use case               | Continuous micro-batch            | Real-time event ingestion      |

### 3.3 BigQuery streaming ingestion

BigQuery provides two primary streaming interfaces:

1. The REST streaming insert interface, historically known as `tabledata.insertAll`.
2. The gRPC-based BigQuery Storage Write API.

For new high-throughput production pipelines, the gRPC Storage Write API is generally preferable.

### Typical architecture

[data-warehouse-diagram:dw-ingest-bqpipe]

Application events can pass through durable Pub/Sub, optional Dataflow validation/windowing and the Storage Write API into analytical tables. Direct writers and managed connectors choose their own supported delivery configuration; Pub/Sub presence alone does not select exactly-once writes.

Dataflow is optional. Applications can write directly to BigQuery when complex stream transformations are unnecessary.

### Storage Write API stream types

| Stream type                   | Visibility                                       | Delivery semantics                           |
| ----------------------------- | ------------------------------------------------ | -------------------------------------------- |
| Default                       | Immediately queryable after successful ingestion | At least once                                |
| Application-created committed | Immediately queryable                            | Exactly once when offsets are used correctly |
| Pending                       | Visible after batch commit                       | Atomic batch commit with offset support      |
| Buffered                      | Visible after explicit flushing                  | Controlled visibility with offset support    |

### How exactly-once ingestion works

Suppose an application writes the following batches to an application-created committed stream:

| Starting stream offset | Number of records | Records covered |
| ---------------------- | ----------------- | --------------- |
| 0                      | 100               | 0–99            |
| 100                    | 100               | 100–199         |
| 200                    | 100               | 200–299         |

If the second request succeeds but its acknowledgement is lost, the application retries using offset 100.

The Storage Write API detects the already-used stream offset rather than appending the same batch again.

An application-created committed stream with correctly persisted offsets can reject a retried used position instead of appending another batch. On an ambiguous result, verify the expected stream, offset and retained batch before proceeding. This is not default-stream deduplication and does not prevent duplicate business events at other offsets/streams. [Storage Write API streams](https://docs.cloud.google.com/bigquery/docs/write-api).

### Advantages

BigQuery's streaming approach is particularly useful for high-throughput event pipelines because it supports asynchronous writes, parallel producers, managed storage, and integration with distributed stream processors without requiring persistent ingestion clusters.

### Production considerations

Monitor API quotas, request failures, retry rates, unacknowledged writes, producer backpressure, streaming throughput, and the time between event creation and query visibility.

Use deterministic event identifiers even when exactly-once stream offsets are enabled.

[data-warehouse-diagram:dw-ingest-streamoffset]

## 4. Comparing Redshift Zero-ETL, Snowflake Streams and Tasks, and BigQuery CDC

### 4.1 Understanding CDC

Change Data Capture is the process of identifying changes in a source system and propagating those changes to downstream systems.

Consider a PostgreSQL source table:

| customer_id | name  | balance |
| ----------- | ----- | ------- |
| 101         | Rahul | ₹50,000 |
| 102         | Aman  | ₹80,000 |
| 103         | Rohit | ₹30,000 |

The following operations occur:

```sql
UPDATE customers
SET balance = 60000
WHERE customer_id = 101;

DELETE FROM customers
WHERE customer_id = 102;

INSERT INTO customers
VALUES (104, 'Vikas', 90000);
```

A CDC system propagates these three changes rather than reloading the entire customer table.

[data-warehouse-diagram:dw-ingest-cdcstate]

Initial customers are **101 Rahul INR 50,000; 102 Aman INR 80,000; 103 Rohit INR 30,000**. Updating 101 to **60,000**, deleting 102 and inserting **104 Vikas 90,000** produces customers **101, 103, 104**, with combined illustrative INR balances **180,000**. These are state balances, not transaction revenue.

A CDC architecture generally has five responsibilities:

| Responsibility     | Description                        |
| ------------------ | ---------------------------------- |
| Initial snapshot   | Replicate existing source records  |
| Change capture     | Read ongoing database mutations    |
| Transportation     | Deliver changes reliably           |
| Ordering           | Resolve out-of-order events        |
| Change application | Apply inserts, updates and deletes |

The three platforms distribute these responsibilities differently.

### 4.2 Amazon Redshift Zero-ETL

Redshift Zero-ETL is a managed replication solution that makes data from supported operational sources available in Redshift without requiring developers to maintain a traditional replication pipeline.

Supported integration options include eligible Aurora, RDS, DynamoDB, and other AWS-supported sources. Availability and capabilities depend on the source engine, version, and region.

[data-warehouse-diagram:dw-ingest-zeroetl]

A traditional path can combine database logs, Debezium/DMS, Kafka, a processor, optional S3 staging and COPY/MERGE. Supported Zero-ETL instead manages source synchronization and ongoing replication into a Redshift replicated database. Business transformations and serving publication still follow replication.

### Implementation steps

**Step 1: Configure the source database.** Ensure the source engine and version support Zero-ETL, enable the required replication settings, and validate table primary keys and supported data types.

**Step 2: Configure Redshift.** Prepare a supported provisioned cluster or serverless namespace, configure encryption and permissions, and authorize the source integration.

**Step 3: Create the Zero-ETL integration.** Use the AWS console, CLI, or API to select the source, target, and replication filters.

**Step 4: Create the destination database.**

```sql
CREATE DATABASE operational_replica
FROM INTEGRATION 'integration-id';
```

**Step 5: Query replicated data.**

```sql
SELECT *
FROM operational_replica.public.customers;
```

**Step 6: Build analytical tables in a separate writable database.**

Connect to that writable database first; `analytics.customer_summary` below is a two-part **schema.table** name within it. Create the analytics schema separately. The source transactions are assumed to have one validated INR amount scope; use currency grouping or governed FX conversion for multiple currencies.

```sql
CREATE TABLE analytics.customer_summary AS
SELECT
    customer_id,
    SUM(amount) AS total_transaction_amount
FROM operational_replica.public.transactions
GROUP BY customer_id;
```

### How Zero-ETL handles changes

AWS manages the initial synchronization and ongoing incremental replication. For supported relational database sources, inserts, updates, and deletes are propagated to the target without requiring manually scheduled MERGE operations.

Current-state replication is the default. History mode can retain prior versions/deletes for supported integrations, with additional retained data and source-specific limits. It is not a universal immutable compliance archive. [Zero-ETL history mode](https://docs.aws.amazon.com/redshift/latest/mgmt/zero-etl-history-mode.html).

### Monitoring Zero-ETL

```sql
SELECT *
FROM SVV_INTEGRATION;
```

```sql
SELECT *
FROM SVV_INTEGRATION_TABLE_STATE;
```

Monitor replication lag, integration state, failed tables, synchronization status, duplicate-row warnings, and source schema changes.

### Limitations

Zero-ETL does not mean that all ETL disappears.

| Limitation                        | Impact                                                        |
| --------------------------------- | ------------------------------------------------------------- |
| Supported sources only            | Arbitrary databases may need another integration              |
| Source compatibility requirements | Engine versions and data types must be checked                |
| Primary-key requirements          | Some tables may require remediation before replication        |
| Generally read-only replica       | Transformations need separate writable tables                 |
| Limited in-transit transformation | Business logic is normally applied downstream                 |
| Source-dependent freshness        | Different integrations have different latency characteristics |

DynamoDB Zero-ETL has a documented minimum fifteen-minute replication cadence/latency, so it cannot be assumed to meet the later under-sixty-second scenario. Validate each source/version/region and measure capture-to-consumer latency. [Zero-ETL source limitations](https://docs.aws.amazon.com/redshift/latest/mgmt/zero-etl.reqs-lims.html).

### 4.3 Snowflake Streams and Tasks

Snowflake Streams and Tasks provide a framework for incremental processing within Snowflake.

**A Snowflake Stream is not equivalent to a Kafka stream or a PostgreSQL WAL reader.**

It tracks changes to a supported Snowflake object, whereas a Task executes processing logic on a schedule or when data becomes available.

For external database CDC, another component must first replicate the source changes into Snowflake. This can be Snowflake Openflow, Debezium with Kafka, Fivetran, or another replication connector.

### End-to-end architecture

[data-warehouse-diagram:dw-ingest-internal]

An external database connector first captures and lands changes in Snowflake. Streams expose unconsumed changes to supported Snowflake objects; Tasks execute the downstream application/transformations. Raw immutable event history remains available independently of a current-state projection.

### A. Snowflake Streams

A Stream maintains an offset representing a position in an object's change history. It does not create a full physical copy of the source table.

Snowflake supports different stream types, including standard streams, append-only streams, and insert-only streams for certain external objects.

For an append-only CDC event landing table:

```sql
CREATE STREAM customer_cdc_stream
ON TABLE customer_cdc_raw
APPEND_ONLY = TRUE;
```

For tracking inserts, updates, and deletes made directly to a Snowflake table:

```sql
CREATE STREAM customer_table_stream
ON TABLE customers;
```

### Stream metadata columns

| Column              | Purpose                                      |
| ------------------- | -------------------------------------------- |
| `METADATA$ACTION`   | INSERT or DELETE                             |
| `METADATA$ISUPDATE` | Identifies records associated with an update |
| `METADATA$ROW_ID`   | Row identifier                               |

A standard Stream represents an update using a DELETE for the old row and an INSERT for the new row.

For example:

| customer_id | balance | ACTION | ISUPDATE |
| ----------- | ------- | ------ | -------- |
| 101         | 50000   | DELETE | TRUE     |
| 101         | 60000   | INSERT | TRUE     |

A standalone delete has a DELETE action without the update flag.

Standard Streams expose net changes between offsets, not necessarily every intermediate source mutation. Their offset advances with a successful consuming transaction and rolls back with it; a SELECT alone does not consume it. [Stream semantics](https://docs.snowflake.com/en/user-guide/streams-intro).

### Stream consumption

Suppose a Stream is created when the table is at version V1.

A successful consuming transaction advances the stream offset. A SELECT alone does not consume the stream.

If the consuming transaction fails and rolls back, its offset does not advance.

This allows a failed processing operation to be retried.

[data-warehouse-diagram:dw-ingest-streamtx]

### B. Snowflake Tasks

Tasks execute SQL statements, stored procedures, or task graphs. They can be scheduled or triggered by stream changes.

```sql
CREATE TASK process_customer_changes
WAREHOUSE = ETL_WH
WHEN SYSTEM$STREAM_HAS_DATA('CUSTOMER_CDC_STREAM')
AS
CALL apply_customer_changes();
```

Enable the Task:

```sql
ALTER TASK process_customer_changes RESUME;
```

Snowflake supports both user-managed warehouse tasks and serverless tasks.

### C. Implementing CDC using MERGE

Assume external CDC events arrive in `customer_cdc_raw` with the following schema:

```sql
CREATE TABLE customer_cdc_raw (
    customer_id NUMBER NOT NULL,
    name VARCHAR,
    balance NUMBER(18,2),
    operation VARCHAR NOT NULL,
    source_version NUMBER NOT NULL,
    event_id VARCHAR NOT NULL,
    ingestion_time TIMESTAMP_NTZ
);
```

The operations are `I`, `U`, and `D`.

A robust current-state table can retain logical tombstones:

```sql
CREATE TABLE customers_current (
    customer_id NUMBER NOT NULL,
    name VARCHAR,
    balance NUMBER(18,2),
    source_version NUMBER NOT NULL,
    is_deleted BOOLEAN NOT NULL
);
```

The earlier stream/task definitions demonstrate alternatives. For the complete example below, create `customer_cdc_stream` once against the validated raw table and use one intended consumer; do not run both example consumers against the same stream. Independent downstream consumers require separate streams. The earlier stored-procedure task also requires its procedure to be implemented.

Create an append-only Stream:

```sql
CREATE STREAM customer_cdc_stream
ON TABLE customer_cdc_raw
APPEND_ONLY = TRUE;
```

Create a triggered Task:

```sql
CREATE TASK process_customer_cdc
WAREHOUSE = ETL_WH
WHEN SYSTEM$STREAM_HAS_DATA('CUSTOMER_CDC_STREAM')
AS
MERGE INTO customers_current AS t
USING (
    SELECT
        customer_id,
        name,
        balance,
        operation,
        source_version
    FROM customer_cdc_stream
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY source_version DESC,
                 event_id DESC
    ) = 1
) AS s
ON t.customer_id = s.customer_id

WHEN MATCHED
    AND s.source_version > t.source_version
THEN UPDATE SET
    t.name = s.name,
    t.balance = s.balance,
    t.source_version = s.source_version,
    t.is_deleted = (s.operation = 'D')

WHEN NOT MATCHED
THEN INSERT (
    customer_id,
    name,
    balance,
    source_version,
    is_deleted
)
VALUES (
    s.customer_id,
    s.name,
    s.balance,
    s.source_version,
    s.operation = 'D'
);
```

```sql
ALTER TASK process_customer_cdc RESUME;
```

Expose only active customers:

```sql
CREATE VIEW active_customers AS
SELECT *
FROM customers_current
WHERE is_deleted = FALSE;
```

Before publishing into this raw stream, validate non-null stable customer/event IDs and source versions, valid I/U/D operations and full after-images for I/U. The version must remain comparable per key across source epochs and snapshots. Quarantine conflicting payloads with the same key/version; sorting by event ID is only a deterministic tie-break for equivalent duplicates, not a conflict-resolution policy. Enforce one serialized logical owner for this target and verify target key uniqueness because standard-table keys are not enforced. The table definitions now require key/version and tombstone flag values.

### Why use logical tombstones?

Suppose the events arrive in this order:

[data-warehouse-diagram:dw-ingest-tombstone]

If version 12 physically deletes the target row, the delayed version 11 might subsequently insert it again.

A logical tombstone retains the latest source version even when the first observed event for that key is a delete. A delayed version-eleven update cannot resurrect a version-twelve deletion. Retain tombstones/version ledgers for the maximum allowed replay horizon and reconcile before expiring them.

### Production considerations

Monitor `TASK_HISTORY`, Stream staleness, processing lag, warehouse utilization, failed tasks, rejected records, and duplicate source keys.

Streams must be consumed within their available change-history retention period. Otherwise, they can become stale and require rebuilding or replaying data.

### External CDC using Snowflake Openflow

Snowflake also offers Openflow connectors for supported external sources, including PostgreSQL.

Openflow source replication is a closer comparison to Zero-ETL/Datastream than an internal Stream. Its connector needs source-specific publication/log retention/permissions and supported deployment configuration; snapshot/re-snapshot behavior must also satisfy audit requirements. Streams and Tasks can transform the landed data. [Openflow PostgreSQL setup](https://docs.snowflake.com/en/user-guide/data-integration/openflow/connectors/postgres/setup).

### 4.4 BigQuery native CDC

BigQuery provides native CDC ingestion through the gRPC Storage Write API.

Unlike the previous Snowflake example, BigQuery can apply row changes directly without requiring developers to write and schedule a MERGE statement for every CDC batch.

### Architecture

[data-warehouse-diagram:dw-ingest-bqcdc]

Datastream or a compatible connector captures source snapshots and changes. BigQuery receives supported protobuf UPSERT/DELETE mutations through the default Storage Write API stream and applies them by declared key and ordering metadata. This is separate from the application-created committed-stream offset example.

### Step 1: Define the destination table

```sql
CREATE TABLE finance.customers (
    customer_id INT64 NOT NULL,
    name STRING,
    balance NUMERIC,
    updated_at TIMESTAMP,
    PRIMARY KEY (customer_id) NOT ENFORCED
)
CLUSTER BY customer_id
OPTIONS (
    max_staleness = INTERVAL 5 MINUTE
);
```

BigQuery requires a declared primary key for native CDC. The primary key is not enforced, so the ingestion architecture must ensure its uniqueness.

### Step 2: Stream changes using the Storage Write API

BigQuery uses two special pseudocolumns:

| Pseudocolumn              | Purpose                                  |
| ------------------------- | ---------------------------------------- |
| `_CHANGE_TYPE`            | Specifies UPSERT or DELETE               |
| `_CHANGE_SEQUENCE_NUMBER` | Establishes precedence between mutations |

An UPSERT inserts a new record if the key does not exist or updates the existing record if it does.

A DELETE removes the corresponding record.

Illustrative event payload:

```json
{
  "customer_id": 101,
  "name": "Rahul",
  "balance": "60000.00",
  "_CHANGE_TYPE": "UPSERT",
  "_CHANGE_SEQUENCE_NUMBER": "000000000000000B"
}
```

Delete event:

```json
{
  "customer_id": 102,
  "_CHANGE_TYPE": "DELETE",
  "_CHANGE_SEQUENCE_NUMBER": "000000000000000C"
}
```

These JSON examples illustrate the logical event structure. Native CDC writes must actually use the supported protobuf encoding over the Storage Write API default stream.

### Step 3: Resolve out-of-order events

Suppose customer 101 has three updates:

| Source version | Balance | Arrival order |
| -------------- | ------- | ------------- |
| 10             | ₹50,000 | First         |
| 11             | ₹60,000 | Third         |
| 12             | ₹90,000 | Second        |

Without ordering information, the last arriving event might overwrite ₹90,000 with ₹60,000.

BigQuery can use `_CHANGE_SEQUENCE_NUMBER` to establish the correct mutation precedence.

[data-warehouse-diagram:dw-ingest-outoforder]

For customer 101, arrivals **version ten INR 50,000 → version twelve INR 90,000 → version eleven INR 60,000** should leave **version twelve INR 90,000**. Supply consistent comparable sequence numbers on every mutation and reject contradictory same-version payloads upstream. The default reconciliation retention buffer is **forty-eight hours**, including all sequence-numbered UPSERT and DELETE writes; it is not unlimited protection for arbitrary delayed replays. [CDC sequence and retention rules](https://docs.cloud.google.com/bigquery/docs/change-data-capture).

### Step 4: Configure CDC freshness using max_staleness

Applying every mutation immediately can increase compute consumption and query latency.

BigQuery allows you to specify acceptable table staleness:

```sql
ALTER TABLE finance.customers
SET OPTIONS (
    max_staleness = INTERVAL 10 MINUTE
);
```

This allows eligible queries to use a previously applied table state within the configured freshness interval.

When the applied state is too old, BigQuery may execute a runtime merge to incorporate pending changes.

[data-warehouse-diagram:dw-ingest-staleness]

Lower tolerated staleness can require query-time runtime merges; more tolerance can allow reuse of recently applied state while background work catches up. The source lists zero, five, fifteen and sixty minutes as conceptual settings, not measured costs or latency samples. The five- and ten-minute SQL examples explain the option and are **not** configurations that satisfy the later under-sixty-second business SLA.

`max_staleness` is not an end-to-end source replication SLA. Source capture, transportation, ingestion, and change application can each introduce additional delay.

### Step 5: Monitor CDC application

```sql
SELECT
    table_name,
    upsert_stream_apply_watermark,
    TIMESTAMP_DIFF(
        CURRENT_TIMESTAMP(),
        upsert_stream_apply_watermark,
        SECOND
    ) AS watermark_age_seconds
FROM
    `my_project.finance.INFORMATION_SCHEMA.TABLES`
WHERE table_name = 'customers';
```

The apply watermark helps determine the progress of background mutation processing.

Watermark age should be evaluated alongside source activity and ingestion lag because an idle table does not necessarily have pending changes.

### BigQuery CDC limitations

Native CDC uses the default stream, declared primary keys and protobuf mutation encoding. The explicit stream-offset exactly-once pattern shown earlier does not apply here. A key/sequence application contract is needed for correctness under repeated default-stream deliveries; it is not a general exactly-once event log.

Additionally, tables receiving active CDC changes have restrictions on direct mutating DML operations, and runtime merges may bypass normal partition pruning. Therefore, it is often preferable to maintain separately writable downstream analytical tables.

### 4.5 CDC capability comparison

| Feature                   | Redshift Zero-ETL             | Snowflake Streams and Tasks            | BigQuery CDC                                  |
| ------------------------- | ----------------------------- | -------------------------------------- | --------------------------------------------- |
| Primary purpose           | External source replication   | Internal incremental processing        | External mutation application                 |
| External database capture | Managed for supported sources | Requires replication connector         | Datastream or custom connector                |
| Initial snapshot          | Managed by integration        | External connector responsibility      | Datastream responsibility                     |
| Change tracking           | Managed replication           | Snowflake object versioning            | Streamed mutation metadata                    |
| Target updates            | Automatic                     | SQL MERGE or other DML                 | Automatic UPSERT                              |
| Target deletes            | Automatic                     | SQL DELETE or MERGE                    | Automatic DELETE                              |
| Out-of-order handling     | Integration-managed           | Custom sequence logic                  | Change sequence numbers                       |
| Transformations           | Primarily downstream          | Highly customizable                    | Upstream or downstream                        |
| Current-state replica     | Native                        | Requires connector or processing logic | Native                                        |
| Historical changes        | History mode where supported  | Custom history table                   | Datastream append-only mode or custom history |
| Operational complexity    | Low for supported sources     | Moderate for customized pipelines      | Low with Datastream                           |
| Processing control        | More managed                  | High                                   | Managed with freshness controls               |

A more architecturally equivalent comparison would be:

| Architectural responsibility | AWS                          | Snowflake                 | Google Cloud                  |
| ---------------------------- | ---------------------------- | ------------------------- | ----------------------------- |
| Source database replication  | Zero-ETL / DMS               | Openflow / CDC connectors | Datastream                    |
| Continuous event ingestion   | Redshift streaming ingestion | Snowpipe Streaming        | Storage Write API             |
| Incremental transformations  | MERGE / materialized views   | Streams and Tasks         | MERGE / incremental pipelines |
| Native mutation application  | Zero-ETL integration         | Connector-dependent       | BigQuery CDC                  |

## 5. How do they handle updates, deletes, and deduplication?

### 5.1 The different levels of deduplication

One of the most important production concepts is that deduplication exists at multiple levels.

[data-warehouse-diagram:dw-ingest-deduplevels]

File identity, delivery identity, logical event identity and entity-version precedence solve different problems. A manifest/file checksum can fix a batch; source offsets/channel state handle delivery retries; stable event IDs identify a logical event; key plus comparable version maintains current entity state.

For example, assume Kafka contains:

| Partition | Offset | Event ID | Amount |
| --------- | ------ | -------- | ------ |
| 0         | 100    | TXN001   | 5000   |
| 0         | 101    | TXN002   | 6000   |
| 0         | 102    | TXN001   | 5000   |

All three Kafka records have distinct offsets. Therefore, exactly-once delivery can successfully ingest all three records while still introducing a business-level duplicate.

Exactly-once delivery and exactly-once business processing are not the same thing.

### 5.2 Redshift updates and deletes

For manually managed CDC pipelines, Redshift typically uses staging tables and incremental SQL operations.

[data-warehouse-diagram:dw-ingest-rsapply]

### Deduplicate incoming records

```sql
CREATE TEMP TABLE latest_changes AS
SELECT *
FROM staging_customers
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY source_version DESC,
             event_id DESC
) = 1;
```

Redshift MERGE supports matching source and target records for update, delete, and insert operations, but its conventional syntax is more restrictive than Snowflake and BigQuery when combining conditional matched operations. A transactional multi-statement approach is often preferable for complex CDC logic.

The Redshift example below uses a separate dialect-specific target with nullable delete payloads and non-null key/version/tombstone metadata. Treat the input staging batch as immutable and validated under the same key/version conflict rules described for Snowflake.

```sql
CREATE TABLE customers_current (
    customer_id BIGINT NOT NULL,
    name VARCHAR(256),
    balance DECIMAL(18,2),
    source_version BIGINT NOT NULL,
    is_deleted BOOLEAN NOT NULL
);
```

### Transactional CDC application

```sql
BEGIN;

LOCK TABLE customers_current;

UPDATE customers_current
SET
    name = s.name,
    balance = s.balance,
    source_version = s.source_version,
    is_deleted = (s.operation = 'D')
FROM latest_changes s
WHERE customers_current.customer_id = s.customer_id
AND s.operation IN ('I', 'U', 'D')
AND s.source_version > customers_current.source_version;

INSERT INTO customers_current (
    customer_id, name, balance, source_version, is_deleted
)
SELECT
    s.customer_id, s.name, s.balance, s.source_version,
    s.operation = 'D'
FROM latest_changes s
WHERE s.operation IN ('I', 'U', 'D')
AND NOT EXISTS (
    SELECT 1
    FROM customers_current t
    WHERE t.customer_id = s.customer_id
);

COMMIT;
```

This revised transaction retains logical tombstones, including unseen-key deletes, and applies only strictly newer versions. It takes an exclusive target lock to serialize competing writers; that simple correctness example can block readers/writers and is not a high-throughput recommendation. A production owner/partitioning strategy must preserve the same atomicity without uncontrolled concurrency.

For arbitrary out-of-order CDC, use logical tombstones or maintain the highest processed source version independently of the current row.

### Redshift REMOVE DUPLICATES

Redshift also supports a simplified MERGE mode:

```sql
MERGE INTO customers_current
USING customers_staging
ON customers_current.customer_id =
   customers_staging.customer_id
REMOVE DUPLICATES;
```

REMOVE DUPLICATES is a separate simplified-mode illustration with compatible, pre-consolidated source and target schemas. It does not automatically provide the tombstone/version checks of the preceding transaction; do not use it to bypass that ordering contract. [Redshift MERGE](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html).

### Physical storage considerations

Frequent updates and deletes can increase table maintenance overhead. Redshift may retain old row versions until maintenance reclaims storage, and repeated modifications can affect sortedness.

Monitor table health, automatic maintenance, vacuum requirements, statistics, write conflicts, and distribution skew.

### 5.3 Snowflake updates and deletes

Snowflake stores data in immutable micro-partitions.

When a MERGE, UPDATE, or DELETE modifies records, Snowflake creates new versions of affected storage structures rather than performing traditional in-place row updates.

Consequently, many small scattered updates can be less efficient than consolidating mutations into larger batches.

### Example

```sql
MERGE INTO customers t
USING latest_changes s
ON t.customer_id = s.customer_id

WHEN MATCHED
AND s.operation = 'D'
THEN DELETE

WHEN MATCHED
AND s.operation IN ('I', 'U')
THEN UPDATE SET
    t.name = s.name,
    t.balance = s.balance

WHEN NOT MATCHED
AND s.operation IN ('I', 'U')
THEN INSERT (
    customer_id,
    name,
    balance
)
VALUES (
    s.customer_id,
    s.name,
    s.balance
);
```

This separate snippet demonstrates conditional MERGE syntax only; it omits the version/tombstone contract and must not be substituted for the earlier robust current-state task. Physical deletes need an independent retained version ledger when older updates can arrive. Run each platform's examples in its own schema/database with the stated tables and prevalidated keys.

Snowflake standard-table primary-key constraints are generally informational rather than enforced. Therefore, a target table can contain duplicates if ingestion logic is incorrect.

### Production optimization

Consolidate multiple changes to the same primary key, avoid unnecessary MERGE executions, reduce the number of micro-partitions scanned, and monitor warehouse credits, storage growth, and clustering effectiveness.

Time Travel retention can also increase storage costs when tables are modified frequently.

### 5.4 BigQuery updates and deletes

BigQuery offers two different mechanisms:

| Mechanism  | Suitable for                             |
| ---------- | ---------------------------------------- |
| Native CDC | Continuous source database replication   |
| SQL MERGE  | Scheduled or micro-batch transformations |

For a conventional staging-table pipeline, use a separate writable table, **not** the earlier native-CDC `finance.customers` table. The staging schema includes customer_id, name, balance, operation, source_version and event_id under the same validation/one-writer contract.

```sql
CREATE TABLE finance.customers_manual (
    customer_id INT64 NOT NULL,
    name STRING,
    balance NUMERIC,
    source_version INT64 NOT NULL,
    is_deleted BOOL NOT NULL
)
CLUSTER BY customer_id;
```

```sql
MERGE finance.customers_manual AS t
USING (
    SELECT *
    FROM finance.customer_staging
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY source_version DESC, event_id DESC
    ) = 1
) AS s
ON t.customer_id = s.customer_id

WHEN MATCHED
AND s.source_version > t.source_version
THEN UPDATE SET
    name = s.name,
    balance = s.balance,
    source_version = s.source_version,
    is_deleted = (s.operation = 'D')

WHEN NOT MATCHED
THEN INSERT (
    customer_id, name, balance, source_version, is_deleted
)
VALUES (
    s.customer_id, s.name, s.balance, s.source_version,
    s.operation = 'D'
);
```

This manual MERGE now retains the highest source version and a logical tombstone rather than physically deleting its ordering evidence. Expose active entities through `WHERE is_deleted = FALSE`; retire tombstones only under a defined replay/reconciliation policy. Ensure no duplicate target keys or conflicting equal-version source records before application.

This SQL applies to a conventional writable table, not a table actively receiving native CDC mutations.

### Cost optimization

BigQuery MERGE operations can become expensive when the target table is large and each operation scans substantial historical data.

Suppose you have a 10 TB transaction table receiving changes only for the last few days.

Instead of repeatedly scanning the entire target, design the pipeline to identify affected partitions and include appropriate partition filters.

However, do not exclude historical partitions if source updates can legitimately affect older records.

Native BigQuery CDC removes the need to schedule these MERGE statements manually, but background change application still consumes compute resources.

### 5.5 Deduplication comparison

| Deduplication mechanism         | Redshift                               | Snowflake                       | BigQuery                                              |
| ------------------------------- | -------------------------------------- | ------------------------------- | ----------------------------------------------------- |
| Same file reloaded              | COPY JOB or manual ledger              | Load metadata                   | Job ID or custom ledger                               |
| Same stream record replayed     | Native stream progress                 | Named-channel offset tokens     | Application-created stream offsets                    |
| Same event at different offsets | Custom SQL                             | Custom SQL                      | Custom SQL or upstream deduplication                  |
| Repeated updates to same key    | Zero-ETL or MERGE                      | MERGE                           | Native CDC or MERGE                                   |
| Out-of-order mutation           | Managed integration or custom logic    | Source-version logic            | Native change sequence or custom logic                |
| Hard-delete protection          | Custom tombstones for manual pipelines | Custom tombstones               | Native CDC reconciliation window or custom tombstones |
| Primary-key uniqueness          | Generally not enforced                 | Not enforced on standard tables | Not enforced                                          |

## 6. Production scenario: Near-real-time financial analytics

Suppose you are designing a financial analytics platform with the following illustrative requirements:

| Requirement                 | Value                               |
| --------------------------- | ----------------------------------- |
| Operational source          | PostgreSQL                          |
| Transaction events          | Kafka                               |
| Average event rate          | 20,000 events/sec                   |
| Peak event rate             | 100,000 events/sec                  |
| Average payload             | 1 KB                                |
| Existing historical data    | 100 TB                              |
| Dashboard freshness SLA     | Under 60 seconds                    |
| Concurrent analytical users | 200                                 |
| Source changes              | Inserts, updates, deletes           |
| Audit history               | Required                            |
| Recovery                    | No acknowledged source changes lost |

### Capacity estimation

[data-warehouse-diagram:dw-ingest-capacity]

With decimal one-KB events and a sustained **20,000 events/second**: **20 MB/second**, **1.728 billion events/day**, **1.728 TB/day** and **51.84 TB/thirty days** before compression, replication, indexes and protocol overhead. At the **100,000/second** peak, payload alone is **100 MB/second**; sustained-peak daily volume would be **8.64 TB**, a different scenario.

At the assumed average rate, the system generates approximately 1.728 TB daily. Peak throughput reaches 100 MB/s.

This requires a distributed ingestion architecture with durable buffering, replay capability, backpressure handling, and workload isolation.

### 6.1 Redshift-based solution

[data-warehouse-diagram:dw-ingest-rsdesign]

Compatible Aurora/RDS operational state follows Zero-ETL while MSK transaction events follow a streaming MV. Separate writable analytical tables reconcile those inputs into serving metrics; retain raw events in S3. Treat state and transaction-event branches as different contracts rather than adding duplicate representations of the same business event.

This architecture is particularly attractive when PostgreSQL is hosted on a compatible Aurora or RDS deployment and Kafka is already hosted on Amazon MSK.

Use Zero-ETL for operational state, streaming materialized views for transaction events, and separate analytical tables for reporting.

Archive raw events in S3 for audit and recovery.

The main concern is ensuring that ingestion, transformation, and analytical workloads have sufficient resources to satisfy the freshness SLA simultaneously.

### 6.2 Snowflake-based solution

[data-warehouse-diagram:dw-ingest-sfdesign]

PostgreSQL changes enter through Openflow or a CDC connector; Kafka events enter through a compatible Snowpipe Streaming connector. Landed raw/replicated data feeds Streams and triggered Tasks for deduplication, version-aware application and curated tables, queried through independent BI compute.

Snowflake is especially attractive when different business departments require independent compute resources or when data is distributed across multiple cloud providers.

The main concern is coordinating source ingestion, Stream consumption, and Task execution within the required latency while controlling credit consumption.

### 6.3 BigQuery-based solution

[data-warehouse-diagram:dw-ingest-bqdesign]

Datastream replicates supported database state into native CDC tables. Kafka/Pub/Sub events can use a connector/Dataflow and the Storage Write API into append-only event tables. Analytical transformations combine the authorized serving contracts without silently counting a transaction twice.

Datastream can handle initial snapshots and ongoing database replication, while BigQuery native CDC applies changes.

Datastream merge mode maintains current state for keyed tables; append-only mode retains delivered change events and tables without keys are handled as append-only. Replayed/backfilled append-only changes can duplicate, and some source/LOB rapid-change limitations can omit intermediate values; verify capture completeness before treating it as a regulatory audit record. [Datastream destination modes](https://docs.cloud.google.com/datastream/docs/configure-bigquery-destination), [Append-only recovery considerations](https://docs.cloud.google.com/datastream/docs/diagnose-issues).

For a financial platform, I would preserve immutable audit events independently of the mutable current-state tables.

## 7. How would you guarantee production reliability?

### 7.1 Monitor end-to-end latency

A common mistake is measuring only warehouse ingestion latency.

The real SLA should be measured from the source transaction commit until the corresponding change becomes visible to the analytical consumer.

[data-warehouse-diagram:dw-ingest-budget]

Illustrative allocated stages: **capture five + transport five + ingestion ten + mutation application fifteen + dashboard visibility ten = forty-five seconds**, leaving **fifteen seconds** of the sixty-second budget. These are planning allowances, not measured stage percentiles; summing stage P99s does not prove end-to-end P99. Measure source-commit-to-consumer visibility and account for dashboard refresh/cache delays.

Monitor P50, P95, and P99 freshness latency rather than relying only on average latency.

### 7.2 Handle failure scenarios

| Failure scenario                        | Production handling                                   |
| --------------------------------------- | ----------------------------------------------------- |
| Producer crashes before acknowledgement | Retry using stable offsets or event IDs               |
| Connector restarts                      | Resume from durable checkpoints                       |
| Duplicate event arrives                 | Deduplicate using event ID                            |
| Older update arrives late               | Compare source sequence numbers                       |
| Delete arrives before insert            | Maintain delete tombstones or native reconciliation   |
| Warehouse becomes unavailable           | Buffer changes in Kafka or durable storage            |
| Source log retention expires            | Re-snapshot and reconcile affected data               |
| Schema changes                          | Validate compatibility and apply controlled evolution |
| Poison record                           | Quarantine or route to a dead-letter queue            |
| Initial snapshot overlaps CDC           | Coordinate source snapshot and log positions          |
| Target becomes inconsistent             | Reconcile against source and replay changes           |

### 7.3 Separate current state from audit history

For financial applications, I would maintain two distinct logical datasets.

[data-warehouse-diagram:dw-ingest-history]

Current-state tables retain one latest active/deleted version per entity for operational reporting. Immutable audited events retain captured mutations for replay and historical reconstruction. Apply retention, access controls and reconciliation to each; a mutable replica or internal Stream alone is not a complete audit trail.

A current-state replica alone is insufficient when regulatory or business requirements demand reconstruction of historical state.

### 7.4 Perform source-to-target reconciliation

Periodically verify source and target consistency using:

| Validation                   | Purpose                            |
| ---------------------------- | ---------------------------------- |
| Record counts                | Identify missing or extra records  |
| Distinct primary-key counts  | Detect duplicates                  |
| Aggregate financial balances | Identify business inconsistencies  |
| Partition-level checksums    | Locate data mismatches             |
| Maximum source sequence      | Identify replication progress      |
| Deleted-record validation    | Detect unintended retained records |
| Random record comparison     | Validate individual mutations      |

Reconcile at the same confirmed source cut and tenant/entity/currency scope, with explicit handling for null/missing keys and values. Maximum sequence is an observed high-water mark, not proof that all earlier events arrived. Counts and balance totals can match despite different records; combine them with key-level checks, canonical checksums and delete validation.

[data-warehouse-diagram:dw-ingest-reconcile]

### 7.5 Monitor platform-specific metrics

| Metric category  | Redshift                      | Snowflake                            | BigQuery                            |
| ---------------- | ----------------------------- | ------------------------------------ | ----------------------------------- |
| Batch ingestion  | `SYS_LOAD_HISTORY`            | `COPY_HISTORY`                       | `INFORMATION_SCHEMA.JOBS`           |
| Load errors      | `SYS_LOAD_ERROR_DETAIL`       | Load history and error logging       | Job errors                          |
| Streaming health | `SYS_STREAM_SCAN_STATES`      | Channel status and ingestion history | Storage Write API metrics           |
| CDC health       | `SVV_INTEGRATION_TABLE_STATE` | `TASK_HISTORY`, Stream status        | Apply watermark, Datastream metrics |
| Compute usage    | WLM and CloudWatch            | Warehouse and metering history       | Slots and job timelines             |
| Cost monitoring  | AWS billing                   | Credit consumption                   | Cloud Billing                       |

## 8. Which platform would you choose for a near-real-time analytical system?

There is no universal winner. The choice depends on source systems, cloud ecosystem, required freshness, transformation complexity, cost, and operational responsibilities.

### 8.1 Platform selection matrix

The following ratings are qualitative architectural assessments, not measured performance benchmarks.

| Qualitative criterion | Redshift | Snowflake | BigQuery |
| --- | --- | --- | --- |
| Managed source CDC | 5/5 | 4/5 | 5/5 |
| Direct streaming | 4/5 | 5/5 | 5/5 |
| Custom incremental processing | 4/5 | 5/5 | 4/5 |
| Compute workload isolation | 4/5 | 5/5 | 4/5 |
| Serverless simplicity | 4/5 | 4/5 | 5/5 |
| AWS integration | 5/5 | 4/5 | 2/5 |
| Multi-cloud deployment flexibility | 2/5 | 5/5 | 2/5 |
| Physical organization control | 5/5 | 3/5 | 3/5 |

These source-provided opinions are not comparable benchmarks or a weighted procurement score. Available providers/regions, supported sources and approved residency constrain every choice.

### 8.2 When I would choose Redshift

I would choose Redshift if the organization is heavily invested in AWS, operational databases are hosted on Aurora or RDS, streaming data is already available through MSK or Kinesis, and the engineering team wants AWS-native integration.

For example:

[data-warehouse-diagram:dw-ingest-aws]

Zero-ETL can substantially reduce custom database replication infrastructure. Redshift is particularly compelling when introducing another cloud ecosystem would increase data transfer, security, and operational complexity.

### 8.3 When I would choose Snowflake

I would choose Snowflake for a multi-cloud enterprise data platform where multiple departments require independent compute, different source systems need to be integrated, and complex incremental transformations must be customized.

For example:

[data-warehouse-diagram:dw-ingest-snow]

Snowflake is attractive because ingestion, transformation, and reporting can use independently managed compute resources.

### 8.4 When I would choose BigQuery

I would choose BigQuery for a high-throughput, cloud-native streaming analytics system where minimizing warehouse infrastructure management is a major requirement.

For example:

[data-warehouse-diagram:dw-ingest-gcp]

BigQuery provides direct streaming, native CDC application, managed scaling, and configurable freshness.

However, frequent CDC mutations, runtime merges, and analytical queries can generate significant compute costs. Serverless does not necessarily mean inexpensive.

### 8.5 Interactive platform selection

[data-warehouse-diagram:dw-ingest-selection]

Use existing cloud alignment, source compatibility, event throughput, transformation complexity, isolation requirements and operating skills as decision inputs. BigQuery is a possible starting point for a managed streaming/native-CDC design, Redshift for AWS-integrated replication, and Snowflake for independently scaled incremental processing. There is no unconditional recommendation from an unselected form: validate actual cost, source compatibility and P99 freshness in a representative proof of concept.

## 9. Final interview-ready answer

Amazon Redshift, Snowflake, and BigQuery all support scalable batch and streaming ingestion, but their architectural approaches differ.

Redshift COPY uses MPP compute to load files in parallel and organizes data according to distribution and sort strategies. Snowflake COPY INTO loads data through a virtual warehouse and provides built-in file-loading metadata. BigQuery load jobs use managed ingestion infrastructure and provide atomic batch loading without requiring dedicated ingestion compute.

For streaming, Redshift consumes Kafka and Kinesis records through streaming materialized views. Snowflake provides Snowpipe for continuous file ingestion and Snowpipe Streaming for direct row ingestion. BigQuery provides the Storage Write API for scalable streaming with offset-based exactly-once delivery when appropriate stream types are used.

For CDC, Redshift Zero-ETL provides managed replication from supported operational databases. Snowflake Streams and Tasks provide flexible incremental processing inside Snowflake, with external database changes captured through connectors such as Openflow or Debezium. BigQuery provides native UPSERT and DELETE processing through its Storage Write API, with Datastream handling source replication and change sequence numbers supporting out-of-order reconciliation.

All three platforms require careful consideration of business-level deduplication, primary-key uniqueness, event ordering, checkpoint management, historical recovery, and end-to-end freshness.

For an AWS-centric operational analytics system, I would prefer Redshift Zero-ETL. For a multi-cloud enterprise platform with complex transformations and workload isolation, I would prefer Snowflake. For a high-throughput, serverless streaming analytics platform without a strong existing cloud dependency, I would generally prefer BigQuery.

The final decision should be based on a production-like proof of concept measuring throughput, P99 freshness, failure recovery, data correctness, concurrent query performance, and total cost.

The most important takeaway is:

**Redshift emphasizes native ecosystem integration, Snowflake emphasizes flexible incremental processing, and BigQuery emphasizes managed streaming and native mutation application.**
