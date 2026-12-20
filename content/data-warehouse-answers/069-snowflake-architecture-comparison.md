# What is Snowflake, and how is it architecturally different from traditional data warehouses?

Snowflake separates shared persistent data from independent compute warehouses and managed platform coordination. Its architectural differences should be compared with the actual deployment model of each alternative.

## 1. What is Snowflake?

**Snowflake is a fully managed, cloud-native data platform designed for scalable data warehousing, data engineering, analytics, data sharing, and AI/ML workloads.**

Snowflake runs on three major public cloud platforms:

- Amazon Web Services (AWS)
- Microsoft Azure
- Google Cloud Platform (GCP)

Unlike traditional data warehouses, Snowflake was designed from the beginning around the independent management of storage and compute resources.

Organizations do not need to provision individual servers, manage operating systems, configure physical disks, install database software, or manually distribute data across compute nodes.

Snowflake manages the underlying infrastructure, while data engineers primarily focus on data ingestion, transformation, modeling, security, performance, and cost optimization.

### Major capabilities of Snowflake

| Capability            | Purpose                                                               |
| --------------------- | --------------------------------------------------------------------- |
| Data warehousing      | Enterprise reporting and analytics                                    |
| Data engineering      | Building ELT and incremental pipelines                                |
| Data lake integration | Querying external data and Apache Iceberg tables                      |
| Data sharing          | Sharing data without traditional export and import pipelines          |
| Semi-structured data  | Processing JSON, Avro, Parquet and XML                                |
| Snowpark              | Executing Python, Java and Scala workloads                            |
| Time Travel           | Accessing and recovering historical data                              |
| Zero-copy cloning     | Creating logical copies without initially duplicating underlying data |
| Streams and Tasks     | Implementing incremental processing and orchestration                 |
| Snowpipe              | Continuous file-based data ingestion                                  |
| Cortex AI             | AI and machine learning capabilities                                  |

The most important architectural feature of Snowflake is its **multi-cluster shared-data architecture**.

## 2. How is Snowflake architecturally different from traditional data warehouses?

To understand Snowflake, we first need to understand traditional database architectures.

### 2.1 Traditional shared-disk architecture

In a shared-disk architecture, multiple compute nodes access the same underlying storage system.

[data-warehouse-diagram:sf-intro-shared-disk]

All illustrative compute nodes access common persistent storage. This is a conceptual architecture comparison, not a claim about the exact implementation of every shared-disk product.

**Advantages:** Centralized data management, simpler data accessibility, and less need to redistribute persistent data when adding compute.

**Limitations:** Shared-storage contention, coordination overhead, and potential storage bandwidth bottlenecks as concurrency increases.

### 2.2 Traditional shared-nothing MPP architecture

In a shared-nothing architecture, each compute node owns a portion of the data and has dedicated CPU, memory, and local storage.

[data-warehouse-diagram:sf-intro-shared-nothing]

Each illustrative node owns/processes its assigned dataset portion in the tightly coupled model. Actual redistribution and storage behavior varies by product, generation and operation.

Examples include traditional Teradata deployments, Greenplum and earlier Redshift architectures.

Suppose a data warehouse contains 100 TB of data distributed evenly across 10 nodes.

Each node stores approximately 10 TB of data and processes its local portion in parallel.

If the organization wants to increase compute capacity by adding another 10 nodes, the system may need to redistribute existing data across the new nodes.

### Problems with tightly coupled architectures

- Storage and compute cannot always be scaled independently.
- Increasing storage requirements may force unnecessary compute purchases.
- Adding or removing nodes can involve data redistribution.
- ETL and BI workloads may compete for CPU and memory.
- Incorrect distribution strategies may introduce data skew.
- Infrastructure remains underutilized during off-peak hours.

### 2.3 Snowflake's hybrid architecture

Snowflake combines characteristics of both architectures:

- Like shared-disk systems, it provides a common persistent data repository.
- Like shared-nothing systems, it uses independent MPP compute clusters to execute queries.

Therefore, **Snowflake does not eliminate MPP. It decouples MPP compute clusters from permanent data ownership.**

This approach is called multi-cluster shared-data architecture.

## 3. What is Snowflake's multi-cluster shared-data architecture?

Snowflake's architecture consists of three independently managed layers:

1. Database Storage Layer
2. Query Processing or Compute Layer
3. Cloud Services Layer

[data-warehouse-diagram:sf-intro-architecture]

These are managed logical responsibilities, not three customer-operated machines. The answer’s native storage examples describe standard analytical tables; Iceberg and hybrid tables differ. Conventional fixed-size warehouse examples are distinct from Adaptive and dedicated Interactive products. The SQL/Python fragments are independent teaching scenarios, not one deployment script: create the named databases, schemas, tables, roles and warehouses and grant required privileges first. Repeated CREATE statements assume fresh objects; the labeled Redshift DDL must run in Redshift, not Snowflake. No live deployment is changed here.

Let's understand each layer in detail.

## 4. Database Storage Layer

The storage layer provides persistent table data independently of a running warehouse. Retention, object lifecycle and permissions govern continued storage/access; persistent does not mean every deleted byte is kept forever.

[data-warehouse-diagram:sf-intro-storage]

Depending on the cloud platform hosting the Snowflake account, the underlying infrastructure uses cloud storage services such as Amazon S3, Azure Blob Storage, or Google Cloud Storage.

For native Snowflake tables, Snowflake manages the physical storage layout. Users do not need to manage the underlying object storage directly.

When data is loaded into Snowflake, it is reorganized into:

- Compressed data
- Columnar storage
- Micro-partitions
- Snowflake-managed metadata

### 4.1 What are micro-partitions?

Micro-partitions are automatically created physical storage units that typically contain between **50 MB and 500 MB of uncompressed data**.

