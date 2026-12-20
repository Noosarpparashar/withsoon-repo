# What are fact tables and dimension tables? How do you design them?

Fact tables and dimension tables are the fundamental building blocks of dimensional modeling. Together, they organize business data in a way that makes analytical queries easier to write, understand, maintain and optimize.

A well-designed dimensional model should answer three fundamental questions:

- **What happened?** — Fact table.
- **Under what business context did it happen?** — Dimension tables.
- **At what level of detail was it recorded?** — Grain.

Consider an e-commerce company that wants to analyze revenue, sales, customer behavior, product performance and profitability. Instead of querying dozens of normalized transactional tables, it can construct a dimensional model around its sales business process. The worked examples below are independent illustrations with their own key allocations and column names; they are not one shared ledger or a sequential database migration.

## 1. What is a fact table?

A fact table stores measurable business events, activities, transactions or observations at a well-defined level of detail.

Fact tables typically contain foreign keys referencing dimension tables, numerical measures, and sometimes business transaction identifiers.

For example, a sales fact table can represent individual products purchased by customers.

#### Example: Sales fact table

**fact_sales**

| Order ID | Product Key | Customer Key | Date Key | Quantity | Revenue | Cost   |
| -------- | ----------- | ------------ | -------- | -------- | ------- | ------ |
| 1001     | 101         | 501          | 20261201 | 2        | ₹2,000  | ₹1,400 |
| 1001     | 102         | 501          | 20261201 | 1        | ₹500    | ₹300   |
| 1002     | 101         | 502          | 20261202 | 3        | ₹3,000  | ₹2,100 |
| 1003     | 103         | 503          | 20261202 | 1        | ₹5,000  | ₹4,000 |

Each row represents an individual order line item.

The fact table allows the business to calculate total revenue, total quantity sold, total cost, gross profit and other metrics across different dimensions.

#### Fact and dimension relationships

[data-warehouse-diagram:model-star-context]

### 1.1 Components of a fact table

| Component                  | Examples                      | Purpose                      |
| -------------------------- | ----------------------------- | ---------------------------- |
| Foreign keys               | customer_key, product_key     | Connect dimensions           |
| Measures                   | revenue, quantity, cost       | Business calculations        |
| Degenerate dimensions      | order_id, invoice_number      | Transaction identification   |
| Event timestamps           | transaction_timestamp         | Precise event timing         |
| Audit metadata             | ingestion_timestamp, batch_id | Pipeline traceability        |
| Fact identifier (optional) | sales_fact_id                 | Technical row identification |

A fact table does not necessarily require a separate surrogate primary key. Its business uniqueness may be established using a combination such as source system, order ID and order line number.

### 1.2 Types of measures

Measures are classified according to how they can be aggregated.

#### A. Additive measures

Additive measures can be summed across all applicable dimensions.

Examples include revenue, quantity sold, transaction cost and discount amount.

```sql
SELECT
    product_key,
    SUM(revenue) AS total_revenue
FROM fact_sales
GROUP BY product_key;
```

These are generally the easiest measures to work with in analytical systems.

#### B. Semi-additive measures

Semi-additive measures can be summed across some dimensions but not all dimensions.

Examples include bank account balances, inventory levels and outstanding loan balances.

Consider a daily account balance fact table:

| Date  | Account | Closing balance |
| ----- | ------- | --------------- |
| Dec 1 | A101    | ₹10,000         |
| Dec 2 | A101    | ₹12,000         |
| Dec 3 | A101    | ₹15,000         |

Adding the balances across dates gives ₹37,000, which does not represent the actual closing balance.

Depending on the business requirement, the appropriate calculation would be:

- Latest closing balance: ₹15,000.
- Average daily balance: ₹12,333.33.
- Maximum daily balance: ₹15,000.

However, balances can generally be summed across different accounts for the same reporting date, provided currency and other relevant business definitions are consistent.

#### C. Non-additive measures

Non-additive measures cannot be meaningfully summed directly.

Examples include percentages, ratios, profit margins, conversion rates and unit prices.

Consider two products:

| Product | Revenue   | Profit  | Profit margin |
| ------- | --------- | ------- | ------------- |
| Laptop  | ₹1,00,000 | ₹20,000 | 20%           |
| Mouse   | ₹10,000   | ₹4,000  | 40%           |

The overall margin is neither 60% nor the simple average of 30%.

**Overall profit margin = ₹24,000 ÷ ₹1,10,000 × 100 = approximately 21.82%.**

The correct overall profit margin is **21.82%**.

A good design stores the additive components and calculates the ratio at query time. The following query derives profit from revenue minus cost, matching the initial fact example; the separate laptop/mouse values above illustrate the ratio arithmetic. Validate required non-null components and consistent currencies and eligibility before aggregation.

```sql
SELECT
    SUM(revenue - cost) * 100.0 /
    NULLIF(SUM(revenue), 0) AS profit_margin
FROM fact_sales;
```

### 1.3 Types of fact tables

[data-warehouse-diagram:model-fact-patterns]

#### Comparison

| Property            | Transaction      | Periodic snapshot | Accumulating snapshot |
| ------------------- | ---------------- | ----------------- | --------------------- |
| Grain               | Individual event | Entity per period | Process instance      |
| Loading pattern     | Mostly insert    | Periodic insert   | Insert and update     |
| Data volume         | Often high       | Predictable       | Usually lower         |
| Historical analysis | Event history    | State history     | Milestone analysis    |
| Example             | Payment          | Daily balance     | Loan lifecycle        |

An enterprise warehouse commonly uses all three measurable fact table types, even within the same business domain.

## 2. What is a dimension table?

A dimension table stores descriptive business attributes that provide context to facts.

Dimensions answer questions such as:

- Who performed the transaction?
- What product was purchased?
- When did the transaction happen?
- Where did it happen?
- Through which channel did it happen?

#### Example: Product dimension

**dim_product**

| Product Key | Product ID | Product Name | Category    | Brand   |
| ----------- | ---------- | ------------ | ----------- | ------- |
| 101         | P001       | Smartphone   | Electronics | Samsung |
| 102         | P002       | USB Cable    | Accessories | Sony    |
| 103         | P003       | Television   | Electronics | LG      |

