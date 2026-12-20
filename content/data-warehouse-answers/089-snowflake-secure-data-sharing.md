# How does secure data sharing work in Snowflake?

Secure Data Sharing is a Snowflake capability that allows one Snowflake account to share selected database objects with another Snowflake account without requiring the consumer to maintain a separate physical copy of the underlying data.

## 1. What is Secure Data Sharing in Snowflake?

Unlike traditional data-sharing mechanisms, where organizations export data into files, transfer files through cloud storage, expose REST APIs, or build ETL pipelines, Snowflake enables consumers to directly query shared data using their own compute resources.

The data remains under the provider's control, while consumers receive read-only access to authorized objects.

Snowflake supports sharing objects such as:

- Tables

- Secure views

- Secure materialized views

- Dynamic tables

- External tables

- Apache Iceberg tables

- Semantic views

- Supported user-defined functions

Secure Data Sharing primarily leverages Snowflake's separation of storage and compute, along with its centralized metadata and access-control architecture.

[data-warehouse-diagram:sf-sharing-architecture]

Same-region sharing: multiple consumer accounts access the same provider-managed data through authorized metadata references, using independent virtual warehouses.

### Traditional data sharing vs Snowflake Secure Data Sharing

| Feature | Traditional sharing | Snowflake sharing |
| --- | --- | --- |
| Data transfer | File exports, APIs or ETL | Metadata-based access |
| Data duplication | Typically required | Not required within the same region |
| Data freshness | Depends on synchronization | Near real-time for directly shared tables |
| Storage cost | Multiple copies | Shared underlying storage |
| Compute | Separate processing infrastructure | Consumer's virtual warehouse |
| Access revocation | Difficult after delivery | Centrally managed |
| Schema synchronization | Often manual | Shared objects reflect source changes |
| Operational complexity | High | Relatively low |
| Ownership | Distributed copies | Provider retains source ownership |

## 2. What are data providers and data consumers?

Snowflake data sharing involves two primary participants.

### 2.1 Data provider

A data provider is a Snowflake account that owns or manages the data and makes authorized objects available to other accounts.

The provider is responsible for:

- Maintaining source data.

- Creating and managing shares.

- Selecting tables, views and other supported objects.

- Defining row-level and column-level access.

- Authorizing consumer accounts.

- Maintaining data quality and schema compatibility.

- Revoking access when required.

The provider continues to pay for the storage of the source data and the compute used to maintain it.

[data-warehouse-diagram:sf-sharing-roles]

### 2.2 Data consumer

A data consumer is a Snowflake account that receives access to data shared by a provider.

The consumer creates a read-only database from the share and can query the objects using its own virtual warehouse.

A consumer can:

- Execute SQL queries against shared data.

- Join shared data with its own internal tables.

- Build dashboards and analytical reports.

- Use shared data in supported analytical and transformation workloads.

- Control access among its own users through role-based access control.

However, a consumer cannot modify or delete the provider's shared objects.

### Real-world example: Financial services

Consider a financial services company that maintains a central data warehouse containing customer accounts, loan transactions, credit risk scores and repayment history.

The organization needs to share data with multiple external parties.

| Consumer | Authorized data |
| --- | --- |
| Partner Bank A | Loans belonging to Bank A |
| Partner Bank B | Loans belonging to Bank B |
| Regulatory agency | Required regulatory records |
| Risk analytics vendor | Anonymized credit risk data |
| Internal analytics account | Authorized consolidated metrics |

Instead of building five independent data-export pipelines, the financial services company can expose controlled datasets through Snowflake shares.

Each consumer uses its own compute resources, while the provider remains responsible for the source data.

## 3. What is a SHARE object in Snowflake?

A SHARE is an account-level Snowflake object that defines which database objects and privileges are made available to other accounts.

It contains access-control information rather than a physical copy of the dataset.

Conceptually, a share contains:

- References to the shared database and schemas.

- Privileges on authorized database objects.

- Shared database roles, if applicable.

- Authorized consumer accounts.

A provider can create multiple shares for different business requirements.

[data-warehouse-diagram:sf-sharing-share-map]

Each share can expose a different subset of the same underlying database without duplicating the source tables.

## 4. Is data physically copied between Snowflake accounts?

No, not when using direct data sharing within the same Snowflake region.

Snowflake shares access to the underlying data through its metadata and cloud services layer.

Suppose a provider has a 10 TB transactions table and shares it with three consumer accounts.

[data-warehouse-diagram:sf-sharing-storage]

Illustrative example assuming identical storage sizes, excluding historical data, replication and independently materialized consumer data.

### 4.1 What happens internally?

When a consumer executes:

```sql
SELECT SUM(transaction_amount)
FROM SHARED_FINANCE_DB.PUBLISH.TRANSACTIONS;
```

Conceptually, Snowflake performs the following operations:
1. Authenticates the consumer.
2. Validates the consumer's role privileges.
3. Verifies that the provider has authorized access.
4. Resolves references to the shared database objects.
5. Evaluates applicable security policies.
6. Optimizes the query using available metadata.
7. Executes the query using the consumer's virtual warehouse.
8. Returns the authorized results.
No separate ingestion pipeline is necessary for same-region direct sharing.

[data-warehouse-diagram:sf-sharing-query]

### 4.2 What happens when the provider updates the source table?

Suppose the provider executes:

```sql
INSERT INTO FINANCE_DB.RAW.TRANSACTIONS
VALUES (10001, 'C001', 50000);
```

After the transaction commits, subsequent queries against the directly shared table can access the new record, provided that the consumer is authorized to see it.

There is no separate synchronization process for same-region direct sharing.

However, if the provider shares a dynamic table or a periodically refreshed reporting table, freshness also depends on the underlying object's refresh schedule.

### 4.3 Who pays for compute and storage?

| Resource | Responsible party |
| --- | --- |
| Original data storage | Provider |
| Source data ingestion | Provider |
| Source transformations | Provider |
| Consumer query execution | Consumer |
| Consumer-created table storage | Consumer |
| Reader account compute | Provider |
| Cross-region replication | Generally provider |

### 4.4 Can consumers create their own copies?

Yes. Although shared objects themselves are read-only, a full Snowflake consumer account can materialize authorized query results into its own database.

```sql
CREATE TABLE LOCAL_DB.PUBLIC.TRANSACTION_COPY AS
SELECT *
FROM SHARED_FINANCE_DB.PUBLISH.TRANSACTIONS;
```

This creates an independent physical dataset and incurs consumer storage costs.

Zero-copy sharing does not mean that consumers are technically prevented from copying authorized query results.

[data-warehouse-diagram:sf-sharing-copy-revoke]

Additionally, zero-copy sharing does not eliminate the replication required for cross-region or cross-cloud delivery.

## 5. How would you implement Secure Data Sharing?

Consider a financial organization sharing loan information with a partner bank.

Assume the following account identifiers:

| Account | Identifier |
| --- | --- |
| Provider | FINTECH_ORG.PROD_ACCOUNT |
| Consumer | BANK_ORG.BANK_A_ACCOUNT |
| Source database | FINANCE_DB |
| Share | BANK_A_SHARE |
| Imported database | PARTNER_FINANCE_DB |

