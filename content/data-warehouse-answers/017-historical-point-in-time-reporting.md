# How would you design a warehouse that supports historical and point-in-time reporting?

A data warehouse that supports historical and point-in-time reporting must preserve not only **how business data changes over time, but also when those changes become known to the organization.**

A traditional data warehouse may answer:

- What is the customer's current address?
- What was the customer's address when an order was placed?
- What was the outstanding loan balance at the end of March?

However, an advanced historical warehouse must also answer:

- What did we believe the outstanding loan balance was when we published the March financial report?
- What is the corrected March loan balance based on information available today?
- Why are these two reports different?
- Can we reproduce the original report for an external auditor?

These requirements are particularly important in banking, insurance, accounting, financial services, healthcare, regulatory compliance, and risk management.

The fundamental design principle is to preserve both **business history and knowledge history**.

## 1. What is temporal data modeling?

Temporal data modeling is a data modeling technique in which the validity of a record is represented over time rather than storing only its latest state.

A conventional database answers what is true now. A temporal database can also answer what was true at a particular point in time.

### 1.1 Traditional non-temporal modeling

Consider a customer dimension.

| customer_id | customer_name | city  |
| ----------- | ------------- | ----- |
| C101        | Rahul         | Delhi |

Suppose Rahul moves to Mumbai on April 1.

The record is updated:

| customer_id | customer_name | city   |
| ----------- | ------------- | ------ |
| C101        | Rahul         | Mumbai |

The historical information that Rahul previously lived in Delhi is lost.

If we generate a report for February, historical transactions could incorrectly be associated with Mumbai.

This is essentially the limitation of SCD Type 1 when used for historical reporting.

### 1.2 Temporal modeling using effective dates

Instead of overwriting the original record, we maintain multiple versions.

**dim_customer**

| customer_sk | customer_id | city   | valid_from | valid_to |
| ----------- | ----------- | ------ | ---------- | -------- |
| 101         | C101        | Delhi  | Jan 1      | Apr 1    |
| 102         | C101        | Mumbai | Apr 1      | ∞        |

#### Customer location history

Delhi remains valid until April 1, when Mumbai becomes the effective location.

[data-warehouse-diagram:temporal-validity]

Now we can determine where Rahul lived on any historical date.

```sql
SELECT customer_id, city
FROM dim_customer
WHERE customer_id = 'C101'
  AND valid_from <= DATE '2026-02-15'
  AND DATE '2026-02-15' < valid_to;
```

Result:

| customer_id | city  |
| ----------- | ----- |
| C101        | Delhi |

This is an example of **valid-time temporal modeling**, commonly implemented using SCD Type 2.

### 1.3 Different types of temporal modeling

| Modeling technique   | Time maintained         | Question answered                                                                                  |
| -------------------- | ----------------------- | -------------------------------------------------------------------------------------------------- |
| Non-temporal         | None                    | What is true now?                                                                                  |
| Valid-time temporal  | Business-effective time | What was true on a historical date?                                                                |
| System-time temporal | System-recorded time    | What information did the system contain at that time?                                              |
| Bitemporal           | Both timelines          | What did we believe was true on a historical date, based on information available at another date? |

### 1.4 Temporal interval design

In production, I prefer half-open time intervals:

**Business interval: `[valid_from, valid_to)` — start inclusive, end exclusive.**

This means:

- Start timestamp is inclusive.
- End timestamp is exclusive.
- The previous version's end timestamp equals the next version's start timestamp.
- Open-ended records use an infinity value or a supported high-date sentinel, such as `9999-12-31`.

This avoids ambiguity at version boundaries and supports multiple changes within the same day.

## 2. What is bitemporal data modeling?

Bitemporal data modeling extends temporal modeling by maintaining two independent timelines:

1. **Business-effective time (Valid Time):** When something was effective in the business.
2. **System-recorded time (Transaction Time):** When a particular version of that information was recorded by the system.

