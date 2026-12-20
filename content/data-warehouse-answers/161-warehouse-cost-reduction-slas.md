# How would you reduce data warehouse costs by 50% without compromising business SLAs?

Reducing data warehouse costs by 50% is not simply a matter of reducing compute capacity, deleting historical data, or restricting users. Such approaches can introduce performance degradation, data freshness issues, pipeline failures, and business disruption.

Instead, I would adopt a **workload-driven cost optimization strategy** across seven dimensions:

- Workload identification and cost attribution.
- Query optimization and elimination of unnecessary scans.
- Physical table organization.
- Storage lifecycle management.
- Compute utilization and workload isolation.
- Materialized views and pre-aggregations.
- Continuous performance benchmarking and SLA validation.

The objective is to eliminate unnecessary work before reducing the resources available to necessary work.

## 1. Establish a baseline and define business SLAs

Before implementing any optimization, I would collect at least 30 days of workload and billing metrics, including peak business hours, month-end processing, and historical backfills.

### A. Understand the current cost distribution

Consider an enterprise warehouse with a monthly expenditure of $100,000.

[data-warehouse-diagram:warehouse-cost-baseline]

This distribution is illustrative. Actual cost categories would be derived from platform billing records and workload telemetry, without double-counting idle or shared compute.

### B. Define non-negotiable business SLAs

| Business workload        | SLA                               |
| ------------------------ | --------------------------------- |
| Executive dashboards     | P95 response time under 3 seconds |
| Operational dashboards   | P95 response time under 5 seconds |
| CDC ingestion            | Data freshness under 5 minutes    |
| Hourly ETL               | Completion within 30 minutes      |
| Daily reporting          | Available before 6 AM             |
| Financial reconciliation | 100% correctness                  |
| Historical reporting     | Response time under 60 seconds    |
| Warehouse availability   | 99.9% or higher                   |

Cost optimization must satisfy these constraints, including during peak workload periods.

[data-warehouse-diagram:warehouse-cost-sla-gate]

For example, reducing warehouse compute costs by 60% while increasing dashboard latency from 2 seconds to 20 seconds would not be considered successful.

## 2. How would you identify the most expensive workloads?

The first step is to establish visibility into who is consuming resources, what they are executing, how frequently they execute it, and whether that consumption delivers business value.

I would apply the **Pareto principle**: identify the small percentage of workloads responsible for the majority of expenditure.

### 2.1 Platform-specific monitoring

| Monitoring area         | Redshift                  | Snowflake                    | BigQuery                  |
| ----------------------- | ------------------------- | ---------------------------- | ------------------------- |
| Query history           | `SYS_QUERY_HISTORY`       | `QUERY_HISTORY`              | `INFORMATION_SCHEMA.JOBS` |
| Query execution details | `SYS_QUERY_DETAIL`        | Query Profile                | Execution Graph           |
| Compute consumption     | CloudWatch, RPU usage     | `QUERY_ATTRIBUTION_HISTORY`  | `total_slot_ms`           |
| Billing                 | AWS Cost and Usage Report | `WAREHOUSE_METERING_HISTORY` | Cloud Billing export      |
| Table storage           | `SVV_TABLE_INFO`          | `TABLE_STORAGE_METRICS`      | `TABLE_STORAGE`           |
| Workload contention     | WLM metrics               | Warehouse load history       | `JOBS_TIMELINE`           |

### 2.2 Identify expensive queries in Redshift

```sql
SELECT
    query_text,
    COUNT(*) AS execution_count,
    SUM(execution_time) / 1000000.0 AS total_execution_seconds,
    AVG(execution_time) / 1000000.0 AS avg_execution_seconds,
    SUM(queue_time) / 1000000.0 AS total_queue_seconds
FROM sys_query_history
WHERE start_time >= DATEADD(day, -30, GETDATE())
  AND status = 'success'
  AND query_type = 'SELECT'
GROUP BY query_text
ORDER BY total_execution_seconds DESC
LIMIT 20;
```

This starting query ranks successful SELECT statements visible to the caller, not every cost-generating job. Query text can be truncated, so use suitable full statement/fingerprint metadata when forming production workload groups. Include failed/canceled queries, DML, COPY, CTAS and maintenance in the full cost inventory. This identifies frequently executed or long-running SQL statements.

However, execution duration alone does not represent actual compute cost. I would investigate expensive statements through `SYS_QUERY_DETAIL` to understand:

- Blocks read.
- Local and remote disk spilling.
- Data redistribution.
- Processing skew.
- Intermediate result sizes.
- Scan and join execution time.

For provisioned Redshift, query-level costs generally need to be estimated and allocated from shared cluster expenditure rather than calculated directly from execution duration.

### 2.3 Identify expensive queries in Snowflake

Snowflake provides query-level credit attribution for supported warehouse workloads.

```sql
SELECT COALESCE(q.query_parameterized_hash, CONCAT('UNHASHED:', a.query_id)) AS workload_key,
       q.query_parameterized_hash_version AS hash_version,
       COUNT(*) AS execution_count,
       SUM(a.credits_attributed_compute + COALESCE(a.credits_used_query_acceleration, 0)) AS total_credits,
       AVG(q.total_elapsed_time) / 1000.0 AS avg_seconds,
       SUM(CASE WHEN q.query_id IS NULL THEN 1 ELSE 0 END) AS missing_query_history_rows
FROM snowflake.account_usage.query_attribution_history a
LEFT JOIN snowflake.account_usage.query_history q ON a.query_id = q.query_id
WHERE a.start_time >= DATEADD(day, -30, CURRENT_TIMESTAMP())
GROUP BY 1, 2
ORDER BY total_credits DESC
LIMIT 20;
```

Grouping by parameterized query hash helps identify recurring query patterns even when individual filter values change.

For example:

```sql
SELECT SUM(amount)
FROM transactions
WHERE customer_id = 1001;
```

```sql
SELECT SUM(amount)
FROM transactions
WHERE customer_id = 2002;
```

Both statements may represent the same expensive workload pattern.

