# How do distributed data warehouses execute joins?

Joins are among the most computationally expensive operations in distributed data warehouses because they may require large amounts of data to be read, transferred across the network, sorted, buffered in memory, and combined across multiple compute nodes.

Modern distributed data warehouses such as Amazon Redshift, Snowflake, and Google BigQuery use sophisticated query optimizers to select join execution strategies that minimize:

- Disk and storage I/O
- Network communication
- Memory consumption
- CPU utilization
- Intermediate result sizes
- Data redistribution
- Overall query execution time

Understanding distributed joins requires understanding two separate decisions:

1. **Join algorithm:** How matching records are identified locally.
2. **Data movement strategy:** How matching records are brought together on the same compute node.

These decisions are related but independent. For example, a broadcast join can use a hash join internally, and a distributed shuffle join can use either a hash join or a sort-merge join.

## 1. How does a distributed join work?

Consider two tables in an e-commerce data warehouse.

**Customers**

| customer_id | customer_name | city      |
| ----------- | ------------- | --------- |
| 101         | Rahul         | Delhi     |
| 102         | Aman          | Mumbai    |
| 103         | Priya         | Bangalore |
| 104         | Neha          | Pune      |

**Orders**

| order_id | customer_id | amount |
| -------- | ----------- | ------ |
| 1001     | 101         | 5000   |
| 1002     | 103         | 8000   |
| 1003     | 101         | 3000   |
| 1004     | 102         | 6000   |

SQL query:

```sql
SELECT
    c.customer_name,
    SUM(o.amount) AS total_amount
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
GROUP BY c.customer_name;
```

In a traditional single-node database, both tables are accessible to the same database execution engine.

In a distributed warehouse, different portions of these tables may be processed by different compute nodes.

Matching customer IDs initially exist on different workers. The execution engine must bring them together before performing local joins.

Worker 1 contains customer 101, but orders associated with customer 101 are being processed by Workers 2 and 3.

The warehouse must solve this problem using one or more of the following:

- Broadcast the smaller table.
- Redistribute both tables using their join keys.
- Redistribute only one table.
- Exploit existing compatible data distribution.
- Apply filters to eliminate unnecessary records before moving data.

Once matching records are available on the same worker, a local join algorithm performs the actual matching.

[data-warehouse-diagram:join-placement-and-algorithm]

The snippets are separate examples for the indicated engines, not one sequential SQL script. Revenue examples assume a common reporting currency. Toy customer names are distinct; use the required customer key in production grouping when names are not unique.

## 2. Join algorithms

There are three fundamental join algorithms used in database execution engines.

| Algorithm        | Main technique                            | Best suited for                                       |
| ---------------- | ----------------------------------------- | ----------------------------------------------------- |
| Hash join        | Hash table lookup                         | Large equi-joins                                      |
| Sort-merge join  | Sorting and sequential merging            | Large, sorted or sortable inputs                      |
| Nested-loop join | Comparing or looking up rows individually | Small inputs, indexed lookups, certain non-equi joins |

The exact algorithms available depend on the warehouse and execution engine.

### 2.1 Hash join

A hash join uses a hash table to find matching records efficiently.

It is widely used for analytical queries involving equality conditions.

```sql
SELECT *
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

A hash join consists of two phases:

#### Phase 1: Build phase

The execution engine generally selects the smaller input as the **build side**.

Assume the customers table contains:

| customer_id | customer_name |
| ----------- | ------------- |
| 101         | Rahul         |
| 102         | Aman          |
| 103         | Priya         |

The engine builds a hash table using `customer_id` as the key.

Conceptually:

```python
hash_table = {
    101: ["Rahul"],
    102: ["Aman"],
    103: ["Priya"]
}
```

In a real implementation, the engine computes hash values, assigns records to hash buckets, and handles hash collisions. Duplicate join keys must also be preserved where required by SQL semantics.

#### Phase 2: Probe phase

The larger input, normally called the **probe side**, is scanned.

For every order:

1. Read the customer ID.
2. Calculate its hash value.
3. Locate the corresponding hash bucket.
4. Compare actual join keys.
5. Produce matching records.

[data-warehouse-diagram:join-hash-build-probe]

#### Time complexity

For inputs containing N and M records:

| Operation              | Expected complexity |
| ---------------------- | ------------------- |
| Build hash table       | O(M)                |
| Probe hash table       | O(N)                |
| Total excluding output | O(N + M)            |
| Memory                 | O(M)                |

Including R output records, the expected time complexity is O(N + M + R), assuming a well-behaved hash function.

#### Why is the smaller table usually selected as the build side?

The entire build-side hash table, or its active partitions, must be held in memory.

Suppose:

- Orders: 1 billion records
- Customers: 5 million records

Building a hash table from customers is generally much cheaper than building one from orders.

However, the optimizer considers estimated bytes and memory requirements rather than just row counts. A table with fewer but much wider rows can require more memory.

#### What happens when the hash table does not fit in memory?

The engine may use a partitioned or spilling hash join.

A common implementation is the **Grace hash join**:

1. Hash-partition both inputs into smaller subsets.
2. Spill partitions to temporary storage.
3. Load a build-side partition into memory.
4. Join it with the corresponding probe-side partition.
5. Repeat for remaining partitions.
6. Recursively partition oversized subsets if necessary.

This avoids requiring the entire build input in memory but introduces additional I/O.

#### Advantages and disadvantages

| Advantages                            | Disadvantages                                            |
| ------------------------------------- | -------------------------------------------------------- |
| Expected linear processing time       | Requires memory for hash tables                          |
| Does not require sorted inputs        | Can spill to temporary storage                           |
| Efficient for equality joins          | Sensitive to skewed keys                                 |
| Highly parallelizable                 | Not suitable alone for arbitrary non-equality conditions |
| Excellent for fact-to-dimension joins | Hash table construction has overhead                     |

Hash joins are generally preferred for large equality-based joins when memory and distribution conditions are favorable.

### 2.2 Sort-merge join

A sort-merge join sorts both inputs using the join key and then traverses the sorted inputs to identify matching records.

```sql
SELECT *
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

#### Phase 1: Sort

Both inputs are sorted by `customer_id`.

**Sorted customers**

| customer_id | name  |
| ----------- | ----- |
| 101         | Rahul |
| 102         | Aman  |
| 103         | Priya |
| 104         | Neha  |

**Sorted orders**

| customer_id | order_id |
| ----------- | -------- |
| 101         | 1001     |
| 101         | 1003     |
| 102         | 1004     |
| 103         | 1002     |

#### Phase 2: Merge

The engine maintains a pointer into each sorted input.

- If both keys match, generate the matching records.
- If the left key is smaller, advance the left pointer.
- If the right key is smaller, advance the right pointer.
- Continue until the required inputs are exhausted.

Duplicate keys are processed as matching groups. One customer can match multiple orders.

[data-warehouse-diagram:join-sorted-stream-merge]

#### Time complexity

If neither input is sorted:

**Unsorted merge-join inputs: O(N log N + M log M + N + M + R).**

If both inputs are already appropriately sorted:

**Already suitably sorted inputs: O(N + M + R).**

Where R is the number of output rows.

#### Why is sort-merge join useful for large tables?

Consider two tables:

- Transactions: 2 billion records
- Payment settlements: 1 billion records

Building a massive hash table may require excessive memory.

A sort-merge join can use external sorting, where the engine:

1. Reads manageable chunks of data.
2. Sorts each chunk in memory.
3. Writes sorted runs to temporary storage.
4. Performs a multiway merge of sorted runs.
5. Joins the resulting sorted streams.

The merging phase can be memory-efficient, although large groups of duplicate keys may require additional buffering.

#### Advantages and disadvantages

| Advantages                               | Disadvantages                             |
| ---------------------------------------- | ----------------------------------------- |
| Suitable for large inputs                | Sorting can be expensive                  |
| Efficient when inputs are already sorted | May require substantial temporary storage |
| Sequential processing after sorting      | Sorting introduces additional latency     |
| Can avoid a massive hash table           | Still affected by data skew               |
| Predictable external-memory processing   | May be slower than an in-memory hash join |

An important consideration is that sorting and distribution are different properties. Two tables sorted on the same key may still require network redistribution before a distributed merge join.

### 2.3 Nested-loop join

A nested-loop join compares records from one input with records from another input, or performs a lookup for each record.

The simplest implementation resembles two nested loops.

```python
for order in orders:
    for customer in customers:
        if (
            order.customer_id is not None
            and customer.customer_id is not None
            and order.customer_id == customer.customer_id
        ):
            emit(order, customer)
```

