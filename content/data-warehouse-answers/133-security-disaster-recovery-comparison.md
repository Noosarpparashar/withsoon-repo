# How do Redshift, Snowflake, and BigQuery differ in security and disaster recovery?

Amazon Redshift, Snowflake, and Google BigQuery are enterprise-grade analytical data warehouses that provide comprehensive security, governance, encryption, access control, backup, and disaster recovery capabilities.

However, their underlying approaches differ:

- **Amazon Redshift:** AWS-integrated security with database-level RBAC, IAM, VPC isolation, and snapshot-based disaster recovery.
- **Snowflake:** Role-centric security, policy-driven data governance, historical data versioning, and cross-account, cross-region, and cross-cloud replication.
- **BigQuery:** Google Cloud IAM-centric security, centralized data classification, serverless infrastructure, and managed dataset replication and disaster recovery.

All three can support regulated analytical workloads, subject to a validated implementation and actual contractual requirements. The examples are platform-specific alternatives, not one script to execute sequentially. Assume the named roles, schemas, tables, regions and credentials are provisioned by an authorized administrator with the required column types. Policy and restore commands are illustrative; adapt them to the approved environment and validate prerequisites before execution.

## 1. High-level comparison

| Feature                      | Amazon Redshift                          | Snowflake                                          | BigQuery                                      |
| ---------------------------- | ---------------------------------------- | -------------------------------------------------- | --------------------------------------------- |
| Primary security model       | AWS IAM + database RBAC                  | RBAC + object ownership                            | Google Cloud IAM                              |
| Row-level security           | RLS policies                             | Row access policies                                | Row access policies                           |
| Column-level security        | Column-level SQL grants                  | Masking policies and secure views                  | Policy tags and IAM                           |
| Dynamic data masking         | Masking policies                         | Masking policies and tag-based masking             | Data policies                                 |
| Identity federation          | IAM, IAM Identity Center                 | SAML, OAuth, SCIM provisioning                     | Cloud Identity, Workforce Identity Federation |
| Encryption at rest           | AWS KMS integration                      | Automatic encryption, customer-managed key options | Google-managed keys or CMEK                   |
| Network isolation            | VPC, security groups, PrivateLink        | Network policies, private connectivity             | VPC Service Controls, Private Service Connect |
| Historical recovery          | Snapshots and recovery points            | Time Travel                                        | Time Travel and snapshots                     |
| SQL-based historical queries | No equivalent general native Time Travel | Yes                                                | Yes                                           |
| Cross-region protection      | Backup copying                           | Replication and failover groups                    | Dataset replication and managed DR            |
| Cross-cloud replication      | Custom implementation                    | Native support                                     | Custom implementation                         |
| Security audit               | CloudTrail and database audit logs       | Account Usage and access history                   | Cloud Audit Logs                              |
| Infrastructure management    | Provisioned or serverless                | Managed                                            | Serverless                                    |

Some Snowflake security and recovery features require higher editions, while BigQuery managed disaster recovery has edition and regional requirements. These dependencies should be considered during platform selection.

## 2. How do their access control models differ?

Access control determines:

- Who can connect to the platform?
- Who can execute queries?
- Which databases, schemas, datasets, and tables can they access?
- Which operations can they perform?
- Which administrative privileges can they exercise?

### 2.1 Amazon Redshift access control

Redshift has two primary security layers.

[data-warehouse-diagram:dw-security-dr-rs-access]

Redshift separates AWS authentication/resource permissions from database object authorization and data-level controls.

### Layer 1: AWS IAM

IAM controls AWS-level operations such as:

- Creating or deleting a Redshift cluster.
- Modifying a serverless workgroup.
- Creating snapshots.
- Obtaining temporary database credentials.
- Accessing the Redshift Data API.
- Allowing Redshift to access S3, Glue and other AWS services.

For example, a Redshift IAM role may allow access to:

```text
s3://bank-financial-data/transactions/
```

Redshift can assume that role when executing a `COPY` operation.

However, having IAM permission to connect to Redshift does not automatically grant permission to query every database table.

### Layer 2: Database-level RBAC

Redshift supports database users, roles, role hierarchies, object privileges and scoped permissions.

Suppose a bank has four departments:

| Role                 | Responsibility                    |
| -------------------- | --------------------------------- |
| `finance_analyst`    | Financial reporting               |
| `risk_analyst`       | Risk exposure analysis            |
| `fraud_investigator` | Fraud investigation               |
| `etl_service`        | Data ingestion and transformation |

**Create roles:**

```sql
CREATE ROLE finance_analyst;
CREATE ROLE risk_analyst;
CREATE ROLE fraud_investigator;
CREATE ROLE etl_service;
```

**Grant permissions:**

```sql
GRANT USAGE ON SCHEMA finance
TO ROLE finance_analyst;

GRANT SELECT ON ALL TABLES IN SCHEMA finance
TO ROLE finance_analyst;
```

**Assign a role to a user:**

```sql
GRANT ROLE finance_analyst TO analyst_user;
```

Redshift also provides system-defined administrative roles such as `sys:secadmin` for security management.

### Advantages

- Excellent integration with existing AWS security infrastructure.
- Familiar SQL authorization model for PostgreSQL and traditional database users.
- Fine-grained object and data access.
- Centralized identity management through IAM Identity Center.

### Production considerations

AWS IAM permissions and database permissions must both be audited. A common mistake is granting excessive access to IAM administrators, ETL service roles or database superusers.

For production environments, prefer short-lived credentials, federated authentication, and clearly separated administrative roles.

### 2.2 Snowflake access control

Snowflake primarily follows role-based access control combined with object ownership and discretionary access control. It supports account roles, database roles, and role hierarchies.

[data-warehouse-diagram:dw-security-dr-sf-roles]

