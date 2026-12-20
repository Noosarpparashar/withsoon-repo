# How does caching work in Snowflake?

Snowflake uses multiple caching and metadata optimization mechanisms to improve query performance, reduce unnecessary data scans, minimize remote storage access, and lower compute costs.

Unlike traditional databases, where caching is primarily associated with memory buffers and disk pages, Snowflake's caching mechanisms operate across its **storage, compute, and cloud services layers**.

## 1. Types of caching in Snowflake

Snowflake has three commonly discussed caching mechanisms:

| Cache type                   | Associated layer       | What it stores                     | Primary purpose                     |
| ---------------------------- | ---------------------- | ---------------------------------- | ----------------------------------- |
| Persisted query result cache | Cloud services-managed | Previously computed query results  | Avoid query re-execution            |
| Virtual warehouse data cache | Compute layer          | Previously accessed table data     | Avoid repeated remote storage reads |
| Metadata cache               | Cloud services layer   | Table and micro-partition metadata | Avoid unnecessary data scans        |

The metadata cache is more accurately described as a metadata-based optimization mechanism rather than a conventional query data cache.

[data-warehouse-diagram:sf-cache-overview]

Conceptual cache/metadata responsibilities rather than an exposed internal algorithm. These are independent teaching examples: provision the referenced tables/warehouses and privileges first, use the intended database/schema, and match source types/time zones and currency/aggregation grain. Data, latency, cache-capacity and cost figures are illustrative. Warehouse DDL is example configuration, not a change executed against a live service.

The fundamental difference is that the result cache avoids executing a query altogether, the warehouse cache accelerates query execution, and metadata helps reduce the amount of data that needs to be processed.

## 2. What is the persisted query result cache?

The persisted query result cache stores the **final output of a previously executed query**, rather than the underlying table data.

When an identical, eligible query is submitted again, Snowflake can return the previously computed result without executing the original query operations.

This means Snowflake can avoid:

- Reading micro-partitions.
- Executing joins.
- Performing aggregations.
- Sorting records.
- Using virtual warehouse compute to re-execute the query.

### 2.1 Example

Consider an `orders` table containing one billion records.

```sql
SELECT
    region,
    SUM(order_amount) AS total_sales
FROM orders
GROUP BY region;
```

Suppose the first execution takes 45 seconds.

Snowflake performs the necessary scans, aggregations, and distributed processing before persisting the final result.

| Region  | Total sales |
| ------- | ----------- |
| Asia    | 500,000,000 |
| Europe  | 350,000,000 |
| America | 450,000,000 |
| Africa  | 150,000,000 |

When another authorized user executes the identical query, Snowflake can retrieve these four records directly from the persisted result.

### Query execution with result caching

[data-warehouse-diagram:sf-cache-reuse]

Hypothetical one-billion-row aggregation: first execution 45 seconds; eligible repeated retrieval 0.3 seconds, a 150× elapsed-time ratio. Retrieval still has client/network/result-delivery overhead. Avoiding warehouse re-execution does not stop charges for a warehouse that remains active, nor establish that all platform/client costs are zero.

### 2.2 How long are query results cached?

Snowflake follows these retention rules:

| Property                                    | Retention                                             |
| ------------------------------------------- | ----------------------------------------------------- |
| Initial result retention                    | 24 hours                                              |
| Retention after successful reuse            | Another 24 hours                                      |
| Maximum lifetime from original execution    | 31 days                                               |
| Access token for results larger than 100 KB | 6 hours, renewable while the result remains available |

