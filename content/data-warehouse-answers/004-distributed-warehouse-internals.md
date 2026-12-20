# How does a modern distributed data warehouse work internally?

A modern distributed data warehouse is an analytical database system that distributes data processing across multiple compute resources to execute complex SQL queries on large volumes of data efficiently.

Instead of relying on a single powerful server to process terabytes or petabytes of data, it divides the workload into smaller tasks, executes them in parallel, and combines the results.

Modern data warehouses such as Amazon Redshift, Snowflake, Google BigQuery, and Azure Synapse use variations of this distributed processing architecture.

The fundamental concepts behind these systems are:

- Massively Parallel Processing (MPP)
- Distributed storage and computation
- Distributed query optimization
- Parallel data scanning and filtering
- Data redistribution and shuffling
- Distributed joins and aggregations
- Resource management and workload isolation
- Separation of storage and compute

## 1. High-level architecture of a distributed data warehouse

[data-warehouse-diagram:internal-architecture]

Conceptual architecture of a modern warehouse with disaggregated storage and compute. Exact components vary by platform.

#### Core architectural components

| Component               | Responsibility                                     |
| ----------------------- | -------------------------------------------------- |
| SQL interface           | Accepts SQL queries from users and applications    |
| Coordinator             | Coordinates distributed query execution            |
| Query parser            | Validates SQL syntax and structure                 |
| Query optimizer         | Determines an efficient execution plan             |
| Metadata manager        | Maintains schemas, statistics and storage metadata |
| Resource manager        | Allocates compute, memory and execution capacity   |
| Worker nodes            | Execute distributed query tasks                    |
| Storage layer           | Stores persistent analytical data                  |
| Exchange layer          | Transfers intermediate data between workers        |
| Result processing layer | Combines, finalizes and delivers query results     |

Not every warehouse exposes these components as separate physical services. Some are abstracted completely from users.

## 2. What is Massively Parallel Processing (MPP)?

Massively Parallel Processing is an architecture in which multiple independent processing units work simultaneously on different portions of a workload to solve a larger computational problem.

Each compute node typically has its own:

- CPU cores
- Memory
- Query execution processes
- Network interface
- Local storage or cache

The nodes communicate through a high-speed network.

MPP is particularly effective for analytical workloads because large scans, filters, joins and aggregations can often be divided into independent operations.

#### Example: Processing a 1 TB sales table

Suppose we have a sales table containing one billion records and occupying 1 TB of storage.

```sql
SELECT SUM(sales_amount)
FROM sales;
```

In a single-server execution model, one server is responsible for processing all relevant data.

In an MPP architecture with four equally loaded workers, each worker processes approximately 250 GB of input and produces a partial result under the stated 1 TB scan assumption. A columnar SUM may read only the required sales_amount data rather than every stored table byte; actual scan volume depends on storage layout and compression.

[data-warehouse-diagram:internal-mpp-sum]

Only four partial sums need to participate in the final aggregation instead of transferring one billion records to a central server.

#### Why is MPP fast?

MPP provides parallelism across multiple dimensions.

| Type of parallelism        | Explanation                                         |
| -------------------------- | --------------------------------------------------- |
| Data parallelism           | Different workers process different data partitions |
| Intra-operator parallelism | Multiple workers execute the same SQL operator      |
| Inter-operator parallelism | Different operators or stages execute concurrently  |
| Intra-node parallelism     | Multiple CPU cores process tasks inside a worker    |
| Inter-query parallelism    | Multiple queries execute concurrently               |

A single query can therefore use hundreds or thousands of processing units.

#### Theoretical performance improvement

Assume that a worker can scan the required data at 500 MB/s and that the total input to scan is 1,000 GB.

#### Worked ideal scan calculation

Assume decimal units, a 1,000 GB scan and constant 500 MB/s (0.5 GB/s) processing per worker:

| Workers | Aggregate throughput | Input per worker | Ideal scan time |
| --- | --- | --- | --- |
| 1 | 0.5 GB/s | 1,000 GB | 2,000 seconds |
| 5 | 2.5 GB/s | 200 GB | 400 seconds |
| 10 | 5 GB/s | 100 GB | 200 seconds ≈ 3.33 minutes |
| 20 | 10 GB/s | 50 GB | 100 seconds |
| 50 | 25 GB/s | 20 GB | 40 seconds |
| 100 | 50 GB/s | 10 GB | 20 seconds |

The ten-worker case has ideal 10× speedup over one worker. This model excludes shared throughput limits, startup, decompression differences, shuffle and other coordination costs; compare consistent byte definitions when measuring real input throughput.

However, production systems rarely achieve perfect linear scalability.

Additional overhead comes from:

- Network communication
- Data skew
- Disk and storage bandwidth limitations
- Query scheduling
- Serialization and deserialization
- Synchronization between stages
- Memory contention
- Final aggregation

**Interview insight:** Adding more nodes does not necessarily make a query proportionally faster. The benefit depends on how much of the workload can actually be parallelized.

## 3. How is MPP different from SMP?

### 3.1 Symmetric Multiprocessing (SMP)

SMP is an architecture where multiple processors or CPU cores operate within a single system and share a common memory space and operating system.

For example, a PostgreSQL server running on a machine with 64 CPU cores and 512 GB of RAM can execute analytical operations using multiple parallel processes.

However, all those processes remain limited by the resources of that machine.

### 3.2 Massively Parallel Processing (MPP)

In MPP, multiple independent compute nodes cooperate to execute a workload. Each node generally has its own memory and CPU resources.

Instead of upgrading one machine continuously, an organization can add more compute nodes or distributed processing capacity.

[data-warehouse-diagram:internal-smp-mpp]

#### SMP vs MPP comparison

| Parameter               | SMP                                       | MPP                                     |
| ----------------------- | ----------------------------------------- | --------------------------------------- |
| Architecture            | Single-system multiprocessing             | Distributed multiprocessing             |
| Memory                  | Shared memory address space               | Independent memory per node             |
| Scaling                 | Primarily vertical                        | Primarily horizontal                    |
| Communication           | Shared memory and internal interconnect   | Network                                 |
| Data processing         | Within one system                         | Across multiple systems                 |
| Hardware limitations    | Maximum capacity of one server            | Aggregate distributed capacity          |
| Coordination complexity | Relatively low                            | High                                    |
| Data redistribution     | Generally less expensive                  | Potentially expensive                   |
| Fault isolation         | Limited to single-system architecture     | Can isolate failures across nodes       |
| Suitable workloads      | OLTP and moderate analytics               | Large-scale analytics                   |
| Examples                | Single-instance PostgreSQL, MySQL, Oracle | Redshift, Snowflake, BigQuery, Teradata |

#### Can an MPP system also use SMP?

Yes. These concepts are not mutually exclusive.

Consider a warehouse with:

- 20 compute nodes
- 32 CPU cores per node
- 256 GB RAM per node

The warehouse has an aggregate capacity of:

