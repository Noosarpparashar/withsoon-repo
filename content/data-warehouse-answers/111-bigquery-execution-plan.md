# How would you analyze a BigQuery query execution plan?

BigQuery is a distributed, massively parallel processing (MPP) analytical database. When a SQL query is submitted, BigQuery converts it into a distributed execution plan consisting of multiple stages, each of which performs specific operations using dynamically allocated computational resources called **slots**.

Analyzing a BigQuery execution plan helps answer several important questions:

- Which operation is consuming the most computational resources?
- Is BigQuery scanning unnecessary data?
- Are joins generating excessive intermediate results?
- Is data being distributed unevenly across workers?
- Is the query experiencing slot contention?
- Is intermediate data spilling to disk?
- Would increasing compute capacity improve performance, or should the SQL be rewritten?

Unlike traditional databases, where execution plan analysis often focuses on indexes, sequential scans, and access paths, BigQuery performance analysis primarily focuses on **data scanned, distributed computation, shuffle operations, parallelism, and resource utilization**.

## 1. What is the execution graph in BigQuery?

The execution graph is a graphical representation of the distributed execution plan used by BigQuery to execute a SQL query.

It represents:

- Execution stages as nodes.
- Dependencies between stages as edges.
- Intermediate data exchanged between stages.
- Operations performed within each stage.
- Execution statistics and resource consumption.
- Potential performance problems identified by BigQuery.

The execution graph is conceptually a Directed Acyclic Graph (DAG).

[data-warehouse-diagram:bq-plan-dag]

### 1.1. Example query

Consider two tables:

- `orders`: 5 TB of transactional data.
- `customers`: 100 GB of customer information.

```sql
SELECT
    c.country,
    SUM(o.order_amount) AS total_revenue
FROM `sales.orders` o
JOIN `sales.customers` c
    ON o.customer_id = c.customer_id
WHERE o.order_date >= '2026-01-01'
GROUP BY c.country
ORDER BY total_revenue DESC;
```

A simplified execution graph could look like this:

Illustrative execution graph for a distributed join and aggregation. The actual plan is selected by BigQuery.

[data-warehouse-diagram:bq-plan-join-path]

BigQuery can execute independent stages concurrently. Dependent stages consume intermediate results produced by upstream stages.

BigQuery can also modify its execution plan dynamically during execution, such as introducing repartitioning stages to improve data distribution.

Therefore, an execution plan is not necessarily a completely static plan determined before execution begins.

### 1.2. How do you view the execution graph?

There are four primary approaches. Treat the SQL examples as independent diagnostics against approved schemas. Replace job/project placeholders and use the correct processing region; metadata permissions and security visibility apply. Financial aggregates assume consistent amount definitions and one approved reporting currency, illustratively INR. Dimension/customer IDs and version tie-breakers must satisfy the stated uniqueness contract. Query plans can be absent for cache hits or dry runs; absent statistics do not mean zero work. [Query-plan availability](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation).

| Method                             | Purpose                                                 |
| ---------------------------------- | ------------------------------------------------------- |
| Google Cloud Console               | Interactive visual investigation                        |
| BigQuery REST API                  | Programmatic retrieval of detailed execution statistics |
| `INFORMATION_SCHEMA.JOBS`          | SQL-based job and stage monitoring                      |
| `INFORMATION_SCHEMA.JOBS_TIMELINE` | Second-by-second resource utilization analysis          |

Using the Google Cloud Console:

1. Open BigQuery Studio.
2. Execute the SQL query or locate it in job history.
3. Open the completed query job.
4. Navigate to Execution details or the execution graph.
5. Select individual stages.
6. Examine stage duration, slot time, input/output records, shuffle statistics and performance insights.

BigQuery provides insights for conditions such as slot contention, partition skew, high-cardinality joins and insufficient shuffle quota.

## 2. What are execution stages and steps?

### 2.1. Execution stages

A stage is a collection of distributed operations that can be executed across multiple parallel units of work.

For example, reading a 5 TB table may involve hundreds or thousands of independently processed work units.

A stage might perform:

- Reading and filtering.
- Hash partitioning.
- Joining.
- Aggregation.
- Sorting.
- Writing intermediate results.

A stage can have multiple input stages and contain multiple operations.

### 2.2. Execution steps

A step is an individual operation performed within a stage.

BigQuery exposes operations such as:

| Step                    | Responsibility                          |
| ----------------------- | --------------------------------------- |
| `READ`                  | Read table data or intermediate results |
| `FILTER`                | Apply filtering conditions              |
| `COMPUTE`               | Evaluate expressions and functions      |
| `JOIN`                  | Combine datasets                        |
| `AGGREGATE`             | Perform aggregation operations          |
| `SORT`                  | Order records                           |
| `ANALYTIC_FUNCTION`     | Execute window functions                |
| `WRITE`                 | Write intermediate or final results     |
| `LIMIT`                 | Restrict output records                 |
| `USER_DEFINED_FUNCTION` | Execute user-defined functions          |

For example:

```sql
SELECT
    customer_id,
    SUM(order_amount)
FROM `sales.orders`
WHERE order_date = '2026-12-01'
GROUP BY customer_id;
```

A possible stage could contain:

[data-warehouse-diagram:bq-plan-partial-stage]

Another stage may complete the aggregation:

[data-warehouse-diagram:bq-plan-final-stage]

BigQuery can combine operations, push filters toward the storage layer and perform partial aggregation before exchanging data between workers.

Consequently, the number of SQL clauses does not necessarily correspond to the number of execution stages.

### 2.3. Stage-level execution metrics

Each stage exposes important execution statistics.

| Metric                      | Meaning                            |
| --------------------------- | ---------------------------------- |
| `recordsRead`               | Records read by the stage          |
| `recordsWritten`            | Records produced by the stage      |
| `parallelInputs`            | Parallelizable units of work       |
| `completedParallelInputs`   | Completed units of work            |
| `inputStages`               | IDs of upstream dependencies       |
| `startMs`                   | Stage start timestamp              |
| `endMs`                     | Stage end timestamp                |
| `slotMs`                    | Computational capacity consumed    |
| `shuffleOutputBytes`        | Intermediate shuffle data produced |
| `shuffleOutputBytesSpilled` | Shuffle output written to disk     |

**Important:** `parallelInputs` does not represent the number of simultaneously allocated slots. BigQuery schedules these work units according to available capacity.

### 2.4. Timing breakdown within a stage

BigQuery provides average and maximum timing statistics for four categories.

**Wait time**

Time spent waiting to be scheduled.

**Read time**

Time spent reading storage or shuffle inputs.

**Compute time**

Time spent executing joins, expressions and aggregations.

**Write time**

Time spent writing intermediate or final output.

Illustrative relative timings, not measurements from a real query.

Relevant REST API fields include:

```text
waitMsAvg       waitMsMax
readMsAvg       readMsMax
computeMsAvg    computeMsMax
writeMsAvg      writeMsMax
```

The average represents typical worker timing, while the maximum helps identify unusually slow work units.

These timings are not simply additive across workers or stages because distributed work can overlap. BigQuery also exposes relative timing ratios, which should not be confused with absolute milliseconds.

[data-warehouse-diagram:bq-plan-timing]

## 3. What are slot milliseconds in BigQuery?

### 3.1. What is a slot?

A BigQuery slot is a virtual unit of computational capacity used to execute SQL queries.

It represents access to underlying computational resources, including CPU, memory and I/O capabilities.