Default hierarchy: ACCOUNTADMIN inherits SECURITYADMIN and SYSADMIN; SECURITYADMIN inherits USERADMIN. Application roles can be granted into the chosen SYSADMIN-managed custom hierarchy. SYSADMIN and SECURITYADMIN are sibling branches, not a single inheritance chain. PUBLIC is broadly available. Grant direction and inherited/secondary roles must be reviewed. [Snowflake access-control hierarchy](https://docs.snowflake.com/en/user-guide/security-access-control-overview).

### Important system roles

| Role            | Responsibility                              |
| --------------- | ------------------------------------------- |
| `ACCOUNTADMIN`  | Highest account-level administration        |
| `SECURITYADMIN` | Security privileges and grant management    |
| `USERADMIN`     | User and role administration                |
| `SYSADMIN`      | Warehouse, database and object management   |
| `PUBLIC`        | Privileges available to all users and roles |

### Example implementation

```sql
CREATE ROLE FINANCE_ANALYST;

GRANT USAGE ON WAREHOUSE FINANCE_WH
TO ROLE FINANCE_ANALYST;

GRANT USAGE ON DATABASE BANK_DB
TO ROLE FINANCE_ANALYST;

GRANT USAGE ON SCHEMA BANK_DB.FINANCE
TO ROLE FINANCE_ANALYST;

GRANT SELECT ON ALL TABLES
IN SCHEMA BANK_DB.FINANCE
TO ROLE FINANCE_ANALYST;
```

Grant access to future tables:

```sql
GRANT SELECT ON FUTURE TABLES
IN SCHEMA BANK_DB.FINANCE
TO ROLE FINANCE_ANALYST;
```

Assign the role:

```sql
GRANT ROLE FINANCE_ANALYST
TO USER PRASOON;
```

A user can activate the role:

```sql
USE ROLE FINANCE_ANALYST;
```

### Snowflake object ownership

Every securable object has an ownership role.

For example, a table may be owned by:

```text
FINANCE_DATA_OWNER
```

The ownership role controls the object and, in regular schemas, can manage grants on that object subject to Snowflake's access-control rules.

Managed access schemas provide more centralized grant management by restricting who can issue object grants.

### Advantages

- Strong hierarchical role management.
- Consistent authorization across databases and warehouses.
- Centralized security administration.
- Future grants simplify onboarding of newly created objects.
- Flexible separation of compute and data permissions.

### Production considerations

Avoid using `ACCOUNTADMIN` for everyday queries or ingestion jobs.

Also account for secondary roles and inherited privileges. A user may have access through multiple simultaneously active roles, even when their primary role appears restricted.

### 2.3 BigQuery access control

BigQuery primarily uses Google Cloud IAM rather than traditional database users and roles.

Permissions are assigned to principals such as:

- Google users.
- Google Groups.
- Service accounts.
- Federated workforce identities.

[data-warehouse-diagram:dw-security-dr-bq-access]

Organization → folder → project → dataset → table is the simplified resource hierarchy. Job execution permission on a project and data access to a dataset are separate grants. Row policies, protected-column permissions and service perimeters add further checks.

IAM permissions granted at higher resource levels can be inherited by lower-level resources.

### Common BigQuery IAM roles

| IAM role                        | Purpose                                                  |
| ------------------------------- | -------------------------------------------------------- |
| `roles/bigquery.admin`          | Broad BigQuery administration                            |
| `roles/bigquery.dataOwner`      | Manage dataset or table data and access                  |
| `roles/bigquery.dataEditor`     | Modify data                                              |
| `roles/bigquery.dataViewer`     | Read data                                                |
| `roles/bigquery.jobUser`        | Execute BigQuery jobs                                    |
| `roles/bigquery.user`           | Execute jobs and create datasets, subject to grant scope |
| `roles/bigquery.metadataViewer` | View metadata                                            |

### Example implementation

Suppose finance analysts belong to:

```text
finance-analysts@example.com
```

Grant permission to execute jobs in a project:

```bash
gcloud projects add-iam-policy-binding bank-analytics \
  --member="group:finance-analysts@example.com" \
  --role="roles/bigquery.jobUser"
```

Grant read access to a particular dataset:

```sql
GRANT `roles/bigquery.dataViewer`
ON SCHEMA `bank-analytics.finance`
TO "group:finance-analysts@example.com";
```

These two grants add job execution and finance-dataset read access; they do not revoke access inherited elsewhere. Review all effective IAM/authorized-view grants, group memberships and service identities before claiming unrelated datasets are inaccessible.

### Authorized views

BigQuery also supports authorized views, which allow users to access selected or aggregated data without granting them direct access to the underlying source tables.

For example:

```sql
CREATE VIEW reporting.monthly_revenue AS
SELECT
    DATE_TRUNC(transaction_date, MONTH) AS month,
    currency,
    SUM(amount) AS revenue
FROM finance.transactions
WHERE transaction_type = 'REVENUE'
GROUP BY month, currency;
```

The view must be authorized on the source dataset, and consumers receive only intended view access plus job permission. The revised example groups approved revenue by month and currency; it assumes one posted revenue-fact row per identity with validated decimal amount/currency and transaction_type. Arbitrary payment/transfer amounts are not automatically revenue. Validate source scope, reversals, missing values and view policy behavior before certification.

This is particularly useful when providing controlled access to sensitive financial data.

### Access control conclusion

| Requirement                                 | Preferred approach |
| ------------------------------------------- | ------------------ |
| Existing AWS security infrastructure        | Redshift           |
| Database-centric role hierarchies           | Snowflake          |
| Cloud-wide identity and resource governance | BigQuery           |
| Centralized database object authorization   | Snowflake          |
| Google Cloud organizational IAM             | BigQuery           |
| Existing PostgreSQL-style authorization     | Redshift           |

## 3. How do they implement row-level security?

Row-level security (RLS) restricts which records a user can access without maintaining separate physical tables for each user or department.

Consider the following banking transactions table:

| transaction_id | region | customer_id | amount  |
| -------------- | ------ | ----------- | ------- |
| 101            | INDIA  | C001        | ₹50,000 |
| 102            | EUROPE | C002        | ₹75,000 |
| 103            | INDIA  | C003        | ₹30,000 |
| 104            | USA    | C004        | ₹90,000 |
| 105            | EUROPE | C005        | ₹25,000 |

The requirements are that Indian analysts can access Indian transactions, European analysts can access European transactions, and global auditors can access all transactions.

[data-warehouse-diagram:dw-security-dr-rls]

The five-row sample shows India IDs **101 and 103**, Europe **102 and 105**, USA **104**, and global auditor **all five**. These are conceptual entitlements, not test results from a live database. The sample amounts are all INR for illustration even though the region labels differ; real financial rows require explicit currency.

### 3.1 Redshift row-level security

Redshift supports reusable RLS policies that can be attached to users and database roles.

### Step 1: Create a policy

```sql
CREATE RLS POLICY india_transactions_policy
WITH (region VARCHAR(20))
USING (region = 'INDIA');
```

### Step 2: Attach the policy

```sql
ATTACH RLS POLICY india_transactions_policy
ON finance.transactions
TO ROLE india_analyst;
```

### Step 3: Enable RLS on the table

```sql
ALTER TABLE finance.transactions
ROW LEVEL SECURITY ON;
```

### Step 4: Grant table access

```sql
GRANT SELECT ON finance.transactions
TO ROLE india_analyst;
```

Now, even if the Indian analyst executes:

```sql
SELECT *
FROM finance.transactions;
```

Redshift automatically applies the relevant security predicate.

### Global auditor policy

```sql
CREATE RLS POLICY global_audit_policy
WITH (region VARCHAR(20))
USING (TRUE);

ATTACH RLS POLICY global_audit_policy
ON finance.transactions
TO ROLE global_auditor;
```

Redshift supports combining applicable policies using `AND` or `OR` conjunction behavior.

### Production considerations

- Avoid creating thousands of nearly identical policies for individual users.
- Use role-based or entitlement-table-driven policies.
- Restrict privileges such as `IGNORE RLS`.
- Avoid unnecessarily complex policy predicates and joins.
- Test how multiple inherited roles affect row visibility.

Redshift RLS is particularly useful for centralized financial warehouses where multiple business units share the same underlying tables.

### 3.2 Snowflake row access policies

Snowflake uses row access policies that evaluate contextual information, such as active roles and entitlement mappings.

### Step 1: Create a row access policy

```sql
CREATE OR REPLACE ROW ACCESS POLICY
    governance.region_access_policy
AS (row_region VARCHAR)
RETURNS BOOLEAN ->
    CASE
        WHEN IS_ROLE_IN_SESSION('GLOBAL_AUDITOR')
            THEN TRUE

        WHEN IS_ROLE_IN_SESSION('INDIA_ANALYST')
            AND row_region = 'INDIA'
            THEN TRUE

        WHEN IS_ROLE_IN_SESSION('EUROPE_ANALYST')
            AND row_region = 'EUROPE'
            THEN TRUE

        ELSE FALSE
    END;
```

### Step 2: Attach the policy

```sql
ALTER TABLE finance.transactions
ADD ROW ACCESS POLICY governance.region_access_policy
ON (region);
```

Snowflake evaluates the policy automatically during query execution.

### Dynamic entitlement-based security

For a large enterprise, hardcoding hundreds of roles in a policy becomes difficult to maintain.

Instead, maintain an entitlement table:

| role_name      | allowed_region |
| -------------- | -------------- |
| INDIA_ANALYST  | INDIA          |
| EUROPE_ANALYST | EUROPE         |
| APAC_MANAGER   | INDIA          |
| APAC_MANAGER   | JAPAN          |
| GLOBAL_AUDITOR | ALL            |

The policy can consult this mapping table to determine the regions a user is authorized to access.

Advantages include centralized entitlement management, faster onboarding and revocation, and fewer policy modifications.

[data-warehouse-diagram:dw-security-dr-sf-rls]

### Production considerations

- Row access policies require Enterprise Edition or higher.
- Protect entitlement tables from unauthorized modifications.
- Use `IS_ROLE_IN_SESSION()` where inherited and secondary roles should be considered.
- Use `CURRENT_ROLE()` only when the primary active role is the intended security boundary.
- Account for policy evaluation overhead when using large entitlement tables.

Snowflake evaluates row access policies before masking policies when both apply to an object.

### 3.3 BigQuery row-level security

BigQuery attaches row access policies directly to tables and grants filtered access to IAM principals or groups.

### India policy

```sql
CREATE ROW ACCESS POLICY india_policy
ON `bank-analytics.finance.transactions`
GRANT TO ("group:india-analysts@example.com")
FILTER USING (region = 'INDIA');
```

### Europe policy

```sql
CREATE ROW ACCESS POLICY europe_policy
ON `bank-analytics.finance.transactions`
GRANT TO ("group:europe-analysts@example.com")
FILTER USING (region = 'EUROPE');
```

### Global auditor policy

```sql
CREATE ROW ACCESS POLICY auditor_policy
ON `bank-analytics.finance.transactions`
GRANT TO ("group:auditors@example.com")
FILTER USING (TRUE);
```

Users also need the appropriate job/table permissions; the row policy supplies filtered access under the supported model. Test users with no applicable policy, multiple group memberships, service identities and policy-administration privileges. A protected policy is not a substitute for preventing privilege escalation.

When multiple row access policies apply to a principal, the permitted records are combined using logical `OR`.

### Production considerations

- Use Google Groups instead of individual email addresses.
- Integrate group membership with the organization's identity provider.
- Restrict permissions to modify or delete row access policies.
- Do not assume security predicates provide the same partition-pruning benefits as explicit query filters.
- Consider the interaction between row access policies, BI Engine, historical queries and external access.

BigQuery recommends row-level security primarily for security boundaries within an organization rather than as the sole isolation mechanism between unrelated organizations.

### 3.4 Row-level security comparison

| Feature                     | Redshift                               | Snowflake                           | BigQuery                               |
| --------------------------- | -------------------------------------- | ----------------------------------- | -------------------------------------- |
| Policy attachment           | Table and user/role                    | Table or view                       | Table                                  |
| Identity model              | Database users and roles               | Snowflake roles and session context | IAM principals and groups              |
| Dynamic entitlement mapping | Supported                              | Supported                           | Supported, with limitations            |
| Multiple policy behavior    | Configurable conjunction               | Policy logic controls behavior      | OR                                     |
| Centralized administration  | Strong                                 | Strong                              | Strong                                 |
| Higher edition required     | No separate enterprise edition for RLS | Enterprise or higher                | No higher edition specifically for RLS |

For internal multi-department analytics, all three are suitable. For highly sensitive multi-tenant systems, consider separate schemas, datasets, databases or accounts in addition to RLS.

## 4. How do they implement column-level security?

Column-level security controls whether a user can access particular fields within a table.

Consider a customer table:

| Column            | Classification              |
| ----------------- | --------------------------- |
| `customer_id`     | Internal                    |
| `customer_name`   | Confidential                |
| `email`           | PII                         |
| `national_id`     | Restricted PII              |
| `account_number`  | Restricted                  |
| `account_balance` | Confidential financial data |

A reporting analyst may require access to customer identifiers and account balances but should not be able to read national identifiers.

### 4.1 Redshift column-level security

Redshift supports direct column-level SQL grants.

```sql
GRANT SELECT (
    customer_id,
    account_balance
)
ON finance.customers
TO ROLE reporting_analyst;
```

An authorized query succeeds:

```sql
SELECT customer_id, account_balance
FROM finance.customers;
```

An unauthorized query fails:

```sql
SELECT national_id
FROM finance.customers;
```

### Important consideration

Column-level grants do not override broader table-level grants.

If the analyst already inherits unrestricted `SELECT` access from another role, granting access to only two columns will not remove that broader permission.

You must review and revoke inappropriate table-level access.

[data-warehouse-diagram:dw-security-dr-columns]

### Advantages

- Simple and familiar SQL syntax.
- No additional views required for basic column restrictions.
- Good for explicit access requirements.
- Can be combined with RLS and dynamic masking.

### Disadvantages

Large-scale classification across thousands of tables requires careful automation and grant management.

### 4.2 Snowflake column-level security

Snowflake commonly implements column-level security using secure views and masking policies rather than Redshift-style individual-column `SELECT` grants.

### Option A: Secure views

```sql
CREATE SECURE VIEW reporting.customer_summary AS
SELECT
    customer_id,
    account_balance
FROM finance.customers;
```

Grant access to the view:

```sql
GRANT SELECT ON VIEW reporting.customer_summary
TO ROLE REPORTING_ANALYST;
```

The analyst receives no direct access to the underlying customer table.

This is useful when sensitive columns must be completely absent from the exposed schema.

### Option B: Masking policies

Grant table access but dynamically mask restricted columns according to the querying user's role.

### Option C: Tag-based masking

Define classifications such as:

```text
PUBLIC
INTERNAL
CONFIDENTIAL
PII
RESTRICTED
```

Attach masking policies to classification tags. Applying the tag to a column then enables consistent masking across applicable objects.

Snowflake also provides additional policy-based controls, including projection policies for restricting column output under supported conditions.

### Advantages

- Strong centralized governance.
- Reusable policies.
- Reduced need to create a separate view for every role.
- Suitable for large enterprise data catalogs.

### Disadvantages

- Masking and row access policies require Enterprise Edition or higher.
- Role hierarchy and policy dependencies must be carefully managed.
- A masked column is not necessarily equivalent to a completely inaccessible column.

### 4.3 BigQuery column-level security

BigQuery supports classification-driven column-level security through policy tags and IAM.

### Step 1: Create a taxonomy

[data-warehouse-diagram:dw-security-dr-taxonomy]

Public: product name/branch city. Internal: customer and transaction IDs. Confidential: balance/credit score. Restricted: national ID, account number and personal contact details. This is an example classification, not an automatic legal determination.

### Step 2: Attach tags to columns

Example BigQuery schema configuration:

```json
{
  "name": "national_id",
  "type": "STRING",
  "mode": "NULLABLE",
  "policyTags": {
    "names": [
      "projects/bank-governance/locations/asia-south1/taxonomies/123/policyTags/456"
    ]
  }
}
```

### Step 3: Grant fine-grained access

Grant authorized personnel:

```text
roles/datacatalog.categoryFineGrainedReader
```

at the appropriate policy tag scope.

Reading original protected values requires the appropriate fine-grained raw-data access, in addition to table/query permissions. A principal with supported masked-reader access may instead read the configured masked representation. Distinguish raw access, masked access and denied access.

### Step 4: Integrate data classification

Use Google Cloud Sensitive Data Protection to discover sensitive information and feed classification results into the organization's governance workflow.

### Advantages

- Consistent governance across large datasets.
- Security policies can be associated with classifications.
- Separation between table access and sensitive-column access.
- Integration with Google Cloud IAM and data discovery services.

### Disadvantages

- Regional taxonomy management.
- Additional governance configuration.
- Policy tags must be managed carefully during cross-region replication and recovery.

## 5. How do their data masking capabilities differ?

Dynamic data masking modifies the representation of sensitive values at query time without permanently changing the stored data.

For example, different users may see the same national identifier differently.

[data-warehouse-diagram:dw-security-dr-masking]

The supplied analyst-view example shows **customer name REDACTED**, **synthetic national identifier XXXX XXXX XXXX**, **email REDACTED**, and **INR 250,000 balance**. Support and investigator access depend on the explicit policies below; no unavailable role-specific name/email values are invented. Masking changes the query representation, not the stored record.

### 5.1 Redshift dynamic data masking

Redshift supports custom masking policies attached to users, roles or `PUBLIC`.

### Create a full masking policy

```sql
CREATE MASKING POLICY mask_full_id
WITH (value VARCHAR(20))
USING (
    CASE WHEN value IS NULL THEN NULL
         ELSE 'XXXXXXXXXXXXXXXX' END::VARCHAR(20)
);
```

### Create a partial masking policy

```sql
CREATE MASKING POLICY mask_partial_id
WITH (value VARCHAR(20))
USING (
    CASE WHEN value IS NULL THEN NULL
         WHEN LENGTH(value) > 4 THEN 'XXXXXXXX' || RIGHT(value, 4)
         ELSE 'REDACTED' END::VARCHAR(20)
);
```

### Create an unmasked policy

```sql
CREATE MASKING POLICY unmask_id
WITH (value VARCHAR(20))
USING (value);
```

### Attach the policies with priorities

```sql
ATTACH MASKING POLICY mask_full_id
ON finance.customers(national_id)
TO PUBLIC
PRIORITY 0;
```

```sql
ATTACH MASKING POLICY mask_partial_id
ON finance.customers(national_id)
TO ROLE customer_support
PRIORITY 10;
```

```sql
ATTACH MASKING POLICY unmask_id
ON finance.customers(national_id)
TO ROLE fraud_investigator
PRIORITY 20;
```

When multiple applicable masking policies exist, the highest-priority policy is selected.

[data-warehouse-diagram:dw-security-dr-rs-mask]

### Supported approaches

- Full redaction.
- Partial masking.
- Hashing.
- Conditional masking based on other column values.
- Custom expressions.
- Masking selected paths within supported `SUPER` data.

The user must still possess the necessary data access privileges. Masking itself does not grant table access.

Redshift applies row-level filtering before masking. Treat priorities and broad/inherited roles as part of the authorization model; a higher-priority raw policy deliberately overrides lower masking for its authorized principals. The revised partial-mask examples return NULL for NULL and redact inputs of four characters or fewer instead of revealing an entire malformed short identifier. [Redshift dynamic masking](https://docs.aws.amazon.com/redshift/latest/dg/t_ddm.html).

### 5.2 Snowflake dynamic data masking

Snowflake implements masking using reusable policy objects.

```sql
CREATE OR REPLACE MASKING POLICY
    governance.national_id_mask
AS (value VARCHAR)
RETURNS VARCHAR ->
    CASE
        WHEN value IS NULL THEN NULL
        WHEN IS_ROLE_IN_SESSION('FRAUD_INVESTIGATOR') THEN value
        WHEN IS_ROLE_IN_SESSION('CUSTOMER_SUPPORT') AND LENGTH(value) > 4
            THEN 'XXXXXXXX' || RIGHT(value, 4)
        ELSE 'REDACTED'
    END;
```

Attach it to a column:

```sql
ALTER TABLE finance.customers
MODIFY COLUMN national_id
SET MASKING POLICY governance.national_id_mask;
```

### Tag-based masking at enterprise scale

Suppose the organization has 2,000 sensitive columns across 500 tables.

Instead of manually attaching a masking policy to every column, create a classification tag and associate the masking policy with it.

```sql
CREATE TAG governance.sensitive_pii;
```

```sql
ALTER TAG governance.sensitive_pii
SET MASKING POLICY governance.national_id_mask;
```

```sql
ALTER TABLE finance.customers
MODIFY COLUMN national_id
SET TAG governance.sensitive_pii = 'RESTRICTED';
```

Policies can then be applied consistently through tagging workflows, subject to data type and policy compatibility.

[data-warehouse-diagram:dw-security-dr-sf-mask]

### External tokenization

Snowflake also supports external tokenization integrations.

An organization can tokenize sensitive values before ingestion and allow authorized retrieval through an external tokenization provider.

This provides a different security boundary from simply hiding plaintext at query time.

### 5.3 BigQuery dynamic data masking

BigQuery uses data policies to determine how protected columns are presented to users.

It supports masking through policy tags and direct column data-policy configurations.

Common masking rules include:

| Masking rule           | Example behavior                      |
| ---------------------- | ------------------------------------- |
| Default value          | Empty string or type-specific default |
| Nullification          | Return NULL                           |
| SHA-256                | Return a deterministic hash           |
| Last four characters   | Expose only the final characters      |
| First four characters  | Expose only the initial characters    |
| Email masking          | Hide sensitive email components       |
| Date masking           | Reduce date precision                 |
| Custom masking routine | Apply organization-specific logic     |

Availability of individual masking expressions depends on the data type and configuration method.

### Implementation

Create a policy tag for restricted identifiers, associate a masking data policy, select the appropriate masking expression, and grant:

```text
roles/bigquerydatapolicy.maskedReader
```

to the intended group under the applicable policy-tag or direct-data-policy API and allowed IAM scope. Scope/grant support differs across governance mechanisms; do not infer identical bindings from the role name alone. Review inherited raw access because it can take precedence over masked access. [BigQuery masking introduction](https://docs.cloud.google.com/bigquery/docs/column-data-masking-intro), [Policy-tag masking configuration](https://docs.cloud.google.com/bigquery/docs/column-data-masking).

Users with masked-reader access see protected values in masked form. Users with sufficient raw-data access see the original values.

Users without either type of access are denied access to the protected column.

[data-warehouse-diagram:dw-security-dr-bq-mask]

### 5.4 Masking comparison

| Capability             | Redshift                                | Snowflake                | BigQuery                               |
| ---------------------- | --------------------------------------- | ------------------------ | -------------------------------------- |
| Full masking           | Yes                                     | Yes                      | Yes                                    |
| Partial masking        | Yes                                     | Yes                      | Yes                                    |
| Hash-based masking     | Yes                                     | Yes                      | Yes                                    |
| Custom masking logic   | SQL expressions and supported functions | SQL policy expressions   | Custom masking routines                |
| Conditional masking    | Yes                                     | Yes                      | Within supported masking rules         |
| Role-dependent masking | Role attachments                        | Session role evaluation  | IAM/data-policy permissions            |
| Tag-based governance   | Additional governance integration       | Native tag-based masking | Policy-tag and data-policy integration |
| Multiple access levels | Policy priorities                       | Policy expression        | IAM and data-policy evaluation         |

### Is masking sufficient for financial security?

No. Masking is one component of a defense-in-depth strategy.

For example, a deterministic hash of a predictable national identifier may be vulnerable to enumeration. Masking also does not replace encryption, tokenization, export controls or privileged-access management.

For highly restricted information, I would tokenize or redact data before it enters broadly accessible analytical datasets.

## 6. Additional enterprise security capabilities

Fine-grained access control alone is insufficient for a regulated financial organization.

### 6.1 Encryption

| Feature                  | Redshift                            | Snowflake                                   | BigQuery             |
| ------------------------ | ----------------------------------- | ------------------------------------------- | -------------------- |
| Encryption in transit    | TLS                                 | TLS                                         | TLS                  |
| Encryption at rest       | Managed encryption with KMS options | Automatic encryption                        | Automatic encryption |
| Customer-controlled keys | AWS KMS                             | Tri-Secret Secure and supported key options | Cloud KMS CMEK       |
| Key rotation             | AWS KMS                             | Snowflake and customer-key lifecycle        | Cloud KMS            |
| Backup encryption        | Supported                           | Supported                                   | Supported            |

Customer-managed encryption keys are particularly important when an organization requires control over key lifecycle, key access auditing, and revocation.

However, destroying or disabling a key can also make production data and backups inaccessible. Key recovery is therefore part of disaster recovery.

[data-warehouse-diagram:dw-security-dr-encryption]

### 6.2 Network security

| Redshift             | Snowflake            | BigQuery                |
| -------------------- | -------------------- | ----------------------- |
| Private VPC subnets  | Network policies     | VPC Service Controls    |
| Security groups      | IP and network rules | IAM conditions          |
| AWS PrivateLink      | Private connectivity | Private Service Connect |
| Enhanced VPC routing | Private endpoints    | Organization policies   |

An important architectural distinction is that BigQuery is not deployed as a traditional database cluster inside a customer VPC. VPC Service Controls create service-level security perimeters that complement IAM and network connectivity.

[data-warehouse-diagram:dw-security-dr-network]

### 6.3 Auditing and monitoring

| Platform  | Important audit sources                                                         |
| --------- | ------------------------------------------------------------------------------- |
| Redshift  | AWS CloudTrail, connection logs, user activity logs, `SYS_QUERY_HISTORY`        |
| Snowflake | `ACCOUNT_USAGE.LOGIN_HISTORY`, `QUERY_HISTORY`, `ACCESS_HISTORY`, grant history |
| BigQuery  | Cloud Audit Logs, BigQuery audit metadata, `INFORMATION_SCHEMA.JOBS`            |

A financial organization should centrally monitor authentication failures, sensitive-data access, permission changes, unusually large exports, security-policy modifications, privileged operations, and cross-region replication configuration changes.

Audit logs should be exported to a separately controlled logging environment where ordinary warehouse administrators cannot modify or delete them.

[data-warehouse-diagram:dw-security-dr-audit]

## 7. Disaster recovery fundamentals

Before comparing the three platforms, distinguish four important concepts.

| Concept                  | Purpose                                                     |
| ------------------------ | ----------------------------------------------------------- |
| High availability (HA)   | Maintain service during infrastructure failures             |
| Backup                   | Preserve historical copies of data                          |
| Disaster recovery (DR)   | Restore services after major failures                       |
| Business continuity (BC) | Maintain critical business operations throughout disruption |

Two fundamental disaster recovery metrics are RPO and RTO.

### Recovery Point Objective (RPO)

The maximum amount of recent data loss that the business can tolerate.

### Recovery Time Objective (RTO)

The maximum acceptable time required to restore the affected service.

Illustrative targets: fifteen-minute RPO and thirty-minute RTO. RPO bounds the age of the recoverable position at the agreed boundary, not a guaranteed permanent loss of every unreplicated event. Durable source replay may recover that gap. RTO needs an explicit service boundary and may differ from full data warm-up, backlog clearance and validated report readiness.

[data-warehouse-diagram:dw-security-dr-objectives]

Replication lag, backup frequency, recovery automation, infrastructure availability and data reconciliation all affect these metrics.

## 8. Compare Redshift snapshots, Snowflake Time Travel and BigQuery snapshots

These mechanisms solve related but different problems.

Redshift snapshots are warehouse backups. Snowflake Time Travel maintains historical versions of data. BigQuery supports both historical versions through Time Travel and separately retained table snapshots.

### 8.1 Redshift snapshots

Redshift supports automated and manual snapshots.

### Automated snapshots

For eligible provisioned clusters, automated snapshots are approximately every eight hours or five GB of changes per node, whichever occurs first, with a documented fifteen-minute minimum interval for larger changed datasets. Custom schedules have a different minimum of one hour; neither a configured interval nor snapshot start is the same as the latest usable cross-region copy. [Redshift snapshots](https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-snapshots.html).

Custom snapshot schedules can provide more frequent backups, with a minimum scheduled interval of one hour.

### Manual snapshots

Manual snapshots can be created before major operations such as:

- Schema migrations.
- Large-scale backfills.
- Production releases.
- Historical data corrections.
- Destructive transformations.

Example AWS CLI command:

```bash
aws redshift create-cluster-snapshot \
  --cluster-identifier bank-prod \
  --snapshot-identifier bank-pre-migration
```

Manual snapshots can be retained according to configured retention settings, including indefinite retention where supported.

### Snapshot restoration

A snapshot can be used to restore an entire cluster.

```bash
aws redshift restore-from-cluster-snapshot \
  --cluster-identifier bank-recovery \
  --snapshot-identifier bank-pre-migration
```

Redshift also supports restoring individual tables from snapshots under supported configurations.

[data-warehouse-diagram:dw-security-dr-rs-recovery]

### Redshift Serverless recovery points

Redshift Serverless automatically creates recovery points approximately every 30 minutes or after the documented data-change threshold, whichever occurs first.

Serverless recovery points are retained twenty-four hours and can be converted into snapshots. The documented creation conditions and minimum interval for larger datasets must be considered; customers cannot create a custom recovery-point schedule. Verify the actual namespace/workgroup deployment model. [Serverless recovery points](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-snapshots-recovery-points.html).

### Recovery example

Suppose a developer accidentally executes:

```sql
DROP TABLE finance.transactions;
```

A possible recovery workflow is:

1. Identify the most recent suitable snapshot.
2. Restore the required table or restore into a recovery warehouse.
3. Validate row counts and financial totals.
4. Replay transactions received after the snapshot.
5. Restore the verified table and downstream services.

### Advantages

- Durable point-in-time backups.
- Full warehouse recovery.
- Integration with AWS Backup.
- Configurable retention.
- Cross-region backup copying.

### Disadvantages

- Recovery is more operationally involved than SQL-based Time Travel.
- Restore operations require infrastructure and data recovery time.
- Recovery granularity depends on available backup points.
- Recent writes may need to be replayed.

### 8.2 Snowflake Time Travel

Snowflake automatically retains historical versions of data affected by updates, deletes, and supported object changes.

Users can query previous versions without restoring an entire database.

### Query historical data

```sql
SELECT *
FROM finance.transactions
AT (
    OFFSET => -3600
);
```

This queries the table as it existed one hour earlier, provided that version is within the retention window.

### Query before an incorrect statement

```sql
SELECT *
FROM finance.transactions
BEFORE (
    STATEMENT => 'query-id-of-incorrect-operation'
);
```

### Recover a dropped table

```sql
UNDROP TABLE finance.transactions;
```

### Create a historical clone

```sql
CREATE TABLE finance.transactions_recovered
CLONE finance.transactions
AT (
    OFFSET => -3600
);
```

A Snowflake clone initially shares underlying storage and can accumulate additional storage as versions diverge. Capture a fixed recovery timestamp or the completed bad-statement ID for repeatability; repeatedly using OFFSET -3600 at different times does not select one immutable recovery cut. UNDROP requires an available name and the appropriate ownership/retention conditions. Restored/cloned objects and reporting releases need policy and financial validation before consumer access.

### Configure retention

```sql
ALTER TABLE finance.transactions
SET DATA_RETENTION_TIME_IN_DAYS = 30;
```

### Time Travel retention

| Edition/table type                     | Retention                               |
| -------------------------------------- | --------------------------------------- |
| Standard Edition permanent tables      | 0–1 day                                 |
| Enterprise and higher permanent tables | 0–90 days                               |
| Transient tables                       | 0–1 day                                 |
| Temporary tables                       | Up to 1 day, subject to table lifecycle |

### Snowflake Fail-safe

After Time Travel expires, eligible permanent table data enters an additional seven-day Fail-safe period.

Fail-safe is not directly queryable by customers. Recovery is handled by Snowflake and is intended for exceptional situations.

Transient and temporary tables do not have Fail-safe protection.

[data-warehouse-diagram:dw-security-dr-sf-history]

### Advantages

- Fast logical recovery.
- Historical SQL queries.
- Recovery before specific statements.
- Zero-copy historical clones.
- Up to 90 days of configurable historical retention for eligible objects.

### Disadvantages

- Longer retention increases historical storage costs.
- High-churn tables can accumulate substantial historical data.
- Time Travel is not an independent cross-region backup.
- Fail-safe is not a customer-controlled disaster recovery service.

### 8.3 BigQuery Time Travel and snapshots

BigQuery supports Time Travel, table snapshots, table clones and Fail-safe.

### Time Travel

BigQuery has a default seven-day Time Travel window, configurable from two to seven days.

```sql
SELECT *
FROM `bank-analytics.finance.transactions`
FOR SYSTEM_TIME AS OF
    TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 1 HOUR
    );
```

### Restore historical data

```sql
CREATE TABLE
    `bank-analytics.recovery.transactions_recovered`
AS
SELECT *
FROM `bank-analytics.finance.transactions`
FOR SYSTEM_TIME AS OF
    TIMESTAMP_SUB(
        CURRENT_TIMESTAMP(),
        INTERVAL 1 HOUR
    );
```

For an already deleted table, use a supported historical table-copy operation within the recovery window.

### BigQuery table snapshots

Table snapshots are read-only representations of tables at a particular point in time.

```sql
CREATE SNAPSHOT TABLE
    `bank-analytics.backups.transactions_snapshot`
CLONE
    `bank-analytics.finance.transactions`
OPTIONS (
    expiration_timestamp =
        TIMESTAMP_ADD(
            CURRENT_TIMESTAMP(),
            INTERVAL 365 DAY
        )
);
```

This creates a snapshot intended to remain available for one year.

Use the same supported location and organization for the snapshot/clone operation, with suitable permissions and quotas. A one-year expiration is not immutable/WORM retention and does not by itself create an independent regional DR copy. Historical CTAS/copy/clone operations must have destination access, RLS/masking, policy tags, CMEK and intended publication restrictions validated explicitly; table data restoration is not proof that every security control was copied correctly. Pin a fixed restore timestamp for a repeatable cut.

### Restore from a snapshot

```sql
CREATE TABLE
    `bank-analytics.recovery.transactions_restored`
CLONE
    `bank-analytics.backups.transactions_snapshot`;
```

### Snapshot vs clone

| Feature                               | Snapshot                                 | Clone                                    |
| ------------------------------------- | ---------------------------------------- | ---------------------------------------- |
| Writable                              | No                                       | Yes                                      |
| Primary purpose                       | Backup and historical retention          | Development and testing                  |
| Initial storage                       | Shared unchanged storage where supported | Shared unchanged storage where supported |
| Independent lifecycle                 | Yes                                      | Yes                                      |
| Can outlive source Time Travel window | Yes                                      | Yes                                      |

### BigQuery Fail-safe

BigQuery retains an additional seven-day fail-safe period after Time Travel. Current documented recovery involves obtaining fail-safe access through Cloud Customer Care and completing the supported historical-copy workflow before expiry; it is not a normal SQL historical-query window. [BigQuery time travel and fail-safe](https://docs.cloud.google.com/bigquery/docs/time-travel).

An important security consideration is that historical access to tables that have or previously had row access policies requires special permissions.

[data-warehouse-diagram:dw-security-dr-bq-history]

### 8.4 Historical recovery comparison

### SQL-queryable historical data retention

Maximum supported Time Travel for eligible native permanent tables

Snowflake Enterprise+

**90 days**

BigQuery

**7 days**

Snowflake Standard

**1 day**

Redshift does not offer an equivalent general-purpose SQL Time Travel window. It relies on snapshots and recovery points.

Backup snapshots and support-assisted Fail-safe retention are not included in this chart.

[data-warehouse-diagram:dw-security-dr-history]

| Feature                           | Redshift                    | Snowflake                               | BigQuery                         |
| --------------------------------- | --------------------------- | --------------------------------------- | -------------------------------- |
| Historical SQL queries            | No general equivalent       | Yes                                     | Yes                              |
| Recovery from accidental deletion | Snapshot restore            | UNDROP / Time Travel                    | Historical copy / snapshot       |
| Full database recovery            | Snapshot restore            | Historical database clone and recovery  | Dataset/table recovery workflows |
| Long-term retention               | Snapshots                   | Clones or independent archival strategy | Table snapshots                  |
| Maximum Time Travel               | Not applicable              | 90 days                                 | 7 days                           |
| Support-assisted Fail-safe        | No equivalent named feature | 7 days                                  | 7 days                           |
| Zero-copy-style cloning           | No general equivalent       | Yes                                     | Yes                              |

For frequent recovery from accidental DML or schema changes, Snowflake offers particularly convenient capabilities. BigQuery also provides strong logical recovery, while Redshift emphasizes durable snapshot-based recovery.

## 9. How does cross-region replication work in each platform?

Cross-region replication protects against failures affecting an entire geographic region, such as large-scale infrastructure disruptions.

It is important to understand that multi-zone availability within one region is not equivalent to cross-region disaster recovery.

### 9.1 Redshift cross-region disaster recovery

Redshift primarily implements cross-region disaster recovery through automatic backup copying and restoration.

[data-warehouse-diagram:dw-security-dr-rs-dr]

Production uses the primary region; completed snapshots are copied to a separate approved region and restored into recovery compute when needed. Authentication, networking, KMS, catalogs, orchestration and raw/CDC replay are separate dependencies.

### Implementation steps

**Step 1: Select the primary and disaster recovery regions.**

For example, an Indian organization could evaluate Mumbai as its primary AWS region and Hyderabad as its recovery region, subject to service availability and residency requirements.

**Step 2: Configure automated snapshots.**

Set snapshot frequency and retention according to business requirements.

**Step 3: Enable cross-region snapshot copying.**

Illustrative AWS CLI command for a provisioned cluster:

```bash
aws redshift enable-snapshot-copy \
  --cluster-identifier bank-prod \
  --destination-region ap-south-2 \
  --retention-period 14 \
  --snapshot-copy-grant-name bank-dr-copy-grant \
  --region ap-south-1
```

For encrypted warehouses, configure the necessary destination-region KMS key and snapshot copy grant.

Redshift Serverless also supports cross-region copying of snapshots and recovery points.

**Step 4: Prepare the secondary infrastructure.**

Use Terraform or CloudFormation to maintain recovery configurations for VPCs, subnet groups, security groups, IAM roles, KMS keys, secrets, Airflow environments, ingestion services and monitoring systems.

**Step 5: Restore during a disaster.**

When the primary region becomes unavailable:

1. Identify the latest successfully copied backup.
2. Restore a warehouse in the destination region.
3. Validate database roles and external dependencies.
4. Replay missing ingestion batches or CDC events.
5. Redirect BI and application connections.
6. Resume scheduled transformations.
7. Perform financial reconciliation.

### Redshift Multi-AZ deployment

Redshift supports Multi-AZ deployment for supported provisioned RA3 and RG clusters.

This helps protect against Availability Zone failures within a region.

However, it does not replace cross-region disaster recovery.

### Improving Redshift RPO and RTO

For workloads requiring faster recovery than snapshot restoration can provide, implement a warm standby warehouse.

For example, use Debezium or AWS DMS for change capture, retain events in durable storage, replicate those events to the approved secondary region, and maintain a secondary warehouse through incremental ingestion.

This reduces dependence on full snapshot restoration but increases infrastructure costs and consistency-management complexity.

Redshift cross-region data sharing alone should not be treated as an independent disaster recovery replica because it can still depend on the producer warehouse and its underlying data.

### Advantages and disadvantages

| Advantages                         | Disadvantages                                   |
| ---------------------------------- | ----------------------------------------------- |
| Native AWS integration             | Snapshot restoration may increase RTO           |
| Durable independent backups        | Backup-copy lag affects RPO                     |
| KMS-controlled encryption          | Application failover requires orchestration     |
| AWS Backup integration             | Warm standby adds operational complexity        |
| Customizable recovery architecture | Additional infrastructure and replay management |

### 9.2 Snowflake cross-region disaster recovery

Snowflake supports native replication across accounts in different regions and supported cloud platforms.

Replication groups and failover groups are central to its disaster recovery architecture.

[data-warehouse-diagram:dw-security-dr-sf-dr]

Replicate supported data/account objects from BANK_PRIMARY to BANK_DR in an approved cloud/region. Failover groups permit promotion under their edition/feature contracts. Client Redirect requires its own supported connection-object setup; a failover group alone does not create or switch a client URL.

### Replication groups vs failover groups

| Feature                                | Replication group | Failover group      |
| -------------------------------------- | ----------------- | ------------------- |
| Replicate supported objects            | Yes               | Yes                 |
| Scheduled refresh                      | Yes               | Yes                 |
| Point-in-time consistency within group | Yes               | Yes                 |
| Promote secondary to primary           | No                | Yes                 |
| Failover and failback                  | No                | Yes                 |
| Disaster recovery suitability          | Data replication  | Business continuity |

Database/share replication is generally available across editions; broader account-object replication, failover/failback and Client Redirect require Business Critical or higher under the documented conditions. Verify replicated object support and dependencies in each account. [Snowflake replication and failover](https://docs.snowflake.com/en/user-guide/replication-intro).

### Step 1: Create a secondary Snowflake account

For example:

```text
Organization: BANK_ORG
Primary account: BANK_PRIMARY
Secondary account: BANK_DR
```

Both accounts must be in approved and supported cloud regions.

### Step 2: Create a failover group

```sql
CREATE FAILOVER GROUP bank_failover_group
OBJECT_TYPES = USERS, ROLES, WAREHOUSES, DATABASES
ALLOWED_DATABASES = BANK_DB, GOVERNANCE_DB
ALLOWED_ACCOUNTS = BANK_ORG.BANK_DR
REPLICATION_SCHEDULE = '10 MINUTE';
```

Depending on requirements, include other supported account objects, such as network policies, resource monitors and integrations.

### Step 3: Create the secondary failover group

In the secondary account:

```sql
CREATE FAILOVER GROUP bank_failover_group
AS REPLICA OF
BANK_ORG.BANK_PRIMARY.bank_failover_group;
```

### Step 4: Refresh the secondary

```sql
ALTER FAILOVER GROUP bank_failover_group
REFRESH;
```

Subsequent replication operations follow the configured refresh schedule.

### Step 5: Promote during a disaster

Execute the following in the recovery account:

```sql
ALTER FAILOVER GROUP bank_failover_group
PRIMARY;
```

Promotion is an authorized recovery step after fencing and selecting a verified replication position. The sample group includes USERS, ROLES, WAREHOUSES and the named databases, not automatically every account integration, network policy, secret, task or external system. Validate omitted dependencies and resulting effective access before opening the recovered service.

### Step 6: Redirect clients

Snowflake Client Redirect can provide a stable connection URL that is redirected to the appropriate Snowflake account during failover.

This reduces the need to individually modify every application connection string.

### Step 7: Fail back

Once the original account becomes healthy, synchronize it with the active primary, validate the recovered state, coordinate promotion and redirect applications.

### Important production consideration

A ten-minute replication schedule does **not** guarantee a ten-minute RPO.

Actual RPO depends on the latest successfully completed refresh, data-change volume, replication throughput, failed refreshes and replication duration.

Security policy dependencies must also be included. For example, if a masking policy references an entitlement table in `GOVERNANCE_DB`, that database must be available in the recovery environment.

### Advantages and disadvantages

| Advantages                                 | Disadvantages                                     |
| ------------------------------------------ | ------------------------------------------------- |
| Native cross-account replication           | Business Critical edition for full failover       |
| Native cross-cloud replication             | Replication storage and transfer costs            |
| Replication of supported security metadata | Object-specific limitations                       |
| Relatively straightforward promotion       | Asynchronous replication                          |
| Client Redirect                            | External integrations may require reconfiguration |
| Consistency across objects in a group      | Replication dependencies must be managed          |

Snowflake is particularly attractive when an organization wants to reduce dependency on a single cloud provider.

### 9.3 BigQuery cross-region replication and managed DR

BigQuery distinguishes between ordinary cross-region dataset replication and managed disaster recovery.

Understanding this distinction is critical in a senior data engineering interview.

### Option A: Cross-region dataset replication

BigQuery asynchronously replicates a dataset from its primary region to a secondary region.

[data-warehouse-diagram:dw-security-dr-bq-replication]

Ordinary dataset replication asynchronously maintains a secondary read replica. It is distinct from a managed failover reservation and is not a promise of writable promotion during complete primary-region loss.

### Create a secondary replica

Illustrative example:

```sql
ALTER SCHEMA `bank-analytics.finance`
ADD REPLICA `finance_dr`
OPTIONS (
    location = 'us-east4'
);
```

The US-region examples are separate GCP alternatives to the AWS India-region illustration, not an approved cross-border data route. Verify the actual allowed primary/secondary pair. Run replica creation/inspection in the documented location and promotion in the secondary job location; project, dataset and replica identifiers are placeholders.

### Monitor replication

```sql
SELECT *
FROM `bank-analytics`.`region-us-central1`.INFORMATION_SCHEMA.SCHEMATA_REPLICAS;
```

Monitor:

- Replica creation status.
- Replication completion time.
- Replication latency.
- Data transfer volume.
- Replication failures.

### Planned promotion

When both regions are operational, an ordinary secondary replica can be promoted after synchronization.

```sql
ALTER SCHEMA `bank-analytics.finance`
SET OPTIONS (
    primary_replica = 'finance_dr'
);
```

### Critical limitation

Ordinary cross-region dataset replication cannot promote a secondary replica to writable primary during a complete outage of the primary region.

It can provide secondary-region read access, but it is not sufficient on its own for full business continuity.

Also, selecting a BigQuery multi-region such as `US` or `EU` does not automatically provide cross-region disaster recovery.

### Option B: BigQuery managed disaster recovery

BigQuery managed disaster recovery combines dataset replication with Enterprise Plus failover reservations.

[data-warehouse-diagram:dw-security-dr-bq-dr]

Managed DR combines eligible dataset replication and an Enterprise Plus failover reservation, with the configured baseline available in the secondary region. Documented targets are **five-minute RTO after failover initiation** and **secondary data within fifteen minutes**, per eligible dataset under stated bandwidth/configuration conditions.

Google documents a five-minute recovery time objective after failover initiation and a target of keeping the secondary dataset within 15 minutes of the primary, subject to bandwidth limits and correct configuration.

These are platform objectives under documented prerequisites, not a promise of complete business recovery including detection, identity, ingestion, routing, security validation and financial reconciliation. Baseline quota and initial dataset backfill must be ready. [BigQuery managed DR](https://docs.cloud.google.com/bigquery/docs/managed-disaster-recovery).

### Implementation steps

1. Create an Enterprise Plus reservation.
2. Configure a supported secondary location.
3. Create secondary dataset replicas.
4. Wait for the initial replication backfill to complete.
5. Associate datasets with the failover reservation.
6. Configure query and pipeline workload assignments.
7. Ensure adequate baseline slot capacity.
8. Test failover and validate data access, ingestion and reporting.

### Soft failover vs hard failover

| Feature                               | Soft failover                        | Hard failover                      |
| ------------------------------------- | ------------------------------------ | ---------------------------------- |
| Primary region available              | Required                             | Not required                       |
| Waits for replication                 | Yes                                  | No                                 |
| Potential loss of unreplicated writes | Avoided for synchronized changes     | Possible                           |
| Typical use                           | Planned maintenance and DR exercises | Regional disaster                  |
| Promotion behavior                    | Waits for synchronization            | Promotes secondary without waiting |

During a hard failover, unreplicated data and recent access-control changes may be lost. Recovery automation must replay missing transactions and reconcile security configurations.

### Security considerations during BigQuery failover

This is especially important for financial institutions.

Traditional policy-tag taxonomies and their associated bindings require separate regional handling. They are not automatically made valid in the destination merely by replicating a dataset.

The organization must:

- Replicate or recreate destination-region taxonomies.
- Maintain appropriate destination-region masking policies.
- Validate column-policy bindings after promotion.
- Configure destination-region CMEK keys.
- Reapply missing IAM or authorized-view configurations.
- Check whether newer direct data policies or governance-tag configurations are automatically replicated under the applicable feature behavior.

Traditional policy tags and their associated data-policy bindings are not replicated in the same way as supported direct/table/governance-tag data policies. Rebind to valid destination taxonomies and test raw/masked/denied principals. Do not grant broad fine-grained-reader privileges merely to make a broken recovery query succeed. Recreate or relocate regional scheduled-query/ingestion dependencies and validate CMEK/authorized views. [BigQuery replication limitations](https://docs.cloud.google.com/bigquery/docs/data-replication).

[data-warehouse-diagram:dw-security-dr-policy-recovery]

### BigQuery managed DR costs

Major cost components include secondary-region storage, turbo replication data transfer, Enterprise Plus compute pricing and additional external infrastructure.

Under the documented managed-DR model, secondary compute based on the reservation baseline is available without an additional secondary-compute charge; independent stale-read workloads in the secondary region require separate compute. Validate Enterprise Plus commitments, baseline quota, replicated storage, turbo transfer and external-service costs. This does not guarantee every autoscaled peak. [Managed DR cost model](https://docs.cloud.google.com/bigquery/docs/managed-disaster-recovery).

### 9.4 Cross-region DR comparison

| Feature                    | Redshift                                   | Snowflake                               | BigQuery managed DR                                          |
| -------------------------- | ------------------------------------------ | --------------------------------------- | ------------------------------------------------------------ |
| Primary mechanism          | Backup copy and restore                    | Failover groups                         | Dataset replication and reservations                         |
| Replication type           | Periodic backup copying                    | Scheduled asynchronous                  | Asynchronous                                                 |
| Native secondary data      | Backups until restored                     | Replicated objects                      | Dataset replica                                              |
| Native promotion           | Restore-based recovery                     | Yes                                     | Yes                                                          |
| Cross-cloud replication    | Custom                                     | Native                                  | Custom                                                       |
| Security metadata recovery | Snapshot plus infrastructure configuration | Supported object replication            | Dataset and IAM recovery with regional policy considerations |
| Client failover            | Custom connection redirection              | Client Redirect                         | Job routing/location configuration                           |
| RPO                        | Backup age and copy lag                    | Refresh completion and lag              | Documented 15-minute target                                  |
| RTO                        | Restore and application recovery time      | Promotion and application recovery time | Documented five-minute platform target                       |
| Higher edition requirement | No separate DR edition                     | Business Critical for full failover     | Enterprise Plus                                              |

**Key distinction:** Snowflake and BigQuery managed DR are designed around promoting replicated environments, whereas Redshift's standard cross-region backup approach is designed around restoring an environment.

## 10. Which platform would you select for a regulated financial organization?

I would not select a platform based solely on its security feature checklist.

All three offer strong security capabilities, but the best platform depends on the organization's regulatory jurisdiction, cloud strategy, data residency requirements, existing infrastructure, recovery objectives, and operational maturity.

### 10.1 Example financial organization requirements

Assume a multinational financial institution with the following illustrative requirements:

| Requirement            | Target                                          |
| ---------------------- | ----------------------------------------------- |
| Analytical data volume | 200 TB                                          |
| Daily ingestion        | 2 TB                                            |
| Concurrent users       | 2,000                                           |
| Sensitive information  | PII, financial transactions, credit information |
| Critical reporting RPO | 15 minutes                                      |
| Critical reporting RTO | 30 minutes                                      |
| Audit retention        | 7 years, subject to applicable requirements     |
| Data residency         | Approved jurisdictions only                     |
| Encryption             | Customer-managed keys where required            |
| Authentication         | Enterprise SSO and MFA                          |
| Access control         | RBAC, RLS, column restrictions and masking      |
| DR exercises           | Quarterly, as an illustrative internal policy   |

The seven-year retention period and recovery objectives are assumed business requirements for this example, not universal financial regulations.

### 10.2 Scenario A: AWS-centric financial institution

**Preferred platform: Amazon Redshift.**

Suppose a bank already uses AWS for operational databases, data lakes, network infrastructure, identity management and data processing.

A suitable architecture would be:

[data-warehouse-diagram:dw-security-dr-aws-scenario]

### Why Redshift?

- Existing IAM, KMS and VPC security infrastructure.
- Integration with S3, Glue, EMR, MSK and DMS.
- Established AWS governance and operational expertise.
- Native database-level row and column restrictions.
- Fine-grained control over network architecture.

### Main limitation

Meeting a strict 15-minute RPO through snapshots alone may not be practical.

I would therefore maintain a durable CDC event log and an incrementally updated standby warehouse in the approved secondary region.

This architecture requires more engineering effort, but it can be appropriate when the bank already has a mature AWS platform team.

### 10.3 Scenario B: Multinational financial institution with a multi-cloud strategy

**Preferred platform: Snowflake Business Critical.**

Snowflake is a strong choice for a financial institution operating across different cloud providers or regions.

### Why Snowflake?

- Comprehensive role hierarchies.
- Reusable row access and masking policies.
- Classification-based data governance.
- Extended Time Travel for accidental data-loss scenarios.
- Native account-object replication.
- Cross-cloud disaster recovery.
- Client Redirect.
- Reduced infrastructure-management overhead.

### Main limitations

Business Critical pricing, replication costs, historical storage costs, supported object limitations and dependency on Snowflake's managed service must be evaluated.

Native cross-cloud replication also does not mean the organization is independent of Snowflake itself.

[data-warehouse-diagram:dw-security-dr-sf-scenario]

### 10.4 Scenario C: GCP-centric digital bank or fintech

**Preferred platform: BigQuery Enterprise Plus.**

BigQuery is attractive for organizations already using Google Cloud and processing large volumes of analytical or event-streaming data.

### Why BigQuery?

- Serverless operational model.
- Centralized Google Cloud IAM.
- Policy-tag-based governance.
- Strong data exfiltration controls through VPC Service Controls.
- Integration with Pub/Sub, Dataflow and Datastream.
- Managed disaster recovery with documented recovery objectives.
- Integration with BigQuery ML and other GCP analytical services.

### Main limitations

Regional policy-management complexity, asynchronous replication, supported DR region pair restrictions, and the need to validate external pipeline recovery.

[data-warehouse-diagram:dw-security-dr-gcp-scenario]

## 11. Decision matrix for a regulated organization

[data-warehouse-diagram:dw-security-dr-selection]

Source-supplied importance weights: governance **five**, regional DR **five**, cross-cloud DR **four**, historical recovery **four**, AWS integration **three**, GCP integration **three**, operational overhead **four** (sum **twenty-eight**). Reported illustrative scores are **Snowflake 4.64/5**, **BigQuery 4.11/5**, **Redshift 3.14/5**, assuming Snowflake Business Critical, BigQuery Enterprise Plus and native Redshift snapshot DR. The source does not supply each platform's per-criterion ratings, so these totals cannot be independently recomputed from the pasted data. Treat them as author-provided judgments, not measured benchmarks or compliance scores; do not invent the missing inputs.

A scoring matrix should only be applied after eliminating platforms that fail mandatory requirements.

For example, if a platform does not support the required regional pair, contractual security conditions or data-residency restrictions, a high weighted score does not make it acceptable.

## 12. How would I implement end-to-end security in a financial warehouse?

Regardless of the selected platform, I would implement a layered architecture.

[data-warehouse-diagram:dw-security-dr-defense]

The seven layers are **identity** (SSO/MFA/workload identity/short-lived credentials), **network** (private paths/perimeters/ingress/egress), **authorization** (least privilege/separation/privileged access), **data protection** (RLS/column restriction/masking/tokenization/classification), **encryption** (TLS/keys/lifecycle/recovery), **governance/audit** (lineage/independently protected logs/retention) and **resilience** (backups/replication/recovery/drills).

### 12.1 Implement separation of duties

| Role                   | Allowed operations               | Restricted operations               |
| ---------------------- | -------------------------------- | ----------------------------------- |
| Security administrator | Manage security policies         | Routine financial data modification |
| Data engineer          | Build ingestion and ETL          | Unrestricted PII access             |
| Financial analyst      | Approved reporting queries       | Raw sensitive-data exports          |
| Fraud investigator     | Authorized sensitive-data access | Security administration             |
| Compliance auditor     | Audit and approved read access   | Data modification                   |
| DR administrator       | Recovery and failover            | Routine policy changes              |

Emergency administrative access should be time-limited, approved, monitored and reviewed afterward.

### 12.2 Implement data classification

Classify information as public, internal, confidential or restricted.

For example:

| Data                       | Protection                                                       |
| -------------------------- | ---------------------------------------------------------------- |
| Public product information | Standard read access                                             |
| Transaction aggregates     | Internal role-based access                                       |
| Customer contact details   | Dynamic masking                                                  |
| National identifiers       | Tokenization and restricted access                               |
| Account information        | Encryption and restricted roles                                  |
| Payment credentials        | Avoid analytical storage unless strictly necessary and permitted |

Sensitive authentication data subject to payment-card restrictions should not be retained merely because it can be encrypted or masked.

### 12.3 Secure the entire data lifecycle

Warehouse security is only one part of the architecture.

Sensitive information may also exist in Kafka topics, object storage, Spark staging files, CDC logs, Airflow logs, BI extracts, backups, test environments and query results.

For example, masking a national identifier inside Snowflake does not protect an unmasked version already written to an S3 staging bucket.

Security policies must cover every stage from ingestion to eventual deletion.

[data-warehouse-diagram:dw-security-dr-lifecycle]

### 12.4 Implement infrastructure and policy as code

Use version-controlled configurations for:

```text
security/
├── identity/
├── iam/
├── database_roles/
├── row_access_policies/
├── column_access_policies/
├── masking_policies/
├── encryption_keys/
├── network_policies/
├── audit_configuration/
├── replication/
└── disaster_recovery/
```

Deploy through an approved CI/CD workflow.

Security changes should undergo automated tests, code review and approval, rather than relying on undocumented manual configuration.

## 13. How would I design a production disaster recovery strategy?

### 13.1 Define workload-specific RPO and RTO

Not every analytical workload requires the same recovery speed.

| Workload                 | Illustrative RPO | Illustrative RTO |
| ------------------------ | ---------------- | ---------------- |
| Fraud analytics          | 5 minutes        | 15 minutes       |
| Regulatory reporting     | 15 minutes       | 30 minutes       |
| Credit-risk reporting    | 15 minutes       | 30 minutes       |
| Financial dashboards     | 30 minutes       | 1 hour           |
| Historical analytics     | 4 hours          | 8 hours          |
| Development environments | 24 hours         | 48 hours         |

A five-minute fraud analytics RPO may require independent event retention and replay even when the warehouse offers managed replication.

The analytical warehouse should not normally be treated as the authoritative transactional ledger or the only system responsible for real-time payment authorization.

### 13.2 Maintain replayable ingestion

Every ingestion event should carry sufficient metadata for deterministic recovery.

```json
{
  "event_id": "txn-event-90001",
  "transaction_id": "TXN10001",
  "operation": "INSERT",
  "source_sequence": 987654321,
  "event_timestamp": "2026-12-13T10:15:00Z",
  "source_system": "core_banking"
}
```

Maintain checkpoints and source sequence numbers outside the failed warehouse's sole failure domain.

Resume from a verified output-committed source position, not an unverified maximum observed offset/sequence. Preserve the source sequence's namespace and lifecycle, event identity and origin if replicated Kafka offsets change. MERGE alone is not automatically idempotent: validate one change per full key, compare source revisions, retain delete/version evidence, reject conflicting equal versions and coordinate writers. Commit replay progress with durable output or use a proven recoverable publication protocol.

[data-warehouse-diagram:dw-security-dr-replay]

### 13.3 Evaluate recovery objectives quantitatively

Suppose a financial platform ingests 20,000 events per minute.

A 15-minute recovery gap could contain 300,000 events that must be recovered or replayed.

[data-warehouse-diagram:dw-security-dr-catchup]

Constant-rate example: **twenty thousand events/minute × fifteen-minute gap = three hundred thousand events**. At **one hundred thousand events/minute total replay/processing capacity**, continued arrivals leave **eighty thousand/minute net drain**. Catch-up is **3.75 minutes / 225 seconds**, approximately **3.8 minutes**. This excludes new backlog during infrastructure restoration, validation and restart; recovery capacity at or below arrivals cannot drain the backlog.

The catch-up formula is:

**Catch-up duration = backlog / (total processing capacity − continuing arrival rate), using consistent rate/time units and a positive net drain.**

This is why provisioning enough capacity to merely handle normal traffic may not be sufficient during disaster recovery.

### 13.4 Automate disaster recovery orchestration

A complete failover workflow could look like this:

[data-warehouse-diagram:dw-security-dr-failover]

Fencing the old primary is essential. Otherwise, both primary and secondary systems may accept writes after connectivity returns, creating split-brain or conflicting analytical states.

### 13.5 Validate financial data consistency

Row counts alone are insufficient.

Reconcile:

| Validation                   | Purpose                              |
| ---------------------------- | ------------------------------------ |
| Transaction count            | Detect missing or duplicated records |
| Unique transaction IDs       | Detect duplicate ingestion           |
| Total debit amount           | Validate financial totals            |
| Total credit amount          | Validate financial totals            |
| Opening and closing balances | Verify accounting continuity         |
| Source sequence numbers      | Detect missing CDC events            |
| Maximum committed watermark  | Verify data freshness                |
| Hash totals                  | Detect unexpected changes            |
| Security policy results      | Detect unauthorized access           |
| Report outputs               | Verify business continuity           |

Example reconciliation query:

```sql
SELECT
    transaction_date,
    currency,
    COUNT(*) AS transaction_count,
    COUNT(DISTINCT transaction_id) AS distinct_transaction_count,
    SUM(CASE WHEN transaction_id IS NULL OR debit_amount IS NULL
                   OR credit_amount IS NULL OR source_sequence IS NULL
             THEN 1 ELSE 0 END) AS missing_reconciliation_values,
    SUM(debit_amount) AS total_debit,
    SUM(credit_amount) AS total_credit,
    MAX(source_sequence) AS latest_sequence
FROM finance.transactions
GROUP BY
    transaction_date,
    currency;
```

Compare the same source cut, legal/source/tenant scope, row grain, currency and transaction statuses with authoritative and last verified primary results. The revised sample reports distinct IDs and missing required reconciliation values. This assumes one posted transaction per ID and one scoped ledger population; journal-leg data needs its proper leg key instead. SUM/MAX alone cannot prove completeness, and MAX(source_sequence) is not a contiguous checkpoint when sequences can have gaps or belong to different source streams. Validate per-stream ranges, identities, omissions, expected filters and version-aware deletes separately.

[data-warehouse-diagram:dw-security-dr-reconcile]

Do not aggregate financial amounts across different currencies without appropriate conversion and reconciliation rules.

## 14. How would I test security and disaster recovery?

A mature financial organization must demonstrate that its controls work, not merely document that they exist.

[data-warehouse-diagram:dw-security-dr-readiness]

Use these twelve checks as an example test plan; record evidence before marking a control complete.

- Identity/access: unauthorized principals cannot connect.
- RLS: analysts cannot access other regions.
- Column security: restricted columns remain inaccessible.
- Masking: authorized raw and masked roles see the intended representation.
- Escalation: review inherited roles and service-account paths.
- Exfiltration: test export and sharing restrictions.
- Accidental deletion: restore a dropped/incorrectly changed table.
- Regional outage: restore/promote the approved environment.
- CDC replay: recover missing events without duplicate effects.
- Reconciliation: validate equivalent balances, identities and transaction totals.
- Post-failover security: verify IAM, RLS, masking and key access.
- Failback: resynchronize and return without conflicting writers.

During DR exercises, measure actual recovery performance rather than relying entirely on vendor documentation.

A platform with a five-minute infrastructure recovery target can still experience an hour of business downtime if external ingestion, authentication, DNS, BI applications or reconciliation processes are not ready.

## 15. Data residency and regulatory considerations

A regulated financial organization may need to satisfy requirements associated with frameworks such as PCI DSS, GDPR, SOC 2, ISO 27001 and jurisdiction-specific banking regulations.

The exact applicable obligations depend on the organization, country, financial activity and data classification.

| Requirement            | Implementation approach                                    |
| ---------------------- | ---------------------------------------------------------- |
| Data residency         | Restrict storage and processing to approved regions        |
| Cross-border transfers | Approve or restrict replication destinations               |
| Data retention         | Classification-specific retention policies                 |
| Right to deletion      | Coordinate deletion across historical versions and backups |
| Auditability           | Independently retained access and administrative logs      |
| Encryption             | Approved algorithms and key-management processes           |
| Third-party risk       | Vendor assessment and contractual commitments              |
| Business continuity    | Documented and tested DR procedures                        |
| Data minimization      | Store only necessary sensitive information                 |
| Legal hold             | Prevent inappropriate deletion of required records         |

For example, replicating data from Europe to the United States simply because it provides a convenient disaster recovery destination may violate the organization's contractual or legal restrictions.

The recovery region must be selected based on approved residency boundaries, service availability and regulatory assessment, not merely geographic distance.

[data-warehouse-diagram:dw-security-dr-residency]

Also, warehouse snapshots and Time Travel are not automatically equivalent to immutable regulatory archives. Long-term evidentiary retention may require independently controlled archival storage with appropriate retention locks and legal-hold mechanisms.

**A platform's compliance certification does not automatically make the customer's implementation compliant.** The organization remains responsible for configuring, operating and validating its security controls.

## 16. Final platform recommendation

| Business scenario                           | Preferred platform          | Primary reason                                |
| ------------------------------------------- | --------------------------- | --------------------------------------------- |
| AWS-native traditional bank                 | Redshift                    | AWS security and infrastructure integration   |
| Multinational multi-cloud bank              | Snowflake Business Critical | Native cross-cloud replication and governance |
| GCP-native fintech                          | BigQuery Enterprise Plus    | Serverless analytics and managed DR           |
| Frequent accidental data recovery           | Snowflake                   | Extended Time Travel and cloning              |
| Centralized cloud-wide IAM governance       | BigQuery                    | IAM and classification-driven access          |
| Fine-grained SQL column grants              | Redshift                    | Direct database authorization                 |
| Minimal warehouse infrastructure management | BigQuery                    | Serverless architecture                       |
| Cross-cloud business continuity             | Snowflake                   | Native account replication and failover       |

For a hypothetical multinational financial organization without an existing cloud preference, **I would initially shortlist Snowflake Business Critical as the leading candidate**, primarily because of its combination of policy-driven governance, role hierarchies, historical recovery, cross-cloud replication and account-level failover.

However, if the organization operates entirely on GCP and values documented managed recovery objectives, BigQuery Enterprise Plus could be the better choice. For an AWS-centric bank with an established security and disaster recovery engineering team, Redshift could provide the most coherent architecture.

This recommendation assumes native managed warehouse tables and supported service regions. Actual selection requires verification of contractual SLAs, residency requirements, current regional feature availability, external-system recovery and a production-scale proof of concept.

## 17. Interview-ready answer

Amazon Redshift, Snowflake, and BigQuery provide enterprise-grade security, but their authorization models differ. Redshift combines AWS IAM with database-level RBAC. Snowflake emphasizes hierarchical roles, object ownership and reusable security policies, whereas BigQuery relies primarily on Google Cloud IAM and classification-based governance.

All three support row-level security, column-level protection and dynamic masking. Redshift uses direct column-level grants and priority-based masking policies. Snowflake uses secure views, reusable masking policies and tag-based masking. BigQuery uses policy tags, IAM permissions and data policies.

Their disaster recovery mechanisms differ significantly. Redshift primarily relies on automated snapshots, recovery points and cross-region backup restoration. Snowflake provides up to 90 days of Time Travel for eligible permanent objects and native replication and failover groups. BigQuery provides up to seven days of Time Travel, long-term table snapshots and Enterprise Plus managed disaster recovery.

Snowflake is particularly strong for cross-cloud business continuity, BigQuery for serverless managed regional disaster recovery, and Redshift for organizations deeply integrated with AWS.

For a regulated financial organization, I would evaluate data residency, customer-managed encryption, least-privilege access, auditability, immutable retention, replication lag, RPO, RTO and operational cost. I would also implement replayable CDC pipelines, automated disaster recovery, financial reconciliation and periodic security testing.

**Ultimately, the best platform is not necessarily the one with the most security features, but the one that can consistently demonstrate compliance, data protection and business continuity under real production failure scenarios.**

### Official documentation

| Platform  | Reference                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Redshift  | [Security overview](https://docs.aws.amazon.com/redshift/latest/dg/c_security-overview.html)            |
| Redshift  | [Dynamic data masking](https://docs.aws.amazon.com/redshift/latest/dg/t_ddm.html)                       |
| Redshift  | [Snapshots and backups](https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-snapshots.html)   |
| Snowflake | [Access control](https://docs.snowflake.com/en/user-guide/security-access-control-overview)             |
| Snowflake | [Time Travel](https://docs.snowflake.com/en/user-guide/data-time-travel)                                |
| Snowflake | [Business continuity and disaster recovery](https://docs.snowflake.com/en/user-guide/replication-intro) |
| BigQuery  | [Data governance](https://cloud.google.com/bigquery/docs/data-governance)                               |
| BigQuery  | [Cross-region replication](https://cloud.google.com/bigquery/docs/data-replication)                     |
| BigQuery  | [Managed disaster recovery](https://cloud.google.com/bigquery/docs/managed-disaster-recovery)           |
