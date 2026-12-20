# What are slowly changing dimensions, and how do you choose an appropriate SCD type?

A **Slowly Changing Dimension (SCD)** is a dimension in a data warehouse whose attributes change over time, requiring a strategy to determine how those changes should be captured, stored, and exposed for historical and current analytical reporting.

## 1. What are Slowly Changing Dimensions?

Unlike transactional data, which continuously generates new records, dimensional data generally describes relatively stable business entities such as customers, products, employees, suppliers, and geographical locations.

However, these entities are not necessarily static.

For example:

| Dimension        | Attribute that may change               |
| ---------------- | --------------------------------------- |
| Customer         | Address, city, income, customer segment |
| Employee         | Department, designation, manager        |
| Product          | Category, description, brand            |
| Supplier         | Address, credit rating                  |
| Bank account     | Account status, risk category           |
| Insurance policy | Policy status, risk classification      |
| Store            | Region, store manager                   |

The fundamental question is:

**When a dimension attribute changes, should we overwrite the existing value, preserve its history, store both previous and current values, or maintain history separately?**

SCD techniques provide different solutions to this problem.

#### Why do we need SCD?

Consider a customer who moves from Patna to Bangalore.

| Customer ID | Customer name | City  |
| ----------- | ------------- | ----- |
| C101        | Rahul         | Patna |

The customer makes the following purchases:

| Order ID | Order date | Amount  | Actual city at purchase |
| -------- | ---------- | ------- | ----------------------- |
| O101     | 2024-03-10 | ₹10,000 | Patna                   |
| O102     | 2024-08-15 | ₹20,000 | Patna                   |
| O103     | 2025-02-10 | ₹30,000 | Bangalore               |

If we simply update the customer's city to Bangalore, historical reports that join orders with the current customer dimension will produce:

#### Sales by customer city

[data-warehouse-diagram:scd-reporting-perspectives]

| Customer city | Historical city at purchase | Current-city classification after the move |
| --- | --- | --- |
| Patna | ₹30,000 | ₹0 |
| Bangalore | ₹30,000 | ₹60,000 |
| Total | ₹60,000 | ₹60,000 |

The total sales amount remains correct, but the historical geographical distribution becomes incorrect.

However, attributing all ₹60,000 to Bangalore may be perfectly valid if the business question is: *How much have customers who currently live in Bangalore spent throughout their lifetime?*

This distinction between **historical-state reporting** and **current-state reporting** is central to choosing an appropriate SCD strategy.

## 2. Overview of SCD Types 0 through 7

The following classification follows the [Kimball dimensional modeling techniques](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/). Some other resources use different definitions, particularly for Type 4 and Type 6; state the convention explicitly. Each numbered type below uses its own illustrative schema, so the SQL snippets are alternatives rather than one continuous database migration.

| SCD type | Strategy                                      | History maintained              | Complexity |
| -------- | --------------------------------------------- | ------------------------------- | ---------- |
| Type 0   | Retain original value                         | Original value only             | Very low   |
| Type 1   | Overwrite existing value                      | No                              | Low        |
| Type 2   | Insert a new version                          | Full tracked history            | Medium     |
| Type 3   | Add historical attribute columns              | Limited                         | Low–medium |
| Type 4   | Separate mini-dimension                       | Profile history through facts   | Medium     |
| Type 5   | Mini-dimension with current profile reference | Historical and current profiles | High       |
| Type 6   | Type 2 with overwritten current attributes    | Historical and current values   | High       |
| Type 7   | Dual dimension keys                           | Historical and current values   | High       |

Types 1, 2, and 3 form the foundation of slowly changing dimension modeling. Types 4 through 7 address more complex analytical and scalability requirements.

## 3. SCD Type 0 – Retain the Original Value

In SCD Type 0, once an attribute is populated, subsequent business changes are not propagated to that attribute.

#### Example

Original customer dimension:

| customer_sk | customer_id | name  | original_city |
| ----------- | ----------- | ----- | ------------- |
| 101         | C101        | Rahul | Patna         |

The source system subsequently reports that Rahul has moved to Bangalore.

After processing:

| customer_sk | customer_id | name  | original_city |
| ----------- | ----------- | ----- | ------------- |
| 101         | C101        | Rahul | Patna         |

The original value remains unchanged.

[data-warehouse-diagram:scd-type0-retention]

#### When would you use Type 0?

- Original customer acquisition channel.
- Original account opening date.
- First registered location.
- Original product launch date.
- Original customer credit score, when explicitly required as a baseline.
- Fixed attributes in a calendar dimension.

For example, a bank may want to retain the customer's credit score at the time of account opening for future risk analysis.

Even if the current credit score changes, the original score remains useful.

#### Implementation

During incremental processing:

1. Insert the attribute for newly discovered entities.
2. Exclude that attribute from subsequent update statements.
3. Optionally log unexpected changes for data quality investigation.
4. Allow authorized corrections through a separate controlled process.

#### Advantages and disadvantages

| Advantages                          | Disadvantages                               |
| ----------------------------------- | ------------------------------------------- |
| Very simple implementation          | Does not capture subsequent changes         |
| Preserves original business context | May become misleading if poorly named       |
| No additional version rows          | Cannot reconstruct intermediate states      |
| Minimal maintenance                 | Requires a separate process for corrections |

**Production consideration:** Type 0 does not mean that incorrect data must remain incorrect forever. A legitimate data correction can be handled separately from normal business changes.

## 4. SCD Type 1 – Overwrite Existing Values

SCD Type 1 replaces the existing attribute value with the latest value without maintaining historical versions of that attribute.

#### Example

Before update:

| customer_sk | customer_id | name  | city  |
| ----------- | ----------- | ----- | ----- |
| 101         | C101        | Rahul | Patna |

After Rahul moves to Bangalore:

| customer_sk | customer_id | name  | city      |
| ----------- | ----------- | ----- | --------- |
| 101         | C101        | Rahul | Bangalore |

The surrogate key remains unchanged.

[data-warehouse-diagram:scd-type1-overwrite]

#### SQL implementation

```sql
MERGE INTO dim_customer AS target
USING staging_customer AS source
ON target.customer_id = source.customer_id

WHEN MATCHED THEN
    UPDATE SET
        name = source.name,
        city = source.city,
        updated_at = CURRENT_TIMESTAMP

WHEN NOT MATCHED THEN
    INSERT (
        customer_id,
        name,
        city,
        updated_at
    )
    VALUES (
        source.customer_id,
        source.name,
        source.city,
        CURRENT_TIMESTAMP
    );
```

This schematic MERGE assumes the target generates the surrogate key, at most one authoritative staged row exists per customer, and writers apply source versions in the intended order. Adapt MERGE syntax, generated-key behavior and target aliases to the chosen engine; it is not portable unchanged to every warehouse. A delayed old state must not overwrite newer current information.

#### When would you use Type 1?

