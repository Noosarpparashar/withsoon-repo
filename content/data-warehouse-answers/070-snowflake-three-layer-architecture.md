# Can you explain Snowflake's three-layer architecture?

Snowflake separates persistent database storage, query-processing compute and cloud services coordination. Independent warehouses execute workloads against shared authorized data.

## 1. Introduction

Snowflake is a cloud-native analytical data platform that separates **storage, compute, and platform management** into three independently managed architectural layers.

Unlike traditional data warehouses, where storage and computing resources are often tightly coupled, Snowflake allows multiple independent compute clusters to process the same underlying data without maintaining separate physical copies.

Snowflake's architecture combines characteristics of two traditional database architectures:

- **Shared-disk architecture:** Multiple compute clusters access a common persistent storage layer.
- **Shared-nothing architecture:** Each compute cluster uses its own CPU, memory, and local storage to process queries in parallel using Massively Parallel Processing (MPP).

Snowflake refers to this as a **multi-cluster, shared-data architecture**.

## 2. High-level architecture

[data-warehouse-diagram:sf-layer-architecture]

These are logical responsibilities, not three customer-managed servers. Snowflake manages the services; users choose appropriate objects, permissions and workload policies. The examples focus on conventional warehouses and standard native tables. Iceberg, hybrid, Adaptive and dedicated Interactive warehouse/table capabilities have distinct details. Examples are independent scenarios, not one deployment script; repeated CREATE statements assume fresh objects. Provision the named databases, schemas, tables, roles and warehouses and required privileges first.

| Architecture layer | Primary responsibility                                  |
| ------------------ | ------------------------------------------------------- |
| Database storage   | Persistent storage of table data                        |
| Query processing   | Parallel execution of SQL queries                       |
| Cloud services     | Authentication, metadata, optimization and coordination |

The separation of these three layers is the foundation of Snowflake's scalability, workload isolation and consumption-based pricing.

## 3. Database storage layer

The database storage layer is responsible for persistently storing data independently of the compute resources that process it.

When data is ingested into a standard Snowflake table, Snowflake automatically converts it into an optimized, compressed, columnar storage format.

Depending on the cloud platform where the Snowflake account is hosted, the underlying infrastructure uses cloud storage provided by AWS, Azure or Google Cloud.

Customers do not directly manage physical native-table files. Durable storage can persist while warehouses are suspended; this does not mean storage, retained history or all platform services are free.

[data-warehouse-diagram:sf-layer-storage]

### 3.1 Responsibilities of the storage layer

| Responsibility        | Description                                                     |
| --------------------- | --------------------------------------------------------------- |
| Persistent storage    | Stores table data independently of virtual warehouses           |
| Columnar organization | Enables efficient analytical column scans                       |
| Compression           | Reduces physical storage consumption and I/O                    |
| Micro-partitioning    | Divides table data into manageable storage units                |
| Historical data       | Retains eligible historical table versions                      |
| Encryption            | Protects persisted data                                         |
| Shared access         | Makes underlying data accessible to authorized compute clusters |

### 3.2 What are micro-partitions?

Snowflake automatically divides standard table data into storage units called **micro-partitions**.

Each micro-partition has a documented approximate 50–500 MB uncompressed size; compression generally reduces physical bytes. This is not a manually configured partition-size target. Micro-partition metadata, immutable storage references and query execution collaborate to manage visibility and pruning.

Micro-partitions are:

- Automatically created during data ingestion and modification.
- Organized in a columnar format.
- Immutable once written.
- Independently accessible during query execution.
- Associated with metadata that supports efficient data pruning.

Unlike Hive or traditional partitioned tables, users do not need to explicitly create directory-based partitions for standard Snowflake tables.

### 3.3 How columnar storage works

Consider the following table:

```sql
CREATE TABLE SALES (
    SALE_ID       NUMBER,
    CUSTOMER_ID   NUMBER,
    PRODUCT_ID    NUMBER,
    SALE_DATE     DATE,
    REGION        VARCHAR,
    AMOUNT        NUMBER(18,2)
);
```

Suppose this table contains one billion records.

In a traditional row-oriented database, columns belonging to the same row are stored together.

In Snowflake's analytical storage format, column values are organized together within each micro-partition.

### Row-oriented vs columnar storage

[data-warehouse-diagram:sf-layer-columnar]

A row-oriented illustration groups Sale ID, Customer, Product, Date and Amount for each record. A columnar illustration groups each field’s values within a micro-partition. The sample schema includes REGION so the later regional aggregate is valid.

Now consider:

```sql
SELECT SUM(AMOUNT)
FROM SALES
WHERE SALE_DATE = '2026-12-01';
```

Snowflake primarily needs to read two columns:

- `SALE_DATE`
- `AMOUNT`

It does not need to scan `CUSTOMER_ID`, `PRODUCT_ID` or `SALE_ID` to calculate the result.

This is known as **column pruning**.

Benefits include reduced storage I/O, better compression, lower memory consumption and faster analytical queries.

### 3.4 Micro-partition metadata and partition pruning

Snowflake maintains information about micro-partitions, including column value ranges, distinct-value information and other optimization statistics.

Consider the following simplified metadata:

| Micro-partition | Minimum sale date | Maximum sale date |
| --------------- | ----------------- | ----------------- |
| MP1             | 2026-01-01        | 2026-01-31        |
| MP2             | 2026-02-01        | 2026-02-28        |
| MP3             | 2026-03-01        | 2026-03-31        |
| MP4             | 2026-04-01        | 2026-04-30        |
| MP5             | 2026-05-01        | 2026-05-31        |
| MP6             | 2026-06-01        | 2026-06-30        |

Query:

```sql
SELECT SUM(AMOUNT)
FROM SALES
WHERE SALE_DATE >= '2026-03-01'
  AND SALE_DATE < '2026-04-01';
```

Snowflake can determine from metadata that only MP3 potentially contains relevant records.

[data-warehouse-diagram:sf-layer-pruning]

One of six illustrated date ranges is a candidate for March: **five/six = 83.33% pruned**. This is a range-based candidate count, not proof of matching rows or a measured physical-byte reduction.

This is called **micro-partition pruning**.

In production, micro-partitions may have overlapping date ranges. Therefore, a date filter does not necessarily guarantee that only one partition will be scanned.

Good data clustering improves pruning efficiency.

### 3.5 Impact of partition pruning on performance

