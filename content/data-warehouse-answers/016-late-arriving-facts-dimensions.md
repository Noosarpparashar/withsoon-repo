# How would you handle late-arriving facts and dimensions?

Late-arriving facts and dimensions occur when data reaches a data warehouse later than the business event or change it represents, or when related records arrive in an unexpected order.

In a production data warehouse, we cannot assume that data will always arrive chronologically or that dimensions will always be available before facts.

This is particularly common in distributed systems involving CDC, Kafka, Spark, batch ingestion, multiple source systems, and independent ETL pipelines.

The primary objectives are to:

- Maintain referential integrity between facts and dimensions.
- Preserve accurate historical information.
- Prevent missing or duplicate business transactions.
- Associate facts with the correct historical dimension versions.
- Correct previously published reports when necessary.
- Ensure that ingestion pipelines remain idempotent and recoverable.

## 1. What are late-arriving facts and dimensions?

#### Late-arriving facts

A late-arriving fact is a business event that arrives in the data warehouse after its expected processing time or reporting period.

For example, consider the following sales transactions:

| Order ID | Customer ID | Order date | Arrival date | Amount  |
| -------- | ----------- | ---------- | ------------ | ------- |
| O101     | C100        | Jan 1      | Jan 1        | ₹5,000  |
| O102     | C101        | Jan 2      | Jan 2        | ₹8,000  |
| O103     | C100        | Jan 3      | Jan 10       | ₹12,000 |
| O104     | C102        | Jan 4      | Jan 4        | ₹6,000  |

Order O103 occurred on January 3 but arrived on January 10.

If the January 3 sales report was already generated, it would not contain the ₹12,000 transaction. The warehouse must incorporate the transaction into the appropriate historical reporting period.

#### Late-arriving dimensions

A late-arriving dimension occurs when dimension information required by a fact is unavailable at the time of fact processing, or when a historical dimension change is received after its effective date.

There are two major scenarios:

| Scenario                    | Description                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------- |
| Missing dimension           | A sales transaction arrives before the corresponding customer record.                           |
| Historical dimension change | A customer's address changed on January 5, but the warehouse receives the update on January 15. |

Both scenarios require different handling strategies.

#### Business event time vs. arrival time

Historical attribution should generally follow business event time, not ingestion time. Dates in the worked examples refer to 2026 unless otherwise stated.

[data-warehouse-diagram:late-arrival-timelines]

#### Why does data arrive late?

Common production scenarios include network failures, Kafka consumer lag, source system outages, delayed CDC events, failed ETL jobs, third-party data dependencies, offline transactions, manual corrections, asynchronous microservices, and historical backfills.

## 2. Distinguishing different types of timestamps

Before designing a solution, it is important to distinguish the different timestamps associated with a record.

| Timestamp          | Meaning                                                    |
| ------------------ | ---------------------------------------------------------- |
| Event time         | When a business transaction occurred.                      |
| Effective time     | When a business attribute became valid.                    |
| Source commit time | When the transaction was committed in the source database. |
| Ingestion time     | When the warehouse received the record.                    |
| Processing time    | When the ETL pipeline processed the record.                |
| System time        | When a particular version became known to the warehouse.   |

For example:

[data-warehouse-diagram:late-arrival-clocks]

The effective date may be January 5 even though the warehouse processed the record on January 16.

**A common architectural mistake is using the ingestion timestamp as the effective start date of an SCD Type 2 dimension.** This produces incorrect historical attribution whenever data arrives late.

The business effective timestamp should come from a reliable source attribute wherever possible. If it is unavailable, a documented fallback and an appropriate data-quality flag are necessary.

## 3. What happens when a fact arrives before its corresponding dimension?

Consider an e-commerce data warehouse with the following tables.

#### Customer dimension

`dim_customer`

| customer_sk | customer_id | name  | city   |
| ----------- | ----------- | ----- | ------ |
| 101         | C001        | Rahul | Delhi  |
| 102         | C002        | Aman  | Mumbai |

#### Incoming sales fact

| order_id | customer_id | order_date | amount  |
| -------- | ----------- | ---------- | ------- |
| O1001    | C003        | Jan 10     | ₹15,000 |

Customer C003 does not exist in the customer dimension.

The fact loading process cannot resolve the surrogate key for this customer.

```sql
SELECT
    s.order_id,
    d.customer_sk,
    s.order_date,
    s.amount
FROM staging_sales s
LEFT JOIN dim_customer d
    ON s.customer_id = d.customer_id;
```

Result:

| order_id | customer_sk | amount  |
| -------- | ----------- | ------- |
| O1001    | NULL        | ₹15,000 |

If the pipeline uses an inner join instead, the entire transaction may be silently dropped.

This creates several problems: missing revenue, referential integrity violations, incomplete reports, ETL failures, and reconciliation discrepancies.

The first lookup examples use a simple non-historical dimension. For SCD Type 2, include event-time interval predicates; a business-key-only join can match several versions.

There are four common solutions.

[data-warehouse-diagram:missing-dimension-options]

#### Approach 1: Reject or quarantine the fact

Store unmatched transactions in a separate exception table.

```sql
INSERT INTO rejected_sales
SELECT s.*
FROM staging_sales s
WHERE NOT EXISTS (
    SELECT 1
    FROM dim_customer d
    WHERE d.customer_id = s.customer_id
);
```

Periodically retry the quarantined records when their corresponding dimensions become available.

**Advantages:** Strict referential integrity, no incomplete dimension information in published facts, and straightforward exception handling.

**Disadvantages:** Revenue and transaction reports remain incomplete until the missing dimensions arrive.

This approach can be suitable for regulated reporting or processes where unresolved relationships must not enter the certified reporting layer.

#### Approach 2: Use an unknown dimension member

Create a predefined dimension record representing an unknown customer.

| customer_sk | customer_id | name    | city    |
| ----------- | ----------- | ------- | ------- |
| -1          | UNKNOWN     | Unknown | Unknown |
| 101         | C001        | Rahul   | Delhi   |
| 102         | C002        | Aman    | Mumbai  |

In this simplified example, use `-1` when a dimension lookup fails. The production reason-specific keys below distinguish unknown, invalid and not-yet-available relationships.

```sql
SELECT
    s.order_id,
    COALESCE(d.customer_sk, -1) AS customer_sk,
    s.customer_id AS source_customer_id,
    s.order_date,
    s.amount
FROM staging_sales s
LEFT JOIN dim_customer d
    ON s.customer_id = d.customer_id;
```

The sales fact can now be loaded:

| order_id | customer_sk | source_customer_id | amount  |
| -------- | ----------- | ------------------ | ------- |
| O1001    | -1          | C003               | ₹15,000 |

This preserves the transaction amount in the loaded fact set, so total revenue can remain complete even though customer attribution is temporarily incomplete. It assumes no other missing or duplicate facts, valid amounts, and reports that retain the special member rather than filtering it out.

Retaining the original customer business key in the fact table or a reconciliation mapping table is essential. Without it, the pipeline may not be able to repair the dimension relationship later.

#### Approach 3: Create an inferred dimension member

An inferred member is a placeholder dimension record created for a specific business key before its complete attributes become available.

Instead of assigning all missing customers to surrogate key `-1`, create a dedicated customer record:

| customer_sk | customer_id | name    | city    | is_inferred |
| ----------- | ----------- | ------- | ------- | ----------- |
| 103         | C003        | Unknown | Unknown | true        |

The fact is loaded using this newly generated surrogate key.

