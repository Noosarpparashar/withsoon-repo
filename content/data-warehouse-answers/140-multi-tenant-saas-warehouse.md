# How would you design a multi-tenant data warehouse for a SaaS product?

A multi-tenant data warehouse is an analytical platform that serves multiple customers (tenants) while ensuring that each customer can securely access their own data, receive predictable query performance, and scale independently without negatively affecting other customers.

Unlike a traditional enterprise data warehouse, a SaaS data warehouse must treat **tenant isolation, workload isolation, cost attribution, automated provisioning, and tenant lifecycle management as fundamental architectural requirements.**

My preferred approach would be a **hybrid multi-tenant architecture** that combines shared infrastructure for small and medium-sized tenants with dedicated storage or compute resources for large, premium, or regulated tenants.

This provides a balance between:

- Data security and privacy
- Infrastructure utilization
- Operational complexity
- Performance isolation
- Scalability
- Tenant-specific customization
- Cost efficiency
- Regulatory compliance

## 1. Understand the requirements and estimate the scale

Before selecting a tenancy model, I would understand the customer distribution, workload characteristics, contractual SLAs, and regulatory requirements.

### 1.1 Example business scenario

Assume we are building an analytical platform for a financial SaaS product that manages loans, leases, customers, payments, invoices, and financial transactions.

| Parameter                   | Assumed requirement                      |
| --------------------------- | ---------------------------------------- |
| Total tenants               | 5,000                                    |
| Small tenants               | 4,500                                    |
| Medium tenants              | 450                                      |
| Enterprise tenants          | 50                                       |
| Total warehouse data        | 500 TB                                   |
| Daily ingestion             | 5 TB                                     |
| Registered analytical users | 100,000                                  |
| Peak concurrent users       | 5,000                                    |
| Data freshness SLA          | 5 minutes                                |
| Dashboard P95 response time | Under 3 seconds                          |
| Ad hoc query target         | Under 30 seconds for supported workloads |
| Availability target         | 99.99%                                   |

These figures are illustrative design assumptions rather than measured production requirements.

### 1.2 Tenant distribution

A common challenge in SaaS architecture is that data volumes and query workloads are not evenly distributed among customers.

[data-warehouse-diagram:dw-tenant-distribution]

| Class | Tenants | Customer share | Stored data | Data share |
| --- | --- | --- | --- | --- |
| Small | 4,500 | ninety percent | fifty TB | ten percent |
| Medium | 450 | nine percent | one hundred TB | twenty percent |
| Enterprise | fifty | one percent | 350 TB | seventy percent |

In this example, only 1% of customers generate 70% of the stored data.

If all tenants share the same storage layout, ingestion pipelines, compute resources, and query queues, large customers could significantly degrade the experience of smaller customers.

Therefore, tenant count alone is not sufficient for capacity planning. I would also measure data volume, ingestion rate, query frequency, compute consumption, concurrency, and growth rate per tenant.

## 2. High-level multi-tenant warehouse architecture

The control plane governs tenant placement, identity, provisioning, policies, and resource management across all data-plane components.

[data-warehouse-diagram:dw-tenant-architecture]

I would divide the architecture into two major components.

### 2.1 Control plane

The control plane manages the SaaS platform itself.

Responsibilities include tenant registration, authentication, authorization, subscription management, warehouse routing, resource provisioning, quota enforcement, usage metering, onboarding, offboarding, and auditing.

### 2.2 Data plane

The data plane processes and serves customer data.

Responsibilities include CDC ingestion, batch and streaming processing, data lake storage, warehouse transformations, analytical queries, dashboard serving, and data exports.

This separation allows the platform to provision or migrate individual tenants without redesigning the entire analytical system.

## 3. Would you use separate databases, schemas, or shared tables?

There are four major approaches to multi-tenant warehouse design.

### 3.1 Shared database, shared schema, shared tables — Pool model

All tenants share the same database, schemas, and tables. Every tenant-owned record contains a `tenant_id` column.

#### Example table

```sql
CREATE TABLE fact_transactions (
    tenant_id        VARCHAR(50) NOT NULL,
    transaction_id   BIGINT NOT NULL,
    customer_id      BIGINT,
    transaction_date DATE,
    amount           DECIMAL(18, 2),
    status           VARCHAR(30),
    updated_at       TIMESTAMP,
    PRIMARY KEY (tenant_id, transaction_id)
);
```

Example data:

| tenant_id | transaction_id | customer_id | amount |
| --------- | -------------- | ----------- | ------ |
| tenant_A  | 101            | 1001        | 5000   |
| tenant_A  | 102            | 1002        | 3000   |
| tenant_B  | 101            | 1001        | 8000   |
| tenant_C  | 101            | 1005        | 12000  |

Notice that the same transaction ID can exist for multiple tenants.

Therefore, the logical business key must be:

```text
(tenant_id, transaction_id)
```

Some analytical warehouses do not enforce primary key constraints, so uniqueness must also be enforced through ingestion logic and data quality checks.

#### Advantages

- Lowest infrastructure cost.
- High resource utilization.
- Simple centralized schema management.
- Easy onboarding of thousands of tenants.
- Simplified platform-wide analytics.
- Common transformation and deployment pipelines.

#### Disadvantages

- Higher risk of cross-tenant data leakage if policies are incorrectly implemented.
- Shared compute resource contention.
- Tenant-specific deletion and restoration are more complicated.
- Large tenants may introduce data skew.
- Tenant-specific schema customization is difficult.

#### When would I use it?

For thousands of small tenants with similar data models, moderate workloads, and no contractual requirement for dedicated infrastructure.

### 3.2 Shared database, separate schemas — Bridge model

Each tenant receives its own schema within a shared database.

Example:

```sql
CREATE SCHEMA tenant_a;
CREATE SCHEMA tenant_b;
CREATE SCHEMA tenant_c;
```

Tables:

```text
warehouse.tenant_a.fact_transactions
warehouse.tenant_a.dim_customers
warehouse.tenant_a.fact_payments

warehouse.tenant_b.fact_transactions
warehouse.tenant_b.dim_customers
warehouse.tenant_b.fact_payments
```

Tenant-specific permissions can be assigned at the schema level.

#### Advantages

- Stronger logical separation than shared tables.
- Easier tenant-specific permissions.
- Easier tenant-level data exports and deletion.
- Supports tenant-specific tables and extensions.
- Reduced dependence on row-level filtering for every table.

#### Disadvantages

- Thousands of schemas and tables create metadata overhead.
- Schema changes must be propagated across tenants.
- More complicated deployment and version management.
- Compute resources may still be shared.
- Cross-tenant analytics become more complicated.

For example, if there are 5,000 tenants and 100 tables per tenant:

**Five thousand tenants × one hundred tables = five hundred thousand catalog tables.**

Managing half a million tables can introduce significant catalog, deployment, and maintenance complexity.

#### When would I use it?

For medium-sized customers requiring logical separation, customized datasets, or simplified tenant-level data administration.

### 3.3 Separate databases on shared infrastructure

Each tenant receives a separate database, but the databases operate within the same warehouse infrastructure or account.

#### Advantages

- Stronger database-level administrative boundaries.
- Easier database-level permissions.
- Simplified tenant-specific data organization.
- Greater flexibility for individual tenant configurations.
- Easier logical data migration.

#### Disadvantages

- Increased database management overhead.
- Potential platform limits on database count.
- Shared compute can still cause noisy-neighbor problems.
- Database-level backup and restoration capabilities vary by platform.

**Important:** Separate databases do not necessarily provide physical infrastructure isolation.

For example, two databases within the same Redshift cluster can still compete for CPU, memory, and network resources.

### 3.4 Dedicated warehouse or infrastructure per tenant — Silo model

Each enterprise tenant receives dedicated analytical infrastructure.

Depending on the platform and isolation requirements, this could mean:

- Dedicated Amazon Redshift cluster or serverless environment.
- Dedicated Snowflake account or database with dedicated virtual warehouses.
- Dedicated BigQuery project, datasets, and reservation capacity.
- Dedicated storage buckets, encryption keys, and cloud accounts where necessary.

#### Advantages

- Highest potential level of tenant isolation.
- Independent scaling.
- Strong workload isolation.
- Easier resource-level cost attribution.
- Independent maintenance and recovery strategies.
- Supports strict regulatory requirements.
- Tenant-specific performance guarantees.

#### Disadvantages

- Higher infrastructure cost.
- Lower utilization for inactive tenants.
- More resources to provision and monitor.
- More complicated deployment and fleet management.
- Potential configuration drift.

Dedicated compute alone should not be confused with complete security or physical infrastructure isolation. The storage, identity, administrative, encryption, and network boundaries must also satisfy the customer's requirements.

### 3.5 Comparison of tenancy models

| Factor                   | Shared tables | Separate schemas      | Separate databases | Dedicated infrastructure |
| ------------------------ | ------------- | --------------------- | ------------------ | ------------------------ |
| Infrastructure cost      | Very low      | Low                   | Medium             | High                     |
| Logical data isolation   | Policy-based  | High                  | Higher             | Highest potential        |
| Compute isolation        | Low           | Low                   | Low if shared      | High                     |
| Onboarding complexity    | Very low      | Low                   | Medium             | High                     |
| Schema maintenance       | Easy          | Moderate              | Difficult          | Difficult                |
| Tenant customization     | Low           | Medium                | High               | High                     |
| Tenant data deletion     | Complex       | Easier                | Easier             | Easiest logically        |
| Tenant-specific recovery | Complex       | Moderate              | Platform-dependent | More flexible            |
| Cross-tenant analytics   | Easy          | Moderate              | Difficult          | Difficult                |
| Suitable tenant count    | Thousands     | Hundreds to thousands | Tens to hundreds   | Selected tenants         |

Pool, bridge and silo are established SaaS isolation patterns. Bridge broadly combines shared and isolated components; separate schemas are one implementation choice, not its universal definition. [AWS SaaS bridge model](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/bridge-model.html).

### 3.6 My recommended approach: Hybrid tenancy

| Tenant category      | Storage model                                | Compute model                             |
| -------------------- | -------------------------------------------- | ----------------------------------------- |
| Free / Trial         | Shared tables                                | Limited shared compute                    |
| Standard             | Shared tables                                | Shared compute                            |
| Professional         | Shared tables or separate schemas            | Higher-priority compute pool              |
| Enterprise           | Separate database or shared governed storage | Dedicated compute                         |
| Regulated enterprise | Dedicated data environment                   | Dedicated compute and security boundaries |

