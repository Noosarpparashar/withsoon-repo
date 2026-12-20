# What are clustering keys in Snowflake, and when should you use them?

A **clustering key** in Snowflake is a column, combination of columns, or expression that helps Snowflake organize table data across micro-partitions so that records with similar values are physically located closer together.

The primary objective of clustering is to improve **micro-partition pruning**, thereby reducing:

- The number of micro-partitions scanned.
- The amount of data read from storage.
- Query execution time.
- Compute resource consumption.
- Unnecessary I/O operations.

Unlike traditional relational databases, Snowflake does not require conventional indexes on standard analytical tables. Instead, it relies heavily on micro-partition metadata and physical data organization to optimize queries.

Clustering keys are particularly useful for **very large tables with selective, frequently executed queries whose natural clustering has degraded**.

Clustering introduces service charges and can retain rewritten historical storage. Evaluate the actual version’s billing model and realized workload benefits.

The examples are independent teaching scenarios, not a deployment script. Create/select the intended database/schema, table version and permissions before using a snippet. Bare CLUSTER BY fragments illustrate clauses for CREATE/ALTER TABLE. Later examples assume extra columns such as merchant_id or is_fraud that are not in the opening schema. CREATE TABLE examples are alternatives; clustering DDL can initiate chargeable work. Financial totals assume compatible currency/unit and complete tenant/source keys.

## 1. Why do we need clustering keys?

Snowflake automatically divides table data into immutable, compressed, columnar storage units called **micro-partitions**, typically containing 50–500 MB of uncompressed data.

Snowflake maintains metadata about these micro-partitions, including column value ranges, which helps the query optimizer eliminate unnecessary partitions.

Consider a financial transaction table:

```sql
CREATE TABLE transactions (
    transaction_id   NUMBER,
    customer_id      NUMBER,
    transaction_date DATE,
    transaction_ts   TIMESTAMP_NTZ,
    region           VARCHAR,
    transaction_type VARCHAR,
    amount           NUMBER(18,2)
);
```

Assume the table contains:

| Parameter        | Value              |
| ---------------- | ------------------ |
| Total records    | 10 billion         |
| Table size       | 20 TB              |
| Historical data  | 5 years            |
| Micro-partitions | 100,000            |
| Daily ingestion  | 10 million records |

A frequently executed query is:

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM transactions
WHERE transaction_date = '2026-12-01'
GROUP BY customer_id;
```

### Scenario A: Poorly clustered table

Transactions belonging to different dates are distributed randomly across micro-partitions.

[data-warehouse-diagram:sf-cluster-poor]

Five illustrative partitions each mix December 1–4 dates; a December 1 equality query cannot eliminate any of those five using date min/max alone.

Because the date ranges overlap, Snowflake cannot eliminate these micro-partitions based on their date metadata.

### Scenario B: Well-clustered table

Now define a clustering key:

```sql
ALTER TABLE transactions
CLUSTER BY (transaction_date);
```

As Snowflake reclusters the data, transactions with similar dates become physically grouped together.

[data-warehouse-diagram:sf-cluster-good]

In the simplified organized layout, one of five partitions is a candidate and four can be eliminated: 80% pruning. Defining the key does not imply instantaneous completion or guarantee that every date occupies exactly one partition.

The SQL query remains unchanged. The improvement comes from physical storage organization rather than application logic.

### Illustrative performance improvement

[data-warehouse-diagram:sf-cluster-benchmark]

Hypothetical 100,000-partition table: 90,000 scanned before (90%) versus 800 (0.8%) after. This is 112.5× fewer scanned partitions, not a predicted 112.5× runtime gain.

Clustering can also improve compression when columns contain correlated values.

## 2. What is natural clustering?

**Natural clustering is the physical organization of data that develops automatically from the order in which records are loaded into Snowflake.**

It does not require an explicitly defined clustering key.

### Example: Chronological transaction ingestion

Suppose a daily ETL pipeline loads transactions in chronological order.

| Batch   | Records    | Transaction date |
| ------- | ---------- | ---------------- |
| Batch 1 | 10 million | December 1       |
| Batch 2 | 10 million | December 2       |
| Batch 3 | 10 million | December 3       |
| Batch 4 | 10 million | December 4       |
| Batch 5 | 10 million | December 5       |

Snowflake may naturally create micro-partitions with narrow, chronological date ranges.

### Natural clustering through ingestion

[data-warehouse-diagram:sf-cluster-natural]

Daily December 1–5 batches may produce narrow corresponding date ranges; each batch can create many micro-partitions. This is a possible locality pattern, not a one-batch/one-partition rule.

A query filtering December 3 can already benefit from effective pruning without paying for explicit clustering maintenance.

```sql
SELECT SUM(amount)
FROM transactions
WHERE transaction_date = '2026-12-03';
```

### When does natural clustering work well?

| Workload                       | Natural clustering effectiveness     |
| ------------------------------ | ------------------------------------ |
| Append-only application logs   | High for ingestion-time filters      |
| Daily transaction ingestion    | High for chronological filters       |
| IoT sensor streams             | Generally high for ordered time data |
| Historical snapshots           | High when loaded by snapshot date    |
| Random historical updates      | Can degrade over time                |
| Frequent CDC MERGE operations  | Can degrade over time                |
| Unordered historical backfills | Potentially poor                     |

### How does natural clustering degrade?

Suppose a CDC pipeline receives late-arriving transactions:

```sql
INSERT INTO transactions
SELECT *
FROM late_arriving_transactions;
```

The incoming batch contains historical records from January, June, September and December.

New micro-partitions may now contain broad date ranges, overlapping existing micro-partitions.

Other operations that can degrade natural clustering include:

- Frequent updates to historical records.
- Randomly distributed inserts.
- Large historical backfills.
- Repeated `MERGE` operations.
- Parallel ingestion of data covering different periods.

**Production recommendation:** Always evaluate natural clustering before defining an explicit clustering key. If data is already organized in a way that matches query filters, additional clustering may deliver little benefit.

## 3. What are clustering depth and clustering overlap?

Snowflake provides clustering metrics to evaluate how well micro-partitions are organized with respect to particular columns or expressions.

The two principal metrics are:

- Clustering overlap.
- Clustering depth.

### 3.1 Clustering overlap

Clustering overlap measures how many other micro-partitions have intersecting value ranges with a given micro-partition for the selected clustering dimensions.

Consider these micro-partition metadata ranges:

| Micro-partition | Minimum customer ID | Maximum customer ID |
| --------------- | ------------------- | ------------------- |
| MP1             | 1                   | 100                 |
| MP2             | 50                  | 150                 |
| MP3             | 75                  | 200                 |
| MP4             | 201                 | 300                 |

### Overlapping micro-partition ranges

MP1 [1,100], MP2 [50,150] and MP3 [75,200] overlap; MP4 [201,300] does not overlap those ranges.

[data-warehouse-diagram:sf-cluster-overlap]

For this query:

```sql
SELECT *
FROM transactions
WHERE customer_id = 90;
```

Snowflake potentially needs to scan MP1, MP2 and MP3 because all three ranges contain 90.

MP4 can be pruned.

Higher overlap generally indicates poorer clustering and less effective pruning for queries on the selected dimension.

### 3.2 Clustering depth

Clustering depth describes the extent to which micro-partition value ranges are layered over one another for the specified clustering dimensions.

At customer ID 90 in the preceding example, the conceptual point-specific depth is three because three micro-partition ranges cover that value.

Snowflake reports an average depth across the relevant micro-partitions. It is not simply the partition count scanned by one query.

### Worked overlap example

At customer_id = 90, three of four illustrated ranges are candidates, so 25% can be pruned. Point-specific depth is three. This is not the system’s average-depth algorithm, and min/max candidacy does not prove that any matching row exists.

### Difference between clustering overlap and depth

| Parameter                  | Clustering overlap                       | Clustering depth               |
| -------------------------- | ---------------------------------------- | ------------------------------ |
| Measures                   | Intersection with other partition ranges | Degree of overlapping layers   |
| Metric                     | `average_overlaps`                       | `average_depth`                |
| Lower value                | Generally better                         | Generally better               |
| Ideal non-overlapping case | 0                                        | 1 for populated tables         |
| High value indicates       | Broad or intersecting ranges             | Greater clustering degradation |

### 3.3 What are constant micro-partitions?

A constant micro-partition has reached a state where further reclustering would not significantly improve its organization for the selected key.

A table with many constant micro-partitions may need less clustering work.

However, clustering depth and overlap should not be treated as absolute performance SLAs. Actual query pruning and execution statistics are more important.

For example, a table can have high clustering depth for `customer_id` but still perform extremely well for queries filtering `transaction_date`.

## 4. How do you check the clustering quality of a Snowflake table?

Snowflake provides system functions for inspecting clustering quality.

### 4.1 SYSTEM$CLUSTERING_INFORMATION

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'PROD_DB.PUBLIC.TRANSACTIONS',
    '(TRANSACTION_DATE)'
);
```

