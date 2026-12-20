# What is data skew, and how does it affect a distributed data warehouse?

**Data skew is a condition in which data or computational workload is distributed unevenly across the nodes, partitions, slices, or execution workers of a distributed system.**

## 1. What is data skew?

Modern distributed data warehouses, such as Amazon Redshift, Snowflake and Google BigQuery, rely on massively parallel processing (MPP) to execute analytical queries.

The fundamental objective of MPP is to divide a large workload into smaller workloads that can be processed simultaneously.

However, parallel processing is most effective when the workload is reasonably balanced.

Consider a table containing 100 million transactions distributed across eight workers.

[data-warehouse-diagram:skew-balanced-worker-comparison]

Worker 1 processes 70% of the entire workload while the remaining workers process only 30%.

In the balanced scenario, every worker processes 12.5 million records.

In the skewed scenario, Worker 1 processes 70 million records. Even if all other workers finish early, the query may still need to wait for Worker 1 to complete before proceeding to the next dependent execution stage.

This slow worker is commonly referred to as a **straggler**.

A simplified execution-time model is:

**Synchronized stage duration ≈ max(T₁, T₂, …, Tₙ).**

The completion time of a synchronized parallel stage is largely determined by its slowest worker, rather than its average worker.

## 2. How does data skew affect warehouse performance?

Assume every worker can process one million records per second, ignoring network, scheduling and other overheads.

| Metric                       | Balanced     | Skewed       |
| ---------------------------- | ------------ | ------------ |
| Total records                | 100 million  | 100 million  |
| Workers                      | 8            | 8            |
| Average records per worker   | 12.5 million | 12.5 million |
| Maximum records per worker   | 12.5 million | 70 million   |
| Stage execution time         | 12.5 seconds | 70 seconds   |
| Effective worker utilization | 100%         | 17.9%        |

The skewed stage takes approximately **5.6 times longer**, even though the amount of data and available computing capacity remain unchanged.

Data skew introduces several production problems:

- **Increased query latency:** A single overloaded worker delays an entire execution stage.
- **Poor resource utilization:** Other workers remain idle while the overloaded worker continues processing.
- **Memory exhaustion:** A skewed partition may contain more data than the worker's available memory.
- **Disk spilling:** Intermediate hash tables, sorts and aggregations may spill to disk.
- **Network bottlenecks:** Excessive shuffle traffic may be directed toward a small number of workers.
- **Higher infrastructure costs:** Compute resources remain allocated longer than necessary.
- **Unpredictable SLAs:** Query performance varies depending on the distribution of incoming data.
- **Reduced concurrency:** Expensive, long-running queries consume resources that could otherwise serve other workloads.

Simply increasing the number of workers does not necessarily solve skew. If a particular key must always be processed by a single partition, that partition can remain overloaded regardless of cluster size.

## 3. What is the difference between storage skew and execution skew?

Data skew can occur at two different levels: when data is stored and when data is processed.

### 3.1 Storage skew

Storage skew occurs when the physical data of a table is unevenly distributed across storage partitions, nodes or slices.

Consider an Amazon Redshift table:

```sql
CREATE TABLE transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    country VARCHAR(50),
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(country);
```

Assume the table contains one billion transactions.

| Country   | Records     | Percentage |
| --------- | ----------- | ---------- |
| India     | 700 million | 70%        |
| USA       | 150 million | 15%        |
| UK        | 80 million  | 8%         |
| Germany   | 50 million  | 5%         |
| Australia | 20 million  | 2%         |

When hash distribution is applied:

**Conceptual distribution slice = hash(country) modulo N.**

All records belonging to India are assigned to the same logical distribution slice.

[data-warehouse-diagram:skew-country-storage-placement]

Consequently, one slice holds at least 700 million records, while some slices may contain no records at all.

This skew is persistent and can affect multiple queries.

A better distribution strategy might be:

```sql
DISTSTYLE KEY
DISTKEY(customer_id);
```

However, this is only appropriate if customer IDs are reasonably uniformly distributed and useful for the query workload.

Alternatively:

```sql
DISTSTYLE EVEN;
```

This prioritizes balanced row distribution but sacrifices automatic colocation for joins on a particular key.

### 3.2 Execution skew

Execution skew occurs when a particular query generates an uneven computational workload, even though the underlying tables may be stored uniformly.

Consider a transactions table evenly distributed using `transaction_id`.

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM transactions
GROUP BY customer_id;
```

Initially, every worker scans approximately the same number of transactions.

However, to perform the final aggregation, intermediate records or partial aggregate states may need to be redistributed by `customer_id`.

If a particular customer has 300 million transactions, a plan that shuffles the underlying rows without effective local aggregation can produce a disproportionately large partition.

[data-warehouse-diagram:skew-exchange-execution]

The table was initially balanced, but the query's redistribution operation introduced skew.

### 3.3 Storage skew vs execution skew

| Aspect                         | Storage skew                  | Execution skew                                    |
| ------------------------------ | ----------------------------- | ------------------------------------------------- |
| Occurs during                  | Data ingestion and storage    | Query execution                                   |
| Nature                         | Persistent                    | Query-dependent                                   |
| Primary cause                  | Poor physical distribution    | Uneven intermediate workload                      |
| Scope                          | Potentially many queries      | Particular queries or stages                      |
| Common operations              | Table loading and scanning    | Joins, aggregations, sorting, windows             |
| Detection                      | Table distribution statistics | Runtime execution statistics                      |
| Resolution                     | Change table distribution     | Rewrite queries or redistribute intermediate data |
| Can occur in a balanced table? | No, by definition             | Yes                                               |

Execution skew can also arise when workers receive similar numbers of records but the cost of processing each record differs significantly.

For example, one worker processes deeply nested JSON documents while another processes small, simple JSON documents.

This is sometimes referred to as **computational skew**.

## 4. Why can high-cardinality columns still cause skew?

A common misconception is:

> A high-cardinality column is always a good distribution key.

This is incorrect.

Cardinality measures the number of distinct values. It does not measure how uniformly records are distributed among those values.

### 4.1 High cardinality with uneven frequency

Consider an e-commerce platform with:

- 1 billion transactions.
- 10 million distinct customer IDs.
- One corporate customer generating 400 million transactions.
- All remaining customers generating 600 million transactions.

| One-billion-row customer distribution | Rows | Share |
| --- | --- | --- |
| One hot corporate customer | 400 million | 40% |
| Other 9,999,999 customers combined | 600 million | 60% |

Despite having 10 million distinct customer IDs, distributing by `customer_id` sends at least 40% of the transactions to one hash partition.

With 100 execution partitions, the ideal workload is:

**Ideal average = 1,000,000,000 / 100 = 10,000,000 rows per partition.**

However, the hot customer alone contributes 400 million rows.

**Minimum hot-key skew factor = 400,000,000 / 10,000,000 = 40×.**

One partition receives at least 40 times the average workload.

A good hash function cannot solve this problem because identical input keys must map to identical output hash values.

### 4.2 High cardinality in the table but low cardinality after filtering

Consider a table containing ten years of daily transactions.

The distribution key is `transaction_date`, containing approximately 3,650 distinct dates.

The full table might be reasonably balanced across 32 slices.

However, consider:

```sql
SELECT SUM(amount)
FROM transactions
WHERE transaction_date = DATE '2026-12-01';
```

All qualifying rows have the same distribution key.

The query may process the relevant rows on a single slice, significantly reducing effective parallelism.

AWS specifically recommends evaluating the cardinality of the filtered dataset rather than only that of the complete table when selecting Redshift distribution keys; see the [distribution-key guidance](https://docs.aws.amazon.com/redshift/latest/dg/c_best-practices-best-dist-key.html).

### 4.3 Cardinality vs frequency distribution

| Distribution key      | Cardinality    | Frequency distribution     | Suitability           |
| --------------------- | -------------- | -------------------------- | --------------------- |
| Unique transaction ID | Very high      | Uniform                    | Excellent for balance |
| Customer ID           | High           | Possibly uneven            | Requires validation   |
| Tenant ID             | Medium or high | Large tenants may dominate | Risky                 |
| Country               | Low            | Often uneven               | Usually poor          |
| Gender                | Very low       | Concentrated               | Poor                  |
| Transaction date      | Moderate       | Time-dependent             | Workload-dependent    |
| Boolean flag          | 2              | Concentrated               | Poor                  |

A good distribution key should satisfy several conditions: adequate cardinality, relatively uniform frequency, sufficient diversity after common filters, few missing values and relevance to important joins.

Selecting the most unique column without considering joins may balance storage but introduce expensive network redistribution.

## 5. How do you identify data skew?

Diagnosing skew requires examining both the underlying data distribution and actual query execution metrics.

### 5.1 Profile the frequency distribution

Start by identifying the most frequent values.

```sql
SELECT
    customer_id,
    COUNT(*) AS row_count
