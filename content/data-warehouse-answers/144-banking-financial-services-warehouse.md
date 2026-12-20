# Design a data warehouse for a banking or financial services organization.

A banking data warehouse is a centralized analytical platform that consolidates data from core banking systems, payment platforms, lending systems, credit card systems, treasury applications, customer management systems, and the general ledger.

Unlike a conventional e-commerce or streaming data warehouse, a banking data warehouse must prioritize **financial accuracy, transactional integrity, reconciliation, historical consistency, security, auditability, and regulatory compliance**.

Even a small discrepancy between the data warehouse and the general ledger can result in incorrect financial statements, regulatory reporting errors, or inaccurate risk assessments.

The fundamental design principle is:

**Every reported financial amount must be accurate, explainable, historically reproducible, and traceable to its authoritative source.**

## 1. Gather functional and non-functional requirements

Before selecting technologies or designing tables, I would work with finance, accounting, treasury, risk management, compliance, fraud detection, and business teams.

### 1.1 Functional requirements

| Business area      | Analytical requirements                               |
| ------------------ | ----------------------------------------------------- |
| Retail banking     | Customer balances, deposits, withdrawals              |
| Corporate banking  | Corporate accounts, cash flows, credit exposure       |
| Finance            | General ledger, profitability, financial statements   |
| Lending            | Outstanding principal, repayments, interest, defaults |
| Treasury           | Currency exposure, liquidity, cash positions          |
| Risk management    | Credit risk, market risk, operational risk            |
| Compliance         | AML, KYC, regulatory reporting                        |
| Fraud detection    | Suspicious transactions and behavioral patterns       |
| Customer analytics | Customer lifetime value, segmentation, product usage  |
| Management         | Revenue, profitability, assets and liabilities        |

### 1.2 Non-functional requirements

The following are illustrative design targets for a large banking organization.

| Requirement                     | Example target                                           |
| ------------------------------- | -------------------------------------------------------- |
| Daily transaction volume        | 100 million transactions                                 |
| Peak ingestion throughput       | 20,000 transactions/sec                                  |
| Operational analytics freshness | 1–5 minutes                                              |
| Financial reporting             | Certified end-of-day data                                |
| Financial accuracy              | Exact reconciliation or approved exceptions              |
| Historical retention            | Based on applicable regulatory and business requirements |
| Availability                    | 99.99% for critical serving workloads                    |
| Disaster recovery RPO           | Less than 5 minutes for selected critical pipelines      |
| Disaster recovery RTO           | Less than 1 hour for selected critical workloads         |
| Auditability                    | End-to-end data lineage                                  |
| Security                        | Encryption, masking, least-privilege access              |
| Historical accuracy             | Point-in-time reproducibility                            |

These targets must be agreed upon with business and regulatory stakeholders rather than treated as universal banking requirements.

[data-warehouse-diagram:dw-bank-requirements]

## 2. High-level architecture

[data-warehouse-diagram:dw-bank-architecture]

### 2.1 Data sources

A bank typically has multiple heterogeneous operational systems:

- Core banking systems for savings and current accounts.
- Payment gateways, UPI, ATM, card and wire transfer systems.
- Loan origination and loan management systems.
- CRM and KYC systems.
- Treasury and foreign exchange systems.
- General ledger and accounting systems.
- Fraud detection and anti-money-laundering systems.
- External market data and credit bureau feeds.

Each dataset should have an explicitly designated system of record.

### 2.2 Technology stack

An example AWS-based implementation would be:

| Layer                | Technology                                |
| -------------------- | ----------------------------------------- |
| CDC ingestion        | AWS DMS / Debezium                        |
| Event streaming      | Apache Kafka / Amazon MSK                 |
| Stream processing    | Apache Flink / Spark Structured Streaming |
| Raw storage          | Amazon S3                                 |
| Lakehouse format     | Apache Iceberg                            |
| Batch processing     | AWS Glue / Amazon EMR                     |
| Enterprise warehouse | Amazon Redshift                           |
| Orchestration        | Apache Airflow                            |
| Data catalog         | AWS Glue Data Catalog                     |
| Governance           | AWS Lake Formation                        |
| Encryption           | AWS KMS                                   |
| Monitoring           | CloudWatch / Splunk                       |
| BI and reporting     | QuickSight / Power BI                     |

Snowflake or BigQuery could also serve as the enterprise warehouse. The architecture should be driven by financial controls and workload requirements rather than a particular vendor.

### 2.3 Separate provisional and certified data

I would maintain two distinct consumption paths.

| Operational analytics           | Certified financial reporting                |
| ------------------------------- | -------------------------------------------- |
| Near-real-time transactions     | Reconciled accounting transactions           |
| Fraud alerts                    | Regulatory reports                           |
| Intraday balances               | Certified closing balances                   |
| May contain provisional records | Controlled and approved records              |
| Optimized for low latency       | Optimized for accuracy and reproducibility   |
| Continuously refreshed          | Published through controlled close processes |

A transaction appearing in a real-time dashboard does not necessarily mean that it has been posted, settled, reconciled, or included in the official financial books.

[data-warehouse-diagram:dw-bank-paths]

## 3. How would you model customers, accounts, transactions, and account balances?

I would use a combination of:

- **Dimensional modeling:** For business intelligence and analytical consumption.
- **Normalized enterprise data model or Data Vault:** For integrating heterogeneous source systems and retaining historical changes.
- **Transaction fact tables:** For individual financial movements.
- **Periodic snapshot fact tables:** For daily and monthly balances.
- **Bridge tables:** For many-to-many relationships such as joint account ownership.

A banking warehouse should not be designed around a single massive transaction table. Different business processes require different grains.

### 3.1 Dimensional data model

Conceptual constellation schema using shared dimensions. Individual fact tables use the dimensions applicable to their grain.

[data-warehouse-diagram:dw-bank-constellation]

### 3.2 Define the grain of each fact table

| Fact table               | Grain                                                                        |
| ------------------------ | ---------------------------------------------------------------------------- |
| `fact_transaction`       | One business transaction                                                     |
| `fact_transaction_event` | One transaction lifecycle event                                              |
| `fact_account_posting`   | One financial posting against a customer account                             |
| `fact_gl_entry`          | One general ledger journal line                                              |
| `fact_daily_balance`     | One account, business date, currency and balance basis per snapshot version  |
| `fact_gl_daily_balance`  | One GL account, legal entity, currency, ledger and business date per version |
| `fact_loan_repayment`    | One loan repayment allocation                                                |
| `fact_interest_accrual`  | One account or contract accrual per accounting period                        |
| `fact_fx_revaluation`    | One foreign currency revaluation entry                                       |

Separating these grains prevents double-counting and supports accurate reconciliation.

### 3.3 Customer dimension

The customer dimension contains descriptive attributes about individuals and corporate customers.

**Table: **`dim_customer`

| Column              | Description                         |
| ------------------- | ----------------------------------- |
| customer_sk         | Surrogate version key               |
| customer_id         | Enterprise customer identifier      |
| customer_type       | Individual or corporate             |
| customer_segment    | Retail, premium, corporate          |
| country_code        | Customer country                    |
| risk_category       | Low, medium, high                   |
| kyc_status          | KYC verification status             |
| occupation_category | Employment classification           |
| valid_from          | Business-effective start time       |
| valid_to            | Business-effective end time         |
| is_current          | Latest applicable version indicator |

I would implement SCD Type 2 for historically significant attributes such as:

- Customer segmentation.
- Risk classification.
- KYC status.
- Tax residency.
- Customer relationship status.

Direct identifiers such as customer names, government identification numbers and phone numbers should preferably be maintained in a separately restricted customer identity store rather than broadly accessible analytical dimensions.

### 3.4 Customer identity resolution

A customer may have different identifiers across banking systems.

| Source system   | Source customer ID | Enterprise customer ID |
| --------------- | ------------------ | ---------------------- |
| Core banking    | CBS1001            | C9001                  |
| Credit card     | CC8001             | C9001                  |
| Loan management | LN5001             | C9001                  |
| CRM             | CRM2001            | C9001                  |

I would implement a master data management layer that maintains:

```text
customer_identity_mapping
-------------------------
source_system
source_customer_id
enterprise_customer_id
match_method
match_confidence
valid_from
valid_to
```

Customer merges and splits must also be historically traceable. Incorrect identity resolution could combine the financial information of unrelated customers, creating both analytical and privacy risks.

### 3.5 Account dimension

**Table: **`dim_account`

| Column               | Description                          |
| -------------------- | ------------------------------------ |
| account_sk           | Surrogate version key                |
| account_id           | Stable enterprise account identifier |
| account_number_token | Tokenized account number             |
| account_type         | Savings, current, loan, credit card  |
| product_sk           | Banking product                      |
| branch_sk            | Account servicing branch             |
| legal_entity_sk      | Account-owning legal entity          |
| currency_code        | Account denomination                 |
| account_open_date    | Opening date                         |
| account_close_date   | Closure date                         |
| account_status       | Active, dormant, frozen, closed      |
| valid_from           | Effective start                      |
| valid_to             | Effective end                        |

Account status, branch assignment and product classification may require SCD Type 2.

For genuinely multicurrency accounts, I would model separate currency positions or subaccounts associated with the parent account.

### 3.6 Handle joint accounts

A customer can own multiple accounts, and one account can belong to multiple customers.

