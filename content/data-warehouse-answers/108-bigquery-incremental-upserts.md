# How would you implement incremental transformations and upserts in BigQuery?

Incremental transformations in BigQuery involve processing only newly inserted, updated, or deleted records since the last successful execution, rather than reprocessing the entire dataset.

In a production data warehouse, incremental processing is essential for:

- Reducing data scanned and compute costs.
- Improving pipeline execution time.
- Supporting frequent data refreshes.
- Processing Change Data Capture (CDC) events.
- Maintaining historical records using SCD Type 2.
- Supporting idempotent, restartable data pipelines.
- Meeting strict data freshness SLAs.

BigQuery provides several capabilities for implementing incremental transformations, including `MERGE`, partition pruning, clustering, multi-statement transactions, temporary tables, and procedural SQL.

## 1. Incremental transformation architecture in BigQuery

Consider an e-commerce platform where transactional data is continuously replicated from PostgreSQL into BigQuery. Treat the examples as independent reference patterns, not a sequential migration or a complete deployable pipeline. The basic non-CDC MERGE and individual cancellation statements are syntax illustrations on approved sample data. The sequence-aware order examples use the complete schema shown later; the product aggregation examples assume one product per stored order record. A multi-item order model instead needs an appropriate line-item grain and key. Monetary examples assume one approved reporting currency, illustratively INR, and validated amount definitions.

For the CDC paths, validate unique non-null business keys, non-null authoritative source_seq, allowed I/U/D operations, complete update after-images and deterministic event identity. Target keys and source sequences must already be valid; a NULL target sequence requires repair, not silent comparison. Delete events must carry or resolve the immutable order_date, including for retained tombstones. Preserve tombstones for the required replay horizon. Conflicting payloads at the same authoritative sequence require investigation rather than arbitrary tie-breaking.

The organization has 5 TB of historical order data, but only 10 GB of data changes every day.

Instead of processing 5 TB every day, we should process the changed records and update the corresponding records in the destination tables.

Orchestration: Cloud Composer (Airflow), Dataform or scheduled BigQuery queries.

[data-warehouse-diagram:bq-incremental-architecture]

### 1.1 Different incremental processing strategies

| Strategy            | Mechanism                               | Best use case                          |
| ------------------- | --------------------------------------- | -------------------------------------- |
| Append only         | Insert new records                      | Immutable events, application logs     |
| Watermark based     | Process records after a checkpoint      | Timestamp-based incremental extraction |
| MERGE               | Insert, update or delete records        | Mutable transactional data             |
| Partition overwrite | Rebuild affected partitions             | Daily facts and aggregations           |
| CDC based           | Process database change events          | Transactional database replication     |
| SCD Type 2          | Expire old versions and insert new ones | Historical dimension tables            |
| Full refresh        | Rebuild the entire table                | Small reference tables                 |

The appropriate strategy depends on data volume, mutation frequency, historical requirements, late-arriving data and SLAs.

### 1.2 Watermark-based incremental extraction

Suppose an orders table contains an `updated_at` column.

The last successful execution processed data up to:

```text
2026-12-13 10:00:00 UTC
```

The next execution captures a fixed upper boundary:

```text
2026-12-13 11:00:00 UTC
```

The incremental extraction becomes:

```sql
SELECT *
FROM raw.orders
WHERE updated_at > @last_watermark
  AND updated_at <= @current_watermark;
```

After successfully processing the data, the pipeline advances its checkpoint.

However, timestamps alone may not be sufficient because of late-arriving events, clock differences, multiple records sharing timestamps and transactions becoming visible after the extraction.

In production, I would prefer source log positions, committed ingestion batches or reliable sequence numbers where available, combined with an overlap window and idempotent processing when necessary.

[data-warehouse-diagram:bq-incremental-boundary]

## 2. How does MERGE work in BigQuery?

`MERGE` is a DML operation that combines inserts, updates and deletes into a single atomic statement.

It compares source records with target records using a matching condition and executes the appropriate operation.

### 2.1 MERGE syntax

```sql
MERGE target_table AS T
USING source_table AS S
ON T.id = S.id

WHEN MATCHED THEN
  UPDATE SET
    T.column1 = S.column1

WHEN NOT MATCHED BY TARGET THEN
  INSERT (id, column1)
  VALUES (S.id, S.column1)

WHEN NOT MATCHED BY SOURCE THEN
  DELETE;
```

The generic syntax block above demonstrates full-snapshot synchronization, including deletion of missing target rows. It must not be submitted with an ordinary incremental source. There are three major matching conditions.

| Condition                    | Meaning                      | Typical operation |
| ---------------------------- | ---------------------------- | ----------------- |
| `WHEN MATCHED`               | Record exists in both tables | UPDATE or DELETE  |
| `WHEN NOT MATCHED BY TARGET` | Record exists only in source | INSERT            |
| `WHEN NOT MATCHED BY SOURCE` | Record exists only in target | UPDATE or DELETE  |

`WHEN NOT MATCHED BY SOURCE` must be used carefully. It is generally appropriate for full snapshots or explicitly scoped reconciliation operations, not ordinary incremental batches.

### 2.2 Example: Incremental order updates

**Target table before MERGE:**

| order_id | amount | status    |
| -------- | ------ | --------- |
| 101      | 1,000  | PENDING   |
| 102      | 2,000  | SHIPPED   |
| 103      | 3,000  | DELIVERED |

**Incoming incremental records:**

| order_id | amount | status  |
| -------- | ------ | ------- |
| 101      | 1,000  | SHIPPED |
| 102      | 2,500  | SHIPPED |
| 104      | 4,000  | PENDING |

[data-warehouse-diagram:bq-incremental-upsert]

SQL implementation:

```sql
MERGE warehouse.orders AS T
USING staging.orders_incremental AS S
ON T.order_id = S.order_id

WHEN MATCHED THEN
  UPDATE SET
    amount = S.amount,
    status = S.status,
    updated_at = S.updated_at

WHEN NOT MATCHED THEN
  INSERT (
    order_id,
    amount,
    status,
    updated_at
  )
  VALUES (
    S.order_id,
    S.amount,
    S.status,
    S.updated_at
  );
```

Notice that order 103 remains unchanged even though it is absent from the incremental source.

### 2.3 What happens internally during MERGE?

Conceptually, BigQuery performs the following operations:

1. Reads the required source data.
2. Identifies the relevant target data.
3. Executes a distributed matching operation.
4. Evaluates the applicable `WHEN` conditions.
5. Generates the required mutations.
6. Commits the changes atomically.

BigQuery is a distributed columnar analytical database. Unlike PostgreSQL, it is not primarily designed around individual row lookups and frequent single-row mutations.

The amount of work depends on the matching condition, partitioning, clustering, source volume and mutation strategy.

BigQuery also supports fine-grained DML optimizations for eligible workloads, reducing mutation-related rewrite overhead.

[data-warehouse-diagram:bq-incremental-match]

### 2.4 Implementing CDC operations through MERGE

Suppose the source contains:

| order_id | operation | amount | source_seq |
| -------- | --------- | ------ | ---------- |
| 101      | U         | 1,500  | 1001       |
| 104      | I         | 4,000  | 1002       |
| 103      | D         | NULL   | 1003       |

A robust approach is to retain deletion markers, also known as tombstones.

```sql
MERGE warehouse.orders AS T
USING staging.orders_deduplicated AS S
ON T.order_id = S.order_id
AND T.order_date = S.order_date

WHEN MATCHED AND S.source_seq > T.source_seq THEN
  UPDATE SET
    customer_id = S.customer_id,
    product_id = S.product_id,
    amount = S.amount,
    status = S.status,
    source_seq = S.source_seq,
    updated_at = S.updated_at,
    is_deleted = (S.operation = 'D')

WHEN NOT MATCHED THEN
  INSERT (order_id, customer_id, product_id, order_date, amount,
          status, source_seq, updated_at, is_deleted)
  VALUES (S.order_id, S.customer_id, S.product_id, S.order_date, S.amount,
          S.status, S.source_seq, S.updated_at, S.operation = 'D');
```

Consumers can access the active records using:

```sql
CREATE OR REPLACE VIEW warehouse.active_orders AS
SELECT *
FROM warehouse.orders
WHERE is_deleted = FALSE;
```

Why retain tombstones instead of physically deleting records?

Consider this event sequence:

| Arrival order | Event                     | Sequence |
| ------------- | ------------------------- | -------- |
| 1             | Update order 101          | 100      |
| 2             | Delete order 101          | 120      |
| 3             | Late update for order 101 | 110      |

If sequence 120 physically removes the target record, the late update at sequence 110 could incorrectly recreate it.

By retaining the deleted record with sequence 120, the late update is rejected.

[data-warehouse-diagram:bq-incremental-tombstone]

