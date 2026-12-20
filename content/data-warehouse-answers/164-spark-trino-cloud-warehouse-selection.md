# When would you choose Spark, Trino, or a cloud data warehouse for data processing?

Apache Spark, Trino, and cloud data warehouses such as Amazon Redshift, Snowflake, and Google BigQuery are all distributed data processing systems. However, they are designed around different execution models, workload patterns, latency requirements, and operational responsibilities.

The choice should depend on the nature of the workload rather than simply the volume of data.

- **Apache Spark:** Best suited to large-scale data engineering, complex transformations, streaming, machine learning, and programmable distributed processing.
- **Trino:** Best suited to interactive distributed SQL analytics, federated queries, and querying data directly across heterogeneous storage systems.
- **Cloud data warehouse:** Best suited to business intelligence, recurring analytical workloads, governed data serving, and warehouse-native SQL transformations.

In a modern enterprise architecture, all three can coexist, with each engine responsible for workloads that match its strengths.

## 1. High-level comparison

| Characteristic            | Spark                           | Trino                             | Cloud data warehouse        |
| ------------------------- | ------------------------------- | --------------------------------- | --------------------------- |
| Primary purpose           | Distributed data processing     | Distributed SQL query processing  | Managed analytical platform |
| Execution model           | DAG-based distributed execution | Pipelined distributed SQL         | Optimized distributed SQL   |
| Primary interface         | Python, Scala, Java, SQL        | SQL                               | SQL                         |
| Typical workload          | ETL, ELT, streaming, ML         | Interactive SQL, federation       | BI, reporting, ELT          |
| Typical latency           | Seconds to hours                | Subseconds to minutes             | Subseconds to hours         |
| Storage                   | External storage                | External storage                  | Native and external storage |
| Streaming processing      | Strong support                  | Not a continuous streaming engine | Platform-dependent          |
| Complex custom logic      | Excellent                       | More limited                      | Platform-dependent          |
| Interactive analytics     | Supported                       | Excellent                         | Excellent                   |
| Federated querying        | Supported through connectors    | Core strength                     | Platform-dependent          |
| Infrastructure management | Medium to high                  | Medium to high                    | Generally low               |
| Workload isolation        | Configurable                    | Configurable                      | Managed or configurable     |
| Data science and ML       | Strong                          | Limited                           | Platform-dependent          |

These are general characteristics rather than absolute limitations. Modern versions of all three systems have overlapping capabilities.

## 2. How do their execution models differ?

### Distributed execution models

Conceptual execution models. Actual cloud warehouse components vary by platform.

[data-warehouse-diagram:engine-choice-execution-models]

### 2.1 Apache Spark execution model

Spark is a general-purpose distributed computation engine that executes applications using directed acyclic graphs (DAGs).

**Core components:**

| Component                | Responsibility                                              |
| ------------------------ | ----------------------------------------------------------- |
| Driver                   | Coordinates application execution                           |
| Cluster manager          | Allocates computational resources                           |
| Executor                 | Executes tasks and stores intermediate data                 |
| DAG scheduler            | Divides computations into stages                            |
| Task scheduler           | Assigns tasks to executors                                  |
| Catalyst optimizer       | Optimizes DataFrame and SQL execution plans                 |
| Adaptive Query Execution | Optimizes eligible execution plans using runtime statistics |

The runnable shape of the pasted Spark snippet is repaired below. Its orders are assumed to have one row per order, approved non-null amounts in a single currency, and global customer IDs; customers must have one complete current row per key before the inner join. Validate unmatched keys before certified aggregation. SQL snippets are independent illustrative models rather than one shared schema or metric contract. Current-customer joins describe current attribution; use validated historical keys or interval joins for as-was reporting. The overwrite targets a dedicated example output; it is not an atomic multi-table publication protocol.

### Example Spark workload

```python
orders = spark.read.parquet("s3://lake/orders/")
customers = spark.read.parquet("s3://lake/customers/")
result = (
    orders
    .filter("order_status = 'COMPLETED'")
    .join(customers, "customer_id")
    .groupBy("country")
    .sum("order_amount")
)
result.write.mode("overwrite").parquet("s3://lake/output/country_sales/")
```

Internally, Spark performs operations such as:

Illustrative physical execution plan. Spark may eliminate a shuffle by choosing a broadcast join.

[data-warehouse-diagram:engine-choice-spark-plan]

Spark pipelines narrow transformations together where possible. Wide transformations, such as distributed joins and aggregations, commonly introduce shuffle boundaries between stages.

Spark provides resilience through task retries, lineage-based recomputation, and checkpointing where applicable. This makes it particularly suitable for long-running distributed transformations.

**Important characteristics:**

- Lazy evaluation of transformations.
- Configurable CPU, memory, and executor allocation.
- Intermediate data can be cached, shuffled, or spilled to disk.
- Failed tasks can be retried.
- Supports complex procedural and functional programming.
- Supports batch processing and stateful streaming.
- Supports runtime optimization through AQE.
- Can process structured, semi-structured, and unstructured data.

The main disadvantage is that application initialization, resource allocation, scheduling, and shuffle management can introduce overhead, particularly for small interactive queries.

### 2.2 Trino execution model

Trino is a distributed SQL query engine designed to execute analytical queries across large datasets and multiple data sources.

Unlike Spark, Trino is primarily a continuously available SQL execution service rather than a general-purpose application execution framework.

**Core components:**

| Component   | Responsibility                                    |
| ----------- | ------------------------------------------------- |
| Coordinator | Parses, optimizes, and schedules SQL queries      |
| Workers     | Execute distributed query tasks                   |
| Catalog     | Represents a configured data source               |
| Connector   | Implements communication with the data source     |
| Stage       | Represents a distributed query execution fragment |
| Task        | Executes part of a stage on a worker              |
| Split       | Represents a unit of input work                   |
| Driver      | Runs a pipeline of query operators                |
| Exchange    | Transfers data between execution stages           |

Trino divides a SQL statement into distributed stages, tasks, and operator pipelines.

### Example Trino workload

```sql
SELECT
    c.country,
    SUM(o.order_amount) AS revenue
FROM iceberg.sales.orders o
JOIN postgresql.crm.customers c
    ON o.customer_id = c.customer_id
WHERE o.order_date >= DATE '2026-12-01'
GROUP BY c.country;
```

Here, Trino accesses two different storage systems in a single SQL statement.

Federated SQL execution without first consolidating both datasets into a warehouse.

[data-warehouse-diagram:engine-choice-trino-federation]

