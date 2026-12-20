# Source and target record counts match, but financial totals are different. How would you investigate?

Matching record counts between a source system and a target data warehouse does not guarantee data correctness. Record counts validate the quantity of data, but they do not validate its accuracy, completeness at the business-key level, financial integrity, or transformation correctness.

In financial systems, even a small discrepancy can affect revenue reporting, accounting, regulatory compliance, financial forecasting, and business decisions.

I would approach this problem through **systematic, stage-by-stage financial reconciliation**, rather than immediately assuming that records are missing.

## 1. Understand the problem

Suppose we have a financial data pipeline that transfers loan transactions from PostgreSQL into a data warehouse.

| Metric                 | Source    | Target      |
| ---------------------- | --------- | ----------- |
| Record count           | 1,000,000 | 1,000,000   |
| Unique transaction IDs | 1,000,000 | 1,000,000   |
| Principal amount       | ₹50 crore | ₹50 crore   |
| Interest amount        | ₹5 crore  | ₹5.2 crore  |
| Total amount           | ₹55 crore | ₹55.2 crore |
| Difference             | —         | ₹20 lakh    |

[data-warehouse-diagram:financial-recon-headline]

The number of records is correct, but the target is overstating the interest amount.

Before investigating, I would establish:

- Which financial metrics are incorrect?
- When did the discrepancy first appear?
- Does it affect all customers, products, currencies, or specific business segments?
- Are the source and target being compared at the same point in time?
- Are both systems using the same business definitions?
- Is the target expected to preserve source values or perform financial transformations?

This last point is particularly important. A raw transaction amount and a recognized revenue amount are not necessarily supposed to match.

## 2. Investigation strategy

I would divide the pipeline into independently reconcilable stages.

[data-warehouse-diagram:financial-recon-strategy]

At every stage, I would compare the following metrics:

| Validation metric                | Purpose                                |
| -------------------------------- | -------------------------------------- |
| `COUNT(*)`                       | Total record count                     |
| `COUNT(DISTINCT transaction_id)` | Business-key uniqueness                |
| `SUM(amount)`                    | Financial total                        |
| `SUM(ABS(amount))`               | Supplementary magnitude/sign diagnostic |
| `SUM(principal)`                 | Principal reconciliation               |
| `SUM(interest)`                  | Interest reconciliation                |
| `SUM(tax)`                       | Tax reconciliation                     |
| `MIN(amount)` / `MAX(amount)`    | Detect abnormal values                 |
| Null count                       | Detect missing financial values        |
| Negative amount count            | Detect sign-related errors             |
| Key-level comparisons            | Detect modified or substituted records |

I would use the same source snapshot, CDC watermark, business date, currency, and transaction scope throughout the investigation.

