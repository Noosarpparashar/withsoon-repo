# BigQuery monthly costs have increased significantly despite unchanged data volume. How would you investigate?

## 1. Understanding the problem

BigQuery costs are not directly proportional to the amount of data stored. Even if the volume of stored data remains unchanged, costs can increase significantly because of changes in query execution patterns, resource allocation, ingestion mechanisms, transformation workloads, and storage billing characteristics.

I would investigate the problem across seven major dimensions.

| Cost dimension      | Potential root cause                                                |
| ------------------- | ------------------------------------------------------------------- |
| Query processing    | Full table scans, inefficient SQL, missing partition filters        |
| Query frequency     | More users, applications, scheduled queries and retries             |
| BI workloads        | Frequent dashboard refreshes and disabled caching                   |
| ETL workloads       | Repeated MERGE operations scanning historical data                  |
| Compute capacity    | Increased baseline slots, autoscaling or edition changes            |
| Streaming ingestion | Additional ingestion, duplicate events or CDC processing            |
| Storage             | Temporary tables, historical versions, snapshots and active storage |

The first objective is to determine whether the increase originates from **more work being performed, more resources being allocated, or a change in the effective price of those resources.**

For example, consider the following hypothetical production environment.

[data-warehouse-diagram:bq-finops-overview]

Stored business data remains one hundred TB while the hypothetical monthly bill rises from ten thousand to twenty-five thousand dollars: fifteen thousand dollars more, a 150% increase. The exact category breakdown appears in section 2. These illustrative examples are separate scenarios, not a measured account reconciliation.

In this example, investigating storage alone would be a mistake. Query processing, reservations and streaming account for most of the increase.

## 2. Start with Cloud Billing to identify the source of the increase

Before investigating individual queries, I would establish exactly which billing components have increased.

### 2.1 Enable Cloud Billing export

Google Cloud allows detailed billing information to be exported into BigQuery for programmatic analysis.

The exported data contains information such as:

- Project ID
- Service description
- SKU ID and description
- Usage quantity
- Usage timestamps
- Cost
- Credits and discounts
- Labels
- Geographic location
- Invoice month

Cloud Billing supplies financial charges and credits; INFORMATION_SCHEMA supplies operational consumption and configuration. Reconcile both with the same account, currency, projects, regions and period. A usage-month view is not an invoice-month reconciliation. [Billing export fields](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery-tables/standard-usage).

### 2.2 Compare monthly costs by SKU

```sql
SELECT
    DATE_TRUNC(DATE(usage_start_time), MONTH) AS usage_month,
    project.id AS project_id,
    service.id AS service_id,
    service.description AS service_description,
    sku.id AS sku_id,
    sku.description AS sku_description,
    currency,
    ROUND(SUM(cost), 2) AS cost_before_credits,
    ROUND(SUM(cost + IFNULL(
        (SELECT SUM(c.amount) FROM UNNEST(credits) AS c), 0
    )), 2) AS net_cost
FROM `billing_project.billing_dataset.gcp_billing_export_v1_ACCOUNT_ID`
WHERE STARTS_WITH(service.description, 'BigQuery')
  AND usage_start_time >= TIMESTAMP('2026-10-01')
  AND usage_start_time < TIMESTAMP('2026-12-01')
GROUP BY 1, 2, 3, 4, 5, 6, 7
ORDER BY usage_month, currency, net_cost DESC;
```

### Example output

| Billing category    | October     | November    | Increase    |
| ------------------- | ----------- | ----------- | ----------- |
| On-demand analysis  | $4,000      | $10,000     | $6,000      |
| Compute capacity    | $3,500      | $8,000      | $4,500      |
| Storage             | $2,000      | $2,500      | $500        |
| Streaming and other | $500        | $4,500      | $4,000      |
| **Total**           | **$10,000** | **$25,000** | **$15,000** |

This immediately helps prioritize the investigation.

[data-warehouse-diagram:bq-finops-billing]

### 2.3 Check whether usage or pricing has changed

Even if resource consumption remains unchanged, the bill can increase due to an expired discount, exhausted credits, commitment expiry, migration to a different BigQuery edition or pricing changes.

I would compare the usage quantity and effective unit price for each SKU, using consistent pricing units.

**Cost = usage quantity × effective unit price**, with credits/adjustments reconciled separately.

Compare equivalent intervals and daily rates: October has thirty-one days and November thirty. Keep currencies separate, inspect credit/commitment/adjustment changes and use matching SKU pricing units. The revised SQL names SUM(cost) cost_before_credits; it is not necessarily undiscounted list-price gross cost. The service-name prefix is an exploratory scope: inventory actual billed service IDs/SKUs and expand it for related services rather than treating the result as the whole invoice.

For invoice reconciliation, I would use `invoice.month`; for workload investigation, I would primarily use usage timestamps.

## 3. Are users scanning entire tables?

One of the most common reasons for increased BigQuery on-demand costs is inefficient query execution.

Suppose a table contains 100 TB of historical transaction data, but users typically need only the last day's transactions.

If partition pruning stops working, queries may scan historical data unnecessarily, even though the underlying data volume has not changed.

### 3.1 Identify expensive users and queries

BigQuery provides job-level execution information through `INFORMATION_SCHEMA.JOBS_BY_PROJECT`.

```sql
SELECT
    user_email,
    COUNT(*) AS query_count,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_byte_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    ROUND(
        SUM(total_bytes_processed) / POW(1024, 4), 2
    ) AS processed_tib,

    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4), 2
    ) AS billed_tib,

    ROUND(
        SUM(total_slot_ms) / 3600000, 2
    ) AS slot_hours

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 30 DAY
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND error_result IS NULL
    AND statement_type IS DISTINCT FROM 'SCRIPT'

GROUP BY user_email

ORDER BY billed_tib DESC;
```

Example output:

| User              | Queries | TiB billed | Slot-hours |
| ----------------- | ------- | ---------- | ---------- |
| reporting-service | 50,000  | 900        | 3,200      |
| airflow-service   | 12,000  | 700        | 2,500      |
| analyst1          | 500     | 350        | 800        |
| analyst2          | 1,200   | 100        | 200        |

This helps identify whether the cost originates from automated applications, ETL pipelines, or individual analysts.

Exclude parent SCRIPT jobs without excluding null statement types. Some protected queries hide byte statistics; null is unknown, not zero. The revised aggregations expose missing-metric counts so their sums cannot be mistaken for complete totals. Failed jobs are excluded from the first successful-query cohort and should be investigated separately. [Job statistics and script accounting](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs).

### 3.2 Identify individual expensive queries

```sql
SELECT
    job_id,
    user_email,
    creation_time,
    statement_type,
    state,
    error_result,
    reservation_id,
    query,

    ROUND(
        total_bytes_processed / POW(1024, 4), 3
    ) AS processed_tib,

    ROUND(
        total_bytes_billed / POW(1024, 4), 3
    ) AS billed_tib,

    ROUND(
        total_slot_ms / 3600000, 3
    ) AS slot_hours

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND job_type = 'QUERY'
    AND statement_type IS DISTINCT FROM 'SCRIPT'

ORDER BY total_bytes_billed DESC NULLS LAST

LIMIT 100;
```

The individual-query view retains state and error details, including running/failed jobs; their partial or missing metrics are not final costs. For capacity workloads, also rank by total_slot_ms. Neither bytes billed nor slot milliseconds alone reconciles a mixed-mode invoice.

### 3.3 Investigate partition pruning

Consider the following table:

```sql
CREATE TABLE warehouse.transactions
(
    transaction_id STRING NOT NULL,
    customer_id STRING,
    transaction_date DATE NOT NULL,
    amount NUMERIC NOT NULL,
    country STRING,
    currency STRING NOT NULL,
    updated_at TIMESTAMP NOT NULL,
    source_sequence INT64 NOT NULL
)
PARTITION BY transaction_date
CLUSTER BY customer_id, country;
```

The following unbounded query is a scan-pattern anti-example before require_partition_filter is enabled. It will be rejected after that guardrail is enabled:

```sql
SELECT *
FROM warehouse.transactions
WHERE customer_id = 'C1001';
```

Although clustering may reduce the amount of data read, the absence of a date filter means that BigQuery cannot eliminate historical date partitions based on this predicate.

If the business requirement really is one selected day and the listed columns, use this narrower query. It changes the historical scope and output projection; it is not an equivalent rewrite of an all-history SELECT *. Include currency when interpreting amounts, as shown:

```sql
SELECT
    transaction_id,
    customer_id,
    amount,
    currency
FROM warehouse.transactions
WHERE transaction_date = DATE '2026-12-12'
  AND customer_id = 'C1001';
```

### Impact of partition pruning

[data-warehouse-diagram:bq-finops-pruning]

