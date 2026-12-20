# How would you choose an appropriate distribution key for a large fact table?

Choosing an appropriate distribution key (`DISTKEY`) is one of the most important physical data modeling decisions in Amazon Redshift because it directly influences:

- Data distribution across compute node slices.
- Parallel query execution.
- Network communication between compute nodes.
- Join performance.
- Storage and execution skew.
- Memory utilization and disk spilling.
- Overall query latency, throughput, and infrastructure cost.

The fundamental objective of selecting a distribution key is to achieve two potentially competing goals:

1. **Distribute data uniformly across all compute slices.**
2. **Minimize data redistribution during expensive joins and aggregations.**

A frequently used join column is not necessarily a good distribution key if it causes significant data skew.

## 1. How does a distribution key work internally?

Amazon Redshift uses hash-based distribution when a table is configured with `DISTSTYLE KEY`.

Consider a large sales fact table:

```sql
CREATE TABLE fact_sales (
    sale_id       BIGINT,
    customer_id   BIGINT,
    product_id    BIGINT,
    store_id      INTEGER,
    sale_date     DATE,
    amount        DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (sale_date);
```

When Redshift inserts a record, it conceptually performs the following operations:

1. Extracts the `customer_id` value.
2. Applies an internal hash function.
3. Maps the hash value to a compute slice.
4. Stores the record on the assigned slice.

Conceptually:

**Conceptual target slice = Redshift mapping of the hash of the distribution-key value.**

The exact internal mapping is managed by Redshift.

#### Hash-based data distribution

Illustrative mapping: identical distribution key values are assigned to the same slice. Different key values can also map to the same slice.

This property is particularly useful when two large tables are frequently joined using the same distribution key. However, it also creates a problem when a particular key value occurs disproportionately often.

## 2. What characteristics should a good distribution key have?

An ideal distribution key should have the following characteristics:

| Characteristic                   | Reason                                                     |
| -------------------------------- | ---------------------------------------------------------- |
| High cardinality                 | Provides sufficient distinct values to utilize all slices. |
| Uniform value frequency          | Prevents excessive concentration of records.               |
| Low NULL percentage              | Prevents NULL-related skew.                                |
| Frequent expensive joins         | Reduces network redistribution.                            |
| High cardinality after filtering | Maintains parallelism for typical queries.                 |
| Stable values                    | Avoids unnecessary movement of records during updates.     |
| Compatible data types            | Facilitates collocated joins between tables.               |
| Predictable future distribution  | Prevents skew as the business grows.                       |

A good distribution key must be evaluated against both the underlying dataset and the actual query workload.

## 3. How do cardinality and data distribution influence your decision?

### 3.1 Cardinality

Cardinality refers to the number of distinct values in a column.

Consider a fact table containing one billion sales records.

| Column           | Distinct values | Potential suitability             |
| ---------------- | --------------- | --------------------------------- |
| `sale_id`        | 1 billion       | Excellent distribution potential  |
| `customer_id`    | 20 million      | Excellent candidate               |
| `product_id`     | 500,000         | Potentially good                  |
| `store_id`       | 5,000           | Depends on frequency distribution |
| `sale_date`      | 1,825           | Depends on query filters          |
| `country_code`   | 50              | Potentially poor                  |
| `payment_status` | 5               | Poor                              |
| `is_active`      | 2               | Very poor                         |

Suppose the Redshift cluster contains 32 compute slices.

If the distribution key contains only five distinct values, at most five slices can contain records from that table.

Because hash collisions are possible, even fewer slices might be used.

#### Impact of distribution key cardinality

[data-warehouse-diagram:redshift-key-cardinality]

Low-cardinality distribution keys undermine the massively parallel processing architecture of Redshift.

#### Why is high cardinality beneficial?

High cardinality increases the opportunity for:

- Uniform distribution across slices.
- Parallel table scans.
- Parallel join execution.
- Balanced CPU and memory utilization.
- Effective utilization of additional compute resources.
- Reduced processing bottlenecks.

However, high cardinality alone does not guarantee uniform distribution.

### 3.2 Frequency distribution

Consider two columns, each containing one million distinct values.

**Column A:**

Every distinct value appears approximately 1,000 times.

**Column B:**

One particular value appears 600 million times, while the remaining records are distributed among the other distinct values.

Both columns have high cardinality, but their physical distribution characteristics are completely different.

#### Uniform distribution vs. skewed distribution

| Illustrative placement | Largest slice | Each other slice |
| --- | --- | --- |
| Uniform one-billion-row distribution across eight slices | 125 million | 125 million |
| 60% hot key plus a uniformly distributed remainder | 650 million | 50 million |

The same cluster can exhibit radically different parallel processing efficiency depending on the chosen key.

In the second scenario, one slice processes 650 million records while every other slice processes only 50 million records.

The query cannot complete until the slowest participating slice completes its required work.

This is known as the **straggler problem** in distributed computing.

### 3.3 Cardinality after filtering

A particularly important consideration in Redshift is the cardinality of the records that actually participate in queries.

Consider:

```sql
DISTKEY (sale_date)
```

Suppose the table contains five years of data, with approximately 1,825 distinct dates.

At first glance, this might appear to be sufficient for 32 slices.

However, most dashboards execute queries such as:

```sql
SELECT
    SUM(amount)
FROM fact_sales
WHERE sale_date = '2026-12-08';
```

Because every record for that date has the same distribution key value, those records reside on one slice.

Similarly:

```sql
SELECT
    SUM(amount)
FROM fact_sales
WHERE sale_date BETWEEN '2026-12-01'
                    AND '2026-12-07';
```

