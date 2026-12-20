# What happens internally when you execute a SQL query against a distributed data warehouse?

When you execute a SQL query against a distributed data warehouse such as Amazon Redshift, Snowflake, or Google BigQuery, the warehouse does not simply read records from storage and return the results.

It converts the SQL statement into an optimized, distributed execution plan that can be executed across multiple compute resources in parallel.

The primary objectives of the query engine are to:

- Minimize the amount of data scanned.
- Minimize network communication between workers.
- Maximize CPU and memory utilization.
- Exploit parallel processing.
- Choose efficient join and aggregation strategies.
- Minimize disk spilling and unnecessary computation.
- Reduce query execution time and infrastructure cost.

## 1. End-to-end SQL query execution lifecycle

Consider an e-commerce data warehouse containing the following tables:

| Table     | Number of records | Size   |
| --------- | ----------------- | ------ |
| orders    | 10 billion        | 5 TB   |
| customers | 100 million       | 50 GB  |
| products  | 1 million         | 500 MB |

Suppose a business analyst executes the following query:

```sql
SELECT
    c.country,
    SUM(o.amount) AS total_revenue
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
WHERE o.order_date >= DATE '2026-01-01'
  AND o.order_date < DATE '2026-02-01'
GROUP BY c.country
ORDER BY total_revenue DESC
LIMIT 10;
```

The query engine must identify the top 10 countries by revenue for January 2026. The revenue examples assume a common reporting currency or an approved conversion policy. For repeatable selection when revenues tie at the Top-10 boundary, define a consistent secondary ordering key.

#### Query execution architecture

[data-warehouse-diagram:execution-sql-lifecycle]

Although the internal terminology differs across data warehouses, the fundamental execution lifecycle is broadly similar.

| Phase             | Responsibility                               |
| ----------------- | -------------------------------------------- |
| Query submission  | Accept SQL and establish execution context   |
| Parsing           | Validate SQL grammar                         |
| Semantic analysis | Resolve tables, columns, functions and types |
| Logical planning  | Represent relational operations              |
| Optimization      | Select efficient execution strategies        |
| Physical planning | Select concrete execution algorithms         |
| Scheduling        | Allocate work to compute resources           |
| Execution         | Perform distributed computation              |
| Result collection | Finalize and return results                  |

Some warehouses may bypass portions of this lifecycle when a valid cached query result is available, subject to the engine's required authorization and reuse checks.

## 2. SQL parsing

Parsing is the process of converting a SQL statement from plain text into a structured representation that the database engine can understand.

It consists of two major operations.

### 2.1 Lexical analysis — Tokenization

The lexer breaks the SQL statement into individual tokens.

For example:

```sql
SELECT customer_id, SUM(amount)
FROM orders
WHERE amount > 1000
GROUP BY customer_id;
```

| Token       | Category        |
| ----------- | --------------- |
| SELECT      | Keyword         |
| customer_id | Identifier      |
| SUM         | Function        |
| amount      | Identifier      |
| FROM        | Keyword         |
| orders      | Identifier      |
| WHERE       | Keyword         |
| >           | Operator        |
| 1000        | Numeric literal |
| GROUP BY    | Keywords        |

These tokens are passed to the parser.

### 2.2 Syntax analysis

The parser validates whether the tokens follow the SQL grammar and constructs an **Abstract Syntax Tree (AST)**.

For the preceding query:

[data-warehouse-diagram:execution-abstract-syntax-tree]

At this stage, the engine understands the structure of the statement, but it has not necessarily determined whether the referenced tables or columns exist.

For example:

```sql
SELEC customer_id FROM orders;
```

This fails during parsing because `SELEC` is not a valid SQL keyword in this context.

However:

```sql
SELECT invalid_column FROM orders;
```

This is syntactically valid. It generally fails during semantic analysis instead.

## 3. Semantic analysis

Semantic analysis determines whether the SQL statement is meaningful and valid within the database environment.

The semantic analyzer, sometimes called the **binder**, resolves references using the system catalog and execution context.

### 3.1 Table and column resolution

Consider:

```sql
SELECT customer_id
FROM orders;
```

The engine determines:

- Which database and schema contain `orders`.
- Whether the table exists.
- Whether `customer_id` exists.
- The column's data type.
- Whether the user has the required permissions.

A fully qualified reference might resolve to:

```text
production.sales.orders.customer_id
```

### 3.2 Alias resolution

```sql
SELECT o.customer_id
FROM orders o;
```

The analyzer associates alias `o` with the `orders` table.

For queries involving multiple tables, it also checks for ambiguous references.

```sql
SELECT customer_id
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

If both tables contain `customer_id`, the unqualified reference is ambiguous.

The corrected query is:

```sql
SELECT o.customer_id
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

### 3.3 Data type validation

Consider:

```sql
SELECT amount + order_date
FROM orders;
```

The analyzer determines whether the operation is supported for the corresponding data types.

Depending on the SQL dialect, it may reject the expression or resolve it to a supported operation.

It also introduces implicit type conversions when permitted.

```sql
WHERE customer_id = '1001'
```

If `customer_id` is an integer, the engine might convert the string literal into an integer.

However, implicit conversions that require transforming an entire column can negatively affect pruning, join performance, and CPU utilization.

### 3.4 Aggregate validation

```sql
SELECT customer_id, amount, SUM(amount)
FROM orders
GROUP BY customer_id;
```

Most warehouse engines reject this query because `amount` is neither grouped nor aggregated.

### 3.5 Security and access control

During authorization and planning, depending on the engine, the warehouse evaluates applicable security rules, including table permissions, column-level access, row-level security, masking policies, and authorized views.

For example, a row-level security policy could effectively restrict an analyst's access to:

```sql
WHERE region = 'INDIA'
```

These restrictions become part of the query's effective semantics and must remain enforced during optimization and execution.

### 3.6 Metadata retrieval

The engine obtains relevant metadata, which may include:

| Metadata                  | Purpose                       |
| ------------------------- | ----------------------------- |
| Table schema              | Column and type resolution    |
| Table size                | Scan cost estimation          |
| Row count                 | Cardinality estimation        |
| Partition information     | Partition pruning             |
| Min-max statistics        | Data skipping                 |
| Distribution information  | Join planning                 |
| Number of distinct values | Selectivity estimation        |
| Histograms                | Estimating value distribution |
| Constraints               | Valid query transformations   |

Not every warehouse collects or exposes all these statistics in the same way.

## 4. What is a logical execution plan?

A logical execution plan represents **what operations must be performed**, without necessarily specifying the algorithms or distributed infrastructure used to perform them.

It is based on relational algebra.

Common logical operators include:

| Operator    | Responsibility                |
| ----------- | ----------------------------- |
| Scan        | Read a relation               |
| Selection   | Filter records                |
| Projection  | Select columns or expressions |
| Join        | Combine relations             |
| Aggregation | Group and summarize records   |
| Sort        | Order records                 |
| Limit       | Restrict output records       |
| Union       | Combine result sets           |

Consider the original revenue query.

Its initial logical plan could look like this:

[data-warehouse-diagram:execution-logical-operator-plan]

This plan does not specify:

- Whether to use a hash join or merge join.
- Whether to broadcast the customer table.
- How many workers should execute the query.
- How intermediate results should be distributed.
- How much memory should be allocated.
- Whether intermediate results should spill to disk.

These decisions are made during optimization and physical planning.

#### SQL logical processing order

The conceptual evaluation order of a SQL query is generally:

```text
FROM / JOIN
     ↓
WHERE
     ↓
GROUP BY
     ↓
HAVING
     ↓
SELECT
     ↓
DISTINCT
     ↓
ORDER BY
     ↓
LIMIT
```

This is not necessarily the physical execution order.

A query optimizer can reorder operations whenever it can preserve the original SQL semantics.

## 5. Query optimization

The initial logical plan may be correct but highly inefficient.

A query optimizer transforms it into a more efficient equivalent plan.

There are two major optimization approaches:

| Optimization technique        | Approach                                          |
| ----------------------------- | ------------------------------------------------- |
| Rule-based optimization (RBO) | Applies known transformation rules                |
| Cost-based optimization (CBO) | Estimates the cost of alternative execution plans |

Modern warehouses generally combine both approaches.

### 5.1 Predicate pushdown

Consider:

```sql
SELECT *
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
WHERE o.order_date = DATE '2026-01-01';
```

An inefficient implementation could join the entire orders table with customers and then apply the date filter.

A better implementation filters the orders table before the join.

[data-warehouse-diagram:execution-early-predicate-filter]

If the date filter selects only 10 million orders, the optimizer reduces the join input dramatically. Partition pruning and data skipping could also reduce the original scan.

Predicate pushdown must respect SQL semantics. For example, moving predicates across an outer join is not always valid.

### 5.2 Projection pushdown

Consider an orders table containing 100 columns.

```sql
SELECT customer_id, SUM(amount)
FROM orders
GROUP BY customer_id;
```

Only two columns are required.

The optimizer removes unnecessary columns from the scan and intermediate execution plan.

Assume an illustrative equal-sized column distribution:

| Equal-sized-column illustration | Data read |
| --- | --- |
| All 100 columns | 5 TB |
| Two required columns | 100 GB |
| Potential column-data reduction | 98% |

Actual savings depend on referenced filter and join columns, compression, encoding and column sizes.

This reduces storage I/O, memory usage, serialization overhead and potentially network communication.

### 5.3 Constant folding

```sql
WHERE amount > (500 * 2)
```

The optimizer may rewrite this as:

```sql
WHERE amount > 1000
```

The expression is evaluated once during optimization rather than repeatedly during execution.

### 5.4 Partition pruning

If the orders table is partitioned by `order_date`:

```sql
WHERE order_date = DATE '2026-01-01'
```

The optimizer identifies which partitions need to be scanned.

For a table containing 365 equally sized daily partitions, only one relevant partition may need to be read.

### 5.5 Join elimination

Consider:

```sql
SELECT o.order_id, o.amount
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

No columns from `customers` are required in the output.

If the optimizer can establish that every order has exactly one matching customer, based on valid constraints or other supported guarantees, it may eliminate the join.

Without that guarantee, eliminating the join could change the result.

This is particularly important in warehouses where primary and foreign key constraints may be informational rather than enforced.

### 5.6 Join reordering

Suppose a query joins three tables:

| Table     | Records     |
| --------- | ----------- |
| orders    | 1 billion   |
| customers | 100 million |
| countries | 200         |

```sql
SELECT SUM(o.amount)
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
JOIN countries co
    ON c.country_id = co.country_id
WHERE co.country_name = 'India';
```

The optimizer can compare:

**Plan A:**

```text
Orders JOIN Customers
         ↓
JOIN Countries
         ↓
Filter India
```

**Plan B:**

```text
Filter Countries for India
         ↓
JOIN Customers
         ↓
JOIN Orders
```

Plan B may be significantly cheaper because it filters customers before they participate in the large orders join.

For inner joins, the optimizer has considerable freedom to change the join order. Outer joins and certain other operations introduce additional constraints.

## 6. What is a cost-based optimizer (CBO)?

A cost-based optimizer evaluates alternative execution strategies and selects a plan based on estimated resource consumption and execution cost.

The cheapest plan is not necessarily the plan containing the fewest operators.

For example, adding a repartition or partial aggregation operation may substantially reduce the total cost of a distributed query.

### 6.1 What costs are considered?

A simplified conceptual cost function is:

**Conceptual cost = w₁ × CPU + w₂ × I/O + w₃ × Network + w₄ × Memory + w₅ × Spill costs.**

Where the weights represent the relative importance assigned to different resources.

| Cost component | Explanation                                             |
| -------------- | ------------------------------------------------------- |
| CPU            | Expression evaluation, hashing, sorting and aggregation |
| Storage I/O    | Data read from local or remote storage                  |
| Network        | Redistribution of data between workers                  |
| Memory         | Intermediate state, hash tables and buffers             |
| Disk spilling  | Temporary writes and subsequent reads                   |
| Parallelism    | Ability to distribute work efficiently                  |
| Startup        | Initialization and coordination overhead                |

Actual cost models vary between engines. Optimizer cost is generally not a direct prediction of monetary charges or exact execution time.

Trino, for example, uses [cost-based join order and distribution selection](https://trino.io/docs/current/optimizer/cost-based-optimizations.html) when the necessary connector table statistics are available.

### 6.2 Cardinality estimation

Cardinality estimation predicts how many records will be produced by an operation.

Suppose:

```sql
SELECT *
FROM customers
WHERE country = 'India';
```

The table contains 100 million records and 100 distinct countries.

Assuming uniform distribution:

**Uniform estimate = 100,000,000 rows / 100 countries.**

**Estimated rows = 1,000,000.**

However, customers may not be distributed uniformly.

| Hypothetical filtered-customer count | Rows |
| --- | --- |
| Uniform-distribution estimate | 1 million |
| Actual output | 40 million |
| Underestimation factor | 40× |

An estimation error of this magnitude can lead to:

- Incorrect broadcast join selection.
- Insufficient memory for hash tables.
- Excessive disk spilling.
- Poor join ordering.
- Inadequate execution parallelism.
- Unexpectedly long query execution.

### 6.3 Join cardinality estimation

A simplified estimation formula for an equality join is:

**Simplified equality-join estimate ≈ Rows(R) × Rows(S) / max(NDV(R.k), NDV(S.k)).**

Here, NDV means the number of distinct values in the join column.

Suppose:

```text
Orders:
    1 billion rows
    100 million distinct customer IDs

Customers:
    100 million rows
    100 million distinct customer IDs
```

Estimated join output:

**Example join estimate = 10⁹ × 10⁸ / 10⁸ = 10⁹ rows.**

Approximately one billion rows.

This formula is only an approximation. It assumes conditions such as relatively uniform key frequencies and appropriate overlap between the key domains.

Null values, skew, filtering, correlated columns, and duplicate business keys can make the actual result very different.

### 6.4 Statistics used by the optimizer

| Statistic          | Why it matters                                        |
| ------------------ | ----------------------------------------------------- |
| Row count          | Estimates input size                                  |
| Average row width  | Estimates memory and network consumption              |
| Distinct values    | Estimates join and grouping cardinality               |
| Null count         | Improves predicate selectivity                        |
| Histograms         | Models nonuniform value distributions                 |
| Most common values | Identifies skewed keys                                |
| Min-max values     | Supports data skipping                                |
| Column correlation | Improves combined predicate estimates where supported |

For example:

```sql
WHERE country = 'India'
  AND currency = 'INR'