I would avoid creating a separate warehouse for every customer. Instead, I would start with pooled resources and progressively increase isolation based on workload, security, and contractual requirements.

A tenant should be able to move between these models without changing the SaaS application interface.

[data-warehouse-diagram:dw-tenant-models]

## 4. How would you isolate tenant data?

Tenant isolation must be enforced throughout the entire data lifecycle, not just at the warehouse query layer.

A tenant should never be able to access another tenant's data because of a missing SQL filter, incorrect join, application bug, misconfigured dashboard, or improperly scoped storage permission.

### 4.1 Propagate tenant identity throughout the architecture

Every event, CDC record, file, transformation, fact table, and tenant-specific dimension should have an associated tenant identity.

For example, an event entering Kafka:

```json
{
  "tenant_id": "tenant_1001",
  "event_id": "evt_827819",
  "event_type": "payment_received",
  "source": "payments_db",
  "event_timestamp": "2026-12-13T10:30:00Z",
  "payload": {
    "payment_id": 501,
    "customer_id": 2001,
    "amount": "25000.00",
    "currency": "INR"
  }
}
```

The tenant ID should be derived from a trusted source, such as an authenticated connector identity, registered source database, or verified application identity.

I would not blindly trust a tenant ID supplied in the event payload by an external customer.

[data-warehouse-diagram:dw-tenant-identity]

Missing, unknown, or mismatched tenant identities should cause records to be quarantined rather than assigned to a default tenant.

### 4.2 Isolate tenants in the data lake

For an S3-based data lake, I could organize data using tenant-scoped prefixes.

```text
s3://saas-data-lake/
    raw/
        tenant_id=1001/
            payments/
                year=2026/month=12/day=13/
            customers/
            loans/

        tenant_id=1002/
            payments/
            customers/
            loans/
```

For large or regulated tenants:

```text
s3://saas-tenant-1001-prod/
s3://saas-tenant-1002-prod/
```

Isolation mechanisms would include IAM policies, bucket policies, scoped credentials, encryption, restricted catalog permissions, private network access, and audit logging.

However, **an S3 prefix by itself is not a security boundary**. Access policies must explicitly enforce that boundary.

[data-warehouse-diagram:dw-tenant-lake]

For thousands of small tenants, I might combine their data into regional or tenant-bucketed Iceberg tables to avoid excessive partitions and small files. Those shared tables should only be accessible through trusted processing engines and governed query interfaces.

### 4.3 Implement tenant-aware dimensional modeling

Every tenant-owned fact and dimension table must carry the tenant identity.

```sql
CREATE TABLE dim_customer (
    tenant_id       VARCHAR(50),
    customer_id     BIGINT,
    customer_name   VARCHAR(200),
    customer_type   VARCHAR(50),
    effective_from  TIMESTAMP,
    effective_to    TIMESTAMP,
    is_current      BOOLEAN
);
```

```sql
CREATE TABLE fact_payment (
    tenant_id       VARCHAR(50) NOT NULL,
    payment_id      BIGINT NOT NULL,
    customer_id     BIGINT,
    payment_date    DATE,
    amount          DECIMAL(18, 2),
    source_sequence BIGINT NOT NULL
);
```

#### Incorrect join

```sql
SELECT
    p.payment_id,
    c.customer_name,
    p.amount
FROM fact_payment p
JOIN dim_customer c
    ON p.customer_id = c.customer_id;
```

This can join a payment belonging to Tenant A with a customer belonging to Tenant B.

#### Correct join

```sql
SELECT
    p.payment_id,
    c.customer_name,
    p.amount
FROM fact_payment p
JOIN dim_customer c
    ON p.tenant_id = c.tenant_id
   AND p.customer_id = c.customer_id
   AND c.is_current = TRUE;
```

The displayed is_current join is for current customer attributes and requires at most one current row per tenant/customer. It is not a historical as-of join: replace the current filter with the payment event-time validity interval (including the documented open-end convention), or join a tenant-scoped version key resolved during ingestion. Reject overlapping versions; adding is_current to an old-date lookup would drop legitimate historical matches.

This principle also applies to:

- Primary and foreign keys.
- MERGE and UPSERT conditions.
- Deduplication keys.
- Window function partitions.
- Aggregations.
- CDC ordering and checkpoints.
- Historical backfills.
- Data quality reconciliation.

#### Incorrect deduplication

```text
ROW_NUMBER() OVER (
    PARTITION BY payment_id
    ORDER BY updated_at DESC
)
```

#### Correct deduplication

```text
ROW_NUMBER() OVER (
    PARTITION BY tenant_id, payment_id
    ORDER BY source_sequence DESC
)
```

Using the source change sequence, where available, is generally more reliable than relying solely on timestamps for ordering CDC updates.

[data-warehouse-diagram:dw-tenant-keys]

### 4.4 Implement tenant-aware incremental processing

Consider a CDC-based warehouse MERGE.

An incorrect implementation would be:

```sql
MERGE INTO fact_payment t
USING staging_payment s
ON t.payment_id = s.payment_id
WHEN MATCHED THEN
    UPDATE SET amount = s.amount;
```

A payment belonging to one tenant could overwrite another tenant's payment.

A correct conceptual implementation would be:

```sql
MERGE INTO fact_payment t
USING staging_payment s
ON  t.tenant_id = s.tenant_id
AND t.payment_id = s.payment_id

WHEN MATCHED AND s.source_sequence > t.source_sequence THEN
    UPDATE SET amount = s.amount,
        customer_id = s.customer_id,
        payment_date = s.payment_date,
        source_sequence = s.source_sequence

WHEN NOT MATCHED THEN
    INSERT (
        tenant_id,
        payment_id,
        customer_id,
        payment_date,
        amount,
        source_sequence
    )
    VALUES (
        s.tenant_id,
        s.payment_id,
        s.customer_id,
        s.payment_date,
        s.amount,
        s.source_sequence
    );
```

The revised canonical payment projection carries source_sequence and rejects stale updates in its tenant-qualified MERGE. The staging input must contain one valid full-state row per tenant/payment, with a non-null comparable source sequence, complete identity scope and conflicting equal-version payloads rejected. Source sequences from unrelated databases/partitions cannot be compared as one order without a source-generation contract. Additional source-instance keys may be necessary within a tenant.

These are logical examples for independent engine deployments, not a script that creates every displayed fact_payment variant sequentially. The MERGE uses generic target-alias/conditional-match syntax; adapt it to the engine, including Redshift's unaliased-target grammar. Handle deletes with replay-safe tombstone/version retention to prevent old inserts resurrecting a deleted row. Scope all repair, deduplication and checkpoint state by tenant as well.

The exact MERGE syntax may vary across warehouses. These minimal payment examples assume one validated currency/amount basis per tenant; a multi-currency product must carry currency through facts, aggregate keys and reporting conversion rather than adding unlike amounts. Missing authoritative amounts are exceptions, while a known absence of activity can be zero after completeness checks.

### 4.5 Isolate tenants throughout the platform

| Component       | Isolation mechanism                                      |
| --------------- | -------------------------------------------------------- |
| Source database | Tenant-scoped CDC credentials                            |
| Kafka           | ACLs, trusted producers, dedicated topics where required |
| S3 / GCS        | IAM policies, buckets, prefixes                          |
| Iceberg         | Catalog and engine-level access controls                 |
| Spark           | Scoped credentials, workload pools                       |
| Warehouse       | RLS, schemas, databases, roles                           |
| BI dashboards   | Tenant-specific user identity and RLS                    |
| Redis           | Authorization-aware cache namespaces                     |
| APIs            | Verified tenant identity and authorization               |
| Exports         | Tenant-scoped storage and signed URLs                    |
| Backups         | Restricted access and tenant-aware restoration           |
| Monitoring      | Restricted logs and operational metadata                 |

The objective is **defense in depth**. A failure at one layer should not automatically expose another tenant's data.

## 5. How would you implement tenant-specific access policies?

I would combine four security mechanisms:

1. Role-Based Access Control (RBAC).
2. Row-Level Security (RLS).
3. Column-Level Security and dynamic data masking.
4. Context-based authorization.

Authentication determines who the user is. Authorization determines what the user can do. Tenant isolation determines whose resources the user is allowed to access.

These are related but distinct concerns.

### 5.1 Authentication and tenant context

When a user logs in, the identity provider issues a signed token.

Example JWT claims:

```json
{
  "sub": "user_567",
  "tenant_id": "tenant_1001",
  "roles": [
    "finance_analyst"
  ]
}
```

The query gateway validates the token signature, issuer, audience, expiration, and current tenant membership.

It then establishes a trusted query execution context.

[data-warehouse-diagram:dw-tenant-access]

Validate identity/token → validate current tenant membership → resolve permitted role/actions → establish restricted warehouse identity/context → enforce row and column policy → return only authorized results.

The application must never allow a user to impersonate another tenant simply by modifying an HTTP header, URL parameter, or request body.

### 5.2 Implement Role-Based Access Control

Within each tenant, different users may have different responsibilities.

| Role                   | Permissions                                      |
| ---------------------- | ------------------------------------------------ |
| Tenant administrator   | Manage tenant users and permissions              |
| Finance analyst        | View financial transactions and reports          |
| Operations analyst     | View operational metrics                         |
| Executive              | View aggregated business KPIs                    |
| Auditor                | Read-only access to permitted historical records |
| Data exporter          | Export approved datasets                         |
| Platform administrator | Restricted infrastructure administration         |

For example, a finance analyst belonging to Tenant A should not automatically have access to the financial data of Tenant B.

The authorization model is effectively:

**Allowed access = authenticated tenant scope intersected with permitted role/actions.**

I would maintain a centralized entitlement model.

```text
user_tenant_role_mapping

user_id    tenant_id    role
---------------------------------------
user_101   tenant_A     finance_analyst
user_102   tenant_A     administrator
user_201   tenant_B     finance_analyst
user_301   tenant_C     auditor
```

For users belonging to multiple organizations, the active tenant context must be explicitly resolved and validated.

### 5.3 Implement Row-Level Security

Row-Level Security ensures that the warehouse automatically filters rows based on the authenticated identity or trusted execution context.

Without RLS, a developer might accidentally execute:

```sql
SELECT *
FROM fact_payment;
```

With correctly implemented RLS, the warehouse should return only the rows that the current principal is authorized to access.

[data-warehouse-diagram:dw-tenant-rls]

The underlying sample contains Tenant A amounts **five thousand and three thousand**, Tenant B **eight thousand**, and Tenant C **twelve thousand**. A correctly restricted Tenant A principal sees only its two rows, totaling **eight thousand**; a tenant predicate in the submitted SELECT is not required for that policy protection.