[data-warehouse-diagram:sf-layer-pruning-cost]

Explicit model: **10,000 equal-sized micro-partitions × 100 MB = 1,000 GB**, using decimal units and uncompressed modeled data. A **2% candidate fraction** leaves **200** partitions / **20 GB** and skips **9,800**. Compression, required-column widths, metadata, cache and actual read behavior are outside this simple model.

Reducing the volume of scanned data generally reduces execution time and compute consumption.

However, a 98% reduction in scanned data does not necessarily mean a 98% reduction in query time or cost because joins, aggregations, compilation and network communication may still be required.

### 3.6 How updates and deletes work

Since micro-partitions are immutable, Snowflake does not directly overwrite individual values inside existing micro-partitions.

Consider:

```sql
UPDATE SALES
SET AMOUNT = 5000
WHERE SALE_ID = 1001;
```

Conceptually, Snowflake identifies the affected data, creates replacement storage containing the modified records and updates its metadata to reference the appropriate version.

This storage model helps enable Time Travel and zero-copy cloning. A replacement box is conceptual, not a promise of one new physical partition per changed row. Old storage can remain for readers, historical protection or clones.

[data-warehouse-diagram:sf-layer-immutable]

**Production consideration:** Frequent small updates distributed across a very large table can create significant storage rewrite overhead. For CDC pipelines, it is often preferable to consolidate incoming changes and execute appropriately sized `MERGE` operations rather than issue millions of individual updates.

## 4. Query processing layer

The query processing layer, also called the compute layer, is responsible for executing queries and performing data transformations.

Snowflake primarily provides user-managed compute through **virtual warehouses**.

A conventional virtual warehouse is a logical compute resource backed by one or more clusters with CPU, memory and local execution/cache resources. Temporary data/spills do not make that warehouse the permanent owner of database tables.

[data-warehouse-diagram:sf-layer-compute]

Importantly, a virtual warehouse is not a database. It does not own the persistent tables it processes.

### 4.1 Responsibilities of the query processing layer

| Operation           | Responsibility                                 |
| ------------------- | ---------------------------------------------- |
| Table scans         | Reads relevant table data                      |
| Filtering           | Evaluates query predicates                     |
| Joins               | Combines records from multiple tables          |
| Aggregations        | Executes SUM, COUNT, AVG and GROUP BY          |
| Sorting             | Executes ORDER BY and related operations       |
| Window functions    | Executes ranking and analytical functions      |
| Data redistribution | Exchanges intermediate records between workers |
| Local caching       | Retains frequently accessed table data         |
| DML operations      | Executes INSERT, UPDATE, DELETE and MERGE      |
| Data loading        | Processes operations such as COPY INTO         |

Snowflake also offers serverless compute services for certain managed features, so not every operation requires a customer-managed virtual warehouse.

### 4.2 How a virtual warehouse executes queries

A virtual warehouse uses MPP to distribute work among compute nodes.

Consider:

```sql
SELECT REGION, SUM(AMOUNT)
FROM SALES
GROUP BY REGION;
```

Assume the table contains 400 million rows.

The following is a simplified representation of parallel execution.

[data-warehouse-diagram:sf-layer-mpp]

Conceptual execution: actual node counts, allocation and exchanges are internal. The stated 400-million-row regional example is independent of the earlier one-billion-row illustration. Regional totals assume compatible monetary units/currencies and the intended fact grain.

Each worker can scan its assigned data and calculate partial aggregates.

For example:

| Worker       | North       | South         |
| ------------ | ----------- | ------------- |
| Worker 1     | 100,000     | 200,000       |
| Worker 2     | 150,000     | 300,000       |
| Worker 3     | 200,000     | 100,000       |
| Worker 4     | 50,000      | 400,000       |
| Final result | **500,000** | **1,000,000** |

Instead of transferring every original row to a single machine, the engine can combine intermediate aggregates, reducing network communication.

### 4.3 Virtual warehouse sizes

Snowflake provides different warehouse sizes to accommodate different computational requirements.

The following illustrates the credit consumption of a conventional Gen1 standard warehouse running with one cluster.

| Gen1 standard size | Credits/hour/cluster |
| --- | --- |
| X-Small | 1 |
| Small | 2 |
| Medium | 4 |
| Large | 8 |
| X-Large | 16 |
| 2X-Large | 32 |
| 3X-Large | 64 |
| 4X-Large | 128 |

These are illustrative fixed Gen1 standard rates, not a claim about default generation, all supported sizes, Snowpark-optimized rates or other product billing.

Increasing the warehouse size generally provides additional computational resources. It can improve large joins, sorting, aggregation and other resource-intensive operations.

However, doubling the warehouse size does not guarantee twice the query performance.

Conventional warehouse compute uses per-second billing with a 60-second activation minimum; additional resources on an upscale have applicable minima too. Dedicated Interactive and Adaptive warehouse billing differs. Inspect the actual generation/type and service configuration before applying this model.

### 4.4 Creating a virtual warehouse

```sql
CREATE WAREHOUSE ETL_WH
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

Explanation:

| Parameter             | Purpose                                            |
| --------------------- | -------------------------------------------------- |
| `WAREHOUSE_SIZE`      | Specifies compute capacity                         |
| `AUTO_SUSPEND`        | Suspends idle compute after the configured period  |
| `AUTO_RESUME`         | Automatically starts compute when required         |
| `INITIALLY_SUSPENDED` | Avoids starting compute immediately after creation |

To execute queries:

```sql
USE WAREHOUSE ETL_WH;

SELECT COUNT(*)
FROM SALES;
```

To resize:

```sql
ALTER WAREHOUSE ETL_WH
SET WAREHOUSE_SIZE = 'X-LARGE';
```

To suspend or resume:

```sql
ALTER WAREHOUSE ETL_WH SUSPEND;