A slot should not be interpreted as exactly one physical CPU core or one dedicated worker machine.

BigQuery dynamically determines how much parallel computation a query requires and schedules work based on available resources.

### 3.2. What is a slot millisecond?

Slot milliseconds measure the cumulative computational capacity consumed during query execution.

**Slot milliseconds are the time integral of slots used, with time measured in milliseconds.**

For a constant number of slots:

**For constant usage: slot milliseconds = slots × duration in milliseconds.**

For example:

| Slots used | Duration   | Slot milliseconds |
| ---------- | ---------- | ----------------- |
| 1          | 1 second   | 1,000             |
| 100        | 10 seconds | 1,000,000         |
| 500        | 20 seconds | 10,000,000        |
| 1,000      | 60 seconds | 60,000,000        |

BigQuery exposes this information through:

- `total_slot_ms`: Total slot milliseconds consumed by a job.
- `slot_ms`: Slot milliseconds consumed by an execution stage.
- `period_slot_ms`: Slot milliseconds consumed within a timeline interval.

### 3.3. Slot milliseconds versus execution time

Consider three queries:

**Query A**

100 seconds

100 slots × 100 seconds = 10 million slot-ms

**Query B**

20 seconds

500 slots × 20 seconds = 10 million slot-ms

**Query C**

10 seconds

1,000 slots × 10 seconds = 10 million slot-ms

All three queries consume the same amount of slot time, but their execution durations differ because they use different levels of parallelism.

This is why execution time alone is not sufficient to measure query efficiency.

A query that finishes in 10 seconds using 1,000 slots may consume the same computational resources as a query that takes 100 seconds using 100 slots.

[data-warehouse-diagram:bq-plan-parallelism]

### 3.4. Average slot utilization

Average slots consumed by a job can be calculated as:

**Average consumed slots = recorded total slot milliseconds / execution duration in milliseconds.**

[data-warehouse-diagram:bq-plan-slot-math]

Sixty million slot-ms over 120 seconds gives five hundred average consumed slots and about 16.67 consumed slot-hours. This is usage arithmetic, not a reservation invoice.

### 3.5. Querying slot utilization

```sql
SELECT
    project_id,
    job_id,
    creation_time,
    start_time,
    end_time,

    TIMESTAMP_DIFF(
        start_time,
        creation_time,
        MILLISECOND
    ) AS pre_execution_delay_ms,

    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_ms,

    total_slot_ms,

    ROUND(
        SAFE_DIVIDE(
            total_slot_ms,
            TIMESTAMP_DIFF(
                end_time,
                start_time,
                MILLISECOND
            )
        ),
        2
    ) AS average_slots,

    total_slot_ms IS NULL AS slot_statistics_unknown,
    total_bytes_processed IS NULL AS processed_bytes_unknown,
    total_bytes_billed IS NULL AS billed_bytes_unknown,
    total_bytes_processed,
    total_bytes_billed,
    reservation_id

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >=
      TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)

    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND error_result IS NULL
    AND COALESCE(statement_type, '') != 'SCRIPT'
    AND cache_hit = FALSE

ORDER BY total_slot_ms DESC;
```

This query selects successful known-uncached non-SCRIPT query jobs. Unknown cache states, failures and unavailable byte/slot metrics need separate monitoring. The revised pre_execution_delay_ms is creation-to-start elapsed time, which can include admission and initialization; it is not an isolated queue-wait measurement. total_slot_ms records the last execution and excludes prior retry attempts under the documented metadata definition. [JOBS field definitions](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs).

Replace `region-us` with the location in which your BigQuery jobs execute.

### 3.6. Do more slots always improve performance?

No.

Additional slots can improve performance when a query contains sufficiently parallelizable work that is waiting for computational capacity.

However, they may provide limited improvement when the bottleneck is caused by:

- A heavily skewed join key.
- A global ordering operation with limited parallelism.
- A single oversized intermediate partition.
- Dependencies on a slow upstream stage.
- Excessive intermediate data generation.
- External data source limitations.

BigQuery determines parallelism dynamically, and a query does not necessarily use all available slots throughout execution.

### 3.7. Relationship with billing

| Pricing model  | Significance of slot milliseconds                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| On-demand      | Performance and resource efficiency metric; standard query analysis billing is primarily based on bytes billed |
| Capacity-based | Measures computational consumption and helps with reservation sizing and capacity utilization                  |

Under capacity-based pricing, dividing a job's slot milliseconds by 3,600,000 gives its consumed slot-hours. However, that does not necessarily equal the slot-hours billed for a reservation because billing also depends on allocated capacity, autoscaling and commitments.

## 4. What are shuffle bytes in BigQuery?

### 4.1. What is shuffling?

Shuffle is the distributed exchange of intermediate data between execution stages.

It allows records that were initially processed by different workers to be reorganized so that related records can be processed together.

Shuffle is commonly required for distributed operations such as:

- Hash joins.
- `GROUP BY`.
- `DISTINCT`.
- Window functions.
- Distributed sorting.
- Repartitioning.

### 4.2. Example: Distributed aggregation

Consider:

```sql
SELECT
    customer_id,
    SUM(order_amount)
FROM `sales.orders`
GROUP BY customer_id;
```

Initially, records belonging to the same customer may be distributed across different workers.

Records with matching customer IDs are brought together for final aggregation.

Conceptually, BigQuery may use a hash of the grouping key to determine where intermediate records should be processed.

In practice, BigQuery can also perform partial aggregation before shuffling, thereby reducing the amount of data exchanged.

### 4.3. What is shuffleOutputBytes?

`shuffleOutputBytes` represents the amount of intermediate data written to shuffle by a particular stage.

It is an important metric because shuffle consumes resources associated with intermediate storage, data movement and subsequent processing.

Consider the following execution:

| Stage          | Shuffle output |
| -------------- | -------------- |
| Read orders    | 80 GB          |
| Read customers | 5 GB           |
| Join           | 600 GB         |
| Aggregate      | 500 MB         |
| Sort           | 0 GB           |

[data-warehouse-diagram:bq-plan-shuffle-volumes]

The join stage generates significantly more intermediate data than the upstream stages.

This could indicate a many-to-many join, duplicate join keys, unnecessarily wide intermediate rows or another source of data expansion.

### 4.4. Bytes processed versus shuffle bytes

| Metric                              | Bytes processed                  | Shuffle bytes                              |
| ----------------------------------- | -------------------------------- | ------------------------------------------ |
| Represents                          | Data processed from query inputs | Intermediate data exchanged between stages |
| Partition pruning affects it        | Yes                              | Indirectly                                 |
| Join explosion affects it           | Not necessarily                  | Significantly                              |
| Important for on-demand billing     | Yes, related to bytes billed     | Not directly                               |
| Important for execution performance | Yes                              | Yes                                        |

A query can scan only 100 GB from storage but generate several terabytes of intermediate data through joins.

Therefore, **low bytes processed does not guarantee a fast or computationally efficient query.**

[data-warehouse-diagram:bq-plan-byte-types]

## 5. What causes shuffle spilling?

### 5.1. What is shuffle spilling?

BigQuery uses distributed shuffle resources to hold intermediate results during query execution.

When intermediate data cannot be accommodated entirely in the available shuffle memory, some of that data may be written to disk.

This is called shuffle spilling.

The relevant metric is:

```text
shuffleOutputBytesSpilled
```

[data-warehouse-diagram:bq-plan-spill-path]

