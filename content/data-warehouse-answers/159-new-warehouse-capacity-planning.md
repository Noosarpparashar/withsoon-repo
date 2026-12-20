# How would you perform capacity planning for a new data warehouse?

Data warehouse capacity planning is the process of estimating the **storage, compute, memory, network bandwidth, ingestion throughput, and query concurrency requirements** necessary to support current and future business workloads while meeting performance SLAs and controlling infrastructure costs.

As a data architect or senior data engineer, I would not size a warehouse based solely on its data volume. A 100 TB warehouse serving 20 analysts may require significantly less compute than a 20 TB warehouse serving thousands of concurrent dashboard users.

Capacity planning should be driven by three fundamental factors:

- **Data characteristics:** Volume, velocity, growth, retention and compression.
- **Workload characteristics:** ETL, CDC, transformations, reporting, ad hoc queries and machine learning.
- **Business requirements:** Data freshness, query latency, availability, recovery objectives and budget.

## 1. Overall capacity planning framework

[data-warehouse-diagram:capacity-planning-framework]

I would follow this process regardless of whether the target platform is Amazon Redshift, Snowflake or Google BigQuery.

## 2. Gather business and technical requirements

Before performing calculations, I would collect the following information from business stakeholders, application teams, data producers and analytics consumers.

| Requirement              | Example          |
| ------------------------ | ---------------- |
| Historical data          | 100 TB           |
| Daily ingestion          | 2 TB             |
| Annual growth            | 30%              |
| Data retention           | 3 years          |
| Registered users         | 1,000            |
| Peak concurrent queries  | 200              |
| Daily queries            | 50,000           |
| Dashboard latency SLA    | Under 5 seconds  |
| Analytical query SLA     | Under 60 seconds |
| Batch processing window  | 4 hours          |
| CDC freshness SLA        | Under 5 minutes  |
| Recovery point objective | 15 minutes       |
| Recovery time objective  | 1 hour           |
| Capacity headroom        | 30%              |

I will use these illustrative requirements throughout the answer. Actual production capacity must be validated through representative benchmarks. Unless a target utilization is stated, the 30% buffer in the numerical examples means capacity = modeled demand × 1.30. That leaves about 23.1% of provisioned capacity unused, rather than 30%. A true 30% unused-capacity target requires dividing demand by 0.70. CPU and BigQuery examples explicitly use the latter utilization-based calculation.

## 3. How would you estimate daily ingestion volumes?

### 3.1 Identify all upstream data sources

The first step is to create a comprehensive inventory of the data sources.

For example, consider an enterprise e-commerce warehouse.

| Data source       | Records per day  | Average record size | Daily volume |
| ----------------- | ---------------- | ------------------- | ------------ |
| Orders            | 50 million       | 2 KB                | 100 GB       |
| Payments          | 20 million       | 1 KB                | 20 GB        |
| Clickstream       | 1 billion        | 1 KB                | 1,000 GB     |
| Application logs  | 500 million      | 1 KB                | 500 GB       |
| Customer activity | 100 million      | 2 KB                | 200 GB       |
| Other CDC events  | 180 million      | 1 KB                | 180 GB       |
| **Total**         | **1.85 billion** | —                   | **2,000 GB** |

The basic formula is:

**Daily input volume = sum over sources of (records/day × average serialized record size).**

In this example:

- Total daily ingestion: 2 TB.
- Total daily events: 1.85 billion.
- Average event throughput: approximately 21,412 events per second.

All calculations in this example use decimal storage units, where 1 TB equals 1,000 GB.

### 3.2 Measure actual data volumes

Instead of relying entirely on estimates from application teams, I would collect historical metrics from existing systems.

| Source           | Measurement mechanism                  |
| ---------------- | -------------------------------------- |
| PostgreSQL       | WAL generation, table statistics       |
| MySQL            | Binary log volume                      |
| Kafka            | Bytes-in rate, records-in rate         |
| Amazon S3        | Object sizes and daily object creation |
| REST APIs        | Request count and payload size         |
| Debezium         | CDC event throughput                   |
| Spark            | Input bytes and input records          |
| Application logs | Daily log generation                   |

For a Kafka-based pipeline, I would collect at least several weeks of:

- Average and peak bytes per second.
- Average and peak records per second.
- Message size distribution.
- Partition-level throughput.
- Compression ratios.
- Producer retries and duplicate event rates.

### 3.3 Calculate average and peak ingestion throughput

For 2 TB of daily ingestion:

**2 × 10^12 bytes / 86,400 seconds / 10^6 ≈ 23.15 decimal MB/s.**

However, production workloads are rarely distributed evenly throughout the day.

Assume peak ingestion is five times the average.

[data-warehouse-diagram:capacity-planning-ingestion]

I would initially target an ingestion architecture capable of sustaining approximately **150 MB/s**, subject to load testing.

### 3.4 Account for batch processing windows

Suppose the same 2 TB must be ingested within a four-hour nightly batch window.

**Required four-hour input throughput = 2,000,000 MB / (4 × 3,600 seconds).**

**= 138.89 MB/s.**

With 30% additional capacity:

**Using unrounded throughput: (2,000,000 / 14,400) × 1.30 = 180.56 MB/s.**

Therefore, a pipeline that supports the average daily streaming workload might still fail the batch processing SLA.

| Processing window | Minimum throughput |
| ----------------- | ------------------ |
| 24 hours          | 23.15 MB/s         |
| 12 hours          | 46.30 MB/s         |
| 4 hours           | 138.89 MB/s        |
| 2 hours           | 277.78 MB/s        |
| 1 hour            | 555.56 MB/s        |

These are payload throughput requirements before additional overhead from retries, transformations, protocol traffic or multiple read/write passes.

### 3.5 Account for CDC amplification

CDC ingestion volume is not necessarily equal to net database growth.

Consider a customer table containing 100 million records. If an existing record is updated ten times during the day, CDC may generate ten separate events even though the table still contains only one corresponding record.

Additional ingestion overhead can come from:

- Before and after images.
- Transaction metadata.
- Delete events and tombstones.
- Schema registry metadata.
- Duplicate events and retries.
- Initial snapshots.
- Historical change tracking using SCD Type 2.

For example:

| Component                     | Daily volume |
| ----------------------------- | ------------ |
| Business payload              | 500 GB       |
| Before images                 | 150 GB       |
| CDC metadata                  | 50 GB        |
| Duplicate and retry allowance | 25 GB        |
| **Total ingestion**           | **725 GB**   |

This represents an ingestion amplification factor of 1.45.

[data-warehouse-diagram:capacity-planning-cdc-amplification]

In production, I would independently estimate incoming event volume, persistent warehouse growth and transformation I/O. They are three different capacity dimensions.

[data-warehouse-diagram:capacity-planning-dimensions]

## 4. How would you estimate annual data growth?

### 4.1 Calculate baseline annual growth

For an initial daily data volume of 2 TB:

**First-year ingestion = 2 TB/day × 365 days = 730 TB.**

