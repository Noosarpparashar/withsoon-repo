# How would you implement security and governance in BigQuery?

BigQuery provides a multilayered security and governance framework that allows organizations to control who can access data, which tables they can access, which rows and columns they can see, how sensitive information is exposed, how data is encrypted, and where data can be transferred.

In an enterprise data warehouse, particularly in banking, insurance, healthcare, and financial services, granting access at the dataset level alone is insufficient. Security must be implemented across identity, storage, query execution, network boundaries, and data governance.

## 1. BigQuery security and governance architecture

[data-warehouse-diagram:bq-security-architecture]

These are complementary security layers, not mutually exclusive alternatives. The diagram represents their conceptual relationship rather than an exact internal query execution sequence.

| Security mechanism                                      | Responsibility                                          |
| ------------------------------------------------------- | ------------------------------------------------------- |
| IAM                                                     | Controls resource access and permitted operations       |
| Authorized views                                        | Exposes a controlled subset of data                     |
| Authorized datasets                                     | Authorizes multiple views collectively                  |
| Row access policies                                     | Controls which records users can access                 |
| Policy tags                                             | Restricts access to sensitive columns                   |
| Dynamic data masking                                    | Changes how sensitive values are displayed              |
| CMEK                                                    | Provides customer control over encryption keys          |
| VPC Service Controls                                    | Restricts unauthorized service-boundary data transfers  |
| Cloud Audit Logs                                        | Records access and administrative activity              |
| Knowledge Catalog (formerly Dataplex Universal Catalog) | Data discovery, metadata, classification and governance |
| Sensitive Data Protection                               | Discovers and de-identifies sensitive information       |