You can evaluate a candidate column even if no explicit clustering key exists.

An illustrative Clustering Classic output:

```json
{
  "cluster_by_keys": "LINEAR(TRANSACTION_DATE)",
  "version": "CLASSIC",
  "total_partition_count": 100000,
  "total_constant_partition_count": 12000,
  "average_overlaps": 85.4,
  "average_depth": 42.7,
  "partition_depth_histogram": {
    "00001": 12000,
    "00002": 3000,
    "00004": 5000,
    "00008": 10000,
    "00032": 20000,
    "00128": 50000
  }
}
```

| Field                            | Meaning                                          |
| -------------------------------- | ------------------------------------------------ |
| `cluster_by_keys`                | Columns or expressions being evaluated           |
| `version`                        | Clustering Classic or Optima                     |
| `total_partition_count`          | Number of micro-partitions                       |
| `total_constant_partition_count` | Partitions unlikely to benefit from reclustering |
| `average_overlaps`               | Average number of overlapping partitions         |
| `average_depth`                  | Average overlap depth                            |
| `partition_depth_histogram`      | Distribution of clustering depths                |
| `is_cluster_by_auto`             | Whether Snowflake selected the key               |

The constant-partition count and depth histogram are not available under Optima Clustering. Inspect version, supported fields and actual scans together. The shortened Classic JSON below uses a 128-depth bucket so its illustrated average is compatible with its histogram; it is not a captured response. See [clustering information fields](https://docs.snowflake.com/en/sql-reference/functions/system_clustering_information).

[data-warehouse-diagram:sf-cluster-metrics]

### 4.2 SYSTEM$CLUSTERING_DEPTH

```sql
SELECT SYSTEM$CLUSTERING_DEPTH(
    'PROD_DB.PUBLIC.TRANSACTIONS',
    '(TRANSACTION_DATE)'
);
```

Example result:

```text
42.7
```

Compare it against another candidate key:

```sql
SELECT SYSTEM$CLUSTERING_DEPTH(
    'PROD_DB.PUBLIC.TRANSACTIONS',
    '(REGION, TRANSACTION_DATE)'
);
```

This helps you understand how data is currently organized across different dimensions.

However, the candidate with the lowest depth is not necessarily the best clustering key. A naturally well-organized column might not appear in any important queries.

### 4.3 Extract clustering metrics programmatically

```sql
WITH clustering_stats AS (
    SELECT PARSE_JSON(
        SYSTEM$CLUSTERING_INFORMATION(
            'PROD_DB.PUBLIC.TRANSACTIONS',
            '(TRANSACTION_DATE)'
        )
    ) AS stats
)
SELECT
    stats:version::STRING AS clustering_version,
    stats:total_partition_count::NUMBER AS partitions,
    stats:average_depth::FLOAT AS avg_depth,
    stats:average_overlaps::FLOAT AS avg_overlaps,
    stats:is_cluster_by_auto::BOOLEAN AS is_auto_key
FROM clustering_stats;
```

In a production environment, you can schedule this query through an Airflow DAG or Snowflake Task and store historical metrics in a monitoring table.

## 5. How do you select a clustering key?

Selecting a clustering key is primarily a **workload-driven physical design decision**.

Do not select a column simply because it is a primary key, foreign key or frequently populated column.

### Step 1: Understand query access patterns

Suppose you have a 20 TB financial transaction table with the following workload:

| Query pattern              | Workload percentage |
| -------------------------- | ------------------- |
| Filter by transaction date | 45%                 |
| Filter by date and region  | 30%                 |
| Filter by customer ID      | 15%                 |
| Filter by transaction type | 5%                  |
| Full-table analysis        | 5%                  |

[data-warehouse-diagram:sf-cluster-workload]

The example workload shares sum to 100%: date 45%, date+region 30%, customer ID 15%, transaction type 5%, full table 5%. Date therefore participates in 75%, but frequency alone does not measure total cost or SLA importance.

Since 75% of queries filter by transaction date, it is an obvious candidate.

You could evaluate:

```sql
CLUSTER BY (transaction_date)
```

Or:

```sql
CLUSTER BY (region, transaction_date)
```

Or:

```sql
CLUSTER BY (transaction_date, region)
```

The correct choice depends on the selectivity, frequency, cardinality, ingestion patterns and business importance of each query.

### Step 2: Analyze historical query execution

```sql
SELECT
    query_parameterized_hash,
    query_parameterized_hash_version,
    COUNT(*) AS execution_count,
    AVG(execution_time) / 1000 AS avg_execution_seconds,
    SUM(bytes_scanned) / POWER(1024, 4) AS total_tib_scanned,
    SUM(partitions_scanned) AS partitions_scanned,
    SUM(partitions_total) AS partitions_total
FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
WHERE start_time >= DATEADD(DAY, -30, CURRENT_TIMESTAMP())
  AND UPPER(query_type) = 'SELECT'
  AND query_text ILIKE '%transactions%'
  AND UPPER(execution_status) = 'SUCCESS'
GROUP BY query_parameterized_hash, query_parameterized_hash_version
ORDER BY total_tib_scanned DESC;
```

This helps identify recurring, expensive query patterns. For precise table-level attribution, use access history or individual scan operators in Query Profile rather than relying entirely on query-text matching.

### Step 3: Prioritize selective filtering columns

A selective predicate returns a relatively small percentage of the table.

Good candidate:

```sql
SELECT *
FROM transactions
WHERE transaction_date = '2026-12-01';
```

Potentially poor candidate:

```sql
SELECT *
FROM transactions
WHERE transaction_type = 'PURCHASE';
```

If 90% of the records have `transaction_type = 'PURCHASE'`, clustering by that column will not significantly reduce scans for this query.

### Step 4: Consider frequently used join columns

Consider a frequent join:

```sql
SELECT
    c.customer_segment,
    SUM(t.amount)
FROM transactions t
JOIN customers c
    ON t.customer_id = c.customer_id
WHERE c.country = 'India'
GROUP BY c.customer_segment;
```

Clustering by `customer_id` might improve pruning when the join identifies a sufficiently selective set of customer IDs.

However, it does not guarantee that:

- Network shuffling will disappear.
- Both tables will be physically colocated on compute nodes.
- Snowflake will use a particular join algorithm.

Snowflake clustering is not equivalent to a Redshift distribution key.

### Step 5: Evaluate candidate clustering keys

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'PROD_DB.PUBLIC.TRANSACTIONS',
    '(TRANSACTION_DATE)'
);
```

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'PROD_DB.PUBLIC.TRANSACTIONS',
    '(TRANSACTION_DATE, REGION)'
);
```

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'PROD_DB.PUBLIC.TRANSACTIONS',
    '(CUSTOMER_ID)'
);
```

Candidate information describes the current layout relative to each expression; it is not a simulation of the final layout or a predicted query speedup. Compare real query selectivity, recurring cost and representative data before selecting a key.

### Step 6: Consider the order of clustering columns

The following two keys are different:

```sql
CLUSTER BY (region, transaction_date)
```

```sql
CLUSTER BY (transaction_date, region)
```

[data-warehouse-diagram:sf-cluster-key-order]

Conceptually, (region,date) groups India/USA/UK with dates inside each region, while (date,region) groups dates with regions inside each date. These are different physical-design candidates; neither guarantees sorted query output or a conventional B-tree prefix access rule.

Snowflake generally recommends ordering multiple clustering dimensions from lower to higher cardinality. However, actual workload requirements should be validated through benchmarking.

For example, if there are 20 regions and 1,825 transaction dates, `(region, transaction_date)` follows this general recommendation. But date-only queries might still perform better with a date-first key.

Snowflake generally recommends limiting a clustering key to three or four columns or expressions. This is a recommendation, not a universal hard limit.

## 6. How does column cardinality influence clustering?

**Cardinality refers to the number of distinct values in a column.**

For a table containing 10 billion records:

| Column             | Distinct values | Cardinality    |
| ------------------ | --------------- | -------------- |
| is_active          | 2               | Very low       |
| transaction_status | 5               | Very low       |
| region             | 20              | Low            |
| transaction_date   | 1,825           | Moderate       |
| merchant_id        | 50,000          | High           |
| customer_id        | 100 million     | Very high      |
| transaction_ts     | 8 billion       | Extremely high |
| transaction_id     | 10 billion      | Unique         |

Both extremely low and extremely high cardinality can create challenges.

### 6.1 Low-cardinality columns

Consider:

```sql
CLUSTER BY (is_active)
```

Suppose the table contains 100,000 micro-partitions and the values are evenly distributed.

[data-warehouse-diagram:sf-cluster-cardinality]

For an evenly split Boolean and roughly uniform row size, ideal grouping can still leave about half the table relevant to either value. Low depth is not sufficient when the selected value represents most records.

Filtering either value may still require scanning approximately half the table.

The clustering can be technically good while delivering limited pruning because the predicate itself is not selective.

#### Exception: Highly skewed low-cardinality columns

Suppose:

- `is_fraud = TRUE`: 0.01% of records.
- `is_fraud = FALSE`: 99.99% of records.

A query such as:

```sql
SELECT *
FROM transactions
WHERE is_fraud = TRUE;
```

could benefit substantially if fraudulent records are physically grouped.

Therefore, **cardinality alone is insufficient. Value distribution and query selectivity also matter.**

### 6.2 High-cardinality columns

Consider:

```sql
CLUSTER BY (transaction_id)
```

If almost every value is unique, maintaining this organization can be expensive under Clustering Classic, especially when new records arrive with randomly distributed identifiers.

The identifier may provide excellent pruning for individual records, but the workload might not justify maintaining that physical organization.

For highly selective point lookups, consider Snowflake's Search Optimization Service.

```sql
ALTER TABLE transactions
ADD SEARCH OPTIMIZATION ON EQUALITY(transaction_id);
```

Search optimization has its own maintenance and storage costs and edition requirements.

### 6.3 Reducing cardinality using expressions

Consider a timestamp:

```sql
CLUSTER BY (transaction_ts)
```

Nanosecond-level timestamps can have billions of distinct values.

If most queries filter by day, clustering at that granularity may be unnecessarily detailed.

Instead, use:

```sql
CLUSTER BY (TO_DATE(transaction_ts))
```

[data-warehouse-diagram:sf-cluster-granularity]

The timestamps 2026-12-01 09:15:23.123456789, 11:34:12.987654321 and 15:20:45.456789123 share the TO_DATE value 2026-12-01. This TIMESTAMP_NTZ example assumes an approved business-time interpretation; LTZ/TZ conversion can depend on time-zone semantics.

| Expression                   | Approximate distinct values over five years |
| ---------------------------- | ------------------------------------------- |
| Raw nanosecond timestamps    | Potentially billions                        |
| Timestamp truncated to hour  | 43,800                                      |
| Timestamp converted to date  | 1,825                                       |
| Timestamp truncated to month | 60                                          |
| Timestamp truncated to year  | 5                                           |

Choose the granularity according to the queries being executed.

For hourly analysis:

```sql
ALTER TABLE transactions
CLUSTER BY (DATE_TRUNC('HOUR', transaction_ts));
```

For daily analysis:

```sql
ALTER TABLE transactions
CLUSTER BY (TO_DATE(transaction_ts));
```

For monthly analysis:

```sql
ALTER TABLE transactions
CLUSTER BY (DATE_TRUNC('MONTH', transaction_ts));
```

### 6.4 Cardinality trade-offs

### Traditional clustering cardinality trade-off

Potential pruning benefit

Classic maintenance cost

[data-warehouse-diagram:sf-cluster-tradeoff]

Cardinality affects potential pruning and maintenance differently by version. The relationship is conceptual, not measured performance; use selectivity, data distribution, query frequency and actual billing to decide.

A useful clustering dimension should be granular enough to enable meaningful pruning but not unnecessarily detailed for the workload.

**Important 2026 update:** With Optima Clustering, maintenance billing is based on ingested data volume rather than the number of physical rewrite passes. This makes high-cardinality keys potentially more economical than they were under Clustering Classic. They should still be justified through query performance testing.

## 7. What is Automatic Clustering in Snowflake?

Automatic Clustering is a Snowflake-managed background service that maintains the physical organization of clustered tables.

Without such a service, engineers would need to periodically reorganize data manually, similar to maintaining the physical sort order in some traditional data warehouses.

Snowflake performs this maintenance using internally managed serverless resources.

### 7.1 How does Automatic Clustering work internally?

[data-warehouse-diagram:sf-cluster-maintenance]

Because micro-partitions are immutable, Snowflake cannot simply reorder individual records inside an existing micro-partition.

It creates replacement micro-partitions and updates the relevant table metadata. Older versions may remain accessible through Snowflake's data retention mechanisms.

### 7.2 Enabling Automatic Clustering

During table creation:

```sql
CREATE TABLE transactions (
    transaction_id NUMBER,
    customer_id NUMBER,
    transaction_date DATE,
    region VARCHAR,
    amount NUMBER(18,2)
)
CLUSTER BY (transaction_date);
```

For an existing table:

```sql
ALTER TABLE transactions
CLUSTER BY (transaction_date);
```

For an expression-based key:

```sql
ALTER TABLE transactions
CLUSTER BY (TO_DATE(transaction_ts));
```

Defining a key usually enables managed maintenance, but it can start asynchronously. A clone of a clustered table starts with Automatic Clustering suspended; inspect actual status. Changing the key can resume maintenance and trigger charges. See [Automatic Clustering lifecycle](https://docs.snowflake.com/en/user-guide/tables-auto-reclustering).

### 7.3 Checking Automatic Clustering status

```sql
SHOW TABLES LIKE 'TRANSACTIONS'
IN SCHEMA PROD_DB.PUBLIC;
```

Or:

```sql
SELECT
    table_schema,
    table_name,
    clustering_key,
    auto_clustering_on
