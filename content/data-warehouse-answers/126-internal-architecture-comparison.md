# Compare the internal architectures of Redshift, Snowflake, and BigQuery.

Amazon Redshift, Snowflake, and Google BigQuery are distributed cloud data warehouses designed to process large-scale analytical workloads using columnar storage and massively parallel processing (MPP).

Although all three platforms solve similar problems, they differ significantly in how they organize compute resources, distribute data, execute queries, manage metadata, scale infrastructure, and isolate workloads.

The fundamental architectural difference is:

- **Redshift:** Node-and-slice-based distributed processing, with provisioned clusters and serverless compute options.
- **Snowflake:** Independent virtual warehouses operating on a shared persistent storage layer.
- **BigQuery:** Serverless distributed query execution using dynamically scheduled computational resources called slots.

Modern versions of all three platforms support independent scaling of storage and compute, but the implementation and level of abstraction differ.

## 1. High-level architecture comparison

[data-warehouse-diagram:dw-architecture-architecture]

These are different current architectural abstractions. Provisioned Redshift coordinates node/slice MPP against managed storage in supported modern configurations. Snowflake separates shared cloud services, independent warehouses and persistent storage. BigQuery coordinates distributed slot work whose workers read persistent Colossus storage directly and exchange **intermediate** data through shuffle; storage is not downstream of shuffle in a mandatory serial pipeline.

### 1.1 Architectural comparison table

| Component                  | Redshift                                        | Snowflake                                    | BigQuery                                |
| -------------------------- | ----------------------------------------------- | -------------------------------------------- | --------------------------------------- |
| Architecture               | Node-based MPP and serverless                   | Multi-cluster shared data                    | Serverless distributed MPP              |
| Query engine               | Redshift distributed SQL engine                 | Snowflake SQL engine                         | Dremel                                  |
| Compute unit               | Node, slice or RPU                              | Virtual warehouse                            | Slot                                    |
| Persistent storage         | Redshift Managed Storage for modern node types  | Cloud object storage                         | Colossus                                |
| Data format                | Compressed columnar blocks                      | Columnar micro-partitions                    | Columnar Capacitor format               |
| Data distribution          | KEY, EVEN, ALL, AUTO                            | Automatically managed                        | Automatically managed                   |
| Physical optimization      | Distribution and sort keys                      | Micro-partition clustering                   | Partitioning and clustering             |
| Metadata management        | System catalogs and internal services           | Cloud services layer                         | Managed metadata services               |
| Compute scaling            | Resize, concurrency scaling, serverless scaling | Warehouse resizing and multi-cluster scaling | Dynamic slot allocation and autoscaling |
| Workload isolation         | WLM, separate clusters/workgroups               | Independent warehouses                       | Reservations and assignments            |
| Infrastructure control     | Relatively high in provisioned mode             | Moderate                                     | Low                                     |
| Operational responsibility | Moderate                                        | Low                                          | Very low                                |

## 2. How does each platform execute distributed queries?

Consider the same analytical query running on all three platforms.

Assume we have:

| Table          | Size   | Number of records |
| -------------- | ------ | ----------------- |
| `fact_sales`   | 10 TB  | 20 billion        |
| `dim_customer` | 100 GB | 100 million       |
| `dim_product`  | 5 GB   | 5 million         |

```sql
SELECT
    c.country,
    p.category,
    SUM(s.sales_amount) AS total_sales
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
JOIN dim_product p
    ON s.product_id = p.product_id
WHERE s.sale_date >= '2026-01-01'
GROUP BY
    c.country,
    p.category
ORDER BY total_sales DESC;
```

The same logical query can have different physical plans. The CREATE examples are independent platform variants, not one executable cross-platform script. Use the selected database/schema, create the dimensions and warehouses before querying them and preserve equivalent types, source cut and access scope. For this teaching dataset, sales_amount is an additive metric in one approved currency/reporting scope, with one intended dimension match per key. Historical/SCD relationships require the appropriate as-of join; duplicated dimension keys can inflate totals on every engine.

### 2.1 Amazon Redshift query execution

Redshift provisioned clusters use a leader node, compute nodes and slices.

### Step 1: Query submission

The client submits the SQL query to the leader node through JDBC, ODBC or another supported interface.

The leader node performs SQL parsing, semantic analysis, permission validation, query optimization and execution planning.

[data-warehouse-diagram:dw-architecture-rsquery]

### Step 2: Query optimization

The optimizer examines:

- Table statistics and estimated cardinality.
- Distribution keys and distribution styles.
- Sort keys.
- Estimated join costs.
- Available execution resources.
- Potential network redistribution.

Suppose the sales and customer tables are both distributed by `customer_id`.

```sql
CREATE TABLE fact_sales (
    sale_id BIGINT,
    customer_id BIGINT,
    product_id BIGINT,
    sale_date DATE,
    sales_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(sale_date);
```

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT,
    country VARCHAR(100)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

Compatible customer distribution-key types and the eligible equality join can colocate matching rows. Confirm the actual DS_DIST_NONE/other plan indicators and filtered skew rather than inferring the whole query is movement-free. The referenced product dimension also needs a definition, for example:

```sql
CREATE TABLE dim_product (
    product_id BIGINT,
    category VARCHAR(100)
)
DISTSTYLE AUTO;
```

Its source size is five GB, so broadcasting or ALL replication should be evaluated from filtered size, memory and workload evidence rather than assuming that every dimension is small.

### Step 3: Parallel execution across slices

Assume the cluster contains four compute nodes, each having four slices.

Illustrative allocation of a ten-decimal-TB table over four nodes × four slices = sixteen slices, assuming even logical data size. Node/slice configurations are examples, not specifications of a named node type.

Each slice processes approximately:

**Ten decimal TB / sixteen illustrative slices = 625 logical GB/slice, before skew and row-width/compression differences.**

Each slice can independently perform scanning, filtering, local joins, partial aggregation and intermediate result generation.

[data-warehouse-diagram:dw-architecture-slices]

The leader coordinates execution through compiled execution segments and streams.

### Step 4: Data redistribution

When tables are not colocated on the required join key, Redshift may redistribute rows or broadcast a smaller relation.

The `EXPLAIN` plan contains useful redistribution indicators.

| Indicator          | Meaning                           |
| ------------------ | --------------------------------- |
| `DS_DIST_NONE`     | Joined data is already colocated  |
| `DS_DIST_ALL_NONE` | Inner table is already replicated |
| `DS_BCAST_INNER`   | Inner relation is broadcast       |
| `DS_DIST_INNER`    | Inner relation is redistributed   |
| `DS_DIST_OUTER`    | Outer relation is redistributed   |
| `DS_DIST_BOTH`     | Both relations are redistributed  |

Redistributing two multi-terabyte tables can be extremely expensive.

In our example, the customer join may be colocated, but the product join could require redistribution or broadcasting, depending on its distribution and estimated size.

### Step 5: Final aggregation

Compute nodes perform partial aggregation and any necessary distributed combination of intermediate results. The leader coordinates final result processing and returns the result to the client.

### Production considerations

Redshift performance is particularly sensitive to data distribution and resource utilization.

For example, if 50% of sales records belong to a single customer ID, one slice could receive a disproportionate amount of work. Even when the other slices finish, the query waits for the overloaded slice.

