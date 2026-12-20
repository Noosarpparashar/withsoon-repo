# Why do modern cloud data warehouses separate storage and compute?

Modern cloud data warehouses separate storage and compute so that **data storage capacity and query processing capacity can be provisioned, scaled, managed, and billed independently.**

Traditional data warehouses tightly coupled CPU, memory, disk, and networking within individual nodes. Increasing storage capacity often required purchasing additional compute resources, even when those resources were unnecessary.

Modern architectures overcome this limitation by storing persistent data in a distributed storage layer and using independently provisioned compute resources to process that data.

This architectural principle is fundamental to platforms such as:

- Amazon Redshift RA3 and Redshift Serverless
- Snowflake
- Google BigQuery
- Databricks SQL
- Cloud-based Apache Iceberg architectures using engines such as Trino and Spark

## 1. What is the separation of storage and compute?

### 1.1 Traditional tightly coupled architecture

In a traditional MPP data warehouse, each node owns a portion of the data and provides the computational resources required to process it.

[data-warehouse-diagram:sep-coupled]

Storage and compute belong to the same nodes and generally scale together.

Suppose an organization has a traditional data warehouse with the following configuration:

| Resource | Per node | 10-node cluster |
| -------- | -------- | --------------- |
| CPU      | 32 vCPUs | 320 vCPUs       |
| Memory   | 128 GB   | 1,280 GB        |
| Storage  | 10 TB    | 100 TB          |

Now suppose data volume increases from 100 TB to 200 TB, but query processing requirements remain unchanged.

Under a fixed-capacity node model, the organization must increase the cluster size from 10 to 20 nodes.

As a result:

| Resource | Before scaling | After scaling |
| -------- | -------------- | ------------- |
| CPU      | 320 vCPUs      | 640 vCPUs     |
| Memory   | 1,280 GB       | 2,560 GB      |
| Storage  | 100 TB         | 200 TB        |

The organization needed additional storage, but it also acquired additional CPU and memory.

This creates resource wastage and unnecessary infrastructure costs.

### 1.2 Modern decoupled architecture

In a modern cloud data warehouse, persistent data is maintained separately from the compute clusters.

[data-warehouse-diagram:sep-decoupled]

Multiple independent compute clusters access the same persistent data.

The architecture typically consists of three logical layers. This is a conceptual responsibility split: exact query-planning, metadata and scheduling placement varies by engine. Separate lifecycle management does not make every resource combination valid; service quotas and supported sizing limits still apply.

| Layer         | Responsibility                                                                             |
| ------------- | ------------------------------------------------------------------------------------------ |
| Storage layer | Persistent data, durability, replication and data organization                             |
| Compute layer | Scans, joins, filtering, aggregation, sorting and query execution                          |
| Control plane | Authentication, metadata, query planning, resource management and transaction coordination |

Compute clusters can be created, resized, suspended or terminated without deleting the persistent warehouse data.

Compute nodes can still have local memory and SSDs for caching, temporary data and intermediate results. Separating storage and compute does not mean eliminating local storage entirely.

## 2. What problems does storage and compute separation solve?

### 2.1 Unnecessary resource provisioning

Storage and compute requirements rarely grow at the same rate.

Consider an e-commerce company retaining seven years of transactional data.

| Year   | Data volume | Required compute |
| ------ | ----------- | ---------------- |
| Year 1 | 100 TB      | 100 vCPUs        |
| Year 2 | 200 TB      | 120 vCPUs        |
| Year 3 | 400 TB      | 140 vCPUs        |
| Year 4 | 800 TB      | 160 vCPUs        |
| Year 5 | 1,600 TB    | 200 vCPUs        |

| Year | Storage relative to Year 1 | Compute relative to Year 1 |
| --- | --- | --- |
| 1 | 1× | 1.0× |
| 2 | 2× | 1.2× |
| 3 | 4× | 1.4× |
| 4 | 8× | 1.6× |
| 5 | 16× | 2.0× |

By Year 5, storage requirements have increased 16 times, but compute requirements have increased only twice.

A tightly coupled architecture may force the organization to provision significantly more compute than necessary.

A decoupled architecture allows the organization to:

- Store historical data in relatively inexpensive distributed storage.
- Provision compute based on actual query requirements.
- Increase storage capacity without proportionally increasing processing capacity.
- Reduce compute capacity when workloads decline.

This is particularly valuable in industries such as banking, insurance and telecommunications, where organizations retain large volumes of historical data but primarily query recent records.

### 2.2 Idle compute costs

Consider a warehouse used primarily during business hours.

| Time         | Workload                    |
| ------------ | --------------------------- |
| 12 AM – 2 AM | Minimal activity            |
| 2 AM – 5 AM  | Heavy ETL processing        |
| 5 AM – 9 AM  | Minimal activity            |
| 9 AM – 6 PM  | BI dashboards and reporting |
| 6 PM – 12 AM | Minimal activity            |

#### Illustrative daily compute demand

[data-warehouse-diagram:sep-idle]

A traditional warehouse may have to remain provisioned throughout the day, depending on its operational model.

With a decoupled architecture that supports suspension or elastic provisioning, compute resources can be suspended during idle periods while the underlying data remains available for future use.

