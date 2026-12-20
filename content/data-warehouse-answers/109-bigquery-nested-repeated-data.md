# How does BigQuery support nested and repeated data structures?

BigQuery supports hierarchical and semi-structured data through two native GoogleSQL data types:

- **STRUCT:** Represents a collection of named fields, potentially of different data types.
- **ARRAY:** Represents an ordered collection of elements of the same data type.

These data types allow BigQuery to store complex relationships, such as customers with multiple addresses, orders with multiple products, and users with multiple events, within a single table.

Unlike traditional relational databases, where such relationships are typically represented using separate tables and foreign keys, BigQuery allows related information to be stored together while retaining the advantages of columnar storage.

This is particularly useful in distributed analytical systems because it can reduce joins, network communication, data shuffling, and query execution overhead.

## 1. Traditional relational model vs nested data model

Consider an e-commerce platform with three tables. The examples below illustrate independent schema alternatives, not a sequential migration. The normalized build later assumes orders unique by order_id, customers unique by customer_id with customer_name/email/country fields, and current deduplicated order_items unique by (order_id, line_item_id). That customer schema is separate from the earlier address-STRUCT demonstration. Validate orphan children and required lookup coverage before publishing.

Order-money examples use one approved reporting currency, illustratively INR, and compatible quantity/price/amount definitions. An item-value sum and a payment total represent different measures. Dataset/job locations must be compatible; the metadata example uses US. DDL, inserts and mutations are reviewable examples against approved targets, not operations performed on a live cloud project.

**Customers**

| customer_id | customer_name |
| ----------- | ------------- |
| 101         | Rahul         |
| 102         | Aman          |

**Orders**

| order_id | customer_id | order_date |
| -------- | ----------- | ---------- |
| 1001     | 101         | 2026-12-01 |
| 1002     | 102         | 2026-12-02 |

**Order items**

| order_id | product  | quantity | price |
| -------- | -------- | -------- | ----- |
| 1001     | Laptop   | 1        | 50000 |
| 1001     | Mouse    | 2        | 500   |
| 1002     | Keyboard | 1        | 2000  |

In a traditional relational model, retrieving customer, order, and product information requires joining these tables.

In BigQuery, we could instead represent each order as a single row containing customer information and an array of order items.

[data-warehouse-diagram:bq-nested-model]

Nested structures preserve parent-child relationships without requiring separate physical tables for every entity.

The equivalent JSON representation would be:

```json
{
  "order_id": 1001,
  "order_date": "2026-12-01",
  "customer": {
    "customer_id": 101,
    "customer_name": "Rahul"
  },
  "items": [
    {
      "product": "Laptop",
      "quantity": 1,
      "price": 50000
    },
    {
      "product": "Mouse",
      "quantity": 2,
      "price": 500
    }
  ]
}
```

BigQuery can store this structure using native, strongly typed columns rather than storing the entire record as a JSON string.

## 2. What is the STRUCT data type?

A `STRUCT` is a composite data type that groups multiple related fields into a single logical column. Each field can have a different data type.

It is similar to:

- A Scala case class.
- A Python dictionary with a predefined schema.
- A Java object.
- A Spark SQL `StructType`.
- A JSON object with strongly typed fields.

### 2.1 Creating a STRUCT

```sql
SELECT STRUCT(
    101 AS customer_id,
    'Rahul' AS customer_name,
    'India' AS country
) AS customer;
```

Conceptual output:

```json
{
  "customer": {
    "customer_id": 101,
    "customer_name": "Rahul",
    "country": "India"
  }
}
```

The corresponding data type is:

```text
STRUCT<
    customer_id INT64,
    customer_name STRING,
    country STRING
>
```

### 2.2 Creating a table with STRUCT

```sql
CREATE TABLE ecommerce.customers (
    customer_id INT64,
    customer_name STRING,
    address STRUCT<
        street STRING,
        city STRING,
        state STRING,
        country STRING,
        postal_code STRING
    >
);
```

Insert a record:

```sql
INSERT INTO ecommerce.customers
VALUES (
    101,
    'Rahul',
    STRUCT(
        'MG Road',
        'Bangalore',
        'Karnataka',
        'India',
        '560001'
    )
);
```

### 2.3 Querying STRUCT fields

Individual fields can be accessed using dot notation.

```sql
SELECT
    customer_id,
    customer_name,
    address.city,
    address.country
FROM ecommerce.customers;
```

| customer_id | customer_name | city      | country |
| ----------- | ------------- | --------- | ------- |
| 101         | Rahul         | Bangalore | India   |

Filtering nested fields works similarly.

```sql
SELECT *
FROM ecommerce.customers
WHERE address.city = 'Bangalore';
```

No join or `UNNEST` is required because `address` is a single STRUCT rather than an array.

[data-warehouse-diagram:bq-nested-struct]

### 2.4 Can a STRUCT contain another STRUCT?

Yes. BigQuery supports multilevel hierarchical structures.

```sql
CREATE TABLE ecommerce.customers_v2 (
    customer_id INT64,
    profile STRUCT<
        name STRING,
        contact STRUCT<
            email STRING,
            phone STRING
        >,
        address STRUCT<
            city STRING,
            country STRING
        >
    >
);
```

Query:

```sql
SELECT
    customer_id,
    profile.name,
    profile.contact.email,
    profile.address.city
FROM ecommerce.customers_v2;
```

BigQuery supports up to **15 levels of nested RECORD fields**.

## 3. What is the ARRAY data type?

An `ARRAY` is an ordered collection of zero or more elements of the same data type.

It is used to represent multiple values associated with a parent record.

For example:

```sql
SELECT ['Python', 'Scala', 'SQL'] AS skills;
```

The data type is:

```text
ARRAY<STRING>
```

BigQuery supports different array element types:

| Data type            | Example use case   |
| -------------------- | ------------------ |
| `ARRAY<STRING>`      | Product tags       |
| `ARRAY<INT64>`       | Product IDs        |
| `ARRAY<DATE>`        | Transaction dates  |
| `ARRAY<FLOAT64>`     | Sensor readings    |
| `ARRAY<STRUCT<...>>` | Order items        |
| `ARRAY<BOOL>`        | Validation results |

### 3.1 Creating a table with ARRAY fields

```sql
CREATE TABLE ecommerce.customer_preferences (
    customer_id INT64,
    preferred_categories ARRAY<STRING>,
    favorite_product_ids ARRAY<INT64>
);
```

Insert records:

```sql
INSERT INTO ecommerce.customer_preferences
VALUES (
    101,
    ['Electronics', 'Books', 'Fitness'],
    [1001, 1002, 1003]
);
```

### 3.2 Accessing individual array elements

BigQuery supports zero-based and one-based array indexing.

```sql
SELECT
    customer_id,
    preferred_categories[OFFSET(0)] AS first_category,
    preferred_categories[ORDINAL(2)] AS second_category
FROM ecommerce.customer_preferences;
```

| Function          | Behaviour                        |
| ----------------- | -------------------------------- |
| `OFFSET(0)`       | Returns the first element        |
| `ORDINAL(1)`      | Returns the first element        |
| `SAFE_OFFSET(0)`  | Returns NULL if index is invalid |
| `SAFE_ORDINAL(1)` | Returns NULL if index is invalid |