Snowflake chooses how incoming data is divided and organizes values by column. The documented 50–500 MB range is uncompressed, approximate managed storage sizing, not a configurable output-file target. Compressed physical bytes, historical versions and clone retention are different quantities.

Suppose we have the following table:

```sql
CREATE TABLE transactions (
    transaction_id NUMBER,
    customer_id NUMBER,
    transaction_date DATE,
    amount NUMBER(18, 2),
    country VARCHAR
);
```

After loading millions of records, Snowflake may organize the data as follows:

| Micro-partition | Minimum date | Maximum date |
| --------------- | ------------ | ------------ |
| MP1             | 2026-01-01   | 2026-01-10   |
| MP2             | 2026-01-11   | 2026-01-20   |
| MP3             | 2026-01-21   | 2026-01-31   |
| MP4             | 2026-02-01   | 2026-02-10   |
| MP5             | 2026-02-11   | 2026-02-20   |
| MP6             | 2026-02-21   | 2026-02-28   |

This is a simplified example assuming data arrives in approximately chronological order. Actual micro-partition ranges may overlap.

Snowflake maintains metadata about micro-partitions, including minimum and maximum column values and distinct-value information.

### 4.2 Micro-partition pruning

Consider the following query:

```sql
SELECT SUM(amount)
FROM transactions
WHERE transaction_date BETWEEN
    '2026-02-01' AND '2026-02-10';
```

Snowflake can use metadata to determine that only MP4 is relevant.

[data-warehouse-diagram:sf-intro-pruning]

The DATE predicate uses inclusive February 1–10 bounds, and only MP4’s illustrated range can match. **Five of six** candidate ranges are excluded, about **83.33%**. Min/max membership does not prove that a row exists, and overlapping actual ranges can leave more candidates. For timestamp columns, use an appropriate typed half-open bound rather than assuming the final calendar date includes its whole day.

This optimization is called **partition pruning**.

Its benefits include reduced storage reads, reduced network I/O, lower execution time, and potentially lower compute consumption.

Unlike Redshift, Snowflake users do not define distribution keys for ordinary native tables. However, they can define clustering keys when the natural data organization is insufficient for important access patterns.

### 4.3 How are updates and deletes handled?

Micro-partitions are immutable.

When data is modified, Snowflake creates replacement micro-partitions for affected data instead of modifying existing micro-partitions in place.

For example:

```sql
UPDATE transactions
SET amount = 5000
WHERE transaction_id = 101;
```

[data-warehouse-diagram:sf-intro-immutable]

Conceptually, new committed references identify resulting storage while old immutable data can remain for readers, Time Travel, applicable Fail-safe or clones. One replacement box is an illustration, not a guaranteed physical rewrite count per statement.

This storage model helps enable:

- Time Travel
- Zero-copy cloning
- Transactional consistency
- Concurrent access to different data versions
- Historical data recovery

**Production consideration:** Frequent small updates distributed across many micro-partitions can cause write amplification and additional storage consumption. For CDC pipelines, batching changes into appropriately sized `MERGE` operations is often more efficient than executing thousands of individual updates.

## 5. Query Processing Layer — Virtual Warehouses

A virtual warehouse is an independent cluster of compute resources used to execute workloads in Snowflake.

It provides CPU, memory, temporary storage, local caching, network resources, and parallel query-processing capabilities.

A virtual warehouse is **not a database**. It is the compute engine used to access a database.

This distinction is extremely important.

| Object            | Responsibility                           |
| ----------------- | ---------------------------------------- |
| Database          | Logical container for data               |
| Schema            | Logical organization of database objects |
| Table             | Stores the actual dataset                |
| Virtual warehouse | Provides compute to process the dataset  |
| Role              | Determines authorization                 |

### 5.1 Virtual warehouse sizes

Common standard warehouse sizes and their baseline credit consumption are:

| Conventional Gen1 standard size | Credits/cluster-hour |
| --- | --- |
| X-Small | 1 |
| Small | 2 |
| Medium | 4 |
| Large | 8 |
| X-Large | 16 |
| 2X-Large | 32 |
| 3X-Large | 64 |
| 4X-Large | 128 |

Fixed Gen1 standard examples only. Generation, warehouse type, region and separate services affect actual availability/rates. Do not assume a bare CREATE uses Gen1 or that the size name specifies a fixed physical node count.

Increasing the warehouse size generally increases available computational resources and the hourly credit consumption.

### 5.2 Creating a virtual warehouse

```sql
CREATE WAREHOUSE ETL_WH
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

Here:

| Parameter           | Meaning                                               |
| ------------------- | ----------------------------------------------------- |
| WAREHOUSE_SIZE      | Determines compute capacity                           |
| AUTO_SUSPEND        | Suspends after the specified idle duration in seconds |
| AUTO_RESUME         | Automatically resumes when needed                     |
| INITIALLY_SUSPENDED | Avoids starting compute immediately upon creation     |

To execute a workload:

```sql
USE WAREHOUSE ETL_WH;

USE DATABASE FINANCE_DB;

USE SCHEMA CURATED;

SELECT COUNT(*)
FROM transactions;
```

The query uses the compute capacity of `ETL_WH` to access data from `FINANCE_DB`.

Another warehouse can simultaneously query the same table.

```sql
USE WAREHOUSE BI_WH;

SELECT
    country,
    SUM(amount)
FROM FINANCE_DB.CURATED.transactions
GROUP BY country;
```

Both warehouses access the same logical data without requiring separate copies of the table.

## 6. Cloud Services Layer

The Cloud Services Layer is the coordination and control plane of Snowflake.

It connects users, storage, and compute resources.

Its responsibilities include authentication, authorization, metadata management, SQL parsing, query optimization, transaction coordination, infrastructure management, and query dispatch.

### 6.1 How does a query execute internally?

Consider the query:

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM transactions
WHERE transaction_date >= '2026-01-01'
GROUP BY customer_id;
```

[data-warehouse-diagram:sf-intro-flow]