Both accounts are initially assumed to be in the same Snowflake region. Examples are independent teaching scenarios, not a single runnable deployment script. Create the named dependency objects, grant required privileges and use actual account identifiers. Monetary examples assume a single compatible currency, and joins require unique business keys at the intended tenant/version grain. Row access and masking policies require the applicable Snowflake edition and supported object/distribution configuration.

[data-warehouse-diagram:sf-sharing-setup]

#### Step 1: Create the source database and tables

Execute in the provider account.

```sql
USE ROLE SYSADMIN;

CREATE DATABASE FINANCE_DB;

CREATE SCHEMA FINANCE_DB.RAW;

CREATE SCHEMA FINANCE_DB.PUBLISH;
```

Create the source table:

```sql
CREATE TABLE FINANCE_DB.RAW.LOANS (
    LOAN_ID NUMBER,
    CUSTOMER_ID VARCHAR,
    BANK_ID VARCHAR,
    CUSTOMER_NAME VARCHAR,
    PAN_NUMBER VARCHAR,
    LOAN_AMOUNT NUMBER(18,2),
    OUTSTANDING_AMOUNT NUMBER(18,2),
    LOAN_STATUS VARCHAR
);
```

Insert sample records:

```sql
INSERT INTO FINANCE_DB.RAW.LOANS VALUES
(
    101, 'C001', 'BANK_A', 'Rahul',
    'ABCDE1234F', 500000, 350000, 'ACTIVE'
),
(
    102, 'C002', 'BANK_B', 'Aman',
    'FGHIJ5678K', 800000, 600000, 'ACTIVE'
),
(
    103, 'C003', 'BANK_A', 'Rohit',
    'LMNOP9012Q', 300000, 0, 'CLOSED'
);
```

#### Step 2: Create a secure view

Instead of sharing the entire loans table, create a secure view that exposes only authorized rows and columns.

```sql
CREATE SECURE VIEW FINANCE_DB.PUBLISH.V_BANK_A_LOANS AS
SELECT
    LOAN_ID,
    LOAN_AMOUNT,
    OUTSTANDING_AMOUNT,
    LOAN_STATUS
FROM FINANCE_DB.RAW.LOANS
WHERE BANK_ID = 'BANK_A';
```

Notice that:

- Bank B records are excluded.

- Customer names are excluded.

- PAN numbers are excluded.

- Consumers cannot directly query the underlying raw table through this share.

#### Step 3: Create the share

```sql
USE ROLE ACCOUNTADMIN;

CREATE SHARE BANK_A_SHARE
COMMENT = 'Authorized loan data for Bank A';
```

#### Step 4: Grant access to the required objects

```sql
GRANT USAGE ON DATABASE FINANCE_DB
TO SHARE BANK_A_SHARE;

GRANT USAGE ON SCHEMA FINANCE_DB.PUBLISH
TO SHARE BANK_A_SHARE;

GRANT SELECT
ON VIEW FINANCE_DB.PUBLISH.V_BANK_A_LOANS
TO SHARE BANK_A_SHARE;
```

Snowflake allows object privileges to be assigned directly to a share or through shared database roles.

#### Step 5: Authorize the consumer account

```sql
ALTER SHARE BANK_A_SHARE
ADD ACCOUNTS = BANK_ORG.BANK_A_ACCOUNT;
```

The share is now available to the specified account.

#### Step 6: Verify the provider configuration

```sql
SHOW SHARES;

SHOW GRANTS TO SHARE BANK_A_SHARE;

DESCRIBE SHARE BANK_A_SHARE;
```

The provider should verify that no unauthorized tables or schemas have been included.

#### Step 7: Create a database in the consumer account

Switch to the consumer account.

```sql
USE ROLE ACCOUNTADMIN;

SHOW SHARES;
```

Import the share:

```sql
CREATE DATABASE PARTNER_FINANCE_DB
FROM SHARE FINTECH_ORG.PROD_ACCOUNT.BANK_A_SHARE;
```

This creates an imported database without copying the provider's underlying data.

#### Step 8: Create a dedicated consumer role and warehouse

```sql
CREATE ROLE PARTNER_ANALYST;

CREATE WAREHOUSE PARTNER_ANALYTICS_WH
WITH
    WAREHOUSE_SIZE = 'XSMALL'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

Grant privileges:

```sql
GRANT IMPORTED PRIVILEGES
ON DATABASE PARTNER_FINANCE_DB
TO ROLE PARTNER_ANALYST;

GRANT USAGE ON WAREHOUSE PARTNER_ANALYTICS_WH
TO ROLE PARTNER_ANALYST;

GRANT ROLE PARTNER_ANALYST
TO USER ANALYST_USER;
```

The example assumes that ANALYST_USER already exists.

#### Step 9: Query shared data

```sql
USE ROLE PARTNER_ANALYST;

USE WAREHOUSE PARTNER_ANALYTICS_WH;

SELECT *
FROM PARTNER_FINANCE_DB.PUBLISH.V_BANK_A_LOANS;
```

Expected output:

| LOAN_ID | LOAN_AMOUNT | OUTSTANDING_AMOUNT | LOAN_STATUS |
| --- | --- | --- | --- |
| 101 | 500000 | 350000 | ACTIVE |
| 103 | 300000 | 0 | CLOSED |

The consumer has access only to Bank A's authorized loan information.

#### Step 10: Attempt to modify the shared data

```sql
DELETE FROM
PARTNER_FINANCE_DB.PUBLISH.V_BANK_A_LOANS
WHERE LOAN_ID = 101;
```

The operation fails.

Imported databases are read-only. Consumers also cannot directly clone imported database objects or use Time Travel against them.

In production, I would use dedicated administrative roles with the required sharing privileges rather than routinely performing these operations through ACCOUNTADMIN.

## 6. What are reader accounts?

A reader account is a special Snowflake account created and managed by a data provider for a consumer that does not have its own full Snowflake account.

Consider a financial organization that wants to share transaction data with a small auditing company.

The auditing company:

- Does not have a Snowflake subscription.

- Does not maintain a cloud data warehouse.

- Needs SQL access to financial reports.

- Does not want to build ingestion infrastructure.

The provider can create a reader account for the auditing company.
The provider sponsors the reader account's Snowflake usage while the external consumer queries authorized data.

[data-warehouse-diagram:sf-sharing-reader]

### 6.1 Reader account characteristics

| Feature | Full consumer account | Reader account |
| --- | --- | --- |
| Snowflake customer relationship | Independent | Provider-sponsored |
| Compute billing | Consumer | Provider |
| Consume shares | Yes | From its creating provider |
| Query shared data | Yes | Yes |
| Load independent datasets | Yes | Restricted |
| INSERT, UPDATE, DELETE | On owned tables | Not supported |
| Create outgoing shares | Subject to privileges | No |
| Account administration | Consumer | Provider-created and managed |

Reader accounts have significant restrictions compared with regular Snowflake accounts, but they are not a complete data-loss-prevention mechanism. Authorized query results can still be retrieved or exported through supported methods.

### 6.2 How to create a reader account

Execute in the provider account:

```sql
USE ROLE ACCOUNTADMIN;

