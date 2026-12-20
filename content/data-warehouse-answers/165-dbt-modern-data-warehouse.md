# What is dbt, and how does it fit into a modern data warehouse?

**dbt (data build tool)** is an analytics engineering and data transformation framework that enables data engineers and analytics engineers to transform raw data into reliable, tested, documented, and business-ready datasets using SQL.

## 1. What is dbt?

dbt primarily operates in the **Transformation (T) layer of the ELT architecture**.

Unlike traditional ETL tools, dbt generally does not extract data from source systems or transport it into a data warehouse. Instead, it executes transformations directly within the target data platform, leveraging its native compute capabilities.

dbt supports platforms such as:

- Amazon Redshift
- Snowflake
- Google BigQuery
- Databricks
- PostgreSQL
- Trino
- Apache Spark through compatible adapters

The traditional dbt ecosystem includes dbt Core, an open-source transformation framework, and the managed dbt platform, which provides additional development, orchestration, collaboration, and operational capabilities.

### Where does dbt fit into modern data architecture?

[data-warehouse-diagram:dbt-foundations-architecture]

Airflow can orchestrate ingestion, dbt transformations, validation, and downstream refreshes.

### Example: E-commerce data platform

Suppose an e-commerce company receives the following data every day.

| Source         | Daily records |
| -------------- | ------------- |
| Orders         | 10 million    |
| Payments       | 15 million    |
| Customers      | 500,000       |
| Product events | 100 million   |
| Shipments      | 5 million     |

The ingestion layer loads this data into Snowflake, Redshift, or BigQuery.

dbt then transforms the raw tables into business-ready datasets such as:

| Layer          | Example tables                                 |
| -------------- | ---------------------------------------------- |
| Raw            | `raw.orders`, `raw.payments`                   |
| Staging        | `stg_orders`, `stg_payments`                   |
| Intermediate   | `int_order_payments`                           |
| Dimensions     | `dim_customers`, `dim_products`                |
| Facts          | `fct_orders`, `fct_payments`                   |
| Aggregations   | `agg_daily_revenue`                            |
| Business marts | `mart_finance`, `mart_customer_lifetime_value` |

The resulting datasets can be consumed by Power BI, Tableau, Looker, reporting services, or machine learning pipelines.

The important architectural principle is that **dbt manages the transformation logic, while the data warehouse performs the actual data processing.**

## 2. How is dbt different from traditional ETL tools?

Traditional ETL tools extract data from source systems, transform it using a separate processing engine, and load the transformed data into the target warehouse.

dbt follows an ELT-oriented approach, where data is loaded before transformation.

[data-warehouse-diagram:dbt-foundations-etl-vs-elt]

With dbt, transformation compute is provided by the underlying data platform.

### Comparison

| Feature               | Traditional ETL tools         | dbt                                                   |
| --------------------- | ----------------------------- | ----------------------------------------------------- |
| Architecture          | Typically ETL                 | Primarily ELT                                         |
| Data extraction       | Supported                     | Not a general-purpose extraction tool                 |
| Data ingestion        | Supported                     | Not a general-purpose ingestion tool                  |
| Transformation engine | External or pushdown engine   | Target data platform                                  |
| Development           | GUI, code or mappings         | SQL, YAML, Jinja                                      |
| Version control       | Tool-dependent                | Git-oriented workflow                                 |
| Dependency management | Configured workflows          | Inferred from model references                        |
| Data testing          | Tool-dependent                | Built-in testing framework                            |
| Documentation         | Tool-dependent                | Generated from project metadata                       |
| Lineage               | Tool-dependent                | Automatic dbt resource-level lineage                  |
| Streaming             | Some tools support it         | Primarily batch transformations                       |
| Scalability           | ETL engine or target capacity | Underlying platform capacity                          |
| Infrastructure        | May require dedicated workers | Relatively lightweight dbt runner plus target compute |

Some traditional ETL products also support ELT, pushdown optimization, automated lineage, and Git integration. Therefore, these distinctions are architectural tendencies rather than universal limitations.

### Traditional ETL example

Consider transforming 500 GB of transaction data every day.

[data-warehouse-diagram:dbt-foundations-etl]

The transformation workload runs outside Redshift.

### Equivalent dbt architecture

[data-warehouse-diagram:dbt-foundations-elt]

dbt removes the need for a separate transformation cluster for workloads that the warehouse can efficiently execute.

### How does dbt compare with Spark and Airflow?

| Responsibility                  | dbt                        | Spark                  | Airflow                 |
| ------------------------------- | -------------------------- | ---------------------- | ----------------------- |
| Distributed data processing     | Delegates to target        | Yes                    | No                      |
| SQL transformations             | Yes                        | Yes                    | Delegates               |
| Complex programmatic processing | Limited/platform-dependent | Excellent              | Delegates               |
| Streaming processing            | Not its primary purpose    | Yes                    | Not its primary purpose |
| Data ingestion                  | Limited                    | Yes                    | Orchestrates            |
| Data quality testing            | Built in                   | Custom/framework-based | Orchestrates            |
| Transformation lineage          | Built in                   | Requires integration   | Task-level lineage      |
| Cross-system orchestration      | Limited to its ecosystem   | Limited                | Excellent               |

These tools are complementary rather than direct replacements for one another.

For example:

- Spark processes several terabytes of semi-structured event data.
- dbt builds dimensional models and business metrics inside Redshift.
- Airflow coordinates both workloads.

## 3. What are models, sources, seeds, snapshots, and tests?

These are the fundamental building blocks of a dbt project.

[data-warehouse-diagram:dbt-foundations-resources]

| Resource  | Purpose                                | Typical format                 |
| --------- | -------------------------------------- | ------------------------------ |
| Models    | Transform data                         | SQL, supported Python models   |
| Sources   | Declare upstream datasets              | YAML                           |
| Seeds     | Load small static datasets             | CSV                            |
| Snapshots | Track historical record changes        | YAML or legacy SQL definitions |
| Tests     | Validate data and transformation logic | SQL, YAML                      |
| Macros    | Reuse transformation logic             | SQL + Jinja                    |
| Exposures | Describe downstream consumers          | YAML                           |

### 3.1 Typical dbt project structure

```text
ecommerce_dbt/
│
├── dbt_project.yml
├── packages.yml
│
├── models/
│   ├── staging/
│   │   ├── sources.yml
│   │   ├── stg_orders.sql
│   │   ├── stg_customers.sql
│   │   └── stg_payments.sql
│   │
│   ├── intermediate/
│   │   └── int_order_payments.sql
│   │
│   └── marts/
│       ├── finance/
│       │   ├── fct_orders.sql
│       │   └── agg_daily_revenue.sql
│       ├── dim_customers.sql
│       └── schema.yml
│
├── seeds/
│   └── country_codes.csv
│
├── snapshots/
│   └── customers_snapshot.yml
│
├── macros/
│   └── calculate_net_amount.sql
│
├── tests/
│   └── assert_order_amount_positive.sql
│
└── target/
    ├── manifest.json
    └── run_results.json
```

This structure separates source-specific cleaning, reusable business transformations, analytical models, and testing.

## 4. dbt Models

A model is a transformation definition that describes how an analytical dataset should be produced.

A SQL model typically contains a `SELECT` statement. dbt compiles that statement and generates the appropriate database operations to materialize its results.

### 4.1 Staging model

File: `models/staging/stg_orders.sql`

```sql
with source_data as (

    select *
    from {{ source('ecommerce', 'orders') }}

)

select
    cast(order_id as bigint) as order_id,
    cast(customer_id as bigint) as customer_id,
    cast(order_timestamp as timestamp) as order_timestamp,
    cast(order_amount as decimal(18, 2)) as order_amount,
    lower(trim(order_status)) as order_status,
    updated_at

from source_data
where order_id is not null
```

This model performs:

- Data type standardization.
- Column normalization.
- Basic data cleansing.
- Removal of invalid records.
- Source abstraction.

In production, invalid records should generally be quarantined or captured in a data quality report rather than silently discarded, particularly for financial datasets.

### 4.2 Intermediate model

File: `models/intermediate/int_order_payments.sql`

```sql
with payments as (
    select order_id, sum(payment_amount) as total_paid,
           count(*) - count(payment_amount) as missing_payment_amounts
    from {{ ref('stg_payments') }}
    where payment_status = 'completed'
    group by order_id
)
select o.order_id, o.customer_id, o.order_timestamp, o.order_amount,
       case when p.order_id is null then 0
            when p.missing_payment_amounts = 0 then p.total_paid end as total_paid,
       coalesce(p.missing_payment_amounts, 0) as missing_payment_amounts,
       o.order_status, o.updated_at
from {{ ref('stg_orders') }} o
left join payments p on o.order_id = p.order_id
```