Assuming 30% year-over-year growth:

**Annual input in year y: D_y = D_1 × (1 + g)^(y − 1).**

Where:

- `D_y` = annual ingestion in year `y`.
- `D_1` = first-year ingestion.
- `g` = annual growth rate.

For simplicity, assume the daily ingestion rate remains constant within each year and increases at the beginning of the following year. This storage forecast treats that input as retained append-only history. CDC event volume, updates to existing rows and net table growth must be modeled separately for a mutable warehouse; an ingestion rate alone does not establish persistent growth.

| Year   | Daily ingestion | Annual ingestion | Cumulative new data |
| ------ | --------------- | ---------------- | ------------------- |
| Year 1 | 2.00 TB         | 730.00 TB        | 730.00 TB           |
| Year 2 | 2.60 TB         | 949.00 TB        | 1,679.00 TB         |
| Year 3 | 3.38 TB         | 1,233.70 TB      | 2,912.70 TB         |
| Year 4 | 4.39 TB         | 1,603.81 TB      | 4,516.51 TB         |
| Year 5 | 5.71 TB         | 2,084.95 TB      | 6,601.46 TB         |

[data-warehouse-diagram:capacity-planning-growth]

If no data is deleted or archived, the warehouse would receive approximately 6.6 PB of new uncompressed data over five years.

### 4.2 Account for retention policies

Keeping all historical data permanently in the warehouse is often unnecessary.

A possible retention strategy is:

[data-warehouse-diagram:capacity-planning-retention]

With a rolling three-year retention policy:

| End of year | Retained new data, uncompressed |
| ----------- | ------------------------------- |
| Year 1      | 730 TB                          |
| Year 2      | 1,679 TB                        |
| Year 3      | 2,912.70 TB                     |
| Year 4      | 3,786.51 TB                     |
| Year 5      | 4,922.46 TB                     |

Notice that even with a fixed three-year retention period, storage requirements continue to increase because the newer years contain more data.

The initial 100 TB historical dataset must be accounted for separately based on its age distribution and expiration policy.

### 4.3 Perform scenario-based forecasting

I would not rely on a single growth forecast. Instead, I would prepare multiple scenarios.

| Scenario     | Annual growth | Five-year cumulative new data |
| ------------ | ------------- | ----------------------------- |
| Conservative | 10%           | 4.46 PB                       |
| Expected     | 30%           | 6.60 PB                       |
| Aggressive   | 60%           | 11.54 PB                      |
| Extreme      | 100%          | 22.63 PB                      |

Growth drivers may include new customers, product launches, increased event granularity, new data sources, geographical expansion and regulatory retention requirements.

This allows the organization to evaluate future costs and scalability before committing to an architecture.

[data-warehouse-diagram:capacity-planning-scenarios]

## 5. How would compression influence storage calculations?

Cloud data warehouses typically use columnar storage and compression to reduce storage consumption and improve analytical I/O efficiency.

### 5.1 Understand compression ratios

**Compression ratio = uncompressed size / compressed size.**

For example, if 1 TB of raw data occupies 250 GB after compression:

**One TB compressed to 250 GB is 4:1, or seventy-five percent less physical data.**

This represents a 75% reduction in storage.

Different data characteristics produce different compression ratios.

| Data characteristics             | Illustrative compression ratio |
| -------------------------------- | ------------------------------ |
| Repetitive categorical values    | 5:1–15:1                       |
| Integer columns                  | 2:1–6:1                        |
| Timestamps                       | 2:1–5:1                        |
| Transactional data               | 3:1–5:1                        |
| Application logs                 | 4:1–10:1                       |
| Random UUIDs                     | 1:1–2:1                        |
| Encrypted or compressed payloads | Approximately 1:1              |

These are indicative ranges, not guaranteed platform-specific compression ratios.

Compression depends on cardinality, data distribution, ordering, encoding and the selected storage format.

[data-warehouse-diagram:capacity-planning-compression]

### 5.2 Calculate compressed storage requirements

Assuming an average compression ratio of 4:1 and a rolling three-year retention policy:

| End of year | Uncompressed retained new data | Compressed storage |
| ----------- | ------------------------------ | ------------------ |
| Year 1      | 730 TB                         | 182.50 TB          |
| Year 2      | 1,679 TB                       | 419.75 TB          |
| Year 3      | 2,912.70 TB                    | 728.18 TB          |
| Year 4      | 3,786.51 TB                    | 946.63 TB          |
| Year 5      | 4,922.46 TB                    | 1,230.62 TB        |

At the end of Year 3:

**2,912.70 / 4 = 728.175 TB of compressed base data.**

This represents the compressed base dataset, excluding additional warehouse layers and operational overhead.

### 5.3 Account for multiple warehouse layers

A production data warehouse rarely maintains just one representation of the data.

[data-warehouse-diagram:capacity-planning-layers]

The unrounded compressed base is 728.175 TB; silver is 509.7225 TB and gold is 145.635 TB. Persistent layer storage totals 1,383.5325 TB, displayed as 1,383.53 TB. Compute totals before rounding individual displayed components.

Here, I have assumed that the silver layer consumes 70% and the gold layer consumes 20% of the compressed bronze-layer storage.

| Additional storage component      | Assumption       | Estimated storage |
| --------------------------------- | ---------------- | ----------------- |
| Bronze, silver and gold           | Calculated above | 1,383.53 TB       |
| Historical versions and snapshots | 10%              | 138.35 TB         |
| Materialized views                | 5%               | 69.18 TB          |
| **Persistent storage subtotal**   |                  | **1,591.06 TB**   |
| Capacity headroom                 | 30%              | 477.32 TB         |
| **Planning capacity**             |                  | **2,068.38 TB**   |

Although the compressed base dataset occupies only 728 TB, the complete architecture could require approximately **2.07 PB of persistent storage capacity**, including headroom.

For elastic cloud storage, this headroom is primarily a forecasting and budgeting allowance rather than a requirement to purchase unused storage.

The initial historical dataset is excluded from this Year 3 calculation, assuming that it has expired under the rolling retention policy.

### 5.4 Worked compression and storage capacity estimate

[data-warehouse-diagram:capacity-planning-storage-planner]

The model uses two decimal TB/day initially, thirty percent annual step growth, three forecast years and three-year rolling retention. Retained new input is 2,912.70 TB. A 4:1 ratio gives 728.175 TB of base data; silver/gold add ninety percent of base. Versions/materializations add fifteen percent of all three layers, giving 1,591.062375 TB before the thirty-percent buffer. Multiplying by 1.30 gives 2,068.3810875 TB, or approximately 2.07 decimal PB. This append-only forecast excludes initial historical data assumed expired, execution scratch, disaster recovery copies and external pipeline storage.

### 5.5 Platform-specific compression considerations

