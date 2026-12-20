# What are star, snowflake, and galaxy schemas?

Star, Snowflake, and Galaxy schemas are dimensional modeling techniques used to organize data in a data warehouse for analytical workloads, reporting, business intelligence, and decision-making.

The primary differences between these schemas are:

- How fact and dimension tables are organized.
- The degree of normalization of dimension tables.
- The number of joins required for analytical queries.
- How multiple business processes are represented.
- The trade-offs between storage, performance, and maintainability.

Before understanding these schemas, we need to understand their two fundamental building blocks: fact tables and dimension tables. The SQL schemas below are alternatives, not a sequential migration. Galaxy queries use the flattened product dimension with category attributes; the normalized example has a different hierarchy shape. Illustrative row counts and byte estimates are not benchmark measurements.

## 1. Fact tables and dimension tables

### 1.1 Fact table

A fact table stores measurable business events, numerical metrics, and foreign keys referencing dimension tables.

For example, an e-commerce company may have a `fact_sales` table.

| sale_id | date_key | product_key | customer_key | quantity | amount |
| ------- | -------- | ----------- | ------------ | -------- | ------ |
| 1001    | 20261201 | 101         | 501          | 2        | ₹2,000 |
| 1002    | 20261201 | 102         | 502          | 1        | ₹5,000 |
| 1003    | 20261202 | 101         | 503          | 3        | ₹3,000 |

A fact table typically contains foreign keys, business measurements, transactional events, and potentially billions of records.

**Grain** defines what a single row in a fact table represents.

For example:

> One row represents one product line item in one customer order.

Defining the grain is arguably the most important step in dimensional modeling. An incorrectly defined grain can lead to duplicate records, incorrect aggregations, and inaccurate business metrics.

### 1.2 Dimension table

A dimension table stores descriptive information that provides business context to facts.

Example: `dim_product`

| product_key | product_name  | category    | brand   |
| ----------- | ------------- | ----------- | ------- |
| 101         | Headphones    | Electronics | Sony    |
| 102         | Smartphone    | Electronics | Samsung |
| 103         | Running Shoes | Footwear    | Nike    |

Dimensions answer questions such as:

- **Who:** Customer, employee, supplier.
- **What:** Product, service, transaction type.
- **When:** Date, month, quarter, year.
- **Where:** Store, city, country.
- **How:** Payment method, sales channel.

Facts tell us what happened and how much. Dimensions tell us the context in which it happened.

## 2. Star schema

### 2.1 What is a star schema?

A star schema is a dimensional model in which a central fact table is directly connected to multiple, generally denormalized dimension tables.

It is called a star schema because its structure resembles a star.

[data-warehouse-diagram:schema-star-layout]

Each dimension generally contains all the attributes required for that business entity, including its hierarchical attributes.

### 2.2 Example: E-commerce sales warehouse

**Fact table — fact_sales**

```sql
CREATE TABLE fact_sales (
    sale_id         BIGINT,
    order_id        BIGINT,
    date_key        INT,
    product_key     BIGINT,
    customer_key    BIGINT,
    store_key       INT,
    quantity        INT,
    sales_amount    DECIMAL(18, 2),
    discount_amount DECIMAL(18, 2),
    profit_amount   DECIMAL(18, 2)
);
```

**Product dimension — dim_product**

```sql
CREATE TABLE dim_product (
    product_key     BIGINT PRIMARY KEY,
    product_id      VARCHAR(50),
    product_name    VARCHAR(200),
    brand           VARCHAR(100),
    subcategory     VARCHAR(100),
    category        VARCHAR(100),
    department      VARCHAR(100)
);
```

Sample records:

| Product      | Brand   | Subcategory   | Category    |
| ------------ | ------- | ------------- | ----------- |
| iPhone 16    | Apple   | Smartphones   | Electronics |
| Galaxy S25   | Samsung | Smartphones   | Electronics |
| MacBook Air  | Apple   | Laptops       | Electronics |
| Nike Air Max | Nike    | Running Shoes | Footwear    |

Notice that `Electronics`, `Smartphones`, and `Apple` appear multiple times.

This redundancy is intentional. We are prioritizing analytical simplicity rather than eliminating every duplicate attribute.

### 2.3 Querying a star schema

Suppose the business wants to calculate total revenue by product category and year.

```sql
SELECT
    d.year,
    p.category,
    SUM(f.sales_amount) AS total_revenue
FROM fact_sales f
JOIN dim_product p
    ON f.product_key = p.product_key
JOIN dim_date d
    ON f.date_key = d.date_key
GROUP BY
    d.year,
    p.category;
```

Only two joins are required.

The product category is already available in the product dimension, so there is no requirement to join a separate category table.

### 2.4 Why does a star schema generally require fewer joins?

Consider the following product hierarchy:

```text
Product
   └── Subcategory
          └── Category
                 └── Department
```

In a star schema, all these attributes are stored within `dim_product`.