| Resource      | Total              |
| ------------- | ------------------ |
| Compute nodes | 20                 |
| CPU cores     | 640                |
| Memory        | 5,120 GB, or 5.12 decimal TB |

Each individual node uses multiprocessing internally, while the cluster uses MPP across nodes.

This is how many modern analytical systems achieve multiple levels of parallelism.

## 4. What are shared-nothing, shared-disk and shared-memory architectures?

These architectures describe how processing nodes share or own CPU, memory and storage resources.

[data-warehouse-diagram:internal-storage-patterns]

### 4.1 Shared-nothing architecture

In a traditional shared-nothing architecture, every node has its own CPU, memory and storage. No two nodes directly share the same memory or disk.

Every node owns and processes its portion of the data independently.

Suppose a customer table is distributed across four nodes using:

```text
node_id = hash(customer_id) % 4
```

| Customer ID | Assigned node — illustrative |
| ----------- | ---------------------------- |
| 1001        | Node 1                       |
| 1002        | Node 2                       |
| 1003        | Node 3                       |
| 1004        | Node 0                       |
| 1005        | Node 1                       |

Each node stores and processes its assigned records. The mapping is illustrative; the pseudocode needs a non-negative, stable partition hash. Actual compatible placement also depends on hash functions, key representations, partitioning and the execution engine.

If two tables are distributed using the same compatible distribution key and strategy, records that need to be joined can reside on the same worker.

This allows workers to perform joins locally without extensive network communication.

**Advantages:**

- Excellent horizontal scalability.
- High data locality.
- Reduced shared-resource contention.
- Independent CPU and memory resources.
- Efficient colocated joins.
- Predictable performance when data is balanced.

**Disadvantages:**

- Poor distribution keys can cause data skew.
- Joining differently distributed tables requires redistribution.
- Adding nodes can require data rebalancing.
- Storage and compute capacity may be tightly coupled.
- Replication and recovery mechanisms are necessary to handle node failures.

Traditional Teradata and classic local-storage MPP warehouse architectures are examples of this approach.

### 4.2 Shared-disk architecture

In a shared-disk architecture, each compute node has its own CPU and memory, but multiple nodes can access common persistent storage.

Multiple independent compute nodes access the same persistent data.

Unlike shared-nothing, a compute node is not necessarily permanently responsible for a particular portion of persistent data.

**Advantages:**

- Flexible access to data.
- Easier compute-node replacement.
- Potentially simpler storage expansion.
- Less dependence on physical data placement.
- Compute and storage may scale independently.

**Disadvantages:**

- Shared storage can become a bottleneck.
- Additional network I/O.
- Cache coherency and synchronization complexity.
- Concurrent writes require appropriate transaction coordination.
- Query performance may depend heavily on storage bandwidth.

Oracle RAC is a classic example of a shared-disk database architecture.

### 4.3 Modern cloud architecture: disaggregated storage and compute

Modern cloud data warehouses combine ideas from shared-nothing and shared-storage architectures.

They typically provide:

- Shared, durable, distributed persistent storage.
- Independent compute nodes with private memory.
- Local SSD or memory caches.
- Distributed MPP execution.
- High-bandwidth networking.
- Centralized or distributed metadata services.

Independent compute clusters can process the same persistent dataset without maintaining separate full copies.

For example, an enterprise might have:

| Compute workload             | Purpose                                 |
| ---------------------------- | --------------------------------------- |
| ETL compute cluster          | Hourly ingestion and transformations    |
| BI compute cluster           | Power BI and Tableau dashboards         |
| Analytics compute cluster    | Ad hoc analytical queries               |
| Data science compute cluster | Feature engineering and experimentation |

All these compute resources can access the same underlying data, subject to permissions, without necessarily competing for the same CPU and memory resources.

Snowflake explicitly combines shared persistent storage with MPP compute clusters. Amazon Redshift RA3 uses local SSD caching alongside durable managed storage backed by Amazon S3. BigQuery separates its storage infrastructure from its distributed query-processing infrastructure.

### 4.4 Architectural comparison

| Feature                  | Shared-memory       | Shared-nothing        | Shared-disk | Disaggregated cloud    |
| ------------------------ | ------------------- | --------------------- | ----------- | ---------------------- |
| CPU                      | Multiple processors | Independent           | Independent | Independent            |
| Memory                   | Shared              | Private               | Private     | Private                |
| Persistent storage       | Shared              | Node-owned            | Shared      | Distributed and shared |
| Data locality            | High                | High                  | Variable    | Cache-dependent        |
| Horizontal scaling       | Limited             | Excellent             | Good        | Excellent              |
| Storage-compute coupling | High                | Traditionally high    | Variable    | Low                    |
| Network dependency       | Relatively low      | High during exchanges | High        | High                   |
| Elasticity               | Limited             | Moderate              | Variable    | High                   |

**Important interview distinction:** Shared-nothing describes resource ownership, whereas MPP describes parallel execution. A warehouse does not need to have permanently node-owned storage to support MPP.

## 5. What are the responsibilities of coordinator and worker nodes?

Most distributed query engines logically divide responsibilities between coordination and execution.

[data-warehouse-diagram:internal-coordinator-worker]