| Feature                    | Redshift                                   | Snowflake                 | BigQuery                  |
| -------------------------- | ------------------------------------------ | ------------------------- | ------------------------- |
| Storage format             | Columnar                                   | Columnar micro-partitions | Columnar                  |
| Compression management     | Automatic or configurable column encodings | Automatic                 | Automatic                 |
| Storage estimation         | Compressed data footprint                  | Compressed data footprint | Logical or physical bytes |
| Compute-storage separation | RG/RA3 and Serverless                      | Yes                       | Yes                       |
| Manual compression tuning  | Supported                                  | Primarily managed         | Primarily managed         |

An important distinction is that BigQuery supports both logical (uncompressed) and physical (compressed) storage billing models. Therefore, a 4:1 compression ratio does not necessarily translate into a 75% storage billing reduction when logical billing is enabled.

### 5.6 How would I measure actual compression?

I would load representative production-like datasets into each candidate warehouse, measure their logical and physical sizes, and calculate the compression ratio for each table.

For BigQuery, for example:

```sql
SELECT
    table_catalog, table_schema, table_name,
    ROUND(total_logical_bytes / POW(10, 9), 2) AS logical_gb,
    ROUND(current_physical_bytes / POW(10, 9), 2) AS current_physical_gb,
    ROUND(total_physical_bytes / POW(10, 9), 2) AS total_physical_gb,
    ROUND(fail_safe_physical_bytes / POW(10, 9), 2) AS fail_safe_gb,
    ROUND(SAFE_DIVIDE(total_logical_bytes, current_physical_bytes), 2)
        AS current_compression_ratio
FROM `my-project.region-us.INFORMATION_SCHEMA.TABLE_STORAGE`
WHERE table_schema = 'analytics'
  AND deleted = FALSE
  AND table_type = 'BASE TABLE'
ORDER BY total_logical_bytes DESC;
```

The revised query uses the required regional view and filters one dataset’s live base tables for this compression sample. It reports current physical bytes separately from total physical bytes and fail-safe bytes; divide live logical bytes by current physical bytes. Choose the matching project/location and permissions. This is a compression sample, not a whole-account billing inventory: separately include materialized views, historical/deleted data, clones, snapshots and other storage. Clone/snapshot byte counts can overstate their incremental billed storage. Metadata is delayed. [BigQuery storage metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-table-storage).

I would distinguish current physical data from historical versions and other retained storage when calculating compression ratios.

The resulting storage model should use measured table-level compression instead of assuming that every dataset compresses equally.

## 6. How would you estimate compute requirements?

Compute sizing is generally more complicated than storage sizing because it depends on the amount of work performed rather than just the amount of data stored.

### 6.1 Classify workloads

| Workload                | Primary resource requirements          |
| ----------------------- | -------------------------------------- |
| Batch ingestion         | Network, CPU, storage I/O              |
| CDC ingestion           | Continuous compute, write throughput   |
| ETL transformations     | CPU, memory, shuffle                   |
| Dashboard queries       | Low latency, high concurrency          |
| Ad hoc analytics        | CPU, memory, variable I/O              |
| Large distributed joins | Network, memory, CPU                   |
| Machine learning        | CPU, memory or accelerators            |
| Historical backfills    | High throughput and temporary capacity |
| Automatic maintenance   | Compute and storage I/O                |

Two warehouses containing identical datasets may have completely different compute requirements.

### 6.2 Estimate daily query workload

Assume the warehouse processes 50,000 queries per day.

| Query category        | Queries/day | Average data scanned | Daily logical scans |
| --------------------- | ----------- | -------------------- | ------------------- |
| Dashboard queries     | 30,000      | 500 MB               | 15 TB               |
| Operational reporting | 10,000      | 5 GB                 | 50 TB               |
| Ad hoc analytics      | 8,000       | 20 GB                | 160 TB              |
| Complex analytics     | 2,000       | 100 GB               | 200 TB              |
| **Total**             | **50,000**  | —                    | **425 TB**          |

[data-warehouse-diagram:capacity-planning-query-mix]

Complex analytical queries represent only 4% of query volume but account for approximately 47% of scanned data.

This demonstrates why query count alone is insufficient for capacity planning.

Logical bytes scanned are also not necessarily equivalent to physical disk I/O because of compression, caching, partition pruning and other engine optimizations.

### 6.3 Estimate ETL processing requirements

Suppose a nightly pipeline receives 2 TB of new data.

However, it performs several transformations.

| Processing stage              | Data read  | Data written |
| ----------------------------- | ---------- | ------------ |
| Raw ingestion                 | 2 TB       | 2 TB         |
| Cleansing and validation      | 2 TB       | 1.5 TB       |
| Deduplication and enrichment  | 1.5 TB     | 1.2 TB       |
| Fact and dimension processing | 1.2 TB     | 800 GB       |
| Business aggregations         | 800 GB     | 100 GB       |
| **Total**                     | **7.5 TB** | **5.6 TB**   |

Total logical processing I/O:

**ETL logical I/O = 7.5 TB read + 5.6 TB written = 13.1 TB.**

To complete within four hours:

**13.1 × 10^6 MB / 14,400 seconds = 909.72 MB/s.**

With 30% additional capacity:

**Using unrounded throughput: (13.1 × 10^6 / 14,400) × 1.30 = 1,182.64 MB/s.**

The warehouse and associated processing systems must collectively sustain approximately **1.18 GB/s of logical processing throughput** during the batch window.

This estimate excludes additional join-side reads, shuffle traffic, retries and spills. Actual physical I/O must be measured during testing.

[data-warehouse-diagram:capacity-planning-etl]

### 6.4 Estimate compute using CPU consumption

For a system where CPU consumption is measurable, I would estimate CPU-seconds required for representative tasks.

Assume benchmarking produces the following results:

| Query type        | Queries during peak hour | CPU-seconds/query | Total CPU-seconds |
| ----------------- | ------------------------ | ----------------- | ----------------- |
| Dashboard         | 5,000                    | 8                 | 40,000            |
| Reporting         | 1,000                    | 40                | 40,000            |
| Ad hoc            | 500                      | 200               | 100,000           |
| Complex analytics | 100                      | 1,000             | 100,000           |
| **Total**         | **6,600**                | —                 | **280,000**       |

Average CPU cores required during the peak hour:

**Average CPU cores during the hour = 280,000 CPU-seconds / 3,600 seconds = 77.78.**

If the target sustained CPU utilization is 70%:

**At seventy percent sustained utilization: (280,000 / 3,600) / 0.70 = 111.11 equivalent cores; round up to 112.**

Approximately **112 equivalent CPU cores** would be the initial CPU-based capacity estimate for this workload.

This is not the final node count. I must also account for memory, network, per-query parallelism, skew, workload scheduling and simultaneous ETL execution.

### 6.5 Estimate memory requirements

Memory is particularly important for hash joins, aggregations, sorting, window functions and intermediate execution stages.

Suppose the peak simultaneously executing workload contains:

| Query category  | Concurrent queries | Estimated working memory/query | Total memory |
| --------------- | ------------------ | ------------------------------ | ------------ |
| Dashboard       | 100                | 200 MB                         | 20 GB        |
| Reporting       | 60                 | 500 MB                         | 30 GB        |
| Ad hoc          | 30                 | 2 GB                           | 60 GB        |
| Heavy analytics | 10                 | 8 GB                           | 80 GB        |
| **Total**       | **200**            | —                              | **190 GB**   |

Assume another 100 GB is needed for execution infrastructure, caching and other overhead.

**Baseline memory = 190 GB working set + 100 GB overhead = 290 GB.**

With 30% additional headroom:

**Memory with a thirty-percent markup buffer = 290 × 1.30 = 377 GB.**

This provides an illustrative memory capacity estimate of 377 GB.

Distributed execution introduces another consideration: total available cluster memory may be sufficient while individual workers still run out of memory because of uneven data distribution.

Therefore, I would evaluate both aggregate memory usage and maximum worker-level memory usage.

[data-warehouse-diagram:capacity-planning-cpu-memory]

### 6.6 Estimate network requirements

Distributed data warehouses exchange data between workers during joins, sorts and aggregations.

Consider a transformation joining:

- Orders table: 5 TB.
- Customer activity table: 3 TB.

If both tables require full repartitioning, logical shuffle traffic could approach 8 TB for that operation.

If the shuffle must finish within 15 minutes:

**Aggregate payload shuffle throughput = 8,000 GB / 900 seconds ≈ 8.89 GB/s, or 71.11 Gbps.**

That corresponds to approximately 71.1 Gbps of aggregate payload throughput.

The actual network requirement depends on compression, locality, broadcast strategies, worker distribution and how much of the input is filtered before the shuffle.

A CPU-sufficient warehouse may still perform poorly if its network or shuffle subsystem becomes saturated.

[data-warehouse-diagram:capacity-planning-network]

## 7. How would you estimate compute capacity for Redshift, Snowflake and BigQuery?

The sizing methodology is similar across platforms, but the units of compute capacity differ.

### 7.1 Amazon Redshift

Redshift compute capacity can be expressed in provisioned nodes or Redshift Processing Units (RPUs) for Serverless.

For a provisioned cluster, I would calculate requirements based on CPU, memory, storage limits and benchmarked processing throughput.

Assume a hypothetical candidate node provides:

| Resource                          | Capacity per node |
| --------------------------------- | ----------------- |
| vCPU                              | 16                |
| RAM                               | 128 GB            |
| Sustainable processing throughput | 250 MB/s          |

Using the previous estimates:

| Constraint            | Calculation | Nodes required |
| --------------------- | ----------- | -------------- |
| CPU                   | 112 ÷ 16    | 7              |
| Memory                | 377 ÷ 128   | 3              |
| Processing throughput | 1,183 ÷ 250 | 5              |

If these workloads must share the same compute pool and the estimates already account for their simultaneous demand:

**Preliminary node count = max(CPU nodes, memory nodes, I/O nodes, storage nodes).**

The calculated minimum is seven nodes, subject to storage capacity, supported cluster configurations and benchmarking.

I might benchmark eight nodes as a candidate configuration if supported by the selected node type.

These node specifications are illustrative and do not represent a recommendation for a particular Redshift instance.

[data-warehouse-diagram:capacity-planning-redshift]

For Redshift, I would additionally consider automatic workload management, concurrency scaling, data distribution, sort keys and managed storage limits. RG and RA3 nodes support independent compute and managed storage scaling, although supported storage capacity and local execution resources still need to be evaluated.

### 7.2 Snowflake

Snowflake compute is sized primarily through virtual warehouse sizes and the number of active clusters.

The illustrative standard Gen1 warehouse credit rates follow this pattern. Generation, warehouse type, region and configuration affect actual metering; these rates do not describe every warehouse. [Snowflake size and Gen1 rates](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-size).

| Warehouse size | Standard credits/hour per cluster |
| -------------- | --------------------------------- |
| X-Small        | 1                                 |
| Small          | 2                                 |
| Medium         | 4                                 |
| Large          | 8                                 |
| X-Large        | 16                                |
| 2X-Large       | 32                                |
| 3X-Large       | 64                                |
| 4X-Large       | 128                               |

Warehouse type and configuration can affect credit consumption.

I would isolate different workload categories rather than execute everything on a single warehouse.

[data-warehouse-diagram:capacity-planning-snowflake]

These are initial benchmark configurations, not final production sizes.

I would calculate compute consumption as:

**Credits = sum over running clusters of (credits/cluster-hour × active cluster-hours).**

| Workload  | Credits/hour | Daily active hours | Daily credits |
| --------- | ------------ | ------------------ | ------------- |
| Ingestion | 4            | 8                  | 32            |
| ETL       | 16           | 4                  | 64            |
| BI        | 8            | 12                 | 96            |
| Ad hoc    | 4            | 6                  | 24            |
| **Total** | —            | —                  | **216**       |

This results in an illustrative baseline of 6,480 credits over a 30-day month, before additional clusters, serverless services and other charges.

Snowflake warehouse resizing is useful when individual queries need more resources, whereas multi-cluster warehouses are primarily useful for higher concurrency.

### 7.3 Google BigQuery

BigQuery uses slots as virtual units of computational capacity.

A slot is not equivalent to a fixed physical CPU core.

I would use representative query execution history to estimate slot-seconds consumed by different workload categories.

Assume the following workload runs continuously during a representative peak interval:

| Workload          | Query arrival rate | Average slot-seconds/query | Average slots demanded |
| ----------------- | ------------------ | -------------------------- | ---------------------- |
| Dashboard         | 8/sec              | 40                         | 320                    |
| Reporting         | 1/sec              | 300                        | 300                    |
| Complex analytics | 0.1/sec            | 2,000                      | 200                    |
| **Total**         | —                  | —                          | **820**                |

The formula is:

**Average slots required = sum over workload classes of (arrival rate × slot-seconds/query).**

Where `λ_i` represents query arrival rate and `S_i` represents average slot-seconds per query.

With a target utilization of 70%:

**820 / 0.70 = 1,171.43 slots; benchmark supported capacity around 1,200.**

I would therefore benchmark a total capacity of approximately 1,200 slots for this query workload.

ETL, CDC and backfills must be sized separately if they are not included in this workload.

[data-warehouse-diagram:capacity-planning-bq]

### Measure slot consumption

```sql
SELECT
    job_id,
    user_email,
    total_bytes_processed,
    total_slot_ms,

    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) / 1000.0 AS execution_seconds,

    SAFE_DIVIDE(
        total_slot_ms,
        TIMESTAMP_DIFF(
            end_time,
            start_time,
            MILLISECOND
        )
    ) AS average_slots

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 7 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND error_result IS NULL
AND statement_type IS DISTINCT FROM 'SCRIPT'
AND cache_hit IS NOT TRUE

ORDER BY total_slot_ms DESC;
```

For a job with:

- Total slot milliseconds: 600,000.
- Execution duration: 10 seconds.

Its average slot usage is:

**600,000 slot-milliseconds / 10,000 milliseconds = 60 average slots.**