Conceptual path: establish permitted context → parse/resolve metadata and assess eligible result reuse → plan and admit compute work when needed → read candidate columns/partitions → execute distributed operators → return/persist results. The service/execution layers collaborate, and this is not a specification of every proprietary internal step.

Conceptual query execution path when a reusable cached result is unavailable.

If an eligible persisted result is available, Snowflake may bypass normal warehouse execution altogether.

The separation of the control plane and compute layer allows warehouses to concentrate on processing workloads while Snowflake centrally manages database coordination.

## 7. How does Snowflake separate storage and compute?

This is one of the fundamental design principles of Snowflake.

In Snowflake:

- Persistent data exists independently of virtual warehouses.
- A warehouse can be created or deleted without deleting database data.
- Warehouses can be resized without permanently redistributing the entire database.
- Multiple warehouses can access the same database.
- Storage capacity and compute capacity can grow independently.

### 7.1 Storage-intensive scenario

Suppose an organization has the following requirements:

| Parameter                   | Requirement |
| --------------------------- | ----------- |
| Initial data volume         | 100 TB      |
| Data volume after two years | 500 TB      |
| Concurrent users            | 50          |
| Daily query volume          | 10,000      |
| Query workload growth       | Minimal     |

In a tightly coupled warehouse, increasing storage fivefold could require adding nodes, even though compute demand has not increased proportionally.

Persistent storage can grow from 100 TB to 500 TB (fivefold) without automatically requiring the same compute expansion. Retained-byte cost and actual scans/joins/concurrency still need measurement; unchanged query counts do not guarantee unchanged work per query.

[data-warehouse-diagram:sf-intro-separation]

However, if queries begin scanning substantially more data, additional compute capacity or query optimization may still be required.

### 7.2 Compute-intensive scenario

Suppose data volume remains at 100 TB, but the number of concurrent users increases from 50 to 500.

Snowflake can increase compute capacity without creating another physical copy of the 100 TB dataset.

[data-warehouse-diagram:sf-intro-concurrency]

Illustrative before/after: one BI cluster with 50 users versus up to five clusters with 500 users, over the same 100 TB persistent dataset. This is not a 500-user capacity guarantee or a claim that a tenfold user increase needs exactly five clusters. Measure query fan-out, arrival timing, duration, cache reuse, active executions and P95 queue/latency.

### 7.3 What happens when a warehouse is suspended?

Suppose all virtual warehouses are suspended at midnight.

Persistent data remains available in storage. Database objects and metadata continue to exist, but suspended warehouses stop consuming warehouse compute credits and lose their local data caches.

A permitted query can resume the selected warehouse if auto-resume is enabled and other policy permits it. Complete resource release and minimum billing apply; normal suspension can wait for executing work to finish. A positive auto-suspend is an approximate idle policy; zero/NULL disables it. Persistent storage and separate platform service costs can continue.

[data-warehouse-diagram:sf-intro-lifecycle]

This makes Snowflake particularly attractive for intermittent and unpredictable workloads.

### 7.4 Does separation of storage and compute introduce disadvantages?

Yes. Remote object storage generally has higher access latency than local SSD storage.

Snowflake mitigates this through:

- Local warehouse caching
- Persisted query results
- Metadata-based partition pruning
- Column pruning
- Compression
- Parallel data retrieval

A newly resumed warehouse may experience a **cold-cache penalty**, whereas a continuously running warehouse may serve repeated data access more efficiently.

This creates a trade-off between compute savings from suspension and the performance benefits of maintaining a warm cache.

## 8. Scaling up versus scaling out in Snowflake

Snowflake supports two important compute scaling strategies.

### 8.1 Vertical scaling — Scale up

Increase the size of an individual warehouse cluster.

```sql
ALTER WAREHOUSE ETL_WH
SET WAREHOUSE_SIZE = 'X-LARGE';
```

Scale up to provide more resources to demanding queries.

Vertical scaling is useful for large joins, expensive aggregations, complex transformations, bulk data loading, and queries spilling intermediate data to storage.

Doubling capacity does not guarantee twice the performance. For conventional active resizing, additional resources serve queued/new statements once ready, not already executing queries. Query plans, pruning, skew, input-file parallelism and memory determine whether size helps.

### 8.2 Horizontal scaling — Scale out

Increase the number of independent compute clusters within a multi-cluster warehouse.