Trino can begin processing data as it becomes available from upstream operators. This pipelined execution reduces unnecessary intermediate materialization, although operations such as sorting and hash-table construction can still require blocking or buffering.

Trino also supports optimizations such as predicate pushdown, projection pushdown, dynamic filtering, and connector-dependent aggregation pushdown.

**Fault tolerance:**

Traditional Trino execution can fail a query when a worker fails. However, Trino also supports fault-tolerant execution with query-level or task-level retries, subject to configuration and connector support.

Task-level fault tolerance can use external exchange storage, making Trino suitable for some large batch SQL workloads as well. This comes with additional storage, scheduling, and I/O overhead.

Therefore, saying that Trino is purely an in-memory engine without fault tolerance is incorrect.

[data-warehouse-diagram:engine-choice-trino-recovery]

### 2.3 Cloud data warehouse execution model

Cloud data warehouses provide distributed query execution together with managed analytical storage, metadata management, security, and workload administration.

The implementation varies between platforms.

| Platform        | Execution architecture                                  | Compute allocation                   |
| --------------- | ------------------------------------------------------- | ------------------------------------ |
| Amazon Redshift | MPP architecture with distributed query processing      | Provisioned nodes or serverless RPUs |
| Snowflake       | Independent virtual warehouses accessing shared storage | Warehouse size and cluster count     |
| BigQuery        | Distributed serverless query execution                  | Dynamically allocated slots          |

Redshift uses parallel processing and column-oriented storage. Snowflake separates virtual warehouse compute resources from persistent storage. BigQuery distributes execution across stages using dynamically allocated computational capacity.

### Example warehouse-native workload

```sql
CREATE TABLE gold.daily_country_sales AS
SELECT
    o.order_date,
    c.country,
    SUM(o.order_amount) AS revenue,
    COUNT(*) AS total_orders
FROM silver.orders o
JOIN silver.customers c
    ON o.customer_id = c.customer_id
WHERE o.order_status = 'COMPLETED'
GROUP BY
    o.order_date,
    c.country;
```

The warehouse optimizer determines the physical execution strategy, including scanning, partition pruning, join selection, data redistribution, and aggregation.

The engineer typically focuses on SQL, data modeling, workload management, and physical table design instead of explicitly managing application executors.

Depending on the platform, warehouses provide additional optimizations such as:

- Columnar storage and compression.
- Partition, block, or micro-partition pruning.
- Result and data caching.
- Materialized views and query rewriting.
- Automatic physical table optimization.
- Workload isolation and concurrency management.
- Integrated role-based access control.

### Execution model summary

| Area                        | Spark                                    | Trino                           | Warehouse                               |
| --------------------------- | ---------------------------------------- | ------------------------------- | --------------------------------------- |
| Scheduling unit             | Application, job, stage, task            | Query, stage, task, driver      | Query and distributed execution stages  |
| Execution style             | Stage-based DAG with pipelined operators | Distributed operator pipelines  | Platform-specific distributed execution |
| Fault recovery              | Task and stage recomputation             | Configurable query/task retries | Managed, platform-dependent             |
| Intermediate results        | Memory, local disk, shuffle storage      | Memory, spill, exchange storage | Managed shuffle and temporary storage   |
| Programming flexibility     | Very high                                | SQL-oriented                    | SQL-oriented, with extensions           |
| Initialization overhead     | Application-dependent                    | Generally low on a warm cluster | Depends on compute availability         |
| Control over infrastructure | High                                     | High                            | Lower                                   |

## 3. When is Spark preferable for large-scale transformations?

Spark is preferable when the workload resembles a distributed data engineering application rather than a conventional SQL query.

### 3.1 Processing multi-terabyte raw datasets

Consider an e-commerce platform generating:

| Source              | Daily volume |
| ------------------- | ------------ |
| Clickstream events  | 3 TB         |
| Application logs    | 1 TB         |
| Transactional CDC   | 500 GB       |
| External data feeds | 500 GB       |
| **Total**           | **5 TB/day** |

The pipeline must perform JSON parsing, schema validation, deduplication, joins, enrichment, anonymization, and data quality checks.

Spark is a strong candidate because it can perform these operations within a programmable distributed application.

### 3.2 Complex custom business logic

Suppose a financial institution must process millions of loan contracts involving repayment schedules, variable interest rates, penalties, restructuring, and delinquency calculations.

Some of these calculations may be difficult to express or maintain using SQL alone.

Spark allows developers to implement reusable processing libraries using Scala or Python.

Examples include:

- Financial amortization calculations.
- Complex event sequence analysis.
- Document and text processing.
- Custom fraud detection algorithms.
- Graph-based transformations.
- Machine learning feature generation.
- Rule-based enrichment frameworks.

However, use native Spark SQL and DataFrame functions before introducing Python UDFs, because native expressions generally provide better optimization opportunities and avoid unnecessary Python serialization overhead.

### 3.3 Streaming and CDC processing

Spark Structured Streaming is particularly useful when events must be continuously processed.

[data-warehouse-diagram:engine-choice-spark-cdc]

Spark can handle:

- Kafka offset management.
- Event-time processing.
- Watermarking.
- Stateful aggregations.
- Stream-to-stream joins.
- Deduplication.
- Checkpoint-based recovery.

Structured Streaming normally processes data through micro-batches, although other execution modes are available. End-to-end exactly-once behavior depends on the source, sink, processing logic, and commit guarantees.

For example, checkpointing alone does not make arbitrary external API calls or database side effects exactly-once.

### 3.4 Historical backfills

Suppose you must reprocess 500 TB of historical data following a business rule change.

Spark provides flexibility to:

1. Divide historical data into independent date ranges.
2. Process ranges using parallel Spark applications.
3. Use dedicated transient compute clusters.
4. Apply checkpointing and execution manifests.
5. Retry only failed partitions.
6. Reconcile results before publishing.
7. Use lower-cost interruptible instances for appropriate workloads.

This allows the backfill to run independently of production reporting compute.

[data-warehouse-diagram:engine-choice-spark-backfill]

### 3.5 Open table format maintenance

Spark is frequently used to maintain Apache Iceberg, Delta Lake, and Apache Hudi tables.

Typical maintenance operations include file compaction, data rewriting, clustering, snapshot expiration, orphan file cleanup, and large-scale upserts.

The precise maintenance operations available depend on the table format and engine integration.

[data-warehouse-diagram:engine-choice-spark-maintenance]

### 3.6 Production Spark implementation

A representative configuration might be:

