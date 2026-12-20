# What are the different types of fact tables and measures?

Fact tables are the central components of dimensional data modeling. They store measurable business events, observations, states, or relationships and connect to dimension tables through foreign keys.

For example, in a banking data warehouse:

- Customer, Account, Branch, Product and Date are dimensions.
- Transaction amount, account balance, interest earned and loan outstanding amount are measures.
- Transactions, daily account balances and loan application lifecycles can be represented by different types of fact tables.

The most important decision when designing a fact table is **defining its grain**.

The grain specifies exactly what one row in the fact table represents. Every dimension and measure in that table must be consistent with that grain. The dated examples below are illustrative and independent; their opening balances and transactions are not one shared ledger dataset. SQL and constraint syntax must be adapted to the selected engine.

## 1. Different types of fact tables

There are four commonly used types of fact tables.

[data-warehouse-diagram:fact-type-overview]

| Fact table type       | Grain                    | Loading pattern                    | Example                    |
| --------------------- | ------------------------ | ---------------------------------- | -------------------------- |
| Transaction           | One business event       | Mostly insert                      | Payment transaction        |
| Periodic snapshot     | Entity per time interval | Periodic insert                    | Daily account balance      |
| Accumulating snapshot | One process instance     | Insert and update                  | Loan application lifecycle |
| Factless              | Event or relationship    | Insert or relationship maintenance | Student attendance         |

## 2. Transaction fact table

A [transaction fact table](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/transaction-fact-table/) records measurement events at their declared business grain.

It generally represents the most granular level of business activity available for analysis.

#### Example: Banking transactions

**Grain:** One row per financial transaction.

Table: `fact_bank_transaction`

| Transaction ID | Account ID | Date  | Type       | Amount  |
| -------------- | ---------- | ----- | ---------- | ------- |
| T001           | A101       | Dec 1 | Deposit    | ₹10,000 |
| T002           | A101       | Dec 1 | Withdrawal | -₹2,000 |
| T003           | A102       | Dec 1 | Deposit    | ₹20,000 |
| T004           | A101       | Dec 2 | Deposit    | ₹5,000  |
| T005           | A102       | Dec 2 | Withdrawal | -₹3,000 |

Each row represents an independent transaction.

If no transactions occur on a particular day, there will generally be no rows for that day.

#### Schema design

[data-warehouse-diagram:fact-transaction-star]

#### SQL implementation

```sql
CREATE TABLE fact_bank_transaction (
    transaction_id      VARCHAR(50) PRIMARY KEY,
    account_key         BIGINT NOT NULL,
    date_key            INT NOT NULL,
    branch_key          BIGINT,
    type_key            INT,
    transaction_ts      TIMESTAMP NOT NULL,
    transaction_amount  DECIMAL(18, 2),
    transaction_count   INT DEFAULT 1,
    ingestion_ts        TIMESTAMP
);
```

#### Analytical queries

Total net transaction amount by account:

```sql
SELECT
    account_key,
    SUM(transaction_amount) AS net_transaction_amount,
    COUNT(*) AS transaction_count
FROM fact_bank_transaction
GROUP BY account_key;
```

Total daily transaction volume:

```sql
SELECT
    date_key,
    SUM(ABS(transaction_amount)) AS transaction_volume,
    COUNT(*) AS total_transactions
FROM fact_bank_transaction
GROUP BY date_key;
```

Notice the distinction between net movement and gross transaction volume. Summing signed amounts gives net movement, while summing absolute amounts gives gross volume for this example. Neither automatically gives the account balance without a valid opening position. Eligible events, deduplication, non-null amounts, key scope and currency must be validated; absolute values may also count both sides of reversals or internal transfers, so define the intended volume metric.

#### Implementation steps

1. Capture business events using CDC, Kafka, APIs or batch ingestion.
2. Validate and deduplicate incoming transactions using the business event identifier.
3. Resolve dimension surrogate keys, including the correct historical SCD Type 2 versions.
4. Standardize currency, timestamps, transaction types and amount sign conventions.
5. Insert transactions into the fact table using an idempotent ingestion strategy.
6. Reconcile transaction counts and monetary amounts against the source system.

#### Advantages and limitations

| Advantages                   | Limitations                                      |
| ---------------------------- | ------------------------------------------------ |
| Highly granular analysis     | Very large data volumes                          |
| Detailed auditability        | Historical balance calculations may be expensive |
| Flexible aggregations        | Requires robust deduplication                    |
| Supports drill-down analysis | Complex handling of corrections and reversals    |
| Preserves business events    | Does not directly represent entity state         |

#### Production considerations

For a high-volume financial platform, partition the table by transaction date and use appropriate clustering, sorting or file organization for frequently queried account identifiers.

With Spark and Apache Iceberg, for example, you can use incremental ingestion, `MERGE INTO` where necessary, partition pruning, file compaction and snapshot maintenance.

Financial transactions should generally preserve their audit history. Reversals or compensating entries may be preferable to silently overwriting original transactions, depending on the accounting requirements.

Also distinguish:

- Event time: when the transaction occurred.
- Posting time: when it was recorded in the ledger.
- Ingestion time: when it reached the data warehouse.

These timestamps are not necessarily identical.

## 3. Periodic snapshot fact table

A [periodic snapshot fact table](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/periodic-snapshot-fact-table/) summarizes state or activity over a standard reporting period.

Common intervals include hourly, daily, weekly, monthly and quarterly.

Unlike transaction fact tables, periodic snapshots typically contain rows even when no business activity occurs, for entities included in the snapshot population.

#### Example: Daily bank account balance

**Grain:** One row per account per calendar day, assuming a single currency per account.

Table: `fact_daily_account_balance`