| Attribute                 | Reason                                                         |
| ------------------------- | -------------------------------------------------------------- |
| Misspelled customer name  | Correcting erroneous data                                      |
| Product description       | Only the latest description is required                        |
| Email address             | Historical values are not required for this reporting use case |
| Phone number              | Current contact information                                    |
| Formatting correction     | Historical formatting has no business value                    |
| Standardized country name | Correcting representation                                      |

#### Business impact

Suppose a product was incorrectly classified under Electronics instead of Furniture.

A Type 1 correction causes historical sales to be reclassified under Furniture when reports query the updated dimension.

This is desirable if the original classification was incorrect.

However, if the product was legitimately transferred from one category to another, overwriting the category may destroy meaningful historical information.

#### Advantages

- Simple to implement.
- Minimal storage consumption.
- No dimension row proliferation.
- Existing fact table references remain valid.
- Efficient current-state queries.

#### Disadvantages

- Historical attribute values are lost from the dimension.
- Historical reports may change retrospectively.
- Cannot reconstruct previous business states.
- Unsuitable when point-in-time classification is required.

#### Production considerations

Avoid updating unchanged records unnecessarily. Compare incoming values with existing values using null-safe comparisons or change-detection hashes.

Unnecessary updates can increase:

- Database write amplification.
- Iceberg or Delta data file rewriting.
- CDC traffic.
- Warehouse compute consumption.
- Downstream cache invalidation.

## 5. SCD Type 2 – Maintain Complete Tracked History

SCD Type 2 preserves changes by inserting a new dimension row whenever a tracked attribute changes.

Each version receives a unique surrogate key, while the durable business identity remains unchanged.

This is the principal SCD technique for point-in-time reporting.

#### Example

Rahul moves from Patna to Bangalore and subsequently to Mumbai.

| customer_sk | customer_id | city      | valid_from | valid_to   | is_current |
| ----------- | ----------- | --------- | ---------- | ---------- | ---------- |
| 101         | C101        | Patna     | 2024-01-01 | 2025-01-01 | False      |
| 102         | C101        | Bangalore | 2025-01-01 | 2026-01-01 | False      |
| 103         | C101        | Mumbai    | 2026-01-01 | 9999-12-31 | True       |

The dimension grain becomes:

**One row per customer per historical version.**

#### Customer C101 — Version history

Each transaction references the customer version that was valid when the transaction occurred.

[data-warehouse-diagram:scd-type2-versions]

#### Why are surrogate keys necessary?

The same business key, C101, appears multiple times.

Therefore, `customer_id` alone cannot uniquely identify a dimension row.

The surrogate key identifies a particular version.

| Key         | Purpose                                    |
| ----------- | ------------------------------------------ |
| customer_id | Identifies the business entity             |
| customer_sk | Identifies a particular historical version |
| valid_from  | Beginning of the version's validity        |
| valid_to    | End of the version's validity              |
| is_current  | Identifies the latest active version       |

Additional metadata columns can include `version_number`, `change_reason`, `source_system`, `record_hash`, `created_at`, and `batch_id`.

### 5.1 How does the fact table reference an SCD Type 2 dimension?

Consider the following fact table:

| order_id | order_date | customer_sk | amount  |
| -------- | ---------- | ----------- | ------- |
| O101     | 2024-06-10 | 101         | ₹10,000 |
| O102     | 2025-06-10 | 102         | ₹20,000 |
| O103     | 2026-06-10 | 103         | ₹30,000 |

The reporting query is straightforward:

```sql
SELECT
    d.city,
    SUM(f.amount) AS total_sales
FROM fact_orders f
JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
GROUP BY d.city;
```

Result:

| City      | Total sales |
| --------- | ----------- |
| Patna     | ₹10,000     |
| Bangalore | ₹20,000     |
| Mumbai    | ₹30,000     |

The fact table continues pointing to the original historical dimension version even when new versions are created.

### 5.2 SCD Type 2 table design

The following is a PostgreSQL-style example.

```sql
CREATE TABLE dim_customer (
    customer_sk BIGINT
        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    customer_id VARCHAR(50) NOT NULL,

    customer_name VARCHAR(200),
    city VARCHAR(100),
    customer_segment VARCHAR(50),

    valid_from TIMESTAMP NOT NULL,
    valid_to TIMESTAMP NOT NULL,

    is_current BOOLEAN NOT NULL,

    version_number INT NOT NULL,
    record_hash VARCHAR(64),

    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    UNIQUE (customer_id, valid_from),

    CHECK (valid_from < valid_to)
);
```

In PostgreSQL, you can enforce at most one current row per business key using a partial unique index:

```sql
CREATE UNIQUE INDEX uq_customer_current
ON dim_customer (customer_id)
WHERE is_current = TRUE;
```

In distributed warehouses and lakehouse systems where these constraints may not be supported or enforced, equivalent validations must be implemented in the data pipeline.

### 5.3 Implementation steps

The processing logic divides incoming records into three categories.

| Category                          | Action                                         |
| --------------------------------- | ---------------------------------------------- |
| New customer                      | Insert initial dimension row                   |
| Existing customer, no change      | Ignore                                         |
| Existing customer, tracked change | Expire existing version and insert new version |

### 5.4 SQL implementation of Type 2

Assume staging_customer contains one validated complete active-state change per customer, with a business-effective timestamp later than the existing current start. This PostgreSQL-style transaction handles chronologically ordered changes; retroactive changes and delete/reactivation lifecycle handling require separate logic. Validate non-null keys and timestamps, and route equal or older effective times to reconciliation. The three blocks form one transaction from BEGIN to COMMIT.

**Step 1: Identify new and changed records.**

```sql
BEGIN;

CREATE TEMP TABLE customer_changes
ON COMMIT DROP AS

SELECT
    s.customer_id,
    s.customer_name,
    s.city,
    s.customer_segment,
    s.effective_at,
    d.customer_sk AS previous_sk,

    COALESCE(d.version_number, 0) + 1
        AS new_version

FROM staging_customer s

LEFT JOIN dim_customer d
    ON s.customer_id = d.customer_id
    AND d.is_current = TRUE

WHERE d.customer_sk IS NULL
   OR d.customer_name IS DISTINCT FROM s.customer_name
   OR d.city IS DISTINCT FROM s.city
   OR d.customer_segment
        IS DISTINCT FROM s.customer_segment;
```

**Step 2: Expire the old versions.**

```sql
UPDATE dim_customer d
SET
    valid_to = c.effective_at,
    is_current = FALSE
FROM customer_changes c
WHERE d.customer_sk = c.previous_sk
  AND d.is_current = TRUE
  AND c.effective_at > d.valid_from;
```

**Step 3: Insert new versions.**

```sql
INSERT INTO dim_customer (
    customer_id,
    customer_name,
    city,
    customer_segment,
    valid_from,
    valid_to,
    is_current,
    version_number
)
SELECT
    customer_id,
    customer_name,
    city,
    customer_segment,
    effective_at,
    TIMESTAMP '9999-12-31 00:00:00',
    TRUE,
    new_version
FROM customer_changes;

COMMIT;
```

The expiration and insertion must happen atomically for the required version-change guarantee.

[data-warehouse-diagram:scd2-atomic-version-change]