```ini
spark.dynamicAllocation.enabled=true
spark.dynamicAllocation.minExecutors=5
spark.dynamicAllocation.maxExecutors=100

spark.executor.cores=4
spark.executor.memory=16g
spark.executor.memoryOverhead=4g

spark.sql.adaptive.enabled=true
spark.sql.adaptive.skewJoin.enabled=true
spark.sql.adaptive.coalescePartitions.enabled=true

spark.sql.shuffle.partitions=2000
```

These are illustrative starting values, not universal production settings. Dynamic allocation also requires an appropriate shuffle preservation mechanism.

| Production concern        | Mitigation                                    |
| ------------------------- | --------------------------------------------- |
| Data skew                 | AQE, salting, improved partitioning           |
| Excessive shuffles        | Broadcast joins, pre-aggregation              |
| Small files               | Compaction and controlled output partitioning |
| Executor OOM              | Memory sizing and partition tuning            |
| Driver OOM                | Avoid collecting large datasets               |
| Expensive Python UDFs     | Native expressions or vectorized alternatives |
| Unnecessary recomputation | Selective persistence                         |
| Idle infrastructure       | Autoscaling and transient clusters            |
| Job failures              | Retry policies and idempotent writes          |

**Choose Spark when transformation complexity, programmability, streaming capabilities, or failure recovery requirements justify a dedicated processing engine.**

## 4. When is Trino preferable for interactive analytics?

Trino is preferable when users need fast, ad hoc SQL access to large datasets, particularly when those datasets are distributed across multiple storage systems.

### 4.1 Querying a data lake without moving data

Suppose an organization stores 2 PB of historical data in S3 using Apache Iceberg.

A business analyst wants to investigate order activity over the previous seven days.

```sql
SELECT
    order_date,
    country,
    COUNT(*) AS order_count,
    SUM(order_amount) AS revenue
FROM iceberg.sales.orders
WHERE order_date >= CURRENT_DATE - INTERVAL '7' DAY
GROUP BY order_date, country
ORDER BY order_date;
```

Trino can use Iceberg metadata and eligible filters to avoid scanning unrelated files.

The advantages include:

- No mandatory ingestion into a separate warehouse.
- No need to start a dedicated Spark application for each query.
- Lower latency for appropriately selective queries.
- Direct access to historical datasets.
- Reduced data duplication.
- SQL access through JDBC, ODBC, notebooks, and BI tools.

The Iceberg connector also supports writes and table management operations, although capabilities depend on the table and catalog configuration.

### 4.2 Federated analytics

Consider data distributed across five systems.

| System     | Data                    |
| ---------- | ----------------------- |
| Iceberg    | Historical transactions |
| PostgreSQL | Customer information    |
| MySQL      | Product catalog         |
| Redshift   | Financial reporting     |
| Kafka      | Retained event records  |

Trino can expose these systems through catalogs and supported connectors.

```sql
SELECT
    c.customer_segment,
    p.product_category,
    SUM(t.amount) AS revenue
FROM iceberg.sales.transactions t
JOIN postgresql.crm.customers c
    ON t.customer_id = c.customer_id
JOIN mysql.catalog.products p
    ON t.product_id = p.product_id
WHERE t.transaction_date >= DATE '2026-12-01'
GROUP BY
    c.customer_segment,
    p.product_category;
```

This is particularly useful for exploratory analytics when consolidating every source into a warehouse is unnecessary.

However, federation is not free. Large cross-source joins can generate substantial network traffic and place pressure on operational databases.

For recurring production queries, I would replicate frequently accessed source tables into the lake or warehouse using CDC instead of repeatedly querying the operational database.

### 4.3 Interactive data exploration

Imagine a data analyst performs a sequence of queries:

| Query                              | Illustrative target latency |
| ---------------------------------- | --------------------------- |
| Explore customer segments          | 2–5 seconds                 |
| Filter transactions by country     | 3–10 seconds                |
| Investigate anomalies              | 5–15 seconds                |
| Compare monthly revenue            | 5–20 seconds                |
| Drill down into individual records | 1–5 seconds                 |

Trino can provide a responsive experience when the cluster is adequately sized and the underlying datasets are well organized.

These numbers are design targets, not guaranteed Trino performance.

A long-running Spark cluster with Spark SQL can also serve interactive queries. Therefore, Trino's advantage is primarily its SQL-serving architecture and execution characteristics, not an absolute inability of Spark to perform interactive analytics.

### 4.4 Production Trino architecture

Production configurations should include resource groups, query timeouts, memory limits, worker autoscaling, access policies, workload isolation, connector monitoring, and query auditing.

For example:

| Workload              | Maximum concurrent queries | Priority |
| --------------------- | -------------------------- | -------- |
| Production dashboards | 50                         | High     |
| Interactive analysts  | 30                         | Medium   |
| Ad hoc investigations | 10                         | Medium   |
| Large batch queries   | 3                          | Low      |

These are illustrative admission-control limits. Separate clusters may be preferable for workloads with significantly different latency and fault-tolerance requirements.

[data-warehouse-diagram:engine-choice-trino-production]

Trino's resource groups provide mechanisms for controlling query admission and resource usage.

### 4.5 When not to choose Trino

Trino would not normally be my first choice for continuous stateful streaming, complex procedural processing, ML training, or long-running transformations involving substantial custom application code.

However, SQL-based transformations, CTAS, INSERT, MERGE, and certain table maintenance workloads can be appropriate for Trino when its connectors support them.

**Choose Trino when low-latency SQL access, federated analytics, and direct querying of open storage are the primary requirements.**

## 5. When is warehouse-native SQL more efficient?

Warehouse-native SQL is generally preferable when the required data already resides inside the warehouse and the transformation can be expressed efficiently using SQL.

Moving data to an external processing engine introduces additional network, serialization, orchestration, and infrastructure overhead.

### 5.1 Transforming data already present in the warehouse

Suppose Redshift contains:

| Table     | Size        |
| --------- | ----------- |
| Orders    | 5 TB        |
| Customers | 200 GB      |
| Products  | 50 GB       |
| Payments  | 2 TB        |
| **Total** | **7.25 TB** |

You need to calculate customer lifetime value and daily revenue.

There are two possible approaches.

[data-warehouse-diagram:engine-choice-locality]

The second approach is generally simpler and may be significantly cheaper if the warehouse can perform the transformation efficiently.