ALTER WAREHOUSE ETL_WH RESUME;
```

Suspending the warehouse does not delete the database or its tables.

This is possible because persistent storage is independent of compute. Normal suspension allows executing work to finish; final release and minimum billing matter. A positive AUTO_SUSPEND is an approximate idle policy, not an exact timer; zero/NULL disables it. Enabled auto-resume needs permitted workload access.

[data-warehouse-diagram:sf-layer-lifecycle]

### 4.5 Scaling up versus scaling out

**Scale up**

Increase resources within a cluster.

Best for complex or resource-intensive queries.

**Scale out**

Increase the number of clusters.

Best for high concurrency and query queuing.

| Scenario                                       | Preferred approach                               |
| ---------------------------------------------- | ------------------------------------------------ |
| A single query takes 30 minutes                | Investigate query plan and scale up if necessary |
| Hundreds of users submit dashboard queries     | Scale out                                        |
| Large joins spill to disk                      | Optimize joins or scale up                       |
| Individual queries are fast but wait in queues | Scale out                                        |
| ETL interferes with reporting                  | Create separate warehouses                       |

Multi-cluster warehouses require Enterprise Edition or higher and mainly improve concurrent query throughput. A single conventional query does not normally span all clusters of a multi-cluster warehouse. Resizing resources benefit queued/new statements once ready, not an already executing query.

[data-warehouse-diagram:sf-layer-scaling]

## 5. Cloud services layer

The cloud services layer acts as the central coordination and control layer of Snowflake.

If the query processing layer is the execution engine, the cloud services layer is the system responsible for deciding what should be executed, whether it is permitted and how it should be coordinated.

Unlike virtual warehouses, its infrastructure is automatically provisioned and managed by Snowflake.

### 5.1 Responsibilities of the cloud services layer

| Component                 | Responsibility                                           |
| ------------------------- | -------------------------------------------------------- |
| Authentication            | Verifies the identity of users and applications          |
| Authorization             | Evaluates roles and privileges                           |
| Metadata management       | Tracks database objects, storage metadata and statistics |
| Query parsing             | Validates SQL syntax and resolves object references      |
| Query optimization        | Determines an efficient execution strategy               |
| Transaction management    | Coordinates consistent reads and committed writes        |
| Infrastructure management | Coordinates warehouse provisioning and lifecycle         |
| Query dispatch            | Routes execution work to compute resources               |
| Result reuse coordination | Determines whether persisted results can be reused       |
| Governance                | Coordinates security and catalog-related capabilities    |

These are logical responsibilities rather than customer-managed software components. Partition-pruning decisions can start during compilation and be refined during execution; the service layer is not a single physical machine through which all data must pass.

[data-warehouse-diagram:sf-layer-services]

### 5.2 Authentication and authorization

Authentication answers:

> Who is submitting this request?

Authorization answers:

> Is this identity permitted to perform this operation?

Snowflake supports authentication mechanisms such as passwords, key-pair authentication, federated authentication and OAuth, depending on configuration.

After authenticating the user, Snowflake evaluates the applicable roles and privileges.

Example:

```sql
CREATE ROLE ANALYST_ROLE;

GRANT USAGE ON WAREHOUSE BI_WH
TO ROLE ANALYST_ROLE;

GRANT USAGE ON DATABASE FINANCE_DB
TO ROLE ANALYST_ROLE;

GRANT USAGE ON SCHEMA FINANCE_DB.CURATED
TO ROLE ANALYST_ROLE;

GRANT SELECT ON TABLE FINANCE_DB.CURATED.SALES
TO ROLE ANALYST_ROLE;
```

When a user executes:

```sql
USE ROLE ANALYST_ROLE;

USE WAREHOUSE BI_WH;

SELECT *
FROM FINANCE_DB.CURATED.SALES;
```

Snowflake validates the user's effective privileges to use the warehouse, database, schema and table.

The cloud services layer handles this authorization process. Compute resources perform the permitted data-access operations.

**Warehouse and data permissions are independent.** Grant ANALYST_ROLE to the intended user/role hierarchy before USE ROLE; inspect active secondary roles, PUBLIC grants and inherited access. USAGE permits workload execution and enabled automatic resume; it is distinct from configuration/operation privileges. Session defaults route connections but do not restrict other granted warehouses.

[data-warehouse-diagram:sf-layer-security]

### 5.3 Metadata management

Metadata is information describing the data and the structures in which it is stored.

Snowflake manages metadata related to databases, schemas, tables, columns, data types, storage locations, micro-partition statistics, table versions, privileges and query history.

For example, you can inspect table definitions using:

```sql
SELECT
    TABLE_NAME,
    COLUMN_NAME,
    DATA_TYPE
FROM FINANCE_DB.INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = 'CURATED'
  AND TABLE_NAME = 'SALES';
```

The metadata system helps Snowflake determine:

- Which physical data belongs to a logical table.
- Which micro-partitions can be excluded.
- Which version of the table is visible to a statement.
- Whether the user has the necessary access.
- Whether an existing query result is eligible for reuse.

Metadata and transactional visibility let independent warehouses interpret the same committed objects. The Information Schema query exposes permitted logical columns; it is not a dump of every proprietary physical file statistic.

[data-warehouse-diagram:sf-layer-metadata]

### 5.4 Query parsing and optimization

Consider:

```sql
SELECT
    C.CUSTOMER_ID,
    C.CUSTOMER_NAME,
    SUM(S.AMOUNT) AS TOTAL_SALES
FROM SALES S
JOIN CUSTOMERS C
    ON S.CUSTOMER_ID = C.CUSTOMER_ID
WHERE S.SALE_DATE >= '2026-01-01'
  AND C.COUNTRY = 'INDIA'
GROUP BY C.CUSTOMER_ID, C.CUSTOMER_NAME;
```

The cloud services layer performs logical and cost-based optimization activities.

These can include predicate pushdown, column pruning, join ordering, partition pruning, choosing join strategies and eliminating unnecessary operations.

### Conceptual query optimization

[data-warehouse-diagram:sf-layer-optimization]

Illustrative optimization, not a captured physical plan. The executable query and EXPLAIN below use the same India/date filters and group by stable CUSTOMER_ID plus name so different customers with the same name are not merged. The example assumes one applicable customer row per join key; duplicate keys multiply facts.

You can inspect the logical execution plan using:

```sql
EXPLAIN USING TEXT
SELECT
    C.CUSTOMER_ID,
    C.CUSTOMER_NAME,
    SUM(S.AMOUNT) AS TOTAL_SALES
FROM SALES S
JOIN CUSTOMERS C
    ON S.CUSTOMER_ID = C.CUSTOMER_ID
WHERE S.SALE_DATE >= '2026-01-01'
  AND C.COUNTRY = 'INDIA'
