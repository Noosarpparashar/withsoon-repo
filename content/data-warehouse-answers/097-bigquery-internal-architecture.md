# Can you explain the internal architecture of BigQuery?

Google BigQuery is a **serverless, distributed, massively parallel processing (MPP) analytical data warehouse** designed to execute SQL queries over terabytes and petabytes of data without requiring users to provision or manage database servers.

Unlike traditional data warehouses, where storage, computation, networking, and resource management are often tightly associated with database clusters, BigQuery is built on Google's distributed infrastructure, allowing these components to operate and scale independently.

Four fundamental Google technologies underpin BigQuery's architecture:

| Technology   | Responsibility                                         |
| ------------ | ------------------------------------------------------ |
| **Dremel**   | Distributed SQL query execution and processing         |
| **Colossus** | Distributed, persistent data storage                   |
| **Jupiter**  | High-bandwidth data center networking                  |
| **Borg**     | Cluster management, resource allocation and scheduling |

A useful way to understand BigQuery is that **Dremel processes the data, Colossus stores the data, Jupiter moves the data, and Borg manages the underlying computational infrastructure.**

## 1. High-level architecture of BigQuery

[data-warehouse-diagram:bq-internals-architecture]

Conceptual architecture based on public explanations, not a complete physical map of today's service. Borg manages underlying infrastructure, while Jupiter connects services; a query can use a graph more complex than a tree. [BigQuery under the hood](https://cloud.google.com/blog/products/bigquery/bigquery-under-the-hood) describes these foundational roles.

BigQuery can be divided into five logical components:

- **Service layer:** Authentication, authorization, metadata management, query submission and planning.
- **Compute layer:** Distributed execution through Dremel.
- **Storage layer:** Persistent data storage through Colossus.
- **Communication layer:** Network communication through Jupiter and intermediate data exchange through distributed shuffle.
- **Resource management layer:** Infrastructure management through Borg and query-level scheduling through BigQuery.

This separation enables BigQuery to increase computational capacity without redistributing all the underlying table data.

## 2. What is Dremel?

Dremel is Google's distributed analytical query engine and the technological foundation of BigQuery.