Shuffle capacity is related to available slot resources. Heavy concurrent shuffle usage can therefore affect multiple queries sharing a reservation.

### 5.2. Common causes of shuffle spilling

### A. Large distributed joins

```sql
SELECT *
FROM `sales.transactions` t
JOIN `sales.events` e
    ON t.customer_id = e.customer_id;
```

Joining two multi-terabyte tables without sufficient filtering can generate substantial intermediate data.

Using `SELECT *` can further increase the amount of data moved if all those columns must be retained.

### B. High-cardinality joins

Suppose both tables contain multiple records for the same customer.

If one customer has 10,000 records in the first table and 20,000 records in the second table:

**10,000 × 20,000 = 200,000,000 matching pairs for that key.**

A single customer generates 200 million joined records.

This may create substantial shuffle pressure in the join and subsequent stages.

### C. Data skew

A particular key may account for 40% of a dataset.

Even if the overall workload is manageable, oversized shuffle partitions may create processing and memory pressure.

### D. Large aggregations

```sql
SELECT
    customer_id,
    product_id,
    transaction_id,
    COUNT(*)
FROM `sales.transactions`
GROUP BY
    customer_id,
    product_id,
    transaction_id;
```

Grouping by high-cardinality columns can produce a large number of distinct groups and reduce the effectiveness of partial aggregation.

### E. Expensive window functions

```sql
SELECT
    *,
    ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY event_timestamp DESC
    ) AS rn
FROM `sales.events`;
```

Large window partitions may require substantial redistribution and sorting.

### F. Concurrent shuffle-intensive workloads

For example, multiple ETL pipelines executing large joins and aggregations simultaneously may compete for the same reservation's shuffle capacity.

### 5.3. How to calculate the shuffle spill ratio

**Spill percentage = spilled shuffle bytes / shuffle output bytes × 100, when the denominator is nonzero.**

Consider a stage that produces 800 GB of shuffle data, of which 300 GB spills to disk.

[data-warehouse-diagram:bq-plan-spill-ratio]

The illustrative eight hundred GB shuffle output includes three hundred GB spilled: 37.5% spilled and 62.5% not spilled.

A 37.5% spill ratio deserves investigation, particularly if it coincides with increased execution time.

There is no universal spill percentage that guarantees a performance problem. Compare the amount spilled, stage duration and historical behavior together.

Also, shuffle spilling and insufficient shuffle quota are related but not identical: spilling can allow a query to continue, while severe resource exhaustion can cause a query to fail.

### 5.4. How would you reduce shuffle spilling?

| Root cause                  | Optimization                                 |
| --------------------------- | -------------------------------------------- |
| Excessive input data        | Partition pruning and early filtering        |
| Wide intermediate records   | Column projection                            |
| Many-to-many joins          | Correct join conditions and deduplication    |
| Large aggregation           | Pre-aggregation                              |
| Data skew                   | Hot-key isolation or salting                 |
| Expensive exact aggregation | Approximate functions where acceptable       |
| Concurrent workloads        | Reschedule or isolate workloads              |
| Insufficient capacity       | Increase reservation capacity when justified |
| Overly complex SQL          | Materialize selected intermediate results    |

BigQuery does not expose executor-level memory tuning parameters in the same way Apache Spark does. You primarily optimize the query, data model, workload scheduling and reservation capacity.

## 6. How do you identify data skew?

Data skew occurs when distributed work is not evenly balanced across processing units.

A small number of workers may process disproportionately large amounts of data while the remaining workers complete their tasks quickly.

### 6.1. Example

Suppose a query processes one billion records across ten illustrative shuffle partitions.

[data-warehouse-diagram:bq-plan-skew]

In the supplied one-billion-row model, partition five contains 550 million rows and the other nine contain fifty million each. That is fifty-five percent of the workload and eleven times each other partition; actual physical execution is managed by BigQuery.

Most partitions complete relatively quickly, but partition 5 becomes a straggler that delays downstream execution.

### 6.2. Common causes of skew

Common examples include:

- A few customers generating most transactions.
- A small number of merchants generating most payments.
- Default values such as `UNKNOWN` or `0` used as join keys.
- Large numbers of null keys in grouping or null-safe join operations.
- Highly uneven geographical distribution.
- A few users generating billions of application events.

### 6.3. Identify skew using execution metrics

Consider a join stage:

| Metric                    | Value       |
| ------------------------- | ----------- |
| Average compute time      | 2 seconds   |
| Maximum compute time      | 120 seconds |
| Average read time         | 1 second    |
| Maximum read time         | 25 seconds  |
| Completed parallel inputs | 999         |
| Total parallel inputs     | 1,000       |

The maximum compute time is 60 times the average.

**Compute imbalance ratio = 120 seconds / 2 seconds = 60.**

This is a strong indication of a straggler, potentially caused by skew.

However, it is not conclusive by itself. Other causes of unusually slow work units should also be considered.

[data-warehouse-diagram:bq-plan-straggler]

BigQuery can automatically attempt to rebalance oversized partitions. When significant join partition skew remains, it can surface a partition-skew performance insight.

### 6.4. Validate skew by inspecting key distribution

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM `sales.transactions`
WHERE transaction_date >= DATE '2026-12-01'
GROUP BY customer_id
ORDER BY record_count DESC
LIMIT 20;
```

Example output:

| Customer ID | Record count |
| ----------- | ------------ |
| UNKNOWN     | 450,000,000  |
| C1001       | 12,000,000   |
| C1002       | 8,000,000    |
| C1003       | 6,000,000    |
| C1004       | 3,000,000    |

The `UNKNOWN` key is responsible for a disproportionate amount of work.

For very large datasets, use approximate heavy-hitter detection:

```sql
SELECT
    APPROX_TOP_COUNT(customer_id, 20) AS top_keys
FROM `sales.transactions`
WHERE transaction_date >= DATE '2026-12-01';
```

This is often more practical than performing an exact grouping and sorting of every distinct key.

### 6.5. How would you resolve skew?

### Approach 1: Filter invalid keys

If invalid customers are not required by the business logic:

```text
WHERE customer_id IS NOT NULL
  AND customer_id != 'UNKNOWN'
```

This can remove the hot key before the join.

However, do not discard these records if they must contribute to revenue, reconciliation or financial reporting.

### Approach 2: Process hot keys separately

Separate normal records and skewed records into different processing paths.

[data-warehouse-diagram:bq-plan-hot-path]

The specialized path might use pre-aggregation, a smaller lookup table or a different join strategy.

Simply separating the hot key without changing its processing strategy may not eliminate the skew.

### Approach 3: Salt the join key

Suppose the customer dimension contains one row per customer, but the fact table has hundreds of millions of records for customer `C1001`.

Introduce an additional partitioning value called a salt.

```sql
WITH salted_transactions AS (
    SELECT
        customer_id,
        transaction_id,
        order_amount,
        CASE
            WHEN customer_id = 'C1001'
            THEN ABS(
                MOD(
                    FARM_FINGERPRINT(
                        CAST(transaction_id AS STRING)
                    ),
                    16
                )
            )
            ELSE 0
        END AS salt
    FROM `sales.transactions`
),

salted_customers AS (
    SELECT
        c.customer_id,
        c.country,
        salt
    FROM `sales.customers` c
    CROSS JOIN UNNEST(
        GENERATE_ARRAY(
            0,
            IF(c.customer_id = 'C1001', 15, 0)
        )
    ) AS salt
)