#### Example: Customer dimension

**dim_customer**

| Customer Key | Customer ID | Customer Name | City      | Segment  |
| ------------ | ----------- | ------------- | --------- | -------- |
| 501          | C001        | Rahul         | Delhi     | Premium  |
| 502          | C002        | Aman          | Mumbai    | Standard |
| 503          | C003        | Priya         | Bengaluru | Premium  |

Dimensions typically contain descriptive attributes, business hierarchies, surrogate keys, natural keys and historical tracking information.

For example, to calculate revenue by product category:

```sql
SELECT
    p.category,
    SUM(f.revenue) AS total_revenue
FROM fact_sales f
JOIN dim_product p
    ON f.product_key = p.product_key
GROUP BY p.category;
```

The fact table provides the numerical value, while the dimension provides the grouping and filtering context.

### 2.1 Surrogate keys versus natural keys

A natural key originates from the business or source system. A surrogate key is generated by the warehouse.

| Property                 | Natural key             | Surrogate key           |
| ------------------------ | ----------------------- | ----------------------- |
| Example                  | CUST_1001               | 501                     |
| Generated by             | Source system           | Data warehouse          |
| Business meaning         | Usually present         | None                    |
| Stability                | May change or be reused | Controlled by warehouse |
| Historical versions      | May repeat              | Uniquely identifiable   |
| Multi-source integration | Potential collisions    | Easier to manage        |

Surrogate keys are particularly useful for implementing Slowly Changing Dimensions (SCDs).

#### Example: SCD Type 2

A customer moves from Delhi to Mumbai.

| Customer Key | Customer ID | City   | Valid From | Valid To   | Current |
| ------------ | ----------- | ------ | ---------- | ---------- | ------- |
| 501          | C001        | Delhi  | 2024-01-01 | 2026-06-01 | False   |
| 901          | C001        | Mumbai | 2026-06-01 | 9999-12-31 | True    |

The date ranges above use an exclusive end-date convention.

Historical sales reference customer key `501`, while subsequent sales reference customer key `901`.

This enables accurate historical reporting without overwriting the customer's previous location.

### 2.2 Common types of dimensions

| Dimension type            | Description                                              | Example                   |
| ------------------------- | -------------------------------------------------------- | ------------------------- |
| Conformed dimension       | Shared consistently across fact tables                   | Customer                  |
| Role-playing dimension    | Same dimension used in different roles                   | Order date, shipping date |
| Slowly changing dimension | Tracks changes to descriptive attributes                 | Customer address          |
| Degenerate dimension      | Business identifier stored directly in fact              | Order number              |
| Junk dimension            | Combines related low-cardinality flags                   | Gift flag, priority flag  |
| Mini-dimension            | Separates frequently changing attributes                 | Customer risk profile     |
| Outrigger dimension       | Dimension referencing another dimension                  | Geography                 |
| Inferred dimension        | Placeholder for an entity whose details have not arrived | Late-arriving customer    |

Conformed dimensions are particularly important in enterprise warehouses because they allow different business processes to be analyzed using consistent definitions.

For example, the same customer dimension can be shared by sales, payments, returns and loan fact tables.

## 3. Fact tables vs dimension tables

| Characteristic      | Fact table                             | Dimension table                    |
| ------------------- | -------------------------------------- | ---------------------------------- |
| Purpose             | Store business events and measurements | Store descriptive business context |
| Data                | Mostly measures and keys               | Mostly descriptive attributes      |
| Table size          | Generally large                        | Generally smaller                  |
| Number of rows      | Millions to trillions                  | Hundreds to millions or more       |
| Number of columns   | Often relatively narrow                | Often wide                         |
| Keys                | Foreign keys and business identifiers  | Primary surrogate key              |
| Aggregation         | SUM, COUNT, AVG                        | GROUP BY, filtering                |
| Loading frequency   | Frequently                             | Based on entity changes            |
| Historical tracking | Events and snapshots                   | Slowly changing dimensions         |
| Growth              | Generally rapid                        | Usually comparatively slow         |
| Example             | Sales transactions                     | Customer details                   |

A fact table can contain descriptive identifiers, and a dimension table can contain numerical attributes such as customer age, product weight or credit limit.

**The distinction is based on the business purpose of the data, not simply its data type.**

## 4. What is the grain of a fact table?

Grain defines exactly what one row in a fact table represents.

It is the fundamental [business grain contract](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/grain/) of the table. Every measure and directly attached dimension must be consistent with that contract.

### 4.1 Examples of different grains

Consider an e-commerce system.

[data-warehouse-diagram:model-grain-levels]

| Fact table           | Grain                                      |
| -------------------- | ------------------------------------------ |
| fact_order           | One row per order                          |
| fact_order_item      | One row per order line item                |
| fact_payment         | One row per payment transaction            |
| fact_shipment        | One row per shipment                       |
| fact_daily_inventory | One row per product, warehouse and day     |
| fact_monthly_sales   | One row per product, store and month       |
| fact_loan_balance    | One row per loan account per reporting day |
| fact_clickstream     | One row per user interaction event         |

### 4.2 Example: Order grain vs order-item grain

Consider order `1001`, containing three products.

**Order-level fact table**

| Order ID | Customer | Total amount |
| -------- | -------- | ------------ |
| 1001     | Rahul    | ₹70,000      |

**Order-item-level fact table**

| Order ID | Line ID | Product  | Amount  |
| -------- | ------- | -------- | ------- |
| 1001     | 1       | Laptop   | ₹60,000 |
| 1001     | 2       | Keyboard | ₹7,000  |
| 1001     | 3       | Mouse    | ₹3,000  |

Both tables represent the same order, but at different levels of granularity.

The order-level fact supports order analysis. The order-item-level fact supports product-level analysis and can also be aggregated to the order level.

However, the reverse is not possible. An order-level table cannot reconstruct individual product amounts without additional information.

### 4.3 Atomic grain vs aggregate grain

**Atomic grain** is the lowest meaningful level of detail captured by a business process.

**Aggregate grain** contains data summarized across one or more dimensions.