CREATE MANAGED ACCOUNT AUDITOR_READER
    ADMIN_NAME = AUDITOR_ADMIN,
    ADMIN_PASSWORD = '<REPLACE_WITH_STRONG_SECRET>',
    TYPE = READER,
    COMMENT = 'Managed account for external auditors';
```

Snowflake returns the account identifiers and account URL.

View the managed accounts:

```sql
SHOW MANAGED ACCOUNTS;
```

Add the generated reader account identifier to the share.

```sql
ALTER SHARE AUDIT_SHARE
ADD ACCOUNTS = FINTECH_ORG.AUDITOR_READER;
```

Use the actual identifier returned by Snowflake. AUDIT_SHARE must already exist with the intended grants, and AUDITOR_WH must be created in the reader account before assigning its monitor. Reader accounts are limited to the creating provider; the documented default creation limit is 75 per provider, so do not assume one reader per bank scales to any count. See [reader account creation](https://docs.snowflake.com/en/sql-reference/sql/create-managed-account).

The provider then configures users, roles, warehouses and the imported database inside the reader account.

Do not store the initial administrator password in source control or deployment logs.

### 6.3 How would you control reader account costs?

Because the provider pays for the compute consumed by reader accounts, unrestricted queries can generate significant expenses.

For example, a consumer might accidentally execute a large Cartesian join or schedule hundreds of concurrent reporting queries.

Create a resource monitor inside the reader account.

```sql
USE ROLE ACCOUNTADMIN;

CREATE RESOURCE MONITOR AUDITOR_MONITOR
WITH
    CREDIT_QUOTA = 200
    FREQUENCY = MONTHLY
    START_TIMESTAMP = IMMEDIATELY
TRIGGERS
    ON 75 PERCENT DO NOTIFY
    ON 90 PERCENT DO NOTIFY
    ON 100 PERCENT DO SUSPEND_IMMEDIATE;
```

Assign it to the warehouse:

```sql
ALTER WAREHOUSE AUDITOR_WH
SET RESOURCE_MONITOR = AUDITOR_MONITOR;
```

[data-warehouse-diagram:sf-sharing-budget]

Resource monitors help control virtual warehouse usage, but should not be treated as an exact hard cap on every category of Snowflake expenditure.

Production controls should include warehouse size limits, auto-suspend, statement timeouts, resource monitors and periodic usage reviews.

### 6.4 When should you use reader accounts?

Reader accounts are suitable for external auditors, small business partners, vendors, clients without Snowflake subscriptions and read-oriented reporting applications.

They are less appropriate when consumers need to ingest their own datasets, perform complex transformations or maintain independent data engineering workloads.

## 7. What are Listings in Snowflake?

A listing is a mechanism for packaging, describing, distributing and potentially monetizing a data product.

A direct share primarily defines who can access which objects.

A listing adds business and distribution capabilities on top of the data product.

[data-warehouse-diagram:sf-sharing-listings]

A listing can contain information such as:

- Data product name and description.

- Data schema and documentation.

- Sample SQL queries.

- Business use cases.

- Data refresh frequency.

- Pricing and commercial terms.

- Supported geographic regions.

- Consumer eligibility.

- Provider contact and support information.

### 7.1 Private listings

Private listings are offered to selected consumers rather than the general public.

Example:

A credit bureau sells credit risk data to 20 authorized banks.

Instead of manually negotiating the technical configuration for every consumer account, the bureau can create private listings containing its data product, documentation and commercial terms.

Private listings can support free or paid access.

### 7.2 Public listings

Public listings are published on Snowflake Marketplace, allowing potential consumers to discover and obtain data products.

Examples include financial market data, weather information, demographic datasets, cybersecurity intelligence and economic indicators.

### 7.3 Organizational listings

Organizations can also use internal listings to make data products discoverable across their own Snowflake environment.

For example, a central data engineering team might publish:

| Data product | Internal consumers |
| --- | --- |
| Customer 360 | Marketing and sales |
| Revenue metrics | Finance |
| Loan performance | Risk management |
| Fraud indicators | Fraud detection |
| Product usage metrics | Product management |

This approach is particularly useful when implementing a data mesh or enterprise data product architecture.

### 7.4 Direct share vs listing

| Capability | Direct share | Listing |
| --- | --- | --- |
| Read-only data access | Yes | Yes, for shared data products |
| Same-region delivery | Yes | Yes |
| Automated cross-cloud delivery | No | Supported |
| Product documentation | Limited | Yes |
| Commercial pricing | No native listing pricing | Supported |
| Product discovery | Limited | Yes |
| Consumer usage metrics | More limited | Supported |
| Public distribution | No | Marketplace |
| Best suited for | Known accounts | Reusable data products |

## 8. What is Snowflake Marketplace?

Snowflake Marketplace is a platform through which organizations can discover, distribute and monetize data products and other supported products.

It allows providers to offer datasets directly to Snowflake consumers without requiring conventional file-based ingestion processes.
Example: Financial market data provider
Suppose a company collects:

- Historical equity prices.

- Company financial statements.

- Market capitalization.

- Economic indicators.

- Corporate announcements.

The company stores and maintains this information in Snowflake and publishes a data product called GLOBAL_FINANCIAL_DATA.

[data-warehouse-diagram:sf-sharing-marketplace]

Potential consumers include hedge funds, banks, fintech organizations, academic researchers and financial analysts.

Once consumers obtain access, they can query the product and combine it with their internal datasets.

```sql
SELECT
    p.COMPANY_SYMBOL,
    p.PORTFOLIO_QUANTITY,
    m.CLOSING_PRICE,
    p.PORTFOLIO_QUANTITY * m.CLOSING_PRICE
        AS MARKET_VALUE
FROM INTERNAL_DB.PUBLIC.PORTFOLIO p
JOIN MARKETPLACE_DATA.PUBLIC.STOCK_PRICES m
    ON p.COMPANY_SYMBOL = m.SYMBOL
WHERE m.TRADE_DATE = CURRENT_DATE();
```

### Benefits for providers

Providers can distribute one centrally maintained data product to multiple customers, manage subscriptions, monitor consumption and avoid developing an independent delivery pipeline for every customer.

### Benefits for consumers

Consumers can obtain datasets more quickly, avoid maintaining ingestion pipelines, combine external and internal information, and reduce unnecessary storage duplication.

### Limitations

Marketplace products can introduce commercial licensing costs, dependency on external providers, regional restrictions, schema changes and freshness risks.

Paid public Marketplace listings also have trial requirements, whereas trials are optional for paid private listings.

## 9. How would you share data across regions and cloud providers?

This is one of the most important senior-level Snowflake interview topics.

Direct shares are limited to accounts within the same Snowflake region. Cross-region and cross-cloud sharing requires data replication or a mechanism such as Cross-Cloud Auto-Fulfillment.

Consider the following architecture.

| Account | Cloud | Region |
| --- | --- | --- |
| Provider | AWS | US East |
| Consumer A | AWS | US East |
| Consumer B | AWS | Europe |
| Consumer C | Azure | Europe |
| Consumer D | GCP | Asia |

Consumer A can use direct sharing because it is in the same Snowflake region.

Consumers B, C and D require cross-region or cross-cloud delivery.

[data-warehouse-diagram:sf-sharing-regional-routes]

There are two primary implementation approaches.

### 9.1 Approach 1: Manual replication

[data-warehouse-diagram:sf-sharing-manual-replication]

The provider maintains Snowflake accounts in the target regions, replicates the required database and shares, and makes the replicated data available to local consumers.

#### Step 1: Configure provider accounts

Assume:

```text
FINTECH_ORG.PROD_US
FINTECH_ORG.PROD_EU
```

The organization administrator must enable replication for the participating accounts.

#### Step 2: Create a replication group

Execute in the source account.

```sql
USE ROLE ACCOUNTADMIN;

