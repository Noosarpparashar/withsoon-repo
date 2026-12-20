# How would you design a data warehouse that ingests 10 TB of data every day?

Designing a data warehouse that ingests 10 TB per day requires more than selecting a warehouse with sufficient storage capacity. The architecture must handle peak ingestion throughput, concurrent transformations, analytical queries, schema evolution, data quality, infrastructure failures, historical backfills, and long-term storage growth.

I would design a **scalable, decoupled, incremental, fault-tolerant architecture with independently managed ingestion, transformation, storage, and serving layers.**

The design goal is to preserve dashboard/reporting SLAs as data volume grows. Enforce this through measured capacity, workload isolation, admission limits and tested recovery rather than assuming independent layers eliminate shared bottlenecks. Encrypt data in transit/at rest, control source/object-store/catalog/warehouse permissions consistently, isolate tenant access, maintain lineage and audit, and apply deletion/legal-hold policy to raw data, snapshots, exports and backups.

## 1. Gather requirements and establish assumptions

Before selecting infrastructure, I would clarify the functional and non-functional requirements.

For this design, assume the following enterprise workload.

| Parameter                     | Assumption   |
| ----------------------------- | ------------ |
| Daily incoming data           | 10 TB        |
| Monthly incoming data         | 300 TB       |
| Annual incoming data          | 3.65 PB      |
| Average record size           | 1 KB         |
| Peak-to-average traffic ratio | 5×           |
| Daily data growth             | 30% annually |
| Batch data                    | 70%          |
| Streaming data                | 30%          |
| Raw data retention            | 365 days     |
| Hot warehouse retention       | 90 days      |
| Historical retention          | 7 years      |
| Batch freshness SLA           | 30 minutes   |
| Streaming freshness SLA       | 1–2 minutes  |
| Concurrent analytical users   | 500          |
| Target availability           | 99.9%        |
| Target RPO                    | 5 minutes    |
| Target RTO                    | 1 hour       |

These are illustrative assumptions to validate with stakeholders. Interpret the thirty-minute batch freshness requirement from a defined source-ready/arrival boundary through the consumer-visible published model; include source delivery delay if the business SLA starts at event creation. A daily or two-hour full-day processing scenario is a separate throughput/reprocessing model and cannot by itself prove thirty-minute freshness. Likewise, define a percentile, eligibility, measurement window and missing-event denominator for the one-to-two-minute streaming objective.

All capacity calculations below use decimal units: 1 TB = 1,000 GB.

## 2. High-level architecture

[data-warehouse-diagram:dw-ten-tb-architecture]

### Responsibilities of each layer

| Layer          | Responsibility                                          |
| -------------- | ------------------------------------------------------- |
| Source systems | Generate transactional and analytical data              |
| Ingestion      | Reliably collect batch files and streaming events       |
| Bronze         | Preserve raw data for auditing and replay               |
| Transformation | Validate, deduplicate, standardize and enrich data      |
| Silver         | Maintain reusable, clean enterprise datasets            |
| Gold           | Provide business-ready warehouse tables                 |
| Serving        | Support dashboards, reporting, ML and APIs              |
| Control plane  | Manage orchestration, metadata, security and monitoring |

For an AWS-based implementation, I could use:

- **Ingestion:** Kafka/MSK, Debezium, AWS DMS
- **Storage:** Amazon S3
- **Processing:** AWS EMR, Spark, Flink
- **Table format:** Apache Iceberg
- **Data warehouse:** Amazon Redshift
- **Orchestration:** Apache Airflow
- **Catalog:** AWS Glue Data Catalog
- **Governance:** AWS Lake Formation and IAM
- **Monitoring:** CloudWatch, Prometheus and Grafana

Equivalent architectures can be implemented with Snowflake or BigQuery.

## 3. How would you estimate peak ingestion throughput?

### 3.1 Calculate average ingestion throughput

Daily ingestion:

**Ten decimal TB equals ten million MB.**

There are 86,400 seconds in a day.

**Average throughput = ten million MB / 86,400 seconds.**

**Average = 115.7407 MB/second.**

Therefore, the system receives approximately:

[data-warehouse-diagram:dw-ten-tb-throughput]

At a constant ten decimal TB/day: **115.7407 MB/second**, **6.9444 GB/minute**, **416.6667 GB/hour**, and **115,740.74 one-KB records/second** on average. Fivefold peak is **578.7037 MB/second / 578,703.7 records/second**; thirty percent additional capacity gives **752.3148 MB/second**. The one-GB/second rounded upper design target requires at least eight Gbit/second of payload bandwidth, before replication and other traffic.

However, designing infrastructure for average throughput is a major architectural mistake.

### 3.2 Calculate peak throughput

Data arrival is rarely uniform throughout the day.

For example:

- E-commerce traffic increases during sales.
- Financial transactions peak during business hours.
- Operational databases generate large end-of-day extracts.
- Multiple upstream systems may deliver files simultaneously.
- Failed ingestion jobs may restart together.

Assuming peak traffic is five times average traffic:

**Fivefold peak = (ten million / 86,400) × five.**

**Peak = 578.7037 MB/second.**

If I provision 30% additional capacity above peak demand:

**Peak plus thirty-percent extra capacity = (ten million / 86,400) × five × 1.3.**

**Provisioned payload = 752.3148 MB/second.**

I would initially design the common ingestion infrastructure to support approximately **750 MB/s to 1 GB/s**, then validate it through load testing.

The throughput comparison is **115.7 MB/second average → 578.7 peak → 752.3 peak plus thirty percent → 1,000 rounded upper target**. The lower 750 MB/second examples below are deliberately rounded scenarios; 750 is slightly below the exact 752.3148 requirement and is not an exact peak-plus-thirty-percent guarantee.

### 3.3 Calculate batch ingestion windows

Suppose upstream systems deliver all 10 TB during a limited time window.

| Available ingestion window | Required throughput |
| -------------------------- | ------------------- |
| 24 hours                   | 115.7 MB/s          |
| 12 hours                   | 231.5 MB/s          |
| 8 hours                    | 347.2 MB/s          |
| 4 hours                    | 694.4 MB/s          |
| 2 hours                    | 1.39 GB/s           |
| 1 hour                     | 2.78 GB/s           |

If a business requires all 10 TB to be loaded within two hours, designing for 750 MB/s will not be sufficient.

I would calculate capacity using the maximum of:

- Expected peak arrival throughput.
- Required batch completion throughput.
- Normal ingestion plus backlog recovery throughput.
- Expected future growth.

For a hybrid workload, I would model overlapping batch and streaming peaks rather than simply adding unrelated maximums.

### 3.4 Worked ingestion capacity example

For ten TB/day over twenty-four hours, fivefold peak and thirty-percent extra capacity, provisioned payload is **752.3148 MB/second**, equivalent to **6.0185 Gbit/second**. The peak is about **578,704 one-KB records/second**, and steady annual raw volume **3.65 PB**. For a uniformly distributed finite batch window use the actual available seconds, not an unrelated fivefold multiplier. Include protocol, replication, consumer reads and failure recovery separately.

### 3.5 Account for data growth

Assuming annual data growth of 30%:

| Year   | Daily data | Annual incoming data |
| ------ | ---------- | -------------------- |
| Year 1 | 10 TB      | 3.65 PB              |
| Year 2 | 13 TB      | 4.75 PB              |
| Year 3 | 16.9 TB    | 6.17 PB              |
| Year 4 | 21.97 TB   | 8.02 PB              |
| Year 5 | 28.56 TB   | 10.43 PB             |

[data-warehouse-diagram:dw-ten-tb-growth]

The yearly values assume a stepwise thirty-percent increase in the daily run rate each model year. Year five is **28.561 TB/day / 10.425 PB/year** before rounding. Seven 365-day years at this growth rate total about **64.1774 PB raw input**, versus **25.55 PB at constant ten TB/day**. The retention and cost examples below use the constant-rate baseline, not this growth projection.

I would avoid provisioning five years of compute capacity upfront. Instead, I would use horizontally scalable components, adjustable compute capacity and storage-compute separation.

## 4. Would you choose batch or streaming ingestion?

I would choose a **hybrid ingestion architecture** rather than forcing all 10 TB through a single ingestion mechanism.