FROM PROD_DB.INFORMATION_SCHEMA.TABLES
WHERE table_schema = 'PUBLIC'
  AND table_name = 'TRANSACTIONS';
```

### 7.4 Suspending Automatic Clustering

```sql
ALTER TABLE transactions
SUSPEND RECLUSTER;
```

This pauses background reclustering while retaining the key definition.

Existing physical organization is not removed, but future DML can gradually degrade it.

### 7.5 Resuming Automatic Clustering

```sql
ALTER TABLE transactions
RESUME RECLUSTER;
```

Accumulated changes may generate additional clustering activity or charges when maintenance resumes.

### 7.6 Changing a clustering key

```sql
ALTER TABLE transactions
CLUSTER BY (region, transaction_date);
```

Changing a key on a large table should be treated as a potentially expensive physical design change.

### 7.7 Dropping a clustering key

```sql
ALTER TABLE transactions
DROP CLUSTERING KEY;
```

Dropping the key stops future maintenance for that definition without immediately undoing the existing layout. Review policy, dependencies and rollback before changing a production key. Suspending your warehouse alone does not stop this independent service.

[data-warehouse-diagram:sf-cluster-lifecycle]

### 7.8 Does Automatic Clustering use my virtual warehouse?

No. Automatic Clustering uses Snowflake-managed resources.

For example:

| Component            | Compute responsibility                 |
| -------------------- | -------------------------------------- |
| ETL_WH               | Data ingestion and transformations     |
| BI_WH                | Dashboard queries                      |
| ANALYTICS_WH         | Ad hoc analytics                       |
| Automatic Clustering | Snowflake-managed serverless resources |

This means that suspending your ETL or BI warehouse does not necessarily stop clustering charges.

Automatic Clustering operates in the background without blocking normal DML as a maintenance requirement.

## 8. Clustering Classic vs. Optima Clustering — important 2026 update

Many Snowflake interview guides describe only the original Automatic Clustering architecture.

According to Snowflake's current documentation, starting **September 1, 2026**, newly clustered tables use Optima Clustering, while previously clustered tables continue using Clustering Classic.

Automatic clustering key selection reached GA on **December 4, 2026**. See the [release announcement](https://docs.snowflake.com/en/release-notes/2026/other/2026-12-04-optima-clustering-key-selection-ga).

[data-warehouse-diagram:sf-cluster-versions]

### 8.1 Clustering Classic versus Optima Clustering

| Feature                       | Clustering Classic              | Optima Clustering                                           |
| ----------------------------- | ------------------------------- | ----------------------------------------------------------- |
| Maintenance                   | Automatic                       | Automatic                                                   |
| Compute management            | Serverless                      | Serverless                                                  |
| Maintenance billing           | Compute consumption             | Uncompressed ingested data volume, subject to billing rules |
| High-cardinality keys         | Can be expensive                | Potentially more economical                                 |
| Workload-aware prioritization | Traditional clustering approach | Enhanced                                                    |
| Automatic key selection       | No                              | Supported                                                   |
| Clustering key data length    | First 5 bytes per key column    | Up to 1 KB across key columns                               |

### 8.2 Automatic key selection

Snowflake can now choose the clustering key based on observed workloads.

```sql
ALTER TABLE transactions
CLUSTER BY AUTO;
```

During table creation:

```sql
CREATE TABLE transactions (
    transaction_id NUMBER,
    transaction_date DATE,
    customer_id NUMBER,
    amount NUMBER(18,2)
)
CLUSTER BY AUTO;
```

Snowflake evaluates potential keys, learns from query execution patterns and applies a key when it estimates that the performance benefits justify the cost.

It may also decide not to apply a key.

For an existing explicitly clustered table, the current key must be dropped before enabling automatic selection:

```sql
ALTER TABLE transactions
DROP CLUSTERING KEY;