In production, I generally prefer safe indexing when array lengths vary.

```sql
SELECT
    preferred_categories[SAFE_OFFSET(5)]
FROM ecommerce.customer_preferences;
```

This returns `NULL` rather than failing the query when the requested element is unavailable.

[data-warehouse-diagram:bq-nested-array]

### 3.3 Important ARRAY functions

| Function            | Purpose                                |
| ------------------- | -------------------------------------- |
| `ARRAY_LENGTH()`    | Number of elements                     |
| `ARRAY_AGG()`       | Converts multiple values into an array |
| `ARRAY_CONCAT()`    | Combines arrays                        |
| `ARRAY_TO_STRING()` | Converts an array into a string        |
| `ARRAY_REVERSE()`   | Reverses element order                 |
| `ARRAY_SLICE()`     | Extracts a portion of an array         |
| `ARRAY_FIRST()`     | Returns the first element              |
| `ARRAY_LAST()`      | Returns the last element               |
| `GENERATE_ARRAY()`  | Generates a numeric sequence           |
| `UNNEST()`          | Converts array elements into rows      |

Example:

```sql
SELECT
    customer_id,
    ARRAY_LENGTH(preferred_categories) AS category_count,
    ARRAY_TO_STRING(preferred_categories, ', ') AS categories
FROM ecommerce.customer_preferences;
```

| customer_id | category_count | categories                  |
| ----------- | -------------- | --------------------------- |
| 101         | 3              | Electronics, Books, Fitness |

### 3.4 Can an ARRAY contain another ARRAY?

BigQuery does not directly support arrays of arrays.

Invalid:

```text
ARRAY<ARRAY<INT64>>
```

However, an array can contain a STRUCT that contains another array.

Valid:

```text
ARRAY<
    STRUCT<
        category STRING,
        product_ids ARRAY<INT64>
    >
>
```