Otherwise, if the expiration succeeds but the insertion fails, a customer may temporarily have no current dimension row.

The example assumes writers are serialized for overlapping customer keys before classification. Verify that exactly the expected previous versions were closed before inserting replacements; abort when closure preconditions fail. Persist event completion atomically with the change or use an equivalent replay-safe protocol. A repeated committed event should reuse its prior outcome; a stale staged plan must not be applied blindly. The example omits that event ledger and affected-row assertion logic, so it is not a complete production stored procedure.

#### Why not simply use a MERGE statement?

A conventional `MERGE` generally performs one applicable action for a matched source-target row. Type 2 requires both:

- Updating the old dimension row.
- Inserting the new dimension row.

Depending on the platform, you can achieve this using staged source rows, multiple statements within a transaction, or a platform-specific change-data processing mechanism.

Do not assume that two separate lakehouse commits automatically provide the same atomicity as a relational database transaction.

### 5.5 Point-in-time lookup during fact loading

Suppose an order occurred in June 2025 but arrived in the warehouse in February 2026.

The current customer location is Mumbai, but the historical location was Bangalore.

You must use the event timestamp rather than the ingestion timestamp.

```sql
SELECT
    f.order_id,
    f.order_timestamp,
    d.customer_sk,
    f.amount
FROM staging_orders f
LEFT JOIN dim_customer d
    ON f.customer_id = d.customer_id
    AND f.order_timestamp >= d.valid_from
    AND f.order_timestamp < d.valid_to;
```

The correct surrogate key is 102, not 103. The example uses a left join to preserve unmatched facts. Resolve them through an explicit special-member, inferred-member or quarantine policy, preserve their business keys and validate exactly one applicable dimension version before publication.

#### Why use half-open date intervals?

The recommended convention is:

**Half-open lookup: `valid_from <= event_time AND event_time < valid_to`.**

This ensures that adjacent versions do not overlap.

Using `BETWEEN` with inclusive start and end timestamps can match two rows at the boundary and introduce double-counting.

### 5.6 Advantages and disadvantages

| Advantages                              | Disadvantages                       |
| --------------------------------------- | ----------------------------------- |
| Preserves tracked historical states     | Increased storage                   |
| Supports point-in-time analysis         | More complicated ETL                |
| Maintains historical fact relationships | Surrogate key management            |
| Supports historical business reporting  | Late-arriving data complexity       |
| Enables historical comparisons          | Higher update and maintenance costs |

### 5.7 When would you use Type 2?

Typical use cases include customer segmentation, employee department changes, sales territory assignments, product category changes, loan risk classifications, insurance policy classifications, and supplier credit ratings.

For example, a bank wants to calculate historical loan defaults based on the borrower's risk classification at the time the loan was issued, rather than the borrower's current classification.

Type 2 is an appropriate solution.

## 6. SCD Type 3 – Maintain Limited History Using Additional Columns

SCD Type 3 stores selected historical values in additional columns rather than creating new rows for each change.

#### Example

Initial customer record:

| customer_sk | customer_id | current_city | previous_city |
| ----------- | ----------- | ------------ | ------------- |
| 101         | C101        | Patna        | NULL          |

After moving to Bangalore:

| customer_sk | customer_id | current_city | previous_city |
| ----------- | ----------- | ------------ | ------------- |
| 101         | C101        | Bangalore    | Patna         |

After moving to Mumbai:

| customer_sk | customer_id | current_city | previous_city |
| ----------- | ----------- | ------------ | ------------- |
| 101         | C101        | Mumbai       | Bangalore     |

The original Patna value is no longer available in this design.

One physical row is maintained. The previous value shifts whenever a new change occurs.

[data-warehouse-diagram:scd-type3-columns]

#### SQL implementation

```sql
UPDATE dim_customer d
SET
    previous_city = d.current_city,
    current_city = s.city,
    city_changed_at = s.effective_at
FROM staging_customer s
WHERE d.customer_id = s.customer_id
  AND d.current_city IS DISTINCT FROM s.city;
```

#### When would you use Type 3?

Type 3 is useful when the business requires comparison between a small, predefined number of states.

| Use case                            | Attributes                              |
| ----------------------------------- | --------------------------------------- |
| Sales territory restructuring       | Current territory, previous territory   |
| Customer classification             | Current segment, previous segment       |
| Employee restructuring              | Current department, previous department |
| Organizational hierarchy comparison | New hierarchy, legacy hierarchy         |
| Budget category restructuring       | Current category, original category     |

Type 3 can also preserve a specific historical baseline permanently, rather than continually shifting the previous value.

For example:

```text
original_region
current_region
```

#### Advantages

Simple implementation, limited storage requirements, and easy side-by-side comparisons without additional historical rows.

#### Disadvantages

It cannot preserve an arbitrary number of versions, cannot generally reconstruct the dimension state for any historical timestamp, and requires additional columns when additional historical perspectives are needed.

**Type 3 is not a replacement for Type 2 when complete historical analysis is required.**

## 7. SCD Type 4 – Mini-Dimension

In [Kimball Type 4](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/type-4-mini-dimension/), a group of attributes is separated into a mini-dimension, with both base and profile keys in the associated facts. Frequently changing or frequently used profile attributes can be candidates.

Some implementations also use the term Type 4 for a current dimension accompanied by a separate history table. These are different modeling patterns, so it is important to clarify the terminology during interviews.

#### What problem does Type 4 solve?

Consider a customer dimension with 100 million customers.

The dimension contains stable attributes:

- Customer name.
- Date of birth.
- Registration date.
- Nationality.

It also contains rapidly changing attributes:

- Credit score band.
- Income band.
- Risk classification.
- Customer engagement level.

If every credit score band or engagement level change creates a complete Type 2 customer record, the dimension may become excessively large.

#### Illustrative Type 2 dimension growth

| Assumption or result | Value |
| --- | --- |
| Initial customers and dimension rows | 100 million |
| Tracked changes per customer per year | 12 |
| History duration | One modeled year |
| New historical versions | 1.2 billion |
| Total retained dimension rows | 1.3 billion |
| Growth relative to initial rows | 13 times |
| Assumed uncompressed row size | 500 bytes |
| Estimated raw storage | 650 GB, decimal units |

The model assumes a constant population and one new row per change, with no deletion, compression or storage overhead. It illustrates row growth rather than a measured production result.

Instead of duplicating the entire customer dimension, we can separate the rapidly changing attributes.

#### Dimension design

**dim_customer**

| customer_sk | customer_id | name  |
| ----------- | ----------- | ----- |
| 101         | C101        | Rahul |
| 102         | C102        | Aman  |

**dim_customer_profile**

| profile_sk | income_band | credit_score_band | risk_level |
| ---------- | ----------- | ----------------- | ---------- |
| 1          | Low         | 600–650           | High       |
| 2          | Medium      | 650–750           | Medium     |
| 3          | High        | 750–850           | Low        |

**fact_transactions**