Therefore, storing a single `customer_id` in `dim_account` is insufficient.

**Table: **`bridge_customer_account`

| customer_id | account_id | relationship_type | Allocation |
| ----------- | ---------- | ----------------- | ---------- |
| C101        | A501       | Joint owner       | 60%        |
| C102        | A501       | Joint owner       | 40%        |
| C103        | A502       | Primary owner     | 100%       |

The bridge should also include effective dates and distinguish ownership from authorized signatory, beneficiary, guardian and other relationship types.

Suppose account A501 has a balance of ₹1,00,000.

A naive join would produce:

| Customer        | Balance   |
| --------------- | --------- |
| C101            | ₹1,00,000 |
| C102            | ₹1,00,000 |
| Incorrect total | ₹2,00,000 |

An approved proportional attribution rule could instead produce ₹60,000 and ₹40,000.

However, some risk or regulatory reports may require the full exposure to be attributed to each liable party. Allocation percentages should therefore be governed by the metric's business definition, not assumed to represent legal ownership.

[data-warehouse-diagram:dw-bank-joint]

### 3.7 Transaction fact table

**Grain: One business transaction.**

```sql
CREATE TABLE fact_transaction (
    transaction_id           VARCHAR(100),
    source_system            VARCHAR(50),
    transaction_type         VARCHAR(50),
    transaction_status       VARCHAR(30),
    transaction_timestamp    TIMESTAMP,
    business_date            DATE,
    settlement_date          DATE,
    source_account_id        VARCHAR(100),
    destination_account_id   VARCHAR(100),
    channel_sk               BIGINT,
    legal_entity_sk          BIGINT,
    transaction_currency     CHAR(3),
    transaction_amount       DECIMAL(38, 8),
    functional_currency      CHAR(3),
    functional_amount        DECIMAL(38, 8),
    fx_rate_id               BIGINT,
    reversal_of_txn_id       VARCHAR(100),
    ingestion_timestamp      TIMESTAMP,
    batch_id                 VARCHAR(100)
);
```

The transaction table supports questions such as:

- How many transactions occurred yesterday?
- What is the total UPI transaction volume?
- What percentage of payments failed?
- What is the average transaction value?
- Which channels are most frequently used?
- How many transactions were reversed?

The stable transaction identifier must be globally unique or qualified by its source system, source instance and legal-entity/tenant scope where needed. Apply the same identity discipline to postings, journals, accounts and source positions. These are logical schema examples; define non-null keys, enforce uniqueness in the actual ingestion/sink implementation, and add required currency, status, time and version fields. A warehouse key declaration alone is not a portable enforcement mechanism.

### 3.8 Transaction lifecycle events

Banking transactions frequently pass through multiple states.

I would maintain an append-only event table.

| transaction_id | event_type | event_timestamp |
| -------------- | ---------- | --------------- |
| T1001          | INITIATED  | 10:00:01        |
| T1001          | AUTHORIZED | 10:00:02        |
| T1001          | POSTED     | 10:00:05        |
| T1001          | SETTLED    | 12:30:00        |

This allows the bank to measure authorization latency, settlement delays, failure rates and transaction state at a historical point in time.

A pending or authorized transaction should not automatically be included in booked financial balances.

[data-warehouse-diagram:dw-bank-lifecycle]

### 3.9 Account posting fact table

A business transaction may affect multiple accounts.

Suppose Customer A transfers ₹5,000 to Customer B within the same bank.

**Business transaction:**

| transaction_id | Type              | Amount |
| -------------- | ----------------- | ------ |
| T1001          | Internal transfer | ₹5,000 |

**Account postings:**

| posting_id | transaction_id | account_id | Balance movement |
| ---------- | -------------- | ---------- | ---------------- |
| P1001      | T1001          | A101       | −₹5,000          |
| P1002      | T1001          | A102       | +₹5,000          |

The business transaction amount is ₹5,000, while the absolute sum of the postings is ₹10,000.

Therefore:

- Transaction volume comes from the transaction fact.
- Account movements come from the account posting fact.
- Accounting movements come from the GL fact.
- Outstanding balances come from the balance snapshot fact.

Joining all these fact tables and aggregating amounts without first aligning their grains would produce incorrect financial metrics.

### 3.10 General ledger fact table

**Grain: One accounting journal line.**

```sql
CREATE TABLE fact_gl_entry (
    journal_id            VARCHAR(100),
    journal_line_id       VARCHAR(100),
    transaction_id        VARCHAR(100),
    ledger_id             VARCHAR(50),
    gl_account_sk         BIGINT,
    legal_entity_sk       BIGINT,
    accounting_date       DATE,
    posting_timestamp     TIMESTAMP,
    debit_credit          CHAR(1),
    currency_code         CHAR(3),
    original_amount       DECIMAL(38, 8),
    functional_currency   CHAR(3),
    functional_amount     DECIMAL(38, 8),
    posting_status        VARCHAR(30),
    source_system         VARCHAR(50),
    batch_id              VARCHAR(100)
);
```

The GL dimension represents the bank's chart of accounts:

| GL code | Description            | Classification |
| ------- | ---------------------- | -------------- |
| 100100  | Cash                   | Asset          |
| 120100  | Loan receivables       | Asset          |
| 210100  | Customer deposits      | Liability      |
| 410100  | Interest income        | Revenue        |
| 420100  | Transaction fee income | Revenue        |
| 510100  | Interest expense       | Expense        |

The warehouse should ingest authoritative accounting entries rather than independently inventing them. Derived accounting entries may be used as expected values for reconciliation.

## 4. How would you handle multiple currencies?

A global financial institution may process transactions in hundreds of currencies while reporting financial results in one or more consolidated currencies.

I would distinguish between four currency concepts.

[data-warehouse-diagram:dw-bank-currencies]

| Currency             | Meaning                                               |
| -------------------- | ----------------------------------------------------- |
| Transaction currency | Currency in which the transaction originated          |
| Account currency     | Currency in which the customer account is maintained  |
| Functional currency  | Currency of the entity's primary economic environment |
| Reporting currency   | Currency used for consolidated financial reporting    |

### 4.1 Preserve original and converted amounts

Suppose an Indian customer purchases a product for USD 100.

Assume an illustrative exchange rate of ₹85 per USD and no additional charges.

| Attribute          | Value                    |
| ------------------ | ------------------------ |
| Transaction amount | 100 USD                  |
| Account amount     | 8,500 INR                |
| Functional amount  | 8,500 INR                |
| FX rate            | 85 INR/USD               |
| FX rate type       | Applied transaction rate |
| Account currency   | INR                      |

I would never discard the original transaction amount after currency conversion.

Both original and converted values are necessary for:

- Customer disputes.
- Accounting reconciliation.
- Currency exposure analysis.
- Regulatory reporting.
- Historical reconstruction.

### 4.2 Currency dimension

**Table: **`dim_currency`

| currency_code | currency_name | Minor unit decimals |
| ------------- | ------------- | ------------------- |
| INR           | Indian Rupee  | 2                   |
| USD           | US Dollar     | 2                   |
| EUR           | Euro          | 2                   |
| JPY           | Japanese Yen  | 0                   |
| KWD           | Kuwaiti Dinar | 3                   |

Different currencies have different decimal precision requirements.

I would use fixed-point `DECIMAL` or `NUMERIC` types instead of floating-point types.

For example:

```text
transaction_amount DECIMAL(38, 8)
exchange_rate      DECIMAL(38, 12)
```

Actual precision and rounding rules should be determined by the supported instruments, currency minor units and accounting policies. Intermediate calculations may require higher precision than final booked amounts.

### 4.3 Exchange rate fact table

**Table: **`fact_exchange_rate`

| rate_id | rate_date | From | To  | Rate  | Rate type   |
| ------- | --------- | ---- | --- | ----- | ----------- |
| 101     | Dec 10    | USD  | INR | 85.00 | TRANSACTION |
| 102     | Dec 10    | USD  | INR | 85.20 | EOD         |
| 103     | Dec 11    | USD  | INR | 85.50 | EOD         |
| 104     | Dec 10    | EUR  | INR | 92.00 | EOD         |

Exchange rate records should also contain:

- Rate source and provider.
- Effective timestamp.
- Publication timestamp.
- Bid, ask or midpoint classification.
- Rate version.
- Approval status.
- Quotation direction.

A rate of 85 INR/USD must not accidentally be interpreted as 85 USD/INR.

### 4.4 Use different rates for different purposes

| Rate type                | Usage                                           |
| ------------------------ | ----------------------------------------------- |
| Applied transaction rate | Actual transaction conversion                   |
| Closing rate             | Period-end valuation                            |
| Average rate             | Selected reporting calculations where permitted |
| Historical rate          | Historical-cost accounting                      |
| Bid/ask rate             | Treasury and trading calculations               |

