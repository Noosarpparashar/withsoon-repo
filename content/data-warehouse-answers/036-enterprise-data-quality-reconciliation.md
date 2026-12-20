# How would you implement data quality and reconciliation in an enterprise warehouse?

Data quality and reconciliation are critical components of an enterprise data warehouse because business decisions, financial reporting, regulatory compliance, and downstream analytics depend on the reliability of the underlying data.

A successful data pipeline does not necessarily mean that the data is correct.

For example, an ETL pipeline might successfully load 10 million transactions into a warehouse, but:

- 50,000 transactions might be duplicated.
- Some customer IDs might not exist in the customer dimension.
- Financial transaction amounts might be incorrect.
- Several source records might be missing.
- Historical balances might have been overwritten incorrectly.
- The data might be technically correct but violate business rules.

Therefore, I would implement a **centralized, metadata-driven data quality and reconciliation framework** that validates data throughout its lifecycle, prevents incorrect data from reaching consumers, and supports automated recovery.

## 1. Enterprise data quality architecture

[data-warehouse-diagram:quality-enterprise-validation-layers]

Data quality should not be implemented only at the end of a pipeline. Different validations should be performed at different architectural layers.

| Layer           | Quality checks                                                  |
| --------------- | --------------------------------------------------------------- |
| Source          | Source counts, control totals, extraction boundaries            |
| Raw/Bronze      | Schema validation, file completeness, ingestion volume          |
| Cleansed/Silver | Uniqueness, null checks, data types, valid values               |
| Curated/Gold    | Business rules, referential integrity, financial reconciliation |
| Serving         | KPI accuracy, freshness, report consistency                     |

The principle is to **detect problems as early as possible but validate business correctness as close to consumption as necessary.**

## 2. What data quality dimensions would you monitor?

Data quality is generally measured across several dimensions.

| Dimension             | What it measures                                        | Example                                   |
| --------------------- | ------------------------------------------------------- | ----------------------------------------- |
| Completeness          | Whether required data is present                        | Customer ID is not NULL                   |
| Uniqueness            | Whether duplicate records exist                         | Transaction ID is unique                  |
| Accuracy              | Whether data represents reality correctly               | Account balance matches source ledger     |
| Validity              | Whether data follows defined rules                      | Interest rate is within allowed range     |
| Consistency           | Whether related datasets agree                          | Currency codes match across systems       |
| Timeliness            | Whether data arrives within the SLA                     | Daily transactions available by 6 AM      |
| Referential integrity | Whether relationships are valid                         | Every loan references a valid customer    |
| Conformity            | Whether data follows standard formats                   | Dates follow a standardized format        |
| Coverage              | Whether all expected entities or partitions are present | All branches submitted daily transactions |
| Integrity             | Whether structural and business invariants hold         | Total debits equal total credits          |

### 2.1 Completeness

Completeness measures whether all expected records and mandatory attributes are available.

For example, a loan table might require:

- Loan ID
- Customer ID
- Loan amount
- Origination date
- Currency

The completeness percentage for a mandatory column is:

**Completeness = Non-null records / Total records × 100.**

If a table contains 1 million records and 2,000 customer IDs are missing:

Customer ID completeness:

**99.8% completeness: 998,000 non-null customer IDs and 2,000 missing IDs out of one million records.**

However, 99.8% completeness might still be unacceptable for a mandatory financial identifier.

Thresholds should depend on business criticality rather than a universal quality percentage.

### 2.2 Accuracy

Accuracy measures whether the warehouse value correctly represents the authoritative source or real-world entity.

For example:

| Attribute           | Source    | Warehouse | Result |
| ------------------- | --------- | --------- | ------ |
| Outstanding balance | ₹50,000   | ₹50,000   | Pass   |
| Interest amount     | ₹2,500    | ₹2,700    | Fail   |
| Loan tenure         | 36 months | 36 months | Pass   |

Accuracy is difficult to measure using the target table alone. It generally requires an authoritative source, reference dataset, reconciliation process, or independent business calculation.

### 2.3 Validity

Validity checks whether data satisfies predefined constraints.

```sql
SELECT *
FROM fact_loan
WHERE loan_amount <= 0
   OR interest_rate < 0
   OR maturity_date < origination_date;
```

Other examples include invalid currency codes, unsupported transaction statuses, and malformed email addresses.

A record can be valid but inaccurate. For example, an account balance of ₹50,000 may satisfy every validity rule while the actual balance is ₹70,000.

### 2.4 Timeliness and freshness

Timeliness measures whether data is available when the business needs it.

```sql
SELECT
    MAX(source_updated_at) AS latest_source_update,
    MAX(ingested_at) AS latest_ingestion
FROM fact_transactions;
```

In production, I would also monitor source heartbeat, committed watermarks, expected partitions, pipeline completion timestamps, and end-to-end publication latency.

A maximum timestamp alone cannot prove completeness because the latest record may have arrived while thousands of earlier records are missing.

## 3. How do you validate uniqueness?

Uniqueness checks must be based on the defined grain of a table.

For example, if the grain of a transaction fact table is one row per source transaction, the unique key could be:

```text
source_system + transaction_id
```

Transaction ID alone might not be globally unique across multiple source systems.

### 3.1 Detecting duplicate records

```sql
SELECT
    source_system,
    transaction_id,
    COUNT(*) AS record_count
FROM fact_transactions
GROUP BY
    source_system,
    transaction_id
HAVING COUNT(*) > 1;
```

Example result:

| Source     | Transaction ID | Record count |
| ---------- | -------------- | ------------ |
| Oracle     | TXN1001        | 3            |
| PostgreSQL | TXN2001        | 2            |

This represents two duplicate key groups and three excess records.

### 3.2 Deduplicating records

For a CDC pipeline, I would use a reliable source ordering field to identify the latest record.

```sql
WITH ranked_records AS (
    SELECT *,
        ROW_NUMBER() OVER (
            PARTITION BY source_system, transaction_id
            ORDER BY source_version DESC,
                     ingested_at DESC,
                     event_id DESC
        ) AS rn
    FROM staging_transactions
)
SELECT *
FROM ranked_records
WHERE rn = 1;
```

The source version must correctly represent the ordering of changes for the corresponding business key.

Depending on the source, it could be a transaction log position, sequence number, or another monotonically ordered version.

I would not rely exclusively on ingestion timestamps because events can arrive out of order.

### 3.3 Preventing duplicates

In production, I would implement idempotent writes using `MERGE`, deterministic business keys, CDC event deduplication, checkpoint management, and post-load uniqueness validation.

A warehouse should distinguish between:

| Scenario                                      | Expected action            |
| --------------------------------------------- | -------------------------- |
| Identical event replayed                      | Deduplicate                |
| New version of an existing record             | Update                     |
| Same key with conflicting payload and version | Quarantine and investigate |
| Historical SCD Type 2 version                 | Preserve if valid          |
| Duplicate active SCD Type 2 record            | Fail validation            |

Deduplication must follow business semantics. Arbitrarily retaining one record can hide genuine source inconsistencies.

