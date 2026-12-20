# How do distributed data warehouses perform aggregations?

Distributed data warehouses perform aggregations by dividing large datasets across multiple workers, executing computations in parallel, and combining intermediate results to produce the final output.

Instead of transferring billions of records to a single server for aggregation, distributed engines attempt to perform as much computation as possible locally, thereby reducing network communication, memory consumption, and execution time.

This principle is fundamental to systems such as Amazon Redshift, Snowflake, BigQuery, Apache Spark, and Trino.

## 1. How distributed aggregation works internally

Consider an e-commerce company with a sales table containing 1 billion records. The revenue examples assume a common reporting currency; preserve currency in the grouping grain or use approved conversions for multiple currencies. Also, `COUNT(*) AS total_orders` assumes one source row per order.

```sql
SELECT
    region,
    SUM(sales_amount) AS total_sales,
    COUNT(*) AS total_orders
FROM fact_sales
GROUP BY region;
```

Assume that the warehouse has four workers, each processing approximately 250 million records.

The warehouse does not necessarily transfer all 1 billion records to a central node. Instead, it performs local aggregations before combining the results.

[data-warehouse-diagram:aggregation-four-worker-reduction]

The major execution steps are:

1. **Parallel scanning:** Each worker reads its assigned data partitions or storage blocks.
2. **Filtering and projection:** Unnecessary rows and columns are eliminated.
3. **Partial aggregation:** Each worker calculates intermediate aggregation results.
4. **Data redistribution:** Intermediate results are shuffled using the grouping keys.
5. **Final aggregation:** Workers combine intermediate results belonging to the same group.
6. **Result collection:** The final result is returned to the client through the query coordinator.

The objective is to reduce the amount of data transferred across the network as early as possible.

## 2. What are partial and final aggregations?

### 2.1 Partial aggregation

Partial aggregation is the process of calculating intermediate results independently on each worker using its locally available data.

Consider the following query:

```sql
SELECT region, SUM(revenue)
FROM sales
GROUP BY region;
```

Suppose the data is distributed across three workers.

**Worker 1**

| Region | Revenue |
| ------ | ------- |
| North  | 100     |
| North  | 200     |
| South  | 300     |

**Worker 2**

| Region | Revenue |
| ------ | ------- |
| North  | 400     |
| South  | 500     |
| West   | 600     |

**Worker 3**

| Region | Revenue |
| ------ | ------- |
| North  | 700     |
| South  | 800     |
| West   | 900     |

Each worker independently performs aggregation.

| Worker   | North | South | West |
| -------- | ----- | ----- | ---- |
| Worker 1 | 300   | 300   | —    |
| Worker 2 | 400   | 500   | 600  |
| Worker 3 | 700   | 800   | 900  |

These are partial results because no worker has processed the entire dataset.

### 2.2 Shuffle phase

The execution engine redistributes partial results based on a hash of the grouping key.

```text
target_partition = hash(region) % number_of_partitions
```

All partial results for a particular region are routed to the same final aggregation partition.

[data-warehouse-diagram:aggregation-keyed-shuffle]

### 2.3 Final aggregation

The final aggregation stage combines all partial results for each group.

| Region | Total revenue |
| ------ | ------------- |
| North  | 1,400         |
| South  | 1,600         |
| West   | 1,500         |

For a grouped aggregation, the final stage can itself run across multiple workers. It does not necessarily require a single central worker.

For a global aggregation without a `GROUP BY`, the engine may eventually combine all intermediate states into one result.

```sql
SELECT SUM(revenue)
FROM sales;
```

### 2.4 Why partial aggregation is important

Consider the earlier example of 1 billion records across four workers, with only four distinct regions present on every worker.

| Four workers, four regions on each worker | Intermediate rows |
| --- | --- |
| Without local aggregation | 1,000,000,000 |
| With complete local aggregation | 16 |
| Potential row-count reduction | 62,500,000× |

This assumes one complete partial state per region per worker. Actual bytes depend on state size, encoding, spilling and the selected physical plan.

Partial aggregation reduces:

- Network shuffle volume.
- Serialization and deserialization overhead.
- Intermediate storage requirements.
- Memory consumption in downstream stages.
- Overall query latency and compute cost.

However, its effectiveness depends significantly on the number of unique grouping keys.

## 3. How are different aggregation functions distributed?

Not every aggregation function can be distributed in the same way. The execution engine must determine what intermediate state is sufficient to calculate the final result.

| Function                  | Partial aggregation state                  | Final aggregation           |
| ------------------------- | ------------------------------------------ | --------------------------- |
| `SUM()`                   | Local sum                                  | Sum of local sums           |
| `COUNT()`                 | Local count                                | Sum of local counts         |
| `MIN()`                   | Local minimum                              | Minimum of local minimums   |
| `MAX()`                   | Local maximum                              | Maximum of local maximums   |
| `AVG()`                   | Local sum and count                        | Total sum / total count     |
| `STDDEV()`                | Count, mean and variance-related state     | Merge statistical states    |
| `COUNT(DISTINCT)`         | Unique values or equivalent exact state    | Global deduplication        |
| `APPROX_COUNT_DISTINCT()` | Cardinality sketch                         | Merge sketches and estimate |
| Exact `MEDIAN()`          | Values or equivalent order-statistic state | Determine global median     |

### 3.1 How AVG is calculated across workers

An important interview question is whether the warehouse can calculate the average of local averages.

The answer is generally **no**.

Consider two workers:

| Worker   | Number of records | Sum     | Average |
| -------- | ----------------- | ------- | ------- |
| Worker 1 | 100               | 10,000  | 100     |
| Worker 2 | 900               | 180,000 | 200     |

Incorrect calculation:

**Incorrect average of worker averages = (100 + 200) / 2 = 150.**

Correct calculation:

**Correct AVG = Sum of local sums / Sum of local non-null counts.**

**Correct AVG = (10,000 + 180,000) / (100 + 900) = 190.**

Therefore, each worker maintains two intermediate values:

```text
AggregationState {
    sum
    count
}
```

The final aggregation merges these states and calculates the average.

For SQL `AVG(column)`, the count must include only non-NULL values.

### 3.2 Classification of aggregation functions

Aggregation functions are commonly classified into three categories.

| Category     | Description                                                                                     | Examples                           |
| ------------ | ----------------------------------------------------------------------------------------------- | ---------------------------------- |
| Distributive | Partial results can be combined directly                                                        | SUM, COUNT, MIN, MAX               |
| Algebraic    | A fixed-size intermediate state can produce the final result                                    | AVG, variance, standard deviation  |
| Holistic     | Exact computation generally requires an intermediate state that grows with input or cardinality | Exact median, exact distinct count |

Distributive and algebraic functions are particularly suitable for distributed processing because their intermediate states are typically compact.

Approximation algorithms make some expensive holistic aggregations computationally practical by replacing large exact states with compact statistical summaries.

## 4. How do warehouses implement aggregation operators internally?

Distributed query engines primarily use hash-based aggregation and sort-based aggregation.

### 4.1 Hash aggregation

Hash aggregation uses an in-memory hash table to maintain an aggregation state for every distinct grouping key.

Consider:

```sql
SELECT
    customer_id,
    SUM(amount),
    COUNT(*)
FROM transactions
GROUP BY customer_id;
```

The worker maintains a structure similar to:

```text
HashMap<CustomerID, AggregationState>
```

For example:

| Customer ID | Sum    | Count |
| ----------- | ------ | ----- |
| C101        | 5,000  | 4     |
| C102        | 12,000 | 8     |
| C103        | 7,500  | 3     |

When a new record arrives:

```text
customer_id = C101
amount = 2000
```

The worker:

1. Calculates the hash of `C101`.
2. Finds the corresponding aggregation state.
3. Updates the sum from 5,000 to 7,000.
4. Updates the count from 4 to 5.

