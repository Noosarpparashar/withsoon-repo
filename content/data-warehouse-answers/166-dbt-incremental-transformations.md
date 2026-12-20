# How would you implement incremental transformations using dbt?

Incremental transformation is a data processing technique in which only newly inserted, updated, or otherwise affected records are processed instead of recomputing the entire dataset during every pipeline execution.

## 1. What are incremental transformations in dbt?

In dbt (data build tool), incremental transformations are implemented using the `incremental` materialization, source filtering logic, unique keys, and warehouse-specific strategies such as `MERGE`, `DELETE + INSERT`, and partition overwrite.

dbt compiles SQL and Jinja templates into executable SQL statements and delegates the actual computation to the underlying data platform, such as Amazon Redshift, Snowflake, BigQuery, or Databricks.

### Example scenario

Suppose an e-commerce company maintains an orders fact table.

| Parameter               | Value      |
| ----------------------- | ---------- |
| Existing records        | 2 billion  |
| New records per day     | 5 million  |
| Updated records per day | 500,000    |
| Existing table size     | 2 TB       |
| Daily changed data      | 5.5 GB     |
| Pipeline frequency      | Every hour |

With full transformations, the pipeline repeatedly processes the entire dataset. With incremental transformations, it processes only the affected records and integrates them into the existing target table.

[data-warehouse-diagram:dbt-incremental-volume]

This does not necessarily translate into an equivalent reduction in execution cost because target-table scanning, joins, sorting, and MERGE operations also consume resources.

### Overall architecture

[data-warehouse-diagram:dbt-incremental-architecture]

The key objective is to achieve **correct, idempotent, cost-efficient, and restartable transformations** without sacrificing data freshness.

## 2. What are table, view, incremental, and ephemeral materializations?

A materialization defines how dbt persists or represents the output of a model in the underlying database.

[data-warehouse-diagram:dbt-incremental-materializations]

### 2.1. Table materialization

A table materialization physically stores the results of a SQL transformation in the warehouse. During a normal model execution, dbt rebuilds the table using the model's query.

```sql
-- models/dim_products.sql

{{ config(materialized='table') }}

SELECT
    product_id,
    product_name,
    category,
    price
FROM {{ source('raw', 'products') }}
```

Conceptually, dbt executes warehouse-specific SQL equivalent to:

```sql
CREATE TABLE dim_products AS
SELECT
    product_id,
    product_name,
    category,
    price
FROM raw.products;
```

The exact replacement mechanism depends on the adapter.

**Advantages:**

- Fast downstream queries because results are precomputed.
- Complex transformations are not repeatedly executed by consumers.
- Suitable for frequently accessed reporting datasets.
- Can take advantage of physical storage optimizations.

**Disadvantages:**

- Reprocesses the complete dataset on each build.
- Additional storage consumption.
- Expensive for multi-terabyte datasets.
- Data remains unchanged until the next successful build.

**Best use cases:** small dimension tables, reference datasets, expensive transformations over manageable datasets, and reporting aggregates.

### 2.2. View materialization

A view stores a SQL definition rather than physically storing its result.

```sql
-- models/stg_customers.sql

{{ config(materialized='view') }}

SELECT
    customer_id,
    TRIM(customer_name) AS customer_name,
    LOWER(email) AS email,
    created_at
FROM {{ source('raw', 'customers') }}
```

Conceptually:

```sql
CREATE VIEW stg_customers AS
SELECT
    customer_id,
    TRIM(customer_name) AS customer_name,
    LOWER(email) AS email,
    created_at
FROM raw.customers;
```

When a consumer queries the view, the warehouse executes or optimizes its underlying SQL.

**Advantages:**

- Minimal additional storage.
- Fast model deployment.
- Reflects changes in the underlying tables.
- Suitable for lightweight transformations.

**Disadvantages:**

- Expensive transformations may be repeatedly executed.
- Deeply nested views can produce complex execution plans.
- Query latency depends on underlying tables and transformations.

**Best use cases:** staging models, column renaming, type casting, lightweight filtering, and logical abstraction.

### 2.3. Incremental materialization

Incremental materialization persists the result as a physical table but processes only a subset of the data during subsequent executions.

```sql
-- models/fct_orders.sql

{{
    config(
        materialized='incremental',
        unique_key='order_id',
        incremental_strategy='merge'
    )
}}

SELECT
    order_id,
    customer_id,
    order_amount,
    updated_at
FROM {{ ref('stg_orders') }}

{% if is_incremental() %}

WHERE updated_at >= (
    SELECT COALESCE(
        MAX(updated_at),
        CAST('1900-01-01' AS TIMESTAMP)
    )
    FROM {{ this }}
)

{% endif %}
```

During the first execution, all records are processed. During subsequent executions, only qualifying records are processed and merged into the target.

**Advantages:**

- Reduced transformation time.
- Lower compute consumption.
- Suitable for very large fact tables.
- Supports frequent data refreshes.

**Disadvantages:**

- Requires explicit change-detection logic.
- Late-arriving records can be missed.
- Duplicate records and incorrect keys can cause corruption.
- Historical transformations may become inconsistent after code changes.
- More complex recovery and reconciliation requirements.

### 2.4. Ephemeral materialization

An ephemeral model is not created as a physical table or view. Instead, dbt embeds its SQL into downstream models as a Common Table Expression (CTE).

```sql
-- models/int_valid_orders.sql

{{ config(materialized='ephemeral') }}

SELECT
    order_id,
    customer_id,
    order_amount
FROM {{ ref('stg_orders') }}
WHERE order_amount > 0
```

Downstream model:

```sql
-- models/customer_revenue.sql

{{ config(materialized='table') }}

SELECT
    customer_id,
    SUM(order_amount) AS total_revenue
FROM {{ ref('int_valid_orders') }}
GROUP BY customer_id
```

dbt generates SQL conceptually similar to:

```sql
WITH __dbt__cte__int_valid_orders AS (

    SELECT
        order_id,
        customer_id,
        order_amount
    FROM stg_orders
    WHERE order_amount > 0

)

SELECT
    customer_id,
    SUM(order_amount) AS total_revenue
FROM __dbt__cte__int_valid_orders
GROUP BY customer_id;
```

**Advantages:** reusable transformation logic, no additional warehouse objects, minimal storage overhead, and cleaner modular SQL.

**Disadvantages:** difficult to inspect independently, potential repeated computation, and overly complex compiled SQL when many ephemeral models are nested.

**Best use cases:** lightweight intermediate transformations used by a small number of downstream models.

### 2.5. Materialization comparison

| Feature                     | Table                   | View            | Incremental    | Ephemeral                   |
| --------------------------- | ----------------------- | --------------- | -------------- | --------------------------- |
| Physical data storage       | Yes                     | No              | Yes            | No                          |
| Transformation execution    | At build time           | At query time   | At build time  | During downstream execution |
| Full processing every build | Yes                     | No data rebuild | No             | Not independently built     |
| Query performance           | Generally high          | Query dependent | Generally high | Query dependent             |
| Build cost                  | High for large datasets | Low             | Usually lower  | No standalone build         |
| Storage cost                | Yes                     | Minimal         | Yes            | None independently          |
| Implementation complexity   | Low                     | Low             | High           | Low                         |
| Large fact tables           | Sometimes               | Sometimes       | Excellent      | Generally unsuitable        |
| Directly queryable          | Yes                     | Yes             | Yes            | No                          |

These materializations can coexist within a single dbt project.

[data-warehouse-diagram:dbt-incremental-layering]

## 3. How do incremental models work internally?

Three important components are required:

- `materialized='incremental'`: instructs dbt to maintain an incremental table.
- `is_incremental()`: determines whether incremental filtering should be applied.
- `unique_key`: identifies matching target records for strategies that perform keyed updates or replacement.

### 3.1. Understanding `is_incremental()`

The `is_incremental()` macro normally returns true when:

1. The model is configured as incremental.
2. The target already exists as a table.
3. A full refresh is not effectively enabled.

Otherwise, it returns false. The model must generate valid SQL in both cases.

### 3.2. Understanding `this`, `ref`, and `source`

| dbt expression                  | Purpose                                                   |
| ------------------------------- | --------------------------------------------------------- |
| `{{ this }}`                    | Resolves to the current model's target relation           |
| `{{ ref('stg_orders') }}`       | References another dbt model and establishes a dependency |
| `{{ source('raw', 'orders') }}` | References a declared source table                        |
| `is_incremental()`              | Controls conditional incremental SQL                      |
| `unique_key`                    | Defines the record matching key                           |

For example:

```sql
SELECT MAX(updated_at)
FROM {{ this }}
```

If the current model is `analytics.fct_orders`, dbt resolves this expression to the appropriate fully qualified target relation.

### 3.3. Initial and subsequent executions

Suppose the initial source contains the following records:

| order_id | amount | status    |
| -------- | ------ | --------- |
| 101      | 1,000  | Pending   |
| 102      | 2,000  | Completed |
| 103      | 3,000  | Pending   |

The first execution creates the target with all three rows.

Before the next execution, two changes arrive:

| order_id | amount | status    |
| -------- | ------ | --------- |
| 101      | 1,000  | Completed |
| 104      | 4,000  | Pending   |

With a MERGE-based strategy, dbt updates order 101 and inserts order 104.

| order_id | amount | status    |
| -------- | ------ | --------- |
| 101      | 1,000  | Completed |
| 102      | 2,000  | Completed |
| 103      | 3,000  | Pending   |
| 104      | 4,000  | Pending   |

The unchanged records do not need to undergo transformation again.

[data-warehouse-diagram:dbt-incremental-incremental-path]

## 4. How do incremental strategies differ in dbt?

An incremental materialization determines **when to process a subset of data**, whereas an incremental strategy determines **how to write that data into the target table**.

The five major incremental strategies are:

| Strategy           | Inserts | Updates             | Processing granularity | Typical use case           |
| ------------------ | ------- | ------------------- | ---------------------- | -------------------------- |
| `append`           | Yes     | No                  | Row                    | Immutable events           |
| `merge`            | Yes     | Yes                 | Row                    | Mutable fact tables        |
| `delete+insert`    | Yes     | Replaces rows       | Key                    | CDC and batch replacement  |
| `insert_overwrite` | Yes     | Replaces partitions | Partition              | Daily aggregates           |
| `microbatch`       | Yes     | Strategy dependent  | Time window            | Large time-series datasets |

### 4.1. Append strategy

The append strategy inserts incoming rows without checking whether those records already exist.

```sql
{{
    config(
        materialized='incremental',
        incremental_strategy='append'
    )
}}

SELECT
    event_id,
    user_id,
    event_type,
    event_timestamp,
    ingested_at
FROM {{ source('raw', 'clickstream') }}

{% if is_incremental() %}

WHERE ingested_at > (
    SELECT COALESCE(MAX(ingested_at), CAST('1900-01-01' AS TIMESTAMP))
    FROM {{ this }}
)

{% endif %}
```

Equivalent write operation:

```sql
INSERT INTO target_table
SELECT *
FROM incremental_data;
```

[data-warehouse-diagram:dbt-incremental-append]

**Use cases:** application logs, clickstream events, immutable transaction events, IoT sensor readings, and audit logs.

**Production considerations:**

Append is generally inexpensive because it does not require matching against existing rows. However, it is not inherently idempotent.

A pipeline retry can insert duplicate records. A strict timestamp filter can also miss records sharing the previous maximum timestamp.

In production, I would use committed ingestion batches, durable offsets, or another reliable ingestion checkpoint rather than relying exclusively on this simplified timestamp filter.

### 4.2. MERGE strategy

The MERGE strategy identifies records using a unique key and updates or inserts them accordingly.

```sql
{{
    config(
        materialized='incremental',
        incremental_strategy='merge',
        unique_key='order_id'
    )
}}
```

Conceptually:

```sql
MERGE INTO target_orders AS t
USING incremental_orders AS s
ON t.order_id = s.order_id

WHEN MATCHED THEN
    UPDATE SET
        amount = s.amount,
        status = s.status,
        updated_at = s.updated_at

WHEN NOT MATCHED THEN
    INSERT (
        order_id,
        amount,
        status,
        updated_at
    )
    VALUES (
        s.order_id,
        s.amount,
        s.status,
        s.updated_at
    );
```

[data-warehouse-diagram:dbt-incremental-merge]

**Use cases:**

- Orders and payments.
- Customer profiles.
- Loan and lease accounts.
- Current-state CDC tables.
- SCD Type 1 dimensions.

MERGE is usually the preferred strategy for mutable datasets with reliable business keys.

Its primary disadvantage is that finding matching records in a large target can be computationally expensive.

### Updating selected columns

Where supported, dbt allows specific columns to be updated.

```sql
{{
    config(
        materialized='incremental',
        incremental_strategy='merge',
        unique_key='order_id',
        merge_update_columns=[
            'status',
            'order_amount',
            'updated_at'
        ]
    )
}}
```

Alternatively:

```sql
merge_exclude_columns=['created_at']
```

This is useful when some attributes should remain unchanged after the initial insert.

### 4.3. Delete + insert strategy

This strategy first removes existing records corresponding to incoming keys and then inserts their replacements.

```sql
{{
    config(
        materialized='incremental',
        incremental_strategy='delete+insert',
        unique_key='order_id'
    )
}}
```

Conceptually:

```sql
BEGIN;

DELETE FROM target_orders
WHERE order_id IN (
    SELECT order_id
    FROM incremental_orders
);

INSERT INTO target_orders
SELECT *
FROM incremental_orders;

COMMIT;
```

Transaction handling depends on the warehouse and adapter.

[data-warehouse-diagram:dbt-incremental-delete-insert]

**Advantages:** straightforward replacement logic, useful when multiple records belonging to one replacement key must be regenerated, and potentially efficient depending on the warehouse.

**Disadvantages:** additional delete operations, potential storage maintenance overhead, and risk of partially applied changes if operations are not atomic.

Importantly, if the incoming data contains only part of the records associated with a replacement key, this strategy can delete valid records that were not included in the replacement data.

### 4.4. Insert overwrite strategy

The insert overwrite strategy replaces entire affected partitions rather than matching individual rows.

Consider a daily sales table partitioned by `order_date`.

[data-warehouse-diagram:dbt-incremental-overwrite]

### BigQuery example

```sql
{{
    config(
        materialized='incremental',
        incremental_strategy='insert_overwrite',
        partition_by={
            'field': 'order_date',
            'data_type': 'date',
            'granularity': 'day'
        }
    )
}}

SELECT
    order_date,
    product_id,
    COUNT(*) AS total_orders,
    SUM(order_amount) AS revenue

FROM {{ ref('stg_orders') }}

{% if is_incremental() %}

WHERE order_date >= DATE_SUB(
    CURRENT_DATE(),
    INTERVAL 3 DAY
)

{% endif %}

GROUP BY
    order_date,
    product_id
```

This model recomputes the current day and previous three calendar days from the complete source data for those dates.

**Important:** the model must produce all valid rows for every partition being overwritten, not just the newly changed records.

If a partition originally contains one million records and the model generates only 10,000 changed records, overwriting that partition with those records could remove the remaining 990,000.

Also, dynamically discovered partitions may not include a date whose recomputed result is completely empty. Explicit partition selection or deletion logic may be required in that case.

**Use cases:** daily sales aggregates, advertising metrics, daily active users, financial reporting summaries, and partition-based backfills.

### 4.5. Microbatch strategy

The microbatch strategy divides large time-series transformations into bounded time windows.

Instead of processing an entire incremental range in one large SQL operation, dbt processes smaller batches based on an event-time column.

[data-warehouse-diagram:dbt-incremental-microbatch]

Failed batches can be retried independently rather than unnecessarily reprocessing successful batches.

Example configuration:

```sql
{{
    config(
        materialized='incremental',
        incremental_strategy='microbatch',
        event_time='event_timestamp',
        begin='2025-01-01',
        batch_size='day',
        lookback=3
    )
}}

SELECT
    event_id,
    user_id,
    event_type,
    event_timestamp

FROM {{ ref('stg_events') }}
```

Configure `event_time` on relevant upstream models as well so dbt can automatically filter their inputs to the batch boundaries where supported.

| Configuration        | Purpose                                             |
| -------------------- | --------------------------------------------------- |
| `event_time`         | Column defining the time windows                    |
| `begin`              | Earliest processing boundary                        |
| `batch_size`         | Granularity of each batch                           |
| `lookback`           | Previous batches to reprocess                       |
| `concurrent_batches` | Controls concurrent batch execution where supported |