The history example excludes cached results and SCRIPT parents when sizing executed query work. It covers successful queries only; include failures, retries and other workloads in the complete capacity model. Match project visibility and region to the workload. Average slots and consumed slot-seconds are not billable reservation capacity. [BigQuery job metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs).

I would use timeline-level slot consumption alongside pending work and contention to understand actual peak demand rather than relying only on per-query averages. Capacity-constrained consumption may understate unmet demand.

BigQuery also provides a slot estimator that uses historical workload information to model the effects of different capacity levels.

## 8. How would peak query concurrency affect sizing?

Concurrency is one of the most important factors in warehouse capacity planning.

A warehouse capable of executing one complex query in five seconds may perform poorly when 200 queries arrive simultaneously.

### 8.1 Distinguish users from concurrent queries

| Metric                           | Example |
| -------------------------------- | ------- |
| Registered users                 | 1,000   |
| Daily active users               | 600     |
| Simultaneously active users      | 200     |
| Dashboards opened simultaneously | 150     |
| Queries per dashboard            | 8       |
| Potential query burst            | 1,200   |

Although only 150 dashboards are opened, they may generate 1,200 query requests within a short interval.

Some requests may be cached, combined, queued or executed sequentially, so the actual number of concurrently running warehouse queries must be measured.

[data-warehouse-diagram:capacity-planning-burst]

### 8.2 Estimate concurrency using Little's Law

For a stable system:

**Little’s Law for a stable system: L = λ × W.**

Where:

- `L` = average number of requests in the system.
- `λ` = average request arrival rate.
- `W` = average time spent in the system.

Suppose the arrival rate is 20 queries per second and the average total response time is 10 seconds.

**20 requests/second × 10 seconds = 200 average in-flight requests.**

The system must accommodate an average of 200 in-flight queries, including any queued requests.

[data-warehouse-diagram:capacity-planning-concurrency]

With twenty arrivals/second and ten-second average response time, Little’s Law gives two hundred average in-flight requests, including queued work. Against an illustrative planning limit of 250 in-flight requests this is eighty percent, not CPU or slot utilization. This mixed-workload example does not certify a five-second BI P95 target; benchmark that class separately.

### 8.3 Understand the relationship between concurrency and latency

When concurrency increases, queries compete for CPU, memory, network bandwidth and execution capacity.

[data-warehouse-diagram:capacity-planning-saturation]

The pasted chart contains only axis labels and no measured latency points, so no numeric saturation curve is inferred.

Initially, increasing concurrency has a relatively small performance impact. However, after reaching the system's saturation point, queueing and resource contention can cause latency to increase dramatically.

This is why running production systems continuously at maximum capacity is risky.

### 8.4 Scale up versus scale out

| Factor                   | Scale up                                       | Scale out                                 |
| ------------------------ | ---------------------------------------------- | ----------------------------------------- |
| Approach                 | Increase resources available to a compute pool | Add compute capacity or independent pools |
| Best suited for          | Large, resource-intensive queries              | High concurrency and throughput           |
| Memory pressure          | Often improves                                 | Depends on execution architecture         |
| Query queueing           | May improve                                    | Often improves                            |
| Individual query latency | May improve significantly                      | Depends on platform                       |
| Cost                     | Higher compute size                            | More active compute resources             |

### Platform-specific approaches

[data-warehouse-diagram:capacity-planning-scale]

| Platform  | Scale-up approach                        | Scale-out or concurrency approach                                |
| --------- | ---------------------------------------- | ---------------------------------------------------------------- |
| Redshift  | Larger node types or higher RPU capacity | Additional nodes, concurrency scaling, isolated consumer compute |
| Snowflake | Larger virtual warehouses                | Multi-cluster or independent warehouses                          |
| BigQuery  | Increase available slot capacity         | Reservations, workload isolation and autoscaling                 |

BigQuery reservations allow different workloads to use separate compute pools, while Redshift WLM can prioritize workloads and manage contention.

### 8.5 Design for peak workload periods

[data-warehouse-diagram:capacity-planning-overlap]

No hourly concurrency measurements are supplied by the collapsed chart. Measure independent workloads and their overlap rather than inferring a time series.

I would examine whether ETL and analytical peaks overlap. This determines whether compute resources can be shared economically or should be isolated.

Production considerations include month-end financial reporting, seasonal sales events, synchronized dashboard refreshes, regional business hours, scheduled backfills and unexpected upstream recovery bursts.

## 9. How would you account for temporary and intermediate storage?

A common capacity planning mistake is calculating only persistent table storage.

Analytical queries and transformations can generate substantial temporary data during execution.

### 9.1 Sources of temporary storage

| Operation         | Temporary storage requirement           |
| ----------------- | --------------------------------------- |
| Hash joins        | Hash tables and partitioned inputs      |
| Sort operations   | Intermediate sorted runs                |
| GROUP BY          | Partial aggregation states              |
| Window functions  | Partitioned and ordered records         |
| MERGE             | Intermediate results and rewritten data |
| CTAS              | Newly materialized tables               |
| Backfills         | Staging and replacement partitions      |
| Table maintenance | Temporary rewritten blocks              |
| Large queries     | Local or remote spill data              |
| Data loading      | Staging files and rejected records      |

### 9.2 Understand shuffle and spill

[data-warehouse-diagram:capacity-planning-shuffle]

The final output of a query might contain only 10 GB, while its intermediate execution stages process several terabytes.

Therefore, final result size is not a reliable indicator of execution storage requirements.

### 9.3 Calculate temporary storage requirements

Assume the following operations can overlap during a peak processing window.

| Operation                   | Estimated peak scratch or staging footprint |
| --------------------------- | ------------------------------------------- |
| Large ETL transformations   | 8 TB                                        |
| Concurrent analytical joins | 4 TB                                        |
| MERGE staging and rewrites  | 3 TB                                        |
| Sorting and aggregation     | 2 TB                                        |
| Historical backfill         | 10 TB                                       |
| Maintenance operations      | 3 TB                                        |
| **Total**                   | **30 TB**                                   |

With 30% headroom:

**Temporary/staging footprint with markup buffer = 30 × 1.30 = 39 TB.**

I would plan for up to 39 TB of combined temporary and intermediate storage demand under these assumptions.

However, I would split this estimate into three separate categories:

| Storage category  | Examples                                               |
| ----------------- | ------------------------------------------------------ |
| Execution scratch | Local spill, shuffle, remote temporary storage         |
| Warehouse staging | Temporary tables, CTAS results, replacement partitions |
| External staging  | Object storage, ingestion files, replay datasets       |

These categories are not necessarily interchangeable or billed in the same way.

In managed warehouses, internal shuffle and spill capacity may be controlled by the compute configuration instead of directly provisioned as storage.

[data-warehouse-diagram:capacity-planning-scratch]

### 9.4 Temporary storage across warehouse platforms