For example, [Snowflake virtual warehouses support suspension and resumption](https://docs.snowflake.com/en/user-guide/warehouses-considerations). Match the inactivity policy to query gaps and cache benefits; suspension concerns that warehouse, not every other metered service in the account.

When the compute warehouse is suspended:

- Persistent data remains intact.
- Database schemas and metadata remain intact.
- Storage charges continue.
- Charges for that suspended virtual warehouse's compute stop.
- Local compute caches may be lost.

When a new query arrives, compute can resume without restoring the entire database.

### 2.3 Workload contention and isolation

Consider an enterprise data warehouse supporting:

| Workload             | Characteristics                    |
| -------------------- | ---------------------------------- |
| ETL                  | Large scans and heavy writes       |
| BI dashboards        | Short, latency-sensitive queries   |
| Data science         | Complex, memory-intensive queries  |
| Regulatory reporting | Large historical aggregations      |
| Ad hoc analytics     | Unpredictable resource consumption |

In a traditional shared compute cluster, a large ETL job can consume CPU, memory and network bandwidth, causing dashboard queries to become slow.

This is commonly called the **noisy neighbor problem**.

A decoupled warehouse can assign separate compute resources to different workloads while allowing them to access the same underlying data.

[data-warehouse-diagram:sep-isolation]

Benefits include:

- Better workload isolation.
- Independent scaling for each department.
- Separate compute budgets.
- Improved SLA management.
- Reduced compute contention.
- No need to maintain a full physical copy of the dataset for every workload.

Snowflake implements this through independent virtual warehouses. [BigQuery reservations and assignments](https://docs.cloud.google.com/bigquery/docs/reservations-intro) manage capacity allocation, while Redshift supports data sharing and separate compute environments. Reservations are scheduling and capacity controls; they do not imply dedicated physical hardware or unlimited independent storage bandwidth.

However, compute isolation does not necessarily eliminate contention in the shared storage, metadata, transaction management or network layers.

### 2.4 Expensive cluster resizing and data redistribution

In a traditional shared-nothing system, data is distributed across nodes.

Suppose a four-node cluster stores data as follows:

| Node   | Data owned |
| ------ | ---------- |
| Node 1 | 25 TB      |
| Node 2 | 25 TB      |
| Node 3 | 25 TB      |
| Node 4 | 25 TB      |

If we add another four nodes, the data may need to be redistributed so that every node owns approximately 12.5 TB.

[data-warehouse-diagram:sep-redistribution]

Data redistribution can involve substantial:

- Network traffic.
- Disk I/O.
- CPU utilization.
- Rebalancing time.
- Temporary performance degradation.

In a decoupled architecture, newly allocated compute nodes can access existing persistent data through the storage layer.

They do not necessarily need to redistribute the entire persistent database before executing queries.

Some systems still require changes to logical data distribution, temporary state, metadata or local caches during resizing, but the fundamental dependence between physical storage ownership and compute provisioning is reduced.

### 2.5 Failure recovery and durability

In tightly coupled systems, losing a node can mean losing access to both its processing capacity and its locally stored data.

Replication and backup mechanisms must recover that data.

In a decoupled system:

- Persistent storage durability is handled by the storage layer.
- Failed compute workers can be replaced independently.
- New workers can access existing persistent data.
- Compute resources become more disposable.

This simplifies infrastructure recovery.

However, an in-flight query may still fail if intermediate results, transaction state or shuffle data are lost. Query retry and fault-tolerant execution are separate capabilities.

### 2.6 Data duplication across departments

Traditionally, an organization might maintain separate physical data warehouses for finance, marketing and operations to prevent workload interference.

For a 100 TB dataset, three complete copies could require 300 TB of storage.

A decoupled architecture can maintain one logical dataset and provide separate compute resources to each department.

This reduces unnecessary data duplication, synchronization overhead and inconsistencies between departmental reports.

Physical copies may still be necessary for disaster recovery, regional data residency, security boundaries or specialized serving requirements.

## 3. How does this architecture enable independent scaling?

There are three primary scaling dimensions.

### 3.1 Storage scaling

Suppose an organization ingests 5 TB of data every day.

Annual ingestion would be approximately:

**Annual raw ingestion = 5 TB/day × 365 days = 1,825 TB = 1.825 PB.**

That is approximately 1.825 PB of raw annual data ingestion, before compression, deletion or retention policies.

The storage layer can grow independently while compute capacity remains unchanged if query demand does not increase proportionally.

Storage management typically includes:

- Distributed data placement.
- Replication or erasure coding.
- Compression.
- Metadata management.
- Retention and version management.
- Automatic capacity expansion.
- Data integrity verification.

The cloud provider handles most of these infrastructure responsibilities in a managed warehouse.

### 3.2 Compute scaling for individual query performance

Suppose a transformation processes 2 TB of data every night.

The existing compute configuration takes 60 minutes, but the business requires completion within 30 minutes.

We can increase compute resources without increasing persistent storage capacity.

[data-warehouse-diagram:sep-query-scaling]

Increasing compute resources can improve:

- Parallel table scans.
- Join processing.
- Aggregation throughput.
- Available memory.
- Sort performance.
- Large-scale transformation performance.

However, doubling compute does not guarantee that query execution time will be halved.

A query may be limited by storage throughput, network bandwidth, data skew or sequential processing stages.

### 3.3 Compute scaling for concurrency

Suppose a warehouse initially serves 100 dashboard users.

After the company expands, 1,000 users simultaneously access dashboards.

The individual queries remain relatively small, but the warehouse now has a concurrency problem.

Rather than increasing the size of every compute cluster, we can add independent compute clusters.

#### Scale up versus scale out

[data-warehouse-diagram:sep-scale-directions]

| Scaling approach           | Primary objective                    |
| -------------------------- | ------------------------------------ |
| Increase cluster size      | Improve individual query performance |
| Add independent clusters   | Support more concurrent queries      |
| Increase storage           | Retain more data                     |
| Suspend compute            | Reduce idle costs                    |
| Allocate dedicated compute | Isolate workloads                    |

[Snowflake multi-cluster warehouses](https://docs.snowflake.com/en/user-guide/warehouses-multicluster) scale out primarily for concurrent independent queries. Increasing warehouse size generally provides more resources for an individual query. Multi-cluster availability depends on the account edition and configuration.

These are logical scaling distinctions. Increasing warehouse size can itself involve adding physical worker nodes rather than vertically upgrading a single machine.

## 4. How does a query execute when storage and compute are separated?

Consider the following SQL query on a 100 TB sales table.

```sql
SELECT
    region,
    SUM(sales_amount) AS total_sales
FROM sales
WHERE sale_date >= '2026-01-01'
GROUP BY region;
```

The entire 100 TB dataset does not need to be copied to the compute cluster before the query starts.

### 4.1 Internal query execution

[data-warehouse-diagram:sep-query-execution]

The execution typically involves the following steps.

**Step 1: SQL parsing and validation**

The service validates SQL syntax, permissions, table references and column definitions; the responsible planner or service component is platform-specific.

**Step 2: Query optimization**

The optimizer determines scan operations, join strategies, aggregation strategies and opportunities for predicate pushdown.

**Step 3: Metadata lookup**

The system identifies relevant partitions, files or data blocks using metadata and statistics.

**Step 4: Compute allocation**

The scheduler assigns execution tasks to available compute workers.

**Step 5: Parallel data retrieval**

Workers retrieve the required columns and data blocks from distributed storage or their local caches.

**Step 6: Local processing**

Workers decompress data, apply filters and compute partial aggregations.

**Step 7: Intermediate data exchange**

Workers exchange intermediate results over the network if redistribution is required.

**Step 8: Final aggregation**

Partial results are combined by downstream workers or final execution stages.

**Step 9: Result delivery**

The final result is returned to the client or written to a destination table.

The key architectural difference is that compute workers process data without necessarily owning its permanent physical storage.

## 5. What are the implications for performance?

Storage and compute separation introduces both performance opportunities and performance challenges.

### 5.1 Greater parallel processing capacity

A distributed storage system can serve multiple compute workers simultaneously.

Suppose we need to scan 1 TB of data, and each worker can sustain a scan throughput of 250 MB/s.

Assuming ideal parallelism:

| Workers | Aggregate throughput | Estimated scan time |
| ------- | -------------------- | ------------------- |
| 4       | 1 GB/s               | 1,000 seconds       |
| 8       | 2 GB/s               | 500 seconds         |
| 16      | 4 GB/s               | 250 seconds         |
| 32      | 8 GB/s               | 125 seconds         |
| 64      | 16 GB/s              | 62.5 seconds        |

This is an idealized calculation using decimal storage units.

In reality, performance is constrained by the slowest part of the pipeline.

**Effective throughput = min(Storage throughput, Network throughput, Aggregate worker throughput).**

Where:

- Storage throughput is aggregate storage read throughput.
- Network throughput is available network throughput.
- Aggregate worker throughput is the workers' aggregate data-processing throughput.

If the storage or network layer can deliver only 8 GB/s, increasing the number of workers beyond 32 may produce little improvement in scan speed.

#### Worked scan-throughput estimate

[data-warehouse-diagram:sep-scan-limits]

| Input or result | Value |
| --- | --- |
| Data to scan | 1 TB = 1,000 GB |
| Workers | 32 |
| Per-worker processing throughput | 250 MB/s = 0.25 GB/s |
| Aggregate worker capacity | 32 × 0.25 = 8 GB/s |
| Storage/network delivery limit | 8 GB/s |
| Effective throughput | min(8, 8) = 8 GB/s |
| Ideal scan time | 1,000 ÷ 8 = 125 seconds ≈ 2.08 minutes |

Use consistent byte definitions when applying this model: compressed remote bytes and logical decoded bytes are not interchangeable. This scan-only estimate excludes startup, request latency, decompression differences, skew, shuffle and final result handling.

This demonstrates why increasing compute capacity without understanding the bottleneck can waste money.

### 5.2 Remote storage access introduces network latency

In a traditional architecture, data may already reside on the local SSD of the node executing the query.

In a decoupled architecture, a worker may need to retrieve data over the network.

| Access mechanism           | Relative latency        | Typical purpose                           |
| -------------------------- | ----------------------- | ----------------------------------------- |
| CPU cache                  | Extremely low           | Frequently accessed instructions and data |
| RAM                        | Very low                | Hash tables and intermediate results      |
| Local NVMe SSD             | Low                     | Cached data and spill files               |
| Remote distributed storage | Higher                  | Durable warehouse data                    |
| Archival storage           | Potentially much higher | Long-term retention                       |

Remote reads introduce additional overhead such as network communication, request handling, data transfer and deserialization.

Modern warehouses compensate for this through several optimization techniques.

### 5.3 Local data caching

Frequently accessed data blocks can be cached on the compute nodes' local SSDs or in memory.

[data-warehouse-diagram:sep-cache]

For example, [Redshift Managed Storage](https://aws.amazon.com/redshift/faqs/) combines a local SSD cache with an S3-backed durable tier; Redshift manages placement automatically. Supported compute configurations still have managed-storage capacity limits, so independent scaling should not be interpreted as unlimited storage for any node count.

Similarly, Snowflake virtual warehouses can cache previously accessed table data to improve subsequent query execution.

#### Cold cache versus warm cache

| Scenario                         | Data retrieval             | Expected behavior      |
| -------------------------------- | -------------------------- | ---------------------- |
| First query on a new cluster     | Primarily remote reads     | Potentially slower     |
| Repeated query on active cluster | Potential local cache hits | Potentially faster     |
| Cluster suspended and resumed    | Local cache may be cold    | Increased remote reads |
| Cached query result available    | Execution may be avoided   | Very fast response     |

A result cache is different from a data cache. A result cache can return previously computed query results, while a data cache accelerates the retrieval of data blocks needed to execute a query.

### 5.4 Columnar storage and pruning

Analytical warehouses generally use column-oriented storage.

Suppose a sales table contains 100 columns, but a query accesses only three.

```sql
SELECT
    customer_id,
    SUM(sales_amount)
FROM sales
WHERE sale_date = '2026-12-01'
GROUP BY customer_id;
```

The engine can avoid reading unnecessary columns and may also eliminate irrelevant partitions or data blocks.

Consider a simplified example with equal-sized columns and uniform date distribution.

[data-warehouse-diagram:sep-pruning]

Actual bytes read depend on column sizes, compression, physical data organization and storage block boundaries.

Pruning significantly reduces network traffic and remote storage access.

Other important optimizations include predicate pushdown, compression, vectorized execution, prefetching, parallel reads and storage-side filtering where supported.

### 5.5 Network shuffle remains expensive

Storage-compute separation does not eliminate data movement between compute workers.

Consider:

```sql
SELECT
    c.customer_segment,
    SUM(s.sales_amount)
FROM sales s
JOIN customers c
    ON s.customer_id = c.customer_id
GROUP BY c.customer_segment;
```

If the two tables are large and not appropriately colocated, the engine may redistribute rows by `customer_id` so matching records reach the same worker.

This shuffle can become more expensive than the original storage scan. The join assumes one applicable customers row per customer_id; multiple historical versions or duplicate customer rows require explicit resolution to avoid inflating sales measures.

[data-warehouse-diagram:sep-shuffle]

As with Apache Spark, the common challenges include data skew, excessive shuffle, disk spilling, large hash tables and insufficient executor memory.

A decoupled storage architecture does not solve these problems automatically.

### 5.6 Performance does not scale linearly

Amdahl's Law explains why adding more compute eventually produces diminishing returns.

**Speedup S(N) = 1 ÷ ((1 − P) + P ÷ N).**

Where P is the parallelizable fraction of the workload and N is the degree of parallelism relative to a single processing unit.

Suppose 95% of a query can execute in parallel, while 5% is inherently sequential.

[data-warehouse-diagram:sep-amdahl]

| Parallelism N | Ideal fully parallel speedup | Speedup with 95% parallel work |
| --- | --- | --- |
| 1 | 1× | 1.00× |
| 2 | 2× | 1.90× |
| 4 | 4× | 3.48× |
| 8 | 8× | 5.93× |
| 16 | 16× | 9.14× |
| 32 | 32× | 12.55× |
| 64 | 64× | 15.42× |

This fixed-work model assumes no additional communication or scheduling overhead. Actual distributed execution can scale less efficiently.

Even with unlimited compute, the theoretical maximum speedup in this example is:

**Maximum speedup as N increases without bound = 1 ÷ 0.05 = 20×.**

Therefore, before scaling compute, a senior data engineer should identify whether the workload is CPU-bound, memory-bound, I/O-bound, network-bound or limited by execution parallelism.

## 6. What are the implications for cost?

### 6.1 Independent pricing models

A decoupled architecture generally separates the cost of persistent data from the cost of processing it.

**Total cost = Storage + Compute + Other charges.**

Other charges may include network transfer, ingestion, backup retention, additional services and data replication.

| Platform            | Storage billing                                         | Compute billing                              |
| ------------------- | ------------------------------------------------------- | -------------------------------------------- |
| Snowflake           | Stored data volume                                      | Credits consumed                             |
| Redshift RA3        | Managed storage volume                                  | Provisioned compute                          |
| Redshift Serverless | Managed storage volume                                  | RPU-hours                                    |
| BigQuery            | Logical or physical storage, depending on configuration | Bytes processed or capacity-based slot-hours |

These billing mechanisms differ, but all support separate accounting for storage and processing. [BigQuery pricing](https://cloud.google.com/bigquery/pricing) distinguishes storage billing from on-demand processed bytes or capacity consumption. The monetary examples below use hypothetical rates and omit taxes, commitments, billing minimums and ancillary service charges.

### 6.2 Cost comparison with a traditional warehouse

Consider the following hypothetical pricing model.

Assume:

- Data size: 100 TB.
- Compute cost: $10 per hour.
- Separate storage cost: $25 per TB per month.
- Traditional bundled cluster cost: $15 per hour.
- Month: 30 days.

These are illustrative prices, not actual vendor quotations.

#### Worked monthly cost comparison

[data-warehouse-diagram:sep-monthly-cost]

| Assumption or result | Calculation | Value |
| --- | --- | --- |
| Month | 30 × 24 | 720 hours |
| Bundled warehouse | $15/hour × 720 hours | $10,800 |
| Separate storage | 100 TB × $25/TB-month | $2,500 |
| Active compute | 8 hours/day × 30 days × $10/hour | $2,400 |
| Decoupled total | $2,500 + $2,400 | $4,900 |
| Monthly difference | $10,800 − $4,900 | $5,900 |
| Relative savings | $5,900 ÷ $10,800 × 100 | Approximately 54.63% |

The assumed bundled system remains active all month, while the decoupled compute is metered for eight hours daily. This workload and hypothetical price model explain the difference; architecture alone does not guarantee the savings.

The fixed bundled cost is held constant for comparison. Real traditional cluster costs would also change if additional storage capacity were required.

At eight hours of daily usage:

| Component                          | Traditional | Decoupled  |
| ---------------------------------- | ----------- | ---------- |
| Monthly compute and storage bundle | $10,800     | —          |
| Separate storage                   | Included    | $2,500     |
| Separate compute                   | Included    | $2,400     |
| **Total**                          | **$10,800** | **$4,900** |

Potential monthly savings in this hypothetical scenario:

**Relative savings = (10,800 − 4,900) ÷ 10,800 × 100 = approximately 54.63%.**

However, a decoupled architecture is not inherently cheaper. Workload utilization, actual pricing and resource efficiency determine the final cost.

### 6.3 Bigger compute does not always mean higher total cost

Suppose three compute configurations execute the same ETL workload.

| Compute configuration | Hourly rate | Runtime    | Execution cost |
| --------------------- | ----------- | ---------- | -------------- |
| Small                 | $4          | 60 minutes | $4             |
| Medium                | $8          | 30 minutes | $4             |
| Large                 | $16         | 15 minutes | $4             |
| Extra large           | $32         | 12 minutes | $6.40          |

Under linear performance scaling, doubling compute and halving execution time results in the same execution cost.

However, once the workload reaches diminishing returns, larger compute configurations become more expensive.

The objective should be to find the best **price-performance ratio while meeting the SLA**, rather than simply choosing the smallest or largest cluster.

### 6.4 Decoupled architectures can also increase costs

The flexibility of cloud warehouses introduces new risks.

Examples include overprovisioned virtual warehouses, unnecessary parallel clusters, repeated full-table scans, frequent cold-cache reads, expensive cross-region transfers and unlimited ad hoc queries.

Suppose five departments independently create large compute clusters against the same dataset and keep them active all day.

Storage duplication may be eliminated, but overall compute expenses can still increase significantly.

Production cost governance must include query limits, budget monitoring, resource tagging, chargeback, auto-suspension policies, workload quotas and periodic right-sizing.

## 7. What are the trade-offs compared with tightly coupled storage and compute?

Neither architecture is universally superior. The correct choice depends on workload characteristics, performance requirements, utilization and operational constraints.

### 7.1 Architectural comparison

| Dimension                  | Tightly coupled                                   | Decoupled                                     |
| -------------------------- | ------------------------------------------------- | --------------------------------------------- |
| Storage scaling            | Often requires adding nodes                       | Independently scalable                        |
| Compute scaling            | Often tied to storage ownership                   | Independently scalable                        |
| Data locality              | Strong local data access                          | Remote access with caching                    |
| Network dependency         | Lower for local scans                             | Higher for remote scans                       |
| Idle compute cost          | Often higher                                      | Can be reduced through suspension             |
| Workload isolation         | Requires workload management or separate clusters | Independent compute environments              |
| Cluster resizing           | May require physical redistribution               | Less dependent on persistent data movement    |
| Failure recovery           | Compute and storage recovery may be coupled       | Compute can be replaced independently         |
| Data duplication           | May be required for isolation                     | Shared logical datasets                       |
| Performance predictability | Potentially better for stable local workloads     | Can vary with cache and resource availability |
| Operational management     | More infrastructure management                    | Greater provider-managed automation           |
| Cost predictability        | Relatively predictable fixed capacity             | Variable with consumption                     |
| Elasticity                 | Generally limited                                 | Generally high                                |

### 7.2 Disadvantages of decoupled architecture

#### A. Increased network dependency

The network becomes a critical component of warehouse performance.

If 100 workers request large amounts of remote data simultaneously, the storage and network layers must sustain the aggregate throughput.

Potential problems include network saturation, request throttling, increased tail latency and shared infrastructure contention.

Modern cloud warehouses address these through high-bandwidth networks, parallel reads, caching and distributed scheduling.

#### B. Cold-start and cache-warming latency

Suspending compute saves money, but resuming it can introduce delays.

For example:

1. A BI warehouse is suspended overnight.
2. At 9 AM, the first dashboard query arrives.
3. Compute resources resume.
4. Workers retrieve data from remote storage.
5. Local caches gradually become populated.

The first query may experience greater latency than subsequent queries.

For latency-sensitive dashboards, keeping a small compute environment continuously active may be preferable to aggressive suspension.

#### C. Increased architectural complexity

Separating storage and compute requires sophisticated internal coordination.

The platform must manage distributed metadata, transaction visibility, cache consistency, resource scheduling, storage access, security and concurrent writes.

For example, if an ETL warehouse updates a table while a BI warehouse reads it, the platform must ensure that the reader sees a consistent version of the data.

This is addressed through mechanisms such as snapshot isolation, multiversion concurrency control, atomic metadata commits and transaction coordination.

The exact mechanism depends on the warehouse implementation.

#### D. Shared storage can become a bottleneck

Separate compute clusters eliminate much of the compute-level contention, but they may still compete for shared infrastructure.

Adding ten compute clusters does not guarantee ten times the available storage throughput.

Independent provisioning does not imply unlimited independent physical resources.

#### E. Variable and unpredictable costs

Consumption-based billing can be challenging when query workloads are unpredictable.

A badly written query scanning hundreds of terabytes may generate substantial costs.

This is particularly relevant for warehouses that offer bytes-processed billing or automatic compute scaling.

#### F. Greater dependency on managed services

A tightly coupled on-premises warehouse may offer more direct control over hardware, storage placement and network configuration.

A managed cloud warehouse abstracts these responsibilities but also reduces infrastructure-level control.

Organizations must consider vendor lock-in, regional availability, service quotas, data residency and disaster recovery requirements.

### 7.3 When might tightly coupled architecture be preferable?

A tightly coupled or locality-optimized architecture may be suitable when:

- Workloads run continuously with consistently high resource utilization.
- Extremely predictable query latency is required.
- The dataset fits comfortably within local storage.
- Local SSD access provides a significant performance advantage.
- The organization requires direct hardware control.
- Network connectivity to remote storage is limited.
- Regulatory constraints restrict the use of managed cloud services.

For a stable 24/7 workload with a predictable dataset, a dedicated cluster can sometimes provide better price-performance than a highly elastic environment.

Modern systems often implement a hybrid approach: durable remote storage combined with fast local storage for performance.

## 8. How do Snowflake, Redshift and BigQuery implement storage-compute separation?

### 8.1 Snowflake

Snowflake uses a hybrid architecture that combines centrally accessible persistent storage with MPP compute clusters.

[data-warehouse-diagram:sep-snowflake]

Snowflake consists of three logical layers.

| Layer            | Responsibility                                    |
| ---------------- | ------------------------------------------------- |
| Database storage | Persistent table data                             |
| Query processing | Independent virtual warehouses                    |
| Cloud services   | Metadata, security, optimization and coordination |

Each virtual warehouse supplies independent compute and can access the same underlying database, subject to permissions. A virtual warehouse may have several clusters when configured as a multi-cluster warehouse.

#### Implementation example

Create separate compute warehouses for ETL and BI workloads.

```sql
CREATE WAREHOUSE ETL_WH
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 120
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

The data engineering team executes transformations using:

```sql
USE WAREHOUSE ETL_WH;

INSERT INTO curated_sales
SELECT *
FROM staging_sales;
```

Business analysts execute reporting queries using:

```sql
USE WAREHOUSE BI_WH;

SELECT
    region,
    SUM(sales_amount)
FROM curated_sales
GROUP BY region;
```

Both workloads access the same persistent data but use independent compute resources. The INSERT example demonstrates warehouse selection only; an append replay can duplicate data. A production loader needs an explicit column contract, replay protection and target-side validation.

If the ETL workload increases, we can resize only its warehouse.

```sql
ALTER WAREHOUSE ETL_WH
SET WAREHOUSE_SIZE = 'X-LARGE';
```

For BI concurrency, eligible Snowflake editions support multi-cluster warehouses.

```sql
ALTER WAREHOUSE BI_WH SET
    MIN_CLUSTER_COUNT = 1
    MAX_CLUSTER_COUNT = 3
    SCALING_POLICY = 'STANDARD';
```

This allows the warehouse to add or remove clusters in response to concurrent demand.

#### Production considerations

Use dedicated warehouses for ETL and latency-sensitive reporting, configure appropriate auto-suspend intervals, monitor credit consumption, apply resource monitors and benchmark query performance across warehouse sizes.

Avoid overly aggressive suspension when a workload benefits significantly from a warm data cache.

### 8.2 Amazon Redshift

Redshift RA3 implements storage-compute separation using Redshift Managed Storage (RMS).

[data-warehouse-diagram:sep-redshift]

Redshift automatically manages the placement of data between local SSD storage and its durable storage tier.

This means the organization does not need to manually move data between the Redshift cluster's SSDs and the managed S3-backed layer.

#### Traditional Redshift versus RA3

| Feature             | Traditional DC2         | RA3                                    |
| ------------------- | ----------------------- | -------------------------------------- |
| Primary storage     | Node-local SSD          | Redshift Managed Storage               |
| Compute and storage | Tightly coupled         | Largely decoupled                      |
| Storage expansion   | Typically tied to nodes | Independently managed                  |
| Local data access   | Local SSD               | Local SSD caching and managed storage  |
| Billing             | Provisioned nodes       | Compute and managed storage separately |

#### Workload isolation using data sharing

Consider an architecture containing:

- A producer Redshift cluster for ETL.
- A consumer cluster for BI.
- A separate consumer environment for data science.

[data-warehouse-diagram:sep-data-sharing]

Redshift data sharing allows consumers to access shared data without maintaining a complete physical copy for each consumer.

Unlike Snowflake, where multiple virtual warehouses access databases within the same account architecture, Redshift commonly uses explicit data-sharing arrangements across clusters or serverless namespaces for this type of compute isolation.

#### Production considerations

Redshift RA3 still requires attention to distribution styles, sort keys, workload management, query plans, data skew, spilling and network redistribution.

Storage-compute separation improves resource flexibility, but does not remove the need for MPP performance tuning.

### 8.3 Google BigQuery

BigQuery takes storage-compute separation further through a serverless execution model.

Its architecture is commonly explained using the following Google infrastructure components.

| Component | Responsibility                                          |
| --------- | ------------------------------------------------------- |
| Colossus  | Distributed persistent storage                          |
| Dremel    | Distributed analytical query execution                  |
| Jupiter   | High-bandwidth networking                               |
| Borg      | Large-scale infrastructure scheduling and orchestration |

[data-warehouse-diagram:sep-bigquery]

This is a conceptual view based on [Google's published BigQuery architecture](https://cloud.google.com/blog/products/bigquery/separation-of-storage-and-compute-in-bigquery), not an exhaustive or fixed implementation contract for every current component.

BigQuery users do not ordinarily need to create traditional database clusters. The query execution infrastructure is managed by Google and processing capacity is represented using slots.

A [BigQuery slot](https://docs.cloud.google.com/bigquery/docs/slots) is a virtual compute unit used for job execution; it is not a dedicated physical CPU core assigned to the customer.

#### BigQuery execution example

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM `company.analytics.transactions`
WHERE transaction_date >= '2026-01-01'
GROUP BY customer_id;
```

BigQuery handles query planning, execution-stage scheduling, slot allocation, parallel data reads, distributed shuffle and final result aggregation.

#### Compute pricing options

| Model          | Description                                                                 | Suitable workloads                   |
| -------------- | --------------------------------------------------------------------------- | ------------------------------------ |
| On-demand      | Charged primarily by bytes processed                                        | Irregular analytical usage           |
| Capacity-based | Charged based on slot capacity consumption and commitments where applicable | Predictable or high-volume workloads |

For capacity-based workloads, organizations can use reservations and assignments to manage compute capacity across departments and workloads.

#### Production considerations

BigQuery performance and cost optimization typically involve partitioned tables, clustering, avoiding unnecessary `SELECT *`, incremental transformations, monitoring bytes processed, controlling maximum bytes billed and managing slot contention.

Unlike Snowflake, where users commonly select an explicit virtual warehouse, BigQuery primarily exposes query jobs, slots and reservations as its compute-management abstractions.

## 9. How does serverless architecture extend this model?

### 9.1 Decoupled does not necessarily mean serverless

This is an important interview distinction.

**Storage-compute separation** means storage and compute have independent resource lifecycles.

**Serverless architecture** means the cloud provider abstracts much of the compute infrastructure provisioning, scheduling, scaling and maintenance from the user.

A warehouse can have decoupled storage without being serverless.

| Architecture                          | Example                               |
| ------------------------------------- | ------------------------------------- |
| Tightly coupled and provisioned       | Traditional local-storage MPP cluster |
| Decoupled and provisioned             | Amazon Redshift RA3                   |
| Decoupled and elastic managed compute | Snowflake virtual warehouses          |
| Decoupled and serverless              | BigQuery, Redshift Serverless         |

### 9.2 Evolution of warehouse architectures

[data-warehouse-diagram:sep-evolution]

Serverless is a natural extension of decoupled architecture because persistent data no longer depends on continuously running, user-owned compute clusters.

### 9.3 How does a serverless warehouse execute queries internally?

When a user submits a query, the platform can perform the following operations automatically.

[data-warehouse-diagram:sep-serverless-execution]

Compute may be allocated per query, per execution stage, per workload or through a dynamically managed shared pool.

This varies across serverless implementations.

### 9.4 Automatic scaling example

Consider a retail organization with the following workload pattern.

[data-warehouse-diagram:sep-elastic-demand]

A serverless warehouse can adjust processing capacity according to workload demand, within its configured limits and the provider's available capacity.

Users generally do not need to manually add nodes, replace failed servers, configure physical disks, install operating-system patches or maintain cluster-level infrastructure.

However, serverless does not mean unlimited resources or the absence of servers. It means those servers are largely abstracted and managed by the provider.

### 9.5 Amazon Redshift Serverless

Redshift Serverless uses two important concepts.

**Namespace:** Contains database-related resources such as databases, schemas, tables, users and associated storage configuration.

**Workgroup:** Contains compute-related and networking configuration, including processing capacity and network access settings.

[data-warehouse-diagram:sep-serverless-namespace]

[Redshift Serverless namespaces and workgroups](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-workgroup-namespace.html) separate database resources from compute/network configuration. A namespace and workgroup have a one-to-one association when attached; separate compute consumers generally use their own namespace/workgroup and supported data-sharing arrangements rather than attaching arbitrary workgroups to the same namespace. Processing capacity is measured in Redshift Processing Units (RPUs).

For on-demand compute, usage is metered in RPU-hours, while managed storage is charged separately. Base and maximum compute configurations can be used to influence performance and costs.

#### Illustrative compute calculation

Suppose a workload consumes an average of 32 RPUs for 30 minutes.

**Compute consumption = 32 RPUs × 0.5 hours = 16 RPU-hours.**

Assuming a hypothetical rate of $0.40 per RPU-hour:

**Hypothetical compute charge = 16 RPU-hours × $0.40/RPU-hour = $6.40.**

Actual rates, capacity allocation, billing rules and reservation arrangements depend on the selected configuration and region.

### 9.6 Serverless benefits and limitations

| Benefits                                 | Limitations                         |
| ---------------------------------------- | ----------------------------------- |
| Reduced infrastructure management        | Less infrastructure-level control   |
| Automatic compute scaling                | Scaling and capacity limits         |
| Reduced idle compute expenditure         | Potential startup latency           |
| Easier workload provisioning             | Variable consumption costs          |
| Good support for irregular workloads     | Shared infrastructure contention    |
| Provider-managed infrastructure recovery | Dependency on provider capabilities |
| Faster experimentation                   | Potential vendor lock-in            |

Serverless reduces infrastructure administration. It does not eliminate responsibilities related to data modeling, SQL optimization, security, governance, data quality or cost management.

## 10. How does storage-compute separation work in a lakehouse?

The same principle can be implemented using open-source and cloud-native technologies.

Consider an architecture built using Amazon S3, Apache Iceberg, Apache Spark and Trino.

[data-warehouse-diagram:sep-lakehouse]

The architecture is logically divided into:

| Component          | Technology                       |
| ------------------ | -------------------------------- |
| Persistent storage | Amazon S3                        |
| File format        | Parquet                          |
| Table format       | Apache Iceberg                   |
| Catalog            | AWS Glue or Iceberg REST catalog |
| ETL compute        | Spark on EMR                     |
| Analytical compute | Trino                            |
| Orchestration      | Apache Airflow                   |

#### Example execution lifecycle

At 2 AM, Airflow starts a temporary EMR cluster to process the previous day's transactions.

Spark reads existing Iceberg tables, performs transformations and commits new data files and table metadata.

After processing completes, the EMR cluster is terminated.

At 9 AM, Trino independently accesses the latest committed Iceberg snapshot through the catalog and reads the necessary files directly from S3.

There is no requirement for the original Spark cluster to remain running. The reader must use supported catalog and table-format features, a valid committed snapshot and appropriate permissions. A query resolves a consistent snapshot; it need not see every commit that occurs while it runs. Separate Iceberg table commits do not automatically provide one atomic transaction across the whole platform.

This provides several advantages:

- Independent lifecycle management for compute engines.
- Multiple engines accessing a common table format.
- Reduced dependency on a single processing engine.
- Independent scaling of ETL and analytical workloads.
- Open storage and table formats.

However, compared with a fully managed warehouse, the engineering team may need to manage compaction, small files, metadata growth, snapshot expiration, catalog availability, cross-engine compatibility, access control and concurrent write coordination.

This is an important distinction between purchasing a managed warehouse and implementing a warehouse-like platform using open-source components.

## 11. How would you implement this architecture in a production environment?

Consider a financial services organization with the following requirements.

| Requirement              | Value           |
| ------------------------ | --------------- |
| Existing data            | 100 TB          |
| Daily ingestion          | 2 TB            |
| Dashboard users          | 500             |
| Data engineers           | 30              |
| Data scientists          | 20              |
| ETL SLA                  | 60 minutes      |
| Dashboard latency target | Under 5 seconds |
| Historical retention     | 7 years         |

### 11.1 Proposed architecture

[data-warehouse-diagram:sep-production-architecture]

### 11.2 Implementation steps

| Step                            | Implementation                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| 1. Analyze workloads            | Measure data volume, concurrency, query complexity and SLAs                         |
| 2. Establish persistent storage | Define databases, datasets, retention and data organization                         |
| 3. Separate compute workloads   | Allocate dedicated capacity for ETL, BI and analytics                               |
| 4. Implement data ingestion     | Use CDC, batch ingestion and incremental processing                                 |
| 5. Optimize storage layout      | Apply partitioning, clustering, sort keys or distribution strategies as appropriate |
| 6. Configure elasticity         | Set autoscaling, suspension and capacity limits                                     |
| 7. Implement security           | Configure RBAC, encryption, row-level security and masking                          |
| 8. Implement monitoring         | Collect performance, availability and cost metrics                                  |
| 9. Benchmark                    | Test representative queries under normal and peak demand                            |
| 10. Optimize continuously       | Right-size compute based on measured performance and cost                           |

### 11.3 Suggested workload configuration

| Workload             | Compute policy                                  | Primary objective                    |
| -------------------- | ----------------------------------------------- | ------------------------------------ |
| ETL                  | Large, temporary or scheduled compute           | Complete transformations within SLA  |
| BI                   | Dedicated warm capacity with controlled scaling | Predictable dashboard latency        |
| Data science         | On-demand isolated compute                      | Flexible analytical processing       |
| Development          | Small compute with auto-suspension              | Minimize non-production cost         |
| Regulatory reporting | Scheduled high-capacity compute                 | Complete large historical scans      |
| Backfill             | Temporary dedicated compute                     | Avoid impacting production workloads |

At 2 TB/day, seven years adds approximately 5,110 TB under a 365-day/year assumption, before compression, lifecycle deletion, snapshots or replication. Plan the retention footprint and recovery requirements as well as the initial 100 TB.

The actual compute size should be established using benchmark results rather than data volume alone.

A 100 TB warehouse where queries regularly scan only 10 GB can require less compute than a 10 TB warehouse executing frequent complex full-table joins.

## 12. What should you monitor in production?

A senior data engineer should monitor storage, compute, network, workload and cost independently.

| Category    | Important metrics                                                    |
| ----------- | -------------------------------------------------------------------- |
| Storage     | Stored bytes, growth rate, compression ratio, retention volume       |
| Compute     | CPU utilization, memory utilization, credits, slots or RPUs consumed |
| Queries     | Execution time, queue time, P95/P99 latency, failed queries          |
| Data access | Bytes scanned, pruning efficiency, cache hit rate                    |
| Network     | Shuffle volume, redistribution, remote read throughput               |
| Memory      | Disk spills, insufficient memory, hash-join pressure                 |
| Concurrency | Active queries, queued queries, scaling events                       |
| Reliability | Failed workers, query retries, transaction conflicts                 |
| Cost        | Cost per query, cost per pipeline, departmental consumption          |
| SLA         | ETL completion time, dashboard response time, data freshness         |

The metrics exposed by individual warehouse platforms differ. Fully managed services may not expose physical CPU, network or disk statistics directly, so equivalent execution-stage metrics and consumption statistics should be used.

### 12.1 Troubleshooting scenarios

| Production problem                        | Potential cause                               | Recommended investigation                             |
| ----------------------------------------- | --------------------------------------------- | ----------------------------------------------------- |
| Query remains slow after doubling compute | Storage bottleneck or limited parallelism     | Examine execution stages and bytes scanned            |
| First dashboard query is slow             | Cold compute or cold cache                    | Review suspension and caching policies                |
| BI queries queue during ETL               | Shared compute contention                     | Isolate workloads                                     |
| Compute costs suddenly increase           | Autoscaling or inefficient SQL                | Review consumption and query history                  |
| Storage grows unexpectedly                | Retention, snapshots or duplicate data        | Review lifecycle and retention policies               |
| Join stage takes excessive time           | Data skew or shuffle                          | Inspect distribution and join strategy                |
| Large query spills to disk                | Insufficient memory                           | Optimize SQL or increase appropriate compute capacity |
| Performance varies throughout the day     | Concurrency or shared infrastructure pressure | Analyze queue times and workload allocation           |
| Multiple compute clusters remain slow     | Shared storage or network bottleneck          | Investigate aggregate read and shuffle throughput     |

## 13. Common interview follow-up questions

#### Q1. If storage and compute are separated, why do compute nodes still require local disks?

Local disks are useful for caching frequently accessed data, storing intermediate query results, shuffle files, temporary tables, sort operations and memory spills.

Separation means that permanent data durability does not depend on those local disks.

#### Q2. Is storage-compute separation the same as shared-disk architecture?

Not exactly.

Traditional shared-disk architectures allow multiple compute nodes to access a shared storage system, often through storage-area networks.

Modern decoupled cloud architectures generally use distributed storage services, sophisticated metadata layers and independently provisioned compute pools.

They share the principle of common storage access, but their implementation and scalability characteristics differ.

#### Q3. Does storage-compute separation eliminate data shuffling?

No.

Persistent data storage and intermediate query redistribution are separate concerns.

Joins, aggregations, sorting, window functions and repartitioning can still require substantial network shuffle between compute workers.

#### Q4. Can multiple compute clusters write to the same table?

Yes, where the platform supports concurrent writes.

The underlying transaction system must coordinate those writes and provide appropriate isolation and atomicity guarantees.

Concurrent modifications can still cause locking, write conflicts, retries or serialization failures, depending on the platform.

#### Q5. Can we terminate all compute resources without losing data?

Yes, provided the persistent data and essential metadata remain in the independent durable storage layer.

Uncommitted transactions, temporary tables, local caches and intermediate execution results may be lost.

#### Q6. Does increasing compute always improve query performance?

No.

Increasing compute helps only when additional resources address the actual bottleneck.

Storage bandwidth, network bandwidth, data skew, inefficient SQL and sequential execution stages can limit performance improvements.

#### Q7. Is a serverless warehouse always cheaper?

No.

Serverless is particularly attractive for intermittent, unpredictable or bursty workloads.

For continuously running, highly utilized workloads, provisioned or committed compute capacity may provide better cost efficiency.

#### Q8. Does decoupling mean that storage and compute can scale without any limits?

No.

There can still be storage quotas, minimum compute requirements, per-request limits, regional capacity constraints, networking bottlenecks and service-specific limitations.

Independent scaling means reducing the architectural dependency between storage and compute, not eliminating every dependency.

#### Q9. If data is stored in S3, is it automatically a data lakehouse?

No.

Object storage alone does not provide the transactional and metadata capabilities of a lakehouse.

A table format such as Iceberg, Delta Lake or Hudi, together with appropriate catalog and query-engine capabilities, provides the additional table management functionality.

#### Q10. What is the biggest architectural advantage of decoupled storage and compute?

The ability to manage the lifecycle of persistent data independently from the lifecycle of processing resources.

This enables elastic processing, workload isolation, reduced unnecessary data duplication, independent scaling and flexible consumption-based pricing.

## 14. Final comparison: Snowflake vs. Redshift vs. BigQuery

| Feature                    | Snowflake                    | Redshift RA3                                   | Redshift Serverless                | BigQuery                     |
| -------------------------- | ---------------------------- | ---------------------------------------------- | ---------------------------------- | ---------------------------- |
| Storage-compute separation | Yes                          | Yes                                            | Yes                                | Yes                          |
| Compute abstraction        | Virtual warehouse            | Provisioned cluster                            | Workgroup and RPUs                 | Slots and query jobs         |
| Persistent storage         | Cloud-backed managed storage | RMS                                            | RMS                                | Distributed managed storage  |
| Compute sizing             | Warehouse configuration      | Node configuration                             | Base capacity and scaling controls | On-demand or reservations    |
| Concurrency scaling        | Multi-cluster warehouses     | Concurrency scaling and workload management    | Managed scaling                    | Managed slot scheduling      |
| Workload isolation         | Separate warehouses          | Separate clusters/data sharing and WLM         | Separate workgroups/namespaces     | Reservations and assignments |
| Automatic suspension       | Supported                    | Not equivalent to warehouse-level auto-suspend | Managed compute activity           | Infrastructure abstracted    |
| Compute pricing            | Credits                      | Provisioned compute                            | RPU-hours                          | Bytes processed or capacity  |
| Infrastructure management  | Low                          | Moderate                                       | Low                                | Very low                     |

## 15. Interview-ready answer

Modern cloud data warehouses separate storage and compute because data volume and query-processing requirements grow independently.

In traditional MPP warehouses, data was distributed across compute nodes, and each node provided CPU, memory and local storage. Increasing storage capacity often required adding compute nodes, resulting in unnecessary infrastructure costs and potentially expensive data redistribution.

Modern warehouses maintain persistent data in a distributed storage layer and independently provision compute resources to execute queries. This allows storage to grow without proportionally increasing compute capacity, and compute can be scaled according to query complexity, concurrency and SLA requirements.

Another major advantage is workload isolation. ETL, BI and data science workloads can use separate compute environments while accessing the same underlying dataset, reducing resource contention and unnecessary data duplication.

Snowflake implements this through independent virtual warehouses, Redshift RA3 uses Redshift Managed Storage with local SSD caching, and BigQuery uses distributed storage with dynamically scheduled compute slots.

The main trade-offs are increased dependence on network bandwidth, remote storage latency, cache-warming overhead and potentially unpredictable consumption costs. Modern warehouses mitigate these through caching, columnar storage, pruning, compression, distributed execution and high-bandwidth networking.

Serverless architecture extends this model by abstracting compute provisioning and infrastructure management. The cloud provider dynamically schedules and scales processing resources according to workload demand, allowing users to focus on queries and data rather than cluster administration.

**Ultimately, storage-compute separation transforms a data warehouse from a fixed infrastructure system into an elastic analytical platform where storage capacity, processing performance, workload concurrency and cost can be managed largely independently.**
