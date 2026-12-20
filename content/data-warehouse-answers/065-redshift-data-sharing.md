# How does Redshift Data Sharing work?

Redshift Data Sharing gives independently sized warehouses access to producer-owned live data. This answer covers storage and execution, same-account and cross-account setup, cross-region access, permissions, controlled writes, workload isolation, costs, performance and governance.

## 1. What is Redshift Data Sharing?

Amazon Redshift Data Sharing is a capability that allows multiple Redshift clusters and Redshift Serverless workgroups to securely access the same live data without maintaining independent physical copies of the underlying dataset.

It builds upon Redshift's separation of storage and compute. Data can remain in a centrally managed storage layer while different warehouses independently allocate compute resources to process it.

Redshift Data Sharing supports:

- Sharing between provisioned Redshift clusters.
- Sharing between Redshift Serverless workgroups.
- Sharing between provisioned clusters and Serverless workgroups.
- Sharing across AWS accounts.
- Sharing across AWS Regions.
- Sharing selected schemas, tables, views and other supported database objects.
- Transactionally consistent access to committed data.
- Controlled write access through multi-warehouse writes.

**Important interview point:** Historically, Redshift Data Sharing was a read-only capability. Modern Redshift also supports explicitly authorized write operations on supported shared objects. Therefore, describing Data Sharing as exclusively read-only is no longer correct.

### Traditional architecture without Data Sharing

Suppose an enterprise has three departments:

- Finance
- Marketing
- Risk and compliance

All three departments require access to the same 10 TB enterprise dataset.

Problems with this architecture include duplicated storage, additional ETL pipelines, synchronization delays, inconsistent reports, increased operational complexity and higher maintenance costs.

[data-warehouse-diagram:rs-share-copy-vs-share]

### Architecture with Redshift Data Sharing

[data-warehouse-diagram:rs-share-architecture]

In this architecture:

- The producer maintains the authoritative dataset.
- Consumers access shared database objects.
- Each consumer uses its own compute resources.
- Committed changes become available without a separate replication pipeline.
- The producer maintains control over which objects are shared.

## 2. Core components of Redshift Data Sharing

There are five important components.

| Component         | Responsibility                                                       |
| ----------------- | -------------------------------------------------------------------- |
| Producer          | Owns and manages the original data                                   |
| Consumer          | Accesses shared data using its own compute                           |
| Datashare         | Defines the database objects and privileges being shared             |
| Namespace         | Unique identifier for the participating Redshift warehouse namespace |
| Consumer database | Logical database created from the datashare                          |

### 2.1 Producer

The producer is the Redshift cluster or Serverless namespace that owns the original database objects.

Its responsibilities include data ingestion, transformations, data quality, schema management, storage optimization, security and publishing data to consumers.

For example:

[data-warehouse-diagram:rs-share-producer]

The producer can selectively share these objects instead of exposing the entire warehouse.

### 2.2 Consumer

The consumer is another Redshift warehouse that receives access to the shared data.

A consumer can:

- Query shared tables and views.
- Join shared data with its local tables.
- Run analytical workloads independently.
- Maintain its own database users and roles.
- Scale compute independently.
- Perform supported write operations when explicitly authorized.

A Redshift warehouse can simultaneously act as a producer for some datasets and a consumer for others.

### 2.3 Datashare

A datashare is a producer-side logical object that defines what is exposed and to whom.

For example:

[data-warehouse-diagram:rs-share-datashare]

It is not a separate physical database containing copied tables.

A producer can create multiple datashares for different teams, environments or external organizations.

### 2.4 Namespace

A namespace uniquely identifies the relevant Redshift warehouse namespace.

The namespace identifier is used when granting access to consumers.

```sql
SELECT CURRENT_NAMESPACE;
```

Using namespace identifiers instead of ordinary cluster names enables Redshift to manage sharing relationships across supported deployment configurations.

### 2.5 Consumer database

On the consumer side, an administrator creates a database from the datashare.

This database provides a logical entry point for accessing producer-owned objects. It does not require copying all the underlying data into consumer-managed storage.

## 3. How does Redshift Data Sharing work internally?

Redshift Data Sharing leverages Redshift Managed Storage (RMS), which separates persistent data storage from warehouse compute.

When a consumer executes a query against a shared table, the producer's compute nodes do not execute the analytical query on behalf of the consumer. Instead, the consumer processes the query using its own compute resources and accesses the shared data through Redshift's storage infrastructure.

### Internal query execution flow

[data-warehouse-diagram:rs-share-execution]

Consider the following consumer query:

```sql
SELECT
    customer_id,
    SUM(transaction_amount) AS total_amount
FROM shared_finance.finance.transactions
WHERE transaction_date >= '2026-01-01'
GROUP BY customer_id;
```

Conceptually, the following happens:

1. The consumer receives the SQL query.
2. Redshift resolves the shared database and table metadata.
3. The system validates applicable permissions.
4. The consumer's query optimizer generates an execution plan.
5. Consumer compute resources access the necessary shared data blocks.
6. Scan, filtering, joins and aggregation are executed using consumer compute.
7. Results are consolidated and returned to the SQL client.

### Transactional consistency

Consider this timeline:

| Time     | Producer activity                | Consumer visibility                            |
| -------- | -------------------------------- | ---------------------------------------------- |
| 10:00 AM | Table contains 1 million records | 1 million                                      |
| 10:01 AM | Producer inserts 10,000 records  | Uncommitted changes are not visible            |
| 10:02 AM | Producer commits transaction     | New consumer transactions can see 1.01 million |
| 10:03 AM | Consumer submits a new query     | 1.01 million                                   |

Redshift provides consistent transactional views of shared data. Consumers do not see partially committed transactions, and an existing transaction retains its applicable snapshot semantics.

[data-warehouse-diagram:rs-share-snapshot]

There is no independent CDC pipeline required to propagate these committed changes.

## 4. Can multiple clusters query the same data without copying it?

**Yes. This is the fundamental benefit of Redshift Data Sharing.**

Multiple consumer warehouses can simultaneously access the same producer-owned dataset without creating independent persistent copies.

Suppose an organization has a 50 TB data warehouse.

| Warehouse  | Workload            | Shared dataset |
| ---------- | ------------------- | -------------- |
| Producer   | ETL and ingestion   | 50 TB          |
| Consumer 1 | Finance analytics   | Same 50 TB     |
| Consumer 2 | Marketing analytics | Same 50 TB     |
| Consumer 3 | Fraud analytics     | Same 50 TB     |
| Consumer 4 | Data science        | Same 50 TB     |

Without Data Sharing, assuming complete replication, the organization would maintain 250 TB of data.

With Data Sharing, it maintains a single logical 50 TB source dataset, excluding consumer-local tables, backups, materializations and other storage overhead.

### Dataset storage comparison

[data-warehouse-diagram:rs-share-storage]

One producer plus four complete consumer replicas would store **5 × 50 = 250 TB**. Shared access requires one logical **50 TB** source: **200 TB / 80%** duplicate dataset storage avoided. These are dataset-only quantities, excluding backups, durability copies, caches and explicitly materialized data.

However, zero-copy sharing does not mean zero data movement internally.

Consumers still need to retrieve relevant data blocks into their compute environment for processing. They may also cache data or explicitly create local tables.

The important distinction is that Redshift does not require a separately maintained persistent replica of the shared dataset for each warehouse.

