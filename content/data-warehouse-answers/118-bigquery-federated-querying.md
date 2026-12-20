# How does federated querying work in BigQuery?

## 1. What is federated querying in BigQuery?

Federated querying is a capability that allows BigQuery to query data residing in external databases without first ingesting, replicating, or permanently storing that data in BigQuery.

Traditionally, a data warehouse requires an ETL or ELT pipeline to move data from operational databases into analytical storage before running queries. Federation removes that prerequisite by retrieving data from the source database at query execution time.

BigQuery can also combine the results retrieved from an external database with data already stored in native BigQuery tables.

### Supported data sources

| Data source                   | Support   |
| ----------------------------- | --------- |
| Cloud SQL for PostgreSQL      | Supported |
| Cloud SQL for MySQL           | Supported |
| AlloyDB for PostgreSQL        | Supported |
| Google Cloud Spanner          | Supported |
| External PostgreSQL databases | Preview   |
| External MySQL databases      | Preview   |
| Oracle databases              | Preview   |
| SAP Datasphere                | Preview   |

Cloud SQL, AlloyDB and Spanner use their dedicated connectors; external PostgreSQL/MySQL, Oracle and SAP Datasphere are separately documented preview integrations with their own deployment, network and support constraints. Validate the connector actually selected. [Supported federation sources](https://docs.cloud.google.com/bigquery/docs/federated-queries-intro).

### Architecture of federated querying

[data-warehouse-diagram:bq-federation-architecture]

### How it works internally

1. A user submits a SQL query to BigQuery containing the `EXTERNAL_QUERY()` function.
2. BigQuery parses the query and prepares an execution plan.
3. BigQuery uses the Connection API and a configured connection resource to authenticate with the external database.
4. The remote SQL statement is submitted to the external database.
5. The external database parses, optimizes, and executes the statement using its own query engine.
6. The resulting rows are transferred to BigQuery over the network.
7. External data types are converted into corresponding GoogleSQL data types.
8. BigQuery represents the returned result as a temporary table-like relation.
9. BigQuery performs any remaining joins, aggregations, transformations, and sorting.
10. The final query result is returned to the consumer.

The important distinction is that **both the external database and BigQuery participate in query execution**.

BigQuery does not directly read PostgreSQL's underlying database storage files. PostgreSQL executes the remote SQL and returns the requested data.

## 2. How is federated querying different from external table querying?

Both approaches allow BigQuery to access data without loading it into native BigQuery storage. However, their execution mechanisms are fundamentally different.

**External table querying**

BigQuery reads external files and executes analytical operations.

**Federated querying**

The remote database executes SQL and returns a result set.

### A. External table querying

Suppose sales data is stored as Parquet files in Google Cloud Storage.

Create an external table:

```sql
CREATE EXTERNAL TABLE `analytics.external_sales`
OPTIONS (
    format = 'PARQUET',
    uris = ['gs://company-data/sales/*.parquet']
);
```

Query the external table:

```sql
SELECT
    region,
    SUM(sales_amount) AS total_sales
FROM `analytics.external_sales`
GROUP BY region;
```

BigQuery reads the relevant external files, performs applicable file and column pruning, processes the records, and calculates the aggregation.

Google Cloud Storage does not execute the SQL aggregation itself.

[data-warehouse-diagram:bq-federation-file-vs-database]

### B. Federated querying

Suppose the sales data resides in a PostgreSQL database.

```sql
SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        region,
        SUM(sales_amount) AS total_sales
    FROM sales
    GROUP BY region
    '''
);
```

Here, PostgreSQL executes the aggregation. Only the aggregated results are transferred to BigQuery.

### Detailed comparison

| Feature                    | External table                                     | Federated query                                   |
| -------------------------- | -------------------------------------------------- | ------------------------------------------------- |
| Typical source             | GCS, Bigtable, Google Drive                        | Cloud SQL, AlloyDB, Spanner                       |
| Data storage               | External files or datastore                        | Operational database                              |
| SQL execution              | Primarily BigQuery                                 | Source database and BigQuery                      |
| Query interface            | Standard table reference                           | `EXTERNAL_QUERY()`                                |
| SQL dialect                | GoogleSQL                                          | Source SQL and GoogleSQL                          |
| Optimization               | File, partition and column pruning where supported | SQL pushdown and source query optimization        |
| Source database indexes    | Generally not applicable to file-based tables      | Can be utilized                                   |
| Source compute utilization | Generally limited for object storage               | Potentially significant                           |
| Network transfer           | External data needed for processing                | Remote query results                              |
| Metadata                   | External table definition                          | Remote database schema and returned result schema |
| Permanent ingestion        | Not required                                       | Not required                                      |
| Typical use case           | Data lake analytics                                | Live operational analytics                        |

This comparison describes conventional database federation versus file-based external tables. Some integrations, such as Spanner external datasets, also offer table-style access backed by an external database.

## 3. How would you query an operational database without ingesting its data?

Consider an e-commerce platform with the following architecture:

- **Cloud SQL PostgreSQL:** Customers, orders, payments and order status.
- **BigQuery:** Historical transactions, customer behavior and analytical reports.
- **Business requirement:** Combine historical customer spending with the latest order status.

Instead of replicating the operational orders table, use a selective federated read. In the monetary teaching examples, sales, orders, balances and historical transactions must already be expressed in one agreed reporting currency (for example INR) under the same amount definition. For multi-currency sources, select/filter an approved currency or carry currency through every aggregation and join; never sum or rank unlike currencies. Customer IDs are assumed unique in the customer source and consistent across systems.

### Step 1: Enable the required APIs

```bash
gcloud services enable \
    bigquery.googleapis.com \
    bigqueryconnection.googleapis.com \
    sqladmin.googleapis.com
```

The BigQuery Connection API manages connections between BigQuery and external systems.

### Step 2: Create a read-only database user

Execute the following statements in PostgreSQL:

```sql
CREATE ROLE bq_reader
WITH LOGIN PASSWORD '<secure-password>';

GRANT CONNECT ON DATABASE ecommerce
TO bq_reader;

GRANT USAGE ON SCHEMA public
TO bq_reader;

GRANT SELECT ON TABLE public.orders
TO bq_reader;

GRANT SELECT ON TABLE public.customers
TO bq_reader;
```

You can also configure a statement timeout:

```sql
ALTER ROLE bq_reader
SET statement_timeout = '30s';
```

This helps prevent excessively expensive remote queries from running indefinitely.

[data-warehouse-diagram:bq-federation-source-controls]

Use managed credentials rather than inserting a real password into shared scripts or logs. Review effective PostgreSQL privileges, inherited roles, PUBLIC grants and callable functions as well as the explicit SELECT grants. Expose only required tables/columns or read-only source views. A statement timeout bounds one statement; it is not a concurrency or spend budget.

### Step 3: Create a BigQuery connection

Navigate to:

**Google Cloud Console → BigQuery → Add data → Databases → Cloud SQL Federation**

Configure the connection with the following illustrative values:

| Parameter          | Value                                   |
| ------------------ | --------------------------------------- |
| Connection ID      | `postgres_conn`                         |
| Connection type    | Cloud SQL PostgreSQL                    |
| Location           | `us-central1`                           |
| Cloud SQL instance | `my-project:us-central1:orders-replica` |
| Database           | `ecommerce`                             |
| Username           | `bq_reader`                             |
| Password           | Secure database password                |

BigQuery securely manages the connection credentials, so analysts do not need to include database usernames and passwords in their SQL statements.

For a private Cloud SQL instance, configure private connectivity and enable the private path for supported Google Cloud services.

### Step 4: Configure IAM permissions

There are three distinct authorization layers.

| Identity                          | Required access                                             |
| --------------------------------- | ----------------------------------------------------------- |
| Connection administrator          | `roles/bigquery.connectionAdmin`                            |
| BigQuery Connection service agent | `roles/cloudsql.client`                                     |
| Analyst or application            | `roles/bigquery.connectionUser`                             |
| Query execution identity          | `bigquery.jobs.create`, typically through BigQuery Job User |
| PostgreSQL database user          | Appropriate `SELECT` permissions                            |

The BigQuery Connection service agent generally has an identity similar to:

```text
service-PROJECT_NUMBER@gcp-sa-bigqueryconnection.iam.gserviceaccount.com
```

The Cloud SQL Client IAM role permits connection to the instance. Database-level privileges separately determine which data can be queried.

[data-warehouse-diagram:bq-federation-authorization]

### Step 5: Execute a federated query

```sql
SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        order_id,
        customer_id,
        order_status,
        order_amount
    FROM public.orders
    WHERE order_status = 'PENDING'
    '''
);
```

Here, PostgreSQL executes the inner query, and BigQuery receives its result.

[data-warehouse-diagram:bq-federation-dialects]

Notice that:

- The inner query uses PostgreSQL SQL syntax.
- The outer query uses BigQuery GoogleSQL syntax.
- No permanent native BigQuery table is created.
- No scheduled ingestion pipeline is required.

### Step 6: Join operational data with BigQuery data

Suppose BigQuery contains historical transactions:

```text
analytics.transaction_fact
```

And PostgreSQL contains current pending orders.

```sql
WITH historical_spending AS (
    SELECT
        customer_id,
        SUM(transaction_amount) AS lifetime_spending,
        COUNTIF(transaction_amount IS NULL) AS historical_missing_amounts
    FROM `my-project.analytics.transaction_fact`
    GROUP BY customer_id
),

pending_orders AS (
    SELECT *
    FROM EXTERNAL_QUERY(
        'projects/my-project/locations/us-central1/connections/postgres_conn',
        '''
        SELECT
            customer_id,
            COUNT(*) AS pending_order_count,
            SUM(order_amount) AS pending_order_amount,
            COUNT(*) FILTER (WHERE order_amount IS NULL) AS pending_missing_amounts
        FROM public.orders
        WHERE order_status = 'PENDING'
        GROUP BY customer_id
        '''
    )
)

SELECT
    h.customer_id,
    h.lifetime_spending,
    h.historical_missing_amounts,
    COALESCE(p.pending_order_count, 0) AS pending_orders,
    CASE WHEN p.pending_order_count IS NULL THEN 0
         ELSE p.pending_order_amount END AS pending_amount,
    COALESCE(p.pending_missing_amounts, 0) AS pending_missing_amounts
FROM historical_spending h
LEFT JOIN pending_orders p
    ON h.customer_id = p.customer_id;
```

The LEFT JOIN is deliberately historical-customer-led: customers with only pending orders and no historical fact rows are excluded. Use a reviewed customer spine or FULL OUTER JOIN if those customers belong in the report. The revised query distinguishes no pending orders from pending rows with unknown amounts and exposes null-amount counts; reconcile those flags before using the totals.

### Where does each operation execute?

| Operation                     | Execution location |
| ----------------------------- | ------------------ |
| Scan historical transactions  | BigQuery           |
| Aggregate historical spending | BigQuery           |
| Scan operational orders       | PostgreSQL         |
| Filter pending orders         | PostgreSQL         |
| Aggregate pending orders      | PostgreSQL         |
| Transfer aggregated results   | Network            |
| Join both datasets            | BigQuery           |
| Final projection              | BigQuery           |

This is particularly useful when most of the analytical data is already in BigQuery, but a small amount of live operational information is required.

[data-warehouse-diagram:bq-federation-hybrid-join]

### Step 7: Expose the query through a reusable view

```sql
CREATE OR REPLACE VIEW
`my-project.analytics.current_pending_orders` AS

SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        order_id,
        customer_id,
        order_amount
    FROM public.orders
    WHERE order_status = 'PENDING'
    '''
);
```

Consumers can then execute:

```sql
SELECT *
FROM `my-project.analytics.current_pending_orders`;
```

This simplifies the interface, but it does not materialize the results. Queries against the view can still trigger queries against PostgreSQL.

Configure the supported view and connection authorization path before exposing it. A view does not automatically remove connection requirements or restrict a user who can submit arbitrary remote SQL with broader connection/database privileges. Treat a shared database login as a shared remote identity; it does not become the individual analyst SESSION_USER. [Cloud SQL federation setup](https://docs.cloud.google.com/bigquery/docs/cloud-sql-federated-queries).

## 4. Which operations can be pushed down to the source?

### 4.1 What is query pushdown?

Query pushdown is an optimization technique in which operations are delegated to the external database instead of transferring unnecessary data into BigQuery.

There are two important categories:

- **Automatic pushdown:** BigQuery rewrites eligible queries and delegates supported operations.
- **Explicit remote execution:** The developer writes operations directly inside the SQL passed to `EXTERNAL_QUERY()`.

These are not the same thing.

[data-warehouse-diagram:bq-federation-pushdown]

### Supported operations

| Operation                                          | Automatic pushdown with `EXTERNAL_QUERY()` | Explicit remote SQL    |
| -------------------------------------------------- | ------------------------------------------ | ---------------------- |
| Column projection                                  | Yes                                        | Yes                    |
| Predicate filtering                                | Yes                                        | Yes                    |
| Supported arithmetic in predicates                 | Conditional                                | Yes                    |
| `GROUP BY`                                         | No                                         | Yes                    |
| `SUM`, `COUNT`, `AVG`                              | No                                         | Yes                    |
| `ORDER BY`                                         | No                                         | Yes\*                  |
| `LIMIT`                                            | No                                         | Yes                    |
| Joins between remote tables                        | No                                         | Yes                    |
| Window functions                                   | No                                         | If supported by source |
| Join between native BigQuery and PostgreSQL tables | No                                         | No                     |

\*Remote sorting can determine which records are selected by a remote `LIMIT`, but it does not guarantee the ordering of the final BigQuery result.

For eligible SELECT * FROM T remote query shapes, EXTERNAL_QUERY automatic pushdown supports column pruning and filters for Cloud SQL, AlloyDB and Spanner; it does not automatically push joins, aggregates, ordering or limits. Remote SQL explicitly placed inside the function executes at the source. Spanner external datasets have a different pushdown feature set. [Pushdown rules and restrictions](https://docs.cloud.google.com/bigquery/docs/federated-queries-intro#sql_pushdowns).

### 4.2 Column projection pushdown

Consider a PostgreSQL table with 100 columns and 100 million records.

An analyst needs only three columns.

```sql
SELECT
    customer_id,
    order_status,
    order_amount
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    'SELECT * FROM public.orders'
);
```

For an eligible query, BigQuery can rewrite the remote statement to request only the necessary columns.

Conceptually:

```sql
SELECT
    customer_id,
    order_status,
    order_amount
FROM public.orders;
```

However, for predictable performance, explicitly select the required columns.

```sql
SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        customer_id,
        order_status,
        order_amount
    FROM public.orders
    '''
);
```

Benefits include lower network utilization, smaller temporary results, reduced BigQuery processing and potentially lower query costs.

For row-oriented databases, projecting fewer columns does not necessarily reduce physical disk reads proportionally. Its most predictable benefit is reducing the volume of returned data.

[data-warehouse-diagram:bq-federation-projection]

### 4.3 Predicate pushdown

Consider the following query:

```sql
SELECT
    order_id,
    order_amount
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    'SELECT * FROM public.orders'
)
WHERE order_status = 'COMPLETED';
```

If eligible for automatic pushdown, BigQuery can delegate the filtering operation to PostgreSQL.

A more predictable implementation is:

```sql
SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        order_id,
        order_amount
    FROM public.orders
    WHERE order_status = 'COMPLETED'
    '''
);
```

Supported automatic filter operations commonly include comparisons, logical operators, `IN`, `BETWEEN` and `IS NULL`, subject to connector and data-type restrictions.

### Impact of predicate and projection pushdown

Assume a source table contains:

- 100 million records.
- Average full record size of 1,000 bytes.
- A filter that selects 1% of records.
- Required columns totaling 100 bytes per record.

[data-warehouse-diagram:bq-federation-transfer-reduction]

For the stated hundred-million-row example, decimal volumes before compression/overhead are 100 GB without either optimization, 10 GB with projection, 1 GB with filtering, and 100 MB with both. That is 99.9% less returned data, or a thousand-fold smaller result; it is not a measured runtime or billing reduction.

This is why pushdown is one of the most important performance optimization techniques in federated query systems.

### 4.4 Aggregation pushdown

Consider this query:

```sql
SELECT
    customer_id,
    SUM(order_amount) AS total_amount
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    'SELECT customer_id, order_amount FROM public.orders'
)
GROUP BY customer_id;
```

BigQuery receives the individual orders and performs the aggregation.

A better approach, when the source can safely handle the computation, is:

```sql
SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        customer_id,
        SUM(order_amount) AS total_amount
    FROM public.orders
    GROUP BY customer_id
    '''
);
```

Now PostgreSQL performs the aggregation before transferring results.

Suppose there are 100 million orders belonging to 100,000 customers.

| Metric                               | Aggregation in BigQuery | Aggregation in PostgreSQL |
| ------------------------------------ | ----------------------- | ------------------------- |
| Source records potentially processed | 100 million             | 100 million               |
| Records transferred                  | 100 million             | 100,000                   |
| Aggregation execution                | BigQuery                | PostgreSQL                |
| Network row reduction                | None                    | 99.9%                     |
| Source CPU consumption               | Lower in general        | Potentially higher        |

The trade-off is important: you are reducing network and BigQuery processing by shifting computation to the operational database.

If the aggregation requires scanning billions of records, performing it in PostgreSQL may be worse for the overall system, even if the returned result is small.

[data-warehouse-diagram:bq-federation-aggregation]

### 4.5 Join pushdown

Suppose both `orders` and `customers` exist in PostgreSQL.

An inefficient implementation might retrieve both tables separately and join them in BigQuery.

```sql
WITH orders AS (
    SELECT *
    FROM EXTERNAL_QUERY(
        'projects/my-project/locations/us-central1/connections/postgres_conn',
        'SELECT order_id, customer_id, order_amount FROM public.orders'
    )
),

customers AS (
    SELECT *
    FROM EXTERNAL_QUERY(
        'projects/my-project/locations/us-central1/connections/postgres_conn',
        'SELECT customer_id, country FROM public.customers'
    )
)

SELECT
    o.order_id,
    o.order_amount,
    c.country
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id
WHERE c.country = 'India';
```

Instead, explicitly perform the join inside PostgreSQL.

```sql
SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        o.order_id,
        o.order_amount,
        c.country
    FROM public.orders o
    JOIN public.customers c
        ON o.customer_id = c.customer_id
    WHERE c.country = 'India'
    '''
);
```

PostgreSQL can leverage its indexes, statistics and join algorithms.

However, if one table resides in BigQuery and another resides in PostgreSQL, the join generally needs to happen in BigQuery after the necessary remote data has been retrieved.

[data-warehouse-diagram:bq-federation-join-placement]

### 4.6 LIMIT and ORDER BY pushdown

Suppose you want the 100 most expensive orders.

```sql
SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        order_id,
        customer_id,
        order_amount
    FROM public.orders
    ORDER BY order_amount DESC, order_id
    LIMIT 100
    '''
)
ORDER BY order_amount DESC, order_id;
```

PostgreSQL identifies the top 100 records, and only those records are transferred.

The outer `ORDER BY` is still required because BigQuery does not guarantee preservation of the remote result ordering.

Also, an outer `LIMIT 100` alone should not be relied upon to restrict remote execution or network transfer.

[data-warehouse-diagram:bq-federation-top-k]

### 4.7 How do you verify whether pushdown occurred?

Do not assume that the optimizer successfully delegated an operation.

Inspect both execution engines:

**BigQuery side:** Examine Execution Details, the execution graph, external query stages, transferred rows and applied pushdowns.

**PostgreSQL side:** Examine query logs, `pg_stat_statements`, Cloud SQL Query Insights and execution plans.

For example, run the corresponding remote SQL directly in PostgreSQL:

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT
    customer_id,
    SUM(order_amount)
FROM public.orders
WHERE order_status = 'COMPLETED'
GROUP BY customer_id;
```

Evaluate whether it uses an index scan, sequential scan, hash aggregation or disk-based operation.

Remember that `EXPLAIN ANALYZE` actually executes the query, so use it carefully against large production tables.

[data-warehouse-diagram:bq-federation-plans]

## 5. What are the performance limitations of federated querying?

Federated queries are generally slower and less predictable than querying native BigQuery storage because they introduce dependencies on external database computation and networking.

A useful conceptual latency model is:

**Conceptual total latency ≈ connection + source execution + transfer + remaining BigQuery execution.**

Some execution phases can overlap, but the model helps identify where latency originates.

### 5.1 Operational databases are not optimized for large analytical scans

PostgreSQL and MySQL are primarily designed to support transactional workloads such as:

- Creating orders.
- Updating account balances.
- Processing payments.
- Retrieving individual customer records.

BigQuery is designed for distributed analytical processing over large datasets.

Consider the difference:

| Workload                                  | PostgreSQL                     | BigQuery                          |
| ----------------------------------------- | ------------------------------ | --------------------------------- |
| Retrieve one customer by ID               | Excellent                      | Generally inefficient             |
| Update one order                          | Excellent                      | Not its primary purpose           |
| Aggregate 2 TB of historical transactions | Potentially expensive          | Well suited                       |
| Scan billions of records                  | Limited by database resources  | Distributed execution             |
| Serve hundreds of analytical dashboards   | Can affect operational traffic | Designed for analytical workloads |

A federated query does not automatically give PostgreSQL BigQuery's distributed compute capabilities.

### 5.2 Network transfer bottlenecks

Assume a remote query returns 100 GB of data.

[data-warehouse-diagram:bq-federation-network]

The teaching estimate uses 100 decimal GB and effective 500 Mbps: 800,000 megabits / 500 = 1,600 seconds, or about 26.67 minutes. It excludes source execution, serialization, connection overhead and BigQuery processing, and assumes no compression.

At an effective throughput of 500 Mbps, transferring 100 GB alone takes approximately 26.7 minutes.

Increasing BigQuery slots will not solve this network bottleneck.

### 5.3 Impact on operational database workloads

Consider a primary PostgreSQL database handling thousands of application transactions every second.

If analysts submit large federated queries, those queries can compete with production applications for:

| Resource               | Potential impact                                     |
| ---------------------- | ---------------------------------------------------- |
| CPU                    | Increased transaction latency                        |
| Memory                 | Buffer cache eviction                                |
| Disk I/O               | Slower transactional reads and writes                |
| Connections            | Connection exhaustion                                |
| Temporary disk         | Sort and aggregation spilling                        |
| Long-running snapshots | Delayed PostgreSQL cleanup and increased table bloat |
| Locks                  | Contention with certain schema operations            |

Even a read-only analytical query can negatively affect transactional performance.

### Recommended solution: Use a read replica

Google recommends using read replicas to isolate federated analytical workloads from primary production databases.

However, read replicas introduce additional infrastructure costs and replication lag.

Long-running queries on a PostgreSQL replica can also conflict with WAL replay, potentially causing query cancellations or contributing to replication delays, depending on configuration.

[data-warehouse-diagram:bq-federation-replica]

### 5.4 Limited distributed optimization

BigQuery has extensive control over native storage, partitioning, clustering, execution stages and distributed compute.

For federated querying, its control over the remote database is limited.

BigQuery cannot generally:

- Automatically resize PostgreSQL compute capacity.
- Create indexes on the operational database.
- Control PostgreSQL's buffer cache.
- Directly distribute one remote SQL statement across BigQuery workers.
- Guarantee automatic pushdown of arbitrary expressions.
- Push a native BigQuery-to-PostgreSQL join into PostgreSQL.

Therefore, BigQuery may have thousands of available slots while the remote database is still the bottleneck.

### 5.5 High query concurrency

Suppose 500 analysts access a dashboard that uses a federated view.

Each dashboard refresh may initiate remote database requests.

Even if one query performs well, hundreds of concurrent queries can overwhelm the source.

[data-warehouse-diagram:bq-federation-concurrency]

With five hundred users, four remote queries per refresh and a **one-minute** refresh interval, the average is 120,000 remote queries/hour, or about 33.3/second.

Assumes every refresh executes all remote queries, without application caching, query consolidation or request suppression.

At the default settings, the operational database could receive 120,000 additional analytical queries per hour.

Synchronized refreshes can also produce much higher instantaneous request rates than the average.

This is one of the strongest reasons to prefer CDC-based replication for enterprise BI platforms.

### 5.6 Regional and network restrictions

BigQuery federation requires compatible locations between the BigQuery query, connection and external database.

For Cloud SQL and AlloyDB:

| BigQuery location | Database location | Compatible |
| ----------------- | ----------------- | ---------- |
| `us-central1`     | `us-central1`     | Yes        |
| `us-central1`     | `us-east1`        | No         |
| `US`              | `us-central1`     | Yes        |
| `EU`              | `europe-west1`    | Yes        |
| `US`              | `europe-west1`    | No         |

Even where cross-region querying is supported, colocating resources generally provides better latency and simpler data governance.

[data-warehouse-diagram:bq-federation-location]

The BigQuery job and connection locations must match: a US multi-region job needs a US connection even when its compatible database is in us-central1. Recreate an incompatible single-region connection rather than assuming the example regional connection serves every multi-region query. Check connector-specific cross-region limits and transfer quotas.

Also consider:

- Data residency requirements.
- Private network connectivity.
- Regional availability.
- Network transfer charges where applicable.
- Disaster recovery architecture.

### 5.7 Data type compatibility

Source database data types must be mapped to BigQuery-compatible types.

| PostgreSQL type               | BigQuery type                |
| ----------------------------- | ---------------------------- |
| `INTEGER`                     | `INT64`                      |
| `BIGINT`                      | `INT64`                      |
| `VARCHAR`                     | `STRING`                     |
| `BOOLEAN`                     | `BOOL`                       |
| `DATE`                        | `DATE`                       |
| `TIMESTAMP WITHOUT TIME ZONE` | `DATETIME`                   |
| `TIMESTAMP WITH TIME ZONE`    | `TIMESTAMP`                  |
| `NUMERIC`                     | `NUMERIC` by default         |
| `UUID`                        | Requires explicit conversion |

For unsupported types, cast them in the remote query.

```sql
SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        customer_uuid::text AS customer_id,
        customer_name,
        account_balance
    FROM public.customers
    '''
);
```

For high-precision financial values, configure decimal mapping when appropriate:

```sql
SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    'SELECT account_balance FROM public.accounts',
    '{"default_type_for_decimal_columns":"bignumeric"}'
);
```

Production systems should explicitly validate numeric precision, timestamp semantics, string collations, null handling and schema changes.

[data-warehouse-diagram:bq-federation-types]

### 5.8 Cost estimation limitations

Federated query cost is influenced by multiple components.

| Cost component          | Description                                    |
| ----------------------- | ---------------------------------------------- |
| BigQuery compute        | On-demand processing or capacity consumption   |
| Source database compute | CPU, memory and disk utilization               |
| Read replica            | Additional operational database infrastructure |
| Networking              | Applicable data transfer charges               |
| Operational overhead    | Monitoring and performance management          |

Under BigQuery's on-demand model, the external portion is charged based on the data returned by the remote query. Under capacity-based pricing, BigQuery compute consumption is covered by the applicable capacity model.

A significant limitation is that BigQuery cannot reliably determine the remote result size before executing the query. Consequently, the `maximum_bytes_billed` control is not supported for federated queries.

Use source-side controls, restricted views, timeouts and workload isolation. A federated dry run may report a zero-byte lower bound; it is not a quote for the remote result or source work. [Cost and federation limitations](https://docs.cloud.google.com/bigquery/docs/federated-queries-intro), [dry-run limitations](https://docs.cloud.google.com/bigquery/docs/running-queries#dry-run).

### 5.9 Availability and failure dependency

A federated query depends on both systems being available.

Potential failures include invalid credentials, network interruptions, database failover, query timeout, connection exhaustion and incompatible schema changes.

A native BigQuery table replicated through CDC, on the other hand, can remain queryable during a temporary source outage, although its data becomes increasingly stale.

[data-warehouse-diagram:bq-federation-availability]

### 5.10 Data consistency limitations

[data-warehouse-diagram:bq-federation-consistency]

Federation provides access to the source's state at the time the remote statement executes, subject to its transaction isolation behavior and replica lag.

However, suppose a BigQuery query joins:

- A historical BigQuery table refreshed at 9:00 AM.
- A PostgreSQL table queried at 10:30 AM.
- Another remote database queried at 10:31 AM.

The combined result does not necessarily represent one globally consistent point in time.

This matters especially for:

- Financial reconciliation.
- Account balances.
- Regulatory reporting.
- Inventory reconciliation.
- Audit reporting.

Federation does not provide a distributed ACID snapshot across independent BigQuery and operational database systems.

For such requirements, use controlled snapshots, processing watermarks, reconciliation logic or versioned historical data.

## 6. When would you prefer CDC-based replication over federation?

CDC, or Change Data Capture, continuously captures inserts, updates and deletes from a source system and propagates them into a target system.

Instead of querying the operational database every time a report is generated, the analytical system maintains its own copy of the data.

### Architecture comparison

**Federated querying — query-time data movement**

**CDC — continuous data movement**

### 6.1 Federation vs CDC comparison

| Feature                              | Federation                       | CDC replication                               |
| ------------------------------------ | -------------------------------- | --------------------------------------------- |
| Data movement                        | During query execution           | Continuously as records change                |
| Initial ingestion                    | Not required                     | Usually required                              |
| BigQuery storage                     | No permanent copy required       | Native tables                                 |
| Data freshness                       | Source state at query time       | Depends on replication and apply lag          |
| Source workload                      | Increases with query demand      | Primarily change capture and initial backfill |
| Query latency                        | Less predictable                 | Generally more predictable                    |
| Large analytical scans               | Poor fit                         | Good fit                                      |
| High BI concurrency                  | Poor fit                         | Good fit                                      |
| Historical tracking                  | Not inherently supported         | Can be designed                               |
| Source outage                        | Queries may fail                 | Existing replicated data remains accessible   |
| BigQuery partitioning and clustering | Limited control over remote data | Supported                                     |
| Pipeline complexity                  | Lower initially                  | Higher                                        |
| Storage duplication                  | Not required                     | Required                                      |
| Best use case                        | Selective operational lookups    | Enterprise analytical workloads               |

### 6.2 Prefer CDC for large-scale analytical workloads

Suppose PostgreSQL contains 2 TB of transaction data.

The analytics team runs daily queries involving:

- Customer lifetime value.
- Transaction fraud analysis.
- Monthly revenue.
- Regional sales performance.
- Customer segmentation.
- Historical trend analysis.

These workloads require extensive scans, aggregations and joins.

Running them repeatedly against PostgreSQL through federation would place unnecessary load on the operational database.

Instead, implement:

[data-warehouse-diagram:bq-federation-cdc]

Datastream supports near-real-time replication into BigQuery and leverages BigQuery's native CDC capabilities to process data changes.

### 6.3 Prefer CDC for frequent and repetitive queries

Consider the following hypothetical workload:

- Operational database size: 2 TB.
- Daily changed data: 20 GB.
- Returned data per federated analytical query: 5 GB.
- Analytical queries per day: 1,000.

The volume transferred through federation is:

**1,000 queries × 5 GB = 5,000 GB/day (5 decimal TB/day).**

CDC continuously transfers the changed data:

**Steady-state changed data: 20 GB/day.**

[data-warehouse-diagram:bq-federation-cdc-volume]

The hypothetical source transfer is five TB/day for federation versus twenty GB/day changed data for CDC, a 250-fold volume ratio.

Excludes initial CDC backfill, change-event overhead, BigQuery storage, merge processing and analytical query costs.

This does not mean CDC is necessarily 250 times cheaper overall. It means that, under these assumptions, it moves much less data from the operational source during steady-state operation.

### 6.4 Prefer CDC when historical tracking is required

Suppose a customer record changes over time.

| Date      | Customer ID | Membership |
| --------- | ----------- | ---------- |
| January 1 | 101         | Silver     |
| March 1   | 101         | Gold       |
| June 1    | 101         | Platinum   |

The current PostgreSQL record contains:

```text
101, Platinum
```

A federated query sees only the currently available source record unless the source itself maintains history.

If you need to answer:

> What was the customer's membership status on February 15?

You need historical information.

CDC can capture the changes and feed an SCD Type 2 pipeline.

```text
customer_id | membership | valid_from | valid_to   | is_current
101         | Silver     | Jan 01     | Mar 01     | false
101         | Gold       | Mar 01     | Jun 01     | false
101         | Platinum   | Jun 01     | NULL       | true
```

Importantly, default CDC merge replication into a current-state table does not automatically implement SCD Type 2.

You must retain change events through an appropriate append-only design and implement historical transformations.

[data-warehouse-diagram:bq-federation-scd]

### 6.5 Prefer CDC for strict reporting performance SLAs

Suppose a business dashboard has the following requirements:

| Requirement                  | Target          |
| ---------------------------- | --------------- |
| Dashboard query latency      | Under 3 seconds |
| Concurrent users             | 500             |
| Data freshness               | Under 5 minutes |
| Source database availability | 99.99%          |
| Historical data              | 5 years         |

A federated architecture makes these performance targets difficult to guarantee because reporting depends on the operational database at query time.

CDC is a better starting point because it allows analytical workloads to use native BigQuery optimizations, such as partition pruning, clustering, precomputed aggregations, capacity reservations and workload isolation.

However, the three-second query SLA still needs to be validated through load testing and appropriate data modeling.

[data-warehouse-diagram:bq-federation-serving]

### 6.6 CDC also has limitations

CDC introduces its own engineering challenges.

| Challenge                 | Mitigation                             |
| ------------------------- | -------------------------------------- |
| Initial snapshot load     | Controlled or throttled backfill       |
| Replication lag           | Monitor source-to-target latency       |
| Duplicate changes         | Idempotent processing                  |
| Out-of-order events       | Change sequence numbers                |
| Schema evolution          | Compatibility checks and alerts        |
| Source log retention      | Monitor WAL/binlog retention           |
| Additional storage        | Retention and lifecycle policies       |
| Delete propagation        | Explicit delete-handling strategy      |
| CDC merge processing cost | Tune freshness and background capacity |
| Replication failure       | Checkpoint recovery and reconciliation |

In BigQuery, `max_staleness` is particularly important.

For example:

```sql
ALTER TABLE `analytics.orders`
SET OPTIONS (
    max_staleness = INTERVAL 5 MINUTE
);
```

This allows BigQuery to use a table version within the configured staleness tolerance when possible. If the applied CDC state is older than permitted, a runtime merge may be needed to process pending changes.

A lower staleness tolerance can improve freshness but increase merge costs and query latency. Also, `max_staleness` does not guarantee that upstream changes have already arrived in BigQuery.

[data-warehouse-diagram:bq-federation-cdc-freshness]

## 7. When should you choose federated querying?

Federation is a particularly good fit for the following scenarios.

| Scenario                                    | Reason                                      |
| ------------------------------------------- | ------------------------------------------- |
| Occasional operational data lookup          | No need to maintain a replication pipeline  |
| Small reference tables                      | Limited remote data transfer                |
| Live inventory or order status              | Access current source state                 |
| Data migration validation                   | Compare source and target records           |
| Data exploration                            | Evaluate a source before building ingestion |
| Low-frequency administrative reporting      | Minimal additional infrastructure           |
| Temporary integration requirements          | Faster implementation                       |
| Restrictions on persistent data duplication | No permanent analytical copy required       |

The last scenario requires additional caution. Federation still transfers data to BigQuery for processing, so it is not a way to bypass data residency or privacy restrictions.

### Example: Validate a CDC migration

Federated querying can be useful even when the primary architecture uses CDC.

```sql
WITH source_count AS (
    SELECT *
    FROM EXTERNAL_QUERY(
        'projects/my-project/locations/us-central1/connections/postgres_conn',
        '''
        SELECT COUNT(*) AS total_records
        FROM public.orders
        '''
    )
),

target_count AS (
    SELECT COUNT(*) AS total_records
    FROM `my-project.analytics.orders`
)

SELECT
    s.total_records AS source_records,
    t.total_records AS target_records,
    s.total_records - t.total_records AS difference
FROM source_count s
CROSS JOIN target_count t;
```

This can identify possible replication discrepancies.

However, because the source and target are changing continuously, production reconciliation should compare records at a common watermark or controlled snapshot. Row counts alone are also insufficient to verify data correctness; use key-level checks, aggregate comparisons and checksums where appropriate.

[data-warehouse-diagram:bq-federation-reconciliation]

## 8. How would you design a production-ready hybrid architecture?

For a large financial or e-commerce platform, I would typically combine both approaches rather than selecting one exclusively.

### Example requirements

| Data domain             | Data size         | Freshness requirement     | Approach                 |
| ----------------------- | ----------------- | ------------------------- | ------------------------ |
| Historical transactions | 20 TB             | 5 minutes                 | CDC                      |
| Customer profiles       | 500 GB            | 5 minutes                 | CDC                      |
| Product catalog         | 10 GB             | 15 minutes                | CDC or incremental batch |
| Current account status  | Selective lookups | Near immediate            | Federation               |
| Current order status    | Selective lookups | Near immediate            | Federation               |
| Country reference data  | 10 MB             | Daily                     | Batch                    |
| Regulatory reporting    | 5 TB              | Controlled daily snapshot | Native BigQuery          |

### Proposed architecture

[data-warehouse-diagram:bq-federation-production-hybrid]

In this architecture:

- CDC handles high-volume historical and recurring analytical workloads.
- Federation handles small, selective requests requiring current operational information.
- A read replica protects the primary database.
- BigQuery performs large-scale joins and aggregations.
- Curated tables provide consistent business metrics.
- Reconciliation jobs validate replicated data against operational sources.

This also separates the freshness requirements of individual data domains instead of forcing every dataset into a single ingestion strategy.

## 9. Production optimization and monitoring checklist

### A. Optimize the source database

For example, if most remote queries retrieve pending orders within a recent time range, consider an appropriate partial index in PostgreSQL:

```sql
CREATE INDEX CONCURRENTLY idx_pending_orders
ON public.orders (created_at)
WHERE order_status = 'PENDING';
```

The corresponding federated query is:

```sql
SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        order_id,
        customer_id,
        order_amount
    FROM public.orders
    WHERE order_status = 'PENDING'
      AND created_at >= NOW() - INTERVAL '1 hour'
    '''
);
```

An appropriate index can prevent unnecessary full-table scans.

Index creation should be evaluated with the database owner because indexes consume storage and introduce write overhead.

### B. Monitor BigQuery jobs

Use the `INFORMATION_SCHEMA.JOBS_BY_PROJECT` view to identify expensive or long-running federated queries.

```sql
SELECT
    job_id,
    user_email,
    state,
    statement_type,
    parent_job_id,
    creation_time,
    TIMESTAMP_DIFF(
        end_time,
        start_time,
        MILLISECOND
    ) AS execution_ms,
    total_bytes_processed,
    total_bytes_billed,
    total_slot_ms,
    total_bytes_billed IS NULL AS billed_bytes_unknown,
    error_result.message AS error_message,
    query
FROM
    `region-us-central1`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 24 HOUR
    )
    AND job_type = 'QUERY'
    AND (statement_type IS NULL OR statement_type != 'SCRIPT')
    AND REGEXP_CONTAINS(
        UPPER(query),
        r'EXTERNAL_QUERY\s*\('
    )
ORDER BY
    execution_ms DESC;
```

This query identifies jobs containing direct `EXTERNAL_QUERY()` references. It may miss federation performed indirectly through views or other abstractions, so supplement it with connection and source-database monitoring.

[data-warehouse-diagram:bq-federation-monitoring]

### C. Monitor the complete system

| Layer            | Important metrics                                           |
| ---------------- | ----------------------------------------------------------- |
| BigQuery         | Query latency, slot milliseconds, bytes billed, failed jobs |
| PostgreSQL       | CPU, memory, query duration, active sessions                |
| Database storage | IOPS, read throughput, temporary disk utilization           |
| Network          | Effective throughput, latency, connectivity errors          |
| Read replica     | Replication lag, query conflicts                            |
| CDC pipeline     | Replication freshness, stream errors, backlog               |
| Business layer   | Dashboard latency, freshness SLA, reconciliation errors     |

### D. Establish production guardrails

Use these as readiness review items, not an indication that any controls have been deployed:

- Use a dedicated read-only database account and preferably a read replica.
- Configure private connectivity and restrict connection permissions.
- Use explicit projections and source filters.
- Bound source statement time and reviewed query concurrency.
- Validate decimal precision, timestamps and schema changes.
- Monitor both execution engines and load-test representative workloads.
- Define bounded retries, timeout and failure handling.
- Replicate repeatedly queried large tables through CDC.

[data-warehouse-diagram:bq-federation-guardrails]

## 10. Important interview follow-up questions

### Can federated queries update the source database?

No. BigQuery database federation is intended for read operations, not remote `INSERT`, `UPDATE`, `DELETE` or DDL execution.

BigQuery does not guarantee that every external query is read-only merely because DML/DDL statements are unsupported; source functions and effective privileges still matter. Use a database account restricted to the approved read surface. [Federation modification limitations](https://docs.cloud.google.com/bigquery/docs/federated-queries-intro#limitations).

### Does increasing BigQuery slots improve federated query performance?

Only if the BigQuery portion of execution is the bottleneck.

Increasing slots does not directly improve PostgreSQL CPU capacity, database indexes, remote execution plans or network throughput.

### Can BigQuery query multiple operational databases simultaneously?

Yes. A BigQuery query can reference multiple external connections and combine their results.

For example:

```sql
SELECT
    c.customer_id,
    c.customer_name,
    p.payment_amount
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/customer_db',
    'SELECT customer_id, customer_name FROM customers'
) c

