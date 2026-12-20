# How would you implement security and governance in Snowflake?

Snowflake provides a multilayered security and governance architecture that controls who can connect to the platform, which resources they can access, which operations they can perform, which rows they can see, and whether sensitive information should be visible or masked.

Unlike implementing security separately in every application, Snowflake allows security policies to be defined centrally and enforced at query execution time.

For an enterprise data warehouse, I would implement security across seven layers.

| Security layer        | Snowflake capabilities                       |
| --------------------- | -------------------------------------------- |
| Authentication        | SSO, MFA, OAuth, key-pair authentication     |
| Network security      | Network policies, private connectivity       |
| Authorization         | RBAC, account roles, database roles          |
| Row-level security    | Row access policies                          |
| Column-level security | Dynamic masking policies                     |
| Data governance       | Object tagging, classification, lineage      |
| Auditing              | Access History, Query History, Login History |

## 1. Snowflake security and governance architecture

Consider a financial services organization storing customer accounts, loans, transactions, payment histories and personally identifiable information (PII).

The security requirements might be:

- Data engineers can ingest and transform data.
- Finance analysts can analyze loan portfolios.
- Customer support employees can see only their assigned customers.
- External tenants can access only their own organization’s records.
- Compliance officers can view sensitive information when authorized.
- Security administrators manage permissions without requiring routine access to business data.
- All access to sensitive data must be auditable.

[data-warehouse-diagram:sf-security-layers]

Combine these controls with least-privilege identities and verified data contracts. Examples are independent templates: repeated CREATE statements are alternatives, not one sequential migration. Required accounts, databases/schemas, warehouses, users, columns and referenced roles must exist, with suitable edition and privileges. Policy creation, ownership, APPLY privileges and grants require a deployment role authorized for those operations.

## 2. How does role-based access control (RBAC) work?

Role-Based Access Control is an authorization model in which permissions are assigned to roles, and those roles are assigned to users.

Instead of individually granting every employee access to hundreds of tables, we create reusable roles representing business responsibilities and data access requirements.

The logical relationship is:

[data-warehouse-diagram:sf-security-rbac-path]

Snowflake also supports discretionary access control through object ownership and user-based access control through direct user grants. However, enterprise implementations should generally standardize on RBAC to simplify permission management and auditing.

### 2.1 Understanding securable objects

Almost every important Snowflake resource can be governed through privileges.

| Object           | Example privileges                          |
| ---------------- | ------------------------------------------- |
| Database         | USAGE, CREATE SCHEMA                        |
| Schema           | USAGE, CREATE TABLE                         |
| Table            | SELECT, INSERT, UPDATE, DELETE              |
| View             | SELECT                                      |
| Warehouse        | USAGE, OPERATE, MONITOR                     |
| Stage            | USAGE, READ, WRITE, depending on stage type |
| Task             | OPERATE, MONITOR                            |
| Stored procedure | USAGE                                       |
| Object           | OWNERSHIP                                   |

The object hierarchy is:

[data-warehouse-diagram:sf-security-object-hierarchy]

### 2.2 Implementing a custom role

Suppose a finance analyst needs read-only access to loan data.

#### Step 1: Create the role

```sql
USE ROLE SECURITYADMIN;

CREATE ROLE FINANCE_ANALYST;
```

#### Step 2: Grant warehouse access

```sql
GRANT USAGE ON WAREHOUSE ANALYTICS_WH
TO ROLE FINANCE_ANALYST;
```

#### Step 3: Grant database and schema access

```sql
GRANT USAGE ON DATABASE FINANCE_DB
TO ROLE FINANCE_ANALYST;

GRANT USAGE ON SCHEMA FINANCE_DB.CURATED
TO ROLE FINANCE_ANALYST;
```

#### Step 4: Grant table-level access

```sql
GRANT SELECT ON TABLE FINANCE_DB.CURATED.LOANS
TO ROLE FINANCE_ANALYST;
```

#### Step 5: Assign the role to a user

```sql
GRANT ROLE FINANCE_ANALYST TO USER ALICE;
```

#### Step 6: Query using the role

```sql
USE ROLE FINANCE_ANALYST;
USE WAREHOUSE ANALYTICS_WH;

SELECT *
FROM FINANCE_DB.CURATED.LOANS;
```

Assuming the user has no additional privileges through other active roles, Alice can query the table but cannot update, delete, or drop it.

**Important interview point:** Granting `SELECT` on a table alone is generally insufficient. The role must also have access to the containing database and schema, along with compute access to execute the query.

### 2.3 Snowflake system-defined roles

Snowflake provides several built-in administrative roles.

| Role          | Responsibility                                                     |
| ------------- | ------------------------------------------------------------------ |
| ACCOUNTADMIN  | High-level account administration                                  |
| SECURITYADMIN | Roles, grants and access control                                   |
| USERADMIN     | User and role management                                           |
| SYSADMIN      | Creation and management of databases, warehouses and other objects |
| PUBLIC        | Baseline role automatically available to users and roles           |
| ORGADMIN      | Organization-level administration where applicable                 |

The simplified account-level administrative hierarchy is:

[data-warehouse-diagram:sf-security-admin-hierarchy]