The repaired payment summary also counts missing amounts, so SUM cannot silently turn partially unknown payments into a complete total. No payment rows mean zero only after ingestion completeness has been independently established. Examples assume one approved currency/book and globally unique order/customer IDs; a shared platform needs full tenant keys and currency-scoped calculations. Notice that payments are aggregated to the order grain before joining.

Without this step, multiple payments for a single order could duplicate the order amount and inflate revenue.

[data-warehouse-diagram:dbt-foundations-model-layers]

### 4.3 Data mart model

File: `models/marts/finance/agg_daily_revenue.sql`

```sql
{{ config(materialized='table') }}
select cast(order_timestamp as date) as revenue_date,
       count(*) as total_orders,
       case when count(*) = count(order_amount)
            then sum(order_amount) end as gross_order_value,
       case when count(*) = count(total_paid)
            then sum(total_paid) end as collected_amount,
       count(*) - count(order_amount) as missing_order_amount_rows,
       sum(missing_payment_amounts) as missing_payment_amounts
from {{ ref('int_order_payments') }}
where order_status = 'completed'
group by 1
```

This mart groups by the order date, so collected_amount means payments attributed to orders placed on that date, not cash collected on the settlement date. The revised totals remain NULL with diagnostic counts when required order/payment amounts are missing. Normalize time zones/business calendars, check payment completeness and reconcile the input population before certifying financial output.

In a real finance implementation, recognized revenue, gross order value, cash collected, taxes, and refunds would be defined as separate metrics according to business and accounting rules.

### 4.4 Model materializations

Materialization determines how dbt persists or represents the output of a model.

| Materialization     | Physical representation              | Best use case                       |
| ------------------- | ------------------------------------ | ----------------------------------- |
| `view`              | Database view                        | Lightweight staging transformations |
| `table`             | Physical table                       | Frequently queried datasets         |
| `incremental`       | Incrementally maintained table       | Large fact tables                   |
| `ephemeral`         | Inlined CTE                          | Small reusable SQL transformations  |
| `materialized_view` | Database-managed materialized object | Supported precomputed workloads     |

Support for specific materializations and their behavior depends on the warehouse adapter.

[data-warehouse-diagram:dbt-foundations-materializations]

#### A. View

```sql
{{ config(materialized='view') }}

select *
from {{ source('ecommerce', 'orders') }}
```

Advantages:

- Minimal additional data storage.
- Reflects underlying data changes when queried.
- Fast model creation.

Disadvantages:

- Repeated query-time computation.
- Deeply nested views can create expensive execution plans.

#### B. Table

```sql
{{ config(materialized='table') }}

select
    customer_id,
    sum(order_amount) as lifetime_value

from {{ ref('fct_orders') }}

group by customer_id
```

The table is normally rebuilt when the model executes.

Advantages include predictable query performance and avoiding repeated expensive transformations. The disadvantages are additional storage and potentially expensive rebuilds.

#### C. Incremental model

An incremental model processes a subset of changed data rather than rebuilding the entire dataset.

File: `fct_orders.sql`

```sql
{{
    config(
        materialized='incremental',
        unique_key='order_id',
        incremental_strategy='merge',
        on_schema_change='fail'
    )
}}

select
    order_id,
    customer_id,
    order_timestamp,
    order_amount,
    order_status,
    updated_at

from {{ ref('stg_orders') }}

{% if is_incremental() %}

where updated_at >= (

    select coalesce(
        max(updated_at),
        cast('1900-01-01' as timestamp)
    )
    from {{ this }}

)

{% endif %}
```

This example assumes a source containing one current record per `order_id` and a reliably maintained `updated_at` column, with a warehouse adapter supporting the `merge` strategy.

**First execution:**

The destination table does not exist, so dbt processes the complete dataset.

**Subsequent executions:**

The incremental condition is included in the compiled SQL, and dbt processes qualifying records.

Conceptually, the adapter generates SQL similar to:

```sql
-- Conceptual SQL for the six-column incremental model; adapter syntax varies.
merge into analytics.fct_orders t
using temporary_orders s on t.order_id = s.order_id
when matched then update set
    customer_id = s.customer_id, order_timestamp = s.order_timestamp,
    order_amount = s.order_amount, order_status = s.order_status, updated_at = s.updated_at
when not matched then insert (
    order_id, customer_id, order_timestamp, order_amount, order_status, updated_at
) values (
    s.order_id, s.customer_id, s.order_timestamp, s.order_amount, s.order_status, s.updated_at
);
```

The repaired conceptual MERGE retains all six fields emitted by the incremental model, including customer_id and order_timestamp. The actual SQL varies by adapter.

[data-warehouse-diagram:dbt-foundations-incremental]

### Incremental model performance example

Assume a transaction table has 5 TB of historical data and receives 20 GB of new or updated data every day.

[data-warehouse-diagram:dbt-foundations-volume]

Illustrative estimate assuming effective source pruning. Target scans, MERGE operations, tests, and other overheads are excluded.

Incremental models can significantly reduce processing costs, but dbt does not automatically guarantee incremental correctness or idempotency.

Production considerations include:

- Late-arriving records and lookback windows.
- Deduplication before merging.
- Handling source deletes.
- Reliable ingestion watermarks or CDC sequence numbers.
- Preventing older events from overwriting newer records.
- Target partition pruning.
- Schema evolution.
- Safe historical backfills.
- Protection against accidental full refreshes.

A simple `max(updated_at)` watermark can miss late-arriving records whose timestamps are older than the current maximum. I would use overlapping processing windows or durable ingestion offsets, together with idempotent merge logic.

#### D. Ephemeral model

```sql
{{ config(materialized='ephemeral') }}

select
    customer_id,
    count(*) as order_count

from {{ ref('stg_orders') }}

group by customer_id
```

dbt does not create a separate table or view for this model. Its SQL is incorporated into downstream models as a CTE.

This is useful for small reusable transformations but can become inefficient when complex logic is repeatedly embedded into many downstream queries.

## 5. dbt Sources

A source represents an upstream dataset that is normally created and populated outside dbt.

For example, a Debezium CDC pipeline loads PostgreSQL orders into a warehouse table called `raw.orders`.

Rather than hardcoding the table name in every model, it can be declared as a dbt source.

File: `models/staging/sources.yml`

```yaml
version: 2

sources:
  - name: ecommerce
    schema: raw

    tables:
      - name: orders
        description: Raw orders replicated from PostgreSQL

        config:
          loaded_at_field: ingested_at

          freshness:
            warn_after:
              count: 30
              period: minute

            error_after:
              count: 60
              period: minute

        columns:
          - name: order_id
            data_tests:
              - not_null

      - name: customers

      - name: payments
```

The model references the source using:

```sql
select *
from {{ source('ecommerce', 'orders') }}
```

### Why use sources instead of hardcoded table names?

The `source()` function provides:

- Upstream lineage.
- Centralized dataset configuration.
- Source-level testing.
- Source freshness monitoring.
- Documentation.
- Environment-specific database and schema resolution.

Declaring a source does not create or ingest the source table. That responsibility remains with the upstream data pipeline.

[data-warehouse-diagram:dbt-foundations-sources]

### Source freshness monitoring

```bash
dbt source freshness
```