```sql
CREATE TABLE gold.customer_lifetime_value AS
SELECT
    customer_id,
    COUNT(DISTINCT order_id) AS total_orders,
    SUM(order_amount) AS lifetime_value,
    MIN(order_date) AS first_order_date,
    MAX(order_date) AS last_order_date
FROM silver.orders
WHERE order_status = 'COMPLETED'
GROUP BY customer_id;
```

The lifetime_value example is a simplified historical sum of completed gross orders, not predicted customer lifetime profit or recognized accounting revenue. Validate unique order grain and complete non-null amounts in one currency before using SUM. There is no compelling reason to introduce Spark for this transformation unless benchmarking demonstrates a material advantage.

### 5.2 Incremental ELT processing

Modern cloud warehouses support SQL operations needed for many data engineering pipelines.

For example, an incremental upsert:

```sql
-- One deduplicated source row per key; non-null comparable versions required.
MERGE INTO silver.customers AS target
USING staging.customer_updates AS source
ON target.customer_id = source.customer_id
WHEN MATCHED AND source.source_sequence > target.source_sequence THEN
    UPDATE SET customer_name = source.customer_name, country = source.country,
               updated_at = source.updated_at, source_sequence = source.source_sequence
WHEN NOT MATCHED THEN
    INSERT (customer_id, customer_name, country, updated_at, source_sequence)
    VALUES (source.customer_id, source.customer_name, source.country,
            source.updated_at, source.source_sequence);
```

The revised upsert retains and compares source_sequence inside MERGE to prevent a stale update overwriting a newer customer. It requires one incoming row per key, non-null comparable source/target sequences, complete current-customer keys and coordinated writers under the selected warehouse isolation rules. Equal versions must have identical payloads; conflicting equal-version payloads are validation failures. This insert/update pattern does not handle hard deletes: retain sequenced tombstones or a last-seen version store when delete/recreate events are possible. Exact syntax and guarantees vary by warehouse.

Warehouse-native transformations are suitable for SCD Type 2 dimensions, fact-table construction, incremental aggregations, financial reconciliation, data quality validation, and dimensional modeling.

A framework such as dbt can manage SQL transformations, dependencies, tests, documentation, and incremental processing.

### 5.3 High-concurrency BI workloads

Consider an enterprise with:

- 2,000 business users.
- 150 concurrent dashboard queries during peak hours.
- 500 scheduled reports.
- Hundreds of recurring business metrics.
- Strict role-based data access requirements.

A cloud data warehouse may be the most operationally efficient serving platform.

It can provide managed capabilities for workload isolation, result caching, materialized views, data masking, access policies, automatic scaling, and query monitoring.

| Platform  | Workload isolation mechanism                                |
| --------- | ----------------------------------------------------------- |
| Redshift  | WLM, separate compute environments, concurrency scaling     |
| Snowflake | Independent virtual warehouses and multi-cluster warehouses |
| BigQuery  | Reservations, assignments, and slot capacity                |

These features allow transformation workloads to be isolated from business-critical reporting workloads, depending on platform configuration.

### 5.4 Repeated aggregations and reporting

Suppose a dashboard calculates daily revenue from a 10 TB transaction table every five minutes.

There are 288 refreshes per day.

If each refresh scans the full 10 TB, the cumulative logical scan volume becomes:

**288 scans × 10 TB = 2,880 TB/day.**

Instead, maintain an incremental aggregation table of 1 GB.

**288 scans × 1 GB = 288 GB/day.**

[data-warehouse-diagram:engine-choice-pre-aggregation]

Theoretical reduction in logical scan volume, assuming full scans and decimal storage units. Excludes aggregation refresh costs and caching.

Actual cost savings depend on the warehouse pricing model, caching, compression, pruning, and aggregation maintenance costs.

This optimization is also possible using Spark or Trino with materialized aggregate tables. However, warehouse-managed features may reduce implementation and maintenance effort.

### 5.5 Platform-specific optimization

| Platform  | Optimization techniques                                                                       |
| --------- | --------------------------------------------------------------------------------------------- |
| Redshift  | Distribution styles, sort keys, compression, materialized views, automatic table optimization |
| Snowflake | Micro-partition pruning, clustering, caching, warehouse sizing                                |
| BigQuery  | Partitioning, clustering, materialized views, slot reservations, BI Engine                    |

Warehouse-native SQL becomes particularly attractive when these optimizations significantly reduce the work required to answer recurring business queries.

**Choose warehouse-native SQL when data locality, SQL expressiveness, recurring analytics, integrated governance, and operational simplicity outweigh the need for a separate processing engine.**

## 6. How would you compare compute costs?

This is one of the most important considerations when selecting a processing engine.

There is no universal rule that Spark is cheaper than Trino or that Trino is cheaper than a cloud warehouse.

The comparison must account for the complete workload lifecycle, including infrastructure utilization, execution time, data movement, retries, and operational overhead.

### 6.1 Spark cost model

For self-managed or managed Spark clusters, the cost generally includes:

**Spark cost = compute + platform + storage + network + retries.**

For example, Spark on Amazon EMR may include EC2 compute charges, EMR service charges, EBS storage, and other associated AWS resources. EMR Serverless uses a different resource-consumption-based pricing model.

Suppose:

| Parameter                       | Value   |
| ------------------------------- | ------- |
| Worker nodes                    | 20      |
| Combined hourly cost per worker | $0.80   |
| Execution duration              | 2 hours |
| Runs per day                    | 4       |
| Days per month                  | 30      |

Cost per execution:

**20 workers × $0.80/hour × 2 hours = $32/run.**

Monthly worker compute cost:

**$32/run × 4 runs/day × 30 days = $3,840/month.**

This excludes the driver, provisioning overhead, storage, and networking unless those costs are separately included in the assumptions.

Spark becomes economically attractive when resources are allocated only for the duration of the workload and utilization remains high.

### 6.2 Trino cost model

Trino itself is open-source software. However, running a production Trino service requires infrastructure.

Typical expenses include:

- Coordinator and worker compute.
- Kubernetes or managed platform charges.
- Object storage requests.
- External exchange storage.
- Network transfers.
- Monitoring and engineering support.
- Idle cluster capacity.

Suppose a Trino cluster has 10 workers, each costing $0.60 per hour, and remains active continuously.

**10 workers × $0.60/hour × 24 hours/day × 30 days**

Monthly worker compute cost:

**= $4,320/month.**

If an equivalent cluster runs for only 12 hours per day:

**10 workers × $0.60/hour × 12 hours/day × 30 days = $2,160/month.**

In this simplified example, reducing operating hours halves worker infrastructure costs. In reality, scale-down must preserve availability and account for startup times, minimum capacity, and running queries.