Microbatch is version/adapter specific: for example PostgreSQL needs unique_key, while BigQuery and Spark need partition_by. The generic configuration is not a complete BigQuery/Spark configuration. Configure event_time on inputs that should be batch-filtered; otherwise they can be scanned in every batch. [Microbatch configuration](https://docs.getdbt.com/docs/build/incremental-microbatch).

**Advantages:** smaller transactions or queries, improved retry granularity, bounded processing volume, historical backfills, and potential parallel execution.

**Disadvantages:** additional query overhead, platform-specific behavior, complexity when transformations depend on multiple time windows, and increased contention if too many batches execute concurrently.

It is particularly useful for high-volume event streams, telemetry, and clickstream processing.

### 4.6. Incremental strategy support across warehouses

According to dbt's published adapter compatibility matrix:

| Strategy         | Redshift | Snowflake | BigQuery               | Databricks |
| ---------------- | -------- | --------- | ---------------------- | ---------- |
| Append           | Yes      | Yes       | Not separately exposed | Yes        |
| MERGE            | Yes      | Yes       | Yes                    | Yes        |
| Delete + insert  | Yes      | Yes       | No                     | Yes        |
| Insert overwrite | No       | Yes       | Yes                    | Yes        |
| Microbatch       | Yes      | Yes       | Yes                    | Yes        |

The compatibility table describes the published adapter matrix, not a guarantee for every installed version. [dbt incremental strategies](https://docs.getdbt.com/docs/build/incremental-strategy). Adapter versions, underlying table formats, and release tracks can affect availability and implementation. For example, BigQuery can implement append-like behavior using its MERGE strategy without a matching key, while not exposing a separate standard `append` strategy.

## 5. How would you implement a MERGE-based incremental model?

Consider an enterprise order management pipeline where:

- PostgreSQL is the operational database.
- Debezium and Kafka capture changes.
- An ingestion pipeline loads data into Snowflake, Redshift, or BigQuery.
- dbt transforms the ingested data into analytics-ready tables.
- The target contains one current record per order.

### 5.1. Project structure

```text
dbt_project/
├── dbt_project.yml
├── models/
│   ├── staging/
│   │   ├── sources.yml
│   │   └── stg_orders.sql
│   ├── intermediate/
│   │   └── int_order_changes.sql
│   └── marts/
│       ├── fct_orders.sql
│       ├── fct_daily_sales.sql
│       └── schema.yml
├── snapshots/
│   └── customers.yml
├── macros/
└── tests/
```

### 5.2. Step 1: Define source tables

```yaml
# models/staging/sources.yml

version: 2

sources:
  - name: raw
    schema: raw
    tables:
      - name: orders
        columns:
          - name: order_id
            data_tests:
              - not_null
```

Assume that `raw.orders` represents a current-state source with a reliable change timestamp, or that an upstream transformation has already reduced CDC events to their latest version.

[data-warehouse-diagram:dbt-incremental-project-flow]

### 5.3. Step 2: Create the staging model

```sql
-- models/staging/stg_orders.sql

{{ config(materialized='view') }}

SELECT
    CAST(order_id AS BIGINT) AS order_id,
    CAST(customer_id AS BIGINT) AS customer_id,
    CAST(order_amount AS DECIMAL(18, 2))
        AS order_amount,

    UPPER(TRIM(status)) AS order_status,

    CAST(created_at AS TIMESTAMP) AS created_at,
    CAST(updated_at AS TIMESTAMP) AS updated_at,
    CAST(ingested_at AS TIMESTAMP) AS ingested_at,

    CAST(order_date AS DATE) AS order_date,
    source_sequence,
    is_deleted

FROM {{ source('raw', 'orders') }}
```

The staging model standardizes columns, financial precision and CDC metadata, including the order_date required by later examples. The examples assume one tenant/book, a single approved currency and globally unique order IDs; carry tenant/currency scope through keys, joins and aggregation in a shared platform. The source must supply order_date using the approved business calendar. Normalize sequence types and time zones for the deployed adapter.

### 5.4. Step 3: Build the incremental fact model

```sql
-- models/marts/fct_orders.sql

{{
    config(
        materialized='incremental',
        incremental_strategy='merge',
        unique_key='order_id',
        on_schema_change='fail'
    )
}}

WITH source_data AS (

    SELECT *
    FROM {{ ref('stg_orders') }}

    {% if is_incremental() %}

    WHERE ingested_at >= (

        SELECT COALESCE(
            MAX(ingested_at),
            CAST('1900-01-01' AS TIMESTAMP)
        )

        FROM {{ this }}

    )

    {% endif %}

),

deduplicated AS (

    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY order_id
            ORDER BY
                source_sequence DESC,
                ingested_at DESC
        ) AS row_num

    FROM source_data

)

SELECT
    order_id,
    customer_id,
    order_amount,
    order_status,
    created_at,
    updated_at,
    ingested_at,
    source_sequence,
    is_deleted,
    order_date

FROM deduplicated

WHERE row_num = 1
```

This example assumes non-null ordering metadata, reliable source versioning, and a current-state input that cannot regress to an older source version. Reject conflicting payloads for the same key/source_sequence before this model; exact duplicate versions may collapse. The unique key, timestamps, source sequence and deletion flag must pass upstream checks before any write. The order_date column is retained for compatible downstream partition/backfill examples. If the input is an unordered, append-only CDC event log, additional protection is required, as explained in section 6.

The use of `>=` intentionally reprocesses records at the watermark boundary. MERGE makes that replay safe when the key and selected records are deterministic.

### 5.5. Step 4: Execute the model

First execution:

```bash
dbt run --select fct_orders
```

All available source records are processed, and dbt creates the target table.

Subsequent execution:

```bash
dbt run --select fct_orders
```

dbt processes the selected incremental data and generates the appropriate write operation for the configured adapter.

To execute the model together with its upstream dependencies and tests:

```bash
dbt build --select +fct_orders
```

### 5.6. Step 5: Validate unique keys

The `unique_key` configuration tells dbt how to match incoming rows against target rows. It does not automatically guarantee a database uniqueness constraint.

I would therefore explicitly add data tests.

```yaml
# models/marts/schema.yml

version: 2

models:
  - name: fct_orders

    description: One current record per order.

    columns:
      - name: order_id
        data_tests:
          - unique
          - not_null

      - name: source_sequence
        data_tests:
          - not_null

      - name: is_deleted
        data_tests:
          - not_null

      - name: order_date
        data_tests:
          - not_null

      - name: updated_at
        data_tests:
          - not_null

      - name: ingested_at
        data_tests:
          - not_null

      - name: order_status
        data_tests:
          - accepted_values:
              arguments:
                values:
                  - PENDING
                  - COMPLETED
                  - CANCELLED
                  - REFUNDED
```

Execute:

```bash
dbt test --select fct_orders
```

For composite business keys:

```sql
unique_key=['tenant_id', 'order_id']
```

This is particularly important in multi-tenant data warehouses where the same order ID might exist in multiple tenants.

Null values in matching-key columns should generally be rejected or handled through an explicitly designed surrogate key.

[data-warehouse-diagram:dbt-incremental-keys]

### 5.7. Step 6: Handle source deletes

A standard dbt MERGE incremental model primarily performs inserts and updates. It does not automatically delete target rows simply because those rows disappear from the source.

There are three common approaches:

| Approach              | Implementation                          | Use case                               |
| --------------------- | --------------------------------------- | -------------------------------------- |
| Soft delete           | Merge an `is_deleted` flag              | Auditing and recovery                  |
| Hard delete           | Custom MERGE or controlled deletion SQL | Regulatory or operational requirements |
| Partition replacement | Rebuild affected partitions             | Partitioned analytical datasets        |

For most analytical current-state tables, I would initially prefer soft deletes when retention requirements allow them.

```sql
SELECT *
FROM {{ ref('fct_orders') }}
WHERE is_deleted = FALSE
```

A custom CDC MERGE might implement:

```sql
MERGE INTO target_orders AS t
USING order_changes AS s
ON t.order_id = s.order_id

WHEN MATCHED
    AND s.operation = 'D'
    AND s.source_sequence > t.source_sequence
THEN DELETE

WHEN MATCHED
    AND s.operation <> 'D'
    AND s.source_sequence > t.source_sequence
THEN UPDATE SET
    order_amount = s.order_amount,
    status = s.status,
    source_sequence = s.source_sequence

WHEN NOT MATCHED
    AND s.operation <> 'D'
THEN INSERT (
    order_id,
    order_amount,
    status,
    source_sequence
)
VALUES (
    s.order_id,
    s.order_amount,
    s.status,
    s.source_sequence
);
```

This illustrates custom warehouse SQL rather than dbt's standard generated MERGE.

If hard deletes are used with unordered CDC, retain tombstones or a separate last-seen sequence store. Otherwise, a late-arriving insert could resurrect a previously deleted order.

[data-warehouse-diagram:dbt-incremental-deletes]

### 5.8. Step 7: Optimize MERGE performance

A common production issue is that dbt filters incoming records efficiently but still scans a very large destination table to find matching keys.

There are two separate optimization problems.

**Source-side optimization:**

Apply filters before expensive joins, window functions, and aggregations.

**Target-side optimization:**

Use appropriate physical table organization.

| Warehouse  | Optimization                                                |
| ---------- | ----------------------------------------------------------- |
| Redshift   | Distribution keys, sort keys, table maintenance             |
| Snowflake  | Micro-partition pruning and selective clustering            |
| BigQuery   | Partitioning and clustering                                 |
| Databricks | Liquid clustering or appropriate file layout and compaction |

dbt also supports `incremental_predicates` on compatible adapters.

Snowflake example:

```sql
{{
    config(
        materialized='incremental',
        incremental_strategy='merge',
        unique_key='order_id',
        incremental_predicates=[
            "DBT_INTERNAL_DEST.order_date >= "
            "dateadd(day, -7, current_date)"
        ]
    )
}}
```

This adds an additional matching condition to the MERGE operation and may reduce target scans.

### Critical production warning

Suppose order 101 was created 30 days ago but is updated today.

If the destination matching condition only considers orders created in the last seven days, the existing order may not match. MERGE can then insert another row with order ID 101.

Therefore, destination predicates must be aligned with the guaranteed update scope of the incoming records.

**Never introduce target-side pruning that changes the correctness of the MERGE operation.**

[data-warehouse-diagram:dbt-incremental-pruning]

## 6. How do you handle late-arriving data in dbt?

Late-arriving data is one of the biggest challenges in incremental processing.

A late-arriving record is a record that becomes available for processing after its expected processing window has passed.

### 6.1. Why a simple watermark can fail

Consider the following events:

| Order ID | Event time    | Ingestion time |
| -------- | ------------- | -------------- |
| 101      | Dec 10, 09:00 | Dec 10, 09:05  |
| 102      | Dec 10, 10:00 | Dec 10, 10:05  |
| 103      | Dec 11, 08:00 | Dec 11, 08:05  |
| 104      | Dec 10, 11:00 | Dec 12, 14:00  |

Assume the last processed event timestamp is December 11 at 08:00.

The incremental filter is:

```sql
WHERE event_timestamp > (
    SELECT MAX(event_timestamp)
    FROM {{ this }}
)
```

Order 104 arrives on December 12, but its event timestamp is December 10.

Consequently, the record is missed.

[data-warehouse-diagram:dbt-incremental-late]

There are several ways to solve this problem.

### 6.2. Approach 1: Use ingestion time instead of event time

Maintain multiple timestamps for different purposes.

| Column            | Meaning                                      |
| ----------------- | -------------------------------------------- |
| `created_at`      | When the business record was created         |
| `updated_at`      | When the source record was modified          |
| `event_timestamp` | When the business event occurred             |
| `ingested_at`     | When the warehouse received the record       |
| `processed_at`    | When the transformation processed the record |
| `source_sequence` | Authoritative order of source changes        |

Use ingestion time for identifying newly available data.

```sql
{% if is_incremental() %}

WHERE ingested_at >= (
    SELECT COALESCE(MAX(ingested_at), CAST('1900-01-01' AS TIMESTAMP))
    FROM {{ this }}
)

{% endif %}
```

The revised filter includes a fallback when an existing target is empty, so MAX(ingested_at) returning NULL cannot suppress all incoming records. This allows a historical business event to be processed when it arrives today. A timestamp is still not proof that all earlier source arrivals have committed: use the durable bounded ingestion checkpoint described below for critical workloads.

However, ingestion time alone does not determine which version of a record is authoritative. That requires source sequencing or reliable source update timestamps.

### 6.3. Approach 2: Implement a lookback window

Instead of processing only records newer than the previous watermark, reprocess a small historical window.

Snowflake or Redshift-style SQL:

```sql
{% if is_incremental() %}

WHERE ingested_at >= (

    SELECT DATEADD(
        day,
        -3,
        COALESCE(
            MAX(ingested_at),
            CAST('1900-01-01' AS TIMESTAMP)
        )
    )

    FROM {{ this }}

)

{% endif %}
```

BigQuery equivalent:

```sql
WHERE ingested_at >= (

    SELECT TIMESTAMP_SUB(
        COALESCE(
            MAX(ingested_at),
            TIMESTAMP('1900-01-01')
        ),
        INTERVAL 3 DAY
    )

    FROM {{ this }}

)
```

The overlap allows the model to recover records that would otherwise fall behind the checkpoint. dbt recommends considering lookback windows to reduce incremental drift.

### Choosing the lookback window

I would measure actual ingestion delays rather than arbitrarily selecting a time period.

Suppose the observed delay distribution is:

| Delay           | Percentage of records received |
| --------------- | ------------------------------ |
| Within 1 hour   | 85%                            |
| Within 24 hours | 96%                            |
| Within 3 days   | 99%                            |
| Within 7 days   | 99.9%                          |
| Within 30 days  | 99.99%                         |

[data-warehouse-diagram:dbt-incremental-lookback]

For the supplied three-day-delay example, 99 percent of events fall within the measured delay window and one percent outside it. At 5.5 GB/day, rereading today plus three earlier complete days is approximately 22 GB, or four times one day. This is a sizing illustration, not a guarantee that an ingestion-time lookback captures a given proportion of event-time delays.

Actual correctness depends on the selected watermark, ingestion guarantees, replay behavior, and source availability.

A larger lookback window improves coverage but increases processing costs. For a financial data warehouse, I would supplement it with reconciliation and controlled historical backfills.

### 6.4. Approach 3: Prevent out-of-order updates

Late-arriving records can introduce a more serious issue than missing data: overwriting correct records with older versions.

Consider the following CDC events:

| Order ID | Status     | Source sequence | Arrival order |
| -------- | ---------- | --------------- | ------------- |
| 101      | Pending    | 100             | 1             |
| 101      | Completed  | 102             | 2             |
| 101      | Processing | 101             | 3             |

The authoritative state is `Completed`, with sequence 102.

A normal MERGE that blindly updates matching records could replace it with `Processing`, even though sequence 101 is older.

[data-warehouse-diagram:dbt-incremental-stale]

For an append-only CDC source, I would:

1. Identify all newly ingested changes.
2. Deduplicate multiple incoming changes per business key.
3. Select the greatest authoritative source version.
4. Compare that version with the current target version.
5. Reject stale changes.
6. Merge accepted records.

Example dbt SQL pattern:

```sql
WITH latest_changes AS (

    SELECT
        order_id, customer_id, order_amount, order_status,
        created_at, updated_at, is_deleted, order_date,
        source_sequence,
        ingested_at

    FROM {{ ref('int_order_changes') }}

),

valid_changes AS (

    SELECT s.*

    FROM latest_changes AS s

    {% if is_incremental() %}

    LEFT JOIN {{ this }} AS t
        ON s.order_id = t.order_id

    WHERE t.order_id IS NULL
       OR s.source_sequence > t.source_sequence

    {% endif %}

)

SELECT *
FROM valid_changes
```

The revised fragment keeps the same nine current-state fields plus order_date used by fct_orders. It assumes int_order_changes already contains one authoritative incoming version per key, non-null comparable sequences and validated deletion metadata. It rejects stale versions before dbt writes; serialized target writers remain required because the SELECT check alone is not atomic with a later MERGE.

An ingestion checkpoint should be maintained separately in this architecture. Otherwise, rejected stale events may not advance a watermark calculated exclusively from successfully merged target rows.

I would also serialize writers to the target or implement an atomic version check directly inside a custom MERGE to prevent concurrency races.

### 6.5. Approach 4: Recompute affected partitions or business keys

Incremental processing becomes more complicated when the target contains aggregates.

Suppose daily sales contains:

| Date   | Revenue    |
| ------ | ---------- |
| Dec 10 | ₹10,00,000 |
| Dec 11 | ₹12,00,000 |
| Dec 12 | ₹15,00,000 |

On December 13, a late transaction worth ₹50,000 arrives for December 10.

The correct total becomes ₹10,50,000.

Blindly processing the new record and merging its aggregate value would be incorrect if the resulting value overwrites the original daily revenue.

Instead:

```sql
-- int_affected_order_dates contains all old/new dates for this frozen run.
WITH affected_dates AS (
    SELECT DISTINCT order_date FROM {{ ref('int_affected_order_dates') }}
)
SELECT d.order_date,
       COUNT(o.order_id) AS total_orders,
       CASE WHEN COUNT(o.order_id) = COUNT(o.order_amount)
            THEN COALESCE(SUM(o.order_amount), 0) END AS total_revenue,
       COUNT(o.order_id) - COUNT(o.order_amount) AS missing_amount_rows
FROM affected_dates d
LEFT JOIN {{ ref('stg_orders') }} o
    ON o.order_date = d.order_date AND o.is_deleted = FALSE
GROUP BY d.order_date
```

The revised example consumes int_affected_order_dates: a persisted, run-scoped distinct set of both old and new dates derived from committed CDC before/after images between durable lower/upper boundaries. stg_orders must expose the complete current state at that same captured upper boundary, including unmodified orders. A LEFT JOIN retains dates whose last order was deleted and returns an explicit zero count/revenue; missing amounts in surviving orders instead produce NULL plus a diagnostic. Merge these results on order_date or overwrite every explicitly affected partition. The run-scoped date set and frozen current-state source are upstream implementation contracts, not objects created by this snippet.

The principle is:

**Detect changes incrementally, but recompute the complete affected business grain.**

[data-warehouse-diagram:dbt-incremental-affected-grain]

If an update moves a record from one order date to another, both the old and new dates must be recomputed. If all orders for an affected date are deleted, the model must explicitly remove or zero that aggregate.

### 6.6. Approach 5: Use durable watermarks and control tables

For mission-critical pipelines, I would avoid depending entirely on:

```sql
SELECT MAX(updated_at)
FROM target_table
```

Instead, maintain a pipeline execution control table.

| Column                      | Purpose                            |
| --------------------------- | ---------------------------------- |
| `pipeline_name`             | Identifies the pipeline            |
| `run_id`                    | Unique execution identifier        |
| `last_successful_watermark` | Previous committed checkpoint      |
| `current_watermark`         | Upper boundary for the current run |
| `status`                    | Running, success, failed           |
| `records_processed`         | Processing metrics                 |
| `started_at`                | Execution start                    |
| `completed_at`              | Execution completion               |

The workflow becomes:

1. Read the last successful checkpoint.
2. Capture a stable upper boundary from committed source data.
3. Process records between the two boundaries.
4. Deduplicate and execute idempotent MERGE operations.
5. Validate data quality and reconciliation metrics.
6. Advance the checkpoint only after successful completion.

For Kafka-based ingestion, the checkpoint might be a collection of partition offsets rather than a single timestamp.

If the target write succeeds but checkpoint advancement fails, the next execution reprocesses the same interval. Idempotent MERGE operations prevent duplicate target records.

This is generally safer than relying on a timestamp inferred from the target's business records.

[data-warehouse-diagram:dbt-incremental-checkpoint]

## 7. How would you implement SCD Type 2 using dbt snapshots?

### 7.1. What is SCD Type 2?

Slowly Changing Dimension Type 2 preserves historical versions of dimension records whenever tracked attributes change.

Unlike SCD Type 1, which overwrites previous values, SCD Type 2 retains both current and historical values.

Consider a customer dimension.

Initial customer:

| customer_id | name  | city  | tier   |
| ----------- | ----- | ----- | ------ |
| 101         | Rahul | Patna | Silver |

Later, the customer moves to Mumbai and receives Gold membership.

With SCD Type 1:

| customer_id | name  | city   | tier |
| ----------- | ----- | ------ | ---- |
| 101         | Rahul | Mumbai | Gold |

Historical information is lost.

With SCD Type 2:

| customer_id | city   | tier   | valid_from | valid_to |
| ----------- | ------ | ------ | ---------- | -------- |
| 101         | Patna  | Silver | Jan 1      | Mar 15   |
| 101         | Mumbai | Gold   | Mar 15     | NULL     |

Both versions are retained.

[data-warehouse-diagram:dbt-incremental-scd-history]

This enables point-in-time reporting, historical customer segmentation, financial analysis, and auditing.

### 7.2. What are dbt snapshots?

dbt snapshots provide built-in functionality for capturing historical changes to mutable source records.

During each snapshot execution, dbt compares the current source state with the most recently recorded version. When it detects a change, it expires the previous version and creates a new one.

[data-warehouse-diagram:dbt-incremental-snapshot]

There are two principal change-detection strategies:

| Strategy  | Change detection                       |
| --------- | -------------------------------------- |
| Timestamp | Compare source modification timestamps |
| Check     | Compare configured attribute values    |

### 7.3. Timestamp strategy

The timestamp strategy uses a reliable source modification timestamp to identify changes.

For dbt v1.9 and later, YAML-based snapshot configuration is the preferred approach for new snapshots.

```yaml
# snapshots/customers.yml

snapshots:
  - name: customers_snapshot

    relation: source('raw', 'customers')

    config:
      schema: snapshots
      unique_key: customer_id
      strategy: timestamp
      updated_at: updated_at
      hard_deletes: invalidate
```

For older dbt projects, the equivalent legacy SQL snapshot definition is:

```sql
{% snapshot customers_snapshot %}

{{
    config(
        target_schema='snapshots',
        unique_key='customer_id',
        strategy='timestamp',
        updated_at='updated_at',
        invalidate_hard_deletes=true
    )
}}

SELECT
    customer_id,
    customer_name,
    city,
    membership_tier,
    updated_at

FROM {{ source('raw', 'customers') }}

{% endsnapshot %}
```

Use one definition, not both.

The timestamp strategy is generally preferred when the source reliably maintains a monotonically increasing modification timestamp for each record.

Execute the snapshot:

```bash
dbt snapshot --select customers_snapshot
```

### 7.4. How does dbt maintain snapshot history?

Suppose the initial customer state is:

```yaml
customer_id: 101
city: Patna
membership_tier: Silver
updated_at: 2026-01-01 09:00:00
```

After the first snapshot:

| ID  | City  | Tier   | Valid from   | Valid to |
| --- | ----- | ------ | ------------ | -------- |
| 101 | Patna | Silver | Jan 1, 09:00 | NULL     |

On March 15, the source changes:

```yaml
customer_id: 101
city: Mumbai
membership_tier: Gold
updated_at: 2026-03-15 10:00:00
```

After the next snapshot:

| ID  | City   | Tier   | Valid from    | Valid to      |
| --- | ------ | ------ | ------------- | ------------- |
| 101 | Patna  | Silver | Jan 1, 09:00  | Mar 15, 10:00 |
| 101 | Mumbai | Gold   | Mar 15, 10:00 | NULL          |

dbt automatically generates and maintains metadata columns.

| Column           | Purpose                                                         |
| ---------------- | --------------------------------------------------------------- |
| `dbt_scd_id`     | Identifier for an individual historical version                 |
| `dbt_updated_at` | Timestamp used for version tracking                             |
| `dbt_valid_from` | Beginning of the version's validity                             |
| `dbt_valid_to`   | End of validity; normally NULL for current version              |
| `dbt_is_deleted` | Deletion indicator when configured for explicit delete versions |

For timestamp snapshots, source timestamps generally determine version boundaries. For check snapshots without a configured update timestamp, the snapshot execution time is used.

### 7.5. Check strategy

Some source systems do not maintain reliable modification timestamps.

In that case, dbt can detect changes by comparing attribute values.

```yaml
# snapshots/customers_check.yml

snapshots:
  - name: customers_check_snapshot

    relation: source('raw', 'customers')

    config:
      schema: snapshots
      unique_key: customer_id
      strategy: check

      check_cols:
        - city
        - membership_tier
        - customer_status

      hard_deletes: invalidate
```

dbt creates a new version when any monitored attribute changes.

You can also configure:

```yaml
check_cols: all
```

However, monitoring every column can create unnecessary versions when technical metadata or irrelevant attributes change.

[data-warehouse-diagram:dbt-incremental-timestamp-check]

### Timestamp vs check strategy

| Feature                                | Timestamp                       | Check                                        |
| -------------------------------------- | ------------------------------- | -------------------------------------------- |
| Requires reliable update timestamp     | Yes                             | No                                           |
| Detects attribute differences directly | No                              | Yes                                          |
| Comparison overhead                    | Usually lower                   | Potentially higher                           |
| Handles newly added columns            | Generally simpler               | May require configuration changes            |
| Tracks selected attributes only        | Not inherently                  | Yes                                          |
| Recommended when                       | Reliable update metadata exists | Update metadata is unavailable or unreliable |

### 7.6. Handling hard deletes in snapshots

Suppose a customer is physically deleted from the operational database.

dbt supports several deletion behaviors on compatible adapters.

| Configuration              | Behavior                                       |
| -------------------------- | ---------------------------------------------- |
| `hard_deletes: ignore`     | Leave the existing snapshot version unchanged  |
| `hard_deletes: invalidate` | Expire the current version                     |
| `hard_deletes: new_record` | Add a historical version representing deletion |

For explicit deletion history:

```yaml
config:
  unique_key: customer_id
  strategy: timestamp
  updated_at: updated_at
  hard_deletes: new_record
```

This introduces a `dbt_is_deleted` metadata column.

The `hard_deletes` feature is available from dbt v1.9 on supported adapters, including BigQuery, Snowflake, Redshift, and PostgreSQL. Existing snapshots require review and may need a controlled schema migration before adopting it; dbt does not migrate existing history automatically. [Hard-delete configuration](https://docs.getdbt.com/reference/resource-configs/hard-deletes).

### Important consideration

A snapshot that detects hard deletes must receive the complete expected current-state key set.

If you filter the snapshot source to only customers updated today, dbt could interpret all other missing customers as deleted.

Therefore, I would not directly feed an incremental delta into a snapshot configured to detect hard deletes.

[data-warehouse-diagram:dbt-incremental-hard-deletes]

### 7.7. Build an SCD Type 2 dimension from the snapshot

I would expose a clean business-facing dimension rather than requiring analysts to directly query snapshot metadata.

```sql
-- models/marts/dim_customers.sql

{{ config(materialized='table') }}

SELECT
    dbt_scd_id AS customer_sk,

    customer_id,
    customer_name,
    city,
    membership_tier,

    dbt_valid_from AS valid_from,
    dbt_valid_to AS valid_to,

    CASE
        WHEN dbt_valid_to IS NULL THEN TRUE
        ELSE FALSE
    END AS is_current

FROM {{ ref('customers_snapshot') }}
```

This assumes deletion invalidation and the default NULL current-version convention. If explicit deletion versions or a future-date sentinel are configured, the `is_current` logic must be adjusted.

### Why use a surrogate key?

`customer_id` identifies the business entity, whereas `customer_sk` identifies an individual historical version.

| customer_sk | customer_id | city   | is_current |
| ----------- | ----------- | ------ | ---------- |
| SK001       | 101         | Patna  | False      |
| SK002       | 101         | Mumbai | False      |
| SK003       | 101         | Pune   | True       |

A fact table can reference the appropriate historical dimension version.

### 7.8. Perform point-in-time joins

Suppose an order was placed on February 15, when the customer lived in Patna.

Joining the order to the latest customer record would incorrectly assign it to Mumbai or Pune.

Incorrect join:

```sql
SELECT
    o.order_id,
    o.order_amount,
    c.city

FROM fct_orders AS o

JOIN dim_customers AS c
    ON o.customer_id = c.customer_id

WHERE c.is_current = TRUE;
```

Correct point-in-time join:

```sql
SELECT
    o.order_id,
    o.order_amount,
    c.customer_sk,
    c.city,
    c.membership_tier

FROM fct_orders AS o

LEFT JOIN dim_customers AS c

    ON o.customer_id = c.customer_id

   AND o.created_at >= c.valid_from

   AND (
       o.created_at < c.valid_to
       OR c.valid_to IS NULL
   );
```

[data-warehouse-diagram:dbt-incremental-point-in-time]

For the illustrated April 10, 2026 order, the half-open March 15–August 1 interval selects Mumbai, Gold and SK002. A February 15 order selects the earlier Patna version. Keep the source timestamp precision and time zone consistent on both sides of the join.

The validity interval should normally be half-open: `[valid_from, valid_to)`. This avoids matching two versions at the exact moment an attribute changes.

### 7.9. Validate SCD Type 2 history

I would introduce the following data quality checks:

| Test                       | Expected result                                    |
| -------------------------- | -------------------------------------------------- |
| Unique surrogate key       | One row per historical version                     |
| Valid business key         | No null customer IDs                               |
| Current-version uniqueness | At most one current version per entity             |
| Temporal integrity         | End time greater than start time                   |
| Non-overlapping intervals  | No overlapping versions                            |
| Referential integrity      | Fact records map to appropriate dimension versions |

Example custom dbt test:

```sql
-- tests/customer_single_current_version.sql

SELECT
    customer_id,
    COUNT(*) AS current_versions

FROM {{ ref('dim_customers') }}

WHERE is_current = TRUE

GROUP BY customer_id

HAVING COUNT(*) > 1
```

Test for overlapping historical versions:

```sql
-- tests/customer_overlapping_versions.sql

WITH version_history AS (

    SELECT
        customer_id,
        customer_sk,
        valid_from,
        valid_to,

        LEAD(valid_from) OVER (
            PARTITION BY customer_id
            ORDER BY valid_from, customer_sk
        ) AS next_valid_from

    FROM {{ ref('dim_customers') }}

)

SELECT *

FROM version_history

WHERE next_valid_from IS NOT NULL

  AND (
      valid_to IS NULL
      OR valid_to > next_valid_from
  )
```

Any returned records indicate a data quality failure.

### 7.10. Limitations of dbt snapshots

dbt snapshots are not equivalent to transaction-log-based CDC.

Consider the following source changes between two snapshot executions:

[data-warehouse-diagram:dbt-incremental-snapshot-limits]

If snapshots run at 09:00 and 18:00, intermediate Gold and Platinum states may never be observed.

Other limitations include unreliable source timestamps, late-arriving historical corrections, duplicate source keys, potentially expensive source comparisons, and inability to automatically reconstruct history that existed before snapshot collection.

For regulatory financial reporting that requires every historical change, I would use transaction-log CDC through Debezium or another CDC platform, retain immutable change events, and construct SCD Type 2 intervals using source sequencing.

### Incremental model vs snapshot vs CDC

| Feature                      | Incremental MERGE      | dbt snapshot          | Log-based CDC                  |
| ---------------------------- | ---------------------- | --------------------- | ------------------------------ |
| Maintain current state       | Yes                    | Yes                   | Yes, when materialized         |
| Preserve historical versions | Not by default         | Yes                   | Can preserve all events        |
| Capture intermediate changes | Not by default         | Not guaranteed        | Yes, with complete log capture |
| Execution pattern            | Scheduled or triggered | Periodic              | Continuous or microbatch       |
| Typical use case             | Current fact tables    | Historical dimensions | Auditable change history       |

## 8. When would you perform a full refresh?

A full refresh rebuilds an incremental model using its complete input dataset rather than applying only incremental changes.

```bash
dbt run --full-refresh --select fct_orders
```

To rebuild the model and execute its downstream dependencies:

```bash
dbt build --full-refresh --select fct_orders+
```

When a full refresh is effectively enabled, ordinary `is_incremental()` filtering is disabled, allowing the model to process its full input.

### 8.1. Business logic changes

Suppose the original revenue transformation is:

```sql
SELECT
    order_id,
    quantity * unit_price AS revenue

FROM orders
```

Later, the business changes its revenue calculation:

```sql
SELECT
    order_id,

    quantity * unit_price
        - discount_amount
        - refund_amount AS revenue

FROM orders
```

If dbt only processes new records, historical rows will continue using the old revenue definition.

| Historical period | Calculation       |
| ----------------- | ----------------- |
| January–November  | Old revenue logic |
| December onward   | New revenue logic |

This creates inconsistent reporting.

If the new definition must apply retrospectively, a full refresh or targeted historical backfill is necessary.

If the business intentionally changes the definition from a specific effective date, however, preserve that distinction rather than rewriting history indiscriminately.

[data-warehouse-diagram:dbt-incremental-full-refresh]

### 8.2. Schema changes

dbt provides the `on_schema_change` configuration for incremental models.

```sql
{{
    config(
        materialized='incremental',
        unique_key='order_id',
        on_schema_change='append_new_columns'
    )
}}
```

| Option               | Behavior                                                |
| -------------------- | ------------------------------------------------------- |
| `ignore`             | Does not synchronize schema changes                     |
| `fail`               | Fails when incompatible schema differences are detected |
| `append_new_columns` | Adds new columns without removing existing columns      |
| `sync_all_columns`   | Synchronizes added, removed, and supported type changes |

Suppose a new column is introduced:

```text
net_revenue = gross_revenue - discounts
```

Even if `append_new_columns` adds the new column successfully, existing historical records are not automatically backfilled.

A full refresh or targeted update is necessary if historical values must be populated.

[data-warehouse-diagram:dbt-incremental-schema-change]

### 8.3. Changes to the unique key or table grain

Suppose the original fact table uses:

```sql
unique_key='order_id'
```

Later, the business requires order-line-level analytics.

The new grain becomes:

```sql
unique_key=['order_id', 'order_line_id']
```

The target's existing records are now structurally incompatible with the new model grain.

A full rebuild, usually into a new version of the table followed by a controlled cutover, is appropriate.

### 8.4. Data corruption and incremental drift

Over time, an incremental table can diverge from the source due to:

- Missed CDC events.
- Incorrect incremental filters.
- Late-arriving records outside the lookback period.
- Duplicate records.
- Incorrect deduplication.
- Unprocessed source deletes.
- Historical pipeline failures.

When corruption is widespread and the source is authoritative and complete, a full refresh may be simpler and safer than individually repairing millions of inconsistent records.

### 8.5. Historical backfills and source reloads

Suppose an upstream data provider reloads three years of corrected data.

If the corrections affect only a small subset of dates, I would perform a targeted backfill.

If they affect most of the dataset, a complete rebuild might be more economical.

The decision should depend on processing costs, data volume, affected grain, and recovery SLA.

### 8.6. Physical table design changes

Certain warehouse-specific changes may require or benefit from rebuilding a table.

Examples include major partitioning changes, redesigning clustering or sorting, changing distribution strategies, and migrating table formats.

However, a full refresh is not always necessary. Some warehouses support in-place physical reorganization or automatic optimization.

## 9. Full refresh vs targeted backfill

Consider a 20 TB fact table containing 1,000 days of data.

Average daily volume:

**20,000 GB / 1,000 days = 20 GB/day.**

If a data quality issue affects the last 10 days:

**10 days × 20 GB/day = 200 GB.**

A targeted backfill would process approximately 200 GB rather than the entire 20 TB dataset, assuming effective partition pruning.

[data-warehouse-diagram:dbt-incremental-backfill]

Assumes uniform daily data volume and effective pruning. Actual compute savings depend on query plans, joins, and target writes.

### 9.1. Decision matrix

| Scenario                         | Preferred approach                   |
| -------------------------------- | ------------------------------------ |
| New daily records                | Incremental                          |
| Recent updates                   | MERGE                                |
| Late records within lookback     | Incremental replay                   |
| Correction to specific dates     | Partition backfill                   |
| Correction to selected customers | Key-based backfill                   |
| Global business logic change     | Full refresh                         |
| Change in table grain            | Full rebuild                         |
| Widespread data corruption       | Full rebuild if recoverable          |
| Small dimension table            | Regular table rebuild may be simpler |
| Large historical snapshot        | Preserve and repair history          |

### 9.2. Implementing a parameterized backfill

BigQuery example:

```sql
{{ config(materialized='incremental', incremental_strategy='merge',
          unique_key='order_id', on_schema_change='fail') }}
{% set start = var('backfill_start', none) %}
{% set end = var('backfill_end', none) %}
{% if (start is none) != (end is none) %}
    {{ exceptions.raise_compiler_error('Supply both backfill dates') }}
{% endif %}
{% if start is not none %}
    {% set start_day = modules.datetime.datetime.strptime(start, '%Y-%m-%d') %}
    {% set end_day = modules.datetime.datetime.strptime(end, '%Y-%m-%d') %}
    {% if start_day.strftime('%Y-%m-%d') != start or end_day.strftime('%Y-%m-%d') != end or start_day >= end_day %}
        {{ exceptions.raise_compiler_error('Require ISO dates and start < end') }}
    {% endif %}
    {% if execute and not is_incremental() %}
        {{ exceptions.raise_compiler_error('Backfill requires an initialized incremental target and no full refresh') }}
    {% endif %}
{% endif %}
SELECT * FROM {{ ref('stg_orders') }}
WHERE 1 = 1
{% if start is not none %}
    AND order_date >= DATE('{{ start }}') AND order_date < DATE('{{ end }}')
{% elif is_incremental() %}
    AND ingested_at >= (
        SELECT COALESCE(MAX(ingested_at), TIMESTAMP('1900-01-01')) FROM {{ this }}
    )
{% endif %}
```

Execute:

```bash
dbt run --select fct_orders \
  --vars '{
    "backfill_start": "2026-01-01",
    "backfill_end": "2026-02-01"
  }'
```

The repaired BigQuery example validates paired ISO date boundaries and start < end, requires an already initialized incremental target when backfill variables are used, and keeps MERGE with the validated order key. The exclusive end avoids overlapping date ranges. The command uses Bash line continuation; it is a documentation example, not a command run against this repository. A partial first build or full-refresh invocation with backfill variables is intentionally rejected.

Use the authoritative current-state source and approved model definition at a fixed input cut. A keyed MERGE does not remove target rows absent from the replacement: preserve tombstones or implement complete date/key replacement, including both sides of moved dates. Versioned restatements need an explicit publication contract rather than accidentally overwriting newer business state. Prevent conflicting concurrent writers.

### 9.3. Protect critical models from accidental full refresh

For extremely large tables, dbt allows explicit full-refresh controls.

```sql
{{
    config(
        materialized='incremental',
        unique_key='order_id',
        full_refresh=false
    )
}}
```

Alternatively, configure it in `dbt_project.yml`:

```yaml
models:
  enterprise_warehouse:
    marts:
      +materialized: incremental
      +full_refresh: false
```

The explicit `full_refresh` resource configuration takes precedence over the command-line flag. This helps prevent accidental large-scale rebuilds.

### 9.4. Should dbt snapshots be fully refreshed?

Snapshot history must be treated differently from ordinary incremental models.

Suppose a customer snapshot contains five years of historical versions, but the operational source contains only current customer records.

Dropping the snapshot and rebuilding it from the source would permanently lose the historical states unless another historical data source or backup exists.

Importantly, including snapshots in `dbt build --full-refresh` does not ordinarily drop and rebuild their historical tables. Snapshot executions continue to preserve existing history.

I would maintain backups, restrict destructive permissions, and implement controlled migrations when changing snapshot configurations.

## 10. How would you safely perform a full refresh in production?

For a critical multi-terabyte fact table, I would not casually replace the production table while downstream dashboards are actively using it.

Instead, I would implement a controlled rebuild and cutover.

| Phase        | Action                                                           |
| ------------ | ---------------------------------------------------------------- |
| Assessment   | Estimate compute, duration, dependencies, and affected consumers |
| Backup       | Preserve the existing production table                           |
| Isolation    | Rebuild into a separate schema or shadow table                   |
| Reprocessing | Process a consistent historical source snapshot                  |
| Catch-up     | Apply changes received during the rebuild                        |
| Validation   | Compare counts, financial totals, checksums, and data quality    |
| Cutover      | Swap tables or redirect a stable serving view                    |
| Observation  | Monitor correctness, latency, and downstream failures            |
| Rollback     | Restore the previous version if necessary                        |

Warehouse-specific capabilities such as cloning, snapshots, table swapping, transactional DDL, or stable views can simplify this process.

I would also verify grants, row-level security, masking policies, downstream dependencies, and metadata before the cutover.

[data-warehouse-diagram:dbt-incremental-rebuild]

## 11. How would you orchestrate incremental dbt pipelines using Airflow?

In an enterprise environment, dbt is typically part of a larger orchestration workflow rather than the only processing component.

1. **Ingestion completion sensor**

   Confirm CDC batches or raw files are committed.
2. **Capture processing boundaries**

   Read and persist the watermark for this run.
3. **Run staging and intermediate models**

   Standardize, validate, and deduplicate incoming records.
4. **Execute dbt snapshots**

   Maintain historical dimension versions.
5. **Execute incremental fact models**

   Apply inserts, updates, and delete handling.
6. **Build reporting marts**

   Recompute affected business aggregates.
7. **Data quality and reconciliation**

   Validate records, financial metrics, and freshness.
8. **Commit watermark and publish**

   Mark the batch successful and notify consumers.

[data-warehouse-diagram:dbt-incremental-airflow]

### Example Airflow DAG

```python
# Airflow 2-style partial scaffold; install a compatible pinned environment.
import pendulum
from airflow import DAG
from airflow.operators.bash import BashOperator

with DAG(
    dag_id="dbt_incremental_pipeline",
    start_date=pendulum.datetime(2026, 1, 1, tz="UTC"),
    schedule="0 * * * *",
    catchup=False,
    max_active_runs=1,
    default_args={"retries": 2},
) as dag:
    source_freshness = BashOperator(
        task_id="source_freshness", bash_command="dbt source freshness"
    )
    build_staging = BashOperator(
        task_id="build_staging", bash_command="dbt build --select path:models/staging"
    )
    run_snapshots = BashOperator(
        task_id="run_snapshots", bash_command="dbt snapshot"
    )
    source_freshness >> build_staging >> run_snapshots
```

The flattened snippet is repaired as an Airflow 2-style three-task DAG with explicit dependencies. Source freshness checks age, not ingestion-batch completeness. The three tasks are only a partial scaffold and do not yet build facts/marts or commit a durable watermark. For Airflow 3, use the supported SDK and standard-provider imports for the pinned installation. This is a simplified orchestration example. A production implementation would additionally include ingestion readiness sensors, intermediate model execution, durable checkpoints, reconciliation tasks, secrets management, isolated execution environments, and explicit resource pools.

Airflow's `max_active_runs=1` prevents overlapping runs of this DAG, but it does not prevent another DAG or external application from writing to the same target table. Cross-pipeline write coordination is still required.

## 12. Production considerations for incremental dbt models

### 12.1. Idempotency

Executing the same incremental batch multiple times should produce the same logical target state.

For example:

```text
Run 1: 100,000 incoming records
Run 2: Same 100,000 records
Run 3: Same 100,000 records

Expected new logical records: 100,000
Not: 300,000
```

Idempotency requires stable keys, deterministic deduplication, appropriate write strategies, and controlled update ordering.

[data-warehouse-diagram:dbt-incremental-idempotency]

### 12.2. Concurrency management

Suppose two dbt runs process the same target simultaneously.

One run might contain source sequence 100 and the other sequence 101.

If sequence 100 commits after sequence 101, the target could regress to an older state.

I would use serialized target writers, workload isolation, atomic sequence-aware MERGE logic where necessary, and orchestrator-level locking.

[data-warehouse-diagram:dbt-incremental-concurrency]

### 12.3. Incremental joins

Consider an order fact model joining customer and product dimensions.

```sql
SELECT
    o.order_id,
    c.customer_segment,
    p.product_category,
    o.order_amount

FROM orders AS o

JOIN customers AS c
    ON o.customer_id = c.customer_id

JOIN products AS p
    ON o.product_id = p.product_id
```

If the customer's segment changes, previously materialized orders may need updates even when no order record has changed.

Possible solutions include keeping mutable attributes in separate dimensions, detecting changes from every relevant upstream dependency, recomputing affected order IDs, or using SCD Type 2 point-in-time joins.

The incremental boundary should therefore be defined by **all dependencies that can affect the output**, not merely the primary fact table.

[data-warehouse-diagram:dbt-incremental-dependencies]

### 12.4. Monitoring and alerting

I would maintain a centralized operational dashboard containing metrics such as:

[data-warehouse-diagram:dbt-incremental-monitoring]

The supplied illustrative run takes 8.4 minutes against a thirty-minute SLA, has twelve-minute freshness lag, processes 225,000 records, reports zero duplicate business keys, 1,240 late records (about 0.55 percent) and twelve rejected records requiring investigation. The collapsed chart does not provide a usable per-run time series.

dbt artifacts such as `run_results.json`, `manifest.json`, and source freshness results can be collected alongside warehouse query metrics and Airflow execution metadata.

Alerts should cover stale watermarks, abnormal record volumes, excessive execution times, failed tests, duplicate keys, reconciliation differences, and unexpected compute consumption.

### 12.5. Reconciliation

For a financial data warehouse, record counts alone are not sufficient.

I would compare:

| Metric             | Source    | Target    | Expected difference |
| ------------------ | --------- | --------- | ------------------- |
| Order count        | 1,000,000 | 1,000,000 | 0                   |
| Revenue            | ₹50 crore | ₹50 crore | ₹0                  |
| Cancelled orders   | 12,500    | 12,500    | 0                   |
| Distinct order IDs | 1,000,000 | 1,000,000 | 0                   |

Additional checks should compare tenant-level totals, currency-level totals, daily aggregates, record-level hashes, and deletion counts at equivalent processing boundaries.

[data-warehouse-diagram:dbt-incremental-reconciliation]

## 13. Common incremental dbt mistakes

| Mistake                             | Consequence                            | Solution                               |
| ----------------------------------- | -------------------------------------- | -------------------------------------- |
| Using creation time as watermark    | Misses updates                         | Use ingestion or modification metadata |
| Using strict `>` timestamp filters  | Misses boundary records                | Use overlap and idempotent writes      |
| Missing `unique_key`                | Duplicate target records               | Configure and validate business keys   |
| Duplicate incoming keys             | MERGE failure or incorrect writes      | Deterministic deduplication            |
| Ignoring source deletes             | Stale target records                   | Tombstones or explicit deletion logic  |
| Blindly merging old events          | Latest state gets overwritten          | Source sequence validation             |
| Unsafe target predicates            | Duplicate or unmatched rows            | Guarantee matching scope               |
| Overwriting incomplete partitions   | Data loss                              | Recompute complete partitions          |
| Ignoring changed dimensions         | Stale denormalized facts               | Dependency-aware incrementality        |
| Assuming schema sync backfills data | Null or inconsistent historical values | Historical backfill                    |
| Running concurrent writers          | Race conditions                        | Serialize or coordinate writes         |
| Advancing checkpoint before success | Permanent data gaps                    | Commit checkpoint after validation     |
| Dropping snapshot tables            | Loss of historical versions            | Backups and restricted permissions     |
| Excessive full refreshes            | High cost and SLA breaches             | Targeted backfills                     |

## 14. Recommended materialization and strategy selection

| Workload | Starting materialization / strategy |
| --- | --- |
| Immutable logs or events | Incremental append with durable replay protection |
| Mutable orders, loans or transactions | Incremental MERGE with stable keys and source sequencing |
| Partitioned daily aggregates | Incremental partition overwrite with complete replacements |
| Historical customer dimensions | Snapshots; retain CDC when every intermediate change matters |
| Very large time-series datasets | Microbatch on a supported adapter |
| Small dimensions or reference tables | Table |
| Lightweight staging transformations | View |
| Reusable lightweight intermediate SQL | Ephemeral where appropriate |

[data-warehouse-diagram:dbt-incremental-selection]

## 15. End-to-end enterprise architecture

For a large-scale enterprise data platform, I would combine CDC, incremental transformations, historical dimensions, orchestration, and data quality into the following architecture.

[data-warehouse-diagram:dbt-incremental-enterprise]

This architecture provides incremental processing, reliable current-state datasets, historical reporting, restartability, and independent compute scaling.

## 16. Interview-ready answer

I would implement incremental transformations in dbt using the incremental materialization, reliable change-detection metadata, appropriate business keys, and a warehouse-specific incremental strategy.

For mutable datasets such as orders and financial transactions, I would generally use MERGE with deterministic deduplication and source sequence validation. For immutable events, I would use append-based processing with durable ingestion checkpoints. For partitioned aggregates, I would prefer partition overwrite where supported, and for large time-series datasets, I would evaluate microbatch processing.

To handle late-arriving records, I would distinguish event time from ingestion time, introduce a configurable lookback window, and maintain durable processing checkpoints. I would also ensure older CDC events cannot overwrite newer source versions and recompute complete affected business grains when processing aggregates.

For SCD Type 2, I would use dbt snapshots with the timestamp strategy when reliable modification timestamps exist, or the check strategy otherwise. I would maintain historical validity intervals, surrogate keys, deletion handling, and point-in-time joins. If every intermediate source change must be preserved, I would retain transaction-log CDC rather than relying exclusively on periodic snapshots.

I would perform full refreshes when historical business logic changes, table grain changes, widespread corruption occurs, or schema changes require historical recomputation. For localized issues, I would prefer targeted backfills to reduce processing costs.

Finally, I would orchestrate the entire workflow using Airflow, enforce idempotency and concurrency controls, monitor processing checkpoints, and implement data quality tests and financial reconciliation.

**The most important principle is that an incremental pipeline must produce the same logically correct result as a full transformation over the equivalent source state, while processing significantly less data.**

### Official dbt documentation

- [Materializations](https://docs.getdbt.com/docs/build/materializations)
- [Incremental models](https://docs.getdbt.com/docs/build/incremental-models)
- [Incremental strategies](https://docs.getdbt.com/docs/build/incremental-strategy)
- [Microbatch incremental models](https://docs.getdbt.com/docs/build/incremental-microbatch)
- [dbt snapshots](https://docs.getdbt.com/docs/build/snapshots)
- [Snapshot configurations](https://docs.getdbt.com/reference/snapshot-configs)

The examples use an illustrative e-commerce architecture and a mixture of portable SQL and explicitly identified warehouse-specific syntax. They have not been executed against a live warehouse. Adapter compatibility, transaction guarantees, and SQL dialects should be verified against the deployed dbt version before production implementation.