This example assumes comparable monotonically ordered per-key source sequences, complete update after-images, immutable partition routing and previously validated source/target uniqueness. Partial updates require reconstruction. The revised CDC MERGEs carry customer_id, product_id, order_date, updated_at and deletion status consistently with the main schema. Deduplication must select a final tombstone before filtering any active-record view; filtering deletes before ranking can resurrect older state.

### 2.5 Important MERGE limitations

BigQuery does not automatically enforce primary-key uniqueness.

If multiple source rows match a target row during an update or deletion, the operation can fail with a runtime error:

```text
UPDATE/MERGE must match at most one source row
for each target row.
```

Also, rows inserted during a `MERGE` are not subsequently matched against other source records in that same statement. Consequently, duplicate source keys that are absent from the target can result in duplicate inserts.

Therefore, both source and target uniqueness must be maintained explicitly.

## 3. How would you deduplicate source records before merging?

Deduplication is one of the most important steps in incremental data processing.

Duplicates can occur because of:

- Kafka or Pub/Sub message redelivery.
- CDC connector restarts.
- Pipeline retries.
- Overlapping incremental extraction windows.
- Multiple updates to the same record within a batch.
- Historical data reprocessing.
- Out-of-order event delivery.

### 3.1 Deduplication using ROW_NUMBER()

Consider the following incoming records:

| order_id | status    | source_seq | Ingestion time |
| -------- | --------- | ---------- | -------------- |
| 101      | PENDING   | 100        | 10:01          |
| 101      | SHIPPED   | 105        | 10:05          |
| 101      | DELIVERED | 110        | 10:10          |
| 102      | PENDING   | 115        | 10:15          |
| 102      | PENDING   | 115        | 10:16          |

For a current-state table, we only need the latest version of each order.

```sql
SELECT *
FROM staging.orders_incremental

QUALIFY ROW_NUMBER() OVER (
  PARTITION BY order_id
  ORDER BY
    source_seq DESC,
    ingestion_timestamp DESC,
    event_id DESC
) = 1;
```

**Output:**

| order_id | status    | source_seq |
| -------- | --------- | ---------- |
| 101      | DELIVERED | 110        |
| 102      | PENDING   | 115        |

The `QUALIFY` clause filters the results of window functions without requiring an additional subquery.

[data-warehouse-diagram:bq-incremental-dedup]

### 3.2 Deduplication directly inside MERGE

```sql
MERGE warehouse.orders AS T
USING (
SELECT *
FROM staging.orders_incremental

QUALIFY ROW_NUMBER() OVER (
  PARTITION BY order_id
  ORDER BY
    source_seq DESC,
    ingestion_timestamp DESC,
    event_id DESC
) = 1
) AS S
ON T.order_id = S.order_id
AND T.order_date = S.order_date

WHEN MATCHED AND S.source_seq > T.source_seq THEN
  UPDATE SET
    customer_id = S.customer_id,
    product_id = S.product_id,
    amount = S.amount,
    status = S.status,
    source_seq = S.source_seq,
    updated_at = S.updated_at,
    is_deleted = (S.operation = 'D')

WHEN NOT MATCHED THEN
  INSERT (order_id, customer_id, product_id, order_date, amount,
          status, source_seq, updated_at, is_deleted)
  VALUES (S.order_id, S.customer_id, S.product_id, S.order_date, S.amount,
          S.status, S.source_seq, S.updated_at, S.operation = 'D');
```

There are two levels of protection:

| Protection                    | Responsibility                                                                     |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| `ROW_NUMBER()`                | Removes duplicate or superseded records within the incoming batch                  |
| `S.source_seq > T.source_seq` | Rejects outdated or previously processed records already represented in the target |

Both are necessary for reliable CDC processing.

### 3.3 Why not use SELECT DISTINCT?

```sql
SELECT DISTINCT *
FROM staging.orders_incremental;
```

`DISTINCT` removes identical rows, but it does not identify the latest business record.

For example:

| order_id | status  |
| -------- | ------- |
| 101      | PENDING |
| 101      | SHIPPED |

Both records are distinct, but both represent the same business key.

Using `ROW_NUMBER()` with an authoritative ordering column is more appropriate.

### 3.4 Choosing the correct ordering column

| Ordering column            | Reliability considerations                               |
| -------------------------- | -------------------------------------------------------- |
| Ingestion timestamp        | Can be incorrect for out-of-order events                 |
| Business updated timestamp | Can contain ties or clock inconsistencies                |
| PostgreSQL LSN             | Source log position; may need an event-level tie-breaker |
| MySQL binlog position      | Requires binlog file and position information            |
| Oracle SCN                 | May require additional ordering metadata                 |
| Normalized CDC sequence    | Preferred when it provides deterministic ordering        |

Source positions must be converted into a comparable representation that preserves their actual ordering semantics.

For instance, a PostgreSQL LSN should not be treated as an arbitrary string and sorted lexicographically without validating its representation.

### 3.5 Event deduplication versus business-key deduplication

These are different operations.

**Event deduplication:**

```sql
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY event_id
  ORDER BY ingestion_timestamp DESC
) = 1
```

Removes repeated deliveries of the same event.

**Business-key deduplication:**

```sql
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY order_id
  ORDER BY source_seq DESC
) = 1
```

Retains the latest state of a business entity.

For SCD Type 2, audit tables and transaction histories, business-key deduplication can be dangerous because it removes legitimate intermediate changes.

[data-warehouse-diagram:bq-incremental-history-grain]

For current state, PENDING → SHIPPED → DELIVERED can reduce to DELIVERED. A historical table must preserve every legitimate change; event redelivery deduplication and business-key latest-state selection are different contracts.

### 3.6 Validate target uniqueness

BigQuery supports declaring primary and foreign keys, but they are not enforced.

Therefore, I would implement a data quality check:

```sql
SELECT
  order_id,
  COUNT(*) AS record_count
FROM warehouse.orders
GROUP BY order_id
HAVING COUNT(*) > 1;
```

The expected result is zero records.

Declaring a primary key does not eliminate the need for deduplication and data quality checks.

## 4. How would you avoid scanning the entire target table?

This is one of the most important BigQuery performance optimization questions.

A common mistake is assuming that because the source contains only incremental data, the target scan will also be incremental.

That is not necessarily true.

Consider:

```sql
MERGE warehouse.orders AS T
USING staging.orders_incremental AS S
ON T.order_id = S.order_id
```

Even if the staging table contains only 10 GB, BigQuery may need to examine a significant portion of a 5 TB target table to identify matching records.

### 4.1 Partition the target table

Suppose orders are partitioned by their original order date.

```sql
CREATE TABLE warehouse.orders (
  order_id INT64,
  customer_id INT64,
  product_id INT64,
  order_date DATE,
  amount NUMERIC,
  status STRING,
  source_seq INT64,
  updated_at TIMESTAMP,
  is_deleted BOOL
)
PARTITION BY order_date
CLUSTER BY order_id, customer_id;
```

Partitioning divides the table into date-based segments.

Clustering organizes storage blocks using the clustering columns, which can further reduce unnecessary scanning for suitable queries.

### 4.2 Apply static partition filters during MERGE

Suppose the incoming records affect only these partitions:

```text
2026-12-10
2026-12-11
2026-12-12
```

The optimized query becomes:

```sql
MERGE warehouse.orders AS T
USING (
SELECT *
FROM staging.orders_incremental
WHERE order_date BETWEEN DATE '2026-12-10' AND DATE '2026-12-12'

QUALIFY ROW_NUMBER() OVER (
  PARTITION BY order_id
  ORDER BY
    source_seq DESC,
    ingestion_timestamp DESC,
    event_id DESC
) = 1
) AS S
ON T.order_id = S.order_id
AND T.order_date = S.order_date
AND T.order_date BETWEEN DATE '2026-12-10' AND DATE '2026-12-12'

WHEN MATCHED AND S.source_seq > T.source_seq THEN
  UPDATE SET
    customer_id = S.customer_id,
    product_id = S.product_id,
    amount = S.amount,
    status = S.status,
    source_seq = S.source_seq,
    updated_at = S.updated_at,
    is_deleted = (S.operation = 'D')

WHEN NOT MATCHED THEN
  INSERT (order_id, customer_id, product_id, order_date, amount,
          status, source_seq, updated_at, is_deleted)
  VALUES (S.order_id, S.customer_id, S.product_id, S.order_date, S.amount,
          S.status, S.source_seq, S.updated_at, S.operation = 'D');
```

BigQuery can prune partitions using suitable filters on the partitioning column. Google also recommends converting dynamic partition predicates into static predicates when optimizing incremental ingestion.

[data-warehouse-diagram:bq-incremental-pruning]

The supplied equal-partition decimal model has five TB over 365 daily partitions. Three dates correspond to about 41.10 GB of target data before other effects. A ten-GB incremental input alone does not ensure a small target scan.

### 4.3 Dynamically identify the affected partitions

Hardcoding partition dates is not practical for production pipelines.

