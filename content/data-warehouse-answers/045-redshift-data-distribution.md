# How does data distribution work in Amazon Redshift?

Amazon Redshift is a **Massively Parallel Processing (MPP) data warehouse** that distributes table data across multiple compute nodes and their processing units, known as node slices.

Instead of storing an entire table on a single server and executing queries sequentially, Redshift distributes rows across slices so that multiple processing units can simultaneously perform scans, joins, filtering, sorting, and aggregations.

The primary objectives of data distribution are:

- Distribute data evenly across processing resources.
- Maximize parallel query execution.
- Minimize network communication between compute nodes.
- Reduce data redistribution during joins.
- Prevent data skew and processing bottlenecks.
- Improve query performance and resource utilization.

Choosing an appropriate distribution strategy is one of the most important physical design decisions in Amazon Redshift, particularly for large fact tables and complex analytical workloads.

## 1. Understanding data distribution in Redshift

Consider a provisioned Redshift cluster with four compute nodes, each containing two slices.

| Illustrative provisioned compute node | Slices | Rows per slice |
| --- | --- | --- |
| Node 1 | 0, 1 | 125 million each |
| Node 2 | 2, 3 | 125 million each |
| Node 3 | 4, 5 | 125 million each |
| Node 4 | 6, 7 | 125 million each |

The leader node coordinates query planning and execution. This example places one billion rows across eight slices.

If a table contains one billion rows and the data is evenly distributed:

| Component         | Number of rows |
| ----------------- | -------------- |
| Entire cluster    | 1 billion      |
| Each compute node | 250 million    |
| Each slice        | 125 million    |

When a user executes:

```sql
SELECT SUM(amount)
FROM sales;
```

Each slice independently scans its assigned portion of the table and calculates a partial sum. Redshift combines the partial results to produce the final result.

However, joins are more complicated. If related records are stored on different compute nodes, Redshift may need to transfer data across the network before performing the join.

This is where distribution styles become important.

## 2. Redshift distribution styles

Redshift supports four distribution styles. See the [AWS distribution-style guide](https://docs.aws.amazon.com/redshift/latest/dg/c_choosing_dist_sort.html).

| Distribution style | Distribution mechanism                    | Primary use case                                    |
| ------------------ | ----------------------------------------- | --------------------------------------------------- |
| EVEN               | Round-robin distribution                  | Balanced storage without a dominant join key        |
| KEY                | Hash-based distribution                   | Large tables frequently joined on a common key      |
| ALL                | Complete table copy on every compute node | Small, relatively static dimension tables           |
| AUTO               | Automatically selected distribution       | Changing workloads and automated table optimization |

The fundamental trade-off is between **balanced data distribution and data colocation for joins**.

### 2.1. EVEN distribution

With `DISTSTYLE EVEN`, Redshift distributes rows across slices in a round-robin manner, independently of the values contained in those rows.

**Implementation:**

```sql
CREATE TABLE staging_transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE EVEN;
```

Suppose eight transactions are loaded into a cluster containing four slices.

| Illustrative slice | Round-robin input records |
| --- | --- |
| 0 | T1, T5 |
| 1 | T2, T6 |
| 2 | T3, T7 |
| 3 | T4, T8 |

This allocation is independent of customer ID.

#### Advantages

- Approximately equal numbers of rows per slice.
- Reduced risk of distribution-key-induced storage skew.
- Good parallelism for full-table scans.
- No need to identify a suitable distribution key.
- Useful for staging and temporary processing tables.

#### Disadvantages

Records belonging to the same customer may reside on different slices.

Consider:

```sql
SELECT
    t.customer_id,
    c.customer_name,
    SUM(t.amount)
FROM staging_transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
GROUP BY
    t.customer_id,
    c.customer_name;
```

Redshift may need to redistribute transactions or broadcast the customer data before executing the join.

#### When should you use EVEN?

| Scenario                                 | Suitability      |
| ---------------------------------------- | ---------------- |
| Raw ingestion tables                     | High             |
| Temporary staging tables                 | High             |
| Large standalone analytical tables       | High             |
| Tables without a dominant join key       | High             |
| Frequently joined large fact tables      | Potentially poor |
| Tables with highly skewed candidate keys | High             |

EVEN distribution prioritizes workload balance over join colocation. However, balanced storage does not guarantee balanced execution for every query.

### 2.2. KEY distribution

With `DISTSTYLE KEY`, Redshift selects one column as the distribution key and uses hash-based routing to determine where rows belong.

Rows containing the same distribution-key value are assigned to the same slice under the applicable distribution mapping. This enables local joins between appropriately distributed tables.

**Implementation:**

```sql
CREATE TABLE fact_sales (
    sale_id BIGINT,
    customer_id BIGINT NOT NULL,
    product_id BIGINT,
    sale_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (sale_date);
```

Create the associated customer dimension:

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT NOT NULL,
    customer_name VARCHAR(200),
    country VARCHAR(100)
)
DISTSTYLE KEY
DISTKEY (customer_id);
```

Both tables use `customer_id` as their distribution key.

 [data-warehouse-diagram:redshift-key-colocation]

When the following query executes:

```sql
SELECT
    c.customer_name,
    SUM(s.amount) AS total_sales
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
GROUP BY c.customer_name;
```

Redshift can join the corresponding sales and customer records locally, avoiding redistribution for that join operation.

#### Advantages

- Reduced network traffic.
- Faster large-table joins.
- Improved parallel join execution.
- Reduced redistribution overhead.
- Potentially lower query execution cost.

#### Disadvantages

- A poor distribution key can introduce severe data skew.
- Only one distribution-key column is supported per table.
- Joins on other columns may require redistribution.
- Changing the distribution key of a large table can be expensive.
- Highly selective filters on the distribution key can concentrate execution on a small subset of slices.

#### Characteristics of a good distribution key

| Characteristic                      | Importance                               |
| ----------------------------------- | ---------------------------------------- |
| High cardinality                    | Enables distribution across many slices  |
| Relatively uniform value frequency  | Prevents hot slices                      |
| Frequently used in large joins      | Reduces network communication            |
| Few NULL values                     | Prevents concentration of missing values |
| Relatively stable values            | Reduces redistribution from key changes  |
| Balanced after common query filters | Preserves execution parallelism          |

For example:

| Column             | Cardinality | Distribution-key suitability              |
| ------------------ | ----------- | ----------------------------------------- |
| `customer_id`      | 50 million  | Good candidate if balanced                |
| `transaction_id`   | 1 billion   | Good balance, useful if joined frequently |
| `country`          | 100         | Potentially skewed                        |
| `gender`           | 3           | Poor                                      |
| `status`           | 5           | Poor                                      |
| `is_active`        | 2           | Very poor                                 |
| `transaction_date` | 365         | Potentially poor for narrow date filters  |

High cardinality alone is not sufficient. A column with 50 million distinct values can still produce skew if one value occurs in a disproportionately large number of rows.

### 2.3. ALL distribution

With `DISTSTYLE ALL`, Redshift maintains a complete copy of the table on every compute node.

More precisely, AWS's provisioned-cluster distribution examples show the table's rows being assigned to the first slice of each node, rather than maintaining a separate complete copy on every slice. See the [AWS distribution examples](https://docs.aws.amazon.com/redshift/latest/dg/c_Distribution_examples.html).

**Implementation:**

```sql
CREATE TABLE dim_product_category (
    category_id INT,
    category_name VARCHAR(100),
    department_name VARCHAR(100)
)
DISTSTYLE ALL;
```

[data-warehouse-diagram:redshift-all-replication]

Every compute node has the dimension data needed for local fact-to-dimension joins.

Consider a fact table containing billions of rows, joined with a relatively small product dimension.

```sql
SELECT
    p.category_name,
    SUM(s.amount) AS revenue