Suppose the orders table contains four records and the customers table contains three records.

This educational Python loop models ordinary equality inner-join matching, so null keys do not match.

The basic algorithm performs:

**Basic comparison count: 4 × 3 = 12.**

comparisons.

#### Time complexity

For a basic nested-loop join:

**Basic nested-loop complexity: O(N × M), before additional output or lookup considerations.**

Consider joining two tables containing one billion rows each:

**One-billion-row inputs can require 10⁹ × 10⁹ = 10¹⁸ basic comparisons.**

potential comparisons.

This is why unrestricted nested-loop joins are generally unsuitable for massive analytical datasets.

#### When is a nested-loop join useful?

A nested-loop join can be useful when:

- One input contains very few records.
- A cross join is explicitly required.
- The join uses a non-equality condition.
- An efficient index or specialized lookup structure is available.
- Other algorithms cannot efficiently evaluate the join condition.

Example of a range join:

```sql
SELECT
    t.transaction_id,
    r.risk_category
FROM transactions t
JOIN risk_ranges r
    ON t.amount >= r.min_amount
   AND t.amount < r.max_amount;
```

If `risk_ranges` contains only five records, comparing each transaction against five ranges may be acceptable.

Some execution engines can also optimize range joins using specialized algorithms instead of basic nested loops.

#### Variants of nested-loop joins

| Variant               | Description                                                         |
| --------------------- | ------------------------------------------------------------------- |
| Simple nested loop    | Compares each row against every row in the other input              |
| Block nested loop     | Processes batches of rows to reduce repeated I/O                    |
| Index nested loop     | Uses an index to locate matching records                            |
| Broadcast nested loop | Replicates a small input and performs local nested-loop comparisons |

Index nested-loop joins are more common in traditional relational databases than in scan-oriented distributed warehouses.

## 3. What is a broadcast join?

A broadcast join is a distributed execution strategy in which the smaller input is replicated across the workers processing the larger input.

Instead of moving billions of records from the larger table across the network, the engine moves a relatively small dataset to each participating worker.

### 3.1 Example

Suppose we have the following tables:

| Table           | Records   | Join input size |
| --------------- | --------- | --------------- |
| Transactions    | 1 billion | 500 GB          |
| Countries       | 250       | 50 KB           |
| Compute workers | 20        | —               |

Query:

```sql
SELECT
    c.country_name,
    SUM(t.amount) AS total_amount
FROM transactions t
JOIN countries c
    ON t.country_id = c.country_id
GROUP BY c.country_name;
```

Redistributing 500 GB of transactions to match 250 country records would be extremely inefficient.

Instead, the warehouse broadcasts the country table.

### 3.2 Internal execution

1. Scan the smaller input.
2. Apply relevant filters.
3. Project only required columns.
4. Distribute the resulting dataset to participating workers.
5. Build a local hash table on each worker, assuming a broadcast hash join.
6. Scan the worker's portion of the larger input.
7. Probe the local hash table.
8. Produce local join results.
9. Perform subsequent aggregations or exchanges if necessary.

[data-warehouse-diagram:join-broadcast-local-probes]