| transaction_id | customer_sk | profile_sk | amount  |
| -------------- | ----------- | ---------- | ------- |
| T101           | 101         | 1          | ₹10,000 |
| T102           | 101         | 2          | ₹20,000 |
| T103           | 101         | 3          | ₹30,000 |
| T104           | 102         | 2          | ₹40,000 |

The fact table independently references the customer and the profile that applied to the transaction.

[data-warehouse-diagram:scd-type4-mini-dimension]

#### Implementation steps

1. Identify rapidly changing dimensional attributes.
2. Convert high-cardinality attributes into meaningful ranges where appropriate.
3. Generate unique combinations of profile attributes.
4. Assign a surrogate key to each profile.
5. Resolve the customer's profile when loading a fact.
6. Store both the customer key and profile key in the fact table.

#### How does this reduce storage?

Suppose we have:

| Attribute         | Possible values |
| ----------------- | --------------- |
| Income band       | 10              |
| Credit score band | 20              |
| Risk level        | 5               |
| Engagement level  | 4               |

The maximum possible profile combinations are:

**Maximum profile combinations = 10 × 20 × 5 × 4 = 4,000.**

Even with millions of customers, many can share the same profile.

The actual number of profiles may be substantially lower because not every combination necessarily occurs.

#### Important limitation

A Type 4 mini-dimension records historical profiles through associated facts. If a customer's profile changes without a transaction occurring, the fact table alone cannot capture that transition.

If every profile assignment change must be tracked, introduce a customer-profile assignment history table or factless fact table containing effective timestamps.

#### Trade-offs

Type 4 reduces duplication of large customer records but introduces additional foreign keys and joins. It works best when profile combinations are reusable; unrestricted continuous values can create another high-cardinality dimension.

## 8. SCD Type 5 – Mini-Dimension with Current Profile Reference

[Kimball Type 5](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/type-5/) extends the Type 4 design with an overwritten current-profile reference in the base dimension.

[data-warehouse-diagram:scd-type5-current-profile]

This enables both historical transaction analysis and current customer profiling.

#### Example

**dim_customer**

| customer_sk | customer_id | name  | current_profile_sk |
| ----------- | ----------- | ----- | ------------------ |
| 101         | C101        | Rahul | 3                  |
| 102         | C102        | Aman  | 2                  |

**dim_customer_profile**

| profile_sk | income_band | risk_level |
| ---------- | ----------- | ---------- |
| 1          | Low         | High       |
| 2          | Medium      | Medium     |
| 3          | High        | Low        |

**fact_transactions**

| transaction_id | customer_sk | profile_sk | amount  |
| -------------- | ----------- | ---------- | ------- |
| T101           | 101         | 1          | ₹10,000 |
| T102           | 101         | 2          | ₹20,000 |
| T103           | 101         | 3          | ₹30,000 |

#### Historical reporting

To determine transaction amounts by customer risk at the time of the transaction:

```sql
SELECT
    p.risk_level,
    SUM(f.amount) AS total_amount
FROM fact_transactions f
JOIN dim_customer_profile p
    ON f.profile_sk = p.profile_sk
GROUP BY p.risk_level;
```

| Historical risk | Amount  |
| --------------- | ------- |
| High            | ₹10,000 |
| Medium          | ₹20,000 |
| Low             | ₹30,000 |

#### Current-state reporting

To determine historical transaction amounts classified by the customer's present risk level:

```sql
SELECT
    p.risk_level,
    SUM(f.amount) AS total_amount
FROM fact_transactions f
JOIN dim_customer c
    ON f.customer_sk = c.customer_sk
JOIN dim_customer_profile p
    ON c.current_profile_sk = p.profile_sk
GROUP BY p.risk_level;
```

| Current risk | Amount  |
| ------------ | ------- |
| Low          | ₹60,000 |

This assumes a single customer row, or that the current-profile pointer is maintained consistently across relevant customer versions.

#### Implementation

Whenever the profile changes, resolve or create the new profile key and overwrite `current_profile_sk` in the customer dimension. Existing transaction-level profile keys remain unchanged.

#### When would you use Type 5?

A financial institution may want to answer both of these questions:

- How much money was lent to high-risk customers when their loans were issued?
- How much money has historically been lent to customers who are considered high-risk today?

Type 5 supports both without duplicating the entire customer record whenever its profile changes.

The principal trade-off is maintaining consistency between the latest profile pointer and historical profile assignments.

## 9. SCD Type 6 – Hybrid Historical and Current Attributes

Type 6 combines historical versioning with current-value attributes in the same dimension.

It is commonly explained as combining Types 1, 2, and 3:

**Type 6 mnemonic: 1 + 2 + 3 = 6.**

The essential [Kimball Type 6 design](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/type-6/) adds current Type 1 attributes to Type 2 rows and updates them across all rows for the durable entity. The arithmetic is a mnemonic, not an implementation rule.

#### Example

Customer C101 moves from Patna to Bangalore and then Mumbai.

| customer_sk | customer_id | historical_city | current_city | is_current |
| ----------- | ----------- | --------------- | ------------ | ---------- |
| 101         | C101        | Patna           | Mumbai       | False      |
| 102         | C101        | Bangalore       | Mumbai       | False      |
| 103         | C101        | Mumbai          | Mumbai       | True       |

Notice the distinction:

- `historical_city` contains the value applicable to that version.
- `current_city` contains the latest city across every version of that customer.

You may also include a previous-value column when required, but it is not mandatory for supporting historical and current perspectives.

#### Processing a new change

Suppose the customer moves from Mumbai to Delhi.

The pipeline performs three operations:

1. Expire the Mumbai version.
2. Insert a new Delhi version.
3. Update `current_city` to Delhi across every dimension version belonging to C101.

Result:

| customer_sk | historical_city | current_city | is_current |
| ----------- | --------------- | ------------ | ---------- |
| 101         | Patna           | Delhi        | False      |
| 102         | Bangalore       | Delhi        | False      |
| 103         | Mumbai          | Delhi        | False      |
| 104         | Delhi           | Delhi        | True       |

#### Historical reporting

```sql
SELECT
    d.historical_city,
    SUM(f.amount) AS total_sales
FROM fact_orders f
JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
GROUP BY d.historical_city;
```

#### Current-state reporting

```sql
SELECT
    d.current_city,
    SUM(f.amount) AS total_sales
FROM fact_orders f
JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
GROUP BY d.current_city;
```

Both reports use the same fact-to-dimension join.

#### Type 6 reporting demonstration

[data-warehouse-diagram:scd-type6-current-attributes]

Using the three historical orders and the latest move to Delhi described above:

| City | Historical-city classification | Current-city classification |
| --- | --- | --- |
| Patna | ₹10,000 | ₹0 |
| Bangalore | ₹20,000 | ₹0 |
| Mumbai | ₹30,000 | ₹0 |
| Delhi | ₹0 | ₹60,000 |
| Total | ₹60,000 | ₹60,000 |

Both perspectives preserve the same facts and total; they group by different attributes.

#### Advantages

- Supports multiple reporting perspectives.
- Does not require a second dimension join for current classification.
- Existing fact table foreign keys remain valid.
- Simplifies BI queries.