The seven distinct dates can reside on at most seven slices.

Consequently, a table with balanced overall storage can still experience severely unbalanced query execution.

AWS specifically recommends evaluating distribution key cardinality within commonly filtered datasets. See the [distribution-key selection guidance](https://docs.aws.amazon.com/redshift/latest/dg/c_best-practices-best-dist-key.html).

For a typical sales workload, a better starting design might be:

```sql
DISTKEY (customer_id)
SORTKEY (sale_date)
```

Here:

- `customer_id` distributes records across slices.
- `sale_date` enables block pruning for date-range queries.
- Multiple slices can process records for the same date.

This illustrates the complementary purposes of distribution keys and sort keys.

## 4. Should the distribution key always be a frequently used join column?

**No.** Join frequency is important, but it is only one factor.

A distribution key should ideally optimize expensive joins without introducing significant skew.

### 4.1 Benefits of choosing a join column

Consider two large tables:

| Table          | Records     | Size   |
| -------------- | ----------- | ------ |
| `fact_sales`   | 5 billion   | 2 TB   |
| `dim_customer` | 100 million | 100 GB |

Both tables use `customer_id` as their distribution key.

```sql
CREATE TABLE fact_sales (
    sale_id BIGINT,
    customer_id BIGINT,
    sale_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (sale_date);
```

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT,
    customer_name VARCHAR(200),
    city VARCHAR(100)
)
DISTSTYLE KEY
DISTKEY (customer_id);
```

Consider the query:

```sql
SELECT
    c.city,
    SUM(f.amount) AS total_sales
FROM fact_sales f
JOIN dim_customer c
    ON f.customer_id = c.customer_id
GROUP BY c.city;
```

Because the tables are distributed using compatible customer identifiers, matching customer records can be joined locally.

#### Collocated join

[data-warehouse-diagram:redshift-key-colocation]

No network redistribution is needed for the collocated join itself. Subsequent aggregations may still require data movement.

The execution plan can contain:

```text
XN Hash Join DS_DIST_NONE
    Hash Cond: f.customer_id = c.customer_id
```

`DS_DIST_NONE` indicates that neither join input needs redistribution for that join step. See the [Redshift redistribution indicators](https://docs.aws.amazon.com/redshift/latest/dg/c_data_redistribution.html).

This can substantially improve the performance of large distributed joins.

### 4.2 When should you avoid a frequently used join column?

Consider a multi-tenant financial warehouse:

```text
fact_transactions
    transaction_id
    tenant_id
    account_id
    transaction_date
    transaction_amount
```

Suppose every major query joins on `tenant_id`.

However, tenant distribution is:

| Tenant            | Percentage of transactions |
| ----------------- | -------------------------- |
| Tenant A          | 75%                        |
| Tenant B          | 10%                        |
| Tenant C          | 5%                         |
| Other 997 tenants | 10%                        |

Choosing:

```sql
DISTKEY (tenant_id)
```

would concentrate at least 75% of the table's records on a single slice.

Even though tenant joins could be collocated, overall performance could deteriorate because of extreme skew.

Instead, consider:

```sql
DISTKEY (account_id)
```

Or:

```sql
DISTSTYLE EVEN
```

The small tenant dimension could be configured as:

```sql
CREATE TABLE dim_tenant (
    tenant_id BIGINT,
    tenant_name VARCHAR(200)
)
DISTSTYLE ALL;
```

This makes the tenant dimension available across compute nodes without requiring the fact table to be distributed by `tenant_id`.

### 4.3 Join frequency versus join cost

Suppose the fact table participates in the following workload:

| Join column   | Executions/day | Joining dimension size after filtering |
| ------------- | -------------- | -------------------------------------- |
| `country_id`  | 10,000         | 10 KB                                  |
| `product_id`  | 4,000          | 2 GB                                   |
| `customer_id` | 2,000          | 80 GB                                  |
| `account_id`  | 500            | 150 GB                                 |

Although `country_id` is the most frequently used join column, it is unlikely to be a good distribution key.

The country dimension is sufficiently small that broadcasting or replicating it is relatively inexpensive.

The customer join might provide substantially greater overall savings in network communication.

A useful initial prioritization model is:

**Estimated join benefit ≈ execution frequency × bytes otherwise redistributed × fraction of redistribution eliminated.**

Where:

- Frequency: number of executions of the join.
- Bytes: estimated redistribution per execution without colocation.
- Reduction fraction: estimated share of that movement eliminated.

This is an engineering heuristic, not Redshift's internal optimizer cost formula.

**Choose a distribution key based on the cumulative cost of joins, not simply their frequency.**

## 5. What happens when a distribution key contains many NULL values?

When a distribution key contains NULL values, Redshift places those NULL-key records on the same slice.

Consequently, a large number of NULL values can introduce significant data skew. See the [AWS distribution-key engineering playbook](https://aws.amazon.com/blogs/big-data/amazon-redshift-engineerings-advanced-table-design-playbook-distribution-styles-and-distribution-keys/).

### 5.1 Example

Suppose:

```sql
DISTKEY (customer_id)
```

The fact table contains one billion records:

| Customer ID category | Records     |
| -------------------- | ----------- |
| NULL                 | 400 million |
| Non-NULL             | 600 million |
| Total                | 1 billion   |

Assume eight slices and an otherwise uniform distribution of non-NULL values.

#### Distribution of NULL-heavy records

[data-warehouse-diagram:redshift-null-key-skew]

Although only 40% of the records contain NULL, nearly half of the table could reside on one slice.

### 5.2 Production impact

NULL-heavy distribution keys can cause:

- Unbalanced storage.
- Increased query execution time.
- Underutilized compute slices.
- Higher memory pressure on the overloaded slice.
- Increased disk spilling.
- Reduced scalability.
- Inefficient utilization of the cluster.

### 5.3 How do you identify NULL-heavy columns?

```sql
SELECT
    COUNT(*) AS total_rows,
    COUNT(customer_id) AS non_null_rows,
    COUNT(*) - COUNT(customer_id) AS null_rows,
    100.0 * (COUNT(*) - COUNT(customer_id))
        / NULLIF(COUNT(*), 0) AS null_percentage
