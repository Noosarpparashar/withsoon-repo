# What are VACUUM and ANALYZE in Redshift, and why are they required?

## 1. What are VACUUM and ANALYZE, and why are they required?

Amazon Redshift is a distributed, columnar, massively parallel processing (MPP) data warehouse optimized for analytical workloads.

As data is continuously inserted, updated, and deleted, tables can gradually become less efficient because of three major problems:

- Deleted and obsolete records continue occupying physical storage.
- Newly inserted or updated records can disrupt the physical sort order.
- Table statistics can become outdated, causing the query optimizer to generate inefficient execution plans.

Redshift uses **VACUUM** and **ANALYZE** to address these problems.

| Feature                          | VACUUM                                | ANALYZE                                   |
| -------------------------------- | ------------------------------------- | ----------------------------------------- |
| Primary purpose                  | Physical table maintenance            | Query optimizer statistics maintenance    |
| Reclaims deleted row space       | Yes, depending on mode                | No                                        |
| Restores sort order              | Yes, depending on mode                | No                                        |
| Updates optimizer statistics     | Not its primary function              | Yes                                       |
| Reduces unnecessary scanning     | Through sorting and space reclamation | Indirectly through better execution plans |
| Improves join strategy selection | Indirectly                            | Yes                                       |
| Automatically performed          | Yes                                   | Yes                                       |
| Resource consumption             | Can be high                           | Generally lower                           |
| Main area of improvement         | Storage and physical execution        | Query planning                            |

Basic syntax:

```sql
VACUUM sales;
```

```sql
ANALYZE sales;
```

The fundamental difference is:

**VACUUM improves how data is physically stored, whereas ANALYZE improves how Redshift understands and queries that data.**

[data-warehouse-diagram:rs-maint-overview]

The schemas, row states and workloads below are independent examples rather than a single script to run consecutively. Prepare the named objects and required maintenance privileges before adapting commands. SQL and performance illustrations have not been executed against a live Redshift warehouse.

## 2. What happens internally when records are inserted, updated, or deleted?

Redshift stores data in compressed, column-oriented, 1 MB blocks distributed across its compute resources.

Unlike a traditional OLTP database, Redshift is optimized for bulk ingestion and large analytical scans rather than frequent individual record modifications.

### 2.1 INSERT operation

Consider a sales table:

```sql
CREATE TABLE sales (
    sale_id BIGINT,
    customer_id BIGINT,
    sale_date DATE,
    amount DECIMAL(12,2),
    status VARCHAR(20)
)
DISTSTYLE KEY
DISTKEY(customer_id)
COMPOUND SORTKEY(sale_date);
```

Suppose the table contains the following sorted records:

| sale_id | sale_date  | amount |
| ------- | ---------- | ------ |
| 101     | 2026-01-01 | 1,000  |
| 102     | 2026-01-02 | 2,000  |
| 103     | 2026-01-03 | 3,000  |
| 104     | 2026-01-04 | 4,000  |

Now insert a historical record:

```sql
INSERT INTO sales
VALUES (105, 1001, '2026-01-02', 500, 'COMPLETED');
```

The new record can be placed in an unsorted region rather than reorganizing all existing data immediately.

### Conceptual insertion and sort layout

[data-warehouse-diagram:rs-maint-insert]

Initial sort-key dates: **Jan one, two, three, four**. A later Jan-two row can enter an unsorted portion; maintenance may sort and merge it between existing dates. Equal-date row IDs have no guaranteed relative order, and SQL output still requires ORDER BY when order matters.

This is a simplified representation. Redshift's actual placement depends on distribution, loading optimizations and automatic sorting.

Out-of-order ingestion is common in production because of late-arriving events, CDC pipelines, historical backfills and corrections.

### 2.2 UPDATE operation

Suppose the following record exists:

| sale_id | amount | status  |
| ------- | ------ | ------- |
| 101     | 1,000  | PENDING |

Execute:

```sql
UPDATE sales
SET amount = 1500,
    status = 'COMPLETED'
WHERE sale_id = 101;
```

Conceptually, Redshift handles this operation as:

1. Locate the existing record.
2. Mark the old record version for deletion.
3. Write a new record version containing the updated values.
4. Apply transaction visibility rules.
5. Retain the obsolete physical version until it can safely be reclaimed.

An UPDATE therefore behaves internally like a delete followed by an insert.

### Record version lifecycle

[data-warehouse-diagram:rs-maint-update]

Independent update example: **sale 101, amount 1,000/PENDING → 1,500/COMPLETED**. Old physical versions can remain while eligible queries see the appropriate transaction-visible version.

Although a query returns only the appropriate visible record version, multiple physical versions may temporarily exist.

This is one of the reasons frequent updates can be expensive in Redshift.

### 2.3 DELETE operation

Consider:

```sql
DELETE FROM sales
WHERE sale_id = 102;
```

Redshift marks the record as deleted instead of immediately rewriting all affected physical storage blocks.

| sale_id | Physical status     | Visible to new queries after commit |
| ------- | ------------------- | ----------------------------------- |
| 101     | Active              | Yes                                 |
| 102     | Marked for deletion | No                                  |
| 103     | Active              | Yes                                 |
| 104     | Active              | Yes                                 |

The deleted record can continue occupying storage until a subsequent vacuum operation reclaims it.

This is known conceptually as a **dead row** or an obsolete row version.

## 3. Why can deleted records continue consuming storage?

There are three major reasons.

### 3.1 Columnar storage architecture

Consider simplified column blocks:

[data-warehouse-diagram:rs-maint-column-blocks]

The sale ID, amount and status for logical record 102 are obsolete together. These independent chosen values illustrate columns, not literal Redshift block internals or a continuation of every earlier sale state.

Deleting record 102 does not immediately compact every affected column block.

Deleting one logical record may affect multiple compressed column blocks.

Immediately rewriting these blocks for every individual deletion would introduce significant overhead:

- Disk I/O and decompression.
- Recompression and block rewriting.
- Write amplification.
- Transaction synchronization.
- Reduced ingestion throughput.

Redshift defers this physical cleanup and performs it in batches.

### 3.2 Multiversion concurrency control (MVCC)

Redshift uses transaction snapshots to provide consistent query results.

For example, suppose:

| Event | Activity                                                |
| ----- | ------------------------------------------------------- |
| T1    | Transaction A establishes a snapshot of the sales table |
| T2    | Transaction B updates a sales record                    |
| T3    | Transaction B commits                                   |
| T4    | Transaction A continues reading its original snapshot   |
| T5    | Transaction A completes                                 |

Transaction A may still require the previous version of the updated record, depending on its snapshot.

Immediately removing old versions could violate transactional consistency.

Consequently, physical reclamation must respect transaction visibility requirements. Long-running transactions can complicate the reclamation of obsolete data.

[data-warehouse-diagram:rs-maint-snapshot]

### 3.3 Deferred storage reclamation

Batch cleanup is generally more efficient than rewriting compressed blocks after every modification.

Consider a 1-billion-row table receiving 10 million updates every day, with no new business records and no vacuum reclamation.

After thirty days:

[data-warehouse-diagram:rs-maint-bloat]