#### Disadvantages

- Every current-value change can require updates to all historical versions.
- Additional columns increase dimension width.
- Historical rows are no longer physically immutable.
- Higher write amplification in distributed storage systems.
- More complex incremental processing.

#### Production consideration

Suppose a customer has accumulated 100 historical versions.

A normal Type 2 change modifies the preceding version and inserts one new version.

A Type 6 change may additionally update all 100 existing versions.

In a large Iceberg or Delta Lake table, this could trigger considerably more data file or delete-file maintenance, depending on the table layout and write strategy.

Type 6 is attractive when simplified and frequent current-state analytics justify that maintenance overhead.

## 10. SCD Type 7 – Dual Dimension Keys

Type 7 supports both historical and current perspectives by storing two dimension references in the fact table:

- A version-specific surrogate key.
- A durable entity key that remains stable across historical versions.

The second key resolves through the current representation of the dimension. This is the [Kimball Type 7 dual-key pattern](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/type-7/).

[data-warehouse-diagram:scd-type7-dual-keys]

#### Dimension table

| customer_sk | durable_customer_id | city      | is_current |
| ----------- | ------------------- | --------- | ---------- |
| 101         | C101                | Patna     | False      |
| 102         | C101                | Bangalore | False      |
| 103         | C101                | Mumbai    | True       |

#### Fact table

| order_id | customer_sk | durable_customer_id | amount  |
| -------- | ----------- | ------------------- | ------- |
| O101     | 101         | C101                | ₹10,000 |
| O102     | 102         | C101                | ₹20,000 |
| O103     | 103         | C101                | ₹30,000 |

For simplicity, C101 is used as the durable key in this example. In enterprise systems, a warehouse-generated durable identifier may be preferable because source-system customer identifiers can change, collide, or be reused.

#### Step 1: Create the current dimension view

```sql
CREATE VIEW dim_customer_current AS
SELECT
    durable_customer_id,
    customer_sk,
    city
FROM dim_customer
WHERE is_current = TRUE;
```

#### Step 2: Historical reporting

```sql
SELECT
    d.city,
    SUM(f.amount) AS total_sales
FROM fact_orders f
JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
GROUP BY d.city;
```

#### Step 3: Current-state reporting

```sql
SELECT
    d.city,
    SUM(f.amount) AS total_sales
FROM fact_orders f
JOIN dim_customer_current d
    ON f.durable_customer_id = d.durable_customer_id
GROUP BY d.city;
```

The historical query returns three cities, while the current-state query attributes all ₹60,000 to Mumbai.

#### What happens when the customer changes again?

When the customer moves to Delhi, insert a new Type 2 version and expire the Mumbai version.

The current view now resolves C101 to Delhi automatically.

There is no need to update the current city across all historical dimension rows, as required in Type 6.

#### Important production mistake

Never join a durable customer key directly to an unrestricted Type 2 dimension.

```sql
-- Incorrect
SELECT SUM(f.amount)
FROM fact_orders f
JOIN dim_customer d
    ON f.durable_customer_id = d.durable_customer_id;
```

Since the customer has three historical versions, every fact matches three dimension rows.

The correct total of ₹60,000 becomes ₹1,80,000.

This is a fan-out join.

The current dimension view must contain no more than one row per durable key. A WHERE is_current filter is not a uniqueness enforcement mechanism; validate or enforce the underlying invariant. Define the treatment of deleted or unresolved entities so that a current-state join does not silently remove their historical facts.

#### Advantages and disadvantages

| Advantages                              | Disadvantages                             |
| --------------------------------------- | ----------------------------------------- |
| Historical and current reporting        | Additional fact table foreign key         |
| Avoids updating all historical versions | More complex semantic model               |
| Efficient dimension change processing   | Additional fact storage                   |
| Flexible analytical perspectives        | Durable key governance required           |
| Existing facts need not change          | Incorrect joins can cause double-counting |

## 11. Practical Differences Between SCD Types 1, 2, and 3

Assume a customer has moved through three cities:

```text
Patna → Bangalore → Mumbai
```

**Type 1 — Overwrite**

| customer_sk | city   |
| ----------- | ------ |
| 101         | Mumbai |

One row. Only the latest city is available.

**Type 2 — Versioning**

| customer_sk | city      | current |
| ----------- | --------- | ------- |
| 101         | Patna     | No      |
| 102         | Bangalore | No      |
| 103         | Mumbai    | Yes     |

Three rows. Each version is independently identifiable.

**Type 3 — Additional column**

| customer_sk | current_city | previous_city |
| ----------- | ------------ | ------------- |
| 101         | Mumbai       | Bangalore     |

One row. A fixed number of historical perspectives is retained.

#### Detailed comparison

| Feature                     | Type 1           | Type 2                      | Type 3                        |
| --------------------------- | ---------------- | --------------------------- | ----------------------------- |
| Change operation            | Update row       | Expire and insert           | Update columns                |
| Complete tracked history    | No               | Yes                         | No                            |
| Physical rows per entity    | One              | Multiple                    | One                           |
| New surrogate key on change | No               | Yes                         | No                            |
| Storage growth              | Low              | Potentially high            | Low                           |
| Historical fact attribution | No               | Yes                         | Limited                       |
| Point-in-time lookup        | No               | Yes                         | Generally no                  |
| ETL complexity              | Low              | Medium–high                 | Low                           |
| Current-state analysis      | Easy             | Filter current version      | Easy                          |
| Previous-state comparison   | No               | Yes                         | Easy                          |
| Typical use case            | Data corrections | Historical business changes | Comparison of selected states |

The most important distinction is not technical but semantic:

**Type 1 corrects or replaces the business description. Type 2 records how the business description evolved. Type 3 supports comparison between a predetermined set of descriptions.**

## 12. When Would You Use a Hybrid SCD Approach?

A hybrid SCD approach combines multiple strategies when a single technique cannot satisfy the analytical requirements efficiently.

#### Scenario 1: Current and historical sales reporting

A company restructures its sales territories.

Management wants to know:

- What was revenue by sales region at the time each sale occurred?
- What would historical revenue look like under today's sales organization?

Type 6 or Type 7 is appropriate.

#### Scenario 2: Rapidly changing customer profiles

A bank has millions of customers whose engagement scores, risk categories, and income bands change frequently.

Type 4 helps control dimension growth.

If current profiling is also required, Type 5 may be appropriate.

#### Scenario 3: Mixed attribute requirements

A customer dimension contains immutable registration information, contact information, and historical risk classifications.

Different strategies can be applied to individual attributes.

#### Scenario 4: Regulatory and management reporting

A financial institution may need to preserve the historical risk classification at loan origination while simultaneously exposing the customer's current risk classification.

A hybrid historical/current dimension supports both.

However, regulatory requirements may demand more than conventional SCD. For example, reconstructing what the institution knew on a particular reporting date can require a bitemporal model and immutable audit records.

#### Type 6 vs. Type 7