FROM fact_sales;
```

Example output:

| total_rows    | non_null_rows | null_rows   | null_percentage |
| ------------- | ------------- | ----------- | --------------- |
| 1,000,000,000 | 600,000,000   | 400,000,000 | 40.00           |

### 5.4 How do you handle NULL-heavy distribution keys?

#### Option A: Choose another distribution key

If `transaction_id` or `account_id` has better distribution characteristics, use that column instead.

```sql
DISTKEY (transaction_id)
```

The trade-off is that some joins may require redistribution.

#### Option B: Use EVEN distribution

```sql
DISTSTYLE EVEN
```

Redshift distributes records independently of the NULL values, providing approximately balanced row distribution.

#### Option C: Introduce a derived distribution column

Suppose non-NULL customer identifiers are well distributed, but anonymous transactions account for a substantial percentage of sales.

A derived distribution column can use a fallback identifier.

```sql
CASE
    WHEN customer_id IS NOT NULL
        THEN customer_id
    ELSE -sale_id
END AS distribution_id
```

Assuming customer and sale IDs are positive integers, negative sale identifiers can distribute anonymous transactions across slices.

Then configure:

```sql
DISTKEY (distribution_id)
```

However, this introduces an important complication.

A query joining only on:

```text
f.customer_id = c.customer_id
```

is no longer guaranteed to be collocated.

To retain collocation for known customers, the corresponding dimension must have a compatible distribution column, and the join must explicitly use compatible distribution keys.

This adds complexity to the data model and query logic.

#### Option D: Separate anonymous and identified transactions

Maintain two physical tables:

```text
fact_sales_identified
    DISTKEY(customer_id)

fact_sales_anonymous
    DISTSTYLE EVEN
```

Expose a unified logical view:

```sql
CREATE VIEW fact_sales AS
SELECT *
FROM fact_sales_identified

UNION ALL

SELECT *
FROM fact_sales_anonymous;
```

This can be effective when identified and anonymous transactions have substantially different access patterns.

However, it increases maintenance, pipeline complexity, and potentially query optimization complexity.

### 5.5 Does replacing NULL with -1 solve the problem?

No.

```sql
COALESCE(customer_id, -1)
```

Every NULL value becomes `-1`, which is still a single distribution key value.

Therefore, all those records continue to map to the same slice.

This problem frequently appears in dimensional modeling when missing dimensions are represented by an unknown surrogate key such as `-1` or `0`.

An unknown surrogate key may be correct from a business-modeling perspective but problematic as a physical distribution key.

## 6. What happens if most records have the same distribution key value?

This situation is called **hot-key skew** or **heavy-hitter skew**.

Consider a financial transaction fact table:

```sql
DISTKEY (account_id)
```

Suppose:

- Total records: 1 billion.
- Distinct account IDs: 10 million.
- One settlement account: 800 million records.
- All remaining accounts: 200 million records.
- Compute slices: 16.

The settlement account's 800 million records must reside on a single slice.

Increasing the number of nodes does not split that account's records across multiple slices because identical distribution key values remain together.

### 6.1 Why adding more nodes might not help

[data-warehouse-diagram:redshift-hot-key-scaling]

| Simplified 16-slice calculation | Value |
| --- | --- |
| Ideal rows per slice | 62.50 million |
| Largest slice | 812.50 million |
| Maximum / minimum row ratio | 65× |
| Theoretical scan parallel efficiency | 7.69% |

This assumes equal per-row processing cost and a uniform non-hot remainder. Actual query behavior depends on additional factors.

For an 80% hot key, even doubling the number of slices from 16 to 32 does little to reduce the overloaded slice's work.

| Metric                               | 16 slices | 32 slices |
| ------------------------------------ | --------- | --------- |
| Total records                        | 1 billion | 1 billion |
| Ideal rows per slice                 | 62.5M     | 31.25M    |
| Largest slice                        | 812.5M    | 806.25M   |
| Other slices                         | 12.5M     | 6.25M     |
| Max/min row skew                     | 65x       | 129x      |
| Theoretical scan parallel efficiency | 7.69%     | 3.88%     |

Doubling compute resources does not meaningfully reduce the largest slice's workload in this simplified example.

This is why physical data distribution should be investigated before attempting to solve skew through cluster resizing.

### 6.2 How do you identify hot keys?

```sql
SELECT
    account_id,
    COUNT(*) AS row_count
FROM fact_transactions
GROUP BY account_id
ORDER BY row_count DESC
LIMIT 20;
```

To calculate the percentage of records belonging to each heavy hitter:

```sql
WITH key_frequency AS (
    SELECT
        account_id,
        COUNT(*) AS row_count
    FROM fact_transactions
    GROUP BY account_id
)
SELECT
    account_id,
    row_count,
    100.0 * row_count
        / SUM(row_count) OVER () AS percentage