| Property                  | Atomic grain                | Aggregate grain       |
| ------------------------- | --------------------------- | --------------------- |
| Data volume               | High                        | Lower                 |
| Query flexibility         | High                        | Limited               |
| Storage requirement       | Higher                      | Lower                 |
| Summary query performance | May require more processing | Generally faster      |
| Drill-down capability     | High                        | Limited               |
| Information loss          | Minimal                     | Possible              |
| Example                   | Individual sale             | Monthly product sales |

In modern warehouses, I would generally preserve atomic facts and create aggregate tables or materialized views for frequently executed queries.

[data-warehouse-diagram:model-atomic-aggregates]

This architecture preserves analytical flexibility while improving dashboard performance.

## 5. Why must grain be defined before selecting measures and dimensions?

Grain determines:

- Which dimensions can be associated with a record.
- Which measures are valid for that record.
- How records can be aggregated.
- How uniqueness and deduplication should work.
- How the ETL pipeline should process inserts and updates.
- Which business questions can be answered accurately.

Without grain, the model has no consistent semantic foundation.

### 5.1 Grain determines valid dimensions

Suppose the grain is:

**One row per order.**

The following dimensions may be valid:

| Dimension      | Valid?       | Reason                                    |
| -------------- | ------------ | ----------------------------------------- |
| Customer       | Yes          | One purchasing customer per order         |
| Order date     | Yes          | One order date                            |
| Sales channel  | Yes          | One originating channel                   |
| Product        | Generally no | One order can contain multiple products   |
| Payment method | Conditional  | An order may use multiple payment methods |
| Shipment       | Generally no | An order may have multiple shipments      |

If the grain changes to one row per order line, product becomes a valid direct dimension.

A dimension should generally have one unambiguous value for each fact row. Multivalued dimensions require special modeling.

### 5.2 Grain determines valid measures

Suppose the grain is one row per order line.

| Measure                   | Valid at order-line grain?         |
| ------------------------- | ---------------------------------- |
| Product quantity          | Yes                                |
| Line revenue              | Yes                                |
| Line discount             | Yes                                |
| Line cost                 | Yes                                |
| Total order amount        | No, unless appropriately allocated |
| Order shipping charge     | No, unless appropriately allocated |
| Customer lifetime revenue | No                                 |
| Monthly store revenue     | No                                 |

Customer lifetime revenue may be a useful metric, but it is not a measurement of an individual order line.

It should be calculated from historical facts or maintained in a separate aggregate table.

### 5.3 Grain determines uniqueness

For an order-line fact table:

```text
(source_system, order_id, order_line_id)
```

This combination may uniquely identify a business event.

For a daily inventory snapshot:

```text
(snapshot_date, warehouse_key, product_key)
```

For a daily loan balance:

```text
(snapshot_date, loan_account_key)
```

However, grain is not simply a primary key definition. It is the business meaning behind that uniqueness.

Two tables may have similar keys while representing entirely different business processes.

### 5.4 Grain determines loading behavior

| Grain                         | Typical ingestion behavior               |
| ----------------------------- | ---------------------------------------- |
| One row per immutable event   | Append with deduplication                |
| One row per order line        | Insert or update based on source changes |
| One row per account per day   | Periodic snapshot                        |
| One row per loan application  | Update as milestones occur               |
| One row per product per month | Incremental aggregation or recomputation |

If grain is unclear, even a technically reliable CDC or batch pipeline can produce incorrect analytical data.

**Exactly-once processing does not guarantee correct business grain.**

## 6. How do you design fact tables and dimension tables?

The [Kimball four-step design process](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/four-4-step-design-process/) selects the business process, declares the grain, identifies dimensions and identifies facts.

[data-warehouse-diagram:model-four-decisions]

### 6.1 Step 1: Identify the business process

Do not begin by copying source tables directly into a star schema.

Begin with the business processes and analytical requirements.

For an e-commerce company, business processes could include:

- Order placement
- Payment processing
- Product shipment
- Product returns
- Inventory management
- Customer support

Each process may require its own fact table because it represents a different measurement event.

| Business process | Fact table              |
| ---------------- | ----------------------- |
| Sales            | fact_sales              |
| Payments         | fact_payment            |
| Returns          | fact_return             |
| Shipments        | fact_shipment           |
| Inventory        | fact_inventory_snapshot |

### 6.2 Step 2: Define the grain

For the sales process:

> One row represents one order line item from a particular source system.

Document whether the row represents an original order, its latest state, a completed sale or an individual change event.

For example, if an order line is updated five times, should the warehouse contain one updated row or five change events?

The answer depends on the declared business process and grain.

### 6.3 Step 3: Identify dimensions

Determine the context available for each order line.

| Dimension     | Business context        |
| ------------- | ----------------------- |
| dim_customer  | Who purchased?          |
| dim_product   | What was purchased?     |
| dim_date      | When was it purchased?  |
| dim_store     | Where was it purchased? |
| dim_channel   | Through which channel?  |
| dim_promotion | Under which promotion?  |
| dim_currency  | In which currency?      |

A dimension should only be attached directly if it is compatible with the grain.

### 6.4 Step 4: Identify measures

| Measure         | Definition                              |
| --------------- | --------------------------------------- |
| quantity        | Units purchased                         |
| gross_amount    | Quantity × unit selling price           |
| discount_amount | Discount attributable to the order line |
| net_amount      | Gross amount − discount                 |
| cost_amount     | Cost attributable to the order line     |
| gross_profit    | Net amount − cost amount                |
| tax_amount      | Tax attributable to the order line      |

Metric definitions should be agreed upon with business stakeholders.

For example, finance may define revenue differently from the sales team due to revenue recognition, taxes, cancellations or returns.

These differences must be resolved or exposed as explicitly different metrics.

### 6.5 Step 5: Design the dimension tables

Example logical SQL design:

```sql
CREATE TABLE dim_customer (
    customer_key       BIGINT PRIMARY KEY,
    source_system      VARCHAR(50) NOT NULL,
    customer_id        VARCHAR(100) NOT NULL,
    customer_name      VARCHAR(200),
    city               VARCHAR(100),
    state              VARCHAR(100),
    country            VARCHAR(100),
    customer_segment   VARCHAR(50),
    effective_from     TIMESTAMP NOT NULL,
    effective_to       TIMESTAMP NOT NULL,
    is_current         BOOLEAN NOT NULL,
    created_at         TIMESTAMP,
    updated_at         TIMESTAMP
);
```

