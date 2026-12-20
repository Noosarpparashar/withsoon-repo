# How do Redshift, Snowflake, and BigQuery handle query optimization?

Amazon Redshift, Snowflake, and BigQuery are distributed analytical data warehouses that use columnar storage, parallel processing, cost-based optimization, data pruning, and distributed execution to process large datasets.

However, their approaches to query optimization differ significantly.

- **Amazon Redshift:** Emphasizes physical data distribution, sort keys, statistics, data locality, and workload management.
- **Snowflake:** Emphasizes automatic optimization, micro-partition pruning, independent compute warehouses, caching, and managed storage optimization.
- **Google BigQuery:** Emphasizes serverless distributed execution, dynamic query planning, shuffle optimization, partition pruning, and slot allocation.

The fundamental difference is how much responsibility the platform assumes for optimization versus how much control it gives to the data engineer.

[data-warehouse-diagram:dw-optimize-overview]

## 1. High-level query optimization comparison

| Feature                       | Redshift                                 | Snowflake                              | BigQuery                                               |
| ----------------------------- | ---------------------------------------- | -------------------------------------- | ------------------------------------------------------ |
| Query optimizer               | Cost-based                               | Cost-based                             | Cost-based and dynamically adaptive execution          |
| Execution architecture        | MPP nodes and slices                     | MPP virtual warehouses                 | Distributed stages and slots                           |
| Physical distribution control | DISTKEY, DISTSTYLE                       | Automatically managed                  | Automatically managed                                  |
| Storage optimization          | Sort keys and compression                | Micro-partitions and clustering        | Partitioning and clustering                            |
| Statistics management         | Automatic and manual ANALYZE             | Automatically managed                  | Automatically managed                                  |
| Join optimization             | Colocation, redistribution, broadcast    | Automatic distributed join planning    | Broadcast and shuffle joins                            |
| Skew management               | Distribution design and SQL optimization | Managed execution and SQL optimization | Adaptive repartitioning and SQL optimization           |
| Result caching                | Supported                                | Supported                              | Supported                                              |
| Materialized views            | Supports eligible multi-table queries    | Primarily single-table definitions     | Supports eligible single-table and multi-table queries |
| Automatic MV query rewriting  | Yes                                      | Yes                                    | Yes, subject to eligibility                            |
| Execution diagnostics         | EXPLAIN, SYS monitoring views            | Query Profile, Query Insights          | Execution Graph, Performance Insights                  |
| Compute optimization          | Nodes, RPUs, WLM                         | Warehouse sizing and isolation         | Slots and reservations                                 |
| Manual tuning requirements    | Relatively high                          | Relatively low                         | Relatively low                                         |

All three benefit from good SQL and data modeling. Automatic optimization does not eliminate the need to understand distributed computation.

## 2. How do their query optimizers differ?

### 2.1 Amazon Redshift query optimizer

Redshift uses a cost-based optimizer that considers table statistics, data distribution, sort order, estimated cardinality, and the cost of moving data across compute nodes.

[data-warehouse-diagram:dw-optimize-rsplan]

The CREATE TABLE and materialized-view examples are independent platform variants, not one cross-platform bootstrap script. Create the named schemas, dimensions and warehouses in the selected platform before using their queries. For the simplified sales examples, `amount` is assumed to be a validated additive sales metric in one currency and reporting scope; the alias `revenue` does not itself establish an accounting definition. Stable fact IDs are non-null, and current dimensions must have one valid row per business key. Temporal/SCD relationships require an explicit as-of join.

When a SQL query is submitted:

1. The leader node parses and validates the query.
2. The optimizer evaluates possible execution strategies.
3. It estimates cardinalities and operation costs.
4. It determines join ordering and join algorithms.
5. It determines whether data redistribution is necessary.
6. The execution engine generates or reuses compiled code.
7. Compute nodes execute distributed query segments.
8. Results are consolidated and returned to the client.

Redshift's optimizer is sensitive to physical design because locality affects network traffic; AUTO table optimization can manage distribution/sort choices when enabled. The leader/compute description is the provisioned architecture; Serverless abstracts those physical roles. [Redshift query processing](https://docs.aws.amazon.com/redshift/latest/dg/c-query-processing.html).

#### Factors influencing the Redshift optimizer

| Factor               | Optimization impact                                  |
| -------------------- | ---------------------------------------------------- |
| Distribution key     | Determines potential join colocation                 |
| Distribution style   | Determines placement or replication of data          |
| Sort key             | Enables block pruning and can facilitate merge joins |
| Table statistics     | Helps estimate row counts and selectivity            |
| Table size           | Influences broadcast versus redistribution           |
| Available memory     | Influences execution and disk spilling               |
| Compression encoding | Reduces storage and I/O requirements                 |

#### Example

Consider a fact table containing billions of sales records.

```sql
CREATE TABLE fact_sales (
    sale_id BIGINT NOT NULL,
    customer_id BIGINT,
    product_id BIGINT,
    sale_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
COMPOUND SORTKEY(sale_date);
```

The customer dimension is distributed using the same key.

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT NOT NULL,
    region VARCHAR(100),
    country VARCHAR(100),
    updated_at TIMESTAMP,
    version_id BIGINT NOT NULL
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

Execute the following query:

```sql
SELECT
    c.region,
    SUM(s.amount) AS revenue
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
WHERE s.sale_date >= '2026-01-01'
  AND s.sale_date < '2026-02-01'
GROUP BY c.region;
```

Because both tables are distributed by `customer_id`, matching records can be located on corresponding slices.

The optimizer can potentially execute the join without redistributing either table.

This reduces:

- Network communication.
- Intermediate data movement.
- Join execution time.
- Overall resource consumption.

However, if `customer_id` is heavily skewed, the same distribution strategy may create uneven workloads.

Physical optimization therefore involves balancing **data locality against parallelism**.

### 2.2 Snowflake query optimizer

Snowflake also uses a cost-based optimizer, but it abstracts most physical data placement decisions from the user.

Snowflake automatically selects relevant micro-partitions and distributes execution across warehouse workers.

When a query is submitted:

1. The cloud services layer parses and validates the SQL.
2. The optimizer accesses metadata and statistics.
3. Irrelevant micro-partitions are eliminated where possible.
4. Join ordering and execution strategies are selected.
5. The virtual warehouse processes the required data in parallel.
6. Workers exchange intermediate results when necessary.
7. The result is returned and may be cached.

Unlike Redshift, Snowflake does not expose user-defined distribution keys for standard analytical tables.

[data-warehouse-diagram:dw-optimize-sfplan]

#### Factors influencing the Snowflake optimizer

- Micro-partition metadata and overlap.
- Predicate selectivity.
- Clustering quality.
- Estimated join cardinality.
- Warehouse resources.
- Availability of materialized views.
- Search Optimization Service access paths.
- Opportunities to push filters into earlier execution stages.

#### Example

```sql
CREATE TABLE fact_sales (
    sale_id NUMBER NOT NULL,
    customer_id NUMBER,
    product_id NUMBER,
    sale_date DATE,
    amount NUMBER(18,2)
)
CLUSTER BY (sale_date);
```

Execute:

```sql
SELECT
    customer_id,
    SUM(amount) AS revenue
FROM fact_sales
WHERE sale_date >= '2026-01-01'
  AND sale_date < '2026-02-01'
GROUP BY customer_id;
```

Snowflake uses metadata associated with micro-partitions to identify which portions of the table might contain January records.

It avoids scanning unrelated micro-partitions.

Clustering can improve this process by reducing overlap between micro-partitions. Snowflake also offers Search Optimization and Query Acceleration for suitable workloads.

**Important:** A clustering key is not equivalent to a Redshift distribution key. Clustering both tables by `customer_id` does not guarantee that matching records will be processed by the same Snowflake worker.

### 2.3 BigQuery query optimizer

BigQuery uses a distributed execution engine derived from Google's Dremel architecture, with a shuffle layer for exchanging intermediate results.

Its distinguishing characteristic is that the execution plan can adapt while a query is running.

BigQuery executes a graph of stages connected through distributed shuffle.

When a query is submitted:

1. BigQuery validates and optimizes the SQL.
2. It generates an execution graph consisting of stages.
3. Available slots execute parallel work units.
4. Intermediate results are exchanged using distributed shuffle.
5. The engine can introduce repartitioning stages during execution.
6. Downstream stages perform joins and aggregations.
7. Final results are returned or stored in a destination table.

BigQuery can dynamically adapt execution in response to intermediate data volume and uneven key distributions.

#### Example

```sql
CREATE TABLE `analytics.fact_sales` (
    sale_id INT64 NOT NULL,
    customer_id INT64,
    product_id INT64,
    sale_date DATE,
    amount NUMERIC
)
PARTITION BY sale_date
CLUSTER BY customer_id;
```

Execute:

```sql
SELECT
    customer_id,
    SUM(amount) AS revenue
FROM `analytics.fact_sales`
WHERE sale_date >= '2026-01-01'
  AND sale_date < '2026-02-01'
GROUP BY customer_id;
```

