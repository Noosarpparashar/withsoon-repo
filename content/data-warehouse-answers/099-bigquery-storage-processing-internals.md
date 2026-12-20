# How does BigQuery store and process data internally?

BigQuery is a distributed, column-oriented analytical data warehouse designed to process terabytes and petabytes of data using massively parallel execution.

Its internal architecture separates persistent storage, computation, and intermediate data processing. This allows BigQuery to scale storage independently of compute while efficiently executing complex analytical queries.

The major technologies involved are:

| Component           | Responsibility                                                  |
| ------------------- | --------------------------------------------------------------- |
| Capacitor           | Internal columnar storage format                                |
| Colossus            | Distributed persistent storage                                  |
| Dremel              | Distributed SQL query execution engine                          |
| Jupiter             | High-bandwidth data center network                              |
| Borg                | Infrastructure resource management and scheduling               |
| Distributed Shuffle | Intermediate data storage and exchange between execution stages |

## 1. BigQuery internal storage and processing architecture

[data-warehouse-diagram:bq-internals-architecture]

The fundamental distinction is:

- **Capacitor determines how data is represented and encoded.**
- **Colossus determines how persistent data is stored and accessed.**
- **Dremel determines how queries are executed.**
- **Shuffle determines how intermediate data moves between execution stages.**