The [original 2010 Dremel paper](https://research.google/pubs/dremel-interactive-analysis-of-web-scale-datasets-2/) explains columnar nested-data processing and hierarchical serving. Distinguish that foundation from the evolving service described in [A Decade of Interactive SQL Analysis](https://research.google/pubs/dremel-a-decade-of-interactive-sql-analysis-at-web-scale/).

### 2.1 Key features of Dremel

| Feature                      | Purpose                                              |
| ---------------------------- | ---------------------------------------------------- |
| Massively parallel execution | Processes data using many workers simultaneously     |
| Columnar processing          | Reads only the columns required by a query           |
| Hierarchical aggregation     | Combines partial results across multiple levels      |
| Nested data processing       | Efficiently handles hierarchical and repeated fields |
| Dynamic execution            | Adapts execution to workload characteristics         |
| Distributed shuffle          | Exchanges intermediate results between workers       |
| Multi-tenancy                | Shares computational infrastructure across workloads |

### 2.2 Why is Dremel fast?

Consider a transaction table containing:

- 100 billion records
- 100 columns
- 100 TB of data

Suppose a user executes:

```sql
SELECT
    country,
    SUM(transaction_amount) AS total_revenue
FROM transactions
GROUP BY country;
```

A traditional row-oriented system may need to read substantially more data from each record to extract the relevant columns.

Dremel can read the relevant columnar data, distribute the scan across many workers, perform local aggregation and combine intermediate results.

[data-warehouse-diagram:bq-architecture-column-projection]

If the 100 columns were approximately equal in size, reading only two columns could reduce the logical data scanned from 100 TB to approximately 2 TB.

This equal-column example uses decimal logical payloads. Physical compression and on-demand billed logical bytes differ; actual reads depend on widths, types, pruning, caches and access paths. A row store with a covering index or columnstore feature can behave differently from a heap scan.

### 2.3 How does Dremel handle nested data?

Dremel was designed to efficiently process hierarchical data without requiring every nested object to be flattened into separate relational tables.

Consider an order record:

```json
{
  "order_id": 101,
  "customer_id": 5001,
  "items": [
    {
      "product_id": 11,
      "price": 500,
      "quantity": 2
    },
    {
      "product_id": 12,
      "price": 300,
      "quantity": 1
    }
  ]
}
```

BigQuery can represent this using:

```sql
CREATE TABLE ecommerce.orders (
    order_id INT64,
    customer_id INT64,
    items ARRAY<STRUCT<
        product_id INT64,
        price NUMERIC,
        quantity INT64
    >>
);
```

Query:

```sql
SELECT
    o.order_id,
    SUM(i.price * i.quantity) AS order_value
FROM ecommerce.orders AS o
CROSS JOIN UNNEST(o.items) AS i
GROUP BY o.order_id;
```

[data-warehouse-diagram:bq-architecture-nested-order]

Result:

| order_id | order_value |
| -------- | ----------- |
| 101      | 1300        |

The original Dremel storage model uses two important concepts:

| Concept          | Purpose                                                             |
| ---------------- | ------------------------------------------------------------------- |
| Definition level | Represents how much of a nested field's path is defined             |
| Repetition level | Represents where repeated values belong within the nested hierarchy |

These allow nested structures to be reconstructed from columnar data while avoiding unnecessary duplication of parent fields. The same foundational concepts influenced Apache Parquet.

**Production advantage:** Nested/repeated modeling can avoid a separate parent-child join for suitable relationships. CROSS JOIN UNNEST omits empty arrays; use appropriate LEFT JOIN or a correlated aggregation when parents must remain. Validate price/quantity null rules and compatible currencies. Very large arrays, independent child updates and many-to-many relationships may favor another model.

The SQL examples use illustrative source schemas and alternative table definitions. Repeated CREATE statements are not a sequential deployment script. Monetary totals assume compatible currency/normalization and joins require one applicable source-scoped dimension version.

## 3. What is Colossus?

Colossus is Google's distributed file system and the persistence foundation of BigQuery's native storage.

It is the successor to the Google File System (GFS).

Colossus provides distributed storage independently of the servers performing query execution.

### 3.1 How does Colossus store BigQuery data?

When data is loaded into a native BigQuery table, BigQuery converts it into its internal columnar representation called **Capacitor** and persists the resulting data using Colossus.

[data-warehouse-diagram:bq-internals-native-load]

Simplified native-table storage flow. External tables can retain data in external formats. The [storage overview](https://docs.cloud.google.com/bigquery/docs/storage_overview) documents the managed columnar-storage abstraction.

Capacitor and Colossus serve different purposes:

| Capacitor                           | Colossus                                |
| ----------------------------------- | --------------------------------------- |
| Internal data storage format        | Distributed file system                 |
| Organizes data by columns           | Persists distributed files              |
| Optimizes encoding and compression  | Provides durable storage infrastructure |
| Supports efficient analytical reads | Enables parallel access to stored data  |
| Comparable conceptually to Parquet  | Comparable conceptually to HDFS         |

BigQuery's managed storage also maintains metadata and performs storage optimizations automatically.

### 3.2 Important characteristics of Colossus

**Distributed storage:** Large datasets are distributed across multiple storage resources rather than being confined to a single database server.

**Fault tolerance:** Data redundancy protects against underlying hardware failures.

**Independent scalability:** Storage capacity can grow independently of query compute capacity.

**Parallel reads:** Multiple execution workers can concurrently read different portions of a dataset.

**Durability:** Table data remains persistent regardless of whether any query is currently running.

### 3.3 Example: Independent storage and compute scaling

Assume an organization stores 500 TB of transaction data.

| Scenario              | Stored data | Illustrative compute usage |
| --------------------- | ----------- | -------------------------- |
| Normal business hours | 500 TB      | 500 slots                  |
| Month-end reporting   | 500 TB      | 2,000 slots                |
| Weekend               | 500 TB      | 100 slots                  |
| No active workloads   | 500 TB      | 0 active query slots       |

The underlying dataset remains unchanged while the amount of active computation varies.

[data-warehouse-diagram:bq-architecture-independent-compute]

Adding compute does not require copying the complete 500 TB dataset into permanently attached worker disks. Workers still read required data over the storage/network path, potentially benefiting from caches. Zero active query slots does not imply zero storage charges or zero charges for configured baseline capacity.

This is one of the principal reasons BigQuery can offer a serverless architecture.

### 3.4 Colossus vs. HDFS

| Feature              | HDFS                                                        | Colossus in BigQuery                   |
| -------------------- | ----------------------------------------------------------- | -------------------------------------- |
| Management           | Typically cluster-managed                                   | Google-managed                         |
| Storage capacity     | Based on storage infrastructure                             | Automatically managed                  |
| Compute relationship | Often emphasizes data locality                              | Compute and storage are disaggregated  |
| Fault tolerance      | Replication or erasure coding                               | Managed by Google                      |
| User visibility      | Files and directories exposed                               | Accessed through BigQuery abstractions |
| Maintenance          | Cluster administration required in self-managed deployments | Managed service                        |

Colossus should not be confused with Google Cloud Storage. Both rely on Google's storage infrastructure, but Cloud Storage is an externally available object storage service, whereas Colossus is an internal infrastructure technology.

## 4. What is Jupiter?

Jupiter is Google's high-capacity data center networking architecture.

It provides communication between distributed computing and storage systems, enabling many machines to exchange large quantities of data efficiently.

### 4.1 Why does BigQuery need Jupiter?

In an architecture with separated storage and compute, network performance is critical.

A query may require thousands of distributed workers to:

- Read data from remote storage.
- Exchange records for joins.
- Redistribute records for aggregations.
- Transfer intermediate results between execution stages.
- Write final results to persistent storage.

Without sufficiently fast networking, network bandwidth would become a major bottleneck.

Google's network infrastructure makes it practical for BigQuery to access distributed storage and perform large-scale exchanges of intermediate data.

### 4.2 What is distributed shuffle?

Shuffle is the process of exchanging and redistributing intermediate data between distributed execution stages.

Consider:

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM transactions
GROUP BY customer_id;
```

Suppose three workers initially read different subsets of transactions.

| Worker   | Customer IDs encountered |
| -------- | ------------------------ |
| Worker 1 | 101, 102, 103            |
| Worker 2 | 101, 104, 105            |
| Worker 3 | 102, 103, 104            |

Transactions belonging to customer 101 exist on multiple workers.

For the final aggregation, partial results associated with customer 101 must be combined.

BigQuery can redistribute data using a hash-based strategy conceptually similar to:

```text
destination = hash(customer_id) % N
```

Where `N` is the number of destination partitions in this simplified example.

[data-warehouse-diagram:bq-internals-shuffle-service]

Shuffle temporarily makes intermediate results available to downstream stages. Jupiter provides networking; it is not itself a SQL optimizer or persistent table format. Internal shuffle execution partitions are separate from persistent table partitions.

### 4.3 Is shuffle always performed in memory?

No.

BigQuery uses a distributed intermediate-data infrastructure designed for fast exchanges. However, large intermediate results can exceed available shuffle memory, causing data to spill to disk.

Potential causes include high-cardinality aggregations, large joins, skewed keys and unnecessarily wide intermediate datasets.

Spilling and excessive data movement can significantly increase execution time.

### 4.4 How do you reduce shuffle?

Consider the following query:

```sql
SELECT
    c.country,
    SUM(t.amount) AS total_amount
FROM transactions AS t
JOIN customers AS c
    ON t.customer_id = c.customer_id
GROUP BY c.country;
```

If `transactions` contains one billion records, joining every transaction individually may generate substantial intermediate data.

Where the relationship and aggregation semantics permit, pre-aggregate before joining:

```sql
WITH customer_transactions AS (
    SELECT
        customer_id,
        SUM(amount) AS total_amount
    FROM transactions
    GROUP BY customer_id
)
SELECT
    c.country,
    SUM(t.total_amount) AS total_amount
FROM customer_transactions AS t
JOIN customers AS c
    ON t.customer_id = c.customer_id
GROUP BY c.country;
```

If one billion transactions belong to 10 million customers, the pre-aggregation could reduce the input to the join by approximately 100 times.

This 100:1 ratio describes the transactions-side join input, not total query speedup. The initial aggregation can itself shuffle data. Preserve all dimensions needed by later filters and attribution, including an applicable customer version and currency; pre-aggregation is not automatically equivalent for every temporal join or measure. Compare the whole execution plan.

**Production principle:** Even with extremely fast networking, avoiding unnecessary data movement is better than making unnecessary data movement faster.

## 5. What is Borg?

Borg is Google's internal large-scale cluster management and workload orchestration system.

It manages applications and computational workloads across shared infrastructure. Borg also influenced the development of Kubernetes.

### 5.1 Responsibilities of Borg

| Responsibility             | Description                                           |
| -------------------------- | ----------------------------------------------------- |
| Resource allocation        | Places workloads on available infrastructure          |
| Workload scheduling        | Coordinates execution across shared machines          |
| Resource isolation         | Helps multiple workloads coexist                      |
| Failure recovery           | Restarts or reschedules failed infrastructure tasks   |
| Infrastructure utilization | Makes efficient use of shared computational resources |
| Application management     | Manages the lifecycle of distributed services         |

The [Borg research paper](https://research.google/pubs/large-scale-cluster-management-at-google-with-borg/) describes infrastructure-level workload placement and lifecycle management. This is a lower layer than BigQuery's user-facing query scheduler.

### 5.2 What is a BigQuery slot?

A slot is a virtual unit of query processing capacity that abstracts resources such as CPU, memory and I/O.

A slot should not be interpreted as:

- A physical CPU core.
- A dedicated virtual machine.
- A permanently assigned database node.
- A fixed quantity of independently configurable memory.

BigQuery allocates available slots to different parts of a query according to workload requirements and capacity availability.

### 5.3 How do Borg and BigQuery scheduling differ?

| Borg                                               | BigQuery query scheduler                          |
| -------------------------------------------------- | ------------------------------------------------- |
| Infrastructure-level orchestration                 | Query-level resource scheduling                   |
| Manages underlying application workloads           | Allocates available slots to query work           |
| Handles machine-level lifecycle                    | Coordinates stages and work units                 |
| Operates below BigQuery's user-facing abstractions | Implements query capacity management and fairness |

[data-warehouse-diagram:bq-architecture-scheduling-layers]

They operate at different abstraction levels.

For example, a query may be able to use 2,000 slots. BigQuery determines how query work is distributed across available capacity, while the underlying infrastructure is managed by Google's orchestration systems.

### 5.4 How are slots dynamically allocated?

[data-warehouse-diagram:bq-architecture-capacity-reallocation]

BigQuery dynamically adjusts the resources available to queries. Multiple stages can execute concurrently, and available capacity can change as other queries start or finish.

### 5.5 How do users control compute capacity?

BigQuery provides two principal compute pricing approaches:

| On-demand compute                              | Capacity-based compute                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------------- |
| Primarily charged according to bytes processed | Charged according to provisioned or autoscaled capacity under applicable pricing terms |
| Capacity managed by BigQuery                   | Reservations and capacity configuration available                                      |
| Suitable for intermittent workloads            | Suitable for sustained or predictable workloads                                        |
| Less direct control over capacity              | Greater workload isolation and capacity control                                        |

For enterprise environments, capacity reservations can help isolate ETL, BI and ad hoc analytical workloads without creating separate physical database clusters.

## 6. What is the Dremel execution tree?

The Dremel execution tree is a hierarchical distributed processing model in which a query is divided into smaller computational tasks, executed in parallel, and progressively combined to produce the final result.

The original Dremel architecture consists of three logical levels:

| Component                      | Responsibility                                   |
| ------------------------------ | ------------------------------------------------ |
| Root server                    | Coordinates execution and collects final results |
| Intermediate servers or mixers | Combine and process intermediate results         |
| Leaf servers or workers        | Read data and execute distributed operations     |

### 6.1 Execution tree architecture

[data-warehouse-diagram:bq-architecture-dremel-tree]

In the original-tree model, query work is dispatched downward and partial sums are combined upward. The diagram illustrates a reduction, not a guaranteed current server topology.

Suppose the query is:

```sql
SELECT SUM(amount)
FROM transactions;
```

The root coordinates execution. Four workers process different portions of the dataset.

| Worker   | Partial sum |
| -------- | ----------- |
| Worker 1 | 100         |
| Worker 2 | 200         |
| Worker 3 | 300         |
| Worker 4 | 400         |

Intermediate servers combine their assigned partial results:

```text
Mixer 1 = 100 + 200 = 300
Mixer 2 = 300 + 400 = 700
```

The root produces:

```text
Final result = 300 + 700 = 1000
```

Instead of transferring every transaction to a single centralized server, the system transfers much smaller intermediate results.

### 6.2 Why use multiple levels of aggregation?

Imagine that 10,000 workers each produce a partial result.

If every worker sends its result directly to a single coordinator, that coordinator must handle thousands of incoming responses.

A hierarchical design can distribute the aggregation work:

[data-warehouse-diagram:bq-architecture-hierarchical-fan-in]

The advantages include reduced coordinator pressure, scalable aggregation and less centralized communication.

### 6.3 Is modern BigQuery execution always a tree?

**No. This is an important senior-level interview distinction.**

The original Dremel serving tree explains the foundation of hierarchical query execution. Modern BigQuery uses more sophisticated execution graphs containing multiple dependent stages.

A complex query involving joins, aggregations, sorting and window functions may require a directed acyclic graph (DAG) rather than a strict tree.

[data-warehouse-diagram:bq-architecture-modern-dag]

Illustrative modern graph with multiple inputs and dependencies. Stages can exchange data through managed shuffle instead of following one fixed serving tree.

BigQuery can even modify this execution graph while the query is running, adding repartitioning stages to improve data distribution and parallelism.

## 7. How does BigQuery execute distributed aggregations?

Distributed aggregation is the process of dividing aggregation work across multiple workers and combining their intermediate results.

Consider the following table:

```sql
CREATE TABLE sales.transactions (
    transaction_id INT64,
    country STRING,
    amount NUMERIC
);
```

Query:

```sql
SELECT
    country,
    SUM(amount) AS total_amount
FROM sales.transactions
GROUP BY country;
```

### Step 1: Parallel data scanning

Assume three workers receive the following data.

| Scan worker | Illustrative input records (country, amount) |
| --- | --- |
| Worker 1 | India 100; USA 200; India 300 |
| Worker 2 | USA 400; UK 500; India 600 |
| Worker 3 | UK 700; India 800; USA 900 |

Each worker reads its assigned data independently.

### Step 2: Local partial aggregation

Each worker calculates partial totals before exchanging data.

| Worker | India partial sum | USA partial sum | UK partial sum |
| --- | --- | --- | --- |
| Worker 1 | 400 | 200 | — |
| Worker 2 | 600 | 400 | 500 |
| Worker 3 | 800 | 900 | 700 |

Local aggregation can significantly reduce the number of records that must be transferred.

### Step 3: Shuffle by grouping key

All partial results associated with the same country are routed to a common destination partition.

[data-warehouse-diagram:bq-architecture-country-shuffle]

Conceptual key-based redistribution and final aggregation.

### Step 4: Final aggregation

The destination workers calculate the final totals.

| Country | Calculation     | Total amount |
| ------- | --------------- | ------------ |
| India   | 400 + 600 + 800 | 1,800        |
| USA     | 200 + 400 + 900 | 1,500        |
| UK      | 500 + 700       | 1,200        |

The final result is collected and made available to the user.

The actual number of stages, workers and shuffle partitions is determined by BigQuery rather than explicitly configured in the SQL.

### 7.1 Why is partial aggregation important?

Suppose we have one billion transactions, 1,000 workers and only 100 distinct countries.

Each worker processes approximately one million transactions.

If each worker produces one partial aggregate per country:

**1,000 workers × 100 country keys = 100,000 partial rows.**

Instead of exchanging one billion raw records, the query could exchange approximately 100,000 partial results under this simplified execution model.

[data-warehouse-diagram:bq-internals-partial-aggregation]

Illustrative best-case example with effective local aggregation and low grouping cardinality.

### 7.2 Can all aggregation functions be distributed efficiently?

Different aggregation functions have different intermediate-state requirements.

| Aggregation               | Partial state                  | Distributed behavior           |
| ------------------------- | ------------------------------ | ------------------------------ |
| `SUM()`                   | Local sum                      | Easy to combine                |
| `COUNT()`                 | Local count                    | Easy to combine                |
| `MIN()`                   | Local minimum                  | Easy to combine                |
| `MAX()`                   | Local maximum                  | Easy to combine                |
| `AVG()`                   | Sum and count                  | Easy to combine                |
| `COUNT(DISTINCT)`         | Distinct-value state           | Potentially expensive          |
| `APPROX_COUNT_DISTINCT()` | Compact approximate state      | More scalable                  |
| `ARRAY_AGG()`             | Collected values               | May consume substantial memory |
| Exact median              | Distribution or ordered values | Potentially expensive          |

#### Example: Distributed AVG

Assume two workers calculate:

| Worker   | Sum   | Count | Average |
| -------- | ----- | ----- | ------- |
| Worker 1 | 1,000 | 10    | 100     |
| Worker 2 | 9,000 | 30    | 300     |

Incorrect calculation:

**Unweighted average of worker averages = (100 + 300) / 2 = 200 (incorrect).**

Correct distributed calculation:

**Global AVG = sum(partial sums) / sum(partial non-null counts).**

**Global AVG = (1,000 + 9,000) / (10 + 30) = 250.**

[data-warehouse-diagram:bq-architecture-weighted-average]

Combine partial sums and counts of the non-null measure values, not averages alone. Validate compatible units/currencies and the intended null policy.

### 7.3 Why is COUNT DISTINCT expensive?

Consider:

```sql
SELECT COUNT(DISTINCT customer_id)
FROM transactions;
```

The same customer can appear on multiple workers.

Adding the local distinct counts would double-count customers that appear on more than one worker.

An exact distinct aggregation may therefore require significant redistribution and deduplication.

If approximate results are acceptable:

```sql
SELECT APPROX_COUNT_DISTINCT(customer_id)
FROM transactions;
```

For reusable approximate aggregation states, BigQuery also supports HyperLogLog++ sketch functions:

```sql
SELECT
    transaction_date,
    HLL_COUNT.INIT(customer_id) AS customer_sketch
FROM transactions
GROUP BY transaction_date;
```

These sketches can be merged with compatible HLL_COUNT operations and input contracts. They are approximate reusable states, unlike summing daily distinct counts; a person appearing on several dates must not be counted repeatedly.

The trade-off is that the result is an estimate rather than an exact count. This may be acceptable for website traffic analytics but not necessarily for financial reconciliation.

## 8. What happens internally when a SQL query is submitted?

Consider a real-world e-commerce analytics query:

```sql
SELECT
    c.country,
    COUNT(*) AS total_transactions,
    SUM(t.amount) AS total_revenue
FROM ecommerce.transactions AS t
JOIN ecommerce.customers AS c
    ON t.customer_id = c.customer_id
WHERE t.transaction_date >= DATE '2026-11-01'
  AND t.transaction_date < DATE '2026-12-01'
GROUP BY c.country
ORDER BY total_revenue DESC;
```

Assume:

| Table        | Size   | Records     |
| ------------ | ------ | ----------- |
| transactions | 100 TB | 100 billion |
| customers    | 50 GB  | 100 million |

The transaction table is partitioned by `transaction_date` and clustered by `customer_id`.

### 8.1 Complete query execution lifecycle

[data-warehouse-diagram:bq-architecture-query-lifecycle]

Conceptual lifecycle. Activities can overlap, caches may avoid full execution, and the optimizer can choose a different physical plan.

### Step 1: Query submission

The user submits SQL through the Google Cloud Console, `bq` CLI, REST API, BI tools or client libraries.

Python example:

```python
from google.cloud import bigquery

client = bigquery.Client(project="analytics-project", location="US")
query = """
SELECT country, SUM(amount) AS total_amount
FROM `analytics-project.sales.transactions`
GROUP BY country
"""
job = client.query(query)
results = job.result()
for row in results:
    print(row.country, row.total_amount)
```

BigQuery manages the query request and normally exposes job information, including a job ID, execution status and statistics.

### Step 2: Authentication and authorization

BigQuery validates the identity submitting the request and determines whether that identity has sufficient permissions.

Examples include:

- `bigquery.jobs.create` in the project where the query runs.
- `bigquery.tables.getData` on the relevant data, directly or through an authorized access mechanism.
- Applicable row-level security policies.
- Column-level access controls and data masking policies.

If permissions are insufficient, BigQuery rejects the operation or applies the appropriate data-access restrictions.

### Step 3: SQL parsing and semantic analysis

The engine validates the SQL and resolves referenced database objects.

It checks:

- SQL syntax.
- Whether tables and columns exist.
- Whether functions are valid.
- Data-type compatibility.
- Aggregation rules.
- Column references and aliases.

For example:

```sql
SELECT SUM(customer_name)
FROM customers;
```

This fails because `SUM()` cannot be applied directly to an ordinary string column.

The query is converted into an internal logical representation that the optimizer can analyze.

### Step 4: Metadata lookup

BigQuery retrieves relevant metadata, such as table schemas, partition information, clustering specifications and storage statistics.

For the example query:

```sql
WHERE t.transaction_date >= DATE '2026-11-01'
  AND t.transaction_date < DATE '2026-12-01'
```

If the table is partitioned by `transaction_date`, BigQuery can eliminate irrelevant partitions before scanning the data.

This is called **partition pruning**.

### Step 5: Query result cache evaluation

BigQuery checks whether eligible cached query results can satisfy the request.

If a valid cached result is available, full distributed query execution may be avoided.

For performance testing, cached query results can be disabled:

```python
job_config = bigquery.QueryJobConfig(
    use_query_cache=False,
)
job = client.query(query, job_config=job_config)
```

Disabling query-result caching does not eliminate every lower-level cache or storage optimization. Use comparable snapshots, projections, concurrency and reservation conditions, and repeat representative benchmarks.

### Step 6: Query optimization

The optimizer evaluates how to execute the SQL efficiently.

Potential optimizations include:

| Optimization                | Purpose                                                         |
| --------------------------- | --------------------------------------------------------------- |
| Column pruning              | Avoid reading unnecessary columns                               |
| Partition pruning           | Eliminate irrelevant partitions                                 |
| Block pruning               | Skip irrelevant clustered storage blocks                        |
| Predicate pushdown          | Apply filters as early as possible                              |
| Join reordering             | Choose a more efficient join sequence                           |
| Broadcast join              | Avoid large redistribution when one input is sufficiently small |
| Hash join                   | Distribute matching join keys to common destinations            |
| Partial aggregation         | Reduce intermediate records                                     |
| Materialized view rewriting | Reuse eligible precomputed results                              |

The exact optimizations selected depend on query semantics, available metadata and the execution engine.

### Step 7: Physical execution plan generation

BigQuery converts the optimized query into stages and execution steps.

A possible execution plan is:

[data-warehouse-diagram:bq-architecture-physical-plan]

This is an illustrative plan. The optimizer may combine, eliminate or introduce additional stages.

A stage represents a unit of distributed execution, while steps represent individual operations performed inside that stage.

Typical execution steps include `READ`, `FILTER`, `COMPUTE`, `JOIN`, `AGGREGATE`, `SORT` and `WRITE`.

### Step 8: Slot allocation

BigQuery determines the available processing capacity and assigns work units to slots.

The level of parallelism depends on:

- Input data size.
- Query complexity.
- Number of independent work units.
- Available slots.
- Reservation configuration.
- Concurrent workloads.
- Data distribution.

Suppose a scan has 2,000 independent work units but only 500 slots available. The scheduler can queue work and reuse capacity as units finish; this does not require a fixed 2,000-worker-to-slot mapping or guarantee equal-length waves.

### Step 9: Parallel reads from Colossus

Workers read the required storage blocks using Google's networking infrastructure.

For the example query, the transaction scan principally requires:

```text
customer_id
transaction_date
amount
```

The customer table scan principally requires:

```text
customer_id
country
```

Other columns do not need to be read unless required by additional operations or policies.

If the 100 TB transaction table contains 12 equally sized monthly periods, partition pruning reduces the relevant monthly data to approximately 8.33 TB.

If the required columns represent 10% of that data, the estimated transaction scan becomes approximately 0.83 TB.

[data-warehouse-diagram:bq-architecture-scan-reduction]

Hypothetical logical scan reduction. Excludes the customer table and assumes uniform monthly data distribution.

### Step 10: Distributed join execution

BigQuery must combine transaction records with matching customer records.

Two important distributed join strategies are broadcast joins and hash-based shuffle joins.

#### Broadcast join

If the customer-side input is sufficiently small, the engine may distribute it to workers processing the larger transaction dataset.

This avoids redistributing the entire larger input but requires replicating the smaller input.

A broadcast strategy is generally unsuitable when the supposedly small input is too large for efficient replication.

#### Distributed hash join

When both inputs are large, BigQuery may redistribute records according to the join key.

Corresponding customer IDs from both tables are routed to the same logical destination, allowing workers to perform local matching.

For the example involving a 50 GB customer table, the appropriate join strategy depends on the actual projected and filtered input size, available capacity and optimizer decisions.

### Step 11: Distributed aggregation

After the join, the engine aggregates transactions by country.

Workers can produce partial states such as:

```text
India: count = 100000, sum = 50000000
USA:   count = 200000, sum = 90000000
```

Those partial states are combined across workers to produce the final country-level results.

### Step 12: Dynamic execution and repartitioning

BigQuery does not necessarily execute a fixed physical plan from beginning to end.

Consider a skewed join key distribution:

| Partition   | Records    |
| ----------- | ---------- |
| Partition 1 | 10 million |
| Partition 2 | 12 million |
| Partition 3 | 9 million  |
| Partition 4 | 90 million |

[data-warehouse-diagram:bq-architecture-repartitioning]

Conceptual illustration preserving the total 121 million records. A single extremely hot join key cannot always be balanced by ordinary hash repartitioning.

BigQuery can introduce additional stages and change work distribution to improve execution parallelism.

However, certain data-skew problems still require SQL rewrites, pre-aggregation or changes to the data model.

### Step 13: Sorting and final result materialization

The final results are sorted according to:

```sql
ORDER BY total_revenue DESC
```

If the result contains only country-level totals, sorting is relatively inexpensive.

However, globally sorting billions of records is expensive because a global order must be established across distributed inputs.

Final query results can be written to a temporary result table or an explicitly configured destination table.

### Step 14: Return execution statistics

BigQuery exposes information including processed bytes, billed bytes, slot consumption, execution duration, stage details and shuffle statistics.

These metrics allow users to identify expensive or inefficient stages without accessing the underlying servers.

## 9. Understanding BigQuery slots and query performance

Slots are particularly important when investigating performance and capacity utilization.

### 9.1 What is total_slot_ms?

`total_slot_ms` represents accumulated slot usage measured in slot milliseconds.

For a simplified execution with constant parallelism:

**Total slot-ms = average active slots × execution duration in milliseconds.**

Consider:

```text
Slots used: 500
Duration:   20 seconds
```

**500 × 20,000 = 10,000,000 slot-ms.**

The query consumes 10 million slot milliseconds, equivalent to approximately 2.78 slot hours.

[data-warehouse-diagram:bq-slots-usage-integral]

At 500 average active slots for 20 seconds: 10,000,000 slot-ms / 3,600,000 = approximately 2.778 slot-hours. This measures cumulative usage, not a reservation invoice.

### 9.2 Do more slots always improve performance?

No.

The following table is a hypothetical scaling comparison, not measured BigQuery performance.

| Slots | Execution time | Slot seconds |
| ----- | -------------- | ------------ |
| 100   | 100 sec        | 10,000       |
| 200   | 55 sec         | 11,000       |
| 500   | 25 sec         | 12,500       |
| 1,000 | 15 sec         | 15,000       |
| 2,000 | 12 sec         | 24,000       |
| 5,000 | 11 sec         | 55,000       |

This illustrative example assumes all listed slots are active throughout each execution.

Increasing capacity may reduce latency, but total computational resource consumption may increase.

Scaling efficiency can be limited by serial operations, data skew, global sorting, shuffle overhead and insufficient independent work.

**Production consideration:** Optimize for both execution latency and total resource consumption rather than simply maximizing slot availability.

## 10. How would you monitor BigQuery's internal execution?

BigQuery exposes distributed query execution statistics through:

| Monitoring interface                    | Purpose                                             |
| --------------------------------------- | --------------------------------------------------- |
| Execution Details                       | Visual stage-level execution graph                  |
| `INFORMATION_SCHEMA.JOBS`               | Query history and resource consumption              |
| `INFORMATION_SCHEMA.JOBS_TIMELINE`      | Time-based execution statistics                     |
| `jobs.get` REST API                     | Detailed query execution plan                       |
| Query Performance Insights              | Identification of potential performance bottlenecks |
| Cloud Monitoring                        | Operational monitoring and alerting                 |
| BigQuery administrative resource charts | Capacity and workload utilization                   |

These interfaces provide visibility into query performance despite BigQuery's managed architecture.

### 10.1 Identify expensive queries

```sql
SELECT
    job_id,
    user_email,
    creation_time,
    start_time,
    end_time,
    TIMESTAMP_DIFF(
        start_time,
        creation_time,
        MILLISECOND
    ) AS queue_time_ms,
    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_time_ms,
    total_bytes_processed / POW(1024, 4)
        AS processed_tib,
    total_bytes_billed / POW(1024, 4)
        AS billed_tib,
    total_slot_ms / 3600000.0
        AS slot_hours,
    cache_hit,
    query
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 24 HOUR
)
AND job_type = 'QUERY'
AND statement_type != 'SCRIPT'
AND state = 'DONE'
AND error_result IS NULL
ORDER BY total_slot_ms DESC
LIMIT 20;
```

The start_time minus creation_time value is a pre-execution delay proxy, not a precise isolation of admission queueing. The job list is project-wide and includes cache_hit for interpretation. Label or filter the intended workload, and do not attribute all bytes of a multi-table query to a single table.

Replace `region-us` with the actual location of your BigQuery jobs and execute the monitoring query in that location.

### 10.2 Calculate average slots consumed

```sql
SELECT
    job_id,
    total_slot_ms,
    total_slot_ms / 3600000.0 AS slot_hours,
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
    ) AS average_slots
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 1 DAY
)
AND job_type = 'QUERY'
AND statement_type != 'SCRIPT'
AND state = 'DONE'
ORDER BY total_slot_ms DESC;
```

Example derived measurements (execution_ms converted to seconds):

| Job   | Execution time | Average slots | Slot hours |
| ----- | -------------- | ------------- | ---------- |
| Job A | 20 sec         | 500           | 2.78       |
| Job B | 60 sec         | 200           | 3.33       |
| Job C | 10 sec         | 2,000         | 5.56       |

Job C is the fastest but consumes the most computational resources.

### 10.3 Identify expensive execution stages

```sql
SELECT
    j.job_id,
    s.id AS stage_id,
    s.name AS stage_name,
    s.records_read,
    s.records_written,
    s.shuffle_output_bytes,
    s.shuffle_output_bytes_spilled,
    s.slot_ms,
    SAFE_DIVIDE(
        s.slot_ms,
        s.end_ms - s.start_ms
    ) AS average_stage_slots
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT AS j
CROSS JOIN UNNEST(j.job_stages) AS s
WHERE j.creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 1 DAY
)
AND j.job_id = 'your_job_id'
ORDER BY s.slot_ms DESC;
```

The query can reveal whether a particular join or aggregation stage is responsible for high resource usage.

The [JOBS reference](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs) notes that job_stages is empty for queries reading tables with row-level access policies. An empty UNNEST result therefore does not prove no work or shuffle occurred. Stage averages and peaks are not additive across overlapping stages.

### 10.4 Important execution metrics

| Metric                | What it indicates                       |
| --------------------- | --------------------------------------- |
| Records read          | Input data volume                       |
| Records written       | Intermediate or output data volume      |
| Shuffle output bytes  | Data exchanged between stages           |
| Shuffle bytes spilled | Intermediate data spilled beyond memory |
| Slot milliseconds     | Computational resource consumption      |
| Average compute time  | Typical processing time across workers  |
| Maximum compute time  | Slowest worker processing time          |
| Wait time             | Time spent waiting for work scheduling  |
| Read time             | Time associated with reading inputs     |
| Write time            | Time associated with output operations  |

A large difference between average and maximum worker processing times may indicate skew or straggling work units.

### 10.5 How would you troubleshoot a slow query?

| Observation                                  | Possible root cause                                         | Recommended action                                  |
| -------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| Very high bytes processed                    | Missing partition filters or unnecessary columns            | Apply pruning and column selection                  |
| High shuffle output                          | Large joins or high-cardinality aggregations                | Filter and pre-aggregate data                       |
| High shuffle spill                           | Insufficient shuffle capacity or large intermediate results | Reduce intermediate volume; evaluate capacity       |
| High wait time                               | Slot contention                                             | Investigate reservations and concurrency            |
| One worker takes much longer                 | Data skew                                                   | Investigate key distribution                        |
| Join output much larger than input           | Many-to-many or exploding join                              | Validate join conditions and cardinality            |
| Slow final stage                             | Large global sort or single large group                     | Reduce result volume or redesign operation          |
| High slot consumption with low bytes scanned | Compute-intensive SQL                                       | Optimize functions, expressions and transformations |

Google's execution graph and performance insights are particularly useful for distinguishing storage-scan problems, shuffle bottlenecks and slot contention.

## 11. BigQuery architecture compared with Apache Spark, Snowflake and Redshift

Since these systems all support distributed analytical workloads, understanding their architectural differences is important.

| Feature                 | BigQuery                                            | Apache Spark                             | Snowflake                        | Amazon Redshift                                     |
| ----------------------- | --------------------------------------------------- | ---------------------------------------- | -------------------------------- | --------------------------------------------------- |
| Execution engine        | Dremel                                              | Spark SQL / Catalyst / execution engine  | Snowflake query engine           | Redshift MPP engine                                 |
| Persistent storage      | Colossus                                            | External storage such as S3, GCS or HDFS | Cloud-based managed storage      | Managed or local storage, depending on architecture |
| Compute abstraction     | Slots                                               | Executors and cores                      | Virtual warehouses               | Nodes, slices or serverless RPUs                    |
| Resource management     | Google-managed                                      | YARN, Kubernetes or managed platform     | Snowflake-managed                | AWS-managed                                         |
| Data exchange           | Distributed shuffle                                 | Spark shuffle                            | Distributed data exchange        | Data redistribution                                 |
| Storage representation | Capacitor | External Parquet/ORC; table formats such as Iceberg | Micro-partitions | Columnar storage blocks |
| Compute provisioning    | Serverless                                          | Deployment-dependent                     | Warehouse configuration          | Provisioned or serverless                           |
| Distribution keys       | No user-managed distribution keys for native tables | Configurable partitioning                | No traditional distribution keys | Configurable or automatic distribution              |

Spark is a processing engine rather than a warehouse with one native persistent file format. Iceberg is a table format, while Parquet/ORC are file formats; Snowflake micro-partitions and Redshift blocks describe storage organization. The comparison does not imply that these are interchangeable format types.

### 11.1 BigQuery vs. Spark execution terminology

| BigQuery concept        | Closest Spark analogy           |
| ----------------------- | ------------------------------- |
| Query job               | Spark job or SQL execution      |
| Execution stage         | Spark stage                     |
| Work unit               | Spark task                      |
| Slot                    | Abstract processing capacity    |
| Distributed shuffle     | Spark shuffle                   |
| Adaptive repartitioning | Adaptive Query Execution        |
| Query execution graph   | Spark DAG                       |
| Colossus                | External distributed storage    |
| Borg                    | Infrastructure resource manager |

These are conceptual analogies, not exact one-to-one mappings.

For example, Spark users can explicitly configure:

```python
spark.conf.set("spark.sql.shuffle.partitions", "400")
```

BigQuery does not normally expose an equivalent user-configurable shuffle partition count.

Instead, the engine determines work partitioning and can adapt it during query execution.

### 11.2 What responsibilities does BigQuery remove?

In a self-managed distributed processing environment, engineers may need to configure executor counts, executor memory, driver memory, shuffle partitions, disk capacity, node placement and cluster autoscaling.

BigQuery abstracts most of those infrastructure responsibilities.

However, data engineers are still responsible for designing efficient schemas, selecting partitioning and clustering strategies, optimizing SQL, controlling query costs, configuring appropriate workload capacity and monitoring SLAs.

**Serverless does not mean optimization-free.**

## 12. Advantages and limitations of BigQuery's internal architecture

### Advantages

| Advantage                         | Explanation                                          |
| --------------------------------- | ---------------------------------------------------- |
| Independent scalability           | Storage and compute can grow independently           |
| High parallelism                  | Large workloads are divided across many workers      |
| Reduced infrastructure management | No direct database server administration             |
| Efficient analytical storage      | Columnar representation reduces unnecessary reads    |
| Elastic compute                   | Capacity can adapt to changing workload requirements |
| Distributed aggregation           | Partial results reduce centralized processing        |
| Fault-tolerant infrastructure     | Underlying infrastructure failures are managed       |
| Adaptive execution                | Work distribution can change during execution        |
| Nested data support               | Hierarchical data can be processed efficiently       |

### Limitations

| Limitation                       | Explanation                                                              |
| -------------------------------- | ------------------------------------------------------------------------ |
| Limited infrastructure control   | Cannot directly configure worker machines or shuffle partitions          |
| Performance variability          | Concurrent workloads and dynamic execution can affect latency            |
| Expensive distributed operations | Large joins and aggregations can generate significant shuffle            |
| Data skew                        | Uneven key distribution can create bottlenecks                           |
| Cost risks                       | Poor SQL can scan excessive data or consume unnecessary capacity         |
| Vendor dependence                | Native storage and execution infrastructure are proprietary              |
| OLTP limitations                 | Not designed primarily for high-frequency transactional point operations |

## 13. Production example: Designing a petabyte-scale analytics platform

Suppose an e-commerce organization has the following requirements:

| Requirement          | Value            |
| -------------------- | ---------------- |
| Historical data      | 1 PB             |
| Daily ingestion      | 10 TB            |
| Concurrent users     | 500              |
| Peak analytical jobs | 1,000            |
| Dashboard SLA        | Under 10 seconds |
| Batch pipeline SLA   | Under 30 minutes |

### Recommended architecture

[data-warehouse-diagram:bq-architecture-enterprise-platform]

The PB/TB examples use decimal planning units. Dataset size alone cannot determine capacity, concurrency admission or latency. Validate peak arrivals, queue policy, freshness and representative execution behavior.

### Implementation strategy

**1. Partition large fact tables**

```sql
CREATE TABLE analytics.transactions (
    transaction_id INT64,
    transaction_date DATE,
    customer_id INT64,
    country STRING,
    amount NUMERIC,
    status STRING
)
PARTITION BY transaction_date
CLUSTER BY customer_id, country
OPTIONS (
    require_partition_filter = TRUE
);
```

This helps prevent accidental full-history scans and improves storage pruning for suitable queries.

**2. Configure independent workload capacity**

Create reservations for ETL, dashboards and exploratory analytics, where capacity-based pricing is appropriate.

Assign projects or workloads to reservations and configure idle capacity sharing and autoscaling according to isolation requirements.

**3. Precompute common dashboard aggregations**

```sql
CREATE MATERIALIZED VIEW
    analytics.daily_country_revenue