FROM fact_sales s
JOIN dim_product p
    ON s.product_id = p.product_id
GROUP BY p.category_name;
```

If `dim_product` uses ALL distribution and is the appropriate inner relation of the join, Redshift can use the existing dimension copies instead of repeatedly broadcasting that dimension during query execution.

#### Storage implications

For a table occupying 500 MB before distribution replication:

| Simplified storage example | Footprint |
| --- | --- |
| Logical table size before distribution replication | 500 MB |
| Compute nodes | 8 |
| KEY / EVEN data footprint | 0.5 GB |
| ALL data footprint | 4 GB |
| Additional distribution replication | 3.5 GB |

These are simplified decimal-unit estimates excluding other storage overheads.

The storage requirement grows approximately linearly with the number of compute nodes.

| Compute nodes | EVEN / KEY | ALL   |
| ------------- | ---------- | ----- |
| 2             | 500 MB     | 1 GB  |
| 4             | 500 MB     | 2 GB  |
| 8             | 500 MB     | 4 GB  |
| 16            | 500 MB     | 8 GB  |
| 32            | 500 MB     | 16 GB |

#### Advantages

- Avoids repeated broadcasting of suitable dimension tables.
- Supports efficient joins on different dimension columns.
- Reduces runtime network communication.
- Useful when a dimension cannot share the fact table's distribution key.

#### Disadvantages

- Higher storage consumption.
- Additional data-loading overhead.
- Increased cost of inserts, updates, and deletes.
- Greater maintenance overhead.
- Potential loss of join parallelism when used on the wrong side of a join.

ALL distribution is generally suitable for relatively small, frequently joined, infrequently updated reference or dimension tables. Extremely small tables may not benefit significantly because broadcasting them is already inexpensive.

### 2.4. AUTO distribution

With `DISTSTYLE AUTO`, Redshift manages distribution decisions through Automatic Table Optimization (ATO).

AWS recommends AUTO as the general starting point for new tables. It is also the default when no distribution style is explicitly specified.

**Implementation:**

```sql
CREATE TABLE fact_events (
    event_id BIGINT,
    customer_id BIGINT,
    event_timestamp TIMESTAMP,
    event_type VARCHAR(50)
)
DISTSTYLE AUTO
SORTKEY AUTO;
```

Redshift can select and subsequently modify the effective distribution style based on factors such as table size, available candidate keys and observed workload characteristics.

[data-warehouse-diagram:redshift-auto-distribution]

Redshift can revisit its decision as the table and workload evolve.

For example, a customer table may evolve as follows:

| Lifecycle                          | Table size (illustrative) | Possible effective distribution |
| ---------------------------------- | ------------------------- | ------------------------------- |
| Initial deployment                 | 20 MB                     | AUTO(ALL)                       |
| Growing dataset                    | 5 GB                      | AUTO(KEY)                       |
| Changed workload or unsuitable key | 100 GB                    | AUTO(EVEN)                      |

These are illustrative choices, not documented size thresholds or a mandatory sequence.

You can inspect the effective distribution style using:

```sql
SELECT
    "schema",
    "table",
    diststyle,
    size,
    skew_rows
FROM svv_table_info
ORDER BY size DESC;
```

Illustrative output:

| Table         | Distribution style     |
| ------------- | ---------------------- |
| `dim_country` | AUTO(ALL)              |
| `fact_sales`  | AUTO(KEY(customer_id)) |
| `fact_events` | AUTO(EVEN)             |

You can also inspect automatic changes and recommendations:

```sql
SELECT *
FROM svl_auto_worker_action;
```

```sql
SELECT *
FROM svv_alter_table_recommendations;
```

#### Advantages and limitations

AUTO reduces manual tuning effort and adapts to changing workloads. However, optimization may require sufficient workload history, and its choices should still be monitored for business-critical queries.

For a new warehouse, I would generally begin with AUTO and explicitly select distribution keys only where workload testing demonstrates a clear advantage.

## 3. How does Redshift determine which node slice stores a record?

The row placement mechanism depends on the table's distribution style.

### 3.1. Hash-based distribution for KEY

Suppose a cluster contains four compute nodes with two slices each, giving a total of eight slices.

```sql
CREATE TABLE transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id);
```

Conceptually, during ingestion, Redshift performs the following operations:

1. Extracts the distribution-key value from the record.
2. Calculates a hash of that value.
3. Maps the hash to a destination slice.
4. Routes the record to the appropriate compute node and slice.
5. Stores the record in columnar storage.

A simplified mathematical representation would be:

**Conceptual slice ID = hash(customer_id) modulo slice count.**

The slice count is represented by N in this conceptual model.

This formula illustrates the principle of hash-based distribution. It is not a guarantee of Redshift's proprietary internal hash-to-slice mapping implementation.

Suppose the following records are ingested:

| Transaction ID | Customer ID | Illustrative hash | Destination slice |
| -------------- | ----------- | ----------------- | ----------------- |
| 1001           | 101         | 329               | 1                 |
| 1002           | 102         | 546               | 2                 |
| 1003           | 103         | 719               | 7                 |
| 1004           | 101         | 329               | 1                 |
| 1005           | 104         | 812               | 4                 |
| 1006           | 102         | 546               | 2                 |

Notice that:

- Customer 101 always maps to slice 1 in this example.
- Customer 102 always maps to slice 2.
- Multiple transactions belonging to the same customer are colocated.
- Different customer IDs can also map to the same slice.

This behavior enables efficient distributed joins and aggregations.

### 3.2. Distribution during COPY operations

Suppose you load Parquet files from Amazon S3.

```sql
COPY transactions
FROM 's3://warehouse-data/transactions/'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftRole'
FORMAT AS PARQUET;
```

**KEY ingestion flow: S3 Parquet → parallel COPY reads and decoding → distribution-key routing → destination node and slice → columnar storage.**

The source file read by a particular node does not necessarily determine where its records are ultimately stored. Redshift routes loaded records according to the target table's distribution policy.

### 3.3. Distribution key versus sort key

These two concepts solve different problems.

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (transaction_date);
```