| order_id | customer_sk | amount  |
| -------- | ----------- | ------- |
| O1001    | 103         | ₹15,000 |

Later, the actual customer information arrives.

| customer_id | name   | city      |
| ----------- | ------ | --------- |
| C003        | Vikram | Bengaluru |

Update the placeholder:

```sql
UPDATE dim_customer
SET
    name = 'Vikram',
    city = 'Bengaluru',
    is_inferred = FALSE
WHERE customer_sk = 103
  AND customer_id = 'C003'
  AND is_inferred = TRUE;
```

The completed dimension becomes:

| customer_sk | customer_id | name   | city      | is_inferred |
| ----------- | ----------- | ------ | --------- | ----------- |
| 103         | C003        | Vikram | Bengaluru | false       |

The fact already references surrogate key 103, so no fact update is required, provided the newly received attributes are valid for the fact's event time.

#### Inferred dimension lifecycle

The surrogate key remains unchanged when missing attributes are populated.

[data-warehouse-diagram:inferred-member-lifecycle]

**Why is this useful?**

In large fact tables containing billions of rows, updating historical fact foreign keys can be expensive. Inferred dimensions frequently eliminate that requirement.

However, filling in an inferred member is not automatically a genuine SCD Type 2 business change. It is often a completion of previously missing information and can be treated as a Type 1 update.

If the received information contains multiple historical versions, temporal reconciliation is still required. Allocate the placeholder once per business key under concurrency controls; do not allow two fact tasks to create competing inferred members. Define and flag the provisional effective interval rather than inventing authoritative history.

#### Approach 4: Delay fact processing

Introduce a controlled waiting period before loading facts.

For example, a streaming pipeline may buffer a fact for up to 15 minutes while waiting for the related customer record.

This works well for short and predictable arrival delays, but waiting indefinitely is not practical.

For records that exceed the waiting period, the pipeline should fall back to an unknown member, inferred member, or quarantine mechanism.

#### Comparison of approaches

| Approach           | Fact available immediately | Fact correction required later | Complexity  |
| ------------------ | -------------------------- | ------------------------------ | ----------- |
| Quarantine         | No                         | Retry insertion                | Low–Medium  |
| Unknown member     | Yes                        | Usually                        | Low         |
| Inferred member    | Yes                        | Not always                     | Medium      |
| Delayed processing | No                         | Usually not if resolved        | Medium–High |

For a large enterprise warehouse, I would generally prefer inferred dimension members when the business key is reliable, with an unknown-member fallback and a dedicated reconciliation process.

## 4. How would you handle an unknown dimension record?

An unknown dimension record is a special dimension member used when the actual dimension relationship cannot be determined.

In production, I would distinguish between different reasons for missing dimension information rather than assigning everything to a single unknown record.

#### Special dimension members

| Surrogate key | Description       | When to use                                   |
| ------------- | ----------------- | --------------------------------------------- |
| -1            | Unknown           | Dimension relationship cannot be resolved.    |
| -2            | Not applicable    | Dimension does not apply to the transaction.  |
| -3            | Not yet available | Dimension record is expected to arrive later. |
| -4            | Invalid           | Source provided an invalid business key.      |

For example:

- A customer ID is missing from the source transaction: Unknown.
- A guest transaction has no loyalty membership: Not applicable.
- A newly registered customer's master record has not arrived: Not yet available.
- A transaction references a malformed customer ID: Invalid.

These categories allow the data engineering team to distinguish genuine business scenarios from pipeline failures.

#### Fact table design

```sql
CREATE TABLE fact_sales (
    order_id            VARCHAR(50),
    customer_sk         BIGINT NOT NULL,
    source_customer_id  VARCHAR(50),
    order_timestamp     TIMESTAMP,
    amount              DECIMAL(18, 2),
    source_version      BIGINT,
    ingestion_timestamp TIMESTAMP,
    resolution_status   VARCHAR(30),
    batch_id            VARCHAR(100)
);
```

Example:

| order_id | customer_sk | source_customer_id | amount | resolution_status |
| -------- | ----------- | ------------------ | ------ | ----------------- |
| O101     | 101         | C001               | ₹5,000 | RESOLVED          |
| O102     | -3          | C003               | ₹8,000 | PENDING           |
| O103     | -4          | INVALID            | ₹2,000 | INVALID           |
| O104     | -2          | NULL               | ₹3,000 | NOT_APPLICABLE    |

The important design decision is to avoid nullable foreign keys where practical and preserve enough source information to reconcile unresolved relationships later. The table is a simplified one-row-per-order fact; line-item facts require a line-level key. The later version-aware examples also require the source_version column included below. SQL syntax and constraint enforcement must be adapted to the target warehouse; validate referential integrity even where foreign keys are informational.

#### Reconciliation process

Once the missing dimension becomes available, identify facts that can now be resolved and update their surrogate keys.

[data-warehouse-diagram:unresolved-reconciliation]

For an SCD Type 2 dimension:

```sql
UPDATE fact_sales AS f
SET
    customer_sk = d.customer_sk,
    resolution_status = 'RESOLVED'
FROM dim_customer AS d
WHERE f.source_customer_id = d.customer_id
  AND f.customer_sk IN (-1, -3)
  AND f.order_timestamp >= d.effective_start
  AND f.order_timestamp < d.effective_end;
```

Notice that the update uses the order timestamp to identify the correct dimension version, rather than simply selecting the current customer record. Require exactly one applicable dimension version before updating, and coordinate this repair with concurrent fact writes. Do not let a replay overwrite a resolved relationship with a stale placeholder.

#### Production considerations

An unresolved-dimension reconciliation job should maintain the original business key, first failure timestamp, retry count, last retry timestamp, failure reason, resolution status, and affected fact identifiers.

I would configure alerts when unresolved records exceed an acceptable threshold or remain unresolved beyond their SLA.

For example, if 10 million transactions arrive daily and 50,000 cannot be associated with a customer, the unresolved-dimension rate is:

**Unresolved-dimension rate = 50,000 ÷ 10,000,000 × 100 = 0.5%.**

The acceptable threshold would depend on the business requirements and the importance of that particular dimension.

## 5. What happens when a historical dimension change arrives late?

This is one of the most challenging scenarios in SCD Type 2 implementation.

Suppose a customer moved from Delhi to Mumbai on January 10, but the warehouse receives this information on February 1.

#### Step 1: Existing dimension history

Before February 1, the warehouse contains:

| customer_sk | customer_id | city  | effective_start | effective_end | is_current |
| ----------- | ----------- | ----- | --------------- | ------------- | ---------- |
| 101         | C001        | Delhi | Jan 1           | 9999-12-31    | true       |

The warehouse believes the customer has been living in Delhi since January 1.

#### Step 2: Facts already loaded

| order_id | order_date | customer_sk | amount  |
| -------- | ---------- | ----------- | ------- |
| O101     | Jan 5      | 101         | ₹5,000  |
| O102     | Jan 12     | 101         | ₹10,000 |
| O103     | Jan 20     | 101         | ₹15,000 |
| O104     | Jan 25     | 101         | ₹20,000 |

All four transactions are attributed to Delhi.

#### Step 3: Historical change arrives

On February 1:

```text
Customer ID: C001
New city: Mumbai
Effective date: January 10
Arrival date: February 1
```

If we implement SCD Type 2 using the arrival date, Mumbai becomes effective only on February 1.

That would be incorrect because the customer moved on January 10.

#### Step 4: Correct the dimension history