GROUP BY C.CUSTOMER_ID, C.CUSTOMER_NAME;
```

EXPLAIN compiles without running the underlying SELECT. A selected warehouse’s size influences planning; without a current warehouse, Snowflake uses the documented X-Small assumption. Cloud-services compilation still consumes resources, and estimates are not final runtime scan statistics. See [EXPLAIN behavior](https://docs.snowflake.com/en/sql-reference/sql/explain).

### 5.5 Transaction management

Suppose an ETL application executes:

```sql
BEGIN;

UPDATE ACCOUNTS
SET BALANCE = BALANCE - 1000
WHERE ACCOUNT_ID = 101;

UPDATE ACCOUNTS
SET BALANCE = BALANCE + 1000
WHERE ACCOUNT_ID = 102;

COMMIT;
```

The compute layer executes the required changes, while transaction coordination ensures that the transaction becomes visible appropriately.

Other sessions should not observe an uncommitted intermediate transfer. This is an **atomicity illustration**, not a complete payment implementation: validate unique/non-null account IDs, affected-row counts, compatible currencies, balance rules and concurrent updates; roll back errors. Prevent replay with a stable transfer ID and deduplication committed with both effects. COMMIT alone does not prevent executing the same transfer twice.

[data-warehouse-diagram:sf-layer-transactions]

Snowflake uses `READ COMMITTED` isolation for standard table transactions. A statement generally sees committed data available when that statement begins, along with its own transaction's applicable changes.

This is particularly important when ETL pipelines and reporting workloads operate concurrently.

## 6. Which layer handles authentication, metadata and query optimization?

All three are primarily responsibilities of the **cloud services layer**.

This distinction is frequently asked in Snowflake interviews.

| Operation                             | Primary layer                       |
| ------------------------------------- | ----------------------------------- |
| User login                            | Cloud services                      |
| Role validation                       | Cloud services                      |
| Table metadata management             | Cloud services                      |
| SQL parsing                           | Cloud services                      |
| Execution plan generation             | Cloud services                      |
| Partition-pruning decisions           | Cloud services and query processing |
| Physical data scanning                | Query processing                    |
| Join execution                        | Query processing                    |
| Aggregation execution                 | Query processing                    |
| Warehouse-local caching               | Query processing                    |
| Persistent table data                 | Database storage                    |
| Physical micro-partition organization | Database storage                    |
| Transaction coordination              | Cloud services                      |

The layers collaborate: planning, execution and storage metadata are not independent correctness silos.

[data-warehouse-diagram:sf-layer-responsibilities]

## 7. What happens internally when a SQL query is submitted?

Consider a financial reporting application submitting the following query:

```sql
SELECT
    CUSTOMER_ID,
    SUM(TRANSACTION_AMOUNT) AS TOTAL_AMOUNT
FROM FINANCE_DB.CURATED.TRANSACTIONS
WHERE TRANSACTION_DATE >= '2026-12-01'
GROUP BY CUSTOMER_ID
ORDER BY TOTAL_AMOUNT DESC, CUSTOMER_ID
LIMIT 100;
```

### 7.1 End-to-end query execution lifecycle

[data-warehouse-diagram:sf-layer-query-flow]

Conceptual path: client request → effective access/context validation → parsing/object/visibility lookup → eligible result reuse or planning → compute admission/provisioning → parallel retrieval/execution → result persistence/delivery. Result reuse can avoid ordinary warehouse execution; this is not a specification of every internal scheduling step.

This sequence is a conceptual execution model. Snowflake does not expose every proprietary internal scheduling and optimization step.

### Step 1: SQL submission

The application sends the query to Snowflake through a supported interface.

The session contains contextual information such as:

```sql
USE ROLE ANALYST_ROLE;

USE DATABASE FINANCE_DB;

USE SCHEMA CURATED;

USE WAREHOUSE BI_WH;
```

This establishes context, not extra privileges. USE ROLE/WAREHOUSE must be permitted, and unqualified SALES/CUSTOMERS/ACCOUNTS examples resolve in their stated scenario’s current database/schema. Governance policies can affect both eligible visibility and query behavior.

### Step 2: Security validation

The cloud services layer determines whether the user has the required permissions.

It also coordinates applicable governance policies, such as row-access policies and dynamic data masking.

Unauthorized queries are rejected.

### Step 3: SQL parsing and object resolution

Snowflake validates SQL syntax, identifies referenced objects, verifies column references and constructs a logical representation of the query.

For example, if `TRANSACTION_AMOUNT` does not exist, the query fails during compilation instead of proceeding to a full data scan.

### Step 4: Persisted result reuse

Snowflake determines whether a previously computed result can satisfy the query.

If an eligible persisted result exists, Snowflake may return it without executing the query on a virtual warehouse.

Eligibility depends on factors such as the query text, underlying data changes, relevant configuration, deterministic behavior and required permissions.

If the result cannot be reused, Snowflake proceeds with normal execution.

### Step 5: Metadata evaluation and optimization

Assume the transaction table contains:

| Metric                    | Value   |
| ------------------------- | ------- |
| Total table size          | 10 TB   |
| Total micro-partitions    | 100,000 |
| Relevant micro-partitions | 2,000   |
| Partitions eliminated     | 98,000  |
| Pruning percentage        | 98%     |

The ten-TB, 100,000-partition figures are illustrative and independent of the earlier pruning-size model. **2,000/100,000 = 2% candidates**, leaving **98,000 / 98% pruned**. Logical row selectivity, candidate count and physical bytes are different quantities.

[data-warehouse-diagram:sf-layer-selection]

The optimizer uses available metadata to eliminate unnecessary partitions and determine which columns and operations are required.

Instead of scanning the entire transaction history, Snowflake can restrict processing to relevant data.

### Step 6: Warehouse provisioning and scheduling

Snowflake identifies the selected warehouse.

If it is suspended and `AUTO_RESUME` is enabled, Snowflake starts it.

If the warehouse is already running but overloaded, the query may wait for compute capacity.

Elapsed time can include compilation, provisioning, overload and transaction waits as well as execution. These need different remedies; a larger warehouse cannot release a conflicting transaction lock.

[data-warehouse-diagram:sf-layer-admission]

### Step 7: Physical data retrieval

Compute workers obtain the required data from either warehouse-local cache or persistent cloud storage.

For frequently accessed data, local caching can reduce remote storage reads.

For newly started warehouses or previously unread data, the workers may need to retrieve more data from remote storage.

### Step 8: Distributed execution

The compute workers process assigned data and calculate partial aggregates.

An exchange operation may redistribute intermediate records by `CUSTOMER_ID`, allowing records belonging to the same customer to be combined.

The engine completes aggregation, sorting and top-100 selection. The example adds CUSTOMER_ID as a tie-breaker for deterministic ordering of equal totals; monetary inputs need a consistent currency/unit and a defined reporting cutoff if a closed period is intended. LIMIT does not by itself guarantee only 100 rows of input work.

For large intermediate results, insufficient memory can lead to spilling to local disk or remote storage.

### Step 9: Result persistence and delivery

Snowflake makes the completed query result available to the client.

Eligible result reuse can reset its 24-hour retention interval, up to **31 days from the original execution**. This differs from RESULT_SCAN’s access/lifetime rules. Permissions, unchanged inputs/micro-partitions, relevant settings and eligible expressions still matter, and meeting listed conditions does not guarantee reuse. See [persisted results](https://docs.snowflake.com/en/user-guide/querying-persisted-results).

The application receives the result and displays it in the report or dashboard.

## 8. How do multiple virtual warehouses access the same underlying data?

This is one of the most important architectural advantages of Snowflake.

Suppose an organization maintains a 10 TB financial data warehouse.

It supports four different workloads:

| Workload                         | Virtual warehouse |
| -------------------------------- | ----------------- |
| CDC ingestion and transformation | ETL_WH            |
| Executive dashboards             | BI_WH             |
| Data science                     | ML_WH             |
| Financial audits                 | AUDIT_WH          |

All four warehouses access the same logical database tables.

[data-warehouse-diagram:sf-layer-shared]

Four independently configured compute environments can access the shared logical dataset without four persistent database copies. Local caches and temporary execution state can still consume additional resources.

### 8.1 How shared access works internally

Each warehouse obtains the relevant table metadata and visibility information through Snowflake's managed services.

The warehouse then accesses the required underlying data using its compute resources.

The warehouses do not need to:

- Copy the entire database into their own persistent storage.
- Synchronize separate database replicas for ordinary intra-account access.
- Wait for another warehouse to release its CPU or memory.
- Use matching warehouse sizes.
- Remain active when they are not processing workloads.

Each warehouse maintains its own local data cache while accessing the common persistent storage.

### 8.2 Implementation example

Create independent warehouses:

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
    AUTO_SUSPEND = 600
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

```sql
CREATE WAREHOUSE AUDIT_WH
WITH
    WAREHOUSE_SIZE = 'SMALL'
    AUTO_SUSPEND = 120
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