ALTER TABLE transactions
CLUSTER BY AUTO;
```

These operations should be evaluated carefully before changing an established production table.

### 8.3 Automatic Clustering vs. automatic key selection

These are two distinct concepts.

| Feature                 | Responsibility                                    |
| ----------------------- | ------------------------------------------------- |
| Micro-partitioning      | Automatically organizes data into storage units   |
| Natural clustering      | Results from existing data arrival patterns       |
| Automatic Clustering    | Automatically maintains clustering                |
| Automatic key selection | Automatically decides which clustering key to use |

Previously, engineers generally selected the clustering dimensions while Snowflake maintained them. With automatic key selection, Snowflake can handle both responsibilities.

Selection needs a representative workload and can decide not to choose a key. Current documentation distinguishes automatically selected workload-focused optimization from explicit-key behavior. Changing a Classic key does not itself migrate the table to Optima; CLUSTER BY AUTO uses Optima, with the required drop-first review when a key already exists. See [selection and migration behavior](https://docs.snowflake.com/en/user-guide/tables-auto-reclustering).

[data-warehouse-diagram:sf-cluster-auto-key]

## 9. Why can excessive clustering increase costs?

Clustering improves read efficiency at the expense of maintenance work.

This is a classic data engineering trade-off between **read optimization and write amplification**.

### 9.1 Initial clustering cost

Suppose an existing 50 TB table contains years of poorly organized data.

You execute:

```sql
ALTER TABLE transactions
CLUSTER BY (customer_id);
```

Snowflake might need to reorganize a substantial portion of the table.

Depending on the clustering version, this can introduce significant initial charges.

A common production mistake is enabling clustering on dozens of multi-terabyte tables simultaneously without estimating the initial cost.

### 9.2 Frequent DML and write amplification

Suppose existing micro-partitions contain these ranges:

[data-warehouse-diagram:sf-cluster-rewrite]

A small incoming change can require reorganizing substantially more existing data.

In a CDC-heavy pipeline, this can happen repeatedly as historical records are corrected.

The actual number of micro-partitions rewritten depends on Snowflake's internal optimization decisions.

### 9.3 Storage amplification

When new micro-partitions replace old ones, the original partitions may remain in storage due to Time Travel and Fail-safe.

[data-warehouse-diagram:sf-cluster-storage]

Ten TB active plus four TB of uniquely retained old physical partitions gives 14 TB in this simplified illustration. Do not sum the same physical partition more than once because multiple retention/clone references point to it.

The example assumes 4 TB of unique old micro-partitions remain retained. Actual storage depends on compression, retention settings, clone references and the amount of data rewritten.

This storage overhead can occur even when the logical number of records has not increased.

### 9.4 Frequently changing clustering keys

Consider these repeated changes:

```sql
ALTER TABLE transactions
CLUSTER BY (transaction_date);
```

```sql
ALTER TABLE transactions
CLUSTER BY (customer_id);
```

```sql
ALTER TABLE transactions
CLUSTER BY (region, merchant_id);
```

Each change potentially requires a new physical organization.

Changing clustering keys whenever an individual query performs poorly is not a sustainable production strategy.

### 9.5 Too many clustering columns

Consider:

```sql
CLUSTER BY (
    transaction_date,
    region,
    customer_id,
    merchant_id,
    transaction_type,
    transaction_status
);
```

This key attempts to optimize many access patterns simultaneously.

Potential problems include:

- Excessive combined cardinality.
- Reduced effectiveness of later clustering dimensions.
- Greater physical organization complexity.
- Limited improvements for queries that do not match useful key dimensions.
- Increased maintenance costs, particularly under Clustering Classic.

Snowflake clustering should not be treated like creating every possible index in an OLTP database.

### 9.6 Different billing models

For Clustering Classic, the recurring maintenance cost primarily depends on the compute resources consumed by clustering.

For explicitly selected keys under Optima Clustering:

**Explicit-key Optima cost model: uncompressed GB ingested × applicable rate/GB × overlap factor.**

Where:

- C = clustering cost.
- V = uncompressed GB ingested.
- R = applicable billing rate per GB.
- F = overlap factor, between zero and one.

Well-ordered incoming data may have a very low overlap factor. Updates that modify clustering key values can have an overlap factor near one.

For automatically selected Optima keys, the overlap factor is one, but Snowflake does not charge an initial clustering fee or for key experimentation. Billing starts after a key is selected and validated.

For explicit Optima keys, the overlap factor is the billable proportion requiring active organization, not a separate refund or a user-computed average_depth conversion. Automatically selected keys use their documented distinct billing rules. Suspension stops billing for newly ingested data while suspended, but resumption can incur catch-up for that interval. Verify current rates and table version; do not multiply physical rewrite volume by an assumed Classic rate for Optima. See [versioned clustering costs](https://docs.snowflake.com/en/user-guide/tables-auto-reclustering).

[data-warehouse-diagram:sf-cluster-billing]

## 10. How do you estimate clustering costs before enabling it?

Snowflake provides the following system function:

```sql
SELECT SYSTEM$ESTIMATE_AUTOMATIC_CLUSTERING_COSTS(
    'PROD_DB.PUBLIC.TRANSACTIONS',
    '(TRANSACTION_DATE, REGION)'
);
```

An illustrative Clustering Classic response:

```json
{
  "clusteringKey": "LINEAR(TRANSACTION_DATE, REGION)",
  "initial": {
    "unit": "Credits",
    "value": 300
  },
  "maintenance": {
    "unit": "Credits",
    "value": 20
  }
}
```

In this example:

| Cost component      | Estimated credits |
| ------------------- | ----------------- |
| Initial clustering  | 300               |
| Daily maintenance   | 20                |
| Monthly maintenance | 600               |
| First-month total   | 900               |

Maintenance estimates depend on available historical DML information. The estimation function is not an exact billing guarantee, and output varies according to the clustering version and available statistics.

### Evaluate return on investment

Suppose the workload has the following characteristics:

| Metric                           | Before      | After      |
| -------------------------------- | ----------- | ---------- |
| Average query duration           | 60 sec      | 12 sec     |
| Daily query executions           | 5,000       | 5,000      |
| Daily attributable query compute | 100 credits | 40 credits |
| Daily clustering maintenance     | 0 credits   | 20 credits |
| Combined daily cost              | 100 credits | 60 credits |

The estimated daily net saving is 40 credits.

Initial clustering cost is 300 credits.

**Hypothetical payback = 300 initial credits / 40 net credits saved per day = 7.5 days.**

### Worked clustering ROI

[data-warehouse-diagram:sf-cluster-roi]

Hypothetical stable daily workload: attributable query compute 100 → 40 credits, maintenance 20/day, initial 300. Combined recurring 60/day yields 40/day net savings, a 7.5-day initial payback, 900 credits net first month (30 days) and 14,300 net first year (365 days), after the one-time charge.

Exclude neither storage nor idle runtime in an actual evaluation. These figures assume representative attributable savings can be realized at the metered infrastructure level; a fixed always-running warehouse may retain the same base bill. Missing maintenance estimates are not a zero-cost assumption.

**Production consideration:** An 80% reduction in query execution time does not necessarily produce an 80% reduction in actual warehouse billing. Idle time, concurrency, warehouse suspension policies and minimum billing periods also influence total cost.

## 11. When should you avoid defining a clustering key?

[data-warehouse-diagram:sf-cluster-avoid]

### 11.1 Small tables

Suppose a dimension table contains 100,000 records.

```sql
SELECT *
FROM dim_country
WHERE country_code = 'IN';
```

If the entire table contains only a few micro-partitions, eliminating one or two partitions will not normally justify clustering maintenance.

Examples include:

- Country dimensions.
- Product categories.
- Configuration tables.
- Small reference datasets.

### 11.2 Tables with good natural clustering

Suppose a 10 TB event table is continuously populated in chronological order.

```sql
SELECT *
FROM events
WHERE event_date = CURRENT_DATE();
```

If the query already scans only 0.05% of micro-partitions, explicit clustering on `event_date` may provide negligible improvement.

Large table size alone does not justify clustering.

### 11.3 Tables with frequent random updates

Consider:

```sql
MERGE INTO customer_accounts t
USING cdc_updates s
ON t.account_id = s.account_id
WHEN MATCHED THEN
    UPDATE SET t.balance = s.balance;