PARTITION BY transaction_date
AS
SELECT
    transaction_date,
    country,
    COUNT(*) AS transaction_count,
    SUM(amount) AS total_revenue
FROM analytics.transactions
WHERE transaction_date >= DATE '2026-01-01'
  AND transaction_date < DATE '2027-01-01'
GROUP BY
    transaction_date,
    country;
```

The materialized-view example is aligned to the base date partition and explicitly covers calendar 2026. Queries outside that interval need the base table or another approved view. It illustrates transaction totals, not a complete recognized-revenue definition. Validate SQL eligibility, refresh cost, source mutations and conditional smart tuning in the [materialized-view guide](https://docs.cloud.google.com/bigquery/docs/materialized-views-create).

**4. Protect against unexpectedly expensive queries**

```python
job_config = bigquery.QueryJobConfig(
    maximum_bytes_billed=2 * 1024**4,
    use_query_cache=False,
)
```

This configures a 2 TiB maximum billed-byte guardrail for an applicable on-demand job and disables query-result caching. It is only a configuration object until passed to client.query; it neither caps elapsed time nor purchases slot capacity. These examples were not run against a BigQuery project.

**5. Monitor and optimize continuously**

Track query latency, slot consumption, shuffle spill, processed bytes, queue duration, failure rates and reservation utilization.

The capacity needed to achieve the specified SLAs cannot be determined from the dataset size alone. Benchmark representative queries and concurrent workloads before finalizing reservations and autoscaling limits.

## 14. Important senior-level interview follow-up questions

| Question                                                  | Answer                                                                                         |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Is Dremel a storage engine?                               | No. It is the foundation of BigQuery's distributed query execution engine.                     |
| Is Colossus the same as Capacitor?                        | No. Colossus is distributed storage infrastructure; Capacitor is the internal columnar format. |
| Is Jupiter responsible for query scheduling?              | No. Jupiter provides network communication.                                                    |
| Is Borg the same as Kubernetes?                           | No. Borg is Google's internal cluster manager that influenced Kubernetes.                      |
| Is a slot equivalent to a CPU core?                       | No. It abstracts multiple computational resources.                                             |
| Does BigQuery always execute queries using a strict tree? | No. Modern execution uses dynamic stage-based graphs.                                          |
| Does every query require shuffle?                         | No. Some scans and computations can execute without substantial redistribution.                |
| Can BigQuery modify a query plan during execution?        | Yes. It can introduce stages and adjust work distribution.                                     |
| Does increasing slots always reduce latency?              | No. Parallelism and other bottlenecks determine scaling efficiency.                            |
| Does `LIMIT 10` necessarily reduce bytes scanned?         | No. Limiting output does not inherently limit input scanning.                                  |
| Does serverless mean unlimited compute?                   | No. Quotas, reservations, available capacity and workload concurrency still matter.            |
| Does BigQuery require a user-defined distribution key?    | No. Distribution of native table data and intermediate query work is managed internally.       |
| Can BigQuery experience data skew?                        | Yes. Distributed joins and aggregations can suffer from uneven key distribution.               |
| Does query data permanently reside on compute workers?    | No. Persistent native table storage is independent of query compute.                           |

## 15. Interview-ready answer

> BigQuery is a serverless, massively parallel analytical data warehouse built on four foundational Google technologies: Dremel, Colossus, Jupiter and Borg.
>
> Dremel is the distributed SQL query engine responsible for executing analytical operations. Its original architecture uses hierarchical execution trees where leaf workers scan and process data, intermediate servers combine partial results, and a root coordinator produces the final output. Modern BigQuery extends this model into dynamic execution graphs consisting of multiple distributed stages.
>
> Colossus provides persistent distributed storage. BigQuery stores native table data using its optimized Capacitor columnar format, enabling efficient column projection, compression and storage pruning.
>
> Jupiter is Google's high-bandwidth networking infrastructure. It enables compute workers to read distributed storage and exchange intermediate results during operations such as joins and aggregations.
>
> Borg manages the underlying computational infrastructure, while BigQuery's scheduling mechanisms allocate slots to distributed query work based on available capacity and workload requirements.
>
> When a SQL query is submitted, BigQuery authenticates the user, validates the SQL, retrieves metadata, optimizes the query and generates a distributed execution plan. Workers read relevant columnar data from Colossus, execute filters and calculations, exchange intermediate data through distributed shuffle, perform partial and final aggregations, and materialize the result.
>
> BigQuery can also adapt its execution plan while the query is running to improve work distribution.
>
> The primary architectural advantage is the separation of storage and compute, which enables independent scalability, high parallelism and reduced infrastructure management. However, efficient partitioning, clustering, SQL design and capacity management remain essential for controlling performance and cost.

## 16. Quick revision summary

| Component           | Keyword to remember                |
| ------------------- | ---------------------------------- |
| Dremel              | Distributed query processing       |
| Colossus            | Persistent distributed storage     |
| Capacitor           | Columnar storage format            |
| Jupiter             | High-bandwidth networking          |
| Borg                | Infrastructure orchestration       |
| Slot                | Virtual computational capacity     |
| Mixer               | Intermediate aggregation           |
| Shuffle             | Distributed data exchange          |
| Execution stage     | Parallel unit of query execution   |
| Execution DAG       | Dependencies between stages        |
| Repartitioning      | Adaptive work redistribution       |
| Partial aggregation | Reduced intermediate data          |
| `total_slot_ms`     | Computational resource consumption |
| Partition pruning   | Reduced storage scanning           |
| Reservation         | Workload capacity management       |

### Official references

- [BigQuery under the hood](https://cloud.google.com/blog/products/bigquery/bigquery-under-the-hood)
- [Dremel: Interactive Analysis of Web-Scale Datasets](https://research.google/pubs/dremel-interactive-analysis-of-web-scale-datasets-2/)
- [Dremel: A Decade of Interactive SQL Analysis at Web Scale](https://research.google/pubs/dremel-a-decade-of-interactive-sql-analysis-at-web-scale/)
- [BigQuery query plan and timeline](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation)
- [Understanding BigQuery slots](https://docs.cloud.google.com/bigquery/docs/slots)
- [BigQuery storage overview](https://docs.cloud.google.com/bigquery/docs/storage_overview)

The execution diagrams, capacity allocations and performance calculations above are explanatory models, not measured Google benchmarks. Google manages many internal implementation details that are not publicly exposed.

**The most important concept to remember:** BigQuery's performance comes from the combination of distributed columnar storage, elastic parallel computation, high-speed networking, efficient intermediate aggregation and adaptive execution—not from any single technology alone.
