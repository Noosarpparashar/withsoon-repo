# How would you identify and resolve data skew in Redshift?

## 1. What is data skew in Redshift?

Data skew occurs when data or query-processing workloads are distributed unevenly across the compute slices in Amazon Redshift.

Redshift uses a **Massively Parallel Processing (MPP)** architecture, where compute resources process different portions of data simultaneously. Ideally, each slice should process approximately the same amount of work.

When one slice receives significantly more data or computational work than the others, the entire query can become bottlenecked by that slice.

### Balanced distribution vs. skewed distribution

[data-warehouse-diagram:rs-skew-balance]

Chosen four-slice, **400-million-row** scenarios: balanced **100 + 100 + 100 + 100 million**, versus skewed **twenty + twenty + twenty + 340 million**. The hot slice holds **85%**, and the max/min ratio changes from **one** to **seventeen**.

In the skewed distribution, three slices may finish processing quickly, while the fourth slice continues processing.

The consequences include:

- Increased query execution time.
- Uneven CPU and memory utilization.
- Increased intermediate data spilling to disk.
- Inefficient parallel processing.
- Reduced query concurrency and overall cluster throughput.
- Uneven storage utilization.

**The fundamental principle of MPP is that a parallel execution stage is often limited by its slowest worker.**

Examples are independent illustrations, not one sequential deployment script. Later scenarios add customer_id to payment facts and updated_at to transaction facts; use the appropriate actual schema. SQL, migration and performance examples have not been run against a live Redshift warehouse.

## 2. What is the difference between storage skew and processing skew?

There are two major types of skew in Redshift.

| Parameter     | Storage skew                         | Processing skew                                     |
| ------------- | ------------------------------------ | --------------------------------------------------- |
| Meaning       | Uneven distribution of stored data   | Uneven distribution of query workloads              |
| Occurrence    | During data loading and modification | During query execution                              |
| Primary cause | Poor distribution key                | Filters, joins, aggregations, redistribution        |
| Persistence   | Generally persistent                 | Query-dependent                                     |
| Detection     | `SVV_TABLE_INFO`, `STV_TBL_PERM`     | `SYS_QUERY_DETAIL`, `SVL_QUERY_REPORT`              |
| Resolution    | Redesign distribution strategy       | Optimize queries and intermediate data distribution |

### 2.1 Storage skew

Storage skew happens when a disproportionate number of records are physically assigned to particular slices.

Consider a financial transactions table:

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    country VARCHAR(30),
    amount DECIMAL(18,2),
    transaction_date DATE
)
DISTSTYLE KEY
DISTKEY(country);
```

Suppose the table contains one billion transactions.

[data-warehouse-diagram:rs-skew-country]

Illustrative one-billion-row mix: **India eighty percent**, USA ten, UK five, Germany three, Japan two. The eighty-percent key alone represents **800 million records**, before any collisions with other keys.

Redshift hashes the distribution-key value to determine which slice receives a record.

Because all transactions from India have the same distribution-key value, approximately 800 million records will be assigned to the same slice.

Different country values could also hash to the same slice, making the distribution even worse.

Adding more compute nodes does not fundamentally solve this problem because identical distribution-key values remain colocated.

### 2.2 Processing skew

Processing skew can occur even when the underlying table is perfectly balanced.

Suppose a transactions table uses:

```text
DISTKEY(transaction_id)
```

Its one billion records are evenly distributed across four slices.

Now execute:

```sql
SELECT
    customer_id,
    SUM(amount)
FROM fact_transactions
GROUP BY customer_id;
```

If one customer accounts for a very large proportion of transactions, an execution plan that redistributes raw records by `customer_id` can create a hotspot.

Illustrative raw-row redistribution. Actual aggregation plans may perform local pre-aggregation first, reducing the amount of skew.

[data-warehouse-diagram:rs-skew-processing]

Therefore, balanced storage does not guarantee balanced query execution.

## 3. Why might one slice process significantly more data than others?

### 3.1 Low-cardinality distribution key

Consider a cluster with 32 slices and a distribution key containing only four distinct values.

```text
DISTKEY(payment_status)
```

Possible values:

- SUCCESS
- FAILED
- PENDING
- CANCELLED

At most four slices can hold these records, potentially fewer because of hash collisions.

[data-warehouse-diagram:rs-skew-low-cardinality]

If the cluster has 32 slices, at least 28 slices hold no rows from this table.

Low-cardinality columns are generally poor distribution keys for large tables.

Examples include gender, country, status, boolean flags and product category.

### 3.2 High cardinality with uneven frequency

High cardinality alone does not guarantee balanced distribution.

Suppose:

```text
DISTKEY(customer_id)
```

| Metric                                  | Value       |
| --------------------------------------- | ----------- |
| Total transactions                      | 1 billion   |
| Distinct customers                      | 10 million  |
| Transactions belonging to customer 1001 | 400 million |
| Percentage belonging to customer 1001   | 40%         |

Although the column has 10 million distinct values, one customer accounts for 40% of the records.

This is known as a **hot key** or heavy hitter.

A good distribution key requires both sufficient cardinality and a relatively uniform frequency distribution.

### 3.3 NULL-heavy distribution keys

Suppose 60% of transactions have no associated customer ID.

```text
DISTKEY(customer_id)
```

Rows with NULL distribution-key values are colocated on the same slice, potentially creating severe storage skew.

Replacing all NULL values with `-1` does not solve this problem. It simply replaces one heavily repeated value with another.

[data-warehouse-diagram:rs-skew-hot-null]

Possible solutions include selecting another distribution key, using EVEN distribution or separating unidentified records where the data model permits.

### 3.4 Filtering on a distribution key

Consider:

```text
DISTKEY(transaction_date)
```

The table contains three years of historical transactions, which might appear reasonably distributed overall.

However, most dashboards execute:

```sql
SELECT SUM(amount)
FROM fact_transactions
WHERE transaction_date = CURRENT_DATE;
```

Because all records for the same date are assigned to the same slice, the matching records are concentrated on one slice.

This limits parallelism for the filtered workload.

[data-warehouse-diagram:rs-skew-filter]

A better design might be:

```text
DISTKEY(customer_id)
SORTKEY(transaction_date)
```

The distribution key spreads records across slices, while the sort key helps reduce unnecessary block scans.

Evaluate frequent filtered cohorts and join movement, not just full-table cardinality. A customer key is an alternative only if its post-filter frequency and NULL distribution are suitable. [Distribution design guidance](https://docs.aws.amazon.com/prescriptive-guidance/latest/query-best-practices-redshift/best-practices-tables.html).

### 3.5 Skew during joins

Consider two tables:

```sql
SELECT *
FROM fact_transactions t
JOIN fact_payments p
    ON t.customer_id = p.customer_id;