| customer_sk | customer_id | city   | effective_start | effective_end | is_current |
| ----------- | ----------- | ------ | --------------- | ------------- | ---------- |
| 101         | C001        | Delhi  | Jan 1           | Jan 10        | false      |
| 102         | C001        | Mumbai | Jan 10          | 9999-12-31    | true       |

Here, the effective intervals are defined as:

**Effective interval: `[effective_start, effective_end)` — start inclusive, end exclusive.**

The start timestamp is inclusive, and the end timestamp is exclusive.

#### Step 5: Reassign affected fact records

| order_id | order_date | Old customer_sk | Correct customer_sk | Amount  |
| -------- | ---------- | --------------- | ------------------- | ------- |
| O101     | Jan 5      | 101             | 101                 | ₹5,000  |
| O102     | Jan 12     | 101             | 102                 | ₹10,000 |
| O103     | Jan 20     | 101             | 102                 | ₹15,000 |
| O104     | Jan 25     | 101             | 102                 | ₹20,000 |

Only transactions occurring on or after January 10 need to be reassigned in this example.

#### Retroactive dimension correction

The historical effective date determines which facts must be reassigned, regardless of when the change arrives.

[data-warehouse-diagram:retroactive-fact-attribution]

This process is known as **retroactive SCD Type 2 correction and fact restatement**. It is consistent with [Kimball guidance for late-arriving dimensions](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/late-arriving-dimension/).

## 6. What if the late dimension change falls between two existing historical versions?

This is a more complex and realistic production scenario.

Suppose the customer dimension already contains three versions.

#### Existing dimension

| SK  | Customer | City   | Effective start | Effective end | Current |
| --- | -------- | ------ | --------------- | ------------- | ------- |
| 101 | C001     | Delhi  | Jan 1           | Feb 1         | No      |
| 102 | C001     | Mumbai | Feb 1           | Mar 1         | No      |
| 103 | C001     | Pune   | Mar 1           | 9999-12-31    | Yes     |

On March 15, we receive information that the customer moved to Bengaluru on January 15.

The late change falls inside an already closed historical interval.

#### Corrected dimension

| SK  | Customer | City      | Effective start | Effective end | Current |
| --- | -------- | --------- | --------------- | ------------- | ------- |
| 101 | C001     | Delhi     | Jan 1           | Jan 15        | No      |
| 104 | C001     | Bengaluru | Jan 15          | Feb 1         | No      |
| 102 | C001     | Mumbai    | Feb 1           | Mar 1         | No      |
| 103 | C001     | Pune      | Mar 1           | 9999-12-31    | Yes     |

#### Splitting an existing historical interval

Only the affected historical interval is split. The subsequent known versions remain unchanged.

[data-warehouse-diagram:closed-interval-split]

We should not expire the current Pune record because the incoming change belongs to January.

Instead, we split the historical Delhi interval.

Only the facts in the following period must be updated:

```text
January 15 <= fact event time < February 1
```

#### Implementation algorithm

For an incoming historical change:

1. Identify the customer using the business key.
2. Identify the effective timestamp of the change.
3. Locate the existing dimension version covering that timestamp.
4. Save the original effective end timestamp.
5. Close the existing interval at the new effective timestamp.
6. Insert the new historical version.
7. Set its end timestamp to the original interval's end timestamp.
8. Recalculate current-record flags if necessary.
9. Restate facts within the affected interval.
10. Refresh dependent aggregates and reports.

#### SQL implementation

The following is illustrative transactional SQL for the first application of this correction. Surrogate-key allocation and concurrency control must be adapted to the target warehouse. Under the same protected transaction, claim a stable correction ID, verify the expected original interval, require exactly one row to be closed, and record completion atomically with the replacement and fact repair. An already committed retry must reuse its prior result. The SQL below alone does not implement those replay controls; an UPDATE matching zero rows must not be followed blindly by the INSERT. Separate lakehouse table commits do not inherit this multi-table transaction guarantee.

```sql
BEGIN;

-- Close the existing Delhi interval.
UPDATE dim_customer
SET effective_end = TIMESTAMP '2026-01-15 00:00:00',
    is_current = FALSE
WHERE customer_sk = 101
  AND effective_start = TIMESTAMP '2026-01-01 00:00:00'
  AND effective_end = TIMESTAMP '2026-02-01 00:00:00';

-- Insert the historical Bengaluru version.
INSERT INTO dim_customer (
    customer_sk,
    customer_id,
    city,
    effective_start,
    effective_end,
    is_current
)
VALUES (
    104,
    'C001',
    'Bengaluru',
    TIMESTAMP '2026-01-15 00:00:00',
    TIMESTAMP '2026-02-01 00:00:00',
    FALSE
);

-- Correct the affected fact records.
UPDATE fact_sales
SET customer_sk = 104
WHERE source_customer_id = 'C001'
  AND order_timestamp >= TIMESTAMP '2026-01-15 00:00:00'
  AND order_timestamp < TIMESTAMP '2026-02-01 00:00:00'
  AND customer_sk = 101;

COMMIT;
```

#### Important edge cases

| Scenario                                     | Handling                                                                    |
| -------------------------------------------- | --------------------------------------------------------------------------- |
| Change falls inside an existing interval     | Split that interval.                                                        |
| Change predates the earliest known version   | Insert an earlier historical version if supported by source evidence.       |
| Change matches an existing start timestamp   | Resolve using source sequence, correction semantics, or version precedence. |
| Change is newer than the latest version      | Apply normal SCD Type 2 processing.                                         |
| Duplicate CDC event                          | Ignore using event ID or source version.                                    |
| Change contains identical tracked attributes | Avoid creating an unnecessary version.                                      |
| Multiple historical changes arrive together  | Reconstruct the timeline in effective-time order.                           |

One additional complication is that a CDC event may contain only changed attributes rather than a complete snapshot.

For example, if the late event changes the customer city, subsequent dimension versions might represent changes to unrelated attributes such as customer segment. In that case, the city correction may need to propagate into subsequent versions until another explicit city change occurs.

The interval-splitting example assumes that subsequent versions already contain authoritative city values. For partial CDC events, I would reconstruct the affected timeline from the source change history instead of blindly splitting a single dimension row.

## 7. How do you associate a historical fact with the correct dimension version?

The correct approach is a **point-in-time dimension lookup**, also known as a temporal join or an as-of join.

The warehouse must identify the dimension version that was valid when the fact occurred, not the version that is current when the fact arrives. See [Kimball guidance for late-arriving facts](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/late-arriving-fact/).

[data-warehouse-diagram:late-fact-asof]

#### Example

Customer dimension:

| customer_sk | customer_id | city   | effective_start | effective_end |
| ----------- | ----------- | ------ | --------------- | ------------- |
| 101         | C001        | Delhi  | Jan 1           | Feb 1         |
| 102         | C001        | Mumbai | Feb 1           | Mar 1         |
| 103         | C001        | Pune   | Mar 1           | 9999-12-31    |

On March 20, the warehouse receives the following transactions.

| Order ID | Customer | Order date | Arrival date | Amount  |
| -------- | -------- | ---------- | ------------ | ------- |
| O201     | C001     | Jan 20     | Mar 20       | ₹10,000 |
| O202     | C001     | Feb 15     | Mar 20       | ₹15,000 |
| O203     | C001     | Mar 10     | Mar 20       | ₹20,000 |

#### Incorrect implementation

```sql
SELECT
    f.order_id,
    d.customer_sk,
    d.city
FROM staging_sales f
JOIN dim_customer d
    ON f.customer_id = d.customer_id
   AND d.is_current = TRUE;
```