Instead, calculate the affected partition range from the incremental staging data.

```sql
DECLARE min_order_date DATE;
DECLARE max_order_date DATE;
ASSERT NOT EXISTS (
  SELECT 1 FROM staging.orders_deduplicated WHERE order_date IS NULL
) AS 'Resolve immutable order partition routing before MERGE';
SET (min_order_date, max_order_date) = (
  SELECT AS STRUCT MIN(order_date), MAX(order_date)
  FROM staging.orders_deduplicated
);
IF min_order_date IS NOT NULL THEN
MERGE warehouse.orders AS T
USING staging.orders_deduplicated AS S
ON T.order_id = S.order_id
AND T.order_date = S.order_date
AND T.order_date BETWEEN min_order_date AND max_order_date

WHEN MATCHED AND S.source_seq > T.source_seq THEN
  UPDATE SET
    customer_id = S.customer_id,
    product_id = S.product_id,
    amount = S.amount,
    status = S.status,
    source_seq = S.source_seq,
    updated_at = S.updated_at,
    is_deleted = (S.operation = 'D')

WHEN NOT MATCHED THEN
  INSERT (order_id, customer_id, product_id, order_date, amount,
          status, source_seq, updated_at, is_deleted)
  VALUES (S.order_id, S.customer_id, S.product_id, S.order_date, S.amount,
          S.status, S.source_seq, S.updated_at, S.operation = 'D');
END IF;
```

Because the boundary variables are calculated before the `MERGE`, they can be used as static values for partition filtering.

[data-warehouse-diagram:bq-incremental-range]

### 4.4 What if the affected partitions are scattered?

Suppose the batch contains changes for only three dates:

```text
2024-01-01
2025-06-15
2026-12-12
```

Using `MIN()` and `MAX()` would scan partitions spanning almost three years.

Instead, identify the exact partition dates:

```sql
DECLARE affected_dates ARRAY<DATE>;

SET affected_dates = (
  SELECT ARRAY_AGG(DISTINCT order_date IGNORE NULLS)
  FROM staging.orders_deduplicated
);
```

Then use a suitable partition predicate:

```sql
ON T.order_id = S.order_id
AND T.order_date = S.order_date
AND T.order_date IN UNNEST(affected_dates)
```

Verify that partition pruning occurs using actual job statistics. If necessary, group affected dates into smaller ranges or execute separate partition-scoped operations.

Do not blindly create thousands of individual `MERGE` statements, since excessive DML concurrency introduces queuing and operational overhead.

### 4.5 Be careful when adding partition conditions

Consider this record:

| order_id | Existing order_date | Incoming order_date |
| -------- | ------------------- | ------------------- |
| 101      | 2026-01-01          | 2026-12-12          |

If the `MERGE` searches only the December partition, it cannot find the existing January record.

It may insert another record with the same `order_id`.

Therefore, partition-scoped matching is safe only when:

- The partitioning column is immutable for the business key; or
- The pipeline knows both the previous and new partition locations and handles the movement explicitly.

This is why partitioning a mutable current-state table by `updated_at` can complicate upserts.

[data-warehouse-diagram:bq-incremental-partition-move]

If the partition key is mutable, I would consider immutable partition columns, deterministic key-range partitioning, maintaining a key-to-partition mapping or explicitly processing the old partition.

### 4.6 Use clustering

Clustering can help narrow the storage blocks read within partitions.

```text
PARTITION BY order_date
CLUSTER BY order_id, customer_id
```

For frequent lookups and merges using `order_id`, clustering by that column may improve performance.

| Partitioning                              | Clustering                                       |
| ----------------------------------------- | ------------------------------------------------ |
| Eliminates irrelevant partitions          | Can eliminate irrelevant storage blocks          |
| Suitable for date or range filtering      | Suitable for selective business-key filtering    |
| Generally more predictable scan reduction | Depends on data distribution and query execution |
| Explicit partition boundaries             | BigQuery-managed storage organization            |

Clustering is not equivalent to a traditional B-tree index. A clustered `MERGE` does not guarantee point-lookup performance.

### 4.7 Partition overwrite instead of MERGE

When a significant percentage of a partition changes, rebuilding the affected partition can be more efficient than performing millions of individual logical updates.

Suppose a daily sales aggregation needs to be rebuilt for December 12.

```sql
ASSERT NOT EXISTS (
  SELECT 1 FROM warehouse.orders
  WHERE order_date = DATE '2026-12-12'
    AND is_deleted = FALSE AND amount IS NULL
) AS 'Unknown active order amount: do not publish a partial aggregate';

MERGE warehouse.daily_sales AS T
USING (
  SELECT
    order_date,
    product_id,
    SUM(amount) AS total_sales
  FROM warehouse.orders
  WHERE order_date = DATE '2026-12-12'
    AND is_deleted = FALSE
  GROUP BY order_date, product_id
) AS S

ON FALSE

WHEN NOT MATCHED BY SOURCE
  AND T.order_date = DATE '2026-12-12'
THEN DELETE

WHEN NOT MATCHED BY TARGET THEN
  INSERT (
    order_date,
    product_id,
    total_sales
  )
  VALUES (
    S.order_date,
    S.product_id,
    S.total_sales
  );
```

The constant-false predicate eliminates the need for normal source-target matching and supports an atomic replacement pattern.

This can be particularly effective for:

- Daily aggregated fact tables.
- Historical backfills.
- Recalculating business metrics.
- Correcting late-arriving facts.
- Rebuilding complete partitions.

The source must contain the **complete desired contents of the replacement partition**, not merely changed records. The revised replacement rejects null active amounts before writing. A validated complete empty source partition can intentionally delete an existing target partition; an incomplete/failed source must never be treated as that empty case. Source-cut completeness and publication fencing are controller contracts outside this SQL.

[data-warehouse-diagram:bq-incremental-replace]

### 4.8 Comparing potential costs

Consider an illustrative scenario with:

- Target table: 5 TB.
- Incremental source: 10 GB.
- Affected partitions: approximately 41 GB.
- Execution frequency: 24 times per day.

[data-warehouse-diagram:bq-incremental-scan-math]

The source's simplified decimal input-volume model compares 5,010 GB with fifty-one GB per execution, about 98.982% less. At twenty-four runs/day for thirty days, the difference is 3.57048 decimal PB. These are not general DML billable-byte formulas. BigQuery update/delete MERGEs use the documented q + t (or partitioned q′ + t′) calculation, which includes the applicable target mutation footprint. [DML billing definitions](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/dml-syntax#on-demand_query_size_calculation).

Under on-demand pricing, reducing bytes processed generally reduces query costs. Under capacity-based pricing, the primary benefits may be reduced slot consumption, execution time and resource contention.

## 5. How would you implement SCD Type 2 in BigQuery?

Slowly Changing Dimension Type 2 preserves historical changes to dimensional attributes.

Instead of overwriting an existing record when an attribute changes, we expire the existing version and insert a new version.

### 5.1 Example

Consider a customer who initially lives in Delhi.

| customer_id | city  | effective_from | effective_to | is_current |
| ----------- | ----- | -------------- | ------------ | ---------- |
| 101         | Delhi | 2025-01-01     | NULL         | TRUE       |

On June 1, 2026, the customer moves to Mumbai.

The resulting dimension becomes:

| customer_id | city   | effective_from | effective_to | is_current |
| ----------- | ------ | -------------- | ------------ | ---------- |
| 101         | Delhi  | 2025-01-01     | 2026-06-01   | FALSE      |
| 101         | Mumbai | 2026-06-01     | NULL         | TRUE       |

If the customer later moves to Bengaluru, a third version is created.

### Customer 101 — historical dimension versions

Every version has a distinct validity interval and surrogate key.

[data-warehouse-diagram:bq-incremental-scd-timeline]

### 5.2 Dimension table design

```sql
CREATE TABLE warehouse.dim_customer (
  customer_sk STRING,
  customer_id INT64,
  customer_name STRING,
  city STRING,
  customer_segment STRING,

  effective_from TIMESTAMP,
  effective_to TIMESTAMP,
  is_current BOOL,

  attribute_hash STRING,
  source_seq INT64,
  created_at TIMESTAMP
)
PARTITION BY DATE(effective_from)
CLUSTER BY customer_id;
```

Important columns:

| Column           | Purpose                                               |
| ---------------- | ----------------------------------------------------- |
| `customer_sk`    | Unique identifier for a particular historical version |
| `customer_id`    | Natural business key                                  |
| `effective_from` | Beginning of version validity                         |
| `effective_to`   | End of version validity                               |
| `is_current`     | Identifies the latest active version                  |
| `attribute_hash` | Detects changes in tracked attributes                 |
| `source_seq`     | Supports ordering and replay protection               |
| `created_at`     | Warehouse audit timestamp                             |

For a large dimension, partitioning by `effective_from` is useful for historical queries but does not automatically make current-version lookups efficient. Current records can belong to very old partitions.