```text
fact_sales → dim_product
```

In a normalized model, they may be stored in separate tables.

[data-warehouse-diagram:schema-hierarchy-joins]

#### Join comparison

For the four-level product/subcategory/category/department hierarchy above, excluding any date join:

| Query path | Logical joins from the fact |
| --- | --- |
| Flattened product dimension containing department | 1 |
| Product → Subcategory → Category → Department tables | 4 |

Section 3 uses a shorter Product → Category → Department example. Its three hierarchy joins plus one date join total four; the equivalent flattened query needs one product and one date join, totaling two. Count the same hierarchy and selected dimensions when comparing query plans.

In a distributed data warehouse, reducing joins can potentially reduce:

- Network shuffling and redistribution.
- Hash table construction.
- Intermediate result processing.
- CPU and memory utilization.
- Query planning complexity.
- Risk of inefficient join strategies.

However, fewer joins do not automatically guarantee better performance. Distribution, clustering, partition pruning, table sizes, caching, and optimizer capabilities also play important roles.

### 2.5 Advantages and disadvantages

| Advantages                           | Disadvantages                                            |
| ------------------------------------ | -------------------------------------------------------- |
| Simple and intuitive data model      | Redundant dimension attributes                           |
| Generally fewer joins                | Greater logical dimension storage                        |
| Excellent for analytical queries     | Attribute updates may affect multiple rows               |
| Easy for BI developers to understand | Potential attribute inconsistencies without ETL controls |
| Straightforward aggregations         | Large dimensions may become very wide                    |
| Simplified semantic layer            | Complex hierarchies may be harder to maintain            |

### 2.6 When should you use a star schema?

A star schema is generally suitable for sales analytics, financial reporting, customer analytics, executive dashboards, marketing analytics, and other read-heavy OLAP workloads.

It is usually the preferred starting point when building a dimensional data mart.

## 3. Snowflake schema

### 3.1 What is a snowflake schema?

A snowflake schema is an extension of the star schema in which one or more dimension tables are normalized into additional related tables.

Rather than keeping all hierarchical attributes inside one dimension, we split them into multiple tables.

The fact table still connects to dimensions, but dimensions may connect to other dimensions.

Dimension hierarchies are separated into [normalized dimension tables](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/snowflake-dimension/).

[data-warehouse-diagram:schema-snowflake-layout]

### 3.2 Example: Normalizing a product dimension

Instead of keeping product, category, and department information in one table, we create separate tables.

**Product dimension**

```sql
CREATE TABLE dim_product (
    product_key     BIGINT PRIMARY KEY,
    product_name    VARCHAR(200),
    brand           VARCHAR(100),
    category_key    INT
);
```

**Category dimension**

```sql
CREATE TABLE dim_category (
    category_key    INT PRIMARY KEY,
    category_name   VARCHAR(100),
    department_key  INT
);
```

**Department dimension**

```sql
CREATE TABLE dim_department (
    department_key  INT PRIMARY KEY,
    department_name VARCHAR(100)
);
```

Sample data:

`dim_product`

| product_key | product_name | category_key |
| ----------- | ------------ | ------------ |
| 101         | iPhone 16    | 1            |
| 102         | Galaxy S25   | 1            |
| 103         | MacBook Air  | 2            |

`dim_category`

| category_key | category_name | department_key |
| ------------ | ------------- | -------------- |
| 1            | Smartphones   | 10             |
| 2            | Laptops       | 10             |

`dim_department`

| department_key | department_name |
| -------------- | --------------- |
| 10             | Electronics     |

The department name `Electronics` is stored only once instead of being repeated across every product.

### 3.3 Querying a snowflake schema

Suppose we want to calculate revenue by department and year.

```sql
SELECT
    d.year,
    dp.department_name,
    SUM(f.sales_amount) AS total_revenue
FROM fact_sales f
JOIN dim_product p
    ON f.product_key = p.product_key
JOIN dim_category c
    ON p.category_key = c.category_key
JOIN dim_department dp
    ON c.department_key = dp.department_key
JOIN dim_date d
    ON f.date_key = d.date_key
GROUP BY
    d.year,
    dp.department_name;
```

This query requires four joins. The equivalent star-schema query, where department is stored directly in the product dimension, requires only two.

### 3.4 Advantages and disadvantages

| Advantages                                | Disadvantages                           |
| ----------------------------------------- | --------------------------------------- |
| Reduced attribute redundancy              | Additional joins                        |
| Centralized hierarchy management          | More complex SQL                        |
| Better control over shared reference data | Increased ETL dependencies              |
| Easier current-state hierarchy updates    | Potentially higher query latency        |
| Suitable for complex hierarchies          | More complicated BI models              |
| Potential dimension storage savings       | Additional referential integrity checks |

### 3.5 When would you normalize a dimension?

Although denormalized dimensions are generally preferred for analytical workloads, normalization can be beneficial in several scenarios.