SELECT
    t.transaction_id,
    t.customer_id,
    t.order_amount,
    c.country
FROM salted_transactions t
JOIN salted_customers c
    ON t.customer_id = c.customer_id
    AND t.salt = c.salt;
```

The hot key is distributed across 16 logical salted keys, while the corresponding dimension row is replicated across those keys.

[data-warehouse-diagram:bq-plan-salt]

The separate salting model divides 160 million hot-key records among sixteen logical salts, averaging ten million each under a uniform-hash assumption. This does not set BigQuery physical partition counts.

Production trade-offs include additional data replication, more complicated SQL and the possibility of introducing incorrect results if salting is implemented incorrectly.

For that reason, salting should generally be considered after simpler optimizations and BigQuery's automatic skew mitigation have proven insufficient.

## 7. How do you identify slot contention?

### 7.1. What is slot contention?

Slot contention occurs when a query has work ready to execute but insufficient available slots to schedule that work immediately.

Consider a reservation with 1,000 available slots.

Three workloads are running simultaneously:

| Workload         | Requested slots | Illustrative allocation |
| ---------------- | --------------- | ----------------------- |
| ETL pipelines    | 800             | 500                     |
| BI dashboards    | 400             | 250                     |
| Ad hoc analytics | 600             | 250                     |
| **Total**        | **1,800**       | **1,000**               |

[data-warehouse-diagram:bq-plan-demand]

The illustrative demand is 1,800 slots against one thousand available; allocations are ETL five hundred, BI 250 and ad hoc 250, with eight hundred units of assumed demand unmet. This is a separate teaching allocation, not the actual scheduler algorithm.

Some runnable tasks must wait until slots become available.

The queries may take considerably longer even though their SQL, data volume and execution plans have not changed.

### 7.2. How do you identify slot contention?

Look for the following symptoms:

- High average or maximum wait time across execution stages.
- BigQuery slot-contention performance insight.
- Sustained runnable work waiting for slots.
- High reservation utilization.
- Query execution becoming slower during peak workload periods.
- Similar bytes processed and slot consumption, but increased wall-clock duration.

An especially useful metric is:

```text
period_estimated_runnable_units
```

It represents work that could be scheduled immediately if additional capacity were available.

BigQuery exposes this metric through `INFORMATION_SCHEMA.JOBS_TIMELINE`, which provides per-second job execution statistics.

### 7.3. Analyze contention using the job timeline

```sql
SELECT
    project_id,
    job_id,
    period_start,

    ROUND(
        period_slot_ms / 1000.0,
        2
    ) AS average_slots,

    period_estimated_runnable_units,

    period_shuffle_ram_usage_ratio

FROM `region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_PROJECT

WHERE job_id = @job_id

    AND period_start >=
        TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)

ORDER BY period_start;
```

Example timeline:

[data-warehouse-diagram:bq-plan-runnable]

The conceptual timeline describes runnable work accumulating between seconds twenty and fifty while about five hundred slots are used. No numeric sampled timeline was supplied, so this is a qualitative explanation rather than measured telemetry.

This suggests that additional available compute capacity could improve execution time.

### 7.4. Calculate the percentage of time experiencing contention

```sql
SELECT
    project_id,
    job_id,

    COUNT(*) AS timeline_seconds,
    COUNTIF(period_estimated_runnable_units IS NOT NULL) AS known_runnable_seconds,
    COUNTIF(period_estimated_runnable_units IS NULL) AS unknown_runnable_seconds,
    COUNTIF(period_slot_ms IS NULL) AS unknown_slot_seconds,

    COUNTIF(
        period_estimated_runnable_units > 0
    ) AS seconds_with_pending_work,

    ROUND(
        100.0 * SAFE_DIVIDE(
            COUNTIF(period_estimated_runnable_units > 0),
            COUNTIF(period_estimated_runnable_units IS NOT NULL)
        ),
        2
    ) AS pending_work_percentage,

    ROUND(
        AVG(period_slot_ms / 1000.0),
        2
    ) AS average_slots

FROM `region-us`.INFORMATION_SCHEMA.JOBS_TIMELINE_BY_PROJECT

WHERE job_id = @job_id

    AND period_start >=
        TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)

GROUP BY project_id, job_id;
```

Example output:

| Metric                    | Value |
| ------------------------- | ----- |
| Timeline seconds          | 120   |
| Seconds with pending work | 96    |
| Pending work percentage   | 80%   |
| Average slots             | 350   |

The example has 96 intervals with pending work out of 120 **known** runnable-state intervals, or eighty percent. The revised query also exposes unknown runnable states and slot metrics. This is the fraction of observed known execution intervals, not proof of complete wall-clock coverage; do not invent missing seconds as idle.

I would investigate reservation capacity and concurrent workloads before deciding whether to purchase additional slots.

### 7.5. Query queuing versus slot contention

These are related but different conditions.

| Query queuing                                | Slot contention                                                      |
| -------------------------------------------- | -------------------------------------------------------------------- |
| Job is waiting to begin execution            | Job has started executing                                            |
| Occurs before execution starts               | Occurs during execution                                              |
| Creation-to-start is an admission/initialization delay proxy | Stage waits and runnable-unit evidence describe execution contention |
| Can involve concurrency limits or scheduling | Primarily involves insufficient available compute for runnable tasks |

A job can experience both conditions.

[data-warehouse-diagram:bq-plan-queue-vs-runtime]

### 7.6. How would you resolve slot contention?

| Strategy                                   | When to use                                         |
| ------------------------------------------ | --------------------------------------------------- |
| Increase reservation capacity              | Sustained computational demand                      |
| Configure appropriate autoscaling capacity | Variable workload peaks                             |
| Separate ETL and BI reservations           | Dashboard latency is affected by ETL                |
| Reschedule heavy ETL jobs                  | Predictable workload overlap                        |
| Optimize expensive SQL                     | Queries consume unnecessary computational resources |
| Materialize frequently computed results    | Repeated expensive calculations                     |
| Reduce unnecessary concurrent queries      | Excessive ad hoc workload                           |

For an enterprise data warehouse, workload isolation could look like this:

[data-warehouse-diagram:bq-plan-isolation]

A separate proposed design uses ETL one thousand, BI five hundred and ad hoc three hundred slots. Actual assignments, editions, sharing and autoscaling determine isolation.

This prevents large batch transformations from unnecessarily competing with latency-sensitive dashboards.

## 8. How do you identify excessive intermediate data?

Excessive intermediate data occurs when one or more execution stages generate substantially more data than is necessary to produce the final result.

This is frequently caused by poorly designed joins, unnecessary expansion of arrays, repeated transformations or late filtering.

### 8.1. High-cardinality joins

Consider two tables:

**Orders**

| Customer ID | Order ID |
| ----------- | -------- |
| C1          | O1       |
| C1          | O2       |
| C1          | O3       |

**Payments**

| Customer ID | Payment ID |
| ----------- | ---------- |
| C1          | P1         |
| C1          | P2         |
| C1          | P3         |
| C1          | P4         |

Joining them using:

```sql
SELECT *
FROM orders o
JOIN payments p
    ON o.customer_id = p.customer_id;
```

Produces 12 records for customer C1.

**Three orders × four payments = twelve joined rows for C1.**

For an equi-inner join across all matching keys:

**For a plain equality inner join, expected output rows = sum of left-key count × matching right-key count. NULL keys do not match under ordinary equality.**

