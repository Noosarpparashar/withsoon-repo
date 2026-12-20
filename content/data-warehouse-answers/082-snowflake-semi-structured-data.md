# How does Snowflake handle semi-structured data?

Snowflake provides native support for semi-structured data, allowing organizations to ingest, store, transform, and query hierarchical data without converting everything into a predefined relational schema before ingestion.

Snowflake supports formats such as:

- JSON
- Avro
- Parquet
- ORC
- XML

Unlike traditional relational databases, where nested data often needs to be normalized into multiple tables or stored as plain text, Snowflake can store hierarchical data using native data types and query individual elements using SQL.

This is particularly useful for event-driven architectures, Kafka pipelines, CDC workloads, REST API responses, application logs, IoT events, and third-party integrations.

## 1. How does semi-structured data processing work in Snowflake?

Consider an e-commerce order received as a JSON event:

```json
{
  "order_id": 1001,
  "customer": {
    "id": 501,
    "name": "Rahul",
    "city": "Bangalore"
  },
  "items": [
    {
      "product": "Laptop",
      "price": 75000,
      "quantity": 1
    },
    {
      "product": "Mouse",
      "price": 1500,
      "quantity": 2
    }
  ],
  "status": "COMPLETED"
}
```

In a traditional relational architecture, we might create separate tables for customers, orders, and order items before loading this data.

In Snowflake, we can directly ingest the complete document into a `VARIANT` column and extract individual attributes whenever required.

[data-warehouse-diagram:sf-semi-ingestion]

Examples are independent teaching scenarios, not one runnable script. Create source schemas, integrations and appropriate privileges first. Document snippets must be loaded into the stated tables to reproduce results. Query examples using strict casts assume valid typed input; production parsing must track failures explicitly. Normalize timestamp/time-zone contracts before storing timezone-free NTZ values, and aggregate monetary values only within a compatible currency/unit.

This enables a **schema-on-read** approach, where the complete data can be ingested first and its analytical structure determined later.

Snowflake also supports schema-on-write through typed relational columns, making it possible to combine both approaches within the same architecture.

## 2. What are VARIANT, OBJECT, and ARRAY data types?

Snowflake provides three primary semi-structured data types.

| Data type | Description                                                                | Example                    |
| --------- | -------------------------------------------------------------------------- | -------------------------- |
| `VARIANT` | Stores values of different data types, including nested objects and arrays | Complete JSON document     |
| `OBJECT`  | Stores key-value pairs                                                     | Customer information       |
| `ARRAY`   | Stores an ordered collection of elements                                   | List of purchased products |

### 2.1 VARIANT

`VARIANT` is the most flexible semi-structured data type in Snowflake.

It can contain:

- Strings, integers and decimals.
- Boolean values.
- Objects and arrays.
- Nested hierarchical structures.
- JSON null values.

A VARIANT value maintains both its underlying value and its data type.