| Feature                   | Type 6                        | Type 7                              |
| ------------------------- | ----------------------------- | ----------------------------------- |
| Current attributes        | Copied across historical rows | Resolved through current view       |
| Fact table dimension keys | One                           | Two                                 |
| Dimension update cost     | Potentially high              | Lower for current-state maintenance |
| Additional storage        | Dimension columns             | Fact table keys                     |
| Query simplicity          | Very high                     | Requires correct relationship       |
| Risk of incorrect joins   | Lower                         | Higher if durable key is misused    |
| Historical/current access | Same joined dimension row     | Alternative joins or views          |

For a warehouse with very large fact tables, the additional foreign key required by Type 7 may be significant. Conversely, for a dimension with many historical versions and frequent changes, Type 6's repeated updates can become expensive.

The choice depends on whether the organization prefers additional fact storage or additional dimension maintenance.

## 13. Can Different Attributes Within the Same Dimension Follow Different SCD Strategies?

**Yes. SCD strategies should generally be selected at the attribute level, not blindly applied to the entire dimension.**

This is particularly important in enterprise data modeling.

Consider a banking customer dimension.

| Attribute                    | SCD strategy             | Reason                            |
| ---------------------------- | ------------------------ | --------------------------------- |
| Customer ID                  | Stable business identity | Identifies the customer           |
| Original acquisition channel | Type 0                   | Preserve initial acquisition      |
| Account opening date         | Type 0                   | Original business event           |
| Customer name correction     | Type 1                   | Correct erroneous spelling        |
| Email address                | Type 1                   | Latest contact details            |
| Phone number                 | Type 1                   | Latest contact details            |
| Residential city             | Type 2                   | Historical geographical reporting |
| Customer segment             | Type 2                   | Historical segmentation           |
| KYC status                   | Type 2                   | Historical compliance reporting   |
| Risk classification          | Type 2 or Type 4         | Risk history and change frequency |
| Previous sales region        | Type 3                   | Limited comparison                |
| Engagement profile           | Type 4                   | Rapidly changing attribute group  |
| Current profile reference    | Type 5                   | Latest profile access             |

#### Example of a mixed Type 0, Type 1, and Type 2 dimension

Initial record:

| customer_sk | original_channel | email          | city  | current |
| ----------- | ---------------- | -------------- | ----- | ------- |
| 101         | Website          | old\@email.com | Patna | Yes     |

The following changes arrive:

```text
Acquisition channel: Website → Referral
Email: old@email.com → new@email.com
City: Patna → Bangalore
```

Processing behavior:

| Attribute           | Action                        |
| ------------------- | ----------------------------- |
| Acquisition channel | Ignore the business change    |
| Email               | Overwrite                     |
| City                | Create new historical version |

Final dimension:

| customer_sk | original_channel | email          | city      | current |
| ----------- | ---------------- | -------------- | --------- | ------- |
| 101         | Website          | new\@email.com | Patna     | No      |
| 102         | Website          | new\@email.com | Bangalore | Yes     |

Notice that the Type 1 email attribute was overwritten in both historical versions.

[data-warehouse-diagram:scd-mixed-attributes]

Otherwise, historical fact joins could expose the old email, effectively turning that attribute into a partially historized field.

#### Production implementation

Maintain separate change detection logic for each attribute group.

```python
TYPE_0_COLUMNS = [
    "original_acquisition_channel",
    "original_registration_date",
]

TYPE_1_COLUMNS = ["customer_name", "email", "phone_number"]

TYPE_2_COLUMNS = ["city", "customer_segment", "risk_classification"]

TYPE_3_COLUMNS = ["sales_region"]
```

The processing framework should apply a different action depending on which group changes.

| Incoming change                | Processing action                                |
| ------------------------------ | ------------------------------------------------ |
| Only Type 0 changed            | Ignore or audit                                  |
| Only Type 1 changed            | Update applicable versions                       |
| Only Type 2 changed            | Expire and insert                                |
| Both Type 1 and Type 2 changed | Update Type 1 fields and create a Type 2 version |
| Type 3 changed                 | Shift designated historical column               |
| No tracked attributes changed  | No operation                                     |

This approach prevents unnecessary historical version creation for changes that have no historical analytical value.

## 14. How Do You Choose the Appropriate SCD Type?

The decision should begin with business requirements rather than implementation preferences.

A simplified decision tree. Change frequency, cardinality, historical accuracy, and storage cost can alter the final choice.

#### SCD strategy selection guide

[data-warehouse-diagram:scd-strategy-choice]

| Business requirement | Starting strategy |
| --- | --- |
| Preserve only the original baseline | Type 0 |
| Expose only the latest value or apply a correction | Type 1 |
| Compare a fixed set of previous or alternate values | Type 3 |
| Preserve all captured meaningful historical states | Type 2 |
| Isolate reusable, rapidly changing attribute profiles | Type 4 |
| Add current-profile access to the mini-dimension pattern | Type 5 |
| Historical rows plus directly accessible current attributes | Type 6 |
| Separate historical and current joins through dual fact keys | Type 7 |

Choose at the attribute level and validate the reporting perspective, profile cardinality, change frequency, audit requirements and maintenance cost. No technique can reconstruct changes that the source capture never retained.

## 15. How Would You Implement SCD in a Large-Scale Production Environment?

Consider an enterprise pipeline using PostgreSQL, Debezium, Kafka, Spark, Airflow, Iceberg, and Trino.

#### Reference architecture

[data-warehouse-diagram:scd-platform-architecture]

Airflow can orchestrate batch processing, validation, reconciliation, recovery, and table maintenance across the layers.

### 15.1 Capture changes through CDC

Rather than performing full snapshots of a 100-million-row customer table every day, capture incremental changes using CDC.

Example change event:

```json
{
  "customer_id": "C101",
  "operation": "UPDATE",
  "before": {
    "city": "Patna",
    "segment": "Silver"
  },
  "after": {
    "city": "Bangalore",
    "segment": "Gold"
  },
  "event_timestamp": "2026-01-01T10:30:00Z",
  "source_sequence": 98765432
}
```

Store the original events in an immutable raw layer.

This provides the foundation for replay, backfills, debugging, auditing, disaster recovery, and correcting historical processing errors.

### 15.2 Detect changes using hashes

Comparing dozens or hundreds of dimension attributes individually can become cumbersome.

Generate separate hashes for Type 1 and Type 2 attributes.

```python
from pyspark.sql import functions as F

type1_columns = ["customer_name", "email", "phone_number"]
type2_columns = ["city", "customer_segment", "risk_classification"]

def attribute_hash(columns):
    return F.sha2(
        F.to_json(
            F.struct(*[F.col(c) for c in columns]),
            options={"ignoreNullFields": "false"},
        ),
        256,
    )

df = (
    df
    .withColumn("type1_hash", attribute_hash(type1_columns))
    .withColumn("type2_hash", attribute_hash(type2_columns))
)
```

The pipeline can now classify changes based on the hashes.

| Type 1 hash | Type 2 hash | Action              |
| ----------- | ----------- | ------------------- |
| Same        | Same        | Ignore              |
| Changed     | Same        | Type 1 update       |
| Same        | Changed     | Type 2 version      |
| Changed     | Changed     | Combined processing |