Each successful eligible reuse resets a 24-hour retention window up to 31 days from original execution. A result-access token is a separate lifetime: the documented general token for results above 100 KB expires after six hours and can be refreshed while the result exists; the Spark connector token has a documented 24-hour lifetime regardless of size. See [persisted results and token exceptions](https://docs.snowflake.com/en/user-guide/querying-persisted-results).

### Result cache lifecycle

[data-warehouse-diagram:sf-cache-lifecycle]

An original result at hour zero normally expires at hour 24. Eligible reuse at hour 20 extends that window to hour 44, subject to the original 31-day maximum and continued validity. This is not a promise of a cache hit or a 31-day RESULT_SCAN window.

### 2.3 How do you enable or disable result caching?

Result reuse is enabled by default.

Disable it at the session level:

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

Enable it again:

```sql
ALTER SESSION SET USE_CACHED_RESULT = TRUE;
```

Check the current configuration:

```sql
SHOW PARAMETERS LIKE 'USE_CACHED_RESULT'
IN SESSION;
```

This parameter can also be configured at the account or user level.

**Important:** Disabling result caching does not disable warehouse data caching or metadata-based optimization. It also does not prevent Snowflake from persisting query output for subsequent retrieval through mechanisms such as `RESULT_SCAN`.

### 2.4 What is RESULT_SCAN?

Snowflake also allows users to explicitly query the output of a previous statement.

```sql
SHOW TABLES IN SCHEMA analytics.public;
```

```sql
SELECT *
FROM TABLE(RESULT_SCAN(LAST_QUERY_ID()))
WHERE "rows" > 1000000;
```

Instead of repeating the original statement, you can process its persisted output.

Another example:

```sql
SELECT *
FROM TABLE(
    RESULT_SCAN('previous-query-id')
);
```

This is particularly useful for processing administrative command outputs, intermediate analytical results, and troubleshooting.

RESULT_SCAN has a fixed documented 24-hour query-result access window, separate from automatic-reuse extensions. Manual-query access is scoped to the original user, even across that user’s assigned roles; another user cannot retrieve it merely by using ACCOUNTADMIN. Task-generated output instead has the documented task-owner-role access rule. Role switching is therefore not an isolation boundary for the same user’s manual persisted results.

Use the exact recorded query ID for reliable automation. LAST_QUERY_ID() in the SHOW example assumes the SHOW was the immediately relevant statement; intervening commands can change that reference. RESULT_SCAN does not preserve output row order without ORDER BY, and a query over persisted output can itself require processing. See [RESULT_SCAN](https://docs.snowflake.com/en/sql-reference/functions/result_scan).

[data-warehouse-diagram:sf-cache-result-scan]

## 3. Under what conditions can cached results be reused?

Snowflake evaluates several conditions before reusing a previously computed result.

### 3.1 The query text should match exactly

Consider the following queries.

**Query 1:**

```sql
SELECT SUM(order_amount) FROM orders;
```

**Query 2:**

```sql
SELECT SUM(order_amount) FROM orders;
```

Query 2 is eligible for result reuse.

However, consider:

```sql
select sum(order_amount) from orders;
```

Or:

```sql
SELECT SUM(o.order_amount)
FROM orders o;
```

Although these queries are logically equivalent, differences in their SQL text can prevent persisted result reuse.

Snowflake does not simply compare whether two queries produce logically equivalent results.

### 3.2 Underlying data must remain valid

Suppose the following query has already been executed:

```sql
SELECT SUM(order_amount)
FROM orders;
```

Afterward, a new order is inserted:

```sql
INSERT INTO orders (order_id, region, order_amount)
VALUES (10001, 'Asia', 500);
```

The previous aggregate may no longer be correct.

Snowflake must compute a fresh result when changes affect the data contributing to the query. Relevant micro-partition rewrites, including reclustering, can also affect reuse eligibility.

This ensures that normal queries do not return stale results simply because caching is enabled.

### 3.3 Non-reusable functions can prevent caching

Consider:

```sql
SELECT RANDOM();
```

Every execution is expected to produce a potentially different value.

Similarly:

```sql
SELECT UUID_STRING();
```

Returning the previous output would violate the expected behavior of the function.

Time-dependent expressions such as the following are also unsuitable for assuming repeatable results:

```sql
SELECT CURRENT_TIMESTAMP();
```

### 3.4 Other reuse conditions

| Condition               | Explanation                                                                 |
| ----------------------- | --------------------------------------------------------------------------- |
| Result availability     | The persisted result must not have expired.                                 |
| Authorization           | The executing role must have the required permissions.                      |
| Configuration           | Result-affecting session settings must remain compatible.                   |
| Micro-partition changes | Physical rewrites can invalidate reuse eligibility.                         |
| External functions      | Queries invoking external functions are excluded from normal result reuse.  |
| Hybrid tables           | Queries selecting from hybrid tables are excluded.                          |
| SHOW statements         | The executing role must match the role that originally produced the result. |

Matching SQL alone is insufficient: it must resolve to the same intended objects/result semantics, with valid data, result-affecting settings and required authorization. Do not infer that another user’s RESULT_SCAN permissions equal automatic SELECT result-reuse permissions. Eligibility is not a cache-hit guarantee.

[data-warehouse-diagram:sf-cache-eligibility]

### Production consideration

BI tools frequently generate SQL dynamically. Changing aliases, formatting, literals, or time-dependent filters can reduce the result-cache hit rate.

Therefore, standardizing frequently executed SQL templates can improve reuse, provided that doing so does not compromise correctness or freshness.

## 4. What is the virtual warehouse data cache?

The virtual warehouse data cache stores previously accessed table data on the local disks of warehouse compute resources.

It is also commonly called the **local disk cache** or **warehouse cache**.

Unlike the persisted result cache, it does not store only the final output of a query. It caches table data that can be reused by subsequent queries, including queries with different SQL text.

### 4.1 How does the warehouse cache work?

### Cold cache versus warm cache

[data-warehouse-diagram:sf-cache-cold-warm]

Previously fetched table data can be read locally while available on the active compute cluster. Different queries can reuse overlapping cached input while still doing their own computation.

The conceptual execution process is as follows:

1. Snowflake determines the required micro-partitions and columns.
2. Warehouse compute resources check their local cache.
3. Available cached data is read locally.
4. Missing data is fetched from shared storage.
5. Fetched data can populate the warehouse cache.
6. Query processing continues normally.

### 4.2 Example with different queries

Disable persisted result caching to isolate warehouse-cache behavior.

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

Execute Query 1:

```sql
SELECT
    region,
    SUM(order_amount)
FROM orders
WHERE order_date = '2026-12-01'
GROUP BY region;
```

Now execute Query 2:

```sql
SELECT
    region,
    AVG(order_amount)
FROM orders
WHERE order_date = '2026-12-01'
GROUP BY region;
```

The queries perform different aggregations, so they cannot share the same final result.

However, both access the same date range and columns.

Query 2 can benefit from the table data cached during Query 1.

| Operation                    | Query 1         | Query 2                 |
| ---------------------------- | --------------- | ----------------------- |
| Read required table data     | Remote storage  | Potentially local cache |
| Calculate aggregation        | SUM             | AVG                     |
| Execute query                | Yes             | Yes                     |
| Reuse previous final result  | No              | No                      |
| Benefit from warehouse cache | Limited if cold | Potentially high        |

### 4.3 What determines warehouse cache effectiveness?

Warehouse-cache performance depends on the following factors.

| Factor             | Impact                                                                       |
| ------------------ | ---------------------------------------------------------------------------- |
| Warehouse size     | Larger warehouses generally provide greater cache capacity.                  |
| Query similarity   | Queries accessing overlapping data benefit more.                             |
| Working-set size   | Repeatedly accessed data should ideally fit within available cache capacity. |
| Warehouse uptime   | Frequent suspension destroys locality.                                       |
| Workload diversity | Unrelated scans may displace useful cached data.                             |
| Cluster allocation | Different compute clusters may have different cached data.                   |
| Data modifications | Newly created micro-partitions may require remote reads.                     |

Snowflake manages cache population and eviction internally. Administrators do not normally specify which individual micro-partitions must remain cached.

### 4.4 Does warehouse caching eliminate compute costs?

No.

Even if all required table data is available locally, the warehouse must still execute operations such as joins, aggregations, filtering, sorting, and window functions.

Warehouse caching reduces storage-read overhead and can shorten execution time. It does not eliminate warehouse usage.

This distinction is important for cost optimization:

- **Result cache:** Avoids warehouse query execution.
- **Warehouse cache:** Makes warehouse query execution potentially faster.

Faster execution does not automatically imply proportional credit savings if active runtime/size/cluster count stay unchanged. Evaluate reduced runtime, earlier suspension, avoided scale-out or higher useful throughput rather than treating a cache percentage as a billing discount.

[data-warehouse-diagram:sf-cache-execution-cost]

## 5. How does Snowflake use metadata to avoid unnecessary scans?

Snowflake maintains rich metadata about tables and micro-partitions.

This metadata helps the query optimizer determine which data must be accessed and whether certain queries can be answered without reading table data at all.

### 5.1 Micro-partition metadata

Snowflake automatically maintains information such as:

- Minimum and maximum column values.
- Number of distinct values.
- Row-count information.
- Additional statistics used for optimization.
- Micro-partition organization and clustering information.

This metadata is maintained by Snowflake without requiring users to manually create traditional indexes for standard tables.

### 5.2 Micro-partition pruning example

Suppose the `orders` table contains these micro-partitions.

| Micro-partition | Minimum order date | Maximum order date | Records   |
| --------------- | ------------------ | ------------------ | --------- |
| MP1             | December 1         | December 3         | 1 million |
| MP2             | December 4         | December 6         | 1 million |
| MP3             | December 7         | December 9         | 1 million |
| MP4             | December 10        | December 12        | 1 million |
| MP5             | December 13        | December 15        | 1 million |
| MP6             | December 16        | December 18        | 1 million |

Execute:

```sql
SELECT SUM(order_amount)
FROM orders
WHERE order_date = '2026-12-11';
```

Snowflake can use the date-range metadata to identify MP4 as the only candidate requiring a scan.

[data-warehouse-diagram:sf-cache-pruning]

With the stated non-overlapping date ranges, December 11, 2026 falls only in MP4 (December 10–12). One of six partitions is a candidate and five can be skipped: approximately 83.3% pruning. Other layouts/predicates require actual scan verification.

Notice that Snowflake does not need to read all six micro-partitions to determine whether they contain relevant records.

It makes that decision using metadata.

This optimization works even if:

- The query has never been executed before.
- The warehouse cache is empty.
- Persisted result caching is disabled.
- The warehouse has recently resumed.

### 5.3 Metadata-only query execution

Certain simple queries can potentially be answered entirely from metadata.

For example:

```sql
SELECT COUNT(*)
FROM orders;
```

Suppose Snowflake has exact row-count information for the table's current micro-partitions.

| Micro-partition | Row count     |
| --------------- | ------------- |
| MP1             | 1,000,000     |
| MP2             | 1,000,000     |
| MP3             | 1,000,000     |
| MP4             | 1,000,000     |
| MP5             | 1,000,000     |
| MP6             | 1,000,000     |
| **Total**       | **6,000,000** |

For this eligible six-partition example, row counts total six million without reading the actual records. Normal metadata-based pruning remains useful even when a count cannot be answered entirely from metadata.

[data-warehouse-diagram:sf-cache-metadata]

Snowflake identifies such execution in Query Profile as a **Metadata-based Result**, which is distinct from **Query Result Reuse**.

MIN/MAX may also benefit where an exact answer follows from supported metadata. A fast zero-byte scan alone does not establish how the answer was produced; use the reported Metadata-based Result or Query Result Reuse profile and query context.

However, do not assume every `COUNT(*)`, `MIN()`, or `MAX()` query is metadata-only. Filters, joins, security policies, table types, and other query semantics can require actual execution.

For example:

```sql
SELECT COUNT(*)
FROM orders
WHERE order_amount > 5000;
```

Minimum and maximum values alone may not tell Snowflake exactly how many records satisfy this condition.

It may prune some micro-partitions but still need to scan others.

### 5.4 Metadata optimization versus result caching

| Scenario                         | Result cache                | Metadata optimization                 |
| -------------------------------- | --------------------------- | ------------------------------------- |
| First-time query                 | No previous result to reuse | Available                             |
| Repeated query                   | Potentially available       | Available                             |
| Underlying data changes          | May invalidate result       | Metadata reflects current table state |
| Warehouse suspended              | Retained while eligible     | Remains available                     |
| Stores final query output        | Yes                         | No                                    |
| Supports micro-partition pruning | No                          | Yes                                   |

**Metadata optimization is one of the reasons Snowflake can execute certain new queries extremely quickly, even without a warm warehouse.**

## 6. What happens to each type of cache when a warehouse is suspended?

When a virtual warehouse is suspended, its compute resources are released. Its local data cache is consequently lost.

However, persisted query results and table metadata are managed independently of those compute resources.

### Impact of warehouse suspension

[data-warehouse-diagram:sf-cache-suspension]

### 6.1 Result cache after suspension

Consider:

```sql
USE WAREHOUSE analytics_wh;

SELECT SUM(order_amount)
FROM orders;
```

Now suspend the warehouse:

```sql
ALTER WAREHOUSE analytics_wh SUSPEND;
```

Submit the identical query again:

```sql
SELECT SUM(order_amount)
FROM orders;
```

If the persisted result remains eligible, Snowflake can return it without needing to resume the warehouse for query execution.

### 6.2 Warehouse data cache after suspension

Suppose the warehouse previously cached 100 GB of frequently accessed table data.

After suspension, that local cache is lost.

When the warehouse resumes, queries requiring actual execution must rebuild the cache through subsequent data access.

Therefore, the initial queries after resumption may experience slower performance than queries running on an already warm warehouse.

### 6.3 Metadata after suspension

Metadata is not tied to the lifecycle of a particular warehouse.

Micro-partition pruning and eligible metadata-only operations continue to work independently of warehouse suspension.

### 6.4 Production implications for auto-suspend

Different workloads require different auto-suspend strategies.

| Workload                        | Illustrative auto-suspend starting point | Reason                                          |
| ------------------------------- | ---------------------------------------- | ----------------------------------------------- |
| Scheduled ETL                   | 60 seconds                               | Minimize idle compute after jobs finish.        |
| Airflow batch processing        | 60–120 seconds                           | Allow short gaps between related stages.        |
| Data science                    | 300 seconds                              | Balance intermittent activity and idle cost.    |
| BI dashboards                   | 600 seconds                              | Preserve data locality across frequent queries. |
| Continuous interactive workload | Longer, workload-dependent               | Prioritize stable response times.               |

Example:

```sql
ALTER WAREHOUSE etl_wh
SET AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;
```

```sql
ALTER WAREHOUSE bi_wh
SET AUTO_SUSPEND = 600
    AUTO_RESUME = TRUE;
```

Snowflake's general cache guidance favors short idle windows for task-oriented workloads and longer windows for frequently repeated BI queries.

These are workload-specific starting points, not universal defaults or a precise suspension schedule. AUTO_SUSPEND is an inactivity timeout in seconds; the standard-warehouse background check can introduce timing variation. Zero/NULL means no automatic suspension, not immediate suspension. Task-oriented immediate suspension requires an appropriate explicit/orchestrated lifecycle, rather than AUTO_SUSPEND = 0. See [warehouse cache guidance](https://docs.snowflake.com/en/user-guide/performance-query-warehouse-cache) and [AUTO_SUSPEND semantics](https://docs.snowflake.com/en/sql-reference/sql/alter-warehouse).

[data-warehouse-diagram:sf-cache-auto-suspend]

### 6.5 Cost versus cache retention

Suppose a warehouse executes one query every 30 minutes.

If auto-suspend is set to 10 minutes, the warehouse remains idle and billable for 10 minutes after each query, but it still suspends before the next query arrives.

Consequently, you pay for the idle period without preserving the cache until the next execution.

[data-warehouse-diagram:sf-cache-tradeoff]

Worked Gen1 single-cluster example: query starts every 30 minutes, executes 30 seconds, and has a 600-second idle timeout. There are 48 starts per day; each modeled active interval is 630 seconds. Total uptime = 48 × 630 / 3,600 = **8.40 hours** and four credits/hour gives **33.60 credits/day**, or **35%** of the 96-credit always-on baseline. Since each active interval exceeds the 60-second resume minimum, that minimum adds nothing in this example.

The warehouse still suspends well before the next start, so the local cache is lost despite the ten-minute idle charge. This simplified model assumes evenly spaced starts, no overlap, exact suspension, no provisioning/retries and a 60-second minimum per resume. Actual metering differs with runtime/timing and services. Conceptual immediate suspension is not SQL AUTO_SUSPEND = 0.

The objective is not to maximize cache retention at any cost. It is to achieve the required performance SLA at the lowest reasonable credit consumption.

## 7. Can cached results be reused across different warehouses?

**Yes, persisted query results can be reused across warehouses within the same Snowflake account, subject to result eligibility and access permissions. However, local warehouse data caches are not shared between independent warehouses.**

### 7.1 Example

Assume the organization has etl_wh, bi_wh and ds_wh.

[data-warehouse-diagram:sf-cache-sharing]

First, execute:

```sql
USE WAREHOUSE etl_wh;

SELECT SUM(order_amount)
FROM analytics.public.orders;
```

Then switch warehouses:

```sql
USE WAREHOUSE bi_wh;

SELECT SUM(order_amount)
FROM analytics.public.orders;
```

The second query can reuse the persisted result generated by the first query.

Now consider:

```sql
USE WAREHOUSE ds_wh;

SELECT AVG(order_amount)
FROM analytics.public.orders;
```

This is a different computation.

It cannot reuse the previous `SUM()` result. Additionally, `ds_wh` cannot directly access the local disk cache belonging to `etl_wh`.

It must rely on its own cache or read the required data from shared storage.

### 7.2 Cache sharing comparison

| Scenario                                | Result cache reuse       | Local data cache reuse            |
| --------------------------------------- | ------------------------ | --------------------------------- |
| Same query, same warehouse              | Possible                 | Possible if execution is required |
| Different query, same warehouse         | Generally no             | Possible                          |
| Same query, different warehouse         | Possible                 | No                                |
| Different query, different warehouse    | Generally no             | No                                |
| Same query after suspension             | Possible                 | No                                |
| Different authorized user               | Possible                 | Possible on the same warehouse    |
| Different independent Snowflake account | Not automatically shared | No                                |

### 7.3 Multi-cluster warehouse considerations

A multi-cluster warehouse contains multiple independent compute clusters.

Each cluster maintains its own local cache resources. A newly started cluster may not have the data locality established by an existing cluster.

Therefore, scaling out to improve concurrency can introduce cold-cache execution for queries routed to newly provisioned clusters.

This is a trade-off between concurrency and locality. Do not assume a warm cluster’s cache is automatically copied to a new cluster or that routing guarantees the same locality on every execution.

[data-warehouse-diagram:sf-cache-clusters]

### 7.4 Production design consideration

Workload isolation improves resource predictability, but excessive warehouse fragmentation can reduce cache reuse.

For example, creating ten separate warehouses for ten teams accessing identical datasets may result in repeated remote reads across independent caches.

A better design is to group workloads that have similar data-access patterns and compatible resource requirements, while separating workloads that require independent SLAs, cost attribution, or resource isolation.

## 8. How would you benchmark a query without relying on caching?

Benchmarking Snowflake queries without accounting for cache behavior can produce misleading results.

For example, suppose you are evaluating whether increasing a warehouse from Medium to Large improves performance.

| Test       | Warehouse | Execution time |
| ---------- | --------- | -------------- |
| First run  | Medium    | 60 seconds     |
| Second run | Large     | 0.4 seconds    |

You might incorrectly conclude that doubling the warehouse size improved performance by 150 times.

In reality, the second query may have reused the persisted result.

A proper benchmark must distinguish three execution scenarios.

[data-warehouse-diagram:sf-cache-benchmark]

| Benchmark         | Result cache | Warehouse cache      | Purpose                                      |
| ----------------- | ------------ | -------------------- | -------------------------------------------- |
| Cold-cache test   | Disabled     | Cold                 | Measure execution with remote storage access |
| Warm-cache test   | Disabled     | Warm                 | Measure normal repeated workload performance |
| Result-cache test | Enabled      | Irrelevant for a hit | Measure persisted-result retrieval           |

### 8.1 Step 1: Create an isolated benchmark warehouse

Avoid modifying or suspending a production warehouse for testing.

```sql
CREATE WAREHOUSE IF NOT EXISTS benchmark_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    WAREHOUSE_TYPE = 'STANDARD'
    AUTO_SUSPEND = 600
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE
    ENABLE_QUERY_ACCELERATION = FALSE;
```

Use it for the benchmark:

```sql
USE WAREHOUSE benchmark_wh;
```

A dedicated warehouse isolates intended compute load, but IF NOT EXISTS leaves an existing object’s settings unchanged. Inspect actual generation/type, size, cluster count, QAS, Optima and workload access before assuming the CREATE snippet established the baseline. Do not claim complete removal of all platform-level optimization or remote-storage effects.

### 8.2 Step 2: Disable persisted result caching

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

This forces ordinary queries to avoid automatic persisted-result reuse.

However, the warehouse data cache and metadata optimizations remain available.

**This command alone does not produce a cold-cache benchmark.**

[data-warehouse-diagram:sf-cache-cache-modes]

### 8.3 Step 3: Clear the warehouse data cache

Suspend the dedicated warehouse:

```sql
ALTER WAREHOUSE benchmark_wh SUSPEND;
```

Verify that suspension has completed:

```sql
SHOW WAREHOUSES LIKE 'BENCHMARK_WH';
```

Once the warehouse is fully suspended, resume it:

```sql
ALTER WAREHOUSE benchmark_wh RESUME;
```

For a standard warehouse, completing the suspend-resume cycle removes the previously established local data cache.

Snowflake does not expose a general-purpose session parameter to disable its local warehouse data cache.

### 8.4 Step 4: Execute the cold-cache query

Tag the query to simplify monitoring:

```sql
ALTER SESSION SET QUERY_TAG = 'BENCHMARK_COLD_MEDIUM';
```

Execute a representative analytical query:

```sql
SELECT
    customer_id,
    COUNT(*) AS total_orders,
    SUM(order_amount) AS total_amount
FROM analytics.public.orders
WHERE order_date >= '2026-01-01'
  AND order_date < '2026-12-01'
GROUP BY customer_id
HAVING SUM(order_amount) > 100000;
```

This query performs filtering, grouping, and aggregation, making it more representative of actual analytical execution than a simple metadata-eligible `COUNT(*)`.

### 8.5 Step 5: Execute the warm-cache query

Keep the warehouse running.

```sql
ALTER SESSION SET QUERY_TAG = 'BENCHMARK_WARM_MEDIUM';
```

Execute the identical analytical query again:

```sql
SELECT
    customer_id,
    COUNT(*) AS total_orders,
    SUM(order_amount) AS total_amount
FROM analytics.public.orders
WHERE order_date >= '2026-01-01'
  AND order_date < '2026-12-01'
GROUP BY customer_id
HAVING SUM(order_amount) > 100000;
```

Persisted-result reuse is still disabled, so Snowflake must perform the computation.

However, it can benefit from locally cached table data.

The difference can help assess locality under controlled conditions, but one cold/warm pair does not isolate every runtime variable or prove causation. Inspect the actual cache fraction, query profile, provisioning, queueing and stable workload state, then repeat. Changing QUERY_TAG here does not cause result reuse while USE_CACHED_RESULT remains FALSE.

### 8.6 Step 6: Compare different warehouse sizes

Resize the warehouse:

```sql
ALTER WAREHOUSE benchmark_wh
SET WAREHOUSE_SIZE = 'LARGE';
```

Repeat the same suspend-resume procedure to establish a comparable cold-cache state.

Then perform both cold-cache and warm-cache tests.

For a reliable comparison, keep the following variables consistent:

| Variable                  | Benchmark control                          |
| ------------------------- | ------------------------------------------ |
| SQL                       | Identical query text                       |
| Dataset                   | Unchanged data snapshot                    |
| Clustering                | Identical table organization               |
| Warehouse type            | Same generation and resource configuration |
| Result caching            | Disabled                                   |
| Concurrency               | Controlled and repeatable                  |
| Query acceleration        | Same configuration                         |
| Role and session settings | Identical                                  |
| Number of trials          | Multiple executions                        |
| Measurements              | Median and tail latency                    |

For meaningful p95 measurements, use substantially more executions than a simple three- or five-run test.

### 8.7 Illustrative benchmark results

### Cold-cache and warm-cache performance

[data-warehouse-diagram:sf-cache-performance]

Hypothetical cold/warm seconds: Small 100/70, Medium 60/35, Large 35/22, X-Large 25/18. These are illustrative, not measured Snowflake results.

Now compare approximate active execution credit consumption using standard Gen1 warehouse rates.

| Warehouse | Cold execution | Credits/hour | Execution credits |
| --------- | -------------- | ------------ | ----------------- |
| Small     | 100 sec        | 2            | 0.0556            |
| Medium    | 60 sec         | 4            | 0.0667            |
| Large     | 35 sec         | 8            | 0.0778            |
| X-Large   | 25 sec         | 16           | 0.1111            |

These figures represent execution-time estimates, not necessarily actual billed credits. Minimum resume charges, provisioning, and idle uptime must also be considered.

For a cold-execution target of 40 seconds, Large qualifies with lower modeled execution credits than X-Large. Include real resume minima and idle time: a 35-second Gen1 Large execution after a fresh resume has at least 60 seconds of resumed billing under the stated model, or 0.1333 credits before any extra idle time; X-Large has 0.2667. Warm-query targets are a different decision. Restore prior session/warehouse settings after the experiment, and use size-specific tags such as BENCHMARK_COLD_LARGE when changing size.

### 8.8 Can you disable metadata caching for benchmarking?

There is no general user-facing parameter equivalent to `USE_CACHED_RESULT` that disables Snowflake's normal metadata-based query optimization.

Metadata-based pruning is an inherent part of the architecture.

Therefore, a cold-cache benchmark means:

> Persisted-result reuse is disabled, and the warehouse's local data cache is cold, while normal metadata optimization remains active.

A benchmark should measure Snowflake's actual execution engine, including its normal pruning and optimizer behavior.

## 9. How would you measure caching effectiveness in production?

Snowflake provides graphical and SQL-based monitoring.

[data-warehouse-diagram:sf-cache-monitoring]

### 9.1 Using Query Profile

Navigate to Snowsight:

**Monitoring → Query History → Select a query → Query Profile**

Examine the relevant execution statistics.

| Metric or operator            | Interpretation                                |
| ----------------------------- | --------------------------------------------- |
| Percentage scanned from cache | Proportion of scanned data read locally       |
| Bytes scanned                 | Volume of table data processed                |
| Bytes read from result        | Data retrieved from a persisted result object |
| Partitions scanned            | Micro-partitions accessed                     |
| Partitions total              | Total relevant micro-partitions               |
| Execution time                | Time spent executing the query                |
| Compilation time              | Query compilation overhead                    |
| Query Result Reuse            | Indicates reuse of a previous result          |
| Metadata-based Result         | Indicates a metadata-only answer              |
| Remote disk I/O               | Helps identify remote-read bottlenecks        |

For individual scans, inspect that TableScan. BYTES_READ_FROM_RESULT can reflect persisted-result processing, including explicit result scans; it is not a universal automatic cache-hit flag. Conversely, zero table bytes/partitions can also mean metadata-only execution. Confirm the profile/operator and the actual query text.

### 9.2 Using QUERY_HISTORY

The following query helps compare benchmark executions:

```sql
SELECT
    query_id,
    query_tag,
    warehouse_id,
    warehouse_name,
    warehouse_size,
    cluster_number,

    total_elapsed_time / 1000.0
        AS elapsed_seconds,

    compilation_time / 1000.0
        AS compilation_seconds,

    execution_time / 1000.0
        AS execution_seconds,

    queued_provisioning_time / 1000.0
        AS provisioning_seconds,

    bytes_scanned,

    ROUND(
        percentage_scanned_from_cache * 100, 2
    ) AS local_cache_pct,

    bytes_read_from_result,
    partitions_scanned,
    partitions_total,

    ROUND(
        100.0 * (
            1 - partitions_scanned
                / NULLIF(partitions_total, 0)
        ), 2
    ) AS pruning_pct,

    bytes_spilled_to_local_storage,
    bytes_spilled_to_remote_storage

FROM snowflake.account_usage.query_history

WHERE start_time >= DATEADD(
    'day', -1, CURRENT_TIMESTAMP()
)
AND STARTSWITH(query_tag, 'BENCHMARK_')
AND UPPER(query_type) = 'SELECT'

ORDER BY start_time DESC;
```

`PERCENTAGE_SCANNED_FROM_CACHE` is represented as a fraction between zero and one, so multiplying by 100 converts it into a percentage.

Account Usage history has latency. Use supported immediate history interfaces for current investigations and exact recorded query IDs for a benchmark, rather than a loose tag alone. The SQL uses a literal BENCHMARK_ prefix and records warehouse/cluster identity. Different metric sources can account for bytes differently; compare like with like.

### 9.3 Interpreting the output

Suppose you observe the following results:

| Run            | Time    | Bytes scanned | Local cache | Partitions scanned |
| -------------- | ------- | ------------- | ----------- | ------------------ |
| Cold execution | 60 sec  | 100 GB        | 0%          | 2,000              |
| Warm execution | 35 sec  | 100 GB        | 90%         | 2,000              |
| Result reuse   | 0.3 sec | 0 GB          | N/A         | 0                  |
| Better pruning | 8 sec   | 5 GB          | 0%          | 100                |

Each row demonstrates a different performance mechanism.

The warm execution reads approximately 90% of its scanned data from local cache.

The result reuse avoids normal execution altogether.

The better-pruning query achieves excellent performance despite having no local-cache hits, because it reads significantly less data.

### 9.4 Calculate warehouse-level cache effectiveness

For production monitoring, calculate a byte-weighted cache hit rate rather than simply averaging the percentages of individual queries.

```sql
SELECT
    warehouse_id,
    warehouse_name,

    COUNT(*) AS query_count,

    ROUND(
        SUM(bytes_scanned) / POWER(1024, 3), 2
    ) AS total_gib_scanned,

    ROUND(
        SUM(
            bytes_scanned
            * percentage_scanned_from_cache
        ) / POWER(1024, 3), 2
    ) AS cached_gib_scanned,

    ROUND(
        100.0 *
        SUM(
            bytes_scanned
            * percentage_scanned_from_cache
        )
        / NULLIF(SUM(bytes_scanned), 0),
        2
    ) AS weighted_cache_pct

FROM snowflake.account_usage.query_history

WHERE start_time >= DATEADD(
    'day', -7, CURRENT_TIMESTAMP()
)
AND bytes_scanned > 0
AND percentage_scanned_from_cache IS NOT NULL

GROUP BY warehouse_id, warehouse_name

ORDER BY weighted_cache_pct DESC;
```

The weighted query groups by stable warehouse identity and readable name, labels binary byte totals as GiB, and includes only scan bytes with a known cache fraction. Report excluded unknown telemetry separately; NULL is not automatically a cache miss. Cluster-specific workloads can warrant separate grouping. The weighted result describes observed logical scan volume, not unique cached capacity or guaranteed storage-network savings.

[data-warehouse-diagram:sf-cache-weighted]

Why use a weighted average?

Consider two queries.

| Query   | Data scanned | Cache percentage | Cached data |
| ------- | ------------ | ---------------- | ----------- |
| Query A | 1 GB         | 100%             | 1 GB        |
| Query B | 99 GB        | 0%               | 0 GB        |

A simple average gives:

**Unweighted mean of per-query percentages = (100% + 0%) / 2 = 50%.**

But only 1 GB out of 100 GB was read from the cache.

The correct byte-weighted percentage is:

**Byte-weighted cache fraction = 1 GB / 100 GB × 100 = 1%.**

The weighted metric more accurately represents actual data-cache utilization.

### 9.5 Calculate pruning effectiveness

**Pruning percentage = (1 − partitions scanned / partitions total) × 100, for a nonzero total.**

Suppose a query accesses 500 out of 100,000 micro-partitions.

**For 500 scanned of 100,000: (1 − 500 / 100,000) × 100 = 99.5%.**

This represents excellent partition pruning for a selective query.

However, pruning effectiveness and cache effectiveness are independent metrics. A query can have excellent pruning but poor local-cache utilization, or vice versa.

Zero bytes alone is not proof of result reuse; a metadata-only query can produce the same observation. Conversely, a local-cache fraction of zero can coexist with excellent pruning.

[data-warehouse-diagram:sf-cache-pruning-cache]

## 10. Production scenario: Enterprise financial analytics platform

Consider a financial organization using Snowflake for loan analytics, transaction processing, reporting, and risk analysis.

Assume the following architecture:

[data-warehouse-diagram:sf-cache-enterprise]

Illustrative financial analytics architecture with workload-specific cache/suspension policy, governed access and separately maintained freshness contracts.

### 10.1 ETL warehouse

The ETL warehouse processes CDC records, performs MERGE operations, and transforms transaction data.

Characteristics:

- Frequent changes to underlying data.
- Large scans and transformations.
- Scheduled or event-driven workloads.
- Limited opportunities for persisted-result reuse.

The priority is efficient incremental processing, appropriate warehouse sizing, effective pruning, and minimal idle time.

### 10.2 BI warehouse

The BI warehouse serves dashboards displaying outstanding loan balances, delinquency rates, monthly revenue, and portfolio performance.

Characteristics:

- Frequently repeated query patterns.
- Many users accessing similar datasets.
- Low-latency requirements.
- Potential for both persisted-result and local data-cache reuse.

A longer auto-suspend timeout may improve the user experience by retaining frequently accessed data.

If the underlying tables are refreshed every five minutes, persisted-result reuse may be short-lived. Nevertheless, warehouse caching can remain effective for unchanged micro-partitions.

### 10.3 Risk analytics warehouse

The risk warehouse executes computationally intensive queries and models against large historical datasets.

Characteristics:

- Complex joins and window functions.
- Large intermediate results.
- High memory requirements.
- More diverse and ad hoc queries.

The primary performance priorities are suitable compute capacity, reducing unnecessary scans, avoiding spilling, and optimizing execution plans. Caching is useful but should not be the only optimization strategy.

### 10.4 Handling frequent CDC updates

Suppose the transaction table receives CDC updates every minute.

Result-cache effectiveness may decrease because relevant table data changes frequently.

However, micro-partition immutability means Snowflake can continue benefiting from cached data belonging to unchanged micro-partitions.

Frequent writes do not eliminate every form of caching. Automatic result eligibility depends on the contributing data and physical changes, while unchanged partition data may remain locally useful.

[data-warehouse-diagram:sf-cache-cdc]

For expensive, repeatedly computed metrics over frequently changing datasets, consider persisted aggregate tables, dynamic tables, or materialized views where applicable. These approaches introduce maintenance costs but can reduce dependence on temporary result-cache eligibility.

## 11. Common Snowflake caching misconceptions

| Misconception                                           | Correct understanding                                                              |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Suspending a warehouse clears every cache.              | It clears the local warehouse data cache, not persisted results or table metadata. |
| `USE_CACHED_RESULT = FALSE` disables all caching.       | It disables automatic persisted-result reuse only.                                 |
| A 100% local-cache hit means zero compute cost.         | Warehouse execution is still required.                                             |
| Different warehouses share local disk caches.           | Independent warehouses have independent local caches.                              |
| Result caching requires the original warehouse.         | Eligible results can be retrieved across warehouses.                               |
| Every `COUNT(*)` query scans the complete table.        | Eligible counts can be answered from metadata.                                     |
| Zero bytes scanned always indicates a result-cache hit. | Metadata-only execution can also produce zero table scans.                         |
| Logically identical SQL always reuses results.          | SQL-text differences can prevent reuse.                                            |
| Keeping warehouses running always saves money.          | Idle compute charges can outweigh caching benefits.                                |
| A single fast benchmark proves query optimization.      | The improvement may be caused by cache reuse rather than better execution.         |

## 12. Final comparison of Snowflake caching mechanisms

| Feature                          | Persisted result cache          | Warehouse data cache                        | Metadata optimization                   |
| -------------------------------- | ------------------------------- | ------------------------------------------- | --------------------------------------- |
| Associated layer                 | Cloud services-managed          | Compute                                     | Cloud services                          |
| Stores                           | Final query output              | Accessed table data                         | Table and partition statistics          |
| Avoids query execution           | Yes                             | No                                          | Sometimes                               |
| Avoids remote data reads         | Yes, on reuse                   | Yes, on cache hit                           | For pruned data                         |
| Requires identical SQL           | Typically yes                   | No                                          | No                                      |
| Survives warehouse suspension    | Yes, while eligible             | No                                          | Yes                                     |
| Shared across warehouses         | Yes, subject to eligibility     | No                                          | Available independently                 |
| User-configurable disable switch | Yes                             | No general switch                           | No general switch                       |
| Retention                        | 24 hours, extendable to 31 days | Subject to warehouse lifecycle and eviction | System-managed                          |
| Main advantage                   | Avoid redundant computation     | Improve data-read performance               | Reduce data processing                  |
| Main limitation                  | Result eligibility              | Finite capacity and suspension              | Depends on metadata and query semantics |

## 13. Interview-ready answer

Snowflake uses three primary caching and optimization mechanisms: persisted query result caching, virtual warehouse data caching, and metadata-based optimization.

The persisted query result cache stores the final output of previously executed queries. If an eligible identical query is submitted again and the underlying data remains valid, Snowflake can return the previous result without executing the query on a virtual warehouse. The initial retention period is 24 hours and can be extended through reuse up to a maximum of 31 days.

The virtual warehouse data cache stores previously accessed table data on the local disks of compute resources. It can accelerate different queries accessing overlapping data, but query execution still requires compute resources. This cache is warehouse-specific and is lost when the warehouse is suspended.

Snowflake also maintains metadata about tables and micro-partitions, including column-value ranges and row-count information. This metadata supports partition pruning and allows certain simple queries to be answered without scanning table data.

Persisted results can be reused across different warehouses within the same account, subject to eligibility, whereas warehouse-local caches cannot be shared between independent warehouses.

To benchmark queries accurately, I would disable persisted-result reuse using `USE_CACHED_RESULT = FALSE`, suspend and resume a dedicated warehouse to establish a cold-cache state, execute multiple controlled tests, and compare cold-cache and warm-cache performance using Query Profile and `QUERY_HISTORY`.

**The key distinction is: result caching avoids computation, warehouse caching accelerates computation, and metadata optimization reduces the amount of data requiring computation.**

The examples have not been executed against a live Snowflake account. Performance, cache and cost examples are illustrative.