This dimension supports SCD Type 2 historical tracking.

```sql
CREATE TABLE dim_product (
    product_key       BIGINT PRIMARY KEY,
    source_system     VARCHAR(50) NOT NULL,
    product_id        VARCHAR(100) NOT NULL,
    product_name      VARCHAR(200),
    category          VARCHAR(100),
    subcategory       VARCHAR(100),
    brand             VARCHAR(100),
    effective_from    TIMESTAMP NOT NULL,
    effective_to      TIMESTAMP NOT NULL,
    is_current        BOOLEAN NOT NULL
);
```

The dimension design should account for attribute history, source-system integration, business hierarchies, data security and unknown members.

### 6.6 Step 6: Design the fact table

```sql
CREATE TABLE fact_sales (
    source_system       VARCHAR(50) NOT NULL,
    order_id            VARCHAR(100) NOT NULL,
    order_line_id       VARCHAR(100) NOT NULL,

    customer_key        BIGINT NOT NULL,
    product_key         BIGINT NOT NULL,
    store_key           BIGINT NOT NULL,
    order_date_key      INT NOT NULL,

    quantity            INT,
    gross_amount        DECIMAL(18, 2),
    discount_amount     DECIMAL(18, 2),
    net_amount          DECIMAL(18, 2),
    cost_amount         DECIMAL(18, 2),
    tax_amount          DECIMAL(18, 2),

    transaction_ts      TIMESTAMP,
    source_updated_at   TIMESTAMP,
    ingestion_ts        TIMESTAMP,
    batch_id            VARCHAR(100),

    PRIMARY KEY (
        source_system,
        order_id,
        order_line_id
    ),

    FOREIGN KEY (customer_key)
        REFERENCES dim_customer(customer_key),

    FOREIGN KEY (product_key)
        REFERENCES dim_product(product_key)
);
```

This is illustrative logical SQL. Constraint enforcement, timestamp semantics, physical optimization and supported DDL vary between Redshift, Snowflake, BigQuery and lakehouse formats. The sample includes a subset of the candidate dimensions. If measures span currencies, retain the currency context and approved reporting-currency treatment; multivalued promotions need an explicit bridge or allocation model.

### 6.7 Step 7: Design the ETL pipeline

[data-warehouse-diagram:model-dimension-fact-loading]

The dimension data required by a fact should normally be available before resolving the fact's dimension keys.

#### Historical dimension lookup

For SCD Type 2 dimensions, do not simply join incoming facts to the current dimension version.

Incorrect:

```sql
SELECT s.*, d.customer_key
FROM staging_sales s
JOIN dim_customer d
    ON s.customer_id = d.customer_id
WHERE d.is_current = TRUE;
```

This incorrectly assigns historical transactions to the customer's latest version.

Correct:

```sql
SELECT
    s.*,
    d.customer_key
FROM staging_sales s
LEFT JOIN dim_customer d
    ON s.source_system = d.source_system
    AND s.customer_id = d.customer_id
    AND s.transaction_ts >= d.effective_from
    AND s.transaction_ts < d.effective_to;
```

This resolves the dimension version that was effective when the transaction occurred. The left join preserves unmatched staging rows; route unresolved or invalid relationships through a special member, inferred member or quarantine policy rather than silently discarding them. Retain the original source identity and event time for later repair, and require exactly one applicable version for each resolved relationship.

The design must ensure that effective-time intervals do not overlap for the same business entity.

## 7. Can a fact table exist without numerical measures?

Yes. Such a table is called a **factless fact table**.

The occurrence of an event or existence of a relationship is itself the information being captured.

There are two common categories.

### 7.1 Event-based factless fact tables

Consider a university that wants to track student attendance.

**fact_student_attendance**

| Student Key | Course Key | Date Key |
| ----------- | ---------- | -------- |
| 101         | 201        | 20261201 |
| 102         | 201        | 20261201 |
| 101         | 202        | 20261202 |
| 103         | 201        | 20261202 |

Assume each course has at most one attendance-tracked session per day.

Grain:

**One row per student attending a course on a particular day.**

There are no explicit numerical measures.

However, the number of attendance events can be calculated using `COUNT(*)`.

```sql
SELECT
    student_key,
    COUNT(*) AS attendance_count
FROM fact_student_attendance
GROUP BY student_key;
```

Other examples include website visits, employee training participation, customer registrations, insurance eligibility events and patient appointments.

If multiple visits or sessions can occur for the same dimensional combination, the grain must include a session or event identifier.

### 7.2 Coverage-based factless fact tables

Coverage tables describe relationships or events that could potentially occur.

For example, a retailer wants to identify products that were available in stores but were not sold.

**fact_product_availability**

| Product Key | Store Key | Date Key |
| ----------- | --------- | -------- |
| 101         | 501       | 20261201 |
| 102         | 501       | 20261201 |
| 103         | 501       | 20261201 |
| 104         | 501       | 20261201 |

**fact_sales**

| Product Key | Store Key | Date Key | Revenue |
| ----------- | --------- | -------- | ------- |
| 101         | 501       | 20261201 | ₹5,000  |
| 103         | 501       | 20261201 | ₹8,000  |

We can identify available products without sales using an anti-join.

```sql
SELECT
    a.product_key,
    a.store_key,
    a.date_key
FROM fact_product_availability a
WHERE NOT EXISTS (
    SELECT 1
    FROM fact_sales s
    WHERE s.product_key = a.product_key
      AND s.store_key = a.store_key
      AND s.order_date_key = a.date_key
);
```

Result:

| Product Key | Store Key | Date Key |
| ----------- | --------- | -------- |
| 102         | 501       | 20261201 |
| 104         | 501       | 20261201 |

This design can answer questions such as which eligible customers did not use a promotion, which enrolled students did not attend class and which assigned employees did not complete mandatory training.

[Factless fact tables](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/factless-fact-table/) represent activity or coverage without an explicit numeric measure.