```

If both tables contain many records belonging to a particular customer, redistribution or colocated processing on that key can overload one slice.

There is an additional problem if both sides contain multiple matching records.

For one customer:

| Table                    | Matching records |
| ------------------------ | ---------------- |
| Transactions             | 100,000          |
| Payments                 | 50,000           |
| Potential joined records | 5 billion        |

A many-to-many join can produce enormous intermediate results.

This is both a data-modeling problem and a processing-skew problem.

[data-warehouse-diagram:rs-skew-fanout]

The correct solution may be to join using `transaction_id`, aggregate both sides to the intended grain, or correct duplicate records rather than simply changing the distribution key.

### 3.6 Other causes of processing skew

Processing skew can also result from uneven aggregation groups, window functions partitioned by hot keys, unequal row sizes, asymmetric compression, uneven block pruning, memory spills, expensive expressions and query stages that intentionally execute on a limited number of slices.

A balanced number of rows does not necessarily mean balanced processing time.

## 4. How do you identify uneven distribution across node slices?

[data-warehouse-diagram:rs-skew-diagnostics]

I would diagnose skew at three levels:

**Level 1 — Table-level diagnosis**

Identify poorly distributed tables using catalog statistics.

**Level 2 — Slice-level diagnosis**

Identify which slices contain excessive rows or blocks.

**Level 3 — Query-level diagnosis**

Identify the execution stage where workload imbalance occurs.

### 4.1 Identify skewed tables using SVV_TABLE_INFO

SVV_TABLE_INFO is an initial table-level diagnostic in the connected database; it omits empty tables and requires superuser or explicitly granted SELECT access. size is a count of one-MB data blocks, while tbl_rows includes unreclaimed deleted versions. Object identity, permissions and observation time matter. [Table diagnostics](https://docs.aws.amazon.com/redshift/latest/dg/r_SVV_TABLE_INFO.html).

```sql
SELECT
    "schema",
    "table",
    table_id,
    diststyle,
    tbl_rows,
    size AS size_mb,
    skew_rows,
    unsorted,
    stats_off
FROM svv_table_info
WHERE size > 1024
ORDER BY skew_rows DESC;
```

Example output:

| Table             | Distribution     | Size   | skew_rows |
| ----------------- | ---------------- | ------ | --------- |
| fact_transactions | KEY(country)     | 800 GB | 24.50     |
| fact_payments     | KEY(customer_id) | 350 GB | 8.20      |
| fact_orders       | KEY(order_id)    | 500 GB | 1.15      |
| dim_customer      | EVEN             | 20 GB  | 1.02      |

`skew_rows` represents the ratio between the slice containing the most rows and the slice containing the fewest rows.

**Row max/min ratio = largest slice row count / smallest slice row count, when the minimum is nonzero.**

For example:

**Independent example: 400 million / twenty million = twentyfold row skew.**

The largest slice contains 20 times as many rows as the smallest slice.

#### How should skew ratios be interpreted?

| Skew ratio | Practical interpretation            |
| ---------- | ----------------------------------- |
| 1.0–1.2    | Excellent distribution              |
| 1.2–2.0    | Generally acceptable                |
| 2.0–4.0    | Investigate for important workloads |
| 4.0–10.0   | Significant imbalance               |
| Above 10.0 | Potentially severe skew             |

These are illustrative triage bands, not AWS service limits. Do not equate a row max/min ratio, disk-block imbalance and SYS percentage skewness; each measures a different aspect. Include zero-row slices and treat undefined ratios explicitly rather than accepting a low or missing catalog number as proof of balance.

An extreme ratio on a tiny table may be irrelevant. A moderate ratio on a multi-terabyte fact table may have substantial consequences.

### 4.2 Identify row distribution across individual slices

On a provisioned Redshift cluster, use `STV_TBL_PERM` and `STV_SLICES` to examine individual slices and their associated nodes.

```sql
WITH slice_rows AS (
    SELECT
        slice,
        SUM(rows) AS row_count
    FROM stv_tbl_perm
    WHERE id = 123456
      AND db_id = (SELECT oid FROM pg_database WHERE datname = CURRENT_DATABASE())
    GROUP BY slice
)
SELECT
    s.node,
    s.slice,
    COALESCE(r.row_count, 0) AS row_count
FROM stv_slices s
LEFT JOIN slice_rows r
    ON s.slice = r.slice
ORDER BY row_count DESC;
```

Replace `123456` with the table ID obtained from `SVV_TABLE_INFO`.

The left join is useful because slices with zero records must also be included when diagnosing skew.

Example output:

| Node | Slice | Row count   |
| ---- | ----- | ----------- |
| 0    | 0     | 650,000,000 |
| 0    | 1     | 50,000,000  |
| 1    | 2     | 50,000,000  |
| 1    | 3     | 50,000,000  |
| 2    | 4     | 50,000,000  |
| 2    | 5     | 50,000,000  |
| 3    | 6     | 50,000,000  |
| 3    | 7     | 50,000,000  |

### Rows per slice

[data-warehouse-diagram:rs-skew-slice-rows]

**650 million + seven × fifty million = one billion records**; the largest slice holds **65%**, with a **thirteenfold** largest/smallest ratio.

The table clearly has severe storage skew. Note that physical row counts can include deleted row versions that have not yet been reclaimed.

These storage/slice diagnostics target provisioned deployments and need authorized visibility. STV_TBL_PERM spans databases, so the revised query filters the current database as well as table ID. ALL distribution intentionally replicates data and requires a different interpretation from KEY/EVEN. [Physical row-count scope](https://docs.aws.amazon.com/redshift/latest/dg/r_STV_TBL_PERM.html).

### 4.3 Identify physical storage skew using disk blocks

Rows may have different storage sizes due to compression and data characteristics.

Therefore, I would also examine allocated blocks.

```sql
SELECT
    slice,
    COUNT(*) AS blocks,
    COUNT(*) / 1024.0 AS allocated_gib_approx
FROM svv_diskusage
WHERE tbl = 123456
  AND db_id = (SELECT oid FROM pg_database WHERE datname = CURRENT_DATABASE())
GROUP BY slice
ORDER BY blocks DESC;
```

SVV_DISKUSAGE has one row per allocated one-MB block and is provisioned-only with superuser visibility. The revised query restricts database identity and labels blocks / 1,024 as approximate GiB under the binary-block convention. It is an allocation diagnostic, not a direct measure of managed-storage bills, local cache residency or cumulative I/O. The query omits slices with no blocks; left join the slice inventory when checking empty allocations. [Block diagnostic scope](https://docs.aws.amazon.com/redshift/latest/dg/r_SVV_DISKUSAGE.html).

Example:

| Slice | Row count   | Allocated storage |
| ----- | ----------- | ----------------- |
| 0     | 100 million | 200 GB            |
| 1     | 100 million | 80 GB             |
| 2     | 100 million | 75 GB             |
| 3     | 100 million | 85 GB             |

Here, row distribution is balanced, but allocated storage is not.

[data-warehouse-diagram:rs-skew-blocks]

This can happen when data compressibility, variable-length values, deleted rows or block utilization differ across slices.

## 5. How do you identify processing skew during query execution?

### 5.1 Identify the problematic query

Use `SYS_QUERY_HISTORY` to identify slow queries.

```sql
SELECT
    query_id,
    query_text,
    execution_time / 1000000.0 AS execution_seconds,
    queue_time / 1000000.0 AS queue_seconds