| Date  | Account | Opening balance | Deposits | Withdrawals | Closing balance |
| ----- | ------- | --------------- | -------- | ----------- | --------------- |
| Dec 1 | A101    | ₹10,000         | ₹5,000   | ₹2,000      | ₹13,000         |
| Dec 2 | A101    | ₹13,000         | ₹2,000   | ₹1,000      | ₹14,000         |
| Dec 3 | A101    | ₹14,000         | ₹0       | ₹0          | ₹14,000         |
| Dec 4 | A101    | ₹14,000         | ₹3,000   | ₹2,000      | ₹15,000         |

On December 3, no transactions occurred. However, the snapshot row still exists because the account had a balance of ₹14,000.

#### Daily closing balance

[data-warehouse-diagram:fact-snapshot-carry-forward]

The balance is carried forward on days without transactions.

#### SQL implementation

```sql
CREATE TABLE fact_daily_account_balance (
    date_key            INT NOT NULL,
    account_key         BIGINT NOT NULL,
    opening_balance     DECIMAL(18, 2),
    total_deposits      DECIMAL(18, 2),
    total_withdrawals   DECIMAL(18, 2),
    closing_balance     DECIMAL(18, 2),
    transaction_count   BIGINT,
    PRIMARY KEY (date_key, account_key)
);
```

The closing balance can be calculated as:

**Closing balance = Opening balance + Eligible deposits − Eligible withdrawals, for the simplified movement model.**

In a real banking system, interest, fees, adjustments and other ledger postings must also be incorporated.

#### ETL implementation

A daily snapshot pipeline might follow this architecture:

[data-warehouse-diagram:fact-daily-balance-pipeline]

Simplified transformation:

```sql
WITH daily_activity AS (
    SELECT
        account_key,
        SUM(
            CASE WHEN transaction_amount > 0
                 THEN transaction_amount ELSE 0 END
        ) AS inflow,
        SUM(
            CASE WHEN transaction_amount < 0
                 THEN ABS(transaction_amount) ELSE 0 END
        ) AS outflow,
        COUNT(*) AS transaction_count
    FROM fact_bank_transaction
    WHERE date_key = :current_date_key
    GROUP BY account_key
)
SELECT
    :current_date_key AS date_key,
    a.account_key,
    p.closing_balance AS opening_balance,
    COALESCE(t.inflow, 0) AS total_deposits,
    COALESCE(t.outflow, 0) AS total_withdrawals,
    p.closing_balance
        + COALESCE(t.inflow, 0)
        - COALESCE(t.outflow, 0) AS closing_balance,
    COALESCE(t.transaction_count, 0) AS transaction_count
FROM dim_account a
LEFT JOIN fact_daily_account_balance p
    ON a.account_key = p.account_key
    AND p.date_key = :previous_date_key
LEFT JOIN daily_activity t
    ON a.account_key = t.account_key
WHERE a.is_current = TRUE
  AND a.status = 'ACTIVE';
```

This is a simplified current-day transformation for a defined account population, stable account identity and eligible deposit/withdrawal movements. It deliberately leaves opening and closing balances NULL when the prior balance is missing. Route those rows for initialization or reconciliation rather than publish them as known zero balances. New accounts require an authoritative opening position, which may be zero only when verified. Validate source completeness before interpreting absent activity as zero. The ACTIVE filter is illustrative: closed or inactive accounts with reportable positions may still belong in the snapshot population. Historical backfills need point-in-time population and dimension resolution; if account_key is an SCD version key, resolve prior balances through the durable account identity rather than assuming the version key never changes.

#### Use cases

| Domain          | Periodic snapshot                  |
| --------------- | ---------------------------------- |
| Banking         | Daily account balance              |
| Retail          | Daily inventory quantity           |
| Lending         | Monthly loan outstanding balance   |
| Insurance       | Monthly active policies            |
| Human resources | Monthly employee headcount         |
| Infrastructure  | Hourly server utilization          |
| SaaS            | Monthly subscription revenue state |

#### Advantages and limitations

Periodic snapshots make point-in-time reporting significantly easier because the system does not need to repeatedly reconstruct an entity's state from its entire transaction history.

However, they can introduce substantial data duplication.

For example, with 10 million accounts:

[data-warehouse-diagram:fact-snapshot-density]

| Snapshot frequency | Modeled rows for 10 million accounts |
| --- | --- |
| Daily | 10 million per day |
| Daily for 365 days | 3.65 billion per modeled year |
| Monthly for 12 months | 120 million per year |
| Daily/monthly row-count ratio | Approximately 30.4 |

This is a row-volume model, not a storage or execution-time benchmark.

These calculations assume a constant population of 10 million accounts.

#### Production considerations

Important design decisions include snapshot frequency, retention period, historical accuracy, storage cost and late-arriving data handling.

Suppose a transaction belonging to December 1 arrives on December 5. If balances are derived incrementally, it may affect every subsequent snapshot until the correction is absorbed or independently reconciled.

The pipeline should support rebuilding affected dates, replaying ledger movements and publishing corrected snapshots idempotently.

For critical financial balances, reconciliation against authoritative source-system snapshots is strongly recommended.

Daily and monthly snapshots can coexist when daily operational analysis and long-term historical reporting have different performance requirements.

## 4. Accumulating snapshot fact table

An [accumulating snapshot fact table](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/accumulating-snapshot-fact-table/) summarizes progress through a process with defined milestones.

Unlike transaction and periodic snapshot fact tables, an accumulating snapshot generally updates an existing row as the business process progresses.

#### Example: Loan application lifecycle

Consider the following loan application process:

1. **Application submitted**

   December 1 — Customer applies for a loan.
2. **Documents verified**

   December 2 — Required documents are validated.
3. **Credit assessment completed**

   December 4 — Creditworthiness is assessed.
4. **Loan approved**

   December 5 — Application receives approval.
5. **Loan disbursed**

   December 8 — Funds are transferred.

**Total elapsed processing time: seven calendar days, December 1 through December 8.**

**Grain:** One row per loan application.

Table: `fact_loan_application`