Under IAS 21, where applicable, initial foreign-currency recognition generally uses the transaction-date rate, and period-end monetary balances generally use the closing rate. Instrument-specific classification, non-monetary items and exchangeability require the applicable accounting policy. [IFRS Foundation IAS 21](https://www.ifrs.org/content/dam/ifrs/publications/pdf-standards/english/2024/issued/part-a/ias-21-the-effects-of-changes-in-foreign-exchange-rates.pdf?bypass=on).

### 4.5 Foreign currency revaluation

Suppose a bank holds a USD-denominated monetary asset of USD 10,000.

[data-warehouse-diagram:dw-bank-revaluation]

For the supplied **USD 10,000** asset, the original rate of **₹85/USD** gives **₹8,50,000**, and the closing rate of **₹86/USD** gives **₹8,60,000**. The translated asset increases by **₹10,000**; the USD quantity is unchanged.

The underlying USD balance remains unchanged.

The original asset has not increased in USD. Its translated INR value has increased because of exchange rate movements.

I would store the revaluation separately in `fact_fx_revaluation` and reconcile it against the treasury or GL revaluation journal.

The accounting classification of the exchange difference depends on applicable standards and instrument-specific treatment.

### 4.6 Worked currency conversion example

| Input or result | Value |
| --- | --- |
| USD monetary asset | USD 10,000 |
| Original rate | 85 INR per USD |
| Closing rate | 86 INR per USD |
| Original INR valuation | ₹8,50,000.00 |
| Closing INR valuation | ₹8,60,000.00 |
| Revaluation difference | +₹10,000.00 |

This is a fixed illustration using the supplied values. Apply approved rate versions, instrument treatment and decimal rounding; it does not provide live exchange rates.

### 4.7 Production considerations

Missing exchange rates must not silently default to 1. Historical reports must reference the exchange rate version used during their original generation. Rate corrections should trigger controlled recalculations.

Additionally, amounts denominated in different currencies should never be summed directly. Currency conversion or currency-specific grouping must occur first.

## 5. How would you implement daily balance snapshots?

Account balances are among the most important datasets in a banking data warehouse.

Calculating every historical balance by scanning all transactions since account creation would be computationally expensive.

Instead, I would implement a **periodic snapshot fact table**.

### 5.1 Different types of balances

A bank may maintain multiple balances for the same account.

| Balance type          | Description                                     |
| --------------------- | ----------------------------------------------- |
| Ledger balance        | Balance based on booked transactions            |
| Available balance     | Amount currently available for use              |
| Cleared balance       | Balance after applicable clearing               |
| Hold amount           | Funds temporarily blocked                       |
| Outstanding principal | Remaining loan principal                        |
| Accrued interest      | Interest accumulated but not necessarily posted |
| Overdraft limit       | Approved overdraft facility                     |

For example:

| Attribute         | Amount  |
| ----------------- | ------- |
| Ledger balance    | ₹50,000 |
| Pending card hold | ₹5,000  |
| Available balance | ₹45,000 |

The exact available balance calculation depends on the product, overdraft facility, settlement rules and pending credits.

### 5.2 Daily balance snapshot table

```sql
CREATE TABLE fact_daily_balance (
    business_date          DATE,
    account_id             VARCHAR(100),
    account_sk             BIGINT,
    legal_entity_sk        BIGINT,
    currency_code          CHAR(3),
    balance_basis          VARCHAR(30),
    opening_balance        DECIMAL(38, 8),
    credit_amount          DECIMAL(38, 8),
    debit_amount           DECIMAL(38, 8),
    net_adjustment_amount  DECIMAL(38, 8),
    closing_balance        DECIMAL(38, 8),
    available_balance      DECIMAL(38, 8),
    hold_amount            DECIMAL(38, 8),
    transaction_count      BIGINT,
    reporting_currency     CHAR(3),
    reporting_balance      DECIMAL(38, 8),
    fx_rate_id             BIGINT,
    snapshot_version       INTEGER,
    snapshot_status        VARCHAR(30),
    batch_id               VARCHAR(100),
    created_at             TIMESTAMP
);
```

**Grain:** One account, business date, currency, balance basis and snapshot version.

The certified reporting view exposes only the approved version for each business key.

[data-warehouse-diagram:dw-bank-snapshot]

### 5.3 Balance calculation

For a deposit account using the customer-facing balance convention:

**Closing balance = opening balance + credits − debits + separately classified net adjustments.**

Where:

- B_open = opening balance.
- C = credits.
- D = debits.
- A = separately classified net adjustments.
- B_close = closing balance.

Adjustments must not also be counted in credits or debits.

Consider the following transactions:

| Date   | Opening balance | Credits | Debits | Closing balance |
| ------ | --------------- | ------- | ------ | --------------- |
| Dec 10 | ₹10,000         | ₹5,000  | ₹2,000 | ₹13,000         |
| Dec 11 | ₹13,000         | ₹4,000  | ₹3,000 | ₹14,000         |
| Dec 12 | ₹14,000         | ₹0      | ₹1,000 | ₹13,000         |
| Dec 13 | ₹13,000         | ₹7,000  | ₹2,000 | ₹18,000         |

The tabulated closing balances are **₹13,000 → ₹14,000 → ₹13,000 → ₹18,000**; each next opening carries forward the preceding certified close.

The next day's opening balance should match the previous day's approved closing balance, subject to explicitly recorded migrations or opening adjustments.

For assets, liabilities and lending products, I would use a standardized signed balance movement derived from the applicable accounting convention rather than blindly applying the same debit-credit formula.

### 5.4 End-of-day processing workflow

1. **Confirm source system close**

   Receive end-of-day completion marker and source control totals.
2. **Ingest final transactions and postings**

   Process records up to the approved accounting cutoff.
3. **Validate and deduplicate**

   Check transaction IDs, source offsets, currencies and completeness.
4. **Retrieve previous closing balances**

   Use the previously certified snapshot.
5. **Calculate new closing balances**

   Aggregate all qualifying account movements.
6. **Apply approved FX valuation**

   Convert balances into applicable reporting currencies.
7. **Reconcile balances**

   Compare against source balances and GL control accounts.
8. **Certify and publish**

   Release the approved snapshot and preserve audit evidence.

I would not trigger official financial reporting simply because the clock reaches midnight. The pipeline should depend on the bank's business calendar, accounting cutoff and source close confirmation.

[data-warehouse-diagram:dw-bank-eod]

### 5.5 SQL implementation

The following example assumes that all booked posting amounts have already been normalized into signed account balance movements.

```sql
WITH daily_movements AS (
    SELECT legal_entity_sk, account_id, currency_code,
        SUM(CASE WHEN signed_amount > 0 THEN signed_amount ELSE 0 END) AS inflow_amount,
        SUM(CASE WHEN signed_amount < 0 THEN ABS(signed_amount) ELSE 0 END) AS outflow_amount,
        SUM(signed_amount) AS net_movement
    FROM fact_account_posting
    WHERE business_date = DATE '2026-12-13'
      AND posting_status = 'POSTED'
    GROUP BY legal_entity_sk, account_id, currency_code
), previous_balance AS (
    SELECT legal_entity_sk, account_id, currency_code, closing_balance
    FROM vw_certified_daily_balance
    WHERE business_date = DATE '2026-12-12'
      AND balance_basis = 'BOOKED'
), positions AS (
    SELECT a.legal_entity_sk, a.account_id, a.currency_code,
        COALESCE(p.closing_balance, a.approved_opening_balance) AS opening_balance,
        COALESCE(m.inflow_amount, 0) AS inflow_amount,
        COALESCE(m.outflow_amount, 0) AS outflow_amount,
        COALESCE(m.net_movement, 0) AS net_movement
    FROM vw_snapshot_eligible_account_currency a
    LEFT JOIN previous_balance p
      ON a.legal_entity_sk = p.legal_entity_sk
     AND a.account_id = p.account_id
     AND a.currency_code = p.currency_code
    LEFT JOIN daily_movements m
      ON a.legal_entity_sk = m.legal_entity_sk
     AND a.account_id = m.account_id
     AND a.currency_code = m.currency_code
)
SELECT legal_entity_sk, account_id, DATE '2026-12-13' AS business_date,
    currency_code, opening_balance, inflow_amount, outflow_amount,
    opening_balance + net_movement AS closing_balance,
    CASE WHEN opening_balance IS NULL THEN 'MISSING_OPENING_BALANCE'
         ELSE 'READY_FOR_RECONCILIATION' END AS calculation_status
FROM positions;
```

The revised calculation keeps a missing opening balance as NULL and labels it MISSING_OPENING_BALANCE. The eligible-position view may supply approved_opening_balance only for an authorized new-account or migration opening at this cutoff; explicitly approved zero is allowed, while a missing value is not silently zeroed. A previous certified balance takes precedence. READY_FOR_RECONCILIATION is not certification: reject missing openings and complete all source, posting, FX and GL controls before publication.

The posting and previous-balance inputs are scoped by legal entity, enterprise account and currency. Each eligible position and prior certified position must be unique, booked movements must be complete and deduplicated, and invalid amounts/currencies must fail upstream validation. An account-currency key alone is insufficient if it is reused across entities or source instances.

The eligible account population must include accounts with no transactions as well as accounts closed during the reporting period where required.

[data-warehouse-diagram:dw-bank-opening]

### 5.6 Source balances versus derived balances

I would ingest both:

| Balance                       | Source                     |
| ----------------------------- | -------------------------- |
| Authoritative closing balance | Core banking system        |
| Calculated closing balance    | Warehouse-derived postings |
| Difference                    | Reconciliation engine      |

For example:

| Account | Source balance | Derived balance | Difference |
| ------- | -------------- | --------------- | ---------- |
| A101    | ₹50,000        | ₹50,000         | ₹0         |
| A102    | ₹75,000        | ₹74,900         | ₹100       |
| A103    | ₹20,000        | ₹20,000         | ₹0         |

Account A102 requires investigation.

This provides an independent validation of warehouse completeness and transformation correctness.

### 5.7 Balances are semi-additive measures

This is an important dimensional modeling concept.

Balances can generally be aggregated across accounts at the same point in time and in the same currency. However, they cannot be meaningfully summed across dates.

| Date   | Account balance |
| ------ | --------------- |
| Dec 10 | ₹10,000         |
| Dec 11 | ₹12,000         |
| Dec 12 | ₹15,000         |

Adding these balances produces ₹37,000, which is not the account's current balance.

Correct metrics include:

| Metric                | Value      |
| --------------------- | ---------- |
| Closing balance       | ₹15,000    |
| Average daily balance | ₹12,333.33 |
| Maximum balance       | ₹15,000    |
| Minimum balance       | ₹10,000    |

### 5.8 Estimate snapshot storage requirements

Suppose the bank has 100 million account-currency positions, with an average logical record size of 200 bytes.

| Parameter                              | Value        |
| -------------------------------------- | ------------ |
| Account-currency positions             | 100 million  |
| Rows generated per day                 | 100 million  |
| Rows generated per year                | 36.5 billion |
| Uncompressed daily data                | 20 GB        |
| Uncompressed annual data               | 7.3 TB       |
| Annual data at assumed 4:1 compression | 1.825 TB     |

This excludes additional snapshot versions, replicas, metadata, staging tables and disaster recovery copies.

[data-warehouse-diagram:dw-bank-storage]

I would optimize using date-based partitioning in the lakehouse, columnar compression, incremental processing, recent data caching and historical archival.

I would not create one physical partition per account.

For extremely large account populations, change-only balance storage with periodic checkpoints can reduce cost, but it increases historical query complexity. Dense daily snapshots are usually easier to audit and consume.

## 6. How would you reconcile transactions against the general ledger?

Reconciliation is one of the most critical aspects of banking data engineering.

The general ledger represents the authoritative accounting records of the organization. The data warehouse must demonstrate that its financial records agree with the GL at the appropriate reconciliation grain.

### 6.1 Understand double-entry accounting

Every complete accounting journal must balance total debits and total credits in the relevant ledger and balancing currency.

For example, a customer deposits ₹10,000 in cash.

| GL account                 | Debit   | Credit  |
| -------------------------- | ------- | ------- |
| Cash asset                 | ₹10,000 | ₹0      |
| Customer deposit liability | ₹0      | ₹10,000 |
| Total                      | ₹10,000 | ₹10,000 |

The bank's cash assets increase, and its liability toward the customer also increases.

**Debit cash asset ₹10,000; credit customer deposit liability ₹10,000. The complete journal balances to zero.**

### 6.2 Implement multiple levels of reconciliation

| Level                   | Validation                                                     |
| ----------------------- | -------------------------------------------------------------- |
| Source-to-ingestion     | Source records versus ingested records                         |
| Ingestion-to-warehouse  | Raw records versus transformed records                         |
| Transaction-to-posting  | Business transactions versus account movements                 |
| Journal validation      | Total debits versus total credits                              |
| Subledger-to-GL         | Product or account balances versus GL control balances         |
| External reconciliation | Settlement records versus clearing or external bank statements |
| Report-to-GL            | Financial report totals versus authoritative accounting totals |

A balanced GL journal alone does not guarantee correctness. An entire balanced journal could be missing or duplicated, or it could be assigned to incorrect GL accounts.

### 6.3 Source-to-target reconciliation

For every ingestion batch, I would capture control totals.

| Metric                   | Source    | Warehouse | Result |
| ------------------------ | --------- | --------- | ------ |
| Transaction count        | 1,000,000 | 1,000,000 | Pass   |
| Total debit amount       | ₹50 crore | ₹50 crore | Pass   |
| Total credit amount      | ₹48 crore | ₹48 crore | Pass   |
| Distinct transaction IDs | 1,000,000 | 1,000,000 | Pass   |
| Missing identifiers      | 0         | 0         | Pass   |

Controls should be grouped by source, business date, currency, transaction type and legal entity where appropriate. The ₹50-crore debit and ₹48-crore credit figures above compare the same extract scope between source and target; they are not proof that a complete double-entry journal balances. Reconcile complete journals separately and verify source-close markers, missing identities and record-level completeness.

For stronger validation, record-level matching and deterministic checksums can supplement counts and amount totals.

### 6.4 Validate double-entry journals

```sql
SELECT
    source_system,
    legal_entity_sk,
    ledger_id,
    journal_id,
    functional_currency,

    SUM(
        CASE WHEN debit_credit = 'D'
             THEN functional_amount ELSE 0 END
    ) AS total_debit,

    SUM(
        CASE WHEN debit_credit = 'C'
             THEN functional_amount ELSE 0 END
    ) AS total_credit

FROM fact_gl_entry

WHERE accounting_date = DATE '2026-12-13'
  AND posting_status = 'POSTED'

GROUP BY
    source_system,
    legal_entity_sk,
    ledger_id,
    journal_id,
    functional_currency

HAVING
    SUM(CASE WHEN debit_credit IS NULL OR debit_credit NOT IN ('D', 'C')
                  OR functional_amount IS NULL OR functional_amount < 0
                  OR functional_currency IS NULL
             THEN 1 ELSE 0 END) > 0
    OR
    SUM(
        CASE
            WHEN debit_credit = 'D'
                THEN functional_amount
            WHEN debit_credit = 'C'
                THEN -functional_amount
        END
    ) <> 0;
```

The revised query groups by source system as well as entity, ledger, journal and functional currency. It flags invalid/null debit-credit indicators, missing or negative functional amounts, missing balancing currency, and nonzero signed differences. This assumes amounts are unsigned magnitudes and D/C supplies the sign. Reject invalid/null grouping identities upstream and scope source_system to a unique source instance. A balanced but duplicated or wholly missing journal still requires identity and source-completeness controls.

In production, I would additionally check for incomplete journals crossing ingestion boundaries, duplicate journal lines, invalid debit-credit indicators and invalid currency codes.

### 6.5 Subledger-to-general-ledger reconciliation

A bank may maintain millions of individual customer deposit accounts, while the GL maintains aggregated control accounts.

Suppose the customer deposit subledger contains:

| Customer account | Closing balance |
| ---------------- | --------------- |
| A101             | ₹50,000         |
| A102             | ₹75,000         |
| A103             | ₹25,000         |
| Total            | ₹1,50,000       |

The corresponding customer deposit GL control account should contain a liability balance of ₹1,50,000 after aligning sign conventions and reconciliation scope.

I would maintain a governed mapping table.

```text
map_product_to_gl_account
-------------------------
legal_entity_id
product_id
balance_component
currency_code
ledger_id
gl_account_code
sign_multiplier
valid_from
valid_to
mapping_version
approval_status
```

For example:

| Product/component        | GL account |
| ------------------------ | ---------- |
| Savings principal        | 210101     |
| Current account deposits | 210102     |
| Fixed deposits           | 210103     |
| Loan principal           | 120101     |
| Accrued loan interest    | 120102     |

The actual mapping may also depend on accounting event, impairment status, entity and product configuration.

### 6.6 Reconciliation engine architecture

[data-warehouse-diagram:dw-bank-reconciliation]

### 6.7 Maintain reconciliation results

```text
fact_reconciliation_result
--------------------------
reconciliation_id
reconciliation_type
business_date
legal_entity_id
ledger_id
currency_code
control_account_code
source_amount
target_amount
difference_amount
source_count
target_count
reconciliation_status
exception_reason
assigned_owner
approval_status
reconciliation_run_id
resolved_at
```

Possible reconciliation statuses include `MATCHED`, `UNMATCHED`, `TIMING_DIFFERENCE`, `UNDER_INVESTIGATION`, `APPROVED_EXCEPTION` and `RESOLVED`.

### 6.8 Handle discrepancies

| Discrepancy                  | Resolution                                     |
| ---------------------------- | ---------------------------------------------- |
| Missing transaction          | Replay missing source records                  |
| Duplicate posting            | Deduplicate using authoritative posting ID     |
| Incorrect FX rate            | Apply approved rate and recalculate            |
| Incorrect GL mapping         | Correct versioned mapping and reprocess        |
| Settlement timing difference | Track as an outstanding reconciling item       |
| Late transaction             | Apply controlled period correction             |
| Source accounting error      | Request correction in the authoritative system |
| Rounding difference          | Apply documented accounting tolerance policy   |

A data engineer should never insert arbitrary adjustment records merely to make the numbers match.

Corrections must be legitimate, approved and traceable.

## 7. How would you maintain point-in-time historical accuracy?

Financial institutions must answer not only what the current value is, but also:

- What was the balance on a historical date?
- What was the customer's risk classification at that time?
- What information was available when the report was submitted?
- Which exchange rate was used?
- What changed after the original report?

I would implement multiple complementary historical mechanisms.

### 7.1 Slowly Changing Dimension Type 2

Suppose a customer is reclassified from low risk to high risk.

| customer_sk | customer_id | Risk | Valid from | Valid to   |
| ----------- | ----------- | ---- | ---------- | ---------- |
| 101         | C1001       | LOW  | Jan 1      | Jul 1      |
| 205         | C1001       | HIGH | Jul 1      | Open-ended |

A transaction occurring on June 15 should normally reference customer version 101 for an analysis based on the risk classification effective on the transaction date.

A transaction occurring on July 15 should reference version 205.

Historical risk reports would become incorrect if every transaction were joined against the latest customer record.

[data-warehouse-diagram:dw-bank-temporal]

### 7.2 Point-in-time joins

```sql
SELECT
    t.transaction_id,
    t.transaction_timestamp,
    t.transaction_amount,
    c.risk_category

FROM vw_resolved_transaction_customer t

LEFT JOIN dim_customer c
    ON t.customer_id = c.customer_id

   AND t.transaction_timestamp >= c.valid_from

   AND (t.transaction_timestamp < c.valid_to OR c.valid_to IS NULL);
```

The revised query reads vw_resolved_transaction_customer, a governed view that exposes the appropriate enterprise customer identifier for the chosen transaction-party role. The original transaction DDL does not contain customer_id. The view must define its grain and resolve joint ownership or multiple participants explicitly; the query is not a license to multiply transaction amounts through a many-party join.

A LEFT JOIN retains unresolved dimensions for quarantine and reconciliation. NULL valid_to means open-ended in this example, with half-open boundaries; validate that eligible dimension intervals do not overlap. This business-valid-time join alone does not reconstruct what was known at a historical report cutoff.

I prefer half-open validity intervals:

```text
valid_from <= event_timestamp < valid_to
```

This avoids overlapping matches at dimension version boundaries.

For high-volume fact tables, resolving surrogate keys during ingestion usually improves query performance.

### 7.3 Bitemporal data modeling

SCD Type 2 alone may not be sufficient for financial reporting.

Consider the following scenario:

- January 1: Customer's risk classification changes to HIGH.
- January 10: The bank receives the corrected information.
- January 5: A report had already been generated using LOW.

Two dates are important:

| Temporal dimension | Meaning                                             |
| ------------------ | --------------------------------------------------- |
| Valid time         | When the information was true in the business       |
| System time        | When the warehouse knew or recorded the information |

A bitemporal table contains:

```text
customer_id
risk_category

valid_from
valid_to

system_from
system_to
```

The same dataset can support two historical interpretations.

| Query                                      | Result |
| ------------------------------------------ | ------ |
| What did we believe on January 5?          | LOW    |
| What do we now know was true on January 5? | HIGH   |

This distinction is essential when reconstructing originally submitted reports versus corrected historical reports.

For example, a bitemporal lookup can constrain both clocks:

```sql
SELECT customer_id, risk_category
FROM customer_risk_bitemporal
WHERE customer_id = :customer_id
  AND valid_from <= :business_ts
  AND (valid_to > :business_ts OR valid_to IS NULL)
  AND system_from <= :knowledge_cutoff
  AND (system_to > :knowledge_cutoff OR system_to IS NULL);
```

The parameters distinguish business time from report knowledge time. Capture actual publication/availability time when it differs from warehouse recording time. Reject overlapping valid-and-system intervals, preserve historical revisions, and do not silently select a latest row to hide conflicting history.

[data-warehouse-diagram:dw-bank-bitemporal]

### 7.4 Preserve multiple transaction dates

Banking transactions can contain several different dates.

| Date                    | Meaning                                                 |
| ----------------------- | ------------------------------------------------------- |
| Event timestamp         | When the customer initiated the transaction             |
| Authorization timestamp | When authorization occurred                             |
| Posting timestamp       | When it was recorded in the ledger                      |
| Value date              | Date used for applicable interest or value calculations |
| Settlement date         | When settlement occurred                                |
| Accounting date         | Period to which the entry belongs                       |
| Ingestion timestamp     | When the warehouse received it                          |

These dates are not interchangeable.

A card transaction initiated on December 31 may settle on January 2. Its accounting treatment depends on the transaction state and applicable accounting policy.

### 7.5 Handle backdated transactions

Suppose the original daily balances are:

| Date   | Original balance |
| ------ | ---------------- |
| Dec 10 | ₹10,000          |
| Dec 11 | ₹12,000          |
| Dec 12 | ₹15,000          |
| Dec 13 | ₹16,000          |

On December 13, an additional debit of ₹2,000 arrives with an effective date of December 11.

Assuming the correction policy permits restating those historical balances:

[data-warehouse-diagram:dw-bank-restatement]

Under the supplied permitted-restatement assumption:

| Date | Original certified balance | Restated balance |
| --- | --- | --- |
| Dec 10 | ₹10,000 | ₹10,000 |
| Dec 11 | ₹12,000 | ₹10,000 |
| Dec 12 | ₹15,000 | ₹13,000 |
| Dec 13 | ₹16,000 | ₹14,000 |

The ₹2,000 effective-date debit reduces each affected closing balance once. Preserve the original publication alongside the corrected version.

The correction affects every subsequent closing balance until its impact is offset.

My implementation would identify the earliest affected date, recompute the affected account's subsequent balances, recalculate dependent reports, run reconciliation and publish a new approved version.

If the accounting period is closed, the finance team's adjustment and restatement policy determines whether the correction is posted into the current period or the prior period is formally reopened.

### 7.6 Version financial snapshots

| business_date | account_id | Balance | Version | Status     |
| ------------- | ---------- | ------- | ------- | ---------- |
| Dec 11        | A101       | ₹12,000 | 1       | SUPERSEDED |
| Dec 11        | A101       | ₹10,000 | 2       | CERTIFIED  |

Version 1 remains available for reproducing the original report.

Version 2 represents the approved corrected balance.

I would also preserve the exact version associated with each historical regulatory submission.

### 7.7 Use lakehouse Time Travel

Apache Iceberg or warehouse-native historical features can provide additional recovery and historical inspection capabilities.

However, storage-level Time Travel is not a complete replacement for business-effective dates, bitemporal modeling or regulatory report versioning.

Snapshots may expire because of storage retention policies. Business history and regulatory evidence need separately governed retention.

## 8. How would you implement auditing and regulatory reporting?

Banking data architecture must be designed for continuous auditability rather than treating audit preparation as a periodic manual activity.

### 8.1 Regulatory framework considerations

The applicable requirements depend on the jurisdiction, legal entity and type of financial institution.

| Framework            | Focus                                                |
| -------------------- | ---------------------------------------------------- |
| BCBS 239             | Risk data aggregation and reporting                  |
| Basel III            | Capital, liquidity and banking risk requirements     |
| IFRS 9               | Financial instruments and expected credit loss       |
| IAS 21               | Foreign currency accounting                          |
| RBI requirements     | Applicable Indian banking supervision and controls   |
| AML/KYC requirements | Financial crime monitoring and customer verification |
| PCI DSS              | Protection of payment card data                      |
| GDPR                 | Applicable personal data protection obligations      |
| SOX                  | Applicable financial reporting internal controls     |

BCBS 239 sets expectations for risk-data governance, aggregation quality and reporting, including accuracy, completeness, timeliness and adaptability. Scope depends on the institution and supervisor. [Basel Committee principles](https://www.bis.org/publ/bcbs239.htm).

For an Indian commercial bank within scope, map the applicable RBI directions to concrete controls. The 2026 commercial-bank framework, updated October 1, 2026, covers audit logging, access management, cryptographic controls and resilience. Confirm applicability and commencement with the institution's compliance owners. [RBI directions](https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=13643&Mode=0).

These frameworks should be translated into specific data controls by compliance and legal specialists. They do not all apply universally.

### 8.2 End-to-end data lineage

Every material financial metric should be traceable from the final report back to its source records.

1. **Regulatory report**

   Total customer deposits: ₹500 crore
2. **Certified financial data mart**

   Deposit balances grouped by legal entity and product
3. **Daily balance fact**

   Individual account closing balances
4. **Account posting fact**

   Underlying debit and credit movements
5. **Immutable ingestion records**

   Source transaction ID, database log position and batch ID
6. **Core banking and general ledger**

   Authoritative operational and accounting records

I would capture lineage at table, column, transformation and batch levels. Material regulatory measures should also have traceable business definitions and aggregation logic.

OpenLineage, Apache Atlas or enterprise data catalogs can support lineage collection.

[data-warehouse-diagram:dw-bank-lineage]

### 8.3 Pipeline audit metadata

Every ingestion or transformation process should record execution metadata.

```sql
CREATE TABLE etl_audit_log (
    run_id                VARCHAR(100),
    pipeline_name         VARCHAR(200),
    source_system         VARCHAR(100),
    target_table          VARCHAR(200),
    business_date         DATE,
    start_time            TIMESTAMP,
    end_time              TIMESTAMP,
    records_read          BIGINT,
    records_inserted      BIGINT,
    records_updated       BIGINT,
    records_rejected      BIGINT,
    source_control_total  DECIMAL(38, 8),
    target_control_total  DECIMAL(38, 8),
    source_checkpoint     VARCHAR(500),
    code_version          VARCHAR(100),
    execution_status      VARCHAR(30),
    error_message         VARCHAR(1000)
);
```

Financial control totals must be currency-specific or expressed in a consistent, explicitly defined currency.

Audit logs should also avoid exposing customer identifiers or sensitive financial records in exception messages.

### 8.4 Regulatory reporting data marts

I would create independently governed marts for different reporting domains.

| Data mart               | Primary purpose                              |
| ----------------------- | -------------------------------------------- |
| `mart_finance`          | Balance sheet, P&L, trial balance            |
| `mart_credit_risk`      | Credit exposure, defaults, impairment        |
| `mart_liquidity`        | Liquidity positions and maturity buckets     |
| `mart_capital_adequacy` | Regulatory capital and risk-weighted assets  |
| `mart_aml`              | Transaction monitoring and financial crime   |
| `mart_regulatory`       | Jurisdiction-specific regulatory submissions |
| `mart_treasury`         | Currency positions and market exposure       |

These marts share conformed dimensions and certified source facts but may have separate access policies, regulatory logic and publication processes.

### 8.5 Version regulatory reporting rules

Regulatory calculations change over time.

I would maintain a rule registry.

```text
regulatory_rule_registry
------------------------
rule_id
jurisdiction
report_code
metric_name
rule_version
calculation_definition
effective_from
effective_to
approval_status
approved_by
```

For example, if an exposure classification rule changes, reports for earlier periods must continue to use the correct historical rule unless a formal restatement requires otherwise.

The same principle applies to chart-of-accounts mappings, product hierarchies and reporting taxonomies.

### 8.6 Regulatory report manifest

Each report execution should generate a manifest containing:

| Field                 | Example                      |
| --------------------- | ---------------------------- |
| Report ID             | CAPITAL_REPORT_202612        |
| Reporting period      | December 2026                |
| Report version        | 2                            |
| Data cutoff           | Approved period-end cutoff   |
| Snapshot version      | 5                            |
| FX rate set           | DEC2026_CLOSING_V1           |
| Mapping version       | GL_MAPPING_V7                |
| Rule version          | CAPITAL_RULE_V3              |
| Code version          | Git commit identifier        |
| Reconciliation status | Passed                       |
| Approval status       | Approved                     |
| Output checksum       | SHA-256 digest               |
| Submission reference  | Regulator acknowledgement ID |

The purpose is to ensure that a report generated years earlier can be reproduced using the same approved inputs and calculation rules.

[data-warehouse-diagram:dw-bank-report]

### 8.7 Maker-checker approval workflow

Sensitive financial reporting activities should use segregation of duties.

1. **Maker — data pipeline or finance analyst**

   Generates the report and validates preliminary results.
2. **Automated control engine**

   Performs completeness, reconciliation and business rule checks.
3. **Checker — independent finance controller**

   Reviews calculations and outstanding discrepancies.
4. **Approver — authorized compliance or finance officer**

   Approves the certified version.
5. **Submission service**

   Submits the report and archives the acknowledgement and evidence.

The person who changes a material calculation rule should not independently approve that same change and submit the resulting regulatory report.

[data-warehouse-diagram:dw-bank-approval]

### 8.8 Regulatory data retention

I would implement a retention policy registry containing data classification, jurisdiction, legal entity, applicable retention period, archival strategy, deletion date and legal hold status.

There should not be a universal assumption that every banking dataset must be retained for seven or ten years.

Retention requirements vary by record type and jurisdiction. Retention rules must also be reconciled with applicable privacy and deletion obligations.

## 9. How would you protect sensitive financial information?

Banking information includes personally identifiable information, payment card data, financial balances, credit history, KYC documents and confidential institutional data.

I would implement defense in depth.

[data-warehouse-diagram:dw-bank-security]

Use private networking and controlled egress; SSO/MFA and least-privilege roles; encryption in transit and at rest; tokenization, masking and row/column policies; access monitoring and anomaly alerts; and recoverable protected evidence.

### 9.1 Data classification

| Classification    | Examples                                                |
| ----------------- | ------------------------------------------------------- |
| Public            | Published annual reports                                |
| Internal          | Operational performance metrics                         |
| Confidential      | Transaction history, balances                           |
| Restricted        | Government IDs, KYC documents, full account identifiers |
| Highly restricted | Cryptographic keys, authentication secrets              |

PCI DSS generally prohibits post-authorization storage of sensitive authentication data such as card verification codes, full track data and PIN/PIN blocks, even when encrypted. Any issuer-specific exception needs a separately established legitimate scope; this analytics design excludes those fields. [PCI SSC storage guidance](https://www.pcisecuritystandards.org/faqs/1533/).

For an analytical warehouse, I would prevent such data from entering the ingestion pipeline.

### 9.2 Encryption at rest and in transit

For an AWS implementation, I would use:

| Component    | Protection                            |
| ------------ | ------------------------------------- |
| S3 data lake | SSE-KMS with appropriate key policies |
| Redshift     | Encryption with AWS KMS               |
| Kafka/MSK    | Encryption at rest and TLS in transit |
| Applications | TLS-protected connections             |
| Backups      | Encrypted backup storage              |
| Credentials  | AWS Secrets Manager or equivalent     |

Encryption keys should be separated by environment and, where required, data classification, legal entity or region.

Encryption alone does not prevent an authorized user from accessing sensitive information. It must be combined with access controls and monitoring.

### 9.3 Tokenization

Instead of exposing actual customer account numbers, the warehouse can use tokens.

| Data element          | Original example      | Analytical representation |
| --------------------- | --------------------- | ------------------------- |
| Account number        | 123456789012          | ACCT_TKN_8X92K            |
| Customer identifier   | C100001               | CUST_TKN_291XY            |
| Card number           | Sensitive PAN         | CARD_TKN_72AB             |
| Government identifier | Restricted identifier | ID_TKN_82X91              |

These are illustrative values.

Tokenization allows different datasets to be joined without exposing original identifiers.

The token vault should reside in a separately secured environment, with strictly controlled detokenization permissions.

For deterministic pseudonymization, a keyed HMAC may be appropriate in certain use cases. Simply hashing predictable identifiers with an unkeyed hash provides weaker protection against enumeration.

### 9.4 Dynamic data masking

Different users should see different representations of the same information.

| Attribute       | Authorized officer | Analyst                   |
| --------------- | ------------------ | ------------------------- |
| Customer name   | Full name          | Masked or omitted         |
| Account number  | Full identifier    | XXXX9012                  |
| Phone number    | Full number        | XXXXXX4321                |
| Account balance | Full amount        | Full amount if authorized |
| Government ID   | Restricted access  | Hidden                    |

Warehouse-native masking policies are preferable to requiring every application developer to manually mask sensitive fields.

### 9.5 Role-based access control

| Role               | Permitted access                                |
| ------------------ | ----------------------------------------------- |
| Finance analyst    | Certified financial marts                       |
| Risk analyst       | Approved exposure and risk datasets             |
| Marketing analyst  | Tokenized customer segmentation                 |
| Fraud analyst      | Authorized transaction-level information        |
| Branch manager     | Accounts within assigned branch scope           |
| Compliance officer | Authorized compliance datasets                  |
| Auditor            | Read-only audit and financial evidence          |
| Data engineer      | Pipeline operations with controlled data access |

A production data engineer should not automatically receive unrestricted access to all customer information.

### 9.6 Row-level security

A branch manager should normally access only accounts associated with their authorized branches.

A corporate banking analyst may be restricted to corporate customers within assigned legal entities.

I would maintain entitlement information in a governed table.

```text
security_user_entitlement
-------------------------
principal_id
legal_entity_id
branch_id
product_scope
access_purpose
valid_from
valid_to
```

The following illustrates a security-filtered view pattern:

```sql
CREATE VIEW vw_authorized_accounts AS
SELECT a.*
FROM curated_account_view a

WHERE EXISTS (
    SELECT 1
    FROM security_user_entitlement e

    WHERE e.principal_id = CURRENT_USER
      AND e.legal_entity_id = a.legal_entity_id
      AND e.branch_id = a.branch_id
      AND e.product_scope = a.product_scope
      AND e.access_purpose = 'BRANCH_ANALYTICS'
      AND CURRENT_TIMESTAMP >= e.valid_from
      AND (CURRENT_TIMESTAMP < e.valid_to OR e.valid_to IS NULL)
);
```

The revised view also checks an exact product_scope and the approved BRANCH_ANALYTICS purpose, rather than ignoring the product/purpose fields in the entitlement model. The trusted application must select the authorized purpose; a user-supplied label alone is not authorization. NULL valid_to is open-ended. Adapt CURRENT_USER/view-owner versus invoker semantics to the actual engine and test with real principals. Prefer native row-level security, deny access to unrestricted base tables, and add explicit column selection/masking rather than relying on SELECT a.* for production.

Access controls must also cover exports, BI extracts and downstream data sharing.

[data-warehouse-diagram:dw-bank-access]

### 9.7 Column-level security

Certain fields should only be available to explicitly authorized roles.

Examples include tax identifiers, full account numbers, detailed KYC information, customer addresses and credit bureau attributes.

A marketing user may need customer segmentation and age bands but should not need full identity documents or complete transaction histories.

### 9.8 Network isolation

I would avoid publicly accessible warehouse endpoints and use private networking, endpoint policies, restrictive security groups, controlled outbound traffic and approved identity providers.

### 9.9 Prevent unauthorized data exfiltration

Controls should include monitoring unusually large query exports, restricting external storage destinations, auditing warehouse unload operations, using data loss prevention systems and controlling cross-account sharing.

For example, if a user who normally reads 1,000 customer records suddenly exports 10 million records, the system should generate an alert and invoke the organization's response policy.

### 9.10 Secure development and testing environments

Production customer data should not be casually copied into development environments.

I would use synthetic data, irreversibly anonymized datasets where suitable, masked test datasets and separate encryption keys.

Development, staging and production should have independent identities, network boundaries and access policies.

## 10. How would you implement reliable data ingestion?

Financial accuracy depends heavily on reliable ingestion.

### 10.1 Batch versus CDC ingestion

| Source                    | Preferred ingestion approach         |
| ------------------------- | ------------------------------------ |
| Core banking transactions | CDC or reliable transactional outbox |
| Customer master           | CDC                                  |
| Account master            | CDC                                  |
| Card authorization events | Streaming                            |
| General ledger            | CDC and certified batch controls     |
| Daily balance extracts    | End-of-day batch                     |
| Exchange rates            | Streaming or scheduled API ingestion |
| External settlement files | Batch file ingestion                 |
| Regulatory reference data | Controlled batch                     |

I would use a hybrid architecture rather than forcing every banking dataset into streaming.

[data-warehouse-diagram:dw-bank-ingest]

### 10.2 CDC event structure

A standardized CDC envelope might contain:

```json
{
  "source_system": "CORE_BANKING",
  "source_table": "account_posting",
  "operation": "INSERT",
  "posting_id": "P10001",
  "account_id": "A1001",
  "transaction_id": "T9001",
  "signed_amount": "5000.00",
  "currency": "INR",
  "source_commit_position": "983456781",
  "source_transaction_id": "DBTX10081",
  "business_date": "2026-12-13",
  "event_timestamp": "2026-12-13T09:00:00Z"
}
```

The source commit position and transaction identifier help preserve ordering and transaction boundaries when the connector contract defines their scope. A commit position alone may cover several rows; include a stable event identity or transaction row ordinal and source generation when needed. Never order numeric positions lexicographically as strings or compare unrelated source partitions as one global sequence.

### 10.3 Achieve exactly-once financial outcomes

End-to-end exactly-once processing cannot be assumed simply because Kafka or Spark supports certain exactly-once mechanisms.

The sink must also support idempotent outcomes.

I would implement:

- Stable source event and posting identifiers.
- Durable streaming checkpoints.
- Source sequence validation.
- Transactional or atomic sink commits.
- Idempotent `MERGE` operations.
- Duplicate detection and quarantine.
- Batch-level control totals.
- Atomic publication of certified datasets.

For example:

```sql
MERGE INTO fact_account_posting AS target

USING staging_account_posting AS source

ON target.source_system = source.source_system
AND target.posting_id = source.posting_id

WHEN NOT MATCHED THEN
INSERT (
    source_system,
    posting_id,
    account_id,
    transaction_id,
    signed_amount,
    business_date,
    legal_entity_sk,
    currency_code,
    posting_status
)
VALUES (
    source.source_system,
    source.posting_id,
    source.account_id,
    source.transaction_id,
    source.signed_amount,
    source.business_date,
    source.legal_entity_sk,
    source.currency_code,
    source.posting_status
);
```

This is generic MERGE syntax for an insert-only immutable-posting contract, not a complete Redshift deployment script. Redshift documents an unaliased target and an optional source alias; adapt the SQL to the selected engine. [Redshift MERGE syntax](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html). The revised insert preserves legal entity, currency and posting status as well as amount/date. The canonical staging adapter maps the CDC envelope currency into currency_code and supplies validated entity/status fields; the illustrative envelope must be extended when those cannot be resolved from trusted source metadata.

Before executing, validate non-null complete keys, collapse identical replay events, reject same-key payload conflicts both within staging and against the destination, and ensure one row per accepted key. Scope source_system to the source instance or extend the key. Serialize/fence competing writers or use an enforced uniqueness/transaction protocol; MERGE alone is not universal concurrency protection. Changes to already booked amounts use linked approved reversals/adjustments, rather than being dropped as harmless retries. Source progress and publication must be coordinated with durable sink outcomes.

If an existing posting ID arrives with a different amount, I would quarantine it as a data integrity exception rather than silently ignoring or overwriting it.

[data-warehouse-diagram:dw-bank-replay]

### 10.4 Handle transaction reversals

Suppose a customer is incorrectly debited ₹5,000.

| Posting    | Transaction          | Movement |
| ---------- | -------------------- | -------- |
| P101       | Original transaction | −₹5,000  |
| P102       | Reversal transaction | +₹5,000  |
| Net impact |                      | ₹0       |

The original posting should generally remain in the financial history along with its linked reversal.

For booked financial movements, controlled reversing or adjusting entries are preferable to silently deleting the original transaction.

[data-warehouse-diagram:dw-bank-reversal]

## 11. How would you support financial and risk analytics?

The warehouse should provide standardized, centrally governed metrics.

### 11.1 Core banking metrics

| Metric                     | Calculation                                                     |
| -------------------------- | --------------------------------------------------------------- |
| Total deposits             | Eligible certified deposit closing balances                     |
| Outstanding loan principal | Remaining principal across eligible loans                       |
| Average daily balance      | Sum of daily balances divided by applicable days                |
| Net interest income        | Interest income minus interest expense                          |
| Transaction fee income     | Recognized fee revenue                                          |
| CASA ratio                 | Current and savings deposits divided by eligible total deposits |
| Gross NPA ratio            | Gross non-performing advances divided by gross advances         |
| Currency exposure          | Net qualifying currency-denominated positions                   |

Precise metric definitions must be approved by finance and risk teams.

For example, transaction amounts should not be interpreted as bank revenue.

A ₹1 lakh transfer may generate no revenue or only a small transaction fee.

### 11.2 Calculate average daily balance

```sql
SELECT
    legal_entity_sk,
    account_id,
    currency_code,
    AVG(closing_balance) AS average_daily_balance

FROM vw_certified_daily_balance

WHERE business_date >= DATE '2026-12-01'
  AND business_date <  DATE '2027-01-01'
  AND balance_basis = 'BOOKED'

GROUP BY
    legal_entity_sk,
    account_id,
    currency_code;
```

This calculation groups by legal entity, enterprise account and currency. It assumes exactly one approved BOOKED snapshot for every eligible day and no missing/null balances, using the relevant business definition of the averaging period. Validate the expected calendar first: AVG ignores NULL values and cannot detect missing days on its own.

Products may differ in how opening dates, closed accounts and non-business days are handled.

### 11.3 Calculate net interest income

Suppose the bank generates the following monthly amounts.

[data-warehouse-diagram:dw-bank-metrics]

Illustrative monthly **interest income ₹120 crore − interest expense ₹75 crore = net interest income ₹45 crore**. Define the reporting currency, period and approved accounting classification before aggregation.

The certified financial mart should calculate this metric from approved income and expense accounting classifications rather than raw customer payment amounts.

## 12. How would you optimize performance and scalability?

A banking warehouse may contain hundreds of billions of transaction records and balance snapshots.

### 12.1 Physical data organization

| Table                | Suggested organization                               |
| -------------------- | ---------------------------------------------------- |
| Transaction fact     | Business date, account or transaction access pattern |
| Account posting fact | Business date and account identifier                 |
| Daily balance fact   | Snapshot date and account identifier                 |
| GL fact              | Accounting date and ledger/account access pattern    |
| FX rate fact         | Rate date and currency pair                          |
| Audit fact           | Execution date and pipeline                          |

For Redshift, I would evaluate sort keys, distribution styles and automatic table optimization.

For Iceberg, I would use date-based partition transforms, suitable bucket transforms where beneficial, file compaction and snapshot maintenance.

### 12.2 Build aggregate tables

Instead of scanning billions of account records whenever an executive opens a dashboard, I would maintain aggregate marts.

```text
agg_daily_deposits_by_branch
agg_daily_transactions_by_channel
agg_monthly_revenue_by_product
agg_daily_credit_exposure
agg_currency_exposure_by_entity
agg_daily_gl_trial_balance
```

For example:

| Date   | Branch    | Total deposits | Account count |
| ------ | --------- | -------------- | ------------- |
| Dec 13 | Mumbai    | ₹500 crore     | 100,000       |
| Dec 13 | Delhi     | ₹400 crore     | 80,000        |
| Dec 13 | Bengaluru | ₹350 crore     | 70,000        |

These aggregate tables should also be versioned or rebuilt when certified source data changes.

### 12.3 Separate hot, warm and cold data

[data-warehouse-diagram:dw-bank-tiers]

Chosen lifecycle: hot data in the native warehouse for the latest ninety days; warm history in columnar lakehouse/selected warehouse tables from approximately three months to two years; older history in governed archival storage. Define exact nonoverlapping cutoffs, required retrieval latency and legal holds.

These durations are illustrative rather than mandated retention periods.

Any archival strategy must satisfy the required retrieval SLA and preserve the ability to reconstruct historical reports.

### 12.4 Workload isolation

| Workload                         | Priority                            |
| -------------------------------- | ----------------------------------- |
| Fraud and operational monitoring | High, low latency                   |
| Financial end-of-day close       | High                                |
| Regulatory reporting             | High during reporting windows       |
| Executive dashboards             | Predictable interactive performance |
| Historical backfills             | Controlled background capacity      |
| Data science                     | Separate analytical resources       |

A data scientist running a multi-year transaction analysis should not block end-of-day financial reconciliation.

## 13. How would you implement disaster recovery and data residency?

### 13.1 Disaster recovery

Critical datasets should have documented recovery requirements.

| Component          | Recovery strategy                             |
| ------------------ | --------------------------------------------- |
| CDC                | Durable source positions and replay           |
| Kafka              | Replication and approved regional DR          |
| Raw data lake      | Versioning and protected replication          |
| Warehouse          | Snapshots and recoverable replicas            |
| Metadata catalog   | Backup and restoration procedures             |
| Encryption keys    | Recoverable keys under controlled access      |
| Regulatory reports | Immutable or tamper-evident approved copies   |
| Airflow            | Version-controlled DAGs and metadata recovery |

An important requirement is consistency across related datasets.

Restoring the transaction table from one recovery point and the GL table from another can introduce financial discrepancies.

I would therefore maintain consistent recovery manifests containing source checkpoints, table snapshot identifiers, reference data versions and the most recent certified business date.

[data-warehouse-diagram:dw-bank-recovery]

### 13.2 Data residency

For multinational banks, I would consider regional data platforms.

[data-warehouse-diagram:dw-bank-residency]

Restricted personal and transaction-level data remains within approved processing boundaries, while authorized aggregates can be transferred for global consolidation where permitted.

Data residency controls must also cover backups, logs, temporary files, disaster recovery environments, support access and encryption keys.

## 14. How would you monitor the banking data warehouse?

Infrastructure monitoring alone is insufficient. I would implement both technical observability and financial observability.

### 14.1 Technical monitoring

| Metric               | Example alert condition                |
| -------------------- | -------------------------------------- |
| CDC lag              | Exceeds agreed freshness SLA           |
| Kafka consumer lag   | Continuously increasing                |
| Failed ETL jobs      | Any critical pipeline failure          |
| Missing source files | Expected extract not received          |
| Warehouse queue time | Exceeds reporting SLA                  |
| Schema changes       | Incompatible source schema             |
| Storage utilization  | Approaches operational threshold       |
| Data freshness       | Latest partition or checkpoint overdue |

### 14.2 Financial monitoring

### Financial control dashboard

[data-warehouse-diagram:dw-bank-monitoring]

Illustrative EOD controls: **ten million source transactions**, **ten million warehouse transactions**, **99.998% matched**, **two hundred unmatched**, **₹25,000 GL difference**, and **zero missing FX rates**. Certification is blocked pending investigation. The unmatched count is consistent with the percentage only if both use the same ten-million-record matching population; equal source/target counts alone do not prove identical records.

Even with a 99.998% reconciliation match rate, I would not automatically certify financial reports.

The monetary impact and nature of unmatched records matter more than the percentage alone.

### 14.3 Critical financial data quality checks

| Validation                                     | Expected result                       |
| ---------------------------------------------- | ------------------------------------- |
| Duplicate posting IDs                          | Zero                                  |
| Missing mandatory account identifiers          | Zero                                  |
| Unbalanced complete journals                   | Zero                                  |
| Missing required FX rates                      | Zero                                  |
| Overlapping SCD validity intervals             | Zero                                  |
| Unexplained opening/closing balance difference | Zero                                  |
| Invalid currency codes                         | Zero                                  |
| Unapproved regulatory report versions          | Not published                         |
| Unauthorized restricted fields                 | Zero                                  |
| Source reconciliation difference               | Zero or explicitly approved exception |

## 15. End-to-end implementation example

Consider a customer transferring ₹10,000 to another customer within the same bank.

### Step 1: Receive the transaction

```text
Transaction ID: T5001
From account: A101
To account: A102
Amount: 10,000 INR
Type: INTERNAL_TRANSFER
```

### Step 2: Capture source changes

Debezium or AWS DMS captures committed database changes and delivers them to Kafka or another durable ingestion service.

### Step 3: Persist raw records

The original transaction and account posting records are stored in the restricted raw lake with source sequence numbers, timestamps and ingestion metadata.

### Step 4: Standardize and validate

Spark or Flink validates account identifiers, transaction status, currency, duplicate events, amounts and source ordering.

### Step 5: Populate transaction and posting facts

| Fact                          | Rows                        |
| ----------------------------- | --------------------------- |
| Business transaction          | 1                           |
| Account postings              | 2                           |
| Illustrative GL journal lines | 2                           |
| Lifecycle events              | Depends on actual lifecycle |

### Step 6: Update account balances

[data-warehouse-diagram:dw-bank-transfer]

For the fee-free ₹10,000 internal transfer, the supplied combined balance remains **₹70,000 before and after**; the net change is **zero**. Individual account movements are opposite. Their starting account balances were not supplied and are not invented here.

### Step 7: Reconcile GL entries

| GL account                   | Debit   | Credit  |
| ---------------------------- | ------- | ------- |
| Customer A deposit liability | ₹10,000 | ₹0      |
| Customer B deposit liability | ₹0      | ₹10,000 |

The GL journal is balanced.

The total customer deposit liability remains unchanged, assuming there are no fees or other related entries.

### Step 8: Certify the daily snapshot

At end of day, the warehouse compares calculated balances with core banking balances and GL control totals.

After all mandatory controls pass, the snapshot is certified.

### Step 9: Publish analytics

The transaction becomes available for approved reporting use cases such as transaction volumes, customer activity, cash flow analysis and applicable AML monitoring.

The original source records, transformation lineage and reconciliation evidence remain available for audit.

## 16. Important design trade-offs

| Design decision              | Advantage                                 | Trade-off                                 |
| ---------------------------- | ----------------------------------------- | ----------------------------------------- |
| Star schema                  | Simple and fast BI queries                | Historical integration can become complex |
| Data Vault                   | Traceable source history                  | Higher modeling and query complexity      |
| Daily balance snapshots      | Fast historical balance queries           | Large storage requirements                |
| Calculate balances on demand | Less snapshot storage                     | Expensive historical computation          |
| Streaming ingestion          | Low latency                               | Greater operational complexity            |
| Certified batch reporting    | Controlled financial accuracy             | Higher reporting latency                  |
| SCD Type 2                   | Historical attribute tracking             | Additional records and temporal joins     |
| Bitemporal modeling          | Reproduces business and knowledge history | More complex processing                   |
| Native warehouse tables      | Strong analytical performance             | Higher storage cost or vendor dependency  |
| Open lakehouse formats       | Flexible, economical historical storage   | Additional maintenance and governance     |
| Tokenization                 | Reduced sensitive data exposure           | Token management complexity               |
| Regional data platforms      | Residency and isolation                   | More complex global consolidation         |

For a large financial institution, I would generally use a hybrid design: an auditable integration layer, dimensional serving models, streaming operational analytics and independently certified financial reporting.

## 17. Production implementation checklist

### Banking warehouse readiness

Twenty-four design checks; completion must be evidenced during implementation.

#### Architecture and modeling

- Define authoritative source systems.
- Define fact table grains.
- Implement customer master identity resolution.
- Model account ownership relationships.
- Separate transaction and accounting postings.

#### Financial processing

- Implement fixed-point financial arithmetic.
- Version exchange rates and accounting mappings.
- Build daily balance snapshots.
- Implement idempotent posting ingestion.
- Implement reversal and adjustment processing.

#### Financial controls

- Implement source-to-target reconciliation.
- Validate complete double-entry journals.
- Reconcile subledgers against GL control accounts.
- Implement exception management and certification gates.

#### History and regulatory reporting

- Implement SCD Type 2 and required bitemporal models.
- Version historical snapshots.
- Capture end-to-end data lineage.
- Version regulatory rules and report manifests.
- Implement maker-checker approval.

#### Security and operations

- Implement encryption and tokenization.
- Implement row and column access controls.
- Protect audit logs and archived reports.
- Test disaster recovery and consistent restoration.
- Implement financial and technical monitoring.

## 18. Final interview-ready answer

If I were designing a data warehouse for a banking organization, I would implement a hybrid architecture consisting of CDC and batch ingestion, an immutable and governed raw data lake, an integrated historical data layer, and a certified dimensional enterprise data warehouse.

I would model customers and accounts using historically versioned dimensions, with bridge tables for joint ownership. I would maintain separate fact tables for business transactions, account postings, general ledger entries and daily account balance snapshots to preserve the correct grain and prevent double-counting.

For multicurrency transactions, I would preserve original, account, functional and reporting currency amounts, use fixed-point decimal arithmetic, maintain versioned exchange rates and reconcile foreign currency revaluation entries.

I would calculate daily opening and closing balances using booked financial postings and independently reconcile them against authoritative core banking balances. These snapshots would be treated as semi-additive facts.

For financial integrity, I would implement source-to-target reconciliation, double-entry accounting validation, transaction-to-posting reconciliation and subledger-to-GL reconciliation. Any unresolved material discrepancy would prevent financial certification.

For historical accuracy, I would use SCD Type 2, bitemporal modeling, append-only financial events and versioned snapshots. These mechanisms would allow the bank to reproduce both originally reported results and subsequently corrected financial results.

For regulatory reporting, I would maintain complete data lineage, versioned calculation rules, report manifests, immutable or tamper-evident audit evidence, maker-checker workflows and certified publication processes.

Finally, I would protect sensitive information through encryption, tokenization, dynamic masking, row-level and column-level security, private networking, least-privilege access and comprehensive security auditing.

The proposed architecture assumes a large commercial banking organization and uses AWS as an illustrative implementation platform. Actual accounting policies, retention requirements, reconciliation tolerances, regulatory obligations and recovery targets must be established for the specific institution.

**The ultimate objective is to build a financial data platform that is not merely scalable and fast, but financially correct, secure, auditable, reconciled and historically reproducible.**