Assume one billion active records, ten million updates/day for thirty days, one obsolete version per update and no reclamation. **300 million obsolete**, **1.3 billion stored versions**, **300 / 1,300 = 23.08% obsolete**. Active versions increase by zero, while stored-version count is **30%** higher; byte growth depends on compression and block utilization. This deliberately excludes automatic cleanup.

This physical accumulation can increase storage consumption, scanning overhead and maintenance costs.

## 4. How does VACUUM work internally?

VACUUM addresses two independent physical problems:

- Space occupied by obsolete rows.
- Degradation of physical sort order.

For sorting, Redshift processes the unsorted region and, when needed, merges it with the previously sorted region. Large tables can be processed incrementally rather than reorganized in one operation.

### Conceptual vacuum sort and merge process

[data-warehouse-diagram:rs-maint-sort-merge]

Chosen sorted keys **ten, twenty, thirty, forty, fifty**, with unsorted **forty-five, fifteen, thirty-five**. Sort the latter to **fifteen, thirty-five, forty-five**, then merge to **ten, fifteen, twenty, thirty, thirty-five, forty, forty-five, fifty**.

Ordering is illustrated using sort-key values. Actual maintenance is distributed across Redshift storage and compute resources.

### 4.1 How sorting improves query performance

Redshift maintains block-level minimum and maximum values, commonly referred to as **zone maps**.

Consider a query:

```sql
SELECT SUM(amount)
FROM sales
WHERE sale_date BETWEEN '2026-06-01' AND '2026-06-30';
```

With well-sorted data, Redshift can eliminate blocks whose date ranges do not overlap June.

### Block pruning before and after sorting

[data-warehouse-diagram:rs-maint-zone-maps]

In the chosen illustration, six overlapping block ranges require inspection before sorting. After sorting, only one range overlaps June and five can be skipped: **83.33% fewer candidate blocks** under the example assumptions. Actual block ranges, bytes and selectivity determine real savings; the pasted graphic supplies no exact per-block boundary dates.

Sorting can improve range-filtered scans, reduce disk I/O and make suitably distributed and sorted tables more eligible for merge joins.

However, a full-table query with no selective predicates may benefit relatively little from improved sorting.

## 5. What are the different VACUUM operations?

Redshift supports five primary vacuum modes.

[data-warehouse-diagram:rs-maint-modes]

| Operation            | Reclaims deleted rows        | Sorting behavior                            | Primary use case                  |
| -------------------- | ---------------------------- | ------------------------------------------- | --------------------------------- |
| `VACUUM FULL`        | Yes                          | Sort and merge                              | General maintenance               |
| `VACUUM DELETE ONLY` | Yes                          | No sorting                                  | Delete/update-heavy tables        |
| `VACUUM SORT ONLY`   | No                           | Sort and merge                              | Unsorted tables                   |
| `VACUUM REINDEX`     | Yes                          | Recalculates interleaved ordering and sorts | Interleaved sort keys             |
| `VACUUM RECLUSTER`   | Partial reclamation possible | Sorts unsorted portions without full merge  | Large, frequently ingested tables |

### 5.1 VACUUM FULL

This is the default vacuum operation.

```sql
VACUUM FULL sales;
```

Equivalent to:

```sql
VACUUM sales;
```

It addresses deleted-row accumulation and sort-order degradation.

Suppose a fact table has:

| Metric                | Before VACUUM |
| --------------------- | ------------- |
| Physical row versions | 1 billion     |
| Visible records       | 800 million   |
| Obsolete records      | 200 million   |
| Unsorted rows         | 35%           |
| Table size            | 500 GB        |

VACUUM FULL can reclaim eligible obsolete storage and reorganize unsorted data; transaction visibility, configured thresholds and dependent MV retention still apply. One billion physical versions versus 800 million visible rows means **200 million / 20% obsolete** in this independent example, not guaranteed twenty-percent byte reclamation.

It is appropriate after large historical corrections, significant CDC activity, bulk updates or backfills where both physical problems are present.

**Disadvantage:** It may perform unnecessary sorting if only storage reclamation is required, or unnecessary cleanup work if sorting is the primary issue.

### 5.2 VACUUM DELETE ONLY

```sql
VACUUM DELETE ONLY sales;
```

This operation focuses on reclaiming storage associated with deleted records without restoring the table's overall sort order.

Consider a financial transaction table with:

- 2% unsorted rows.
- 25% obsolete row versions.
- Frequent updates to transaction status.

Since the physical sort order is already good, a full vacuum may be unnecessary.

`VACUUM DELETE ONLY` is the more targeted choice when manual intervention is needed.

Redshift also performs this type of maintenance automatically in the background.

### 5.3 VACUUM SORT ONLY

```sql
VACUUM SORT ONLY sales;
```

This operation restores sort order without performing deleted-row reclamation.

Consider an append-heavy event table:

- 40% unsorted rows.
- 0.1% obsolete rows.
- Frequent date-range queries.

The main problem is ineffective block pruning, rather than deleted-row accumulation.

`VACUUM SORT ONLY` addresses that problem directly.

### 5.4 VACUUM REINDEX

[data-warehouse-diagram:rs-maint-reindex]

```sql
VACUUM REINDEX transactions;
```

This operation is for interleaved sort keys. The command is corrected to transactions, the interleaved table defined below; create that table before running it. The earlier sales DDL uses a compound key. REINDEX is not a traditional secondary-index rebuild.

For example:

```sql
CREATE TABLE transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    merchant_id BIGINT,
    transaction_date DATE,
    amount DECIMAL(12,2)
)
INTERLEAVED SORTKEY (
    customer_id,
    merchant_id,
    transaction_date
);
```

Unlike compound sort keys, interleaved sort keys give more balanced importance to multiple key columns.

As the distribution of data changes, the original interleaved ordering can become less effective.

`VACUUM REINDEX` recalculates the interleaved key distribution and then performs full vacuum maintenance.

It is more expensive than a regular full vacuum because of the additional analysis and potentially extensive data reorganization.

You can inspect interleaved sort-key information using:

```sql
SELECT *
FROM svv_interleaved_columns;
```

Do not confuse `VACUUM REINDEX` with rebuilding a B-tree index in PostgreSQL. Redshift interleaved sort keys are a physical data organization mechanism, not traditional secondary indexes.

### 5.5 VACUUM RECLUSTER

```sql
VACUUM RECLUSTER events;
```

Consider a 5 TB event table continuously receiving new records while most dashboards query only the most recent seven days.

Performing a full merge with several terabytes of historical data can be unnecessarily expensive.

`VACUUM RECLUSTER` sorts unsorted portions while avoiding a full merge with the existing sorted region.

### Full merge versus reclustering

[data-warehouse-diagram:rs-maint-recluster]

Chosen decimal storage: **4.8 TB history + 200 GB new = five TB**. RECLUSTER sorts unsorted portions without a full merge into the historical sorted region; two hundred GB is the chosen new data volume, not a measured upper bound on all maintenance I/O.

Important limitations: it does not guarantee complete deleted-row reclamation or a fully sorted table. It is unsupported for interleaved sort keys and `DISTSTYLE ALL` tables.

