# How would you analyze and optimize a Redshift query execution plan?

Amazon Redshift uses a **cost-based optimizer (CBO)** and a **massively parallel processing (MPP)** architecture to execute analytical queries across distributed compute resources.

Unlike traditional relational databases, where query optimization primarily focuses on indexes, access paths, and join algorithms, Redshift optimization also needs to consider:

- Data redistribution across compute nodes and slices.
- Distribution keys and distribution styles.
- Sort keys and block pruning.
- Join algorithms and join ordering.
- Data skew across slices.
- Table statistics and cardinality estimation.
- Memory allocation and intermediate disk spills.
- Workload concurrency and resource utilization.

The fundamental objective is to **minimize data scanned, minimize network movement, minimize intermediate results, and maximize parallel execution**.

Examples below use independent schemas and hypothetical workloads. Repeated CREATE statements are alternative definitions, not a sequential deployment script; later queries need additional fields such as order_date and customer_segment. Prepare the actual schema, permissions, source grain and deployment context before adapting them. SQL and benchmark illustrations have not been executed against a live Redshift warehouse.

## 1. How does Redshift generate and execute a query plan?

When a SQL query is submitted, Redshift parses the statement, evaluates possible execution strategies, generates a physical execution plan, and distributes the executable work across compute resources.

Simplified Redshift provisioned-cluster query execution architecture.

[data-warehouse-diagram:rs-plan-architecture]

The optimizer considers alternative strategies, including different join orders, join algorithms, redistribution strategies, filter placement, and aggregation approaches.

It estimates their costs using table statistics, physical table design, and query characteristics before selecting an execution plan.

## 2. How do you use EXPLAIN in Redshift?

The `EXPLAIN` command displays the optimizer's proposed execution plan without executing the underlying query.

### Example query

Suppose we have two tables:

| Table        | Rows       | Distribution key |
| ------------ | ---------- | ---------------- |
| fact_orders  | 1 billion  | order_id         |
| dim_customer | 10 million | customer_id      |

```sql
EXPLAIN
SELECT
    c.customer_segment,
    SUM(o.order_amount) AS total_revenue
FROM fact_orders o
JOIN dim_customer c
    ON o.customer_id = c.customer_id
WHERE o.order_date >= '2026-01-01'
GROUP BY c.customer_segment;
```

An illustrative execution plan could look like this:

```text
XN HashAggregate
  (cost=850000..850100 rows=10 width=40)

  -> XN Hash Join DS_DIST_OUTER
       (cost=100000..800000 rows=50000000 width=40)

       Hash Cond: o.customer_id = c.customer_id

       -> XN Seq Scan on fact_orders o
            (cost=0..500000 rows=50000000 width=16)

            Filter: order_date >= '2026-01-01'

       -> XN Hash
            -> XN Seq Scan on dim_customer c
                 (cost=0..100000 rows=10000000 width=24)
```

### 2.1 Understanding execution plan attributes

[data-warehouse-diagram:rs-plan-cost]

Consider the following operator:

```text
XN Hash Join DS_DIST_OUTER
(cost=100000..800000 rows=50000000 width=40)
```

| Attribute     | Meaning                                                    |
| ------------- | ---------------------------------------------------------- |
| XN            | Execution-plan node prefix commonly seen in Redshift plans |
| Hash Join     | Physical join algorithm                                    |
| DS_DIST_OUTER | Redistribution strategy                                    |
| 100000        | Estimated startup cost                                     |
| 800000        | Estimated total cost                                       |
| rows=50000000 | Estimated output cardinality                               |
| width=40      | Estimated average output row width in bytes                |

**Cost values are relative optimizer estimates, not execution time in milliseconds or seconds.**