| Column            | Application L101 |
| ----------------- | ---------------- |
| Application ID    | L101             |
| Customer key      | 101              |
| Application date  | Dec 1            |
| Verification date | Dec 2            |
| Assessment date   | Dec 4            |
| Approval date     | Dec 5            |
| Disbursement date | Dec 8            |
| Requested amount  | ₹10,00,000       |
| Approved amount   | ₹8,00,000        |
| Disbursed amount  | ₹8,00,000        |
| Processing days   | 7                |
| Current status    | Disbursed        |

#### How the row changes over time

The same row is updated when each milestone is reached.

[data-warehouse-diagram:fact-loan-lifecycle]

All five stages update application L101 rather than inserting five separate application rows.

#### SQL implementation

```sql
CREATE TABLE fact_loan_application (
    application_id          VARCHAR(50) PRIMARY KEY,
    customer_key            BIGINT NOT NULL,
    product_key             BIGINT,
    branch_key              BIGINT,

    application_date_key    INT,
    verification_date_key   INT,
    assessment_date_key     INT,
    approval_date_key       INT,
    disbursement_date_key   INT,

    requested_amount        DECIMAL(18, 2),
    approved_amount         DECIMAL(18, 2),
    disbursed_amount        DECIMAL(18, 2),

    verification_days       INT,
    approval_days           INT,
    total_processing_days   INT,

    current_status          VARCHAR(30),
    last_updated_ts         TIMESTAMP
);
```

Notice that multiple date keys reference the same date dimension. This is called a **role-playing dimension**.

One physical date dimension plays five logical roles.

[data-warehouse-diagram:fact-loan-date-roles]

#### Loading using MERGE

For an approval event, the incremental update could look like this:

```sql
MERGE INTO fact_loan_application AS target
USING staging_loan_approval AS source
ON target.application_id = source.application_id

WHEN MATCHED THEN UPDATE SET
    approval_date_key = source.approval_date_key,
    approved_amount = source.approved_amount,
    current_status = 'APPROVED',
    last_updated_ts = source.event_ts;
```

This schematic MERGE assumes one validated approval image per existing application and a supporting engine dialect. It is not a complete replay or ordering protocol. A production implementation must enforce source-version/per-milestone precedence, coordinate concurrent updates, and retain missing-parent or invalid events for resolution. A late approval event must not regress an already disbursed application to APPROVED.

#### Analytical queries

Average loan processing time:

```sql
SELECT
    product_key,
    AVG(total_processing_days) AS avg_processing_days
FROM fact_loan_application
WHERE current_status = 'DISBURSED'
GROUP BY product_key;
```

Applications currently stuck in document verification:

```sql
SELECT
    application_id,
    customer_key,
    application_date_key
FROM fact_loan_application
WHERE current_status = 'SUBMITTED'
  AND verification_date_key IS NULL;
```

To identify applications violating an SLA, additionally compare their application timestamps against the permitted processing duration.

#### Common use cases

| Business process | Milestones                                |
| ---------------- | ----------------------------------------- |
| E-commerce       | Ordered → Packed → Shipped → Delivered    |
| Loan processing  | Applied → Verified → Approved → Disbursed |
| Recruitment      | Applied → Interviewed → Offered → Joined  |
| Insurance claims | Submitted → Assessed → Approved → Settled |
| Manufacturing    | Planned → Started → Completed → Inspected |
| Customer support | Opened → Assigned → Resolved → Closed     |

#### Advantages and limitations

| Advantages                      | Limitations                                     |
| ------------------------------- | ----------------------------------------------- |
| Easy lifecycle analysis         | Requires updates to existing rows               |
| Efficient SLA reporting         | Complex out-of-order event handling             |
| Simplifies bottleneck analysis  | Difficult to preserve every historical state    |
| Reduces reporting joins         | Less suitable for unpredictable workflows       |
| Provides current process status | Repeated milestones require additional modeling |

#### Production considerations

Suppose a loan application is approved, sent back for verification and then approved again.

A conventional accumulating snapshot may only preserve one approval date. You must define whether that represents the first approval, latest approval or some other business-approved milestone.

A robust architecture often maintains both:

- A transaction fact table containing every status change.
- An accumulating snapshot fact table containing the current consolidated lifecycle.

For CDC or Kafka-based implementations, also consider event sequence numbers, deterministic replay, idempotent upserts, per-milestone update rules and concurrent updates to the same application.

If historical questions such as "What was the status of this application last month?" are important, maintain event history, periodic snapshots or a time-versioned accumulating snapshot.

## 5. What is a factless fact table?

A [factless fact table](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/factless-fact-table/) records events or coverage relationships through their dimensional context without an explicit numeric business measure.

It primarily contains dimension foreign keys and, where necessary, an event identifier or timestamp.

Although there are no explicit measures, the existence of a row itself represents a measurable fact.

#### Type 1: Event-based factless fact table

Consider student attendance.

**Grain:** One row per student per scheduled class session attended.

Table: `fact_student_attendance`

| Student key | Class key | Teacher key | Date key |
| ----------- | --------- | ----------- | -------- |
| S101        | C01       | T01         | 20261201 |
| S102        | C01       | T01         | 20261201 |
| S103        | C01       | T01         | 20261201 |
| S101        | C01       | T01         | 20261202 |
| S103        | C01       | T01         | 20261202 |

There are no numeric measures such as revenue, quantity or balance. The display omits session_key for readability; the schema below retains it so repeated class sessions on the same date are not conflated.

Nevertheless, we can answer:

- How many students attended a class?
- How many classes did a student attend?
- Which teacher's classes had the highest attendance?
- How many attendance events occurred each month?

#### SQL implementation

```sql
CREATE TABLE fact_student_attendance (
    student_key     BIGINT NOT NULL,
    session_key     BIGINT NOT NULL,
    class_key       BIGINT NOT NULL,
    teacher_key     BIGINT NOT NULL,
    date_key        INT NOT NULL,

    PRIMARY KEY (student_key, session_key)
);
```