```sql
CREATE WAREHOUSE BI_WH
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    MIN_CLUSTER_COUNT = 1
    MAX_CLUSTER_COUNT = 5
    SCALING_POLICY = 'STANDARD'
    AUTO_SUSPEND = 300
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

[data-warehouse-diagram:sf-intro-scaling]

Scale up increases the size of each cluster. Scale out keeps the per-cluster size and adds independent clusters for concurrent work. The example allows one to five Medium clusters; its earlier four-cluster visual is illustrative, not a configured limit or fixed assignment. A single conventional query does not normally span all clusters in that logical warehouse.

Scale out to serve more simultaneous queries and reduce queuing.

When concurrent demand increases, Snowflake can start additional clusters. When demand decreases, it can remove excess clusters.

Multi-cluster warehouses require Enterprise Edition or higher. Their primary purpose is improving concurrency rather than accelerating an individual slow query.

### 8.3 Scaling policies

The following policies govern conventional multi-cluster auto-scale mode; fixed Maximized mode runs its configured count while active. Dedicated Interactive Warehouses support Standard only and have different lifecycle rules. Inspect actual settings rather than transferring every conventional recommendation to every warehouse product.

| Policy   | Behavior                                                            | Suitable workload                |
| -------- | ------------------------------------------------------------------- | -------------------------------- |
| STANDARD | Prioritizes responsiveness and reduces query queuing                | Interactive BI dashboards        |
| ECONOMY  | Prioritizes efficient credit consumption and tolerates more queuing | Less latency-sensitive workloads |

### 8.4 Scaling up vs scaling out comparison

| Feature                     | Scale up                     | Scale out                            |
| --------------------------- | ---------------------------- | ------------------------------------ |
| Mechanism                   | Larger warehouse size        | More compute clusters                |
| Primary objective           | Individual query performance | Query concurrency                    |
| CPU per cluster             | Increases                    | Remains unchanged                    |
| Memory per cluster          | Increases                    | Remains unchanged                    |
| Complex joins               | Often beneficial             | Usually limited benefit              |
| Query queuing               | May help indirectly          | Directly addresses queuing           |
| Hundreds of dashboard users | Less suitable alone          | More suitable                        |
| Large batch transformations | Often suitable               | Useful for independent parallel jobs |

**Interview rule:** If one query is slow, investigate optimization and scaling up. If hundreds of individually fast queries are waiting, investigate scaling out.

## 9. How does Snowflake provide workload isolation?

Workload isolation means preventing one workload from consuming the compute resources required by another workload.

Suppose an enterprise has the following workloads:

| Workload      | Characteristics                       |
| ------------- | ------------------------------------- |
| CDC ingestion | Continuous incremental processing     |
| ETL           | Large joins and transformations       |
| BI            | Hundreds of short interactive queries |
| Data science  | Complex exploratory computations      |
| Development   | Unpredictable testing workloads       |

### 9.1 Traditional shared compute environment

All workloads may compete for resources in the same compute cluster.

[data-warehouse-diagram:sf-intro-contention]

Conceptual contention: heavy ETL, BI and data-science requests share one cluster without sufficient workload separation. The pasted 80% value is an illustrative resource-pressure label, not measured CPU utilization or a guaranteed effect.

### 9.2 Snowflake's independent warehouses

In Snowflake, different workloads can run on different virtual warehouses.

[data-warehouse-diagram:sf-intro-isolation]

Example workload contracts: Small INGEST_WH for suitable warehouse-based ingestion, Large ETL_WH for transforms, Medium BI_WH with one to five clusters, X-Large DS_WH for exploration, and X-Small DEV_WH. Sizes are hypothetical; serverless ingestion can use a separate service cost model.

If a data scientist executes an extremely expensive query on `DS_WH`, that query does not directly consume the dedicated CPU and memory of `BI_WH`.

This is stronger compute isolation than relying solely on query queues within a shared compute cluster.

### 9.3 Implementing workload isolation

**Step 1: Create separate warehouses.**

```sql
CREATE WAREHOUSE INGEST_WH
WITH
    WAREHOUSE_SIZE = 'SMALL'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;

CREATE WAREHOUSE ETL_WH
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;

CREATE WAREHOUSE BI_WH
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    MIN_CLUSTER_COUNT = 1
    MAX_CLUSTER_COUNT = 5
    SCALING_POLICY = 'STANDARD'
    AUTO_SUSPEND = 300
    AUTO_RESUME = TRUE;
```

**Step 2: Create dedicated workload roles.**

```sql
CREATE ROLE DATA_ENGINEER_ROLE;

CREATE ROLE BI_ANALYST_ROLE;
```

**Step 3: Grant warehouse access.**

```sql
GRANT USAGE ON WAREHOUSE ETL_WH
TO ROLE DATA_ENGINEER_ROLE;

GRANT USAGE ON WAREHOUSE INGEST_WH
TO ROLE DATA_ENGINEER_ROLE;

GRANT USAGE ON WAREHOUSE BI_WH
TO ROLE BI_ANALYST_ROLE;
```

**Step 4: Grant database object access separately.**

```sql
GRANT USAGE ON DATABASE FINANCE_DB
TO ROLE BI_ANALYST_ROLE;

GRANT USAGE ON SCHEMA FINANCE_DB.CURATED
TO ROLE BI_ANALYST_ROLE;

GRANT SELECT ON ALL TABLES
IN SCHEMA FINANCE_DB.CURATED
TO ROLE BI_ANALYST_ROLE;

GRANT SELECT ON FUTURE TABLES
IN SCHEMA FINANCE_DB.CURATED
TO ROLE BI_ANALYST_ROLE;
```

Warehouse USAGE and database/schema/table privileges are separate. Grant the intended roles to the users/application identities and configure the required source/target privileges for data engineers as well as BI. Review inherited/active secondary roles and PUBLIC grants. USAGE allows workload execution and enabled auto-resume; warehouse MODIFY/OPERATE are different administrative privileges. Defaults route initial sessions but do not restrict other granted warehouses.

[data-warehouse-diagram:sf-intro-rbac]

**Step 5: Configure application connections.**

```python
import snowflake.connector

# Replace with the approved interactive account/user and configured SSO.
with snowflake.connector.connect(
    account="organization-account",
    user="BI_INTERACTIVE_USER",
    authenticator="EXTERNALBROWSER",
    warehouse="BI_WH",
    database="FINANCE_DB",
    schema="CURATED",
    role="BI_ANALYST_ROLE"
) as connection:
    with connection.cursor() as cursor:
        cursor.execute("SELECT CURRENT_WAREHOUSE(), CURRENT_ROLE()")
        print(cursor.fetchone())