CREATE REPLICATION GROUP FINANCE_RG
    OBJECT_TYPES = DATABASES, SHARES
    ALLOWED_DATABASES = FINANCE_DB
    ALLOWED_SHARES = BANK_A_SHARE
    ALLOWED_ACCOUNTS = FINTECH_ORG.PROD_EU
    REPLICATION_SCHEDULE = '10 MINUTE';
```

This configures the database and share for replication.

#### Step 3: Create the secondary replication group

Execute in the European provider account.

```sql
USE ROLE ACCOUNTADMIN;

CREATE REPLICATION GROUP FINANCE_RG
AS REPLICA OF FINTECH_ORG.PROD_US.FINANCE_RG;
```

#### Step 4: Refresh the secondary group

```sql
ALTER REPLICATION GROUP FINANCE_RG REFRESH;
```

#### Step 5: Authorize the regional consumer

```sql
ALTER SHARE BANK_A_SHARE
ADD ACCOUNTS = EURO_BANK_ORG.EU_ACCOUNT;
```

The European consumer now imports the share from the European provider account.

```sql
CREATE DATABASE PARTNER_FINANCE_DB
FROM SHARE FINTECH_ORG.PROD_EU.BANK_A_SHARE;
```

The query executes against the regional replicated data rather than requiring direct access to the US storage. Add regional consumers on the target share after refresh; this local account list is preserved across subsequent refreshes. Replicate every referenced database and policy/mapping dependency. See [cross-region sharing](https://docs.snowflake.com/en/user-guide/secure-data-sharing-across-regions-platforms).

Snowflake documents replication groups containing databases and shares as a supported cross-region sharing architecture. Views that reference multiple databases require replication of their dependencies as well.

### 9.2 Approach 2: Cross-Cloud Auto-Fulfillment

Cross-Cloud Auto-Fulfillment allows Snowflake to automatically manage the replication and regional delivery of data products associated with listings.

Instead of manually maintaining accounts and replication infrastructure in every target region, the provider configures regional availability and refresh settings.

Implementation typically involves creating a curated share, creating a private or public listing, configuring its supported regions, enabling auto-fulfillment, defining its refresh frequency and monitoring fulfillment status.

Snowflake manages the required secure share areas and regional data fulfillment.

### 9.3 Manual replication vs Auto-Fulfillment

| Feature | Manual replication | Auto-Fulfillment |
| --- | --- | --- |
| Regional infrastructure | Provider-managed | Snowflake-managed |
| Replication setup | Explicit configuration | Listing configuration |
| Operational complexity | Higher | Lower |
| Replication control | More direct | Managed |
| Marketplace integration | Limited use cases | Native |
| Global distribution | More operational effort | Easier to scale |
| Suitable for | Controlled enterprise topology | Globally distributed data products |

### 9.4 Does cross-region sharing create physical copies?

Yes.

The statement that Snowflake data sharing requires no physical duplication applies to consumers accessing the same regional shared data.

When data must be delivered to another region, Snowflake uses replication.

Consider a 10 TB dataset shared with 30 customers across three Snowflake regions.

[data-warehouse-diagram:sf-sharing-regional-storage]

Snowflake does not necessarily require a separate replica for every consumer in the same destination region.

### 9.5 Cross-region freshness considerations

Suppose the source is updated at 10:02 AM and a replication refresh occurs at 10:10 AM.
1. 10:00 AM — Previous replication completed
   Source and replica are synchronized to the previous refresh point.
2. 10:02 AM — New loan record inserted
   Same-region consumers can see it after commit.
3. 10:10 AM — Next replication refresh starts
   Source changes are replicated.
4. 10:12 AM — Replication completes
   Remote consumers can query the newly replicated record.

In this illustrative example, the remote consumer experiences approximately ten minutes of replication-related delay.

[data-warehouse-diagram:sf-sharing-freshness]

A ten-minute replication schedule does not guarantee exactly ten-minute end-to-end freshness. Actual lag depends on data volume, refresh duration and failures.

### 9.6 Cross-region cost considerations

Cross-region sharing can introduce costs for replicated storage, data transfer, replication compute and auto-fulfillment refresh operations.

Consider the following hypothetical calculation.

[data-warehouse-diagram:sf-sharing-replication-estimate]

Planning estimate: source dataset 10 TB, three total regions and 5% logical daily change. Total regional dataset storage is 30 TB; additional replica storage is 20 TB. Replicating 0.5 TB of daily changes to two destinations gives 1 TB/day or 30 TB over 30 days. This is not an invoice or a measured physical-transfer estimate: compression, changed micro-partitions, initial seeding, retention and refresh behavior alter actual usage.

For large datasets, I would avoid replicating the entire enterprise warehouse. Instead, I would maintain a curated publishing database containing only the necessary data products.

### 9.7 Data residency considerations

Cross-region replication is also a governance decision.

Suppose an organization has a contractual requirement that European customer data must remain within the EU.

The provider must ensure that:

- Data is stored only in approved EU regions.

- Listing availability excludes unauthorized regions.

- Replication targets are explicitly controlled.

- Sensitive information is removed before any permitted international distribution.

- Failover and disaster recovery configurations comply with residency requirements.

Encryption alone does not resolve a data residency violation.

## 10. How would you prevent unauthorized access to shared data?

A production-grade sharing architecture should implement multiple security layers rather than relying on a single share permission.

[data-warehouse-diagram:sf-sharing-security-layers]

### 10.1 Restrict authorized consumer accounts

Only explicitly authorized accounts should be added to the share.

```sql
ALTER SHARE FINANCE_SHARE
ADD ACCOUNTS =
    BANK_ORG.BANK_A_ACCOUNT,
    BANK_ORG.BANK_B_ACCOUNT;
```

Remove a consumer when authorization expires.

```sql
ALTER SHARE FINANCE_SHARE
REMOVE ACCOUNTS = BANK_ORG.BANK_B_ACCOUNT;
```

The removed account loses access to the share. If subsequently reauthorized, it must recreate the imported database.

However, revocation does not delete independently exported or materialized data that the consumer previously obtained.

### 10.2 Use secure views instead of sharing raw tables

Suppose the source table contains:

```text
LOAN_ID
CUSTOMER_NAME
PAN_NUMBER
PHONE_NUMBER
BANK_ID
LOAN_AMOUNT
OUTSTANDING_AMOUNT
CREDIT_SCORE
```

The partner only requires loan amounts and repayment information.

Create a secure view:

```sql
CREATE SECURE VIEW FINANCE_DB.PUBLISH.V_LOANS AS
SELECT
    LOAN_ID,
    LOAN_AMOUNT,
    OUTSTANDING_AMOUNT