FROM key_frequency
ORDER BY row_count DESC
LIMIT 20;
```

Example:

| account_id | row_count   | percentage |
| ---------- | ----------- | ---------- |
| 999999     | 800,000,000 | 80.00%     |
| 100001     | 5,000,000   | 0.50%      |
| 100002     | 4,000,000   | 0.40%      |
| 100003     | 3,000,000   | 0.30%      |

The account column is clearly unsuitable as a simple distribution key, despite its high cardinality.

## 7. How do you mitigate hot-key skew?

### 7.1 Choose a different distribution key

The simplest solution is to select a more uniformly distributed column.

For example:

```sql
DISTKEY (transaction_id)
```

If transaction identifiers are unique or almost unique, the records can generally be distributed more uniformly.

**Trade-off:** Account-level joins might require redistribution.

### 7.2 Use EVEN distribution

If no suitable distribution key exists:

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    account_id BIGINT,
    amount DECIMAL(18,2),
    transaction_date DATE
)
DISTSTYLE EVEN
SORTKEY (transaction_date);
```

This prioritizes balanced processing over join collocation.

It is often appropriate for:

- Denormalized fact tables.
- Event and log tables.
- Scan-heavy workloads.
- Tables joined to multiple unrelated large tables.
- Tables whose candidate distribution columns are all skewed.

### 7.3 Use key salting

Key salting is an advanced technique that distributes records belonging to one hot key across multiple derived keys.

Instead of distributing solely by:

```text
account_id = 999999
```

Generate multiple physical distribution values:

```text
999999_0
999999_1
999999_2
...
999999_31
```

The salt can be derived deterministically from the transaction identifier. Profile the resulting salt frequencies as well: a deterministic formula does not guarantee balance for every identifier pattern.

For example, assuming positive transaction identifiers:

```sql
SELECT
    transaction_id,
    account_id,
    CASE
        WHEN account_id = 999999
            THEN MOD(transaction_id, 32)
        ELSE 0
    END AS salt
FROM fact_transactions;
```

Create a physical distribution column from the account and salt:

```sql
CAST(account_id AS VARCHAR(30))
    || '_'
    || CAST(salt AS VARCHAR(10))
    AS salted_account_id
```

Configure:

```sql
DISTKEY (salted_account_id)
```

#### Hot-key salting

[data-warehouse-diagram:redshift-hot-key-salting]

Salting creates more distinct distribution values. Actual hash mappings can collide, so perfect one-to-one slice placement is not guaranteed.

#### How does salting affect joins?

Suppose the original dimension contains:

```text
account_id = 999999
```

The dimension must contain corresponding salted records if you want a collocated join on the salted key.

```text
999999_0
999999_1
999999_2
...
999999_31
```

Then the join becomes:

```sql
SELECT
    f.transaction_id,
    d.account_type,
    f.amount
FROM fact_transactions f
JOIN dim_account_salted d
    ON f.salted_account_id = d.salted_account_id;
```

For aggregations, you might first aggregate by salted key and then aggregate again by the original business key.

#### Disadvantages of salting

- Additional ETL logic.
- Replication of matching dimension records.
- More complex joins.
- Additional aggregation stages.
- Potential double-counting if queries ignore the salt.
- Changes to the physical data model.
- Maintenance of the list of hot keys.

Redshift supports one distribution key column per table, so a composite account-and-salt value must be materialized as a physical column rather than specified as two separate distribution columns.

I would generally reserve salting for exceptional workloads after simpler distribution strategies have been evaluated.

### 7.4 Use a separate table or materialized view

If one business process produces most of the skew, it may justify a separate physical representation.

For example:

```text
fact_regular_transactions
    DISTKEY(account_id)

fact_settlement_transactions
    DISTSTYLE EVEN
```

Alternatively, a materialized view or aggregate table can serve recurring analytical queries without requiring every query to process the skewed raw records.

## 8. How do you balance join performance against storage skew?

The optimal distribution key minimizes overall workload execution cost, not just network redistribution.

Consider three possible strategies:

| Factor                    | `customer_id`           | `transaction_id`        | EVEN                    |
| ------------------------- | ----------------------- | ----------------------- | ----------------------- |
| Storage distribution      | Moderately skewed       | Highly uniform          | Highly uniform          |
| Customer joins            | Collocated              | Redistribution possible | Redistribution possible |
| Full table scans          | Moderate                | Excellent               | Excellent               |
| Customer aggregations     | Potentially efficient   | Redistribution possible | Redistribution possible |
| Transaction joins         | Redistribution possible | Collocated              | Redistribution possible |
| Implementation complexity | Low                     | Low                     | Low                     |

### 8.1 A small amount of skew can be acceptable

Suppose testing produces the following results:

#### Illustrative workload benchmark

| Illustrative query pattern | customer_id key | transaction_id key | EVEN |
| --- | --- | --- | --- |
| Customer join | 12 seconds | 48 seconds | 50 seconds |
| Full table scan | 18 seconds | 12 seconds | 12 seconds |
| Account join | 28 seconds | 30 seconds | 31 seconds |
| Daily aggregation | 10 seconds | 8 seconds | 8 seconds |

These are hypothetical runtimes, not measured Redshift benchmark results.

Suppose customer joins account for 60% of the workload.

Even if `customer_id` introduces moderate storage skew, the savings from eliminating expensive redistribution could outweigh the disadvantage.

AWS's Redshift engineering guidance similarly cautions against immediately rejecting an otherwise useful key because of minor skew.

### 8.2 Calculate workload-weighted performance

#### Workload-weighted distribution key comparison

The illustrated workload uses these explicit frequencies:

| Query pattern | Frequency |
| --- | --- |
| Customer joins | 60% |
| Full table scans | 15% |
| Account joins | 10% |
| Daily aggregations | 15% |

| Distribution   | Row skew | Weighted time |
| -------------- | -------- | ------------- |
| customer_id    | 1.5x     | 14.20s        |
| transaction_id | 1.05x    | 34.80s        |
| EVEN           | 1.01x    | 36.10s        |

**Best for this simulated workload: customer_id**

Illustrative runtimes and skew values, not measured Redshift benchmarks. The remaining workload follows the explicit frequencies above.

A simple workload evaluation formula is:

**Weighted latency = sum of (relative query frequency × measured execution time).**

Where:

- Weight: the relative frequency of the query pattern.
- Query time: measured execution time for that pattern.
- Include every representative query pattern in the weighted sum.

In production, I would also assign higher importance to business-critical queries with strict SLAs, even if they execute infrequently.

### 8.3 Storage skew versus execution skew

These are related but different problems.

| Characteristic                  | Storage skew                                               | Execution skew                               |
| ------------------------------- | ---------------------------------------------------------- | -------------------------------------------- |
| Meaning                         | Uneven physical data placement                             | Uneven query processing work                 |
| Measured at                     | Table and slice level                                      | Query step level                             |
| Common causes                   | NULLs, hot keys, low cardinality                           | Filters, joins, aggregations, redistribution |
| Persistent                      | Usually                                                    | Workload dependent                           |
| Possible with EVEN distribution | Row-count skew is generally low, but byte skew is possible | Yes                                          |
| Main mitigation                 | Change distribution strategy                               | Optimize query and data processing strategy  |

For example, a fact table might be evenly distributed by `transaction_id`.

However, a subsequent query joining by a highly skewed `account_id` may redistribute intermediate results by account, recreating hot-key skew during query execution.

Therefore, **balanced table storage does not guarantee balanced query execution.**

## 9. How would you select a distribution key in a production environment?

I would follow a structured, evidence-driven process.

[data-warehouse-diagram:redshift-distribution-selection]

### Step 1: Understand the workload

Collect information about:

- Most frequently executed queries.
- Most expensive queries.
- Large fact-to-fact joins.
- Large fact-to-dimension joins.
- Common filtering predicates.
- Aggregation columns.
- ETL and CDC operations.
- MERGE conditions.
- Critical reporting SLAs.
- Concurrency requirements.

Review historical query activity:

```sql
SELECT
    query_id,
    query_text,
    execution_time / 1000000.0 AS execution_seconds,
    queue_time / 1000000.0 AS queue_seconds,
    start_time
FROM sys_query_history
WHERE start_time >= DATEADD(day, -7, GETDATE())
  AND status = 'success'
ORDER BY execution_time DESC
LIMIT 100;
```

Do not select a distribution key based solely on the table schema.

### Step 2: Profile candidate columns

```sql
SELECT
    COUNT(*) AS total_rows,

    APPROXIMATE COUNT(DISTINCT customer_id)
        AS distinct_customers,

    APPROXIMATE COUNT(DISTINCT product_id)
        AS distinct_products,

    APPROXIMATE COUNT(DISTINCT store_id)
        AS distinct_stores,

    APPROXIMATE COUNT(DISTINCT sale_id)
        AS distinct_sales,

    COUNT(*) - COUNT(customer_id)
        AS customer_nulls,

    COUNT(*) - COUNT(product_id)
        AS product_nulls

FROM fact_sales;
```

For very large datasets, approximate distinct counts can make initial profiling more economical.

Validate the shortlisted candidates using exact counts and frequency analysis where necessary.

### Step 3: Evaluate filtered cardinality

```sql
SELECT
    sale_date,
    COUNT(*) AS total_rows,
    APPROXIMATE COUNT(DISTINCT customer_id)
        AS distinct_customers,
    APPROXIMATE COUNT(DISTINCT product_id)
        AS distinct_products,
    APPROXIMATE COUNT(DISTINCT store_id)
        AS distinct_stores
FROM fact_sales
WHERE sale_date >= DATEADD(day, -30, CURRENT_DATE)
GROUP BY sale_date
ORDER BY sale_date;
```

Repeat this analysis for common workload filters such as:

```sql
WHERE tenant_id = 100
```

```sql
WHERE region = 'APAC'
```

```sql
WHERE transaction_type = 'SETTLEMENT'
```

The candidate key should distribute not only the complete table but also the subsets frequently processed by the warehouse.

### Step 4: Test physical distribution using lightweight tables

Instead of immediately rewriting a multi-terabyte fact table, create a temporary table containing only the candidate distribution column.

```sql
CREATE TEMP TABLE test_customer_distribution
DISTSTYLE KEY
DISTKEY (customer_id)
AS
SELECT customer_id
FROM fact_sales;
```

Similarly:

```sql
CREATE TEMP TABLE test_product_distribution
DISTSTYLE KEY
DISTKEY (product_id)
AS
SELECT product_id
FROM fact_sales;
```

This allows you to evaluate hash distribution without copying every fact table column.

