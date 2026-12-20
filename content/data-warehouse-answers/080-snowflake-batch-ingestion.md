# How would you design a batch ingestion pipeline into Snowflake?

A batch ingestion pipeline collects data from one or more source systems, processes it at scheduled intervals, stages the data files in cloud storage, and loads them into Snowflake tables using the `COPY INTO` command.

A production-grade batch ingestion pipeline should provide:

- High-throughput parallel ingestion.
- Incremental data loading.
- Secure access to cloud storage.
- Idempotency and duplicate prevention.
- Schema validation and evolution.
- Error handling and recovery.
- Data quality checks and reconciliation.
- Monitoring, auditing, and alerting.
- Cost optimization and SLA management.

Snowflake provides several native capabilities for implementing such pipelines, including stages, storage integrations, file formats, virtual warehouses, bulk loading, and load history.

## 1. End-to-end batch ingestion architecture

Consider an e-commerce organization that needs to ingest 500 GB of transactional data every day from PostgreSQL, Oracle, REST APIs, and application logs into Snowflake.

The following architecture uses AWS S3, Spark, Airflow, and Snowflake.

[data-warehouse-diagram:sf-batch-architecture]

Apache Airflow coordinates scheduling, dependencies, retries, auditing and SLA alerts across the pipeline.

### Responsibilities of each component

| Component           | Responsibility                                       |
| ------------------- | ---------------------------------------------------- |
| Source systems      | Generate operational and transactional data          |
| Spark / AWS Glue    | Extract, transform, compress and partition data      |
| Amazon S3           | Durable landing and replay storage                   |
| Storage integration | Secure authentication to S3                          |
| External stage      | Reference the S3 storage location                    |
| File format         | Define how incoming files are interpreted            |
| Virtual warehouse   | Provide ingestion compute resources                  |
| COPY INTO           | Perform parallel bulk ingestion                      |
| Raw tables          | Preserve incoming records                            |
| Cleansed tables     | Validate, deduplicate and standardize records        |
| Curated tables      | Serve business-ready data                            |
| Airflow             | Orchestrate the complete pipeline                    |
| Audit tables        | Maintain batch status, counts and processing history |

### Batch execution flow

1. Airflow triggers the pipeline at the scheduled interval.
2. Extract incremental records from the source systems.
3. Generate compressed Parquet or CSV files.
4. Upload files into a batch-specific S3 prefix.
5. Verify file counts and source control totals.
6. Execute `COPY INTO` using a dedicated Snowflake warehouse.
7. Validate loaded records and quarantine invalid data.
8. Deduplicate and merge records into downstream tables.
9. Reconcile source and destination counts.
10. Commit the processing watermark and mark the batch successful.

For scheduled bulk ingestion, warehouse-based COPY INTO is generally appropriate. For continuous low-latency file arrivals, evaluate Snowpipe.

The examples are independent teaching scenarios rather than one deployment script. Create/select an approved database and schema, provision the referenced roles, source/target tables, warehouse, storage integrations and source files before running the relevant snippet. The monitoring example assumes ANALYTICS.RAW; adapt names consistently. Local PUT paths use Unix-style example paths and must be replaced for your client/OS. SQL casts assume validated precision, units, currency and timestamp/time-zone contracts; raw parsed rows are not necessarily exact original source bytes.

## 2. What are internal and external stages?

A **stage** is a storage location where data files are made available before they are loaded into Snowflake tables or after they are unloaded from Snowflake.

A stage is not a relational table. It contains or references files such as:

- CSV
- JSON
- Parquet
- Avro
- ORC
- XML

Snowflake supports two main categories of stages: internal and external.

### 2.1 Internal stages

Internal stages store data files in cloud storage managed by Snowflake.

You do not need to configure your own S3 bucket, Azure storage account, or GCS bucket.

The typical workflow is:

[data-warehouse-diagram:sf-batch-internal]

#### Example

Create a named internal stage:

```sql
CREATE STAGE internal_orders_stage;
```

Upload a local file using a supported client such as Snowflake CLI or SnowSQL:

```sql
PUT file:///data/orders.csv
    @internal_orders_stage
    AUTO_COMPRESS = TRUE;
```

List the uploaded files:

```sql
LIST @internal_orders_stage;
```

Load the data:

```sql
COPY INTO orders
FROM @internal_orders_stage
FILE_FORMAT = (
    TYPE = CSV
    SKIP_HEADER = 1
);
```

**Advantages:** Simple configuration, Snowflake-managed storage, no external cloud IAM configuration, and convenient for manual uploads and smaller pipelines.

**Limitations:** Less direct control over the underlying storage, additional file upload steps when data already resides in external cloud storage, and less convenient integration with an existing enterprise data lake.

Internal stages are useful for development, testing, ad hoc ingestion, local files, and smaller controlled workflows.

### 2.2 External stages

An external stage references files stored in cloud storage managed outside Snowflake.

Supported storage platforms include Amazon S3, Google Cloud Storage, and Microsoft Azure storage.

For example:

```sql
CREATE STAGE external_orders_stage
URL = 's3://company-data-lake/orders/'
STORAGE_INTEGRATION = s3_integration
FILE_FORMAT = (TYPE = PARQUET);
```

The architecture becomes:

[data-warehouse-diagram:sf-batch-external]

Creating the external stage does not copy S3 files into Snowflake. It creates a reference to their location. The actual ingestion occurs when `COPY INTO` is executed.

**Advantages:** Integration with existing data lakes, independent storage lifecycle management, centralized source retention, easier historical replay, and compatibility with Spark, Glue and other processing engines.

**Limitations:** Requires cloud IAM configuration, external storage management, network access configuration, and potentially cross-region data transfer costs.

### 2.3 Internal vs external stages

| Feature                    | Internal stage                       | External stage                          |
| -------------------------- | ------------------------------------ | --------------------------------------- |
| Storage ownership          | Snowflake-managed                    | Customer-managed                        |
| Storage location           | Snowflake-managed cloud storage      | S3, Azure or GCS                        |
| Upload mechanism           | `PUT` or supported upload interfaces | Cloud storage APIs and processing tools |
| Authentication             | Snowflake privileges                 | Snowflake privileges and cloud IAM      |
| Lifecycle management       | Snowflake stage operations           | Cloud storage lifecycle policies        |
| Data lake integration      | Limited                              | Excellent                               |
| Historical replay          | Possible                             | Convenient with retained files          |
| Enterprise batch ingestion | Suitable                             | Generally preferred                     |

For an enterprise pipeline already using Spark and S3, I would normally choose an external stage rather than introduce an unnecessary intermediate copy into internal stage storage.

## 3. What are user, table, and named stages?

Snowflake automatically provides internal stages for users and tables. Named stages are explicitly created database objects and can be internal or external.

### 3.1 User stage

Every Snowflake user automatically receives an internal user stage.

It is referenced using:

```text
@~
```

Example:

```sql
PUT file:///data/orders.csv @~;

LIST @~;

COPY INTO orders
FROM @~
FILE_FORMAT = (
    TYPE = CSV
    SKIP_HEADER = 1
);
```

**Characteristics:**

- Created automatically.
- Associated with an individual user.
- Can be used to load multiple tables.
- Not suitable for shared ingestion across different users.
- Does not support independently configured stage-level file formats.

**Use case:** A data engineer manually uploads a local CSV file for testing.

### 3.2 Table stage

Every Snowflake table automatically receives an internal table stage.

It is referenced using:

```text
@%table_name
```

Example:

```sql
PUT file:///data/orders.csv @%orders;

LIST @%orders;

COPY INTO orders
FROM @%orders
FILE_FORMAT = (
    TYPE = CSV
    SKIP_HEADER = 1
);
```

**Characteristics:**

- Created automatically with the table.
- Associated with a specific target table.
- A table stage has no separate grantable privileges; staging, listing, querying or removing its files requires the table OWNERSHIP role.
- Intended for loading files into that table.
- Cannot be managed as an independent named stage object.