#### Amazon Redshift example

Redshift supports RLS predicates attached to appropriately restricted principals. The session-context example below requires a trusted SQL execution boundary and an attached policy; creating the predicate alone is insufficient. [Redshift RLS policy reference](https://docs.aws.amazon.com/redshift/latest/dg/r_CREATE_RLS_POLICY.html).

```sql
CREATE RLS POLICY tenant_isolation_policy
WITH (tenant_id VARCHAR(50))
USING (
    tenant_id = current_setting('app_context.tenant_id')
);
```

Enable RLS:

```sql
ALTER TABLE fact_payment
ROW LEVEL SECURITY ON;
```

Attach the policy:

```sql
ATTACH RLS POLICY tenant_isolation_policy
ON fact_payment
TO ROLE tenant_analytics_role;
```

A trusted application gateway can establish session context using a statement such as:

```sql
SET app_context.tenant_id TO 'tenant_1001';
```

Queries from the restricted session will then be subject to the attached RLS policy.

**Critical security consideration:** This approach is suitable when the application controls SQL execution and tenants cannot arbitrarily change session context. If tenants have unrestricted SQL access, a mutable session variable must not be treated as a trusted security identity. In that scenario, I would bind policies to authenticated database identities or appropriately scoped roles.

Connection pools must clear/reset context, roles and session parameters on release and validate freshly established identity on reuse; failed initialization must deny query execution. Do not give tenant principals superuser, security-administration or RLS-bypass privileges. Test actual engine owner/invoker, base-table, view, sharing and export paths; the examples are not a completed security deployment.

### 5.4 Snowflake row access policy

Snowflake row access policies can use protected entitlement mappings. The policy-owner role must have required mapping access, while tenants cannot modify mappings or policies. [Snowflake row access policies](https://docs.snowflake.com/en/user-guide/security-row-intro).

Example entitlement table:

```sql
CREATE TABLE security.tenant_role_mapping (
    tenant_id VARCHAR,
    role_name VARCHAR
);
```

Example mappings:

| tenant_id   | role_name           |
| ----------- | ------------------- |
| tenant_1001 | TENANT_1001_ANALYST |
| tenant_1002 | TENANT_1002_ANALYST |
| tenant_1003 | TENANT_1003_ANALYST |

Create a policy:

```sql
CREATE ROW ACCESS POLICY security.tenant_policy
AS (row_tenant_id VARCHAR)
RETURNS BOOLEAN ->
EXISTS (
    SELECT 1
    FROM security.tenant_role_mapping m
    WHERE m.tenant_id = row_tenant_id
      AND m.role_name = CURRENT_ROLE()
);
```

Attach the policy:

```sql
ALTER TABLE analytics.fact_payment
ADD ROW ACCESS POLICY security.tenant_policy
ON (tenant_id);
```

If the active role is `TENANT_1001_ANALYST`, the query returns rows belonging to Tenant 1001.

For more complex role hierarchies, the policy can be designed around supported role-membership functions rather than exact current-role matching.

The mapping table and policy administration privileges must be inaccessible to ordinary tenants.

### 5.5 BigQuery row access policies

BigQuery row access policies combine row filters with IAM. Account for all granted policy paths and privileged access, rather than assuming one new filter removes broader grants. [BigQuery row-level security](https://cloud.google.com/bigquery/docs/managing-row-level-security).

```sql
CREATE ROW ACCESS POLICY tenant_1001_policy
ON `saas_prod.analytics.fact_payment`
GRANT TO (
    "group:tenant1001-analysts@example.com"
)
FILTER USING (
    tenant_id = 'tenant_1001'
);
```

For thousands of tenants, I would evaluate identity-to-tenant mapping policies, tenant-specific authorized views, or separate datasets rather than automatically creating thousands of policies on every table.

Platform quotas, policy evaluation overhead, and administrative complexity must be considered.

With a shared unrestricted service account, the warehouse cannot infer the end user's tenant. Arbitrary tenant SQL must instead execute under suitably scoped identities/policies; a trusted gateway must validate tenant membership and restrict the complete query/resource surface. An HTTP tenant header or a user-editable session variable is not an independent security boundary.

### 5.6 Column-level security and dynamic data masking

Even within a tenant, not every user should see sensitive information.

Consider a customer table containing:

```text
tenant_id
customer_id
customer_name
email
phone_number
national_id
bank_account_number
outstanding_balance
```

Different roles receive different representations.

| Column              | Authorized finance administrator | Operations analyst              |
| ------------------- | -------------------------------- | ------------------------------- |
| Customer name       | Rahul Sharma                     | Rahul Sharma                    |
| Phone               | 9876543210                       | XXXXXX3210                      |
| National ID         | Full value where permitted       | Masked                          |
| Bank account        | Full value where permitted       | XXXX1234                        |
| Outstanding balance | ₹5,00,000                        | Restricted or permitted by role |

Platform mechanisms include Redshift dynamic data masking, Snowflake masking policies, and BigQuery policy tags and data masking.

RLS determines which rows can be accessed. Column security determines which columns or representations of those columns can be accessed.

### 5.7 Prevent cross-tenant leakage through caching

A common security vulnerability occurs when query results are cached using only the SQL text.

#### Incorrect cache key

```text
cache_key = hash(sql_query)
```

Tenant A executes:

```sql
SELECT SUM(amount) FROM fact_payment;
```

Tenant B executes the same SQL. An incorrectly designed cache might return Tenant A's result.

#### Correct cache key

```python
import hashlib
import json

cache_context = {
    "tenant_id": tenant_id,
    "authorization_scope": authorization_scope,
    "policy_version": policy_version,
    "normalized_query": normalized_query,
    "query_parameters": query_parameters,
    "data_version": data_version,
    "execution_scope": execution_scope,
}
cache_key = hashlib.sha256(
    json.dumps(cache_context, sort_keys=True, separators=(",", ":"), allow_nan=False)
        .encode("utf-8")
).hexdigest()
```

Reauthorize before serving cached results and invalidate policy, membership and placement changes. The structured key example assumes canonical JSON-compatible trusted fields; execution_scope includes the warehouse/database/region and placement epoch, and data_version identifies the queried publication. A hash does not validate those inputs. Apply suitable TTLs, encryption and restricted cache administration.

[data-warehouse-diagram:dw-tenant-cache]

### 5.8 Security validation and automated testing

Every warehouse deployment should include automated tenant isolation tests.

| Test scenario                                 | Expected result                    |
| --------------------------------------------- | ---------------------------------- |
| Tenant A queries its data                     | Success                            |
| Tenant A queries Tenant B records             | No unauthorized records            |
| Tenant A modifies requested tenant ID         | Request rejected                   |
| SQL query omits tenant filter                 | RLS still protects data            |
| User changes database role without permission | Access denied                      |
| Connection reused by another tenant           | Previous context cleared           |
| Tenant A requests cached Tenant B report      | Access denied                      |
| Tenant A queries historical snapshots         | Only authorized data, if permitted |
| User loses tenant membership                  | Access revoked                     |
| Unauthorized cross-tenant export              | Access denied                      |

I would treat a confirmed cross-tenant data exposure as a critical security incident, not as an ordinary application defect.

## 6. How would you handle tenants with significantly different data volumes?

Tenant workloads in SaaS systems frequently follow a highly uneven distribution.

A small tenant may generate 1,000 transactions per day, while a large enterprise tenant generates hundreds of millions of events.

Managing these tenants identically is inefficient.

### 6.1 Classify tenants based on resource consumption

| Metric              | Small tenant | Medium tenant   | Enterprise tenant   |
| ------------------- | ------------ | --------------- | ------------------- |
| Stored data         | 10 GB        | 250 GB          | 10 TB               |
| Daily ingestion     | 100 MB       | 10 GB           | 500 GB              |
| Peak active queries | 5            | 30              | 300                 |
| Storage model       | Pooled       | Pooled / bridge | Pooled or dedicated |
| Compute model       | Shared       | Isolated pool   | Dedicated           |

These are independent illustrative placement thresholds, not the averages implied by the earlier five-hundred-TB population. That population averages approximately **eleven GB/small tenant**, **222 GB/medium tenant** and **seven TB/enterprise tenant** in decimal units. Actual classification should use measured workload behavior.

I would classify tenants using storage size, ingestion throughput, CPU or slot consumption, memory pressure, query frequency, P95 latency, SLA requirements, and data growth.

Subscription tier is one input, but it should not be the only input.

### 6.2 Implement tier-based workload placement

Instead of placing all 5,000 tenants into a single shared environment, I would create multiple regional or workload-based pools, sometimes called tenant cells.

For example:

```text
pool_india_standard_01
pool_india_standard_02
pool_europe_standard_01
pool_europe_premium_01
pool_us_enterprise_01
dedicated_tenant_5001
```

Each cell has a limited capacity and failure blast radius.

A warehouse outage affecting one cell should not necessarily affect every tenant in the SaaS platform.

[data-warehouse-diagram:dw-tenant-cells]

### 6.3 Design tenant-aware data partitioning

The optimal physical organization depends on the warehouse platform and query patterns.

#### BigQuery

For a shared transaction table, I might use date partitioning and tenant-first clustering.

```sql
CREATE TABLE `saas_prod.analytics.fact_payment` (
    tenant_id STRING,
    payment_id INT64,
    payment_date DATE,
    customer_id INT64,
    amount NUMERIC
)
PARTITION BY payment_date
CLUSTER BY tenant_id, customer_id
OPTIONS (
    require_partition_filter = TRUE
);
```

Typical query:

```sql
SELECT SUM(amount)
FROM `saas_prod.analytics.fact_payment`
WHERE tenant_id = 'tenant_1001'
  AND payment_date BETWEEN '2026-12-01'
                       AND '2026-12-13';
```

Date partitioning reduces the number of partitions scanned, while clustering can reduce the amount of relevant data read within those partitions.

The explicit tenant filter improves pruning opportunities but does not replace access policies.

#### Snowflake

Snowflake automatically creates micro-partitions. For sufficiently large tables with selective tenant and date predicates, I would evaluate clustering keys.

```sql
ALTER TABLE fact_payment
CLUSTER BY (tenant_id, payment_date);
```

The key order should be benchmarked against the actual workload because a tenant-first layout is not optimal for every query pattern.

I would also evaluate the maintenance cost of automatic clustering.

#### Amazon Redshift

Possible table design:

```sql
CREATE TABLE fact_payment (
    tenant_id       VARCHAR(50),
    payment_id      BIGINT,
    customer_key    BIGINT,
    payment_date    DATE,
    amount          DECIMAL(18,2)
)
DISTSTYLE AUTO
COMPOUND SORTKEY (tenant_id, payment_date);
```

An alternative is distributing by a globally well-distributed customer or loan key when it improves frequent joins.

#### Why not always use tenant_id as a distribution key?

Suppose one tenant owns 70% of all rows.

If Redshift distributes the table by `tenant_id`, all rows for that tenant are assigned to the same distribution slice.

[data-warehouse-diagram:dw-tenant-skew]

The supplied eight-slice illustration is **seventy-four, four, four, four, four, four, three and three percent**, totaling one hundred percent. It is a chosen skew scenario, not a deterministic output from merely assigning one tenant seventy percent of rows.

One slice becomes the bottleneck while the remaining slices are underutilized.

Therefore, I would distinguish between:

| Concept               | Purpose                               |
| --------------------- | ------------------------------------- |
| Tenant ID             | Security and logical ownership        |
| Partition key         | Data pruning and lifecycle management |
| Sort / clustering key | Efficient filtering                   |
| Distribution key      | Balanced parallel processing          |

They do not necessarily need to be the same column.

### 6.4 Handle tenant skew in Spark transformations

If a Spark pipeline processes multiple tenants, repartitioning exclusively by tenant ID may create heavily skewed tasks.

```python
df.repartition(200, "tenant_id")
```

A dominant tenant could send most of the data to one shuffle partition.

For operations that support distributing work by a finer-grained key, I could use:

```python
from pyspark.sql import functions as F

df = df.withColumn(
    "bucket_id",
    F.pmod(F.xxhash64("transaction_id"), F.lit(32))
)
df = df.repartition(200, "tenant_id", "bucket_id")
```

Large tenants are now distributed across multiple partitions.

For aggregations requiring a single result per tenant, I would use partial aggregation followed by a second aggregation. For joins, I would evaluate adaptive query execution, skew-join handling, broadcasting small dimensions, or targeted salting.

Salting must preserve join and aggregation correctness and should not be applied indiscriminately.

[data-warehouse-diagram:dw-tenant-spark]

### 6.5 Migrate large tenants to dedicated environments

I would build tenant placement as a configurable capability from the beginning.

Example tenant registry:

| tenant_id | tier       | region | warehouse_pool | storage_model |
| --------- | ---------- | ------ | -------------- | ------------- |
| 1001      | Standard   | India  | pool_01        | Shared        |
| 1002      | Premium    | EU     | pool_eu_02     | Shared        |
| 1003      | Enterprise | US     | dedicated_1003 | Dedicated     |

The application resolves the warehouse location dynamically.

```python
def execute_tenant_query(auth_context, query):
    tenant_id = resolve_authorized_tenant(auth_context)
    config = tenant_registry.get_active(tenant_id)
    with warehouse_router.connection(config.warehouse_pool) as warehouse:
        return execute_with_authorization(
            warehouse=warehouse,
            tenant_id=tenant_id,
            query=query
        )
```

#### Migration process

1. Provision the destination warehouse environment.
2. Deploy the appropriate schema and security policies.
3. Capture a consistent source watermark.
4. Copy the tenant's historical data.
5. Replay CDC changes generated after the watermark.
6. Validate row counts, checksums, and financial aggregates.
7. Catch up the destination to the source.
8. Atomically update the tenant routing configuration.
9. Monitor the new environment and retain a controlled rollback path.
10. Remove the old copy after the approved retention period.

Tenant migration should preserve the customer-facing interface. Routing cutover needs a versioned placement epoch, fenced writers and a strategy for in-flight queries/cache invalidation. Retire old credentials or drain sessions under policy, reconcile a common snapshot/CDC boundary and define how writes after cutover are handled during rollback; switching a registry pointer alone is insufficient.

[data-warehouse-diagram:dw-tenant-migration]

## 7. How would you prevent the noisy-neighbor problem?

The noisy-neighbor problem occurs when one tenant consumes a disproportionate amount of shared resources, causing performance degradation for other tenants.

For example, Tenant A launches 100 historical reporting queries, each scanning 2 TB of data. Meanwhile, Tenant B is trying to load a simple dashboard.

Although their data is logically isolated, their compute resources may not be.

[data-warehouse-diagram:dw-tenant-pools]

Illustrative separate pool endpoints: **enterprise Tenant A eighty-percent utilized**, **standard BI thirty-five percent**, **ETL fifty-five percent**. These have different capacity denominators and are not shares of one common pool. Independent compute removes direct competition for those allocated resources, but shared services/storage can still be bottlenecks.

I would solve this problem at several layers.

### 7.1 Separate workloads by type

Different analytical workloads have fundamentally different resource requirements.

| Workload              | Characteristics                 | Priority  |
| --------------------- | ------------------------------- | --------- |
| Customer dashboards   | Short, frequent queries         | Very high |
| Interactive analytics | Variable complexity             | High      |
| Scheduled reports     | Predictable workloads           | Medium    |
| CDC ingestion         | Continuous, freshness-sensitive | High      |
| ETL transformations   | Compute intensive               | Medium    |
| Historical backfills  | Large scans and writes          | Low       |
| Bulk exports          | Network and I/O intensive       | Low       |
| Platform maintenance  | Compaction and optimization     | Scheduled |

I would create separate compute pools for ingestion, transformations, interactive queries, and bulk workloads.

```text
BI_COMPUTE_POOL
INTERACTIVE_QUERY_POOL
ETL_COMPUTE_POOL
BATCH_EXPORT_POOL
BACKFILL_COMPUTE_POOL
ENTERPRISE_COMPUTE_POOL
```

Separating compute allows ETL jobs to scale without directly starving customer-facing dashboards.

### 7.2 Implement platform-specific workload isolation

#### Amazon Redshift

I would use a combination of automatic Workload Management (WLM), workload priorities, query monitoring rules, Short Query Acceleration, concurrency scaling where supported, and separate compute environments using data sharing.

Example workload configuration:

| WLM queue   | Priority | Workload                    |
| ----------- | -------- | --------------------------- |
| Dashboard   | Highest  | Short BI queries            |
| Interactive | High     | Customer analytics          |
| ETL         | Normal   | Incremental transformations |
| Export      | Low      | Bulk reports                |
| Backfill    | Lowest   | Historical processing       |

WLM provides workload management within a shared provisioned cluster, but it is not equivalent to independent infrastructure.

For stronger isolation, I would use Redshift data sharing to expose governed data to separate consumer compute environments.

[data-warehouse-diagram:dw-tenant-sharing]

Separate consumer compute can scale independently over governed shared data. Do not assume a producer RLS policy automatically secures every consumer-sharing path; validate supported sharing/policy behavior and consumer authorization for the exact deployment.

#### Snowflake

Snowflake's virtual warehouses are particularly useful for workload isolation.

```sql
CREATE WAREHOUSE standard_bi_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;
```

```sql
CREATE WAREHOUSE enterprise_1001_wh
WITH
    WAREHOUSE_SIZE = 'LARGE'
    AUTO_SUSPEND = 120
    AUTO_RESUME = TRUE;
```

For bursty dashboard concurrency:

```sql
CREATE WAREHOUSE premium_bi_wh
WITH
    WAREHOUSE_SIZE = 'MEDIUM'
    MIN_CLUSTER_COUNT = 1
    MAX_CLUSTER_COUNT = 5
    SCALING_POLICY = 'STANDARD';
```

Multi-cluster warehouses scale query concurrency under supported edition and configuration; they do not automatically parallelize a single slow query across all clusters. [Snowflake multi-cluster warehouses](https://docs.snowflake.com/en/user-guide/warehouses-multicluster).

I would distinguish between:

- **Scaling up:** Increasing warehouse size to improve resource availability for individual complex queries.
- **Scaling out:** Adding warehouse clusters to support more concurrent queries.

#### BigQuery

I would create separate reservations for different workload classes.

| Reservation          | Baseline slots | Maximum slots |
| -------------------- | -------------- | ------------- |
| Standard BI          | 500            | 1,500         |
| Premium BI           | 1,000          | 3,000         |
| ETL                  | 1,000          | 4,000         |
| Enterprise Tenant A  | 500            | 2,000         |
| Historical backfills | 200            | 1,000         |

These are illustrative allocations that must be validated through benchmarking.

The corresponding workloads can be routed through appropriate execution projects and reservation assignments.

I would configure idle-slot sharing deliberately. If strict capacity isolation is required, I would avoid configurations that undermine the desired resource boundary.

BigQuery's multi-tenant guidance describes execution-project/reservation placement and data-perimeter considerations. Keep data IAM and compute allocation as separate controls. [BigQuery multi-tenant workload guidance](https://cloud.google.com/bigquery/docs/best-practices-for-multi-tenant-workloads-on-bigquery).

### 7.3 Implement tenant-specific query quotas

Even within an isolated workload pool, individual tenants should have limits.

Example subscription limits:

| Resource                              | Standard | Premium | Enterprise |
| ------------------------------------- | -------- | ------- | ---------- |
| Concurrent executing queries          | 5        | 30      | 200        |
| Queries per minute                    | 60       | 300     | 2,000      |
| Maximum query runtime                 | 30 sec   | 120 sec | 600 sec    |
| Maximum data scanned per ad hoc query | 10 GB    | 100 GB  | 1 TB       |
| Concurrent bulk exports               | 1        | 5       | 20         |
| Dashboard refresh frequency           | 5 min    | 1 min   | 1 min      |

The query gateway would enforce quotas before queries are submitted.

Possible mechanisms include token-bucket rate limiting, distributed semaphores, per-tenant concurrency limits, maximum query cost, bounded queues, and circuit breakers.

For example:

```python
def submit_query(auth_context, query):
    tenant_id = resolve_authorized_tenant(auth_context)
    limits = tenant_registry.get_limits(tenant_id)
    if not rate_limiter.allow(tenant_id):
        raise TooManyRequests()
    if not concurrency_limiter.acquire(
        tenant_id, limits.max_concurrent_queries
    ):
        return enqueue_authorized_query(tenant_id, query)
    try:
        validate_query(query, limits)
        return execute_with_timeout_and_wait_for_terminal(
            tenant_id, query, limits.query_timeout
        )
    finally:
        concurrency_limiter.release(tenant_id)
```

This is pseudocode with explicit helper contracts. resolve_authorized_tenant validates the caller's active membership/status; enqueue_authorized_query persists only an authorized request with bounded queue policy. execute_with_timeout_and_wait_for_terminal must not return or raise until the warehouse job is confirmed terminal, including cancellation acknowledgement. If completion is unknown, retain a durable permit/job lease for reconciliation rather than prematurely releasing it in finally. Async submission alone does not satisfy this contract. Permit expiry/recovery must not allow a still-running job to exceed tenant concurrency.

### 7.4 Estimate capacity using actual query arrival rates

Suppose there are 5,000 simultaneously active dashboard users.

Each user refreshes a dashboard every 60 seconds, and each dashboard generates eight warehouse queries.

Without caching:

**Incoming queries/second = five thousand × eight / sixty = 666.6667.**

With an 80% effective cache hit ratio:

**Warehouse queries/second = 666.6667 × twenty percent = 133.3333.**

Using Little's Law, if average warehouse execution time is two seconds:

**Little's Law: average population L = arrival rate λ × mean time W, for a stable, consistently defined system.**

**133.3333 queries/second × two seconds = 266.6667 average executing queries.**

Approximately 267 queries would be executing on average under these assumptions, before accounting for bursts, queuing, and additional workload types.

[data-warehouse-diagram:dw-tenant-capacity]

Five thousand users × eight queries/refresh / sixty seconds = **666.6667 incoming queries/second**. At an effective **eighty-percent authorized cache hit rate**, warehouse demand is **133.3333/second**. With **two-second mean executing time**, Little's Law gives **266.6667 executing queries on average**, rounded to **267**. Twice the exact mean is 533.3333, rounded up to **534** as a chosen headroom estimate. Queue time requires a separately defined population/time measure. This is not direct slot/node sizing, a P95 prediction or a guarantee for synchronized dashboard bursts.

I would use these estimates as the starting point for realistic concurrency testing, measuring CPU, memory, slots, scan throughput, query latency, and queue wait times.

### 7.5 Implement fair scheduling

A global first-in-first-out queue is not sufficient for multi-tenant systems.

Suppose Tenant A submits 1,000 queries and Tenant B submits two queries.

With a FIFO queue, Tenant B could wait behind all of Tenant A's requests.

Instead, I would implement weighted fair scheduling.

[data-warehouse-diagram:dw-tenant-scheduler]

The supplied equal-weight illustration interleaves **A1, B1, C1, A2, B2, C2, A3**. Weighted allocation and per-tenant bounded queues stop a thousand queued requests from monopolizing dispatch; expensive queries require resource-aware scheduling rather than query-count fairness alone.

For queries with significantly different execution costs, I would schedule based on estimated resource consumption rather than query count alone.

A single 10 TB scan should not be treated as equivalent to a small aggregate lookup.

### 7.6 Use aggregate tables and materialized views

Most SaaS dashboards repeatedly calculate similar metrics.

For example:

```sql
SELECT
    tenant_id,
    payment_date,
    SUM(amount),
    COUNT(*)
FROM fact_payment
GROUP BY tenant_id, payment_date;
```

Instead of repeatedly scanning a large fact table, I would maintain a tenant-aware aggregate table.

```sql
CREATE TABLE agg_daily_payment AS
SELECT
    tenant_id,
    payment_date,
    SUM(amount) AS total_payment,
    COUNT(*) AS payment_count
FROM fact_payment
GROUP BY
    tenant_id,
    payment_date;
```

Subsequent dashboard queries:

```sql
SELECT
    payment_date,
    total_payment,
    payment_count
FROM agg_daily_payment
WHERE tenant_id = 'tenant_1001'
  AND payment_date >= '2026-12-01';
```

Possible improvement for a particular workload:

| Metric              | Raw fact query | Aggregate query |
| ------------------- | -------------- | --------------- |
| Rows scanned        | 100 million    | 30              |
| Data scanned        | 20 GB          | A few KB to MB  |
| Response time       | 15 seconds     | Under 1 second  |
| Compute consumption | High           | Low             |

These are illustrative performance improvements, not guaranteed platform benchmarks.

I would refresh affected tenant-date combinations incrementally and handle late-arriving events, updates, and deletes correctly.

Aggregate tables must have their own access controls. Security policies attached to a source fact table should not be assumed to automatically protect every derived object.

[data-warehouse-diagram:dw-tenant-aggregates]

### 7.7 Isolate ingestion workloads

Noisy-neighbor problems can also happen before data reaches the warehouse.

For example, a large tenant performs a 5 TB historical migration. Its ingestion workload could overwhelm Kafka, Spark, or the warehouse loader.

I would implement tenant-aware ingestion quotas and separate live CDC traffic from backfill traffic.

[data-warehouse-diagram:dw-tenant-ingestion]

For thousands of small tenants, I would avoid creating a separate Kafka topic for every tenant and every table unless justified.

A shared topic with an appropriate composite partitioning key, such as tenant ID plus entity key, can preserve required per-entity ordering while distributing large tenant workloads.

Spark streaming jobs can then use separate resource pools or dedicated applications for high-volume and latency-sensitive workloads.

### 7.8 Detect noisy neighbors automatically

I would monitor the following metrics at both tenant and resource-pool levels.

| Metric                    | Example investigation threshold |
| ------------------------- | ------------------------------- |
| Tenant compute share      | Above 30% of a shared pool      |
| Dashboard P95 latency     | Above 3 seconds                 |
| Query queue wait P95      | Above 1 second                  |
| Data freshness lag        | Above 5 minutes                 |
| Resource pool utilization | Above 85% for 10 minutes        |
| Query failure rate        | Above 1%                        |
| Spill to disk             | Sustained increase              |
| Pending ingestion backlog | Growing continuously            |

When a tenant exceeds its assigned limits, the system can throttle new requests, move batch work to a lower-priority queue, scale the affected pool within budget, or route the tenant to dedicated compute where that capability has been provisioned.

The goal is to protect other tenants without unnecessarily interrupting legitimate customer workloads.

## 8. How would you implement tenant-level cost attribution?

In a multi-tenant SaaS product, knowing the total warehouse cost is not sufficient.

Suppose the platform spends $100,000 per month on its data infrastructure. I need to determine how much of that cost is attributable to each tenant.

Without tenant-level cost attribution, the SaaS business cannot reliably determine customer profitability, appropriate subscription prices, resource quotas, or whether a customer should be migrated to dedicated infrastructure.

### 8.1 Identify all cost components

The total cost of serving a tenant includes more than analytical query execution.

[data-warehouse-diagram:dw-tenant-costbreak]

Hypothetical **USD one hundred thousand/month**: query compute **forty thousand**, storage **twenty-five thousand**, transformations **fifteen thousand**, ingestion **eight thousand**, transfer **five thousand**, shared overhead **seven thousand**. These total one hundred percent and do not imply current vendor prices.

For each resource category, I would define an appropriate attribution methodology.

| Resource                 | Attribution methodology                                      |
| ------------------------ | ------------------------------------------------------------ |
| Warehouse compute        | Query credits, slot usage, or estimated resource consumption |
| Warehouse storage        | Tenant-owned compressed byte-hours                           |
| Data lake storage        | Object storage byte-hours                                    |
| Spark processing         | Executor resource time or weighted workload usage            |
| Kafka                    | Ingested bytes, retained bytes, throughput                   |
| Network                  | Transferred bytes                                            |
| Data exports             | Exported bytes and execution resources                       |
| Dedicated infrastructure | Direct resource billing                                      |
| Shared services          | Proportional allocation                                      |

### 8.2 Tag every query and workload

Every query should carry tenant and workload metadata.

```json
{
  "tenant_id": "tenant_1001",
  "user_id": "user_501",
  "workload_type": "dashboard",
  "subscription_tier": "enterprise",
  "request_id": "req_182751",
  "environment": "production"
}
```

This metadata should be generated by the trusted application gateway, not by the customer's request without validation.

I would capture it in the warehouse query metadata and centralized observability platform.

#### Snowflake query tags

```sql
ALTER SESSION SET QUERY_TAG =
'{
    "tenant_id": "tenant_1001",
    "workload": "dashboard",
    "tier": "enterprise"
}';
```

Snowflake QUERY_ATTRIBUTION_HISTORY exposes attributed query compute credits, with documented latency and exclusions; it is not the entire bill. The revised lookup uses a LEFT JOIN and UNATTRIBUTED bucket so missing history/tags do not silently discard compute. Validate tenant tags against trusted gateway records, and reconcile meter periods, idle and other services separately. [Query attribution reference](https://docs.snowflake.com/en/sql-reference/account-usage/query_attribution_history).

Example:

```sql
SELECT
    COALESCE(TRY_PARSE_JSON(q.query_tag):tenant_id::STRING, 'UNATTRIBUTED')
        AS tenant_id,

    SUM(a.credits_attributed_compute)
        AS total_compute_credits

FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_ATTRIBUTION_HISTORY a

LEFT JOIN SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY q
    ON a.query_id = q.query_id

WHERE a.start_time >= DATEADD(
    day, -30, CURRENT_TIMESTAMP()
)

GROUP BY 1;
```

Example result:

| tenant_id   | Compute credits |
| ----------- | --------------- |
| tenant_1001 | 2,500           |
| tenant_1002 | 50              |
| tenant_1003 | 700             |
| tenant_1004 | 125             |

However, query-attributed credits do not represent the entire Snowflake bill. Idle warehouse usage, storage, serverless services, and other charges require additional attribution.

Idle cost is handled under an explicit allocation policy or platform-overhead bucket, with full billing reconciliation.

#### BigQuery job labels

Using the Python client:

```python
from google.cloud import bigquery

client = bigquery.Client()
job_config = bigquery.QueryJobConfig(
    labels={
        "tenant_id": "tenant_1001",
        "workload": "dashboard",
        "tier": "enterprise"
    }
)
job = client.query(sql_query, job_config=job_config)
```

Query usage can be collected from `INFORMATION_SCHEMA.JOBS`.

```sql
SELECT
    (
        SELECT value
        FROM UNNEST(labels)
        WHERE key = 'tenant_id'
    ) AS tenant_id,

    COUNT(*) AS query_count,

    SUM(total_bytes_billed)
        AS total_bytes_billed,

    SUM(total_slot_ms)
        AS total_slot_ms

FROM `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT

WHERE creation_time >= TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 30 DAY
)
AND job_type = 'QUERY'
AND state = 'DONE'
AND (statement_type IS NULL OR statement_type != 'SCRIPT')

GROUP BY tenant_id;
```

For on-demand pricing, billed bytes can be used where available. For capacity-based pricing, slot consumption provides an allocation signal.

However, slot milliseconds do not directly equal the cost of reserved capacity. Idle capacity, commitments, autoscaling, and other billing components must be reconciled.

Treat unavailable scan statistics as unknown rather than zero, include region/project coverage and distinguish parent script jobs from child query executions. Slot milliseconds indicate consumption, not an exact reservation bill; reconcile actual billing/commitments and idle/autoscale costs. [BigQuery JOBS metadata](https://cloud.google.com/bigquery/docs/information-schema-jobs).

#### Amazon Redshift

For Redshift, I would associate tenant identity with query execution using restricted database users, supported query labels, gateway request metadata, and warehouse query IDs.

Query statistics can be collected from views such as:

```text
SYS_QUERY_HISTORY
SYS_QUERY_DETAIL
```

For provisioned environments, additional WLM and execution statistics may also be useful.

Use supported SYS_QUERY_HISTORY/SYS_QUERY_DETAIL metrics under the actual privilege/deployment scope; preserve tenant labels and external gateway IDs in a trusted audit ledger.

For a shared provisioned cluster, I would allocate actual cluster costs using weighted resource consumption rather than simply multiplying query execution duration by a cluster hourly price.

Several queries may execute concurrently, so duration alone can produce misleading cost estimates.

### 8.3 Allocate shared compute costs

Suppose a shared compute pool costs $10,000 per month.

Measured resource utilization is:

| Tenant   | Compute consumption | Allocated cost |
| -------- | ------------------- | -------------- |
| Tenant A | 50%                 | $5,000         |
| Tenant B | 25%                 | $2,500         |
| Tenant C | 15%                 | $1,500         |
| Tenant D | 10%                 | $1,000         |
| Total    | 100%                | $10,000        |

The allocation formula is:

**Tenant compute allocation = actual pool cost × tenant measured usage / all allocated usage.**

Where:

- C_i is the allocated compute cost for tenant i.
- C_{pool} is the actual shared compute cost.
- U_i is the measured resource consumption for tenant i.

Depending on the platform, the resource consumption measurement could be attributed compute credits, slot milliseconds, CPU time, or a weighted combination of resource metrics.

Idle infrastructure could be treated as platform overhead or distributed among tenants according to an explicitly defined allocation policy.

[data-warehouse-diagram:dw-tenant-costallocation]

### 8.4 Allocate storage costs

Suppose the warehouse stores 500 TB of data and the total attributable monthly storage cost is $25,000.

Tenant A stores 10 TB.

**Ten TB / five hundred TB = two-percent modeled storage share.**

**USD twenty-five thousand × two percent = USD five hundred.**

In production, I would use time-weighted storage consumption because tenants may join, grow, or leave during the billing period.

With shared compressed tables, tenant-level physical storage usage may not be directly measurable. I would estimate it using ingestion metrics, logical row sizes, partition statistics, or sampled compressed data sizes, and reconcile estimates with actual warehouse billing.

Shared time-travel, backup, and compression overhead must also be considered.

### 8.5 Maintain a centralized tenant usage fact table

I would treat cost attribution as another data engineering pipeline.

```sql
CREATE TABLE fact_tenant_usage (
    usage_date          DATE,
    tenant_id           VARCHAR(50),
    cloud_provider      VARCHAR(30),
    service_name        VARCHAR(50),
    workload_type       VARCHAR(50),
    resource_pool       VARCHAR(100),
    usage_quantity      DECIMAL(24, 6),
    usage_unit          VARCHAR(30),
    allocated_cost_usd  DECIMAL(18, 6),
    allocation_method   VARCHAR(50),
    billing_reference   VARCHAR(100)
);
```

Example:

| tenant_id | Service   | Usage                   | Cost |
| --------- | --------- | ----------------------- | ---- |
| 1001      | Snowflake | 100 credits             | $300 |
| 1001      | S3        | 2,000 GB-month          | $46  |
| 1001      | Spark     | 200 vCPU-hours          | $25  |
| 1001      | Kafka     | Ingestion and retention | $40  |
| 1001      | Network   | Data transfer           | $15  |

The pricing figures are illustrative, not current vendor quotes.

The cost attribution pipeline would ingest cloud billing exports, warehouse execution statistics, storage inventory, streaming telemetry, and compute usage metrics.

[data-warehouse-diagram:dw-tenant-costledger]

I would store allocation rules with version numbers, distinguish estimated from directly measured costs, and support reconciliation when delayed billing records arrive.

### 8.6 Calculate tenant-level profitability

Suppose there are four representative customers.

[data-warehouse-diagram:dw-tenant-economics]

Supplied monthly revenue/cost pairs: **A ten thousand / 2,500**, **B one thousand / 150**, **C five thousand / 6,500**, **D three thousand / eight hundred USD**. Contributions are **7,500; 850; −1,500; 2,200**, and modeled data-platform margins **seventy-five; eighty-five; minus thirty; 73.33 percent**.

Margins shown include only the modeled data platform costs, not all business expenses.

| Tenant | Revenue | Data cost | Contribution | Margin |
| ------ | ------- | --------- | ------------ | ------ |
| A      | $10,000 | $2,500    | $7,500       | 75%    |
| B      | $1,000  | $150      | $850         | 85%    |
| C      | $5,000  | $6,500    | -$1,500      | -30%   |
| D      | $3,000  | $800      | $2,200       | 73.3%  |

Tenant C is consuming more in data infrastructure than it generates in subscription revenue.

Possible actions include optimizing its queries, reducing unnecessary historical scans, introducing aggregate tables, adjusting workload limits, moving to more cost-efficient dedicated resources, or reviewing subscription terms.

This is why tenant-level attribution is a business requirement as well as a technical requirement.

### 8.7 Implement budgets and usage alerts

I would maintain monthly budgets by tenant and resource pool.

Example alerting thresholds:

| Budget utilization | Action                                       |
| ------------------ | -------------------------------------------- |
| 50%                | Record usage                                 |
| 75%                | Notify FinOps team                           |
| 90%                | Investigate expensive workloads              |
| 100%               | Apply agreed usage controls                  |
| 120%               | Escalate and review capacity or subscription |

Warehouse resource monitors have service-specific scope; serverless/storage and other charges need the relevant complementary budget and usage controls. A budget alert alone is not an exact universal spending cap.

I would not automatically terminate critical data ingestion or contractual SLA workloads merely because a budget threshold is exceeded. Nonessential ad hoc queries and bulk exports are usually better candidates for throttling.

## 9. How would you handle tenant onboarding?

Tenant onboarding should be an automated, repeatable, auditable workflow.

It should not require engineers to manually create databases, tables, IAM policies, warehouse users, dashboards, and ingestion jobs for every customer.

### 9.1 Maintain a centralized tenant registry

The tenant registry is the source of truth for tenant configuration.

```sql
CREATE TABLE tenant_registry (
    tenant_id              VARCHAR(50),
    tenant_name            VARCHAR(200),
    subscription_tier      VARCHAR(30),
    tenant_status          VARCHAR(30),
    deployment_region      VARCHAR(30),
    isolation_model        VARCHAR(30),
    warehouse_pool         VARCHAR(100),
    database_name          VARCHAR(100),
    schema_name            VARCHAR(100),
    storage_location       VARCHAR(500),
    encryption_key_ref     VARCHAR(200),
    schema_version         VARCHAR(20),
    retention_days         INT,
    max_concurrent_queries INT,
    monthly_budget_usd     DECIMAL(18,2),
    created_at             TIMESTAMP,
    updated_at             TIMESTAMP
);
```

Example configuration:

```json
{
  "tenant_id": "tenant_1001",
  "tenant_name": "ABC Finance",
  "subscription_tier": "enterprise",
  "region": "eu-west-1",
  "isolation_model": "silo",
  "warehouse_pool": "enterprise_eu_1001",
  "retention_days": 2555,
  "max_concurrent_queries": 100,
  "monthly_budget_usd": 5000,
  "status": "PROVISIONING"
}
```

Retention settings must be determined by contractual, legal, and business requirements rather than automatically derived from subscription tier.

### 9.2 Automated onboarding workflow

1. **Register tenant**

   Generate immutable tenant ID and validate configuration.
2. **Select tenant placement**

   Determine region, storage model, compute pool and capacity.
3. **Provision infrastructure**

   Create required schemas, databases, storage and compute.
4. **Configure security**

   Deploy roles, RLS, credentials, encryption and access policies.
5. **Configure data ingestion**

   Register source systems, CDC connectors and pipelines.
6. **Perform initial historical load**

   Capture a consistent snapshot and start CDC synchronization.
7. **Deploy analytical assets**

   Create transformations, aggregates, semantic models and dashboards.
8. **Validate environment**

   Check completeness, performance and cross-tenant isolation.
9. **Activate tenant**

   Enable access, monitoring, usage metering and SLA tracking.

### 9.3 Provision infrastructure as code

I would use Terraform, CloudFormation, or another infrastructure automation framework for infrastructure provisioning.

Database objects can be deployed through version-controlled migration frameworks or dbt.

A conceptual onboarding implementation:

```python
def onboard_tenant(tenant_config):
    tenant = register_tenant(tenant_config)
    placement = select_warehouse_pool(tenant)
    provision_storage(tenant, placement)
    provision_warehouse_objects(tenant, placement)
    configure_security_policies(tenant)
    configure_ingestion_connectors(tenant)
    deploy_transformation_models(tenant)
    run_initial_snapshot(tenant)
    wait_for_cdc_catchup(tenant)
    if validate_data_quality(tenant) is not True:
        raise RuntimeError("Tenant data validation did not pass")
    if validate_tenant_isolation(tenant) is not True:
        raise RuntimeError("Tenant isolation validation did not pass")
    configure_monitoring_and_metering(tenant)
    activate_tenant(tenant)
```

The repaired pseudocode requires explicit True from data-quality and isolation checks before activation; failure or unknown status stops the workflow. Helpers represent audited, idempotent provisioning operations, not an executed deployment. Registering a tenant does not grant production access. Normalize the JSON example's region/status fields to deployment_region/tenant_status in the logical registry, version placement, and validate each independent configuration contract.

### 9.4 Avoid one pipeline per tenant where possible

Suppose we have 5,000 tenants and 50 tables per tenant.

Creating a separate Airflow DAG for every tenant-table combination would result in:

**Five thousand tenants × fifty tables = 250,000 tenant-table DAGs if each is created independently.**

individual DAGs.

This would create significant operational and scheduler complexity.

Instead, I would implement metadata-driven pipelines.

```text
ingestion_config

tenant_id
source_system
source_table
target_table
load_type
checkpoint
schedule
priority
resource_pool
enabled
```

A reusable ingestion and transformation framework processes tenants according to their configuration.

For large tenants, I would allow dedicated DAGs or jobs where stronger resource isolation, operational independence, or SLA requirements justify the additional complexity.

### 9.5 Manage onboarding as a state machine

Onboarding may fail at multiple stages.

For example, storage provisioning may succeed while CDC connector creation fails.

I would maintain provisioning checkpoints, retry limits, error details, audit events, and compensating actions for failed operations.

The tenant should not receive production access until mandatory security, data quality, and readiness checks pass.

[data-warehouse-diagram:dw-tenant-onboarding]

## 10. How would you handle tenant deletion and offboarding?

Tenant deletion is one of the most difficult parts of a pooled multi-tenant architecture.

Deleting a tenant from the registry does not delete its data from the platform.

Tenant data may exist in the warehouse, raw data lake, Kafka, aggregate tables, materialized views, backups, caches, exports, replicas, logs, and machine-learning datasets.

### 10.1 Distinguish suspension from deletion

| Status             | Meaning                                            |
| ------------------ | -------------------------------------------------- |
| ACTIVE             | Tenant can use the platform                        |
| SUSPENDED          | Access restricted; data retained                   |
| DELETION_REQUESTED | Offboarding initiated                              |
| ACCESS_REVOKED     | Tenant access removed                              |
| PURGING            | Data deletion in progress                          |
| RETENTION_PENDING  | Retained copies awaiting expiry or legal clearance |
| DELETED            | Approved deletion requirements completed           |

Suspension is reversible. Permanent deletion is generally not.

A deletion workflow must validate authorization and verify contractual retention requirements, legal holds, and any required customer export before irreversible operations.

### 10.2 Revoke tenant access immediately

Once the approved offboarding process begins, I would disable new logins and API requests, revoke tenant roles and credentials, invalidate active sessions, disable scheduled reports, stop new query execution, and remove access to shared datasets.

Existing queries and exports should be cancelled or allowed to finish according to an explicitly approved offboarding policy.

Access revocation should not wait until all physical data deletion processes finish.

### 10.3 Stop data ingestion

Before deleting warehouse data, I would stop all ingestion pipelines for that tenant.

Otherwise, the following failure scenario can occur:

[data-warehouse-diagram:dw-tenant-resurrection]

To prevent this, I would:

- Disable tenant-specific CDC connectors.
- Revoke source ingestion credentials.
- Stop scheduled batch jobs.
- Mark the tenant as inactive in ingestion configuration.
- Prevent historical replay from recreating tenant data.
- Cancel or quarantine pending ingestion and backfill jobs.

I would retain a minimal deletion tombstone in the control plane, where permitted.

```json
{
  "tenant_id": "tenant_1001",
  "status": "DELETED",
  "ingestion_allowed": false
}
```

This allows ingestion pipelines to reject stale events for deleted tenants without retaining unnecessary personal data.

Tenant identifiers should never be reassigned to new customers.

### 10.4 Delete data from the warehouse

#### Pooled model

```sql
DELETE FROM fact_payment
WHERE tenant_id = 'tenant_1001';
```

```sql
DELETE FROM fact_transactions
WHERE tenant_id = 'tenant_1001';
```

```sql
DELETE FROM dim_customer
WHERE tenant_id = 'tenant_1001';
```

```sql
DELETE FROM agg_daily_payment
WHERE tenant_id = 'tenant_1001';
```

Deleting a large tenant from shared tables may scan or rewrite substantial amounts of data, depending on the platform and physical layout.

For example, deleting 20 TB belonging to a tenant from a shared 100 TB table could become a significant maintenance workload.

I would evaluate partition-bounded deletion, incremental deletion batches, table rewrites where justified, storage reclamation processes, and affected aggregate refreshes.

#### Bridge model

```sql
DROP SCHEMA tenant_1001 CASCADE;
```

This is a conceptual example; supported syntax varies by warehouse.

Dropping an entire tenant schema can be much simpler than deleting that tenant's rows across hundreds of shared tables.

However, I would first validate ownership, inspect dependencies, check legal holds, and generate a deletion manifest. Unreviewed cascading deletion could affect shared objects.

#### Separate database model

```sql
DROP DATABASE tenant_1001_db;
```

#### Dedicated infrastructure model

The offboarding workflow can decommission dedicated databases, compute environments, storage resources, network configuration, and tenant-specific credentials.

Dedicated resources simplify identifying what must be removed, but backup and historical retention obligations still apply.

### 10.5 Delete data from the data lake

If data is physically organized by tenant:

```text
s3://saas-data-lake/raw/tenant_id=1001/
s3://saas-data-lake/curated/tenant_id=1001/
s3://saas-data-lake/exports/tenant_id=1001/
```

The deletion workflow can identify and remove the relevant objects.

However, the following considerations are essential:

| Storage mechanism        | Deletion consideration                           |
| ------------------------ | ------------------------------------------------ |
| S3 versioning            | Old object versions may remain                   |
| Object Lock              | Objects may be protected until retention expires |
| Cross-region replication | Replicated copies must be accounted for          |
| Iceberg snapshots        | Historical files may remain referenced           |
| Warehouse snapshots      | Deleted rows may still exist                     |
| Kafka retention          | Historical events may remain until expiration    |
| Exports                  | Independent copies may exist                     |

For Iceberg, a logical operation might be:

```sql
DELETE FROM curated.fact_payment
WHERE tenant_id = 'tenant_1001';
```

But logical deletion is not necessarily physical deletion.

I would subsequently apply the appropriate data-file rewrite or compaction, snapshot expiration, and orphan-file cleanup procedures when permitted.

Care must be taken not to remove files still referenced by valid snapshots, branches, tags, or concurrent operations.

### 10.6 Handle backups and Time Travel

This is particularly important for regulated SaaS products.

Deleted data can remain in Redshift snapshots, Snowflake Time Travel and Fail-safe, BigQuery historical recovery storage, object-storage versions, and disaster recovery copies.

Snowflake retains recoverable history under applicable Time Travel and, for permanent tables, Fail-safe behavior. Dropping a table does not imply immediate physical erasure; temporary/transient/permanent objects have different history contracts. [Snowflake Time Travel](https://docs.snowflake.com/en/user-guide/data-time-travel).

For immutable shared backups, surgically removing one tenant may not be possible.

My design would therefore include:

- Clearly documented backup retention periods.
- Restricted access to retained backups.
- Tenant deletion manifests.
- Expiration of historical copies according to approved policies.
- Automatic reapplication of tenant deletions during disaster recovery.
- Separate reporting of logical deletion versus physical retention expiry.

#### Prevent deleted data from returning during recovery

Suppose:

```text
December 1: Warehouse snapshot created
December 5: Tenant A deleted
December 10: Warehouse restored from December 1 snapshot
```

Tenant A's data may reappear in the restored warehouse.

The recovery workflow must therefore follow this sequence:

[data-warehouse-diagram:dw-tenant-restore]

The deletion manifest must be maintained independently of the warehouse backup being restored.

### 10.7 Use encryption as an additional isolation mechanism

For enterprise tenants, I would evaluate tenant-specific encryption keys.

[data-warehouse-diagram:dw-tenant-erasure]

Where the architecture genuinely encrypts all relevant tenant-owned data with a dedicated key, cryptographic erasure may be an additional deletion mechanism.

However, deleting a key does not automatically guarantee complete tenant erasure. Copies encrypted under other keys, plaintext caches, exports, replicas, and key recovery mechanisms must also be considered.

In a shared table encrypted with a common warehouse key, deleting that key could affect every tenant. Therefore, tenant-specific cryptographic erasure must be designed into the storage architecture from the beginning.

### 10.8 Verify deletion and maintain audit evidence

I would maintain an offboarding checklist covering every registered data asset.

[data-warehouse-diagram:dw-tenant-offboarding]

Planning checklist; these examples do not execute deletion:

- Validate deletion authorization and legal holds.
- Revoke identities, roles and API access.
- Disable CDC, ingestion and scheduled jobs.
- Delete permitted warehouse facts and dimensions.
- Delete permitted aggregate and derived data.
- Purge eligible lake objects and versions.
- Invalidate caches and dashboard extracts.
- Delete permitted exports and replicas.
- Track backup/history retention expiry.
- Validate deletion and block CDC resurrection.
- Record audit evidence and finalize the correct status.

The final audit record should document the tenant identifier, deletion request, authorizing identity, affected resources, completion timestamps, retained exceptions, retention expiry dates, and validation results.

I would not mark a tenant as fully erased if historical copies remain subject to retention or legal holds.

## 11. How would you monitor a multi-tenant data warehouse?

Traditional warehouse monitoring focuses on cluster-level performance.

In a SaaS environment, monitoring must answer a more important question:

**What experience is each individual tenant receiving?**

A warehouse can appear healthy at the aggregate level while a specific customer is experiencing significant failures.

### 11.1 Tenant-level monitoring metrics

| Category          | Metrics                               |
| ----------------- | ------------------------------------- |
| Ingestion         | Events/sec, bytes/sec, failed records |
| CDC               | Replication lag, offset lag           |
| Data freshness    | Latest processed source timestamp     |
| Query performance | P50, P95, P99 latency                 |
| Concurrency       | Running and queued queries            |
| Compute           | CPU, credits, slot milliseconds       |
| Storage           | Active bytes and growth rate          |
| Cost              | Daily and monthly allocated cost      |
| Security          | Denied requests, anomalous access     |
| Reliability       | Query failures and SLA violations     |
| Data quality      | Missing records, duplicate keys       |
| Lifecycle         | Onboarding and deletion status        |

### 11.2 Tenant-level monitoring dashboard

[data-warehouse-diagram:dw-tenant-monitoring]

Synthetic snapshot: **five thousand active tenants**, aggregate **dashboard P95 1.82 seconds** against three, **freshness P95 2.4 minutes** against five, and **three tenants breaching SLOs**. Supplied compute shares are **Tenant 1045 thirty-four percent**, **2098 twenty-one**, **3562 twelve**, **4002 eight**, and **others twenty-five**. No individual latency-chart samples were supplied, so no tenant time series or specific Tenant C degradation is inferred. A global percentile can still hide an individual tenant failure.

I would also avoid attaching tenant, user, query, and transaction IDs indiscriminately to every monitoring metric. High-cardinality telemetry can become expensive. Detailed per-tenant investigation can instead be supported through structured logs, traces, and analytical usage tables.

## 12. How would you handle tenant-specific schema customization?

Enterprise SaaS customers frequently require custom fields, business metrics, and reports.

I would avoid allowing every tenant to independently modify the core warehouse schema.

For example, creating hundreds of tenant-specific columns in the common customer dimension would make transformations and schema evolution difficult.

Instead, I would provide extension mechanisms.

| Approach                          | Appropriate use                        |
| --------------------------------- | -------------------------------------- |
| Common canonical schema           | Standard product functionality         |
| JSON / semi-structured attributes | Infrequently queried custom fields     |
| Extension tables                  | Structured tenant-specific attributes  |
| Tenant-specific views             | Customized reporting                   |
| Semantic metric definitions       | Tenant-specific business calculations  |
| Dedicated schemas                 | Highly customized enterprise workloads |

Example extension table:

```sql
CREATE TABLE customer_custom_attributes (
    tenant_id        VARCHAR(50),
    customer_id      BIGINT,
    attribute_name   VARCHAR(100),
    attribute_value  VARCHAR(500)
);
```

For frequently filtered custom attributes, I would evaluate typed columns, structured extension tables, or precomputed models instead of relying entirely on an entity-attribute-value design.

I would maintain a common canonical data model and controlled extension contracts. This prevents customization from turning the platform into thousands of independently maintained warehouse implementations.

## 13. How would you implement disaster recovery for multiple tenants?

Disaster recovery must support both platform-wide failures and tenant-specific recovery.

For example, Tenant A accidentally deletes its historical records. Restoring the entire shared warehouse to an earlier point would potentially overwrite changes belonging to thousands of other customers.

### 13.1 Tenant-specific recovery

For pooled tables, I would restore the relevant snapshot into a temporary restricted environment.

[data-warehouse-diagram:dw-tenant-recovery]

The restoration should account for valid changes that occurred after the recovery point and must not overwrite other tenants' records.

For dedicated tenant environments, an independent database or warehouse restore may be possible.

### 13.2 Regional isolation and data residency

I would deploy regional data planes where required.

Customer data remains within its permitted geographic boundary. Recovery destinations must comply with the same residency requirements.

If a customer requires EU-only residency, its raw files, warehouse data, backups, CDC infrastructure, processing jobs, logs containing customer data, and applicable recovery copies must all comply with that requirement.

The global control plane should store only permitted operational metadata.

## 14. How would you choose between Redshift, Snowflake, and BigQuery?

All three platforms can support multi-tenant SaaS analytics, but their architecture and operational models differ.

| Capability                 | Amazon Redshift                  | Snowflake                               | BigQuery                    |
| -------------------------- | -------------------------------- | --------------------------------------- | --------------------------- |
| Shared-table tenancy       | Native RLS                       | Row access policies                     | Row access policies         |
| Logical isolation          | Schemas and databases            | Schemas and databases                   | Datasets and projects       |
| Compute isolation          | Clusters, workgroups, WLM        | Virtual warehouses                      | Reservations                |
| Dedicated tenant compute   | Dedicated environments           | Dedicated virtual warehouses            | Dedicated reservations      |
| Shared data across compute | Redshift data sharing            | Shared account storage and data sharing | Governed datasets           |
| Concurrency scaling        | Concurrency scaling / serverless | Multi-cluster warehouses                | Slot autoscaling            |
| Cost attribution           | Query metrics and billing        | Query-attributed credits                | Labels, bytes, slot metrics |
| Data lake integration      | S3 and Spectrum                  | External and Iceberg tables             | GCS and BigLake             |
| Operational complexity     | Moderate; deployment dependent   | Low to moderate                         | Low to moderate             |
| Infrastructure ecosystem   | AWS                              | Multi-cloud                             | GCP                         |

### 14.1 When would I choose Redshift?

I would choose Redshift when the SaaS product is already heavily invested in AWS, particularly if its ingestion and processing architecture uses S3, AWS Glue, EMR, Kafka/MSK, IAM, and Airflow.

A possible architecture:

[data-warehouse-diagram:dw-tenant-redshift]

Redshift data sharing would be especially valuable for separating analytical compute environments while maintaining centralized governed data.

### 14.2 When would I choose Snowflake?

I would choose Snowflake when workload isolation, operational simplicity, and independently scalable tenant compute are among the highest priorities.

For example:

[data-warehouse-diagram:dw-tenant-snowflake]

This model provides flexibility without provisioning a complete storage environment for every tenant.

For requirements involving stronger administrative or data-security boundaries, dedicated virtual warehouses alone may be insufficient, and separate accounts or data environments may be necessary.

### 14.3 When would I choose BigQuery?

I would choose BigQuery when the SaaS platform is primarily on GCP, operates at very large data volumes, and has variable analytical workloads.

[data-warehouse-diagram:dw-tenant-bigquery]

BigQuery's managed architecture and reservation-based workload management make it an attractive option when the organization wants to minimize infrastructure administration while managing tenant-specific compute allocations.

The final platform choice would depend on representative benchmarks, existing cloud infrastructure, data residency, security requirements, concurrency, and total cost of ownership.

## 15. Important production failure scenarios

As a senior data engineer or architect, I would explicitly design for the following failure scenarios.

| Failure scenario                          | Prevention or recovery                         |
| ----------------------------------------- | ---------------------------------------------- |
| Query misses tenant filter                | Warehouse-enforced RLS                         |
| Cross-tenant SQL join                     | Composite tenant-aware keys                    |
| CDC overwrites another tenant             | Tenant-aware MERGE conditions                  |
| Large tenant overloads compute            | Quotas and dedicated pools                     |
| Large tenant creates Spark skew           | Finer-grained partitioning and skew handling   |
| Wrong tenant receives cached result       | Authorization-aware cache keys                 |
| Connection pool retains old context       | Session reset and identity validation          |
| Tenant onboarding fails halfway           | Idempotent provisioning and checkpoints        |
| Deleted tenant data reappears             | Deletion tombstones and replay controls        |
| Warehouse restore resurrects deleted data | Reapply deletion manifest                      |
| Tenant costs are underestimated           | Billing reconciliation and overhead allocation |
| One tenant requires historical recovery   | Tenant-scoped recovery                         |
| Tenant schema becomes outdated            | Versioned schema deployment                    |
| Entire shared warehouse fails             | Cellular architecture and disaster recovery    |
| Sensitive data appears in logs            | Data minimization and restricted logging       |
| Derived table lacks security policy       | Automated policy deployment and validation     |

## 16. Final recommended production architecture

For a financial SaaS product with 5,000 tenants and hundreds of terabytes of analytical data, I would implement the following design.

| Architectural component   | Design decision                                   |
| ------------------------- | ------------------------------------------------- |
| Tenancy model             | Hybrid pool, bridge, and silo                     |
| Tenant identification     | Immutable tenant ID                               |
| Raw storage               | Tenant-governed object storage and Iceberg        |
| Ingestion                 | Metadata-driven batch and CDC                     |
| Transformations           | Reusable Spark and dbt frameworks                 |
| Orchestration             | Airflow or equivalent                             |
| Data model                | Tenant-aware dimensional modeling                 |
| Data isolation            | RLS, RBAC, IAM and masking                        |
| Compute isolation         | Independent workload pools                        |
| Large tenants             | Dedicated compute or dedicated environments       |
| Noisy-neighbor protection | Quotas, fair scheduling and admission control     |
| Dashboard performance     | Aggregate tables and secure caching               |
| Cost attribution          | Centralized tenant usage ledger                   |
| Onboarding                | Automated, idempotent provisioning                |
| Offboarding               | Auditable deletion workflow                       |
| Monitoring                | Tenant-level metrics and SLOs                     |
| Disaster recovery         | Regional recovery and tenant-specific restoration |

The important assumptions in this design are the illustrative tenant distribution, data volumes, capacity estimates, quotas, and SLAs. Before production deployment, I would validate these through load testing, cost modeling, security testing, platform quota reviews, and regulatory assessments.

## 17. Final interview answer

If I were answering this question in a senior data engineering or system design interview, I would summarize it as follows:

> I would design a multi-tenant data warehouse using a hybrid tenancy model. Small and medium-sized customers would share warehouse tables and compute resources to maximize utilization, while large, regulated, or performance-sensitive customers would receive dedicated schemas, databases, compute pools, or complete data environments depending on their requirements.
>
> I would propagate a trusted tenant identifier throughout ingestion, storage, transformations, and consumption. All tenant-owned fact and dimension tables would have tenant-aware keys, and I would enforce tenant isolation through warehouse-native row-level security, role-based access control, column-level masking, and scoped storage permissions rather than relying solely on application SQL filters.
>
> To handle tenants with different data volumes, I would classify them according to storage consumption, ingestion throughput, query concurrency, compute usage, and SLA requirements. A centralized tenant registry would enable dynamic workload placement and migration between shared and dedicated environments.
>
> To prevent noisy neighbors, I would separate ingestion, ETL, dashboard, ad hoc, and historical workloads into independent compute pools. I would additionally implement tenant-specific quotas, weighted fair scheduling, query timeouts, admission control, aggregate tables, caching, and autoscaling.
>
> For cost attribution, I would tag every workload with tenant metadata, collect query-level resource statistics, measure storage and ingestion consumption, and reconcile tenant allocations with actual cloud billing. This would allow the business to calculate customer-level unit economics and identify unprofitable workloads.
>
> Tenant onboarding would be fully automated through metadata-driven provisioning, security policy deployment, source registration, historical loading, CDC synchronization, and validation. Offboarding would include access revocation, ingestion shutdown, deletion across warehouse and lake storage, cache invalidation, backup retention management, and auditable verification.
>
> Finally, I would separate the control plane from the data plane and use regional cells to limit failure blast radius, support data residency, and allow independent scaling.

The fundamental architectural principle is that **tenant data isolation, compute isolation, cost isolation, and operational isolation are four separate concerns.**

[data-warehouse-diagram:dw-tenant-final]

**Data isolation**

Tenants cannot access each other's data.

**Compute isolation**

One tenant cannot monopolize shared resources.

**Cost isolation**

Resource consumption is measurable and attributable.

**Operational isolation**

Individual tenants can be provisioned, migrated, recovered, and deleted independently.

A production-grade multi-tenant data warehouse must address all four. Implementing only a `tenant_id` column and row-level security solves part of the security problem, but it does not solve the broader SaaS scalability, performance, reliability, and operational challenges.