Attendance events by student:

```sql
SELECT
    student_key,
    COUNT(*) AS classes_attended
FROM fact_student_attendance
GROUP BY student_key;
```

Unique students attending each class:

```sql
SELECT
    class_key,
    COUNT(DISTINCT student_key) AS unique_students
FROM fact_student_attendance
GROUP BY class_key;
```

Some implementations include an implicit count measure such as `attendance_count = 1` to simplify BI reporting. This is optional.

#### Type 2: Coverage factless fact table

A coverage fact table represents events or relationships that are expected, permitted or possible, rather than necessarily occurring.

Examples include student enrollment, scheduled attendance, product promotion eligibility and insurance coverage.

It is particularly useful for answering questions about **what did not happen**.

Suppose three students were expected to attend a class.

[data-warehouse-diagram:factless-attendance-coverage]

The absence cannot be reliably discovered using only the attendance table. We also need to know who was expected to attend.

Create a coverage fact table:

```sql
CREATE TABLE fact_expected_attendance (
    student_key     BIGINT NOT NULL,
    session_key     BIGINT NOT NULL,
    date_key        INT NOT NULL,

    PRIMARY KEY (student_key, session_key)
);
```

Find absent students using an anti-join:

```sql
SELECT
    e.student_key,
    e.session_key,
    e.date_key
FROM fact_expected_attendance e
WHERE NOT EXISTS (
    SELECT 1
    FROM fact_student_attendance a
    WHERE a.student_key = e.student_key
      AND a.session_key = e.session_key
);
```

#### Other examples

| Factless fact table          | Grain                                           | Business question                      |
| ---------------------------- | ----------------------------------------------- | -------------------------------------- |
| Student attendance           | Student per session                             | Who attended?                          |
| Product promotion coverage   | Product per store per promotion period          | Which eligible products were not sold? |
| Employee training            | Employee per training session                   | Who completed training?                |
| Insurance coverage           | Policy per covered entity per coverage interval | Who was covered?                       |
| Customer product eligibility | Customer per product per eligibility interval   | Who was eligible but did not purchase? |
| Website interaction          | One user interaction event                      | How many interactions occurred?        |

#### Production considerations

Coverage tables can become extremely large because they may represent combinations of multiple dimensions.

For example:

- 1 million products
- 10,000 stores
- 365 days

Materializing every possible combination would generate **3.65 trillion rows per year**.

Instead, store only valid product-store combinations, use effective date ranges where appropriate, and expand to individual dates only when the query or reporting requirement demands it.

You must also distinguish between genuine non-occurrence and missing data caused by incomplete ingestion. An attendance record that has not arrived yet does not necessarily mean the student was absent.

## 6. Types of measures in fact tables

Measures are classified according to how they can be aggregated across dimensions.

There are three fundamental categories:

[data-warehouse-diagram:fact-measure-additivity]

The classifications follow the [Kimball additive, semi-additive and non-additive fact definitions](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/additive-semi-additive-non-additive-fact/). Exact additivity depends on business meaning, compatible units and non-overlapping fact populations.

| Measure               | Entity  | Geography | Time    | Classification |
| --------------------- | ------- | --------- | ------- | -------------- |
| Sales revenue         | SUM     | SUM       | SUM     | Additive       |
| Units sold            | SUM     | SUM       | SUM     | Additive       |
| Transaction amount    | SUM     | SUM       | SUM     | Additive       |
| Account balance       | SUM     | SUM       | Not SUM | Semi-additive  |
| Inventory quantity    | SUM\*   | SUM\*     | Not SUM | Semi-additive  |
| Employee headcount    | SUM\*   | SUM\*     | Not SUM | Semi-additive  |
| Profit margin         | Not SUM | Not SUM   | Not SUM | Non-additive   |
| Average selling price | Not SUM | Not SUM   | Not SUM | Non-additive   |
| Conversion rate       | Not SUM | Not SUM   | Not SUM | Non-additive   |

\*Assuming compatible units and non-overlapping entities.

## 7. Additive measures

An additive measure is a measure that can be meaningfully summed across every applicable dimension of the fact table.

This is the simplest type of measure for analytical processing.

#### Example: Retail sales

| Date      | Store | Product | Quantity | Revenue    |
| --------- | ----- | ------- | -------- | ---------- |
| Dec 1     | S1    | P1      | 10       | ₹1,000     |
| Dec 1     | S2    | P1      | 20       | ₹2,000     |
| Dec 2     | S1    | P2      | 5        | ₹1,500     |
| Dec 2     | S2    | P2      | 15       | ₹4,500     |
| **Total** |       |         | **50**   | **₹9,000** |

Revenue can be aggregated across time, stores, products, regions and other non-overlapping dimensions.

#### Revenue aggregated by store and date

[data-warehouse-diagram:fact-additive-revenue]

| Store | Revenue across the two days |
| --- | --- |
| S1 | ₹2,500 |
| S2 | ₹6,500 |
| Total | ₹9,000 |

#### SQL example

```sql
SELECT
    store_key,
    product_key,
    SUM(revenue) AS total_sales,
    SUM(quantity) AS total_quantity
FROM fact_sales
GROUP BY CUBE (store_key, product_key);
```

CUBE generates aggregates at multiple dimensional levels. Its detail, subtotal and grand-total rows overlap by design; use GROUPING indicators or explicit level filters and do not add those output levels together. The example uses the revenue column from the sales schema shown later.

#### Why additive measures are preferable

Additive measures support efficient distributed aggregation.

For example, Spark can calculate local partial sums on each partition and subsequently combine those sums into the final result.

**SUM over disjoint fact populations A and B = SUM(A) + SUM(B).**

This assumes disjoint sets of fact rows.