Important optimization techniques include appropriate distribution keys, sort keys, automatic table optimization, compression, workload management and monitoring data skew.

### 2.2 Snowflake query execution

Snowflake uses three major architectural layers:

1. Cloud services.
2. Query processing through virtual warehouses.
3. Persistent cloud storage.

### Step 1: Query submission to cloud services

The cloud services layer handles authentication, authorization, metadata lookup, transaction coordination, query compilation and optimization.

Unlike the traditional Redshift provisioned architecture, query coordination services are architecturally separated from the user-selected compute warehouse.

### Step 2: Micro-partition pruning

Snowflake automatically organizes standard tables into micro-partitions.

The general fifty-to-five-hundred-MB range is measured **before compression**. Users do not configure it as a fixed file size or a warehouse ownership boundary. [Snowflake micro-partitions](https://docs.snowflake.com/en/user-guide/tables-clustering-micropartitions).

Suppose the sales table contains the following micro-partitions.

[data-warehouse-diagram:dw-architecture-sfprune]

For the supplied January-2026-onward predicate, the illustrative **January–June 2025 and July–December 2025** micro-partitions can be excluded, while **January–March, April–June and July–December 2026** remain candidates. Two of five units are excluded; unequal sizes prevent equating that count to a forty-percent byte/runtime saving.

Snowflake uses metadata associated with micro-partitions to eliminate irrelevant data before or during scanning.

There is no requirement to manually define static date partitions as in BigQuery.

### Step 3: Virtual warehouse allocation

The query executes on the selected already-created/granted warehouse; the later creation examples show possible definitions of that environment.

```sql
USE WAREHOUSE ETL_WH;
```

A virtual warehouse contains an independent MPP compute cluster.

Its workers retrieve the required data from persistent storage or their local warehouse cache.

### Step 4: Distributed query processing

Warehouse workers execute parallel scans, filters, joins, aggregations and sorting operations.

Snowflake determines the appropriate data movement and join strategy internally. Users do not specify distribution keys to assign table rows permanently to individual compute nodes.

For a large join, Snowflake may repartition intermediate data using the join key. For a smaller relation, broadcasting may be more efficient.

### Step 5: Memory management and spilling

If a hash join or aggregation requires more memory than the warehouse can provide, intermediate data may spill to local storage or remote storage.

Remote spilling can significantly increase execution time.

The production response would be to inspect the query profile and determine whether to optimize the SQL, reduce intermediate data or increase warehouse size.

### Step 6: Result generation and caching

Snowflake supports several distinct forms of caching.

| Cache                        | Purpose                                                     |
| ---------------------------- | ----------------------------------------------------------- |
| Persisted query result cache | Reuse eligible previously computed results                  |
| Warehouse data cache         | Reuse table data previously accessed by a running warehouse |
| Metadata                     | Reduce planning and scanning work                           |

Warehouse suspension generally removes the local warehouse cache, but eligible persisted query results can remain reusable independently of that warehouse.

### Production considerations

Snowflake provides less direct control over physical data distribution than Redshift. Instead, engineers focus on:

- Micro-partition pruning efficiency.
- Clustering quality.
- Warehouse sizing.
- Query concurrency.
- Local and remote spilling.
- Cache utilization.
- Query profile analysis.

A major benefit is that ETL and BI teams can access the same tables through different compute warehouses without competing for the same warehouse CPU and memory.

### 2.3 BigQuery query execution

BigQuery takes resource abstraction further.

Its major underlying technologies include:

| Technology          | Responsibility                            |
| ------------------- | ----------------------------------------- |
| Dremel              | Distributed query processing              |
| Colossus            | Persistent distributed storage            |
| Jupiter             | High-bandwidth networking                 |
| Borg                | Infrastructure and resource orchestration |
| Capacitor           | Columnar data representation              |
| Distributed shuffle | Intermediate execution data exchange      |

Dremel, Colossus, Jupiter and Borg are public architectural descriptions rather than separately user-provisioned BigQuery services or a fixed hardware contract for each query. Capacitor describes the managed columnar representation. [Google storage/compute architecture](https://cloud.google.com/blog/products/bigquery/separation-of-storage-and-compute-in-bigquery).

[data-warehouse-diagram:dw-architecture-bqcomponents]

### Step 1: Query submission

The query is submitted through the BigQuery API, console, JDBC driver or another supported client.

BigQuery validates the query, checks permissions, resolves metadata and generates an execution plan.

### Step 2: Partition and cluster pruning

Suppose the fact table was created as follows.

```sql
CREATE TABLE analytics.fact_sales (
    sale_id INT64,
    customer_id INT64,
    product_id INT64,
    sale_date DATE,
    sales_amount NUMERIC
)
PARTITION BY sale_date
CLUSTER BY customer_id, product_id
OPTIONS (
    require_partition_filter = TRUE
);
```

BigQuery uses the date predicate to eliminate unnecessary partitions.

Clustering metadata may further eliminate storage blocks when relevant filters are applied.

Unlike Redshift, the clustering columns do not define permanent node ownership and do not guarantee colocated joins.

### Step 3: Execution graph generation

BigQuery divides the query into stages containing multiple parallel work units.

[data-warehouse-diagram:dw-architecture-bqgraph]

A conceptual graph scans relevant fact/dimension data, exchanges necessary intermediates, joins and aggregates, then returns the ordered result. The optimizer can reorder or fuse stages and introduce repartitioning; no exact measured stage graph is supplied here.

### Step 4: Dynamic slot allocation

A slot is a virtual unit of computational capacity.

BigQuery allocates available slots to execute work units within each stage. The allocation can change during query execution.

For example:

[data-warehouse-diagram:dw-architecture-bqslots]

The source illustrative allocations are **scan two thousand, joins 1,500, partial aggregation eight hundred, final aggregation one hundred and result processing twenty slots**. Stages can overlap and their durations are unspecified, so these counts cannot be summed into billed slots or slot-hours.

The number of available slots depends on workload demand, reservations, quotas, scheduler decisions and the amount of useful parallelism.

### Step 5: Distributed shuffle

BigQuery uses a distributed shuffle infrastructure to exchange intermediate data between execution stages.

For a customer join, workers can repartition rows using `customer_id`. The corresponding records are then processed together by workers responsible for the join.

Excessive shuffle can become a major performance bottleneck, particularly for:

- Large many-to-many joins.
- High-cardinality aggregations.
- Skewed join keys.
- Unnecessary sorting.
- Queries generating large intermediate datasets.

### Step 6: Adaptive execution

BigQuery can modify the execution graph at runtime, introduce repartitioning stages and use speculative execution to reduce the impact of slow work units.

Dynamic plans can introduce repartitioning and speculative work and use slots as they become available. That does not guarantee a particular allocation, speedup or absence of hot-key skew. [Query execution using slots](https://docs.cloud.google.com/bigquery/docs/slots).

### Production considerations

Engineers generally do not manage compute nodes, local disks or fixed slice distribution.

Instead, they optimize partition pruning, bytes scanned, slot consumption, shuffle volume, workload reservations and query structure.

### 2.4 Distributed query execution comparison

| Feature                                   | Redshift                        | Snowflake                                     | BigQuery                                |
| ----------------------------------------- | ------------------------------- | --------------------------------------------- | --------------------------------------- |
| Execution coordination                    | Leader node in provisioned mode | Cloud services and warehouse execution engine | Dremel                                  |
| Parallel processing                       | Compute node slices             | Warehouse workers                             | Slot-scheduled work units               |
| Permanent data distribution control       | Supported                       | Not exposed                                   | Not exposed                             |
| Join data movement                        | Redistribution and broadcast    | Internally managed exchange                   | Distributed shuffle                     |
| Colocated joins through distribution keys | Yes                             | No explicit control                           | No explicit control                     |
| Resource scaling                          | Cluster or serverless capacity  | Warehouse level                               | Reservation and dynamic execution level |
| Primary diagnostic tool                   | EXPLAIN and system views        | Query Profile                                 | Execution graph                         |
| Major bottleneck examples                 | Slice skew, redistribution      | Spilling, warehouse contention                | Shuffle, slot contention                |

**Key distinction:** Redshift allows the engineer to influence where rows are distributed. Snowflake allows the engineer to select which compute cluster processes a query. BigQuery primarily allows the engineer to control the capacity pool from which distributed execution resources are scheduled.

## 3. How do they manage metadata?

Metadata is fundamental to distributed query performance. Without accurate metadata, a warehouse would need to inspect significantly more data to determine how to execute queries efficiently.

All three platforms maintain metadata for schemas, permissions, statistics, physical storage, transactions and query optimization. However, their metadata architectures differ.

### 3.1 Redshift metadata management

Redshift exposes PostgreSQL-derived system catalogs alongside Redshift-specific system tables and views.

### Types of metadata

| Metadata category | Examples                             |
| ----------------- | ------------------------------------ |
| Schema            | Tables, columns, data types          |
| Distribution      | Distribution key and style           |
| Sorting           | Sort keys and sortedness             |
| Statistics        | Row counts and cardinality estimates |
| Storage           | Block allocation and compression     |
| Security          | Users, roles and privileges          |
| Execution         | Query plans and runtime metrics      |
| External tables   | AWS Glue Data Catalog integration    |

### System catalog tables and views

```sql
SELECT *
FROM pg_table_def
WHERE tablename = 'fact_sales'
  AND schemaname = 'public';
```

The revised catalog query targets public.fact_sales in the selected database. PG_TABLE_DEF visibility also depends on permissions and search_path, so no row does not necessarily prove that a table is absent. Use the corresponding schema/current database for the other variants.

To inspect table health:

```sql
SELECT
    "schema",
    "table",
    diststyle,
    sortkey1,
    size,
    unsorted,
    stats_off,
    skew_rows
FROM svv_table_info
WHERE "table" = 'fact_sales'
  AND "schema" = 'public';
```

This helps identify stale statistics, unsorted data, distribution skew and inefficient table design.

### Zone maps

Redshift maintains block-level metadata containing minimum and maximum values.

Suppose the table is sorted by `sale_date`.

| Block | Minimum date | Maximum date | Query action |
| ----- | ------------ | ------------ | ------------ |
| 1     | Jan 2025     | Mar 2025     | Skip         |
| 2     | Apr 2025     | Jun 2025     | Skip         |
| 3     | Jul 2025     | Dec 2025     | Skip         |
| 4     | Jan 2026     | Mar 2026     | Scan         |
| 5     | Apr 2026     | Jun 2026     | Scan         |

For a query filtering data from January 2026 onward, Redshift can skip the first three blocks.

[data-warehouse-diagram:dw-architecture-zone]

The effectiveness of zone maps depends partly on the physical organization of the data.

### Statistics maintenance

The optimizer uses table statistics to estimate row counts, predicate selectivity and join cardinality.

Incorrect statistics could cause the optimizer to broadcast a relation that is significantly larger than expected.

```sql
ANALYZE fact_sales;
```

Redshift supports automatic statistics maintenance, but engineers should monitor statistics freshness for large or frequently modified tables.

### External metadata

Redshift can integrate with the AWS Glue Data Catalog for external datasets.

[data-warehouse-diagram:dw-architecture-external]

This makes Redshift particularly suitable for architectures already using Glue, S3, EMR and other AWS data services.

### 3.2 Snowflake metadata management

Snowflake manages metadata through its cloud services layer.

The cloud services layer maintains shared state independently of individual virtual warehouses. Suspending a warehouse does not remove table definitions, access policies or persistent table data.

### Micro-partition metadata

Snowflake maintains metadata describing individual micro-partitions, including information such as:

- Minimum and maximum column values.
- Number of distinct values.
- Other statistics used for query optimization.
- Storage references and table version information.

Consider the following query:

```sql
SELECT SUM(sales_amount)
FROM fact_sales
WHERE customer_id = 10001;
```

If only a small subset of micro-partitions could contain this customer ID, Snowflake can avoid scanning the others.

However, if customer IDs are randomly distributed across nearly all micro-partitions, pruning may be ineffective.

For sufficiently large tables, a clustering key can improve the physical organization.

```sql
ALTER TABLE fact_sales
CLUSTER BY (sale_date, customer_id);
```

Clustering has a maintenance cost, so it should be introduced only after demonstrating a meaningful improvement.

### Metadata and zero-copy cloning

Snowflake's metadata-driven architecture supports zero-copy cloning.

```sql
CREATE DATABASE test_db
CLONE production_db;
```

The production and test databases initially reference the same underlying immutable storage data.

A modification to the cloned table creates new storage data where required rather than overwriting shared immutable partitions.

[data-warehouse-diagram:dw-architecture-clones]

This architecture supports efficient development environments, historical versions and Time Travel, subject to retention settings and storage charges for changed or retained data.

### Metadata monitoring

Snowflake provides interfaces such as:

```sql
SELECT *
FROM INFORMATION_SCHEMA.TABLES;
```

```sql
SELECT *
FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY;
```

To inspect clustering quality:

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'FACT_SALES',
    '(SALE_DATE, CUSTOMER_ID)'
);
```

The detailed physical placement and internal metadata structures are managed by Snowflake rather than exposed for direct administration.

### 3.3 BigQuery metadata management

BigQuery manages metadata through its internal distributed services.

Its metadata includes:

| Metadata category   | Examples                                 |
| ------------------- | ---------------------------------------- |
| Resource metadata   | Projects, datasets and tables            |
| Schema metadata     | Columns, arrays, structs and data types  |
| Partition metadata  | Partition IDs, row counts and storage    |
| Clustering metadata | Storage block organization               |
| Job metadata        | Query execution statistics               |
| Security metadata   | IAM, row policies and column policies    |
| Storage metadata    | Logical and physical storage information |

Google publicly describes CMETA as a distributed metadata system, including in BigQuery Omni architecture. Treat that as a public implementation description, not a separate service or internal metadata map users administer. [BigQuery Omni architecture](https://docs.cloud.google.com/bigquery/docs/omni-introduction).

### Partition metadata

```sql
SELECT
    partition_id,
    storage_tier,
    total_rows,
    total_logical_bytes,
    last_modified_time
FROM `my_project.analytics.INFORMATION_SCHEMA.PARTITIONS`
WHERE table_name = 'fact_sales'
ORDER BY partition_id DESC;
```

Partition row/logical-byte counts and modification timestamps help investigate ingestion, but they do not prove completeness at a source cut. Reconcile keys, expected counts and source progress, accounting for lag/deletes. The query now exposes storage_tier because special unpartitioned metadata can contain both active and long-term rows. Logical bytes are not automatically the physical billed storage measure. [Partition metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-partitions).

### Clustering metadata

BigQuery automatically manages storage blocks based on configured clustering columns.

For example:

```text
PARTITION BY sale_date
CLUSTER BY customer_id, product_id
```

When a query filters both `sale_date` and `customer_id`, BigQuery can use partition pruning followed by block pruning.

Users do not maintain a traditional distribution map indicating which compute node owns a given record.

### Execution metadata

One of BigQuery's most useful metadata interfaces is `INFORMATION_SCHEMA.JOBS_BY_PROJECT`.

```sql
SELECT
    job_id,
    user_email,
    state,
    cache_hit,
    error_result,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms,
    creation_time,
    start_time,
    end_time
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >=
    TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
  AND job_type = 'QUERY'
  AND (statement_type IS NULL OR statement_type != 'SCRIPT')
ORDER BY total_slot_ms DESC NULLS LAST;
```

The revised job example selects query jobs from the one-day creation cohort, excludes SCRIPT parent summaries with a null-safe condition and displays state/cache/error fields. Running and failed jobs can consume resources; separate their outcomes before performance/cost comparisons. Null metrics are unknown or inapplicable, not zero. Job slot consumption needs reconciliation with capacity timelines and billing, and older running jobs are outside this cohort.

The metadata query must use the region corresponding to the jobs being inspected.

### Historical metadata

BigQuery's managed storage architecture supports historical table versions, table snapshots and table clones.

```sql
CREATE TABLE analytics.fact_sales_test
CLONE analytics.fact_sales;
```

BigQuery clones share eligible unchanged storage under their supported same-region/same-organization constraints. Recently streamed write-optimized data and broader recovery history have limitations; a clone alone is not proof of a complete consistent ingestion cut. Validate target dataset/table access and required policies before exposing it. Subsequent divergence and retained versions can add charges. [Table clone constraints](https://docs.cloud.google.com/bigquery/docs/table-clones-intro), [Clone access control](https://docs.cloud.google.com/bigquery/docs/table-clones-create).

### 3.4 Metadata management comparison

| Feature                        | Redshift                                     | Snowflake                                  | BigQuery                                     |
| ------------------------------ | -------------------------------------------- | ------------------------------------------ | -------------------------------------------- |
| User-facing metadata           | PostgreSQL-derived catalogs and system views | Cloud services and information schemas     | Distributed services and information schemas |
| Storage pruning metadata       | Zone maps                                    | Micro-partition statistics                 | Partition and storage-block metadata         |
| Statistics maintenance         | Automatic and manual ANALYZE                 | Automatic                                  | Automatic                                    |
| Physical organization control  | Distribution and sort keys                   | Clustering keys                            | Partition and clustering columns             |
| External catalog integration   | AWS Glue Data Catalog                        | External catalogs and catalog integrations | BigLake and external metadata integrations   |
| Manual metadata administration | Relatively higher                            | Low                                        | Low                                          |
| Execution monitoring           | SYS, SVV, STL and other views                | Account Usage and Query Profile            | INFORMATION_SCHEMA and execution graph       |

## 4. How do they separate storage and compute?

Traditional MPP databases tightly coupled persistent storage with compute servers.

If an organization needed more storage, it often had to purchase additional compute servers even when its computational workload had not increased.

Modern cloud warehouses attempt to eliminate this dependency.

### 4.1 Redshift storage-compute separation

### Earlier DC2 architecture

DC2 nodes use local SSD storage as the primary table storage.

If the local storage capacity is exhausted, additional nodes or a different configuration are required.

This can result in compute overprovisioning.

### Modern RA3 and RG architecture

RA3 and RG nodes use Redshift Managed Storage (RMS).

Supported RG/RA3 configurations use S3-backed Redshift Managed Storage with local high-performance SSD caching; node/storage limits still vary by configuration. The older DC2 local-storage description should not be applied to those modern types. [Redshift provisioned node types](https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-clusters.html).

Frequently accessed blocks benefit from local SSD caching, while less frequently accessed blocks can be retrieved from managed storage.

[data-warehouse-diagram:dw-architecture-rms]

### Advantages

Compute and storage can scale and be billed independently within supported node and service limits.

Growth from fifty to one hundred TB does not alone force compute to double. The retained/touched data, scan/join/merge work, concurrency, cache behavior and supported limits determine whether current compute still satisfies the SLA; unchanged daily query count does not prove unchanged processing demand.

### Remaining architectural considerations

Although managed storage is separate, provisioned Redshift retains a cluster-oriented execution model.

Node type, node count, slice organization, data distribution and cache behavior still influence performance.

Managed storage also has configuration-specific limits. Independent scaling does not mean that every compute configuration can support an unlimited amount of storage.

### Redshift Serverless

Redshift Serverless introduces two important resources.

| Resource  | Responsibility                                               |
| --------- | ------------------------------------------------------------ |
| Namespace | Database objects, data and associated security configuration |
| Workgroup | Compute capacity, networking and execution configuration     |

With Serverless, engineers configure abstract capacity rather than individual compute nodes.

Redshift data sharing also enables separate compute environments to access shared data without maintaining independent full copies of the dataset.

### 4.2 Snowflake storage-compute separation

Storage-compute separation is central to Snowflake's architecture.

Suppose an organization stores a 100 TB enterprise data warehouse.

It can create three independent warehouses that access the same data.

Each warehouse has its own execution resources and local cache.

The ETL warehouse can perform a computationally expensive transformation while the BI warehouse continues serving dashboards.

The BI warehouse does not have to wait for ETL warehouse CPU or memory to become available. However, shared data dependencies, concurrent writes, transaction conflicts and platform-level limits can still affect workloads.

[data-warehouse-diagram:dw-architecture-snowisolation]

### Implementation example

```sql
CREATE WAREHOUSE ETL_WH
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

```sql
CREATE WAREHOUSE BI_WH
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 300
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

The sizes and suspension settings are illustrative starting points.

A frequently accessed BI warehouse might use a longer suspension interval to preserve its warm cache. An infrequently used ETL warehouse may benefit from aggressive suspension.

Snowflake's independent warehouse design is especially convenient for workload-level compute isolation.

### 4.3 BigQuery storage-compute separation

BigQuery provides storage through Colossus and compute through its distributed execution infrastructure.

Users do not create a persistent compute cluster before running a query.

Consider three departments accessing the same 100 TB dataset.

[data-warehouse-diagram:dw-architecture-bqisolation]

Separate departmental execution projects can use applicable assignments/reservations while reading a common authorized data project. No capacities are supplied for this three-department example, so none are inferred. Compatible location, job type, edition and permissions determine the route; the table-owning project alone does not select the job capacity.

All three departments can query shared data while using distinct compute billing or capacity arrangements.

BigQuery dynamically allocates execution resources as queries run.

### Production advantages

There is no requirement to resize storage nodes, manage warehouse startup, configure local SSD capacity or manually redistribute tables across compute servers.

For example, if data grows from 100 TB to 1 PB but users still scan only small date ranges, storage capacity can grow without requiring a corresponding tenfold increase in reserved compute.

Compute consumption depends on the actual processing workload rather than simply the amount of stored data.

### 4.4 Storage-compute separation comparison

| Scenario                                         | Redshift RG/RA3                                   | Snowflake                     | BigQuery                                   |
| ------------------------------------------------ | ------------------------------------------------- | ----------------------------- | ------------------------------------------ |
| Data volume doubles                              | RMS grows within supported limits                 | Storage grows                 | Storage grows                              |
| Compute demand doubles                           | Resize or scale compute                           | Resize or add warehouses      | Allocate additional slot capacity          |
| Multiple compute environments access shared data | Data sharing supported                            | Native independent warehouses | Separate projects and reservations         |
| No active queries                                | Provisioned cluster may still incur compute costs | Warehouse can suspend         | On-demand query compute has no idle charge |
| Local data caching                               | Compute-node SSD cache                            | Warehouse-local cache         | Managed internally                         |
| Fixed compute infrastructure                     | Present in provisioned mode                       | Warehouse cluster abstraction | Not exposed                                |

BigQuery capacity-based reservations may incur charges for configured baseline capacity even when workloads are idle. Similarly, Snowflake and Redshift can have separate serverless, storage or other service charges.

**The architectural progression is not simply that one platform separates storage and compute while another does not.** All three now support separation, but Redshift retains more cluster-level physical control, Snowflake emphasizes independent compute environments, and BigQuery emphasizes dynamically scheduled execution.

## 5. How do Redshift nodes and RPUs, Snowflake warehouses, and BigQuery slots differ?

This is one of the most important interview topics because these computational units are fundamentally different.

A Redshift node is not equivalent to a Snowflake warehouse, and an RPU is not equivalent to a BigQuery slot.

### 5.1 Redshift provisioned nodes

A Redshift compute node represents a provisioned infrastructure unit with a defined configuration.

Depending on the node type, it provides a particular amount of:

- CPU.
- Memory.
- Local SSD storage or caching.
- Network capacity.
- Parallel processing slices.

For example, consider a hypothetical cluster containing eight compute nodes, each with four slices.

| Resource                       | Quantity |
| ------------------------------ | -------- |
| Compute nodes                  | 8        |
| Slices per node                | 4        |
| Total slices                   | 32       |
| Fact table size                | 16 TB    |
| Average logical data per slice | 500 GB   |

All else being equal, increasing the number of nodes can provide greater parallel processing capacity.

However, doubling the number of nodes does not guarantee that query execution time will be halved.

[data-warehouse-diagram:dw-architecture-nodes]

The workload could be limited by:

- Network redistribution.
- Data skew.
- Disk or storage throughput.
- Leader-node processing.
- Sequential operations.
- Concurrent workloads.

### Scaling mechanisms

| Mechanism           | Purpose                                                  |
| ------------------- | -------------------------------------------------------- |
| Elastic resize      | Change cluster capacity relatively quickly               |
| Classic resize      | Support broader cluster reconfiguration                  |
| Concurrency scaling | Add temporary capacity for eligible concurrent workloads |
| Workload management | Allocate resources and manage query queues               |
| Pause and resume    | Reduce compute costs for suitable inactive clusters      |
| Data sharing        | Separate compute workloads while sharing data            |

The provisioned model is attractive when workloads are relatively predictable and engineers want greater control over capacity and performance.

### 5.2 Redshift Processing Units (RPUs)

Redshift Serverless replaces explicit node sizing with Redshift Processing Units.

An RPU is an abstraction representing computational capacity. AWS documents that one RPU provides 16 GB of memory.

| RPU capacity | Associated memory capacity |
| ------------ | -------------------------- |
| 8            | 128 GB                     |
| 16           | 256 GB                     |
| 32           | 512 GB                     |
| 64           | 1,024 vendor-labeled GB     |
| 128          | 2,048 vendor-labeled GB     |
| 256          | 4,096 vendor-labeled GB     |

The table multiplies the documented sixteen vendor-labeled GB per RPU without converting 1,024 GB into an ambiguous decimal TB. This is aggregate capacity, not dedicated query memory or a published CPU-core equivalence. Supported base ranges, increments and limits depend on configuration/region. [Serverless capacity](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-capacity.html).

### Base capacity and maximum capacity

Suppose a workgroup is configured with:

```text
Base capacity:       32 RPUs
Maximum capacity:   128 RPUs
```

The base capacity establishes the starting computational capacity for the workload, while Redshift can increase capacity to accommodate demand within the configured limits.

[data-warehouse-diagram:dw-architecture-rpuprofile]

The selected configurable example uses **thirty-two base RPUs and maximum 128**. Demand, configured mode, limits and service behavior govern actual scaling. The pasted axis labels contain no timed observations, so no twenty-four-hour capacity curve is reconstructed.

Redshift Serverless supports capacity controls and usage limits to balance performance and cost.

### RPU billing example

Assume a workload consumes:

- 32 RPUs for 30 minutes.
- 64 RPUs for 15 minutes.
- 128 RPUs for 15 minutes.

The total consumption is:

**RPU-hours = thirty-two × half an hour + sixty-four × quarter hour + 128 × quarter hour.**

**Sixteen + sixteen + thirty-two = sixty-four RPU-hours across the supplied one-hour modeled workload.**

The corresponding compute cost depends on the applicable regional RPU-hour price and pricing arrangement.

[data-warehouse-diagram:dw-architecture-rpucost]

The sixty-four-RPU-hour example is an idealized sum of the supplied capacity/time intervals. Actual charged usage can differ from consumed work because of minimums and transaction/metering behavior; reconcile the relevant charged fields and service costs rather than treating the example as an invoice. Serverless on-demand compute uses per-second metering with a sixty-second minimum. [Serverless billing](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-billing.html).

### 5.3 Snowflake virtual warehouses

A virtual warehouse is an independent compute cluster containing CPU, memory, storage and other computational resources.

Unlike Redshift provisioned clusters, Snowflake users normally select a warehouse size instead of an explicit node type and node count.

### Warehouse sizing

For conventional standard warehouses, the commonly used sizes follow a doubling pattern in credit consumption.

[data-warehouse-diagram:dw-architecture-whcredits]

The stated **Gen1 standard per-running-cluster** schedule is **XS one, Small two, Medium four, Large eight, XL sixteen, 2XL thirty-two, 3XL sixty-four and 4XL 128 credits/hour**. Generation/type, services, contractual price per credit and actual active duration matter; this is not a universal dollar or hardware schedule. [Warehouse overview](https://docs.snowflake.com/en/user-guide/warehouses-overview).

### Scaling up versus scaling out

Snowflake provides two distinct scaling mechanisms.

[data-warehouse-diagram:dw-architecture-scale]

Scale up changes resources within a conventional cluster and can help eligible expensive individual queries. Scale out adds independent same-sized clusters for concurrent work and queues. One query normally executes within one cluster; neither mechanism guarantees linear speedup.

### Scale up example

```sql
ALTER WAREHOUSE ETL_WH
SET WAREHOUSE_SIZE = 'X-LARGE';
```

Increasing warehouse size generally gives individual queries more available computational resources.

The following BI_WH creation is an alternative initial definition to the earlier single-cluster example. Alter an existing warehouse rather than creating the same named object twice.

### Scale out example

```sql
CREATE WAREHOUSE BI_WH
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    MIN_CLUSTER_COUNT = 1
    MAX_CLUSTER_COUNT = 5
    SCALING_POLICY = 'STANDARD'
    AUTO_SUSPEND = 300
    AUTO_RESUME = TRUE;
```

As concurrent demand increases, the warehouse can start additional clusters.

Conventional multi-cluster warehouses require Enterprise Edition or higher. Verify current supported limits and generation before adopting the example.

**Important:** Five Medium clusters are not the same as one much larger cluster. Multiple clusters primarily improve workload concurrency; an individual query generally executes within one cluster.

### Warehouse billing example

Suppose a Medium warehouse runs for three hours with one cluster.

**One Gen1 Medium cluster at four credits/hour for three hours consumes twelve credits.**

If three Medium clusters are running continuously for those three hours:

**Three such Medium clusters for three hours consume thirty-six credits.**

Warehouse compute uses per-second billing, subject to a 60-second minimum each time a warehouse starts.

[data-warehouse-diagram:dw-architecture-whbill]

### Larger warehouses are not always more expensive per query

Consider this hypothetical example.

| Warehouse | Query duration | Credits/hour | Query-period credits\* |
| --------- | -------------- | ------------ | ---------------------- |
| Small     | 40 min         | 2            | 1.33                   |
| Medium    | 20 min         | 4            | 1.33                   |
| Large     | 10 min         | 8            | 1.33                   |
| X-Large   | 7 min          | 16           | 1.87                   |

\*Assumes exclusive warehouse usage for the query duration, excluding other activity and overhead.

If a warehouse twice as large completes the work in half the time, the computational cost can remain approximately unchanged. If speedup is sublinear, a larger warehouse may increase costs.

[data-warehouse-diagram:dw-architecture-whcost]

### 5.4 BigQuery slots

A BigQuery slot is a virtual unit of computational capacity used to execute query work.

It abstracts underlying CPU, memory and I/O resources. Google does not expose a fixed mapping between one slot and a particular physical CPU or memory configuration.

### Dynamic allocation

Unlike Snowflake, BigQuery does not require users to select a warehouse size for each query.

BigQuery determines slot requirements and schedules work based on available capacity and the execution characteristics of the query.

[data-warehouse-diagram:dw-architecture-reservation]

For this separate simplified allocation scenario, **ETL has one thousand slots and BI five hundred**, totaling **1,500 configured slots** before other limits/sharing. With four equal-demand ETL queries in the same fair-sharing scope, the teaching average is **250 each**; with three it would be **333.3333**. Actual project-first fairness, usable stage parallelism, autoscaling and idle sharing change allocations, so neither fraction is a guaranteed slot reservation per query.

### On-demand model

Under on-demand pricing, customers pay based primarily on billable data processed by queries.

BigQuery manages the underlying slot allocation, subject to quotas and resource availability.

This works well for unpredictable and infrequent analytical workloads.

### Capacity-based model

Customers can configure reservations with baseline and autoscaling capacity.

For example:

| Reservation  | Baseline slots | Maximum total capacity |
| ------------ | -------------- | ---------------------- |
| ETL          | 1,000          | 3,000                  |
| BI           | 500            | 1,000                  |
| Data science | 200            | 1,000                  |

The later table is another sizing scenario: **1,700 baseline slots** and **five thousand configured baseline-plus-autoscale slots** across ETL/BI/data science. Clarify whether a maximum includes borrowed idle capacity under the selected predictability/scaling configuration. Job-submitting project/hierarchy and eligible job type route work, with regional quotas and available capacity still applying.

Idle capacity can also be shared across compatible reservations when configured appropriately.

### Slot milliseconds

BigQuery exposes query resource consumption through `total_slot_ms`.

Suppose a query consumes an average of 500 slots for 120 seconds.

**Five hundred average slots × 120 seconds × one thousand = sixty million consumed slot-milliseconds.**

This is equivalent to:

**Sixty million / 3.6 million = 16.6667 consumed slot-hours.**

The SQL below estimates mean consumed slots over the job start-to-end interval. Retries or differing accounting scopes can distort that approximation; inspect the Jobs API final-attempt duration and matching counters when a precise attempt comparison is needed. Cache hits, failures and zero/unknown durations need explicit interpretation.

```sql
SELECT
    job_id,
    total_slot_ms,
    cache_hit,
    error_result,
    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_ms,
    SAFE_DIVIDE(
        total_slot_ms,
        TIMESTAMP_DIFF(
            end_time,
            start_time,
            MILLISECOND
        )
    ) AS approximate_average_slots
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE state = 'DONE'
  AND job_type = 'QUERY'
  AND (statement_type IS NULL OR statement_type != 'SCRIPT')
  AND creation_time >=
      TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
ORDER BY total_slot_ms DESC NULLS LAST;
```

However, total slot milliseconds are a measure of workload resource consumption, not necessarily the direct billed cost of an individual query. Capacity billing depends on the reservation capacity provisioned and autoscaled over time.

[data-warehouse-diagram:dw-architecture-slotusage]

### 5.5 Compute abstraction comparison

| Feature                        | Redshift Node            | Redshift RPU           | Snowflake Warehouse      | BigQuery Slot                    |
| ------------------------------ | ------------------------ | ---------------------- | ------------------------ | -------------------------------- |
| Represents                     | Provisioned server unit  | Abstract capacity unit | Compute cluster          | Virtual execution capacity       |
| Physical configuration exposed | Yes                      | Partially              | Abstracted               | No                               |
| Memory specification           | Node-specific            | 16 GB per RPU          | Warehouse-size dependent | Not fixed publicly               |
| Scaling scope                  | Cluster                  | Workgroup              | Warehouse                | Reservation and execution stages |
| Typical billing unit           | Node-hours               | RPU-hours              | Credits                  | Slot-hours or bytes billed       |
| Infrastructure management      | Higher                   | Low                    | Low                      | Minimal                          |
| Query parallelism              | Slices                   | Internally managed     | Cluster workers          | Dynamic work units               |
| Workload isolation             | WLM or separate clusters | Workgroups             | Separate warehouses      | Reservations                     |

There is no reliable universal conversion such as:

```text
1 Redshift RPU = 10 BigQuery slots
1 Snowflake Medium warehouse = 64 RPUs
```

The code block above lists **invalid universal conversions**, not sizing rules. Engines, plans, storage/cache behavior, memory, admission and useful parallelism differ. Compare representative successful workloads against equivalent correctness, freshness, latency and cost goals.

A valid comparison requires executing representative workloads and measuring performance and cost.

[data-warehouse-diagram:dw-architecture-units]

## 6. Which architectural model is most suitable for a particular workload?

There is no universally superior data warehouse architecture. The best choice depends on data volume, workload characteristics, concurrency, latency requirements, cloud ecosystem, governance requirements, team expertise and cost constraints.

### 6.1 Scenario 1: AWS-native enterprise data warehouse

Suppose an organization has the following requirements.

| Requirement             | Details                           |
| ----------------------- | --------------------------------- |
| Existing infrastructure | AWS                               |
| Data lake               | Amazon S3                         |
| Data processing         | Spark, EMR and Glue               |
| Orchestration           | Airflow                           |
| Data warehouse size     | 100 TB                            |
| Daily ingestion         | 5 TB                              |
| Workload                | Complex joins and incremental ETL |
| Reporting               | Hundreds of dashboards            |
| SLA                     | Predictable hourly refresh        |

**Preferred platform: Amazon Redshift**

### Why Redshift?

Redshift offers strong integration with the existing AWS ecosystem. It can load data efficiently from S3, integrate with Glue Data Catalog, use IAM-based security and leverage existing VPC architecture.

Its distribution-key mechanism is particularly useful when large fact and dimension tables repeatedly join on predictable keys.

For example, a financial services warehouse may repeatedly join transactions, accounts, customers and contracts. Appropriate table distribution can reduce network movement for frequent joins.

### Implementation approach

I would configure a modern managed-storage architecture, use parallel `COPY` operations from S3, optimize incremental transformations, introduce automatic table optimization where appropriate and separate ETL from critical reporting through workload management or separate compute environments.

For continuous, predictable processing, I would benchmark provisioned Redshift first. For irregular processing demand, I would also evaluate Redshift Serverless.

### Disadvantages

Provisioned Redshift generally requires more capacity planning and physical table-design expertise. Incorrect distribution keys, skew and ineffective resource allocation can significantly affect performance.

### 6.2 Scenario 2: Enterprise warehouse with independent business departments

Suppose an enterprise has:

| Requirement          | Details                        |
| -------------------- | ------------------------------ |
| Data warehouse       | 200 TB                         |
| Business departments | 15                             |
| Concurrent users     | 1,000+                         |
| Workloads            | ETL, dashboards, ML and ad hoc |
| Data sharing         | Multiple external partners     |
| Compute isolation    | High priority                  |
| Cloud strategy       | Multiple cloud providers       |

**Preferred platform: Snowflake**

### Why Snowflake?

The virtual warehouse architecture naturally supports independently managed computational environments.

Finance can have a warehouse optimized for reporting, marketing can have a smaller warehouse for occasional analysis, and engineering can have a larger warehouse for computationally expensive transformations.

All departments can access shared data according to their security privileges.

Additional advantages include zero-copy cloning, automatic micro-partition management, mature data-sharing capabilities and availability across major cloud providers.

Multi-cloud availability does not mean that cross-cloud compute and storage access is automatically seamless or free. Replication, account configuration, regional availability and data-transfer charges must still be considered.

### Implementation approach

I would create dedicated warehouses for major workloads, assign role-based access, configure auto-suspend and auto-resume, implement resource monitors, enable multi-cluster scaling where concurrency requires it, and use query profiles to optimize warehouse size.

### Disadvantages

Independent warehouses can increase cost if each department provisions more capacity than it needs. Frequently suspending and resuming warehouses may also reduce the benefit of local caching.

### 6.3 Scenario 3: Petabyte-scale event analytics

Suppose an internet company has:

| Requirement                   | Details                                          |
| ----------------------------- | ------------------------------------------------ |
| Stored data                   | 5 PB                                             |
| Daily ingestion               | 50 TB                                            |
| Data sources                  | Clickstreams, mobile events and application logs |
| Query workload                | Large scans and aggregations                     |
| Query frequency               | Highly variable                                  |
| Data freshness                | Near real time                                   |
| Infrastructure administration | Minimal                                          |
| ML requirements               | Integrated analytics and model development       |

**Preferred platform: BigQuery**

### Why BigQuery?

BigQuery's distributed execution architecture is well suited to large analytical scans and variable processing demand.

The engineering team does not have to configure physical data distribution, maintain compute clusters or continuously resize infrastructure.

Event tables can be partitioned by event date and clustered by frequently filtered attributes such as user ID, application ID or country.

The integration with Pub/Sub, Dataflow, Datastream, Google Cloud Storage and BigQuery ML is also attractive for GCP-native analytics.

### Implementation approach

I would use the Storage Write API for streaming ingestion, configure partitioned and clustered tables, implement separate reservations for ingestion-related transformations and critical dashboards, introduce preaggregated tables for frequent reports and enforce cost controls on ad hoc workloads.

### Disadvantages

Poorly designed queries can scan enormous amounts of data. Large joins and aggregations can generate substantial shuffle, and inadequate reservation capacity can introduce resource contention.

BigQuery's infrastructure abstraction also provides less direct physical execution control than provisioned Redshift.

## 7. Which platform is best for different workload characteristics?

The following is a qualitative architecture-based assessment, not a measured performance benchmark.

| Workload                                 | Platform I would evaluate first  | Reason                                                               |
| ---------------------------------------- | -------------------------------- | -------------------------------------------------------------------- |
| AWS-native data warehouse                | Redshift                         | Native ecosystem integration                                         |
| Repeated large joins on stable keys      | Redshift                         | Explicit data colocation                                             |
| Predictable continuous ETL               | Redshift provisioned / Snowflake | Dedicated capacity                                                   |
| Independent departmental workloads       | Snowflake                        | Independent warehouses                                               |
| High-concurrency BI                      | Snowflake                        | Multi-cluster compute isolation                                      |
| External business data sharing           | Snowflake                        | Shared-data architecture                                             |
| Multi-cloud enterprise strategy          | Snowflake                        | Availability across major clouds                                     |
| Petabyte-scale event analytics           | BigQuery                         | Highly distributed execution                                         |
| Unpredictable ad hoc queries             | BigQuery on-demand               | No persistent warehouse required                                     |
| GCP-native streaming analytics           | BigQuery                         | Pub/Sub and Dataflow integration                                     |
| Minimal infrastructure administration    | BigQuery                         | Serverless execution abstraction                                     |
| Fine-grained physical data placement     | Redshift                         | Distribution keys and sort keys                                      |
| Embedded SQL-based ML                    | BigQuery                         | BigQuery ML                                                          |
| Frequent development environment cloning | Snowflake / BigQuery             | Storage-efficient cloning                                            |
| Financial analytics                      | Any of the three                 | Depends on ecosystem, governance and SLA                             |
| Millisecond transactional lookups        | Generally none                   | Standard analytical warehouse architecture is not optimized for OLTP |

[data-warehouse-diagram:dw-architecture-selection]

Use cloud ecosystem, join workload, independent-compute requirements, governance/residency, operating skills, latency and total cost as decision inputs. The earlier Redshift/Snowflake/BigQuery scenarios are candidates to benchmark, not an inferred selection from an unchosen form or undisclosed scoring weights. No vendor-performance ranking is reconstructed.

## 8. How would I compare the platforms in production before making a final decision?

I would not select a platform solely based on vendor architecture diagrams or published benchmarks.

Instead, I would conduct a proof of concept using representative production workloads.

### 8.1 Define a common workload

| Workload              | Test configuration                                   |
| --------------------- | ---------------------------------------------------- |
| Full ingestion        | Load 1 TB of Parquet data                            |
| Incremental ingestion | Process 50 GB of CDC changes                         |
| Large join            | Join a 10 TB fact table with a 100 GB dimension      |
| Aggregation           | Aggregate 1 TB of transactional data                 |
| SCD Type 2            | Apply 10 million changes                             |
| Concurrent BI         | Simulate 100 dashboard users                         |
| Ad hoc query          | Scan multiple historical partitions                  |
| Backfill              | Reprocess 30 days of historical data                 |
| Workload isolation    | Run heavy ETL alongside BI                           |
| Recovery              | Simulate interrupted ETL and infrastructure failures |

### 8.2 Measure architecture-specific performance metrics

| Metric              | Redshift               | Snowflake                | BigQuery                               |
| ------------------- | ---------------------- | ------------------------ | -------------------------------------- |
| Execution time      | Query history          | Query history            | Jobs metadata                          |
| Queueing time       | WLM / SYS views        | Query History            | Job creation/start times               |
| Compute consumption | Node/RPU usage         | Credits                  | Slot consumption                       |
| Scanned data        | Scan metrics           | Bytes scanned            | Bytes processed                        |
| Data movement       | Redistribution metrics | Network transfer metrics | Shuffle bytes                          |
| Memory pressure     | Disk-based operations  | Local/remote spilling    | Shuffle spilling and resource warnings |
| Data pruning        | Block elimination      | Partitions scanned       | Partition/block pruning                |
| Concurrency         | WLM queues             | Warehouse load           | Reservation contention                 |

### 8.3 Measure latency under load

Average execution time alone is insufficient.

I would measure P50, P95 and P99 query latency, throughput, queueing time, SLA violations, ingestion freshness and cost per successful workload.

[data-warehouse-diagram:dw-architecture-latency]

The source names large joins, aggregation, concurrent BI and ad hoc scans but does not provide recoverable per-platform P95 samples. Record those actual results rather than drawing lines from axis labels. Compare successful throughput, P50/P95/P99 latency, waits, freshness and errors under equivalent workload/capacity/cache conditions.

Different platforms may perform better for different operations.

For example, Redshift might benefit from colocated joins, Snowflake might benefit from independent BI warehouses, and BigQuery might benefit from large-scale distributed scanning. These outcomes must be validated rather than assumed.

### 8.4 Compare total cost of ownership

The total cost of ownership should include more than query execution charges.

**TCO = compute + storage + actual transfer paths + ingestion + maintenance + engineering + recovery/governance, with non-overlapping cost scopes.**

For example, Redshift might have lower compute costs for a continuous workload but require more performance engineering. Snowflake might provide strong workload isolation but accumulate costs across several warehouses. BigQuery might reduce operational effort but become expensive if users repeatedly scan unnecessarily large datasets under on-demand pricing.

[data-warehouse-diagram:dw-architecture-tco]

### Benchmark controls

To ensure a fair comparison, I would use identical source data, equivalent query semantics, comparable service levels, appropriate platform-specific optimization, both cold-cache and warm-cache tests, and multiple test runs.

I would also verify whether each platform meets the required security, data residency, disaster recovery and regulatory requirements before making a commercial decision.

## 9. Major architectural trade-offs

| Architectural characteristic       | Redshift                                 | Snowflake                           | BigQuery                          |
| ---------------------------------- | ---------------------------------------- | ----------------------------------- | --------------------------------- |
| Physical execution control         | High                                     | Medium                              | Low                               |
| Workload isolation simplicity      | Medium to high                           | High                                | High with reservations            |
| Automatic resource management      | High in Serverless                       | High                                | Very high                         |
| Infrastructure management          | Medium in provisioned mode               | Low                                 | Very low                          |
| Manual distribution optimization   | Supported                                | Not required                        | Not required                      |
| Elastic compute provisioning       | Supported                                | Supported                           | Supported                         |
| Independent compute clusters       | Supported with appropriate configuration | Central design principle            | Abstracted through capacity pools |
| Large ad hoc analytics             | Strong                                   | Strong                              | Particularly suitable             |
| AWS integration                    | Very strong                              | Strong                              | Limited compared with GCP         |
| GCP integration                    | Limited                                  | Strong                              | Very strong                       |
| Multi-cloud availability           | AWS                                      | AWS, Azure, GCP                     | Primarily GCP                     |
| Main performance engineering focus | Distribution, sorting, WLM               | Pruning, warehouse sizing, spilling | Scanning, shuffle, slots          |

## 10. How I would answer this in a senior data engineering interview

> Amazon Redshift, Snowflake and BigQuery all use distributed columnar analytical processing, but their architectural approaches differ significantly.
>
> Redshift uses a traditional MPP execution model built around leader nodes, compute nodes and slices. Its distribution keys allow engineers to colocate frequently joined data and minimize network redistribution. Modern RG and RA3 nodes separate durable storage from compute through Redshift Managed Storage, while Redshift Serverless abstracts computational capacity through RPUs.
>
> Snowflake uses a multi-cluster shared-data architecture consisting of cloud services, virtual warehouses and persistent cloud storage. Its main architectural advantage is that independent compute warehouses can access the same persistent data without sharing warehouse computational resources. Snowflake automatically manages micro-partitions and metadata, while engineers focus primarily on clustering, warehouse sizing and concurrency.
>
> BigQuery uses a serverless distributed architecture powered by Dremel, Colossus and a distributed shuffle infrastructure. Instead of managing physical compute clusters, engineers work with dynamically scheduled virtual computational units called slots. BigQuery can allocate resources to individual execution stages and adapt the query execution graph at runtime.
>
> From a compute perspective, Redshift nodes represent provisioned infrastructure, RPUs represent serverless capacity, Snowflake warehouses represent independent compute clusters, and BigQuery slots represent abstract execution capacity. These units cannot be directly converted into one another.
>
> For an AWS-native architecture involving S3, Spark, EMR, Glue, Kafka-based CDC and Airflow, I would evaluate Redshift first because of its ecosystem integration and ability to optimize predictable enterprise ETL and reporting workloads.
>
> If the primary requirement were independent departmental compute, cross-cloud availability and data sharing, I would evaluate Snowflake first.
>
> If the primary requirement were petabyte-scale event analytics, unpredictable query demand and minimal infrastructure management, I would evaluate BigQuery first.
>
> Ultimately, I would make the decision based on representative production benchmarks, concurrency requirements, P95 and P99 latency, operational complexity, governance requirements and total cost of ownership rather than choosing a platform solely because of its architecture.

## 11. Quick revision notes

**Redshift — Optimize data placement**

Leader node → Compute nodes → Slices → Managed storage.

Key concepts: distribution keys, sort keys, zone maps, WLM, RA3, RG and RPUs.

**Snowflake — Isolate compute workloads**

Cloud services → Virtual warehouses → Shared cloud storage.

Key concepts: micro-partitions, pruning, warehouse sizing, credits, multi-cluster scaling and zero-copy cloning.

**BigQuery — Optimize distributed work**

Dremel coordinates slot-scheduled work; workers read Colossus persistent data and exchange intermediate results through shuffle.

Key concepts: execution stages, slot milliseconds, reservations, partition pruning, clustering and dynamic scheduling.

**The most important architectural distinction to remember for an interview:**

[data-warehouse-diagram:dw-architecture-revision]

Redshift gives engineers greater control over how data is distributed across compute resources. Snowflake gives engineers greater flexibility over which independent compute environment processes the data. BigQuery abstracts the compute infrastructure and focuses on dynamically allocating resources to the work being performed.

All three are capable enterprise data warehouses. Their suitability depends on which of these architectural characteristics provides the greatest benefit for the organization's actual workload.