FROM FINANCE_DB.RAW.LOANS;
```

Secure views provide stronger protection of underlying definitions and reduce certain indirect information-exposure risks associated with ordinary view optimization.

Snowflake supports regular views in specially configured shares as well, but secure views are preferable when the view is being used as a security boundary.

A secure view does not automatically anonymize its output. Security depends on the columns, predicates and expressions that the provider defines. V_LOANS and V_LOAN_SUMMARY illustrate column projection only: without an attached row policy or explicit tenant predicate, they expose rows for every bank. Do not publish them to a single bank until row isolation is enforced and tested.

## 11. How would you implement multi-tenant data sharing?

Suppose a financial platform serves 100 banks.

All banks' loan records reside in one central table.

Creating 100 separate tables would be expensive and operationally difficult. Instead, the provider can implement account-based row filtering.

#### Step 1: Create an account authorization mapping table

```sql
CREATE SCHEMA FINANCE_DB.SECURITY;

CREATE TABLE FINANCE_DB.SECURITY.ACCOUNT_ACCESS (
    ACCOUNT_LOCATOR VARCHAR,
    BANK_ID VARCHAR,
    IS_ACTIVE BOOLEAN
);
```

Populate the mapping.

```sql
INSERT INTO FINANCE_DB.SECURITY.ACCOUNT_ACCESS
VALUES
    ('AB12345', 'BANK_A', TRUE),
    ('CD67890', 'BANK_B', TRUE),
    ('EF54321', 'BANK_C', TRUE);
```

Use the actual consumer account locator returned by CURRENT_ACCOUNT().

#### Step 2: Create an account-aware secure view

```sql
CREATE SECURE VIEW
FINANCE_DB.PUBLISH.V_AUTHORIZED_LOANS AS

SELECT
    L.LOAN_ID,
    L.BANK_ID,
    L.LOAN_AMOUNT,
    L.OUTSTANDING_AMOUNT,
    L.LOAN_STATUS
FROM FINANCE_DB.RAW.LOANS L
WHERE EXISTS (
    SELECT 1
    FROM FINANCE_DB.SECURITY.ACCOUNT_ACCESS A
    WHERE A.BANK_ID = L.BANK_ID
      AND A.ACCOUNT_LOCATOR = CURRENT_ACCOUNT()
      AND A.IS_ACTIVE = TRUE
);
```

CURRENT_ACCOUNT() identifies the querying account by its account locator.

Using EXISTS instead of a normal join also avoids accidentally duplicating loan records if the authorization mapping contains multiple matching entries.

#### Step 3: Share the secure view

```sql
CREATE SHARE MULTI_BANK_SHARE;

GRANT USAGE ON DATABASE FINANCE_DB
TO SHARE MULTI_BANK_SHARE;

GRANT USAGE ON SCHEMA FINANCE_DB.PUBLISH
TO SHARE MULTI_BANK_SHARE;

GRANT SELECT
ON VIEW FINANCE_DB.PUBLISH.V_AUTHORIZED_LOANS
TO SHARE MULTI_BANK_SHARE;
```

Authorize the appropriate bank accounts.

#### Step 4: Validate tenant isolation

[data-warehouse-diagram:sf-sharing-tenant-isolation]

An extended six-record fixture contains two loans for each of BANK_A, BANK_B and BANK_C. The initial setup table above contains only three sample loans. In the extended fixture, the authorized BANK_A result is loans 101 and 103, with amounts 500,000 and 300,000 and outstanding balances 350,000 and 0.

This design supports multiple consumers using the same physical data and a common secure view.

#### Step 5: Simulate the consumer account before publishing

Snowflake provides a session parameter for testing secure sharing behavior.

```sql
ALTER SESSION SET
SIMULATED_DATA_SHARING_CONSUMER = AB12345;

SELECT *
FROM FINANCE_DB.PUBLISH.V_AUTHORIZED_LOANS;
```

Reset the simulation:

```sql
ALTER SESSION UNSET
SIMULATED_DATA_SHARING_CONSUMER;
```

This simulates supported secure-view/secure-materialized-view evaluation; it is not a complete test of consumer grants, every policy/function or the real account environment. Always unset it, including after a failed test, and run positive/negative integration tests from real consumer accounts. See [secure-object testing](https://docs.snowflake.com/en/user-guide/data-sharing-secure-views).

Production considerations
Account locators should be managed through controlled onboarding workflows. Missing, NULL and inactive mappings deny access; restrict writes to the mapping and record changes. CURRENT_ACCOUNT() returns an account locator, not ORG.ACCOUNT. Do not assume locators alone provide a globally unique authorization key across regions: scope mappings to the actual publishing/destination identity and validate region/organization-aware identity design before distribution or resharing. Cross-region policy dependencies must be available. See [CURRENT_ACCOUNT](https://docs.snowflake.com/en/sql-reference/functions/current_account).

The authorization mapping table must not be directly exposed to consumers.

## 12. How would you implement row access policies?

For enterprise-scale security, account-based row filtering can also be centralized using Snowflake row access policies.

Unlike manually writing the same security predicate in multiple views, a row access policy can be attached to supported tables and views.

```sql
CREATE ROW ACCESS POLICY
FINANCE_DB.SECURITY.BANK_ACCESS_POLICY

AS (P_BANK_ID VARCHAR)
RETURNS BOOLEAN ->

EXISTS (
    SELECT 1
    FROM FINANCE_DB.SECURITY.ACCOUNT_ACCESS A
    WHERE A.BANK_ID = P_BANK_ID
      AND A.ACCOUNT_LOCATOR = CURRENT_ACCOUNT()
      AND A.IS_ACTIVE = TRUE
);
```

Apply the policy:

```sql
ALTER TABLE FINANCE_DB.RAW.LOANS
ADD ROW ACCESS POLICY
FINANCE_DB.SECURITY.BANK_ACCESS_POLICY
ON (BANK_ID);
```

Snowflake evaluates the policy when the protected object is queried.
Secure view vs row access policy

| Feature | Secure view | Row access policy |
| --- | --- | --- |
| Row filtering | Yes | Yes |
| Column selection | Yes | No |
| Centralized policy reuse | Limited | Yes |
| Enforcement directly on tables | No | Yes |
| Hides underlying view definition from unauthorized users | Yes | Not applicable |
| Suitable for reusable governance | Good | Excellent |

A production design can use both:

[data-warehouse-diagram:sf-sharing-policy-pipeline]

Important: The example policy is intentionally restrictive. Provider-side users would also need an authorized mapping or a separately designed provider-access condition to avoid unintentionally blocking legitimate internal workloads.

## 13. How would you protect sensitive columns?

There are three common approaches: column exclusion, masking and aggregation.

### 13.1 Column exclusion

The safest way to protect information that consumers do not require is to avoid sharing it.

```sql
CREATE SECURE VIEW FINANCE_DB.PUBLISH.V_LOAN_SUMMARY AS
SELECT
    LOAN_ID,
    LOAN_AMOUNT,
    LOAN_STATUS