FROM transactions
GROUP BY customer_id
ORDER BY row_count DESC
LIMIT 20;
```

Example output:

| customer_id | row_count   |
| ----------- | ----------- |
| 1001        | 400,000,000 |
| 1002        | 35,000,000  |
| NULL        | 20,000,000  |
| 1003        | 5,000,000   |
| 1004        | 2,000,000   |

Customer `1001` is clearly a hot key.

To measure the percentage of records belonging to each key:

```sql
WITH key_frequency AS (
    SELECT
        customer_id,
        COUNT(*) AS row_count
    FROM transactions
    GROUP BY customer_id
)
SELECT
    customer_id,
    row_count,
    100.0 * row_count
        / SUM(row_count) OVER () AS percentage
FROM key_frequency
ORDER BY row_count DESC
LIMIT 20;
```

For extremely large tables, exact frequency profiling can itself be expensive. Use representative samples, approximate heavy-hitter functions where available, or precomputed ingestion statistics.

### 5.2 Measure cardinality and NULL percentage

```sql
SELECT
    COUNT(*) AS total_rows,
    COUNT(DISTINCT customer_id) AS distinct_keys,
    COUNT(*) - COUNT(customer_id) AS null_count,
    100.0 * (COUNT(*) - COUNT(customer_id))
        / NULLIF(COUNT(*), 0) AS null_percentage
FROM transactions;
```

Repeat this analysis over commonly queried date ranges, individual tenants and recent data.

Global statistics may conceal local or seasonal skew.

### 5.3 Calculate skew ratios

Useful skew measurements include:

**Max-to-average skew = Largest partition / Average partition.**

**Max-to-median skew = Largest partition / Median partition.**

**Max-to-min skew = Largest partition / Smallest partition.**

The last two require care when the denominator is zero.

#### Illustrative one-hot-key model

| Input or estimate | Value |
| --- | --- |
| Total records | 1 billion |
| Execution partitions | 32 |
| Hot-key share | 40% (400 million rows) |
| Ideal average partition | 31.25 million rows |
| Remaining 600 million rows, assumed uniform | 18.75 million per partition |
| Hot partition including its non-hot share | 418.75 million rows |
| Max-to-average ratio | 13.4× |
| Idealized stage utilization | About 7.5% |

This model assumes equal per-row work and one indivisible hot key. Utilization is total useful processing divided by workers × stage duration; it is not a measured CPU-utilization metric.

Practical diagnostic heuristics:

| Max-to-average ratio | Interpretation                       |
| -------------------- | ------------------------------------ |
| 1–1.5×               | Generally balanced                   |
| 1.5–2×               | Mild skew                            |
| 2–5×                 | Significant skew worth investigating |
| 5–10×                | Severe skew                          |
| Above 10×            | Potentially critical bottleneck      |

These are illustrative engineering thresholds, not universal vendor limits. Partition size, execution time, memory usage and SLA impact must also be considered.

## 6. How do you identify skew from an execution plan?

A static `EXPLAIN` plan helps identify where skew could occur. Actual runtime execution statistics help confirm whether it occurred.

### 6.1 Examine shuffle and redistribution operators

Consider:

```sql
SELECT
    c.customer_name,
    SUM(t.amount) AS total_amount
FROM transactions t
JOIN customers c
    ON t.customer_id = c.customer_id
GROUP BY c.customer_name;
```

An illustrative physical execution plan:

[data-warehouse-diagram:skew-execution-plan-checkpoints]

Operators worth investigating include hash exchanges, distributed hash joins, sort-merge joins, hash aggregations, window functions and range-based sorts.

However, the presence of a shuffle operation does not automatically indicate skew.

### 6.2 Compare actual runtime statistics

Suppose the execution profile shows:

| Worker | Input rows | Shuffle read | Execution time | Disk spill |
| ------ | ---------- | ------------ | -------------- | ---------- |
| W1     | 10M        | 800 MB       | 12 sec         | 0          |
| W2     | 12M        | 960 MB       | 14 sec         | 0          |
| W3     | 11M        | 880 MB       | 13 sec         | 0          |
| W4     | 400M       | 32 GB        | 480 sec        | 24 GB      |
| W5     | 9M         | 720 MB       | 11 sec         | 0          |

The table shows Worker 4 taking 480 seconds, compared with 11–14 seconds for the other workers.

Worker 4 is processing significantly more data, spending much longer on execution and spilling to disk.

This is strong evidence of data skew.

If all workers process similar amounts of data but one worker takes significantly longer, investigate CPU contention, storage latency, network problems, expensive UDFs or other infrastructure issues before concluding that data distribution is responsible.

### 6.3 Important runtime metrics

| Metric                          | Possible indication                 |
| ------------------------------- | ----------------------------------- |
| Maximum vs median task duration | Straggler execution                 |
| Input rows per worker           | Uneven data distribution            |
| Input bytes per worker          | Uneven data size                    |
| Shuffle bytes per worker        | Redistribution skew                 |
| Peak memory usage               | Oversized partitions or hash tables |
| Local and remote disk spilling  | Memory pressure                     |
| CPU time per worker             | Computational skew                  |
| Join output cardinality         | Fan-out or join explosion           |
| Worker wait time                | Synchronization delays              |

The strongest diagnosis comes from correlating several metrics rather than relying on one metric in isolation.

## 7. How do you identify skew in Redshift, Snowflake and BigQuery?

### 7.1 Amazon Redshift

Redshift provides visibility into both physical table distribution and runtime query skew.

#### A. Identify storage skew using SVV_TABLE_INFO

```sql
SELECT
    "schema",
    "table",
    diststyle,
    tbl_rows,
    skew_rows,
    size,
    stats_off