Data volume alone should not determine whether streaming is necessary. The decision should primarily depend on business freshness requirements.

### 4.1 Batch vs streaming comparison

| Factor                 | Batch                           | Streaming                      |
| ---------------------- | ------------------------------- | ------------------------------ |
| Latency                | Minutes to hours                | Seconds to minutes             |
| Processing model       | Bounded datasets                | Continuous events              |
| Infrastructure cost    | Generally lower                 | Generally higher               |
| Operational complexity | Moderate                        | High                           |
| Resource utilization   | Periodic                        | Continuous                     |
| Failure recovery       | Rerun batches                   | Replay offsets and checkpoints |
| Historical backfills   | Easier                          | More complicated               |
| Deduplication          | Batch-level                     | Continuous or stateful         |
| Suitable for           | Reporting, historical analytics | Fraud, CDC, live dashboards    |

### 4.2 Classify data sources

Suppose the enterprise receives the following datasets:

**Batch — 70%**

7 TB/day

**Streaming — 30%**

3 TB/day

| Data source                   | Daily volume | Ingestion strategy |
| ----------------------------- | ------------ | ------------------ |
| ERP extracts                  | 2 TB         | Batch              |
| Historical application logs   | 2 TB         | Micro-batch        |
| Partner and third-party files | 1 TB         | Batch              |
| Operational snapshots         | 2 TB         | Batch              |
| Database CDC                  | 1 TB         | Streaming          |
| Transaction events            | 1.5 TB       | Streaming          |
| Real-time application events  | 0.5 TB       | Streaming          |
| **Total**                     | **10 TB**    | **Hybrid**         |

### 4.3 Batch ingestion architecture

Implementation steps:

1. Extract incremental records from source systems.
2. Write files into an immutable object storage landing zone.
3. Generate manifests containing expected files, checksums and record counts.
4. Trigger processing using Airflow or an event-driven mechanism.
5. Validate schema and data quality.
6. Transform data into optimized columnar files.
7. Bulk-load data into warehouse staging tables.
8. Merge or append records into target tables.
9. Reconcile counts and publish the completed batch.

For database extraction, I would prefer CDC or incremental extraction rather than repeatedly executing full-table queries against production databases.

[data-warehouse-diagram:dw-ten-tb-batch]

For timestamp-based extraction, I would capture a bounded high watermark and use a deterministic tie-breaker where required.

```sql
SELECT *
FROM transactions
WHERE updated_at > :previous_watermark
  AND updated_at <= :current_watermark;
```

The interval is **(previous_watermark, current_watermark]**. Capture a consistent bounded extraction and advance progress only after durable validated publication. Pagination needs a stable composite cursor such as timestamp plus key within a consistent snapshot. A tie-breaker alone cannot reveal a transaction committed late with an older updated_at; use a validated overlap/reconciliation strategy or log-based CDC. Deletes require explicit capture. Retries of the same range must not duplicate effects.

### 4.4 Streaming ingestion architecture

The streaming pipeline should support:

- Schema validation using a schema registry.
- Event ordering where required.
- Event-time processing.
- Checkpointing and offset management.
- Duplicate detection.
- Late-arriving events.
- Backpressure management.
- Dead-letter queues.
- Replay from durable storage.
- CDC insert, update and delete operations.

The raw archival consumer and warehouse consumer can operate independently using separate consumer groups. I would reconcile both paths rather than assume that two independent sink writes are atomic.

[data-warehouse-diagram:dw-ten-tb-streaming]

### 4.5 Why not stream all 10 TB?

Streaming everything introduces unnecessary complexity when the business does not require immediate availability.

For example, a daily financial reconciliation report does not benefit from every intermediate record becoming available within milliseconds.

Streaming all data could result in:

- Continuous compute charges.
- Increased broker storage and replication costs.
- Excessive small-file generation.
- Frequent warehouse merge operations.
- Higher checkpointing overhead.
- More complicated failure recovery.

Use short incremental or event-driven batch publication where the thirty-minute SLA applies; daily extracts are suitable only for source-specific contracts permitting that delay. **My choice is batch-first with selective streaming**, not a daily schedule for every dataset.

## 5. How would you determine file sizes and ingestion parallelism?

### 5.1 Choose the appropriate file format

At this scale, I would generally use Parquet with Snappy or Zstandard compression for analytical storage.

| Format  | Compression                  | Column pruning | Schema support   | Recommended usage            |
| ------- | ---------------------------- | -------------- | ---------------- | ---------------------------- |
| CSV     | Limited without compression  | No             | Weak             | Legacy exchange              |
| JSON    | Moderate with compression    | No             | Flexible         | Raw application events       |
| Avro    | Good                         | No             | Strong           | Streaming and event exchange |
| Parquet | Excellent                    | Yes            | Strong           | Analytical workloads         |
| ORC     | Excellent                    | Yes            | Strong           | Hive-oriented analytics      |
| Iceberg | Uses underlying file formats | Yes            | Schema evolution | Managed lakehouse tables     |

Iceberg is a table format rather than a physical file format. Its underlying data files can be Parquet, Avro or ORC.

### 5.2 Determine optimal file size

I would initially target approximately **256–512 MB per compressed lakehouse data file**, with platform-specific adjustments for warehouse loading.

| File size (decimal) | Files for 10 TB | Files for exactly 10/3 TB at 3:1 |
| --- | --- | --- |
| 1 MB | 10,000,000 | 3,333,334 |
| 10 MB | 1,000,000 | 333,334 |
| 100 MB | 100,000 | 33,334 |
| 256 MB | 39,063 | 13,021 |
| 512 MB | 19,532 | 6,511 |
| 1 GB | 10,000 | 3,334 |

Counts round up the full-precision byte volume, including a final partial file. The source's rounded 3.33-TB column gave slightly different counts; the revised column uses the exact ten-thirds-TB model. Actual writers, partitions and flush deadlines create additional partially filled files.

Assuming an effective compression ratio of approximately 3:1, 10 TB of logical input becomes approximately 3.33 TB of physical files. Actual compression depends on the source format, cardinality and data types.

[data-warehouse-diagram:dw-ten-tb-files]

These are modeled file counts, not an observed distribution. The one-MB case needs ten million daily files; a 512-MB target needs at least 19,532 before compression or 6,511 under exact three-to-one compression.

### Problems with small files

Millions of small files lead to excessive metadata operations, object storage requests, Spark task scheduling, file-open overhead and warehouse load operations.

### Problems with very large files

Large files can create coarse skipping/retry units and delay flush visibility, particularly for non-splittable formats. Parquet/ORC support internal split units, so one large file need not imply one Spark task. Distinguish physical file size, internal row group, Spark scan/shuffle partition and warehouse load work. The file-count model uses decimal MB; the maintenance example's 536,870,912 bytes is **512 MiB**, a different unit.

### Platform-specific recommendations

| Platform               | Initial file-size strategy                                  |
| ---------------------- | ----------------------------------------------------------- |
| Apache Iceberg / Spark | Benchmark 256–512 MB data files                             |
| Amazon Redshift        | Evenly sized files, commonly 256–512 MB as a starting point |
| Snowflake              | Approximately 100–250 MB compressed                         |
| BigQuery               | Group reasonably sized Parquet files into load jobs         |