Execute an ETL operation:

```sql
USE WAREHOUSE ETL_WH;

MERGE INTO FINANCE_DB.CURATED.TRANSACTIONS T
USING FINANCE_DB.STAGING.TRANSACTIONS S
ON T.TRANSACTION_ID = S.TRANSACTION_ID

WHEN MATCHED THEN
    UPDATE SET
        T.TRANSACTION_AMOUNT = S.TRANSACTION_AMOUNT

WHEN NOT MATCHED THEN
    INSERT (
        TRANSACTION_ID,
        TRANSACTION_AMOUNT
    )
    VALUES (
        S.TRANSACTION_ID,
        S.TRANSACTION_AMOUNT
    );
```

At the same time, a dashboard executes:

```sql
USE WAREHOUSE BI_WH;

SELECT SUM(TRANSACTION_AMOUNT)
FROM FINANCE_DB.CURATED.TRANSACTIONS;
```

An auditor independently executes:

```sql
USE WAREHOUSE AUDIT_WH;

SELECT *
FROM FINANCE_DB.CURATED.TRANSACTIONS
WHERE TRANSACTION_AMOUNT > 1000000;
```

All three workloads use the same underlying table but different compute resources.

The MERGE is a reduced amount-only illustration. The target here also needs customer/date fields for the earlier reporting query: supply those via the real staging mapping/default contract before publishing inserts. Require one target row and one applicable staged change per transaction key. Full CDC needs operation/delete semantics, reliable source versions, null/conflict validation, batch boundaries and replay-safe output/progress; the shown MERGE does not implement those safeguards. Do not silently apply an older event after rejecting an invalid newest one.

### 8.3 How consistency is maintained during concurrent access

Consider the following scenario.

The dashboard query that began before the ETL commit can continue reading its consistent statement-level view of the data.

A subsequent query beginning after the commit can see the newly committed data.

This statement-level READ COMMITTED visibility does not require a full replication process between warehouses. It is not one fixed snapshot for every statement in a multi-statement transaction.

[data-warehouse-diagram:sf-layer-visibility]

### 8.4 Does workload isolation eliminate all contention?

No. Separate warehouses provide **compute isolation**, not absolute isolation from every shared platform resource.

Potential shared dependencies still include transaction locks, metadata operations, storage access, cloud services infrastructure and account-level limits.

For example, two independent ETL warehouses attempting conflicting modifications to the same data may encounter transaction blocking or contention.

Independent warehouses reduce direct compute contention. Coordinate conflicting writes, upstream publication/freshness and account-wide policies separately; independent compute is not absolute infrastructure or transaction isolation.

[data-warehouse-diagram:sf-layer-isolation]

## 9. How caching fits into the three-layer architecture

Snowflake caching is particularly important because the compute and storage layers are separated.

Three commonly discussed caching mechanisms are:

| Cache                  | Managed by                 | Purpose                                      |
| ---------------------- | -------------------------- | -------------------------------------------- |
| Metadata caching       | Cloud services             | Accelerates metadata access and optimization |
| Persisted result cache | Snowflake-managed services | Reuses eligible completed query results      |
| Warehouse-local cache  | Compute layer              | Avoids repeated remote reads of table data   |

### 9.1 Persisted result cache

Consider:

```sql
USE WAREHOUSE BI_WH;

SELECT SUM(AMOUNT)
FROM SALES;
```

The first execution takes 20 seconds.

Now execute the same SQL again:

```sql
SELECT SUM(AMOUNT)
FROM SALES;
```

If the previous result is eligible for reuse, Snowflake can return that result without repeating table scans and aggregations.

This result reuse is independent of one warehouse’s local cache. The stated first-execution 20 seconds is hypothetical, not a measured guarantee or proof that a later fast request is a result-cache hit.

[data-warehouse-diagram:sf-layer-results]

### 9.2 Warehouse-local cache