## 5. How do you implement Data Sharing within the same AWS account?

[data-warehouse-diagram:rs-share-same-account]

Consider the following architecture.

| Property    | Producer       | Consumer              |
| ----------- | -------------- | --------------------- |
| AWS account | 111111111111   | 111111111111          |
| AWS Region  | ap-south-1     | ap-south-1            |
| Warehouse   | Enterprise ETL | Finance BI            |
| Database    | enterprise_dw  | finance_analytics     |
| Schema      | finance        | Shared finance schema |
| Workload    | Data ingestion | Reporting             |

Redshift supports native Data Sharing on provisioned RA3 and RG clusters and Redshift Serverless workgroups.

### Step 1: Create a source table on the producer

Connect to the `enterprise_dw` database.

```sql
CREATE SCHEMA finance;

CREATE TABLE finance.transactions (
    transaction_id BIGINT,
    customer_id BIGINT,
    transaction_date DATE,
    transaction_amount DECIMAL(18,2),
    transaction_status VARCHAR(30)
)
DISTSTYLE AUTO
SORTKEY (transaction_date);
```

Insert sample data.

```sql
INSERT INTO finance.transactions VALUES
(1001, 101, '2026-01-01', 5000, 'SUCCESS'),
(1002, 102, '2026-01-01', 7000, 'SUCCESS'),
(1003, 101, '2026-01-02', 3000, 'FAILED');
```

### Step 2: Create a datashare

Execute on the producer.

```sql
CREATE DATASHARE finance_share
SET PUBLICACCESSIBLE = FALSE;
```

The `PUBLICACCESSIBLE = FALSE` setting prevents publicly accessible consumer warehouses from using the share.

This is a sensible default for sensitive financial data.

### Step 3: Add the schema

```sql
ALTER DATASHARE finance_share
ADD SCHEMA finance;
```

Adding a schema does not automatically expose every existing table inside it.

Objects must be added explicitly or through broader sharing configurations.

### Step 4: Add the required table

```sql
ALTER DATASHARE finance_share
ADD TABLE finance.transactions;
```

Alternatively, you can add all existing tables in a schema.

```sql
ALTER DATASHARE finance_share
ADD ALL TABLES IN SCHEMA finance;
```

For production environments containing sensitive data, explicit table selection is generally preferable.

### Step 5: Configure automatic inclusion of future tables

Optionally:

```sql
ALTER DATASHARE finance_share
SET INCLUDENEW = TRUE
FOR SCHEMA finance;
```

This allows supported newly created objects in the schema to be automatically included in the datashare.

**Production consideration:** Do not enable this indiscriminately. A newly created table might contain sensitive customer information that was never intended to be shared.

### Step 6: Identify the consumer namespace

Execute on the consumer warehouse.

```sql
SELECT CURRENT_NAMESPACE;
```

Assume the returned namespace is:

```text
22222222-2222-2222-2222-222222222222
```

### Step 7: Grant access to the consumer

Execute on the producer.

```sql
GRANT USAGE ON DATASHARE finance_share
TO NAMESPACE
'22222222-2222-2222-2222-222222222222';
```

The consumer warehouse can now discover the incoming datashare.

### Step 8: Discover available datashares

Execute on the consumer.

```sql
SHOW DATASHARES;
```

You can also inspect the catalog:

```sql
SELECT *
FROM SVV_DATASHARES;
```

### Step 9: Create the consumer database

Assume the producer namespace is:

```text
11111111-1111-1111-1111-111111111111
```

Execute on the consumer.

```sql
CREATE DATABASE shared_finance
WITH PERMISSIONS
FROM DATASHARE finance_share
OF NAMESPACE
'11111111-1111-1111-1111-111111111111';
```

The `WITH PERMISSIONS` option enables granular database object permissions on the consumer side.

### Step 10: Grant consumer database permissions

```sql
CREATE ROLE finance_analyst;
```

```sql
GRANT USAGE ON DATABASE shared_finance
TO ROLE finance_analyst;

GRANT USAGE ON SCHEMA shared_finance.finance
TO ROLE finance_analyst;

GRANT SELECT
ON shared_finance.finance.transactions
TO ROLE finance_analyst;
```

Assign the role to an existing database user.

```sql
GRANT ROLE finance_analyst
TO analyst_user;
```

### Step 11: Query the shared table

```sql
SELECT *
FROM shared_finance.finance.transactions;
```

Expected output:

| transaction_id | customer_id | transaction_date | transaction_amount | transaction_status |
| -------------- | ----------- | ---------------- | ------ | ------- |
| 1001           | 101         | 2026-01-01       | 5000   | SUCCESS |
| 1002           | 102         | 2026-01-01       | 7000   | SUCCESS |
| 1003           | 101         | 2026-01-02       | 3000   | FAILED  |

The data is still owned by the producer.

The complete sharing workflow consists of publishing objects, granting namespace access, creating a consumer database and assigning consumer-side SQL privileges.

## 6. How does cross-account Data Sharing work?

Cross-account Data Sharing allows a producer in one AWS account to securely share data with consumers in another AWS account.

This is useful when an enterprise separates its business units, production environments, subsidiaries or external partners using different AWS accounts.

### Example architecture

Unlike same-account sharing, cross-account sharing requires an additional two-sided administrative handshake.

[data-warehouse-diagram:rs-share-cross-account]

### Step 1: Create the datashare on the producer

```sql
CREATE DATASHARE finance_share
SET PUBLICACCESSIBLE = FALSE;

ALTER DATASHARE finance_share
ADD SCHEMA finance;

ALTER DATASHARE finance_share
ADD TABLE finance.transactions;
```

### Step 2: Grant access to the consumer AWS account

Assume the consumer account ID is `222222222222`.

```sql
GRANT USAGE ON DATASHARE finance_share
TO ACCOUNT '222222222222';
```

This identifies the external AWS account as an intended consumer.

### Step 3: Authorize the datashare

The producer account administrator authorizes sharing using the Redshift console, AWS CLI or API.

Example AWS CLI command, using illustrative identifiers:

```bash
aws redshift authorize-data-share \
  --region ap-south-1 \
  --data-share-arn \
  arn:aws:redshift:ap-south-1:111111111111:datashare:11111111-1111-1111-1111-111111111111/finance_share \
  --consumer-identifier 222222222222
```

This is a control-plane authorization.

The producer database administrator's SQL grant alone does not complete the cross-account sharing process.

### Step 4: Associate the datashare

The consumer AWS account administrator accepts and associates the datashare with an appropriate consumer namespace.

Example:

```bash
aws redshift associate-data-share-consumer \
  --region ap-south-1 \
  --data-share-arn \
  arn:aws:redshift:ap-south-1:111111111111:datashare:11111111-1111-1111-1111-111111111111/finance_share \
  --consumer-arn \
  arn:aws:redshift:ap-south-1:222222222222:namespace:22222222-2222-2222-2222-222222222222
```

The consumer administrator may associate the share at an account, Region or individual namespace level, subject to the applicable configuration.

For sensitive data, specific namespace association is preferable to unrestricted account-wide association.

### Step 5: Create the database on the consumer

```sql
CREATE DATABASE shared_finance
WITH PERMISSIONS
FROM DATASHARE finance_share
OF ACCOUNT '111111111111'
NAMESPACE '11111111-1111-1111-1111-111111111111';
```

Notice that the producer account ID is explicitly included.