### 5.3 Detect changes using a hash

Comparing every dimensional attribute individually becomes cumbersome when a table contains hundreds of columns.

Instead, calculate a deterministic hash of the attributes tracked by SCD Type 2.

```sql
SELECT
  customer_id,
  customer_name,
  city,
  customer_segment,
  effective_from,
  source_seq,

  TO_HEX(
    SHA256(
      TO_JSON_STRING(
        STRUCT(
          customer_name,
          city,
          customer_segment
        )
      )
    )
  ) AS attribute_hash

FROM staging.customer_incremental;
```

If the incoming hash differs from the current version, at least one tracked attribute has changed, barring a hash collision.

Do not include fields such as ingestion timestamp, batch ID or processing timestamp unless changes to those fields are supposed to generate historical versions.

### 5.4 Why can't we use a simple MERGE for SCD Type 2?

A normal `MERGE` performs one applicable action for a particular matched row.

However, an SCD Type 2 change requires two operations:

1. Expire the current version.
2. Insert the new version.

A single ordinary matched-source row cannot directly perform both actions through two `WHEN MATCHED` clauses.

We can implement SCD Type 2 through:

| Approach                          | Characteristics                            |
| --------------------------------- | ------------------------------------------ |
| Multi-statement transaction       | Clear and easy to maintain                 |
| Single MERGE with expanded source | Atomic but more complex                    |
| Historical reconstruction         | Handles multiple and late-arriving changes |

For most straightforward enterprise implementations, I would start with the multi-statement transaction approach.

### 5.5 Implement SCD Type 2 using transactions

The following example assumes that:

- Each batch contains at most one relevant change per customer.
- Events arrive in increasing effective-time order.
- The source sequence is authoritative.
- Deletion events are handled separately.
- Incoming changes contain complete customer attributes.

```sql
BEGIN TRANSACTION;

ASSERT NOT EXISTS (
  SELECT 1 FROM staging.customer_deduplicated
  WHERE customer_id IS NULL OR source_seq IS NULL
     OR effective_from IS NULL OR attribute_hash IS NULL
) AS 'Missing SCD input identity, sequence, effective time or hash';
ASSERT NOT EXISTS (
  SELECT customer_id FROM staging.customer_deduplicated
  GROUP BY customer_id HAVING COUNT(*) > 1
) AS 'Multiple customer changes: use historical reconstruction';
ASSERT NOT EXISTS (
  SELECT customer_id FROM warehouse.dim_customer
  WHERE is_current = TRUE GROUP BY customer_id HAVING COUNT(*) > 1
) AS 'Duplicate current dimension versions';
ASSERT NOT EXISTS (
  SELECT 1 FROM warehouse.dim_customer WHERE is_current = TRUE
    AND (customer_id IS NULL OR source_seq IS NULL
         OR effective_from IS NULL OR attribute_hash IS NULL)
) AS 'Repair invalid current dimension state';
ASSERT NOT EXISTS (
  SELECT 1 FROM staging.customer_deduplicated S
  WHERE EXISTS (SELECT 1 FROM warehouse.dim_customer D WHERE D.customer_id = S.customer_id)
    AND NOT EXISTS (SELECT 1 FROM warehouse.dim_customer D
                    WHERE D.customer_id = S.customer_id AND D.is_current = TRUE)
) AS 'History without a current row: use explicit reactivation or reconstruction';
ASSERT NOT EXISTS (
  SELECT 1 FROM staging.customer_deduplicated S
  JOIN warehouse.dim_customer T ON S.customer_id = T.customer_id AND T.is_current = TRUE
  WHERE S.source_seq = T.source_seq AND S.attribute_hash IS DISTINCT FROM T.attribute_hash
) AS 'Conflicting payload at the same authoritative source sequence';
ASSERT NOT EXISTS (
  SELECT 1 FROM staging.customer_deduplicated S
  JOIN warehouse.dim_customer T ON S.customer_id = T.customer_id AND T.is_current = TRUE
  WHERE S.source_seq > T.source_seq AND (
    S.effective_from < T.effective_from OR (
      S.attribute_hash IS DISTINCT FROM T.attribute_hash
      AND S.effective_from <= T.effective_from
    )
  )
) AS 'Late or equal-time SCD change: route to historical reconstruction';


-- Step 1: Identify new or changed customers.

CREATE TEMP TABLE changed_customers AS

SELECT S.*
FROM staging.customer_deduplicated AS S

LEFT JOIN warehouse.dim_customer AS T
  ON S.customer_id = T.customer_id
  AND T.is_current = TRUE

WHERE T.customer_id IS NULL
   OR (
     S.source_seq > T.source_seq
     AND S.attribute_hash
         IS DISTINCT FROM T.attribute_hash
     AND S.effective_from > T.effective_from
   );


-- Step 2: Expire existing versions.

UPDATE warehouse.dim_customer AS T

SET
  effective_to = S.effective_from,
  is_current = FALSE

FROM changed_customers AS S

WHERE T.customer_id = S.customer_id
  AND T.is_current = TRUE;


-- Step 3: Insert new versions.

INSERT INTO warehouse.dim_customer (
  customer_sk,
  customer_id,
  customer_name,
  city,
  customer_segment,
  effective_from,
  effective_to,
  is_current,
  attribute_hash,
  source_seq,
  created_at
)

SELECT
  TO_HEX(
    SHA256(
      TO_JSON_STRING(
        STRUCT(customer_id, source_seq)
      )
    )
  ) AS customer_sk,

  customer_id,
  customer_name,
  city,
  customer_segment,
  effective_from,
  NULL,
  TRUE,
  attribute_hash,
  source_seq,
  CURRENT_TIMESTAMP()

FROM changed_customers;


-- Step 4: Advance the sequence for unchanged versions.

UPDATE warehouse.dim_customer AS T
SET source_seq = S.source_seq

FROM staging.customer_deduplicated AS S

WHERE T.customer_id = S.customer_id
  AND T.is_current = TRUE
  AND S.source_seq > T.source_seq
  AND S.attribute_hash = T.attribute_hash
  AND S.effective_from >= T.effective_from;


COMMIT TRANSACTION;
```

The revised transaction validates source identity/sequence/hash/effective-time fields and per-customer uniqueness, validates one current target version, and rejects new sequence values with unsupported backwards or same-time changed validity. Route those events to historical reconstruction rather than silently skipping them and advancing a checkpoint. Source and target hash construction must use the same tracked-field contract. The final update is important: even when attributes do not change, remember that a newer source event has been processed. Here source_seq means last accepted state-event sequence; use separate immutable version-origin metadata when that distinction is needed.

Alternatively, maintain the last processed sequence in a separate current-state tracking table, which keeps historical version metadata immutable.

### 5.6 Why is the transaction necessary?

Consider the following failure scenario:

[data-warehouse-diagram:bq-incremental-scd-atomic]

Without atomicity, the dimension could temporarily or permanently contain no active version for a customer.

With a transaction, both operations succeed together or neither takes effect.

### 5.7 Implementing SCD Type 2 using a single MERGE

Another approach is to generate two logical source rows for every changed customer:

| customer_id | merge_key | action |
| ----------- | --------- | ------ |
| 101         | 101       | EXPIRE |
| 101         | NULL      | INSERT |

The first source row matches the current version and expires it.

The second source row is deliberately prevented from matching, causing an insertion.

```sql
MERGE warehouse.dim_customer AS T

USING (
  SELECT
    customer_id AS merge_key,
    'EXPIRE' AS action,
    C.*
  FROM staging.changed_customers AS C

  UNION ALL

  SELECT
    CAST(NULL AS INT64) AS merge_key,
    'INSERT' AS action,
    C.*
  FROM staging.changed_customers AS C

) AS S

ON T.customer_id = S.merge_key
AND T.is_current = TRUE

WHEN MATCHED
  AND S.action = 'EXPIRE'
THEN
  UPDATE SET
    effective_to = S.effective_from,
    is_current = FALSE

WHEN NOT MATCHED
  AND S.action = 'INSERT'
THEN
  INSERT (
    customer_sk,
    customer_id,
    customer_name,
    city,
    customer_segment,
    effective_from,
    effective_to,
    is_current,
    attribute_hash,
    source_seq,
    created_at
  )
  VALUES (
    TO_HEX(SHA256(TO_JSON_STRING(
      STRUCT(S.customer_id, S.source_seq)
    ))),
    S.customer_id,
    S.customer_name,
    S.city,
    S.customer_segment,
    S.effective_from,
    NULL,
    TRUE,
    S.attribute_hash,
    S.source_seq,
    CURRENT_TIMESTAMP()
  );
```

The staging table must contain only validated new or changed customers. This expanded-source example additionally requires a coordinated writer and a preparation snapshot consistent with the mutation; it is not safe to reuse arbitrary stale staging. Recalculate against the current target on retry, since replaying a previously materialized changed-customer table can insert duplicate versions.