The hierarchy is illustrative. PUBLIC is automatically available broadly; ORGADMIN is not a normal parent in this account-role hierarchy. Follow [access-control best practices](https://docs.snowflake.com/en/user-guide/security-access-control-considerations) and keep policy entitlement separate from operational administration.

#### Production best practices

Avoid using `ACCOUNTADMIN` for daily operations, application connections or ETL pipelines. Administrative privileges should be separated from business data privileges, and highly privileged access should require strong authentication.

Also, `ACCOUNTADMIN` is not an unrestricted database superuser that automatically bypasses every authorization check or data protection policy.

### 2.4 Future grants

Consider a schema containing 500 tables, with new tables created daily.

Manually granting permission whenever a table is created is operationally expensive.

Snowflake provides future grants.

```sql
GRANT SELECT ON ALL TABLES
IN SCHEMA FINANCE_DB.CURATED
TO ROLE FINANCE_ANALYST;
```

The preceding statement grants access to existing tables.

```sql
GRANT SELECT ON FUTURE TABLES
IN SCHEMA FINANCE_DB.CURATED
TO ROLE FINANCE_ANALYST;
```

This grants access automatically to subsequently created tables.

| Grant            | Existing objects | Future objects |
| ---------------- | ---------------- | -------------- |
| ON ALL TABLES    | Yes              | No             |
| ON FUTURE TABLES | No               | Yes            |
| Both             | Yes              | Yes            |

Future grants should be used carefully. If someone creates a table containing sensitive customer information in a broadly accessible schema, that table might immediately become accessible.

I would restrict future grants to schemas with clearly defined security boundaries.

### 2.5 Managed access schemas

In a regular schema, object owners generally have authority to manage permissions on their objects.

For enterprise governance, this can create decentralized and inconsistent access control.

A managed access schema centralizes grant management.

```sql
CREATE SCHEMA FINANCE_DB.GOVERNED
WITH MANAGED ACCESS;
```

Within a managed access schema, permission grants are controlled by the schema owner or a role holding `MANAGE GRANTS`, rather than individual table owners.

Managed access centralizes grants but does not itself add row filters, masking or classification. Decide the schema owner and MANAGE GRANTS scope explicitly before provisioning creators.

## 3. What are account roles and database roles?

Snowflake supports two principal role types for conventional enterprise RBAC.

### 3.1 Account roles

An account role can receive privileges across multiple databases and account-level resources.

Examples:

```text
DATA_ENGINEER
FINANCE_ANALYST
COMPLIANCE_OFFICER
TENANT_A_ANALYST
PLATFORM_ADMIN
```

An account role can receive privileges on:

- Databases and schemas.
- Tables and views across different databases.
- Warehouses.
- Other account-level resources.

Account roles can be assigned to users and activated within sessions.

```sql
CREATE ROLE FINANCE_ANALYST;

GRANT ROLE FINANCE_ANALYST TO USER ALICE;

USE ROLE FINANCE_ANALYST;
```

### 3.2 Database roles

Database roles are scoped to a particular database.

For example:

```text
FINANCE_DB.LOAN_READER
FINANCE_DB.LOAN_WRITER
FINANCE_DB.CUSTOMER_READER
RISK_DB.RISK_READER
```

They encapsulate access permissions for a particular data domain.

```sql
CREATE DATABASE ROLE FINANCE_DB.LOAN_READER;
```

Grant access to database objects:

```sql
GRANT USAGE ON DATABASE FINANCE_DB
TO DATABASE ROLE FINANCE_DB.LOAN_READER;

GRANT USAGE ON SCHEMA FINANCE_DB.CURATED
TO DATABASE ROLE FINANCE_DB.LOAN_READER;

GRANT SELECT ON TABLE FINANCE_DB.CURATED.LOANS
TO DATABASE ROLE FINANCE_DB.LOAN_READER;
```

Grant the database role to an account role:

```sql
GRANT DATABASE ROLE FINANCE_DB.LOAN_READER
TO ROLE FINANCE_ANALYST;
```

Assign the account role to the user:

```sql
GRANT ROLE FINANCE_ANALYST TO USER ALICE;
```

Database roles cannot be activated directly as session roles. Their permissions become available through the account roles that inherit them.

### 3.3 Account roles vs database roles

| Feature                   | Account role                    | Database role                        |
| ------------------------- | ------------------------------- | ------------------------------------ |
| Scope                     | Entire account                  | One database                         |
| Direct assignment to user | Supported                       | Not supported                        |
| Session activation        | Supported                       | Not supported                        |
| Warehouse privileges      | Supported                       | Not supported                        |
| Cross-database access     | Supported                       | Not directly                         |
| Primary purpose           | Business functions              | Data access encapsulation            |
| Role inheritance          | Supported                       | Supported within permitted hierarchy |
| Data sharing              | Consumer-side access management | Granular shared-data permissions     |

### 3.4 Why combine account and database roles?

Consider a company with finance, risk and customer databases.

The finance analyst role can inherit read access to both databases without requiring every underlying object privilege to be managed at the account-role level.

This architecture provides better modularity, domain ownership, permission reuse and scalability.

A common enterprise pattern is:

[data-warehouse-diagram:sf-security-role-modularity]

This is particularly useful in data mesh architectures, where individual teams own their respective data domains.

## 4. How does role inheritance work?

Role inheritance allows one role to inherit privileges from another role.

Suppose we have three roles:

```text
FINANCE_READER
FINANCE_WRITER
FINANCE_MANAGER
```

Create the hierarchy:

```sql
CREATE ROLE FINANCE_READER;
CREATE ROLE FINANCE_WRITER;
CREATE ROLE FINANCE_MANAGER;

GRANT ROLE FINANCE_READER
TO ROLE FINANCE_WRITER;

GRANT ROLE FINANCE_WRITER
TO ROLE FINANCE_MANAGER;
```

Grant individual permissions:

```sql
GRANT SELECT ON TABLE FINANCE_DB.CURATED.LOANS
TO ROLE FINANCE_READER;

GRANT INSERT, UPDATE
ON TABLE FINANCE_DB.CURATED.LOANS
TO ROLE FINANCE_WRITER;

GRANT DELETE ON TABLE FINANCE_DB.CURATED.LOANS
TO ROLE FINANCE_MANAGER;
```

Assuming the necessary database, schema and warehouse privileges are also granted, the effective permissions are:

[data-warehouse-diagram:sf-security-inheritance]

Privileges flow upward through the hierarchy.

A manager inherits writer and reader privileges. A reader does not inherit manager privileges.

Role ownership alone does not establish this inheritance relationship; the roles must be connected through role grants.

### 4.1 Primary roles and secondary roles

Snowflake sessions can have one active primary role and multiple active secondary roles.

```sql
USE ROLE FINANCE_ANALYST;

USE SECONDARY ROLES ALL;
```

Inspect the session:

```sql
SELECT
    CURRENT_USER(),
    CURRENT_ROLE(),
    CURRENT_SECONDARY_ROLES();
```

Disable secondary roles:

```sql
USE SECONDARY ROLES NONE;
```

Suppose a user has the following roles.

| Role             | Permission         |
| ---------------- | ------------------ |
| FINANCE_ANALYST  | Read loan data     |
| RISK_ANALYST     | Read risk data     |
| CUSTOMER_ANALYST | Read customer data |

[data-warehouse-diagram:sf-security-active-roles]

Active secondary and inherited roles can combine permissions. A tenant-facing identity should never be assigned another tenant's role unless that combined visibility is intended.

For most operations, Snowflake considers the combined privileges of the active roles and their inherited roles. Object creation is an important exception: authorization for creating objects is determined using the primary role hierarchy.

### 4.2 CURRENT_ROLE vs IS_ROLE_IN_SESSION

This is particularly important when implementing security policies.

```text
CURRENT_ROLE() = 'FINANCE_ANALYST'
```

This checks the current primary role name.

```text
IS_ROLE_IN_SESSION('FINANCE_ANALYST')
```

This checks whether the specified account role is available within the active role hierarchies.

| Scenario                                    | CURRENT_ROLE comparison | IS_ROLE_IN_SESSION |
| ------------------------------------------- | ----------------------- | ------------------ |
| Finance analyst is primary role             | TRUE                    | TRUE               |
| Manager inherits finance analyst            | FALSE                   | TRUE               |
| Finance analyst is an active secondary role | FALSE                   | TRUE               |
| Finance analyst is not active or inherited  | FALSE                   | FALSE              |

For database roles, Snowflake provides:

```text
IS_DATABASE_ROLE_IN_SESSION('FINANCE_DB.LOAN_READER')
```

Use hierarchy-aware functions when inherited/secondary roles should confer visibility, and CURRENT_ROLE when the primary role specifically matters. IS_ROLE_IN_SESSION has special shared-object behavior for consumers in other accounts, so these same-account examples are not an unchanged cross-account sharing policy. See [IS_ROLE_IN_SESSION](https://docs.snowflake.com/en/sql-reference/functions/is_role_in_session).

An important production consideration is that disabling secondary roles is not a permanent security boundary. A user may be able to reactivate other roles assigned to them. Therefore, role assignment itself must enforce least privilege.

## 5. What are masking policies in Snowflake?

Masking policies implement **dynamic column-level security**.

They allow Snowflake to return different representations of the same column depending on the user's authorization, role or other policy conditions.

The underlying stored data remains unchanged.

For example, consider a customer table.

| Customer ID | Name  | Email              | PAN number |
| ----------- | ----- | ------------------ | ---------- |
| 101         | Rahul | rahul@example.com | ABCDE1234F |
| 102         | Aman  | aman@example.com  | FGHIJ5678K |
| 103         | Priya | priya@example.com | KLMNO9012P |

Different users require different levels of visibility.

[data-warehouse-diagram:sf-security-masking-visibility]

The examples use synthetic identities and identifiers. A masking policy changes the query-visible representation, not the original stored value.

### 5.1 Creating a masking policy

First, create a governance schema.

```sql
CREATE SCHEMA IF NOT EXISTS FINANCE_DB.GOVERNANCE;
```

Create a role-based PAN masking policy.

```sql
CREATE MASKING POLICY
FINANCE_DB.GOVERNANCE.PAN_MASK
AS (val STRING)
RETURNS STRING ->
    CASE
        WHEN IS_ROLE_IN_SESSION('COMPLIANCE_OFFICER')
            THEN val
        ELSE 'XXXXXXXXXX'
    END;
```

Apply the policy to a column.

```sql
ALTER TABLE FINANCE_DB.CURATED.CUSTOMERS
MODIFY COLUMN PAN_NUMBER
SET MASKING POLICY FINANCE_DB.GOVERNANCE.PAN_MASK;
```

Now execute:

```sql
SELECT CUSTOMER_ID, PAN_NUMBER
FROM FINANCE_DB.CURATED.CUSTOMERS;
```

For a finance analyst:

| CUSTOMER_ID | PAN_NUMBER |
| ----------- | ---------- |
| 101         | XXXXXXXXXX |
| 102         | XXXXXXXXXX |

For an authorized compliance officer:

| CUSTOMER_ID | PAN_NUMBER |
| ----------- | ---------- |
| 101         | ABCDE1234F |
| 102         | FGHIJ5678K |

Both users query the same table.

There is no requirement to maintain separate physical copies for masked and unmasked data.

### 5.2 Partial masking

Suppose customer support employees need to recognize a customer's email address without seeing the complete value.

```sql
CREATE MASKING POLICY
FINANCE_DB.GOVERNANCE.EMAIL_MASK
AS (val STRING)
RETURNS STRING ->
    CASE
        WHEN IS_ROLE_IN_SESSION('COMPLIANCE_OFFICER') THEN val
        WHEN val IS NULL THEN NULL
        WHEN IS_ROLE_IN_SESSION('CUSTOMER_SUPPORT')
             AND REGEXP_LIKE(val, '^[^@[:space:]]+@[^@[:space:]]+$')
            THEN CONCAT(
                IFF(LENGTH(SPLIT_PART(val, '@', 1)) > 2,
                    LEFT(val, 2), ''),
                '***@',
                SPLIT_PART(val, '@', 2)
            )
        ELSE '********'
    END;
```

Apply it:

```sql
ALTER TABLE FINANCE_DB.CURATED.CUSTOMERS
MODIFY COLUMN EMAIL
SET MASKING POLICY FINANCE_DB.GOVERNANCE.EMAIL_MASK;
```

This partial-mask template treats malformed emails conservatively and avoids revealing the entire local part when it is two characters or shorter. Partial masking still discloses information; validate the chosen representation against the business privacy requirement.

### 5.3 Types of masking techniques

| Technique          | Original           | Masked             |
| ------------------ | ------------------ | ------------------ |
| Full masking       | 9876543210         | XXXXXXXXXX         |
| Partial masking    | 9876543210         | XXXXXX3210         |
| Nullification      | ABCDE1234F         | NULL               |
| Fixed substitution | Rahul              | REDACTED           |
| Hashing            | rahul@example.com | Deterministic hash |
| Tokenization       | 1234567890         | Surrogate token    |

Masking is not necessarily anonymization. Deterministic hashes, for example, can be vulnerable to guessing attacks when the input values come from a small, predictable domain.

For stronger privacy requirements, I would evaluate tokenization or appropriate cryptographic techniques.

### 5.4 How masking works internally

Snowflake incorporates masking logic into query processing. Masking is not simply a visual transformation performed in the UI after retrieving raw records.

Consequently, masking can also influence SQL operations involving the protected column, including filtering, joins and grouping.

### 5.5 Production considerations

- Masking policy input and output data types must be compatible.
- Default to masking unless access is explicitly authorized.
- Separate policy administration from ordinary table administration.
- Avoid granting unmasking privileges to general-purpose ETL roles.
- Test masking behavior in joins, aggregations and downstream transformations.
- Protect derived tables and exported datasets as well as source tables.
- Be aware that an authorized user who can see unmasked values might copy those values into another unprotected object.

Dynamic Data Masking requires Enterprise or higher. Policy return and input types must match the protected column contract. See [column-level security](https://docs.snowflake.com/en/user-guide/security-column-intro); do not assume visible output masking is a general anonymization or export-control solution.

## 6. What are row access policies?

Row access policies implement **row-level security (RLS)**.

While masking policies determine which representation of a column a user can see, row access policies determine whether a particular row is visible at all.

Consider the following loan table.

| LOAN_ID | TENANT_ID | AMOUNT    |
| ------- | --------- | --------- |
| 1001    | TENANT_A  | ₹5,00,000 |
| 1002    | TENANT_B  | ₹8,00,000 |
| 1003    | TENANT_A  | ₹3,00,000 |
| 1004    | TENANT_C  | ₹7,00,000 |
| 1005    | TENANT_B  | ₹9,00,000 |

When Tenant A queries the table, only Tenant A records should be returned.

The application should not be responsible for adding the security filter manually to every SQL query.

### 6.1 Creating a simple row access policy

```sql
CREATE ROW ACCESS POLICY
FINANCE_DB.GOVERNANCE.TENANT_ACCESS_POLICY
AS (tenant STRING)
RETURNS BOOLEAN ->
    IS_ROLE_IN_SESSION('GLOBAL_AUDITOR')
    OR (
        IS_ROLE_IN_SESSION('TENANT_A_ANALYST')
        AND tenant = 'TENANT_A'
    )
    OR (
        IS_ROLE_IN_SESSION('TENANT_B_ANALYST')
        AND tenant = 'TENANT_B'
    );
```

Attach the policy to the table:

```sql
ALTER TABLE FINANCE_DB.CURATED.LOANS
ADD ROW ACCESS POLICY
FINANCE_DB.GOVERNANCE.TENANT_ACCESS_POLICY
ON (TENANT_ID);
```

Now the following query:

```sql
SELECT *
FROM FINANCE_DB.CURATED.LOANS;
```

Automatically returns only authorized records.

### 6.2 Worked row access example

[data-warehouse-diagram:sf-security-row-results]

An identity with table-level SELECT but no matching row entitlement sees no rows; without SELECT it receives an authorization error instead. The revised simple policy combines authorized tenant roles with OR, so activating both Tenant A and Tenant B roles yields their union. CASE with one branch per role would stop at the first matching role.

### 6.3 Mapping-table-based row access policies

Hardcoding tenant names and roles is manageable for five tenants, but impractical for thousands of tenants.

[data-warehouse-diagram:sf-security-entitlement-lookup]

Use a controlled entitlement mapping table. Its writers can change data visibility, so role assignment and mapping changes both need trusted authorization and auditing.

```sql
CREATE TABLE FINANCE_DB.GOVERNANCE.TENANT_ROLE_MAP (
    ROLE_NAME STRING NOT NULL,
    TENANT_ID STRING NOT NULL,
    IS_ACTIVE BOOLEAN DEFAULT TRUE
);
```

Insert authorized mappings.

```sql
INSERT INTO FINANCE_DB.GOVERNANCE.TENANT_ROLE_MAP
VALUES
    ('TENANT_A_ANALYST', 'TENANT_A', TRUE),
    ('TENANT_B_ANALYST', 'TENANT_B', TRUE),
    ('TENANT_C_ANALYST', 'TENANT_C', TRUE),
    ('REGIONAL_MANAGER', 'TENANT_A', TRUE),
    ('REGIONAL_MANAGER', 'TENANT_B', TRUE);
```

The mapping table looks like this:

| ROLE_NAME        | TENANT_ID | IS_ACTIVE |
| ---------------- | --------- | --------- |
| TENANT_A_ANALYST | TENANT_A  | TRUE      |
| TENANT_B_ANALYST | TENANT_B  | TRUE      |
| TENANT_C_ANALYST | TENANT_C  | TRUE      |
| REGIONAL_MANAGER | TENANT_A  | TRUE      |
| REGIONAL_MANAGER | TENANT_B  | TRUE      |

Define a reusable policy.

```sql
CREATE ROW ACCESS POLICY
FINANCE_DB.GOVERNANCE.DYNAMIC_TENANT_POLICY
AS (row_tenant STRING)
RETURNS BOOLEAN ->
    IS_ROLE_IN_SESSION('GLOBAL_AUDITOR')

    OR EXISTS (
        SELECT 1
        FROM FINANCE_DB.GOVERNANCE.TENANT_ROLE_MAP m
        WHERE m.TENANT_ID = row_tenant
          AND m.IS_ACTIVE = TRUE
          AND IS_ROLE_IN_SESSION(m.ROLE_NAME)
    );
```

For a new protected table, attach the policy using:

```sql
ALTER TABLE FINANCE_DB.CURATED.TRANSACTIONS
ADD ROW ACCESS POLICY
FINANCE_DB.GOVERNANCE.DYNAMIC_TENANT_POLICY
ON (TENANT_ID);
```

For the loan table that already has a row access policy, replace the association atomically:

```sql
ALTER TABLE FINANCE_DB.CURATED.LOANS
DROP ROW ACCESS POLICY
    FINANCE_DB.GOVERNANCE.TENANT_ACCESS_POLICY,
ADD ROW ACCESS POLICY
    FINANCE_DB.GOVERNANCE.DYNAMIC_TENANT_POLICY
    ON (TENANT_ID);
```

Now onboarding a new tenant requires updating entitlement records and assigning appropriate roles rather than rewriting the security policy.

```sql
INSERT INTO FINANCE_DB.GOVERNANCE.TENANT_ROLE_MAP
VALUES ('TENANT_D_ANALYST', 'TENANT_D', TRUE);
```

Revoking a tenant entitlement is equally straightforward.

```sql
UPDATE FINANCE_DB.GOVERNANCE.TENANT_ROLE_MAP
SET IS_ACTIVE = FALSE
WHERE ROLE_NAME = 'TENANT_D_ANALYST'
  AND TENANT_ID = 'TENANT_D';
```

The policy owner needs the mapping-table privileges; consumers need not read the entitlement table directly. Prefer mapping tables in the protected database, especially for database-role-aware policies. Avoid recursive policy dependencies and test revocation behavior. See [row-access policy usage](https://docs.snowflake.com/en/user-guide/security-row-using).

### 6.4 How row access policies work internally

When a protected table is queried, Snowflake conceptually introduces a secure filtering layer during query execution.

[data-warehouse-diagram:sf-security-row-filter]

For example:

```sql
SELECT SUM(AMOUNT)
FROM FINANCE_DB.CURATED.LOANS;
```

A Tenant A user gets the sum of Tenant A loans, not the sum of all tenants' loans.

The security policy applies even when the user does not explicitly include a `WHERE TENANT_ID` condition.

### 6.5 Do row access policies prevent unauthorized writes?

Not completely.

This is an important interview question.

Row access policies affect row visibility and the rows selected by operations such as `UPDATE`, `DELETE` and `MERGE`. However, they are not general-purpose write-validation constraints.

For example, they do not automatically prevent a user with `INSERT` privileges from inserting records belonging to another tenant.

Therefore, I would implement separate write controls through:

- Restricted DML privileges.
- Controlled stored procedures.
- Tenant-aware ingestion pipelines.
- Validation of tenant identity before writing.
- Auditing and data quality checks.
- Prohibiting tenants from directly modifying shared production tables.

### 6.6 Performance considerations

A row access policy introduces additional query processing.

A simple role-based condition is generally less complex than a policy involving multiple mapping-table lookups and nested subqueries.

For large production workloads, I would keep mapping tables compact, avoid unnecessarily complex expressions, protect entitlement tables from unauthorized changes, and benchmark the policy against representative workloads.

Where applicable, Snowflake memoizable functions may help optimize repeated policy lookups.

Row access policies require Enterprise Edition or higher.

## 7. Masking policies vs row access policies

These two mechanisms solve different security problems and are frequently implemented together.

[data-warehouse-diagram:sf-security-row-column-stack]

| Feature                | Masking policy              | Row access policy       |
| ---------------------- | --------------------------- | ----------------------- |
| Security level         | Column                      | Row                     |
| Return type            | Compatible column data type | BOOLEAN                 |
| Hides complete records | No                          | Yes                     |
| Hides sensitive values | Yes                         | Not directly            |
| Modifies stored data   | No                          | No                      |
| Evaluated dynamically  | Yes                         | Yes                     |
| Typical use case       | PII protection              | Tenant isolation        |
| Example                | Mask PAN number             | Restrict tenant records |

When both policies apply to an object, Snowflake evaluates row access policies before masking policies. A column used in the row access policy signature cannot simultaneously be used in a masking policy signature on that object.

## 8. How do secure views differ from regular views?

A view is a logical abstraction over one or more underlying tables.

Regular views simplify complex queries and encapsulate business logic.

Secure views are specifically designed to provide stronger protection when exposing sensitive datasets.

### 8.1 Regular view

```sql
CREATE VIEW FINANCE_DB.CURATED.LOAN_SUMMARY AS
SELECT
    TENANT_ID,
    COUNT(*) AS TOTAL_LOANS,
    SUM(AMOUNT) AS TOTAL_AMOUNT
FROM FINANCE_DB.CURATED.LOANS
GROUP BY TENANT_ID;
```

A regular view can restrict the columns or rows exposed to a consumer. However, its definition may be visible through metadata interfaces, and certain optimizer transformations can create opportunities to infer information that the view was intended to conceal.

### 8.2 Secure view

```sql
CREATE SECURE VIEW
FINANCE_DB.CURATED.CUSTOMER_LOAN_VIEW AS
SELECT
    LOAN_ID,
    TENANT_ID,
    AMOUNT
FROM FINANCE_DB.CURATED.LOANS;
```

Grant access:

```sql
GRANT SELECT ON VIEW
FINANCE_DB.CURATED.CUSTOMER_LOAN_VIEW
TO ROLE TENANT_A_ANALYST;
```

The underlying row access policy governs rows returned through the view. Grant the view plus required database/schema/compute access; withhold base-table SELECT from tenant consumers when the view is the approved interface. Validate view-owner privileges and all alternate access paths.

### 8.3 Architecture

[data-warehouse-diagram:sf-security-secure-view]

### 8.4 Secure view vs regular view

| Feature                      | Regular view                         | Secure view                          |
| ---------------------------- | ------------------------------------ | ------------------------------------ |
| Physically stores results    | No                                   | No                                   |
| Definition visibility        | Broader metadata visibility          | Restricted                           |
| Query optimizer flexibility  | Greater                              | Certain optimizations restricted     |
| Protection against inference | Limited                              | Stronger                             |
| Performance                  | Potentially faster                   | Potential performance overhead       |
| Sensitive data exposure      | Requires careful design              | Preferred privacy-oriented interface |
| Secure Data Sharing          | Regular views not directly shareable | Supported                            |

Secure views restrict certain optimizer transformations and definition exposure. Privileged metadata and monitoring roles still require governance, and secure does not automatically add tenant filtering or PII masking. See [secure views](https://docs.snowflake.com/en/user-guide/views-secure).

### 8.5 Does a secure view automatically implement security?

No.

For example:

```sql
CREATE SECURE VIEW ALL_CUSTOMERS AS
SELECT *
FROM CUSTOMERS;
```

If the source table does not have data protection policies, granting access to this view may expose every row and column.

A secure view does not automatically mask PII or implement tenant filtering.

You still need appropriate view logic, RBAC, row access policies and masking policies.

### 8.6 When would I use secure views?

I would use them when exposing sensitive financial data, customer-specific datasets, data products intended for external consumers, or cross-account data shares.

For ordinary internal transformation logic where privacy is not the purpose of the view, I would generally prefer regular views to preserve optimizer flexibility.

## 9. What are object tags in Snowflake?

Object tags are metadata attributes used to classify, organize and govern Snowflake resources.

A tag is a schema-level object that can be associated with supported Snowflake objects using string values.

For example:

| Object              | Tag                 | Value         |
| ------------------- | ------------------- | ------------- |
| CUSTOMER.EMAIL      | DATA_CLASSIFICATION | PII           |
| CUSTOMER.PAN_NUMBER | DATA_CLASSIFICATION | RESTRICTED    |
| LOANS table         | DATA_DOMAIN         | FINANCE       |
| ANALYTICS_WH        | COST_CENTER         | CC_FINANCE    |
| PAYMENTS table      | DATA_OWNER          | PAYMENTS_TEAM |
| FINANCE_DB          | ENVIRONMENT         | PRODUCTION    |

Tags help establish a centralized governance taxonomy.

### 9.1 Creating object tags

```sql
CREATE TAG FINANCE_DB.GOVERNANCE.DATA_CLASSIFICATION
ALLOWED_VALUES
    'PUBLIC',
    'INTERNAL',
    'CONFIDENTIAL',
    'RESTRICTED',
    'PII';
```

Create a data domain tag.

```sql
CREATE TAG FINANCE_DB.GOVERNANCE.DATA_DOMAIN
ALLOWED_VALUES
    'FINANCE',
    'CUSTOMER',
    'RISK',
    'OPERATIONS';
```

### 9.2 Applying tags to tables

```sql
ALTER TABLE FINANCE_DB.CURATED.LOANS
SET TAG
FINANCE_DB.GOVERNANCE.DATA_DOMAIN = 'FINANCE';
```

### 9.3 Applying tags to columns

```sql
ALTER TABLE FINANCE_DB.CURATED.CUSTOMERS
MODIFY COLUMN EMAIL
SET TAG
FINANCE_DB.GOVERNANCE.DATA_CLASSIFICATION = 'PII';
```

```sql
ALTER TABLE FINANCE_DB.CURATED.CUSTOMERS
MODIFY COLUMN PAN_NUMBER
SET TAG
FINANCE_DB.GOVERNANCE.DATA_CLASSIFICATION = 'RESTRICTED';
```

### 9.4 Querying tag metadata

```sql
SELECT
    OBJECT_DATABASE,
    OBJECT_SCHEMA,
    OBJECT_NAME,
    COLUMN_NAME,
    TAG_NAME,
    TAG_VALUE
FROM SNOWFLAKE.ACCOUNT_USAGE.TAG_REFERENCES
WHERE TAG_DATABASE = 'FINANCE_DB'
  AND TAG_SCHEMA = 'GOVERNANCE'
  AND TAG_NAME = 'DATA_CLASSIFICATION'
  AND OBJECT_DELETED IS NULL;
```

A governance team can use this metadata to identify where sensitive information is stored.

### 9.5 Tag inheritance

Tags can be inherited through the securable object hierarchy where supported.

For example:

[data-warehouse-diagram:sf-security-tag-inheritance]

Hierarchy inheritance and supported data-dependency propagation have different scopes and precedence. Verify effective tags on the final object rather than assuming every transformation copies the intended classification.

Snowflake also supports automatic tag propagation in applicable data dependency and movement scenarios. Inheritance and propagation are related but distinct features: inheritance follows the object hierarchy, while propagation can follow data relationships.

### 9.6 Tag-based masking policies

This is one of the most useful enterprise governance features.

Suppose an organization has:

- 5,000 tables.
- 80,000 columns.
- 12,000 sensitive columns.

Manually attaching individual masking policies to all sensitive columns is difficult.

Instead, we can associate a masking policy with a tag.

Create a dedicated protection tag.

```sql
CREATE TAG FINANCE_DB.GOVERNANCE.SENSITIVE_STRING
ALLOWED_VALUES 'YES';
```

Create a reusable string masking policy.

```sql
CREATE MASKING POLICY
FINANCE_DB.GOVERNANCE.STRING_PII_MASK
AS (val STRING)
RETURNS STRING ->
    CASE
        WHEN IS_ROLE_IN_SESSION('PII_AUTHORIZED')
            THEN val
        ELSE 'REDACTED'
    END;
```

Associate the policy with the tag.

```sql
ALTER TAG FINANCE_DB.GOVERNANCE.SENSITIVE_STRING
SET MASKING POLICY
FINANCE_DB.GOVERNANCE.STRING_PII_MASK;
```

Apply the tag to a previously unprotected string column.

```sql
ALTER TABLE FINANCE_DB.CURATED.CUSTOMERS
MODIFY COLUMN PHONE_NUMBER
SET TAG
FINANCE_DB.GOVERNANCE.SENSITIVE_STRING = 'YES';
```

[data-warehouse-diagram:sf-security-tag-mask]

The compatible string column is now covered through its protection tag. A metadata-only classification tag does not itself enforce masking.

This approach separates data classification from policy enforcement.

A direct column-level masking policy takes precedence over a tag-based masking policy, so overlapping policy configurations must be reviewed carefully.

Tag-based masking requires Enterprise or higher. Validate data-type compatibility, direct-policy precedence and conflicting tag policies using [tag-based masking guidance](https://docs.snowflake.com/en/user-guide/tag-based-masking-policies).

### 9.7 Do tags automatically restrict access?

No. An ordinary metadata tag does not automatically restrict access.

For example:

```text
DATA_CLASSIFICATION = RESTRICTED
```

This identifies the sensitivity of an object, but protection requires a corresponding security mechanism, such as a tag-based masking policy.

This distinction is important:

**Classification identifies sensitive data. Policies enforce protection.**

### 9.8 Enterprise use cases for object tags

| Use case                   | Example                          |
| -------------------------- | -------------------------------- |
| Data classification        | PII, confidential, restricted    |
| Cost allocation            | Business unit, cost center       |
| Regulatory governance      | GDPR-related data classification |
| Data ownership             | Finance team, risk team          |
| Lifecycle management       | Retention category               |
| Environment classification | DEV, QA, PROD                    |
| Automated security         | Tag-based masking                |
| Data discovery             | Identify sensitive datasets      |

Tags representing retention requirements or regulatory classifications should be connected to actual governance processes. Merely assigning a `RETENTION = 7_YEARS` tag does not automatically enforce seven-year retention.

## 10. How would you implement tenant-specific access control?

Consider a SaaS lending platform serving 1,000 financial institutions.

The platform stores:

- Customer records.
- Loan applications.
- Loan balances.
- Repayment transactions.
- Delinquency records.
- Payment schedules.
- Financial statements.
- Customer PII.

The primary requirement is that one financial institution must never access another institution's data without explicit authorization.

### 10.1 Multi-tenant architecture options

The following options have different logical isolation and operational trade-offs. Separate accounts add an administrative boundary; schemas/databases alone do not imply separate physical infrastructure.

| Factor                 | Shared tables        | Separate schemas       | Separate databases           |
| ---------------------- | -------------------- | ---------------------- | ---------------------------- |
| Logical isolation      | Policy-based         | Schema boundary        | Database boundary            |
| Operational complexity | Lower                | Medium                 | Higher                       |
| Onboarding             | Simple               | Moderate               | More provisioning            |
| Cross-tenant analytics | Easy when authorized | More complex           | More complex                 |
| Schema migrations      | Centralized          | Repeated per schema    | Repeated per database        |
| Cost management        | Shared               | Flexible               | Flexible                     |
| Best suited for        | Large tenant counts  | Moderate tenant counts | Stronger logical segregation |

A fourth option is separate Snowflake accounts per tenant, which provides an additional administrative boundary but requires more operational management.

Separate databases or schemas within one account are logical security boundaries, not necessarily physically isolated infrastructure.

For a platform with 1,000 tenants sharing a common data model, I would generally start with shared tables and centrally enforced row access policies, subject to contractual and regulatory isolation requirements.

### 10.2 Proposed production architecture

[data-warehouse-diagram:sf-security-tenant-architecture]

### 10.3 Step 1: Include tenant identity in every shared business table

```sql
CREATE TABLE SAAS_DB.CURATED.LOANS (
    TENANT_ID       STRING NOT NULL,
    LOAN_ID         STRING NOT NULL,
    CUSTOMER_ID     STRING NOT NULL,
    LOAN_AMOUNT     NUMBER(18,2),
    OUTSTANDING     NUMBER(18,2),
    LOAN_STATUS     STRING,
    CREATED_AT      TIMESTAMP_NTZ
);
```

Every tenant-scoped fact and dimension table should carry a reliable tenant identifier.

This is particularly important when identifiers are unique only within a tenant.

For example:

| TENANT_ID | LOAN_ID |
| --------- | ------- |
| TENANT_A  | L1001   |
| TENANT_B  | L1001   |

The logical business key is:

```text
(TENANT_ID, LOAN_ID)
```

Not just LOAN_ID. Standard-table PRIMARY KEY and UNIQUE declarations are generally informational; maintain and reconcile the intended composite-key uniqueness in ingestion and data-quality controls.

Joins must respect that boundary.

```sql
SELECT *
FROM SAAS_DB.CURATED.LOANS l
JOIN SAAS_DB.CURATED.PAYMENTS p
    ON l.TENANT_ID = p.TENANT_ID
   AND l.LOAN_ID = p.LOAN_ID;
```

Otherwise, identical loan identifiers across tenants can cause incorrect associations and potentially expose data during privileged transformations.

### 10.4 Step 2: Create separate functional roles

```sql
CREATE ROLE TENANT_A_READER;
CREATE ROLE TENANT_B_READER;
CREATE ROLE GLOBAL_AUDITOR;
CREATE ROLE SAAS_ETL_ROLE;
CREATE ROLE SAAS_POLICY_ADMIN;
```

Separate responsibilities as follows:

| Role              | Responsibility                           |
| ----------------- | ---------------------------------------- |
| TENANT_A_READER   | Read Tenant A data                       |
| TENANT_B_READER   | Read Tenant B data                       |
| GLOBAL_AUDITOR    | Authorized cross-tenant auditing         |
| SAAS_ETL_ROLE     | Controlled ingestion and transformations |
| SAAS_POLICY_ADMIN | Maintain security policies               |

Avoid granting sensitive data access simply because a role performs administration.

### 10.5 Step 3: Create the database access role

```sql
CREATE DATABASE ROLE SAAS_DB.LOAN_READER;

GRANT USAGE ON DATABASE SAAS_DB
TO DATABASE ROLE SAAS_DB.LOAN_READER;

GRANT USAGE ON SCHEMA SAAS_DB.CURATED
TO DATABASE ROLE SAAS_DB.LOAN_READER;
```

Create a reusable secure view:

```sql
CREATE SECURE VIEW
SAAS_DB.CURATED.TENANT_LOANS AS
SELECT
    TENANT_ID,
    LOAN_ID,
    CUSTOMER_ID,
    LOAN_AMOUNT,
    OUTSTANDING,
    LOAN_STATUS
FROM SAAS_DB.CURATED.LOANS;
```

Prepare the secure-view SELECT, database-role membership and warehouse grants, but publish the tenant-facing interface only after its row policy is attached and validated. The grant statements appear after the policy attachment below.

### 10.6 Step 4: Configure the entitlement table

Provision SAAS_DB.GOVERNANCE first and grant the eventual policy owner the required SELECT on this mapping table. Creating SAAS_POLICY_ADMIN alone does not grant policy ownership, APPLY rights or mapping-table access. Tenant roles must not be able to modify entitlements or remove policies.

```sql
CREATE TABLE SAAS_DB.GOVERNANCE.TENANT_ENTITLEMENTS (
    ROLE_NAME STRING NOT NULL,
    TENANT_ID STRING NOT NULL,
    IS_ACTIVE BOOLEAN DEFAULT TRUE
);
```

```sql
INSERT INTO SAAS_DB.GOVERNANCE.TENANT_ENTITLEMENTS
VALUES
    ('TENANT_A_READER', 'TENANT_A', TRUE),
    ('TENANT_B_READER', 'TENANT_B', TRUE);
```

### 10.7 Step 5: Implement the dynamic row access policy

```sql
CREATE ROW ACCESS POLICY
SAAS_DB.GOVERNANCE.TENANT_RAP
AS (row_tenant STRING)
RETURNS BOOLEAN ->
    IS_ROLE_IN_SESSION('GLOBAL_AUDITOR')

    OR IS_ROLE_IN_SESSION('SAAS_ETL_ROLE')

    OR EXISTS (
        SELECT 1
        FROM SAAS_DB.GOVERNANCE.TENANT_ENTITLEMENTS e
        WHERE e.TENANT_ID = row_tenant
          AND e.IS_ACTIVE = TRUE
          AND IS_ROLE_IN_SESSION(e.ROLE_NAME)
    );
```

Attach it to the base table:

```sql
ALTER TABLE SAAS_DB.CURATED.LOANS
ADD ROW ACCESS POLICY
SAAS_DB.GOVERNANCE.TENANT_RAP
ON (TENANT_ID);
```

After validating the policy with deployment test identities, publish the authorized interface:

```sql
GRANT SELECT ON VIEW SAAS_DB.CURATED.TENANT_LOANS
TO DATABASE ROLE SAAS_DB.LOAN_READER;
```

```sql
GRANT DATABASE ROLE SAAS_DB.LOAN_READER
TO ROLE TENANT_A_READER;

GRANT DATABASE ROLE SAAS_DB.LOAN_READER
TO ROLE TENANT_B_READER;
```

```sql
GRANT USAGE ON WAREHOUSE TENANT_QUERY_WH
TO ROLE TENANT_A_READER;

GRANT USAGE ON WAREHOUSE TENANT_QUERY_WH
TO ROLE TENANT_B_READER;
```

The ETL and auditor exceptions are intentional cross-tenant access grants in this example. These roles must be tightly controlled and should never be inherited by ordinary tenant-facing roles.

### 10.8 Step 6: Implement user assignments

```sql
GRANT ROLE TENANT_A_READER
TO USER TENANT_A_USER;

GRANT ROLE TENANT_B_READER
TO USER TENANT_B_USER;
```

Then execute queries through tenant-scoped identities.

```sql
USE ROLE TENANT_A_READER;
USE SECONDARY ROLES NONE;
USE WAREHOUSE TENANT_QUERY_WH;

SELECT *
FROM SAAS_DB.CURATED.TENANT_LOANS;
```

Even if the user submits:

```sql
SELECT *
FROM SAAS_DB.CURATED.TENANT_LOANS
WHERE TENANT_ID = 'TENANT_B';
```

The result should contain zero rows, provided the user has no other active roles authorizing Tenant B access.

### 10.9 Step 7: Apply masking policies

The tenant may be authorized to see its own customers but not necessarily every customer's sensitive information.

For example:

| Role              | Own tenant rows | Other tenant rows | PII                                 |
| ----------------- | --------------- | ----------------- | ----------------------------------- |
| Tenant analyst    | Yes             | No                | Masked                              |
| Tenant support    | Yes             | No                | Partially masked                    |
| Tenant compliance | Yes             | No                | Authorized                          |
| Global auditor    | Yes             | Yes               | Masked unless separately authorized |
| ETL service       | As required     | As required       | Only when processing requires it    |

This design separates tenant isolation from PII authorization.

A global auditor does not automatically need unmasked PII.

### 10.10 Step 8: Test security boundaries

Security testing should be treated as a mandatory deployment step.

#### Multi-tenant security test cases

| Test | Expected result |
| --- | --- |
| Tenant A queries its records | Only entitled Tenant A rows |
| Tenant A filters for Tenant B | Zero rows unless another authorized active role deliberately permits B |
| Identity without row entitlements | Error without SELECT; zero rows with SELECT but no policy match |
| Tenant A reads the raw base table | Permission denied under this view-only grant model |
| Tenant analyst reads PII | Masked representation |
| Tenant compliance reads its authorized PII | Unmasked only with the separate PII entitlement |
| Parent role inherits a tenant role | Intended inherited visibility |
| Secondary roles are activated | Only explicitly authorized union; no unintended tenant assignments |
| Tenant attempts INSERT or UPDATE | Denied under the read-only grant model |
| Mapping entitlement is revoked | Subsequent authorized evaluations no longer include that mapping |
| New sensitive column is introduced | Required masking and exposure review |
| Data is cloned or exported | Validate destination policies, grants, dependencies and export controls |

### 10.11 Handling application-level tenant identity

One of the biggest production mistakes is connecting every tenant to Snowflake through a single powerful service account.

For example:

[data-warehouse-diagram:sf-security-identity-boundary]

If this service identity can access every tenant, Snowflake may not know which end user initiated a query.

The application then becomes the primary tenant security boundary.

A safer design is:

Prefer a verified tenant-scoped identity or role on each connection, with controlled role grants and connection-pool state.

Where a shared application service is unavoidable, use a trusted authorization layer, restrict role activation, isolate connection-pool sessions, validate tenant identity and prevent arbitrary user-supplied SQL from executing with broad privileges.

Never trust a tenant identifier merely because it was supplied in an HTTP request, SQL session variable or LLM-generated query.

The tenant identifier should be derived from authenticated identity and verified authorization.

These controls also apply to text-to-SQL: generated SQL must execute under verified least-privilege identity and trusted entitlements. A query tag, HTTP field or client-editable session variable is not proof of tenant authorization.

## 11. How would you implement enterprise-wide governance?

RBAC, masking and row access policies address data authorization, but a complete governance architecture also requires authentication, auditing, classification and operational controls.

### 11.1 Authentication and identity management

| Identity type      | Preferred approach                                     |
| ------------------ | ------------------------------------------------------ |
| Human users        | SSO and MFA                                            |
| ETL pipelines      | Key-pair authentication or supported workload identity |
| BI applications    | OAuth or an appropriately scoped service identity      |
| Automated services | Dedicated non-human identities                         |
| Administrators     | Strong MFA and restricted administrative roles         |

Integrate with an identity provider such as Microsoft Entra ID or Okta.

Use SCIM where supported to automate user provisioning, role assignments and user deprovisioning.

Automated deprovisioning reduces stale access, but verify role removal, active sessions/tokens, service-account ownership and the actual identity-provider lifecycle rather than assuming provisioning integration alone completes offboarding.

### 11.2 Network security

Use network security controls to restrict where connections can originate.

For example:

```sql
CREATE NETWORK RULE FINANCE_DB.GOVERNANCE.CORPORATE_NETWORK
MODE = INGRESS
TYPE = IPV4
VALUE_LIST = ('203.0.113.0/24');
```

```sql
CREATE NETWORK POLICY CORPORATE_NETWORK_POLICY
ALLOWED_NETWORK_RULE_LIST = (
    'FINANCE_DB.GOVERNANCE.CORPORATE_NETWORK'
);
```

203.0.113.0/24 is a documentation-only example, not an approved corporate range. The SQL creates a rule and a policy but does not activate it for an account/user; plan and test the chosen association with an independent recovery path.

For sensitive financial workloads, I would evaluate private connectivity through AWS PrivateLink, Azure Private Link or Google Cloud Private Service Connect, depending on the deployment.

Network policies should be tested with a recovery access path before being activated at account level to avoid accidentally locking out administrators.

### 11.3 Encryption

Snowflake provides encryption for stored data and data in transit.

For advanced compliance requirements, evaluate customer-managed key capabilities, including Tri-Secret Secure where supported and applicable.

Also manage encryption and credentials for external stages, external storage, connectors and data exports.

Encryption does not replace authorization: an authorized SQL query can still retrieve decrypted data if the role has access.

### 11.4 Data classification

The governance workflow should identify sensitive information automatically where possible.

[data-warehouse-diagram:sf-security-classification]

Typical sensitive categories include personal identifiers, payment details, financial account numbers, government-issued identifiers and employee information.

Snowflake provides native classification and governance capabilities that can be combined with object tags and data protection policies.

## 12. How would you audit access to sensitive data?

Snowflake provides system metadata and monitoring views that can be used to investigate who accessed which objects, when they accessed them and which queries were executed.

### 12.1 Query History

```sql
SELECT
    QUERY_ID,
    USER_NAME,
    ROLE_NAME,
    QUERY_TEXT,
    START_TIME,
    EXECUTION_STATUS
FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
WHERE START_TIME >= DATEADD(
    'day', -7, CURRENT_TIMESTAMP()
)
ORDER BY START_TIME DESC;
```

[data-warehouse-diagram:sf-security-audit]

Combine query context, data-access history, grants and identity/network signals. Metadata can contain sensitive SQL literals, so audit visibility and exported logs need their own access controls.

### 12.2 Access History

```sql
SELECT
    QUERY_ID,
    USER_NAME,
    QUERY_START_TIME,
    DIRECT_OBJECTS_ACCESSED,
    BASE_OBJECTS_ACCESSED,
    OBJECTS_MODIFIED,
    POLICIES_REFERENCED
FROM SNOWFLAKE.ACCOUNT_USAGE.ACCESS_HISTORY
WHERE QUERY_START_TIME >= DATEADD(
    'day', -7, CURRENT_TIMESTAMP()
)
ORDER BY QUERY_START_TIME DESC;
```

ACCESS_HISTORY records object/column dependencies, modifications and referenced policies within its supported scope. It is not a row-by-row record of every value returned to every client. Join QUERY_HISTORY by query ID for role and SQL context, and track object IDs through renames. See [Access History](https://docs.snowflake.com/en/user-guide/access-history).

### 12.3 Identify users accessing a sensitive table

```sql
SELECT
    a.USER_NAME,
    a.QUERY_ID,
    a.QUERY_START_TIME,
    obj.VALUE:objectName::STRING AS OBJECT_NAME
FROM SNOWFLAKE.ACCOUNT_USAGE.ACCESS_HISTORY a,
LATERAL FLATTEN(
    INPUT => a.BASE_OBJECTS_ACCESSED
) obj
WHERE obj.VALUE:objectName::STRING =
    'FINANCE_DB.CURATED.CUSTOMERS'
AND a.QUERY_START_TIME >= DATEADD(
    'day', -7, CURRENT_TIMESTAMP()
);
```

This can help answer questions such as:

- Who queried customer records?
- Which underlying objects were accessed through views?
- Which roles executed sensitive queries?
- Which policies were involved?
- Which users modified governed datasets?

### 12.4 Audit role grants

```sql
SHOW GRANTS TO ROLE FINANCE_ANALYST;
```

```sql
SHOW GRANTS OF ROLE FINANCE_ANALYST;
```

```sql
SHOW GRANTS TO USER ALICE;
```

For historical and centralized analysis:

```sql
SELECT *
FROM SNOWFLAKE.ACCOUNT_USAGE.GRANTS_TO_ROLES
WHERE DELETED_ON IS NULL;
```

I would regularly audit privilege expansion, unused roles, broad future grants and administrative access.

### 12.5 Automated security monitoring

Integrate Snowflake monitoring with a centralized security platform such as Splunk or another SIEM.

| Security event                    | Monitoring action                    |
| --------------------------------- | ------------------------------------ |
| Repeated failed logins            | Authentication alert                 |
| Unexpected ACCOUNTADMIN usage     | Privileged-access alert              |
| Sensitive policy removal          | Configuration-change alert           |
| Broad access grants               | Privilege escalation review          |
| Large data exports                | Potential exfiltration investigation |
| Unauthorized entitlement changes  | Critical tenant-security alert       |
| New unprotected sensitive columns | Governance violation alert           |

Account Usage views have reporting latency, so they should not be treated as instantaneous security event streams. Real-time security requirements may need complementary identity-provider, network and application telemetry.

Access History also requires Enterprise Edition or higher.

## 13. Production implementation challenges and trade-offs

### 13.1 Role explosion

Suppose we create individual roles for every combination of tenant, department, data type and permission level.

For example:

| Parameter              | Count  |
| ---------------------- | ------ |
| Tenants                | 1,000  |
| Departments            | 5      |
| Permission levels      | 3      |
| Potential combinations | 15,000 |

This can become difficult to maintain.

A better approach combines reusable database access roles, functional account roles and entitlement mapping tables.

For very large tenant populations, user-level or trusted identity-attribute-based entitlement mappings may be more scalable than creating every possible tenant-permission role combination.

### 13.2 Policy performance

Security policies may increase query execution overhead.

The overhead depends on factors such as mapping-table complexity, protected dataset size, query structure and policy expressions.

I would benchmark using realistic data volumes and identical warehouse sizes, compare Query Profiles, and measure execution time, bytes scanned and compute consumption.

### 13.3 Data duplication and security bypass

A privileged ETL process might read protected data and write the raw values into a different table.

```sql
CREATE TABLE CUSTOMER_EXPORT AS
SELECT *
FROM CUSTOMERS;
```

[data-warehouse-diagram:sf-security-derived-data]

Govern the destination and export path independently. A privileged user's authorized unmasked read can become unprotected copied data unless the new object and access path are controlled.

Do not assume every operation that creates a derived dataset automatically reproduces all source security policies.

This applies to CTAS, pipelines, exports, replication and external processing.

### 13.4 Data leakage through joins

Consider the incorrect join:

```sql
SELECT *
FROM CUSTOMERS c
JOIN LOANS l
    ON c.CUSTOMER_ID = l.CUSTOMER_ID;
```

If customer identifiers are tenant-specific, this may associate customers with another tenant's loans during cross-tenant processing.

Correct implementation:

```sql
SELECT *
FROM CUSTOMERS c
JOIN LOANS l
    ON c.TENANT_ID = l.TENANT_ID
   AND c.CUSTOMER_ID = l.CUSTOMER_ID;
```

Tenant isolation must be designed into both authorization policies and the data model.

### 13.5 Cloning and non-production environments

Zero-copy cloning can make it easy to create development environments containing production data.

This introduces risks if development teams have broader privileges.

I would verify cloned policy associations, policy dependencies, object ownership, grants and entitlement-table references, and use masked or synthetic data for development where appropriate.

### 13.6 Separation of duties

| Team                      | Responsibility                        |
| ------------------------- | ------------------------------------- |
| Data engineering          | Build and operate pipelines           |
| Security administration   | Manage roles and permissions          |
| Governance administration | Classification and policy management  |
| Compliance                | Review sensitive data access          |
| Platform engineering      | Infrastructure and compute management |
| Business users            | Consume authorized data               |

No single routine operational role should have unrestricted control over all security layers.

### 13.7 Security as code

For enterprise deployments, I would manage security configurations through version-controlled SQL migrations or infrastructure-as-code tooling.

A possible repository structure is:

```text
snowflake-security/
├── roles/
│   ├── account_roles.sql
│   ├── database_roles.sql
│   └── role_hierarchy.sql
├── grants/
│   ├── warehouse_grants.sql
│   ├── schema_grants.sql
│   └── future_grants.sql
├── policies/
│   ├── masking_policies.sql
│   ├── row_access_policies.sql
│   └── network_policies.sql
├── governance/
│   ├── object_tags.sql
│   ├── classifications.sql
│   └── entitlement_tables.sql
├── monitoring/
│   ├── audit_queries.sql
│   └── security_alerts.sql
└── tests/
    ├── tenant_isolation_tests.sql
    ├── masking_tests.sql
    └── privilege_tests.sql
```

Changes should undergo code review, automated validation, security testing and controlled production deployment.

## 14. Snowflake security features — consolidated comparison

| Feature               | Purpose                      | Example                  |
| --------------------- | ---------------------------- | ------------------------ |
| RBAC                  | Object-level authorization   | Grant SELECT             |
| Account role          | Business-level permissions   | FINANCE_ANALYST          |
| Database role         | Database-scoped permissions  | FINANCE_DB.LOAN_READER   |
| Role inheritance      | Permission reuse             | Manager inherits reader  |
| Future grants         | Automatic object permissions | New curated tables       |
| Managed access schema | Centralized grant management | Production schemas       |
| Masking policy        | Column-level protection      | Hide PAN                 |
| Row access policy     | Row-level protection         | Tenant isolation         |
| Secure view           | Privacy-oriented abstraction | External customer view   |
| Object tags           | Metadata and classification  | PII                      |
| Tag-based masking     | Scalable policy enforcement  | Protect tagged columns   |
| Network policy        | Connection restrictions      | Corporate network        |
| Access History        | Data access auditing         | Who queried customers    |
| Query History         | Query-level auditing         | Executed SQL             |
| SSO and MFA           | Identity security            | Corporate authentication |

## 15. Interview-ready answer

If asked this question in a senior data engineer or data architect interview, I would answer:

> I would implement Snowflake security using a defense-in-depth architecture.
>
> At the authentication layer, I would use SSO and MFA for human users and dedicated, strongly authenticated service identities for automated pipelines. I would restrict network access using network policies and private connectivity where required.
>
> At the authorization layer, I would implement RBAC using account roles to represent business functions and database roles to encapsulate access to individual data domains. I would use role inheritance, least-privilege permissions, managed access schemas and controlled future grants.
>
> For granular data protection, I would use dynamic masking policies to protect sensitive columns such as PAN numbers, email addresses and financial identifiers. I would implement row access policies to restrict users to authorized tenants, customers or business regions.
>
> In a multi-tenant environment, I would maintain a centralized entitlement mapping table and implement reusable row access policies that evaluate the authenticated user's active role hierarchy. This ensures tenant isolation even when users submit queries without explicit tenant filters.
>
> I would expose sensitive datasets through secure views, classify sensitive information using object tags and automate protection through tag-based masking policies.
>
> Finally, I would implement centralized auditing using Access History, Query History and grant metadata, integrate security events with the organization's SIEM, and manage the entire security configuration through version-controlled deployments and automated security tests.
>
> The objective is to enforce security centrally at the data platform level rather than relying on every consuming application to implement it correctly.

**The most important architectural principle is that object-level authorization, row-level authorization and column-level authorization should be independently controlled and enforced together.**

The SQL examples above are illustrative implementation templates, not scripts executed against a live Snowflake account. They assume the necessary objects, roles, administrative privileges and supported Snowflake edition are available.

#### Official Snowflake documentation

- [Access control overview](https://docs.snowflake.com/en/user-guide/security-access-control-overview)
- [Access control best practices](https://docs.snowflake.com/en/user-guide/security-access-control-considerations)
- [Column-level security and masking](https://docs.snowflake.com/en/user-guide/security-column-intro)
- [Row access policies](https://docs.snowflake.com/en/user-guide/security-row-intro)
- [Secure views](https://docs.snowflake.com/en/user-guide/views-secure)
- [Object tagging](https://docs.snowflake.com/en/user-guide/object-tagging/introduction)
- [Tag-based masking policies](https://docs.snowflake.com/en/user-guide/tag-based-masking-policies)
- [Access History](https://docs.snowflake.com/en/user-guide/access-history)