[data-warehouse-diagram:model-factless-coverage]

Only infer non-occurrence after the expected population, observation period and ingestion completeness are validated. A sale that has not arrived yet is not evidence that an available product was unsold.

## 8. What happens when different grains are mixed in the same fact table?

Mixing grains is one of the most dangerous mistakes in data warehouse design.

It leads to double counting, incorrect aggregation, ambiguous dimension relationships, inconsistent KPIs and misleading business reports.

### 8.1 Example: Mixing order-level and order-line-level measures

Consider an order with three products and a total shipping charge of ₹300.

**Incorrect fact table**

| Order ID | Product  | Line amount | Order shipping charge |
| -------- | -------- | ----------- | --------------------- |
| 1001     | Laptop   | ₹60,000     | ₹300                  |
| 1001     | Keyboard | ₹7,000      | ₹300                  |
| 1001     | Mouse    | ₹3,000      | ₹300                  |

The line amount is at order-line grain, whereas shipping charge is at order grain.

A standard analytical query:

```sql
SELECT
    SUM(line_amount) AS total_revenue,
    SUM(shipping_charge) AS shipping_charge
FROM fact_sales;
```

Returns:

[data-warehouse-diagram:model-mixed-grain-shipping]

The problem becomes increasingly severe when individual orders contain dozens or hundreds of products.

### 8.2 Solution 1: Separate fact tables

Maintain order-level and order-line-level facts separately.

**fact_order**

| Order ID | Total amount | Shipping charge |
| -------- | ------------ | --------------- |
| 1001     | ₹70,000      | ₹300            |

**fact_order_line**

| Order ID | Line ID | Product  | Amount  |
| -------- | ------- | -------- | ------- |
| 1001     | 1       | Laptop   | ₹60,000 |
| 1001     | 2       | Keyboard | ₹7,000  |
| 1001     | 3       | Mouse    | ₹3,000  |

Order-level shipping charges are stored once, independently of the number of order lines.

This is generally the safest approach when the business needs both grains.

### 8.3 Solution 2: Allocate higher-grain measures to lower-grain records

Sometimes the business needs to calculate profitability at the product level, including allocated shipping expenses.

Shipping charges could be allocated according to the revenue contribution of each product.

**Allocated shipping for a line = Eligible line revenue ÷ Total eligible order revenue × Order shipping charge.**

[data-warehouse-diagram:model-shipping-allocation]

For a ₹300 shipping charge using revenue-based allocation:

| Product   | Revenue     | Allocated shipping |
| --------- | ----------- | ------------------ |
| Laptop    | ₹60,000     | ₹257.14            |
| Keyboard  | ₹7,000      | ₹30.00             |
| Mouse     | ₹3,000      | ₹12.86             |
| **Total** | **₹70,000** | **₹300.00**        |

The allocated shipping charge is now compatible with order-line grain.

Possible allocation strategies include allocation by revenue, quantity, weight, volume, equal distribution or business-defined rules.

The chosen rule must be documented, particularly when it affects financial reporting. Handle zero denominators, negative transactions, refunds and rounding differences explicitly. Retain the rule version and relevant order/item revision. Assign any currency-rounding residual deterministically under the approved rule and reconcile allocated amounts exactly to the order charge. Actual source attribution is preferable where it exists.

### 8.4 Why not use SUM(DISTINCT)?

Some developers attempt to solve duplication using:

```sql
SUM(DISTINCT shipping_charge)
```

This is incorrect as a general solution.

Consider two orders, both with a shipping charge of ₹300.

`SUM(DISTINCT shipping_charge)` returns ₹300 rather than ₹600.

Similarly, arbitrarily using `MAX()`, `MIN()` or deduplication can conceal the modeling problem without solving it.

The correct approach is to preserve grain or aggregate records using their actual business identifiers.

## 9. How do you handle many-to-many relationships?

In a traditional star schema, each fact row usually references a single member of each directly related dimension.

However, real-world business relationships are not always that simple.

Examples:

| Entity            | Many-to-many relationship      |
| ----------------- | ------------------------------ |
| Bank account      | Multiple account holders       |
| Patient visit     | Multiple diagnoses             |
| Sales transaction | Multiple sales representatives |
| Product           | Multiple categories            |
| Loan              | Multiple borrowers             |
| Customer          | Multiple organizations         |
| Order line        | Multiple promotions            |

A common solution is a [multivalued-dimension bridge](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/multivalued-dimension-bridge-table/).

### 9.1 Example: Joint bank accounts

Suppose a bank has two accounts:

**fact_account_balance**

| Account Key | Date  | Balance   |
| ----------- | ----- | --------- |
| 101         | Dec 1 | ₹1,00,000 |
| 102         | Dec 1 | ₹60,000   |

Account `101` is jointly owned by Rahul and Priya.

Account `102` is owned only by Rahul.

**dim_customer**

| Customer Key | Name  |
| ------------ | ----- |
| 501          | Rahul |
| 502          | Priya |

A customer may own multiple accounts, and an account may have multiple customers.

This is a many-to-many relationship. The displayed Date column in fact_account_balance is snapshot_date, a DATE column in the SQL examples. Sections 9.1–9.3 use a standalone 60:40 ownership snapshot for December 1, 2026; the changing relationship history in Section 9.4 is a separate scenario.

#### Bridge table design

**bridge_account_customer**

| Account Key | Customer Key | Ownership weight |
| ----------- | ------------ | ---------------- |
| 101         | 501          | 0.60             |
| 101         | 502          | 0.40             |
| 102         | 501          | 1.00             |

### 9.2 The double-counting problem

Consider this query:

```sql
SELECT
    c.customer_name,
    SUM(f.balance) AS total_balance
FROM fact_account_balance f
JOIN bridge_account_customer b
    ON f.account_key = b.account_key
JOIN dim_customer c
    ON b.customer_key = c.customer_key
WHERE f.snapshot_date = DATE '2026-12-01'
GROUP BY c.customer_name;
```

For a single reporting date, it returns:

| Customer | Associated account balance |
| -------- | -------------------------- |
| Rahul    | ₹1,60,000                  |
| Priya    | ₹1,00,000                  |
| **Sum**  | **₹2,60,000**              |