FROM svv_table_info
ORDER BY skew_rows DESC;
```

Example output:

| Table        | Distribution     | Skew rows | Size   |
| ------------ | ---------------- | --------- | ------ |
| transactions | KEY(customer_id) | 18.5      | 850 GB |
| payments     | KEY(account_id)  | 6.2       | 420 GB |
| orders       | EVEN             | 1.02      | 650 GB |
| customers    | KEY(customer_id) | 1.1       | 25 GB  |

Redshift's [skew_rows](https://docs.aws.amazon.com/redshift/latest/dg/r_SVV_TABLE_INFO.html) measures the ratio between the slice containing the most rows and the slice containing the fewest rows. This differs from the max-to-average metric discussed earlier. The raw `size` column is in 1-MB blocks; the sample table uses illustrative formatted storage sizes.

#### B. Identify runtime skew using SYS_QUERY_DETAIL

```sql
SELECT
    query_id,
    segment_id,
    step_id,
    step_name,
    duration,
    input_rows,
    output_rows,
    data_skewness,
    time_skewness,
    spilled_block_local_disk,
    spilled_block_remote_disk
FROM sys_query_detail
WHERE query_id = 123456
  AND metrics_level = 'Step'
ORDER BY data_skewness DESC;
```

The [data_skewness and time_skewness metrics](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html) are expressed on a scale from 0% to 100%, with higher values indicating greater imbalance. They are not max-to-average ratios. Interpret `duration` using its documented segment-level timing semantics even in step-level rows.

#### C. Analyze individual compute slices

For supported provisioned cluster workloads:

```sql
SELECT
    segment,
    step,
    slice,
    rows,
    elapsed_time
FROM svl_query_report
WHERE query = 123456
ORDER BY segment, step, rows DESC;
```

This helps determine whether one slice is processing disproportionately more rows than other slices during the same execution step.

#### D. Analyze redistribution in EXPLAIN

```text
EXPLAIN
SELECT *
FROM transactions t
JOIN customers c
    ON t.customer_id = c.customer_id;
```

Common distribution indicators:

| Indicator          | Meaning                                           |
| ------------------ | ------------------------------------------------- |
| `DS_DIST_NONE`     | Joining rows are already colocated                |
| `DS_DIST_ALL_NONE` | Replicated inner table requires no redistribution |
| `DS_BCAST_INNER`   | Inner table is broadcast                          |
| `DS_DIST_INNER`    | Inner table is redistributed                      |
| `DS_DIST_OUTER`    | Outer table is redistributed                      |
| `DS_DIST_BOTH`     | Both tables are redistributed                     |

A join involving `DS_DIST_BOTH` on two large, skewed tables is particularly worth investigating.

However, even `DS_DIST_NONE` can suffer from skew if the colocated data is already unevenly distributed.

### 7.2 Snowflake

Snowflake separates storage and compute and automatically manages micro-partitions. Users do not explicitly assign distribution keys to compute nodes as they do in Redshift.

To investigate execution skew, use:

**Snowsight → Query History → Select Query → Query Profile**

Examine the following:

- Expensive join and aggregation operators.
- Number of input and output rows.
- Local and remote disk spilling.
- Network communication.
- Percentage of execution time spent on particular operators.
- Number of micro-partitions scanned.

Operator-level statistics are also available programmatically.

```sql
SELECT
    operator_id,
    operator_type,
    operator_statistics,
    execution_time_breakdown
FROM TABLE(
    GET_QUERY_OPERATOR_STATS('<query_id>')
);
```

This is useful for identifying problematic joins, excessive intermediate results and memory pressure. Snowflake's [operator statistics](https://docs.snowflake.com/en/sql-reference/functions/get_query_operator_stats) do not necessarily provide the same per-slice visibility as Redshift, so skew may need to be inferred from multiple indicators.

Clustering can improve pruning and reduce unnecessary data processing, but it is not equivalent to distributing records to specific compute workers and does not guarantee elimination of join skew.

### 7.3 Google BigQuery

BigQuery automatically manages physical storage and distributes query processing across execution slots and shuffle infrastructure.

To investigate:

**BigQuery Studio → Job History → Select Query → Execution Graph**

Review stage-level performance insights, particularly partition skew, shuffle consumption and differences between maximum and average compute times.

BigQuery explicitly exposes [partition-skew performance insights](https://docs.cloud.google.com/bigquery/docs/query-insights) for applicable queries.

You can also retrieve query performance information using `INFORMATION_SCHEMA`.

```sql
SELECT
    job_id,
    total_bytes_processed,
    total_slot_ms,
    query_info.performance_insights
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 1 DAY
)
AND job_type = 'QUERY'
ORDER BY total_slot_ms DESC
LIMIT 20;
```

Replace `region-us` with the appropriate processing region.

BigQuery can dynamically adapt execution in response to skew, but query rewriting, early filtering and pre-aggregation can still substantially reduce the workload.

#### Platform comparison

| Capability                             | Redshift                   | Snowflake                       | BigQuery                  |
| -------------------------------------- | -------------------------- | ------------------------------- | ------------------------- |
| User-defined distribution key          | Yes                        | No                              | No                        |
| Explicit physical distribution control | Yes                        | Automatically managed           | Automatically managed     |
| Storage organization                   | Distribution and sort keys | Micro-partitions and clustering | Partitions and clustering |
| Execution diagnostics                  | System monitoring views    | Query Profile                   | Execution Graph           |
| Explicit skew insights                 | Yes                        | Primarily operator diagnostics  | Yes                       |
| Manual SQL salting                     | Supported through SQL      | Supported through SQL           | Supported through SQL     |

## 8. What are hot keys?

A **hot key** is a key value that occurs disproportionately frequently or generates disproportionately high processing demand.

Common production examples include:

| Domain            | Hot key example                   |
| ----------------- | --------------------------------- |
| Banking           | Large merchant account            |
| E-commerce        | Popular product                   |
| Multi-tenant SaaS | Largest enterprise tenant         |
| Social media      | Celebrity account                 |
| Payments          | Default merchant identifier       |
| IoT               | Device producing excessive events |
| Data warehouse    | Unknown customer key `-1`         |

Consider a multi-tenant SaaS application:

| Illustrative tenant | Share of one billion events |
| --- | --- |
| Tenant A | 65% |
| Tenant B | 15% |
| Tenant C | 10% |
| Other tenants combined | 10% |

If the system distributes data using `tenant_id`, Tenant A creates a major bottleneck.

There are several strategies for handling such keys.

### 8.1 Choose a different distribution key

Instead of distributing by `tenant_id`, distribute by:

```sql
DISTKEY(event_id)
```

Or:

```sql
DISTSTYLE EVEN
```

This balances data more effectively but may require redistribution when joining on `tenant_id`.

### 8.2 Use a composite distribution expression

Conceptually:

```text
hash(tenant_id, event_id)
```

This allows records from the same tenant to be processed by multiple workers.

In systems that only support a single explicit distribution column, such as Redshift's `DISTKEY`, a derived distribution column can be materialized during ingestion.

The disadvantage is that joins based only on `tenant_id` are no longer automatically colocated.

### 8.3 Process hot keys separately

Separate exceptionally large tenants or customers from the remaining population.

[data-warehouse-diagram:skew-hot-key-routing]

This allows different execution strategies, resource allocations and processing frequencies for different workloads.

### 8.4 Apply key salting

Salting is one of the most important techniques for handling hot keys when changing the distribution key alone is insufficient.

## 9. What is salting, and how does it mitigate data skew?

Salting is the process of introducing an additional value into a skewed key so that records associated with the same logical key can be distributed across multiple physical execution partitions.

### 9.1 Without salting

Suppose customer `1001` generates 400 million transactions.

```text
hash(1001) → Partition 7
```

All 400 million records are assigned to one partition.

### 9.2 With salting

Introduce a salt value between 0 and 7.

```text
(1001, 0)
(1001, 1)
(1001, 2)
...
(1001, 7)
```

Each salted key can be hashed independently.

[data-warehouse-diagram:skew-salt-bucket-assignment]

The hot key can now be processed in parallel.

### 9.3 How do you calculate the number of salt buckets?

A useful starting point is:

**Initial salt-bucket estimate = round up(Hot-key bytes / Target partition bytes), using consistent units.**

For example:

- Hot-key data size: 40 GiB.
- Desired partition size: 512 MiB.
- Required buckets: 80 under these binary-unit assumptions.

Choosing 80 or 100 salt buckets may be reasonable for experimentation, provided the execution engine has enough parallel capacity.

The ideal value depends on memory, compression, join output size, partition overhead and the cost of replicating the other join input.

### 9.4 Random vs deterministic salting

Random salting:

```text
salt = random_integer(0, 15)
```

Deterministic salting:

```text
salt = hash(transaction_id) mod 16
```

Deterministic salting is generally preferable for repeatable production pipelines because the same record receives the same salt on subsequent executions.

**Important:** Do not calculate the salt using the hot key itself.

```text
salt = hash(customer_id) mod 16
```

Every record belonging to the same customer would receive the same salt, defeating the purpose.

Instead, use a sufficiently diverse row-level identifier such as `transaction_id`, `event_id` or a stable hash of multiple record attributes.

## 10. How do you mitigate skewed joins?

Consider the following scenario:

**Transactions fact table**

- 1 billion rows.
- Customer `1001` contributes 400 million rows.

**Customers dimension table**

- 10 million rows.
- One record per customer.

Original query:

```sql
SELECT
    t.transaction_id,
    t.amount,
    c.customer_name
