# How would you design backup, disaster recovery, and business continuity for a data warehouse?

An enterprise data warehouse often supports business-critical operations such as financial reporting, regulatory compliance, fraud detection, customer analytics, executive dashboards, and operational decision-making.

A production-grade data warehouse must be designed not only for performance and scalability but also for **recoverability, availability, resilience, security, and business continuity**.

A comprehensive strategy should protect against:

- Accidental deletion or modification of data.
- Incorrect ETL/ELT transformations.
- Database or storage corruption.
- Compute and infrastructure failures.
- Availability zone and regional outages.
- Ransomware and compromised credentials.
- Failed deployments and schema migrations.
- Loss of upstream ingestion systems.
- Regulatory and data retention violations.

The objective is not simply to restore a database. It is to restore the entire data ecosystem to a **consistent, trustworthy, and operational state within an agreed business recovery window**.

## 1. Backup, disaster recovery, high availability, and business continuity

These concepts are related but address different types of failures.

| Concept                  | Primary objective                             | Example                                       |
| ------------------------ | --------------------------------------------- | --------------------------------------------- |
| Backup                   | Recover previously stored data                | Restore an accidentally deleted table         |
| High availability (HA)   | Minimize service interruption                 | Automatically replace a failed compute node   |
| Disaster recovery (DR)   | Restore services after a major failure        | Fail over to another AWS region               |
| Business continuity (BC) | Maintain critical business operations         | Continue financial reporting during an outage |
| Fault tolerance          | Continue operating despite component failures | Distributed storage surviving a disk failure  |
| Cyber recovery           | Recover from malicious activity               | Restore from isolated, immutable backups      |

### Example

Consider a financial services company whose data warehouse supports:

- Loan portfolio analytics.
- Daily financial reconciliation.
- Customer repayment tracking.
- Regulatory reporting.
- Fraud detection.

If the warehouse becomes unavailable, simply recovering its tables may not be sufficient.

The organization must also restore ingestion pipelines, transformation jobs, access policies, orchestration metadata, semantic models, and reporting applications.

#### Enterprise recovery scope

Every critical layer must have a recovery mechanism, not just the warehouse storage layer.

[data-warehouse-diagram:warehouse-enterprise-recovery-scope]

## 2. What are RPO and RTO?

Recovery Point Objective and Recovery Time Objective are two fundamental metrics used when designing disaster recovery systems.

### 2.1 Recovery Point Objective (RPO)

RPO defines the **maximum acceptable amount of data loss, measured in time**, following a failure.

For example, if the business defines an RPO of 15 minutes, the recovery system must be designed so that no more than 15 minutes of committed data is lost under the specified failure scenario.

Consider:

| Event                 | Time       |
| --------------------- | ---------- |
| Last recoverable data | 10:45 AM   |
| Disaster occurs       | 11:00 AM   |
| Potential data loss   | 15 minutes |

The achieved recovery point is 15 minutes before the incident.

A lower RPO generally requires more frequent backups, continuous change capture, or replication.

### 2.2 Recovery Time Objective (RTO)

RTO defines the **maximum acceptable duration of service unavailability** following a disruption.

For example, if a warehouse fails at 11:00 AM and the RTO is two hours, critical warehouse services should be restored by 1:00 PM.

RTO must account for more than infrastructure provisioning. It includes data recovery, pipeline initialization, security validation, reconciliation, application redirection, and verification that the required business services are usable.

#### RPO and RTO illustrated

[data-warehouse-diagram:warehouse-recovery-objective-timeline]

### 2.3 Difference between RPO and RTO

| Parameter           | RPO                                  | RTO                                  |
| ------------------- | ------------------------------------ | ------------------------------------ |
| Measures            | Acceptable data loss                 | Acceptable downtime                  |
| Business question   | How much data can we lose?           | How long can we remain unavailable?  |
| Primary dependency  | Backup frequency and replication lag | Recovery architecture and automation |
| Zero objective      | No committed data loss               | No service interruption              |
| Lower value implies | More continuous data protection      | Faster failover and recovery         |

RPO and RTO are business objectives, not guarantees automatically provided by a cloud vendor.

### 2.4 Define recovery objectives by workload

Not every warehouse workload requires the same recovery objectives.

For example:

| Business workload         | Target RPO | Target RTO |
| ------------------------- | ---------- | ---------- |
| Real-time fraud detection | 1 minute   | 5 minutes  |
| Payment reconciliation    | 5 minutes  | 30 minutes |
| Financial reporting       | 15 minutes | 1 hour     |
| Executive dashboards      | 1 hour     | 2 hours    |
| Marketing analytics       | 6 hours    | 12 hours   |
| Historical archival data  | 24 hours   | 48 hours   |

These are illustrative targets. Actual values must be agreed upon through a business impact analysis.

A fraud detection workload might justify a continuously running secondary environment, whereas historical analytics might only require daily backups.

### 2.5 Recovery architecture and cost trade-off

#### Typical disaster recovery strategies

| Strategy | Illustrative recovery range | Operating model |
| --- | --- | --- |
| Backup and restore | Hours to days | Restore infrastructure and data after failure |
| Pilot light | Hours | Maintain critical data and minimal infrastructure |
| Warm standby | Minutes to hours | Maintain a smaller operational secondary |
| Hot standby / active-active | Seconds to minutes | Maintain continuously operational environments |

These are broad planning illustrations, not guaranteed recovery times or measured vendor prices. Active-active and standby designs have different writer-coordination requirements; verify the selected platform and workload.

The general trade-off is that lower RPO and RTO targets require greater infrastructure expenditure and operational complexity.

## 3. What is the difference between backup and replication?

Although both mechanisms create additional copies of data, they solve fundamentally different problems.

### 3.1 Backup

A backup is a recoverable copy of data representing its state at a particular point in time.

For example, an enterprise warehouse maintains:

```text
Monday     → Backup 1
Tuesday    → Backup 2
Wednesday  → Backup 3
Thursday   → Backup 4
Friday     → Backup 5
```

If an incorrect ETL job corrupts financial records on Friday, the organization can restore Thursday's backup and replay valid subsequent changes.

#### Types of backups

| Backup type         | Description                                          | Trade-off                                             |
| ------------------- | ---------------------------------------------------- | ----------------------------------------------------- |
| Full backup         | Copies the complete dataset                          | Higher storage and backup duration                    |
| Incremental backup  | Captures changes since the previous backup           | More complex recovery chains                          |
| Differential backup | Captures changes since the last full backup          | Backup size grows over time                           |
| Snapshot            | Represents the state of storage at a particular time | Implementation and portability depend on the platform |
| Continuous backup   | Continuously captures changes                        | Higher operational complexity                         |
| Logical backup      | Exports data and optionally database definitions     | Portable but potentially slow to restore              |
| Physical backup     | Preserves underlying storage structures              | Efficient but typically platform-dependent            |

Modern cloud warehouses frequently use storage-level snapshots and shared immutable storage blocks rather than repeatedly copying the entire database.

