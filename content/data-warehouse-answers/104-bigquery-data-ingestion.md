# What are the different ways to ingest data into BigQuery?

BigQuery supports multiple data ingestion mechanisms, ranging from traditional batch file loading to real-time event streaming and managed change data capture (CDC).

The appropriate ingestion mechanism depends on:

- Data volume and ingestion frequency.
- End-to-end latency requirements.
- Delivery guarantees and duplicate handling.
- Source system and data format.
- Schema evolution requirements.
- Infrastructure complexity and operational costs.
- Whether the workload involves inserts, updates, or deletes.

## 1. Different data ingestion mechanisms in BigQuery

[data-warehouse-diagram:bq-ingest-new-overview]

| Ingestion mechanism            | Typical use case                                     | Data availability              |
| ------------------------------ | ---------------------------------------------------- | ------------------------------ |
| Batch load jobs                | Large files, historical loads, scheduled ETL         | After job completion           |
| Legacy streaming API           | Existing real-time applications                      | Near real-time                 |
| Storage Write API              | Modern high-throughput ingestion                     | Near real-time or batch commit |
| BigQuery Data Transfer Service | Scheduled ingestion from supported sources           | Scheduled                      |
| Dataflow                       | Stream processing and transformation                 | Near real-time or batch        |
| Datastream                     | Database replication and CDC                         | Near real-time                 |
| Kafka connectors               | Event-driven ingestion                               | Near real-time                 |
| SQL DML / INSERT SELECT        | Warehouse transformations and internal data movement | After transaction completion   |

External tables and federated queries are also useful for accessing external data, but they do not necessarily ingest that data into BigQuery's native storage.

## 2. How do batch load jobs work in BigQuery?

A batch load job is an asynchronous operation that imports a collection of records from source files into a native BigQuery table.

Instead of inserting individual records, BigQuery processes multiple files together using its distributed infrastructure.

This is generally the most cost-effective ingestion mechanism when data does not need to be available immediately.

### 2.1 Supported file formats

| Format                   | Characteristics                  | Recommended use case               |
| ------------------------ | -------------------------------- | ---------------------------------- |
| CSV                      | Row-oriented, no embedded schema | Legacy systems and simple datasets |
| JSON (newline-delimited) | Supports nested structures       | API responses and application logs |
| Avro                     | Binary, self-describing schema   | CDC and schema evolution           |
| Parquet                  | Columnar, compressed             | Large-scale analytical datasets    |
| ORC                      | Columnar, compressed             | Hive and Hadoop ecosystems         |

For pipelines built using Spark or Dataproc, I would generally prefer **Parquet or Avro** over CSV.

They provide better compression, richer data types and embedded schema information.

### 2.2 Internal execution of a batch load job

[data-warehouse-diagram:bq-ingest-new-batch-lifecycle]

**Step 1: Job submission**

The application submits a load job using one of the following interfaces:

- Google Cloud Console.
- `bq` command-line utility.
- BigQuery REST API (`jobs.insert`).
- Python, Java or other client libraries.
- Airflow or Cloud Composer.

The job configuration contains information such as:

```json
{
  "configuration": {
    "load": {
      "sourceUris": [
        "gs://company-data/orders/2026-12-13/*.parquet"
      ],
      "destinationTable": {
        "projectId": "analytics-project",
        "datasetId": "sales",
        "tableId": "orders"
      },
      "sourceFormat": "PARQUET",
      "writeDisposition": "WRITE_APPEND",
      "createDisposition": "CREATE_IF_NEEDED"
    }
  }
}
```

**Step 2: Job scheduling**

BigQuery schedules the job using its managed processing infrastructure.

By default, batch load operations use a shared pool of processing slots. Dedicated capacity can also be configured using reservations when more predictable ingestion performance is required.

**Step 3: Parallel file processing**

BigQuery distributes file-reading and processing work across its infrastructure.

Conceptually, this involves reading source files, decoding and decompressing records, validating data types, and checking compatibility with the destination schema.

Multiple files allow BigQuery to exploit parallelism.

**Step 4: Storage preparation**

BigQuery prepares the records for its internal columnar storage representation and organizes data according to the destination table's partitioning and clustering configuration.

The customer does not manage storage nodes, physical file placement or worker allocation.

**Step 5: Atomic commit**

Once the load operation completes successfully, the destination table is updated.

The load operation is atomic: if the job fails, its intended append or overwrite is not partially committed. If bad records are explicitly permitted through the configuration, a successful job can exclude those rejected records.

**Step 6: Job completion**

The job reaches its terminal state, `DONE`.

However, `DONE` does not necessarily mean success. The application must check the job's error information.

[data-warehouse-diagram:bq-ingest-new-job-state]

The job statistics can provide information such as input files, input bytes, output rows and rejected records.

### 2.3 Advantages and disadvantages

| Advantages                                | Disadvantages                                |
| ----------------------------------------- | -------------------------------------------- |
| No default batch ingestion compute charge | Data is not immediately available            |
| Efficient for terabyte-scale ingestion    | Load job scheduling latency                  |
| Atomic destination updates                | Requires file preparation                    |
| Easy replay and historical backfill       | Job and table modification limits            |
| Managed parallel processing               | Shared capacity has no guaranteed throughput |
| Supports columnar source formats          | Additional orchestration may be required     |

## 3. How would you load data from Google Cloud Storage?

Consider an e-commerce application generating 500 GB of order data every day.

The objective is to ingest that data into BigQuery for reporting and analytics.

### 3.1 Production architecture

[data-warehouse-diagram:bq-ingest-new-gcs]

### 3.2 Step 1: Organize files in GCS

A typical directory structure would be:

```text
gs://company-data/
    orders/
        dt=2026-12-12/
            part-00001.parquet
            part-00002.parquet
        dt=2026-12-13/
            part-00001.parquet
            part-00002.parquet
            part-00003.parquet
```

This structure simplifies incremental processing, historical backfills, data retention and troubleshooting.

The `dt` directory is an organizational convention. It does not automatically populate a BigQuery partition column unless appropriate Hive partitioning options are configured.

