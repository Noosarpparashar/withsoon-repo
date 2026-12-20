# What are Time Travel and Fail-safe in Snowflake?

Snowflake provides two complementary data protection mechanisms that help recover historical data following accidental deletion, incorrect updates, application failures, and other data loss incidents.

## 1. What are Time Travel and Fail-safe in Snowflake?

- **Time Travel:** A user-controlled mechanism that allows users to access, query, clone, and recover historical data within a configurable retention period.
- **Fail-safe:** A Snowflake-managed disaster recovery mechanism that provides an additional, non-configurable seven-day recovery period for eligible data after its Time Travel retention period ends.

Unlike traditional databases, where recovery frequently involves restoring backups and replaying transaction logs, Snowflake uses immutable micro-partitions and historical metadata to maintain previous versions of data.

### Data protection lifecycle

Lifecycle of eligible historical data in a standard permanent table, assuming no other reference or retention requirement delays the transition.

[data-warehouse-diagram:sf-history-lifecycle]

Time Travel supports three primary operations:

| Operation          | Purpose                                      |
| ------------------ | -------------------------------------------- |
| Historical queries | Query data as it existed at an earlier point |
| Historical cloning | Create a table from a previous data version  |
| UNDROP             | Restore accidentally dropped objects         |

Fail-safe, in contrast, does not provide direct SQL access to historical data.

## 2. How does Time Travel work with immutable micro-partitions?

Snowflake stores table data in compressed, columnar storage units called **micro-partitions**, typically containing 50–500 MB of uncompressed data.

Micro-partitions are immutable. Once created, their contents are not modified in place.

When an UPDATE, DELETE, or MERGE operation changes existing data, Snowflake creates new micro-partitions as necessary and maintains the historical data required to reconstruct earlier table states.

### Example

The snippets are independent teaching scenarios, not one deployment script. Create the stated tables/schemas, load the presented fixtures, select the correct account context and use approved privileges. Extended retention examples require Enterprise Edition or higher. Section 7 starts again from the four-row initial employee fixture; it does not continue the earlier 75,000 salary update. Types and unique tenant/business keys must match real source contracts.

Consider an employee table:

```sql
CREATE TABLE employees (
    employee_id INT,
    employee_name VARCHAR,
    salary NUMBER
);
```

Initial data:

| Employee ID | Name  | Salary |
| ----------- | ----- | ------ |
| 101         | Rahul | 50000  |
| 102         | Aman  | 60000  |
| 103         | Priya | 70000  |
| 104         | Neha  | 80000  |

Assume Snowflake stores this data in two micro-partitions for illustration.

Now execute:

```sql
UPDATE employees
SET salary = 75000
WHERE employee_id = 102;
```

### What happens internally?

Conceptual illustration of copy-on-write storage and historical version references.

[data-warehouse-diagram:sf-history-micro-partitions]

Snowflake performs the following operations:

1. Identifies the micro-partitions containing affected records.
2. Generates new storage for the modified data.
3. Updates table metadata to reference the current data version.
4. Preserves the historical information required for earlier versions.
5. Reuses unaffected micro-partitions.

When a historical query is submitted, Snowflake resolves the relevant historical version using metadata and accesses the corresponding historical data.

| Table version | Micro-partition references |
| ------------- | -------------------------- |
| Before UPDATE | P1, P2                     |
| After UPDATE  | P3, P2                     |

### Why is this architecture beneficial?

- No need to create an entire table backup for every update.
- Historical versions can share unchanged data.
- Historical queries do not ordinarily require restoring the entire database.
- Concurrent transactions can access consistent data versions.
- Zero-copy cloning becomes possible.
- Historical data management is handled automatically.

The example is a simplified conceptual representation. Actual micro-partition layout and physical storage optimization are managed internally by Snowflake.

## 3. How do you configure Time Travel retention periods?

Snowflake uses the following parameter:

```text
DATA_RETENTION_TIME_IN_DAYS
```

It can be configured at multiple levels.

[data-warehouse-diagram:sf-history-retention-inheritance]

Retention settings are inherited unless explicitly overridden at a lower level, subject to account-level minimum retention.

### 3.1 Account-level configuration

```sql
ALTER ACCOUNT
SET DATA_RETENTION_TIME_IN_DAYS = 7;
```

### 3.2 Database-level configuration

```sql
ALTER DATABASE analytics_db
SET DATA_RETENTION_TIME_IN_DAYS = 14;
```

### 3.3 Schema-level configuration

```sql
ALTER SCHEMA analytics_db.finance
SET DATA_RETENTION_TIME_IN_DAYS = 30;
```

### 3.4 Table-level configuration

During table creation:

```sql
CREATE TABLE financial_transactions (
    transaction_id NUMBER,
    customer_id NUMBER,
    amount NUMBER(18,2),
    transaction_date TIMESTAMP_NTZ
)
DATA_RETENTION_TIME_IN_DAYS = 90;
```

For an existing table:

```sql
ALTER TABLE financial_transactions
SET DATA_RETENTION_TIME_IN_DAYS = 30;
```

These examples use extended retention, which requires Enterprise Edition or higher for permanent tables.

### Retention limits by Snowflake edition

| Edition                   | Default retention | Maximum for permanent tables |
| ------------------------- | ----------------- | ---------------------------- |
| Standard                  | 1 day             | 1 day                        |
| Enterprise                | 1 day             | 90 days                      |
| Business Critical         | 1 day             | 90 days                      |
| Virtual Private Snowflake | 1 day             | 90 days                      |

### 3.5 Checking retention settings

```sql
SHOW PARAMETERS LIKE 'DATA_RETENTION_TIME_IN_DAYS'
IN TABLE financial_transactions;
```

Alternatively:

```sql
SHOW TABLES IN SCHEMA analytics_db.finance;
```

Inspect the `retention_time` column.

### 3.6 Enforcing minimum retention

An administrator can enforce minimum retention at the account level:

```sql
ALTER ACCOUNT
SET MIN_DATA_RETENTION_TIME_IN_DAYS = 7;
```

For supported permanent objects, effective retention is determined by:

**Effective retention = max(configured retention, account minimum retention)**