Suppose a warehouse executes:

```sql
SELECT SUM(AMOUNT)
FROM SALES
WHERE SALE_DATE = '2026-12-01';
```

Then it executes:

```sql
SELECT AVG(AMOUNT)
FROM SALES
WHERE SALE_DATE = '2026-12-01';
```

The second query is different, so it cannot simply reuse the first query's final result.

However, it may reuse previously cached table data.

The AVG query may reuse overlapping cached date/amount input at the same available compute cluster; it does not reuse SUM’s completed scalar as the AVG answer. Different clusters/warehouses can have different local cache warmth.

[data-warehouse-diagram:sf-layer-local-cache]

### 9.3 What happens when a warehouse is suspended?

When a warehouse is suspended, its local data cache is lost.

Persistent table data and otherwise eligible persisted query results are not deleted merely because that warehouse is suspended.

| Resource                          | After warehouse suspension            |
| --------------------------------- | ------------------------------------- |
| CPU and memory                    | Released                              |
| Warehouse-local cache             | Lost                                  |
| Persistent database tables        | Retained                              |
| Database metadata                 | Retained                              |
| Eligible persisted query results  | Retained under result-retention rules |
| Running warehouse compute charges | Stop after applicable resources are released; minimum billing still applies |

Balance local-cache reuse and startup latency against measured idle cost. Suspension does not delete persisted table data/metadata or independently retained eligible results.

[data-warehouse-diagram:sf-layer-cache-lifecycle]

## 10. Cost implications of the three-layer architecture

Snowflake separates the major costs associated with persistent storage and computational resources.

| Cost component            | Basis                                                                    |
| ------------------------- | ------------------------------------------------------------------------ |
| Database storage          | Stored data volume and retention                                         |
| Virtual warehouse compute | Warehouse size, running duration and active clusters                     |
| Cloud services compute    | Consumption of managed service resources, subject to billing adjustments |
| Serverless compute        | Consumption by applicable managed features                               |
| Data transfer             | Applicable transfer volume and destination                               |

This means storing 100 TB of data does not require maintaining a large, continuously running warehouse.