#### Scenario 1: Large dimensions with highly repetitive attributes

Suppose an enterprise has:

- 10 million products.
- 20,000 subcategories.
- 1,000 categories.
- 100 departments.

Storing all category-related attributes against every product creates considerable logical redundancy.

If category records contain numerous large descriptive attributes, normalization may reduce storage and data maintenance overhead.

#### Scenario 2: Frequently changing hierarchies

Suppose a category containing 500,000 products is reassigned to another department.

| Schema    | Current-state update                              |
| --------- | ------------------------------------------------- |
| Star      | Potentially update 500,000 product dimension rows |
| Snowflake | Potentially update one category record            |

This is particularly beneficial when the hierarchy has an independent lifecycle.

However, if historical reporting is required, updating the category record in place could incorrectly change the classification of historical sales. Historical hierarchy management must therefore be designed explicitly.

#### Scenario 3: Shared reference data

Consider a geographical hierarchy:

[data-warehouse-diagram:schema-shared-geography]

This illustrative hierarchy might be required by customer, supplier, employee, store and warehouse dimensions. Validate the actual parent/child dependencies: postal codes and localities are not universally a strict one-parent hierarchy. Use a mapping or bridge when the source relationship is multivalued.

Maintaining the geographical hierarchy centrally can improve consistency across the enterprise.

#### Scenario 4: Complex organizational hierarchies

A multinational organization may have:

[data-warehouse-diagram:schema-organization-hierarchy]

These entities may have independent governance, access-control requirements, attributes, and lifecycles.

Normalization can make their management easier. For irregular or variable-depth hierarchies, a hierarchy bridge or parent-child model may be more appropriate than simply creating a table for every level.

#### Scenario 5: Regulatory and governance requirements

An enterprise may need centralized control over:

- Financial account classifications.
- Legal entities.
- Regulatory jurisdictions.
- Industry classifications.
- Organizational reporting structures.

A normalized reference model can provide a consistent and governed representation of these entities.

**Production recommendation:** Do not normalize a dimension simply because it contains duplicate values. Normalize when the benefits of hierarchy management, governance, reuse, or storage materially outweigh the additional complexity.

## 4. Galaxy schema (Fact Constellation schema)

### 4.1 What is a galaxy schema?

A galaxy schema, also known as a **fact constellation schema**, is a dimensional model containing multiple fact tables that share one or more common dimensions.

Each fact table typically represents a different business process.

For example, an e-commerce enterprise may have separate business processes for sales, inventory, shipments, returns, and payments.

Instead of building completely independent data marts with duplicate dimensions, we create reusable, conformed dimensions shared across those processes.

[data-warehouse-diagram:schema-galaxy-constellation]

A galaxy schema is effectively a collection of interconnected dimensional models. Its individual dimensions may be denormalized, normalized, or a combination of both.

### 4.2 Example: Large retail enterprise

Consider an enterprise that needs to analyze five different business processes.

| Fact table       | Business process       | Grain                            |
| ---------------- | ---------------------- | -------------------------------- |
| `fact_sales`     | Product sales          | One order line item              |
| `fact_inventory` | Stock availability     | One product per location per day |
| `fact_returns`   | Returned products      | One return line item             |
| `fact_shipments` | Logistics              | One shipment line item           |
| `fact_payments`  | Financial transactions | One payment transaction          |

Each fact table has a different grain because each represents a fundamentally different business event.

#### Sales fact table

```sql
CREATE TABLE fact_sales (
    sale_id         BIGINT,
    date_key        INT,
    product_key     BIGINT,
    customer_key    BIGINT,
    store_key       INT,
    quantity        INT,
    sales_amount    DECIMAL(18, 2)
);
```

#### Inventory fact table

```sql
CREATE TABLE fact_inventory (
    date_key            INT,
    location_key        BIGINT NOT NULL,
    product_key         BIGINT,
    store_key           INT,
    warehouse_key       INT,
    available_quantity  INT,
    reserved_quantity   INT,
    inventory_value     DECIMAL(18, 2),
    PRIMARY KEY (date_key, product_key, location_key)
);
```

#### Returns fact table

```sql
CREATE TABLE fact_returns (
    return_id       BIGINT,
    date_key        INT,
    product_key     BIGINT,
    store_key       INT,
    customer_key    BIGINT,
    reason_key      INT,
    return_quantity INT,
    refund_amount   DECIMAL(18, 2)
);
```

All three fact tables reuse dim_product and dim_date. The inventory DDL includes location_key to make its product/location/day grain explicit. Store and warehouse columns are optional location-role context and must agree with the canonical reporting location; do not duplicate one physical stock position through both roles. Validate uniqueness on date, product and location even when the platform does not enforce the declared key.

This allows the organization to analyze sales, inventory, and returns using consistent product classifications and calendar definitions.

### 4.3 What are conformed dimensions?