```

The repaired example uses an illustrative interactive user with external-browser authentication and displays only current warehouse/role context. Supply actual account/user values and approved SSO configuration; it has not been executed here. Automated service workloads should use a supported noninteractive identity mechanism under account policy, such as workload identity federation, OAuth or key-pair authentication.

### 9.4 Is workload isolation absolute?

No. Snowflake provides independent warehouse compute resources, but warehouses still interact with shared database services and objects.

Potential cross-workload dependencies include:

- Concurrent DML operations modifying the same table.
- Transaction locks and conflicts.
- Shared metadata operations.
- Shared service-level dependencies.
- BI queries depending on the timely completion of ETL pipelines.
- Cache invalidation after underlying data changes.

For example, two warehouses executing conflicting `MERGE` operations against the same table may experience blocking.

Snowflake's normal table transactions use read-committed isolation. A statement sees committed data according to its transaction visibility rules, rather than uncommitted changes made by another workload.

**Compute isolation differs from transaction isolation and data isolation.** Standard-table READ COMMITTED uses statement-level visibility, including applicable own-transaction changes; it is not a frozen snapshot across every statement of a multi-statement transaction. Independent BI compute can still show stale business data if publication is late.

## 10. How is Snowflake different from Redshift's MPP architecture?

This is an important interview question because both Snowflake and Redshift use massively parallel processing.

The difference is not that Snowflake uses distributed computing while Redshift uses MPP. **Both platforms use MPP, but their architectures and resource-management models differ.**

### 10.1 Redshift architecture

A traditional provisioned Redshift cluster consists of a leader node, compute nodes, node slices, and associated storage.

[data-warehouse-diagram:sf-intro-redshift]

Conceptual multi-node provisioned cluster with a leader and compute slices; actual topology depends on node/deployment type. Modern managed storage uses local SSD caching plus a separate durable tier, so this is not the old purely local permanent-data model.

The leader node coordinates distributed execution, while compute-node slices process their assigned portions of the workload.

Redshift distributes table data according to distribution strategies such as:

- EVEN
- KEY
- ALL
- AUTO

For example:

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18, 2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (transaction_date);
```

Matching compatible distribution keys on both joined inputs can reduce redistribution; correct data types, distribution, cardinality and key skew matter. This Redshift example is a candidate physical design, not a universal best key. Snowflake’s clustering key below is not an equivalent distribution-key directive.

Modern Redshift also provides automatic table optimization to select appropriate distribution and sort strategies.

### 10.2 Snowflake's approach

The equivalent native Snowflake table does not require a distribution key.

```sql
CREATE TABLE fact_transactions (
    transaction_id NUMBER,
    customer_id NUMBER,
    transaction_date DATE,
    amount NUMBER(18, 2)
);
```

An optional clustering key may be useful for very large tables with selective access patterns.

```sql
ALTER TABLE fact_transactions
CLUSTER BY (transaction_date);
```

Snowflake automatically handles physical partitioning and schedules distributed execution across available warehouse resources.

However, Snowflake still performs network redistribution for distributed joins and aggregations. It can also experience processing skew.

The absence of a user-defined distribution key does not mean that distributed data movement has been eliminated.

### 10.3 Modern Redshift also separates storage and compute

A common outdated interview answer is:

> Snowflake separates storage and compute, whereas Redshift does not.

This is no longer accurate.

Modern Redshift provides:

| Feature                      | Capability                                                     |
| ---------------------------- | -------------------------------------------------------------- |
| RA3 and RG nodes             | Independent scaling of managed storage and compute             |
| Redshift Managed Storage     | Local caching backed by a separate persistent storage tier     |
| Redshift Serverless          | Automatically managed compute capacity                         |
| Redshift Data Sharing        | Access to shared live data across compute environments         |
| Concurrency Scaling          | Additional compute resources for eligible concurrent workloads |
| Automatic Table Optimization | Automated sort and distribution strategy selection             |