The SQL examples below use broadly PostgreSQL-compatible syntax. Minor adaptations may be required for Redshift, Snowflake, or BigQuery. [PostgreSQL aggregate semantics](https://www.postgresql.org/docs/current/functions-aggregate.html).

[data-warehouse-diagram:financial-recon-scope]

## 3. Could joins be introducing duplicate measures?

Yes. Incorrect join cardinality is one of the most common causes of financial discrepancies in data warehouses.

Even when the final record count matches the source, intermediate joins may have multiplied financial measures before aggregation.

### 3.1 One-to-many join causing financial duplication

Consider a transaction table.

**transactions**

| transaction_id | customer_id | amount     |
| -------------- | ----------- | ---------- |
| T101           | C001        | 10,000     |
| T102           | C002        | 20,000     |
| T103           | C003        | 30,000     |
| **Total**      |             | **60,000** |

The customer dimension contains multiple records for the same customer.

**dim_customer**

| customer_key | customer_id | customer_type |
| ------------ | ----------- | ------------- |
| 101          | C001        | Retail        |
| 102          | C001        | Premium       |
| 103          | C002        | Retail        |
| 104          | C003        | Corporate     |

An incorrect join:

```sql
SELECT
    t.transaction_id,
    t.customer_id,
    t.amount,
    c.customer_type
FROM transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id;
```

Result:

| transaction_id | customer_type | amount     |
| -------------- | ------------- | ---------- |
| T101           | Retail        | 10,000     |
| T101           | Premium       | 10,000     |
| T102           | Retail        | 20,000     |
| T103           | Corporate     | 30,000     |
| **Total**      |               | **70,000** |

Transaction T101 has been duplicated because customer C001 has two dimension records.

### 3.2 How can record counts still match?

Suppose a downstream transformation aggregates the joined records by transaction ID.

```sql
SELECT
    t.transaction_id,
    SUM(t.amount) AS amount
FROM transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
GROUP BY t.transaction_id;
```

The final result is:

| transaction_id | Source amount | Target amount |
| -------------- | ------------- | ------------- |
| T101           | 10,000        | 20,000        |
| T102           | 20,000        | 20,000        |
| T103           | 30,000        | 30,000        |
| **Total**      | **60,000**    | **70,000**    |

Aggregation restores the original record count but does not reverse the duplicated financial measure.

Both source and target contain three records, but the target total has increased by ₹10,000.

[data-warehouse-diagram:financial-recon-join-amplification]

### 3.3 How would I detect this?

First, validate the uniqueness of the dimension join key.

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM dim_customer
GROUP BY customer_id
HAVING COUNT(*) > 1;
```

Multiple records are not necessarily incorrect, particularly for SCD Type 2 dimensions. However, they indicate that the join must account for dimension versions.

Next, check the number of dimension matches for each transaction.

```sql
SELECT
    t.transaction_id,
    COUNT(c.customer_key) AS dimension_matches
FROM transactions t
LEFT JOIN dim_customer c
    ON t.customer_id = c.customer_id
GROUP BY t.transaction_id
HAVING COUNT(c.customer_key) <> 1;
```

This identifies transactions with either missing dimension matches or multiple matches.

[data-warehouse-diagram:financial-recon-join-gate]

I would also compare financial totals before and after every join.

```sql
SELECT
    'Before join' AS stage,
    COUNT(*) AS record_count,
    SUM(amount) AS total_amount
FROM transactions

UNION ALL

SELECT
    'After join' AS stage,
    COUNT(*) AS record_count,
    SUM(t.amount) AS total_amount
FROM transactions t
LEFT JOIN dim_customer c
    ON t.customer_id = c.customer_id;
```

### 3.4 Other join-related causes

| Problem                           | Financial impact                          |
| --------------------------------- | ----------------------------------------- |
| One-to-many join                  | Duplicate financial measures              |
| Many-to-many join                 | Large-scale multiplication of amounts     |
| Incorrect composite join key      | Transactions matched to unrelated records |
| Missing tenant ID in join         | Cross-tenant financial contamination      |
| Overlapping dimension versions    | Multiple historical matches               |
| Inner join with missing dimension | Financial records dropped                 |
| Joining facts at different grains | Double counting                           |
| Incorrectly allocated amounts     | Overstatement or understatement           |

For example, joining an order-level fact table with an order-item-level fact table can duplicate the order total for every item in the order.

### 3.5 How would I fix it?

The solution depends on the intended business grain.

- Enforce uniqueness for dimension keys where required.
- Use temporal joins for historical dimensions.
- Include all necessary composite join keys.
- Pre-aggregate fact tables to a common grain before joining.
- Use allocation weights for legitimate many-to-many relationships.
- Add join cardinality validation to the ETL pipeline.

I would never blindly use `SUM(DISTINCT amount)` to resolve this problem. Two legitimate transactions can have identical amounts, and this approach would incorrectly remove one of them.

[data-warehouse-diagram:financial-recon-grain]

## 4. Could currency conversion or rounding be responsible?

Yes. Currency conversion and decimal precision are critical areas in financial data engineering.

Record counts can remain completely unchanged while financial values become incorrect.

### 4.1 Incorrect exchange rates

Suppose the source contains USD transactions that must be converted into INR.

| Transaction | USD amount | Correct FX rate | Incorrect FX rate |
| ----------- | ---------- | --------------- | ----------------- |
| T101        | $1,000     | 83.50           | 84.00             |
| T102        | $2,000     | 83.50           | 84.00             |
| T103        | $3,000     | 83.50           | 84.00             |

The resulting amounts would be:

| Transaction | Expected INR | Actual INR  | Difference |
| ----------- | ------------ | ----------- | ---------- |
| T101        | 83,500       | 84,000      | 500        |
| T102        | 167,000      | 168,000     | 1,000      |
| T103        | 250,500      | 252,000     | 1,500      |
| **Total**   | **501,000**  | **504,000** | **3,000**  |

These are hypothetical exchange rates for illustration.

[data-warehouse-diagram:financial-recon-fx-example]

### 4.2 Common currency conversion problems

| Issue                           | Example                                        |
| ------------------------------- | ---------------------------------------------- |
| Incorrect exchange-rate date    | Processing date instead of transaction date    |
| Incorrect rate type             | Spot rate instead of accounting rate           |
| Reversed conversion             | Dividing instead of multiplying                |
| Double conversion               | Converting an already converted amount         |
| Incorrect currency mapping      | USD treated as EUR                             |
| Missing exchange rate           | Defaulting to 1                                |
| Incorrect historical rate       | Using today's rate for historical transactions |
| Rate precision loss             | Storing 83.56789 as 83.57                      |
| Duplicate exchange-rate records | Multiple rates joined to one transaction       |

Financial organizations may use different exchange-rate policies for transaction accounting, month-end valuation, settlements, and regulatory reporting.

The correct rate depends on the approved business rule.

### 4.3 Investigating currency conversion

I would preserve both the original and converted financial values in the warehouse.

A fact table might contain:

[data-warehouse-diagram:financial-recon-fx-provenance]

This allows every financial conversion to be independently reproduced.

An example validation query:

```sql
SELECT transaction_id, original_amount, exchange_rate, converted_amount,
    ROUND(original_amount * exchange_rate, 2) AS expected_amount,
    CASE WHEN original_amount IS NULL OR exchange_rate IS NULL
                   OR converted_amount IS NULL THEN 'MISSING_INPUT_OR_OUTPUT'
         WHEN exchange_rate <= 0 THEN 'INVALID_RATE'
         ELSE 'CONVERSION_MISMATCH' END AS validation_error
FROM fact_transactions
WHERE original_amount IS NULL OR exchange_rate IS NULL
   OR converted_amount IS NULL OR exchange_rate <= 0
   OR converted_amount IS DISTINCT FROM ROUND(original_amount * exchange_rate, 2);
```

This checks the arithmetic for the applied rate and surfaces missing inputs/output or non-positive rates instead of letting NULL equal NULL pass. The two-decimal policy is illustrative for this reporting currency. Separately validate rate identity/date/type, quote direction and uniqueness against the authoritative rate source; correct multiplication does not prove that the correct rate was chosen.

### 4.4 Rounding before vs. after aggregation

Consider three transactions, each having an exact calculated amount of 10.004.

| Transaction | Exact amount | Rounded amount |
| ----------- | ------------ | -------------- |
| T101        | 10.004       | 10.00          |
| T102        | 10.004       | 10.00          |
| T103        | 10.004       | 10.00          |

**Method A: Round each transaction before aggregation**

```sql
SELECT SUM(ROUND(amount, 2))
FROM transactions;
```

Result: **30.00**

**Method B: Aggregate before rounding**

```sql
SELECT ROUND(SUM(amount), 2)
FROM transactions;
```

Result: **30.01**

Both methods are mathematically explainable, but they produce different financial totals.

[data-warehouse-diagram:financial-recon-rounding]

At millions of transactions, small rounding differences can accumulate into significant discrepancies.

### Illustrative cumulative rounding discrepancy

[data-warehouse-diagram:financial-recon-rounding-scale]

Actual rounding errors may partially cancel out. This example assumes all differences accumulate in the same direction.

### 4.5 Floating-point precision issues

Financial data should generally not be stored using approximate floating-point types.

Problematic data types:

Approximate types: `FLOAT`, `REAL`, `DOUBLE PRECISION`.

Preferred exact numeric types:

Exact numeric examples: `DECIMAL(19,4)` and `NUMERIC(19,4)`.

The exact precision and scale depend on the maximum transaction value, interest calculations, currency requirements, and aggregate size.

For example:

| Field                   | Illustrative data type |
| ----------------------- | ---------------------- |
| Transaction amount      | DECIMAL(19,4)          |
| Exchange rate           | DECIMAL(19,10)         |
| Interest rate           | DECIMAL(19,10)         |
| Final accounting amount | DECIMAL(19,2)          |
| High-volume aggregate   | DECIMAL(38,4)          |

Not every currency uses two decimal places, and different platforms impose different decimal arithmetic limits.

Production systems should implement an explicitly approved rounding policy, including rounding mode, precision, and the stage at which rounding occurs.

[data-warehouse-diagram:financial-recon-decimal-policy]

## 5. Could transformations be using incorrect business rules?

Yes. This is often more difficult to identify than a technical issue because the pipeline can execute successfully, pass all record-count validations, and still produce incorrect financial results.

### 5.1 Incorrect revenue calculation

Suppose the approved revenue definition is:

**Approved revenue = gross amount − discount − refund.**

But the developer implements:

**Incorrect revenue = gross amount − discount.**

Consider the following data:

| Transaction | Gross      | Discount  | Refund    | Correct revenue | Target revenue |
| ----------- | ---------- | --------- | --------- | --------------- | -------------- |
| T101        | 10,000     | 1,000     | 500       | 8,500           | 9,000          |
| T102        | 20,000     | 2,000     | 0         | 18,000          | 18,000         |
| T103        | 30,000     | 3,000     | 1,000     | 26,000          | 27,000         |
| **Total**   | **60,000** | **6,000** | **1,500** | **52,500**      | **54,000**     |

All three records exist in both systems, but revenue is overstated by ₹1,500.

For this example only, the approved source contract defines missing discounts/refunds as zero while gross amount must be present and valid. Without that explicit meaning, quarantine or block the incomplete result rather than inventing a zero. The transformation is:

```sql
SELECT
    transaction_id,
    gross_amount
        - COALESCE(discount_amount, 0)
        - COALESCE(refund_amount, 0)
        AS net_revenue
FROM transactions;
```

### 5.2 Common financial business-rule errors

| Area                | Potential error                               |
| ------------------- | --------------------------------------------- |
| Revenue             | Gross revenue used instead of net revenue     |
| Loan interest       | Incorrect annual-to-monthly rate conversion   |
| Taxes               | Tax-inclusive amount treated as tax-exclusive |
| Refunds             | Refunds not deducted                          |
| Reversals           | Reversed transactions still included          |
| Credit/debit        | Incorrect sign convention                     |
| Discounts           | Discounts applied twice                       |
| Fees                | Service charges incorrectly included          |
| Transactions        | Pending transactions treated as settled       |
| Accrual accounting  | Cash receipt date used for recognition        |
| Date handling       | Processing date used instead of posting date  |
| Outstanding balance | Principal and total outstanding confused      |
| Null handling       | Unknown financial amounts replaced with zero  |

### 5.3 Incorrect loan interest calculation

Suppose a loan has the following characteristics:

| Parameter                        | Value      |
| -------------------------------- | ---------- |
| Principal                        | ₹10,00,000 |
| Annual interest rate             | 12%        |
| Simplified monthly interest rate | 1%         |
| Expected monthly interest        | ₹10,000    |

Correct simplified monthly interest:

Correct simplified expression: `principal * annual_interest_rate / 12`.

Incorrect calculation:

Incorrect expression for monthly interest: `principal * annual_interest_rate`.

The incorrect calculation produces ₹1,20,000 instead of ₹10,000, assuming the annual rate is stored as `0.12`.

In a real lending system, interest calculations can also depend on daily accruals, outstanding principal, compounding, repayment schedules, and day-count conventions.

[data-warehouse-diagram:financial-recon-business-rule]

### 5.4 Incorrect sign handling

Consider a transaction ledger.

| Transaction | Type   | Amount | Expected signed amount |
| ----------- | ------ | ------ | ---------------------- |
| T101        | CREDIT | 10,000 | +10,000                |
| T102        | DEBIT  | 3,000  | -3,000                 |
| T103        | CREDIT | 5,000  | +5,000                 |

Correct net amount: ₹12,000.

If all amounts are treated as positive, the total becomes ₹18,000.

An example transformation, using this particular sign convention:

```text
CASE
    WHEN transaction_type = 'CREDIT' THEN amount
    WHEN transaction_type = 'DEBIT'  THEN -amount
    ELSE NULL
END AS signed_amount
```

The sign convention must be validated against the actual ledger and account type rather than assumed.

[data-warehouse-diagram:financial-recon-signs]

### 5.5 How would I validate business rules?

I would perform the following activities:

1. Obtain the approved financial metric definitions from business stakeholders.
2. Review the source-to-target mapping document.
3. Compare the implementation with the documented formulas.
4. Inspect recent changes in transformation code and configuration.
5. Independently calculate expected values using source attributes.
6. Compare expected values with target measures.
7. Validate against known accounting reports or general ledger balances.
8. Create regression tests for every critical financial rule.

For enterprise systems, I would maintain a versioned business metric registry.

| Metric                | Definition                             | Owner       | Version |
| --------------------- | -------------------------------------- | ----------- | ------- |
| Net revenue           | Gross − discount − refund              | Finance     | v3      |
| Outstanding principal | Disbursed principal − principal repaid | Lending     | v2      |
| Total past due        | Approved overdue balance formula       | Collections | v4      |
| Interest accrued      | Approved accrual calculation           | Accounting  | v2      |

This prevents different teams and reporting applications from implementing conflicting definitions of the same metric.

## 6. Could historical dimension versions be incorrect?

Yes. Incorrect handling of Slowly Changing Dimensions, especially SCD Type 2, can cause financial discrepancies even when every transaction appears exactly once.

### 6.1 Understanding the problem

Suppose a financial organization charges customers different service-fee percentages based on their customer category.

A customer was classified as Retail in January and upgraded to Premium in April.

**dim_customer**

| customer_key | customer_id | Category | Fee rate | Valid from | Valid to |
| ------------ | ----------- | -------- | -------- | ---------- | -------- |
| 101          | C001        | Retail   | 2%       | Jan 1      | Apr 1    |
| 102          | C001        | Premium  | 1%       | Apr 1      | Open     |

**fact_transactions**

| transaction_id | customer_id | Date   | Amount   |
| -------------- | ----------- | ------ | -------- |
| T101           | C001        | Feb 15 | 1,00,000 |
| T102           | C001        | May 15 | 1,00,000 |

The February transaction should use the Retail fee rate, while the May transaction should use the Premium rate.

Correct total service fees: ₹3,000.

### 6.2 Incorrect implementation using the current dimension

```sql
SELECT
    t.transaction_id,
    t.amount * c.fee_rate AS service_fee
FROM transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
WHERE c.is_current = TRUE;
```

This applies the current Premium rate of 1% to both transactions.

| Transaction | Correct fee | Incorrect fee |
| ----------- | ----------- | ------------- |
| T101        | 2,000       | 1,000         |
| T102        | 1,000       | 1,000         |
| **Total**   | **3,000**   | **2,000**     |

Record counts match, but the financial total is understated by ₹1,000.

[data-warehouse-diagram:financial-recon-historical-rate]

### 6.3 Correct implementation using a temporal join

```sql
SELECT
    t.transaction_id,
    c.customer_key,
    t.amount * c.fee_rate AS service_fee
FROM transactions t
JOIN dim_customer c
    ON t.customer_id = c.customer_id
   AND t.transaction_date >= c.valid_from
   AND (
       t.transaction_date < c.valid_to
       OR c.valid_to IS NULL
   );
```

This uses a half-open validity interval:

**Temporal match: valid_from ≤ transaction_date < valid_to; a NULL valid_to denotes an open interval.**

The half-open interval prevents a transaction occurring exactly at a dimension version boundary from matching both versions.

[data-warehouse-diagram:financial-recon-temporal]

### 6.4 Detect overlapping historical dimension versions

Overlapping SCD validity periods can cause one transaction to match multiple dimension records.

```sql
SELECT
    a.customer_id,
    a.customer_key AS version_a,
    b.customer_key AS version_b,
    a.valid_from AS start_a,
    a.valid_to AS end_a,
    b.valid_from AS start_b,
    b.valid_to AS end_b
FROM dim_customer a
JOIN dim_customer b
    ON a.customer_id = b.customer_id
   AND a.customer_key < b.customer_key
   AND (b.valid_to IS NULL OR a.valid_from < b.valid_to)
   AND (a.valid_to IS NULL OR b.valid_from < a.valid_to);
```

Any returned records indicate overlapping intervals that must be investigated.

I would also detect missing historical coverage by counting how many valid dimension records each transaction matches.

```sql
SELECT
    t.transaction_id,
    COUNT(c.customer_key) AS matching_versions
FROM transactions t
LEFT JOIN dim_customer c
    ON t.customer_id = c.customer_id
   AND t.transaction_date >= c.valid_from
   AND (
       t.transaction_date < c.valid_to
       OR c.valid_to IS NULL
   )
GROUP BY t.transaction_id
HAVING COUNT(c.customer_key) <> 1;
```

### 6.5 Other historical dimension problems

| Issue                           | Financial impact                          |
| ------------------------------- | ----------------------------------------- |
| Using current dimension version | Historical rates incorrectly recalculated |
| Overlapping validity periods    | Duplicate financial measures              |
| Gaps in validity periods        | Missing reference values                  |
| Incorrect surrogate key         | Wrong customer or product classification  |
| Late-arriving dimensions        | Transactions assigned to unknown versions |
| Incorrect backdated changes     | Historical balances incorrectly modified  |
| Timezone mismatch               | Wrong effective dimension version         |

### 6.6 Production considerations

For financial systems, I would persist the surrogate key and the applied rate or other material financial attributes in the fact table where auditability requires it.

This provides traceability even if the reference data is subsequently corrected.

For more sophisticated requirements, I would consider bitemporal modeling, which tracks:

- **Business effective time:** When a value was valid in the business world.
- **System time:** When the system learned or recorded that value.

This makes it possible to answer both “What is the corrected financial value?” and “What financial value did we report at the end of last month?”

[data-warehouse-diagram:financial-recon-bitemporal]

## 7. How would you perform record-level reconciliation?

Aggregate-level reconciliation tells us that a discrepancy exists. Record-level reconciliation identifies precisely which transactions are responsible.

I would implement reconciliation at multiple levels.

[data-warehouse-diagram:financial-recon-hierarchy]

### 7.1 Step 1: Ensure a consistent comparison scope

Before comparing individual records, ensure both datasets represent the same logical snapshot.

For example:

[data-warehouse-diagram:financial-recon-comparison-snapshot]

If the source database is continuously changing, querying its current state against yesterday's warehouse snapshot will produce misleading discrepancies.

I would use a consistent database snapshot, a materialized source extract, or a source state reconstructed at the appropriate CDC position.

If the target intentionally transforms the source, I would independently construct an expected target representation rather than compare incompatible raw measures.

### 7.2 Step 2: Compare partition-level totals

Instead of immediately comparing billions of records, identify the problematic dates, tenants, products, or currencies.

```sql
WITH source_summary AS (
    SELECT tenant_id, legal_entity_id, business_date, currency, COUNT(*) AS record_count,
        COUNT(*) - COUNT(amount) AS missing_amount_rows,
        CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount
    FROM source_transactions
    GROUP BY tenant_id, legal_entity_id, business_date, currency
), target_summary AS (
    SELECT tenant_id, legal_entity_id, business_date, currency, COUNT(*) AS record_count,
        COUNT(*) - COUNT(amount) AS missing_amount_rows,
        CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END AS total_amount
    FROM target_transactions
    GROUP BY tenant_id, legal_entity_id, business_date, currency
)
SELECT COALESCE(s.tenant_id, t.tenant_id) AS tenant_id,
    COALESCE(s.legal_entity_id, t.legal_entity_id) AS legal_entity_id,
    COALESCE(s.business_date, t.business_date) AS business_date,
    COALESCE(s.currency, t.currency) AS currency,
    s.record_count AS source_count, t.record_count AS target_count,
    s.missing_amount_rows AS source_missing_amount_rows,
    t.missing_amount_rows AS target_missing_amount_rows,
    s.total_amount AS source_total, t.total_amount AS target_total,
    t.total_amount - s.total_amount AS difference,
    CASE WHEN s.record_count IS NULL THEN 'EXTRA_TARGET_GROUP'
         WHEN t.record_count IS NULL THEN 'MISSING_TARGET_GROUP'
         WHEN s.missing_amount_rows > 0 OR t.missing_amount_rows > 0
             THEN 'UNKNOWN_MONETARY_TOTAL'
         ELSE 'COUNT_OR_AMOUNT_MISMATCH' END AS reconciliation_status
FROM source_summary s FULL OUTER JOIN target_summary t
    ON s.tenant_id = t.tenant_id
    AND s.legal_entity_id = t.legal_entity_id
    AND s.business_date = t.business_date
    AND s.currency = t.currency
WHERE s.record_count IS DISTINCT FROM t.record_count
   OR s.total_amount IS DISTINCT FROM t.total_amount
   OR s.missing_amount_rows > 0 OR t.missing_amount_rows > 0;
```

Require non-NULL grouping keys, unique required business keys and an expected manifest/population before reconciliation. Reject non-finite monetary values and unapproved decimal precision/scale before every total. The query preserves missing groups and unknown money as NULL, flags missing monetary values even on both sides, and compares tenants/entities separately. It does not turn absent groups into zero-valued financial totals.

Illustrative full partition summary (the mismatch-only query returns November 29 and 30):

| Business date | Currency | Source total | Target total | Difference |
| ------------- | -------- | ------------ | ------------ | ---------- |
| Nov 27        | INR      | 50,00,000    | 50,00,000    | 0          |
| Nov 28        | INR      | 60,00,000    | 60,00,000    | 0          |
| Nov 29        | INR      | 55,00,000    | 70,00,000    | +15,00,000 |
| Nov 30        | INR      | 65,00,000    | 70,00,000    | +5,00,000  |

### Discrepancy by business date

[data-warehouse-diagram:financial-recon-partition-difference]

Now I only need to perform detailed reconciliation for November 29 and November 30.

### 7.3 Step 3: Check business-key uniqueness

Before joining source and target records, verify that each side contains a single record per intended business key.

```sql
SELECT tenant_id, transaction_id, COUNT(*) AS record_count
FROM target_transactions
GROUP BY tenant_id, transaction_id
HAVING COUNT(*) > 1;
```

Repeat this check for the source.

In a multi-tenant financial system, the correct key may be:

A finer business key may be `(tenant_id, transaction_id, transaction_line_id)`. The following examples use `(tenant_id, transaction_id)`; include line ID wherever the declared grain requires it.

Comparing at the wrong grain can itself create reconciliation errors.

### 7.4 Step 4: Identify missing and additional records

Matching total record counts do not guarantee that the same records exist in both datasets.

For example:

| Source IDs | Target IDs |
| ---------- | ---------- |
| T101       | T101       |
| T102       | T102       |
| T103       | T104       |

Both contain three distinct records, but T103 is missing and T104 is unexpected.

Use a full outer join to identify these problems.

```sql
SELECT COALESCE(s.tenant_id, t.tenant_id) AS tenant_id,
    COALESCE(s.transaction_id, t.transaction_id) AS transaction_id,
    CASE WHEN s.transaction_id IS NULL THEN 'EXTRA_IN_TARGET'
         WHEN t.transaction_id IS NULL THEN 'MISSING_IN_TARGET' END AS discrepancy_type
FROM source_transactions s FULL OUTER JOIN target_transactions t
    ON s.tenant_id = t.tenant_id AND s.transaction_id = t.transaction_id
WHERE s.transaction_id IS NULL OR t.transaction_id IS NULL;
```

This assumes tenant_id and transaction_id are non-NULL and unique together on both sides. Repeat uniqueness checks on both inputs and reject invalid keys before the join. Matching only transaction_id across tenants can create unrelated matches and a false reconciliation result.

[data-warehouse-diagram:financial-recon-keys]

### 7.5 Step 5: Compare individual financial measures

After verifying the keys, compare individual amounts.

```sql
SELECT COALESCE(s.tenant_id, t.tenant_id) AS tenant_id,
    COALESCE(s.transaction_id, t.transaction_id) AS transaction_id,
    s.principal AS source_principal,
    t.principal AS target_principal,
    s.interest AS source_interest,
    t.interest AS target_interest,
    s.amount AS source_amount,
    t.amount AS target_amount,
    s.currency AS source_currency,
    t.currency AS target_currency,
    s.legal_entity_id AS source_legal_entity_id,
    t.legal_entity_id AS target_legal_entity_id,
    s.business_date AS source_business_date,
    t.business_date AS target_business_date,
    t.amount - s.amount AS amount_difference,
    (s.principal IS DISTINCT FROM t.principal) AS principal_mismatch,
    (s.interest IS DISTINCT FROM t.interest) AS interest_mismatch,
    (s.amount IS DISTINCT FROM t.amount) AS amount_mismatch,
    (s.currency IS DISTINCT FROM t.currency) AS currency_mismatch,
    (s.legal_entity_id IS DISTINCT FROM t.legal_entity_id) AS legal_entity_id_mismatch,
    (s.business_date IS DISTINCT FROM t.business_date) AS business_date_mismatch,
    CASE WHEN s.transaction_id IS NULL THEN 'EXTRA_IN_TARGET'
         WHEN t.transaction_id IS NULL THEN 'MISSING_IN_TARGET'
         WHEN s.principal IS NULL OR t.principal IS NULL
           OR s.interest IS NULL OR t.interest IS NULL
           OR s.amount IS NULL OR t.amount IS NULL THEN 'UNKNOWN_FINANCIAL_VALUE'
         WHEN s.principal IS DISTINCT FROM t.principal THEN 'PRINCIPAL_MISMATCH'
         WHEN s.interest IS DISTINCT FROM t.interest THEN 'INTEREST_MISMATCH'
         WHEN s.amount IS DISTINCT FROM t.amount THEN 'AMOUNT_MISMATCH'
         ELSE 'SCOPE_ATTRIBUTE_MISMATCH' END AS reconciliation_status
FROM source_transactions s FULL OUTER JOIN target_transactions t
    ON s.tenant_id = t.tenant_id AND s.transaction_id = t.transaction_id
WHERE s.transaction_id IS NULL OR t.transaction_id IS NULL
   OR s.principal IS NULL OR t.principal IS NULL
   OR s.interest IS NULL OR t.interest IS NULL
   OR s.amount IS NULL OR t.amount IS NULL
   OR s.principal IS DISTINCT FROM t.principal
   OR s.interest IS DISTINCT FROM t.interest
   OR s.amount IS DISTINCT FROM t.amount
   OR s.currency IS DISTINCT FROM t.currency
   OR s.legal_entity_id IS DISTINCT FROM t.legal_entity_id
   OR s.business_date IS DISTINCT FROM t.business_date;
```

`IS DISTINCT FROM` is useful because it provides null-safe comparison semantics.

Example result:

| Transaction | Source amount | Target amount | Difference | Status             |
| ----------- | ------------- | ------------- | ---------- | ------------------ |
| T1001       | 10,000        | 12,000        | +2,000     | INTEREST_MISMATCH  |
| T1002       | 20,000        | 25,000        | +5,000     | PRINCIPAL_MISMATCH |
| T1003       | 15,000        | 14,000        | -1,000     | INTEREST_MISMATCH  |

The CASE expression gives a primary category while individual field flags retain simultaneous differences. Both-NULL required monetary values remain an invalid result rather than a match; an amount difference involving missing money stays NULL. The comparison includes scope attributes as well as principal, interest and amount.

### 7.6 Step 6: Calculate net and absolute discrepancy

Consider the following example:

| Transaction | Source     | Target     | Difference |
| ----------- | ---------- | ---------- | ---------- |
| T101        | 10,000     | 15,000     | +5,000     |
| T102        | 20,000     | 15,000     | -5,000     |
| **Total**   | **30,000** | **30,000** | **0**      |

Here, both record counts and financial totals match, but individual records are still incorrect.

Therefore, I would calculate both:

**Net discrepancy = sum of matched target-minus-expected row differences.**

**Absolute discrepancy = sum of absolute matched row differences.**

[data-warehouse-diagram:financial-recon-offsetting]

This is why total-level reconciliation alone is insufficient.

### 7.7 Step 7: Use record-level hashing for large datasets

Comparing every column across billions of records can be expensive.

I would consider generating a deterministic hash from normalized business keys and financial attributes.

For example, in PostgreSQL:

```sql
WITH checked AS (
    SELECT *, CASE
        WHEN tenant_id IS NULL OR transaction_id IS NULL OR business_date IS NULL
          OR currency IS NULL OR legal_entity_id IS NULL
          OR principal IS NULL OR interest IS NULL OR amount IS NULL
            THEN 'MISSING_REQUIRED_HASH_INPUT'
        WHEN principal <> TRUNC(principal, 4) OR interest <> TRUNC(interest, 4)
          OR amount <> TRUNC(amount, 4)
          OR ABS(principal) >= 1000000000000000
          OR ABS(interest) >= 1000000000000000
          OR ABS(amount) >= 1000000000000000
            THEN 'INVALID_DECIMAL_PRECISION_OR_SCALE'
        ELSE 'VALID' END AS hash_input_status
    FROM source_transactions
)
SELECT tenant_id, transaction_id, hash_input_status,
    CASE WHEN hash_input_status = 'VALID' THEN
        ENCODE(DIGEST(CONVERT_TO(JSON_BUILD_ARRAY(
            'recon-v1', tenant_id::TEXT, transaction_id::TEXT,
            business_date::TEXT, legal_entity_id::TEXT, currency::TEXT,
            principal::DECIMAL(19,4)::TEXT,
            interest::DECIMAL(19,4)::TEXT,
            amount::DECIMAL(19,4)::TEXT
        )::TEXT, 'UTF8'), 'sha256'), 'hex') END AS record_hash
FROM checked;
```

This PostgreSQL example uses pgcrypto, exact validated DECIMAL(19,4) representations and a JSON array with escaped string boundaries. The required profile includes tenant, transaction, date, entity, currency and all three illustrated monetary fields. Reject missing/non-finite/out-of-range/excess-scale inputs before hashing; invalid hashes are NULL with an explicit error status and must never pass because both sides are invalid. Generate byte-identical canonical payloads on the target and compare by the full business key. [PostgreSQL digest and encoding](https://www.postgresql.org/docs/current/pgcrypto.html).

This allows a two-phase strategy: identify records whose hashes differ, then perform detailed column-level reconciliation only for those records.

**Production considerations:** Both systems must implement the same versioned canonical serialization profile, including JSON escaping/whitespace, field types and order, decimal scale, business-date/timezone definition and UTF-8 encoding. Merely calling different engines' JSON serializers is insufficient. Add any remaining required business fields to the profile and validate it with shared interoperability fixtures. Hash comparison is an optimization, not final financial certification.

Hashing reduces the amount of data that may need to be transferred or compared column by column, but it does not eliminate the cost of scanning the relevant records. Hash collisions are also theoretically possible, so hashes should not be the sole proof of financial correctness.

### 7.8 Reconciliation at very large scale

For a warehouse containing 10 TB of transactions, I would avoid repeatedly extracting complete tables into a centralized application.

| Approach                         | Suitable use case                                     |
| -------------------------------- | ----------------------------------------------------- |
| SQL aggregation                  | Dataset and partition reconciliation                  |
| Full outer join                  | Exact comparison of affected records                  |
| Hash comparison                  | Wide records and large datasets                       |
| Spark distributed reconciliation | Multi-terabyte cross-system comparisons               |
| CDC-based reconciliation         | Continuous incremental validation                     |
| Sampling                         | Exploratory checks, not final financial certification |

My preferred design is hierarchical reconciliation: compare aggregates first, isolate problematic partitions, and perform exact record-level comparison within those partitions. Periodic broader reconciliation is still necessary because equal aggregates can conceal offsetting record-level errors.

## 8. How would you identify the first stage where the discrepancy occurs?

This is the most important part of root cause analysis.

Instead of comparing only the source and final target, I would introduce reconciliation checkpoints at every significant transformation boundary.

### 8.1 Example pipeline

Consider a financial ETL pipeline:

[data-warehouse-diagram:financial-recon-pipeline]

Assume the expected financial total is ₹55 crore.

| Pipeline stage        | Record count | Total amount | Difference from expected |
| --------------------- | ------------ | ------------ | ------------------------ |
| Source database       | 1,000,000    | ₹55 Cr       | 0                        |
| Raw layer             | 1,000,000    | ₹55 Cr       | 0                        |
| Staging layer         | 1,000,000    | ₹55 Cr       | 0                        |
| Customer enrichment   | 1,002,000    | ₹55.2 Cr     | +₹20 L                   |
| Currency conversion   | 1,002,000    | ₹55.2 Cr     | +₹20 L                   |
| Financial aggregation | 1,000,000    | ₹55.2 Cr     | +₹20 L                   |
| Fact table            | 1,000,000    | ₹55.2 Cr     | +₹20 L                   |
| Reporting layer       | 1,000,000    | ₹55.2 Cr     | +₹20 L                   |

### Stage-by-stage discrepancy tracing

[data-warehouse-diagram:financial-recon-first-stage]

The first discrepancy occurs during customer dimension enrichment.

The subsequent aggregation reduces the record count back to one million but preserves the incorrectly multiplied financial amounts.

This strongly indicates a join cardinality problem in the enrichment stage.

### 8.2 Implement stage-level audit metrics

I would create a centralized audit table that stores financial control totals for every pipeline execution.

```sql
CREATE TABLE etl_reconciliation_audit (
    run_id VARCHAR(100) NOT NULL,
    pipeline_name VARCHAR(100) NOT NULL,
    stage_name VARCHAR(100) NOT NULL,
    stage_sequence INTEGER NOT NULL,
    business_date DATE NOT NULL,
    source_watermark VARCHAR(200) NOT NULL,
    tenant_id VARCHAR(100) NOT NULL,
    legal_entity_id VARCHAR(100) NOT NULL,
    currency VARCHAR(10) NOT NULL,
    record_count BIGINT NOT NULL,
    distinct_key_count BIGINT NOT NULL,
    total_amount DECIMAL(38,4),
    total_principal DECIMAL(38,4),
    total_interest DECIMAL(38,4),
    total_tax DECIMAL(38,4),
    total_absolute_amount DECIMAL(38,4),
    null_amount_count BIGINT NOT NULL,
    null_principal_count BIGINT NOT NULL,
    null_interest_count BIGINT NOT NULL,
    null_tax_count BIGINT NOT NULL,
    transformation_version VARCHAR(100) NOT NULL,
    created_at TIMESTAMP NOT NULL
);
```

Each pipeline stage writes its reconciliation metrics into this table.

For example:

```sql
INSERT INTO etl_reconciliation_audit (run_id, pipeline_name, stage_name, stage_sequence, business_date, tenant_id, legal_entity_id, currency, source_watermark, transformation_version, record_count, distinct_key_count, total_amount, total_principal, total_interest, total_tax, total_absolute_amount, null_amount_count, null_principal_count, null_interest_count, null_tax_count, created_at)
SELECT :run_id, 'financial_transaction_pipeline', 'customer_enrichment', 4,
    business_date, tenant_id, legal_entity_id, currency, :source_watermark, :transformation_version,
    COUNT(*), COUNT(DISTINCT transaction_id),
    CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(amount) END,
    CASE WHEN COUNT(*) = COUNT(principal) THEN SUM(principal) END,
    CASE WHEN COUNT(*) = COUNT(interest) THEN SUM(interest) END,
    CASE WHEN COUNT(*) = COUNT(tax) THEN SUM(tax) END,
    CASE WHEN COUNT(*) = COUNT(amount) THEN SUM(ABS(amount)) END,
    COUNT(*) - COUNT(amount),
    COUNT(*) - COUNT(principal),
    COUNT(*) - COUNT(interest),
    COUNT(*) - COUNT(tax),
    CURRENT_TIMESTAMP
FROM enriched_transactions
GROUP BY business_date, tenant_id, legal_entity_id, currency;
```

Bind :run_id, :source_watermark and :transformation_version through the database driver using the actual immutable snapshot and pipeline code/rule bundle. The example now groups by tenant/entity/date/currency and stores independent missing-value counts and guarded totals for amount, principal, interest and tax. This branch requires explicit values for all four measures, including a policy-defined zero tax where appropriate; unknown tax is not zero.

### 8.3 Compare consecutive stages using window functions

```sql
WITH stage_comparison AS (
    SELECT *,
        LAG(record_count) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_record_count,
        LAG(distinct_key_count) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_distinct_key_count,
        LAG(total_amount) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_total_amount,
        LAG(total_principal) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_total_principal,
        LAG(total_interest) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_total_interest,
        LAG(total_tax) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_total_tax,
        LAG(total_absolute_amount) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_total_absolute_amount,
        LAG(null_amount_count) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_null_amount_count,
        LAG(null_principal_count) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_null_principal_count,
        LAG(null_interest_count) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_null_interest_count,
        LAG(null_tax_count) OVER (PARTITION BY run_id, pipeline_name, business_date, source_watermark, transformation_version, tenant_id, legal_entity_id, currency ORDER BY stage_sequence) AS previous_null_tax_count
    FROM etl_reconciliation_audit
)
SELECT run_id, stage_name, stage_sequence, business_date, tenant_id, legal_entity_id,
    currency, source_watermark, transformation_version,
    previous_record_count, record_count,
    record_count - previous_record_count AS count_difference,
    previous_total_amount, total_amount,
    total_amount - previous_total_amount AS financial_difference,
    total_principal, total_interest, total_tax,
    null_amount_count, null_principal_count, null_interest_count, null_tax_count
FROM stage_comparison
WHERE previous_record_count IS NOT NULL AND (
    record_count IS DISTINCT FROM previous_record_count
    OR distinct_key_count IS DISTINCT FROM previous_distinct_key_count
    OR total_amount IS DISTINCT FROM previous_total_amount
    OR total_principal IS DISTINCT FROM previous_total_principal
    OR total_interest IS DISTINCT FROM previous_total_interest
    OR total_tax IS DISTINCT FROM previous_total_tax
    OR total_absolute_amount IS DISTINCT FROM previous_total_absolute_amount
    OR null_amount_count IS DISTINCT FROM previous_null_amount_count
    OR null_principal_count IS DISTINCT FROM previous_null_principal_count
    OR null_interest_count IS DISTINCT FROM previous_null_interest_count
    OR null_tax_count IS DISTINCT FROM previous_null_tax_count
    OR null_amount_count > 0 OR null_principal_count > 0
    OR null_interest_count > 0 OR null_tax_count > 0
)
ORDER BY business_date, tenant_id, legal_entity_id, currency, stage_sequence;
```

Example result:

| Stage                 | Count difference | Financial difference |
| --------------------- | ---------------- | -------------------- |
| Customer enrichment   | +2,000           | +₹20,00,000          |
| Financial aggregation | -2,000           | ₹0                   |

This identifies exactly where the financial values changed and where the record count subsequently returned to its original value.

This query diagnoses adjacent stages in a linear pipeline with one audit row per stage and identical snapshot, rule bundle and financial scope. Validate an expected stage manifest first: LAG alone cannot detect a missing stage or two entirely absent populations. This is a diagnostic delta, not a universal pass/fail rule; legitimate FX/discount/aggregation changes need independently calculated expected-output contracts. Branching pipelines require parent-stage lineage and explicit input/output contracts.

### 8.4 Account for legitimate financial transformations

Financial totals are not always expected to remain constant across all stages.

For example:

| Stage                    | Amount    | Reason                |
| ------------------------ | --------- | --------------------- |
| Gross transaction amount | ₹1,00,000 | Original amount       |
| Discount applied         | ₹90,000   | ₹10,000 discount      |
| Refund applied           | ₹85,000   | ₹5,000 refund         |
| Tax applied              | ₹1,00,300 | Illustrative 18% tax  |
| Final invoice            | ₹1,00,300 | Expected final amount |

Simply checking that every stage has an identical total would incorrectly mark valid transformations as failures.

Instead, define a reconciliation contract:

**Expected output = input + approved expected adjustments.**

**Unexplained difference = actual output − expected output.**

For example, a discount transformation could be validated using:

```sql
SELECT tenant_id, legal_entity_id, business_date, currency,
    COUNT(*) AS row_count,
    COUNT(*) - COUNT(gross_amount) AS missing_gross_rows,
    COUNT(*) - COUNT(discount_amount) AS missing_discount_rows,
    COUNT(*) - COUNT(net_amount) AS missing_output_rows,
    CASE WHEN COUNT(*) = COUNT(gross_amount) THEN SUM(gross_amount) END AS input_amount,
    CASE WHEN COUNT(*) = COUNT(discount_amount) THEN SUM(discount_amount) END AS total_discount,
    CASE WHEN COUNT(*) = COUNT(net_amount) THEN SUM(net_amount) END AS actual_output,
    CASE WHEN COUNT(*) = COUNT(gross_amount) AND COUNT(*) = COUNT(discount_amount)
        THEN SUM(gross_amount) - SUM(discount_amount) END AS expected_output,
    CASE WHEN COUNT(*) = COUNT(gross_amount) AND COUNT(*) = COUNT(discount_amount)
                   AND COUNT(*) = COUNT(net_amount)
        THEN SUM(net_amount) - (SUM(gross_amount) - SUM(discount_amount)) END AS unexplained_difference
FROM transformed_transactions
GROUP BY tenant_id, legal_entity_id, business_date, currency;
```

This audit contract requires explicit gross, discount and output values. If absence is contractually a zero discount, normalize that approved meaning before this audit; otherwise keep it unknown. Do not infer a zero merely because a SUM can skip the NULL. Only the unexplained difference should be treated as a reconciliation failure.

[data-warehouse-diagram:financial-recon-expected-adjustments]

| Pipeline operation   | Expected reconciliation contract                            |
| -------------------- | ----------------------------------------------------------- |
| Raw ingestion        | Same logical source records and values                      |
| Casting              | Financial values preserved at approved precision            |
| Deduplication        | One valid record per intended key                           |
| Dimension enrichment | Financial measures unchanged unless explicitly recalculated |
| Currency conversion  | Original amount × approved exchange rate                    |
| Discount calculation | Gross amount − discount                                     |
| Aggregation          | Sum preserved at equivalent financial scope                 |
| Allocation           | Sum of allocated amounts equals original amount             |
| Fact loading         | Expected inserts, updates and deletes applied               |

For CDC ingestion, I would reconcile the reconstructed logical table state rather than directly compare the number of CDC events with the number of source rows.

### 8.5 Use data lineage to isolate the faulty transformation

After identifying the first failing stage, I would inspect its lineage.

For example:

[data-warehouse-diagram:financial-recon-lineage]

This reveals which upstream fields, joins, reference datasets, and business formulas contribute to the incorrect metric.

I would then inspect the corresponding SQL or Spark code, deployment history, input data versions, and dimension records.

## 9. Additional root causes I would investigate

Even after validating joins, currencies, business rules, and historical dimensions, several other conditions can produce the same symptoms.

| Root cause                | Explanation                                         | Investigation                        |
| ------------------------- | --------------------------------------------------- | ------------------------------------ |
| CDC updates not applied   | Record exists with an outdated amount               | Compare source sequence numbers      |
| Out-of-order CDC events   | An older update overwrites a newer update           | Validate LSN, SCN or event sequence  |
| Incorrect MERGE condition | Update applied to the wrong transaction             | Review composite business keys       |
| Partial column updates    | Principal updated but interest remains stale        | Compare individual columns           |
| Data type truncation      | Decimal precision lost during casting               | Compare source and target schemas    |
| Incorrect deduplication   | Older transaction version retained                  | Inspect ordering in `ROW_NUMBER()`   |
| Late-arriving adjustments | Financial correction not yet processed              | Compare watermarks and posting dates |
| Timezone mismatch         | Transactions assigned to different accounting dates | Normalize business timestamps        |
| Stale materialized data   | Report reads an older aggregate                     | Inspect refresh history              |
| Incorrect reporting grain | Non-additive balances summed across time            | Review metric aggregation behavior   |
| Incremental load issue    | Updated historical records not reprocessed          | Inspect incremental predicates       |
| Unit conversion           | Cents interpreted as dollars                        | Validate unit and scale metadata     |

### Example: Incorrect CDC deduplication

A source transaction is updated twice.

| Transaction | Event sequence | Amount |
| ----------- | -------------- | ------ |
| T101        | 1001           | 10,000 |
| T101        | 1002           | 12,000 |
| T101        | 1003           | 15,000 |

If the target retains event 1001 rather than event 1003, both systems still contain one record, but the target amount is incorrect.

Correct deduplication:

```sql
WITH ranked_events AS (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY transaction_id
            ORDER BY event_sequence DESC
        ) AS rn
    FROM cdc_transactions
)
SELECT *
FROM ranked_events
WHERE rn = 1;
```

The simple ROW_NUMBER example assumes one declared key scope, non-NULL source ordering, unique/validated equal-version payloads and complete current-state after-images. Use the full tenant/entity key in multi-tenant streams and reject conflicting ties before ranking. Partial updates and event-history requirements need ordered reconstruction rather than keeping only the latest delta. Processing timestamps alone may be unreliable because records can arrive out of order.

The pipeline must also preserve delete events and correctly apply them when reconstructing current state.

## 10. How would I build an automated reconciliation framework?

For a production financial data warehouse, reconciliation should not be performed manually only after an incident.

I would build a reusable, configuration-driven reconciliation framework.

### 10.1 High-level architecture

A suitable implementation could use Airflow for orchestration, Spark for large-scale reconciliation, the data warehouse for SQL-based checks, and centralized logging and alerting for operational monitoring.

[data-warehouse-diagram:financial-recon-framework]

### 10.2 Configuration-driven reconciliation

Instead of writing separate validation code for every financial table, I would define the rules using metadata.

```yaml
reconciliation:
  name: financial_transactions

  source_table: source_transactions_snapshot
  target_table: fact_transactions

  business_keys:
    - tenant_id
    - transaction_id

  required_non_null_columns:
    - tenant_id
    - transaction_id
    - legal_entity_id
    - business_date
    - currency
    - principal_amount
    - interest_amount
    - converted_amount

  partition_columns:
    - tenant_id
    - legal_entity_id
    - business_date
    - currency

  validations:
    - type: record_count
      tolerance: 0
      severity: critical

    - type: unique_key
      tolerance: 0
      severity: critical

    - type: sum
      column: principal_amount
      tolerance: 0
      severity: critical

    - type: sum
      column: interest_amount
      tolerance: 0
      severity: critical

    - type: sum
      column: converted_amount
      tolerance: '0.01'
      severity: critical

    - type: record_level_comparison
      columns:
        - principal_amount
        - interest_amount
        - converted_amount

  on_failure:
    block_publication: true
    persist_mismatched_records: true
    send_alert: true