This allows complex multilevel one-to-many relationships. SAFE_OFFSET/SAFE_ORDINAL protect out-of-range indexing; ARRAY_FIRST/ARRAY_LAST still require an empty-array check or suitable safe access. A NULL-valued field inside a STRUCT differs from a NULL array element. Final arrays written or returned by BigQuery cannot contain NULL elements, even though nullable fields within a present STRUCT are allowed. [Array type and null behavior](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/data-types#array_type).

## 4. What is the difference between nested and repeated fields?

A nested field represents a hierarchy of attributes, whereas a repeated field represents multiple values of an attribute.

| Characteristic        | Nested field              | Repeated field  | Nested and repeated          |
| --------------------- | ------------------------- | --------------- | ---------------------------- |
| GoogleSQL type        | STRUCT                    | ARRAY           | ARRAY of STRUCT              |
| Schema representation | RECORD                    | REPEATED mode   | REPEATED RECORD              |
| Relationship          | Single composite entity   | One-to-many     | One-to-many complex entities |
| Number of values      | One STRUCT, possibly NULL | Zero or more    | Zero or more STRUCTs         |
| Access method         | Dot notation              | Index or UNNEST | UNNEST and dot notation      |
| Example               | Customer address          | Phone numbers   | Order items                  |

[data-warehouse-diagram:bq-nested-types]

### 4.1 BigQuery schema representation

At the BigQuery API level, fields have a type and mode.

| Mode       | Meaning                           |
| ---------- | --------------------------------- |
| `NULLABLE` | Field can contain a value or NULL |
| `REQUIRED` | Field must contain a value        |
| `REPEATED` | Field contains an array of values |

For example:

```json
[
  {
    "name": "customer_id",
    "type": "INTEGER",
    "mode": "REQUIRED"
  },
  {
    "name": "address",
    "type": "RECORD",
    "mode": "NULLABLE",
    "fields": [
      {
        "name": "city",
        "type": "STRING"
      },
      {
        "name": "country",
        "type": "STRING"
      }
    ]
  },
  {
    "name": "phone_numbers",
    "type": "STRING",
    "mode": "REPEATED"
  }
]
```

A RECORD with `REPEATED` mode corresponds to an `ARRAY<STRUCT>` in GoogleSQL.

## 5. How do you create nested and repeated structures in BigQuery?

Consider a production e-commerce order table.

### 5.1 Create the table

```sql
CREATE TABLE ecommerce.orders_nested (
    order_id INT64,
    order_date DATE,
    customer_id INT64,

    customer STRUCT<
        customer_name STRING,
        email STRING,
        country STRING
    >,

    shipping_address STRUCT<
        city STRING,
        state STRING,
        postal_code STRING
    >,

    items ARRAY<
        STRUCT<
            line_item_id INT64,
            product_id INT64,
            product_name STRING,
            quantity INT64,
            unit_price NUMERIC
        >
    >,

    payment STRUCT<
        payment_method STRING,
        payment_status STRING,
        total_amount NUMERIC
    >
)
PARTITION BY order_date
CLUSTER BY customer_id, order_id;
```

The grain of this table is **one row per order**, irrespective of how many products the order contains.

[data-warehouse-diagram:bq-nested-parent-grain]

Notice that `customer_id` is stored as a top-level scalar column. BigQuery clustering columns must be top-level, non-repeated fields of supported types.

### 5.2 Insert sample data

```sql
INSERT INTO ecommerce.orders_nested
VALUES (
    1001,
    DATE '2026-12-01',
    101,

    STRUCT(
        'Rahul',
        'rahul@example.com',
        'India'
    ),

    STRUCT(
        'Bangalore',
        'Karnataka',
        '560001'
    ),

    [
        STRUCT(
            1, 501, 'Laptop',
            1, NUMERIC '50000'
        ),
        STRUCT(
            2, 502, 'Mouse',
            2, NUMERIC '500'
        )
    ],

    STRUCT(
        'UPI',
        'SUCCESS',
        NUMERIC '51000'
    )
);
```

### 5.3 Query nested information without flattening

```sql
SELECT
    order_id,
    customer.customer_name,
    shipping_address.city,
    payment.payment_method,
    payment.total_amount,
    ARRAY_LENGTH(items) AS line_item_count
FROM ecommerce.orders_nested;
```

| order_id | customer_name | city      | payment_method | total_amount | line_item_count |
| -------- | ------------- | --------- | -------------- | ------------ | --------------- |
| 1001     | Rahul         | Bangalore | UPI            | 51000        | 2               |

This query does not require joining customer, shipping, payment, or order-item tables.

## 6. How does UNNEST work in BigQuery?

`UNNEST` converts an array into a relational set of rows, with one row for each array element.

It is commonly used when analytical processing requires individual array elements rather than the parent record.

### 6.1 Simple UNNEST example

```sql
SELECT skill
FROM UNNEST(['Python', 'Scala', 'SQL']) AS skill;
```

Output:

| skill  |
| ------ |
| Python |
| Scala  |
| SQL    |

The array containing three elements becomes three output rows.

### 6.2 UNNEST an ARRAY of STRUCT

```sql
SELECT
    o.order_id,
    o.customer.customer_name,
    item.product_id,
    item.product_name,
    item.quantity,
    item.unit_price
FROM ecommerce.orders_nested AS o
CROSS JOIN UNNEST(o.items) AS item;
```

Output:

| order_id | customer_name | product_id | product_name | quantity | unit_price |
| -------- | ------------- | ---------- | ------------ | -------- | ---------- |
| 1001     | Rahul         | 501        | Laptop       | 1        | 50000      |
| 1001     | Rahul         | 502        | Mouse        | 2        | 500        |

[data-warehouse-diagram:bq-nested-flatten]

The supplied order 1001 belongs to Rahul and contains Laptop (one × ₹50,000) and Mouse (two × ₹500). Flattening items creates two result rows with repeated order/customer attributes; it does not duplicate the stored order.

Parent attributes are logically repeated for each child element in the query result.

`UNNEST` does not permanently modify the stored table. It changes the logical result of the query.

### 6.3 CROSS JOIN UNNEST vs LEFT JOIN UNNEST

Consider the following orders:

| order_id | items         |
| -------- | ------------- |
| 1001     | Laptop, Mouse |
| 1002     | Keyboard      |
| 1003     | Empty array   |

Using `CROSS JOIN UNNEST`:

```sql
SELECT
    o.order_id,
    item.product_name
FROM ecommerce.orders_nested AS o
CROSS JOIN UNNEST(o.items) AS item;
```

Output:

| order_id | product_name |
| -------- | ------------ |
| 1001     | Laptop       |
| 1001     | Mouse        |
| 1002     | Keyboard     |

Order 1003 disappears because it has no array elements.

To preserve such parent records, use a correlated `LEFT JOIN`.

```sql
SELECT
    o.order_id,
    item.product_name
FROM ecommerce.orders_nested AS o
LEFT JOIN UNNEST(o.items) AS item ON TRUE;
```

Output:

| order_id | product_name |
| -------- | ------------ |
| 1001     | Laptop       |
| 1001     | Mouse        |
| 1002     | Keyboard     |
| 1003     | NULL         |

| Operation           | Empty array behaviour |
| ------------------- | --------------------- |
| `CROSS JOIN UNNEST` | Removes parent row    |
| `INNER JOIN UNNEST` | Removes parent row    |
| `LEFT JOIN UNNEST`  | Preserves parent row  |

This distinction is important for financial reporting, order reconciliation, customer counts, and completeness checks.

[data-warehouse-diagram:bq-nested-join-kind]

### 6.4 Does UNNEST preserve array ordering?

Arrays are ordered, but `UNNEST` does not guarantee the original element order in the resulting rows.

Use `WITH OFFSET` to capture the original zero-based position.

```sql
SELECT
    o.order_id,
    item.product_name,
    position
FROM ecommerce.orders_nested AS o
CROSS JOIN UNNEST(o.items) AS item
WITH OFFSET AS position
ORDER BY o.order_id, position;
```

| order_id | product_name | position |
| -------- | ------------ | -------- |
| 1001     | Laptop       | 0        |
| 1001     | Mouse        | 1        |

This is particularly important when processing sequential data such as clickstreams, navigation paths, ordered transactions, and event sequences.

[data-warehouse-diagram:bq-nested-offsets]

## 7. How do you filter and aggregate nested data efficiently?

One of the biggest advantages of nested data is that you do not always need to flatten it into the main query result.

### 7.1 Find orders containing a particular product

[data-warehouse-diagram:bq-nested-exists]

A straightforward implementation is:

```sql
SELECT DISTINCT
    o.order_id
FROM ecommerce.orders_nested AS o
CROSS JOIN UNNEST(o.items) AS item
WHERE item.product_name = 'Laptop';
```

However, this introduces flattened rows and potentially requires deduplication.

An alternative is to use `EXISTS`.

```sql
SELECT
    o.order_id,
    o.customer.customer_name
FROM ecommerce.orders_nested AS o
WHERE EXISTS (
    SELECT 1
    FROM UNNEST(o.items) AS item
    WHERE item.product_name = 'Laptop'
);
```

Advantages:

- Preserves the parent table's grain.
- Avoids producing duplicate parent rows in the result.
- Removes the need for `DISTINCT`.
- Expresses the existence check directly.

### 7.2 Calculate total order value without an external GROUP BY

```sql
SELECT
    o.order_id,
    (
        SELECT SUM(item.quantity * item.unit_price)
        FROM UNNEST(o.items) AS item
    ) AS order_value
FROM ecommerce.orders_nested AS o;
```

Output:

| order_id | order_value |
| -------- | ----------- |
| 1001     | 51000       |

The simple SUM above returns NULL for an empty input and can return a partial known subtotal if some quantities or prices are missing. The revised zero-on-empty variant below preserves unknown item values instead of treating them as zero. It assumes the item collection is already validated as complete; the later items_load_status contract is needed to distinguish a truly empty collection from children that have not arrived. To return zero for a known complete empty order:

```sql
SELECT
    o.order_id,
    CASE
        WHEN ARRAY_LENGTH(o.items) = 0 THEN 0
        WHEN EXISTS (
            SELECT 1
            FROM UNNEST(o.items) AS item
            WHERE item.quantity IS NULL OR item.unit_price IS NULL
        ) THEN NULL
        ELSE (
            SELECT SUM(item.quantity * item.unit_price)
            FROM UNNEST(o.items) AS item
        )
    END AS order_value
FROM ecommerce.orders_nested AS o;
```

This performs an aggregation scoped to each order without requiring an explicit global grouping of line items by order ID.

[data-warehouse-diagram:bq-nested-local-total]

### 7.3 Perform aggregations across all orders

Suppose we want total revenue per product across all customers.

```sql
SELECT
    item.product_id,
    item.product_name,
    SUM(item.quantity) AS units_sold,
    SUM(
        item.quantity * item.unit_price
    ) AS total_revenue
FROM ecommerce.orders_nested AS o
CROSS JOIN UNNEST(o.items) AS item
WHERE o.order_date >= DATE '2026-12-01'
GROUP BY
    item.product_id,
    item.product_name;
```

This query requires cross-order aggregation and may still introduce distributed shuffling.

**Nested data eliminates certain joins and grouping operations, but it does not eliminate all distributed processing.**

### 7.4 Extract a filtered array without flattening the parent row

```sql
SELECT
    o.order_id,
    ARRAY(
        SELECT AS STRUCT item.*
        FROM UNNEST(o.items) AS item
        WITH OFFSET AS position
        WHERE item.unit_price > 1000
        ORDER BY position
    ) AS expensive_items
FROM ecommerce.orders_nested AS o;
```

The result remains one row per order, containing only products whose unit price exceeds ₹1,000. The revised ARRAY subquery preserves original relative order with WITH OFFSET and ORDER BY; filtering alone does not promise element order.

[data-warehouse-diagram:bq-nested-filtered-array]

## 8. How does BigQuery store nested data internally?

BigQuery uses the Dremel execution model and a columnar storage format called Capacitor.

A common misconception is that BigQuery stores an entire nested structure as a serialized JSON object that must be deserialized whenever a query is executed.

That is not how native STRUCT and ARRAY fields are represented.

BigQuery can store individual leaf fields of a hierarchical schema in a columnar representation while retaining information about the original relationships.

### 8.1 Logical hierarchical representation

```text
orders
│
├── order_id
├── order_date
├── customer
│   ├── customer_name
│   ├── email
│   └── country
│
├── items [REPEATED]
│   ├── product_id
│   ├── product_name
│   ├── quantity
│   └── unit_price
│
└── payment
    ├── payment_method
    └── total_amount
```

Conceptually, the leaf fields can be represented as separate columnar paths.

Conceptual columnar representation

Illustration of leaf-column pruning. The actual physical storage layout and encoding are more sophisticated.

[data-warehouse-diagram:bq-nested-columnar]

For example:

```sql
SELECT
    item.product_name,
    item.unit_price
FROM ecommerce.orders_nested AS o
CROSS JOIN UNNEST(o.items) AS item;
```

BigQuery generally needs the relevant product-name and price fields, together with structural metadata, rather than every customer, shipping, and payment attribute.

### 8.2 Definition levels and repetition levels

The Dremel columnar model uses structural encoding concepts called definition and repetition levels.

| Metadata         | Responsibility                                                                       |
| ---------------- | ------------------------------------------------------------------------------------ |
| Definition level | Describes how much of a nested path is defined, including optional or missing values |
| Repetition level | Describes the repeated hierarchy and boundaries between repeated values              |
| Leaf value       | Contains the actual field value                                                      |

Consider:

```text
Order 1001
    Laptop
    Mouse

Order 1002
    Keyboard
```

The product values may conceptually appear as:

```text
Laptop
Mouse
Keyboard
```

Structural metadata allows the engine to determine that Laptop and Mouse belong to order 1001, whereas Keyboard belongs to order 1002.

[data-warehouse-diagram:bq-nested-levels]

These encoding techniques allow nested data to retain columnar storage benefits. Similar concepts are also used in Apache Parquet.

### 8.3 Benefits of this architecture

The architectural benefits include selective leaf-field scanning, compression of homogeneous values, parallel processing, preservation of parent-child relationships, and efficient analytical access to hierarchical data.

Consequently, storing 100 attributes inside a STRUCT does not necessarily mean that all 100 attributes must be scanned when a query references only one of them.

## 9. When would you denormalize data using nested structures?

I would choose nested denormalization when the data has a natural hierarchy, related entities are commonly queried together, and the child collection has a reasonably bounded size.

[data-warehouse-diagram:bq-nested-bounded]

### 9.1 Common use cases

| Parent entity         | Nested or repeated children       |
| --------------------- | --------------------------------- |
| E-commerce order      | Order items, shipping address     |
| Invoice               | Invoice line items, tax details   |
| Financial transaction | Charges, metadata                 |
| Customer profile      | Addresses, contact methods        |
| Website session       | Page views, user interactions     |
| Application log       | Request headers, error attributes |
| Insurance policy      | Coverage details, beneficiaries   |
| Hotel reservation     | Guests, room allocations          |
| Survey response       | Questions and answers             |
| IoT device batch      | Sensor measurements               |

### 9.2 Example: Financial transaction

```sql
CREATE TABLE finance.transactions (
    transaction_id STRING,
    transaction_date DATE,
    account_id STRING,

    merchant STRUCT<
        merchant_id STRING,
        merchant_name STRING,
        category STRING
    >,

    charges ARRAY<
        STRUCT<
            charge_type STRING,
            amount NUMERIC,
            currency STRING
        >
    >,

    authorization STRUCT<
        approval_code STRING,
        authorization_status STRING,
        authorized_at TIMESTAMP
    >
)
PARTITION BY transaction_date
CLUSTER BY account_id;
```

Every transaction contains merchant information, multiple charges, and authorization details.

If those attributes are commonly analyzed together and represent the transaction at the time it occurred, nested storage is a natural choice.

### 9.3 Example: Clickstream session

```sql
CREATE TABLE analytics.sessions (
    session_id STRING,
    user_id STRING,
    session_date DATE,

    device STRUCT<
        device_type STRING,
        operating_system STRING,
        browser STRING
    >,

    events ARRAY<
        STRUCT<
            event_id STRING,
            event_type STRING,
            event_timestamp TIMESTAMP,
            page_url STRING
        >
    >
)
PARTITION BY session_date
CLUSTER BY user_id;
```

To calculate the number of page views per session:

```sql
SELECT
    session_id,
    (
        SELECT COUNTIF(event.event_type = 'page_view')
        FROM UNNEST(events) AS event
    ) AS page_views
FROM analytics.sessions;
```

There is no need to join a session table with an event table for this particular analysis.

However, if sessions are continuously updated with millions of events, a separate event-level table may be a better primary storage model.

### 9.4 When should you avoid nested denormalization?

Avoid embedding child records when they have independent lifecycles, very high cardinality, frequent independent updates, or significantly different retention requirements.

For example, the following is generally a poor design:

```sql
CREATE TABLE finance.accounts (
    account_id STRING,

    all_historical_transactions ARRAY<
        STRUCT<
            transaction_id STRING,
            transaction_timestamp TIMESTAMP,
            amount NUMERIC
        >
    >
);
```

A single bank account could accumulate millions of transactions over several years.

Problems include excessive row sizes, expensive array processing, frequent parent-row updates, poor transaction-level partition pruning, uneven processing across workers, and more complicated retention policies.

A separate transaction fact table partitioned by transaction date would usually be more appropriate.

[data-warehouse-diagram:bq-nested-unbounded]

## 10. How can nested structures reduce distributed joins?

This is one of the most important architectural aspects of nested data in BigQuery.

### 10.1 Traditional distributed join execution

Suppose you have the following tables:

| Table       | Number of rows |
| ----------- | -------------- |
| Customers   | 50 million     |
| Orders      | 1 billion      |
| Order items | 5 billion      |

Consider this query:

```sql
SELECT
    o.order_id,
    SUM(i.quantity * i.unit_price) AS order_value
FROM ecommerce.orders AS o
LEFT JOIN ecommerce.order_items AS i
    ON o.order_id = i.order_id
GROUP BY o.order_id;
```

For a large-to-large distributed hash join, BigQuery may need to:

1. Scan both tables.
2. Apply relevant filters.
3. Hash records using `order_id`.
4. Redistribute records across execution workers.
5. Bring matching keys together.
6. Execute local joins within workers.
7. Perform partial and final aggregations.

Data redistribution consumes network bandwidth, shuffle resources, CPU, and execution time.

### 10.2 Nested execution

If order items are already stored inside their corresponding orders, the query becomes:

```sql
SELECT
    order_id,
    (
        SELECT SUM(item.quantity * item.unit_price)
        FROM UNNEST(items) AS item
    ) AS order_value
FROM ecommerce.orders_nested;
```

The revised normalized example uses LEFT JOIN so orders with no child records are retained, matching the nested example's parent population; both return a NULL SUM for empty child input. This comparison assumes unique, non-null parent order IDs and the same complete child source cut. Neither simple SUM establishes amount completeness by itself. The engine can calculate the order total using its associated child elements without first joining separate distributed tables.

[data-warehouse-diagram:bq-nested-join-locality]

Conceptual execution plans. Nesting removes the need for the parent-child join, although subsequent global operations may still require redistribution.

The main advantage is **data locality at the logical record level**.

Rather than discovering relationships at query time by matching foreign keys, the relationships are already encoded in the stored data.

Google explicitly recommends this strategy for hierarchical datasets that are frequently accessed together.

### 10.3 Does every conventional join require a large shuffle?

No.

BigQuery can use different execution strategies, including broadcast joins.

If a dimension table is sufficiently small, the optimizer may distribute it to workers processing the large fact table.

For example:

```text
Sales fact table:       5 billion rows
Country dimension:            250 rows
```

Joining the country dimension may be relatively inexpensive because the small dimension can be broadcast.

Therefore, denormalizing every dimension is not necessarily beneficial.

### 10.4 Does nesting always reduce query cost?

No. There are several distinct performance considerations.

| Metric                   | Potential effect of nesting                           |
| ------------------------ | ----------------------------------------------------- |
| Bytes scanned            | May decrease or increase depending on accessed fields |
| Shuffle bytes            | Can decrease significantly                            |
| Slot consumption         | Often decreases for parent-child analytics            |
| Query latency            | Can improve                                           |
| Storage consumption      | May increase due to duplicated attributes             |
| Data transformation cost | May increase                                          |
| Update cost              | Can increase for independently changing entities      |

Under on-demand pricing, reducing shuffle alone does not necessarily reduce the billed bytes.

Under capacity-based pricing, reduced computational overhead can improve reservation utilization and potentially reduce additional capacity requirements.

## 11. How would you convert a normalized schema into a nested schema?

Suppose the source database contains separate tables.

```text
customers
orders
order_items
payments
```

We want to create a BigQuery table containing one row per order.

### 11.1 Aggregate child records using ARRAY_AGG

```sql
SELECT
    order_id,
    ARRAY_AGG(
        STRUCT(
            line_item_id,
            product_id,
            product_name,
            quantity,
            unit_price
        )
        ORDER BY line_item_id
    ) AS items
FROM ecommerce.order_items
GROUP BY order_id;
```

`ARRAY_AGG` converts the individual line-item records into arrays grouped by order.

### 11.2 Build the complete nested table

```sql
CREATE OR REPLACE TABLE ecommerce.orders_curated
PARTITION BY order_date
CLUSTER BY customer_id, order_id
AS

WITH aggregated_items AS (
    SELECT
        order_id,
        ARRAY_AGG(
            STRUCT(
                line_item_id,
                product_id,
                product_name,
                quantity,
                unit_price
            )
            ORDER BY line_item_id
        ) AS items
    FROM ecommerce.order_items
    GROUP BY order_id
)

SELECT
    o.order_id,
    o.order_date,
    o.customer_id,

    STRUCT(
        c.customer_name AS customer_name,
        c.email AS email,
        c.country AS country
    ) AS customer,

    IFNULL(i.items, []) AS items

FROM ecommerce.orders AS o

LEFT JOIN ecommerce.customers AS c
    ON o.customer_id = c.customer_id

LEFT JOIN aggregated_items AS i
    ON o.order_id = i.order_id;
```

The CTAS is an approved initial build and replaces its target; it is not an incremental publication protocol. Parent orders and current child/customer state must represent a compatible approved source cut, with the uniqueness contracts stated above. IFNULL(i.items, []) is valid as a known-empty collection only when the authoritative child source is complete for that order. It must not hide pending/failed child ingestion. The different orders_curated output intentionally contains only the listed fields; it is not the complete shipping/payment schema of orders_nested. Notice that order items are aggregated before joining them to the parent orders.

This approach prevents unnecessary multiplication of order records.

### 11.3 Why not join all child tables and aggregate afterward?

Consider an order containing five products and three payment attempts.

If we directly join both child tables using `order_id`, we may generate:

**Five products × three payment attempts = fifteen joined rows.**

The result can duplicate line items and payment records, corrupting revenue calculations.

A safer design is to independently aggregate each child relationship:

[data-warehouse-diagram:bq-nested-child-build]

Then join each aggregated dataset to the parent order.

### 11.4 Where does the join cost go?

Denormalization does not magically remove the cost of constructing relationships.

Instead, it shifts that cost from repeated analytical queries to the data transformation pipeline.

Suppose one nested table is refreshed once per hour and is consumed by hundreds of dashboards throughout the day.

Performing the transformation once and reusing its output may be considerably more efficient than executing the same joins independently for every dashboard query.

## 12. What happens when multiple arrays are unnested together?

This is a common interview question and production issue.

Suppose an order contains:

```text
Items:
    Laptop
    Mouse
    Keyboard

Payments:
    UPI
    Credit card
```

Query:

```sql
SELECT
    o.order_id,
    item.product_name,
    payment.payment_method
FROM ecommerce.orders_complete AS o
CROSS JOIN UNNEST(o.items) AS item
CROSS JOIN UNNEST(o.payments) AS payment;
```

The query produces six rows.

| Product  | Payment method |
| -------- | -------------- |
| Laptop   | UPI            |
| Laptop   | Credit card    |
| Mouse    | UPI            |
| Mouse    | Credit card    |
| Keyboard | UPI            |
| Keyboard | Credit card    |

Every item is combined with every payment.

[data-warehouse-diagram:bq-nested-explosion]

The supplied model has one million orders, five items and three payments per order. Two independent CROSS JOIN UNNEST operations create fifteen million rows, fifteen times the original parent count.

Actual row count is the sum of the product of array lengths for each parent row.

### How would you solve this problem?

Calculate each array's metrics independently.

```sql
SELECT
    o.order_id,

    (
        SELECT SUM(i.quantity * i.unit_price)
        FROM UNNEST(o.items) AS i
    ) AS order_amount,

    (
        SELECT SUM(p.amount)
        FROM UNNEST(o.payments) AS p
        WHERE p.payment_status = 'SUCCESS'
    ) AS paid_amount

FROM ecommerce.orders_complete AS o;
```

This preserves one row per order and prevents accidental Cartesian multiplication. The displayed SUMs still follow SQL null rules; validate child completeness, quantity/amount fields and monetary definitions before using them as certified financial totals. A no-match SUM is NULL, not automatically proof of zero.

[data-warehouse-diagram:bq-nested-independent]

If two arrays are intentionally aligned by position, they can also be matched using their offsets. However, modeling related attributes together inside a single `ARRAY<STRUCT>` is generally safer than maintaining parallel arrays.

## 13. When would a conventional star schema be preferable?

Although BigQuery supports nested structures efficiently, a conventional star schema remains a valid and often preferable analytical model.

### 13.1 What is a star schema?

A star schema contains a central fact table connected to multiple dimension tables.

Fact tables contain measurable business events. Dimension tables provide reusable descriptive context.

### 13.2 Frequently changing dimensions

Suppose we embed customer information into one billion orders.

A customer changes their address, email, or customer segment.

If historical orders must reflect the customer's latest attributes, the denormalized model may require updating every affected order.

With a star schema, the customer dimension can be updated independently.

```sql
UPDATE ecommerce.dim_customer
SET customer_segment = 'PREMIUM'
WHERE customer_id = 101;
```

This is a separate Type 1/current-state dimension illustration with one row per customer. Do not apply this UPDATE to every historical row of the SCD Type 2 table shown next; historical changes require the approved versioning workflow.

However, if the order must retain the customer's attributes at the time of purchase, embedding a historical snapshot can be desirable.

The correct design depends on whether the business requires current-state attributes or historical-state attributes.

[data-warehouse-diagram:bq-nested-snapshot]

### 13.3 Slowly changing dimensions

A star schema is particularly useful for Slowly Changing Dimension Type 2 implementations.

```sql
CREATE TABLE ecommerce.dim_customer (
    customer_key INT64,
    customer_id INT64,
    customer_name STRING,
    customer_segment STRING,
    effective_from TIMESTAMP,
    effective_to TIMESTAMP,
    is_current BOOL
);
```

| customer_key | customer_id | segment  | is_current |
| ------------ | ----------- | -------- | ---------- |
| 10001        | 101         | STANDARD | False      |
| 10002        | 101         | PREMIUM  | True       |

Fact records reference the appropriate surrogate key representing the customer's state at the time of the business event.

This provides consistent historical analysis across multiple business processes.

[data-warehouse-diagram:bq-nested-history]

### 13.4 Conformed dimensions shared across fact tables

Consider an enterprise warehouse containing:

```text
fact_sales
fact_returns
fact_inventory
fact_shipments
fact_payments
```

All these tables may use the same customer, product, location, and calendar dimensions.

Embedding dimension attributes independently into each fact table can introduce inconsistent definitions and increase maintenance overhead.

A shared dimension provides a consistent business representation.

[data-warehouse-diagram:bq-nested-shared-dimension]

### 13.5 BI and reporting tool compatibility

Many enterprise BI environments are designed around conventional dimensional models.

For example, Power BI, Tableau, Looker, and other semantic-layer solutions may be easier to configure around scalar columns and clearly defined fact-to-dimension relationships.

Nested fields are queryable, but they may require additional SQL views, flattening, or semantic-model configuration depending on the connector and tool.

### 13.6 Child entities are independently queried

Suppose most analytical queries are product-centric rather than order-centric.

Typical questions include revenue by product, monthly units sold, profit by category, return rates, and product-level promotion effectiveness.

A line-item fact table may be preferable:

```sql
CREATE TABLE ecommerce.fact_sales (
    line_item_id INT64,
    order_id INT64,
    order_date DATE,
    customer_key INT64,
    product_key INT64,
    quantity INT64,
    revenue NUMERIC
)
PARTITION BY order_date
CLUSTER BY product_key, customer_key;
```

This makes the product identifier a top-level clustering column and avoids repeatedly flattening every order.

### 13.7 Star schemas can already be highly efficient

Small dimensions may be handled efficiently using broadcast strategies. Further denormalizing an already optimized star schema does not guarantee a significant improvement.

Google's BigQuery performance documentation explicitly acknowledges this trade-off.

## 14. Nested schema vs conventional star schema

| Characteristic                       | Nested schema                         | Star schema                       |
| ------------------------------------ | ------------------------------------- | --------------------------------- |
| Data organization                    | Hierarchical records                  | Fact and dimension tables         |
| Join requirements                    | Reduced for embedded entities         | Fact-to-dimension joins           |
| Distributed shuffle                  | Potentially lower                     | Depends on join strategy          |
| Parent-child analytics               | Excellent                             | Requires joins or grouping        |
| Child-level analytics                | May require UNNEST                    | Direct access                     |
| Frequently changing dimensions       | More difficult                        | Easier                            |
| SCD Type 2                           | Possible with snapshots               | Natural fit                       |
| Shared dimensions                    | Potential duplication                 | Reusable dimensions               |
| High-cardinality child relationships | Often unsuitable                      | Generally preferable              |
| Many-to-many relationships           | More complicated                      | Bridge tables supported naturally |
| BI integration                       | May require flattening                | Conventional approach             |
| Data duplication                     | Potentially higher                    | Lower                             |
| Ingestion complexity                 | Requires hierarchical transformations | Independent table pipelines       |
| Independent CDC updates              | More complicated                      | Easier                            |
| Historical consistency               | Natural for embedded snapshots        | Surrogate keys and SCD            |
| Schema maintenance                   | Complex for deep structures           | More modular                      |

**Neither approach is universally better. The decision should depend on the workload, relationship cardinality, update patterns, and analytical requirements.**

[data-warehouse-diagram:bq-nested-choice]

## 15. How would you implement a hybrid architecture in production?

For a large enterprise data platform, I would generally prefer a hybrid architecture rather than completely normalizing or completely denormalizing everything.

[data-warehouse-diagram:bq-nested-hybrid]

Operational databases, APIs and Kafka feed Datastream, Dataflow or approved batch ingestion. Bronze preserves customers_cdc, orders_cdc, order_items_cdc and payments_cdc. Silver standardizes dim_customer/dim_product and fact_order_items/fact_payments. Gold offers nested orders_360, bounded customer_360 and session_analytics alongside dimensional sales, finance and product marts. BI, ML, reporting and applications consume the appropriate governed product.

### Bronze layer

Preserve source-aligned tables and CDC events. This makes independent entity updates, auditing, reconciliation, reprocessing, and replication recovery easier.

### Silver layer

Implement deduplication, data quality validation, schema standardization, business rules, conformed dimensions, and historical tracking.

### Gold layer

Create purpose-built data products.

| Data product             | Grain       | Preferred structure          |
| ------------------------ | ----------- | ---------------------------- |
| Orders 360               | Order       | Nested                       |
| Customer profile         | Customer    | Nested with bounded children |
| Sales reporting          | Order item  | Star schema                  |
| Product performance      | Product/day | Flat aggregate               |
| Financial reconciliation | Transaction | Dimensional or flat          |
| Session analytics        | Session     | Nested                       |
| Event analytics          | Event       | Flat fact table              |

This architecture provides flexibility while maintaining reliable source-of-truth tables.

The downside is additional storage, transformation logic, and the need to monitor consistency between serving models.

## 16. How would you maintain nested tables in a CDC pipeline?

Suppose PostgreSQL contains independent `orders` and `order_items` tables, with CDC changes replicated into BigQuery.

A source update might contain:

```json
{
  "operation": "UPDATE",
  "order_id": 1001,
  "line_item_id": 2,
  "quantity": 5
}
```

The corresponding nested BigQuery order must now reflect the changed quantity.

### 16.1 Option 1: Directly update the repeated field

```sql
UPDATE ecommerce.orders_nested AS o
SET items = ARRAY(
    SELECT AS STRUCT
        item.* REPLACE(
            IF(
                item.line_item_id = 2,
                5,
                item.quantity
            ) AS quantity
        )
    FROM UNNEST(o.items) AS item
    WITH OFFSET AS position
    ORDER BY position
)
WHERE o.order_date = DATE '2026-12-01'
  AND o.order_id = 1001;
```

This sample assignment reconstructs the logical items array with quantity five for line item two and retains the existing element order. It assumes a unique line_item_id within the sample order. It is a one-record mutation illustration, not a source-sequencing or high-throughput CDC protocol; independently authoritative payment totals are not recomputed from this item update.

BigQuery supports DML operations on nested fields and repeated records.

However, executing a separate DML statement for every individual CDC event is generally a poor high-throughput ingestion strategy.

### 16.2 Option 2: Rebuild only affected parent records

A more scalable approach is to identify the orders impacted by incoming CDC changes, reconstruct those orders from current source-aligned tables, and perform a batched `MERGE`.

[data-warehouse-diagram:bq-nested-cdc-flow]

Example:

```sql
MERGE ecommerce.orders_nested AS target
USING (
    SELECT *
    FROM ecommerce.changed_orders_rebuilt
    WHERE order_date >= @start_date
      AND order_date < @end_date
) AS source

ON target.order_id = source.order_id
AND target.order_date = source.order_date
AND target.order_date >= @start_date
AND target.order_date < @end_date

WHEN MATCHED THEN
    UPDATE SET
        customer_id = source.customer_id,
        items = source.items,
        customer = source.customer,
        shipping_address = source.shipping_address,
        payment = source.payment

WHEN NOT MATCHED THEN
    INSERT (
        order_id, order_date, customer_id,
        customer, shipping_address, items, payment
    )
    VALUES (
        source.order_id, source.order_date, source.customer_id,
        source.customer, source.shipping_address, source.items, source.payment
    );
```

The revised MERGE binds typed DATE start_date/end_date parameters to a nonempty approved half-open affected range, assumes immutable order_date, and updates customer_id and shipping_address consistently with customer/items/payment. changed_orders_rebuilt must contain exactly one validated complete reconstruction per order and the full orders_nested schema. Validate target uniqueness and source completeness before execution. A controller must fence concurrent/older publications or enforce authoritative source versions; this MERGE alone does not prevent a stale rebuild overwriting newer state. Parent deletions and partition moves require an explicit separate strategy. Commit source progress only after validated publication.

[data-warehouse-diagram:bq-nested-cdc-publish]

Production considerations include preserving source ordering information, handling late child records, processing deletes, preventing duplicate children, rebuilding arrays deterministically, restricting affected partitions, and recording the CDC processing watermark.

For independently changing, unbounded child entities, I would retain separate source-aligned tables and treat nested tables as downstream serving models.

## 17. How would you optimize nested structures in production?

### 17.1 Define the correct table grain

Every nested table must have an explicitly documented grain.

For an orders table:

```text
One row = One order
```

For a sessions table:

```text
One row = One session
```

This prevents consumers from misunderstanding `COUNT(*)`, parent-level revenue, child-level quantities, and other metrics.

[data-warehouse-diagram:bq-nested-grain]

### 17.2 Avoid unnecessary UNNEST operations

Instead of:

```sql
SELECT
    o.order_id,
    COUNT(*) AS line_item_count
FROM ecommerce.orders_nested AS o
CROSS JOIN UNNEST(o.items)
GROUP BY o.order_id;
```

Use:

```sql
SELECT
    order_id,
    ARRAY_LENGTH(items) AS line_item_count
FROM ecommerce.orders_nested;
```

The second query directly computes the intended metric and preserves orders containing empty arrays.

### 17.3 Avoid SELECT \*

Bad:

```sql
SELECT *
FROM ecommerce.orders_nested;
```

Better:

```sql
SELECT
    order_id,
    customer.customer_name,
    payment.total_amount
FROM ecommerce.orders_nested
WHERE order_date = DATE '2026-12-01';
```

Explicit projection allows the query to avoid accessing unrelated nested fields.

### 17.4 Apply partition filters

```sql
SELECT
    item.product_id,
    SUM(item.quantity) AS total_quantity
FROM ecommerce.orders_nested AS o
CROSS JOIN UNNEST(o.items) AS item
WHERE o.order_date BETWEEN
    DATE '2026-12-01' AND DATE '2026-12-07'
GROUP BY item.product_id;
```

Partition pruning reduces the parent records and corresponding child data that must be processed.

### 17.5 Monitor array cardinality

```sql
SELECT
    COUNT(*) AS total_orders,

    AVG(
        ARRAY_LENGTH(items)
    ) AS average_items,

    MAX(
        ARRAY_LENGTH(items)
    ) AS max_items,

    APPROX_QUANTILES(
        ARRAY_LENGTH(items), 100
    )[OFFSET(99)] AS p99_items

FROM ecommerce.orders_nested
WHERE order_date = DATE '2026-12-01';
```

Suppose the results are:

| Metric                  | Value   |
| ----------------------- | ------- |
| Average items per order | 5       |
| P99 items per order     | 25      |
| Maximum items per order | 500,000 |

Even though the average is small, the maximum suggests an exceptional record or a potential modeling issue.

Very large arrays may create processing skew and resource pressure. There is no universal ideal array size; the correct threshold depends on element size, query patterns, and row-size constraints.

[data-warehouse-diagram:bq-nested-cardinality]

### 17.6 Prevent double-counting parent-level metrics

Consider:

```sql
SELECT
    SUM(o.payment.total_amount)
FROM ecommerce.orders_nested AS o
CROSS JOIN UNNEST(o.items) AS item;
```

For an order worth ₹51,000 with two line items, this query could contribute ₹1,02,000 because the parent-level amount appears in two flattened rows.

[data-warehouse-diagram:bq-nested-double-count]

The order-level amount ₹51,000 appears in both flattened item rows, so summing it afterward contributes ₹102,000 for this order.

Correct order-level revenue:

```sql
SELECT SUM(payment.total_amount)
FROM ecommerce.orders_nested;
```

Correct item-level revenue:

```sql
SELECT
    SUM(item.quantity * item.unit_price)
FROM ecommerce.orders_nested AS o
CROSS JOIN UNNEST(o.items) AS item;
```

The two amounts may differ legitimately if taxes, discounts, fees, or other adjustments are involved.

### 17.7 Manage schema evolution

Nested data introduces additional schema-evolution considerations.

BigQuery supports several compatible schema changes, such as adding nullable nested fields.

For example, adding a `discount_amount` field to an order item can generally be managed as an additive schema change.

However, changing a scalar field into an array, or changing incompatible data types, may require a table migration or reconstruction.

In production, I would maintain explicit schema contracts, perform compatibility validation before deployments, and avoid uncontrolled schema inference for important curated tables.

### 17.8 Handle empty arrays and NULL values

The status-field snippet below is a proposed schema extension, not an ALTER TABLE statement or a field already present in the earlier sample DDL. Production publication should set COMPLETE only after the authoritative child population and quality checks are satisfied.

An empty array and a NULL array can behave differently within SQL expressions, although NULL arrays are normalized to empty arrays when written to BigQuery tables.

For business scenarios requiring a distinction between:

```text
No order items exist.
```

and:

```text
Order items have not arrived yet.
```

I would use an explicit state field:

```text
items_load_status STRING
```

Possible values:

```text
PENDING
COMPLETE
FAILED
```

This is more reliable than inferring pipeline completeness solely from the array value.

[data-warehouse-diagram:bq-nested-completeness]

## 18. How would you benchmark nested tables against normalized tables?

I would not assume that a nested model is faster simply because it eliminates joins.

I would create representative versions of both data models and execute equivalent queries.

### 18.1 Benchmark metrics

| Metric                      | What it measures                              |
| --------------------------- | --------------------------------------------- |
| `total_bytes_processed`     | Logical data processed                        |
| `total_bytes_billed`        | Data billed under applicable pricing          |
| `total_slot_ms`             | Compute resource consumption                  |
| `shuffleOutputBytes`        | Intermediate distributed data movement        |
| `shuffleOutputBytesSpilled` | Shuffle data spilled                          |
| Execution duration          | End-to-end query runtime                      |
| Records read/written        | Stage-level processing volume                 |
| Cache hit                   | Whether cached results affected the benchmark |

### 18.2 Monitor using INFORMATION_SCHEMA

```sql
SELECT
    project_id,
    job_id,
    creation_time,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms,
    total_bytes_processed IS NULL AS processed_bytes_unknown,
    total_bytes_billed IS NULL AS billed_bytes_unknown,
    total_slot_ms IS NULL AS slot_statistics_unknown,
    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_ms,
    cache_hit

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >=
    TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 1 DAY
    )
  AND job_type = 'QUERY'
  AND state = 'DONE'
  AND error_result IS NULL
  AND COALESCE(statement_type, '') != 'SCRIPT'
  AND cache_hit = FALSE

ORDER BY total_slot_ms DESC;
```

The revised metadata query selects successful, known-uncached, non-SCRIPT query jobs and exposes unknown byte/slot metrics. Filter further by approved job IDs or workload labels when comparing nested and normalized queries; errors and unknown cache states need separate monitoring. Recorded slot_ms describes consumed work, not the reservation invoice. For shuffle-specific metrics, inspect execution stages or job statistics, preserving unavailable/security-hidden statistics as unknown.

### 18.3 Illustrative benchmark

The following numbers are hypothetical and demonstrate what a comparison might look like. They are not measured BigQuery benchmark results.

[data-warehouse-diagram:bq-nested-benchmark]

The hypothetical parent-centric comparison uses normalized versus nested figures of ninety versus twenty-five seconds, three hundred versus fifteen GB shuffle, eighteen million versus five million slot-ms, and 1,200 versus 950 GB scanned. These are not results of tests run here.

For a fair benchmark, I would disable query result caching, apply equivalent filters, validate identical business results, use comparable compute configurations, execute each query multiple times, and compare median and percentile latencies.

I would also include the cost of building and maintaining the nested table in the overall comparison.

## 19. STRUCT and ARRAY vs native JSON data type

BigQuery also supports the native `JSON` data type.

However, a JSON column and an `ARRAY<STRUCT>` column are different design choices.

| Characteristic    | STRUCT / ARRAY                  | JSON                                    |
| ----------------- | ------------------------------- | --------------------------------------- |
| Schema            | Strongly typed                  | Flexible                                |
| Field types       | Predefined                      | Can vary between records                |
| Schema validation | At ingestion and query analysis | Less rigid                              |
| Field access      | Native typed operations         | JSON access functions/operators         |
| Aggregation       | Direct for typed values         | Often requires extraction or conversion |
| Schema evolution  | More controlled                 | More flexible                           |
| Best suited for   | Curated analytical datasets     | Variable or evolving payloads           |

Example JSON table:

```sql
CREATE TABLE raw.application_events (
    event_id STRING,
    event_timestamp TIMESTAMP,
    payload JSON
);
```

Query:

```sql
WITH extracted AS (
    SELECT
        event_id,
        JSON_VALUE(payload, '$.customer.name') AS customer_name,
        JSON_VALUE(payload, '$.amount') AS raw_amount
    FROM raw.application_events
)
SELECT
    event_id,
    customer_name,
    raw_amount,
    SAFE_CAST(raw_amount AS NUMERIC) AS amount,
    CASE
        WHEN raw_amount IS NULL THEN 'MISSING_OR_NONSCALAR'
        WHEN SAFE_CAST(raw_amount AS NUMERIC) IS NULL THEN 'INVALID_NUMERIC'
        ELSE 'VALID'
    END AS amount_status
FROM extracted;
```

The revised extraction retains raw_amount and amount_status so missing/non-scalar and invalid numeric values remain visible instead of silently becoming valid zero. The curated DDL below is a separate target design, not a complete load or validation pipeline.

In a curated table:

```sql
CREATE TABLE curated.application_events (
    event_id STRING,
    event_timestamp TIMESTAMP,

    customer STRUCT<
        customer_id STRING,
        customer_name STRING
    >,

    amount NUMERIC
);
```

I would typically use JSON for heterogeneous raw payloads and strongly typed nested fields for stable, frequently queried business entities.

[data-warehouse-diagram:bq-nested-json]

## 20. Important production mistakes to avoid

| Mistake                                          | Consequence                    | Solution                               |
| ------------------------------------------------ | ------------------------------ | -------------------------------------- |
| Unnesting multiple independent arrays            | Cartesian row explosion        | Aggregate arrays independently         |
| Summing parent metrics after UNNEST              | Double-counted revenue         | Respect table grain                    |
| Using CROSS JOIN for empty arrays                | Missing parent records         | Use LEFT JOIN when required            |
| Embedding millions of children                   | Large rows and processing skew | Separate child fact table              |
| Denormalizing frequently changing dimensions     | Expensive updates              | Shared dimension tables                |
| Assuming UNNEST preserves order                  | Incorrect sequence analysis    | WITH OFFSET and ORDER BY               |
| Using SELECT \*                                  | Unnecessary data scanning      | Select relevant leaf fields            |
| Ignoring partition filters                       | Excessive scanned data         | Filter parent partitions               |
| Adding deeply nested structures unnecessarily    | Difficult maintenance          | Simplify the schema                    |
| Rebuilding the entire table for every CDC update | High transformation cost       | Incrementally rebuild affected parents |
| Assuming nested schemas are always cheaper       | Incorrect cost estimates       | Benchmark representative workloads     |

## 21. Interview-ready summary

**How does BigQuery support nested and repeated data structures, and why are they useful?**

BigQuery supports hierarchical data using native STRUCT and ARRAY data types. A STRUCT groups related attributes into one composite field, whereas an ARRAY represents multiple values of a common type. Combining them through `ARRAY<STRUCT>` allows us to represent one-to-many relationships, such as orders and order items, within a single table.

Internally, BigQuery's Dremel-based columnar architecture preserves the hierarchical relationships while allowing selective access to leaf fields. This provides the benefits of denormalization without requiring every query to scan an entire serialized object.

The `UNNEST` operator converts arrays into rows when child-level analysis is necessary. We can also use correlated subqueries, `EXISTS`, and array functions to process child data without unnecessarily changing the parent grain.

The primary performance advantage is that related parent and child data can be processed together without expensive distributed joins and associated network shuffling. However, operations such as global aggregation, sorting, and joining other tables may still require distributed processing.

I would use nested structures for hierarchical, frequently co-accessed, reasonably bounded datasets such as orders, invoices, customer addresses, and session events.

I would prefer conventional star schemas when dimensions are shared across multiple fact tables, frequently updated, maintained using SCD Type 2, independently replicated through CDC, or consumed by product-centric and cross-business analytical workloads.

In production, I would generally implement a hybrid architecture with source-aligned and dimensional tables as reliable business entities, complemented by purpose-built nested serving tables for high-performance analytical workloads.

**The key architectural principle is to model data around how it is accessed, updated, and analyzed—not simply around how it is represented in the source database.**

### Official documentation

- [Use nested and repeated fields](https://docs.cloud.google.com/bigquery/docs/best-practices-performance-nested)
- [Specify nested and repeated columns](https://docs.cloud.google.com/bigquery/docs/nested-repeated)
- [Work with arrays](https://docs.cloud.google.com/bigquery/docs/arrays)
- [Inside Capacitor](https://cloud.google.com/blog/products/bigquery/inside-capacitor-bigquerys-next-generation-columnar-storage-format)
- [Query plan and timeline](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation)
