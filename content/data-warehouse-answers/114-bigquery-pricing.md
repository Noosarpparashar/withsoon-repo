# How does BigQuery pricing work?

BigQuery is a serverless, distributed analytical data warehouse that separates **storage from compute**. Unlike traditional data warehouses, where you provision and pay for physical or virtual database servers, BigQuery allows you to pay either for the amount of data processed by your queries or for the computational capacity allocated to your workloads.

BigQuery pricing can broadly be divided into five categories:

| Pricing component   | What you pay for                                                    |
| ------------------- | ------------------------------------------------------------------- |
| Compute             | SQL queries, transformations and analytical processing              |
| Storage             | Data stored in BigQuery tables                                      |
| Data ingestion      | Applicable streaming ingestion operations                           |
| Data transfer       | Applicable cross-region transfers and networking                    |
| Additional services | BI Engine, certain ML operations and other specialized capabilities |

The two primary compute pricing models are:

- **On-demand pricing:** Pay based on the amount of data processed.
- **Capacity-based pricing:** Pay based on computational capacity measured in slot-hours.

Understanding the difference is particularly important when designing enterprise-scale data platforms, where workload patterns, query complexity, concurrency and SLAs directly influence infrastructure costs.

## 1. What is the difference between on-demand and capacity-based pricing?

### 1.1 On-demand pricing

In the on-demand pricing model, BigQuery charges based on the volume of data billed for each query rather than the number of CPUs, execution time or computational resources consumed.

Google Cloud manages the underlying compute infrastructure, scheduling and resource allocation automatically.