BigQuery explicitly uses this strategy when a sufficiently small join input can be replicated to workers processing the larger input; see [join optimization guidance](https://docs.cloud.google.com/bigquery/docs/best-practices-performance-compute).

### 3.3 Network cost

Assuming W workers and a broadcast input of size B, an approximate additional replication volume is:

**Illustrative additional broadcast transfer ≈ (W − 1) × B.**

For the country table:

**Country-table replication: 19 × 50 KB = 950 KB.**

The precise network traffic depends on the broadcast topology, existing data placement, serialization and compression.

Nevertheless, broadcasting approximately 1 MB is significantly better than redistributing hundreds of gigabytes.

### 3.4 When can a broadcast join become dangerous?

Consider another example:

- Smaller table: 20 GB
- Larger table: 500 GB
- Workers: 100

Approximate replication volume:

**Larger broadcast example: 99 × 20 GB = 1,980 GB.**

Every participating worker may also need to maintain a substantial build-side data structure in memory.

This can cause:

- Memory exhaustion
- Excessive network traffic
- Disk spilling
- Query failures
- Reduced concurrency
- Increased warehouse resource consumption

A 20 GB table may be relatively small compared with a 500 GB table, but that does not necessarily make it small enough to broadcast.

**Broadcast suitability depends on the filtered input size, per-worker memory, hash-table overhead, worker count, and concurrent workload.**

There is no universal broadcast threshold applicable to every warehouse.

### 3.5 Advantages and disadvantages

| Advantages                                  | Disadvantages                                          |
| ------------------------------------------- | ------------------------------------------------------ |
| Avoids redistribution of large input        | Replicates data across workers                         |
| Excellent for small dimensions              | Increases per-worker memory requirements               |
| Efficient local joins                       | Expensive with large build inputs                      |
| Avoids join-key shuffle of probe input      | Incorrect cardinality estimates can produce poor plans |
| Often reduces network traffic substantially | Replication cost increases with worker count           |

Common use cases include country dimensions, product categories, configuration tables, exchange rates, and heavily filtered customer dimensions.

## 4. What is a distributed shuffle join?

A distributed shuffle join redistributes data across workers using the join key, ensuring that records with matching keys reach the same worker.

It is particularly useful when both inputs are too large to broadcast.

### 4.1 Example

```sql
SELECT
    o.order_id,
    o.amount,
    p.payment_status
FROM orders o
JOIN payments p
    ON o.order_id = p.order_id;
```

Assume:

- Orders: 1 billion records
- Payments: 1 billion records
- Workers: 100

The tables are initially distributed independently.

An order may reside on Worker 1 while its corresponding payment resides on Worker 74.

The engine must bring matching records together.

### 4.2 Hash-based redistribution

The engine can calculate the destination partition using a function conceptually equivalent to:

```text
partition_id = hash(order_id) % number_of_partitions
```

For simplicity, assume three destination partitions and use the key itself as the hash value.

| Order ID | Calculation | Destination |
| -------- | ----------- | ----------- |
| 101      | 101 % 3     | Partition 2 |
| 102      | 102 % 3     | Partition 0 |
| 103      | 103 % 3     | Partition 1 |
| 104      | 104 % 3     | Partition 2 |
| 105      | 105 % 3     | Partition 0 |

Both tables use compatible partitioning functions.

Therefore, order 101 and all its corresponding payment records reach Partition 2.

Both inputs are partitioned using the same join key so that matching records arrive in the same destination partition.

[data-warehouse-diagram:join-compatible-shuffle-partitions]

A shuffle partition is a logical unit of data processing. Real execution engines can create many more partitions than physical workers and schedule multiple partitions per worker.

### 4.3 Internal execution stages

| Stage   | Operation                                        |
| ------- | ------------------------------------------------ |
| Stage 1 | Parallel scan of orders                          |
| Stage 2 | Parallel scan of payments                        |
| Stage 3 | Filtering and column projection                  |
| Stage 4 | Calculate destination partitions                 |
| Stage 5 | Write and transfer shuffle data                  |
| Stage 6 | Read corresponding shuffle partitions            |
| Stage 7 | Perform local hash or sort-merge joins           |
| Stage 8 | Perform downstream aggregation or return results |

The shuffle layer may use memory, local disks, distributed shuffle services, or temporary remote storage, depending on the warehouse architecture.

### 4.4 Network cost

Suppose:

- Orders input: 500 GB
- Payments input: 300 GB
- Workers: 100

The total volume requiring logical repartitioning may be approximately:

**Logical two-sided repartitioning input = 500 + 300 = 800 GB.**

Assuming independently and uniformly distributed inputs, approximately 99% could require movement between workers:

**Illustrative cross-worker movement = 800 × 99 / 100 = 792 GB.**

The actual transferred bytes depend on compression, local partition retention and the execution architecture.

For shuffle-intensive queries, network and intermediate storage frequently become major bottlenecks.

### 4.5 Different types of redistribution

| Strategy          | Data movement                                                     |
| ----------------- | ----------------------------------------------------------------- |
| Two-sided shuffle | Redistribute both inputs                                          |
| One-sided shuffle | Redistribute one input to match the other's existing distribution |
| Broadcast         | Replicate one input                                               |
| Colocated join    | Neither input requires join-key redistribution                    |

BigQuery uses hash-based redistribution to bring matching keys together for distributed joins. Redshift can select different redistribution strategies based on the existing table distribution.

## 5. What is a colocated join?

A colocated join occurs when matching join keys are already distributed compatibly across processing locations.

It avoids the need for network redistribution during that particular join operation.

This is especially important in shared-nothing MPP architectures.

#### Amazon Redshift example

```sql
CREATE TABLE orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(order_id)
SORTKEY(order_id);
```

```sql
CREATE TABLE payments (
    payment_id BIGINT,
    order_id BIGINT,
    payment_date DATE,
    payment_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(order_id)
SORTKEY(order_id);
```

Query:

```sql
SELECT
    o.order_id,
    o.amount,
    p.payment_amount
FROM orders o
JOIN payments p
    ON o.order_id = p.order_id;
```

Both tables are distributed using `order_id`, with compatible key types.

Consequently, records associated with the same order ID can reside on the same Redshift slice.

Matching records are already colocated. No cross-slice redistribution is required for this join.

[data-warehouse-diagram:join-existing-colocation]

Redshift may show an execution plan such as:

```text
XN Merge Join DS_DIST_NONE
  Merge Cond: orders.order_id = payments.order_id
```

`DS_DIST_NONE` indicates that data redistribution is not required.

The optimizer may instead select a local hash join depending on sorting, statistics, and other execution conditions; see [Redshift join-plan interpretation](https://docs.aws.amazon.com/redshift/latest/dg/c-the-query-plan.html).

#### Important design trade-off

A table can have many join relationships:

```text
orders → customers using customer_id
orders → payments using order_id
orders → products using product_id
orders → stores using store_id
```

Choosing `order_id` as the distribution key can optimize the payments join but may not optimize the customer join.

Distribution design should therefore consider:

- Frequency of each join
- Size of participating tables
- Selectivity of common filters
- Cardinality and distribution of join keys
- Business-critical workload latency
- Overall network savings

Small dimension tables may be replicated using an appropriate Redshift distribution style, while large fact tables can be distributed using keys selected for the most expensive recurring joins.

## 6. Broadcast vs shuffle vs colocated joins

| Characteristic                 | Broadcast                       | Shuffle                              | Colocated                        |
| ------------------------------ | ------------------------------- | ------------------------------------ | -------------------------------- |
| Ideal inputs                   | Large + small                   | Large + large                        | Compatibly distributed           |
| Network movement               | Replicate smaller input         | Repartition one or both inputs       | None for the join                |
| Memory pressure                | Build input replicated          | Build data divided across partitions | Local build data                 |
| Data skew sensitivity          | Probe-side distribution matters | High                                 | Depends on existing distribution |
| Physical table design required | No                              | No                                   | Usually yes                      |
| Typical use case               | Fact-to-small-dimension         | Fact-to-fact                         | Repeated large joins             |

#### Illustrative network-cost comparison

| Model input | Value |
| --- | --- |
| Larger input A | 500 GB |
| Smaller input B | 5 GB |
| Participating workers W | 50 |

| Movement strategy | Estimated additional logical transfer |
| --- | --- |
| Broadcast: (50 − 1) × 5 GB | 245 GB |
| Two-sided shuffle: (500 + 5) × 49 / 50 GB | 494.9 GB |
| Already colocated inputs | 0 GB for join-key redistribution |

Broadcast has the lower estimated transfer in this model. It assumes independent uniform placement, uncompressed sizes and one replica per worker, excluding memory limits, skew, topology and downstream exchanges.

For W > 1, under this simplified model, broadcast has a lower network cost when:

**Network-only comparison: B × (W − 1) < (A + B) × (W − 1) / W.**

Which simplifies to:

**For W > 1, this simplifies to B < A / (W − 1).**

Where A is the larger input, B is the smaller input, and W is the worker count.

This is a useful conceptual model, not a production optimizer rule.

## 7. How does the optimizer select a join strategy?

Modern warehouses use a **cost-based optimizer (CBO)** to evaluate alternative execution plans.

The optimizer attempts to minimize estimated execution cost while preserving SQL semantics.

### 7.1 Query optimization process

[data-warehouse-diagram:join-optimizer-selection]

### 7.2 Factors considered by the optimizer

| Factor                   | Influence on join selection                  |
| ------------------------ | -------------------------------------------- |
| Number of rows           | Estimates processing volume                  |
| Filter selectivity       | Determines effective input size              |
| Average row width        | Estimates bytes and memory requirements      |
| Join key cardinality     | Estimates matching rows                      |
| Key uniqueness           | Determines potential fan-out                 |
| Data distribution        | Determines shuffle requirements              |
| Existing sort order      | Can favor merge joins                        |
| Available memory         | Determines hash-table feasibility            |
| Worker count             | Affects replication and parallelism          |
| Data skew                | Identifies potentially overloaded partitions |
| Join type                | Restricts legal execution strategies         |
| Network bandwidth        | Affects redistribution cost                  |
| Intermediate result size | Influences join order                        |
| Runtime statistics       | May allow adaptive plan changes              |

A simplified cost model could look like:

**Conceptual plan cost = Scan + CPU + Network + Sort + Spill + Output costs.**

Actual warehouse optimizers use proprietary, engine-specific cost models. Their reported costs are not necessarily execution times or monetary charges.

### 7.3 Join algorithm selection

| Scenario                                   | Potential strategy                    |
| ------------------------------------------ | ------------------------------------- |
| Small build input and large probe input    | Broadcast hash join                   |
| Both inputs large and unsorted             | Distributed hash join                 |
| Both inputs compatibly distributed         | Local hash or merge join              |
| Both inputs large and appropriately sorted | Sort-merge join                       |
| Small input with non-equality condition    | Nested-loop or specialized range join |
| Build input too large for available memory | Partitioned hash join or merge join   |
| Selective existence condition              | Semi-join                             |

These are common tendencies rather than guarantees.

### 7.4 Join order optimization

Consider:

```sql
SELECT
    o.order_id,
    c.customer_name,
    p.product_name
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
JOIN products p
    ON o.product_id = p.product_id
WHERE p.category = 'Electronics';
```

Table statistics:

| Table     | Total records | Records after filtering |
| --------- | ------------- | ----------------------- |
| Orders    | 1 billion     | 1 billion               |
| Customers | 100 million   | 100 million             |
| Products  | 1 million     | 10,000                  |

[data-warehouse-diagram:join-selective-input-order]

That is a potential 100-fold reduction in the number of order rows entering the customer join.

The optimizer may also apply runtime filtering to reduce the data entering the earlier join itself.

#### Join reordering limitations

Inner joins can often be reordered because equivalent inner-join expressions are commutative and associative.

However, outer joins, anti-joins, lateral joins and certain correlated subqueries impose restrictions.

For example:

```sql
A LEFT JOIN B
    ON A.id = B.id
```

Cannot simply be replaced with:

```sql
B LEFT JOIN A
    ON A.id = B.id
```

The preserved side changes, producing different results.

A cost-based optimizer must preserve correctness before considering performance.

## 8. How do table statistics and cardinality estimates influence joins?

Cardinality estimation is one of the most important responsibilities of the query optimizer.

It estimates how many rows each operation will produce.

### 8.1 Types of table statistics

| Statistic                       | Purpose                                         |
| ------------------------------- | ----------------------------------------------- |
| Row count                       | Estimates input cardinality                     |
| Number of distinct values (NDV) | Estimates uniqueness and join selectivity       |
| Null count or fraction          | Estimates unmatched values                      |
| Minimum and maximum values      | Estimates range overlap and filter selectivity  |
| Histograms                      | Describes non-uniform value distributions       |
| Most frequent values            | Identifies heavy hitters and skew               |
| Average row width               | Estimates data transfer and memory              |
| Multi-column statistics         | Captures correlations between columns           |
| Key constraints                 | Indicates possible uniqueness and relationships |

Not every data warehouse exposes all these statistics to users. Some engines collect and manage them internally.

### 8.2 Estimating join cardinality

For a simple equality join, a commonly taught estimate is:

**Simplified equi-join cardinality estimate ≈ Rows(R) × Rows(S) / max(NDV_R, NDV_S).**

Where:

- R and S are the join inputs.
- NDV is the number of distinct join-key values.
- Null join keys are excluded from ordinary equality matching.

This estimate relies on simplifying assumptions, including approximately uniform key frequencies and sufficient overlap between key domains.

#### Example 1: Fact-to-dimension join

Orders:

- 1 billion rows
- 10 million distinct customer IDs

Customers:

- 10 million rows
- 10 million distinct customer IDs

Estimated output:

**Fact-to-dimension estimate = 10⁹ × 10⁷ / 10⁷ = 10⁹ rows.**

Approximately one billion rows.

If every order has a valid customer and the customer ID is unique in the dimension, the join produces exactly one output row per order.

#### Example 2: Many-to-many join

Orders:

- 1 billion rows
- 10 million distinct customer IDs

Payments:

- 1 billion rows
- 10 million distinct customer IDs

Join condition:

```sql
orders.customer_id = payments.customer_id
```

Estimated output:

**Many-to-many estimate = 10⁹ × 10⁹ / 10⁷ = 10¹¹ rows.**

That is **100 billion output rows**, assuming the simplified cardinality model holds.

Although each input contains only one billion records, the join could generate a result 100 times larger than either input.

This is known as join fan-out or an exploding join.

### 8.3 Exact cardinality relationship

For a single-key ordinary inner equality join without additional residual predicates, excluding null matching keys, the actual result size is:

**Exact ordinary equality matches = sum over non-null matching keys k of f_R(k) × f_S(k).**

Where:

- f_R(k) is the frequency of key k in table R.
- f_S(k) is the frequency of key k in table S.

For example:

| Customer ID | Orders | Payments | Joined records |
| ----------- | ------ | -------- | -------------- |
| 101         | 10     | 20       | 200            |
| 102         | 5      | 8        | 40             |
| 103         | 100    | 200      | 20,000         |
| Total       | 115    | 228      | 20,240         |

A small number of highly frequent keys can dominate the total join output.

This is why NDV alone is insufficient to accurately predict join size.

### 8.4 Effects of incorrect statistics

Suppose the optimizer estimates:

| Metric          | Estimated | Actual      |
| --------------- | --------- | ----------- |
| Build-side rows | 100,000   | 100 million |
| Build-side size | 10 MB     | 10 GB       |
| Join output     | 1 million | 500 million |

The optimizer may select a broadcast hash join, assuming the build side easily fits in memory.

At runtime:

1. The actual input is much larger than expected.
2. The engine replicates a large volume of data.
3. Workers experience memory pressure.
4. Hash tables begin spilling, where supported.
5. Network traffic increases.
6. Other queries experience resource contention.
7. The query becomes slow or fails.

Some engines can adjust their execution plan at runtime, but adaptive execution cannot eliminate every consequence of poor estimates.

### 8.5 Why do cardinality estimates become inaccurate?

Common causes include:

- Outdated table statistics after large ingestion jobs.
- Highly skewed join keys.
- Correlated filter predicates.
- Complex expressions and user-defined functions.
- Missing or incorrect uniqueness information.
- Recently introduced values.
- Uneven overlap between join-key domains.
- Intermediate results from complex subqueries.
- Multiple joins causing estimation errors to compound.

#### Correlated columns example

```sql
WHERE country = 'India'
  AND currency = 'INR'
```

Suppose:

- 10% of customers belong to India.
- 10% of customers use INR.

Under an independence assumption:

**Independent-predicate estimate: 0.10 × 0.10 = 0.01 (1%).**

The estimated selectivity is 1%.

But if almost all Indian customers use INR, the actual selectivity may be close to 10%.

This produces a tenfold cardinality estimation error.

### 8.6 Statistics maintenance

#### Amazon Redshift

```sql
ANALYZE orders;

ANALYZE payments;
```

Or analyze columns commonly used in predicates and joins:

```sql
ANALYZE orders PREDICATE COLUMNS;
```

Redshift also provides automatic statistics maintenance. Nevertheless, checking statistics after major loads is important when investigating execution-plan regressions; see [ANALYZE](https://docs.aws.amazon.com/redshift/latest/dg/r_ANALYZE.html).

#### Snowflake and BigQuery

These warehouses largely manage optimizer statistics internally.

You generally focus on:

- Appropriate table organization.
- Correct and consistent join-key data types.
- Accurate key relationships.
- Selective filters.
- Query execution profiles.
- Avoiding unnecessary intermediate results.

You should not assume that Redshift-style manual statistics commands apply to every warehouse.

## 9. How would you optimize a join between two billion-row tables?

This is an important senior data engineering and system design interview question.

Suppose we have two financial transaction tables.

#### Transactions

```text
transactions (
    transaction_id BIGINT,
    account_id BIGINT,
    transaction_date DATE,
    transaction_amount DECIMAL(18,2),
    transaction_status VARCHAR(20)
)
```

#### Settlements

```text
settlements (
    settlement_id BIGINT,
    transaction_id BIGINT,
    account_id BIGINT,
    settlement_date DATE,
    settlement_amount DECIMAL(18,2),
    settlement_status VARCHAR(20)
)
```

Assume the following workload:

| Parameter                      | Transactions   | Settlements    |
| ------------------------------ | -------------- | -------------- |
| Records                        | 1 billion      | 1 billion      |
| Illustrative scanned data size | 400 GB         | 300 GB         |
| Historical coverage            | 5 years        | 5 years        |
| Common join key                | transaction_id | transaction_id |
| Average daily records          | ~548,000      | ~548,000      |

A naive query could be:

```sql
SELECT *
FROM transactions t
JOIN settlements s
    ON t.transaction_id = s.transaction_id;
```

This query could potentially scan hundreds of gigabytes, redistribute large inputs, construct substantial hash tables, and generate billions of output records.

I would approach the optimization systematically.

### Step 1: Understand the business requirement and join grain

Before optimizing the infrastructure, determine whether the query is logically correct.

Questions to investigate:

- Is the relationship one-to-one, one-to-many, or many-to-many?
- Are transaction IDs globally unique?
- Can a transaction have multiple settlements?
- Does the business require individual settlement records or total settlement amounts?
- Is the complete five-year history required?
- Is this a one-time query or a recurring workload?
- Is the query required for financial reconciliation, reporting, or exploratory analysis?

Suppose the business requirement is:

> Identify transactions from November 2026 and compare their transaction amounts with their total successful settlement amounts.

The query does not require every column or every historical transaction.

Correctly defining the business requirement can eliminate most of the work before infrastructure-level optimization begins.

### Step 2: Apply partition pruning and filter pushdown

Avoid scanning five years of transactions when the business requires only one month.

```sql
SELECT
    t.transaction_id,
    t.transaction_amount,
    s.settlement_amount
FROM transactions t
JOIN settlements s
    ON t.transaction_id = s.transaction_id
WHERE t.transaction_date >= '2026-11-01'
  AND t.transaction_date <  '2026-12-01';
```

If transactions are distributed across five years relatively uniformly, one month represents approximately:

**One month out of 60 equally sized months = 1 / 60 ≈ 1.67%.**

Estimated transaction records:

**Estimated month input = 1,000,000,000 / 60 ≈ 16.7 million transactions.**

This can significantly reduce the transaction-side join input.

#### Important: Cross-table partition pruning

Filtering the transaction date does not necessarily allow the optimizer to eliminate unrelated settlement-date partitions.

Suppose:

```text
Transaction date: November 30
Settlement date:  December 2
```

Filtering both tables strictly to November would incorrectly exclude this settlement.

If the business guarantees that settlements occur within seven days of a transaction, an appropriate settlement filter could be:

```sql
WHERE settlement_date >= '2026-11-01'
  AND settlement_date <  '2026-12-08'
```

However, this filter is valid only if that seven-day guarantee is reliable and applicable to the reporting requirement.

**Never sacrifice financial reconciliation accuracy merely to achieve partition pruning.**

If no reliable settlement-date boundary exists, use the transaction IDs to restrict the settlement records through suitable join filtering or access optimization techniques.

[data-warehouse-diagram:join-transaction-settlement-windows]

### Step 3: Apply projection pushdown

Avoid:

```sql
SELECT *
```

Instead:

```sql
SELECT
    t.transaction_id,
    t.transaction_amount,
    s.settlement_amount
```

Suppose each full input record averages 400 bytes, but the required join columns and measures average only 32 bytes.

| One-billion-row logical input | Width | Volume |
| --- | --- | --- |
| Full records | 400 bytes | 400 GB |
| Required keys and measures | 32 bytes | 32 GB |
| Reduction | — | 92% |

These are illustrative uncompressed decimal-unit volumes. Actual storage reads and network bytes depend on encoding, compression and execution format.

Projection pushdown reduces:

- Columnar storage reads.
- Data deserialization.
- Network shuffle volume.
- Hash-table memory consumption.
- Intermediate result sizes.
- Temporary storage requirements.

This is one of the simplest and most effective join optimizations.

### Step 4: Aggregate before joining when business semantics permit

Suppose one transaction can have multiple settlement records.

#### Transactions

| transaction_id | amount |
| -------------- | ------ |
| 101            | 1000   |

#### Settlements

| settlement_id | transaction_id | amount |
| ------------- | -------------- | ------ |
| 1             | 101            | 400    |
| 2             | 101            | 300    |
| 3             | 101            | 300    |

A direct join produces three transaction rows.

| transaction_id | transaction_amount | settlement_amount |
| -------------- | ------------------ | ----------------- |
| 101            | 1000               | 400               |
| 101            | 1000               | 300               |
| 101            | 1000               | 300               |

Summing the transaction amount after this join incorrectly produces 3000 instead of 1000.

The solution is to aggregate settlements to the transaction grain before joining.

```sql
WITH aggregated_settlements AS (
    SELECT
        transaction_id,
        SUM(settlement_amount) AS total_settlement_amount
    FROM settlements
    WHERE settlement_status = 'SUCCESS'
    GROUP BY transaction_id
)
SELECT
    t.transaction_id,
    t.transaction_amount,
    s.total_settlement_amount
FROM transactions t
JOIN aggregated_settlements s
    ON t.transaction_id = s.transaction_id;
```

The result becomes:

| transaction_id | transaction_amount | total_settlement_amount |
| -------------- | ------------------ | ----------------------- |
| 101            | 1000               | 1000                    |

Pre-aggregation reduces join fan-out and can significantly reduce the intermediate data volume.

Google BigQuery's performance guidance also recommends reducing the amount of data entering joins when aggregation is appropriate.

#### Trade-off

Aggregation itself can introduce an additional shuffle.

For example, if one billion settlements aggregate into 100 million transaction-level records, the additional aggregation may be worthwhile.

However, if one billion records aggregate into 990 million records, the reduction may not justify the extra processing.

Also, pre-aggregation must not remove detail required by the business.

### Step 5: Optimize physical table distribution

For recurring billion-row joins in Amazon Redshift, consider distributing both tables using the same frequently used join key.

```sql
CREATE TABLE transactions_optimized (
    transaction_id BIGINT,
    account_id BIGINT,
    transaction_date DATE,
    transaction_amount DECIMAL(18,2),
    transaction_status VARCHAR(20)
)
DISTSTYLE KEY
DISTKEY(transaction_id)
COMPOUND SORTKEY(transaction_date, transaction_id);
```

```sql
CREATE TABLE settlements_optimized (
    settlement_id BIGINT,
    transaction_id BIGINT,
    account_id BIGINT,
    settlement_date DATE,
    settlement_amount DECIMAL(18,2),
    settlement_status VARCHAR(20)
)
DISTSTYLE KEY
DISTKEY(transaction_id)
COMPOUND SORTKEY(settlement_date, transaction_id);
```

#### Why this design?

| Design choice                        | Benefit                                               |
| ------------------------------------ | ----------------------------------------------------- |
| Same distribution key                | Colocates matching transaction IDs                    |
| Date as leading sort key             | Helps eliminate irrelevant date ranges                |
| Transaction ID as secondary sort key | Provides additional ordering within the compound sort |
| BIGINT join key                      | Compact and consistent comparison type                |

This design prioritizes date-filtered queries and local join execution.

It does not guarantee a merge join because `transaction_id` is not the leading sort column.

If unrestricted historical transaction-ID joins dominate the workload, using `transaction_id` as the leading sort key could be more suitable.

The correct physical design depends on which query patterns are most important.

### Step 6: Handle data skew

Data skew occurs when some join-key values contain substantially more records than others.

Suppose we join two large tables using `account_id`.

One enterprise account generates 40% of all transactions.

Even if the dataset is distributed across 100 workers, all records belonging to that account could be assigned to the same logical shuffle partition.

Illustrative hot partition: P2 holds 40% of the exchanged dataset. The query can wait for that overloaded partition even after other workers complete; the remaining partition shares depend on the actual data and plan.

This can result in:

- Straggler tasks.
- Unbalanced CPU utilization.
- Excessive memory consumption on individual workers.
- Disk spilling.
- Poor parallelism.
- Long query completion times.

#### How to detect skew

```sql
SELECT
    account_id,
    COUNT(*) AS record_count
FROM transactions
GROUP BY account_id
ORDER BY record_count DESC
LIMIT 20;
```

Additional checks include:

```sql
SELECT
    COUNT(*) AS total_rows,
    COUNT(DISTINCT account_id) AS distinct_keys,
    SUM(
        CASE WHEN account_id IS NULL
             THEN 1 ELSE 0 END
    ) AS null_keys
FROM transactions;
```

For extremely large datasets, sampling or approximate distinct-count functions may be useful for initial diagnosis.

You should also compare the maximum and average per-partition execution times in the query profile.

#### Solution A: Choose a better distribution key

Instead of:

```sql
DISTKEY(account_id)
```

Consider:

```sql
DISTKEY(transaction_id)
```

If transaction IDs are highly distinct and approximately uniformly distributed, this can improve workload balance.

However, this is useful only when the resulting distribution supports important join patterns.

#### Solution B: Isolate heavy-hitter keys

Process disproportionately frequent keys separately.

[data-warehouse-diagram:skew-hot-key-routing]

The specialized execution could involve additional aggregation, broadcasting a filtered counterpart, or salting.

The branches must be mutually exclusive to prevent duplicated results.

#### Solution C: Key salting

Salting distributes records belonging to a hot key across multiple logical partitions.

Suppose account 101 contains 400 million transaction records.

Instead of partitioning using:

```text
account_id = 101
```

Generate composite keys:

```text
(101, 0)
(101, 1)
(101, 2)
...
(101, 9)
```

Assign a deterministic salt based on a well-distributed transaction identifier:

```text
salt = hash(transaction_id) % 10
```

Replicate the corresponding smaller-side records across the ten salt values.

Conceptually:

```sql
SELECT *
FROM salted_transactions t
JOIN salted_accounts a
    ON t.account_id = a.account_id
   AND t.salt = a.salt;
```

[data-warehouse-diagram:join-selective-hot-key-salting]

#### Salting limitations

Salting is not free.

- It increases the size of the replicated input.
- It complicates SQL and pipeline maintenance.
- It may increase the number of shuffle partitions.
- It does not reduce the actual number of required output rows.
- It can be counterproductive when both sides contain millions of records for the same hot key.

Assigning random salts independently to both inputs is generally incorrect because matching records may receive different salts and fail to join.

Salting should be used selectively when execution metrics establish a genuine skew problem.

### Step 7: Prevent unnecessary data type conversions

Consider:

```sql
SELECT *
FROM transactions t
JOIN settlements s
    ON CAST(t.transaction_id AS VARCHAR(50))
       = s.transaction_id;
```

This may introduce:

- Additional CPU consumption.
- Wider join keys.
- More expensive hashing.
- Reduced opportunities to exploit existing distribution.
- Reduced effectiveness of storage-level or specialized access optimizations.
- Potentially incorrect matching semantics due to formatting differences.

Prefer storing equivalent business identifiers using consistent data types.

```sql
ON t.transaction_id = s.transaction_id
```

For example, both columns could be `BIGINT` when identifiers are genuinely numeric.

For identifiers containing meaningful leading zeros or alphanumeric characters, converting them to numeric types could change their meaning. In such cases, maintain a canonical string representation.

Normalize join keys during ingestion or staging rather than repeatedly performing expensive conversions in analytical queries.

### Step 8: Use semi-joins when only existence is required

Suppose the business requirement is:

> Find all transactions that have at least one successful settlement.

An ordinary inner join may produce multiple rows per transaction:

```sql
SELECT t.*
FROM transactions t
JOIN settlements s
    ON t.transaction_id = s.transaction_id
WHERE s.settlement_status = 'SUCCESS';
```

A better logical expression is:

```sql
SELECT t.*
FROM transactions t
WHERE EXISTS (
    SELECT 1
    FROM settlements s
    WHERE s.transaction_id = t.transaction_id
      AND s.settlement_status = 'SUCCESS'
);
```

A semi-join checks whether at least one matching record exists without producing every matching pair.

Similarly, to identify transactions without successful settlements:

```sql
SELECT t.*
FROM transactions t
WHERE NOT EXISTS (
    SELECT 1
    FROM settlements s
    WHERE s.transaction_id = t.transaction_id
      AND s.settlement_status = 'SUCCESS'
);
```

This may be optimized into an anti-join.

| Join type  | Output behavior                        |
| ---------- | -------------------------------------- |
| Inner join | Produces matching record combinations  |
| Semi-join  | Returns left-side rows having a match  |
| Anti-join  | Returns left-side rows without a match |

For existence checks, semi-joins can prevent unnecessary output expansion.

`NOT EXISTS` also avoids the common NULL-related surprises associated with `NOT IN`.

### Step 9: Use Bloom filters and runtime join filtering

A Bloom filter is a probabilistic data structure that efficiently tests whether a value might exist in a set.

It provides two possible answers:

- Definitely not present.
- Possibly present.

A correctly implemented Bloom filter does not produce false negatives for inserted keys, although it can produce false positives.

Suppose:

- Table A contains one billion transactions.
- After filtering, Table B contains five million distinct eligible transaction IDs.
- Only 1% of Table A matches those IDs.

The engine may construct a Bloom filter from Table B's eligible keys and apply it while scanning or processing Table A.

#### Example

Assume:

- Actual matching probe rows: 10 million.
- Nonmatching rows: 990 million.
- Bloom filter false-positive rate: 1%.

Expected false-positive records:

**Expected false positives = 990,000,000 × 0.01 = 9,900,000 rows.**

Expected records surviving the filter:

**Expected filter survivors = 10,000,000 + 9,900,000 = 19,900,000 rows.**

Instead of one billion records entering the subsequent join processing, approximately 19.9 million may remain.

That represents a potential reduction of approximately 98%.

[data-warehouse-diagram:join-runtime-bloom-filter]

However, if the filter is applied after storage reads, it reduces downstream processing and shuffle rather than the initial storage scan.

Runtime filtering support and implementation differ between warehouses. Users do not necessarily need to construct Bloom filters manually.

### Step 10: Optimize memory and spilling

Large joins may fail to fit their intermediate data structures in memory.

Suppose a hash join builds a hash table from:

- 100 million records.
- Average projected record size: 64 bytes.

Raw input size:

**Projected build input = 100,000,000 × 64 bytes = 6.4 GB.**

If the hash table requires approximately twice the raw input size because of hash buckets, pointers, allocation overhead and internal metadata:

**At an illustrative 2× hash-table overhead: 6.4 × 2 = 12.8 GB.**

The factor of two is illustrative. Actual hash-table memory overhead is implementation-dependent.

When the available operator memory is insufficient, the engine may spill intermediate data to local or remote storage.

| Execution path | Conceptual overhead |
| --- | --- |
| In memory | Lowest intermediate storage I/O |
| Local spill | Additional temporary reads and writes |
| Remote spill | Additional network and storage work |

This is a conceptual comparison, not a measured latency benchmark.

Potential solutions include reducing projected columns, filtering earlier, pre-aggregating, improving distribution, isolating skewed keys, increasing compute capacity, and reducing concurrent memory-intensive queries.

Snowflake's [query insights](https://docs.snowflake.com/en/user-guide/query-insights) can identify remote spilling and problematic join expansion.

Increasing warehouse capacity can be helpful when the bottleneck is genuinely resource-related. It should not be the first response to an unnecessarily explosive join.

### Step 11: Materialize frequently reused intermediate datasets

Suppose the same transaction-to-settlement aggregation is required by 100 dashboards every day.

Repeatedly joining two billion-row tables is inefficient.

Instead, create a transaction-level settlement summary.

```sql
CREATE TABLE settlement_summary AS
SELECT
    transaction_id,
    SUM(settlement_amount) AS total_settlement_amount,
    COUNT(*) AS settlement_count,
    MAX(settlement_date) AS latest_settlement_date
FROM settlements
WHERE settlement_status = 'SUCCESS'
GROUP BY transaction_id;
```

Subsequent queries join transactions against the smaller summary.

```sql
SELECT
    t.transaction_id,
    t.transaction_amount,
    s.total_settlement_amount
FROM transactions t
LEFT JOIN settlement_summary s
    ON t.transaction_id = s.transaction_id;
```

Possible implementations include:

| Approach                       | Suitable scenario                                 |
| ------------------------------ | ------------------------------------------------- |
| Temporary table                | Intermediate results within a session or pipeline |
| Persistent aggregate table     | Frequently reused business-level summaries        |
| Materialized view              | Supported query patterns and managed refresh      |
| Incrementally maintained table | Large datasets receiving continuous changes       |
| Denormalized serving table     | Predictable dashboard and reporting workloads     |

For a production incremental settlement summary, account for CDC updates, deletes, duplicate events, late-arriving settlements, reconciliation, and idempotent refreshes.

Materialization trades additional storage and maintenance complexity for lower recurring query costs.

## 10. Complete optimized SQL example

Assuming settlements occur within the previously described valid settlement-date window, an optimized reconciliation query could be:

[data-warehouse-diagram:join-transaction-grain-reconciliation]

This example assumes a unique, non-null transaction ID per transaction row and validated non-null amounts in the same reporting currency. Missing amounts must be rejected or handled by an explicit business policy before applying the illustrated status logic. Define the reporting cutoff and the seven-day settlement-window contract before restricting settlement dates.

```sql
WITH filtered_transactions AS (
    SELECT
        transaction_id,
        transaction_amount
    FROM transactions
    WHERE transaction_date >= '2026-11-01'
      AND transaction_date <  '2026-12-01'
      AND transaction_status = 'SUCCESS'
),

aggregated_settlements AS (
    SELECT
        transaction_id,
        SUM(settlement_amount) AS settled_amount,
        COUNT(*) AS settlement_count
    FROM settlements
    WHERE settlement_date >= '2026-11-01'
      AND settlement_date <  '2026-12-08'
      AND settlement_status = 'SUCCESS'
    GROUP BY transaction_id
)

SELECT
    t.transaction_id,
    t.transaction_amount,
    COALESCE(s.settled_amount, 0) AS settled_amount,
    COALESCE(s.settlement_count, 0) AS settlement_count,

    t.transaction_amount
        - COALESCE(s.settled_amount, 0)
        AS outstanding_amount,

    CASE
        WHEN s.transaction_id IS NULL
            THEN 'UNSETTLED'

        WHEN t.transaction_amount = s.settled_amount
            THEN 'FULLY_SETTLED'

        WHEN t.transaction_amount > s.settled_amount
            THEN 'PARTIALLY_SETTLED'

        ELSE 'OVER_SETTLED'
    END AS reconciliation_status

FROM filtered_transactions t
LEFT JOIN aggregated_settlements s
    ON t.transaction_id = s.transaction_id;
```

#### Optimizations implemented

| Optimization                             | Benefit                                 |
| ---------------------------------------- | --------------------------------------- |
| Date filtering                           | Reduces relevant historical data        |
| Status filtering                         | Removes irrelevant records              |
| Column projection                        | Reduces input width                     |
| Pre-aggregation                          | Avoids settlement fan-out               |
| Consistent join-key type                 | Avoids unnecessary conversions          |
| Compatible distribution, where available | Reduces data movement                   |
| Left join                                | Preserves unsettled transactions        |
| Transaction-grain output                 | Prevents transaction amount duplication |

The CTEs make the logical processing steps explicit, but CTEs do not automatically guarantee materialization or a particular physical execution order. The optimizer may inline or rewrite them.

The reconciliation logic is illustrative. Production financial reconciliation must also define currency, rounding, reversals, chargebacks, reporting cutoffs, and business-specific settlement rules.

## 11. Expected improvement for billion-row joins

Consider an illustrative optimization scenario.

Both tables initially contain one billion records.

| Illustrative optimization stage | Combined join input rows |
| --- | --- |
| Original inputs | 2 billion |
| After date and status filtering | 40 million |
| After pre-aggregation | 30 million |

The final join input has 98.5% fewer rows, or about 66.7 times fewer rows than the original inputs.

Assume the following logical input widths:

| Metric                   | Before optimization     | After optimization               |
| ------------------------ | ----------------------- | -------------------------------- |
| Transaction input rows   | 1 billion               | 15 million                       |
| Settlement input rows    | 1 billion               | 15 million                       |
| Transaction row width    | 400 bytes               | 32 bytes                         |
| Settlement row width     | 300 bytes               | 32 bytes                         |
| Total logical input size | 700 GB                  | 960 MB                           |
| Join-key redistribution  | Potentially both inputs | Potentially none with colocation |

Potential logical input-size reduction:

**Logical input-size ratio = 700 GB / 0.96 GB ≈ 729×.**

This illustrates how filtering, projection and aggregation can reduce the data entering a join by orders of magnitude.

**It does not mean the query will necessarily execute 729 times faster.**

Storage reads, aggregation costs, parallelism, caching, intermediate formats, output size, and fixed execution overhead all influence actual performance. These figures are illustrative calculations rather than measured warehouse benchmarks.

## 12. How do joins differ across Redshift, Snowflake, and BigQuery?

### 12.1 Amazon Redshift

Redshift provides explicit controls over physical data distribution and sorting.

Important features include:

- `DISTKEY`
- `DISTSTYLE KEY`
- `DISTSTYLE ALL`
- `DISTSTYLE EVEN`
- `DISTSTYLE AUTO`
- `SORTKEY`
- Automatic table optimization
- Statistics maintenance using `ANALYZE`

#### Analyze execution plans

```text
EXPLAIN
SELECT
    t.transaction_id,
    s.settlement_amount
FROM transactions t
JOIN settlements s
    ON t.transaction_id = s.transaction_id;
```

Important redistribution indicators:

| Indicator           | Meaning                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `DS_DIST_NONE`      | No redistribution required                                                                    |
| `DS_DIST_ALL_NONE`  | Inner input is already replicated                                                             |
| `DS_BCAST_INNER`    | Broadcast the inner input                                                                     |
| `DS_DIST_INNER`     | Redistribute the inner input                                                                  |
| `DS_DIST_OUTER`     | Redistribute the outer input                                                                  |
| `DS_DIST_BOTH`      | Redistribute both inputs                                                                      |
| `DS_DIST_ALL_INNER` | Inner input is redistributed to a single execution location, potentially limiting parallelism |

For large recurring joins, avoiding expensive redistribution is often a major optimization objective; see [Redshift redistribution indicators](https://docs.aws.amazon.com/redshift/latest/dg/c_data_redistribution.html).

#### Example of a potentially expensive plan

```text
XN Hash Join DS_DIST_BOTH
    Hash Cond: t.transaction_id = s.transaction_id
```

#### Example of a colocated plan

```text
XN Hash Join DS_DIST_NONE
    Hash Cond: t.transaction_id = s.transaction_id
```

The second plan avoids join-key redistribution, although its overall performance still depends on scan volume, skew, memory and output cardinality.

#### Production monitoring

Useful Redshift monitoring views include:

```sql
SELECT *
FROM SYS_QUERY_HISTORY
ORDER BY start_time DESC
LIMIT 20;
```

```sql
SELECT *
FROM SYS_QUERY_DETAIL
WHERE query_id = 123456;
```

Use these views alongside `EXPLAIN` to investigate actual query execution and individual processing steps.

### 12.2 Snowflake

Snowflake separates storage from compute and organizes table data into micro-partitions.

Unlike Redshift, Snowflake does not expose traditional user-defined distribution keys for explicitly colocating table rows across compute nodes.

Instead, relevant optimization techniques include:

- Micro-partition pruning.
- Clustering keys for selective access patterns.
- Automatic query optimization.
- Runtime join filtering where applicable.
- Search Optimization Service.
- Materialized or incrementally maintained tables.
- Virtual warehouse sizing.

#### Example clustering design

```sql
CREATE TABLE transactions (
    transaction_id NUMBER(38,0),
    transaction_date DATE,
    transaction_amount NUMBER(18,2)
)
CLUSTER BY (transaction_date);
```

Clustering by transaction date may improve pruning for time-restricted queries.

It does not guarantee that two tables clustered by the same key will execute a colocated join.

#### Search Optimization Service

For certain equality joins where the build side contains a relatively small number of distinct lookup values, Snowflake Search Optimization can improve access to the larger probe-side table.

```sql
ALTER TABLE transactions
ADD SEARCH OPTIMIZATION
ON EQUALITY(transaction_id);
```

This is particularly relevant when a small filtered dataset joins against a very large table and retrieves a relatively small subset of records.

The feature introduces additional storage and maintenance costs and is not a universal optimization for unrestricted billion-row joins. See [Snowflake search optimization for joins](https://docs.snowflake.com/en/user-guide/search-optimization/join-queries).

#### Snowflake Query Profile

Investigate:

- Join input and output cardinality.
- Join operators consuming most execution time.
- Exploding joins.
- Partitions scanned.
- Bytes spilled to local storage.
- Bytes spilled to remote storage.
- Network communication.
- Execution bottlenecks.

Example query history inspection:

```sql
SELECT
    query_id,
    total_elapsed_time,
    bytes_scanned,
    bytes_spilled_to_local_storage,
    bytes_spilled_to_remote_storage
FROM TABLE(
    INFORMATION_SCHEMA.QUERY_HISTORY(
        RESULT_LIMIT => 100
    )
)
ORDER BY total_elapsed_time DESC;
```

### 12.3 Google BigQuery

BigQuery executes queries using distributed workers and a shuffle architecture.

It automatically selects strategies such as broadcast joins and hash-based distributed joins.

Important optimization techniques include:

- Partition pruning.
- Clustering.
- Early filtering.
- Projection pushdown.
- Pre-aggregation.
- Efficient join-key data types.
- Nested and repeated data structures.
- Query execution graph analysis.
- Slot capacity management.

#### Example physical design

```sql
CREATE TABLE `project.finance.transactions` (
    transaction_id INT64,
    account_id INT64,
    transaction_date DATE,
    transaction_amount NUMERIC
)
PARTITION BY transaction_date
CLUSTER BY transaction_id;
```

```sql
CREATE TABLE `project.finance.settlements` (
    settlement_id INT64,
    transaction_id INT64,
    settlement_date DATE,
    settlement_amount NUMERIC
)
PARTITION BY settlement_date
CLUSTER BY transaction_id;
```

Date partitioning reduces relevant storage scans.

Clustering can improve block pruning for suitable filters and may improve some related processing patterns. However, it does not provide the explicit worker-level distribution guarantees of Redshift's distribution keys.

BigQuery also supports primary and foreign key declarations that can assist eligible query optimizations. Since these constraints are not enforced, the data engineer must ensure their validity.

#### BigQuery query execution graph

Important metrics include:

- Input records.
- Output records.
- Shuffle output bytes.
- Shuffle spilling.
- Slot utilization.
- Stage execution duration.
- Partition skew.
- High-cardinality join insights.

BigQuery can dynamically adjust execution stages in supported scenarios, including changes to shuffle partitioning; see the [query-plan and timeline guide](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation).

Example:

```sql
SELECT
    job_id,
    total_bytes_processed,
    total_slot_ms,
    start_time,
    end_time
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >=
      TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
  AND job_type = 'QUERY'
ORDER BY total_slot_ms DESC
LIMIT 20;
```

The region qualifier must match the location of the workload being monitored.

### 12.4 Warehouse comparison

| Feature                    | Redshift                                   | Snowflake                                       | BigQuery                                 |
| -------------------------- | ------------------------------------------ | ----------------------------------------------- | ---------------------------------------- |
| Explicit distribution keys | Yes                                        | No                                              | No                                       |
| Explicit table sorting     | Sort keys                                  | Managed clustering                              | Managed clustering                       |
| Storage elimination        | Block-level pruning                        | Micro-partition pruning                         | Partition and block pruning              |
| Broadcast joins            | Supported                                  | Optimizer-managed                               | Supported                                |
| Distributed redistribution | Supported                                  | Optimizer-managed                               | Distributed shuffle                      |
| User-managed statistics    | `ANALYZE` available                        | Primarily automatic                             | Primarily automatic                      |
| Compute capacity           | Provisioned or serverless                  | Virtual warehouses                              | Slots                                    |
| Execution diagnostics      | EXPLAIN and system views                   | Query Profile                                   | Execution graph                          |
| Skew mitigation            | Distribution design and query optimization | Query optimization and engine-managed execution | Runtime execution and query optimization |
| Main physical design focus | Distribution and sorting                   | Pruning and clustering                          | Partitioning and clustering              |

The important architectural distinction is that **Redshift gives engineers more explicit control over persistent data placement, while Snowflake and BigQuery manage distributed execution placement more automatically.**

## 13. How would you troubleshoot a slow production join?

Suppose a query that previously completed in two minutes now takes 45 minutes.

I would investigate the execution plan and actual runtime metrics before modifying the query or scaling compute.

| Symptom                                  | Possible cause                         | Corrective action                            |
| ---------------------------------------- | -------------------------------------- | -------------------------------------------- |
| Excessive bytes scanned                  | Ineffective pruning                    | Improve predicates and physical organization |
| High shuffle bytes                       | Incompatible data distribution         | Colocate, filter or pre-aggregate            |
| High broadcast traffic                   | Build input is larger than expected    | Reduce input or reconsider strategy          |
| High maximum task duration               | Skewed join keys                       | Isolate hot keys or rebalance                |
| Hash-table spilling                      | Insufficient operator memory           | Reduce build size or adjust compute          |
| Remote spilling                          | Severe memory pressure                 | Reduce intermediates or increase capacity    |
| Output greatly exceeds inputs            | Many-to-many fan-out                   | Correct join grain and predicates            |
| Large estimated vs actual row difference | Cardinality estimation error           | Investigate statistics and key distribution  |
| Nested-loop execution                    | Missing or non-equality join condition | Verify predicates and consider alternatives  |
| High CPU with moderate I/O               | Expensive casts or expressions         | Normalize keys and simplify predicates       |
| Increased queue time                     | Concurrent workload contention         | Adjust workload isolation or capacity        |
| Repeated expensive joins                 | Missing reusable serving layer         | Materialize common results                   |

#### Recommended investigation sequence

[data-warehouse-diagram:join-troubleshooting-sequence]

Always compare actual metrics before and after optimization.

Useful production KPIs include total execution time, scanned bytes, shuffle bytes, join output rows, peak memory, spilled bytes, maximum versus average worker execution time, compute consumption, query cost, and P95/P99 latency.

## 14. Advanced production considerations

### 14.1 NULL join keys

Ordinary SQL equality does not match NULL values.

```sql
ON a.customer_id = b.customer_id
```

A NULL customer ID does not match another NULL customer ID.

Where supported, null-safe comparisons can be expressed as:

```sql
ON a.customer_id IS NOT DISTINCT FROM b.customer_id
```

However, if millions of records contain NULL on both sides, treating NULL as a matching key can create massive join expansion.

Similarly:

```sql
ON COALESCE(a.customer_id, -1)
   = COALESCE(b.customer_id, -1)
```

Can cause unrelated records to match through the same artificial key.

### 14.2 Outer join filter placement

Consider:

```sql
SELECT *
FROM transactions t
LEFT JOIN settlements s
    ON t.transaction_id = s.transaction_id
WHERE s.settlement_status = 'SUCCESS';
```

The `WHERE` condition eliminates unmatched rows because their settlement status is NULL.

This effectively removes the unmatched transactions that the left join was intended to preserve.

To preserve all transactions:

```sql
SELECT *
FROM transactions t
LEFT JOIN settlements s
    ON t.transaction_id = s.transaction_id
   AND s.settlement_status = 'SUCCESS';
```

Predicate pushdown and join optimization must preserve this distinction.

### 14.3 Non-equality joins

Temporal warehouse queries frequently involve conditions such as:

```sql
SELECT *
FROM transactions t
JOIN customer_dimension d
    ON t.customer_id = d.customer_id
   AND t.transaction_timestamp >= d.valid_from
   AND t.transaction_timestamp < d.valid_to;
```

The engine may use the equality condition for hashing or redistribution and then evaluate the temporal conditions as residual predicates.

Without the equality condition:

```sql
ON t.transaction_timestamp >= d.valid_from
AND t.transaction_timestamp < d.valid_to
```

The join may be substantially more expensive because standard equality-based hash matching is not directly applicable.

Potential optimizations include date bucketing, interval-aware join strategies, resolving dimension surrogate keys during ingestion, maintaining non-overlapping validity ranges, and precomputing point-in-time relationships.

### 14.4 Join hints

Some distributed execution engines allow developers to influence join strategies directly.

For example, Spark SQL supports:

```sql
SELECT /*+ BROADCAST(c) */
    o.order_id,
    c.customer_name
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

Other engines may expose different hints or leave strategy selection primarily to the optimizer.

Hints should be used carefully because a table that is small today may become too large to broadcast tomorrow.

### 14.5 Adaptive query execution

Traditional optimization selects an execution strategy before running the query.

Adaptive execution uses runtime information to adjust parts of the plan where supported.

Potential adaptations include:

- Changing join strategies after observing actual input sizes.
- Splitting skewed shuffle partitions.
- Combining small shuffle partitions.
- Adjusting parallelism.
- Applying runtime join filters.

For example, an optimizer may initially expect a filtered table to contain 100 million rows, but execution reveals that it contains only 50,000 rows.

An adaptive engine could potentially switch from a shuffle-based strategy to a broadcast-based strategy.

Specific adaptive behaviors depend on the execution engine and should not be assumed to exist uniformly across Redshift, Snowflake, BigQuery, and Spark.

### 14.6 Parallelism versus concurrency

A large distributed join may consume most of the available warehouse resources.

Increasing parallelism can improve the execution time of an individual query but reduce the resources available to other workloads.

For an enterprise warehouse, consider isolating:

- Large historical processing jobs.
- Recurring ETL and ELT pipelines.
- Financial reconciliation workloads.
- Interactive analytical queries.
- Business intelligence dashboards.
- Data science and exploratory workloads.

The objective is not simply to make one join faster. It is to improve overall workload throughput, cost efficiency and SLA compliance.

## 15. Common interview follow-up questions

| Question                                                    | Answer                                                                                                   |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Is a broadcast join the same as a hash join?                | No. Broadcasting describes data movement; hashing describes the matching algorithm.                      |
| Is a shuffle join always a sort-merge join?                 | No. Shuffled data can be joined using hash or merge algorithms.                                          |
| Is a hash join always faster than a merge join?             | No. Sorting, memory, distribution and skew determine performance.                                        |
| Can a billion-row table participate in a broadcast join?    | Yes, if filtering or aggregation reduces the actual broadcast input sufficiently.                        |
| Can two billion-row tables join without shuffling?          | Yes, if their inputs are already compatibly distributed.                                                 |
| Does partitioning by date eliminate shuffle on customer ID? | No. Storage partitioning and execution distribution solve different problems.                            |
| Does clustering guarantee colocated joins?                  | No. Clustering generally organizes storage rather than guaranteeing worker-level colocation.             |
| Why can a small table be expensive to broadcast?            | Its replicated size and per-worker memory requirements may be excessive.                                 |
| Why can a hash join run out of memory?                      | The actual build-side hash table may exceed available operator memory.                                   |
| Can adding more workers increase join cost?                 | Yes. Broadcasting to more workers increases replication overhead.                                        |
| Can a join generate more rows than both inputs combined?    | Yes. Many-to-many relationships can produce massive fan-out.                                             |
| Does a CTE automatically improve join performance?          | No. It may be inlined and does not necessarily materialize intermediate data.                            |
| Does salting eliminate join fan-out?                        | No. It distributes processing but does not reduce logically required matches.                            |
| Should the smaller table always be the build side?          | Usually beneficial, but join semantics, filtered bytes and existing distribution also matter.            |
| Can an optimizer select a poor join strategy?               | Yes. Incorrect estimates, complex predicates and changing data distributions can cause suboptimal plans. |

## 16. Interview-ready answer

If asked this question in a Senior Data Engineer or Data Architect interview, I would summarize it as follows:

> Distributed data warehouses execute joins by combining a local join algorithm with a distributed data movement strategy. The primary algorithms are hash joins, sort-merge joins, and nested-loop joins.
>
> Hash joins build a hash table from one input and probe it using the other input. Sort-merge joins sort both inputs on the join key and merge them sequentially. Nested-loop joins compare or look up records individually and are generally suitable for small inputs or certain non-equality conditions.
>
> In distributed execution, matching records must be available to the same processing worker. If one input is sufficiently small, the optimizer can broadcast it to participating workers. If both inputs are large, it may redistribute them using the join key. If both inputs are already distributed compatibly, a colocated join can avoid redistribution.
>
> The cost-based optimizer selects a strategy using row counts, distinct-value statistics, filter selectivity, estimated row width, join cardinality, existing distribution, available memory, sorting and network costs.
>
> For two billion-row tables, I would first verify the join grain and business requirements to prevent unnecessary many-to-many expansion. Then I would reduce the inputs using partition pruning, filtering, projection and appropriate pre-aggregation.
>
> I would optimize physical distribution in Redshift, or partitioning and clustering in BigQuery and Snowflake, while recognizing their architectural differences. I would also investigate skew, memory spilling, incorrect cardinality estimates and unnecessary data type conversions.
>
> Finally, I would validate improvements using actual execution metrics, including scanned bytes, shuffle volume, join cardinality, memory spilling, execution latency and compute consumption. If the join is frequently repeated, I would consider incrementally maintained summary tables or materialized serving datasets.

**The fundamental principle of distributed join optimization is to minimize how much data must be scanned, moved, buffered, and produced—not simply to increase the number of compute nodes.**