But the actual combined account balance is only ₹1,60,000.

This query can be valid if the requirement is to show the full balance of every account associated with each customer. However, the resulting customer-level values cannot be summed to calculate the bank's total balance.

### 9.3 Weighted bridge table solution

If the requirement is to report allocated ownership balances, multiply the measure by the allocation weight.

```sql
SELECT
    c.customer_name,
    SUM(f.balance * b.ownership_weight)
        AS allocated_balance
FROM fact_account_balance f
JOIN bridge_account_customer b
    ON f.account_key = b.account_key
JOIN dim_customer c
    ON b.customer_key = c.customer_key
WHERE f.snapshot_date = DATE '2026-12-01'
GROUP BY c.customer_name;
```

Result:

#### Allocated account balances

[data-warehouse-diagram:model-bridge-ownership]

| Customer | Allocated balance |
| --- | --- |
| Rahul | ₹1,20,000 |
| Priya | ₹40,000 |
| Total | ₹1,60,000 |

Allocated balances reconcile with the original account balances.

Weights should reflect an actual business-approved allocation rule. Joint ownership does not automatically imply equal financial ownership.

### 9.4 Handling historical many-to-many relationships

Suppose Rahul and Priya initially own an account in a 60:40 ratio, but their ownership changes to 50:50 after July.

The bridge table must maintain historical relationships.

```sql
CREATE TABLE bridge_account_customer (
    account_key        BIGINT NOT NULL,
    customer_key       BIGINT NOT NULL,
    ownership_weight   DECIMAL(12, 10),
    effective_from     DATE NOT NULL,
    effective_to       DATE NOT NULL,

    PRIMARY KEY (
        account_key,
        customer_key,
        effective_from
    )
);
```

Example:

| Account | Customer | Weight | Valid from | Valid to   |
| ------- | -------- | ------ | ---------- | ---------- |
| 101     | Rahul    | 0.60   | 2026-01-01 | 2026-07-01 |
| 101     | Priya    | 0.40   | 2026-01-01 | 2026-07-01 |
| 101     | Rahul    | 0.50   | 2026-07-01 | 9999-12-31 |
| 101     | Priya    | 0.50   | 2026-07-01 | 9999-12-31 |

Historical reporting must use the appropriate bridge version.

[data-warehouse-diagram:model-historical-bridge]

This changed-ownership example uses 60:40 before July 1 and 50:50 from July 1 onward. Applying its later schedule to December would give different holder allocations from the standalone 60:40 example above.

```sql
SELECT
    f.snapshot_date,
    b.customer_key,
    SUM(f.balance * b.ownership_weight)
        AS allocated_balance
FROM fact_account_balance f
JOIN bridge_account_customer b
    ON f.account_key = b.account_key
    AND f.snapshot_date >= b.effective_from
    AND f.snapshot_date < b.effective_to
GROUP BY
    f.snapshot_date,
    b.customer_key;
```

This prevents present-day ownership rules from incorrectly changing historical financial reports. If account or customer keys identify Type 2 versions, their effective intervals must also cover the snapshot. Enforce unique relationship versions and validate non-null, permitted individual weights and required totals per active account/time slice. Balances remain semi-additive across time; this query groups by snapshot_date rather than summing all dates into one account balance.

### 9.5 Group-based bridge tables

Consider a healthcare warehouse where a patient visit can have multiple diagnoses.

**fact_patient_visit**

| Visit ID | Patient Key | Diagnosis Group Key | Treatment cost |
| -------- | ----------- | ------------------- | -------------- |
| V001     | 101         | 701                 | ₹10,000        |
| V002     | 102         | 702                 | ₹15,000        |

**bridge_diagnosis_group**

| Group Key | Diagnosis Key |
| --------- | ------------- |
| 701       | 201           |
| 701       | 202           |
| 702       | 201           |
| 702       | 203           |

**dim_diagnosis**

| Diagnosis Key | Diagnosis    |
| ------------- | ------------ |
| 201           | Diabetes     |
| 202           | Hypertension |
| 203           | Asthma       |

[data-warehouse-diagram:model-diagnosis-group-bridge]

This preserves the original patient-visit grain while supporting multiple diagnoses.

Identical diagnosis combinations can reuse a group key. Canonicalize and deduplicate the member set when allocating the group, keep its meaning immutable, and coordinate concurrent group creation.

However, summing treatment costs by diagnosis may duplicate the same visit's treatment cost. The semantic layer must distinguish diagnosis-associated cost from allocated diagnosis cost.

### 9.6 Alternative approaches to bridge tables

| Approach                     | When to use                                | Limitation                          |
| ---------------------------- | ------------------------------------------ | ----------------------------------- |
| Weighted bridge table        | Measures must be allocated                 | Requires valid allocation rules     |
| Unweighted bridge table      | Relationship analysis or filtering         | Aggregation may double-count        |
| Factless fact table          | Relationship is itself a business process  | Does not directly allocate measures |
| Separate detailed fact table | Measures exist at the finer grain          | Additional storage and processing   |
| Primary dimension member     | Business identifies a dominant member      | Loses secondary associations        |
| Array or nested structure    | Suitable platform-specific access patterns | Expansion can duplicate measures    |

A bridge table is not necessarily the right solution in every case. If individual measurements already exist for each relationship, a separate fact table at that finer grain may be more appropriate.

## 10. How do you join fact tables having different grains?

Consider an enterprise with sales and returns.

**fact_sales**

| Product | Sales revenue |
| ------- | ------------- |
| Laptop  | ₹60,000       |
| Laptop  | ₹40,000       |

**fact_returns**

| Product | Return amount |
| ------- | ------------- |
| Laptop  | ₹5,000        |
| Laptop  | ₹2,000        |

Directly joining these tables by product creates four rows.

Two sales rows × two return rows = four joined rows.

| Metric        | Correct value | Incorrect joined value |
| ------------- | ------------- | ---------------------- |
| Sales revenue | ₹1,00,000     | ₹2,00,000              |
| Return amount | ₹7,000        | ₹14,000                |
| Net revenue   | ₹93,000       | ₹1,86,000              |

This is called a **join fan-out problem**.

