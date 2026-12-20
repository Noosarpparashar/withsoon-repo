# How would you troubleshoot data loading failures in Redshift?

Troubleshooting data loading failures in Amazon Redshift requires a systematic approach that covers source data quality, file formats, schema compatibility, infrastructure, transaction management, retry mechanisms, and source-to-target reconciliation.

In a production data warehouse, the objective is not simply to make a failed `COPY` command succeed. It is to ensure that:

- No source records are silently lost.
- Duplicate records are not introduced during retries.
- Invalid records are identified and quarantined.
- Data consistency is maintained across failures.
- Ingestion pipelines are restartable and idempotent.
- Downstream consumers receive accurate and complete data.

## 1. Common causes of Redshift data loading failures

Before troubleshooting a failure, I would classify it into one of the following categories.

| Failure category     | Common causes                                                |
| -------------------- | ------------------------------------------------------------ |
| Data format          | Incorrect delimiters, malformed CSV, invalid JSON            |
| Data type            | String in an integer column, decimal overflow                |
| Schema mismatch      | Missing columns, additional columns, incorrect column order  |
| Encoding             | Invalid UTF-8 characters                                     |
| Data quality         | Missing mandatory fields, duplicate business keys            |
| File problems        | Corrupted files, incorrect compression, missing S3 objects   |
| Security             | IAM permissions, S3 bucket policies, KMS permissions         |
| Infrastructure       | Network failure, endpoint configuration, connectivity issues |
| Resource contention  | Insufficient disk space, locks, query timeouts               |
| Transaction failures | Concurrent writes, serialization conflicts                   |
| Pipeline failures    | Job termination, incorrect checkpoints, duplicate retries    |

A reliable ingestion framework should distinguish between **transient failures**, which may be resolved through retries, and **deterministic failures**, which require correcting the data or configuration.

## 2. How would you identify malformed records?

A malformed record is a source record that does not conform to the expected file structure, data type, schema, or business rules.

### 2.1 Example of malformed source records

Suppose we have the following Redshift target table:

```sql
CREATE TABLE orders (
    order_id BIGINT NOT NULL,
    customer_id BIGINT,
    order_date DATE,
    amount DECIMAL(12,2),
    status VARCHAR(20)
)
DISTSTYLE AUTO;
```

The incoming CSV file contains:

```text
order_id,customer_id,order_date,amount,status
1001,501,2026-12-01,1500.50,COMPLETED
1002,502,2026-12-02,2500.00,PENDING
ABC,503,2026-12-03,1200.00,COMPLETED
1004,504,2026-13-01,3000.00,COMPLETED
1005,505,2026-12-04,INVALID,PENDING
1006,506,2026-12-05,2500.00
```

The following records are problematic:

| Order ID | Problem               |
| -------- | --------------------- |
| ABC      | Invalid BIGINT value  |
| 1004     | Invalid date          |
| 1005     | Invalid decimal value |
| 1006     | Missing status field  |

A normal `COPY` operation using strict error handling would fail when it encounters a load error.

### 2.2 Use COPY with NOLOAD

Redshift provides the `NOLOAD` parameter, which validates source data against the target table without inserting records.

```sql
COPY orders
FROM 's3://warehouse-raw/orders/2026-12-01/'
IAM_ROLE default
FORMAT AS CSV
IGNOREHEADER 1
DATEFORMAT 'auto'
MAXERROR 100
NOLOAD;
```

This helps identify:

- Invalid data types.
- Missing fields.
- Incorrect delimiters.
- Invalid date formats.
- Column length violations.
- Malformed records.

`NOLOAD` is particularly useful when onboarding a new source system, implementing schema changes, or investigating a problematic batch. It parses the source data without performing the actual insert operation.

However, running `NOLOAD` before every production ingestion doubles some of the file-reading and parsing work. For established, reliable pipelines, I would generally perform upstream validation and use strict `COPY` operations.

### 2.3 Validate source records before loading

For large-scale pipelines, I prefer validating data using AWS Glue or Spark before loading it into Redshift.

[data-warehouse-diagram:redshift-validation]

This architecture prevents a small number of malformed records from unnecessarily blocking a massive ingestion pipeline, where business requirements permit partial acceptance.

For financial or regulatory datasets, however, I might reject the entire batch until all critical records are corrected.

### 2.4 Maintain a rejected-record store

Every rejected record should have sufficient metadata for investigation and reprocessing.

Example:

```json
{
  "batch_id": "orders_20261201_001",
  "source_file": "orders_001.csv",
  "record_number": 14582,
  "raw_record": "1005,505,2026-12-04,INVALID,PENDING",
  "error_column": "amount",
  "error_type": "INVALID_DECIMAL",
  "expected_type": "DECIMAL(12,2)",
  "actual_value": "INVALID",
  "reprocessing_status": "PENDING"
}
```

The quarantine store should be encrypted, access-controlled, and retained according to the organization's data retention policy, especially when rejected records contain sensitive information.

## 3. How would you investigate COPY errors?

Redshift provides system monitoring views that capture ingestion statistics, parsing errors, file-level information, and transaction details.

### 3.1 Important system tables and views

| System view               | Purpose                                                         |
| ------------------------- | --------------------------------------------------------------- |
| `SYS_LOAD_HISTORY`        | Overall COPY execution status and statistics                    |
| `SYS_LOAD_ERROR_DETAIL`   | Detailed loading errors                                         |
| `SYS_LOAD_DETAIL`         | File-level loading information                                  |
| `SYS_QUERY_HISTORY`       | Query status, execution time and error messages                 |
| `SYS_TRANSACTION_HISTORY` | Transaction commit and rollback information                     |
| `STL_LOAD_ERRORS`         | Detailed record-level parsing errors                            |
| `STL_LOADERROR_DETAIL`    | Additional field-level parsing information                      |
| `STL_LOAD_COMMITS`        | File loading progress                                           |
| `STL_S3CLIENT_ERROR`      | S3 data transfer errors                                         |
| `SVL_S3LOG`               | Additional Spectrum-related diagnostics on provisioned clusters |

