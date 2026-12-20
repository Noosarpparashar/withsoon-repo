# What is partitioning in BigQuery, and how does it improve performance?

Partitioning is a data organization technique in which BigQuery divides a large table into smaller, logically independent segments called **partitions**, based on a partitioning column or the ingestion time of the data.

## 1. What is partitioning in BigQuery?

Instead of scanning an entire table, BigQuery can identify and scan only the partitions relevant to a query. This optimization is known as **partition pruning**.

Partitioning primarily helps with:

- Reducing the amount of data scanned.
- Reducing query execution costs under on-demand pricing.
- Improving query performance.
- Reducing compute resource consumption.
- Simplifying data retention and lifecycle management.
- Improving the predictability of query costs.
- Supporting incremental ingestion and historical backfills.

### Example: Non-partitioned vs partitioned table

Consider an e-commerce platform that generates 100 GB of transaction data every day.

| Parameter         | Value                    |
| ----------------- | ------------------------ |
| Daily data volume | 100 GB                   |
| Retention period  | 365 days                 |
| Total table size  | 36.5 TB                  |
| Query requirement | Transactions for one day |

[data-warehouse-diagram:bq-partition-introduction]

Consider the following query:

```sql
SELECT
    customer_id,
    SUM(order_amount) AS total_amount
FROM `project.sales.transactions`
WHERE transaction_date = DATE '2026-12-01'
GROUP BY customer_id;
```

If the table is not partitioned, BigQuery might need to scan the relevant columns across the entire table.

If the table is partitioned by `transaction_date`, BigQuery can eliminate all unrelated daily partitions before scanning the data.

[data-warehouse-diagram:bq-partition-scan-ratio]

This is a simplified example assuming uniform data distribution, equivalent selected columns, and no additional pruning or caching. A 365× reduction in scanned data does not necessarily translate into a 365× improvement in execution time because joins, aggregations, shuffle, scheduling, and other operations also influence query latency.

## 2. What are the different types of partitioning in BigQuery?

BigQuery supports three primary types of partitioning.

| Feature              | Ingestion-time                            | Time-unit column                             | Integer-range                         |
| -------------------- | ----------------------------------------- | -------------------------------------------- | ------------------------------------- |
| Partitioning basis   | Data arrival time                         | Date or time column                          | Integer column                        |
| Supported data types | System-generated timestamp                | DATE, TIMESTAMP, DATETIME                    | INT64                                 |
| Granularity          | Hour, day, month, year                    | Hour, day, month, year, depending on type    | Configurable numeric interval         |
| Late-arriving data   | Normally goes into arrival-time partition | Goes into corresponding event-time partition | Goes into corresponding numeric range |
| Partition expiration | Supported                                 | Supported                                    | Not supported                         |
| Typical use case     | Raw logs and staging                      | Business transactions                        | Numeric range-based analysis          |