**Use case:** A controlled single-table workflow whose users can assume the required table-owner role. Ordinary INSERT access alone does not grant table-stage file-management access. See [internal-stage privileges](https://docs.snowflake.com/en/user-guide/data-load-local-file-system-create-stage).

### 3.3 Named stage

A named stage is an explicitly created database object within a schema.

It is referenced using:

```text
@stage_name
```

Or its fully qualified name:

```text
@database_name.schema_name.stage_name
```

Named internal stage:

```sql
CREATE STAGE orders_internal_stage
FILE_FORMAT = (
    TYPE = CSV
    SKIP_HEADER = 1
);
```

Named external stage:

```sql
CREATE STAGE orders_external_stage
URL = 's3://company-data-lake/orders/'
STORAGE_INTEGRATION = s3_integration
FILE_FORMAT = (TYPE = PARQUET);
```

Named stages provide greater flexibility because they support reusable configurations, role-based privileges, multiple target tables, independent lifecycle management, and external storage integration.

### 3.4 Comparison

[data-warehouse-diagram:sf-batch-stage-types]

| Feature                 | User stage | Table stage              | Named stage     |
| ----------------------- | ---------- | ------------------------ | --------------- |
| Syntax                  | `@~`       | `@%orders`               | `@orders_stage` |
| Creation                | Automatic  | Automatic                | Explicit        |
| Internal storage        | Yes        | Yes                      | Yes             |
| External storage        | No         | No                       | Yes             |
| Shared usage            | No         | Through table privileges | Yes             |
| Multiple target tables  | Yes        | Not intended             | Yes             |
| Stage-level file format | No         | No                       | Yes             |
| Production suitability  | Low        | Moderate                 | High            |

**Interview recommendation:** Named external stages are generally the preferred choice for reusable, secure, production-grade cloud ingestion pipelines.

## 4. What is a storage integration?

A **storage integration** is a Snowflake account-level object that establishes secure access to external cloud storage without requiring developers to embed cloud access credentials in SQL statements or application code.

For AWS, Snowflake uses an identity that is authorized to assume an IAM role in the customer's AWS account.

### 4.1 Why do we need storage integration?

Without storage integration, a legacy configuration might require AWS credentials to be supplied explicitly.

This creates several problems:

- Credential exposure through scripts and configuration files.
- Credential expiration and rotation.
- Security auditing difficulties.
- Excessive permissions.
- Increased operational overhead.

Storage integrations allow centralized access control using cloud-native identities and permissions.

### 4.2 How storage integration works internally

[data-warehouse-diagram:sf-batch-integration]

When Snowflake needs to read files:

1. Snowflake identifies the storage integration associated with the stage.
2. Its AWS identity requests temporary credentials through AWS STS.
3. AWS validates the role's trust policy and external ID.
4. AWS returns temporary credentials.
5. Snowflake accesses the permitted S3 objects.
6. The ingestion warehouse processes the files.

### 4.3 Step-by-step configuration for AWS S3

#### Step 1: Create an AWS IAM permission policy

For an ingestion-only pipeline, Snowflake generally needs read access to the objects and permission to list the relevant bucket.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:GetObjectVersion"
      ],
      "Resource": "arn:aws:s3:::company-data-lake/orders/*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "s3:ListBucket"
      ],
      "Resource": "arn:aws:s3:::company-data-lake",
      "Condition": {
        "StringLike": {
          "s3:prefix": [
            "orders/*",
            "orders/"
          ]
        }
      }
    },
    {
      "Effect": "Allow",
      "Action": "s3:GetBucketLocation",
      "Resource": "arn:aws:s3:::company-data-lake"
    }
  ]
}
```

Attach this policy to an IAM role, for example:

```text
snowflake-ingestion-role
```

If the S3 objects use SSE-KMS encryption, configure the required KMS decryption permissions and key policy as well.

#### Step 2: Create the storage integration

```sql
USE ROLE ACCOUNTADMIN;

CREATE STORAGE INTEGRATION s3_orders_integration
    TYPE = EXTERNAL_STAGE
    STORAGE_PROVIDER = 'S3'
    ENABLED = TRUE
    STORAGE_AWS_ROLE_ARN =
        'arn:aws:iam::123456789012:role/snowflake-ingestion-role'
    STORAGE_ALLOWED_LOCATIONS = (
        's3://company-data-lake/orders/'
    );
```

In production, a delegated administrative role with the required integration-creation privileges can be used instead of routinely using `ACCOUNTADMIN`.

#### Step 3: Retrieve the Snowflake IAM identity

```sql
DESC STORAGE INTEGRATION s3_orders_integration;
```

Important properties include:

| Property                    | Purpose                                          |
| --------------------------- | ------------------------------------------------ |
| `STORAGE_AWS_IAM_USER_ARN`  | Snowflake's AWS identity                         |
| `STORAGE_AWS_EXTERNAL_ID`   | Identifier used when establishing AWS role trust |
| `STORAGE_AWS_ROLE_ARN`      | Customer's IAM role                              |
| `STORAGE_ALLOWED_LOCATIONS` | Permitted storage locations                      |
| `ENABLED`                   | Integration status                               |

#### Step 4: Configure the AWS IAM trust policy

Use the IAM user ARN and external ID returned by the previous command.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "AWS": "<STORAGE_AWS_IAM_USER_ARN>"
      },
      "Action": "sts:AssumeRole",
      "Condition": {
        "StringEquals": {
          "sts:ExternalId": "<STORAGE_AWS_EXTERNAL_ID>"
        }
      }
    }
  ]
}
```