FROM FINANCE_DB.RAW.LOANS;
```

PAN numbers and customer names are never exposed through this view.

### 13.2 Dynamic data masking

Suppose approved consumers can view PAN numbers, but all other accounts should receive masked values.

```sql
CREATE MASKING POLICY
FINANCE_DB.SECURITY.PAN_MASK_POLICY

AS (VAL VARCHAR)
RETURNS VARCHAR ->

CASE
    WHEN CURRENT_ACCOUNT() = 'AB12345'
        THEN VAL
    WHEN VAL IS NULL
        THEN NULL
    WHEN LENGTH(VAL) <= 4
        THEN 'MASKED'
    ELSE 'XXXXXX' || RIGHT(VAL, 4)
END;
```

Apply the masking policy:

```sql
ALTER TABLE FINANCE_DB.RAW.LOANS
MODIFY COLUMN PAN_NUMBER
SET MASKING POLICY
FINANCE_DB.SECURITY.PAN_MASK_POLICY;
```

Example output:

| Consumer | Original value | Returned value |
| --- | --- | --- |
| Authorized account | ABCDE1234F | ABCDE1234F |
| Other account | ABCDE1234F | XXXXXX234F |

This example authorizes an entire consumer account to receive unmasked data when it has access to the protected column. For finer access control, use shared database roles and appropriate policy conditions. The revised mask suppresses short non-null values rather than exposing an entire value through RIGHT(VAL, 4). Unmasking an account does not establish tenant access by itself.
Important cross-account policy behavior
A common mistake is to define a provider-side policy like:

```sql
CASE
    WHEN CURRENT_ROLE() = 'BANK_ADMIN'
        THEN VAL
    ELSE 'MASKED'
END
```

For provider policies evaluated through data sharing, functions such as CURRENT_ROLE() and CURRENT_USER() can return NULL rather than identifying the consumer's role or user.

Use account-aware security conditions or shared database roles with supported functions such as IS_DATABASE_ROLE_IN_SESSION().

### 13.3 Aggregated data sharing

Sometimes consumers should not have access to individual customer records at all.

```sql
CREATE SECURE VIEW
FINANCE_DB.PUBLISH.V_BANK_STATISTICS AS

SELECT
    BANK_ID,
    COUNT(*) AS TOTAL_LOANS,
    SUM(LOAN_AMOUNT) AS TOTAL_LOAN_AMOUNT,
    AVG(OUTSTANDING_AMOUNT) AS AVG_OUTSTANDING
FROM FINANCE_DB.RAW.LOANS
GROUP BY BANK_ID
HAVING COUNT(*) >= 10;
```

The minimum group size reduces some disclosure risks, although aggregation thresholds alone do not guarantee anonymity.

For highly sensitive collaboration, additional controls such as aggregation policies, differential privacy techniques or Snowflake Data Clean Rooms may be appropriate.

## 14. How would you use database roles for granular sharing?

Suppose one provider shares three data products with a bank:

| Data product | Intended consumer team |
| --- | --- |
| Loan summary | Business analysts |
| Credit risk metrics | Risk analysts |
| Regulatory data | Compliance officers |

If all privileges are granted directly to one share, granting IMPORTED PRIVILEGES can give a consumer role access to all directly shared objects.

Database roles allow finer segmentation.

[data-warehouse-diagram:sf-sharing-database-roles]

#### Step 1: Create database roles

```sql
CREATE DATABASE ROLE FINANCE_DB.LOAN_READER;

CREATE DATABASE ROLE FINANCE_DB.RISK_READER;
```

#### Step 2: Grant required privileges

```sql
GRANT USAGE ON DATABASE FINANCE_DB
TO DATABASE ROLE FINANCE_DB.LOAN_READER;

GRANT USAGE ON SCHEMA FINANCE_DB.PUBLISH
TO DATABASE ROLE FINANCE_DB.LOAN_READER;

GRANT SELECT
ON VIEW FINANCE_DB.PUBLISH.V_LOAN_SUMMARY
TO DATABASE ROLE FINANCE_DB.LOAN_READER;
```

For risk data:

```sql
GRANT USAGE ON DATABASE FINANCE_DB
TO DATABASE ROLE FINANCE_DB.RISK_READER;

GRANT USAGE ON SCHEMA FINANCE_DB.PUBLISH
TO DATABASE ROLE FINANCE_DB.RISK_READER;

GRANT SELECT
ON VIEW FINANCE_DB.PUBLISH.V_RISK_METRICS
TO DATABASE ROLE FINANCE_DB.RISK_READER;
```

#### Step 3: Grant database roles to the share

```sql
CREATE SHARE BANK_ENTERPRISE_SHARE;

GRANT USAGE ON DATABASE FINANCE_DB
TO SHARE BANK_ENTERPRISE_SHARE;

GRANT DATABASE ROLE FINANCE_DB.LOAN_READER
TO SHARE BANK_ENTERPRISE_SHARE;

GRANT DATABASE ROLE FINANCE_DB.RISK_READER
TO SHARE BANK_ENTERPRISE_SHARE;

ALTER SHARE BANK_ENTERPRISE_SHARE
ADD ACCOUNTS = BANK_ORG.BANK_A_ACCOUNT;
```

#### Step 4: Assign database roles within the consumer account

```sql
CREATE DATABASE BANK_DATA
FROM SHARE
FINTECH_ORG.PROD_ACCOUNT.BANK_ENTERPRISE_SHARE;
```

```sql
CREATE ROLE BUSINESS_ANALYST;

CREATE ROLE RISK_ANALYST;
```

```sql
GRANT DATABASE ROLE BANK_DATA.LOAN_READER
TO ROLE BUSINESS_ANALYST;

GRANT DATABASE ROLE BANK_DATA.RISK_READER
TO ROLE RISK_ANALYST;
```

Shared database roles allow the consumer to assign access to different subsets of the provider's data product. V_RISK_METRICS is an independently defined dependency, not created in this example. Grant the resulting local roles warehouse USAGE and assign them to intended users separately. Avoid broad IMPORTED PRIVILEGES grants when product segmentation depends on database roles; test inherited and secondary roles as well.
One limitation is that the consumer's administrators ultimately control which local roles and users receive the shared database roles. Therefore, separate shares or stronger account-level separation may be necessary when the provider cannot trust consumer-side administration.

## 15. Can you share data from multiple databases?

Yes, using a secure view that references objects across databases, with the required REFERENCE_USAGE privileges.

Suppose the provider has:

```text
FINANCE_DB
CUSTOMER_DB
RISK_DB
PUBLISH_DB
```

Create a secure view:

[data-warehouse-diagram:sf-sharing-cross-database]

```sql
CREATE SECURE VIEW PUBLISH_DB.PUBLIC.V_LOAN_RISK AS
SELECT
    L.LOAN_ID,
    L.LOAN_AMOUNT,
    C.CUSTOMER_SEGMENT,
    R.RISK_SCORE