All three transactions would be attributed to Pune.

This completely defeats the purpose of maintaining an SCD Type 2 dimension.

#### Correct implementation

```sql
SELECT
    f.order_id,
    f.customer_id,
    f.order_timestamp,
    f.amount,
    d.city,
    COALESCE(d.customer_sk, -3) AS customer_sk
FROM staging_sales f
LEFT JOIN dim_customer d
    ON f.customer_id = d.customer_id
   AND f.order_timestamp >= d.effective_start
   AND f.order_timestamp < d.effective_end;
```

Result:

| Order ID | Order date | Customer SK | City   | Amount  |
| -------- | ---------- | ----------- | ------ | ------- |
| O201     | Jan 20     | 101         | Delhi  | ₹10,000 |
| O202     | Feb 15     | 102         | Mumbai | ₹15,000 |
| O203     | Mar 10     | 103         | Pune   | ₹20,000 |

#### Why should we avoid BETWEEN?

Consider two consecutive dimension versions:

[data-warehouse-diagram:half-open-dimension-boundary]

The following condition is potentially incorrect:

```sql
f.order_timestamp BETWEEN
    d.effective_start AND d.effective_end
```

`BETWEEN` includes both boundaries.

A transaction occurring exactly on February 1 could match both Delhi and Mumbai.

This can introduce duplicate facts and inflated revenue.

Use half-open intervals instead:

```sql
f.order_timestamp >= d.effective_start
AND f.order_timestamp < d.effective_end
```

This ensures that a timestamp on the boundary belongs to the new dimension version only.

#### Implementing a temporal join in PySpark

```python
from pyspark.sql import functions as F

facts = spark.table("staging_sales").alias("f")
dimensions = spark.table("dim_customer").alias("d")

resolved_facts = (
    facts.join(
        dimensions,
        (F.col("f.customer_id") == F.col("d.customer_id"))
        & (F.col("f.order_timestamp") >= F.col("d.effective_start"))
        & (F.col("f.order_timestamp") < F.col("d.effective_end")),
        "left",
    )
    .select(
        F.col("f.order_id"),
        F.col("f.customer_id").alias("source_customer_id"),
        F.col("f.order_timestamp"),
        F.col("f.amount"),
        F.coalesce(F.col("d.customer_sk"), F.lit(-3)).alias("customer_sk"),
        F.when(F.col("d.customer_sk").isNull(), F.lit("PENDING"))
        .otherwise(F.lit("RESOLVED"))
        .alias("resolution_status"),
    )
)
```

The completed PySpark example assumes prevalidated, non-overlapping dimension intervals and valid fact keys and timestamps. It preserves unmatched rows as PENDING; route invalid keys or timestamps separately rather than labeling every failure as an expected late dimension. Multiple matches must fail validation, not be silently deduplicated.

#### Performance optimization

Temporal joins can be expensive when both the fact and dimension tables contain hundreds of millions of records.

| Optimization                   | When to use                                         |
| ------------------------------ | --------------------------------------------------- |
| Broadcast join                 | Historical dimension is sufficiently small.         |
| Filter dimension business keys | Incoming batch touches a small subset of customers. |
| Filter effective timestamps    | Facts cover a limited historical period.            |
| Repartition by business key    | Both datasets are large and a shuffle is necessary. |
| Clustering or sorting          | Improve pruning and data locality.                  |
| Incremental reconciliation     | Avoid scanning the entire historical fact table.    |
| Persistent surrogate keys      | Avoid repeating temporal joins for every BI query.  |

I would normally perform the temporal lookup during fact ingestion and persist the resolved surrogate key. Analytical queries can then use a straightforward equality join.

```sql
SELECT
    d.city,
    SUM(f.amount) AS total_sales
FROM fact_sales f
JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
GROUP BY d.city;
```

This is substantially simpler than forcing every BI report to implement historical lookup logic.

## 8. How would you process late-arriving facts in an incremental ETL pipeline?

A major production issue is that incremental pipelines often assume that previously processed business dates will never change.

Consider the following pipeline:

```sql
SELECT *
FROM source_orders
WHERE order_date > (
    SELECT MAX(order_date)
    FROM fact_sales
);
```

Suppose the latest processed order date is January 20, and a transaction with order date January 15 arrives today.

The pipeline will never pick up this record.

#### Approach 1: Incremental processing using ingestion time

Use a reliable ingestion timestamp or source modification timestamp for extraction. A timestamp is reliable only under a defined visibility and ordering contract; record the completed cursor separately from business reporting dates.

```sql
SELECT *
FROM raw_orders
WHERE ingestion_timestamp > :last_watermark
  AND ingestion_timestamp <= :current_watermark;
```

However, store the fact using its original business event timestamp.

[data-warehouse-diagram:arrival-cursor-attribution]

This separation allows the pipeline to process new arrivals regardless of how old their business dates are.

For timestamp-based cursors, use deterministic timestamp-plus-key pagination over a consistent input range, or safely reread a boundary and deduplicate. A tie-breaker solves equal-timestamp paging, not a transaction that commits later behind the cursor. Lookback covers only its bounded delay; use a supported committed change cursor or durable manifest when arbitrary late visibility is possible. Advance the extraction checkpoint only after durable, replay-safe target completion.

#### Approach 2: Change Data Capture

CDC is generally more reliable than timestamp-based extraction when a supported transaction log is available.

For example:

[data-warehouse-diagram:late-cdc-flow]

The pipeline tracks Kafka offsets, source log positions, or another reliable CDC cursor rather than using the maximum business date.

This ensures that a transaction from January can still be processed in March.

#### Approach 3: Rolling lookback window

Reprocess a recent historical window during every ETL execution.

For example:

```sql
SELECT *
FROM source_orders
WHERE order_date >= CURRENT_DATE - INTERVAL '7 days';
```

Every day, the pipeline reprocesses the previous seven days.

Use a `MERGE` or equivalent upsert operation to avoid inserting duplicate transactions.

#### Lookback window example

Assume a daily pipeline with a seven-day business-date lookback:

| Transaction delay | Inside the seven-day lookback? |
| --- | --- |
| Five days | Yes, under the configured inclusive date boundary |
| Eight days | No |

Use a consistent timezone and define the extraction boundary explicitly. This is bounded recovery coverage, not a guarantee for every late arrival.

The limitation is that a transaction delayed by eight days would be missed by a seven-day lookback window.

Therefore, I would combine rolling-window processing with CDC, ingestion-time tracking, or a periodic historical reconciliation process.

#### Comparison

| Approach                 | Handles arbitrary lateness             | Complexity  | Reprocessing cost |
| ------------------------ | -------------------------------------- | ----------- | ----------------- |
| Maximum event date       | No                                     | Low         | Low               |
| Rolling lookback window  | No                                     | Low         | Medium            |
| Ingestion-time watermark | Yes, if reliable                       | Medium      | Low               |
| CDC                      | Yes, within recoverable source history | Medium–High | Low               |
| Full historical reload   | Yes, if history is available           | Low–Medium  | Very high         |

## 9. How do you ensure idempotency when processing late-arriving facts?

Late-arriving data is frequently replayed because of job retries, Kafka reprocessing, historical backfills, and source-system corrections.

Consider the following incoming transactions:

| Order ID | Event version | Amount |
| -------- | ------------- | ------ |
| O101     | 1             | ₹5,000 |
| O101     | 1             | ₹5,000 |
| O101     | 2             | ₹6,000 |

If all three records are inserted independently, the warehouse reports ₹16,000 rather than the latest order amount of ₹6,000.