Trino's economics are strongest when a shared cluster serves enough queries to justify its operating cost.

### 6.3 Cloud data warehouse cost model

Different warehouses have different pricing dimensions.

| Warehouse            | Main compute pricing dimensions                   |
| -------------------- | ------------------------------------------------- |
| Redshift Provisioned | Node-hours                                        |
| Redshift Serverless  | RPU-hours                                         |
| Snowflake            | Credits consumed by compute and other services    |
| BigQuery On-demand   | Billable bytes processed                          |
| BigQuery Capacity    | Slot capacity and applicable usage or commitments |

For BigQuery on-demand:

**On-demand query cost = billable TiB × price per TiB.**

For Snowflake virtual warehouse compute:

**Virtual warehouse cost = credits consumed × price per credit.**

For Redshift Serverless:

**Serverless compute cost = RPU-hours consumed × RPU-hour rate.**

Actual charges depend on regions, editions, contracts, minimum billing durations, and additional platform services. BigQuery supports both data-volume-based and capacity-based query billing.

### 6.4 Compare costs for the same workload

Assume a daily 10 TiB transformation must finish within two hours.

The following are hypothetical benchmark results, not vendor performance claims or live pricing.

| Metric                      | Spark  | Trino  | BigQuery on-demand |
| --------------------------- | ------ | ------ | ------------------ |
| Workers                     | 20     | 20     | Managed            |
| Assumed worker-hour rate    | $0.80  | $0.80  | N/A                |
| Execution time              | 60 min | 45 min | 30 min             |
| Billable scan volume        | N/A    | N/A    | 10 TiB             |
| Assumed price per TiB       | N/A    | N/A    | $6.25              |
| Illustrative execution cost | $16    | $12    | $62.50             |
| Meets two-hour SLA          | Yes    | Yes    | Yes                |

[data-warehouse-diagram:engine-choice-benchmark]

Hypothetical comparison excluding idle compute, storage, coordinator costs, networking, and platform overhead.

Although Trino appears cheapest in this example, that conclusion can change completely if:

- Trino must remain active for 24 hours to execute one daily workload.
- Spark uses lower-cost Spot Instances.
- BigQuery partition pruning reduces billable data from 10 TiB to 500 GiB.
- The warehouse has already purchased capacity that would otherwise remain unused.
- Trino repeatedly fails due to insufficient memory.
- Spark requires expensive transfers between the warehouse and object storage.

At the hypothetical $6.25/TiB rate, 500 GiB is 500/1024 TiB and costs about $3.05. A separate 0.5 TiB example costs about $3.13. GiB and decimal GB must not be interchanged in the pricing calculation.

Therefore, engine-level pricing alone is not sufficient.

### 6.5 Interactive compute cost calculator

The following calculator illustrates how execution duration, utilization, and scan volume influence monthly compute costs.

[data-warehouse-diagram:engine-choice-monthly-cost]

The displayed monthly totals are consistent with the following inferred illustrative assumptions: Spark uses twenty workers at $0.80/worker-hour for one hour, four runs/day ($1,920/month); Trino uses ten workers at $0.60 for twenty-four hours/day ($4,320/month); BigQuery processes ten billable TiB at a hypothetical $6.25/TiB, four runs/day ($7,500/month). Assume thirty days, sufficient capacity and no additional charges. The earlier Spark worked example uses two hours/run and therefore costs $3,840/month instead. These are scenario estimates, not measured benchmarks or current vendor prices.

### 6.6 Cost-performance benchmarking strategy

I would benchmark the engines using representative production workloads.

| Benchmark category     | Example workload                 |
| ---------------------- | -------------------------------- |
| Large scans            | Scan 1 TB of transaction data    |
| Selective queries      | Read a seven-day partition       |
| Small joins            | Join facts with small dimensions |
| Large joins            | Join two multi-terabyte tables   |
| Aggregations           | GROUP BY high-cardinality keys   |
| Incremental processing | Apply 10 million CDC records     |
| Concurrency            | Execute 100 simultaneous queries |
| Failure recovery       | Introduce a worker failure       |
| Backfill               | Reprocess one year of history    |

The evaluation metrics should include:

| Metric                        | Purpose                          |
| ----------------------------- | -------------------------------- |
| P50 and P95 query latency     | User experience                  |
| End-to-end execution duration | Batch SLA compliance             |
| Cost per successful execution | Processing economics             |
| Cost per TB processed         | Normalized processing cost       |
| Cost per 1,000 queries        | Interactive analytics efficiency |
| CPU utilization               | Compute efficiency               |
| Memory utilization            | Resource pressure                |
| Shuffle bytes                 | Data redistribution overhead     |
| Spill bytes                   | Memory insufficiency             |
| Queue time                    | Capacity and concurrency         |
| Failure and retry rate        | Reliability                      |
| Idle compute percentage       | Infrastructure waste             |
| Data freshness                | End-to-end business SLA          |

For a fair benchmark, use equivalent input data, business logic, result correctness requirements, compression, concurrency, and SLA targets. Measure both warm-cache and cold-cache execution separately.

Also compare two scenarios: equivalent physical storage layouts to isolate engine differences, and independently optimized layouts to measure the best achievable production economics.

[data-warehouse-diagram:engine-choice-benchmark-method]

### 6.7 Total cost of ownership

The final decision must consider more than direct compute expenses.

**TCO = compute + storage + data transfer + engineering + operations + failure recovery.**

For instance:

| Monthly expense               | Self-managed engine | Managed warehouse |
| ----------------------------- | ------------------- | ----------------- |
| Compute                       | $5,000              | $9,000            |
| Infrastructure and networking | $1,000              | $500              |
| Allocated engineering cost    | $8,000              | $2,000            |
| Monitoring and operations     | $2,000              | $500              |
| **Total**                     | **$16,000**         | **$12,000**       |

Even though the warehouse has higher direct compute costs, it has lower total cost in this hypothetical example.

[data-warehouse-diagram:engine-choice-tco]

Conversely, a company with an established Spark and Trino platform and experienced engineering teams may achieve substantially lower incremental processing costs through open-source engines.

**The objective is to minimize cost per successful business outcome while meeting performance, reliability, freshness, and governance SLAs.**

## 7. Can Spark, Trino, and a cloud data warehouse coexist within a single architecture?

Yes. In fact, using all three can be an effective enterprise architecture when there are distinct data engineering, exploratory analytics, and business reporting requirements.

The key is to establish clear responsibilities and avoid unnecessary duplication of processing logic.

