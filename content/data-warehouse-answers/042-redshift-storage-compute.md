# How does Redshift manage storage and compute resources?

Amazon Redshift is a massively parallel processing (MPP), column-oriented data warehouse that manages CPU, memory, local SSD storage, network bandwidth, and distributed persistent storage to execute large-scale analytical workloads.

One of the most important architectural developments in Redshift is the **transition from tightly coupled storage and compute to independently scalable storage and compute.**

Redshift has evolved through several generations of compute nodes:

- **DC2 (Dense Compute):** Traditional architecture with fixed, locally attached SSD storage.
- **RA3:** Introduced independently scalable compute and Redshift Managed Storage (RMS).
- **RG:** New-generation AWS Graviton-powered nodes with managed storage, improved price-performance, and an integrated data lake query engine.

**Important update — December 2026:** AWS launched RG instances in May 2026. Its documentation history for November 2, 2026, confirms that DC2 node types are no longer available. Therefore, DC2 should be understood as a historical architecture rather than an option for new deployments. See the [RG launch announcement](https://aws.amazon.com/about-aws/whats-new/2026/05/amazon-redshift-rg-instances-powered-by-graviton/) and [Redshift documentation history](https://docs.aws.amazon.com/redshift/latest/mgmt/document-history.html).

## 1. Understanding storage and compute resources in Redshift

A Redshift data warehouse uses several categories of resources.

| Resource                 | Responsibility                                                        |
| ------------------------ | --------------------------------------------------------------------- |
| CPU                      | Filtering, joins, aggregation, sorting, compression and decompression |
| RAM                      | Hash tables, sorting buffers, intermediate query processing           |
| Local SSD                | Frequently accessed data and intermediate query storage               |
| Redshift Managed Storage | Durable storage of warehouse data                                     |
| Network                  | Data redistribution, node communication and remote block retrieval    |
| Leader node              | Query planning, coordination and result consolidation                 |

When a SQL query executes, Redshift uses these resources together.

[data-warehouse-diagram:redshift-managed-storage-resources]

The fundamental difference between node families is how they manage persistent data storage and how closely that storage is tied to compute capacity.

## 2. Differences between DC2, RA3 and RG node types

### 2.1 DC2 — Dense Compute nodes

DC2 represented the traditional shared-nothing data warehouse architecture, where each compute node contained its own CPU, memory and fixed-capacity local SSD.

Each node was responsible for storing and processing a portion of the distributed dataset.

[data-warehouse-diagram:redshift-dc2-storage-coupling]

#### Historical DC2 specifications

| Specification        | dc2.large               | dc2.8xlarge |
| -------------------- | ----------------------- | ----------- |
| vCPUs                | 2                       | 32          |
| Memory               | Approximately 15–16 GiB | 244 GiB     |
| Local SSD            | 160 GB                  | 2.56 TB     |
| Storage architecture | Coupled                 | Coupled     |
| Managed storage      | No                      | No          |

### The problem with DC2

Suppose an organization historically used ten `dc2.large` nodes.

| Resource        | Capacity |
| --------------- | -------- |
| Compute nodes   | 10       |
| Total vCPUs     | 20       |
| Nominal storage | 1.6 TB   |

Suppose the dataset grows to 3 TB, but CPU utilization remains at only 25%.

The company does not need additional processing power. It only needs additional storage.

However, because compute and storage are coupled, the company must add more nodes or migrate to another configuration.

Ignoring operational headroom, storing 3 TB would require at least 19 `dc2.large` nodes.

| Historical dc2.large example | Original cluster | Expanded cluster |
| --- | --- | --- |
| Nodes | 10 | 19 |
| Nominal local storage | 1.60 TB | 3.04 TB |
| Total vCPUs | 20 | 38 |

This represents 90% more compute purchased primarily for storage growth, before allowing operational headroom.

In production, even more storage headroom would be required for maintenance, temporary tables and query operations.

#### Advantages of DC2

- Fast local SSD access.
- Predictable performance when data fits comfortably on local disks.
- Historically suitable for smaller, frequently accessed datasets.
- No separate managed-storage billing.

#### Limitations of DC2

- Storage and compute cannot scale independently.
- Fixed local disk capacity.
- Compute overprovisioning as data grows.
- Greater risk of disk-space exhaustion.
- Cluster resizing may require substantial data redistribution.
- Does not support several newer Redshift capabilities.

DC2 is now a legacy architecture.

### 2.2 RA3 nodes

RA3 introduced a fundamental architectural change by separating persistent warehouse storage from compute resources.

Instead of requiring all table data to remain on local disks, RA3 uses:

- Compute nodes containing CPU and RAM.
- High-performance local SSDs for caching.
- Redshift Managed Storage backed by Amazon S3.
- High-bandwidth networking for retrieving remote data.

Compute nodes process queries using CPU, RAM and local SSD caching while RMS supplies independently scalable persistent storage.

If a company's dataset increases from 10 TB to 50 TB, it does not necessarily need additional compute nodes.

As long as the existing compute configuration satisfies query performance requirements and managed-storage limits, the storage layer can accommodate the additional data automatically.

#### Advantages of RA3

- Independent storage and compute billing.
- Automatic data tiering.
- Support for very large datasets.
- Local SSD caching for frequently accessed data.
- Reduced compute overprovisioning.
- Data sharing across supported Redshift warehouses.
- Improved flexibility for growing enterprise workloads.

#### Limitations of RA3

- Remote storage reads are generally slower than local SSD reads.
- Insufficient compute capacity can still cause slow queries.
- Managed storage has configuration-dependent capacity limits.
- Storage is billed separately.
- Cold-cache workloads may have different performance characteristics.

### 2.3 RG — Graviton-powered Redshift nodes

RG is the newer generation of provisioned Redshift compute nodes introduced in May 2026.

RG retains the managed-storage architecture of RA3 while improving compute, query execution and data lake integration.

Its main improvements include:

**AWS Graviton processors**

RG uses AWS-designed ARM-based processors, providing improved computational efficiency for analytical workloads.

**Improved vectorized execution**

RG takes advantage of optimized processing kernels and SIMD capabilities to accelerate analytical operations.

SIMD stands for Single Instruction, Multiple Data.

For example, instead of processing individual numerical values separately, vectorized execution can process batches of values more efficiently.

**Integrated data lake query engine**

RA3 uses Redshift Spectrum for querying external data lake tables. RG integrates data lake execution into the cluster's own computing resources.

This is particularly useful when querying:

- Apache Iceberg tables.
- Parquet datasets.
- Data stored directly in Amazon S3.
- Queries joining native Redshift tables with external data.

**Improved price-performance**

AWS reports the following improvements over RA3, depending on the workload:

| AWS-reported RG comparison with RA3 | Reported result |
| --- | --- |
| Data warehouse queries | Up to 2.2× as fast |
| Apache Iceberg queries | Up to 2.4× as fast |
| Parquet queries | Up to 1.5× as fast |
| Price per vCPU | 30% lower |

These are AWS-reported performance figures, not guaranteed improvements for every production workload. Actual results depend on query patterns, cluster configuration, concurrency and data organization. See the [AWS RG performance announcement](https://aws.amazon.com/about-aws/whats-new/2026/05/amazon-redshift-rg-instances-powered-by-graviton/).

## 3. Complete comparison: DC2 vs RA3 vs RG

| Feature                               | DC2                      | RA3           | RG                  |
| ------------------------------------- | ------------------------ | ------------- | ------------------- |
| Generation                            | Legacy                   | Previous      | Newest              |
| Availability                          | Retired                  | Available     | Available           |
| Processor architecture                | x86                      | x86           | ARM / Graviton      |
| Persistent storage                    | Local SSD                | RMS           | RMS                 |
| Local SSD caching                     | Not an RMS cache         | Yes           | Yes                 |
| Compute-storage separation            | No                       | Yes           | Yes                 |
| Independent storage billing           | No                       | Yes           | Yes                 |
| Automatic storage tiering             | No                       | Yes           | Yes                 |
| Storage growth without adding compute | No                       | Within limits | Within limits       |
| Data lake query engine                | Spectrum                 | Spectrum      | Integrated          |
| Data sharing                          | No                       | Yes           | Yes                 |
| Large-scale analytics                 | Limited by local storage | Excellent     | Excellent           |
| Recommended for new clusters          | No                       | Conditional   | Generally preferred |

AWS currently recommends RG or RA3 for provisioned clusters, with RG generally being the preferred starting point for new deployments and modernization.

## 4. What is Redshift Managed Storage (RMS)?

Redshift Managed Storage is a distributed, automatically managed storage architecture that allows Redshift to store large amounts of warehouse data without requiring equivalent local SSD capacity on its compute nodes.

It is used by:

- Redshift RA3 provisioned clusters.
- Redshift RG provisioned clusters.
- Amazon Redshift Serverless.

RMS combines high-performance local SSDs with durable Amazon S3-backed storage.

### 4.1 Storage hierarchy

RAM is the execution working-memory tier; RMS manages local SSD caching and durable storage.

| Tier             | Technology           | Primary purpose                              | Relative capacity |
| ---------------- | -------------------- | -------------------------------------------- | ----------------- |
| Execution memory | RAM                  | Active joins, sorts and aggregations         | Smallest          |
| Local storage    | SSD                  | Cached table blocks and temporary processing | Medium            |
| Durable storage  | Amazon S3-backed RMS | Persistent warehouse data                    | Largest           |

Redshift automatically manages movement between its local storage and durable storage tiers. Applications do not need to identify which physical tier contains a particular block.

### 4.2 How does RMS store data?

Redshift organizes native table data in compressed columnar blocks, typically 1 MB in size.

Consider the following table:

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    account_id BIGINT,
    transaction_date DATE,
    merchant_id BIGINT,
    amount DECIMAL(18,2),
    transaction_type VARCHAR(20)
)
DISTSTYLE KEY
DISTKEY (account_id)
SORTKEY (transaction_date);
```

Internally, Redshift stores column values in separate blocks.

[data-warehouse-diagram:redshift-column-block-selection]

Now consider this query:

```sql
SELECT
    transaction_date,
    SUM(amount) AS daily_amount
FROM fact_transactions
WHERE transaction_date >= '2026-12-01'
GROUP BY transaction_date;
```

Redshift primarily needs to retrieve blocks associated with:

- `transaction_date`
- `amount`

It does not need to read every column.

Additionally, because `transaction_date` is a sort key, Redshift can use block-level metadata to skip blocks outside the requested date range.

This combination of columnar storage, compression, block skipping and automatic caching reduces storage I/O.

### 4.3 Is RMS the same as storing Parquet files in Amazon S3?

No. This is an important interview distinction.

| Feature                 | Redshift Managed Storage | Customer-managed S3 data lake                 |
| ----------------------- | ------------------------ | --------------------------------------------- |
| Storage management      | Redshift                 | Customer                                      |
| File/block format       | Redshift internal format | Parquet, Iceberg, ORC, CSV, etc.              |
| Direct S3 object access | No                       | Yes                                           |
| Native Redshift tables  | Yes                      | No, accessed as external data                 |
| Data placement          | Automatic                | User-managed or table-format-managed          |
| Cache management        | Automatic                | Depends on query engine                       |
| Access mechanism        | Native Redshift SQL      | Spectrum or RG data lake engine, among others |
| Billing                 | RMS storage pricing      | S3 pricing and applicable processing charges  |

Although RMS uses Amazon S3 internally, it does not expose its underlying storage as a normal customer-managed S3 bucket.

You cannot directly read RMS blocks using Spark, Athena or the S3 API.

To make warehouse data available as ordinary S3 files, you can explicitly export it using `UNLOAD`.

```sql
UNLOAD ('SELECT * FROM fact_transactions')
TO 's3://enterprise-data-lake/transactions/'
IAM_ROLE default
FORMAT AS PARQUET;
```

## 5. How does RA3 separate storage and compute?

In older architectures, persistent storage was physically constrained by the disks attached to compute nodes.

RA3 removes that dependency by introducing a durable storage layer that is independent of local disk capacity.

### 5.1 Independent scaling

Consider an enterprise warehouse with:

| Parameter                | Value       |
| ------------------------ | ----------- |
| Initial dataset          | 20 TB       |
| Daily ingestion          | 200 GB      |
| Frequently accessed data | 3 TB        |
| Historical data          | 17 TB       |
| Compute nodes            | 4           |
| Node type                | ra3.4xlarge |

The four nodes provide:

- 48 vCPUs.
- 384 GiB RAM.
- 512 TB maximum addressable managed storage.

The 512 TB is a managed-storage limit, **not the amount of local SSD capacity**.

Suppose the dataset grows from 20 TB to 100 TB.

If query volume and the actively processed dataset remain relatively stable, the company may continue using the same four compute nodes.

| Illustrative year | Dataset | Compute nodes |
| --- | --- | --- |
| 1 | 20 TB | 4 |
| 2 | 40 TB | 4 |
| 3 | 70 TB | 4 |
| 4 | 100 TB | 4 |

This assumes stable processing demand and sufficient supported managed-storage capacity.

Storage has increased by five times, but compute has remained unchanged.

This is the economic advantage of storage-compute separation.

### 5.2 Scaling compute independently

Now consider a different scenario.

The dataset remains at 100 TB, but:

- BI users increase from 50 to 300.
- ETL pipelines increase from 20 to 100.
- Reporting requirements become more demanding.
- Peak query concurrency increases substantially.

The organization can increase its compute resources from four to eight nodes.

This increases available CPU, memory and parallel processing capacity without doubling the amount of persistent data stored.

The managed-storage bill remains primarily dependent on actual stored data, rather than the number of compute nodes.

### 5.3 Does separation mean storage is unlimited?

No. This is a common misconception.

RA3 and RG separate compute sizing from actual storage consumption, but supported storage capacity still depends on node type and node count.

For example:

| Configuration   | Managed-storage limit |
| --------------- | --------------------- |
| 2 × ra3.large   | 16 TB                 |
| 4 × ra3.xlplus  | 128 TB                |
| 4 × ra3.4xlarge | 512 TB                |
| 8 × ra3.4xlarge | 1,024 TB              |

If the warehouse reaches its supported managed-storage limit, it must increase capacity, change node configuration or remove unnecessary data.

AWS explicitly documents these as hard limits in its [node specifications](https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-clusters.html).

Therefore:

**Independent scaling does not mean infinitely scalable storage on a fixed compute configuration.**

## 6. How is frequently accessed data cached?

RA3 and RG automatically use local SSDs to cache frequently accessed warehouse data.

The cache-management system considers factors such as:

- Frequency of block access.
- Recency of access.
- Age of data blocks.
- Observed workload patterns.
- Available local storage.

AWS manages these decisions internally. Users do not manually specify which individual table blocks must remain on SSDs.

### 6.1 Hot, warm and cold data

Consider a financial data warehouse containing ten years of transaction history.

| Illustrative 100 TB warehouse | Data volume | Typical period |
| --- | --- | --- |
| Hot | 5 TB | Recent 30 days |
| Warm | 10 TB | Previous months |
| Cold | 85 TB | Historical records |

This is an access-temperature illustration, not a manually configured RMS placement policy.

| Data category | Typical access pattern                    | Expected behavior                    |
| ------------- | ----------------------------------------- | ------------------------------------ |
| Hot           | Daily dashboards and operational reports  | Frequently cached locally            |
| Warm          | Monthly reporting and occasional analysis | Cached according to demand           |
| Cold          | Regulatory audits and historical analysis | Often retrieved from durable storage |

Data temperature is determined by actual workload behavior, not simply by the age of a record.

For example, five-year-old transactions may become hot if auditors repeatedly query them.

### 6.2 What happens during a cache hit?

Suppose a dashboard repeatedly executes:

```sql
SELECT
    merchant_id,
    SUM(amount) AS total_amount
FROM fact_transactions
WHERE transaction_date >=
      DATEADD(day, -7, CURRENT_DATE)
GROUP BY merchant_id;
```

If the necessary data blocks are already present in the local SSD cache:

1. The compute node identifies the required blocks.
2. It retrieves those blocks from local storage.
3. It decompresses and processes the relevant column values.
4. It performs filtering and partial aggregation.
5. It consolidates results across compute nodes.

Remote storage retrieval is reduced.

### 6.3 What happens during a cache miss?

Suppose an auditor executes:

```sql
SELECT
    account_id,
    SUM(amount)
FROM fact_transactions
WHERE transaction_date >= '2020-01-01'
  AND transaction_date < '2021-01-01'
GROUP BY account_id;
```

If the relevant blocks are not cached locally:

1. Redshift identifies the blocks needed by the query.
2. Required remote blocks are retrieved through the managed-storage layer.
3. Data becomes available to the compute engine.
4. Retrieved blocks may be retained locally based on the cache policy.
5. Subsequent queries may benefit from local reads.

[data-warehouse-diagram:redshift-managed-cache-path]

### 6.4 What happens when the cache is full?

Local SSD capacity is finite.

If new blocks need to be cached, Redshift can evict less useful cached blocks to make space.

For example:

- Daily reports frequently access December transactions.
- An audit temporarily reads a large volume of historical transactions.
- The cached block population changes according to observed access patterns.

Cache eviction does not mean that warehouse records are deleted.

It means that a block is no longer retained in the local cache; the persistent data remains managed by RMS.

AWS does not publicly specify the complete cache replacement algorithm, so it would be inaccurate to describe it as a simple LRU or LFU implementation.

### 6.5 SSD caching vs result caching

These are different optimization mechanisms.

| Feature                           | SSD data cache           | Query result cache                     |
| --------------------------------- | ------------------------ | -------------------------------------- |
| Stores                            | Data blocks              | Final query results                    |
| Avoids                            | Remote block retrieval   | Re-executing an eligible query         |
| Query execution required          | Yes                      | Generally no                           |
| Reusable across different queries | Yes, when blocks overlap | Subject to result-cache eligibility    |
| Management                        | Automatic                | Automatic, with session-level controls |

When benchmarking SSD caching, disable result caching for the session:

```sql
SET enable_result_cache_for_session TO OFF;
```

Otherwise, an identical query could return a cached result rather than actually executing against locally cached blocks.

## 7. What happens when the dataset exceeds local storage capacity?

This behavior differs substantially between DC2 and managed-storage node families.

### 7.1 In DC2

Because DC2 used fixed local persistent storage, insufficient disk capacity could cause:

- Failed `COPY` operations.
- Failed inserts.
- Failed ETL jobs.
- Insufficient temporary processing space.
- Problems during maintenance operations.
- Query failures.

The available historical solutions included deleting unnecessary data, archiving historical records or resizing the cluster.

### 7.2 In RA3 and RG

Exceeding local SSD capacity is a normal and expected condition.

Suppose the following illustrative configuration:

| Parameter                         | Value |
| --------------------------------- | ----- |
| Total warehouse data              | 50 TB |
| Hypothetical local cache capacity | 8 TB  |
| Frequently accessed working set   | 5 TB  |
| Remaining warehouse data          | 45 TB |

The entire 50 TB does not need to fit into the 8 TB local cache.

[data-warehouse-diagram:redshift-managed-cache-fit]

The local cache size is hypothetical and is not a published specification for a particular node type.

In this scenario, daily operational queries may perform well because most required blocks fit in the local cache.

Historical queries can retrieve additional data from RMS.

No application-level changes are necessary.

### 7.3 What if the frequently accessed dataset exceeds cache capacity?

Consider two workloads running on the same hypothetical cluster.

| Parameter                | Workload A        | Workload B         |
| ------------------------ | ----------------- | ------------------ |
| Total dataset            | 50 TB             | 50 TB              |
| Local cache capacity     | 8 TB              | 8 TB               |
| Frequently accessed data | 5 TB              | 25 TB              |
| Working-set fit          | Good              | Poor               |
| Remote reads             | Potentially lower | Potentially higher |
| Cache eviction pressure  | Lower             | Higher             |

Workload B can experience frequent cache eviction and retrieval of previously evicted blocks.

This is commonly known as **cache thrashing**.

Possible consequences include:

- Increased remote storage I/O.
- Higher query latency.
- Increased network utilization.
- Reduced performance predictability.
- Slower historical scans.

Possible solutions include improving sort keys, reducing unnecessary scans, using materialized views, separating workloads or increasing compute resources and associated local cache capacity.

### 7.4 What happens when query memory is exhausted?

Permanent table storage exhaustion and query memory exhaustion are different problems.

Consider a query joining two very large tables:

```sql
SELECT
    c.customer_segment,
    SUM(t.amount)
FROM fact_transactions t
JOIN dim_customer c
    ON t.account_id = c.account_id
GROUP BY c.customer_segment;
```

A hash join requires memory to maintain its hash table and intermediate results.

If available memory is insufficient, Redshift may spill intermediate data to storage.

[data-warehouse-diagram:redshift-query-memory-spill]

Remote spill can significantly degrade query performance. AWS exposes metrics for both local and remote spill in [SYS_QUERY_DETAIL](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html).

Increasing persistent storage capacity alone does not solve a memory-intensive join.

Instead, you should investigate:

- Available query memory.
- Workload concurrency.
- Join strategy.
- Data skew.
- Intermediate result sizes.
- Distribution keys.
- Node size and memory capacity.

## 8. RA3 and RG node specifications

### 8.1 RA3 node types

| Node type                | vCPUs | RAM (GiB) | Default slices | RMS limit/node |
| ------------------------ | ----- | --------- | -------------- | -------------- |
| ra3.large — single node  | 2     | 16        | 2              | 1 TB           |
| ra3.large — multi-node   | 2     | 16        | 2              | 8 TB           |
| ra3.xlplus — single node | 4     | 32        | 2              | 4 TB           |
| ra3.xlplus — multi-node  | 4     | 32        | 2              | 32 TB          |
| ra3.4xlarge              | 12    | 96        | 4              | 128 TB         |
| ra3.16xlarge             | 48    | 384       | 16             | 128 TB         |

### 8.2 RG node types

| Node type              | vCPUs | RAM (GiB) | Default slices | RMS limit/node |
| ---------------------- | ----- | --------- | -------------- | -------------- |
| rg.large — single node | 2     | 16        | 2              | 1 TB           |
| rg.large — multi-node  | 2     | 16        | 2              | 8 TB           |
| rg.xlarge              | 4     | 32        | 2              | 32 TB          |
| rg.4xlarge             | 16    | 128       | 8              | 128 TB         |
| rg.12xlarge            | 48    | 384       | 16             | 128 TB         |

These specifications follow the [current AWS node specifications](https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-clusters.html). Actual provisioning options depend on regional availability and account quotas. Some older AWS migration guidance lists different limits for `rg.xlarge`, so verify the current supported capacity before provisioning.

### Illustrative cluster capacity calculation

| Four rg.4xlarge compute nodes | Aggregate capacity |
| --- | --- |
| vCPUs | 64 |
| RAM | 512 GiB |
| Default slices | 32 |
| Maximum RMS capacity | 512 TB |
| Assumed stored data | 100 TB |
| Managed-storage utilization | Approximately 19.5% |
| Remaining managed-storage capacity | 412 TB |

This is not a local SSD capacity calculation. Provisioning options and quotas still apply, and slice counts can differ after resizing. Capacity alone does not guarantee query performance.

## 9. How would you select an appropriate node type?

Node selection should be a workload-sizing exercise rather than simply a storage-sizing exercise.

A common mistake is to say:

> We have 100 TB of data; therefore, we need a very large cluster.

A 100 TB warehouse that processes only 500 GB daily could require fewer compute resources than a 10 TB warehouse that repeatedly scans its entire dataset for hundreds of concurrent users.

### Step 1: Understand storage requirements

Collect the following information:

| Metric                              | Example |
| ----------------------------------- | ------- |
| Raw source data                     | 150 TB  |
| Estimated compressed warehouse data | 50 TB   |
| Daily net storage growth            | 200 GB  |
| Data retention                      | 7 years |
| Frequently accessed data            | 5 TB    |
| Historical data                     | 45 TB   |

Always distinguish raw source size from actual Redshift compressed storage consumption.

The compression ratio depends on column data types, cardinality, encoding and data distribution.

### Step 2: Understand compute requirements

Evaluate the actual workload characteristics.

| Workload characteristic       | Resource pressure                     |
| ----------------------------- | ------------------------------------- |
| Large table scans             | Storage I/O and CPU                   |
| Complex joins                 | RAM, CPU and network                  |
| High-cardinality aggregations | RAM and CPU                           |
| Large sorts                   | RAM and temporary storage             |
| Frequent ETL operations       | CPU, network and I/O                  |
| High query concurrency        | CPU, RAM and workload management      |
| Historical full-table scans   | Remote storage I/O                    |
| Large external-table scans    | Network, CPU and data lake processing |

For example, an analytical warehouse with a low data volume but highly complex financial calculations may benefit from larger-memory nodes.

### Step 3: Determine performance SLAs

Define measurable requirements before choosing hardware.

Example:

| Workload                 | Target                       |
| ------------------------ | ---------------------------- |
| Executive dashboards     | P95 latency under 5 seconds  |
| Operational BI           | P95 latency under 15 seconds |
| Hourly ETL               | Completion within 20 minutes |
| Daily reconciliation     | Completion within 30 minutes |
| Historical audit queries | Completion within 5 minutes  |
| Peak concurrent queries  | 50                           |

Without these targets, it is difficult to determine whether a cluster is appropriately sized.

### Step 4: Select an initial node family

| Requirement                                         | Initial choice                         |
| --------------------------------------------------- | -------------------------------------- |
| New small provisioned warehouse                     | RG large or xlarge                     |
| Medium enterprise warehouse                         | RG xlarge or 4xlarge                   |
| Large analytical joins and memory-intensive queries | RG 4xlarge or 12xlarge                 |
| Existing stable RA3 deployment                      | Continue RA3 or benchmark RG migration |
| Heavy Iceberg or Parquet analytics                  | RG                                     |
| Highly unpredictable workloads                      | Evaluate Redshift Serverless           |
| Historical DC2 deployment                           | Modernize to RG or Serverless          |

These are starting points, not universal hardware recommendations.

### Step 5: Decide between scaling up and scaling out

**Scaling up** means using larger compute nodes.

**Scaling out** means using a greater number of compute nodes.

Consider two configurations:

| Resource             | 8 × rg.xlarge | 2 × rg.4xlarge |
| -------------------- | ------------- | -------------- |
| Compute nodes        | 8             | 2              |
| Total vCPUs          | 32            | 32             |
| Total RAM            | 256 GiB       | 256 GiB        |
| Default slices       | 16            | 16             |
| Maximum RMS capacity | 256 TB        | 256 TB         |
| RAM per node         | 32 GiB        | 128 GiB        |

Although their aggregate compute specifications are identical, their performance may differ.

[data-warehouse-diagram:redshift-scale-up-out-resources]

Larger nodes can be beneficial for:

- Memory-intensive queries.
- Large local working sets.
- Leader-node-intensive operations.
- Workloads producing substantial intermediate results.

More smaller nodes may be beneficial for some distributed scanning and throughput-oriented workloads, depending on the actual distribution and communication patterns.

However, more nodes do not automatically mean more slices, as the example demonstrates.

AWS recommends benchmarking different configurations, particularly for cache-intensive and memory-intensive workloads.

## 10. Production example: Sizing a financial data warehouse

Suppose you are designing an enterprise financial warehouse containing transactions, customer accounts, loan balances, repayment schedules and daily risk calculations.

### 10.1 Requirements

| Parameter                | Requirement         |
| ------------------------ | ------------------- |
| Initial compressed data  | 50 TB               |
| Daily net storage growth | 200 GB              |
| Frequently accessed data | 8 TB                |
| Registered BI users      | 200                 |
| Peak concurrent queries  | 50                  |
| Daily ETL processing     | 1 TB                |
| ETL SLA                  | 30 minutes          |
| Dashboard SLA            | P95 under 5 seconds |
| Forecast period          | 3 years             |

Notice that daily ETL processing is 1 TB, while net storage growth is only 200 GB. Updates, transformations and repeated processing can result in a processing volume larger than the amount of new persistent data.

### 10.2 Calculate future storage

Assuming constant growth and no deletions:

**Annual net growth = 0.2 TB/day × 365 days = 73 TB.**

**Three-year storage = 50 TB + (73 TB × 3).**

**Three-year retained storage = 269 TB.**

Adding 25% planning headroom:

**Storage planning target = 269 TB × 1.25 = 336.25 TB.**

| Constant-growth forecast | Retained data |
| --- | --- |
| Initial | 50 TB |
| After year 1 | 123 TB |
| After year 2 | 196 TB |
| After year 3 | 269 TB |
| Year 3 plus 25% additional headroom | 336.25 TB |

### 10.3 Compare candidate configurations

| Resource                                     | 4 × rg.xlarge | 4 × rg.4xlarge | 8 × rg.4xlarge |
| -------------------------------------------- | ------------- | -------------- | -------------- |
| vCPUs                                        | 16            | 64             | 128            |
| RAM                                          | 128 GiB       | 512 GiB        | 1,024 GiB      |
| Default slices                               | 8             | 32             | 64             |
| RMS limit                                    | 128 TB        | 512 TB         | 1,024 TB       |
| Three-year storage requirement with headroom | Insufficient  | Sufficient     | Sufficient     |
| Relative compute cost                        | Lower         | Medium         | Higher         |

I would use **four rg.4xlarge nodes as an initial performance-testing configuration**, while also benchmarking smaller and larger alternatives.

This configuration provides enough supported managed storage for the three-year forecast, without immediately provisioning eight large compute nodes.

Whether it actually satisfies the five-second dashboard SLA and the ETL requirements must be established through testing.

### 10.4 Implement the architecture

[data-warehouse-diagram:redshift-financial-storage-architecture]

Production implementation would include private networking, KMS encryption, least-privilege IAM roles, automated backups, workload management, data quality validation and monitoring.

## 11. How do you monitor storage and compute utilization?

Selecting the node type is only the beginning. Production clusters require continuous monitoring and rightsizing.

### 11.1 Monitor table storage consumption

Use `SVV_TABLE_INFO` to identify large tables.

```sql
SELECT
    "schema",
    "table",
    size AS size_mb,
    ROUND(size / 1024.0, 2) AS size_gb,
    tbl_rows,
    unsorted,
    stats_off,
    skew_rows
FROM svv_table_info
ORDER BY size DESC
LIMIT 20;
```

This helps identify:

- Largest tables.
- Poorly sorted tables.
- Stale statistics.
- Storage distribution skew.
- Tables that may benefit from optimization.

Example output:

| Table                | Size      | Unsorted | Row skew |
| -------------------- | --------- | -------- | -------- |
| fact_transactions    | 18,000 GB | 5%       | 1.12     |
| fact_account_balance | 12,000 GB | 2%       | 1.05     |
| fact_loan_payments   | 8,000 GB  | 35%      | 3.80     |
| dim_customer         | 500 GB    | 1%       | 1.02     |

The `fact_loan_payments` table requires investigation because of its high unsorted percentage and row skew.

### 11.2 Monitor local versus remote reads

Use `SYS_QUERY_DETAIL` to inspect storage access during query execution.

```sql
SELECT
    query_id,
    SUM(local_read_io) AS local_blocks,
    SUM(remote_read_io) AS remote_blocks,
    ROUND(
        100.0 * SUM(local_read_io)
        / NULLIF(
            SUM(local_read_io)
            + SUM(remote_read_io),
            0
        ),
        2
    ) AS local_read_pct
FROM sys_query_detail
WHERE start_time >= DATEADD(hour, -24, GETDATE())
  AND TRIM(LOWER(metrics_level)) = 'step'
  AND TRIM(step_name) = 'scan'
GROUP BY query_id
ORDER BY remote_blocks DESC
LIMIT 20;
```

Filtering to step-level metrics avoids counting the same metrics at multiple execution hierarchy levels.

The calculated percentage is a useful local-read indicator, not necessarily a complete hardware cache-hit ratio. When analyzing native RMS access, distinguish native table scans from external data lake scans.

AWS documents both local and remote block-read metrics in [SYS_QUERY_DETAIL](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html).

Example output:

| Hypothetical query | Local reads | Remote reads |
| --- | --- | --- |
| Daily sales dashboard | 96% | 4% |
| Customer segmentation | 85% | 15% |
| Monthly reconciliation | 60% | 40% |
| Historical audit | 15% | 85% |
| Full historical scan | 5% | 95% |

A low local-read percentage is not necessarily a problem. Historical queries are naturally more likely to access remote data.

The concern arises when frequently executed, latency-sensitive queries repeatedly perform large remote reads.

### 11.3 Detect query spilling

```sql
SELECT
    query_id,
    SUM(spilled_block_local_disk)
        AS local_spill_blocks,
    SUM(spilled_block_remote_disk)
        AS remote_spill_blocks
FROM sys_query_detail
WHERE start_time >= DATEADD(hour, -24, GETDATE())
  AND TRIM(LOWER(metrics_level)) = 'step'
GROUP BY query_id
HAVING SUM(spilled_block_local_disk) > 0
    OR SUM(spilled_block_remote_disk) > 0
ORDER BY remote_spill_blocks DESC,
         local_spill_blocks DESC
LIMIT 20;
```

Frequent remote spill is a strong signal that complex queries, resource allocation or cluster sizing need investigation.

### 11.4 Monitor query execution and queue time

```sql
SELECT
    query_id,
    status,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    queue_time / 1000000.0 AS queue_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    LEFT(query_text, 150) AS query_text
FROM sys_query_history
WHERE start_time >= DATEADD(hour, -24, GETDATE())
ORDER BY elapsed_time DESC
LIMIT 20;
```

This helps distinguish between:

- Queries waiting for resources.
- Queries actively executing slowly.
- Queries experiencing contention.
- Queries requiring optimization.

### 11.5 Important CloudWatch metrics

| Metric or indicator                | What it reveals                 |
| ---------------------------------- | ------------------------------- |
| CPU utilization                    | Compute pressure                |
| Percentage disk space used         | Disk/storage pressure           |
| Managed-storage usage and capacity | Persistent storage headroom     |
| Read latency                       | Storage retrieval performance   |
| Write latency                      | Data-writing performance        |
| Read/write throughput              | Storage I/O workload            |
| Network throughput                 | Communication and data transfer |
| WLM queue length                   | Workload contention             |
| WLM queue wait time                | Resource availability           |
| Query duration                     | Application performance         |
| Local and remote spill             | Query memory pressure           |

### 11.6 Recommended initial alerting thresholds

These are illustrative operational thresholds, not mandatory AWS limits.

| Condition                   | Suggested starting alert                  |
| --------------------------- | ----------------------------------------- |
| Sustained CPU utilization   | Above 80%                                 |
| Managed-storage utilization | Above 75–80%                              |
| Remote spill                | Repeated on critical queries              |
| BI P95 latency              | Exceeds contractual SLA                   |
| Queue wait time             | Exceeds workload SLA                      |
| Data skew                   | One or more nodes consistently overloaded |
| Storage growth              | Exceeds forecast                          |
| ETL duration                | Approaches pipeline SLA                   |

Tune these thresholds using the workload's historical baseline.

## 12. Cost management in RA3 and RG

The primary advantage of managed storage is that organizations can pay for actual data storage independently from provisioned compute capacity.

### 12.1 Cost components

The approximate monthly cost is:

**Total cost ≈ Compute + Managed storage + Backups + Additional scaling + Applicable data lake processing + Applicable data transfers.**

For provisioned compute:

**Provisioned compute cost = Node count × Node-hour price × Billable hours.**

Where:

- `N` = number of compute nodes.
- `P` = hourly price per node.
- `H` = billable hours.

For managed storage:

**Managed-storage cost = Stored GB × Price per GB-month.**

Actual rates vary by AWS region and pricing arrangements.

### Illustrative monthly compute and storage estimate

| Assumption / result | Value |
| --- | --- |
| Compute nodes | 4 |
| Hypothetical node-hour price | $3 |
| Monthly billable hours | 730 |
| Stored data | 50 TB = 50,000 GB |
| Hypothetical storage price | $0.024 per GB-month |
| Monthly compute | $8,760 |
| Monthly managed storage | $1,200 |
| Monthly compute plus storage | $9,960 |
| Annualized total using the same monthly estimate | $119,520 |

These rates are illustrative, not verified regional prices. Uses 1 TB = 1,000 GB and excludes taxes, backups, additional scaling, transfers and other service charges.

Official pricing: [Amazon Redshift pricing](https://aws.amazon.com/redshift/pricing/)

### 12.2 Cost optimization strategies

| Strategy                                        | Benefit                                           |
| ----------------------------------------------- | ------------------------------------------------- |
| Optimize sort keys                              | Reduce unnecessary scans                          |
| Optimize distribution keys                      | Reduce data redistribution                        |
| Use appropriate column encodings                | Reduce storage and I/O                            |
| Use materialized views                          | Avoid repeated expensive computation              |
| Archive rarely accessed data to Iceberg         | Potentially reduce native warehouse storage costs |
| Use workload management                         | Improve resource utilization                      |
| Purchase reserved capacity for stable workloads | Reduce compute expenditure                        |
| Pause eligible idle provisioned clusters        | Reduce idle compute costs                         |
| Evaluate Serverless                             | Better alignment with intermittent workloads      |
| Migrate suitable RA3 workloads to RG            | Potentially improve price-performance             |

One important RG advantage is that its integrated data lake query engine eliminates separate Redshift Spectrum per-TB scan charges. However, data lake queries still consume compute resources and can incur other applicable AWS charges.

## 13. How would you migrate or resize a production cluster?

Suppose an existing enterprise warehouse uses RA3 nodes and you want to migrate to RG.

### 13.1 Evaluate equivalent configurations

AWS provides [initial node mapping guidance](https://docs.aws.amazon.com/redshift/latest/mgmt/managing-cluster-considerations.html). Single-node ra3.xlplus is a special case: AWS recommends starting with two rg.large nodes, rather than treating the multi-node mapping below as universal.

| Existing RA3 node | Initial RG equivalent |
| ----------------- | --------------------- |
| ra3.large         | rg.large              |
| ra3.xlplus        | rg.xlarge             |
| ra3.4xlarge       | rg.4xlarge            |
| ra3.16xlarge      | rg.12xlarge           |

For larger multi-node `ra3.4xlarge` clusters, AWS suggests considering approximately three `rg.4xlarge` nodes for every four existing `ra3.4xlarge` nodes, subject to sizing, storage limits and supported configurations.

For example:

| Resource    | Existing cluster | Target cluster |
| ----------- | ---------------- | -------------- |
| Node type   | ra3.4xlarge      | rg.4xlarge     |
| Nodes       | 8                | 6              |
| Total vCPUs | 96               | 96             |
| Total RAM   | 768 GiB          | 768 GiB        |
| RMS limit   | 1,024 TB         | 768 TB         |

The target provides equivalent aggregate CPU count and memory, but lower maximum managed-storage capacity.

This is why migration cannot be based only on vCPU equivalence.

### 13.2 Migration approaches

| Approach             | Characteristics                         | When to use                               |
| -------------------- | --------------------------------------- | ----------------------------------------- |
| Elastic resize       | Faster, supported configuration changes | Preferred when eligible                   |
| Classic resize       | More extensive resizing flexibility     | Unsupported elastic-resize configurations |
| Snapshot and restore | Creates a separate target cluster       | Parallel testing and controlled migration |

### 13.3 Check available resize configurations

```bash
aws redshift describe-node-configuration-options \
    --cluster-identifier finance-warehouse \
    --region ap-south-1 \
    --action-type resize-cluster
```

### 13.4 Example resize command

```bash
aws redshift resize-cluster \
    --cluster-identifier finance-warehouse \
    --cluster-type multi-node \
    --node-type rg.4xlarge \
    --number-of-nodes 6 \
    --no-classic \
    --region ap-south-1
```

This is an illustrative CLI command. Execute it only after confirming node availability, storage headroom and elastic-resize eligibility in the selected region. Verify the required patch level: P201 for rg.xlarge / rg.4xlarge, P202 for multi-node rg.large / rg.12xlarge, and P204 for single-node rg.large. Benchmark Spectrum-heavy workloads because RG executes data lake scans on the cluster compute instead of a separate scanning fleet. See the [RG migration considerations](https://docs.aws.amazon.com/redshift/latest/mgmt/managing-cluster-considerations.html).

### 13.5 Production migration checklist

- Verify regional node availability and service quotas.
- Capture baseline query latency, throughput and cost.
- Measure existing managed-storage consumption.
- Confirm target storage capacity and growth headroom.
- Review reserved-instance commitments.
- Create and verify a recent snapshot.
- Restore or provision a representative test environment.
- Benchmark ETL, BI and historical queries.
- Validate financial balances and record counts.
- Review data sharing and downstream dependencies.
- Schedule a maintenance window and recovery procedure.
- Monitor cache warming, query queues and spill after migration.

Do not assume the cache on a newly resized or restored cluster will immediately behave like the original warm cache. Benchmark both initial and steady-state performance.

## 14. RA3/RG versus Redshift Serverless

Redshift Serverless also uses managed storage, but AWS manages the provisioning and scaling of compute capacity.

Instead of selecting node families and counts, you configure serverless compute capacity using Redshift Processing Units (RPUs) and applicable capacity controls.

| Feature                         | Provisioned RA3/RG                   | Serverless                           |
| ------------------------------- | ------------------------------------ | ------------------------------------ |
| Select compute node type        | Yes                                  | No                                   |
| Select node count               | Yes                                  | No                                   |
| Compute pricing                 | Provisioned node usage               | RPU consumption                      |
| Managed storage                 | Yes                                  | Yes                                  |
| Compute management              | Customer configures capacity         | AWS-managed                          |
| Scaling                         | Resize and eligible scaling features | Automatic within configured controls |
| Predictable, sustained workload | Often suitable                       | Benchmark costs                      |
| Intermittent workload           | May result in idle capacity          | Often suitable                       |
| Administrative overhead         | Higher                               | Lower                                |

For a large financial warehouse running ETL and BI continuously, provisioned RG may provide predictable capacity and cost.

For an organization where analysts run unpredictable queries for only a few hours per day, Serverless may be more economical.

Neither option is universally cheaper. Compare actual workload execution, compute consumption and storage requirements.

## 15. Common production problems and solutions

| Problem                                   | Likely cause                                  | Recommended action                         |
| ----------------------------------------- | --------------------------------------------- | ------------------------------------------ |
| High CPU, low remote reads                | Compute-intensive operations                  | Optimize SQL or increase compute           |
| Low CPU, high remote reads                | Storage I/O bottleneck                        | Improve pruning and cache utilization      |
| High remote disk spill                    | Insufficient query memory                     | Optimize joins, WLM and node sizing        |
| One node much slower than others          | Data skew                                     | Review distribution strategy               |
| High queue time                           | Resource contention                           | WLM, workload isolation or scaling         |
| Slow first execution                      | Cold cache or compilation overhead            | Benchmark cold and warm executions         |
| Rapid storage growth                      | Retention issues or inefficient data modeling | Review lifecycle and compression           |
| Managed-storage limit approaching         | Undersized storage capacity                   | Resize, archive or remove unnecessary data |
| BI queries slow during ETL                | Mixed workload contention                     | Separate queues or compute environments    |
| High cost but low utilization             | Overprovisioned compute                       | Rightsize or evaluate Serverless           |
| Large historical scans disrupt dashboards | I/O and cache contention                      | Isolate workloads and improve pruning      |

### Important architectural principle

Do not immediately add nodes whenever a query becomes slow.

First identify whether the actual bottleneck is:

- CPU.
- Memory.
- Storage I/O.
- Network redistribution.
- Data skew.
- Query concurrency.
- Inefficient SQL.
- Poor data organization.

Adding more compute to an inefficient query can increase cost without providing proportional performance improvement.

## 16. Interview follow-up questions

### Q1. Does RA3 store the entire dataset on local SSD?

No. RA3 uses local SSDs for caching and S3-backed managed storage for durable warehouse data. The warehouse can contain considerably more data than its local SSD capacity.

### Q2. Can you manually move a Redshift table from SSD to S3-backed RMS?

No. Placement and movement of native warehouse data blocks are automatically managed by Redshift.

You can explicitly export data to your own S3 bucket using `UNLOAD`, but that is a separate operation from RMS tiering.

### Q3. Will a 100 TB Redshift warehouse necessarily be slower than a 10 TB warehouse?

No. Performance depends primarily on the volume of data accessed, query complexity, available compute, data organization, cache behavior and workload concurrency.

A well-organized 100 TB warehouse that scans 100 GB per query may outperform a poorly designed 10 TB warehouse performing full-table scans.

### Q4. Does adding RA3 nodes increase storage costs?

Adding nodes increases compute cost and supported managed-storage capacity.

However, actual managed-storage charges depend on stored data volume. If persistent data consumption remains unchanged, adding compute nodes does not inherently double the RMS storage bill.

### Q5. What happens when a compute node fails?

For RA3 and RG, persistent warehouse data is not solely dependent on the failed node's local SSD.

Redshift can recover compute resources using its managed-storage architecture. Local cached blocks may need to be retrieved again.

This improves recovery flexibility, although it does not eliminate the need for backups, disaster recovery or high-availability planning.

### Q6. Does storage-compute separation eliminate data redistribution?

No.

Even with managed storage, Redshift is still a distributed MPP query engine.

Joins and aggregations may require data to move between compute nodes. Distribution keys, data skew and network utilization remain important.

### Q7. Is RG fundamentally different from RA3 in storage architecture?

No. Both use Redshift Managed Storage and local SSD caching.

RG primarily improves the compute architecture, execution engine, price-performance and native data lake processing.

### Q8. What happens when managed storage reaches its hard limit?

You must increase the supported cluster capacity, migrate to an appropriate configuration or reduce the volume of stored native data.

The underlying use of S3 does not make the managed-storage capacity unlimited for a particular cluster.

### Q9. Can adding nodes improve cache performance?

Potentially, yes.

Additional compute nodes can provide additional local caching resources and processing capacity. However, the benefit depends on how data and query workloads are distributed.

Resizing can also temporarily introduce cold-cache effects.

### Q10. Why not store everything directly in Amazon S3 instead of Redshift?

A data lake offers inexpensive, flexible storage and open-format interoperability.

Native Redshift tables provide warehouse-optimized storage, integrated SQL processing, workload management and other database capabilities.

Many enterprise architectures combine both:

- S3 and Iceberg for raw data and long-term history.
- Redshift native tables for curated facts, dimensions and frequently accessed analytical data.
- Materialized views for repeated business aggregations.

## 17. Final interview-ready answer

Amazon Redshift manages compute resources using distributed MPP compute nodes and manages storage differently depending on the node family.

Historically, DC2 nodes used fixed local SSD storage, tightly coupling compute and storage. As data volumes grew, customers often had to purchase additional compute capacity simply to obtain more storage.

RA3 introduced Redshift Managed Storage, which separates durable warehouse storage from local compute resources. It uses high-performance SSDs for frequently accessed data and Amazon S3-backed storage for persistent warehouse data. Redshift automatically manages caching, block retrieval and storage tiering.

RG builds on the RA3 architecture using AWS Graviton processors, optimized execution capabilities and an integrated data lake query engine. It provides improved price-performance and is generally the preferred starting point for new provisioned deployments.

When data exceeds local SSD capacity, RA3 and RG automatically use the managed-storage tier. However, frequent remote reads and query spilling can affect performance, and managed storage remains subject to configuration-dependent limits.

For node selection, I would evaluate compressed data volume, expected growth, frequently accessed working-set size, daily processing volume, query complexity, concurrency, memory requirements, performance SLAs and budget. I would then benchmark representative workloads across multiple configurations and choose the most cost-effective cluster that satisfies production requirements.

**The central principle is to size Redshift compute according to the amount and complexity of data being processed, rather than simply the total amount of data being stored.**