Assuming the fact table grain is one row per order, the warehouse must deduplicate the incoming records and apply the most recent authoritative version.

#### Step 1: Deduplicate incoming records

```sql
WITH ranked_orders AS (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY order_id
            ORDER BY
                source_version DESC,
                ingestion_timestamp DESC
        ) AS rn
    FROM staging_orders
)
SELECT *
FROM ranked_orders
WHERE rn = 1;
```

In production, conflicting events with the same source version should be detected rather than silently resolved using arrival order.

#### Step 2: Perform an idempotent MERGE

[data-warehouse-diagram:replay-safe-fact-upsert]

This conditional MERGE uses Spark-style syntax with a compatible Iceberg or Delta integration; it is not portable unchanged to every warehouse. It assumes one validated complete insert/update image per order in resolved_sales, non-null authoritative versions, a unique target order key and coordinated writers. Deletes require a separate version-aware branch or retained tombstone policy.

```sql
MERGE INTO fact_sales AS target
USING resolved_sales AS source
ON target.order_id = source.order_id

WHEN MATCHED
    AND source.source_version > target.source_version
THEN UPDATE SET
    amount = source.amount,
    customer_sk = source.customer_sk,
    order_timestamp = source.order_timestamp,
    source_version = source.source_version,
    source_customer_id = source.source_customer_id,
    resolution_status = source.resolution_status

WHEN NOT MATCHED THEN
INSERT (
    order_id,
    customer_sk,
    order_timestamp,
    amount,
    source_version,
    source_customer_id,
    resolution_status
)
VALUES (
    source.order_id,
    source.customer_sk,
    source.order_timestamp,
    source.amount,
    source.source_version,
    source.source_customer_id,
    source.resolution_status
);
```

The version condition prevents an older event arriving late from overwriting a newer authoritative version.

Dimension-key reconciliation should be handled independently because correcting a dimension relationship may not change the fact's source version. Preserve source_customer_id and resolution_status during inserts and updates so that later repairs remain possible. The reconciliation protocol must also prevent an ingestion retry or newer fact update using an older dimension snapshot from undoing an approved relationship repair; pin compatible dimension state or use an explicit attribution revision with concurrency checks.

#### Important distinction: immutable versus mutable facts

Not every fact table should use an update-based approach.

| Fact type                             | Correction strategy                    |
| ------------------------------------- | -------------------------------------- |
| Immutable payment event               | Deduplicate by payment event ID.       |
| Financial ledger                      | Insert reversal or adjustment entries. |
| Order transaction with mutable status | Version-aware upsert.                  |
| Accumulating snapshot                 | Update process milestones.             |
| Periodic snapshot                     | Recompute affected snapshot periods.   |

For financial systems, overwriting a transaction may violate audit requirements. Append-only corrections and reversal entries are often more appropriate.

## 10. How do you correct historical reports?

Loading a late-arriving record into a fact table does not necessarily correct all downstream reports.

A modern warehouse may contain materialized views, aggregate tables, BI extracts, semantic models, cached dashboards, monthly snapshots, and exported financial reports.

All affected downstream objects must be considered.

#### Example 1: Late-arriving fact

Original January sales report:

| City   | Original sales |
| ------ | -------------- |
| Delhi  | ₹50,000        |
| Mumbai | ₹30,000        |
| Total  | ₹80,000        |

A late Mumbai transaction worth ₹20,000 arrives on February 5.

Corrected report:

| City   | Original sales | Corrected sales | Difference |
| ------ | -------------- | --------------- | ---------- |
| Delhi  | ₹50,000        | ₹50,000         | ₹0         |
| Mumbai | ₹30,000        | ₹50,000         | +₹20,000   |
| Total  | ₹80,000        | ₹1,00,000       | +₹20,000   |

The tables above show the original and corrected totals without a separate chart.

The late-arriving fact changes the overall revenue.

#### Example 2: Late-arriving dimension

Consider the earlier example where the customer moved from Delhi to Mumbai on January 10.

Before correction:

| City   | Revenue |
| ------ | ------- |
| Delhi  | ₹50,000 |
| Mumbai | ₹0      |
| Total  | ₹50,000 |

After historical dimension correction:

| City   | Revenue |
| ------ | ------- |
| Delhi  | ₹5,000  |
| Mumbai | ₹45,000 |
| Total  | ₹50,000 |

The tables above show the redistribution between cities.

Notice the fundamental difference:

**A late-arriving fact can change the total business metric. A pure dimension correction generally changes the attribution of that metric without changing the underlying transaction amount.**

This distinction is extremely useful for validating historical corrections.

#### Step 1: Identify affected reporting periods

Maintain an impact-tracking table.

```sql
CREATE TABLE correction_impact (
    correction_id       VARCHAR(100),
    affected_table      VARCHAR(100),
    business_key        VARCHAR(100),
    affected_start      TIMESTAMP,
    affected_end        TIMESTAMP,
    correction_type     VARCHAR(50),
    processing_status   VARCHAR(30),
    created_at          TIMESTAMP
);
```

Example:

| Correction | Table          | Affected period | Type                  |
| ---------- | -------------- | --------------- | --------------------- |
| C1001      | fact_sales     | Jan 15–Jan 31   | Dimension correction  |
| C1002      | fact_payments  | Jan 20          | Late fact             |
| C1003      | fact_inventory | Feb 1–Feb 10    | Historical correction |

Instead of rebuilding the entire warehouse, use this information to identify precisely which partitions and downstream models require reprocessing.

#### Step 2: Rebuild affected aggregate partitions

Suppose we maintain a daily sales aggregate:

```sql
CREATE TABLE agg_daily_city_sales (
    sales_date DATE,
    city VARCHAR(100),
    order_count BIGINT,
    total_sales DECIMAL(18, 2)
);
```

We can rebuild the affected dates:

```sql
BEGIN;

DELETE FROM agg_daily_city_sales
WHERE sales_date >= DATE '2026-01-10'
  AND sales_date < DATE '2026-02-01';

INSERT INTO agg_daily_city_sales
SELECT
    CAST(f.order_timestamp AS DATE) AS sales_date,
    d.city,
    COUNT(*) AS order_count,
    SUM(f.amount) AS total_sales
FROM fact_sales f
JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
WHERE f.order_timestamp >= DATE '2026-01-10'
  AND f.order_timestamp < DATE '2026-02-01'
GROUP BY
    CAST(f.order_timestamp AS DATE),
    d.city;

COMMIT;
```

This can be more efficient than rebuilding several years of historical aggregates when the engine can prune to affected data. Pin a consistent corrected fact/dimension state, validate one dimension row per surrogate key, and coordinate competing aggregate writers. The DELETE plus INSERT must commit atomically or readers can observe incomplete results.

For platforms without suitable multi-table transactional guarantees, I would build corrected data in staging tables and publish it using an appropriate atomic replacement or versioned publication mechanism.

#### Step 3: Refresh downstream dependencies

Historical corrections must propagate through the downstream dependency graph.

[data-warehouse-diagram:correction-dependency-graph]

The orchestrator should refresh the affected aggregate tables, materialized views, semantic models, BI extracts, cached results, and dependent KPIs in the correct dependency order.

An Airflow DAG could coordinate these tasks and mark the correction as completed only after all required validation and publication steps succeed.

#### Step 4: Handle cumulative metrics

Some historical corrections affect more than the original transaction date.