### 3.2 Replication

Replication continuously or periodically synchronizes data from a primary system to a secondary system.

Replication maintains a recent secondary copy. Backups preserve independent historical recovery points.

#### Synchronous replication

A write is acknowledged only after the required primary and secondary systems have durably committed it.

Advantages:

- Can achieve zero committed-data loss for covered failure scenarios.
- Stronger consistency.
- Secondary systems remain closely synchronized.

Disadvantages:

- Higher write latency.
- Increased dependency on network availability.
- Expensive across geographically distant regions.
- A secondary failure can affect primary write availability, depending on the quorum design.

#### Asynchronous replication

The primary system acknowledges writes before changes are replicated to the secondary system.

Advantages:

- Lower primary write latency.
- Better suitability for cross-region architectures.
- Less coupling between primary and secondary systems.

Disadvantages:

- Non-zero replication lag.
- Potential loss of unreplicated changes during failover.
- Requires monitoring and reconciliation.

Most cross-region analytical warehouse replication designs use asynchronous mechanisms.

### 3.3 Backup vs. replication

| Parameter                           | Backup                                  | Replication                           |
| ----------------------------------- | --------------------------------------- | ------------------------------------- |
| Primary purpose                     | Historical recovery                     | Availability and disaster recovery    |
| Frequency                           | Scheduled or continuous                 | Continuous or periodic                |
| Data state                          | Historical versions                     | Recent source state                   |
| Protection from accidental deletion | Yes, if retained                        | Not necessarily                       |
| Protection from corruption          | Yes, if a clean version exists          | Corruption may propagate              |
| Recovery speed                      | Generally slower                        | Generally faster                      |
| Long-term retention                 | Suitable                                | Not its primary purpose               |
| RPO                                 | Depends on recoverable backup frequency | Depends on replication lag            |
| Ransomware protection               | Strong with isolated, immutable copies  | Limited without additional safeguards |

### 3.4 Why replication is not a substitute for backup

Suppose someone executes:

```sql
DROP TABLE finance.fact_payments;
```

The deletion may propagate to the secondary warehouse during the next replication cycle.

Both the primary and secondary systems could lose the table.

An independent historical backup can still provide recovery.

Therefore, a robust enterprise architecture combines:

**Replication + historical backups + immutable storage + replayable ingestion.**

## 4. How would you design an enterprise backup strategy?

I would design a multi-layer backup strategy instead of relying exclusively on warehouse-native snapshots.

### 4.1 Identify everything that needs to be backed up

| Component                   | Backup mechanism                                         |
| --------------------------- | -------------------------------------------------------- |
| Warehouse tables            | Native snapshots, backups, historical versions           |
| Raw source data             | Versioned object storage                                 |
| Database schemas            | Version-controlled DDL                                   |
| Views and stored procedures | Git repository and metadata exports                      |
| Airflow DAGs                | Git repository                                           |
| Airflow metadata            | Metadata database backups                                |
| CDC events                  | Kafka retention and durable event archives               |
| Pipeline checkpoints        | Durable control tables and checkpoint storage            |
| Infrastructure              | Terraform or CloudFormation                              |
| Security policies           | Version-controlled configuration                         |
| Encryption keys             | Governed KMS key lifecycle and destination-region access |
| BI dashboards               | Platform exports or version control                      |
| Data catalog                | Metadata exports and catalog recovery mechanisms         |
| Data quality rules          | Version-controlled configuration                         |
| Semantic models             | Git repository                                           |

Without these additional components, restoring the warehouse may not restore its business functionality.

### 4.2 Implement the 3-2-1-1-0 backup strategy

A useful enterprise backup principle is the 3-2-1-1-0 strategy.

| 3-2-1-1-0 principle | Purpose |
| --- | --- |
| 3 copies | Production and at least two backup copies |
| 2 storage types or independent systems | Avoid one shared storage failure domain |
| 1 off-site copy | Keep a copy in another approved location |
| 1 immutable or isolated copy | Resist malicious deletion and compromised credentials |
| 0 unresolved verification errors | Verify recoverability through restoration |

In cloud environments, this principle can be adapted using independent accounts, regions, backup vaults, storage systems, and administrative boundaries.

### 4.3 Define backup frequency and retention

An example backup policy for a financial warehouse:

| Backup category             | Frequency                         | Retention            |
| --------------------------- | --------------------------------- | -------------------- |
| Operational recovery points | Every 15 minutes, where supported | 48 hours             |
| Hourly backups              | Every hour                        | 7 days               |
| Daily backups               | Every day                         | 30 days              |
| Weekly backups              | Every week                        | 12 weeks             |
| Monthly backups             | Every month                       | 12 months            |
| Regulatory archives         | Annually                          | 7 years, if required |
| Pre-deployment backups      | Before major changes              | 14 days              |

This is an illustrative policy, not a universal legal requirement or a guarantee that every warehouse supports these native backup intervals.

The 15-minute requirement could be achieved using CDC replay in combination with less frequent native warehouse snapshots.

### 4.4 Protect backups against ransomware

Production administrators should not have unrestricted permissions to delete every backup.

I would implement:

- Separate production and backup accounts where supported.
- Immutable or write-once-read-many (WORM) storage.
- Backup vault retention locks.
- Independent backup administrator roles.
- Encryption using governed KMS keys.
- Restricted network access.
- Multi-party approval for destructive administrative operations where available.
- Audit logging and backup deletion alerts.

For an AWS-based architecture, services such as S3 Object Lock and AWS Backup Vault Lock can provide immutability for supported resources.

Encryption keys must also be protected. An encrypted backup is useless if the required decryption key has been permanently deleted.

### 4.5 Maintain a backup catalog

Every backup operation should register metadata in a centralized control system.

Example:

```sql
CREATE TABLE backup_catalog (
    backup_id                VARCHAR(100),
    resource_name            VARCHAR(255),
    backup_type              VARCHAR(50),
    source_region            VARCHAR(50),
    destination_region       VARCHAR(50),
    recovery_point_time      TIMESTAMP,
    backup_start_time        TIMESTAMP,
    backup_end_time          TIMESTAMP,
    backup_status            VARCHAR(30),
    backup_size_bytes        BIGINT,
    retention_until          TIMESTAMP,
    encryption_key_reference VARCHAR(255),
    source_watermark         VARCHAR(255),
    validation_status        VARCHAR(30),
    last_restore_test_time   TIMESTAMP
);
```

This catalog helps answer:

- What is the latest recoverable backup?
- Which backups have failed?
- Which backups are approaching expiration?
- Has the backup been copied to the DR region?
- Which backups have been successfully restore-tested?
- What source offsets or watermarks does the backup represent?

The backup catalog itself must also be recoverable.

### 4.6 Design application-consistent backups

Suppose a financial warehouse contains:

```text
fact_transactions
fact_payments
fact_refunds
dim_customer
fact_account_balance
```

If each table is backed up independently at a different time, the restored warehouse may become inconsistent.

For example:

| Table            | Backup time |
| ---------------- | ----------- |
| Transactions     | 10:00 AM    |
| Payments         | 10:15 AM    |
| Account balances | 10:30 AM    |

All three backups might be individually valid but collectively incorrect for financial reconciliation.

I would use transactionally consistent database snapshots where available, group related objects into consistent recovery units, and maintain committed batch IDs and source watermarks.

A published reporting layer should represent a known, consistent processing boundary.

## 5. How would you design cross-region disaster recovery?

Cross-region disaster recovery protects the warehouse against failures that make an entire cloud region unavailable.

A complete design must replicate or recover:

- Data.
- Compute.
- Networking.
- Identity and security policies.
- Metadata.
- Ingestion infrastructure.
- Orchestration infrastructure.
- Reporting applications.

### 5.1 Reference architecture

Consider an enterprise warehouse that processes transactional data using Kafka, Spark, Airflow, object storage, and a cloud warehouse.

[data-warehouse-diagram:warehouse-active-passive-recovery]

### 5.2 Step 1: Select the disaster recovery region

Region selection depends on:

| Factor                | Consideration                                         |
| --------------------- | ----------------------------------------------------- |
| Geographic separation | Avoid common regional failure domains                 |
| Data residency        | Ensure both regions are legally permitted             |
| Network latency       | Minimize replication delays                           |
| Service availability  | Required warehouse features must exist                |
| Compute availability  | Sufficient capacity and quotas during recovery        |
| Encryption            | Required keys and permissions must be available       |
| Cost                  | Storage duplication and cross-region transfer charges |

For example, a workload that must remain inside the European Union should use approved primary and secondary EU locations rather than automatically replicating into the United States.

### 5.3 Step 2: Replicate raw data

The raw data layer should be independently recoverable.

For AWS:

Replicate the primary S3 bucket to an approved secondary bucket through S3 Cross-Region Replication.

I would enable appropriate versioning, destination encryption, replication monitoring, deletion handling, and lifecycle policies.

For Kafka-based CDC pipelines, I would use mechanisms such as Kafka MirrorMaker 2, managed cluster linking where supported, or durable CDC event archival.

Kafka retention alone should not be the only long-term recovery mechanism.

### 5.4 Step 3: Replicate the warehouse

Depending on the warehouse platform and business requirements, I would choose native database replication, cross-region snapshots, managed disaster recovery, or rebuilding the warehouse from replicated raw data.

The selected approach must satisfy the recovery objectives.

For example, if snapshots are only created every hour, snapshot restoration alone cannot guarantee a five-minute RPO.

### 5.5 Step 4: Prepare secondary infrastructure

Infrastructure as code should define the recovery environment.

```text
terraform/
├── modules/
│   ├── networking/
│   ├── warehouse/
│   ├── kafka/
│   ├── airflow/
│   ├── storage/
│   ├── iam/
│   └── monitoring/
├── primary-region/
└── disaster-recovery-region/
```

The DR environment should have appropriate network connectivity, private endpoints, firewall rules, IAM roles, service accounts, secrets, encryption keys, service quotas, and warehouse configuration.

Pre-provisioning these components significantly reduces recovery time.

### 5.6 Step 5: Replicate pipeline state

This is particularly important for a data warehouse consuming CDC events.

Suppose:

```text
Primary Kafka processing position: 1,050,000
Secondary warehouse committed position: 1,040,000
Disaster occurs
```

The recovery pipeline must process the missing events beginning after position 1,040,000, assuming these positions represent a common source sequence.

It must not simply resume from the latest available Kafka position.

Otherwise, 10,000 events could be missed.

I would maintain recovery metadata containing:

```text
source_system
topic
partition
source_transaction_position
committed_offset
batch_id
target_commit_id
commit_timestamp
```

If Kafka offsets differ between clusters, I would use offset translation or stable source positions such as database LSNs, SCNs, GTIDs, or event identifiers.

Ideally, target data changes and the associated processing watermark are committed atomically where the target platform supports it.

### 5.7 Step 6: Prevent split-brain scenarios

Split-brain occurs when two environments independently believe they are the active writer.

For example:

```text
Primary region:   Processes payment update A
Secondary region: Processes payment update B
```

Both regions can then contain conflicting versions of the same financial record.

I would implement:

- Single-writer ownership.
- Writer fencing and generation identifiers.
- Strongly consistent failover coordination.
- Controlled promotion of the secondary warehouse.
- Disabling or fencing old orchestration jobs.
- Idempotent data processing.
- Conflict detection and reconciliation.

A DNS switch alone does not prevent split-brain because existing processes might still be connected to the old primary.

[data-warehouse-diagram:warehouse-fenced-failover]

### 5.8 Step 7: Implement the failover process

1. **Detect regional failure**

   Confirm infrastructure, connectivity, warehouse, and pipeline health.
2. **Declare disaster**

   Authorize failover and activate the incident response team.
3. **Fence the primary writer**

   Prevent conflicting writes and duplicate pipeline executions.
4. **Identify the latest consistent recovery point**

   Determine replication lag, committed watermarks, and missing changes.
5. **Promote or restore the secondary warehouse**

   Activate compute and verify access policies.
6. **Replay missing events**

   Resume CDC and transformation pipelines from committed positions.
7. **Validate recovered data**

   Execute reconciliation, data quality, security, and smoke tests.
8. **Redirect business applications**

   Update connections and enable critical dashboards and reporting.
9. **Monitor the recovery environment**

   Verify stability, freshness, query performance, and processing lag.

### 5.9 Step 8: Implement failback

Failback is the process of returning operations to the original primary region after it becomes healthy.

It is not simply reversing DNS records.

The process involves synchronizing all changes generated in the DR region back to the original region, validating data consistency, establishing reverse replication, fencing the active DR writers, promoting the recovered region, and redirecting workloads.

For financial systems, failback should generally be a controlled and approved operation rather than an immediate automatic action.

## 6. Disaster recovery in Redshift, Snowflake, and BigQuery

[data-warehouse-diagram:warehouse-platform-recovery-paths]

### 6.1 Amazon Redshift

Amazon Redshift supports snapshot-based backup and recovery for provisioned warehouses, and snapshots and recovery points for Serverless.