### Step 6: Grant consumer user permissions

```sql
GRANT USAGE ON DATABASE shared_finance
TO ROLE finance_analyst;

GRANT USAGE ON SCHEMA shared_finance.finance
TO ROLE finance_analyst;

GRANT SELECT
ON shared_finance.finance.transactions
TO ROLE finance_analyst;
```

The consumer can now query the producer's data without establishing a separate replication pipeline.

### Cross-account security requirements

Both producer and consumer warehouses must be encrypted. They do not need to use the same encryption key.

IAM permissions should separately control which administrators can authorize or associate shares, while Redshift database privileges determine which SQL objects users can access.

## 7. How does cross-region Data Sharing work?

Cross-region Data Sharing allows Redshift warehouses in different AWS Regions to access shared data.

For example, a global financial organization may maintain its primary warehouse in Mumbai but have analytical workloads in Singapore and Frankfurt.

The authoritative dataset remains in the producer Region, but query-related data transfers can cross regional boundaries.

### How it works

[data-warehouse-diagram:rs-share-regions]

The producer maintains the original dataset in Mumbai. Consumer warehouses in Singapore and Frankfurt execute queries using their respective regional compute resources.

Redshift handles access to the required shared data across Regions.

There is no requirement to implement:

- Scheduled S3 UNLOAD and COPY jobs.
- Cross-region snapshot copying for routine analytics.
- Separate CDC replication pipelines.
- Periodic full-table synchronization.

### Implementation workflow

| Scenario                            | Required workflow                                                         |
| ----------------------------------- | ------------------------------------------------------------------------- |
| Same account, same Region           | Namespace grant and consumer database creation                            |
| Same account, different Region      | Same-account sharing workflow                                             |
| Different account, same Region      | Grant, authorize, associate, create database                              |
| Different account, different Region | Cross-account workflow with appropriate regional or namespace association |

For example, to associate a cross-account share with a specific consumer Region:

```bash
aws redshift associate-data-share-consumer \
  --region ap-south-1 \
  --data-share-arn "$DATASHARE_ARN" \
  --consumer-region ap-southeast-1
```

Cross-region sharing supports associations scoped to accounts, Regions and individual namespaces.

### Cross-region production considerations

**Network latency:** Fetching metadata and data across geographical Regions can introduce additional latency compared with same-region access.

**Data transfer cost:** Cross-region consumption incurs additional data transfer charges.

**Data residency:** Zero-copy sharing does not mean that data never leaves its original Region. Query execution can cause data to be transferred to consumer Regions. Therefore, sharing European customer information with a non-European consumer may violate applicable organizational or regulatory requirements.

**Disaster recovery:** Cross-region Data Sharing is not equivalent to cross-region disaster recovery. Consumers continue to depend on the producer-owned dataset. Maintain a separate backup and recovery strategy if regional independence is required.

**Regional availability:** Verify feature availability for the selected producer and consumer Regions before deploying the architecture.

## 8. How does Data Sharing help isolate workloads?

Workload isolation is one of the most important enterprise use cases of Redshift Data Sharing.

### 8.1 Problem with a single Redshift cluster

Suppose an enterprise runs the following workloads on the same warehouse.

| Workload            | Characteristics                                 |
| ------------------- | ----------------------------------------------- |
| ETL                 | Large COPY, MERGE, INSERT and DELETE operations |
| BI dashboards       | Frequent, short, latency-sensitive queries      |
| Data science        | Large scans and expensive aggregations          |
| Ad hoc analytics    | Unpredictable resource consumption              |
| Financial reporting | Business-critical reporting deadlines           |
| Historical backfill | Large, long-running transformations             |

All these workloads compete for the same finite compute resources, including CPU, memory, network bandwidth, disk resources and query execution capacity.

Even with Workload Management (WLM), there can be resource contention because the underlying warehouse resources are shared.

### 8.2 Solution using multiple Redshift warehouses

Now each workload has independent compute capacity.

[data-warehouse-diagram:rs-share-isolation]

A data scientist executing an expensive query against a 20 TB transaction table no longer consumes the BI warehouse's query execution slots or allocated memory.

Similarly, an ETL warehouse performing a large backfill does not directly consume the consumer warehouse's compute resources.

### 8.3 Example production configuration

The following capacity allocations are illustrative rather than benchmark-based recommendations.

| Warehouse        | Deployment  | Example capacity    | Workload                 |
| ---------------- | ----------- | ------------------- | ------------------------ |
| ETL producer     | Provisioned | 8 RA3.4xlarge nodes | Continuous ingestion     |
| BI consumer      | Provisioned | 4 RA3.4xlarge nodes | Predictable dashboards   |
| Data science     | Serverless  | 64 base RPUs        | Variable analytical jobs |
| Finance consumer | Serverless  | 32 base RPUs        | Financial reporting      |
| Ad hoc consumer  | Serverless  | 16 base RPUs        | Interactive exploration  |

Each warehouse can have its own capacity, access controls, monitoring configuration and applicable workload-management settings.

### 8.4 What is isolated and what is not?

| Resource                   | Isolation         |
| -------------------------- | ----------------- |
| Consumer CPU               | Independent       |
| Consumer query memory      | Independent       |
| Query queues               | Independent       |
| Compute scaling            | Independent       |
| Compute billing            | Independent       |
| Underlying dataset         | Shared            |
| Producer schema changes    | Affect consumers  |
| Producer data quality      | Affects consumers |
| Shared write conflicts     | Possible          |
| Producer data availability | Shared dependency |

**Important:** Data Sharing provides compute isolation, not complete dependency isolation.

If the producer drops a shared table or publishes incorrect data, consumers can still be affected.

### 8.5 Data Sharing vs WLM vs Concurrency Scaling

| Feature                     | WLM                        | Concurrency Scaling          | Data Sharing               |
| --------------------------- | -------------------------- | ---------------------------- | -------------------------- |
| Main purpose                | Manage resource contention | Handle query bursts          | Independent warehouses     |
| Compute architecture        | Same warehouse             | Additional managed capacity  | Separate warehouses        |
| Workload isolation          | Logical                    | Temporary capacity expansion | Independent compute        |
| Data duplication required   | No                         | No user-managed copy         | No user-managed copy       |
| Independent administration  | Limited                    | Limited                      | Yes                        |
| Independent billing by team | Limited                    | Limited                      | Strong                     |
| Cross-account analytics     | No                         | No                           | Yes                        |
| Best use case               | Mixed workloads            | Traffic spikes               | Department-level isolation |

For a large enterprise, these capabilities can coexist.

For example, I would use Data Sharing to separate ETL and BI workloads, automatic WLM within a provisioned BI warehouse, and Concurrency Scaling for eligible dashboard traffic spikes.

## 9. How do you manage producer and consumer permissions?

Redshift Data Sharing involves multiple layers of authorization.

[data-warehouse-diagram:rs-share-permissions]

1. **Producer database permissions:** selected schemas, objects and operations.
2. **Datashare consumer authorization:** allowed namespaces or accounts.
3. **AWS IAM authorization:** approved cross-account authorizers and associators.
4. **Consumer database permissions:** authorized users/roles and granular object grants.

A consumer user must satisfy the applicable permissions across these layers.

### 9.1 Producer-side permissions

The producer controls which objects are available and which operations are permitted.

Example:

```sql
CREATE DATASHARE reporting_share;

ALTER DATASHARE reporting_share
ADD SCHEMA finance;

ALTER DATASHARE reporting_share
ADD TABLE finance.transactions;
```

Sensitive tables such as the following can remain completely outside the datashare:

```text
finance.customer_kyc
finance.bank_accounts
finance.credit_card_details
finance.employee_salary
```

Even a consumer administrator cannot directly query producer tables that have not been exposed through the share.

### 9.2 Delegating datashare administration

A producer administrator can delegate datashare-management responsibilities.

```sql
GRANT ALTER, SHARE
ON DATASHARE reporting_share
TO data_share_admin;
```

The distinction is:

| Permission | Purpose                                       |
| ---------- | --------------------------------------------- |
| ALTER      | Modify the objects included in the datashare  |
| SHARE      | Manage which consumers receive access         |
| USAGE      | Allow an authorized consumer to use the share |

Object-level privileges are also required where applicable.

In production, I would separate datashare modification permissions from external sharing approval permissions.

### 9.3 Consumer-side permissions

Suppose the producer shares three tables:

```text
finance.transactions
finance.accounts
finance.monthly_summary
```

The consumer has three roles.

| Object          | Finance analyst | Auditor | Executive |
| --------------- | --------------- | ------- | --------- |
| transactions    | SELECT          | SELECT  | No access |
| accounts        | No access       | SELECT  | No access |
| monthly_summary | SELECT          | SELECT  | SELECT    |

The consumer administrator can implement these restrictions using role-based access control.

```sql
CREATE ROLE finance_analyst;
CREATE ROLE auditor;
CREATE ROLE executive;
```

Grant access to the finance analyst:

```sql
GRANT USAGE ON DATABASE shared_finance
TO ROLE finance_analyst;

GRANT USAGE ON SCHEMA shared_finance.finance
TO ROLE finance_analyst;

GRANT SELECT
ON shared_finance.finance.transactions
TO ROLE finance_analyst;

GRANT SELECT
ON shared_finance.finance.monthly_summary
TO ROLE finance_analyst;
```

Grant only summary access to executives:

```sql
GRANT USAGE ON DATABASE shared_finance
TO ROLE executive;

GRANT USAGE ON SCHEMA shared_finance.finance
TO ROLE executive;

GRANT SELECT
ON shared_finance.finance.monthly_summary
TO ROLE executive;
```

### 9.4 WITH PERMISSIONS vs without WITH PERMISSIONS

This is an important security-related interview follow-up.

| Feature                             | Without WITH PERMISSIONS        | With WITH PERMISSIONS             |
| ----------------------------------- | ------------------------------- | --------------------------------- |
| Database-level access               | Supported                       | Supported                         |
| Granular object grants              | Limited                         | Supported                         |
| Table-level access management       | Requires alternative approaches | Directly supported                |
| Default access after database USAGE | Broad access to shared objects  | Individual object grants required |
| Enterprise governance               | Less flexible                   | More flexible                     |

Without `WITH PERMISSIONS`:

```sql
CREATE DATABASE shared_finance
FROM DATASHARE finance_share
OF NAMESPACE '<producer_namespace>';
```

Granting database-level `USAGE` can expose all objects and privileges made available through that share.

With `WITH PERMISSIONS`:

```sql
CREATE DATABASE shared_finance
WITH PERMISSIONS
FROM DATASHARE finance_share
OF NAMESPACE '<producer_namespace>';
```

Users additionally require the appropriate schema and object-level permissions.

