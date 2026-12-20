# Can you explain the internal architecture of Amazon Redshift?

Amazon Redshift is a fully managed, distributed, columnar data warehouse designed to execute analytical queries over large volumes of structured and semi-structured data.

Its architecture is based on **Massively Parallel Processing (MPP)**, where data and computational workloads are distributed across multiple processing units. Rather than relying on a single database server to execute an entire query, Redshift divides the query into smaller operations that can execute simultaneously.

The fundamental architectural components are:

- Leader node
- Compute nodes
- Node slices
- Distributed columnar storage
- High-speed inter-node communication
- Query optimizer and distributed execution engine
- Workload management (WLM)

## 1. High-level architecture of Amazon Redshift

[data-warehouse-diagram:redshift-internal-mpp-architecture]

Redshift follows a shared-nothing MPP execution model: individual processing units operate on assigned portions of data using their allocated computational resources.

Modern Redshift configurations using managed storage separate persistent storage capacity from compute capacity. This allows storage to grow without requiring a proportional increase in compute resources.

Redshift Serverless abstracts much of the cluster infrastructure, but the underlying distributed analytical execution principles remain similar.

The architecture is described in the official [AWS Redshift system architecture documentation](https://docs.aws.amazon.com/redshift/latest/dg/c_high_level_system_architecture.html).

## 2. What are the responsibilities of the leader node?

The leader node is the central coordinator of the Redshift cluster. It is responsible for managing client connections, determining how queries should be executed, coordinating distributed processing, and returning results.

It is conceptually similar to the Spark Driver or Trino Coordinator.

### 2.1 Client communication

Applications establish connections to the Redshift endpoint rather than connecting independently to compute nodes.

Examples of clients include:

- Tableau and Power BI
- JDBC and ODBC applications
- Python database clients
- Airflow pipelines
- Redshift Query Editor
- dbt transformation jobs

When a client submits:

```sql
SELECT department_id, SUM(salary)
FROM employees
GROUP BY department_id;
```

The leader node receives the SQL statement and coordinates its execution.

The application does not need to know which compute nodes contain the employee records.

### 2.2 SQL parsing and semantic validation

The leader node processes the SQL statement and validates properties such as:

- SQL syntax.
- Existence of tables and columns.
- Data type compatibility.
- User permissions.
- Function definitions.
- Aggregation and grouping rules.

For example:

```sql
SELECT invalid_column
FROM employees;
```

The statement fails during validation because the referenced column does not exist.

### 2.3 Query optimization

The leader node determines an efficient execution strategy using the query optimizer.

The optimizer considers:

- Table statistics.
- Estimated row counts.
- Join cardinality.
- Distribution keys.
- Sort keys.
- Join order.
- Network transfer requirements.
- Filtering opportunities.
- Aggregation strategies.

Consider:

```sql
SELECT c.country, SUM(o.amount)
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
WHERE o.order_date >= '2026-01-01'
GROUP BY c.country;
```

The optimizer must determine whether to:

- Filter the orders before joining.
- Broadcast the customer table.
- Redistribute one or both tables.
- Perform a collocated join.
- Perform partial aggregation on compute nodes.
- Consolidate aggregated results.

The chosen strategy becomes the physical execution plan.

### 2.4 Query compilation

Redshift generates executable code for portions of the query execution plan.

Instead of interpreting every SQL operation repeatedly for every row, Redshift uses optimized compiled execution code.

This can improve:

- CPU utilization.
- Expression evaluation.
- Filtering performance.
- Join performance.
- Aggregation throughput.

Compiled code can also be reused where applicable, reducing compilation overhead for subsequent executions.

### 2.5 Distributed workload coordination

The leader node coordinates which execution operations are performed across compute nodes and slices.

For example, assume a table contains one billion records distributed evenly across four compute nodes.

| Compute node | Assigned records |
| ------------ | ---------------- |
| Node 1       | 250 million      |
| Node 2       | 250 million      |
| Node 3       | 250 million      |
| Node 4       | 250 million      |
| **Total**    | **1 billion**    |

Each compute node processes its assigned data concurrently.

### 2.6 Final result processing

The leader node receives outputs from distributed processing and performs any remaining operations, such as:

- Final aggregation.
- Merging sorted results.
- Applying certain global limits.
- Preparing the result set.
- Returning results to the client.

### 2.7 Leader-only queries

Not every query requires distributed processing.

For example:

```sql
SELECT 10 + 20;
```

A query that does not require accessing user tables on compute nodes can execute entirely on the leader node.

Some Redshift SQL functions are specifically restricted to leader-node execution.

### Can the leader node become a bottleneck?

Yes. Although the compute nodes handle most data-intensive work, the leader can become a bottleneck when there are:

- Extremely large result sets.
- Expensive final sorting operations.
- Complex query planning requirements.
- Large intermediate results transferred to the leader.
- Heavy concurrent client workloads.

For example:

```sql
SELECT *
FROM fact_transactions;
```

Returning hundreds of millions of records to a client introduces significant result processing and network overhead.

For bulk data extraction, a better approach is often:

```sql
UNLOAD ('SELECT * FROM fact_transactions')
TO 's3://warehouse-exports/transactions/'
IAM_ROLE default
FORMAT AS PARQUET
PARALLEL ON;
```

This allows distributed workers to export data directly to Amazon S3 instead of funneling the entire result through a client connection.

## 3. What are the responsibilities of compute nodes?

Compute nodes are the distributed processing workers of Amazon Redshift.

They perform most of the computationally expensive operations required by analytical queries.

Each compute node has computational resources such as CPU, memory, local storage or cache, and network connectivity.

### 3.1 Data scanning

Compute nodes read the relevant columnar data blocks.

Consider:

```sql
SELECT SUM(transaction_amount)
FROM fact_transactions
WHERE transaction_date = '2026-12-01';
```

Compute nodes primarily need to access:

```text
transaction_amount
transaction_date
```

They do not need to scan unrelated columns such as customer name, address, or phone number.

This columnar access pattern reduces unnecessary I/O.

Redshift also uses block-level minimum and maximum metadata, commonly called zone maps, to skip irrelevant blocks when possible.

### 3.2 Filtering

Each compute node applies the relevant predicates to its portion of data.

| Node      | Input rows    | Rows after filtering |
| --------- | ------------- | -------------------- |
| Node 1    | 250 million   | 2 million            |
| Node 2    | 250 million   | 3 million            |
| Node 3    | 250 million   | 2.5 million          |
| Node 4    | 250 million   | 2.5 million          |
| **Total** | **1 billion** | **10 million**       |

Filtering before subsequent operations can substantially reduce memory consumption, network traffic, and processing requirements.

### 3.3 Join processing

Compute nodes execute distributed join operations, including:

- Hash joins.
- Merge joins.
- Nested-loop joins.

When matching records already reside on the same slices, compute nodes can join the records locally without redistributing those rows across the network.

Otherwise, the execution engine may broadcast or redistribute data.

### 3.4 Partial aggregation

Suppose the query is:

```sql
SELECT SUM(amount)
FROM transactions;
```

Each compute node can calculate a partial sum instead of transferring every transaction to the leader.

| Illustrative compute node | Partial sum |
| --- | --- |
| 1 | $250 million |
| 2 | $300 million |
| 3 | $200 million |
| 4 | $250 million |
| Final aggregate | $1 billion |

The partial sums combine as 250M + 300M + 200M + 250M = 1B.

The final aggregation can be calculated from a few intermediate values rather than a billion individual records.

### 3.5 Other compute node responsibilities

Compute nodes also perform distributed sorting, window functions, data compression and decompression, intermediate result processing, data loading, and data modification operations.

With managed storage, they also retrieve blocks from persistent storage and use local SSD caching to accelerate frequently accessed data.

## 4. What are node slices?

A node slice is a logical parallel processing unit within a Redshift compute node.

A compute node is divided into multiple slices, with each slice having access to an allocated portion of the node's computational resources.

Slices are the fundamental units of parallel processing in Redshift.

### 4.1 Relationship between clusters, nodes, and slices

Consider an illustrative cluster with:

```text
Compute nodes   = 4
Slices per node = 4
```

Therefore:

**Total slices = 4 nodes × 4 slices per node = 16.**

[data-warehouse-diagram:redshift-node-slice-hierarchy]

Under perfectly balanced distribution:

**Balanced rows per slice = 1,000,000,000 / 16 = 62,500,000.**

Each slice processes approximately 62.5 million records.

Actual slice counts depend on the provisioned node configuration and resize history. A slice is not necessarily equivalent to a single physical CPU core. The diagram describes a multi-node provisioned cluster; a single-node configuration combines leader and compute responsibilities.

### 4.2 Why are slices important?

Slices enable parallel:

- Data ingestion.
- Columnar scans.
- Filtering.
- Joins.
- Aggregation.
- Sorting.
- Data redistribution.

More slices can provide greater parallel processing capacity, provided that the workload is balanced and other resources are not bottlenecks.

### 4.3 Impact of uneven slice utilization

Suppose one billion records are distributed across four slices.

| Slice | Balanced example | Skewed example |
| --- | --- | --- |
| 0 | 250 million rows | 100 million rows |
| 1 | 250 million rows | 100 million rows |
| 2 | 250 million rows | 100 million rows |
| 3 | 250 million rows | 700 million rows |

Both scenarios contain one billion records, but the second has a significant processing imbalance.

In the second scenario, three slices finish their work relatively quickly, while the fourth slice continues processing.

The overall query must wait for the slowest required operation.

Assuming identical per-slice processing throughput:

**Illustrative skewed-stage slowdown = 700 million / 250 million = 2.8×.**

The skewed processing stage could take approximately 2.8 times as long as the balanced stage, ignoring other overhead.

This is known as **data skew** and illustrates why adding compute nodes does not automatically improve query performance.

### 4.4 Inspecting node slices

On a provisioned cluster, you can inspect the slice-to-node mapping:

```sql
SELECT node, slice
FROM stv_slices
ORDER BY node, slice;
```

Illustrative output:

| node | slice |
| ---- | ----- |
| 0    | 0     |
| 0    | 1     |
| 0    | 2     |
| 0    | 3     |
| 1    | 4     |
| 1    | 5     |
| 1    | 6     |
| 1    | 7     |

`STV_SLICES` provides information about the current slice placement.

## 5. How is data distributed across nodes and slices?

When data is loaded into Redshift, the distribution style determines how table rows are assigned to compute nodes and slices.

Redshift supports four distribution styles.

| Distribution style | Mechanism                                                | Best use case                                      |
| ------------------ | -------------------------------------------------------- | -------------------------------------------------- |
| EVEN               | Distributes rows across slices approximately evenly      | Staging tables and tables without useful join keys |
| KEY                | Distributes rows according to a selected column          | Frequently joined large tables                     |
| ALL                | Places a complete table copy on every compute node       | Small, frequently joined dimensions                |
| AUTO               | Redshift automatically selects the distribution strategy | General-purpose table design                       |

AWS recommends considering `DISTSTYLE AUTO` when there is no clearly established distribution strategy.

### 5.1 EVEN distribution

EVEN distribution distributes table rows approximately evenly across available slices without using a business column as a distribution key.

```sql
CREATE TABLE staging_transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    amount DECIMAL(18,2)
)
DISTSTYLE EVEN;
```

| Illustrative slice | Assigned incoming record IDs |
| --- | --- |
| 1 | 1, 5 |
| 2 | 2, 6 |
| 3 | 3, 7 |
| 4 | 4, 8 |

Simplified round-robin illustration for records 1–8. Actual placement is managed by Redshift.

Advantages include balanced storage, good scan parallelism, and independence from business-key skew.

The disadvantage is that rows required for joins may reside on different slices, requiring redistribution.

### 5.2 KEY distribution

KEY distribution assigns rows to slices using a selected distribution column.

```sql
CREATE TABLE fact_orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(order_date);
```

Conceptually, Redshift determines slice placement using a hash-based mechanism.

```text
destination_slice = hash(customer_id) mapped to slices
```

This is a conceptual representation, not Redshift's documented internal hash formula.

The important property is that matching distribution key values are assigned consistently to corresponding slices.

Consider two tables:

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT,
    customer_name VARCHAR(100),
    country VARCHAR(50)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

```sql
CREATE TABLE fact_orders (
    order_id BIGINT,
    customer_id BIGINT,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

[data-warehouse-diagram:redshift-customer-order-colocation]

Now consider:

```sql
SELECT c.customer_name, SUM(o.amount)
FROM fact_orders o
JOIN dim_customer c
    ON o.customer_id = c.customer_id
GROUP BY c.customer_name;
```

Because matching customer IDs are colocated, Redshift can perform the join without redistributing those table rows.

This is called a **collocated join**.

The primary trade-off is that a poorly selected distribution key can cause severe skew.

For example, `country` may not be a good distribution key if 90% of records belong to a single country.

### 5.3 ALL distribution

ALL distribution creates a complete copy of a table on every compute node.

```sql
CREATE TABLE dim_currency (
    currency_code VARCHAR(3),
    currency_name VARCHAR(50)
)
DISTSTYLE ALL;
```

| Illustrative compute node | Complete currency dimension |
| --- | --- |
| 1 | USD, INR, EUR, GBP |
| 2 | USD, INR, EUR, GBP |
| 3 | USD, INR, EUR, GBP |

This allows suitable joins to avoid repeated broadcasts of the dimension table.

Typical use cases include currency dimensions, country dimensions, small status tables, and other relatively static reference data.

The trade-off is increased storage and maintenance overhead.

For example, on an eight-node cluster, a logically 1 GB dimension distributed using ALL requires approximately eight node-level copies before accounting for compression and storage implementation details.

ALL creates a copy per compute node, not an independent complete copy per slice.

### 5.4 AUTO distribution

With AUTO, Redshift determines the appropriate distribution style and can modify it as the table grows or workload characteristics change.

```sql
CREATE TABLE dim_product (
    product_id BIGINT,
    product_name VARCHAR(200),
    category VARCHAR(100)
)
DISTSTYLE AUTO
SORTKEY AUTO;
```

A small table may initially use ALL distribution. As the table grows, Redshift may select KEY or EVEN distribution based on the available optimization opportunities.

This is part of Redshift's Automatic Table Optimization (ATO).

### 5.5 Distribution key versus sort key

These two properties solve different problems.

| Property     | Distribution key        | Sort key                           |
| ------------ | ----------------------- | ---------------------------------- |
| Determines   | Where a row is assigned | How data is ordered within storage |
| Main purpose | Reduce data movement    | Reduce unnecessary scanning        |
| Scope        | Across slices and nodes | Within distributed data            |
| Helps        | Joins and parallelism   | Range filtering and block skipping |
| Example      | `customer_id`           | `transaction_date`                 |

A financial transaction table might therefore use:

```text
DISTKEY(account_id)
SORTKEY(transaction_date)
```

The distribution key helps collocate account-related joins, while the sort key helps optimize date-range analytical queries.

## 6. How do compute nodes communicate with each other?

Amazon Redshift uses a private, high-bandwidth internal network and optimized communication protocols for distributed processing.

Compute nodes are not directly accessible to external client applications.

Communication occurs primarily for:

- Data redistribution.
- Broadcasting data.
- Distributed joins.
- Distributed aggregation.
- Intermediate result exchange.
- Transferring results to the leader node.

Network communication is a major consideration in distributed query optimization because excessive movement of data can reduce the benefits of parallel processing.

### 6.1 Collocated communication — no redistribution

Consider two tables distributed using `customer_id`.

```sql
SELECT *
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

Matching records already reside on corresponding slices.

No inter-node redistribution required for the join.

Redshift execution plans represent this strategy as:

```text
DS_DIST_NONE
```

This is generally desirable for large fact-to-fact or fact-to-dimension joins.

### 6.2 Broadcast communication

Suppose:

```text
fact_transactions = 2 TB
dim_currency      = 1 MB
```

The fact table is distributed across four compute nodes, but the currency table is not colocated with it.

Instead of redistributing the 2 TB fact table, Redshift can broadcast the small currency table to all compute nodes.

[data-warehouse-diagram:redshift-currency-broadcast]

The corresponding execution plan indicator is:

```text
DS_BCAST_INNER
```

Broadcasting is efficient when the broadcast dataset is sufficiently small. However, broadcasting a large table to numerous nodes can consume significant network bandwidth and memory.

### 6.3 Hash redistribution or shuffle

Suppose the orders table is distributed by `customer_id`, while the payments table is distributed by `payment_id`.

```sql
SELECT *
FROM orders o
JOIN payments p
    ON o.order_id = p.order_id;
```

Neither table is necessarily distributed according to the join column.

Redshift may redistribute both inputs according to `order_id` so that matching records arrive at the same destination slice.

[data-warehouse-diagram:redshift-order-key-shuffle]

This is conceptually similar to a Spark shuffle.

A corresponding Redshift execution plan indicator is:

```text
DS_DIST_BOTH
```

Redistribution can introduce serialization, network transfer, buffering, memory consumption, disk spilling, and synchronization overhead.

### 6.4 Redshift data redistribution indicators

These indicators are particularly important when analyzing Redshift execution plans.

| Indicator           | Meaning                                        | Performance implication                |
| ------------------- | ---------------------------------------------- | -------------------------------------- |
| `DS_DIST_NONE`      | Neither join input is redistributed            | Usually desirable                      |
| `DS_DIST_ALL_NONE`  | Inner table is already replicated across nodes | Usually desirable                      |
| `DS_BCAST_INNER`    | Inner input is broadcast                       | Efficient for small inputs             |
| `DS_DIST_INNER`     | Inner input is redistributed                   | Additional network cost                |
| `DS_DIST_OUTER`     | Outer input is redistributed                   | Additional network cost                |
| `DS_DIST_BOTH`      | Both inputs are redistributed                  | Potentially expensive                  |
| `DS_DIST_ALL_INNER` | Inner input is moved to a single slice         | Potentially severe loss of parallelism |

These operators reveal how the optimizer intends to move data during execution. See the [data redistribution indicators](https://docs.aws.amazon.com/redshift/latest/dg/c_data_redistribution.html).

## 7. What happens internally when a user submits a SQL query?

Consider the following query against an enterprise financial data warehouse:

```sql
SELECT
    c.country,
    COUNT(*) AS transaction_count,
    SUM(t.amount) AS total_amount
FROM fact_transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
WHERE t.transaction_date >= '2026-01-01'
  AND t.transaction_date < '2027-01-01'
GROUP BY c.country
ORDER BY total_amount DESC
LIMIT 10;
```

Assume:

| Component            | Configuration                |
| -------------------- | ---------------------------- |
| Compute nodes        | 4                            |
| Total slices         | 16                           |
| Transaction table    | 2 billion records            |
| Customer table       | 10 million records           |
| Distribution key     | `customer_id` on both tables |
| Transaction sort key | `transaction_date`           |

These are illustrative assumptions used to explain the execution lifecycle.

### 7.1 Complete query execution lifecycle

[data-warehouse-diagram:redshift-sql-execution-lifecycle]

### Step 1: SQL submission

The SQL client establishes a session and sends the statement to Redshift.

The leader node manages the session context, including the current database, schema search path, user identity, session parameters, and transaction context.

### Step 2: Parsing and semantic analysis

The SQL parser creates an internal representation of the SQL statement.

Conceptually:

```text
LIMIT 10
    SORT BY total_amount DESC
        AGGREGATE BY country
            JOIN ON customer_id
                FILTER transaction_date
                    SCAN fact_transactions
                SCAN dim_customer
```

Redshift validates the referenced objects, expressions, and permissions.

### Step 3: Result cache lookup

Redshift can reuse the result of a previously executed query if the cached result remains valid and applicable to the current session.

On a valid cache hit, distributed execution can be avoided entirely.

Factors affecting cache eligibility include modifications to referenced tables, permissions, session configuration, and the presence of functions that require fresh evaluation.

When benchmarking actual execution performance, disable result caching:

```sql
SET enable_result_cache_for_session TO off;
```

Result caching is enabled by default.

### Step 4: Query rewriting and optimization

The cost-based optimizer evaluates alternative execution strategies.

For example, an inefficient logical strategy would be to join two billion transactions with the customer table and then filter transactions by date.

A more efficient strategy would be to filter transactions before joining them.

[data-warehouse-diagram:redshift-filter-before-join]

The optimizer makes decisions regarding predicate pushdown, projection pushdown, join ordering, join algorithms, redistribution, and aggregation.

Accurate table statistics are important for these decisions.

For example:

```sql
ANALYZE fact_transactions;
ANALYZE dim_customer;
```

Redshift also performs automatic statistics maintenance under applicable conditions.

### Step 5: Workload management and scheduling

On provisioned Redshift clusters, Workload Management determines how concurrent queries receive computational resources.

Depending on the configuration and available resources, a query may be queued, admitted to the main cluster, or assigned to an eligible concurrency scaling cluster.

A typical enterprise configuration might logically separate:

| Workload                  | Priority |
| ------------------------- | -------- |
| Executive dashboards      | Highest  |
| Business intelligence     | High     |
| Regular ETL pipelines     | Normal   |
| Ad hoc analytical queries | Low      |
| Historical backfills      | Low      |

Automatic WLM dynamically manages resource allocation and query concurrency.

This distinction is important because a slow query might actually be spending most of its time waiting for resources rather than executing SQL.

### Step 6: Physical execution plan generation

The physical plan specifies operators and execution strategies.

You can inspect the plan with:

```sql
EXPLAIN
SELECT
    c.country,
    SUM(t.amount)
FROM fact_transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
WHERE t.transaction_date >= '2026-01-01'
GROUP BY c.country;
```

A simplified illustrative execution plan might look like:

```text
XN HashAggregate
  -> XN Hash Join DS_DIST_NONE
       Hash Cond: t.customer_id = c.customer_id

       -> XN Seq Scan on fact_transactions t
            Filter: transaction_date >= '2026-01-01'

       -> XN Hash
            -> XN Seq Scan on dim_customer c
```

Interpretation:

| Operator        | Responsibility                       |
| --------------- | ------------------------------------ |
| `Seq Scan`      | Reads relevant table blocks          |
| `Hash`          | Builds a hash structure for the join |
| `Hash Join`     | Matches rows using join keys         |
| `DS_DIST_NONE`  | Avoids redistribution for the join   |
| `HashAggregate` | Groups rows and computes aggregates  |

An actual execution plan depends on table statistics, physical layout, query structure, and optimizer decisions.

Also, `Seq Scan` in Redshift does not necessarily mean every physical block and column is read. Column projection and zone-map filtering can still reduce I/O.

## 8. What are streams, segments, and steps in Redshift?

This is one of the most important concepts for understanding the internal execution engine.

Redshift translates a physical query plan into three execution levels:

[data-warehouse-diagram:redshift-stream-segment-step]

### 8.1 Step

A step is an individual execution operation.

Examples include:

- Scan.
- Filter.
- Project.
- Hash.
- Join.
- Sort.
- Aggregate.
- Broadcast.
- Distribute.
- Return.

A query can contain many steps.

### 8.2 Segment

A segment is a collection of steps that can execute within a single process.

It is the smallest compilation unit that can execute on a compute node slice.

For example:

```text
Segment 0:
    Scan fact_transactions
    Filter transaction_date
    Project required columns
```

The same segment can execute concurrently across multiple slices, with each slice operating on its assigned records.

### 8.3 Stream

A stream groups segments that can be scheduled for parallel execution.

Different streams generally execute in sequence, while segments belonging to a stream execute in parallel as their operations permit.

The execution engine can use information from previous streams when generating subsequent execution segments. See the [query planning and execution workflow](https://docs.aws.amazon.com/redshift/latest/dg/c-query-planning.html).

### 8.4 Comparison with Spark

| Amazon Redshift  | Rough Spark equivalent           |
| ---------------- | -------------------------------- |
| Leader node      | Driver                           |
| Compute node     | Worker or executor host          |
| Slice            | Parallel execution unit          |
| Distribution key | Partitioning key                 |
| Step             | Physical operator                |
| Segment          | Pipeline of executable operators |
| Stream           | Group of execution segments      |
| Redistribution   | Shuffle                          |
| Broadcast        | Broadcast exchange               |

These are conceptual similarities rather than exact architectural equivalents.

Unlike Spark, Redshift integrates persistent table layout, SQL optimization, resource management, and query execution within a managed database system.

## 9. How do compute nodes execute the distributed query?

Once the executable segments are available, compute node slices perform the actual data processing.

### 9.1 Parallel columnar scanning

Suppose the two billion transaction records are distributed evenly across 16 slices.

**Rows assigned per slice before pruning = 2,000,000,000 / 16 = 125,000,000.**

Each slice is responsible for approximately 125 million records before filtering and block pruning.

The query requires only:

```text
customer_id
transaction_date
amount
```

Other table columns do not need to be read for this query.

### 9.2 Zone-map filtering

Suppose a slice has the following data blocks:

| Block | Minimum date | Maximum date | Read for 2026 query? |
| ----- | ------------ | ------------ | -------------------- |
| 1     | Jan 2023     | Dec 2023     | No                   |
| 2     | Jan 2024     | Dec 2024     | No                   |
| 3     | Jan 2025     | Dec 2025     | No                   |
| 4     | Jan 2026     | Jun 2026     | Yes                  |
| 5     | Jul 2026     | Dec 2026     | Yes                  |

Redshift can avoid reading irrelevant blocks based on their metadata.

A suitable sort key increases the likelihood that blocks have narrow, useful value ranges.

### 9.3 Local hash joins

Because both tables use `customer_id` as their distribution key, corresponding rows are colocated.

A slice might have the following customer records:

| customer_id | country |
| ----------- | ------- |
| 101         | India   |
| 105         | USA     |

And transaction records:

| transaction_id | customer_id | amount |
| -------------- | ----------- | ------ |
| 1001           | 101         | 500    |
| 1002           | 105         | 200    |
| 1003           | 101         | 700    |

The local hash join produces:

| transaction_id | country | amount |
| -------------- | ------- | ------ |
| 1001           | India   | 500    |
| 1002           | USA     | 200    |
| 1003           | India   | 700    |

The slice can then aggregate its joined records before exchanging them with other processing units.

### 9.4 Memory management and disk spilling

Distributed joins, sorts, and aggregations require working memory.

If a hash table or aggregation state exceeds the available memory, Redshift may spill intermediate data to disk.

For example:

```text
Hash table working requirement: 8 GB
Available operation memory:     3 GB
```

The engine may need to partition the operation and use temporary storage for portions that do not fit in memory.

This increases I/O and query runtime.

Typical mitigation techniques include reducing input rows, improving distribution, reducing concurrency-related memory pressure, correcting cardinality estimates, and increasing compute capacity where appropriate.

## 10. How are partial results consolidated?

Distributed aggregation is a fundamental advantage of MPP architecture.

Rather than transferring every processed row to the leader node, Redshift can reduce the data within compute slices and combine the reduced results.

### 10.1 Partial aggregation example

Consider:

```sql
SELECT
    country,
    SUM(amount),
    COUNT(*)
FROM transactions
GROUP BY country;
```

Assume three slices produce these partial results.

| Slice | Country | Partial SUM | Partial COUNT |
| ----- | ------- | ----------- | ------------- |
| 0     | India   | 500         | 5             |
| 0     | USA     | 300         | 3             |
| 1     | India   | 700         | 7             |
| 1     | UK      | 400         | 4             |
| 2     | USA     | 200         | 2             |
| 2     | UK      | 600         | 6             |

These partial aggregation states can be combined according to their grouping keys.

[data-warehouse-diagram:redshift-partial-group-consolidation]

Final result:

| Country | Total amount | Transaction count |
| ------- | ------------ | ----------------- |
| India   | 1,200        | 12                |
| UK      | 1,000        | 10                |
| USA     | 500          | 5                 |

The final aggregation may involve further redistribution and consolidation among compute slices before the leader performs any remaining result processing.

It is not necessary for every distributed aggregation to be completed entirely on the leader.

### 10.2 How different aggregate functions are consolidated

| Aggregate        | Partial state                           | Final calculation                |
| ---------------- | --------------------------------------- | -------------------------------- |
| `SUM`            | Local sum                               | Sum of local sums                |
| `COUNT`          | Local count                             | Sum of local counts              |
| `MIN`            | Local minimum                           | Minimum of local minimums        |
| `MAX`            | Local maximum                           | Maximum of local maximums        |
| `AVG`            | Local sum and count                     | Total sum divided by total count |
| `COUNT DISTINCT` | Deduplicated values or equivalent state | Global distinct calculation      |

### 10.3 Why AVG cannot be calculated from local averages

Suppose:

| Slice   | Number of records | SUM    | AVG |
| ------- | ----------------- | ------ | --- |
| Slice 1 | 100               | 10,000 | 100 |
| Slice 2 | 10                | 5,000  | 500 |

Incorrect calculation:

**Incorrect unweighted average of local averages = (100 + 500) / 2 = 300.**

Correct calculation:

**Correct global average = (10,000 + 5,000) / (100 + 10) ≈ 136.36.**

Therefore, a distributed average needs both partial sums and partial counts.

### 10.4 High-cardinality aggregation

Consider:

```sql
SELECT customer_id, SUM(amount)
FROM transactions
GROUP BY customer_id;
```

If there are 100 million distinct customers, partial aggregation may still generate a very large intermediate result.

When the grouping key is also the distribution key, groups are already colocated, which can reduce redistribution requirements.

When they are not aligned, Redshift may need to exchange intermediate data between slices to complete the grouping.

This explains why aggregating by `country` is generally less resource-intensive than aggregating by hundreds of millions of distinct customer or transaction IDs.

### 10.5 Final sorting and LIMIT

For the original query:

```sql
ORDER BY total_amount DESC
LIMIT 10;
```

Redshift must determine the global top 10 countries after the necessary aggregation.

A distributed implementation may perform local sorting or top-N optimizations, followed by global consolidation where appropriate.

The leader node completes remaining result-processing operations and returns the requested records to the application.

Without an explicit `ORDER BY`, SQL does not guarantee the order in which rows are returned.

## 11. How much network traffic can distributed aggregation save?

Consider an illustrative workload with one billion rows and 16 slices.

| Simplified network-volume model | Value |
| --- | --- |
| Without partial aggregation | 32.00 GB |
| Partial aggregation output | 102.40 KB |
| Ratio of unaggregated bytes to partial-output bytes | 312,500× |

This upper-bound partial-output model assumes a 32-byte aggregate state and at most one state per group per slice. It excludes protocol overhead, compression and other exchanges. It is not a measured reduction in total query network traffic.

With the default assumptions:

```text
Input rows:              1 billion
Input row size:          32 bytes
Total slices:            16
Distinct groups:         200
Maximum partial states:  3,200
Partial state size:      32 bytes
```

Without partial aggregation:

**Unaggregated volume = 1,000,000,000 × 32 bytes = 32 GB.**

With partial aggregation:

**Maximum partial-output volume = 16 slices × 200 groups × 32 bytes = 102.4 KB.**

This demonstrates why pushing computation close to the data can be significantly more efficient than centralizing all raw data for processing.

## 12. How does Redshift managed storage interact with compute nodes?

In Redshift configurations using Redshift Managed Storage (RMS), persistent storage capacity is decoupled from compute capacity.

[data-warehouse-diagram:redshift-managed-cache-path]

Frequently accessed blocks can be served from the local SSD cache.

Other blocks can be retrieved from the managed persistent storage tier.

This provides several architectural benefits:

- Independent storage and compute scaling.
- Reduced dependency on local disk capacity.
- Automatic storage tier management.
- Support for very large datasets.
- Improved flexibility when sizing compute capacity.

However, remote storage reads can have different latency characteristics from cached local reads. Query performance therefore still depends on data access patterns, cache effectiveness, scanning volume, and compute capacity.

Importantly, RMS is not equivalent to manually storing Parquet files in an S3 bucket and querying them through Redshift Spectrum. RMS is a Redshift-managed storage layer for native warehouse data.

## 13. How do you monitor Redshift internal execution in production?

A senior data engineer should understand how to translate architectural concepts into measurable production metrics.

### 13.1 Identify slow queries

Use `SYS_QUERY_HISTORY`:

```sql
SELECT
    query_id,
    status,
    result_cache_hit,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    queue_time / 1000000.0 AS queue_seconds,
    planning_time / 1000000.0 AS planning_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    returned_rows,
    LEFT(query_text, 200) AS sql_text
FROM sys_query_history
WHERE start_time >= DATEADD(day, -1, GETDATE())
ORDER BY elapsed_time DESC
LIMIT 20;
```

This helps distinguish between:

| Observation              | Possible cause                               |
| ------------------------ | -------------------------------------------- |
| High queue time          | Workload contention or insufficient capacity |
| High planning time       | Complex query optimization                   |
| High execution time      | Expensive scans, joins or aggregations       |
| Large returned row count | Result transfer overhead                     |
| Cache hit                | Distributed execution may have been avoided  |

`SYS_QUERY_HISTORY` provides query lifecycle and timing information.

### 13.2 Inspect execution steps

Use `SYS_QUERY_DETAIL` to investigate internal execution operations.

```sql
SELECT
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS step_name,
    duration / 1000000.0 AS duration_seconds,
    input_rows,
    output_rows,
    input_bytes,
    output_bytes,
    data_skewness,
    time_skewness,
    spilled_block_local_disk,
    spilled_block_remote_disk
FROM sys_query_detail
WHERE query_id = 123456
  AND TRIM(LOWER(metrics_level)) = 'step'
ORDER BY
    child_query_sequence,
    stream_id,
    segment_id,
    step_id;
```

Replace `123456` with the actual query ID.

This view can help identify large intermediate outputs, redistribution, skew, and spills. Duration is recorded at the segment level, so step durations should not simply be summed to calculate total query runtime. See [SYS_QUERY_DETAIL](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html).

### 13.3 Identify storage skew and poor table layout

```sql
SELECT
    "schema",
    "table",
    diststyle,
    sortkey1,
    tbl_rows,
    skew_rows,
    unsorted,
    stats_off,
    size
FROM svv_table_info
ORDER BY skew_rows DESC;
```

Important metrics:

| Metric      | Interpretation                               |
| ----------- | -------------------------------------------- |
| `skew_rows` | Ratio of maximum to minimum slice row counts |
| `unsorted`  | Percentage of unsorted rows                  |
| `stats_off` | Degree to which statistics are outdated      |
| `size`      | Table storage size in MB                     |
| `diststyle` | Current distribution strategy                |

A skew ratio close to 1 generally indicates balanced row distribution. A larger ratio indicates imbalance that requires investigation.

These metrics are available through Redshift table information views.

### 13.4 Inspect actual execution plans

```sql
SELECT *
FROM sys_query_explain
WHERE query_id = 123456;
```

Combine execution plans with runtime statistics.

`EXPLAIN` provides optimizer estimates, whereas runtime monitoring tells you what occurred during execution.

For modern monitoring, prefer the SYS views where possible. Some older STL, STV, and SVL views have limitations across Serverless and concurrency scaling environments.

## 14. Common architectural bottlenecks and solutions

| Bottleneck             | Root cause                            | Recommended optimization                               |
| ---------------------- | ------------------------------------- | ------------------------------------------------------ |
| Slow table scans       | Excessive block reads                 | Sort keys, selective predicates, column projection     |
| Expensive joins        | Data redistribution                   | Improve distribution strategy                          |
| Uneven processing      | Hot keys or skew                      | Choose a better distribution key                       |
| Disk spilling          | Insufficient working memory           | Reduce input data, tune workload or scale compute      |
| High queue time        | Excessive concurrency                 | Automatic WLM, workload isolation, concurrency scaling |
| Leader bottleneck      | Large result sets or final processing | Pre-aggregation, pagination where appropriate, UNLOAD  |
| Slow remote reads      | Poor cache effectiveness              | Reduce scan volume and review compute sizing           |
| Poor execution plans   | Outdated statistics                   | Statistics maintenance                                 |
| Expensive aggregations | High-cardinality grouping             | Pre-aggregation, materialized views                    |
| Slow data ingestion    | Inefficient loading strategy          | Parallel COPY operations and appropriately sized files |

### Production troubleshooting example

Suppose a query takes 120 seconds.

| Hypothetical non-overlapping latency component | Duration |
| --- | --- |
| Queue wait | 45 seconds |
| Data redistribution | 35 seconds |
| Scanning | 20 seconds |
| Join processing | 10 seconds |
| Aggregation | 7 seconds |
| Final processing | 3 seconds |
| Total | 120 seconds |

These timings illustrate a bottleneck analysis; they are not measured Redshift execution statistics.

In this case, optimizing scanning alone would not solve the primary problems.

The two largest opportunities are:

1. Reduce the 45-second queue wait through workload management.
2. Reduce the 35-second redistribution cost through better table distribution.

If these optimizations reduce queue time to 5 seconds and redistribution time to 2 seconds, with everything else remaining constant:

**Illustrative optimized latency = 120 − 45 − 35 + 5 + 2 = 47 seconds.**

That represents an illustrative latency improvement of approximately 61%.

This is why architectural bottleneck identification should precede cluster resizing.

## 15. Architectural design trade-offs

| Architectural decision  | Advantage                                     | Limitation                                    |
| ----------------------- | --------------------------------------------- | --------------------------------------------- |
| Centralized leader node | Coordinated planning and execution            | Potential central bottleneck                  |
| Multiple compute nodes  | High parallel processing capacity             | Network communication overhead                |
| Multiple slices         | Fine-grained parallelism                      | Sensitive to data and execution skew          |
| KEY distribution        | Efficient collocated joins                    | Risk of uneven data distribution              |
| EVEN distribution       | Balanced processing                           | Joins may require redistribution              |
| ALL distribution        | Avoids repeated broadcasts for suitable joins | Replication and maintenance overhead          |
| Columnar storage        | Efficient analytical scans                    | Less suitable for individual-row transactions |
| Query compilation       | Efficient repeated execution                  | Initial compilation overhead                  |
| Managed storage         | Independent compute and storage scaling       | Remote-read and caching considerations        |
| Workload management     | Better concurrent resource utilization        | Requires workload monitoring                  |

The objective is not simply to maximize the number of nodes or slices. It is to maximize useful parallel processing while minimizing unnecessary scanning, communication, and synchronization.

## 16. Interview-ready answer

Amazon Redshift follows a Massively Parallel Processing architecture consisting of a leader node, compute nodes, and node slices.

The leader node acts as the coordinator. It receives SQL requests, validates statements, optimizes queries, generates execution plans, coordinates executable code, and consolidates results before returning them to the client.

Compute nodes perform data-intensive operations such as columnar scanning, filtering, joins, sorting, and aggregation. Each compute node is divided into slices, which are the fundamental units of parallel processing.

Redshift distributes table data across slices using EVEN, KEY, ALL, or AUTO distribution. Selecting an appropriate distribution strategy minimizes data skew and unnecessary network communication.

When a query is submitted, Redshift converts the SQL statement into an optimized physical execution plan and decomposes the plan into streams, segments, and steps. Compute slices execute these operations concurrently against their assigned portions of data.

When intermediate data needs to be exchanged, Redshift uses its internal high-speed network to perform broadcast or hash redistribution operations. Whenever possible, it performs local computation and partial aggregation to reduce network traffic.

Finally, distributed results are consolidated, and the leader node performs any remaining sorting, aggregation, and result processing.

The key to optimizing Redshift is ensuring balanced slice utilization, minimizing data redistribution, reducing unnecessary block scans, preventing disk spills, and managing concurrent workloads effectively.

**The fundamental architectural principle is to move computation closer to the data and move as little data as possible across the network.**