```

The shown MERGE illustrates write patterns, not a complete replay-safe CDC implementation. It assumes compatible columns, one approved source row per complete account key and coordinated writers. Production pipelines need source-version ordering, equal-version conflict handling and rejection/audit recovery rather than blindly applying stale events. Random updates can create maintenance pressure, but measure actual version-specific cost.

Potential alternatives include batching CDC changes, separating hot and historical records, or reconsidering which columns are clustered.

### 11.4 Full-table scan workloads

```sql
SELECT SUM(amount)
FROM transactions;
```

This query generally needs data from all relevant micro-partitions.

Clustering does not eliminate partitions simply because they are well organized.

A pre-aggregated table or materialized view might be more appropriate.

### 11.5 Queries with unpredictable filtering patterns

Suppose users frequently filter on any of the following:

- Customer ID.
- Merchant ID.
- Date.
- Country.
- Device ID.
- Payment method.
- Transaction status.

A single clustering key cannot independently optimize every access dimension.

Consider specialized serving tables, search optimization or materialized views.

### 11.6 Rarely queried archival tables

Suppose a 100 TB archive is queried once every six months.

Even if clustering makes those queries substantially faster, the initial cost may outweigh the lifetime performance savings.

### 11.7 When the bottleneck is not data scanning

A query may be slow because of:

- Expensive joins.
- Incorrect join cardinality.
- Cartesian products.
- Local or remote disk spilling.
- Warehouse queuing.
- Complex UDF execution.
- Expensive aggregation.
- Network redistribution.

Clustering will not directly solve these problems unless it reduces the input data contributing to them.

### 11.8 Hybrid tables

Snowflake hybrid tables have a different storage architecture. They are organized by primary key and do not support defining conventional Snowflake clustering keys.

## 12. How would you monitor clustering in production?

### 12.1 Monitor clustering credit consumption

```sql
SELECT
    DATE_TRUNC('DAY', start_time) AS usage_date,
    table_id,
    database_name,
    schema_name,
    table_name,
    version,
    SUM(credits_used) AS credits_used,
    SUM(num_bytes_reclustered) / POWER(1024, 3)
        AS gib_reclustered,
    SUM(num_rows_reclustered) AS rows_reclustered