```

These columns are strongly correlated.

An optimizer assuming statistical independence may significantly underestimate the number of matching rows.

### 6.5 Join order search

For a query joining many tables, evaluating every possible execution plan becomes expensive.

Even the number of simple table orderings grows factorially.

| Number of tables | Possible table orderings |
| ---------------- | ------------------------ |
| 3                | 6                        |
| 5                | 120                      |
| 10               | 3,628,800                |
| 15               | 1,307,674,368,000        |

The actual plan search space may be even larger when different join tree structures, algorithms, and distribution strategies are included.

Optimizers therefore use techniques such as dynamic programming, memoization, heuristic search, cost-based pruning and restricted search spaces.

There is a trade-off between spending more time finding a better plan and executing the query sooner.

### 6.6 Production considerations

For systems such as Redshift, maintaining appropriate optimizer statistics is important.

```sql
ANALYZE orders;
ANALYZE customers;
```

Other warehouses manage relevant metadata and statistics automatically.

When a query performs unexpectedly poorly, investigate whether:

- Statistics are stale or inaccurate.
- Data distribution has changed.
- A large table was incorrectly estimated to be small.
- Multiple predicates are correlated.
- Intermediate results are much larger than estimated.
- Expressions make selectivity difficult to estimate.

A cost-based optimizer selects the best plan it can find using its available information. It does not guarantee a globally optimal plan.

## 7. Logical execution plan vs. physical execution plan

The logical plan describes the required relational operations.

The physical plan describes the specific methods used to execute those operations.

| Aspect             | Logical plan             | Physical plan                        |
| ------------------ | ------------------------ | ------------------------------------ |
| Primary question   | What should be executed? | How should it be executed?           |
| Representation     | Relational operations    | Concrete execution operators         |
| Join               | Logical inner join       | Hash join, merge join, nested loop   |
| Aggregation        | Group by                 | Hash aggregation, sort aggregation   |
| Data access        | Table scan               | Columnar scan, partition scan        |
| Distribution       | Generally abstract       | Broadcast, repartition, gather       |
| Parallelism        | Generally abstract       | Tasks, workers, execution stages     |
| Hardware awareness | Limited                  | More resource and architecture aware |
| Statistics         | Used during optimization | Influence algorithm selection        |

### 7.1 Physical execution plan example

For the original revenue query, the optimizer might produce the following physical plan.

[data-warehouse-diagram:execution-physical-operator-plan]

This is an illustrative physical plan. An actual warehouse might select different join algorithms, eliminate exchanges using existing distribution, or introduce additional optimization steps.

### 7.2 How does the optimizer choose a join algorithm?

#### A. Hash join

A hash join is commonly used for large equality joins.

```sql
SELECT *
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

The algorithm has two major phases.

**Build phase:**

Read the selected build-side input and create a hash table indexed by the join key.

```text
Hash table:

101 → Alice, India
102 → David, USA
103 → John, UK
```

**Probe phase:**

Read records from the other input and look up matching keys in the hash table.

```text
Order 1001, customer 101
        ↓
Hash lookup for 101
        ↓
Order 1001, Alice, India
```

Expected computational complexity is approximately:

**Expected hash-join work ≈ O(N + M + K), including K output rows.**

Where K is the number of output records, assuming efficient hashing.

The disadvantage is that the build-side hash table requires memory. If it becomes too large, the engine may partition and spill data to temporary storage.

#### B. Sort-merge join

Both inputs are sorted on the join key, if they are not already suitably ordered.

```text
Orders:       101, 101, 102, 103, 105
Customers:    101, 102, 103, 104, 105
```

The engine advances through the sorted inputs and identifies matching keys.

Once sorted, the merge phase has a cost roughly proportional to input and output sizes.

This can be efficient when tables are already sorted and suitably distributed. Otherwise, sorting and redistribution may be expensive.

#### C. Nested loop join

For every row in one input, the engine searches or evaluates matching rows from the other input.

A basic nested loop has complexity:

**Basic nested-loop work ≈ O(N × M).**

It can be useful for small inputs, Cartesian joins, or certain inequality joins, but becomes expensive for large datasets.

| Join algorithm   | Best suited for                            | Primary limitation             |
| ---------------- | ------------------------------------------ | ------------------------------ |
| Hash join        | Large equality joins                       | Memory consumption             |
| Sort-merge join  | Sorted inputs and large joins              | Sorting cost                   |
| Nested loop join | Small inputs or certain non-equality joins | Potential quadratic complexity |

## 8. How are execution stages created and distributed?

A distributed query engine divides the physical execution plan into executable fragments or stages.

A stage typically contains a collection of operators that can run together across parallel tasks.

### 8.1 Difference between operators, tasks, stages and workers

| Component  | Meaning                                             |
| ---------- | --------------------------------------------------- |
| Operator   | Individual operation such as scan or filter         |
| Pipeline   | Connected operators that process data together      |
| Task       | An executable unit processing a portion of the data |
| Stage      | A collection of related parallel tasks              |
| Worker     | Compute resource that executes tasks                |
| Query plan | Complete graph of required operations               |

A worker can execute multiple tasks, concurrently or sequentially, depending on available resources.

### 8.2 Directed Acyclic Graph (DAG)

The execution plan is often represented as a DAG of dependent stages.

For the example query:

[data-warehouse-diagram:execution-parallel-stage-dag]

Independent scan stages can execute concurrently. Subsequent stages consume their intermediate output.

### 8.3 What creates a stage boundary?

A common reason for creating a new stage is the requirement to change the distribution of data.

For example:

```text
Scan → Filter → Project
```

These operators can often execute together as a pipeline.

However:

```text
Scan → Filter → Repartition → Join
```

The repartition operation often introduces an execution boundary because downstream tasks need records from multiple upstream tasks.

Other possible boundaries include:

- Broadcast exchanges.
- Global sorting.
- Distributed aggregation.
- Materialization.
- Operations that require completed intermediate state.

Not every boundary requires a complete synchronization barrier. Some distributed engines can stream intermediate output and overlap execution between producer and consumer stages.

### 8.4 Task creation

Assume the orders scan contains 1 TB of relevant input and the engine chooses an illustrative scan task size of 250 MB.

**Illustrative scan tasks = 1,000,000 MB / 250 MB.**

**Scan tasks = 4,000.**

Suppose the warehouse has:

```text
20 workers
8 concurrent task slots per worker
160 total concurrent task slots
```

Approximately:

**Idealized task waves = 4,000 / 160 = 25.**

This represents 25 idealized waves of task execution.

Actual scheduling is dynamic and depends on task duration, memory requirements, available resources, and concurrent workloads.

Also, a task is not necessarily equivalent to a physical file, storage partition, CPU core, or worker.

### 8.5 Scheduling and resource allocation

The scheduler assigns ready tasks to available compute resources.

It may consider:

| Scheduling factor    | Purpose                              |
| -------------------- | ------------------------------------ |
| Available CPU        | Avoid CPU oversubscription           |
| Available memory     | Prevent excessive spilling           |
| Data locality        | Reduce remote reads where applicable |
| Query priority       | Respect workload policies            |
| Stage dependencies   | Execute tasks when inputs are ready  |
| Worker health        | Avoid unavailable workers            |
| Workload concurrency | Share resources between queries      |
| Data skew            | Balance execution across resources   |

In warehouses with separated storage and compute, workers may retrieve their assigned input directly from shared storage instead of receiving all the source data from the coordinator.

### 8.6 Platform-specific implementations

**Amazon Redshift**

Redshift describes execution using steps, segments, and streams. In its provisioned MPP architecture, the leader node plans and coordinates work, while compute-node slices execute distributed operations. Optimized execution code is generated for the plan; see the [planning and execution workflow](https://docs.aws.amazon.com/redshift/latest/dg/c-query-planning.html).

**Google BigQuery**

BigQuery breaks queries into stages and parallel work units using compute capacity measured in slots. Stages communicate through distributed shuffle infrastructure. Its execution plan can also change dynamically during a query; see the [query-plan and timeline guide](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation).

**Snowflake**

Snowflake exposes query execution through operator graphs and runtime profiling. Operators include table scans, joins, aggregates, sorting, and other processing steps. Its exact internal scheduling details are largely abstracted from users.

### 8.7 Comparison with Apache Spark

For someone familiar with Spark, the distributed execution concepts are closely related.

| Distributed warehouse concept | Spark equivalent            |
| ----------------------------- | --------------------------- |
| Query coordinator             | Driver                      |
| Semantic analysis             | Catalyst Analyzer           |
| Logical optimizer             | Catalyst Optimizer          |
| Physical planner              | Spark SQL physical planning |
| Worker compute resource       | Executor                    |
| Execution unit                | Task                        |
| Network redistribution        | Shuffle / Exchange          |
| Runtime plan adjustment       | Adaptive Query Execution    |

This is a conceptual mapping, not an exact architectural equivalence.

## 9. What is vectorized query execution?

Vectorized query execution is a technique in which the engine processes batches of values or records together rather than invoking execution logic independently for every row.

It primarily improves CPU efficiency.

### 9.1 Traditional row-at-a-time execution

Consider:

```sql
SELECT SUM(amount)
FROM orders
WHERE amount > 1000;
```

A traditional iterator-based engine may conceptually execute:

```python
total = None

for row in orders:
    if row.amount is not None and row.amount > 1000:
        total = row.amount if total is None else total + row.amount
```

A row-oriented operator pipeline may repeatedly invoke operations such as:

```text
Get next row
Evaluate predicate
Project required value
Update aggregation
Get next row
Repeat
```

For billions of records, per-row execution overhead can become substantial.

### 9.2 Vectorized execution

Instead of processing one record at a time, the engine processes a batch of values together.

For example:

```python
total = None

for batch in orders:
    amounts = batch["amount"]
    valid = batch["amount_valid"]
    mask = valid & (amounts > 1000)

    if mask.any():
        batch_sum = amounts[mask].sum()
        total = batch_sum if total is None else total + batch_sum
```

This is conceptual NumPy-style pseudocode using numeric arrays with a parallel validity mask; null positions have safe numeric placeholders and false validity. Both examples retain a null total when no non-null amount qualifies, matching SQL `SUM` behavior. A database engine typically uses lower-level optimized kernels and the required numeric precision rather than assuming floating-point arithmetic is suitable for financial data.

[data-warehouse-diagram:execution-row-vector-comparison]

An engine may use batches containing hundreds or thousands of rows. For example, DuckDB documents [vectors and data chunks](https://duckdb.org/docs/stable/internals/vector.html), with a default vector size of 2,048 tuples. That is a DuckDB example, not a universal warehouse batch size.

### 9.3 Why is vectorized execution faster?

#### A. Reduced function-call overhead

Suppose one billion rows are processed in batches of 2,048.

**Batches = round up(1,000,000,000 / 2,048).**

**Batches = 488,282.**

The engine can invoke batch-oriented operator logic approximately 488,282 times rather than one billion times.

This does not eliminate per-value computation or guarantee a 2,048× speedup. It primarily amortizes execution overhead across a batch.

#### B. Better CPU cache utilization

Columnar execution stores same-type values together.

```text
Amount vector:

[100, 200, 300, 400, 500, 600]
```

This provides predictable memory access patterns, making it easier for CPUs to use caches and prefetching effectively.

#### C. SIMD instructions

SIMD stands for Single Instruction, Multiple Data.

It allows compatible CPU instructions to perform operations on multiple values simultaneously.

[data-warehouse-diagram:execution-vector-simd-layers]

Vectorized execution and SIMD are related but not identical.

Vectorized execution is an execution model. SIMD is a CPU-level capability that vectorized execution can exploit.

#### D. Processing compressed data

Some engines can perform operations directly on suitable encoded representations.

Suppose a country column is dictionary encoded:

```text
Dictionary:
0 = India
1 = USA
2 = UK

Encoded values:
[0, 1, 0, 2, 1, 0]
```

For:

```sql
WHERE country = 'India'
```

An engine may compare encoded integer values instead of repeatedly decoding and comparing strings, provided the encoding and operation support it.

#### E. Reduced data movement

Batch-oriented operators can maintain selection masks and references to existing vectors rather than creating complete new rows after every operation.

This can reduce memory allocation and copying.

### 9.4 Vectorized execution vs. query compilation

| Technique             | How it improves performance                                          |
| --------------------- | -------------------------------------------------------------------- |
| Vectorized execution  | Processes many values per operator invocation                        |
| Query compilation     | Generates specialized executable code for query operations           |
| SIMD                  | Performs compatible CPU operations on multiple values simultaneously |
| Distributed execution | Processes different portions of data across workers                  |
| Columnar storage      | Reduces unnecessary storage reads and improves encoding              |

These techniques are complementary.

A distributed query may execute across 100 workers, with each worker using vectorized operators, compiled expressions, and SIMD instructions.

### 9.5 Limitations of vectorized execution

Vectorization can be less effective for irregular operations, complex user-defined functions, highly variable-length data, branch-heavy expressions and random memory access patterns.

Very large batches may also increase memory pressure or reduce cache efficiency.

Additionally, vectorization does not solve network bottlenecks, data skew, inefficient join ordering, or excessive storage scans by itself.

## 10. How are intermediate results shuffled?

Shuffling is the process of redistributing intermediate data across distributed compute resources.

It is required when records that must be processed together are located on different workers.

Common operations requiring shuffle include:

- Joins on non-colocated keys.
- GROUP BY aggregations.
- DISTINCT operations.
- Window functions with partitioning.
- Global sorting.
- Explicit data repartitioning.

### 10.1 Why is shuffle necessary?

Consider these two tables distributed across three workers.

**Orders table**

| Worker   | Order ID | Customer ID | Amount |
| -------- | -------- | ----------- | ------ |
| Worker 1 | 1001     | 101         | 500    |
| Worker 1 | 1002     | 102         | 700    |
| Worker 2 | 1003     | 103         | 300    |
| Worker 2 | 1004     | 101         | 900    |
| Worker 3 | 1005     | 102         | 600    |
| Worker 3 | 1006     | 103         | 200    |

**Customers table**

| Worker   | Customer ID | Country |
| -------- | ----------- | ------- |
| Worker 1 | 103         | UK      |
| Worker 2 | 102         | USA     |
| Worker 3 | 101         | India   |

Execute:

```sql
SELECT o.order_id, c.country, o.amount
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

Each worker cannot independently complete its local join because matching records are distributed across different workers.

One solution is to redistribute both tables using the same partitioning function on `customer_id`.

### 10.2 Hash-based shuffle

The engine can use a partitioning function conceptually similar to:

**Conceptual target partition = hash(customer_id) modulo N.**

Where N is the number of target partitions.

[data-warehouse-diagram:execution-customer-key-shuffle]

Matching orders and customers are spread across different workers.

After redistribution, all records for the same customer are assigned to the same destination partition.

The actual mapping between keys and workers depends on the engine's hash function and scheduler.

### 10.3 What happens internally during shuffle?

A typical shuffle implementation involves the following steps.

**Step 1: Compute partition IDs.** Each upstream task calculates the destination partition for every output record.

**Step 2: Partition intermediate output.** Records are grouped into destination-specific buffers.

**Step 3: Encode and serialize data.** Intermediate batches are converted into a transferable representation and may be compressed.

**Step 4: Transfer or materialize intermediate data.** Depending on the engine, data is transferred directly between workers or written to shared shuffle infrastructure.

**Step 5: Consume shuffle partitions.** Downstream tasks retrieve the corresponding input partitions.

**Step 6: Perform the next operation.** Workers execute joins, aggregation, sorting, or other required operations.

BigQuery, for example, uses a [distributed shuffle layer](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation) to communicate intermediate data between execution stages.

### 10.4 Why is shuffle expensive?

Shuffle introduces additional resource consumption beyond the original data scan.

Suppose:

```text
Input to shuffle:       1 TB
Workers:                20
Effective network rate: 500 MB/s per worker
```

Under a highly simplified idealized model, aggregate network throughput would be:

**Ideal aggregate network rate = 20 × 500 MB/s = 10,000 MB/s.**

If an entire 1 TB needs to be transferred:

**Idealized transfer time = 1,000,000 MB / 10,000 MB/s.**

**Idealized transfer time = 100 seconds.**

This excludes serialization, network contention, compression, disk spilling, scheduling delays, and downstream processing.

Shuffle is expensive because it can involve:

| Resource     | Additional work                        |
| ------------ | -------------------------------------- |
| Network      | Transfer intermediate records          |
| CPU          | Hashing, encoding and compression      |
| Memory       | Buffer outgoing and incoming batches   |
| Disk         | Materialize or spill intermediate data |
| Coordination | Track partitions and task dependencies |

Consequently, a query scanning 100 GB can sometimes be slower than a query scanning 1 TB if the smaller query generates substantially more shuffle and computational work.

## 11. What are the different data redistribution strategies?

### 11.1 Broadcast distribution

When one input is sufficiently small, the engine can send a copy of that input to every participating worker.

The large fact table remains distributed. Each worker receives a complete copy of the small dimension.

Suppose:

```text
Orders:      1 TB
Products:    100 MB
Workers:     20
```

Broadcasting the products table produces approximately:

**Aggregate broadcast copies = 100 MB × 20 = 2 GB (decimal units).**

of aggregate replicated data across the workers.

Actual network transfer may be lower depending on the distribution algorithm and existing copies.

Each worker builds a hash table from the small dimension and joins its local portion of orders.

**Advantages:** avoids redistributing the large table and often provides excellent performance for star-schema joins.

**Disadvantages:** each participating worker must accommodate the broadcast-side data and its hash table. Incorrect cardinality estimates can result in memory pressure or execution failure.

### 11.2 Hash repartitioning

When both tables are large, broadcasting either side may be too expensive.

For example:

```text
Orders:       1 TB
Customers:    200 GB
```

The engine repartitions both inputs on `customer_id`.

The total input volume considered for redistribution could reach 1.2 TB before further reductions.

Each worker receives only the partitions assigned to it and builds a hash table for its local customer partition.

This distributes memory requirements but introduces substantial network communication.

### 11.3 Colocated join

If both tables are already distributed compatibly on the join key, redistribution may be unnecessary.

For example, in Redshift:

```sql
CREATE TABLE customers (
    customer_id BIGINT,
    country VARCHAR(100)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

```sql
CREATE TABLE orders (
    order_id BIGINT,
    customer_id BIGINT,
    amount DECIMAL(18, 2)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

Matching customer keys can be stored on corresponding compute slices, enabling a local join.

This is one of the main reasons distribution-key design matters in MPP warehouses.

The trade-off is that optimizing distribution for one join pattern might not optimize other joins. A highly skewed distribution key can also outweigh the benefits of colocation.

### 11.4 Range partitioning

Range partitioning distributes records according to ordered key ranges.

```text
Worker 1: customer_id       1–100,000
Worker 2: customer_id 100,001–200,000
Worker 3: customer_id 200,001–300,000
```

This can be useful for distributed sorting and certain range-based operations.

However, uneven value distributions can produce unbalanced range partitions.

### 11.5 Gather exchange

A gather operation combines output from multiple workers into a final consumer or a smaller set of consumers.

For example:

```text
Worker 1 ──┐
Worker 2 ──┼── Final result consumer
Worker 3 ──┘
```

Gathering small final aggregates is inexpensive.

Gathering billions of raw records can create a major bottleneck.

### 11.6 Illustrative broadcast and repartition cost comparison

| Model input | Value |
| --- | --- |
| Large input | 1 TB (1,000 decimal GB) |
| Small input | 100 MB (0.1 decimal GB) |
| Participating workers | 20 |

| Model result | Estimate |
| --- | --- |
| Additional broadcast transfer: 19 × 0.1 GB | 1.9 GB |
| Repartition transfer: (1,000 + 0.1) × 19 / 20 GB | 950.095 GB (about 950.1 GB) |
| Raw broadcast input per worker | 0.1 GB |
| Raw repartitioned small-side input per worker | 0.005 GB (5 MB) |

Broadcast has lower estimated transfer under these assumptions. The model assumes uniform independent placement and equal partitions, excluding compression, existing colocation, skew and hash-table overhead. The earlier 2 GB broadcast figure counts all 20 copies; 1.9 GB counts additional copies beyond one existing input. Network volume alone cannot select a correct or efficient join plan.

## 12. How are intermediate results aggregated?

Distributed warehouses avoid sending every raw record to a single worker for aggregation whenever possible.

Instead, they frequently use **partial aggregation followed by final aggregation**.

Consider:

```sql
SELECT country, SUM(amount)
FROM sales
GROUP BY country;
```

Suppose the data is distributed across three workers.

| Worker   | Country | Amount |
| -------- | ------- | ------ |
| Worker 1 | India   | 100    |
| Worker 1 | India   | 200    |
| Worker 1 | USA     | 300    |
| Worker 2 | India   | 500    |
| Worker 2 | USA     | 100    |
| Worker 2 | UK      | 400    |
| Worker 3 | India   | 200    |
| Worker 3 | USA     | 100    |
| Worker 3 | UK      | 300    |

### 12.1 Step 1 — Partial aggregation

Each worker independently aggregates its local data.

| Worker 1 | Partial sum |
| -------- | ----------- |
| India    | 300         |
| USA      | 300         |

| Worker 2 | Partial sum |
| -------- | ----------- |
| India    | 500         |
| USA      | 100         |
| UK       | 400         |

| Worker 3 | Partial sum |
| -------- | ----------- |
| India    | 200         |
| USA      | 100         |
| UK       | 300         |

### 12.2 Step 2 — Shuffle partial results

The partial results are redistributed by the grouping key, `country`.

### 12.3 Step 3 — Final aggregation

Each destination task merges the partial aggregate states.

[data-warehouse-diagram:execution-country-partial-final]

Final output:

| Country | Total revenue |
| ------- | ------------- |
| India   | 1,000         |
| UK      | 700           |
| USA     | 500           |

### 12.4 Why is partial aggregation important?

Suppose:

```text
Input records:          1 billion
Workers:                100
Distinct countries:     200
```

Without partial aggregation, the system may need to redistribute a billion records.

With effective local aggregation, each worker may produce at most 200 partial aggregate records in a simplified implementation with one aggregate state per country per worker.

**Illustrative partial states = 100 workers × 200 countries = 20,000.**

| Idealized partial-aggregation effect | Intermediate rows |
| --- | --- |
| Without local reduction | 1,000,000,000 |
| 100 workers × at most 200 country states | 20,000 |
| Row reduction | 99.998% |
| Reduction factor | 50,000× |

Engines can produce multiple partial states per task or worker, and aggregate-state bytes can differ from input-row bytes.

This optimization is particularly effective for low-cardinality grouping columns.

### 12.5 How are different aggregate functions distributed?

| Aggregate function         | Partial state                              | Final operation                     |
| -------------------------- | ------------------------------------------ | ----------------------------------- |
| SUM                        | Local sum                                  | Sum partial sums                    |
| COUNT                      | Local count                                | Sum partial counts                  |
| MIN                        | Local minimum                              | Minimum of local minima             |
| MAX                        | Local maximum                              | Maximum of local maxima             |
| AVG                        | Local sum and count                        | Global sum divided by global count  |
| Variance                   | Mergeable statistical state                | Merge states and calculate variance |
| COUNT DISTINCT             | Distinct values or equivalent exact state  | Global deduplication                |
| Approximate COUNT DISTINCT | Mergeable sketch                           | Merge sketches and estimate         |
| Exact median               | Values or sufficient order-statistic state | Compute global median               |

#### Why can't we average partial averages?

Suppose:

```text
Worker 1:
    Values = [10, 20]
    Average = 15

Worker 2:
    Values = [100]
    Average = 100
```

Incorrect calculation:

**Incorrect average of local averages = (15 + 100) / 2 = 57.5.**

Correct calculation:

**Correct combined average = (10 + 20 + 100) / 3 ≈ 43.33.**

Therefore, for `AVG`, the workers transmit both sum and count.

```text
Worker 1: SUM = 30, COUNT = 2
Worker 2: SUM = 100, COUNT = 1
```

The final aggregator calculates:

**Combined AVG = Sum of partial sums / Sum of partial non-null counts.**

For nullable columns, the count must represent the non-null values participating in the average.

### 12.6 Why is COUNT DISTINCT expensive?

Consider:

```sql
SELECT COUNT(DISTINCT customer_id)
FROM orders;
```

Suppose:

```text
Worker 1: Customers 101, 102, 103
Worker 2: Customers 101, 103, 104
```

Adding local distinct counts produces:

```text
3 + 3 = 6
```

However, the correct answer is four.

The engine must perform global deduplication, merge exact distinct states, or use another equivalent exact strategy.

For very high-cardinality datasets, this can require substantial memory and shuffle.

Where approximate results are acceptable, mergeable probabilistic sketches such as HyperLogLog can significantly reduce resource requirements.

For example, in BigQuery:

```sql
SELECT APPROX_COUNT_DISTINCT(customer_id)
FROM orders;
```

The trade-off is estimation error in exchange for reduced computation and memory requirements.

## 13. How are distributed sorting and LIMIT executed?

Consider:

```sql
SELECT *
FROM orders
ORDER BY amount DESC
LIMIT 10;
```

An inefficient implementation would gather all rows and sort them centrally.

A better approach is distributed Top-N.

Each worker calculates its local top 10 records.

[data-warehouse-diagram:execution-local-global-top-n]

The final execution stage receives at most:

**Top-N candidates from 100 workers = 100 × 10 = at most 1,000 rows.**

It then identifies the global top 10 from those candidates.

This is significantly cheaper than globally sorting one billion records.

A worker may maintain a bounded priority queue with a cost approximately proportional to:

**Bounded Top-K processing can use approximately O(N log K) work.**

Where K is the requested limit.

For the original revenue query, however, the global revenue for each country must be finalized before selecting the top 10 countries. Selecting top countries using only partial revenue could produce incorrect results.

For full distributed sorting without a small limit, engines may use range partitioning, local sorts, and an ordered merge or ordered partition consumption.

## 14. What happens when intermediate data does not fit in memory?

Certain execution operators maintain substantial intermediate state.

Examples include hash joins, hash aggregations, sorting, window functions, and distinct calculations.

Suppose:

```text
Available operator memory:  8 GB
Required hash table size:  20 GB
```

The engine may use a spill-capable algorithm.

### 14.1 Disk spilling

Spilling means writing intermediate state to temporary storage when it cannot be retained entirely in memory.

The engine may subsequently reload and process spilled partitions.

For sorting, an external sorting algorithm can generate sorted runs on disk and later merge them.

Spilling allows some queries to complete that would otherwise run out of memory, but it increases I/O and execution latency. If spill capacity is exhausted or an operator does not support spilling, the query may fail.

### 14.2 Production reasons for excessive spilling

| Cause                        | Potential solution                                  |
| ---------------------------- | --------------------------------------------------- |
| Incorrect broadcast decision | Improve estimates or change join strategy           |
| Large hash aggregation       | Reduce input or grouping cardinality where possible |
| Insufficient compute memory  | Increase available compute resources                |
| Exploding joins              | Correct join conditions and data grain              |
| Data skew                    | Redistribute or isolate hot keys                    |
| Excessive concurrent queries | Implement workload isolation                        |
| Large global sorts           | Use Top-N where applicable                          |

Snowflake exposes both local and remote spilling information in its query monitoring tools, which is useful when diagnosing memory-intensive queries.

## 15. How does data skew affect distributed query execution?

Distributed processing is most efficient when work is distributed evenly.

Suppose a query uses eight workers to process 800 GB.

[data-warehouse-diagram:execution-skew-critical-path]

Both scenarios process 800 GB. In the skewed scenario, Worker 5 receives 56.25% of the entire workload.

Seven workers may finish quickly while one overloaded worker continues processing.

That worker becomes a **straggler**.

Distributed query latency is frequently determined by the slowest task on the critical execution path rather than average worker performance.

### 15.1 Common reasons for skew

- A few customers account for most transactions.
- A default value such as `UNKNOWN` occurs in millions of records.
- A low-cardinality column is selected as a distribution key.
- Many null keys are grouped into the same partition.
- A join contains unexpectedly large numbers of matching records.
- A hash partitioning strategy encounters highly frequent keys.

### 15.2 How can skew be addressed?

| Technique               | Explanation                                                   |
| ----------------------- | ------------------------------------------------------------- |
| Key salting             | Splits a hot key into several processing keys                 |
| Pre-aggregation         | Reduces input before redistribution                           |
| Broadcast join          | Avoids repartitioning the large input                         |
| Better distribution key | Uses a more evenly distributed key                            |
| Hot-key isolation       | Processes exceptionally frequent keys separately              |
| Adaptive repartitioning | Dynamically changes distribution based on runtime information |
| Additional parallelism  | Helps when overloaded work can actually be subdivided         |

Increasing the number of workers does not necessarily solve skew. If a hot key must still be processed by one partition, that partition remains a bottleneck.

## 16. What is adaptive query execution?

Traditional optimization makes planning decisions before the query executes.

However, estimates can be inaccurate.

Adaptive execution allows an engine to use information collected during execution to improve subsequent processing.

Consider:

```text
Before execution:

Estimated filtered customers = 100 GB
Selected strategy = Partitioned hash join
```

After the filter executes:

```text
Actual filtered customers = 50 MB
```

An engine supporting adaptive join selection might switch to a broadcast strategy if it is beneficial and supported.

Other adaptive optimizations may include:

| Optimization             | Purpose                                        |
| ------------------------ | ---------------------------------------------- |
| Dynamic repartitioning   | Balance intermediate data                      |
| Partition coalescing     | Avoid excessive small tasks                    |
| Skew partition splitting | Reduce overloaded partitions                   |
| Runtime join filters     | Eliminate irrelevant records                   |
| Adaptive join selection  | Select a better join distribution or algorithm |
| Speculative execution    | Mitigate eligible slow-running tasks           |

BigQuery explicitly documents dynamic query-plan changes, including the introduction of repartition stages to improve work distribution during execution.

Not every warehouse supports all these techniques, and many internal decisions are not user-configurable.

## 17. What happens when a worker fails during query execution?

Distributed systems need mechanisms to handle failures, but the recovery strategy varies between engines.

Consider:

[data-warehouse-diagram:execution-worker-failure-recovery]

Possible recovery strategies include:

| Strategy            | Explanation                                  |
| ------------------- | -------------------------------------------- |
| Task retry          | Execute the failed work again                |
| Worker reassignment | Schedule the work on another worker          |
| Shuffle reuse       | Reuse durable intermediate output            |
| Stage recomputation | Regenerate lost intermediate data            |
| Query retry         | Restart the entire query                     |
| Query failure       | Return an error when recovery is unavailable |

If intermediate data is durable and independently accessible, downstream work may be retried without scanning the original data again.

If intermediate results were stored only on the failed worker, upstream computation may need to be repeated.

Managed warehouses abstract much of this failure handling, although users still need to handle query-level failures, resource exhaustion, timeouts, and client retries.

For write queries such as `INSERT`, `UPDATE`, or `MERGE`, transactional commit and retry semantics must also be considered to avoid partial visibility or duplicate effects.

## 18. Query caching

Not every submitted query necessarily performs distributed computation.

Warehouses can employ multiple forms of caching.

| Cache type          | Cached content                             | Benefit                               |
| ------------------- | ------------------------------------------ | ------------------------------------- |
| Result cache        | Completed query output                     | Avoids repeating eligible computation |
| Metadata cache      | Table and storage metadata                 | Reduces planning overhead             |
| Storage cache       | Frequently accessed data blocks            | Reduces remote storage reads          |
| Plan cache          | Previously generated plans where supported | Reduces planning overhead             |
| Compiled code cache | Specialized execution code                 | Reduces compilation overhead          |

For example:

```sql
SELECT SUM(amount)
FROM orders
WHERE order_date = DATE '2026-01-01';
```

A second execution may complete significantly faster because the result, source data, or relevant execution artifacts are cached.

These are different mechanisms. A storage cache hit still requires computation, while a valid result-cache hit may bypass distributed execution entirely.

When benchmarking query performance, distinguish between cold execution, warm execution, and result-cache reuse.

## 19. Complete production-scale query execution example

Return to the original query:

```sql
SELECT
    c.country,
    SUM(o.amount) AS total_revenue
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
WHERE o.order_date >= DATE '2026-01-01'
  AND o.order_date < DATE '2026-02-01'
GROUP BY c.country
ORDER BY total_revenue DESC
LIMIT 10;
```

Assume the following hypothetical warehouse characteristics:

| Parameter               | Value            |
| ----------------------- | ---------------- |
| Orders table            | 10 billion rows  |
| Orders storage size     | 5 TB             |
| Customers table         | 100 million rows |
| Customers storage size  | 50 GB            |
| Relevant January orders | 500 million rows |
| Distinct countries      | 200              |
| Compute workers         | 100              |

An optimized execution could proceed as follows.

#### End-to-end data reduction

[data-warehouse-diagram:execution-production-data-reduction]

The optimized source scan is approximately:

**Illustrative optimized source reads = 25 GB + 5 GB = 30 GB.**

Compared with the complete source table sizes:

**Complete source sizes = 5,000 GB + 50 GB = 5,050 GB.**

The illustrative scan reduction is:

**Illustrative scan reduction = (1 − 30 / 5,050) × 100.**

**Illustrative scan reduction ≈ 99.41%.**

This is how a warehouse can answer a business query against billions of records without necessarily reading and transferring every byte of source data.

These numbers are assumptions for explaining the architecture, not benchmark results. Actual scan volumes, compression, billed bytes, shuffle volume, and execution latency depend on the warehouse and physical data layout.

## 20. How do you analyze query execution in production?

A senior data engineer should understand not only how the execution engine works but also how to diagnose performance problems using execution plans and runtime metrics.

### 20.1 Amazon Redshift

Use `EXPLAIN` to inspect the estimated execution plan.

```sql
EXPLAIN
SELECT c.country, SUM(o.amount)
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
GROUP BY c.country;
```

Important distribution indicators include:

| Indicator        | Meaning                                      |
| ---------------- | -------------------------------------------- |
| DS_DIST_NONE     | No redistribution required for the join      |
| DS_DIST_ALL_NONE | Inner table already replicated appropriately |
| DS_BCAST_INNER   | Inner input is broadcast                     |
| DS_DIST_INNER    | Inner input is redistributed                 |
| DS_DIST_OUTER    | Outer input is redistributed                 |
| DS_DIST_BOTH     | Both inputs are redistributed                |

Inspect query history and runtime details using monitoring views such as:

```sql
SELECT *
FROM sys_query_history
ORDER BY start_time DESC
LIMIT 10;
```

```sql
SELECT *
FROM sys_query_detail
WHERE query_id = 12345;
```

Redshift's execution plans expose scan, join, aggregation, distribution, and other operators, helping identify potential performance bottlenecks.

### 20.2 Snowflake

Use:

```sql
EXPLAIN USING TEXT
SELECT c.country, SUM(o.amount)
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
GROUP BY c.country;
```

Snowflake's [EXPLAIN](https://docs.snowflake.com/en/sql-reference/sql/explain) returns a logical execution plan rather than a full record of actual runtime execution.

For an executed query, navigate to Snowsight's Query History and open Query Profile.

Inspect operator-level statistics using:

```sql
SELECT *
FROM TABLE(
    GET_QUERY_OPERATOR_STATS('<query_id>')
);
```

Important metrics include partitions scanned, bytes scanned, operator input and output rows, network bytes, local spilling, remote spilling, compilation time and execution time. See [operator statistics](https://docs.snowflake.com/en/sql-reference/functions/get_query_operator_stats) for the completed-query history and privilege requirements.

### 20.3 Google BigQuery

After executing a query, inspect its Execution Details and execution graph.

Important metrics include:

- Bytes processed.
- Total slot milliseconds.
- Records read and written per stage.
- Shuffle output bytes.
- Shuffle spilling.
- Wait, read, compute, and write times.

Query job history can also be inspected using:

```sql
SELECT
    job_id,
    creation_time,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms,
    cache_hit
FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 1 DAY
    )
    AND job_type = 'QUERY'
ORDER BY total_slot_ms DESC
LIMIT 20;
```

Replace `region-us` with the appropriate BigQuery location.

BigQuery's execution graph is particularly useful for identifying stages generating large intermediate results, shuffle problems, and uneven worker performance.

## 21. How would you troubleshoot a slow distributed SQL query?

Suppose a business query previously completed in 30 seconds but now takes 15 minutes.

I would investigate it systematically rather than immediately increasing compute capacity.

| Step | Investigation                   | Potential resolution                         |
| ---- | ------------------------------- | -------------------------------------------- |
| 1    | Query queuing and compilation   | Address concurrency or query complexity      |
| 2    | Bytes scanned                   | Improve pruning and projection               |
| 3    | Estimated vs. actual row counts | Address estimation errors and statistics     |
| 4    | Join output cardinality         | Investigate exploding joins                  |
| 5    | Network redistribution          | Improve distribution or join strategy        |
| 6    | Worker execution imbalance      | Address data skew                            |
| 7    | Disk spilling                   | Reduce intermediate state or increase memory |
| 8    | Aggregation cardinality         | Pre-aggregate or reduce unnecessary groups   |
| 9    | Global sorting                  | Use Top-N or avoid unnecessary ORDER BY      |
| 10   | Resource utilization            | Tune workload isolation and compute capacity |

For example, suppose query profiling reveals:

#### Illustrative execution profile

| Operation | Assumed non-overlapping time attribution |
| --- | --- |
| Table scan | 12% |
| Filter | 3% |
| Shuffle | 42% |
| Hash join | 30% |
| Aggregation | 10% |
| Final sort | 3% |

In this hypothetical attribution, shuffle and join account for 72% together. Real distributed profiles can overlap in time, so do not add arbitrary operator durations or percentages as though they were exclusive.

In this case, improving partition pruning alone may not significantly improve execution time.

The main bottlenecks are network redistribution and join processing. I would investigate join cardinality, skew, broadcast eligibility, colocation, and pre-aggregation.

## 22. Comparison: Redshift vs. Snowflake vs. BigQuery

| Feature                  | Amazon Redshift                           | Snowflake                                    | Google BigQuery                                         |
| ------------------------ | ----------------------------------------- | -------------------------------------------- | ------------------------------------------------------- |
| Execution architecture   | MPP compute and slices                    | Distributed virtual warehouse compute        | Distributed serverless execution                        |
| Planning coordination    | Leader node in provisioned architecture   | Cloud services and execution infrastructure  | Distributed query infrastructure                        |
| Parallel execution units | Compute slices and processes              | Warehouse compute resources                  | Tasks using slots                                       |
| Storage organization     | Columnar blocks                           | Micro-partitions                             | Columnar distributed storage                            |
| Data distribution        | AUTO, KEY, EVEN, ALL                      | Internally managed                           | Internally managed                                      |
| Data organization tuning | Sort keys                                 | Clustering keys                              | Partitioning and clustering                             |
| Intermediate exchange    | Compute redistribution                    | Internal data exchange                       | Distributed shuffle                                     |
| Explain and profiling    | EXPLAIN and SYS views                     | EXPLAIN and Query Profile                    | Execution graph and job statistics                      |
| Compute tuning           | Node configuration or serverless capacity | Warehouse size and concurrency configuration | Reservations, slots and autoscaling                     |
| Optimizer                | Cost-based and rule-based techniques      | Managed query optimizer                      | Managed query optimizer with dynamic execution planning |

The fundamental distributed execution challenges remain similar across all three platforms, although the exposed controls and internal implementations differ.

## 23. Interview-ready answer

If an interviewer asks, **"Walk me through what happens internally when you execute a SQL query against a distributed data warehouse,"** I would answer:

> When a SQL query is submitted, the query engine first performs lexical analysis and parsing to convert the statement into an abstract syntax tree.
>
> The semantic analyzer then resolves tables, columns, aliases, functions, and data types using catalog metadata and validates the applicable access restrictions.
>
> Next, the engine generates a logical execution plan representing relational operations such as scans, filters, joins, and aggregations.
>
> The optimizer applies transformations such as predicate pushdown, projection pushdown, partition pruning, and join reordering. A cost-based optimizer evaluates alternative plans using statistics, estimated cardinalities, CPU cost, storage I/O, memory requirements, and network communication.
>
> The optimized plan is converted into a physical execution plan specifying actual algorithms such as hash joins, sort-merge joins, partial aggregations, broadcast exchanges, and hash repartitioning.
>
> The distributed execution engine divides this plan into stages and parallel tasks, which are scheduled across available compute resources.
>
> Individual workers scan their assigned data and execute operators, often using batch-oriented or vectorized processing to improve CPU efficiency.
>
> When records must be brought together for joins or aggregations, intermediate data is redistributed through shuffle operations. Partial aggregation and other local computations reduce the amount of data transferred.
>
> Finally, downstream stages merge intermediate results, perform global aggregation or sorting where required, and return the final result to the client.
>
> Throughout execution, the engine manages resources, memory, intermediate data, and failures. Some engines also adapt the execution plan based on runtime statistics to address skew or inaccurate cardinality estimates.

## 24. Key points to remember

| Concept                | Most important takeaway                            |
| ---------------------- | -------------------------------------------------- |
| Parsing                | Understands SQL syntax                             |
| Semantic analysis      | Understands SQL meaning                            |
| Logical plan           | Defines what must be computed                      |
| Physical plan          | Defines how it will be computed                    |
| Cost-based optimizer   | Selects an efficient estimated execution strategy  |
| Cardinality estimation | Predicts intermediate result sizes                 |
| Execution stage        | Organizes related distributed tasks                |
| Vectorized execution   | Reduces per-row CPU overhead                       |
| Shuffle                | Brings related records together across workers     |
| Broadcast              | Replicates a sufficiently small input              |
| Partial aggregation    | Reduces intermediate data before shuffle           |
| Data skew              | Creates uneven workloads and stragglers            |
| Spilling               | Uses temporary storage when memory is insufficient |
| Adaptive execution     | Improves execution using runtime information       |

**The most important principle in distributed warehouse optimization is that reading fewer bytes is only one part of performance. An efficient execution plan must also minimize intermediate data movement, maintain balanced parallelism, select memory-efficient algorithms, and avoid unnecessary synchronization and computation.**