This allows us to reconstruct both the historical business state and the historical state of our knowledge about the business. See the distinction between actual and record history in [Bitemporal History](https://martinfowler.com/articles/bitemporal-history.html).

### 2.1 Why is SCD Type 2 alone insufficient?

Consider a loan management system.

A customer has an outstanding loan principal of ₹10,00,000, with an annual interest rate of 10%.

The bank approves a revised interest rate of 8%, effective from May 15. However, because of an operational delay, the warehouse receives this information on June 20.

| Event                            | Date    |
| -------------------------------- | ------- |
| Original interest rate           | 10%     |
| Revised interest rate            | 8%      |
| Effective date of revised rate   | May 15  |
| Original May report generated    | June 8  |
| Correction recorded in warehouse | June 20 |

When the May report was generated on June 8, the warehouse still believed that the interest rate was 10%.

After June 20, the warehouse knows that the interest rate should have been 8% starting May 15.

A conventional SCD Type 2 dimension updated with the corrected effective dates can answer what the interest rate should have been in May, but it cannot necessarily reconstruct what the warehouse believed on June 8.

Bitemporal modeling solves this problem.

### 2.2 Bitemporal table structure

**dim_loan_interest_rate**

| Version ID | Loan ID | Rate | Valid from | Valid to | System from | System to |
| ---------- | ------- | ---- | ---------- | -------- | ----------- | --------- |
| 101        | L001    | 10%  | May 1      | ∞        | May 1       | Jun 20    |
| 102        | L001    | 10%  | May 1      | May 15   | Jun 20      | ∞         |
| 103        | L001    | 8%   | May 15     | ∞        | Jun 20      | ∞         |

All dates in this example refer to 2026.

Notice that record 101 is not deleted when the correction arrives. Instead, its system validity is closed, and a corrected business timeline is inserted.

#### Bitemporal history of loan interest rates

The same business date can have different answers depending on when the warehouse is queried historically.

[data-warehouse-diagram:dual-time-history]

Now the warehouse can answer multiple questions.

| Business date | Knowledge as of | Interest rate |
| ------------- | --------------- | ------------- |
| May 10        | June 8          | 10%           |
| May 20        | June 8          | 10%           |
| May 10        | July 1          | 10%           |
| May 20        | July 1          | 8%            |

Both answers for May 20 are correct within their respective knowledge timelines.

### 2.3 Worked bitemporal example

For the same business-effective date, May 20, 2026, the knowledge cutoff changes the result:

| Information known as of | Applicable annual rate | Annualized simple interest on ₹10 lakh |
| --- | --- | --- |
| June 8, 2026 | 10% | ₹1,00,000 |
| July 1, 2026 | 8% | ₹80,000 |

On June 8, the warehouse had not received the correction. These annualized amounts illustrate the rate difference, not actual accrued interest for May.

### 2.4 Bitemporal SQL implementation

A generic warehouse table could be defined as follows:

```sql
CREATE TABLE dim_loan_interest_rate (
    version_sk       BIGINT NOT NULL,
    loan_id          VARCHAR(50) NOT NULL,
    interest_rate    DECIMAL(7,4) NOT NULL,

    valid_from       TIMESTAMP NOT NULL,
    valid_to         TIMESTAMP NOT NULL,

    system_from      TIMESTAMP NOT NULL,
    system_to        TIMESTAMP NOT NULL,

    source_event_id  VARCHAR(100),
    correction_reason VARCHAR(500),
    batch_id         VARCHAR(100),

    PRIMARY KEY (version_sk)
);
```

The SQL examples use generic relational syntax. Constraint enforcement, timestamp types and transaction support must be adapted to the target warehouse.

To retrieve the interest rate that was effective on May 20, according to the information available on June 8:

```sql
SELECT loan_id, interest_rate
FROM dim_loan_interest_rate
WHERE loan_id = 'L001'

  -- Business timeline
  AND valid_from <= TIMESTAMP '2026-05-20 00:00:00'
  AND valid_to > TIMESTAMP '2026-05-20 00:00:00'

  -- System knowledge timeline
  AND system_from <= TIMESTAMP '2026-06-08 12:00:00'
  AND system_to > TIMESTAMP '2026-06-08 12:00:00';
```

**Result:** 10%.

Change the system timestamp to July 1 while keeping the business-effective date unchanged.

**Result:** 8%.

That is the essential behavior of a bitemporal query.

## 3. What is the difference between business-effective time and system-recorded time?

### 3.1 Business-effective time

Business-effective time represents when an event, state, or condition is considered applicable in the real-world business domain.

Examples include:

- The effective date of an insurance policy.
- The date on which an employee's promotion becomes effective.
- The effective date of a revised loan interest rate.
- The accounting date of a financial transaction.
- The start date of a customer's subscription.
- The date on which an asset changes ownership.

Business-effective time can be in the past, present or future.

For example, a salary increment might be approved today but become effective next month. Alternatively, it might be approved today and backdated to the beginning of the year.

### 3.2 System-recorded time

System-recorded time identifies when a version of a business assertion became part of the modeled system's recorded state.

It should generally be assigned by the warehouse's controlled versioning or publication process, rather than copied from an arbitrary source timestamp.

An important distinction is that source-event time, ingestion time and warehouse-recorded time may all be different.

#### Lifecycle of a retroactive correction

1. **May 15 — Business-effective date**

   The revised loan rate becomes effective.
2. **June 18 — Source transaction date**

   The correction is entered into the loan management system.
3. **June 19 — Ingestion date**

   The CDC event reaches the raw data layer.
4. **June 20 — Warehouse-recorded date**

   The validated correction becomes part of the published warehouse state.

[data-warehouse-diagram:correction-clock]

In distributed architectures, I would preserve all four timestamps where relevant.

| Attribute               | Purpose                                                 |
| ----------------------- | ------------------------------------------------------- |
| `business_effective_at` | Business validity                                       |
| `source_transaction_at` | When the source recorded the event                      |
| `ingested_at`           | When the data platform received it                      |
| `system_from`           | When the warehouse version became recorded or published |
| `system_to`             | When that version was superseded                        |
| `source_sequence`       | Deterministic source ordering                           |
| `published_batch_id`    | Consistent reporting version                            |

The meaning of system time must be explicitly documented. For instance, [SQL Server system-versioned temporal tables](https://learn.microsoft.com/en-us/sql/relational-databases/tables/temporal/overview?view=sql-server-ver17) use the transaction begin timestamp in UTC, whereas a custom warehouse may define its reporting knowledge boundary using a successful publication batch. A timestamp chosen before work commits is not by itself proof that the data was visible then. Retain a committed publication identity or manifest and make reports resolve only the successfully published input state.

### 3.3 Comparison

| Characteristic                   | Business-effective time        | System-recorded time                             |
| -------------------------------- | ------------------------------ | ------------------------------------------------ |
| Also known as                    | Valid time                     | Transaction or record time                       |
| Represents                       | Business applicability         | Recorded knowledge                               |
| Controlled by                    | Business rules and source data | System versioning process                        |
| Can represent past dates         | Yes                            | Yes, as preserved history                        |
| Can be backdated by a correction | Yes                            | Should not be artificially backdated             |
| Can represent future validity    | Yes                            | Not for a version that has not yet been recorded |
| Primary use                      | Historical business analysis   | Audit and report reconstruction                  |
| Example                          | May 15                         | June 20                                          |

The key principle is:

**A correction may change our understanding of past business events, but it must not change the historical record of when we learned about those events.**

## 4. How would you design the end-to-end warehouse architecture?

For an enterprise financial data warehouse, I would design the architecture around immutable ingestion, historical modeling, controlled publication and versioned reporting.

[data-warehouse-diagram:temporal-warehouse-architecture]

### 4.1 Raw layer: immutable source history

The raw layer should retain the original source events, including inserts, updates, deletes and corrections.

A typical CDC event might contain:

```json
{
  "event_id": "EVT-1001",
  "loan_id": "L001",
  "operation": "UPDATE",
  "before": {
    "interest_rate": 10
  },
  "after": {
    "interest_rate": 8
  },
  "business_effective_date": "2026-05-15",
  "source_transaction_at": "2026-06-18T10:00:00Z",
  "ingested_at": "2026-06-19T02:00:00Z",
  "source_sequence": 10572
}
```

The raw event should not be overwritten when a subsequent correction arrives.

This enables replay, source reconciliation, debugging, disaster recovery, historical reconstruction and data lineage.

### 4.2 Historical integration layer

This layer is responsible for transforming source events into reliable historical records.

Its responsibilities include deduplication, schema evolution, deterministic event ordering, late-arriving record processing, temporal interval construction, source reconciliation and maintenance of deletion history.

A Data Vault architecture can also be used here, with historized satellites and explicit effective-time attributes, before exposing dimensional reporting models.

### 4.3 Warehouse modeling layer

I would maintain different historical strategies for different business entities.

| Warehouse table           | Recommended modeling strategy                                  |
| ------------------------- | -------------------------------------------------------------- |
| `dim_customer`            | SCD Type 2 or bitemporal                                       |
| `dim_loan`                | Bitemporal for contractual attributes                          |
| `dim_interest_rate`       | Bitemporal                                                     |
| `dim_exchange_rate`       | Versioned effective-dated records                              |
| `dim_accounting_policy`   | Versioned                                                      |
| `fact_payment`            | Immutable transactions with reversals or versioned corrections |
| `fact_loan_balance_daily` | Versioned periodic snapshot                                    |
| `fact_general_ledger`     | Append-only accounting entries                                 |
| `fact_financial_report`   | Immutable published report snapshots                           |
| `report_manifest`         | Publication and reproducibility metadata                       |

Not every table needs bitemporal modeling.

For example, a genuinely immutable payment event may only require its business date and recorded timestamp. A loan contract with frequent retroactive modifications benefits significantly from full bitemporal modeling.

### 4.4 Reporting layer

The reporting layer should explicitly expose different historical perspectives.

| Reporting mode      | Meaning                                                      |
| ------------------- | ------------------------------------------------------------ |
| Current state       | Latest known business state effective today                  |
| Historical restated | Historical business state using today's knowledge            |
| As-known-at         | Business state using a specified historical knowledge cutoff |
| As-published        | Exact results from a particular published report             |

A user should never have to guess which reporting mode a dashboard is using.

## 5. How would you associate historical facts with the correct dimension versions?

Historical facts must be joined using the relevant business-effective date and, for bitemporal reporting, the selected system knowledge timestamp.

Suppose we have the following payment fact.

**fact_payment**

| payment_id | loan_id | payment_date | amount  |
| ---------- | ------- | ------------ | ------- |
| P001       | L001    | May 10       | ₹20,000 |
| P002       | L001    | May 20       | ₹30,000 |
| P003       | L001    | June 5       | ₹25,000 |

### 5.1 Incorrect approach: joining the current dimension

```sql
SELECT
    f.payment_id,
    f.amount,
    d.interest_rate
FROM fact_payment f
JOIN dim_loan_interest_rate d
    ON f.loan_id = d.loan_id
WHERE d.system_to = TIMESTAMP '9999-12-31 00:00:00';
```

This query is incorrect because multiple business-effective versions can remain valid in the current system timeline.

It may duplicate facts and produce incorrect financial aggregations.

### 5.2 Correct approach: bitemporal join

```sql
SELECT
    f.payment_id,
    f.payment_date,
    f.amount,
    d.interest_rate
FROM fact_payment f
JOIN dim_loan_interest_rate d
    ON f.loan_id = d.loan_id

    -- Dimension effective at the payment date
    AND f.payment_date >= d.valid_from
    AND f.payment_date < d.valid_to

    -- Dimension known at report generation
    AND d.system_from <= :knowledge_cutoff
    AND d.system_to > :knowledge_cutoff

WHERE f.system_from <= :knowledge_cutoff
  AND f.system_to > :knowledge_cutoff;
```

This assumes the payment fact itself supports system-time versioning; the introductory payment table omits those columns for readability. For immutable facts, a recorded timestamp filter may be sufficient instead. Reject or quarantine unresolved historical dimension references and test for exactly one applicable version; an inner join can otherwise silently discard unmatched facts.

With the knowledge cutoff set to June 8:

| Payment | Payment date | Interest rate |
| ------- | ------------ | ------------- |
| P001    | May 10       | 10%           |
| P002    | May 20       | 10%           |
| P003    | June 5       | 10%           |

With the knowledge cutoff set to July 1:

| Payment | Payment date | Interest rate |
| ------- | ------------ | ------------- |
| P001    | May 10       | 10%           |
| P002    | May 20       | 8%            |
| P003    | June 5       | 8%            |

### 5.3 Should facts store dimension surrogate keys?

There are three possible approaches.

| Approach                                  | Advantage                               | Disadvantage                                         |
| ----------------------------------------- | --------------------------------------- | ---------------------------------------------------- |
| Store dimension version surrogate key     | Fast equality joins                     | Retroactive corrections may require fact restatement |
| Store business key and resolve temporally | Flexible historical reconstruction      | More expensive range joins                           |
| Store both business and surrogate keys    | Supports performance and reconstruction | Additional storage and modeling complexity           |

For a financial warehouse, I would generally use the hybrid approach.

[data-warehouse-diagram:temporal-fact-resolution]

The original surrogate key preserves the dimension association used when the fact was processed. The business key enables the association to be recalculated under a different knowledge cutoff.

For large-scale reporting, I would materialize frequently used point-in-time relationships rather than executing expensive temporal joins for every dashboard request.

## 6. How would you reproduce a financial report exactly as it appeared six months ago?

This is one of the most important requirements of an auditable financial data warehouse.

Simply preserving historical data is not sufficient.

A report depends on more than the underlying records. It also depends on the transformation logic, business definitions, source versions, exchange rates, accounting policies, report parameters and other configuration.

[data-warehouse-diagram:report-reproducibility]

### 6.1 Example scenario

Suppose a company's May financial report was published on June 8, 2026.

Six months later, on December 8, an auditor requests the exact report that was originally published.

Since June 8:

- Late transactions have arrived.
- Customer classifications have changed.
- Loan interest rates have been corrected.
- Exchange rates have been revised.
- Financial calculation logic has changed.
- Certain source records have been reversed.

If we simply rerun the current reporting query for May, the numbers may be different.

#### Original report versus corrected report

Illustrative financial report for May 2026, originally published June 8:

| Metric | Originally published | Restated | Difference |
| --- | --- | --- | --- |
| Revenue | ₹20 Cr | ₹19.2 Cr | −₹0.8 Cr (−4%) |
| Operating expenses | ₹12 Cr | ₹12.2 Cr | +₹0.2 Cr |
| Operating profit | ₹8 Cr | ₹7 Cr | −₹1 Cr |

These are teaching values, not an actual financial statement.

Both reports are meaningful, but they serve different purposes.

The original report shows what was officially reported at the time. The restated report shows the historical financial position based on subsequently corrected information.

### 6.2 Strategy 1: Bitemporal reconstruction

The first approach is to reconstruct the historical dataset using the original reporting knowledge cutoff.

```sql
SELECT
    SUM(revenue_amount) AS total_revenue
FROM fact_revenue
WHERE accounting_date >= DATE '2026-05-01'
  AND accounting_date < DATE '2026-06-01'

  AND system_from <= TIMESTAMP '2026-06-08 12:00:00'
  AND system_to > TIMESTAMP '2026-06-08 12:00:00';
```

This excludes subsequent corrections and late-arriving records that were not known at the original data cutoff.

However, this approach produces the original result only if all relevant data dependencies and calculation rules can also be reconstructed.

### 6.3 Strategy 2: Immutable report snapshots

Whenever an official report is published, store its final output in an immutable, access-controlled reporting table.

**fact_financial_report**

| Report ID   | Period | Version | Metric   | Amount   |
| ----------- | ------ | ------- | -------- | -------- |
| FIN-2026-05 | May    | 1       | Revenue  | ₹20 Cr   |
| FIN-2026-05 | May    | 1       | Expenses | ₹12 Cr   |
| FIN-2026-05 | May    | 1       | Profit   | ₹8 Cr    |
| FIN-2026-05 | May    | 2       | Revenue  | ₹19.2 Cr |
| FIN-2026-05 | May    | 2       | Expenses | ₹12.2 Cr |
| FIN-2026-05 | May    | 2       | Profit   | ₹7 Cr    |

The original published version is never overwritten.

```sql
SELECT metric_name, metric_value
FROM fact_financial_report
WHERE report_id = 'FIN-2026-05'
  AND report_version = 1;
```

For official financial reporting, this is generally the most reliable way to retrieve the exact published numbers.

If the requirement is to reproduce the exact appearance of the report, including formatting, charts, footnotes and rounding, I would also archive the original rendered PDF, Excel file or other report artifact.

### 6.4 Strategy 3: Physical table snapshots and time travel

Modern warehouses and lakehouse platforms can preserve previous table states.

For example, an Iceberg table can be queried using a historical snapshot ID in a supported Spark integration.

```sql
SELECT *
FROM finance.fact_revenue
VERSION AS OF 109234856723;
```

The table snapshot ID can be stored with the report metadata.

However, a snapshot ID is only useful if the underlying historical snapshot and its required data files have been retained.

[Apache Iceberg branches and tags](https://iceberg.apache.org/docs/latest/branching/) provide named snapshot references with their own retention policies.

For an important financial close, a tag can be created using the supported [Iceberg Spark DDL extensions](https://iceberg.apache.org/docs/latest/spark-ddl/#alter-table-create-tag):

```sql
ALTER TABLE finance.fact_revenue
CREATE TAG may_2026_close
AS OF VERSION 109234856723;
```

Equivalent retained references should be established for all required reporting tables. Set and audit retention against the reporting obligation, protect references from unintended replacement or deletion, and verify restoration of their required data files.

### 6.5 Why is data warehouse time travel not sufficient?

A common interview mistake is to answer:

*"I will use Snowflake Time Travel or Iceberg Time Travel to reproduce the report."*

Time travel alone does not guarantee reproducibility.

Consider the following dependencies:

| Component           | Potential change               |
| ------------------- | ------------------------------ |
| Fact tables         | Late-arriving transactions     |
| Dimensions          | Historical corrections         |
| SQL logic           | Updated calculation            |
| UDFs                | Revised implementation         |
| FX rates            | Corrected conversion rates     |
| Semantic layer      | Changed KPI definitions        |
| Business calendar   | Revised fiscal periods         |
| Report filters      | Different organization scope   |
| User permissions    | Changed row-level security     |
| Report presentation | Changed rounding or formatting |

Additionally, table history may expire, and independently versioned tables may not represent a mutually consistent reporting state.

Therefore:

**Time travel preserves table state. Report versioning preserves a reporting decision. Bitemporal modeling preserves business and knowledge history. These are complementary capabilities.**

### 6.6 Strategy 4: Maintain a report execution manifest

Every official report execution should generate a manifest.

[data-warehouse-diagram:publication-manifest]

**report_execution_manifest**

| Column                      | Example              |
| --------------------------- | -------------------- |
| `report_run_id`             | RUN-2026-0608-001    |
| `report_id`                 | FIN-2026-05          |
| `report_version`            | 1                    |
| `business_period_start`     | 2026-05-01           |
| `business_period_end`       | 2026-06-01           |
| `knowledge_cutoff`          | 2026-06-08 12:00 UTC |
| `published_at`              | 2026-06-08 14:00 UTC |
| `pipeline_version`          | v3.2.1               |
| `git_commit_id`             | 9c7a32f              |
| `semantic_model_version`    | v2.4                 |
| `accounting_policy_version` | FY2026-v1            |
| `fx_rate_version`           | FX-202605            |
| `input_manifest_id`         | INPUT-1001           |
| `output_checksum`           | SHA-256 hash         |
| `report_status`             | APPROVED             |
| `artifact_location`         | Archived report URI  |

A separate input manifest would store the exact table dependencies.

| Report run ID | Table name        | Snapshot ID |
| ------------- | ----------------- | ----------- |
| RUN-001       | fact_revenue      | 10001       |
| RUN-001       | dim_customer      | 20015       |
| RUN-001       | dim_exchange_rate | 30510       |
| RUN-001       | fact_expenses     | 40125       |

This is particularly important in distributed data lake architectures, where a table-level commit does not necessarily provide an atomic transaction across every reporting table.

I would also preserve execution parameters, runtime versions, timezone, currency, precision rules, source watermarks and security scope where they affect the report.

### 6.7 Exact report reconstruction workflow

1. **Identify the original report**

   Retrieve the report ID, publication version and original execution manifest.
2. **Restore the original input state**

   Retrieve the retained table snapshots or reconstruct data using the historical knowledge cutoff.
3. **Restore the original calculation environment**

   Use the original SQL, pipeline code, semantic model, UDFs and accounting policies.
4. **Restore execution parameters**

   Apply the original report period, timezone, currency, filters and organization scope.
5. **Execute the report**

   Use consistent historical inputs and deterministic calculations.
6. **Validate the output**

   Compare row counts, financial totals and deterministic checksums against the archived result.
7. **Deliver the original artifact**

   Retrieve the archived published report when exact presentation is required.

### 6.8 Recommended enterprise approach

| Technique                      | Purpose                            | Recommendation                    |
| ------------------------------ | ---------------------------------- | --------------------------------- |
| Bitemporal modeling            | Historical business reconstruction | Critical entities                 |
| Immutable raw events           | Replay and source lineage          | Core ingestion layer              |
| Table snapshots                | Historical input recovery          | Retain for important publications |
| Report snapshots               | Exact published values             | Official reports                  |
| Versioned transformation logic | Calculation reproducibility        | All critical pipelines            |
| Report manifests               | End-to-end traceability            | Every official publication        |
| Archived report artifacts      | Exact original presentation        | Audited reports                   |

For financial reporting, I would use these techniques together rather than relying on a single feature.

## 7. How do you handle retroactive business corrections?

A retroactive correction occurs when newly received information changes the interpretation of a business event or state that was effective in the past.

Common examples include backdated salary increases, revised loan contracts, corrected invoices, historical exchange-rate corrections, backdated insurance cancellations and incorrect customer risk classifications.

### 7.1 Original state

Consider the earlier loan example.

| Version | Loan | Rate | Valid from | Valid to | System from | System to |
| ------- | ---- | ---- | ---------- | -------- | ----------- | --------- |
| 101     | L001 | 10%  | May 1      | ∞        | May 1       | ∞         |

On June 20, the warehouse receives a correction stating that the interest rate should have been 8% starting May 15.

### 7.2 Incorrect approach: overwrite the historical record

```sql
UPDATE dim_loan_interest_rate
SET interest_rate = 8,
    valid_from = '2026-05-15'
WHERE loan_id = 'L001';
```

This destroys several pieces of information:

- The original interest rate recorded by the warehouse.
- The period before May 15 when the 10% rate was genuinely applicable.
- The information used in previously generated reports.
- Evidence of when the correction was received.

This approach is unacceptable where historical auditability is required.

### 7.3 Correct approach: close and split temporal records

#### Step 1: Close the original system version

| Version | Rate | Valid from | Valid to | System from | System to |
| ------- | ---- | ---------- | -------- | ----------- | --------- |
| 101     | 10%  | May 1      | ∞        | May 1       | June 20   |

This preserves the original understanding of the loan contract.

#### Step 2: Insert the unaffected historical interval

| Version | Rate | Valid from | Valid to | System from | System to |
| ------- | ---- | ---------- | -------- | ----------- | --------- |
| 102     | 10%  | May 1      | May 15   | June 20     | ∞         |

#### Step 3: Insert the corrected historical interval

| Version | Rate | Valid from | Valid to | System from | System to |
| ------- | ---- | ---------- | -------- | ----------- | --------- |
| 103     | 8%   | May 15     | ∞        | June 20     | ∞         |

Version 101 remains available in system history, while versions 102 and 103 represent the corrected business timeline.

[data-warehouse-diagram:correction-split]

### 7.4 SQL implementation

For this simplified example, the following operations must be performed atomically.

```sql
BEGIN;

-- Close the original system-recorded version
UPDATE dim_loan_interest_rate
SET system_to = TIMESTAMP '2026-06-20 00:00:00'
WHERE version_sk = 101
  AND system_to = TIMESTAMP '9999-12-31 00:00:00';

-- Preserve the unaffected business interval
INSERT INTO dim_loan_interest_rate (
    version_sk,
    loan_id,
    interest_rate,
    valid_from,
    valid_to,
    system_from,
    system_to
)
VALUES (
    102,
    'L001',
    10,
    '2026-05-01 00:00:00',
    '2026-05-15 00:00:00',
    '2026-06-20 00:00:00',
    '9999-12-31 00:00:00'
);

-- Insert the retroactively corrected interval
INSERT INTO dim_loan_interest_rate (
    version_sk,
    loan_id,
    interest_rate,
    valid_from,
    valid_to,
    system_from,
    system_to
)
VALUES (
    103,
    'L001',
    8,
    '2026-05-15 00:00:00',
    '9999-12-31 00:00:00',
    '2026-06-20 00:00:00',
    '9999-12-31 00:00:00'
);

COMMIT;
```

This SQL demonstrates the first application of one correction, not a replay-safe stored procedure. In production, generate version IDs and the knowledge boundary through the controlled publication process. Within the same protected transaction, claim a stable correction/event ID, verify and lock or conditionally close the expected original version, and abort if its affected-row count is not exactly one. Record correction completion atomically with the replacement rows. A retry of an already committed correction must return its prior outcome rather than execute these inserts again; serialize or detect concurrent changes to the same business key. Where primary keys are informational, enforce uniqueness through the write protocol and validation.

For Spark and Iceberg, separate `UPDATE` and `INSERT` statements should not be assumed to form a single atomic transaction. I would stage the complete set of changes and apply them in one supported atomic table commit, with concurrency and retry controls.

### 7.5 Handling corrections that affect multiple historical intervals

Consider a more complicated scenario.

The currently known business history is:

| Effective from | Effective to | Interest rate |
| -------------- | ------------ | ------------- |
| Jan 1          | Apr 1        | 10%           |
| Apr 1          | Jul 1        | 9%            |
| Jul 1          | ∞            | 7%            |

On August 1, we receive an authoritative correction stating that the rate was actually 8% between March 1 and June 1.

[data-warehouse-diagram:correction-range]

The corrected business history becomes:

| Effective from | Effective to | Interest rate |
| -------------- | ------------ | ------------- |
| Jan 1          | Mar 1        | 10%           |
| Mar 1          | Jun 1        | 8%            |
| Jun 1          | Jul 1        | 9%            |
| Jul 1          | ∞            | 7%            |

The existing overlapping system versions are closed, the replacement intervals are inserted, and unaffected versions remain unchanged.

#### General interval correction algorithm

For a correction with business validity interval `[correction_from, correction_to)`:

1. Identify currently recorded records whose business intervals overlap the correction.
2. Validate the correction's authority, ordering and business semantics.
3. Close the affected records in system time.
4. Preserve unaffected portions before the correction interval.
5. Insert the corrected interval.
6. Preserve unaffected portions after the correction interval.
7. Validate that the resulting timeline has no invalid overlaps.
8. Publish the changes atomically.
9. Identify dependent facts, aggregates and reports that require recalculation.

The overlap condition is:

```sql
WHERE valid_from < :correction_to
  AND valid_to > :correction_from
  AND system_to = TIMESTAMP '9999-12-31 00:00:00'
```

This is much more complicated than a conventional SCD Type 2 implementation because a correction can affect several previously recorded business versions.

## 8. How do you correct historical facts and financial reports?

Correcting a dimension does not necessarily correct the historical financial results derived from that dimension.

Consider a simplified loan with:

| Attribute                 | Value      |
| ------------------------- | ---------- |
| Principal                 | ₹10,00,000 |
| Original interest rate    | 10%        |
| Corrected interest rate   | 8%         |
| Correction effective date | May 15     |
| Correction received date  | June 20    |

Assume a constant principal throughout May, simple interest, and an Actual/365 day-count convention.

The original report calculated all 31 days of May at 10%.

**Original interest = ₹10,00,000 × 0.10 × 31 ÷ 365.**

**Original interest = ₹8,493.15.**

The corrected report calculates the first 14 days at 10% and the remaining 17 days at 8%.

**Corrected interest = ₹10,00,000 × ((0.10 × 14) + (0.08 × 17)) ÷ 365.**

**Corrected interest = ₹7,561.64.**

| Interest calculation | Amount |
| --- | --- |
| Original May interest | ₹8,493.15 |
| Corrected May interest | ₹7,561.64 |
| Corrected minus original | −₹931.51 |

This illustrative reduction uses the constant principal, simple interest and Actual/365 assumptions above. Round only at the required accounting boundary.

The warehouse must now decide how to represent this difference.

### 8.1 Option 1: Restate historical facts

Create a corrected version of the historical derived fact.

| Loan | Period | Version | Interest  |
| ---- | ------ | ------- | --------- |
| L001 | May    | 1       | ₹8,493.15 |
| L001 | May    | 2       | ₹7,561.64 |

The original fact version remains accessible.

This approach is useful for historical analytics and restated business reporting.

### 8.2 Option 2: Append an adjustment transaction

In an accounting system, previously posted ledger entries generally should not be silently overwritten.

An adjustment can instead be recorded.

| Entry ID | Accounting period | Entry type          | Amount    |
| -------- | ----------------- | ------------------- | --------- |
| E001     | May               | Original interest   | ₹8,493.15 |
| E002     | June              | Interest adjustment | −₹931.51  |

The cumulative net interest becomes ₹7,561.64 for this original entry plus its adjustment. Use a stable correction or adjustment ID and an atomic, replay-safe posting protocol so retries cannot book the same adjustment twice.

The actual accounting period in which the correction must be posted depends on the applicable accounting policy, materiality, period-close status and approval process.

The data engineering pipeline should not independently decide whether an official financial period must be reopened.

### 8.3 Option 3: Publish a restated financial report

The original report remains unchanged, while a new report version is generated.

| Report version | Status               | Interest  |
| -------------- | -------------------- | --------- |
| V1             | Originally published | ₹8,493.15 |
| V2             | Restated             | ₹7,561.64 |

The new version should reference the original publication and retain the reason for the revision, adjustment amount, approval details and affected financial periods.

### 8.4 How would I choose an approach?

| Requirement                    | Approach                            |
| ------------------------------ | ----------------------------------- |
| Historical business analytics  | Restated facts                      |
| Accounting ledger integrity    | Reversal or adjustment entries      |
| Regulatory audit               | Preserve original published reports |
| Corrected financial statements | Approved restated report versions   |
| Operational dashboards         | Latest corrected data               |
| Historical decision analysis   | As-known-at reporting               |

A mature financial data warehouse often supports all these perspectives simultaneously.

## 9. How would you implement this using Spark, Kafka, Iceberg and Airflow?

Consider a distributed financial data platform built using Kafka, Debezium, Spark, Apache Iceberg, Airflow and a SQL serving engine such as Trino.

[data-warehouse-diagram:temporal-platform-flow]

### 9.1 CDC ingestion

Debezium captures inserts, updates and deletes from source databases and publishes the changes to Kafka.

I would preserve source log positions, transaction IDs, operation types, before and after values, business-effective timestamps and stable event IDs.

Kafka partitioning by a stable entity key, such as `loan_id`, helps preserve partition-level ordering for a particular business entity.

However, Kafka ordering does not necessarily equal business-effective ordering. A correction received today may become effective six months ago.

### 9.2 Spark temporal processing

Spark processes the incoming events and identifies affected entities.

For each affected entity, the pipeline would retrieve the necessary historical intervals, determine the impact of the incoming event, construct replacement temporal versions and prepare inserts and system-time closures.

Conceptual PySpark implementation:

```python
from pyspark.sql import functions as F

# The caller supplies batch_id, publication_timestamp and the custom builder.
incoming = (
    spark.read.table("bronze.loan_cdc")
    .filter(F.col("batch_id") == batch_id)
    .dropDuplicates(["source_event_id"])
)

affected_loans = incoming.select("loan_id").distinct()

existing_history = (
    spark.read.table("silver.loan_bitemporal")
    .join(affected_loans, "loan_id", "inner")
)

# Custom business logic must:
# - Validate source event ordering and authority.
# - Resolve overlapping business-effective intervals.
# - Preserve unaffected historical intervals.
# - Close superseded system versions.
# - Construct replacement versions under one publication identity.
changes = build_bitemporal_changes(
    incoming,
    existing_history,
    publication_timestamp,
)
```

`build_bitemporal_changes` represents a custom interval-processing implementation, not a built-in Spark function. It must process the full ordered change sequence for each entity and split intervals; selecting only the latest event per entity would erase genuine history. The within-batch deduplication shown assumes a non-null, stable event ID with one canonical payload. Reject conflicting payloads for the same ID rather than choosing an arbitrary duplicate, and scope IDs/source offsets to their actual source lifecycle.

The resulting changes should be validated and applied through a supported atomic write mechanism.

An important production consideration is that deduplicating events within one Spark batch is not sufficient. Persistent event identity or source-offset tracking is necessary to prevent duplicates across retries and reprocessing runs.

### 9.3 Iceberg historical storage

Iceberg provides the physical storage and table-management capabilities for historical datasets.

Its [snapshots and retained references](https://iceberg.apache.org/docs/latest/spark-queries/) support table-state reconstruction and important publication states.

I would use Iceberg for physical versioning and maintain the bitemporal attributes explicitly in the business data model.

These are two different kinds of history.

[data-warehouse-diagram:temporal-history-layers]

| Iceberg table versioning                | Bitemporal business model                      |
| --------------------------------------- | ---------------------------------------------- |
| Physical table state                    | Business record validity                       |
| Snapshot-level history                  | Row-level historical assertions                |
| Based on table commits                  | Based on effective and recorded timelines      |
| Useful for rollback and reproducibility | Useful for historical business queries         |
| Subject to snapshot retention           | Subject to business history retention policies |

### 9.4 Airflow orchestration

An Airflow DAG could contain the following tasks.

[data-warehouse-diagram:temporal-correction-orchestration]

1. ingest_cdc_events
2. validate_and_deduplicate
3. identify_affected_business_entities
4. rebuild_temporal_intervals
5. publish_bitemporal_changes
6. identify_affected_fact_partitions
7. recalculate_historical_facts
8. run_financial_reconciliation
9. create_report_input_manifest
10. publish_approved_report_version

The correction workflow should be idempotent. If the DAG fails after publishing dimension changes but before recalculating facts, restarting the workflow should not create duplicate dimension versions or duplicate financial adjustments.

I would track correction status and publication batches in a control table and make the reporting layer consume only successfully published, consistent batches.

## 10. How do modern data warehouse platforms support historical reporting?

Different platforms offer different physical history and recovery mechanisms.

| Platform        | Historical capabilities                                   | Additional modeling required                            |
| --------------- | --------------------------------------------------------- | ------------------------------------------------------- |
| Snowflake       | Time Travel, historical queries, cloning                  | Business-effective and bitemporal modeling              |
| Google BigQuery | System-time queries and table snapshots                   | Explicit effective-date and knowledge history           |
| AWS Redshift    | Backup snapshots, historical tables and custom versioning | Explicit row-level temporal modeling                    |
| Apache Iceberg  | Snapshot IDs, time travel, tags and branches              | Business-effective history                              |
| Delta Lake      | Version-based and timestamp-based time travel             | Explicit bitemporal attributes                          |
| SQL Server      | Native system-versioned temporal tables                   | Business-effective timeline for bitemporal requirements |

### 10.1 Snowflake example

```sql
SELECT *
FROM fact_revenue
AT (
    TIMESTAMP => TO_TIMESTAMP_TZ(
        '2026-06-08 12:00:00 +00:00'
    )
);
```

### 10.2 BigQuery example

```sql
SELECT *
FROM `finance.fact_revenue`
FOR SYSTEM_TIME AS OF
    TIMESTAMP('2026-06-08 12:00:00+00');
```

### 10.3 Iceberg with Spark SQL

```sql
SELECT *
FROM finance.fact_revenue
TIMESTAMP AS OF '2026-06-08 12:00:00';
```

### 10.4 SQL Server

```sql
SELECT *
FROM dim_customer
FOR SYSTEM_TIME AS OF '2026-06-08T12:00:00';
```

[SQL Server temporal query syntax](https://learn.microsoft.com/en-us/sql/relational-databases/tables/temporal/overview?view=sql-server-ver17#how-do-i-query-temporal-data) queries current and historical system-versioned records.

These examples illustrate the query mechanisms, not a guarantee that data from six months ago remains available. Availability depends on the platform, configuration, table type, retention period and whether long-term snapshots were preserved.

For long-term financial auditing, I would establish explicit retention and archival policies rather than rely on default time-travel settings.

## 11. Production challenges and design trade-offs

### 11.1 Data volume and storage growth

Bitemporal tables can grow significantly faster than conventional dimensions.

Suppose an enterprise has:

| Parameter                                        | Value      |
| ------------------------------------------------ | ---------- |
| Customers                                        | 10 million |
| Average genuine business versions                | 5          |
| Average additional correction-generated versions | 2          |
| Total historical records                         | 70 million |

A conventional current-state dimension would contain only 10 million records.

#### Illustrative dimension storage growth

[data-warehouse-diagram:temporal-storage-growth]

Actual growth depends on change frequency, correction patterns and the number of intervals affected by each correction.

I would control storage growth through columnar compression, selective bitemporal modeling, compaction and approved history retention policies.

### 11.2 Temporal join performance

Bitemporal joins commonly require four range predicates in addition to the business key.

```sql
ON f.business_key = d.business_key
AND f.event_date >= d.valid_from
AND f.event_date < d.valid_to
AND d.system_from <= :cutoff
AND d.system_to > :cutoff
```

Compared with a simple surrogate-key equality join, this can be more computationally expensive.

For billions of fact records, I would consider materialized point-in-time mappings, precomputed reporting snapshots, broadcast joins for sufficiently small dimensions, clustering or sorting by business keys and timestamps, and incremental recalculation of affected partitions.

### 11.3 Partitioning strategy

I would choose different partition strategies based on access patterns.

| Table                       | Candidate partitioning strategy                                 |
| --------------------------- | --------------------------------------------------------------- |
| Raw CDC events              | Ingestion date                                                  |
| Transaction facts           | Business or accounting date                                     |
| Daily balance snapshots     | Snapshot date                                                   |
| Published reports           | Reporting period                                                |
| Large bitemporal dimensions | Workload-driven time partitioning and/or business-key bucketing |

I would avoid partitioning directly by high-cardinality business identifiers such as customer ID or loan ID.

There is no universal partitioning strategy for temporal dimensions. Partition pruning must be balanced against historical range lookups, update patterns and file fragmentation.

### 11.4 Incremental correction and impact analysis

Suppose a loan correction affects May 15 through June 30.

Recalculating the entire ten-year financial warehouse would be inefficient.

Instead, I would maintain a correction impact record.

```yaml
correction_id: CORR-1001
affected_entity: L001
affected_from: 2026-05-15
affected_to: 2026-07-01
affected_fact: fact_loan_interest_daily
status: PENDING_RECALCULATION
```

Only the affected entities, fact partitions and dependent aggregates would initially be recomputed.

However, downstream effects can propagate further than the original correction interval. For example, a corrected opening balance can affect all subsequent closing balances until the difference is absorbed or reconciled.

Impact analysis must therefore follow actual calculation dependencies rather than blindly restricting every backfill to the correction dates.

### 11.5 Concurrency and consistency

Two pipelines may attempt to modify the same customer's historical timeline simultaneously.

Without concurrency controls, they may create overlapping intervals or close the wrong record.

I would use a combination of deterministic per-key processing, transaction isolation or optimistic concurrency control, conflict detection, retry handling, and persistent idempotency keys.

For reporting consistency, the system should publish a complete validated batch rather than expose partially updated facts and dimensions. Readers must pin an approved input manifest, snapshot set or equivalent release identity for the duration of a report. Filtering a mutable table by a batch status alone does not restore a superseded prior table state.

### 11.6 Handling deletes

A business cancellation is different from a physical deletion.

If a loan agreement is retroactively cancelled, the warehouse should generally preserve the original recorded agreement and add a historically effective cancellation or deletion assertion.

Queries can then distinguish between a contract that was believed to exist at an earlier time and one that is now known to have been cancelled.

Privacy-related erasure requirements are a separate concern. Historical auditability must be balanced with applicable retention and deletion obligations.

### 11.7 Preventing future data leakage

Point-in-time correctness is also essential for machine learning and risk modeling.

Suppose we are training a loan default prediction model using the information available on May 20.

If a customer risk classification was corrected in June but backdated to May, using that corrected classification in the May training dataset could introduce future information.

The feature join must use both timelines:

```sql
WHERE valid_from <= :prediction_time
  AND valid_to > :prediction_time

  AND system_from <= :prediction_time
  AND system_to > :prediction_time
```

This helps prevent look-ahead bias and produces more realistic historical simulations.

## 12. How would you validate a bitemporal data warehouse?

Temporal integrity is critical because overlapping versions can silently duplicate fact rows and corrupt financial metrics.

[data-warehouse-diagram:temporal-integrity]

### 12.1 Validate interval boundaries

```sql
SELECT *
FROM dim_loan_interest_rate
WHERE valid_from >= valid_to
   OR system_from >= system_to;
```

Expected result: zero records. The DDL marks these boundaries NOT NULL; also validate non-null values during ingestion because not every storage layer enforces that contract.

### 12.2 Detect overlapping business intervals within the current knowledge state

```sql
SELECT
    a.loan_id,
    a.version_sk AS version_a,
    b.version_sk AS version_b
FROM dim_loan_interest_rate a
JOIN dim_loan_interest_rate b
    ON a.loan_id = b.loan_id
    AND a.version_sk < b.version_sk

    AND a.valid_from < b.valid_to
    AND b.valid_from < a.valid_to

WHERE a.system_to =
          TIMESTAMP '9999-12-31 00:00:00'
  AND b.system_to =
          TIMESTAMP '9999-12-31 00:00:00';
```

Expected result: zero records for an entity that can have only one applicable rate at any business timestamp.

### 12.3 Detect overlaps across both temporal dimensions

Checking only the current knowledge state is insufficient.

Historical versions may legitimately overlap in business time, provided their system-time intervals do not overlap.

The general bitemporal integrity check is:

```sql
SELECT
    a.loan_id,
    a.version_sk,
    b.version_sk
FROM dim_loan_interest_rate a
JOIN dim_loan_interest_rate b
    ON a.loan_id = b.loan_id
    AND a.version_sk < b.version_sk

    -- Overlapping business validity
    AND a.valid_from < b.valid_to
    AND b.valid_from < a.valid_to

    -- Overlapping system validity
    AND a.system_from < b.system_to
    AND b.system_from < a.system_to;
```

Expected result: zero records.

This pairwise check can be expensive at scale, so I would normally apply incremental validation to affected business entities and use more efficient interval-validation algorithms for large historical datasets.

### 12.4 Validate historical report reconciliation

| Validation                | Expected outcome                                       |
| ------------------------- | ------------------------------------------------------ |
| Original report rerun     | Matches archived original numbers                      |
| Restated report           | Matches corrected business data                        |
| Difference reconciliation | Explained by approved corrections                      |
| Duplicate event replay    | No additional logical versions                         |
| Fact-to-dimension join    | One applicable version per required relationship       |
| Knowledge cutoff          | No subsequently recorded information                   |
| Boundary timestamp        | No duplicate interval matches                          |
| Concurrent updates        | No invalid temporal overlaps                           |
| Report checksum           | Matches archived deterministic output where applicable |

### 12.5 Production monitoring

| Metric                         | Purpose                              |
| ------------------------------ | ------------------------------------ |
| Late-arriving event count      | Measure ingestion delays             |
| Retroactive correction count   | Monitor correction frequency         |
| Average correction age         | Identify source operational issues   |
| Overlapping interval count     | Detect temporal corruption           |
| Unresolved dimension count     | Detect missing historical references |
| Historical backfill duration   | Monitor recalculation performance    |
| Report reconciliation failures | Detect financial inconsistencies     |
| Unpublished correction batches | Detect partially completed workflows |
| Snapshot retention failures    | Protect report reproducibility       |
| Historical versions per entity | Monitor abnormal history growth      |

## 13. SCD Type 2 vs bitemporal modeling vs snapshots vs event sourcing

These concepts are related, but they solve different problems.

| Capability                      | SCD Type 2     | Bitemporal                  | Snapshots                   | Event sourcing                            |
| ------------------------------- | -------------- | --------------------------- | --------------------------- | ----------------------------------------- |
| Preserve business history       | Yes            | Yes                         | At captured points          | Through events                            |
| Preserve historical knowledge   | Not inherently | Yes                         | At captured points          | If recording history is retained          |
| Support retroactive corrections | Limited        | Excellent                   | Requires additional logic   | Through correction events and projections |
| Reproduce original reports      | Limited        | With versioned dependencies | Strong for captured outputs | Requires replay and versioned logic       |
| Point-in-time querying          | Yes            | Yes, on two timelines       | Snapshot-dependent          | Requires reconstruction                   |
| Implementation complexity       | Medium         | High                        | Low–medium                  | High                                      |
| Storage overhead                | Medium         | High                        | Depends on frequency        | Depends on event volume                   |
| Auditability                    | Good           | Excellent                   | Good                        | Excellent with proper controls            |

#### When would I choose each approach?

**SCD Type 2**

Customer addresses, employee departments, product classifications and other dimensions where effective-date history is sufficient.

**Bitemporal modeling**

Loan contracts, insurance policies, financial risk classifications and regulated entities with retroactive corrections.

**Snapshots**

Daily account balances, month-end financial reports, regulatory submissions and fixed reporting baselines.

**Event sourcing**

Systems that capture business state transitions as immutable events and reconstruct state through event replay.

In a large enterprise, these approaches can coexist within the same architecture.

## 14. Interview follow-up questions

| Question                                                          | Expected answer                                                                                 |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Is SCD Type 2 bitemporal?                                         | Not inherently. It usually maintains a single validity timeline.                                |
| Can a record be business-effective before it is recorded?         | Yes. This is a retroactive or late-arriving change.                                             |
| Can a record be effective in the future?                          | Yes. Future-dated contracts and policy changes are common.                                      |
| Can multiple records have an open-ended system interval?          | Yes, provided their business intervals do not overlap for a single-valued entity.               |
| Can historical business intervals overlap?                        | Yes, across different non-overlapping system-time intervals.                                    |
| Is ingestion time the same as system-recorded time?               | Not necessarily. Ingestion can precede validation and publication.                              |
| Can time travel replace bitemporal modeling?                      | No. Physical table history and business validity are different concepts.                        |
| Should every dimension be bitemporal?                             | No. Apply it where historical knowledge and retroactive corrections matter.                     |
| Can you overwrite an officially published report?                 | Prefer preserving the original and issuing a separately approved revision.                      |
| How do you prevent historical corrections from duplicating facts? | Enforce temporal integrity and one applicable dimension version per required fact relationship. |
| How do you handle a financial period that has already closed?     | Follow accounting policy through approved adjustments or restatement workflows.                 |
| How do you prevent ML data leakage?                               | Restrict feature data by both business-effective time and historical knowledge time.            |

## 15. Final interview-ready answer

**Question: How would you design a warehouse that supports historical and point-in-time reporting?**

I would design the warehouse by distinguishing between business-effective time and system-recorded time.

Business-effective time represents when information was applicable in the real-world business domain, whereas system-recorded time represents when that information became part of the system's recorded knowledge.

For ordinary historical dimensions, I would use SCD Type 2 with effective start and end timestamps. However, for financial entities where retroactive corrections are common, such as loan agreements, insurance policies and interest rates, I would use bitemporal modeling.

A bitemporal record would maintain four timestamps: `valid_from`, `valid_to`, `system_from` and `system_to`. This enables the warehouse to answer both what was effective on a historical date and what was known about that date at a particular point in time.

When a retroactive correction arrives, I would not overwrite the historical record. Instead, I would close its system-time validity, split the affected business intervals where necessary, and insert corrected versions while preserving the original recorded history.

For historical financial facts, I would use versioned facts, immutable accounting entries, reversal transactions or adjustments, depending on the business and accounting requirements.

To reproduce a financial report from six months ago, I would preserve the original report output, exact input table snapshots, report execution parameters, transformation code versions, semantic definitions, accounting policies and publication metadata.

I would use technologies such as Kafka and Debezium for CDC ingestion, Spark for temporal transformations, Iceberg for historical storage and table snapshots, Airflow for orchestration, and Trino or a cloud data warehouse for point-in-time reporting.

Finally, I would implement temporal overlap validation, idempotent processing, targeted historical backfills, financial reconciliation, report versioning and long-term retention policies.

The goal is to ensure that the warehouse can answer three fundamentally different questions:

| Question                                    | Reporting perspective      |
| ------------------------------------------- | -------------------------- |
| What happened in the past?                  | Historical business state  |
| What did we know at that time?              | Historical knowledge state |
| What did we officially report at that time? | Published reporting state  |

**A well-designed historical warehouse preserves all three without allowing subsequent corrections to destroy the evidence of previous business decisions.**