FROM transactions t
JOIN customers c
    ON t.customer_id = c.customer_id;
```

A distributed shuffle join on `customer_id` can create a hot partition containing hundreds of millions of transactions.

### Technique 1: Broadcast join

If the filtered dimension table is sufficiently small, replicate it across all execution workers.

If the fact table is already balanced, each worker can join its local fact records against the replicated dimension.

In Spark:

```python
from pyspark.sql.functions import broadcast

result = transactions.join(
    broadcast(customers),
    on="customer_id",
    how="inner"
)
```

In Redshift, a sufficiently small, frequently joined dimension may benefit from:

```sql
DISTSTYLE ALL
```

This stores a copy of the dimension on every compute node.

**Advantages:** Avoids shuffling the large fact table, reduces hot-key redistribution and enables local joins.

**Disadvantages:** Increases memory, network or storage requirements for the replicated side.

Broadcasting does not resolve an already-skewed fact scan or an inherently massive join output.

### Technique 2: Salt the join key

For this example, salt the fact records and replicate matching hot-key dimension records across all salt values.

**Salted fact records**

| Customer | Salt |
| -------- | ---- |
| 1001     | 0    |
| 1001     | 1    |
| 1001     | 2    |
| 1001     | 3    |

**Replicated dimension**

| Customer | Salt |
| -------- | ---- |
| 1001     | 0    |
| 1001     | 1    |
| 1001     | 2    |
| 1001     | 3    |

**Join on customer_id AND salt**

Each fact record matches only its corresponding dimension copy. The small tables show four salt values for illustration; the SQL below uses eight.

[data-warehouse-diagram:skew-salted-dimension-join]

#### SQL implementation

The following example uses eight salts for the hot customer and zero for all other customers. It assumes stable, non-null, nonnegative numeric transaction IDs with a sufficiently uniform distribution across modulo buckets.

```sql
WITH salts AS (
    SELECT 0 AS salt
    UNION ALL SELECT 1
    UNION ALL SELECT 2
    UNION ALL SELECT 3
    UNION ALL SELECT 4
    UNION ALL SELECT 5
    UNION ALL SELECT 6
    UNION ALL SELECT 7
),

salted_transactions AS (
    SELECT
        transaction_id,
        customer_id,
        amount,
        CASE
            WHEN customer_id = 1001
                THEN MOD(transaction_id, 8)
            ELSE 0
        END AS salt
    FROM transactions
),

salted_customers AS (
    SELECT
        c.customer_id,
        c.customer_name,
        s.salt
    FROM customers c
    CROSS JOIN salts s
    WHERE c.customer_id = 1001

    UNION ALL

    SELECT
        customer_id,
        customer_name,
        0 AS salt
    FROM customers
    WHERE customer_id <> 1001
)

SELECT
    t.transaction_id,
    t.customer_id,
    t.amount,
    c.customer_name
FROM salted_transactions t
JOIN salted_customers c
    ON t.customer_id = c.customer_id
   AND t.salt = c.salt;
```

Only the hot customer's dimension record is replicated eight times. Other customers remain unchanged.

This avoids unnecessarily replicating the entire dimension table.

**Critical considerations:**

- Salt one side and replicate the corresponding records on the other side.
- Include both the original key and salt in the join condition.
- Do not assign independent random salts to both tables; valid matches would be lost.
- Validate the final join cardinality and financial totals.
- For an SCD Type 2 dimension, retain the original effective-date join conditions.
- For outer joins, ensure unmatched replicated records are not emitted multiple times.

### Technique 3: Isolate hot keys using UNION ALL

Instead of processing all customer IDs through the same join strategy, split the workload.

```sql
WITH normal_keys AS (
    SELECT
        t.transaction_id,
        t.customer_id,
        t.amount,
        c.customer_name
    FROM transactions t
    JOIN customers c
        ON t.customer_id = c.customer_id
    WHERE t.customer_id <> 1001
),

hot_keys AS (
    SELECT
        t.transaction_id,
        t.customer_id,
        t.amount,
        c.customer_name
    FROM transactions t
    JOIN (
        SELECT *
        FROM customers
        WHERE customer_id = 1001
    ) c
        ON t.customer_id = c.customer_id
    WHERE t.customer_id = 1001
)

SELECT * FROM normal_keys