Ensure consistent column ordering, null handling, timestamp normalization, numeric formatting, schema versioning, and serialization before hashing.

A hash should be treated as a change-detection optimization, not a replacement for understanding which business attributes matter.

### 15.3 Handle multiple changes in the same batch

Suppose Kafka contains three customer changes:

| Source sequence | Time     | City      |
| --------------- | -------- | --------- |
| 101             | 10:00 AM | Patna     |
| 102             | 11:00 AM | Bangalore |
| 103             | 12:00 PM | Mumbai    |

A common mistake is:

```python
from pyspark.sql import functions as F
from pyspark.sql.window import Window

# Counterexample when used to keep only the latest row for complete Type 2 history.
window_spec = Window.partitionBy("customer_id").orderBy(
    F.col("event_timestamp").desc()
)
```

followed by retaining only the latest record.

That approach is appropriate for many Type 1 scenarios, but for Type 2 it discards legitimate intermediate historical changes.

Instead, deduplicate identical source events, order changes using reliable source sequencing, identify transitions, and calculate version expiration using the next effective timestamp.

Conceptually:

```sql
SELECT
    customer_id,
    city,
    effective_at AS valid_from,

    LEAD(
        effective_at,
        1,
        TIMESTAMP '9999-12-31 00:00:00'
    ) OVER (
        PARTITION BY customer_id
        ORDER BY effective_at
    ) AS valid_to

FROM customer_state_transitions;
```

The input must already contain properly sequenced state transitions, including the necessary preceding state from the existing dimension. Collapse unchanged consecutive states first. A timestamp-only LEAD model also requires one authoritative state per effective timestamp; resolve ties to a final state first or implement explicit composite timestamp/sequence boundaries with compatible fact ordering. Do not create zero-length timestamp intervals for tied changes.

[data-warehouse-diagram:scd-sequenced-boundaries]

### 15.4 Ensure idempotency

Assume an Airflow job successfully inserts a Type 2 version but crashes before updating its checkpoint.

When the job retries, it must not insert the same version again.

Useful mechanisms include unique source event identifiers, source log sequence numbers, deterministic version identifiers, processed-event tracking, transactional writes, and replay-safe upsert logic.

Idempotency must be designed into the sink. Kafka delivery guarantees alone cannot prevent duplicate dimension versions.

### 15.5 Generate surrogate keys safely

In distributed Spark workloads, avoid generating surrogate keys using:

```text
max_existing_key + row_number
```

when multiple writers can process overlapping workloads. This can generate duplicate keys.

Common alternatives include warehouse-managed sequences, centralized key allocation, distributed unique identifiers, and deterministic hashes over durable identity plus a unique version identifier.

Integer surrogate keys are attractive for fact table compression and join performance. Hash-based keys simplify distributed generation but require careful canonicalization, collision consideration, and potentially wider storage.

### 15.6 Manage deletes

A customer deletion or account closure should not necessarily physically remove the dimension row.

Historical facts may still reference it.

Instead, the pipeline can expire the current record and record a deletion event or create a tombstone version with an attribute such as `is_deleted = TRUE`.

The treatment of current-state views must then be explicitly defined.

Privacy-driven deletion requirements are different: they may require redaction or physical removal of personal information from historical data and retained snapshots.

### 15.7 Optimize storage and performance

For large Type 2 dimensions, avoid partitioning directly by a highly unique `customer_id`, because this can generate excessive partitions and small files.

Depending on the platform and workload, use appropriate clustering, sorting, hash bucketing, data skipping, or partitioning on low-cardinality and commonly filtered fields.

Also consider maintaining a separate current-state serving table, compacting frequently updated Iceberg files, reducing unnecessary updates, and broadcasting small dimensions in Spark only when they fit safely in executor memory.

## 16. How Would You Handle Late-Arriving Dimensions?

A late-arriving dimension occurs when a fact arrives before its corresponding dimension record is available.

#### Example

An order for customer C999 arrives at 10 AM, but the customer master data arrives at 12 PM.

The fact loader cannot find a valid surrogate key.

There are three common approaches.

| Approach        | Behavior                                   | Trade-off                                           |
| --------------- | ------------------------------------------ | --------------------------------------------------- |
| Unknown member  | Assign a reserved key such as -1           | Fact available immediately, later correction needed |
| Inferred member | Create a placeholder for C999              | Retains entity-specific relationship                |
| Defer fact      | Hold the order until the dimension arrives | Delays analytical availability                      |

#### Inferred member example

| customer_sk | customer_id | name    | city    | is_inferred |
| ----------- | ----------- | ------- | ------- | ----------- |
| 5001        | C999        | Unknown | Unknown | True        |

Once the actual customer record arrives, populate the missing attributes.

[data-warehouse-diagram:scd-inferred-resolution]

If the incoming information represents the same logical historical version, the existing surrogate key can be retained.

If the actual dimension history contains multiple historical versions, the affected facts may require a new point-in-time lookup and correction.

This distinction is essential for accurately processing late-arriving historical data.

## 17. How Would You Handle Retroactive SCD Type 2 Changes?

A retroactive change is more complicated than a normal new version.

Suppose the warehouse currently contains:

| customer_sk | city   | valid_from | valid_to   |
| ----------- | ------ | ---------- | ---------- |
| 101         | Patna  | 2024-01-01 | 2025-01-01 |
| 102         | Mumbai | 2025-01-01 | 9999-12-31 |

Later, the source system reports that the customer actually lived in Bangalore from July 2024 until January 2025.

The existing historical interval must be split.

Corrected dimension:

| customer_sk | city      | valid_from | valid_to   |
| ----------- | --------- | ---------- | ---------- |
| 101         | Patna     | 2024-01-01 | 2024-07-01 |
| 103         | Bangalore | 2024-07-01 | 2025-01-01 |
| 102         | Mumbai    | 2025-01-01 | 9999-12-31 |

Notice that surrogate key ordering does not necessarily represent chronological ordering.

[data-warehouse-diagram:scd-retroactive-history]

#### What about existing fact records?

Facts that occurred between July 2024 and January 2025 may currently reference customer_sk 101.

For corrected business-effective reporting, those facts must be re-resolved to customer_sk 103.

The pipeline may need to:

1. Identify the affected customer and time interval.
2. Split the historical dimension version.
3. Generate a new surrogate key.
4. Recalculate affected fact foreign keys.
5. Rebuild affected aggregates.
6. Invalidate stale materialized results.
7. Reconcile corrected business metrics.

Whether existing reports should be restated is a business governance decision, particularly for finance and regulatory reporting.

#### Business time vs. system time

A traditional Type 2 model typically captures business-effective time.

But sometimes an organization must also know when the warehouse learned about a change.

| Time concept            | Meaning                                |
| ----------------------- | -------------------------------------- |
| Business-effective time | When the change actually took effect   |
| System-recorded time    | When the warehouse recorded the change |

A bitemporal dimension maintains both.

[data-warehouse-diagram:scd-bitemporal-clocks]

This supports questions such as:

*What did we believe the customer's risk classification was on December 31, based only on information available on that date?*

A standard Type 2 dimension with retroactively corrected intervals cannot necessarily answer this question.

## 18. How Do You Validate SCD Data Quality?

SCD pipelines should enforce explicit invariants. Otherwise, historical reporting can silently become incorrect.

[data-warehouse-diagram:scd-quality-validation]

### 18.1 Ensure exactly one current record

Assuming each represented customer must have one current version, including any required deletion tombstone:

```sql
SELECT
    customer_id
FROM dim_customer
GROUP BY customer_id
HAVING SUM(
    CASE WHEN is_current THEN 1 ELSE 0 END
) <> 1;
```

Expected result: zero rows.

If the deletion strategy allows deleted entities to have no current record, adjust this rule accordingly.

### 18.2 Detect invalid date intervals

```sql
SELECT *
FROM dim_customer
WHERE valid_from IS NULL
   OR valid_to IS NULL
   OR valid_from >= valid_to;
```

Expected result: zero rows. Also validate non-null business keys, surrogate keys and flags; not every analytical engine enforces the conceptual constraints.

### 18.3 Detect overlapping historical versions

```sql
WITH version_history AS (
    SELECT
        customer_id,
        customer_sk,
        valid_from,
        valid_to,

        MAX(valid_to) OVER (
            PARTITION BY customer_id
            ORDER BY valid_from, customer_sk
            ROWS BETWEEN UNBOUNDED PRECEDING
                 AND 1 PRECEDING
        ) AS previous_max_valid_to

    FROM dim_customer
)

SELECT *
FROM version_history
WHERE previous_max_valid_to > valid_from;
```

Overlapping versions can cause point-in-time lookups to match multiple rows, leading to incorrect surrogate key assignments and double-counting.

### 18.4 Detect historical gaps

```sql
WITH versions AS (
    SELECT
        customer_id,
        valid_to,

        LEAD(valid_from) OVER (
            PARTITION BY customer_id
            ORDER BY valid_from
        ) AS next_valid_from

    FROM dim_customer
)

SELECT *
FROM versions
WHERE valid_to < next_valid_from;
```

Gaps should be investigated when the business model requires continuous customer validity. A gap may be legitimate if the entity becomes inactive and later reappears.

### 18.5 Validate fact foreign keys

```sql
SELECT COUNT(*) AS orphan_facts
FROM fact_orders f
LEFT JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
WHERE d.customer_sk IS NULL;
```

Expected result: zero.

### 18.6 Validate fact point-in-time consistency

```sql
SELECT
    f.order_id,
    f.order_timestamp,
    d.valid_from,
    d.valid_to
FROM fact_orders f
JOIN dim_customer d
    ON f.customer_sk = d.customer_sk
WHERE f.order_timestamp < d.valid_from
   OR f.order_timestamp >= d.valid_to;
```

Expected result: zero for normally resolved facts, excluding explicitly designated unknown or unresolved members where appropriate.

### 18.7 Production monitoring checklist

#### SCD production readiness

1. Surrogate keys are unique
2. At most one current version per durable key
3. Required active entities have a current version
4. No overlapping historical intervals
5. No unexpected validity gaps
6. No orphan fact foreign keys
7. Point-in-time lookups resolve uniquely
8. Repeated CDC events do not create duplicate versions
9. Unchanged records do not generate unnecessary versions
10. Type 1 attributes are consistent across applicable versions
11. Type 0 attributes remain stable
12. Current and historical reports preserve fact-level totals
13. Late-arriving corrections are reconciled
14. Unknown and inferred dimension records are monitored

## 19. Common SCD Implementation Mistakes in Interviews and Production

| Mistake                                                 | Consequence                                        |
| ------------------------------------------------------- | -------------------------------------------------- |
| Applying Type 2 to every attribute                      | Unnecessary dimension growth                       |
| Joining a Type 2 dimension using only the business key  | Fan-out and double-counting                        |
| Using ingestion time instead of business-effective time | Incorrect historical classification                |
| Keeping only the latest CDC event per customer          | Loss of intermediate history                       |
| Using inclusive start and end timestamps                | Multiple matches at version boundaries             |
| Generating a new surrogate key for Type 1 changes       | Unnecessary fact relationship changes              |
| Not handling late-arriving dimensions                   | Missing or incorrect foreign keys                  |
| Expiring and inserting without atomicity                | Inconsistent dimension states                      |
| Treating NULL comparisons incorrectly                   | Missed changes or unnecessary versions             |
| Overwriting historical Type 2 attributes                | Loss of historical accuracy                        |
| Assuming warehouse time travel replaces SCD             | Historical reporting depends on snapshot retention |
| Ignoring concurrent writers                             | Duplicate or overlapping dimension versions        |
| Not reconciling retroactive changes                     | Incorrect historical metrics                       |

#### Can Iceberg or Delta Lake time travel replace SCD Type 2?

Generally, no.

Table-level time travel and dimensional historical versioning address different requirements.

| Feature                   | SCD Type 2                      | Table time travel                    |
| ------------------------- | ------------------------------- | ------------------------------------ |
| Historical representation | Business entity versions        | Physical table snapshots             |
| Time semantics            | Business-effective time         | Table commit or snapshot time        |
| Fact table relationship   | Explicit version-specific key   | No inherent historical relationship  |
| Historical retention      | Defined by business policy      | Defined by snapshot retention        |
| Typical use case          | Historical analytical reporting | Recovery, reproducibility, debugging |

They are complementary capabilities.

[data-warehouse-diagram:scd-row-history-versus-snapshots]

For example, an Iceberg snapshot created today may contain a customer change that was effective six months ago.

The snapshot timestamp represents when the table changed, while the SCD effective timestamp represents when the customer state changed in the business.

## 20. Final Interview Summary

A strong senior-level interview answer would be:

> Slowly Changing Dimensions are dimensional modeling techniques used to manage changes in descriptive business attributes over time. The appropriate SCD strategy depends on historical reporting requirements, attribute change frequency, audit requirements, storage costs, and query patterns.
>
> Type 0 retains the original value, Type 1 overwrites existing values, Type 2 creates historical versions using surrogate keys and effective timestamps, and Type 3 maintains limited historical perspectives through additional columns.
>
> Type 4 separates rapidly changing attributes into mini-dimensions. Type 5 adds a reference to the current mini-dimension profile. Type 6 maintains historical and current attributes within the same versioned dimension, while Type 7 uses dual dimension keys to support historical and current reporting independently.
>
> In an enterprise warehouse, I would select SCD strategies at the attribute level. I would use Type 1 for data corrections and current-only attributes, Type 2 for meaningful historical business changes, and hybrid approaches when the business requires both current and historical analysis.
>
> For production implementation, I would focus on CDC ordering, idempotent processing, surrogate key generation, atomic version updates, effective timestamp management, late-arriving data, point-in-time fact lookups, and validation of historical interval consistency.

The most important principle is that **SCD is not merely an ETL implementation pattern. It is a decision about how the organization defines, preserves, and interprets its business history.**