### 7.1 Modern enterprise lakehouse architecture

Example multi-engine architecture using a shared open table format and selectively materialized warehouse data marts.

[data-warehouse-diagram:engine-choice-coexist]

### 7.2 Responsibility of each engine

| Processing requirement               | Responsible engine |
| ------------------------------------ | ------------------ |
| Raw data ingestion transformations   | Spark              |
| Streaming Kafka events               | Spark              |
| CDC deduplication and processing     | Spark              |
| JSON parsing and standardization     | Spark              |
| Complex business transformations     | Spark or warehouse |
| Historical backfills                 | Spark              |
| Iceberg file compaction              | Spark              |
| Interactive data lake exploration    | Trino              |
| Federated SQL queries                | Trino              |
| Historical investigations            | Trino              |
| Business dashboards                  | Warehouse          |
| Financial reporting                  | Warehouse          |
| Dimensional data marts               | Warehouse          |
| Warehouse-native incremental ELT     | Warehouse          |
| Machine learning feature engineering | Spark              |

This is a default responsibility model, not a strict technical limitation of each engine.

## 8. End-to-end production example: Financial services data platform

Consider a lending and asset financing company processing loan contracts, customer transactions, repayment schedules, collections, and financial events.

### 8.1 Business requirements

| Requirement                 | Scale or SLA                                      |
| --------------------------- | ------------------------------------------------- |
| Historical data             | 500 TB                                            |
| Daily ingestion             | 5 TB                                              |
| CDC ingestion               | 50,000 events/second at peak                      |
| Operational data freshness  | Under 5 minutes                                   |
| Executive dashboard latency | Under 3 seconds at P95                            |
| Exploratory query latency   | Under 15 seconds at P95 for defined query classes |
| Historical retention        | 7 years                                           |
| Financial reconciliation    | Daily                                             |
| Concurrent business users   | 200                                               |

These are illustrative design requirements. They would need to be validated against actual data volumes, query patterns, and infrastructure benchmarks.

### Step 1: Ingest operational data

Use Debezium and Kafka to capture changes from transactional databases.

[data-warehouse-diagram:engine-choice-financial-ingest]

Preserve source transaction sequence information, operation type, event time, ingestion time, and primary keys.

This supports auditing, replay, and recovery.

### Step 2: Use Spark for Silver transformations

Spark processes raw events and creates standardized datasets.

[data-warehouse-diagram:engine-choice-silver]

Processing includes schema validation, deduplication, out-of-order CDC handling, PII protection, currency standardization, and data quality checks.

Write cleaned results into Iceberg tables.

### Step 3: Use Trino for exploratory analytics

A risk analyst investigates customer repayment behavior over several years.

```sql
SELECT COALESCE(c.customer_segment, 'UNKNOWN') AS customer_segment,
       COUNT(*) AS payment_count,
       CASE WHEN COUNT(*) = COUNT(p.payment_amount)
            THEN SUM(p.payment_amount) END AS total_payment,
       COUNT(*) - COUNT(p.payment_amount) AS missing_amount_rows,
       SUM(CASE WHEN c.customer_id IS NULL OR c.customer_segment IS NULL THEN 1 ELSE 0 END)
           AS unknown_attribution_rows
FROM iceberg.silver.payments p
LEFT JOIN iceberg.silver.customers c ON p.customer_id = c.customer_id
WHERE p.payment_date >= DATE '2025-01-01' AND p.reporting_currency = 'INR'
GROUP BY COALESCE(c.customer_segment, 'UNKNOWN');
```

The revised payment query retains unmatched/unknown customer segments and exposes missing amounts instead of silently dropping those records or summing only known values. It assumes one payment row per ID, one current customer row per global key and normalized reporting_currency; the illustrated report is INR only. For historical customer segmentation, use stored version keys or a point-in-time relationship rather than this current-state join. Trino queries the historical lakehouse tables directly.

There is no requirement to replicate the complete seven-year dataset into the warehouse solely for occasional investigations.

[data-warehouse-diagram:engine-choice-lake-query]

### Step 4: Publish selected data into the warehouse

Load frequently accessed facts, dimensions, and aggregate tables into Redshift, Snowflake, or BigQuery.

```text
dim_customer
dim_loan_product
dim_date

fact_loan_contract
fact_payment
fact_delinquency

agg_daily_collections
agg_monthly_revenue
agg_portfolio_risk
```

The warehouse may hold only the recent detailed data and business aggregates needed for reporting.

[data-warehouse-diagram:engine-choice-warehouse-publish]

For example:

| Dataset                    | Lakehouse      | Warehouse                    |
| -------------------------- | -------------- | ---------------------------- |
| Raw historical events      | 7 years        | Not required                 |
| Detailed transactions      | 7 years        | 12 months                    |
| Customer dimensions        | Full history   | Reporting-required history   |
| Daily financial aggregates | Full history   | 7 years                      |
| ML features                | As required    | Only if needed for reporting |
| Audit records              | Full retention | Selected records             |

### Step 5: Use warehouse-native SQL for financial reporting

```sql
SELECT report_date, loan_product, reporting_currency,
       CASE WHEN COUNT(*) = COUNT(outstanding_principal)
            THEN SUM(outstanding_principal) END AS outstanding_balance,
       CASE WHEN COUNT(*) = COUNT(past_due_amount)
            THEN SUM(past_due_amount) END AS total_past_due,
       CASE WHEN COUNT(*) = COUNT(collection_amount)
            THEN SUM(collection_amount) END AS total_collections,
       COUNT(*) - COUNT(outstanding_principal) AS missing_principal_rows,
       COUNT(*) - COUNT(past_due_amount) AS missing_past_due_rows,
       COUNT(*) - COUNT(collection_amount) AS missing_collection_rows
FROM fact_loan_portfolio_daily
WHERE report_date = DATE '2026-12-01' AND reporting_currency = 'INR'
GROUP BY report_date, loan_product, reporting_currency;
```

The revised financial query scopes a normalized reporting currency and exposes missing principal, past-due and collection components; an unknown component suppresses that measure rather than becoming a partial total. Validate loan/product/date grain, a complete approved daily snapshot and the reporting definition before publication. The warehouse serves business users through optimized tables, managed security policies, and dedicated reporting compute.

[data-warehouse-diagram:engine-choice-financial-report]

### Step 6: Orchestrate processing through Airflow

Airflow manages dependencies and batch processing. Long-running streaming applications should generally have their own lifecycle management rather than being repeatedly launched as ordinary scheduled batch tasks.