Additive measures are therefore particularly suitable for materialized views, OLAP cubes, pre-aggregated tables and distributed data processing.

#### Production considerations

Even additive measures can produce incorrect results when the data model violates business assumptions.

For example, revenue in USD cannot be directly added to revenue in INR without currency conversion. Likewise, joining one sales transaction to multiple promotional records can duplicate its revenue.

Ensure that:

- Measures use compatible currencies and units.
- Dimension joins do not multiply fact rows.
- Aggregate tables do not overlap when combined.
- Returns, discounts and cancellations follow documented sign conventions.
- Distinct business events are not counted multiple times.

## 8. Semi-additive measures

A semi-additive measure can be summed across some dimensions but cannot be meaningfully summed across others.

Most commonly, semi-additive measures cannot be summed across the time dimension.

Examples include account balance, loan outstanding principal, inventory level and employee headcount.

These measures represent a **state at a point in time**, rather than an activity occurring during a period.

#### Example: Account balances

| Date  | Account A | Account B | Total balance |
| ----- | --------- | --------- | ------------- |
| Dec 1 | ₹10,000   | ₹20,000   | ₹30,000       |
| Dec 2 | ₹12,000   | ₹18,000   | ₹30,000       |
| Dec 3 | ₹15,000   | ₹22,000   | ₹37,000       |

Summing across accounts on December 3 is valid:

**December 3 portfolio balance = ₹15,000 + ₹22,000 = ₹37,000.**

However, summing the balance of Account A across all three dates produces:

**Sum of Account A daily balances = ₹10,000 + ₹12,000 + ₹15,000 = ₹37,000; this is not its closing balance.**

This does not represent the actual balance of Account A at any of the three dates.

#### Appropriate aggregation functions

| Business requirement    | Aggregation                                |
| ----------------------- | ------------------------------------------ |
| Closing balance         | Last observation in the period             |
| Opening balance         | Opening observation at the period boundary |
| Average daily balance   | Average of daily balances                  |
| Maximum exposure        | MAX                                        |
| Minimum liquidity       | MIN                                        |
| Total portfolio balance | SUM across accounts at a common time       |
| Net balance movement    | Closing balance − opening balance          |

A generic `SUM()` is not appropriate for every dimension.

## 9. Why can account balances not simply be summed across time?

The fundamental distinction is between **stock measures** and **flow measures**.

A stock represents the quantity of something at a specific point in time. A flow represents movement or activity during a period.

| Stock measures             | Flow measures                 |
| -------------------------- | ----------------------------- |
| Bank account balance       | Deposits and withdrawals      |
| Inventory on hand          | Units sold or received        |
| Outstanding loan principal | Loan repayments               |
| Employee headcount         | Employees hired or terminated |
| Current assets             | Revenue and expenses          |

#### Example

Suppose an account has an initial balance of ₹10,000 and the customer deposits ₹2,000 on the second day and ₹3,000 on the third day.

[data-warehouse-diagram:fact-stock-versus-flow]

The original ₹10,000 is present in all three daily balances.

By summing those balances, we count the same ₹10,000 three times. The ₹2,000 deposit is also counted twice.

The correct calculations are:

| Metric                | Calculation                 | Result     |
| --------------------- | --------------------------- | ---------- |
| Initial balance       | 10,000                      | ₹10,000    |
| Total deposits        | 2,000 + 3,000               | ₹5,000     |
| Closing balance       | 10,000 + 5,000              | ₹15,000    |
| Average daily balance | 37,000 / 3                  | ₹12,333.33 |
| Balance growth        | 15,000 − 10,000             | ₹5,000     |
| Maximum balance       | MAX(10,000, 12,000, 15,000) | ₹15,000    |

The sum of daily balances can have a legitimate meaning as accumulated balance-days, for example when calculating average daily balances or certain interest calculations. It is not itself an account balance.

#### SQL: Incorrect monthly balance calculation

```sql
SELECT
    account_key,
    SUM(closing_balance) AS monthly_balance
FROM fact_daily_account_balance
GROUP BY account_key;
```

This incorrectly adds the account's state across all available dates.

#### SQL: Correct month-end balance

When complete snapshots are available:

```sql
SELECT
    account_key,
    closing_balance
FROM fact_daily_account_balance
WHERE date_key = 20261231;
```

For a general latest-balance-in-period query:

```sql
WITH ranked_balances AS (
    SELECT
        f.account_key,
        d.year_month,
        f.closing_balance,
        ROW_NUMBER() OVER (
            PARTITION BY
                f.account_key,
                d.year_month
            ORDER BY f.date_key DESC
        ) AS rn
    FROM fact_daily_account_balance f
    JOIN dim_date d
        ON f.date_key = d.date_key
)
SELECT
    account_key,
    year_month,
    closing_balance AS last_observed_balance
FROM ranked_balances
WHERE rn = 1;
```

Notice that this returns the **last observed balance**, which is equivalent to the actual month-end balance only when the snapshot data and account lifecycle semantics support that interpretation.

#### SQL: Total portfolio balance by month

First identify the correct closing snapshot per account, and then aggregate across accounts.

For a dense, complete daily snapshot:

```sql
SELECT
    d.year_month,
    SUM(f.closing_balance) AS portfolio_balance
FROM fact_daily_account_balance f
JOIN dim_date d
    ON f.date_key = d.date_key
WHERE d.is_month_end = TRUE
GROUP BY d.year_month;
```

The order of aggregation matters.

[data-warehouse-diagram:fact-portfolio-aggregation]

#### SQL: Average daily portfolio balance

First calculate the portfolio balance for each day, then calculate the average across days.

```sql
WITH daily_portfolio AS (
    SELECT
        date_key,
        SUM(closing_balance) AS portfolio_balance
    FROM fact_daily_account_balance
    WHERE date_key BETWEEN 20261201 AND 20261231
    GROUP BY date_key
)
SELECT
    AVG(portfolio_balance) AS avg_daily_portfolio
FROM daily_portfolio;
```