| Platform        | What I would monitor                                                 |
| --------------- | -------------------------------------------------------------------- |
| Redshift        | Disk utilization, spill operations, temporary tables, redistribution |
| Snowflake       | Bytes spilled to local and remote storage, staging tables            |
| BigQuery        | Shuffle utilization, shuffle spilling, temporary query results       |
| Spark-based ETL | Executor memory, local disk usage, shuffle reads/writes              |

Snowflake documentation identifies local and remote spill as potential indicators of inadequate execution memory. BigQuery similarly exposes performance insights related to shuffle capacity and slot contention.

### 9.5 Reduce intermediate storage requirements

I would optimize queries and transformations before increasing capacity.

Consider the following query:

```sql
SELECT
    o.customer_id,
    CASE WHEN COUNT(*) = COUNT(o.order_amount)
         THEN SUM(o.order_amount) END AS total_amount,
    COUNT(*) AS order_rows,
    COUNT(*) - COUNT(o.order_amount) AS missing_amount_rows,
    MAX(CASE WHEN c.customer_id IS NULL THEN 1 ELSE 0 END)
        AS missing_customer_match
FROM fact_orders o
LEFT JOIN dim_customers c ON o.customer_id = c.customer_id
WHERE o.order_date >= DATE '2026-01-01'
GROUP BY o.customer_id;
```

The repaired comparison preserves unmatched order customers with LEFT JOIN and records missing dimension matches. Both examples return a NULL monetary total if any included order amount is unknown, with counts for reconciliation. They assume one validated dimension row per globally unique, non-NULL customer key and one currency/legal-entity scope. Enforce this key contract before executing either query; duplicate dimension keys can multiply the original join or duplicate the optimized output. If the customer dimension satisfies this contract, the order data can potentially be aggregated before joining.

```sql
WITH customer_orders AS (
    SELECT customer_id,
           CASE WHEN COUNT(*) = COUNT(order_amount)
                THEN SUM(order_amount) END AS total_amount,
           COUNT(*) AS order_rows,
           COUNT(*) - COUNT(order_amount) AS missing_amount_rows
    FROM fact_orders
    WHERE order_date >= DATE '2026-01-01'
    GROUP BY customer_id
)
SELECT o.customer_id, o.total_amount, o.order_rows, o.missing_amount_rows,
       CASE WHEN c.customer_id IS NULL THEN 1 ELSE 0 END AS missing_customer_match
FROM customer_orders o
LEFT JOIN dim_customers c ON o.customer_id = c.customer_id;
```

If the original fact table contains billions of records but only millions of distinct customers, pre-aggregation can substantially reduce the join-side intermediate dataset.

I would verify semantic equivalence, especially when working with SCD Type 2 dimensions, non-unique join keys or temporal relationships.

[data-warehouse-diagram:capacity-planning-preaggregate]

Other optimization techniques include partition pruning, column projection, broadcast joins where appropriate, incremental transformations, skew mitigation and scheduling backfills outside critical production periods.

## 10. How would you benchmark capacity estimates?

Theoretical calculations provide a starting point. They cannot accurately predict every aspect of distributed query execution.

I would perform a structured proof of concept before finalizing the production configuration.

### 10.1 Build a representative benchmark dataset

The benchmark dataset should reflect production characteristics.

| Data characteristic       | Why it matters                              |
| ------------------------- | ------------------------------------------- |
| Table sizes               | Determines scan and processing requirements |
| Column cardinality        | Affects compression and aggregation         |
| Data skew                 | Affects distributed execution               |
| NULL distribution         | Affects join and storage behavior           |
| Number of partitions      | Affects metadata and pruning                |
| Historical data           | Affects long-range queries                  |
| Update frequency          | Affects MERGE and CDC performance           |
| Duplicate records         | Affects deduplication workloads             |
| Record size               | Affects ingestion throughput                |
| Referential relationships | Affects join optimization                   |

For a new warehouse expected to contain 100 TB initially, I would perform iterative testing.

| Benchmark phase | Dataset size           | Objective                               |
| --------------- | ---------------------- | --------------------------------------- |
| Phase 1         | 100 GB                 | Validate architecture and functionality |
| Phase 2         | 1 TB                   | Establish performance baseline          |
| Phase 3         | 10 TB                  | Test distributed execution              |
| Phase 4         | 50 TB                  | Identify scaling limitations            |
| Phase 5         | 100 TB                 | Validate initial production capacity    |
| Phase 6         | Projected future scale | Validate long-term scalability          |

I would not assume performance scales linearly from 1 TB to 100 TB. Distributed joins, metadata overhead, caching, skew and spilling can produce nonlinear behavior.

[data-warehouse-diagram:capacity-planning-benchmark-scale]

### 10.2 Prepare representative query workloads

I would create a benchmark suite containing business-critical and resource-intensive queries.

| Test category       | Example                                   |
| ------------------- | ----------------------------------------- |
| Point filtering     | Retrieve a customer's transaction history |
| Partition filtering | Retrieve yesterday's orders               |
| Large scan          | Analyze three years of transactions       |
| Fact-dimension join | Calculate revenue by customer segment     |
| Fact-fact join      | Compare payments and orders               |
| Aggregation         | Monthly sales by region                   |
| Window function     | Rank customers by revenue                 |
| MERGE               | Apply millions of CDC changes             |
| SCD Type 2          | Maintain historical customer versions     |
| Dashboard           | Execute multiple simultaneous KPI queries |
| Backfill            | Reprocess 30 days of historical data      |
| Data loading        | Ingest 2 TB within the available window   |

Where applicable, I could also use standardized benchmarks such as TPC-H or TPC-DS.

TPC-DS is particularly useful for modeling complex decision-support workloads, but neither benchmark replaces testing actual business queries.

### 10.3 Perform different types of load testing

[data-warehouse-diagram:capacity-planning-load-tests]

### Baseline testing

Validate performance under normal expected daily load.

### Ramp-up testing

Gradually increase concurrency:

[data-warehouse-diagram:capacity-planning-ramp-up]

Identify the point at which throughput stops increasing proportionally and query queueing becomes significant.

### Spike testing

Simulate unexpected traffic surges, synchronized dashboard refreshes or month-end reporting.

### Stress testing

Increase load beyond the expected production maximum and verify graceful degradation, admission controls, autoscaling and workload priorities.

### Soak testing

Run production-like workloads continuously for 24–72 hours or longer where necessary.

This can reveal accumulating CDC lag, storage growth, maintenance interference, resource leaks and progressively degrading performance.

### 10.4 Measure key performance indicators

| Metric                | Purpose                         |
| --------------------- | ------------------------------- |
| P50 query latency     | Typical user experience         |
| P95 query latency     | Performance for most queries    |
| P99 query latency     | Tail latency                    |
| Queries per second    | Query throughput                |
| Queue wait time       | Capacity contention             |
| CPU utilization       | Compute saturation              |
| Memory utilization    | Memory pressure                 |
| Bytes scanned         | Query efficiency                |
| Shuffle bytes         | Distributed processing overhead |
| Spill bytes           | Execution resource pressure     |
| Ingestion throughput  | Data loading capacity           |
| CDC lag               | End-to-end freshness            |
| Batch completion time | ETL SLA compliance              |
| Cost per query        | Economic efficiency             |
| Cost per TB processed | Processing efficiency           |
| Query failure rate    | Reliability                     |