JOIN EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/payment_db',
    'SELECT customer_id, payment_amount FROM payments'
) p

ON c.customer_id = p.customer_id;
```

A single federated query can reference up to 10 unique connections.

The join happens in BigQuery, and the two remote queries do not inherently share a transactionally consistent snapshot.

### Can you permanently store federated query results?

Yes. Federation does not require permanent storage, but you can explicitly materialize its output.

```sql
CREATE OR REPLACE TABLE
`my-project.analytics.daily_pending_orders` AS

SELECT *
FROM EXTERNAL_QUERY(
    'projects/my-project/locations/us-central1/connections/postgres_conn',
    '''
    SELECT
        customer_id,
        COUNT(*) AS pending_orders
    FROM public.orders
    WHERE order_status = 'PENDING'
    GROUP BY customer_id
    '''
);
```

This creates a native BigQuery table.

It can be useful when federation is acceptable for periodic extraction, but repeated access to the remote database is undesirable.

This is a scheduled snapshot pattern rather than continuous CDC.

[data-warehouse-diagram:bq-federation-materialization]

## 11. How would you decide between federation, batch ingestion and CDC?

| Requirement                                                 | Preferred approach                |
| ----------------------------------------------------------- | --------------------------------- |
| Retrieve a customer's latest operational status             | Federation                        |
| Process 10 TB of historical transactions                    | Native BigQuery through ingestion |
| Refresh dashboards every few minutes                        | CDC                               |
| Generate a daily sales report                               | Batch or CDC                      |
| Validate a database migration                               | Federation                        |
| Serve 1,000 concurrent analysts                             | Native BigQuery                   |
| Maintain SCD Type 2 history                                 | CDC with historical modeling      |
| Avoid maintaining a pipeline for occasional queries         | Federation                        |
| Continue reporting during source outages                    | CDC or batch                      |
| Combine historical analytics with current operational state | Hybrid                            |

These are architectural defaults rather than absolute rules. Actual decisions should be validated against source capacity, query selectivity, concurrency, freshness requirements and total operating cost.

[data-warehouse-diagram:bq-federation-choice]

Examples use illustrative identities, regions and schemas. Read-only SQL can still overload a source; no local check establishes live connector permissions, pushdown, source isolation, cloud cost or latency. Validate those with both systems and representative load.

## 12. Interview-ready answer

BigQuery federated querying allows us to access external operational databases such as Cloud SQL, AlloyDB and Spanner without permanently ingesting their data into BigQuery.

It uses the BigQuery Connection API and the `EXTERNAL_QUERY()` function to execute SQL in the source database's native dialect. The remote database executes the statement and returns the results to BigQuery, where further distributed joins and analytical processing can take place.

Unlike file-based external tables, where BigQuery primarily executes the analytical operations over external storage, federation delegates part of the execution to a remote database engine.

To optimize federation, I would use column projection, predicate pushdown, explicit remote aggregations where appropriate, source indexes, read replicas and regional colocation. I would also monitor both the BigQuery execution plan and the operational database's execution plan.

The main limitations are source database capacity, network transfer, query concurrency, restricted automatic pushdown, unpredictable latency, cost estimation limitations and dependency on source availability.

For small, selective and infrequent operational queries, federation is an excellent solution because it eliminates the need for a replication pipeline. However, for large analytical workloads, frequent BI queries, historical tracking and predictable reporting SLAs, I would prefer CDC-based replication using Datastream or another CDC platform.

In a large enterprise, I would generally implement a hybrid architecture where CDC supports the main analytical platform and federation provides selective access to current operational information.

**The fundamental design principle is: federation is a query-time integration mechanism, whereas CDC is a data-time integration mechanism. Federation moves data when someone asks a question; CDC moves data when the underlying data changes.**