[Trino describes coordinators, workers, stages and tasks](https://trino.io/docs/current/overview/concepts.html) as distinct logical execution roles; other warehouses use different names and boundaries.

### 5.1 Coordinator node

The coordinator acts as the control center for query execution.

Depending on the platform, it may be called a leader, coordinator, driver, query controller or a collection of control-plane services.

#### Responsibilities

| Responsibility       | Explanation                                          |
| -------------------- | ---------------------------------------------------- |
| Client communication | Receives SQL requests and returns results            |
| Authentication       | Validates user identity                              |
| Authorization        | Checks access to tables, columns and other objects   |
| SQL parsing          | Converts SQL into an internal representation         |
| Semantic analysis    | Resolves tables, columns, functions and data types   |
| Query optimization   | Selects efficient operators and execution strategies |
| Metadata lookup      | Retrieves schemas, statistics and data locations     |
| Task scheduling      | Assigns work to compute resources                    |
| Resource management  | Allocates processing capacity                        |
| Execution monitoring | Tracks task progress and failures                    |
| Failure handling     | Coordinates retries or query cancellation            |
| Result processing    | Coordinates final aggregation and result delivery    |

#### Example

```sql
SELECT
    c.region,
    SUM(s.amount) AS total_revenue
FROM sales s
JOIN customers c
    ON s.customer_id = c.customer_id
GROUP BY c.region;
```

The coordinator determines:

- Which tables and columns are required?
- How much data is expected to be scanned?
- Which join strategy should be used?
- Can filters be pushed down?
- Should the customer table be broadcast?
- Is data redistribution required?
- How many parallel tasks should execute?
- How should partial aggregations be merged?

The coordinator generally avoids performing the entire computational workload itself.

Otherwise, it would become a centralized bottleneck.

### 5.2 Worker nodes

Worker nodes perform the computationally expensive operations.

Their responsibilities include:

| Operation       | Worker responsibility                                |
| --------------- | ---------------------------------------------------- |
| Table scanning  | Reads assigned data blocks                           |
| Decompression   | Decodes compressed columnar data                     |
| Filtering       | Applies `WHERE` conditions                           |
| Projection      | Reads and produces required columns                  |
| Hash joins      | Builds and probes hash tables                        |
| Sorting         | Sorts local partitions                               |
| Aggregation     | Calculates intermediate results                      |
| Shuffling       | Sends and receives redistributed records             |
| Spilling        | Writes intermediate data when memory is insufficient |
| Reporting       | Reports metrics and execution status                 |
| Materialization | Writes intermediate or final output                  |

#### Processing within a worker

A worker can execute multiple tasks concurrently, depending on its available CPU cores, memory, I/O capacity and scheduling configuration.

### 5.3 Coordinator vs worker in different technologies

| Platform        | Coordination                                         | Execution                       |
| --------------- | ---------------------------------------------------- | ------------------------------- |
| Amazon Redshift | Leader node                                          | Compute nodes and slices        |
| Snowflake       | Cloud services and query coordination infrastructure | Virtual warehouse compute nodes |
| BigQuery        | Managed query coordination and scheduling services   | Distributed workers using slots |
| Trino           | Coordinator                                          | Worker nodes                    |
| Apache Spark    | Driver                                               | Executors                       |

If you understand Spark's driver-executor architecture, the conceptual distinction is similar. However, warehouse engines generally have specialized SQL execution, persistent storage management, transaction handling and query-serving capabilities.

## 6. How is a query distributed across compute resources?

Consider an enterprise e-commerce warehouse with the following tables.

| Table       | Records     | Storage size |
| ----------- | ----------- | ------------ |
| `sales`     | 10 billion  | 5 TB         |
| `customers` | 100 million | 20 GB        |
| `products`  | 1 million   | 500 MB       |
| `stores`    | 10,000      | 5 MB         |

Suppose a business analyst wants to calculate revenue by region and product category.

```sql
SELECT
    c.region,
    p.category,
    SUM(s.amount) AS total_revenue,
    COUNT(*) AS total_sales_rows
FROM sales s
JOIN customers c
    ON s.customer_id = c.customer_id
JOIN products p
    ON s.product_id = p.product_id
WHERE s.sale_date >= DATE '2026-01-01'
  AND s.sale_date < DATE '2026-02-01'
GROUP BY
    c.region,
    p.category
ORDER BY
    total_revenue DESC,
    c.region,
    p.category
LIMIT 10;
```

Assume that the warehouse has 20 compute workers.

The example assumes customers.customer_id and products.product_id uniquely identify the applicable dimension rows. Resolve historical versions and duplicates explicitly or joins can multiply sales measures. COUNT(*) below reports joined sales rows; it is not necessarily a count of distinct business transactions. The additional ordering columns provide a stable ordering between equal revenue groups.

Let's examine the complete query lifecycle.

#### Step 1: Query submission

The client submits the SQL query through JDBC, ODBC, a REST API or the warehouse's SQL interface.

The warehouse authenticates the user, verifies permissions and establishes the query's execution context, including the appropriate transaction or snapshot visibility.

#### Step 2: SQL parsing and semantic analysis

The parser converts SQL into an Abstract Syntax Tree (AST).

The semantic analyzer validates:

- Table names.
- Column names.
- Data types.
- SQL functions.
- Aggregation rules.
- Schema references.
- Permissions.

For example, if the `amount` column does not exist, the query fails before distributed table scanning begins.

#### Step 3: Logical query plan

The warehouse converts the SQL into relational operations.

A simplified logical plan might look like this:

[data-warehouse-diagram:internal-logical-plan]

Follow this conceptual dataflow downward, from input relations to the final result.

At this point, the logical plan describes **what needs to be computed**, not necessarily how the computation will be distributed.

#### Step 4: Query optimization

The optimizer examines alternative execution strategies and attempts to select a low-cost physical plan.

Modern warehouses typically use cost-based optimization, rule-based optimization or a combination of both.

#### A. Predicate pushdown

Apply filters as close to storage scanning as possible.

```sql
WHERE sale_date >= DATE '2026-01-01'
  AND sale_date < DATE '2026-02-01'
```

Instead of scanning and joining all 10 billion records, the engine first eliminates irrelevant sales records.

#### B. Partition pruning and block pruning

Suppose the 5 TB sales table contains two years of data and is organized by date.

If data is distributed approximately evenly across months:

**Monthly input estimate = 5 TB ÷ 24 ≈ 208.33 GB, using decimal units.**

The warehouse may need to access approximately 208 GB of data for January instead of the entire 5 TB table, assuming effective pruning.

[data-warehouse-diagram:internal-date-pruning]

Actual pruning depends on physical layout and metadata. Snowflake micro-partitions, BigQuery table partitions and Redshift block metadata provide different mechanisms for avoiding unnecessary reads.

#### C. Column pruning

Suppose `sales` has 100 columns, but the query requires only:

```text
customer_id
product_id
sale_date
amount
```

Because modern warehouses generally use columnar storage, the engine can avoid reading most unused columns.

It does not necessarily need to read complete rows.

#### D. Join order optimization

The optimizer can choose whether to join:

```text
sales → customers → products
```

or:

```text
sales → products → customers
```

The best join order depends on:

- Table sizes after filtering.
- Join selectivity.
- Cardinality.
- Data distribution.
- Available memory.
- Expected intermediate result size.

The SQL join order is not necessarily the physical execution order.

#### E. Join strategy selection

The optimizer chooses among strategies such as:

- Colocated joins.
- Broadcast joins.
- Distributed hash joins.
- Merge joins.
- Nested-loop joins where appropriate.

#### F. Partial aggregation

The optimizer may push aggregation into earlier execution stages when doing so preserves query semantics.

This can significantly reduce the volume of intermediate data transferred.

#### Step 5: Physical execution plan

The optimized logical plan is converted into physical operators.

An illustrative physical plan might contain:

[data-warehouse-diagram:internal-physical-plan]

Unlike the logical plan, the physical plan describes the algorithms, exchanges and execution strategies used to perform the query.

#### Step 6: Execution stages, fragments and tasks

The physical plan is divided into units of distributed execution.

Terminology differs by platform, but a useful conceptual hierarchy is:

[data-warehouse-diagram:internal-stage-tasks]

Stages contain parallel work units scheduled across available workers. Actual task-to-worker assignments are dynamic. The following operation list is conceptual: multiple operators can share a pipelined fragment rather than each becoming a separate physical stage.

For the example query:

| Stage   | Operation                               |
| ------- | --------------------------------------- |
| Stage 1 | Scan and filter sales                   |
| Stage 2 | Scan required customer data             |
| Stage 3 | Execute customer join                   |
| Stage 4 | Join product dimension                  |
| Stage 5 | Calculate local aggregates              |
| Stage 6 | Redistribute aggregates by grouping key |
| Stage 7 | Calculate final aggregates              |
| Stage 8 | Execute global Top-N and return results |

Some stages execute concurrently, while others depend on results from preceding stages.

A stage boundary often occurs around an exchange, although execution engines can also split work for other reasons.

#### Step 7: Resource allocation and scheduling

For a separate rounded scheduling example, use 200 GB of pruned sales input rather than the earlier 208.33 GB monthly estimate.

With 20 workers, each providing 16 CPU cores:

| Resource                 | Capacity |
| ------------------------ | -------- |
| Workers                  | 20       |
| Cores per worker         | 16       |
| Total cores              | 320      |
| Average input per worker | 10 GB    |

If the engine divides the scan into 800 work units of approximately 250 MB each, those work units can be scheduled across available execution capacity.

Under a simplified one-task-per-core model, 320 tasks could execute simultaneously, and remaining tasks would execute as resources become available. Eight hundred equal tasks would need three scheduling waves: 320, 320 and 160; real waves need not be synchronized.

Actual scheduling is more complex. Some execution units are limited by memory or I/O rather than CPU, and several queries may share the same worker.

#### Step 8: Parallel data scanning

Each worker reads its assigned blocks from storage or local cache.

Modern execution engines can use vectorized processing, where operators process batches of column values rather than processing each row individually.

[data-warehouse-diagram:internal-vectorized]

Vectorized processing can improve:

- CPU cache utilization.
- Instruction efficiency.
- SIMD utilization where supported.
- Memory access efficiency.
- Overall processing throughput.

This is one reason analytical warehouses can process large datasets efficiently even without increasing node count.

## 7. How is data distributed across workers?

Data distribution determines which worker processes or owns a particular portion of data.

It is one of the most important aspects of distributed warehouse performance.

### 7.1 Hash distribution

Records are assigned based on a hash of a selected key.

```text
target_partition = hash(customer_id) % partition_count
```

For example, both `sales` and `customers` could be distributed using `customer_id`.

If distribution is compatible, related records are colocated.

This is useful for frequently executed joins.

The drawback is that poorly selected keys can create skew.

### 7.2 Round-robin distribution

Rows are distributed across workers without considering a business key.

```text
Row 1 → Worker 1
Row 2 → Worker 2
Row 3 → Worker 3
Row 4 → Worker 4
Row 5 → Worker 1
```

Advantages include relatively balanced row distribution and simplicity.

However, related records may end up on different workers, requiring redistribution during joins.

### 7.3 Replicated distribution

A relatively small table is copied across compute nodes.

For example:

```text
stores dimension = 5 MB
Number of workers = 20
```

Replicating the table can enable each worker to perform local joins against its portion of a larger fact table.

The trade-off is increased storage, memory and data-maintenance overhead.

### 7.4 Range distribution

Data is divided according to ranges of a column.

| Worker   | Assigned range   |
| -------- | ---------------- |
| Worker 1 | January–March    |
| Worker 2 | April–June       |
| Worker 3 | July–September   |
| Worker 4 | October–December |

This approach can benefit range-based operations, but uneven data volumes across ranges can create skew.

#### Distribution strategy comparison

| Strategy           | Best use case                                  | Main limitation                    |
| ------------------ | ---------------------------------------------- | ---------------------------------- |
| Hash               | Large tables frequently joined on a common key | Skew from uneven keys              |
| Round-robin        | General ingestion and balanced row placement   | Join redistribution                |
| Replication        | Small dimension tables                         | Replication overhead               |
| Range              | Range-based processing                         | Uneven range sizes                 |
| Dynamic assignment | Disaggregated cloud execution                  | Scheduling and remote I/O overhead |

Not every modern warehouse exposes these strategies to users. Some determine work placement automatically.

## 8. How are distributed joins executed?

Distributed joins are among the most expensive operations in analytical systems because matching records may reside on different workers.

There are three particularly important strategies.

[data-warehouse-diagram:internal-join-strategies]

### 8.1 Colocated join

Suppose both tables are distributed using `customer_id`.

Matching keys are already on the same worker. Join-related redistribution is unnecessary.

Each worker independently joins its local records.

**Advantages:** Minimal network transfer, lower latency and efficient parallelism.

**Limitation:** Both inputs need compatible distribution on the join key.

### 8.2 Broadcast hash join

Suppose:

| Input                       | Size   |
| --------------------------- | ------ |
| Filtered sales table        | 200 GB |
| Filtered products dimension | 10 MB  |
| Workers                     | 20     |

Instead of redistributing the large sales table, the engine distributes a copy of the small products table to the workers.

Each worker builds a hash table from the small dimension and probes it using its local sales records.

The aggregate delivered data volume for 20 copies is approximately:

**Aggregate delivered broadcast payload = 10 MB × 20 workers = 200 MB.**

Actual network traffic depends on existing placement and the broadcast implementation.

This is much cheaper than redistributing hundreds of gigabytes.

However, broadcasting a 20 GB table to 20 workers could require approximately 400 GB of aggregate delivered data and considerable memory on every worker.

A broadcast join is beneficial only when the broadcast side is sufficiently small. These 10 MB and 20 GB inputs are independent sizing scenarios, not a promise that the earlier query filters products to 10 MB. In-memory hash-table size can exceed compressed table size.

### 8.3 Distributed hash join — shuffle join

Suppose two large tables are distributed differently.

```sql
SELECT *
FROM sales s
JOIN payments p
    ON s.transaction_id = p.transaction_id;
```

The tables are:

| Table    | Size   | Existing distribution |
| -------- | ------ | --------------------- |
| Sales    | 500 GB | Customer ID           |
| Payments | 300 GB | Payment ID            |

Matching transaction IDs may exist on different workers.

The engine must repartition one or both inputs using `transaction_id`.

Rows with the same transaction key are routed to the same destination partition before joining.

The join executes in four steps:

1. Read both inputs in parallel.
2. Compute the destination partition using the join key.
3. Transfer records to destination workers.
4. Build and probe local hash tables.

If both complete inputs require redistribution, up to approximately 800 GB of logical input data may pass through the repartitioning operation, although actual network traffic depends on filtering, compression and existing locality.

This explains why large distributed joins can be network-intensive. This query demonstrates an exchange strategy, not a grain-safe financial reconciliation: multiple sales rows and payment rows per transaction_id can create a many-to-many product. Aggregate or otherwise relate the inputs under the intended transaction semantics before summing measures.

#### Join strategy comparison

| Join strategy     | Network movement        | Memory requirement            | Ideal situation             |
| ----------------- | ----------------------- | ----------------------------- | --------------------------- |
| Colocated join    | Minimal                 | Local build-side memory       | Compatible distribution     |
| Broadcast join    | Small input replicated  | Broadcast table per worker    | Large fact, small dimension |
| Shuffle hash join | Potentially both inputs | Partitioned build-side memory | Two large tables            |
| Merge join        | Depends on placement    | Often lower than hash join    | Compatibly sorted inputs    |

[Redshift execution-plan indicators](https://docs.aws.amazon.com/redshift/latest/dg/c-the-query-plan.html) distinguish colocated input (DS_DIST_NONE), inner broadcast (DS_BCAST_INNER) and redistribution of both inputs (DS_DIST_BOTH).

## 9. How are intermediate results combined?

Distributed warehouses do not generally send every processed record to the coordinator.

Instead, they use intermediate aggregation, repartitioning, hierarchical reduction and distributed merging.

### 9.1 Partial and final aggregation

Consider the query:

```sql
SELECT
    region,
    SUM(amount) AS revenue
FROM sales
GROUP BY region;
```

Suppose four workers independently process their portions of the table.

The following amounts are in thousands of rupees.

| Region | Worker 1 | Worker 2 | Worker 3 | Worker 4 |
| ------ | -------- | -------- | -------- | -------- |
| North  | 100      | 200      | 150      | 250      |
| South  | 80       | 120      | 100      | 200      |
| East   | 60       | 90       | 100      | 150      |
| West   | 50       | 150      | 200      | 200      |

Each worker executes:

```text
Partial aggregation: SUM(amount) BY region
```

The workers produce only four partial records each.

Instead of transferring millions of source records, the next stage receives just 16 partial aggregate records.

The engine redistributes these results by region so that all partial results for a region reach the same final aggregation partition.

[data-warehouse-diagram:internal-two-phase]

Conceptual two-phase aggregation. Each region is finalized by the worker responsible for its grouping partition.

Final output:

#### Revenue by region

| Region | Final revenue |
| --- | --- |
| North | ₹700,000 |
| West | ₹600,000 |
| South | ₹500,000 |
| East | ₹400,000 |
| Total | ₹2,200,000 |

This approach dramatically reduces network communication when grouping cardinality is relatively low.

### 9.2 How does distributed AVG work?

An interesting interview question is whether workers can calculate their own averages and then average those results.

Consider:

| Worker   | SUM   | COUNT | Local AVG |
| -------- | ----- | ----- | --------- |
| Worker 1 | 100   | 10    | 10        |
| Worker 2 | 1,800 | 90    | 20        |

An incorrect implementation would calculate:

**Unweighted mean of local averages = (10 + 20) ÷ 2 = 15, which is incorrect here.**

The correct implementation is:

**Global AVG = Sum of local sums ÷ Sum of corresponding non-null counts.**

**Global AVG = (100 + 1,800) ÷ (10 + 90) = 19.**

Therefore, workers maintain two intermediate values:

```text
Partial state: (SUM, COUNT)
```

The final aggregation merges those states to calculate the correct global average.

[data-warehouse-diagram:internal-average]

For SQL AVG(column), count non-null values of that column. If there are no non-null input values, the average is NULL, not a division by zero or an assumed zero value.

### 9.3 How different aggregation functions are combined

| Function                   | Intermediate state                    | Final operation                  |
| -------------------------- | ------------------------------------- | -------------------------------- |
| `SUM()`                    | Local sum                             | Sum of partial sums              |
| `COUNT()`                  | Local count                           | Sum of partial counts            |
| `MIN()`                    | Local minimum                         | Minimum of partial minima        |
| `MAX()`                    | Local maximum                         | Maximum of partial maxima        |
| `AVG()`                    | Sum and count                         | Total sum divided by total count |
| `STDDEV()`                 | Statistical intermediate state        | Merge statistical states         |
| `COUNT(DISTINCT)`          | Unique values or exact distinct state | Global deduplication and count   |
| Approximate distinct count | Mergeable probabilistic sketch        | Merge sketches and estimate      |
| Exact median               | Values or suitable exact state        | Global selection or sorting      |

### 9.4 Why is COUNT DISTINCT expensive?

Consider:

```sql
SELECT COUNT(DISTINCT customer_id)
FROM sales;
```

Suppose:

| Worker   | Distinct customer IDs |
| -------- | --------------------- |
| Worker 1 | 101, 102, 103         |
| Worker 2 | 103, 104, 105         |
| Worker 3 | 105, 106              |

[data-warehouse-diagram:internal-distinct]

The local distinct counts are:

```text
3 + 3 + 2 = 8
```

But the actual global distinct count is 6.

Therefore, adding local distinct counts is incorrect unless the distribution guarantees that a given distinct value cannot appear in multiple partitions.

The engine may need to:

- Deduplicate locally.
- Shuffle values by `customer_id`.
- Deduplicate at destination partitions.
- Combine final counts.

For very high-cardinality columns, this becomes expensive.

Approximate functions based on algorithms such as HyperLogLog can reduce intermediate state size and communication at the cost of approximation error. Merge compatible sketch states rather than summing final approximate estimates. SQL COUNT(DISTINCT column) also excludes NULL values.

### 9.5 Hierarchical aggregation

In very large systems, all workers do not need to communicate directly with a single final reducer.

The engine can use a tree-like aggregation structure.

[data-warehouse-diagram:internal-reduction-tree]

Intermediate reduction reduces the fan-in and processing pressure at the final aggregation point.

This is useful for aggregation operations whose intermediate states can be merged correctly.

### 9.6 Distributed sorting and Top-N

Consider:

```sql
SELECT *
FROM sales
ORDER BY amount DESC
LIMIT 10;
```

A naive implementation would transfer every qualifying row to one worker and sort everything centrally.

A better distributed strategy is:

[data-warehouse-diagram:internal-topn]

With 20 workers, only 200 candidate rows need to participate in the final Top-N operation, assuming a consistent ordering comparator.

For a full global sort without a limit, the warehouse may instead use range partitioning, distributed local sorting and ordered merging.

Note that the Top-N optimization for a query containing `GROUP BY` must generally happen after the groups have been correctly finalized. Applying Top-N to incomplete group aggregates can produce incorrect results.

## 10. How does a modern warehouse store data internally?

Distributed execution is only one part of warehouse performance. Physical storage is equally important.

### 10.1 Columnar storage

Consider the following table.

| ID | Customer | Region | Amount |
| -- | -------- | ------ | ------ |
| 1  | Rahul    | North  | 100    |
| 2  | Aman     | South  | 200    |
| 3  | Rohit    | North  | 300    |
| 4  | Ajay     | East   | 400    |

[data-warehouse-diagram:internal-columnar]

For the query:

```sql
SELECT SUM(amount)
FROM sales;
```

A columnar warehouse can read primarily the `amount` column instead of reading all four columns.

### 10.2 Compression

Columnar data generally compresses well because neighboring values often have similar data types and distributions.

Common encoding and compression techniques include:

- Dictionary encoding.
- Run-length encoding.
- Delta encoding.
- Bit packing.
- General-purpose compression algorithms.

Compression reduces storage requirements and I/O, although decompression consumes CPU.

### 10.3 Block-level statistics

Suppose storage blocks maintain minimum and maximum values for `sale_date`.

| Block   | Minimum date | Maximum date |
| ------- | ------------ | ------------ |
| Block 1 | 2026-01-01   | 2026-01-31   |
| Block 2 | 2026-02-01   | 2026-02-28   |
| Block 3 | 2026-03-01   | 2026-03-31   |

For a January query, blocks 2 and 3 can be eliminated without scanning their underlying data.

Depending on the platform, these mechanisms may be implemented through zone maps, micro-partition metadata, clustering statistics or partition metadata.

### 10.4 Caching

Modern warehouses can employ several types of caching.

| Cache                | Purpose                                      |
| -------------------- | -------------------------------------------- |
| Result cache         | Reuses eligible previous query results       |
| Metadata cache       | Avoids repeated metadata retrieval           |
| Local data cache     | Reuses previously accessed storage blocks    |
| Execution-plan cache | Reuses eligible planning or compilation work |
| In-memory buffers    | Holds active operator state and data batches |

An important production consideration is that a query running against a warm cache may be significantly faster than the same query running against a cold cache.

Performance benchmarks should distinguish these scenarios.

## 11. How do Redshift, Snowflake and BigQuery work internally?

All three provide distributed analytical execution, but they differ significantly in compute management, physical design and resource allocation.

### 11.1 Amazon Redshift

[data-warehouse-diagram:internal-redshift]

Simplified Redshift RA3 provisioned architecture. Slice counts vary by node configuration.

Redshift's important architectural concepts include leader nodes, compute nodes, slices, columnar data storage, distribution styles, sort keys and workload management.

The leader manages the query plan and coordinates execution. Compute nodes perform the distributed operations, and slices provide parallel execution within those nodes.

#### Implementation example

```sql
CREATE TABLE fact_sales (
    sale_id BIGINT,
    customer_id BIGINT,
    product_id BIGINT,
    sale_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(sale_date);
```

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT,
    customer_name VARCHAR(200),
    region VARCHAR(100)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

Using `customer_id` as a compatible distribution key can enable local customer joins.

The date sort key can improve block pruning for date-based analytical queries.

#### Investigating execution plans

```sql
EXPLAIN
SELECT
    c.region,
    SUM(s.amount)
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
GROUP BY c.region;
```

Important plan indicators:

| Indicator          | Meaning                                      |
| ------------------ | -------------------------------------------- |
| `DS_DIST_NONE`     | Inputs already colocated                     |
| `DS_DIST_ALL_NONE` | Inner input already replicated appropriately |
| `DS_BCAST_INNER`   | Broadcast inner input                        |
| `DS_DIST_INNER`    | Redistribute inner input                     |
| `DS_DIST_OUTER`    | Redistribute outer input                     |
| `DS_DIST_BOTH`     | Redistribute both inputs                     |

A large `DS_DIST_BOTH` operation is often worth investigating, while a small broadcast operation may be entirely appropriate.

Explicit distribution and sort keys should be chosen based on workload measurements; automatic table optimization is also an option.

### 11.2 Snowflake

Snowflake consists of three major layers:

| Layer            | Responsibilities                                  |
| ---------------- | ------------------------------------------------- |
| Database storage | Persistent compressed columnar data               |
| Query processing | Independent virtual warehouses                    |
| Cloud services   | Security, metadata, optimization and coordination |

Snowflake's virtual warehouses provide MPP execution, while persistent data is available independently of any particular warehouse.

Unlike Redshift, Snowflake does not require users to define traditional distribution keys.

It automatically organizes tables into micro-partitions and manages distributed execution internally.

#### Implementation example

```sql
CREATE TABLE fact_sales (
    sale_id NUMBER,
    customer_id NUMBER,
    product_id NUMBER,
    sale_date DATE,
    amount NUMBER(18,2)
)
CLUSTER BY (sale_date);
```

Clustering can improve micro-partition pruning for suitable large-table workloads. However, maintaining a clustering key introduces costs, so it should not be configured indiscriminately.

Separate compute resources can be created for different workloads:

```sql
CREATE WAREHOUSE etl_wh
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;
```

```sql
CREATE WAREHOUSE bi_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;
```

This isolates ETL compute consumption from dashboard query execution.

#### Scaling considerations

| Scaling approach        | Primary purpose                                        |
| ----------------------- | ------------------------------------------------------ |
| Increase warehouse size | Improve capacity for computationally expensive queries |
| Multi-cluster warehouse | Handle higher query concurrency                        |
| Separate warehouses     | Isolate workloads and costs                            |
| Clustering              | Reduce unnecessary scanning                            |
| Auto-suspend            | Reduce idle compute consumption                        |

Increasing the number of clusters primarily helps concurrency rather than automatically accelerating a single query across all clusters.

### 11.3 Google BigQuery

[data-warehouse-diagram:internal-bigquery]

Conceptual BigQuery architecture showing managed scheduling, parallel workers, intermediate shuffle and persistent storage.

BigQuery is a fully managed, serverless analytical warehouse with separate compute and storage infrastructure.

Its important concepts include:

- Dremel-based distributed query execution.
- Colossus distributed storage.
- Slots.
- Execution stages.
- Distributed shuffle.
- Dynamic execution planning.
- Partitioning and clustering.

A slot is an abstract unit of query-processing capacity encompassing computational resources. It should not be treated as an exact equivalent of a physical CPU core or compute node.

[BigQuery query-plan documentation](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation) describes parallel work units, stage exchanges and runtime changes such as added repartitioning stages. Slots represent virtual resource capacity for executing this work.

#### Implementation example

```sql
CREATE TABLE warehouse.fact_sales (
    sale_id INT64,
    customer_id INT64,
    product_id INT64,
    sale_date DATE,
    amount NUMERIC
)
PARTITION BY sale_date
CLUSTER BY customer_id, product_id;
```

Partitioning allows date-based pruning, while clustering can reduce the number of blocks scanned for suitable filters.

Unlike traditional Redshift distribution keys, BigQuery clustering does not guarantee colocated joins between two tables.

#### BigQuery execution monitoring

The execution graph provides information about:

- Stage execution time.
- Slot consumption.
- Records read and written.
- Shuffle output.
- Shuffle spill.
- Slot contention.
- Stage-level processing bottlenecks.

You can access execution details through the console, job APIs and relevant `INFORMATION_SCHEMA` views.

### 11.4 Architecture comparison

| Feature                    | Amazon Redshift                                            | Snowflake                               | BigQuery                       |
| -------------------------- | ---------------------------------------------------------- | --------------------------------------- | ------------------------------ |
| Execution model            | MPP                                                        | MPP                                     | Distributed parallel execution |
| Coordination               | Leader node in provisioned architecture                    | Managed cloud services and coordination | Managed scheduling services    |
| Parallel execution unit    | Slice/task                                                 | Warehouse execution resources           | Slot/work unit                 |
| Compute management         | Provisioned or serverless                                  | Virtual warehouses                      | Serverless slots               |
| Persistent storage         | Managed storage or node storage, depending on architecture | Central cloud storage                   | Colossus                       |
| Storage-compute separation | Supported by modern managed-storage architectures          | Yes                                     | Yes                            |
| Explicit distribution keys | Supported                                                  | No                                      | No                             |
| Physical optimization      | Distribution and sort keys                                 | Micro-partition pruning and clustering  | Partitioning and clustering    |
| Workload isolation         | WLM and compute isolation options                          | Separate warehouses                     | Reservations and assignments   |
| Query diagnostics          | EXPLAIN and system views                                   | Query Profile                           | Execution graph                |
| Infrastructure management  | Depends on deployment                                      | Managed                                 | Managed                        |

## 12. Why do distributed warehouses sometimes perform poorly?

MPP does not automatically guarantee good performance.

Poor physical design, excessive data movement or insufficient resources can eliminate the benefits of parallel processing.

### 12.1 Data skew

Suppose 1 TB of data is distributed across four workers.

[data-warehouse-diagram:internal-skew]

In the skewed case, three workers may finish early while Worker 1 continues processing.

The stage cannot complete until its required work has finished.

Common causes include low-cardinality distribution keys, highly popular customers or products, null-heavy join keys and uneven date ranges.

Possible solutions include selecting a better distribution key, pre-aggregating data, separating heavily skewed keys, key salting where semantically appropriate and using adaptive repartitioning where supported.

### 12.2 Excessive network shuffling

Consider a query that scans 100 GB of data but produces 500 GB of intermediate results.

The additional data may be caused by:

- Many-to-many joins.
- Cartesian joins.
- High-cardinality aggregations.
- Incorrect join conditions.
- Multiple redistribution stages.
- Filtering too late.

Network transfer can become more expensive than reading the original data.

The solution is to examine the execution plan and reduce intermediate output wherever possible.

### 12.3 Memory spilling

Hash joins, sorting and aggregation require memory.

Suppose a worker needs 30 GB for its intermediate hash table but only has 8 GB available for that operation.

The engine may spill intermediate data to local disk or remote storage, depending on implementation.

[data-warehouse-diagram:internal-spill]

Actual spill volume depends on the operator's memory management and partitioning algorithm.

Spilling adds storage I/O and may require repeated processing passes.

Possible remedies include reducing intermediate data, filtering earlier, increasing compute memory capacity, avoiding unnecessarily large sorts and improving join strategies.

### 12.4 Coordinator bottleneck

Even when workers are healthy, the coordinator or final execution stage can become a bottleneck because of:

- Large result sets.
- Complex planning.
- Global sorting.
- Final single-partition operations.
- Excessive concurrent query submissions.
- Large volumes of metadata.
- Nonparallelizable execution steps.

A query returning hundreds of millions of rows to a client may be slow even if distributed table scanning is efficient.

For large outputs, writing results into a table or exporting them directly to storage can be more appropriate.

### 12.5 Too much or too little parallelism

Too little parallelism causes underutilized compute resources.

Too much parallelism can create:

- Task scheduling overhead.
- Excessive memory contention.
- More network connections.
- Small I/O operations.
- CPU context switching.
- Higher coordination overhead.

The appropriate degree of parallelism depends on workload characteristics rather than just the size of the warehouse.

### 12.6 Amdahl's Law

Amdahl's Law describes the theoretical limits of parallel speedup.

**Speedup S(N) = 1 ÷ ((1 − P) + P ÷ N).**

Where:

- P is the parallelizable fraction.
- N is the number of processors.
- S(N) is the theoretical speedup.

#### Worked parallel-speedup example

For P = 0.95 and N = 20, speedup = 1 ÷ (0.05 + 0.95 ÷ 20) ≈ 10.26×. As N grows without bound, the maximum is 1 ÷ 0.05 = 20×. This assumes fixed work and no added communication overhead.

For a query that is 95% parallelizable:

| Processing units | Theoretical speedup |
| ---------------- | ------------------- |
| 1                | 1x                  |
| 10               | 6.90x               |
| 20               | 10.26x              |
| 50               | 14.49x              |
| 100              | 16.81x              |
| Infinite         | 20x                 |

Even with infinitely many processors, the theoretical speedup cannot exceed 20x because 5% of the workload remains sequential.

Real distributed execution also has communication overhead, so actual speedup may be lower.

## 13. How does a distributed warehouse handle failures?

Distributed warehouses must expect hardware failures, worker termination, network problems and resource exhaustion.

[data-warehouse-diagram:internal-failure]

#### Worker failure

When a worker fails during query execution, the system may:

1. Detect the failure through task status or heartbeat mechanisms.
2. Identify unfinished or invalidated work.
3. Allocate replacement resources.
4. Re-execute affected tasks or stages where supported.
5. Reconstruct lost intermediate results.
6. Continue execution or retry the query.

Whether recovery occurs at task, stage or whole-query level depends on the engine.

#### Coordinator failure

If the coordinator fails, the execution state may need to be restored by another service or the query may need to be restarted.

Production systems mitigate this through control-plane redundancy, persisted metadata, failover mechanisms and automated retries.

#### Storage failure

Persistent storage can be protected through replication, erasure coding, backups and snapshots.

Separating storage from compute is particularly beneficial because terminating a compute worker does not inherently destroy persistent warehouse data.

#### Transaction correctness

Failures during read queries generally affect availability and performance.

Failures during write operations can also affect correctness.

Warehouses need transaction mechanisms to ensure that incomplete distributed writes do not become incorrectly visible.

For example:

```sql
INSERT INTO monthly_revenue
SELECT
    region,
    SUM(amount)
FROM sales
GROUP BY region;
```

If a worker fails halfway through processing, the warehouse must avoid incorrectly committing a partially populated result as a successful transaction.

The exact atomicity, isolation and retry behavior depends on the warehouse and operation. An atomic append can still duplicate results if the client retries after a successful commit with a lost acknowledgement. Use replay protection where repeated external submissions are possible. This illustrative monthly_revenue INSERT has no month grouping or date predicate: it aggregates the supplied sales relation by region and is not a complete monthly incremental loader.

## 14. How would you monitor distributed warehouse performance in production?

As a senior data engineer, you should monitor more than overall query duration.

A query may be slow because it is waiting for resources, reading too much data, suffering from skew, spilling to disk or producing excessive shuffle.

#### Important production metrics

| Metric                       | What it indicates                                    |
| ---------------------------- | ---------------------------------------------------- |
| Query duration               | End-to-end latency                                   |
| Queue duration               | Resource contention                                  |
| Planning duration            | Query optimization overhead                          |
| Bytes scanned                | Storage I/O workload                                 |
| Blocks or partitions scanned | Pruning effectiveness                                |
| CPU utilization              | Computational pressure                               |
| Memory utilization           | Operator memory pressure                             |
| Shuffle bytes                | Data movement between execution stages               |
| Disk spill                   | Insufficient execution memory                        |
| Remote spill                 | Potentially severe memory and local storage pressure |
| Maximum task duration        | Stragglers and skew                                  |
| Average task duration        | Typical worker performance                           |
| Cache hit rate               | Storage reuse                                        |
| Intermediate row count       | Join and aggregation efficiency                      |
| Query concurrency            | Workload pressure                                    |
| Slot or compute consumption  | Resource usage                                       |
| Failed queries and retries   | Reliability                                          |

#### Platform-specific monitoring tools

| Redshift            | Snowflake                    | BigQuery                  |
| ------------------- | ---------------------------- | ------------------------- |
| `EXPLAIN`           | Query Profile                | Execution graph           |
| `SYS_QUERY_HISTORY` | `QUERY_HISTORY`              | `INFORMATION_SCHEMA.JOBS` |
| `SYS_QUERY_DETAIL`  | `GET_QUERY_OPERATOR_STATS()` | Job statistics API        |
| `SVV_TABLE_INFO`    | Warehouse load history       | Reservation monitoring    |
| CloudWatch          | Account usage views          | Cloud Monitoring          |

Snowflake exposes network and spill statistics through query history and profiling. [BigQuery execution diagnostics](https://docs.cloud.google.com/bigquery/docs/query-insights) help distinguish stage bottlenecks and shuffle pressure. Available metrics and permissions vary by service; managed platforms may not expose physical CPU and memory counters.

#### Example production troubleshooting scenario

A revenue dashboard previously executed in 30 seconds but now takes 8 minutes.

Suppose monitoring shows the following:

| Metric                 | Before | After   |
| ---------------------- | ------ | ------- |
| Input scanned          | 50 GB  | 52 GB   |
| Shuffle output         | 10 GB  | 380 GB  |
| Disk spill             | 0 GB   | 150 GB  |
| Maximum stage duration | 18 sec | 400 sec |
| Query duration         | 30 sec | 480 sec |

#### Query execution regression

[data-warehouse-diagram:internal-regression]

The input scan has increased by only 4%, but shuffle volume has increased by 38 times.

This suggests that scanning is probably not the primary bottleneck.

I would investigate:

1. Whether the join strategy has changed.
2. Whether duplicate dimension keys have created a many-to-many join.
3. Whether table statistics or cardinality estimates are inaccurate.
4. Whether a distribution strategy has changed.
5. Whether one join key has become heavily skewed.
6. Whether memory contention is causing spilling.
7. Whether recent SQL changes have increased intermediate cardinality.

I would not immediately increase warehouse capacity because doing so might hide an underlying data-modeling or query-correctness issue.

## 15. How is a distributed warehouse similar to Apache Spark?

For a big data engineer familiar with Spark, the following mapping is useful.

| Apache Spark             | Distributed data warehouse                    |
| ------------------------ | --------------------------------------------- |
| Driver                   | Query coordinator                             |
| Executor                 | Compute worker                                |
| DAG scheduler            | Distributed query scheduler                   |
| Catalyst optimizer       | SQL query optimizer                           |
| Logical plan             | Logical query plan                            |
| Physical plan            | Distributed execution plan                    |
| Stage                    | Execution stage                               |
| Task                     | Parallel work unit                            |
| Partition                | Data processing partition                     |
| Exchange                 | Data redistribution                           |
| Broadcast hash join      | Broadcast join                                |
| Shuffle hash join        | Distributed hash join                         |
| Adaptive Query Execution | Runtime query-plan adaptation where supported |
| Partial aggregation      | Local aggregation                             |
| Disk spill               | Intermediate storage spill                    |
| Spark UI                 | Warehouse execution profile                   |
| Dynamic allocation       | Elastic compute allocation                    |

The major difference is that Spark is primarily a general-purpose distributed processing engine, while a modern warehouse provides an integrated analytical database experience.

A warehouse typically manages persistent tables, metadata, transactions, SQL concurrency, security, workload management, storage optimization and query serving as part of the platform.

The underlying distributed systems challenges, however, are remarkably similar.

## 16. Important interview follow-up questions

| Question                                               | Key answer                                                                                |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Why doesn't doubling nodes always double performance?  | Sequential operations, skew, network overhead and shared-resource limitations             |
| Why is a colocated join faster?                        | Matching rows already reside together                                                     |
| Why is a broadcast join useful?                        | It avoids shuffling a large input                                                         |
| Why is a broadcast join sometimes dangerous?           | The replicated input can exhaust memory across workers                                    |
| Why is `COUNT DISTINCT` expensive?                     | It may require global deduplication                                                       |
| Why can't local averages simply be averaged?           | Partitions can contain different numbers of records                                       |
| Can one warehouse execute many queries simultaneously? | Yes, subject to resource allocation and workload management                               |
| Can MPP work with shared persistent storage?           | Yes, modern cloud warehouses commonly do this                                             |
| What happens when a worker fails?                      | Tasks, stages or the entire query may be retried                                          |
| What is the purpose of shuffle?                        | To bring logically related records to the same processing partition                       |
| Is a BigQuery slot equivalent to a CPU core?           | No, it represents abstract processing capacity                                            |
| Is partitioning the same as distribution?              | No, partitioning organizes data; distribution determines processing or physical placement |
| Why does a query spill to disk?                        | Intermediate operator state exceeds available execution memory                            |
| Why are columnar warehouses fast?                      | They combine reduced I/O, compression, pruning and efficient execution                    |
| What is often the biggest cost in a distributed join?  | Moving large volumes of intermediate data across the network                              |

## 17. Interview-ready final answer

A modern distributed data warehouse uses massively parallel processing to execute analytical queries across multiple independent compute resources.

When a query arrives, the coordinator parses the SQL, validates permissions, retrieves metadata, generates a logical plan and optimizes it into a physical execution plan.

The physical plan is divided into stages, fragments and parallel tasks that are scheduled across workers. Each worker scans its assigned data, applies filters, performs joins and computes partial aggregations.

When related records reside on different workers, the engine performs data redistribution through shuffle or broadcast exchanges. It then combines intermediate results through distributed aggregation, hierarchical reduction, sorting and final result processing.

Unlike traditional SMP architectures, which primarily scale vertically within a shared-memory system, MPP architectures scale horizontally across independent compute nodes.

Traditional MPP systems often use shared-nothing architectures, while modern cloud warehouses increasingly separate persistent storage from compute, combining shared distributed storage with independent MPP execution resources.

Amazon Redshift implements distributed execution using leader nodes, compute nodes and slices. Snowflake uses independent virtual warehouses and centralized persistent storage. BigQuery uses managed distributed workers, slots and a shuffle infrastructure.

The primary challenges in these systems are data skew, network redistribution, memory spilling, resource contention, inefficient query plans and nonparallelizable operations.

**The fundamental principle of distributed warehouse optimization is to read less data, move less data, balance the workload across workers, and perform as much computation locally as possible before combining results.**

All dataset sizes, performance calculations and execution diagrams above are illustrative architectural examples, not measured benchmarks or guarantees of a particular warehouse's internal implementation.