For example, if a permanent table is configured for one day but the account minimum is seven days, effective retention is seven days. This minimum does not apply to transient or temporary tables. Zero-retention permanent-table examples later assume no overriding positive minimum or stream-driven extension. See [retention parameters](https://docs.snowflake.com/en/sql-reference/parameters#min-data-retention-time-in-days).

### What happens if retention is changed?

Suppose retention changes from 30 days to seven days.

Historical versions that are already older than the new retention window become eligible to transition into Fail-safe.

Conversely, increasing retention from seven days to 30 days does not bring back historical data that has already left Time Travel.

[data-warehouse-diagram:sf-history-retention-change]

**Retention changes should therefore be treated as production configuration changes rather than ordinary performance tuning.**

## 4. How do retention periods influence storage costs?

Snowflake charges for historical data storage in addition to active table storage.

Conceptually:

**Storage model = active data + Time Travel data + Fail-safe data + other retained data**

Other retained storage can include data referenced by clones or backups. This conceptual list is not an account invoice calculation: applicable archive tiers, staged files and specialized storage need separate accounting. Do not add overlapping attribution measures.

The actual historical storage cost depends on several factors:

- Volume of data being modified or deleted.
- Frequency of updates.
- Time Travel retention period.
- Table type.
- Compression efficiency.
- Micro-partition rewrites.
- Reclustering operations.
- Historical data referenced by clones.

### 4.1 Does 90-day retention mean storing 90 copies of a table?

**No.**

Snowflake does not automatically maintain a separate full copy of the table every day.

If a 10 TB table remains completely unchanged for 90 days, Time Travel does not create 900 TB of historical data.

However, if the entire table is repeatedly truncated and reloaded, substantial historical storage can accumulate.

### 4.2 Numerical example

Assume:

| Parameter                                     | Value   |
| --------------------------------------------- | ------- |
| Active table size                             | 10 TB   |
| Additional historical storage generated daily | 0.5 TB  |
| Time Travel retention                         | 30 days |
| Fail-safe retention                           | 7 days  |

Under a simplified steady-state model:

**Time Travel storage:**

**0.5 TB/day × 30 days = 15 TB**

**Fail-safe storage:**

**0.5 TB/day × 7 days = 3.5 TB**

**Total storage:**

**10 TB + 15 TB + 3.5 TB = 28.5 TB**

[data-warehouse-diagram:sf-history-storage-model]

### Impact of different retention periods

| Time Travel retention | Active | Historical including Fail-safe | Total   |
| --------------------- | ------ | ------------------------------ | ------- |
| 0 days                | 10 TB  | 3.5 TB                         | 13.5 TB |
| 1 day                 | 10 TB  | 4 TB                           | 14 TB   |
| 7 days                | 10 TB  | 7 TB                           | 17 TB   |
| 30 days               | 10 TB  | 18.5 TB                        | 28.5 TB |
| 90 days               | 10 TB  | 48.5 TB                        | 58.5 TB |

### Worked storage cost estimate

The same hypothetical permanent-table model uses 10 TB active storage, 0.5 TB/day newly retained historical partition data, 30 days of Time Travel and seven days of Fail-safe. At an assumed USD 25/TB/month, 28.5 TB × USD 25 = USD 712.50/month. This is explanatory arithmetic, not a vendor quote or measured bill.

For a transient table with one-day retention, the same simplified model would use 10.5 TB and USD 262.50/month, with no Fail-safe. Thirty-day retention is not a valid transient-table input. At zero-day transient retention, the model has only the 10 TB active baseline, subject to asynchronous reclamation and other references.

The model assumes constant daily historical storage generation at steady state, no extra clone/backup retention and no archive/compute charges.

Actual historical bytes depend on storage optimizations and physical data changes, not simply the percentage of logical rows updated.

### 4.3 Operations that can significantly increase historical storage

| Operation                        | Potential storage impact                         |
| -------------------------------- | ------------------------------------------------ |
| INSERT into an append-only table | Usually low historical overhead                  |
| UPDATE                           | Retains historical modified data                 |
| DELETE                           | Retains deleted data during applicable retention |
| MERGE                            | Depends on insert, update and delete volumes     |
| TRUNCATE                         | Can retain the entire previous table             |
| DROP TABLE                       | Retains the dropped table where applicable       |
| CREATE OR REPLACE TABLE          | Retains the previous object where applicable     |
| Automatic clustering             | Generates new micro-partitions                   |
| Frequent full-table reloads      | Potentially very high                            |

### Production example

Suppose a 5 TB fact table is truncated and reloaded every day.

```sql
TRUNCATE TABLE fact_transactions;

INSERT INTO fact_transactions
SELECT *
FROM staging_transactions;
```

With 30 days of Time Travel and seven days of Fail-safe, repeated full replacements could result in substantial storage amplification.

A better approach, when relatively little data changes, would be:

```sql
MERGE INTO fact_transactions t
USING staging_transactions s
ON t.transaction_id = s.transaction_id

WHEN MATCHED
AND t.row_hash IS DISTINCT FROM s.row_hash
THEN UPDATE SET
    t.amount = s.amount,
    t.status = s.status,
    t.row_hash = s.row_hash

WHEN NOT MATCHED THEN
INSERT (
    transaction_id,
    amount,
    status,
    row_hash
)
VALUES (
    s.transaction_id,
    s.amount,
    s.status,
    s.row_hash
);
```

This avoids rewriting unchanged records when row_hash reliably covers the intended business attributes. The simplified MERGE does not implement missing-source deletes, source-version checks or CDC conflict handling. Deduplicate the source to one valid row per complete business key and enforce deterministic null/type/hash rules; test equivalence to the intended full-load semantics.

Benefits include reduced compute consumption, fewer unnecessary storage rewrites, less historical storage growth, and faster incremental processing.

## 5. How do permanent, transient, and temporary tables differ?

Snowflake provides three standard table persistence types.

| Feature                     | Permanent                  | Transient                | Temporary                  |
| --------------------------- | -------------------------- | ------------------------ | -------------------------- |
| Default table type          | Yes                        | No                       | No                         |
| Lifetime                    | Until explicitly dropped   | Until explicitly dropped | Current session            |
| Accessible across sessions  | Yes                        | Yes                      | No                         |
| Default Time Travel         | 1 day                      | 1 day                    | 1 day, limited by lifetime |
| Maximum Time Travel         | 90 days, edition dependent | 1 day                    | 1 day, limited by lifetime |
| Fail-safe                   | 7 days                     | None                     | None                       |
| Active storage charges      | Yes                        | Yes                      | Yes                        |
| Historical storage charges  | Yes                        | Limited                  | Limited                    |
| Recovery after session ends | Yes                        | Yes                      | No                         |
| Typical use case            | Production data            | Intermediate ETL data    | Session-level processing   |

### 5.1 Permanent tables

Permanent tables are the default Snowflake table type.

```sql
CREATE TABLE fact_transactions (
    transaction_id NUMBER,
    customer_id NUMBER,
    amount NUMBER(18,2)
)
DATA_RETENTION_TIME_IN_DAYS = 30;
```

They are suitable for critical, long-lived business data.

Examples include customer master data, financial transactions, fact tables, regulatory datasets, billing information, and production reporting tables.

**Advantages:**

- Extended Time Travel support.
- Fail-safe protection.
- Better recovery capabilities.
- Suitable for data that is difficult or expensive to reconstruct.

**Disadvantages:**

- Higher potential historical storage costs.
- Mandatory Fail-safe retention for eligible data.
- High-churn workloads can generate significant storage overhead.

### 5.2 Transient tables

Transient tables persist across sessions but do not have Fail-safe protection.

```sql
CREATE TRANSIENT TABLE staging_transactions (
    transaction_id NUMBER,
    amount NUMBER(18,2),
    load_timestamp TIMESTAMP_NTZ
)
DATA_RETENTION_TIME_IN_DAYS = 1;
```

You can also disable Time Travel:

```sql
CREATE TRANSIENT TABLE intermediate_results (
    customer_id NUMBER,
    total_amount NUMBER(18,2)
)
DATA_RETENTION_TIME_IN_DAYS = 0;
```

Typical use cases include ETL staging tables, intermediate transformations, deduplication work tables, reconstructable data marts, and temporary ingestion buffers shared between pipeline jobs.

Consider an ingestion pipeline:

[data-warehouse-diagram:sf-history-staging-pipeline]

If a staging table is lost, it can be recreated from S3. Therefore, retaining multiple days of historical staging data may not provide enough business value to justify the cost.

You can also create an entire transient schema:

```sql
CREATE TRANSIENT SCHEMA analytics_db.staging
DATA_RETENTION_TIME_IN_DAYS = 1;
```

Tables created inside a transient schema are transient.

**Important:** Transient does not mean automatically deleted. You must explicitly drop transient objects when no longer required.

### 5.3 Temporary tables

Temporary tables exist only within the session that creates them.

```sql
CREATE TEMPORARY TABLE temp_customer_totals AS
SELECT
    customer_id,
    SUM(amount) AS total_amount
FROM fact_transactions
GROUP BY customer_id;
```

The creating session can access this table:

```sql
SELECT *
FROM temp_customer_totals;
```

Another session cannot access it.

When the original session ends, Snowflake removes the temporary table. Its data is no longer recoverable.

Suitable use cases include session-specific calculations, stored procedure intermediate data, ad hoc transformations, and intermediate joins.

### Production considerations for temporary tables

- They still consume billable storage while they exist.
- Long-running sessions can retain large temporary datasets unnecessarily.
- A temporary table can shadow a permanent table with the same name in the same schema.
- Explicitly drop large temporary tables after processing.
- Avoid temporary tables when different Airflow tasks or independent JDBC connections need to access the same intermediate results.

For example, separate Airflow-task sessions cannot share an ordinary session temporary table. A controlled transient table can work if jobs also coordinate run-specific names/keys, permissions and cleanup.

[data-warehouse-diagram:sf-history-temporary-sessions]

### Recommended table selection

| Dataset                          | Table type               | Illustrative retention |
| -------------------------------- | ------------------------ | ---------------------- |
| Financial transaction fact       | Permanent                | 30–90 days             |
| Customer master                  | Permanent                | 14–30 days             |
| Business-critical reporting mart | Permanent                | 7–30 days              |
| Reconstructable staging data     | Transient                | 0–1 day                |
| CDC intermediate data            | Transient, if replayable | 1 day                  |
| Session-specific calculations    | Temporary                | 0–1 day                |
| ETL work table                   | Transient or temporary   | 0–1 day                |

These retention periods are design recommendations, not Snowflake requirements. Actual values should depend on recovery objectives, replay capabilities, compliance, and storage costs.

## 6. How would you recover an accidentally dropped table?

Snowflake provides the `UNDROP TABLE` command.

[data-warehouse-diagram:sf-history-undrop]

Consider a production table:

```sql
CREATE TABLE production.finance.transactions (
    transaction_id NUMBER,
    customer_id NUMBER,
    amount NUMBER(18,2)
)
DATA_RETENTION_TIME_IN_DAYS = 7;
```

An engineer accidentally executes:

```sql
DROP TABLE production.finance.transactions;
```

The table becomes inaccessible through ordinary queries, but its recoverable historical state remains available during Time Travel.

### Step 1: Identify the dropped table

```sql
SHOW TABLES HISTORY LIKE 'TRANSACTIONS'
IN SCHEMA production.finance;
```

This allows you to inspect historical table entries and their deletion timestamps.

### Step 2: Restore the table

```sql
UNDROP TABLE production.finance.transactions;
```

Snowflake restores the table to its state immediately before it was dropped.

### Step 3: Validate the restored data

```sql
SELECT COUNT(*)
FROM production.finance.transactions;
```

```sql
SELECT
    MIN(transaction_id),
    MAX(transaction_id),
    SUM(amount)
FROM production.finance.transactions;
```

Additional validation should include schema checks, permissions, business totals, downstream dependencies, and data quality rules.

### Step 4: Resume affected pipelines

After validation:

- Resume suspended ingestion jobs.
- Reconcile transactions generated during downtime.
- Verify Streams, Tasks and dependent objects.
- Refresh downstream dashboards where necessary.
- Confirm that no events have been skipped or processed twice.

### 6.1 What if another table with the same name already exists?

Suppose an engineer accidentally drops the production table and creates another table with the same name.

```sql
DROP TABLE production.finance.transactions;

CREATE TABLE production.finance.transactions (
    transaction_id NUMBER,
    amount NUMBER
);
```

The following command fails because the name is already in use:

```sql
UNDROP TABLE production.finance.transactions;
```

Instead, preserve the replacement table by renaming it.

```sql
ALTER TABLE production.finance.transactions
RENAME TO production.finance.transactions_replacement;
```

Then restore the original table.

```sql
UNDROP TABLE production.finance.transactions;
```

Afterward, reconcile any valid data ingested into the replacement table. Coordinate writers and downstream references during rename/restore; do not discard the replacement before that reconciliation.

[data-warehouse-diagram:sf-history-name-collision]

### 6.2 What if multiple versions of the same table were dropped?

You can identify the exact dropped object using its Snowflake-generated table ID.

```sql
SELECT
    table_id,
    table_name,
    created,
    deleted
FROM SNOWFLAKE.ACCOUNT_USAGE.TABLES
WHERE table_catalog = 'PRODUCTION'
  AND table_schema = 'FINANCE'
  AND table_name = 'TRANSACTIONS'
  AND deleted IS NOT NULL
ORDER BY deleted DESC;
```

Then restore the intended version using its ID:

```sql
UNDROP TABLE IDENTIFIER(12345678);
```

Here, `12345678` is an illustrative table ID. This is the special UNDROP-by-system-ID form, not a general way to use a numeric table ID in arbitrary SQL. The original parent must exist and the original name must be free. Hybrid tables have separate recovery limitations; do not apply the standard-table UNDROP example blindly. See [UNDROP TABLE](https://docs.snowflake.com/en/sql-reference/sql/undrop-table).

Without an explicit ID, `UNDROP TABLE` restores the most recently dropped eligible version.

The Account Usage view can have reporting latency, so immediate incident investigation should also use `SHOW TABLES HISTORY`. The destination schema must exist and the recovery role must have the required privileges.

### 6.3 Can you recover dropped schemas and databases?

Yes, for supported objects within their Time Travel retention.

```sql
UNDROP SCHEMA production.finance;
```

```sql
UNDROP DATABASE production;
```

If an entire parent database or schema has been dropped, restore the necessary parent objects before attempting recovery of individual tables.

### 6.4 What happens after Time Travel expires?

| Table type | Recovery after Time Travel                                |
| ---------- | --------------------------------------------------------- |
| Permanent  | Contact Snowflake Support for eligible Fail-safe recovery |
| Transient  | No native historical recovery                             |
| Temporary  | No Fail-safe recovery                                     |

For transient and temporary tables, recovery would require another independent copy, source replay, or rebuilding the data.

## 7. Can you query a table as it existed before an update?

Yes. This is one of the most powerful capabilities of Time Travel.

Snowflake provides two SQL clauses:

```text
AT (...)
```

```text
BEFORE (...)
```

These clauses can use three primary historical reference mechanisms.

| Parameter   | Purpose                                            |
| ----------- | -------------------------------------------------- |
| `TIMESTAMP` | Access data at a specific time                     |
| `OFFSET`    | Access data a specified number of seconds ago      |
| `STATEMENT` | Access data relative to a SQL statement's query ID |

### 7.1 Query using TIMESTAMP

```sql
SELECT *
FROM employees
AT (
    TIMESTAMP =>
    '2026-12-12 08:00:00 +05:30'::TIMESTAMP_TZ
);
```

This retrieves the historical table state at the specified timestamp.

### 7.2 Query using OFFSET

Query the table as it existed one hour ago:

```sql
SELECT *
FROM employees
AT (OFFSET => -3600);
```

Query the table as it existed six hours ago:

```sql
SELECT *
FROM employees
AT (OFFSET => -60 * 60 * 6);
```

The offset is expressed in seconds.

### 7.3 Query using STATEMENT

Suppose an engineer accidentally executes:

```sql
UPDATE employees
SET salary = 0;
```

Every employee's salary becomes zero.

Current data:

| Employee ID | Name  | Salary |
| ----------- | ----- | ------ |
| 101         | Rahul | 0      |
| 102         | Aman  | 0      |
| 103         | Priya | 0      |
| 104         | Neha  | 0      |

Capture the query ID in the same session immediately after the successful, committed update, before an intervening command changes LAST_QUERY_ID(). Prefer retaining the submitted statement ID in application/incident logs. If the bad DML is still uncommitted in your transaction, use ROLLBACK instead.

```sql
SET bad_query_id = LAST_QUERY_ID();
```

Retrieve the historical data:

```sql
SELECT *
FROM employees
BEFORE (STATEMENT => $bad_query_id);
```

Historical result for the reset four-row fixture:

| Employee ID | Name  | Salary |
| ----------- | ----- | ------ |
| 101         | Rahul | 50000  |
| 102         | Aman  | 60000  |
| 103         | Priya | 70000  |
| 104         | Neha  | 80000  |

If the query ID is no longer readily available, search Query History and verify the exact object, user, transaction and outcome. This candidate search can lag and must not automatically select an incident statement.

```sql
SELECT
    query_id,
    query_text,
    user_name,
    start_time,
    end_time
FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
WHERE start_time >= DATEADD('hour', -24, CURRENT_TIMESTAMP())
  AND UPPER(query_type) = 'UPDATE'
  AND LOWER(execution_status) = 'success'
  AND query_text ILIKE '%EMPLOYEES%'
ORDER BY start_time DESC;
```

### 7.4 Difference between AT and BEFORE

[data-warehouse-diagram:sf-history-boundaries]

| Clause   | Behavior                                              |
| -------- | ----------------------------------------------------- |
| `AT`     | Includes changes at the specified historical boundary |
| `BEFORE` | Excludes changes at the specified historical boundary |

For recovering from an incorrect SQL statement, `BEFORE (STATEMENT => query_id)` is particularly useful.

### Important limitations

- The requested historical point must be available within Time Travel.
- The `STATEMENT` parameter supports query IDs from the previous 14 days. For older history, use a timestamp if retention allows.
- Historical SELECT queries use the current table schema, not necessarily the exact historical schema.
- `BEFORE(STATEMENT ...)` references the state immediately before the relevant completion boundary, not necessarily the start of a long-running statement. Other concurrently committed changes can appear in the results.
- Querying historical data does not automatically modify the current table.

## 8. How would you restore data after an incorrect UPDATE or DELETE?

There are three common recovery approaches.

### 8.1 Approach 1: Selectively restore affected records

This is generally preferable when valid transactions have occurred after the incident.

First, create a recovery table from the historical state:

```sql
CREATE TABLE employees_recovery
CLONE employees
BEFORE (STATEMENT => $bad_query_id);
```

Then compare the current and historical states:

```sql
SELECT
    e.employee_id,
    e.salary AS current_salary,
    r.salary AS previous_salary
FROM employees e
JOIN employees_recovery r
    ON e.employee_id = r.employee_id
WHERE e.salary IS DISTINCT FROM r.salary;
```

Restore only the affected records:

```sql
MERGE INTO employees e
USING employees_recovery r
ON e.employee_id = r.employee_id

WHEN MATCHED AND e.salary = 0
THEN UPDATE SET
    e.salary = r.salary;
```

In production, use a verified set of affected record IDs rather than relying only on a condition such as `salary = 0`.

The intention is to preserve unrelated valid work. A salary = 0 predicate alone cannot prove that: use a verified affected-key set plus an appropriate expected-current-version/value guard, and coordinate concurrent writers. The sample is not a complete incident repair transaction.

[data-warehouse-diagram:sf-history-selective-repair]

### 8.2 Approach 2: Recover accidentally deleted records

Suppose the following query accidentally deletes active customers:

```sql
DELETE FROM customers
WHERE status = 'ACTIVE';
```

Capture the query ID:

```sql
SET bad_delete_id = LAST_QUERY_ID();
```

Create a historical clone:

```sql
CREATE TABLE customers_recovery
CLONE customers
BEFORE (STATEMENT => $bad_delete_id);
```

Restore missing records:

```sql
INSERT INTO customers (
    customer_id,
    customer_name,
    status
)
SELECT
    r.customer_id,
    r.customer_name,
    r.status
FROM customers_recovery r
WHERE r.status = 'ACTIVE'
  AND NOT EXISTS (
      SELECT 1
      FROM customers c
      WHERE c.customer_id = r.customer_id
  );
```

This makes the recovery logically idempotent, assuming unique customer IDs and controlled concurrent writes.

Running the statement repeatedly should not insert customers that already exist.

Investigate later legitimate deletes before repair. Restore only the verified incident-deleted key set; NOT EXISTS alone cannot distinguish those records from intentionally deleted customers. Under concurrency it also does not enforce uniqueness by itself.

[data-warehouse-diagram:sf-history-delete-repair]

### 8.3 Approach 3: Restore the entire table using a historical clone

If the entire table is corrupted and no valid subsequent modifications need to be retained:

```sql
CREATE TABLE employees_restored
CLONE employees
BEFORE (STATEMENT => $bad_query_id);
```

Validate the restored table:

```sql
SELECT COUNT(*)
FROM employees_restored;
```

Then perform an atomic table-name swap:

```sql
ALTER TABLE employees
SWAP WITH employees_restored;
```

After the swap:

| Table name           | Contents                  |
| -------------------- | ------------------------- |
| `employees`          | Recovered historical data |
| `employees_restored` | Previously corrupted data |

This preserves the corrupted version temporarily for investigation.

[data-warehouse-diagram:sf-history-swap]

### Recovery approach comparison

| Approach               | Advantages                          | Disadvantages                                             |
| ---------------------- | ----------------------------------- | --------------------------------------------------------- |
| Selective MERGE        | Preserves unrelated valid changes   | Requires accurate affected-record identification          |
| INSERT deleted records | Targeted and potentially idempotent | Must distinguish legitimate later deletions               |
| Full clone and swap    | Fast whole-table recovery           | Can lose valid subsequent changes and affect dependencies |
| Source replay          | Reconstructs data independently     | Potentially expensive and time-consuming                  |

**Production warning:** A table swap changes which underlying table object is associated with each name. Do not assume grants, Streams, object IDs, policies, and downstream integrations will automatically behave as intended. Validate them before cutover.

## 9. How does zero-copy cloning work with Time Travel?

Zero-copy cloning allows Snowflake to create an independent logical copy of a table without initially duplicating its existing data.

```sql
CREATE TABLE transactions_backup
CLONE transactions;
```

You can also clone a historical version:

```sql
CREATE TABLE transactions_backup
CLONE transactions
AT (OFFSET => -3600);
```

### Internal architecture

Initially, both tables reference the same physical data.

[data-warehouse-diagram:sf-history-historical-clone]

If the clone is modified, new storage is generated for its changed data while unchanged storage remains shared.

This provides logical independence without requiring immediate full duplication.

### Production use cases

- Creating development and testing environments.
- Preserving data before a risky deployment.
- Investigating historical data quality issues.
- Comparing current and previous table versions.
- Testing a large MERGE operation before executing it in production.
- Recovering from accidental DML operations.

### Cloning storage considerations

Zero-copy does not mean permanently zero cost.

When the original table or clone changes, additional storage can accumulate. A clone can also keep underlying data referenced after the original table has been modified or dropped.

Long-lived clones should therefore be monitored and removed when no longer needed.

## 10. What is Fail-safe in Snowflake?

Fail-safe is an additional data protection mechanism intended for exceptional recovery scenarios.

For eligible permanent-table data, Snowflake provides a seven-day Fail-safe period after Time Travel expires.

### Example recovery timeline

Suppose:

- Time Travel retention: seven days.
- A permanent table is dropped on December 1 at 10 AM.
- No independent retention requirement affects its lifecycle.

[data-warehouse-diagram:sf-history-failsafe-timeline]

After December 15, the data would ordinarily no longer be recoverable through either mechanism.

### Characteristics of Fail-safe

- Fixed seven-day recovery window.
- Not configurable.
- Cannot be accessed using ordinary SQL commands.
- Intended as a last-resort recovery service.
- Requires contacting Snowflake Support.
- Recovery is best effort rather than guaranteed.
- Recovery operations can incur Snowflake-managed serverless compute charges.
- Not available for transient or temporary tables.

Current documented eligibility excludes Fail-safe recovery for tables containing data ingested through the Snowpipe Streaming classic architecture. Check the actual ingestion architecture and table type rather than assuming every permanent table is recoverable. Recovery can use billable serverless compute; it is not a free, guaranteed failover service. See [Fail-safe eligibility and billing](https://docs.snowflake.com/en/user-guide/data-failsafe).

### What happens when Time Travel is disabled?

Consider:

```sql
CREATE TABLE transactions (
    transaction_id NUMBER,
    amount NUMBER(18,2)
)
DATA_RETENTION_TIME_IN_DAYS = 0;
```

This is still a permanent table.

Disabling Time Travel does not disable its applicable Fail-safe protection.

The lifecycle becomes:

[data-warehouse-diagram:sf-history-zero-retention]

However, the user cannot use Time Travel to query or restore the previous version.

For a transient table with zero-day retention, neither historical Time Travel recovery nor Fail-safe is available.

## 11. What is the difference between user-controlled recovery and Fail-safe recovery?

| Feature                 | Time Travel                                         | Fail-safe                     |
| ----------------------- | --------------------------------------------------- | ----------------------------- |
| Primary purpose         | Operational data recovery                           | Exceptional disaster recovery |
| Controlled by           | Customer                                            | Snowflake                     |
| Duration                | 0–90 days, depending on edition and type            | 7 days                        |
| Configurable            | Yes                                                 | No                            |
| SQL access              | Yes                                                 | No                            |
| Historical SELECT       | Supported                                           | Not supported                 |
| Historical cloning      | Supported                                           | Not supported                 |
| UNDROP                  | Supported                                           | Not directly supported        |
| Support ticket required | No                                                  | Yes                           |
| Recovery speed          | Often fast, depending on operation                  | Can take hours or days        |
| Recovery guarantee      | Supported within applicable availability and limits | Best effort                   |
| Permanent tables        | Supported                                           | Supported for eligible data   |
| Transient tables        | Up to one day                                       | Not supported                 |
| Temporary tables        | Limited by session lifetime                         | Not supported                 |
| Storage charges         | Yes                                                 | Yes                           |

### How would you perform Fail-safe recovery?

Suppose a critical financial table was dropped ten days ago and its Time Travel retention was seven days.

The table may still be inside its Fail-safe recovery window.

[data-warehouse-diagram:sf-history-support-recovery]

The recovery procedure would be:

1. Confirm that the table was permanent and its data is eligible.
2. Determine the deletion timestamp and configured retention.
3. Check whether any independent backup or source replay is available.
4. Open a high-priority Snowflake Support case.
5. Provide the account identifier, object name, incident timestamp, relevant query IDs, and desired recovery point.
6. Coordinate recovery with Snowflake Support.
7. Validate recovered records and reconcile any subsequent transactions.
8. Resume production workloads after data quality and consistency checks.

Fail-safe should not be used as the primary recovery mechanism for applications with strict recovery time objectives.

## 12. How would you monitor Time Travel and Fail-safe storage in production?

Snowflake provides the following important views:

| Monitoring view                | Purpose                                          |
| ------------------------------ | ------------------------------------------------ |
| `TABLE_STORAGE_METRICS`        | Table-level storage breakdown                    |
| `STORAGE_USAGE`                | Account-level historical storage usage           |
| `QUERY_HISTORY`                | Identify operations responsible for data changes |
| `AUTOMATIC_CLUSTERING_HISTORY` | Investigate reclustering activity                |
| `TABLES`                       | Table metadata and dropped-object history        |

### 12.1 Monitor historical storage by table

```sql
SELECT
    table_catalog,
    table_schema,
    table_name,

    ROUND(
        active_bytes / POWER(1024, 3), 2
    ) AS active_gib,

    ROUND(
        time_travel_bytes / POWER(1024, 3), 2
    ) AS time_travel_gib,

    ROUND(
        failsafe_bytes / POWER(1024, 3), 2
    ) AS failsafe_gib,

    ROUND(
        retained_for_clone_bytes / POWER(1024, 3), 2
    ) AS retained_gib

FROM SNOWFLAKE.ACCOUNT_USAGE.TABLE_STORAGE_METRICS

ORDER BY
    time_travel_bytes + failsafe_bytes DESC;
```

Example output:

| Table             | Active    | Time Travel | Fail-safe | Retained |
| ----------------- | --------- | ----------- | --------- | -------- |
| FACT_TRANSACTIONS | 5,000 GiB | 8,000 GiB   | 2,000 GiB | 500 GiB  |
| STG_CUSTOMERS     | 500 GiB   | 100 GiB     | 0 GiB     | 0 GiB    |
| DIM_CUSTOMERS     | 100 GiB   | 300 GiB     | 70 GiB    | 0 GiB    |

[data-warehouse-diagram:sf-history-storage-metrics]

Here, `FACT_TRANSACTIONS` deserves investigation because its historical storage exceeds its active storage.

Retained bytes can include clones or supported backups. These displayed categories omit applicable archive columns; attribution can remain with a dropped/source object, so inspect clone groups and dropped entries instead of equating a clone's visible size with bytes billed to it.

### 12.2 Calculate historical storage amplification

A useful metric is:

**Historical storage ratio = (Time Travel bytes + Fail-safe bytes) / active bytes**

```sql
SELECT
    table_catalog,
    table_schema,
    table_name,

    ROUND(
        (time_travel_bytes + failsafe_bytes)
        / NULLIF(active_bytes, 0),
        2
    ) AS historical_storage_ratio

FROM SNOWFLAKE.ACCOUNT_USAGE.TABLE_STORAGE_METRICS

WHERE active_bytes > 0

ORDER BY historical_storage_ratio DESC;
```

Illustrative results:

| Table             | Historical storage ratio |
| ----------------- | ------------------------ |
| DIM_CUSTOMERS     | 3.70                     |
| FACT_TRANSACTIONS | 2.00                     |
| STG_CUSTOMERS     | 0.20                     |

A ratio of 3.70 means the displayed historical Time Travel and Fail-safe storage is 3.7 times the attributed active storage. Active_bytes = 0 rows are excluded from this ratio, so separately investigate dropped or zero-active objects with retained costs.

[data-warehouse-diagram:sf-history-storage-ratio]

This is not necessarily a problem if the table requires extended retention, but it should be understood and justified.

### 12.3 Monitor account storage trends

```sql
SELECT
    usage_date,

    ROUND(
        storage_bytes / POWER(1024, 4), 2
    ) AS table_storage_tib,

    ROUND(
        failsafe_bytes / POWER(1024, 4), 2
    ) AS failsafe_tib

FROM SNOWFLAKE.ACCOUNT_USAGE.STORAGE_USAGE

WHERE usage_date >= DATEADD('day', -30, CURRENT_DATE())

ORDER BY usage_date;
```

The account STORAGE_USAGE query returns historical average usage, not instantaneous demand or an exact invoice reconciliation. It does not display every storage class (such as stages, hybrid or applicable archive tiers). Use current operational signals for urgent incidents.

### Recommended alerts

| Metric                                | Illustrative alert threshold |
| ------------------------------------- | ---------------------------- |
| Daily storage growth                  | Above 20%                    |
| Historical-to-active ratio            | Above 2×                     |
| Unexpected table drop                 | Immediate                    |
| Reduction in critical table retention | Immediate                    |
| Large unused clone                    | Above 30 days                |
| Full-table replacement                | Unexpected execution         |
| Excessive reclustering                | Above workload baseline      |

These thresholds should be tuned to the workload rather than applied universally. Account Usage views may also have latency, so use complementary audit and pipeline monitoring for immediate incident detection.

## 13. How would you design Time Travel and Fail-safe policies for a production data warehouse?

Consider a financial data warehouse ingesting transactions, customer information, loan records, and payment information.

[data-warehouse-diagram:sf-history-warehouse-layers]

### 13.1 Establish recovery objectives

| Dataset                 | Example RPO | Example RTO | Time Travel |
| ----------------------- | ----------- | ----------- | ----------- |
| Financial transactions  | Near zero   | 15 minutes  | 30 days     |
| Customer master         | 15 minutes  | 1 hour      | 14 days     |
| Regulatory reporting    | Near zero   | 1 hour      | 90 days     |
| Derived analytics       | 1 hour      | 4 hours     | 7 days      |
| Reconstructable staging | 24 hours    | 4 hours     | 0–1 day     |

**RPO (Recovery Point Objective):** Maximum acceptable amount of data loss.

**RTO (Recovery Time Objective):** Maximum acceptable recovery duration.

Time Travel retention determines how far back historical recovery is available. It does not independently guarantee a particular RPO or RTO.

[data-warehouse-diagram:sf-history-recovery-objectives]

Meeting those objectives also requires source replay, transaction consistency, tested recovery procedures, and appropriate disaster recovery architecture.

### 13.2 Control destructive permissions

The production ETL role should have only the permissions necessary to process data.

For example:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE production.finance.transactions
TO ROLE finance_etl_role;
```

Avoid granting unnecessary ownership or destructive administrative privileges.

This reduces the risk of accidental DROP or ALTER operations, although permitted DML operations can still corrupt or delete data.

### 13.3 Create pre-deployment recovery points

Before executing a risky migration:

```sql
CREATE TABLE recovery.finance.transactions_pre_release
CLONE production.finance.transactions;
```

Execute the migration, validate the results, and retain the clone for an explicitly defined recovery period.

After approval:

```sql
DROP TABLE recovery.finance.transactions_pre_release;
```

### 13.4 Implement independent disaster recovery

A comprehensive architecture may include:

- Time Travel for operational mistakes.
- Zero-copy clones for deployment recovery.
- Fail-safe for exceptional historical recovery.
- Snowflake Backups where supported.
- Cross-region or cross-account replication for regional or account failures.
- Independently retained raw source data.
- Replayable CDC events.
- Long-term archival storage for regulatory requirements.

[data-warehouse-diagram:sf-history-recovery-toolbox]

**Time Travel and Fail-safe should not be considered complete substitutes for backup and disaster recovery architecture.**

## 14. Important production scenarios and interview follow-up questions

### 14.1 Can Time Travel recover a table that was truncated?

Yes, assuming historical data is available within Time Travel.

```sql
TRUNCATE TABLE transactions;

SET truncate_id = LAST_QUERY_ID();
```

Recover using a historical clone:

```sql
CREATE TABLE transactions_recovered
CLONE transactions
BEFORE (STATEMENT => $truncate_id);
```

`UNDROP TABLE` is not appropriate because the table itself was not dropped.

### 14.2 Does Time Travel store uncommitted transactions?

Time Travel exposes historical committed data states. Uncommitted changes that are rolled back do not become ordinary committed historical table versions.

For an incorrect DML operation that has not been committed, use transaction rollback rather than Time Travel.

```sql
BEGIN;

UPDATE employees
SET salary = 0;

ROLLBACK;
```

### 14.3 What happens if a table is recreated using CREATE OR REPLACE?

```sql
CREATE OR REPLACE TABLE employees (
    employee_id NUMBER,
    salary NUMBER
);
```

Snowflake creates a new table object and retains the previous eligible object according to its retention rules.

To recover the previous object:

```sql
ALTER TABLE employees
RENAME TO employees_new;

UNDROP TABLE employees;
```

This is an important distinction: the new table and old table are different underlying objects even though they originally shared the same name.

### 14.4 Is Time Travel the same as SCD Type 2?

No.

| Feature                  | Time Travel                  | SCD Type 2                    |
| ------------------------ | ---------------------------- | ----------------------------- |
| Historical purpose       | Physical/system data history | Business entity history       |
| Managed by               | Snowflake                    | Data pipeline                 |
| Retention                | Limited                      | Business-defined              |
| History representation   | Historical table states      | Explicit historical records   |
| Business effective dates | Not inherently tracked       | Explicitly tracked            |
| Long-term reporting      | Limited                      | Supported                     |
| Typical usage            | Recovery and debugging       | Historical business analytics |

For example, an SCD Type 2 customer dimension could store:

| Customer ID | City   | Valid from | Valid to   | Current |
| ----------- | ------ | ---------- | ---------- | ------- |
| 101         | Delhi  | 2023-01-01 | 2025-05-01 | False   |
| 101         | Mumbai | 2025-05-01 | NULL       | True    |

Time Travel cannot replace this business-level historical model because it has limited retention and does not independently represent business-effective timestamps.

### 14.5 What is the relationship between Streams and Time Travel?

Snowflake Streams use historical change-tracking information and an offset representing a source object version.

If a Stream is not consumed within the applicable retention window, it can become stale.

Snowflake can temporarily extend retention to help prevent Stream staleness, subject to the `MAX_DATA_EXTENSION_TIME_IN_DAYS` parameter and applicable behavior.

```sql
ALTER TABLE source_transactions
SET MAX_DATA_EXTENSION_TIME_IN_DAYS = 14;
```

This has two important implications:

- Actual historical storage retention can exceed the configured Time Travel period.
- Unconsumed Streams can indirectly contribute to additional storage costs.

Therefore, monitor stream consumption, stale_after and historical storage growth. MAX_DATA_EXTENSION_TIME_IN_DAYS does not guarantee indefinite replay; monitor and test the actual source/stream configuration and consumer checkpoints.

[data-warehouse-diagram:sf-history-streams]

### 14.6 Can Time Travel replace a traditional backup?

Not completely.

Time Travel is excellent for short-term logical recovery, but its retention is limited and tied to the Snowflake environment.

For long-term archival, immutable backups, regulatory retention, or account-level and regional failures, additional backup and replication mechanisms may be necessary.

### 14.7 Does deleting data immediately remove it from physical storage?

No. Deleting rows removes them from the current logical table state, but historical data may remain in Time Travel, Fail-safe, clones, or backups.

This is particularly important for financial compliance and personal data deletion requirements.

Retention policies must account for the full data lifecycle rather than assuming that executing a DELETE statement immediately removes every physical copy.

## 15. Time Travel vs Fail-safe vs Zero-copy Clone vs Replication

| Capability                       | Time Travel        | Fail-safe               | Zero-copy clone                | Replication                 |
| -------------------------------- | ------------------ | ----------------------- | ------------------------------ | --------------------------- |
| Historical data access           | Yes                | No direct access        | Yes, if historically cloned    | Not primarily               |
| Accidental UPDATE recovery       | Yes                | Last resort             | Yes, with appropriate snapshot | Depends on replicated state |
| Accidental DROP recovery         | Yes                | Last resort             | If clone exists                | Depends on replicated state |
| Development environment creation | No standalone copy | No                      | Excellent                      | Not primary purpose         |
| Cross-region disaster recovery   | No                 | Not a failover solution | No by itself                   | Yes                         |
| User-controlled recovery         | Yes                | No                      | Yes                            | Yes                         |
| Configurable lifetime            | Limited retention  | No                      | Until explicitly dropped       | Policy dependent            |
| Initial full physical data copy  | Not required       | Managed internally      | Not required                   | Replicated data transfer    |

These mechanisms solve different problems and are generally complementary.

## 16. Interview-ready answer

**Question: What are Time Travel and Fail-safe in Snowflake, and how would you use them in production?**

Snowflake Time Travel is a user-controlled data protection feature that enables users to query historical data, create historical clones, and recover accidentally dropped objects within a configurable retention period.

It is enabled by Snowflake's immutable micro-partition architecture. When data is updated or deleted, Snowflake creates new storage for changed data and preserves the historical information required to reconstruct earlier table versions. This avoids taking a complete physical backup for every modification.

The default Time Travel retention period is one day. Standard Edition supports up to one day, whereas Enterprise Edition and higher support up to 90 days for permanent tables. Transient and temporary tables support at most one day.

If a table is accidentally dropped, I can restore it using `UNDROP TABLE`. If an incorrect UPDATE or DELETE occurs, I can use the `AT` or `BEFORE` clause with a timestamp, offset, or query ID to inspect historical data. I can then selectively restore affected records or create a historical zero-copy clone.

Fail-safe provides an additional, non-configurable seven-day recovery window for eligible permanent-table data after Time Travel expires. Unlike Time Travel, Fail-safe cannot be accessed directly using SQL and requires Snowflake-managed recovery through Support.

From a production perspective, I would configure extended retention for critical fact and dimension tables, use transient tables for reconstructable staging data, and use temporary tables for session-specific processing. I would also monitor historical storage using `TABLE_STORAGE_METRICS`, avoid unnecessary full-table reloads, and maintain independent backup and disaster recovery mechanisms.

The objective is to balance recoverability, operational reliability, compliance, and storage cost.

## 17. Key points to remember

| Concept                           | Remember                                                       |
| --------------------------------- | -------------------------------------------------------------- |
| Micro-partitions                  | Immutable                                                      |
| Time Travel                       | User-controlled historical recovery                            |
| Default retention                 | 1 day                                                          |
| Maximum permanent-table retention | 90 days with Enterprise or higher                              |
| Fail-safe                         | 7 additional days for eligible data                            |
| Fail-safe access                  | Snowflake Support                                              |
| Transient tables                  | No Fail-safe                                                   |
| Temporary tables                  | Session-scoped, no Fail-safe                                   |
| `AT`                              | Inclusive historical boundary                                  |
| `BEFORE`                          | Exclusive historical boundary                                  |
| `UNDROP`                          | Restores dropped objects                                       |
| `CLONE`                           | Independent logical copy sharing initial storage               |
| Historical storage cost           | Depends on data churn and retention                            |
| Retention of 0                    | Disables Time Travel, not applicable permanent-table Fail-safe |
| Streams                           | Can cause temporary retention extension                        |
| SCD Type 2                        | Not replaced by Time Travel                                    |
| Disaster recovery                 | Requires broader recovery architecture                         |

### Official Snowflake documentation

- [Understanding and using Time Travel](https://docs.snowflake.com/en/user-guide/data-time-travel)
- [Understanding Fail-safe](https://docs.snowflake.com/en/user-guide/data-failsafe)
- [Storage costs for Time Travel and Fail-safe](https://docs.snowflake.com/en/user-guide/data-cdp-storage-costs)
- [Temporary and transient tables](https://docs.snowflake.com/en/user-guide/tables-temp-transient)
- [AT and BEFORE SQL reference](https://docs.snowflake.com/en/sql-reference/constructs/at-before)
- [UNDROP TABLE](https://docs.snowflake.com/en/sql-reference/sql/undrop-table)
- [TABLE_STORAGE_METRICS](https://docs.snowflake.com/en/sql-reference/account-usage/table_storage_metrics)

The examples are illustrative and have not been executed against a live Snowflake account.