FROM FINANCE_DB.RAW.LOANS L
JOIN CUSTOMER_DB.RAW.CUSTOMERS C
    ON L.CUSTOMER_ID = C.CUSTOMER_ID
JOIN RISK_DB.RAW.RISK_SCORES R
    ON L.LOAN_ID = R.LOAN_ID;
```

Create the share:

```sql
CREATE SHARE LOAN_RISK_SHARE;

GRANT USAGE ON DATABASE PUBLISH_DB
TO SHARE LOAN_RISK_SHARE;
```

Grant reference privileges:

```sql
GRANT REFERENCE_USAGE ON DATABASE FINANCE_DB
TO SHARE LOAN_RISK_SHARE;

GRANT REFERENCE_USAGE ON DATABASE CUSTOMER_DB
TO SHARE LOAN_RISK_SHARE;

GRANT REFERENCE_USAGE ON DATABASE RISK_DB
TO SHARE LOAN_RISK_SHARE;
```

Expose the publishing view:

```sql
GRANT USAGE ON SCHEMA PUBLISH_DB.PUBLIC
TO SHARE LOAN_RISK_SHARE;

GRANT SELECT
ON VIEW PUBLISH_DB.PUBLIC.V_LOAN_RISK
TO SHARE LOAN_RISK_SHARE;
```

The consumer imports PUBLISH_DB through the share but does not receive direct access to the underlying tables.

REFERENCE_USAGE must be granted directly to the share; it cannot be granted to a database role for this cross-database sharing pattern.

## 16. How would you monitor and audit shared data?

Data sharing requires governance, operational monitoring and cost management.

[data-warehouse-diagram:sf-sharing-monitoring]

### 16.1 Monitor configured shares

```sql
SHOW SHARES;

SHOW GRANTS TO SHARE BANK_A_SHARE;

DESCRIBE SHARE BANK_A_SHARE;
```

Use these commands to identify shared objects, authorized consumer accounts and granted privileges.

### 16.2 Monitor reader account compute consumption

The provider can use the READER_ACCOUNT_USAGE schema of the SNOWFLAKE database to inspect supported usage information.

For example:

```sql
SELECT
    READER_ACCOUNT_NAME,
    WAREHOUSE_NAME,
    START_TIME,
    CREDITS_USED
FROM SNOWFLAKE.READER_ACCOUNT_USAGE.WAREHOUSE_METERING_HISTORY
WHERE START_TIME >= DATEADD('day', -7, CURRENT_TIMESTAMP())
ORDER BY START_TIME DESC
LIMIT 100;
```

Monitor credit consumption, warehouse usage, long-running queries and unusual consumption patterns.

### 16.3 Monitor listing auto-fulfillment

For globally distributed listings, Snowflake provides monitoring views such as:

```sql
SELECT
    USAGE_DATE,
    SNOWFLAKE_REGION,
    FULFILLMENT_GROUP_NAME,
    BYTES_TRANSFERRED,
    CREDITS_USED,
    DATABASES,
    LISTINGS
FROM SNOWFLAKE.DATA_SHARING_USAGE.LISTING_AUTO_FULFILLMENT_REFRESH_DAILY
WHERE USAGE_DATE >= DATEADD('day', -30, CURRENT_DATE())
ORDER BY USAGE_DATE DESC
LIMIT 100;
```

This historical view can help investigate refresh consumption, but may lag by up to two days; it cannot establish a 30-minute freshness SLA. Monitor current replication/fulfillment status and a source-to-consumer business timestamp separately. Use the appropriate usage-history source for billing reconciliation. See [refresh-daily view](https://docs.snowflake.com/en/sql-reference/data-sharing-usage/listing-auto-fulfillment-refresh-daily).

### 16.4 Recommended production monitoring

| Metric | Why it matters |
| --- | --- |
| Number of active shares | Detect uncontrolled growth |
| Authorized accounts per share | Identify excessive access |
| Sensitive objects shared | Prevent information exposure |
| Reader account credits | Control provider costs |
| Regional replication lag | Maintain freshness SLA |
| Replication failures | Detect outdated remote datasets |
| Listing consumption | Understand adoption |
| Schema changes | Prevent consumer breakage |
| Expired customer access | Enforce offboarding |
| Tenant isolation test failures | Prevent cross-tenant leakage |

A provider should not assume that it has access to the complete query history of an independent consumer account. Listing usage information, reader-account monitoring and consumer-side audit records have different visibility boundaries.

## 17. What are the performance implications of Secure Data Sharing?

Since consumers use their own virtual warehouses, different consumers can execute analytical workloads without directly competing for the provider's virtual warehouse capacity.

[data-warehouse-diagram:sf-sharing-compute-isolation]

Independent virtual warehouses provide compute-level workload isolation.
However, query performance still depends on:

- Source micro-partition organization.

- Clustering and pruning effectiveness.

- Consumer warehouse size.

- Secure view complexity.

- Row access and masking policies.

- Join cardinality.

- Consumer query patterns.

- Regional replica freshness.

Secure view performance trade-off
Secure views can prevent certain optimizer transformations that could otherwise expose protected information indirectly.

Consequently, a secure view may perform differently from an equivalent non-secure view.

For example:

```sql
CREATE SECURE VIEW V_CUSTOMER_RISK AS
SELECT
    C.CUSTOMER_ID,
    R.RISK_SCORE
FROM CUSTOMERS C
JOIN RISK_SCORES R
    ON C.CUSTOMER_ID = R.CUSTOMER_ID;
