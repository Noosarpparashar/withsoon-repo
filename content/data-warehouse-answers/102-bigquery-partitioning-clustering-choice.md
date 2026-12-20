# How would you choose between partitioning and clustering in BigQuery?

Partitioning and clustering are two complementary storage optimization techniques in BigQuery that reduce the amount of data scanned during query execution, improve query performance, and optimize resource consumption.

- **Partitioning** divides a table into logical segments based on a partitioning column or ingestion time.
- **Clustering** organizes data within a table or partition into adaptively sized storage blocks based on selected clustering columns.
- **Partitioning + clustering** allows BigQuery to eliminate irrelevant partitions first and then prune unnecessary storage blocks within the remaining partitions.

In a production data warehouse, I would select these techniques based on query access patterns, data volume, cardinality, data distribution, retention requirements, ingestion patterns, and cost-performance trade-offs.

## 1. Partitioning vs. clustering

### Partitioning

[data-warehouse-diagram:bq-layout-partition-pruning]

Filtering on December 11 eliminates unrelated ordinary date partitions when the predicate supports partition pruning.

### Clustering

[data-warehouse-diagram:bq-layout-block-pruning]

Filtering on customer_id = 250 allows BigQuery to skip blocks that cannot contain that customer. Block ranges are illustrative.

| Feature                   | Partitioning                                   | Clustering                                              |
| ------------------------- | ---------------------------------------------- | ------------------------------------------------------- |
| Organization              | Logical partitions                             | Organized storage blocks                                |
| Pruning mechanism         | Partition pruning                              | Block pruning                                           |
| Number of columns         | One partitioning column, or ingestion time     | Up to four clustering columns                           |
| Supported columns         | Date/time or integer-range partitioning        | Supported scalar data types, including STRING and INT64 |
| Best suited for           | Date ranges, retention, bounded integer ranges | Selective filters and frequently accessed columns       |
| High-cardinality columns  | Can result in too many partitions              | Often beneficial                                        |
| Storage organization      | Explicit partition boundaries                  | Adaptive storage blocks                                 |
| Pre-query cost estimation | More predictable                               | Exact pruning benefit generally known after execution   |
| Maintenance               | Managed by BigQuery                            | Automatic reclustering                                  |
| Retention management      | Partition-level expiration                     | No clustering-based expiration                          |

### When would I choose partitioning?

I would choose partitioning when:

- Most queries filter on a date or timestamp.
- Data is regularly ingested or processed by date.
- Historical data needs to be automatically expired.
- Predictable query cost estimates are important.
- Incremental processing and historical backfills are frequent.

### When would I choose clustering?

I would choose clustering when:

- Queries frequently filter by customer ID, account ID, transaction ID, or other selective columns.
- The table contains high-cardinality columns.
- Partitioning would produce too many small partitions.
- Queries frequently filter using multiple columns.
- Aggregations may benefit from related values being stored together.

### Recommended partition and table sizes

Google recommends considering the following approximate thresholds:

| Data characteristic                   | Recommendation                              |
| ------------------------------------- | ------------------------------------------- |
| Table or partition smaller than 64 MB | Clustering may provide negligible benefits  |
| Table larger than 64 MB               | Clustering may be beneficial                |
| Average partition size below 10 GB    | Consider clustering or coarser partitioning |
| Average partition size above 10 GB    | Partitioning becomes a stronger candidate   |
| High-cardinality filtering            | Prefer clustering                           |
| Time-based retention requirements     | Prefer partitioning                         |