AWS recommends this type of single-column test as an efficient way to evaluate candidate distribution keys. See the [AWS distribution-key engineering playbook](https://aws.amazon.com/blogs/big-data/amazon-redshift-engineerings-advanced-table-design-playbook-distribution-styles-and-distribution-keys/).

Note that a full-column test still scans the source and consumes warehouse resources. For very large tables, you can start with a representative sample and subsequently validate against the complete distribution.

### Step 5: Examine actual table distribution

Use `SVV_TABLE_INFO`:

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
WHERE "table" LIKE '%distribution%'
   OR "table" = 'fact_sales'
ORDER BY skew_rows DESC;
```

Example output:

| Table                      | Distribution style | Skew rows |
| -------------------------- | ------------------ | --------- |
| test_store_distribution    | KEY(store_id)      | 15.20     |
| test_product_distribution  | KEY(product_id)    | 4.50      |
| test_customer_distribution | KEY(customer_id)   | 1.35      |
| test_sale_distribution     | KEY(sale_id)       | 1.02      |
| fact_sales                 | EVEN               | 1.01      |

The `skew_rows` metric measures the ratio between the largest and smallest slice row counts.

**Row skew = Maximum slice row count / Minimum slice row count.**

When slices contain no records, the mathematical ratio is undefined, so slice occupancy should also be inspected rather than relying exclusively on the ratio.

#### Practical skew guidelines

| Skew ratio | Interpretation                      |
| ---------- | ----------------------------------- |
| 1.00–1.10  | Excellent balance                   |
| 1.10–1.50  | Generally good                      |
| 1.50–2.00  | Investigate for important workloads |
| 2.00–4.00  | Significant imbalance may exist     |
| Above 4.00 | Strong candidate for investigation  |

These ranges are practical engineering heuristics, not mandatory Redshift thresholds or performance guarantees.

Also evaluate:

- Number of populated slices.
- Maximum rows relative to average rows.
- Physical bytes per slice.
- Query execution skew.

### Step 6: Create representative physical designs

```sql
CREATE TABLE test_fact_customer
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (sale_date)
AS
SELECT *
FROM fact_sales;
```

```sql
CREATE TABLE test_fact_sale
DISTSTYLE KEY
DISTKEY (sale_id)
SORTKEY (sale_date)
AS
SELECT *
FROM fact_sales;
```

```sql
CREATE TABLE test_fact_even
DISTSTYLE EVEN
SORTKEY (sale_date)
AS
SELECT *
FROM fact_sales;
```

For a controlled benchmark, keep compression encodings, statistics, sort order, data volume, and other physical design characteristics comparable.

CTAS is convenient for experimentation, but a rigorous comparison may require explicitly recreating the schemas to control these variables.

### Step 7: Analyze EXPLAIN plans

```sql
EXPLAIN
SELECT
    c.city,
    SUM(f.amount)
FROM test_fact_customer f
JOIN dim_customer c
    ON f.customer_id = c.customer_id
GROUP BY c.city;
```

Look for the following distribution operators:

| Operator            | Meaning                                          |
| ------------------- | ------------------------------------------------ |
| `DS_DIST_NONE`      | Neither join input requires redistribution       |
| `DS_DIST_ALL_NONE`  | Replicated inner table eliminates redistribution |
| `DS_BCAST_INNER`    | Inner table is broadcast to compute nodes        |
| `DS_DIST_INNER`     | Inner join input is redistributed                |
| `DS_DIST_OUTER`     | Outer join input is redistributed                |
| `DS_DIST_BOTH`      | Both join inputs are redistributed               |
| `DS_DIST_ALL_INNER` | Inner input is redistributed to a single slice   |

`DS_DIST_NONE` is generally desirable for large joins, while `DS_DIST_BOTH` can be expensive. However, redistribution of small datasets is often acceptable.

### Step 8: Measure actual execution skew

An execution plan alone cannot tell you the actual runtime behavior.

Use `SYS_QUERY_DETAIL`:

```sql
SELECT
    query_id,
    child_query_sequence,
    stream_id,
    segment_id,
    step_id,
    step_name,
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
  AND metrics_level = 'Step'
ORDER BY child_query_sequence,
         stream_id,
         segment_id,
         step_id;
```

Important metrics include:

| Metric                      | Purpose                                  |
| --------------------------- | ---------------------------------------- |
| `data_skewness`             | Detects uneven output-row distribution   |
| `time_skewness`             | Detects uneven processing time           |
| `input_bytes`               | Measures data entering a processing step |
| `output_bytes`              | Measures data produced by a step         |
| `spilled_block_local_disk`  | Detects local disk spilling              |
| `spilled_block_remote_disk` | Detects remote spilling                  |
| `duration`                  | Measures processing duration             |

The skewness metrics are expressed on a 0–100 scale, with higher values indicating more imbalance.

### Step 9: Benchmark the complete workload

Disable result caching for controlled query tests:

```sql
SET enable_result_cache_for_session TO OFF;
```

Compare:

- Average execution time.
- P95 and P99 query latency.
- Network redistribution volume.
- Storage and execution skew.
- CPU utilization.
- Disk spilling.
- Concurrent query throughput.
- COPY and MERGE performance.
- Queue waiting time.
- Infrastructure cost.

Test both warm-cache and colder-cache conditions where practical, because disabling the result cache does not disable every storage or compilation cache.

## 10. Real-world example: Financial data warehouse

Suppose you are designing an enterprise financial warehouse containing loan and payment information.

### Dataset

| Table               | Records     | Size   |
| ------------------- | ----------- | ------ |
| `fact_payments`     | 5 billion   | 2 TB   |
| `fact_transactions` | 10 billion  | 5 TB   |
| `dim_contract`      | 100 million | 80 GB  |
| `dim_customer`      | 20 million  | 20 GB  |
| `dim_tenant`        | 500         | 100 KB |
| `dim_currency`      | 200         | 50 KB  |
| `dim_date`          | 20,000      | 2 MB   |

Potential distribution keys for `fact_payments`:

| Column          | Cardinality | NULL percentage | Largest key share | Assessment                    |
| --------------- | ----------- | --------------- | ----------------- | ----------------------------- |
| `payment_id`    | 5B          | 0%              | Negligible        | Excellent balance             |
| `contract_id`   | 100M        | 0%              | 0.01%             | Excellent join candidate      |
| `customer_id`   | 20M         | 1%              | 0.50%             | Good candidate, needs testing |
| `tenant_id`     | 500         | 0%              | 65%               | Severe skew                   |
| `currency_code` | 200         | 0%              | 85%               | Severe skew                   |
| `payment_date`  | 3,650       | 0%              | 0.20%             | Filtered execution skew risk  |

Suppose most critical workloads join payments and transactions using `contract_id`.

I would initially select `contract_id` as the common distribution key.

#### Proposed financial warehouse distribution design

[data-warehouse-diagram:redshift-contract-distribution]

#### Fact table DDL

```sql
CREATE TABLE fact_payments (
    payment_id       BIGINT NOT NULL,
    contract_id      BIGINT NOT NULL,
    customer_id      BIGINT,
    tenant_id        INTEGER,
    payment_date     DATE,
    payment_amount   DECIMAL(18,2),
    currency_code    VARCHAR(3),
    updated_at       TIMESTAMP
)
DISTSTYLE KEY
DISTKEY (contract_id)
COMPOUND SORTKEY (payment_date, contract_id);
```

#### Contract dimension

```sql
CREATE TABLE dim_contract (
    contract_id      BIGINT NOT NULL,
    customer_id      BIGINT,
    contract_status  VARCHAR(50),
    contract_type    VARCHAR(50),
    start_date       DATE,
    end_date         DATE
)
DISTSTYLE KEY
DISTKEY (contract_id);
```

#### Tenant dimension

```sql
CREATE TABLE dim_tenant (
    tenant_id   INTEGER NOT NULL,
    tenant_name VARCHAR(200)
)
DISTSTYLE ALL;
```

#### Why this design?

The design provides:

- Balanced fact distribution across contract identifiers, assuming profiling confirms their frequency distribution.
- Collocated contract-to-payment joins.
- Collocated contract-to-transaction joins.
- Potentially collocated joins between the two large fact tables.
- Efficient date filtering through the sort key.
- Replication of small dimensions.
- Protection against tenant-related distribution skew.

One important modeling consideration is that collocation does not prevent many-to-many join fan-out. Payments and transactions may have different grains, so they might need to be aggregated before being joined by contract.

## 11. How does the distribution key affect incremental ETL and CDC?

Distribution keys should also be evaluated against ingestion and update patterns.

Consider a CDC-based payment pipeline using `MERGE`.

```sql
MERGE INTO fact_payments
USING staging_payments AS source
ON fact_payments.payment_id = source.payment_id

WHEN MATCHED THEN
    UPDATE SET
        payment_amount = source.payment_amount,
        updated_at = source.updated_at

WHEN NOT MATCHED THEN
    INSERT (
        payment_id,
        contract_id,
        customer_id,
        tenant_id,
        payment_date,
        payment_amount,
        currency_code,
        updated_at
    )
    VALUES (
        source.payment_id,
        source.contract_id,
        source.customer_id,
        source.tenant_id,
        source.payment_date,
        source.payment_amount,
        source.currency_code,
        source.updated_at
    );
```

Suppose the fact table is distributed by `contract_id`, but the MERGE matches records using `payment_id`.

The operation may require redistribution.

Where the contract identifier is immutable for a payment, the staging table can use the same distribution key.

```sql
CREATE TEMP TABLE staging_payments
(
    payment_id BIGINT,
    contract_id BIGINT,
    customer_id BIGINT,
    tenant_id INTEGER,
    payment_date DATE,
    payment_amount DECIMAL(18,2),
    currency_code VARCHAR(3),
    updated_at TIMESTAMP
)
DISTSTYLE KEY
DISTKEY (contract_id);
```

The MERGE condition can then include:

```sql
ON fact_payments.payment_id = source.payment_id
AND fact_payments.contract_id = source.contract_id
```

This creates an opportunity for collocation. As with the other CDC examples, validate staging uniqueness, coordinate writers, and filter stale source versions before publication.

**Important:** Only add the distribution column to the MERGE condition when doing so preserves the correct matching semantics. If the contract identifier can change, the additional condition could cause an existing payment to be incorrectly treated as a new record.

Also, changing a record's distribution key value can require moving its physical placement.

Consequently, an immutable distribution key is preferable for frequently updated fact tables.

## 12. How do you change an existing distribution key?

Amazon Redshift supports altering the distribution key of an existing table.

```sql
ALTER TABLE fact_sales
ALTER DISTKEY customer_id;
```

Or explicitly change the distribution style:

```sql
ALTER TABLE fact_sales
ALTER DISTSTYLE KEY DISTKEY customer_id;
```

To change to EVEN distribution:

```sql
ALTER TABLE fact_sales
ALTER DISTSTYLE EVEN;
```

To enable automatic distribution:

```sql
ALTER TABLE fact_sales
ALTER DISTSTYLE AUTO;
```

These operations are supported by Redshift's `ALTER TABLE` functionality.

### Production considerations

Changing the distribution key of a multi-terabyte table can involve substantial physical data redistribution and locking implications.

Before performing the operation:

1. Benchmark the new distribution key.
2. Evaluate available storage and compute headroom.
3. Identify long-running transactions and dependent workloads.
4. Check for conflicting maintenance operations.
5. Schedule the change during a suitable maintenance window.
6. Establish a rollback strategy.
7. Validate query performance after redistribution.

For business-critical tables, an alternative is to create a shadow table with the new distribution design, load the historical data, synchronize incremental changes, validate the results, and perform a controlled cutover.

Be careful during a table replacement to preserve permissions, ownership, security policies, constraints, views, materialized view dependencies, and ongoing CDC consistency.

A table rename alone is not a complete production migration strategy.

## 13. When should you use automatic distribution optimization?

Amazon Redshift supports:

```sql
DISTSTYLE AUTO
```

Automatic table optimization allows Redshift to determine suitable distribution characteristics based on table properties and observed workloads.

Depending on the table and workload, the effective distribution style can be:

```text
AUTO(ALL)
AUTO(EVEN)
AUTO(KEY)
```

AWS recommends AUTO distribution as a general starting point.

You can inspect the current recommendations:

```sql
SELECT *
FROM svv_alter_table_recommendations;
```

And automatic optimization activity:

```sql
SELECT *
FROM svl_auto_worker_action;
```

| Manual distribution                          | Automatic distribution                       |
| -------------------------------------------- | -------------------------------------------- |
| Greater control                              | Less manual administration                   |
| Requires profiling                           | Uses observed workloads                      |
| Predictable physical design                  | Physical design may evolve                   |
| Suitable for carefully benchmarked workloads | Suitable for evolving or uncertain workloads |
| Requires ongoing review                      | Reduces tuning effort                        |

For new workloads with limited query history, I would generally start with AUTO.

For a multi-terabyte production fact table with well-understood join patterns, stringent SLAs, and validated benchmarks, explicitly selecting a distribution key can be justified.

## 14. Common distribution key mistakes

| Mistake                                               | Consequence                                              |
| ----------------------------------------------------- | -------------------------------------------------------- |
| Selecting the primary key automatically               | Good distribution but potentially expensive joins        |
| Selecting the most frequent join column automatically | Possible severe storage skew                             |
| Choosing a boolean column                             | At most two slices hold records                          |
| Choosing a low-cardinality status column              | Underutilization of compute slices                       |
| Choosing a date column without analyzing filters      | Poor parallelism for daily queries                       |
| Ignoring NULL values                                  | NULL-related skew                                        |
| Replacing NULL with a constant                        | Preserves the skew problem                               |
| Checking only distinct counts                         | Misses heavy hitters                                     |
| Ignoring CDC and MERGE workloads                      | Expensive incremental processing                         |
| Increasing cluster size to fix hot-key skew           | Additional cost without resolving the underlying problem |
| Using ALL distribution for a massive fact table       | Excessive replication and maintenance                    |
| Optimizing for one query                              | Potential degradation of the overall workload            |
| Ignoring changes in business data distribution        | Performance degradation as data grows                    |

## 15. Distribution key selection decision matrix

| Scenario                                           | Preferred starting strategy                           |
| -------------------------------------------------- | ----------------------------------------------------- |
| Large fact joined to one dominant large dimension  | KEY on a balanced common join column                  |
| Multiple large facts joined on a common identifier | Common KEY distribution                               |
| Fact joined mainly to small dimensions             | EVEN or AUTO, with ALL for suitable dimensions        |
| Highly denormalized event table                    | EVEN or AUTO                                          |
| Multi-tenant table with one dominant tenant        | Balanced account, contract, or transaction key        |
| Candidate key has many NULL values                 | Alternative KEY or EVEN                               |
| Time-series data queried by narrow date ranges     | Time-based SORTKEY and balanced distribution          |
| Highly skewed join key that cannot be replaced     | Evaluate salting or separate physical representations |
| Unknown or evolving workload                       | AUTO                                                  |
| Stable, thoroughly benchmarked enterprise workload | Explicit KEY where justified                          |

## 16. Senior data engineer interview answer

When selecting a distribution key for a large Redshift fact table, my primary objective is to balance uniform data placement with minimizing expensive network redistribution.

I first analyze the production workload to identify the largest and most expensive joins, including incremental ETL and MERGE operations. Then I profile candidate columns for cardinality, NULL percentages, heavy hitters, frequency distribution, and cardinality after commonly applied filters.

A frequently used join column is a good candidate only if it distributes records reasonably uniformly. For example, distributing a multi-tenant financial fact table by tenant ID could be disastrous if one tenant contributes 80% of the transactions. In that case, I would consider account ID, contract ID, transaction ID, or EVEN distribution.

I also avoid NULL-heavy columns because NULL-key records are assigned to the same slice. High cardinality alone is insufficient because one frequently occurring value can dominate the distribution.

After shortlisting candidates, I create representative test tables, inspect `SVV_TABLE_INFO` for physical skew, examine EXPLAIN plans for redistribution operators such as `DS_DIST_NONE` and `DS_DIST_BOTH`, and use `SYS_QUERY_DETAIL` to measure actual execution skew, processing time, and disk spilling.

I benchmark representative queries under realistic concurrency and select the distribution strategy that provides the best overall workload performance rather than the lowest storage skew alone.

For smaller dimensions, I consider ALL distribution. For uncertain or evolving workloads, I consider AUTO distribution. For exceptional hot-key workloads, I evaluate salting or alternative physical models.

Finally, I continuously monitor data distribution because a distribution key that performs well today may become unsuitable as business volumes and access patterns change.

**The best distribution key is not necessarily the column with the highest cardinality or the most frequent joins. It is the column that delivers the best balance of parallelism, data locality, scalability, and overall workload performance.**