| Property          | DISTKEY                          | SORTKEY                         |
| ----------------- | -------------------------------- | ------------------------------- |
| Purpose           | Determine data placement         | Organize data within slices     |
| Optimizes         | Joins and distributed processing | Filtering and block elimination |
| Mechanism         | Hash-based routing               | Physical data ordering          |
| Number of columns | One                              | Multiple supported              |
| Example           | `customer_id`                    | `transaction_date`              |
| Reduces           | Network redistribution           | Data scanned                    |

In this example, records are distributed according to customer ID and organized within their slices according to transaction date.

A query filtering transactions for the previous month can benefit from the sort key, while a customer-level join can benefit from the distribution key.

For RA3 and other managed-storage architectures, slice placement should be understood as data ownership and processing assignment, not a guarantee that all corresponding data blocks permanently reside on a compute node's local SSD.

## 4. What happens when two large tables have the same distribution key?

When two large tables are distributed on compatible join-key columns and joined using equality on those columns, Redshift can perform a **colocated join**.

This is generally the preferred distribution arrangement for frequently joined large tables.

### 4.1. Example: Financial data warehouse

Consider the following two tables:

| Table               | Rows      | Size |
| ------------------- | --------- | ---- |
| `fact_transactions` | 2 billion | 2 TB |
| `fact_payments`     | 1 billion | 1 TB |

Both tables are frequently joined using `transaction_id`.

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT NOT NULL,
    customer_id BIGINT,
    transaction_date DATE,
    transaction_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (transaction_id)