A VARIANT can hold up to 128 MB uncompressed subject to overhead, but parser/ingestion limits are separate: PARSE_JSON supports up to 64 MB compressed input under its documented limit. Large value support does not imply every producer, connector or parsing route accepts the same size. See [data types](https://docs.snowflake.com/en/sql-reference/data-types-semistructured) and [PARSE_JSON](https://docs.snowflake.com/en/sql-reference/functions/parse_json).

**Creating a table with VARIANT:**

```sql
CREATE TABLE raw_orders (
    ingestion_time TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    payload VARIANT
);
```

**Inserting JSON data:**

```sql
INSERT INTO raw_orders (payload)
SELECT PARSE_JSON('{
    "order_id": 1001,
    "customer": {
        "id": 501,
        "name": "Rahul",
        "city": "Bangalore"
    },
    "items": [
        {"product": "Laptop", "price": 75000, "quantity": 1},
        {"product": "Mouse", "price": 1500, "quantity": 2}
    ],
    "status": "COMPLETED"
}');
```

`PARSE_JSON()` converts a JSON-formatted string into a native semi-structured value.

An important distinction is that `TO_VARIANT()` applied to a JSON string stores the string as a VARIANT value, whereas `PARSE_JSON()` interprets its hierarchical structure.

```sql
SELECT
    TYPEOF(PARSE_JSON('{"id":1001}')) AS parsed_type,
    TYPEOF(TO_VARIANT('{"id":1001}')) AS converted_type;
```

| PARSED_TYPE | CONVERTED_TYPE |
| ----------- | -------------- |
| OBJECT      | VARCHAR        |

### 2.2 OBJECT

An `OBJECT` represents a collection of key-value pairs.

For a semi-structured OBJECT, keys are strings and values are VARIANT values, allowing different attributes to contain different data types.

```sql
CREATE TABLE customers (
    customer_id NUMBER,
    attributes OBJECT
);
```

Insert an object:

```sql
INSERT INTO customers
SELECT
    501,
    OBJECT_CONSTRUCT(
        'name', 'Rahul',
        'city', 'Bangalore',
        'age', 30,
        'premium_customer', TRUE
    );
```

Query individual attributes:

```sql
SELECT
    customer_id,
    attributes:name::VARCHAR AS customer_name,
    attributes:city::VARCHAR AS city,
    attributes:age::NUMBER AS age
FROM customers;
```

**Output:**

| CUSTOMER_ID | CUSTOMER_NAME | CITY      | AGE |
| ----------- | ------------- | --------- | --- |
| 501         | Rahul         | Bangalore | 30  |

Common OBJECT functions include:

| Function                       | Purpose                                                      |
| ------------------------------ | ------------------------------------------------------------ |
| `OBJECT_CONSTRUCT()`           | Creates an object                                            |
| `OBJECT_INSERT()`              | Adds or updates a key                                        |
| `OBJECT_DELETE()`              | Removes a key                                                |
| `OBJECT_KEYS()`                | Returns available keys                                       |
| `OBJECT_CONSTRUCT_KEEP_NULL()` | Constructs an object while preserving null-valued attributes |

OBJECT is useful for customer preferences, application configuration, dynamic product attributes and metadata.

### 2.3 ARRAY

An `ARRAY` represents an ordered collection of elements. Semi-structured arrays can contain values of different types, including other arrays and objects.

```sql
CREATE TABLE user_preferences (
    user_id NUMBER,
    interests ARRAY
);
```

```sql
INSERT INTO user_preferences
SELECT
    101,
    ARRAY_CONSTRUCT(
        'Finance',
        'Technology',
        'Travel'
    );
```

Access individual elements:

```sql
SELECT
    user_id,
    interests[0]::VARCHAR AS first_interest,
    interests[1]::VARCHAR AS second_interest,
    ARRAY_SIZE(interests) AS total_interests
FROM user_preferences;
```

| USER_ID | FIRST_INTEREST | SECOND_INTEREST | TOTAL_INTERESTS |
| ------- | -------------- | --------------- | --------------- |
| 101     | Finance        | Technology      | 3               |

Array indexing starts at zero.

Common ARRAY functions include:

| Function            | Purpose                       |
| ------------------- | ----------------------------- |
| `ARRAY_CONSTRUCT()` | Creates an array              |
| `ARRAY_SIZE()`      | Returns array size            |
| `ARRAY_APPEND()`    | Appends an element            |
| `ARRAY_CONTAINS()`  | Checks for an element         |
| `ARRAY_DISTINCT()`  | Removes duplicate elements    |
| `ARRAY_AGG()`       | Aggregates rows into an array |
| `ARRAY_SLICE()`     | Extracts part of an array     |
| `FLATTEN()`         | Expands elements into rows    |

### 2.4 Relationship between VARIANT, OBJECT and ARRAY

[data-warehouse-diagram:sf-semi-types]

Snowflake also supports explicitly typed structured data types such as `ARRAY(INTEGER)` and `OBJECT(city VARCHAR)`. These are different from their flexible semi-structured counterparts and are useful when stronger type enforcement is required.

## 3. How does Snowflake store JSON data internally?

A common misconception is that Snowflake simply stores JSON documents as large strings.

Snowflake actually parses the documents into a native hierarchical representation and stores them inside its compressed, columnar micro-partition architecture.

### 3.1 JSON ingestion

Suppose Snowflake receives the following records:

```jsonl
{"id": 1, "city": "Delhi", "amount": 500}
{"id": 2, "city": "Mumbai", "amount": 700}
{"id": 3, "city": "Delhi", "amount": 900}
```

During ingestion, Snowflake parses the documents, identifies attributes and their underlying types, and extracts eligible attributes into an internal columnar representation.

This process is commonly called **subcolumnarization**.

[data-warehouse-diagram:sf-semi-subcolumns]

The example stores id values 1/2/3 (min 1, max 3), city values Delhi/Mumbai/Delhi and amounts 500/700/900 (min 500, max 900). This is a conceptual representation of eligible columnar extraction, not an exposed physical storage layout.

Snowflake can therefore scan an extracted attribute without necessarily traversing the complete JSON document for every record.

### 3.2 Does Snowflake extract every JSON attribute?

No. Internal extraction depends on the characteristics of the data.

Snowflake documents a default extraction limit of 200 elements per partition, per table. Attributes containing explicit JSON nulls or inconsistent underlying data types are examples of elements that are not extracted into separate subcolumns under the documented rules.

**Example 1: Consistent types**

```jsonl
{"amount": 500}
{"amount": 700}
{"amount": 900}
```

All values are numeric, making the attribute a good candidate for columnar extraction.

**Example 2: Inconsistent types**

```jsonl
{"amount": 500}
{"amount": "700"}
{"amount": 900}
```

Here, the same attribute contains both numeric and string values.

**Example 3: Explicit JSON nulls**

```jsonl
{"amount": 500}
{"amount": null}
{"amount": 900}
```

Snowflake must preserve the difference between explicit JSON null and a missing attribute.

[data-warehouse-diagram:sf-semi-extraction]

If an element is not extracted, execution may read/navigate the remaining semi-structured representation for relevant records. The documented default 200-element extraction rule is not a promise of which paths a particular file or partition will expose; verify the actual workload. See [data preparation](https://docs.snowflake.com/en/user-guide/data-load-considerations-prepare).

This can increase CPU utilization, scanned data and execution time.

### 3.3 JSON ingestion using COPY INTO

Create a target table:

```sql
CREATE TABLE raw_events (
    payload VARIANT
);
```

Create a JSON file format:

```sql
CREATE FILE FORMAT json_format
    TYPE = JSON
    STRIP_OUTER_ARRAY = TRUE
    STRIP_NULL_VALUES = FALSE;
```

Create an external stage:

```sql
CREATE STAGE event_stage
    URL = 's3://company-data/events/'
    STORAGE_INTEGRATION = my_s3_integration
    FILE_FORMAT = (FORMAT_NAME = 'json_format');
```

The integration must already exist with approved S3 permissions and allowed locations. A stage name does not itself isolate cloud access. The named FILE_FORMAT example uses the required FORMAT_NAME option.

[data-warehouse-diagram:sf-semi-file-load]

Load the files:

```sql
COPY INTO raw_events
FROM @event_stage
ON_ERROR = ABORT_STATEMENT;
```

`STRIP_OUTER_ARRAY = TRUE` is useful when an input file contains a top-level array of JSON records.

For example:

```json
[
    {"event_id": 101},
    {"event_id": 102},
    {"event_id": 103}
]
```

Instead of retaining the entire outer array as a single value, Snowflake can load the individual records into separate rows.

`STRIP_NULL_VALUES = TRUE` can improve extraction opportunities when explicit nulls have no business meaning. However, it can also remove meaningful null attributes and array elements. Do not enable it blindly, particularly for CDC or partial-update events.

## 4. How do you query JSON data in Snowflake?

Snowflake provides path-navigation operators to access nested attributes.

### 4.1 Accessing top-level attributes

```sql
SELECT
    payload:order_id::NUMBER AS order_id,
    payload:status::VARCHAR AS status
FROM raw_orders;
```

| ORDER_ID | STATUS    |
| -------- | --------- |
| 1001     | COMPLETED |

### 4.2 Accessing nested attributes

```sql
SELECT
    payload:customer.id::NUMBER AS customer_id,
    payload:customer.name::VARCHAR AS customer_name,
    payload:customer.city::VARCHAR AS city
FROM raw_orders;
```

| CUSTOMER_ID | CUSTOMER_NAME | CITY      |
| ----------- | ------------- | --------- |
| 501         | Rahul         | Bangalore |

### 4.3 Accessing array elements

```sql
SELECT
    payload:items[0].product::VARCHAR AS product,
    payload:items[0].price::NUMBER AS price
FROM raw_orders;
```

| PRODUCT | PRICE |
| ------- | ----- |
| Laptop  | 75000 |

### 4.4 Filtering JSON attributes

```sql
SELECT
    payload:order_id::NUMBER AS order_id
FROM raw_orders
WHERE payload:customer.city::VARCHAR = 'Bangalore'
  AND payload:status::VARCHAR = 'COMPLETED';
```

### 4.5 Aggregating JSON attributes

```sql
SELECT
    payload:customer.city::VARCHAR AS city,
    COUNT(*) AS total_orders
FROM raw_orders
GROUP BY city;
```

Snowflake supports both dot notation and bracket notation for navigating semi-structured values. JSON attribute names are case-sensitive, even though unquoted SQL column identifiers generally are not.

For example, the following paths may access different attributes:

```text
payload:customer.name
payload:customer.Name
payload:customer.NAME
```

This distinction becomes important when integrating data from multiple source systems.

## 5. How do FLATTEN and LATERAL FLATTEN work?

### 5.1 What is FLATTEN?

`FLATTEN` is a table function that converts elements of a semi-structured collection into relational rows.

Consider the following array:

```json
["Laptop", "Mouse", "Keyboard"]
```

Query:

```sql
SELECT
    f.index,
    f.value::VARCHAR AS product
FROM TABLE(
    FLATTEN(
        INPUT => PARSE_JSON(
            '["Laptop","Mouse","Keyboard"]'
        )
    )
) f;
```

**Output:**

| INDEX | PRODUCT  |
| ----- | -------- |
| 0     | Laptop   |
| 1     | Mouse    |
| 2     | Keyboard |

[data-warehouse-diagram:sf-semi-flatten]

### 5.2 FLATTEN output columns

The function returns six standard output columns.

| Column  | Description                                                                     |
| ------- | ------------------------------------------------------------------------------- |
| `SEQ`   | Sequence identifier associated with the input row; not guaranteed to be ordered |
| `KEY`   | Attribute name when expanding an object                                         |
| `PATH`  | Location of the expanded element                                                |
| `INDEX` | Array element position                                                          |
| `VALUE` | Expanded element                                                                |
| `THIS`  | Compound value being expanded                                                   |

The function also supports configurable parameters.

| Parameter   | Purpose                                               |
| ----------- | ----------------------------------------------------- |
| `INPUT`     | Value to expand                                       |
| `PATH`      | Nested location to expand                             |
| `OUTER`     | Preserves a row for zero-result expansions            |
| `RECURSIVE` | Enables recursive traversal                           |
| `MODE`      | Controls whether objects, arrays or both are expanded |

### 5.3 What is LATERAL FLATTEN?

A lateral join allows the expression on the right side of the join to reference columns from the input on its left.

When combined with FLATTEN, Snowflake expands the nested elements of each parent record and associates them with that parent.

Consider the `raw_orders` table containing the earlier order document.

```sql
SELECT
    o.payload:order_id::NUMBER AS order_id,
    o.payload:customer.id::NUMBER AS customer_id,
    f.index AS item_index,
    f.value:product::VARCHAR AS product,
    f.value:price::NUMBER(18,2) AS price,
    f.value:quantity::NUMBER AS quantity
FROM raw_orders o,
LATERAL FLATTEN(
    INPUT => o.payload:items
) f;
```

**Output:**

| ORDER_ID | CUSTOMER_ID | ITEM_INDEX | PRODUCT | PRICE | QUANTITY |
| -------- | ----------- | ---------- | ------- | ----- | -------- |
| 1001     | 501         | 0          | Laptop  | 75000 | 1        |
| 1001     | 501         | 1          | Mouse   | 1500  | 2        |

[data-warehouse-diagram:sf-semi-lateral]

Conceptually, the operation is similar to:

```python
for order in orders:
    for item in order["items"]:
        emit(order["order_id"], item)
```

This illustrates the logical behavior, not necessarily Snowflake's physical execution strategy.

For a data engineer familiar with Spark, this is similar to applying `explode()` to an array column in a Spark DataFrame.

### 5.4 FLATTEN vs. LATERAL FLATTEN

| Feature         | FLATTEN                       | LATERAL FLATTEN                                |
| --------------- | ----------------------------- | ---------------------------------------------- |
| Nature          | Table function                | Lateral join using a table function            |
| Purpose         | Expand a collection           | Expand collections correlated with parent rows |
| Standalone JSON | Supported                     | Not necessary                                  |
| Parent columns  | Depends on query context      | Available from preceding table                 |
| Typical use     | Inspecting an object or array | Transforming nested event records              |
| Spark analogy   | Collection expansion          | `explode()` with original columns retained     |

LATERAL is a SQL construct, not a separate JSON-processing function.

### 5.5 Handling empty arrays using OUTER

Suppose we receive an order with no items:

```json
{
    "order_id": 1002,
    "items": []
}
```

With ordinary FLATTEN, this order generates zero item rows.

To retain the parent order:

```sql
SELECT
    o.payload:order_id::NUMBER AS order_id,
    f.value:product::VARCHAR AS product
FROM raw_orders o,
LATERAL FLATTEN(
    INPUT => o.payload:items,
    OUTER => TRUE
) f;
```

| ORDER_ID | PRODUCT |
| -------- | ------- |
| 1001     | Laptop  |
| 1001     | Mouse   |
| 1002     | NULL    |

`OUTER => TRUE` is particularly useful when the absence of children should not remove the parent entity from the output.

It is conceptually similar to explode_outer. An OUTER-generated placeholder is not an actual item; use appropriate child counts/keys instead of COUNT(*) when measuring item counts. Distinguish missing, wrong-type and empty collection states where required.

[data-warehouse-diagram:sf-semi-outer]

### 5.6 Flattening multiple nested arrays

Consider a more complex document:

```json
{
    "customer_id": 501,
    "orders": [
        {
            "order_id": 1001,
            "items": [
                {"product": "Laptop"},
                {"product": "Mouse"}
            ]
        },
        {
            "order_id": 1002,
            "items": [
                {"product": "Keyboard"}
            ]
        }
    ]
}
```

Assuming this document is stored in `raw_customers.payload`:

```sql
SELECT
    c.payload:customer_id::NUMBER AS customer_id,
    o.value:order_id::NUMBER AS order_id,
    i.value:product::VARCHAR AS product
FROM raw_customers c,
LATERAL FLATTEN(
    INPUT => c.payload:orders
) o,
LATERAL FLATTEN(
    INPUT => o.value:items
) i;
```

**Output:**

| CUSTOMER_ID | ORDER_ID | PRODUCT  |
| ----------- | -------- | -------- |
| 501         | 1001     | Laptop   |
| 501         | 1001     | Mouse    |
| 501         | 1002     | Keyboard |

Each successive lateral expression references the previous expansion.

[data-warehouse-diagram:sf-semi-nested]

### 5.7 Recursive FLATTEN

To inspect an entire hierarchical document, use recursive expansion.

```sql
SELECT
    f.path,
    f.key,
    f.index,
    f.value,
    TYPEOF(f.value) AS data_type
FROM raw_orders o,
LATERAL FLATTEN(
    INPUT => o.payload,
    RECURSIVE => TRUE
) f;
```

This is particularly useful for schema discovery, JSON profiling, debugging, and identifying unknown nested attributes.

However, recursive FLATTEN may generate intermediate records for both containers and their descendants. It should be used carefully on large production tables.

### 5.8 Production concern: row explosion

Suppose a table contains millions of JSON records and each record contains multiple nested arrays.

[data-warehouse-diagram:sf-semi-row-explosion]

With 10 million events, 20 child elements and 10 grandchildren per child, two expansions can generate approximately **2 billion intermediate rows**.

This can cause expensive aggregations, large data shuffles, memory pressure, disk spilling and high warehouse costs.

Production best practices include filtering parent records before expansion, expanding only required paths, avoiding unnecessary recursive traversal and incrementally materializing frequently queried child records.

Also be careful when flattening two independent arrays from the same parent. An array containing 20 products and another containing 10 discounts could produce 200 combinations per parent if expanded together without correct correlation.

## 6. When would you store data in VARIANT rather than relational columns?

The decision depends on schema stability, ingestion requirements, query patterns and governance.

### 6.1 When VARIANT is preferred

**A. Frequently evolving source schemas**

An application may initially produce:

```json
{
    "user_id": 101,
    "event_type": "LOGIN"
}
```

A later release introduces new attributes:

```json
{
    "user_id": 101,
    "event_type": "LOGIN",
    "device": "Mobile",
    "browser": "Chrome",
    "ip_address": "192.0.2.10"
}
```

Both documents can coexist in the same VARIANT column without altering the Snowflake table.

**B. Raw data ingestion**

Preserve source events for replay, debugging, audit requirements, backfills and future transformations.

**C. Sparse attributes**

An e-commerce product catalog may contain hundreds of possible attributes, but each product category uses only a subset.

A mobile phone may contain RAM, battery capacity and display size, while clothing contains fabric, color and size.

VARIANT avoids creating hundreds of sparsely populated relational columns.

**D. Unknown analytical requirements**

When ingestion must begin before business users have finalized the analytical model, VARIANT offers flexibility.

**E. Hierarchical data**

Complex nested documents from APIs, application telemetry and CDC connectors can be easier to retain in their original logical structure.

### 6.2 When relational columns are preferred

Relational columns are generally more appropriate when:

- Attributes are frequently used in filters and joins.
- Data types and business definitions are stable.
- BI tools require a predictable schema.
- Strict data-quality validation is required.
- Financial calculations require consistent numeric precision.
- Date and timestamp filtering is common.
- Fine-grained access control and governance are important.

For example:

```sql
CREATE TABLE fact_orders (
    order_id NUMBER,
    customer_id NUMBER,
    order_date DATE,
    order_amount NUMBER(18,2),
    status VARCHAR
);
```

A relational analytical query becomes straightforward:

```sql
SELECT
    order_date,
    SUM(order_amount) AS revenue
FROM fact_orders
WHERE order_date >= '2026-01-01'
GROUP BY order_date;
```

### 6.3 VARIANT vs relational columns

| Factor                         | VARIANT                                  | Relational columns         |
| ------------------------------ | ---------------------------------------- | -------------------------- |
| Schema flexibility             | High                                     | Lower                      |
| Adding source attributes       | Usually no DDL                           | May require DDL            |
| Nested structures              | Native support                           | Often separate tables      |
| Type enforcement               | Requires additional validation           | Stronger                   |
| Query simplicity               | More path expressions and casts          | Standard SQL               |
| Pruning                        | Depends on extraction and layout         | More predictable           |
| BI integration                 | Often requires views                     | Straightforward            |
| Raw data preservation          | Excellent for logical document retention | Requires explicit mapping  |
| Governance                     | More complex for nested attributes       | Easier at column level     |
| Repeated analytical processing | Can be expensive                         | Generally more predictable |

### 6.4 Recommended production approach: hybrid modeling

[data-warehouse-diagram:sf-semi-model-choice]

It is usually unnecessary to choose between completely relational and completely semi-structured storage.

Use strongly typed columns for stable and frequently queried fields, while retaining flexible attributes in VARIANT.

```sql
CREATE TABLE events (
    event_id VARCHAR,
    event_type VARCHAR,
    event_timestamp TIMESTAMP_NTZ,
    event_date DATE,
    tenant_id VARCHAR,
    customer_id NUMBER,
    payload VARIANT,
    ingestion_time TIMESTAMP_NTZ
);
```

[data-warehouse-diagram:sf-semi-hybrid]

This architecture provides a balance between schema flexibility and predictable analytical performance.

## 7. How does semi-structured data affect pruning and performance?

### 7.1 Can Snowflake perform micro-partition pruning on VARIANT?

Yes. Snowflake can leverage statistics on eligible semi-structured attributes to eliminate irrelevant micro-partitions.

Consider a table containing one billion event records.

```sql
SELECT *
FROM raw_events
WHERE payload:customer_id::NUMBER = 501;
```

If Snowflake has useful statistics for the relevant path and the data is organized favorably, it may avoid scanning many irrelevant micro-partitions.

[data-warehouse-diagram:sf-semi-pruning]

Five non-overlapping illustrative ranges are 1–200, 201–400, 401–600, 601–800 and 801–1,000. With usable customer_id statistics, equality to 501 requires the third range: one of five partitions scanned, four pruned (80%). This is not measured scan behavior.

However, efficient extraction and effective pruning are different concepts.

- **Columnar extraction** reduces the amount of data that needs to be read within a partition.
- **Micro-partition pruning** eliminates entire partitions from the scan.

A path can be internally extracted but still have poor pruning if its values are distributed randomly across most partitions.

### 7.2 Why might JSON queries perform poorly?

| Problem                                             | Performance impact                                  |
| --------------------------------------------------- | --------------------------------------------------- |
| Mixed attribute data types                          | Reduces internal extraction opportunities           |
| Explicit JSON nulls                                 | Can prevent subcolumnarization                      |
| Timestamps stored as strings                        | Requires parsing and may weaken efficient filtering |
| Deeply nested structures                            | Additional traversal                                |
| Very large JSON documents                           | Increased I/O and processing                        |
| Repeated FLATTEN operations                         | Intermediate row explosion                          |
| High-cardinality values scattered across partitions | Poor pruning                                        |
| Repeated runtime casting                            | Additional CPU consumption                          |
| Selecting entire payloads                           | More data retrieved than necessary                  |

For regular data with consistent native JSON types, VARIANT performance can be comparable to relational storage. It is incorrect to assume that every VARIANT query will be slower.

### 7.3 Promote frequently accessed attributes to relational columns

Instead of repeatedly querying:

```sql
SELECT COUNT(*)
FROM raw_events
WHERE TRY_TO_TIMESTAMP_NTZ(
    payload:event_timestamp::VARCHAR
) >= '2026-12-01'::TIMESTAMP_NTZ;
```

Create a typed analytical table:

```sql
CREATE TABLE curated_events AS
SELECT
    payload:event_id::VARCHAR AS event_id,
    payload:event_type::VARCHAR AS event_type,
    TRY_TO_TIMESTAMP_NTZ(
        payload:event_timestamp::VARCHAR
    ) AS event_timestamp,
    payload
FROM raw_events;
```

Then query:

```sql
SELECT COUNT(*)
FROM curated_events
WHERE event_timestamp >= '2026-12-01'::TIMESTAMP_NTZ;
```

Advantages include converting timestamps once during transformation, more predictable range filtering, reduced repeated casting and better integration with clustering strategies.

Invalid timestamps converted into SQL NULL by `TRY_TO_TIMESTAMP_NTZ()` should be monitored or quarantined rather than silently accepted.

### 7.4 Use clustering where justified

For a very large event table with frequent date and tenant filters:

```sql
ALTER TABLE events
CLUSTER BY (event_date, tenant_id);
```

Snowflake can also use suitable expressions derived from semi-structured attributes as clustering keys.

For example:

```sql
ALTER TABLE raw_events
CLUSTER BY (
    payload:customer_id::NUMBER
);
```

However, this would require consistent convertible values and a workload that benefits from such organization. Clustering directly on highly granular identifiers can be expensive.

I would normally prefer stable, typed relational attributes for important clustering dimensions and select keys based on actual query patterns.

### 7.5 Use Search Optimization Service

For highly selective lookups against nested JSON attributes, Snowflake's Search Optimization Service can improve performance.

```sql
ALTER TABLE raw_events
ADD SEARCH OPTIMIZATION
ON EQUALITY(payload:event_id);
```

Example query:

```sql
SELECT *
FROM raw_events
WHERE payload:event_id::VARCHAR = 'EVT-123456';
```

This is useful for transaction lookup, event debugging, customer-specific searches and fraud investigation.

Search optimization for these attributes needs an appropriate ON clause and Enterprise Edition or higher. General table-level enablement does not cover semi-structured paths automatically. Benchmark selective lookups against maintenance/storage cost; inspect whether the access path was actually used. See [semi-structured search optimization](https://docs.snowflake.com/en/user-guide/search-optimization/semi-structured-queries).

[data-warehouse-diagram:sf-semi-search]

### 7.6 Materialize frequently flattened structures

Suppose dashboard users repeatedly execute:

```sql
SELECT
    f.value:product::VARCHAR AS product,
    SUM(
        f.value:price::NUMBER(18,2)
        * f.value:quantity::NUMBER
    ) AS revenue
FROM raw_orders o,
LATERAL FLATTEN(
    INPUT => o.payload:items
) f
GROUP BY product;
```

If this query runs hundreds of times per day, Snowflake repeatedly expands the same structures.

Create a relational order-items table instead:

```sql
CREATE TABLE fact_order_items AS
SELECT
    o.payload:order_id::NUMBER AS order_id,
    f.index AS item_index,
    f.value:product::VARCHAR AS product,
    f.value:price::NUMBER(18,2) AS price,
    f.value:quantity::NUMBER AS quantity
FROM raw_orders o,
LATERAL FLATTEN(
    INPUT => o.payload:items
) f;
```

Now the dashboard query becomes:

```sql
SELECT
    product,
    SUM(price * quantity) AS revenue
FROM fact_order_items
GROUP BY product;
```

[data-warehouse-diagram:sf-semi-materialized-items]

Maintain item tables with the complete order/event/item grain, including tenant scope and a stable item identity or a validated ordinal contract. Handle array replacement, removed items, duplicate delivery and source versions; append-only INSERT alone is insufficient for arbitrary CDC corrections. The CTAS above is only an initial materialization.

### 7.7 How would you measure performance?

Disable persisted result reuse during benchmarking:

```sql
ALTER SESSION SET USE_CACHED_RESULT = FALSE;
```

Compare equivalent queries against VARIANT and relational representations using the same warehouse configuration and comparable cache conditions.

```sql
SELECT
    query_id,
    execution_time,
    total_elapsed_time,
    bytes_scanned,
    partitions_scanned,
    partitions_total,
    bytes_spilled_to_local_storage,
    bytes_spilled_to_remote_storage
FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
WHERE start_time >= DATEADD(
    'hour', -24, CURRENT_TIMESTAMP()
)
ORDER BY start_time DESC;
```

Measure partition-pruning effectiveness as:

**Pruning efficiency = (1 − partitions scanned / total partitions) × 100%, for a nonzero total.**

Consider the following hypothetical benchmark.

### VARIANT vs relational performance

[data-warehouse-diagram:sf-semi-benchmark]

Hypothetical equivalent-workload figures: VARIANT 45 seconds, 120 GB and 8,000 partitions; relational representation eight seconds, 15 GB and 1,200 partitions. Ratios are 45/8 = 5.625 (about 5.6×), 87.5% fewer scanned bytes and 85% fewer scanned partitions.

These numbers illustrate how to evaluate the two designs; they are not measured Snowflake benchmark results.

Include transformation/storage/maintenance costs, result equivalence, warehouse/cache state and repeated-run variability. Disabling persisted result reuse does not clear warehouse-local caches. The history query is an inspection starting point; scope a benchmark to recorded query IDs/tags and restore session settings afterward.

## 8. How would you handle evolving JSON schemas?

Schema evolution is one of the most important reasons for supporting semi-structured data.

Consider an application that produces different versions of an order event.

[data-warehouse-diagram:sf-semi-versions]

A VARIANT column can store all four versions.

However, **schema flexibility at the storage layer does not guarantee compatibility at the consumption layer.**

A query such as:

```sql
SELECT payload:amount::NUMBER
FROM raw_orders;
```

will not retrieve the amount from V4 because the attribute has moved.

### 8.1 Handle additive schema changes

When a new attribute is introduced:

```sql
SELECT
    payload:order_id::NUMBER AS order_id,
    payload:currency::VARCHAR AS currency
FROM raw_orders;
```

Older records that do not contain `currency` return SQL NULL for that path.

No modification to the raw VARIANT table is required.

Default values can be applied when permitted by the business contract:

```sql
SELECT
    payload:order_id::NUMBER AS order_id,
    COALESCE(
        payload:currency::VARCHAR,
        'INR'
    ) AS currency
FROM raw_orders;
```

However, defaulting financial records to INR would be incorrect if the source supports multiple currencies and the original currency is unknown.

### 8.2 Handle changing data types

Suppose the amount changes between numeric and string representations.

```jsonl
{"amount": 5000}
{"amount": "7000"}
{"amount": "UNKNOWN"}
```

A strict cast may cause the entire query to fail.

Use safe conversion:

```sql
SELECT
    payload:order_id::NUMBER AS order_id,
    TRY_TO_DECIMAL(
        payload:amount::VARCHAR,
        18,
        2
    ) AS amount
FROM raw_orders;
```

| Source value | Converted amount |
| ------------ | ---------------- |
| 5000         | 5000.00          |
| "7000"       | 7000.00          |
| "UNKNOWN"    | NULL             |

TRY conversion returns NULL for unconvertible input but does not independently validate precision, rounding, allowed ranges, currency or business meaning. Retain the raw value, failure classification and source identity; a safe cast must not silently turn an invalid financial input into a valid amount.

[data-warehouse-diagram:sf-semi-conversion]

For financial data, silently replacing an invalid amount with zero could cause incorrect revenue, balance or regulatory reporting.

### 8.3 Handle renamed or relocated attributes

Suppose the source moves:

```json
{"amount": 5000}
```

to:

```json
{"payment": {"amount": 5000}}
```

A compatibility transformation can support both schemas:

```sql
SELECT
    payload:order_id::NUMBER AS order_id,
    COALESCE(
        TRY_TO_DECIMAL(
            payload:payment.amount::VARCHAR,
            18,
            2
        ),
        TRY_TO_DECIMAL(
            payload:amount::VARCHAR,
            18,
            2
        )
    ) AS amount
FROM raw_orders;
```

This approach works when both attributes have the same business meaning and fallback is acceptable.

COALESCE after TRY conversion can fall back when the new path is explicitly null or invalid, not just missing. Use it only when that behavior is permitted; otherwise select the declared schema version, distinguish path presence/null/type and reject conflicting values.

### 8.4 Introduce schema versioning

A production event should ideally include metadata describing the schema version.

```json
{
    "event_id": "EVT-1001",
    "event_type": "ORDER_CREATED",
    "schema_version": 2,
    "event_timestamp": "2026-12-12T08:30:00Z",
    "data": {
        "order_id": 1001,
        "payment": {
            "amount": 7500,
            "currency": "INR"
        }
    }
}
```

Use version-aware transformation logic:

```sql
SELECT
    payload:event_id::VARCHAR AS event_id,

    CASE payload:schema_version::VARCHAR

        WHEN '1' THEN
            TRY_TO_DECIMAL(
                payload:data.amount::VARCHAR,
                18, 2
            )

        WHEN '2' THEN
            TRY_TO_DECIMAL(
                payload:data.payment.amount::VARCHAR,
                18, 2
            )

        ELSE NULL

    END AS amount

FROM raw_events;
```

Unknown versions should be explicitly flagged and routed for investigation rather than treated as successfully transformed events.

The example matches exact recognized schema-version tokens rather than casting arbitrary values to an integer, avoiding both conversion failures and fractional-value rounding into a supported version. Unknown/missing/invalid versions still need an explicit rejection metric/path; returning a NULL amount is not successful validation. Versioning supports replay only when contracts and transformation versions are retained.

### 8.5 Distinguish JSON null from SQL NULL

Snowflake distinguishes between an explicitly null JSON value and an absent or unknown SQL value.

Consider:

```json
{"phone": null}
```

versus:

```json
{"name": "Rahul"}
```

In the first document, the `phone` attribute is explicitly present and null.

In the second document, the attribute is missing.

```sql
SELECT
    IS_NULL_VALUE(
        PARSE_JSON('{"phone":null}'):phone
    ) AS explicit_json_null,

    PARSE_JSON('{"name":"Rahul"}'):phone
        IS NULL AS missing_value;
```

This distinction is particularly important for CDC.

Suppose a customer currently has a populated phone number.

An event containing:

```json
{"phone": null}
```

might mean clear the existing phone number.

An event containing:

```json
{"city": "Delhi"}
```

might mean update the city without modifying the phone number.

Treating both events identically could lead to unintended data loss.

[data-warehouse-diagram:sf-semi-null-semantics]

### 8.6 Detect new attributes and schema drift automatically

Snowflake can inspect JSON attributes using `OBJECT_KEYS()`, `TYPEOF()` and recursive FLATTEN.

```sql
SELECT
    REGEXP_REPLACE(
        f.path,
        '\\[[0-9]+\\]',
        '[]'
    ) AS normalized_path,

    TYPEOF(f.value) AS data_type,

    COUNT(*) AS occurrences

FROM raw_orders o,

LATERAL FLATTEN(
    INPUT => o.payload,
    RECURSIVE => TRUE
) f

WHERE o.ingestion_time >= DATEADD(
    'day', -1, CURRENT_TIMESTAMP()
)

GROUP BY
    normalized_path,
    data_type;
```

The path normalization prevents every individual array index from being interpreted as a separate schema attribute.

Example output:

| JSON_PATH       | DATA_TYPE | OCCURRENCES |
| --------------- | --------- | ----------- |
| order_id        | INTEGER   | 1,000,000   |
| customer.id     | INTEGER   | 1,000,000   |
| customer.city   | VARCHAR   | 980,000     |
| items[].product | VARCHAR   | 3,500,000   |
| items[].price   | INTEGER   | 3,400,000   |
| items[].price   | VARCHAR   | 100,000     |

This reveals that `items[].price` contains inconsistent types.

[data-warehouse-diagram:sf-semi-drift]

Store observed path/type/occurrence profiles and compare them against approved contracts. Occurrence counts are not automatically per-parent presence rates: array expansion and container rows affect the denominator.

Monitor new fields, missing mandatory fields, type changes, null percentages, array-size distributions and unknown schema versions.

Run profiling incrementally or against representative samples instead of recursively flattening the entire historical dataset every day.

## 9. Does Snowflake support automatic table schema evolution?

Yes. There is an important distinction between two forms of schema evolution.

| Feature                  | VARIANT schema flexibility     | Automatic table schema evolution |
| ------------------------ | ------------------------------ | -------------------------------- |
| New JSON attributes      | Stored inside existing VARIANT | Can create new table columns     |
| Table definition changes | Not required                   | Automatically modified           |
| Target model             | Semi-structured                | Structured or relational         |
| Type normalization       | Application responsibility     | Still requires validation        |
| Typical use              | Raw event ingestion            | Direct structured ingestion      |

Eligible COPY/Snowpipe loads require schema evolution enabled, column-name matching and appropriate privileges. High-performance streaming has its own supported schema-evolution behavior; existing-column type widening and nested structured-field handling are not universal. Check the actual route, table type and configuration. See [automatic schema evolution](https://docs.snowflake.com/en/user-guide/data-load-schema-evolution).

[data-warehouse-diagram:sf-semi-table-evolution]

### Implementation example

```sql
CREATE TABLE structured_orders (
    order_id NUMBER,
    amount NUMBER(18,2)
)
ENABLE_SCHEMA_EVOLUTION = TRUE;
```

The role also needs the ordinary load/stage/database/schema privileges; EVOLVE SCHEMA alone is not sufficient.

Grant the required evolution privilege:

```sql
GRANT EVOLVE SCHEMA
ON TABLE structured_orders
TO ROLE ingestion_role;
```

Load files using column-name matching:

```sql
COPY INTO structured_orders
FROM @event_stage
FILE_FORMAT = (TYPE = JSON)
MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE;
```

If a subsequent file contains a new field:

```json
{
    "order_id": 1002,
    "amount": 7000,
    "currency": "INR"
}
```

Snowflake can add a corresponding column to the target table.

The automatic schema evolution mechanism can also relax certain `NOT NULL` requirements when corresponding columns are missing from incoming files.

However, it is not a universal schema migration mechanism. It does not automatically understand whether a field was renamed, whether units have changed, whether a new nested structure has the same business meaning, or whether an incompatible type change should be accepted.

For enterprise data warehouses, uncontrolled automatic schema evolution should generally be restricted to suitable ingestion layers rather than business-critical fact and dimension tables.

## 10. How would you design a production semi-structured ingestion pipeline?

Consider an enterprise application generating Kafka events with frequently evolving JSON schemas.

I would design the following architecture.

[data-warehouse-diagram:sf-semi-enterprise]

### 10.1 Bronze layer: raw ingestion

```sql
CREATE TABLE bronze_events (
    event_id VARCHAR,
    source_system VARCHAR,
    kafka_topic VARCHAR,
    kafka_partition NUMBER,
    kafka_offset NUMBER,
    schema_version NUMBER,
    ingestion_time TIMESTAMP_NTZ,
    payload VARIANT
);
```

Responsibilities include preserving source event content, capturing ingestion metadata, supporting replay and auditing, and retaining enough information for deduplication.

If exact byte-level preservation is required for legal or forensic purposes, retain the original messages or files in object storage as well. Parsed VARIANT data does not necessarily preserve the original JSON formatting or key ordering.

### 10.2 Silver layer: validation and standardization

```sql
CREATE TABLE silver_orders (
    order_id NUMBER,
    customer_id NUMBER,
    event_id VARCHAR,
    order_timestamp TIMESTAMP_NTZ,
    amount NUMBER(18,2),
    currency VARCHAR,
    status VARCHAR,
    attributes VARIANT,
    ingestion_time TIMESTAMP_NTZ
);
```

Responsibilities include:

- Schema-version-aware parsing and transformation.
- Data-type conversion.
- Mandatory-field validation.
- Deduplication and CDC handling.
- Timestamp and currency standardization.
- Promotion of frequently queried attributes.
- Quarantine of invalid business records.

For Kafka data, the topic, partition and offset together can help identify an individual source record. Business event IDs are also useful for detecting duplicates that arrive at different offsets.

Scope Kafka coordinates to the correct cluster/topic lifecycle and business event identities to their source/tenant. Neither by itself establishes end-to-end exactly-once effects.

### 10.3 Gold layer: analytical modeling

Create business-friendly tables such as:

```text
fact_orders
fact_order_items
dim_customer
dim_product
dim_date
```

The Gold layer should generally expose stable relational schemas and validated business metrics rather than requiring every downstream consumer to understand raw JSON paths.

### 10.4 Incremental transformation

Create a stream on the append-only raw ingestion table:

```sql
CREATE STREAM bronze_events_stream
ON TABLE bronze_events
APPEND_ONLY = TRUE;
```

A Streams and Tasks pipeline can process newly ingested records instead of repeatedly scanning the complete Bronze table.

Typical processing logic:

1. Read new records from the stream.
2. Validate event IDs, schema versions and mandatory attributes.
3. Normalize the relevant JSON paths.
4. Deduplicate records before applying MERGE.
5. Apply valid inserts, updates and deletes according to the source event semantics.
6. Record invalid events in a quarantine table.
7. Monitor reconciliation counts and transformation lag.

Use authoritative source ordering, not arrival time alone. Preserve rejects and required audit writes with accepted-target effects under the intended stream-consuming transaction, or commit a durable batch with explicit downstream recovery. Filtering/LIMIT does not partly consume a stream interval.

[data-warehouse-diagram:sf-semi-transaction]

## 11. Production considerations and common mistakes

| Common mistake                                  | Recommended approach                                 |
| ----------------------------------------------- | ---------------------------------------------------- |
| Store everything as VARCHAR                     | Parse JSON into VARIANT                              |
| Store everything only in VARIANT                | Promote frequently used attributes                   |
| Repeatedly flatten historical data              | Materialize child tables incrementally               |
| Use strict casts on unpredictable values        | Use safe conversions with DQ checks                  |
| Treat missing fields and JSON null as identical | Preserve source-event semantics                      |
| Automatically accept every schema change        | Enforce schema contracts                             |
| Cluster every JSON attribute                    | Select clustering dimensions using workload evidence |
| Enable search optimization everywhere           | Target selective lookup paths                        |
| Flatten independent arrays together             | Validate relationship and cardinality                |
| Expose complete raw payloads to all users       | Apply governed access and curated projections        |
| Assume VARIANT preserves original file bytes    | Archive original files when necessary                |
| Store extremely large collections in one row    | Split documents into appropriate entities            |

### Monitoring metrics

A production semi-structured pipeline should monitor the following:

[data-warehouse-diagram:sf-semi-monitoring]

| Metric                                | Purpose                           |
| ------------------------------------- | --------------------------------- |
| Ingestion latency                     | Source-to-Snowflake freshness     |
| Invalid JSON count                    | Parsing failures                  |
| Unknown schema versions               | Breaking producer changes         |
| Type conversion failures              | Data-quality degradation          |
| Missing mandatory fields              | Contract violations               |
| Payload size distribution             | Detect unexpectedly large records |
| Average and P99 array size            | Predict expansion costs           |
| FLATTEN output-to-input ratio         | Detect row explosion              |
| Duplicate event count                 | Validate ingestion reliability    |
| Partitions scanned                    | Measure pruning effectiveness     |
| Bytes scanned and disk spilling       | Identify inefficient queries      |
| Warehouse credits consumed            | Measure processing costs          |
| Stream backlog and transformation lag | Validate downstream SLAs          |
| Quarantine record count               | Track rejected business records   |

## 12. Important functions for semi-structured data

| Function             | Purpose                                  |
| -------------------- | ---------------------------------------- |
| `PARSE_JSON()`       | Parse JSON text                          |
| `TRY_PARSE_JSON()`   | Parse JSON with error-tolerant behavior  |
| `TO_JSON()`          | Serialize a VARIANT as JSON text         |
| `TO_VARIANT()`       | Convert a value to VARIANT               |
| `TYPEOF()`           | Identify underlying value type           |
| `IS_OBJECT()`        | Check whether a value is an object       |
| `IS_ARRAY()`         | Check whether a value is an array        |
| `IS_NULL_VALUE()`    | Detect explicit JSON null                |
| `GET()`              | Retrieve an element                      |
| `GET_PATH()`         | Retrieve a nested element                |
| `OBJECT_KEYS()`      | Discover object attributes               |
| `OBJECT_CONSTRUCT()` | Construct an object                      |
| `OBJECT_AGG()`       | Aggregate key-value pairs                |
| `ARRAY_CONSTRUCT()`  | Construct an array                       |
| `ARRAY_AGG()`        | Aggregate values into an array           |
| `ARRAY_SIZE()`       | Inspect array size                       |
| `FLATTEN()`          | Expand hierarchical data into rows       |
| `INFER_SCHEMA()`     | Infer schema from supported staged files |
| `STRIP_NULL_VALUE()` | Convert JSON null to SQL NULL            |

## 13. Interview-ready answer

Snowflake handles semi-structured data natively using VARIANT, OBJECT and ARRAY data types. VARIANT can store scalar values as well as nested hierarchical structures, OBJECT represents key-value pairs, and ARRAY represents ordered collections.

Unlike storing JSON as plain text, Snowflake parses it and attempts to extract eligible attributes into an internal columnar representation within micro-partitions. This allows Snowflake to perform efficient scans and pruning on suitable JSON attributes. However, inconsistent data types, explicit JSON nulls, complex nesting and unfavorable data distribution can reduce these benefits.

Snowflake provides path-navigation operators for directly querying JSON attributes and the FLATTEN table function for converting nested collections into relational rows. LATERAL FLATTEN associates each expanded element with its parent record. It is similar in purpose to Spark's explode operation.

I would use VARIANT for raw ingestion, rapidly evolving schemas, sparse attributes and hierarchical source data. For frequently queried attributes, join keys, timestamps, financial measures and business-critical KPIs, I would use strongly typed relational columns.

For schema evolution, I would preserve original logical event content in the Bronze layer, maintain schema versions and data contracts, detect schema drift, perform safe type conversions, and quarantine incompatible records. The Silver layer would standardize the data, while the Gold layer would expose stable fact and dimension tables.

**The key architectural principle is to use semi-structured storage for ingestion flexibility and relational modeling for predictable analytical performance, data quality and governance.**

The examples are illustrative and have not been executed against a live Snowflake account.