### 3.3 Step 2: Create the destination table

```sql
CREATE TABLE IF NOT EXISTS `analytics-project.sales.orders`
(
    order_id STRING,
    customer_id STRING,
    order_date DATE,
    order_timestamp TIMESTAMP,
    amount NUMERIC,
    status STRING,
    ingestion_timestamp TIMESTAMP,
    updated_at TIMESTAMP,
    source_sequence INT64
)
PARTITION BY order_date
CLUSTER BY customer_id, status
OPTIONS (
    require_partition_filter = TRUE
);
```

Design considerations:

- **Partitioning:** Limits data scanned for date-range queries.
- **Clustering:** Helps prune storage blocks for commonly filtered columns.
- **NUMERIC:** Suitable for monetary values where precision matters.
- **Ingestion timestamp:** Helps measure data freshness and troubleshoot delayed records.
- **Require partition filter:** Prevents accidental unrestricted scans of the table.

### 3.4 Step 3: Load data using the command line

```bash
bq --location=US load \
  --source_format=PARQUET \
  --noreplace \
  analytics-project:sales.orders \
  'gs://company-data/orders/dt=2026-12-13/*.parquet'
```

Here, `--noreplace` specifies append behavior.

BigQuery loads all matching Parquet files into the destination table.

### 3.5 Step 4: Load data using Python

Install the client library:

```bash
pip install google-cloud-bigquery
```

Implementation:

```python
from google.cloud import bigquery
from google.api_core.exceptions import Conflict

client = bigquery.Client(project="analytics-project", location="US")
table_id = "analytics-project.sales.orders"
# Persist and validate this immutable inventory before submitting the job.
source_uris = [
    "gs://company-data/orders/dt=2026-12-13/part-00001.parquet",
    "gs://company-data/orders/dt=2026-12-13/part-00002.parquet",
    "gs://company-data/orders/dt=2026-12-13/part-00003.parquet",
]
job_config = bigquery.LoadJobConfig(
    source_format=bigquery.SourceFormat.PARQUET,
    write_disposition=bigquery.WriteDisposition.WRITE_APPEND,
    create_disposition=bigquery.CreateDisposition.CREATE_NEVER,
    max_bad_records=0,
)
job_id = "orders_load_20261213_v1"
try:
    load_job = client.load_table_from_uri(
        source_uris, table_id, job_config=job_config, job_id=job_id, location="US",
    )
except Conflict:
    load_job = client.get_job(job_id, project="analytics-project", location="US")
    expected = job_config.to_api_repr()["load"]
    actual = load_job.to_api_repr()["configuration"]["load"]
    expected_destination = {"projectId": "analytics-project", "datasetId": "sales", "tableId": "orders"}
    if (any(actual.get(key) != value for key, value in expected.items())
            or sorted(actual.get("sourceUris", [])) != sorted(source_uris)
            or actual.get("destinationTable") != expected_destination):
        raise RuntimeError("Existing job does not match the persisted batch")
load_job.result()  # Raises on job failure; recover the same ID after uncertainty.
print(f"Job ID: {load_job.job_id}")
print(f"Rows loaded: {load_job.output_rows}")
print(f"Job state: {load_job.state}")
```

The repaired Python example uses an immutable three-object inventory rather than a changing wildcard, a stable job ID, and an owned job-ID namespace. On conflict it verifies the original job configuration before waiting for its result. Persist the inventory, object integrity metadata and intended configuration before submission; immutable object names must not be overwritten during recovery. An unknown timeout means recover that same job in the same project/location. The examples are independent patterns requiring integration, not one complete deployable pipeline.

[data-warehouse-diagram:bq-ingest-new-load-recovery]

### 3.6 Step 5: Orchestrate ingestion using Airflow

Using Cloud Composer or a self-managed Airflow deployment:

```python
from airflow import DAG
from airflow.providers.google.cloud.transfers.gcs_to_bigquery import GCSToBigQueryOperator
import pendulum

# Requires upstream completeness validation and a precreated isolated staging table.
with DAG(
    dag_id="daily_orders_bigquery_ingestion",
    start_date=pendulum.datetime(2026, 12, 1, tz="UTC"),
    schedule="@daily", catchup=False, max_active_runs=1,
) as dag:
    load_orders = GCSToBigQueryOperator(
        task_id="load_orders", bucket="company-data",
        source_objects=["orders/dt={{ data_interval_start.strftime('%Y-%m-%d') }}/*.parquet"],
        destination_project_dataset_table="analytics-project.sales.orders_staging_{{ data_interval_start.strftime('%Y%m%d') }}",
        source_format="PARQUET", write_disposition="WRITE_TRUNCATE",
        create_disposition="CREATE_NEVER", max_bad_records=0,
        job_id="orders_{{ data_interval_start.strftime('%Y%m%d') }}",
        force_rerun=False, reattach_states={"PENDING", "RUNNING"},
        project_id="analytics-project", location="US", gcp_conn_id="google_cloud_default",
    )
```