UNION ALL

SELECT * FROM hot_keys;
```

The optimizer may broadcast the very small dimension input in the hot-key branch while using a distributed shuffle join in the normal branch.

This strategy is particularly useful when only a small number of keys cause most of the skew.

The trade-off is increased query complexity and potentially repeated table scans. Materializing an intermediate dataset may be useful when those scans are expensive.

### Technique 4: Pre-aggregate before joining

Consider:

```sql
SELECT
    c.customer_name,
    SUM(t.amount)
FROM transactions t
JOIN customers c
    ON t.customer_id = c.customer_id
GROUP BY c.customer_name;
```

The original query logically joins one billion transactions before calculating customer totals.

If only customer-level totals are required, aggregate first.

```sql
WITH customer_totals AS (
    SELECT
        customer_id,
        SUM(amount) AS total_amount
    FROM transactions
    GROUP BY customer_id
)

SELECT
    c.customer_name,
    SUM(t.total_amount) AS total_amount
FROM customer_totals t
JOIN customers c
    ON t.customer_id = c.customer_id
GROUP BY c.customer_name;
```

| Join strategy for customer totals | Fact-side join input |
| --- | --- |
| Join detail rows, then aggregate | 1 billion transactions |
| Aggregate by customer first, then join | 10 million customer summaries |

Both approaches still read the required transactions; the improvement is in the work carried through the dimension join.

With 10 million distinct customers, pre-aggregation can reduce the fact-side join input by 99%, assuming the business logic allows aggregation at this grain.

This optimization is especially powerful when aggregations are decomposable and the dimension join is many-to-one.

It is not always valid when calculations depend on individual transactions, historical dimension versions or filters that must be applied before aggregation.

### Technique 5: Use adaptive query execution

Some distributed engines can dynamically detect and split skewed shuffle partitions.

For example, Apache Spark supports adaptive query execution (AQE).

```python
spark.conf.set("spark.sql.adaptive.enabled", "true")
spark.conf.set("spark.sql.adaptive.skewJoin.enabled", "true")
spark.conf.set("spark.sql.adaptive.skewJoin.skewedPartitionFactor", "5")
spark.conf.set(
    "spark.sql.adaptive.skewJoin.skewedPartitionThresholdInBytes",
    "256MB"
)
spark.conf.set("spark.sql.adaptive.advisoryPartitionSizeInBytes", "128MB")
```

With these settings, Spark considers a partition skewed when its size exceeds both five times the median partition size and 256 MB.

For applicable joins, Spark can split the oversized partition and replicate corresponding data from the other side when necessary. These examples follow the [Spark 3.5.7 AQE settings](https://spark.apache.org/docs/3.5.7/sql-performance-tuning.html); validate behavior and supported join types against the deployed Spark version.

This reduces the need for manually written salting logic, although it cannot eliminate all forms of computational skew or inherently large join results.

### Technique 6: Increase shuffle partitions

For example, in Spark:

```python
spark.conf.set("spark.sql.shuffle.partitions", "1000")
```

Increasing partitions helps when too many distinct keys are assigned to too few partitions.

However, it does not solve a single hot key.

If 400 million records have the same `customer_id`, those records still map to the same hash partition unless adaptive splitting or salting is applied.

| Cause                                 | Increasing partitions helps? |
| ------------------------------------- | ---------------------------- |
| Too few shuffle partitions            | Yes                          |
| Many distinct keys sharing partitions | Often                        |
| One exceptionally frequent key        | No, not by itself            |
| NULL-heavy grouping key               | No, not by itself            |
| Many-to-many join explosion           | No, not fundamentally        |

## 11. How do you handle joins where both tables contain hot keys?

This is more complicated than joining a skewed fact table with a unique dimension.

Suppose:

| Table    | Records for customer 1001 |
| -------- | ------------------------- |
| Orders   | 1 million                 |
| Payments | 100,000                   |

Consider:

```sql
SELECT *
FROM orders o
JOIN payments p
    ON o.customer_id = p.customer_id;
```

The potential join output for customer `1001` is:

**Hot-key join output = 1,000,000 × 100,000 = 100,000,000,000 rows.**

That is **100 billion joined records for a single customer**.

This is not merely a data skew problem. It is also a join cardinality explosion.

For an equality inner join, the number of matching rows contributed by a key is:

**Equality inner-join matches for key k: Jₖ = Lₖ × Rₖ.**

The total matched output is:

**Total matched output: J = sum over matching keys k of (Lₖ × Rₖ).**

Where L_k and R_k are the number of matching records for key k on the left and right sides.

#### Solution 1: Correct the join grain

If payments correspond to orders, the proper join may be:

```sql
SELECT *
FROM orders o
JOIN payments p
    ON o.order_id = p.order_id;
```

This prevents unrelated orders and payments belonging to the same customer from being matched together.

#### Solution 2: Aggregate both sides independently

```sql
WITH order_totals AS (
    SELECT
        customer_id,
        SUM(order_amount) AS total_orders
    FROM orders
    GROUP BY customer_id
),

payment_totals AS (
    SELECT
        customer_id,
        SUM(payment_amount) AS total_payments
    FROM payments
    GROUP BY customer_id
)

SELECT
    o.customer_id,
    o.total_orders,
    p.total_payments
FROM order_totals o
JOIN payment_totals p
    ON o.customer_id = p.customer_id;
```

This produces one row per matched customer instead of a massive many-to-many result.

#### Solution 3: Two-dimensional salting

If the many-to-many join is genuinely required, a distributed grid strategy can spread the matching workload across workers.

Suppose the left hot-key records are split into four groups and the right records into three groups.

#### Two-dimensional join distribution

[data-warehouse-diagram:skew-two-dimensional-join]

Implementation concept:

1. Assign each left record a left-bucket ID.
2. Replicate left records across the right-bucket IDs.
3. Assign each right record a right-bucket ID.
4. Replicate right records across the left-bucket IDs.
5. Join on the original key, left-bucket ID and right-bucket ID.

This improves parallelism at the cost of replicating both inputs.

It does **not** reduce the total number of required output records. Therefore, correct grain selection and pre-aggregation should be considered first.

## 12. How do you handle NULL-heavy columns?

NULL-heavy columns are a frequent cause of skew.

Consider a transactions table:

| Customer ID category | Records     |
| -------------------- | ----------- |
| Valid customer IDs   | 600 million |
| NULL customer IDs    | 400 million |

When a hash redistribution groups NULL values into a common partition, a single partition may receive hundreds of millions of records.

**Illustrative input: 400 million null customer IDs (40%) and 600 million valid IDs (60%).**

### 12.1 Filter NULLs before inner joins

Consider:

```sql
SELECT *
FROM transactions t
JOIN customers c
    ON t.customer_id = c.customer_id;
```

With standard SQL equality semantics, NULL does not equal NULL.

Therefore, records with NULL customer IDs cannot match in this inner join.

An equivalent explicit filter is:

```sql
SELECT *
FROM (
    SELECT *
    FROM transactions
    WHERE customer_id IS NOT NULL
) t
JOIN customers c
    ON t.customer_id = c.customer_id;