FROM sys_query_history
WHERE status = 'success'
  AND start_time >= DATEADD(hour, -24, GETDATE())
ORDER BY execution_time DESC
LIMIT 20;
```

It is important to distinguish execution time from queue time.

Queueing is not evidence of data skew. This history query selects completed successful queries, so inspect running/failed work separately. Record database, query identity, workload, status and actual business latency; visible history may cover only the current user.

### 5.2 Use SYS_QUERY_DETAIL

[data-warehouse-diagram:rs-skew-query-evidence]

For modern Redshift monitoring, including Serverless workloads, I would prefer `SYS_QUERY_DETAIL`.

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS step_name,
    table_name,
    input_rows,
    output_rows,
    data_skewness,
    time_skewness,
    duration / 1000000.0 AS segment_duration_seconds,
    spilled_block_local_disk,
    spilled_block_remote_disk
FROM sys_query_detail
WHERE query_id = 987654
  AND LOWER(TRIM(metrics_level)) = 'step'
ORDER BY duration DESC;
```

Important metrics:

| Column                      | Purpose                              |
| --------------------------- | ------------------------------------ |
| `data_skewness`             | Imbalance in output-row distribution |
| `time_skewness`             | Imbalance in execution time          |
| `input_rows`                | Rows entering the step               |
| `output_rows`               | Rows emitted by the step             |
| `duration`                  | Recorded duration at segment level   |
| `spilled_block_local_disk`  | Local disk spill                     |
| `spilled_block_remote_disk` | Remote storage spill                 |

SYS skewness values are percentages from zero to one hundred; they are not max/min ratios. Use explicit step metric level and retain child/stream/segment/step identity. The revised duration alias says segment_duration_seconds because duration repeats at segment scope even on step rows; overlapping segments and repeated timings must not be added as serial operator time. Spill fields count blocks, not an independent byte or latency measure. [SYS metric semantics](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html).

Example output:

| Step       | Data skew | Time skew | Duration | Spill blocks |
| ---------- | --------- | --------- | -------- | ------------ |
| Scan       | 4%        | 5%        | 8 sec    | 0            |
| Distribute | 92%       | 84%       | 65 sec   | 0            |
| Hash join  | 96%       | 91%       | 180 sec  | 25,000       |
| Aggregate  | 12%       | 15%       | 4 sec    | 0            |

Interpretation:

The scan appears reasonably balanced, but the redistribution and hash join stages exhibit severe skew.

This suggests a query-processing issue associated with the join or redistribution key rather than necessarily a storage-distribution problem.

The duration is recorded at segment level, so it should not be summed indiscriminately across steps.

### 5.3 Use SVL_QUERY_REPORT for slice-level execution details

For applicable completed work on the main provisioned cluster, use its mapped legacy child query ID. The following examples use **45678**, separate from SYS user query **987654**. Do not join the two families by assuming identical numeric IDs.

```sql
SELECT
    segment,
    step,
    slice,
    TRIM(label) AS operation,
    rows,
    bytes,
    elapsed_time / 1000000.0 AS segment_elapsed_seconds,
    is_diskbased
FROM svl_query_report
WHERE query = 45678
ORDER BY segment, step, elapsed_time DESC;
```

Example output for one execution step:

| Slice | Output rows | Elapsed time | Disk based |
| ----- | ----------- | ------------ | ---------- |
| 0     | 500 million | 120 sec      | Yes        |
| 1     | 25 million  | 8 sec        | No         |
| 2     | 30 million  | 9 sec        | No         |
| 3     | 20 million  | 7 sec        | No         |

### Execution time across slices

[data-warehouse-diagram:rs-skew-slice-time]

The chosen outputs total **575 million rows**, of which slice zero emits **500 million (86.96%)**. Row max/min is **25×**; recorded segment elapsed-time max/min is **120 / seven ≈ 17.14×**.

The parallel segment must wait for the slowest participating slice.