The DAG uses the logical interval and overwrites a precreated staging table isolated to that interval, leaving curated publication to validated reconciliation. A source-completeness/integrity check must run before the load, and retries must use the same inventory. The operator exposes job-ID controls; an already-DONE job still needs explicit reconciliation rather than blindly submitting another append. [Airflow operator reference](https://airflow.apache.org/docs/apache-airflow-providers-google/stable/_api/airflow/providers/google/cloud/transfers/gcs_to_bigquery/index.html).

[data-warehouse-diagram:bq-ingest-new-airflow]

### 3.7 Required IAM permissions

| Resource            | Common IAM role              | Purpose                    |
| ------------------- | ---------------------------- | -------------------------- |
| BigQuery project    | `roles/bigquery.jobUser`     | Submit load jobs           |
| Destination dataset | `roles/bigquery.dataEditor`  | Create or update tables    |
| GCS bucket          | `roles/storage.objectViewer` | Read and list source files |

Use a dedicated service account with appropriately scoped permissions rather than broad project-level administrator access.

Choose a supported Cloud Storage and dataset location pairing; check cross-region transfer charges and applicable dataset-location requirements. Apply least-privilege access to the actual selected project, bucket and dataset.

### 3.8 Production load job limits

Google Cloud documents the following limits for standard batch load operations:

| Parameter                       | Limit      |
| ------------------------------- | ---------- |
| Load jobs per table per day     | 1,500      |
| Load jobs per project per day   | 100,000    |
| Maximum input size per load job | 15 TB      |
| Maximum source URIs per job     | 10,000     |
| Maximum source files per job    | 10 million |
| Maximum execution time per job  | 6 hours    |

The standard 15 TB restriction does not apply to jobs using a reservation. Partitioned tables also have separate modification limits. Failed jobs can consume job quotas.

An important production optimization is to combine multiple small files into a single load job rather than submitting a separate load job for every file.

For example:

| Loading frequency | Jobs per day per table |
| ----------------- | ---------------------- |
| Every second      | 86,400                 |
| Every minute      | 1,440                  |
| Every 5 minutes   | 288                    |
| Every 15 minutes  | 96                     |
| Every hour        | 24                     |

Submitting one load job every minute would already consume 96% of the standard non-partitioned table's daily modification allowance, leaving very little capacity for retries and backfills.

[data-warehouse-diagram:bq-ingest-new-quota]

## 4. What are WRITE_APPEND, WRITE_TRUNCATE and WRITE_EMPTY?

These are write dispositions that determine how BigQuery handles existing data in the destination table.

[data-warehouse-diagram:bq-ingest-new-dispositions]

### 4.1 WRITE_APPEND

Adds incoming records to the existing destination table.

```python
job_config = bigquery.LoadJobConfig(
    write_disposition="WRITE_APPEND",
)
```

Suppose the existing table contains:

| order_id | amount |
| -------- | ------ |
| O101     | 500    |
| O102     | 800    |

Incoming data:

| order_id | amount |
| -------- | ------ |
| O103     | 700    |
| O104     | 900    |

After ingestion:

| order_id | amount |
| -------- | ------ |
| O101     | 500    |
| O102     | 800    |
| O103     | 700    |
| O104     | 900    |

**Use cases:** Incremental ETL, immutable event logs, transaction history and append-only fact tables.

**Important limitation:** `WRITE_APPEND` does not perform an upsert or enforce uniqueness.

If the same batch is successfully loaded twice using different jobs, duplicate records can be created.

### 4.2 WRITE_TRUNCATE

Replaces existing table data with incoming data.

```python
job_config = bigquery.LoadJobConfig(
    write_disposition="WRITE_TRUNCATE",
)
```

Typical use cases include daily full-refresh dimension tables, staging tables, small reference datasets and rebuilding corrupted data.

For a whole-table load, this operation can also replace the existing schema and remove constraints.

The replacement is atomic upon successful completion. Users do not normally see an intermediate empty table while the load is running.

#### Partition-level overwrite

Suppose a table contains 365 daily partitions, but only one day's data needs to be corrected.

Instead of overwriting the complete table, target the specific partition:

```bash
bq --location=US load \
  --replace \
  --source_format=PARQUET \
  'analytics-project:sales.orders$20261213' \
  'gs://company-data/orders/dt=2026-12-13/*.parquet'
```

This replaces the specified daily partition rather than the entire table, provided the records are valid for that partition.

Partition-level overwrite is particularly useful for idempotent daily ingestion and historical backfills.

[data-warehouse-diagram:bq-ingest-new-partition-replace]

### 4.3 WRITE_EMPTY

Loads data only if the destination table does not already contain records.

```python
job_config = bigquery.LoadJobConfig(
    write_disposition="WRITE_EMPTY",
)
```

If the destination table already contains data, the job fails.

Typical use cases include initial historical migration, one-time snapshot imports and protecting a populated table from accidental modification.

If the destination does not exist, whether it can be created depends on the configured create disposition.

### 4.4 WRITE_TRUNCATE_DATA

In addition to the three traditional write dispositions, BigQuery now supports `WRITE_TRUNCATE_DATA`.

It replaces the existing records while preserving the existing table schema and constraints by default.

| Write disposition   | Existing data | Schema behavior                                      |
| ------------------- | ------------- | ---------------------------------------------------- |
| WRITE_APPEND        | Preserved     | Existing schema, with permitted evolution            |
| WRITE_TRUNCATE      | Replaced      | Can replace schema and remove constraints            |
| WRITE_TRUNCATE_DATA | Replaced      | Preserves existing schema and constraints by default |
| WRITE_EMPTY         | Must be empty | No populated table overwrite                         |

Explicit schema-update options can modify permitted schema aspects in supported cases. Load jobs default to WRITE_APPEND in the REST contract; query jobs have a different default. Check the deployed client version before using newer dispositions. [Load-job API reference](https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/Job#JobConfigurationLoad).

## 5. What is the legacy streaming insert API?

The legacy streaming insert API allows applications to continuously insert records into BigQuery without generating files or submitting batch load jobs.

Its underlying REST method is:

```text
tabledata.insertAll
```

Google's current documentation also refers to this interface as the **Storage Write API (REST)**, distinguishing it from the newer gRPC-based Storage Write API.

### 5.1 Architecture

[data-warehouse-diagram:bq-ingest-new-legacy]

### 5.2 How it works internally

An application generates events and sends them as JSON records using HTTP requests.

BigQuery validates the records against the destination table schema. Accepted records become available for querying with low latency, even before background storage processing completes.

Unlike a traditional batch load job, the request does not create an asynchronous load job that must be polled until completion.

### 5.3 Python implementation

```python
from google.cloud import bigquery

client = bigquery.Client(project="analytics-project")
table_id = "analytics-project.sales.events"
rows = [
    {"event_id": "EVT1001", "customer_id": "C101", "event_type": "PURCHASE", "amount": "1200.00"},
    {"event_id": "EVT1002", "customer_id": "C102", "event_type": "PURCHASE", "amount": "1800.00"},
]
errors = client.insert_rows_json(table_id, rows, row_ids=["EVT1001", "EVT1002"])
if errors:
    raise RuntimeError(f"Inspect partial row errors before retry/acknowledgment: {errors}")
print("All rows acknowledged; insertId deduplication remains best effort.")
```

The separate events table must already exist with a matching schema. The repaired example uses decimal text for NUMERIC amounts and raises on returned row errors. Some other rows may already be accepted: quarantine or retry only failed rows with their original IDs after an explicit partial response. An uncertain network outcome is different and needs original-identity retry/reconciliation. Do not advance source progress simply because the call returned without an exception.

Multiple records can be sent in a single request. Sending one HTTP request for every individual event is generally inefficient.

### 5.4 How does deduplication work?

The legacy API supports an optional `insertId`.

[data-warehouse-diagram:bq-ingest-new-legacy-retry]

For example:

```json
{
  "rows": [
    {
      "insertId": "EVT1001",
      "json": {
        "event_id": "EVT1001",
        "amount": 1200
      }
    }
  ]
}
```

Consider the following failure scenario:

1. Producer sends event EVT1001 to BigQuery.
2. BigQuery successfully accepts the event.
3. Network failure prevents the producer from receiving the acknowledgement.
4. Producer retries the request using the same insertId.
5. BigQuery attempts to recognize the duplicate.

However, this is only best-effort deduplication, generally covering a window of up to one minute. BigQuery does not guarantee duplicate-free ingestion through this mechanism.

Therefore, the legacy API should not be considered an exactly-once ingestion mechanism.

For business-critical data, maintain a unique event identifier and implement downstream deduplication.

### 5.5 What is the streaming buffer?

The streaming buffer represents recently streamed data that has not yet completed all background storage processing.

Important implications include:

- Records may already be available to SQL queries.
- Some recently streamed records may not yet be available to table copy operations.
- Certain DML operations cannot modify records recently written using `insertAll`.
- In ingestion-time partitioned tables, newly streamed records may temporarily have a null `_PARTITIONTIME` value.
- Streaming buffer metadata can help diagnose ingestion delays.

### 5.6 Limitations of legacy streaming

| Limitation                             | Impact                             |
| -------------------------------------- | ---------------------------------- |
| Best-effort deduplication              | Duplicate records are possible     |
| REST and JSON overhead                 | Less efficient serialization       |
| Request-level overhead                 | Lower efficiency at large scale    |
| Higher ingestion pricing               | Increased operational cost         |
| Partial row failures                   | Requires careful error handling    |
| No stream offset management            | Cannot enforce exactly-once writes |
| Restrictions on recently streamed rows | Complicates immediate mutations    |

For new high-throughput production pipelines, Google recommends considering the gRPC-based Storage Write API.

## 6. What is the BigQuery Storage Write API?

The BigQuery Storage Write API (gRPC) is a modern, high-performance ingestion interface designed to support both real-time streaming and transactional batch ingestion.

It supports:

- Bidirectional gRPC connections.
- Protocol Buffer and Apache Arrow serialization.
- Asynchronous append requests.
- At-least-once and exactly-once write semantics.
- Application-managed write streams.
- Atomic batch commits.
- Schema change detection.
- Change data capture operations.

It provides a more efficient ingestion architecture than the legacy REST-based approach.

### 6.1 Internal architecture

[data-warehouse-diagram:bq-ingest-new-grpc]

Instead of establishing a new REST request for every batch of records, producers can maintain long-lived bidirectional gRPC connections and continuously append data.

This reduces communication overhead and improves throughput.

### 6.2 Different types of write streams

There are four commonly discussed stream options.

| Stream           | Data visibility                   | Delivery semantics                               | Typical usage                         |
| ---------------- | --------------------------------- | ------------------------------------------------ | ------------------------------------- |
| Default stream   | Immediately after acknowledgement | At-least-once                                    | Continuous event ingestion            |
| Committed stream | Immediately after acknowledgement | Exactly-once with offsets                        | Critical real-time pipelines          |
| Pending stream   | After explicit commit             | Exactly-once with offsets and coordinated commit | Transactional batch ingestion         |
| Buffered stream  | After flushing                    | Offset-based exactly-once supported              | Specialized connector implementations |

The default stream is a predefined committed-type stream, rather than a separate underlying stream type.

### 6.3 Default stream

The default stream is the simplest way to use the Storage Write API.

It is automatically available for each destination table.

```text
projects/my-project/datasets/sales/tables/orders/streams/_default
```

The application sends records through the default stream, and acknowledged records become available for querying.

Advantages include no explicit stream creation, easier scaling, lower coordination overhead and support for multiple concurrent connections.

However, the default stream does not support caller-provided offsets, so retries can create duplicates.

It is a good choice for clickstream analytics, IoT telemetry, application logs and high-volume events where downstream deduplication is acceptable.

### 6.4 Committed stream

An application-created committed stream supports exactly-once writes when explicit row offsets are used correctly.

The producer creates the stream and appends records at known offsets.

Example:

| Append request | Starting offset | Records written | Next offset |
| -------------- | --------------- | --------------- | ----------- |
| Batch 1        | 0               | 100             | 100         |
| Batch 2        | 100             | 150             | 250         |
| Batch 3        | 250             | 200             | 450         |

An offset represents a row position within the write stream.

This is conceptually similar to offset tracking in Kafka, although BigQuery write-stream offsets and Kafka source offsets are independent.

#### How exactly-once writes work

[data-warehouse-diagram:bq-ingest-new-offsets]

Suppose the producer writes 100 records at offset 100.

BigQuery successfully accepts the records, but the acknowledgement is lost due to a network failure.

The producer retries at offset 100. BigQuery recognizes that the stream has already advanced beyond that position and can return an `ALREADY_EXISTS` error instead of writing those records again.

The producer must interpret that response correctly and ensure it is retrying the original payload.

If a producer attempts to write at an offset beyond the stream's current end, it can receive an `OUT_OF_RANGE` error.

#### Does this guarantee end-to-end exactly-once ingestion?

Not automatically.

The guarantee applies to correctly managed offsets within a particular BigQuery stream.

The application must also coordinate:

- Source checkpoints.
- BigQuery stream identifiers.
- BigQuery row offsets.
- In-flight request contents.
- Acknowledgement handling.
- Recovery after application failure.

For example, if a Kafka consumer restarts, creates an entirely new BigQuery stream and replays already processed messages, duplicates can still be produced.

**Exactly-once writes to BigQuery are not automatically equivalent to exactly-once processing across an entire distributed pipeline.**

[data-warehouse-diagram:bq-ingest-new-checkpoint]

### 6.5 Pending stream

Pending streams are useful when multiple distributed workers must write data as one atomic batch.

For example, suppose ten Spark executors are writing records to the same BigQuery table.

You do not want records written by five executors to become visible while the remaining five executors have failed.

The execution sequence is:

1. Create pending streams using `CreateWriteStream`.
2. Assign streams to distributed workers.
3. Workers write data using `AppendRows`.
4. Finalize each completed stream using `FinalizeWriteStream`.
5. Verify that all workers have completed successfully.
6. Commit finalized streams belonging to the same destination table using `BatchCommitWriteStreams`.

Until the commit occurs, records remain unavailable to normal queries.

A successful batch commit makes the records visible atomically.

[data-warehouse-diagram:bq-ingest-new-pending]

### 6.6 Buffered stream

Buffered streams allow applications to control data visibility through an explicit flush operation.

Data written through the stream becomes visible when the application invokes `FlushRows` for the appropriate offset.

These streams are more specialized and are primarily relevant to ingestion frameworks and connectors. Most custom applications should use default, committed or pending streams instead.

### 6.7 Storage Write API implementation flow

A low-level application typically follows this sequence:

```python
# Conceptual single-batch recovery step; helpers enforce the documented contracts.
def write_next_batch(owner):
    checkpoint = load_owned_checkpoint(owner)
    intent = load_unresolved_intent(owner.partition)
    if intent is None:
        source_batch = read_from_offset(checkpoint.next_source_offset)
        intent = prepare_batch_intent_transactionally(owner, checkpoint, source_batch)

    # Reload the exact durable output; do not regenerate a different batch on recovery.
    rows = load_and_verify_exact_rows(intent)
    assert_owned_and_valid_intent(owner, checkpoint, intent, rows)
    if intent.row_count:
        response = append_rows(
            stream=intent.bq_stream_name,
            offset=intent.bq_start_offset,
            rows=rows,
        )
        if not (response.success or confirmed_same_batch_retry(response, intent)):
            raise RecoverSameIntent(response)

    # Atomic ledger + source-next + sink-next update with ownership/CAS checks.
    commit_acked_checkpoint_transactionally(owner, checkpoint, intent)
    acknowledge_source(intent.source_end_offset_exclusive)
```

An actual implementation must construct Protocol Buffer or Arrow schemas, handle asynchronous append responses, maintain connections, distinguish retryable errors and persist sufficient recovery state.

Google provides a Python client through:

```bash
pip install google-cloud-bigquery-storage
```

The repaired pseudocode recovers an unresolved durable intent before reading new source data. Its application helpers persist exact output or a durable reference, hash, schema/version and source/sink positions before sending; they atomically record acknowledgment and progress under checked ownership. Only a verified retry of the identical saved batch can treat ALREADY_EXISTS as completion. Empty-output ranges require a durable filter/quarantine disposition. A database epoch alone cannot fence stale BigQuery RPCs: enforce exclusive writer access, including reconnects. These helpers are contracts to implement and test, not supplied SDK methods.

## 7. Ingesting data using Dataflow, Spark, Kafka and Datastream

### 7.1 Dataflow and Pub/Sub

Dataflow is Google's managed service for running Apache Beam pipelines.

A common architecture is:

[data-warehouse-diagram:bq-ingest-new-dataflow]

Apache Beam supports BigQuery sink methods such as:

| Method                      | Purpose                         |
| --------------------------- | ------------------------------- |
| `FILE_LOADS`                | File-based batch ingestion      |
| `STREAMING_INSERTS`         | Legacy REST-based streaming     |
| `STORAGE_WRITE_API`         | Exactly-once sink mode          |
| `STORAGE_API_AT_LEAST_ONCE` | Simpler at-least-once sink mode |

The at-least-once Storage Write API mode can be cheaper and more scalable because it avoids some exactly-once coordination overhead.

A production implementation should separately route invalid records to a dead-letter destination.

### 7.2 Spark and Dataproc

There are two important approaches when writing Spark DataFrames into BigQuery using the Spark BigQuery connector.

**Indirect write:**

[data-warehouse-diagram:bq-ingest-new-spark-indirect]

```python
(
    df.write.format("bigquery")
    .option("temporaryGcsBucket", "temp-data-bucket")
    .option("writeMethod", "indirect")
    .mode("append")
    .save("analytics-project.sales.orders")
)
```

**Direct write:**

[data-warehouse-diagram:bq-ingest-new-spark-direct]

```python
(
    df.write.format("bigquery")
    .option("writeMethod", "direct")
    .option("writeAtLeastOnce", "false")
    .mode("append")
    .save("analytics-project.sales.orders")
)
```

| Parameter              | Indirect write            | Direct write                    |
| ---------------------- | ------------------------- | ------------------------------- |
| Intermediate GCS files | Required                  | Not required                    |
| Ingestion mechanism    | Load job                  | Storage Write API               |
| Latency                | Generally higher          | Generally lower                 |
| Replay source          | Staged files, if retained | Source or checkpoints           |
| Suitable workload      | Large batch ETL           | Low-latency or direct ingestion |

Pin and validate the Spark connector version, supported types, partition behavior and delivery semantics. These are batch DataFrameWriter fragments; they are not a complete Structured Streaming checkpoint/replay protocol. The direct example leaves writeAtLeastOnce disabled rather than silently weakening the sink guarantee; repeated independent append jobs can still duplicate business records. [Spark BigQuery connector](https://github.com/GoogleCloudDataproc/spark-bigquery-connector).

### 7.3 Kafka ingestion

Kafka events can be ingested into BigQuery through a compatible BigQuery sink connector, Dataflow pipeline, Spark Structured Streaming application or a custom consumer using the Storage Write API.

[data-warehouse-diagram:bq-ingest-new-kafka]

For an enterprise Kafka pipeline, important design considerations include consumer lag, partition-to-worker mapping, schema compatibility, offset checkpointing, retries, backpressure and duplicate handling.

Kafka partitions do not need to map one-to-one to BigQuery table partitions. Kafka partitions distribute messaging workloads, while BigQuery partitions primarily organize analytical storage.

### 7.4 Database CDC using Datastream

Datastream is a managed change data capture and replication service.

A typical architecture is:

[data-warehouse-diagram:bq-ingest-new-cdc]

Datastream supports initial historical backfill followed by continuous replication of database changes.

BigQuery also provides native CDC ingestion through the gRPC Storage Write API. For supported CDC configurations, applications can supply special fields such as:

```text
_CHANGE_TYPE = UPSERT
_CHANGE_TYPE = DELETE
```

A declared primary key identifies the affected record, and `_CHANGE_SEQUENCE_NUMBER` can help determine the ordering of changes.

Native CDC has specific stream and serialization requirements, including use of the default stream. Change application freshness can also depend on the configured `max_staleness` and background processing.

### 7.5 BigQuery Data Transfer Service

The Data Transfer Service provides managed scheduled ingestion from supported sources.

Examples include Google Ads, Google Cloud Storage, Amazon S3 and supported SaaS platforms.

It is useful when the ingestion requirement is relatively standardized and you do not want to develop and maintain custom extraction and scheduling pipelines.

[data-warehouse-diagram:bq-ingest-new-transfer]

For complex transformations, custom validation or advanced CDC requirements, Dataflow, Spark, Datastream or custom pipelines may provide more flexibility.

## 8. Batch ingestion vs legacy streaming vs Storage Write API

| Feature                 | Batch load jobs         | Legacy streaming          | Storage Write API (gRPC)  |
| ----------------------- | ----------------------- | ------------------------- | ------------------------- |
| Latency                 | Minutes or longer       | Near real-time            | Near real-time            |
| Protocol                | Asynchronous job API    | REST/HTTP                 | gRPC                      |
| Input representation    | Files                   | JSON records              | Protobuf / Arrow          |
| Intermediate files      | Usually required        | No                        | No                        |
| Throughput              | Very high for bulk data | Lower relative efficiency | High                      |
| Exactly-once capability | Idempotent job design   | No strict guarantee       | Supported using offsets   |
| Atomic batch commit     | Yes                     | No                        | Pending streams           |
| Schema handling         | File or explicit schema | Destination schema        | Schema change detection   |
| Historical backfill     | Excellent               | Poor fit                  | Possible                  |
| Native CDC              | Not directly            | Not directly              | Supported                 |
| Operational complexity  | Low to moderate         | Moderate                  | Depends on stream type    |
| Ingestion cost          | Free by default         | Paid                      | Free allowance, then paid |

## 9. Cost comparison

The following simplified USD ingestion rates were checked on December 18, 2026: shared-pool batch loading has no ingestion compute charge; legacy streaming is $0.01 per two hundred MiB; the gRPC API is $0.025 per GiB after the first two TiB per month/account. [BigQuery ingestion pricing](https://cloud.google.com/bigquery/pricing).

[data-warehouse-diagram:bq-ingest-new-cost-rates]

Legacy streaming also applies a minimum billable size of 1 KB per inserted row. Batch loads using dedicated processing capacity and cross-region transfers can incur additional charges.

[data-warehouse-diagram:bq-ingest-new-cost-example]

At one thousand GiB/day for thirty days, monthly volume is thirty thousand GiB, about 29.30 TiB. With the full two-TiB allowance available, the modeled gRPC ingestion charge is (30000 − 2048) × $0.025 = $698.80. The legacy model is 30000 × 1024 / 200 × $0.01 = $1,536.00 when row minimums do not increase billable volume. These are simplified ingestion-only estimates, excluding storage, compute, network, other account usage and taxes.

For example, at 1,000 GiB per day and an average legacy streaming row size of at least 1 KiB:

| Ingestion mechanism | Approximate monthly ingestion cost |
| ------------------- | ---------------------------------- |
| Batch loading       | $0                                 |
| Storage Write API   | $698.80                            |
| Legacy streaming    | $1,536.00                          |

This is why streaming should be selected based on a genuine freshness requirement rather than simply because it is technically more advanced.

## 10. When would you choose batch ingestion over streaming ingestion?

The most important design parameter is the **business data freshness SLA**.

### 10.1 Choose batch ingestion when

Data freshness of several minutes, hours or a day is acceptable.

Examples:

- Daily financial reconciliation.
- Monthly regulatory reporting.
- Historical data migration.
- Daily dimension table refreshes.
- End-of-day transaction reporting.
- Large historical backfills.
- Hourly business dashboards.

Batch ingestion is particularly attractive when data is already stored in GCS, transformation pipelines operate periodically, and minimizing ingestion costs is important.

### 10.2 Choose streaming ingestion when

The business requires data to become available within seconds or a short number of minutes.

Examples:

- Real-time fraud monitoring.
- Live e-commerce dashboards.
- Application monitoring.
- IoT sensor analytics.
- Operational database CDC.
- Real-time customer behavior analysis.

For new pipelines, the gRPC Storage Write API is generally preferable to the legacy streaming insert API.

### 10.3 Decision framework

[data-warehouse-diagram:bq-ingest-new-decision]

### 10.4 Micro-batch ingestion as a middle ground

Micro-batch ingestion combines some advantages of batch and streaming.

For example, Kafka records can be collected into GCS files every five minutes and loaded into BigQuery through a batch job.

[data-warehouse-diagram:bq-ingest-new-micro-batch]

This provides approximately five minutes of collection latency plus processing and load job execution time, durable source files, easy reprocessing and no default BigQuery batch ingestion compute charge.

However, it introduces intermediate storage, additional pipeline components and load job quota considerations.

| Required freshness               | Suggested starting point                      |
| -------------------------------- | --------------------------------------------- |
| 24 hours                         | Daily batch load                              |
| 1 hour                           | Hourly batch load                             |
| 5–15 minutes                     | Micro-batch load                              |
| 1–5 minutes                      | Micro-batch or Storage Write API              |
| 1–10 seconds                     | Storage Write API                             |
| Sub-second operational decisions | Dedicated serving or stream processing system |

BigQuery is an analytical warehouse. For latency-critical transactional decisions, the decision itself may need to occur in a stream processing application or an operational database, with BigQuery used for analysis.

## 11. How would you make BigQuery ingestion idempotent?

This is one of the most important follow-up interview questions.

Suppose an Airflow job loads one million records successfully, but the Airflow worker crashes before marking the task as successful.

When Airflow retries, the same one million records may be loaded again.

With `WRITE_APPEND`, the destination could now contain two million records.

### 11.1 Approach 1: Deterministic job IDs

Generate a stable job ID for a logical ingestion batch.

```text
job_id = "orders_20261213_batch_001"
```

If submission returns a network error or an ambiguous response, the application should retrieve the existing job using the same project, location and job ID.

```python
# Independent recovery fragment: validate against the durable logical-batch intent.
existing_job = client.get_job(job_id, project="analytics-project", location="US")
verify_job_matches_persisted_batch(existing_job, batch_intent)
existing_job.result()
```

Verify that the retrieved job matches the persisted source inventory, destination, dispositions and other material configuration before accepting its result. This example assumes an owned stable ID namespace and an independently persisted immutable batch intent. A timeout is not evidence that the first job failed.

If the existing job definitively failed, a controlled retry can use a new attempt ID after verifying that no data was committed.

[data-warehouse-diagram:bq-ingest-new-job-id]

### 11.2 Approach 2: Partition overwrite

For complete daily snapshots:

```text
Load date: 2026-12-13
Target partition: 20261213
Write disposition: WRITE_TRUNCATE
```

Running the pipeline multiple times replaces the same partition with the same logical dataset.

This is suitable when the incoming batch represents the entire partition rather than only a portion of its data.

[data-warehouse-diagram:bq-ingest-new-partition-replay]

### 11.3 Approach 3: Staging table and MERGE

Load incoming records into a staging table and merge them into the final table.

```sql
-- Preconditions: validated immutable source cut, key/version consistency and coordinated writes.
MERGE `analytics-project.sales.orders` AS target
USING (
    SELECT * FROM `analytics-project.sales.orders_staging_20261213`
    WHERE order_date = DATE '2026-12-13'
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY order_id, order_date
        ORDER BY source_sequence DESC, updated_at DESC, ingestion_timestamp DESC
    ) = 1
) AS source
ON target.order_id = source.order_id
AND target.order_date = source.order_date
AND target.order_date = DATE '2026-12-13'
WHEN MATCHED AND source.source_sequence > target.source_sequence
THEN UPDATE SET
    customer_id = source.customer_id,
    order_timestamp = source.order_timestamp,
    amount = source.amount,
    status = source.status,
    ingestion_timestamp = source.ingestion_timestamp,
    updated_at = source.updated_at,
    source_sequence = source.source_sequence
WHEN NOT MATCHED THEN
    INSERT (order_id, customer_id, order_date, order_timestamp, amount, status, ingestion_timestamp, updated_at, source_sequence)
    VALUES (source.order_id, source.customer_id, source.order_date, source.order_timestamp, source.amount, source.status, source.ingestion_timestamp, source.updated_at, source.source_sequence);
```

The revised DDL and MERGE share the full nine-column order schema, including updated_at and source_sequence. The example reads the isolated December 13 staging table. Validate a complete immutable source cut, non-null order/date/version fields, one target row per key, and identical business payloads for equal source versions before executing it. It assumes order_date is immutable and part of the business key, higher source_sequence means a newer full after-image, and writes are coordinated. Equal-version conflicts require investigation; they are not resolved by an arbitrary ingestion timestamp. This example does not implement deletes or partial-patch reconstruction. CREATE TABLE IF NOT EXISTS does not migrate an existing incompatible table.

[data-warehouse-diagram:bq-ingest-new-merge]

Deduplicating the staging records before `MERGE` helps prevent multiple source rows from matching the same target row.

Partition predicates can also significantly reduce query scanning costs.

### 11.4 Approach 4: Maintain an ingestion control table

| batch_id | source_date | records   | status  |
| -------- | ----------- | --------- | ------- |
| B001     | 2026-12-11  | 1,200,000 | SUCCESS |
| B002     | 2026-12-12  | 1,300,000 | SUCCESS |
| B003     | 2026-12-13  | 1,450,000 | RUNNING |

The control table can maintain source file names, checksums, job IDs, source offsets, ingestion timestamps, processing attempts, rejected records and reconciliation results.

The control mechanism should be designed to recover correctly if a data write succeeds but updating the control table fails.

A control table alone is not sufficient to guarantee exactly-once processing.

[data-warehouse-diagram:bq-ingest-new-control]

## 12. Production monitoring and troubleshooting

### 12.1 Monitor batch load jobs

BigQuery provides regional `INFORMATION_SCHEMA` views for inspecting job execution.

```sql
SELECT
    job_id,
    creation_time,
    start_time,
    end_time,
    state,
    error_result.message AS error_message,

    TIMESTAMP_DIFF(
        start_time,
        creation_time,
        SECOND
    ) AS queue_seconds,

    TIMESTAMP_DIFF(
        end_time,
        start_time,
        SECOND
    ) AS execution_seconds

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    job_type = 'LOAD'
    AND creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 24 HOUR
    )

ORDER BY creation_time DESC;
```

Execute the query in the corresponding BigQuery region.

This helps identify failed jobs, long-running ingestion operations, excessive scheduling delays and changes in execution performance.

### 12.2 Monitor streaming ingestion

| Monitoring metric                    | Purpose                      |
| ------------------------------------ | ---------------------------- |
| Incoming records per second          | Source throughput            |
| Successful writes per second         | Destination throughput       |
| Write latency                        | Ingestion performance        |
| Kafka consumer lag / Pub/Sub backlog | Backpressure detection       |
| Retry count                          | Transient failures           |
| Rejected records                     | Data quality issues          |
| Quota errors                         | Capacity bottlenecks         |
| End-to-end freshness                 | Business SLA monitoring      |
| Duplicate event count                | Delivery correctness         |
| CDC apply lag                        | Change replication freshness |

Relevant BigQuery monitoring views include:

```text
INFORMATION_SCHEMA.JOBS_BY_PROJECT

INFORMATION_SCHEMA.STREAMING_TIMELINE_BY_PROJECT

INFORMATION_SCHEMA.WRITE_API_TIMELINE_BY_PROJECT
```

These can be combined with Cloud Monitoring, Cloud Logging and alerts from the upstream ingestion framework.

[data-warehouse-diagram:bq-ingest-new-monitoring]

### 12.3 Common failures and resolutions

| Failure                    | Possible cause                  | Resolution                                          |
| -------------------------- | ------------------------------- | --------------------------------------------------- |
| Schema mismatch            | Source column changed           | Validate and evolve schema                          |
| Invalid data type          | Incorrect source values         | Reject or quarantine records                        |
| Permission denied          | Missing IAM access              | Correct service account permissions                 |
| Quota exceeded             | Too many jobs or requests       | Batch requests, apply backpressure                  |
| Duplicate records          | Unsafe retries                  | Deterministic IDs or offset management              |
| Missing records            | Partial failures                | Reconcile and replay failed records                 |
| High streaming latency     | Producer or sink bottleneck     | Monitor backlog and scale processing                |
| Slow batch loading         | File layout or capacity         | Improve file distribution and evaluate reservations |
| Unexpected ingestion costs | Excessive streaming volume      | Evaluate micro-batching                             |
| Incomplete CDC state       | Delayed or out-of-order changes | Validate sequence and apply watermark               |

## 13. Production system design example: Ingesting 1 TB per day

Suppose an enterprise has the following requirements:

| Data source                  | Daily volume | Freshness SLA |
| ---------------------------- | ------------ | ------------- |
| Historical transaction files | 600 GB       | 1 hour        |
| Operational database CDC     | 100 GB       | 30 seconds    |
| Application clickstream      | 250 GB       | 10 seconds    |
| Reference and master data    | 50 GB        | 24 hours      |
| **Total**                    | **1,000 GB** | Mixed         |

I would not use a single ingestion mechanism for all four sources.

[data-warehouse-diagram:bq-ingest-new-hybrid]

The source-volume mix is 650 GB/day batch (sixty-five percent), 250 GB/day streaming (twenty-five percent) and one hundred GB/day CDC (ten percent). Raw datasets feed governed transformations, reconciliation and curated facts/dimensions. These proportions are payload routing estimates, not total cost percentages.

This design avoids paying streaming ingestion costs for the 65% of data that does not require real-time availability.

It also allows each pipeline to be independently monitored, scaled, recovered and optimized according to its specific SLA. The example thirty-second CDC and ten-second clickstream targets need end-to-end visibility testing; choosing Datastream or a streaming connector alone does not establish those SLAs.

## 14. BigQuery ingestion compared with AWS Redshift

For someone familiar with AWS data engineering, the following is a useful conceptual mapping.

| AWS ecosystem                | Google Cloud ecosystem             |
| ---------------------------- | ---------------------------------- |
| Amazon S3                    | Google Cloud Storage               |
| Redshift COPY                | BigQuery load job                  |
| AWS Glue / EMR               | Dataflow / Dataproc                |
| Amazon MWAA                  | Cloud Composer                     |
| Amazon Kinesis               | Google Cloud Pub/Sub               |
| Redshift streaming ingestion | BigQuery streaming ingestion       |
| AWS DMS                      | Datastream                         |
| Redshift staging + MERGE     | BigQuery staging + MERGE           |
| Redshift Spectrum            | BigQuery external tables / BigLake |

One major distinction is that Redshift's native streaming ingestion and BigQuery's Storage Write API have different architectural interfaces and operational semantics. They are conceptual counterparts, not identical implementations.

## 15. Final interview-ready answer

BigQuery provides several ingestion mechanisms, including batch load jobs, legacy streaming inserts, the modern Storage Write API, Data Transfer Service, Dataflow, Datastream and external ingestion connectors.

Batch load jobs are asynchronous, distributed and atomic operations that efficiently import files such as Parquet, Avro, CSV and JSON from Google Cloud Storage. They are generally free from an ingestion compute perspective when using the default shared processing pool.

BigQuery provides different write dispositions. `WRITE_APPEND` adds records, `WRITE_TRUNCATE` replaces existing data, and `WRITE_EMPTY` prevents writes to populated tables. `WRITE_TRUNCATE_DATA` additionally supports data replacement while preserving the existing schema and constraints by default.

The legacy streaming insert API uses the REST-based `insertAll` method and supports near-real-time ingestion, but provides only best-effort deduplication.

The modern gRPC Storage Write API provides higher-efficiency ingestion, bidirectional connections, binary serialization, stream offsets and transactional batch commits. Its default stream provides at-least-once delivery, while application-created committed streams support exactly-once writes through explicit offset management. Pending streams support atomic batch ingestion.

**In production, I would choose batch ingestion wherever the business freshness SLA permits it, use the Storage Write API for genuinely low-latency requirements, and use Datastream for supported database CDC workloads.**

Regardless of the ingestion mechanism, I would design the pipeline around idempotency, schema evolution, checkpoint management, data reconciliation, observability, failure recovery and cost optimization.

### Official references

- [Batch load jobs](https://docs.cloud.google.com/bigquery/docs/batch-loading-data)
- [BigQuery quotas and limits](https://docs.cloud.google.com/bigquery/quotas)
- [Legacy REST streaming](https://docs.cloud.google.com/bigquery/docs/write-api-rest)
- [Storage Write API](https://docs.cloud.google.com/bigquery/docs/write-api)
- [Native CDC](https://docs.cloud.google.com/bigquery/docs/change-data-capture)

Examples, volume models and freshness targets are illustrative. The snippets have not been deployed or benchmarked against live cloud services.