```

This may reduce unnecessary shuffle, although modern optimizers can often infer and apply the filter automatically.

### 12.2 Handle NULLs separately in LEFT JOIN operations

For a left join, NULL-key fact records must normally be retained.

[data-warehouse-diagram:skew-null-aware-join-routing]

Instead of forcing all records through the same join:

```sql
SELECT
    t.transaction_id,
    t.customer_id,
    t.amount,
    c.customer_name
FROM transactions t
LEFT JOIN customers c
    ON t.customer_id = c.customer_id;
```

Separate the branches:

```sql
SELECT
    t.transaction_id,
    t.customer_id,
    t.amount,
    c.customer_name
FROM transactions t
LEFT JOIN customers c
    ON t.customer_id = c.customer_id
WHERE t.customer_id IS NOT NULL

UNION ALL

SELECT
    transaction_id,
    customer_id,
    amount,
    CAST(NULL AS VARCHAR(200)) AS customer_name
FROM transactions
WHERE customer_id IS NULL;
```

The NULL branch bypasses the join entirely. The typed null uses Redshift/Snowflake-style `VARCHAR`; use the corresponding target type, such as BigQuery `STRING`, when adapting the snippet.

This can significantly reduce redistribution overhead while preserving standard left-join semantics.

### 12.3 Be careful with default dimension keys

Data warehouses commonly represent unknown dimensions using:

```sql
COALESCE(customer_id, -1)
```

This supports dimensional integrity and unknown-member reporting.

However, it can create another hot key.

For example:

```text
customer_id = -1 → 400 million records
```

If `customer_id` is also the distribution key, all unknown customers may be assigned to the same partition.

Possible solutions include salting the unknown key, distributing by another column, broadcasting the customer dimension or processing unknown-member records separately.

The business meaning of the unknown key should remain intact. Do not generate artificial customer identities merely to achieve balanced physical distribution.

### 12.4 Avoid accidental NULL-safe join explosions

Consider:

```sql
ON COALESCE(a.customer_id, -1)
 = COALESCE(b.customer_id, -1)
```

If both tables contain many NULL values, this query can cause all unknown records on one side to match all unknown records on the other side.

For example:

- Table A: 1 million NULL records.
- Table B: 2 million NULL records.

Potential output:

**Null-safe matching example: 1,000,000 × 2,000,000 = 2 trillion rows.**

NULL-safe comparisons are valid when required by business semantics, but their impact on cardinality must be carefully evaluated.

## 13. How do you mitigate skewed aggregations?

Consider:

```sql
SELECT
    merchant_id,
    SUM(transaction_amount) AS total_amount
FROM transactions
GROUP BY merchant_id;
```

Suppose a single merchant contributes 400 million transactions.

If all underlying records are sent to one aggregation worker, the query can experience severe skew.

### 13.1 Two-phase aggregation

Rather than shuffling every individual transaction, calculate partial aggregates locally.

[data-warehouse-diagram:skew-local-aggregation-reduction]

For this merchant, the final aggregation processes four partial results instead of 400 million transaction records.

Many modern distributed warehouses automatically perform partial and final aggregation for supported aggregate functions.

### 13.2 Explicit salted aggregation

When normal partial aggregation is insufficient, introduce salted groups. The following modulo examples assume non-null, nonnegative numeric row identifiers with useful bucket diversity; normalize or hash other identifier types according to the target engine.

```sql
WITH salted_data AS (
    SELECT
        merchant_id,
        transaction_amount,
        CASE
            WHEN merchant_id = 1001
                THEN MOD(transaction_id, 64)
            ELSE 0
        END AS salt
    FROM transactions
),

partial_aggregation AS (
    SELECT
        merchant_id,
        salt,
        SUM(transaction_amount) AS partial_sum,
        COUNT(*) AS partial_count
    FROM salted_data
    GROUP BY merchant_id, salt
)

SELECT
    merchant_id,
    SUM(partial_sum) AS total_amount,
    SUM(partial_count) AS transaction_count
FROM partial_aggregation
GROUP BY merchant_id;
```

The hot merchant's records are logically divided into 64 groups.

For 400 million records:

**400,000,000 rows / 64 salt groups = 6,250,000 rows per group under uniform salting.**

Each salt group processes approximately 6.25 million records, assuming uniform salting.

The final stage combines only the partial results.

### 13.3 Which aggregate functions support partial aggregation?

| Aggregate            | Partial calculation                 | Final calculation           |
| -------------------- | ----------------------------------- | --------------------------- |
| `SUM(x)`             | Partial sum                         | Sum partial sums            |
| `COUNT(*)`           | Partial count                       | Sum partial counts          |
| `COUNT(x)`           | Partial non-NULL count              | Sum partial counts          |
| `MIN(x)`             | Partial minimum                     | Minimum of minima           |
| `MAX(x)`             | Partial maximum                     | Maximum of maxima           |
| `AVG(x)`             | Partial sum and count               | Total sum / total count     |
| `COUNT(DISTINCT x)`  | Distinct sets or specialized states | Union and deduplicate       |
| Approximate distinct | Mergeable sketches                  | Merge sketches              |
| Median               | Specialized aggregation state       | Merge or calculate globally |

### 13.4 Why can't we simply average partial averages?

Consider:

| Partition | Number of records | Average |
| --------- | ----------------- | ------- |
| P1        | 100               | 10      |
| P2        | 900               | 100     |

Incorrect calculation:

**Incorrect average of averages = (10 + 100) / 2 = 55.**

Correct calculation:

**Correct weighted average = (100 × 10 + 900 × 100) / 1,000 = 91.**

Therefore, calculate average using partial sums and counts. For `AVG(x)`, the count must be of non-null `x` values, as in the SQL below.

```sql
WITH partial AS (
    SELECT
        merchant_id,
        MOD(transaction_id, 64) AS salt,
        SUM(transaction_amount) AS amount_sum,
        COUNT(transaction_amount) AS amount_count
    FROM transactions
    GROUP BY merchant_id, MOD(transaction_id, 64)
)

SELECT
    merchant_id,
    SUM(amount_sum)
        / NULLIF(SUM(amount_count), 0) AS avg_amount
FROM partial
GROUP BY merchant_id;
```

Depending on the SQL engine and data types, an explicit decimal cast may be necessary to avoid integer division or precision loss.

### 13.5 Handling skewed COUNT DISTINCT

The following calculation can be incorrect:

```sql
SUM(partial_distinct_count)
```

The same customer may appear in multiple partial groups, causing double-counting.

For an exact result, assign salts deterministically based on the value being counted, not on the individual event.

For example:

```sql
WITH partial AS (
    SELECT
        merchant_id,
        MOD(customer_id, 64) AS salt,
        COUNT(DISTINCT customer_id) AS distinct_customers
    FROM transactions
    WHERE customer_id IS NOT NULL
    GROUP BY merchant_id, MOD(customer_id, 64)
)

SELECT
    merchant_id,
    SUM(distinct_customers) AS distinct_customers