A [conformed dimension](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/conformed-dimension/) gives process facts compatible definitions and reporting row headers. Shared identity, values and versioning rules need governance; using the same table name alone does not establish conformance.

For example:

```text
dim_product
    product_key
    product_id
    product_name
    category
    brand
    department
```

When sales, returns, and inventory teams use the same conformed product dimension, they can generate comparable reports.

Without conformed dimensions, different teams might classify the same product differently.

| Product    | Sales department | Inventory department | Finance department |
| ---------- | ---------------- | -------------------- | ------------------ |
| Smartphone | Electronics      | Mobile Devices       | Consumer Goods     |

This creates inconsistencies when combining reports across departments.

With a conformed dimension, these classifications can be governed centrally. Legitimate alternate classifications can still be represented through separate attributes or hierarchies.

### 4.4 Enterprise bus matrix

The [enterprise bus matrix](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/enterprise-data-warehouse-bus-matrix/) maps business processes to participating dimensions and supports incremental implementation planning.

#### Retail enterprise bus matrix

| Business process | Date | Product | Customer | Store | Warehouse | Supplier |
| --- | --- | --- | --- | --- | --- | --- |
| Sales | ✓ | ✓ | ✓ | ✓ | — | — |
| Inventory | ✓ | ✓ | — | ✓ | ✓ | — |
| Returns | ✓ | ✓ | ✓ | ✓ | — | — |
| Shipments | ✓ | ✓ | ✓ | — | ✓ | — |
| Procurement | ✓ | ✓ | — | — | ✓ | ✓ |
| Payments | ✓ | — | ✓ | — | — | — |

✓ indicates participation in this simplified design; — indicates no direct role. Optional location roles must still follow the declared fact grain.

Each row represents a business process. Each column represents a reusable dimension. The mappings are illustrative and depend on the actual business grain.

The bus matrix is extremely useful for designing an enterprise warehouse incrementally without creating isolated data silos.

### 4.5 Querying a galaxy schema

Suppose management wants to calculate:

- Total units sold.
- Total units returned.
- Return percentage.

All metrics need to be grouped by product category.

A common mistake is to directly join the sales fact table with the returns fact table using `product_key`.

#### Incorrect approach

```sql
SELECT
    s.product_key,
    SUM(s.quantity),
    SUM(r.return_quantity)
FROM fact_sales s
JOIN fact_returns r
    ON s.product_key = r.product_key
GROUP BY s.product_key;
```

If a product has 100 sales records and 10 return records, the join can generate:

**Detailed join combinations = 100 sales × 10 returns = 1,000 rows.**

Both sales and return metrics become inflated.

This problem is known as **join fan-out**.

[data-warehouse-diagram:schema-galaxy-drill-across]

#### Correct approach: Aggregate before joining

Aggregate each fact table to a common dimensional grain before combining them.

```sql
WITH sales AS (
    SELECT
        p.category,
        SUM(s.quantity) AS total_sold
    FROM fact_sales s
    JOIN dim_product p
        ON s.product_key = p.product_key
    GROUP BY p.category
),
returns AS (
    SELECT
        p.category,
        SUM(r.return_quantity) AS total_returned
    FROM fact_returns r
    JOIN dim_product p
        ON r.product_key = p.product_key
    GROUP BY p.category
)
SELECT
    COALESCE(s.category, r.category) AS category,
    COALESCE(s.total_sold, 0) AS total_sold,
    COALESCE(r.total_returned, 0) AS total_returned,
    100.0 * COALESCE(r.total_returned, 0)
        / NULLIF(s.total_sold, 0) AS return_percentage
FROM sales s
FULL OUTER JOIN returns r
    ON s.category = r.category;
```

This technique is commonly referred to as drill-across or multipass SQL. Require unique dimension version keys, compatible product classifications, eligible transaction states, units, reporting windows and input coverage. The example assumes category is a governed, non-null grouping label; use a stable category key when labels are ambiguous and resolve unknown categories explicitly. COALESCE to zero assumes complete input rather than delayed ingestion.

For a true cohort-based return rate, returns should be associated with their original sales and the same eligible sales population. Simply comparing sales and returns occurring in a particular period may produce misleading results because returns can occur in later periods.

### 4.6 Advantages and disadvantages

| Advantages                               | Disadvantages                               |
| ---------------------------------------- | ------------------------------------------- |
| Supports multiple business processes     | More complex enterprise design              |
| Reuses conformed dimensions              | Requires cross-team coordination            |
| Enables cross-functional analytics       | Risk of fact-to-fact join fan-out           |
| Consistent business definitions          | Complex grain management                    |
| Supports incremental expansion           | Greater governance requirements             |
| Reduces isolated departmental data marts | Dimension changes may affect many consumers |

## 5. Star vs Snowflake vs Galaxy schema

**Star**

One fact with flattened dimensions

**Snowflake**

One fact with normalized hierarchies

**Galaxy**

Multiple facts with shared dimensions