I would evaluate the complete SLA rather than optimizing average query latency alone.

For example, a warehouse with an average response time of two seconds but a P99 response time of two minutes may still provide an unacceptable dashboard experience.

### 10.5 Benchmark multiple capacity configurations

Suppose I benchmark four hypothetical configurations.

The normalized monthly cost index uses the smallest configuration as a baseline of 1.0.

| Metric                    | Config A | Config B | Config C | Config D |
| ------------------------- | -------- | -------- | -------- | -------- |
| Relative compute capacity | 1×       | 2×       | 3×       | 4×       |
| P95 dashboard latency     | 12 sec   | 6.8 sec  | 3.2 sec  | 2.8 sec  |
| Concurrent query test     | 200      | 200      | 200      | 200      |
| P95 queue wait            | 30 sec   | 10 sec   | 0.8 sec  | 0.4 sec  |
| ETL completion            | 7.2 hr   | 4.5 hr   | 3.1 hr   | 2.8 hr   |
| CDC lag                   | 15 min   | 7 min    | 2 min    | 1 min    |
| Relative monthly cost     | 1.0×     | 1.8×     | 2.5×     | 3.4×     |
| Meets all SLAs            | No       | No       | Yes      | Yes      |

[data-warehouse-diagram:capacity-planning-benchmark-results]

In this example, Configuration C is the most cost-efficient configuration that satisfies all defined SLAs.

Configuration D costs 36% more than Configuration C but improves dashboard latency by only 0.4 seconds.

This illustrates diminishing returns from additional compute capacity.

**The objective is not to select the fastest warehouse. The objective is to select the lowest-cost configuration that consistently meets business requirements with sufficient operational headroom.**

### 10.6 Test with cold and warm caches

Caching can significantly influence benchmark results.

| Test condition                        | Purpose                               |
| ------------------------------------- | ------------------------------------- |
| Result cache disabled or bypassed     | Measure actual query execution        |
| Cold compute cache where controllable | Measure initial data access           |
| Warm compute cache                    | Measure repeated analytical workloads |
| Mixed cache workload                  | Simulate realistic production usage   |
| Newly arriving data                   | Evaluate continuous ingestion effects |

I would perform repeated runs and compare median, P95 and P99 performance instead of relying on the fastest execution.

I would also ensure that all tested platforms return equivalent query results and use comparable data layouts, resource isolation and workload conditions.

[data-warehouse-diagram:capacity-planning-cache]

## 11. How would you estimate overall warehouse costs?

Capacity planning should include a financial model because warehouse performance and cost are closely related.

**Total cost = storage + compute + ingestion + network + maintenance + backup + monitoring + support, without double counting shared charges.**

### 11.1 Platform-specific cost components

| Cost component      | Redshift                                | Snowflake                            | BigQuery                        |
| ------------------- | --------------------------------------- | ------------------------------------ | ------------------------------- |
| Compute             | Node-hours or RPU consumption           | Credits                              | Bytes billed or slot capacity   |
| Storage             | Managed or node-associated storage      | Compressed storage                   | Logical or physical storage     |
| Concurrency         | Scaling or additional compute           | Additional clusters                  | Additional slot capacity        |
| Maintenance         | Compute and applicable services         | Compute and serverless services      | Query and background processing |
| Ingestion           | Pipeline and applicable warehouse costs | Warehouses or ingestion services     | Load or streaming-related costs |
| Disaster recovery   | Snapshots and replication               | Historical retention and replication | Snapshots and replication       |
| External processing | Spectrum and related services           | External data processing             | External and federated queries  |

Actual monetary costs depend on the cloud region, edition, pricing agreement, service configuration and workload.

### 11.2 Estimate cost per unit of business workload

Rather than monitoring only the total monthly bill, I would calculate unit economics.

| Metric                 | Calculation                                        |
| ---------------------- | -------------------------------------------------- |
| Cost per TB ingested   | Ingestion costs ÷ TB ingested                      |
| Cost per TB stored     | Storage costs ÷ average retained TB                |
| Cost per 1,000 queries | Query compute costs ÷ query count × 1,000          |
| Cost per pipeline run  | Pipeline compute and associated costs ÷ executions |
| Cost per customer      | Attributed warehouse costs ÷ customers             |
| Cost per dashboard     | Attributed BI costs ÷ dashboard executions         |

These metrics reveal whether increasing costs are justified by business growth or indicate decreasing efficiency.

[data-warehouse-diagram:capacity-planning-cost]

For example, if data volume increases by 30% and warehouse costs increase by 100%, I would investigate query efficiency, retention, concurrency, resource utilization and automatic maintenance overhead.

## 12. How would you account for fault tolerance and recovery capacity?

Production capacity must also support abnormal operating conditions.

Suppose the warehouse ingestion pipeline normally receives 2 TB per day but becomes unavailable for 12 hours.

Backlog accumulated:

**Backlog at the initial average arrival rate = 2 TB/day × 12 / 24 = 1 TB.**

If the backlog must be cleared within two hours:

**Additional catch-up throughput = 1,000,000 MB / 7,200 seconds ≈ 138.89 MB/s.**

New incoming data continues arriving at an average of 23.15 MB/s.

**Catch-up plus ongoing average input ≈ 138.89 + 23.15 = 162.04 MB/s.**

With 30% additional headroom:

**Using unrounded rates: (1,000,000 / 7,200 + 2,000,000 / 86,400) × 1.30 = 210.65 MB/s.**

[data-warehouse-diagram:capacity-planning-recovery]

The worked case clears a twelve-hour, one-TB backlog in two hours while accepting average new traffic, then adds a thirty-percent capacity buffer. This is a recovery throughput exercise, not evidence that the earlier one-hour RTO is met. If RTO includes restoring freshness within one hour, even allowing the whole hour for catch-up requires about 391.20 MB/s with the same buffer; reserve restoration time and test failures and peak arrivals separately.

An ingestion system sized only for normal traffic may be unable to recover within the required recovery window.

I would also reserve or ensure access to sufficient capacity for disaster recovery failover, Kafka replay, historical backfills, failed batch retries, warehouse restoration, source snapshots and maintenance operations.

These recovery workloads do not necessarily require permanently running compute. Elastic capacity can be activated when needed, provided quotas, scaling limits and availability have been validated.

## 13. How would you monitor and continuously revise capacity?

Capacity planning is not a one-time exercise. I would establish a continuous capacity management process.

### 13.1 Platform-specific monitoring