This assumes all required reporting days and eligible account positions are present and valid, with consistent cutoffs and currency. A day with missing accounts can understate the portfolio even if a date row exists.

Calculating the average directly over individual account-level rows would instead calculate the average observed account balance, not the average total portfolio balance.

#### Production considerations

Account balance reporting requires careful treatment of missing snapshots, account opening and closure, currency conversion, inactive accounts, effective dates, source-system cutoffs and late-arriving transactions.

Never use `MAX(balance)` as a substitute for the latest balance. The largest balance is not necessarily the most recent one.

Also, when snapshots are irregularly spaced, a simple arithmetic average may be misleading. A time-weighted average may be required:

**Time-weighted average = SUM(balance_i × applicable_duration_i) ÷ SUM(applicable_duration_i).**

Here, B_i is the observed balance and delta_t_i is the duration for which it applies. Clip those intervals to the requested reporting period and require complete coverage; an unobserved interval must not silently receive a zero or disappear from the denominator.

## 10. Non-additive measures

A non-additive measure cannot be meaningfully aggregated using simple summation across dimensions.

These measures are typically derived values, ratios, percentages, rates, averages or distinct counts.

Common examples include:

- Profit margin percentage
- Conversion rate
- Average selling price
- Interest rate
- Return on investment
- Loan-to-value ratio
- Customer satisfaction score
- Distinct customer count

#### Example: Profit margin

Consider two retail stores.

| Store     | Revenue        | Profit        | Profit margin |
| --------- | -------------- | ------------- | ------------- |
| Store A   | ₹1,00,000      | ₹20,000       | 20%           |
| Store B   | ₹9,00,000      | ₹90,000       | 10%           |
| **Total** | **₹10,00,000** | **₹1,10,000** | **11%**       |

There are three possible calculations:

[data-warehouse-diagram:fact-profit-margin-weighting]

Store B generates nine times more revenue than Store A. Therefore, its profit margin must have a correspondingly larger influence on the combined profit margin.

The correct formula is:

**Overall profit margin = SUM(profit) ÷ SUM(revenue) × 100.**

**Combined profit margin = ₹1,10,000 ÷ ₹10,00,000 × 100 = 11%.**

A simple average of percentages is valid only when the intended metric is an unweighted average of the individual percentages, or when the relevant denominators are equal.

## 11. How would you model ratios and percentages?

The recommended dimensional modeling approach is:

**Store the underlying components of the ratio in the fact table and calculate the ratio after aggregating those components to the requested reporting grain.**

Whenever possible, store additive components rather than only storing the final non-additive measure.

#### Example 1: Profit margin modeling

Poor design:

```sql
CREATE TABLE fact_sales_bad (
    date_key        INT,
    store_key       BIGINT,
    product_key     BIGINT,
    profit_margin   DECIMAL(10, 4)
);
```

The problem is that the underlying revenue and profit are unavailable. It is impossible to reliably reconstruct the combined profit margin from percentages alone.

Better design:

```sql
CREATE TABLE fact_sales (
    sales_line_id   BIGINT PRIMARY KEY,
    date_key        INT NOT NULL,
    store_key       BIGINT NOT NULL,
    product_key     BIGINT NOT NULL,
    quantity        INT,
    revenue         DECIMAL(18, 2),
    cost            DECIMAL(18, 2),
    profit          DECIMAL(18, 2)
);
```

Profit margin can then be calculated dynamically.

```sql
SELECT
    store_key,
    SUM(revenue) AS total_revenue,
    SUM(profit) AS total_profit,
    100.0 * SUM(profit)
        / NULLIF(SUM(revenue), 0) AS profit_margin_pct
FROM fact_sales
GROUP BY store_key;
```

The same calculation works at daily, monthly, product, store and regional levels, provided the underlying facts are compatible and non-overlapping. Maintain a consistent profit definition and precision, validate required non-null components, and apply approved returns, discount and currency semantics.

#### Example 2: Conversion rate

Consider an e-commerce platform that measures whether a session results in a purchase.

| Channel          | Sessions  | Converted sessions | Conversion rate |
| ---------------- | --------- | ------------------ | --------------- |
| Organic search   | 100       | 20                 | 20%             |
| Paid advertising | 1,000     | 50                 | 5%              |
| **Total**        | **1,100** | **70**             | **6.36%**       |

Incorrect average:

**Unweighted channel-rate average = (20% + 5%) ÷ 2 = 12.5%.**

Correct conversion rate:

**Combined conversion rate = (20 + 50) ÷ (100 + 1,000) × 100 = approximately 6.36%.**

#### Worked conversion-rate comparison

[data-warehouse-diagram:fact-conversion-weighting]

| Calculation | Result |
| --- | --- |
| Average of channel percentages | (20% + 5%) ÷ 2 = 12.50% |
| Combined converted sessions / sessions | 70 ÷ 1,100 × 100 = approximately 6.36% |

Use the combined components for overall session conversion. This assumes each eligible session belongs to one channel in the reporting model; overlapping attribution sets need a separate rule.

#### Example 3: Average selling price

| Product   | Units sold | Revenue | Average price |
| --------- | ---------- | ------- | ------------- |
| Product A | 10         | ₹1,000  | ₹100          |
| Product B | 100        | ₹5,000  | ₹50           |
| Total     | 110        | ₹6,000  | ₹54.55        |

Incorrect average selling price:

**Unweighted product-price average = (₹100 + ₹50) ÷ 2 = ₹75.**

Correct average selling price:

**Combined average selling price = ₹6,000 ÷ 110 = approximately ₹54.55.**

SQL implementation:

```sql
SELECT
    p.product_category_key,
    SUM(f.revenue) / NULLIF(SUM(f.quantity), 0) AS avg_selling_price
FROM fact_sales f
JOIN dim_product p
    ON f.product_key = p.product_key
GROUP BY p.product_category_key;
```