| Parameter             | Star                 | Snowflake                     | Galaxy                           |
| --------------------- | -------------------- | ----------------------------- | -------------------------------- |
| Fact tables           | Typically one        | Typically one                 | Multiple                         |
| Dimensions            | Denormalized         | Fully or partially normalized | Shared; either type              |
| Number of joins       | Generally low        | Generally higher              | Query dependent                  |
| Attribute redundancy  | Higher               | Lower                         | Reduced duplication across marts |
| Dimension storage     | Potentially higher   | Potentially lower             | Depends on design                |
| Query performance     | Generally favorable  | More join overhead            | Depends on query and grain       |
| SQL complexity        | Low                  | Medium                        | Medium to high                   |
| Hierarchy maintenance | More complex updates | Centralized updates           | Enterprise-level coordination    |
| ETL complexity        | Low to medium        | Medium to high                | High                             |
| Business processes    | Individual process   | Individual process            | Multiple processes               |
| BI friendliness       | High                 | Moderate                      | High with a good semantic layer  |
| Governance complexity | Relatively low       | Moderate                      | High                             |
| Typical use case      | Data marts           | Complex hierarchies           | Enterprise analytics             |

An important distinction is that star and snowflake describe the **structure of dimensions**, while galaxy describes the **relationship between multiple fact tables and shared dimensions**.

Therefore, these are not necessarily mutually exclusive choices.

## 6. Storage comparison

Consider an illustrative product dimension containing:

- 10 million products.
- 1,000 categories.
- 100 departments.
- 200 bytes of product-specific attributes per product.
- 100 bytes of category-related attributes.
- 100 bytes of department-related attributes.
- 8-byte foreign keys.

### 6.1 Star schema storage

Every product row contains its own attributes as well as category and department attributes.

**Star logical payload = 10,000,000 × (200 + 100 + 100) bytes.**

**Star logical payload = 4,000,000,000 bytes = 4 GB.**

Approximately **4 GB**.

### 6.2 Snowflake schema storage

Product table:

**Normalized products = 10,000,000 × (200 + 8) = 2,080,000,000 bytes = 2.08 GB.**

Category table:

**Categories = 1,000 × (100 + 8 + 8) = 116,000 bytes.**

Department table:

**Departments = 100 × (100 + 8) = 10,800 bytes.**

Total: approximately **2.08 GB**.

#### Illustrative uncompressed dimension storage

[data-warehouse-diagram:schema-storage-comparison]

### 6.3 Worked storage estimate

Using the explicit inputs above, including the assumed eight-byte reference/key fields:

| Layout component | Logical bytes | Decimal GB |
| --- | --- | --- |
| Star product rows | 4,000,000,000 | 4.0000000 |
| Normalized product rows | 2,080,000,000 | 2.0800000 |
| Category rows | 116,000 | 0.0001160 |
| Department rows | 10,800 | 0.0000108 |
| Normalized total | 2,080,126,800 | 2.0801268 |
| Difference | 1,919,873,200 | 1.9198732 |

Logical reduction = (4,000,000,000 − 2,080,126,800) ÷ 4,000,000,000 × 100 = approximately 47.99683%, or 48.00% rounded to two decimals. These figures use one consistent set of assumptions. It excludes compression, common product-key overhead, metadata, indexes and other physical storage costs. The eight-byte assumption belongs to this sizing model; the illustrative DDL may use different key widths.

### 6.4 Does normalization always save significant storage in modern warehouses?

Not necessarily.

Modern cloud data warehouses use techniques such as:

- Columnar storage.
- Dictionary encoding.
- Run-length encoding.
- Bit-packing.
- Data compression.

Consider the following category column:

```text
Electronics
Electronics
Electronics
Electronics
Electronics
Footwear
Footwear
```

Dictionary encoding could represent it as:

```text
Dictionary:

1 = Electronics
2 = Footwear

Encoded column:

1, 1, 1, 1, 1, 2, 2
```

As a result, repeated values may consume very little physical storage.

Furthermore, fact tables often account for much more storage than dimension tables.

#### Example enterprise warehouse storage

[data-warehouse-diagram:schema-warehouse-storage-share]

Even reducing dimension storage by 50% would reduce total warehouse storage by only 1% in this illustrative scenario.

This is one reason why sacrificing query simplicity purely to reduce dimension storage is often not worthwhile in modern data warehouses.

## 7. Query performance in distributed data warehouses

### 7.1 How a star-schema query executes

Consider a fact table containing 5 billion sales records and a product dimension containing 1 million products.

```sql
SELECT
    p.category,
    SUM(f.sales_amount)
FROM fact_sales f
JOIN dim_product p
    ON f.product_key = p.product_key
WHERE p.brand = 'Apple'
GROUP BY p.category;
```

A distributed query engine might execute this query as follows:

[data-warehouse-diagram:schema-star-query-plan]