SORTKEY (transaction_date);
```

```sql
CREATE TABLE fact_payments (
    payment_id BIGINT,
    transaction_id BIGINT NOT NULL,
    payment_date DATE,
    payment_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (transaction_id)
SORTKEY (payment_date);
```

Execute:

```sql
SELECT
    t.transaction_id,
    t.transaction_amount,
    SUM(p.payment_amount) AS total_paid
FROM fact_transactions t
JOIN fact_payments p
    ON t.transaction_id = p.transaction_id
GROUP BY
    t.transaction_id,
    t.transaction_amount;
```

### Colocated join

| Illustrative slice | Transaction IDs in both join inputs |
| --- | --- |
| 0 | 1001, 1005 |
| 1 | 1002, 1006 |
| 2 | 1003, 1007 |
| 3 | 1004, 1008 |

Each slice can join its corresponding transaction and payment records locally.

Matching transaction IDs are already colocated. No inter-node redistribution is required for this join.

### 4.2. Internal execution

Redshift can execute the query using the following process:

1. The optimizer identifies that both inputs are distributed on the join key.
2. Each slice scans its local portions of the two tables.
3. For a hash join, a hash table is constructed from the selected inner input.
4. Rows from the other input probe the hash table.
5. Matching records are joined locally.
6. Aggregations are calculated and results consolidated as required.

The distribution hash used to place rows and the execution-time hash table used to perform a hash join are separate concepts.

### 4.3. Execution plan

```sql
EXPLAIN
SELECT
    t.transaction_id,
    p.payment_amount
FROM fact_transactions t
JOIN fact_payments p
    ON t.transaction_id = p.transaction_id;
```

Illustrative execution plan:

```text
XN Hash Join DS_DIST_NONE
  Hash Cond:
    (t.transaction_id = p.transaction_id)

  -> XN Seq Scan on fact_transactions t

  -> XN Hash
       -> XN Seq Scan on fact_payments p
```

The important indicator is:

```text
DS_DIST_NONE
```

It means that the corresponding join operation does not require data redistribution. See the [Redshift query-plan movement indicators](https://docs.aws.amazon.com/redshift/latest/dg/c_data_redistribution.html).

### 4.4. How much network communication can be avoided?

Consider an illustrative workload in which two join inputs contain 2 TB and 1 TB of data after projection and filtering.

If both inputs must be repartitioned across eight equally sized compute nodes, the expected inter-node transfer under a simplified uniform distribution model would be:

**Illustrative transfer = (2 TB + 1 TB) × 7/8 = 2.625 TB.**

With colocated inputs, that particular redistribution can be avoided.

### Illustrative inter-node join redistribution

| Simplified inter-node movement | Estimated transfer |
| --- | --- |
| Repartition 3 TB of combined inputs across eight nodes | 2.625 TB |
| Already colocated inputs for this join | 0 TB of join-input redistribution |

Actual network bytes depend on filtering, compression, execution strategy and data distribution.

This does not mean the entire query has zero network communication. Subsequent aggregations, sorting, other joins and final result collection may still involve data movement.

### 4.5. Does using the same distribution key guarantee a local join?

No. The query must actually join on the appropriate distribution columns.

Suppose both tables are distributed on `customer_id`, but the query joins them using:

```sql
ON t.transaction_id = p.transaction_id
```

Redshift may still need to redistribute the data.

Colocation depends on the join predicate and input distribution, not merely on the two tables having columns with the same distribution-key name.

Conversely, columns with different names can be colocated if their values, data types and distribution semantics are compatible.

```sql
ON f.customer_key = d.customer_id
```

## 5. What happens when two large tables have different distribution keys?

When tables are not colocated on the columns used by a join, Redshift may need to move data during query execution.

This is conceptually similar to a shuffle operation in Apache Spark.

Consider:

```sql
CREATE TABLE fact_orders (
    order_id BIGINT,
    customer_id BIGINT,
    product_id BIGINT,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id);
```

```sql
CREATE TABLE fact_payments (
    payment_id BIGINT,
    order_id BIGINT,
    payment_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (order_id);
```

Execute:

```sql
SELECT
    o.order_id,
    o.amount,
    p.payment_amount
FROM fact_orders o
JOIN fact_payments p
    ON o.order_id = p.order_id;
```

The orders table is distributed on `customer_id`, whereas the payments table is distributed on `order_id`.

Matching order IDs are not guaranteed to reside on the same slice.

Redshift can select different execution strategies depending on the input sizes, cardinality estimates and existing distribution.

### 5.1. Redistribute one table

Because `fact_payments` is already distributed on the join key, Redshift can redistribute the relevant rows from `fact_orders` using `order_id`.

### Redistribute one join input

| Illustrative destination | Matched join records after orders redistribution |
| --- | --- |
| Slice 0 | Order 103 + payment 103 |
| Slice 1 | Order 101 + payment 101 |
| Slice 2 | Order 102 + payment 102 |

The orders input moves to the already aligned payment-key placement.

A possible plan indicator is:

```text
DS_DIST_INNER
```

or:

```text
DS_DIST_OUTER
```

depending on which relation the optimizer identifies as the inner or outer input.

This is generally preferable to redistributing both large inputs.

### 5.2. Redistribute both tables

Consider another scenario:

| Table            | Distribution key |
| ---------------- | ---------------- |
| `fact_orders`    | `customer_id`    |
| `fact_shipments` | `shipment_id`    |
| Join column      | `order_id`       |

```sql
SELECT *
FROM fact_orders o
JOIN fact_shipments s
    ON o.order_id = s.order_id;
```

Neither table is distributed on the actual join key.

Redshift may repartition both inputs on `order_id`.

The illustrative orders input is 2 TB and distributed by customer_id; shipments are 1 TB and distributed by shipment_id. Repartitioning both on order_id requires network transfer, buffering and synchronization.

[data-warehouse-diagram:redshift-join-redistribution]

The execution plan may contain:

```text
DS_DIST_BOTH
```

This can be an expensive operation because both inputs require redistribution.

### 5.3. Broadcast the smaller input

Suppose:

- Orders table: 2 TB.
- Filtered dimension or join input: 20 MB.

Instead of redistributing the orders table, Redshift may broadcast the 20 MB input to every compute node.

The execution plan may contain:

```text
DS_BCAST_INNER
```

Broadcasting a small filtered input is often more efficient than redistributing a large fact table.

For eight compute nodes, broadcasting a 20 MB distributed input requires approximately:

**Illustrative broadcast transfer = 20 MB × (8 − 1) = 140 MB.**

of inter-node transfer under a simplified model.

The important distinction is that the optimizer considers the estimated input after filtering and projection, not necessarily the original table size. See the [AWS distribution-key selection guidance](https://docs.aws.amazon.com/redshift/latest/dg/c_best-practices-best-dist-key.html).

### 5.4. Comparison of Redshift redistribution strategies

| Execution plan indicator | Meaning                                                                        | Typical performance   |
| ------------------------ | ------------------------------------------------------------------------------ | --------------------- |
| `DS_DIST_NONE`           | Neither input requires redistribution                                          | Excellent             |
| `DS_DIST_ALL_NONE`       | Replicated inner table is already available                                    | Excellent             |
| `DS_DIST_INNER`          | Inner input is redistributed                                                   | Workload-dependent    |
| `DS_DIST_OUTER`          | Outer input is redistributed                                                   | Workload-dependent    |
| `DS_BCAST_INNER`         | Inner input is broadcast                                                       | Good for small inputs |
| `DS_DIST_BOTH`           | Both inputs are redistributed                                                  | Potentially expensive |
| `DS_DIST_ALL_INNER`      | Inner input is concentrated on a single slice because the outer table uses ALL | Generally poor        |

These indicators describe data movement for individual join operations. They are not sufficient by themselves to establish the performance of an entire query.

### 5.5. Production implications of excessive redistribution

Excessive redistribution can cause:

- Network saturation.
- Increased execution latency.
- Increased CPU and memory consumption.
- Hash-table memory pressure.
- Intermediate data spilling to storage.
- Poor query concurrency.
- Increased p95 and p99 query latency.
- Longer ETL processing windows.

This is why increasing the number of compute nodes does not automatically solve a poorly designed distribution strategy.

## 6. What are the disadvantages of ALL distribution?

ALL distribution is effectively a persistent replication strategy that trades additional storage and maintenance work for reduced runtime redistribution.

### 6.1. Storage amplification

Suppose a dimension table occupies 10 GB before replication.

### Storage growth with ALL distribution

| Compute nodes | KEY / EVEN footprint | ALL footprint |
| --- | --- | --- |
| 1 | 10 GB | 10 GB |
| 4 | 10 GB | 40 GB |
| 8 | 10 GB | 80 GB |
| 16 | 10 GB | 160 GB |
| 24 | 10 GB | 240 GB |
| 32 | 10 GB | 320 GB |

Simplified data footprint, excluding other storage overheads.

At 32 compute nodes, a 10 GB table can require approximately 320 GB of replicated table storage.

If hundreds of dimension tables use ALL distribution unnecessarily, the cumulative storage overhead can become substantial.

### 6.2. Slower data loading

Consider:

```sql
COPY dim_product
FROM 's3://warehouse-data/products/'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftRole'
FORMAT AS PARQUET;
```

With KEY or EVEN distribution, rows are assigned to their respective destination slices.

With ALL distribution, Redshift must maintain the complete dimension on every compute node, increasing the work associated with the load.

### 6.3. Expensive updates and deletes

Consider a frequently changing customer dimension.

```text
UPDATE dim_customer
SET customer_status = 'INACTIVE'
WHERE customer_id = 10001;
```

Redshift needs to maintain consistency across the replicated copies.

For a high-frequency CDC workload involving millions of updates and deletes, this additional work may negatively affect ingestion throughput and maintenance performance.

ALL distribution is therefore more appropriate for stable reference data than rapidly changing operational entities.

### 6.4. Reduced join parallelism

A particularly problematic execution plan is:

```text
DS_DIST_ALL_INNER
```

This can occur when an ALL-distributed relation becomes the outer input of a join.

Rather than using all compute nodes effectively, the optimizer may concentrate the inner input on a single slice.

| Plan arrangement | Parallelism implication |
| --- | --- |
| Balanced local joins | Work is distributed across eligible slices |
| DS_DIST_ALL_INNER | The inner input can be concentrated on one slice because the outer input uses ALL |

AWS specifically warns that this arrangement can result in serial execution of the join rather than effective parallel execution.

Note that the optimizer determines the inner and outer join inputs. The written order of tables in SQL does not necessarily determine these roles.

### 6.5. ALL distribution versus runtime broadcast

| Characteristic                         | ALL distribution                     | Runtime broadcast                    |
| -------------------------------------- | ------------------------------------ | ------------------------------------ |
| Replication occurs                     | During table storage and maintenance | During query execution               |
| Persistent storage overhead            | Yes                                  | No persistent table replication      |
| Additional load overhead               | Yes                                  | No                                   |
| Repeated network transfer during joins | Often avoided                        | Yes                                  |
| Suitable for                           | Stable, frequently joined dimensions | Small or selectively filtered inputs |
| Decision made by                       | Physical table design or ATO         | Query optimizer                      |

A very small dimension containing 100 rows may be broadcast so cheaply that persistently replicating it provides little measurable benefit.

## 7. How does data skew affect distribution?

Data skew occurs when rows are unevenly distributed across slices, causing some processing units to perform substantially more work than others.

Suppose a table contains one billion records across eight slices.

[data-warehouse-diagram:redshift-hot-key-skew]

### 7.1. High cardinality does not guarantee even distribution

Consider an e-commerce platform with 10 million customers.

Normally, `customer_id` would be a reasonable distribution key. However, suppose guest transactions are stored using:

```text
customer_id = 0
```

If guest transactions account for 60% of all sales, every record containing that guest customer ID maps to the same destination slice.

Other slices may complete their work quickly while the overloaded slice continues processing.

### 7.2. NULL values

A distribution-key column with a high percentage of NULL values can also cause concentration because NULL-valued rows are not distributed using independent random values.

The same problem applies to default values such as:

```text
customer_id = -1
tenant_id = 0
account_id = 'UNKNOWN'
```

Replacing NULL values with one constant does not solve the distribution-skew problem.

### 7.3. Storage skew versus execution skew

| Storage skew                      | Execution skew                                   |
| --------------------------------- | ------------------------------------------------ |
| Unequal rows stored across slices | Unequal work performed during a query            |
| Caused by poor distribution keys  | Caused by filters, joins or aggregation patterns |
| Exists before query execution     | Depends on the specific workload                 |
| Monitor table-level distribution  | Monitor query-level execution statistics         |

A table can be evenly distributed at rest but still exhibit significant execution skew.

For example, consider distribution on `transaction_date`. A full year of data may be reasonably balanced, but a query filtering one specific date can concentrate its qualifying rows on a single slice.

### 7.4. How would you mitigate skew?

Prefer a more uniformly distributed join key, switch to EVEN or AUTO if no suitable key exists, isolate exceptionally large tenants, or pre-aggregate data before expensive joins.

For exceptionally difficult hot-key scenarios, a materialized salted key can sometimes help distribute the workload, but it introduces additional join logic, possible replication of matching dimension records and maintenance complexity. It should be considered only after simpler strategies have been evaluated.

## 8. How would you choose a distribution style for fact and dimension tables?

Consider a retail enterprise data warehouse with the following star schema.

[data-warehouse-diagram:redshift-star-distribution]

### 8.1. Distribution strategy for fact tables

Fact tables typically contain large volumes of transactional or event-level data.

| Table            | Size   | Candidate distribution |
| ---------------- | ------ | ---------------------- |
| `fact_sales`     | 5 TB   | KEY(customer_id)       |
| `fact_payments`  | 2 TB   | KEY(customer_id)       |
| `fact_inventory` | 800 GB | KEY(product_id)        |
| `fact_events`    | 10 TB  | EVEN or AUTO           |
| `fact_shipments` | 1 TB   | KEY(order_id)          |

The choice depends on dominant join patterns, key frequency and workload characteristics.

For example:

```sql
CREATE TABLE fact_sales (
    sale_id BIGINT NOT NULL,
    customer_id BIGINT,
    product_id BIGINT,
    store_id INT,
    sale_date DATE,
    quantity INT,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (sale_date);
```

This design makes sense when customer-level reporting, segmentation and customer-to-sales joins account for a substantial portion of the workload.

ALL distribution is generally inappropriate for large fact tables.

### 8.2. Distribution strategy for large dimension tables

Suppose the customer dimension contains 200 GB of data.

Replicating it across 16 nodes would produce approximately 3.2 TB of replicated data.

Instead:

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT NOT NULL,
    customer_name VARCHAR(200),
    customer_segment VARCHAR(50),
    country VARCHAR(100)
)
DISTSTYLE KEY
DISTKEY (customer_id);
```

This allows efficient joins with `fact_sales`, which uses the same distribution key.

### 8.3. Distribution strategy for smaller dimension tables

Suppose the product dimension occupies 500 MB, changes infrequently and participates in thousands of daily queries.

```sql
CREATE TABLE dim_product (
    product_id BIGINT,
    product_name VARCHAR(200),
    category VARCHAR(100),
    brand VARCHAR(100)
)
DISTSTYLE ALL;
```

Because `fact_sales` is already distributed on `customer_id`, it cannot simultaneously be distributed on `product_id`.

Replicating the product dimension is one potential solution.

AWS prescriptive guidance suggests considering ALL distribution for tables smaller than 1 GB, but this is a tuning guideline rather than a mandatory threshold. Actual benefits depend on query frequency, filtered input size, update frequency and cluster configuration.

### 8.4. Distribution strategy for reference tables

Reference tables typically include:

- Currency codes.
- Country codes.
- Calendar dates.
- Transaction statuses.
- Product categories.
- Business classifications.

These tables are generally good candidates for AUTO or ALL.

```sql
CREATE TABLE dim_currency (
    currency_code CHAR(3),
    currency_name VARCHAR(100)
)
DISTSTYLE AUTO;
```

For very small reference tables, AUTO is often sufficient.

### 8.5. Distribution strategy for staging tables

Staging tables are frequently truncated, reloaded and used for intermediate transformations.

A general-purpose staging table could use:

```sql
CREATE TEMP TABLE staging_sales (
    sale_id BIGINT,
    customer_id BIGINT,
    product_id BIGINT,
    amount DECIMAL(18,2)
)
DISTSTYLE EVEN;
```

However, if a staging table is specifically designed to merge into a large KEY-distributed target, matching the target distribution key can improve join efficiency.

```sql
CREATE TEMP TABLE staging_sales (
    sale_id BIGINT,
    customer_id BIGINT,
    product_id BIGINT,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id);
```

For example:

```sql
MERGE INTO fact_sales
USING staging_sales AS source
ON fact_sales.sale_id = source.sale_id
AND fact_sales.customer_id = source.customer_id

WHEN MATCHED THEN
    UPDATE SET
        product_id = source.product_id,
        amount = source.amount

WHEN NOT MATCHED THEN
    INSERT (
        sale_id,
        customer_id,
        product_id,
        amount
    )
    VALUES (
        source.sale_id,
        source.customer_id,
        source.product_id,
        source.amount
    );
```

Including the distribution key in the merge predicate can enable colocation when it is semantically correct to do so.

This example assumes the source has been deduplicated and the customer ID for an existing sale does not change. Otherwise, adding that predicate could cause incorrect matches or duplicate records.

## 9. How do you choose between multiple candidate distribution keys?

A fact table can have only one distribution key, but it may participate in dozens of different joins.

Consider the following workload:

| Join column   | Queries/day | Average dimension input | Key balance             |
| ------------- | ----------- | ----------------------- | ----------------------- |
| `customer_id` | 10,000      | 100 GB                  | Good                    |
| `product_id`  | 5,000       | 500 MB                  | Good                    |
| `store_id`    | 3,000       | 20 MB                   | Moderate                |
| `supplier_id` | 500         | 50 GB                   | Poor                    |
| `date_id`     | 15,000      | 1 MB                    | Poor for narrow filters |

The most frequently joined column is `date_id`, but it is not necessarily the best distribution key.

A more useful conceptual optimization objective is:

**Redistribution impact ≈ sum of (query-pattern frequency × estimated bytes redistributed).**

Where:

- Frequency: the number of executions of a query pattern.
- Redistribution bytes: the estimated data movement for that pattern.

This is a simplified engineering model, not Redshift's internal optimizer cost formula.

In the example:

| Join column | Illustrative daily input volume |
| ----------- | ------------------------------- |
| Customer    | 1,000 TB                        |
| Product     | 2.5 TB                          |
| Store       | 60 GB                           |
| Supplier    | 25 TB                           |
| Date        | 15 GB                           |

Customer joins have a much greater potential redistribution cost than date joins, despite occurring less frequently.

I would initially evaluate `customer_id` as the fact table's distribution key and replicate or broadcast smaller dimensions as appropriate.

### Distribution style decision tree

[data-warehouse-diagram:redshift-distribution-selection]

Use this as an initial design framework, followed by production-representative benchmarking.

## 10. How would you monitor and identify distribution problems in production?

### 10.1. Identify skewed tables

Use `SVV_TABLE_INFO`.

```sql
SELECT
    "schema",
    "table",
    diststyle,
    tbl_rows,
    size AS size_mb,
    skew_rows,
    unsorted,
    stats_off
FROM svv_table_info
ORDER BY skew_rows DESC;
```

Illustrative output:

| Table            | Distribution     | Rows | Skew |
| ---------------- | ---------------- | ---- | ---- |
| `fact_events`    | KEY(tenant_id)   | 2B   | 18.5 |
| `fact_sales`     | KEY(customer_id) | 1B   | 1.12 |
| `fact_payments`  | KEY(order_id)    | 500M | 1.08 |
| `staging_orders` | EVEN             | 20M  | 1.01 |

The `skew_rows` metric represents the ratio between the row count of the most populated slice and the least populated slice.

A value near 1 indicates balanced row distribution.

As an illustrative operational guideline:

| Skew ratio | Interpretation                  |
| ---------- | ------------------------------- |
| 1.0–1.2    | Well balanced                   |
| 1.2–2.0    | Monitor                         |
| 2.0–4.0    | Investigate                     |
| Above 4.0  | Potentially significant problem |
| Above 10.0 | Potentially severe skew         |

These are practical heuristics, not official Redshift performance thresholds. Interpret the metric in the context of table size, slice utilization and distribution style.

### 10.2. Identify hot distribution-key values

```sql
SELECT
    tenant_id,
    COUNT(*) AS row_count
FROM fact_events
GROUP BY tenant_id
ORDER BY row_count DESC
LIMIT 20;
```

Illustrative output:

| Tenant ID | Records     |
| --------- | ----------- |
| Tenant A  | 1.2 billion |
| Tenant B  | 200 million |
| Tenant C  | 100 million |
| Tenant D  | 80 million  |
| Tenant E  | 50 million  |

If the table is distributed by `tenant_id`, Tenant A will concentrate a disproportionate amount of data on one slice.

This is a common problem in multi-tenant data warehouse architectures.

### 10.3. Evaluate candidate distribution columns

```sql
SELECT
    COUNT(*) AS total_rows,
    APPROXIMATE COUNT(DISTINCT customer_id)
        AS distinct_customers,
    SUM(
        CASE
            WHEN customer_id IS NULL THEN 1
            ELSE 0
        END
    ) AS null_count
FROM fact_sales;
```

Additionally, calculate the largest individual key frequencies.

```sql
WITH key_frequency AS (
    SELECT
        customer_id,
        COUNT(*) AS row_count
    FROM fact_sales
    GROUP BY customer_id
)
SELECT
    MAX(row_count) AS largest_key_count,
    AVG(row_count) AS average_key_count,
    SUM(row_count) AS total_rows,
    100.0 * MAX(row_count) /
        NULLIF(SUM(row_count), 0) AS largest_key_pct
FROM key_frequency;
```

This helps identify hot keys before physically redistributing a multi-terabyte table.

For large datasets, run these profiling queries during controlled workload windows or use appropriately representative samples.

### 10.4. Identify redistribution from execution plans

```sql
EXPLAIN
SELECT
    c.customer_segment,
    SUM(s.amount)
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
GROUP BY c.customer_segment;
```

Look for:

```text
DS_DIST_BOTH
DS_BCAST_INNER
DS_DIST_INNER
DS_DIST_OUTER
DS_DIST_ALL_INNER
```

Prioritize operations that redistribute significant amounts of data or occur frequently.

### 10.5. Monitor actual query execution

Use `SYS_QUERY_DETAIL` to inspect execution steps and identify redistribution, broadcasting and processing skew.

```sql
SELECT
    query_id,
    stream_id,
    segment_id,
    step_id,
    step_name,
    duration,
    input_rows,
    output_rows,
    input_bytes,
    output_bytes,
    data_skewness,
    time_skewness
FROM sys_query_detail
WHERE query_id = 123456
  AND step_name IN (
      'distribute',
      'broadcast',
      'hashjoin'
  )
ORDER BY duration DESC;
```

This provides execution-level information, complementing the estimated information from `EXPLAIN`.

For production monitoring, track query duration, redistribution-related step volumes, data skew, time skew, spill activity, queue duration and ingestion performance.

## 11. How would you change the distribution style of an existing table?

Suppose a table currently uses EVEN distribution.

```sql
CREATE TABLE fact_sales (
    sale_id BIGINT,
    customer_id BIGINT,
    sale_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE EVEN;
```

After workload analysis, you determine that most expensive queries join on `customer_id`.

### 11.1. Alter distribution key

```sql
ALTER TABLE fact_sales
ALTER DISTKEY customer_id;
```

Change to EVEN:

```sql
ALTER TABLE fact_sales
ALTER DISTSTYLE EVEN;
```

Change to ALL:

```sql
ALTER TABLE dim_product
ALTER DISTSTYLE ALL;
```

Enable automatic distribution:

```sql
ALTER TABLE fact_sales
ALTER DISTSTYLE AUTO;
```

Redshift supports these operations subject to documented restrictions. For example, changing the distribution key is not supported for tables with interleaved sort keys using the standard `ALTER DISTKEY` operation.

### 11.2. Create a replacement table

For a large production table, you may prefer a controlled migration instead of altering the existing table directly.

```sql
CREATE TABLE fact_sales_new
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (sale_date)
AS
SELECT *
FROM fact_sales;
```

This creates a new physical copy using the desired distribution design.

### 11.3. Production migration strategy

1. **Analyze existing workload** — Identify expensive joins, skew and the candidate distribution key.
2. **Create replacement table** — Define distribution, sort keys, column types, encodings and other required properties.
3. **Perform historical backfill** — Copy a consistent version of the existing data.
4. **Synchronize incremental changes** — Replay CDC or use controlled dual writes to capture changes made during the migration.
5. **Validate and benchmark** — Compare row counts, financial totals, key uniqueness, query latency and redistribution.
6. **Perform controlled cutover** — Briefly quiesce writers where necessary, apply the final changes and switch consumers.
7. **Monitor and retain rollback capability** — Keep the original table until production validation is complete.

A simple rename-based cutover could look like this:

```sql
BEGIN;

ALTER TABLE fact_sales
RENAME TO fact_sales_old;

ALTER TABLE fact_sales_new
RENAME TO fact_sales;

COMMIT;
```

However, this is not automatically a safe, dependency-preserving migration for every warehouse.

Before executing the cutover, verify grants, ownership, dependent views, materialized views, constraints, identity columns, column defaults, row-level security, masking policies and downstream integrations. CTAS does not automatically preserve all of these properties.

Schema-bound dependencies may also continue referencing the original table object after a rename.

For high-volume tables, ensure sufficient storage and maintenance capacity for the temporary duplicate data.

## 12. Real-world system design example: Multi-tenant financial warehouse

Consider a financial platform with the following requirements:

| Requirement                 | Value       |
| --------------------------- | ----------- |
| Total warehouse size        | 20 TB       |
| Daily transactions          | 100 million |
| Financial tenants           | 5,000       |
| Largest tenant contribution | 45%         |
| Daily analytical queries    | 50,000      |
| Data freshness SLA          | 15 minutes  |

The largest table is:

```sql
CREATE TABLE fact_loan_transactions (
    transaction_id BIGINT NOT NULL,
    tenant_id BIGINT NOT NULL,
    loan_id BIGINT NOT NULL,
    customer_id BIGINT,
    transaction_date DATE,
    transaction_type VARCHAR(50),
    principal_amount DECIMAL(18,2),
    interest_amount DECIMAL(18,2)
);
```

### Option A: Distribution on tenant_id

```sql
DISTSTYLE KEY
DISTKEY (tenant_id)
```

Advantages include colocated tenant-level joins where other inputs share the tenant distribution key.

However, the largest tenant accounts for 45% of transactions.

This introduces severe storage and execution skew, since all records with that tenant ID map to a single slice.

### Option B: Distribution on transaction_id

```sql
DISTSTYLE KEY
DISTKEY (transaction_id)
```

This may provide excellent distribution balance, but loan-level joins can require redistribution.

### Option C: Distribution on loan_id

```sql
DISTSTYLE KEY
DISTKEY (loan_id)
SORTKEY (tenant_id, transaction_date)
```

If loan IDs are sufficiently balanced and loan-level joins dominate the workload, this could provide a better combination of:

- Balanced data distribution.
- Efficient joins with loan-related facts.
- Efficient loan-level aggregations.
- Block elimination for common tenant and date filters.

For a multi-tenant system where loan IDs are unique only within each tenant, I would consider a globally unique surrogate loan key as the distribution key. The join must still preserve tenant isolation and business-key correctness.

### Proposed architecture

Loan-centric distribution strategy designed to avoid hot-tenant concentration.

| Table                    | Distribution style | Reason                                  |
| ------------------------ | ------------------ | --------------------------------------- |
| `fact_loan_transactions` | KEY(loan_key)      | Balanced loan-level processing          |
| `fact_loan_payments`     | KEY(loan_key)      | Colocated transaction and payment joins |
| `dim_loan`               | KEY(loan_key)      | Avoid redistribution of large dimension |
| `dim_tenant`             | AUTO or ALL        | Small reference dimension               |
| `dim_currency`           | AUTO               | Very small reference dimension          |
| `dim_date`               | AUTO               | Small and stable                        |
| `staging_transactions`   | KEY(loan_key)      | Efficient target merge operations       |
| `raw_events`             | EVEN or AUTO       | Balanced ingestion                      |

Distribution by loan does not itself provide tenant security. Tenant access must be independently enforced using row-level security, authorization policies and correctly scoped join predicates.

## 13. How would you measure whether a distribution optimization was successful?

I would compare the existing and proposed distribution strategies using representative data, concurrent workloads and the same compute configuration.

For benchmarking, disable the result cache:

```sql
SET enable_result_cache_for_session TO OFF;
```

Maintain comparable statistics, sort order, cache conditions, query concurrency and data volumes.

Exclude initial compilation effects when comparing repeated executions.

Consider the following hypothetical benchmark results:

### Illustrative query performance improvement

| Illustrative query | Before | After | Reduction |
| --- | --- | --- | --- |
| Customer analytics | 180 seconds | 42 seconds | 76.7% |
| Payment reconciliation | 240 seconds | 55 seconds | 77.1% |
| Revenue reporting | 90 seconds | 30 seconds | 66.7% |
| Loan analytics | 320 seconds | 75 seconds | 76.6% |

| Metric                           | Before    | After    |
| -------------------------------- | --------- | -------- |
| Average query execution time     | 207.5 sec | 50.5 sec |
| Average execution time reduction | —         | 75.7%    |
| Table skew ratio                 | 12.5      | 1.2      |
| Daily redistribution             | 40 TB     | 6 TB     |
| Spill volume                     | 500 GB    | 80 GB    |
| Daily ingestion duration         | 40 min    | 45 min   |

These figures are illustrative, not measured benchmark results.

Notice that the query performance improves significantly, but ingestion becomes slightly slower.

This is a common physical-design trade-off. The final decision should consider the entire workload rather than optimizing only one query.

## 14. Common distribution design mistakes

| Mistake                                                                   | Consequence                                | Better approach                             |
| ------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------- |
| Using a low-cardinality distribution key                                  | Idle or overloaded slices                  | Choose a balanced key                       |
| Using tenant ID in a highly skewed multi-tenant system                    | Large tenant bottleneck                    | Evaluate loan, account or entity keys       |
| Using ALL for large fact tables                                           | Storage amplification and poor parallelism | KEY, EVEN or AUTO                           |
| Using ALL for rapidly changing dimensions                                 | Expensive CDC and maintenance              | KEY or AUTO                                 |
| Choosing a distribution key solely because it is a primary key            | Potentially expensive business joins       | Analyze actual workload                     |
| Choosing the most frequently joined column without considering input size | Suboptimal redistribution savings          | Weight joins by frequency and volume        |
| Assuming high cardinality guarantees balance                              | Hot-key skew                               | Profile value frequencies                   |
| Ignoring NULL-heavy columns                                               | Concentrated data placement                | Select a better distribution key            |
| Using a date as DISTKEY without evaluating filters                        | Reduced execution parallelism              | Consider date as SORTKEY instead            |
| Ignoring distribution in staging tables                                   | Expensive MERGE operations                 | Match target distribution where appropriate |
| Looking only at EXPLAIN costs                                             | Misleading optimization results            | Measure actual runtime and data movement    |
| Assuming DISTKEY provides tenant security                                 | Unauthorized data access risk              | Enforce security independently              |

## 15. Final comparison of distribution styles

| Feature                   | EVEN                        | KEY                             | ALL                            | AUTO                       |
| ------------------------- | --------------------------- | ------------------------------- | ------------------------------ | -------------------------- |
| Distribution mechanism    | Round-robin                 | Hash-based                      | Per-node replication           | Automatically selected     |
| Row balance               | Generally good              | Depends on key                  | Replicated                     | Depends on effective style |
| Join colocation           | Not guaranteed              | On compatible distribution keys | For suitable inner joins       | Automatically optimized    |
| Storage amplification     | No distribution replication | No distribution replication     | Yes                            | Depends on style           |
| Risk of key-induced skew  | Low                         | Potentially high                | Not applicable in the same way | Depends on style           |
| Large fact tables         | Suitable                    | Suitable                        | Generally unsuitable           | Suitable                   |
| Large dimensions          | Sometimes                   | Suitable                        | Generally unsuitable           | Suitable                   |
| Small dimensions          | Suitable                    | Sometimes                       | Suitable                       | Suitable                   |
| Frequently updated tables | Suitable                    | Suitable                        | Potentially inefficient        | Suitable                   |
| Manual tuning effort      | Low                         | High                            | Moderate                       | Low                        |
| Default Redshift behavior | No                          | No                              | No                             | Yes                        |

## 16. Interview-ready answer

Amazon Redshift distributes table rows across compute nodes and slices to achieve parallel processing and minimize data movement during query execution.

Redshift supports four distribution styles: EVEN, KEY, ALL and AUTO.

EVEN distribution places rows across slices in a round-robin manner, providing balanced storage but not guaranteeing colocation for joins.

KEY distribution hashes a specified column and routes records with matching key values to the corresponding slices. When two large tables are distributed and joined on compatible distribution keys, Redshift can execute colocated joins without redistributing the join inputs. This is identified by `DS_DIST_NONE` in the execution plan.

When tables are not colocated on the join key, Redshift may redistribute one input, redistribute both inputs, or broadcast the smaller input based on its cost estimates. These operations can increase network communication, memory consumption and query latency.

ALL distribution maintains a complete copy of a table on every compute node. It is useful for relatively small, frequently joined and infrequently updated dimension tables, but it increases storage, ingestion and maintenance overhead.

AUTO distribution allows Redshift to select and modify the effective distribution style through Automatic Table Optimization.

In production, I would evaluate high-cardinality, uniformly distributed keys for large fact tables based on the most expensive and frequently executed joins. I would use AUTO or ALL for appropriate small dimensions and EVEN for tables without suitable distribution keys. Finally, I would validate the design using `SVV_TABLE_INFO`, `EXPLAIN`, `SYS_QUERY_DETAIL` and representative workload benchmarks.

**The fundamental principle is to balance two competing objectives: maximize parallel processing by distributing data evenly, and minimize network communication by colocating frequently joined records.**