Prefer `WITH PERMISSIONS` for granular least-privilege grants. Run consumer grants while connected to a local database, using qualified shared-object names; do not first USE the shared database. [AWS permission workflow](https://docs.aws.amazon.com/redshift/latest/dg/writes-managing-permissions.html).

### 9.5 Sharing views instead of raw tables

[data-warehouse-diagram:rs-share-views]

Suppose a customer table contains:

```text
customer_id
customer_name
email
phone_number
pan_number
country
credit_score
```

Marketing requires only customer ID, country and credit score.

Rather than sharing the complete customer table, the producer can create a restricted view.

```sql
CREATE VIEW finance.marketing_customers AS
SELECT
    customer_id,
    country,
    credit_score
FROM finance.customers;
```

Add only the view to an existing marketing_share. In ALTER DATASHARE syntax, the TABLE keyword covers views as well: `ADD VIEW` is not the documented form. [ALTER DATASHARE reference](https://docs.aws.amazon.com/redshift/latest/dg/r_ALTER_DATASHARE.html).

```sql
ALTER DATASHARE marketing_share
ADD SCHEMA finance;

ALTER DATASHARE marketing_share
ADD TABLE finance.marketing_customers;
```

The marketing consumer receives access to the approved projection instead of the complete base table.

Similarly, a producer can create a geographically restricted view.

```sql
CREATE VIEW finance.india_transactions AS
SELECT
    transaction_id,
    customer_id,
    transaction_amount
FROM finance.transactions
WHERE country = 'IN';
```

The country-filter view and daily-revenue summary later in this answer assume an extended source transactions table with a country column; the earlier five-column sample DDL does not contain it. The customer-view example also assumes a separately populated finance.customers table. These are independent reference scenarios.

For sensitive datasets, validate view dependencies, direct base-table access and security-policy behavior before publishing.

### 9.6 Row-level security and dynamic masking considerations

Do not assume that security policies can be managed on shared objects exactly as they can on local tables.

AWS documents restrictions on attaching or removing column-level, row-level and dynamic data masking policies on datashare objects.

Depending on the security requirements, I would evaluate producer-side restricted views, separate curated datasets, granular consumer permissions or AWS Lake Formation governance.

### 9.7 AWS Lake Formation integration

[data-warehouse-diagram:rs-share-governance]

AWS Lake Formation can centrally govern supported Redshift datashares, including database, table, column and row-level permissions.

This is useful when an organization wants centralized governance across its analytical platform instead of managing every access rule independently within each consumer warehouse.

Lake Formation-managed datashares do not currently support cross-region sharing. Producer RLS/column policies are not automatically inherited through this path; configure the intended Lake Formation permissions. Filters on a shared view and on its base tables have different enforcement scopes. [Lake Formation considerations](https://docs.aws.amazon.com/redshift/latest/dg/lake-formation-considerations.html).

### 9.8 Revoking access

Remove a table from the datashare:

```sql
ALTER DATASHARE finance_share
REMOVE TABLE finance.transactions;
```

Revoke access from a namespace:

```sql
REVOKE USAGE ON DATASHARE finance_share
FROM NAMESPACE '<consumer_namespace>';
```

Revoke access from an external AWS account:

```sql
REVOKE USAGE ON DATASHARE finance_share
FROM ACCOUNT '222222222222';
```

Revoke an individual consumer role's permissions:

```sql
REVOKE SELECT
ON shared_finance.finance.transactions
FROM ROLE finance_analyst;
```

Delete the entire share:

```sql
DROP DATASHARE finance_share;
```

Revocation prevents further authorized access through the datashare. It does not retroactively delete data that a consumer previously exported or copied into its own tables.

[data-warehouse-diagram:rs-share-revocation]

That distinction is especially important when sharing data with external organizations.

## 10. Does Redshift Data Sharing support write operations?

Yes. Modern Redshift supports multi-warehouse writes on supported configurations.

Historically, the architecture was:

[data-warehouse-diagram:rs-share-read-only]

The modern architecture can be:

[data-warehouse-diagram:rs-share-writes]

### Use case

Consider an enterprise that has three ingestion pipelines.

| Warehouse  | Responsibility                 |
| ---------- | ------------------------------ |
| Producer   | Owns enterprise warehouse      |
| Consumer A | Processes payment transactions |
| Consumer B | Processes customer events      |
| Consumer C | Processes fraud alerts         |

Each processing warehouse can be granted controlled write access to specific shared objects.

### Implementation

On the producer:

```sql
CREATE DATASHARE ingestion_share;
```

Grant schema and table privileges to the datashare.

```sql
GRANT USAGE ON SCHEMA finance
TO DATASHARE ingestion_share;

GRANT SELECT, INSERT
ON TABLE finance.transactions
TO DATASHARE ingestion_share;
```

Grant the consumer namespace access:

```sql
GRANT USAGE ON DATASHARE ingestion_share
TO NAMESPACE '<consumer_namespace>';
```

On the consumer:

```sql
CREATE DATABASE shared_ingestion
WITH PERMISSIONS
FROM DATASHARE ingestion_share
OF NAMESPACE '<producer_namespace>';
```

Create the ingestion_role in the consumer local database before granting access, and assign it to the intended ingestion identity. The snippets assume authorized database administration and pre-existing namespaces; they do not create IAM trust or change database isolation.

```sql
GRANT USAGE ON DATABASE shared_ingestion
TO ROLE ingestion_role;

GRANT USAGE ON SCHEMA shared_ingestion.finance
TO ROLE ingestion_role;

GRANT SELECT, INSERT
ON shared_ingestion.finance.transactions
TO ROLE ingestion_role;
```

A suitably authorized consumer can now execute a supported write operation against the shared table.

```sql
INSERT INTO shared_ingestion.finance.transactions
    (transaction_id, customer_id, transaction_date, transaction_amount, transaction_status)
VALUES (
    1004,
    103,
    '2026-01-03',
    9000,
    'SUCCESS'
);
```

The transaction modifies the producer-owned data. Once committed, subsequent eligible transactions on other consumers can see the change.

For cross-account writes, both the producer authorization and the consumer association must explicitly permit writes in addition to SQL privileges.

### Multi-warehouse write considerations

Check the current engine and deployment prerequisites. The producer database must use snapshot isolation for shared writes, and one transaction can write to only one database. Provisioned-to-provisioned writes require at least two consumer nodes and enough capacity for the producer slices (up to 64 producer slices per consumer node); other deployment combinations have different rules. [Read/write considerations](https://docs.aws.amazon.com/redshift/latest/dg/considerations-datashare-reads-writes.html).

From an engineering perspective, multi-warehouse writes also introduce shared-state coordination problems.

For example:

[data-warehouse-diagram:rs-share-write-conflicts]

Independent compute does not eliminate transactional conflicts.

I would design clear ownership boundaries, idempotent writes, retry handling and coordination between ingestion pipelines.

For most BI and analytical consumers, read-only sharing should remain the default. Write privileges should be granted only where there is an explicit operational requirement.

## 11. What are the cost implications of Data Sharing?

Redshift Data Sharing changes the traditional cost model by separating data ownership from data consumption.

There are four primary cost components.

[data-warehouse-diagram:rs-share-billing]

### 11.1 Storage cost

The producer pays for the underlying managed storage.

Consumers are not charged for maintaining full persistent copies of shared tables because such copies are not required.

However, consumers pay for their own locally created tables, materialized data and other separately stored datasets.

### 11.2 Compute cost

Each warehouse pays for its own compute.

For provisioned Redshift, this depends on the node types, number of nodes, running time and applicable pricing plan.

For Redshift Serverless, compute charges depend on RPU consumption and applicable pricing.

For example:

| Warehouse             | Billing responsibility               |
| --------------------- | ------------------------------------ |
| Central producer      | Producer compute and managed storage |
| Finance consumer      | Finance compute                      |
| Marketing consumer    | Marketing compute                    |
| Data science consumer | Data science compute                 |

A department running expensive analytical workloads can therefore be charged independently without requiring a separate copy of the dataset.

### 11.3 Same-region Data Sharing cost

There is no additional cross-region data transfer charge when the producer and consumer operate within the same AWS Region.

Normal compute and storage charges still apply.

### 11.4 Cross-region Data Sharing cost

When a consumer queries data from a different Region, the consumer pays the applicable cross-region data transfer charges.

For cross-region sharing, AWS documents successful-query bytes rounded up to a megabyte with a 10 MB per-query minimum; the consumer pays the applicable regional transfer charge. This is distinct from result payload size. [Cross-region billing](https://docs.aws.amazon.com/redshift/latest/dg/cross-region-billing.html).

This means that returning a small result does not necessarily make a cross-region query inexpensive.

For example:

```sql
SELECT COUNT(*)
FROM shared_finance.finance.transactions;
```

The result might contain only a single integer, but the query can still incur charges associated with the underlying data scanned.

### 11.5 Storage cost calculation

Suppose an organization maintains a 100 TB enterprise warehouse and has four consumer warehouses.

Assume an illustrative managed storage rate of $0.024 per GB per month and 1 TB = 1,024 GB for this calculation.

### Data Sharing storage cost calculation

[data-warehouse-diagram:rs-share-storage-cost]

| Storage-only model | Calculation | Monthly cost |
| --- | --- | --- |
| Single authoritative dataset | 100 × 1,024 GB × $0.024 | $2,457.60 |
| Source plus four complete replicas | Five times the source | $12,288.00 |
| Avoided duplicate dataset storage | 400 TB | $9,830.40 |

Annual storage-only difference: **$9,830.40 × 12 = $117,964.80**, an **80%** reduction in the assumed replicated dataset storage. This deliberately uses the example convention 1 TB = 1,024 GB (binary-size notation would be TiB/GiB), not a quoted price for every Region. Excludes compute, snapshots, transfer, consumer-local objects and service-managed durability copies.

### 11.6 Does Data Sharing always reduce total costs?

No.

Consider two architectures with hypothetical monthly costs.

| Cost component        | Single warehouse | Multi-warehouse sharing |
| --------------------- | ---------------- | ----------------------- |
| Producer compute      | $12,000          | $6,000                  |
| BI consumer           | $0               | $4,000                  |
| Data science consumer | $0               | $5,000                  |
| Storage               | $2,500           | $2,500                  |
| Total                 | $14,500          | $17,500                 |

In this example, $12,000 + $2,500 = $14,500 versus $6,000 + $4,000 + $5,000 + $2,500 = $17,500: **$3,000 / 20.69% more per month**. The comparison is a different baseline from the replicated-storage calculation, so those savings must not be subtracted again.

However, it may provide substantially better workload isolation, dashboard availability, scalability and cost attribution.

Therefore, Data Sharing is not simply a storage cost optimization feature. It is also a compute architecture and workload management decision.

## 12. What are the performance implications of Data Sharing?

The performance of a shared-data query primarily depends on the consumer warehouse's compute capacity, query characteristics and the physical design of the producer-owned tables.

### 12.1 Consumer compute capacity

Suppose two consumers query the same 10 TB transaction dataset.

[data-warehouse-diagram:rs-share-capacity]

Hypothetical same-query timings: two-node consumer **120 seconds**, eight-node consumer **35 seconds**. Fourfold node count gives **3.43×** speedup and **70.83%** lower runtime. At an equal illustrative per-node hourly rate, node-seconds rise from **240 to 280** (16.67% more), so faster does not automatically mean cheaper. Actual plans, sizing eligibility and scan/transfer charges still matter.

Both consumers access the same data, but the second consumer may execute the query faster because it has more CPU, memory and parallel processing capacity.

The producer's compute capacity does not directly determine how much analytical compute the consumer has available.

### 12.2 Physical table design

Producer-side physical design continues to matter.

| Optimization          | Performance benefit                         |
| --------------------- | ------------------------------------------- |
| Sort keys             | Reduce unnecessary block scanning           |
| Distribution strategy | Reduce data redistribution where applicable |
| Compression           | Reduce storage footprint and data reads     |
| Statistics            | Support better query optimization           |
| Table maintenance     | Improve storage and scan efficiency         |
| Precomputed summaries | Reduce expensive repeated calculations      |

Consumers generally cannot independently redefine the physical layout of a producer-owned shared table merely by querying it.

If different teams require substantially different physical layouts, consider producer-side curated tables or selective consumer-local materialization.

### 12.3 Predicate filtering

[data-warehouse-diagram:rs-share-pruning]

Consider the following query:

```sql
SELECT *
FROM shared_finance.finance.transactions;
```

If the table contains several terabytes of data, the query may read a substantial portion of the dataset.

A better query is:

```sql
SELECT
    customer_id,
    SUM(transaction_amount) AS total_amount
FROM shared_finance.finance.transactions
WHERE transaction_date >= '2026-12-01'
  AND transaction_date < '2027-01-01'
GROUP BY customer_id;
```

If `transaction_date` is an appropriate sort key, Redshift may eliminate irrelevant blocks using block metadata.

This can reduce compute consumption, data scanning and potentially cross-region transfer charges.

### 12.4 Joining shared tables with local tables

Consumers can join shared data with their own local Redshift tables.

Suppose the shared dataset contains enterprise transactions, while the consumer maintains a local customer segmentation table.

```sql
SELECT
    s.customer_segment,
    SUM(t.transaction_amount) AS total_revenue
FROM shared_finance.finance.transactions t
JOIN local_analytics.marketing.customer_segments s
    ON t.customer_id = s.customer_id
WHERE t.transaction_date >= '2026-01-01'
GROUP BY s.customer_segment;
```

The query executes using the consumer warehouse's compute resources.

The optimizer determines the appropriate join strategy and any necessary redistribution.

Preserve the intended grain: local_analytics.marketing.customer_segments must have one applicable row per customer, or the join needs an effective-date/current-version condition. Duplicate dimension matches multiply transaction amounts. Also validate status/currency/time-zone rules before calling SUM(transaction_amount) revenue; the sample includes a FAILED transaction and does not apply these business rules.

### 12.5 Cross-region performance

Cross-region performance introduces additional variables.

| Factor                | Same-region sharing                | Cross-region sharing            |
| --------------------- | ---------------------------------- | ------------------------------- |
| Network latency       | Generally lower                    | Generally higher                |
| Data transfer charges | No additional sharing transfer fee | Applicable                      |
| Consumer compute      | Independent                        | Independent                     |
| Data freshness        | Live                               | Live                            |
| Metadata access       | Regional                           | Potential cross-region overhead |
| Repeated large scans  | More economical                    | Potentially expensive           |

A query that performs efficiently within the producer Region may perform differently when executed across Regions.

For latency-sensitive dashboards that repeatedly scan large cross-region datasets, consider using shared summary tables or maintaining a selectively refreshed local analytical table.

### 12.6 Caching

Consumer-side caching and data reuse can improve repeated analytical workloads, depending on the query and cache eligibility.

However, do not assume:

- Every repeated query will be served from cache.
- Every committed producer update leaves cached results valid.
- Cached data eliminates every cross-region transfer charge.
- Shared and local tables always have identical query latency.

Benchmark actual queries using representative concurrency, data volumes and update frequencies.

## 13. How would you optimize Data Sharing costs and performance in production?

### Strategy 1: Keep frequently interacting warehouses in the same Region

If the producer is located in Mumbai, placing frequently used consumers in the same Region avoids unnecessary cross-region transfer costs.

Cross-region consumers should have a clearly justified business requirement.

### Strategy 2: Share curated datasets instead of exposing everything

[data-warehouse-diagram:rs-share-summary]

Suppose the raw transaction table contains 20 TB of data.

A finance dashboard requires only daily revenue aggregated by country.

Instead of making every dashboard scan 20 TB, maintain an aggregated producer-side table:

```sql
CREATE TABLE finance.daily_revenue AS
SELECT
    transaction_date,
    country,
    SUM(transaction_amount) AS revenue,
    COUNT(*) AS transaction_count
FROM finance.transactions
GROUP BY
    transaction_date,
    country;
```

Share the smaller table:

```sql
ALTER DATASHARE finance_share
ADD TABLE finance.daily_revenue;
```

In production, this summary must be maintained through an appropriate incremental refresh process.

| Dataset               | Illustrative size |
| --------------------- | ----------------- |
| Raw transactions      | 20 TB             |
| Daily revenue summary | 10 GB             |

Under the stated binary-size convention, 20 × 1,024 / 10 = **2,048×** smaller logical input. This is not a measured scan or runtime speedup. Maintain corrections, late data, deletions and the business grain in the summary refresh.

Actual query scan reductions depend on physical layout, filters and execution plans.

### Strategy 3: Right-size consumer warehouses

Do not provision every consumer for the producer's maximum capacity.

Predictable, continuously used workloads may justify provisioned capacity, while intermittent or unpredictable workloads may benefit from Serverless.

Benchmark cost per successful query, concurrency, p95 latency and SLA compliance before selecting the capacity.

### Strategy 4: Set cross-region usage limits

AWS provides cross-region Data Sharing usage controls with configurable daily, weekly or monthly limits.

Actions can include logging an event, notifying administrators through CloudWatch and SNS, or disabling further cross-region Data Sharing usage when the limit is reached.

For example:

| Threshold              | Action                                   |
| ---------------------- | ---------------------------------------- |
| 70% of monthly budget  | Notify platform team                     |
| 90% of monthly budget  | Notify department owner                  |
| 100% of monthly budget | Restrict further usage where appropriate |

These percentage thresholds are an organizational budget policy. Native cross-region usage limits are volume limits over their configured period, not an automatically currency-aware budget. Translate the budget using the applicable rate/usage model and evaluate notification versus disable consequences.

Avoid applying a hard cutoff to business-critical reporting workloads without an escalation or exception process.

### Strategy 5: Selectively materialize frequently accessed remote data

Suppose a consumer repeatedly scans 100 GB of remote input 500 times daily: **50,000 GB/day** before cache, pruning, billing minima and other effects. Compare measured remote transfer with refresh traffic, local storage/compute and the accepted freshness delay.

Repeated remote scanning may become more expensive than maintaining a local analytical copy.

A consumer can explicitly materialize selected data when justified. For this CTAS example, connect to the local_analytics database and use its existing marketing schema. Grant local CREATE/USAGE and source SELECT as appropriate.

```sql
CREATE TABLE marketing.transactions_summary AS
SELECT
    transaction_date,
    customer_id,
    SUM(transaction_amount) AS total_amount
FROM shared_finance.finance.transactions
GROUP BY
    transaction_date,
    customer_id;
```

The trade-off is that the local table is no longer automatically synchronized with every producer update.

You must manage its refresh logic, data freshness, permissions and storage costs.

This leads to a hybrid architecture:

[data-warehouse-diagram:rs-share-materialize]

## 14. How do you monitor and audit Redshift Data Sharing?

Monitoring should be implemented at both the producer and consumer levels.

Redshift provides catalog and monitoring views for inspecting datashare configuration, consumption activity, cross-region usage and administrative changes.

### 14.1 Monitor available datashares

```sql
SELECT *
FROM SVV_DATASHARES;
```

This helps identify inbound and outbound datashares.

### 14.2 Monitor shared objects

```sql
SELECT *
FROM SVV_DATASHARE_OBJECTS;
```

Use this to audit which schemas, tables and other objects have been included in shares.

### 14.3 Monitor authorized consumers

```sql
SELECT *
FROM SVV_DATASHARE_CONSUMERS;
```

This helps identify the consumers associated with datashares.

### 14.4 Monitor producer-side usage

```sql
SELECT *
FROM SYS_DATASHARE_USAGE_PRODUCER;
```

Use this to investigate producer-side data-sharing activity.

### 14.5 Monitor consumer-side usage

```sql
SELECT *
FROM SYS_DATASHARE_USAGE_CONSUMER;
```

Use this to analyze consumer-side access activity.

### 14.6 Monitor cross-region usage

```sql
SELECT *
FROM SYS_DATASHARE_CROSS_REGION_USAGE;
```

This is useful for understanding cross-region consumption and associated cost exposure.

### 14.7 Audit datashare configuration changes

```sql
SELECT *
FROM SYS_DATASHARE_CHANGE_LOG;
```

Use this view to investigate administrative changes such as share creation, deletion, object addition and permission modification.

### 14.8 Monitor query performance

```sql
SELECT
    query_id,
    user_id,
    query_text,
    elapsed_time,
    queue_time,
    execution_time,
    status
FROM SYS_QUERY_HISTORY
ORDER BY start_time DESC
LIMIT 100;
```

SYS_QUERY_HISTORY elapsed_time, queue_time and execution_time use microseconds; convert explicitly in dashboards and do not assume the counters form an exhaustive additive wall-clock decomposition. Include failures, workload identity and local/shared-object context.

### Monitoring framework

[data-warehouse-diagram:rs-share-monitoring]

| Monitoring requirement       | Recommended source                         |
| ---------------------------- | ------------------------------------------ |
| Available shares             | SVV_DATASHARES                             |
| Shared objects               | SVV_DATASHARE_OBJECTS                      |
| Consumer associations        | SVV_DATASHARE_CONSUMERS                    |
| Producer activity            | SYS_DATASHARE_USAGE_PRODUCER               |
| Consumer activity            | SYS_DATASHARE_USAGE_CONSUMER               |
| Cross-region usage           | SYS_DATASHARE_CROSS_REGION_USAGE           |
| Share changes                | SYS_DATASHARE_CHANGE_LOG                   |
| Query performance            | SYS_QUERY_HISTORY                          |
| AWS API authorization events | AWS CloudTrail                             |
| Operational alerts           | Amazon CloudWatch and SNS                  |
| Department-level costs       | AWS Cost Explorer and cost allocation tags |

Monitoring visibility is view- and role-dependent; zero visible rows do not prove zero activity. SYS_DATASHARE_CROSS_REGION_USAGE is a restricted, segment-level byte view, not an invoice or one row per query. Preserve deployment/query/child/segment/source-Region identity and collection time, and deduplicate overlapping exports before aggregation. Retain authorized audit history beyond native retention. [Cross-region usage view](https://docs.aws.amazon.com/redshift/latest/dg/r_SYS_DATASHARE_CROSS_REGION_USAGE.html).

## 15. Real-world system design: Enterprise financial data platform

Suppose a financial organization has the following requirements:

- 100 TB historical transaction data.
- 2 TB of daily ingestion.
- 500 concurrent dashboard users.
- Separate finance, risk, fraud and compliance departments.
- Strict access controls for personally identifiable information.
- Independent compute cost attribution.
- Near-real-time access to committed data.
- No redundant full-table replication pipelines.

### Proposed architecture

[data-warehouse-diagram:rs-share-enterprise]

### Producer warehouse

Responsible for CDC ingestion, incremental transformations, historical backfills, schema evolution, deduplication, data quality and maintaining the enterprise data model.

### Department-specific datashares

| Datashare        | Shared datasets                                       |
| ---------------- | ----------------------------------------------------- |
| finance_share    | Transactions, accounts, revenue summaries             |
| risk_share       | Credit scores, exposures, loan balances               |
| fraud_share      | Payment events, fraud indicators, behavioral features |
| compliance_share | Approved KYC records, audit datasets                  |
| executive_share  | Aggregated enterprise KPIs                            |

### Consumer warehouses

Each consumer receives access to only the required data products.

Finance can maintain independently sized compute for month-end reporting. Fraud analytics can run computationally expensive analytical jobs without consuming finance warehouse query resources. Compliance can operate in a separate AWS account with stricter administrative controls.

### Governance design

I would implement explicit table sharing, private consumer warehouses, encryption, role-based access control, restricted views for sensitive data, audited cross-account authorization and controlled schema changes.

Each share needs an owner, business definition, schema contract, freshness SLA and consumer inventory. The 100 TB stored / two TB daily / 500 concurrent users are workload inputs, not enough to derive nodes or RPUs. Separate dashboard query concurrency from logged-in users, and load-test peak ingestion, freshness, P95 latency, scans and writes.

## 16. What are the disadvantages and limitations of Redshift Data Sharing?

Data Sharing is powerful, but it does not eliminate all distributed warehouse challenges.

| Limitation                  | Explanation                                      | Mitigation                              |
| --------------------------- | ------------------------------------------------ | --------------------------------------- |
| Producer dependency         | Consumers depend on producer-owned data          | Backup and recovery strategy            |
| Schema coupling             | Producer DDL can break consumers                 | Versioned views and data contracts      |
| Cross-region latency        | Remote data access can be slower                 | Regional consumers and summaries        |
| Cross-region cost           | Large scans incur transfer charges               | Filtering and usage limits              |
| Compute expense             | Separate warehouses incur separate charges       | Right-sizing and Serverless             |
| Security complexity         | Multiple authorization layers                    | RBAC and centralized governance         |
| Physical design constraints | Consumers inherit producer table layout          | Curated tables or local materialization |
| Concurrent writes           | Multiple writers can conflict                    | Clear ownership and retry logic         |
| Unsupported objects         | Not every database object can be shared          | Use supported alternatives              |
| Data exfiltration risk      | Consumers can potentially export authorized data | Least privilege and governance          |

Some specific documented restrictions include unsupported interleaved sort-key tables, sharing stored procedures, sharing Python or Lambda UDFs, and directly resharing objects or views that reference another datashare.

### Schema evolution example

[data-warehouse-diagram:rs-share-contracts]

Suppose five consumers depend on this producer column:

```text
finance.transactions.transaction_amount
```

The producer renames it:

```sql
ALTER TABLE finance.transactions
RENAME COLUMN transaction_amount TO amount;
```

Existing consumer queries referencing `transaction_amount` may fail.

A better approach is to publish a stable, versioned interface.

```text
finance.transactions_v1
finance.transactions_v2
```

Maintain the older version until consumers migrate to the new contract.

This is particularly important because Data Sharing exposes live producer-owned objects rather than independently versioned physical replicas.

## 17. Redshift Data Sharing vs traditional data replication

| Feature                           | Redshift Data Sharing    | Traditional replication    |
| --------------------------------- | ------------------------ | -------------------------- |
| Physical data copies              | Not required             | Required                   |
| Data freshness                    | Committed live data      | Depends on replication lag |
| Storage overhead                  | Lower for shared data    | Higher                     |
| ETL synchronization               | Not required for sharing | Often required             |
| Compute isolation                 | Supported                | Supported                  |
| Independent physical table design | Limited                  | Supported                  |
| Independent data lifecycle        | Limited                  | Supported                  |
| Cross-region consumption          | Supported                | Supported                  |
| Regional failure independence     | Limited                  | Possible                   |
| Producer dependency               | Continues                | Can be reduced             |
| Schema independence               | Limited                  | Greater flexibility        |
| Write capabilities                | Controlled shared writes | Depends on architecture    |
| Historical point-in-time copies   | Not inherent             | Can be designed            |

### When would I choose Data Sharing?

Data Sharing is appropriate when multiple teams need the same current dataset, duplicate storage is expensive, compute workloads require isolation, or an organization wants to securely distribute analytical data across business units.

### When would I choose replication instead?

Replication can be preferable when the consumer must remain operational independently of the producer, disaster recovery requires a separate regional dataset, historical snapshots must be preserved, consumer-specific physical designs are necessary, or repeated remote reads make cross-region sharing inefficient.

In large enterprises, both approaches can coexist.

[data-warehouse-diagram:rs-share-replication]

## 18. Redshift Data Sharing vs Redshift Spectrum

This is another common interview follow-up.

| Feature               | Redshift Data Sharing           | Redshift Spectrum                                      |
| --------------------- | ------------------------------- | ------------------------------------------------------ |
| Primary purpose       | Share Redshift datasets         | Query external data lake datasets                      |
| Typical data location | Redshift Managed Storage        | Amazon S3                                              |
| Access mechanism      | Datashare                       | External schema and external tables                    |
| Catalog               | Redshift database metadata      | Often AWS Glue Data Catalog                            |
| Compute               | Consumer warehouse              | Spectrum and Redshift compute, depending on deployment |
| Common use case       | Multi-warehouse analytics       | Data lake analytics                                    |
| Data copying required | No                              | No                                                     |
| Governance            | Datashare permissions and RBAC  | IAM, Lake Formation and database permissions           |
| Cost model            | Compute and applicable transfer | Deployment-specific compute and scan charges           |

Data Sharing can also expose supported data lake objects, so the two capabilities are not necessarily mutually exclusive.

For example:

[data-warehouse-diagram:rs-share-spectrum]

This allows an enterprise to combine lake-based analytics with independently scalable warehouse compute.

## 19. Common interview questions and answers

| Question                                               | Answer                                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Does Data Sharing copy the entire dataset?             | No. Independent persistent copies are not required.                                           |
| Who pays for the underlying shared storage?            | The producer.                                                                                 |
| Who pays for consumer queries?                         | The consumer warehouse.                                                                       |
| Does the producer execute consumer analytical queries? | No. Consumer compute executes those queries.                                                  |
| Can two consumers have different compute sizes?        | Yes.                                                                                          |
| Can provisioned Redshift share data with Serverless?   | Yes, on supported configurations.                                                             |
| Can one warehouse be both producer and consumer?       | Yes.                                                                                          |
| Is Data Sharing always read-only?                      | No. Supported multi-warehouse writes are available.                                           |
| Can consumers join shared data with local tables?      | Yes.                                                                                          |
| Are producer changes immediately available?            | Committed changes are available to new consumer transactions.                                 |
| Is cross-account sharing supported?                    | Yes, with authorization and association.                                                      |
| Is cross-region sharing supported?                     | Yes, in supported Regions.                                                                    |
| Is same-region sharing free?                           | There is no additional sharing transfer charge, but normal compute and storage charges apply. |
| Can a consumer access an unshared producer table?      | No, not through that datashare.                                                               |
| Can a producer revoke access?                          | Yes.                                                                                          |
| Can Data Sharing replace disaster recovery?            | No.                                                                                           |
| Does Data Sharing eliminate the need for WLM?          | No.                                                                                           |
| Does Data Sharing always reduce total costs?           | No. Additional compute can outweigh storage savings.                                          |
| Can Data Sharing provide compute isolation?            | Yes.                                                                                          |
| Does it provide complete data dependency isolation?    | No.                                                                                           |

## 20. Interview-ready answer

**Amazon Redshift Data Sharing is a zero-copy data access capability that allows multiple provisioned Redshift clusters and Serverless workgroups to access the same live dataset across namespaces, AWS accounts and Regions.**

It leverages Redshift's separation of compute and storage. A producer creates a logical datashare, adds selected schemas, tables or views, and grants access to consumer namespaces or AWS accounts. Consumers create databases from the datashare and use their own compute resources to execute queries.

The primary advantage is workload isolation. For example, an enterprise can maintain a central ETL warehouse and separate BI, finance, risk and data science warehouses without replicating the underlying dataset. Each warehouse can scale and manage its compute independently.

For cross-account sharing, the producer account must authorize the share and the consumer account must associate it with the appropriate warehouse. Cross-region sharing is also supported, although it introduces additional latency and data transfer charges.

Security is implemented through producer-side object permissions, AWS IAM authorization, namespace access and consumer-side role-based access control. I would use `WITH PERMISSIONS` for granular consumer object access and restricted views for sensitive data.

The producer pays for the underlying storage, while consumers pay for their own compute and applicable cross-region data transfer.

Modern Redshift also supports controlled multi-warehouse writes, although read-only sharing remains preferable for most analytical workloads.

The main production considerations are producer dependency, schema evolution, cross-region costs, security governance, consumer sizing and concurrent write conflicts.

**Redshift Data Sharing supports one authoritative dataset with multiple independently scalable compute warehouses, governed by explicit permissions and data contracts.**

### Official AWS documentation

The SQL and CLI examples above use illustrative identifiers and have not been executed against a live AWS environment. Capacity estimates, performance numbers and pricing calculations are illustrative rather than measured production results.

For implementation reference:

- [Redshift Data Sharing overview](https://docs.aws.amazon.com/redshift/latest/dg/datashare-overview.html)
- [Sharing data within an AWS account](https://docs.aws.amazon.com/redshift/latest/dg/within-account.html)
- [Cross-account Data Sharing](https://docs.aws.amazon.com/redshift/latest/dg/across-account.html)
- [Cross-region Data Sharing](https://docs.aws.amazon.com/redshift/latest/dg/across-region.html)
- [Managing datashare permissions](https://docs.aws.amazon.com/redshift/latest/dg/writes-managing-permissions.html)
- [Multi-warehouse writes](https://docs.aws.amazon.com/redshift/latest/dg/getting-started-datashare-writes.html)
- [Data Sharing considerations and limitations](https://docs.aws.amazon.com/redshift/latest/dg/datashare-considerations.html)
- [Amazon Redshift pricing](https://aws.amazon.com/redshift/pricing/)