The optimizer may choose to broadcast the filtered dimension rather than redistribute the massive fact table. [Spark join planning](https://spark.apache.org/docs/latest/sql-performance-tuning.html#optimizing-the-join-strategy) uses available statistics, configuration and runtime information; a broadcast is an eligible plan choice, not a promise based on schema shape alone.

This makes star schemas particularly attractive for distributed analytical processing.

### 7.2 How a snowflake-schema query executes

In a snowflake schema, the engine may first need to join multiple hierarchical tables.

[data-warehouse-diagram:schema-snowflake-query-plan]

Additional joins potentially introduce additional hash tables, execution stages, network communication, memory pressure, cardinality estimation errors, and intermediate results.

However, a capable optimizer may join the small dimension tables first and broadcast the resulting dimension to workers. In such cases, the performance difference may be relatively small.

### 7.3 How these schemas fit modern cloud warehouses

| Platform            | Relevant optimization techniques                                              |
| ------------------- | ----------------------------------------------------------------------------- |
| Amazon Redshift     | Distribution styles, sort keys, compression, materialized views               |
| Snowflake           | Micro-partition pruning, clustering, caching, optimizer-selected joins        |
| Google BigQuery     | Partitioning, clustering, broadcast joins, nested and repeated fields         |
| Spark SQL / Iceberg | Partition pruning, broadcast joins, adaptive query execution, file statistics |

For example, in Redshift, sufficiently small and frequently joined dimension tables can be suitable for replicated distribution. In Spark SQL, eligible small dimensions can be broadcast to executors.

BigQuery also supports nested and repeated fields, which provide another way to model certain hierarchical relationships without requiring separate joins.

#### Does star schema always outperform snowflake schema?

No. Consider a product dimension with 100 million records and hundreds of descriptive attributes.

A snowflake design containing a small category table might allow efficient early filtering before joining the larger product dimension.

The actual performance depends on:

- Filter selectivity.
- Data distribution and skew.
- Cardinality of intermediate results.
- Join order and join strategy.
- Partition and column pruning.
- Compression.
- Available compute resources.
- Query concurrency.

**Schema design should be validated using representative workloads and execution plans, rather than assuming that one schema will always be faster.**

## 8. Maintainability comparison

### 8.1 Star schema maintainability

A star schema is easier to maintain from a reporting and consumption perspective.

Business users and developers generally need to understand fewer tables. Adding a new descriptive attribute to an existing dimension is also relatively straightforward.

However, maintaining shared hierarchy attributes can become challenging.

For example:

```sql
UPDATE dim_product
SET department = 'Consumer Technology'
WHERE department = 'Electronics';
```

This might affect millions of records.

In copy-on-write storage systems, such an update could rewrite a substantial number of data files or storage units.

### 8.2 Snowflake schema maintainability

The equivalent current-state update could be:

```sql
UPDATE dim_department
SET department_name = 'Consumer Technology'
WHERE department_key = 10;
```

Only one logical record needs to be updated.

However, ETL orchestration becomes more complex because of table dependencies.

[data-warehouse-diagram:schema-normalized-load-order]

If a parent dimension fails to load, dependent dimensions may need to wait, use controlled unknown members, or follow a reconciliation process.

### 8.3 Galaxy schema maintainability

Galaxy schemas introduce enterprise-level dependencies.

For example, a change to `dim_product` might affect:

[data-warehouse-diagram:schema-shared-dimension-impact]

This increases the importance of data contracts, schema evolution policies, backward compatibility, data lineage, centralized dimension ownership, and automated data quality checks.

Galaxy schemas may be harder to establish initially but can be more maintainable than dozens of independent data marts with duplicated business logic.

## 9. Slowly Changing Dimensions (SCD) in these schemas

An important production consideration is how dimension changes are handled over time.

Suppose a customer moves from Delhi to Mumbai.

#### SCD Type 1: Overwrite historical attributes

| customer_key | customer_id | city   |
| ------------ | ----------- | ------ |
| 101          | C001        | Mumbai |

Previous information is overwritten.

Historical sales will now be associated with Mumbai when queried through this dimension.

#### SCD Type 2: Preserve history

| customer_key | customer_id | city   | valid_from | valid_to   | current |
| ------------ | ----------- | ------ | ---------- | ---------- | ------- |
| 101          | C001        | Delhi  | 2020-01-01 | 2025-01-01 | False   |
| 205          | C001        | Mumbai | 2025-01-01 | NULL       | True    |

Here, `valid_to` is treated as an exclusive boundary.

Old sales reference customer key `101`, while new sales reference customer key `205`.

This preserves the historical business context.

#### SCD implications for each schema

| Schema    | SCD considerations                                                               |
| --------- | -------------------------------------------------------------------------------- |
| Star      | Relatively straightforward to version a complete flattened dimension row         |
| Snowflake | Historical relationships between hierarchy levels must be versioned consistently |
| Galaxy    | Multiple fact tables must follow consistent shared dimension versioning rules    |

Consider a product moving from one category to another in a snowflake schema.

If only the current category relationship is retained, historical sales may be incorrectly reclassified.

A production implementation must distinguish between:

- **As-was reporting:** Use the hierarchy that existed when the event occurred.
- **As-is reporting:** Reclassify historical events using the current hierarchy.

Both reporting requirements are legitimate, but they must be modeled intentionally.

[data-warehouse-diagram:schema-historical-hierarchy]

This example represents the open interval with NULL. A temporal predicate must therefore use event_time >= valid_from AND (event_time < valid_to OR valid_to IS NULL), rather than compare directly with a NULL end. Current-row and interval uniqueness still require explicit enforcement or validation.

## 10. Which schema would you use for an enterprise with multiple business processes?

For a large enterprise with multiple business processes, I would recommend a **galaxy schema with conformed, predominantly denormalized dimensions**, while selectively normalizing complex or independently governed hierarchies.

Consider a multinational retail enterprise with the following departments:

| Department       | Business processes             |
| ---------------- | ------------------------------ |
| Sales            | Orders, sales, discounts       |
| Finance          | Payments, invoices, accounting |
| Supply chain     | Procurement, inventory         |
| Logistics        | Shipments, deliveries          |
| Customer service | Returns, complaints            |
| Marketing        | Campaigns, conversions         |

Creating one enormous fact table containing every process would be a poor design because the processes have different grains.

For example, one customer order might contain five products, two shipments, three payments, and one returned item.

Combining all of these into a single detailed table can cause incorrect relationships and duplicate measures.

Instead, each process should have its own fact table with a clearly defined grain.

### 10.1 Recommended enterprise architecture

#### Enterprise dimensional warehouse

[data-warehouse-diagram:schema-enterprise-architecture]

This architecture combines the benefits of all three modeling approaches:

- Star schemas provide simple and efficient process-level analytics.
- Snowflaked dimensions support complex hierarchy management where justified.
- Galaxy schemas provide enterprise-wide integration.
- A semantic layer exposes certified business metrics to consumers.

## 11. Implementation steps for a production enterprise warehouse

#### Step 1: Identify business processes

Start with business processes rather than source tables.

For example, order placement, payment processing, product shipment, product return, and daily inventory snapshots.

A business process should generally represent a measurable activity.

#### Step 2: Define the grain

Document precisely what every fact table row represents.

| Fact table | Declared grain           |
| ---------- | ------------------------ |
| Sales      | One order line item      |
| Payments   | One payment transaction  |
| Inventory  | One product-location-day |
| Returns    | One return line item     |
| Shipments  | One shipment line item   |

Never mix incompatible grains in the same fact table.

#### Step 3: Identify conformed dimensions

Determine which business entities can be shared across processes.

Examples include customer, product, date, supplier, geography, organization, and currency.

Create an enterprise bus matrix to document these relationships.

#### Step 4: Design surrogate keys

A dimension generally contains a warehouse-generated surrogate key and a source business key.

```text
product_key = 100001       -- Surrogate key
product_id  = 'PROD-XYZ'   -- Business key
```

Surrogate keys are useful for SCD Type 2, integrating multiple source systems, isolating source identifier changes, and maintaining warehouse-level relationships.

In a multi-source environment, a business identifier may also need a source-system identifier to avoid collisions.

#### Step 5: Classify fact measures

Different measures have different aggregation rules.

| Measure type  | Example                  | Aggregation behavior                                  |
| ------------- | ------------------------ | ----------------------------------------------------- |
| Additive      | Sales revenue            | Can be summed across relevant dimensions              |
| Semi-additive | Daily account balance    | Can be summed across accounts, but generally not time |
| Non-additive  | Profit margin percentage | Must be recalculated from underlying measures         |

For example, summing daily inventory balances across an entire month usually does not represent the month's closing inventory.

The appropriate measure might instead be closing inventory, average inventory, or minimum inventory.

#### Step 6: Implement ingestion and transformations

A typical workflow could be:

[data-warehouse-diagram:schema-ingestion-workflow]

Dimension processing generally needs to make the relevant dimension versions available before fact records are finalized.

In a CDC-based pipeline, this requires handling out-of-order events and late-arriving dimensions.

#### Step 7: Handle late-arriving dimensions

Suppose a sales event arrives referencing customer `C001`, but the customer record has not yet arrived in the warehouse.

Possible strategies include:

| Strategy            | Behavior                                                       |
| ------------------- | -------------------------------------------------------------- |
| Unknown member      | Assign a reserved dimension key such as `-1`                   |
| Inferred member     | Create a placeholder customer record and enrich it later       |
| Deferred processing | Temporarily hold the fact until its dimension arrives          |
| Reconciliation      | Load the fact and subsequently correct its dimension reference |

The correct choice depends on reporting freshness requirements, the need for historical accuracy, and pipeline complexity.

#### Step 8: Optimize physical storage

Logical schema design and physical storage design are separate decisions.

A star schema can still perform poorly without proper physical optimization.

Consider partitioning large fact tables, clustering or sorting on frequently filtered attributes, appropriate data distribution, columnar compression, incremental processing, materialized views, and aggregate fact tables.

For example, a dashboard that repeatedly calculates daily category revenue might benefit from an aggregate fact table.

```sql
CREATE TABLE fact_daily_category_sales AS
SELECT
    f.date_key,
    p.category,
    SUM(f.quantity) AS total_quantity,
    SUM(f.sales_amount) AS total_revenue
FROM fact_sales f
JOIN dim_product p
    ON f.product_key = p.product_key
GROUP BY
    f.date_key,
    p.category;
```

The dashboard can query this smaller table instead of repeatedly scanning billions of sales records.

In production, the aggregate must also have a defined hierarchy-versioning policy and an incremental refresh mechanism.

#### Step 9: Implement data quality checks

Production validation should cover:

- Fact grain uniqueness and duplicate transactions.
- Dimension surrogate key uniqueness.
- Orphaned foreign keys.
- SCD effective-date overlaps.
- Source-to-target financial reconciliation.
- Missing or late-arriving dimensions.
- Unexpected fact-to-fact join fan-out.
- Consistency of conformed dimensions across data marts.

Example orphan-key validation:

```sql
SELECT COUNT(*) AS orphan_records
FROM fact_sales f
LEFT JOIN dim_product p
    ON f.product_key = p.product_key
WHERE p.product_key IS NULL;
```

The expected result is zero if every fact references a valid dimension member, including controlled unknown members.

Do not assume that declaring primary and foreign keys in every analytical warehouse automatically enforces them. Enforcement behavior varies across platforms, so pipeline-level validation remains important.

## 12. Schema selection guide

[data-warehouse-diagram:schema-selection-guide]

| Starting requirement | Starting architecture |
| --- | --- |
| One process with straightforward descriptive context | Star schema |
| A hierarchy needing justified independent governance or lifecycle | Selective snowflaking |
| Multiple processes requiring integrated analytics | Galaxy / fact constellation with conformed dimensions |
| Enterprise simplicity plus selective hierarchy reuse | Galaxy with predominantly flattened process-level stars and justified normalized hierarchies |

This is a design heuristic, not a substitute for workload benchmarking.

## 13. Common production mistakes

| Mistake                                                       | Consequence                                      |
| ------------------------------------------------------------- | ------------------------------------------------ |
| Mixing different fact grains                                  | Incorrect aggregations                           |
| Directly joining detailed fact tables on nonunique keys       | Inflated business metrics                        |
| Creating one universal fact table                             | Sparse records and inconsistent business meaning |
| Creating independent customer dimensions for every department | Inconsistent enterprise reporting                |
| Excessively normalizing dimensions                            | Unnecessary query complexity                     |
| Ignoring historical hierarchy changes                         | Incorrect historical reporting                   |
| Summing semi-additive measures over time                      | Incorrect balances and inventory metrics         |
| Using source IDs without considering source collisions        | Incorrect dimension relationships                |
| Ignoring late-arriving dimensions                             | Missing or incorrectly classified facts          |
| Optimizing solely for storage                                 | Potentially higher compute costs and latency     |
| Failing to validate dimension keys                            | Missing or duplicated join results               |

## 14. Interview-ready answer

**Question: What are star, snowflake, and galaxy schemas, and which would you choose for a large enterprise?**

A star schema consists of a central fact table surrounded by denormalized dimensions. It is optimized for analytical simplicity because descriptive attributes and hierarchies are available directly in dimension tables, reducing the number of joins required for queries.

A snowflake schema extends the star schema by normalizing dimensions into multiple related tables. It reduces logical attribute redundancy and simplifies centralized hierarchy management, but introduces additional joins and ETL dependencies.

A galaxy schema, also known as a fact constellation schema, contains multiple fact tables representing different business processes that share conformed dimensions. For example, sales, inventory, returns, and shipments can share product, date, and location dimensions.

In modern columnar cloud warehouses such as Redshift, Snowflake, and BigQuery, the storage savings from normalizing dimensions may be relatively small because repeated values compress efficiently. Therefore, I generally prefer denormalized dimensions unless there is a compelling hierarchy management, governance, or maintenance requirement.

For a large enterprise, I would recommend a galaxy schema consisting primarily of star-schema data marts with shared conformed dimensions and selectively normalized hierarchies. Every fact table should have a clearly defined grain, consistent surrogate key management, appropriate SCD handling, and validated aggregation rules.

This architecture provides a balance between analytical performance, maintainability, scalability, and enterprise-wide consistency.

**The fundamental principle is to model individual business processes using fact tables, integrate those processes using conformed dimensions, and introduce normalization only where it delivers measurable business or technical value.**