This example also requires separate handling of unchanged-event checkpoints and deletions.

[data-warehouse-diagram:bq-incremental-scd-expand]

### 5.8 Handling multiple changes in the same batch

Suppose a customer changes location three times:

| customer_id | city   | effective_from |
| ----------- | ------ | -------------- |
| 101         | Delhi  | January 1      |
| 101         | Mumbai | March 1        |
| 101         | Pune   | July 1         |

For SCD Type 2, retaining only the latest record would lose the Mumbai historical version.

Instead, preserve all unique business changes and derive their validity intervals using window functions.

```sql
WITH ordered_versions AS (
  SELECT
    customer_id,
    city,
    effective_from,
    source_seq,

    LEAD(effective_from) OVER (
      PARTITION BY customer_id
      ORDER BY effective_from, source_seq
    ) AS effective_to

  FROM staging.customer_history
)

SELECT
  *,
  effective_to IS NULL AS is_current
FROM ordered_versions;
```

**Result:**

| customer_id | city   | effective_from | effective_to |
| ----------- | ------ | -------------- | ------------ |
| 101         | Delhi  | January 1      | March 1      |
| 101         | Mumbai | March 1        | July 1       |
| 101         | Pune   | July 1         | NULL         |

For production historical reconstruction, I would combine relevant existing versions with incoming events, remove duplicate events and consecutive unchanged attribute states, and then recalculate validity intervals.

If multiple changes share the same effective timestamp, establish a deterministic sequence and decide whether to preserve zero-duration versions or collapse them.

[data-warehouse-diagram:bq-incremental-scd-many]

### 5.9 Handling late-arriving SCD Type 2 records

Suppose the dimension currently contains:

| city      | effective_from | effective_to |
| --------- | -------------- | ------------ |
| Delhi     | January 1      | July 1       |
| Bengaluru | July 1         | NULL         |

In December, an event arrives stating that the customer moved to Mumbai on April 1.

We must not expire the current Bengaluru record.

Instead, correct the historical timeline.

[data-warehouse-diagram:bq-incremental-scd-late]

**Before late-arriving event**

Late event: Mumbai, April 1

**After historical correction**

Production implementation:

1. Identify affected customer IDs.
2. Retrieve existing historical versions for those customers.
3. Combine historical records with incoming changes.
4. Deduplicate events.
5. Sort by business effective time and authoritative sequence.
6. Remove consecutive identical attribute states.
7. Recalculate `effective_from`, `effective_to` and `is_current`.
8. Replace the affected history atomically.
9. Reconcile fact tables if historical surrogate-key assignments change.

If the business must know both when a change was effective and when the warehouse learned about that change, consider a **bitemporal data model**.

### 5.10 Querying facts against SCD Type 2

Suppose we want to determine the customer's city at the time an order occurred.

```sql
SELECT
  F.order_id,
  F.order_timestamp,
  D.customer_id,
  D.city,
  F.amount

FROM warehouse.fact_orders AS F

JOIN warehouse.dim_customer AS D
  ON F.customer_id = D.customer_id

  AND F.order_timestamp >= D.effective_from

  AND (
    F.order_timestamp < D.effective_to
    OR D.effective_to IS NULL
  );
```

I recommend half-open validity intervals:

```text
[effective_from, effective_to)
```

This prevents adjacent historical versions from both matching the same timestamp.

[data-warehouse-diagram:bq-incremental-temporal]

For frequently queried large fact tables, resolving and storing the dimension surrogate key during fact processing can avoid repeated temporal joins.

### 5.11 SCD Type 2 data quality checks

**Check for multiple current versions:**

```sql
SELECT
  customer_id,
  COUNT(*) AS current_versions

FROM warehouse.dim_customer

WHERE is_current = TRUE

GROUP BY customer_id

HAVING COUNT(*) > 1;
```

**Check invalid validity intervals:**

```sql
SELECT *
FROM warehouse.dim_customer
WHERE customer_id IS NULL OR effective_from IS NULL
   OR source_seq IS NULL OR attribute_hash IS NULL OR is_current IS NULL
   OR is_current != (effective_to IS NULL)
   OR (effective_to IS NOT NULL AND effective_to <= effective_from);
```

**Check overlapping historical versions:**

```sql
WITH versions AS (
  SELECT
    *,
    LEAD(effective_from) OVER (
      PARTITION BY customer_id
      ORDER BY effective_from, source_seq
    ) AS next_effective_from

  FROM warehouse.dim_customer
)

SELECT *
FROM versions

WHERE next_effective_from IS NOT NULL
  AND (
    effective_to IS NULL
    OR effective_to > next_effective_from
  );
```

All these checks should return zero rows under the stated dimension model.

## 6. How do transactions work in BigQuery?

BigQuery supports ACID transactions, including multi-statement transactions across tables.

| Property    | Meaning                                                             |
| ----------- | ------------------------------------------------------------------- |
| Atomicity   | All operations succeed together or roll back together               |
| Consistency | Changes preserve the integrity rules implemented by the application |
| Isolation   | Transactions operate using snapshot isolation                       |
| Durability  | Successfully committed changes are persisted                        |

### 6.1 Single-statement transactions

A standalone DML statement executes atomically.

```sql
UPDATE warehouse.orders

SET status = 'CANCELLED'

WHERE order_id = 101;
```

A standalone `MERGE` is also atomic.

There is no need to wrap every individual `MERGE` in an explicit transaction.

[data-warehouse-diagram:bq-incremental-transactions]

### 6.2 Multi-statement transactions

Explicit transactions are useful when multiple operations must succeed together.

```sql
BEGIN TRANSACTION;

UPDATE warehouse.orders
SET status = 'CANCELLED'
WHERE order_id = 101;


INSERT INTO warehouse.order_audit (
  order_id,
  action,
  action_timestamp
)
VALUES (
  101,
  'CANCELLED',
  CURRENT_TIMESTAMP()
);

COMMIT TRANSACTION;
```

If the audit insertion fails before the transaction commits, the order update can be rolled back.

### 6.3 Transaction isolation

BigQuery provides snapshot isolation.

A transaction sees a consistent snapshot of the relevant BigQuery data and can also read the changes it has made within the transaction.

Other queries do not see uncommitted mutations.

Snapshot isolation should not be confused with unrestricted serializable isolation or traditional OLTP row-level locking.

### 6.4 Supported operations within transactions

| Operation              | Supported |
| ---------------------- | --------- |
| SELECT                 | Yes       |
| INSERT                 | Yes       |
| UPDATE                 | Yes       |
| DELETE                 | Yes       |
| MERGE                  | Yes       |
| TRUNCATE TABLE         | Yes       |
| CREATE TEMP TABLE      | Yes       |
| DROP TEMP TABLE        | Yes       |
| CREATE permanent table | No        |
| DROP permanent table   | No        |
| Nested transactions    | No        |

Multi-statement transactions can modify tables across datasets and projects, subject to permissions and location compatibility. Transactions normally run within a single script, although session mode allows them to span multiple queries.

### 6.5 Transaction error handling

BigQuery supports procedural SQL exception handling.

```sql
BEGIN

  BEGIN TRANSACTION;

  UPDATE warehouse.orders
  SET status = 'CANCELLED'
  WHERE order_id = 101;

  INSERT INTO warehouse.order_audit (
    order_id,
    action
  )
  VALUES (
    101,
    'CANCELLED'
  );

  COMMIT TRANSACTION;

EXCEPTION WHEN ERROR THEN

  ROLLBACK TRANSACTION;

  RAISE;

END;
```

The `RAISE` statement is important in an orchestrated pipeline because it propagates the failure to the scheduler.

Otherwise, the exception might be handled internally while Airflow incorrectly marks the task successful.

### 6.6 Transaction concurrency

BigQuery is optimized for large analytical workloads rather than thousands of concurrent row-level transactions.

According to BigQuery's documented DML concurrency limits:

| Operation                      | Per-table concurrency        |
| ------------------------------ | ---------------------------- |
| Standalone mutating DML        | Up to 2 running concurrently |
| Queued standalone mutating DML | Up to 20                     |
| Explicit mutating transactions | 1 per table                  |

Standalone mutating DML statements can conflict when modifying the same partition. Explicit transactions that mutate a table acquire a table-level write lock, meaning that other conflicting mutations can fail even when targeting different partitions.

Therefore, I would avoid running a large number of independent upsert transactions against the same target.

[data-warehouse-diagram:bq-incremental-concurrency]

### 6.7 Production transaction best practices

Keep transactions short, perform expensive preparation before entering the transaction where correctness permits, and include only the operations requiring atomicity.