The source freshness YAML uses config.loaded_at_field (dbt v1.10+) and config.freshness (v1.9+). Pin a compatible dbt/adapter version. [Source freshness configuration](https://docs.getdbt.com/reference/resource-properties/freshness). For the above configuration:

| Time since last ingestion | Result  |
| ------------------------- | ------- |
| 15 minutes                | Pass    |
| 45 minutes                | Warning |
| 90 minutes                | Error   |

For a production dashboard with a one-hour freshness SLA, this check helps prevent transformations from proceeding when the upstream ingestion pipeline is stale.

However, freshness alone does not guarantee ingestion completeness. A single recent record could make a partially loaded source appear fresh. Combine freshness checks with ingestion control totals, batch manifests, partition completeness checks, and reconciliation.

## 6. dbt Seeds

Seeds are small CSV datasets maintained within a dbt project and loaded into the target database.

They are useful for static or infrequently changing reference data.

### Example: Country mapping

File: `seeds/country_codes.csv`

```csv
country_code,country_name,region
IN,India,APAC
US,United States,North America
GB,United Kingdom,Europe
DE,Germany,Europe
JP,Japan,APAC
```

Load the seed:

```bash
dbt seed
```

Reference it in a model:

```sql
select
    c.customer_id,
    c.customer_name,
    s.country_name,
    s.region

from {{ ref('stg_customers') }} c

left join {{ ref('country_codes') }} s
    on c.country_code = s.country_code
```

### Suitable seed datasets

| Dataset                                | Suitable for seeds?                    |
| -------------------------------------- | -------------------------------------- |
| Country code mappings                  | Yes                                    |
| Static business classifications        | Yes                                    |
| Product category mappings              | Yes, if small and infrequently updated |
| Financial reporting classifications    | Yes, with appropriate review           |
| Daily currency exchange rates          | Usually no                             |
| 100 million customer records           | No                                     |
| Frequently changing transaction data   | No                                     |
| Credentials or sensitive customer data | No                                     |

Seeds should generally be small, Git-friendly, and maintained through code reviews.

They are not a replacement for a master data management system or a large-scale data ingestion pipeline.

[data-warehouse-diagram:dbt-foundations-seeds]

## 7. dbt Snapshots

Snapshots capture changes to mutable records over time.

They are particularly useful for implementing **Slowly Changing Dimension Type 2 (SCD Type 2)**.

### 7.1 Business scenario

Suppose a customer changes their city.

Initially, the source table contains:

| customer_id | name  | city  | updated_at |
| ----------- | ----- | ----- | ---------- |
| 101         | Rahul | Delhi | Jan 1      |

On February 15, the customer moves to Mumbai.

The operational database overwrites the existing record:

| customer_id | name  | city   | updated_at |
| ----------- | ----- | ------ | ---------- |
| 101         | Rahul | Mumbai | Feb 15     |

Without historical tracking, the previous city is lost.

A dbt snapshot retains both versions.

### Customer 101 — historical versions

| City   | Valid from | Valid to |
| ------ | ---------- | -------- |
| Delhi  | Jan 1      | Feb 15   |
| Mumbai | Feb 15     | NULL     |

[data-warehouse-diagram:dbt-foundations-scd-history]

### 7.2 Implementing a snapshot

Modern YAML-based snapshot configuration (dbt v1.9+ on a compatible adapter):

File: `snapshots/customers_snapshot.yml`

```yaml
snapshots:
  - name: customers_snapshot

    relation: source('ecommerce', 'customers')

    config:
      schema: snapshots

      unique_key: customer_id

      strategy: timestamp

      updated_at: updated_at

      hard_deletes: invalidate
```

Execute:

```bash
dbt snapshot
```

The snapshot typically maintains metadata columns such as:

| Column           | Purpose                             |
| ---------------- | ----------------------------------- |
| `dbt_scd_id`     | Identifies a historical version     |
| `dbt_updated_at` | Timestamp associated with a version |
| `dbt_valid_from` | Start of validity                   |
| `dbt_valid_to`   | End of validity                     |

The default representation of a current version uses a null dbt_valid_to, although this is configurable. Hard-delete detection needs the complete expected current-state key set; feeding only recently changed keys can incorrectly expire unchanged customers. Review and migrate existing snapshot history when adopting new hard-delete settings.

### 7.3 Snapshot strategies

| Strategy  | Change detection                   | When to use                                   |
| --------- | ---------------------------------- | --------------------------------------------- |
| Timestamp | Uses a reliable `updated_at` field | Source maintains modification timestamps      |
| Check     | Compares specified column values   | Source lacks reliable modification timestamps |

Use the following check-strategy definition as an alternative to the timestamp definition, not as a second snapshot with the same name. For a source without updated_at:

```yaml
snapshots:
  - name: customers_snapshot

    relation: source('ecommerce', 'customers')

    config:
      schema: snapshots

      unique_key: customer_id

      strategy: check

      check_cols:
        - customer_name
        - city
        - customer_status
```

### 7.4 Using snapshots for historical joins

Suppose an order occurred on January 20.

To retrieve the customer's city at the time of the order:

```sql
select
    o.order_id,
    o.order_timestamp,
    o.order_amount,
    c.city

from {{ ref('stg_orders') }} o

left join {{ ref('customers_snapshot') }} c

    on o.customer_id = c.customer_id

    and o.order_timestamp >= c.dbt_valid_from

    and (
        o.order_timestamp < c.dbt_valid_to
        or c.dbt_valid_to is null
    )
```

This returns Delhi rather than Mumbai for the historical transaction.

### 7.5 Snapshots versus CDC

dbt snapshots are not equivalent to log-based CDC.

| Feature              | dbt snapshots          | Log-based CDC                    |
| -------------------- | ---------------------- | -------------------------------- |
| Change detection     | Periodic observation   | Transaction logs                 |
| Intermediate changes | May be missed          | Can capture committed changes    |
| Latency              | Snapshot frequency     | Near-real-time possible          |
| Historical tracking  | Observed row versions  | Change events                    |
| Deletes              | Configurable detection | Delete events                    |
| Source scans         | Often required         | Log-based after initial snapshot |

If every customer change must be captured for regulatory or financial auditing, I would prefer Debezium or another log-based CDC mechanism and use dbt to transform the resulting change history.

Also, snapshot timestamps do not necessarily represent business-effective dates. Late corrections and retroactive changes may require a separate temporal or bitemporal data model.

[data-warehouse-diagram:dbt-foundations-snapshot-vs-cdc]

## 8. dbt Tests

dbt provides a framework for automatically validating data quality and transformation correctness.

There are two major categories:

1. **Data tests:** Validate actual datasets.
2. **Unit tests:** Validate transformation logic using controlled input data.

### 8.1 Built-in generic data tests

dbt provides four standard generic data tests.

| Test              | Purpose                         |
| ----------------- | ------------------------------- |
| `unique`          | Checks for duplicate values     |
| `not_null`        | Checks for missing values       |
| `accepted_values` | Validates allowed values        |
| `relationships`   | Validates referential integrity |

File: `models/marts/schema.yml`

```yaml
version: 2

models:
  - name: fct_orders

    description: One record per order

    columns:
      - name: order_id
        data_tests:
          - unique
          - not_null

      - name: customer_id
        data_tests:
          - not_null

          - relationships:
              arguments:
                to: ref('dim_customers')
                field: customer_id

      - name: order_status
        data_tests:
          - accepted_values:
              arguments:
                values:
                  - completed
                  - pending
                  - cancelled
                  - refunded
```

Execute:

```bash
dbt test
```

### How does a dbt test work internally?

A data test generally compiles into a SQL query that returns records violating an assertion.

For example, a uniqueness test conceptually executes:

```sql
select
    order_id,
    count(*) as record_count

from analytics.fct_orders

where order_id is not null

group by order_id

having count(*) > 1
```

If the query returns no records, the assertion passes.

If it returns violating records, the test fails or warns according to its configured severity and thresholds.

These tests validate data after or around transformation execution. They do not act as continuously enforced database constraints.

[data-warehouse-diagram:dbt-foundations-tests]

### 8.2 Singular data tests

Singular tests are custom SQL queries implementing specific business rules.

File: `tests/assert_order_amount_positive.sql`

```sql
select
    order_id,
    order_amount

from {{ ref('fct_orders') }}

where order_amount < 0
```

Any returned records represent violations.

This assumes the table stores ordinary purchase order amounts and represents refunds separately. If negative values are legitimate in the business model, the test must be adjusted accordingly.

### 8.3 Custom reusable generic tests

Suppose multiple tables contain financial amounts that must be non-negative.

File: `macros/test_non_negative.sql`

```sql
{% test non_negative(model, column_name) %}

select *

from {{ model }}

where {{ column_name }} < 0

{% endtest %}
```

This test can be reused across models.

```yaml
models:
  - name: fct_orders

    columns:
      - name: order_amount
        data_tests:
          - non_negative
          - not_null

  - name: fct_payments

    columns:
      - name: payment_amount
        data_tests:
          - non_negative
          - not_null
```

This avoids repeatedly implementing the same validation logic.

### 8.4 Unit tests

Unit tests verify transformation behavior against known input and expected output rather than relying on current production data.

Consider the following model:

```sql
select
    customer_id,

    case
        when lifetime_value is null then 'unknown'
        when lifetime_value >= 100000 then 'premium'
        else 'standard'
    end as customer_segment

from {{ ref('int_customer_value') }}
```

A unit test could be defined as:

```yaml
unit_tests:
  - name: test_customer_segmentation

    model: dim_customer_segment

    given:
      - input: ref('int_customer_value')

        rows:
          - customer_id: 1
            lifetime_value: 150000

          - customer_id: 2
            lifetime_value: 50000

          - customer_id: 3
            lifetime_value: 100000

          - customer_id: 4
            lifetime_value: 99999
          - customer_id: 5
            lifetime_value: 100001
          - customer_id: 6
            lifetime_value: null

    expect:
      rows:
        - customer_id: 1
          customer_segment: premium

        - customer_id: 2
          customer_segment: standard

        - customer_id: 3
          customer_segment: premium
        - customer_id: 4
          customer_segment: standard
        - customer_id: 5
          customer_segment: premium
        - customer_id: 6
          customer_segment: unknown
```

The revised fixture checks values immediately below, equal to and above ₹1 lakh, plus a missing lifetime value. The CASE keeps missing input as unknown instead of classifying it as standard.

[data-warehouse-diagram:dbt-foundations-unit-tests]

| Characteristic    | Data test                          | Unit test                                 |
| ----------------- | ---------------------------------- | ----------------------------------------- |
| Input             | Actual warehouse data              | Controlled fixtures                       |
| Purpose           | Validate data quality              | Validate transformation logic             |
| Detects           | Duplicates, nulls, invalid records | Incorrect CASE logic, joins, calculations |
| Typical execution | Production and CI                  | Development and CI                        |
| Cost              | Can scan large datasets            | Usually small test datasets               |

### 8.5 Test severity

Not every data quality failure should stop the entire warehouse pipeline.

```yaml
columns:
  - name: order_id

    data_tests:
      - unique:
          config:
            severity: error

      - not_null:
          config:
            severity: error

  - name: customer_email

    data_tests:
      - not_null:
          config:
            severity: warn
```

A duplicate financial transaction identifier should normally block publication, while a missing optional customer email might only generate a warning.

### Production data quality strategy

| Validation               | Example                            | Action                   |
| ------------------------ | ---------------------------------- | ------------------------ |
| Primary key integrity    | Duplicate order ID                 | Fail                     |
| Financial reconciliation | Source and target revenue mismatch | Fail                     |
| Freshness                | Source delayed beyond SLA          | Fail or hold publication |
| Referential integrity    | Unknown customer ID                | Fail or quarantine       |
| Optional attributes      | Missing phone number               | Warn                     |
| Volume anomaly           | Daily records drop by 50%          | Investigate              |
| Schema contract          | Column type unexpectedly changes   | Fail                     |
| Business rule            | Invalid payment status             | Fail or quarantine       |

For multi-terabyte tables, running every data test against the complete historical dataset every hour may be expensive. I would combine frequent incremental checks with periodic full-table validations.

## 9. How does dbt manage transformation dependencies?

One of the most important features of dbt is its ability to construct a **Directed Acyclic Graph (DAG)** from transformation dependencies.

Dependencies are primarily declared through two functions:

```sql
{{ ref('model_name') }}
```

```sql
{{ source('source_name', 'table_name') }}
```

### 9.1 Example dependency graph

[data-warehouse-diagram:dbt-foundations-dag]

For example:

```sql
-- fct_orders.sql

select
    o.*,
    c.customer_segment

from {{ ref('int_order_payments') }} o

left join {{ ref('dim_customers') }} c
    on o.customer_id = c.customer_id
```

The enriched fct_orders definition is an alternative to the earlier six-column incremental example, not a second model file with the same name. Its dim_customers input must contain one approved current row per customer business key, otherwise the join can multiply facts. Use a historical surrogate key or point-in-time join when as-was attribution is required. The earlier relationships test alone does not prove dimension-key uniqueness. dbt understands the declared dependencies among selected resources; a plain dbt run does not automatically select every unselected ancestor.

The `ref()` function also resolves the physical table name based on the current target environment.

### 9.2 How dbt executes a project internally

**1. Parse project**

Read SQL, YAML, macros, configuration and references.

**2. Construct dependency graph**

Identify upstream and downstream relationships.

**3. Select resources**

Determine which models and other resources should execute.

**4. Schedule ready nodes**

Respect dependencies and available execution threads.

**5. Compile and execute SQL**

Render Jinja and submit adapter-specific SQL to the warehouse.

**6. Run validations**

Execute applicable tests when using dbt build.

**7. Generate artifacts**

Record execution status, timings, metadata and lineage.

If independent models can execute concurrently, dbt uses multiple execution threads.

For example:

```yaml
threads: 8
```

This allows dbt to execute up to eight eligible resources concurrently, subject to its dependency graph and available work.

It does not mean that each warehouse query uses only eight CPU threads. dbt concurrency and warehouse-level distributed query execution are separate concepts.

[data-warehouse-diagram:dbt-foundations-execution]

### 9.3 Selective execution

dbt allows you to execute specific models or portions of the dependency graph.

| Command                              | Behavior                                                           |
| ------------------------------------ | ------------------------------------------------------------------ |
| `dbt run`                            | Runs selected SQL/Python models, or all models by default          |
| `dbt run --select fct_orders`        | Runs the specified model                                           |
| `dbt run --select +fct_orders`       | Runs the model and its ancestors                                   |
| `dbt run --select fct_orders+`       | Runs the model and its descendants                                 |
| `dbt run --select +fct_orders+`      | Runs the model, ancestors and descendants                          |
| `dbt build --select tag:finance`     | Builds selected finance resources                                  |
| `dbt build --select state:modified+` | Builds modified resources and descendants using a comparison state |
| `dbt run --exclude tag:expensive`    | Excludes tagged models                                             |

You can visualize the effect of graph selection below.

[data-warehouse-diagram:dbt-foundations-selection]

The pasted selector shows eight of eight nodes selected for +fct_orders+. That count describes the supplied illustrative related graph; the actual selected count depends on project resources and command.

### 9.4 Difference between `dbt run` and `dbt build`

| Resource         | `dbt run`        | `dbt build`      |
| ---------------- | ---------------- | ---------------- |
| Models           | Yes              | Yes              |
| Seeds            | No               | Yes              |
| Snapshots        | No               | Yes              |
| Data tests       | No               | Yes              |
| Unit tests       | No               | Yes              |
| Source freshness | Separate command | Separate command |

`dbt build` is generally preferable for production transformation workflows because it combines selected resource execution and validation in dependency order.

If an upstream resource fails an error-level test, dependent resources can be skipped according to dbt's dependency and test-blocking rules.

However, this does not imply that an entire dbt project executes inside one atomic transaction. Some models may already have been successfully updated when another model fails.

For systems requiring consistent multi-table publication, I would introduce staging schemas, versioned outputs, or a separate controlled publishing step.

[data-warehouse-diagram:dbt-foundations-publication]

## 10. What are Jinja templates and macros?

Jinja is a templating language that enables dynamic SQL generation.

Standard SQL is declarative and does not naturally support reusable code generation patterns such as loops, conditional SQL fragments, and reusable SQL templates.

Jinja provides these capabilities.

### 10.1 Basic Jinja syntax

| Syntax             | Purpose                           |
| ------------------ | --------------------------------- |
| `{{ expression }}` | Evaluate and render an expression |
| `{% statement %}`  | Execute template control logic    |
| `{# comment #}`    | Template comment                  |

### Example: Variables

```sql
{% set tax_rate = 0.18 %}

select
    order_id,
    order_amount,
    order_amount * {{ tax_rate }} as tax_amount

from {{ ref('fct_orders') }}
```

Compiled SQL:

```sql
select
    order_id,
    order_amount,
    order_amount * 0.18 as tax_amount

from analytics.fct_orders
```

For production financial applications, tax rates should normally come from governed, effective-dated reference data rather than being hardcoded in SQL.

### 10.2 Jinja loops

Suppose a model needs to calculate revenue across several payment methods.

```sql
{% set payment_methods = [
    'credit_card',
    'debit_card',
    'upi',
    'cash'
] %}

select
    order_id,

    {% for method in payment_methods %}

    sum(
        case
            when payment_method = '{{ method }}'
            then payment_amount
            else 0
        end
    ) as {{ method }}_amount,

    {% endfor %}

    sum(payment_amount) as total_amount

from {{ ref('stg_payments') }}

group by order_id
```

Jinja expands the loop into multiple SQL expressions.

Adding another payment method only requires modifying the list.

### 10.3 Conditional execution

```sql
select *

from {{ ref('fct_orders') }}

{% if target.name == 'dev' %}

where order_timestamp >=
    current_date - interval '7 days'

{% endif %}
```

In development, this restricts the data to a recent subset. In production, the filter is omitted.

The date syntax in this example follows a PostgreSQL/Redshift-style dialect; other platforms may require adaptation.

## 11. What are dbt macros?

Macros are reusable Jinja-based functions that generate SQL or perform dbt operations.

They help eliminate duplicated business logic across models.

### 11.1 Example: Financial calculation macro

File: `macros/calculate_net_amount.sql`

```sql
{% macro calculate_net_amount(
    gross_amount,
    discount_amount,
    refund_amount
) %}

(
    {{ gross_amount }}
    - {{ discount_amount }}
    - {{ refund_amount }}
)

{% endmacro %}
```

Use the macro inside a model:

```sql
select
    order_id,

    {{ calculate_net_amount(
        'gross_amount',
        'discount_amount',
        'refund_amount'
    ) }} as net_amount

from {{ ref('stg_order_adjustments') }}
```

Compiled SQL:

```sql
select
    order_id,

    (
        gross_amount
        - discount_amount
        - refund_amount
    ) as net_amount

from analytics.stg_order_adjustments
```

The repaired macro propagates NULL when a required amount is unknown, rather than silently substituting zero. Its model uses a separate stg_order_adjustments input containing order_id, gross_amount, discount_amount and refund_amount; the earlier staging projection does not provide all those fields. Apply explicit, reviewed rounding and currency policies. This ensures that the same calculation can be reused consistently.

For regulated financial calculations, null handling and rounding rules should be explicitly validated rather than automatically treating all missing amounts as zero.

[data-warehouse-diagram:dbt-foundations-macros]

### 11.2 Useful built-in dbt functions

| Function             | Purpose                                           |
| -------------------- | ------------------------------------------------- |
| `ref()`              | Reference a dbt resource and establish dependency |
| `source()`           | Reference a declared source                       |
| `config()`           | Configure model behavior                          |
| `var()`              | Retrieve a project variable                       |
| `env_var()`          | Retrieve an environment variable                  |
| `is_incremental()`   | Identify incremental execution conditions         |
| `run_query()`        | Execute SQL from macro logic                      |
| `adapter.dispatch()` | Resolve platform-specific macro implementations   |

### 11.3 Parameterized processing

Define a configurable processing date:

```sql
{{ config(materialized='incremental', incremental_strategy='merge',
          unique_key='order_id', on_schema_change='fail') }}
{% set day = var('processing_date') %}
{% set parsed_day = modules.datetime.datetime.strptime(day, '%Y-%m-%d') %}
{% if parsed_day.strftime('%Y-%m-%d') != day %}
    {{ exceptions.raise_compiler_error('processing_date must be YYYY-MM-DD') }}
{% endif %}
{% if execute and not is_incremental() %}
    {{ exceptions.raise_compiler_error('Date-specific reruns require an initialized incremental target and no full refresh') }}
{% endif %}
select order_id, customer_id, order_timestamp, order_amount, order_status, updated_at
from {{ ref('stg_orders') }}
where cast(order_timestamp as date) = cast('{{ day }}' as date)
```

Execute:

```bash
dbt run \
    --select fct_orders \
    --vars '{"processing_date": "2026-12-12"}'
```

The repaired date-specific example rejects malformed dates and requires an already initialized incremental target during execution. It uses keyed MERGE and the same six fields as the earlier incremental model, so a single-day rerun cannot accidentally rebuild the entire target from only that day. This is an alternative fct_orders implementation for the accompanying command. Source state must be authoritative at a fixed input cut; absent rows, moved dates, deletes and stale CDC versions still need explicit recovery logic.

The model's materialization and merge strategy must also be compatible with date-specific processing so that historical reruns do not accidentally replace unrelated records.

### 11.4 Using macros for warehouse portability

A Redshift SQL function may differ from its BigQuery or Snowflake equivalent.

For example:

| Operation             | Redshift                | BigQuery                         |
| --------------------- | ----------------------- | -------------------------------- |
| Add days              | `DATEADD(day, 7, date)` | `DATE_ADD(date, INTERVAL 7 DAY)` |
| Semi-structured data  | SUPER / PartiQL         | JSON / STRUCT / ARRAY            |
| String aggregation    | LISTAGG                 | STRING_AGG                       |
| Physical optimization | DISTKEY / SORTKEY       | Partitioning / clustering        |

Cross-database macros and adapter dispatch can encapsulate dialect differences.

However, dbt does not automatically make all SQL portable. Platform-specific SQL features, physical designs, data types, and incremental behavior still require testing and adaptation.

[data-warehouse-diagram:dbt-foundations-portability]

### 11.5 dbt packages

dbt packages provide reusable models, macros, tests, and other components.

Common examples include:

| Package                 | Purpose                                         |
| ----------------------- | ----------------------------------------------- |
| `dbt_utils`             | SQL utilities, surrogate keys, additional tests |
| `dbt_date`              | Date-related utilities                          |
| `dbt_expectations`      | Additional data quality assertions              |
| `dbt_project_evaluator` | Project structure and best-practice validation  |

Example package configuration:

```yaml
packages:
  - package: dbt-labs/dbt_utils
    version: 1.3.0
```

Install dependencies:

```bash
dbt deps
```

Use the package:

```sql
select

    {{ dbt_utils.generate_surrogate_key([
        'customer_id',
        'country_code'
    ]) }} as customer_key,

    customer_id,
    country_code

from {{ ref('stg_customers') }}
```

The version above is illustrative, not a recommendation to use that exact version. In production, verify adapter and dbt compatibility, pin tested versions, commit dependency locks, and review external packages before deployment.

### Important performance consideration

Jinja executes at dbt compilation or runtime on the dbt runner, while the resulting SQL executes in the warehouse.

A Jinja loop does not distribute computation across warehouse nodes by itself.

[data-warehouse-diagram:dbt-foundations-jinja]

Similarly, using `run_query()` to fetch large datasets into Jinja or issuing thousands of SQL queries from macros can introduce substantial overhead.

I would use macros for SQL generation and reusable logic, not as a general-purpose data processing engine.

## 12. How does dbt generate documentation and lineage?

dbt generates documentation using project configuration, SQL model definitions, descriptions, dependencies, tests, and database metadata.

This provides a foundation for an automatically maintained data catalog.

### 12.1 Documenting models and columns

File: `models/marts/finance/schema.yml`

```yaml
version: 2

models:
  - name: fct_orders

    description: >
      Order-level fact table containing one record
      per order. Used for sales reporting and
      customer analytics.

    columns:
      - name: order_id

        description: Unique identifier of an order

        data_tests:
          - unique
          - not_null

      - name: customer_id

        description: Identifier of the customer
          who placed the order

      - name: order_amount

        description: >
          Gross order value before discounts,
          refunds and applicable adjustments.

      - name: order_timestamp

        description: Timestamp when the order was placed
```

Documentation becomes part of the same Git repository as transformation logic.

When developers modify a model, the corresponding documentation can be reviewed in the same pull request.

### 12.2 Generating documentation

For a conventional dbt Core workflow:

```bash
dbt docs generate
```

This generates documentation artifacts containing information about the dbt project and warehouse objects.

To serve the documentation locally:

```bash
dbt docs serve --port 8080
```

Open:

```text
http://localhost:8080
```

The documentation interface allows users to explore model definitions, column information, tests, descriptions, and dependencies. The precise documentation commands and experience can differ across dbt versions and runtimes.

### 12.3 What does the generated documentation look like?

[data-warehouse-diagram:dbt-foundations-documentation]

The illustrative enriched fct_orders catalog entry describes an order-grain table owned by Finance Data and refreshed hourly. Its columns include order_id (unique/not null), customer_id (relationship), order_amount (non-negative), order_timestamp (not null) and order_status (accepted values). It lists int_order_payments and dim_customers upstream, and agg_daily_revenue and mart_customer_value downstream. This is a conceptual catalog view, not an actual dbt UI screenshot.

### 12.4 dbt artifacts

dbt generates machine-readable artifacts that can be used by monitoring, governance, and orchestration systems.

| Artifact                 | Purpose                                                                    |
| ------------------------ | -------------------------------------------------------------------------- |
| `manifest.json`          | Models, sources, macros, dependencies, configurations and project metadata |
| `catalog.json`           | Database metadata, column types and relation information                   |
| `run_results.json`       | Execution status, timings and adapter responses                            |
| `sources.json`           | Source freshness results in conventional workflows                         |
| `semantic_manifest.json` | Semantic-layer metadata, where applicable                                  |

These artifacts are especially valuable when integrating dbt with enterprise data catalogs or observability tools. Artifact schemas and available fields vary by dbt version.

### 12.5 Automatic data lineage

Consider this example:

[data-warehouse-diagram:dbt-foundations-lineage]

dbt automatically understands the relationships between its declared sources and models when `ref()` and `source()` are used.

The external PostgreSQL ingestion relationship must be supplied through additional lineage metadata or integrations.

Suppose the upstream orders table changes its `order_amount` data type. The lineage graph helps determine which transformations, reporting tables, and dashboards may be affected.

This is known as **impact analysis**.

### 12.6 dbt Exposures

Exposures describe downstream applications that consume dbt datasets.

```yaml
exposures:
  - name: executive_finance_dashboard

    type: dashboard

    maturity: high

    description: >
      Executive dashboard containing daily revenue,
      collections and order performance metrics.

    depends_on:
      - ref('agg_daily_revenue')
      - ref('fct_orders')

    owner:
      name: Finance Analytics
      email: finance-analytics@example.com
```

This extends dbt lineage to explicitly declared dashboards and applications.

If `fct_orders` fails, the data engineering team can identify downstream business consumers who may be affected.

### 12.7 Limitations of dbt lineage

dbt does not necessarily provide complete enterprise-wide lineage by itself.

| Lineage requirement                     | dbt capability                             |
| --------------------------------------- | ------------------------------------------ |
| Model-to-model relationships            | Built in                                   |
| Source-to-model relationships           | Built in                                   |
| Dashboard dependencies                  | Declared through exposures or integrations |
| Column-level lineage                    | Runtime, version and platform dependent    |
| Kafka-to-S3 lineage                     | External integration required              |
| Spark processing lineage                | External integration required              |
| Operational database extraction lineage | External integration required              |

For enterprise-wide lineage, dbt can be integrated with tools such as DataHub, OpenMetadata, OpenLineage, Marquez, or enterprise data catalogs.

## 13. How would you integrate dbt with Airflow?

Airflow and dbt have different responsibilities.

**Airflow orchestrates the end-to-end workflow, while dbt manages dependencies and execution within the transformation layer.**

Airflow can coordinate:

- Source extraction.
- CDC completeness checks.
- Spark processing.
- Warehouse loading.
- dbt transformations.
- Data quality validations.
- BI dashboard refreshes.
- Failure notifications.
- Historical backfills.

### 13.1 Production architecture

[data-warehouse-diagram:dbt-foundations-airflow]

There are four commonly used integration approaches.

## 14. Approach 1: Run dbt using Airflow BashOperator

This is the simplest way to integrate dbt Core with Airflow.

### 14.1 Installation

For a Redshift implementation:

```bash
pip install dbt-core dbt-redshift
```

Install the project dependencies:

```bash
dbt deps
```

Validate warehouse connectivity:

```bash
dbt debug
```

For production, I would install dbt in a dedicated virtual environment or container to avoid Python dependency conflicts with Airflow.

### 14.2 Configure the dbt warehouse connection

A simplified `profiles.yml`:

```yaml
ecommerce_dbt:

  target: prod

  outputs:
    prod:

      type: redshift

      host: "{{ env_var('REDSHIFT_HOST') }}"

      port: 5439

      user: "{{ env_var('REDSHIFT_USER') }}"

      password: "{{ env_var('DBT_ENV_SECRET_REDSHIFT_PASSWORD') }}"

      dbname: analytics

      schema: marts

      threads: 8

      sslmode: verify-full
```

The Redshift endpoint and credentials should be provided through an approved secrets backend.

IAM-based temporary credentials are preferable where supported and appropriate.

### 14.3 Airflow DAG implementation

The following example uses an Airflow 2.10-style DAG and conventional dbt Core CLI commands.

```python
from datetime import timedelta
import pendulum
from airflow import DAG
from airflow.operators.bash import BashOperator

DBT_PROJECT_DIR = "/opt/airflow/dbt/ecommerce_dbt"
DBT_PROFILES_DIR = "/opt/airflow/dbt/profiles"
DBT_EXECUTABLE = "/opt/dbt-venv/bin/dbt"
DBT_OPTIONS = (
    f"--project-dir {DBT_PROJECT_DIR} "
    f"--profiles-dir {DBT_PROFILES_DIR} --target prod"
)
with DAG(
    dag_id="ecommerce_dbt_pipeline",
    start_date=pendulum.datetime(2026, 1, 1, tz="UTC"),
    schedule="0 * * * *", catchup=False, max_active_runs=1,
    default_args={"owner": "data-engineering", "retries": 2,
                  "retry_delay": timedelta(minutes=5)},
    tags=["dbt", "redshift", "finance"],
) as dag:
    freshness = BashOperator(
        task_id="source_freshness",
        bash_command=f"{DBT_EXECUTABLE} source freshness {DBT_OPTIONS}",
    )
    build = BashOperator(
        task_id="build_and_test",
        bash_command=f"{DBT_EXECUTABLE} build {DBT_OPTIONS}",
    )
    docs = BashOperator(
        task_id="generate_docs",
        bash_command=f"{DBT_EXECUTABLE} docs generate {DBT_OPTIONS}",
    )
    freshness >> build >> docs
```

The pasted BashOperator code stopped at an empty DAG body. The repaired example completes a freshness → build → documentation chain using the stated Airflow 2.10-style imports. It assumes the project, dependencies, profiles and identities already exist on workers. It does not implement ingestion completeness, financial publication, artifact upload or cross-pipeline writer locks. Give each invocation isolated writable artifact paths and preserve failed run_results before another invocation overwrites them. Airflow 3 installations need their supported SDK/provider imports.

In a complete pipeline, ingestion tasks or completeness sensors would precede the freshness check.

### Advantages and disadvantages

| Advantages                        | Disadvantages                                |
| --------------------------------- | -------------------------------------------- |
| Simple implementation             | Limited model-level Airflow visibility       |
| Minimal integration overhead      | Retrying a task may rerun many models        |
| dbt manages internal concurrency  | Model-level retries require additional logic |
| Easy to deploy for small projects | Airflow sees one large transformation task   |

For projects containing tens of models, this approach may be entirely sufficient.

For projects containing thousands of models, more granular integration may be desirable.

## 15. Approach 2: Integrate dbt with Airflow using Astronomer Cosmos

Astronomer Cosmos is an open-source integration that converts dbt projects into Airflow DAGs or task groups.

Rather than representing the complete dbt project as a single Airflow task, Cosmos can represent individual dbt resources as Airflow tasks or task groups.

[data-warehouse-diagram:dbt-foundations-bash-vs-cosmos]

### 15.1 Installation

```bash
pip install astronomer-cosmos
```

Install compatible dbt adapters and configure the execution environment separately.

### 15.2 Example using DbtTaskGroup

```python
from pathlib import Path
import pendulum
from airflow import DAG
from airflow.operators.empty import EmptyOperator
from cosmos import DbtTaskGroup, ProjectConfig, ProfileConfig, ExecutionConfig

DBT_PROJECT_DIR = Path("/opt/airflow/dbt/ecommerce_dbt")
PROFILE_CONFIG = ProfileConfig(
    profile_name="ecommerce_dbt", target_name="prod",
    profiles_yml_filepath=Path("/opt/airflow/dbt/profiles/profiles.yml"),
)
EXECUTION_CONFIG = ExecutionConfig(dbt_executable_path="/opt/dbt-venv/bin/dbt")
with DAG(
    dag_id="ecommerce_cosmos_pipeline",
    start_date=pendulum.datetime(2026, 1, 1, tz="UTC"),
    schedule="@hourly", catchup=False, max_active_runs=1,
) as dag:
    ingestion_ready = EmptyOperator(task_id="ingestion_ready_placeholder")
    transformations = DbtTaskGroup(
        group_id="dbt_transformations",
        project_config=ProjectConfig(DBT_PROJECT_DIR),
        profile_config=PROFILE_CONFIG,
        execution_config=EXECUTION_CONFIG,
    )
    publish = EmptyOperator(task_id="publication_placeholder")
    ingestion_ready >> transformations >> publish
```

The repaired Cosmos snippet completes the truncated DAG and DbtTaskGroup. Both EmptyOperator tasks are placeholders: they do not verify committed ingestion or publish data. Configure real gates, supported Cosmos/dbt/Airflow versions, execution isolation, test behavior and artifact collection before using this pattern operationally. [Cosmos integration](https://astronomer.github.io/astronomer-cosmos/).

### 15.3 Advantages

Cosmos provides:

- Model-level execution visibility.
- Model-specific failure identification.
- More granular retries.
- Airflow-native monitoring.
- Automatic dependency graph construction.
- Integration with Airflow pools.
- Flexible execution environments.
- Integration of dbt transformations into larger workflows.

### 15.4 Production considerations

For a project with 5,000 models, generating thousands of Airflow tasks can increase scheduler and metadata database overhead.

Very small dbt models may also take longer to orchestrate individually than to execute within a shared dbt invocation.

I would evaluate the following trade-offs:

| Requirement                     | Design choice                                     |
| ------------------------------- | ------------------------------------------------- |
| Small project                   | Single dbt invocation                             |
| Model-level visibility required | Cosmos                                            |
| Thousands of lightweight models | Domain-level grouping or optimized task rendering |
| Dependency conflicts            | Dedicated virtual environment                     |
| Containerized workloads         | Kubernetes-compatible execution                   |
| Slow DAG parsing                | Pre-generated manifests where appropriate         |
| Warehouse overload              | Airflow pools and concurrency limits              |

The optimal granularity depends on model count, execution duration, operational requirements, and warehouse capacity.

## 16. Approach 3: Run dbt in Docker or Kubernetes

For large production environments, I would often package dbt as a container image containing:

[data-warehouse-diagram:dbt-foundations-container-image]

Airflow then launches the container using DockerOperator, KubernetesPodOperator, or an equivalent managed container service.

### Example Kubernetes architecture

[data-warehouse-diagram:dbt-foundations-kubernetes]

### Advantages

Containerization provides reproducible environments, dependency isolation, independent scaling, consistent deployments, and straightforward version rollbacks.

It also allows developers to deploy the dbt project independently of the Airflow environment.

Importantly, increasing the dbt container from 4 CPUs to 32 CPUs does not automatically accelerate SQL joins inside Redshift. The warehouse performs those joins.

Container sizing primarily affects dbt parsing, compilation, client-side work, and execution coordination.

## 17. Approach 4: Integrate managed dbt jobs with Airflow

If an organization uses the managed dbt platform, Airflow can trigger predefined dbt jobs using its API or the Airflow dbt Cloud provider.

```python
# Fragment inside an existing DAG with an approved connection/account configured.
from airflow.providers.dbt.cloud.operators.dbt import DbtCloudRunJobOperator

run_dbt_job = DbtCloudRunJobOperator(
    task_id="run_managed_dbt_job",
    dbt_cloud_conn_id="dbt_cloud_default",
    job_id=12345,
    wait_for_termination=True,
)
```

The job ID and connection are illustrative and must be replaced with actual deployment values.

Airflow can trigger the job, monitor its status, and allow downstream tasks to proceed after successful completion.

[data-warehouse-diagram:dbt-foundations-managed]

### Integration comparison

| Approach                | Visibility                         | Infrastructure overhead       | Best suited for                       |
| ----------------------- | ---------------------------------- | ----------------------------- | ------------------------------------- |
| BashOperator            | Job-level                          | Low                           | Small to medium projects              |
| Cosmos                  | Model-level                        | Medium                        | Complex Airflow-managed projects      |
| Docker/Kubernetes       | Job or model-level                 | Medium                        | Containerized enterprise environments |
| Managed dbt integration | Airflow job-level, dbt model-level | Lower dbt management overhead | Organizations using managed dbt       |

## 18. How would you implement dbt in a production data warehouse?

Consider a large e-commerce platform using AWS.

### Proposed technology stack

| Component                | Technology          |
| ------------------------ | ------------------- |
| Operational database     | PostgreSQL          |
| CDC                      | Debezium            |
| Event transport          | Kafka               |
| Raw storage              | Amazon S3           |
| Large-scale processing   | Spark on EMR        |
| Open table format        | Apache Iceberg      |
| Data warehouse           | Amazon Redshift     |
| Transformation framework | dbt                 |
| Orchestration            | Airflow             |
| Monitoring               | CloudWatch / Splunk |
| BI                       | Power BI / Tableau  |
| Version control          | Git                 |
| Secrets                  | AWS Secrets Manager |

### Architectural responsibilities

[data-warehouse-diagram:dbt-foundations-enterprise]

Airflow orchestrates the workflow across components. Governance and monitoring apply across all layers.

### Which transformations should run in Spark versus dbt?

| Transformation                               | Preferred engine                       |
| -------------------------------------------- | -------------------------------------- |
| Processing billions of raw JSON events       | Spark                                  |
| Applying complex distributed CDC processing  | Spark or dedicated CDC engine          |
| Flattening highly nested event structures    | Spark, depending on workload           |
| Building financial dimensional models        | dbt + warehouse                        |
| SCD Type 2 for moderate-sized dimensions     | dbt snapshots                          |
| Sessionizing large historical event datasets | Spark or warehouse, after benchmarking |
| Revenue and profitability aggregations       | dbt + warehouse                        |
| Low-latency stream enrichment                | Spark Streaming or Flink               |
| BI-specific data marts                       | dbt + warehouse                        |
| Training complex ML models                   | Spark or dedicated ML platform         |

The objective is not to force every transformation into dbt. It is to use the most suitable engine while maintaining consistent business logic and governance.

## 19. Production CI/CD strategy for dbt

A dbt project should be treated as production software, not as a collection of manually executed SQL scripts.

### 19.1 Environment isolation

| Environment | Schema example  | Purpose                 |
| ----------- | --------------- | ----------------------- |
| Development | `dev_prasoon`   | Individual development  |
| CI          | `ci_pr_1024`    | Pull request validation |
| Staging     | `staging_marts` | Integration testing     |
| Production  | `prod_marts`    | Business consumption    |

dbt targets and schema-generation macros can control the physical location of datasets across environments.

### 19.2 Deployment workflow

[data-warehouse-diagram:dbt-foundations-cicd]

### 19.3 State-based CI

Suppose the dbt project contains 1,000 models, but a developer modifies only five.

Executing all 1,000 models for every pull request is unnecessary in many cases.

Instead:

```bash
dbt build \
    --select state:modified+ \
    --defer \
    --state /artifacts/production
```

Here:

- `state:modified+` selects modified resources and their downstream dependencies.
- `--state` provides the previously generated production manifest.
- `--defer` can resolve eligible unselected upstream references to existing relations from the comparison environment.

Keep the comparison manifest in a separate immutable directory from the current target path, isolate CI schemas per attempt, and bind that manifest to the actual deployed release. Deferred references must be read-only and approved; test initial and incremental states separately where needed. This pattern is commonly called Slim CI.

It can significantly reduce CI costs and development feedback time.

However, changes to source data alone are not necessarily detected by code-state comparison. Therefore, selective CI does not replace production freshness and data quality checks.

[data-warehouse-diagram:dbt-foundations-slim-ci]

## 20. How would you optimize dbt performance and cost?

dbt transformation cost is primarily determined by the warehouse workloads it generates, together with runtime, orchestration, and applicable managed-platform charges.

### Major optimization techniques

| Technique                    | Benefit                           |
| ---------------------------- | --------------------------------- |
| Incremental models           | Reduce historical reprocessing    |
| Partition pruning            | Reduce data scans                 |
| Appropriate materializations | Balance storage and computation   |
| Selective execution          | Avoid rebuilding unrelated models |
| State-based CI               | Reduce development workloads      |
| Avoid repeated joins         | Reduce redundant computation      |
| Pre-aggregation              | Reduce downstream query workloads |
| Concurrency tuning           | Avoid warehouse contention        |
| Incremental data tests       | Reduce validation scans           |
| Workload isolation           | Protect BI query SLAs             |

### Example: Estimating incremental compute savings

[data-warehouse-diagram:dbt-foundations-cost]

The supplied estimates are reproduced by assuming 5,000 GB versus 20 GB per run, twenty-four runs/day, thirty days/month and a hypothetical $5 per decimal TB: $18,000 versus $72, a $17,928 difference and 99.6 percent lower modeled scan cost. These are inferred illustrative calculator inputs, not measured usage or current cloud pricing.

Assumes a 30-day month, 1 TB = 1,000 GB and constant billed scan volume per execution. Excludes target scans, tests, storage, compute reservations and other overheads. The $5/TB rate is hypothetical, not a verified warehouse price.

For Snowflake, Redshift, or capacity-based BigQuery workloads, I would instead estimate actual compute consumption, such as credits, RPU-hours, node-hours, or slot-hours.

A reduction in data scanned does not necessarily produce an equivalent percentage reduction in the total warehouse bill.

## 21. How would you monitor dbt in production?

I would monitor both dbt execution and the underlying warehouse.

| Metric                   | Purpose                              |
| ------------------------ | ------------------------------------ |
| Model execution duration | Identify slow transformations        |
| Model failure rate       | Measure pipeline reliability         |
| Test pass rate           | Measure data quality                 |
| Source freshness         | Detect ingestion delays              |
| Data freshness           | Validate business SLAs               |
| Rows inserted or updated | Detect unexpected processing changes |
| Bytes scanned            | Identify expensive queries           |
| Warehouse queue time     | Detect resource contention           |
| Compute consumption      | Track cost                           |
| Critical path duration   | Identify dependency bottlenecks      |
| Downstream availability  | Measure business impact              |

### Monitoring architecture

[data-warehouse-diagram:dbt-foundations-monitoring]

A centralized operational metadata table could contain:

```sql
create table dbt_execution_history (

    invocation_id varchar(100),

    model_name varchar(255),

    execution_start timestamp,

    execution_end timestamp,

    execution_seconds decimal(18, 3),

    execution_status varchar(50),

    rows_affected bigint,

    bytes_scanned bigint,

    estimated_cost decimal(18, 4),

    error_message varchar(65535)

);
```

Not all these fields are directly available from dbt artifacts on every adapter.

For example, bytes scanned and estimated costs may need to be enriched using warehouse query history, query tags, and billing metadata.

[data-warehouse-diagram:dbt-foundations-health]

The hypothetical run completes 148 of 150 models in 24m 18s, passes 99.2 percent of tests and reports eight-minute freshness lag. Two unsuccessful models require investigation before dependent publication. Model durations are fct_transactions 14m, int_customer_events 8m 40s, fct_payments 5m 10s, dim_customers 2m 5s and agg_daily_revenue 1m 20s; parallel model durations need not sum to the overall run duration.

## 22. How would you handle dbt failures and retries?

Suppose a production dbt pipeline contains 150 models.

During execution:

- 110 models complete successfully.
- One intermediate model fails.
- 39 downstream models are skipped.

### Investigation and recovery

| Step | Action                                                      |
| ---- | ----------------------------------------------------------- |
| 1    | Identify the failing model using dbt logs and artifacts     |
| 2    | Inspect the compiled SQL                                    |
| 3    | Review warehouse query history and execution plans          |
| 4    | Determine whether the failure is transient or deterministic |
| 5    | Correct the underlying problem                              |
| 6    | Retry the failed and affected downstream resources          |
| 7    | Run data quality and reconciliation tests                   |
| 8    | Publish validated outputs                                   |
| 9    | Notify affected downstream consumers                        |

For supported conventional dbt Core workflows:

```bash
dbt retry
```

This uses previous execution information to retry unsuccessful work. Preserve the matching run_results, invocation settings and target context; an unrelated later invocation can replace the retry context. If failure occurred before any nodes were recorded, inspect artifacts and rerun the required selection rather than assuming retry will reconstruct it. [dbt retry behavior](https://docs.getdbt.com/reference/commands/retry).

Alternatively:

```bash
dbt build --select int_order_payments+
```

This explicitly rebuilds the failed intermediate model and its descendants.

### Failure classification

| Failure                           | Automatically retry? |
| --------------------------------- | -------------------- |
| Temporary network failure         | Yes                  |
| Warehouse temporarily unavailable | Yes                  |
| Query timeout                     | Conditional          |
| Lock or transaction conflict      | Yes, if safe         |
| Invalid SQL syntax                | No                   |
| Schema incompatibility            | No                   |
| Duplicate financial transactions  | No                   |
| Revenue reconciliation failure    | No                   |

Retries must not be used to hide deterministic data quality or application logic problems.

Airflow retries are only safe when dbt transformations are designed to be idempotent.

[data-warehouse-diagram:dbt-foundations-recovery]

## 23. How would you ensure dbt security and governance?

For enterprise warehouse implementations, governance must extend beyond transformation logic.

| Requirement           | Implementation                                   |
| --------------------- | ------------------------------------------------ |
| Authentication        | Service accounts or IAM roles                    |
| Credential management | Secrets Manager / Vault                          |
| Authorization         | Least-privilege warehouse roles                  |
| Environment isolation | Separate development and production schemas      |
| Sensitive data        | Masking, encryption and restricted views         |
| Access control        | Warehouse grants and role-based access           |
| Schema governance     | Model contracts                                  |
| Ownership             | Model metadata and domain owners                 |
| Auditability          | Git history, query logs and execution artifacts  |
| Change approval       | Pull requests and CI/CD                          |
| Lineage               | dbt artifacts and enterprise catalog integration |

### Example model contract

```yaml
models:
  - name: fct_orders

    config:
      contract:
        enforced: true

    columns:
      - name: order_id
        data_type: bigint

      - name: customer_id
        data_type: bigint

      - name: order_amount
        data_type: decimal(18,2)

      - name: order_timestamp
        data_type: timestamp

      - name: order_status
        data_type: varchar

      - name: updated_at
        data_type: timestamp
```

The repaired contract lists all six output columns from the earlier incremental fct_orders example, rather than only four. The alternative enriched fact definition needs its own complete contract, including total_paid, diagnostics and customer_segment. Model contracts help prevent incompatible changes to a published dataset's structure, subject to adapter support.

For example, accidentally changing `order_amount` from a decimal to a string can be detected before consumers receive an incompatible model.

Contracts validate structural expectations. They do not guarantee that financial calculations are correct, which is why business tests and reconciliation remain necessary.

[data-warehouse-diagram:dbt-foundations-security]

## 24. What are the limitations of dbt?

Although dbt is highly effective for analytical transformations, it is not suitable for every data processing workload.

| Limitation                                         | Alternative or mitigation                    |
| -------------------------------------------------- | -------------------------------------------- |
| No general-purpose extraction framework            | Airbyte, Fivetran, DMS, Debezium             |
| Not a low-latency streaming engine                 | Flink, Spark Structured Streaming            |
| Limited general-purpose algorithmic processing     | Spark, Python processing frameworks          |
| Warehouse-dependent performance                    | Warehouse tuning and workload isolation      |
| Potentially expensive full refreshes               | Incremental materializations                 |
| Incremental correctness requires careful design    | Watermarks, deduplication, reconciliation    |
| Incomplete external lineage                        | OpenLineage and enterprise catalogs          |
| Large projects can increase orchestration overhead | Domain-based project organization            |
| Project-wide atomicity is not automatic            | Controlled publication strategy              |
| Platform portability is not complete               | Adapter macros and platform-specific testing |

### When would I not use dbt?

I would generally avoid using dbt as the primary engine for:

- Processing millions of streaming events per second.
- Real-time fraud detection with millisecond latency requirements.
- Extracting data from hundreds of REST APIs.
- Training deep learning models.
- Performing complex non-relational graph algorithms.
- Handling large-scale binary, image, or audio processing.

I might still use dbt downstream of these systems to produce analytical datasets and business reports.

[data-warehouse-diagram:dbt-foundations-limits]

## 25. Important dbt commands for interviews

| Command                  | Purpose                                      |
| ------------------------ | -------------------------------------------- |
| `dbt init`               | Initialize a project                         |
| `dbt debug`              | Validate environment and connectivity        |
| `dbt deps`               | Install project packages                     |
| `dbt parse`              | Parse project metadata                       |
| `dbt compile`            | Compile templated SQL                        |
| `dbt run`                | Execute models                               |
| `dbt test`               | Execute tests                                |
| `dbt build`              | Build and test resources in dependency order |
| `dbt seed`               | Load CSV seed datasets                       |
| `dbt snapshot`           | Capture historical versions                  |
| `dbt source freshness`   | Check source freshness                       |
| `dbt docs generate`      | Generate documentation                       |
| `dbt docs serve`         | Serve conventional generated documentation   |
| `dbt ls`                 | List selected resources                      |
| `dbt retry`              | Retry unsuccessful execution work            |
| `dbt run-operation`      | Execute a macro operation                    |
| `dbt run --full-refresh` | Rebuild applicable incremental models        |
| `dbt clean`              | Remove configured generated directories      |

These are commonly used dbt Core commands. Newer dbt runtimes may introduce additional commands or alternative workflows.

## 26. Interview-ready answer

**dbt is a transformation and analytics engineering framework that enables teams to build modular, reusable, tested, documented, and version-controlled data transformations directly inside a modern data warehouse or supported data platform.**

Unlike traditional ETL tools, dbt primarily focuses on the transformation stage of ELT. Data is first ingested into the warehouse using tools such as Debezium, AWS DMS, or Fivetran. dbt then compiles SQL and Jinja templates and submits the resulting transformation queries to the target platform.

A dbt project consists of models for transformations, sources for upstream datasets, seeds for static reference data, snapshots for historical change tracking, tests for data quality, and macros for reusable transformation logic.

dbt automatically constructs a dependency graph using `ref()` and `source()` functions. It executes independent models concurrently while respecting upstream dependencies. It also generates documentation and lineage through project metadata and machine-readable artifacts.

In a production environment, I would integrate dbt with Airflow to orchestrate ingestion, source freshness checks, transformations, data quality validations, and downstream publication. For simple projects, I would execute dbt using BashOperator. For complex projects requiring model-level visibility and retries, I would evaluate Astronomer Cosmos or a managed dbt integration.

I would use incremental models for large fact tables, snapshots for appropriate SCD Type 2 workloads, version-controlled macros for common business logic, and automated CI/CD with isolated environments.

The biggest advantage of dbt is not simply executing SQL. It brings **software engineering practices to analytical data transformations**, making the warehouse more maintainable, reliable, scalable, and auditable.

## 27. Official references

| Documentation           | Reference                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Model materializations  | [dbt materializations](https://docs.getdbt.com/docs/build/materializations)                              |
| Incremental models      | [dbt incremental models](https://docs.getdbt.com/docs/build/incremental-models)                          |
| Sources                 | [dbt sources](https://docs.getdbt.com/docs/build/sources)                                                |
| Seeds                   | [dbt seeds](https://docs.getdbt.com/docs/build/seeds)                                                    |
| Snapshots               | [dbt snapshots](https://docs.getdbt.com/docs/build/snapshots)                                            |
| Data tests              | [dbt data tests](https://docs.getdbt.com/docs/build/data-tests)                                          |
| Documentation           | [dbt documentation](https://docs.getdbt.com/docs/build/documentation)                                    |
| Artifacts               | [dbt artifacts](https://docs.getdbt.com/reference/artifacts/dbt-artifacts)                               |
| Airflow integration     | [Astronomer Cosmos](https://astronomer.github.io/astronomer-cosmos/)                                     |
| Managed dbt integration | [Airflow dbt Cloud provider](https://airflow.apache.org/docs/apache-airflow-providers-dbt-cloud/stable/) |

The implementation examples use primarily conventional dbt Core conventions and an illustrative Redshift deployment. They have not been executed against a live warehouse; adapter compatibility, credentials, SQL dialects, package versions, and production capacity should be validated before deployment.