Modern Redshift Data Sharing can expose live data across eligible clusters/workgroups without manual copies, with appropriate read and supported write permissions. Node/service/region eligibility and transaction semantics still need review. RA3/RG managed storage scales separately within applicable quotas and capacity rules; separation does not imply unlimited storage or identical Snowflake behavior. See [Redshift managed storage](https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-clusters.html) and [Data Sharing](https://docs.aws.amazon.com/redshift/latest/dg/datashare-overview.html).

[data-warehouse-diagram:sf-intro-modern]

Snowflake's architectural distinction is that its independently managed virtual warehouse abstraction and shared-data model have been central to its design from the beginning.

### 10.4 Detailed comparison

| Feature                 | Snowflake                                       | Amazon Redshift                                           |
| ----------------------- | ----------------------------------------------- | --------------------------------------------------------- |
| Cloud availability      | AWS, Azure, GCP                                 | AWS                                                       |
| Processing architecture | MPP                                             | MPP                                                       |
| Compute abstraction     | Virtual warehouses                              | Provisioned clusters or serverless workgroups             |
| Persistent storage      | Independently managed cloud storage             | Redshift Managed Storage on modern node types             |
| Physical partitioning   | Automatic micro-partitions                      | Distributed columnar data blocks                          |
| Distribution keys       | Not required for standard tables                | Manual or automatically selected                          |
| Data organization       | Natural clustering and optional clustering keys | Sort keys and automatic optimization                      |
| Query pruning           | Micro-partition metadata                        | Zone maps and other optimizations                         |
| Workload isolation      | Separate virtual warehouses                     | WLM, separate clusters/workgroups and data sharing        |
| Concurrency             | Multi-cluster warehouses                        | Concurrency Scaling and Serverless                        |
| Compute scaling         | Warehouse size and cluster count                | Node capacity or serverless RPUs                          |
| Idle compute management | Warehouse auto-suspend                          | Serverless scaling and supported provisioned pause/resume |
| Caching                 | Warehouse-local and persisted result cache      | Local storage caching and result cache                    |
| Maintenance             | Highly automated                                | Automated maintenance with additional DBA controls        |
| Data sharing            | Secure Data Sharing                             | Redshift Data Sharing                                     |
| Historical recovery     | Time Travel and other recovery mechanisms       | Snapshots and restore capabilities                        |
| Compute billing         | Credits                                         | Node-hours or RPU-based billing                           |
| Infrastructure control  | More abstracted                                 | Greater control in provisioned deployments                |

Neither platform is universally faster or cheaper. Performance depends heavily on workload patterns, data organization, query complexity, concurrency, caching, and pricing agreements.

## 11. Snowflake cost implications

Snowflake separates billing into several categories.

| Cost component      | Description                                               |
| ------------------- | --------------------------------------------------------- |
| Storage             | Persistent data and applicable retained historical data   |
| Warehouse compute   | Running virtual warehouse clusters                        |
| Cloud services      | Billable control-plane usage after applicable adjustments |
| Serverless services | Snowpipe, automatic clustering and other managed features |
| Data transfer       | Applicable cross-region or cross-cloud transfer           |

Conventional compute uses per-second billing with a 60-second activation minimum; added resize resources can have their own minima. Idle running compute consumes credits, while separate warehouse products can use different billing models. Cloud services have their documented daily adjustment, and services such as QAS/serverless features can be metered separately. Inspect actual generation, type and feature settings before estimating a bare CREATE statement’s cost.

[data-warehouse-diagram:sf-intro-costs]

### 11.1 Is a smaller warehouse always cheaper?

Consider three configurations executing the same ETL pipeline.

| Warehouse | Credits/hour | Runtime    | Credits consumed |
| --------- | ------------ | ---------- | ---------------- |
| Medium    | 4            | 60 minutes | 4                |
| Large     | 8            | 25 minutes | 3.33             |
| X-Large   | 16           | 20 minutes | 5.33             |

### Compute credits per ETL execution

[data-warehouse-diagram:sf-intro-work-cost]

Hypothetical Gen1 single-cluster benchmark for equivalent work: Medium 60 minutes at four credits/hour = **four credits**; Large 25 minutes at eight = **3.33**; X-Large 20 minutes at 16 = **5.33**. Excludes startup/idle/transition effects and other services. Control data, result correctness, cache and concurrency before interpreting the comparison.

In this example, Large is the most cost-efficient configuration, even though its hourly rate is twice that of Medium.

X-Large is the fastest, but it costs more per execution.

The correct optimization target is **cost per completed workload while satisfying the required SLA**, not simply the smallest warehouse size.

### 11.2 Illustrative monthly compute estimate

[data-warehouse-diagram:sf-intro-monthly]

Assume one Gen1 Medium cluster active **eight hours/day** for **30 days** at **four credits/hour**. Consumption is **4 × 1 × 8 × 30 = 960 credits**. At a hypothetical **USD 3/credit**, compute cost is **USD 2,880**. The intervals are longer than the conventional activation minimum. This excludes additional idle time, other services, storage, adjustments and data transfer; the price is not a verified contract rate.

## 12. What are the advantages of Snowflake?

### 12.1 Independent scalability

Storage and compute can grow according to their respective requirements, avoiding unnecessary coupling between capacity decisions.

### 12.2 Strong compute workload isolation

Separate warehouses allow ETL, BI, data science, and development workloads to run with independent compute allocations.

This is especially useful when different teams have different SLAs.

### 12.3 Reduced operational overhead

For standard analytical tables, engineers do not normally administer physical worker placement, ordinary distribution keys, Redshift-style VACUUM or B-tree storage structures. Optional optimization services/capabilities and hybrid-table indexes have their own contracts; managed infrastructure does not remove query/data-model maintenance decisions.

However, query optimization, data modeling, clustering decisions and cost governance remain important.

### 12.4 Elastic compute capacity

Warehouses can be resized, suspended, resumed, and configured to scale horizontally according to demand.

### 12.5 Zero-copy cloning

A development database can be created using:

```sql
CREATE DATABASE FINANCE_DEV
CLONE FINANCE_PROD;
```

Initially, the clone references existing underlying data rather than physically copying the entire database.

As data diverges, changed storage can grow independently and shared/retained bytes can remain billed to their storage-owning object. Zero-copy initially avoids duplicating eligible existing table data; it does not promise a permanently zero-cost environment or that every dependent object has identical clone behavior.

[data-warehouse-diagram:sf-intro-clone]

This is useful for testing migrations, validating ETL changes, development environments and reproducing data issues.

### 12.6 Time Travel

Historical data can be queried within the configured retention period.

```sql
SELECT *
FROM transactions
AT (
    OFFSET => -3600
);
```

This queries the table as it existed approximately one hour earlier, assuming the historical version remains available.

An accidentally dropped table can potentially be recovered using:

```sql
UNDROP TABLE transactions;
```

History must remain within the effective retention for the table type/edition/settings. UNDROP also requires the recoverable object, appropriate privileges and resolution of an existing same-name object; it is not general restoration from Fail-safe.

[data-warehouse-diagram:sf-intro-history]

### 12.7 Native semi-structured data support

Snowflake can store JSON and similar semi-structured data using the `VARIANT` type.

```sql
CREATE TABLE raw_events (
    event_data VARIANT
);
```

Query nested fields directly:

```sql
SELECT
    event_data:customer_id::NUMBER,
    event_data:event_type::STRING,
    event_data:amount::NUMBER
FROM raw_events;
```

The direct numeric casts assume valid typed values; malformed input can fail. Tolerant casts need explicit invalid-data quarantine/reconciliation rather than silently replacing bad values. Native VARIANT storage and querying source file formats do not mean standard tables retain original Avro/Parquet files unchanged.

### 12.8 Secure data sharing

Different Snowflake accounts can securely access shared data without conventional file-based export and import workflows in supported configurations.

Consumers generally query permitted shared objects with their own compute. This is not equivalent to creating a separate full copy per ordinary same-region consumer. Cross-region/cloud availability, replication/fulfillment, data movement and feature-specific charges still matter.

[data-warehouse-diagram:sf-intro-sharing]

### 12.9 Multi-cloud availability

Snowflake's availability across AWS, Azure and GCP provides more deployment flexibility than an AWS-only warehouse.

However, an individual Snowflake account is deployed within a specific cloud platform and region. Multi-cloud support does not mean data automatically exists in every cloud.

## 13. What are the limitations of Snowflake?

### 13.1 Uncontrolled compute costs

Snowflake makes provisioning compute easy, which can also make overspending easy.

Common cost problems include:

- Oversized warehouses.
- Idle warehouses without auto-suspend.
- Excessive multi-cluster scaling.
- Inefficient SQL queries.
- Unnecessary full-table refreshes.
- Excessive automatic reclustering.
- Uncontrolled serverless feature consumption.

### 13.2 Limited physical infrastructure control

Snowflake abstracts the underlying hardware and distributed execution infrastructure.

Engineers cannot directly control worker node selection, operating systems, network configuration between internal compute nodes, or data placement on particular workers.

This is convenient for most teams but can be restrictive when workloads require specialized infrastructure tuning.

### 13.3 Cold-cache performance

Suspending a warehouse removes its local cache. Queries after resumption may need to retrieve data again from remote storage.

For latency-sensitive dashboards, aggressively suspending the warehouse after every short idle period can therefore be counterproductive.

### 13.4 Vendor lock-in

Snowflake-specific features such as Streams, Tasks, Cortex, Snowpark and Snowflake-specific SQL extensions can increase migration complexity.

Open table formats such as Apache Iceberg can reduce certain storage portability concerns, but they do not eliminate application or compute-engine lock-in.

### 13.5 Not ideal for every transactional workload

Standard Snowflake tables are designed primarily for analytical workloads rather than high-frequency, low-latency transactional processing.

For example, a system requiring thousands of small account-balance updates per second with consistently millisecond-level responses may be better served by a specialized transactional database.

Snowflake also offers Hybrid Tables for transactional use cases, so it is important to distinguish standard analytical tables from those capabilities rather than claiming Snowflake has no transactional support.

### 13.6 Expensive frequent updates

Because native micro-partitions are immutable, frequent updates across large numbers of partitions can generate substantial rewrite activity and historical storage overhead.

### 13.7 Edition-dependent capabilities

Certain functionality, including multi-cluster warehouses and extended Time Travel retention, requires higher Snowflake editions or depends on configuration.

### 13.8 Shared storage does not eliminate distributed processing problems

Snowflake can still experience:

- Expensive network shuffles
- Data processing skew
- Memory pressure
- Local and remote disk spilling
- Poor micro-partition pruning
- Inefficient join execution
- Transaction contention

The architecture simplifies resource management, but it does not eliminate the need for experienced data engineers.

## 14. Production example: Designing a Snowflake architecture for a financial enterprise

Consider a hypothetical financial services organization with:

| Requirement        | Volume              |
| ------------------ | ------------------- |
| Historical data    | 100 TB              |
| Daily ingestion    | 2 TB                |
| BI users           | 500                 |
| Data pipelines     | 150                 |
| Data scientists    | 20                  |
| Data freshness SLA | 15 minutes          |
| BI response SLA    | p95 below 5 seconds |

### 14.1 Proposed architecture

[data-warehouse-diagram:sf-intro-enterprise]

Independent workloads consume validated shared curated data. Preserve durable raw CDC/replay input, coordinate ordered/idempotent publication and define the actual freshness/quality/governance contract. A 15-minute trigger is not proof of 15-minute end-to-end freshness.

### 14.2 Initial warehouse sizing

| Warehouse | Initial size | Clusters | Auto-suspend |
| --------- | ------------ | -------- | ------------ |
| INGEST_WH | Small        | 1        | 60 sec       |
| ETL_WH    | Large        | 1        | 60 sec       |
| BI_WH     | Medium       | 1–5      | 300 sec      |
| DS_WH     | Large        | 1        | 120 sec      |
| DEV_WH    | X-Small      | 1        | 60 sec       |

These are starting configurations, not guaranteed capacity estimates. Data volume and user count alone are insufficient to accurately size Snowflake warehouses.

I would perform representative query benchmarks and concurrency tests before finalizing them.

### 14.3 Implement cost governance

Snowflake resource monitors can track warehouse credit consumption and trigger notifications or suspension.

```sql
CREATE RESOURCE MONITOR BI_MONITOR
WITH
    CREDIT_QUOTA = 3000
    FREQUENCY = MONTHLY
    START_TIMESTAMP = IMMEDIATELY
TRIGGERS
    ON 75 PERCENT DO NOTIFY
    ON 90 PERCENT DO NOTIFY
    ON 100 PERCENT DO SUSPEND;
```

Associate the resource monitor with the warehouse:

```sql
ALTER WAREHOUSE BI_WH
SET RESOURCE_MONITOR = BI_MONITOR;
```

For business-critical workloads, automatically suspending compute when a budget threshold is reached may violate SLAs. Notification-only thresholds and an escalation mechanism may be more appropriate.

Resource monitors do not cover all serverless/AI spending. Configure recipients and escalation; asynchronous checks and minimum billing can overshoot thresholds, so monitors are not exact instantaneous caps. DO SUSPEND permits executing queries to finish; exhausted monitor policy can prevent new work/auto-resume until restored. Review business recovery and availability before using suspension actions.

[data-warehouse-diagram:sf-intro-governance]

### 14.4 Monitor production workloads

I would use the following Snowflake monitoring views:

| View                       | Purpose                                              |
| -------------------------- | ---------------------------------------------------- |
| QUERY_HISTORY              | Query performance and execution metrics              |
| WAREHOUSE_LOAD_HISTORY     | Running, queued and blocked workloads                |
| WAREHOUSE_METERING_HISTORY | Warehouse credit consumption                         |
| WAREHOUSE_EVENTS_HISTORY   | Warehouse lifecycle events                           |
| STORAGE_USAGE              | Storage consumption                                  |
| ACCESS_HISTORY             | Data access and governance auditing, where available |

For example:

```sql
SELECT
    warehouse_id,
    warehouse_name,
    query_type,
    COUNT(*) AS query_count,
    ROUND(
        AVG(total_elapsed_time) / 1000,
        2
    ) AS avg_latency_sec,
    ROUND(
        APPROX_PERCENTILE(
            total_elapsed_time, 0.95
        ) / 1000,
        2
    ) AS p95_latency_sec,
    ROUND(
        AVG(queued_overload_time) / 1000,
        2
    ) AS avg_queue_sec,
    SUM(bytes_spilled_to_local_storage)
        AS local_spill_bytes,
    SUM(bytes_spilled_to_remote_storage)
        AS remote_spill_bytes
FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
WHERE start_time >= DATEADD(
    'day', -7, CURRENT_TIMESTAMP()
)
AND warehouse_name IS NOT NULL
AND UPPER(execution_status) = 'SUCCESS'
GROUP BY warehouse_id, warehouse_name, query_type
ORDER BY p95_latency_sec DESC;
```

The revised SQL groups by stable warehouse ID/name and query type, and normalizes the status comparison. It reports successful-request latency only; track failures/timeouts and workload/query mix separately. Broad groups of cached requests, DDL and long ETL do not establish the dashboard’s P95 SLA, and a multi-query dashboard’s P95 differs from one statement’s P95. Query History can lag by about 45 minutes; use appropriate current functions/Snowsight/profiles during incidents. Warehouse load is time-based query load, not CPU percent. Compare settled meter windows and separate service costs without double counting.

[data-warehouse-diagram:sf-intro-monitoring]

### 14.5 Performance troubleshooting decisions

| Observation                            | Recommended investigation                             |
| -------------------------------------- | ----------------------------------------------------- |
| High query queue time                  | Multi-cluster scaling or workload isolation           |
| High local or remote spilling          | Query optimization and larger warehouse size          |
| Poor partition pruning                 | Data organization and clustering                      |
| High compute cost with low utilization | Smaller warehouse or shorter auto-suspend             |
| Slow first query after resume          | Cold-cache and provisioning overhead                  |
| Frequent transaction blocking          | Concurrent write design and transaction boundaries    |
| Expensive repeated aggregations        | Pre-aggregation, dynamic tables or materialized views |
| High storage growth                    | Retention settings, clones and update patterns        |
| Increased ETL duration                 | Query Profile, join behavior, scanned bytes and skew  |

## 15. When would you choose Snowflake over Redshift?

I would generally favor Snowflake when:

- Multiple departments require independent compute environments.
- Workloads are highly variable or intermittent.
- Multi-cloud deployment flexibility is important.
- The organization wants to minimize infrastructure administration.
- Secure data sharing is central to the business model.
- Development and testing require frequent zero-copy cloning.
- Multiple teams require independently managed compute budgets.

I would evaluate Redshift more closely when:

- The organization is heavily invested in the AWS ecosystem.
- Existing pipelines use S3, Glue, EMR, DMS and other AWS services.
- Provisioned compute runs at a high and predictable utilization rate.
- Greater control over physical table distribution is beneficial.
- Existing AWS commercial agreements provide favorable economics.
- The organization has significant existing Redshift expertise.

For a large enterprise, I would benchmark both platforms using representative ingestion, transformation, BI, concurrency and recovery workloads before choosing.

Evaluate representative correct ingestion, transforms, BI concurrency and failure recovery on both actual deployments. Measure P95 latency, useful throughput, freshness, cost per successful run, monthly total cost and operational effort under comparable settings/prices. The preference lists are decision criteria, not platform-wide performance claims.

[data-warehouse-diagram:sf-intro-choice]

## 16. Interview-ready answer

**Snowflake is a cloud-native data platform built on a multi-cluster shared-data architecture that separates persistent storage, query processing and cloud services.**

Its storage layer organizes native table data into compressed, columnar micro-partitions. Its compute layer consists of independent MPP virtual warehouses that can be resized, suspended, resumed, or scaled horizontally. Its cloud services layer handles authentication, metadata, query optimization and transaction coordination.

The major advantage is that multiple independent compute warehouses can access the same persistent dataset without maintaining separate physical copies. This enables strong compute workload isolation, independent scaling, flexible resource consumption and reduced infrastructure-management overhead.

Unlike traditional shared-nothing MPP warehouses, Snowflake does not require users to permanently distribute table data across specific compute nodes using distribution keys. However, Snowflake still uses distributed MPP execution and can experience network shuffling, processing skew and memory pressure.

Modern Redshift also supports storage-compute separation through RA3, RG, managed storage and Serverless, along with workload isolation through Data Sharing and Concurrency Scaling. Therefore, the comparison should not be based on the outdated assumption that Redshift tightly couples storage and compute in every deployment.

Snowflake's main advantages are architectural flexibility, independent warehouses, elasticity, automated storage management, Time Travel, zero-copy cloning and data sharing. Its limitations include potential credit overspending, cold-cache overhead, vendor-specific dependencies and limited physical infrastructure control.

**The fundamental architectural difference is that Snowflake makes independently managed compute clusters operating over shared persistent data a first-class abstraction.**

### Official documentation

- [Snowflake architecture and key concepts](https://docs.snowflake.com/en/user-guide/intro-key-concepts)
- [Micro-partitions and data clustering](https://docs.snowflake.com/en/user-guide/tables-clustering-micropartitions)
- [Virtual warehouses](https://docs.snowflake.com/en/user-guide/warehouses-overview)
- [Multi-cluster warehouses](https://docs.snowflake.com/en/user-guide/warehouses-multicluster)
- [Understanding Snowflake compute costs](https://docs.snowflake.com/en/user-guide/cost-understanding-compute)
- [Amazon Redshift system architecture](https://docs.aws.amazon.com/redshift/latest/dg/c_high_level_system_architecture.html)
- [Amazon Redshift Data Sharing](https://docs.aws.amazon.com/redshift/latest/dg/datashare-overview.html)

The examples have not been executed against live Snowflake or Redshift accounts. Sizes, performance and cost scenarios are illustrative.