| Monitoring area      | Redshift                     | Snowflake                    | BigQuery                        |
| -------------------- | ---------------------------- | ---------------------------- | ------------------------------- |
| Query history        | `SYS_QUERY_HISTORY`          | `QUERY_HISTORY`              | `INFORMATION_SCHEMA.JOBS`       |
| Execution details    | `SYS_QUERY_DETAIL`           | Query Profile                | Execution graph                 |
| Workload demand      | CloudWatch and WLM metrics   | `WAREHOUSE_LOAD_HISTORY`     | `JOBS_TIMELINE`                 |
| Compute consumption  | CloudWatch and usage metrics | `WAREHOUSE_METERING_HISTORY` | Slot and reservation metrics    |
| Table storage        | `SVV_TABLE_INFO`             | `TABLE_STORAGE_METRICS`      | `TABLE_STORAGE`                 |
| Ingestion monitoring | `SYS_LOAD_HISTORY`           | `COPY_HISTORY`               | Load jobs and ingestion metrics |

### 13.2 Define capacity monitoring thresholds

These would be my initial operational thresholds, subsequently adjusted based on production observations.

| Metric                    | Warning condition                | Potential action                     |
| ------------------------- | -------------------------------- | ------------------------------------ |
| CPU utilization           | Above 70% sustained              | Investigate or increase compute      |
| Memory utilization        | Above 80% sustained              | Optimize joins or increase resources |
| Storage quota utilization | Above 75%                        | Forecast expansion requirements      |
| Slot contention           | Persistent during business hours | Increase or redistribute slots       |
| Query P95 latency         | Exceeds 5-second BI SLA          | Analyze execution and queueing       |
| ETL completion time       | Exceeds 3.5 hours                | Optimize before four-hour SLA breach |
| CDC lag                   | Above 3 minutes                  | Increase processing throughput       |
| Remote spilling           | Persistent or increasing         | Investigate memory-intensive queries |
| Monthly spending          | More than 20% above forecast     | Perform cost attribution             |
| Data growth               | Consistently exceeds forecast    | Revise capacity model                |

The important distinction is between resource utilization and resource saturation. High CPU utilization can be acceptable when throughput is good, queues are short and all SLAs are satisfied.

[data-warehouse-diagram:capacity-planning-observability]

### 13.3 Forecast when capacity will be exhausted

Suppose a warehouse has a fixed storage quota of 500 TB.

Current storage utilization is 350 TB, and net physical storage growth is 2 TB per day.

**Days to hard quota = (500 − 350) TB / 2 TB/day = 75 days.**

However, if the operational threshold is 80%:

**Eighty-percent operational threshold = 500 × 0.80 = 400 TB.**

**Days to operational threshold = (400 − 350) TB / 2 TB/day = 25 days.**

The team should prepare to expand capacity within 25 days rather than waiting until the storage quota is exhausted.

For elastic storage architectures, I would use similar forecasting to predict future costs, quota constraints, retention requirements and backup growth.

[data-warehouse-diagram:capacity-planning-capacity-deadline]

## 14. Final production capacity planning example

Combining the previous calculations, the preliminary capacity plan for our hypothetical enterprise warehouse would look like this.

[data-warehouse-diagram:capacity-planning-summary]

The illustrative plan retains three years of new append-only data, assumes 4:1 compression, uses a thirty-percent markup buffer where stated, targets BI P95 under five seconds, ETL within four hours and CDC freshness under five minutes. The two-hour catch-up example needs separate reconciliation with the one-hour RTO.

### Proposed high-level production architecture

[data-warehouse-diagram:capacity-planning-architecture]

I would start with benchmark-validated baseline compute and use elastic scaling for variable workloads instead of permanently provisioning the maximum five-year forecast.

## 15. Common capacity planning mistakes

| Mistake                                       | Consequence                           |
| --------------------------------------------- | ------------------------------------- |
| Sizing compute based only on storage          | Insufficient processing performance   |
| Using average traffic instead of peak traffic | Production SLA violations             |
| Ignoring CDC amplification                    | Ingestion backlog                     |
| Assuming identical compression ratios         | Incorrect storage forecasts           |
| Ignoring multiple data layers                 | Underestimated storage costs          |
| Ignoring intermediate data                    | Excessive spilling and query failures |
| Confusing user count with query concurrency   | Underestimated compute demand         |
| Ignoring ETL and BI workload overlap          | Resource contention                   |
| Assuming linear scalability                   | Incorrect performance projections     |
| Ignoring disaster recovery workloads          | Extended recovery periods             |
| Benchmarking only cached queries              | Misleading performance results        |
| Provisioning all future capacity upfront      | Unnecessary compute costs             |
| Ignoring automatic maintenance costs          | Unexpected monthly bills              |
| Not revisiting capacity estimates             | Gradual SLA degradation               |

## 16. Interview-ready answer

**How would you perform capacity planning for a new data warehouse?**

I would approach capacity planning across five dimensions: data volume, storage, compute, concurrency and operational resilience.

First, I would gather business requirements such as data freshness, retention, expected query latency, batch processing windows, concurrent users, RPO, RTO and budget.

Next, I would estimate daily ingestion by profiling each upstream source, measuring record counts, average payload sizes, peak throughput and CDC amplification. I would forecast annual growth using conservative, expected and aggressive scenarios while accounting for rolling retention.

For storage sizing, I would measure actual compression ratios using representative datasets and include raw, cleansed and curated layers, historical versions, snapshots, materialized views, staging data and operational headroom.

For compute sizing, I would classify workloads into ingestion, ETL, BI, ad hoc analytics and backfills. I would estimate CPU consumption, memory requirements, scan throughput, network shuffle and intermediate storage. Depending on the warehouse platform, I would translate these requirements into Redshift nodes or RPUs, Snowflake warehouse sizes and cluster counts, or BigQuery slot capacity.

I would pay particular attention to peak concurrency because simultaneous dashboard queries and heavy transformations can create significant resource contention. I would isolate critical workloads and configure autoscaling, query priorities and workload-specific capacity.

Finally, I would benchmark several configurations using production-like data and query patterns. I would perform baseline, concurrency, spike, stress and recovery testing while measuring latency, throughput, resource utilization and cost. I would select the most cost-efficient configuration that consistently satisfies the required SLAs and continuously revise the capacity model using production monitoring.

**Key takeaway:** Capacity planning is not about calculating how much data a warehouse can store. It is about determining how much data the warehouse can ingest, process, transform and serve within defined SLAs at an acceptable cost, including during peak traffic and failure scenarios.

All numerical estimates and benchmark results in this answer are illustrative design assumptions, not measurements from a deployed warehouse. Final production sizing requires actual workload profiling, platform-specific quotas, regional pricing and representative performance testing.

### Official references

- [BigQuery storage metadata, regional scope and byte fields](https://docs.cloud.google.com/bigquery/docs/information-schema-table-storage)
- [BigQuery storage and compute separation](https://docs.cloud.google.com/bigquery/docs/storage_overview)
- [BigQuery query history and slot consumption](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs)
- [Redshift nodes and managed storage](https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-clusters.html)
- [Snowflake size and standard Gen1 credit consumption](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-size)

The SQL examples are documentation and have not been executed against a live cloud warehouse.