| Metric                  | Potential impact of historical correction       |
| ----------------------- | ----------------------------------------------- |
| Daily sales             | Original transaction date                       |
| Monthly sales           | Corresponding month                             |
| Month-to-date sales     | Subsequent days in that month                   |
| Year-to-date revenue    | Subsequent periods in that year                 |
| Rolling 30-day revenue  | Windows containing the corrected date           |
| Account balance         | Potentially every subsequent balance            |
| Inventory balance       | Potentially every subsequent inventory snapshot |
| Customer lifetime value | Subsequent customer-level calculations          |

For example, a missing debit transaction from January 10 could affect the account balance on January 10, January 11, January 12, and every subsequent day until another authoritative balance resets the calculation.

Therefore, the correction impact must be calculated according to the metric's business semantics, not simply the transaction date.

## 11. Should historical reports always be corrected?

Not necessarily.

Different business domains have different historical reporting requirements.

[data-warehouse-diagram:historical-report-policy]

#### Strategy 1: Restate historical reports

Modify historical facts, dimension relationships, and reports to reflect the latest known correct information.

Suitable for operational analytics, marketing dashboards, customer analytics, sales reporting, and business intelligence.

#### Strategy 2: Freeze historical reporting periods

Once a financial reporting period is closed, published reports may not be changed without an approved restatement.

For example:

```text
January reporting period closed: February 5

Missing January expense: ₹50,000
Expense received: February 10
```

Depending on the accounting rules and business policy, the expense might require a prior-period restatement or an adjustment posted in the current period.

That decision should be governed by finance and compliance requirements rather than made automatically by the data engineering pipeline.

#### Strategy 3: Maintain both original and corrected reports

This allows users to answer two different questions:

- What did we report at the time?
- What do we now believe actually happened?

This is particularly important in banking, insurance, financial reporting, regulatory reporting, and fraud investigation.

#### Strategy comparison

| Strategy                  | Historical accuracy            | Auditability             | Complexity |
| ------------------------- | ------------------------------ | ------------------------ | ---------- |
| Restate history           | High                           | Requires correction logs | Medium     |
| Freeze historical reports | Original reports preserved     | High                     | Medium     |
| Adjustment transactions   | Depends on reporting semantics | High                     | Medium     |
| Maintain both versions    | High                           | Very high                | High       |

## 12. How does bitemporal modeling help with late-arriving dimensions?

A traditional SCD Type 2 dimension maintains the business validity of an attribute.

However, it does not necessarily preserve when the warehouse learned that information.

Bitemporal modeling maintains two independent timelines:

**Valid time:** When the information was true in the real world.

**System time:** When the warehouse knew or believed that information.

#### Example

A customer moved from Delhi to Mumbai on January 10, but the information arrived on February 1.

Before February 1, the warehouse believed the customer was living in Delhi indefinitely.

After February 1, it knows that Mumbai became effective on January 10.

A simplified bitemporal dimension would look like this:

| City   | Valid from | Valid to | System from | System to |
| ------ | ---------- | -------- | ----------- | --------- |
| Delhi  | Jan 1      | Infinity | Jan 1       | Feb 1     |
| Delhi  | Jan 1      | Jan 10   | Feb 1       | Infinity  |
| Mumbai | Jan 10     | Infinity | Feb 1       | Infinity  |

The original belief is preserved rather than overwritten.

#### Querying historical truth

Suppose we want to determine where the customer lived on January 20, based on what was known on January 25.

```sql
SELECT city
FROM dim_customer_bitemporal
WHERE customer_id = 'C001'
  AND valid_from <= TIMESTAMP '2026-01-20'
  AND valid_to > TIMESTAMP '2026-01-20'
  AND system_from <= TIMESTAMP '2026-01-25'
  AND system_to > TIMESTAMP '2026-01-25';
```

Result:

```text
Delhi
```

If we run the same query using February 5 as the system timestamp, the result becomes:

```text
Mumbai
```

#### Bitemporal reporting example

Business question: where did customer C001 live on January 20, 2026?

[data-warehouse-diagram:late-bitemporal-perspectives]

| Knowledge cutoff | Known city for January 20 |
| --- | --- |
| January 25 | Delhi |
| February 1, after the correction publication boundary | Mumbai |
| February 5 | Mumbai |

The original belief remains queryable using the earlier system-time cutoff.

#### Advantages of bitemporal modeling

It allows accurate historical reconstruction, preserves previously known information, supports point-in-time audits, and distinguishes business changes from corrections.

It is also useful for machine learning because historical feature generation may need to use only the information that was actually available at the prediction timestamp, preventing future-information leakage.

#### Disadvantages

Bitemporal models introduce additional storage, more complex temporal queries, more complicated interval maintenance, and higher ETL implementation costs.

Also, a bitemporal dimension alone is not sufficient to reproduce an entire historical report. Late facts, fact corrections, metric definitions, and publication versions must also be preserved where necessary.

I would use bitemporal modeling selectively for business-critical entities rather than applying it to every dimension.

## 13. How would you handle late-arriving data in a streaming architecture?

Consider a Kafka and Spark Structured Streaming pipeline in which customer CDC events and sales events arrive through independent topics.

Separate ingestion paths preserve independent scalability, while reconciliation handles inconsistent arrival order.

A customer transaction can arrive before the related customer CDC event, even if both pipelines are functioning correctly.

#### Option 1: Stream-stream join with event-time watermarks

Buffer both streams for a bounded period and attempt to match events.

For example:

```python
sales = sales_stream.withWatermark("order_timestamp", "30 minutes")
customers = customer_stream.withWatermark(
    "effective_timestamp", "30 minutes"
)
```