This separate model uses thirty equal one-TB daily partitions. Selecting one day reduces eligible partition data from thirty TB to one TB.

Assuming equally sized partitions and the same projected columns, this represents a 96.7% reduction before other optimizations.

Pruning depends on an eligible partition predicate; confirm it with a dry run and actual statistics. The date-filter and column-projection benefits are separate. [Partition-query guidance](https://docs.cloud.google.com/bigquery/docs/querying-partitioned-tables).

### 3.4 Check partition filter enforcement

```sql
SELECT
    table_name,
    option_name,
    option_value

FROM
    `my_project.warehouse.INFORMATION_SCHEMA.TABLE_OPTIONS`

WHERE
    option_name = 'require_partition_filter';
```

Enable mandatory partition filtering:

```sql
ALTER TABLE warehouse.transactions
SET OPTIONS (
    require_partition_filter = TRUE
);
```

Now queries must contain an eligible partition-elimination predicate.

However, this does not guarantee that queries are inexpensive. A user could still supply a filter covering several years.

I would therefore combine mandatory partition filters with maximum bytes billed, query review and workload monitoring.

### 3.5 Investigate other query regressions

Other common problems include:

| Problem                                  | Consequence                              | Solution                      |
| ---------------------------------------- | ---------------------------------------- | ----------------------------- |
| `SELECT *`                               | Unnecessary column scans                 | Explicit column projection    |
| `LIMIT 100` on a large unclustered table | May still scan the full selected columns | Apply selective filters       |
| Unbounded date ranges                    | Historical partition scans               | Restrict date ranges          |
| Changed underlying views                 | More tables or columns scanned           | Review view definitions       |
| Dynamic partition predicates             | Partition pruning may be ineffective     | Use eligible constant filters |
| Nonselective clustering filters          | Excessive block scans                    | Improve clustering strategy   |
| Repeated transformations                 | Duplicate computation                    | Materialize reusable results  |
| Exploding joins                          | Excessive intermediate computation       | Deduplicate and pre-aggregate |

I would use dry runs to validate changes in estimated bytes processed and execution graphs to validate changes in compute consumption.

## 4. Has query frequency increased?

Even when every query remains equally efficient, an increase in the number of executions directly increases on-demand processing costs and can drive additional autoscaling under capacity-based pricing.

For on-demand workloads:

**Total bytes billed = query count × average bytes billed per query.**

### Example

| Metric                        | Previous month | Current month |
| ----------------------------- | -------------- | ------------- |
| Data stored                   | 100 TB         | 100 TB        |
| Queries per day               | 1,000          | 5,000         |
| Average data billed per query | 10 GiB         | 10 GiB        |
| Monthly queries               | 30,000         | 150,000       |
| Monthly data billed           | 293 TiB        | 1,465 TiB     |

With thirty days and ten GiB billed per query, thirty thousand queries bill 292.96875 TiB and 150 thousand bill 1,464.84375 TiB. The table rounds those values; workload increases five times.

### 4.1 Monitor daily query frequency

```sql
SELECT
    DATE(creation_time) AS query_date,

    COUNT(*) AS total_queries,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_byte_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    COUNT(DISTINCT user_email) AS unique_users,

    COUNTIF(cache_hit = TRUE) AS cached_queries,

    COUNTIF(error_result IS NOT NULL) AS failed_queries,

    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4), 2
    ) AS billed_tib,

    ROUND(
        AVG(total_bytes_billed) / POW(1024, 3), 2
    ) AS avg_billed_gib,

    ROUND(
        SUM(total_slot_ms) / 3600000, 2
    ) AS slot_hours

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 60 DAY
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND statement_type IS DISTINCT FROM 'SCRIPT'

GROUP BY query_date

ORDER BY query_date;
```

[data-warehouse-diagram:bq-finops-frequency]

The source describes a hypothetical change point on November 16 but supplies no daily sample values. Compare the actual before/after series and normalize incomplete days; the diagram is a diagnostic path, not fabricated trend data.

Once I identify the date on which query frequency increased, I would correlate it with application deployments, Airflow DAG changes, dashboard configuration changes and newly onboarded consumers.

### 4.2 Identify repeatedly executed query patterns

BigQuery provides a normalized query hash that helps group structurally similar SQL statements even when their literal values differ.

For example:

```sql
SELECT currency, SUM(amount) AS total_amount
FROM warehouse.transactions
WHERE transaction_date = '2026-12-10'
GROUP BY currency;
```

```sql
SELECT currency, SUM(amount) AS total_amount
FROM warehouse.transactions
WHERE transaction_date = '2026-12-11'
GROUP BY currency;
```

These queries can belong to the same normalized query pattern.

```sql
SELECT
    query_info.query_hashes.normalized_literals
        AS query_hash,

    user_email,

    COUNT(*) AS execution_count,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_byte_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    ANY_VALUE(query) AS sample_query,

    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4), 2
    ) AS total_billed_tib,

    ROUND(
        AVG(total_bytes_billed) / POW(1024, 3), 2
    ) AS avg_billed_gib,

    ROUND(
        SUM(total_slot_ms) / 3600000, 2
    ) AS slot_hours

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 30 DAY
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND statement_type IS DISTINCT FROM 'SCRIPT'
    AND query_info.query_hashes.normalized_literals
        IS NOT NULL

GROUP BY query_hash, user_email

ORDER BY total_billed_tib DESC

LIMIT 50;
```

Normalized hashes group similar query shapes, not necessarily identical business work. They can change with views/implicit columns and are not populated for every job, including cache hits. Compare labels/application logs alongside hash cohorts; differing date literals are intentionally grouped. [Normalized query hashes](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs#schema).

### 4.3 Common causes of increased query frequency

| Cause                   | Example                                              |
| ----------------------- | ---------------------------------------------------- |
| New application         | Customer portal directly querying BigQuery           |
| Increased users         | Reporting users increased from 50 to 500             |
| Excessive retries       | Airflow repeatedly retries expensive transformations |
| Polling                 | Application checks for updated data every 10 seconds |
| Duplicate schedules     | Multiple DAGs execute the same transformation        |
| Micro-batching          | Hourly pipelines changed to one-minute execution     |
| New analytical features | AI agents repeatedly generating SQL queries          |
| Accidental backfills    | Historical processing triggered every day            |

### 4.4 Remediation

I would consolidate overlapping transformations, introduce application-level result caching, implement retry limits with exponential backoff, and use event-driven execution where appropriate.

For AI-generated SQL workloads, I would additionally enforce query budgets, maximum bytes billed, allowed datasets, time-range restrictions and per-user request limits.

## 5. Have dashboard refresh intervals changed?

BI dashboards are particularly important because one dashboard refresh can generate multiple BigQuery queries.

A dashboard containing 15 charts might generate 15 queries per refresh. Filters, interactions and drill-downs may generate additional queries.

### 5.1 Understand query amplification

Consider the following environment:

| Configuration                 | Previous   | Current   |
| ----------------------------- | ---------- | --------- |
| Dashboard sessions            | 20         | 20        |
| Queries per refresh           | 15         | 15        |
| Refresh interval              | 60 minutes | 5 minutes |
| Refreshes per session per day | 24         | 288       |
| Total queries per day         | 7,200      | 86,400    |

Changing the dashboard refresh interval from 60 minutes to five minutes produces a **12-fold increase in query executions**, assuming continuous dashboard activity.

### Worked dashboard cost estimate

[data-warehouse-diagram:bq-finops-dashboard]

The supplied outputs imply twenty continuously active sessions, fifteen queries per refresh, twenty-four active hours, a five-minute interval, zero cache hits and **two GiB billed per uncached query**. That gives 86,400 queries/day, 2,592,000 queries in thirty days and 5,062.5 TiB. At an **illustrative** 6.25 dollars/TiB, compute is 31,640.625 dollars, rounded to 31,641. This excludes allowances, discounts, storage and BI caching; substitute applicable rates and actual session activity.

### 5.2 Identify BI workloads in BigQuery

I would identify dashboard queries using service accounts, job labels, query patterns, BI application logs and project-level workload isolation.

```sql
SELECT
    TIMESTAMP_TRUNC(creation_time, HOUR)
        AS execution_hour,

    user_email,

    COUNT(*) AS query_count,
    COUNTIF(cache_hit IS NULL) AS unknown_cache_jobs,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_byte_jobs,

    ROUND(
        SAFE_DIVIDE(
            COUNTIF(cache_hit = TRUE),
            COUNTIF(cache_hit IS NOT NULL)
        ) * 100, 2
    ) AS cache_hit_percentage,

    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4), 2
    ) AS billed_tib

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND user_email = 'bi-service@my-project.iam.gserviceaccount.com'
    AND job_type = 'QUERY'
    AND statement_type = 'SELECT'
    AND state = 'DONE'
    AND error_result IS NULL

GROUP BY execution_hour, user_email

ORDER BY execution_hour;
```

### 5.3 Has query result caching stopped working?

Suppose the dashboard previously achieved a 90% cache hit rate, but now achieves only 10%.

| Metric                      | Previous | Current |
| --------------------------- | -------- | ------- |
| Total queries               | 100,000  | 100,000 |
| Cache hit rate              | 90%      | 10%     |
| Queries requiring execution | 10,000   | 90,000  |
| Relative execution workload | 1x       | 9x      |

Despite unchanged query frequency, the effective execution workload increases nine times.

Result-cache eligibility depends on the query and referenced data: table changes, disabled caching, nondeterministic expressions, SQL-text changes or recent write-optimized streaming data can prevent reuse. A reservation baseline remains billable even when a cache hit avoids query work. [Cached query results](https://docs.cloud.google.com/bigquery/docs/cached-results).

I would investigate the cache hit ratio before assuming that query complexity has increased.

[data-warehouse-diagram:bq-finops-cache]

### 5.4 Optimize dashboard architecture

A poor architecture allows every dashboard widget to independently aggregate billions of records.

[data-warehouse-diagram:bq-finops-serving]

For example, create a daily sales summary table:

```sql
CREATE OR REPLACE TABLE reporting.daily_sales_summary

PARTITION BY transaction_date
CLUSTER BY country

AS

SELECT
    transaction_date,
    country,
    currency,
    COUNT(*) AS total_transactions,
    SUM(amount) AS total_sales,
    COUNT(DISTINCT customer_id) AS unique_customers

FROM warehouse.transactions
WHERE transaction_date >= DATE '2026-10-01'
  AND transaction_date < CURRENT_DATE()

GROUP BY transaction_date, country, currency;
```

This is an initial bootstrap of the explicit October-1-to-current-UTC-date range, excluding today; it satisfies the earlier required partition predicate. It is not an unlimited all-history build or a daily CREATE OR REPLACE recipe. Create needed datasets first, agree the full intended bootstrap range, then incrementally replace only affected complete summary partitions. Group money by currency and preserve the source business grain. COUNT(DISTINCT customer_id) is exact for each date/country/currency group but cannot be summed into an exact distinct-customer total across groups. An alias such as total_sales does not define accounting revenue.

The dashboard can then query the aggregated table:

```sql
SELECT transaction_date, currency, SUM(total_sales) AS total_amount
FROM reporting.daily_sales_summary
WHERE transaction_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 30 DAY)
  AND transaction_date < CURRENT_DATE()
GROUP BY transaction_date, currency;
```

### Design trade-offs

| Technique                 | Advantage                          | Trade-off                         |
| ------------------------- | ---------------------------------- | --------------------------------- |
| Increase refresh interval | Fewer queries                      | Less fresh reporting              |
| Materialized views        | Managed precomputation             | Refresh costs and SQL limitations |
| Aggregate tables          | Predictable query costs            | Additional pipeline maintenance   |
| BI Engine                 | Low-latency analytical queries     | Additional capacity cost          |
| Application caching       | Avoids repeated BigQuery execution | Cache invalidation complexity     |
| BI extracts               | Reduces live query traffic         | Data freshness limitations        |

I would define different freshness SLAs for different dashboards. An operational fraud dashboard might require minute-level freshness, whereas a monthly financial report does not.

## 6. Are repeated MERGE operations scanning historical data?

This is one of the most important cost problems in production incremental data warehouses.

Engineers frequently assume that because an incoming CDC batch is small, merging it into BigQuery will also be inexpensive.

That assumption can be incorrect.

### 6.1 Problem scenario

Suppose we have the following tables:

| Table                    | Size             |
| ------------------------ | ---------------- |
| Historical transactions  | 50 TiB           |
| Incoming CDC batch       | 500 MiB          |
| MERGE frequency          | Every 15 minutes |
| MERGE operations per day | 96               |

The following is deliberately unsafe as a production upsert: it lacks target-date pruning, source deduplication and version protection. It now lists the complete example payload so the anti-example uses the same table schema:

```sql
-- Deliberately unsafe anti-example: no deduplication/version gate/date pruning.
MERGE warehouse.transactions AS target
USING staging.transaction_updates AS source
ON target.transaction_id = source.transaction_id
WHEN MATCHED THEN UPDATE SET
    customer_id = source.customer_id,
    amount = source.amount,
    country = source.country,
    currency = source.currency,
    updated_at = source.updated_at,
    source_sequence = source.source_sequence
WHEN NOT MATCHED THEN INSERT (
    transaction_id, customer_id, transaction_date, amount, country, currency, updated_at, source_sequence
) VALUES (
    source.transaction_id, source.customer_id, source.transaction_date, source.amount, source.country, source.currency, source.updated_at, source.source_sequence
);
```

The incoming dataset may contain changes for only the current day, but the target-side matching condition does not constrain the target date partitions.

BigQuery may therefore need to examine a much larger portion of the target table.

If the effective scan is 50 TiB per execution:

**50 TiB × 96 executions/day × thirty days = 144,000 TiB/month.**

At an illustrative $6.25 per TiB:

**144,000 TiB × illustrative 6.25 dollars/TiB = 900,000 dollars.**

This is a deliberately extreme example demonstrating the cost of repeated historical scans. Actual bytes billed depend on the DML operation, partitioning, projected data and applicable billing rules.

[data-warehouse-diagram:bq-finops-merge]

### 6.2 Identify expensive MERGE operations

```sql
SELECT
    user_email,

    COUNT(*) AS merge_count,
    COUNTIF(total_bytes_processed IS NULL) AS unknown_scan_jobs,
    COUNTIF(dml_statistics IS NULL) AS unknown_dml_jobs,

    ROUND(
        SUM(total_bytes_processed) / POW(1024, 4), 2
    ) AS processed_tib,

    ROUND(
        AVG(total_bytes_processed) / POW(1024, 3), 2
    ) AS avg_processed_gib,

    ROUND(
        SUM(total_slot_ms) / 3600000, 2
    ) AS slot_hours,

    SUM(
        dml_statistics.inserted_row_count
    ) AS inserted_rows,

    SUM(
        dml_statistics.updated_row_count
    ) AS updated_rows,

    SUM(
        dml_statistics.deleted_row_count
    ) AS deleted_rows

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 30 DAY
    )
    AND statement_type = 'MERGE'
    AND state = 'DONE'
    AND error_result IS NULL

GROUP BY user_email

ORDER BY processed_tib DESC;
```

A particularly useful derived metric is:

**Scan amplification = bytes processed / incoming-change bytes**, using consistent byte units.

For example:

- Incoming changes: 500 MiB.
- Target scan: 50 TiB.
- Scan amplification: approximately 104,858 times.

I would also monitor bytes processed per modified row.

[data-warehouse-diagram:bq-finops-amplification]

### 6.3 Solution 1: Partition-aware MERGE

For this **upsert-only** example, require immutable transaction dates, non-null stable transaction IDs, one target row per ID/date, full after-images, and a comparable non-null source_sequence per key. Validate a fixed staging cut before writing: reject conflicting equal-sequence payloads within the source or against the target; equivalent duplicates may be collapsed. This SQL assumes those gates and a single controlled writer. It does not implement deletions: a CDC delete path also needs retained deletion/version protection so stale replay cannot resurrect records. Both staging and target must contain all columns in the revised table DDL:

```sql
DECLARE start_date DATE DEFAULT DATE '2026-12-10';
DECLARE end_date DATE DEFAULT DATE '2026-12-12';

-- Preconditions: validated fixed source cut, unique target ID/date,
-- equivalent equal-sequence duplicates, comparable versions, upserts only.
MERGE warehouse.transactions AS target
USING (
    SELECT transaction_id, customer_id, transaction_date, amount, country, currency, updated_at, source_sequence
    FROM staging.transaction_updates
    WHERE transaction_date BETWEEN start_date AND end_date
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY transaction_id, transaction_date
        ORDER BY source_sequence DESC
    ) = 1
) AS source
ON target.transaction_id = source.transaction_id
AND target.transaction_date = source.transaction_date
AND target.transaction_date BETWEEN start_date AND end_date
WHEN MATCHED AND source.source_sequence > target.source_sequence
THEN UPDATE SET
    customer_id = source.customer_id,
    amount = source.amount,
    country = source.country,
    currency = source.currency,
    updated_at = source.updated_at,
    source_sequence = source.source_sequence
WHEN NOT MATCHED THEN INSERT (
    transaction_id, customer_id, transaction_date, amount, country, currency, updated_at, source_sequence
) VALUES (
    source.transaction_id, source.customer_id, source.transaction_date, source.amount, source.country, source.currency, source.updated_at, source.source_sequence
);
```

The target predicate can enable pruning. Strictly newer source_sequence values update full after-images; replayed or older versions have no effect. Reusing a sequence across source epochs without a comparable ordering contract would break this rule.

MERGE pruning depends on source/target predicates and clause combinations; it is not guaranteed simply by naming a partitioned table. [Pruning MERGE partitions](https://docs.cloud.google.com/bigquery/docs/using-dml-with-partitioned-tables).

### Important production consideration

Blindly restricting every MERGE to the last three days is dangerous.

Consider a transaction created six months ago that receives an update today. If the original partition is excluded, the MERGE might fail to update the existing record and instead insert a duplicate.

I would determine affected partitions from CDC metadata or business keys, including historical partitions receiving late updates. For mutable partition keys, I would explicitly handle both the old and new partitions.

For true CDC ordering, I would prefer source log sequence numbers or another deterministic source sequence over timestamps alone.

[data-warehouse-diagram:bq-finops-versioned-merge]

### 6.4 Solution 2: Replace affected partitions

Use the replacement transaction only after validating an immutable, published, complete daily snapshot with unique keys, schema and row/amount/currency reconciliation. Missing/unpublished input must fail preflight; an intentionally empty verified snapshot can clear the selected date. Serialize publishers and retry an aborted transaction as a unit. A transaction does not establish source completeness by itself.

```sql
DECLARE processing_date DATE DEFAULT DATE '2026-12-12';
-- Run only after completeness/publication validation of a fixed snapshot.
BEGIN TRANSACTION;
DELETE FROM warehouse.transactions
WHERE transaction_date = processing_date;
INSERT INTO warehouse.transactions (
    transaction_id, customer_id, transaction_date, amount, country, currency, updated_at, source_sequence
)
SELECT transaction_id, customer_id, transaction_date, amount, country, currency, updated_at, source_sequence
FROM staging.complete_daily_transactions
WHERE transaction_date = processing_date;
COMMIT TRANSACTION;
```

BigQuery can optimize eligible full-partition deletes without scanning the partition's rows. This optimization has conditions and is not guaranteed for every DELETE.

This approach works well for complete daily snapshots and deterministic partition-level reprocessing.

It is unsuitable when staging contains only partial changes rather than the complete partition.

[data-warehouse-diagram:bq-finops-replace]

### 6.5 Solution 3: Reduce MERGE frequency

| Configuration        | Before    | After      |
| -------------------- | --------- | ---------- |
| MERGE interval       | 5 minutes | 60 minutes |
| Operations per day   | 288       | 24         |
| Operations per month | 8,640     | 720        |
| Reduction            | —         | 91.7%      |

Increasing the batch size can reduce repeated target scans and execution overhead.

However, the trade-off is increased data freshness latency.

[data-warehouse-diagram:bq-finops-cadence]

### 6.6 Solution 4: Separate CDC ingestion from analytical serving

[data-warehouse-diagram:bq-finops-cdc]

This architecture decouples ingestion latency from expensive analytical table mutations.

Depending on the use case, I would also evaluate native BigQuery CDC, which can manage row-level changes through the Storage Write API. Native CDC has its own background processing costs and is not a free replacement for MERGE.

## 7. Has reservation capacity increased?

Under capacity-based pricing, BigQuery compute costs depend on the purchased or allocated compute capacity, including applicable autoscaling usage.

Unlike on-demand pricing, scanning more bytes does not directly translate into a proportional analysis charge for jobs covered by the reservation.

### 7.1 Understand baseline capacity costs

Suppose an administrator increased a reservation from 100 baseline slots to 500 baseline slots.

Assume an illustrative price of $0.06 per slot-hour and a 30-day month.

| Configuration       | Previous | Current |
| ------------------- | -------- | ------- |
| Baseline slots      | 100      | 500     |
| Hours per month     | 720      | 720     |
| Baseline slot-hours | 72,000   | 360,000 |
| Illustrative cost   | $4,320   | $21,600 |

Monthly baseline compute cost has increased five times even if query consumption and stored data are unchanged.

[data-warehouse-diagram:bq-finops-baseline]

### 7.2 Inspect current reservations

```sql
SELECT
    reservation_name,
    CONCAT(project_id, ':us.', reservation_name) AS reservation_id,
    edition,
    slot_capacity,
    max_slots,
    autoscale.current_slots AS autoscaled_slots,
    ignore_idle_slots

FROM
    `admin-project`.`region-us`
        .INFORMATION_SCHEMA.RESERVATIONS;
```

I would investigate baseline slots, maximum reservation size, autoscaling configuration, BigQuery edition, capacity commitments, idle slot sharing and project assignments.

[data-warehouse-diagram:bq-finops-reservations]

### 7.3 Inspect historical reservation changes

```sql
SELECT
    change_timestamp,
    reservation_name,
    action,
    user_email,
    slot_capacity,
    edition,
    autoscale

FROM
    `admin-project`.`region-us`
        .INFORMATION_SCHEMA.RESERVATION_CHANGES

WHERE
    change_timestamp >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 60 DAY
    )

ORDER BY change_timestamp DESC;
```

This helps determine whether someone manually changed the reservation or whether an infrastructure deployment introduced a new configuration.

The current RESERVATIONS view has reservation_name, project_id, edition, slot_capacity and autoscale fields; it has no reservation_id column. The revised query constructs the documented project:location.name identity. [Current reservation schema](https://docs.cloud.google.com/bigquery/docs/information-schema-reservations), [reservation changes](https://docs.cloud.google.com/bigquery/docs/information-schema-reservation-changes).

### 7.4 Investigate autoscaling

Even if baseline capacity remains unchanged, an increase in concurrent queries can cause additional autoscaling.

[data-warehouse-diagram:bq-finops-autoscale]

A baseline of one hundred slots does not cap autoscaled capacity. The supplied graphic had no actual time samples, so this diagram separates baseline, extra allocated capacity and invoice validation without inventing a daily curve.

I would inspect historical capacity:

```sql
WITH minute_capacity AS (
    SELECT period_start, reservation_id,
        CASE WHEN ARRAY_LENGTH(per_second_details) = 0 THEN slot_capacity
             ELSE (SELECT AVG(d.slots_assigned)
                   FROM UNNEST(per_second_details) AS d)
        END AS minute_baseline_slots,
        CASE WHEN ARRAY_LENGTH(per_second_details) = 0
             THEN IFNULL(autoscale.current_slots, 0)
             ELSE (SELECT AVG(d.autoscale_current_slots)
                   FROM UNNEST(per_second_details) AS d)
        END AS minute_autoscaled_slots,
        CASE WHEN ARRAY_LENGTH(per_second_details) = 0
             THEN IFNULL(autoscale.current_slots, 0)
             ELSE (SELECT MAX(d.autoscale_current_slots)
                   FROM UNNEST(per_second_details) AS d)
        END AS minute_peak_autoscaled_slots
    FROM `admin-project`.`region-us`.INFORMATION_SCHEMA.RESERVATIONS_TIMELINE
    WHERE period_start >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
      AND period_start < TIMESTAMP_TRUNC(CURRENT_TIMESTAMP(), MINUTE)
)
SELECT TIMESTAMP_TRUNC(period_start, HOUR) AS usage_hour,
    reservation_id,
    COUNT(*) AS observed_minutes,
    AVG(minute_baseline_slots) AS avg_baseline_slots,
    AVG(minute_autoscaled_slots) AS avg_autoscaled_slots,
    MAX(minute_peak_autoscaled_slots) AS peak_autoscaled_slots
FROM minute_capacity
GROUP BY usage_hour, reservation_id
ORDER BY usage_hour, reservation_id;
```

The revised seven-day query uses per-second details when present, preserves unchanged non-autoscale minutes whose array is empty, and excludes the current incomplete minute. Equal-duration minute averages are then combined by hour. Hourly average/peak figures describe available capacity, not job utilization or the final bill; absent metadata intervals still require coverage validation. Reconcile full-period allocation, billing granularity, edition, commitments and charges separately. [Reservation timeline fields](https://docs.cloud.google.com/bigquery/docs/information-schema-reservation-timeline).

### 7.5 Compare billed capacity with actual slot consumption

```sql
SELECT
    DATE(creation_time) AS execution_date,

    reservation_id,

    COUNT(*) AS job_count,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    ROUND(
        SUM(total_slot_ms) / 3600000, 2
    ) AS consumed_slot_hours

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 30 DAY
    )
    AND state = 'DONE'
    AND statement_type IS DISTINCT FROM 'SCRIPT'

GROUP BY execution_date, reservation_id

ORDER BY execution_date;
```

Slot-hours consumed by jobs are not necessarily equal to slot-hours billed.

For example:

[data-warehouse-diagram:bq-finops-utilization]

With aligned period, region, reservation and complete workload scope, sixty thousand consumed slot-hours out of 150 thousand allocated/billed slot-hours is forty percent; ninety thousand, or sixty percent, is unconsumed in this simple model. These are independent illustrative quantities, not a claim that the jobs query reconstructs billed allocation.

This suggests a potential capacity optimization opportunity, subject to peak requirements, idle slot sharing and reporting SLAs.

Allocated autoscale capacity and utilized work are different. Standard autoscaling has a sixty-second scale-down minimum; opted-in fluid scaling removes that minimum and uses per-second adjustments. Validate the actual configuration and applicable billing period. [Slot allocation and fluid scaling](https://docs.cloud.google.com/bigquery/docs/slots).

### 7.6 Investigate workload assignment changes

Another possibility is that a newly created project has not been assigned to an existing reservation.

For example:

| Project                  | Expected billing | Actual billing |
| ------------------------ | ---------------- | -------------- |
| Production ETL           | Reservation      | Reservation    |
| Production BI            | Reservation      | Reservation    |
| New AI analytics project | Reservation      | On-demand      |
| Development              | On-demand        | On-demand      |

The organization continues paying for its existing reservations while the new project generates additional on-demand charges.

Inspect explicit/inherited assignments and NULL reservation IDs as an investigative cohort, then corroborate billing mode with job configuration and charged SKUs. NULL alone is not an invoice or proof of every job's charge. Collect all workload projects; jobs grouped by creation date are not a time-aligned per-second reservation-utilization series, especially across day boundaries.

### 7.7 Remediation

I would right-size baseline and maximum capacity, use the BigQuery slot estimator, stagger expensive ETL workloads, isolate BI and ad hoc analytics, evaluate commitment utilization and optimize inefficient queries before purchasing additional capacity.

The objective is not necessarily to minimize slots. It is to minimize cost while maintaining query latency, throughput and data freshness SLAs.

## 8. Are new streaming workloads contributing to the increase?

Streaming ingestion can increase costs even if the final stored dataset remains the same size.

This is especially common for CDC pipelines, where incoming data represents modifications to existing records rather than additional records.

### 8.1 Stored data volume versus ingested data volume

Consider a customer master table containing 1 TiB of data.

| Metric                  | Previous month | Current month          |
| ----------------------- | -------------- | ---------------------- |
| Stored customer data    | 1 TiB          | 1 TiB                  |
| Incoming inserts        | 100 GiB        | 100 GiB                |
| Incoming updates        | 500 GiB        | 10 TiB                 |
| Incoming deletes        | 100 GiB        | 100 GiB                |
| Total ingestion traffic | 700 GiB        | 10.2 TiB approximately |

The final table remains approximately the same size, but ingestion traffic has increased substantially.

The additional cost may come from ingestion, CDC apply operations and downstream processing.

[data-warehouse-diagram:bq-finops-ingestion]

### 8.2 Monitor Storage Write API ingestion

```sql
SELECT
    DATE(start_timestamp) AS ingestion_date,

    dataset_id,
    table_id,
    error_code,

    SUM(total_requests) AS total_requests,

    SUM(total_rows) AS total_rows,

    ROUND(
        SUM(total_input_bytes) / POW(1024, 3), 2
    ) AS incoming_gib

FROM
    `region-us`
        .INFORMATION_SCHEMA.WRITE_API_TIMELINE_BY_PROJECT

WHERE
    start_timestamp >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )

GROUP BY ingestion_date, dataset_id, table_id, error_code

ORDER BY incoming_gib DESC;
```

For legacy streaming inserts, I would use the corresponding view:

```sql
SELECT
    DATE(start_timestamp) AS ingestion_date,

    dataset_id,
    table_id,
    error_code,

    SUM(total_requests) AS total_requests,

    SUM(total_rows) AS total_rows,

    ROUND(
        SUM(total_input_bytes) / POW(1024, 3), 2
    ) AS incoming_gib

FROM
    `region-us`
        .INFORMATION_SCHEMA.STREAMING_TIMELINE_BY_PROJECT

WHERE
    start_timestamp >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )

GROUP BY ingestion_date, dataset_id, table_id, error_code

ORDER BY incoming_gib DESC;
```

The two API views aggregate reported requests/rows/bytes; the revised queries retain error_code so failed/retried traffic is distinguishable. These counts are not unique committed business events or billable ingestion totals. [Write API telemetry](https://docs.cloud.google.com/bigquery/docs/information-schema-write-api), [streaming-insert telemetry](https://docs.cloud.google.com/bigquery/docs/information-schema-streaming).

Successful gRPC Write API requests use error_code OK; successful legacy streaming-insert requests use a null error_code. Preserve each API's success convention rather than applying one shared error filter.

### 8.3 Common streaming-related root causes

| Root cause                           | Explanation                                           |
| ------------------------------------ | ----------------------------------------------------- |
| Duplicate CDC events                 | The same changes are repeatedly ingested              |
| Producer retries                     | Records are resent after ambiguous acknowledgments    |
| Full snapshots sent as CDC           | Entire tables repeatedly enter the streaming pipeline |
| New source systems                   | Additional databases begin replication                |
| Excessive update frequency           | Applications emit unnecessary updates                 |
| Consumer restarts                    | Previously processed messages are replayed            |
| Inefficient serialization            | Events contain unnecessary fields or metadata         |
| Increased CDC freshness requirements | More frequent background apply processing             |

### 8.4 Investigate native BigQuery CDC costs

Native BigQuery CDC involves ingestion and application of row-level changes.

If a table requires very fresh query results, BigQuery may need to apply pending changes at query time when the available materialized state is older than the allowed staleness interval.

For example:

```sql
ALTER TABLE warehouse.customers
SET OPTIONS (
    max_staleness = INTERVAL 15 MINUTE
);
```

This allows queries to use sufficiently recent table state, subject to BigQuery's CDC staleness behavior.

The table's upsert_stream_apply_watermark helps observe background-apply progress. The revised query retains the expected customer table even when the value is null; an absent table is also an alert. Age alone cannot prove an upstream backlog or freshness breach on an idle source—compare source arrival/sequence progress and SLA:

```sql
SELECT
    table_name,
    upsert_stream_apply_watermark,
    CASE
        WHEN upsert_stream_apply_watermark IS NULL THEN 'UNKNOWN_OR_NOT_APPLIED'
        WHEN upsert_stream_apply_watermark > CURRENT_TIMESTAMP() THEN 'FUTURE_TIMESTAMP'
        ELSE 'OBSERVED_APPLY_AGE'
    END AS apply_status,
    CASE WHEN upsert_stream_apply_watermark <= CURRENT_TIMESTAMP()
        THEN TIMESTAMP_DIFF(CURRENT_TIMESTAMP(),
            upsert_stream_apply_watermark, SECOND) / 60.0
    END AS observed_apply_age_minutes
FROM `my_project.warehouse.INFORMATION_SCHEMA.TABLES`
WHERE table_name = 'customers';
```

The selected max_staleness affects background application and runtime merging; it is not a blanket end-to-end source-latency guarantee. [Native CDC staleness and apply behavior](https://docs.cloud.google.com/bigquery/docs/change-data-capture).

I would select a staleness interval based on actual business requirements rather than demand immediate freshness for every analytical table.

[data-warehouse-diagram:bq-finops-cdc-apply]

### 8.5 Choose the appropriate ingestion mechanism

| Mechanism                | Appropriate use case              | Cost consideration                                                  |
| ------------------------ | --------------------------------- | ------------------------------------------------------------------- |
| Batch load from GCS      | Hourly or daily ingestion         | Shared-pool batch loading generally has no ingestion compute charge |
| Storage Write API        | Near-real-time ingestion          | Applicable ingestion charges                                        |
| Legacy streaming inserts | Existing streaming systems        | Different ingestion pricing                                         |
| Native BigQuery CDC      | Continuous row-level replication  | Ingestion and change application                                    |
| Dataflow                 | Complex streaming transformations | Dataflow worker and processing charges                              |
| Datastream               | Managed database replication      | Datastream processing charges                                       |

I would not implement streaming simply because it is technically possible. If the business requires hourly freshness, hourly batch processing may provide a better cost-performance trade-off.

## 9. Are new storage workloads contributing to the increase?

Even if the primary business tables remain unchanged in size, billable storage may increase elsewhere.

### 9.1 Investigate storage breakdown

```sql
SELECT
    table_schema,
    table_name,
    deleted,

    ROUND(
        total_logical_bytes / POW(1024, 3), 2
    ) AS logical_gib,

    ROUND(
        active_logical_bytes / POW(1024, 3), 2
    ) AS active_logical_gib,

    ROUND(
        long_term_logical_bytes / POW(1024, 3), 2
    ) AS long_term_logical_gib,

    ROUND(current_physical_bytes / POW(1024, 3), 2) AS current_physical_gib,

    ROUND(
        total_physical_bytes / POW(1024, 3), 2
    ) AS physical_including_time_travel_gib,

    ROUND(
        time_travel_physical_bytes / POW(1024, 3), 2
    ) AS time_travel_gib,

    ROUND(
        fail_safe_physical_bytes / POW(1024, 3), 2
    ) AS fail_safe_gib

FROM
    `region-us`.INFORMATION_SCHEMA.TABLE_STORAGE

ORDER BY total_physical_bytes + fail_safe_physical_bytes DESC;
```

TABLE_STORAGE is a delayed current snapshot, not the month's byte-time usage. The revised query distinguishes current_physical_bytes from total_physical_bytes, which already includes time travel but excludes fail-safe: do not add time travel to total again. Storage timeline and invoice data are needed for billing; snapshot/clone sharing can also make naive table sums misleading. [Storage fields and billing interpretation](https://docs.cloud.google.com/bigquery/docs/information-schema-table-storage), [historical storage usage](https://docs.cloud.google.com/bigquery/docs/information-schema-table-storage-usage).

### 9.2 Active storage versus long-term storage

BigQuery provides lower long-term storage rates for qualifying table or partition data that has not been modified for 90 consecutive days.

Suppose a historical table contains 100 TB of data.

Previously, 80 TB qualified for long-term storage. After a pipeline change, the entire table is rewritten daily.

[data-warehouse-diagram:bq-finops-storage-tiers]

Total data volume remains 100 TB, but the storage billing composition changes.

Using an illustrative active storage price of $20 per TB-month and long-term storage price of $10 per TB-month:

| Storage                | Before | After  |
| ---------------------- | ------ | ------ |
| Active storage cost    | $400   | $2,000 |
| Long-term storage cost | $800   | $0     |
| Total monthly cost     | $1,200 | $2,000 |
| Increase               | —      | 66.7%  |

Avoid unnecessary historical rewrites. Reads do not reset the long-term-storage timer; changes affect the relevant table/partition eligibility. The rates here use matching illustrative TB-month units, not a quoted regional vendor rate.

### 9.3 Time travel and fail-safe storage

Suppose an ETL job replaces a 10 TB table every day.

Even if the current table always contains 10 TB, BigQuery may retain physical versions of modified or deleted data for recovery purposes.

#### Illustrative physical storage footprint

[data-warehouse-diagram:bq-finops-history]

The disjoint example is ten TB current physical data, twenty-five TB time-travel history and fifteen TB fail-safe history, totaling fifty TB. It does not imply that a ten-TB logical table has ten-TB compressed physical data, or that a particular rewrite schedule always produces these retained amounts.

BigQuery's time travel and fail-safe storage costs depend on the dataset's storage billing model.

Logical billing includes these recovery-history costs in the storage rate; physical billing accounts for retained history. The normal time-travel window is configurable from two to seven days, with separate fail-safe retention; recovery history is not a substitute for the full backup/DR policy. [Time travel and fail-safe storage](https://docs.cloud.google.com/bigquery/docs/time-travel).

I would investigate whether the dataset recently switched from logical to physical storage billing or started performing frequent large-scale updates.

### 9.4 Identify forgotten temporary and intermediate tables

Common examples include:

- Staging tables created during each Airflow execution.
- Historical backfill tables never removed.
- Development copies of production datasets.
- Materialized intermediate transformations.
- Persistent query destination tables.
- Snapshots and clones retaining changed underlying data.

For production staging tables, configure automatic expiration.

```sql
CREATE TABLE staging.daily_processing_temp
(
    transaction_id STRING,
    amount NUMERIC
)

OPTIONS (
    expiration_timestamp = TIMESTAMP_ADD(
        CURRENT_TIMESTAMP(), INTERVAL 2 DAY
    )
);
```

Alternatively, configure a default table expiration for the staging dataset:

```sql
ALTER SCHEMA my_project.staging

SET OPTIONS (
    default_table_expiration_days = 3
);
```

This dataset-level default generally applies to newly created tables. Existing tables should be reviewed separately.

### 9.5 Investigate other BigQuery-related costs

I would also inspect additional SKUs rather than limiting the investigation to SQL, streaming and storage.

| Component                 | Potential reason for increased cost       |
| ------------------------- | ----------------------------------------- |
| BigQuery Storage Read API | Large Spark or external application reads |
| BigQuery ML               | Additional model training                 |
| Remote models             | Increased AI inference requests           |
| BI Engine                 | Increased reserved memory capacity        |
| Materialized views        | More frequent refresh or maintenance      |
| Search and vector indexes | Additional storage and maintenance        |
| Cross-region transfers    | New data exports or replication           |
| External queries          | Increased external service processing     |
| Dataflow and Datastream   | New ingestion and processing pipelines    |

Some of these charges may appear under services other than BigQuery, so I would also inspect the end-to-end pipeline cost.

## 10. How would you systematically isolate the root cause?

I would follow a structured incident investigation rather than immediately modifying queries or reducing resources.

[data-warehouse-diagram:bq-finops-rca]

### Step 1: Identify the anomaly date

Determine whether the cost increase happened suddenly or gradually.

A sudden increase typically suggests a deployment, configuration change, backfill or onboarding event.

A gradual increase may suggest increasing query frequency, growing concurrency, declining cache hit rates or increasing ingestion traffic.

### Step 2: Identify the billing category

Compare costs by SKU, project, region, service and day.

### Step 3: Compare operational metrics

| Metric                                                 | Root cause indicated                                |
| ------------------------------------------------------ | --------------------------------------------------- |
| Bytes billed per query increased                       | Query regression or wider scan                      |
| Query count increased                                  | Workload frequency                                  |
| Cache hit rate decreased                               | Cache invalidation or dashboard change              |
| MERGE bytes increased                                  | Target-side scanning                                |
| Slot-hours consumed increased                          | More computational work                             |
| Billed capacity increased but consumed slots unchanged | Reservation configuration or inefficient allocation |
| Ingestion bytes increased                              | CDC updates, replay or new sources                  |
| Active storage increased                               | Historical rewrites                                 |
| Physical historical storage increased                  | Data mutation and retention                         |

### Step 4: Decompose query cost growth

For ordinary on-demand SQL analysis:

**C = N × B × P**, before allowances, credits and other services; ordinary on-demand scope only.

Where:

- N = number of queries.
- B = average bytes billed per query in TiB, including zero for cache hits.
- P = applicable price per TiB.

Suppose:

| Metric              | Previous  | Current   |
| ------------------- | --------- | --------- |
| Monthly queries     | 10,000    | 20,000    |
| Average billed data | 0.1 TiB   | 0.2 TiB   |
| Illustrative price  | $6.25/TiB | $6.25/TiB |
| Monthly cost        | $6,250    | $25,000   |

The cost increased four times because query frequency doubled and query scan size doubled.

This decomposition prevents the team from incorrectly blaming only increased user activity or only inefficient SQL.

[data-warehouse-diagram:bq-finops-decomposition]

### Step 5: Correlate with production changes

I would review Airflow DAG execution history, Git commits, Terraform deployments, BI configuration changes, Cloud Audit Logs, CDC connector configurations, reservation modifications and recently onboarded users or applications.

### Step 6: Validate the hypothesis

For a suspected MERGE regression, for example, I would execute a representative controlled test, compare estimated bytes and actual job statistics, examine execution stages, and verify data correctness before deploying the fix.

### Step 7: Quantify savings

Every remediation should have measurable results.

| Metric                     | Before remediation | After remediation |
| -------------------------- | ------------------ | ----------------- |
| Average MERGE scan         | 10 TiB             | 100 GiB           |
| Daily dashboard queries    | 86,400             | 7,200             |
| Cache hit rate             | 15%                | 80%               |
| Baseline reservation slots | 500                | 200               |
| Monthly cost               | $25,000            | $11,500           |
| Reporting SLA              | 5 minutes          | 5 minutes         |

These are hypothetical target outcomes, not measured savings or a proven combined configuration. Twenty-five thousand to 11,500 dollars would be a 54% reduction. The scan/count/cache/capacity changes overlap and cannot be added as independent savings. In particular, changing every refresh from five to sixty minutes would not preserve five-minute freshness: keeping that SLA while reducing query count requires a separately validated serving/cache/event-driven design. Measure actual source-to-dashboard freshness and business correctness.

[data-warehouse-diagram:bq-finops-savings]

## 11. How would you prevent a recurrence?

I would implement multiple layers of cost governance rather than depend entirely on manual query optimization.

### 11.1 Enforce maximum bytes billed

BigQuery allows a query to fail before execution if its estimated billing size exceeds a configured limit for applicable on-demand queries.

Python implementation:

```python
from google.cloud import bigquery

client = bigquery.Client(project="my_project")
job_config = bigquery.QueryJobConfig(
    maximum_bytes_billed=100 * 1024**3,
    use_query_cache=True,
    labels={
        "team": "finance",
        "workload": "reporting",
        "environment": "production",
    },
)
query = """
SELECT transaction_date, currency, SUM(amount) AS total_amount
FROM `my_project.warehouse.transactions`
WHERE transaction_date = DATE '2026-12-12'
GROUP BY transaction_date, currency
"""
job = client.query(query, job_config=job_config, location="US")
result = job.result()
```

The repaired standalone Python example sets a one-hundred-GiB estimated billing ceiling, explicit project/location, currency-aware aggregation and workload labels. It uses the sample UTC day; configure the intended business-time boundary for production.

Maximum bytes billed is an on-demand guardrail, not a reservation-slot ceiling. Clustered-table estimates can be conservative enough to reject a query whose final clustered scan would have been smaller. [Estimate and control costs](https://docs.cloud.google.com/bigquery/docs/best-practices-costs).

[data-warehouse-diagram:bq-finops-bytes-limit]

### 11.2 Perform dry runs before query execution

```python
from google.cloud import bigquery

client = bigquery.Client(project="my_project")
query = """
SELECT transaction_date, currency, SUM(amount) AS total_amount
FROM `my_project.warehouse.transactions`
WHERE transaction_date = DATE '2026-12-12'
GROUP BY transaction_date, currency
"""
job_config = bigquery.QueryJobConfig(dry_run=True, use_query_cache=False)
job = client.query(query, job_config=job_config, location="US")
estimated_bytes = job.total_bytes_processed
if estimated_bytes is None:
    raise ValueError("Missing estimate; require a reviewed cost estimate")
estimated_tib = estimated_bytes / (1024**4)
illustrative_price_per_tib = 6.25
estimated_cost = estimated_tib * illustrative_price_per_tib
print(f"Estimated TiB: {estimated_tib:.4f}")
print(f"Illustrative cost before allowances/credits: ${estimated_cost:.4f}")
if estimated_bytes > 100 * 1024**3:
    raise ValueError("Query exceeds processing budget")
```

The standalone dry run defines its own query, preserves the selected day/currency grain, rejects an unknown estimate and prints an illustrative byte-rate estimate. It does not submit an execution after validation. Integrate this with CI/CD, Airflow, transformation frameworks, query APIs and AI SQL services, retaining maximum_bytes_billed on any later on-demand execution because data can change between estimation and execution.

Dry runs do not reliably predict all DML, scripting, clustering or dynamic SQL execution costs, so I would also monitor actual production executions.

### 11.3 Configure custom query quotas

Custom daily query quotas can constrain on-demand project/user usage, subject to the documented enforcement behavior; they are not reservation or invoice spending caps. [Custom query quotas](https://docs.cloud.google.com/bigquery/docs/custom-quotas).

For example:

| Workload                   | Illustrative daily processing quota |
| -------------------------- | ----------------------------------- |
| Development project        | 2 TiB                               |
| Individual analyst         | 500 GiB                             |
| Ad hoc analytics project   | 10 TiB                              |
| AI SQL application project | 5 TiB                               |

These controls help contain runaway workloads, but can also cause legitimate queries to fail. Production quotas must therefore be established according to expected usage and critical SLAs.

### 11.4 Configure billing budgets and alerts

I would configure alerts for actual and forecasted spend.

For example:

| Budget threshold      | Action                             |
| --------------------- | ---------------------------------- |
| 50%                   | Notify workload owner              |
| 75%                   | Notify data engineering and FinOps |
| 90%                   | Investigate contributing workloads |
| 100%                  | Trigger cost incident workflow     |
| Forecast above budget | Perform proactive optimization     |

A possible architecture:

[data-warehouse-diagram:bq-finops-budgets]

**Important:** Cloud Billing budgets are not hard spending limits. Notifications may also arrive after usage has occurred.

I would avoid automatically disabling an entire production project when a budget threshold is reached, since this could interrupt critical business operations.

### 11.5 Implement query labeling and cost attribution

Every automated workload should provide standardized labels.

```python
labels = {
    "team": "data_engineering",
    "pipeline": "transaction_cdc",
    "environment": "production",
    "workload": "etl",
    "cost_center": "finance",
}
```

Aggregate workload consumption:

```sql
SELECT
    COALESCE(
        (
            SELECT l.value
            FROM UNNEST(labels) AS l
            WHERE l.key = 'team'
            LIMIT 1
        ),
        'unclassified'
    ) AS team,

    COUNT(*) AS query_count,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_byte_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    ROUND(
        SUM(total_bytes_billed) / POW(1024, 4), 2
    ) AS billed_tib,

    ROUND(
        SUM(total_slot_ms) / 3600000, 2
    ) AS consumed_slot_hours

FROM
    `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 30 DAY
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND statement_type IS DISTINCT FROM 'SCRIPT'

GROUP BY team

ORDER BY consumed_slot_hours DESC;
```

For on-demand workloads, billed bytes provide a useful basis for query cost estimation.

For reservation workloads, consumed slot-hours provide a workload attribution metric, but do not necessarily represent actual billed capacity. I would use available billing-based reservation cost attribution or explicitly define how shared and idle capacity costs are allocated.

[data-warehouse-diagram:bq-finops-attribution]

### 11.6 Implement SQL standards

I would establish mandatory engineering standards for production SQL.

| SQL standard                | Purpose                                    |
| --------------------------- | ------------------------------------------ |
| Explicit column projection  | Avoid unnecessary column scans             |
| Partition predicates        | Reduce historical data scans               |
| Partition-aware MERGE       | Reduce target-side processing              |
| Source deduplication        | Avoid join amplification and merge errors  |
| Incremental transformations | Avoid repeated full loads                  |
| Dry-run checks              | Identify excessive scans before deployment |
| Controlled backfills        | Prevent repeated historical computation    |
| Table expiration            | Prevent forgotten storage                  |
| Query labels                | Establish workload ownership               |

These checks can be incorporated into SQL linting, pull request reviews and automated pipeline validation.

### 11.7 Implement cost anomaly detection

Monthly budget alerts alone are not sufficient. A runaway query may generate substantial costs within a few hours.

I would compare daily processing with a rolling historical baseline.

```sql
-- Assumes complete project/region collection; missing collection needs a coverage gate.
WITH calendar AS (
    SELECT usage_date FROM UNNEST(GENERATE_DATE_ARRAY(
        DATE_SUB(CURRENT_DATE(), INTERVAL 60 DAY),
        DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY)
    )) AS usage_date
), daily_usage AS (
    SELECT DATE(creation_time) AS usage_date,
        SUM(total_bytes_billed) / POW(1024, 4) AS billed_tib,
        COUNTIF(total_bytes_billed IS NULL) AS unknown_jobs
    FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
    WHERE creation_time >= TIMESTAMP(DATE_SUB(CURRENT_DATE(), INTERVAL 60 DAY))
      AND creation_time < TIMESTAMP(CURRENT_DATE())
      AND job_type = 'QUERY' AND state = 'DONE'
      AND reservation_id IS NULL
      AND statement_type IS DISTINCT FROM 'SCRIPT'
    GROUP BY usage_date
), complete_days AS (
    SELECT calendar.usage_date,
        CASE WHEN daily_usage.usage_date IS NULL THEN 0
             WHEN unknown_jobs > 0 THEN NULL
             ELSE billed_tib END AS billed_tib
    FROM calendar LEFT JOIN daily_usage USING (usage_date)
), baseline AS (
    SELECT usage_date, billed_tib,
        AVG(billed_tib) OVER (
            ORDER BY usage_date ROWS BETWEEN 14 PRECEDING AND 1 PRECEDING
        ) AS baseline_tib,
        COUNT(billed_tib) OVER (
            ORDER BY usage_date ROWS BETWEEN 14 PRECEDING AND 1 PRECEDING
        ) AS known_prior_days
    FROM complete_days
)
SELECT usage_date, ROUND(billed_tib, 2) AS billed_tib,
    ROUND(baseline_tib, 2) AS baseline_tib,
    ROUND(SAFE_DIVIDE(billed_tib - baseline_tib, baseline_tib) * 100, 2)
        AS increase_percentage,
    CASE WHEN baseline_tib = 0 THEN 'NEW_NONZERO_USAGE'
         ELSE 'ABOVE_150_PERCENT_OF_BASELINE' END AS anomaly_reason
FROM baseline
WHERE known_prior_days = 14 AND billed_tib IS NOT NULL
  AND ((baseline_tib > 0 AND billed_tib > baseline_tib * 1.5)
       OR (baseline_tib = 0 AND billed_tib > 0))
ORDER BY usage_date DESC;
```

### Daily usage anomaly detection

[data-warehouse-diagram:bq-finops-anomaly]

The example uses completed UTC days, a full calendar and fourteen known prior days; it preserves unknown byte metrics instead of silently treating them as zero. It also reports a nonzero workload after a known zero baseline. A date with no jobs is treated as zero only under the stated assumption of complete project/region collection. A missing collection day requires its own coverage signal and must not become a false zero. The one-hundred-TiB baseline / 150-TiB threshold illustration is independent of this query's actual data.

In production, I would use day-of-week seasonality, complete date series, minimum absolute deviation thresholds, separate baselines per workload and hourly comparisons to detect anomalies earlier.

I would implement separate anomaly detection for reservation consumption, billed capacity, ingestion and storage.

## 12. Build a centralized BigQuery FinOps monitoring architecture

For a large enterprise, I would establish a centralized cost observability platform.

[data-warehouse-diagram:bq-finops-finops]

### 12.1 Centralized monitoring tables

| Monitoring table                     | Purpose                       |
| ------------------------------------ | ----------------------------- |
| `finops.daily_billing_cost`          | Daily cost by SKU and project |
| `finops.query_execution_history`     | Historical job metadata       |
| `finops.query_pattern_metrics`       | Recurring query patterns      |
| `finops.reservation_utilization`     | Capacity and slot consumption |
| `finops.table_storage_history`       | Storage usage trends          |
| `finops.streaming_ingestion_metrics` | Ingestion volume and errors   |
| `finops.workload_ownership`          | Team and cost-center mapping  |
| `finops.cost_anomalies`              | Detected cost incidents       |

I would persist operational metadata into historical partitioned tables because native metadata views have retention limits.

BigQuery job metadata is region-specific, so an enterprise-wide monitoring solution must collect data from the relevant projects and regions, with appropriate permissions and data residency controls.

### 12.2 Production dashboard example

#### BigQuery FinOps overview — illustrative figures

[data-warehouse-diagram:bq-finops-overview-dashboard]

| Indicator | Example | Comparison |
| --- | --- | --- |
| Month-to-date spend | $18,420 | 42% above the stated matched prior period |
| Forecast month | $25,800 | $10,800 or 72% above the $15,000 budget |
| Processed today | 340 TiB | 140 TiB baseline, about 2.43 times |
| Query cache hits | 18% | 75% baseline |
| Reservation utilization | 42% | Definition and scope must be recorded |
| Queries today | 86,400 | Include cache/failed/running cohort definitions |

Illustrative distribution: query processing 46%, reservations 31%, streaming 15%, storage 8% (one hundred percent total). The partial top-workload list is transaction CDC MERGE $6,200, sales dashboard $4,800, customer analytics $3,200 and ad hoc queries $2,100. Those add to $16,300; reconcile the remaining $2,120 separately **if** the list and MTD total share the same scope. These are supplied teaching figures, not a live dashboard or measured attribution.

### 12.3 Define cost-related SLIs

In addition to absolute spend, I would track cost-efficiency indicators.

| Metric                            | Purpose                     |
| --------------------------------- | --------------------------- |
| Cost per 1,000 queries            | Query efficiency            |
| Cost per million ingested records | Ingestion efficiency        |
| Bytes scanned per query           | SQL optimization            |
| Bytes scanned per modified row    | MERGE efficiency            |
| Slot milliseconds per query       | Computational efficiency    |
| Cost per dashboard refresh        | BI efficiency               |
| Cache hit percentage              | Repeated computation        |
| Billed versus consumed slot-hours | Capacity efficiency         |
| Cost per TB of business data      | Overall platform efficiency |
| Unallocated cost percentage       | Governance maturity         |

These metrics allow the engineering team to detect inefficiency even when business activity is legitimately increasing.

## 13. On-demand versus capacity-based cost investigation

This distinction is particularly important in a senior data engineering interview.

| Investigation area          | On-demand pricing                      | Capacity-based pricing               |
| --------------------------- | -------------------------------------- | ------------------------------------ |
| Primary compute cost driver | Bytes billed                           | Purchased and autoscaled capacity    |
| Main job metric             | `total_bytes_billed`                   | `total_slot_ms`                      |
| Full table scans            | Directly increase processing charges   | Can increase compute demand          |
| Expensive joins             | Not necessarily more bytes billed      | Can consume significantly more slots |
| Increased concurrency       | More aggregate query processing        | May trigger autoscaling              |
| Query optimization          | Reduces billed data                    | Reduces slot demand                  |
| Cost guardrails             | Maximum bytes billed and custom quotas | Baseline and scaling limits          |
| Capacity commitments        | Not applicable                         | Important pricing consideration      |
| Idle capacity               | Not purchased as a reservation         | Can represent underutilized spending |
| Actual financial cost       | Billing export                         | Billing export                       |

Consider two queries that both process 1 TiB of data.

| Metric                           | Query A           | Query B           |
| -------------------------------- | ----------------- | ----------------- |
| Data processed                   | 1 TiB             | 1 TiB             |
| Slot-hours consumed              | 10                | 100               |
| Join complexity                  | Low               | High              |
| Shuffle operations               | Limited           | Extensive         |
| Ordinary on-demand analysis cost | Potentially equal | Potentially equal |
| Capacity demand                  | Low               | High              |

Under on-demand pricing, if both queries have identical billable bytes and no special pricing features, they can have identical analysis costs.

Under capacity-based pricing, Query B consumes substantially more computational resources and may trigger autoscaling or reduce capacity available to other workloads.

Therefore, reducing bytes scanned alone is not sufficient for optimizing a reservation-based environment.

[data-warehouse-diagram:bq-finops-pricing]

## 14. Production cost optimization checklist

[data-warehouse-diagram:bq-finops-checklist]

This planning checklist has no implied completed status.

### Billing investigation

- Compare monthly costs by SKU and project.
- Identify the exact date of the cost increase.
- Compare cost before credits, credits and effective prices.
- Separate on-demand and reservation charges.

### Query workload

- Identify expensive users and query patterns.
- Compare query frequency and bytes per query.
- Validate partition pruning and column projection.
- Investigate cache hit rate and dashboard refresh frequency.

### ETL and CDC

- Check MERGE frequency and target partition scans.
- Identify duplicate ingestion and historical replays.
- Validate incremental processing and affected partitions.
- Review CDC apply jobs and freshness settings.

### Capacity and storage

- Review baseline and autoscaling configuration.
- Check reservation assignments and commitments.
- Compare billed capacity with consumed slot-hours.
- Review storage history, temporary tables and retention.

### Preventive controls

- Enforce partition filters and query budgets.
- Enable labels and workload ownership.
- Configure budget alerts and anomaly detection.
- Validate savings against production correctness and SLAs.

## 15. Final interview answer

If BigQuery monthly costs increased significantly despite unchanged data volume, I would first determine which billing SKU contributed to the increase using Cloud Billing export.

For on-demand workloads, I would investigate total bytes billed, query frequency, expensive users, partition pruning, query patterns and cache hit rates using `INFORMATION_SCHEMA.JOBS_BY_PROJECT`.

I would specifically examine BI dashboards because changes in refresh intervals can generate thousands of additional queries. I would also investigate incremental ETL pipelines, particularly repeated MERGE operations that may scan historical target partitions despite processing relatively small CDC batches.

For capacity-based workloads, I would examine baseline slots, autoscaling, reservation assignments, edition changes, commitments and the difference between billed capacity and consumed slot-hours.

Next, I would investigate streaming ingestion, duplicate CDC events, background apply operations, temporary tables, historical storage versions and the proportion of active versus long-term storage.

Once the root cause was identified, I would optimize the relevant workload and implement preventive controls such as mandatory partition filtering, maximum bytes billed, dry-run validation, query quotas, workload isolation, reservation sizing, table expiration, cost attribution and automated anomaly detection.

Finally, I would establish a centralized FinOps dashboard that combines actual billing information with operational telemetry, allowing the organization to proactively identify cost regressions without compromising performance or data freshness.

**The fundamental principle is that BigQuery costs depend not only on how much data is stored, but also on how frequently data is accessed, how much data is processed, how much computation is performed, how often data is modified and how much capacity is allocated.**

All numerical examples above are illustrative rather than observations from an actual billing account. The SQL uses placeholder project names and the US multi-region; these should be adapted to the production environment, its permissions, location and applicable pricing.
