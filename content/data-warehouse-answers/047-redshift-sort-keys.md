# What are sort keys in Redshift, and how do they improve query performance?

Sort keys organize data within Redshift slices so zone maps can skip irrelevant blocks; the best design balances scan reduction, joins and maintenance for the actual workload.

## 1. What is a sort key in Redshift?

A **sort key** defines the column or combination of columns according to which Amazon Redshift physically organizes data within its storage blocks on compute node slices.

Unlike traditional relational databases such as PostgreSQL, Redshift does not use traditional B-tree indexes on user tables. Instead, it relies on columnar storage, sort keys, zone maps, compression, and massively parallel processing to optimize analytical queries.

A properly selected sort key helps Redshift avoid reading unnecessary data blocks instead of scanning the entire table.

Sort keys primarily improve:

- Range-based filtering.
- Date and timestamp-based queries.
- Block pruning using zone maps.
- Join performance, particularly when merge joins are possible.
- Certain aggregation and ordering operations.
- Disk I/O efficiency and overall query execution time.

### Distribution key vs. sort key

| Feature                    | Distribution key                       | Sort key                                |
| -------------------------- | -------------------------------------- | --------------------------------------- |
| Primary purpose            | Determines where data is stored        | Determines how data is organized        |
| Operates across            | Compute node slices                    | Data blocks within slices               |
| Main optimization          | Reduces network redistribution         | Reduces unnecessary data scans          |
| Number of columns          | One                                    | One or multiple                         |
| Mechanism                  | Hash-based distribution                | Physical ordering                       |
| Incorrect selection causes | Distribution skew and network overhead | Excessive scanning and sorting overhead |

### Distribution and sorting in Redshift

[data-warehouse-diagram:redshift-distribution-versus-sorting]

For example:

```sql
CREATE TABLE fact_sales (
    sale_id          BIGINT,
    customer_id      BIGINT,
    product_id       BIGINT,
    transaction_date DATE,
    amount           DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
COMPOUND SORTKEY (transaction_date);
```

Here:

- `customer_id` determines which slice receives a record.
- `transaction_date` determines the intended physical ordering of records within each slice.

The two mechanisms work independently but complement each other.

## 2. How do sort keys improve query performance?

Consider a large transaction table containing five years of historical data.

| Parameter              | Value             |
| ---------------------- | ----------------- |
| Total records          | 5 billion         |
| Historical data        | 60 months         |
| Illustrative scan size | 5 TB              |
| Query requirement      | Most recent month |

```sql
SELECT
    SUM(amount)
FROM fact_transactions
WHERE transaction_date >= '2026-11-01'
  AND transaction_date < '2026-12-01';
```

### Scenario A: Without an effective sort key

Transaction dates are scattered across storage blocks.

In the illustrated unsorted layout, broad overlapping block ranges can require reading all candidate blocks.

Because November records are scattered throughout the table, Redshift may need to scan nearly every relevant block.

### Scenario B: With a date sort key

```sql
SORTKEY (transaction_date)
```

With effective date sorting, the block ranges separate historical periods, allowing irrelevant months to be skipped.

Redshift can skip blocks containing dates outside November.

Assuming uniform data volume across all 60 months and effective sorting:

**Ideal scanned data ≈ 5 TB / 60 months ≈ 83.3 GB for one month.**

#### Illustrative scan performance comparison

| Idealized scan comparison | Data read |
| --- | --- |
| Without effective sorting | 5,000 GB |
| One month out of 60 with effective date sorting | 83.3 GB |
| Potential reduction in scanned data | 98.33% |
| Relative data-volume ratio | About 60× less data |

This assumes uniform monthly volume, ideal pruning and identical projected columns. It does not imply a 60× execution-speed improvement.

This is particularly valuable for financial reporting, transaction analytics, event processing, and historical dashboards.