[data-warehouse-diagram:engine-choice-airflow]

## 9. Production challenges in a multi-engine architecture

Using three engines provides flexibility but also creates additional complexity.

### 9.1 Maintaining a single source of truth

One of the biggest risks is implementing the same business metric independently in Spark, Trino, and the warehouse.

For example:

| Engine    | Definition of revenue          |
| --------- | ------------------------------ |
| Spark     | Total completed orders         |
| Trino     | Total orders excluding refunds |
| Warehouse | Total settled payments         |

All three could produce different values while reporting the same metric name.

The solution is to define a canonical business metric specification containing the formula, source datasets, grain, filters, currency rules, effective dates, and ownership.

Where practical, calculate the canonical metric once and expose it to multiple engines.

[data-warehouse-diagram:engine-choice-canonical]

### 9.2 Shared catalog and metadata management

Spark and Trino can access the same Iceberg tables using a compatible shared catalog.

[data-warehouse-diagram:engine-choice-shared-catalog]

Both engines must use consistent table metadata, compatible file formats, compatible Iceberg features, and appropriate access permissions.

Do not configure independent catalogs to manage the same table location without a supported coordination mechanism. Doing so can create inconsistent metadata and potentially compromise table correctness.

### 9.3 Concurrent writes

Suppose:

- Spark processes CDC updates.
- Trino executes a MERGE statement.
- A maintenance job compacts data files.
- The warehouse reads the table.

Iceberg's snapshot and commit mechanisms help manage concurrent access, but overlapping modifications can still result in commit conflicts.

A recommended approach is to establish explicit write ownership.

| Dataset                | Authorized writer | Readers                 |
| ---------------------- | ----------------- | ----------------------- |
| Bronze events          | Spark ingestion   | Spark, Trino            |
| Silver customers       | Spark CDC         | Spark, Trino, warehouse |
| Silver transactions    | Spark ETL         | Spark, Trino, warehouse |
| Gold warehouse marts   | Warehouse ELT     | BI applications         |
| Analyst sandbox tables | Trino             | Analysts                |

Multiple writers are technically possible in compatible configurations, but a single designated writer per critical dataset often simplifies reliability, debugging, and operational ownership.

[data-warehouse-diagram:engine-choice-writers]

### 9.4 Cross-engine data consistency

Suppose the lakehouse has published snapshot 105, but the warehouse only contains data through snapshot 103.

Both systems may be internally consistent, yet they return different business results because their freshness differs.

Maintain a processing manifest.

```text
dataset_name
source_snapshot_id
target_version
source_high_watermark
processing_status
record_count
checksum
published_at
```

Example:

| Dataset   | Iceberg snapshot | Warehouse applied snapshot | Status       |
| --------- | ---------------- | -------------------------- | ------------ |
| Customers | 105              | 105                        | Synchronized |
| Payments  | 220              | 218                        | Lagging      |
| Loans     | 310              | 310                        | Synchronized |

The reporting layer should publish data only after the required consistency and validation checks are complete.

[data-warehouse-diagram:engine-choice-publication]

Iceberg snapshot IDs are opaque identifiers, not ordered sequence counters: numeric subtraction does not measure lag. Bind each ID to its catalog/table identity and track ancestry, the source high-watermark and published release version. A snapshot identifies one table version; a consistent multi-table report needs an approved vector of table versions and an additional publication/orchestration mechanism.

### 9.5 SQL and data type differences

Spark, Trino, Redshift, Snowflake, and BigQuery do not implement every SQL expression with identical semantics.

Potential differences include:

| Area                     | Potential problem                            |
| ------------------------ | -------------------------------------------- |
| Decimal precision        | Different overflow or rounding behavior      |
| Timestamp semantics      | Time zone conversion differences             |
| NULL handling            | Different function behavior                  |
| Integer division         | Different result types                       |
| Arrays and maps          | Different syntax and type support            |
| JSON processing          | Engine-specific functions                    |
| Approximate aggregations | Different algorithms and error bounds        |
| MERGE                    | Different matching and transaction semantics |
| String comparison        | Collation and case sensitivity               |
| Date calculations        | Different interval syntax                    |

Production pipelines should include cross-engine compatibility tests using representative datasets, edge cases, and financial reconciliation checks.

### 9.6 Workload isolation

Spark backfills and Trino exploration must not degrade production reporting.

[data-warehouse-diagram:engine-choice-isolation]

Even with separate compute pools, shared object storage, catalogs, networking, and source databases can become bottlenecks. These shared dependencies must also be monitored.

### 9.7 Security and governance

A masking or row-level access policy implemented inside a warehouse does not automatically protect the underlying Iceberg files accessed through Spark or Trino.

A common governance strategy should address:

- Identity federation and role management.
- Table-level and column-level authorization.
- Tenant-level data isolation.
- PII masking and tokenization.
- Encryption at rest and in transit.
- Catalog permissions.
- Object storage access restrictions.
- Audit logging and data lineage.
- Retention and deletion policies.

Users should not have direct object storage permissions that allow them to bypass engine-level security controls.

[data-warehouse-diagram:engine-choice-governance]

### 9.8 Data observability

Each engine exposes different operational metrics.

| Engine    | Monitoring sources                                               |
| --------- | ---------------------------------------------------------------- |
| Spark     | Spark UI, History Server, event logs, streaming progress metrics |
| Trino     | Query UI, JMX, OpenMetrics, event listeners                      |
| Redshift  | SYS monitoring views, CloudWatch                                 |
| Snowflake | QUERY_HISTORY, WAREHOUSE_METERING_HISTORY                        |
| BigQuery  | INFORMATION_SCHEMA.JOBS, reservation and slot metrics            |
| Iceberg   | Snapshots, manifests, file and partition metadata                |
| Airflow   | DAG execution logs, task metrics, SLA monitoring                 |

Centralize these signals into a common monitoring platform.

Important alerts include data freshness violations, failed commits, excessive query queuing, worker memory pressure, increasing small-file counts, CDC lag, cost anomalies, and financial reconciliation failures.

[data-warehouse-diagram:engine-choice-observability]

## 10. How would I decide which engine should execute a particular workload?

[data-warehouse-diagram:engine-choice-selection]

Start with workload type, data location, custom-code requirements and latency/concurrency targets. A complex streaming or programmable backfill workload suggests Spark; interactive cross-source SQL suggests Trino; recurring SQL over warehouse-resident data suggests native warehouse execution. Confirm feature support and choose from measured correctness, performance, utilization and total cost.