BigQuery can apply:

- Partition pruning to eliminate unrelated dates.
- Column pruning to read only required columns.
- Clustering-based block pruning where applicable.
- Partial aggregation before data exchange.
- Distributed shuffle for final aggregation.
- Dynamic execution optimizations.

The data engineer does not explicitly control which worker stores or processes a particular customer's records.

[data-warehouse-diagram:dw-optimize-bqplan]

### 2.4 Fundamental optimizer differences

| Optimization responsibility | Redshift                                       | Snowflake                    | BigQuery                                     |
| --------------------------- | ---------------------------------------------- | ---------------------------- | -------------------------------------------- |
| Data distribution           | Engineer or ATO                                | Platform                     | Platform                                     |
| Statistics collection       | Automatic or manual                            | Platform                     | Platform                                     |
| Data pruning                | Sort keys and zone maps                        | Micro-partition metadata     | Partition and block metadata                 |
| Join colocation             | Explicit physical design possible              | Internally managed           | Internally managed                           |
| Resource allocation         | Nodes, WLM, RPUs                               | Warehouse resources          | Dynamic slot scheduling                      |
| Runtime repartitioning      | Redistribution according to execution strategy | Internally managed exchanges | Explicitly documented dynamic repartitioning |

Redshift provides the greatest direct control over persistent physical data distribution. Snowflake simplifies storage and compute management, while BigQuery exposes a particularly dynamic distributed execution model.

## 3. How do they execute distributed joins?

Distributed joins are among the most expensive operations in a data warehouse because matching records may reside on different workers.

Consider the following tables:

| Table          | Size  | Number of records |
| -------------- | ----- | ----------------- |
| `fact_sales`   | 2 TB  | 10 billion        |
| `dim_customer` | 50 GB | 100 million       |
| `dim_product`  | 20 MB | 100,000           |

```sql
SELECT
    c.region,
    p.category,
    SUM(s.amount) AS revenue
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
JOIN dim_product p
    ON s.product_id = p.product_id
GROUP BY c.region, p.category;
```

Each platform must determine how to bring matching records together while minimizing network traffic, memory consumption, and execution time.

### 3.1 Three fundamental distributed join strategies

[data-warehouse-diagram:dw-optimize-joins]

**A. Colocated join**

Matching records are already available on the same worker.

**B. Broadcast join**

The smaller input is copied to workers processing the larger input.

**C. Shuffle hash join**

Both inputs can be repartitioned so that matching keys arrive at the same worker.

| Join strategy  | Network cost                           | Best use case                             |
| -------------- | -------------------------------------- | ----------------------------------------- |
| Colocated join | Very low                               | Large tables with compatible distribution |
| Broadcast join | Low when the replicated input is small | Large fact and small dimension            |
| Shuffle join   | Potentially high                       | Two large, non-colocated inputs           |

### 3.2 Distributed joins in Redshift

Redshift supports three principal join algorithms.

| Algorithm        | Typical usage                                |
| ---------------- | -------------------------------------------- |
| Hash join        | Large equijoins                              |
| Merge join       | Compatible sorted and distributed inputs     |
| Nested loop join | Cartesian products and some inequality joins |

#### Colocated join

Suppose `fact_sales` and `dim_customer` both have `customer_id` as their distribution key.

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

An illustrative execution plan:

```text
XN HashAggregate
  -> XN Hash Join DS_DIST_NONE
       Hash Cond: s.customer_id = c.customer_id
       -> XN Seq Scan fact_sales
       -> XN Hash
            -> XN Seq Scan dim_customer
```

`DS_DIST_NONE` indicates that no redistribution is necessary for this join.

If both tables are appropriately sorted on the join key and meet other optimizer conditions, Redshift may choose a merge join instead.

#### Replicated dimension join

The 20 MB product table can potentially use `DISTSTYLE ALL`.

```sql
CREATE TABLE dim_product (
    product_id BIGINT,
    category VARCHAR(100)
)
DISTSTYLE ALL;
```

A copy of the table is maintained on each compute node, avoiding the need to broadcast the dimension during each eligible join.

The corresponding execution plan may contain:

```text
DS_DIST_ALL_NONE
```

The disadvantage is additional storage and maintenance overhead for replicated tables.

#### Understanding Redshift distribution indicators

| Indicator           | Meaning                           | Assessment            |
| ------------------- | --------------------------------- | --------------------- |
| `DS_DIST_NONE`      | No redistribution                 | Usually excellent     |
| `DS_DIST_ALL_NONE`  | Inner input is already replicated | Usually excellent     |
| `DS_BCAST_INNER`    | Broadcast inner input             | Good for small inputs |
| `DS_DIST_INNER`     | Redistribute inner input          | Depends on input size |
| `DS_DIST_OUTER`     | Redistribute outer input          | Depends on input size |
| `DS_DIST_BOTH`      | Redistribute both inputs          | Potentially expensive |
| `DS_DIST_ALL_INNER` | Move inner input to one slice     | Often problematic     |

These indicators describe data movement rather than the join algorithm itself.

For example, a hash join can be colocated, broadcast-based, or redistribution-based.

#### Production trade-off

A fact table generally has one distribution key, but a star schema contains multiple join keys:

```text
customer_id
product_id
store_id
transaction_id
```

You cannot optimize permanent colocation for every relationship simultaneously.

I would choose the distribution key based on the largest and most frequently executed joins, filtered data volumes, key cardinality, and skew. I would also evaluate `DISTSTYLE AUTO` before committing to manual distribution.

### 3.3 Distributed joins in Snowflake

Snowflake automatically determines distributed join strategies.

Conceptually, it can use hash-based processing, broadcast-like distribution of small inputs, and repartitioning of larger inputs. However, it does not expose Redshift-style distribution labels or allow engineers to assign permanent node-level distribution keys for standard tables.

For the example query:

```text
fact_sales      = 2 TB
dim_customer    = 50 GB
dim_product     = 20 MB
```

A possible strategy is to filter inputs, distribute the relatively small product dimension efficiently, and exchange intermediate data for the larger customer join.

The exact strategy depends on estimated cardinalities, filter selectivity, runtime resources, and available optimization paths.

#### Improve join performance by filtering earlier

```sql
WITH selected_customers AS (
    SELECT customer_id, region
    FROM dim_customer
    WHERE country = 'India'
)
SELECT
    c.region,
    SUM(s.amount)
FROM fact_sales s
JOIN selected_customers c
    ON s.customer_id = c.customer_id
WHERE s.sale_date >= '2026-01-01'
  AND s.sale_date < '2026-02-01'
GROUP BY c.region;
```

Suppose filtering reduces the customer dimension from 50 GB to 200 MB.

The reduced input may allow the optimizer to select a more efficient execution strategy.

The optimizer can often perform equivalent predicate pushdown without explicitly using a CTE. The important objective is reducing the amount of data reaching the join, not merely changing SQL syntax.

#### Snowflake Search Optimization Service

For highly selective joins, Snowflake provides search optimization.

```sql
ALTER TABLE fact_sales
ADD SEARCH OPTIMIZATION
ON EQUALITY(customer_id);
```