These components work together without users configuring physical storage placement or individual worker processes. Architecture diagrams and named technologies summarize public explanations, not a guaranteed physical plan for every BigQuery query. [Storage overview](https://docs.cloud.google.com/bigquery/docs/storage_overview) and [query-plan explanation](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation) describe the service abstractions.

## 2. What is the Capacitor columnar storage format?

Capacitor is Google's proprietary columnar storage format designed specifically for large-scale analytical workloads in BigQuery. It replaced Google's earlier ColumnIO storage format.

When data is loaded from CSV, JSON, Avro or Parquet into a native BigQuery table, BigQuery converts it into Capacitor.

Capacitor is responsible for:

- Column-oriented data storage.
- Data compression and encoding.
- Nested and repeated field representation.
- Physical data organization.
- Collection of statistics for query optimization.
- Efficient parallel data reads.

The encoded data is persisted in Colossus. Google's [Capacitor engineering article](https://cloud.google.com/blog/products/bigquery/inside-capacitor-bigquerys-next-generation-columnar-storage-format) explains published encoding principles; this answer does not specify a public binary file format.

### 2.1 Row-oriented versus column-oriented storage

Consider an employee table:

| Employee ID | Name  | Department  | Salary |
| ----------- | ----- | ----------- | ------ |
| 101         | Rahul | Engineering | 100000 |
| 102         | Aman  | Finance     | 90000  |
| 103         | Rohit | Engineering | 120000 |
| 104         | Priya | Finance     | 110000 |

A traditional row-oriented database stores the values of each record together. A columnar database organizes values belonging to the same column together.

[data-warehouse-diagram:bq-internals-storage-orientation]

Consider the following query:

```sql
SELECT SUM(salary)
FROM employees;
```

A typical row-store heap scan reads pages containing full records. A covering index, columnstore feature or other access path can change that comparison; it is a storage-layout illustration rather than a claim about every relational query.

In BigQuery, the engine can read the salary column without reading unrelated columns.

### 2.2 Why is columnar storage efficient for analytics?

Suppose a table contains:

- 10 billion records.
- 100 columns.
- 10 TB of logical data.
- Approximately equal-sized columns for simplicity.

A query accesses only three columns.

```sql
SELECT
    department,
    location,
    SUM(salary)
FROM employees
GROUP BY department, location;
```

[data-warehouse-diagram:bq-internals-column-projection]

Under equal-width assumptions, three of 100 columns represent 300 decimal GB out of 10 TB: 97% less logical payload.

Actual scan volumes depend on column widths, filters, partitioning, clustering and data types.

Columnar storage provides several advantages:

| Advantage              | Explanation                                              |
| ---------------------- | -------------------------------------------------------- |
| Reduced I/O            | Reads only referenced columns                            |
| Better compression     | Similar data values are stored together                  |
| Efficient aggregation  | Processes collections of values from the same column     |
| Lower network overhead | Transfers less unnecessary data                          |
| Parallel execution     | Independent storage blocks can be processed concurrently |
| Cost optimization      | Column projection can reduce on-demand query charges     |

### 2.3 What happens internally when data is loaded?

Consider loading a 1 TB Parquet dataset from Google Cloud Storage.

[data-warehouse-diagram:bq-internals-native-load]

BigQuery manages the physical storage organization automatically. Users do not need to configure internal file sizes, compression codecs or storage shard placement.

An important distinction is that loading Parquet into a native BigQuery table converts the data into Capacitor. An external Parquet table, by contrast, can query the underlying files without that native storage conversion.

## 3. How does BigQuery compress data?

Column-oriented storage creates favorable conditions for compression because values belonging to the same column generally have similar data types and often contain repetitive patterns.

Capacitor uses advanced encoding strategies derived from columnar database research. Google's published architecture describes techniques involving run-length encoding, dictionary encoding and other specialized representations.

The following examples illustrate the underlying compression principles rather than an exact specification of Capacitor's proprietary binary format.

### 3.1 Run-Length Encoding (RLE)

Run-length encoding compresses consecutive repetitions of the same value.

Consider a `country` column.

[data-warehouse-diagram:bq-internals-rle]

Instead of storing nine individual values, the representation contains three runs.

RLE is particularly effective for columns such as:

- Country codes.
- Transaction statuses.
- Product categories.
- Boolean flags.
- Repeated dates.

However, its efficiency decreases when consecutive values are different.

### 3.2 Dictionary encoding

Dictionary encoding replaces repeated values with compact integer identifiers.

Original column:

```text
Engineering
Finance
Engineering
Marketing
Finance
Engineering
```

**Dictionary**

| ID | Value       |
| -- | ----------- |
| 0  | Engineering |
| 1  | Finance     |
| 2  | Marketing   |

[data-warehouse-diagram:bq-internals-dictionary]

Rather than storing long strings repeatedly, the storage engine can represent them with smaller identifiers.

This technique is particularly beneficial for low-cardinality categorical columns.

It is generally less beneficial for columns containing mostly unique values, such as randomly generated UUIDs.

### 3.3 Frame-of-reference encoding

This technique represents numeric values relative to a reference value.

Consider the following numbers:

```text
100001
100004
100007
100010
100012
```

Choose the reference value:

```text
Reference = 100000
```

The encoded differences become:

```text
1, 4, 7, 10, 12
```

Smaller numeric differences may require fewer bits to represent.

Such techniques are useful for numerical data with limited variation within a storage block.

### 3.4 Bit-packing

Consider a column that contains only eight possible numeric values, ranging from 0 to 7.

Only three bits are required to represent each value.

**ceil(log2(8)) = 3 bits per value.**

Instead of using a conventional 64-bit integer representation, an appropriate encoding can pack multiple small values into a compact binary representation.

The actual compression strategy depends on the data distribution and the storage engine's encoding decisions.

### 3.5 Record reordering

One interesting optimization described in Google's Capacitor architecture is physical record reordering.

Consider this dataset:

| Country | Status   |
| ------- | -------- |
| India   | Active   |
| USA     | Inactive |
| India   | Active   |
| USA     | Inactive |
| India   | Active   |
| USA     | Inactive |

The country column has six separate runs.

If records are physically reorganized:

| Country | Status   |
| ------- | -------- |
| India   | Active   |
| India   | Active   |
| India   | Active   |
| USA     | Inactive |
| USA     | Inactive |
| USA     | Inactive |

Both columns become more compressible.

Finding a globally optimal ordering across many columns is computationally expensive. Capacitor uses heuristic models to balance encoding efficiency, anticipated access patterns and ingestion overhead.

This is also one reason you should never assume that BigQuery preserves insertion order. SQL results require an explicit `ORDER BY` when ordering matters.

### 3.6 Does compression reduce BigQuery costs?

Yes, but the impact depends on the billing model.

| Billing component        | Impact of physical compression                                     |
| ------------------------ | ------------------------------------------------------------------ |
| Logical storage billing  | Does not directly reduce billed logical size                       |
| Physical storage billing | Can reduce storage charges                                         |
| On-demand query billing  | Compression alone does not directly reduce billed logical bytes    |
| Capacity-based compute   | Can improve I/O efficiency and potentially reduce slot consumption |

For example, suppose:

- Logical table size: 10 TB.
- Compressed physical size: 2 TB.
- Compression ratio: 5:1.

BigQuery may physically read significantly less data than its logical representation. However, a full on-demand scan is not automatically billed as a 2 TB scan merely because the data compresses to 2 TB.

### Monitoring compression ratios

```sql
SELECT
    table_schema,
    table_name,
    ROUND(
        total_logical_bytes / POW(1024, 3), 2
    ) AS logical_gib,
    ROUND(
        current_physical_bytes / POW(1024, 3), 2
    ) AS physical_gib,
    ROUND(
        SAFE_DIVIDE(
            total_logical_bytes,
            current_physical_bytes
        ), 2
    ) AS compression_ratio
FROM
    `my-project`.`region-us`.INFORMATION_SCHEMA.TABLE_STORAGE
WHERE
    deleted = FALSE
ORDER BY logical_gib DESC;
```

Use this as an approximate current-data compression indicator. The [TABLE_STORAGE reference](https://docs.cloud.google.com/bigquery/docs/information-schema-table-storage) explains metric definitions and snapshot/clone reporting caveats. Use the matching job region; include recovery storage and dataset billing configuration in a full cost analysis. Instantaneous metadata is not a time-weighted invoice.

## 4. How are nested and repeated fields stored internally?

One of BigQuery's most important architectural capabilities is its ability to store hierarchical data without converting everything into flat relational tables.

BigQuery supports:

| Data type       | Purpose                                  |
| --------------- | ---------------------------------------- |
| `STRUCT`        | Represents nested attributes             |
| `ARRAY`         | Represents repeated values               |
| `ARRAY<STRUCT>` | Represents repeated complex objects      |
| `JSON`          | Represents flexible semi-structured data |

### 4.1 Example: E-commerce orders

A traditional relational model might contain:

```text
customers
    customer_id
    customer_name

orders
    order_id
    customer_id
    order_date

order_items
    order_id
    product_id
    quantity
    price
```

Querying customer, order and product information may require multiple joins.

BigQuery can represent the same order and its associated items using a hierarchical structure.

```sql
CREATE TABLE ecommerce.orders (
    order_id INT64,
    order_date DATE,

    customer STRUCT<
        customer_id INT64,
        customer_name STRING,
        city STRING
    >,

    items ARRAY<
        STRUCT<
            product_id INT64,
            product_name STRING,
            quantity INT64,
            price NUMERIC
        >
    >
)
PARTITION BY order_date
CLUSTER BY order_id;
```

An individual record might look like:

```json
{
  "order_id": 1001,
  "order_date": "2026-12-01",
  "customer": {
    "customer_id": 501,
    "customer_name": "Rahul",
    "city": "Delhi"
  },
  "items": [
    {
      "product_id": 101,
      "product_name": "Laptop",
      "quantity": 1,
      "price": 75000
    },
    {
      "product_id": 102,
      "product_name": "Mouse",
      "quantity": 2,
      "price": 1000
    }
  ]
}
```

[data-warehouse-diagram:bq-internals-nested-order]

### 4.2 Does BigQuery store this entire object as JSON?

Not when the table is defined using typed `STRUCT` and `ARRAY` fields.

BigQuery organizes the leaf attributes into columnar representations, conceptually similar to:

```text
order_id
order_date
customer.customer_id
customer.customer_name
customer.city
items.product_id
items.product_name
items.quantity
items.price
```

However, simply separating these leaf attributes into columns creates a problem.

How does BigQuery determine:

- Which item belongs to which order?
- Where one array ends and another begins?
- Whether a nested object exists?
- Whether a particular leaf field is NULL?
- Whether an array contains no elements?

BigQuery addresses this using the Dremel encoding model.

### 4.3 Definition levels and repetition levels

Dremel's columnar representation associates values with structural information called definition levels and repetition levels.

**Definition level** identifies how much of the nullable or repeated field path exists.

**Repetition level** identifies where repetition occurs in the hierarchical field path.

Together, these allow the engine to reconstruct requested parts of hierarchical records using their leaf columns. The same underlying approach influenced Apache Parquet.

Consider a simplified schema with a repeated `items` field containing an optional `price` attribute.

```text
Order 1001 → items: [{price: 500}, {price: 700}]
Order 1002 → items: [{price: 300}]
Order 1003 → items: []
Order 1004 → items: [{price: NULL}]
```

A conceptual encoded representation could be:

| Price value | Definition level | Repetition level |
| ----------- | ---------------- | ---------------- |
| 500         | 2                | 0                |
| 700         | 2                | 1                |
| 300         | 2                | 0                |
| —           | 0                | 0                |
| —           | 1                | 0                |

Here:

- Definition level 2 indicates that an item and its price exist.
- Definition level 1 indicates that an item exists but its price is NULL.
- Definition level 0 indicates that the repeated item path is absent, as with an empty array.
- Repetition level 0 starts a new top-level record.
- Repetition level 1 continues the repeated items of the current record.

[data-warehouse-diagram:bq-internals-nested-structure]

These levels illustrate a simplified repeated-item path with an optional price, not the exact levels for every field in the full orders schema. The final example contains an existing STRUCT whose price is null; it does not propose storing a null array element. Deeper optional/repeated paths introduce more levels.

### 4.4 How does BigQuery query nested fields?

A query can directly access attributes inside a `STRUCT`.

```sql
SELECT
    order_id,
    customer.customer_name,
    customer.city
FROM ecommerce.orders;
```

BigQuery does not need to read the `items` attributes for this query.

To access repeated records, use `UNNEST`.

```sql
SELECT
    o.order_id,
    i.product_name,
    i.quantity,
    i.price
FROM ecommerce.orders AS o
CROSS JOIN UNNEST(o.items) AS i;
```

Output:

| order_id | product_name | quantity | price |
| -------- | ------------ | -------- | ----- |
| 1001     | Laptop       | 1        | 75000 |
| 1001     | Mouse        | 2        | 1000  |

`UNNEST` expands an array into individual rows.

Use LEFT JOIN UNNEST with an appropriate ON condition when empty-array parents must remain. CROSS JOIN UNNEST produces one row per element and omits empty parents. Several independent UNNEST operations can multiply row counts; preserve the intended fact grain and array relationship.

### 4.5 Why do nested fields reduce shuffle?

Consider calculating the total value of each order using a normalized model.

```sql
SELECT
    o.order_id,
    COALESCE(SUM(i.quantity * i.price), 0) AS order_total
FROM ecommerce.orders_flat o
LEFT JOIN ecommerce.order_items i
    ON o.order_id = i.order_id
GROUP BY o.order_id;
```

A large distributed join may require repartitioning the orders and order items by `order_id`.

With a nested model:

```sql
SELECT
    order_id,
    COALESCE(
        (
            SELECT SUM(i.quantity * i.price)
            FROM UNNEST(items) AS i
        ),
        0
    ) AS order_total
FROM ecommerce.orders;
```

The associated items are already represented within their parent order.

[data-warehouse-diagram:bq-internals-nested-vs-flat]

The nested representation avoids this particular parent-child join and can reduce intermediate movement. The normalized comparison now uses LEFT JOIN and COALESCE so both illustrative totals retain empty orders as zero. Validate quantity/price and define null policy before arithmetic: missing financial values must not silently be treated as valid zeros. Relationship keys must identify one parent order, and aggregate currencies must be compatible.

### 4.6 When should you avoid nested modeling?

Nested structures are not universally better than traditional dimensional models.

| Good use cases             | Less suitable use cases                             |
| -------------------------- | --------------------------------------------------- |
| Orders and order items     | Extremely high-cardinality child collections        |
| Documents and attributes   | Frequently updated shared dimensions                |
| User sessions and events   | Complex many-to-many relationships                  |
| Invoices and invoice lines | Independently managed fact tables                   |
| API responses              | Workloads requiring independent child-level updates |

For example, embedding millions of transactions inside one customer record may create oversized records, skew and expensive array expansion.

BigQuery also supports efficient star schemas. Denormalization should be driven by access patterns, relationship cardinality and update frequency.

## 5. How does BigQuery's distributed shuffle architecture work?

Shuffle is the process of redistributing intermediate data between distributed execution workers.

It is necessary when records processed by different workers must be brought together to complete an operation.

Common shuffle-intensive operations include:

- Large distributed joins.
- `GROUP BY`.
- `DISTINCT`.
- Global sorting.
- Window functions requiring repartitioning.
- High-cardinality aggregations.

The [published in-memory execution design](https://cloud.google.com/blog/products/bigquery/in-memory-query-execution-in-google-bigquery) describes remote-memory shuffle, disk spooling and producer/consumer/controller roles. Treat this as a public architectural explanation rather than a configurable memory-to-disk sequence for every query.

### 5.1 Why is shuffle necessary?

Consider a transactions table containing:

| Customer ID | Amount |
| ----------- | ------ |
| C1          | 100    |
| C2          | 200    |
| C1          | 300    |
| C3          | 400    |
| C2          | 500    |
| C3          | 600    |

Execute:

```sql
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM transactions
GROUP BY customer_id;
```

Suppose three workers independently scan different storage blocks.

[data-warehouse-diagram:bq-internals-group-shuffle]

Without redistribution, each worker would produce incomplete results for customers whose transactions reside in multiple storage blocks.

Shuffle ensures that matching grouping keys reach the appropriate downstream computation.

### 5.2 Hash-based repartitioning

For many distributed operations, partition selection can conceptually be represented as:

**Execution partition = hash(key) mod N (conceptual).**

Where:

- `key` is the join or grouping column.
- `N` is the number of target partitions.
- `hash()` distributes key values among partitions.

For example:

| Customer | Illustrative hash | Partition with N = 4 |
| -------- | ----------------- | -------------------- |
| C101     | 1001              | 1                    |
| C102     | 1002              | 2                    |
| C103     | 1003              | 3                    |
| C104     | 1004              | 0                    |
| C105     | 1005              | 1                    |

BigQuery determines these execution partitions internally. Users do not specify a distribution key or configure shuffle partition counts in the way they might in other distributed processing engines.

### 5.3 Main components of the shuffle service

Google's published shuffle design describes three conceptual participants.

| Component  | Responsibility                                         |
| ---------- | ------------------------------------------------------ |
| Producer   | Generates intermediate records                         |
| Consumer   | Reads intermediate records assigned to downstream work |
| Controller | Coordinates shuffle operations                         |

[data-warehouse-diagram:bq-internals-shuffle-service]

The shuffle infrastructure decouples upstream compute tasks from downstream compute tasks.

This allows BigQuery to schedule resources flexibly instead of requiring every producing and consuming worker to maintain a fixed direct dependency.

### 5.4 Pipelined execution

A particularly important characteristic of BigQuery's published shuffle architecture is that it permits pipelined consumption.

A downstream worker can begin processing available intermediate records while upstream workers continue producing additional records, provided the operator's semantics permit it.

### Overlapping execution stages

[data-warehouse-diagram:bq-internals-pipelining]

Illustrative stage overlap, without fixed timing. Operator semantics determine whether available input can be consumed incrementally or requires a completion boundary.

Benefits include reduced end-to-end latency and better utilization of distributed compute.

However, operations such as certain sorts and final aggregations may still require synchronization or completion of their inputs before producing final results.

## 6. How are intermediate results transferred between execution stages?

BigQuery transforms SQL into a distributed execution graph consisting of stages and their dependencies.

Consider:

```sql
SELECT
    c.country,
    SUM(o.amount) AS total_revenue
FROM ecommerce.orders_flat o
JOIN ecommerce.customers c
    ON o.customer_id = c.customer_id
WHERE o.order_date >= DATE '2026-12-01'
  AND o.order_date < DATE '2027-01-01'
GROUP BY c.country
ORDER BY total_revenue DESC;
```

Assume a distributed hash join is chosen and customer_id resolves to one applicable customer record. Duplicate dimension keys, SCD history or missing source scope can multiply or misattribute orders. This example uses one compatible currency and a bounded December 2026 period; production financial measures need their complete eligibility and currency contracts.

[data-warehouse-diagram:bq-internals-distributed-plan]

This is a conceptual execution plan. BigQuery may combine operators, choose a broadcast join, insert repartition stages or otherwise produce a different physical plan.

### Step 1: Parallel data reading

Workers read the relevant Capacitor data from Colossus.

Partition pruning and column projection reduce the initial scan volume.

### Step 2: First shuffle

For a distributed hash join, records from both tables are redistributed using `customer_id`.

This enables workers to process matching subsets of both inputs.

### Step 3: Join execution

Workers combine the matching order and customer records.

If the customer table is sufficiently small, BigQuery may instead choose a broadcast join, avoiding repartitioning of the large input.

### Step 4: Partial aggregation

Where applicable, workers compute local revenue totals.

For example:

| Worker   | India | USA  |
| -------- | ----- | ---- |
| Worker 1 | 5000  | 2000 |
| Worker 2 | 7000  | 3000 |
| Worker 3 | 3000  | 4000 |

Instead of transferring every joined transaction, workers can transfer partial aggregates.

### Step 5: Second shuffle and final aggregation

Partial results are combined by country.

```text
India = 5000 + 7000 + 3000 = 15000
USA   = 2000 + 3000 + 4000 = 9000
```

Final output:

| Country | Total revenue |
| ------- | ------------- |
| India   | 15000         |
| USA     | 9000          |

### Why is partial aggregation important?

Suppose one billion input records contain only 100 distinct countries.

With 1,000 illustrative scan workers, and assuming each worker sees every country, partial aggregation could reduce the intermediate output to approximately:

**1,000 workers × 100 country keys = 100,000 partial rows.**

[data-warehouse-diagram:bq-internals-partial-aggregation]

Illustrative reduction in intermediate row count, assuming one partial result per key per worker.

This is one of the major performance advantages of distributed aggregation for decomposable functions such as `SUM`, `COUNT`, `MIN` and `MAX`.

### 6.1 Does BigQuery dynamically change execution plans?

Yes. BigQuery can introduce additional execution stages while the query is running.

For example, suppose an initial partition distribution looks like:

[data-warehouse-diagram:bq-internals-skew]

Partition 4 can become a straggler and delay the entire query.

BigQuery may introduce repartitioning work to improve load distribution and parallelism. However, not every skew problem can be solved automatically, particularly when SQL semantics require processing a very large single key or when a join generates excessive output.

## 7. What happens when shuffle resources are exhausted?

Shuffle capacity is finite, even though BigQuery is serverless.

A query can generate intermediate data faster than downstream stages consume it, or several concurrent queries can collectively demand more shuffle capacity than is available.

### 7.1 Typical progression of shuffle pressure

[data-warehouse-diagram:bq-internals-pressure]

This is a simplified progression, not a guaranteed sequence for every query.

BigQuery can produce the following error:

```text
Resources exceeded during query execution:
Your project or organization exceeded the
maximum disk and memory limit available
for shuffle operations.
```

The [shuffle-limit troubleshooting guide](https://docs.cloud.google.com/bigquery/docs/troubleshoot-quotas#shuffle_size_limit_errors) recommends reducing intermediate work and evaluating capacity/concurrency. Added capacity does not correct an invalid many-to-many join or guarantee that every oversized key can be divided.

### 7.2 What is disk spilling?

Disk spilling occurs when intermediate data cannot be accommodated efficiently in available shuffle memory and must be backed by persistent storage infrastructure.

| In-memory shuffle           | Disk-backed shuffle                   |
| --------------------------- | ------------------------------------- |
| Lower access latency        | Higher access latency                 |
| Less disk I/O               | Additional reads and writes           |
| Generally faster execution  | Potentially slower execution          |
| Limited by available memory | Supports larger intermediate datasets |

Disk spilling does not necessarily cause query failure. It is a mechanism that allows larger queries to continue executing.

However, substantial spilling may indicate inefficient SQL, skew, insufficient capacity or excessive workload concurrency.

### 7.3 Why do shuffle resources become exhausted?

| Cause                        | Example                                     |
| ---------------------------- | ------------------------------------------- |
| Large joins                  | Joining two multi-terabyte fact tables      |
| High-cardinality aggregation | Grouping by unique transaction IDs          |
| Exploding joins              | Non-unique join keys on both sides          |
| Data skew                    | One customer accounts for most transactions |
| Global sorting               | Sorting billions of rows                    |
| Excessive array expansion    | Unnesting large repeated collections        |
| High concurrency             | Multiple resource-intensive ETL queries     |
| Wide intermediate rows       | Carrying unnecessary columns through joins  |
| Insufficient capacity        | Reservation too small for the workload      |

### 7.4 Exploding join example

Suppose two tables contain the following number of records for a particular customer:

- Table A: 100,000 rows.
- Table B: 50,000 rows.

Joining solely on `customer_id` produces:

**100,000 × 50,000 = 5,000,000,000 matching pairs.**

[data-warehouse-diagram:bq-internals-join-explosion]

Five billion intermediate rows can be generated for just one customer.

```sql
SELECT *
FROM transactions t
JOIN customer_events e
    ON t.customer_id = e.customer_id;
```

This can cause severe shuffle pressure.

The problem is not necessarily the original table sizes. It is the cardinality of the join output.

## 8. How would you troubleshoot shuffle resource exhaustion in production?

I would investigate the execution graph, intermediate row counts, shuffle consumption, data distribution and workload concurrency before increasing capacity.

### 8.1 Inspect the query execution graph

In the Google Cloud Console:

```text
BigQuery
   → Job history
   → Select query job
   → Execution details
   → Execution graph
   → Performance insights
```

Important metrics include:

| Metric                           | Purpose                            |
| -------------------------------- | ---------------------------------- |
| Records read                     | Number of records entering a stage |
| Records written                  | Number of records produced         |
| Shuffle output bytes             | Intermediate data generated        |
| Shuffle output bytes spilled     | Intermediate data spilled to disk  |
| Parallel inputs                  | Parallel work units                |
| Average and maximum compute time | Detects uneven computation         |
| Average and maximum wait time    | Helps identify contention          |
| Slot milliseconds                | Compute resources consumed         |

An execution stage with a disproportionately large number of output rows may indicate a high-cardinality join or excessive array expansion.

A stage with a large difference between maximum and average compute time may indicate skew or straggling workers.

### 8.2 Identify queries generating excessive shuffle

The `INFORMATION_SCHEMA.JOBS_BY_PROJECT` view exposes job and execution-stage statistics.

```sql
SELECT
    j.job_id,
    j.user_email,
    j.creation_time,

    s.name AS stage_name,
    s.records_read,
    s.records_written,

    ROUND(
        s.shuffle_output_bytes / POW(1024, 3), 2
    ) AS shuffle_gib,

    ROUND(
        s.shuffle_output_bytes_spilled / POW(1024, 3), 2
    ) AS spilled_gib,

    ROUND(
        SAFE_DIVIDE(
            s.shuffle_output_bytes_spilled,
            s.shuffle_output_bytes
        ) * 100, 2
    ) AS spill_percentage

FROM
    `my-project`.`region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT j,
    UNNEST(j.job_stages) s

WHERE
    j.creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 24 HOUR
    )
    AND j.job_type = 'QUERY'
    AND (j.statement_type IS NULL OR j.statement_type != 'SCRIPT')

ORDER BY
    spilled_gib DESC
LIMIT 50;
```

Example output:

| Job   | Stage     | Shuffle | Spill   | Spill % |
| ----- | --------- | ------- | ------- | ------- |
| Job A | JOIN      | 800 GiB | 250 GiB | 31.25%  |
| Job B | AGGREGATE | 120 GiB | 0 GiB   | 0%      |
| Job C | JOIN      | 600 GiB | 180 GiB | 30%     |
| Job D | SORT      | 400 GiB | 100 GiB | 25%     |

The data above is illustrative.

A high spill percentage is a diagnostic signal, not a universal health threshold or a direct shuffle-quota measurement. The [JOBS metadata reference](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs) notes that job_stages can be empty for queries reading tables protected by row-level access policies. UNNEST then returns no stage rows, which does not prove zero shuffle. Avoid double-counting script parent/child statistics.

### 8.3 Monitor shuffle RAM utilization

```sql
SELECT
    job_id,

    MAX(period_shuffle_ram_usage_ratio)
        AS peak_shuffle_ratio,

    AVG(period_shuffle_ram_usage_ratio)
        AS avg_shuffle_ratio,

    SUM(period_slot_ms)
        AS total_slot_ms

FROM
    `my-project`.`region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_PROJECT

WHERE
    period_start >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 24 HOUR
    )

GROUP BY job_id

ORDER BY peak_shuffle_ratio DESC

LIMIT 20;
```

This helps identify jobs using substantial shuffle resources.

The [JOBS_TIMELINE reference](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs-timeline) documents a 0.0 shuffle ratio for autoscaling reservations with zero baseline slots. Zero therefore does not prove zero shuffle. MAX/AVG here summarize observed per-period ratios, not an absolute byte allocation or a directly additive cross-job capacity total. The query below measures periods in the last 24 hours, including jobs that started earlier.

### 8.4 Identify failed shuffle-intensive queries

```sql
SELECT
    job_id,
    creation_time,
    user_email,
    reservation_id,
    error_result.message AS error_message,
    query_info.resource_warning,
    query
FROM
    `my-project`.`region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(), INTERVAL 7 DAY
    )
    AND LOWER(error_result.message) LIKE '%shuffle%'
ORDER BY creation_time DESC;
```

These queries can be incorporated into production monitoring dashboards and automated alerts.

Replace the example project and region with the actual deployment configuration. The SQL examples are illustrative and have not been executed against a live BigQuery project.

## 9. How can you reduce shuffle consumption?

### 9.1 Filter data before large joins

Less efficient:

```sql
SELECT
    c.country,
    SUM(o.amount)
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
GROUP BY c.country;
```

Optimized when the business requirement only needs December data:

```sql
SELECT
    c.country,
    SUM(o.amount)
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
WHERE
    o.order_date >= DATE '2026-12-01'
    AND o.order_date < DATE '2027-01-01'
GROUP BY c.country;
```

If the orders table is partitioned by `order_date`, BigQuery can eliminate unnecessary partitions.

### 9.2 Pre-aggregate before joining

Suppose you need total revenue by customer country.

Original query:

```sql
SELECT
    c.country,
    SUM(o.amount) AS revenue
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
GROUP BY c.country;
```

Optimized query:

```sql
WITH customer_revenue AS (
    SELECT
        customer_id,
        SUM(amount) AS revenue
    FROM orders
    GROUP BY customer_id
)
SELECT
    c.country,
    SUM(r.revenue) AS total_revenue
FROM customer_revenue r
JOIN customers c
    ON r.customer_id = c.customer_id
GROUP BY c.country;
```

Assume:

- Orders table: 1 billion rows.
- Unique customers: 10 million.

The pre-aggregation reduces the orders-side join input by approximately 100 times.

The initial aggregation itself may require shuffle. Pre-aggregation is equivalent only under the intended join cardinality, filters, temporal attribution and compatible currency/measure rules. Require one applicable customer dimension row per source-scoped key and retain any attributes needed for later filtering; do not collapse finer-grained data that changes the result. Measure the complete plan.

### 9.3 Avoid unnecessary columns

Instead of:

```sql
SELECT *
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

Use:

```sql
SELECT
    o.order_id,
    o.amount,
    c.country
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

Reducing intermediate row width reduces serialization, memory requirements and network transfer.

### 9.4 Handle data skew

Identify frequently occurring grouping or join keys.

```sql
SELECT
    customer_id,
    COUNT(*) AS row_count
FROM transactions
GROUP BY customer_id
ORDER BY row_count DESC
LIMIT 20;
```

If one key dominates the dataset, possible strategies include:

- Processing heavy keys separately.
- Filtering invalid or irrelevant placeholder keys.
- Pre-aggregating records.
- Using two-phase salted aggregation.
- Redesigning problematic many-to-many joins.

For example, a two-phase aggregation can distribute a large customer's transactions across multiple salted groups before combining the results.

```sql
WITH salted AS (
    SELECT
        customer_id,

        MOD(
            MOD(
                FARM_FINGERPRINT(CAST(transaction_id AS STRING)),
                16
            ) + 16,
            16
        ) AS salt,

        SUM(amount) AS partial_amount

    FROM transactions
    GROUP BY customer_id, salt
)
SELECT
    customer_id,
    SUM(partial_amount) AS total_amount
FROM salted
GROUP BY customer_id;
```

This example requires a stable, non-null, suitably distributed transaction identifier and an additive measure. FARM_FINGERPRINT is signed, so normalize its remainder into 0–15: a single MOD can otherwise produce negative buckets. The double-MOD expression also avoids ABS overflow at the minimum signed INT64. Salting adds an aggregation phase and is justified only by measured benefit over automatic repartitioning; it does not reduce the records a valid result actually needs.

### 9.5 Use approximate aggregation where appropriate

Exact calculation:

```sql
SELECT COUNT(DISTINCT customer_id)
FROM transactions;
```

Approximate calculation:

```sql
SELECT APPROX_COUNT_DISTINCT(customer_id)
FROM transactions;
```

Approximate aggregation can reduce resource consumption for very high-cardinality datasets.

It is useful for exploratory analytics, monitoring and dashboards where small estimation errors are acceptable.

It should not replace exact calculations where financial reconciliation, regulatory reporting or contractual accuracy requires exact results.

### 9.6 Materialize expensive intermediate results

A complex query containing multiple large joins and transformations can sometimes be separated into smaller operations.

```sql
CREATE TEMP TABLE customer_revenue AS
SELECT
    customer_id,
    SUM(amount) AS revenue
FROM orders
GROUP BY customer_id;

SELECT
    c.country,
    SUM(r.revenue) AS revenue
FROM customer_revenue r
JOIN customers c
    ON r.customer_id = c.customer_id
GROUP BY c.country;
```

CREATE TEMP TABLE here belongs to one multi-statement query or supported session; the following SELECT must use that same scope. Materialization creates a processing boundary. Recovery across independent jobs needs an appropriate durable intermediate, expiration and publication contract rather than assuming a temporary table survives for arbitrary retries.

However, it introduces additional storage and I/O and may prevent certain optimizer transformations.

### 9.7 Increase capacity and isolate workloads

For capacity-based pricing, slots provide associated shuffle capacity.

The [query-insights guide](https://docs.cloud.google.com/bigquery/docs/query-insights#insufficient_shuffle_quota) explains shuffle capacity associated with reservations and the effects of concurrency. Added slots, suitable reservations or staggered schedules can help when contention is the measured bottleneck.

A production architecture might look like:

[data-warehouse-diagram:bq-internals-workload-isolation]

The slot counts are examples, not sizing recommendations. Actual reservation sizing should be determined by workload concurrency, slot utilization, performance testing, shuffle pressure and business SLAs.

## 10. BigQuery shuffle versus Apache Spark shuffle

For a distributed data engineer, comparing BigQuery with Spark makes the architectural differences easier to understand.

| Feature                | BigQuery                                      | Apache Spark                                                     |
| ---------------------- | --------------------------------------------- | ---------------------------------------------------------------- |
| Shuffle management     | Fully managed                                 | Engine and deployment configurable                               |
| Intermediate storage   | Distributed memory with disk fallback         | Commonly executor-associated disk or configured shuffle services |
| Partition count        | Automatically determined                      | Configurable, with AQE adjustments                               |
| Repartitioning         | Dynamic execution planning                    | Explicit repartitioning and AQE                                  |
| Memory configuration   | Abstracted through capacity                   | Executor memory and execution settings                           |
| Disk spilling          | Managed internally                            | Managed by Spark using available storage                         |
| Network infrastructure | Jupiter                                       | Deployment-dependent network                                     |
| Monitoring             | Execution graph and job statistics            | Spark UI and event logs                                          |
| Skew handling          | Automatic repartitioning and SQL optimization | AQE, salting and custom partitioning                             |
| Infrastructure tuning  | Limited direct control                        | Extensive direct control                                         |

For example, in Spark, you might configure:

```python
spark.conf.set("spark.sql.shuffle.partitions", "1000")
spark.conf.set("spark.sql.adaptive.enabled", "true")
spark.conf.set("spark.sql.adaptive.skewJoin.enabled", "true")
```

In BigQuery, there is no direct equivalent of configuring executor memory or `spark.sql.shuffle.partitions`.

Instead, you optimize through SQL, data modeling, partitioning, clustering, reservations and workload management.

The distributed data processing principles are similar. The primary difference is the level of infrastructure abstraction.

## 11. Production scenario: A 10 TB BigQuery pipeline

Suppose you are building a daily transaction processing pipeline.

### Requirements

| Parameter          | Value                                      |
| ------------------ | ------------------------------------------ |
| Daily ingestion    | 10 TB                                      |
| Daily records      | 5 billion                                  |
| Customer dimension | 100 million records                        |
| Processing SLA     | 30 minutes                                 |
| Workload           | Joins, aggregations, revenue calculations  |
| Consumers          | ETL pipelines, BI dashboards, data science |

### Inefficient architecture

[data-warehouse-diagram:bq-internals-inefficient-pipeline]

### Optimized architecture

[data-warehouse-diagram:bq-internals-optimized-pipeline]

Consider the following hypothetical performance comparison:

[data-warehouse-diagram:bq-internals-optimization-results]

These are hypothetical results demonstrating the potential impact of optimization, not measured BigQuery benchmarks or guaranteed improvements.

The goal should be to reduce unnecessary work throughout the execution graph rather than simply adding more slots.

## 12. Worked intermediate-volume estimate

[data-warehouse-diagram:bq-internals-intermediate-volume]

Intermediate payload = output rows × average intermediate row width.

| Assumption or result | Value |
| --- | --- |
| Input/output-stage rows before reduction | 1 billion |
| Average intermediate row width | 200 bytes |
| Payload before filtering/aggregation | 200 decimal GB |
| Row reduction | 90% |
| Rows remaining | 100 million |
| Payload afterward, at the same width | 20 GB |
| Payload avoided | 180 GB |

This estimates uncompressed intermediate payload, not actual shuffle memory or a reservation size. Compression, concurrent queries, buffering, metadata, pipelining, operator behavior and output width determine real resource usage.

## 13. Important senior-level interview follow-up questions

| Question                                             | Answer                                                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Does BigQuery store native tables in Parquet?        | No. Native tables use Capacitor. Parquet is supported as an ingestion, export and external data format. |
| Is Capacitor open source?                            | No. It is Google's proprietary storage format.                                                          |
| Is Capacitor the same as Colossus?                   | No. Capacitor is the data format; Colossus is the distributed storage infrastructure.                   |
| Does BigQuery read entire records?                   | Not necessarily. Column projection allows it to read required attributes.                               |
| Can BigQuery read individual nested fields?          | Yes, typed nested leaf fields can be accessed independently.                                            |
| Does every join require hash repartitioning?         | No. BigQuery can choose strategies such as broadcast joins.                                             |
| Is BigQuery shuffle entirely in memory?              | No. It is memory-oriented but supports disk fallback.                                                   |
| Are shuffle partitions the same as table partitions? | No. Shuffle partitions organize intermediate computation; table partitions organize stored data.        |
| Can users configure shuffle partition counts?        | Not directly in the same way as Spark.                                                                  |
| Can partitioning eliminate shuffle?                  | Not necessarily. It primarily reduces scan volume and may indirectly reduce shuffle.                    |
| Does disk spilling always indicate failure?          | No. Queries can complete successfully after spilling.                                                   |
| Can BigQuery fail due to insufficient memory?        | Yes. Serverless architecture does not mean unlimited resources.                                         |
| Does increasing slots solve shuffle exhaustion?      | It can help with capacity limitations, but may not fix exploding joins or severe skew.                  |
| Can intermediate shuffle data be queried directly?   | No. Users can inspect its execution statistics, not directly query the internal shuffle partitions.     |

## 14. Final interview-ready answer

BigQuery stores native table data using Capacitor, Google's proprietary columnar storage format, backed by the Colossus distributed file system.

Capacitor optimizes analytical workloads through column projection, compression, intelligent physical data organization and storage metadata. It supports nested and repeated fields using Dremel-style definition and repetition levels, allowing hierarchical records to be represented efficiently without flattening them into relational tables.

During query execution, Dremel converts SQL into a distributed graph of execution stages. BigQuery slots provide the resources required to process individual work units, and stages exchange intermediate data through a distributed shuffle service.

The shuffle service primarily uses distributed memory and Google's high-bandwidth networking infrastructure. It enables distributed joins, aggregations, repartitioning and pipelined execution. When memory is insufficient, intermediate data can spill to disk-backed storage, potentially increasing execution time.

If both available memory and disk-backed shuffle capacity become insufficient, queries may fail with resource-exceeded errors.

In production, I would troubleshoot such problems using execution graphs, shuffle output metrics, spill statistics, stage cardinality and `INFORMATION_SCHEMA` views. I would optimize SQL through early filtering, column projection, pre-aggregation, nested modeling and skew handling before increasing slot capacity.

**The key architectural insight is that BigQuery performance depends not only on how efficiently it reads persistent data, but also on how efficiently it moves and processes intermediate data between distributed execution stages.**