The [partitioned-table overview](https://docs.cloud.google.com/bigquery/docs/partitioned-tables) describes these native strategies and partition decorators. The examples use placeholder project/dataset names and alternative table definitions; repeated CREATE TABLE statements are not a sequential deployment script. Clause-only examples belong inside a complete table definition. Amount sums assume a compatible currency or approved normalization; retain currency as a dimension for multi-currency finance data.

### 2.1. Ingestion-time partitioning

In ingestion-time partitioning, BigQuery automatically assigns records to partitions based on when BigQuery receives the data, rather than the actual event occurrence time.

BigQuery provides system-generated pseudocolumns:

| Pseudocolumn     | Description                                                               |
| ---------------- | ------------------------------------------------------------------------- |
| `_PARTITIONTIME` | UTC ingestion timestamp truncated to the partition boundary               |
| `_PARTITIONDATE` | UTC ingestion date, available for daily ingestion-time partitioned tables |

These columns do not need to be explicitly defined in the table schema.

#### Creating an ingestion-time partitioned table

```sql
CREATE TABLE `project.raw.application_logs`
(
    event_id STRING,
    event_timestamp TIMESTAMP,
    application_name STRING,
    log_level STRING,
    message STRING
)
PARTITION BY _PARTITIONDATE
OPTIONS (
    partition_expiration_days = 90,
    require_partition_filter = TRUE
);
```

#### Example: Data ingestion

| Event ID | Event occurrence date | Ingestion date | Destination partition |
| -------- | --------------------- | -------------- | --------------------- |
| E101     | Dec 1                 | Dec 1          | 20261201              |
| E102     | Dec 2                 | Dec 2          | 20261202              |
| E103     | Dec 1                 | Dec 3          | 20261203              |
| E104     | Dec 3                 | Dec 3          | 20261203              |

[data-warehouse-diagram:bq-partition-arrival-vs-event]

Notice that E103 occurred on December 1 but arrived on December 3.

#### Querying ingestion-time partitions

```sql
SELECT
    application_name,
    COUNT(*) AS error_count
FROM `project.raw.application_logs`
WHERE _PARTITIONDATE = DATE '2026-12-03'
  AND log_level = 'ERROR'
GROUP BY application_name;
```

Alternatively, use `_PARTITIONTIME`:

```sql
SELECT *
FROM `project.raw.application_logs`
WHERE _PARTITIONTIME >= TIMESTAMP '2026-12-01 00:00:00+00'
  AND _PARTITIONTIME <  TIMESTAMP '2026-12-04 00:00:00+00';
```

Pseudocolumns must be explicitly selected when their values are required in the output.

```sql
SELECT
    _PARTITIONTIME AS ingestion_partition,
    *
FROM `project.raw.application_logs`
WHERE _PARTITIONDATE = DATE '2026-12-03';
```

#### When should you use ingestion-time partitioning?

- Raw data ingestion layers.
- Application and infrastructure logs.
- Audit trails.
- Kafka or Pub/Sub ingestion pipelines.
- Source systems without reliable event timestamps.
- Monitoring which records arrived during a particular processing window.

#### Advantages and disadvantages

| Advantages                            | Disadvantages                                  |
| ------------------------------------- | ---------------------------------------------- |
| Simple automatic partition assignment | Arrival date may differ from business date     |
| No reliable source timestamp required | Historical analytics may scan extra partitions |
| Convenient ingestion monitoring       | Late-arriving events complicate reporting      |
| Easy arrival-based retention          | Backfills require careful partition handling   |

**Production consideration:** Ingestion-time partitioning is particularly useful for a raw or bronze layer, where the primary responsibility is to capture incoming data reliably.

For curated analytical tables, event-time partitioning is usually a better choice.

### 2.2. Time-unit column partitioning

Time-unit column partitioning organizes records using a date or timestamp column present in the table.

Supported data types include:

- `DATE`
- `TIMESTAMP`
- `DATETIME`

This is commonly used for analytical fact tables.

#### Creating a daily partitioned table

```sql
CREATE TABLE `project.sales.transactions`
(
    transaction_id STRING,
    customer_id INT64,
    transaction_date DATE,
    transaction_timestamp TIMESTAMP,
    product_id INT64,
    region STRING,
    order_amount NUMERIC
)
PARTITION BY transaction_date
OPTIONS (
    partition_expiration_days = 365,
    require_partition_filter = TRUE
);
```

BigQuery automatically determines the appropriate partition using `transaction_date`.

#### Example: Late-arriving records

Unlike ingestion-time partitioning, the late-arriving event goes into the December 1 partition.

Consequently, a query calculating December 1 sales can retrieve that event after it arrives without scanning the December 3 partition.

#### Supported time granularities

| Granularity | DATE | TIMESTAMP | DATETIME |
| ----------- | ---- | --------- | -------- |
| Hourly      | No   | Yes       | Yes      |
| Daily       | Yes  | Yes       | Yes      |
| Monthly     | Yes  | Yes       | Yes      |
| Yearly      | Yes  | Yes       | Yes      |

Time-unit column partitioning uses __NULL__ for null values and __UNPARTITIONED__ for dates outside the ordinary 1960-01-01 through 2159-12-31 partition range. These are storage categories, not automatic validation rejection. Monitor unexpected values separately.

#### A. Hourly partitioning

```sql
CREATE TABLE `project.analytics.clickstream`
(
    event_id STRING,
    user_id INT64,
    event_timestamp TIMESTAMP,
    event_type STRING
)
PARTITION BY TIMESTAMP_TRUNC(event_timestamp, HOUR);
```

Suitable for:

- High-volume clickstream data.
- Real-time application telemetry.
- Network monitoring.
- Short-retention event datasets.

#### B. Daily partitioning

```sql
PARTITION BY transaction_date
```

Or, for a timestamp column:

```sql
PARTITION BY TIMESTAMP_TRUNC(transaction_timestamp, DAY)
```

Suitable for:

- Sales transactions.
- Financial transactions.
- Daily business reporting.
- Incremental ETL processing.

Daily partitioning is a useful default for many large fact tables.

#### C. Monthly partitioning

```sql
PARTITION BY DATE_TRUNC(transaction_date, MONTH)
```

Suitable for historical datasets with moderate daily volumes, monthly financial reporting and longer retention periods.

#### D. Yearly partitioning

```sql
PARTITION BY DATE_TRUNC(transaction_date, YEAR)
```

Suitable for datasets with low daily volume and predominantly annual reporting requirements.

#### Business timezone consideration

A `TIMESTAMP` represents an absolute point in time. BigQuery's default time-partitioning boundaries are UTC.

Suppose an Indian financial transaction occurs at:

```text
India time: 2026-12-02 00:30:00 IST
UTC time:   2026-12-01 19:00:00 UTC
```

UTC-based daily partitioning places it in the December 1 partition. However, the business might consider it a December 2 transaction.

One solution is to materialize a business-date column during ingestion:

```sql
SELECT
    transaction_id,
    transaction_timestamp,
    DATE(
        transaction_timestamp,
        'Asia/Kolkata'
    ) AS business_date
FROM `project.raw.transactions`;
```

Then partition the curated table using:

```sql
PARTITION BY business_date
```

[data-warehouse-diagram:bq-partition-business-time]

This materializes the intended business-date key. It does not change TIMESTAMP UTC behavior or turn DATETIME into a timezone-aware type. Define the source timestamp interpretation and business cutoff explicitly.

### 2.3. Integer-range partitioning

Integer-range partitioning organizes data according to predefined numeric intervals.

It requires three parameters:

| Parameter | Description                     |
| --------- | ------------------------------- |
| Start     | Inclusive lower boundary        |
| End       | Exclusive upper boundary        |
| Interval  | Width of each numeric partition |

#### Creating an integer-range partitioned table

```sql
CREATE TABLE `project.analytics.customers`
(
    customer_id INT64,
    customer_name STRING,
    registration_date DATE,
    lifetime_value NUMERIC
)
PARTITION BY RANGE_BUCKET(
    customer_id,
    GENERATE_ARRAY(0, 1000000, 100000)
)
OPTIONS (
    require_partition_filter = TRUE
);
```

This defines ten regular numeric ranges.

### Integer-range partition structure

[data-warehouse-diagram:bq-partition-integer-ranges]

Each range includes its lower boundary and excludes its upper boundary.

Examples of partition assignment:

| Customer ID | Partition           |
| ----------- | ------------------- |
| 50,000      | 0–99,999            |
| 175,000     | 100,000–199,999     |
| 250,000     | 200,000–299,999     |
| 999,999     | 900,000–999,999     |
| 1,500,000   | `__UNPARTITIONED__` |
| -100        | `__UNPARTITIONED__` |
| NULL        | `__NULL__`          |

#### Querying integer-range partitions

```sql
SELECT
    customer_id,
    customer_name,
    lifetime_value
FROM `project.analytics.customers`
WHERE customer_id >= 200000
  AND customer_id < 400000;
```

Only the two overlapping numeric partitions need to be scanned.

#### When should you use integer-range partitioning?

- Workloads that frequently process numeric ID ranges.
- Numeric geographic or organizational codes with meaningful ranges.
- Batch processing of sequential identifiers.
- Datasets with a predictable numeric domain.

#### Limitations

Integer-range partitioning does not automatically extend the configured range as new identifiers arrive. Out-of-range records accumulate in `__UNPARTITIONED__`.

It also does not support automatic partition expiration.

For workloads dominated by individual customer or account ID lookups rather than range-based processing, clustering by ID may be more appropriate.

## 3. How would you select a partition column?

Selecting the right partition column is an architectural decision. An incorrect partitioning strategy can lead to unnecessary data scans, expensive queries, inefficient ingestion and increased metadata overhead.

### 3.1. Analyze common query patterns

The partition column should ideally be a column frequently used in restrictive `WHERE` conditions.

Consider an e-commerce transaction table with the following columns:

| Column              | Data type | Partition suitability                 |
| ------------------- | --------- | ------------------------------------- |
| transaction_id      | STRING    | Poor                                  |
| customer_id         | INT64     | Depends on access patterns            |
| transaction_date    | DATE      | Excellent for date-based reporting    |
| ingestion_timestamp | TIMESTAMP | Good for ingestion monitoring         |
| region              | STRING    | Unsupported as a native partition key |
| product_id          | INT64     | Depends on access patterns            |
| order_amount        | NUMERIC   | Poor                                  |

Suppose the query workload has the following distribution.

| Filter column | Illustrative share of queries |
| --- | --- |
| Transaction date | 85% |
| Customer ID | 60% |
| Region | 40% |
| Product ID | 25% |
| Ingestion timestamp | 10% |

Queries can filter on multiple columns, so percentages overlap.

In this case, a suitable design would be:

```sql
PARTITION BY transaction_date
CLUSTER BY customer_id, region, product_id
```

This optimizes both date-based filtering and more granular filtering within each date.

### 3.2. Consider data volume and partition granularity

Suppose the following tables exist in a data warehouse.

| Table              | Daily volume | Retention | Suggested partitioning    |
| ------------------ | ------------ | --------- | ------------------------- |
| Clickstream events | 2.4 TB       | 90 days   | Hourly                    |
| Transactions       | 100 GB       | 3 years   | Daily                     |
| Account activity   | 1 GB         | 5 years   | Monthly                   |
| Reference history  | 10 MB        | 10 years  | Yearly or clustering only |
| Product dimension  | 500 MB total | N/A       | No partitioning           |

The [clustering guide](https://docs.cloud.google.com/bigquery/docs/clustered-tables#when_to_cluster_or_partition_tables) suggests considering partition sizes around 10 GB or more for this combined design. It is a guideline, not a minimum: retention, query boundaries and incremental processing can justify smaller partitions.

For example, if a table receives 1 GB per day:

- Daily partition size: 1 GB.
- Monthly partition size: approximately 30 GB.
- Yearly partition size: approximately 365 GB.

Monthly partitioning combined with clustering on the date column may provide a better balance between metadata overhead and query performance.

### 3.3. Consider partition cardinality and retention

A partition strategy must remain sustainable as data grows.

For example, two years of hourly data would create approximately:

**365 × 2 × 24 = 17,520 hourly partitions.**

That exceeds BigQuery's standard limit of 10,000 regular partitions per table.

However, daily partitioning would create only approximately 730 partitions.

### Worked partition sizing example

[data-warehouse-diagram:bq-partition-sizing]

| Assumption or result | Value |
| --- | --- |
| Daily logical volume | 100 decimal GB |
| Retention | 365 days |
| Granularity | Daily |
| Populated regular partitions | Approximately 365 |
| Typical size per partition | 100 GB |
| Retained logical volume | 36.5 TB |
| Share of the 10,000-partition reference limit | 3.65% |

Assumes uniform ingestion and populated boundaries. Actual calendar months, skew, special partitions and delayed cleanup can affect the count and storage; 30-day months and 365-day years are planning approximations.

### 3.4. Consider late-arriving data and CDC

Suppose a transaction was created on December 1 and updated on December 10.

Potential partition columns are:

| Partition column                           | Original insert | Subsequent update               |
| ------------------------------------------ | --------------- | ------------------------------- |
| created_date                               | Dec 1           | Remains Dec 1                   |
| updated_date                               | Dec 1           | Moves to Dec 10                 |
| ingestion date in an append-only CDC table | Dec 1           | New change event arrives Dec 10 |

For a transaction fact table, I would generally prefer a stable business date such as `transaction_date`.

Partitioning a mutable current-state table by `updated_date` can cause records to move between partitions whenever updates occur. This can increase write overhead and complicate incremental processing.

However, an append-only CDC history table may benefit from partitioning by change-event date or ingestion date.

### 3.5. Consider data retention requirements

If the business requirement is to retain seven years of financial transactions, partitioning by the transaction date makes it easier to manage historical records.

If the requirement is to retain operational logs for 90 days after arrival, ingestion-time partitioning may be more appropriate.

### 3.6. Avoid unsuitable partition columns

Avoid choosing a partition column simply because it has high cardinality.

Other unsuitable characteristics include frequently changing values, unpredictable numeric ranges, excessive null values, heavily skewed data distributions and columns rarely used in filters.

BigQuery supports only one partitioning column per native partitioned table. The column must be a supported top-level scalar field.

[data-warehouse-diagram:bq-partition-stable-date]

For additional access dimensions, evaluate clustering. A stable partition date helps only when queries and lifecycle policies actually use it; it is not a uniqueness or security boundary.

## 4. How does partition pruning work internally?

Partition pruning is an optimization in which BigQuery excludes irrelevant partitions from the input scan.

Consider the following SQL:

```sql
SELECT
    region,
    SUM(order_amount) AS total_revenue
FROM `project.sales.transactions`
WHERE transaction_date >= DATE '2026-12-01'
  AND transaction_date <  DATE '2026-12-04'
GROUP BY region;
```

### Internal execution flow

[data-warehouse-diagram:bq-partition-read-flow]

Internally, BigQuery performs the following operations:

1. Parses and validates the SQL statement.
2. Identifies predicates that apply to the partitioning column.
3. Evaluates which partitions can contain matching records.
4. Excludes unrelated partitions from the scan.
5. Distributes the remaining scan work across execution resources.
6. Applies column projection, remaining filters and aggregations.
7. Returns the final result.

Pruning happens at the storage scan level. It is fundamentally different from reading all records and discarding them afterward.

### 4.1. Queries that support partition pruning

**Example A: Direct equality**

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date = DATE '2026-12-01';
```

Only the corresponding daily partition is required.

**Example B: Date range**

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date >= DATE '2026-12-01'
  AND transaction_date <  DATE '2026-12-08';
```

Seven daily partitions are required.

**Example C: Constant expression**

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date >= DATE_SUB(
    CURRENT_DATE(),
    INTERVAL 7 DAY
)
AND transaction_date < CURRENT_DATE();
```

This selects the previous seven completed calendar days and supports pruning.

**Example D: Multiple specific partitions**

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date IN (
    DATE '2026-12-01',
    DATE '2026-12-05',
    DATE '2026-12-10'
);
```

Only the three specified date partitions are relevant.

### 4.2. Queries that prevent or reduce partition pruning

**Problem A: No partition filter**

```sql
SELECT *
FROM `project.sales.transactions`
WHERE customer_id = 12345;
```

BigQuery cannot eliminate partitions based on transaction date.

If `require_partition_filter` is enabled, the query is rejected instead.

**Problem B: Dynamic subquery**

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date = (
    SELECT MAX(processing_date)
    FROM `project.control.pipeline_metadata`
);
```

The filter depends on another table's data. BigQuery generally cannot use this dynamic value for partition pruning at scan planning time.

A safer implementation is to retrieve the processing date separately and pass it as a query parameter:

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date = @processing_date;
```

This approach is useful for orchestration: retrieve and validate one intended DATE, bind processing_date as a typed query parameter, and retain it with the run identity so retries process the same scope. A parameter name alone does not supply its value.

**Problem C: Arithmetic on an integer partition column**

```sql
SELECT *
FROM `project.analytics.customers`
WHERE customer_id + 1 BETWEEN 30 AND 50;
```

BigQuery does not support integer-range pruning through such transformations.

Rewrite the predicate as:

```sql
SELECT *
FROM `project.analytics.customers`
WHERE customer_id BETWEEN 29 AND 49;
```

**Problem D: OR conditions involving unrelated columns**

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date = DATE '2026-12-01'
   OR customer_id = 12345;
```

The customer may have transactions in any partition. Therefore, BigQuery cannot safely restrict the scan to December 1.

**Problem E: Unsupported transformations**

```sql
SELECT *
FROM `project.sales.transactions`
WHERE FORMAT_DATE(
    '%Y-%m',
    transaction_date
) = '2026-12';
```

A safer formulation is:

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date >= DATE '2026-12-01'
  AND transaction_date <  DATE '2027-01-01';
```

The [partition-query guide](https://docs.cloud.google.com/bigquery/docs/querying-partitioned-tables) describes constant predicates, eligible functions and integer-range restrictions. FORMAT_DATE is shown as a pattern to verify rather than a universal guarantee of failed pruning. Prefer the explicit range and validate the actual predicate with a dry run.

### 4.3. Streaming data and the __UNPARTITIONED__ partition

Recently streamed records may temporarily reside in write-optimized storage before being assigned to their final partitions.

For an ingestion-time partitioned table, these records can have null pseudocolumn values.

Consequently, a query such as:

```sql
SELECT *
FROM `project.raw.application_logs`
WHERE _PARTITIONDATE = CURRENT_DATE();
```

may exclude recently buffered records.

To include buffered records:

```sql
SELECT *
FROM `project.raw.application_logs`
WHERE _PARTITIONDATE = CURRENT_DATE()
   OR _PARTITIONDATE IS NULL;
```

[data-warehouse-diagram:bq-partition-streaming-buffer]

Additional business-time filtering may be needed to ensure buffered records belong to the intended reporting period. OR _PARTITIONDATE IS NULL adds all matching buffered records, not an assurance that they arrived today or belong to today's event window. Use an explicit arrival timestamp if that is the business requirement.

This is particularly important for near-real-time dashboards.

### 4.4. How much performance improvement can partition pruning provide?

Assume a table contains 365 daily partitions, each with 100 GB of logical data.

| Selected range | Estimated decimal payload |
| --- | --- |
| Full 365-day year | 36.5 TB |
| 90 days | 9 TB |
| 30 days | 3 TB |
| 7 days | 700 GB |
| 1 day | 100 GB |

[data-warehouse-diagram:bq-partition-scan-window]

Assumes equal daily volumes and scanning all columns without additional optimizations.

Under on-demand pricing, reduced scanned bytes generally translate into lower analysis charges.

Under capacity-based pricing, reduced scan work can decrease slot consumption and improve workload throughput. However, committed capacity charges do not necessarily decrease immediately.

## 5. What is a partition decorator?

A partition decorator is a syntax that allows BigQuery operations to reference a specific partition directly.

The syntax is:

```text
table_name$partition_id
```

For example:

```text
transactions$20261201
```

This references the daily partition for December 1, 2026.

[data-warehouse-diagram:bq-partition-decorator]

### 5.1. Partition decorator formats

| Partition type | Format         | Example             |
| -------------- | -------------- | ------------------- |
| Hourly         | YYYYMMDDHH     | `events$2026120114` |
| Daily          | YYYYMMDD       | `events$20261201`   |
| Monthly        | YYYYMM         | `events$202612`     |
| Yearly         | YYYY           | `events$2026`       |
| Integer range  | Starting value | `customers$200000`  |

### 5.2. Loading data into a specific partition

Suppose you want to load historical data for December 1.

```bash
bq load \
  --source_format=PARQUET \
  'project:sales.transactions$20261201' \
  'gs://sales-bucket/2026/12/01/*.parquet'
```

This explicitly targets the December 1 partition.

For ingestion-time partitioning, this can override normal arrival-time placement, making historical backfills easier.

For time-unit column partitioning and integer-range partitioning, the incoming records must correspond to the specified partition.

For example, a record with `transaction_date = '2026-12-02'` cannot be loaded into the December 1 time-unit partition using its decorator.

### 5.3. Replacing a specific partition

Consider a scenario where an ETL job generated incorrect revenue figures for December 1.

Rather than rebuilding the entire table, you can replace the affected partition.

```bash
bq load \
  --replace \
  --source_format=PARQUET \
  'project:sales.transactions$20261201' \
  'gs://sales-bucket/corrected/2026/12/01/*.parquet'
```

The targeted partition is overwritten without replacing unrelated partitions.

[data-warehouse-diagram:bq-partition-overwrite]

### 5.4. Copying a specific partition

```bash
bq cp \
  'project:sales.transactions$20261201' \
  'project:backup.transactions_20261201'
```

This copies the selected partition into a separate backup table, subject to BigQuery copy-job requirements.

### 5.5. Deleting a specific partition

```bash
bq rm -t \
  'project:sales.transactions$20261201'
```

This targets the specified partition rather than the entire table.

The [partitioned loading guide](https://docs.cloud.google.com/bigquery/docs/load-data-partitioned-tables) explains matching data to column/range decorators. Decorators support targeted loading, replacement and recovery operations. The copy and delete commands are illustrative documentation, not actions performed on any BigQuery project. Confirm source/destination compatibility and the exact partition identity before operational use.

**Production consideration:** Always quote decorated table names in shell commands. Otherwise, the shell may interpret the `$` symbol as variable substitution.

For partition replacement, validate the incoming data's completeness, schema, partition boundaries and record counts before overwriting production data.

## 6. What is partition expiration?

Partition expiration is a lifecycle management feature that automatically expires individual time-based partitions after a configured retention period.

This eliminates the need to schedule separate deletion jobs for ordinary time-based data retention.

### 6.1. Creating a table with partition expiration

```sql
CREATE TABLE `project.raw.application_logs`
(
    log_id STRING,
    event_timestamp TIMESTAMP,
    message STRING
)
PARTITION BY DATE(event_timestamp)
OPTIONS (
    partition_expiration_days = 90
);
```

Every ordinary daily partition has an expiration period of 90 days.

### 6.2. How is expiration calculated?

Expiration is calculated using the partition's UTC boundary, not the time when an individual record was inserted.

For example, assume partition expiration is three days.

| Partition  | Expiration time (UTC) |
| ---------- | --------------------- |
| December 1 | December 4, 00:00     |
| December 2 | December 5, 00:00     |
| December 3 | December 6, 00:00     |
| December 4 | December 7, 00:00     |

### Rolling three-day retention

[data-warehouse-diagram:bq-partition-expiration]

Expiration is based on partition age. Physical deletion may occur asynchronously.

### 6.3. Updating partition expiration

```sql
ALTER TABLE `project.raw.application_logs`
SET OPTIONS (
    partition_expiration_days = 180
);
```

To remove partition expiration:

```sql
ALTER TABLE `project.raw.application_logs`
SET OPTIONS (
    partition_expiration_days = NULL
);
```

### 6.4. Dataset-level default expiration

You can configure a default partition expiration at the dataset level.

```sql
ALTER SCHEMA `project.raw`
SET OPTIONS (
    default_partition_expiration_days = 90
);
```

Tables created with an explicit partition expiration can override this default. Changing a dataset default does not retrofit existing table expiration settings; inspect and update existing tables deliberately.

### 6.5. Partition expiration vs table expiration

| Feature               | Partition expiration         | Table expiration             |
| --------------------- | ---------------------------- | ---------------------------- |
| Scope                 | Individual partitions        | Entire table                 |
| Retention model       | Rolling retention            | Fixed table lifetime         |
| Table schema remains  | Yes                          | No                           |
| Typical use case      | Logs and transaction history | Temporary and staging tables |
| Integer-range support | No                           | Yes                          |

If table expiration is configured to occur before partition expiration, the entire table is deleted according to its table expiration setting.

### 6.6. What happens to historical backfills?

Consider the following situation:

- Current date: December 12, 2026.
- Partition retention: 90 days.
- A backfill contains transactions from January 1, 2026.

The historical partition is already older than the configured retention period. BigQuery can expire it immediately after the data is written.

Therefore, before executing historical backfills, verify that the target table's retention policy allows the requested dates.

### 6.7. Production considerations

Reducing retention from 365 days to 90 days can immediately expire older existing partitions. Physical deletion is asynchronous, and deleted data may remain temporarily under Time Travel and Fail-safe policies.

Integer-range partitioned tables do not support partition expiration. Their retention must be managed using another mechanism.

The [audit-log documentation](https://docs.cloud.google.com/bigquery/docs/reference/auditlogs) specifically states that partition expirations do not generate TableDataChange entries. Do not treat this as absence of all lifecycle-related logs: whole-table expiration has different system events. Maintain independent retention inventories and archive/recovery records where required.

An example production retention policy could be:

| Data layer                | Partitioning    | Illustrative retention |
| ------------------------- | --------------- | ---------------------- |
| Raw application logs      | Ingestion date  | 30 days                |
| Raw CDC events            | Ingestion date  | 90 days                |
| Curated transaction facts | Business date   | 7 years                |
| Aggregated daily KPIs     | Business date   | 10 years               |
| Temporary processing      | Processing date | 7 days                 |

Actual retention should be determined by business requirements, recovery requirements and applicable regulations.

## 7. What is the require partition filter option?

The `require_partition_filter` option forces queries to include a predicate eligible for partition elimination.

Its primary purpose is to prevent accidental expensive full-table scans.

### 7.1. Enabling require partition filter

During table creation:

```sql
CREATE TABLE `project.sales.transactions`
(
    transaction_id STRING,
    customer_id INT64,
    transaction_date DATE,
    order_amount NUMERIC
)
PARTITION BY transaction_date
OPTIONS (
    require_partition_filter = TRUE
);
```

For an existing partitioned table:

```sql
ALTER TABLE `project.sales.transactions`
SET OPTIONS (
    require_partition_filter = TRUE
);
```

### 7.2. Query without a partition filter

```sql
SELECT *
FROM `project.sales.transactions`;
```

BigQuery rejects this query with an error indicating that a partition-elimination filter is required.

### 7.3. Query with a valid partition filter

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date = DATE '2026-12-01';
```

This query satisfies the partition-filter requirement; ordinary IAM, syntax, quota and execution checks still apply.

### 7.4. Query with a non-partition column filter

```sql
SELECT *
FROM `project.sales.transactions`
WHERE customer_id = 10001;
```

This query is rejected because `customer_id` is not the partition column.

### 7.5. Query with multiple filters

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date >= DATE '2026-12-01'
  AND customer_id = 10001;
```

This query satisfies the partition filter requirement.

### 7.6. Does require partition filter guarantee a low-cost query?

**No.**

Consider:

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date >= DATE '1900-01-01';
```

This query contains a valid partition predicate, but it may scan almost every ordinary date partition.

[data-warehouse-diagram:bq-partition-filter-guardrail]

Therefore, require_partition_filter is a guardrail, not a query budget mechanism.

For stronger cost controls, combine it with query byte limits, dry runs, monitoring, pre-aggregated reporting tables and appropriately bounded BI dashboard filters.

### 7.7. How does it affect views?

The [partition management guide](https://docs.cloud.google.com/bigquery/docs/managing-partitioned-tables#require-filter) explains filter requirements, view behavior and expiration. Ensure the supported query or view path provides an eligible underlying partition predicate.

For example, create a view that exposes only the latest 30 calendar days, including today:

```sql
CREATE VIEW `project.reporting.recent_transactions` AS
SELECT
    transaction_id,
    customer_id,
    transaction_date,
    order_amount
FROM `project.sales.transactions`
WHERE transaction_date >= DATE_SUB(
    CURRENT_DATE(),
    INTERVAL 29 DAY
)
AND transaction_date <= CURRENT_DATE();
```

A reporting user can query this view without manually specifying the same date filter because the view already contains it.

## 8. What are the disadvantages of creating too many small partitions?

Partitioning improves performance only when its granularity is appropriate. Excessive partitioning can introduce problems of its own.

### 8.1. Increased metadata overhead

BigQuery maintains metadata for partitions to support query planning, storage management and pruning.

As partition count increases, the amount of metadata also increases.

Consider a table receiving 24 GB every day with one year of retention.

| Granularity | Number of partitions | Average size         |
| ----------- | -------------------- | -------------------- |
| Hourly      | 8,760                | 1 GB                 |
| Daily       | 365                  | 24 GB                |
| Monthly     | 12                   | Approximately 730 GB |
| Yearly      | 1                    | 8.76 TB              |

All four strategies store approximately the same amount of data. However, hourly partitioning requires metadata for 24 times as many partitions as daily partitioning.

### 8.2. Increased query planning overhead

For queries spanning a large date range, the query planner may need to evaluate many partition boundaries and storage descriptors.

For example, a query scanning 180 days of data might involve:

| Partition granularity | Approximate partitions involved |
| --------------------- | ------------------------------- |
| Hourly                | 4,320                           |
| Daily                 | 180                             |
| Monthly               | 6–7                             |

More partitions do not automatically mean a slower query. However, excessive fragmentation and metadata processing may reduce the expected performance benefits.

### 8.3. BigQuery partition limits

According to the current BigQuery quota documentation:

| Limit                                                       | Maximum |
| ----------------------------------------------------------- | ------- |
| Regular partitions per table                                | 10,000  |
| Partitions modified by a single query or load job           | 4,000   |
| Possible integer partition ranges                           | 10,000  |
| Daily partition modifications for ingestion-time tables     | 11,000  |
| Daily partition modifications for column-partitioned tables | 30,000  |

The [quota reference](https://docs.cloud.google.com/bigquery/quotas#partitioned_tables) distinguishes 10,000 table partitions, 4,000 partitions per query/load job, and the 11,000/30,000 daily modification allowances. DML and streaming are excluded from those daily modification counts; this is not an exemption from all job, metadata-update or DML limits.

With continuous streaming, a table may temporarily exceed the regular partition limit because partition extraction is asynchronous. Such a state is unsupported and can degrade storage management and cause subsequent jobs that add partitions to fail.

### 8.4. Inefficient ingestion and backfills

Suppose a table uses hourly partitioning and needs a one-year historical backfill.

**365 × 24 = 8,760 hourly partitions.**

[data-warehouse-diagram:bq-partition-backfill-limits]

A single applicable load/query job cannot modify all 8,760 hourly partitions.

The historical load must be split across multiple jobs.

With daily partitioning, the same period contains approximately 365 partitions and is substantially easier to manage within the partition-count limit for a job.

### 8.5. Reduced clustering effectiveness

BigQuery uses adaptive storage blocks within each partition.

If partitions are very small, there may be insufficient data within each partition for clustering to provide significant additional block pruning.

For example:

```text
Daily data volume: 2 GB

Hourly partition size: approximately 83 MB
Monthly partition size: approximately 60 GB
```

Clustering within very small hourly partitions may produce little benefit compared with clustering within larger monthly partitions.

### 8.6. Partition skew

Consider an integer-range partitioned transaction table.

[data-warehouse-diagram:bq-partition-skew]

| Configured customer range | Illustrative size |
| --- | --- |
| 0–99,999 | 5 GB |
| 100,000–199,999 | 8 GB |
| 200,000–299,999 | 500 GB |
| 300,000–399,999 | 12 GB |
| 400,000–499,999 | 6 GB |

Equal numeric intervals do not guarantee equal data volumes.

A disproportionately large partition can reduce pruning effectiveness for queries targeting that range.

Unlike a traditional MPP distribution key, however, a BigQuery table partition is not permanently assigned to a single worker. A large partition can still be scanned by multiple execution slots in parallel.

### 8.7. Increased operational complexity

Too many partitions complicate monitoring, data quality validation, historical reconciliation, partition replacement, retention management and incident recovery.

The solution is generally to choose a coarser partition granularity and combine it with clustering.

## 9. Partitioning vs clustering in BigQuery

This is an important interview follow-up.

Partitioning and clustering address different levels of data elimination.

### Partition pruning and block pruning

[data-warehouse-diagram:bq-partition-cluster-combined]

Conceptual example. Actual storage blocks have adaptive sizes and may contain overlapping clustering value ranges.

| Feature                   | Partitioning                    | Clustering                                        |
| ------------------------- | ------------------------------- | ------------------------------------------------- |
| Organization              | Divides a table into partitions | Organizes data into sorted storage blocks         |
| Number of columns         | One                             | Up to four                                        |
| Optimization              | Partition pruning               | Block pruning                                     |
| Granularity               | Coarse                          | Fine                                              |
| Expiration                | Supported for time partitions   | Not independently supported                       |
| Pre-query scan estimation | More predictable                | Final scan volume can depend on runtime pruning   |
| Best suited for           | Date and range filtering        | Selective filtering on frequently queried columns |

### Combining partitioning and clustering

```sql
CREATE TABLE `project.sales.fact_transactions`
(
    transaction_id STRING,
    transaction_date DATE,
    customer_id INT64,
    region STRING,
    product_id INT64,
    order_amount NUMERIC
)
PARTITION BY transaction_date
CLUSTER BY customer_id, region, product_id
OPTIONS (
    require_partition_filter = TRUE
);
```

Query:

```sql
SELECT
    SUM(order_amount) AS revenue
FROM `project.sales.fact_transactions`
WHERE transaction_date = DATE '2026-12-01'
  AND customer_id = 12345
  AND region = 'INDIA';
```

BigQuery can first eliminate irrelevant dates, then eliminate storage blocks unlikely to contain the requested customer and region, and finally read the necessary columns.

Clustering column order matters. In this example, filtering by `customer_id`, the leading clustering column, is especially useful.

## 10. How would you monitor partitioned tables in production?

### 10.1. Inspect partition metadata

BigQuery exposes partition metadata through:

```text
INFORMATION_SCHEMA.PARTITIONS
```

For example:

```sql
SELECT
    table_name,
    partition_id,
    total_rows,
    ROUND(
        total_logical_bytes / POW(1024, 3),
        2
    ) AS logical_size_gib,
    last_modified_time,
    storage_tier
FROM `project.sales.INFORMATION_SCHEMA.PARTITIONS`
WHERE table_name = 'transactions'
ORDER BY partition_id DESC;
```

Example output:

| Partition ID | Rows        | Size (GiB) | Storage tier |
| ------------ | ----------- | ---------- | ------------ |
| 20261211     | 125,000,000 | 98.5       | ACTIVE       |
| 20261210     | 120,000,000 | 95.1       | ACTIVE       |
| 20261209     | 118,000,000 | 92.3       | ACTIVE       |
| 20261208     | 1,000,000   | 0.8        | ACTIVE       |

The December 8 partition is unusually small relative to these example days, so check expected source volume, completeness, retention and late arrival before concluding that ingestion failed. PARTITIONS can report more than one storage-tier row per partition; aggregate appropriately and do not infer all data-changing operations solely from last_modified_time.

### 10.2. Monitor partition count

```sql
SELECT
    table_name,
    COUNT(DISTINCT partition_id) AS partition_count,
    ROUND(
        SUM(total_logical_bytes) / POW(1024, 4),
        2
    ) AS total_size_tib
FROM `project.sales.INFORMATION_SCHEMA.PARTITIONS`
WHERE partition_id IS NOT NULL
  AND partition_id NOT IN (
      '__NULL__',
      '__UNPARTITIONED__'
  )
GROUP BY table_name
ORDER BY partition_count DESC;
```

Example alerting policy:

| Partition count | Status               |
| --------------- | -------------------- |
| Below 7,000     | Normal               |
| 7,000–7,999     | Monitor growth       |
| 8,000–8,999     | Warning              |
| 9,000–9,999     | Critical             |
| 10,000          | System limit reached |

These are illustrative operational thresholds rather than built-in BigQuery alert levels.

### 10.3. Identify tables with too many small partitions

```sql
SELECT
    table_name,
    COUNT(DISTINCT partition_id) AS partition_count,
    ROUND(
        SAFE_DIVIDE(
            SUM(total_logical_bytes),
            COUNT(DISTINCT partition_id)
        ) / POW(1024, 3),
        2
    ) AS avg_partition_size_gib
FROM `project.sales.INFORMATION_SCHEMA.PARTITIONS`
WHERE partition_id IS NOT NULL
  AND partition_id NOT IN (
      '__NULL__',
      '__UNPARTITIONED__'
  )
GROUP BY table_name
HAVING avg_partition_size_gib < 10
ORDER BY partition_count DESC;
```

Use this as a diagnostic report, not an automatic redesign instruction. The query threshold is 10 GiB, while the earlier heuristic is expressed in approximate decimal GB. They are different units, and neither is an eligibility rule.

### 10.4. Identify null and unpartitioned data

```sql
SELECT
    table_name,
    partition_id,
    total_rows,
    total_logical_bytes
FROM `project.sales.INFORMATION_SCHEMA.PARTITIONS`
WHERE partition_id IN (
    '__NULL__',
    '__UNPARTITIONED__'
);
```

Potential root causes include:

- Missing business timestamps.
- Incorrectly parsed dates.
- Invalid numeric range values.
- Incorrect source transformations.
- Temporarily buffered streaming data.

The metadata view provides partition-level row counts, storage information and modification timestamps.

### 10.5. Monitor query scan volume and slot usage

Use `INFORMATION_SCHEMA.JOBS_BY_PROJECT` to identify expensive queries.

```sql
SELECT
    job_id,
    user_email,
    creation_time,
    TIMESTAMP_DIFF(
        end_time,
        start_time,
        SECOND
    ) AS execution_seconds,
    ROUND(
        total_bytes_processed / POW(1024, 3),
        2
    ) AS processed_gib,
    ROUND(
        total_bytes_billed / POW(1024, 3),
        2
    ) AS billed_gib,
    total_slot_ms,
    query
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 7 DAY
)
AND job_type = 'QUERY'
AND statement_type = 'SELECT'
AND state = 'DONE'
AND error_result IS NULL
AND cache_hit = FALSE
ORDER BY total_bytes_processed DESC
LIMIT 50;
```

Replace region-us with the actual workload location. The query below reports successful uncached SELECT jobs across the project; scope by labels, normalized query hashes or referenced tables for a particular workload. A multi-table job's bytes are not automatically attributable to one table.

Use these results to identify queries that scan unusually large amounts of data, miss expected filters or consume excessive compute resources.

### 10.6. Validate partition pruning using dry runs

A dry run estimates the amount of data a query will process without executing it.

```bash
bq query \
  --use_legacy_sql=false \
  --dry_run \
  'SELECT SUM(order_amount)
   FROM `project.sales.transactions`
   WHERE transaction_date = DATE "2026-12-01"'
```

You can also use the Python BigQuery client. The next examples share client and query variables; set the job location to match the dataset and bind any required parameters before submission.

```python
from google.cloud import bigquery

client = bigquery.Client(location="US")  # Match the actual dataset location.
query = """
SELECT SUM(order_amount)
FROM `project.sales.transactions`
WHERE transaction_date = DATE '2026-12-01'
"""
job_config = bigquery.QueryJobConfig(
    dry_run=True,
    use_query_cache=False,
)
job = client.query(query, job_config=job_config)
print("Estimated bytes:", job.total_bytes_processed)
```

### 10.7. Prevent expensive queries with maximum bytes billed

```python
# Uses client and query from the preceding example.
job_config = bigquery.QueryJobConfig(
    maximum_bytes_billed=100 * 1024**3,
    use_query_cache=False,
)
job = client.query(query, job_config=job_config)
result = job.result()
```

Under on-demand pricing, this prevents a query from executing if its estimated billed bytes exceed the configured limit of 100 GiB.

[data-warehouse-diagram:bq-partition-budget-controls]

This complements the required partition filter setting. The budget code actually submits the query when run; the dry-run example only estimates it. Neither example was executed against a BigQuery project here.

## 11. How would you implement partitioning in a production data engineering pipeline?

Consider an e-commerce platform with:

| Requirement              | Value                  |
| ------------------------ | ---------------------- |
| Daily transaction volume | 200 GB                 |
| CDC event volume         | 50 GB/day              |
| Historical retention     | 3 years                |
| Dashboard refresh SLA    | 15 minutes             |
| Late-arriving events     | Up to 7 days           |
| Primary query filters    | Date, customer, region |

### 11.1. Proposed architecture

[data-warehouse-diagram:bq-partition-production-platform]

### 11.2. Create the curated transaction table

```sql
CREATE TABLE `project.curated.fact_transactions`
(
    transaction_id STRING NOT NULL,
    transaction_date DATE NOT NULL,
    transaction_timestamp TIMESTAMP,
    customer_id INT64,
    region STRING,
    product_id INT64,
    order_amount NUMERIC,
    updated_at TIMESTAMP,
    ingestion_timestamp TIMESTAMP
)
PARTITION BY transaction_date
CLUSTER BY customer_id, region
OPTIONS (
    partition_expiration_days = 1096,
    require_partition_filter = TRUE,
    description = 'Curated transaction fact table'
);
```

The 1,096-day duration is an illustrative three-year approximation, not a prescribed retention period or exactly three calendar years. Confirm the approved lifecycle before enabling it. Expiration follows partition age rather than late-record arrival and can leave retained recovery bytes after current-data deletion.

The partitioning strategy provides approximately 1,096 daily partitions when each date is populated, with an average partition size of 200 GB.

This is comfortably below the partition count limit.

### 11.3. Handle incremental data using partition-aware MERGE

Assume that a staging table contains full-image transaction upserts for the previous seven completed business dates.

A partition-aware `MERGE` can restrict the target scan.

```sql
MERGE `project.curated.fact_transactions` AS target

USING (
    SELECT *
    FROM `project.staging.transactions_incremental`
    WHERE transaction_date >= DATE_SUB(
        @run_date,
        INTERVAL 7 DAY
    )
    AND transaction_date < @run_date

    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY transaction_id
        ORDER BY updated_at DESC,
                 ingestion_timestamp DESC
    ) = 1
) AS source

ON target.transaction_id = source.transaction_id

AND target.transaction_date = source.transaction_date

AND target.transaction_date >= DATE_SUB(
    @run_date,
    INTERVAL 7 DAY
)

AND target.transaction_date < @run_date

WHEN MATCHED
AND source.updated_at >= target.updated_at
THEN UPDATE SET
    transaction_timestamp = source.transaction_timestamp,
    customer_id = source.customer_id,
    region = source.region,
    product_id = source.product_id,
    order_amount = source.order_amount,
    updated_at = source.updated_at,
    ingestion_timestamp = source.ingestion_timestamp

WHEN NOT MATCHED THEN
INSERT (
    transaction_id,
    transaction_date,
    transaction_timestamp,
    customer_id,
    region,
    product_id,
    order_amount,
    updated_at,
    ingestion_timestamp
)
VALUES (
    source.transaction_id,
    source.transaction_date,
    source.transaction_timestamp,
    source.customer_id,
    source.region,
    source.product_id,
    source.order_amount,
    source.updated_at,
    source.ingestion_timestamp
);
```

The explicit target date predicate enables BigQuery to restrict relevant target partitions rather than scanning the entire historical table. Partition pruning in `MERGE` also depends on its join and clause structure.

### Production caveats

This simplified example assumes globally source-scoped transaction IDs, immutable transaction dates and complete row images. Validate non-null updated_at values in both source and target, and reject conflicting ties before ranking: ROW_NUMBER over equal timestamps is not a deterministic conflict-resolution protocol. A timestamp comparison alone does not establish reliable CDC causal order.

If a transaction created two years ago is updated today, it will not be handled by the seven-day event-date window.

A production CDC implementation should identify affected historical dates from the incoming CDC events and process those partitions separately.

A production protocol needs source sequence/log-position comparisons in both source ranking and target updates, delete handling with tombstone/version protection, coordinated writers and replay-safe commits. A larger source sequence must not be replaced by an old replay. Equal timestamps with different payloads require explicit conflict handling. If the partition key changes, process the old and new partitions.

[data-warehouse-diagram:bq-partition-incremental-scope]

### 11.4. Potential scan reduction

Assuming 200 decimal GB/day and the same 1,096-day retention used by the DDL:

| Approach                   | Potential scan volume |
| -------------------------- | --------------------- |
| Scan full historical table | 219.2 TB              |
| Scan last 30 days          | 6 TB                  |
| Scan last 7 days           | 1.4 TB                |
| Scan one affected day      | 200 GB                |

A seven-day partition-aware operation could reduce the relevant historical scan volume by approximately 99.36%, assuming equivalent columns and no other optimizations.

## 12. How would you convert an existing non-partitioned table into a partitioned table?

BigQuery does not support directly adding a partitioning strategy to an existing non-partitioned table.

Instead, create a new partitioned table and migrate the data.

[data-warehouse-diagram:bq-partition-migration]

### Step 1: Create and populate the new table

```sql
CREATE TABLE `project.sales.transactions_partitioned`
PARTITION BY transaction_date
CLUSTER BY customer_id, region
AS
SELECT *
FROM `project.sales.transactions_original`;
```

### Step 2: Validate the migrated data

Compare:

- Total record counts.
- Record counts by transaction date.
- Revenue totals.
- Primary business key uniqueness.
- Null partition key counts.
- Minimum and maximum transaction dates.
- Representative query results.

### Step 3: Catch up changes during migration

If the original continues receiving writes, capture a consistent initial snapshot and a recoverable change watermark, then replay inserts, updates and deletes after it. Dual writing requires failure reconciliation; it is not automatically atomic. Match source scope and cutoffs during validation, and make every backfill/replay publication idempotent.

### Step 4: Enable production guardrails

```sql
ALTER TABLE `project.sales.transactions_partitioned`
SET OPTIONS (
    require_partition_filter = TRUE
);
```

Configure expiration only after confirming that historical data outside the retention window can safely be expired.

### Step 5: Redirect downstream workloads

Update reporting views, ETL jobs, BI dashboards and analytical applications to reference the new table.

Also recreate or validate permissions, policy tags, row access policies, descriptions and other governance metadata as necessary.

### Step 6: Retain a rollback strategy

Keep the original table for an approved rollback period before removing it.

For very large historical tables, batch the migration into bounded date ranges to remain within applicable per-job partition limits.

## 13. Partitioning vs table sharding

Another common interview follow-up is why BigQuery recommends partitioning rather than creating separate daily tables.

### Table sharding approach

```text
transactions_20261201
transactions_20261202
transactions_20261203
transactions_20261204
```

Query using a wildcard:

```sql
SELECT *
FROM `project.sales.transactions_*`
WHERE _TABLE_SUFFIX BETWEEN '20261201'
                        AND '20261204';
```

### Partitioning approach

```text
transactions
    ├── Partition 20261201
    ├── Partition 20261202
    ├── Partition 20261203
    └── Partition 20261204
```

Query:

```sql
SELECT *
FROM `project.sales.transactions`
WHERE transaction_date >= DATE '2026-12-01'
  AND transaction_date <  DATE '2026-12-05';
```

| Feature                | Table sharding            | Partitioning                     |
| ---------------------- | ------------------------- | -------------------------------- |
| Logical tables         | Multiple                  | One                              |
| Schema management      | Per table                 | Centralized                      |
| Metadata overhead      | Higher                    | Generally lower                  |
| Query interface        | Wildcard tables           | Standard partition predicates    |
| Access management      | Potentially per table     | Centralized table governance     |
| Retention management   | Multiple table lifecycles | Native time-partition expiration |
| Operational complexity | Higher                    | Lower                            |

[data-warehouse-diagram:bq-partition-shards]

BigQuery recommends partitioned tables over date-sharded tables for most native date-based analytical workloads. Wildcard tables still need compatible schemas and eligible suffix filters; partitioning is not a tenant authorization boundary.

## 14. Common interview follow-up questions

| Question                                                             | Answer                                                                                     |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Can BigQuery partition a table using multiple columns?               | No. Use one partition column and clustering for additional dimensions.                     |
| Can you partition by a STRING column?                                | Not with native BigQuery partitioning. Consider clustering.                                |
| Can you partition by customer ID?                                    | Yes, through integer-range partitioning if it is an INT64 column.                          |
| Is a partition equivalent to a worker or slot?                       | No. Multiple slots can process storage blocks belonging to a partition.                    |
| Does partitioning automatically improve every query?                 | No. Queries must enable meaningful partition elimination.                                  |
| Does `LIMIT 10` reduce partition scan volume?                        | Not reliably. A limit is not a substitute for a partition filter.                          |
| Can an old partition receive new records?                            | Yes, subject to retention and write restrictions.                                          |
| Can you update the partition column?                                 | Yes. An update can move a record into another partition.                                   |
| Can a partition be independently overwritten?                        | Yes. Partition-targeted load and query operations can replace selected partitions.         |
| Does integer-range partitioning automatically extend its boundaries? | No. Out-of-range values enter `__UNPARTITIONED__`.                                         |
| Can partition expiration be changed?                                 | Yes, using table options.                                                                  |
| Does partitioning directly reduce base storage costs?                | Not necessarily. Expiration and other storage lifecycle benefits can reduce storage costs. |
| Does partitioning eliminate shuffle?                                 | No. Joins and aggregations may still require distributed shuffle.                          |
| Can partitioning and clustering be combined?                         | Yes. This is a common production design.                                                   |

## 15. Production best practices

Choose a partition column based on actual query access patterns.

Prefer a stable business date for curated analytical fact tables.

Use ingestion-time partitioning for arrival-based raw data retention.

Start with daily partitioning for typical large fact tables.

Use hourly partitioning only when data volume and query patterns justify it.

Consider monthly partitioning for low-volume, long-retention tables.

Combine partitioning with clustering for multidimensional filtering.

Avoid creating unnecessarily small partitions.

Enable require_partition_filter for large production fact tables.

Use dry runs to verify that partition pruning works.

Apply explicit partition predicates to incremental MERGE operations.

Monitor partition counts, partition sizes and special partitions.

Validate retention policies before historical backfills.

Account for late-arriving records, mutable data and business timezones.

Avoid date-sharded tables when native partitioning satisfies the requirement.

## 16. Final interview-ready answer

BigQuery partitioning is a storage organization technique that divides a table into smaller segments based on ingestion time, a date or timestamp column, or integer ranges.

Its primary performance benefit is partition pruning. When a query contains an eligible partition predicate, BigQuery eliminates irrelevant partitions before scanning the data. This reduces bytes processed, compute consumption and potentially query execution time and cost.

BigQuery supports three partitioning strategies:

- **Ingestion-time partitioning:** Organizes records according to their arrival time using `_PARTITIONTIME` or `_PARTITIONDATE`.
- **Time-unit column partitioning:** Organizes data according to business date, timestamp or datetime values.
- **Integer-range partitioning:** Organizes integer values into predefined numeric ranges.

Partition decorators allow targeted partition operations, while partition expiration automatically manages time-based retention. The `require_partition_filter` option prevents queries without eligible partition predicates.

However, excessive partitioning increases metadata overhead and can introduce ingestion limitations. Therefore, partition granularity should be selected based on data volume, retention, query patterns and update frequency.

**In a production data warehouse, I would generally use daily business-date partitioning combined with clustering on frequently filtered dimensions such as customer ID, tenant ID or region. I would enforce partition filters, validate pruning through dry runs, implement partition-aware incremental pipelines and continuously monitor partition counts and storage sizes.**

The objective is not to create as many partitions as possible. The objective is to minimize unnecessary data scanning while maintaining efficient ingestion, manageable metadata and predictable operational performance.

### Official documentation

- [Introduction to partitioned tables](https://docs.cloud.google.com/bigquery/docs/partitioned-tables)
- [Creating partitioned tables](https://docs.cloud.google.com/bigquery/docs/creating-partitioned-tables)
- [Querying partitioned tables](https://docs.cloud.google.com/bigquery/docs/querying-partitioned-tables)
- [Managing partitioned tables](https://docs.cloud.google.com/bigquery/docs/managing-partitioned-tables)
- [BigQuery quotas and limits](https://docs.cloud.google.com/bigquery/quotas)
- [INFORMATION_SCHEMA.PARTITIONS](https://docs.cloud.google.com/bigquery/docs/information-schema-partitions)

These examples illustrate documented features and include intentionally rejected queries and alternative configurations. They were not executed against a live BigQuery environment.