## 11. Practical workload selection matrix

| Scenario                                        | Preferred starting point           | Reason                                         |
| ----------------------------------------------- | ---------------------------------- | ---------------------------------------------- |
| Process 10 TB of raw JSON daily                 | Spark                              | Complex parsing and transformation             |
| Parse unstructured documents                    | Spark                              | Programmable distributed processing            |
| Process Kafka events continuously               | Spark                              | Stateful stream processing                     |
| Generate ML training features                   | Spark                              | Data engineering and ML ecosystem              |
| Compact thousands of Iceberg files              | Spark                              | Distributed file rewriting                     |
| Backfill 500 TB of historical data              | Spark                              | Flexible scalable batch execution              |
| Query seven years of Iceberg data               | Trino                              | Direct SQL access to object storage            |
| Join PostgreSQL and Iceberg tables              | Trino                              | Federated query support                        |
| Perform ad hoc investigation                    | Trino                              | Interactive SQL execution                      |
| Create a SQL aggregate in Iceberg               | Trino or Spark                     | Depends on connector capabilities and workload |
| Serve hundreds of business dashboards           | Warehouse                          | Managed analytical serving                     |
| Build fact and dimension tables inside Redshift | Redshift SQL                       | Data locality                                  |
| Execute incremental Snowflake transformations   | Snowflake SQL                      | Avoid external data movement                   |
| Aggregate native BigQuery tables                | BigQuery SQL                       | Managed execution and pruning                  |
| Implement SCD Type 2                            | Spark or warehouse                 | Depends on data location and update volume     |
| Join two 50 TB tables                           | Benchmark all applicable engines   | Volume alone cannot determine the winner       |
| Perform financial reconciliation                | Warehouse or Spark                 | Depends on data location and complexity        |
| Query archived data infrequently                | Trino or warehouse external tables | Avoid unnecessary native storage duplication   |

## 12. Common architectural mistakes

| Mistake                                                         | Better approach                                                  |
| --------------------------------------------------------------- | ---------------------------------------------------------------- |
| Using Spark for every transformation                            | Use native SQL when data already resides in the warehouse        |
| Using Trino for all batch workloads                             | Evaluate transformation complexity and failure recovery          |
| Loading the entire data lake into the warehouse                 | Materialize only frequently consumed datasets                    |
| Keeping Spark clusters running continuously                     | Use autoscaling or transient compute where appropriate           |
| Running expensive backfills on interactive Trino clusters       | Isolate batch and interactive workloads                          |
| Allowing every engine to write every table                      | Define dataset-level write ownership                             |
| Maintaining separate metric definitions                         | Establish a canonical semantic layer                             |
| Comparing only hourly infrastructure prices                     | Measure cost per successful workload and total cost              |
| Assuming open table formats guarantee complete interoperability | Validate supported features and connector compatibility          |
| Introducing all three engines unnecessarily                     | Start with the simplest architecture that satisfies requirements |

## 13. Would I always use all three engines?

No. Introducing an additional engine increases infrastructure management, security configuration, monitoring, deployment complexity, and the number of failure scenarios.

There are four common architecture patterns.

| Architecture              | Suitable for                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------ |
| Warehouse only            | SQL-based analytics with limited custom processing                                   |
| Spark + warehouse         | Complex ingestion and ETL with managed BI                                            |
| Spark + Trino + lakehouse | Open-data architecture without a dedicated native warehouse                          |
| Spark + Trino + warehouse | Large enterprises with distinct engineering, exploration, and reporting requirements |

For example, if a company processes 200 GB per day and all its transformations can be implemented efficiently using Snowflake SQL, introducing Spark and Trino may create more problems than it solves.

Conversely, an enterprise processing petabytes of historical data, stateful CDC streams, and multi-source analytical queries may benefit considerably from a multi-engine architecture.

The architecture should be driven by measurable requirements, not by the desire to include more technologies.

[data-warehouse-diagram:engine-choice-simplicity]

## 14. Interview-ready answer

> I would choose between Spark, Trino, and a cloud data warehouse based on workload characteristics, data location, latency requirements, transformation complexity, concurrency, and total cost of ownership.
>
> Spark is a general-purpose distributed processing engine that executes applications using DAGs, stages, and tasks. I would use it for large-scale ETL, complex transformations, streaming CDC processing, machine learning, historical backfills, and open table format maintenance. Its programmability and fault-recovery mechanisms make it suitable for complex data engineering workloads.
>
> Trino is a distributed SQL query engine that uses pipelined execution. I would choose it for interactive analytics, federated queries, and querying Iceberg or other supported datasets directly from object storage without unnecessarily moving data into a warehouse. Trino can also execute SQL-based batch transformations when configured appropriately.
>
> I would prefer warehouse-native SQL when data already resides inside Redshift, Snowflake, or BigQuery and the transformation can be expressed efficiently using SQL. This avoids unnecessary data movement and takes advantage of native storage optimizations, caching, workload management, governance, and materialized views.
>
> To compare costs, I would benchmark representative workloads and measure execution time, P95 latency, cost per successful execution, data scanned, resource utilization, failure recovery, and operational overhead. I would not assume that any single engine is universally cheaper.
>
> All three engines can coexist within a modern lakehouse architecture. Spark can process raw and streaming data into Iceberg tables, Trino can provide direct interactive access to the lakehouse, and a cloud data warehouse can serve curated business marts and production dashboards. I would maintain shared metadata, canonical business definitions, write ownership, workload isolation, centralized governance, and end-to-end observability.
>
> Ultimately, my objective would be to select the most appropriate execution engine for each workload while minimizing unnecessary data movement, duplicated processing, operational complexity, and overall cost.

## 15. Final summary

[data-warehouse-diagram:engine-choice-summary]

The most important principle for a senior data engineer is:

**Move computation closer to the data, select the engine according to the workload, minimize unnecessary data movement, and optimize for total cost per successful business outcome rather than individual engine performance.**

### Official references

- [Spark cluster execution](https://spark.apache.org/docs/latest/cluster-overview.html)
- [Trino execution concepts](https://trino.io/docs/current/overview/concepts.html)
- [Trino fault-tolerant execution](https://trino.io/docs/current/admin/fault-tolerant-execution.html)
- [Trino Iceberg connector](https://trino.io/docs/current/connector/iceberg.html)

Examples, configurations, latency targets and prices are illustrative. These snippets have not been executed against a live Spark cluster, Trino service or warehouse; validate the installed versions, physical schemas, connector capabilities and publication controls for an actual deployment.