## 4. How do you validate completeness?

Completeness should be validated at multiple levels.

### 4.1 Column-level completeness

```sql
SELECT
    COUNT(*) AS total_records,
    COUNT(customer_id) AS valid_customer_ids,
    COUNT(*) - COUNT(customer_id) AS missing_customer_ids,
    100.0 * COUNT(customer_id)
        / NULLIF(COUNT(*), 0) AS completeness_pct
FROM fact_transactions
WHERE business_date = DATE '2026-12-07';
```

For mandatory fields, I would generally configure a zero-tolerance policy.

I would also validate empty strings, whitespace, placeholder values, and invalid default values because `IS NOT NULL` alone is insufficient.

### 4.2 Record-level completeness

Suppose the source contains one million eligible transactions for a specific extraction window.

| Metric              | Count     |
| ------------------- | --------- |
| Source records      | 1,000,000 |
| Successfully loaded | 985,000   |
| Rejected            | 5,000     |
| Unaccounted records | 10,000    |

The fundamental accounting equation for a simple one-to-one ingestion pipeline is:

**Extracted records = Accepted + Rejected + Explicitly skipped records.**

Every extracted record must have a documented disposition.

The 10,000 unaccounted records indicate an ingestion or reconciliation failure.

For pipelines involving aggregation, deduplication, updates, deletes, or row expansion, the equation must be adapted to the transformation semantics.

### 4.3 Source-to-target record comparison

```sql
SELECT s.transaction_id
FROM source_snapshot s
LEFT JOIN fact_transactions t
    ON s.transaction_id = t.transaction_id
   AND s.source_system = t.source_system
WHERE t.transaction_id IS NULL;
```

This identifies source records missing from the target.

I would also perform the reverse comparison to identify unexpected target records.

Both datasets must represent the same logical extraction window or consistent snapshot; otherwise, ongoing source changes can produce false failures.

### 4.4 Partition-level completeness

Suppose an enterprise receives daily data from 100 branches.

Even if the overall record count looks normal, five branches might not have submitted their transactions.

```sql
SELECT e.branch_id
FROM expected_branches e
WHERE NOT EXISTS (
    SELECT 1
    FROM ingestion_manifest m
    WHERE m.branch_id = e.branch_id
      AND m.business_date = DATE '2026-12-07'
      AND m.status = 'COMPLETED'
);
```

In production, I would use ingestion manifests that track expected files, partitions, business dates, branch identifiers, checksums, record counts, and delivery status.

This also distinguishes a legitimately empty source partition from a missing partition.

## 5. How do you validate referential integrity?

Referential integrity ensures that relationships between tables are valid.

Consider a star schema containing:

[data-warehouse-diagram:quality-dimension-reference-check]

Every foreign key in the fact table should reference a corresponding valid dimension record.

### 5.1 Detecting orphan records

```sql
SELECT
    f.transaction_id,
    f.customer_key
FROM fact_transactions f
LEFT JOIN dim_customer d
    ON f.customer_key = d.customer_key
WHERE d.customer_key IS NULL;
```

Alternatively:

```sql
SELECT f.*
FROM fact_transactions f
WHERE NOT EXISTS (
    SELECT 1
    FROM dim_customer d
    WHERE d.customer_key = f.customer_key
);
```

Example:

| Transaction ID | Customer key | Status        |
| -------------- | ------------ | ------------- |
| TXN001         | 1001         | Valid         |
| TXN002         | 1002         | Valid         |
| TXN003         | 9999         | Orphan record |
| TXN004         | 1005         | Valid         |

The third transaction references a customer that does not exist.

### 5.2 Why database constraints are insufficient

Unlike traditional OLTP databases, modern analytical warehouses frequently do not enforce primary and foreign key constraints.

| Warehouse                 | Primary key enforcement | Foreign key enforcement |
| ------------------------- | ----------------------- | ----------------------- |
| Amazon Redshift           | No                      | No                      |
| Snowflake standard tables | No                      | No                      |
| Snowflake hybrid tables   | Yes                     | Yes                     |
| BigQuery                  | No                      | No                      |

These constraints may also help query optimizers generate efficient execution plans. Incorrectly declaring constraints on invalid data can therefore introduce incorrect query results, not just data quality problems.