FROM SNOWFLAKE.ACCOUNT_USAGE.AUTOMATIC_CLUSTERING_HISTORY
WHERE start_time >= DATEADD(DAY, -30, CURRENT_TIMESTAMP())
GROUP BY 1, 2, 3, 4, 5, 6
ORDER BY usage_date DESC, credits_used DESC;
```

Important monitoring metrics:

| Metric             | Purpose                                  |
| ------------------ | ---------------------------------------- |
| Credits used       | Identify expensive clustering operations |
| Bytes reclustered  | Observe physical rewrite activity        |
| Rows reclustered   | Identify excessive reorganization        |
| Clustering version | Distinguish Classic and Optima           |
| Daily cost trend   | Detect abnormal maintenance costs        |

Clustering history can lag by up to three hours. It records repeated physical work, so row counts need not equal unique table rows. Group by stable TABLE_ID plus labels/version; distinguish GiB of rewrite activity from the applicable billing basis. Align time zones/windows and reconcile service credits plus relevant storage and warehouse metering without double counting. See [history fields](https://docs.snowflake.com/en/sql-reference/account-usage/automatic_clustering_history).

### 12.2 Monitor actual micro-partition pruning

```sql
SELECT
    query_id,
    warehouse_name,
    execution_time / 1000 AS execution_seconds,
    partitions_scanned,
    partitions_total,
    ROUND(
        100.0 * (
            1 - partitions_scanned /
                NULLIF(partitions_total, 0)
        ),
        2
    ) AS pruning_percentage,
    bytes_scanned / POWER(1024, 3) AS gib_scanned
FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
WHERE start_time >= DATEADD(DAY, -7, CURRENT_TIMESTAMP())
  AND UPPER(query_type) = 'SELECT'
  AND query_text ILIKE '%transactions%'
  AND UPPER(execution_status) = 'SUCCESS'
  AND partitions_total > 0
ORDER BY execution_seconds DESC;
```

The pruning percentage is:

**Pruning percentage = (1 − partitions scanned / total partitions) × 100, for a nonzero total.**

For queries involving multiple tables, these query-history values are query-level aggregates. Use individual `TableScan` operators in Query Profile to isolate the pruning effectiveness of a particular table.

### 12.3 Monitor clustering degradation over time

[data-warehouse-diagram:sf-cluster-degradation]

In this illustrative scenario:

- Day 1–3: Normal ingestion.
- Day 4–6: Historical backfill or heavy CDC activity increases overlap.
- Day 7–8: Reclustering improves the organization.
- Day 9: Clustering stabilizes.

Do not trigger an alert simply because depth exceeds a universal threshold such as 10. Establish baselines for each table and correlate changes with actual query performance.

### 12.4 Production monitoring architecture

[data-warehouse-diagram:sf-cluster-monitoring]

Example production alert conditions:

| Condition             | Example threshold                          |
| --------------------- | ------------------------------------------ |
| Clustering cost spike | More than 2× the historical daily average  |
| Scan amplification    | Partitions scanned increase by 3×          |
| Query degradation     | P95 execution time increases by 50%        |
| Clustering depth      | Sustained degradation relative to baseline |
| Maintenance ROI       | Recurring cost exceeds measured savings    |

These are example operational thresholds, not Snowflake defaults.

## 13. Clustering keys vs. other database optimization techniques

This is an important senior data engineer interview comparison.

| Feature                              | Snowflake clustering    | Redshift sort key                       | Redshift distribution key             | Traditional B-tree index              |
| ------------------------------------ | ----------------------- | --------------------------------------- | ------------------------------------- | ------------------------------------- |
| Primary objective                    | Micro-partition pruning | Block pruning and sort optimization     | Data distribution and join colocation | Efficient record lookup               |
| Physical data organization           | Yes                     | Yes                                     | Yes                                   | Generally separate index structure    |
| Additional lookup structure required | No                      | No                                      | No                                    | Yes                                   |
| Controls compute-node placement      | No                      | No                                      | Yes                                   | No                                    |
| Helps range queries                  | Yes                     | Yes                                     | Not directly                          | Yes                                   |
| Guarantees sorted query output       | No                      | No                                      | No                                    | No without appropriate query ordering |
| Maintenance                          | Snowflake-managed       | Automatic/manual maintenance mechanisms | Distribution maintenance              | Index maintenance                     |
| Enforces uniqueness                  | No                      | No                                      | No                                    | Only if defined as unique             |

### Snowflake clustering vs. Apache Iceberg partitioning

| Feature                          | Snowflake clustering       | Iceberg partitioning                       |
| -------------------------------- | -------------------------- | ------------------------------------------ |
| Storage unit                     | Micro-partition            | Data file                                  |
| Physical organization            | Clustering dimensions      | Partition transforms                       |
| Pruning                          | Micro-partition metadata   | Partition and file metadata                |
| Partition granularity management | Snowflake-managed          | Controlled through partition specification |
| Reorganization                   | Automatic Clustering       | Rewrite and compaction operations          |
| Example                          | `CLUSTER BY (TO_DATE(ts))` | `PARTITIONED BY (days(ts))`                |
| Maintenance responsibility       | Snowflake                  | Engine and platform-dependent              |

Both attempt to avoid reading irrelevant data, but they achieve this through different storage architectures.

## 14. Clustering vs. Search Optimization vs. Materialized Views

Snowflake provides multiple mechanisms for optimizing workloads.

Choosing the correct mechanism is more important than simply enabling clustering everywhere.

| Requirement                               | Preferred technique to evaluate |
| ----------------------------------------- | ------------------------------- |
| Large date-range queries                  | Clustering                      |
| Highly selective ID lookup                | Search Optimization             |
| Repeated expensive aggregation            | Materialized view               |
| Frequent date and region filters          | Composite clustering key        |
| Repeated identical query                  | Persisted query result reuse    |
| Compute-intensive operations              | Warehouse sizing                |
| High query concurrency                    | Multi-cluster warehouse         |
| Already efficient chronological ingestion | Natural clustering              |

### Example 1: Range query

```sql
SELECT SUM(amount)
FROM transactions
WHERE transaction_date BETWEEN
    '2026-01-01' AND '2026-01-07';