For the published Iowa reference used here, standard on-demand analysis is $6.25/TiB after the applicable first one-TiB monthly account allowance. Checked December 14, 2026; location, billing currency, contract/consumption model and SKU matter. The allowance is shared at billing-account scope, not a fresh TiB for each query or project. [Published pricing](https://cloud.google.com/bigquery/pricing). The calculations below are hypothetical standard-analysis examples, not measured bills.

### How does it work internally?

[data-warehouse-diagram:bq-pricing-on-demand-flow]

BigQuery parses and optimizes the query, uses distributed workers to read required storage columns/blocks, and reports billed logical volume. Standard on-demand analysis uses billed TiB times the applicable rate rather than a per-query slot-consumption invoice.

### Example

Assume an e-commerce company has an orders table with the following characteristics:

| Parameter         | Value        |
| ----------------- | ------------ |
| Total table size  | 10 TiB       |
| Number of columns | 100          |
| Historical data   | 1,000 days   |
| Partitioning      | `order_date` |

Consider the following query:

```sql
SELECT *
FROM ecommerce.orders;
```

Assuming it processes all 10 TiB, without a cache hit:

\**10 × $6.25 = $62.50.**

Now consider an optimized query:

```sql
SELECT
    customer_id,
    order_amount
FROM ecommerce.orders
WHERE order_date = DATE '2026-12-01';
```

Suppose that partition pruning and column pruning reduce the billed data volume to 2 GiB.

\**(two GiB / 1,024) × $6.25 ≈ $0.0122.**

[data-warehouse-diagram:bq-pricing-pruning-cost]

Ten TiB at the assumed $6.25/TiB gives $62.50. A separately assumed post-pruning volume of two GiB gives about $0.0122, or 99.9805% less standard analysis arithmetic before applicable rounding. This assumes no remaining free allowance, cache hit or other charges.

The underlying table remains the same. Only the query design has changed.

This is why partitioning, clustering and column pruning are extremely important under on-demand pricing.

### Advantages and disadvantages

| Advantages                                 | Disadvantages                                        |
| ------------------------------------------ | ---------------------------------------------------- |
| No capacity planning required              | Monthly costs can fluctuate                          |
| No charges for idle query capacity         | Repeated large scans can become expensive            |
| Simple billing model                       | Less control over compute allocation                 |
| Suitable for intermittent workloads        | Limited workload isolation                           |
| Easy to estimate ordinary query scan costs | Heavy concurrent workloads can experience contention |

### When would I use on-demand pricing?

It is particularly suitable for development environments, proof-of-concept projects, exploratory analytics, small analytical platforms and workloads with relatively infrequent query execution.

### 1.2 Capacity-based pricing

In capacity-based pricing, customers pay for computational capacity measured in **slot-hours**, rather than directly paying for every TiB processed.

A slot is a virtual unit of computational capacity that BigQuery uses during distributed query execution. It is an abstraction managed by Google, not necessarily equivalent to one physical CPU core.

BigQuery manages the underlying resources associated with operations such as scanning, filtering, joining, sorting, aggregating and shuffling data.

### Understanding reservations

A reservation is a logical pool of BigQuery compute capacity that can be assigned to projects, folders or organizations.

For example, an enterprise might create separate reservations for ETL, BI dashboards and data science.

[data-warehouse-diagram:bq-pricing-capacity-pools]

The proposed Enterprise-family pools allocate five hundred baseline slots to ETL, three hundred to BI and two hundred to data science. Actual assignments, supported job types, location and IAM must be verified.

Illustrative allocation of 1,000 baseline slots across three workload categories.

This enables independent capacity management for different business workloads. Eligible reservations can also share idle capacity when configured to do so.

### Three important capacity concepts

| Concept              | Description                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| Baseline slots       | Compute capacity configured to be continuously available, with corresponding ongoing charges          |
| Autoscaling slots    | Additional capacity allocated dynamically when workload demand increases                              |
| Capacity commitments | Longer-term purchasing arrangements offering discounts in exchange for committed spending or capacity |

Enterprise and Enterprise Plus support baseline capacity and optional long-term commitments. Standard primarily uses autoscaling capacity.

### Example: Baseline capacity

Assume an organization configures 500 Enterprise edition baseline slots at an illustrative pay-as-you-go rate of $0.06 per slot-hour.

```text
Baseline slots = 500
Hourly rate    = $0.06
Hours per day  = 24
Days per month = 30
```

Monthly compute cost:

\**500 slots × $0.06/slot-hour × twenty-four hours × thirty days**

\**= $21,600.**

The organization pays for that baseline capacity even when some of the slots remain unused.

However, it can run many queries using that capacity without incurring ordinary per-TiB query charges.

[data-warehouse-diagram:bq-pricing-baseline]

### Example: Autoscaling capacity

Assume a reservation has:

- Baseline capacity: 100 slots
- Maximum capacity: 500 slots
- Maximum additional scaling capacity: 400 slots, ignoring borrowed idle slots

[data-warehouse-diagram:bq-pricing-autoscale]

The separate scaling example has a hundred baseline slots and up to four hundred additional slots, ignoring borrowed idle capacity. No timestamped daily capacity series was supplied.

Suppose an additional 400 slots are allocated for two hours:

\**400 slots × two hours × $0.06 = $48.**

The daily baseline cost is:

\**100 baseline slots × twenty-four hours × $0.06 = $144.**

Total daily compute cost in this simplified example:

\**$144 + $48 = $192/day.**

By default, autoscaled capacity is metered per second with a one-minute minimum scaling duration. BigQuery also offers opt-in fluid scaling, which removes that minimum duration.

### On-demand vs capacity-based comparison

| Feature              | On-demand                         | Capacity-based                                    |
| -------------------- | --------------------------------- | ------------------------------------------------- |
| Billing unit         | TiB billed                        | Slot-hours                                        |
| Capacity management  | Google-managed shared capacity    | Reservation-based                                 |
| Idle charges         | No dedicated idle compute charges | Baseline and committed capacity can incur charges |
| Autoscaling          | Managed internally                | Configurable reservation scaling                  |
| Workload isolation   | Limited                           | Greater control                                   |
| Cost predictability  | Depends on scan volume            | Depends on allocated capacity and scaling         |
| Long-term discounts  | Not applicable                    | Available for eligible editions                   |
| Frequent large scans | Potentially expensive             | Can be economical                                 |
| Sporadic queries     | Generally suitable                | Depends on utilization and scaling                |
| Administration       | Minimal                           | Requires workload and capacity management         |

**Important:** Capacity-based pricing does not mean unlimited computational power. Queries still compete for available slots, and insufficient capacity can cause queuing, contention and increased execution latency.

## 2. What are Standard, Enterprise and Enterprise Plus editions?

BigQuery provides three editions under its capacity-based pricing model. These editions differ primarily in pricing, workload management, scalability, compliance and advanced analytical capabilities.

### 2.1 Editions comparison

[data-warehouse-diagram:bq-pricing-editions]

The Iowa reference PAYG rates used here are Standard $0.04, Enterprise $0.06 and Enterprise Plus $0.10 per slot-hour. These are location-specific reference rates, not contractual or all-service totals.

These are reference pay-as-you-go prices for Iowa (`us-central1`). Regional pricing, including Mumbai and Delhi, can differ.

| Feature                                | Standard    | Enterprise  | Enterprise Plus |
| -------------------------------------- | ----------- | ----------- | --------------- |
| Monthly availability SLO               | 99.9%       | 99.99%      | 99.99%          |
| Autoscaling                            | Yes         | Yes         | Yes             |
| Baseline slots                         | No          | Yes         | Yes             |
| Capacity commitments                   | No          | Yes         | Yes             |
| Idle slot sharing                      | No          | Yes         | Yes             |
| Configurable target concurrency        | No          | Yes         | Yes             |
| Maximum reservation size               | 1,600 slots | Quota-based | Quota-based     |
| BI Engine                              | No          | Yes         | Yes             |
| Search indexes                         | No          | Yes         | Yes             |
| Vector indexes                         | No          | Yes         | Yes             |
| Materialized view creation and refresh | No          | Yes         | Yes             |
| Cross-user result caching              | No          | Yes         | Yes             |
| Continuous queries                     | No          | Yes         | Yes             |
| Managed disaster recovery              | No          | No          | Yes             |
| Assured Workloads compliance controls  | No          | No          | Yes             |

The documented matrix distinguishes directly querying an existing materialized view from creating/refreshing it. Edition features and quotas can change; SLO entries are service targets rather than a measured application SLA or an IAM boundary. [Current edition capabilities](https://docs.cloud.google.com/bigquery/docs/editions-intro).

### 2.2 Standard edition

Standard edition is designed for organizations that need cost-effective, capacity-based SQL processing without advanced enterprise capabilities.

Typical use cases include basic reporting, scheduled SQL transformations, small analytical platforms and departmental data warehouses.

Suppose a company runs batch transformations for four hours every day, requiring 200 allocated slots throughout the processing window.

```text
Slots               = 200
Processing hours    = 4 hours/day
Days                = 30
Price per slot-hour = $0.04
```

Monthly compute cost:

\**200 slots × four hours/day × thirty days × $0.04 = $960/month.**

Standard can be economical when the workloads do not require continuously reserved baseline slots or advanced analytical features.

### 2.3 Enterprise edition

Enterprise edition is generally a strong starting point for a large-scale production data warehouse.

It provides advanced workload management, baseline and autoscaling capacity, analytical accelerations and greater flexibility in managing concurrent workloads.

Consider an enterprise data platform supporting:

| Workload              | Illustrative baseline slots |
| --------------------- | --------------------------- |
| ETL and ELT pipelines | 500                         |
| Business intelligence | 300                         |
| Data science          | 200                         |
| Operational analytics | 200                         |
| Total                 | 1,200                       |

Enterprise edition enables these workloads to operate with independent capacity configurations and eligible idle capacity sharing.

It is suitable for organizations running continuous data transformations, CDC processing, hundreds of dashboards, large-scale aggregations and machine learning workloads.

### 2.4 Enterprise Plus edition

Enterprise Plus targets organizations that require additional regulatory compliance capabilities, business continuity and managed disaster recovery.

For example, a financial services organization might operate a BigQuery warehouse supporting:

- Financial transaction analytics.
- Regulatory reporting.
- Fraud detection.
- Business-critical financial dashboards.
- Disaster recovery across supported regions.
- Applicable regulatory compliance controls.

Enterprise Plus is not automatically necessary simply because a company processes petabytes of data.

**Data volume alone should not determine the edition.** The choice should be driven by feature requirements, regulatory obligations, recovery objectives and business SLAs.

## 3. How are bytes processed measured in BigQuery?

BigQuery can avoid reading unneeded columns. The sample SQL assumes ecommerce and finance datasets in the configured default project; Python uses the placeholder analytics-prod project with compatible US placement. Monetary transaction examples assume one pre-standardized reporting currency and amount definition. Mixed-currency data needs currency-aware schemas and groupings rather than unqualified SUM(amount).

For native BigQuery tables, ordinary on-demand query costs are based on logical, uncompressed data volume rather than the compressed physical storage footprint.

### 3.1 Column pruning

Consider the following table:

| Column       | Logical data size |
| ------------ | ----------------- |
| order_id     | 100 GiB           |
| customer_id  | 200 GiB           |
| product_id   | 200 GiB           |
| order_amount | 100 GiB           |
| order_date   | 100 GiB           |
| description  | 500 GiB           |
| metadata     | 800 GiB           |
| Total        | 2,000 GiB         |

Query A:

```sql
SELECT *
FROM ecommerce.orders;
```

Query B:

```sql
SELECT
    customer_id,
    SUM(order_amount) AS total_amount
FROM ecommerce.orders
GROUP BY customer_id;
```

Query B only requires the `customer_id` and `order_amount` columns.

[data-warehouse-diagram:bq-pricing-column-pruning]

In the preceding column-size table, customer_id (two hundred GiB) plus order_amount (one hundred GiB) totals three hundred GiB, versus two thousand GiB for all columns. At $6.25/TiB the respective gross figures are about $1.83 and $12.21. The model eliminates eighty-five percent of logical input.

Assuming no additional optimizations or cache hits, the second query processes approximately 85% less data.

### 3.2 Partition pruning

Suppose a transaction table contains 30 TiB of data distributed evenly across 30 daily partitions.

```sql
SELECT SUM(amount)
FROM finance.transactions
WHERE transaction_date = DATE '2026-12-01';
```

BigQuery can eliminate the other 29 partitions before scanning the required data.

[data-warehouse-diagram:bq-pricing-partitions]

The example selects December 1 from thirty equal one-TiB daily partitions; twenty-nine partitions can be eliminated. Further column and supported block pruning determines the actual required data.

Partition pruning reduces the candidate data to 1 TiB before further column pruning.

Partition pruning can therefore significantly reduce both cost and execution time.

### 3.3 Clustering and block pruning

Clustering organizes data into storage blocks according to clustering columns.

For example:

```sql
CREATE TABLE finance.transactions
(
    transaction_id INT64,
    customer_id INT64,
    transaction_date DATE,
    transaction_time TIMESTAMP,
    country STRING,
    amount NUMERIC
)
PARTITION BY transaction_date
CLUSTER BY customer_id, country;
```

A query such as:

```sql
SELECT SUM(amount)
FROM finance.transactions
WHERE transaction_date = DATE '2026-12-01'
  AND customer_id = 12345;
```

can benefit from both partition pruning and storage block pruning.

Clustering makes it possible to further reduce scanned bytes within an already selected partition.

[data-warehouse-diagram:bq-pricing-blocks]

### 3.4 Bytes processed versus bytes billed

These are related but distinct metrics.

| Metric                  | Meaning                                                  |
| ----------------------- | -------------------------------------------------------- |
| `total_bytes_processed` | Logical data volume processed by the query               |
| `total_bytes_billed`    | Billing-adjusted data volume for on-demand execution     |
| Physical storage bytes  | Compressed physical storage footprint                    |
| Shuffle bytes           | Intermediate data exchanged during distributed execution |
| Result bytes            | Size of the final query result                           |

BigQuery applies minimum query and per-table billing thresholds and billing granularity. Successful result-cache hits do not incur ordinary query analysis charges.

[data-warehouse-diagram:bq-pricing-byte-types]

Also, the number of returned rows does not necessarily determine query cost.

```sql
SELECT *
FROM ecommerce.orders
LIMIT 10;
```

For an ordinary non-clustered table, adding `LIMIT 10` generally does not reduce the data scan required for billing purposes. Clustered tables can sometimes benefit from early termination.

### 3.5 How do you estimate bytes before executing a query?

Use a dry run.

**Using the BigQuery CLI:**

```bash
bq query \
  --use_legacy_sql=false \
  --dry_run \
  'SELECT customer_id, SUM(amount)
   FROM finance.transactions
   GROUP BY customer_id'
```

**Using Python:**

```python
from google.cloud import bigquery

client = bigquery.Client(project="analytics-prod")
query = """
SELECT customer_id, SUM(amount)
FROM finance.transactions
GROUP BY customer_id
"""
job_config = bigquery.QueryJobConfig(dry_run=True, use_query_cache=False)
job = client.query(query, job_config=job_config, location="US")
bytes_processed = job.total_bytes_processed
if bytes_processed is None or bytes_processed <= 0:
    raise ValueError("Unavailable/zero estimate: use the workload-specific review path")
tib_processed = bytes_processed / (1024 ** 4)
assumed_usd_per_tib = 6.25
print(f"Bytes estimated: {bytes_processed}")
print(f"TiB estimated: {tib_processed:.4f}")
print(f"Gross standard analysis estimate: {tib_processed * assumed_usd_per_tib:.4f} USD")
```

Dry runs validate SQL and estimate data processing without executing the actual query.

Dry runs are not slot-use or runtime predictions. Clustered-table estimates can be conservative; external or security-protected paths can have unavailable or zero-lower-bound estimates. The repaired Python routes unavailable/zero estimates to separate review; that conservative choice does not mean a genuinely empty native scan necessarily incurs a charge. [Estimate limitations](https://docs.cloud.google.com/bigquery/docs/best-practices-costs).

[data-warehouse-diagram:bq-pricing-dry-run]

## 4. How is slot usage measured?

Slot utilization is measured using a metric called **slot milliseconds**, commonly available as `total_slot_ms`.

Slot milliseconds represent cumulative compute consumption across the slots executing a job.

### 4.1 Understanding slot milliseconds

Suppose a query uses 100 slots continuously for 10 seconds.

\**Slot milliseconds = 100 slots × ten seconds × 1,000.**

\**= 1,000,000 slot-milliseconds.**

This corresponds to:

\**Slot-seconds = 1,000.**

\**Consumed slot-hours = 1,000,000 / 3,600,000 ≈ 0.2778.**

The general formula is:

[data-warehouse-diagram:bq-pricing-slot-units]

\**Consumed slot-hours = total_slot_ms / 3,600,000.**

### 4.2 Slot consumption with variable parallelism

BigQuery queries do not necessarily consume the same number of slots throughout execution.

Consider a query with four sequential execution phases.

### Slot utilization during query execution

The area under the utilization curve represents cumulative slot consumption.

[data-warehouse-diagram:bq-pricing-phases]

| Phase        | Slots | Duration | Slot-seconds |
| ------------ | ----- | -------- | ------------ |
| Scan         | 200   | 10 sec   | 2,000        |
| Join         | 500   | 20 sec   | 10,000       |
| Aggregation  | 300   | 15 sec   | 4,500        |
| Final output | 50    | 5 sec    | 250          |
| Total        | —     | 50 sec   | 16,750       |

Therefore:

```text
total_slot_ms = 16,750,000
Slot hours    = 4.6528
Average slots = 335
Peak slots    = 500
```

Average slots can be calculated as:

\**Average slots = total slot milliseconds / execution duration in milliseconds.**

### 4.3 Are slot milliseconds directly used for billing?

This is an important interview question.

**No. Individual query slot consumption is not necessarily equal to billed reservation capacity.**

Suppose a reservation has 500 baseline slots, but queries only use an average of 200 slots during an hour.

| Metric                      | Value     |
| --------------------------- | --------- |
| Allocated baseline capacity | 500 slots |
| Average consumed capacity   | 200 slots |
| Average unused capacity     | 300 slots |
| Utilization                 | 40%       |
| Baseline billed slot-hours  | 500       |
| Query-consumed slot-hours   | 200       |

[data-warehouse-diagram:bq-pricing-billing-capacity]

Five hundred baseline slots with two hundred average consumed slots has forty-percent utilization and three hundred idle slots. At the assumed $0.06/slot-hour, the baseline costs $30/hour. The consumed-work equivalent is $12/hour; it is not a replacement for the baseline charge.

Even though the queries consumed only 200 slot-hours, the organization pays for the configured 500 baseline slots at the assumed pay-as-you-go rate.

Similarly, autoscaling billing is based on scaled capacity and its billed duration, which may differ from actual query utilization.

This distinction is critical for BigQuery cost optimization and FinOps.

## 5. Can two queries processing the same data have different compute requirements?

**Yes. Two queries can process exactly the same number of bytes while consuming significantly different amounts of computational resources.**

Bytes processed primarily measure the input data volume. Slot consumption reflects the amount of work performed on that input.

### 5.1 Example: Simple aggregation versus window function

The later compute-comparison examples use the transaction_time TIMESTAMP field added to the sample schema. They compare projected customer/time values; extending the window example to select a whole transaction requires a stable tie-breaker and a unique event-key contract. The one-TiB input and execution metrics are assumptions, not measurements.

**Query A: Simple aggregation**

```sql
SELECT
    customer_id,
    MAX(transaction_time) AS last_transaction
FROM finance.transactions
GROUP BY customer_id;
```

BigQuery can perform partial aggregations locally before combining the intermediate results.

**Query B: Window function**

```sql
SELECT
    customer_id,
    transaction_time,
    ROW_NUMBER() OVER (
        PARTITION BY customer_id
        ORDER BY transaction_time DESC
    ) AS row_num
FROM finance.transactions
QUALIFY row_num = 1;
```

This query may require redistribution, partitioning by customer, sorting within groups and window function evaluation.

Assume both queries process the same 1 TiB and have the following hypothetical execution statistics:

| Metric                                | Query A   | Query B    |
| ------------------------------------- | --------- | ---------- |
| Bytes processed                       | 1 TiB     | 1 TiB      |
| Execution duration                    | 10 sec    | 120 sec    |
| Average slots                         | 200       | 500        |
| Total slot milliseconds               | 2 million | 60 million |
| Consumed slot-hours                   | 0.56      | 16.67      |
| On-demand cost                        | $6.25     | $6.25      |
| Compute equivalent at $0.06/slot-hour | $0.033    | $1.00      |

[data-warehouse-diagram:bq-pricing-compute-comparison]

The supplied aggregation example uses two million slot-ms and the window example sixty million, a thirty-fold work ratio for the assumed equal one-TiB inputs. Their standard on-demand gross charge can both be $6.25; compute equivalents are not actual per-query reservation invoices.

Under on-demand pricing, both queries can have identical analysis charges.

Under capacity pricing, Query B consumes significantly more of the available capacity, potentially increasing contention, autoscaling and overall expenditure.

### 5.2 What causes higher compute consumption?

| Operation                     | Reason for higher compute requirements                |
| ----------------------------- | ----------------------------------------------------- |
| Large joins                   | Hash table construction and distributed data exchange |
| Many-to-many joins            | Intermediate data explosion                           |
| High-cardinality aggregations | Larger aggregation state                              |
| Window functions              | Partitioning, sorting and state management            |
| Global `ORDER BY`             | Distributed sorting and merging                       |
| `COUNT(DISTINCT)`             | Maintaining distinct values                           |
| Regular expressions           | Expensive per-record evaluation                       |
| JSON parsing                  | Repeated parsing and extraction                       |
| User-defined functions        | Additional computation                                |
| Skewed join keys              | Uneven processing and straggling tasks                |
| Shuffle spilling              | Additional I/O for intermediate data                  |
| Repeated transformations      | Potentially redundant processing                      |

### 5.3 How does this influence query optimization?

Under on-demand pricing, the primary direct cost optimization objective is to reduce billed bytes.

Under capacity-based pricing, optimization should additionally focus on reducing computational complexity, slot consumption, shuffle volume, contention and execution time.

An engineer should optimize both metrics regardless of the pricing model, because unnecessary computation can affect application SLAs and other concurrent workloads.

## 6. How do you monitor bytes processed and slot consumption?

BigQuery provides `INFORMATION_SCHEMA.JOBS` and related metadata views for examining query execution statistics.

### 6.1 Analyze individual queries

```sql
SELECT
    project_id,
    job_id,
    user_email,
    reservation_id,
    edition,
    creation_time,
    start_time,
    end_time,

    ROUND(
        total_bytes_processed / POW(1024, 4),
        4
    ) AS tib_processed,

    ROUND(
        total_bytes_billed / POW(1024, 4),
        4
    ) AS tib_billed,

    total_slot_ms,
    total_slot_ms IS NULL AS slot_usage_unknown,
    total_bytes_billed IS NULL AS billed_bytes_unknown,

    ROUND(
        total_slot_ms / 3600000,
        4
    ) AS slot_hours,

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

    TIMESTAMP_DIFF(
        end_time,
        start_time,
        SECOND
    ) AS execution_seconds,

    cache_hit

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 7 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND error_result IS NULL
AND COALESCE(statement_type, '') != 'SCRIPT'

ORDER BY total_slot_ms DESC;
```

This query helps identify the most computationally expensive jobs in a project.

The `SCRIPT` parent jobs are excluded to avoid counting consumption already reported by their child jobs. The metadata region must match the relevant BigQuery job location.

### 6.2 Identify expensive users and workloads

```sql
SELECT
    user_email,

    COUNT(*) AS query_count,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_byte_jobs,
    COUNTIF(total_slot_ms IS NULL) AS unknown_slot_jobs,

    ROUND(
        SUM(total_bytes_billed)
        / POW(1024, 4),
        2
    ) AS known_tib_billed,

    ROUND(
        SUM(total_slot_ms) / 3600000,
        2
    ) AS known_slot_hours,

    ROUND(
        SUM(total_bytes_billed)
        / POW(1024, 4) * 6.25,
        2
    ) AS estimated_known_standard_analysis_cost_usd

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 30 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND error_result IS NULL
AND reservation_id IS NULL
AND COALESCE(statement_type, '') != 'SCRIPT'

GROUP BY user_email

ORDER BY estimated_known_standard_analysis_cost_usd DESC;
```

Example output:

| User        | Queries | TiB billed | Slot-hours | Estimated cost |
| ----------- | ------- | ---------- | ---------- | -------------- |
| ETL service | 2,500   | 800        | 12,000     | $5,000         |
| BI service  | 15,000  | 400        | 4,000      | $2,500         |
| Analyst A   | 350     | 150        | 800        | $937.50        |
| Analyst B   | 200     | 50         | 300        | $312.50        |

The revised principal report preserves unknown metric counts and sums known values rather than turning missing billed bytes into zero. It includes completed successful non-SCRIPT query jobs; operational failure reporting needs its own cohort. A null reservation ID is only a candidate on-demand classification, so reconcile edition/assignment and billing SKUs. The sample costs are gross standard-analysis estimates, excluding allowances, discounts, special SKUs and adjustments.

### 6.3 Important monitoring sources

| Source                                     | Purpose                                              |
| ------------------------------------------ | ---------------------------------------------------- |
| `INFORMATION_SCHEMA.JOBS`                  | Individual job statistics                            |
| `INFORMATION_SCHEMA.JOBS_TIMELINE`         | Per-second job resource consumption                  |
| `INFORMATION_SCHEMA.RESERVATIONS_TIMELINE` | Reservation capacity history                         |
| Cloud Monitoring                           | Slot utilization, performance and operational alerts |
| BigQuery administrative resource charts    | Workload and capacity visualization                  |
| BigQuery slot recommender                  | Capacity planning and optimization                   |
| Cloud Billing export                       | Actual billed charges and cost attribution           |

For actual financial reporting, I would use Cloud Billing export rather than relying exclusively on job-level estimates.

[data-warehouse-diagram:bq-pricing-monitoring]

## 7. Which pricing model would you choose for predictable workloads?

For sustained, high-utilization and predictable production workloads, I would generally choose **capacity-based pricing**, particularly Enterprise edition.

However, predictability alone is insufficient. A predictable workload that processes only a few TiB every month could still be cheaper under on-demand pricing.

### 7.1 Example: Enterprise data platform

Suppose an enterprise runs a platform with the following daily processing patterns:

| Workload            | Daily billed data under on-demand |
| ------------------- | --------------------------------- |
| ETL transformations | 100 TiB                           |
| BI dashboards       | 50 TiB                            |
| Financial reporting | 25 TiB                            |
| Data science        | 25 TiB                            |
| Total               | 200 TiB                           |

Monthly processing:

\**200 TiB/day × thirty days = 6,000 TiB.**

Monthly on-demand compute cost, before the free allowance:

\**6,000 TiB × $6.25/TiB = $37,500 before allowance.**

Suppose workload benchmarking establishes that 500 Enterprise baseline slots can support the required workload and SLA.

Monthly capacity cost:

\**500 slots × 720 hours × $0.06 = $21,600.**

[data-warehouse-diagram:bq-pricing-pricing-choice]

For two hundred TiB/day and thirty days, the gross standard-analysis model is $37,500. Five hundred sufficient baseline slots with no extra scaling at the assumed six-cent rate gives $21,600. The pre-allowance difference is $15,900 (42.4%); equivalent workload performance must be validated.

A longer-term capacity commitment may provide additional discounts if the organization has stable demand.

### 7.2 How do you calculate the break-even point?

The simplified break-even point is:

\**Break-even billed TiB = monthly capacity cost / standard on-demand price per TiB.**

For 500 Enterprise baseline slots:

\**$21,600 / $6.25 = 3,456 billed TiB/month.**

Before free allowance, that is 115.2 TiB/day in the thirty-day model. With a fully available one-TiB monthly allowance, solving the same simplified equation gives 3,457 total TiB/month (about 115.2333/day). Do not subtract an allowance separately for every project.

Above this volume, capacity pricing could be more economical, provided that the configured slots can handle the workload without requiring significant additional scaling.

[data-warehouse-diagram:bq-pricing-break-even]

[data-warehouse-diagram:bq-pricing-allowance]

The source calculator example uses two hundred TiB/day, Enterprise five hundred baseline slots, zero extra scaling (so the stated four-hour potential scaling window contributes nothing), thirty days and a fully available one-TiB account allowance. At the reference rates, on-demand is $37,493.75 versus capacity $21,600, a $15,893.75 difference. Standard has no baseline option in the documented edition matrix; this particular baseline illustration is Enterprise, not a valid five-hundred-baseline Standard configuration. Storage, ingestion, commitments and other charges are excluded.

### 7.3 Production implementation steps

Before migrating a production platform to capacity pricing, I would:

1. Collect 30–90 days of historical query statistics.
2. Calculate daily and monthly billed data volumes.
3. Analyze average, peak, P95 and P99 slot utilization.
4. Identify workload concurrency and business-critical SLAs.
5. Use the BigQuery slot recommender to evaluate capacity requirements.
6. Configure an initial pay-as-you-go reservation.
7. Benchmark representative production workloads.
8. Configure baseline capacity for sustained demand.
9. Configure autoscaling for peak demand.
10. Purchase long-term commitments only after validating stable utilization.

The objective is to avoid both overprovisioning and underprovisioning.

## 8. Which model would you choose for infrequent ad hoc analytics?

For infrequent ad hoc analytical queries, I would generally choose **on-demand pricing**.

Suppose a team of analysts runs the following queries every month:

| Parameter                 | Value     |
| ------------------------- | --------- |
| Number of queries         | 100       |
| Average data per query    | 50 GiB    |
| Monthly processing        | 5,000 GiB |
| Monthly processing in TiB | 4.88 TiB  |

Gross monthly on-demand cost:

\**4.8828125 TiB × $6.25 ≈ $30.52 gross.**

Assuming the full monthly free allowance remains available:

\**(4.8828125 − one available TiB) × $6.25 ≈ $24.27.**

Compare this with 100 Enterprise baseline slots:

\**100 baseline slots × 720 hours × $0.06 = $4,320.**

The baseline capacity would be significantly underutilized.

However, a zero-baseline autoscaling reservation could also be economical for certain intermittent, scan-heavy workloads. Therefore, ad hoc execution does not automatically mean on-demand is always cheaper.

[data-warehouse-diagram:bq-pricing-adhoc]

### How would I prevent expensive ad hoc queries?

BigQuery allows users to configure maximum bytes billed for individual on-demand queries.

```python
from google.cloud import bigquery

client = bigquery.Client(project="analytics-prod")
job_config = bigquery.QueryJobConfig(maximum_bytes_billed=100 * 1024 ** 3)
query = """
SELECT customer_id, SUM(amount)
FROM finance.transactions
WHERE transaction_date >= DATE '2026-12-01'
  AND transaction_date < DATE '2026-12-08'
GROUP BY customer_id
"""
job = client.query(query, job_config=job_config, location="US")
results = job.result()
```

This configuration sets a maximum billing threshold of 100 GiB.

If the pre-execution billing estimate exceeds the threshold, BigQuery rejects the query instead of executing it.

Other production controls include project-level and user-level query quotas, mandatory partition filters, IAM restrictions, cost attribution using labels and Cloud Billing alerts.

Note that billing budget alerts are notifications, not automatic hard spending limits.

[data-warehouse-diagram:bq-pricing-guardrail]

## 9. Can an organization use both pricing models simultaneously?

Yes. This is often an effective enterprise architecture.

An organization does not need to select a single pricing model for its entire BigQuery environment.

Projects assigned to applicable reservations use capacity-based compute for those workloads. Projects without applicable reservation assignments generally default to on-demand compute.

[data-warehouse-diagram:bq-pricing-hybrid]

Production ETL, BI and Finance projects can use applicable reservations, while reviewed development, sandbox and experiments can use an on-demand route. They query shared governed datasets whose storage is independently billed.

### Example workload configuration

| Workload                      | Pricing model                                   | Reason                              |
| ----------------------------- | ----------------------------------------------- | ----------------------------------- |
| Production ELT                | Enterprise capacity                             | Sustained processing                |
| CDC background processing     | Enterprise capacity with appropriate assignment | Freshness requirements              |
| Production BI                 | Enterprise capacity                             | Concurrency and performance control |
| Financial regulatory platform | Enterprise Plus, where required                 | Compliance and recovery             |
| Development                   | On-demand                                       | Intermittent execution              |
| Analyst sandbox               | On-demand                                       | Low utilization                     |
| Monthly bulk processing       | Autoscaling capacity or on-demand               | Compare actual workload economics   |
| Proof of concept              | On-demand                                       | No upfront capacity planning        |

A particularly important architectural detail is that query compute pricing is normally determined by the executing job's project and reservation assignment, not simply by which project owns the underlying table.

## 10. How does BigQuery storage pricing work?

Storage is billed independently of the compute pricing model.

Even if no queries are executed, an organization continues paying for stored data beyond applicable free allowances.

### 10.1 Active versus long-term storage

| Storage category  | Description                                                        |
| ----------------- | ------------------------------------------------------------------ |
| Active storage    | Tables or partitions modified within the preceding 90 days         |
| Long-term storage | Tables or partitions not modified for at least 90 consecutive days |

Use the applicable long-term rate for the location and logical/physical billing model rather than assuming a universal fifty-percent discount. The published Iowa logical and physical rate ratios differ. Eligible long-term data retains normal query availability and performance. [Storage rates and eligibility](https://cloud.google.com/bigquery/pricing#storage).

For partitioned tables, the 90-day modification period is evaluated independently for each partition.

This is useful for historical transaction tables, where recent partitions are frequently modified but older partitions remain immutable.

[data-warehouse-diagram:bq-pricing-storage-lifecycle]

### 10.2 Logical versus physical storage billing

BigQuery also supports different storage billing models.

| Logical storage billing              | Physical storage billing                                       |
| ------------------------------------ | -------------------------------------------------------------- |
| Based on uncompressed logical bytes  | Based on compressed physical bytes                             |
| Less dependent on compression ratios | Can benefit highly compressible datasets                       |
| Time travel storage included         | Time travel and fail-safe storage can incur additional charges |
| Simpler for some workloads           | Requires analysis of storage composition                       |

Suppose a table contains 100 TiB of logical data but only occupies 20 TiB of compressed physical storage.

Physical storage billing may be cheaper if the compression savings outweigh the different per-unit rates and additional time travel storage charges.

However, choosing physical storage billing does not mean that ordinary on-demand queries are billed using compressed physical bytes.

**Storage billing and query compute billing remain separate decisions.**

[data-warehouse-diagram:bq-pricing-storage-model]

## 11. How would you optimize BigQuery costs in production?

| Optimization                | On-demand benefit                          | Capacity-based benefit           |
| --------------------------- | ------------------------------------------ | -------------------------------- |
| Partition pruning           | Reduces billed bytes                       | Reduces scan work                |
| Clustering                  | Reduces billed bytes                       | Reduces scan work                |
| Column pruning              | Reduces billed bytes                       | Reduces compute demand           |
| Pre-aggregation             | Reduces repeated scans                     | Reduces repeated computation     |
| Materialized views          | Reduces eligible query processing          | Reduces slot consumption         |
| Query result caching        | Avoids repeated query charges              | Avoids repeated computation      |
| Optimized joins             | Can reduce processed data                  | Reduces shuffle and compute      |
| Incremental transformations | Avoids repeated full scans                 | Reduces compute requirements     |
| Approximate aggregations    | May leave billed bytes unchanged           | Reduces computational complexity |
| Fixing data skew            | May leave billed bytes unchanged           | Improves parallel efficiency     |
| Slot autoscaling            | Not applicable as a configured reservation | Matches capacity to demand       |
| Capacity commitments        | Not applicable                             | Reduces eligible capacity rates  |
| Idle capacity sharing       | Not applicable                             | Improves overall utilization     |
| Maximum bytes billed        | Prevents excessive query charges           | Not a capacity spending cap      |

One subtle point is that optimizing a query under capacity pricing does not necessarily reduce the immediate monthly bill if the organization continues paying for the same baseline capacity.

However, the optimization frees capacity for other workloads and may allow the organization to reduce its baseline allocation, autoscaling consumption or future commitments.

[data-warehouse-diagram:bq-pricing-optimization]

## 12. Common interview traps

| Question                                                                    | Correct answer                                                                                   |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Does BigQuery charge based on query execution time under on-demand pricing? | No. Ordinary SQL analysis charges are based on billed bytes.                                     |
| Does `LIMIT 10` always reduce query cost?                                   | No.                                                                                              |
| Is one BigQuery slot equivalent to one physical CPU core?                   | No.                                                                                              |
| Are slot milliseconds available for on-demand queries?                      | Yes.                                                                                             |
| Does capacity pricing mean unlimited concurrent queries?                    | No. Capacity and concurrency limits still apply.                                                 |
| Are two queries scanning the same data equally expensive?                   | Their ordinary on-demand charges may be equal, but their computational requirements can differ.  |
| Does unused baseline capacity incur charges?                                | Yes.                                                                                             |
| Is actual slot consumption always equal to billed slot capacity?            | No.                                                                                              |
| Does Enterprise Plus automatically make every query faster?                 | No. Performance depends on workload, execution plan, available capacity and applicable features. |
| Is BigQuery storage included in capacity pricing?                           | No.                                                                                              |
| Can different projects use different pricing models?                        | Yes.                                                                                             |
| Is capacity-based pricing always cheaper for large datasets?                | No. Query frequency, complexity and utilization determine the economics.                         |
| Does a dry run accurately estimate slot consumption?                        | No.                                                                                              |
| Are budget alerts hard spending limits?                                     | No.                                                                                              |

The sample rates, scan volumes, capacity allocations, comparisons and job outputs are illustrative reference arithmetic unless stated as documented service behavior. Local checks do not price a live account, enforce IAM/reservations, reproduce an invoice or establish that five hundred slots meet the workload SLA.

## 13. Final interview-ready answer

BigQuery separates compute from storage and provides two primary compute pricing models: on-demand and capacity-based pricing.

Under on-demand pricing, customers pay according to the logical data volume billed for their queries. This model is suitable for intermittent analytics, development environments and workloads with relatively low data processing requirements.

Under capacity-based pricing, customers pay for allocated computational capacity measured in slot-hours. BigQuery provides Standard, Enterprise and Enterprise Plus editions with different capabilities related to workload management, autoscaling, analytical features, compliance and disaster recovery.

BigQuery exposes metrics such as `total_bytes_processed`, `total_bytes_billed` and `total_slot_ms`. Bytes processed represent input data volume, whereas slot milliseconds represent cumulative computational work.

Two queries scanning identical data can have different compute requirements because joins, sorting, window functions, shuffle operations and aggregation complexity influence computational consumption independently of scan volume.

For sustained and predictable high-utilization enterprise workloads, I would generally choose Enterprise capacity pricing with appropriately sized baseline capacity, autoscaling and, where justified, longer-term commitments.

For infrequent ad hoc workloads, I would generally choose on-demand pricing with maximum bytes billed thresholds, query quotas and optimized table designs.

In a large enterprise, I would often implement a hybrid pricing strategy, assigning production workloads to reservations while keeping exploratory and development workloads on-demand.

**The fundamental principle is to select the pricing model based on workload characteristics, computational complexity, concurrency, utilization and SLAs—not merely the total volume of stored data.**

### Official documentation

- [BigQuery pricing](https://cloud.google.com/bigquery/pricing)
- [BigQuery editions](https://docs.cloud.google.com/bigquery/docs/editions-intro)
- [Understanding BigQuery slots](https://docs.cloud.google.com/bigquery/docs/slots)
- [BigQuery workload management](https://docs.cloud.google.com/bigquery/docs/reservations-intro)
- [Estimate and control BigQuery costs](https://docs.cloud.google.com/bigquery/docs/best-practices-costs)
- [BigQuery job metadata](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs)