The category query assumes dim_product has one row per product_key and supplies product_category_key. Verify dimension uniqueness before joining so the numerator and denominator are not multiplied.

#### Example 4: Weighted average interest rate

Consider a lending portfolio.

| Loan   | Outstanding principal | Annual interest rate |
| ------ | --------------------- | -------------------- |
| Loan A | ₹1,00,000             | 12%                  |
| Loan B | ₹9,00,000             | 8%                   |

A simple average gives 10%, but the principal-weighted average is:

**Principal-weighted annual interest rate = (₹1,00,000 × 12% + ₹9,00,000 × 8%) ÷ ₹10,00,000 = 8.4%.**

SQL implementation:

```sql
SELECT
    SUM(outstanding_principal * interest_rate)
        / NULLIF(SUM(outstanding_principal), 0)
        AS weighted_interest_rate
FROM fact_daily_loan_balance
WHERE date_key = 20261201;
```

Notice that the query filters to a common reporting date because outstanding principal itself is semi-additive. If interest_rate is stored as a fraction, such as 0.12 and 0.08, the result is 0.084 and is displayed as 8.4%; multiply by 100 only when producing percentage-point output. Use consistent rate units and an eligible principal population in a common currency.

This demonstrates an important principle: **even the components of a ratio must be aggregated according to their own additivity rules.**

#### Recommended measure modeling

| Derived measure         | Numerator                 | Denominator              |
| ----------------------- | ------------------------- | ------------------------ |
| Profit margin           | Profit                    | Revenue                  |
| Conversion rate         | Converted sessions        | Total sessions           |
| Average selling price   | Sales revenue             | Units sold               |
| Average order value     | Order revenue             | Order count              |
| Defect rate             | Defective units           | Total inspected units    |
| Loan default rate       | Defaulted loan count      | Eligible loan count      |
| Return rate             | Returned units            | Eligible sold units      |
| SLA compliance rate     | SLA-compliant cases       | Eligible completed cases |
| Average processing time | Total processing duration | Completed process count  |
| Weighted interest rate  | Principal × interest rate | Outstanding principal    |
| Loan-to-value ratio     | Outstanding loan amount   | Collateral value         |

Each numerator and denominator must follow consistent business eligibility criteria, reporting periods and dimensional grain.

For example, calculating order count from a sales line fact table using `COUNT(*)` would be incorrect if an order contains multiple products.

Similarly, collateral pledged against multiple loans must not be double-counted when calculating a portfolio-level loan-to-value ratio.

## 12. How to handle distinct counts as non-additive measures

Distinct counts are another important example of non-additive measures.

Suppose the following customers visit an e-commerce website:

| Date  | Customers | Unique customers |
| ----- | --------- | ---------------- |
| Dec 1 | A, B, C   | 3                |
| Dec 2 | B, C, D   | 3                |

[data-warehouse-diagram:fact-distinct-customer-sets]

The customers B and C appear on both days. Summing daily distinct counts double-counts them.

Correct calculation (customer_key denotes the durable customer identity in these visit examples; resolve a Type 2 version key to that identity first when necessary):

```sql
SELECT
    COUNT(DISTINCT customer_key) AS unique_customers
FROM fact_website_visit
WHERE date_key BETWEEN 20261201 AND 20261202;
```

#### Big data production considerations

Exact distinct counts can be expensive in distributed systems because they may require substantial shuffle, memory and network resources.

At large scale, possible approaches include exact bitmap-based aggregation, pre-deduplicated tables or approximate algorithms such as HyperLogLog.

For example, in Spark SQL:

```sql
SELECT
    approx_count_distinct(customer_key)
        AS approximate_unique_customers
FROM fact_website_visit;
```

When building incremental aggregate tables, compatible mergeable sketch states can be combined across periods rather than summing distinct counts. [Spark approx_count_distinct](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.functions.approx_count_distinct.html) returns a final estimate, not a reusable sketch-state object. For persisted incremental merging, use the selected engine actual sketch creation/union functions and consistent precision/identity rules; scalar estimates cannot simply be summed or merged as sketches.

The trade-off is that approximate algorithms introduce estimation error and may be inappropriate for regulatory, billing or accounting reports requiring exact results.

## 13. Production considerations for ratios and percentages

#### A. Division by zero

Always handle zero denominators explicitly.

```sql
SUM(profit) / NULLIF(SUM(revenue), 0)
```

A zero denominator generally means that the ratio is undefined, not necessarily 0%.

Whether the dashboard should display `NULL`, `N/A` or zero must be defined by the business.

#### B. Numeric precision

Use appropriate decimal data types for monetary calculations.

```sql
DECIMAL(18, 2)  -- Monetary amounts
DECIMAL(18, 8)  -- High-precision rates, where appropriate
```

Avoid unnecessary floating-point arithmetic for financial measures. Ensure that SQL division does not unintentionally truncate results through integer arithmetic.

Keep full calculation precision where practical and round the result at the presentation layer.

#### C. Store ratios in a consistent representation

For example:

| Stored value | Interpretation                       |
| ------------ | ------------------------------------ |
| 0.125        | Fraction representing 12.5%          |
| 12.5         | Percentage points representing 12.5% |

Do not mix these conventions across different pipelines.

#### D. Prevent aggregation at incompatible grains

Suppose revenue is stored at order-line grain, while marketing spend is stored at campaign-day grain.

Joining the two tables directly can duplicate marketing expenditure for every order line.

Instead, independently aggregate each fact table to a common grain, such as campaign and date, and then calculate the ratio.

This is often called **drill-across** in dimensional modeling.

#### E. Define the metric centrally

Instead of allowing every dashboard to implement its own conversion rate or profit margin calculation, maintain standardized measure definitions in a semantic layer or metric registry.

For example:

```yaml
metrics:
  profit_margin:
    numerator: profit
    denominator: revenue
    aggregation: ratio_of_sums
    format: percentage
    zero_denominator: null

  closing_balance:
    aggregation:
      account: sum
      time: last_at_reporting_date

  average_daily_balance:
    aggregation:
      account: sum
      time: average_daily
```

This is an illustrative metric registry format rather than a configuration specific to a particular BI tool.

[data-warehouse-diagram:fact-ratio-semantic-contract]

It helps ensure that different reporting systems, APIs and analytical applications use the same aggregation semantics.

#### F. Pre-aggregate components rather than ratios

For large-scale analytical workloads, create an aggregate fact table.

```sql
CREATE TABLE agg_monthly_store_sales (
    month_key       INT,
    store_key       BIGINT,
    total_revenue   DECIMAL(20, 2),
    total_cost      DECIMAL(20, 2),
    total_profit    DECIMAL(20, 2),
    total_quantity  BIGINT,
    total_orders    BIGINT
);
```

A quarterly profit margin can now be efficiently calculated using monthly aggregate data:

```sql
SELECT
    store_key,
    100.0 * SUM(total_profit)
        / NULLIF(SUM(total_revenue), 0)
        AS quarterly_profit_margin
FROM agg_monthly_store_sales
WHERE month_key BETWEEN 202610 AND 202612
GROUP BY store_key;
```

This approach preserves aggregation flexibility while avoiding repeated scans of billions of transaction-level records.

Order counts in the aggregate table must be calculated at the correct order grain, rather than by blindly counting sales lines. They can be summed across periods or categories only when those buckets contain disjoint order populations. If the same order appears in several groups, retain the identity or an appropriate mergeable distinct representation for the requested rollup.

## 14. Real-world architecture: Banking and lending data warehouse

In a production-grade system, multiple types of fact tables generally coexist because each serves a different analytical purpose.

[data-warehouse-diagram:fact-banking-lakehouse]

| Fact table                   | Grain                                         | Example measures                                |
| ---------------------------- | --------------------------------------------- | ----------------------------------------------- |
| `fact_bank_transaction`      | One transaction                               | Amount, transaction count                       |
| `fact_daily_account_balance` | Account per day                               | Closing balance, daily deposits                 |
| `fact_daily_loan_balance`    | Loan per day                                  | Outstanding principal, accrued interest balance |
| `fact_loan_application`      | One application                               | Approved amount, processing duration            |
| `fact_loan_status_event`     | One status change                             | Event count                                     |
| `fact_customer_eligibility`  | Customer per product per eligibility interval | No explicit numeric measure                     |

Conformed dimensions such as Customer, Account, Date, Branch and Product allow consistent analysis across these different fact tables.

For a Spark, Kafka and Iceberg-based implementation, transaction facts can be loaded incrementally, periodic snapshots can be orchestrated using Airflow, and accumulating snapshots can be maintained using controlled upserts.

The choice of physical partitioning, clustering, compaction and update strategy should be based on actual workload characteristics rather than the fact table type alone.

## 15. Which type of fact table should you choose?

A simplified decision guide. Factless tables can also record individual events, and a single business process may require several complementary fact tables.

[data-warehouse-diagram:fact-type-choice]

## 16. Common interview traps and design mistakes

| Mistake                                          | Correct approach                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------- |
| Mixing daily and monthly grain in one fact table | Use separate facts or clearly separated aggregation levels          |
| Summing daily account balances                   | Select balances at the reporting date                               |
| Using MAX to find the latest balance             | Use the observation timestamp                                       |
| Averaging profit margins                         | Aggregate profit and revenue separately                             |
| Summing daily distinct customer counts           | Recalculate distinct counts or merge sketches                       |
| Counting order lines as orders                   | Count at order grain                                                |
| Updating transaction facts without audit history | Preserve corrections and reversals appropriately                    |
| Ignoring days without activity                   | Generate required periodic snapshot rows                            |
| Joining fact tables directly at different grains | Aggregate to a common grain before joining                          |
| Overwriting all lifecycle history                | Maintain transaction event history alongside accumulating snapshots |
| Converting missing balances to zero              | Distinguish missing observations from genuine zero balances         |
| Summing monetary amounts in different currencies | Convert using approved exchange-rate semantics                      |
| Storing only ratios in aggregate tables          | Store their underlying components                                   |

## 17. Interview-ready answer

Fact tables are classified based on the grain and nature of the business process they represent.

A **transaction fact table** captures individual business events, such as sales or banking transactions. It usually follows an append-oriented loading pattern and provides the highest available level of transactional granularity.

A **periodic snapshot fact table** captures an entity's state or activity at regular intervals, such as daily account balances or monthly inventory levels. It typically contains rows even when no business activity occurs.

An **accumulating snapshot fact table** tracks the lifecycle of a business process, such as loan processing or order fulfillment. A single row is inserted when the process begins and updated as milestones are completed.

A **factless fact table** records business events or coverage relationships without explicit numeric business measures. Examples include student attendance and product promotion eligibility.

Measures are classified as additive, semi-additive and non-additive.

Additive measures, such as revenue and transaction amount, can be summed across all applicable dimensions. Semi-additive measures, such as account balances, can be summed across accounts but not across time. Non-additive measures, such as profit margins and conversion rates, cannot be correctly aggregated using simple summation.

Account balances cannot be summed across time because they represent a stock at a particular moment, not a flow during a period. Summing them across dates repeatedly counts the same underlying money. Instead, we use closing balances, opening balances, average daily balances or other business-specific aggregation methods.

For ratios and percentages, the best practice is to store the underlying numerator and denominator and calculate the final ratio after aggregating these components to the desired reporting grain. This ensures mathematically correct and consistent reporting.

**The fundamental principle of dimensional modeling is to define the grain first, identify the measure's aggregation behavior across every dimension, and design the fact table and semantic layer accordingly.**