Compute can scale without duplicating the persistent database, although spills, new output, history and service consumption can still create costs. Cloud-services billing uses the documented daily UTC adjustment relative to warehouse compute; serverless usage does not increase that adjustment basis. Compare final billed scope rather than simply summing every raw meter. See [compute cost scopes](https://docs.snowflake.com/en/user-guide/cost-understanding-compute).

[data-warehouse-diagram:sf-layer-cost-scopes]

### 10.1 Why a larger warehouse can sometimes be cheaper

Consider the following hypothetical execution times for conventional Gen1 warehouse sizes.

### Warehouse size vs execution cost

[data-warehouse-diagram:sf-layer-work-cost]

| Gen1 size | Execution time | Execution-only credits |
| --- | --- | --- |
| Medium | 60 minutes | 4.00 |
| Large | 25 minutes | 3.33 |
| X-Large | 10 minutes | 2.67 |
| 2X-Large | 8 minutes | 4.27 |

Hypothetical equivalent work, single cluster, stated Gen1 rates. Excludes idle/provisioning/transition effects and separately metered services; stable data, cache state, generation, concurrency and correct outputs are required for comparison.

In this hypothetical example, X-Large delivers the lowest compute consumption because the improvement in execution time outweighs the increase in hourly credit consumption.

However, moving to 2X-Large increases costs because the additional resources produce only a modest performance improvement.

### 10.2 Illustrative fixed-size compute cost estimate

[data-warehouse-diagram:sf-layer-monthly-cost]

Explicit replacement for the pasted calculator’s missing controls: assume **one Gen1 Large cluster**, **15 active minutes/run**, **50 separate runs/month**, and **USD 3/credit**. Each activation exceeds the 60-second minimum. **8 × 15/60 × 50 = 100 compute credits/month**, or **USD 300**. This is a chosen worked scenario, not recovered hidden control values or a price quote. Idle time and separate cost categories are excluded.

The production objective should be to minimize **cost per successfully completed workload while satisfying its SLA**, rather than always choosing the smallest warehouse.

## 11. Production monitoring across all three layers

When troubleshooting Snowflake, identify which architectural layer is responsible for the bottleneck before modifying compute capacity.

### 11.1 Monitoring query history

```sql
SELECT
    QUERY_ID,
    WAREHOUSE_ID,
    WAREHOUSE_NAME,
    CLUSTER_NUMBER,
    QUERY_TYPE,
    EXECUTION_STATUS,
    WAREHOUSE_SIZE,
    TOTAL_ELAPSED_TIME / 1000.0
        AS TOTAL_SECONDS,

    COMPILATION_TIME / 1000.0
        AS COMPILATION_SECONDS,

    EXECUTION_TIME / 1000.0
        AS EXECUTION_SECONDS,

    QUEUED_PROVISIONING_TIME / 1000.0
        AS PROVISIONING_SECONDS,

    QUEUED_OVERLOAD_TIME / 1000.0
        AS QUEUED_SECONDS,

    QUEUED_REPAIR_TIME / 1000.0
        AS REPAIR_SECONDS,

    TRANSACTION_BLOCKED_TIME / 1000.0
        AS BLOCKED_SECONDS,

    BYTES_SCANNED,
    PARTITIONS_SCANNED,
    PARTITIONS_TOTAL,
    PERCENTAGE_SCANNED_FROM_CACHE * 100
        AS LOCAL_SCAN_CACHE_PERCENTAGE,

    BYTES_SPILLED_TO_LOCAL_STORAGE,
    BYTES_SPILLED_TO_REMOTE_STORAGE

FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY

WHERE START_TIME >= DATEADD(
    HOUR, -24, CURRENT_TIMESTAMP()
)

ORDER BY TOTAL_ELAPSED_TIME DESC
LIMIT 100;
```

The expanded query records stable warehouse identity, cluster, status/type and repair waiting. Its local scan-cache percentage is **the reported fraction of scanned input served from warehouse cache**, not a final-result hit rate or percent of all submitted queries. NULL is unknown, not zero. The slowest-100 sample is incident triage, not an unbiased latency distribution. Track failures and workload-specific tails separately.

[data-warehouse-diagram:sf-layer-observability]

### 11.2 Identifying the responsible layer

| Symptom                      | Likely area                                | Possible action                                  |
| ---------------------------- | ------------------------------------------ | ------------------------------------------------ |
| High compilation time        | Cloud services or SQL complexity           | Simplify query and inspect compilation           |
| High provisioning time       | Warehouse lifecycle                        | Review suspend and resume strategy               |
| High overload queue time     | Compute                                    | Scale out or isolate workloads                   |
| Excessive partitions scanned | Storage organization or query predicates   | Improve pruning and clustering                   |
| High local disk spilling     | Compute memory                             | Optimize SQL or resize warehouse                 |
| High remote spilling         | Compute memory or intermediate data volume | Reduce intermediate results and evaluate scaling |
| Low cache utilization        | Compute cache                              | Review workload routing and suspension frequency |
| High transaction blocking    | Transaction coordination                   | Redesign concurrent writes                       |
| Rapid storage growth         | Storage                                    | Review retention, clones and data lifecycle      |

A small amount of remote spill reported for a query is not always evidence of a memory problem, especially when Query Acceleration Service is enabled. Investigate the magnitude and associated execution impact.

### 11.3 Monitoring pruning efficiency

```sql
SELECT
    QUERY_ID,
    QUERY_TEXT,
    WAREHOUSE_ID,
    WAREHOUSE_NAME,
    QUERY_TYPE,
    PARTITIONS_SCANNED,
    PARTITIONS_TOTAL,

    ROUND(
        100.0 * (
            1 - PARTITIONS_SCANNED /
                NULLIF(PARTITIONS_TOTAL, 0)
        ),
        2
    ) AS PRUNING_PERCENTAGE

FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY

WHERE START_TIME >= DATEADD(
    DAY, -1, CURRENT_TIMESTAMP()
)
AND PARTITIONS_TOTAL > 0
AND UPPER(EXECUTION_STATUS) = 'SUCCESS'

ORDER BY PRUNING_PERCENTAGE ASC
LIMIT 100;
```

A consistently low pruning percentage for highly selective queries may indicate inefficient clustering or predicates that prevent effective pruning.

Low pruning can be correct for intentionally broad queries. The query below selects successful positive-partition-total requests; this sample does not describe failed queries or prove one table caused a multi-table total. Use actual table/scan operators and comparable workload identities to diagnose selective-query scanning.

### 11.4 Monitoring warehouse credit consumption

```sql
SELECT
    WAREHOUSE_ID,
    WAREHOUSE_NAME,
    SUM(CREDITS_USED_COMPUTE)
        AS COMPUTE_CREDITS,
    SUM(CREDITS_USED_CLOUD_SERVICES)
        AS CLOUD_SERVICES_CREDITS,
    SUM(CREDITS_USED)
        AS TOTAL_METERED_CREDITS

FROM SNOWFLAKE.ACCOUNT_USAGE.WAREHOUSE_METERING_HISTORY

WHERE START_TIME >= DATEADD(
    DAY, -30, CURRENT_TIMESTAMP()
)

GROUP BY WAREHOUSE_ID, WAREHOUSE_NAME
ORDER BY TOTAL_METERED_CREDITS DESC;
```

This helps identify expensive workloads and warehouses that require further investigation. Metered cloud services usage is not necessarily identical to final billable usage after adjustments.

Group metering by stable WAREHOUSE_ID/name and compare aligned settled windows. Query History can lag by about 45 minutes; compute metering by three hours and cloud services by six. Cloud-services daily adjustments, separately metered QAS and other services affect final billing; avoid double counting. Use Snowsight/profiles or suitable Information Schema functions for recent incidents.

[data-warehouse-diagram:sf-layer-monitoring]

## 12. Real-world enterprise architecture example

Suppose a financial services organization has the following requirements:

| Requirement         | Scale     |
| ------------------- | --------- |
| Historical data     | 100 TB    |
| Daily ingestion     | 2 TB      |
| Dashboard users     | 500       |
| Data engineers      | 30        |
| CDC refresh SLA     | 5 minutes |
| Financial reporting | Daily     |
| Historical auditing | On demand |

[data-warehouse-diagram:sf-layer-enterprise]

A possible architecture separates durable CDC capture/landing, validated transformations, curated shared data, BI/risk/audit compute and cross-cutting access/quality/recovery monitoring. A five-minute freshness objective requires end-to-end lag measurements; a five-minute trigger alone does not establish it.

### 12.1 Workload configuration

| Warehouse | Initial size | Scaling strategy               | Auto-suspend |
| --------- | ------------ | ------------------------------ | ------------ |
| ETL_WH    | Large        | Scale up after benchmarking    | 60 seconds   |
| BI_WH     | Medium       | Multi-cluster, 1–5 clusters    | 600 seconds  |
| RISK_WH   | Large        | Scale up for complex analytics | 120 seconds  |
| AUDIT_WH  | Small        | On-demand compute              | 60 seconds   |
| DEV_WH    | X-Small      | Resize when necessary          | 60 seconds   |

These are illustrative starting configurations, not validated capacity recommendations for the specified workload.

For example, a multi-cluster BI warehouse could be configured as follows:

```sql
CREATE WAREHOUSE BI_WH
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    MIN_CLUSTER_COUNT = 1
    MAX_CLUSTER_COUNT = 5
    SCALING_POLICY = 'STANDARD'
    AUTO_SUSPEND = 600
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

BI can scale its compute independently of ETL/risk processing. The active minimum is one unless explicitly changed; when fully suspended no clusters remain active. Actual capacity depends on query arrival/fan-out, execution demand, peak bursts and tested queue/latency SLAs, not merely 500 users. Current QAS/default generation settings can affect separate costs, so inspect actual warehouse properties rather than treating the bare CREATE as a fixed-price specification.

### 12.2 Production design considerations

| Consideration         | Recommended approach                                             |
| --------------------- | ---------------------------------------------------------------- |
| CDC processing        | Consolidate changes and use appropriately sized MERGE operations |
| ETL isolation         | Use dedicated transformation warehouses                          |
| Dashboard concurrency | Consider multi-cluster warehouses                                |
| Data security         | Implement RBAC, masking and row-access policies                  |
| Financial consistency | Use transaction boundaries and coordinated publishing            |
| Cost management       | Configure auto-suspend, resource monitors and budgets            |
| Storage performance   | Evaluate clustering for large, selectively queried tables        |
| Observability         | Monitor query history, warehouse load and credit consumption     |
| Disaster recovery     | Configure appropriate replication, failover and retention        |
| Capacity planning     | Benchmark realistic data volumes and peak concurrency            |

## 13. Comparison with traditional data warehouses

| Feature                       | Traditional tightly coupled MPP warehouse | Snowflake                                 |
| ----------------------------- | ----------------------------------------- | ----------------------------------------- |
| Storage and compute           | Often tightly coupled                     | Independently managed                     |
| Data distribution             | May require explicit distribution keys    | Automatically managed for standard tables |
| Partition management          | Often manually configured                 | Automatic micro-partitioning              |
| Scaling compute               | May require resizing or redistribution    | Independent warehouse scaling             |
| Workload isolation            | Shared resources or separate clusters     | Independent virtual warehouses            |
| Idle compute                  | May continue running                      | Warehouses can suspend                    |
| Persistent data               | Often associated with compute nodes       | Shared cloud storage                      |
| Metadata management           | Database-managed catalog                  | Managed cloud services layer              |
| Infrastructure administration | More customer responsibility              | Largely Snowflake-managed                 |

Modern cloud warehouses such as Redshift RA3 and Redshift Serverless also separate storage and compute to varying degrees. Therefore, this comparison applies primarily to traditional tightly coupled warehouse designs rather than every competing modern platform.

## 14. Advantages and limitations of Snowflake's architecture

### Advantages

| Advantage                    | Business impact                                          |
| ---------------------------- | -------------------------------------------------------- |
| Independent compute scaling  | Scale processing without increasing storage              |
| Shared persistent storage    | Avoid unnecessary database duplication                   |
| Workload isolation           | Prevent ETL from directly consuming BI compute resources |
| Automatic storage management | Reduce administrative overhead                           |
| Elastic compute              | Handle temporary workload spikes                         |
| Independent suspension       | Reduce idle warehouse costs                              |
| Centralized metadata         | Consistent management of shared database objects         |
| Managed infrastructure       | Reduce operational responsibilities                      |

### Limitations and trade-offs

| Limitation                     | Production impact                                          |
| ------------------------------ | ---------------------------------------------------------- |
| Remote storage latency         | Cold queries may require additional I/O                    |
| Cache fragmentation            | Separate warehouses maintain separate local caches         |
| Warehouse startup latency      | Suspended warehouses may introduce initial delays          |
| Uncontrolled compute usage     | Excessive warehouse creation or scaling can increase costs |
| Shared transaction contention  | Conflicting writes may still block                         |
| Cloud services overhead        | Metadata-intensive workloads can consume service resources |
| Limited infrastructure control | Engineers cannot directly tune individual worker nodes     |
| Vendor-specific architecture   | Migration to another platform can require redesign         |

The three-layer architecture reduces infrastructure complexity, but it does not eliminate the need for data modeling, query optimization, capacity planning or cost governance.

## 15. Common interview follow-up questions

| Question                                                                 | Answer                                                               |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Can Snowflake store data without a running warehouse?                    | Yes. Persistent storage is independent of warehouse compute.         |
| Can a warehouse exist without a database?                                | Yes. Warehouses and databases are independent objects.               |
| Can two warehouses query the same table?                                 | Yes, subject to appropriate access privileges.                       |
| Does resizing a warehouse require copying the entire database?           | No. Persistent data is separate from compute.                        |
| Does suspending a warehouse delete data?                                 | No. It releases compute and its local cache.                         |
| Which layer optimizes SQL queries?                                       | Cloud services.                                                      |
| Which layer executes joins?                                              | Query processing.                                                    |
| Which layer maintains persistent micro-partitions?                       | Database storage.                                                    |
| Can queries execute without a running warehouse?                         | Certain metadata operations and eligible cached-result requests can. |
| Does every warehouse have a separate local cache?                        | Yes, local data caching belongs to its compute resources.            |
| Can multiple warehouses modify the same table?                           | Yes, subject to transaction consistency and concurrency controls.    |
| Does increasing cluster count make a single query proportionally faster? | Generally no. Multi-cluster scaling primarily improves concurrency.  |
| Is Snowflake completely shared-nothing?                                  | No. It combines shared persistent data with independent MPP compute. |

## 16. Interview-ready answer

> Snowflake uses a three-layer, multi-cluster shared-data architecture consisting of database storage, query processing and cloud services.
>
> The database storage layer persistently stores data in an optimized, compressed, columnar format organized into immutable micro-partitions. Snowflake automatically manages the underlying storage organization and associated statistics.
>
> The query processing layer consists primarily of virtual warehouses, which provide independent MPP compute resources for executing scans, joins, aggregations and transformations. Each warehouse can be independently resized, suspended or resumed.
>
> The cloud services layer coordinates authentication, authorization, metadata management, query parsing, query optimization, transaction management and query dispatch.
>
> When a SQL query is submitted, Snowflake validates access, resolves database objects, checks whether an existing result can be reused and determines an optimized execution strategy. If execution is necessary, the selected warehouse retrieves the required data from local cache or shared persistent storage and processes it in parallel.
>
> Multiple virtual warehouses can access the same underlying database without creating separate persistent copies. This enables workload isolation, independent scaling and consumption-based pricing while maintaining transactional consistency.

### Key concept to remember

[data-warehouse-diagram:sf-layer-summary]

Storage is where persistent data lives; compute executes the data work; cloud services coordinate identity, metadata, planning and operations.

**One shared persistent dataset + multiple independent compute warehouses + centralized coordination = Snowflake's three-layer architecture.**

### Official documentation

- [Snowflake architecture and key concepts](https://docs.snowflake.com/en/user-guide/intro-key-concepts)
- [Micro-partitions and data clustering](https://docs.snowflake.com/en/user-guide/tables-clustering-micropartitions)
- [Virtual warehouses](https://docs.snowflake.com/en/user-guide/warehouses-overview)
- [Multi-cluster warehouses](https://docs.snowflake.com/en/user-guide/warehouses-multicluster)
- [Persisted query results](https://docs.snowflake.com/en/user-guide/querying-persisted-results)
- [Understanding compute costs](https://docs.snowflake.com/en/user-guide/cost-understanding-compute)
- [Query history monitoring](https://docs.snowflake.com/en/sql-reference/account-usage/query_history)

The examples have not been executed against a live Snowflake account. Diagram layouts, timings, sizes and cost scenarios are illustrative.