Where:

- L_k represents the number of records for key k in the left table.
- R_k represents the number of records for the same key in the right table.

At scale, this becomes dangerous.

[data-warehouse-diagram:bq-plan-explosion]

For one matching key, ten thousand left rows × twenty thousand right rows gives two hundred million output rows from thirty thousand combined input rows, an amplification of about 6,666.7.

BigQuery can flag high-cardinality join operations when the join output becomes disproportionately large relative to its inputs.

### 8.2. Identify expanding stages

Consider an execution plan with the following metrics:

| Stage         | Records read | Records written |
| ------------- | ------------ | --------------- |
| Read orders   | 100 million  | 100 million     |
| Read payments | 50 million   | 50 million      |
| Join          | 150 million  | 2 billion       |
| Aggregate     | 2 billion    | 100,000         |

[data-warehouse-diagram:bq-plan-expansion]

The join consumes 150 million records but produces 2 billion records.

**Expansion factor = two billion / 150 million = about 13.33.**

The final aggregation then reduces two billion records to just 100,000 records.

This suggests that a significant amount of computation might be avoidable by changing the processing grain.

However, this ratio is a diagnostic signal rather than proof of an incorrect join. Some legitimate joins and array expansions are expected to increase row counts.

### 8.3. Detect duplicate join keys

```sql
SELECT
    customer_id,
    COUNT(*) AS record_count
FROM `sales.payments`
GROUP BY customer_id
HAVING COUNT(*) > 1
ORDER BY record_count DESC
LIMIT 100;
```

Perform a similar analysis for the left table.

To estimate the output cardinality without executing the entire join:

```sql
WITH left_counts AS (
    SELECT
        customer_id,
        COUNT(*) AS left_count
    FROM `sales.orders`
    WHERE order_date = DATE '2026-12-01'
    GROUP BY customer_id
),

right_counts AS (
    SELECT
        customer_id,
        COUNT(*) AS right_count
    FROM `sales.payments`
    WHERE payment_date = DATE '2026-12-01'
    GROUP BY customer_id
)

SELECT
    l.customer_id,
    left_count,
    right_count,

    CAST(left_count AS BIGNUMERIC)
        * right_count AS estimated_join_rows

FROM left_counts l
JOIN right_counts r
    USING (customer_id)

ORDER BY estimated_join_rows DESC
LIMIT 100;
```

This identifies the keys responsible for the largest expected join output.

### 8.4. Reduce intermediate data through pre-aggregation

Suppose the business requirement is to calculate total order value and total payments per customer.

A problematic implementation would be:

```sql
SELECT
    o.customer_id,
    SUM(o.order_amount) AS total_orders,
    SUM(p.payment_amount) AS total_payments
FROM `sales.orders` o
JOIN `sales.payments` p
    ON o.customer_id = p.customer_id
GROUP BY o.customer_id;
```

If customers have multiple orders and multiple payments, this query not only generates excessive intermediate data but also produces incorrectly inflated financial totals.

A better approach is:

```sql
WITH order_summary AS (
    SELECT
        customer_id,
        SUM(order_amount) AS total_orders
    FROM `sales.orders`
    GROUP BY customer_id
),

payment_summary AS (
    SELECT
        customer_id,
        SUM(payment_amount) AS total_payments
    FROM `sales.payments`
    GROUP BY customer_id
)

SELECT
    o.customer_id,
    o.total_orders,
    p.total_payments
FROM order_summary o
JOIN payment_summary p
    USING (customer_id);
```

[data-warehouse-diagram:bq-plan-preaggregate]

The illustrative detail join expands one hundred million orders and fifty million payments to two billion rows before a one-hundred-thousand-row report. If both sides can first be reduced to one hundred thousand customer totals, the join consumes two hundred thousand summary rows instead. The shown inner join reports only customers present on both sides; use an appropriately validated outer-join design to retain unmatched customers. Null or missing amounts still require completeness checks.

Pre-aggregation can dramatically reduce shuffle volume and computational work.

The important design consideration is that pre-aggregation must preserve the business requirement. If payment-to-order matching is required, the appropriate solution might instead be to join using `order_id`.

### 8.5. Other causes of intermediate data expansion

| Cause                                    | Resolution                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------- |
| Unnecessary `CROSS JOIN`                 | Use appropriate join conditions                                           |
| Multiple independent `UNNEST` operations | Avoid unintended Cartesian products                                       |
| Duplicate dimension records              | Enforce the intended dimension grain                                      |
| Incorrect SCD Type 2 joins               | Include effective-date conditions                                         |
| Wide intermediate datasets               | Select required columns only                                              |
| Repeated transformations                 | Materialize expensive reusable results                                    |
| Unnecessary global sorting               | Sort only where required                                                  |
| Joining before filtering                 | Apply selective filters before expensive operations where logically valid |

## 9. How do you determine which stage is the bottleneck?

This is the most important part of execution plan analysis.

A bottleneck is not necessarily the stage that consumes the most slots. It is the operation that most significantly limits overall query performance.

There are several different types of bottlenecks.

| Bottleneck        | Primary symptom                                     |
| ----------------- | --------------------------------------------------- |
| Storage I/O       | High read time                                      |
| Compute           | High compute time and slot consumption              |
| Shuffle           | Large intermediate data volume                      |
| Memory pressure   | Shuffle spilling                                    |
| Data skew         | Large difference between maximum and average timing |
| Slot contention   | High wait time and runnable units                   |
| Serial processing | Long execution with limited parallelism             |
| Data explosion    | Output rows significantly exceed input rows         |
| Dependency        | Downstream stage delayed by upstream work           |

### 9.1. Rank stages by execution duration

Calculate:

**Stage elapsed duration = endMs − startMs for valid known timestamps.**

Consider this illustrative execution plan:

| Stage | Operation      | Duration | Slot-ms | Shuffle |
| ----- | -------------- | -------- | ------- | ------- |
| S0    | Read orders    | 30s      | 15M     | 100 GB  |
| S1    | Read customers | 10s      | 2M      | 20 GB   |
| S2    | Join           | 120s     | 48M     | 800 GB  |
| S3    | Aggregate      | 40s      | 12M     | 2 GB    |
| S4    | Sort           | 15s      | 150K    | 0 GB    |

[data-warehouse-diagram:bq-plan-stage-timeline]

The supplied simplified model overlaps thirty-second orders and ten-second customer reads, then runs the join for 120 seconds, aggregation for forty and sort for fifteen: 205 seconds total.

Stage S2 is the largest contributor to wall-clock duration.

It is a strong candidate for optimization.

### 9.2. Rank stages by slot milliseconds

[data-warehouse-diagram:bq-plan-stage-compute]

The join stage consumes approximately 62.2% of the total stage slot milliseconds.

This indicates that optimizing the join could improve both computational efficiency and execution time.

### 9.3. Identify the critical path

Consider the following execution graph:

━━ Critical dependency path in this simplified example.

[data-warehouse-diagram:bq-plan-critical-path]

The critical path is the longest relevant chain of dependent work determining the completion time of a query.

In this simplified example:

**In this simplified dependency chain: 30 + 120 + 40 + 15 = 205 seconds.**

The customer-read stage takes 10 seconds but executes concurrently with the 30-second orders-read stage.

Reducing customer-read time from 10 seconds to 2 seconds might therefore have no effect on total execution time.

Reducing join execution from 120 seconds to 30 seconds could save 90 seconds, assuming the other stages and dependencies remain unchanged.