The [clustered-table guide](https://docs.cloud.google.com/bigquery/docs/clustered-tables) gives these approximate 64 MB and 10 GB considerations, the four-column limit and clustering-order behavior. These are design guidelines, not mandatory minimums. Even relatively small daily partitions can be justified by retention, incremental processing, or backfill requirements.

## 2. Can partitioning and clustering be used together?

**Yes. Combining partitioning and clustering is often the most effective design for large analytical fact tables.**

BigQuery first divides the table into partitions and then independently organizes the storage blocks within each partition according to the clustering columns.

### Example: Transaction table

```sql
CREATE TABLE finance.transactions (
    transaction_id STRING,
    customer_id INT64,
    merchant_id INT64,
    transaction_date DATE,
    transaction_ts TIMESTAMP,
    amount NUMERIC,
    country STRING,
    status STRING
)
PARTITION BY transaction_date
CLUSTER BY customer_id, merchant_id
OPTIONS (
    require_partition_filter = TRUE
);
```

The physical organization conceptually looks like this:

### Partitioning + clustering

[data-warehouse-diagram:bq-layout-combined]

Simple SUM(amount) examples assume one compatible currency. The production schema includes currency; retain that dimension or apply an approved conversion before combining amounts.

### Query execution

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM finance.transactions
WHERE transaction_date = DATE '2026-12-11'
  AND customer_id = 250
GROUP BY customer_id;
```

Internally:

1. BigQuery identifies the referenced table.
2. It evaluates the transaction date predicate.
3. It eliminates all unrelated date partitions.
4. It evaluates clustering metadata inside the selected partition.
5. It eliminates storage blocks that cannot contain customer 250.
6. It reads the required columns from the remaining blocks.
7. It performs the aggregation and returns the result.

### Potential performance improvement

Assume a transaction table contains 100 TB of logical data distributed uniformly across 1,000 daily partitions.

Each partition contains approximately 100 GB.

Suppose a customer-specific query reads only one day and clustering allows it to scan approximately 1% of that partition.

[data-warehouse-diagram:bq-layout-scan-reduction]

Hypothetical calculation using decimal TB and GB and equivalent column projection. Actual block pruning depends on data distribution, storage layout and predicates; byte reduction does not imply the same runtime improvement.

In on-demand pricing, reducing billed bytes can directly reduce query cost. Under capacity-based pricing, it can reduce slot consumption and improve workload throughput, although it does not necessarily reduce the committed capacity bill.

## 3. How would you partition a large transaction table?

Consider a financial organization processing banking, payment, or e-commerce transactions at scale.

### Workload assumptions

| Parameter                   | Value       |
| --------------------------- | ----------- |
| Transactions per day        | 100 million |
| Average logical record size | 500 bytes   |
| Daily data volume           | 50 GB       |
| Monthly data volume         | 1.5 TB      |
| Annual data volume          | 18.25 TB    |
| Data retention              | 5 years     |
| Approximate total data      | 91.25 TB    |
| Daily partitions            | 1,825       |

The most common query patterns are assumed to include:

- Daily transaction reporting.
- Monthly revenue calculation.
- Customer transaction history.
- Merchant settlement reporting.
- Fraud detection.
- Historical financial reconciliation.
- Regulatory reporting.

### Step 1: Select the partitioning column

I would evaluate the following candidates:

| Candidate        | Suitability                                    | Reason                                             |
| ---------------- | ---------------------------------------------- | -------------------------------------------------- |
| transaction_date | Excellent                                      | Matches business reporting and retention           |
| transaction_ts   | Good                                           | Supports time-based partition granularity          |
| ingestion_date   | Conditional                                    | Useful for ingestion audits and raw data           |
| customer_id      | Generally poor                                 | Too many customers or inefficient ranges           |
| transaction_id   | Poor                                           | Extremely high cardinality                         |
| country          | Not directly supported for STRING partitioning | Better candidate for clustering                    |
| status           | Not directly supported for STRING partitioning | Low cardinality; potentially useful for clustering |

My preferred partitioning column would be `transaction_date`, assuming most analytical workloads filter by the actual business transaction date.

### Step 2: Choose partition granularity

With 50 GB of incoming data per day:

[data-warehouse-diagram:bq-layout-granularity]

Five years is approximated as 1,825 days. Monthly volume uses a 30-day planning month; annual and retention volumes use 365 days/year.

| Granularity | Assessment                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------- |
| Hourly      | Too many relatively small partitions; exceeds the table partition limit for this retention period |
| Daily       | Good balance between pruning and metadata overhead                                                |
| Monthly     | Fewer partitions, but potentially excessive scanning for daily queries                            |
| Yearly      | Too coarse for frequent transaction analysis                                                      |

The [BigQuery quota documentation](https://docs.cloud.google.com/bigquery/quotas#partitioned_tables) lists a 10,000-partition per-table limit. The 43,800 hourly partitions in this five-year example exceed that limit.

**Recommended granularity: Daily partitioning.**

### Step 3: Create the production table

```sql
CREATE TABLE finance.transactions (
    transaction_id STRING NOT NULL,
    customer_id INT64,
    merchant_id INT64,
    transaction_date DATE NOT NULL,
    transaction_ts TIMESTAMP,
    ingestion_ts TIMESTAMP,
    amount NUMERIC,
    currency STRING,
    country STRING,
    payment_method STRING,
    status STRING
)
PARTITION BY transaction_date
CLUSTER BY customer_id, merchant_id
OPTIONS (
    require_partition_filter = TRUE,
    description = 'Curated financial transaction fact table'
);
```

If the organization's approved retention policy permits automatic expiration, it can be configured separately.

```sql
ALTER TABLE finance.transactions
SET OPTIONS (
    partition_expiration_days = 1825
);
```

Retention is an illustrative configuration, not a prescribed financial retention period. Confirm the approved policy and archive/restore coverage before enabling expiration. A fixed 1,825 days is not necessarily five calendar years. Expiration is calculated from the UTC partition boundary, not each record arrival; reducing it can delete eligible existing partitions and retained recovery bytes can remain billable.

### Step 4: Handle business date versus ingestion date

Suppose a transaction occurred on December 10 but arrived on December 12.

| Column           | Value                   |
| ---------------- | ----------------------- |
| transaction_date | 2026-12-10              |
| transaction_ts   | 2026-12-10 14:30:00 UTC |
| ingestion_ts     | 2026-12-12 08:15:00 UTC |

With transaction-date partitioning, the record belongs to the December 10 partition.

With ingestion-time partitioning, it belongs to the December 12 ingestion partition.

I would generally use different partitioning strategies for different data layers.

[data-warehouse-diagram:bq-layout-data-layers]

For multinational financial systems, explicitly define how business dates are derived from UTC timestamps, local time zones and accounting cutoffs. Ingestion-time partition assignment is based on BigQuery ingestion time by default; replay and explicit partition targeting need their own contract.

The repeated CREATE TABLE statements and layout clauses in this answer are alternative designs. Run a chosen design in an appropriate dataset; they are not a sequential deployment script. Clause-only snippets belong inside a complete CREATE TABLE statement.

## 4. Would you cluster by customer ID, transaction ID, or transaction date?

The correct clustering key depends on how the table is queried, not simply on which column has the highest cardinality.

### A. Clustering by customer ID

```sql
PARTITION BY transaction_date
CLUSTER BY customer_id
```

Best for:

- Customer transaction history.
- Customer-level spending analysis.
- Customer segmentation.
- Fraud investigations.
- Customer account statements.

Example:

```sql
SELECT
    transaction_id,
    transaction_date,
    amount,
    status
FROM finance.transactions
WHERE transaction_date BETWEEN
      DATE '2026-12-01' AND DATE '2026-12-31'
  AND customer_id = 123456;
```

BigQuery prunes unrelated dates and then eliminates irrelevant customer ID blocks within the selected partitions.

**Advantages:**

- Strong selectivity for customer-specific queries.
- Related customer records are stored closer together at block level.
- Can improve customer-level aggregations.
- Useful for repeated customer analytics.

**Disadvantages:**

- Merchant-only queries may receive limited benefit.
- Customers with exceptionally large transaction volumes may span many blocks.
- Customer history spanning multiple years still requires examining many partitions.

Customer ID is my default first clustering column when customer-centric analytics dominate the workload.

### B. Clustering by transaction ID

```sql
PARTITION BY transaction_date
CLUSTER BY transaction_id
```

Best for:

- Individual transaction searches.
- Payment dispute investigations.
- Transaction reconciliation.
- Duplicate transaction investigations.
- Transaction-level auditing.

```sql
SELECT *
FROM finance.transactions
WHERE transaction_date = DATE '2026-12-12'
  AND transaction_id = 'TXN_782923812';
```

Transaction IDs typically have very high cardinality, which can make clustering effective for selective lookups.

However, having a unique transaction ID does not automatically make it the best clustering key.

If only 2% of queries search by transaction ID, while 70% filter by customer ID, prioritizing transaction ID may optimize a relatively insignificant portion of the workload.

For frequent, highly selective transaction ID lookups, evaluate [search indexes](https://docs.cloud.google.com/bigquery/docs/search-index) for supported predicates and workloads. Index usage and latency are not guaranteed; evaluate an operational serving database for consistently low-latency application lookups.

### C. Clustering by transaction date

Suppose the table is already partitioned daily:

```sql
PARTITION BY transaction_date
CLUSTER BY transaction_date
```

This is generally redundant because every ordinary daily partition already contains a single transaction date.

The clustering column provides no meaningful additional differentiation within that partition.

However, the following design can be useful:

```sql
PARTITION BY DATE_TRUNC(transaction_date, MONTH)
CLUSTER BY transaction_date, customer_id
```

Here, monthly partitioning limits metadata overhead, while date clustering provides finer-grained pruning within each month.

Similarly:

```sql
PARTITION BY transaction_date
CLUSTER BY transaction_ts, customer_id
```

This may be useful for fraud detection or payment monitoring workloads that frequently query specific time windows within a day.

[data-warehouse-diagram:bq-layout-key-choice]

### Comparison

| Clustering column | Best workload                               | Priority in a customer-centric warehouse |
| ----------------- | ------------------------------------------- | ---------------------------------------- |
| customer_id       | Customer analytics                          | High                                     |
| merchant_id       | Merchant analytics                          | High if frequently queried               |
| transaction_id    | Individual transaction searches             | Medium                                   |
| transaction_date  | Finer date pruning within coarse partitions | Low with daily partitioning              |
| transaction_ts    | Intraday time-range analysis                | Workload-dependent                       |
| country           | Country-specific reporting                  | Workload-dependent                       |
| status            | Status-based filtering                      | Usually lower                            |

## 5. Why does the order of clustering columns matter?

BigQuery supports up to four clustering columns. Their order determines how the storage layout prioritizes values.

Consider:

```sql
CLUSTER BY customer_id, merchant_id, status
```

The data is organized primarily by `customer_id`, then by `merchant_id` within that ordering, and finally by `status`.

### Conceptual clustering order

[data-warehouse-diagram:bq-layout-column-order]

Filtering by customer 102 and merchant 20 aligns with the leading clustering columns. Actual storage blocks are adaptive and need not follow these exact boundaries.

Assuming an appropriate partition filter is also included:

| Query predicate                                                 | Expected clustering benefit           |
| --------------------------------------------------------------- | ------------------------------------- |
| `customer_id = 101`                                             | High                                  |
| `customer_id = 101 AND merchant_id = 20`                        | High                                  |
| `customer_id = 101 AND merchant_id = 20 AND status = 'SUCCESS'` | Potentially very high                 |
| `customer_id = 101 AND status = 'SUCCESS'`                      | Good, primarily from customer pruning |
| `merchant_id = 20`                                              | Less predictable                      |
| `status = 'SUCCESS'`                                            | Generally limited                     |

Filtering on leading clustering columns usually provides the strongest block pruning. Filtering only on later clustering columns can still provide some benefit, but it is less reliable.

Note that the order of predicates in the SQL `WHERE` clause does not need to match the clustering definition.

These predicates are logically equivalent:

```sql
WHERE customer_id = 101
  AND merchant_id = 20
```

```sql
WHERE merchant_id = 20
  AND customer_id = 101
```

It is the clustering column order in the table definition that matters.

## 6. How would you optimize a table used by multiple query patterns?

This is one of the most important production design considerations because a single physical table layout cannot be optimal for every workload.

### Step 1: Analyze actual query patterns

Assume the following workload distribution:

### Example transaction workload

| Query pattern | Frequency share |
| --- | --- |
| Customer history | 35% |
| Daily revenue reporting | 25% |
| Merchant settlement | 20% |
| Transaction lookup | 10% |
| Fraud investigation | 7% |
| Historical reporting | 3% |

I would not evaluate only query frequency. I would also consider:

- Bytes processed per query pattern.
- Total monthly slot consumption.
- Query execution latency.
- Business criticality and SLA.
- Filter selectivity.
- Query concurrency.
- Data freshness requirements.
- Ingestion and maintenance overhead.

For example, historical reporting might represent only 3% of queries but consume 60% of the total compute resources.

### Step 2: Optimize the primary fact table

Based on the example workload:

```sql
PARTITION BY transaction_date
CLUSTER BY customer_id, merchant_id
```

This primarily optimizes customer-centric workloads and queries involving both customers and merchants, while partitioning benefits date-based reports.

However, a merchant-only query might not achieve effective block pruning because `merchant_id` is the second clustering column.

### Step 3: Create workload-specific aggregate tables

For daily merchant settlements, there is no reason to repeatedly scan every individual transaction.

```sql
CREATE TABLE finance.merchant_daily_summary
PARTITION BY transaction_date
CLUSTER BY merchant_id
AS
SELECT
    transaction_date,
    merchant_id,
    currency,
    COUNT(*) AS transaction_count,
    SUM(amount) AS total_amount
FROM finance.transactions
WHERE transaction_date >= DATE '2026-01-01'
  AND transaction_date < DATE '2027-01-01'
  AND status = 'SUCCESS'
GROUP BY
    transaction_date,
    merchant_id,
    currency;
```

A merchant dashboard can query this summarized table instead.

```sql
SELECT
    transaction_date,
    currency,
    total_amount
FROM finance.merchant_daily_summary
WHERE merchant_id = 5001
  AND currency = 'INR'
  AND transaction_date BETWEEN
      DATE '2026-12-01' AND DATE '2026-12-31';
```

This can significantly reduce data scanning and aggregation overhead. The summary retains currency as a grouping dimension; the example dashboard reads INR amounts only. Apply a governed conversion policy before combining currencies. Daily aggregate totals also do not replace settlement-level detail when that grain is required.

In production, I would refresh affected partitions incrementally through scheduled queries, Dataform, Airflow, or another orchestration framework.

### Step 4: Evaluate materialized views

For frequently executed aggregations that meet materialized-view eligibility requirements, I would evaluate BigQuery materialized views.

```sql
CREATE MATERIALIZED VIEW finance.daily_revenue_mv
PARTITION BY transaction_date
AS
SELECT
    transaction_date,
    country,
    currency,
    COUNT(*) AS transaction_count,
    SUM(amount) AS total_revenue
FROM finance.transactions
WHERE transaction_date >= DATE '2026-01-01'
  AND transaction_date < DATE '2027-01-01'
GROUP BY
    transaction_date,
    country,
    currency;
```

Benefits include precomputed aggregations, automatic refresh, and potential automatic query rewriting for eligible queries.

[Materialized view documentation](https://docs.cloud.google.com/bigquery/docs/materialized-views-create) describes SQL eligibility and partition alignment. The example limits coverage to calendar 2026 with an explicit partition predicate; querying other dates needs the base table or another view. It illustrates transaction totals, not a complete recognized-revenue definition. Account for refresh costs, source mutations and smart-tuning eligibility; automatic query rewriting is conditional.

### Step 5: Create specialized access paths only when justified

[data-warehouse-diagram:bq-layout-access-paths]

This architecture avoids maintaining multiple full copies of the transaction table unless benchmarking demonstrates that replication is economically and operationally justified.

### Worked workload cost estimate

Assume 1,000 queries/month, 500 GiB billed per query, 95% less billed data after optimization, and an illustrative price of $6.25/TiB:

| Estimate | Calculation | Result |
| --- | --- | --- |
| Original monthly cost | 1,000 × 500 / 1,024 × $6.25 | $3,051.76 |
| Optimized monthly cost | Original unrounded cost × 5% | $152.59 |
| Annual savings | Unrounded monthly difference × 12 | $34,790.04 |

The price is a scenario assumption, not a universal regional tariff. This on-demand estimate excludes free allowances, billing minimums, storage, maintenance and ingestion. Use total_bytes_billed and the applicable rate for a real forecast; processed bytes and slot usage answer different questions.

## 7. What is the difference between table sharding and partitioning?

### Table sharding

Table sharding divides data across multiple independent tables, usually based on a date or naming convention.

```text
finance.transactions_20261201
finance.transactions_20261202
finance.transactions_20261203
finance.transactions_20261204
...
```

Each table maintains its own schema and metadata.

Queries spanning multiple dates use wildcard tables.

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM `finance.transactions_*`
WHERE _TABLE_SUFFIX BETWEEN '20261201' AND '20261231'
GROUP BY customer_id;
```

A qualifying constant `_TABLE_SUFFIX` filter limits the matching tables scanned.

### Table partitioning

A partitioned table is a single logical table containing multiple managed partitions.

```text
finance.transactions
    ├── Partition: 20261201
    ├── Partition: 20261202
    ├── Partition: 20261203
    └── Partition: 20261204
```

The equivalent query is simpler.

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM finance.transactions
WHERE transaction_date BETWEEN
      DATE '2026-12-01' AND DATE '2026-12-31'
GROUP BY customer_id;
```

[data-warehouse-diagram:bq-layout-sharding]

### Comparison

| Feature                 | Table sharding                     | Table partitioning        |
| ----------------------- | ---------------------------------- | ------------------------- |
| Logical structure       | Multiple independent tables        | One table                 |
| Schema management       | Per shard                          | Centralized               |
| Metadata overhead       | Higher                             | Lower                     |
| Query syntax            | Wildcard tables                    | Standard table            |
| Access management       | Potentially per table              | Centralized               |
| Pruning                 | Table suffix filtering             | Native partition pruning  |
| Schema evolution        | Multiple tables may need changes   | Single schema change      |
| Retention               | Delete or expire individual tables | Partition expiration      |
| Clustering              | Configured per shard               | Managed within partitions |
| Operational complexity  | Higher                             | Lower                     |
| BigQuery recommendation | Generally avoid                    | Preferred                 |

The [partitioned-table guide](https://docs.cloud.google.com/bigquery/docs/partitioned-tables) favors partitioning over date sharding to avoid repeated schema, metadata and permission-check overhead. Wildcard scans still require compatible shard schemas and eligible suffix predicates.

### When might separate tables still make sense?

Separate physical tables may be justified when datasets genuinely require different:

- Security or tenant isolation boundaries.
- Schemas.
- Retention policies.
- Ownership.
- Legal data residency requirements.
- Independent operational lifecycles.

Partitioning itself is not a security boundary.

### Migrating date-sharded tables

First verify the wildcard prefix and what _TABLE_SUFFIX actually contains. For a table named transactions_20261201, the prefix determines the suffix:

```text
Table name: finance.transactions_20261201

Wildcard: finance.transactions_2026*
_TABLE_SUFFIX: 1201 (not a complete YYYYMMDD date)

Wildcard: finance.transactions_*
_TABLE_SUFFIX: 20261201 (complete YYYYMMDD date)
```

Using transactions_2026* yields only 1201, not a full YYYYMMDD date, so parsing that suffix with the full-date format is incorrect. The following CTAS uses transactions_* so the suffix contains the entire date. The projected columns illustrate a reduced source schema; enumerate every required business, lineage and governance field for the actual migration:

```sql
CREATE TABLE finance.transactions_partitioned
PARTITION BY transaction_date
CLUSTER BY customer_id
AS
SELECT
    transaction_id,
    customer_id,
    merchant_id,
    PARSE_DATE('%Y%m%d', _TABLE_SUFFIX) AS transaction_date,
    amount,
    status
FROM `finance.transactions_*`
WHERE _TABLE_SUFFIX BETWEEN '20260101' AND '20261231';
```

This assumes that shard suffixes represent the business transaction date. If the existing records contain an authoritative transaction date column, I would prefer that column instead.

The [partitioned-table creation guide](https://docs.cloud.google.com/bigquery/docs/creating-partitioned-tables#convert_date-sharded_tables_into_ingestion-time_partitioned_tables) also describes bq partition for compatible shards. That conversion creates ingestion-time partitioning, whereas the CTAS above creates a business-date column partition. They are different designs.

## 8. How would you redesign an inefficiently partitioned table?

Consider a production table with the following problems:

| Parameter              | Existing design                              |
| ---------------------- | -------------------------------------------- |
| Total data volume      | 36.5 TB                                      |
| Retention              | 365 days                                     |
| Partitioning           | Hourly transaction timestamp                 |
| Number of partitions   | 8,760                                        |
| Average partition size | 4.17 GB                                      |
| Clustering             | None                                         |
| Primary workload       | Daily and monthly customer analytics         |
| Observed issue         | High metadata overhead and inefficient scans |

### Step 1: Identify the existing partitioning strategy

```sql
SELECT
    table_name,
    column_name,
    data_type,
    is_partitioning_column,
    clustering_ordinal_position
FROM finance.INFORMATION_SCHEMA.COLUMNS
WHERE table_name = 'transactions_old';
```

This helps identify the current partitioning column and clustering configuration.

### Step 2: Analyze partition distribution

```sql
SELECT
    partition_id,
    total_rows,
    ROUND(
        total_logical_bytes / POW(1024, 3),
        2
    ) AS partition_size_gib,
    last_modified_time
FROM finance.INFORMATION_SCHEMA.PARTITIONS
WHERE table_name = 'transactions_old'
ORDER BY partition_id DESC;
```

Example output:

| Partition ID | Rows      | Size    |
| ------------ | --------- | ------- |
| 2026121200   | 5,100,000 | 4.1 GiB |
| 2026121201   | 4,800,000 | 3.9 GiB |
| 2026121202   | 4,900,000 | 4.0 GiB |
| 2026121203   | 5,200,000 | 4.2 GiB |
| 2026121204   | 4,600,000 | 3.8 GiB |

I would look for excessive partition counts, partition size skew, very small partitions, null partition values, unexpected date ranges, and modifications to historical partitions.

To summarize the partition distribution:

```sql
SELECT
    table_name,
    COUNT(DISTINCT partition_id) AS partition_count,
    ROUND(
        SUM(total_logical_bytes) / POW(1024, 4),
        2
    ) AS total_size_tib,
    ROUND(
        SAFE_DIVIDE(
            SUM(total_logical_bytes),
            COUNT(DISTINCT partition_id)
        ) / POW(1024, 3),
        2
    ) AS avg_partition_size_gib
FROM finance.INFORMATION_SCHEMA.PARTITIONS
WHERE table_name = 'transactions_old'
  AND partition_id IS NOT NULL
GROUP BY table_name;
```

The [PARTITIONS reference](https://docs.cloud.google.com/bigquery/docs/information-schema-partitions) describes partition-level storage metadata. A partition can have multiple storage-tier rows; aggregate byte/row totals by partition when comparing sizes. The summary uses distinct partition IDs so tier rows do not inflate its partition count. Review __NULL__ and __UNPARTITIONED__ separately; the shown count includes those non-null sentinel IDs.

### Step 3: Analyze historical query execution

```sql
SELECT
    query,
    COUNT(*) AS execution_count,
    ROUND(
        SUM(total_bytes_processed) / POW(1024, 4),
        2
    ) AS total_processed_tib,
    ROUND(
        SUM(total_slot_ms) / 3600000,
        2
    ) AS total_slot_hours,
    ROUND(
        AVG(TIMESTAMP_DIFF(
            end_time,
            start_time,
            MILLISECOND
        )) / 1000,
        2
    ) AS avg_execution_seconds
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT AS j
WHERE creation_time >= TIMESTAMP_SUB(
          CURRENT_TIMESTAMP(), INTERVAL 30 DAY
      )
  AND job_type = 'QUERY'
  AND state = 'DONE'
  AND error_result IS NULL
  AND cache_hit = FALSE
  AND statement_type != 'SCRIPT'
  AND EXISTS (
      SELECT 1
      FROM UNNEST(j.referenced_tables) AS t
      WHERE t.project_id = 'my_project'
        AND t.dataset_id = 'finance'
        AND t.table_id = 'transactions_old'
  )
GROUP BY query
ORDER BY total_processed_tib DESC
LIMIT 100;
```

The `region-us` qualifier must be replaced with the location of the actual BigQuery workload.

For large-scale production analysis, I would group queries using normalized query hashes where available, rather than grouping every variation of literal SQL independently. Job-level byte metrics can also include other tables referenced by the same query.

### Step 4: Determine the new strategy

Based on the observed query patterns, suppose I select:

```sql
PARTITION BY transaction_date
CLUSTER BY customer_id, merchant_id
```

[data-warehouse-diagram:bq-layout-redesign]

The partition count drops from 8,760 to 365: 95.83% fewer, or a 24:1 ratio. This reduces partition-management overhead but does not guarantee a proportional query speedup.

### Step 5: Create a redesigned table

To change this partitioning scheme, create a new table with the desired definition, as described in the [partitioned-table guide](https://docs.cloud.google.com/bigquery/docs/partitioned-tables). Do not assume CTAS transfers every schema property or security artifact.

```sql
CREATE TABLE finance.transactions_v2
PARTITION BY transaction_date
CLUSTER BY customer_id, merchant_id
OPTIONS (
    require_partition_filter = TRUE
)
AS
SELECT *
FROM finance.transactions_old;
```

This example assumes transaction_date already exists and represents the authoritative business date. The two CTAS variants below are alternatives, not consecutive statements against the same destination.

If it does not exist, it can be derived from the transaction timestamp:

```sql
CREATE TABLE finance.transactions_v2
PARTITION BY transaction_date
CLUSTER BY customer_id, merchant_id
OPTIONS (
    require_partition_filter = TRUE
)
AS
SELECT
    *,
    DATE(transaction_ts, 'UTC') AS transaction_date
FROM finance.transactions_old;
```

If the original table enforces partition filters, an appropriate source partition predicate must also be added.

CTAS examples are convenient, but for a production migration I would explicitly recreate the intended schema, column modes, descriptions, constraints, policy tags, and other required table properties.

### Step 6: Perform an incremental backfill for very large tables

Instead of migrating hundreds of terabytes in one job, consider controlled historical backfills. This INSERT illustrates the full production-column contract above. It assumes these fields exist in the source and UTC defines the intended business date; retain the authoritative transaction_date instead when that contract differs. Provision the destination with the approved schema before running incremental chunks, and do not append chunks after an already complete CTAS copy.

```sql
INSERT INTO finance.transactions_v2 (
    transaction_id,
    customer_id,
    merchant_id,
    transaction_date,
    transaction_ts,
    ingestion_ts,
    amount,
    currency,
    country,
    payment_method,
    status
)
SELECT
    transaction_id,
    customer_id,
    merchant_id,
    DATE(transaction_ts, 'UTC'),
    transaction_ts,
    ingestion_ts,
    amount,
    currency,
    country,
    payment_method,
    status
FROM finance.transactions_old
WHERE transaction_ts >= TIMESTAMP '2026-01-01 00:00:00+00'
  AND transaction_ts < TIMESTAMP '2026-02-01 00:00:00+00';
```

An Airflow DAG could orchestrate monthly backfill jobs with bounded concurrency, retries, validation, and audit logging.

The backfill must be idempotent. A simple retry of an `INSERT INTO` statement can create duplicates, so I would use partition replacement, deterministic `MERGE` operations, or another controlled retry strategy.

### Step 7: Handle concurrent ingestion

The source table may continue receiving new transactions during migration.

### Production migration workflow

[data-warehouse-diagram:bq-layout-migration]

1. **Establish consistent source snapshot and CDC watermark**

   Define a reliable starting position for historical migration and ongoing changes.
2. **Create the new table**

   Apply new partitioning, clustering, schema and security configuration.
3. **Backfill historical partitions**

   Load existing records with idempotent jobs.
4. **Replay incremental changes**

   Apply inserts, updates and deletes captured after the watermark.
5. **Validate and benchmark**

   Compare data completeness, financial totals, costs and performance.
6. **Controlled cutover**

   Redirect ingestion and consumers after the new table catches up.
7. **Monitor and retain rollback path**

   Keep the original table until the migration is accepted.

For CDC pipelines, I would prefer source-system log positions or another reliable change sequence over relying entirely on transaction timestamps, since records can arrive late or be modified retrospectively.

### Step 8: Validate data consistency

Validation should include:

| Validation                 | Purpose                                      |
| -------------------------- | -------------------------------------------- |
| Total row count            | Detect missing or extra records              |
| Partition-level row count  | Identify incomplete historical loads         |
| Distinct transaction count | Detect duplicate records                     |
| Amount totals              | Financial reconciliation                     |
| Currency-level totals      | Prevent incorrect cross-currency aggregation |
| Null counts                | Validate column completeness                 |
| Minimum and maximum dates  | Verify historical coverage                   |
| CDC watermark              | Confirm incremental synchronization          |
| Business KPI comparison    | Validate consumer-facing results             |

Example:

```sql
WITH old_metrics AS (
    SELECT
        DATE(transaction_ts, 'UTC') AS transaction_date,
        currency,
        COUNT(*) AS row_count,
        SUM(amount) AS total_amount
    FROM finance.transactions_old
    WHERE transaction_ts >= TIMESTAMP '2026-12-01 00:00:00+00'
      AND transaction_ts < TIMESTAMP '2027-01-01 00:00:00+00'
    GROUP BY 1, 2
),
new_metrics AS (
    SELECT
        transaction_date,
        currency,
        COUNT(*) AS row_count,
        SUM(amount) AS total_amount
    FROM finance.transactions_v2
    WHERE transaction_date >= DATE '2026-12-01'
      AND transaction_date < DATE '2027-01-01'
    GROUP BY 1, 2
)
SELECT
    COALESCE(o.transaction_date, n.transaction_date)
        AS transaction_date,
    COALESCE(o.currency, n.currency) AS currency,
    o.row_count AS old_count,
    n.row_count AS new_count,
    o.total_amount AS old_amount,
    n.total_amount AS new_amount
FROM old_metrics o
FULL OUTER JOIN new_metrics n
    USING (transaction_date, currency)
WHERE o.row_count IS DISTINCT FROM n.row_count
   OR o.total_amount IS DISTINCT FROM n.total_amount;
```

The revised comparison groups by date and currency. Require non-null, validated currency codes before comparing, and use the same consistent source boundary and business-date derivation on both sides. An empty result establishes only that these aggregates match; reconcile event identities, source versions, nulls and other accounting dimensions to detect offsetting errors.

### Step 9: Benchmark representative queries

I would run the same representative queries against both designs, disable query result caching, and compare performance under similar workload conditions.

Hypothetical results:

| Metric                          | Old table    | New table   |
| ------------------------------- | ------------ | ----------- |
| Partitions                      | 8,760        | 365         |
| Customer query scan             | 3 TB         | 15 GB       |
| Merchant query scan             | 3 TB         | 1.8 TB      |
| Monthly revenue scan            | 3 TB         | 3 TB        |
| Customer query latency          | 35 sec       | 3 sec       |
| Customer query slot consumption | 120 slot-sec | 15 slot-sec |

[data-warehouse-diagram:bq-layout-benchmark]

Hypothetical decimal data units, not measurements. A monthly query that already prunes to the same dates and has no useful clustering predicate may receive no scan reduction.

The key observation is that redesigning a table may significantly improve one query pattern while providing little benefit to another.

### Step 10: Cut over consumers

If consumers access the physical table through a stable logical view, the migration becomes easier.

```sql
CREATE OR REPLACE VIEW finance.transactions_current AS
SELECT *
FROM finance.transactions_v2;
```

Consumer queries must continue to supply an eligible partition filter.

Before cutover, I would verify table permissions, row access policies, column policy tags, search indexes, materialized views, scheduled queries, streaming ingestion, and downstream dependencies.

I would also retain the original table until reconciliation and production monitoring are complete. Historical Time Travel data and table-specific artifacts should not be assumed to transfer automatically to the new table.

## 9. Common partitioning and clustering mistakes

| Mistake                                                            | Impact                             | Solution                                      |
| ------------------------------------------------------------------ | ---------------------------------- | --------------------------------------------- |
| Hourly partitioning for monthly workloads                          | Excessive partition overhead       | Daily or monthly partitioning                 |
| Partitioning by ingestion date for business-date analytics         | Ineffective partition pruning      | Partition curated data by business date       |
| Using high-cardinality integer ID ranges with very small intervals | Too many partitions                | Use clustering                                |
| Clustering by an already daily-partitioned date                    | Redundant organization             | Cluster by selective business keys            |
| Choosing clustering keys solely by cardinality                     | Poor workload alignment            | Analyze actual query filters                  |
| Placing rarely queried columns first                               | Reduced pruning for common queries | Prioritize dominant predicates                |
| Missing partition predicates                                       | Large table scans                  | Require partition filters                     |
| Transforming clustering columns in predicates                      | Potential loss of block pruning    | Use direct column predicates                  |
| Excessive full-table updates                                       | High processing overhead           | Scope DML to affected partitions              |
| Too many specialized table copies                                  | Storage and pipeline complexity    | Use aggregates and indexes selectively        |
| Assuming clustering guarantees result ordering                     | Incorrect query assumptions        | Use `ORDER BY`                                |
| Assuming clustering provides OLTP-style indexing                   | Unpredictable point lookup latency | Evaluate search indexes or operational stores |

### Example: Inefficient clustering predicate

```sql
SELECT *
FROM finance.transactions
WHERE transaction_date = DATE '2026-12-12'
  AND CAST(customer_id AS STRING) = '123456';
```

Prefer:

```sql
SELECT *
FROM finance.transactions
WHERE transaction_date = DATE '2026-12-12'
  AND customer_id = 123456;
```

Applying functions to a clustered column can interfere with block pruning.

For partition pruning, some supported functions and expressions can still be optimized. I generally prefer straightforward predicates and verify pruning rather than assuming every expression disables it.

## 10. How would you monitor partitioning and clustering in production?

[data-warehouse-diagram:bq-layout-monitoring]

I would monitor the following metrics continuously.

| Metric                      | Monitoring source                  |
| --------------------------- | ---------------------------------- |
| Number of partitions        | `INFORMATION_SCHEMA.PARTITIONS`    |
| Average partition size      | `INFORMATION_SCHEMA.PARTITIONS`    |
| Partition size distribution | `INFORMATION_SCHEMA.PARTITIONS`    |
| Clustering configuration    | `INFORMATION_SCHEMA.COLUMNS`       |
| Table storage size          | `INFORMATION_SCHEMA.TABLE_STORAGE` |
| Query bytes processed       | `INFORMATION_SCHEMA.JOBS`          |
| Query bytes billed          | `INFORMATION_SCHEMA.JOBS`          |
| Slot consumption            | `INFORMATION_SCHEMA.JOBS`          |
| Query execution time        | `INFORMATION_SCHEMA.JOBS`          |
| Execution bottlenecks       | Query execution graph              |
| Partition modifications     | Partition metadata and job history |
| Optimization opportunities  | BigQuery Recommender               |

The [partitioning and clustering recommender](https://docs.cloud.google.com/bigquery/docs/manage-partition-cluster-recommendations) analyzes historical workload data from up to 30 days. Treat recommendations as evidence to benchmark against representative production requirements.

### Production monitoring SQL

```sql
SELECT
    DATE(creation_time) AS execution_date,
    COUNT(*) AS query_count,
    ROUND(
        SUM(total_bytes_processed) / POW(1024, 4),
        2
    ) AS processed_tib,
    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4),
        2
    ) AS billed_tib,
    ROUND(
        SUM(total_slot_ms) / 3600000,
        2
    ) AS slot_hours,
    ROUND(
        AVG(TIMESTAMP_DIFF(
            end_time,
            start_time,
            MILLISECOND
        )) / 1000,
        2
    ) AS avg_execution_seconds
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >= TIMESTAMP_SUB(
          CURRENT_TIMESTAMP(), INTERVAL 30 DAY
      )
  AND job_type = 'QUERY'
  AND state = 'DONE'
  AND error_result IS NULL
  AND cache_hit = FALSE
  AND statement_type != 'SCRIPT'