```

Evaluate:

```sql
CLUSTER BY (transaction_date)
```

### Example 2: Point lookup

```sql
SELECT *
FROM transactions
WHERE transaction_id = 987654321;
```

Evaluate:

```sql
ALTER TABLE transactions
ADD SEARCH OPTIMIZATION ON EQUALITY(transaction_id);
```

### Example 3: Repeated aggregation

```sql
SELECT
    transaction_date,
    region,
    SUM(amount)
FROM transactions
GROUP BY transaction_date, region;
```

Evaluate:

```sql
CREATE MATERIALIZED VIEW daily_region_sales AS
SELECT
    transaction_date,
    region,
    SUM(amount) AS total_amount
FROM transactions
GROUP BY transaction_date, region;
```

Each optimization has different maintenance costs and capabilities. In some cases, multiple techniques can coexist.

## 15. Real-world system design example: 100 TB financial data warehouse

Suppose you are designing a Snowflake warehouse for a financial services organization.

### Workload characteristics

| Table                 | Size  | Write pattern        | Primary query pattern |
| --------------------- | ----- | -------------------- | --------------------- |
| FACT_TRANSACTIONS     | 40 TB | Append + CDC         | Date and region       |
| FACT_ACCOUNT_BALANCES | 25 TB | Frequent updates     | Account lookup        |
| FACT_PAYMENT_EVENTS   | 20 TB | Chronological append | Event date            |
| FACT_AUDIT_LOGS       | 15 TB | Append-only          | Date-range search     |
| DIM_CUSTOMER          | 50 GB | Daily updates        | Customer lookup       |
| DIM_REGION            | 10 MB | Rare updates         | Reference join        |

### Proposed physical design

[data-warehouse-diagram:sf-cluster-enterprise]

The fact tables total 100 TB; customer/region dimensions add their separate small volumes. These are candidates to benchmark, not a mandate to cluster every large table.

Notice that we are not defining a clustering key on every large table.

### Transaction table

```sql
ALTER TABLE FACT_TRANSACTIONS
CLUSTER BY (region, transaction_date);
```

This is a reasonable candidate because queries frequently use both dimensions.

### Account balance table

```sql
ALTER TABLE FACT_ACCOUNT_BALANCES
ADD SEARCH OPTIMIZATION ON EQUALITY(account_id);
```

This should be benchmarked carefully because frequent updates may also make search optimization expensive.

### Payment events table

No explicit clustering initially.

The existing chronological ingestion might already deliver excellent pruning.

### Audit logs

No explicit clustering initially.

If historical backfills degrade pruning, evaluate:

```sql
ALTER TABLE FACT_AUDIT_LOGS
CLUSTER BY (TO_DATE(event_timestamp));
```

### Production rollout strategy

1. Analyze 30 days of representative query history.
2. Identify tables with expensive and selective scans.
3. Measure existing clustering depth and pruning efficiency.
4. Evaluate candidate clustering keys or automatic key selection.
5. Estimate initial and recurring maintenance costs.
6. Test against representative production data.
7. Benchmark before and after using the same warehouse configuration.
8. Enable clustering incrementally on high-value tables.
9. Monitor compute, storage, latency and maintenance costs.
10. Remove or revise optimizations that do not deliver sufficient benefits.

When benchmarking, disable persisted result reuse:

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

Also control for warehouse-local cache, concurrency, dataset size and warehouse configuration.

Compare equivalent results on a stable data snapshot under cold/warm locality, generation, QAS/Optima, concurrency, privileges and session settings. A clone may inherit a key while maintenance starts suspended; verify the intended feature state. Restore prior cache/query-tag/test settings after evaluation.

## 16. Decision framework: Should you define a clustering key?

[data-warehouse-diagram:sf-cluster-decision]

## 17. Common interview traps

| Question                                                  | Correct answer                                   |
| --------------------------------------------------------- | ------------------------------------------------ |
| Does every Snowflake table need a clustering key?         | No                                               |
| Does clustering create additional logical partitions?     | No, it reorganizes data across micro-partitions  |
| Can one table have multiple independent clustering keys?  | No, one key may contain multiple expressions     |
| Is a clustering key a primary key?                        | No                                               |
| Does clustering enforce uniqueness?                       | No                                               |
| Does clustering guarantee sorted query output?            | No, use `ORDER BY`                               |
| Is Automatic Clustering free?                             | No                                               |
| Does it use the BI virtual warehouse?                     | No                                               |
| Can you evaluate an unclustered table's clustering depth? | Yes                                              |
| Can you suspend clustering maintenance?                   | Yes                                              |
| Does dropping the key immediately unsort the table?       | No                                               |
| Is high cardinality always bad?                           | No, particularly with Optima Clustering          |
| Does clustering eliminate join shuffling?                 | Not necessarily                                  |
| Can Snowflake automatically select a clustering key?      | Yes, generally available since December 4, 2026  |
| Does a clustering depth of one guarantee fast queries?    | No                                               |
| Can clustering increase storage costs?                    | Yes, due to retained historical micro-partitions |

## 18. Final interview-ready answer

A clustering key in Snowflake defines one or more columns or expressions that guide the physical organization of records across micro-partitions. Its primary purpose is to improve micro-partition pruning, reduce unnecessary scans and improve query performance.

Snowflake naturally clusters data based on ingestion patterns. However, frequent updates, unordered inserts, CDC operations and historical backfills can increase micro-partition overlap and clustering depth, reducing pruning effectiveness.

I would select a clustering key based on table size, actual query patterns, predicate selectivity, column cardinality, ingestion behavior and maintenance costs. For example, a large financial transaction table frequently queried by date and region could benefit from a composite clustering key.

I would use `SYSTEM$CLUSTERING_INFORMATION`, Query History and Query Profile to evaluate existing clustering quality and actual pruning effectiveness before enabling clustering.

Snowflake maintains clustered tables through Automatic Clustering using managed serverless resources. Modern Snowflake also supports Optima Clustering and automatic clustering key selection, which provide a more autonomous optimization approach.

Clustering can introduce initial maintenance costs, recurring charges and additional historical storage consumption. Therefore, I would avoid clustering small tables, naturally well-clustered tables, rarely queried archives and tables where scanning is not the primary performance bottleneck.

**The ultimate objective is not to achieve the lowest possible clustering depth. It is to achieve the required query performance and business SLA at the lowest sustainable total cost.**

The examples have not been executed against a live Snowflake account. Performance and cost scenarios are illustrative.