In actual BigQuery plans, stages may overlap or consume intermediate results before upstream stages finish completely. Therefore, do not blindly add stage durations to calculate query latency. Use stage timing, dependencies and the execution timeline together.

### 9.4. High slot consumption versus high latency

Consider two stages:

| Metric            | Stage A | Stage B |
| ----------------- | ------- | ------- |
| Duration          | 10s     | 120s    |
| Average slots     | 5,000   | 10      |
| Slot milliseconds | 50M     | 1.2M    |

Stage A is computationally expensive.

Stage B is slow but consumes relatively little computational capacity.

If Stage B lies on the critical path, it may be the primary latency bottleneck despite accounting for only a small percentage of slot consumption.

Possible explanations include skew, limited parallelism, dependencies or a centralized sorting operation.

**For latency optimization, prioritize the critical path. For computational efficiency, prioritize unnecessary slot consumption.**

[data-warehouse-diagram:bq-plan-latency-vs-work]

## 10. How do you retrieve execution stage statistics programmatically?

### 10.1. Using INFORMATION_SCHEMA

The `job_stages` field in `INFORMATION_SCHEMA.JOBS_BY_PROJECT` contains nested stage-level execution metadata.

```sql
SELECT
    j.project_id,
    j.job_id,
    s.id IS NULL AS stage_statistics_unavailable,

    s.id AS stage_id,
    s.name AS stage_name,
    s.input_stages,

    ROUND(
        (s.end_ms - s.start_ms) / 1000.0,
        2
    ) AS duration_seconds,

    s.slot_ms,

    ROUND(
        SAFE_DIVIDE(
            s.slot_ms,
            s.end_ms - s.start_ms
        ),
        2
    ) AS average_slots,

    s.records_read,
    s.records_written,

    ROUND(
        SAFE_DIVIDE(
            s.records_written,
            s.records_read
        ),
        2
    ) AS row_expansion_ratio,

    ROUND(
        s.shuffle_output_bytes / POW(1024, 3),
        2
    ) AS shuffle_gib,

    ROUND(
        s.shuffle_output_bytes_spilled / POW(1024, 3),
        2
    ) AS spilled_gib,

    ROUND(
        100 * SAFE_DIVIDE(
            s.shuffle_output_bytes_spilled,
            s.shuffle_output_bytes
        ),
        2
    ) AS spill_percentage,

    s.parallel_inputs,
    s.completed_parallel_inputs

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT j

LEFT JOIN UNNEST(j.job_stages) s ON TRUE

WHERE j.job_id = @job_id
    AND j.job_type = 'QUERY'
    AND COALESCE(j.statement_type, '') != 'SCRIPT'

    AND j.creation_time >=
        TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)

ORDER BY duration_seconds DESC;
```

The revised LEFT JOIN retains jobs whose stage arrays are unavailable, flagged separately instead of implying zero work. Stage ratios are diagnostics for the stage, not necessarily isolated operator cardinalities. SAFE_DIVIDE leaves zero/unknown duration ratios unknown. This query provides a convenient stage-level performance report.

This report uses a separate hypothetical GiB fixture; preceding GB illustration labels are not a conversion. Example result:

| Stage          | Duration | Avg slots | Shuffle | Spilled | Expansion |
| -------------- | -------- | --------- | ------- | ------- | --------- |
| Join           | 120s     | 400       | 800 GiB | 300 GiB | 13.33x    |
| Aggregate | 40s | 300 | 2 GiB | 0 GiB | 0.00005x |
| Read orders    | 30s      | 500       | 100 GiB | 0 GiB   | 1x        |
| Sort           | 15s      | 10        | 0 GiB   | 0 GiB   | 1x        |
| Read customers | 10s      | 200       | 20 GiB  | 0 GiB   | 1x        |

BigQuery's documented `job_stages` metadata supports this type of stage analysis. Note that stage metadata can be unavailable for queries accessing tables protected by row-level access policies.

### 10.2. Using the BigQuery CLI

```bash
bq --location=US show \
    --job=true \
    --format=prettyjson \
    PROJECT_ID:JOB_ID
```

Important sections of the response include:

```text
statistics
    query
        queryPlan
        timeline
        totalBytesProcessed
        totalBytesBilled
        totalSlotMs
        performanceInsights
```

The REST API provides detailed timing fields, stage dependencies and execution steps.

### 10.3. Using the Python BigQuery client

```python
import json
from google.cloud import bigquery

client = bigquery.Client(project="my-project")
job = client.get_job(job_id="your_job_id", location="US")
query_stats = (job.to_api_repr().get("statistics") or {}).get("query") or {}
stages = query_stats.get("queryPlan") or []

def known_int(value):
    if value is None or isinstance(value, bool) or not isinstance(value, (int, str)):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number >= 0 else None

def ratio(numerator, denominator):
    return None if numerator is None or denominator in (None, 0) else numerator / denominator

report = []
for stage in stages:
    start_ms = known_int(stage.get("startMs"))
    end_ms = known_int(stage.get("endMs"))
    duration_ms = (end_ms - start_ms
                   if start_ms is not None and end_ms is not None and end_ms >= start_ms
                   else None)
    slot_ms = known_int(stage.get("slotMs"))
    shuffle_bytes = known_int(stage.get("shuffleOutputBytes"))
    spilled_bytes = known_int(stage.get("shuffleOutputBytesSpilled"))
    compute_avg = known_int(stage.get("computeMsAvg"))
    compute_max = known_int(stage.get("computeMsMax"))
    report.append({
        "stage_id": stage.get("id"),
        "name": stage.get("name"),
        "input_stages": stage.get("inputStages"),
        "duration_ms": duration_ms,
        "slot_ms": slot_ms,
        "average_slots": ratio(slot_ms, duration_ms),
        "shuffle_bytes": shuffle_bytes,
        "spilled_bytes": spilled_bytes,
        "spill_fraction": ratio(spilled_bytes, shuffle_bytes),
        "compute_imbalance": ratio(compute_max, compute_avg),
    })
print(json.dumps({"job_id": job.job_id,
                  "stage_statistics_unavailable": not bool(stages),
                  "stages": report}, indent=2))
```

This can be integrated into an automated monitoring framework that collects execution plans for expensive or SLA-violating queries.

[data-warehouse-diagram:bq-plan-collection]

## 11. How would you troubleshoot a slow BigQuery query in production?

Consider a financial transaction reporting pipeline.

Previously, the query completed in two minutes. Today, it takes 20 minutes.

The pipeline has a five-minute SLA.

### Step 1: Compare historical job statistics

| Metric                  | Previous execution | Current execution |
| ----------------------- | ------------------ | ----------------- |
| Execution time          | 120s               | 1,200s            |
| Bytes processed         | 500 GB             | 520 GB            |
| Slot milliseconds       | 60M                | 450M              |
| Average slots           | 500                | 375               |
| Shuffle output          | 100 GB             | 2 TB              |
| Shuffle spilled         | 0 GB               | 800 GB            |
| Pending-work percentage | 3%                 | 5%                |

[data-warehouse-diagram:bq-plan-regression]

The supplied current query is ten times slower, scans four percent more, consumes 7.5 times recorded slot work and generates twenty times the decimal shuffle volume. These are hypothetical observations for the example.

**Initial diagnosis:** The increase in scanned data is relatively small, but intermediate data and computational consumption have increased dramatically. A SQL or data-distribution problem is more likely than slot contention being the primary cause.