GROUP BY execution_date
ORDER BY execution_date DESC;
```

The final monitoring query covers successful uncached query jobs across the selected project/region, not just the transaction table. Add labels, normalized query hashes or referenced-table filters when attributing workload costs; multi-table job bytes cannot automatically be assigned entirely to one table. Establish a baseline and alerts for billed bytes, slot usage, latency and partition growth.

BigQuery automatically manages reclustering, so there is generally no need to create manual reclustering maintenance jobs.

## 11. Decision-making framework

[data-warehouse-diagram:bq-layout-decision]

### Recommended strategies by workload

| Use case              | Partitioning                     | Clustering                         |
| --------------------- | -------------------------------- | ---------------------------------- |
| Banking transactions  | Daily transaction date           | Customer ID, merchant ID           |
| Application logs      | Daily or hourly event time       | Service, severity                  |
| IoT sensor data       | Daily or hourly event time       | Device ID, sensor type             |
| E-commerce orders     | Daily order date                 | Customer ID, seller ID             |
| Marketing events      | Daily event date                 | Campaign ID, user ID               |
| Customer master       | Usually none                     | Customer ID                        |
| Product catalog       | Usually none                     | Category, product ID               |
| Financial ledger      | Accounting date or period        | Account ID, entity ID              |
| Clickstream analytics | Daily event date                 | User ID, session ID                |
| Multi-tenant SaaS     | Daily event date                 | Tenant ID, customer ID             |
| Fraud detection       | Daily or hourly transaction time | Transaction timestamp, customer ID |
| Small dimension table | None                             | Usually none                       |
| Historical archive    | Monthly or yearly date           | Frequently filtered business keys  |

## 12. Interview-ready answer

Partitioning and clustering in BigQuery solve complementary data-access problems. Partitioning provides coarse-grained pruning, while clustering provides finer-grained block pruning.

For a large transaction table, I would first analyze historical query patterns, daily data volume, retention requirements, filter selectivity, and workload SLAs.

If the table receives 50–100 GB of data daily and most analytical queries filter by transaction date, I would choose daily partitioning on `transaction_date`. I would then cluster by `customer_id` and potentially `merchant_id`, assuming those columns dominate selective queries.

I would avoid clustering by transaction date if the table is already partitioned daily, because the date does not provide additional differentiation within each partition. However, date clustering can be useful with monthly partitioning, and timestamp clustering can benefit intraday queries.

For multiple query patterns, I would optimize the primary fact table for the dominant workload and use aggregate tables, materialized views, or search indexes for specialized workloads.

I would prefer native partitioning over date-based table sharding because partitioning simplifies metadata management, querying, retention, and schema evolution.

If an existing table is inefficiently partitioned, I would analyze `INFORMATION_SCHEMA` metadata and historical jobs, create a redesigned table, perform an idempotent historical backfill, synchronize incremental changes, reconcile data, benchmark representative queries, and perform a controlled cutover with a rollback strategy.

**The objective is not to maximize partitioning or clustering. It is to minimize unnecessary data scanning and compute consumption while meeting performance, correctness, retention, and operational requirements.**