#### Correct approach: Aggregate separately, then join

```sql
WITH sales AS (
    SELECT
        product_key,
        SUM(net_amount) AS sales_revenue
    FROM fact_sales
    GROUP BY product_key
),
returns AS (
    SELECT
        product_key,
        SUM(return_amount) AS return_amount
    FROM fact_returns
    GROUP BY product_key
)
SELECT
    COALESCE(s.product_key, r.product_key)
        AS product_key,

    COALESCE(s.sales_revenue, 0)
        AS sales_revenue,

    COALESCE(r.return_amount, 0)
        AS return_amount,

    COALESCE(s.sales_revenue, 0)
        - COALESCE(r.return_amount, 0)
        AS net_revenue

FROM sales s
FULL OUTER JOIN returns r
    ON s.product_key = r.product_key;
```

Both tables are independently aggregated to a common product grain before joining.

[data-warehouse-diagram:model-sales-returns-drill-across]

Require compatible product classification, currency, eligible transaction states and input completeness. If the source facts hold different historical product versions, resolve them to the intended shared reporting identity first. The sample sales-minus-returns result assumes net_amount has not already subtracted those same returns, and it is not automatically accounting-recognized revenue.

This technique is also called **drill-across** or multipass SQL.

For time-based reporting, you must also align date grain and business semantics. Sales booked in December minus returns processed in December is not necessarily the same metric as net revenue from December's original sales.

## 11. Production considerations

### 11.1 Handling late-arriving dimensions

Suppose a sales transaction arrives with `customer_id = C101`, but the customer dimension has not yet been populated.

Possible solutions:

| Strategy                   | Advantage                    | Disadvantage                           |
| -------------------------- | ---------------------------- | -------------------------------------- |
| Reject or quarantine fact  | Maintains strict integrity   | Delays reporting                       |
| Unknown dimension member   | Fact available immediately   | Temporary loss of descriptive context  |
| Inferred dimension member  | Preserves customer identity  | Additional dimension maintenance       |
| Retry dimension resolution | May resolve transient delays | Adds latency and processing complexity |

A common solution is to reserve special dimension members.

| Customer Key | Meaning              |
| ------------ | -------------------- |
| -1           | Unknown              |
| -2           | Not applicable       |
| -3           | Invalid source value |

These values are illustrative conventions rather than mandatory standards.

When the actual dimension arrives, affected fact references may be corrected. With inferred members, the placeholder can often be populated while retaining its surrogate key, subject to historical modeling requirements.

### 11.2 Handling late-arriving facts

Suppose a transaction occurred on December 1 but arrived on December 8.

The warehouse should distinguish:

- Event timestamp: December 1.
- Ingestion timestamp: December 8.
- Dimension version: effective on December 1.
- Business reporting date: December 1.

The pipeline may need to reopen historical partitions, refresh affected aggregates and reconcile previously published metrics.

Using ingestion date as the business reporting date would misrepresent the transaction.

### 11.3 Idempotency and deduplication

A pipeline retry must not create additional copies of the same business event.

For CDC-based ingestion, staging data can be deduplicated using a source sequence, log position or event version.

```sql
WITH ranked AS (
    SELECT
        s.*,
        ROW_NUMBER() OVER (
            PARTITION BY
                source_system,
                order_id,
                order_line_id
            ORDER BY
                source_version DESC,
                ingestion_ts DESC
        ) AS rn
    FROM staging_sales s
)
SELECT *
FROM ranked
WHERE rn = 1;
```

For a latest-state order-line fact, this produces the newest record for each business key. Validate non-null identities and source versions and reject different payloads claiming the same authoritative version. Arrival timestamp is a tie-breaker for equivalent replays, not authority to resolve a conflicting business event.

The destination should also reject older source versions during updates. Otherwise, a late CDC event could overwrite a newer state.

For an event-history fact table, deduplication would instead use the event identifier because multiple events for the same order line may be legitimate.

### 11.4 Partitioning, clustering and distribution

Physical design should reflect workload patterns rather than simply copying the logical dimensional model.

| Platform       | Typical optimization techniques                                                 |
| -------------- | ------------------------------------------------------------------------------- |
| AWS Redshift   | Distribution styles, distribution keys, sort keys, automatic table optimization |
| Snowflake      | Micro-partition pruning, selective clustering, materialized views               |
| BigQuery       | Date partitioning, clustering, materialized views                               |
| Apache Iceberg | Partition transforms, sort order, file statistics, compaction                   |

General principles include partitioning or organizing large facts around common time-based filters, avoiding unnecessarily high-cardinality partitions, minimizing distributed join movement and monitoring data skew.

Smaller dimensions may be broadcast or replicated where appropriate, while large dimensions may require distributed joins.

Do not create a physical partition for every customer or every transaction identifier.

### 11.5 Referential integrity

Some analytical platforms do not enforce all declared primary-key and foreign-key constraints.

Therefore, declaring a foreign key is not a substitute for implementing data quality checks.

#### Grain uniqueness check

```sql
SELECT
    source_system,
    order_id,
    order_line_id,
    COUNT(*) AS record_count
FROM fact_sales
GROUP BY
    source_system,
    order_id,
    order_line_id
HAVING COUNT(*) > 1;
```

#### Orphan dimension key check

```sql
SELECT COUNT(*) AS orphan_count
FROM fact_sales f
LEFT JOIN dim_customer d
    ON f.customer_key = d.customer_key
WHERE d.customer_key IS NULL;
```

#### Bridge allocation validation

```sql
SELECT
    account_key,
    SUM(ownership_weight) AS total_weight
FROM bridge_account_customer
WHERE CURRENT_DATE >= effective_from
  AND CURRENT_DATE < effective_to
GROUP BY account_key
HAVING ABS(SUM(ownership_weight) - 1.0)
       > 0.000001;
```

This checks active allocation groups. Production validation should also detect missing groups, invalid individual weights, duplicate memberships and historical periods with incorrect totals. An all-NULL weight group can escape a SUM-based comparison, so explicit null checks are required. Financial allocation validation should also reconcile the resulting amounts at the requested snapshot and currency scale.

### 11.6 Production data quality checklist

#### Fact and dimension validation checklist