```

If consumers repeatedly execute complex queries against this view, the provider could consider maintaining a precomputed, curated table and exposing it through a simpler secure view.

The trade-off is additional provider compute and storage against improved consumer query performance.

## 18. What are the limitations of Secure Data Sharing?

| Limitation | Production implication |
| --- | --- |
| Direct sharing is regional | Replication is required for remote regions |
| Shared objects are read-only | Consumers cannot update provider data |
| Consumer-side Time Travel is restricted | Historical access must be designed separately |
| Imported database cloning is restricted | Consumers cannot directly clone the share |
| Source schema dependencies | Breaking changes may affect consumers |
| Reader account billing | Provider must monitor consumption |
| Data extraction remains possible | Revocation cannot erase previous copies |
| Secure policy overhead | Security can introduce performance costs |
| Cross-region freshness lag | Remote consumers may see older data |
| Provider dependency | Source availability and quality affect consumers |

### Schema evolution example

[data-warehouse-diagram:sf-sharing-contracts]

Suppose a consumer dashboard depends on:

```sql
SELECT OUTSTANDING_AMOUNT
FROM PARTNER_FINANCE_DB.PUBLISH.V_BANK_A_LOANS;
```

If the provider removes or renames OUTSTANDING_AMOUNT, the dashboard can fail.

To manage this, I would introduce versioned data contracts:

```text
PUBLISH.V_LOANS_V1
PUBLISH.V_LOANS_V2
```

The provider should communicate deprecation timelines and allow consumers to migrate before retiring older versions.

## 19. Secure Data Sharing vs Zero-Copy Cloning vs Replication

These three concepts are frequently confused in Snowflake interviews.

| Feature | Secure sharing | Zero-copy cloning | Replication |
| --- | --- | --- | --- |
| Primary objective | Provide data access | Create independent writable environment | Maintain regional copy |
| Initial physical copy | No, for direct sharing | No, for supported native objects | Yes |
| Source changes visible | Yes, for directly shared tables | No | After refresh |
| Consumer can modify object | No | Yes | Secondary generally read-only |
| Storage overhead | Minimal for direct sharing | Increases with divergence | Replicated data storage |
| Cross-account usage | Yes | Not its primary purpose | Yes |
| Common use case | External analytics | Development and testing | Global distribution and DR |

[data-warehouse-diagram:sf-sharing-sharing-cloning-replication]

The fundamental difference is that sharing provides access to an existing dataset, cloning creates an independent logical object that can diverge, and replication maintains a synchronized copy elsewhere.

## 20. Real-world system design: Sharing financial data with 100 banks

### Requirements

Assume a fintech platform has:

| Requirement | Value |
| --- | --- |
| Total dataset | 20 TB |
| Daily data changes | 500 GB |
| External consumers | 100 banks |
| Cloud providers | AWS, Azure, GCP |
| Same-region freshness SLA | Within 5 minutes from the agreed source event/commit boundary |
| Cross-region freshness SLA | Within 30 minutes end to end, including publishing and replication |
| Security | Strict bank-level isolation |
| Sensitive fields | PAN, phone, customer identity |
| Consumer workload | BI, analytics and risk reporting |

### Proposed architecture

[data-warehouse-diagram:sf-sharing-enterprise]

### Architecture decisions

| Design area | Selected approach | Reason |
| --- | --- | --- |
| Source ingestion | Kafka, CDC and batch | Continuous and bulk updates |
| Data storage | Central Snowflake tables | Single source of truth |
| Publishing layer | Dedicated curated database | Limit exposure and replication |
| Tenant isolation | Account-aware policies | Reusable multi-tenant security |
| Sensitive information | Column exclusion and masking | Least-privilege access |
| Same-region sharing | Direct shares | Low operational overhead |
| Global sharing | Private listings | Managed regional fulfillment |
| Non-Snowflake customers | Reader accounts where suitable | Simplified onboarding |
| Compute isolation | Consumer warehouses | Independent resource consumption |
| Cost management | Warehouse monitors plus replication/storage/fulfillment usage | Track costs outside warehouse monitor coverage |
| Schema evolution | Versioned data products | Avoid breaking consumers |

### Production failure scenarios

| Failure | Mitigation |
| --- | --- |
| Bank A sees Bank B's records | Deny-by-default policies and isolation tests |
| Consumer account is compromised | Revoke access and coordinate incident response |
| Regional replication is delayed | Alert on freshness SLA breaches |
| Reader account consumes excessive credits | Suspend warehouse through resource monitor |
| Provider accidentally drops shared view | Controlled deployments and recovery procedures |
| Breaking schema change | Versioned views and compatibility testing |
| Unauthorized geographic replication | Region allowlists and governance approval |
| Sensitive field accidentally exposed | Explicit column projection and automated PII checks |
| Consumer exports sensitive data | Minimize exposed data, contractual controls and clean rooms where appropriate |

The 20 TB, 500 GB/day, 100-bank and freshness figures are design requirements, not measured throughput or guaranteed service levels. Direct sharing reflects committed source data; the ingestion and curated publishing steps must also meet the stated SLA. Test fail-closed tenant behavior, schema compatibility and regional delivery under failures. Reader-account limits, permitted regions and feature support must be checked for the actual topology.

For highly sensitive financial workloads, I would also isolate publishing responsibilities from raw-data administration, enforce approval workflows for share changes and regularly review external consumer access.

## 21. Common interview follow-up questions

| Question | Answer |
| --- | --- |
| Can one share serve multiple consumers? | Yes. |
| Can one consumer receive multiple shares? | Yes. |
| Can a provider revoke access? | Yes. |
| Can consumers modify shared tables? | No. |
| Can consumers join shared and local tables? | Yes. |
| Does direct sharing duplicate storage? | No. |
| Does cross-region sharing require replication? | Yes. |
| Who pays for consumer queries? | Normally the consumer. |
| Who pays for reader account queries? | The provider. |
| Can consumers directly clone imported tables? | No. |
| Can consumers materialize shared query results? | Yes, in a full account with appropriate privileges. |
| Can a share expose multiple source databases? | Yes, through supported cross-database sharing patterns. |
| Are secure views automatically anonymized? | No. |
| Can revocation erase downloaded data? | No. |
| Can imported data be reshared? | Only through supported and explicitly authorized resharing mechanisms; not automatically. |
| Does sharing require a continuously running provider warehouse? | No, not for ordinary direct table sharing. |
| Does sharing provide workload isolation? | Yes, at the consumer compute level. |
| Can a non-Snowflake customer query shared data? | Yes, using a reader account or other supported external sharing mechanisms. |

## 22. Interview-ready answer

Snowflake Secure Data Sharing enables a provider account to expose selected database objects to other Snowflake accounts without physically duplicating data within the same region. It leverages Snowflake's separated storage and compute architecture and centralized metadata-based authorization.

The provider creates a share, grants privileges on selected tables, secure views or database roles, and authorizes specific consumer accounts. Consumers create a read-only database from the share and execute queries using their own virtual warehouses. Consequently, the provider manages source storage and data maintenance, while consumers generally pay for their own query compute.

For consumers without an independent Snowflake subscription, providers can create reader accounts, although the provider is responsible for their compute costs.

Snowflake Listings and Marketplace extend this capability by adding data product discovery, documentation, commercial pricing and global distribution. For cross-region and cross-cloud sharing, Snowflake uses manual replication or Cross-Cloud Auto-Fulfillment, which introduces regional data copies, replication costs and potential freshness delays.

From a production security perspective, I would implement account-level authorization, secure views, row access policies, dynamic masking, shared database roles, least-privilege access, auditing and controlled revocation. For multi-tenant workloads, I would use an account-to-tenant mapping to ensure that every consumer can access only its authorized records.

The biggest architectural advantage is the ability to distribute centrally managed data to multiple independent consumers without building redundant ingestion pipelines or maintaining a separate physical dataset for every customer.

The SQL examples above use fictional account identifiers and illustrative schemas. They have been checked against Snowflake documentation but have not been executed against a live Snowflake environment.
### Official Snowflake documentation

- [Secure Data Sharing overview](https://docs.snowflake.com/en/user-guide/data-sharing-intro)
- [Create and configure shares](https://docs.snowflake.com/en/user-guide/data-sharing-provider)
- [Reader accounts](https://docs.snowflake.com/en/user-guide/data-sharing-reader-create)
- [Cross-region and cross-cloud sharing](https://docs.snowflake.com/en/user-guide/secure-data-sharing-across-regions-platforms)
- [Cross-Cloud Auto-Fulfillment](https://docs.snowflake.com/en/collaboration/provider-listings-auto-fulfillment)
- [Secure objects and access control](https://docs.snowflake.com/en/user-guide/data-sharing-secure-views)
- [Sharing policy-protected data](https://docs.snowflake.com/en/user-guide/data-sharing-policy-protected-data)