Combine applicable features under the selected edition, location and supported access paths. These examples are separate configuration patterns, not a script to apply wholesale: later row/tag policies change earlier query outcomes, and expected results require the stated identity, grants and active policies. No live access or perimeter test has been performed. [BigQuery governance](https://docs.cloud.google.com/bigquery/docs/data-governance), [feature availability](https://docs.cloud.google.com/bigquery/docs/editions-intro).

Throughout this answer, consider a banking organization maintaining the following table:

```sql
CREATE TABLE `bank-prod.core.customers`
(
    customer_id INT64,
    customer_name STRING,
    email STRING,
    phone_number STRING,
    pan_number STRING,
    account_number STRING,
    account_balance NUMERIC,
    currency STRING NOT NULL,
    region STRING,
    country STRING
);
```

Precreate core and other referenced datasets in the approved matching location. The customer examples add currency so balances are not aggregated across unlike units; the sample rupee amounts all use INR, independent of region. Other tables/views are separate illustrative contracts and are not automatically protected by this DDL. Different departments require different access to the data.

## 2. How do IAM permissions work at project, dataset, and table levels?

### 2.1 What is IAM?

Identity and Access Management (IAM) determines:

- **Who:** User, Google Group, service account or federated identity.
- **Can perform what:** Read, write, delete, create tables or execute queries.
- **On which resource:** Project, dataset, table, view or another supported resource.

An IAM role is a collection of permissions.

For example:

```text
Role:
roles/bigquery.dataViewer

Permissions include:
bigquery.tables.get
bigquery.tables.getData
bigquery.tables.list
```

Rather than individually assigning every permission, administrators grant predefined or custom roles to principals.

### 2.2 BigQuery resource hierarchy

[data-warehouse-diagram:bq-security-hierarchy]

The example organization has a Production folder, bank-prod project, core customers/accounts/transactions, and reporting daily_sales/monthly_revenue/customer_summary.

Applicable IAM allow permissions are inherited from parent resources.

IAM allow permissions are generally additive and inherited down the resource hierarchy.

A narrower table allow binding does not revoke a broader inherited project allow. Evaluate effective membership and other applicable deny/organization/fine-grained controls rather than treating a small-scope grant as a restriction on existing access. [BigQuery access controls](https://docs.cloud.google.com/bigquery/docs/access-control).

### 2.3 Project-level permissions

Project-level IAM is commonly used to control administrative responsibilities, query execution, and broad access across datasets.

### Important BigQuery IAM roles

| Role                     | Role identifier                 | Purpose                                                              |
| ------------------------ | ------------------------------- | -------------------------------------------------------------------- |
| BigQuery Admin           | `roles/bigquery.admin`          | Broad administration                                                 |
| BigQuery Data Owner      | `roles/bigquery.dataOwner`      | Manage data and access controls                                      |
| BigQuery Data Editor     | `roles/bigquery.dataEditor`     | Create and modify data resources                                     |
| BigQuery Data Viewer     | `roles/bigquery.dataViewer`     | Read data                                                            |
| BigQuery Metadata Viewer | `roles/bigquery.metadataViewer` | Read metadata without reading table records                          |
| BigQuery Job User        | `roles/bigquery.jobUser`        | Execute BigQuery jobs                                                |
| BigQuery User            | `roles/bigquery.user`           | Execute jobs, create datasets and perform other supported operations |
| BigQuery Resource Admin  | `roles/bigquery.resourceAdmin`  | Manage BigQuery compute resources                                    |

### Example

Grant analysts permission to execute queries in a dedicated billing project.

```bash
gcloud projects add-iam-policy-binding bank-analytics \
    --member="group:analysts@example.com" \
    --role="roles/bigquery.jobUser"
```

This allows analysts to submit query jobs.

However, it does not automatically grant permission to read tables in `bank-prod`.

### Query execution versus data access

This is an important interview concept.

Consider:

```sql
SELECT *
FROM `bank-prod.core.customers`;
```

The user normally requires two independent permissions.

| Permission                | Resource                            |
| ------------------------- | ----------------------------------- |
| `bigquery.jobs.create`    | Project in which the query job runs |
| `bigquery.tables.getData` | Data resource being queried         |

The billing project and data storage project can be different.

[data-warehouse-diagram:bq-security-jobs-data]

Separate job-submission permissions on bank-analytics from data-read permission on bank-prod. Further row/tag/masking/perimeter constraints still apply; Job User alone grants no source-data read.

### 2.4 Dataset-level permissions

Dataset-level permissions are useful when a collection of tables belongs to a particular business domain or department.

Example:

[data-warehouse-diagram:bq-security-domains]

The example bank-prod datasets are raw, core, finance, marketing, risk and reporting.

Different groups receive access to different datasets.

| Department            | Dataset           | Role            |
| --------------------- | ----------------- | --------------- |
| Finance               | finance           | Data Viewer     |
| Marketing             | marketing         | Data Viewer     |
| Risk                  | risk              | Data Viewer     |
| Data Engineering      | raw, core         | Data Editor     |
| Business Intelligence | reporting         | Data Viewer     |
| Governance            | Selected datasets | Metadata Viewer |

### Implementation using SQL

```sql
GRANT `roles/bigquery.dataViewer`
ON SCHEMA `bank-prod.finance`
TO "group:finance@example.com";
```

Finance users can now read tables within the finance dataset, subject to additional fine-grained security controls.

They do not automatically receive access to the marketing dataset.

### Advantages

Dataset-level security simplifies permission management, business ownership, environment isolation and onboarding. It is usually the preferred default for enterprise-level data access.

### 2.5 Table-level permissions

Sometimes users should only access a particular table instead of the entire dataset.

For example, the customer support team may require access to:

```text
core.customer_support_details
```

But not:

```text
core.customers
core.accounts
core.credit_history
```

Grant access to the specific table:

```sql
GRANT `roles/bigquery.dataViewer`
ON TABLE `bank-prod.core.customer_support_details`
TO "group:support@example.com";
```

The support team can read the authorized table without being granted general access to the entire dataset.

Table-level permissions are useful for exceptional access requirements, sensitive tables, cross-department sharing and temporary access grants.

However, managing thousands of individual table-level IAM policies can become operationally expensive.

[data-warehouse-diagram:bq-security-iam-scope]

### 2.6 Comparing IAM levels

| Characteristic        | Project                 | Dataset           | Table          |
| --------------------- | ----------------------- | ----------------- | -------------- |
| Granularity           | Coarse                  | Medium            | Fine           |
| Scope                 | Project resources       | Dataset resources | Specific table |
| Management effort     | Low                     | Medium            | High at scale  |
| Best suited for       | Administration and jobs | Business domains  | Exceptions     |
| Risk of overprivilege | High                    | Moderate          | Lower          |

### 2.7 Production best practices

Use Google Groups rather than granting permissions directly to hundreds of users. Maintain separate production, staging and development projects, and assign dedicated service accounts for each pipeline.

A production Airflow service account, for example, might have Job User on an execution project, Data Viewer on source datasets, and Data Editor on its destination datasets.

It should not require BigQuery Admin across the entire organization.

**The principle of least privilege is the foundation of BigQuery security.**

## 3. What are authorized views and authorized datasets?

### 3.1 What is an authorized view?

An authorized view allows users to query selected data from underlying tables without requiring direct access to those tables.

Suppose the marketing department needs:

- Customer ID
- Region
- Country

However, it should not have access to PAN numbers, bank account numbers or account balances.

One approach would be to create a separate physical table containing only the permitted columns.

However, that introduces data duplication, synchronization requirements, storage costs and potential data freshness issues.

An authorized view solves this problem without physically duplicating the underlying data.

[data-warehouse-diagram:bq-security-authorized-view]

### 3.2 Standard view vs authorized view

A normal BigQuery logical view does not automatically provide permission to access its underlying tables.

An authorized view is a logical view that has explicitly been granted access to its source dataset.

| Feature                                | Standard view | Authorized view |
| -------------------------------------- | ------------- | --------------- |
| Stores SQL definition                  | Yes           | Yes             |
| Physically duplicates data             | No            | No              |
| Consumer needs underlying table access | Normally yes  | No              |
| Can restrict exposed columns           | Yes           | Yes             |
| Can restrict exposed rows              | Yes           | Yes             |
| Explicit source authorization          | No            | Yes             |
| Suitable for secure sharing            | Limited       | Yes             |

### 3.3 How would you implement an authorized view?

### Step 1: Create a separate dataset for sharing

```sql
CREATE SCHEMA `bank-prod.marketing_views`
OPTIONS (
    location = 'US'
);

CREATE SCHEMA `bank-prod.reporting_views`
OPTIONS (location = 'US');
```

Both sharing datasets and the source core dataset use US for this isolated example. The revised setup creates marketing_views and reporting_views consistently; precreate once rather than rerunning these CREATE statements against existing production objects.

### Step 2: Create a restricted view

```sql
CREATE VIEW `bank-prod.marketing_views.customer_summary`
AS
SELECT
    customer_id,
    region,
    country
FROM `bank-prod.core.customers`;
```

### Step 3: Authorize the view on the source dataset

In the Google Cloud Console:

1. Open the `core` dataset.
2. Select Share.
3. Select Authorize Views.
4. Add `bank-prod.marketing_views.customer_summary`.
5. Save the authorization.

This source-dataset access entry authorizes the view, not the consumers to read the base table. Preserve existing ACL entries when applying it; the JSON is an entry fragment, not a complete replacement access policy. Consumers also need view read and job permissions, and applicable fine-grained policies still apply.

The authorization is represented by a dataset access entry similar to:

```json
{
    "view": {
        "projectId": "bank-prod",
        "datasetId": "marketing_views",
        "tableId": "customer_summary"
    }
}
```

### Step 4: Grant marketing users access to the view

```sql
GRANT `roles/bigquery.dataViewer`
ON SCHEMA `bank-prod.marketing_views`
TO "group:marketing@example.com";
```

Also grant Job User on their query execution project.

### Step 5: Validate the security

Under the described authorized-view setup and applicable row/column/perimeter grants, the expected permitted query is:

```sql
SELECT *
FROM `bank-prod.marketing_views.customer_summary`;
```

The intended base-table denial assumes no other grants or group memberships provide direct access:

```sql
SELECT *
FROM `bank-prod.core.customers`;
```

Verify both allowed and denied routes using the intended identities. An authorized view is not a general bypass of underlying column controls, and existing broad base access can defeat the intended sharing boundary. [Authorized-view behavior](https://docs.cloud.google.com/bigquery/docs/authorized-views).

### 3.4 Can authorized views provide row-level restrictions?

Yes.

For example, an authorized view exclusively for Indian customer data:

```sql
CREATE VIEW `bank-prod.marketing_views.india_customers`
AS
SELECT
    customer_id,
    region,
    country
FROM `bank-prod.core.customers`
WHERE country = 'India';
```

You can also expose only aggregated information.

```sql
CREATE VIEW `bank-prod.reporting_views.regional_balance`
AS
SELECT
    region,
    currency,
    COUNT(*) AS customer_count,
    SUM(account_balance) AS total_balance
FROM `bank-prod.core.customers`
GROUP BY region, currency;
```

The consumer cannot directly retrieve individual account balances through this view.

However, aggregated datasets can still reveal information about individuals when groups are very small. For sensitive reports, consider minimum group-size thresholds, suppression and other privacy-preserving techniques.

Also, authorized views do not automatically bypass column-level security on referenced columns.

[data-warehouse-diagram:bq-security-view-aggregation]

### 3.5 What is an authorized dataset?

Imagine an enterprise with 500 authorized views.

Authorizing every view individually introduces significant administrative overhead.

An authorized dataset allows you to authorize an entire dataset containing views. Existing and future views in that dataset receive authorization to query the shared source dataset.

[data-warehouse-diagram:bq-security-authorized-dataset]

The source core dataset contains customers/accounts/transactions. The approved reporting_views dataset contains customer_summary, daily_transactions, monthly_revenue and regional_performance views, plus future controlled views. The revised regional_balance example also uses reporting_views.

The source dataset authorization would contain an entry similar to:

```json
{
    "dataset": {
        "dataset": {
            "projectId": "bank-prod",
            "datasetId": "reporting_views"
        },
        "targetTypes": ["VIEWS"]
    }
}
```

### 3.6 Authorized views vs authorized datasets

| Feature                               | Authorized view             | Authorized dataset        |
| ------------------------------------- | --------------------------- | ------------------------- |
| Authorization scope                   | Individual view             | Collection of views       |
| Future views automatically authorized | No                          | Yes                       |
| Management overhead                   | Higher                      | Lower                     |
| Granularity                           | Fine                        | Broader                   |
| Change-control requirements           | More restrictive            | More delegated            |
| Best use case                         | Selective sensitive sharing | Large reporting platforms |

The documented dataset authorized-resource limit is 2,500; authorized datasets can consolidate many view authorizations. A dataset access entry delegates trust to approved existing/future views and is not an unrestricted grant on every object type. [Authorized datasets and limits](https://docs.cloud.google.com/bigquery/docs/authorized-datasets).

### Critical production consideration

Do not allow consumers to freely create or modify views in an authorized dataset.

A principal who can read sensitive source tables and modify authorized view definitions might expose additional columns or rows to consumers.

Only trusted deployment service accounts and approved administrators should manage these views. Use version-controlled SQL, peer review and CI/CD deployment.

[data-warehouse-diagram:bq-security-view-change]

## 4. How do row access policies work?

### 4.1 What is row-level security?

Row-level security (RLS) allows multiple users to query the same physical table while seeing different subsets of records.

Consider the following customer data.

| Customer ID | Name  | Region | Balance   |
| ----------- | ----- | ------ | --------- |
| 101         | Rahul | India  | ₹5,00,000 |
| 102         | David | USA    | ₹8,00,000 |
| 103         | Priya | India  | ₹3,00,000 |
| 104         | James | UK     | ₹9,00,000 |
| 105         | Aman  | India  | ₹2,00,000 |

The access requirements are:

- Indian employees should see Indian customers.
- US employees should see US customers.
- UK employees should see UK customers.
- Global auditors should see all customers.

Without row-level security, you might maintain separate tables or views for every region.

BigQuery row access policies allow you to maintain a single centralized table instead.

### 4.2 How would you create row access policies?

### Controlled maintenance bootstrap and India policy

The first DDL below establishes the approved maintenance identities before filtered policies are added. These placeholder principals must exist and be explicitly approved; it is an example of scoped operational access, not an actual grant made here.

```sql
CREATE ROW ACCESS POLICY controlled_maintenance
ON `bank-prod.core.customers`
GRANT TO (
    "group:warehouse-maintainers@example.com",
    "serviceAccount:warehouse-publisher@bank-prod.iam.gserviceaccount.com"
)
FILTER USING (TRUE);

CREATE ROW ACCESS POLICY india_access
ON `bank-prod.core.customers`
GRANT TO ("group:india-team@example.com")
FILTER USING (region = 'India');
```

### US policy

```sql
CREATE ROW ACCESS POLICY usa_access
ON `bank-prod.core.customers`
GRANT TO ("group:usa-team@example.com")
FILTER USING (region = 'USA');
```

### UK policy

```sql
CREATE ROW ACCESS POLICY uk_access
ON `bank-prod.core.customers`
GRANT TO ("group:uk-team@example.com")
FILTER USING (region = 'UK');
```

### Global auditor policy

```sql
CREATE ROW ACCESS POLICY global_auditor_access
ON `bank-prod.core.customers`
GRANT TO ("group:auditors@example.com")
FILTER USING (TRUE);
```

The users must also have the underlying table-read and query-job permissions.

### 4.3 How does BigQuery apply these policies?

Every user executes the same SQL:

```sql
SELECT
    customer_id,
    customer_name,
    region
FROM `bank-prod.core.customers`;
```

BigQuery applies the relevant row access policies automatically.

[data-warehouse-diagram:bq-security-row-filter]

For the five supplied rows, the India policy returns Rahul 101, Priya 103 and Aman 105: three visible, two excluded. USA alone returns David 102; UK alone James 104. India+USA membership returns four rows, while an applicable TRUE auditor policy returns five. These are logical examples, not executed IAM tests.

The physical table remains unchanged. Only the records visible to the querying principal change.

When a user belongs to multiple applicable row access policies, those policies are combined using logical **OR**, not AND.

For example, membership in both India and USA groups gives the user access to both regions.

When a table has row access policies but a principal does not belong to any applicable policy, table-level read permission alone is insufficient.

BigQuery manages filteredDataViewer through row-policy grantees; do not grant it directly as a normal IAM shortcut. Establish the required controlled full-row maintenance policy before enabling filtered access, using approved administrators/service identities. An auditor TRUE policy is a broad data entitlement, not a free administrative default. [Row-policy permissions and OR semantics](https://docs.cloud.google.com/bigquery/docs/managing-row-level-security).

### 4.4 Dynamic row-level security using SESSION_USER()

Creating separate policies for thousands of users or tenants is difficult to manage.

Instead, maintain a centralized entitlement table.

```sql
CREATE TABLE `bank-prod.security.user_region_access`
(
    user_email STRING,
    allowed_region STRING
);
```

Example records:

| user_email           | allowed_region |
| -------------------- | -------------- |
| rahul@example.com   | India          |
| david@example.com   | USA            |
| james@example.com   | UK             |
| manager@example.com | India          |
| manager@example.com | USA            |

Create a dynamic policy:

```sql
CREATE ROW ACCESS POLICY dynamic_region_access
ON `bank-prod.core.customers`
GRANT TO ("group:regional-users@example.com")
FILTER USING (
    region IN (
        SELECT allowed_region
        FROM `bank-prod.security.user_region_access`
        WHERE user_email = SESSION_USER()
          AND user_email IS NOT NULL AND TRIM(user_email) != ''
          AND allowed_region IS NOT NULL AND TRIM(allowed_region) != ''
    )
);
```

`SESSION_USER()` identifies the principal executing the query.

When Rahul queries the customers table, only Indian records are returned. When the manager queries the same table, Indian and US records are returned.

Treat the entitlement table as security configuration: only approved owners may write it, and blank/null/unknown user mappings must grant no extra region. The policy author needs target/referenced-table permissions. Querying users must also satisfy the documented lookup-table read requirements; broad readable entitlement inventories can disclose organizational scope, so choose an approved limited lookup design and test actual identities. Subquery row policies have additional masking/column-access limitations. [Subquery policy implementation guidance](https://docs.cloud.google.com/cortex/docs/row-and-column-security), [masking compatibility](https://docs.cloud.google.com/bigquery/docs/column-data-masking-intro).

This pattern is particularly useful for:

- Multi-tenant SaaS applications.
- Regional banking operations.
- Insurance agent portfolios.
- Department-specific access.
- Customer-specific reporting.

Use the dynamic policy as an alternative to the static regional policies, or carefully account for their combined OR behavior.

[data-warehouse-diagram:bq-security-entitlements]

### 4.5 Multi-tenant architecture considerations

Suppose an application manages data for 10,000 tenants using a shared table.

```sql
CREATE TABLE `saas-prod.core.transactions`
(
    transaction_id STRING,
    tenant_id STRING,
    transaction_date DATE,
    amount NUMERIC
)
PARTITION BY transaction_date
CLUSTER BY tenant_id;
```

A centralized entitlement mapping can associate users with tenant IDs.

However, there is an important limitation in application-based access:

If every application request uses the same BigQuery service account, `SESSION_USER()` identifies that service account rather than the individual application user.

To enforce tenant isolation, you would need per-user federated identities, appropriately scoped service accounts, or a separately enforced application authorization layer. For highly sensitive tenants, consider stronger physical isolation using separate datasets or projects.

[data-warehouse-diagram:bq-security-tenant-identity]

### 4.6 Performance and production limitations

Row-level security provides strong centralized filtering, but it has operational considerations.

| Consideration               | Impact                                                        |
| --------------------------- | ------------------------------------------------------------- |
| Partition pruning           | Policy predicates themselves do not provide partition pruning |
| Complex entitlement lookups | Can increase execution overhead                               |
| BI Engine                   | Acceleration limitations apply                                |
| Materialized views          | Optimization benefits can be restricted                       |
| Multiple policies           | OR semantics can unintentionally broaden access               |
| Shared service accounts     | End-user identity may be unavailable                          |
| Table overwrite             | Certain operations remove row access policies                 |

In particular, operations using `WRITE_TRUNCATE` can remove existing row access policies. Deployment pipelines should verify that security policies remain intact after table replacement, copying, restoration or backfills.

RLS predicates do not substitute for explicit pruning predicates, and overwrite/copy/restore behavior must be checked by operation. Verify policies before publishing/reopening the target rather than exposing data during a repair window. Filtering one percent of visible rows does not promise ninety-nine-percent processing savings. [RLS feature interactions](https://docs.cloud.google.com/bigquery/docs/using-row-level-security-with-features).

## 5. What are policy tags?

### 5.1 What is column-level security?

Row-level security restricts records.

Column-level security restricts access to specific attributes within those records.

For example, a financial analyst may be allowed to access customer balances but not PAN numbers or account numbers.

| Column          | Classification         |
| --------------- | ---------------------- |
| customer_id     | Internal               |
| customer_name   | Confidential           |
| email           | PII                    |
| phone_number    | PII                    |
| pan_number      | Highly restricted      |
| account_number  | Highly restricted      |
| account_balance | Financial confidential |
| region          | Internal               |

Creating separate tables for every combination of sensitive columns is difficult to maintain.

BigQuery supports centralized column-level access control using **policy tags**.

### 5.2 What is a policy tag taxonomy?

A taxonomy is a hierarchical classification of data sensitivity.

A policy tag represents a category within that taxonomy that can be attached to a BigQuery column.

[data-warehouse-diagram:bq-security-taxonomy]

Public: published metrics. Internal: customer/region/product IDs. Confidential personal: name/email/phone; confidential financial: income/balances. Highly restricted: government identifiers and banking/payment identifiers. These classifications are illustrative and need an approved organizational policy.

Instead of assigning access separately to thousands of columns, administrators define permissions at the classification level.

All columns associated with a given policy tag are then governed through that centralized security policy.

### 5.3 How would you implement policy tags?

### Step 1: Create a taxonomy

Navigate to BigQuery Security Center and its policy tag taxonomy management page.

Create:

```text
Taxonomy: enterprise_data_classification
```

### Step 2: Create policy tags

```text
PUBLIC
INTERNAL
CONFIDENTIAL_PII
CONFIDENTIAL_FINANCIAL
RESTRICTED_IDENTIFIERS
```

### Step 3: Enable access control

Ensure that access enforcement is enabled for the taxonomy, or configure the corresponding data policies through supported APIs.

Creating classifications alone is not sufficient to enforce security.

### Step 4: Attach policy tags to BigQuery columns

A BigQuery JSON schema can contain a policy tag reference.

```json
[
    {
        "name": "customer_id",
        "type": "INT64",
        "mode": "NULLABLE"
    },
    {
        "name": "pan_number",
        "type": "STRING",
        "mode": "NULLABLE",
        "policyTags": {
            "names": [
                "projects/bank-governance/locations/us/taxonomies/123/policyTags/456"
            ]
        }
    }
]
```

The taxonomy location must be compatible with the dataset location.

The IDs are illustrative. This two-column JSON is only a **schema fragment**: merge the tag assignment into the complete existing schema without removing other columns or changing modes. Classification metadata alone is not enforcement; keep the required policy-tag/data-policy APIs and access configuration enabled. Knowledge Catalog naming does not remove the datacatalog identifiers still used by this policy-tag path. [Policy-tag enforcement](https://docs.cloud.google.com/bigquery/docs/column-level-security), [catalog compatibility](https://docs.cloud.google.com/knowledge-catalog/docs/upgrade-dataplex-universal-catalog).

### Step 5: Grant access to appropriate groups

Grant the following role on the relevant policy tags:

```text
roles/datacatalog.categoryFineGrainedReader
```

For example:

| Group            | Policy tag access                  |
| ---------------- | ---------------------------------- |
| Marketing        | Internal                           |
| Finance          | Financial confidential             |
| Customer support | Confidential PII, where necessary  |
| Compliance       | Restricted identifiers             |
| Auditors         | Approved sensitive classifications |

Grant Fine-Grained Reader on the intended policy tag/taxonomy scope in this policy-tag model, alongside normal query/data permissions. A view or tag grant alone is not a complete authorization path. [Column-level access](https://docs.cloud.google.com/bigquery/docs/column-level-security).

### 5.4 What happens when a user queries a restricted column?

Suppose an analyst has access to the customers table but not the policy tag attached to `pan_number`.

The following query succeeds:

```sql
SELECT
    customer_id,
    region
FROM `bank-prod.core.customers`;
```

The following query fails if no masking entitlement is available:

```sql
SELECT
    customer_id,
    pan_number
FROM `bank-prod.core.customers`;
```

The following query may also fail because it includes the restricted column:

```sql
SELECT *
FROM `bank-prod.core.customers`;
```

The analyst can explicitly exclude restricted columns:

```sql
SELECT * EXCEPT (
    pan_number,
    account_number
)
FROM `bank-prod.core.customers`;
```

This succeeds only if the analyst is permitted to access all remaining columns.

[data-warehouse-diagram:bq-security-column-query]

### 5.5 Why use policy tags instead of authorized views?

| Feature                      | Policy tags           | Authorized views    |
| ---------------------------- | --------------------- | ------------------- |
| Security granularity         | Column classification | View definition     |
| Reusability                  | Across many tables    | Per view or dataset |
| Source data duplication      | None                  | None                |
| Central classification       | Yes                   | Not inherently      |
| Row filtering                | No                    | Yes                 |
| Aggregation                  | No                    | Yes                 |
| Direct table access required | Normally yes          | No                  |

Policy tags are preferred when sensitive classifications must be governed consistently across hundreds or thousands of tables.

Authorized views are preferable when consumers need curated business datasets rather than direct access to source tables.

Both mechanisms can be used together.

### 5.6 Production considerations

Maintain policy tags centrally in a governance project. Integrate sensitive-data discovery with Google Cloud Sensitive Data Protection.

Schema evolution pipelines should also detect newly introduced sensitive columns.

For example, if a CDC pipeline automatically introduces a new field named `tax_identification_number`, the pipeline should not publish the unclassified field to consumers without a governance review.

Also verify policy tag behavior when copying tables, creating derived tables, restoring backups or moving data across regions. Policy metadata should be treated as part of the table deployment contract.

[data-warehouse-diagram:bq-security-schema-gate]

## 6. How does dynamic data masking work?

### 6.1 What is dynamic data masking?

Dynamic data masking allows different users to see different representations of sensitive data, depending on their permissions, without modifying the original stored values.

Unlike column-level access control, which can completely deny access to a column, masking allows users to access a protected representation of that column.

Consider the original data:

```text
Customer name: Rahul Sharma
Email: rahul@gmail.com
PAN: ABCDE1234F
Account number: 123456789012
Account balance: 500000
```

A customer support employee may need to verify the last four digits of an account number but should not see the entire account number.

A compliance officer, however, may require access to the original value.

[data-warehouse-diagram:bq-security-masking]

The source's sample support presentation is customer ID 101, customer name Rahul Sharma, email XXXXX@gmail.com, PAN NULL, account XXXXX9012 and balance NULL. This assumes explicit permitted name access and configured masks for **every selected** protected column. A denied column does not become a null mask automatically; selecting it can fail the entire query.

The original table still contains the original values. No separate masked copy is required.

### 6.2 What masking techniques does BigQuery support?

| Masking technique     | Original value    | Masked value                    |
| --------------------- | ----------------- | ------------------------------- |
| Nullify               | `500000`          | `NULL`                          |
| Default value         | `500000`          | `0`                             |
| SHA-256 hash          | `ABCDE1234F`      | Hash representation             |
| Last four characters  | `123456789012`    | `XXXXX9012`                     |
| First four characters | `ABCDE1234F`      | `ABCDXXXXX`                     |
| Email masking         | `rahul@gmail.com` | `XXXXX@gmail.com`               |
| Date year masking     | `1995-08-17`      | `1995-01-01`                    |
| Custom masking        | `500000`          | Business-defined representation |

BigQuery also supports random-hash masking for applicable column-level data policies. Unlike deterministic hashing, its output changes between queries.

The predefined first/last-four rules use a fixed XXXXX marker, not a length-preserving redaction; strings of four characters or fewer are hashed instead. RANDOM_HASH applies to direct-column data policies, not policy tags, changes salt per query and supports within-query joins only under the documented same-policy-project conditions. The simpler deterministic-hash example below has different persistence/linkability properties. [Masking rules and scopes](https://docs.cloud.google.com/bigquery/docs/column-data-masking-intro).

### 6.3 How would you implement dynamic data masking?

### Step 1: Create a policy tag

For example:

```text
RESTRICTED_BANK_ACCOUNT
```

### Step 2: Attach it to the account_number column

```text
Table: bank-prod.core.customers
Column: account_number
Policy tag: RESTRICTED_BANK_ACCOUNT
```

### Step 3: Create a BigQuery data policy

Configure:

| Property              | Value                      |
| --------------------- | -------------------------- |
| Data policy name      | account_number_mask        |
| Associated policy tag | RESTRICTED_BANK_ACCOUNT    |
| Data policy type      | Data masking               |
| Masking expression    | Last four characters       |
| Principal             | support@example.com group |

This can be configured through the BigQuery Security Center or the BigQuery Data Policy API.

BigQuery also supports creating data policies directly on columns, providing an alternative to the taxonomy-based approach.

### Step 4: Grant masked access

For this policy-tag-linked example, grant the support group Masked Reader on the intended data masking policy (or deliberately supported ancestor scope):

```text
roles/bigquerydatapolicy.maskedReader
```

Grant compliance Fine-Grained Reader on the intended policy-tag scope:

```text
roles/datacatalog.categoryFineGrainedReader
```

Both groups also need normal query and table-read permissions.

### Step 5: Validate the output

Both employees execute:

```sql
SELECT
    customer_id,
    account_number
FROM `bank-prod.core.customers`;
```

**Compliance employee output:**

| customer_id | account_number |
| ----------- | -------------- |
| 101         | 123456789012   |

**Support employee output:**

| customer_id | account_number |
| ----------- | -------------- |
| 101         | XXXXX9012      |

The SQL and underlying physical table remain the same.

### 6.4 How do masked and unmasked permissions interact?

| Fine-Grained Reader | Masked Reader | Result                                                         |
| ------------------- | ------------- | -------------------------------------------------------------- |
| Yes                 | No            | Original value                                                 |
| No                  | Yes           | Masked value                                                   |
| No                  | No            | Access denied                                                  |
| Yes                 | Yes           | Depends on policy-tag hierarchy and applicable role precedence |

For the policy-tag path, role evaluation ascends from the column's tag; a nearer masking entitlement can determine the result before a higher raw-read grant is reached. Same-level raw-read precedence does not mean that every inherited Fine-Grained Reader grant overrides every mask. The direct-column policy alternative has its own grants: do not interchange role scopes.

Applicable masking rules follow the documented priority, not a sequential composition or an assumed most-restrictive rule. Validate the effective principal and hierarchy, including multiple group memberships. [Masking authorization inheritance](https://docs.cloud.google.com/bigquery/docs/column-data-masking-intro#authorization_inheritance_in_a_policy_tag_hierarchy).

[data-warehouse-diagram:bq-security-mask-precedence]

### 6.5 Dynamic masking vs static masking

| Feature                              | Dynamic masking            | Static masking               |
| ------------------------------------ | -------------------------- | ---------------------------- |
| Original data modified               | No                         | Masked copy is transformed   |
| Separate dataset required            | No                         | Usually                      |
| User-specific behavior               | Yes                        | No, for the same masked copy |
| Storage overhead                     | Low                        | Potentially significant      |
| Production analytics                 | Excellent use case         | Possible                     |
| Development and testing              | Possible                   | Often preferable             |
| External data sharing                | Requires controlled access | Useful for sanitized copies  |
| Protection against re-identification | Depends on rule            | Depends on transformation    |

For development environments, I would generally prefer a physically sanitized dataset created using tokenization or de-identification rather than relying exclusively on dynamic masking of production data.

This reduces the risk associated with accidental privilege changes or unauthorized access to the original production table.

### 6.6 Can masked columns still be used in joins?

It depends on the masking technique.

A deterministic hash can preserve equality relationships.

For example:

[data-warehouse-diagram:bq-security-masked-joins]

If both columns use compatible deterministic hashing, equality-based joins may still work.

However, nullification and default-value masking destroy uniqueness.

If every account number becomes `NULL` or the same default value, the column is no longer a useful join key.

Similarly, hashing predictable values such as phone numbers does not guarantee anonymity because an attacker may enumerate possible input values.

**Data masking is not equivalent to encryption or irreversible anonymization.**

## 7. What are customer-managed encryption keys (CMEK)?

### 7.1 How does BigQuery encrypt data by default?

BigQuery automatically encrypts stored customer data using Google-managed encryption keys.

Data is also protected in transit using encrypted communication protocols.

Organizations therefore do not need to explicitly configure encryption to obtain basic encryption-at-rest protection.

However, regulated organizations may require additional control over encryption keys, including:

- Key ownership and management.
- Key rotation schedules.
- Key access permissions.
- Separation of administrative responsibilities.
- Key revocation.
- Encryption compliance auditing.

Customer-managed encryption keys provide this additional control.

### 7.2 What is CMEK?

CMEK allows organizations to manage the cryptographic keys protecting BigQuery data through Google Cloud Key Management Service (Cloud KMS).

Google continues to operate BigQuery's storage and encryption infrastructure, while the organization controls the relevant key-encryption keys.

This uses an envelope encryption model.

[data-warehouse-diagram:bq-security-envelope]

CMEK protects the encryption-key hierarchy rather than sending every row through a KMS encryption call. Preserve key/identity/location dependencies and remember that temporary results and derived destinations have their own encryption settings. [BigQuery CMEK behavior](https://docs.cloud.google.com/bigquery/docs/customer-managed-encryption).

### 7.3 Google-managed keys vs CMEK

| Feature                        | Google-managed keys      | CMEK                              |
| ------------------------------ | ------------------------ | --------------------------------- |
| Encryption at rest             | Yes                      | Yes                               |
| Key management                 | Google                   | Customer through Cloud KMS        |
| Customer-controlled rotation   | No                       | Yes                               |
| Customer-controlled revocation | No                       | Yes                               |
| Separate key administration    | Limited customer control | Supported                         |
| Additional KMS costs           | No                       | Yes                               |
| Operational complexity         | Low                      | Higher                            |
| Regulatory requirements        | Standard                 | Advanced key-control requirements |

### 7.4 How would you configure CMEK for BigQuery?

Consider the following architecture:

[data-warehouse-diagram:bq-security-key-setup]

The sample data project is bank-prod; the separate key project bank-security has bank-keyring/bigquery-key in the compatible us location. Obtain the **data project's** actual encryption service identity rather than substituting the execution project or a guessed number.

### Step 1: Create a Cloud KMS key ring

```bash
gcloud kms keyrings create bank-keyring \
    --project=bank-security \
    --location=us
```

### Step 2: Create a cryptographic key

```bash
gcloud kms keys create bigquery-key \
    --project=bank-security \
    --location=us \
    --keyring=bank-keyring \
    --purpose=encryption
```

### Step 3: Identify the BigQuery encryption service account

```bash
bq --project_id=bank-prod \
    show --encryption_service_account
```

The returned service account generally follows this format:

```text
bq-PROJECT_NUMBER@bigquery-encryption.iam.gserviceaccount.com
```

### Step 4: Grant encryption and decryption permissions

```bash
gcloud kms keys add-iam-policy-binding bigquery-key \
    --project=bank-security \
    --location=us \
    --keyring=bank-keyring \
    --member="serviceAccount:bq-PROJECT_NUMBER@bigquery-encryption.iam.gserviceaccount.com" \
    --role="roles/cloudkms.cryptoKeyEncrypterDecrypter"
```

This allows the BigQuery encryption service account to use the key without making it a key administrator.

### Step 5: Configure default dataset encryption

```sql
CREATE SCHEMA `bank-prod.secure_core`
OPTIONS (
    location = 'US',
    default_kms_key_name =
        'projects/bank-security/locations/us/keyRings/bank-keyring/cryptoKeys/bigquery-key'
);
```

New tables created in this dataset inherit the default CMEK configuration unless another supported customer-managed key is specified.

### Step 6: Configure table-specific encryption if necessary

```sql
CREATE TABLE `bank-prod.core.secure_customers`
(
    customer_id INT64,
    account_number STRING,
    balance NUMERIC,
    currency STRING NOT NULL
)
OPTIONS (
    kms_key_name =
        'projects/bank-security/locations/us/keyRings/bank-keyring/cryptoKeys/bigquery-key'
);
```

The secure_core default applies to eligible new tables in that dataset, not retroactively to all existing core tables. secure_customers in core demonstrates an explicit key instead; this encryption-only DDL does not copy row/tag/IAM policies from customers. Validate the actual compatible dataset/key location and data-project service-agent permission.

### 7.5 What happens when a CMEK key is rotated?

Suppose the KMS key initially has version 1.

The example key has versions one and two.

After rotation, version 2 becomes the primary version for new encryption operations.

However, existing BigQuery tables are not automatically migrated to the latest key version simply because Cloud KMS rotates the key.

[data-warehouse-diagram:bq-security-rotation]

After rotation, new encryption operations use the new primary version, while existing table dependencies can still use the earlier version. Inventory dependencies, update the intended tables and verify usable reads before retiring old versions.

To migrate an existing table, update its encryption configuration using the same Cloud KMS key.

```sql
ALTER TABLE `bank-prod.core.secure_customers`
SET OPTIONS (
    kms_key_name =
        'projects/bank-security/locations/us/keyRings/bank-keyring/cryptoKeys/bigquery-key'
);
```

Updating an existing table with the same key can move it to the current key version; rotation alone does not migrate all existing tables. Backups/snapshots/other dependents and recovery paths need their own validation before old versions are disabled or destroyed. [CMEK key rotation](https://docs.cloud.google.com/bigquery/docs/customer-managed-encryption#key_rotation).

### 7.6 What happens if a CMEK key becomes unavailable?

Consider the following situations.

| Event                         | Potential impact                                   |
| ----------------------------- | -------------------------------------------------- |
| Key disabled                  | BigQuery can lose access to protected data         |
| Decryption permission removed | Queries and writes may fail                        |
| Key version destroyed         | Dependent data may become permanently inaccessible |
| KMS configuration failure     | Pipeline and reporting failures                    |
| Incorrect key location        | Resource creation or configuration failure         |

CMEK introduces an additional availability dependency.

Although the organization gains more control over encryption, incorrect key management can cause a major production outage or permanent data loss.

### Separation of duties

A strong enterprise architecture separates responsibilities.

| Team                                | Responsibility                         |
| ----------------------------------- | -------------------------------------- |
| Security administrators             | Manage encryption keys                 |
| Data engineers                      | Manage pipelines and tables            |
| IAM administrators                  | Manage identity permissions            |
| Compliance team                     | Review access and encryption controls  |
| BigQuery encryption service account | Use keys for encryption and decryption |

Data engineers should not have unrestricted permission to destroy production encryption keys.

[data-warehouse-diagram:bq-security-key-availability]

### 7.7 Does CMEK prevent unauthorized SQL access?

No.

This is an important interview distinction.

CMEK protects stored data and provides control over the cryptographic keys used to protect it.

If a user has valid BigQuery query permissions and the encryption key is available to BigQuery, the user can still query the data, subject to IAM, row-level security and column-level security.

The user does not individually need access to the KMS key to execute a normal authorized query.

CMEK is not a replacement for IAM or fine-grained data access controls.

## 8. How do VPC Service Controls help prevent data exfiltration?

### 8.1 What is data exfiltration?

Data exfiltration refers to the unauthorized transfer of sensitive data outside an approved security boundary.

For example, an employee has legitimate access to a BigQuery customer table.

However, the organization does not want that employee to transfer the table to a personal Google Cloud project or an externally controlled storage bucket.

IAM may permit the employee to read the source table and write to a destination resource that they independently control.

This creates a security risk that cannot always be addressed through source table IAM alone.

### 8.2 What are VPC Service Controls?

VPC Service Controls (VPC-SC) allow organizations to establish security perimeters around supported Google Cloud services and resources.

These perimeters provide an additional authorization boundary independently of IAM.

A supported operation must satisfy applicable IAM and perimeter controls together, as well as required fine-grained/key controls. Perimeter rules are an additional service boundary, not a dataset role. [BigQuery service perimeters](https://docs.cloud.google.com/bigquery/docs/vpc-sc).

### 8.3 How does a service perimeter work?

[data-warehouse-diagram:bq-security-perimeter]

A service perimeter could contain the following projects:

```text
bank-prod
bank-storage-prod
bank-dataflow-prod
bank-orchestration-prod
bank-analytics-prod
```

Restricted services could include:

```text
bigquery.googleapis.com
storage.googleapis.com
bigquerystorage.googleapis.com
bigquerydatapolicy.googleapis.com
datacatalog.googleapis.com
```

Additional supported services are included according to pipeline dependencies and security requirements.

### 8.4 Example: Preventing unauthorized data export

Suppose an analyst attempts to export sensitive records.

```sql
EXPORT DATA
OPTIONS (
    uri = 'gs://external-personal-bucket/customers-*.csv',
    format = 'CSV',
    overwrite = TRUE
)
AS
SELECT *
FROM `bank-prod.core.customers`;
```

Assume the analyst has:

- Permission to read the source BigQuery table.
- Permission to write to the external Cloud Storage bucket.

Without an appropriate service perimeter, the export might succeed.

With a properly configured VPC Service Controls perimeter protecting BigQuery and Cloud Storage, the export can be blocked because the destination is outside the permitted boundary.

The operation may fail with an error such as:

```text
PERMISSION_DENIED

Request is prohibited by organization's policy.
```

Meanwhile, exporting to an approved internal bucket can succeed, provided the user also has the necessary IAM permissions.

[data-warehouse-diagram:bq-security-export]

### 8.5 What are ingress and egress policies?

### Ingress policies

Ingress policies define permitted access into a service perimeter.

Example:

An approved enterprise reporting application outside the perimeter needs to query a protected BigQuery dataset.

An ingress rule can permit narrowly scoped access based on:

| Parameter   | Example                            |
| ----------- | ---------------------------------- |
| Identity    | Approved reporting service account |
| Source      | Trusted project or access level    |
| Destination | Protected BigQuery project         |
| Service     | BigQuery API                       |
| Operations  | Approved API methods               |

### Egress policies

Egress policies define permitted access or operations crossing from protected resources to external resources.

For example, a regulatory reporting process may require exporting an approved reporting dataset to a dedicated external project.

Rather than opening the entire perimeter, administrators should restrict the permitted identity, destination, services and operations.

**An ingress or egress exception does not independently grant IAM permissions.** Both authorization layers must permit the operation.

[data-warehouse-diagram:bq-security-exceptions]

### 8.6 What are access levels?

Access levels are defined using Google Cloud Access Context Manager.

Depending on the configuration, they can incorporate attributes such as corporate network IP ranges, identity and supported device or contextual requirements.

For example:

```text
Access Level: Corporate Trusted Access

Requirements:
    Approved corporate identity
    Approved network or applicable device context
```

These can be used to restrict how users access protected cloud resources.

This is especially useful when employees work remotely or access sensitive analytical platforms through enterprise-managed devices.

### 8.7 How would you implement VPC Service Controls?

### Step 1: Identify sensitive projects

Separate sensitive production resources from development, public-facing and less sensitive workloads.

### Step 2: Identify service dependencies

For a typical BigQuery pipeline:

[data-warehouse-diagram:bq-security-dependencies]

The example data path is Cloud Storage → Dataflow/Cloud Composer → BigQuery → approved BI tools. Inventory the actual projects, identities, API calls and cross-boundary operations, including keys, policy-tag/data-policy APIs, logging and recovery dependencies.

Identify which projects and supported APIs participate in data movement.

### Step 3: Configure Access Context Manager

Create or use the organization's access policy and define appropriate access levels.

### Step 4: Create a service perimeter

The revised bash example creates a **dry-run configuration for a new perimeter**, not enforced protection. Its two project numbers and API list are placeholders, not a full dependency inventory:

```bash
gcloud access-context-manager perimeters dry-run create bank_prod_perimeter \
    --perimeter-title="Bank Production Perimeter" \
    --perimeter-type=regular \
    --perimeter-resources=projects/123456789012,projects/234567890123 \
    --perimeter-restricted-services=bigquery.googleapis.com,storage.googleapis.com,bigquerystorage.googleapis.com,bigquerydatapolicy.googleapis.com,datacatalog.googleapis.com \
    --policy=ACCESS_POLICY_ID
```

The actual project numbers, policy ID, access levels and ingress/egress policies must be customized for the organization.

### Step 5: Test using dry-run mode

Before enforcing the perimeter, evaluate how it affects existing workloads.

Validate:

- Scheduled queries.
- Cross-project queries.
- Airflow and Cloud Composer pipelines.
- Dataflow streaming jobs.
- Cloud Storage imports and exports.
- BI dashboards.
- External tables and connections.
- Disaster recovery processes.

Dry-run evaluates/report violations but does not deny operations that only violate its proposed rules. Existing enforcement, if any, still applies. Review violations and authorized exceptions, then make a separate controlled enforcement change only after validation. [Dry-run creation syntax](https://docs.cloud.google.com/sdk/gcloud/reference/access-context-manager/perimeters/dry-run/create).

### Step 6: Enforce and monitor

Once dependencies and exceptions have been reviewed, enforce the perimeter.

Monitor policy violation logs and investigate unexpected ingress or egress requests.

[data-warehouse-diagram:bq-security-perimeter-rollout]

### 8.8 IAM vs VPC Service Controls

| Characteristic                           | IAM                             | VPC Service Controls        |
| ---------------------------------------- | ------------------------------- | --------------------------- |
| Primary objective                        | Resource authorization          | Service boundary protection |
| Controls identities                      | Yes                             | Yes, in perimeter rules     |
| Controls resource permissions            | Yes                             | Not a replacement for IAM   |
| Row or column security                   | Through related access controls | No                          |
| Restricts cross-perimeter transfers      | Not inherently                  | Yes                         |
| Restricts contextual access              | Through applicable policies     | Yes                         |
| Protects against compromised credentials | Partially                       | Additional protection       |
| Replaces network firewall                | No                              | No                          |

Consider the following combinations:

| IAM authorization | Perimeter authorization | Result            |
| ----------------- | ----------------------- | ----------------- |
| Allowed           | Allowed                 | Request permitted |
| Allowed           | Denied                  | Request blocked   |
| Denied            | Allowed                 | Request blocked   |
| Denied            | Denied                  | Request blocked   |

### 8.9 Is VPC Service Controls the same as a VPC firewall?

No.

A VPC firewall primarily controls network traffic at the virtual network level.

VPC Service Controls enforce service-level boundaries for supported managed Google Cloud services.

BigQuery is a serverless managed service. It does not reside inside a customer's VPC subnet in the same way as a Compute Engine virtual machine.

Therefore, a traditional subnet firewall alone is insufficient to control every BigQuery API operation and cross-project data transfer.

### 8.10 Limitations of VPC Service Controls

VPC Service Controls reduce data exfiltration risks but do not eliminate them.

For example, an authorized employee who is permitted to view sensitive data may still manually copy information from a query result, photograph a screen or transfer data through channels outside the perimeter's enforcement scope.

VPC Service Controls also do not replace general internet egress filtering, endpoint security, data masking or data loss prevention.

A complete solution must combine perimeter security with least privilege, endpoint protection, sensitive-data discovery and monitoring.

## 9. How would you implement enterprise data governance in BigQuery?

Security controls determine who can access data. Data governance goes further by establishing ownership, classification, discoverability, quality, lineage, retention and accountability.

### 9.1 Data catalog and metadata management

Knowledge Catalog is the current name for Dataplex Universal Catalog; existing dataplex API/CLI/IAM identifiers remain operational. Catalog discovery does not grant data read or replace policy enforcement. [Catalog compatibility](https://docs.cloud.google.com/knowledge-catalog/docs/upgrade-dataplex-universal-catalog).

For every important dataset or table, maintain:

| Metadata attribute   | Example                          |
| -------------------- | -------------------------------- |
| Business owner       | Finance department               |
| Technical owner      | Data Engineering                 |
| Data steward         | Finance governance team          |
| Business description | Customer account transactions    |
| Sensitivity          | Financial confidential           |
| Source system        | PostgreSQL banking platform      |
| Refresh frequency    | Every 15 minutes                 |
| Data retention       | Seven years, if required         |
| SLA                  | Data available within 20 minutes |
| Quality expectations | Unique transaction ID            |

This helps users discover trustworthy data without manually investigating hundreds of datasets.

Metadata management and actual data access should be treated separately. Discovering a table through a catalog does not automatically grant permission to read it.

### 9.2 Sensitive data discovery

Use Google Cloud Sensitive Data Protection, formerly Cloud DLP, to identify sensitive information such as PAN numbers, email addresses, phone numbers, credit card numbers and government-issued identifiers.

A production classification workflow could look like this:

[data-warehouse-diagram:bq-security-classification]

Sensitive Data Protection can profile/inspect/de-identify data; use review and enforcement gates rather than treating detection confidence as an automatic complete classification guarantee. [BigQuery governance and sensitive-data discovery](https://docs.cloud.google.com/bigquery/docs/data-governance).

For production, classification should be integrated with schema evolution and deployment checks rather than performed only once when a table is created.

### 9.3 Data lineage

Data lineage helps trace how data moves through different systems.

[data-warehouse-diagram:bq-security-lineage]

Lineage is useful for impact analysis, schema changes, audit investigations and determining whether sensitive information has propagated into downstream datasets.

For pipelines where lineage is not captured automatically, publish lineage metadata using supported APIs or integrations.

### 9.4 Data quality governance

Define centralized data quality rules.

For a transaction table, examples include:

```text
transaction_id must not be NULL
transaction_id must be unique
transaction_date must be valid
currency must belong to the approved currency list
customer_id must reference a valid customer
transaction status must be an approved value
```

For the separate bank transaction-quality example, define the referenced table contract before the profiling query:

```sql
CREATE TABLE `bank-prod.core.transactions`
(
    transaction_id STRING,
    customer_id INT64,
    transaction_date DATE,
    transaction_amount NUMERIC,
    currency STRING,
    status STRING
);
```

The query below profiles missing IDs/customer values, date/amount absence and the illustrative currency allowlist. It does not establish key uniqueness, customer referential integrity or valid business statuses; those need separate exact checks against the agreed grain/reference/cut:

```sql
SELECT
    COUNT(*) AS total_records,
    COUNTIF(transaction_id IS NULL OR TRIM(transaction_id) = '') AS invalid_ids,
    COUNTIF(customer_id IS NULL) AS missing_customers,
    COUNTIF(currency IS NULL OR currency NOT IN ('INR', 'USD', 'EUR'))
        AS invalid_currencies,
    COUNTIF(transaction_date IS NULL) AS missing_transaction_dates,
    COUNTIF(transaction_amount IS NULL) AS missing_amounts
FROM `bank-prod.core.transactions`;
```

Define quality thresholds and determine whether violations should trigger alerts, quarantine records or block downstream publication.

[data-warehouse-diagram:bq-security-quality]

### 9.5 Auditing and monitoring

BigQuery integrates with Cloud Audit Logs to provide information about administrative operations and data access.

Use audit logs to investigate:

| Security question                       | Monitoring approach                 |
| --------------------------------------- | ----------------------------------- |
| Who queried a sensitive table?          | Data Access audit logs              |
| Who modified IAM permissions?           | Administrative activity logs        |
| Who changed a row access policy?        | BigQuery audit logs                 |
| Who exported customer data?             | Query and extract job audit events  |
| Who disabled an encryption key?         | Cloud KMS audit logs                |
| Who attempted an unauthorized transfer? | VPC Service Controls violation logs |

BigQuery `INFORMATION_SCHEMA` also provides useful operational metadata.

For example, to investigate high-volume query activity:

```sql
SELECT
    user_email,
    COUNT(*) AS query_count,
    COUNTIF(error_result IS NOT NULL) AS failed_queries,
    COUNTIF(total_bytes_processed IS NULL) AS unknown_processed_jobs,
    COUNTIF(total_bytes_billed IS NULL) AS unknown_billed_jobs,
    SUM(total_bytes_processed) AS bytes_processed,
    SUM(total_bytes_billed) AS bytes_billed
FROM
    `bank-analytics`.`region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT
WHERE
    creation_time >= TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 7 DAY
    )
    AND job_type = 'QUERY'
    AND state = 'DONE'
    AND statement_type IS DISTINCT FROM 'SCRIPT'
GROUP BY user_email
ORDER BY bytes_processed DESC;
```

This can help identify abnormal query behavior, although it does not by itself prove that data exfiltration occurred.

Use centralized logging exports and appropriate retention policies for longer-term compliance investigations.

[data-warehouse-diagram:bq-security-audit]

### 9.6 Data retention and lifecycle management

Not all enterprise data should be retained indefinitely.

For example:

| Data category                | Illustrative retention               |
| ---------------------------- | ------------------------------------ |
| Temporary staging tables     | 7 days                               |
| Application logs             | 90 days                              |
| Operational snapshots        | 30 days                              |
| Customer transaction history | According to legal requirements      |
| Audit logs                   | According to compliance requirements |
| Development data             | Short-lived                          |

Partition expiration can automate data lifecycle management.

```sql
CREATE TABLE `bank-prod.logs.application_events`
(
    event_id STRING,
    event_timestamp TIMESTAMP,
    event_type STRING
)
PARTITION BY DATE(event_timestamp)
OPTIONS (
    partition_expiration_days = 90
);
```

The example expires partitions on their UTC time boundaries under the configured ninety-day policy. Late loading into an already expired partition can expire that data immediately. This is a lifecycle example, not a legal retention policy; coordinate approved holds, recoverable history and every retained/derived copy before applying deletion rules.

For regulated data, retention must be coordinated with time travel, fail-safe retention, backups, snapshots, downstream copies, legal holds and applicable deletion requirements.

## 10. Real-world system design: Secure BigQuery data warehouse for a bank

Suppose you are designing an enterprise BigQuery platform with the following requirements:

| Requirement       | Scale                     |
| ----------------- | ------------------------- |
| Employees         | 5,000                     |
| Departments       | 20                        |
| Customer records  | 50 million                |
| Transactions      | 10 billion                |
| Warehouse size    | 100 TB                    |
| Sensitive data    | PII and financial records |
| Reporting regions | India, USA and Europe     |

These are illustrative design assumptions.

### 10.1 Proposed architecture

[data-warehouse-diagram:bq-security-bank-platform]

The security and governance projects must have appropriate IAM and perimeter connectivity for their required operations.

### 10.2 Project separation

| Project                  | Responsibility                       |
| ------------------------ | ------------------------------------ |
| bank-ingestion-prod      | Datastream, Dataflow and ingestion   |
| bank-warehouse-prod      | Production analytical data           |
| bank-finance-analytics   | Finance query execution              |
| bank-marketing-analytics | Marketing query execution            |
| bank-risk-analytics      | Risk analysis                        |
| bank-security            | Cloud KMS                            |
| bank-governance          | Policy tags, metadata and governance |
| bank-dev                 | Development and sanitized test data  |
| bank-audit               | Centralized security logs            |

### 10.3 Department access matrix

### Illustrative department entitlement design

The pasted matrix contained empty cells. This completed teaching proposal must be mapped to approved business entitlements before configuring grants; it is not observed account access.

| Department | PII | PAN | Account number | Balance | Rows |
| --- | --- | --- | --- | --- | --- |
| Finance | Approved masked subset | Denied | Masked if needed | Approved original by currency | Approved regions/portfolios |
| Marketing | Denied from source; approved curated fields | Denied | Denied | Approved aggregates only | Approved curated scope |
| Support | Approved contact subset | Denied | Last-four mask | Denied unless separately approved | Assigned customer scope |
| Risk | Approved masked subset | Denied unless separately approved | Masked/tokenized as approved | Approved original by currency | Approved model scope |
| Compliance | Approved original | Approved original | Approved original | Approved original | Explicitly approved scope |
| Engineering humans | Sanitized development data by default | Denied by default | Denied by default | Sanitized development data | Test/approved operational scope |

Pipeline service accounts have separately reviewed operational permissions; they do not inherit a blanket human engineering or compliance entitlement.

[data-warehouse-diagram:bq-security-department-matrix]

Row-level security further restricts users to their approved regions, customer portfolios or tenants.

The compliance department might have full access, but those privileges should be explicitly approved, periodically reviewed and monitored.

### 10.4 Data residency and regional isolation

For a global financial institution, geographical data residency may be required.

A possible architecture is:

[data-warehouse-diagram:bq-security-residency]

The example separates bank-eu-prod (BigQuery EU and compatible eu KMS), bank-us-prod (US/us) and bank-india-prod (Mumbai asia-south1 for dataset/key). Other regional services must use actual supported approved locations; a multi-region identifier is not a universal setting for every service.

Data residency must be enforced across the entire pipeline, including source replication, temporary storage, query destinations, backups, disaster recovery, metadata, logs and downstream services.

VPC Service Controls provide service-boundary protection but do not independently guarantee geographic data residency.

If data must remain within the European Union, for example, verify the location and data-handling guarantees of every service involved.

### 10.5 Infrastructure as Code and CI/CD

I would manage security configurations using Terraform and version-controlled SQL.

Example Terraform dataset:

```hcl
resource "google_bigquery_dataset" "finance" {
  project    = "bank-warehouse-prod"
  dataset_id = "finance"
  location   = "US"

  default_encryption_configuration {
    kms_key_name = google_kms_crypto_key.bigquery.id
  }

  labels = {
    environment    = "production"
    department     = "finance"
    classification = "confidential"
  }
}
```

Dataset access entry (using a view-compatible access-management pattern):

```hcl
resource "google_bigquery_dataset_access" "finance_viewer" {
  project       = "bank-warehouse-prod"
  dataset_id    = google_bigquery_dataset.finance.dataset_id
  role          = "READER"
  group_by_email = "finance@example.com"
}
```

The key resource/provider configuration and encryption-service-agent grant are prerequisites to the Terraform fragments. Use one consistent access-management owner. The revised grant uses google_bigquery_dataset_access with a READER group entry; do not mix it with conflicting dataset IAM/access resources or inline access blocks. Even dataset IAM member resources can remove authorized-view permissions in the documented provider model. [Terraform dataset access guidance](https://registry.terraform.io/providers/hashicorp/google/7.22.0/docs/resources/bigquery_dataset_iam.html).

### 10.6 Security testing before deployment

Security policies should be tested just like business logic.

| Test scenario                        | Expected result                                 |
| ------------------------------------ | ----------------------------------------------- |
| Marketing queries approved view      | Success                                         |
| Marketing queries raw customer table | Denied                                          |
| India employee queries India records | Success                                         |
| India employee queries US records    | No US records returned                          |
| Support queries account number       | Masked value                                    |
| Compliance queries PAN               | Original value                                  |
| Unauthorized user queries PAN        | Denied                                          |
| User exports to personal bucket      | Blocked by perimeter                            |
| Pipeline writes approved destination | Success                                         |
| Backfill replaces protected table    | Security policies preserved or safely reapplied |
| Encryption key becomes unavailable   | Alert and recovery procedure triggered          |
| New sensitive column arrives         | Classification required before publication      |

These tests should be executed using appropriately scoped test identities, not solely an administrator account.

[data-warehouse-diagram:bq-security-validation]

## 11. Common security mistakes in BigQuery

| Mistake                                            | Consequence                                    | Recommended solution                           |
| -------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------- |
| Granting project-wide Data Viewer                  | Excessive access                               | Dataset or table-level IAM                     |
| Granting Admin to ETL pipelines                    | Unnecessary privileges                         | Dedicated least-privilege service accounts     |
| Using normal views for secure sharing              | Consumers may need source permissions          | Authorized views                               |
| Allowing consumers to modify authorized views      | Potential data exposure                        | Controlled view deployment                     |
| Assuming multiple RLS policies use AND             | Unintended access expansion                    | Understand OR semantics                        |
| Sharing one service account across all tenants     | Identity-based filtering becomes ineffective   | Tenant-aware identities and authorization      |
| Using `SELECT *` on sensitive tables               | Permission errors or unnecessary data exposure | Explicit column selection                      |
| Introducing unclassified columns through CDC       | Sensitive information leakage                  | Automated classification checks                |
| Assuming hashing guarantees anonymity              | Re-identification risk                         | Appropriate tokenization and de-identification |
| Destroying old encryption key versions             | Potential permanent data loss                  | Dependency inventory and migration             |
| Overwriting tables without security checks         | Row policies can be removed                    | Security-aware deployment                      |
| Enforcing VPC-SC without testing                   | Production pipeline failures                   | Dry-run and dependency validation              |
| Assuming masking persists in every derived dataset | Unprotected downstream data                    | Validate destination security                  |
| Ignoring audit logs                                | Security incidents go undetected               | Central monitoring and alerting                |

## 12. Which security mechanism should you use?

[data-warehouse-diagram:bq-security-selector]

| Requirement | Mechanism |
| --- | --- |
| Restrict a dataset/table | Least-privilege IAM on the intended resource |
| Restrict rows by region/tenant | Row access policies with trusted identity/entitlements |
| Deny sensitive columns | Enforced policy tags/data policies |
| Expose obscured values | Appropriate dynamic masking policy and role scope |
| Share without base-table grants | Authorized view and validated fine-grained controls |
| Manage many controlled views | Authorized dataset with trusted view writers |
| Control encryption keys | CMEK with compatible location and lifecycle controls |
| Restrict supported boundary transfers | VPC Service Controls plus IAM and validated exceptions |
| Investigate activity | Appropriate audit logs and scoped job telemetry |
| Discover/classify assets | Knowledge Catalog plus Sensitive Data Protection and review |

## 13. BigQuery vs Redshift vs Snowflake security mechanisms

For a data warehouse architecture interview, it is useful to understand the equivalent capabilities across the three platforms.

| Capability                    | BigQuery                            | Amazon Redshift                          | Snowflake                                 |
| ----------------------------- | ----------------------------------- | ---------------------------------------- | ----------------------------------------- |
| Identity authorization        | Google Cloud IAM                    | IAM and database RBAC                    | RBAC                                      |
| Row-level security            | Row access policies                 | Row-level security policies              | Row access policies                       |
| Column-level security         | Policy tags and data policies       | Column-level privileges                  | Column privileges and policies            |
| Dynamic masking               | Data masking policies               | Dynamic data masking                     | Masking policies                          |
| Controlled views              | Authorized views                    | Views and grants                         | Secure views                              |
| Encryption key management     | Cloud KMS CMEK                      | AWS KMS                                  | Customer-managed keys / Tri-Secret Secure |
| Network and boundary controls | VPC Service Controls                | VPC, security groups, endpoint policies  | Network policies and private connectivity |
| Auditing                      | Cloud Audit Logs                    | Database audit logging                   | Access history and query history          |
| Data classification           | Policy tags and governance metadata | Data catalog and governance integrations | Object tags and classification            |

These are comparable capabilities, not necessarily identical implementations. Availability and specific behavior can depend on the platform edition and configuration.

## 14. Final interview-ready answer

**Question: How would you implement security and governance in BigQuery for an enterprise?**

I would implement security in BigQuery using a defense-in-depth architecture rather than relying on a single security mechanism.

First, I would configure Google Cloud IAM using the principle of least privilege. Project-level IAM would primarily control administrative responsibilities and query execution, while dataset and table-level IAM would control access to business data.

Second, I would use authorized views and authorized datasets to expose curated information to different departments without granting direct access to sensitive source tables.

Third, I would implement row-level security using row access policies. This would allow employees from different regions or tenants to query the same physical table while accessing only their authorized records. For large-scale environments, I would use centralized entitlement tables instead of maintaining individual policies for every user.

Fourth, I would implement column-level security using policy tags and data policies to classify and protect sensitive fields such as PAN numbers, account numbers and personally identifiable information. Where users require partial access, I would configure dynamic data masking.

Fifth, I would use customer-managed encryption keys through Cloud KMS for regulated datasets. I would separate key administration from data administration and establish controlled key rotation and recovery procedures.

Sixth, I would configure VPC Service Controls around sensitive production projects to reduce unauthorized cross-project access and data exfiltration risks.

Finally, I would implement data cataloging, automated sensitive-data discovery, data lineage, quality checks, retention policies and centralized audit logging. All security configurations would be maintained through Infrastructure as Code and validated through automated security tests.

The objective is to ensure that every user has access to **only the data they need, in the form they need, from an approved access context, with their activities auditable.**

These SQL, JSON, CLI and Terraform examples are illustrative configuration patterns with placeholder principals/resources. Local syntax/semantic checks do not verify effective IAM, managed RLS/masking, key access, perimeter enforcement or cloud deployment. Use the scoped identity test plan and current feature/region compatibility before a production rollout.

### Official documentation for further study

| Topic                 | Documentation                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| IAM                   | [BigQuery IAM roles and permissions](https://docs.cloud.google.com/bigquery/docs/access-control)           |
| Authorized views      | [Authorized views](https://docs.cloud.google.com/bigquery/docs/authorized-views)                           |
| Authorized datasets   | [Authorized datasets](https://docs.cloud.google.com/bigquery/docs/authorized-datasets)                     |
| Row-level security    | [Introduction to row-level security](https://docs.cloud.google.com/bigquery/docs/row-level-security-intro) |
| Column-level security | [Column-level access control](https://docs.cloud.google.com/bigquery/docs/column-level-security-intro)     |
| Dynamic masking       | [Introduction to data masking](https://docs.cloud.google.com/bigquery/docs/column-data-masking-intro)      |
| CMEK                  | [Customer-managed Cloud KMS keys](https://docs.cloud.google.com/bigquery/docs/customer-managed-encryption) |
| VPC Service Controls  | [VPC Service Controls for BigQuery](https://docs.cloud.google.com/bigquery/docs/vpc-sc)                    |
| Governance            | [BigQuery data governance](https://docs.cloud.google.com/bigquery/docs/data-governance)                    |