Consequently, the ingestion and transformation framework must actively enforce logical integrity. See the [Snowflake hybrid-table constraint distinction](https://docs.snowflake.com/en/sql-reference/constraints).

### 5.3 Handling late-arriving dimensions

Not every missing dimension represents corrupt data.

For example:

- A loan transaction arrives at 10:00 AM.
- The corresponding customer dimension arrives at 10:15 AM.
- The fact pipeline executes at 10:05 AM.

There are three common approaches.

| Approach                            | Advantage                    | Disadvantage                   |
| ----------------------------------- | ---------------------------- | ------------------------------ |
| Reject the fact                     | Strict integrity             | Delays valid transactions      |
| Assign an unknown dimension key     | Preserves financial measures | Requires subsequent correction |
| Create an inferred dimension member | Preserves entity association | Creates additional maintenance |

An unknown dimension record might look like:

```text
customer_key  = -1
customer_name = 'Unknown'
status        = 'Pending resolution'
```

I would retain the original natural key in staging or audit metadata so that unresolved facts can subsequently be linked to the correct dimension.

I would also monitor:

- Unknown dimension percentage.
- Age of unresolved dimension references.
- Number of unresolved records by source.
- Number of facts corrected through reprocessing.

### 5.4 Referential integrity for SCD Type 2

For historical dimensions, validating that a surrogate key exists is not sufficient. The fact must reference the correct historical version.

```sql
SELECT f.transaction_id
FROM fact_transactions f
LEFT JOIN dim_customer d
    ON f.customer_key = d.customer_key
   AND f.transaction_timestamp >= d.effective_start
   AND f.transaction_timestamp < d.effective_end
WHERE d.customer_key IS NULL;
```

This example assumes half-open effective date ranges and a non-null end date.

Additional checks should ensure that historical versions do not overlap and that each business key has at most one current version.

## 6. How would you reconcile financial balances between source and target?

Financial reconciliation is more demanding than ordinary record-count validation.

A warehouse can have the correct number of records while reporting incorrect financial balances.

For example:

| Transaction | Source amount | Warehouse amount |
| ----------- | ------------- | ---------------- |
| TXN001      | ₹10,000       | ₹10,000          |
| TXN002      | ₹20,000       | ₹25,000          |
| TXN003      | ₹30,000       | ₹30,000          |
| **Total**   | **₹60,000**   | **₹65,000**      |

Both systems contain three transactions, but the warehouse overstates the total by ₹5,000.

### 6.1 Define the reconciliation boundary

Before comparing source and target, I would establish the following:

| Parameter            | Example                               |
| -------------------- | ------------------------------------- |
| Business date        | December 7, 2026                      |
| Source system        | Loan Management System                |
| Legal entity         | India Finance                         |
| Currency             | INR                                   |
| Source watermark     | Committed source log position         |
| Target watermark     | Last applied source log position      |
| Record status        | Posted transactions only              |
| Timezone             | Asia/Kolkata                          |
| Reconciliation grain | Account, currency, business date      |
| Calculation rules    | Approved finance business definitions |

This is essential because comparing a continuously changing source with an earlier warehouse snapshot creates misleading differences.

For example, the source might include transactions posted at 11:59 PM while the warehouse only contains transactions committed before 11:30 PM.

That is a freshness discrepancy, not necessarily a financial calculation error.

### 6.2 Implement multilevel reconciliation

I would implement reconciliation at progressively more granular levels.

[data-warehouse-diagram:quality-reconciliation-drilldown]

The objective is to detect failures efficiently and then drill down into the specific records responsible for the discrepancy.

### 6.3 Aggregate-level financial reconciliation

Suppose the source system provides the following daily totals.

| Metric       | Source    | Target    | Difference |
| ------------ | --------- | --------- | ---------- |
| Transactions | 1,000,000 | 1,000,000 | 0          |
| Principal    | ₹50 Cr    | ₹49.98 Cr | -₹2 lakh   |
| Interest     | ₹5 Cr     | ₹5 Cr     | ₹0         |
| Fees         | ₹50 lakh  | ₹50 lakh  | ₹0         |
| Total        | ₹55.50 Cr | ₹55.48 Cr | -₹2 lakh   |

Although the record count matches, principal reconciliation fails.

Example SQL:

```sql
WITH source_totals AS (
    SELECT
        business_date,
        currency,
        COUNT(*) AS record_count,
        SUM(principal_amount) AS principal,
        SUM(interest_amount) AS interest
    FROM source_financial_snapshot
    GROUP BY business_date, currency
),
target_totals AS (
    SELECT
        business_date,
        currency,
        COUNT(*) AS record_count,
        SUM(principal_amount) AS principal,
        SUM(interest_amount) AS interest
    FROM fact_loan_transactions
    GROUP BY business_date, currency
)
SELECT
    COALESCE(s.business_date, t.business_date) AS business_date,
    COALESCE(s.currency, t.currency) AS currency,
    s.record_count AS source_count,
    t.record_count AS target_count,
    s.principal AS source_principal,
    t.principal AS target_principal,
    COALESCE(t.principal, 0)
        - COALESCE(s.principal, 0) AS principal_difference,
    COALESCE(t.interest, 0)
        - COALESCE(s.interest, 0) AS interest_difference,
    CASE
        WHEN s.business_date IS NULL THEN 'MISSING_SOURCE'
        WHEN t.business_date IS NULL THEN 'MISSING_TARGET'
        WHEN s.record_count <> t.record_count THEN 'COUNT_MISMATCH'
        WHEN s.principal IS NULL OR t.principal IS NULL THEN 'INVALID_TOTAL'
        WHEN s.interest IS NULL OR t.interest IS NULL THEN 'INVALID_TOTAL'
        WHEN s.principal <> t.principal THEN 'AMOUNT_MISMATCH'
        WHEN s.interest <> t.interest THEN 'AMOUNT_MISMATCH'
        ELSE 'MATCHED'
    END AS reconciliation_status
FROM source_totals s
FULL OUTER JOIN target_totals t
    ON s.business_date = t.business_date
   AND s.currency = t.currency;
```

A `FULL OUTER JOIN` is important because an inner join could silently exclude an entire missing business date or currency.

This example assumes a one-to-one logical transaction model, mandatory grouping keys, non-null financial measures, and aligned source and target snapshots.

### 6.4 Why grand-total reconciliation is insufficient

Consider the following:

| Account   | Source balance | Target balance | Difference |
| --------- | -------------- | -------------- | ---------- |
| Account A | ₹1,00,000      | ₹1,10,000      | +₹10,000   |
| Account B | ₹2,00,000      | ₹1,90,000      | -₹10,000   |
| Account C | ₹3,00,000      | ₹3,00,000      | ₹0         |
| **Total** | **₹6,00,000**  | **₹6,00,000**  | **₹0**     |

**Net difference: ₹0. Absolute discrepancy: ₹20,000.**

The aggregate reconciliation passes, but two accounts contain incorrect balances.

Therefore, I would monitor both:

**Net difference = sum of (Target amount − Source amount).**

**Absolute discrepancy = sum of absolute(Target amount − Source amount).**

I would also monitor the number of mismatched accounts and the maximum individual discrepancy.

### 6.5 Balance roll-forward reconciliation

For financial accounts, I would validate that the closing balance can be derived from the opening balance and all relevant movements.

For a simplified loan principal balance:

**Closing principal = Opening principal + Disbursements − Principal repayments − Write-offs + Net adjustments.**

#### Daily loan principal reconciliation

All amounts in ₹ lakh

Expected closing balance

**₹1.04 crore**

If the warehouse reports ₹1.03 crore, there is an unexplained ₹1 lakh difference.

Example SQL:

```sql
SELECT
    account_id,
    business_date,
    opening_balance,
    closing_balance,
    opening_balance
        + disbursements
        - principal_repayments
        - write_offs
        + adjustments AS expected_closing_balance,
    closing_balance - (
        opening_balance
        + disbursements
        - principal_repayments
        - write_offs
        + adjustments
    ) AS unexplained_difference
FROM fact_daily_loan_balance
WHERE closing_balance <> (
    opening_balance
    + disbursements
    - principal_repayments
    - write_offs
    + adjustments
);
```

The exact equation depends on the product. A deposit account, loan account, general ledger account, and credit card account may require different business rules.

### 6.6 Record-level reconciliation using hashes

For billions of records, comparing every column individually can be expensive.

One option is to generate deterministic hashes from relevant attributes.

Conceptually:

```text
record_hash = SHA256(
    canonical_transaction_id,
    canonical_principal_amount,
    canonical_interest_amount,
    canonical_currency,
    canonical_transaction_status
)
```

The process is:

1. Generate hashes from canonical source records.
2. Generate equivalent hashes from target records.
3. Join on the business key.
4. Compare the hashes.
5. Perform detailed column-level comparisons for mismatches.

Both systems must use identical representations for nulls, decimal precision, timestamps, whitespace, character encoding, and field ordering. The serialization must also avoid ambiguous concatenations.

Hashes reduce comparison overhead but do not eliminate the cost of reading data, and hash collisions remain theoretically possible.

For regulatory or financial certification, I would use hashes as an efficient comparison mechanism alongside independently calculated control totals and exact comparisons where required.

### 6.7 Financial reconciliation tolerances

Not every discrepancy has the same business significance.

| Rule                              | Illustrative tolerance               |
| --------------------------------- | ------------------------------------ |
| Duplicate ledger transaction      | Zero                                 |
| Missing posted transaction        | Zero                                 |
| Account principal mismatch        | Zero                                 |
| Debit-credit imbalance            | Zero                                 |
| Currency conversion rounding      | Approved currency-specific tolerance |
| Noncritical descriptive attribute | Business-defined threshold           |

Financial amounts should use fixed-precision `DECIMAL` or `NUMERIC` types rather than binary floating-point types.

For currency conversion, reconciliation should use consistent exchange rates, rate timestamps, and rounding rules.

I would not automatically ignore differences below ₹1 or any arbitrary threshold unless finance has explicitly approved that tolerance.

## 7. How do you detect anomalies in daily ingestion volumes?

Traditional rule-based validation is insufficient when data volumes naturally fluctuate.

Suppose the daily transaction volume is approximately one million records.

Illustrative pattern: investigate an unexpected low-volume day and a later high-volume spike against the normal one-million-record baseline.

Day 8 could indicate:

- A failed source extraction.
- Missing Kafka events or partitions.
- A source connectivity issue.
- An incorrect incremental watermark.
- A partially completed ingestion job.

Day 11 could indicate duplicate ingestion, overlapping backfills, accidental full loads, or a genuine business event.

An anomaly identifies unusual behavior; it does not automatically establish that the data is incorrect.

### 7.1 Static threshold-based monitoring

The simplest approach is to configure acceptable limits.

```text
Minimum daily records: 800,000
Maximum daily records: 1,200,000
```

Advantages:

- Easy to implement.
- Easy to understand.
- Low computational overhead.

Disadvantages:

- Does not adapt to business growth.
- Generates false positives during holidays.
- Requires frequent manual adjustment.
- May miss gradual deterioration.

I would use static thresholds for absolute constraints, such as a critical source unexpectedly producing zero records.

### 7.2 Percentage deviation from historical averages

Suppose the previous seven-day average is one million records.

Today's ingestion volume is 700,000.

**Volume deviation = (700,000 − 1,000,000) / 1,000,000 × 100 = −30%.**

If the acceptable deviation is ±20%, the ingestion volume is anomalous.

| Illustrative volume check | Value |
| --- | --- |
| Expected daily count | 1,000,000 |
| Actual daily count | 700,000 |
| Allowed deviation | ±20% |
| Acceptable range | 800,000–1,200,000 |
| Actual deviation | −30% |
| Outcome | Anomaly for investigation |

### 7.3 Rolling average and standard deviation

A more adaptive approach uses historical statistics.

**Historical mean = μ.**

**Historical standard deviation = σ.**

Expected range:

**Illustrative expected range = [μ − 3σ, μ + 3σ].**

Suppose:

| Parameter          | Value     |
| ------------------ | --------- |
| Historical mean    | 1,000,000 |
| Standard deviation | 50,000    |
| Lower threshold    | 850,000   |
| Upper threshold    | 1,150,000 |
| Today's volume     | 700,000   |

The Z-score is:

**Z-score = (Observed count − Mean) / Standard deviation = (700,000 − 1,000,000) / 50,000 = −6.**

Today's volume is six standard deviations below the historical mean.

```sql
WITH historical_stats AS (
    SELECT
        dataset_name,
        AVG(record_count) AS avg_count,
        STDDEV_SAMP(record_count) AS std_count,
        COUNT(*) AS baseline_days
    FROM ingestion_metrics
    WHERE business_date >= DATE '2026-11-07'
      AND business_date < DATE '2026-12-07'
      AND quality_status = 'ACCEPTED'
    GROUP BY dataset_name
)
SELECT
    m.dataset_name,
    m.record_count,
    h.avg_count,
    h.std_count,
    CASE
        WHEN h.dataset_name IS NULL
          OR h.baseline_days < 14
            THEN 'INSUFFICIENT_HISTORY'
        WHEN h.std_count = 0
          AND m.record_count <> h.avg_count
            THEN 'ANOMALY'
        WHEN ABS(m.record_count - h.avg_count)
             > 3 * h.std_count
            THEN 'ANOMALY'
        ELSE 'NORMAL'
    END AS anomaly_status
FROM ingestion_metrics m
LEFT JOIN historical_stats h
    ON m.dataset_name = h.dataset_name
WHERE m.business_date = DATE '2026-12-07';
```

This example assumes one finalized volume metric per dataset per business date.

However, standard deviation-based methods can perform poorly when distributions are highly skewed, seasonal, or affected by historical outliers.

### 7.4 Seasonality-aware anomaly detection

Consider a financial institution where weekday and weekend transaction volumes differ significantly.

Illustrative weekly pattern: weekday and weekend baselines differ; do not assume one threshold is appropriate for every day.

A Sunday volume of 250,000 is perfectly normal, but a general rolling average might incorrectly classify it as anomalous.

I would account for:

- Day-of-week patterns.
- Month-end and quarter-end financial processing.
- Public holidays.
- Seasonal business activity.
- Planned maintenance and source downtime.
- Historical backfills.
- Long-term business growth.

More advanced approaches include median absolute deviation (MAD), exponential moving averages, seasonal time-series forecasting, and machine-learning-based anomaly detection.

AWS Glue Data Quality, for example, supports historical metric collection and anomaly detection for metrics such as row count and other data quality statistics.

### 7.5 Monitor more than record counts

Record count alone cannot detect all ingestion anomalies.

| Metric                         | Problem detected                      |
| ------------------------------ | ------------------------------------- |
| Row count                      | Missing or duplicated ingestion       |
| Distinct business keys         | Unexpected duplication                |
| Total transaction amount       | Financial discrepancy                 |
| Null percentage                | Source schema or transformation issue |
| Minimum and maximum timestamps | Incorrect watermark                   |
| Number of source partitions    | Missing regions or branches           |
| Average transaction amount     | Distribution shift                    |
| Schema column count            | Unexpected schema changes             |
| Status distribution            | Incorrect transformation or mapping   |
| CDC lag                        | Delayed source event processing       |
| Rejection percentage           | Deteriorating data validity           |
| Ingestion duration             | Performance degradation               |

For example, a pipeline might normally ingest one million transactions, of which 95% have status `COMPLETED`.

If the next batch also contains one million transactions but 80% suddenly have status `UNKNOWN`, row-count validation passes while distribution monitoring detects the problem.

In production, I would calculate metrics at dataset, partition, source system, and business entity levels.

## 8. How do you handle rejected records?

I would never silently discard rejected records from an enterprise data pipeline.

A rejection must be traceable, explainable, recoverable, and auditable.

### 8.1 Quarantine architecture

[data-warehouse-diagram:quality-quarantine-recovery]

The quarantine area can be implemented using a dedicated warehouse schema, S3/GCS object storage, Iceberg or Delta tables, or a Kafka dead-letter topic for streaming pipelines.

I would distinguish between a transient processing failure and a permanently invalid record.

### 8.2 Rejected-record table design

```sql
CREATE TABLE dq_rejected_records (
    rejection_id       VARCHAR(100),
    pipeline_id        VARCHAR(100),
    run_id             VARCHAR(100),
    source_system      VARCHAR(100),
    dataset_name       VARCHAR(100),
    business_key       VARCHAR(200),
    source_version     VARCHAR(200),
    rule_id            VARCHAR(100),
    error_code         VARCHAR(100),
    error_message      VARCHAR(2000),
    payload_reference  VARCHAR(2000),
    business_date      DATE,
    rejected_at        TIMESTAMP,
    retry_count        INTEGER,
    resolution_status  VARCHAR(50),
    resolved_at        TIMESTAMP
);
```

Example records:

| Business key | Error code | Reason                | Resolution      |
| ------------ | ---------- | --------------------- | --------------- |
| TXN001       | DQ001      | Missing customer ID   | Pending         |
| TXN002       | DQ002      | Invalid currency      | Pending         |
| TXN003       | DQ003      | Duplicate transaction | Resolved        |
| TXN004       | DQ004      | Missing dimension     | Retry scheduled |

Rather than unnecessarily duplicating sensitive customer or financial information, I would store a protected reference to the original payload when possible.

### 8.3 Classify rejected records

| Failure category        | Example                    | Handling                       |
| ----------------------- | -------------------------- | ------------------------------ |
| Schema failure          | Invalid column type        | Quarantine and investigate     |
| Missing mandatory field | NULL transaction ID        | Reject                         |
| Late-arriving dimension | Customer not yet available | Retry or inferred member       |
| Duplicate event         | Replayed CDC message       | Deduplicate and audit          |
| Invalid business value  | Unsupported currency       | Quarantine                     |
| Infrastructure failure  | Database timeout           | Automated retry                |
| Financial inconsistency | Unbalanced ledger entry    | Block publication and escalate |

### 8.4 How should rejected records be reprocessed?

The recovery mechanism should be idempotent and should execute the same validations as the original pipeline.

For example:

```text
PENDING
   ↓
REPROCESSING
   ↓
VALIDATED
   ↓
COMMITTED
   ↓
RESOLVED
```

If validation fails again, the record returns to quarantine with an updated failure reason and retry count.

For CDC pipelines, replaying older rejected events creates an additional risk: they may overwrite newer successfully processed versions.

Therefore, the target write must enforce a version condition, conceptually:

```text
WHEN MATCHED
 AND source.source_version > target.source_version
THEN UPDATE ...
```

An older rejected event should not replace a newer valid target record. Historical changes that still need to be preserved should follow the appropriate temporal modeling or correction process.

The rejection should only be marked resolved after the corresponding target commit has succeeded.

### 8.5 Should valid records continue processing?

Suppose a batch contains one million records:

| One-million-record example | Records | Percentage |
| --- | --- | --- |
| Accepted | 999,500 | 99.95% |
| Rejected | 500 | 0.05% |

Should the entire batch fail because of 500 rejected records?

It depends on the business requirements.

For clickstream analytics, publishing 99.95% of records might be acceptable.

For a general ledger, publishing incomplete financial transactions could produce materially incorrect balances.

| Dataset              | Possible policy                        |
| -------------------- | -------------------------------------- |
| Clickstream events   | Publish valid records within tolerance |
| Marketing attributes | Warn and continue                      |
| Customer master      | Quarantine affected records            |
| Loan repayments      | Block affected financial publication   |
| General ledger       | Fail the affected accounting batch     |
| Regulatory reports   | Block until mandatory checks pass      |

The correct approach is to define dataset-specific quality contracts rather than applying a single threshold across the enterprise.

## 9. How do you handle automated quality failures?

A mature data quality framework must do more than generate alerts. It must make intelligent decisions about whether to continue, retry, quarantine, stop publication, or escalate.

### 9.1 Define quality severity levels

| Severity      | Example                           | Automated action                             |
| ------------- | --------------------------------- | -------------------------------------------- |
| P0 – Critical | General ledger does not balance   | Block publication and page on-call engineer  |
| P1 – High     | Missing daily financial partition | Block affected dataset and initiate recovery |
| P2 – Medium   | Unusual ingestion volume          | Investigate; continue if policy permits      |
| P3 – Low      | Missing optional descriptions     | Log and continue                             |
| Informational | Normal metric variation           | Store for historical analysis                |

Severity should be determined by business impact, not simply by the number of failed records.

A single incorrect financial transaction could be more important than 100,000 missing optional marketing attributes.

### 9.2 Automated failure handling workflow

[data-warehouse-diagram:quality-severity-failure-routing]

### 9.3 Fail-open versus fail-closed

There are two fundamental failure policies.

| Aspect                | Fail-open                            | Fail-closed                   |
| --------------------- | ------------------------------------ | ----------------------------- |
| Behavior              | Continue despite quality failure     | Block publication             |
| Availability          | Higher                               | Potentially lower             |
| Data correctness risk | Higher                               | Lower                         |
| Suitable for          | Noncritical analytics                | Financial and regulatory data |
| Example               | Missing optional customer attributes | Incorrect account balances    |

I would generally use fail-closed for mandatory financial integrity checks and fail-open within approved tolerances for noncritical analytics.

I would also distinguish between a failed quality rule and a quality engine that could not execute. If the engine itself is unavailable, a mandatory check cannot be assumed to have passed.

### 9.4 Automated recovery

| Failure                      | Recovery mechanism                                |
| ---------------------------- | ------------------------------------------------- |
| Network timeout              | Retry with exponential backoff                    |
| Missing source file          | Poll source or wait for completion manifest       |
| Missing dimension            | Refresh dimension and replay facts                |
| Duplicate CDC event          | Idempotent deduplication                          |
| Temporary warehouse overload | Retry or use isolated compute                     |
| Incorrect watermark          | Replay from last verified checkpoint              |
| Missing historical partition | Trigger targeted backfill                         |
| Invalid transformation logic | Correct code, deploy and reprocess                |
| Financial mismatch           | Identify discrepancy, correct and reconcile again |

Retries should be bounded. Retrying a deterministic data quality failure ten times will not fix an invalid transaction.

I would automatically retry transient failures but escalate persistent business-rule violations.

## 10. How would you build a metadata-driven data quality framework?

For an enterprise with thousands of tables, I would avoid embedding separate validation logic manually inside every pipeline.

Instead, I would create a centralized rule registry and reusable execution engine.

[data-warehouse-diagram:quality-metadata-execution-framework]

### 10.1 Framework components

| Component              | Responsibility                                     |
| ---------------------- | -------------------------------------------------- |
| Rule registry          | Defines validation rules and thresholds            |
| Rule execution engine  | Generates and executes SQL or Spark validations    |
| Metrics repository     | Stores historical quality metrics                  |
| Reconciliation engine  | Compares source and target datasets                |
| Quarantine manager     | Tracks rejected records                            |
| Publication controller | Decides whether data can be published              |
| Alerting service       | Notifies appropriate owners                        |
| Recovery engine        | Executes retries, replays and backfills            |
| Quality dashboard      | Visualizes failures and trends                     |
| Data catalog           | Exposes ownership, quality and lineage information |

### 10.2 Data quality rule configuration

```sql
CREATE TABLE dq_rule_config (
    rule_id            VARCHAR(100),
    dataset_name       VARCHAR(200),
    column_name        VARCHAR(200),
    rule_type          VARCHAR(100),
    rule_expression    VARCHAR(4000),
    threshold_value    DECIMAL(20, 6),
    severity           VARCHAR(20),
    failure_action     VARCHAR(50),
    execution_stage    VARCHAR(50),
    execution_scope    VARCHAR(50),
    owner              VARCHAR(200),
    rule_version       INTEGER,
    is_active          BOOLEAN
);
```

Example configuration:

| Rule ID | Dataset      | Rule                           | Threshold     | Action |
| ------- | ------------ | ------------------------------ | ------------- | ------ |
| R001    | fact_loan    | Loan ID completeness           | 100%          | Fail   |
| R002    | fact_loan    | Duplicate business keys        | 0             | Fail   |
| R003    | fact_loan    | Customer referential integrity | 100%          | Fail   |
| R004    | fact_loan    | Principal reconciliation       | ₹0 difference | Fail   |
| R005    | fact_loan    | Daily volume deviation         | ±20%          | Warn   |
| R006    | dim_customer | Email completeness             | 95%           | Warn   |

Instead of modifying the core ETL application whenever a new rule is introduced, I could register a new configuration entry.

A YAML-based alternative would be:

```yaml
dataset: fact_loan_transactions
owner: finance_data_engineering
criticality: high

rules:
  - id: loan_id_not_null
    type: completeness
    column: loan_id
    threshold: 1.0
    severity: critical
    action: block_publication

  - id: transaction_unique
    type: uniqueness
    columns:
      - source_system
      - transaction_id
    threshold: 1.0
    severity: critical
    action: block_publication

  - id: customer_integrity
    type: referential_integrity
    column: customer_key
    reference_table: dim_customer
    reference_column: customer_key
    threshold: 1.0
    action: quarantine

  - id: principal_reconciliation
    type: aggregate_match
    column: principal_amount
    reference_dataset: source_loan_snapshot
    group_by:
      - business_date
      - currency
    tolerance: 0
    action: block_publication

  - id: ingestion_volume
    type: volume_anomaly
    lookback_days: 30
    deviation_threshold: 0.20
    action: warn
```

The rule configuration should be version-controlled, reviewed, tested, and associated with a business owner.

Arbitrary SQL expressions in metadata should also be restricted to trusted, reviewed definitions.

### 10.3 Rule execution results

```sql
CREATE TABLE dq_rule_results (
    run_id             VARCHAR(100),
    pipeline_id        VARCHAR(100),
    dataset_name       VARCHAR(200),
    rule_id            VARCHAR(100),
    rule_version       INTEGER,
    business_date      DATE,
    evaluated_records  BIGINT,
    failed_records     BIGINT,
    observed_value     DECIMAL(30, 10),
    expected_value     DECIMAL(30, 10),
    execution_status   VARCHAR(30),
    quality_status     VARCHAR(30),
    failure_reason     VARCHAR(2000),
    executed_at        TIMESTAMP,
    duration_seconds   INTEGER
);
```

I would store execution status separately from quality status.

For example:

| Execution status | Quality status | Meaning                                      |
| ---------------- | -------------- | -------------------------------------------- |
| SUCCESS          | PASS           | Rule executed and passed                     |
| SUCCESS          | FAIL           | Rule executed and found invalid data         |
| FAILED           | UNKNOWN        | Rule could not execute                       |
| SUCCESS          | NOT_APPLICABLE | Rule does not apply to this dataset or batch |

This prevents infrastructure failures from being incorrectly reported as successful validations.

## 11. How would you integrate data quality with Airflow?

Airflow can orchestrate validation, reconciliation, publication, notification, and recovery activities.

A typical production DAG would be:

[data-warehouse-diagram:quality-airflow-validation-dag]

A simplified Airflow dependency implementation:

```python
extract_source >> load_raw >> validate_raw >> transform_staging

quality_tasks = [
    validate_business_rules,
    reconcile_financial_balances,
    validate_referential_integrity,
]
transform_staging >> quality_tasks
quality_tasks >> evaluate_quality_gate
evaluate_quality_gate >> publish_curated
```

The following is conceptual Python code for a quality gate:

```python
def evaluate_quality_gate(run_id):
    results = load_quality_results(run_id)
    ensure_all_required_rules_executed(results)

    blocking_failures = [
        result
        for result in results
        if result["failure_action"] == "block_publication"
        and (
            result["execution_status"] != "SUCCESS"
            or result["quality_status"] not in ("PASS", "NOT_APPLICABLE")
        )
    ]

    if blocking_failures:
        send_quality_alert(run_id, blocking_failures)
        raise RuntimeError(f"Publication blocked for run {run_id}")

    return True
```

In production, I would implement failure callbacks, bounded retries, task timeouts, lineage tracking, and separate recovery DAGs.

The code above illustrates the orchestration pattern rather than a complete executable Airflow application.

### 11.1 Atomic publication

One important production consideration is that unvalidated data should not become visible to reporting consumers.

I would implement the following sequence:

[data-warehouse-diagram:quality-atomic-publication]

Possible implementation strategies include transactional writes, atomic table replacement where supported, versioned tables, snapshot-based publication, and controlled serving views.

The exact implementation depends on the warehouse.

If validation fails, consumers continue reading the previous certified version. However, dashboards must clearly expose the latest certified data timestamp so users do not mistake stale data for fresh data.

For CDC pipelines, ingestion checkpoints and publication watermarks may be maintained separately. An ingestion checkpoint can advance once the source data has been durably captured, while the publication watermark advances only after successful validation and publication.

## 12. Data quality monitoring dashboard

I would build a centralized dashboard showing technical and business-level data quality metrics.

An illustrative production dashboard might look like this:

### Enterprise data quality

| Hypothetical daily snapshot | Value |
| --- | --- |
| Rule pass rate | 99.25% (1,985 / 2,000) |
| Critical failures | 3; affected publication blocked |
| Processed records | 250 million across 120 pipelines |
| Rejected records | 12,500 (0.005%) |

| Business domain | Illustrative quality score |
| --- | --- |
| Customer | 99.9% |
| Transactions | 99.7% |
| Loan servicing | 98.6% |
| General ledger | 96.5% |
| Marketing | 99.8% |

| Illustrative critical incident | Evidence |
| --- | --- |
| General ledger mismatch | ₹2,00,000 unexplained difference |
| Missing loan repayment partition | Branch 042; publication blocked |
| Duplicate payment IDs | 125 duplicate keys |

These are sample dashboard values, not measurements from a connected system.

Important operational metrics include:

| Metric                            | Purpose                                              |
| --------------------------------- | ---------------------------------------------------- |
| Data quality pass rate            | Overall validation performance                       |
| Critical rule failure count       | Business-critical correctness                        |
| Mean time to detect (MTTD)        | Detection effectiveness                              |
| Mean time to resolve (MTTR)       | Recovery effectiveness                               |
| Data freshness SLA compliance     | Availability and timeliness                          |
| Rejected-record age               | Unresolved quality backlog                           |
| Financial reconciliation variance | Financial correctness                                |
| Recurring failure rate            | Persistent pipeline problems                         |
| Quality rule coverage             | Percentage of critical datasets and fields monitored |
| Quality execution cost            | Cost efficiency of validation framework              |

A global quality score should never override a critical failure.

Even a 99.99% rule pass rate is unacceptable if the failed rule is a mandatory general ledger reconciliation.

## 13. Which tools would you use?

The technology selection depends on the architecture, execution engine, data volumes, and business requirements.

| Tool                            | Primary use case                              |
| ------------------------------- | --------------------------------------------- |
| Great Expectations              | Declarative data validation                   |
| Apache Deequ                    | Large-scale Spark-based data quality          |
| Soda                            | SQL-based data quality and monitoring         |
| dbt tests                       | Warehouse-native transformation validation    |
| AWS Glue Data Quality           | Managed AWS ETL data quality                  |
| Snowflake Data Metric Functions | Warehouse-native quality metrics              |
| BigQuery data quality scans     | Managed data quality validation               |
| Apache Airflow                  | Validation orchestration and recovery         |
| Monte Carlo                     | Data observability                            |
| Splunk / Grafana                | Centralized monitoring and alerting           |
| Custom SQL framework            | Complex business and financial reconciliation |

### 13.1 AWS Glue Data Quality example

AWS Glue supports rule types for completeness, uniqueness, referential integrity, aggregate matching, row-count matching, and other validations. See the [DQDL rule reference](https://docs.aws.amazon.com/glue/latest/dg/dqdl-rule-types.html).

An illustrative DQDL ruleset:

```text
Rules = [
    IsComplete "transaction_id",
    IsComplete "customer_id",
    IsUnique "transaction_id",
    RowCount > 0,
    ColumnValues "principal_amount" >= 0,
    ColumnValues "currency" in ["INR", "USD", "EUR"]
]
```

This example assumes transaction IDs are globally unique and principal amounts cannot be negative under the particular dataset's business rules.

I would still implement specialized financial reconciliation through warehouse-native SQL or Spark when generic rules cannot express the required accounting semantics.

### 13.2 PySpark implementation example

For a distributed ETL framework:

```python
from pyspark.sql import functions as F

metrics = (
    df.agg(
        F.count("*").alias("total_records"),
        F.count("transaction_id").alias("non_null_transaction_ids"),
        F.countDistinct("transaction_id").alias("distinct_transaction_ids"),
        F.sum(F.when(F.col("principal_amount").isNull(), 1).otherwise(0))
            .alias("missing_amounts"),
        F.sum(F.when(F.col("principal_amount") < 0, 1).otherwise(0))
            .alias("negative_amounts"),
        F.sum("principal_amount").alias("total_principal"),
    )
    .first()
    .asDict()
)

total = metrics["total_records"]
if total == 0:
    raise ValueError("Unexpected empty dataset")

missing_ids = total - metrics["non_null_transaction_ids"]
excess_duplicate_ids = (
    metrics["non_null_transaction_ids"] - metrics["distinct_transaction_ids"]
)
```

This example assumes globally unique transaction IDs. For multiple source systems, use the actual composite business key; null-key completeness and duplicate-key checks are separate.

Combining multiple metrics into one aggregation reduces repeated reads compared with issuing a separate Spark action for every rule.

However, exact distinct counting can still require significant distributed aggregation and shuffle.

## 14. How would you scale data quality checks for billions of records?

Suppose the enterprise warehouse contains:

| Parameter                | Scale      |
| ------------------------ | ---------- |
| Total warehouse storage  | 500 TB     |
| Daily ingestion          | 5 TB       |
| Tables                   | 5,000      |
| Daily records            | 10 billion |
| Configured quality rules | 25,000     |

Running every quality rule against every complete table every day would be prohibitively expensive.

I would implement the following optimizations.

### 14.1 Incremental validation

Validate newly inserted or modified data rather than scanning the complete historical table for every execution.

```sql
SELECT
    COUNT(*) AS record_count,
    COUNT(transaction_id) AS valid_ids,
    SUM(transaction_amount) AS total_amount
FROM fact_transactions
WHERE ingestion_date = DATE '2026-12-07';
```

However, validating only the incoming partition cannot detect duplicates against existing historical partitions.

For global uniqueness, I would compare incoming keys against relevant existing target keys or maintain an appropriate key registry.

I would combine incremental validation with periodic full-table certification.

### 14.2 Partition-level metrics

Maintain a data quality summary table containing:

```text
dataset_name
partition_date
source_system
record_count
distinct_key_count
null_count
minimum_timestamp
maximum_timestamp
financial_sum
quality_status
```

This allows anomaly detection and historical comparisons without repeatedly scanning the underlying fact tables.

Some metrics, such as sums and record counts, can be combined across disjoint partitions. Distinct counts cannot generally be summed because the same key may exist in multiple partitions.

### 14.3 Combine validations into fewer queries

An inefficient approach would issue independent queries for:

```sql
SELECT COUNT(*) FROM fact_transactions;

SELECT COUNT(customer_id) FROM fact_transactions;

SELECT SUM(transaction_amount) FROM fact_transactions;
```

A more efficient approach combines compatible metrics:

```sql
SELECT
    COUNT(*) AS total_records,
    COUNT(customer_id) AS valid_customers,
    SUM(transaction_amount) AS total_amount,
    MIN(transaction_amount) AS minimum_amount,
    MAX(transaction_amount) AS maximum_amount
FROM fact_transactions
WHERE business_date = DATE '2026-12-07';
```

This allows the engine to compute several metrics during the same logical scan.

### 14.4 Hierarchical reconciliation

Instead of immediately performing a billion-row source-to-target join:

1. Compare source and target control totals at the required business grain.
2. Identify mismatched partitions or accounts to narrow the scope.
3. Compare key sets and record hashes within the suspicious segments.
4. Execute exact record-level comparisons to locate individual discrepancies.

This approach minimizes expensive distributed joins and network redistribution.

However, because aggregate differences can cancel each other, hierarchical reconciliation is a diagnostic optimization rather than a substitute for mandatory account-level or record-level controls.

### 14.5 Use approximate metrics carefully

Approximate distinct counts and statistical sampling can help profile large datasets.

| Validation                         | Approximation acceptable? |
| ---------------------------------- | ------------------------- |
| Estimated customer cardinality     | Yes                       |
| Data distribution monitoring       | Yes                       |
| Exploratory anomaly detection      | Yes                       |
| Financial balance reconciliation   | No                        |
| Mandatory primary key uniqueness   | No                        |
| Regulatory reporting certification | No                        |

Sampling is particularly dangerous when searching for extremely rare but financially significant errors.

### 14.6 Isolate data quality workloads

Data quality queries themselves can create considerable warehouse contention.

I would run expensive validations using:

- Dedicated Snowflake virtual warehouses.
- Separate BigQuery compute reservations where appropriate.
- Dedicated Redshift workload management queues or isolated compute where supported.
- Spark clusters for large-scale external reconciliation.
- Lower-priority scheduling for noncritical full-table profiling.

Critical pre-publication checks should have sufficient compute capacity to meet the data freshness SLA.

## 15. End-to-end production example: loan management data warehouse

Consider an enterprise financial platform containing multiple source systems.

| Component             | Technology                       |
| --------------------- | -------------------------------- |
| Transactional systems | Oracle and PostgreSQL            |
| CDC                   | Debezium                         |
| Event transport       | Kafka                            |
| Raw storage           | Amazon S3 and Apache Iceberg     |
| Processing            | Spark on EMR                     |
| Data warehouse        | Redshift, Snowflake or BigQuery  |
| Orchestration         | Airflow                          |
| Monitoring            | Centralized metrics and alerting |

### Stage 1: Source extraction

Capture the source snapshot or CDC range, including source control totals.

```text
Business date:        2026-12-07
Source transactions:  5,000,000
Principal amount:     ₹250 crore
Interest amount:      ₹25 crore
```

### Stage 2: Raw ingestion

Validate schema, source event counts, source offsets, extraction manifests, and duplicate event identifiers.

### Stage 3: Silver transformation

Normalize data types, deduplicate CDC events, validate transaction status, standardize currency codes, and quarantine invalid records.

Suppose the batch result is:

| Metric              | Count     |
| ------------------- | --------- |
| Raw records         | 5,000,000 |
| Accepted records    | 4,999,800 |
| Rejected records    | 200       |
| Unaccounted records | 0         |

The ingestion accounting passes, but the financial dataset is not yet certified.

### Stage 4: Gold transformation

Associate transactions with valid customer, loan, product, branch, and date dimensions.

Validate historical dimension references and enforce fact-table grain.

### Stage 5: Financial reconciliation

Suppose the source principal is ₹250 crore, but the accepted target principal is ₹249.99 crore.

| Loan principal reconciliation | Value |
| --- | --- |
| Source principal | ₹250 crore |
| Accepted target principal | ₹249.99 crore |
| Unreconciled amount | ₹1,00,000 |
| Approved tolerance | ₹0 |
| Publication | Blocked |

Even though 99.996% of records were accepted, publication is blocked because financial reconciliation failed.

### Stage 6: Automated investigation

The framework should identify which accounts and transactions contribute to the difference, correlate them with rejected records, and determine the root cause.

Suppose the 200 rejected transactions failed because a customer dimension had not yet been refreshed.

### Stage 7: Recovery

Refresh the missing dimension, replay the affected transactions, perform idempotent target writes, and rerun all relevant validations.

If the 200 transactions account for the entire ₹1 lakh discrepancy, successful recovery produces:

| Metric                      | Before recovery | After recovery |
| --------------------------- | --------------- | -------------- |
| Accepted records            | 4,999,800       | 5,000,000      |
| Unresolved rejected records | 200             | 0              |
| Principal                   | ₹249.99 Cr      | ₹250 Cr        |
| Financial discrepancy       | ₹1,00,000       | ₹0             |
| Publication status          | Blocked         | Certified      |

The warehouse can now publish the validated financial dataset and advance the publication watermark.

## 16. Important production considerations

| Consideration     | Recommended implementation                                                  |
| ----------------- | --------------------------------------------------------------------------- |
| Auditability      | Preserve rule versions, source watermarks, results and remediation history  |
| Security          | Encrypt quarantine data and restrict access to sensitive payloads           |
| Data lineage      | Track source-to-target relationships and affected consumers                 |
| Ownership         | Assign a technical owner and business data steward                          |
| Idempotency       | Make validation, replay and correction retry-safe                           |
| Concurrency       | Validate the exact immutable snapshot intended for publication              |
| Data contracts    | Define mandatory fields, schema, grain, freshness and quality requirements  |
| Rule testing      | Test validation logic using known good and intentionally corrupted datasets |
| Alert fatigue     | Deduplicate incidents and group related failures                            |
| False positives   | Incorporate business calendars and operational context                      |
| Disaster recovery | Persist audit metadata and support deterministic reprocessing               |
| Cost management   | Combine queries, prune partitions and validate incrementally                |
| Compliance        | Apply retention policies and preserve required financial evidence           |
| Overrides         | Require authorized, time-limited, audited exceptions                        |
| Downstream impact | Block dependent reports when mandatory upstream certification fails         |

One particularly important principle is that data quality monitoring must itself be monitored.

If the quality engine stops executing, an empty failure dashboard does not mean the data is healthy.

I would therefore track the last successful rule execution, expected versus executed rule counts, validation coverage, and monitoring heartbeat.

## 17. Data quality vs reconciliation vs data observability

These concepts are related but serve different purposes.

| Aspect             | Data quality                  | Data reconciliation                            | Data observability                        |
| ------------------ | ----------------------------- | ---------------------------------------------- | ----------------------------------------- |
| Objective          | Validate correctness          | Verify agreement between datasets              | Detect and understand unexpected behavior |
| Main question      | Is this data valid?           | Does this data match the authoritative source? | Is this data behaving normally?           |
| Approach           | Explicit business rules       | Counts, amounts, keys and balance comparisons  | Metrics, statistical patterns and lineage |
| Example            | Transaction ID cannot be NULL | Source and target principal must match         | Daily ingestion dropped by 70%            |
| Failure handling   | Reject or block               | Investigate discrepancies                      | Alert and identify affected dependencies  |
| Business knowledge | Often required                | Essential                                      | Sometimes inferred statistically          |

An enterprise data warehouse needs all three.

Data observability detects unusual behavior, data quality determines whether explicit expectations have been violated, and reconciliation establishes whether the warehouse agrees with authoritative systems.

## 18. Interview-ready answer

> I would implement a centralized, metadata-driven data quality and reconciliation framework integrated throughout the enterprise data warehouse lifecycle.
>
> At the raw layer, I would validate schema, extraction completeness, source offsets, file manifests, and ingestion volumes. At the cleansed layer, I would validate uniqueness, completeness, data types, accepted values, and business rules. At the curated layer, I would validate referential integrity, historical dimension associations, financial balances, and business-level control totals.
>
> For financial reconciliation, I would compare source and target using consistent business dates, source watermarks, currency, and accounting definitions. I would perform reconciliation at aggregate, account, and transaction levels to prevent offsetting discrepancies from being hidden by matching grand totals. I would also validate accounting invariants such as debit-credit equality and opening-to-closing balance roll-forwards.
>
> For anomaly detection, I would maintain historical metrics and use static thresholds, rolling statistics, and seasonality-aware forecasting to identify unusual changes in ingestion volume, null percentages, distinct keys, financial amounts, and data distributions.
>
> Invalid records would be sent to a quarantine layer with the original payload reference, business key, failure reason, rule version, and recovery status. I would implement severity-based failure policies, allowing noncritical failures within approved tolerances while blocking publication for mandatory financial and regulatory checks.
>
> I would integrate the framework with Airflow for orchestration, automated recovery, alerting, and controlled publication. To scale across billions of records, I would use incremental validation, partition-level metrics, combined aggregations, hierarchical reconciliation, and workload isolation.
>
> Finally, I would ensure that the entire process is auditable, idempotent, restartable, and capable of proving that every published financial dataset has passed its required quality and reconciliation controls.

**The fundamental principle is that pipeline success measures whether data was processed, while data quality and reconciliation measure whether the processed data can be trusted.**