I would prefer the newer `SYS_*` monitoring views because they support both Redshift provisioned and Redshift Serverless environments. Legacy `STL_*` views have coverage limitations. See [SYS_LOAD_HISTORY](https://docs.aws.amazon.com/redshift/latest/dg/SYS_LOAD_HISTORY.html) and [SYS_LOAD_ERROR_DETAIL](https://docs.aws.amazon.com/redshift/latest/dg/SYS_LOAD_ERROR_DETAIL.html).

### 3.2 Identify the failed COPY operation

```sql
SELECT
    query_id,
    transaction_id,
    table_name,
    status,
    start_time,
    end_time,
    source_file_count,
    file_count_scanned,
    loaded_rows,
    error_count,
    data_source
FROM sys_load_history
WHERE start_time >= DATEADD(hour, -24, GETDATE())
ORDER BY start_time DESC;
```

Example output:

| Query ID | Table     | Status    | Files | Errors |
| -------- | --------- | --------- | ----- | ------ |
| 78901    | orders    | completed | 100   | 0      |
| 78902    | customers | aborted   | 25    | 12     |
| 78903    | payments  | completed | 50    | 0      |

The customer ingestion failed. I would investigate query ID `78902`.

### 3.3 Retrieve detailed error information

```sql
SELECT
    query_id,
    TRIM(file_name) AS file_name,
    line_number,
    TRIM(column_name) AS column_name,
    TRIM(column_type) AS column_type,
    error_code,
    TRIM(error_message) AS error_message
FROM sys_load_error_detail
WHERE query_id = 78902
ORDER BY file_name, line_number;
```

This identifies the problematic file, record location, target column, and reason for failure.

For a provisioned cluster, I can also use:

```sql
SELECT
    query,
    starttime,
    TRIM(filename) AS filename,
    line_number,
    TRIM(colname) AS column_name,
    TRIM(type) AS data_type,
    TRIM(raw_field_value) AS invalid_value,
    err_code,
    TRIM(err_reason) AS error_reason
FROM stl_load_errors
WHERE query = 78902
ORDER BY line_number;
```

Example output:

| Line | Column      | Invalid value | Error           |
| ---- | ----------- | ------------- | --------------- |
| 102  | customer_id | ABC           | Invalid integer |
| 256  | amount      | UNKNOWN       | Invalid decimal |
| 502  | order_date  | 2026-13-01    | Invalid date    |

The legacy `STL_LOAD_ERRORS` view is particularly useful because it exposes raw field values and additional information about split input files.

For detailed investigation:

```sql
SELECT
    filename,
    line_number,
    raw_line,
    raw_field_value,
    err_reason,
    is_partial,
    start_offset
FROM stl_load_errors
WHERE query = 78902;
```

For large files that Redshift splits for parallel processing, the exact line number might be unavailable. In that case, I would use the file name and byte offset to locate the affected region.

System logs should not be treated as a complete rejected-record store because logged values can be truncated and error details may be limited.

### 3.4 Identify errors from the last COPY operation

When troubleshooting within the same database session:

```sql
SELECT PG_LAST_COPY_ID();
```

Then:

```sql
SELECT *
FROM stl_load_errors
WHERE query = PG_LAST_COPY_ID();
```

One important limitation is that `PG_LAST_COPY_ID()` is session-specific and may not be updated when COPY fails before loading begins, such as during permission or syntax validation. For automated pipelines, I prefer capturing the explicit query identifier.

### 3.5 Understand common COPY error codes

| Error code | Meaning                       | Resolution                   |
| ---------- | ----------------------------- | ---------------------------- |
| 1201       | Field delimiter missing       | Correct file delimiter       |
| 1202       | Too many input columns        | Validate source schema       |
| 1203       | Too few input columns         | Correct incomplete records   |
| 1204       | Value outside supported range | Correct value or target type |
| 1205       | Invalid date format           | Normalize date               |
| 1206       | Invalid timestamp format      | Normalize timestamp          |
| 1207       | Invalid numeric digit         | Validate numeric columns     |
| 1209       | Invalid decimal               | Clean or convert value       |
| 1210       | Invalid Boolean               | Normalize Boolean values     |
| 1213       | Missing NOT NULL value        | Reject or correct record     |
| 1220       | Invalid UTF-8                 | Correct character encoding   |
| 1222       | Integer overflow              | Use appropriate numeric type |
| 1224       | Invalid JSON for SUPER        | Validate JSON structure      |

AWS maintains a complete [Redshift load error reference](https://docs.aws.amazon.com/redshift/latest/dg/r_Load_Error_Reference.html).

### 3.6 Investigate failures unrelated to malformed records

Sometimes the COPY command fails without useful record-level errors because Redshift cannot access the source data.

```sql
SELECT
    query_id,
    status,
    error_message,
    query_text
FROM sys_query_history
WHERE query_id = 78902;
```

I would investigate the infrastructure based on the returned error.

| Error                  | Investigation                                   |
| ---------------------- | ----------------------------------------------- |
| S3 Access Denied       | IAM role, bucket policy, role association       |
| KMS Access Denied      | KMS key policy and decrypt permissions          |
| File not found         | S3 object path and manifest entries             |
| Connection timeout     | VPC routing, endpoints and network connectivity |
| Region mismatch        | S3 and Redshift region configuration            |
| Statement timeout      | Query execution and WLM configuration           |
| Disk full              | Storage capacity and intermediate processing    |
| Serialization conflict | Concurrent transactions                         |
| Lock contention        | Competing ingestion and DDL operations          |

For example, the IAM role associated with Redshift may require permissions such as:

```json
{
  "Effect": "Allow",
  "Action": [
    "s3:GetObject"
  ],
  "Resource": "arn:aws:s3:::warehouse-raw/orders/*"
}
```

Depending on the access pattern, it may also require `s3:ListBucket` and, for SSE-KMS encrypted objects, `kms:Decrypt`.

### 3.7 Troubleshoot Parquet and ORC loading failures

Columnar files require special attention because their schemas are embedded within the files.

Consider this mismatch:

| Column      | Parquet type  | Redshift type |
| ----------- | ------------- | ------------- |
| order_id    | INT64         | BIGINT        |
| customer_id | STRING        | BIGINT        |
| amount      | DECIMAL(18,4) | DECIMAL(12,2) |
| order_date  | STRING        | DATE          |

Unlike CSV, Redshift does not provide the same flexible text conversion behavior when loading Parquet files.

I would inspect the source schema using Spark:

```python
df = spark.read.parquet("s3://warehouse-raw/orders/")
df.printSchema()
```

Inspect the target schema:

```sql
SELECT
    column_name,
    data_type,
    character_maximum_length,
    numeric_precision,
    numeric_scale
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'orders'
ORDER BY ordinal_position;
```

Check the column order, physical and logical data types, decimal precision and scale, and schema consistency across files.

Important restrictions for Parquet and ORC COPY operations include:

- `MAXERROR` and `NOLOAD` are not supported.
- S3 and Redshift must be in the same AWS Region.
- Source and target columns must be mapped in the correct positional order.
- Spectrum-related errors may require additional investigation.
- S3 policies must permit the presigned URLs used by Redshift.

An error while reading a columnar file generally causes the COPY operation to fail rather than skipping malformed records. See the [AWS columnar COPY restrictions](https://docs.aws.amazon.com/redshift/latest/dg/copy-usage_notes-copy-from-columnar.html).

## 4. How would you handle data type mismatches?

Data type mismatches are among the most common causes of ingestion failures.

I would use three approaches depending on the source reliability and business requirements.

### 4.1 Approach 1: Explicitly convert data upstream

For an AWS Glue or Spark pipeline, I would enforce a target-compatible schema before writing to S3.

```python
from pyspark.sql import functions as F

validated = df.select(
    F.expr("try_cast(order_id AS BIGINT)").alias("order_id"),
    F.expr("try_cast(customer_id AS BIGINT)").alias("customer_id"),
    F.expr("try_cast(order_date AS DATE)").alias("order_date"),
    F.expr("try_cast(amount AS DECIMAL(12,2))").alias("amount"),
    F.col("status").cast("string").alias("status"),
)
```

`try_cast` returns NULL for supported conversions that fail.

However, an original NULL and an invalid value converted into NULL are not necessarily equivalent.

For example:

| Original amount | Converted amount | Interpretation     |
| --------------- | ---------------- | ------------------ |
| 1500.50         | 1500.50          | Valid              |
| NULL            | NULL             | Originally missing |
| UNKNOWN         | NULL             | Invalid conversion |
| ABC             | NULL             | Invalid conversion |

I would retain the raw fields during validation to distinguish between these cases.

```python
df = df.withColumn(
    "amount_clean",
    F.expr("try_cast(amount AS DECIMAL(12,2))"),
)

rejected = df.filter(
    F.col("amount").isNotNull() & F.col("amount_clean").isNull()
)
valid = df.filter(
    F.col("amount").isNull() | F.col("amount_clean").isNotNull()
)
```

This example assumes the amount column permits source NULLs. If it is mandatory, those records should also be rejected.

For financial values, I would separately validate precision and scale because a successful cast can still round a value.

### 4.2 Approach 2: Load into a VARCHAR staging table

When ingesting unreliable CSV sources, it is often useful to initially load all fields as strings.

```sql
CREATE TEMP TABLE stg_orders_raw (
    order_id VARCHAR(100),
    customer_id VARCHAR(100),
    order_date VARCHAR(100),
    amount VARCHAR(100),
    status VARCHAR(100)
);
```

Load the source:

```sql
COPY stg_orders_raw
FROM 's3://warehouse-raw/orders/batch001/'
IAM_ROLE default
CSV
IGNOREHEADER 1
MAXERROR 0;
```

Now the source data is available for SQL-based validation.

```sql
SELECT
    order_id,
    amount,
    order_date
FROM stg_orders_raw
WHERE
    TRY_CAST(
        NULLIF(TRIM(order_id), '') AS BIGINT
    ) IS NULL

    OR (
        NULLIF(TRIM(amount), '') IS NOT NULL
        AND TRY_CAST(
            NULLIF(TRIM(amount), '') AS DECIMAL(12,2)
        ) IS NULL
    )

    OR (
        NULLIF(TRIM(order_date), '') IS NOT NULL
        AND TRY_CAST(
            NULLIF(TRIM(order_date), '') AS DATE
        ) IS NULL
    );
```

This approach allows me to apply different validation rules to different columns.

I would then create a clean staging table containing successfully converted records and a rejected-record table containing invalid records.

A VARCHAR staging layer solves many conversion problems, but it cannot automatically resolve structural CSV corruption, invalid encodings, or records exceeding supported input limits. Those may still require upstream correction.

### 4.3 Approach 3: Use COPY data conversion parameters

Redshift provides parameters to handle certain types of conversion errors.

```sql
COPY orders
FROM 's3://warehouse-clean/orders/'
IAM_ROLE default
CSV
IGNOREHEADER 1
DATEFORMAT 'auto'
TIMEFORMAT 'auto'
EMPTYASNULL
BLANKSASNULL
MAXERROR 0;
```

Common conversion parameters:

| Parameter           | Purpose                                      | Risk                                       |
| ------------------- | -------------------------------------------- | ------------------------------------------ |
| `DATEFORMAT 'auto'` | Recognize supported date formats             | Ambiguous source formats                   |
| `TIMEFORMAT 'auto'` | Recognize supported timestamp formats        | Inconsistent timestamp semantics           |
| `EMPTYASNULL`       | Convert empty character fields to NULL       | Loss of distinction between empty and NULL |
| `BLANKSASNULL`      | Convert whitespace-only fields to NULL       | Changes original values                    |
| `ACCEPTINVCHARS`    | Replace invalid UTF-8 in VARCHAR fields      | Character corruption                       |
| `TRUNCATECOLUMNS`   | Shorten oversized character fields           | Silent information loss                    |
| `FILLRECORD`        | Fill missing trailing fields where supported | Can hide incomplete records                |
| `ACCEPTANYDATE`     | Tolerate invalid date formats                | Invalid dates can become NULL              |
| `ROUNDEC`           | Round decimal values during applicable loads | Changes numeric precision                  |

These options have format-specific restrictions.

I would avoid using permissive options simply to make a production ingestion succeed.

For example:

```sql
TRUNCATECOLUMNS
ACCEPTINVCHARS
ACCEPTANYDATE
```

These options can introduce silent changes that affect reporting, reconciliation, or regulatory compliance.

### 4.4 Handling numeric overflow

Suppose the target column is:

```sql
amount DECIMAL(10,2)
```

It supports eight integer digits and two fractional digits.

Maximum positive value:

```text
99,999,999.99
```

The following value exceeds its capacity:

```text
125,000,000.50
```

Possible solutions include widening the target column through a controlled schema migration or rejecting the value if it violates the business domain.

For financial applications, I would use suitable `DECIMAL` types instead of floating-point types for monetary amounts.

### 4.5 Handling VARCHAR length mismatches

Suppose the target column is:

```sql
customer_name VARCHAR(100)
```

The source contains a name exceeding 100 bytes.

Redshift measures VARCHAR capacity in bytes, not necessarily the number of characters. Multibyte Unicode characters can therefore cause unexpected overflow. See the [AWS character type reference](https://docs.aws.amazon.com/redshift/latest/dg/r_Character_types.html).

Check the source lengths:

```sql
SELECT
    customer_name,
    LEN(customer_name) AS character_count,
    OCTET_LENGTH(customer_name) AS byte_count
FROM stg_customers
WHERE OCTET_LENGTH(customer_name) > 100;
```

I would widen the target column if the longer values are legitimate. I would truncate them only when the business explicitly permits it.

### 4.6 Comparison of approaches

| Approach                   | Advantages                                        | Disadvantages                          |
| -------------------------- | ------------------------------------------------- | -------------------------------------- |
| Upstream Spark validation  | Scalable, detailed quarantine, schema enforcement | Additional processing cost             |
| VARCHAR staging            | Flexible SQL validation and debugging             | Additional storage and transformations |
| Strict typed staging       | Efficient, simple, strong schema enforcement      | Invalid records can fail the load      |
| Permissive COPY parameters | Convenient for known formatting issues            | Potential silent data modification     |

For an enterprise ingestion framework, my preferred approach is upstream schema validation followed by strict, typed staging and transactional publication into target tables.

## 5. What happens when a COPY operation fails midway?

This is an important Redshift interview question.

**A Redshift COPY command is atomic and transactional.** If a COPY operation fails, the changes made by that failed COPY operation are rolled back.

Redshift also internally retries certain file-reading failures during a COPY operation, ensuring that a file is not loaded repeatedly within that operation.

### 5.1 Example: COPY fails after processing 80% of the files

Assume the following ingestion workload:

[data-warehouse-diagram:redshift-copy-atomicity]

Suppose the target already contained 50 million records.

| Stage                               | Committed target records |
| ----------------------------------- | ------------------------ |
| Before COPY                         | 50,000,000               |
| COPY processing                     | 50,000,000               |
| COPY fails                          | 50,000,000               |
| Corrected COPY succeeds and commits | 60,000,000               |

The target does not retain eight million partially loaded records from the failed COPY.

### 5.2 What happens when MAXERROR is configured?

Consider:

```sql
COPY orders
FROM 's3://warehouse-raw/orders/'
IAM_ROLE default
CSV
IGNOREHEADER 1
MAXERROR 100;
```

Assume:

- Source records: 1,000,000
- Valid records: 999,950
- Invalid records: 50

For tolerable parsing errors, the COPY can complete successfully and commit the 999,950 valid records.

| Source records | Accepted | Rejected |
| --- | --- | --- |
| 1,000,000 | 999,950 (99.995%) | 50 (0.005%) |

This does not violate atomicity. The COPY operation successfully completed according to its configured error-tolerance policy.

If the error threshold is reached, the operation fails. Due to parallel processing, the number of reported errors can exceed the configured threshold.

Both `MAXERROR 0` and `MAXERROR 1` provide fail-on-first-error behavior. See the [AWS MAXERROR and NOLOAD reference](https://docs.aws.amazon.com/redshift/latest/dg/copy-parameters-data-load.html).

The major production risk is that a pipeline may report success even though some source records were rejected.

For critical datasets such as payments, financial balances, transactions, and regulatory reports, I generally use strict loading.

### 5.3 What happens when multiple COPY operations are executed?

Consider:

```sql
COPY orders
FROM 's3://warehouse-raw/orders/'
IAM_ROLE default
PARQUET;

COPY customers
FROM 's3://warehouse-raw/customers/'
IAM_ROLE default
PARQUET;

COPY payments
FROM 's3://warehouse-raw/payments/'
IAM_ROLE default
PARQUET;
```

Assume autocommit is enabled.

| Operation      | Result    |
| -------------- | --------- |
| COPY orders    | Committed |
| COPY customers | Committed |
| COPY payments  | Failed    |

The successful orders and customers loads are not automatically rolled back when payments fails.

Therefore, although each COPY is atomic, the overall ingestion job is not necessarily atomic.

If all three tables must be published consistently, use an explicit transaction where practical:

```sql
BEGIN;

COPY orders
FROM 's3://warehouse-raw/orders/'
IAM_ROLE default
PARQUET;

COPY customers
FROM 's3://warehouse-raw/customers/'
IAM_ROLE default
PARQUET;

COPY payments
FROM 's3://warehouse-raw/payments/'
IAM_ROLE default
PARQUET;

COMMIT;
```

If any operation fails, the application should roll back the transaction:

```sql
ROLLBACK;
```

However, extremely large transactions can increase lock duration, resource consumption, and recovery costs.

In large enterprise pipelines, I prefer loading independent staging tables first and performing a shorter final publication transaction.

### 5.4 What happens if the client disconnects?

This scenario is more complicated.

Suppose:

1. Airflow submits a COPY command.
2. Redshift successfully loads the data.
3. Redshift commits the transaction.
4. The network connection fails.
5. Airflow never receives the success response.
6. Airflow marks the task as failed.

From Airflow's perspective, the job failed.

From Redshift's perspective, the data may already have been committed.

Blindly retrying the COPY could insert duplicate records.

Therefore:

**A client-side failure does not necessarily mean a database-side rollback occurred.**

To investigate, I would query:

```sql
SELECT
    query_id,
    transaction_id,
    status,
    loaded_rows
FROM sys_load_history
WHERE query_id = 78902;
```

Then, using appropriate monitoring privileges:

```sql
SELECT
    transaction_id,
    status,
    transaction_start_time,
    commit_end_time
FROM sys_transaction_history
WHERE transaction_id = 123456;
```

`SYS_TRANSACTION_HISTORY` requires superuser visibility. Also, file-level load records alone do not prove that the enclosing transaction committed. See [SYS_TRANSACTION_HISTORY](https://docs.aws.amazon.com/redshift/latest/dg/SYS_TRANSACTION_HISTORY.html).

This is why a durable application-level ingestion audit table is essential.

## 6. How would you safely retry a failed ingestion job?

A production ingestion framework should provide **idempotent processing**, meaning that executing the same logical ingestion batch multiple times produces the same intended target state.

A normal COPY command appends records and is not automatically idempotent across independent executions.

### 6.1 Example of an unsafe retry

Initial execution:

```sql
COPY orders
FROM 's3://warehouse-clean/orders/batch001/'
IAM_ROLE default
PARQUET;
```

One million records are successfully committed, but Airflow experiences a timeout.

Airflow retries the same command:

```sql
COPY orders
FROM 's3://warehouse-clean/orders/batch001/'
IAM_ROLE default
PARQUET;
```

Now the target may contain two million records from the same batch.

Redshift does not enforce primary key uniqueness, so declaring `order_id` as a primary key does not prevent this problem.

### Effect of retrying a one-million-record batch

| Execution strategy | Records attributable to the batch |
| --- | --- |
| First execution | 1,000,000 |
| Blind append retry | 2,000,000, including 1,000,000 duplicates |
| Idempotent retry | 1,000,000 |

### 6.2 Assign a deterministic batch ID

Every logical ingestion batch should have a unique, stable identifier.

Examples:

```text
orders_20261209_010000
customers_snapshot_20261209
payments_cdc_100000_120000
```

For CDC pipelines, batch identifiers can be derived from source log positions, Kafka offset ranges, or another stable source checkpoint.

The batch ID must remain the same during retries. Generating a random batch ID on every attempt defeats batch-level idempotency.

Attempt identifiers should be tracked separately:

```text
Batch: orders_20261209_010000

Attempt 1: Failed
Attempt 2: Failed
Attempt 3: Committed
```

### 6.3 Maintain an ingestion audit table

```sql
CREATE TABLE ingestion_audit (
    batch_id VARCHAR(200) NOT NULL,
    pipeline_name VARCHAR(100) NOT NULL,
    target_table VARCHAR(200),
    source_manifest VARCHAR(1024),
    expected_rows BIGINT,
    loaded_rows BIGINT,
    rejected_rows BIGINT,
    status VARCHAR(30),
    attempt_number INTEGER,
    copy_query_id BIGINT,
    started_at TIMESTAMP,
    completed_at TIMESTAMP,
    error_message VARCHAR(4000)
)
DISTSTYLE AUTO
SORTKEY (started_at);
```

Example audit records:

| Batch ID   | Expected  | Loaded    | Status    | Attempt |
| ---------- | --------- | --------- | --------- | ------- |
| orders_001 | 1,000,000 | 1,000,000 | COMMITTED | 1       |
| orders_002 | 800,000   | 0         | FAILED    | 2       |
| orders_003 | 950,000   | 950,000   | COMMITTED | 1       |

Before processing a batch:

```sql
SELECT COUNT(*)
FROM ingestion_audit
WHERE batch_id = 'orders_001'
  AND pipeline_name = 'orders'
  AND status = 'COMMITTED';
```

If the batch has already committed, the orchestrator can safely skip it.

However, an audit-table check alone does not prevent race conditions. Two concurrent workers can both observe that a batch has not yet committed.

I would enforce one active writer per logical batch using orchestration controls, a distributed lock, or another atomic ownership mechanism.

### 6.4 Use immutable files and manifest-based ingestion

Instead of loading an entire mutable S3 directory:

```sql
COPY orders
FROM 's3://warehouse-clean/orders/'
IAM_ROLE default
PARQUET;
```

Use a manifest containing the exact files belonging to a batch.

Example manifest for CSV files:

```json
{
  "entries": [
    {
      "url": "s3://warehouse-clean/orders/batch001/file001.csv",
      "mandatory": true
    },
    {
      "url": "s3://warehouse-clean/orders/batch001/file002.csv",
      "mandatory": true
    }
  ]
}
```

```sql
COPY stg_orders
FROM 's3://warehouse-manifests/orders/batch001.json'
IAM_ROLE default
MANIFEST
CSV
IGNOREHEADER 1;
```

For Parquet and ORC manifests, include the required file metadata such as content length.

Manifest-based loading ensures that retries use the same intended file set rather than accidentally ingesting newly arrived files.

The underlying files should also be immutable. A manifest does not protect against an existing S3 object being overwritten.

A manifest itself does not prevent duplicate ingestion across COPY executions.

### 6.5 Load into staging and MERGE into the target

Instead of directly appending to the production target:

```sql
CREATE TEMP TABLE stg_orders
(LIKE orders);
```

Load the staging table:

```sql
COPY stg_orders
FROM 's3://warehouse-clean/orders/batch001/'
IAM_ROLE default
PARQUET;
```

Validate business-key uniqueness:

```sql
SELECT
    order_id,
    COUNT(*) AS record_count
FROM stg_orders
GROUP BY order_id
HAVING COUNT(*) > 1;
```

If staging contains duplicate keys, I would either reject the batch or deduplicate records using a deterministic ordering rule.

Then execute:

```sql
MERGE INTO orders
USING stg_orders AS src
ON orders.order_id = src.order_id

WHEN MATCHED THEN
    UPDATE SET
        customer_id = src.customer_id,
        order_date = src.order_date,
        amount = src.amount,
        status = src.status

WHEN NOT MATCHED THEN
    INSERT (
        order_id,
        customer_id,
        order_date,
        amount,
        status
    )
    VALUES (
        src.order_id,
        src.customer_id,
        src.order_date,
        src.amount,
        src.status
    );
```

If the same immutable batch is processed again, existing records are updated instead of appended as duplicates.

For this to remain correct, the source and target must have valid business-key uniqueness.

For CDC workloads, an additional source sequence or version check is required to prevent an old retried batch from overwriting newer updates.

### 6.6 Commit target changes and audit information atomically

The most important architectural principle is to commit the target changes and successful ingestion status in the same transaction.

```sql
BEGIN;

MERGE INTO orders
USING stg_orders AS src
ON orders.order_id = src.order_id

WHEN MATCHED THEN
    UPDATE SET
        amount = src.amount,
        status = src.status

WHEN NOT MATCHED THEN
    INSERT (
        order_id,
        customer_id,
        order_date,
        amount,
        status
    )
    VALUES (
        src.order_id,
        src.customer_id,
        src.order_date,
        src.amount,
        src.status
    );

UPDATE ingestion_audit
SET
    status = 'COMMITTED',
    completed_at = GETDATE()
WHERE batch_id = 'orders_001'
  AND pipeline_name = 'orders';

COMMIT;
```

This example assumes the audit record was initialized earlier and that the orchestrator has acquired exclusive batch ownership.

There are two possible outcomes:

| Scenario                | Target changes | Audit status            |
| ----------------------- | -------------- | ----------------------- |
| Transaction committed   | Committed      | COMMITTED               |
| Transaction rolled back | Rolled back    | Previous status remains |

If Airflow fails after the commit but before acknowledging success, the next retry checks the audit table and skips the already committed batch.

### 6.7 Avoid TRUNCATE inside an atomic retry workflow

A common mistake is:

```sql
BEGIN;

TRUNCATE TABLE orders;

COPY orders
FROM 's3://warehouse-clean/orders/'
IAM_ROLE default
PARQUET;

ROLLBACK;
```

In Redshift, `TRUNCATE` commits the transaction in which it runs and cannot be rolled back in the same way as ordinary transactional deletes. See the [AWS TRUNCATE reference](https://docs.aws.amazon.com/redshift/latest/dg/r_TRUNCATE.html).

If the subsequent COPY fails, the original records may already have been removed.

For a transactional replacement workflow, use an appropriately scoped `DELETE` followed by `INSERT`, or load and validate a replacement table before controlled publication.

### 6.8 Implement intelligent retry policies

Not every failure should be retried automatically.

| Failure                        | Retry automatically?       |
| ------------------------------ | -------------------------- |
| Temporary network timeout      | Yes                        |
| Transient S3 service failure   | Yes                        |
| Serialization conflict         | Yes, retry the transaction |
| Temporary resource contention  | Yes, with limits           |
| Invalid numeric value          | No                         |
| Incorrect schema               | No                         |
| Malformed JSON                 | No                         |
| Missing required source column | No                         |
| Incorrect IAM permissions      | No, until corrected        |
| Reconciliation mismatch        | Investigate first          |
| Unknown commit outcome         | Verify before retrying     |

Example Airflow configuration:

```python
from datetime import timedelta

default_args = {
    "retries": 3,
    "retry_delay": timedelta(minutes=2),
    "retry_exponential_backoff": True,
    "max_retry_delay": timedelta(minutes=30),
}
```

The task implementation should classify errors rather than retry every exception indiscriminately.

### 6.9 Production retry workflow

[data-warehouse-diagram:redshift-safe-retry]

## 7. How would you reconcile source and target records?

Reconciliation ensures that the data loaded into Redshift accurately represents the intended source data after accounting for transformations, filtering, deduplication, and CDC operations.

A successful COPY command does not guarantee that the data is complete or correct.

I would implement multiple levels of reconciliation.

### 7.1 Level 1: File-level reconciliation

Validate whether all expected files were processed.

For example:

| Metric           | Expected | Actual |
| ---------------- | -------- | ------ |
| Files            | 100      | 100    |
| Source file size | 100 GB   | 100 GB |
| Missing files    | 0        | 0      |
| Unexpected files | 0        | 0      |

Use:

```sql
SELECT *
FROM sys_load_detail
WHERE query_id = 78902;
```

For supported provisioned-cluster workloads:

```sql
SELECT DISTINCT
    TRIM(filename) AS filename
FROM stl_load_commits
WHERE query = 78902;
```

Compare these results with the ingestion manifest.

File-level reconciliation should also include object version identifiers or reliable checksums where available. An S3 ETag should not universally be treated as an MD5 checksum.

### 7.2 Level 2: Record count reconciliation

The simplest reconciliation method is comparing source and target counts.

Source:

```sql
SELECT COUNT(*)
FROM source_orders
WHERE business_date = '2026-12-09';
```

Target:

```sql
SELECT COUNT(*)
FROM orders
WHERE order_date = '2026-12-09';
```

This comparison assumes that the source business date and target order date represent the same logical scope.

Example:

| Metric                               | Count     |
| ------------------------------------ | --------- |
| Source records                       | 1,000,000 |
| Valid records                        | 999,950   |
| Rejected records                     | 50        |
| Staging records                      | 999,950   |
| Target records attributable to batch | 999,950   |

The reconciliation equation is:

**Source records = Accepted records + Rejected records**

If the pipeline performs filtering and deduplication:

**Source records = Valid records + Rejected records + Removed duplicates + Filtered records**

The categories must be mutually exclusive to avoid double counting.

For incremental append pipelines, it is better to reconcile using a batch ID or immutable source range rather than comparing the entire target table.

### Record count reconciliation example

| Outcome | Records |
| --- | --- |
| Source records | 1,000,000 |
| Target batch records | 999,950 |
| Rejected records | 50 |
| Removed duplicates | 0 |
| Filtered records | 0 |
| Accounted records | 1,000,000 |
| Unexplained difference | 0 |

The acceptance rate is **99.995%**. This example applies to an append-style batch with mutually exclusive record outcomes. Matching counts alone do not establish data correctness.

### 7.3 Level 3: Business-key reconciliation

Record counts alone are insufficient.

Consider:

| Source order IDs | Target order IDs |
| ---------------- | ---------------- |
| 1001             | 1001             |
| 1002             | 1002             |
| 1003             | 1002             |
| 1004             | 1004             |
| 1005             | 1005             |

Both tables contain five records, but the target contains a duplicate order and is missing order 1003.

First, check for duplicates:

```sql
SELECT
    order_id,
    COUNT(*) AS record_count
FROM orders
GROUP BY order_id
HAVING COUNT(*) > 1;
```

Find source records missing from the target:

```sql
SELECT s.order_id
FROM stg_orders s
LEFT JOIN orders t
    ON s.order_id = t.order_id
WHERE t.order_id IS NULL;
```

Alternatively:

```sql
SELECT order_id
FROM stg_orders

EXCEPT

SELECT order_id
FROM orders;
```

Find unexpected target records when reconciling the same complete snapshot or batch:

```sql
SELECT order_id
FROM target_batch

EXCEPT

SELECT order_id
FROM stg_orders;
```

Here, `target_batch` represents the target records scoped to the relevant ingestion batch or snapshot.

I would not compare an incremental source batch against the entire historical target to detect unexpected records.

### 7.4 Level 4: Aggregate reconciliation

For financial and transactional datasets, record counts and business keys may match while monetary values remain incorrect.

Compare meaningful business aggregates.

```sql
SELECT
    COUNT(*) AS total_records,
    COUNT(DISTINCT order_id) AS distinct_orders,
    SUM(amount) AS total_amount,
    MIN(amount) AS min_amount,
    MAX(amount) AS max_amount,
    COUNT(amount) AS non_null_amounts
FROM stg_orders;
```

Execute the equivalent query against the matching target records.

Example:

| Metric          | Source       | Target       | Result   |
| --------------- | ------------ | ------------ | -------- |
| Record count    | 1,000,000    | 1,000,000    | Match    |
| Distinct orders | 1,000,000    | 1,000,000    | Match    |
| Total amount    | ₹125,000,000 | ₹124,950,000 | Mismatch |
| NULL amounts    | 0            | 0            | Match    |

Even though the record counts match, ₹50,000 is unaccounted for.

For financial datasets, I would reconcile monetary values by currency, account, transaction date, transaction type, tenant, and other relevant business dimensions.

### 7.5 Level 5: Partition-level reconciliation

Comparing entire billion-row tables after every load is expensive.

Instead, divide reconciliation into logical segments.

```sql
SELECT
    order_date,
    COUNT(*) AS total_records,
    SUM(amount) AS total_amount
FROM stg_orders
GROUP BY order_date
ORDER BY order_date;
```

Example:

### Daily transaction reconciliation

| Business date | Source records | Target records | Difference |
| --- | --- | --- | --- |
| December 5 | 200,000 | 200,000 | 0 |
| December 6 | 250,000 | 250,000 | 0 |
| December 7 | 300,000 | 275,000 | 25,000 missing |
| December 8 | 220,000 | 220,000 | 0 |
| December 9 | 280,000 | 280,000 | 0 |

Rather than investigating the entire dataset, I only need to investigate December 7.

Other useful segmentation dimensions include:

- Tenant ID.
- Source system.
- Account ID ranges.
- Region.
- Business date.
- Kafka partition and offset range.

### 7.6 Level 6: Record-level hash reconciliation

Hash-based reconciliation helps detect differences in non-key attributes.

For example:

```sql
SELECT
    order_id,
    MD5(
        COALESCE(customer_id::VARCHAR, '<NULL>')
        || '|' ||
        COALESCE(order_date::VARCHAR, '<NULL>')
        || '|' ||
        COALESCE(amount::VARCHAR, '<NULL>')
        || '|' ||
        COALESCE(status, '<NULL>')
    ) AS record_hash
FROM orders;
```

Compare the source and target hashes using the business key.

Suppose:

| Order ID | Source hash | Target hash | Result   |
| -------- | ----------- | ----------- | -------- |
| 1001     | a8f3...     | a8f3...     | Match    |
| 1002     | c91b...     | c91b...     | Match    |
| 1003     | e6a1...     | b72c...     | Mismatch |

Order 1003 contains at least one potentially different attribute.

For production hash reconciliation, I would standardize:

- Column order.
- NULL representation.
- Decimal precision and scale.
- Timestamp time zones.
- Character encoding.
- Whitespace handling.
- Delimiter escaping or unambiguous field serialization.

The simple concatenation example is illustrative. Without canonical serialization, delimiter-containing values or NULL markers could create ambiguous inputs.

Hash comparisons are probabilistic rather than mathematical proof of equality. For particularly critical records, perform exact field-level comparisons.

### 7.7 Reconciliation for CDC workloads

CDC reconciliation differs from append-only ingestion because CDC batches contain inserts, updates, and deletes.

Suppose a CDC batch contains:

| Operation | Events  |
| --------- | ------- |
| Insert    | 100,000 |
| Update    | 50,000  |
| Delete    | 10,000  |
| Total     | 160,000 |

The initial target contains 1,000,000 records.

Assuming every insert creates a new record, every update affects an existing record, and every delete removes an existing record:

**Final target rows = Initial target rows + Effective inserts − Effective deletes**

**1,000,000 + 100,000 − 10,000 = 1,090,000 rows.**

### CDC target record reconciliation

Updates change record values but do not change the record count in a current-state table.

In practice, I would reconcile effective operations rather than raw CDC event counts because:

- An insert can become an update through upsert logic.
- A delete can refer to an already deleted record.
- Multiple updates can affect the same business key.
- Duplicate events can be replayed.
- Older events can be ignored based on source sequence.
- SCD Type 2 updates can create additional physical rows.

I would also reconcile the consumed source offset or log sequence ranges, ensuring that there are no unexplained gaps.

### 7.8 Reconcile against a consistent source boundary

Consider a live PostgreSQL database.

At 10:00 AM, the ingestion pipeline extracts one million records.

At 10:05 AM, another 5,000 records are inserted into PostgreSQL.

At 10:10 AM, the reconciliation pipeline compares:

```text
PostgreSQL: 1,005,000 records
Redshift:   1,000,000 records
```

This is not necessarily an ingestion failure.

The source changed after extraction.

Reconciliation should be performed against the same consistent snapshot, extraction watermark, database log position, or CDC offset boundary used during ingestion.

For a busy transactional source, the expected record counts and financial aggregates should ideally be captured as part of the extraction process.

## 8. How would you design an end-to-end production ingestion framework?

For a large enterprise warehouse, I would implement the following architecture using Airflow, AWS Glue or Spark, Amazon S3, and Redshift.

[data-warehouse-diagram:redshift-ingestion-framework]

### 8.1 Airflow DAG design

The ingestion DAG could contain the following tasks:

1. **Initialize batch** — Generate the deterministic batch ID and acquire batch ownership.
2. **Extract source data** — Capture source records, expected counts, and source offsets.
3. **Validate schema** — Detect schema evolution and incompatible types.
4. **Validate data quality** — Check mandatory fields, uniqueness, and business rules.
5. **Generate manifest** — Freeze the exact source file list.
6. **Load Redshift staging** — Execute COPY using strict settings.
7. **Reconcile staging** — Validate file counts, records, keys, and aggregates.
8. **Publish target data** — Execute the transactional MERGE or INSERT.
9. **Validate affected target records** — Reconcile final changes before commit where practical.
10. **Commit ingestion audit** — Commit the target changes and audit status together.
11. **Advance source checkpoint** — Acknowledge the successfully committed source range.
12. **Notify downstream consumers** — Trigger reporting and dependent pipelines.

Steps 8–10 represent a single transactional publication unit, not separate independently committing Airflow tasks.

### 8.2 Python ingestion framework pseudocode

```python
def ingest_batch(batch_id, manifest_path):
    with acquire_batch_lock(batch_id):
        if is_batch_committed(batch_id):
            # Recover an acknowledgement lost after the database committed.
            advance_source_checkpoint(batch_id)
            return "ALREADY_COMMITTED"

        try:
            initialize_attempt(batch_id)
            load_staging(manifest_path)
            validate_staging_schema()
            validate_staging_quality()
            reconcile_source_and_staging()

            with redshift_transaction() as tx:
                merge_into_target(tx)
                reconcile_target(tx)
                mark_batch_committed(tx, batch_id)

            advance_source_checkpoint(batch_id)
            return "SUCCESS"
        except Exception as error:
            rollback_if_active()
            record_failed_attempt(batch_id, error)
            raise
```

This is architectural pseudocode. The database connection lifecycle, distributed locking, exception classification, and checkpoint implementation must be supplied by the production framework.

## 9. Production monitoring and alerting

I would create a centralized ingestion dashboard covering operational metrics, data quality metrics, and business reconciliation metrics.

### Redshift ingestion monitoring

Illustrative daily dashboard; these are example values, not live metrics.

| Metric | Example value |
| --- | --- |
| Successful batches | 1,248 |
| Failed batches | 3 |
| Batch success rate | 99.76% |
| Source records | 125 million |
| Rejected records | 2,450 |
| Record rejection rate | 0.00196% |
| Duplicate records detected | 0 |
| Reconciliation failures | 2 |
| Average ingestion duration | 4 minutes 32 seconds |
| Data freshness lag | 8 minutes |

Track failed-batch trends over time alongside throughput, rejection rates and reconciliation failures.

### 9.1 Define alert thresholds

| Metric                     | Example alert threshold                  |
| -------------------------- | ---------------------------------------- |
| COPY failure               | Any unexpected failure                   |
| Missing mandatory file     | Any missing file                         |
| Duplicate business key     | Any violation                            |
| Rejected financial record  | Any rejected record                      |
| Noncritical rejection rate | Greater than 0.1%                        |
| Record count mismatch      | Unexplained difference greater than zero |
| Financial amount mismatch  | Outside approved tolerance               |
| Data freshness             | Greater than 30 minutes                  |
| Ingestion duration         | Greater than twice historical baseline   |
| Retry exhaustion           | All configured retries failed            |

Thresholds should be determined by the dataset's SLA, business criticality, and historical behavior rather than applying the same values to every pipeline.

I would export operational error information into persistent monitoring storage because Redshift system views have limited historical retention.

### 9.2 Example production failure notification

```text
CRITICAL: Redshift ingestion failure

Pipeline: daily_payments_ingestion
Target: finance.fact_payments
Batch ID: payments_20261209_010000

Expected records: 1,000,000
COPY query ID: 78902
Error code: 1209
Error: Invalid decimal value

Affected column: payment_amount
Affected file: payments_081.csv
Attempt: 3/3
Transaction status: ROLLED BACK
Target committed records from batch: 0

Action:
Investigate quarantined records,
correct source data and replay batch.
```

A useful notification contains sufficient context to allow an engineer to investigate the problem without manually navigating multiple monitoring systems.

## 10. Common production scenarios and solutions

| Scenario                                         | Root cause                              | Solution                                |
| ------------------------------------------------ | --------------------------------------- | --------------------------------------- |
| One invalid record causes a 100 GB load to fail  | Strict COPY with malformed source       | Validate upstream and quarantine        |
| COPY succeeds but records are missing            | Error tolerance or incorrect file scope | Reconcile counts and manifest           |
| Duplicate records after Airflow retry            | Non-idempotent append                   | Batch audit and MERGE                   |
| Parquet COPY fails                               | Incompatible file schema                | Normalize schema using Spark            |
| Target is empty after failed refresh             | TRUNCATE committed before COPY          | Stage and publish transactionally       |
| Source and target counts match but values differ | Transformation or conversion issue      | Aggregate and hash reconciliation       |
| Old CDC batch overwrites new values              | Missing version checks                  | Sequence-aware upserts                  |
| COPY reports Access Denied                       | IAM, KMS or bucket policy issue         | Correct permissions                     |
| COPY finishes but Airflow fails                  | Lost acknowledgement                    | Verify audit and transaction status     |
| Reconciliation fails against live source         | Inconsistent extraction boundary        | Snapshot or offset-based reconciliation |
| Same batch processed concurrently                | Missing concurrency control             | Batch ownership or distributed locking  |

## 11. Key design trade-offs

| Design decision            | Benefit                                   | Trade-off                              |
| -------------------------- | ----------------------------------------- | -------------------------------------- |
| Strict COPY                | Strong data integrity                     | Small errors can block large batches   |
| Tolerant COPY              | Higher ingestion availability             | Potential incomplete datasets          |
| Upstream validation        | Early detection and rich error metadata   | Additional compute cost                |
| Staging tables             | Isolation and safe retries                | Additional storage and processing      |
| MERGE-based ingestion      | Idempotent current-state upserts          | Update overhead and key validation     |
| Full record reconciliation | Strong correctness guarantees             | Expensive for large datasets           |
| Aggregate reconciliation   | Efficient for large datasets              | Can miss individual record differences |
| Large transactions         | Atomic publication                        | Longer locks and greater recovery cost |
| Smaller batches            | Faster recovery and reduced failure scope | More ingestion overhead                |

For high-volume pipelines, I would balance these trade-offs based on the data freshness SLA, source reliability, financial criticality, warehouse capacity, and acceptable recovery time.

The SQL examples use illustrative schemas and batch identifiers; they have not been executed against a live Redshift environment.

## 12. Interview-ready answer

If I were asked this question in a senior data engineering interview, I would answer:

> I troubleshoot Redshift ingestion failures by first classifying the failure into source data quality, schema compatibility, infrastructure, resource contention, or transaction-related issues.
>
> I use SYS_LOAD_HISTORY, SYS_LOAD_ERROR_DETAIL, SYS_QUERY_HISTORY, and, where appropriate, STL_LOAD_ERRORS to identify the failed COPY operation, problematic file, affected column, and error reason.
>
> For malformed records and data type mismatches, I prefer upstream validation using Spark or AWS Glue, maintain a rejected-record quarantine layer, and load validated records through strict COPY operations into Redshift staging tables.
>
> Redshift COPY is atomic and transactional. If a COPY operation fails, its uncommitted changes are rolled back. However, a client-side failure does not necessarily mean that the database transaction failed. Therefore, I always verify transaction outcomes before retrying.
>
> To make retries safe, I implement deterministic batch IDs, immutable S3 files, manifests, staging tables, ingestion audit records, and idempotent MERGE operations. I commit target changes and successful ingestion status in the same transaction.
>
> Finally, I perform multi-level reconciliation covering file counts, record counts, business keys, duplicate checks, financial aggregates, record hashes, and CDC offsets. Only after successful validation and commit do I advance source checkpoints and trigger downstream consumers.

**The fundamental principle is that a successful ingestion pipeline is not one that merely executes COPY successfully. It is one that guarantees completeness, correctness, recoverability, auditability, and idempotency even when failures occur.**