For conflicting transactions, implement exponential backoff with jitter. Reads and append-only operations can still run alongside update/delete transactions, so table locking does not enforce business-key uniqueness against independent append writers. All writers must respect the publication and uniqueness contract. [Transaction concurrency](https://docs.cloud.google.com/bigquery/docs/transactions#transaction_concurrency).

Also, avoid using BigQuery as an OLTP database. If an application requires hundreds of small updates per second with low-latency transactional access, PostgreSQL, Cloud SQL or Spanner may be more suitable.

## 7. How would you make incremental transformations restartable?

A restartable pipeline can recover from failures without losing data, duplicating records or corrupting historical state.

The core principles are:

**Checkpointing + immutable input batches + idempotency + atomic commits + reconciliation.**

### 7.1 Maintain a pipeline control table

```sql
CREATE TABLE metadata.pipeline_checkpoint (
  pipeline_name STRING,
  last_successful_seq INT64,
  last_successful_batch_id STRING,
  last_successful_timestamp TIMESTAMP,
  updated_at TIMESTAMP
);
```

Example:

| pipeline_name        | last_successful_seq | Last successful batch |
| -------------------- | ------------------- | --------------------- |
| orders_incremental   | 100000              | orders_batch_001      |
| customers_scd2       | 250000              | customer_batch_015    |
| payments_incremental | 500000              | payment_batch_081     |

The checkpoint identifies the last fully committed input boundary.

[data-warehouse-diagram:bq-incremental-batch-control]

For source systems with multiple independent partitions or shards, maintain separate checkpoints per partition or shard rather than assuming one globally ordered sequence.

### 7.2 Maintain a batch execution audit table

```sql
CREATE TABLE metadata.pipeline_batch_audit (
  pipeline_name STRING,
  batch_id STRING,
  lower_sequence INT64,
  upper_sequence INT64,
  status STRING,

  source_count INT64,
  inserted_count INT64,
  updated_count INT64,
  deleted_count INT64,

  started_at TIMESTAMP,
  completed_at TIMESTAMP,
  error_message STRING,
  bigquery_job_id STRING
)
PARTITION BY DATE(started_at)
CLUSTER BY pipeline_name, batch_id;
```

Example:

| batch_id  | Sequence range | Status      |
| --------- | -------------- | ----------- |
| batch_001 | 1–100000       | SUCCESS     |
| batch_002 | 100001–150000  | SUCCESS     |
| batch_003 | 150001–200000  | FAILED      |
| batch_004 | 200001–250000  | Not started |

If batch 003 fails, the pipeline should recover from the previous committed checkpoint instead of immediately jumping to batch 004.

### 7.3 Capture a fixed upper boundary

Suppose:

```text
Last committed sequence = 100000
Available upper boundary = 150000
```

The pipeline processes:

```sql
SELECT *
FROM raw.orders_cdc

WHERE source_seq > 100000
  AND source_seq <= 150000;
```

The batch boundaries must remain fixed during retries.

If the pipeline fails and additional records arrive, the retry should still process the same logical batch.

Do not assume that `MAX(source_seq)` alone is a safe upper boundary. Earlier events might not yet have arrived. Use a committed ingestion manifest, complete source-log boundary or another mechanism that establishes batch completeness.

[data-warehouse-diagram:bq-incremental-immutable]

### 7.4 Make MERGE idempotent

Idempotency means processing the same input multiple times produces the same final logical state.

Consider this source event:

```text
order_id = 101
amount = 1500
source_seq = 120
```

First execution:

```text
Target sequence 100 → 120
Target amount 1000 → 1500
```

Second execution:

```text
Incoming sequence 120 = Target sequence 120
No update required
```

Implementation:

```sql
WHEN MATCHED
  AND S.source_seq > T.source_seq
THEN UPDATE SET
  amount = S.amount,
  source_seq = S.source_seq
```

This is safer than performing non-idempotent transformations such as:

```sql
UPDATE SET amount = T.amount + S.amount
```

Reprocessing an additive update would double-count the amount unless a separate event-processing ledger prevents it.

[data-warehouse-diagram:bq-incremental-replay]

### 7.5 Atomically update the target and checkpoint

Consider this failure:

1. `MERGE` succeeds.
2. Pipeline crashes.
3. Checkpoint is not advanced.
4. The same batch is processed again.

An idempotent merge protects the target, but an even stronger design is to commit the target changes and checkpoint together.

```sql
BEGIN TRANSACTION;
ASSERT (SELECT COUNT(*) FROM metadata.pipeline_checkpoint
        WHERE pipeline_name = 'orders_incremental') = 1
  AS 'Checkpoint identity must be unique and preseeded';
ASSERT (SELECT COUNT(*) FROM metadata.pipeline_batch_audit
        WHERE pipeline_name = 'orders_incremental' AND batch_id = 'batch_003') = 1
  AS 'Batch audit identity must be unique and preseeded';
ASSERT EXISTS (
  SELECT 1 FROM metadata.pipeline_batch_audit
  WHERE pipeline_name = 'orders_incremental' AND batch_id = 'batch_003'
    AND lower_sequence = 150000 AND upper_sequence = 200000
    AND status IN ('RUNNING', 'FAILED')
) AS 'Batch identity, range or recovery state mismatch';
ASSERT NOT EXISTS (
  SELECT 1 FROM staging.orders_batch_003
  WHERE order_id IS NULL OR order_date IS NULL OR source_seq IS NULL
     OR source_seq <= 150000 OR source_seq > 200000
     OR operation IS NULL OR operation NOT IN ('I', 'U', 'D')
) AS 'Invalid source identity, partition, operation or batch range';
ASSERT NOT EXISTS (
  SELECT order_id FROM staging.orders_batch_003
  GROUP BY order_id HAVING COUNT(*) > 1
) AS 'Deduplicate the immutable batch before applying it';

MERGE warehouse.orders AS T
USING staging.orders_batch_003 AS S
ON T.order_id = S.order_id
AND T.order_date = S.order_date

WHEN MATCHED AND S.source_seq > T.source_seq THEN
  UPDATE SET
    customer_id = S.customer_id,
    product_id = S.product_id,
    amount = S.amount,
    status = S.status,
    source_seq = S.source_seq,
    updated_at = S.updated_at,
    is_deleted = (S.operation = 'D')

WHEN NOT MATCHED THEN
  INSERT (order_id, customer_id, product_id, order_date, amount,
          status, source_seq, updated_at, is_deleted)
  VALUES (S.order_id, S.customer_id, S.product_id, S.order_date, S.amount,
          S.status, S.source_seq, S.updated_at, S.operation = 'D');

UPDATE metadata.pipeline_checkpoint
SET last_successful_seq = 200000,
    last_successful_batch_id = 'batch_003',
    last_successful_timestamp = CURRENT_TIMESTAMP(),
    updated_at = CURRENT_TIMESTAMP()
WHERE pipeline_name = 'orders_incremental' AND last_successful_seq = 150000;
ASSERT @@row_count = 1 AS 'Unexpected checkpoint state';

UPDATE metadata.pipeline_batch_audit
SET status = 'SUCCESS', completed_at = CURRENT_TIMESTAMP()
WHERE pipeline_name = 'orders_incremental' AND batch_id = 'batch_003'
  AND lower_sequence = 150000 AND upper_sequence = 200000
  AND status IN ('RUNNING', 'FAILED');
ASSERT @@row_count = 1 AS 'Unexpected batch audit state';
COMMIT TRANSACTION;
```

The revised transaction uses batch_003 and the audit table's interval (150000, 200000]. It assumes a published immutable, complete, deduplicated batch, protected metadata-row uniqueness and coordinated writers. It verifies batch boundaries, source sequences/routing and the expected checkpoint/audit rows. A successful commit advances both target state and metadata; an already committed batch should be recognized by recovery rather than launched again with an invented attempt ID. Row counts/statuses do not by themselves prove the landing manifest is complete.

The checkpoint update uses an expected previous value to prevent accidentally advancing an unexpected checkpoint.

If the transaction fails, the target changes and checkpoint update are rolled back.

[data-warehouse-diagram:bq-incremental-commit]

### 7.6 Restartable pipeline execution flow

[data-warehouse-diagram:bq-incremental-recovery]

### 7.7 Handle failures at different stages

| Failure scenario                             | Recovery strategy                                                |
| -------------------------------------------- | ---------------------------------------------------------------- |
| Extraction fails                             | Retry extraction using the same boundaries                       |
| Staging fails                                | Rebuild staging from immutable raw data                          |
| Deduplication fails                          | Correct the issue and rerun validation                           |
| MERGE fails                                  | Retry the same batch                                             |
| Transaction fails before commit              | Roll back and retry                                              |
| Commit succeeds but scheduler loses response | Inspect job status and committed checkpoint                      |
| Duplicate source event arrives               | Deduplicate using event ID and sequence                          |
| Late-arriving record                         | Process through overlap, reconciliation or historical correction |
| Schema changes                               | Validate compatibility or quarantine unsupported records         |
| Concurrent modification                      | Retry with backoff and appropriate writer coordination           |

### 7.8 Use deterministic BigQuery job IDs

Suppose Airflow submits a BigQuery query, but a network failure occurs before Airflow receives confirmation.

Airflow may not know whether the query:

- Was never submitted.
- Is currently running.
- Completed successfully.
- Failed.

Instead of immediately creating another query job, use a deterministic job ID.

```python
from google.cloud import bigquery

# sql contains the exact approved transaction for this immutable batch.
client = bigquery.Client(project="my-project")
job_id = "orders_incremental_batch_003_attempt_1"
job = client.query(sql, job_id=job_id, location="US")
job.result()
```

If the submission response is lost, retrieve the existing job:

```python
# Recovery continuation after an unknown submission outcome; verify the persisted job identity.
job = client.get_job(job_id, project=client.project, location="US")
job.result()
```

BigQuery job IDs help make job submission retry-safe. Reuse the same ID when the original submission outcome is unknown; use a new attempt ID when the previous job is definitively known to have failed and a new execution is required.

The SQL variable in the repaired Python snippet must contain the exact approved transaction for the fixed batch. Persist job/project/location, batch manifest and transformation identity together. If an existing job ID refers to another payload or transformation, stop and investigate rather than reattach blindly or create an automatic replacement job. Job-level idempotency complements data-level idempotency.

[data-warehouse-diagram:bq-incremental-jobs]

### 7.9 Implement an overlap window for late-arriving data

For timestamp-based incremental processing, consider a lookback window.

```sql
SELECT *
FROM raw.orders

WHERE ingestion_timestamp >
  TIMESTAMP_SUB(
    @last_watermark,
    INTERVAL 2 HOUR
  )

AND ingestion_timestamp <= @current_watermark;
```

Although some records are processed repeatedly, the idempotent merge prevents duplicates.

| Lookback window  | Trade-off                                           |
| ---------------- | --------------------------------------------------- |
| 5 minutes        | Low cost, limited late-data protection              |
| 2 hours          | Moderate cost and protection                        |
| 24 hours         | Greater protection, higher repeated scanning        |
| Unlimited replay | Maximum coverage but impractical for large datasets |

Choose the overlap window based on observed event lateness, business SLAs and source reliability.

For records arriving outside the lookback window, implement a separate reconciliation or backfill mechanism.

## 8. How would you implement incremental aggregations?

Upserting individual transactional records is relatively straightforward. Incremental aggregation becomes more complicated when existing records can be updated or deleted.

Suppose a daily sales table contains:

| order_date  | total_sales |
| ----------- | ----------- |
| December 12 | ₹10,00,000  |

An existing order changes from ₹1,000 to ₹1,500.

The correct new total is ₹10,00,500, not ₹10,01,500.

### 8.1 Approach 1: Delta-based aggregation

If CDC provides before and after values:

```sql
Old amount = 1000
New amount = 1500

Delta = 1500 - 1000 = 500
```

Then apply the delta to the aggregate.

| CDC operation | Aggregate adjustment                   |
| ------------- | -------------------------------------- |
| INSERT        | Add new amount                         |
| UPDATE        | Subtract old amount and add new amount |
| DELETE        | Subtract old amount                    |

This approach is efficient but requires reliable event deduplication and before-images.

If an update changes grouping attributes, such as product category or order date, subtract the old contribution from the previous group and add the new contribution to the new group.

[data-warehouse-diagram:bq-incremental-delta]

### 8.2 Approach 2: Recalculate affected partitions

For many analytical workloads, this is easier to maintain.

```sql
SELECT
  order_date,
  product_id,
  IF(COUNTIF(amount IS NULL) > 0, NULL, SUM(amount)) AS total_sales,
  COUNTIF(amount IS NULL) AS missing_amounts,
  COUNT(*) AS order_count

FROM warehouse.orders

WHERE order_date IN UNNEST(@affected_dates)
  AND is_deleted = FALSE

GROUP BY
  order_date,
  product_id;
```

The revised aggregate exposes missing_amounts and returns NULL total_sales for any incomplete amount population rather than a partial certified total. Its result shape is a separate diagnostic/serving variant from the earlier three-column replacement example. Quality and a complete current-state source cut must be validated before publishing replacement partitions.

[data-warehouse-diagram:bq-incremental-rebuild]

This approach naturally handles corrections, deletions and repeated execution, provided both old and new affected partitions are identified when grouping keys change.

### 8.3 Which approach should you choose?

| Consideration             | Delta-based           | Partition recomputation   |
| ------------------------- | --------------------- | ------------------------- |
| Processing volume         | Lower                 | Higher                    |
| Implementation complexity | Higher                | Lower                     |
| Replay safety             | Requires event ledger | Naturally easier          |
| Before-image requirement  | Usually required      | Not required              |
| Historical corrections    | More complicated      | Easier                    |
| Near-real-time processing | More suitable         | Depends on partition size |

I would generally prefer affected-partition recomputation unless partition sizes or freshness requirements make it impractical.

## 9. How would you orchestrate the pipeline using Airflow?

For an enterprise environment, I would use Cloud Composer or another managed Airflow deployment.

An important design consideration is that the aggregation pipeline should maintain its own checkpoint.

If the Silver layer succeeds but the Gold layer fails, we should be able to restart only the Gold transformation instead of reprocessing the entire ingestion pipeline.

### 9.1 Airflow production configurations

| Configuration             | Recommendation                                          |
| ------------------------- | ------------------------------------------------------- |
| `max_active_runs`         | 1 for a DAG requiring strictly ordered batches          |
| Retries                   | Based on failure classification, commonly 3–5           |
| Retry exponential backoff | Enabled for transient errors                            |
| Execution timeout         | Based on workload SLA                                   |
| Pool                      | Limit concurrent target mutations                       |
| Batch ID                  | Deterministic and persisted                             |
| Staging table expiration  | Configured to support recovery and replay               |
| Failure notification      | Email, Slack or monitoring integration                  |
| Backfill execution        | Explicit batch ranges with appropriate writer isolation |

Using `max_active_runs=1` protects against overlapping runs of that particular DAG, but does not protect against other DAGs or external writers. Shared target tables require additional writer coordination.

[data-warehouse-diagram:bq-incremental-airflow]

## 10. How would you monitor incremental transformation pipelines?

I would monitor correctness, freshness, performance, cost and operational reliability.

### 10.1 BigQuery job monitoring

BigQuery exposes job execution metadata through `INFORMATION_SCHEMA.JOBS_BY_PROJECT`.

```sql
SELECT
  project_id,
  job_id,
  parent_job_id,
  transaction_id,
  state,
  creation_time,
  start_time,
  end_time,

  TIMESTAMP_DIFF(
    end_time,
    start_time,
    SECOND
  ) AS execution_seconds,

  ROUND(
    total_bytes_processed / POW(1024, 3),
    2
  ) AS processed_gib,

  total_slot_ms,
  total_bytes_processed IS NULL AS processed_bytes_unknown,
  total_slot_ms IS NULL AS slot_statistics_unknown,
  statement_type,
  error_result

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >=
  TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 24 HOUR
  )

AND statement_type = 'MERGE'

ORDER BY creation_time DESC;
```

The revised job query keeps job/project/parent/transaction identity, execution state and unknown metric flags. A successful MERGE child does not prove its enclosing transaction committed: correlate transaction_id and parent_job_id with COMMIT/ROLLBACK outcomes and the committed checkpoint. The region qualifier must match the processing location. total_slot_ms is recorded computational work, not a reservation invoice.

### 10.2 Key production metrics

| Metric                     | Purpose                                  |
| -------------------------- | ---------------------------------------- |
| Source records received    | Input volume monitoring                  |
| Duplicate records          | Detect redelivery and ingestion problems |
| Inserted records           | Track new entities                       |
| Updated records            | Track mutations                          |
| Deleted records            | Track deletion propagation               |
| Rejected stale events      | Monitor out-of-order delivery            |
| Bytes processed            | Detect excessive scans                   |
| Slot milliseconds          | Measure compute consumption              |
| Execution duration         | Identify performance degradation         |
| Checkpoint lag             | Monitor processing backlog               |
| Source-to-target freshness | Validate business SLAs                   |
| Transaction conflicts      | Detect concurrent writers                |
| Reconciliation differences | Detect missing or incorrect records      |

### 10.3 Example operational dashboard

[data-warehouse-diagram:bq-incremental-health]

The illustrative dashboard receives 1,250,000 events, removes twelve thousand duplicate deliveries (0.96%), and reports 238,000 inserts, 980,000 updates and twenty thousand deletes. These sum to 1,238,000 unique deliveries only under this model's disjoint classification assumptions; real CDC batches can also contain superseded, stale, unchanged and quarantined events. Example freshness is four minutes thirty-two seconds against a fifteen-minute SLA. No sampled scan-volume curve was supplied.

### 10.4 Reconciliation checks

I would periodically compare source and target using record counts, distinct business-key counts, monetary totals, partition-level checksums and sampled record comparisons.

For a financial data warehouse, verifying only record counts is insufficient.

For example, both the source and target might contain one million payment records while the total payment amount differs by ₹50 lakh.

Business-level reconciliation is as important as technical reconciliation.

[data-warehouse-diagram:bq-incremental-reconciliation]

## 11. Production scenario: Incremental processing of a 10 TB table

Suppose we have the following requirements:

| Parameter              | Requirement                        |
| ---------------------- | ---------------------------------- |
| Historical table size  | 10 TB                              |
| Daily CDC volume       | 100 GB                             |
| Daily change events    | 100 million                        |
| Freshness SLA          | 15 minutes                         |
| Source                 | PostgreSQL                         |
| Warehouse              | BigQuery                           |
| Orchestration          | Cloud Composer                     |
| Historical requirement | SCD Type 2 for customer dimensions |

There are 96 fifteen-minute intervals in a day.

Average incremental workload per interval:

**One hundred million events / ninety-six intervals ≈ 1,041,667 events per fifteen-minute interval.**

Average incremental data volume:

**One hundred decimal GB / ninety-six intervals ≈ 1.04 GB per fifteen-minute interval.**

Actual peak batches could be significantly larger than the average.

[data-warehouse-diagram:bq-incremental-scale]

### 11.1 My proposed architecture

The raw CDC layer would use an append-only ingestion configuration, or a separate immutable CDC landing layer, rather than relying exclusively on a current-state replicated table.

[data-warehouse-diagram:bq-incremental-enterprise]

### 11.2 Design decisions

| Component                    | Design                                             |
| ---------------------------- | -------------------------------------------------- |
| Raw data                     | Immutable CDC event history                        |
| Raw partitioning             | Ingestion date                                     |
| Fact partitioning            | Immutable business date                            |
| Fact clustering              | Order ID and commonly filtered keys                |
| Deduplication                | Event ID and source sequence                       |
| Current-state transformation | Sequence-aware MERGE                               |
| Historical dimensions        | SCD Type 2                                         |
| Deletes                      | Tombstones with controlled retention               |
| Checkpointing                | Committed source boundaries                        |
| Transaction strategy         | Target mutations and checkpoint committed together |
| Aggregations                 | Recompute affected partitions                      |
| Recovery                     | Immutable batch replay                             |
| Monitoring                   | Freshness, cost, reconciliation and failures       |

For a 15-minute end-to-end SLA, I would generally schedule micro-batches more frequently than every 15 minutes, such as every 5 minutes, to leave sufficient time for replication, transformation, validation and downstream publication.

### 11.3 When would I avoid frequent MERGE operations?

If the requirement is only to replicate the latest state of a source database into BigQuery, native BigQuery CDC ingestion may be more appropriate than implementing a custom SQL merge pipeline.

However, I would use explicit incremental transformations when the requirements include:

- Complex business transformations.
- Joining changes from multiple source systems.
- SCD Type 2 historical tracking.
- Custom data quality rules.
- Transactional checkpoint management.
- Incremental fact and dimension modeling.
- Historical correction and reconciliation.

Native CDC can simplify ingestion, while SQL-based incremental transformations provide greater control over warehouse business logic.

## 12. Illustrative BigQuery incremental processing cost model

[data-warehouse-diagram:bq-incremental-cost]

This separate binary-unit model assumes a five-TiB target, ten-GiB batch, three of 365 equally sized target partitions, twenty-four executions/day, thirty days and an illustrative $6.25/TiB conversion. It models (5 + 10/1024) × 720 = 3,607.03125 TiB versus (5 × 3/365 + 10/1024) × 720 ≈ 36.62029 TiB. The illustrative amounts are $22,543.95 versus $228.88, a $22,315.07 difference (98.9848%).

These are assumed volume equivalents, not an executable MERGE estimator or a billing quotation. They do not model the full applicable q′ + t′ DML calculation, additional source/target reads, writes, retries, storage, ingestion, free allowances, discounts or capacity pricing. Validate actual DML billing/job statistics for the real operation.

## 13. Common mistakes in production

| Mistake                                           | Consequence                         | Solution                                      |
| ------------------------------------------------- | ----------------------------------- | --------------------------------------------- |
| MERGE without source deduplication                | Runtime errors or duplicate inserts | Use deterministic window functions            |
| MERGE without partition pruning                   | Excessive cost and execution time   | Apply validated static partition filters      |
| Using ingestion time as event order               | Stale records overwrite newer ones  | Use authoritative CDC ordering                |
| Physically deleting without tombstones            | Late events resurrect records       | Retain deletion sequence metadata             |
| Advancing checkpoint before MERGE                 | Permanent data loss                 | Commit checkpoint after successful processing |
| Non-idempotent additive updates                   | Double counting during retry        | Event ledger or recomputation                 |
| Using `NOT MATCHED BY SOURCE` on incremental data | Accidental mass deletion            | Use explicit CDC delete events                |
| Deduplicating SCD2 by business key                | Loss of historical changes          | Deduplicate events instead                    |
| Using separate SCD2 mutations without atomicity   | Missing active versions             | Use transactions                              |
| Ignoring mutable partition keys                   | Duplicate records across partitions | Locate old and new partitions                 |
| Too many concurrent DML jobs                      | Queuing and conflicts               | Batch operations and coordinate writers       |
| Assuming primary keys are enforced                | Silent duplicate records            | Implement uniqueness validation               |
| Reusing an unsafe upper watermark                 | Missing late events                 | Use complete committed boundaries             |

## 14. MERGE vs INSERT vs partition overwrite vs full refresh

| Feature                 | INSERT                       | MERGE                         | Partition overwrite            | Full refresh                |
| ----------------------- | ---------------------------- | ----------------------------- | ------------------------------ | --------------------------- |
| Insert new records      | Yes                          | Yes                           | Yes                            | Yes                         |
| Update existing records | No                           | Yes                           | Yes                            | Yes                         |
| Delete existing records | No                           | Yes                           | Yes                            | Yes                         |
| Target scan required    | Generally no                 | Usually                       | Limited to relevant partitions | Depends on rebuild strategy |
| Idempotency             | Requires additional handling | Conditional on implementation | Relatively easy                | Relatively easy             |
| Best for                | Immutable events             | Sparse mutable records        | Dense partition changes        | Small tables                |
| Complexity              | Low                          | Medium                        | Medium                         | Low                         |
| Historical preservation | Append-based                 | Requires explicit design      | Requires explicit design       | Depends on source           |

The right transformation method depends more on the **distribution of changes** than on the total volume of incremental data alone.

A 10 GB batch affecting three partitions is very different from a 10 GB batch containing updates spread across five years of historical data.

[data-warehouse-diagram:bq-incremental-choice]

## 15. Final interview-ready answer

I would implement incremental transformations in BigQuery using an immutable raw CDC layer, deterministic batch boundaries, deduplicated staging tables and sequence-aware `MERGE` operations.

Before merging, I would deduplicate incoming events using `ROW_NUMBER()` and `QUALIFY`, ordering records by authoritative source sequence numbers rather than relying solely on ingestion timestamps.

To avoid scanning the entire target table, I would partition large tables using appropriate, preferably immutable partition keys, cluster them by frequently accessed business keys, identify the affected partitions from staging data and apply static partition predicates during `MERGE`.

For SCD Type 2, I would detect changes using attribute hashes, expire existing versions and insert new versions within an atomic transaction. If multiple or late-arriving changes exist, I would preserve legitimate events and reconstruct the affected historical validity intervals.

To make the pipeline restartable, I would maintain committed checkpoints and batch manifests, use deterministic BigQuery job IDs, make transformations idempotent, and atomically commit target mutations together with checkpoint updates.

For aggregated tables, I would generally recompute affected partitions rather than apply complex non-idempotent incremental adjustments.

Finally, I would monitor source-to-target freshness, bytes scanned, slot consumption, transaction conflicts, duplicate records, late-arriving events and business-level reconciliation.

**The ultimate objective is not simply to process less data. It is to guarantee correct, consistent and recoverable incremental processing while minimizing compute cost and meeting business SLAs.**

The SQL examples above are reference implementations using illustrative schemas and normalized source sequences. They have not been executed against a live BigQuery environment and should be adapted to the actual source ordering semantics, table partitioning, deletion requirements and production concurrency model.
### Official documentation

- [DML and MERGE semantics](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/dml-syntax)
- [Partitioned-table DML](https://docs.cloud.google.com/bigquery/docs/using-dml-with-partitioned-tables)
- [Multi-statement transactions](https://docs.cloud.google.com/bigquery/docs/transactions)
- [DML operations and concurrency](https://docs.cloud.google.com/bigquery/docs/data-manipulation-language)
- [BigQuery pricing](https://cloud.google.com/bigquery/pricing)