Costs accumulate up the tree, so do not add parents and children or interpret cost deltas as measured elapsed-time savings. Compare operators within the proposed plan and validate alternatives using observed runtime. XN is a familiar display prefix, not proof of a particular physical worker assignment. [Reading EXPLAIN](https://docs.aws.amazon.com/redshift/latest/dg/c-the-query-plan.html).

### 2.2 How to read an execution plan

Generally, read the execution tree from the deepest child operations upward.

For the above query:

[data-warehouse-diagram:rs-plan-plan-tree]

In this illustrative plan, orders are placed by order_id and the join uses customer_id, so DS_DIST_OUTER indicates movement of the orders input. A different physical design, filtered input or optimizer choice may produce a different valid plan. Validate customer-dimension uniqueness or temporal matching before interpreting SUM revenue.

### 2.3 Common execution plan operators

| Operator       | Purpose                               | Potential performance issue         |
| -------------- | ------------------------------------- | ----------------------------------- |
| Seq Scan       | Reads table data                      | Excessive block scanning            |
| Hash           | Builds a hash table                   | Memory consumption                  |
| Hash Join      | Matches rows using hashing            | Redistribution and spills           |
| Merge Join     | Joins sorted inputs                   | Requires suitable data organization |
| Nested Loop    | Compares combinations of rows         | High computational complexity       |
| Sort           | Orders intermediate data              | CPU, memory and disk usage          |
| HashAggregate  | Groups data using hashing             | High-cardinality groups             |
| GroupAggregate | Aggregates ordered input              | Sorting requirements                |
| Network        | Transfers results                     | Network overhead                    |
| Materialize    | Stores intermediate results for reuse | Memory or disk consumption          |

A sequential scan is not automatically a problem in Redshift. Its columnar storage, compression and block-level zone maps can make scans efficient even without traditional indexes.

### 2.4 EXPLAIN limitations

`EXPLAIN` does not directly provide actual execution time, actual row counts, network transfer volume, disk spills, workload queue time, or runtime slice imbalance.

Therefore, a production engineer should always combine the estimated plan with actual query execution metrics.

## 3. What do DS_DIST_NONE, DS_DIST_BOTH and DS_BCAST_INNER mean?

These are redistribution indicators in the Redshift execution plan. They describe how data must be positioned across compute resources before a join can be performed.

Understanding these indicators is one of the most important aspects of Redshift performance optimization.

### 3.1 DS_DIST_NONE — Collocated join

`DS_DIST_NONE` indicates that neither join input needs redistribution for that join.

Suppose both tables have the same distribution key:

```sql
CREATE TABLE fact_orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT,
    customer_name VARCHAR(100)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

When the tables are joined on `customer_id`, matching keys are already located on corresponding slices.

C1–C6 represent customer IDs. Matching records are collocated.

[data-warehouse-diagram:rs-plan-collocation]

Expected execution plan:

```text
XN Hash Join DS_DIST_NONE
  Hash Cond: o.customer_id = c.customer_id
```

Advantages include reduced network overhead, lower join latency and efficient parallel execution.

However, `DS_DIST_NONE` does not guarantee that the entire query is fast. The query may still suffer from skew, expensive scans, large hash tables or disk spills.

### 3.2 DS_DIST_BOTH — Both tables are redistributed

`DS_DIST_BOTH` indicates that both join inputs need redistribution according to the join key.

Consider:

| Table         | Distribution key |
| ------------- | ---------------- |
| fact_orders   | order_id         |
| fact_payments | payment_id       |

The query joins both tables using `customer_id`.

```sql
SELECT
    o.customer_id,
    o.order_id,
    p.payment_id
FROM fact_orders o
JOIN fact_payments p
    ON o.customer_id = p.customer_id;
```

Neither table is distributed by the join key.

Execution plan:

```text
XN Hash Join DS_DIST_BOTH
  Hash Cond: o.customer_id = p.customer_id
```

Internally, Redshift repartitions the participating rows by the join key and exchanges them between compute resources so matching records can be joined locally.

[data-warehouse-diagram:rs-plan-both]

This can become expensive because both inputs consume network bandwidth, serialization and processing resources, potentially followed by large hash tables and disk spills.

For a frequently executed large fact-to-fact join, this is usually a strong candidate for optimization.

### 3.3 DS_BCAST_INNER — Broadcast the inner input

`DS_BCAST_INNER` means Redshift replicates the inner join input across compute nodes during query execution.

Suppose:

| Table       | Size   |
| ----------- | ------ |
| fact_orders | 500 GB |
| dim_country | 100 KB |

Instead of redistributing the 500 GB fact table, Redshift can broadcast the small country dimension.

Execution plan:

```text
XN Hash Join DS_BCAST_INNER
  Hash Cond: o.country_id = c.country_id
```

Broadcasting is particularly useful when joining a large fact table with a small dimension or a highly selective intermediate result.

It becomes problematic when the broadcast input is large, the cluster contains many nodes, or several concurrent queries repeatedly broadcast the same data.

The optimizer considers the size of the participating input after filtering and projection, not merely the total size of the underlying table.

[data-warehouse-diagram:rs-plan-broadcast]

### 3.4 Complete list of redistribution indicators

| Indicator         | Meaning                                                                              | Performance implication |
| ----------------- | ------------------------------------------------------------------------------------ | ----------------------- |
| DS_DIST_NONE      | Neither input is redistributed                                                       | Highly desirable        |
| DS_DIST_ALL_NONE  | Inner table is already replicated through ALL distribution                           | Desirable               |
| DS_DIST_INNER     | Inner input is redistributed                                                         | Depends on input size   |
| DS_DIST_OUTER     | Outer input is redistributed                                                         | Depends on input size   |
| DS_BCAST_INNER    | Inner input is broadcast to compute nodes                                            | Good for small inputs   |
| DS_DIST_BOTH      | Both inputs are redistributed                                                        | Potentially expensive   |
| DS_DIST_ALL_INNER | Inner input is moved to a single slice because the outer table uses ALL distribution | Poor parallelism        |
| DS_DIST_ERR       | Distribution style is not selected                                                   | Requires investigation  |

The optimizer chooses inner/outer roles; SQL text order does not fix them. Join-local colocation does not guarantee balanced slices or no exchanges elsewhere. DS_DIST_ALL_INNER indicates the outer ALL layout creates a single-slice inner placement, a different issue from broadcasting a small dimension. [Redistribution indicators](https://docs.aws.amazon.com/redshift/latest/dg/c_data_redistribution.html).

### 3.5 Broadcast vs redistribution: quantitative example

Consider an eight-node Redshift cluster.

- Fact table A participating data: 100 GB.
- Fact table B participating data: 50 GB.
- Small dimension participating data: 100 MB.

### Illustrative network-transfer model

[data-warehouse-diagram:rs-plan-network-model]

Use decimal GB and eight equally populated nodes. Assume a redistribution retains one eighth of participating rows locally and broadcast transfers each row to seven other nodes. For outer **100 GB**, inner **fifty GB**: colocated join exchange **zero**, inner redistribution **43.75 GB**, both redistribution **131.25 GB**, inner broadcast **350 GB**. These are logical inter-node models, not measured wire bytes or full-query traffic.

For the initial eight-node example, broadcasting a 50 GB input could produce approximately 350 GB of inter-node transfers, whereas redistributing both inputs would produce approximately 131.25 GB under the simplified assumptions.

Conversely, broadcasting a 100 MB dimension would generate approximately 700 MB of transfers.

This explains why **broadcasting is efficient for small inputs but can be extremely expensive for large inputs**.

## 4. How does Redshift choose between hash, merge and nested-loop joins?

Redshift considers join predicates, input cardinality, statistics, sort order, distribution, available resources and estimated execution costs.

### 4.1 Hash join

A hash join is commonly used for equality-based joins.

```sql
SELECT *
FROM fact_orders o
JOIN dim_customer c
    ON o.customer_id = c.customer_id;
```

Internally, it has two principal phases.

[data-warehouse-diagram:rs-plan-hash]

**Build phase:** Redshift typically takes the smaller estimated input and constructs a hash table using the join key.

**Probe phase:** Redshift processes the other input, hashes its join keys, and searches for matching entries in the hash table.

For inputs of sizes M and N, the ideal computational complexity is approximately:

**Idealized input traversal/build/probe complexity: O(M + N), excluding emitted matches and other work.**

This assumes effective hashing and excludes additional join-output costs, redistribution and disk spilling.

Advantages:

- Does not require sorted inputs.
- Efficient for large equality joins.
- Supports distributed parallel execution.

Limitations:

- The hash table requires memory.
- Large build inputs may spill to disk.
- Hot keys can overload particular slices.
- Redistribution may be required.

A hash join with **DS_DIST_NONE** can be an excellent plan. Choosing a merge join should be justified by total workload cost, not the operator name alone.

### 4.2 Merge join

A merge join takes advantage of appropriately sorted inputs.

For example:

```sql
CREATE TABLE fact_orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
COMPOUND SORTKEY(customer_id);
```

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT,
    customer_name VARCHAR(100)
)
DISTSTYLE KEY
DISTKEY(customer_id)
COMPOUND SORTKEY(customer_id);
```

Both tables are distributed and sorted by `customer_id`.

[data-warehouse-diagram:rs-plan-merge]

Redshift can traverse both sorted inputs and match equivalent keys without constructing a large hash table.

The ideal merge phase has approximately linear complexity:

**Idealized input traversal/build/probe complexity: O(M + N), excluding emitted matches and other work.**

This excludes sorting, duplicate-match output and other execution overhead.

AWS documents the following typical conditions for merge-join eligibility:

- Both tables are distributed on the joining columns.
- The joining columns have suitable sort-key alignment.
- Both tables have less than 20% unsorted rows.
- The join is not a full outer join.

These conditions make a merge join possible; they do not force the optimizer to select it.

**Design trade-off:** If most queries filter by `order_date`, making `customer_id` the leading sort key solely to obtain merge joins could reduce date-based block pruning. Optimize the overall workload rather than a single operator.

### 4.3 Nested-loop join

[data-warehouse-diagram:rs-plan-nested]

A nested-loop join examines combinations of rows from both inputs.

Example:

```sql
SELECT *
FROM fact_orders o
CROSS JOIN dim_customer c;
```

Another possible example is a non-equality join:

```sql
SELECT *
FROM fact_transactions t
JOIN dim_amount_range r
    ON t.amount >= r.min_amount
   AND t.amount < r.max_amount;
```

Conceptually:

```python
for row_a in table_a:
    for row_b in table_b:
        if join_condition(row_a, row_b):
            emit(row_a, row_b)
```

The worst-case complexity is:

**Naive worst-case candidate comparisons: O(M × N).**

If one table has 10 million records and another has 1 million records, a naive nested loop could require up to:

**Ten million × one million = ten trillion candidate comparisons (10^13).**

That is **10 trillion candidate comparisons**.

Nested loops merit inspection for missing predicates, Cartesian products and range conditions. For the shown amount-range join, ensure ranges have the intended nonoverlap and boundary rules; overlapping ranges can multiply fact rows even when execution is efficient. The formatted loop is explanatory pseudocode, not a runnable warehouse implementation.

However, they can be reasonable when one input is extremely small or when the query genuinely requires combinations of records.

### 4.4 Join algorithm comparison

| Characteristic              | Hash join                | Merge join               | Nested-loop join         |
| --------------------------- | ------------------------ | ------------------------ | ------------------------ |
| Typical predicate           | Equality                 | Equality                 | Cross join or inequality |
| Requires sorted inputs      | No                       | Yes                      | No                       |
| Requires hash table         | Yes                      | No                       | No                       |
| Ideal comparison complexity | O(M+N)                   | O(M+N)                   | O(M×N)                   |
| Large table suitability     | High                     | High when aligned        | Generally low            |
| Main concern                | Memory and spills        | Sort-key alignment       | Candidate comparisons    |
| Typical use                 | General analytical joins | Collocated sorted tables | Specialized joins        |

Actual performance depends on data movement, cardinality, output size and the physical state of the tables.

## 5. How do you identify expensive redistribution operations?

[data-warehouse-diagram:rs-plan-diagnostics]

An experienced data engineer should not rely exclusively on `EXPLAIN`. A high estimated cost is a signal to investigate, not proof of a runtime bottleneck.

I would use the following system views.

| System view         | Purpose                                    |
| ------------------- | ------------------------------------------ |
| SYS_QUERY_HISTORY   | Overall query performance                  |
| SYS_QUERY_DETAIL    | Execution details and resource usage       |
| SYS_QUERY_EXPLAIN   | Execution plan associated with a query     |
| SVV_TABLE_INFO      | Table distribution, sorting and statistics |
| SVL_QUERY_SUMMARY   | Aggregated execution-step metrics          |
| SVL_QUERY_REPORT    | Slice-level execution metrics              |
| STL_DIST            | Redistribution network activity            |
| STL_BCAST           | Broadcast network activity                 |
| STL_ALERT_EVENT_LOG | Performance-related alerts                 |

The modern `SYS` monitoring views are generally preferable as a starting point for both Redshift provisioned and Serverless environments. Legacy `STL` and `SVL` views have coverage limitations depending on the deployment and execution location.

### Step 1: Identify slow queries

```sql
SELECT
    query_id,
    start_time,
    status,
    elapsed_time / 1000000.0 AS elapsed_seconds,
    queue_time / 1000000.0 AS queue_seconds,
    execution_time / 1000000.0 AS execution_seconds,
    result_cache_hit,
    LEFT(query_text, 200) AS query_text
FROM sys_query_history
WHERE start_time >= DATEADD(day, -1, GETDATE())
  AND status = 'success'
ORDER BY elapsed_time DESC
LIMIT 20;
```

The first objective is to distinguish query execution problems from workload-management problems.

For example:

| Query | Elapsed time | Queue time | Execution time |
| ----- | ------------ | ---------- | -------------- |
| Q1    | 300 sec      | 260 sec    | 35 sec         |
| Q2    | 300 sec      | 5 sec      | 290 sec        |

For Q1, I would primarily investigate workload concurrency and resource availability.

For Q2, I would investigate the query execution plan, scans, joins, redistribution and memory usage.

[data-warehouse-diagram:rs-plan-queue]

The two chosen rows each show five seconds outside the displayed queue/execution components. These counters need not be an exhaustive nonoverlapping accounting identity. This successful-query history query excludes failed/running work; inspect those separately and retain database/query/status identity plus the actual end-to-end business latency.

### Step 2: Examine the execution plan

```text
EXPLAIN
SELECT ...
```

Look for expensive operators such as:

```text
XN Hash Join DS_DIST_BOTH
XN Hash Join DS_BCAST_INNER
XN Nested Loop
XN Sort
XN HashAggregate
```

For each expensive join, identify the join key, distribution keys, estimated input cardinalities, estimated row widths and whether the intermediate inputs could be reduced.

### Step 3: Examine actual execution metrics

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS step_name,
    duration / 1000000.0 AS segment_duration_seconds,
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
  AND LOWER(TRIM(metrics_level)) = 'step'
ORDER BY duration DESC;
```

The SYS examples use illustrative user query ID **123456**. The legacy STL/SVL examples below instead use mapped child ID **34567**; obtain the actual mapping for your execution rather than equating numeric ID families. The EXPLAIN SELECT ... fragment is a placeholder, not executable SQL.

Important columns:

| Column                    | Interpretation                                  |
| ------------------------- | ----------------------------------------------- |
| input_rows                | Rows received by an execution step              |
| output_rows               | Rows produced by an execution step              |
| input_bytes               | Input data volume                               |
| output_bytes              | Output data volume                              |
| duration                  | Duration recorded at the segment level          |
| data_skewness             | Imbalance in data distribution during execution |
| time_skewness             | Imbalance in execution time                     |
| spilled_block_local_disk  | Blocks spilled to local disk                    |
| spilled_block_remote_disk | Blocks spilled to remote storage                |

Use explicit LOWER(TRIM(metrics_level)) = step, retain query/child/stream/segment/step identity, and label duration as segment timing. It repeats across steps and may overlap other segments. SYS skewness is a zero-to-one-hundred percentage, distinct from row max/min ratios; spill fields count blocks. [SYS detail scope and units](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html).

### Step 4: Isolate broadcast and redistribution steps

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS step_name,
    input_rows,
    output_rows,
    ROUND(input_bytes / 1073741824.0, 2)
        AS input_gib,
    ROUND(output_bytes / 1073741824.0, 2)
        AS output_gib,
    duration / 1000000.0 AS segment_duration_seconds
FROM sys_query_detail
WHERE query_id = 123456
  AND LOWER(TRIM(metrics_level)) = 'step'
  AND TRIM(step_name) IN (
      'broadcast',
      'distribute'
  )
ORDER BY output_bytes DESC;
```

These metrics help establish the scale of data processed by exchange operations. Step output bytes should not automatically be interpreted as exact physical network traffic.

For an illustrative execution, suppose we observe:

| Operation             | Data processed | Associated segment duration |
| --------------------- | -------------- | --------------------------- |
| Scan orders           | 200 GB         | 20 sec                      |
| Scan payments         | 100 GB         | 15 sec                      |
| Redistribute orders   | 150 GB         | 70 sec                      |
| Redistribute payments | 80 GB          | 40 sec                      |
| Hash join             | 230 GB         | 80 sec                      |
| Aggregate             | 10 GB          | 10 sec                      |

### Execution bottleneck analysis

[data-warehouse-diagram:rs-plan-exchanges]

Chosen associated segment times: scans **twenty/fifteen seconds**, exchanges **seventy/forty**, hash join **eighty**, aggregation **ten**. These are not exclusive operator timings or serial additive stages. Keep the table's logical processed volumes separate from actual network counters.

The high-volume exchange operations and expensive join are primary investigation targets.

I would first explore reducing the inputs or collocating the tables rather than immediately increasing cluster capacity.

### Step 5: Examine actual network traffic on a provisioned main cluster

Where supported, `STL_DIST` provides more direct evidence of redistribution activity.

```sql
SELECT
    query,
    segment,
    step,
    SUM(rows) AS rows_sent,
    ROUND(SUM(bytes) / 1073741824.0, 2)
        AS network_gib
FROM stl_dist
WHERE query = 34567
GROUP BY query, segment, step
ORDER BY network_gib DESC;
```

For broadcasts:

```sql
SELECT
    query,
    segment,
    step,
    SUM(rows) AS rows_sent,
    ROUND(SUM(bytes) / 1073741824.0, 2)
        AS network_gib
FROM stl_bcast
WHERE query = 34567
GROUP BY query, segment, step
ORDER BY network_gib DESC;
```

STL_DIST and STL_BCAST record exchange activity for main provisioned-cluster queries, excluding Concurrency Scaling and Serverless. Restrict to the actual legacy child and step scope and authorized visibility; byte aggregates are query-step counters, not all cluster traffic, protocol overhead or billed transfer. [Redistribution counters](https://docs.aws.amazon.com/redshift/latest/dg/r_STL_DIST.html), [broadcast counters](https://docs.aws.amazon.com/redshift/latest/dg/r_STL_BCAST.html).

### Step 6: Identify disk spills

A large redistribution can be followed by an expensive hash join that exceeds the memory available to the query.

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS step_name,
    spilled_block_local_disk,
    spilled_block_remote_disk
FROM sys_query_detail
WHERE query_id = 123456
  AND LOWER(TRIM(metrics_level)) = 'step'
  AND (
      spilled_block_local_disk > 0
      OR spilled_block_remote_disk > 0
  )
ORDER BY spilled_block_remote_disk DESC,
         spilled_block_local_disk DESC;
```

Potential solutions include filtering earlier, reducing row width, pre-aggregating data, eliminating skew, reviewing WLM resources and scaling compute when justified.

[data-warehouse-diagram:rs-plan-spill]

Redshift can spill intermediate data to local storage and subsequently to Amazon S3. Remote spills are particularly important when diagnosing resource-intensive queries.

### Step 7: Identify execution skew

A query may have an efficient redistribution strategy but still perform poorly because one slice receives substantially more work.

Consider eight slices processing a distributed join:

### Skewed execution across slices

[data-warehouse-diagram:rs-plan-skew]

Chosen row values in millions: **twelve, ten, eleven, thirteen, ninety-five, twelve, ten, eleven**. They total **174 million**, so the busiest slice holds **95 / 174 = 54.60%** (correcting the pasted 51.6%). Max/min is **9.5×**, average **21.75 million**, max/average **4.37×**. When sourced from SVL_QUERY_REPORT, these are step outputs rather than every input row processed.

Most slices finish early, but the overall execution stage remains constrained by the busiest slice.

In the legacy provisioned-cluster views, slice-level skew can be investigated using:

```sql
SELECT
    segment,
    step,
    COUNT(DISTINCT slice) AS reported_slices,
    MAX(rows) AS max_rows,
    MIN(rows) AS min_rows,
    AVG(rows::DOUBLE PRECISION) AS avg_rows,
    MAX(rows)::DECIMAL(38,2)
        / NULLIF(AVG(rows::DOUBLE PRECISION), 0) AS max_to_avg_ratio
FROM svl_query_report
WHERE query = 34567
GROUP BY segment, step
ORDER BY max_to_avg_ratio DESC;
```

The revised legacy query uses floating-point AVG to avoid integer truncation and records reported slice count. Include zero-output/missing slices in diagnosis; NULL ratios from zero denominators need investigation, while intentionally serial final stages can be valid. SVL_QUERY_REPORT reports step output rows and per-slice segment timing. [Legacy output semantics](https://docs.aws.amazon.com/redshift/latest/dg/r_SVL_QUERY_REPORT.html). Potential causes include low cardinality, NULL-heavy/hot keys and selective date filters concentrating work.

### Step 8: Examine query alerts

For supported provisioned-cluster executions:

```sql
SELECT
    query,
    event,
    solution,
    event_time
FROM stl_alert_event_log
WHERE query = 34567
ORDER BY event_time;
```

Redshift can flag performance issues such as stale or missing statistics, costly redistribution, broadcasts, nested-loop joins and serial execution. The absence of an alert does not prove that a query is optimal.

## 6. How do stale statistics affect query execution?

Redshift uses statistical metadata to estimate the cost of different execution strategies.

These statistics help the optimizer estimate table sizes, distinct-value counts, filter selectivity, input cardinalities and join-output cardinalities.

### 6.1 Example: Incorrect broadcast decision

Suppose the last collected statistics indicate:

| Table         | Estimated rows | Actual rows |
| ------------- | -------------- | ----------- |
| fact_orders   | 1 billion      | 1 billion   |
| fact_payments | 100,000        | 100 million |

After a large incremental load, the payment table has grown substantially, but its statistics have not been refreshed.

The optimizer may still believe that the payment table is small enough to broadcast.

### Cardinality estimation error

[data-warehouse-diagram:rs-plan-statistics]

Independent payment-table example: **100,000 estimated versus one hundred million actual = 1,000× underestimate**. The later catalog table uses another illustrative five-hundred-million-row payment scenario; these are not one observed snapshot.

Potential consequences include:

| Optimizer decision             | Consequence                        |
| ------------------------------ | ---------------------------------- |
| Broadcast underestimated table | Excessive network traffic          |
| Select wrong hash-build input  | Large memory requirements          |
| Choose inefficient join order  | Huge intermediate datasets         |
| Underestimate join output      | Inadequate resource planning       |
| Misjudge filter selectivity    | Inefficient scans or join strategy |

A cardinality error early in a multi-join plan can influence every subsequent optimizer decision.

### 6.2 Identify stale statistics

[data-warehouse-diagram:rs-plan-table-health]

```sql
SELECT
    table_id,
    "schema",
    "table",
    tbl_rows,
    size AS size_mb,
    diststyle,
    sortkey1,
    unsorted,
    stats_off,
    skew_rows
FROM svv_table_info
ORDER BY stats_off DESC;
```

Illustrative output:

| Table         | Rows | stats_off | unsorted | skew_rows |
| ------------- | ---- | --------- | -------- | --------- |
| fact_orders   | 1B   | 2%        | 5%       | 1.10      |
| fact_payments | 500M | 65%       | 8%       | 1.20      |
| dim_customer  | 10M  | 0%        | 2%       | 1.05      |
| fact_refunds  | 100M | 25%       | 32%      | 4.80      |

Here, I would investigate:

- `fact_payments`: significantly stale statistics.
- `fact_refunds`: stale statistics, unsorted data and skew.
- `fact_orders`: relatively healthy physical organization based on these indicators.

stats_off is a zero-to-one-hundred staleness indicator, not the exact percentage of modified rows; skew_rows is a row max/min ratio. The view omits empty tables and reports connected-database objects with restricted visibility. tbl_rows includes unreclaimed deleted versions; size counts one-MB blocks. [Table diagnostic semantics](https://docs.aws.amazon.com/redshift/latest/dg/r_SVV_TABLE_INFO.html).

### 6.3 Refresh statistics using ANALYZE

Analyze the complete table:

```sql
ANALYZE fact_payments;
```

Analyze specific columns:

```sql
ANALYZE fact_payments (
    customer_id,
    order_id,
    payment_date
);
```

Analyze columns identified as important to query predicates and physical design:

```sql
ANALYZE fact_payments PREDICATE COLUMNS;
```

Redshift supports automatic statistics maintenance, but targeted manual analysis can be useful after large CDC loads, historical backfills or significant changes in value distribution.

### 6.4 ANALYZE threshold

Redshift's default analyze threshold is 10% changed rows.

An `ANALYZE` operation may be skipped if the change percentage is below the configured threshold.

For a billion-row table, even a 1% change represents 10 million rows. Those rows could materially change the distribution of recent dates or frequently queried customers.

You can temporarily lower the threshold:

```sql
SET analyze_threshold_percent TO 1;

ANALYZE fact_payments PREDICATE COLUMNS;

RESET analyze_threshold_percent;
```

To prevent threshold-based skipping:

```sql
SET analyze_threshold_percent TO 0;

ANALYZE fact_payments;

RESET analyze_threshold_percent;
```

Use dedicated sessions or restore the exact previous threshold. RESET returns the configured default, not necessarily the prior setting. Confirm whether ANALYZE ran or skipped, and that the intended columns were included. PREDICATE COLUMNS can fall back to all columns if none are marked; CTAS/temp CTAS already collect initial statistics. [ANALYZE behavior](https://docs.aws.amazon.com/redshift/latest/dg/r_ANALYZE.html).

### 6.5 ANALYZE vs VACUUM

These commands solve different problems.

| Feature                                    | ANALYZE | VACUUM                   |
| ------------------------------------------ | ------- | ------------------------ |
| Updates optimizer statistics               | Yes     | Not its primary purpose  |
| Restores physical sort order               | No      | Depending on vacuum type |
| Reclaims space from deleted rows           | No      | Depending on vacuum type |
| Addresses inaccurate cardinality estimates | Yes     | Not directly             |
| Improves physical data organization        | No      | Yes                      |

For example:

```sql
VACUUM SORT ONLY fact_orders;

ANALYZE fact_orders PREDICATE COLUMNS;
```

Redshift also performs automatic background maintenance. Manual vacuum operations should be driven by measured unsortedness, deleted rows and workload impact rather than executed indiscriminately.

## 7. How would you optimize joins between two large fact tables?

This is a common production scenario in e-commerce, banking, lending, insurance and financial analytics.

Suppose we have two tables:

| Property         | fact_orders       | fact_payments       |
| ---------------- | ----------------- | ------------------- |
| Rows             | 2 billion         | 3 billion           |
| Storage size     | 500 GB            | 700 GB              |
| Grain            | One row per order | One row per payment |
| Distribution key | order_id          | payment_id          |
| Sort key         | order_date        | payment_date        |

Business requirement for the corrected examples: include **all orders placed in November 2026**, with captured payments whose defined payment_date is before December first. Unpaid orders contribute zero payments. Assume exactly one validated order-header row per order_id, consistent customer ownership/currency and deduplicated payment facts; confirm whether payment_date actually means capture time and how status/history/reversals define the report.

### 7.1 Initial problematic query

```sql
SELECT
    o.customer_id,
    SUM(o.order_amount) AS total_order_amount,
    SUM(p.payment_amount) AS total_payment_amount
FROM fact_orders o
JOIN fact_payments p
    ON o.order_id = p.order_id
WHERE o.order_date >= '2026-11-01'
  AND o.order_date <  '2026-12-01'
  AND p.payment_date < '2026-12-01'
  AND p.payment_status = 'CAPTURED'
GROUP BY o.customer_id;
```

A possible execution plan:

```text
XN HashAggregate
  -> XN Hash Join DS_DIST_INNER
       Hash Cond: o.order_id = p.order_id

       -> XN Seq Scan on fact_orders
            Filter: order_date ...

       -> XN Hash
            -> XN Seq Scan on fact_payments
                 Filter: payment_date ...
```

There are two major problems:

**Performance problem:** Payments are distributed by `payment_id`, whereas the join requires `order_id`. Redshift may redistribute a large payment dataset.

**Correctness problem:** An order may have multiple payments, which duplicates the order amount in the joined result.

### 7.2 Step 1: Validate the grain and prevent fan-out

Consider an order worth ₹10,000 with three associated payments.

**Orders**

| order_id | order_amount |
| -------- | ------------ |
| 101      | ₹10,000      |

**Payments**

| payment_id | order_id | payment_amount |
| ---------- | -------- | -------------- |
| 1001       | 101      | ₹3,000         |
| 1002       | 101      | ₹4,000         |
| 1003       | 101      | ₹3,000         |

After joining:

| order_id | order_amount | payment_amount |
| -------- | ------------ | -------------- |
| 101      | ₹10,000      | ₹3,000         |
| 101      | ₹10,000      | ₹4,000         |
| 101      | ₹10,000      | ₹3,000         |

[data-warehouse-diagram:rs-plan-fact-grain]

A ten-thousand-rupee order with captured payments **three thousand + four thousand + three thousand** yields **thirty thousand** when its order amount is summed after the raw one-to-many join. Correct order value remains **ten thousand**.

The first optimization is not a distribution change. It is correcting the analytical grain.

### 7.3 Step 2: Pre-aggregate the payment table

```sql
WITH order_payments AS (
    SELECT
        order_id,
        SUM(payment_amount) AS total_payment_amount
    FROM fact_payments
    WHERE payment_date < '2026-12-01'
      AND payment_status = 'CAPTURED'
    GROUP BY order_id
)
SELECT
    o.customer_id,
    SUM(o.order_amount) AS total_order_amount,
    SUM(COALESCE(p.total_payment_amount, 0)) AS total_payment_amount
FROM fact_orders o
LEFT JOIN order_payments p
    ON o.order_id = p.order_id
WHERE o.order_date >= '2026-11-01'
  AND o.order_date <  '2026-12-01'
GROUP BY o.customer_id;
```

The payment input now has at most one row per order.

[data-warehouse-diagram:rs-plan-payments]

Benefits include correct business metrics, smaller join inputs, reduced intermediate cardinality, lower memory requirements and potentially less network traffic.

However, pre-aggregation itself can require redistribution when the grouping key is not aligned with the distribution key.

The corrected query uses LEFT JOIN and COALESCE to keep unpaid orders with zero payments, matching the stated all-orders cohort. INNER JOIN would instead answer a matched-payment cohort. NULL order IDs, duplicates and invalid amounts need explicit validation; the query does not repair them.

### 7.4 Step 3: Collocate both tables on the joining key

[data-warehouse-diagram:rs-plan-physical]

If order-to-payment joins are a major workload pattern, consider distributing both tables by `order_id`.

```sql
ALTER TABLE fact_payments
ALTER DISTKEY order_id;
```

The resulting physical design:

| Table         | Distribution key | Sort key     |
| ------------- | ---------------- | ------------ |
| fact_orders   | order_id         | order_date   |
| fact_payments | order_id         | payment_date |

An expected plan for a compatible direct join:

```text
XN Hash Join DS_DIST_NONE
  Hash Cond: o.order_id = p.order_id
```

This eliminates redistribution for that join when both inputs retain compatible distribution.

It can also improve payment aggregations grouped by `order_id`, since payments for the same order are collocated.

Before changing the distribution key of a 700 GB production table, assess the impact on other joins, storage skew, maintenance windows, ongoing ingestion and table-reorganization costs.

A table can have only one explicit distribution-key column, so optimizing one join pattern may make another more expensive.

### 7.5 Step 4: Consider temporary tables for workload-specific optimization

[data-warehouse-diagram:rs-plan-temporary]

Sometimes the existing distribution key must remain unchanged because other critical queries depend on it.

Instead of redesigning the entire table, materialize a filtered, redistributed intermediate dataset.

```sql
CREATE TEMP TABLE tmp_orders
DISTSTYLE KEY
DISTKEY(order_id)
SORTKEY(order_id)
AS
SELECT
    order_id,
    customer_id,
    order_amount
FROM fact_orders
WHERE order_date >= '2026-11-01'
  AND order_date <  '2026-12-01';
```

Next, aggregate only payments relevant to those orders:

```sql
CREATE TEMP TABLE tmp_payments
DISTSTYLE KEY
DISTKEY(order_id)
SORTKEY(order_id)
AS
SELECT
    p.order_id,
    SUM(p.payment_amount) AS total_payment_amount
FROM fact_payments p
JOIN tmp_orders o
    ON p.order_id = o.order_id
WHERE p.payment_date < '2026-12-01'
  AND p.payment_status = 'CAPTURED'
GROUP BY p.order_id;
```

Refresh statistics if necessary:

```sql
ANALYZE tmp_orders;

ANALYZE tmp_payments;
```

Execute the final query:

```sql
SELECT
    o.customer_id,
    SUM(o.order_amount) AS total_order_amount,
    SUM(COALESCE(p.total_payment_amount, 0)) AS total_payment_amount
FROM tmp_orders o
LEFT JOIN tmp_payments p
    ON o.order_id = p.order_id
GROUP BY o.customer_id;
```

The final join may produce:

```text
XN Merge Join DS_DIST_NONE
```

Or:

```text
XN Hash Join DS_DIST_NONE
```

Both join algorithms are potentially efficient. The revised final join is LEFT, preserving unpaid orders. tmp_orders must have unique order_id values: duplicate order headers would multiply payments during the temporary aggregation and again in the final join. Validate uniqueness and intended keys before creating tmp_payments. Use the same session for the temp-table workflow.

The temporary-table strategy is particularly useful when intermediate results are reused in multiple reporting queries.

Staging adds scans, writes, storage and possibly redistribution; the initial payment/order join may still move data. CTAS ordinarily collects initial statistics, so subsequent ANALYZE is conditional. Temp-table queries also have Concurrency Scaling eligibility restrictions. Measure the entire workflow with applicable workload isolation, not only the final join.

### 7.6 Step 5: Reduce unnecessary data scans

[data-warehouse-diagram:rs-plan-pruning]

Avoid applying functions to sort-key columns unnecessarily.

Less efficient:

```text
WHERE DATE_TRUNC('month', order_date)
      = '2026-11-01'
```

Prefer a direct range predicate:

```text
WHERE order_date >= '2026-11-01'
  AND order_date <  '2026-12-01'
```

The range predicate makes it easier for Redshift to exploit block-level min-max metadata.

Similarly, avoid unnecessary column selection:

```sql
SELECT *
FROM fact_orders;
```

Prefer:

```sql
SELECT
    order_id,
    customer_id,
    order_amount
FROM fact_orders;
```

Narrower projections can reduce scanning, hash-table size, data-transfer volume and memory consumption.

Also, filter both join inputs when the predicates are logically valid for the business requirement. Never introduce a payment-date restriction merely for performance if it would exclude legitimate payments.

### 7.7 Step 6: Choose the right distribution key

[data-warehouse-diagram:rs-plan-keys]

A good distribution key should satisfy two competing objectives:

1. Collocate frequently joined data.
2. Distribute work evenly across slices.

Consider these candidates for `fact_payments`:

| Column         | Distribution characteristics             | Suitability                            |
| -------------- | ---------------------------------------- | -------------------------------------- |
| payment_id     | High cardinality, usually balanced       | Good balance, poor order-join locality |
| order_id       | High cardinality, frequently joined      | Strong candidate                       |
| customer_id    | High cardinality, possible hot customers | Workload dependent                     |
| payment_status | Very low cardinality                     | Poor                                   |
| payment_date   | Potentially uneven under date filtering  | Usually risky                          |
| country_id     | Low cardinality, uneven volumes          | Generally poor                         |

Check the frequency distribution before making the change:

```sql
SELECT
    order_id,
    COUNT(*) AS row_count
FROM fact_payments
GROUP BY order_id
ORDER BY row_count DESC
LIMIT 20;
```

Check NULL values:

```sql
SELECT
    COUNT(*) AS total_rows,
    COUNT(*) - COUNT(order_id) AS null_rows,
    APPROXIMATE COUNT(DISTINCT order_id)
        AS distinct_order_ids
FROM fact_payments;
```

High cardinality alone does not guarantee balanced distribution. A column containing millions of distinct values can still have one disproportionately frequent key.

### 7.8 Step 7: Handle skewed large-table joins

Suppose one customer is responsible for 30% of all transactions.

Distributing by `customer_id` may collocate the join but send approximately 30% of the transaction workload to one slice.

Potential approaches:

| Technique                          | When to use                                          |
| ---------------------------------- | ---------------------------------------------------- |
| Alternative distribution key       | Another well-balanced join key exists                |
| Pre-aggregation                    | Detailed records are not required                    |
| Separate hot-key processing        | A few keys dominate the data                         |
| Composite derived distribution key | Multiple columns together form a valid join identity |
| Salting                            | Severe hot-key skew with a compatible join strategy  |
| EVEN distribution                  | No suitable balanced distribution key exists         |

For salting, matching rows must be deliberately assigned compatible salt values, or the appropriate smaller input must be replicated across salt buckets. Independently adding random salt to both sides would cause valid matches to be lost.

[data-warehouse-diagram:rs-plan-salting]

Salting also adds complexity, so I would typically consider it only after simpler physical-design and query-rewriting options.

### 7.9 Step 8: Consider a materialized view or aggregate table

[data-warehouse-diagram:rs-plan-materialized]

If the same large fact-to-fact join runs hundreds of times per day, repeatedly computing it may be unnecessary.

```sql
CREATE MATERIALIZED VIEW mv_order_payments
DISTSTYLE KEY
DISTKEY(order_id)
SORTKEY(order_id)
AS
SELECT
    order_id,
    SUM(payment_amount) AS total_payment_amount
FROM fact_payments
WHERE payment_status = 'CAPTURED'
GROUP BY order_id;
```

Refresh it when required:

```sql
REFRESH MATERIALIZED VIEW mv_order_payments;
```

This moves payment aggregation work away from individual reporting queries.

Materialized views introduce storage, maintenance and freshness trade-offs. Whether refreshes can be incremental depends on the view definition and supported functionality.

In this particular example, the materialized view represents all captured payments. It cannot directly reproduce a historical as-of-date report without retaining the appropriate temporal grain, such as `order_id` and `payment_date`.

## 8. How would you measure whether optimization was successful?

Performance optimization must be validated with actual metrics rather than estimated costs alone.

### 8.1 Disable result caching during benchmarks

```sql
SET enable_result_cache_for_session TO OFF;
```

Run the original and optimized queries multiple times under comparable workload conditions.

The following RESET restores the configured default, which may differ from the original session value. Capture the prior setting and restore that exact value after the test:

```sql
RESET enable_result_cache_for_session;
```

Disabling result reuse does not flush data/code caches or disable materialized-view rewriting. Keep source versions, query semantics, capacity and concurrent workload comparable, and isolate each mechanism when attributing improvement. Include temporary creation, aggregation, refresh and maintenance costs in workload-level tests.

### 8.2 Compare execution metrics

Suppose the following results were observed in a hypothetical benchmark:

[data-warehouse-diagram:rs-plan-benchmark]

Hypothetical endpoints: runtime **480 → thirty-five seconds**, **13.71× faster / 92.71% lower**; redistribution **350 → five GB**, **98.57% lower**; scan **600 → eighty GB**, **86.67% lower**; recorded spill **eighty → zero GB**, **100% lower** in this sample. Residual five-GB network traffic can occur elsewhere even when the inspected join has DS_DIST_NONE.

| Metric                      | Before        | After         |
| --------------------------- | ------------- | ------------- |
| Join distribution           | DS_DIST_INNER | DS_DIST_NONE  |
| Execution time              | 480 seconds   | 35 seconds    |
| Network transfer            | 350 GB        | 5 GB          |
| Scanned data                | 600 GB        | 80 GB         |
| Disk spill                  | 80 GB         | 0 GB          |
| Business metric correctness | Fan-out issue | Correct grain |

These numbers are illustrative rather than measured on an actual Redshift cluster. The examples demonstrate how to evaluate an optimization; they are not guaranteed performance improvements.

### 8.3 Validate business correctness

[data-warehouse-diagram:rs-plan-validation]

Validate row counts, distinct business keys, aggregate measures, unmatched records, NULL handling and historical reporting semantics.

For example, check the grain of the aggregated payment dataset:

```sql
SELECT
    order_id,
    COUNT(*) AS row_count
FROM tmp_payments
GROUP BY order_id
HAVING COUNT(*) > 1;
```

Expected result: zero rows.

EXCEPT in both directions checks distinct row membership, not duplicate multiplicity, so also compare full row counts and per-key multiplicity. Validate unique orders, independent payment sums, unpaid orders, NULLs, statuses, time boundaries and currency rules at the same committed source version.

In this case, however, the original query contained a fan-out bug. The optimized query should be validated against the correct business definition rather than expected to reproduce the incorrect original totals.

### 8.4 Validate workload-level performance

In production, evaluate more than the latency of a single query.

| Metric                   | Reason                                      |
| ------------------------ | ------------------------------------------- |
| P50, P95 and P99 latency | Identify typical and worst-case performance |
| Query throughput         | Measure overall warehouse capacity          |
| WLM queue time           | Identify resource contention                |
| Network activity         | Detect expensive exchange operations        |
| Disk spills              | Identify memory pressure                    |
| CPU utilization          | Identify compute bottlenecks                |
| Load duration            | Detect ingestion regressions                |
| Storage and compute cost | Measure economic impact                     |
| Data freshness           | Ensure aggregate tables meet reporting SLAs |

A change that improves one report by 90% but significantly slows hundreds of other reports may not be a good production optimization.

## 9. Production troubleshooting decision tree

Multiple bottlenecks can coexist. Repeat the analysis after each significant change.

[data-warehouse-diagram:rs-plan-decision]

## 10. Production query optimization checklist

### Redshift optimization checklist

#### Execution plan analysis

- Capture the baseline query performance.
- Run EXPLAIN and inspect join order.
- Identify expensive broadcast and redistribution operations.
- Compare estimated and actual cardinalities.

#### Physical table design

- Check distribution keys and distribution styles.
- Identify storage and execution skew.
- Check sort keys and unsorted rows.
- Verify statistics and run targeted ANALYZE when necessary.

#### SQL optimization

- Apply selective predicates early.
- Remove unnecessary columns.
- Validate fact-table grains and join cardinality.
- Pre-aggregate large inputs where appropriate.
- Eliminate unnecessary cross joins and sorting.

#### Runtime and production validation

- Check memory pressure and disk spills.
- Investigate queue time and concurrency.
- Benchmark with result caching disabled.
- Validate business metrics and reconciliation totals.
- Measure performance across representative workloads.
- Monitor regressions after deployment.

## 11. Common senior-level interview follow-up questions

| Interview question                                            | Expected answer                                                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Is DS_DIST_NONE always fast?                                  | No. Skew, spills and large intermediate results can still make it slow.                                      |
| Is DS_BCAST_INNER always bad?                                 | No. Broadcasting a small filtered input is often efficient.                                                  |
| Can a hash join outperform a merge join?                      | Yes. Particularly when inputs are unsorted or the hash-build input is small.                                 |
| Does EXPLAIN execute the query?                               | No. It provides an estimated execution plan.                                                                 |
| Does a high estimated cost guarantee a slow query?            | No. Actual runtime metrics are needed.                                                                       |
| Can we define multiple distribution keys?                     | No. A table supports one explicit distribution-key column.                                                   |
| Can the same column be a DISTKEY and SORTKEY?                 | Yes. This can help enable merge joins.                                                                       |
| Can fresh statistics eliminate redistribution?                | Not directly, but they can help the optimizer select a better execution strategy.                            |
| Does ANALYZE sort the table?                                  | No.                                                                                                          |
| Does a CTE guarantee materialization?                         | No. The optimizer determines how to execute and potentially reuse it.                                        |
| Should large fact tables use DISTSTYLE ALL?                   | Generally no, because replication increases storage and maintenance overhead.                                |
| Can a collocated join still spill to disk?                    | Yes. Collocation does not guarantee sufficient memory.                                                       |
| Can a high-cardinality DISTKEY cause skew?                    | Yes, if some key values occur disproportionately often.                                                      |
| Should we increase cluster size immediately for slow queries? | No. First identify whether the bottleneck is SQL design, distribution, memory, scans or workload contention. |
| Does LIMIT always reduce the amount of data scanned?          | No. Joins, aggregations and sorts may need to process large inputs before applying LIMIT.                    |

## 12. Interview-ready answer

If I were asked this question in a Senior Data Engineer interview, I would answer:

> I approach Redshift query optimization in three layers: execution-plan analysis, physical table design and runtime performance analysis.
>
> First, I use EXPLAIN to understand the join order, estimated cardinalities, scan operations, join algorithms and redistribution indicators. DS_DIST_NONE means the inputs are already collocated, DS_DIST_BOTH means both inputs require redistribution, and DS_BCAST_INNER means the inner input is replicated across compute nodes.
>
> I then use SYS_QUERY_HISTORY and SYS_QUERY_DETAIL to investigate actual execution time, queue time, data volumes, distribution skew and disk spills. This is important because EXPLAIN provides estimates rather than actual runtime measurements.
>
> Redshift generally uses hash joins for equality joins, merge joins when both inputs have compatible distribution and sorting, and nested-loop joins primarily for Cartesian products and some inequality conditions.
>
> I also inspect SVV_TABLE_INFO to identify stale statistics, unsorted data and distribution skew. Stale statistics can cause incorrect cardinality estimates, inefficient join ordering and expensive broadcast decisions. I use targeted ANALYZE operations to refresh statistics when required.
>
> For joins between two large fact tables, I first validate their grains to prevent fan-out and double-counting. I then reduce the input datasets using predicate pushdown, column projection and pre-aggregation. If the join is a frequent workload pattern, I evaluate collocating both tables using a common, well-balanced distribution key. Alternatively, I use temporary tables or materialized views to optimize recurring workloads.
>
> Finally, I benchmark the complete workload using actual execution metrics and validate business correctness before deploying the optimization to production.

The most important principle to remember is that **Redshift optimization is not simply about choosing the fastest join algorithm. It is about reducing the amount of data scanned, moved, materialized and processed while maintaining balanced parallelism and correct business results.**

### Official AWS documentation

For further study, the most relevant references are [Creating and interpreting a query plan](https://docs.aws.amazon.com/redshift/latest/dg/c-the-query-plan.html), [Evaluating data redistribution](https://docs.aws.amazon.com/redshift/latest/dg/c_data_redistribution.html), [SYS_QUERY_DETAIL](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html), [Query performance improvement](https://docs.aws.amazon.com/redshift/latest/dg/query-performance-improvement-opportunities.html) and [ANALYZE](https://docs.aws.amazon.com/redshift/latest/dg/r_ANALYZE.html).