FROM partial
GROUP BY merchant_id;
```

Each customer is assigned to exactly one salt group, allowing the partial distinct counts to be summed without overlap.

This example calculates counts for merchants with at least one non-NULL customer. Preserve zero-count merchants separately if required.

Alternatively, when approximate results are acceptable, use mergeable HyperLogLog sketches or the warehouse's native approximate distinct-count implementation.

### 13.6 Skew in window functions

Consider:

```sql
SELECT
    transaction_id,
    customer_id,
    transaction_date,
    ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY transaction_date, transaction_id
    ) AS transaction_sequence
FROM transactions;
```

If one customer has 400 million records, that window partition can require an enormous sort and ordered calculation.

Unlike `SUM`, an ordered window cannot generally be salted and independently calculated without changing its semantics.

Possible solutions include processing exceptionally large customers separately, reducing the time range when permitted, pre-aggregating data when the business requirement allows it, or using specialized multi-stage algorithms that preserve global order and calculate partition offsets.

Simply adding salt to `PARTITION BY customer_id` would change the meaning of `ROW_NUMBER()`.

## 14. How do table statistics and the optimizer influence skew?

A cost-based optimizer uses statistics to estimate:

- Number of rows.
- Number of distinct values.
- Frequency distribution, when available.
- NULL fractions.
- Filter selectivity.
- Expected join cardinality.
- Intermediate data sizes.

Consider two tables:

```text
Transactions: 1 billion rows
Customers:    10 million rows
```

Under a simplistic uniform-distribution assumption:

**Average customer frequency = 1,000,000,000 / 10,000,000 = 100 transactions.**

The estimated average customer frequency is 100 transactions.

However, the hottest customer might actually have 400 million transactions.

Even though an optimizer correctly estimates total output cardinality, it might underestimate the largest partition size.

This could lead to a poor join strategy, insufficient memory allocation or oversized intermediate partitions.

### 14.1 Maintain up-to-date statistics

In Amazon Redshift:

```sql
ANALYZE transactions;
ANALYZE customers;
```

In Spark SQL, for supported catalog tables:

```sql
ANALYZE TABLE transactions
COMPUTE STATISTICS FOR COLUMNS customer_id;
```

Snowflake and BigQuery generally manage optimizer statistics internally rather than requiring the same manual statistics-maintenance workflow.

### 14.2 Maintain heavy-hitter statistics

In a large production warehouse, I would maintain a lightweight data profiling table.

```sql
CREATE TABLE data_distribution_profile (
    table_name VARCHAR(200),
    column_name VARCHAR(200),
    profile_date DATE,
    key_value VARCHAR(500),
    row_count BIGINT,
    total_rows BIGINT,
    key_percentage DECIMAL(10,4)
);
```

Example:

| Table        | Column      | Key      | Percentage |
| ------------ | ----------- | -------- | ---------- |
| transactions | customer_id | 1001     | 40%        |
| transactions | customer_id | NULL     | 2%         |
| events       | tenant_id   | TENANT_A | 65%        |
| payments     | merchant_id | M001     | 18%        |

These statistics can support ingestion alerts, distribution-key evaluation, dynamic salting, hot-key isolation and query performance investigations.

Statistics should be collected both globally and for frequently queried subsets of data.

## 15. How would you design a production solution for severe data skew?

#### Scenario: Financial transaction data warehouse

Assume the warehouse contains:

| Parameter           | Value                                                   |
| ------------------- | ------------------------------------------------------- |
| Transactions        | 5 billion                                               |
| Data volume         | 2 TB                                                    |
| Customers           | 50 million                                              |
| Execution workers   | 100                                                     |
| Largest customer    | 35% of transactions                                     |
| NULL customer IDs   | 10%                                                     |
| Important workloads | Customer joins, merchant aggregation, financial reports |

The largest customer represents:

**Largest customer = 5,000,000,000 × 0.35 = 1,750,000,000 transactions.**

That is 1.75 billion records belonging to one customer.

### Step 1: Establish the performance baseline

Capture actual query duration, maximum and median partition sizes, shuffle volume, disk spilling, CPU utilization, query concurrency and SLA violations.

Also validate whether the skew is persistent or only appears after a specific join, filter or aggregation.

### Step 2: Profile distribution keys

Analyze candidate keys such as:

```text
transaction_id
customer_id
merchant_id
account_id
tenant_id
transaction_date
```

Measure cardinality, NULL percentage, largest-key frequency, frequency within recent data and compatibility with commonly executed joins.

Do not select a distribution key based solely on its distinct count.

### Step 3: Optimize physical data organization

For a warehouse such as Redshift, possible designs include:

```sql
DISTSTYLE EVEN
SORTKEY(transaction_date)
```

Or:

```sql
DISTSTYLE KEY
DISTKEY(transaction_id)
SORTKEY(transaction_date)
```

These prioritize balanced storage, assuming the transaction ID distribution is suitable.

However, customer-based joins may now require redistribution. A balanced and frequently joined key such as `account_id` could be a better compromise if the data profile supports it.

For Snowflake and BigQuery, use appropriate date partitioning or clustering capabilities to reduce data scanned, while relying on engine-managed physical distribution.

### Step 4: Identify and isolate hot keys

Maintain a metadata-driven hot-key registry.

```sql
CREATE TABLE hot_key_registry (
    table_name VARCHAR(200),
    column_name VARCHAR(200),
    key_value VARCHAR(500),
    estimated_rows BIGINT,
    salt_buckets INTEGER,
    active_flag BOOLEAN,
    last_updated TIMESTAMP
);
```

Example:

| Key           | Estimated rows | Salt buckets |
| ------------- | -------------- | ------------ |
| Customer 1001 | 1.75B          | 256          |
| Customer 1002 | 200M           | 32           |
| Customer 1003 | 50M            | 8            |

These salt counts are illustrative starting points. In production, determine them from projected intermediate bytes, worker memory, available parallelism and benchmark results.

This approach avoids hardcoding a single salting factor for every customer.

### Step 5: Optimize individual operations

Select the execution strategy based on the nature of each operation rather than using a single universal optimization.

[data-warehouse-diagram:skew-production-mitigation]

### Step 6: Validate data correctness

Performance improvements must not change financial or business results.

Compare the original and optimized implementations using:

- Total transaction counts.
- Distinct transaction IDs.
- Total transaction amounts.
- Customer-level balances.
- NULL and unknown-member counts.
- Duplicate records.
- Matched and unmatched join counts.
- Historical reconciliation results.

For exact financial calculations, preserve decimal precision and correct aggregation semantics.

### Step 7: Benchmark the optimized workload

An illustrative benchmark might look like this:

| Metric                         | Before              | After  |
| ------------------------------ | ------------------- | ------ |
| Query duration                 | 45 min              | 8 min  |
| Shuffle volume                 | 1.4 TB              | 220 GB |
| Largest intermediate partition | 180 GB              | 4 GB   |
| Disk spill                     | 600 GB              | 10 GB  |
| Max-to-average partition ratio | 40×                 | 2.2×   |
| SLA                            | Frequently violated | Met    |

The illustrative query duration falls from 45 to 8 minutes, while the largest intermediate partition falls from 180 to 4 GB. Evaluate the full metric set above under comparable cache, compute, source-snapshot and concurrency conditions.

These numbers demonstrate the types of improvements that should be measured; they are hypothetical, not results from an actual executed benchmark.

### Step 8: Implement continuous monitoring

Monitor data distribution as part of warehouse operations.

| Metric                       | Example investigation threshold |
| ---------------------------- | ------------------------------- |
| Largest-key percentage       | Above 10%                       |
| NULL-key percentage          | Above 5% or abnormal increase   |
| Max-to-median partition size | Above 5×                        |
| Maximum task duration        | Above 3× median duration        |
| Disk spilling                | Significant sustained increase  |
| Query latency                | SLA exceeded                    |
| Distinct-key count           | Unexpected reduction            |
| Join output cardinality      | Unexpected increase             |

Thresholds should be calibrated for individual tables and workloads.

Integrate these measurements into the orchestration and monitoring framework so that new tenants, seasonal changes or source-system defects do not silently reintroduce skew.

## 16. Does increasing compute capacity solve data skew?

Not necessarily.

Consider 100 million records, with 40 million belonging to one hot key.

Assume the remaining records are uniformly distributed.

| Partitions | Ideal average rows | Hot-partition rows including its uniform non-hot share |
| --- | --- | --- |
| 4 | 25 million | 55 million |
| 8 | 12.5 million | 47.5 million |
| 16 | 6.25 million | 43.75 million |
| 32 | 3.125 million | 41.875 million |
| 64 | 1.5625 million | 40.9375 million |
| 100 | 1 million | 40.6 million |
| 200 | 0.5 million | 40.3 million |

This simple 100-million-row model assigns 40 million rows to the hot key and spreads the other 60 million uniformly across all partitions.

As the number of partitions increases, the average partition size decreases dramatically.

However, the hot partition remains close to 40 million records.

Increasing parallelism does not split an indivisible hash key.

Vertical scaling, such as allocating more memory or using faster processors, may reduce spilling and improve the overloaded worker's performance. Nevertheless, it generally treats the symptoms rather than resolving the underlying imbalance.

**Scaling compute is not a substitute for correcting data distribution.**

## 17. How do you choose the appropriate skew mitigation technique?

| Technique                 | Best use case                     | Main disadvantage                    |
| ------------------------- | --------------------------------- | ------------------------------------ |
| Change distribution key   | Persistent storage skew           | May increase join redistribution     |
| EVEN distribution         | Balanced scans                    | No key-based join colocation         |
| Broadcast join            | Large fact and small dimension    | Replication overhead                 |
| Selective salting         | A few extremely frequent keys     | Increased implementation complexity  |
| Two-dimensional salting   | Large skewed inputs on both sides | Replicates both inputs               |
| Hot-key isolation         | Small set of known heavy hitters  | Multiple execution branches          |
| Early filtering           | Unnecessary records               | Depends on query semantics           |
| Pre-aggregation           | Aggregated analytical results     | May lose required row-level detail   |
| Partial aggregation       | Decomposable aggregate functions  | Additional aggregation stage         |
| Adaptive execution        | Runtime shuffle skew              | Engine-dependent capabilities        |
| NULL isolation            | NULL-heavy join keys              | Requires correct NULL semantics      |
| Increase partition count  | General partition imbalance       | Does not split identical keys        |
| Increase compute capacity | Memory or CPU pressure            | Higher cost without fixing the cause |

#### Decision-making framework

[data-warehouse-diagram:skew-mitigation-decision]

## 18. Common mistakes in production

| Mistake                                                  | Why it is problematic                                       |
| -------------------------------------------------------- | ----------------------------------------------------------- |
| Assuming high cardinality guarantees balance             | Ignores heavy hitters                                       |
| Increasing workers without changing hot-key distribution | The same partition remains overloaded                       |
| Salting both join sides independently                    | Valid matches can be lost                                   |
| Salting every key unnecessarily                          | Increases intermediate data and overhead                    |
| Replacing every NULL with `-1`                           | Can create an artificial hot key                            |
| Using broadcast joins for large dimensions               | Can cause memory exhaustion                                 |
| Ignoring join grain                                      | Can create massive many-to-many outputs                     |
| Summing partial distinct counts blindly                  | Introduces double-counting                                  |
| Averaging partial averages                               | Produces incorrect metrics                                  |
| Assuming clustering eliminates shuffle skew              | Storage organization and runtime distribution are different |
| Testing with uniformly generated synthetic data          | Conceals real-world heavy hitters                           |
| Ignoring changing tenant distributions                   | Previously balanced workloads become skewed                 |

## 19. Interview-ready answer

**Question: What is data skew, and how would you handle it in a distributed data warehouse?**

Data skew occurs when data or computational workload is unevenly distributed across execution workers. Because distributed query execution is often constrained by the slowest worker in a stage, skew reduces parallelism, increases query latency, causes memory pressure and disk spilling, and increases compute costs.

There are two major types of skew: storage skew and execution skew. Storage skew occurs when a poor distribution key causes uneven physical data placement. Execution skew occurs when query operations such as joins, aggregations and window functions create uneven intermediate workloads, even if the underlying table is balanced.

High cardinality alone does not guarantee uniform distribution. For example, a customer column can contain 10 million distinct values while a single customer contributes 40% of all transactions. Hash distribution sends identical keys to the same logical partition, creating a bottleneck.

I would identify skew using data-frequency profiling and runtime metrics such as maximum versus median task duration, shuffle bytes, partition sizes, CPU usage and disk spilling. In Redshift, I would use `SVV_TABLE_INFO` and `SYS_QUERY_DETAIL`; in Snowflake, Query Profile and operator statistics; and in BigQuery, Execution Graph and partition-skew insights.

The solution depends on the underlying cause. For storage skew, I would reconsider the distribution key. For skewed joins, I would evaluate broadcast joins, selective salting, hot-key isolation, early filtering and adaptive execution. For skewed aggregations, I would use partial aggregation or two-stage salted aggregation. For NULL-heavy columns, I would process NULL records separately wherever business semantics permit.

Before optimizing a many-to-many join, I would validate its business grain because an exploding join may indicate a correctness problem rather than merely a performance problem.

Finally, I would benchmark the optimized implementation using production-representative data, validate that business results remain unchanged, and monitor key-frequency distributions continuously.

**The fundamental principle is that adding more compute does not necessarily improve performance unless the workload can be divided and distributed effectively.**

#### Official documentation

- [Amazon Redshift — Identifying tables with data skew](https://docs.aws.amazon.com/redshift/latest/dg/identify-tables-with-data-skew-or-unsorted-rows.html)
- [Amazon Redshift — SYS_QUERY_DETAIL](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html)
- [Snowflake — Query Profile and query monitoring](https://docs.snowflake.com/en/user-guide/ui-snowsight-activity)
- [Google BigQuery — Query performance insights](https://docs.cloud.google.com/bigquery/docs/query-insights)
- [Apache Spark — Adaptive query execution and performance tuning](https://spark.apache.org/docs/3.5.7/sql-performance-tuning.html)