### Step 2: Inspect execution stages

Suppose the join stage now shows:

| Metric               | Value       |
| -------------------- | ----------- |
| Records read         | 200 million |
| Records written      | 8 billion   |
| Shuffle output       | 1.8 TB      |
| Maximum compute time | 350s        |
| Average compute time | 5s          |
| Spilled data         | 750 GB      |

Two major indicators are immediately visible.

**Join expansion:**

**Eight billion / two hundred million = forty-fold stage expansion.**

**Compute imbalance:**

**Maximum compute 350 seconds / average five seconds = seventy.**

This suggests a combination of high-cardinality join output and possible data skew.

### Step 3: Investigate recent data changes

Check for:

- Duplicate dimension records.
- Changes to CDC ingestion.
- Missing deduplication logic.
- Changes to join conditions.
- New default key values.
- Increased transaction volume for specific customers.
- SCD Type 2 records incorrectly marked as current.

Suppose a CDC pipeline has introduced duplicate active customer records.

```sql
SELECT
    customer_id,
    COUNT(*) AS active_record_count
FROM `warehouse.dim_customer`
WHERE is_current = TRUE
GROUP BY customer_id
HAVING COUNT(*) > 1
ORDER BY active_record_count DESC;
```

Results:

| Customer ID | Active records |
| ----------- | -------------- |
| C1001       | 250            |
| C1002       | 180            |
| C1003       | 95             |

The dimension is supposed to contain exactly one active record per customer.

The fact-to-dimension join is unexpectedly behaving like a many-to-many join for affected customers.

### Step 4: Fix the root cause

Implement deterministic CDC deduplication and repair the customer dimension.

As a temporary mitigation, where keeping the latest active record is consistent with business rules:

```sql
WITH current_customers AS (
    SELECT
        customer_id,
        customer_name,
        country
    FROM `warehouse.dim_customer`
    WHERE is_current = TRUE

    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY
            updated_at DESC,
            customer_version_id DESC
    ) = 1
)

SELECT
    c.country,
    SUM(f.transaction_amount) AS total_amount
FROM `warehouse.fact_transactions` f
JOIN current_customers c
    ON f.customer_id = c.customer_id

WHERE f.transaction_date = DATE '2026-12-12'

GROUP BY c.country;
```

The permanent solution should enforce the one-current-record business invariant in the dimension-building pipeline and include automated data quality checks. The temporary active-row ranking assumes updated_at and customer_version_id form an authoritative, unique ordering for the already validated active population. It is not a complete CDC latest-event/tombstone algorithm or a historical SCD join. Conflicting current versions still require source repair.

[data-warehouse-diagram:bq-plan-cdc]

BigQuery primary and foreign key declarations are not enforced constraints, so the pipeline must maintain the expected uniqueness itself.

### Step 5: Re-execute and compare

Illustrative post-optimization results:

[data-warehouse-diagram:bq-plan-recovery]

The hypothetical repaired run falls from 1,200 to 150 seconds (eight times faster), 450 million to sixty-five million slot-ms (about 85.6% less), two thousand to 120 GB shuffle (94% less), and eight hundred GB spill to zero. Correctness must also be reconciled.

In this scenario, purchasing additional slots would not have addressed the underlying data correctness problem.

## 12. How would you automate execution plan monitoring?

In a production environment, I would build centralized query-performance monitoring rather than manually investigating every query.

### 12.1. Monitoring architecture

[data-warehouse-diagram:bq-plan-monitoring]

Collect job/timeline metadata and Jobs API plans with a scheduled Airflow, Composer or Cloud Run process. Persist scoped job history, stage records and comparable baselines for dashboards, alerts and diagnostics.

### 12.2. Metrics to monitor

| Metric                  | Example investigation threshold          |
| ----------------------- | ---------------------------------------- |
| Execution duration      | More than 2x historical baseline         |
| Slot milliseconds       | More than 2x historical baseline         |
| Bytes processed         | More than 50% increase                   |
| Pre-execution delay | More than sixty seconds; investigate admission and initialization |
| Shuffle bytes           | More than 3x historical baseline         |
| Shuffle spill ratio     | More than 20% with material spill volume |
| Compute imbalance       | Maximum/average greater than 10          |
| Join expansion ratio    | Greater than 10x where unexpected        |
| Pending-work percentage | Greater than 30%                         |
| SLA violation           | Job-specific threshold                   |

These are illustrative operational thresholds, not official BigQuery limits. In production, I would calibrate them separately for ETL, BI and ad hoc workloads.

### 12.3. Identify expensive queries using normalized query hashes

BigQuery exposes normalized query hashes through job metadata, which can help group recurring query patterns.

```sql
SELECT
    project_id,
    query_info.query_hashes.normalized_literals
        AS query_hash,

    COUNT(*) AS execution_count,
    COUNTIF(start_time IS NULL OR end_time IS NULL) AS unknown_duration_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,
    COUNTIF(total_bytes_processed IS NULL) AS unknown_processed_bytes_jobs,

    ROUND(
        AVG(
            TIMESTAMP_DIFF(
                end_time,
                start_time,
                MILLISECOND
            )
        ) / 1000,
        2
    ) AS avg_execution_seconds,

    APPROX_QUANTILES(
        TIMESTAMP_DIFF(
            end_time,
            start_time,
            MILLISECOND
        ) / 1000.0,
        100
    )[OFFSET(95)] AS p95_execution_seconds,

    SUM(total_slot_ms) AS known_total_slot_ms,

    ROUND(
        AVG(total_slot_ms),
        2
    ) AS avg_slot_ms,

    SUM(total_bytes_processed) AS known_total_bytes_processed

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >=
      TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)

    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND error_result IS NULL
    AND cache_hit = FALSE

    AND COALESCE(statement_type, '') != 'SCRIPT'

    AND query_info.query_hashes.normalized_literals
        IS NOT NULL

GROUP BY project_id, query_hash

ORDER BY known_total_slot_ms DESC;
```

This helps identify:

- Frequently executed expensive SQL queries.
- Query patterns with deteriorating performance.
- Workloads consuming most of the available computational resources.
- Candidates for materialized views or precomputed reporting tables.

Normalized hashes are useful for grouping comparable queries, although changes in referenced objects or underlying schema can affect hash consistency.

[data-warehouse-diagram:bq-plan-cohorts]

### 12.4. Monitor built-in performance insights

```sql
SELECT
    project_id,
    job_id,
    creation_time,
    total_slot_ms,
    total_bytes_processed,

    query_info.resource_warning,

    query_info.performance_insights

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >=
      TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)

    AND job_type = 'QUERY'
    AND COALESCE(statement_type, '') != 'SCRIPT'

    AND (
        query_info.resource_warning IS NOT NULL

        OR query_info.performance_insights IS NOT NULL
    )

ORDER BY total_slot_ms DESC;
```

BigQuery provides several useful insights.

| Performance insight        | Meaning                                                                     |
| -------------------------- | --------------------------------------------------------------------------- |
| Slot contention            | Runnable tasks are waiting for compute capacity                             |
| Insufficient shuffle quota | Intermediate data pressure exceeds available shuffle resources              |
| High-cardinality join      | Join output is unexpectedly large                                           |
| Partition skew             | Distributed work is significantly imbalanced                                |
| Data input scale change    | Input volume has increased substantially compared with a previous execution |

These insights are diagnostic aids rather than a comprehensive guarantee that every performance issue has been detected.