This can help eligible equality-lookup joins with a relatively small distinct build-side key set; it is not a persistent distribution-key or colocation feature. Confirm edition, access-path eligibility and maintenance/storage cost for the actual query. [Search optimization for joins](https://docs.snowflake.com/en/user-guide/search-optimization/join-queries).

It is not a general solution for joining two entire multi-terabyte tables. Search optimization also introduces maintenance and storage costs.

#### Directed joins

Snowflake additionally supports directed joins, which can enforce a particular scan order.

```sql
SELECT *
FROM dim_customer c
INNER DIRECTED JOIN fact_sales s
    ON c.customer_id = s.customer_id;
```

Directed joins reached general availability in October 2025. They constrain scan order, not a particular network exchange or join algorithm. Use a measured regression and current profile evidence before imposing one. [Snowflake SQL improvements](https://docs.snowflake.com/en/release-notes/sql-improvements-2025).

I would only use them after execution profiling demonstrates that the optimizer's normal choice is consistently suboptimal.

#### Monitoring Snowflake joins

In Query Profile, examine join input and output rows, processing time, network communication, and memory spilling.

A join receiving 10 million rows and producing 2 billion rows warrants immediate investigation.

It may indicate an unintended many-to-many relationship, missing join predicate, duplicate dimension keys, or legitimately large output cardinality.

### 3.4 Distributed joins in BigQuery

BigQuery commonly uses two distributed join strategies for equijoins.

**Broadcast join:** A relatively small input is distributed to workers processing the larger input.

**Shuffle hash join:** Both large inputs are repartitioned using their join keys, allowing matching records to be processed together.

For example:

```sql
SELECT
    c.region,
    SUM(s.amount)
FROM `analytics.fact_sales` s
JOIN `analytics.dim_customer` c
    ON s.customer_id = c.customer_id
GROUP BY c.region;
```

For two large inputs, the execution may conceptually resemble:

[data-warehouse-diagram:dw-optimize-bqjoin]

BigQuery can dynamically modify data exchange and partitioning during execution.

#### Reduce data before joining

Suppose the sales table contains 10 billion records, but only 100 million distinct customers.

Instead of joining every transaction individually, pre-aggregate the sales records by customer.

```sql
WITH customer_sales AS (
    SELECT
        customer_id,
        SUM(amount) AS revenue
    FROM `analytics.fact_sales`
    WHERE sale_date >= '2026-01-01'
      AND sale_date < '2026-02-01'
    GROUP BY customer_id
)
SELECT
    c.region,
    SUM(s.revenue) AS revenue
FROM customer_sales s
JOIN `analytics.dim_customer` c
    ON s.customer_id = c.customer_id
GROUP BY c.region;
```

The join can process at most the relevant distinct-customer groups rather than every transaction; a global one-hundred-million-customer count is not the exact count for the selected January range. The pre-aggregation is valid for this additive metric and the specified current-dimension join contract; validate equivalent filters, key uniqueness and currency scope.

This can reduce shuffle volume substantially, provided the aggregation is semantically equivalent and the grouping meaningfully reduces cardinality.

#### BigQuery nested structures

BigQuery also supports nested and repeated fields, which can eliminate some joins entirely.

Instead of maintaining separate `orders` and `order_items` tables, consider:

```sql
CREATE TABLE `analytics.orders` (
    order_id INT64,
    customer_id INT64,
    items ARRAY<STRUCT<
        product_id INT64,
        quantity INT64,
        price NUMERIC
    >>
);
```

Query:

```sql
SELECT
    order_id,
    SUM(item.quantity * item.price) AS total
FROM `analytics.orders`,
UNNEST(items) AS item
GROUP BY order_id;
```

Nesting can reduce distributed communication for hierarchical data. This cross-UNNEST query returns orders that have items and omits empty arrays. If the report must retain empty orders, use the appropriate LEFT JOIN UNNEST and an approved empty-order zero policy; a null or missing item price is a separate validation issue, not automatically a zero amount.

However, nesting is less suitable when the child entities are independently queried, frequently updated, or associated with multiple parents.

### 3.5 Distributed join comparison

| Capability                     | Redshift                      | Snowflake                | BigQuery                           |
| ------------------------------ | ----------------------------- | ------------------------ | ---------------------------------- |
| Explicit distribution key      | Yes                           | No                       | No                                 |
| Explicit dimension replication | `DISTSTYLE ALL`               | No                       | No                                 |
| Runtime broadcast strategy     | Yes                           | Internally managed       | Yes                                |
| Distributed hash join          | Yes                           | Yes                      | Yes                                |
| Merge join                     | Documented and exposed        | Internally determined    | Internally determined              |
| Dynamic shuffle repartitioning | Engine-managed redistribution | Engine-managed           | Documented adaptive repartitioning |
| Join order control             | Primarily optimizer-driven    | Directed joins available | Primarily optimizer-driven         |
| Primary join diagnostics       | Distribution labels           | Operator statistics      | Stage and shuffle statistics       |

## 4. How do they handle data skew?

Data skew occurs when data or computational work is unevenly distributed across workers.

Suppose a table contains one billion transactions, but one customer accounts for 40% of all records.

[data-warehouse-diagram:dw-optimize-skew]

Balanced illustrative placement is **eight workers × 125 million rows = one billion**. The skewed example places **400 million** on one worker and **86, 85, 86, 86, 85, 86, 86 million** across the other seven, also totaling one billion. The hot worker has **4.6667 times** the mean cold-worker rows and **3.2 times** the balanced share. These are assumed row allocations, not measured task runtimes or guaranteed hash assignments.

Even if seven workers finish quickly, the query may remain blocked until the overloaded worker completes its assigned work.

### 4.1 Different types of data skew

| Skew type           | Description                                       |
| ------------------- | ------------------------------------------------- |
| Storage skew        | Unequal amount of persistently distributed data   |
| Join skew           | Unequal workload during join processing           |
| Aggregation skew    | One grouping key contains excessive records       |
| Filter-induced skew | A predicate leaves uneven workloads               |
| Execution skew      | Some workers take considerably longer than others |

These types must be distinguished because they require different solutions.

### 4.2 Data skew in Redshift

Redshift is particularly sensitive to storage distribution skew when using `DISTSTYLE KEY`.

Consider:

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    country VARCHAR(100),
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(country);
```

Suppose the country distribution is:

[data-warehouse-diagram:dw-optimize-country]

Country is a low-cardinality key and can be very uneven. The pasted chart supplies no per-country counts, so no percentages are inferred. Measure the real filtered distribution before selecting a key.

Because identical distribution key values are hashed to the same slice, a significant percentage of records can accumulate on one slice.

This is a poor distribution-key choice.

#### Detect table-level skew

```sql
SELECT
    "schema",
    "table",
    diststyle,
    skew_rows,
    unsorted,
    stats_off,
    size
FROM svv_table_info
ORDER BY skew_rows DESC;
```

| Metric      | Purpose                             |
| ----------- | ----------------------------------- |
| `skew_rows` | Measures row distribution imbalance |
| `unsorted`  | Percentage of unsorted data         |
| `stats_off` | Degree of statistics staleness      |
| `size`      | Table size in MB                    |
| `diststyle` | Current distribution strategy       |

A `skew_rows` value near one indicates relative row balance under the view's definition; inspect empty/unpopulated cases and distinguish it from runtime step skew percentages. Qualify schema names so identically named tables in other schemas are not mistaken for the intended target.

#### Detect runtime skew

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    step_name,
    data_skewness,
    time_skewness,
    input_rows,
    output_rows,
    duration
FROM sys_query_detail
WHERE query_id = 123456
  AND metrics_level = 'Step'
ORDER BY duration DESC;
```

This helps distinguish a poorly distributed table from a particular query operation that generates uneven work.

The revised step query includes child/stream/segment/step identities and filters `metrics_level = 'Step'` so summary and detailed levels are not mixed. Duration is in microseconds; data/time skewness are percentage indicators rather than the `skew_rows` table ratio. Do not add overlapping parallel step durations into query wall time. [SYS_QUERY_DETAIL](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html).

#### Solutions

**Option A: Choose a better distribution key**

```sql
ALTER TABLE fact_transactions
ALTER DISTKEY transaction_id;
```

A high-cardinality transaction ID generally distributes more evenly than country, although it may sacrifice colocation with frequently joined dimensions.

**Option B: Use EVEN distribution**

```sql
ALTER TABLE fact_transactions
ALTER DISTSTYLE EVEN;
```

This improves storage balance but can introduce additional redistribution during joins.

**Option C: Use automatic table optimization**

```sql
ALTER TABLE fact_transactions
ALTER DISTSTYLE AUTO;
```

**Option D: Redesign skewed joins**

Separate unusually large keys, pre-aggregate data, or use selective salting where necessary.

The key production consideration is that balanced storage does not guarantee balanced runtime joins.

### 4.3 Data skew in Snowflake

Snowflake manages physical storage distribution automatically, so engineers do not encounter user-defined distribution-key skew in the same way as Redshift.

However, Snowflake can still experience substantial computational skew.

Common causes include hot join keys, many-to-many relationships, uneven aggregation groups, NULL handling, highly selective filters, and inaccurate cardinality estimates.

For example:

```sql
SELECT *
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id;
```

If one customer has hundreds of millions of transactions, the associated distributed join work may become disproportionately expensive.

Optima can improve applicable planning and cardinality-estimation cases involving skewed/correlated data, but it does not remove the need to investigate bad join grain or hot keys. Availability and behavior are feature/account dependent. [Snowflake Optima](https://docs.snowflake.com/en/user-guide/snowflake-optima).

#### Detect skew and related symptoms

Use:

[data-warehouse-diagram:dw-optimize-sfprofile]

Investigate expensive join operators, disproportionate output cardinality, network traffic, and bytes spilled to local or remote storage.

Programmatic inspection:

```sql
SELECT
    operator_id,
    operator_type,
    operator_statistics,
    execution_time_breakdown
FROM TABLE(
    GET_QUERY_OPERATOR_STATS('<query_id>')
)
WHERE operator_type = 'Join';
```

#### Solutions

| Problem                           | Possible solution                            |
| --------------------------------- | -------------------------------------------- |
| Duplicate dimension keys          | Deduplicate dimension records                |
| Heavy join key                    | Process hot keys separately                  |
| Large intermediate result         | Filter or aggregate earlier                  |
| Poor micro-partition pruning      | Improve clustering where justified           |
| Memory spilling                   | Reduce intermediate data or resize warehouse |
| Repeated expensive transformation | Materialize intermediate results             |

Increasing the warehouse size can provide additional memory and processing resources. However, it does not necessarily solve fundamentally skewed workloads.

Clustering can improve scan efficiency, but it is not a direct substitute for join-skew mitigation.

[data-warehouse-diagram:dw-optimize-sfskew]

### 4.4 Data skew in BigQuery

BigQuery automatically manages distributed work through slots and its shuffle infrastructure.

During execution, it can identify uneven shuffle partitions and redistribute work.

[data-warehouse-diagram:dw-optimize-adaptive]

Adaptive repartitioning can redistribute uneven intermediate work. Ordinary hashing still sends the same key together; a single dominant key may need specialized skew handling, targeted salting, pre-aggregation or a different query model.

BigQuery's dynamic execution provides an architectural advantage when intermediate data distribution differs significantly from initial estimates.

Severe skew can remain even with dynamic execution. Inspect partition-skew and slot-contention insights separately and verify actual stage cardinality before adding capacity. [BigQuery query troubleshooting](https://docs.cloud.google.com/bigquery/docs/troubleshoot-queries).

#### Detect data skew

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM `analytics.fact_sales`
GROUP BY customer_id
ORDER BY record_count DESC
LIMIT 20;
```

For very large datasets, approximate heavy-hitter detection can be more practical.

```sql
SELECT
    APPROX_TOP_COUNT(customer_id, 20)
FROM `analytics.fact_sales`;
```

#### Analyze BigQuery execution statistics

Inspect the Execution Graph for:

| Metric                          | Interpretation                            |
| ------------------------------- | ----------------------------------------- |
| Maximum vs average compute time | Potential worker imbalance                |
| Shuffle output bytes            | Intermediate data exchange volume         |
| Shuffle bytes spilled           | Shuffle resource pressure                 |
| Records read and written        | Stage cardinality                         |
| Partition skew insight          | Uneven join partition workload            |
| Slot contention                 | Insufficient available execution capacity |

Adding slots may help resource contention, but it is not guaranteed to fix hot-key skew or exploding joins.

### 4.5 Common skew-handling technique: salting

Salting is applicable conceptually to all three platforms, although implementation syntax varies.

Suppose:

```text
customer_id = 999

Number of transactions = 400 million
```

Instead of assigning every transaction to the same logical join partition, introduce a salt value from 0 to 7.

[data-warehouse-diagram:dw-optimize-salt]

For the selected eight-salt scenario, **400 million hot-key facts / eight = fifty million expected facts per logical salt**, assuming uniform hashing and sufficient parallelism. Four or sixteen salts would imply one hundred or twenty-five million on average. Logical salts are not guaranteed physical workers or a measured speedup.

#### Example implementation in BigQuery

Salt the large fact-side input.

```sql
WITH salted_sales AS (
    SELECT
        customer_id,
        amount,
        CASE
            WHEN customer_id = 999
            THEN MOD(
                MOD(
                    FARM_FINGERPRINT(CAST(sale_id AS STRING)),
                    8
                ) + 8,
                8
            )
            ELSE 0
        END AS salt
    FROM `analytics.fact_sales`
),

salted_customers AS (
    SELECT
        c.*,
        salt
    FROM `analytics.dim_customer` c
    CROSS JOIN UNNEST(
        IF(
            customer_id = 999,
            GENERATE_ARRAY(0, 7),
            [0]
        )
    ) AS salt
)

SELECT
    c.region,
    SUM(s.amount) AS revenue
FROM salted_sales s
JOIN salted_customers c
    ON s.customer_id = c.customer_id
   AND s.salt = c.salt
GROUP BY c.region;
```

The dimension record for customer 999 is replicated eight times, while each fact record is assigned one salt.

The join uses the combination of:

```text
(customer_id, salt)
```

For an intended one-row-per-key current dimension, every hot-key fact gets exactly one deterministic salt and matches one replicated dimension row. Stable non-null sale IDs, non-null/valid join keys and unique dimension keys are preconditions; source errors must not be silently lost through an inner join. The double-MOD expression normalizes negative fingerprints without applying ABS to the minimum signed integer. The optimizer can still select another valid execution strategy, so the code does not force eight physical workers.

For Redshift, persistent salted distribution would normally require a derived composite key column because Redshift accepts a single column as its distribution key.

**Trade-offs:** Salting increases the smaller input's size, complicates SQL, and can introduce unnecessary data movement if applied indiscriminately. It should normally target known hot keys rather than every key in the dataset.

### 4.6 Skew-handling comparison

| Capability                     | Redshift                  | Snowflake                             | BigQuery                                 |
| ------------------------------ | ------------------------- | ------------------------------------- | ---------------------------------------- |
| User-defined storage skew      | Significant consideration | Not directly applicable               | Not directly applicable                  |
| Runtime join skew              | Possible                  | Possible                              | Possible                                 |
| Explicit distribution redesign | Yes                       | No                                    | No                                       |
| Automatic work rebalancing     | Engine-managed            | Engine-managed                        | Strong adaptive shuffle capabilities     |
| Manual salting                 | Supported                 | Supported                             | Supported                                |
| Manual pre-aggregation         | Supported                 | Supported                             | Supported                                |
| Skew diagnostics               | System views              | Query Profile and operator statistics | Execution Graph and Performance Insights |

## 5. How do result caches differ?

A result cache stores the final output of a previously executed query.

If an eligible query is executed again and its underlying data remains valid, the warehouse may return the stored result without repeating the distributed computation.

However, result caching must be distinguished from other types of caching.

[data-warehouse-diagram:dw-optimize-cachetypes]

A result cache stores final output and can bypass distributed execution. Compilation/execution reuse avoids some preparation work. A data cache reuses blocks but still runs query computation. These are distinct cache boundaries with different invalidation and authorization rules.

These mechanisms are conceptually different, and not every platform exposes them in the same way.

### 5.1 Redshift result cache

Consider:

```sql
SELECT
    sale_date,
    SUM(amount)
FROM fact_sales
GROUP BY sale_date;
```

If the query is executed again, Redshift can return cached results when the query satisfies cache-reuse conditions.

Typical conditions include compatible query matching, unchanged referenced objects, sufficient permissions, and absence of incompatible volatile functions.

Redshift also maintains compiled code caching, which can accelerate execution even when the result cache is not used.

#### Disable result caching

```sql
SET enable_result_cache_for_session TO OFF;
```

This is particularly useful during performance benchmarking.

#### Identify cached queries

```sql
SELECT
    query_id,
    result_cache_hit,
    elapsed_time,
    execution_time,
    query_text
FROM sys_query_history
ORDER BY start_time DESC
LIMIT 20;
```

A cached query's response time should not be compared directly with the execution time of a query performing a full scan and aggregation.

### 5.2 Snowflake caching

Snowflake offers multiple caching mechanisms.

#### A. Persisted query result cache

Snowflake can reuse a previously computed query result without requiring normal warehouse execution.

Its persisted result cache generally expires after 24 hours.

Eligible reuse can reset the twenty-four-hour retention window, up to thirty-one days from original execution. Referenced data/micro-partition changes, permissions and session settings affect reuse; even meeting the listed conditions does not guarantee a hit. [Persisted query results](https://docs.snowflake.com/en/user-guide/querying-persisted-results).

Disable result reuse:

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

#### B. Virtual warehouse data cache

While a virtual warehouse is running, it maintains a local cache of previously accessed table data.

For example:

```text
Query 1: Scan January transactions
Query 2: Scan January transactions with another aggregation
```

The second query may reuse cached table data even though its final result differs from the first query.

When the warehouse is suspended, its local data cache is lost.

This introduces a trade-off between aggressive auto-suspension to save credits and keeping frequently used warehouses warm for low-latency BI workloads.

#### C. Metadata-driven optimization

Snowflake maintains extensive metadata about its micro-partitions and database objects.

This metadata supports pruning and certain inexpensive query operations without requiring full table scans.

#### Monitor cache effectiveness

```sql
SELECT
    query_id,
    warehouse_name,
    total_elapsed_time,
    bytes_scanned,
    percentage_scanned_from_cache,
    partitions_scanned,
    partitions_total
FROM snowflake.account_usage.query_history
ORDER BY start_time DESC
LIMIT 20;
```

`percentage_scanned_from_cache` describes data scanned from the warehouse's local cache. It should not be confused with a persisted result-cache hit.

[data-warehouse-diagram:dw-optimize-sfdata]

### 5.3 BigQuery result cache

BigQuery automatically stores eligible query results in temporary cached tables.

The result cache is generally retained for approximately 24 hours on a best-effort basis.

Eligible BigQuery cache hits avoid recomputing that query and its query-processing charge. Previously allocated/reserved capacity can still remain billable; this is not a claim that a reservation stops costing money on cache hits. Cache eligibility, security, streaming state and best-effort retention still apply. [Cached results](https://docs.cloud.google.com/bigquery/docs/cached-results).

Conditions and exceptions include matching query text, unchanged underlying data, absence of certain nondeterministic functions, and restrictions involving streaming buffers, external data, destination tables, and security configurations.

#### Disable result caching

Using the command-line interface:

```bash
bq query \
  --use_legacy_sql=false \
  --nouse_cache \
  'SELECT SUM(amount) FROM analytics.fact_sales'
```

Using Python:

```python
from google.cloud import bigquery

client = bigquery.Client()
job_config = bigquery.QueryJobConfig(use_query_cache=False)
job = client.query(
    """
    SELECT SUM(amount)
    FROM `analytics.fact_sales`
    """,
    job_config=job_config,
)
print(list(job.result()))
```

#### Monitor cache hits

```sql
SELECT
    job_id,
    cache_hit,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >=
    TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
ORDER BY creation_time DESC;
```

The region qualifier must match the query execution location. This cache audit lists jobs in its creation-time cohort; null cache/byte fields are unknown or inapplicable, not false hits or proven zero cost. Filter to the intended query workload before computing cache-hit rates, and exclude script-parent summaries from summed child resource usage.

### 5.4 Result cache comparison

| Feature                                 | Redshift                            | Snowflake                                    | BigQuery                             |
| --------------------------------------- | ----------------------------------- | -------------------------------------------- | ------------------------------------ |
| Automatic result caching                | Yes                                 | Yes                                          | Yes                                  |
| Normal compute execution avoided on hit | Yes                                 | Yes                                          | Yes                                  |
| Data changes can invalidate reuse       | Yes                                 | Yes                                          | Yes                                  |
| Retention                               | Engine-managed                      | 24 hours, extendable up to 31 days           | Approximately 24 hours               |
| User-configurable bypass                | Session parameter                   | Session parameter                            | Job configuration                    |
| Separate data caching                   | Managed storage and compute caching | Warehouse-local cache                        | Engine-managed storage optimizations |
| Additional query compute charge on hit  | Depends on infrastructure pricing   | Generally avoids warehouse execution charges | No query-processing charge           |

A Redshift provisioned cluster may continue incurring infrastructure charges even when an individual query is served from cache.

## 6. How do materialized views differ?

Unlike a result cache, a materialized view is a persistent database object containing precomputed data.

Consider a transaction table containing five billion records.

A dashboard repeatedly executes:

```sql
SELECT
    sale_date,
    product_id,
    SUM(amount) AS revenue,
    COUNT(*) AS transactions
FROM fact_sales
GROUP BY sale_date, product_id;
```

Instead of scanning billions of transactions every time, a materialized view could store the aggregated results.

[data-warehouse-diagram:dw-optimize-mvreduction]

The illustrative precomputation reduces **five billion fact rows to five million aggregate rows**, or **one thousand times fewer rows (99.9%)**. That row ratio is not a measured byte, latency or cost saving.

Actual latency and cost reductions depend on data size, pruning, refresh overhead, and query patterns.

### 6.1 Materialized views in Redshift

Redshift supports materialized views based on eligible aggregations, joins, and other SQL operations.

```sql
CREATE MATERIALIZED VIEW mv_daily_sales
AUTO REFRESH YES
AS
SELECT
    sale_date,
    product_id,
    SUM(amount) AS revenue,
    COUNT(*) AS transactions
FROM fact_sales
GROUP BY sale_date, product_id;
```

Query the materialized view directly:

```sql
SELECT
    sale_date,
    SUM(revenue)
FROM mv_daily_sales
GROUP BY sale_date;
```

#### Refresh mechanisms

Manual refresh:

```sql
REFRESH MATERIALIZED VIEW mv_daily_sales;
```

Automatic refresh:

```sql
ALTER MATERIALIZED VIEW mv_daily_sales
AUTO REFRESH YES;
```

Redshift supports incremental refresh for eligible definitions and full refresh when incremental maintenance is unsupported or unavailable.

Automatic refresh is workload-aware and should not be treated as a strict freshness SLA.

#### Automatic query rewriting

If a user queries the base table:

```sql
SELECT
    sale_date,
    SUM(amount)
FROM fact_sales
GROUP BY sale_date;
```

Redshift may rewrite the query to use the materialized view.

Automatic rewriting can use fresh eligible Redshift MVs. A direct query of a stale MV reflects its last successful refresh; automatic refresh is not a strict deadline. Separate freshness validation from the query-latency improvement. [MV automatic rewriting](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-auto-rewrite.html).

#### Production considerations

Redshift materialized views are particularly useful for repeated expensive joins and aggregations.

You must monitor refresh duration, refresh failures, data freshness, storage consumption, and competition between refresh workloads and analytical queries.

### 6.2 Materialized views in Snowflake

Snowflake materialized views are more restrictive in their SQL definitions.

In particular, standard Snowflake materialized views are based on a single base table rather than a multi-table join.

```sql
CREATE MATERIALIZED VIEW mv_daily_sales AS
SELECT
    sale_date,
    product_id,
    SUM(amount) AS revenue,
    COUNT(*) AS transactions
FROM fact_sales
GROUP BY sale_date, product_id;
```

Snowflake automatically maintains eligible standard materialized views, which require Enterprise Edition or higher and incur maintenance/storage consumption. Unlike the earlier platform variants, the definition is based on one table. [Snowflake materialized views](https://docs.snowflake.com/en/user-guide/views-materialized).

If some underlying data changes have not yet been incorporated, Snowflake can combine materialized data with the necessary base-table data to return current results.

The optimizer can also transparently substitute an eligible materialized view for a base-table access.

#### Multi-table transformation alternative

For precomputing a complex join across multiple tables, Snowflake dynamic tables can be more appropriate.

```sql
CREATE DYNAMIC TABLE dt_regional_sales
TARGET_LAG = '10 minutes'
WAREHOUSE = transformation_wh
AS
SELECT
    s.sale_date,
    c.region,
    SUM(s.amount) AS revenue
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
GROUP BY s.sale_date, c.region;
```

Dynamic tables support managed declarative transformation refresh. `TARGET_LAG` is a scheduling objective, not an exact refresh interval or guaranteed maximum achieved lag. Create/grant the named transformation warehouse and track actual refresh failures and freshness.

However, they are not equivalent to materialized views for transparent optimizer substitution. Consumers generally query the dynamic table explicitly.

| Requirement                         | Snowflake feature           |
| ----------------------------------- | --------------------------- |
| Repeated single-table aggregation   | Materialized view           |
| Transparent query rewriting         | Materialized view           |
| Multi-table transformation pipeline | Dynamic table               |
| Explicitly scheduled transformation | Tasks and tables            |
| Highly selective lookup             | Search Optimization Service |

Snowflake materialized views require an eligible edition and introduce serverless maintenance and storage costs.

### 6.3 Materialized views in BigQuery

BigQuery supports materialized views that precompute eligible query results and can reduce query latency and bytes processed.

```sql
CREATE MATERIALIZED VIEW
    `analytics.mv_daily_sales`
PARTITION BY sale_date
CLUSTER BY product_id
AS
SELECT
    sale_date,
    product_id,
    SUM(amount) AS revenue,
    COUNT(*) AS transactions
FROM `analytics.fact_sales`
GROUP BY sale_date, product_id;
```

This assumes the base table has compatible date partitioning.

#### Automatic refresh

BigQuery automatically refreshes materialized views subject to their configuration and refresh scheduling.

Refresh settings can be configured:

```sql
ALTER MATERIALIZED VIEW
    `analytics.mv_daily_sales`
SET OPTIONS (
    enable_refresh = TRUE,
    refresh_interval_minutes = 30
);
```

The refresh interval is a configuration setting, not a guarantee that refresh always completes within that period.

#### Incremental processing

Suppose the materialized view already contains historical aggregates and the base table receives another one million transactions.

BigQuery can, for eligible incremental materialized views, combine previously materialized results with new base-table changes.

By default, this can provide current query results even between refreshes.

Updates, deletes, changes to joined tables, and unsupported query structures can reduce or prevent incremental reuse.

BigQuery also supports non-incremental materialized views with different freshness and query-rewriting characteristics.

#### Smart tuning

Smart tuning allows BigQuery to transparently rewrite suitable queries to use materialized views.

You can verify whether a materialized view was considered or selected by inspecting:

```sql
SELECT
    job_id,
    total_bytes_processed,
    total_bytes_billed,
    materialized_view_statistics
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE job_id = '<job_id>';
```

Smart tuning requires eligible incremental definitions and compatible query columns, rows and base tables. It is not supported for non-incremental MVs, active-CDC base tables or queries in a Standard reservation, among other restrictions. Check actual selection/rejection statistics rather than assuming this SQL forces a rewrite. [Smart tuning eligibility](https://docs.cloud.google.com/bigquery/docs/materialized-views-use).

### 6.4 Materialized view comparison

[data-warehouse-diagram:dw-optimize-mvfresh]

| Feature                          | Redshift                       | Snowflake             | BigQuery                               |
| -------------------------------- | ------------------------------ | --------------------- | -------------------------------------- |
| Persistent precomputed results   | Yes                            | Yes                   | Yes                                    |
| Single-table aggregations        | Yes                            | Yes                   | Yes                                    |
| Multi-table joins in definitions | Supported for eligible queries | No                    | Supported for eligible queries         |
| Incremental maintenance          | Yes, where eligible            | Automatically managed | Yes, where eligible                    |
| Full refresh                     | Supported                      | Managed maintenance   | Supported                              |
| Automatic refresh                | Configurable                   | Automatically managed | Configurable                           |
| Manual refresh                   | Yes                            | Not standard workflow | Yes                                    |
| Transparent query rewriting      | Yes                            | Yes                   | Smart tuning                           |
| Direct query freshness           | Last successful refresh        | Current results       | Current by default for incremental MVs |
| Maintenance costs                | Compute and storage            | Credits and storage   | Compute and storage                    |
| Alternative precomputation       | ETL aggregate tables           | Dynamic tables        | Scheduled aggregate tables             |

### 6.5 Result cache versus materialized view

| Feature                           | Result cache                       | Materialized view               |
| --------------------------------- | ---------------------------------- | ------------------------------- |
| Created by                        | Automatically by engine            | User or platform automation     |
| Stores                            | Final query result                 | Defined precomputed dataset     |
| Reusable across different queries | Limited                            | Yes, where applicable           |
| Persistence                       | Temporary                          | Persistent                      |
| Refresh mechanism                 | Recompute after cache invalidation | Incremental or full maintenance |
| Additional maintenance cost       | Generally minimal                  | Yes                             |
| Best workload                     | Identical repeated queries         | Repeated analytical patterns    |

I would rely on result caching for repeated identical queries and materialized views for predictable analytical patterns that need reusable precomputation.

## 7. How would you troubleshoot the same slow-running query on each platform?

Consider the following production scenario.

A reporting query previously completed in 40 seconds but now requires 15 minutes.

```sql
SELECT
    c.region,
    p.category,
    COUNT(*) AS transaction_count,
    SUM(s.amount) AS revenue
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
JOIN dim_product p
    ON s.product_id = p.product_id
WHERE s.sale_date >= '2026-11-01'
  AND s.sale_date < '2026-12-01'
GROUP BY
    c.region,
    p.category
ORDER BY revenue DESC;
```

The objective is to isolate the root cause rather than immediately increase compute capacity.

### 7.1 Common troubleshooting framework

Before modifying SQL or infrastructure, establish whether the regression is caused by increased work, reduced execution resources, or a different execution plan.

[data-warehouse-diagram:dw-optimize-framework]

## 8. Troubleshooting slow queries in Redshift

### Step 1: Check query history

```sql
SELECT
    query_id,
    start_time,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    queue_time / 1000000.0 AS queue_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    result_cache_hit,
    query_text
FROM sys_query_history
WHERE start_time >= DATEADD(day, -7, GETDATE())
ORDER BY elapsed_time DESC NULLS LAST
LIMIT 20;
```

Interpretation:

| Observation             | Potential cause                         |
| ----------------------- | --------------------------------------- |
| High queue time         | WLM contention or insufficient capacity |
| High execution time     | Inefficient execution plan              |
| Previous cache hit      | Invalid historical comparison           |
| Increased returned rows | Query or underlying data change         |

`SYS_QUERY_HISTORY` and `SYS_QUERY_DETAIL` provide monitoring information for modern provisioned and serverless Redshift environments.

### Step 2: Examine the execution plan

```sql
EXPLAIN
SELECT
    c.region,
    p.category,
    SUM(s.amount)
FROM fact_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
JOIN dim_product p
    ON s.product_id = p.product_id
WHERE s.sale_date >= '2026-11-01'
  AND s.sale_date < '2026-12-01'
GROUP BY c.region, p.category;
```

Suppose the plan contains:

```text
Hash Join DS_DIST_BOTH
  -> Seq Scan fact_sales
  -> Hash
       -> Seq Scan dim_customer
```

This indicates both inputs require redistribution for the join.

I would investigate whether their distribution keys changed, automatic table optimization modified their distribution strategy, statistics became stale, or data volumes changed enough to influence the optimizer's plan.

### Step 3: Check table health

```sql
SELECT
    "table",
    diststyle,
    sortkey1,
    skew_rows,
    unsorted,
    stats_off,
    size
FROM svv_table_info
WHERE "table" IN (
    'fact_sales',
    'dim_customer',
    'dim_product'
);
```

Example findings:

| Table        | Stats off | Unsorted | Skew ratio |
| ------------ | --------- | -------- | ---------- |
| fact_sales   | 45%       | 60%      | 1.2        |
| dim_customer | 38%       | 10%      | 8.5        |
| dim_product  | 0%        | 0%       | 1.0        |

These hypothetical results flag candidate causes, not a completed RCA. Check the exact schema, query filters, comparable data cut and plan estimates before deciding which condition materially caused the slowdown.

### Step 4: Refresh statistics and evaluate maintenance

```sql
ANALYZE fact_sales;
ANALYZE dim_customer;
ANALYZE dim_product;
```

If sortedness is materially affecting block pruning:

```sql
VACUUM SORT ONLY fact_sales;
```

Redshift performs automatic maintenance, so I would verify whether manual maintenance is needed before running expensive operations on large production tables.

### Step 5: Inspect actual execution steps

```sql
SELECT
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    step_name,
    duration / 1000000.0 AS duration_seconds,
    input_rows,
    output_rows,
    blocks_read,
    data_skewness,
    time_skewness,
    spilled_block_local_disk,
    spilled_block_remote_disk
FROM sys_query_detail
WHERE query_id = 123456
  AND metrics_level = 'Step'
ORDER BY duration DESC;
```

The step-filtered query reports local/remote spill block counts, not Snowflake spill bytes; its duration is converted from microseconds to seconds. High spill can reflect limited working memory, join explosion or skew, so reduce unnecessary work before treating more memory as the fix. Non-overlapping step identity and profiling scope matter when comparing executions.

Redshift can spill intermediate data to local disk and, where necessary, remote storage, significantly increasing latency.

### Step 6: Apply a targeted fix

| Root cause                           | Corrective action                                     |
| ------------------------------------ | ----------------------------------------------------- |
| Both large tables redistributed      | Evaluate compatible distribution keys                 |
| Small dimension repeatedly broadcast | Evaluate `DISTSTYLE ALL`                              |
| Storage skew                         | Redesign distribution key or use AUTO/EVEN            |
| Poor date pruning                    | Review sort key and sortedness                        |
| Stale statistics                     | Refresh ANALYZE statistics                            |
| Disk spilling                        | Reduce intermediate data or increase available memory |
| WLM contention                       | Isolate workloads or adjust capacity                  |
| Repeated aggregation                 | Create a materialized view                            |

For provisioned Redshift, evaluate WLM configuration and concurrency scaling where applicable.

For Redshift Serverless, investigate workgroup resource usage, base capacity, maximum capacity settings, and competing workloads.

[data-warehouse-diagram:dw-optimize-rsdiagnose]

## 9. Troubleshooting slow queries in Snowflake

### Step 1: Analyze query history

```sql
SELECT
    query_id,
    warehouse_name,
    warehouse_size,
    total_elapsed_time / 1000.0 AS elapsed_seconds,
    compilation_time / 1000.0 AS compilation_seconds,
    execution_time / 1000.0 AS execution_seconds,
    queued_overload_time / 1000.0 AS queue_seconds,
    queued_provisioning_time / 1000.0 AS provisioning_seconds,
    queued_repair_time / 1000.0 AS repair_seconds,
    transaction_blocked_time / 1000.0 AS blocked_seconds,
    bytes_scanned,
    partitions_scanned,
    partitions_total,
    bytes_spilled_to_local_storage,
    bytes_spilled_to_remote_storage
FROM snowflake.account_usage.query_history
WHERE start_time >= DATEADD(day, -7, CURRENT_TIMESTAMP())
ORDER BY total_elapsed_time DESC
LIMIT 20;
```

For immediate troubleshooting, Snowsight or Information Schema history can be preferable to delayed Account Usage. The revised query separates overload, provisioning, repair and transaction-blocked counters, alongside compilation and execution; inspect effective session/warehouse settings and outcomes. The seven-day query-start cohort excludes older ongoing work.

### Step 2: Examine Query Profile

[data-warehouse-diagram:dw-optimize-sfnav]

An illustrative profile might show:

[data-warehouse-diagram:dw-optimize-sfoperators]

For the hypothetical fifteen-minute query, the supplied profile attribution is **scan twenty percent, customer join fifty-eight, product join three, aggregation fourteen, sort/result five**, totaling one hundred percent. The customer join is the investigation target. Operator-attributed percentages are not necessarily additive wall-clock intervals because execution can overlap; do not infer 522 seconds of independent join wall time from fifty-eight percent of 900.

Snowflake Query Insights can also identify issues such as exploding joins, unnecessary joins, remote spilling, and inefficient filtering.

### Step 3: Check micro-partition pruning

Suppose the same query has the following statistics.

| Metric             | Previous execution | Current execution |
| ------------------ | ------------------ | ----------------- |
| Total partitions   | 100,000            | 105,000           |
| Partitions scanned | 2,500              | 95,000            |
| Scan percentage    | 2.5%               | 90.5%             |

[data-warehouse-diagram:dw-optimize-pruning]

The partition count grows from **100,000 to 105,000 (five percent)**, while scanned partitions grow from **2,500 to 95,000 (thirty-eight times)**. Scan share changes from **2.5% to 90.4762%**. This is partition-count evidence, not proof of five-percent byte/row growth or a measured thirty-eight-times latency increase.

Possible causes include poor clustering after ingestion, a changed predicate, implicit conversions, or a changed execution plan.

Inspect clustering information:

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'ANALYTICS.PUBLIC.FACT_SALES',
    '(SALE_DATE)'
);
```

Review clustering depth, overlap, and the distribution of micro-partitions.

If the workload justifies it:

```sql
ALTER TABLE fact_sales
CLUSTER BY (sale_date);
```

Clustering should be introduced only after comparing its ongoing maintenance costs against expected query savings.

### Step 4: Investigate join explosion

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM dim_customer
GROUP BY customer_id
HAVING COUNT(*) > 1
ORDER BY record_count DESC;
```

Suppose a CDC pipeline accidentally introduced duplicate customer records.

If each customer has five dimension records, the join may produce approximately five times as many matching rows.

A temporary current-state correction requires a stable non-null authoritative source `version_id`, plus a defined timestamp tie-break and conflict validation. The revised query ranks by source version before update time; a later ingestion clock must not overwrite a newer source version. Reject contradictory equal-version rows and repair upstream ownership instead of silently choosing among them.

A temporary correction for a current-state dimension might be:

```sql
WITH deduplicated_customer AS (
    SELECT *
    FROM dim_customer
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY version_id DESC, updated_at DESC NULLS LAST
    ) = 1
)
SELECT
    c.region,
    SUM(s.amount)
FROM fact_sales s
JOIN deduplicated_customer c
    ON s.customer_id = c.customer_id
GROUP BY c.region;
```

The permanent solution is to correct the upstream pipeline or dimension model.

If the table is an intentional SCD Type 2 dimension, deduplication might be incorrect; instead, use the appropriate current-record or temporal join condition.

[data-warehouse-diagram:dw-optimize-fanout]

### Step 5: Investigate spilling and warehouse capacity

Snowflake can spill intermediate data to local storage and then remote storage when memory becomes insufficient.

Remote spilling is generally much more expensive.

If profiling confirms a resource limitation after fixing the SQL:

```sql
ALTER WAREHOUSE analytics_wh
SET WAREHOUSE_SIZE = 'LARGE';
```

If the problem is high concurrency rather than one query's execution requirements, consider multi-cluster warehouses where supported.

**Scale up** primarily provides more resources for individual queries.

**Scale out** primarily improves concurrency across multiple queries.

### Step 6: Apply targeted optimization

| Root cause                         | Corrective action                           |
| ---------------------------------- | ------------------------------------------- |
| Excessive micro-partition scanning | Improve predicates or clustering            |
| Exploding join                     | Correct cardinality or join conditions      |
| Large remote spill                 | Reduce intermediate data or scale up        |
| Warehouse overload                 | Workload isolation or multi-cluster scaling |
| Cold data cache                    | Evaluate auto-suspend configuration         |
| Repeated expensive aggregation     | Materialized view                           |
| Multi-table precomputation         | Dynamic table                               |
| Highly selective lookup            | Search optimization                         |

## 10. Troubleshooting slow queries in BigQuery

### Step 1: Inspect query job history

```sql
SELECT
    job_id,
    creation_time,
    start_time,
    end_time,
    TIMESTAMP_DIFF(
        start_time,
        creation_time,
        MILLISECOND
    ) AS queue_ms,
    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_ms,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms,
    cache_hit,
    error_result,
    reservation_id,
    query_info.resource_warning,
    query_info.performance_insights
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >=
    TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
  AND job_type = 'QUERY'
  AND state = 'DONE'
  AND (statement_type IS NULL OR statement_type != 'SCRIPT')
ORDER BY execution_ms DESC NULLS LAST
LIMIT 20;
```

Replace `region-us` with the actual job execution location and query the intended execution project. The revised history query keeps null statement types, excludes SCRIPT parent summaries and displays errors. DONE includes failed jobs, so distinguish failures/cancellations and cache states before comparing successful execution baselines. This creation-time cohort is not a live pending-queue view.

Important metrics include bytes processed, slot milliseconds, reservation allocation, and query performance insights.

### Step 2: Compare historical execution statistics

Consider the following illustrative metrics.

| Metric            | Previous   | Current     |
| ----------------- | ---------- | ----------- |
| Execution time    | 40 seconds | 900 seconds |
| Bytes processed   | 200 GB     | 210 GB      |
| Shuffle output    | 50 GB      | 1,200 GB    |
| Slot milliseconds | 4 million  | 36 million  |

[data-warehouse-diagram:dw-optimize-regression]

Compared with the supplied prior run: **900/forty = 22.5 times execution latency**, **210/200 = 1.05 times bytes**, **1,200/fifty = twenty-four times shuffle output**, and **thirty-six/four = nine times slot-milliseconds**. These ratios describe a hypothetical regression and are not equivalent billing or throughput measurements.

The base-table bytes processed increased only slightly, but shuffle output increased 24 times.

This suggests that the primary problem is more likely associated with joins or intermediate computation than raw table scanning.

### Step 3: Check partition pruning

Problematic or unnecessarily complex predicate:

```sql
WHERE FORMAT_DATE('%Y-%m', sale_date) = '2026-11'
```

Prefer a direct partition filter:

```sql
WHERE sale_date >= DATE '2026-11-01'
  AND sale_date < DATE '2026-12-01'
```

BigQuery can optimize some expressions on partition columns, but direct eligible predicates make pruning behavior easier to reason about and validate.

Enforce partition filters where appropriate:

```sql
ALTER TABLE `analytics.fact_sales`
SET OPTIONS (
    require_partition_filter = TRUE
);
```

Use dry runs to compare estimated bytes processed before and after changes. For clustered tables, actual block pruning and final bytes processed may differ from pre-execution estimates.

### Step 4: Inspect the execution graph

[data-warehouse-diagram:dw-optimize-bqgraph]

Examine each stage's records read, records written, shuffle output, processing time, wait time, and performance insights.

An illustrative execution graph:

A large intermediate result is generated even though the final output is small.

This is a common distributed warehouse antipattern.

The final query returns only 500 rows, but the engine must first process two billion intermediate records.

### Step 5: Investigate slot contention

Average slot usage can be approximately calculated as:

**Mean consumed slots ≈ total slot-milliseconds / execution milliseconds, using aligned resource and duration scopes.**

For the current example:

**Current: thirty-six million slot-milliseconds / 900,000 milliseconds = forty mean slots.**

The query used an average of approximately 40 slots.

For the earlier execution:

**Previous: four million slot-milliseconds / forty thousand milliseconds = one hundred mean slots.**

The earlier query used approximately 100 slots.

This indicates that both computational work and available parallelism may have changed. It does not prove slot contention by itself.

[data-warehouse-diagram:dw-optimize-slots]

To confirm contention:

```sql
SELECT
    period_start,
    period_slot_ms,
    period_estimated_runnable_units,
    period_shuffle_ram_usage_ratio
FROM `region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_PROJECT
WHERE job_id = '<job_id>'
ORDER BY period_start;
```

The one-second timeline rows expose schedulable work that could use additional slots; sustained runnable work is evidence to correlate with competing demand, not proof by itself. A high shuffle RAM ratio can indicate shuffle pressure; zero can also be documented behavior for an autoscaling reservation with zero baseline, so it does not always prove no pressure. [JOBS_TIMELINE metrics](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs-timeline).

### Step 6: Optimize the query

Pre-aggregate transaction records before performing joins where the business semantics permit it.

```sql
WITH sales_aggregated AS (
    SELECT
        customer_id,
        product_id,
        COUNT(*) AS transaction_count,
        SUM(amount) AS revenue
    FROM `analytics.fact_sales`
    WHERE sale_date >= DATE '2026-11-01'
      AND sale_date < DATE '2026-12-01'
    GROUP BY customer_id, product_id
)

SELECT
    c.region,
    p.category,
    SUM(s.transaction_count) AS transaction_count,
    SUM(s.revenue) AS revenue
FROM sales_aggregated s
JOIN `analytics.dim_customer` c
    ON s.customer_id = c.customer_id
JOIN `analytics.dim_product` p
    ON s.product_id = p.product_id
GROUP BY c.region, p.category
ORDER BY revenue DESC;
```

Notice that `COUNT(*)` is calculated before the join and subsequently combined using `SUM(transaction_count)`.

This preserves the transaction count for this aggregation pattern, assuming the intended join relationships and filters remain unchanged.

### Step 7: Review workload capacity

If the query is competing with large ETL jobs, consider separate reservations.

[data-warehouse-diagram:dw-optimize-isolation]

Use independent execution-project assignments for BI and ETL when isolation is required. The source does not supply reservation capacities here, so no slot counts are inferred. Eligible idle sharing, baseline allocation, autoscale behavior, edition and quotas govern usable capacity.

Separate assignments allow BI queries and ETL workloads to use independently configured reservations and scaling limits.

However, increasing capacity should follow workload analysis rather than serve as the first response to every slow query.

## 11. Troubleshooting tools comparison

| Troubleshooting requirement   | Redshift                       | Snowflake                              | BigQuery                                                                             |
| ----------------------------- | ------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------ |
| Historical query execution    | `SYS_QUERY_HISTORY`            | `QUERY_HISTORY`                        | `INFORMATION_SCHEMA.JOBS`                                                            |
| Estimated execution plan      | `EXPLAIN`                      | `EXPLAIN`                              | Dry run for scan estimates; no direct equivalent to a full conventional EXPLAIN plan |
| Actual execution details      | `SYS_QUERY_DETAIL`             | Query Profile                          | Execution Graph                                                                      |
| Programmatic operator metrics | `SYS_QUERY_DETAIL`             | `GET_QUERY_OPERATOR_STATS`             | Jobs API and job stages                                                              |
| Storage health                | `SVV_TABLE_INFO`               | Clustering information                 | Partition and table metadata                                                         |
| Runtime skew                  | Data and time skew metrics     | Operator statistics and query symptoms | Partition skew insights                                                              |
| Data movement                 | Distribution indicators        | Network statistics                     | Shuffle bytes                                                                        |
| Memory pressure               | Local and remote spill metrics | Local and remote spill bytes           | Shuffle spilling and resource insights                                               |
| Workload contention           | WLM and queue metrics          | Warehouse load and queue metrics       | Reservation and slot contention metrics                                              |
| Cache diagnostics             | `result_cache_hit`             | Query history and profile              | `cache_hit`                                                                          |

## 12. Practical example: Identical performance problem, different solutions

Suppose all three platforms process the same workload:

| Workload characteristic | Value            |
| ----------------------- | ---------------- |
| Fact table              | 10 TB            |
| Customer dimension      | 100 GB           |
| Product dimension       | 50 MB            |
| Daily queries           | 5,000            |
| Frequent filter         | Transaction date |
| Frequent join           | Customer ID      |
| Dashboard SLA           | 10 seconds       |

### Redshift optimization strategy

```text
DISTKEY(customer_id)
SORTKEY(transaction_date)
```

Evaluate customer-key colocation, replicate sufficiently small dimensions, maintain table statistics and sortedness, isolate reporting workloads, and create materialized views for frequent dashboard aggregations.

The key objective is minimizing physical redistribution and unnecessary block scans.

### Snowflake optimization strategy

```text
CLUSTER BY (transaction_date)
```

Evaluate clustering only if pruning is inadequate and query volume justifies the maintenance cost.

Use separate ETL and BI warehouses, size the reporting warehouse according to measured workload demand, maintain appropriate auto-suspend settings, and use materialized views or dynamic tables for common transformations.

The key objective is reducing micro-partition scans and intermediate processing while providing independent compute resources.

### BigQuery optimization strategy

```text
PARTITION BY transaction_date
CLUSTER BY customer_id, product_id
```

Require eligible partition filters, reduce data before large joins, investigate shuffle volume, evaluate separate BI and ETL reservations, and consider materialized views and BI Engine for suitable reporting workloads.

The key objective is minimizing bytes processed, shuffle work, and slot contention.

### Summary of optimization priorities

| Priority | Redshift                       | Snowflake                        | BigQuery                     |
| -------- | ------------------------------ | -------------------------------- | ---------------------------- |
| 1        | Distribution and data locality | Micro-partition pruning          | Partition pruning            |
| 2        | Sort keys and statistics       | Join cardinality                 | Shuffle optimization         |
| 3        | Join redistribution            | Clustering quality               | Distributed join cardinality |
| 4        | Skew and spilling              | Warehouse memory and spilling    | Runtime skew                 |
| 5        | WLM and capacity               | Warehouse sizing and concurrency | Slot allocation              |
| 6        | Materialized views             | MVs and dynamic tables           | MVs and BI Engine            |

The ordering is illustrative. In production, the actual priority should be determined from execution evidence.

[data-warehouse-diagram:dw-optimize-strategies]

## 13. How would you benchmark optimization improvements?

A fair comparison between the three platforms must control for caching, compute resources, data layout, query concurrency, and dataset characteristics.

For example, comparing a Snowflake cached query with an uncached Redshift execution would produce misleading results.

Measure the following:

| Metric                   | Why it matters                           |
| ------------------------ | ---------------------------------------- |
| P50 latency              | Typical query performance                |
| P95 and P99 latency      | Production SLA compliance                |
| Queue time               | Workload contention                      |
| Execution time           | Actual processing performance            |
| Data scanned             | Scan efficiency                          |
| Intermediate data volume | Distributed computation efficiency       |
| Spill volume             | Memory pressure                          |
| Compute consumption      | Resource efficiency                      |
| Query cost               | Economic efficiency                      |
| Throughput               | Concurrent workload capacity             |
| Result correctness       | Ensures optimization preserves semantics |

[data-warehouse-diagram:dw-optimize-benchmark]

For an assumed improvement from **900 to forty seconds** at **five thousand queries/day**, speedup is **22.5 times**, latency reduction **95.5556%**, and cumulative query execution time saved is **(900 − forty) × 5,000 / 3,600 = 1,194.4444 hours/day**. This is aggregate per-query duration, not elapsed daily wall time, billed slot/warehouse hours or guaranteed financial savings. The example has not been measured on these platforms.

Compare identical results at the same authorized data cut, SQL/metric semantics and currency scope. Measure both result-cache-disabled and representative warm operation; disabling final-result reuse does not clear warehouse data caches, compiled plans, MVs or BI/application caches. Control capacity, workload concurrency, publication freshness and query outcomes, and compare P95/P99 latency and cost for an equivalent SLA.

## 14. Common interview follow-up questions

| Question                                                                   | Answer                                                                                                                              |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Does Snowflake clustering eliminate distributed joins?                     | No. It improves storage pruning but does not guarantee worker-level colocation.                                                     |
| Does BigQuery partitioning eliminate shuffle joins?                        | No. Partitioning reduces scanned data; joins may still require shuffle.                                                             |
| Does Redshift always use a hash join?                                      | No. It can choose hash, merge, or nested loop joins.                                                                                |
| Can a perfectly distributed Redshift table still experience join skew?     | Yes. Runtime joins and filters can introduce skew.                                                                                  |
| Does increasing compute always improve query performance?                  | No. Cardinality explosion, skew, and serial bottlenecks can limit improvement.                                                      |
| Can two queries scanning the same number of bytes have different runtimes? | Yes. Joins, sorting, aggregation, spilling, and concurrency affect runtime.                                                         |
| Does a CTE always materialize intermediate results?                        | No. Materialization depends on the optimizer and platform.                                                                          |
| Does a result cache accelerate modified queries?                           | Generally not through final-result reuse, although other caching mechanisms may help.                                               |
| Can a materialized view accelerate queries that do not reference it?       | Yes, when automatic rewriting is supported and the query is eligible.                                                               |
| Does Snowflake support materialized views with joins?                      | Standard Snowflake materialized views do not. Dynamic tables are an alternative.                                                    |
| Which platform provides the most physical distribution control?            | Redshift.                                                                                                                           |
| Which platform explicitly supports dynamic shuffle repartitioning?         | BigQuery.                                                                                                                           |
| Which platform requires the least query optimization?                      | There is no universal answer. Snowflake and BigQuery abstract more physical infrastructure, but SQL optimization remains necessary. |

## 15. Final interview-ready answer

Amazon Redshift, Snowflake, and BigQuery all use cost-based optimization and distributed analytical execution, but they differ in how they manage data locality, storage pruning, intermediate computation, and compute resources.

**Redshift** provides the greatest direct control over physical optimization. I would focus on distribution keys, sort keys, table statistics, join colocation, data skew, disk spilling, and WLM. I would use `EXPLAIN`, `SYS_QUERY_HISTORY`, `SYS_QUERY_DETAIL`, and `SVV_TABLE_INFO` to diagnose performance.

**Snowflake** abstracts physical data distribution and emphasizes micro-partition pruning, automatic query optimization, warehouse-local caching, and independently scalable compute warehouses. I would investigate Query Profile, clustering quality, join cardinality, network communication, remote spilling, and warehouse contention.

**BigQuery** uses distributed stages, slots, and a dynamically managed shuffle architecture. I would focus on partition and column pruning, broadcast versus shuffle joins, intermediate data volume, runtime skew, slot contention, and reservation allocation. I would use the Execution Graph, Performance Insights, and `INFORMATION_SCHEMA` monitoring views.

All three support result caching and materialized views, but their refresh behavior, eligibility restrictions, freshness guarantees, and cost models differ.

For any slow-running query, my approach would be to first establish a historical baseline, distinguish queue time from execution time, inspect scanned data and execution operators, identify unnecessary data movement or resource pressure, and then apply a targeted optimization.

**The most important principle is that distributed query optimization is fundamentally about reducing unnecessary data scanning, computation, network movement, and worker imbalance—not simply adding more compute resources.**