Its cross-region snapshot copy capability allows warehouse data to be recovered in a secondary AWS region. See [provisioned snapshot copy](https://docs.aws.amazon.com/redshift/latest/mgmt/cross-region-snapshot-copy.html) and [Serverless backup copying](https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-backup-copy.html).

#### Architecture

Create automated or manual recovery points, copy them to the approved destination region, and restore a supported cluster or namespace there when required.

#### Implementation steps

1. Configure automated snapshot retention.
2. Schedule additional backups according to business requirements.
3. Enable cross-region snapshot or recovery-point copying.
4. Configure destination-region encryption.
5. Prepare networking, IAM roles, and security groups.
6. Replicate external S3 datasets.
7. Maintain recoverable Glue Data Catalog definitions.
8. Restore the warehouse when required.
9. Replay missing CDC events.
10. Redirect application connections.

Example AWS CLI command for a provisioned cluster:

```bash
aws redshift enable-snapshot-copy \
  --cluster-identifier production-redshift \
  --destination-region eu-west-1 \
  --retention-period 30
```

Additional encryption configuration is required when applicable.

#### Important production considerations

Redshift snapshot recovery does not automatically recover every dependency in the surrounding AWS environment.

For example, external S3 data accessed through Redshift Spectrum must have its own protection strategy.

Provisioned Redshift Multi-AZ deployments help protect against availability-zone failures but should not be treated as a substitute for regional disaster recovery.

AWS Backup also provides backup management capabilities for supported Redshift resources.

### 6.2 Snowflake

Snowflake provides several complementary recovery mechanisms.

| Feature                  | Purpose                                        |
| ------------------------ | ---------------------------------------------- |
| Time Travel              | Historical data recovery                       |
| Fail-safe                | Emergency historical recovery                  |
| Zero-copy cloning        | Efficient point-in-time copies                 |
| Database replication     | Copy data to secondary accounts                |
| Failover groups          | Promote replicated objects in a DR environment |
| Backup sets and policies | Scheduled or manual historical backups         |
| Backup retention locks   | Protect retained backups from deletion         |

Snowflake's backup capabilities can also be combined with account replication to protect against regional failures. See [Snowflake backups and immutable storage](https://docs.snowflake.com/en/user-guide/backups).

#### Architecture

Refresh a failover group from the primary account to the secondary account, monitor actual synchronization, and promote the secondary during an authorized recovery.

#### Example failover group

The account and object identifiers below are placeholders. See the [CREATE FAILOVER GROUP reference](https://docs.snowflake.com/en/sql-reference/sql/create-failover-group).

```sql
CREATE FAILOVER GROUP finance_dr_group
    OBJECT_TYPES = DATABASES, ROLES, WAREHOUSES
    ALLOWED_DATABASES = FINANCE_DB
    ALLOWED_ACCOUNTS = MYORG.DR_ACCOUNT
    REPLICATION_SCHEDULE = '10 MINUTE';
```

On the secondary account:

```sql
CREATE FAILOVER GROUP finance_dr_group
    AS REPLICA OF
    MYORG.PRIMARY_ACCOUNT.finance_dr_group;
```

Refresh the secondary group:

```sql
ALTER FAILOVER GROUP finance_dr_group REFRESH;
```

During an authorized disaster recovery operation:

```sql
ALTER FAILOVER GROUP finance_dr_group
    PRIMARY;
```

#### Production considerations

A scheduled refresh every ten minutes does not automatically guarantee a ten-minute RPO. Actual refresh completion and replication lag must be monitored.

Account-level failover capabilities generally require Snowflake Business Critical Edition or higher. External storage, integrations, ingestion endpoints, and application connections must also be made region-resilient.

### 6.3 Google BigQuery

BigQuery provides:

| Feature                          | Purpose                                              |
| -------------------------------- | ---------------------------------------------------- |
| Time Travel                      | Recover recently modified or deleted data            |
| Fail-safe                        | Emergency recovery beyond Time Travel                |
| Table snapshots                  | Preserve historical table states                     |
| Cross-region dataset replication | Maintain secondary dataset replicas                  |
| Managed disaster recovery        | Recover storage and compute during regional failures |
| Cloud Storage exports            | Independent archival and recovery                    |

BigQuery managed disaster recovery uses cross-region dataset replication together with failover-enabled compute reservations and is supported through Enterprise Plus Edition. See [managed disaster recovery](https://docs.cloud.google.com/bigquery/docs/managed-disaster-recovery).

#### Architecture

Replicate the primary dataset to a secondary region and prepare a failover-enabled reservation to coordinate supported compute and dataset promotion.

BigQuery distinguishes between two failover mechanisms.

| Failover type | Behavior                                                           |
| ------------- | ------------------------------------------------------------------ |
| Hard failover | Promotes the secondary without waiting for all pending replication |
| Soft failover | Waits for outstanding committed changes to replicate               |

Hard failover can result in data loss. Soft failover requires both regions to remain available. Include ACL and other metadata reconciliation after a hard failover, because changes that had not replicated can also be lost.

#### Important production considerations

A BigQuery multi-region dataset should not automatically be assumed to provide protection from a complete regional outage.

For workloads requiring regional resilience, I would explicitly configure supported disaster recovery features, verify dataset replication status, and protect dependent Cloud Storage and orchestration resources.

### 6.4 Platform comparison

| Capability                 | Redshift                                    | Snowflake                         | BigQuery                    |
| -------------------------- | ------------------------------------------- | --------------------------------- | --------------------------- |
| Native historical recovery | Snapshots                                   | Time Travel                       | Time Travel                 |
| Table-level recovery       | Snapshot restore                            | UNDROP or historical clone        | Historical table copy       |
| Cross-region DR            | Snapshot copy and restore                   | Failover groups                   | Managed DR                  |
| Compute recovery           | Restore or prepare warehouse                | Secondary virtual warehouses      | Failover reservation        |
| Long-term backups          | Snapshots and supported AWS Backup features | Backup sets, policies and exports | Table snapshots and exports |
| Data replication           | Backup copying and other architectures      | Native object replication         | Dataset replication         |
| Key external dependency    | S3, Glue, IAM                               | Stages, integrations, ingestion   | GCS, IAM, reservations      |

## 7. How would you recover an accidentally dropped table?

Consider the following production incident:

```sql
DROP TABLE finance.fact_transactions;
```

The table contains 500 million financial transaction records.

The wrong approach would be to immediately restore the entire production warehouse, potentially overwriting valid changes made to unrelated tables.

Instead, I would perform targeted recovery.

### 7.1 General recovery procedure

The procedure is:

1. Pause affected downstream pipelines and consumers.
2. Identify the exact deletion timestamp using audit or query logs.
3. Determine the latest clean recovery point.
4. Restore the affected table, preferably into an isolated schema or under a temporary name.
5. Validate its data and schema.
6. Replay legitimate changes missing from the recovery point.
7. Restore permissions, policies, and dependencies.
8. Publish the recovered table through a controlled cutover.
9. Resume downstream processing.
10. Conduct a root cause analysis.

### 7.2 Recovering a dropped table in Amazon Redshift

Redshift supports recovering an individual table from an eligible snapshot.

Example:

```bash
aws redshift restore-table-from-cluster-snapshot \
  --cluster-identifier production-redshift \
  --snapshot-identifier finance-snapshot-001 \
  --source-database-name warehouse \
  --source-schema-name finance \
  --source-table-name fact_transactions \
  --target-database-name warehouse \
  --target-schema-name recovery \
  --new-table-name fact_transactions_restored
```

Monitor the recovery:

```bash
aws redshift describe-table-restore-status \
  --cluster-identifier production-redshift
```

Then validate the recovered table:

```sql
SELECT
    COUNT(*) AS total_records,
    SUM(transaction_amount) AS total_amount,
    MAX(updated_at) AS latest_update
FROM recovery.fact_transactions_restored;
```

Redshift provisioned table restoration has restrictions involving the source snapshot and target cluster. Restored tables also do not automatically inherit all foreign keys, grants, and dependent objects. See the [table restoration CLI reference](https://docs.aws.amazon.com/cli/latest/reference/redshift/restore-table-from-cluster-snapshot.html).

If direct table restoration is unavailable, I would restore the snapshot into an isolated warehouse and transfer the required data.

### 7.3 Recovering a dropped table in Snowflake

Within the configured Time Travel retention period:

```sql
UNDROP TABLE finance.fact_transactions;
```

For an incorrect update rather than a dropped table:

```sql
CREATE TABLE recovery.fact_transactions_restored
CLONE finance.fact_transactions
BEFORE (STATEMENT => 'incorrect_query_id');
```

This creates a historical version from before the problematic statement.

You can also inspect historical data:

```sql
SELECT *
FROM finance.fact_transactions
AT (OFFSET => -3600);
```

This queries the table as it existed approximately one hour ago.

Snowflake Time Travel retention is typically:

- Standard Edition: up to one day.
- Enterprise Edition and higher: up to 90 days for permanent objects.
- Transient and temporary objects: at most one day.

Time Travel can also be disabled through a zero-day retention setting. See [Snowflake Time Travel](https://docs.snowflake.com/en/user-guide/data-time-travel).

After Time Travel expires, permanent-table data may be available through Snowflake Fail-safe, which is an emergency recovery mechanism rather than a normal self-service recovery feature.

### 7.4 Recovering a dropped table in BigQuery

BigQuery supports historical recovery using Time Travel.

For an existing table that was incorrectly modified:

```sql
SELECT *
FROM `project.finance.fact_transactions`
FOR SYSTEM_TIME AS OF
TIMESTAMP_SUB(
    CURRENT_TIMESTAMP(),
    INTERVAL 1 HOUR
);
```

To restore a deleted table, use a historical table copy rather than directly querying the deleted table.

```bash
bq cp \
  'project:finance.fact_transactions@-3600000' \
  'project:recovery.fact_transactions_restored'
```

The `-3600000` value represents one hour in milliseconds.

In production, I would prefer an explicit recovery timestamp identified from audit logs rather than a relative offset.

BigQuery provides a configurable Time Travel window of two to seven days, followed by a seven-day fail-safe period. Some metadata, including partitioning configuration and tags, must be recreated when recovering a historical table. The recovery dataset must be in the compatible source location. See [restoring deleted BigQuery tables](https://docs.cloud.google.com/bigquery/docs/restore-deleted-tables).

### 7.5 Recovering data after the backup timestamp

Suppose the following incident occurs.

| Event                      | Time          |
| -------------------------- | ------------- |
| Latest backup              | 9:00 AM       |
| Records inserted           | 9:00–10:00 AM |
| Table accidentally dropped | 10:00 AM      |
| Recovery initiated         | 10:05 AM      |

The backup does not contain one hour of transactions.

I would restore the 9:00 AM version and replay valid CDC changes after its committed recovery position.

[data-warehouse-diagram:warehouse-clean-table-replay]

The accidental warehouse deletion must not be reapplied during recovery.

The CDC replay should use source transaction positions, event identifiers, and idempotent MERGE operations.

### 7.6 How do you validate the restored table?

I would perform the following validations.

| Validation                      | Purpose                            |
| ------------------------------- | ---------------------------------- |
| Row count comparison            | Detect missing records             |
| Primary key uniqueness          | Detect duplicated records          |
| Financial amount reconciliation | Detect incorrect balances          |
| Schema comparison               | Detect structural differences      |
| Null checks                     | Identify missing mandatory fields  |
| Referential integrity           | Verify related dimensions          |
| Source watermark comparison     | Detect missing changes             |
| Security policy validation      | Prevent unauthorized access        |
| Downstream smoke testing        | Verify dashboards and applications |

Example financial reconciliation:

```sql
SELECT
    transaction_date,
    currency,
    COUNT(*) AS transaction_count,
    SUM(transaction_amount) AS total_amount
FROM recovery.fact_transactions_restored
GROUP BY transaction_date, currency;
```

These results should be compared with independently trusted source totals or reconciliation records.

A matching row count alone does not prove that the recovered data is correct.

## 8. How do you test disaster recovery procedures?

A backup strategy is incomplete until recovery has been successfully tested.

A successful backup operation only proves that a backup was created. It does not prove that the organization can restore its business services.

### 8.1 Types of disaster recovery tests

| Test                              | Description                                         | Example frequency   |
| --------------------------------- | --------------------------------------------------- | ------------------- |
| Backup integrity test             | Verify backup existence and readability             | Daily               |
| Table restoration test            | Recover selected critical tables                    | Weekly              |
| Pipeline replay test              | Reprocess historical events                         | Monthly             |
| Tabletop exercise                 | Walk through an incident scenario                   | Quarterly           |
| Regional failover drill           | Activate the secondary environment                  | Quarterly           |
| Full business continuity exercise | Recover end-to-end business operations              | Semiannually        |
| Cyber recovery test               | Restore isolated backups after simulated compromise | Semiannually        |
| Failback test                     | Return operations to the primary region             | During DR exercises |

The frequencies should be adjusted according to business criticality, operational risk, and compliance obligations.

### 8.2 Tabletop exercise

A tabletop exercise simulates a disaster without intentionally taking down production infrastructure.

For example:

> At 9:00 AM, the primary warehouse region becomes unavailable. Replication is eight minutes behind. The financial reporting deadline is 10:30 AM.

The team discusses:

- Who declares the disaster?
- Who authorizes failover?
- Where is the latest recovery point?
- How are missing transactions replayed?
- How are security policies restored?
- Who informs business stakeholders?
- How do we validate financial balances?
- How do we return to the original region?

This identifies gaps in ownership, documentation, communication, and operational readiness.

### 8.3 Perform controlled disaster simulation

I would test scenarios such as:

| Failure scenario              | Expected recovery mechanism              |
| ----------------------------- | ---------------------------------------- |
| Warehouse compute unavailable | Restart, replace or fail over compute    |
| Availability zone failure     | Multi-AZ or infrastructure recovery      |
| Entire region unavailable     | Cross-region failover                    |
| Table accidentally dropped    | Historical table recovery                |
| ETL corrupts financial data   | Point-in-time recovery and replay        |
| Kafka cluster unavailable     | Secondary ingestion infrastructure       |
| Airflow metadata lost         | Restore metadata and reconcile DAG state |
| Encryption key unavailable    | Approved key recovery procedures         |
| Administrator compromised     | Isolated immutable backups               |
| Primary returns unexpectedly  | Split-brain prevention                   |

During a real drill, I would use approved fault injection or controlled isolation rather than unnecessarily destroying production resources.

### 8.4 Measure actual RPO and RTO

Suppose a simulated regional outage begins at 10:00 AM.

| Recovery activity            | Duration   |
| ---------------------------- | ---------- |
| Failure detection            | 3 minutes  |
| Incident declaration         | 4 minutes  |
| Warehouse promotion          | 12 minutes |
| Pipeline recovery and replay | 8 minutes  |
| Financial reconciliation     | 7 minutes  |
| BI connection redirection    | 6 minutes  |
| Total recovery time          | 40 minutes |

Suppose the latest committed recovery point was 9:52 AM.

The achieved recovery point is eight minutes before the failure, before any successful replay.

| Illustrative recovery test | Achieved | Objective | Result |
| --- | --- | --- | --- |
| Recovery point before replay | 8 minutes | 15 minutes | Pass; 7 minutes within target |
| Business-service recovery time | 40 minutes | 60 minutes | Pass; 20 minutes within target |

These are hypothetical test outcomes, not evidence of a live recovery exercise.

The final achieved RPO should account for any missing data successfully recovered through source replay.

### 8.5 Validate non-functional requirements

Recovery testing should not be limited to whether the warehouse starts.

I would verify:

- Query latency.
- Concurrent user capacity.
- ETL throughput.
- CDC ingestion lag.
- Data freshness.
- Access control enforcement.
- Row-level and column-level security.
- Financial reconciliation.
- Monitoring and alerting.
- Regulatory reporting availability.

If the primary warehouse supports 500 concurrent users but the DR warehouse can only support 20, the organization must explicitly define which users and workloads receive priority.

### 8.6 Maintain disaster recovery runbooks

Every critical system should have a documented recovery runbook.

```yaml
runbook:
  name: finance-warehouse-regional-recovery
  severity: P1

  objectives:
    rpo_minutes: 15
    rto_minutes: 60

  owners:
    incident_commander: platform_oncall
    infrastructure: cloud_team
    data_recovery: data_engineering
    validation: finance_data_owner
    security: security_team

  steps:
    - declare_disaster
    - fence_primary_writers
    - identify_recovery_point
    - activate_secondary_warehouse
    - restore_security_configuration
    - recover_pipeline_checkpoints
    - replay_missing_events
    - reconcile_financial_balances
    - redirect_business_users
    - verify_service_health

  failback:
    requires_approval: true
```

Runbooks must be accessible even if the primary region or corporate production environment is unavailable.

## 9. How do you enforce data residency requirements?

### 9.1 What is data residency?

Data residency defines the geographic locations where data is required or permitted to be stored.

Depending on contractual and regulatory requirements, restrictions may also apply to processing, access, transfer, support operations, and metadata.

For example, an enterprise could require that all EU customer data remain within approved EU regions.

This requirement may cover:

- Production warehouse tables.
- Backups.
- Secondary replicas.
- Raw data.
- Kafka events.
- Query results.
- Temporary storage.
- Exported files.
- Audit logs.
- Pipeline checkpoints.
- Sensitive metadata.

Data sovereignty, localization, and residency are related concepts but are not interchangeable. The precise obligations must be established with compliance and legal teams.

### 9.2 Design a region-aware architecture

Example of an organization-specific EU-only residency policy. Actual region selection depends on approved services and legal requirements.

[data-warehouse-diagram:warehouse-region-policy-boundary]

For a multi-tenant enterprise warehouse, tenants might have different permitted locations.

| Tenant          | Primary location | DR location | Residency policy             |
| --------------- | ---------------- | ----------- | ---------------------------- |
| European tenant | Frankfurt        | Ireland     | Approved EU regions only     |
| US tenant       | Virginia         | Oregon      | Approved US regions only     |
| Indian tenant   | Mumbai           | Hyderabad   | Approved Indian regions only |

These are illustrative deployment choices, subject to service availability and the organization's obligations.

### 9.3 Classify data

Every dataset should have classification metadata.

```yaml
dataset: customer_financial_transactions

classification: restricted

contains_pii: true

residency:
  allowed_regions:
    - eu-central-1
    - eu-west-1

retention:
  active_years: 2
  archive_years: 5

backup:
  cross_region_allowed: true
  immutable: true

encryption:
  customer_managed_key_required: true
```

The region policy should be enforced automatically during provisioning and replication configuration.

### 9.4 Implement preventative controls

| Platform     | Example controls                                         |
| ------------ | -------------------------------------------------------- |
| AWS          | Service Control Policies, IAM policies, AWS Config       |
| Google Cloud | Organization policies and resource location constraints  |
| Snowflake    | Governed account locations and replication permissions   |
| Kubernetes   | Admission policies and infrastructure placement controls |
| Terraform    | Policy-as-code validation                                |

For example, an AWS organization can use Service Control Policies to restrict supported regional actions outside approved regions.

However, region restrictions must account for global services, service-specific replication operations, and actions that may not be governed solely by the requested-region condition.

### 9.5 Control data movement

I would enforce restrictions on:

- Cross-region replication.
- External stages and storage destinations.
- Warehouse exports.
- Cross-region restore operations.
- BI extracts.
- Cross-account data sharing.
- Temporary processing infrastructure.
- Administrative access from restricted locations where required.

Even if the warehouse is hosted in an approved region, unrestricted exports could violate the organization's residency requirements.

### 9.6 Handle DR when cross-region replication is prohibited

Sometimes data must remain within a single country or even a specific region.

In that case, available approaches include multi-AZ deployments, independent storage and account boundaries within approved locations, same-region immutable backups, source event retention, and additional approved recovery environments.

If there is no legally permissible secondary region, the organization must explicitly accept the increased risk from a complete regional outage.

Disaster recovery objectives cannot override data residency obligations.

## 10. How do you enforce data retention requirements?

### 10.1 What is data retention?

Data retention defines how long data should be preserved and when it must be deleted.

Retention requirements may originate from regulatory obligations, contractual requirements, business reporting, privacy policies, litigation holds, and audit requirements.

An illustrative enterprise retention policy could be:

| Data category                  | Retention                                            |
| ------------------------------ | ---------------------------------------------------- |
| Financial transactions         | 7 years                                              |
| Regulatory reporting snapshots | 7 years                                              |
| Customer profile               | Business relationship plus approved retention period |
| Application logs               | 90 days                                              |
| Security audit logs            | 1 year                                               |
| Temporary staging data         | 7 days                                               |
| Pipeline intermediate results  | 3 days                                               |
| Failed ingestion records       | 30 days                                              |

These values are examples rather than statutory requirements applicable to every organization.

### 10.2 Implement data lifecycle management

#### Illustrative seven-year financial data lifecycle

Lifecycle stages shown for illustration. Archive storage and retention periods should be based on policy.

A typical implementation moves infrequently accessed data from expensive analytical storage to lower-cost archival storage.

For AWS, this could involve Redshift data being exported into S3 as Parquet, followed by S3 lifecycle transitions into appropriate Glacier storage classes.

Before removing data from the warehouse, I would verify that the archive contains all required records, encryption is active, metadata is preserved, and restore tests have succeeded.

### 10.3 Partition-based retention

For large fact tables, data lifecycle management should be designed around partitions or equivalent physical organization where supported.

Example:

```text
fact_transactions/
├── year=2020/
├── year=2021/
├── year=2022/
├── year=2023/
├── year=2024/
├── year=2025/
└── year=2026/
```

Instead of repeatedly scanning billions of records to find expired data, the system can expire eligible partitions or archive entire date ranges.

In BigQuery, partition expiration is particularly useful for this purpose.

```sql
ALTER TABLE `project.analytics.application_logs`
SET OPTIONS (
    partition_expiration_days = 90
);
```

The expiration boundary follows the partition's time definition, which must match the intended retention policy.

This is generally more efficient than repeatedly executing large row-level DELETE operations.

### 10.4 Implement a metadata-driven retention framework

For hundreds or thousands of tables, hard-coded retention jobs become difficult to maintain.

I would maintain centralized policies.

```sql
CREATE TABLE data_retention_policy (
    dataset_name           VARCHAR(255),
    classification         VARCHAR(50),
    retention_days         INTEGER,
    archive_required       BOOLEAN,
    archive_location       VARCHAR(500),
    backup_retention_days  INTEGER,
    legal_hold             BOOLEAN,
    policy_owner           VARCHAR(100),
    last_reviewed_at       TIMESTAMP
);
```

An Airflow-driven retention framework could work as follows:

[data-warehouse-diagram:warehouse-retention-policy-workflow]

The framework should be idempotent so that retries do not accidentally delete additional data.

The actual cutoff should be calculated from the correct policy event, such as transaction date, account closure date, contract expiration, or another approved retention trigger.

### 10.5 Handle legal holds

A legal hold prevents relevant data from being deleted even if its normal retention period has expired.

For example:

```text
Normal retention expiration: December 2026
Legal investigation: Active
Deletion permitted: No
```

A legal hold may apply to selected records, entire datasets, backups, or archives.

The retention framework must evaluate legal holds before destructive operations.

Legal holds should be protected against unauthorized removal and preserved during disaster recovery and failback.

### 10.6 Handle privacy-related deletion requests

Suppose a customer submits a legally applicable request to delete personal information.

Deleting the record from the production warehouse is insufficient if identifiable copies remain in:

- Raw data storage.
- Historical snapshots.
- Secondary replicas.
- Kafka archives.
- Search indexes.
- BI extracts.
- Development environments.

The enterprise should implement deletion propagation across applicable systems.

Immutable backups introduce a special challenge because individual records may not be removable before backup expiration.

Depending on applicable obligations, the organization may need to restrict access to such backups, enforce their scheduled expiration, document permitted retention exceptions, and ensure that deleted records are not reintroduced during restoration.

#### Deletion ledger

```sql
CREATE TABLE privacy_deletion_ledger (
    deletion_request_id VARCHAR(100),
    subject_identifier  VARCHAR(255),
    deletion_timestamp  TIMESTAMP,
    policy_reference    VARCHAR(255),
    processing_status   VARCHAR(30)
);
```

After restoring an older backup, the recovery pipeline must reapply applicable deletion requests before exposing recovered data to business users.

The ledger itself must be secured, minimized, and retained according to policy.

## 11. Disaster recovery capacity planning

A senior data engineer should quantify whether the proposed architecture can realistically meet the RPO and RTO.

Consider the following requirements.

| Parameter                    | Value      |
| ---------------------------- | ---------- |
| Total warehouse size         | 100 TB     |
| Daily data ingestion         | 2 TB       |
| Peak ingestion throughput    | 250 MB/s   |
| Average ingestion throughput | 23.15 MB/s |
| Target RPO                   | 15 minutes |
| Target RTO                   | 60 minutes |

### 11.1 Calculate replication throughput

Average ingestion throughput:

**Average ingestion = 2,000,000 MB / 86,400 seconds ≈ 23.15 MB/second.**

However, sizing replication for average ingestion throughput is insufficient.

At peak ingestion of 250 MB/s, fifteen minutes of data represents:

**Fifteen-minute peak backlog = 250 MB/second × 15 × 60 = 225,000 MB.**

Approximately **225 GB of incoming data** could accumulate during a fifteen-minute period at peak throughput.

Warehouse replication traffic might differ from source ingestion because of compression, updates, file rewrites, and transformation output.

### 11.2 Calculate full restoration time

Suppose the effective restoration throughput is 1 GB/s.

**Full restore duration = 100,000 GB / 1 GB/second.**

**Full restore duration = 100,000 seconds ≈ 27.78 hours.**

A full physical restore of 100 TB at this throughput cannot meet a one-hour RTO.

Some managed warehouses can make data available before all physical blocks are loaded, so actual recovery behavior must be benchmarked rather than inferred solely from transfer volume.

| Simplified full-transfer recovery model | Value |
| --- | --- |
| Warehouse data | 100 TB = 100,000 GB |
| Effective restore throughput | 1 GB/second |
| Full transfer duration | Approximately 27.78 hours |
| Target RTO | 60 minutes |
| Transfer throughput needed to move all data in one hour | Approximately 27.78 GB/second |
| Feasibility at 1 GB/second | Exceeds the target |

Uses decimal storage units and excludes provisioning, initialization, validation and application cutover. The one-hour throughput is a transfer-only minimum; the other recovery activities also need time.

This calculation explains why large enterprises with stringent recovery objectives often prefer replicated secondary warehouses rather than relying exclusively on full backup restoration.

### 11.3 Calculate CDC replay capacity

Assume:

```text
Incoming event rate:     50,000 events/second
Recovery processing rate: 150,000 events/second
Accumulated backlog:      90 million events
```

The recovery pipeline must process both historical backlog and new incoming events.

Net backlog clearance rate:

**Net replay throughput = 150,000 − 50,000 = 100,000 events/second.**

Recovery time:

**Backlog clearance time = 90,000,000 / 100,000 = 900 seconds.**

The backlog can theoretically be cleared in **15 minutes**, assuming sustained processing capacity and no other bottlenecks.

If recovery processing capacity is equal to normal incoming throughput, the pipeline will never catch up.

## 12. How do you ensure business continuity during disaster recovery?

Business continuity focuses on delivering essential business services even when full technical recovery has not been completed.

Suppose the primary enterprise warehouse fails and the secondary warehouse has only 40% of normal compute capacity.

I would prioritize workloads based on business criticality.

| Priority | Workload                                                   | DR behavior                 |
| -------- | ---------------------------------------------------------- | --------------------------- |
| P0       | Payment processing analytics and critical fraud monitoring | Restore immediately         |
| P1       | Financial reconciliation and regulatory reporting          | Restore next                |
| P2       | Operational dashboards                                     | Limited concurrency         |
| P3       | Executive reporting                                        | Reduced refresh frequency   |
| P4       | Ad hoc analytics                                           | Temporarily suspend         |
| P5       | Historical backfills and experimentation                   | Disable until stabilization |

### 12.1 Graceful degradation

Instead of making every service unavailable, I would design degraded operational modes.

For example, dashboards could display the last verified data snapshot with an explicit freshness timestamp.

```text
Last verified data: 10:45 AM

Live data refresh is temporarily unavailable.
Historical reporting remains accessible.
```

Other approaches include serving precomputed aggregate tables, running smaller warehouse compute environments, limiting expensive queries, and temporarily disabling non-critical transformations.

For financial reporting, stale data must be clearly identified rather than presented as current.

### 12.2 Define operational ownership

| Role                           | Responsibility                        |
| ------------------------------ | ------------------------------------- |
| Incident commander             | Coordinate the recovery               |
| Cloud infrastructure team      | Restore networking and compute        |
| Data engineering team          | Recover ingestion and transformations |
| DBA or warehouse administrator | Restore warehouse objects             |
| Security team                  | Validate access controls              |
| Business data owner            | Approve recovered data accuracy       |
| Compliance team                | Evaluate regulatory impact            |
| BI team                        | Restore dashboards and reports        |

Technical recovery should not be considered complete until the required business owners confirm that critical services are usable.

## 13. Monitoring and alerting

I would create a centralized disaster recovery dashboard with continuously monitored metrics.

| Metric                        | Example alert condition                |
| ----------------------------- | -------------------------------------- |
| Latest recoverable backup age | Exceeds backup policy                  |
| Backup failure count          | Any critical backup failure            |
| Replication lag               | Exceeds 10 minutes                     |
| RPO violation                 | Exceeds 15 minutes                     |
| Secondary region health       | Secondary unavailable                  |
| Backup copy status            | Cross-region copy incomplete           |
| CDC backlog                   | Exceeds recoverable capacity           |
| Source event retention        | Approaches required replay boundary    |
| Encryption key availability   | Required key inaccessible              |
| Restore verification          | Latest scheduled test failed           |
| Backup immutability           | Retention lock missing                 |
| Residency violations          | Unauthorized destination detected      |
| Retention violations          | Expired data remains without exception |

#### Example DR readiness dashboard

| Hypothetical indicator | Observed state | Context |
| --- | --- | --- |
| Replication lag | 4 minutes | 15-minute target |
| Backup success rate | 99.8% | Last 30 days |
| Last tested RTO | 40 minutes | 60-minute target |
| Unresolved residency violations | 0 | Policy monitoring |
| Secondary warehouse | Ready | Readiness check |
| Immutable backup storage | Protected | Protection check |
| CDC replay infrastructure | Ready | Readiness check |
| Backup investigations | 1 pending | Requires investigation |

These values illustrate a dashboard layout; they are not measured platform status.

Monitoring infrastructure should not depend exclusively on the region being monitored. Otherwise, the organization might lose both the warehouse and its visibility into the failure.

## 14. Common disaster recovery design mistakes

| Mistake                                                | Consequence                                   |
| ------------------------------------------------------ | --------------------------------------------- |
| Treating replication as backup                         | Accidental deletions propagate                |
| Backing up warehouse tables only                       | Pipelines and dependencies cannot recover     |
| Never testing restoration                              | Recovery failures discovered during disasters |
| Ignoring encryption key availability                   | Backups become inaccessible                   |
| Replicating into prohibited regions                    | Compliance violations                         |
| Retaining all data indefinitely                        | Privacy risks and excessive cost              |
| Ignoring pipeline checkpoints                          | Duplicate or missing records                  |
| Allowing both regions to write                         | Split-brain and inconsistent data             |
| Using inconsistent table backups                       | Incorrect financial reports                   |
| Measuring only infrastructure recovery                 | Actual business RTO is missed                 |
| Keeping backups under production administrator control | Cyber recovery becomes vulnerable             |
| Ignoring failback                                      | Data divergence after primary recovery        |
| Sizing recovery for average traffic                    | Backlog cannot be cleared during peaks        |
| Restoring old data without deletion reconciliation     | Previously deleted personal data reappears    |
| Assuming multi-AZ means multi-region                   | Complete regional failure remains unprotected |

## 15. Recommended production architecture

For an enterprise financial data warehouse, I would generally choose an **active-passive, warm-standby disaster recovery architecture**, combined with independent immutable backups.

This assumes moderately stringent recovery requirements, such as a 15-minute RPO and a 60-minute RTO. More demanding workloads may require a different design.

| Layer               | Recommended approach                                 |
| ------------------- | ---------------------------------------------------- |
| Source databases    | Transaction logs and source recovery mechanisms      |
| Kafka               | Replicated ingestion and durable event archival      |
| Raw data lake       | Versioned cross-region object storage                |
| Warehouse           | Native replication or recoverable regional backups   |
| Historical backups  | Independent immutable storage                        |
| Orchestration       | Recoverable secondary Airflow environment            |
| Transformation      | Version-controlled Spark and SQL code                |
| Checkpoints         | Durable, replay-safe processing metadata             |
| Infrastructure      | Terraform-based regional deployment                  |
| Security            | Region-aware identity and encryption controls        |
| Data governance     | Centralized residency and retention policies         |
| Validation          | Automated reconciliation and quality checks          |
| Business continuity | Prioritized workloads and reduced-capacity operation |
| Recovery testing    | Regular restore, failover and failback exercises     |

The architecture should balance recovery speed, data loss exposure, operational complexity, compliance, and infrastructure cost.

## 16. Interview-ready answer

If asked this question in a Senior Data Engineer, Lead Data Engineer, or Data Architect interview, I would answer:

> I would begin by conducting a business impact analysis and defining RPO and RTO for each critical warehouse workload. RPO determines acceptable data loss, whereas RTO determines acceptable downtime.
>
> I would then design a multi-layer protection strategy combining warehouse-native backups, cross-region replication, immutable backup storage, and replayable CDC events. Replication provides availability and faster failover, while historical backups protect against accidental deletion, corruption, and malicious changes.
>
> For cross-region disaster recovery, I would prepare a secondary environment containing the warehouse, replicated raw data, ingestion infrastructure, orchestration, networking, security configurations, and processing checkpoints. I would use infrastructure as code to make recovery repeatable.
>
> During failover, I would fence the primary writers, identify the latest consistent recovery point, promote or restore the secondary warehouse, replay missing events using idempotent processing, reconcile business metrics, and redirect downstream applications.
>
> For accidental table deletion, I would prefer targeted recovery using Redshift snapshots, Snowflake Time Travel, or BigQuery historical table restoration instead of restoring the entire warehouse.
>
> I would enforce data residency through region restrictions and governed data movement, and implement metadata-driven retention policies, immutable backups, legal holds, and automated deletion workflows.
>
> Finally, I would regularly test table restoration, regional failover, failback, CDC replay, and business continuity procedures, measuring actual RPO and RTO rather than assuming vendor capabilities guarantee them.

**The most important principle is that disaster recovery is not simply a database restoration problem. It is an end-to-end distributed system recovery problem involving data, infrastructure, processing state, security, governance, and business operations.**