The external ID helps prevent the confused deputy security problem. Establish the customer IAM role first, create the integration, and then update the trust policy with the exact identity/external ID returned for that integration. The read/list policy does not grant deletion for PURGE or writing for unloads. SSE-KMS needs appropriate decrypt permission and key-policy approval. See [S3 storage integration setup](https://docs.snowflake.com/en/user-guide/data-load-s3-config-storage-integration).

#### Step 5: Create a reusable file format

```sql
CREATE FILE FORMAT orders_parquet_format
    TYPE = PARQUET;
```

#### Step 6: Create the external stage

```sql
CREATE STAGE orders_stage
    URL = 's3://company-data-lake/orders/'
    STORAGE_INTEGRATION = s3_orders_integration
    FILE_FORMAT = (FORMAT_NAME = 'orders_parquet_format');
```

#### Step 7: Verify connectivity

```sql
LIST @orders_stage;
```

You can also inspect staged Parquet records:

```sql
SELECT
    $1,
    METADATA$FILENAME,
    METADATA$FILE_ROW_NUMBER
FROM @orders_stage
LIMIT 10;
```

#### Step 8: Configure role-based access

```sql
GRANT USAGE ON INTEGRATION s3_orders_integration
TO ROLE ingestion_admin_role;

GRANT USAGE ON STAGE orders_stage
TO ROLE ingestion_role;

GRANT USAGE ON WAREHOUSE ingestion_wh
TO ROLE ingestion_role;

GRANT INSERT ON TABLE raw_orders
TO ROLE ingestion_role;
```

The roles also require database/schema privileges and access to the named file format. The stage-creation role needs CREATE STAGE and integration USAGE. The owner of a stage that uses an integration must retain the appropriate integration access. The warehouse, roles and target table in this grant example are prerequisites; switch away from the administrative setup role for runtime ingestion. For named internal stages, use the applicable READ/WRITE privileges rather than external-stage USAGE.

### 4.4 Production security considerations

| Practice                                         | Reason                                              |
| ------------------------------------------------ | --------------------------------------------------- |
| Restrict allowed storage prefixes                | Prevent unintended bucket access                    |
| Use read-only IAM permissions                    | Reduce accidental deletion risk                     |
| Separate development and production integrations | Improve environment isolation                       |
| Configure KMS permissions                        | Support encrypted S3 objects                        |
| Avoid permanent access keys                      | Reduce credential exposure                          |
| Audit AWS access through CloudTrail              | Improve security visibility                         |
| Restrict integration ownership                   | Prevent unauthorized configuration changes          |
| Avoid unnecessarily replacing integrations       | Prevent trust policy and stage-reference disruption |

A single integration can support multiple named external stages, provided their storage locations are authorized.

**Important distinction:** A storage integration determines how Snowflake authenticates. A stage determines where files are located. A file format determines how those files are interpreted.

## 5. How does COPY INTO work?

`COPY INTO <table>` is Snowflake's primary SQL command for bulk loading staged files into an existing table.

It supports structured and semi-structured file formats and can perform basic transformations during ingestion.

### 5.1 Basic syntax

```sql
COPY INTO target_table
FROM @stage_name/path/
FILE_FORMAT = (
    FORMAT_NAME = 'file_format_name'
)
ON_ERROR = 'ABORT_STATEMENT';
```

### 5.2 What happens internally during COPY INTO?

[data-warehouse-diagram:sf-batch-copy]

Conceptual execution model; Snowflake manages actual worker scheduling and file processing internally.

The high-level execution process is:

**Step 1 — Query compilation:** Snowflake validates the SQL statement, target table, stage configuration, file format and permissions.

**Step 2 — File discovery:** It identifies files matching the stage path, explicit file list or regular expression.

**Step 3 — Duplicate detection:** Snowflake checks target-table load metadata to identify files that have already been processed.

**Step 4 — Parallel scheduling:** Eligible files are distributed across available warehouse compute resources.

**Step 5 — Reading and parsing:** The warehouse reads, decompresses and interprets the files.

**Step 6 — Data conversion:** Values are mapped to target columns and converted into the required data types.

**Step 7 — Error processing:** Invalid records are handled according to the specified `ON_ERROR` policy.

**Step 8 — Storage optimization:** Valid records are written into Snowflake's internal storage format, including compressed micro-partitions.

**Step 9 — Transaction commit:** Successfully loaded data becomes visible when the transaction commits.

**Step 10 — Metadata update:** Snowflake maintains file-level load information to support subsequent ingestion and monitoring.

### 5.3 Example: Loading CSV files

Create a target table:

```sql
CREATE TABLE orders_csv (
    order_id NUMBER,
    customer_id NUMBER,
    order_date DATE,
    amount NUMBER(18, 2),
    order_status VARCHAR
);
```

Create a reusable CSV file format:

```sql
CREATE FILE FORMAT orders_csv_format
    TYPE = CSV
    COMPRESSION = AUTO
    FIELD_DELIMITER = ','
    SKIP_HEADER = 1
    FIELD_OPTIONALLY_ENCLOSED_BY = '"'
    NULL_IF = ('NULL', 'null', '')
    EMPTY_FIELD_AS_NULL = TRUE
    ERROR_ON_COLUMN_COUNT_MISMATCH = TRUE
    DATE_FORMAT = 'YYYY-MM-DD';
```

Load the files:

```sql
COPY INTO orders_csv
FROM @orders_stage/csv/
FILE_FORMAT = (
    FORMAT_NAME = 'orders_csv_format'
)
ON_ERROR = 'ABORT_STATEMENT';
```

Example source file:

```csv
order_id,customer_id,order_date,amount,order_status
1001,501,2026-12-12,1500.50,COMPLETED
1002,502,2026-12-12,2500.00,PENDING
1003,503,2026-12-12,999.99,COMPLETED
```

The records are parsed, converted into the destination types and inserted into the target table.

### 5.4 Example: Loading Parquet files

Parquet is generally my preferred format for large-scale structured ingestion from Spark because it provides compression, embedded schema information and typed columns.

```sql
CREATE TABLE raw_orders (
    order_id NUMBER,
    customer_id NUMBER,
    order_date DATE,
    amount NUMBER(18, 2),
    order_status VARCHAR,
    updated_at TIMESTAMP_NTZ,
    source_file VARCHAR,
    source_row_number NUMBER,
    ingested_at TIMESTAMP_LTZ
);
```

Use column-name matching and include ingestion metadata:

```sql
COPY INTO raw_orders
FROM @orders_stage/dt=2026-12-12/batch_id=batch_001/
FILE_FORMAT = (
    FORMAT_NAME = 'orders_parquet_format'
)
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
INCLUDE_METADATA = (
    source_file = METADATA$FILENAME,
    source_row_number = METADATA$FILE_ROW_NUMBER,
    ingested_at = METADATA$START_SCAN_TIME
)
ON_ERROR = 'ABORT_STATEMENT'
FORCE = FALSE
PURGE = FALSE;
```

`MATCH_BY_COLUMN_NAME` maps the incoming Parquet fields to the Snowflake columns by name rather than requiring the same column order.

The metadata columns help debugging, lineage and replay; START_SCAN_TIME records scan start, not business event time or an exact commit timestamp. Column-name matching can ignore extra file fields and populate missing nullable target fields with NULL. Inspect contracts before loading: command success does not prove every intended business field was mapped. See [COPY options](https://docs.snowflake.com/en/sql-reference/sql/copy-into-table).

### 5.5 Performing transformations during COPY INTO

Snowflake also supports basic transformations while loading data.

```sql
COPY INTO raw_orders (
    order_id,
    customer_id,
    order_date,
    amount,
    order_status,
    updated_at,
    source_file,
    source_row_number,
    ingested_at
)
FROM (
    SELECT
        $1:order_id::NUMBER,
        $1:customer_id::NUMBER,
        $1:order_date::DATE,
        $1:amount::NUMBER(18,2),
        UPPER($1:order_status::VARCHAR),
        $1:updated_at::TIMESTAMP_NTZ,
        METADATA$FILENAME,
        METADATA$FILE_ROW_NUMBER,
        METADATA$START_SCAN_TIME
    FROM @orders_stage/dt=2026-12-12/
)
FILE_FORMAT = (
    FORMAT_NAME = 'orders_parquet_format'
)
ON_ERROR = 'ABORT_STATEMENT';
```

This supports operations such as column selection, reordering, type conversion, string normalization and metadata enrichment.

However, complex joins, business transformations, aggregations and deduplication should generally happen after ingestion using SQL, dbt, Spark or other transformation frameworks.

`MATCH_BY_COLUMN_NAME` cannot be combined with a transformation `SELECT` inside the same COPY statement.

### 5.6 Important COPY INTO parameters

| Parameter              | Purpose                                                     |
| ---------------------- | ----------------------------------------------------------- |
| `FILES`                | Select specific staged files                                |
| `PATTERN`              | Select files using a regular expression                     |
| `FILE_FORMAT`          | Define file parsing configuration                           |
| `ON_ERROR`             | Determine how loading errors are handled                    |
| `FORCE`                | Reload files regardless of their previous loading status    |
| `PURGE`                | Attempt to remove successfully loaded source files          |
| `VALIDATION_MODE`      | Check files for errors without inserting records            |
| `MATCH_BY_COLUMN_NAME` | Map file fields to table columns                            |
| `INCLUDE_METADATA`     | Populate target columns with file metadata                  |
| `SIZE_LIMIT`           | Limit approximately how much input data a COPY processes    |
| `RETURN_FAILED_ONLY`   | Return only failed files in the output                      |
| `LOAD_UNCERTAIN_FILES` | Allow loading files whose historical load status is unknown |

### 5.7 COPY INTO vs INSERT

| Feature                    | COPY INTO                     | INSERT                                       |
| -------------------------- | ----------------------------- | -------------------------------------------- |
| Primary purpose            | Bulk file ingestion           | Insert rows or query results                 |
| Input                      | Staged files                  | Values or SQL queries                        |
| File-level parallelism     | Native                        | Depends on implementation                    |
| File load tracking         | Available                     | Not automatically provided                   |
| File parsing               | Native                        | Not the primary purpose                      |
| Error handling             | File and row loading policies | SQL error handling                           |
| Large-scale file ingestion | Preferred                     | Generally inefficient for row-by-row loading |

For hundreds of gigabytes of batch data, I would avoid row-by-row JDBC inserts and use staged files with bulk loading.

## 6. How do file sizes affect parallel ingestion?

File sizing is one of the most important factors affecting Snowflake ingestion performance.

Snowflake can process multiple files concurrently using virtual warehouse resources. However, the degree of file-level parallelism depends on the number of eligible input files and available compute capacity.

Snowflake recommends roughly **100–250 MB or larger compressed files** as a starting point, and discourages extremely large files such as 100 GB. This is guidance to benchmark, not an enforced upper limit or a promise that every larger file is inefficient. See [file preparation](https://docs.snowflake.com/en/user-guide/data-load-considerations-prepare).

### 6.1 Problem with very large files

Suppose we need to load 100 GB of compressed data.

The source system produces:

```text
orders_001.csv.gz = 100 GB
```

[data-warehouse-diagram:sf-batch-files]

For 100 GB compressed input, one 100 GB compressed CSV file provides little file-level parallelism, while 500 files of 200 MB provide more independent work. This is a conceptual model for formats with limited within-file scanning, not a Snowflake worker-allocation benchmark.

Problems with extremely large files include poor file-level parallelism, uneven compute utilization, longer individual processing times, expensive retries and a larger failure impact when a file is rejected.

Some formats support parallel processing within a file. For example, Snowflake supports parallel scanning of qualifying large, uncompressed CSV files under specific file-format and error-handling settings. Therefore, one file does not universally mean one worker.

### 6.2 Problem with very small files

Suppose the same 100 GB is divided into 100,000 files of 1 MB each.

Although there are enough files for parallelism, Snowflake must perform substantially more file discovery, opening, metadata tracking, scheduling and storage requests.

This results in increased overhead relative to the amount of useful data being processed.

This is similar to the small-file problem encountered in Spark, Hive and Apache Iceberg, although Snowflake manages its own destination storage layout.

### 6.3 Worked file sizing comparison

[data-warehouse-diagram:sf-batch-file-sizing]

For a 500 GB compressed batch using decimal units:

| Compressed file target | Estimated files |
| --- | --- |
| 10 MB | 50,000 |
| 100 MB | 5,000 |
| 200 MB | 2,500 |
| 250 MB | 2,000 |
| 500 MB | 1,000 |
| 1,000 MB | 500 |

These are volume/file-size estimates. The 200 MB example is a reasonable benchmark starting point; actual parallelism depends on the format, warehouse and eligible files.

### 6.4 How would you control file sizes using Spark?

Suppose a Spark application generates approximately 500 GB of compressed Parquet data, and the desired average file size is 200 MB.

**Estimated files = 500 GB × 1,000 MB/GB / 200 MB = 2,500.**

PySpark example:

```python
target_partitions = 2500

(
    orders_df
    .repartition(target_partitions)
    .write
    .mode("errorifexists")
    .option("compression", "snappy")
    .parquet(
        "s3://company-data-lake/orders/"
        "dt=2026-12-12/batch_id=batch_001/"
    )
)
```

However, calling `repartition(2500)` does not guarantee that every output file will be exactly 200 MB.

Actual file sizes depend on record sizes, compression ratios, partition skew, data cardinality and Spark execution behavior.

In production, I would inspect the generated file sizes and dynamically adjust future partition counts using historical compression and output-size measurements.

Also, `repartition()` introduces a shuffle. If the existing partitions are reasonably balanced and the objective is only to reduce their number, `coalesce()` may be more efficient.

### 6.5 How would you select the warehouse size?

Snowflake recommends separating ingestion compute from query-serving compute. Increasing warehouse size does not necessarily improve loading performance when there are too few files to process concurrently.

Create a dedicated warehouse:

```sql
CREATE WAREHOUSE ingestion_wh
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

Benchmark different warehouse sizes.

The following results are hypothetical, demonstrating how I would evaluate cost and performance.

### Loading a 500 GB batch

[data-warehouse-diagram:sf-batch-warehouse]

Hypothetical standard Gen1, single-cluster rates and runtimes follow. They exclude resume minimums, idle time and other charges; AUTO_SUSPEND = 60 can add billable idle time beyond the execution duration.

| Warehouse | Credits/hour | Duration | Estimated credits |
| --------- | ------------ | -------- | ----------------- |
| Small     | 2            | 40 min   | 1.33              |
| Medium    | 4            | 20 min   | 1.33              |
| Large     | 8            | 12 min   | 1.60              |
| X-Large   | 16           | 10 min   | 2.67              |

If the ingestion SLA is 25 minutes, Medium is the most cost-efficient qualifying option in this illustrative benchmark.

If the SLA is 15 minutes, Large becomes the more appropriate choice.

**Key principle:** Optimize for credits consumed per successfully ingested GB while meeting the required SLA, rather than selecting the largest warehouse.

## 7. How does Snowflake track previously loaded files?

Snowflake automatically maintains file-level load metadata for target tables when data is ingested through `COPY INTO`.

This enables Snowflake to avoid reloading files it recognizes as previously loaded.

### 7.1 What information does Snowflake maintain?

Snowflake's internal load metadata includes file identity and attributes, parsing information, load timestamps and error information.

Conceptually, it may look like this:

| File               | Size   | Rows parsed | Status |
| ------------------ | ------ | ----------- | ------ |
| orders_001.parquet | 200 MB | 1,000,000   | Loaded |
| orders_002.parquet | 195 MB | 980,000     | Loaded |
| orders_003.parquet | 210 MB | 1,050,000   | Loaded |
| orders_004.parquet | 190 MB | —           | Failed |

The actual internal metadata also includes attributes such as the file's ETag and previous loading information.

### 7.2 Example: Incremental file loading

Suppose the stage initially contains three files.

```text
@orders_stage/
    orders_001.parquet
    orders_002.parquet
    orders_003.parquet
```

Execute:

```sql
COPY INTO raw_orders
FROM @orders_stage
FILE_FORMAT = (
    FORMAT_NAME = 'orders_parquet_format'
)
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE;
```

All three eligible files are loaded.

Later, two additional files arrive.

[data-warehouse-diagram:sf-batch-file-tracking]

When the same COPY command runs again, previously loaded, unchanged files are skipped and the new eligible files are ingested.

This is particularly useful when an orchestration job fails after Snowflake has successfully committed the load but before Airflow receives the confirmation.

### 7.3 Is file tracking associated with the stage or target table?

It is associated with the target table.

For example:

```sql
COPY INTO orders_table_a
FROM @orders_stage
FILE_FORMAT = (FORMAT_NAME = 'orders_parquet_format')
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE;

COPY INTO orders_table_b
FROM @orders_stage
FILE_FORMAT = (FORMAT_NAME = 'orders_parquet_format')
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE;
```

The same file can be loaded into both tables because each table maintains its own loading state.

A file loaded into orders_table_a is not automatically considered loaded into orders_table_b. Both target tables in this example must already exist with compatible schemas.

[data-warehouse-diagram:sf-batch-file-scope]

### 7.4 What happens when FORCE = TRUE?

```sql
COPY INTO raw_orders
FROM @orders_stage
FILE_FORMAT = (
    FORMAT_NAME = 'orders_parquet_format'
)
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
FORCE = TRUE;
```

`FORCE = TRUE` instructs Snowflake to bypass its normal duplicate-file protection.

Previously loaded files can be loaded again, potentially producing duplicate records.

Use cases include intentional historical replay, rebuilding tables, recovering missing records and reprocessing corrected datasets.

However, I would avoid executing a forced reload directly against a production append-only table. Instead, I would load the files into a separate replay table, reconcile the records and merge them into the destination.

### 7.5 What is the 64-day load metadata limitation?

Snowflake's internal metadata used for bulk-load deduplication has a 64-day expiration period.

This does not mean every file older than 64 days is automatically reloaded.

Snowflake also considers when the file was last modified, when it was previously loaded and when the initial data was loaded into the table.

When Snowflake cannot confidently determine whether an older file has already been loaded, it skips that uncertain file by default to reduce the risk of duplicate ingestion.

```sql
COPY INTO raw_orders
FROM @orders_stage/historical/
FILE_FORMAT = (
    FORMAT_NAME = 'orders_parquet_format'
)
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
LOAD_UNCERTAIN_FILES = TRUE;
```

Comparison:

| Configuration                 | Behavior                                                |
| ----------------------------- | ------------------------------------------------------- |
| Default                       | Load eligible new files and skip uncertain older files  |
| `LOAD_UNCERTAIN_FILES = TRUE` | Also attempt to load files whose load status is unknown |
| `FORCE = TRUE`                | Ignore previous file-loading status                     |

For historical backfills, an independent ingestion ledger is particularly important. A 64-day threshold is not a permanent exactly-once guarantee, and unknown historical status is normally skipped rather than automatically reloaded. See [bulk-load metadata rules](https://docs.snowflake.com/en/user-guide/data-load-considerations-load).

### 7.6 Does COPY INTO guarantee exactly-once processing?

Not at the end-to-end business-record level.

Snowflake provides file-level duplicate protection within the limits of its load metadata. However, business-record duplication can still occur.

Consider these two files:

**orders_001.csv**

```csv
order_id,amount
1001,500
1002,700
```

**orders_002.csv**

```csv
order_id,amount
1001,500
1003,900
```

Snowflake sees two different files and can load both.

The resulting table contains:

| Order ID | Amount |
| -------- | ------ |
| 1001     | 500    |
| 1002     | 700    |
| 1001     | 500    |
| 1003     | 900    |

Order `1001` is duplicated even though neither file was loaded twice.

Other scenarios that can undermine end-to-end idempotency include:

- Re-exporting identical records with different filenames.
- Overwriting an existing staged file.
- Executing a forced reload.
- Truncating or recreating the target table.
- Extracting overlapping incremental time windows.
- Loading historical data beyond the metadata-retention period.
- Receiving duplicate business events from the source system.

Therefore, **file-level idempotency and record-level idempotency are different responsibilities.** A source checksum must be recorded under an explicit contract; an S3 multipart/encrypted-object ETag is not universally a content MD5.

[data-warehouse-diagram:sf-batch-duplicates]

## 8. How would you handle loading errors?

Error handling must distinguish infrastructure failures, file-format errors, invalid records, schema changes and business-rule violations.

A pipeline should never silently discard data simply because the COPY statement completed successfully.

### 8.1 Common ingestion errors

| Error category      | Example                                          |
| ------------------- | ------------------------------------------------ |
| Authentication      | Snowflake cannot assume the AWS IAM role         |
| Authorization       | Missing S3 or KMS permissions                    |
| File corruption     | Damaged Parquet file                             |
| Schema mismatch     | Unexpected additional columns                    |
| Type conversion     | `ABC` provided for a numeric field               |
| Date parsing        | Incorrect date format                            |
| Null constraint     | Missing mandatory value                          |
| String length       | Value exceeds target column length               |
| File parsing        | Incorrect CSV delimiter or quoting               |
| Business validation | Negative transaction amount where prohibited     |
| Data completeness   | Missing expected files                           |
| Infrastructure      | Warehouse, connectivity or orchestration failure |

### 8.2 Understanding ON_ERROR

The `ON_ERROR` option determines how Snowflake responds to errors encountered during file ingestion.

| Option            | Behavior                                                   |
| ----------------- | ---------------------------------------------------------- |
| `ABORT_STATEMENT` | Stop the COPY operation when a data error is encountered   |
| `CONTINUE`        | Load valid records and reject erroneous records            |
| `SKIP_FILE`       | Skip an entire file containing an error                    |
| `SKIP_FILE_10`    | Skip a file if at least 10 erroneous rows are found        |
| `'SKIP_FILE_5%'`  | Skip a file if the percentage of erroneous rows exceeds 5% |

The default for standard bulk `COPY INTO` loading is `ABORT_STATEMENT`.

### 8.3 Example: ABORT_STATEMENT

The next three loading examples explicitly map the three CSV fields to order_id, customer_id and amount in orders_csv. Its other nullable columns are not provided. Keep these demonstrations separate from the earlier five-column CSV load.

Suppose the CSV contains:

```csv
order_id,customer_id,amount
1001,501,1500
1002,502,INVALID
1003,503,2500
```

The target table expects `amount` to be numeric.

```sql
COPY INTO orders_csv (order_id, customer_id, amount)
FROM @orders_stage/example/
FILE_FORMAT = (
    TYPE = CSV
    SKIP_HEADER = 1
)
ON_ERROR = 'ABORT_STATEMENT';
```

The COPY statement fails because `INVALID` cannot be converted to a numeric value.

The failed statement does not commit partial successful inserts.

**Best use cases:** Financial transactions, regulatory reporting, accounting systems and datasets requiring strict batch consistency.

### 8.4 Example: CONTINUE

```sql
COPY INTO orders_csv (order_id, customer_id, amount)
FROM @orders_stage/example/
FILE_FORMAT = (
    TYPE = CSV
    SKIP_HEADER = 1
)
ON_ERROR = 'CONTINUE';
```

Snowflake loads the valid rows and rejects the invalid row.

[data-warehouse-diagram:sf-batch-continue]

Three records parsed: orders 1001/1003 are accepted and order 1002 is rejected for an invalid numeric amount. Loaded = two; rejected = one.

The COPY statement may complete successfully even though some records were rejected.

This means Airflow task success alone is not sufficient to prove that the entire dataset was successfully ingested.

### 8.5 Example: SKIP_FILE

```sql
COPY INTO orders_csv (order_id, customer_id, amount)
FROM @orders_stage/example/
FILE_FORMAT = (
    TYPE = CSV
    SKIP_HEADER = 1
)
ON_ERROR = 'SKIP_FILE';
```

If a file contains an erroneous record, the entire file is skipped. Other valid files can still be ingested.

Suppose a batch contains three files:

| File      | Total records | Invalid records | Loaded records |
| --------- | ------------- | --------------- | -------------- |
| File A    | 1,000         | 0               | 1,000          |
| File B    | 1,000         | 1               | 0              |
| File C    | 1,000         | 0               | 1,000          |
| **Total** | **3,000**     | **1**           | **2,000**      |

Although only one record is invalid, 1,000 records are omitted.

This approach is appropriate when every source file represents an indivisible logical unit, such as a settlement report.

It can also be less efficient because Snowflake must buffer the file to determine whether it should be skipped.

### 8.6 Comparing error policies

[data-warehouse-diagram:sf-batch-error-policies]

For three files with 1,000 rows each and one invalid row in file B:

| Policy | Rows committed | Rows not committed | Recovery responsibility |
| --- | --- | --- | --- |
| ABORT_STATEMENT | 0 | 3,000 | Correct and retry the failed statement |
| CONTINUE | 2,999 | 1 | Preserve and recover the rejected row |
| SKIP_FILE | 2,000 | 1,000 | Recover all rows in the skipped file |

A skipped file’s valid rows are uncommitted, not individually erroneous. Record errors, skipped rows/files and batch completeness separately.

### 8.7 Validate files before loading

Snowflake supports `VALIDATION_MODE` to detect supported parsing and conversion errors without loading records.

```sql
COPY INTO orders_csv
FROM @orders_stage/csv/
FILE_FORMAT = (
    FORMAT_NAME = 'orders_csv_format'
)
VALIDATION_MODE = 'RETURN_ERRORS';
```

Other supported validation options include:

```text
VALIDATION_MODE = 'RETURN_ALL_ERRORS'
```

```text
VALIDATION_MODE = 'RETURN_10_ROWS'
```

Validation is particularly useful when onboarding a new data source, investigating malformed files or implementing a strict file-level data contract.

However, it adds processing overhead because validation and the subsequent load may read the same files separately.

Important limitations include that validation mode does not support transformation-based COPY statements or the `MATCH_BY_COLUMN_NAME` option. It is also not a replacement for business-rule validation.

### 8.8 Investigating errors after loading using VALIDATE

After a supported COPY operation:

```sql
SELECT *
FROM TABLE(
    VALIDATE(
        orders_csv,
        JOB_ID => '_last'
    )
);
```

Prefer the specific COPY query ID recorded immediately from the load response. JOB_ID => '_last' depends on session history; intervening commands can make an implicit last-operation reference unsuitable for reliable orchestration.

```sql
SELECT *
FROM TABLE(
    VALIDATE(
        orders_csv,
        JOB_ID => '<copy_query_id>'
    )
);
```

Results can include error messages, filenames, line numbers, column information and rejected records.

`VALIDATE` has limitations: it does not return errors for an aborted default COPY operation and does not support COPY statements that transform data.

### 8.9 Native error tables

Snowflake also supports error logging for tables to retain rejected records from supported CSV, JSON and Parquet ingestion operations.

```sql
ALTER TABLE orders_csv
SET ERROR_LOGGING = TRUE;
```

Load with:

```sql
COPY INTO orders_csv
FROM @orders_stage/csv/
FILE_FORMAT = (
    FORMAT_NAME = 'orders_csv_format'
)
ON_ERROR = 'CONTINUE';
```

Inspect recorded errors:

```sql
SELECT *
FROM ERROR_TABLE(orders_csv);
```

This is useful for inspecting rejected records and correcting them for reprocessing. Error logging behavior depends on the COPY configuration; `ABORT_STATEMENT`, for example, does not populate the error table for the aborted load.

Protect error payloads with appropriate access and retention. Enabling ERROR_LOGGING also changes supported INSERT/UPDATE/MERGE error behavior: statements can write valid rows and log rejects rather than fail. Pipelines must inspect errors instead of relying only on exceptions; OPT_OUT_ERROR_LOGGING controls supported session behavior. Turning logging off drops its error table/evidence, so preserve required rejects first. See [error-logging behavior](https://docs.snowflake.com/en/user-guide/data-engineering/error-logging) and [querying load errors](https://docs.snowflake.com/en/user-guide/data-load-error-tables-query).

### 8.10 Implementing a quarantine layer

Not every invalid record will produce a COPY error.

For example:

```text
order_id = 1001
amount   = -500000
status   = UNKNOWN
```

These fields may be perfectly valid from a data-type perspective but invalid according to business rules.

A robust pipeline separates technical loading errors from business validation errors.

[data-warehouse-diagram:sf-batch-quarantine]

Create a quarantine table:

```sql
CREATE TABLE orders_quarantine (
    batch_id VARCHAR,
    source_file VARCHAR,
    source_row_number NUMBER,
    order_id NUMBER,
    raw_record VARIANT,
    error_reason VARCHAR,
    rejected_at TIMESTAMP_LTZ,
    resolution_status VARCHAR DEFAULT 'OPEN'
);
```

Insert records that violate business rules:

```sql
INSERT INTO orders_quarantine (
    batch_id,
    source_file,
    source_row_number,
    order_id,
    raw_record,
    error_reason,
    rejected_at
)
SELECT
    'batch_001',
    source_file,
    source_row_number,
    order_id,
    OBJECT_CONSTRUCT_KEEP_NULL(*),
    CASE
        WHEN order_id IS NULL
            THEN 'MISSING_ORDER_ID'
        WHEN amount IS NULL
            THEN 'MISSING_AMOUNT'
        WHEN amount < 0
            THEN 'NEGATIVE_AMOUNT'
        WHEN order_status IS NULL
            THEN 'MISSING_STATUS'
        WHEN order_status NOT IN (
            'COMPLETED',
            'PENDING',
            'CANCELLED'
        )
            THEN 'INVALID_STATUS'
    END,
    CURRENT_TIMESTAMP()
FROM raw_orders
WHERE source_file LIKE '%batch_id=batch_001/%'
AND (
    order_id IS NULL
    OR amount IS NULL
    OR amount < 0
    OR order_status IS NULL
    OR order_status NOT IN (
        'COMPLETED',
        'PENDING',
        'CANCELLED'
    )
);
```

In production, I would make the quarantine write idempotent as well, using a deterministic rejection identifier or an appropriate `MERGE` rather than appending the same rejected record on every retry.

## 9. How would you implement an idempotent batch ingestion framework?

For a production pipeline, I would not rely exclusively on Snowflake's internal file metadata.

I would implement three levels of idempotency.

[data-warehouse-diagram:sf-batch-idempotency]

| Level        | Implementation                                        |
| ------------ | ----------------------------------------------------- |
| Batch level  | Unique batch ID and persistent execution ledger       |
| File level   | Snowflake load metadata and independent file manifest |
| Record level | Business-key deduplication and deterministic MERGE    |

### 9.1 Organize files using batch-specific paths

```text
s3://company-data-lake/
├── orders/
│   ├── dt=2026-12-11/
│   │   └── batch_id=batch_001/
│   │       ├── part-00001.parquet
│   │       ├── part-00002.parquet
│   │       └── part-00003.parquet
│   └── dt=2026-12-12/
│       └── batch_id=batch_002/
│           ├── part-00001.parquet
│           ├── part-00002.parquet
│           └── part-00003.parquet
├── manifests/
├── quarantine/
└── archive/
```

Using specific prefixes avoids scanning the entire historical staging location during every COPY operation.

```sql
COPY INTO raw_orders
FROM @orders_stage/dt=2026-12-12/batch_id=batch_002/
FILE_FORMAT = (
    FORMAT_NAME = 'orders_parquet_format'
)
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
ON_ERROR = 'ABORT_STATEMENT';
```

A manifest or completion marker should be published only after all expected source files are successfully written. Keep manifest and marker files outside the data-file selection.

### 9.2 Create a batch control table

```sql
CREATE TABLE ingestion_batch_control (
    batch_id VARCHAR,
    source_system VARCHAR,
    target_table VARCHAR,
    stage_path VARCHAR,
    watermark_start TIMESTAMP_NTZ,
    watermark_end TIMESTAMP_NTZ,
    expected_files NUMBER,
    loaded_files NUMBER,
    expected_rows NUMBER,
    loaded_rows NUMBER,
    rejected_rows NUMBER,
    batch_status VARCHAR,
    copy_query_id VARCHAR,
    retry_count NUMBER DEFAULT 0,
    started_at TIMESTAMP_LTZ,
    completed_at TIMESTAMP_LTZ,
    error_message VARCHAR
);
```

Example audit records:

| Batch ID | Expected rows | Loaded rows | Rejected | Status  |
| -------- | ------------- | ----------- | -------- | ------- |
| B001     | 1,000,000     | 1,000,000   | 0        | SUCCESS |
| B002     | 1,200,000     | 0           | —        | FAILED  |
| B003     | 900,000       | 899,950     | 50       | PARTIAL |
| B004     | 1,500,000     | 1,500,000   | 0        | SUCCESS |

A separate file-level ledger can maintain the source path, checksum, batch identifier, row count, object version, loading status and target table.

Do not rely on a standard Snowflake table's declared primary key alone to enforce uniqueness. Most primary and unique constraints on standard Snowflake tables are informational. Use controlled orchestration and idempotent writes.

### 9.3 Define the batch lifecycle

[data-warehouse-diagram:sf-batch-lifecycle]

Recovery resumes from the last confirmed durable checkpoint. Record batch attempt IDs and confirmed COPY query IDs; a lost response requires status reconciliation before launching concurrent duplicate work. Standard table constraints do not provide a unique batch claim. Serialize a source/target’s conflicting runs or use an explicitly designed coordinator/claim mechanism.

A failed extraction should not be marked as loaded. A completed COPY should not automatically be marked as a successful business batch until data quality checks and reconciliation have completed.

### 9.4 Record-level deduplication

Create a target table:

```sql
CREATE TABLE clean_orders (
    order_id NUMBER,
    customer_id NUMBER,
    order_date DATE,
    amount NUMBER(18, 2),
    order_status VARCHAR,
    updated_at TIMESTAMP_NTZ,
    last_ingested_at TIMESTAMP_LTZ
);
```

Use ROW_NUMBER to inspect the latest candidate per order. This diagnostic query does not perform business validation. Production logic must resolve the newest source version first, then classify it; filtering invalid versions first can silently publish an older value as current state. Equal authoritative versions with conflicting payloads need rejection/conflict resolution, not an arbitrary ingestion/file-name winner.

```sql
SELECT *
FROM raw_orders
WHERE source_file LIKE '%batch_id=batch_002/%'
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY order_id
    ORDER BY
        updated_at DESC NULLS LAST,
        ingested_at DESC,
        source_file DESC,
        source_row_number DESC
) = 1;
```

For a CDC pipeline, a source transaction sequence such as an LSN or SCN is preferable to ingestion time when establishing the authoritative event order.

### 9.5 Perform an idempotent MERGE

[data-warehouse-diagram:sf-batch-merge]

This simplified timestamp-based example assumes one target row per complete key, non-null authoritative updated_at values, coordinated writers and no conflicting same-key/same-timestamp payloads. File/row tie-breakers may select between equivalent repeated deliveries; they do not establish business order. Use a source sequence and full tenant/source key when those assumptions do not hold. The source selects the latest candidate before applying business filters. Preserve rejected newest candidates in quarantine and block or explicitly reconcile publication; a filtered MERGE alone is not a complete recovery policy.

```sql
MERGE INTO clean_orders AS target
USING (
    SELECT
        order_id, customer_id, order_date, amount,
        order_status, updated_at, ingested_at
    FROM (
        SELECT *
        FROM raw_orders
        WHERE source_file LIKE '%batch_id=batch_002/%'
        QUALIFY ROW_NUMBER() OVER (
            PARTITION BY order_id
            ORDER BY updated_at DESC NULLS LAST,
                     ingested_at DESC NULLS LAST,
                     source_file DESC,
                     source_row_number DESC
        ) = 1
    ) AS latest
    WHERE order_id IS NOT NULL
      AND updated_at IS NOT NULL
      AND amount >= 0
      AND order_status IN ('COMPLETED', 'PENDING', 'CANCELLED')
) AS source
ON target.order_id = source.order_id

WHEN MATCHED
AND source.updated_at > target.updated_at
THEN UPDATE SET
    target.customer_id = source.customer_id,
    target.order_date = source.order_date,
    target.amount = source.amount,
    target.order_status = source.order_status,
    target.updated_at = source.updated_at,
    target.last_ingested_at = source.ingested_at

WHEN NOT MATCHED THEN INSERT (
    order_id,
    customer_id,
    order_date,
    amount,
    order_status,
    updated_at,
    last_ingested_at
)
VALUES (
    source.order_id,
    source.customer_id,
    source.order_date,
    source.amount,
    source.order_status,
    source.updated_at,
    source.ingested_at
);
```

Under those prerequisites, this teaching implementation:

- Inserts new orders.
- Updates existing orders when newer versions arrive.
- Prevents duplicate source matches within the batch.
- Prevents older records from overwriting newer records.
- Supports safe retries.

For CDC, implement delete events, authoritative source sequence comparisons, equal-version conflict checks and tombstones. Keep target effects, rejection/audit evidence and the successful processing watermark consistent in one appropriate Snowflake transaction, or use a durable recoverable publication boundary. Separate Airflow tasks are separate connections/transactions unless explicitly designed otherwise. DDL can implicitly commit, so do not put schema changes inside an assumed atomic DML publication transaction.

## 10. How would you implement incremental extraction?

There are three common batch extraction strategies.

| Strategy        | Description                                   | Suitable workload                        |
| --------------- | --------------------------------------------- | ---------------------------------------- |
| Full load       | Extract the complete source dataset           | Small reference tables                   |
| Watermark-based | Extract records modified within a time window | Large operational tables                 |
| Batch CDC       | Extract accumulated database change events    | High-volume inserts, updates and deletes |

### 10.1 Watermark-based extraction

[data-warehouse-diagram:sf-batch-incremental]

Suppose the previous successful watermark was:

```text
2026-12-12 08:00:00
```

The current batch has a fixed upper boundary:

```text
2026-12-12 09:00:00
```

Extract records using a half-open interval:

```sql
SELECT *
FROM source_orders
WHERE updated_at >= '2026-12-12 08:00:00'
  AND updated_at <  '2026-12-12 09:00:00';
```

The pipeline stores both boundaries in its control table.

If the batch fails, the same extraction window can be recovered or replayed. The successful watermark should advance only after the downstream processing and reconciliation are complete.

### 10.2 Handling late-arriving records

Watermark extraction can miss transactions that become visible late or contain backdated modification timestamps.

One mitigation is an overlapping extraction window.

```text
Previous watermark: 08:00
Current upper bound: 09:00
Lookback interval: 10 minutes

Extraction window: 07:50–09:00
```

This deliberately introduces overlapping records, which are handled using business-key deduplication and `MERGE`.

A ten-minute overlap only covers the lateness that fits that policy; arbitrary backdating, long transactions and delayed visibility can still fall outside it. Retain fixed source boundaries, source snapshot/consistency guarantees and reconciliation/replay paths. Log-based CDC with authoritative offsets is preferable when stronger capture guarantees are required.

### 10.3 Handling deleted source records

Timestamp-based extraction cannot reliably detect hard-deleted records unless the source provides deletion markers, audit tables or another change-tracking mechanism.

For hard deletes, I would use database CDC events or a controlled snapshot comparison strategy.

## 11. How would you orchestrate the pipeline using Apache Airflow?

An enterprise Airflow DAG should manage extraction, file preparation, Snowflake loading, validation, recovery and batch auditing.

### 11.1 Illustrative Airflow implementation

[data-warehouse-diagram:sf-batch-orchestration]

```python
from datetime import timedelta

from airflow import DAG
from airflow.providers.common.sql.operators.sql import SQLExecuteQueryOperator
from pendulum import datetime

with DAG(
    dag_id="snowflake_orders_batch_ingestion",
    start_date=datetime(2026, 1, 1, tz="UTC"),
    schedule="0 * * * *",
    catchup=False,
    max_active_runs=1,
    default_args={
        "retries": 2,
        "retry_delay": timedelta(minutes=5),
    },
) as dag:
    load_orders = SQLExecuteQueryOperator(
        task_id="load_orders",
        conn_id="snowflake_ingestion",
        autocommit=True,
        sql="""
            COPY INTO raw_orders
            FROM @orders_stage/dt={{ data_interval_start.strftime('%Y-%m-%d') }}/batch_id={{ data_interval_start.strftime('%Y%m%dT%H%M%S') }}/
            FILE_FORMAT = (FORMAT_NAME = 'orders_parquet_format')
            MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
            INCLUDE_METADATA = (
                source_file = METADATA$FILENAME,
                source_row_number = METADATA$FILE_ROW_NUMBER,
                ingested_at = METADATA$START_SCAN_TIME
            )
            ON_ERROR = 'ABORT_STATEMENT'
            FORCE = FALSE
            PURGE = FALSE;
        """,
    )
```

This is a complete load-task fragment repaired from the truncated example, not the complete pipeline. Its connection must select the intended database/schema, runtime role and ingestion warehouse. Install compatible Airflow/common-SQL/Snowflake providers; use the supported DAG import for that version. The upstream extractor must publish the exact interval-derived prefix and approved manifest before this task becomes runnable. The snippet does not implement extraction, manifest checks, validation, MERGE, publication or watermark updates. See [SQLExecuteQueryOperator](https://airflow.apache.org/docs/apache-airflow-providers-common-sql/stable/operators.html).

max_active_runs=1 serializes this DAG’s runs, not other DAGs/manual writers. catchup=False does not backfill historical intervals automatically. Separate retried tasks need durable batch identity and recovery checks.

The validation SQL must explicitly fail the task when acceptance criteria are violated; simply returning a count from a SQL query does not necessarily cause an Airflow task to fail.

### 11.2 Retry strategy

| Failure                           | Recovery action                                         |
| --------------------------------- | ------------------------------------------------------- |
| Temporary connection failure      | Retry with exponential backoff                          |
| Warehouse provisioning delay      | Retry within the SLA                                    |
| IAM permission failure            | Alert and correct permissions                           |
| Invalid file format               | Quarantine or correct the file                          |
| COPY committed but Airflow failed | Check batch state and load history, then safely retry   |
| Partial file load                 | Recover rejected rows without duplicating accepted rows |
| MERGE failure                     | Retry the idempotent MERGE                              |
| Data-quality failure              | Block curated publication                               |
| Watermark update failure          | Reconcile processing state before advancing             |

Transient infrastructure errors can be retried automatically. Deterministic data-quality and schema failures should generally not be retried repeatedly without corrective action.

## 12. How would you monitor the Snowflake ingestion pipeline?

Snowflake provides multiple views and functions for monitoring loading operations.

### 12.1 Information Schema LOAD_HISTORY

```sql
SELECT
    file_name,
    table_name,
    last_load_time,
    status,
    row_count,
    row_parsed,
    error_count,
    first_error_message
FROM information_schema.load_history
WHERE table_name = 'RAW_ORDERS'
ORDER BY last_load_time DESC;
```

This provides recent bulk COPY history in the selected database/privilege context. Table-name-only filters can combine identically named objects in different schemas; resolve the exact target/query/file identities for reconciliation. Capture immediate COPY results and query IDs rather than treating a delayed historical view as the success gate.

### 12.2 COPY_HISTORY table function

```sql
SELECT
    file_name,
    status,
    row_count,
    row_parsed,
    error_count,
    first_error_message,
    last_load_time
FROM TABLE(
    information_schema.copy_history(
        TABLE_NAME => 'RAW_ORDERS',
        START_TIME => DATEADD(
            'day',
            -7,
            CURRENT_TIMESTAMP()
        )
    )
)
ORDER BY last_load_time DESC;
```

This can be used to investigate recent file loading operations, including Snowpipe activity.

### 12.3 Account Usage COPY_HISTORY

```sql
SELECT
    table_catalog_name,
    table_schema_name,
    table_name,
    file_name,
    last_load_time,
    status,
    row_count,
    row_parsed,
    error_count
FROM snowflake.account_usage.copy_history
WHERE last_load_time >= DATEADD(
    'day',
    -30,
    CURRENT_TIMESTAMP()
)
AND table_catalog_name = 'ANALYTICS'
AND table_schema_name = 'RAW'
AND table_name = 'RAW_ORDERS'
ORDER BY last_load_time DESC;
```

### 12.4 Understanding retention periods

| Mechanism                           | Retention    | Purpose                                        |
| ----------------------------------- | ------------ | ---------------------------------------------- |
| Internal load metadata              | 64 days      | Duplicate-file protection                      |
| Information Schema `LOAD_HISTORY`   | 14 days      | Recent bulk-load monitoring                    |
| Information Schema `COPY_HISTORY()` | 14 days      | Recent COPY and Snowpipe monitoring            |
| Account Usage `LOAD_HISTORY`        | 365 days     | Historical bulk-load monitoring                |
| Account Usage `COPY_HISTORY`        | 365 days     | Historical ingestion monitoring                |
| Custom audit tables                 | Configurable | Business reconciliation and long-term tracking |

Do not confuse the 365-day historical monitoring views with the 64-day internal duplicate-file protection period. They serve different purposes. Account Usage views can also have reporting latency, making them less suitable for immediate task-level reconciliation.

Aborted COPY statements may not appear in load-history views because no files were committed. Investigate those failures through Query History and orchestration logs.

### 12.5 Production ingestion monitoring dashboard

The following is an example of the metrics I would expose through Snowsight, Grafana, Splunk or another enterprise monitoring platform.

### Batch ingestion overview

[data-warehouse-diagram:sf-batch-monitoring]

Illustrative batch: 500 GB, 22-minute duration against a 30-minute SLA, 2,500/2,500 files processed, 99.98 million rows loaded and 20,000 rejected. Assuming 100 million parsed rows, the rejection rate is **0.02%**. File-processing success does not prove zero row rejects. The runtime SLA is met, but data-quality review/reconciliation is still required before final publication.

### 12.6 Important production alerts

| Metric                       | Example alert threshold           |
| ---------------------------- | --------------------------------- |
| Batch duration               | Greater than 30 minutes           |
| Missing files                | Any expected file missing         |
| Rejection rate               | Greater than 0.1%                 |
| Critical-table rejected rows | Greater than zero                 |
| Batch failure                | Immediate alert                   |
| Data freshness               | More than 60 minutes behind       |
| Row reconciliation           | Unexplained count mismatch        |
| Duplicate business keys      | Unexpected duplicates             |
| Warehouse consumption        | More than 30% above baseline      |
| Schema change                | Unexpected or incompatible schema |
| Retry count                  | More than two retries             |

Thresholds should be customized according to source criticality, ingestion frequency and business SLAs.

## 13. How would you handle schema evolution?

Source schemas can evolve over time.

For example:

```text
Old schema:
order_id, customer_id, amount

New schema:
order_id, customer_id, amount, currency
```

Possible approaches include governed target DDL, compatible column-name mapping, eligible native schema evolution or a VARIANT landing layer.

[data-warehouse-diagram:sf-batch-schema]

### 13.1 Automatic schema evolution

```sql
ALTER TABLE raw_orders
SET ENABLE_SCHEMA_EVOLUTION = TRUE;
```

```sql
COPY INTO raw_orders
FROM @orders_stage
FILE_FORMAT = (
    FORMAT_NAME = 'orders_parquet_format'
)
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE;
```

The loading role needs appropriate schema-evolution privileges, such as `EVOLVE SCHEMA` or ownership.

Eligible evolution can add supported columns and relax certain NOT NULL constraints when source fields are missing. Review that relaxation against mandatory-field contracts. It requires the table setting, compatible load options/route and privileges; it does not solve arbitrary type changes, renames or semantic changes. Version approvals and validate consumer behavior. See [schema evolution](https://docs.snowflake.com/en/user-guide/data-load-schema-evolution).

### 13.2 Raw VARIANT ingestion

For highly dynamic JSON sources, I may choose a flexible raw ingestion layer.

```sql
CREATE TABLE raw_events (
    payload VARIANT,
    source_file VARCHAR,
    ingested_at TIMESTAMP_LTZ
);
```

```sql
COPY INTO raw_events
FROM (
    SELECT
        $1,
        METADATA$FILENAME,
        METADATA$START_SCAN_TIME
    FROM @events_stage
)
FILE_FORMAT = (TYPE = JSON)
ON_ERROR = 'ABORT_STATEMENT';
```

Downstream transformations can extract and validate fields independently.

```sql
SELECT
    payload:event_id::VARCHAR AS event_id,
    payload:customer_id::NUMBER AS customer_id,
    payload:amount::NUMBER(18,2) AS amount
FROM raw_events;
```

This decouples logical raw ingestion from source shape changes, but strict casts can still fail and tolerant casts can silently return NULL or round. Classify failures and required paths explicitly; source identity, timestamp and currency/precision contracts remain necessary. Protect sensitive fields in the payload as well as typed columns.

For financial and regulatory datasets, I would prefer explicit schema contracts and controlled schema changes rather than unrestricted automatic evolution.

## 14. Production failure scenarios and solutions

[data-warehouse-diagram:sf-batch-recovery]

### Scenario 1: Snowflake COPY succeeded, but Airflow reported failure

This can happen if Snowflake committed the transaction, but the connection failed before Airflow received the response.

**Solution:** Check the batch ledger, query status and file loading history. Retry the same immutable batch with `FORCE = FALSE`. Previously loaded eligible files should be skipped. Resume validation and downstream merging.

### Scenario 2: A previously loaded file was renamed

```text
orders_001.parquet

Renamed or re-exported as:

orders_001_retry.parquet
```

Snowflake may treat the new path as a different file.

**Solution:** Use deterministic filenames, immutable batch prefixes, content checksums and business-key deduplication.

### Scenario 3: Only 90 of 100 expected files arrived

A COPY statement may successfully load the 90 available files.

Snowflake does not inherently know that the source was expected to deliver 100 files.

**Solution:** Require a source manifest and validate the expected file count, file identities and row totals before declaring batch success.

### Scenario 4: A partially loaded file contains 100 invalid rows

Suppose 10,000 records were parsed and 9,900 were accepted with `ON_ERROR = CONTINUE`.

Blindly force-reloading the corrected entire file can duplicate the 9,900 accepted records.

**Solution:** Recover only rejected records or load the corrected file into an isolated replay table and perform a deduplicated MERGE.

### Scenario 5: A 500 GB batch suddenly takes twice as long

Investigate file count and file-size distribution, compression changes, warehouse size, warehouse queuing, data-type conversion overhead, changes in target-table maintenance activity, network factors, and increased error rates.

Do not automatically resize the warehouse before identifying the bottleneck.

### Scenario 6: A historical batch older than 64 days must be reprocessed

Use the independent ingestion ledger and source manifest to identify the required files.

Load them into an isolated replay table using `LOAD_UNCERTAIN_FILES` or `FORCE` only when appropriate. Reconcile the records, apply the required corrections and merge into production.

### Scenario 7: A file arrives while COPY INTO is already running

Do not assume that every file arriving during execution will be included in the current load.

Use fixed batch-specific prefixes and publish a completion marker before starting ingestion. Files that arrive later should be assigned to a subsequent batch or handled through an explicit recovery process.

### Scenario 8: Downstream transformations fail after raw ingestion

Do not unnecessarily reload the entire source dataset.

Keep the raw batch durable and restart processing from the failed transformation checkpoint. Use idempotent downstream operations to prevent duplication.

## 15. COPY INTO vs Snowpipe vs Snowpipe Streaming

Although this question focuses on batch ingestion, a senior data engineer should also understand when to choose alternative ingestion mechanisms.

| Feature               | COPY INTO                          | Snowpipe                      | Snowpipe Streaming                         |
| --------------------- | ---------------------------------- | ----------------------------- | ------------------------------------------ |
| Ingestion model       | Scheduled bulk loading             | Continuous file ingestion     | Direct streaming ingestion                 |
| Input                 | Staged files                       | Staged files                  | Streaming records                          |
| Compute               | Customer-managed virtual warehouse | Snowflake-managed             | Snowflake-managed ingestion infrastructure |
| Trigger               | Airflow, task or manual SQL        | Notifications or API          | Streaming client or connector              |
| Typical latency       | Minutes to hours                   | Near-real-time file ingestion | Low-latency streaming                      |
| File staging required | Yes                                | Yes                           | No traditional staged-file requirement     |
| Batch boundaries      | Explicit                           | File-driven                   | Channel and offset-driven                  |
| Best use case         | Scheduled ETL and backfills        | Frequently arriving files     | Continuous event ingestion                 |

For a large historical migration or an hourly Spark pipeline, I would generally use `COPY INTO`.

For files arriving continuously throughout the day, I would evaluate Snowpipe.

For Kafka events requiring low ingestion latency without intermediate file staging, I would evaluate Snowpipe Streaming.

## 16. Production capacity planning example

Assume the following requirements:

[data-warehouse-diagram:sf-batch-capacity]

### Step 1: Calculate average hourly volume

**Average hourly compressed volume = 2,000 GB / 24 = approximately 83.33 GB.**

### Step 2: Calculate peak hourly volume

**Peak hourly compressed volume = (2,000 / 24) × 3 = 250 GB.**

### Step 3: Estimate required input files

Assuming 200 MB compressed files:

**Peak input files = 250 GB × 1,000 MB/GB / 200 MB = 1,250.**

### Step 4: Allocate the SLA budget

### 30-minute end-to-end SLA

[data-warehouse-diagram:sf-batch-sla]

Illustrative sequential budget: extraction eight minutes, file writing/verification four, COPY ten, transformation/MERGE five, validation/contingency three. Total: 30 minutes. Include queueing, resume/startup, retries and publication in the measured end-to-end SLA; these allocations are planning assumptions.

### Step 5: Calculate required ingestion throughput

The COPY operation has a 10-minute budget.

**Required compressed input throughput = 250 GB / 600 seconds = approximately 0.417 GB/second.**

Approximately:

**Required throughput is approximately 417 MB/second, using decimal units.**

Therefore, the ingestion layer must sustain approximately 417 MB/s of compressed input throughput during the peak batch.

### Step 6: Benchmark the warehouse

I would benchmark Medium, Large and X-Large warehouses using the representative 250 GB peak dataset and approximately 1,250 input files.

Measure:

- COPY execution duration.
- Credits consumed per batch.
- GB ingested per credit.
- File and record rejection rates.
- Queue and provisioning time.
- End-to-end processing latency.
- Performance consistency across multiple executions.

The warehouse should be selected based on measured throughput and cost rather than theoretical sizing alone.

These calculations assume decimal storage units, compressed source volume and a three-times peak multiplier. They are capacity-planning assumptions, not guaranteed Snowflake performance figures.

## 17. Production-grade design recommendations

| Area                   | Recommended approach                                      |
| ---------------------- | --------------------------------------------------------- |
| Landing storage        | Amazon S3, ADLS or GCS                                    |
| File format            | Compressed Parquet for structured batch data              |
| File size              | Start with 100–250 MB compressed                          |
| Stage                  | Named external stage                                      |
| Authentication         | Storage integration with least-privilege IAM              |
| Compute                | Dedicated ingestion warehouse                             |
| Loading mechanism      | COPY INTO                                                 |
| Incremental extraction | Watermarks or log-based CDC                               |
| File organization      | Immutable date- and batch-specific prefixes               |
| Batch completeness     | Source manifest and control totals                        |
| File deduplication     | Snowflake load metadata and custom file ledger            |
| Record deduplication   | Business keys and deterministic MERGE                     |
| Error handling         | Strict or tolerant policy based on business criticality   |
| Rejected records       | Error tables and business quarantine                      |
| Historical replay      | Isolated replay tables                                    |
| Orchestration          | Apache Airflow                                            |
| Transformation         | Snowflake SQL, dbt or Spark                               |
| Monitoring             | COPY_HISTORY, QUERY_HISTORY and custom audit tables       |
| Schema management      | Versioned data contracts                                  |
| Cost optimization      | File compaction, right-sizing and auto-suspend            |
| Source retention       | Cloud lifecycle policies aligned with replay requirements |
| Security               | RBAC, IAM, encryption and audit logging                   |

### Implementation qualifications

The examples above use standard Snowflake tables, representative AWS resources and an e-commerce dataset. The AWS account identifiers, paths, performance measurements and SLA thresholds are illustrative.

For table stages specifically, staging, listing, querying or removing files requires the table's ownership privilege. Table stages also do not support transformation-based COPY operations, and Apache Iceberg tables do not have table stages.

The three-column CSV error examples explicitly select their target columns. Other examples use the separately stated schemas. Broad stage-prefix loads and source_file LIKE filters are teaching shortcuts, not a manifest-validated batch selector: LIKE treats underscores as wildcards. Production membership should use an exact approved file manifest or a trusted persisted batch ID, with full source identity and object versions. Keep data, manifest and completion-marker selections separate.

## 18. Interview-ready answer

**Question: How would you design a scalable, fault-tolerant batch ingestion pipeline into Snowflake?**

I would design a file-based ingestion architecture using an external cloud storage landing zone, such as Amazon S3, and Snowflake's native `COPY INTO` command.

The pipeline would extract incremental records from source systems using watermarks or CDC. Spark or AWS Glue would generate compressed Parquet files, targeting approximately 100–250 MB per file to provide sufficient ingestion parallelism without excessive small-file overhead.

I would configure a Snowflake storage integration using an AWS IAM role and create named external stages with reusable file-format definitions. This provides secure access without embedding permanent cloud credentials.

A dedicated Snowflake virtual warehouse would execute the COPY commands and load records into raw tables. I would capture file metadata, ingestion timestamps and batch identifiers to support lineage and reconciliation.

Snowflake maintains file-level loading metadata, which prevents previously loaded files from being ingested again under normal conditions. However, because this metadata has a limited retention period and cannot prevent duplicate business records across different files, I would maintain an independent batch and file audit framework.

For record-level idempotency, I would deduplicate incoming records using business keys and source sequence numbers, then perform deterministic MERGE operations into cleansed tables.

Loading errors would be handled according to dataset criticality. For financial transactions, I would generally use `ABORT_STATEMENT` and strict reconciliation. For noncritical application logs, I might use `CONTINUE`, capture rejected records and implement a controlled recovery mechanism.

Airflow would orchestrate extraction, file generation, manifest verification, ingestion, data validation, transformation and watermark management. I would monitor Snowflake's COPY_HISTORY and QUERY_HISTORY alongside custom audit tables, with automated alerts for ingestion failures, missing files, excessive rejection rates, SLA violations and unexpected credit consumption.

Finally, I would benchmark warehouse sizes against representative peak workloads and optimize for ingestion throughput, reliability and credits consumed per GB.

**The most important design principle is that successfully executing COPY INTO does not necessarily mean that the business batch is complete. A batch is successful only when all expected data has been accounted for, validated, reconciled and safely published downstream.**

The examples have not been executed against a live Snowflake, AWS, Spark or Airflow environment.