### 12.5. Production considerations

I would retain historical job and stage metrics in dedicated monitoring tables because native monitoring views have finite retention periods.

I would also ensure that comparisons use equivalent workloads, data ranges, reservation assignments and cache settings. Cached executions should generally be excluded when measuring execution plan improvements.

For multi-statement scripts, child query jobs should be analyzed individually to avoid double-counting aggregate resource consumption.

The SQL examples above use illustrative schemas, job IDs and the US processing region. They have been written against documented BigQuery interfaces but have not been executed against a live BigQuery project.

## 13. How do you distinguish skew, contention, shuffle pressure and join explosion?

This distinction is particularly important during senior data engineering interviews.

| Diagnostic metric             | Data skew               | Slot contention            | Shuffle pressure | Join explosion          |
| ----------------------------- | ----------------------- | -------------------------- | ---------------- | ----------------------- |
| Average wait time             | Variable                | High                       | Variable         | Variable                |
| Maximum compute time          | Often high              | Variable                   | Variable         | Often high              |
| Maximum/average compute ratio | Often high              | Not necessarily high       | Variable         | Variable                |
| Runnable units waiting        | Not necessarily high    | High                       | Variable         | Variable                |
| Shuffle output                | May increase            | Not necessarily high       | Often high       | Often very high         |
| Shuffle spilled               | Possible                | Possible                   | Often present    | Possible                |
| Output/input row ratio        | May remain normal       | Normal                     | Variable         | High                    |
| Adding slots                  | Limited in severe cases | Often helpful              | Can help         | Does not fix root cause |
| Rewriting SQL                 | Often helpful           | Can reduce resource demand | Often helpful    | Primary solution        |

[data-warehouse-diagram:bq-plan-diagnosis]

Investigate admission/concurrency when creation-to-start delay is high; sustained runnable work suggests capacity contention. Unexpected output expansion suggests grain or key problems. A high max/average compute ratio suggests stragglers. Large shuffle/spill suggests intermediate pressure. High read volume suggests pruning opportunities. Long low-parallelism work suggests sorting, large windows or dependencies. These are leads to corroborate, not mutually exclusive diagnoses.

Several problems can coexist. Continue investigating even after identifying one performance issue.

## 14. BigQuery execution plan analysis versus Apache Spark

For engineers familiar with Spark, many of the distributed processing concepts are similar.

| Concept                        | Apache Spark                            | BigQuery                                           |
| ------------------------------ | --------------------------------------- | -------------------------------------------------- |
| Execution visualization        | Spark UI DAG                            | Execution graph                                    |
| Distributed execution boundary | Stage                                   | Stage                                              |
| Unit of computation            | Task                                    | Work unit                                          |
| Compute capacity               | Executor cores and resources            | Slots                                              |
| Resource consumption           | Executor CPU/runtime metrics            | Slot milliseconds                                  |
| Intermediate data exchange     | Spark shuffle                           | Distributed BigQuery shuffle                       |
| Disk spilling                  | Memory/disk spill metrics               | Shuffle bytes spilled                              |
| Skew detection                 | Task duration and partition size        | Stage timing imbalance and partition-skew insights |
| Adaptive optimization          | Adaptive Query Execution                | Dynamic execution plan adjustments                 |
| Resource contention            | Executor and scheduler constraints      | Slot contention                                    |
| Partition tuning               | Shuffle partition configurations        | Primarily managed automatically                    |
| Memory configuration           | Executor memory settings                | Managed by BigQuery                                |
| Compute scaling                | Executor allocation and cluster scaling | Reservations and autoscaling                       |

The fundamental difference is that Spark exposes much more direct control over executors, memory, partition counts and scheduling configurations.

BigQuery abstracts most of that infrastructure. Consequently, the engineer focuses more heavily on SQL design, data modeling, query patterns, execution statistics and workload capacity management.

## 15. Interview-ready answer

If asked this question in a senior data engineering interview, I would answer:

> I analyze a BigQuery execution plan using the execution graph, job-stage statistics and per-second job timeline metrics.
>
> I first inspect the overall query duration, bytes processed, slot milliseconds, queue time and reservation assignment. This helps me distinguish a data-volume increase from a computational or resource-capacity problem.
>
> Next, I analyze individual execution stages and identify the stages consuming the most time, slot milliseconds and shuffle resources. I inspect stage dependencies to determine which operation is actually on the critical path.
>
> If a stage generates significantly more output records than input records, I investigate high-cardinality joins, duplicate keys or unnecessary intermediate data expansion.
>
> If maximum compute time is significantly higher than average compute time, I investigate data skew by examining the distribution of join or grouping keys.
>
> If shuffle bytes spilled are high, I investigate large joins, aggregation cardinality, intermediate row width and available shuffle capacity.
>
> If runnable units are consistently waiting for execution, I investigate slot contention, concurrent workloads and reservation sizing.
>
> Based on the root cause, I apply optimizations such as partition pruning, early filtering, column projection, pre-aggregation, deduplication, skew mitigation or workload isolation.
>
> Finally, I compare the optimized execution against historical baselines using execution duration, slot consumption, shuffle volume, bytes processed and result correctness.
>
> I would not immediately increase slot capacity without first determining whether the bottleneck is caused by insufficient resources, inefficient SQL or incorrect data modeling.

## 16. Important metrics — quick revision sheet

| Metric                            | What it tells you                      |
| --------------------------------- | -------------------------------------- |
| `total_bytes_processed`           | Input data processing volume           |
| `total_bytes_billed`              | Billable analysis data volume          |
| `total_slot_ms`                   | Total job computational consumption    |
| `slot_ms`                         | Stage computational consumption        |
| `start_ms` / `end_ms`             | Stage execution interval               |
| `records_read`                    | Stage input cardinality                |
| `records_written`                 | Stage output cardinality               |
| `shuffle_output_bytes`            | Intermediate shuffle volume            |
| `shuffle_output_bytes_spilled`    | Disk-backed shuffle volume             |
| `parallel_inputs`                 | Parallelizable work segments           |
| `completed_parallel_inputs`       | Completed work segments                |
| `computeMsAvg`                    | Average worker compute time            |
| `computeMsMax`                    | Maximum worker compute time            |
| `waitMsAvg`                       | Average scheduling wait                |
| `waitMsMax`                       | Maximum scheduling wait                |
| `period_slot_ms`                  | Slot consumption per timeline interval |
| `period_estimated_runnable_units` | Immediately schedulable work           |
| `period_shuffle_ram_usage_ratio`  | Shuffle RAM usage ratio                |
| `query_info.performance_insights` | BigQuery-generated diagnostics         |
| `query_info.resource_warning`     | Resource-related warnings              |

**The most important principle:** BigQuery query optimization is not simply about reducing bytes scanned or adding more slots. It is about minimizing unnecessary distributed work, reducing intermediate data movement, maintaining balanced parallelism and optimizing the stages that determine overall query completion time.

### Official documentation

- [Query plan and timeline](https://docs.cloud.google.com/bigquery/docs/query-plan-explanation)
- [Query performance insights](https://docs.cloud.google.com/bigquery/docs/query-insights)
- [Understanding slots](https://docs.cloud.google.com/bigquery/docs/slots)
- [JOBS metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs)
- [JOBS_TIMELINE metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs-timeline)
- [Troubleshooting queries](https://docs.cloud.google.com/bigquery/docs/troubleshoot-queries)