The revised Snowflake query retains attribution rows when query-history metadata is unavailable, separates hash versions, falls back to a per-query identity for missing hashes, and includes available query-acceleration credits. Missing history is counted explicitly. These views have reporting latency; query-attributed values do not cover all idle or other serverless charges. Reconcile them with warehouse/account billing rather than treating the ranking as an invoice. [Query attribution](https://docs.snowflake.com/en/sql-reference/account-usage/query_attribution_history).

### 2.4 Identify expensive queries in BigQuery

```sql
SELECT
    COALESCE(query_info.query_hashes.normalized_literals, CONCAT('UNHASHED:', job_id)) AS query_hash,
    COUNT(*) AS execution_count,
    SUM(total_bytes_billed) / POW(1024, 4) AS total_tib_billed,
    SUM(total_slot_ms) / 3600000.0 AS total_slot_hours,
    AVG(TIMESTAMP_DIFF(end_time, start_time, MILLISECOND))
        / 1000.0 AS avg_execution_seconds
FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(), INTERVAL 30 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND error_result IS NULL
AND (statement_type IS NULL OR statement_type != 'SCRIPT')
GROUP BY query_hash
ORDER BY total_slot_hours DESC
LIMIT 20;
```

For BigQuery:

- On-demand pricing: prioritize billed bytes.
- Capacity-based pricing: prioritize slot consumption, concurrency and reservation utilization.
- For both models: investigate repeated execution patterns and unnecessary intermediate processing.

The revised BigQuery query gives jobs without a normalized query hash their own fallback identity instead of combining unrelated jobs in one NULL group. Normalized hashes are not present on every job, including cache hits. Query the correct project/location with approved visibility; billed-byte fields can also be unavailable in some policy contexts. Excluding parent script jobs avoids double counting their child work. Consumed slot-hours are not necessarily billed reservation/autoscaling capacity. [BigQuery job metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs).

### 2.5 Identify aggregate workload cost

A query that runs for two seconds may be more expensive than a query that runs for ten minutes if it executes millions of times.

Consider the following example:

| Workload                 | Executions/day | Cost/execution | Daily cost |
| ------------------------ | -------------- | -------------- | ---------- |
| Dashboard refresh        | 20,000         | $0.05          | $1,000     |
| Customer ETL             | 24             | $15            | $360       |
| Historical report        | 10             | $20            | $200       |
| Data science query       | 50             | $2             | $100       |
| Financial reconciliation | 4              | $10            | $40        |

Although the historical report is the most expensive per execution, the dashboard refresh is the largest overall cost contributor.

[data-warehouse-diagram:warehouse-cost-prioritization]

Therefore:

**Total workload cost = execution frequency × average execution cost.**

### 2.6 Implement cost attribution

Every production workload should be associated with metadata such as:

```text
team            = finance
application     = revenue_reporting
pipeline        = daily_revenue_etl
environment     = production
cost_center     = finance_analytics
criticality     = tier_1
```

Platform-specific implementation:

| Platform  | Cost attribution mechanism                                       |
| --------- | ---------------------------------------------------------------- |
| Redshift  | Query groups, query metadata, resource tags, separate workgroups |
| Snowflake | Query tags, warehouse tags, dedicated warehouses                 |
| BigQuery  | Job labels, projects, reservations, billing export               |

I would build a centralized FinOps dashboard showing cost by team, application, pipeline, query pattern, environment and business value.

[data-warehouse-diagram:warehouse-cost-attribution]

## 3. How would you eliminate unnecessary data scans?

Unnecessary data scanning is one of the most common sources of excessive data warehouse expenditure.

The SQL fragments below illustrate independent platform implementations. The repaired physical-table examples include product_id, region_id, transaction_status and transaction_ts used by later queries. Financial examples require a complete approved population, one currency/legal-entity scope and validated keys; a cheaper query must preserve those semantics. Do not treat these snippets as a ready-to-run cross-platform migration. The objective is to read only the rows, columns and partitions necessary to answer the business question.

### 3.1 Avoid unnecessary `SELECT *`

Consider a transaction table containing:

- 10 billion records.
- 100 columns.
- 20 TB of data.

A dashboard requires only five columns.

**Inefficient query:**

```sql
SELECT *
FROM fact_transactions
WHERE transaction_date >= '2026-12-01';
```

**Optimized query:**

```sql
SELECT
    transaction_date,
    customer_id,
    product_id,
    amount,
    transaction_status
FROM fact_transactions
WHERE transaction_date >= '2026-12-01';
```

Columnar warehouses can avoid reading irrelevant column data.

The actual reduction depends on column width, compression, physical layout and query execution strategy; selecting 5% of the columns does not necessarily mean scanning exactly 5% of the data.

### 3.2 Implement partition and block pruning

Assume a table contains 365 days of data, with approximately 100 GB added each day.

Total table size:

**365 days × 100 GB/day = 36.5 decimal TB.**

The business needs only seven days of data.

[data-warehouse-diagram:warehouse-cost-pruning]

**Optimized query:**

```sql
SELECT
    product_id,
    SUM(amount) AS revenue
FROM fact_transactions
WHERE transaction_date >= '2026-12-01'
  AND transaction_date <  '2026-12-08'
GROUP BY product_id;
```

The physical optimization differs by platform:

| Platform  | Pruning mechanism                             |
| --------- | --------------------------------------------- |
| Redshift  | Sort keys and zone maps                       |
| Snowflake | Micro-partition metadata                      |
| BigQuery  | Partition pruning and clustered block pruning |

### 3.3 Avoid expressions that prevent pruning

A potentially inefficient filter is:

```sql
WHERE EXTRACT(YEAR FROM transaction_ts) = 2026
```

A more predictable pruning-friendly filter is:

```sql
WHERE transaction_ts >= '2026-01-01'
  AND transaction_ts <  '2027-01-01'
```

Some optimizers can rewrite particular expressions automatically, but explicit range predicates generally make pruning behavior easier to validate.

### 3.4 Replace full-refresh ETL with incremental processing

Suppose a customer transaction table contains 20 TB of historical data and receives 200 GB of changes daily.

[data-warehouse-diagram:warehouse-cost-incremental]

This represents a theoretical 99% reduction in source data processing. Actual savings depend on target-side scans, merge operations and maintenance overhead.

I would use:

- CDC events.
- Source transaction sequence numbers.
- High-watermark tracking.
- Incremental `MERGE` operations.
- Partition-level replacement where appropriate.
- Idempotent processing.

For example:

```sql
SELECT
    transaction_id,
    customer_id,
    amount,
    updated_at
FROM source_transactions
WHERE updated_at >= :last_successful_watermark
  AND updated_at <  :current_batch_watermark;
```

The bounded watermark SELECT is only a source-selection fragment, not a complete exactly-once CDC process. Freeze committed lower/upper boundaries, account for late commits, deduplicate, propagate deletes and keep replay-safe target/control commits. Comparable source-log sequencing is preferable when available.

A poorly designed incremental `MERGE` that scans the entire target table can eliminate much of the expected savings. Target pruning must be implemented without excluding legitimate historical updates.

### 3.5 Eliminate repeated transformations

Consider five independent reporting pipelines:

[data-warehouse-diagram:warehouse-cost-reuse]

By creating a reusable curated table, downstream pipelines no longer repeat the same expensive joins, filters and transformations against raw data.

### 3.6 Additional query optimization techniques

| Problem                            | Optimization                                     |
| ---------------------------------- | ------------------------------------------------ |
| Excessive intermediate rows        | Filter and aggregate before expensive joins      |
| Duplicate join keys                | Enforce grain and deduplicate appropriately      |
| Repeated complex CTE evaluation    | Materialize reusable intermediate results        |
| Expensive Python UDFs              | Prefer native SQL functions where equivalent     |
| Global sorting of billions of rows | Avoid unnecessary `ORDER BY`                     |
| Expensive distinct calculations    | Use approximate aggregation where permitted      |
| Excessive dashboard refreshes      | Align refresh frequency with data freshness SLAs |
| Repeated identical queries         | Leverage result caching when valid               |

For financial reconciliation and regulatory reporting, approximate calculations should not replace exact calculations without explicit business approval.

## 4. How would you optimize physical table organization?

Physical table design directly influences scan volume, network communication, CPU utilization, memory consumption and storage efficiency.

### 4.1 Redshift physical optimization

Redshift optimization focuses primarily on:

- Distribution keys.
- Sort keys.
- Compression encodings.
- Table statistics.
- Table maintenance.

Consider a transaction fact table:

```sql
CREATE TABLE fact_transactions (
    transaction_id   BIGINT,
    customer_id      BIGINT,
    transaction_date DATE,
    amount           DECIMAL(18,2),
    region_id        BIGINT,
    product_id       BIGINT,
    transaction_status VARCHAR(30),
    transaction_ts   TIMESTAMP
)
DISTSTYLE KEY
DISTKEY (customer_id)
COMPOUND SORTKEY (transaction_date, customer_id)
ENCODE AUTO;
```

#### Distribution key optimization

Assume the transaction table is 10 TB and the customer dimension is 500 GB.

If both tables are frequently joined using `customer_id`, colocating records using compatible distribution keys can reduce inter-node data redistribution.

[data-warehouse-diagram:warehouse-cost-join-placement]

I would choose distribution keys based on join frequency, cardinality and data distribution.

A heavily skewed distribution key can be worse than an even distribution, despite enabling colocated joins.

For small dimensions, `DISTSTYLE ALL` may eliminate redistribution at the expense of replicated storage and increased maintenance overhead.

#### Sort key optimization

A date-based sort key helps Redshift skip irrelevant blocks through zone maps.

For example, a warehouse where 90% of analytical queries filter on transaction date is a strong candidate for a date-leading compound sort key.

#### Automatic optimization and maintenance

I would also evaluate Automatic Table Optimization, automatic statistics updates and background vacuuming before introducing manual maintenance jobs.

Redshift can automatically determine suitable distribution, sorting and compression strategies when the relevant automatic settings are enabled.

### 4.2 Snowflake physical optimization

Snowflake automatically organizes data into micro-partitions.

For very large tables that exhibit poor pruning on frequent filter columns, I would evaluate clustering keys.

```sql
ALTER TABLE fact_transactions
CLUSTER BY (transaction_date, region_id);
```

Suppose a query filters on a single date and region.

[data-warehouse-diagram:warehouse-cost-micro-partitions]

I would examine clustering effectiveness using:

```sql
SELECT SYSTEM$CLUSTERING_INFORMATION(
    'FACT_TRANSACTIONS',
    '(TRANSACTION_DATE, REGION_ID)'
);
```

Important metrics include micro-partition overlap, clustering depth and the proportion of partitions scanned.

Automatic clustering introduces additional compute charges. I would not enable explicit clustering on every table; it must demonstrate a positive net benefit.

### 4.3 BigQuery physical optimization

BigQuery supports partitioned and clustered tables.

```sql
CREATE TABLE analytics.fact_transactions (
    transaction_id INT64,
    customer_id INT64,
    transaction_date DATE,
    region_id INT64,
    amount NUMERIC,
    product_id INT64,
    transaction_status STRING,
    transaction_ts TIMESTAMP
)
PARTITION BY transaction_date
CLUSTER BY region_id, customer_id
OPTIONS (
    require_partition_filter = TRUE
);
```

For example:

```sql
SELECT
    customer_id,
    SUM(amount) AS revenue
FROM analytics.fact_transactions
WHERE transaction_date = '2026-12-01'
  AND region_id = 10
GROUP BY customer_id;
```

BigQuery can first eliminate irrelevant date partitions and then skip clustered blocks that do not contain matching region values.

I would select partition granularity based on daily data volume, retention requirements, update patterns and query filters.

Too many tiny partitions can create unnecessary metadata overhead.

### 4.4 Cross-platform comparison

| Feature                        | Redshift                          | Snowflake                            | BigQuery                                |
| ------------------------------ | --------------------------------- | ------------------------------------ | --------------------------------------- |
| User-managed data distribution | Distribution keys                 | Not required                         | Not required                            |
| Date-based scan pruning        | Sort keys                         | Micro-partition pruning              | Partitioning                            |
| Secondary data organization    | Additional sort columns           | Clustering keys                      | Clustering columns                      |
| Compression                    | Automatic or explicit encodings   | Automatic                            | Managed automatically                   |
| Automatic optimization         | ATO                               | Automatic clustering when configured | Automatic reclustering                  |
| Main trade-off                 | Distribution skew and maintenance | Clustering credit consumption        | Partition granularity and scan patterns |

The key principle is that physical design should reflect actual query access patterns rather than simply following generic best practices.

[data-warehouse-diagram:warehouse-cost-physical-design]

## 5. Would you move historical data to cheaper storage?

Yes, provided that historical data remains accessible within the required business, compliance and recovery SLAs.

Not all data needs the same storage performance.

### 5.1 Analyze data access frequency

Suppose an enterprise warehouse contains 500 TB of historical data.

| Data age            | Data volume | Query activity |
| ------------------- | ----------- | -------------- |
| Last 30 days        | 50 TB       | 70%            |
| 31–180 days         | 100 TB      | 22%            |
| 181–365 days        | 100 TB      | 6%             |
| Older than one year | 250 TB      | 2%             |

In this example, half of the total stored data serves only 2% of query activity.

This is a strong candidate for storage lifecycle optimization.

### 5.2 Implement hot, warm and cold storage

[data-warehouse-diagram:warehouse-cost-storage-tiers]

### 5.3 Redshift historical data optimization

I would evaluate the following architecture:

[data-warehouse-diagram:warehouse-cost-history-architecture]

Historical data can be exported using `UNLOAD`.

```sql
UNLOAD ('
    SELECT *
    FROM fact_transactions
    WHERE transaction_date < ''2025-01-01''
')
TO 's3://warehouse-archive/transactions/'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftRole'
FORMAT AS PARQUET
PARTITION BY (transaction_date);
```

I would use:

- Amazon S3 for historical storage.
- Parquet for compressed columnar data.
- Apache Iceberg where table-level updates and evolution are required.
- Glue Data Catalog where appropriate.
- Redshift external querying for historical access.

Before deleting archived records from Redshift, I would validate row counts, financial totals, checksums, schema compatibility and historical query performance.

S3 Glacier archival classes that require restoration should not be used directly for interactive historical queries.

### 5.4 Snowflake historical data optimization

Snowflake already separates storage and compute, so exporting historical data is not automatically the best option.

I would evaluate:

- Retaining frequently accessed history in native Snowflake tables.
- Moving rarely accessed data to cloud object storage.
- Using external tables or Iceberg tables for eligible historical workloads.
- Removing redundant staging tables.
- Using transient tables for reproducible intermediate datasets.
- Reviewing Time Travel retention requirements.
- Monitoring storage consumed by deleted and historical micro-partitions.

Transient tables should only be used where reduced recovery protection is acceptable.

### 5.5 BigQuery historical data optimization

BigQuery provides native long-term storage pricing for tables or individual partitions that have not been modified for at least 90 days.

Eligible long-term pricing can reduce the storage component without degrading native query performance. The actual discount depends on billing model and region; it is not a guarantee of halving the whole warehouse bill. [BigQuery storage pricing](https://cloud.google.com/bigquery/pricing).

For this reason, I would first evaluate native long-term storage before exporting historical data to Google Cloud Storage.

Further optimization options include:

- Partition expiration.
- External Parquet tables.
- BigLake tables.
- Iceberg tables.
- Historical summary tables.
- Appropriate Cloud Storage lifecycle policies.

An important production consideration is that unnecessary historical partition modifications can reset eligibility for long-term storage pricing.

### 5.6 Calculate potential storage savings

Assume the following hypothetical rates:

| Storage type                | Volume | Cost/TB/month | Monthly cost |
| --------------------------- | ------ | ------------- | ------------ |
| Current warehouse storage   | 500 TB | $25           | $12,500      |
| Optimized warehouse storage | 250 TB | $25           | $6,250       |
| Object storage              | 250 TB | $5            | $1,250       |

[data-warehouse-diagram:warehouse-cost-storage-savings]

**Potential storage savings: $5,000 per month, or 40%.**

However, these rates are illustrative rather than actual vendor prices. The net savings must account for external queries, data retrieval, metadata operations, data transfer and archive maintenance.

### 5.7 Production considerations

I would not archive data purely because it is old.

Historical data may be required for:

- Year-over-year comparisons.
- Financial reconciliation.
- Regulatory audits.
- Fraud detection.
- Machine learning training.
- Historical customer analysis.
- Legal retention requirements.

I would establish separate access SLAs for hot, warm and cold datasets before migrating them.

[data-warehouse-diagram:warehouse-cost-archive-validation]

## 6. How would you optimize idle compute consumption?

Compute resources that remain active without performing useful work are a major source of avoidable warehouse expenditure.

### 6.1 Analyze workload utilization throughout the day

Consider the following representative daily utilization pattern.

[data-warehouse-diagram:warehouse-cost-utilization]

The collapsed chart contains time/axis labels but no usable per-period utilization measurements, so no hourly series is inferred.

Provisioning the entire warehouse for peak utilization around the clock results in unnecessary cost during low-traffic periods.

However, low CPU utilization alone does not prove that capacity is unnecessary. Queries may be constrained by memory, storage I/O, network communication or concurrency.

### 6.2 Redshift compute optimization

#### Provisioned Redshift

I would evaluate:

- Scheduled pause and resume for eligible noncontinuous clusters.
- Elastic resizing where appropriate.
- Right-sizing the number and type of nodes.
- Automatic Workload Management.
- Concurrency scaling.
- Reserved capacity for predictable, sustained workloads.

Suppose a development cluster costs $10 per hour but is required for only eight hours per weekday.

| Configuration                    | Monthly active hours | Cost   |
| -------------------------------- | -------------------- | ------ |
| Running continuously             | 720                  | $7,200 |
| Scheduled operation, 22 weekdays | 176                  | $1,760 |

Potential on-demand compute savings:

**($7,200 − $1,760) / $7,200 × 100 = 75.56 percent.**

Storage charges and existing capacity commitments may continue even while a cluster is paused.

I would not pause a production cluster that supports continuous CDC or 24-hour operational reporting.

#### Redshift Serverless

For intermittent or variable workloads, I would benchmark Redshift Serverless.

I would tune:

- Base RPU capacity.
- Maximum RPU capacity.
- Price-performance settings.
- Usage limits.
- Connection pooling.
- Workgroup isolation.

Redshift Serverless avoids the need to manually pause and resume compute. Its billing model and scaling controls make it attractive for variable workloads, although sustained utilization may favor committed or provisioned capacity.

### 6.3 Snowflake compute optimization

Snowflake provides independent virtual warehouses that can be suspended and resumed automatically.

```sql
ALTER WAREHOUSE ETL_WH
SET AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;
```

I would configure different policies for different workload types.

| Warehouse        | Illustrative auto-suspend | Reason                                |
| ---------------- | ------------------------- | ------------------------------------- |
| Development      | 60 seconds                | Intermittent usage                    |
| Batch ETL        | 60 seconds                | Predictable batch execution           |
| Ad hoc analytics | 300 seconds               | Irregular query patterns              |
| Production BI    | 600 seconds               | Preserve cache and reduce cold starts |

These settings are starting points, not universal recommendations.

Snowflake standard virtual warehouses incur a 60-second minimum charge whenever compute resumes. Suspending also discards the warehouse's local data cache, so aggressively suspending a frequently queried warehouse can increase costs or latency.

#### Warehouse right-sizing

A smaller warehouse is not necessarily cheaper.

Assume illustrative credit consumption for standard warehouses:

### Snowflake warehouse cost comparison

Monthly executions

Cost per credit ($)

| Warehouse | Runtime | Credits/run | Monthly cost |
| --------- | ------- | ----------- | ------------ |
| Small     | 60 min  | 2.00        | $600         |
| Medium    | 25 min  | 1.67        | $500         |
| Large     | 10 min  | 1.33        | $400         |
| X-Large   | 8 min   | 2.13        | $640         |

One consistent hypothetical setup reproducing the table is one hundred executions/month, $3/credit and standard illustrative rates of 2, 4, 8 and 16 credits/hour. Calculate costs from the unrounded runtime/rate product, then round credits/run for display; for example Medium uses 1.6667 credits, not exactly 1.67. These are not current vendor quotes. Illustrative isolated executions, excluding idle time, maintenance and other service charges.

[data-warehouse-diagram:warehouse-cost-compute-sizing]

In this example, the Large warehouse provides the lowest cost per completed workload, despite its higher hourly credit rate.

The correct optimization target is **cost per completed workload**, not hourly compute price.

### 6.4 BigQuery compute optimization

For BigQuery on-demand pricing, there is no continuously running dedicated warehouse to suspend. Optimization primarily focuses on reducing billed bytes and avoiding unnecessary jobs.

For capacity-based pricing, I would optimize:

- Baseline slot capacity.
- Autoscaling limits.
- Idle slot sharing.
- Reservation assignments.
- Capacity commitments.
- Workload scheduling.

Consider the following example:

| Workload         | Baseline slots | Maximum slots |
| ---------------- | -------------- | ------------- |
| Critical BI      | 300            | 800           |
| Production ETL   | 400            | 1,500         |
| Ad hoc analytics | 0              | 500           |
| Development      | 0              | 200           |

Critical workloads receive predictable baseline capacity, while less important workloads use elastic capacity.

BigQuery supports baseline capacity, autoscaling and eligible idle-slot sharing, allowing different workload isolation and utilization strategies.

I would not reduce baseline capacity until testing demonstrates that peak concurrent workloads can still satisfy their SLAs.

### 6.5 Implement workload isolation

[data-warehouse-diagram:warehouse-cost-workload-isolation]

I would isolate workloads using:

| Platform  | Isolation mechanism                          |
| --------- | -------------------------------------------- |
| Redshift  | WLM queues, dedicated workgroups or clusters |
| Snowflake | Separate virtual warehouses                  |
| BigQuery  | Reservations and project assignments         |

Isolation prevents expensive backfills and exploratory analytics from competing directly with business-critical reporting.

However, excessive isolation can fragment capacity and increase idle expenditure. I would balance isolation against resource-sharing efficiency.

## 7. How would you evaluate materialized views and pre-aggregations?

Materialized views and aggregated tables can dramatically reduce repeated query processing.

However, precomputation is beneficial only when the query savings exceed the cost of maintaining and storing the precomputed data.

### 7.1 Identify candidate workloads

Strong candidates include:

- Frequently refreshed dashboards.
- Repeated fact-to-dimension joins.
- Daily revenue calculations.
- Monthly customer summaries.
- Product-level sales reporting.
- Expensive aggregations over billions of records.

Poor candidates include infrequently executed queries, constantly changing query patterns and datasets where maintenance costs exceed the saved compute.

### 7.2 Example: Transaction reporting

Suppose a fact table contains 10 billion transactions, while dashboards require daily revenue by region and product.

Without pre-aggregation:

```sql
SELECT
    transaction_date,
    region_id,
    product_id,
    CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS revenue,
    COUNT(*) - COUNT(amount) AS missing_amount_rows,
    COUNT(*) AS transaction_count
FROM fact_transactions
WHERE transaction_date >= '2026-12-01'
GROUP BY
    transaction_date,
    region_id,
    product_id;
```

Assume every execution scans 2 TB.

Instead, create a pre-aggregated dataset.

```sql
CREATE MATERIALIZED VIEW daily_sales_summary AS
SELECT
    transaction_date,
    region_id,
    product_id,
    SUM(amount) AS revenue,
    COUNT(*) AS transaction_count,
    COUNT(amount) AS known_amount_count
FROM fact_transactions
GROUP BY
    transaction_date,
    region_id,
    product_id;
```

The repaired summary stores the count of known monetary inputs alongside SUM(amount). Consumers recombine counts before certifying a rolled-up revenue value, so a missing amount cannot silently become a partial financial total. Validate the chosen platform's materialized-view definition/refresh restrictions; use an ETL-managed summary with the same contract where needed. The dashboard can then query the summary:

```sql
SELECT transaction_date, region_id,
       CASE WHEN SUM(transaction_count) = SUM(known_amount_count)
            THEN SUM(revenue) END AS total_revenue,
       SUM(transaction_count) - SUM(known_amount_count) AS missing_amount_rows
FROM daily_sales_summary
WHERE transaction_date >= '2026-12-01'
GROUP BY transaction_date, region_id;
```

Assume the new query scans only 2 GB.

[data-warehouse-diagram:warehouse-cost-pre-aggregation]

The actual execution speed and cost reduction may differ because aggregation, caching, refresh and compute billing also influence the result.

### 7.3 Calculate the return on investment

The net benefit of a materialized view is:

**Net savings S = N × (C_o − C_m) − C_r − C_s.**

Where:

- `N` = Number of queries per month.
- `C_o` = Original query cost.
- `C_m` = Materialized query cost.
- `C_r` = Monthly refresh cost.
- `C_s` = Monthly storage cost.

[data-warehouse-diagram:warehouse-cost-mv-roi]

One hypothetical set of inputs reproduces the pasted result: ten thousand queries/month, $0.50/original query, $0.02/summary query, $300/month refresh and $50/month storage. Original cost is $5,000; optimized query plus maintenance/storage cost is $550; savings are $4,450 or 89 percent. At $0.48 saved per query and $350 fixed monthly overhead, the first whole-query break-even count is 730 executions. These are illustrative assumptions, not measured prices.

### 7.4 Platform-specific implementation

| Capability                | Redshift                           | Snowflake                            | BigQuery                                     |
| ------------------------- | ---------------------------------- | ------------------------------------ | -------------------------------------------- |
| Materialized views        | Supported                          | Supported, with edition requirements | Supported                                    |
| Automatic query rewriting | Supported for eligible queries     | Supported for eligible queries       | Smart tuning for eligible queries            |
| Incremental maintenance   | Supported for eligible definitions | Automatically maintained             | Supported for eligible definitions           |
| Complex precomputation    | ETL-managed summary tables         | Dynamic tables or ETL-managed tables | Scheduled queries or managed transformations |
| Maintenance consideration | Refresh compute                    | Serverless maintenance credits       | Refresh compute and storage                  |

Snowflake materialized views generally operate over a single base table and have SQL restrictions. Complex multi-table transformations may be better suited to dynamic tables or explicitly managed aggregate tables.

BigQuery materialized views also have definition and incremental-refresh restrictions. Redshift can automatically create materialized views for eligible recurring workloads.

### 7.5 Manage data freshness

Consider the following business requirements:

| Dataset                     | Required freshness | Precomputation strategy        |
| --------------------------- | ------------------ | ------------------------------ |
| Operational revenue         | 5 minutes          | Frequent incremental refresh   |
| Executive dashboards        | 15 minutes         | Incremental summary refresh    |
| Daily finance reports       | 24 hours           | Scheduled daily aggregation    |
| Historical trends           | 24 hours           | Daily or weekly refresh        |
| Annual regulatory reporting | On demand          | Exact reproducible aggregation |

I would not refresh every materialized dataset every minute simply because the platform supports frequent refresh.

Refresh frequency should be determined by business freshness requirements.

### 7.6 Handle late-arriving data and CDC

Pre-aggregations become more complex when source records can be updated or deleted.

For example, suppose a transaction originally worth ₹10,000 is corrected to ₹8,000.

Simply adding the new ₹8,000 record to the existing aggregate produces an incorrect result.

The aggregation must either:

- Remove the old contribution and apply the new contribution.
- Recompute the affected partition.
- Use platform-supported maintenance that correctly handles the update.

I would also validate non-additive metrics carefully. For example, summing daily distinct customer counts does not produce the monthly distinct customer count.

[data-warehouse-diagram:warehouse-cost-cdc-aggregate]

## 8. How would you measure performance before and after optimization?

Performance measurement is critical because cost reduction alone cannot demonstrate that business SLAs remain satisfied.

### 8.1 Establish a representative benchmark

I would create a benchmark workload containing:

- High-frequency BI queries.
- Complex analytical joins.
- Incremental ingestion.
- ETL transformations.
- Financial reconciliation.
- Historical reports.
- Peak-concurrency workloads.
- Month-end processing.
- Failure and retry scenarios.

The same logical workload, data snapshot and concurrency pattern should be executed before and after optimization.

### 8.2 Collect comprehensive performance metrics

| Category    | Metrics                                               |
| ----------- | ----------------------------------------------------- |
| Cost        | Total monthly cost, cost per query, cost per pipeline |
| Latency     | P50, P95, P99 response time                           |
| Throughput  | Queries per second, records processed per second      |
| Compute     | CPU utilization, credits, RPU-hours, slot-hours       |
| Storage     | Bytes scanned, total stored bytes                     |
| Memory      | Memory pressure, disk spill                           |
| Network     | Shuffle volume, redistribution volume                 |
| Reliability | Failed queries, retries, availability                 |
| Freshness   | CDC lag, ETL completion delay                         |
| Correctness | Row counts, checksums, financial totals               |

Average query latency is insufficient because it can conceal degradation during peak traffic.

For example, an average query latency of two seconds may coexist with a P99 latency of 60 seconds.

### 8.3 Control benchmark conditions

I would ensure that comparisons account for:

- Cold-cache and warm-cache execution.
- Identical input data and query parameters.
- Equivalent concurrent workloads.
- Comparable ingestion rates.
- Identical data correctness requirements.
- Background maintenance activity.
- Autoscaling behavior.
- Query retries.
- Seasonal business demand.

A query benchmark executed with result caching enabled should not be compared directly with an uncached baseline.

I would measure both cold and warm execution separately.

[data-warehouse-diagram:warehouse-cost-benchmark]

### 8.4 Compare baseline and optimized performance

Consider the following hypothetical results:

| Metric                   | Before  | After   | SLA            | Result |
| ------------------------ | ------- | ------- | -------------- | ------ |
| BI P95 latency           | 2.8 sec | 1.9 sec | Under 3 sec    | Pass   |
| Operational P95 latency  | 4.5 sec | 3.2 sec | Under 5 sec    | Pass   |
| Hourly ETL runtime       | 28 min  | 16 min  | Under 30 min   | Pass   |
| CDC freshness            | 3 min   | 2 min   | Under 5 min    | Pass   |
| Historical query latency | 30 sec  | 42 sec  | Under 60 sec   | Pass   |
| Peak concurrent queries  | 200     | 200     | At least 200   | Pass   |
| Financial reconciliation | 100%    | 100%    | 100%           | Pass   |
| Query success rate       | 99.95%  | 99.97%  | At least 99.9% | Pass   |

[data-warehouse-diagram:warehouse-cost-latency]

Notice that historical reporting becomes slightly slower due to cheaper storage, but remains comfortably within its agreed SLA.

That is an acceptable cost-performance trade-off, provided business users have agreed to that SLA.

### 8.5 Normalize cost against business workload

Suppose monthly spending decreases from $100,000 to $80,000, but transaction volume falls by 40%.

The apparent 20% savings may not represent genuine efficiency improvement.

I would therefore track unit economics:

**Cost per million records = processing cost / (records processed / 1,000,000).**

Additional useful KPIs include:

| Unit economics metric       | Purpose                    |
| --------------------------- | -------------------------- |
| Cost per 1,000 BI queries   | Reporting efficiency       |
| Cost per million CDC events | Ingestion efficiency       |
| Cost per TB transformed     | ETL efficiency             |
| Cost per active tenant      | SaaS workload efficiency   |
| Cost per completed pipeline | Pipeline efficiency        |
| Cost per successful report  | Business output efficiency |

These metrics allow meaningful comparisons even when workload volumes grow or fluctuate.

[data-warehouse-diagram:warehouse-cost-unit-economics]

## 9. Complete cost reduction example: $100,000 to $50,000

Consider the enterprise warehouse introduced earlier.

After identifying inefficient workloads, I would establish the following optimization targets.

| Cost category                  | Before       | After       | Savings     |
| ------------------------------ | ------------ | ----------- | ----------- |
| ETL transformations            | $35,000      | $16,000     | $19,000     |
| BI and reporting               | $25,000      | $12,000     | $13,000     |
| Ad hoc analytics               | $15,000      | $8,000      | $7,000      |
| Idle compute                   | $12,000      | $4,000      | $8,000      |
| Storage                        | $10,000      | $6,000      | $4,000      |
| Maintenance and other services | $3,000       | $4,000      | -$1,000     |
| **Total**                      | **$100,000** | **$50,000** | **$50,000** |

[data-warehouse-diagram:warehouse-cost-savings]

The maintenance cost increases because the optimized architecture introduces additional aggregate refreshes, clustering and monitoring.

Nevertheless, overall expenditure decreases substantially.

This is an important principle: **individual service costs may increase while total system cost decreases.**

The example represents a target scenario, not guaranteed savings. Actual savings depend on the existing workload efficiency, billing model and achievable reduction in paid capacity.

## 10. Production implementation roadmap

I would implement the optimization gradually rather than making all changes simultaneously.

[data-warehouse-diagram:warehouse-cost-roadmap]

This is an illustrative implementation roadmap for a large enterprise environment. The actual sequence and duration depend on system complexity and change-management requirements.

### 10.1 Canary deployment

For major query and physical table changes, I would use controlled rollout.

[data-warehouse-diagram:warehouse-cost-canary]

For data transformations, shadow execution should not introduce duplicate production writes or external side effects.

I would retain the original tables or configuration until the optimized system has passed correctness and SLA validation.

## 11. How would you prevent costs from increasing again?

Cost optimization must become a continuous engineering practice rather than a one-time activity.

### 11.1 Implement platform-level cost guardrails

| Control              | Redshift                      | Snowflake                | BigQuery                            |
| -------------------- | ----------------------------- | ------------------------ | ----------------------------------- |
| Budget alerts        | AWS Budgets                   | Snowflake Budgets        | Cloud Billing budgets               |
| Query restrictions   | Query monitoring rules        | Statement timeouts       | Custom quotas and query controls    |
| Compute limits       | RPU limits and usage controls | Resource monitors        | Reservation capacity limits         |
| Automatic suspension | Scheduled pause               | Auto-suspend             | Not applicable to on-demand queries |
| Cost attribution     | Resource and query metadata   | Query and warehouse tags | Labels and billing export           |
| Scan controls        | Query monitoring rules        | Pruning monitoring       | Maximum bytes billed                |

Budget alerts do not necessarily stop resource consumption. For example, Google Cloud Billing budgets are primarily alerting mechanisms, while Snowflake resource monitors do not cover every serverless service.

I would avoid automatically terminating Tier 1 production workloads solely because they exceed a financial threshold.

[data-warehouse-diagram:warehouse-cost-guardrails]

### 11.2 Introduce automated SQL validation

In CI/CD, I would check for patterns such as:

[data-warehouse-diagram:warehouse-cost-regression-gates]

For BigQuery, dry runs can help estimate processed bytes before execution. For other platforms, execution plans and representative query benchmarks can be incorporated into deployment validation.

### 11.3 Implement cost anomaly detection

Example monitoring thresholds:

| Metric                        | Alert condition                       |
| ----------------------------- | ------------------------------------- |
| Daily warehouse cost          | More than 25% above expected baseline |
| Query cost                    | More than 2× historical median        |
| ETL cost per million records  | More than 20% increase                |
| Idle compute expenditure      | More than 10% of compute cost         |
| Materialized view maintenance | Exceeds measured query savings        |
| BI P95 latency                | Approaches or exceeds the SLA         |
| CDC lag                       | Exceeds freshness SLA                 |

The anomaly detection system should consider weekday patterns, month-end workloads, business growth and scheduled backfills to avoid unnecessary alerts.

### 11.4 Maintain a centralized FinOps dashboard

[data-warehouse-diagram:warehouse-cost-finops]

The hypothetical post-optimization dashboard shows $50,000 monthly cost, $600,000 annualized savings, 1.9-second BI P95 against three seconds, and two-minute freshness against five minutes. Current categories are ETL $16,000, BI $12,000, ad hoc $8,000, storage $6,000, idle $4,000 and maintenance $4,000. The collapsed cost chart contains no month-by-month values, so no intermediate trend is inferred.

The dashboard should combine actual billing records, operational telemetry, workload ownership and SLA metrics rather than showing infrastructure expenditure in isolation.

## 12. Common mistakes to avoid

| Mistake                                              | Consequence                                    |
| ---------------------------------------------------- | ---------------------------------------------- |
| Reducing compute capacity before optimizing queries  | Increased latency and pipeline failures        |
| Optimizing based only on average latency             | Peak-hour SLA violations                       |
| Clustering every Snowflake table                     | Unnecessary maintenance credits                |
| Archiving all historical data                        | Slow historical reporting and audit issues     |
| Disabling all idle compute aggressively              | Cold starts and cache loss                     |
| Creating too many materialized views                 | Increased refresh and storage costs            |
| Assuming fewer scanned bytes always reduces the bill | Fixed capacity charges may remain unchanged    |
| Using approximate metrics for financial reporting    | Incorrect business results                     |
| Purchasing long-term commitments too early           | Paying for capacity that is no longer required |
| Ignoring retries and failed queries                  | Hidden compute expenditure                     |
| Comparing cached and uncached benchmarks             | Misleading performance results                 |

A particularly important distinction is between **resource efficiency and realized financial savings**.

For example, reducing BigQuery slot consumption by 50% or Redshift query execution time by 50% does not automatically reduce the bill by 50% if the organization continues paying for the same fixed compute capacity.

After optimizing workload efficiency, I would explicitly right-size paid capacity to convert resource savings into financial savings.

[data-warehouse-diagram:warehouse-cost-efficiency-vs-bill]

## 13. Final comparison: Cost optimization across Redshift, Snowflake and BigQuery

| Optimization area            | Redshift                        | Snowflake                              | BigQuery                           |
| ---------------------------- | ------------------------------- | -------------------------------------- | ---------------------------------- |
| Eliminate unnecessary scans  | Sort keys, column selection     | Micro-partition pruning                | Partitioning, clustering           |
| Reduce network overhead      | Distribution keys               | Join optimization                      | Shuffle and broadcast optimization |
| Optimize idle compute        | Pause/resume, Serverless        | Auto-suspend and resume                | Baseline slot optimization         |
| Right-size compute           | Nodes or RPUs                   | Warehouse size                         | Reservations and slots             |
| Optimize historical storage  | S3 and external querying        | External or Iceberg tables             | Long-term storage and BigLake      |
| Optimize repeated queries    | Materialized views              | Materialized views, dynamic tables     | Materialized views, BI Engine      |
| Reduce ETL processing        | CDC and incremental loads       | Streams, tasks, incremental processing | Incremental MERGE, CDC             |
| Workload isolation           | WLM and workgroups              | Virtual warehouses                     | Reservations                       |
| Cost attribution             | AWS billing and query telemetry | Credit attribution                     | Billing export and job metadata    |
| Optimize predictable pricing | Reserved capacity               | Contract and capacity pricing          | Capacity commitments               |

## 14. Interview-ready answer

If I were asked to reduce data warehouse costs by 50% without compromising business SLAs, I would begin by establishing a detailed cost and performance baseline.

First, I would identify the most expensive workloads using Redshift system views, Snowflake query attribution history, or BigQuery job metadata. I would prioritize aggregate workload cost rather than individual query duration.

Second, I would eliminate unnecessary computation through column projection, partition pruning, incremental ETL, efficient joins, and shared transformations.

Third, I would optimize physical table organization using Redshift distribution and sort keys, Snowflake clustering, or BigQuery partitioning and clustering.

Fourth, I would introduce data lifecycle management by retaining frequently accessed data in native warehouse storage and moving eligible historical data to cheaper storage, while preserving reporting and compliance requirements.

Fifth, I would optimize compute consumption through right-sizing, autoscaling, scheduled operation, workload isolation, and appropriate capacity commitments.

Sixth, I would implement materialized views and pre-aggregations for recurring analytical workloads, ensuring that the query savings exceed refresh and storage costs.

Finally, I would validate every optimization against P95 and P99 latency, data freshness, throughput, peak concurrency, correctness, reliability and actual billed expenditure. Changes would be deployed incrementally with rollback mechanisms and continuously monitored through a centralized FinOps dashboard.

**My objective would not simply be to reduce infrastructure spending by 50%. It would be to deliver the same or better business outcomes at half the cost, without sacrificing data correctness, reliability, scalability or agreed SLAs.**

### Official references

- [Redshift query history](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_HISTORY.html)
- [Snowflake query attribution](https://docs.snowflake.com/en/sql-reference/account-usage/query_attribution_history)
- [Snowflake warehouse sizing, billing and cache](https://docs.snowflake.com/en/user-guide/warehouses-considerations)
- [BigQuery job metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs)
- [BigQuery storage pricing and eligibility](https://cloud.google.com/bigquery/pricing)

Examples, rates, savings, capacities and SLAs are illustrative. The SQL/configuration snippets are documentation only and have not been executed against live billing, storage or warehouse infrastructure.