SVL_QUERY_REPORT rows and bytes are step outputs, while elapsed_time records the segment duration for that slice. A disk-based flag describes a supported step, not the quantity of spill or exclusive time spent in it. rows_pre_filter helps inspect scan input before ghost-row and user filtering. [Legacy report semantics](https://docs.aws.amazon.com/redshift/latest/dg/r_SVL_QUERY_REPORT.html).

### 5.4 Calculate query-level skew ratios

```sql
SELECT
    segment,
    step,
    TRIM(label) AS operation,
    COUNT(DISTINCT slice) AS reported_slices,

    MIN(rows) AS min_rows,
    MAX(rows) AS max_rows,
    AVG(rows::DOUBLE PRECISION) AS avg_rows,

    ROUND(
        MAX(rows)::DECIMAL(30,2)
        / NULLIF(MIN(rows), 0),
        2
    ) AS row_skew_ratio,

    ROUND(
        MAX(elapsed_time)::DECIMAL(30,2)
        / NULLIF(MIN(elapsed_time), 0),
        2
    ) AS segment_time_skew_ratio

FROM svl_query_report
WHERE query = 45678
GROUP BY segment, step, TRIM(label)
ORDER BY segment_time_skew_ratio DESC NULLS LAST;
```

A zero-denominator NULL ratio requires investigation. reported_slices counts slices with records in this diagnostic, not necessarily slices doing nonzero useful work. Check missing and zero-output slices as well as expected parallelism; a deliberately single-slice return or final aggregate is not automatically a defect.

### 5.5 Use EXPLAIN to identify redistribution

```sql
EXPLAIN
SELECT
    c.customer_name,
    SUM(t.amount)
FROM fact_transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
GROUP BY c.customer_name;
```

Look for the following redistribution indicators:

| Execution-plan indicator | Meaning                                     |
| ------------------------ | ------------------------------------------- |
| `DS_DIST_NONE`           | Matching rows already colocated             |
| `DS_DIST_INNER`          | Inner table redistributed                   |
| `DS_DIST_OUTER`          | Outer table redistributed                   |
| `DS_DIST_BOTH`           | Both tables redistributed                   |
| `DS_BCAST_INNER`         | Inner table broadcast to compute nodes      |
| `DS_DIST_ALL_NONE`       | Inner table already replicated              |
| `DS_DIST_ALL_INNER`      | Inner table redistributed to a single slice |

`DS_DIST_BOTH` can be particularly expensive when two large tables are joined.

However, `DS_DIST_NONE` does not guarantee a balanced join. Both tables could already be colocated using a highly skewed key.

EXPLAIN reveals the planned data movement, whereas runtime statistics reveal the actual workload imbalance.

[data-warehouse-diagram:rs-skew-plan]

## 6. How do you identify the root cause of a skewed distribution key?

[data-warehouse-diagram:rs-skew-key-profile]

Before changing the distribution key, I would profile the existing key and its potential replacements.

### 6.1 Check cardinality and NULL percentage

```sql
SELECT
    COUNT(*) AS total_rows,

    COUNT(DISTINCT customer_id) AS distinct_customers,

    COUNT(DISTINCT transaction_id) AS distinct_transactions,

    COUNT(DISTINCT country) AS distinct_countries,

    SUM(
        CASE WHEN customer_id IS NULL
             THEN 1 ELSE 0 END
    ) AS null_customer_ids,

    100.0 * SUM(
        CASE WHEN customer_id IS NULL
             THEN 1 ELSE 0 END
    ) / NULLIF(COUNT(*), 0) AS null_percentage

FROM fact_transactions;
```

Example output:

| Metric                      | Value       |
| --------------------------- | ----------- |
| Total records               | 1 billion   |
| Distinct transaction IDs    | 1 billion   |
| Distinct customer IDs       | 10 million  |
| Distinct countries          | 25          |
| NULL customer IDs           | 200 million |
| Customer ID NULL percentage | 20%         |

`transaction_id` appears promising from a distribution perspective.

However, we still need to evaluate whether it is useful for joins.

### 6.2 Identify hot keys

```sql
WITH key_counts AS (
    SELECT
        customer_id,
        COUNT(*) AS row_count
    FROM fact_transactions
    GROUP BY customer_id
)
SELECT
    customer_id,
    row_count,
    ROUND(
        100.0 * row_count
        / SUM(row_count) OVER (),
        2
    ) AS percentage
FROM key_counts
ORDER BY row_count DESC
LIMIT 10;
```

Example:

| Customer ID | Transactions | Percentage |
| ----------- | ------------ | ---------- |
| 1001        | 350 million  | 35%        |
| NULL        | 200 million  | 20%        |
| 1002        | 100 million  | 10%        |
| 1003        | 50 million   | 5%         |
| 1004        | 10 million   | 1%         |

This independent profile has customer 1001 at **35%**, distinct from the earlier **40%** hot-key scenario. The displayed five groups account for **71%**, leaving **29%** in omitted groups. The NULL group is included in the frequency denominator even though COUNT(DISTINCT customer_id) excludes NULL.

### 6.3 Analyze filtered cardinality

A distribution key should work well for common access patterns.

```sql
SELECT
    transaction_date,
    COUNT(*) AS total_rows,
    COUNT(DISTINCT customer_id) AS customers,
    COUNT(DISTINCT transaction_id) AS transactions
FROM fact_transactions
WHERE transaction_date >= CURRENT_DATE - 30
GROUP BY transaction_date
ORDER BY transaction_date DESC;
```

A column may distribute several years of historical data effectively but perform poorly for daily or tenant-specific queries.

### 6.4 Analyze frequently executed joins

I would identify the most important join patterns across dashboards, ETL pipelines and reporting queries.

| Join column    | Workload frequency | Data distribution |
| -------------- | ------------------ | ----------------- |
| customer_id    | 50%                | Highly skewed     |
| transaction_id | 35%                | Uniform           |
| merchant_id    | 10%                | Moderately skewed |
| country        | 5%                 | Highly skewed     |

The objective is not simply to find the most uniform column. It is to find the distribution strategy that minimizes overall workload execution cost.

For multi-terabyte tables, exact cardinality profiling and frequency aggregations can themselves be expensive. Run them during lower-utilization periods, on representative subsets, or use approximate distinct counts where exact results are unnecessary.

## 7. How would you redesign the distribution key?

A good distribution strategy balances two competing objectives:

**Uniform distribution**

Spread data and processing across all available slices.

**Data colocation**

Minimize network redistribution during joins.

The most uniformly distributed key is not necessarily the best overall key.

### 7.1 Choose a high-cardinality, uniformly distributed join key

Suppose the existing tables are:

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

```sql
CREATE TABLE fact_payments (
    payment_id BIGINT,
    transaction_id BIGINT,
    payment_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(payment_id);
```

Most transaction-payment joins happen on `transaction_id`.

```sql
SELECT
    t.transaction_id,
    t.amount,
    p.payment_amount
FROM fact_transactions t
JOIN fact_payments p
    ON t.transaction_id = p.transaction_id;
```

A better distribution strategy could be:

```sql
ALTER TABLE fact_transactions
ALTER DISTKEY transaction_id;
```

```sql
ALTER TABLE fact_payments
ALTER DISTKEY transaction_id;
```

Now matching transaction and payment records can reside on the same slice.

### Colocation using transaction_id

[data-warehouse-diagram:rs-skew-colocation]

Use compatible distribution-key data types and equality predicates; verify the selected plan rather than assuming every related query avoids movement. A transaction can legitimately have several payments, so confirm report grain before summing transaction amounts.

Advantages include better workload balance, less network traffic, lower risk of join spilling and improved parallelism.

However, joins on `customer_id` may now require redistribution. Therefore, this redesign must be evaluated against the entire workload.

Changing DISTKEY requires physical redistribution. Review locking, additional capacity, maintenance restrictions and dependencies; manually changing an AUTO table also affects subsequent automatic distribution management. [ALTER TABLE behavior](https://docs.aws.amazon.com/redshift/latest/dg/r_ALTER_TABLE.html).

### 7.2 Use DISTSTYLE EVEN

If no suitable distribution key exists, use EVEN distribution.

```sql
ALTER TABLE fact_transactions
ALTER DISTSTYLE EVEN;
```

Redshift distributes rows across slices in a round-robin fashion.

**When would I use EVEN distribution?**

- No dominant join key exists.
- All potential distribution keys exhibit severe skew.
- The table is primarily scanned rather than joined.
- The table is a staging or intermediate processing table.
- Uniform processing is more important than join colocation.

The limitation is that large joins may require network redistribution.

EVEN distribution can eliminate key-based storage skew without necessarily eliminating query-processing skew.

### 7.3 Use DISTSTYLE ALL for suitable dimension tables

Consider a relatively small customer dimension.

```sql
ALTER TABLE dim_customer
ALTER DISTSTYLE ALL;
```

Redshift stores a complete copy of the table on each compute node.

Fact data remains distributed, while each node has a complete copy of the dimension.

This allows a large fact table to join with a replicated dimension without redistributing matching dimension rows for appropriate join plans.

It is useful for relatively small, frequently joined, infrequently updated dimensions.

Disadvantages:

- Increased total storage consumption.
- Additional loading and maintenance overhead.
- Unsuitable for very large fact tables.
- Certain join plans can become inefficient when an ALL-distributed table is used on the wrong side of a join.

For example, a 20 GB dimension replicated across 10 nodes could require approximately 200 GB of aggregate table storage, ignoring other overhead.

ALL distribution is intentional replication, so its slice distribution should not be interpreted like ordinary KEY or EVEN distribution.

### 7.4 Use DISTSTYLE AUTO

```sql
ALTER TABLE fact_transactions
ALTER DISTSTYLE AUTO;
```

Redshift can automatically evaluate table characteristics and workload patterns and modify the distribution strategy.

Automatic Table Optimization is particularly useful when workloads evolve or an optimal distribution key is not obvious.

You can monitor recommendations and automatic changes using:

```sql
SELECT *
FROM svv_alter_table_recommendations;
```

```sql
SELECT *
FROM svl_auto_worker_action;
```

AUTO is a useful default, but it is not a guarantee that every skewed query will be optimized immediately. Critical workloads should still be monitored and benchmarked.

### 7.5 Distribution key selection framework

[data-warehouse-diagram:rs-skew-styles]

| Candidate        | Cardinality | Uniformity | Join usefulness | Recommendation                              |
| ---------------- | ----------- | ---------- | --------------- | ------------------------------------------- |
| transaction_id   | Very high   | Excellent  | High            | Strong candidate                            |
| customer_id      | High        | Poor       | High            | Investigate hot keys                        |
| merchant_id      | Medium      | Moderate   | Medium          | Workload dependent                          |
| transaction_date | Medium      | Variable   | Low             | Prefer as sort key for date-range workloads |
| country          | Low         | Poor       | Low             | Avoid for large fact tables                 |
| payment_status   | Very low    | Poor       | Low             | Avoid                                       |

Redshift supports a single distribution-key column per table. If a composite business key is needed for distribution, a derived column can be created, but its distribution quality and join semantics must be validated.

## 8. How would you resolve skew without modifying the entire table immediately?

This is particularly important in production environments where fact tables may contain several terabytes of data and support business-critical dashboards.

Changing the distribution key immediately can be expensive.

I would first consider query-level and incremental mitigation strategies.

### 8.1 Create a temporary table with a better distribution key

Suppose a 5 TB transactions table is distributed by `customer_id`, but a particular report joins transactions and payments by `transaction_id`.

Instead of redistributing the complete table, create a temporary table containing only the required data.

```sql
CREATE TEMP TABLE tmp_transactions
DISTSTYLE KEY
DISTKEY(transaction_id)
SORTKEY(transaction_date)
AS
SELECT
    transaction_id,
    customer_id,
    transaction_date,
    amount
FROM fact_transactions
WHERE transaction_date >= CURRENT_DATE - 7;
```

If needed, refresh its optimizer statistics:

```sql
ANALYZE tmp_transactions;
```

Then execute:

```sql
SELECT
    t.transaction_id,
    t.amount,
    p.payment_amount
FROM tmp_transactions t
JOIN fact_payments p
    ON t.transaction_id = p.transaction_id;
```

If `fact_payments` is also distributed by `transaction_id`, the join can be colocated.

[data-warehouse-diagram:rs-skew-temp]

Chosen decimal units: a **five-TB base** and a **100-GB filtered/projected temporary result**, **fiftyfold smaller**. This is the temporary output redistributed, not proof that only 100 GB was scanned from the source. The >= CURRENT_DATE - seven predicate includes the boundary date and has no upper bound; use explicit start/end timestamps or dates for a precise seven-day reporting window.

Temporary creation still reads the original layout and pays scan, redistribution, storage and statistics costs; it does not remove source scan skew. Use the same session for subsequent temp-table statements. Temporary-table queries have Concurrency Scaling restrictions, so include eligibility and all staging costs in the comparison.

For frequently repeated reports, a persistent derived table or materialized view may be more appropriate.

### 8.2 Pre-aggregate data before joining

Suppose the business requirement is to calculate total transactions and payments per customer.

A poor implementation is:

```sql
SELECT
    t.customer_id,
    SUM(t.amount),
    SUM(p.payment_amount)
FROM fact_transactions t
JOIN fact_payments p
    ON t.customer_id = p.customer_id
GROUP BY t.customer_id;
```

This can create both skew and double-counting because the two tables may have many matching rows.

A better implementation for customer-level totals is:

```sql
WITH transactions_agg AS (
    SELECT
        customer_id,
        SUM(amount) AS total_transaction_amount
    FROM fact_transactions
    GROUP BY customer_id
),

payments_agg AS (
    SELECT
        customer_id,
        SUM(payment_amount) AS total_payment_amount
    FROM fact_payments
    GROUP BY customer_id
)

SELECT
    t.customer_id,
    t.total_transaction_amount,
    p.total_payment_amount
FROM transactions_agg t
JOIN payments_agg p
    ON t.customer_id = p.customer_id;
```

Example for a hot customer:

[data-warehouse-diagram:rs-skew-preaggregate]

Under the earlier **100,000 × fifty thousand** chosen matches, the raw join could emit **five billion combinations**; one aggregate row on each side gives **one matched customer row**. This is a change to intended customer-total semantics, not equivalence to an accidentally inflated raw join.

Pre-aggregation can dramatically reduce join cardinality, network traffic and memory requirements.

Customer-level totals must be the intended result, with matching reporting periods, currencies and statuses on both inputs. This example assumes fact_payments has customer_id; the earlier minimal payment DDL does not. Its INNER JOIN excludes customers present on only one side and NULL-key groups; select LEFT/FULL/null handling explicitly if those are required. Compare independently reconciled source aggregates, not the inflated original query.

### 8.3 Apply filters before redistribution

Instead of joining a complete transaction history, restrict the input datasets to the records necessary for the report.

```sql
WITH recent_transactions AS (
    SELECT
        transaction_id,
        customer_id,
        amount
    FROM fact_transactions
    WHERE transaction_date >= CURRENT_DATE - 30
)
SELECT
    t.transaction_id,
    t.amount,
    c.customer_name
FROM recent_transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id;
```

This reduces the amount of data potentially involved in redistribution.

Redshift's optimizer may already push eligible predicates down, so adding a CTE alone does not guarantee improved performance. If necessary, explicitly materialize the filtered dataset into a temporary table.

### 8.4 Use salting to distribute hot keys

[data-warehouse-diagram:rs-skew-salting]

Salting is an advanced technique commonly used in distributed data-processing engines such as Spark. It can also be implemented explicitly using SQL in Redshift.

Suppose customer `1001` has 400 million transactions.

Without salting:

```text
customer_id = 1001
```

All records distributed using this key reside on one slice.

With eight salt buckets:

### Hot-key salting

[data-warehouse-diagram:rs-skew-buckets]

Illustrative equal logical buckets: **400 million / eight = fifty million rows each**. Hashing does not guarantee this exact balance, or one bucket per physical slice.

Each salted value can hash independently. Logical buckets are not guaranteed to map to distinct physical slices.

#### Step 1: Create a salted fact table

```sql
CREATE TEMP TABLE tmp_salted_transactions
DISTSTYLE KEY
DISTKEY(salted_key)
AS
SELECT
    transaction_id,
    customer_id,
    amount,

    CASE
        WHEN customer_id = 1001 THEN
            MOD(
                MOD(FNV_HASH(transaction_id), 8) + 8,
                8
            )
        ELSE 0
    END AS salt,

    CAST(customer_id AS VARCHAR(30))
        || '_' ||
    CAST(salt AS VARCHAR(10)) AS salted_key

FROM fact_transactions;
```

The nested MOD expression normalizes signed hashes to salts zero through seven. Assume a stable non-NULL transaction ID for hot-key rows and the same key serialization on both sides. Redshift allows the shown lateral SELECT alias reference; ensure no source column named salt shadows it. NULL customer keys make salted_key NULL; the shown equality INNER JOIN intentionally does not match them, just like an ordinary customer equality join.

In production, I would normally limit this operation to the required time range or affected workload.

#### Step 2: Create a salt bucket reference table

```sql
CREATE TEMP TABLE salt_buckets (
    salt INTEGER
)
DISTSTYLE ALL;

INSERT INTO salt_buckets
VALUES (0), (1), (2), (3),
       (4), (5), (6), (7);
```

#### Step 3: Replicate matching dimension records

```sql
CREATE TEMP TABLE tmp_salted_customers
DISTSTYLE KEY
DISTKEY(salted_key)
AS
SELECT
    c.customer_id,
    c.customer_name,
    s.salt,

    CAST(c.customer_id AS VARCHAR(30))
        || '_' ||
    CAST(s.salt AS VARCHAR(10)) AS salted_key

FROM dim_customer c
CROSS JOIN salt_buckets s
WHERE c.customer_id = 1001
   OR s.salt = 0;
```

Assume one current dimension row per customer, or an explicit temporal match. The small bucket table contains each salt zero through seven exactly once. Only the hot customer's matching dimension record is replicated across all eight buckets; every fact row must match exactly one copy. Duplicated dimension rows or bucket values multiply outputs and must be rejected or reconciled.

Other customers receive a single bucket.

#### Step 4: Execute the salted join

```sql
SELECT
    t.transaction_id,
    t.customer_id,
    c.customer_name,
    t.amount
FROM tmp_salted_transactions t
JOIN tmp_salted_customers c
    ON t.salted_key = c.salted_key;
```

The hot customer's transactions can now be processed across multiple slices.

#### Step 5: Validate and reaggregate if required

For aggregation workloads, calculate partial aggregates using the salted key and then combine the partial results by the original customer ID.

This works naturally for decomposable aggregates such as `SUM`, `COUNT`, `MIN` and `MAX`. An average requires combining sums and counts rather than averaging bucket averages.

Salting also introduces several trade-offs:

| Advantage                          | Disadvantage                             |
| ---------------------------------- | ---------------------------------------- |
| Distributes hot-key processing     | Additional implementation complexity     |
| Reduces per-slice memory pressure  | Requires replication of matching records |
| Can improve large skewed joins     | Additional data movement                 |
| Avoids changing the original table | More difficult troubleshooting           |

Salting is best suited to a large skewed fact table joined with a relatively small matching dataset. Replicating another enormous fact table may create more overhead than it removes, and salting does not eliminate a genuine many-to-many join explosion.

### Illustrative salting-load model

[data-warehouse-diagram:rs-skew-salt-model]

Assume one billion rows, a forty-percent hot key, sixteen slices and eight salt buckets on distinct slices. Uniform background is **600 million / sixteen = 37.5 million/slice**. Unsalted hot load is **400 + 37.5 = 437.5 million**; salted maximum **fifty + 37.5 = 87.5 million**. This is **80% lower modeled maximum** versus ideal **62.5 million/slice**. Collisions and row/work differences can change actual results; no runtime speedup follows from this arithmetic alone.

### 8.5 Process hot keys separately

[data-warehouse-diagram:rs-skew-hot-split]

Another approach is to separate normal records from known hot keys.

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM fact_transactions
WHERE customer_id <> 1001 OR customer_id IS NULL
GROUP BY customer_id

UNION ALL

SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM fact_transactions
WHERE customer_id = 1001
GROUP BY customer_id;
```

This allows independent optimization of the two workloads.

For example, normal customers can follow the standard execution path, while hot customers use a salted or EVEN-distributed temporary table followed by partial aggregation.

The split by itself does not redistribute the hot customer's stored rows. Its benefit comes from applying an appropriate execution strategy to the separate branch.

The revised normal branch includes customer_id IS NULL, preserving the NULL aggregation group; its predicates are disjoint from the customer 1001 branch. Splitting a query is not itself an execution-isolation or redistribution guarantee.

### 8.6 Create a materialized view

[data-warehouse-diagram:rs-skew-mv]

If skew affects frequently executed analytical queries, create a pre-aggregated materialized view.

```sql
CREATE MATERIALIZED VIEW mv_daily_customer_transactions
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(transaction_date)
AS
SELECT
    transaction_date,
    customer_id,
    COUNT(*) AS transaction_count,
    SUM(amount) AS total_amount
FROM fact_transactions
GROUP BY
    transaction_date,
    customer_id;
```

Refresh it according to the required freshness SLA:

```sql
REFRESH MATERIALIZED VIEW
mv_daily_customer_transactions;
```

Suppose the original fact table contains one billion transactions, while the materialized view contains five million daily customer-level records.

One billion / five million = **200× fewer stored summary rows**, a **99.5% row-count reduction**. It is not an automatic 200× speedup or byte reduction. Each hot customer may now have far fewer rows, but retaining customer_id as DISTKEY still colocates its summary rows.

The materialized view can still experience skew, but the absolute workload may be substantially smaller.

Refresh cost, incremental-refresh eligibility, data freshness and storage overhead must be considered.

## 9. How would you permanently resolve skew in a multi-terabyte production table?

Suppose the organization has the following environment:

| Parameter          | Value          |
| ------------------ | -------------- |
| Fact table size    | 10 TB          |
| Records            | 20 billion     |
| Distribution key   | customer_id    |
| Skew ratio         | 18.5           |
| Ingestion          | Continuous CDC |
| Consumers          | 50 dashboards  |
| Data freshness SLA | 15 minutes     |

Changing the distribution key without preparation could disrupt production workloads.

I would consider two migration approaches.

### Approach A: Direct ALTER TABLE

```sql
ALTER TABLE fact_transactions
ALTER DISTKEY transaction_id;
```

This is operationally simpler because Redshift manages the redistribution.

However, for a very large table, it may consume substantial resources, require additional storage and introduce locking or workload interference.

It should be scheduled only after evaluating maintenance windows, transaction contention and redistribution costs.

### Approach B: Shadow table migration

[data-warehouse-diagram:rs-skew-migration]

Create a new table with the desired distribution strategy, migrate data gradually, synchronize ongoing changes and perform a controlled cutover.

### Step 1: Create the replacement table

```sql
CREATE TABLE fact_transactions_v2 (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18,2),
    updated_at TIMESTAMP
)
DISTSTYLE KEY
DISTKEY(transaction_id)
SORTKEY(transaction_date);
```

The actual production DDL should also preserve required column encodings, defaults, identity behavior, constraints, security policies, grants and other table properties.

### Step 2: Establish a consistent migration checkpoint

Capture a source CDC position or watermark aligned with a consistent source snapshot.

Retain changes that arrive after that checkpoint for replay into the replacement table.

Retain a complete ordered CDC history after that snapshot boundary, including deletes, for the entire migration and recovery period. A timestamp alone is insufficient if events can share it, arrive out of order or be updated during the copy. Record the actual source position and snapshot identity.

### Step 3: Backfill data incrementally

For example, migrate one month at a time.

```sql
INSERT INTO fact_transactions_v2
    (transaction_id, customer_id, transaction_date, amount, updated_at)
SELECT
    transaction_id,
    customer_id,
    transaction_date,
    amount,
    updated_at
FROM fact_transactions
WHERE transaction_date >= '2025-01-01'
  AND transaction_date < '2025-02-01';
```

The INSERT shown is a single non-idempotent copy statement, not a complete safe backfill protocol. Its source must be a consistent snapshot at the captured CDC boundary; repeatedly reading a changing live fact table by month does not create one. Define explicit columns, capture all NULL/out-of-range dates where required, and atomically couple retry-safe batch writes with an audit ledger or use validated idempotent version-aware merges.

| Batch    | Status    | Records | Validation |
| -------- | --------- | ------- | ---------- |
| January  | Completed | 500M    | Passed     |
| February | Completed | 480M    | Passed     |
| March    | Running   | —       | Pending    |
| April    | Pending   | —       | Pending    |

Batch operations must be restartable and idempotent.

For an online migration, historical data must not overwrite newer CDC changes. One safe approach is to backfill from a consistent snapshot first and then replay all subsequent CDC events in source order.

### Step 4: Synchronize ongoing CDC

Since the source system continues receiving inserts, updates and deletes, the replacement table must catch up.

Use the existing CDC infrastructure to apply changes to the replacement table. Deduplicate source events, maintain source ordering, apply deletes correctly and prevent older events from overwriting newer record versions.

When using a `MERGE`-based pipeline, source events must be reduced to the appropriate latest change per business key for each batch, while preserving the semantics of deletes and subsequent reinserts.

### Step 5: Validate both tables

Validate:

- Total and date-wise row counts.
- Distinct transaction IDs and duplicate business keys.
- Financial aggregates and control totals.
- NULL percentages and deleted records.
- Source CDC checkpoints.
- Distribution skew and allocated blocks.
- Query latency and network redistribution.
- Permissions and downstream dependencies.

For financial data, reconciliation should use exact decimal aggregates rather than approximate calculations.

### Step 6: Perform controlled cutover

After CDC catch-up, coordinate or briefly pause ingestion, apply the final outstanding changes and switch consumers to the new table.

One possible table-name swap is:

```sql
BEGIN;

ALTER TABLE fact_transactions
RENAME TO fact_transactions_old;

ALTER TABLE fact_transactions_v2
RENAME TO fact_transactions;

COMMIT;
```

The rename transaction changes names atomically for these local tables; it does not retarget dependencies bound to the old object, migrate grants or swap every external consumer. Inventory views/MVs, source writers, jobs, shares and security policies; gate and test the complete cutover. Use qualified names and a nonconflicting archive name. Reconcile the same source position before accepting the new serving path.

A stable serving view can make such migrations easier when designed in advance.

### Step 7: Maintain a rollback strategy

Do not immediately delete the original table.

Retain it for an approved rollback period. Ensure that post-cutover changes can be replayed into the old table if rollback is necessary.

A simple rename back is not sufficient if the old table has stopped receiving updates.

This shadow-table approach consumes more storage and engineering effort but provides better migration control and opportunities for incremental validation.

## 10. Can adding more nodes resolve data skew?

Not necessarily.

Suppose 80% of records have the same distribution-key value.

### Illustrative scale-out model

[data-warehouse-diagram:rs-skew-scaling]

At **eight slices** with an eighty-percent hot key and uniform twenty-percent background, ideal load is **12.5%**, while the hot slice has **eighty + twenty/eight = 82.5%**, **6.6× ideal**. With sixteen slices, the model is **81.25%** hot versus **6.25%** ideal (**thirteenfold**); capacity alone does not divide the key.

Even if the number of slices increases, records sharing the same distribution-key value remain assigned together.

Additional nodes can increase overall throughput, but they cannot divide a single distribution-key value across multiple slices automatically.

Similarly:

| Operation               | Resolves distribution-key skew?                                     |
| ----------------------- | ------------------------------------------------------------------- |
| Adding compute nodes    | Not necessarily                                                     |
| Increasing RPU capacity | Not necessarily                                                     |
| Increasing query memory | May reduce spilling, not key skew                                   |
| VACUUM                  | No, although reclaiming deleted rows may improve physical imbalance |
| ANALYZE                 | No, but may improve optimizer decisions                             |
| Changing DISTKEY        | Yes, if the replacement key is suitable                             |
| EVEN distribution       | Addresses key-based storage skew                                    |
| Salting                 | Can address hot-key processing skew                                 |
| Pre-aggregation         | Can reduce processing skew                                          |
| AUTO distribution       | May address storage skew over time                                  |

Capacity scaling and workload management are complementary techniques, not substitutes for good distribution design.

## 11. How would you monitor data skew proactively in production?

I would establish table-level, query-level and infrastructure-level monitoring.

### 11.1 Table-level monitoring

Schedule a periodic SQL check:

```sql
SELECT
    table_id,
    "schema",
    "table",
    diststyle,
    size AS size_mb,
    skew_rows,
    tbl_rows
FROM svv_table_info
WHERE skew_rows >= 4
  AND size >= 10240
ORDER BY skew_rows DESC;
```

This example uses a minimum of **10,240 one-MB blocks**, approximately ten GiB under a binary-block convention, with row-skew ratio at least four. Restrict to intended table classes and compare change over time rather than alerting on intentional ALL replicas or empty tables omitted by this view.

The thresholds should be customized based on workload importance and historical performance.

### 11.2 Query-level monitoring

Monitor `SYS_QUERY_DETAIL` for severe execution imbalance.

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    TRIM(step_name) AS step_name,
    data_skewness,
    time_skewness,
    spilled_block_local_disk,
    spilled_block_remote_disk,
    duration / 1000000.0 AS segment_duration_seconds
FROM sys_query_detail
WHERE LOWER(TRIM(metrics_level)) = 'step'
  AND start_time >= DATEADD(hour, -1, GETDATE())
  AND (
      data_skewness >= 80
      OR time_skewness >= 80
  )
  AND duration >= 30000000
ORDER BY duration DESC;
```

This illustrative alert identifies highly imbalanced steps associated with segments running for at least 30 seconds.

High skewness in a short or deliberately single-slice operation should not automatically trigger a production incident.

### 11.3 Monitoring architecture

[data-warehouse-diagram:rs-skew-monitoring]

Authorized scheduled SQL collection and CloudWatch infrastructure metrics feed central history. A separately configured evaluator can correlate workload/SLA impact and deliver SNS/Slack notifications to an operations dashboard. This content does not deploy collectors or alerts.

Suggested production alert thresholds:

| Metric                  | Warning                   | Critical                    |
| ----------------------- | ------------------------- | --------------------------- |
| Table row-skew ratio    | Above 2                   | Above 4                     |
| Query data skewness     | Above 50%                 | Above 80%                   |
| Query time skewness     | Above 50%                 | Above 80%                   |
| Largest hot-key share   | Above 10%                 | Above 25%                   |
| Query execution latency | 1.5x baseline             | 3x baseline                 |
| Disk spilling           | Above historical baseline | Persistent or SLA-impacting |

These are starting points for operational monitoring rather than official AWS limits.

I would combine skew metrics with actual business impact before generating alerts.

## 12. End-to-end production case study

Consider a hypothetical financial data warehouse with the following configuration:

| Parameter        | Existing configuration |
| ---------------- | ---------------------- |
| Fact table       | fact_transactions      |
| Table size       | 4 TB                   |
| Records          | 4 billion              |
| Number of slices | 32                     |
| Distribution key | merchant_id            |
| Largest merchant | 45% of transactions    |
| Query runtime    | 18 minutes             |
| Required SLA     | 3 minutes              |

### Investigation

[data-warehouse-diagram:rs-skew-case]

Running `SVV_TABLE_INFO` reveals a high row-skew ratio.

For this independent case, **four billion × (45% + 55% / thirty-two) = 1.86875 billion** on the hot slice, **46.71875%** of all rows. Other slices hold **68.75 million** each, yielding a modeled row ratio of approximately **27.18×**. These are chosen uniform-background assumptions, not observed system-view results.

Running `SYS_QUERY_DETAIL` reveals severe hash-join imbalance and significant disk spilling.

Profiling reveals that one large merchant accounts for 45% of all transactions.

### Immediate solution

Create filtered, redistributed temporary tables using `transaction_id`, pre-aggregate records where business semantics allow and optimize the most important joins.

This avoids rewriting the complete 4 TB fact table immediately.

### Permanent solution

Create a replacement table using:

```text
DISTSTYLE KEY
DISTKEY(transaction_id)
SORTKEY(transaction_date)
```

Align the payment fact table with the same transaction distribution key where this benefits the dominant workload.

Use appropriate distribution strategies for smaller dimensions.

Backfill historical records, replay CDC changes, reconcile data and perform a controlled migration.

### Illustrative performance improvement

[data-warehouse-diagram:rs-skew-outcomes]

Hypothetical cumulative timings: **eighteen → seven → four → two minutes**, corresponding to initial work, temporary redistribution, pre-aggregation and permanent redesign. Final speedup **ninefold**, runtime reduction **88.89%**, and **one minute below** the three-minute SLA. Seven and four minutes still miss that SLA. Cumulative examples do not isolate each change's causal contribution.

Illustrative outcomes, not measured results from an actual Redshift cluster.

Production benchmarking should use comparable data volumes, cluster capacity, concurrency, statistics and cache conditions. Disable result caching when measuring execution performance where appropriate.

```sql
SET enable_result_cache_for_session TO OFF;
```

Restore the exact original session setting after execution benchmarks; ON or RESET is not necessarily that original value. Disabling result reuse does not flush data/code caches or disable MV rewriting. Use comparable committed data and validated semantics, include temporary creation and refresh/migration costs, and measure redistribution, spill, CPU, P95, failures and concurrent workload impact.

## 13. Decision framework for resolving Redshift skew

[data-warehouse-diagram:rs-skew-decision]

## 14. Common interview traps

| Question                                                             | Answer                                                            |
| -------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Does high cardinality guarantee no skew?                             | No. Value frequency matters.                                      |
| Can an EVEN-distributed table experience processing skew?            | Yes, during joins, filters and aggregations.                      |
| Does VACUUM fix a poor distribution key?                             | No.                                                               |
| Does ANALYZE redistribute data?                                      | No. It updates optimizer statistics.                              |
| Does adding more nodes resolve hot-key skew?                         | No, not fundamentally.                                            |
| Can Redshift have multiple distribution-key columns?                 | No, only one distribution-key column per table.                   |
| Does DS_DIST_NONE guarantee an efficient join?                       | No. Colocated records can still be highly skewed.                 |
| Is a primary key always the best DISTKEY?                            | No. Join patterns and distribution uniformity matter.             |
| Can we change DISTKEY without recreating a table manually?           | Yes, using ALTER TABLE, but physical redistribution still occurs. |
| Does salting eliminate many-to-many join explosions?                 | No. It distributes work but does not change join cardinality.     |
| Are sort keys responsible for distributing data across slices?       | No. They primarily organize data within slices.                   |
| Is the distribution key with the lowest storage skew always optimal? | No. Overall query and data movement costs must be considered.     |

## 15. Interview-ready answer

Data skew in Redshift occurs when data or query-processing workloads are unevenly distributed across compute slices. Since Redshift uses an MPP architecture, a parallel execution stage can become bottlenecked by its slowest slice.

I classify skew into storage skew and processing skew. Storage skew is generally caused by poor distribution-key selection, low cardinality, NULL-heavy columns or frequently repeated values. Processing skew can occur even when storage is balanced because of selective filters, hot join keys, data redistribution, aggregation or many-to-many joins.

I first use `SVV_TABLE_INFO` to identify skewed tables, followed by `STV_TBL_PERM`, `STV_SLICES` and `SVV_DISKUSAGE` to analyze physical distribution on provisioned clusters. For query-processing skew, I use `SYS_QUERY_DETAIL`, `SVL_QUERY_REPORT` and `EXPLAIN` to identify the exact execution stage where imbalance occurs.

After identifying the root cause, I profile candidate distribution keys based on cardinality, value frequency, NULL percentage, filtered cardinality and join patterns. Depending on the workload, I choose a better distribution key, EVEN distribution, ALL distribution for suitable dimensions or AUTO distribution.

For immediate mitigation without rewriting a large production table, I use filtered temporary tables with appropriate distribution keys, pre-aggregation, hot-key isolation, salting or materialized views.

For permanent remediation of a multi-terabyte table, I evaluate direct `ALTER TABLE` against a shadow-table migration involving incremental backfill, CDC synchronization, reconciliation, controlled cutover and rollback support.

**The ultimate objective is not simply to distribute an equal number of records across slices. It is to balance computational work, minimize network redistribution, reduce disk spilling and maximize overall cluster throughput while maintaining business correctness and production SLAs.**