```

The YAML is an illustrative internal format. Parse the quoted 0.01 tolerance as an exact decimal. Required non-NULL checks and expected-population manifests precede sum comparisons; two unknown totals must never pass as equal. Tolerances require approval for the specific currency, precision, measure and scope; a blanket amount tolerance cannot excuse missing keys or values.

### 10.3 Absolute vs. percentage-based tolerance

For some financial metrics, both absolute and relative discrepancies may be useful.

**Absolute error = |target total − expected total|.**

**Relative error = absolute error / |expected total| × 100, for a nonzero expected total.**

[data-warehouse-diagram:financial-recon-tolerance]

For critical ledger balances, zero unexplained discrepancy may be required at the approved accounting precision.

A percentage-only threshold is dangerous because a small percentage of a large balance may still represent a substantial amount of money.

### 10.4 Reconciliation result storage

I would maintain two categories of audit tables.

**Run-level reconciliation table**

| Column              | Purpose                       |
| ------------------- | ----------------------------- |
| run_id              | Pipeline execution identifier |
| dataset_name        | Reconciled dataset            |
| business_date       | Accounting date               |
| source_watermark    | Source consistency checkpoint |
| expected_total      | Expected financial amount     |
| actual_total        | Target financial amount       |
| absolute_difference | Financial discrepancy         |
| mismatched_records  | Number of incorrect records   |
| status              | Pass or fail                  |
| rule_version        | Applied reconciliation rule   |
| executed_at         | Execution timestamp           |

**Record-level discrepancy table**

| Column             | Purpose                          |
| ------------------ | -------------------------------- |
| run_id             | Related reconciliation execution |
| transaction_id     | Incorrect record                 |
| column_name        | Incorrect financial attribute    |
| expected_value     | Expected value                   |
| actual_value       | Incorrect value                  |
| difference         | Financial impact                 |
| discrepancy_type   | Classification                   |
| first_failed_stage | Origin of the issue              |
| resolution_status  | Investigation or repair status   |

These tables provide an audit trail for engineering, finance, and compliance teams.

### 10.5 Airflow orchestration

A production Airflow DAG could be organized as follows:

[data-warehouse-diagram:financial-recon-orchestration]

I would load data into a staging or candidate partition first, perform reconciliation, and publish it only after critical validations succeed.

Depending on the warehouse, publication could use a transactional replacement, table or partition overwrite, atomic metadata operation, or controlled view switch.

This prevents incorrect financial data from becoming visible to downstream consumers.

## 11. How would I monitor financial reconciliation in production?

I would create a centralized dashboard displaying reconciliation results across financial pipelines, tenants, currencies, and business dates.

[data-warehouse-diagram:financial-recon-monitoring]

### Key operational metrics

| Metric                             | Purpose                                   |
| ---------------------------------- | ----------------------------------------- |
| Financial reconciliation pass rate | Overall data reliability                  |
| Absolute financial discrepancy     | Total magnitude of incorrect values       |
| Net financial discrepancy          | Overall overstatement or understatement   |
| Mismatched record count            | Number of affected transactions           |
| Reconciliation coverage            | Percentage of critical datasets validated |
| First failed pipeline stage        | Faster root cause identification          |
| Reconciliation execution time      | Validation overhead                       |
| Unresolved discrepancy age         | Incident resolution effectiveness         |
| Source-to-target freshness         | Detect incomplete replication             |
| Reprocessing success rate          | Recovery effectiveness                    |

Critical financial validation failures should generate actionable alerts containing the affected dataset, business date, source watermark, discrepancy amount, failing stage, pipeline run ID, and transformation version.

## 12. How would I fix the discrepancy safely?

Once the root cause has been identified, I would avoid directly updating individual financial values in production without an auditable recovery process.

### Recovery procedure

| Step                   | Action                                                      |
| ---------------------- | ----------------------------------------------------------- |
| 1. Contain             | Stop publication of affected data                           |
| 2. Preserve evidence   | Retain incorrect records, logs and audit metrics            |
| 3. Identify impact     | Determine affected dates, tenants, tables and reports       |
| 4. Fix root cause      | Correct join, FX logic, business rule or dimension handling |
| 5. Validate fix        | Test against known financial examples                       |
| 6. Reprocess           | Rebuild affected records or partitions                      |
| 7. Reconcile           | Verify record counts, keys and financial values             |
| 8. Publish             | Release corrected data                                      |
| 9. Refresh downstream  | Rebuild affected marts, aggregates and reports              |
| 10. Prevent recurrence | Add regression tests and quality gates                      |

### 12.1 Choosing a recovery strategy

| Strategy              | Suitable scenario                              |
| --------------------- | ---------------------------------------------- |
| Targeted MERGE        | Small number of incorrect records              |
| Partition replacement | Discrepancy isolated to certain business dates |
| Historical backfill   | Incorrect dimension or business-rule history   |
| Full table rebuild    | Widespread historical corruption               |
| Restore from snapshot | Accidental destructive transformation          |
| CDC replay            | Incorrect replication or event processing      |

Reprocessing should be idempotent so that executing the repair multiple times does not create additional transactions or change correct financial values.

If incorrect values were already used in officially closed accounting periods or regulatory reports, the correction must follow the organization's approved restatement and financial adjustment processes rather than silently modifying historical reports.

[data-warehouse-diagram:financial-recon-repair]

## 13. End-to-end production incident example

Consider a loan management data warehouse with the following characteristics.

| Parameter                | Value                |
| ------------------------ | -------------------- |
| Daily transaction volume | 5 million            |
| Source                   | PostgreSQL           |
| Ingestion                | Debezium and Kafka   |
| Processing               | Spark                |
| Target                   | Cloud data warehouse |
| Orchestration            | Airflow              |
| Financial reporting SLA  | 30 minutes           |

### Incident

The daily reconciliation reports:

| Metric       | Source     | Target       |
| ------------ | ---------- | ------------ |
| Record count | 5,000,000  | 5,000,000    |
| Principal    | ₹400 crore | ₹400 crore   |
| Interest     | ₹20 crore  | ₹20.4 crore  |
| Total        | ₹420 crore | ₹420.4 crore |

Financial discrepancy: **₹40 lakh.**

### Investigation

| Step                         | Finding                                                 |
| ---------------------------- | ------------------------------------------------------- |
| Compare source and raw layer | No discrepancy                                          |
| Compare raw and staging      | No discrepancy                                          |
| Compare principal            | Correct                                                 |
| Compare interest             | ₹40 lakh overstatement                                  |
| Group by loan product        | One product affected                                    |
| Group by business date       | Issue started after recent deployment                   |
| Record-level comparison      | 40,000 affected transactions                            |
| Inspect enrichment joins     | Multiple interest-rate versions matched                 |
| Inspect SCD dimension        | Overlapping historical validity periods                 |
| Inspect aggregation          | Duplicate rows aggregated into original transaction IDs |

Assume each affected transaction has an average excess interest amount of ₹100.

**40,000 affected transactions × INR 100 average excess = INR 4,000,000, or forty lakh.**

This explains the complete financial discrepancy.

[data-warehouse-diagram:financial-recon-incident-math]

### Root cause

A recent dimension-loading change failed to close previous interest-rate versions correctly.

As a result, transactions matched both old and new rate records. The downstream aggregation consolidated duplicated transaction IDs, restoring the original record count but overstating interest.

### Resolution

The engineering team corrects the SCD version intervals, implements temporal joins, and reprocesses the affected partitions using the original source snapshot and appropriate historical business rules.

| Metric                 | Before fix | After fix |
| ---------------------- | ---------- | --------- |
| Record count           | 5,000,000  | 5,000,000 |
| Principal              | ₹400 Cr    | ₹400 Cr   |
| Interest               | ₹20.4 Cr   | ₹20 Cr    |
| Incorrect transactions | 40,000     | 0         |
| Financial discrepancy  | ₹40 L      | ₹0        |

### Preventive measures

The pipeline now rejects overlapping dimension versions, validates the number of dimension matches per transaction, reconciles financial totals immediately after enrichment, and blocks publication if critical financial measures differ from their expected values.

[data-warehouse-diagram:financial-recon-incident-resolution]

## 14. Production design trade-offs

| Design decision                        | Advantage                             | Trade-off                                   |
| -------------------------------------- | ------------------------------------- | ------------------------------------------- |
| Full record-level reconciliation       | Highest validation coverage           | High compute and data transfer cost         |
| Partition-level reconciliation         | Efficient problem isolation           | May miss offsetting errors                  |
| Hash-based reconciliation              | Efficient comparison of wide records  | Serialization complexity and collision risk |
| Stage-level validation                 | Rapid root cause identification       | Additional execution overhead               |
| Persisting intermediate data           | Easier debugging and replay           | Additional storage cost                     |
| Incremental reconciliation             | Supports frequent processing SLAs     | May miss historical corruption              |
| Strict quality gates                   | Prevents incorrect data publication   | May delay reporting                         |
| Configurable tolerances                | Handles approved rounding differences | Poorly chosen tolerances can hide defects   |
| Independent expected-value calculation | Detects transformation bugs           | Additional development and maintenance      |

For a financial data warehouse, I would prioritize exact reconciliation of critical financial measures, incremental checks during regular processing, and periodic comprehensive record-level reconciliation.

The examples throughout this answer use hypothetical financial data, simplified business formulas, and PostgreSQL-compatible SQL. Actual accounting policies, financial precision, source snapshot mechanisms, and publication strategies must be adapted to the organization's requirements.

## 15. Interview-ready answer

If source and target record counts match but financial totals differ, I would treat it as a financial data integrity issue rather than a simple ingestion completeness issue.

First, I would ensure that both datasets represent the same logical snapshot, business date, transaction scope, currency, and financial metric definition. I would compare record counts, distinct business keys, individual financial measures, and both net and absolute discrepancies.

Next, I would investigate join cardinality because one-to-many or many-to-many joins can duplicate financial measures even when downstream aggregation restores the original record count.

I would validate currency conversion, exchange-rate dates, decimal precision, rounding policies, sign conventions, and business transformation rules. I would also verify historical dimension versions to ensure that each transaction uses the correct effective customer, product, or financial rate attributes.

To identify individual discrepancies, I would perform hierarchical reconciliation, starting with date-level and currency-level aggregates, followed by exact record-level comparisons using full outer joins or deterministic hashes.

I would then compare reconciliation metrics at every pipeline stage to identify the first point where an unexplained financial difference appears. This allows me to isolate the faulty transformation rather than investigate the entire pipeline indiscriminately.

Finally, I would correct the root cause, reprocess the affected data idempotently, reconcile the results, and publish the corrected financial data only after all critical validations pass.

For long-term prevention, I would implement a metadata-driven reconciliation framework with stage-level audit metrics, automated data quality gates, financial control totals, record-level discrepancy tracking, and centralized alerting.

**The fundamental principle is that matching record counts establish neither financial accuracy nor complete data integrity. A reliable financial data warehouse must validate business keys, financial measures, temporal correctness, transformation rules, and end-to-end reconciliation.**