Use these checks before publishing a dimensional data mart.

[data-warehouse-diagram:model-quality-gates]

1. Fact table has a documented business grain.
2. Business keys are unique at the declared grain.
3. Every measure is compatible with the grain.
4. Dimension surrogate keys are unique.
5. Required foreign keys resolve to valid dimension members.
6. SCD Type 2 effective periods do not overlap.
7. Late-arriving facts resolve historical dimension versions.
8. CDC retries do not create duplicates.
9. Bridge allocation weights reconcile to 100%, where applicable.
10. Fact-to-fact joins do not introduce fan-out.
11. Financial measures reconcile with source systems.
12. Currency, timezone and reporting-date semantics are consistent.
13. PII is protected using appropriate access controls.
14. Historical corrections refresh dependent aggregates.

## 12. Real-world enterprise example: Lending data warehouse

Consider a financial services company that manages loan applications, disbursements, repayments, outstanding balances and collections.

It would be incorrect to store every measurement in one large loan fact table because each business process has a different grain.

| Fact table               | Grain                                  | Measures                                 |
| ------------------------ | -------------------------------------- | ---------------------------------------- |
| fact_loan_application    | One row per application                | Requested amount, approved amount        |
| fact_loan_disbursement   | One row per disbursement               | Disbursed amount                         |
| fact_loan_repayment      | One row per repayment transaction      | Principal, interest, fees                |
| fact_loan_daily_snapshot | One row per loan per day               | Outstanding balance, past due amount     |
| fact_collection_activity | One row per collection event           | Collection cost, duration                |
| fact_loan_lifecycle      | One row per loan application lifecycle | Approval duration, disbursement duration |

These facts share conformed dimensions.

[data-warehouse-diagram:model-lending-constellation]

#### Business requirement: Total outstanding loan balance

A daily snapshot fact table can answer this question.

```sql
SELECT
    snapshot_date,
    SUM(outstanding_balance) AS total_outstanding
FROM fact_loan_daily_snapshot
GROUP BY snapshot_date;
```

However, summing outstanding balances across all historical dates would produce an incorrect outstanding-balance KPI.

The metric is semi-additive.

#### Business requirement: Total repayments during a month

```sql
SELECT
    SUM(principal_amount) AS principal_paid,
    SUM(interest_amount) AS interest_paid,
    SUM(fee_amount) AS fees_paid
FROM fact_loan_repayment
WHERE payment_date >= DATE '2026-12-01'
  AND payment_date < DATE '2027-01-01';
```

Repayment measures can be aggregated across time, assuming consistent currency and business definitions.

This demonstrates why the fact table type, grain and measure behavior must all be understood before defining KPIs.

## 13. Common design mistakes

| Mistake                                  | Consequence                    | Solution                              |
| ---------------------------------------- | ------------------------------ | ------------------------------------- |
| Undefined grain                          | Ambiguous data model           | Declare business grain first          |
| Mixed-grain measures                     | Double counting                | Separate facts or allocate measures   |
| Direct fact-to-fact joins                | Join fan-out                   | Aggregate independently               |
| Using mutable natural keys directly      | Historical inconsistencies     | Use appropriate surrogate keys        |
| Joining only current dimensions          | Incorrect historical reporting | Effective-time lookup                 |
| Summing account balances across dates    | Incorrect balance metrics      | Snapshot-aware aggregation            |
| Averaging percentages                    | Incorrect weighted ratios      | Aggregate numerator and denominator   |
| Ignoring many-to-many relationships      | Inflated measurements          | Bridge table or separate fact         |
| Overwriting SCD Type 2 history           | Loss of historical context     | Version dimension records             |
| Storing only aggregate data              | Loss of analytical flexibility | Preserve atomic facts where practical |
| Ignoring late-arriving records           | Incomplete or incorrect KPIs   | Historical correction strategy        |
| Assuming constraints guarantee integrity | Undetected data quality issues | Explicit validation tests             |

## 14. Senior Data Engineer interview answer

A strong interview answer would be:

> Fact tables represent business measurement events, while dimension tables provide descriptive context for those events.
>
> The most important step in designing a dimensional model is declaring the grain, which defines exactly what each fact row represents. Every measure and directly associated dimension must be consistent with that grain.
>
> For example, if a sales fact table has an order-line grain, product quantity and line revenue are valid measures, but order-level shipping charges cannot be repeated across all order lines because that would introduce double counting.
>
> I would resolve this either by maintaining a separate order-level fact table or allocating the shipping charge to individual order lines using an agreed business rule.
>
> Fact tables can also exist without numerical measures. These are called factless fact tables and are useful for recording events, attendance, eligibility and coverage relationships.
>
> For many-to-many relationships, such as multiple customers owning a bank account, I would introduce a bridge table and use allocation weights when additive financial reporting is required. I would also maintain effective dates if those relationships change over time.
>
> In production, I would implement surrogate key resolution, SCD handling, CDC deduplication, idempotent loading, late-arriving data processing, referential integrity checks, reconciliation and platform-specific physical optimization.
>
> When analyzing multiple fact tables, I would independently aggregate each fact to a common grain before joining them through conformed dimensions.

## 15. Key principles to remember

| Principle             | Rule                                                                    |
| --------------------- | ----------------------------------------------------------------------- |
| Grain first           | Define what one fact row represents before anything else                |
| Grain consistency     | Every measure must match the declared grain                             |
| Dimension consistency | Directly associated dimensions must be unambiguous                      |
| Atomic facts          | Preserve detailed measurements whenever practical                       |
| Measure semantics     | Understand additive, semi-additive and non-additive behavior            |
| Historical accuracy   | Resolve dimension and bridge versions using appropriate effective dates |
| Many-to-many          | Use bridge tables or separate facts where appropriate                   |
| Cross-fact analytics  | Aggregate to a common grain before joining                              |
| Data quality          | Validate uniqueness, integrity and reconciliation                       |

**The most important takeaway is that grain is not merely a database design decision. It is a business correctness guarantee.** A warehouse can have excellent infrastructure, optimized SQL, reliable pipelines and powerful compute resources, but if its fact table grain is incorrect, its analytical results can still be fundamentally wrong.