Simplified implementation:

```python
aggregation = {}

for row in records:
    key = row.customer_id
    state = aggregation.setdefault(key, {"sum": None, "count": 0})
    state["count"] += 1

    if row.amount is not None:
        state["sum"] = (
            row.amount
            if state["sum"] is None
            else state["sum"] + row.amount
        )
```

The Python example models `SUM(amount)` and `COUNT(*)`: null amounts do not contribute to the sum, an all-null group retains a null sum, and every row contributes to the count. For `AVG(amount)`, keep a separate non-null count.

Real execution engines use optimized hash tables, vectorized processing, compact memory representations and specialized aggregation kernels.

**Complexity:**

- Expected processing time: O(N)
- Memory complexity: O(K)

Where N is the number of input records and K is the number of distinct grouping keys.

Advantages include no initial sorting requirement and efficient processing of unsorted data.

The main disadvantage is that large numbers of distinct keys can cause excessive memory consumption and disk spilling.

### 4.2 Sort-based aggregation

Sort-based aggregation first ensures that records are ordered by their grouping keys.

[data-warehouse-diagram:aggregation-sort-streaming-groups]

The engine processes all consecutive records belonging to one group and emits the result when the grouping key changes.

For simple aggregations, the aggregation operator itself may only need to maintain the current group's state.

**Complexity:**

- Sorting unsorted input: typically O(N log N).
- Aggregating already sorted input: O(N).
- Additional memory depends on the sorting implementation and aggregation state.

Sort-based aggregation is attractive when input is already ordered appropriately, the number of distinct groups is very large, or an external sort is more manageable than a large in-memory hash table.

### 4.3 Hash aggregation vs sort aggregation

| Property                       | Hash aggregation                | Sort aggregation             |
| ------------------------------ | ------------------------------- | ---------------------------- |
| Requires ordered input         | No                              | Yes                          |
| Expected processing complexity | O(N)                            | O(N log N) including sorting |
| Memory requirement             | Depends on distinct groups      | Depends largely on sorting   |
| High-cardinality workload      | Can be expensive                | Can be advantageous          |
| Already sorted input           | Does not fully exploit ordering | Very efficient               |
| Disk spilling                  | Partition and spill hash state  | External merge sort          |
| Naturally ordered output       | No                              | Yes, internally              |

SQL still requires an explicit `ORDER BY` if the application depends on output ordering.

The optimizer selects an aggregation strategy based on cardinality estimates, available memory, physical ordering, distribution, and the capabilities of the execution engine.