Redshift recommends roughly one MB to one GB, close-sized compressed files for relevant non-splittable loads, with file counts aligned to slices; eligible uncompressed/columnar files can be split for parallel loading. Snowflake recommends roughly one hundred to two hundred fifty MB compressed, with smaller timely flushes where needed. Group suitable files into BigQuery load jobs and validate actual capacity. These are starting points, not format-independent limits. [Redshift loading files](https://docs.aws.amazon.com/redshift/latest/dg/c_best-practices-use-multiple-files.html), [Snowflake file preparation](https://docs.snowflake.com/en/user-guide/data-load-considerations-prepare), [BigQuery batch loads](https://docs.cloud.google.com/bigquery/docs/batch-loading-data).

### 5.3 Calculate file-generation parallelism

Assume:

- Peak ingestion: 750 MB/s of logical input.
- Compression ratio: 3:1.
- Physical output: 250 MB/s.
- Target file size: 256 MB.

**Compressed files per second = 250 MB/second / 256 MB.**

**Approximately 0.9766 files/second across the pipeline.**

The system produces approximately one 256 MB compressed file per second across the ingestion pipeline at this rate.

However, this does not mean one writer is sufficient. Writers may belong to different source systems, Kafka partitions, tables or storage partitions.

I would dynamically control file sizes using:

- Target file size.
- Maximum records per file.
- Maximum buffering duration.
- Output partition volume.
- Available writer throughput.
- Downstream freshness requirements.

Low-volume streams should flush smaller files when necessary to meet SLAs rather than waiting indefinitely to reach a target file size.

### 5.4 Determine ingestion worker parallelism

Assume that a benchmark shows a single ingestion worker can sustain 25 MB/s before utilization adjustments.

With a target utilization of 70%:

**Effective worker throughput = twenty-five × 0.7.**

**Effective = 17.5 MB/second.**

Required workers:

**Workers = ceiling(750 / 17.5).**

**Required workers = forty-three.**

I would initially provision approximately 48 workers, with horizontal scaling enabled.

| Sustainable worker throughput before utilization adjustment | Workers at 70% utilization |
| ----------------------------------------------------------- | -------------------------- |
| 10 MB/s                                                     | 108                        |
| 25 MB/s                                                     | 43                         |
| 50 MB/s                                                     | 22                         |
| 100 MB/s                                                    | 11                         |

These calculations are based on assumed benchmark results, not guaranteed service performance.

[data-warehouse-diagram:dw-ten-tb-workers]

### 5.5 Determine Kafka partition count

Only 3 TB/day is assumed to require streaming ingestion.

Average streaming throughput:

**Three million MB / 86,400 seconds = 34.7222 MB/second streaming average.**

Peak throughput:

**Fivefold streaming peak = 173.6111 MB/second.**

With 30% additional capacity:

**Thirty-percent extra streaming capacity = 225.6944 MB/second.**

Assume one Kafka partition can sustainably handle 5 MB/s under the chosen message size, replication, producer and consumer configurations before applying a 70% utilization target.

**Partitions = ceiling(225.6944 / (five × 0.7)).**

**Required partitions = sixty-five.**

I would start with approximately **72–96 partitions across the relevant high-volume topics**, subject to load testing and key distribution.

| Kafka parameter                | Initial design                    |
| ------------------------------ | --------------------------------- |
| Streaming volume               | 3 TB/day                          |
| Average throughput             | 34.7 MB/s                         |
| Peak throughput                | 173.6 MB/s                        |
| Provisioned payload throughput | 225.7 MB/s                        |
| Partitions                     | 72–96                             |
| Replication factor             | 3                                 |
| Minimum in-sync replicas       | 2                                 |
| Producer acknowledgement       | `acks=all`                        |
| Retention                      | 72 hours                          |
| Broker count                   | Determined through capacity tests |

Partition count must satisfy both producer throughput and downstream consumer parallelism. I would also benchmark partition skew, broker network usage, disk throughput and recovery after losing a broker.

[data-warehouse-diagram:dw-ten-tb-kafka]

### 5.6 Warehouse ingestion parallelism

| Platform  | Ingestion mechanism | Parallelism strategy                       |
| --------- | ------------------- | ------------------------------------------ |
| Redshift  | `COPY`              | Multiple balanced files and compute slices |
| Snowflake | `COPY INTO`         | Multiple files and warehouse compute       |
| BigQuery  | Load jobs           | Grouped files and managed load workers     |
| Iceberg   | Spark/Flink writes  | Distributed tasks and file writers         |

For an illustrative sixty-four-slice provisioned Redshift cluster, supply sufficient balanced split ranges or files to occupy slices. Multiples of slice count are useful for non-splittable files; do not assume one Parquet file equals one slice or one Spark task. [Redshift parallel file loading](https://docs.aws.amazon.com/redshift/latest/dg/c_best-practices-use-multiple-files.html).

I would not execute thousands of independent warehouse load commands when one or several controlled bulk-load operations can achieve better utilization.

## 6. How would you partition and organize the data?

Partitioning strategy should be based on query access patterns, ingestion volume, retention requirements and update behavior.

I distinguish between four different types of partitioning.

| Partitioning type               | Primary purpose                    |
| ------------------------------- | ---------------------------------- |
| Kafka partitions                | Event throughput and ordering      |
| Spark partitions                | Distributed processing             |
| Lakehouse partitions            | File pruning and data organization |
| Warehouse physical organization | Analytical query performance       |

These are related but should not be treated as interchangeable.

[data-warehouse-diagram:dw-ten-tb-organization]

### 6.1 Raw landing zone partitioning

I would organize raw data by source, dataset and ingestion time.

```text
s3://enterprise-data-lake/
    bronze/
        source=postgresql/
            table=transactions/
                ingest_date=2026-12-13/
                    hour=10/
                        part-00001.parquet
                        part-00002.parquet
                        manifest.json

        source=application/
            table=events/
                ingest_date=2026-12-13/
                    hour=11/
                        part-00001.json.gz
```

Ingestion-time partitioning is useful because it supports deterministic replay and operational tracking even when source events arrive late.

The raw layer should also maintain metadata such as:

| Metadata field        | Purpose                      |
| --------------------- | ---------------------------- |
| `event_timestamp`     | Original business event time |
| `ingestion_timestamp` | Arrival time                 |
| `source_system`       | Data origin                  |
| `batch_id`            | Processing identifier        |
| `source_file`         | File-level lineage           |
| `source_sequence`     | CDC ordering                 |
| `schema_version`      | Schema tracking              |
| `event_id`            | Deduplication                |

The raw layer should preserve original payload semantics and be protected against accidental modification, subject to governed deletion requirements.

### 6.2 Silver layer partitioning

For standardized analytical tables, I would generally partition by business event date.

```sql
CREATE TABLE lake.silver.transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_timestamp TIMESTAMP,
    amount DECIMAL(18, 2),
    transaction_status STRING,
    ingestion_timestamp TIMESTAMP
)
USING iceberg
PARTITIONED BY (
    days(transaction_timestamp)
);
```

This layout DDL uses Spark SQL, appropriate Iceberg extensions and a configured catalog. The DDL and amount query are a simplified isolated source/tenant/currency example: validate required fields and complete transaction identity, use UTC or the documented business time zone consistently, and store/group currency in a multi-currency table. SUM(amount) is an amount total, not automatically recognized revenue. The physical layout samples below are separate engine examples, not a full CDC schema.

Queries such as:

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM lake.silver.transactions
WHERE transaction_timestamp >=
      TIMESTAMP '2026-12-01 00:00:00'
  AND transaction_timestamp <
      TIMESTAMP '2026-12-02 00:00:00'
GROUP BY customer_id;
```

can benefit from partition pruning.

### 6.3 Daily versus hourly partitioning

Assuming the entire 10 TB/day workload belongs to one dataset:

| Partition granularity | Logical data per partition |
| --------------------- | -------------------------- |
| Monthly               | 300 TB                     |
| Daily                 | 10 TB                      |
| Hourly                | 416.7 GB                   |
| Every 15 minutes      | 104.2 GB                   |
| Every minute          | 6.94 GB                    |

However, the actual 10 TB will normally be distributed across many tables.

For example:

| Table              | Daily volume | Initial partition strategy       |
| ------------------ | ------------ | -------------------------------- |
| Application events | 4 TB         | Hourly or daily                  |
| Transactions       | 2 TB         | Daily                            |
| Clickstream        | 3 TB         | Hourly or daily                  |
| Customer changes   | 100 GB       | Daily                            |
| Product dimension  | 5 GB         | No partition or coarse partition |
| Other tables       | 895 GB       | Workload-dependent               |

I would select hourly partitioning only where ingestion and query patterns justify it.

### 6.4 How partition pruning reduces scanning

[data-warehouse-diagram:dw-ten-tb-pruning]

In the simplified one-table model, thirty daily partitions each contain ten TB logical. A one-day predicate reduces eligible logical scope from **three hundred TB to ten TB**, a **96.6667%** reduction. Compression, selected columns, clustering, file/row-group statistics and engine behavior determine actual I/O, runtime and billing.

### 6.5 Avoid high-cardinality partitioning

A common mistake is partitioning by:

```text
customer_id
transaction_id
email_address
session_id
```

If there are 100 million customers, partitioning directly by customer ID could create enormous metadata overhead.

Instead, I would use:

- Date-based partitions.
- Clustering or sorting by customer ID.
- Hash bucketing when justified.
- Distribution keys for distributed joins.
- Data skipping statistics.

An Iceberg table could use:

```sql
PARTITIONED BY (
    days(transaction_timestamp),
    bucket(32, customer_id)
);
```

Bucketing increases partition cardinality and can help supported equality pruning/write distribution. It does not guarantee shuffle-free joins or fixed worker parallelism; the engine must support and exploit compatible layouts. Check small files and data skew before changing the specification.

### 6.6 Warehouse-specific organization

### Amazon Redshift

For a transaction fact table:

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18, 2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
COMPOUND SORTKEY(transaction_date, customer_id);
```

The distribution key can reduce network redistribution when joining large tables distributed on the same key.

The sort key allows Redshift to skip blocks using zone-map metadata.

Consider Redshift AUTO sort/distribution where workload uncertainty makes manual keys premature; validate actual distribution and scan plans. [Redshift automatic table optimization](https://docs.aws.amazon.com/redshift/latest/dg/t_Creating_tables.html).

### Snowflake

```sql
CREATE TABLE fact_transactions (
    transaction_id NUMBER,
    customer_id NUMBER,
    transaction_date DATE,
    amount NUMBER(18, 2)
)
CLUSTER BY (transaction_date, customer_id);
```

Snowflake creates micro-partitions automatically; add explicit clustering keys only when measured pruning benefits justify maintenance costs. [Snowflake clustering keys](https://docs.snowflake.com/en/user-guide/tables-clustering-keys).

### BigQuery

```sql
CREATE TABLE analytics.fact_transactions (
    transaction_id INT64,
    customer_id INT64,
    transaction_date DATE,
    amount NUMERIC
)
PARTITION BY transaction_date
CLUSTER BY customer_id
OPTIONS (
    require_partition_filter = TRUE
);
```

BigQuery can prune eligible partitions and then clustered blocks under suitable predicates. This does not guarantee proportionately fewer slots or a fixed latency reduction. [BigQuery clustered tables](https://docs.cloud.google.com/bigquery/docs/clustered-tables).

### Comparison

| Feature                              | Redshift                   | Snowflake                                              | BigQuery                     |
| ------------------------------------ | -------------------------- | ------------------------------------------------------ | ---------------------------- |
| User-defined distribution key        | Yes                        | No                                                     | No                           |
| Native time-based table partitioning | Not equivalent to BigQuery | Automatic micro-partitions                             | Yes                          |
| Physical sorting                     | Sort keys                  | Clustering keys                                        | Clustering columns           |
| Automatic optimization               | ATO                        | Automatic micro-partitioning and optional reclustering | Managed storage organization |
| Primary pruning mechanism            | Zone maps                  | Micro-partition metadata                               | Partition and block pruning  |

### 6.7 Handle the small-file problem

Streaming pipelines continuously generate files, especially when data is distributed across many tables and partitions.

I would implement asynchronous compaction jobs.

An example Iceberg maintenance operation:

```sql
CALL lake.system.rewrite_data_files(
    table => 'silver.transactions',
    options => map(
        'target-file-size-bytes', '536870912'
    )
);
```

Schedule compatible snapshot/manifest maintenance and safe orphan cleanup separately from business-data expiry. The CALL is a catalog-dependent Spark procedure example, not an executed maintenance job. Target size is a tuning goal; actual files depend on tasks/partitions. [Iceberg rewrite procedures](https://iceberg.apache.org/docs/latest/spark-procedures/).

Coordinate retained snapshots/refs with active readers, rollback, writers and incremental consumers. Orphan cleanup needs a grace period longer than relevant in-flight/recovery operations and file-reachability checks, not deletion by age alone. Do not move active Iceberg files into an offline archive class with a generic object lifecycle rule.

[data-warehouse-diagram:dw-ten-tb-maintenance]

## 7. How would you estimate storage requirements?

Storage estimation should include more than the daily incoming data.

I would account for:

- Raw data.
- Standardized data.
- Warehouse data.
- Historical archives.
- Kafka retention.
- Temporary processing files.
- Snapshots and backups.
- CDC history.
- Replication.
- Compaction overhead.

### 7.1 Raw data storage

Without compression:

| Retention | Logical storage |
| --------- | --------------- |
| 1 day     | 10 TB           |
| 7 days    | 70 TB           |
| 30 days   | 300 TB          |
| 90 days   | 900 TB          |
| 365 days  | 3.65 PB         |
| 7 years   | 25.55 PB        |

Assuming 3:1 compression:

**Daily raw physical data = ten TB / three.**

**Daily = 3.333333… TB before rounding.**

Annual physical storage:

**Annual = (ten / three) × 365 = 1,216.6667 TB, about 1.2167 PB.**

This calculation assumes constant ingestion volume and excludes metadata, replication and retained previous versions.

### 7.2 Estimate storage across all layers

Assume the following independent layer characteristics.

| Layer     | Logical data/day | Compression ratio | Physical data/day | Retention | Physical storage |
| --------- | ---------------- | ----------------- | ----------------- | --------- | ---------------- |
| Bronze    | 10 TB            | 3:1               | 3.33 TB           | 365 days  | 1,216.7 TB       |
| Silver    | 8 TB             | 4:1               | 2 TB              | 180 days  | 360 TB           |
| Gold      | 4 TB             | 4:1               | 1 TB              | 90 days   | 90 TB            |
| **Total** |                  |                   |                   |           | **1,666.7 TB**   |

The silver layer is smaller because of deduplication, filtering and standardization.

The gold layer contains selected business facts, dimensions and aggregates rather than every incoming record.

[data-warehouse-diagram:dw-ten-tb-storage]

Using full precision: bronze **1,216.6667 TB**, silver **three hundred sixty TB**, gold **ninety TB**, total **1,666.6667 TB**. Shares are **seventy-three percent**, **21.6%**, **5.4%**. Multiplying by **1.2** gives **two thousand TB / two PB**, before a DR replica, Kafka and additional historical archive.

I would therefore plan for approximately 2 PB of online physical storage, including an illustrative 20% allowance for temporary data, retained versions and other operational overhead.

A separate disaster recovery replica is not included in this estimate.

### 7.3 Worked storage capacity example

Bronze retains all ten logical TB/day at three-to-one compression for 365 days; silver retains eight logical TB/day at four-to-one for 180 days; gold retains four logical TB/day at four-to-one for ninety days. The twenty-percent allowance gives **two PB**. One hypothetical full duplicate of this entire allowance-inclusive footprint would bring this scope to **four PB**, before Kafka/archive. Real DR scope, incremental copies and retention must be modeled directly rather than automatically multiplying everything.

These estimates describe physical data footprints. Actual warehouse billing may use different logical or physical storage accounting models.

### 7.4 Kafka storage estimation

For 3 TB/day of streaming data and three days of retention:

**Three streaming TB/day × three days = nine TB logical retained.**

With replication factor 3:

**Nine × three replicas = twenty-seven TB without compression.**

Maintaining maximum disk utilization of 70%:

**Twenty-seven / 0.7 = 38.5714 TB provisioned.**

The **38.5714-TB / approximately forty-TB** model deliberately assumes no Kafka compression: nine TB retained logical multiplied by three replicas, divided by seventy-percent disk utilization. Three days of sustained fivefold streaming peak would require **135 TB retained replicated / 192.8571 TB provisioned** under the same assumptions. Validate actual traffic duration, codec, placement and surviving/rebuild capacity, controller quorum and cross-zone replicas.

Broker sizing must additionally consider network replication traffic, consumer reads and partition leadership distribution.

[data-warehouse-diagram:dw-ten-tb-kafka-storage]

### 7.5 Historical retention and storage tiering

Not all historical data needs to remain inside an expensive analytical warehouse.

| Tier | Storage                    | Access frequency | Use case                             |
| ---- | -------------------------- | ---------------- | ------------------------------------ |
| Hot  | Native warehouse           | Frequent         | Dashboards and operational analytics |
| Warm | Object storage and Iceberg | Occasional       | Historical analytics                 |
| Cold | Archive storage            | Rare             | Auditing and regulatory retention    |

If the full raw dataset must be retained for seven years, an additional six years of compressed archives would require approximately 7.3 PB at constant ingestion volume.

This six-year add-on is **7.3 PB at constant ten TB/day and three-to-one compression**; the seven-year compressed raw population is about **8.5167 PB**, including the first year already counted in bronze. This is distinct from silver/gold/DR copies and the thirty-percent annual growth model.

I would define retention at the dataset level, accounting for legal holds, personal-data deletion requirements, archive restoration time and business access patterns.

[data-warehouse-diagram:dw-ten-tb-tiering]

## 8. How would you estimate compute requirements?

I would independently size three categories of compute:

1. Ingestion compute.
2. Transformation compute.
3. Warehouse serving compute.

Sizing only ingestion is insufficient because large joins, aggregations, sorts and MERGE operations can consume significantly more resources than simply writing the incoming data.

### 8.1 Spark transformation compute

Assume:

| Parameter                     | Value   |
| ----------------------------- | ------- |
| Daily logical input           | 10 TB   |
| Processing window             | 2 hours |
| Benchmark throughput per core | 5 MB/s  |
| Target CPU utilization factor | 70%     |
| Cores per executor            | 4       |

Required processing throughput:

**Ten million MB / 7,200 seconds = required whole-day bulk transformation throughput.**

**Throughput = 1,388.8889 MB/second.**

Effective throughput per core:

**Five × 0.7 = 3.5 MB/second effective per core.**

Required cores:

**Cores = ceiling(1,388.8889 / 3.5).**

**Minimum cores = 397.**

Required executors:

**Executors = ceiling(397 / four).**

**Executors = one hundred, providing four hundred cores.**

An illustrative Spark configuration would be:

```properties
spark.executor.instances=100
spark.executor.cores=4
spark.executor.memory=16g
spark.executor.memoryOverhead=4g
spark.driver.memory=16g

spark.sql.adaptive.enabled=true
spark.sql.adaptive.skewJoin.enabled=true

spark.sql.adaptive.coalescePartitions.enabled=true
spark.sql.adaptive.advisoryPartitionSizeInBytes=134217728
```

Approximate executor resources:

| Resource                 | Requirement |
| ------------------------ | ----------- |
| Executors                | 100         |
| Executor cores           | 400         |
| Executor heap memory     | 1,600 GiB   |
| Executor memory overhead | 400 GiB     |
| Total executor memory    | 2,000 GiB   |

This excludes drivers, operating system overhead, cluster services and failure capacity. The static instance count assumes the applicable cluster manager and dynamic-allocation policy; these submission settings are not a live cluster configuration. The two-hour whole-day model is for bounded bulk/reprocessing work and must not be presented as meeting the thirty-minute rolling freshness SLA. Benchmark the required short incremental windows independently.

The benchmark throughput must reflect the actual transformations. A simple Parquet-to-Parquet copy and a multi-terabyte skewed join will have dramatically different throughput per core.

### 8.2 Worked compute capacity example

At ten logical TB in two hours and an assumed five MB/second per core at seventy-percent utilization, required throughput is **1,388.8889 MB/second**, effective per-core **3.5 MB/second**, and minimum **397 cores**. Four-core executors round this to **one hundred executors / four hundred cores**. At sixteen GiB heap plus four GiB overhead per executor, executor memory is **1,600 + four hundred = two thousand GiB**. Two full hours at four hundred allocated cores is **eight hundred allocated core-hours**, not necessarily CPU utilization-hours or a vendor bill. [data-warehouse-diagram:dw-ten-tb-compute]

### 8.3 Estimate shuffle requirements

Suppose a daily transformation processes 10 TB and performs:

- Deduplication.
- Large joins.
- Repartitioning.
- Group-by aggregations.
- Sorting.

Assume the benchmark indicates shuffle volume of 1.5 times logical input.

**Ten TB × 1.5 = fifteen TB logical shuffle.**

For this illustrative arithmetic use a decimal one-hundred-twenty-eight-MB target; the separate Spark advisory setting 134217728 bytes is **128 MiB** and is not identical:

**Fifteen million decimal MB / one hundred twenty-eight MB.**

**Round up to 117,188 aggregate partition equivalents.**

This is an aggregate decimal partition-equivalent calculation for all fifteen TB, not a per-stage shuffle setting. At **128 MiB**, the same decimal fifteen TB would instead be **111,759 partition equivalents**, rounded up. AQE advisory size is a target, not a strict maximum; size each stage and skew handling using actual physical/logical byte definitions. Do not set spark.sql.shuffle.partitions to 117,188 indiscriminately.

Instead, I would size partitions based on individual stage volumes, use Adaptive Query Execution, avoid unnecessary shuffles and process independent datasets or dates separately.

I would monitor shuffle spill, task skew, local disk usage, garbage collection and network throughput.

[data-warehouse-diagram:dw-ten-tb-shuffle]

### 8.4 Account for read and write amplification

Ingesting 10 TB does not necessarily mean the platform performs only 10 TB of I/O.

| Operation                  | Illustrative daily logical I/O |
| -------------------------- | ------------------------------ |
| Raw ingestion write        | 10 TB                          |
| Raw transformation read    | 10 TB                          |
| Silver layer write         | 8 TB                           |
| Silver transformation read | 8 TB                           |
| Gold layer write           | 4 TB                           |
| Compaction reads           | 4 TB                           |
| Compaction writes          | 4 TB                           |
| **Total**                  | **48 TB**                      |

In this example, 10 TB of incoming data generates approximately 48 TB of logical read/write activity before distributed shuffle traffic and analytical queries.

**Forty-eight / ten = 4.8 times logical I/O amplification.**

This is why incremental processing and avoiding unnecessary intermediate copies are important.

### 8.5 Warehouse compute sizing

I would not select Redshift nodes, Snowflake warehouse sizes or BigQuery slots based purely on daily ingestion volume.

I would gather:

| Metric                      | Example           |
| --------------------------- | ----------------- |
| Total business users        | 2,000             |
| Concurrent analytical users | 500               |
| Peak submitted query rate   | 20 queries/second |
| Dashboard latency target    | 5 seconds         |
| Ad hoc query latency target | 60 seconds        |
| Typical dashboard scan      | 500 MB            |
| Daily transformation volume | 8 TB              |
| Heavy analytical query scan | 100 GB–2 TB       |

Using Little's Law for a stable workload:

**Mean in-system queries = arrival rate × mean response time, in a stable interval.**

If 20 queries arrive per second and average response time is 5 seconds:

**Twenty queries/second × five seconds = one hundred mean queries.**

Here five hundred denotes concurrent user sessions, not five hundred concurrently running queries. At twenty queries/second and five-second mean response time, Little's Law gives one hundred mean in-system queries in a stable interval, including queue time if included in response time. A five-second P99 target cannot be substituted for the mean in that calculation.

I would run representative load tests using actual query distributions and measure p50, p95 and p99 latency.

### 8.6 Workload isolation

I would isolate workloads using the appropriate platform capabilities.

| Workload  | Redshift                                  | Snowflake                    | BigQuery                                |
| --------- | ----------------------------------------- | ---------------------------- | --------------------------------------- |
| Ingestion | WLM or separate workgroup/cluster         | Ingestion warehouse          | Load jobs or assigned pipeline capacity |
| ETL       | WLM or dedicated compute                  | ETL warehouse                | ETL reservation                         |
| BI        | WLM or separate compute with data sharing | BI warehouse                 | BI reservation                          |
| Backfills | Restricted queue or separate compute      | Dedicated backfill warehouse | Backfill reservation                    |

Redshift WLM provides workload management within shared compute; separate clusters or workgroups provide stronger compute isolation where applicable.

This prevents historical reprocessing from consuming all the compute capacity required by customer-facing dashboards.

[data-warehouse-diagram:dw-ten-tb-isolation]

## 9. How would you handle ingestion failures?

At 10 TB per day, failures should be treated as expected operational events rather than exceptional situations.

The architecture must be designed for recovery from the beginning.

### 9.1 Types of failures

| Failure              | Example                     | Recovery strategy                        |
| -------------------- | --------------------------- | ---------------------------------------- |
| Source failure       | Database unavailable        | Retry and resume from watermark          |
| Network failure      | Interrupted file upload     | Resumable upload and checksum validation |
| Kafka broker failure | Broker unavailable          | Replication and leader election          |
| Consumer failure     | Streaming process crashes   | Restart from committed checkpoints       |
| Schema failure       | Unexpected column type      | Quarantine and schema remediation        |
| Data corruption      | Invalid Parquet file        | Reject file and re-extract               |
| Spark failure        | Executor OOM                | Retry or adjust resource configuration   |
| Warehouse failure    | COPY or MERGE fails         | Retry from durable staging               |
| Partial load         | Only part of batch succeeds | Reconcile and idempotently resume        |
| Regional outage      | Cloud region unavailable    | Invoke disaster recovery plan            |

### 9.2 Implement an ingestion control table

I would maintain a centralized ingestion ledger.

```sql
CREATE TABLE ingestion_control (
    batch_id VARCHAR(100),
    source_system VARCHAR(100),
    table_name VARCHAR(100),
    source_watermark_start VARCHAR(200),
    source_watermark_end VARCHAR(200),
    expected_record_count BIGINT,
    loaded_record_count BIGINT,
    rejected_record_count BIGINT,
    status VARCHAR(30),
    retry_count INTEGER,
    started_at TIMESTAMP,
    completed_at TIMESTAMP,
    error_message VARCHAR(2000)
);
```

Example records:

| Batch ID | Table        | Expected   | Loaded     | Status  |
| -------- | ------------ | ---------- | ---------- | ------- |
| B1001    | Transactions | 10,000,000 | 10,000,000 | SUCCESS |
| B1002    | Customers    | 500,000    | 0          | FAILED  |
| B1003    | Events       | 20,000,000 | 0          | PENDING |
| B1004    | Payments     | 2,000,000  | 1,800,000  | PARTIAL |

The control DDL is an audit shape, not an implemented uniqueness/lease mechanism. Use a complete pipeline/source-qualified batch identity, immutable manifests or source ranges and a fenced single-owner claim. Validate non-negative counts and allowed state transitions; include exclusions/quarantine and control totals in reconciliation. Warehouse primary/unique constraints can be informational, so do not rely on an unenforced declaration to stop duplicate writers. Mark completion only after the actual target publication is durable.

### 9.3 Design a restartable ingestion workflow

For strict atomicity, I would perform target changes, final reconciliation and the relevant completion-ledger update inside one transaction where the platform supports it.

Otherwise, I would use validated shadow tables, a publish marker or an equivalent recoverable commit protocol.

[data-warehouse-diagram:dw-ten-tb-ledger]

### 9.4 Implement idempotency

Idempotency means processing the same batch or event multiple times produces the same final business result.

Consider this failure scenario:

1. Spark reads 10 million events from Kafka.
2. The events are written successfully to the warehouse.
3. Spark crashes before recording the completed offset.
4. Spark restarts.
5. The same 10 million events are processed again.

A simple append operation could create 10 million duplicates.

I would implement:

- Deterministic event IDs.
- Unique logical business keys.
- CDC sequence numbers.
- Batch-level processing ledgers.
- Transactional merges.
- Source deduplication.
- Retry-safe target operations.

Example:

```sql
MERGE INTO current_transactions AS target
USING staging_transaction_changes AS source

ON target.transaction_id = source.transaction_id

WHEN MATCHED
    AND source.source_sequence > target.source_sequence
THEN UPDATE SET
    amount = source.amount,
    status = source.status,
    source_sequence = source.source_sequence

WHEN NOT MATCHED
THEN INSERT (
    transaction_id,
    amount,
    status,
    source_sequence
)
VALUES (
    source.transaction_id,
    source.amount,
    source.status,
    source.source_sequence
);
```

The revised MERGE targets a separate minimal **current_transactions** model, not the earlier physical-layout fact table that lacks status and source_sequence. Assume one source/tenant/currency scope, valid non-null keys and comparable source sequence, and at most one validated final change per key in staging_transaction_changes. Shared data needs the complete namespace/tenant key and currency. This is generic SQL; conditional MERGE and alias syntax must be adapted to the target engine, including Redshift.

Minimal destination shape for this separate example:

```sql
CREATE TABLE current_transactions (
    transaction_id BIGINT NOT NULL,
    amount DECIMAL(18, 2) NOT NULL,
    status VARCHAR(30) NOT NULL,
    source_sequence BIGINT NOT NULL
);
```

Validate source sequences/epochs before selecting one final change per current-state key. Equal-version identical payloads are retries; equal-version conflicting payloads must fail or quarantine. The example updates amount/status/version only because those are the complete mutable fields of this minimal model. Production models must carry every changed field, including partition-moving dates, and coordinate concurrent writers.

For CDC deletes, I would either maintain sequence-aware tombstones or maintain a separate key-version ledger so that an older replayed insert cannot resurrect a deleted record.

[data-warehouse-diagram:dw-ten-tb-merge]

### 9.5 Exactly-once processing

I would distinguish between:

- Exactly-once event delivery.
- Exactly-once stream processing.
- Exactly-once warehouse effects.

A Kafka producer supporting idempotence does not automatically make a warehouse sink exactly-once.

Similarly, Spark checkpointing alone does not guarantee that a custom warehouse write is exactly-once.

In practice, I would often implement:

**At-least-once delivery + durable replay + idempotent target writes = effectively exactly-once business results.**

### 9.6 Handle poison records

Suppose a batch contains 100 million records and 100 records have malformed data.

Rejecting the complete batch may be unnecessary for some datasets.

I would route invalid records into a quarantine location.

```text
s3://enterprise-data-lake/quarantine/
    source=transactions/
        error_date=2026-12-13/
            batch_id=B1005/
                invalid_records.parquet
```

Each rejected record should contain its original payload, source identifier, error reason, schema version and processing timestamp.

[data-warehouse-diagram:dw-ten-tb-quarantine]

Failure policies should depend on business criticality.

| Dataset                | Failure policy                                      |
| ---------------------- | --------------------------------------------------- |
| Financial transactions | Strict reconciliation; block incomplete publication |
| Customer master        | Strict validation                                   |
| Application logs       | Allow limited malformed records                     |
| Clickstream            | Allow governed rejection thresholds                 |
| Regulatory reporting   | Zero unexplained discrepancies                      |

## 10. How would you handle historical backfills?

Historical backfills are particularly challenging when the platform already ingests 10 TB every day.

### 10.1 Estimate backfill volume

| Backfill duration | Logical input |
| ----------------- | ------------- |
| 1 day             | 10 TB         |
| 7 days            | 70 TB         |
| 30 days           | 300 TB        |
| 90 days           | 900 TB        |
| 365 days          | 3.65 PB       |

Suppose a business logic change requires reprocessing the previous 30 days.

**Thirty days × ten TB/day = three hundred TB backfill.**

If the backfill must finish in 72 hours:

**Three hundred million MB / (seventy-two × 3,600 seconds).**

**Backfill throughput = 1,157.4074 MB/second.**

Normal average ingestion continues at 115.7 MB/s.

**Combined average = 1,157.4074 + 115.7407 MB/second.**

**Combined average = 1,273.1481 MB/second.**

If normal ingestion reaches its estimated peak during the backfill:

**Combined live peak plus backfill = 1,157.4074 + 578.7037 MB/second.**

**Combined = 1,736.1111 MB/second.**

With 30% additional capacity:

**Thirty-percent additional shared capacity = 1,736.1111 × 1.3.**

**Approximately 2.2569 GB/second.**

This assumes both workloads compete for the same throughput-constrained resource. Separate compute may reduce compute contention, but shared object storage, network or target-table contention can still occur.

### 10.2 Use separate backfill infrastructure

The production pipeline should always have sufficient capacity to meet its normal SLA.

I would execute backfills using dedicated compute, concurrency limits, date-based processing, checkpoints and controlled publication.

### 10.3 Partition-based backfill strategy

Instead of processing the entire 300 TB as one Spark job, I would split it into independently restartable partitions.

For example:

```text
Backfill execution ID: BF20261213

2026-11-01 -> Completed
2026-11-02 -> Completed
2026-11-03 -> Failed
2026-11-04 -> Completed
...
```

A retry can process only the failed independently committed unit if earlier units are durable and valid under the same source/code/reference version. If the correction changes neighboring periods or shared aggregates, include those dependent scopes as well; a completed task is not proof that cross-partition dependencies remain correct.

[data-warehouse-diagram:dw-ten-tb-backfill]

Worked constant-rate model: **ten TB/day × thirty historical days = three hundred TB**. Clearing in **seventy-two hours** requires **1,157.4074 MB/second** of backfill work. Adding normal average traffic gives **1,273.1481 MB/second**; adding the fivefold live peak gives **1,736.1111 MB/second**. Thirty percent additional capacity on that shared bottleneck gives **2,256.9444 MB/second**, about **2.26 GB/second**. This is payload-equivalent throughput and excludes extra transformations, shuffle, target reads and resource-specific amplification.

### 10.5 Handle concurrent live ingestion and historical updates

Consider a transaction originally created on November 10 that receives an update on December 13.

The backfill might reconstruct the November 10 partition using older information, while the streaming pipeline writes the latest update.

An unconditional partition overwrite could accidentally remove the newer version.

I would use the following approach:

1. Capture a consistent source or lakehouse snapshot and a CDC boundary.
2. Reprocess historical data as of that boundary.
3. Write results into shadow tables.
4. Validate counts, checksums and business metrics.
5. Apply CDC changes that occurred after the captured boundary.
6. Temporarily coordinate or fence conflicting writers.
7. Publish the validated table or partitions atomically where supported.
8. Resume normal processing and verify freshness.

For mutable records, source sequence numbers are generally safer than relying solely on event timestamps.

[data-warehouse-diagram:dw-ten-tb-cutover]

### 10.6 Backfill implementation in Airflow

I would make the ingestion DAG parameterized.

```python
# Airflow 2.x-style orchestration skeleton; configure a real job adapter.
from datetime import date
import pendulum
from airflow import DAG
from airflow.models.param import Param
from airflow.operators.python import PythonOperator


def run_partition_job(*, business_date):
    # Replace with a restartable source->transform->validate->publish->ledger job.
    # Wait for authoritative completion; never treat submission alone as success.
    raise NotImplementedError("Configure the real partition job adapter")


def process_partition(**context):
    supplied = context["params"].get("business_date")
    if supplied is not None:
        run_date = date.fromisoformat(supplied).isoformat()
    else:
        run_date = (
            context["data_interval_start"]
            .in_timezone("UTC").date().isoformat()
        )
    result = run_partition_job(business_date=run_date)
    if not isinstance(result, dict) or result.get("published") is not True:
        raise RuntimeError("Partition publication was not confirmed")
    return {"business_date": run_date, "published": True}


with DAG(
    dag_id="warehouse_daily_ingestion",
    start_date=pendulum.datetime(2026, 1, 1, tz="UTC"),
    schedule="@daily",
    catchup=False,
    max_active_runs=4,
    params={"business_date": Param(None, type=["null", "string"])},
    default_args={"retries": 3},
) as dag:
    process = PythonOperator(
        task_id="process_partition",
        python_callable=process_partition,
        pool="warehouse_processing_pool",
    )
```

The repaired example is an **Airflow 2.x-style orchestration skeleton**. The adapter intentionally raises until a real restartable transform/validate/publish/ledger job is wired; printing a date must not report successful ingestion. It waits for that job's authoritative published result. The business date is an explicit run parameter or the UTC data-interval start, so retries and historical runs do not depend on today's clock. Use the matching imports/providers for your installed Airflow version. [Airflow data intervals](https://airflow.apache.org/docs/apache-airflow/2.10.5/core-concepts/dag-run.html).

The @daily schedule is appropriate only for this daily partition/backfill illustration. Live sources with thirty-minute freshness need shorter intervals or source-ready triggers plus an end-to-end latency budget. catchup=False does not automatically process historical gaps; trigger explicit dated runs/backfill jobs.

The key design is that the same transformation logic can process any supplied business date without depending on the current system date.

I would normally run large historical backfills through a dedicated DAG or compute pool, with separate concurrency and resource limits.

## 11. How would you recover from an extended outage?

Suppose the ingestion infrastructure is unavailable for six hours.

Average daily input:

**Constant average input is 416.6667 GB/hour.**

Six-hour backlog:

**Six hours × 416.6667 GB/hour = 2,500 GB before rounding.**

**Backlog = 2.5 decimal TB.**

If the system recovers with a total processing capacity of 750 MB/s while normal average ingestion continues at 115.7 MB/s:

**Net recovery = 750 − 115.7407 MB/second.**

**Net = 634.2593 MB/second.**

Estimated catch-up time:

**2,500,000 MB / 634.2593 MB/second = 3,941.6058 seconds.**

**About 65.6934 minutes.**

If traffic is at peak rate during recovery:

**Peak-traffic recovery = 750 − 578.7037 MB/second.**

**Net = 171.2963 MB/second.**

Catch-up time becomes approximately 4.05 hours.

This calculation demonstrates why outage recovery must be included in capacity planning.

[data-warehouse-diagram:dw-ten-tb-outage]

At exact baseline rates, **2.5 TB** of six-hour backlog drains at **634.2593 MB/second** when total capacity is 750 and new traffic averages 115.7407. Catch-up is **3,941.6058 seconds / 65.6934 minutes**. Under sustained fivefold arrivals, net drain is **171.2963 MB/second**, giving **4.0541 hours**. These are constant-rate scenarios, not an observed recovery curve.

### 11.1 Disaster recovery strategy

I would implement:

- Multi-availability-zone ingestion infrastructure.
- Cross-region replication of critical raw data where permitted.
- Warehouse backups and recovery mechanisms.
- Replication of catalogs and processing metadata.
- Version-controlled infrastructure using Terraform.
- Re-creatable Airflow and Spark environments.
- Secure replication of required secrets and configurations.
- Documented failover and failback procedures.
- Periodic recovery exercises.

Test the five-minute RPO at the agreed source-acceptance/committed-publication boundary; a six-hour outage is not automatically six hours of data loss if sources retain replayable data. Recover compatible source positions, snapshots, catalogs, reference/schema versions, idempotency ledgers, access policies and encryption keys. Fence old writers during regional failover, preserve original identities even if Kafka offsets change, and verify replication lag. Asynchronous replication alone does not establish the RPO.

I would also distinguish service restoration time from complete backlog recovery time. A one-hour RTO may restore service availability before all delayed data has been processed.

[data-warehouse-diagram:dw-ten-tb-dr]

## 12. How would you monitor the entire platform?

I would implement monitoring at every architectural layer.

| Layer          | Important metrics                                        |
| -------------- | -------------------------------------------------------- |
| Source         | Extraction lag, source availability, CDC position        |
| Kafka          | Consumer lag, throughput, ISR, partition skew            |
| Object storage | Missing files, file count, file size distribution        |
| Spark          | Executor failures, shuffle spill, processing throughput  |
| Iceberg        | Small files, snapshot count, manifest size, delete files |
| Warehouse      | Load duration, query latency, queue time                 |
| Data quality   | Nulls, duplicates, invalid records, reconciliation       |
| Cost           | Compute-hours, storage growth, cost per TB               |
| Business       | Data freshness and report availability                   |

### 12.1 Example operational dashboard

[data-warehouse-diagram:dw-ten-tb-monitoring]

Illustrative snapshot only: **9.82 TB** ingested against ten expected, **428 MB/second** current throughput, streaming freshness **forty-two seconds**, **two failed batches**, Kafka lag age **twelve seconds**, Spark CPU **68%**, broker disk **78%**, warehouse compute **61%**. Ten TB/day is not a uniform intraday target, so 9.82 TB alone does not establish completeness. Source delivery manifests/ranges and elapsed deadlines matter. Broker disk is already above the sample seventy-percent warning threshold. The source has no numerical trend samples, so no historical throughput curve is invented.

### 12.2 Define operational alert thresholds

| Metric                         | Warning       | Critical            |
| ------------------------------ | ------------- | ------------------- |
| Kafka time lag                 | 60 seconds    | 120 seconds         |
| Batch delay                    | 15 minutes    | 30 minutes          |
| Broker disk utilization        | 70%           | 85%                 |
| Compute utilization            | 80% sustained | 95% sustained       |
| Ingestion backlog              | 100 GB        | 500 GB              |
| Duplicate rate                 | 0.01%         | 0.1%                |
| Critical data quality failures | Any failure   | Publication blocked |

Define evaluation windows, source-specific arrival schedules and business severity for the sample thresholds. Measure source-to-consumer publication age, per-partition contiguous committed progress, unresolved exceptions and financial/count controls together; MAX(event_time) alone can hide missing older events. For Spark Kafka reads, use checkpoint/source progress rather than assuming Kafka consumer-group commits track completed work. Do not remove rejected/unpublished eligible records from the freshness denominator.

## 13. How would you ensure cost efficiency?

At petabyte scale, small inefficiencies become expensive.

I would focus on the following optimizations.

| Optimization                                  | Expected benefit                         |
| --------------------------------------------- | ---------------------------------------- |
| CDC instead of full-table extraction          | Reduced source and ingestion load        |
| Incremental transformations                   | Reduced compute and data scanning        |
| Parquet compression                           | Reduced storage and I/O                  |
| Partition pruning                             | Reduced query scanning                   |
| Compaction                                    | Reduced metadata and scheduling overhead |
| Storage tiering                               | Reduced historical storage cost          |
| Compute autoscaling                           | Reduced idle infrastructure              |
| Materialized aggregates                       | Reduced repetitive BI computation        |
| Workload isolation                            | Predictable SLAs                         |
| Spot workers for fault-tolerant batch tasks   | Reduced eligible compute costs           |
| Predicate-aware MERGE                         | Reduced historical target scanning       |
| Native warehouse for frequently accessed data | Better serving performance               |

### 13.1 Incremental processing versus full refresh

Suppose the warehouse contains 900 TB of logical historical data and receives 10 TB of new data daily.

A full refresh would process approximately 900 TB of existing history plus 10 TB of new data.

An incremental transformation ideally processes the 10 TB of new input and only the affected historical records.

[data-warehouse-diagram:dw-ten-tb-incremental]

The ideal logical input comparison is **nine hundred ten TB full refresh** versus **ten TB incremental**, a **ninety-one-to-one ratio** and **98.9011% reduction**. Excluded work includes old target rows, historical joins, deduplication, CDC corrections, compaction and publication; actual compute savings require the actual plan.

Incremental processing is not automatically efficient. A MERGE that scans the entire historical target every five minutes can eliminate much of its expected benefit.

Therefore, I would ensure that transformations identify affected business keys or partitions and limit target scanning wherever possible.

## 14. Which warehouse platform would I select?

All three platforms can support this architecture, but the choice depends on the cloud ecosystem and workload characteristics.

| Factor                  | Redshift                 | Snowflake               | BigQuery          |
| ----------------------- | ------------------------ | ----------------------- | ----------------- |
| Preferred ecosystem     | AWS                      | Multi-cloud             | GCP               |
| Batch ingestion         | COPY                     | COPY INTO               | Load jobs         |
| Streaming ingestion     | MSK/Kinesis integration  | Snowpipe Streaming      | Storage Write API |
| Compute model           | Nodes or RPUs            | Virtual warehouses      | Slots             |
| Physical tuning control | High                     | Moderate                | Moderate          |
| Workload isolation      | WLM and separate compute | Independent warehouses  | Reservations      |
| External data           | Spectrum/Iceberg         | External/Iceberg tables | BigLake           |
| Operational complexity  | Moderate                 | Relatively low          | Relatively low    |

BigQuery's default shared load-slot pool does not guarantee available capacity or throughput; use appropriate dedicated PIPELINE capacity where required and validate regional/project limits. Redshift and Snowflake also need representative parallel-load measurements. A scalable service name is not evidence of a specific SLA. [BigQuery load-job capacity](https://docs.cloud.google.com/bigquery/docs/batch-loading-data).

For an AWS-centric enterprise, I would select:

**S3 + Kafka/MSK + Debezium + Spark/EMR + Iceberg + Redshift + Airflow.**

The major advantage is that the entire raw and standardized dataset does not need to be duplicated inside Redshift. Redshift can focus on curated, frequently accessed analytical datasets while object storage provides economical long-term retention.

I would select BigQuery for a GCP-centric enterprise prioritizing managed infrastructure, or Snowflake where independent workload scaling, SQL-centric operations and multi-cloud compatibility are major requirements.

## 15. Final capacity estimation summary

The proposed initial architecture would have the following capacity targets.

[data-warehouse-diagram:dw-ten-tb-final]

| Component                                  | Estimated requirement   |
| ------------------------------------------ | ----------------------- |
| Daily ingestion                            | 10 TB                   |
| Monthly ingestion                          | 300 TB                  |
| Annual logical ingestion                   | 3.65 PB                 |
| Daily records at 1 KB each                 | 10 billion              |
| Average ingestion throughput               | 115.7 MB/s              |
| Average records/second                     | 115,741                 |
| Peak ingestion throughput                  | 578.7 MB/s              |
| Peak records/second                        | 578,704                 |
| Initial ingestion design capacity          | 750 MB/s–1 GB/s         |
| Batch ingestion                            | 7 TB/day                |
| Streaming ingestion                        | 3 TB/day                |
| Streaming provisioned throughput           | 225.7 MB/s              |
| Kafka partitions                           | 72–96                   |
| Kafka replication factor                   | 3                       |
| Kafka aggregate disk capacity              | Approximately 40 TB     |
| Initial ingestion workers                  | Approximately 48        |
| Lakehouse target file size                 | 256–512 MB              |
| Spark processing cores for two-hour window | Approximately 400       |
| Spark executors                            | Approximately 100       |
| Spark executor memory including overhead   | Approximately 2,000 GiB |
| Bronze physical storage                    | 1.217 PB                |
| Silver physical storage                    | 360 TB                  |
| Gold physical storage                      | 90 TB                   |
| Online storage including overhead          | Approximately 2 PB      |
| Additional six-year raw archive            | Approximately 7.3 PB    |
| 30-day historical backfill                 | 300 TB                  |
| Combined backfill and live design capacity | Approximately 2.26 GB/s |

These are preliminary engineering estimates, not measured infrastructure requirements. Compression ratios, throughput per core, peak traffic distribution, storage retention, transformation complexity and analytical concurrency must all be validated through representative production-scale benchmarks.

## 16. Interview-ready answer

> I would start by converting 10 TB per day into ingestion throughput. The average throughput is approximately 116 MB/s. Assuming a five-times peak and 30% additional capacity, I would initially design for approximately 750 MB/s to 1 GB/s.
>
> I would choose a hybrid ingestion architecture, using batch ingestion for large periodic datasets and Kafka-based streaming for CDC and low-latency business events.
>
> All source data would be durably captured in object storage so that the warehouse is not the only copy of the data. I would use Spark or Flink for distributed transformations, Parquet and Iceberg for standardized lakehouse storage, and Redshift, Snowflake or BigQuery for curated analytical serving.
>
> I would optimize file sizes, initially targeting 256–512 MB for lakehouse data files, and determine Kafka partitions, ingestion workers and transformation compute using measured throughput.
>
> I would partition raw data by ingestion time and analytical data by business event time, using clustering, sorting or distribution keys based on the target warehouse and query patterns.
>
> For storage, 10 TB per day represents 3.65 PB of logical data annually. Using illustrative compression ratios, selective materialization and retention policies, I estimate approximately 2 PB of online physical storage across the bronze, silver and gold layers.
>
> For fault tolerance, I would implement durable checkpoints, ingestion manifests, processing ledgers, idempotent writes, sequence-aware CDC merges, data reconciliation and dead-letter handling.
>
> Historical backfills would run on separate compute with controlled concurrency and partition-level restartability. I would protect live ingestion SLAs and reconcile concurrent updates before publishing backfilled data.
>
> Finally, I would independently scale ingestion, transformation and serving resources, implement centralized monitoring and validate the architecture against peak traffic, failure recovery, historical reprocessing and future growth.

**The most important architectural principle is to decouple data capture from transformation and analytical serving.** At 10 TB per day, the warehouse should primarily serve governed analytical workloads, while the surrounding ingestion and lakehouse infrastructure provides durability, scalability, replayability and cost-effective historical retention.