## 6. Understanding VACUUM thresholds, BOOST and FORCE

### 6.1 VACUUM threshold

[data-warehouse-diagram:rs-maint-threshold]

The default VACUUM threshold is 95%.

For sorting, this means Redshift can skip the sort phase when at least 95% of rows are already sorted.

For applicable reclamation phases, the threshold represents the target minimum proportion of rows that are not marked for deletion.

```sql
VACUUM FULL sales TO 95 PERCENT;
```

To request more aggressive maintenance:

```sql
VACUUM FULL sales TO 100 PERCENT;
```

| Threshold | When sorting can be skipped | Reclamation target                |
| --------- | --------------------------- | --------------------------------- |
| 75%       | At least 75% sorted         | At least 75% nondeleted           |
| 90%       | At least 90% sorted         | At least 90% nondeleted           |
| 95%       | At least 95% sorted         | At least 95% nondeleted           |
| 100%      | Already fully sorted        | Reclaim all eligible deleted rows |

A 100% threshold is potentially more expensive because Redshift may need to rewrite blocks containing relatively few obsolete records.

A higher threshold is not automatically the right default. A FULL operation that performs a complete sort can also fully clean eligible deleted rows; when sorting is skipped, its delete target follows the threshold. REINDEX and RECLUSTER do not accept TO threshold PERCENT. [Mode and threshold semantics](https://docs.aws.amazon.com/redshift/latest/dg/r_VACUUM_command.html).

### 6.2 VACUUM BOOST

[data-warehouse-diagram:rs-maint-boost]

```sql
VACUUM FULL sales BOOST;
```

BOOST requests additional available resources to accelerate maintenance.

It can increase memory and disk resource usage and prevents concurrent updates and deletes on the affected table throughout the operation.

Use BOOST during controlled low-load periods. It requires a named table, is unsupported with REINDEX and ignored with DELETE ONLY. Check available workspace and concurrent workload impact.

### 6.3 VACUUM FORCE

[data-warehouse-diagram:rs-maint-force]

Materialized views that have not yet refreshed can require retained versions of deleted base-table records.

```sql
VACUUM FULL sales TO 100 PERCENT FORCE;
```

FORCE allows reclamation without preserving those versions for dependent materialized views. The affected views will require a full recomputation at their next refresh instead of incremental maintenance.

On releases supporting the documented MV-retention behavior, consider refreshing stale dependent MVs before vacuuming if incremental refresh should be preserved. FORCE instead marks affected stale MVs for recomputation and is not valid for SORT ONLY, RECLUSTER or database-wide vacuum. It does not bypass transaction visibility. [FORCE and dependent materialized views](https://docs.aws.amazon.com/redshift/latest/dg/r_VACUUM_command.html).

## 7. What is ANALYZE, and what does it update?

ANALYZE collects statistical information about table data and stores it in Redshift's internal metadata for use by the cost-based query optimizer.

```sql
ANALYZE sales;
```

The optimizer needs to estimate the cost of different execution strategies before executing a query.

It must answer questions such as:

- How many records will satisfy a filter?
- Which table should be the inner side of a hash join?
- Is broadcasting a table cheaper than redistributing both tables?
- In what order should multiple tables be joined?
- How many groups will an aggregation produce?
- How large will intermediate query results be?

Without accurate statistics, these decisions become unreliable.

### 7.1 What statistical information is collected?

[data-warehouse-diagram:rs-maint-statistics]

The statistics available to the optimizer include information about:

| Statistic                   | Purpose                                    |
| --------------------------- | ------------------------------------------ |
| Estimated row count         | Determines table cardinality               |
| Distinct value estimates    | Estimates join and grouping cardinality    |
| Value distribution          | Estimates predicate selectivity            |
| Frequently occurring values | Helps account for nonuniform distributions |
| NULL fraction               | Estimates NULL-related predicates          |
| Average column width        | Helps estimate intermediate data sizes     |

Redshift uses sampling to calculate column statistics rather than necessarily scanning every record in every column.

These statistics are different from physical block-level zone maps. ANALYZE does not physically reorganize the table or reclaim storage.

### 7.2 How stale statistics affect query execution

Consider two tables.

| Table               | Rows       | Illustrative data size |
| ------------------- | ---------- | ---------------------- |
| `fact_transactions` | 1 billion  | 500 GB                 |
| `customer_events`   | 50 million | 10 GB                  |

Query:

```sql
SELECT
    t.customer_id,
    SUM(t.amount)
FROM fact_transactions t
JOIN customer_events e
    ON t.customer_id = e.customer_id
WHERE e.event_type = 'PURCHASE'
GROUP BY t.customer_id;
```

Suppose the distribution of `event_type` has changed significantly since the last ANALYZE.

| Metric                       | Stale statistics | Actual data |
| ---------------------------- | ---------------- | ----------- |
| Total event records          | 50 million       | 50 million  |
| PURCHASE records             | 50,000           | 20 million  |
| Filter selectivity           | 0.1%             | 40%         |
| Cardinality estimation error | —                | 400×        |

### Estimated versus actual matching rows

[data-warehouse-diagram:rs-maint-estimates]

In fifty million event rows, **fifty thousand / 0.1% estimated** versus **twenty million / 40% actual** gives a **400× cardinality discrepancy**. This does not by itself prove a particular replacement join strategy.

The optimizer might incorrectly consider the filtered events table small enough to broadcast.

Consequences could include:

- Excessive network redistribution.
- Oversized hash tables.
- Insufficient memory for intermediate results.
- Disk spilling.
- Inefficient join order.
- Increased query execution time.

Execute:

```sql
ANALYZE customer_events;
```

If ANALYZE actually runs and captures the changed column distribution, the optimizer can reconsider its estimates and strategy. Verify the outcome rather than assuming a successful statement refreshed statistics despite its skip threshold. Also validate grain: multiple PURCHASE events per customer multiply transaction rows in this join. If the intent is customer eligibility rather than an event-weighted measure, use a validated semi-join/EXISTS or distinct eligible-customer relation.

### 7.3 Execution plan comparison

Before ANALYZE, an illustrative execution plan might contain:

```text
XN Hash Join DS_BCAST_INNER
  -> XN Seq Scan on fact_transactions
  -> XN Hash
       -> XN Seq Scan on customer_events
            Filter: event_type = 'PURCHASE'
            rows=50000
```

After ANALYZE:

```text
XN Hash Join DS_DIST_INNER
  -> XN Seq Scan on fact_transactions
  -> XN Hash
       -> XN Seq Scan on customer_events
            Filter: event_type = 'PURCHASE'
            rows=20000000
```

The optimizer might determine that redistributing the filtered inner input is preferable to broadcasting it.

These are illustrative execution plans. The actual strategy depends on the distribution keys, available resources, table statistics and estimated costs.

**Interview insight:** ANALYZE does not directly change distribution keys or join algorithms. It provides better statistical inputs so that the optimizer can select a more appropriate execution plan.

## 8. Different ways to perform ANALYZE

### 8.1 Analyze the entire table

```sql
ANALYZE sales;
```

Or explicitly:

```sql
ANALYZE sales ALL COLUMNS;
```

Useful after significant data changes, especially when many columns have changed distributions.

### 8.2 Analyze selected columns

```sql
ANALYZE sales (
    customer_id,
    sale_date,
    status
);
```

This is useful for wide tables containing hundreds of columns when only a small subset is frequently used in query predicates.

For example, a 300-column transaction table might primarily use:

- `customer_id` for joins.
- `transaction_date` for filtering.
- `transaction_status` for filtering.
- `merchant_id` for grouping.

Analyzing these columns can reduce unnecessary maintenance work.

### 8.3 Analyze predicate columns

[data-warehouse-diagram:rs-maint-predicate-columns]

```sql
ANALYZE sales PREDICATE COLUMNS;
```

Redshift identifies relevant columns based on historical query usage and physical table design.

These include columns used in filters, join conditions and grouping operations, as well as sort and distribution keys.

This is a useful production option for large, wide tables.

Historical predicates may not represent a new workload. If no predicate columns are marked, Redshift analyzes all columns even with PREDICATE COLUMNS. Default ALL COLUMNS and explicit column lists have different scopes; unsupported external-table analysis is not a substitute for source/catalog statistics. [ANALYZE scope and skipping](https://docs.aws.amazon.com/redshift/latest/dg/r_ANALYZE.html).

### 8.4 Analyze all tables

```sql
ANALYZE;
```

This applies to tables in the current database.

Although convenient, it is generally better to perform targeted maintenance rather than indiscriminately analyzing an entire enterprise data warehouse.

### 8.5 ANALYZE threshold

[data-warehouse-diagram:rs-maint-analyze-threshold]

The default `analyze_threshold_percent` is 10%.

If fewer than 10% of records have changed since the previous analysis, Redshift can skip a requested ANALYZE operation.

Consider:

| Total records | Modified records | Percentage | Default behavior      |
| ------------- | ---------------- | ---------- | --------------------- |
| 100 million   | 2 million        | 2%         | May skip              |
| 100 million   | 8 million        | 8%         | May skip              |
| 100 million   | 20 million       | 20%        | Eligible for analysis |
| 100 million   | 50 million       | 50%        | Eligible for analysis |

However, even a small percentage of changes can significantly alter the distribution of an important column.

For example, a table containing one billion records receives five million transactions from a newly launched product.

Five million is **0.5% of the one-billion-row starting table**; if all are new inserts, it is approximately **0.4975% of the resulting 1.005 billion rows**. Small global change can still matter greatly to a new product cohort. Analyze the actual changed predicate column; the following sale_date/status command illustrates syntax rather than the absent product column.

To lower or bypass the threshold for the current session:

```sql
SET analyze_threshold_percent TO 0;

ANALYZE sales (sale_date, status);

RESET analyze_threshold_percent;
```

Use a dedicated session or capture and restore the exact original threshold. RESET returns the configured default, which may differ from that original value. Setting zero removes skip protection, so scope it to a justified operation. [Analysis sampling and workload considerations](https://docs.aws.amazon.com/redshift/latest/dg/t_Analyzing_tables.html).

## 9. How does automatic vacuuming work in Redshift?

Modern Redshift includes automated maintenance capabilities that substantially reduce the need for manual vacuum operations.

There are three relevant mechanisms.

[data-warehouse-diagram:rs-maint-automatic]

### 9.1 Automatic vacuum delete

Redshift monitors tables for obsolete records and initiates background cleanup based on accumulated deletions and system workload.

Conceptually, accumulated obsolete rows and workload conditions influence scheduling.

During busy periods, automatic vacuum deletion can be paused to reduce competition with user queries.

The exact scheduling decisions are managed internally. Do not assume that automatic vacuuming always starts when a fixed deleted-row percentage is reached.

### 9.2 Automatic table sorting

Redshift observes query access patterns and physical table organization to determine whether background sorting would benefit the workload.

It considers whether improving sort order would meaningfully improve scans.

For example:

| Table                | Unsorted rows | Estimated sorting benefit |
| -------------------- | ------------- | ------------------------- |
| Historical archive   | 80%           | 3%                        |
| Sales dashboard fact | 30%           | 65%                       |
| Customer dimension   | 15%           | 5%                        |

The sales fact table is a stronger candidate for sorting despite having fewer unsorted rows than the archive table.

### Compare sort benefit with unsorted percentage

[data-warehouse-diagram:rs-maint-sort-benefit]

Chosen table examples: archive **eighty percent unsorted / three percent estimated benefit**, dashboard fact **thirty / sixty-five**, customer dimension **fifteen / five**. Sorting benefit is an estimate related to observed scan/filter workloads, not guaranteed overall runtime savings.

This is why `vacuum_sort_benefit` is often more useful than `unsorted` alone when deciding whether manual sorting is necessary.

### 9.3 Automatic ANALYZE

Redshift monitors data modifications and updates statistics in the background when system activity permits.

Additionally, Redshift automatically collects statistics in situations such as:

| Operation                     | Automatic statistics collection |
| ----------------------------- | ------------------------------- |
| `CREATE TABLE AS SELECT`      | Yes                             |
| `CREATE TEMP TABLE AS SELECT` | Yes                             |
| `SELECT INTO`                 | Yes                             |
| `COPY` into an empty table    | Yes, under default behavior     |
| Regular INSERT/UPDATE/DELETE  | Background ANALYZE as needed    |
| MERGE                         | Background ANALYZE as needed    |

COPY statistics collection can be controlled using STATUPDATE; this Parquet example is supported. Supply same-Region S3 access, a configured default IAM role and files matching the target column order/types. The snippet is not a complete load-validation workflow. [Columnar COPY considerations](https://docs.aws.amazon.com/redshift/latest/dg/copy-usage_notes-copy-from-columnar.html).

```sql
COPY sales
FROM 's3://company-data/sales/'
IAM_ROLE default
FORMAT AS PARQUET
STATUPDATE ON;
```

Automatic ANALYZE and explicit ANALYZE complement each other. If statistics are already sufficiently current, redundant operations can be skipped.

### 9.4 When is manual maintenance still required?

Automatic maintenance is generally sufficient for well-designed workloads, but manual intervention can be useful after:

| Scenario                                                    | Potential manual operation                  |
| ----------------------------------------------------------- | ------------------------------------------- |
| Large historical backfill                                   | `VACUUM SORT ONLY` and `ANALYZE`            |
| Large number of deletes                                     | `VACUUM DELETE ONLY`                        |
| Major CDC-driven update workload                            | `VACUUM FULL`                               |
| Significant column distribution change                      | Targeted `ANALYZE`                          |
| Continuous workload with insufficient cleanup opportunities | Scheduled targeted maintenance              |
| Urgent query performance degradation                        | Diagnose and select appropriate maintenance |

Automatic maintenance does not guarantee that a table will be optimized before a particular business reporting SLA.

## 10. How do you identify tables requiring maintenance?

The most important system view for this purpose is:

```text
SVV_TABLE_INFO
```

### 10.1 Monitor table health

[data-warehouse-diagram:rs-maint-health]

```sql
SELECT
    table_id,
    "schema" AS schema_name,
    "table" AS table_name,
    size AS size_mb,
    tbl_rows,
    estimated_visible_rows,
    unsorted,
    stats_off,
    vacuum_sort_benefit,
    skew_rows
FROM svv_table_info
ORDER BY size DESC;
```

Important columns:

| Column                   | Meaning                                             |
| ------------------------ | --------------------------------------------------- |
| `size`                   | Table size measured in 1 MB blocks                  |
| `tbl_rows`               | Physical rows, including obsolete records           |
| `estimated_visible_rows` | Estimated nondeleted row count                      |
| `unsorted`               | Percentage of physically unsorted rows              |
| `stats_off`              | Statistics staleness indicator from 0 to 100        |
| `vacuum_sort_benefit`    | Estimated scan-performance improvement from sorting |
| `skew_rows`              | Indicator of uneven row distribution across slices  |

Separate statistics staleness, sort benefit, deleted-version estimates and key skew. SVV_TABLE_INFO covers nonempty user tables/MVs in the connected database and needs superuser or granted SELECT access. Retain table_id and observation time; unknown or stale estimates are not proof that no maintenance is needed. The difference between tbl_rows and estimated_visible_rows estimates deleted versions, not directly reclaimable blocks or exact savings. [Table-health fields](https://docs.aws.amazon.com/redshift/latest/dg/r_SVV_TABLE_INFO.html).

### 10.2 Identify deleted-row accumulation

```sql
SELECT
    table_id,
    "schema" AS schema_name,
    "table" AS table_name,
    size AS size_mb,
    tbl_rows AS physical_rows,
    estimated_visible_rows AS visible_rows,
    GREATEST(
        tbl_rows - estimated_visible_rows, 0
    ) AS estimated_deleted_rows,
    ROUND(
        100.0 *
        GREATEST(
            tbl_rows - estimated_visible_rows, 0
        ) / NULLIF(tbl_rows, 0),
        2
    ) AS deleted_pct
FROM svv_table_info
WHERE tbl_rows > 0
ORDER BY deleted_pct DESC;
```

Example output:

| Table             | Physical rows | Visible rows | Deleted % |
| ----------------- | ------------- | ------------ | --------- |
| customer_events   | 100 M         | 70 M         | 30%       |
| fact_transactions | 500 M         | 400 M        | 20%       |
| fact_sales        | 200 M         | 190 M        | 5%        |
| dim_customer      | 10 M          | 9.9 M        | 1%        |

The first two tables are stronger candidates for storage reclamation.

These are estimates, not exact counts of reclaimable physical blocks.

### 10.3 Identify tables requiring sorting

```sql
SELECT
    table_id,
    "schema" AS schema_name,
    "table" AS table_name,
    size AS size_mb,
    unsorted,
    vacuum_sort_benefit,
    sortkey1
FROM svv_table_info
WHERE unsorted > 5
ORDER BY vacuum_sort_benefit DESC;
```

Example output:

| Table             | Size   | Unsorted | Sorting benefit |
| ----------------- | ------ | -------- | --------------- |
| fact_transactions | 800 GB | 30%      | 65%             |
| fact_sales        | 500 GB | 25%      | 45%             |
| audit_events      | 2 TB   | 75%      | 4%              |
| dim_customer      | 2 GB   | 12%      | 2%              |

Despite having the highest unsorted percentage, `audit_events` is not necessarily the highest maintenance priority.

The expected improvement relative to maintenance cost is more important.

### 10.4 Identify tables requiring ANALYZE

```sql
SELECT
    table_id,
    "schema" AS schema_name,
    "table" AS table_name,
    tbl_rows,
    stats_off,
    size AS size_mb
FROM svv_table_info
WHERE stats_off >= 10
ORDER BY stats_off DESC;
```

Example output:

| Table         | stats_off | Action                  |
| ------------- | --------- | ----------------------- |
| fact_payments | 80        | High-priority ANALYZE   |
| fact_sales    | 35        | Investigate and analyze |
| dim_customer  | 12        | Consider ANALYZE        |
| dim_date      | 0         | No action required      |

`stats_off` is a statistics staleness indicator. It should not be interpreted as an exact percentage of rows modified since the last ANALYZE.

## 11. How do you monitor VACUUM and ANALYZE operations?

[data-warehouse-diagram:rs-maint-history]

Redshift provides several monitoring views.

| System view           | Purpose                           |
| --------------------- | --------------------------------- |
| `SVV_TABLE_INFO`      | Current table health              |
| `SYS_VACUUM_HISTORY`  | Vacuum activity and results       |
| `SYS_ANALYZE_HISTORY` | Statistics maintenance history    |
| `SVV_VACUUM_PROGRESS` | Vacuum progress                   |
| `SVV_VACUUM_SUMMARY`  | Vacuum operation summaries        |
| `STL_VACUUM`          | Legacy vacuum history             |
| `STL_ANALYZE`         | Legacy analysis history           |
| `SYS_QUERY_HISTORY`   | Query runtime and workload impact |
| `SYS_QUERY_DETAIL`    | Detailed query execution metrics  |

Prefer the modern `SYS_*` monitoring views where applicable, particularly when designing monitoring that covers provisioned and serverless environments.

Some views require elevated database privileges, and legacy views have deployment-specific limitations.

### 11.1 Monitor VACUUM history

```sql
SELECT
    database_name,
    table_id,
    query_id,
    transaction_id,
    schema_name,
    table_name,
    vacuum_type,
    is_automatic,
    status,
    start_time,
    end_time,
    duration / 1000000.0 AS duration_seconds,
    rows_before_vacuum,
    reclaimable_rows,
    reclaimed_rows,
    reclaimed_blocks
FROM sys_vacuum_history
ORDER BY start_time DESC
LIMIT 100;
```

The revised history query retains database/table and query/transaction identity. Duration is microseconds; reclaimed_blocks is a block count. Automatic vacuum can have NULL query_id, and normal users may see only their own rows. Separate completion/skipping/failure from effectiveness; do not infer current table health only from command success. [Vacuum-history semantics](https://docs.aws.amazon.com/redshift/latest/dg/SYS_VACUUM_HISTORY.html).

### 11.2 Monitor running VACUUM operations

```sql
SELECT
    database_name,
    table_id,
    query_id,
    transaction_id,
    schema_name,
    table_name,
    vacuum_type,
    status,
    start_time
FROM sys_vacuum_history
WHERE end_time IS NULL
ORDER BY start_time;
```

For additional progress information in supported environments:

```sql
SELECT *
FROM svv_vacuum_progress;
```

### 11.3 Monitor ANALYZE history

```sql
SELECT
    table_id,
    transaction_id,
    database_name,
    table_name,
    is_automatic,
    status,
    rows,
    modified_rows,
    analyze_threshold_percent,
    start_time,
    end_time,
    last_analyze_time
FROM sys_analyze_history
ORDER BY start_time DESC
LIMIT 100;
```

SYS_ANALYZE_HISTORY requires superuser access. The revised example keeps table_id and transaction identity because names can collide or change. Its documented statuses include Full, PredicateColumn and Skipped; automatic is represented as a character flag, unlike the vacuum-history boolean. Check outcome, scope and timing rather than assuming every issued command refreshed all columns. [Analyze-history fields](https://docs.aws.amazon.com/redshift/latest/dg/SYS_ANALYZE_HISTORY.html).

## 12. How would you decide which maintenance operation to execute?

A production maintenance strategy should be based on multiple metrics rather than a fixed schedule.

The following is an example decision matrix.

| Deleted rows | Unsorted rows | Sorting benefit | Stats staleness | Recommended action |
| ------------ | ------------- | --------------- | --------------- | ------------------ |
| 30%          | 2%            | 3%              | 2               | DELETE ONLY        |
| 1%           | 40%           | 60%             | 5               | SORT ONLY          |
| 30%          | 40%           | 60%             | 45              | FULL + ANALYZE     |
| 1%           | 2%            | 2%              | 70              | ANALYZE            |
| 1%           | 50%           | 3%              | 2               | Defer and monitor  |
| 1%           | 2%            | 2%              | 2               | No action          |

### Illustrative maintenance decision

[data-warehouse-diagram:rs-maint-decision]

Chosen fact_transactions signals: **25% estimated deleted**, **35% unsorted**, **fifty percent estimated sorting benefit**, **stats_off thirty**. The example framework suggests FULL plus predicate-column ANALYZE, subject to actual permissions, release/mode eligibility, source activity, space, MV dependencies and SLA priorities. These are suggestions for review, not automatic command execution or AWS limits.

### 12.1 Generate maintenance recommendations using SQL

```sql
WITH table_health AS (
    SELECT
        "schema" AS schema_name,
        "table" AS table_name,
        size AS size_mb,
        unsorted,
        stats_off,
        vacuum_sort_benefit,
        ROUND(
            100.0 *
            GREATEST(
                tbl_rows - estimated_visible_rows, 0
            ) / NULLIF(tbl_rows, 0),
            2
        ) AS deleted_pct
    FROM svv_table_info
    WHERE tbl_rows > 0
)
SELECT
    *,
    CASE
        WHEN deleted_pct >= 20
             AND unsorted >= 5
             AND vacuum_sort_benefit >= 20
            THEN 'VACUUM FULL'

        WHEN deleted_pct >= 20
            THEN 'VACUUM DELETE ONLY'

        WHEN unsorted >= 5
             AND vacuum_sort_benefit >= 20
            THEN 'VACUUM SORT ONLY'

        ELSE 'NO VACUUM REQUIRED'
    END AS vacuum_recommendation,

    CASE
        WHEN stats_off >= 10
            THEN 'ANALYZE'
        ELSE 'NO ANALYZE REQUIRED'
    END AS analyze_recommendation

FROM table_health
ORDER BY size_mb DESC;
```

The framework chooses twenty-percent estimated deleted rows, twenty-percent sort benefit, five-percent unsorted rows and stats_off ten. Its rounded estimate and CASE boundaries are illustrative, not automatic operational rules. Review unknown estimates, intentional ALL distribution, interleaved/MV restrictions and prior automatic maintenance before accepting a suggestion; a NO ... REQUIRED label is only this heuristic's result.

## 13. Can maintenance operations affect production workloads?

**Yes. VACUUM and ANALYZE are not resource-free background operations.**

Even though Redshift supports concurrent access during much of its maintenance, significant resource contention can occur.

### 13.1 Disk I/O contention

VACUUM may read and rewrite large volumes of compressed data.

Consider a 5 TB fact table undergoing extensive sorting.

At the same time, business intelligence dashboards are scanning the same table.

Both operations compete for storage throughput and compute resources.

### Illustrative workload contention

[data-warehouse-diagram:rs-maint-contention]

The pasted scenario places a heavy manual vacuum approximately from **02:00 to 04:00**, but supplies no reliable per-time latency samples. The diagram shows resource competition conceptually; it does not reconstruct chart values or claim a measured benchmark.

### 13.2 CPU and memory consumption

Sorting, decompression, recompression and statistical sampling require computational resources.

Maintenance may contribute to increased query queue times, reduced memory availability, disk spilling and lower ETL throughput.

ANALYZE is often less disruptive than a large full vacuum, but analyzing hundreds of large, wide tables can still be resource-intensive.

### 13.3 Locking and concurrent operations

| Concurrent operation       | Possible behavior during VACUUM                     |
| -------------------------- | --------------------------------------------------- |
| SELECT                     | Generally permitted                                 |
| INSERT                     | Generally permitted, with potential contention      |
| COPY                       | Generally permitted, with potential contention      |
| UPDATE                     | Can be temporarily blocked during relevant phases   |
| DELETE                     | Can be temporarily blocked during relevant phases   |
| ALTER TABLE                | Can be blocked until vacuum finishes with the table |
| UPDATE/DELETE during BOOST | Blocked for the vacuum duration                     |

Consequently, VACUUM is neither a complete table outage nor an operation with zero workload impact.

Locking depends on mode and phase. Current supported releases permit concurrent vacuum operations on different tables, but not two on the same table. Bound concurrency by available resources and workload impact rather than treating all maintenance as free or globally serial. Review release/deployment support. [Maintenance scheduling and access](https://docs.aws.amazon.com/redshift/latest/dg/t_Reclaiming_storage_space202.html).

### 13.4 Additional temporary storage

Vacuuming may require workspace for sorting, rewriting and merging data blocks.

This creates an operational risk when storage utilization is already high, particularly for large tables undergoing extensive reorganization.

Avoid waiting until storage capacity becomes critically constrained before addressing table bloat.

### 13.5 Materialized view dependencies

Materialized views can increase maintenance complexity.

Reclaiming obsolete base-table versions aggressively may require dependent materialized views to perform expensive full refreshes.

Monitor materialized-view freshness and refresh history before forcing reclamation.

### 13.6 Impact on serverless costs

In Redshift Serverless, maintenance can consume compute resources and interfere with concurrent workloads.

User-initiated heavy maintenance can affect compute consumption and potentially increase cost. Its actual billing impact depends on the type of activity and serverless billing behavior.

Monitor compute usage and workload latency before deciding that more frequent manual vacuuming is beneficial.

### 13.7 What happens if VACUUM fails?

A partially completed vacuum does not normally leave the table inconsistent.

For ordinary interrupted sort/merge work, committed merges remain, while uncommitted incremental sorts may be lost and manual restart is needed; REINDEX has its own resume semantics. Investigate the failure and available capacity before retrying. [Vacuum failure behavior](https://docs.aws.amazon.com/redshift/latest/dg/t_Reclaiming_storage_space202.html).

## 14. How would you reduce the need for VACUUM?

The best approach is not necessarily to vacuum more frequently. It is to design ingestion patterns that create less maintenance overhead.

### 14.1 Load data in sort-key order

If the table uses:

```text
SORTKEY(transaction_date)
```

Prefer loading batches ordered by `transaction_date` where practical, particularly when incoming data follows increasing sort-key ranges.

This improves the opportunity for efficient physical placement.

Presorting source data is not a guarantee of perfectly sorted Redshift storage because distribution and parallel ingestion also influence placement.

### 14.2 Avoid frequent single-row updates

Poor approach:

```sql
UPDATE fact_transactions
SET status = 'COMPLETED'
WHERE transaction_id = 1001;

UPDATE fact_transactions
SET status = 'FAILED'
WHERE transaction_id = 1002;
```

Repeated thousands or millions of times.

Better approach:

```sql
MERGE INTO fact_transactions AS target
USING staging_transactions AS source

ON target.transaction_id = source.transaction_id

WHEN MATCHED THEN
    UPDATE SET
        status = source.status,
        amount = source.amount

WHEN NOT MATCHED THEN
    INSERT (
        transaction_id,
        status,
        amount
    )
    VALUES (
        source.transaction_id,
        source.status,
        source.amount
    );
```

Batch MERGE can reduce statement overhead. Validate unique business keys and source ordering; reduce multiple changes to the intended final event without losing delete/reinsert semantics. This minimal INSERT lists only three fields, so adapt it to all required target columns, defaults and security rules.

However, MERGE still creates obsolete versions when it updates existing records. It does not eliminate the need for vacuum maintenance.

### 14.3 Avoid updating unchanged records

Consider a CDC staging table containing one million records, of which only 100,000 have actually changed.

Updating all one million matching records creates unnecessary obsolete versions.

Instead, identify genuinely changed records before performing the upsert.

For example:

```sql
CREATE TEMP TABLE changed_transactions AS
SELECT s.*
FROM staging_transactions s
LEFT JOIN fact_transactions t
    ON s.transaction_id = t.transaction_id
WHERE t.transaction_id IS NULL
   OR s.record_hash <> t.record_hash;
```

Assume unique non-NULL target/source transaction IDs, deduplicated staging and non-NULL hashes with identical canonicalization of all compared business fields, including NULLs and types. Hash collisions remain possible; use an appropriate hash and independent reconciliation or direct field comparison when required. The LEFT JOIN also captures new IDs; it is not delete propagation or version-order enforcement.

Then perform MERGE using `changed_transactions`.

### Avoiding unnecessary row updates

[data-warehouse-diagram:rs-maint-change-aware]

If all one million rows already exist and only 100,000 business records changed, change-aware handling avoids **900,000 / ninety percent** unnecessary updates and corresponding modeled obsolete versions. New IDs are INSERTs, not updates, and actual byte/work savings differ.

This is particularly important for CDC pipelines using Debezium, Kafka, AWS DMS, Spark or Glue.

### 14.4 Use append-only designs where appropriate

For audit and event history, consider storing each event as a new record rather than continuously updating previous records.

Examples include transaction events, status transitions, account history and application logs.

However, append-only designs introduce their own challenges around storage, latest-record queries and deduplication. They are not suitable for every fact table.

### 14.5 Use TRUNCATE instead of DELETE when removing all records

Poor approach for a disposable staging table:

```sql
DELETE FROM staging_sales;
```

Better approach:

```sql
TRUNCATE TABLE staging_sales;
```

TRUNCATE removes the table contents without creating a dead-row version for every record.

**Important:** Redshift TRUNCATE commits the transaction in which it executes and cannot be rolled back. Do not treat it as an ordinary transactional DELETE.

### 14.6 Consider deep copy for severely degraded tables

[data-warehouse-diagram:rs-maint-deep-copy]

Suppose a large fact table has:

- 60% deleted-row versions.
- 80% unsorted rows.
- Significant physical fragmentation.
- A requirement to change distribution design.

A table rebuild or deep copy may be more efficient than a large vacuum operation.

```sql
CREATE TABLE fact_sales_new
(
    LIKE fact_sales
);
```

```sql
INSERT INTO fact_sales_new
SELECT *
FROM fact_sales
ORDER BY sale_date;
```

```sql
ANALYZE fact_sales_new;
```

LIKE reproduces selected physical/schema properties, not a complete migration of grants, policies, defaults and dependencies. If the goal includes a new distribution design, explicitly define or alter that design; the shown LIKE alone does not change it. Validate column alignment instead of relying on SELECT * when schema can evolve. A deep copy removes obsolete physical versions from the copied visible rows, not duplicate business records.

The rebuild requires additional storage, and concurrent changes must be paused or captured and reconciled before the final cutover.

## 15. Production example: Redshift maintenance for a CDC pipeline

Consider an enterprise financial data warehouse.

Assume the transaction fact table has the following characteristics.

| Metric                 | Value       |
| ---------------------- | ----------- |
| Active records         | 500 million |
| Table size             | 2 TB        |
| Daily inserts          | 5 million   |
| Daily updates          | 10 million  |
| Daily deletes          | 1 million   |
| CDC refresh SLA        | 30 minutes  |
| Dashboard availability | 24×7        |

Every day, 11 million existing record versions become obsolete, assuming each update produces one obsolete version.

Without reclamation, the obsolete versions accumulate rapidly.

[data-warehouse-diagram:rs-maint-cdc-growth]

No-cleanup model at day d, in millions: **active = 500 + (five − one) × d**; **obsolete = eleven × d**; **physical = 500 + fifteen × d**. At thirty days: **620 million active**, **330 million obsolete**, **950 million physical**, **34.74% obsolete**. This assumes unique eligible daily inserts/deletes, each update creates one obsolete version, and no automatic reclamation; it does not predict exact stored bytes.

### 15.1 Recommended maintenance workflow

The CDC pipeline should be designed to minimize unnecessary updates, while a separate maintenance workflow monitors physical and statistical table health.

[data-warehouse-diagram:rs-maint-cdc-workflow]

Workflow: load staging → validate/deduplicate events → apply actual changes and deletes → commit/reconcile/checkpoint → inspect table health → allow automatic or targeted maintenance → validate resulting storage and query behavior. Progress and sink effects need replay-safe coordination; the arrows alone do not implement exactly-once delivery.

### 15.2 Airflow-based maintenance orchestration

I would use a dedicated maintenance DAG rather than running a full vacuum after every 30-minute CDC batch.

Example architecture:

[data-warehouse-diagram:rs-maint-orchestration]

VACUUM and ANALYZE may both be selected for the same table and should be coordinated appropriately.

A production DAG should:

- Evaluate table health periodically.
- Exclude tables already undergoing maintenance.
- Respect low-traffic maintenance windows and ingestion SLAs.
- Limit the number of simultaneous heavy maintenance operations.
- Validate available capacity and monitor long-running transactions.
- Execute VACUUM outside explicit transaction blocks.
- Publish maintenance metrics and send alerts on failures.
- Reevaluate table health after successful maintenance.

For example, using Python and an existing Redshift database connection:

```python
def maintain_table(conn, vacuum_sql=None, analyze_sql=None):
    """Run trusted maintenance SQL on an idle, dedicated connection."""
    if not conn.autocommit:
        raise ValueError("Use a dedicated connection already in autocommit mode")

    with conn.cursor() as cursor:
        if vacuum_sql:
            cursor.execute(vacuum_sql)
        if analyze_sql:
            cursor.execute(analyze_sql)
```

The repaired helper requires an idle, dedicated connection that is already in autocommit mode; it deliberately does not toggle a shared connection and risk committing unrelated work. The caller owns connection lifecycle and SQL generation from validated catalog identifiers and allowlisted operations. Failures propagate; VACUUM and ANALYZE are separate statements, so one can succeed before the other fails. This helper does not schedule jobs, guarantee maintenance privileges or provide complete retry/audit handling.

A common implementation mistake is wrapping VACUUM inside a transaction:

```sql
BEGIN;

VACUUM FULL fact_transactions;

COMMIT;
```

The BEGIN/VACUUM/COMMIT block is an intentionally invalid example. Run VACUUM outside a transaction with appropriate privileges. AWS also documents that insufficient table permissions can yield a successful-looking no-op; verify history and actual effects. [VACUUM permissions and transaction limits](https://docs.aws.amazon.com/redshift/latest/dg/r_VACUUM_command.html).

## 16. How do you measure whether maintenance was successful?

A successful command does not necessarily mean successful performance optimization.

You must compare operational and query metrics before and after maintenance.

Illustrative results:

| Metric                                | Before maintenance | After maintenance |
| ------------------------------------- | ------------------ | ----------------- |
| Table size                            | 2,000 GB           | 1,500 GB          |
| Obsolete rows                         | 28%                | 2%                |
| Unsorted rows                         | 45%                | 3%                |
| stats_off                             | 40                 | 0                 |
| Data scanned per representative query | 800 GB             | 120 GB            |
| P95 query latency                     | 48 seconds         | 9 seconds         |

[data-warehouse-diagram:rs-maint-outcomes]

Hypothetical endpoint calculations: storage **2,000 → 1,500 GB**, **25% lower**; scan **800 → 120 GB**, **85% lower**; P95 **48 → nine seconds**, **81.25% lower**; unsorted **45 → three percent**, **42 percentage points / 93.33% relative reduction**. Obsolete rows **28 → two percent** is **26 percentage points**, not twenty-six percent relative.

For a fair performance comparison, run representative queries under comparable workload, compute capacity and data conditions.

You can disable result caching for the benchmark session:

```sql
SET enable_result_cache_for_session TO OFF;
```

Restore the exact prior session cache setting after testing; turning it off does not flush SSD or compiled-code caches or disable MV rewriting. Compare the same business result/source version and include maintenance overhead, failures, concurrent workload effects and actual billing measurements. Then compare the following:

| Area                  | Metrics                                     |
| --------------------- | ------------------------------------------- |
| Storage               | Table size, obsolete rows, reclaimed blocks |
| Physical organization | Unsorted percentage, sorting benefit        |
| Optimizer quality     | Estimated versus actual cardinality         |
| Query execution       | Scan volume, redistribution, spilling       |
| User experience       | P50/P95/P99 latency                         |
| Workload              | Queue time, ETL throughput, concurrency     |
| Cost                  | Compute consumption and managed storage     |

The performance numbers above are hypothetical examples, not guaranteed results or benchmarks from an actual Redshift cluster.

## 17. Common interview follow-up questions

| Question                                             | Answer                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| Does VACUUM update all optimizer statistics?         | Do not treat it as a substitute for ANALYZE.                              |
| Does ANALYZE reclaim deleted-row storage?            | No. It updates statistical metadata.                                      |
| Does VACUUM change the distribution key?             | No. Distribution design requires separate optimization.                   |
| Can VACUUM fix data skew?                            | It does not correct skew caused by a poorly selected distribution key.    |
| Does every INSERT require VACUUM?                    | No. Automatic sorting and efficient ingestion can handle many workloads.  |
| Does MERGE eliminate the need for VACUUM?            | No. Updates and deletes can still produce obsolete versions.              |
| Does a read-only table require frequent maintenance? | Generally not, if its organization and statistics are already good.       |
| Should I vacuum every table daily?                   | No. Use workload-aware, targeted maintenance.                             |
| Can VACUUM run inside a transaction?                 | No.                                                                       |
| Does ANALYZE scan the entire table?                  | It generally collects statistics using sampling.                          |
| Is 100% sortedness always necessary?                 | No. The expected query benefit should justify the cost.                   |
| Does VACUUM reduce the logical row count?            | No. It removes eligible obsolete physical versions.                       |
| Does VACUUM remove duplicate business records?       | No. Business-level deduplication requires separate SQL or ETL logic.      |
| Is ANALYZE COMPRESSION the same as ANALYZE?          | No. ANALYZE COMPRESSION evaluates column compression encodings.           |
| Does elastic resize replace VACUUM?                  | No. Resizing is not a substitute for sorting and deleted-row reclamation. |

## 18. Senior Data Engineer interview-ready answer

VACUUM and ANALYZE are two complementary maintenance mechanisms in Amazon Redshift.

Because Redshift uses columnar storage and transactional row versioning, UPDATE operations create new record versions while marking previous versions for deletion. DELETE operations also mark records without immediately reclaiming their physical space. Over time, these obsolete versions can increase storage consumption and scanning overhead. Additionally, out-of-order ingestion and updates can degrade the physical sort order of tables.

VACUUM addresses these physical storage problems. Redshift supports FULL, DELETE ONLY, SORT ONLY, REINDEX and RECLUSTER operations, allowing us to choose the appropriate maintenance strategy based on deleted-row accumulation, sort order and workload characteristics.

ANALYZE addresses a different problem. It collects table and column statistics used by the cost-based optimizer to estimate cardinality, predicate selectivity, join costs and intermediate result sizes. Outdated statistics can result in inefficient join strategies, excessive redistribution, disk spilling and poor query performance.

Modern Redshift automatically performs background vacuum deletion, sorting and statistics analysis. Therefore, I would not blindly schedule VACUUM FULL and ANALYZE for every table every day.

In production, I would monitor `SVV_TABLE_INFO`, particularly `unsorted`, `stats_off`, `vacuum_sort_benefit` and estimated deleted-row counts. I would also examine `SYS_VACUUM_HISTORY` and `SYS_ANALYZE_HISTORY` to determine whether automatic maintenance is sufficient.

For CDC-heavy workloads, I would minimize unnecessary updates through deduplication, change detection and batch MERGE operations. If manual maintenance is necessary, I would execute targeted commands during low-utilization periods, limit resource contention and validate the resulting improvements in query performance and storage utilization.

**The ultimate objective is not to keep every table perfectly vacuumed and analyzed at all times. It is to maintain predictable query performance, meet business SLAs and minimize the total operational cost of the data warehouse.**

### Official AWS documentation

- [VACUUM command](https://docs.aws.amazon.com/redshift/latest/dg/r_VACUUM_command.html)
- [Vacuuming tables and automatic maintenance](https://docs.aws.amazon.com/redshift/latest/dg/t_Reclaiming_storage_space202.html)
- [ANALYZE command](https://docs.aws.amazon.com/redshift/latest/dg/r_ANALYZE.html)
- [Analyzing tables](https://docs.aws.amazon.com/redshift/latest/dg/t_Analyzing_tables.html)
- [SVV_TABLE_INFO](https://docs.aws.amazon.com/redshift/latest/dg/r_SVV_TABLE_INFO.html)
- [SYS_VACUUM_HISTORY](https://docs.aws.amazon.com/redshift/latest/dg/SYS_VACUUM_HISTORY.html)
- [SYS_ANALYZE_HISTORY](https://docs.aws.amazon.com/redshift/latest/dg/SYS_ANALYZE_HISTORY.html)