A watermark helps Spark manage event-time state and determine when old state may be removed. These two withWatermark calls only annotate the inputs; they do not implement a join or a wall-clock waiting timeout. A bounded [Spark stream-stream join](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#stream-stream-joins) also needs an appropriate event-time range or window condition for state cleanup.

However, a generic stream-stream join is not a complete solution for SCD Type 2 lookups. A customer version could have become effective years before a transaction occurred.

Also, data arriving beyond a watermark may not participate in stateful processing as expected.

Therefore, I would not rely exclusively on watermarks for historical warehouse correctness.

#### Option 2: Micro-batch temporal lookup

Use `foreachBatch` to resolve incoming facts against persisted dimension history.

```python
from pyspark.sql import functions as F

# Persist this identity for the checkpoint/query generation; reuse on restart.
# Allocate a new generation when intentionally creating a new query checkpoint.
QUERY_GENERATION = "sales-query-generation-001"

def process_batch(batch_df, batch_id):
    validated = validate_and_deduplicate_sales(batch_df)
    dimensions = dimension_snapshot_for_batch(
        QUERY_GENERATION, batch_id
    ).alias("d")
    facts = validated.alias("f")

    resolved = (
        facts.join(
            dimensions,
            (F.col("f.customer_id") == F.col("d.customer_id"))
            & (F.col("f.order_timestamp") >= F.col("d.effective_start"))
            & (F.col("f.order_timestamp") < F.col("d.effective_end")),
            "left",
        )
        .select(
            "f.*",
            F.col("f.customer_id").alias("source_customer_id"),
            F.coalesce(F.col("d.customer_sk"), F.lit(-3)).alias("customer_sk"),
            F.when(F.col("d.customer_sk").isNull(), F.lit("PENDING"))
            .otherwise(F.lit("RESOLVED"))
            .alias("resolution_status"),
        )
    )

    # Application function: replay-safe fact writes plus durable repair tracking.
    publish_sales_batch(resolved, QUERY_GENERATION, batch_id)
```

This is an implementation skeleton; validate_and_deduplicate_sales, dimension_snapshot_for_batch and publish_sales_batch are application functions, not built-in Spark APIs. The first rejects invalid identities and conflicting versions, then selects one authoritative complete state per order for this mutable fact model. The second persists a compatible dimension snapshot identity per query generation and batch so retries resolve the same history. The third applies the version-aware sink protocol and durably records unresolved relationships, with atomic deduplication or a recoverable outbox/control protocol. No helper may mark the batch complete before all required effects are durable. Start the callback using writeStream.foreachBatch(process_batch) and a durable checkpoint in the application.

For retries, a micro-batch must produce idempotent results. [Spark foreachBatch](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) provides at-least-once writes by default; a checkpoint alone does not guarantee exactly-once effects in an arbitrary external sink. Scope any batch-ID deduplication by a stable query generation because a new checkpoint can restart batch numbering. Subsequent dimension publications must drive an independent, idempotent attribution correction path.

#### Option 3: Separate correction pipeline

My preferred architecture for large-scale warehouse ingestion would have three independently scalable processing paths:

| Pipeline            | Responsibility                                             |
| ------------------- | ---------------------------------------------------------- |
| Dimension ingestion | Maintain authoritative SCD Type 2 history.                 |
| Fact ingestion      | Load transactions using available dimension versions.      |
| Reconciliation      | Correct unknown keys and historical dimension attribution. |

The dimension pipeline can emit a correction event containing:

```json
{
  "customer_id": "C001",
  "affected_from": "2026-01-15T00:00:00Z",
  "affected_to": "2026-02-01T00:00:00Z",
  "old_customer_sk": 101,
  "new_customer_sk": 104,
  "correction_id": "CORR-1001"
}
```

The reconciliation pipeline consumes this event and identifies affected facts, aggregates, and reporting partitions.

[data-warehouse-diagram:independent-stream-paths]

This avoids repeatedly scanning every fact table for every dimension update.

## 14. How would you implement this in a modern lakehouse or cloud data warehouse?

The fundamental modeling principles remain the same across Redshift, Snowflake, BigQuery, Apache Iceberg, and Delta Lake.

The major differences are in storage organization, mutation costs, indexing, partition pruning, and transactional publication.

| Platform        | Implementation considerations                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| Amazon Redshift | Use staging tables, transactional updates or MERGE, and appropriate sort and distribution strategies. |
| Snowflake       | Use MERGE, incremental processing, and micro-partition pruning.                                       |
| BigQuery        | Use partition-aware MERGE operations and clustering to reduce scanned data.                           |
| Apache Iceberg  | Use compatible engines for MERGE, snapshot-based commits, and file-level maintenance.                 |
| Delta Lake      | Use MERGE, partition pruning, transaction-log-based processing, and compaction.                       |

#### Copy-on-write versus merge-on-read

Suppose a fact table contains 10 billion records, but a historical dimension change requires updating only 10,000 facts.

With a copy-on-write strategy, affected data files may need to be rewritten.

With a merge-on-read strategy, supported table formats and engines can record mutations separately and merge them during reads or later maintenance.

| Characteristic      | Copy-on-write                | Merge-on-read                          |
| ------------------- | ---------------------------- | -------------------------------------- |
| Update latency      | Generally higher             | Generally lower                        |
| Read performance    | Generally simpler and faster | Additional merge overhead              |
| Write amplification | Higher for scattered updates | Often lower initially                  |
| Maintenance         | File rewriting               | Compaction and delete-file maintenance |

I would batch historical corrections by affected partition rather than execute thousands of individual row-level updates.

Another important consideration is that atomic commits to individual lakehouse tables do not automatically provide atomic transactions across dimensions, facts, and aggregate tables.

Where cross-table atomicity is unavailable, use versioned publication, correction manifests, and explicit completion markers to prevent inconsistent reporting. Readers must pin a complete retained input snapshot set or equivalent release identity; a status flag alone cannot reconstruct a previous table state after it has been overwritten.

## 15. How do you prevent duplicate and overlapping historical dimension records?

Late-arriving dimensions can introduce overlapping effective intervals if they are processed incorrectly.

[data-warehouse-diagram:temporal-quality-gates]

#### Problematic dimension

| SK  | Customer | Effective start | Effective end |
| --- | -------- | --------------- | ------------- |
| 101 | C001     | Jan 1           | Feb 1         |
| 102 | C001     | Jan 15          | Mar 1         |

A transaction on January 20 matches both versions.

This can cause a fan-out during the temporal join and inflate the fact table.

#### Check 1: Detect overlapping intervals

```sql
WITH dimension_history AS (
    SELECT
        customer_id,
        customer_sk,
        effective_start,
        effective_end,
        MAX(effective_end) OVER (
            PARTITION BY customer_id
            ORDER BY effective_start, customer_sk
            ROWS BETWEEN UNBOUNDED PRECEDING
                     AND 1 PRECEDING
        ) AS previous_max_end
    FROM dim_customer
)
SELECT *
FROM dimension_history
WHERE previous_max_end > effective_start;
```

Using the maximum previous end timestamp helps detect overlaps even when an interval is completely nested inside an earlier one.

#### Check 2: Detect multiple current records

```sql
SELECT
    customer_id,
    COUNT(*) AS current_records
FROM dim_customer
WHERE is_current = TRUE
GROUP BY customer_id
HAVING COUNT(*) > 1;
```

#### Check 3: Detect invalid intervals

```sql
SELECT *
FROM dim_customer
WHERE effective_start >= effective_end;
```

#### Check 4: Validate fact-to-dimension temporal consistency

```sql
SELECT
    f.order_id,
    f.customer_sk,
    f.order_timestamp
FROM fact_sales f
LEFT JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
WHERE f.customer_sk > 0
  AND (
      d.customer_sk IS NULL
      OR f.order_timestamp < d.effective_start
      OR f.order_timestamp >= d.effective_end
  );
```

This identifies facts pointing to a nonexistent dimension record or a historically incorrect dimension version. Validate non-null business keys and timestamps separately, since SQL null comparisons do not evaluate to TRUE; also enforce surrogate-key uniqueness and consistency of current flags with the chosen open-end convention.

#### Check 5: Detect multiple temporal matches

```sql
SELECT
    f.order_id,
    COUNT(d.customer_sk) AS matched_versions
FROM staging_sales f
LEFT JOIN dim_customer d
    ON f.customer_id = d.customer_id
   AND f.order_timestamp >= d.effective_start
   AND f.order_timestamp < d.effective_end
GROUP BY f.order_id
HAVING COUNT(d.customer_sk) > 1;
```

I would fail or quarantine the affected batch if multiple dimension matches are detected rather than arbitrarily selecting one record with `ROW_NUMBER()`.

Selecting one record might conceal the underlying dimension corruption.

#### Concurrency management

Two jobs processing historical changes for the same customer can both attempt to split the same interval.

Production controls should include deterministic event ordering, transactional updates where supported, serialization of conflicting business-key updates, optimistic concurrency checks, retries with fresh dimension state, and uniqueness validation.

This is especially important in distributed Spark pipelines where multiple workers may process the same business entity.

## 16. How would you monitor late-arriving data in production?

I would build a dedicated data-quality and freshness dashboard for late-arriving facts and dimensions.

#### Important monitoring metrics

| Metric                              | Purpose                                         |
| ----------------------------------- | ----------------------------------------------- |
| Late-arriving fact count            | Number of facts received after the defined SLA. |
| Late-arrival percentage             | Measure overall ingestion reliability.          |
| P50/P95/P99 arrival delay           | Understand the distribution of lateness.        |
| Unresolved dimension count          | Identify incomplete fact relationships.         |
| Unknown dimension percentage        | Measure attribution quality.                    |
| Inferred member count               | Track incomplete dimension records.             |
| Oldest unresolved record            | Detect records stuck in reconciliation.         |
| Historical correction count         | Track retroactive dimension changes.            |
| Overlapping SCD intervals           | Detect dimension integrity problems.            |
| Fact restatement count              | Measure correction impact.                      |
| Aggregate reconciliation difference | Detect inaccurate downstream metrics.           |
| Correction backlog                  | Track unprocessed historical changes.           |

#### Example monitoring dashboard

Illustrative daily ingestion quality:

| Metric | Value | Share of 10 million facts |
| --- | --- | --- |
| Total facts received | 10,000,000 | 100% |
| Late-arriving facts | 25,000 | 0.25% |
| Unresolved dimension relationships | 1,200 | 0.012% |
| Overlapping intervals | 0 | Not a fact-arrival rate |

Late-arriving fact delay distribution:

| Delay | Facts |
| --- | --- |
| Under one hour | 18,000 |
| One to six hours | 4,000 |
| Six to 24 hours | 2,000 |
| One to seven days | 800 |
| Over seven days | 200 |
| Total late facts | 25,000 |

These are illustrative observations, not a measured production dashboard. Define non-overlapping exact bucket boundaries in the metric implementation.

This distribution can help determine appropriate lookback windows, watermark durations, reconciliation schedules, and SLA thresholds.

#### Example alerting policies

| Condition                                 | Example severity |
| ----------------------------------------- | ---------------- |
| Unknown dimension percentage above 1%     | Warning          |
| Unresolved records older than 24 hours    | High             |
| Overlapping SCD intervals detected        | Critical         |
| Source-to-target revenue mismatch         | Critical         |
| Reconciliation job fails                  | High             |
| Historical corrections remain unpublished | High             |

These are illustrative thresholds and should be configured according to the actual business SLA.

## 17. End-to-end production architecture

For an enterprise processing millions or billions of records, I would design the architecture as follows.

Raw data remains replayable, historical dimensions remain authoritative, and correction processing is independently scalable.

[data-warehouse-diagram:late-data-platform]

#### Layer responsibilities

| Layer                | Responsibility                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------- |
| Raw/Bronze           | Preserve original CDC events, source offsets, event timestamps, and ingestion timestamps. |
| Cleansed/Silver      | Deduplicate, validate business keys, and reconstruct source change history.               |
| Dimension processing | Maintain correct SCD Type 2 timelines.                                                    |
| Fact processing      | Perform point-in-time surrogate-key lookups.                                              |
| Reconciliation       | Resolve unknown members and repair historical attribution.                                |
| Curated/Gold         | Publish corrected aggregates and business metrics.                                        |
| Orchestration        | Coordinate dependencies, retries, backfills, and validation.                              |
| Observability        | Monitor completeness, lateness, consistency, and correction SLAs.                         |

#### Production design principles

1. Never discard raw historical events merely because their business dates are old.
2. Never use the current dimension version for historical facts without checking the business requirements.
3. Preserve source business keys to support reconciliation.
4. Separate business effective time from ingestion time.
5. Make all ingestion and correction pipelines idempotent.
6. Reprocess only affected historical intervals and partitions where possible.
7. Validate dimension interval consistency before publishing.
8. Preserve audit history for critical financial and regulatory reports.
9. Coordinate concurrent corrections and downstream publication.
10. Maintain a documented late-arrival and historical-restatement policy.

## 18. Common interview scenario-based follow-up questions

| Scenario                                                  | Recommended solution                                                                               |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Fact arrives before customer dimension                    | Create an inferred member or assign a temporary unknown key.                                       |
| Customer dimension arrives three days later               | Complete the inferred member or reconcile the fact foreign key.                                    |
| Fact arrives six months late                              | Resolve the dimension version using the original business timestamp.                               |
| Historical dimension change arrives late                  | Split or reconstruct the affected SCD Type 2 timeline and restate affected facts.                  |
| Multiple historical changes arrive out of order           | Sort by effective timestamp and authoritative source sequence, then reconstruct history.           |
| Fact references a dimension version that no longer exists | Restore historical context from retained source history or quarantine the unresolved relationship. |
| Two dimension versions overlap                            | Reject or repair the invalid timeline before fact loading.                                         |
| Kafka replays old transactions                            | Deduplicate using stable event identifiers and authoritative source versions.                      |
| Financial reporting period is closed                      | Apply an approved restatement or adjustment policy.                                                |
| Report must show what was known six months ago            | Use bitemporal modeling and historical report versions.                                            |
| Billions of facts require historical correction           | Identify affected business keys and partitions, then perform batched targeted corrections.         |
| Source does not provide an effective timestamp            | Use a documented fallback, flag uncertainty, and avoid claiming unsupported historical accuracy.   |
| Late data arrives beyond the streaming watermark          | Recover from durable raw data through a correction or backfill pipeline.                           |

## 19. Final interview answer

If I were answering this question in a Senior Data Engineer or Data Architect interview, I would summarize it as follows:

> I handle late-arriving facts and dimensions by separating business event time, effective time, and ingestion time.
>
> When a fact arrives before its dimension, I either assign an unknown surrogate key or create an inferred dimension member using the original business key. Once the dimension becomes available, I populate the inferred member or reconcile the affected fact foreign keys.
>
> For late-arriving historical facts, I perform a temporal lookup against the SCD Type 2 dimension using the original event timestamp instead of selecting the current dimension record.
>
> If a historical dimension change arrives late, I identify the affected effective-time interval, split or reconstruct the dimension history, and reassign the fact records whose historical context has changed.
>
> To correct historical reports, I track the impacted partitions and downstream dependencies, rebuild the affected aggregates, and refresh the reporting layer. For financial or regulatory reporting, I preserve the original published information and follow an approved restatement policy, potentially using bitemporal modeling.
>
> From a production perspective, I implement CDC-based ingestion, idempotent upserts, durable raw data, incremental reconciliation, concurrency management, data-quality checks, and monitoring for unresolved relationships and historical inconsistencies.
>
> My objective is to ensure that the warehouse remains historically accurate, auditable, and eventually consistent even when data arrives late or out of order.

## 20. Key concepts to remember

| Concept                 | Fundamental principle                                                      |
| ----------------------- | -------------------------------------------------------------------------- |
| Late-arriving fact      | Process using its original business event time.                            |
| Late-arriving dimension | Preserve the fact and resolve the relationship later.                      |
| Unknown member          | Shared temporary surrogate key.                                            |
| Inferred member         | Dedicated placeholder for a specific business entity.                      |
| Temporal join           | Find the dimension version valid at the event timestamp.                   |
| Retroactive SCD Type 2  | Correct historical effective-time intervals.                               |
| Fact restatement        | Repair historically incorrect fact relationships.                          |
| Bitemporal modeling     | Preserve both historical truth and historical knowledge.                   |
| Watermark               | Bound streaming state or track incremental progress, depending on context. |
| Idempotency             | Reprocessing must not introduce duplicate business effects.                |
| Historical backfill     | Recover missing or corrected data from earlier periods.                    |
| Report restatement      | Republish affected business metrics according to reporting policy.         |

**The most important principle is that the order in which data arrives should not determine the historical truth represented by the data warehouse.** Historical truth should be determined by authoritative business events, effective timestamps, and explicitly defined correction policies.