AWS documents a similar example in which filtering a month from five years of date-sorted data can eliminate approximately 98% of blocks from a scan. See the [Redshift sort-key guide](https://docs.aws.amazon.com/redshift/latest/dg/t_Sorting_data.html).

## 3. What are compound and interleaved sort keys?

Redshift supports two explicit sort key types:

1. Compound sort keys.
2. Interleaved sort keys.

It also supports `SORTKEY AUTO`, which delegates the selection of sort keys to automatic table optimization.

### 3.1 Compound sort key

A compound sort key organizes data lexicographically according to the specified column sequence.

The first column receives the highest ordering priority. Subsequent columns determine ordering within groups of identical preceding values.

### Syntax

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_id    BIGINT,
    region_id      INTEGER,
    transaction_ts TIMESTAMP,
    amount         DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
COMPOUND SORTKEY (region_id, transaction_ts);
```

### How data is organized

| Region ID | Transaction timestamp | Transaction ID |
| --------- | --------------------- | -------------- |
| 101       | 2026-01-01 09:00      | 1001           |
| 101       | 2026-01-02 10:00      | 1007           |
| 101       | 2026-02-01 11:00      | 1004           |
| 102       | 2026-01-01 08:00      | 1003           |
| 102       | 2026-01-05 10:00      | 1008           |
| 102       | 2026-02-01 12:00      | 1002           |
| 103       | 2026-01-01 09:00      | 1006           |
| 103       | 2026-02-01 13:00      | 1005           |

The physical organization is:

First ordered by region, then by transaction timestamp within each region.

### Query 1: Filter on the leading sort key

```sql
SELECT SUM(amount)
FROM fact_transactions
WHERE region_id = 101;
```

**Performance: Good**

Redshift can eliminate blocks belonging exclusively to other regions.

### Query 2: Filter on both sort key columns

```sql
SELECT SUM(amount)
FROM fact_transactions
WHERE region_id = 101
  AND transaction_ts >= '2026-01-01'
  AND transaction_ts < '2026-02-01';
```

**Performance: Typically excellent**

Redshift can eliminate irrelevant regions and then skip blocks outside the required timestamp range.

### Query 3: Filter only on the secondary sort key

```sql
SELECT SUM(amount)
FROM fact_transactions
WHERE transaction_ts >= '2026-01-01'
  AND transaction_ts < '2026-02-01';
```

**Performance: Variable, generally less effective**

Because timestamps are sorted independently within each region, Redshift may need to examine multiple date ranges across different region groups.

Zone maps can still eliminate some blocks. A secondary sort key is not necessarily useless without the leading column, but its effectiveness is generally reduced.

Compound sorting is the default explicit sort type and is particularly appropriate for tables that receive regular inserts, updates, and deletes. See [compound sort keys](https://docs.aws.amazon.com/redshift/latest/dg/t_Sorting_data-compound.html).

### 3.2 Interleaved sort key

An interleaved sort key organizes data across multiple dimensions, giving the selected columns approximately equal importance rather than assigning a strict leading-column priority.

### Syntax

```sql
CREATE TABLE fact_transactions_interleaved (
    transaction_id BIGINT,
    customer_id    BIGINT,
    merchant_id    BIGINT,
    region_id      INTEGER,
    product_id     BIGINT,
    amount         DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
INTERLEAVED SORTKEY (
    merchant_id,
    region_id,
    product_id
);
```

This is designed for workloads in which different queries independently filter different columns.

For example:

```sql
-- Query 1
SELECT SUM(amount)
FROM fact_transactions_interleaved
WHERE merchant_id = 1001;

-- Query 2
SELECT SUM(amount)
FROM fact_transactions_interleaved
WHERE region_id = 101;

-- Query 3
SELECT SUM(amount)
FROM fact_transactions_interleaved
WHERE product_id = 5001;

-- Query 4
SELECT SUM(amount)
FROM fact_transactions_interleaved
WHERE merchant_id = 1001
  AND product_id = 5001;
```

Unlike a compound key, the interleaved design does not depend on queries filtering the first sort column.

### Conceptual comparison

[data-warehouse-diagram:redshift-compound-interleaved]

### When is an interleaved sort key useful?

An interleaved sort key can be useful when:

- The table is very large.
- Queries have diverse filtering patterns.
- There is no dominant filtering column.
- Predicates are highly selective.
- The distribution of sort column values is relatively stable.
- The workload is predominantly read-heavy.

### Disadvantages of interleaved sort keys

- More expensive data loading and maintenance.
- Higher vacuum overhead.
- Potential degradation when the distribution of sort column values changes.
- Expensive `VACUUM REINDEX` operations.
- Poor suitability for monotonically increasing columns, such as timestamps and sequential identity values.
- Maximum of eight sort key columns.

There is also a deployment consideration: when migrating a provisioned cluster to Redshift Serverless, tables combining interleaved sorting with `DISTSTYLE KEY` are converted to compound sorting. See the [interleaved sort-key considerations](https://docs.aws.amazon.com/redshift/latest/dg/t_Sorting_data-interleaved.html).

### 3.3 Compound vs. interleaved sort keys

| Feature                         | Compound         | Interleaved                |
| ------------------------------- | ---------------- | -------------------------- |
| Column priority                 | Sequential       | Equal importance           |
| Leading column importance       | High             | No dominant leading column |
| Independent secondary filtering | Less effective   | More effective             |
| Insert-heavy workloads          | Suitable         | Generally less suitable    |
| Timestamp sorting               | Excellent choice | Not recommended            |
| Maintenance overhead            | Lower            | Higher                     |
| Maximum columns                 | 400              | 8                          |
| Reindex requirement             | No               | Sometimes                  |
| Predictable query patterns      | Excellent        | Usually unnecessary        |
| Diverse selective filters       | Moderate         | Potentially excellent      |
| General production preference   | Preferred        | Specialized use cases      |

AWS recommends compound sorting over interleaved sorting for the vast majority of Redshift workloads.

## 4. How does the order of compound sort key columns affect performance?

Column ordering is one of the most important physical design decisions when using compound sorting.

Consider:

```sql
COMPOUND SORTKEY (
    tenant_id,
    transaction_date,
    customer_id
)
```

Redshift logically organizes records according to:

```text
tenant_id
    └── transaction_date
            └── customer_id
```

The ordering determines which query patterns are most likely to benefit from block pruning.

### Query pattern effectiveness

| Filter conditions                          | Expected effectiveness |
| ------------------------------------------ | ---------------------- |
| `tenant_id`                                | High                   |
| `tenant_id, transaction_date`              | Very high              |
| `tenant_id, transaction_date, customer_id` | Very high              |
| `tenant_id, customer_id`                   | Partial                |
| `transaction_date`                         | Variable               |
| `transaction_date, customer_id`            | Variable               |
| `customer_id`                              | Generally weaker       |

The benefit depends on actual selectivity, data cardinality, correlation between columns, table size, and the distribution of values within blocks.

### Example: Multi-tenant financial data warehouse

Suppose a transaction table has:

| Parameter       | Value      |
| --------------- | ---------- |
| Records         | 10 billion |
| Tenants         | 500        |
| Historical data | 5 years    |
| Customers       | 50 million |

The workload consists of:

| Initial query pattern | Share |
| --- | --- |
| Tenant-specific date reporting | 70% |
| Cross-tenant date reporting | 20% |
| Customer lookup | 10% |

A reasonable sort key would be:

```sql
COMPOUND SORTKEY (
    tenant_id,
    transaction_date
)
```

This optimizes the dominant query pattern:

```sql
SELECT
    transaction_date,
    SUM(amount)
FROM fact_transactions
WHERE tenant_id = 100
  AND transaction_date >= '2026-11-01'
  AND transaction_date < '2026-12-01'
GROUP BY transaction_date;
```

However, suppose the workload changes to:

| Query pattern                | Percentage |
| ---------------------------- | ---------- |
| Cross-tenant daily reporting | 80%        |
| Tenant-specific reporting    | 15%        |
| Customer lookup              | 5%         |

Then the better candidate might be:

```sql
COMPOUND SORTKEY (
    transaction_date,
    tenant_id
)
```

The same columns appear in both designs, but the physical organization and query performance can be significantly different.

### Compound sort key comparison

| Candidate key | Strong leading-prefix access |
| --- | --- |
| tenant_id, transaction_date | A tenant, or a tenant within a date range |
| transaction_date, tenant_id | A date range across tenants, followed by tenant filtering |

In a simplified 16-candidate prefix model, a tenant-and-month predicate might leave one candidate (about 94% eliminated). This is a teaching model, not a measured physical zone-map calculation; secondary-column ranges can enable additional pruning.

### How should cardinality influence column ordering?

Consider:

| Column             | Distinct values |
| ------------------ | --------------- |
| `region_id`        | 10              |
| `tenant_id`        | 500             |
| `transaction_date` | 1,825           |
| `customer_id`      | 50 million      |
| `transaction_id`   | 10 billion      |

A lower-cardinality leading column can create large groups within which subsequent columns remain meaningfully ordered.

For example:

```sql
SORTKEY (region_id, transaction_date)
```

However, placing an almost unique transaction ID first:

```sql
SORTKEY (transaction_id, transaction_date)
```

means that the secondary date column contributes little additional ordering because almost every transaction ID is different.

AWS guidance recommends considering ascending cardinality when designing compound keys. However, I would not apply this rule blindly. The dominant filtering patterns and query selectivity should drive the final decision.

**Production rule:** Prioritize query access patterns first, then consider cardinality, selectivity, column correlation, ingestion patterns, and maintenance costs.

## 5. How do zone maps work with sort keys?

Zone maps are one of the primary reasons Redshift benefits from physically sorted data.

Redshift stores columnar data in blocks, typically 1 MB each. It maintains metadata about the minimum and maximum column values contained in these blocks.

This metadata allows the query engine to determine whether a block could contain matching records without reading its complete contents.

### Example: Date-sorted transaction table

```sql
SORTKEY (transaction_date)
```

Suppose the transaction date column contains the following blocks:

| Block | Minimum date | Maximum date |
| ----- | ------------ | ------------ |
| 1     | January 1    | January 31   |
| 2     | February 1   | February 28  |
| 3     | March 1      | March 31     |
| 4     | April 1      | April 30     |
| 5     | May 1        | May 31       |
| 6     | June 1       | June 30      |

Execute:

```sql
SELECT SUM(amount)
FROM fact_transactions
WHERE transaction_date >= '2026-03-10'
  AND transaction_date < '2026-04-15';
```

Redshift compares the predicate against block metadata.

[data-warehouse-diagram:redshift-zone-map-range]

### How does Redshift determine whether to skip a block?

For a query with an inclusive lower boundary `L` and exclusive upper boundary `U`, a block can be skipped when:

**BlockMax < L**

or:

**BlockMin ≥ U**

Otherwise, the block may contain matching records and must be examined.

### What if the data is not sorted?

Suppose each block contains randomly distributed transaction dates.

| Block | Minimum date | Maximum date |
| ----- | ------------ | ------------ |
| 1     | January 1    | June 30      |
| 2     | January 3    | June 29      |
| 3     | January 1    | June 28      |
| 4     | January 5    | June 30      |

Every block overlaps the query's date range. Consequently, the zone maps cannot eliminate any of these blocks.

**Zone maps exist independently of sort keys. Sort keys make zone maps more effective by organizing similar values together and reducing block-level value ranges.**

### Why is this different from a B-tree index?

| Feature                  | Zone map                    | B-tree index                  |
| ------------------------ | --------------------------- | ----------------------------- |
| Metadata granularity     | Storage block               | Indexed key and row reference |
| Primary purpose          | Eliminate irrelevant blocks | Locate matching records       |
| Point lookup             | Less efficient              | Highly efficient              |
| Analytical range scans   | Highly suitable             | Workload dependent            |
| Separate index structure | No traditional index        | Yes                           |
| Maintenance overhead     | Relatively low              | Additional index maintenance  |

Zone maps are particularly suitable for analytical workloads that process large numbers of records rather than individual row lookups.

### Production consideration: Avoid functions on sort key columns

An inefficient query pattern is:

```sql
SELECT SUM(amount)
FROM fact_transactions
WHERE DATE(transaction_ts) = '2026-11-01';
```

A more pruning-friendly version is:

```sql
SELECT SUM(amount)
FROM fact_transactions
WHERE transaction_ts >= TIMESTAMP '2026-11-01 00:00:00'
  AND transaction_ts <  TIMESTAMP '2026-11-02 00:00:00';
```

Other potentially inefficient predicates include:

```sql
WHERE EXTRACT(YEAR FROM transaction_ts) = 2026
```

```sql
WHERE TO_CHAR(transaction_ts, 'YYYY-MM') = '2026-11'
```

```sql
WHERE CAST(customer_id AS VARCHAR) = '1001'
```

Functions and casts on stored columns can make block pruning less effective, although the optimizer may simplify certain expressions.

Prefer direct comparisons using compatible data types and half-open timestamp ranges.

## 6. When would you choose a timestamp as the sort key?

A timestamp is an excellent leading compound sort key when the workload predominantly accesses recent or time-bound data.

### Suitable use cases

| Use case               | Candidate sort key |
| ---------------------- | ------------------ |
| Financial transactions | `transaction_ts`   |
| Application logs       | `event_ts`         |
| IoT sensor data        | `reading_ts`       |
| Clickstream analytics  | `event_ts`         |
| Orders and sales       | `order_ts`         |
| Audit logs             | `audit_ts`         |
| Payment processing     | `payment_ts`       |
| Historical snapshots   | `snapshot_date`    |

### Example: Financial transaction warehouse

```sql
CREATE TABLE fact_payments (
    payment_id     BIGINT,
    customer_id    BIGINT,
    merchant_id    BIGINT,
    payment_ts     TIMESTAMP,
    payment_amount DECIMAL(18,2),
    payment_status VARCHAR(20)
)
DISTSTYLE KEY
DISTKEY (customer_id)
COMPOUND SORTKEY (payment_ts);
```

Typical analytical queries include:

```sql
-- Daily payment volume
SELECT COUNT(*), SUM(payment_amount)
FROM fact_payments
WHERE payment_ts >= CURRENT_DATE
  AND payment_ts < DATEADD(day, 1, CURRENT_DATE);
```

```sql
-- Last seven days
SELECT
    merchant_id,
    SUM(payment_amount)
FROM fact_payments
WHERE payment_ts >= DATEADD(day, -7, GETDATE())
GROUP BY merchant_id;
```

```sql
-- Monthly reconciliation
SELECT
    payment_status,
    COUNT(*),
    SUM(payment_amount)
FROM fact_payments
WHERE payment_ts >= '2026-11-01'
  AND payment_ts < '2026-12-01'
GROUP BY payment_status;
```

All these queries benefit from timestamp-based data pruning.

### Advantages of a timestamp sort key

**A. Recent-data optimization**

Many dashboards primarily query the previous 24 hours, seven days, 30 days, or current financial quarter.

A timestamp-based organization avoids scanning years of irrelevant history.

**B. Reduced vacuum overhead**

When records arrive chronologically, newly loaded data naturally follows existing timestamp ranges.

```text
Existing data: January → February → March
Incoming data: April → May
```

There is little or no overlap between old and new sort key ranges, reducing the amount of data that must be reorganized.

**C. Efficient historical reporting**

Financial statements, time-series analysis, reconciliation, cohort analysis, and period-over-period comparisons commonly depend on time filters.

AWS explicitly recommends a timestamp as the leading sort column when recent data is accessed most often.

### Event timestamp vs. ingestion timestamp

An enterprise warehouse commonly contains multiple timestamps:

```text
event_ts       TIMESTAMP,
ingestion_ts   TIMESTAMP,
last_update_ts TIMESTAMP
```

These columns have different meanings.

| Timestamp        | Meaning                               | Typical purpose                               |
| ---------------- | ------------------------------------- | --------------------------------------------- |
| `event_ts`       | When the business event occurred      | Business reporting                            |
| `ingestion_ts`   | When the warehouse received the event | Pipeline monitoring and incremental ingestion |
| `last_update_ts` | When the source record was modified   | CDC and change processing                     |

If users predominantly query business event time, choose:

```sql
SORTKEY (event_ts)
```

If the table primarily supports ingestion monitoring and processing incoming batches, consider:

```sql
SORTKEY (ingestion_ts)
```

Event timestamps can lead to more maintenance when there are late-arriving events, whereas ingestion timestamps are generally more naturally ordered.

Do not select ingestion time solely to reduce vacuum overhead if business queries primarily filter event time.

### DATE vs. TIMESTAMP as a sort key

| Factor                         | DATE                         | TIMESTAMP                  |
| ------------------------------ | ---------------------------- | -------------------------- |
| Precision                      | Day                          | Subsecond                  |
| Cardinality                    | Lower                        | Higher                     |
| Daily reports                  | Excellent                    | Excellent                  |
| Hourly reports                 | Limited pruning within a day | Better pruning potential   |
| Storage type size              | 4 bytes                      | 8 bytes                    |
| Secondary sort column grouping | Larger groups                | Potentially smaller groups |

If reports primarily operate at daily granularity, the following may be useful:

```sql
SORTKEY (transaction_date, tenant_id)
```

For hourly or minute-level analysis:

```sql
SORTKEY (transaction_ts)
```

### When should you avoid a timestamp as the leading sort key?

A timestamp may not be the best choice when:

- Queries predominantly perform customer-specific lookups without date filters.
- The dominant workload joins large tables on a different column.
- Historical records are frequently updated or backfilled.
- The timestamp does not meaningfully restrict the scanned dataset.
- Tenant-level filtering is substantially more important.

Also, monotonically increasing timestamps are specifically discouraged as interleaved sort columns.

## 7. Can a column be both a distribution key and a sort key?

**Yes. A Redshift column can simultaneously be the distribution key and the sort key.**

This can be especially useful when frequently joining two large tables.

### Example: Customers and transactions

```sql
CREATE TABLE dim_customer (
    customer_id BIGINT,
    name        VARCHAR(100),
    region      VARCHAR(50)
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (customer_id);
```

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    customer_id    BIGINT,
    transaction_ts TIMESTAMP,
    amount         DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
COMPOUND SORTKEY (
    customer_id,
    transaction_ts
);
```

Execute:

```sql
SELECT
    c.region,
    SUM(t.amount)
FROM fact_transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
GROUP BY c.region;
```

### Benefit 1: Colocated join

Both tables distribute records using `customer_id`.

Corresponding customer records and transaction records are placed on the same slice, allowing local joins without redistributing rows for this join.

### Benefit 2: Merge join optimization

Both tables are also organized by `customer_id`.

Redshift may use a merge join because the input records are already appropriately ordered.

#### Colocated merge join

[data-warehouse-diagram:redshift-colocated-merge-join]

### Execution plan

```sql
EXPLAIN
SELECT
    c.region,
    SUM(t.amount)
FROM fact_transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
GROUP BY c.region;
```

A possible execution plan might contain:

```text
XN HashAggregate
    -> XN Merge Join DS_DIST_NONE
        Merge Cond:
            t.customer_id = c.customer_id

        -> XN Seq Scan on fact_transactions t
        -> XN Seq Scan on dim_customer c
```

Here:

| Execution plan indicator | Meaning                                                |
| ------------------------ | ------------------------------------------------------ |
| `Merge Join`             | Merge-based join strategy                              |
| `DS_DIST_NONE`           | No redistribution required for the join                |
| `Seq Scan`               | Table scan, which may still benefit from block pruning |
| `HashAggregate`          | Aggregation using a hash-based structure               |

A sequential scan in Redshift does not necessarily mean that every physical block was read.

### Conditions for a merge join

A merge join is generally feasible when:

- The join columns are distribution keys for both tables.
- Both tables are appropriately sorted on the join columns.
- The data is sufficiently sorted.
- The join type supports merge execution.
- The optimizer considers the strategy cost-effective.

AWS documents a requirement of less than 20% unsorted rows in the joining tables for this traditional Redshift merge join strategy. See the [Redshift merge-join conditions](https://docs.aws.amazon.com/redshift/latest/dg/c-the-query-plan.html).

A merge join is not guaranteed simply because both columns are declared as sort and distribution keys.

### Merge join vs. hash join

| Factor                  | Merge join         | Hash join          |
| ----------------------- | ------------------ | ------------------ |
| Presorted data          | Beneficial         | Not required       |
| Hash table construction | Not required       | Required           |
| Memory pressure         | Often lower        | Can be significant |
| Large presorted inputs  | Highly suitable    | Suitable           |
| Small dimension tables  | Not always optimal | Often efficient    |
| Potential disk spilling | Possible           | Possible           |

### Important trade-off

Consider two alternatives:

```sql
-- Design A: Join-oriented
DISTKEY (customer_id)
SORTKEY (customer_id, transaction_ts)
```

```sql
-- Design B: Time-filter-oriented
DISTKEY (customer_id)
SORTKEY (transaction_ts, customer_id)
```

Design A favors customer filtering and joins. Design B favors date-range scans.

If 90% of analytical queries scan only the most recent day, Design B might provide much greater overall performance, even if the joins use a hash join instead of a merge join.

**Do not sacrifice substantial scan reduction merely to obtain a merge join. Optimize the complete workload rather than a single execution operator.**

## 8. How are newly inserted records maintained in sorted order?

Redshift does not necessarily insert every new record directly into its final globally sorted position within a slice.

Doing so would be expensive for a large columnar warehouse.

Instead, Redshift uses loading optimizations, sorted and unsorted regions, automatic background sorting, and vacuum operations.

### 8.1 Initial table load

When an empty table is loaded, Redshift organizes the initial data according to the defined sort key.

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    transaction_ts TIMESTAMP,
    customer_id    BIGINT,
    amount         DECIMAL(18,2)
)
DISTKEY (customer_id)
SORTKEY (transaction_ts);
```

Load data from S3:

```text
COPY fact_transactions
FROM 's3://warehouse-data/transactions/initial/'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftRole'
FORMAT AS PARQUET;
```

Conceptually, the initial table contains sorted records.

```text
January → February → March → April
```

### 8.2 Subsequent chronological inserts

Suppose new data belongs to May.

```sql
INSERT INTO fact_transactions
SELECT
    transaction_id,
    transaction_ts,
    customer_id,
    amount
FROM staging_transactions;
```

If the incoming sort key ranges follow the existing ranges, Redshift can maintain the sorted organization more efficiently.

```text
January → February → March → April → May
```

Depending on the load method, batch size, and internal optimizations, a separate maintenance operation may not be required.

### 8.3 Late-arriving records

Suppose the table contains January through May data, but a delayed batch includes February and March transactions.

#### Late-arriving data and sorting

[data-warehouse-diagram:redshift-late-arrival-sorting]

Late-arriving records may initially be stored outside the existing sorted region.

The records are still available to queries and transactionally visible after commit. However, block pruning and merge join performance can deteriorate until the physical organization is restored.

### 8.4 What happens during UPDATE, DELETE, and MERGE?

An update in Redshift generally creates a new row version while marking the older version for deletion.

For example:

```sql
UPDATE fact_transactions
SET amount = 1500
WHERE transaction_id = 1001;
```

This can create:

```text
Old row version → marked for deletion
New row version → written to storage
```

A `DELETE` marks records for deletion, while a `MERGE` can perform inserts, updates, and deletes depending on its clauses.

Over time, frequent modifications can create:

- Dead or deleted row versions.
- Unsorted data.
- Increased storage usage.
- Less effective zone maps.
- More expensive scans.

This is why heavily updated CDC tables require different maintenance considerations from append-only historical fact tables.

## 9. What is VACUUM in Redshift?

The `VACUUM` command helps maintain physical data organization and reclaim space occupied by deleted row versions.

Conceptually, a sorting vacuum performs two stages:

| Sorting vacuum stage | Illustrative records |
| --- | --- |
| Sort the incoming region | 40, 10, 30, 20 → 10, 20, 30, 40 |
| Existing sorted region | 5, 15, 25, 35 |
| Merge sorted regions | 5, 10, 15, 20, 25, 30, 35, 40 |

### Types of VACUUM operations

| Operation            | Purpose                                                                           |
| -------------------- | --------------------------------------------------------------------------------- |
| `VACUUM FULL`        | Sort records and reclaim deleted-row space                                        |
| `VACUUM SORT ONLY`   | Restore sort order                                                                |
| `VACUUM DELETE ONLY` | Reclaim space from deleted rows                                                   |
| `VACUUM REINDEX`     | Reanalyze interleaved key distribution and perform vacuum                         |
| `VACUUM RECLUSTER`   | Sort unsorted portions without fully merging them into the existing sorted region |

### Examples

```sql
VACUUM FULL fact_transactions;
```

```sql
VACUUM SORT ONLY fact_transactions;
```

```sql
VACUUM DELETE ONLY fact_transactions;
```

For an interleaved table:

```sql
VACUUM REINDEX fact_transactions_interleaved;
```

For a large, frequently ingested table where queries mostly access recent data:

```sql
VACUUM RECLUSTER fact_transactions;
```

`VACUUM RECLUSTER` has restrictions, including lack of support for interleaved sort keys and tables using ALL distribution.

### VACUUM sorting threshold

By default, Redshift's standard vacuum sorting operations can skip sorting when at least 95% of the table is already sorted.

You can request a different threshold:

```sql
VACUUM SORT ONLY fact_transactions
TO 100 PERCENT;
```

However, forcing complete sorting is not always necessary and may consume substantial compute and I/O resources.

### Does Redshift automatically maintain sorted data?

Yes. Modern Redshift performs automatic background sorting and automatic deletion vacuum operations.

Consequently, manual vacuuming is not required after every data load.

You should consider a manual vacuum when a large backfill has completed, automatic maintenance is not keeping up with ingestion, important queries experience degraded pruning, or a heavily modified table requires maintenance before a critical reporting cycle.

Vacuuming can compete with production workloads for resources, and some DDL operations can be blocked while vacuum is operating on the table. See the [VACUUM reference](https://docs.aws.amazon.com/redshift/latest/dg/r_VACUUM_command.html).

## 10. How do you monitor sort key effectiveness in production?

Choosing a sort key is not a one-time exercise. As data grows and query patterns change, the physical design should be periodically evaluated.

### 10.1 Inspect table health using SVV_TABLE_INFO

```sql
SELECT
    "schema",
    "table",
    size,
    diststyle,
    sortkey1,
    sortkey_num,
    unsorted,
    stats_off,
    skew_rows,
    vacuum_sort_benefit
FROM svv_table_info
ORDER BY vacuum_sort_benefit DESC;
```

An illustrative result:

| Table             | Unsorted % | Stats off % | Vacuum benefit % |
| ----------------- | ---------- | ----------- | ---------------- |
| fact_transactions | 38         | 12          | 45               |
| fact_payments     | 8          | 5           | 3                |
| fact_orders       | 18         | 8           | 20               |
| dim_customer      | 2          | 1           | 0                |
| fact_events       | 42         | 15          | 2                |

### Understanding important metrics

| Metric                | Meaning                                                     |
| --------------------- | ----------------------------------------------------------- |
| `sortkey1`            | Leading sort key column                                     |
| `sortkey_num`         | Number of sort key columns                                  |
| `unsorted`            | Percentage of unsorted rows                                 |
| `stats_off`           | Degree to which statistics are outdated                     |
| `skew_rows`           | Row distribution imbalance                                  |
| `vacuum_sort_benefit` | Estimated maximum scan performance improvement from sorting |

`vacuum_sort_benefit` is particularly useful because the unsorted percentage alone does not tell you whether vacuuming will meaningfully improve real workloads.

For example, `fact_events` is 42% unsorted but has only an estimated 2% vacuum sorting benefit. Meanwhile, `fact_transactions` has an estimated 45% benefit.

I would prioritize the second table's maintenance rather than automatically vacuuming the most unsorted table first.

### 10.2 Inspect query execution metrics

```sql
SELECT
    query_id,
    table_name,
    step_name,
    is_rrscan,
    input_rows,
    output_rows,
    input_bytes,
    output_bytes,
    blocks_read,
    local_read_io,
    remote_read_io
FROM sys_query_detail
WHERE query_id = 123456
  AND step_name = 'scan';
```

Important indicators include:

- Number of blocks read.
- Whether a range-restricted scan was used.
- Number of input and output records.
- Local and remote storage reads.
- Scan processing duration.

The SYS monitoring views are useful for monitoring modern Redshift deployments, including Serverless and provisioned workloads. See [SYS_QUERY_DETAIL](https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_DETAIL.html).

### 10.3 Monitor interleaved sort key skew

```sql
SELECT *
FROM svv_interleaved_columns
ORDER BY interleaved_skew DESC;
```

The distribution of interleaved sort column values may change over time.

If the interleaving strategy becomes ineffective, consider:

```sql
VACUUM REINDEX fact_transactions_interleaved;
```

Do not run this frequently without evidence because it requires additional analysis and sorting work.

### 10.4 Update optimizer statistics

After significant data modifications, statistics may need refreshing:

```sql
ANALYZE fact_transactions;
```

Or:

```sql
ANALYZE fact_transactions PREDICATE COLUMNS;
```

These two operations solve different problems.

| Operation | Problem addressed                              |
| --------- | ---------------------------------------------- |
| VACUUM    | Physical ordering and deleted-row storage      |
| ANALYZE   | Optimizer statistics and cardinality estimates |

A perfectly sorted table can still produce a poor execution plan if the optimizer has inaccurate statistics.

## 11. What is SORTKEY AUTO in Amazon Redshift?

Automatic table optimization allows Redshift to determine appropriate sort and distribution keys based on observed workloads.

### Create a table using automatic optimization

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    tenant_id      BIGINT,
    customer_id    BIGINT,
    transaction_ts TIMESTAMP,
    amount         DECIMAL(18,2)
)
DISTSTYLE AUTO
SORTKEY AUTO
ENCODE AUTO;
```

Redshift may initially create the table without an explicit sort key. As sufficient workload evidence becomes available, it can select a more appropriate physical design.

Conceptually: enable SORTKEY AUTO → observe representative queries → evaluate scan behavior → select a beneficial design → apply and monitor eligible optimization.

### Enable AUTO for an existing table

```sql
ALTER TABLE fact_transactions
ALTER SORTKEY AUTO;
```

### Monitor recommendations

```sql
SELECT *
FROM svv_alter_table_recommendations;
```

Review automatic optimization actions:

```sql
SELECT *
FROM svl_auto_worker_action;
```

### When would you choose AUTO?

AUTO is suitable when query patterns are not yet established, a platform contains hundreds of tables, workloads frequently change, or manual physical design is becoming operationally expensive.

An explicit sort key can be preferable when a critical table has a well-understood access pattern, strict performance requirements, and benchmark evidence supporting a particular design.

AWS recommends automatic sort key selection as a general starting point for new tables.

## 12. How do you change the sort key of an existing table?

Suppose an existing table is defined as:

```sql
SORTKEY (customer_id)
```

However, monitoring shows that most queries filter by transaction date.

You can change its physical design:

```sql
ALTER TABLE fact_transactions
ALTER SORTKEY (
    transaction_ts,
    customer_id
);
```

Remove the explicit sort key:

```sql
ALTER TABLE fact_transactions
ALTER SORTKEY NONE;
```

Or delegate the decision to Redshift:

```sql
ALTER TABLE fact_transactions
ALTER SORTKEY AUTO;
```

### Production migration considerations

Changing the sort key of a multi-terabyte table is potentially expensive because it can involve reorganizing stored data.

For critical production tables, another option is to create a replacement table with the required physical design.

```sql
CREATE TABLE fact_transactions_v2 (
    transaction_id BIGINT,
    tenant_id      BIGINT,
    customer_id    BIGINT,
    transaction_ts TIMESTAMP,
    amount         DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY (customer_id)
SORTKEY (transaction_ts, tenant_id);
```

Copy the historical data:

```sql
INSERT INTO fact_transactions_v2
SELECT
    transaction_id,
    tenant_id,
    customer_id,
    transaction_ts,
    amount
FROM fact_transactions;
```

Then perform the following migration workflow:

1. Capture a consistent historical baseline and CDC position.
2. Populate the replacement table.
3. Apply changes that arrived during the historical copy.
4. Validate record counts, financial totals, duplicates, and data completeness.
5. Benchmark representative production queries.
6. Recreate required permissions, dependencies, policies, and metadata.
7. Coordinate a controlled cutover with ingestion and reporting workloads.
8. Retain the old table temporarily for rollback.

A simple table rename alone should not be assumed to preserve every downstream dependency. Views, grants, security policies, and ingestion processes must be evaluated separately.

## 13. Real-world enterprise data warehouse design example

Consider a multi-tenant financial data warehouse containing transactions, payments, customers, accounts, and general ledger records.

### System requirements

| Parameter            | Illustrative scale            |
| -------------------- | ----------------------------- |
| Total warehouse size | 50 TB                         |
| Transactions per day | 100 million                   |
| Historical retention | 7 years                       |
| Tenants              | 500                           |
| Largest fact tables  | Billions of records           |
| Ingestion            | CDC and micro-batch           |
| Reporting            | Daily, monthly, quarterly     |
| Consumers            | Finance, operations, risk, BI |

### Recommended candidate table designs

| Table                   | Distribution key/style  | Sort key                    |
| ----------------------- | ----------------------- | --------------------------- |
| `fact_transactions`     | `customer_id`           | `transaction_ts, tenant_id` |
| `fact_payments`         | `customer_id`           | `payment_ts, tenant_id`     |
| `fact_ledger`           | `account_id`            | `posting_date, account_id`  |
| `fact_account_snapshot` | `account_id`            | `snapshot_date, tenant_id`  |
| `dim_customer`          | `customer_id`           | `customer_id`               |
| `dim_account`           | `account_id`            | `account_id`                |
| `dim_date`              | ALL                     | `calendar_date`             |
| `dim_currency`          | ALL                     | AUTO or no explicit key     |
| `audit_events`          | AUTO                    | `event_ts`                  |
| `staging_cdc`           | AUTO or target join key | AUTO or no explicit key     |

These are candidate designs, not universally optimal configurations. They assume that recent-date reporting dominates and the specified distribution keys are reasonably balanced.

### Example implementation

```sql
CREATE TABLE fact_transactions (
    transaction_id BIGINT,
    tenant_id      BIGINT,
    customer_id    BIGINT,
    account_id     BIGINT,
    transaction_ts TIMESTAMP,
    transaction_dt DATE,
    amount         DECIMAL(18,2),
    currency_code  VARCHAR(3),
    status         VARCHAR(20),
    ingestion_ts   TIMESTAMP
)
DISTSTYLE KEY
DISTKEY (customer_id)
COMPOUND SORTKEY (
    transaction_dt,
    tenant_id
)
ENCODE AUTO;
```

A monthly tenant-specific financial query:

```sql
SELECT
    tenant_id,
    currency_code,
    COUNT(*) AS transaction_count,
    SUM(amount) AS total_amount
FROM fact_transactions
WHERE transaction_dt >= '2026-11-01'
  AND transaction_dt < '2026-12-01'
  AND tenant_id = 101
  AND status = 'COMPLETED'
GROUP BY
    tenant_id,
    currency_code;
```

The design supports time-range block pruning, tenant-specific filtering, parallel processing across slices, compression, and colocated customer joins.

## 14. How would you benchmark different sort key designs?

Suppose you need to choose between:

```sql
-- Design A
SORTKEY (transaction_date, tenant_id)
```

```sql
-- Design B
SORTKEY (tenant_id, transaction_date)
```

```sql
-- Design C
SORTKEY (customer_id, transaction_date)
```

```sql
-- Design D
SORTKEY AUTO
```

I would create equivalent test tables containing the same representative data, keeping distribution styles and compression comparable where possible.

Disable result caching in the benchmarking session:

```sql
SET enable_result_cache_for_session TO off;
```

Run representative queries repeatedly under comparable resource and concurrency conditions.

### Illustrative benchmark results

The following comparison uses hypothetical workload frequencies and illustrative aggregate timings. These are not measured Redshift benchmark results.

| Query pattern    | Workload frequency |
| ---------------- | ------------------ |
| Daily report     | 50%                |
| Tenant report    | 30%                |
| Customer history | 10%                |
| Monthly report   | 10%                |

The weighted average query execution time is:

**Weighted mean execution time = sum of (normalized query frequency × measured query time).**

Each query time is weighted by its relative workload frequency.

### Workload-weighted sort key comparison

| Candidate sort design | Illustrative workload-weighted mean |
| --- | --- |
| Date first | 5.20 seconds |
| Tenant first | 10.40 seconds |
| Customer first | 25.90 seconds |

Date first is preferred for the illustrated workload mix. Recalculate using measured per-query times and normalized query frequencies when the workload changes. These supplied example averages are illustrative, not a live benchmark.

In production, I would measure not just average execution time, but also P95 latency, bytes scanned, network redistribution, memory utilization, disk spilling, vacuum overhead, ingestion throughput, and overall resource consumption.

For `SORTKEY AUTO`, allow sufficient representative workload history for automatic optimization to make a meaningful decision before comparing it with manually configured designs.

## 15. Common sort key design mistakes

| Mistake                                             | Consequence                                           | Solution                                          |
| --------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------- |
| Choosing a random column                            | Poor block pruning                                    | Analyze actual filter patterns                    |
| Always selecting the primary key                    | Optimizes potentially irrelevant lookups              | Prioritize analytical access patterns             |
| Using too many sort columns                         | Limited additional benefit and unnecessary complexity | Keep the key focused                              |
| Incorrect compound column order                     | Weak pruning for dominant queries                     | Prioritize effective leading columns              |
| Using timestamps in interleaved keys                | Degrading sort distribution                           | Use compound sorting                              |
| Applying functions on sort columns                  | Reduced pruning potential                             | Use direct range predicates                       |
| Ignoring late-arriving data                         | Growing unsorted region                               | Monitor and maintain physical ordering            |
| Vacuuming after every load                          | Unnecessary resource contention                       | Use automatic maintenance and measured benefits   |
| Ignoring optimizer statistics                       | Suboptimal execution plans                            | Monitor statistics and run ANALYZE when necessary |
| Assuming sort keys guarantee result ordering        | Incorrect application behavior                        | Use an explicit `ORDER BY`                        |
| Choosing the same distribution and sort key blindly | Sacrifices scan performance                           | Evaluate joins and filtering together             |

One particularly important point is that a sort key does **not** guarantee the order in which query results are returned.

```sql
SELECT *
FROM fact_transactions;
```

Even when the table has `SORTKEY(transaction_ts)`, parallel execution across slices can return rows in an unspecified order.

To guarantee output ordering:

```sql
SELECT *
FROM fact_transactions
ORDER BY transaction_ts;
```

## 16. How would I choose a sort key as a senior data engineer?

### Sort key selection framework

[data-warehouse-diagram:redshift-sort-key-selection]

The most important principle is to balance four objectives:

| Objective                  | Optimization                            |
| -------------------------- | --------------------------------------- |
| Minimize data scanned      | Effective sort keys and zone maps       |
| Minimize network traffic   | Appropriate distribution keys           |
| Minimize query computation | Efficient joins and aggregations        |
| Minimize maintenance cost  | Suitable ingestion and sorting strategy |

A good physical design balances all four rather than optimizing one in isolation.

## 17. Interview-ready answer

Sort keys in Amazon Redshift define the physical organization of data within compute node slices. They improve analytical query performance primarily by making zone maps more effective, allowing Redshift to skip storage blocks whose minimum and maximum values fall outside the query predicate.

Redshift supports compound and interleaved sort keys. Compound sort keys organize data according to the specified column sequence, making the leading column particularly important. Interleaved sort keys distribute ordering importance across multiple columns, making them useful for diverse, highly selective filtering patterns, but they introduce greater maintenance overhead.

For time-series and append-heavy fact tables, I generally prefer a timestamp-based compound sort key because analytical queries commonly access recent data, and chronological ingestion naturally reduces sorting overhead.

A column can be both a distribution key and a sort key. When two large tables are distributed and appropriately sorted on the same join column, Redshift may perform a colocated merge join, reducing network redistribution and sorting costs.

Newly inserted and updated records can create an unsorted region. Redshift maintains data organization through optimized loading, automatic background sorting, and manual vacuum operations when necessary.

In production, I select sort keys using representative query patterns, predicate selectivity, cardinality, ingestion behavior, and maintenance costs. I validate the design using `EXPLAIN`, `SVV_TABLE_INFO`, `SYS_QUERY_DETAIL`, block scan metrics, and workload benchmarks. For workloads without a clearly established access pattern, I consider `SORTKEY AUTO`.

**The fundamental distinction is that distribution keys determine where data resides, whereas sort keys determine how efficiently that data can be accessed.**