Amazon Redshift, for example, exposes operators including `HashAggregate` and `GroupAggregate` in its execution plans; see the [EXPLAIN operator reference](https://docs.aws.amazon.com/prescriptive-guidance/latest/query-lifecycle-redshift/explain-operators.html).

## 5. Why do high-cardinality aggregations require more resources?

### 5.1 What is cardinality?

In the context of aggregation, cardinality refers to the number of distinct values or distinct combinations of grouping keys.

Consider a table with 1 billion transaction records.

| Column           | Distinct values | Cardinality    |
| ---------------- | --------------- | -------------- |
| Gender           | 3               | Low            |
| Country          | 200             | Low            |
| Product category | 5,000           | Medium         |
| Customer ID      | 100 million     | High           |
| Transaction ID   | 1 billion       | Extremely high |

Compare the following queries.

Low-cardinality aggregation:

```sql
SELECT country, SUM(amount)
FROM transactions
GROUP BY country;
```

High-cardinality aggregation:

```sql
SELECT customer_id, SUM(amount)
FROM transactions
GROUP BY customer_id;
```

Extremely high-cardinality aggregation:

```sql
SELECT transaction_id, SUM(amount)
FROM transactions
GROUP BY transaction_id;
```

If transaction IDs are unique, the last query achieves practically no row-count reduction.

### 5.2 Impact on memory consumption

For hash aggregation, the warehouse maintains a separate state for every distinct grouping key.

A simplified memory estimation formula is:

**Estimated memory ≈ K × S.**

Where:

- K = number of distinct groups maintained by an operator.
- S = memory required per group, including the key, aggregation state and hash-table overhead.

Assume each group requires approximately 64 bytes.

| Illustrative final-stage memory model | Value |
| --- | --- |
| Distinct groups | 100,000,000 |
| Estimated bytes per group | 64 |
| Combined final aggregation state | 6.4 GB |
| Assumed evenly loaded final-stage workers | 20 |
| Average state per worker | 320 MB |

These decimal-unit estimates are not query-wide peak memory. Actual memory depends on keys, hash-table capacity, concurrent tasks, partial states, skew and engine overhead.

For 100 million distinct groups, the estimated final aggregation state alone is 6.4 GB.

Partial aggregation stages can require even more combined memory if the same grouping keys appear independently on multiple workers.

### 5.3 Impact on network shuffle

Suppose a table has 1 billion records distributed across 100 workers.

Consider the following illustrative scenarios:

| Scenario                       | Input rows | Partial output rows | Reduction  |
| ------------------------------ | ---------- | ------------------- | ---------- |
| 10 countries per worker        | 1 billion  | 1,000               | 1,000,000× |
| 10,000 products per worker     | 1 billion  | 1 million           | 1,000×     |
| 5 million customers per worker | 1 billion  | 500 million         | 2×         |
| Unique transaction IDs         | 1 billion  | 1 billion           | 1×         |

| Same illustrative scenarios | Input rows remaining |
| --- | --- |
| Country | 0.0001% |
| Product | 0.1% |
| Customer | 50% |
| Unique transaction ID | 100% |

As cardinality increases, partial aggregation becomes less effective at reducing network traffic.

Some execution engines adaptively reduce or disable partial aggregation when its computational overhead exceeds its data reduction benefits.

### 5.4 Disk spilling

If an aggregation hash table exceeds the available memory budget, the engine may spill intermediate state to local or remote storage.

[data-warehouse-diagram:aggregation-spill-recovery]

Spilling prevents certain out-of-memory failures but introduces additional:

- Disk reads and writes.
- Serialization overhead.
- CPU consumption.
- Query latency.
- Storage and compute contention.

Severe spilling can cause a query that normally completes in seconds to run for minutes or longer.

### 5.5 Multiple grouping columns

Even individually low-cardinality columns can produce a high-cardinality combination.

```sql
SELECT
    transaction_date,
    country,
    product_id,
    customer_id,
    SUM(amount)
FROM transactions
GROUP BY
    transaction_date,
    country,
    product_id,
    customer_id;
```

The cardinality of the aggregation is determined by the number of distinct combinations of all four columns, not by the cardinality of any individual column.

Adding unnecessary grouping columns is a common cause of expensive warehouse queries.

### 5.6 Cardinality versus skew

High cardinality and data skew are different problems.

| High cardinality                       | Data skew                                         |
| -------------------------------------- | ------------------------------------------------- |
| Many distinct grouping keys            | Uneven distribution of records or work            |
| Large number of aggregation states     | Some workers receive disproportionately more work |
| Memory and shuffle pressure            | Straggling workers and uneven execution           |
| Can occur with perfectly balanced data | Can occur with very few distinct keys             |

A workload can suffer from both simultaneously.

For example, 100 million customers may generate transactions, but one corporate customer may account for 30% of all transactions.

## 6. How is COUNT DISTINCT executed across workers?

`COUNT(DISTINCT)` is significantly more expensive than ordinary `COUNT()` because duplicate values can appear across multiple workers.

Consider:

```sql
SELECT COUNT(DISTINCT customer_id)
FROM transactions;
```

Suppose the data is distributed as follows.

| Worker 1 | Worker 2 | Worker 3 |
| -------- | -------- | -------- |
| A        | A        | B        |
| B        | D        | D        |
| C        | E        | F        |

Each worker independently calculates:

```text
Worker 1: 3 unique customers
Worker 2: 3 unique customers
Worker 3: 3 unique customers
```

Can we sum these counts?

```text
3 + 3 + 3 = 9
```

No. Customers A, B and D appear on multiple workers.

The correct globally distinct set is:

```text
{A, B, C, D, E, F}
```

The correct count is 6.

[data-warehouse-diagram:aggregation-global-distinct]

### 6.1 Stage 1: Local deduplication

Each worker first eliminates duplicates within its local input.

```text
Worker 1 → A, B, C
Worker 2 → A, D, E
Worker 3 → B, D, F
```

This reduces the number of records transferred if there are significant local duplicates.

### 6.2 Stage 2: Shuffle by distinct key

The engine redistributes values based on a hash of `customer_id`.

```text
partition = hash(customer_id) % partitions
```

The same customer ID must be routed to the same target partition.

Exact distinct counting requires global uniqueness to be established before local counts can be added.

### 6.3 Stage 3: Global deduplication

Each target worker removes duplicates after the shuffle.

The resulting sets are mutually exclusive across target partitions because each value is assigned to exactly one partition.

### 6.4 Stage 4: Final counting

Each worker calculates the number of unique values in its assigned partition.

The final stage sums those counts.

A conceptual execution plan is:

```text
Final Aggregate: SUM(partial_count)
  |
Gather Exchange
  |
Partial Aggregate: COUNT(*)
  |
Global Deduplication: customer_id
  |
Hash Exchange: customer_id
  |
Local Deduplication: customer_id
  |
Filter: customer_id IS NOT NULL
  |
Parallel Table Scan
```

The exact physical execution strategy varies between warehouses.

If the input is already distributed by the distinct key, the warehouse may be able to avoid the redistribution step.

### 6.5 COUNT DISTINCT with GROUP BY

Now consider:

```sql
SELECT
    country,
    COUNT(DISTINCT customer_id)
FROM transactions
GROUP BY country;
```

A common execution strategy first deduplicates the combination of:

```text
(country, customer_id)
```

For example:

| Country | Customer |
| ------- | -------- |
| India   | C101     |
| India   | C101     |
| India   | C102     |
| USA     | C101     |
| USA     | C103     |

After deduplication:

| Country | Customer |
| ------- | -------- |
| India   | C101     |
| India   | C102     |
| USA     | C101     |
| USA     | C103     |

Final result:

| Country | Distinct customers |
| ------- | ------------------ |
| India   | 2                  |
| USA     | 2                  |

The same customer can legitimately contribute to more than one country's distinct count.

A possible execution strategy is:

```text
Scan
  ↓
Local deduplication by (country, customer_id)
  ↓
Shuffle by (country, customer_id)
  ↓
Global deduplication
  ↓
Partial count by country
  ↓
Shuffle by country
  ↓
Final sum by country
```

This can require multiple redistribution stages, depending on the physical plan.

### 6.6 Multiple COUNT DISTINCT expressions

Consider:

```sql
SELECT
    country,
    COUNT(DISTINCT customer_id),
    COUNT(DISTINCT product_id),
    COUNT(DISTINCT session_id)
FROM transactions
GROUP BY country;
```

The warehouse must maintain different distinct states because the uniqueness rules differ for each expression.

Depending on the optimizer, it may use separate aggregation branches, expanded intermediate rows, distinct markers, or multiple hash structures.

Such queries can consume considerably more memory and shuffle bandwidth than a simple `SUM()` or `COUNT()` query.

## 7. What are approximate aggregation algorithms?

Approximate aggregation algorithms are probabilistic or statistical algorithms that estimate aggregation results without maintaining all the information required to calculate exact results.

They are particularly useful when processing billions or trillions of records, where exact calculations can consume substantial memory, network bandwidth and compute resources.

Instead of maintaining every distinct value, these algorithms maintain a compact representation of the dataset known as a **data sketch**.

```text
Exact aggregation:

Raw data → Large intermediate state → Exact result

Approximate aggregation:

Raw data → Compact statistical sketch → Estimated result
```

For example:

```sql
SELECT COUNT(DISTINCT user_id)
FROM website_events;
```

Might return:

```text
10,000,000
```

Whereas:

```sql
SELECT APPROX_COUNT_DISTINCT(user_id)
FROM website_events;
```

Might return:

```text
10,083,000
```

The relative error is:

**Relative error = abs(10,083,000 − 10,000,000) / 10,000,000 × 100 = 0.83%.**

For many analytical workloads, this level of uncertainty is acceptable in exchange for lower execution costs.

### 7.1 Common approximate aggregation algorithms

| Algorithm          | Purpose                               | Example use case           |
| ------------------ | ------------------------------------- | -------------------------- |
| HyperLogLog        | Distinct cardinality estimation       | Monthly active users       |
| HyperLogLog++      | Improved cardinality estimation       | Unique website visitors    |
| Count-Min Sketch   | Frequency estimation                  | Number of requests per API |
| Space-Saving       | Frequent item detection               | Most popular products      |
| KLL Sketch         | Quantile estimation                   | Median transaction value   |
| T-Digest           | Quantile estimation, especially tails | P99 API latency            |
| Reservoir Sampling | Representative sampling               | Exploratory analytics      |
| Theta Sketch       | Cardinality and set operations        | Customer audience overlap  |

### 7.2 Approximate percentile calculations

Calculating an exact median or percentile can require sorting large datasets or maintaining substantial intermediate state.

Consider:

```sql
SELECT
    PERCENTILE_CONT(0.99)
    WITHIN GROUP (ORDER BY response_time)
FROM api_logs;
```

For billions of API requests, this operation can be expensive.

Approximate quantile algorithms summarize the distribution without requiring all individual values to remain in memory.

BigQuery example:

```sql
SELECT
    APPROX_QUANTILES(response_time, 100)[OFFSET(99)]
        AS approximate_p99
FROM api_logs;
```

BigQuery also supports approximate quantile sketches based on the KLL algorithm; see the [KLL quantile functions](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/kll_functions).

An important consideration is that quantile accuracy is frequently defined in terms of **rank error**, rather than the percentage error in the returned numeric value. This distinction matters considerably for long-tailed latency distributions.

### 7.3 Approximate frequent item detection

Suppose an e-commerce platform wants to identify its ten most frequently viewed products from 20 billion events.

An exact approach would be:

```sql
SELECT
    product_id,
    COUNT(*) AS views
FROM product_events
GROUP BY product_id
ORDER BY views DESC
LIMIT 10;
```

This may require aggregating millions of distinct product IDs before selecting the top ten.

In BigQuery:

```sql
SELECT
    APPROX_TOP_COUNT(product_id, 10)
FROM product_events;
```

An approximate heavy-hitter algorithm attempts to identify the most frequent elements while maintaining substantially less state. Results near the ranking cutoff may be uncertain.

## 8. What is HyperLogLog?

**HyperLogLog (HLL) is a probabilistic algorithm used to estimate the number of distinct elements in a dataset using a compact, mergeable data structure.**

It was introduced in the [2007 HyperLogLog paper](https://algo.inria.fr/flajolet/Publications/FlFuGaMe07.pdf) and is widely used in distributed databases, data warehouses, streaming systems and large-scale analytics platforms.

Consider a website generating:

```text
Total events:          10 billion
Distinct user IDs:      1 billion
```

An exact distinct-count implementation might need to maintain or redistribute hundreds of millions of individual IDs.

HyperLogLog instead maintains an array of small registers that summarizes statistical properties of hashed values.

Its memory usage is primarily determined by the configured precision rather than the number of distinct elements.

### 8.1 Intuition behind HyperLogLog

Suppose you repeatedly toss a fair coin.

| Consecutive heads | Probability    |
| ----------------- | -------------- |
| 1                 | 1 in 2         |
| 2                 | 1 in 4         |
| 3                 | 1 in 8         |
| 4                 | 1 in 16        |
| 10                | 1 in 1,024     |
| 20                | 1 in 1,048,576 |

The probability of observing a long sequence of heads becomes increasingly small.

If someone observes a sequence of 20 consecutive heads, it suggests that they may have performed a large number of coin tosses.

HyperLogLog applies a similar statistical principle to binary hash values.

Rather than counting and storing every distinct input, it observes how frequently rare binary patterns occur.

### 8.2 Step 1: Hash each input value

Suppose the input consists of customer IDs.

```text
C101
C102
C103
C104
C101
```

Each customer ID is passed through a deterministic hash function that ideally produces uniformly distributed binary values.

For illustration:

```text
C101 → 010100101101...
C102 → 110000100110...
C103 → 100010011101...
C104 → 010001101010...
C101 → 010100101101...
```

Identical values produce identical hashes.

Consequently, duplicate inputs do not continuously increase the estimated cardinality.

### 8.3 Step 2: Divide hashes into registers

HyperLogLog uses a precision parameter, p, to determine the number of registers.

**Number of HLL registers: m = 2^p.**

Where m is the number of registers.

For example:

```text
p = 12

m = 2^12 = 4096 registers
```

For a simplified illustration, assume p = 3, giving eight registers.

The first three bits of each hash determine the register index. The remaining bits are used to measure the number of leading zeros.

[data-warehouse-diagram:aggregation-hll-hash-register]

### 8.4 Step 3: Update the register

Each register stores the maximum rank observed for the values assigned to it.

**Update register j: M[j] = max(M[j], ρ), where ρ is leading-zero count + 1.**

Where:

- M[j] is the current register value.
- j is the register index.
- ρ is the number of leading zeros plus one.

For example, suppose register 5 currently contains 2 and the new hash produces a rank of 4.

```text
Register[5] = MAX(2, 4)

Register[5] = 4
```

| Illustrative register position | Before | After updating register 5 with rank 4 |
| --- | --- | --- |
| 0 | 2 | 2 |
| 1 | 3 | 3 |
| 2 | 1 | 1 |
| 3 | 5 | 5 |
| 4 | 2 | 2 |
| 5 | 2 | 4 |
| 6 | 4 | 4 |
| 7 | 1 | 1 |

The algorithm does not need to retain the original customer ID.

### 8.5 Step 4: Estimate the cardinality

After processing all input values, HyperLogLog combines the register values using a harmonic-mean-based estimator.

The basic estimation formula is:

**Raw HLL estimate: E = α_m × m² / Σ[j = 0 … m−1] 2^(−M[j]).**

Where:

- E = estimated cardinality.
- m = number of registers.
- M[j] = value of register j.
- α = bias-correction constant.

Practical implementations also incorporate corrections to improve estimation accuracy across different cardinality ranges.

The harmonic mean helps reduce the influence of unusually large register values. The raw estimator and implementation corrections are distinct; see the [original algorithm analysis](https://algo.inria.fr/flajolet/Publications/FlFuGaMe07.pdf).

## 9. HyperLogLog accuracy and memory trade-offs

The approximate relative standard error of classical HyperLogLog is:

**Classical HLL relative standard error ≈ 1.04 / √m.**

Increasing the number of registers improves accuracy but requires additional memory.

Assuming six bits per register in a packed dense representation:

| Precision (p) | Registers | Approx. standard error | Register storage |
| ------------- | --------- | ---------------------- | ---------------- |
| 10            | 1,024     | 3.25%                  | 768 B            |
| 12            | 4,096     | 1.625%                 | 3 KiB             |
| 14            | 16,384    | 0.813%                 | 12 KiB            |
| 16            | 65,536    | 0.406%                 | 48 KiB            |
| 18            | 262,144   | 0.203%                 | 192 KiB           |

| Classical HLL example | Value |
| --- | --- |
| Precision p | 14 |
| Registers, 2^p | 16,384 |
| Approximate relative standard error | 0.8125% |
| Packed register array at six bits/register | 12 KiB |
| Example true cardinality | 100,000,000 |
| One-standard-deviation error magnitude | About 812,500 |

This is a theoretical classical-HLL illustration. Real storage, sparse representations, bias correction and accuracy vary by implementation; the stated error is not a guaranteed bound.

Two important observations:

- Doubling the number of registers does not halve the standard error.
- To halve the standard error, approximately four times as many registers are required.

Also, a relative standard error of 0.81% is **not a guarantee that every result will be within 0.81% of the exact result.** Individual estimates can have larger errors.

### 9.1 Exact distinct count versus HyperLogLog memory

Suppose there are 100 million distinct 64-bit customer IDs.

The theoretical storage required just to hold the IDs is:

**100,000,000 IDs × 8 bytes = 800 MB (decimal units).**

A hash set would require additional memory for its internal structure.

An HLL sketch with 16,384 six-bit registers requires approximately 12 KiB for its packed register array.

| Logical-state comparison | Size |
| --- | --- |
| 100 million distinct 64-bit IDs | 800 MB, before hash-table overhead |
| Classical dense HLL array with 16,384 six-bit registers | 12 KiB, before format overhead |
| Classical approximate standard error in this HLL example | 0.8125% |

This comparison explains why HLL is particularly attractive for large-scale distinct counting. It compares logical state sizes, not the peak memory of an entire distributed query.

## 10. Why is HyperLogLog suitable for distributed warehouses?

The most important property of HyperLogLog in a distributed environment is that its sketches are mergeable.

Suppose three workers independently process different partitions of a dataset.

Each worker creates its own HyperLogLog sketch.

The sketches can be merged by taking the maximum value of every corresponding register.

**Merged register j = max(M₁[j], M₂[j], M₃[j]).**

[data-warehouse-diagram:aggregation-hll-register-merge]

No exchange of individual customer IDs is required for merging.

This merging process has several useful properties.

| Property              | Meaning                                                             |
| --------------------- | ------------------------------------------------------------------- |
| Associative           | Sketches can be merged in stages                                    |
| Commutative           | Merge order does not matter                                         |
| Idempotent            | Merging the same compatible sketch twice does not change the result |
| Duplicate insensitive | Repeated input values do not inflate the state                      |
| Compact               | Workers exchange sketches rather than individual IDs                |

The sketches must use compatible hashing, register definitions and precision handling. Idempotent sketch union does not make ordinary event counts or every other pipeline side effect idempotent; those still need appropriate replay protection.

### 10.1 Distributed execution with exact COUNT DISTINCT

```text
Parallel scan
     ↓
Local deduplication
     ↓
Shuffle distinct values
     ↓
Global deduplication
     ↓
Partial counts
     ↓
Final count
```

### 10.2 Distributed execution with HyperLogLog

```text
Parallel scan
     ↓
Create local HLL sketches
     ↓
Exchange compact sketches
     ↓
Merge sketches
     ↓
Estimate cardinality
```

HyperLogLog can eliminate the need to redistribute individual distinct values for a global distinct count.

For grouped distinct counting, the engine may still need to shuffle sketches by grouping key.

### 10.3 Network comparison at scale

Assume:

- 100 workers.
- 5 million locally distinct IDs per worker.
- Each ID occupies 8 bytes.
- Each HLL sketch occupies 12 KiB.

Potential exact distinct exchange volume:

**100 workers × 5,000,000 IDs × 8 bytes = 4 GB.**

Approximate sketch exchange volume:

**100 workers × 12 KiB = 1,228,800 bytes ≈ 1.23 MB.**

| Illustrative global-distinct exchange | Payload |
| --- | --- |
| 100 workers × 5 million IDs × 8 bytes | 4 GB |
| 100 workers × 12 KiB sketches | 1,228,800 bytes, about 1.23 MB |
| Potential payload ratio | About 3,255× |

Assumes each listed intermediate value or sketch is exchanged once. Compression, protocol overhead, local routing and alternative optimizations are excluded.

The initial data scan may still be necessary. HLL primarily reduces intermediate aggregation state and communication costs, rather than automatically reducing the number of source bytes scanned.

## 11. What is HyperLogLog++?

HyperLogLog++ is an improved variation of the original HyperLogLog algorithm.

It introduces techniques such as:

- Improved bias correction.
- Better estimation for small cardinalities.
- Sparse representations for smaller datasets.
- Larger hash spaces to reduce collision-related limitations at very high cardinalities.

A sparse representation allows the sketch to consume less memory when only a small number of registers need to be represented.

As more distinct elements arrive, the sketch can transition to a dense representation.

BigQuery uses HyperLogLog++ for its HLL sketch functions; see the [HLL++ function reference](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/hll_functions).

| Property                   | Classical HLL                      | HLL++                |
| -------------------------- | ---------------------------------- | -------------------- |
| Cardinality estimation     | Supported                          | Supported            |
| Mergeable sketches         | Yes                                | Yes                  |
| Small-cardinality accuracy | Basic corrections                  | Improved corrections |
| Sparse representation      | Implementation-dependent           | Core optimization    |
| Bias correction            | Original estimator and corrections | Enhanced techniques  |
| Very large cardinalities   | Depends on hash width              | Improved handling    |

## 12. Approximate aggregation in Redshift, Snowflake and BigQuery

### 12.1 Amazon Redshift

Exact aggregation:

```sql
SELECT COUNT(DISTINCT customer_id)
FROM fact_transactions;
```

Approximate aggregation:

```sql
SELECT APPROXIMATE COUNT(DISTINCT customer_id)
FROM fact_transactions;
```

Redshift uses HyperLogLog for approximate distinct counting. Its [COUNT reference](https://docs.aws.amazon.com/redshift/latest/dg/r_COUNT.html) describes relative error around 2% for approximate `COUNT DISTINCT` and notes that approximation may not be beneficial for smaller distinct sets.

Redshift also supports persistent sketches.

Create daily sketches:

```sql
CREATE TABLE daily_customer_sketch AS
SELECT
    transaction_date,
    HLL_CREATE_SKETCH(customer_id) AS customer_sketch
FROM fact_transactions
GROUP BY transaction_date;
```

Calculate monthly distinct customers:

```sql
SELECT
    HLL_CARDINALITY(
        HLL_COMBINE(customer_sketch)
    ) AS monthly_unique_customers
FROM daily_customer_sketch
WHERE transaction_date >= '2026-11-01'
  AND transaction_date < '2026-12-01';
```

Redshift supports the `HLLSKETCH` data type and functions for creating, combining and extracting cardinalities from stored sketches; see [HyperLogLog sketches](https://docs.aws.amazon.com/redshift/latest/dg/hyperloglog-overview.html).

### 12.2 Snowflake

Exact aggregation:

```sql
SELECT COUNT(DISTINCT customer_id)
FROM fact_transactions;
```

Approximate aggregation:

```sql
SELECT APPROX_COUNT_DISTINCT(customer_id)
FROM fact_transactions;
```

Alternatively:

```sql
SELECT HLL(customer_id)
FROM fact_transactions;
```

Snowflake documents an average relative error of approximately 1.62338% for its traditional HyperLogLog implementation; see [cardinality estimation](https://docs.snowflake.com/en/user-guide/querying-approximate-cardinality). This implementation uses its documented representation and precision, so the earlier generic six-bit packed-array examples are not its storage specification.

Create persistent sketches:

```sql
CREATE TABLE daily_customer_sketch AS
SELECT
    transaction_date,
    HLL_ACCUMULATE(customer_id) AS customer_sketch
FROM fact_transactions
GROUP BY transaction_date;
```

Merge and estimate:

```sql
SELECT
    HLL_ESTIMATE(
        HLL_COMBINE(customer_sketch)
    ) AS monthly_unique_customers
FROM daily_customer_sketch
WHERE transaction_date >= '2026-11-01'
  AND transaction_date < '2026-12-01';
```

### 12.3 Google BigQuery

Exact aggregation:

```sql
SELECT COUNT(DISTINCT customer_id)
FROM `warehouse.fact_transactions`;
```

Approximate aggregation:

```sql
SELECT APPROX_COUNT_DISTINCT(customer_id)
FROM `warehouse.fact_transactions`;
```

Create persistent HyperLogLog++ sketches:

```sql
CREATE OR REPLACE TABLE
    `warehouse.daily_customer_sketch`
PARTITION BY transaction_date
AS
SELECT
    transaction_date,
    HLL_COUNT.INIT(customer_id, 15) AS customer_sketch
FROM `warehouse.fact_transactions`
GROUP BY transaction_date;
```

Calculate monthly unique customers:

```sql
SELECT
    HLL_COUNT.MERGE(customer_sketch)
        AS monthly_unique_customers
FROM `warehouse.daily_customer_sketch`
WHERE transaction_date >= '2026-11-01'
  AND transaction_date < '2026-12-01';
```

BigQuery allows explicit precision selection when initializing HLL++ sketches. Its standalone `APPROX_COUNT_DISTINCT()` function does not expose the same precision control; see the [HLL++ initialization and merging definitions](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/hll_functions).

### 12.4 Comparison across platforms

| Capability                      | Redshift                        | Snowflake                       | BigQuery                  |
| ------------------------------- | ------------------------------- | ------------------------------- | ------------------------- |
| Exact distinct count            | `COUNT(DISTINCT)`               | `COUNT(DISTINCT)`               | `COUNT(DISTINCT)`         |
| Approximate count               | `APPROXIMATE COUNT`             | `APPROX_COUNT_DISTINCT`         | `APPROX_COUNT_DISTINCT`   |
| Create sketch                   | `HLL_CREATE_SKETCH`             | `HLL_ACCUMULATE`                | `HLL_COUNT.INIT`          |
| Merge sketches                  | `HLL_COMBINE`                   | `HLL_COMBINE`                   | `HLL_COUNT.MERGE_PARTIAL` |
| Extract estimate                | `HLL_CARDINALITY`               | `HLL_ESTIMATE`                  | `HLL_COUNT.EXTRACT`       |
| Sketch storage                  | HLLSKETCH                       | Binary                          | Bytes                     |
| Explicit HLL precision argument | Not in listed creation function | Not in traditional HLL function | Supported                 |

BigQuery's `HLL_COUNT.MERGE()` combines sketches and directly returns a cardinality estimate, whereas `HLL_COUNT.MERGE_PARTIAL()` returns another sketch.

## 13. Production use case: Daily, weekly and monthly active users

Consider a digital platform with:

| Metric               | Volume      |
| -------------------- | ----------- |
| Daily events         | 2 billion   |
| Daily active users   | 50 million  |
| Monthly events       | 60 billion  |
| Monthly active users | 300 million |
| Data retention       | 5 years     |

The business requires dashboards showing:

- Daily active users (DAU).
- Weekly active users (WAU).
- Monthly active users (MAU).
- Quarterly active users.
- Annual active users.
- Active users by country and device.

### 13.1 Why ordinary pre-aggregation does not work

Suppose the daily users are:

| Date       | Active users | DAU |
| ---------- | ------------ | --- |
| December 1 | A, B, C      | 3   |
| December 2 | A, D, E      | 3   |
| December 3 | B, C, F      | 3   |

The sum of DAU is:

**Sum of three daily distinct counts = 3 + 3 + 3 = 9.**

But the distinct active users across all three days are:

**Distinct users across all three days = size of {A, B, C, D, E, F} = 6.**

Distinct user counts are **non-additive measures** across time.

Storing the daily counts alone is insufficient to calculate the correct monthly distinct user count.

### 13.2 Solution: Store daily sketches

Create a daily sketch table at the appropriate reporting grain.

```text
daily_user_activity_sketch
--------------------------
activity_date
country
device_type
user_sketch
event_count
last_updated_at
```

Each row contains a compact sketch representing the distinct users in that daily group.

Instead of scanning 60 billion monthly event records every time a dashboard refreshes, the warehouse can merge the relevant daily sketches.

[data-warehouse-diagram:aggregation-daily-sketch-rollup]

### 13.3 BigQuery implementation

```sql
CREATE OR REPLACE TABLE
    `analytics.daily_activity_sketch`
PARTITION BY activity_date
CLUSTER BY country, device_type
AS
SELECT
    DATE(event_timestamp) AS activity_date,
    country,
    device_type,
    HLL_COUNT.INIT(user_id, 15) AS user_sketch,
    COUNT(*) AS event_count,
    CURRENT_TIMESTAMP() AS last_updated_at
FROM `analytics.raw_events`
WHERE user_id IS NOT NULL
GROUP BY
    activity_date,
    country,
    device_type;
```

Here `event_count` counts only events with a non-null user ID because the query filters those rows. Count all source events separately if that is the required event metric. BigQuery `DATE(event_timestamp)` uses UTC for a timestamp unless a time zone is supplied; use the approved business time zone consistently when defining daily partitions. The monthly HLL outputs below are estimated counts.

Calculate monthly active users:

```sql
SELECT
    DATE_TRUNC(activity_date, MONTH) AS month,
    HLL_COUNT.MERGE(user_sketch) AS monthly_active_users
FROM `analytics.daily_activity_sketch`
GROUP BY month;
```

Calculate monthly active users by country:

```sql
SELECT
    DATE_TRUNC(activity_date, MONTH) AS month,
    country,
    HLL_COUNT.MERGE(user_sketch) AS monthly_active_users
FROM `analytics.daily_activity_sketch`
GROUP BY month, country;
```

Calculate monthly active users across all devices:

```sql
SELECT
    HLL_COUNT.MERGE(user_sketch) AS monthly_active_users
FROM `analytics.daily_activity_sketch`
WHERE activity_date >= '2026-11-01'
  AND activity_date < '2026-12-01';
```

A user who accesses the platform using multiple devices will not be counted independently for every device in the merged estimate.

### 13.4 Incremental processing

The production pipeline should process newly arrived data rather than rebuilding the entire sketch table every day.

An Airflow-orchestrated pipeline could follow this sequence:

[data-warehouse-diagram:aggregation-sketch-publication]

Late-arriving insert-only events can be converted into additional sketches and merged with existing ones.

However, deletions and corrections require different handling.

## 14. Limitations of HyperLogLog in production

### 14.1 HyperLogLog does not support straightforward deletion

Suppose the sketch represents:

```text
{A, B, C, D, E}
```

The estimated cardinality is approximately 5.

Now customer C requests deletion.

An ordinary HyperLogLog sketch cannot simply remove C.

This is because it stores register maxima, not individual elements or the history of values that produced those maxima.

Possible solutions include rebuilding the affected sketches from authoritative data, maintaining smaller time-based sketches that can be recomputed independently, or using a different data structure that supports the necessary update semantics.

This is important for CDC pipelines, regulatory deletion requirements and corrected historical data.

### 14.2 HyperLogLog cannot retrieve individual values

Given an HLL sketch, you cannot directly determine:

```text
Which customers visited the website?
Did customer C101 visit?
How many times did customer C101 visit?
```

It estimates the cardinality of the represented set.

Different problems require different data structures.

| Requirement                       | Suitable structure         |
| --------------------------------- | -------------------------- |
| Approximate distinct count        | HyperLogLog                |
| Membership testing                | Bloom filter               |
| Frequency estimation              | Count-Min Sketch           |
| Frequent items                    | Space-Saving               |
| Exact membership and retrieval    | Hash set, index or table   |
| Set intersections and differences | Theta Sketch or exact sets |

### 14.3 High-cardinality GROUP BY can still be expensive

Consider:

```sql
SELECT
    customer_id,
    APPROX_COUNT_DISTINCT(product_id)
FROM transactions
GROUP BY customer_id;
```

If there are 100 million customers, the engine may need to maintain an enormous number of independent sketches.

For illustration, 100 million dense sketches of 12 KiB each would require approximately 1.23 TB of register storage.

Real implementations can use sparse sketches, spilling and other optimizations, so actual resource consumption may differ substantially.

Nevertheless, the important principle remains:

> HyperLogLog reduces the state required for distinct counting within a group. It does not eliminate the cost of maintaining millions of groups.

### 14.4 Sketches are not universally interchangeable

Sketches from different implementations may use different:

- Hash functions and seeds.
- Precision configurations.
- Binary representations.
- Register encodings.
- Bias-correction techniques.

For example, you should not assume that a Snowflake HLL sketch can be imported directly into a BigQuery HLL++ function.

Cross-platform compatibility must be explicitly verified.

### 14.5 Approximate results still depend on data quality

HyperLogLog cannot correct:

- Invalid customer IDs.
- Inconsistent identity resolution.
- Missing events.
- Incorrect time-zone transformations.
- Duplicate accounts representing the same person.
- Incorrect reporting filters.

An accurate estimate of incorrectly defined data is still an incorrect business metric.

Also, a sketch should not automatically be considered anonymized or exempt from privacy and data-governance requirements.

## 15. When would you prefer approximate results over exact results?

The decision should be based on business requirements, acceptable uncertainty, query performance, and operational cost.

### 15.1 When approximate aggregation is preferable

| Use case                                     | Why approximation is acceptable                                   |
| -------------------------------------------- | ----------------------------------------------------------------- |
| Website unique visitors                      | Small estimation error usually does not affect business decisions |
| Monthly active users for internal dashboards | Trends may matter more than exact individual counts               |
| API P99 latency monitoring                   | Fast operational feedback is valuable                             |
| Advertising reach estimation                 | Large-scale audience measurements are often estimates             |
| Exploratory analytics                        | Analysts need quick feedback                                      |
| Product popularity                           | Approximate rankings may be sufficient                            |
| Infrastructure telemetry                     | Low-latency monitoring is important                               |
| Real-time streaming analytics                | Maintaining exact unbounded state may be impractical              |
| Capacity planning                            | Decisions generally use ranges and forecasts                      |

### 15.2 When exact aggregation is preferable

| Use case                    | Why exactness matters                                        |
| --------------------------- | ------------------------------------------------------------ |
| Financial reconciliation    | Every transaction must be accounted for                      |
| Customer billing            | Incorrect counts can result in incorrect charges             |
| Regulatory reporting        | Accuracy and auditability are essential                      |
| Bank account balances       | Monetary values cannot be arbitrarily estimated              |
| Fraud investigation         | Individual transactions must be identifiable                 |
| Inventory reconciliation    | Exact quantities may drive fulfillment                       |
| Contractual SLA enforcement | Small errors may affect penalties                            |
| Eligibility determination   | Approximation could incorrectly include or exclude customers |

### 15.3 Business decision example

Suppose a platform has exactly 100 million active users.

An approximate result of 100.8 million may be perfectly acceptable for an internal product-growth dashboard.

However, suppose a vendor contract states that the monthly payment is ₹2 per distinct active user.

Exact payment:

**Exact payment = 100,000,000 × ₹2 = ₹20,00,00,000 (₹20 crore).**

Payment based on the approximate count:

**Estimated-count payment = 100,800,000 × ₹2 = ₹20,16,00,000.**

Difference:

**Billing difference = ₹16,00,000 (₹16 lakh).**

A seemingly small 0.8% estimation error could cause a ₹16 lakh billing discrepancy.

Therefore, approximate results that are suitable for management dashboards may be unsuitable for financial settlement.

### 15.4 Approximation and threshold-based decisions

Suppose a business alert triggers when active users fall below 10 million.

If the estimate is 9.98 million and the statistical uncertainty is approximately 1%, it is unclear whether the actual threshold has been crossed.

A practical hybrid approach is:

[data-warehouse-diagram:aggregation-threshold-fallback]

This allows the warehouse to use approximation for most monitoring workloads while preserving exactness for critical decisions.

## 16. How would you optimize expensive distributed aggregations?

### 16.1 Filter records before aggregation

Inefficient:

```sql
SELECT
    customer_id,
    SUM(amount)
FROM transactions
GROUP BY customer_id;
```

Optimized for a report requiring only November transactions:

```sql
SELECT
    customer_id,
    SUM(amount)
FROM transactions
WHERE transaction_date >= '2026-11-01'
  AND transaction_date < '2026-12-01'
GROUP BY customer_id;
```

Partition pruning, data skipping and predicate pushdown can significantly reduce the volume entering the aggregation operator.

### 16.2 Remove unnecessary grouping columns

Avoid:

```sql
GROUP BY
    customer_id,
    customer_name,
    customer_email,
    customer_phone
```

When the business requirement only needs:

```sql
GROUP BY customer_id
```

If the other attributes are functionally dependent on the customer ID and the correct dimension version, they can potentially be retrieved after aggregation.

This reduces the width and sometimes the cardinality of grouping keys.

### 16.3 Pre-aggregate before joining

Suppose the transaction table contains billions of records, and the customer dimension contains millions of customers.

Instead of joining every transaction with the dimension before aggregation:

```sql
SELECT
    c.segment,
    SUM(t.amount)
FROM transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
GROUP BY c.segment;
```

Consider aggregating first:

```sql
WITH customer_sales AS (
    SELECT
        customer_id,
        SUM(amount) AS total_amount
    FROM transactions
    GROUP BY customer_id
)
SELECT
    c.segment,
    SUM(s.total_amount)
FROM customer_sales s
JOIN dim_customer c
    ON s.customer_id = c.customer_id
GROUP BY c.segment;
```

This can reduce the number of records participating in the join.

However, the transformation is only valid when it preserves the original query semantics, including join multiplicity, filters and historical dimension relationships.

For an SCD Type 2 dimension, it may be necessary to aggregate by the correct surrogate dimension key rather than the current customer ID.

### 16.4 Use materialized aggregate tables

For repetitive dashboards, create summary tables at commonly requested grains.

```text
fact_sales
    ├── agg_daily_sales_by_country
    ├── agg_daily_sales_by_product
    ├── agg_monthly_sales_by_customer
    └── agg_daily_unique_customer_sketch
```

Store mergeable states where necessary.

| Business metric                | State to persist            |
| ------------------------------ | --------------------------- |
| Total revenue                  | SUM                         |
| Transaction count              | COUNT                       |
| Average transaction amount     | SUM and COUNT               |
| Maximum transaction            | MAX                         |
| Standard deviation             | Mergeable statistical state |
| Approximate distinct customers | HLL sketch                  |
| Approximate percentiles        | Quantile sketch             |

Avoid storing only daily averages or daily distinct counts when those values must be combined across larger reporting windows.

### 16.5 Optimize physical data distribution

In a shared-nothing warehouse, distributing a table by a frequently used aggregation key can reduce data redistribution.

For example, in Redshift:

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(transaction_date, customer_id);
```

A query grouping by `customer_id` may benefit from colocated customer records.

However, the same distribution choice may not help queries grouping by `product_id` or `country`.

Distribution keys must balance multiple objectives:

- Join colocation.
- Aggregation efficiency.
- Even data distribution.
- Common query patterns.
- Avoidance of hot keys.

Snowflake and BigQuery do not expose the same user-defined distribution-key model as Redshift. Their physical optimization mechanisms differ.

### 16.6 Handle aggregation skew using salting

Suppose the customer `C999` generates 40% of all transactions.

A shuffle by customer ID may concentrate excessive work on one worker.

A two-stage salted aggregation can help when the aggregation is mergeable.

Conceptual SQL:

```sql
WITH salted_aggregation AS (
    SELECT
        customer_id,
        MOD(
            MOD(HASH(transaction_id), 32) + 32,
            32
        ) AS salt,
        SUM(amount) AS partial_amount
    FROM transactions
    GROUP BY
        customer_id,
        salt
)
SELECT
    customer_id,
    SUM(partial_amount) AS total_amount
FROM salted_aggregation
GROUP BY customer_id;
```

The hash-function syntax is illustrative and must be adapted to the target warehouse.

[data-warehouse-diagram:aggregation-hot-key-salting]

Salting distributes a hot group's input across multiple execution partitions before combining the partial results.

However:

- It introduces an additional aggregation stage.
- It can increase shuffle volume.
- Normal partial aggregation may already solve skew for simple `SUM()` and `COUNT()` functions.
- Arbitrarily salted exact distinct counts cannot simply be summed, because the same distinct value may appear in different salts.

For exact distinct counting, salt by the distinct value itself where appropriate, so the distinct sets assigned to different salts are mutually exclusive, or perform another global deduplication.

### 16.7 Increase compute resources when justified

Possible infrastructure improvements include increasing available memory, increasing compute parallelism, adjusting shuffle partitions where configurable, isolating analytical workloads and managing concurrent queries.

However, scaling compute should generally follow query and data-model optimization.

Adding more workers does not necessarily solve a single hot partition, unnecessary grouping cardinality or fundamentally inefficient query design.

## 17. How do you identify aggregation bottlenecks in an execution plan?

Consider a Spark-style conceptual physical plan:

```text
HashAggregate
  keys: [customer_id]
  functions: [sum(amount)]
    |
    Exchange
      hashpartitioning(customer_id, 200)
        |
        HashAggregate
          keys: [customer_id]
          functions: [partial_sum(amount)]
            |
            Filter
              transaction_date >= ...
                |
                FileScan
                  customer_id, amount, transaction_date
```

The key areas to investigate are the partial aggregate, exchange and final aggregate operators.

### 17.1 Important execution metrics

| Metric                          | What it tells you                           |
| ------------------------------- | ------------------------------------------- |
| Input rows                      | Number of records entering aggregation      |
| Output rows                     | Number of distinct groups or partial states |
| Peak memory                     | Size of in-memory aggregation structures    |
| Shuffle bytes                   | Network redistribution cost                 |
| Spill bytes                     | Intermediate data written to disk           |
| Maximum task duration           | Potential stragglers                        |
| Average task duration           | Typical worker execution time               |
| CPU time                        | Hashing, comparison and aggregation cost    |
| Estimated vs actual cardinality | Quality of optimizer statistics             |

The partial aggregation reduction ratio can be calculated as:

**Partial aggregation reduction ratio = Input rows / Output rows.**

For example:

```text
Input rows:       1,000,000,000
Output rows:        800,000,000
Reduction ratio:           1.25
```

A reduction ratio of only 1.25 indicates that local aggregation is not eliminating many records.

### 17.2 Typical production bottleneck

#### Illustrative aggregation query profile

[data-warehouse-diagram:aggregation-profile-diagnosis]

| Execution stage | Illustrative duration |
| --- | --- |
| Table scan | 12 seconds |
| Partial aggregation | 18 seconds |
| Shuffle | 65 seconds |
| Final aggregation | 42 seconds |
| Result collection | 3 seconds |

| Resource or task metric | Illustrative value |
| --- | --- |
| Shuffle volume | 420 GB |
| Spilled data | 180 GB |
| Maximum task duration | 62 seconds |
| Median task duration | 8 seconds |

These are teaching values, not measurements from a connected warehouse.

From this profile, we can identify three potential problems:

1. Large shuffle volume suggests ineffective local aggregation or expensive redistribution.
2. Significant spilling indicates memory pressure.
3. A maximum task duration substantially higher than the median suggests skew or another source of stragglers.

The appropriate next steps would be to examine the cardinality of the grouping keys, identify hot values, inspect the physical distribution and determine whether pre-aggregation or approximate distinct counting is acceptable.

Stage durations may overlap in pipelined execution, so they should not necessarily be summed to calculate total query latency.

### 17.3 Monitoring across warehouses

| Platform        | Monitoring mechanism                                        |
| --------------- | ----------------------------------------------------------- |
| Amazon Redshift | EXPLAIN, SYS_QUERY_DETAIL, query monitoring views           |
| Snowflake       | Query Profile, query history, operator statistics           |
| BigQuery        | Execution Details, execution graph, INFORMATION_SCHEMA.JOBS |
| Apache Spark    | Spark UI, SQL tab, task and stage metrics                   |
| Trino           | EXPLAIN ANALYZE, query details, operator statistics         |

BigQuery's execution graph exposes stage-level input, output and shuffle statistics, which can help identify expensive aggregation operations; see the [query-plan guide](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation).

## 18. Production considerations for approximate aggregations

When implementing approximate metrics in an enterprise data warehouse, the approximation should be an explicit design decision rather than an invisible query optimization.

| Consideration           | Recommended practice                                                  |
| ----------------------- | --------------------------------------------------------------------- |
| Accuracy requirement    | Define acceptable statistical uncertainty with business stakeholders  |
| Metric naming           | Use names such as `estimated_unique_users`                            |
| Precision               | Select precision based on memory and accuracy requirements            |
| Validation              | Periodically compare approximate results with exact results           |
| Data freshness          | Monitor the latest processed source partitions                        |
| Late-arriving data      | Merge insert-only sketches or rebuild affected partitions             |
| Deletes and corrections | Recompute affected sketches from authoritative data                   |
| Compatibility           | Standardize sketch formats, hashing and precision                     |
| Metric lineage          | Record the aggregation algorithm and source tables                    |
| Auditability            | Maintain authoritative data for exact reconciliation where required   |
| Cost monitoring         | Track bytes scanned, shuffle volume and compute utilization           |
| Threshold decisions     | Fall back to exact results when approximation could change a decision |

#### Example metric accuracy validation

```sql
WITH validation AS (
    SELECT
        activity_date,
        COUNT(DISTINCT user_id) AS exact_count,
        APPROX_COUNT_DISTINCT(user_id) AS approx_count
    FROM user_events
    WHERE activity_date = '2026-12-01'
    GROUP BY activity_date
)
SELECT
    activity_date,
    exact_count,
    approx_count,
    ABS(approx_count - exact_count) AS absolute_error,
    100.0 * ABS(approx_count - exact_count)
        / NULLIF(exact_count, 0) AS relative_error_pct
FROM validation;
```

Example result:

| Date  | Exact      | Approximate | Relative error |
| ----- | ---------- | ----------- | -------------- |
| Dec 1 | 10,000,000 | 10,083,000  | 0.83%          |

Run these validation queries periodically on representative partitions and compare error distributions against the agreed business tolerance.

Do not assume that one successful validation establishes a guaranteed maximum error for all future queries.

## 19. Important interview follow-up questions

| Question                                                                    | Answer                                                                                |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Can you sum partial SUM results?                                            | Yes.                                                                                  |
| Can you average partial AVG results?                                        | Not directly; merge sums and counts.                                                  |
| Can you sum local distinct counts?                                          | Only when the distinct sets are guaranteed to be disjoint.                            |
| Does GROUP BY always require a shuffle?                                     | No. Compatible existing distribution or a single execution partition may avoid it.    |
| Does high cardinality always mean skew?                                     | No. High cardinality and skew are independent properties.                             |
| Does HLL store original values?                                             | No. It stores statistical register states.                                            |
| Can HLL sketches be merged?                                                 | Yes, if compatible.                                                                   |
| Can HLL sketches be subtracted?                                             | Not directly using standard HLL.                                                      |
| Does HLL eliminate all shuffling?                                           | No. Grouped sketches may still require redistribution.                                |
| Does HLL eliminate the initial table scan?                                  | No, unless precomputed sketches or another optimization avoids it.                    |
| Does HLL guarantee a maximum error?                                         | No. Its standard error describes statistical uncertainty.                             |
| Can you sum daily distinct customer counts to get monthly unique customers? | No. Merge sketches or deduplicate the underlying records.                             |
| Does approximate counting always outperform exact counting?                 | No. Exact counting can be faster for smaller cardinalities or favorable data layouts. |
| Can we use HLL for financial reconciliation?                                | Generally not when exact counts are required.                                         |

## 20. Final comparison: Exact vs approximate aggregation

| Parameter                  | Exact aggregation                                                  | Approximate aggregation                       |
| -------------------------- | ------------------------------------------------------------------ | --------------------------------------------- |
| Accuracy                   | Exact according to SQL semantics and data types                    | Statistical estimate                          |
| Distinct counting state    | Generally grows with cardinality                                   | Compact sketch per group                      |
| Network shuffle            | Potentially large                                                  | Often substantially reduced                   |
| Memory pressure            | Potentially high                                                   | Usually lower for large distinct sets         |
| Disk spilling              | More likely for expensive exact distinct queries                   | Often reduced                                 |
| Query latency              | Potentially high                                                   | Often lower                                   |
| Incremental rollups        | Depends on aggregation function                                    | Efficient with mergeable sketches             |
| Individual value retrieval | Possible if exact sets are retained                                | Not supported by HLL                          |
| Deletions                  | Supported through suitable exact-state processing or recomputation | Often requires sketch rebuilding              |
| Best suited for            | Billing, finance, reconciliation                                   | Monitoring, dashboards, large-scale analytics |

## 21. Interview-ready answer

Distributed data warehouses perform aggregations using a multi-stage execution model. Each worker initially processes its local data and produces partial aggregation states using hash-based or sort-based aggregation. These intermediate states are then redistributed according to the grouping keys, and final aggregation operators merge them to produce the complete result.

Partial aggregation significantly reduces network traffic when the number of distinct groups is small relative to the input size. However, high-cardinality aggregations require more memory because the engine must maintain more grouping states. They also reduce the effectiveness of local pre-aggregation and can introduce expensive network shuffling and disk spilling.

Exact `COUNT DISTINCT` is particularly expensive because identical values may appear across multiple workers. A common execution strategy performs local deduplication, redistributes values using the distinct keys, performs global deduplication, and finally combines counts from mutually exclusive partitions.

Approximate aggregation algorithms address these challenges using compact statistical summaries called sketches. HyperLogLog, for example, estimates distinct cardinality by hashing input values, maintaining register maxima based on rare binary patterns, and applying a statistical estimator. Its memory requirement is primarily determined by precision rather than dataset cardinality.

HyperLogLog sketches are mergeable, making them particularly efficient for distributed execution, streaming analytics, and incremental warehouse rollups. Daily sketches can be combined into weekly, monthly or annual distinct-user estimates without repeatedly scanning raw historical data.

**In production, I would use exact aggregations for financial, regulatory and reconciliation workloads, and approximate aggregations for large-scale analytical dashboards, telemetry, distinct-user metrics and exploratory queries where statistical uncertainty is acceptable.** The decision should always be based on business accuracy requirements, execution costs, data volume and operational considerations.
