# How would you implement disaster recovery and data residency in BigQuery?

Disaster recovery (DR) in BigQuery involves designing a data warehouse that can recover from infrastructure failures, regional outages, accidental data deletion, and data corruption while meeting business continuity requirements.

Residency in this scenario is an organization-defined requirement for approved storage, processing, replicas and backups. Dataset location alone does not establish every network, service-metadata, support-access or sovereignty requirement; scope and validate those controls separately. The EU-only financial example below is a hypothetical policy, not a statement that one location choice certifies compliance.

For example, a European financial institution might have the following requirements:

- All sensitive customer data must remain within the European Union.
- Failure of an entire Google Cloud region must not stop critical reporting.
- No more than 15 minutes of committed data can be lost.
- Critical analytical workloads must recover within 30 minutes.
- Backup, encryption, ingestion, and monitoring infrastructure must comply with residency requirements.

To achieve this, I would combine BigQuery managed disaster recovery, cross-region dataset replication, failover reservations, independent backups, organization policies, and automated recovery procedures.

## 1. Understanding BigQuery's built-in availability

Before designing disaster recovery, it is important to understand what BigQuery already provides.

[data-warehouse-diagram:bq-dr-availability]

BigQuery automatically maintains redundant copies of data across two different availability zones within a single geographic region using synchronous replication.

Built-in zonal redundancy protects against zone failures, not the destruction of an entire region.

If one availability zone fails, BigQuery can continue operating using the available infrastructure, although some running queries might need to be retried.

However, this does not automatically protect against the failure of an entire region.

| Failure scenario               | Built-in protection                           |
| ------------------------------ | --------------------------------------------- |
| Individual disk failure        | Yes                                           |
| Individual server failure      | Yes                                           |
| Availability zone failure      | Yes                                           |
| Temporary regional outage      | No automatic cross-region failover by default |
| Permanent regional destruction | Requires geographic redundancy                |
| Accidental table deletion      | Time Travel, within its retention window      |
| Historical data corruption     | Requires Time Travel, snapshots or backups    |

Built-in dual-zone protection remains within the selected location; it is separate from geographic DR. [BigQuery location and redundancy](https://docs.cloud.google.com/bigquery/docs/locations).

## 2. What is the difference between regional and multi-regional datasets?

When creating a BigQuery dataset, you must select its geographic location.

BigQuery traditionally offers two location categories: single-region locations and multi-region locations.

### 2.1 Regional datasets

A regional dataset is associated with a specific Google Cloud region.

Examples:

| Region         | Location    |
| -------------- | ----------- |
| `asia-south1`  | Mumbai      |
| `asia-south2`  | Delhi       |
| `europe-west3` | Frankfurt   |
| `europe-west4` | Netherlands |
| `europe-west9` | Paris       |
| `us-central1`  | Iowa        |

Create a regional dataset:

```sql
CREATE SCHEMA `finance-prod.transactions`
OPTIONS (
    location = 'europe-west3',
    description = 'European financial transactions'
);
```

The dataset is stored and processed within the selected BigQuery location.

Advantages include precise geographic control, predictable workload locality, easier alignment with regional storage and compute services, and explicit selection of a geographically separate disaster recovery region.

The disadvantage is that a full regional outage can make the dataset unavailable unless you configure additional recovery infrastructure.

### 2.2 Multi-regional datasets

BigQuery's traditional multi-region locations are:

| Multi-region | Geographic boundary |
| ------------ | ------------------- |
| `US`         | United States       |
| `EU`         | European Union      |

```sql
CREATE SCHEMA `finance-prod.analytics`
OPTIONS (
    location = 'EU'
);
```

A common misconception is that an `EU` dataset is automatically replicated across multiple European countries.

**That is incorrect.**

BigQuery stores the dataset redundantly across zones within a single underlying region. Selecting `EU` or `US` does not automatically provide cross-region redundancy.

[data-warehouse-diagram:bq-dr-locations]

A regional identifier selects a specific supported region; the traditional EU/US identifiers select their documented location scopes. Neither automatically supplies a geographically independent regional standby.

### 2.3 Regional vs. multi-regional comparison

| Feature                              | Regional          | Multi-regional              |
| ------------------------------------ | ----------------- | --------------------------- |
| Geographic control                   | Specific region   | Broader geographic boundary |
| Zonal redundancy                     | Yes               | Yes                         |
| Automatic cross-region replication   | No                | No                          |
| Automatic regional disaster recovery | No                | No                          |
| Country-specific residency           | Easier to enforce | May be insufficient         |
| Physical region selection            | Customer          | BigQuery                    |
| Explicit DR configuration            | Required          | Required                    |

Use the current documented location names and supported DR pairing rules. The current location documentation continues to describe regions and multi-regions; an asserted future terminology transition is not needed to design recovery. [BigQuery locations](https://docs.cloud.google.com/bigquery/docs/locations).

For enterprise disaster recovery, I would generally prefer two explicitly selected, geographically separated regional locations within the permitted residency boundary.

For example:

| Residency requirement | Primary region | DR region         |
| --------------------- | -------------- | ----------------- |
| European Union        | Frankfurt      | Paris             |
| Germany only          | Frankfurt      | Berlin            |
| India only            | Mumbai         | Delhi             |
| Australia only        | Sydney         | Melbourne         |
| United States         | Iowa           | Northern Virginia |

These listed candidate pairs appear within supported managed-DR location groups; verify current pair restrictions, quota and all dependent services for the actual deployment. A geographically permitted pair does not by itself establish an approved processing/access policy. [Managed DR location pairs](https://docs.cloud.google.com/bigquery/docs/managed-disaster-recovery#locations).

## 3. How does cross-region replication work in BigQuery?

Cross-region replication (CRR) allows you to maintain copies of a BigQuery dataset in different geographic locations.

Unlike built-in zonal replication, cross-region replication is **asynchronous**.

### 3.1 Internal architecture

The replication process works as follows:

1. The primary dataset receives inserts, updates, deletes and supported metadata changes.
2. BigQuery creates an initial copy of the dataset in the secondary region.
3. Once the initial backfill completes, ongoing changes are replicated asynchronously.
4. The secondary replica is available for read-only queries.
5. During a supported promotion, the secondary replica becomes writable and assumes the primary role.

Because replication is asynchronous, newly committed data might not immediately appear in the secondary region.

[data-warehouse-diagram:bq-dr-replication]

### 3.2 Implementation using SQL

The repeated CREATE SCHEMA below is an alternative setup definition for the earlier transactions dataset. Create each selected dataset/replica once in its proper job location; these are configuration examples, not a script to rerun against already-created production objects. The earlier transactions replica is named paris_replica; other datasets can use their own replica names in the same destination.

**Step 1: Create the primary dataset**

```sql
CREATE SCHEMA `finance-prod.transactions`
OPTIONS (
    location = 'europe-west3'
);
```

**Step 2: Create the secondary replica**

```sql
ALTER SCHEMA `finance-prod.transactions`
ADD REPLICA `paris_replica`
OPTIONS (
    location = 'europe-west9'
);
```

BigQuery manages the initial copying and subsequent replication.

You do not need to build separate Spark jobs, Airflow DAGs or custom CDC pipelines solely to replicate native BigQuery tables.

**Step 3: Check replication status**

Run the following query with the job location set to `europe-west9`.

```sql
SELECT
    schema_name,
    replica_name,
    location,
    creation_complete,
    replica_primary_assigned,
    replica_primary_assignment_complete,
    replication_time
FROM
    `finance-prod.region-europe-west9`
    .INFORMATION_SCHEMA.SCHEMATA_REPLICAS
WHERE schema_name = 'transactions';
```

Important fields:

| Field                                 | Meaning                                    |
| ------------------------------------- | ------------------------------------------ |
| `creation_complete`                   | Initial replication has completed          |
| `replica_primary_assigned`            | Replica has been assigned the primary role |
| `replica_primary_assignment_complete` | Primary promotion has completed            |
| `replication_time`                    | Latest reported synchronization point      |
| `location`                            | Geographic location of the replica         |

Require the expected dataset inventory and completed backfill before attaching/promoting it. Assignment and assignment-complete are distinct flags; a nonempty status query is not proof every dependency is ready. [Replica status fields](https://docs.cloud.google.com/bigquery/docs/information-schema-schemata-replicas).

### 3.3 Querying a secondary replica

You can explicitly execute a read query in the secondary location.

```bash
bq --location=europe-west9 query \
  --use_legacy_sql=false \
  'SELECT COUNT(*)
   FROM `finance-prod.transactions.payments`'
```

The logical dataset name remains the same.

However, the query executes against the replica associated with the specified location.

This can support regional reporting, replica validation and read-only business continuity.

Separate query compute is required for normal reads against the standby replica.

### 3.4 Replication lag

Consider the following sequence:

| Time  | Primary           | Secondary         |
| ----- | ----------------- | ----------------- |
| 10:00 | 1,000,000 records | 1,000,000 records |
| 10:01 | 1,010,000 records | 1,000,000 records |
| 10:03 | 1,030,000 records | 1,010,000 records |
| 10:05 | 1,050,000 records | 1,030,000 records |

The counts illustrate a twenty-thousand-record gap and an approximate two-minute lag only under the assumed ordered ten-thousand-per-minute append pattern. Count differences alone cannot measure time lag or prove sequence completeness when updates/deletes/duplicates exist.

If the primary region is permanently lost at that moment, the most recent 20,000 records might need to be recovered from upstream systems.

This is why I would retain a replayable source of truth independently of BigQuery.

[data-warehouse-diagram:bq-dr-lag]

### 3.5 Important limitations of cross-region replication

Not every BigQuery resource or dependency is fully replicated.

| Resource                | Production consideration                                 |
| ----------------------- | -------------------------------------------------------- |
| Native BigQuery tables  | Supported                                                |
| Logical views           | Referenced datasets must also be available locally       |
| Materialized views      | Dependencies and freshness must be validated             |
| External tables         | Definitions may replicate, but underlying files do not   |
| BigLake tables          | Standard cross-region replication has limitations        |
| Stored procedures       | Regional dependencies must be available                  |
| Remote functions        | Regional connections must be configured                  |
| Scheduled queries       | Must be recreated in the promoted location               |
| Search indexes          | Index data must be regenerated                           |
| Policy tags             | Regional taxonomies and bindings require attention       |
| CMEK                    | Secondary region encryption keys must be configured      |
| Streaming ingestion     | Replication is best-effort and may experience higher lag |
| Fine-grained DML tables | Cross-region replication is unsupported                  |

Streaming writes from the Storage Write API, Datastream and native BigQuery CDC require particular attention because their replication latency may be higher than that of ordinary batch workloads.

### 3.6 Replication costs

Cross-region replication introduces additional costs.

Suppose the primary warehouse contains 100 TB of data and generates 2 TB of daily changes.

| Component                      | Illustrative usage   |
| ------------------------------ | -------------------- |
| Primary storage                | 100 TB               |
| Secondary storage              | 100 TB               |
| Initial replication            | Approximately 100 TB |
| Monthly change volume          | Approximately 60 TB  |
| Total steady-state stored data | 200 TB               |

Actual billable replication bytes depend on the workload and billing model.

The main cost components are secondary storage, replication data transfer, and any additional query compute used in the secondary location.

BigQuery-managed replication itself does not consume your query slots.

## 4. Cross-region replication vs. managed disaster recovery

This is one of the most important distinctions in a BigQuery architecture interview.

**Cross-region replication alone is not equivalent to managed disaster recovery.**

[data-warehouse-diagram:bq-dr-managed]

BigQuery managed disaster recovery combines replicated storage with standby compute capacity and coordinated failover.

| Feature                                        | Cross-region replication      | Managed disaster recovery          |
| ---------------------------------------------- | ----------------------------- | ---------------------------------- |
| Dataset replication                            | Yes                           | Yes                                |
| Secondary read access                          | Yes                           | Yes                                |
| Secondary compute provision                    | Separately managed            | Baseline standby capacity included |
| Planned primary promotion                      | Yes                           | Yes                                |
| Promotion during primary region unavailability | No                            | Yes, using hard failover           |
| Turbo replication                              | No managed DR turbo objective | Yes                                |
| Coordinated reservation failover               | No                            | Yes                                |
| Regional outage recovery                       | Limited                       | Designed for it                    |
| Enterprise Plus requirement                    | Not inherently required       | Required                           |

With ordinary cross-region replication, a planned promotion can be performed using:

```sql
ALTER SCHEMA `finance-prod.transactions`
SET OPTIONS (
    primary_replica = 'paris_replica'
);
```

However, this promotion requires the original primary region to be available.

Ordinary dataset promotion requires the primary to be available. An attached managed-DR dataset instead follows its failover reservation and cannot be independently promoted with ordinary CRR commands. Hard failover can recover through a primary outage but can lose unreplicated data or ACL changes; restore and verify intended access before exposing the promoted data. [Managed DR behavior](https://docs.cloud.google.com/bigquery/docs/managed-disaster-recovery).

### 4.1 Managed disaster recovery objectives

[data-warehouse-diagram:bq-dr-objectives]

The documented infrastructure objectives are **fifteen-minute secondary staleness per dataset**, after backfill and subject to bandwidth/configuration conditions, and **five-minute compute availability after initiating failover**. They do not include outage detection, incident authorization, orchestration, security validation, replay or business-service restoration. Streaming/CDC replication has documented best-effort lag caveats, so independently validate the actual source-to-consumer recovery objective.

## 5. How would you implement BigQuery managed disaster recovery?

### 5.1 Reference architecture

Consider a financial data warehouse with the following illustrative requirements.

| Parameter           | Requirement       |
| ------------------- | ----------------- |
| Primary region      | Frankfurt         |
| Secondary region    | Paris             |
| Geographic boundary | European Union    |
| Warehouse size      | 100 TB            |
| Daily ingestion     | 2 TB              |
| Business RPO        | 15 minutes        |
| Business RTO        | 30 minutes        |
| Processing          | Batch ETL and CDC |
| BigQuery edition    | Enterprise Plus   |
| Baseline capacity   | 500 slots         |

Active-passive architecture with one writable warehouse region and a geographically separate standby.

[data-warehouse-diagram:bq-dr-reference]

### 5.2 Step 1: Replicate all critical datasets

A warehouse typically contains several layers:

[data-warehouse-diagram:bq-dr-datasets]

Replicate the six illustrated warehouse-layer datasets plus transactions from the earlier setup, and ensure all seven already exist in the primary location. The expanded SQL below covers the six layers; transactions already has its Paris replica. Inventory any additional dependency rather than assuming this sample list is complete.

```sql
ALTER SCHEMA `finance-prod.raw`
ADD REPLICA `paris`
OPTIONS(location = 'europe-west9');

ALTER SCHEMA `finance-prod.staging`
ADD REPLICA `paris`
OPTIONS(location = 'europe-west9');

ALTER SCHEMA `finance-prod.curated`
ADD REPLICA `paris`
OPTIONS(location = 'europe-west9');

ALTER SCHEMA `finance-prod.reporting`
ADD REPLICA `paris`
OPTIONS(location = 'europe-west9');

ALTER SCHEMA `finance-prod.reference_data`
ADD REPLICA `paris`
OPTIONS(location = 'europe-west9');

ALTER SCHEMA `finance-prod.pipeline_control`
ADD REPLICA `paris`
OPTIONS(location = 'europe-west9');
```

The pipeline control dataset is especially important because it may contain ingestion checkpoints, watermarks, batch identifiers, reconciliation records and processing status.

I would also maintain critical replay checkpoints in an independently resilient system because the BigQuery control dataset itself can experience replication lag.

### 5.3 Step 2: Configure a failover reservation

In the Google Cloud console, navigate to BigQuery → Workload management → Create reservation.

Configure the following:

| Reservation option       | Value           |
| ------------------------ | --------------- |
| Name                     | `finance-dr`    |
| Primary location         | `europe-west3`  |
| Secondary location       | `europe-west9`  |
| Edition                  | Enterprise Plus |
| Baseline slots           | 500             |
| Maximum reservation size | 1,500           |
| Administration project   | `finance-admin` |

If an Enterprise Plus reservation already exists, you can configure its secondary location using SQL:

```sql
ALTER RESERVATION
    `finance-admin.region-europe-west3.finance-dr`
SET OPTIONS (
    secondary_location = 'europe-west9'
);
```

The reservation establishes the standby compute configuration in the secondary region.

### 5.4 Step 3: Create workload assignments

Assign execution projects to the reservation.

```sql
CREATE ASSIGNMENT
    `finance-admin.region-europe-west3.finance-dr.etl-query`
OPTIONS (
    assignee = 'projects/finance-etl',
    job_type = 'QUERY'
);
```

Create a separate assignment for load jobs:

```sql
CREATE ASSIGNMENT
    `finance-admin.region-europe-west3.finance-dr.etl-pipeline`
OPTIONS (
    assignee = 'projects/finance-etl',
    job_type = 'PIPELINE'
);
```

This distinction is important.

Once datasets are attached to a managed DR reservation, writes must use Enterprise Plus reservation capacity. Load jobs cannot fall back to the free shared slot pool.

Without the appropriate `PIPELINE` assignment, ingestion jobs could fail even though replication itself is healthy.

### 5.5 Step 4: Attach datasets to the failover reservation

After the initial dataset replication has completed:

```sql
ALTER SCHEMA `finance-prod.transactions`
SET OPTIONS (
    failover_reservation = 'finance-admin.finance-dr'
);
```

Attach every required replicated dataset after its backfill completes and its paired locations match. Validate QUERY and PIPELINE assignment conflicts/names and region quota before configuration. The assignment SQL now supplies distinct required assignment IDs. [CREATE ASSIGNMENT syntax](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/data-definition-language#create_assignment_statement).

During failover, the reservation and associated datasets can be promoted together.

### 5.6 Step 5: Size the standby compute capacity

Suppose normal usage is:

| Workload                  | Required slots |
| ------------------------- | -------------- |
| Critical ingestion        | 150            |
| Financial transformations | 150            |
| Regulatory reporting      | 100            |
| Operational dashboards    | 100            |
| Noncritical analytics     | 300            |
| Total                     | 800            |

During a disaster, I would prioritize the first four workloads.

[data-warehouse-diagram:bq-dr-standby]

The critical modeled demand is **150 ingestion + 150 transformations + one hundred regulatory + one hundred dashboards = five hundred slots**. Three hundred noncritical slots bring normal demand to eight hundred. The example five-hundred baseline covers the modeled critical share with **no extra baseline headroom**; validate bursts and mixed QUERY/PIPELINE scheduling before accepting it.

Noncritical workloads can remain suspended until additional capacity becomes available.

I would provision 500 baseline slots and configure autoscaling for additional demand.

Only the reservation baseline should be treated as assured standby capacity for this design. Autoscaling following failover depends on available resources in the secondary region.

The documented standby baseline is allocated against secondary quota and is included without an additional secondary-compute charge. It is not available for ordinary standby stale reads, which need separate purchased compute. Secondary storage, turbo-replication transfer and other services remain billable; autoscale after failover is availability dependent. [Managed DR capacity/pricing](https://docs.cloud.google.com/bigquery/docs/managed-disaster-recovery#pricing).

## 6. How would you design a failover strategy?

A failover strategy defines how applications, ingestion pipelines, analytical workloads and users transition from the primary region to the secondary region.

There are three common architectural approaches.

### 6.1 Active-passive architecture

In this architecture, one region handles production writes while the secondary region maintains a replica.

| Frankfurt         | Paris                        |
| ----------------- | ---------------------------- |
| Production writes | Read-only replica            |
| Production ETL    | Standby ETL                  |
| Active reporting  | Optional read-only reporting |
| Active compute    | Standby compute              |

During a disaster, Paris becomes the primary region.

**Advantages:** simpler consistency management, fewer write conflicts, lower operational complexity and coordinated recovery.

**Disadvantages:** asynchronous replication lag and a temporary interruption during failover.

This would be my preferred architecture for a transactional financial data warehouse using BigQuery managed disaster recovery.

### 6.2 Active-active architecture

Both regions actively process workloads.

However, BigQuery dataset replication does not provide simultaneous multi-primary writes to the same replicated dataset.

To implement active-active processing, you would need independently writable datasets and application-level synchronization.

For example:

[data-warehouse-diagram:bq-dr-activeactive]

Both pipelines consume the same durable event stream and independently maintain their datasets.

This can reduce recovery time, but introduces challenges such as duplicate processing, inconsistent transformation results, ordering problems, synchronization of schemas and higher compute costs.

I would choose this approach only when the business requires availability beyond what managed active-passive recovery can provide.

### 6.3 Backup-and-restore architecture

This approach periodically creates independent backups and restores them when disaster occurs.

[data-warehouse-diagram:bq-dr-restore]

This is appropriate for noncritical historical data where several hours of downtime are acceptable.

### 6.4 Architecture comparison

| Factor            | Backup and restore   | Active-passive        | Active-active                  |
| ----------------- | -------------------- | --------------------- | ------------------------------ |
| Cost              | Low                  | Medium to high        | High                           |
| Complexity        | Low                  | Medium                | Very high                      |
| Recovery time     | Hours or days        | Minutes               | Potentially seconds to minutes |
| Recovery point    | Backup-dependent     | Replication-dependent | Ingestion-dependent            |
| Write consistency | Simple               | Relatively simple     | Complex                        |
| Suitable workload | Historical analytics | Enterprise warehouse  | Mission-critical analytics     |

The RPO and RTO values depend on the complete architecture, not merely the selected recovery pattern.

## 7. Hard failover vs. soft failover

BigQuery managed disaster recovery supports two failover mechanisms.

### 7.1 Hard failover

Hard failover promotes the secondary reservation and associated datasets without waiting for all outstanding changes from the primary region.

It can proceed even when the original primary region is unavailable.

Example:

```sql
ALTER RESERVATION
    `finance-admin.region-europe-west9.finance-dr`
SET OPTIONS (
    is_primary = TRUE,
    failover_mode = 'HARD'
);
```

Use hard failover when the primary region is unavailable, the outage duration is uncertain, or waiting would violate the business RTO.

The trade-off is potential loss of changes that had not replicated.

[data-warehouse-diagram:bq-dr-failover]

### 7.2 Soft failover

Soft failover waits for committed changes to synchronize before completing the transition.

Both regions must be available.

```sql
ALTER RESERVATION
    `finance-admin.region-europe-west9.finance-dr`
SET OPTIONS (
    is_primary = TRUE,
    failover_mode = 'SOFT'
);
```

Suitable scenarios include planned infrastructure maintenance, regional migrations, disaster recovery exercises and planned failback.

### 7.3 Comparison

| Parameter                        | Hard failover           | Soft failover             |
| -------------------------------- | ----------------------- | ------------------------- |
| Primary region must be available | No                      | Yes                       |
| Wait for pending replication     | No                      | Yes                       |
| Potential committed data loss    | Yes                     | Designed to avoid it      |
| Recovery speed                   | Faster                  | Synchronization-dependent |
| Typical use                      | Regional disaster       | Planned migration         |
| Planned failback                 | Generally not preferred | Preferred                 |

BigQuery does not automatically initiate managed regional failover. Your organization must explicitly trigger the operation.

I would automate detection and recovery preparation but require an authorized incident commander to approve a production hard failover because of its potential data-loss implications.

## 8. How would you handle an actual regional outage?

Suppose the Frankfurt region becomes unavailable at 10:00 AM.

I would follow a predefined disaster recovery runbook.

1. **Detect regional outage**

   Check service health, query failures, ingestion errors and independent regional health probes.
2. **Declare disaster**

   Confirm the issue is regional rather than a pipeline, IAM or quota problem.
3. **Fence primary writers**

   Suspend affected ingestion and transformation jobs to prevent inconsistent processing.
4. **Evaluate replication lag**

   Determine the most recent synchronized checkpoint and potential missing data.
5. **Promote secondary region**

   Initiate hard failover after approval.
6. **Redirect workloads**

   Change application, orchestration and query locations to Paris.
7. **Validate and reconcile**

   Test security policies, critical queries, data completeness and write operations.
8. **Resume production**

   Restart ingestion, replay missing events and restore reporting services.

### 8.1 Detect the outage

I would monitor signals from multiple independent systems.

| Signal                      | What it indicates              |
| --------------------------- | ------------------------------ |
| BigQuery query failure rate | Analytical workload disruption |
| Load job failures           | Batch ingestion disruption     |
| Storage Write API errors    | Streaming disruption           |
| Dataflow backlog            | Processing interruption        |
| Replication latency         | Potential data-loss exposure   |
| Synthetic query failures    | Regional service availability  |
| Google Cloud Service Health | Infrastructure incidents       |

A single failed query should not trigger disaster recovery.

For example, a query might fail because of invalid SQL, insufficient IAM permissions or exhausted resource quotas.

The outage decision should correlate multiple signals.

### 8.2 Pause and fence ingestion workloads

Before promoting the secondary region, I would suspend or fence writers associated with the original region.

This includes Dataflow streaming pipelines, Datastream integrations, Airflow DAGs, Spark jobs, scheduled queries and application-level BigQuery writers.

The purpose is to prevent stale writers from unexpectedly resuming when the original region recovers.

I would maintain a centrally managed control configuration:

```json
{
  "active_region": "europe-west9",
  "failover_epoch": 12,
  "state": "PROMOTING",
  "primary_writes_enabled": false,
  "secondary_writes_enabled": false,
  "incident_id": "DR-2026-001"
}
```

The revised JSON is a PROMOTING-state illustration with both write paths disabled. After completed promotion, access checks and reconciliation, an atomic controlled transition can authorize Paris writers. Merely reading a region/epoch flag before a write has a check-versus-write race: use an authoritative lease/ownership protocol, controlled submission/IAM boundaries and handling for in-flight ambiguous jobs. No client-side JSON field by itself fences BigQuery writes.

The configuration store itself must remain available when either warehouse region fails.

[data-warehouse-diagram:bq-dr-fence]

### 8.3 Initiate hard failover

```sql
ALTER RESERVATION
    `finance-admin.region-europe-west9.finance-dr`
SET OPTIONS (
    is_primary = TRUE,
    failover_mode = 'HARD'
);
```

After initiating the failover, verify promotion:

```sql
SELECT
    schema_name,
    replica_name,
    creation_complete,
    replica_primary_assigned,
    replica_primary_assignment_complete
FROM
    `finance-prod.region-europe-west9`
    .INFORMATION_SCHEMA.SCHEMATA_REPLICAS
WHERE schema_name IN (
    'transactions', 'raw', 'staging', 'curated',
    'reporting', 'reference_data', 'pipeline_control'
);
```

Compare returned rows with the complete expected dataset set and require creation_complete, primary-assigned and assignment-complete for **each** before releasing that workload. The revised query retains incomplete rows; an absent dataset is a failure, not a row to silently drop through a ready-only filter.

### 8.4 Redirect applications and query clients

The dataset name can remain unchanged, but the BigQuery job location must be updated.

For example, using Python:

```python
from google.cloud import bigquery

ACTIVE_REGION = "europe-west9"
client = bigquery.Client(project="finance-etl", location=ACTIVE_REGION)
query = """
SELECT COUNT(*) AS total_transactions
FROM `finance-prod.transactions.payments`
WHERE is_deleted = FALSE
"""
result = client.query(query, location=ACTIVE_REGION).result()
for row in result:
    print(row.total_transactions)
```

In production, I would retrieve `ACTIVE_REGION` from a resilient configuration service rather than hardcode it.

This avoids modifying hundreds of individual SQL queries during an incident.

[data-warehouse-diagram:bq-dr-redirect]

### 8.5 Recover Airflow pipelines

If Airflow or Cloud Composer is deployed only in Frankfurt, recovering BigQuery in Paris will not automatically recover orchestration.

I would maintain a standby orchestration environment in Paris with the same DAG definitions and required configuration.

```python
import os
from airflow.providers.google.cloud.operators.bigquery import BigQueryInsertJobOperator

ACTIVE_REGION = os.environ["ACTIVE_BQ_REGION"]
transform_task = BigQueryInsertJobOperator(
    task_id="transform_transactions",
    project_id="finance-etl",
    location=ACTIVE_REGION,
    configuration={
        "query": {
            "query": """
BEGIN TRANSACTION;
DELETE FROM `finance-prod.curated.daily_sales`
WHERE business_date = @business_date;
INSERT INTO `finance-prod.curated.daily_sales`
    (business_date, currency, total_amount, transaction_count)
SELECT business_date, currency, total_amount, transaction_count
FROM `finance-prod.raw.daily_sales`
WHERE business_date = @business_date;
COMMIT TRANSACTION;
""",
            "useLegacySql": False,
            "parameterMode": "NAMED",
            "queryParameters": [{
                "name": "business_date",
                "parameterType": {"type": "DATE"},
                "parameterValue": {"value": "{{ ds }}"},
            }],
        }
    },
)
```

The repaired Airflow task uses a transactionally replaced closed business date rather than unconditional append. It assumes precreated matching daily_sales tables with business_date, currency, total_amount and transaction_count; a prevalidated immutable published raw snapshot with one non-null row per intended day/currency; and a single fenced publisher. Empty verified source days clear the selected date. Bind the intended business date through query parameters; an unpublished/missing source cut must fail preflight rather than erase valid results. This is a task snippet inside an existing compatible DAG, not orchestration failover setup or a lease implementation.

The standby Airflow environment should have access to replicated DAG definitions, secrets, service accounts, dependencies and pipeline checkpoints.

I would prevent both Airflow environments from simultaneously executing the same production DAGs.

### 8.6 Recreate scheduled queries

BigQuery scheduled queries are associated with the location in which they were created.

They do not automatically move to the newly promoted region.

I would manage scheduled-query configurations using infrastructure as code or deployment scripts.

During recovery, the runbook should disable old schedules, recreate them in the secondary location, validate destination tables and resume scheduling.

### 8.7 Recover external dependencies

Consider this logical view:

```sql
CREATE VIEW `finance-prod.reporting.payment_summary`
AS
SELECT
    p.customer_id,
    c.customer_name,
    p.currency,
    SUM(p.amount) AS total_amount
FROM
    `finance-prod.transactions.payments` p
JOIN
    `finance-prod.reference_data.customers` c
ON
    p.customer_id = c.customer_id
WHERE p.is_deleted = FALSE
GROUP BY
    p.customer_id,
    c.customer_name,
    p.currency;
```

If `transactions` is replicated to Paris but `reference_data` is not, the view will fail after failover.

The revised view preserves currency and excludes logical tombstones. It assumes the customer reference has one intended current row per customer; historical customer attributes need an as-of model. Recovery must validate the entire dependency graph and publication cut, not only the transaction table.

[data-warehouse-diagram:bq-dr-dependencies]

| Dependency               | Recovery action                             |
| ------------------------ | ------------------------------------------- |
| Reference datasets       | Replicate to secondary region               |
| GCS external tables      | Maintain compatible secondary storage       |
| Cloud SQL federation     | Provide a recoverable source database       |
| Remote functions         | Deploy secondary endpoint and connection    |
| KMS keys                 | Configure secondary encryption keys         |
| Scheduled queries        | Recreate schedules                          |
| Search indexes           | Allow for regeneration                      |
| Policy tag taxonomies    | Recreate and validate bindings              |
| Service accounts and IAM | Validate permissions                        |
| Monitoring               | Maintain independent regional observability |

### 8.8 Recover unreplicated records

Suppose the primary region failed at 10:00 AM, but the secondary replica was last fully synchronized at 9:53 AM.

There is a potential seven-minute data gap.

I would replay events beginning at or before the last confirmed checkpoint, using overlapping replay and deduplication.

For PostgreSQL CDC, this could involve WAL positions or durable event offsets. For Kafka, it could involve partition offsets. For batch ingestion, it could involve batch IDs and source-file manifests.

For a **conventional writable current-state table**, the example below defines a stable payment-key/sequence/tombstone contract. It is not a DML recovery recipe for an active native-BigQuery-CDC target. Before application, validate one globally scoped payment identity per row, non-null comparable source sequences, valid I/U/D operations, full after-images for I/U and equivalent duplicates only. Quarantine contradictory equal-key/equal-sequence payloads and fence the target to one logical writer.

```sql
CREATE TABLE `finance-prod.transactions.payments` (
    payment_id STRING NOT NULL,
    customer_id STRING,
    transaction_timestamp TIMESTAMP,
    amount NUMERIC,
    currency STRING,
    status STRING,
    source_sequence INT64 NOT NULL,
    updated_at TIMESTAMP,
    is_deleted BOOL NOT NULL
);
```

This is a schema illustration for initial setup, not a command to recreate an existing production table. Staging replayed_payments has the same payload fields plus operation.

A version-aware idempotent recovery transformation is:

```sql
MERGE `finance-prod.transactions.payments` AS target
USING (
    SELECT payment_id, customer_id, transaction_timestamp,
           amount, currency, status, source_sequence, updated_at, operation
    FROM `finance-prod.staging.replayed_payments`
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY payment_id
        ORDER BY source_sequence DESC
    ) = 1
) AS source
ON target.payment_id = source.payment_id
WHEN MATCHED
    AND source.source_sequence > target.source_sequence
THEN UPDATE SET
    customer_id = source.customer_id,
    transaction_timestamp = source.transaction_timestamp,
    amount = source.amount,
    currency = source.currency,
    status = source.status,
    source_sequence = source.source_sequence,
    updated_at = source.updated_at,
    is_deleted = (source.operation = 'D')
WHEN NOT MATCHED
THEN INSERT (
    payment_id, customer_id, transaction_timestamp, amount, currency,
    status, source_sequence, updated_at, is_deleted
)
VALUES (
    source.payment_id, source.customer_id, source.transaction_timestamp,
    source.amount, source.currency, source.status, source.source_sequence,
    source.updated_at, source.operation = 'D'
);
```

The revised MERGE keeps logical tombstones, including first-seen deletes, so older replayed updates cannot resurrect a payment. Source sequences must remain comparable across source epochs/snapshots. Filter is_deleted = FALSE in active reporting and retain deletion/version evidence for the full supported replay horizon. Equal-version conflicts and duplicate target keys must be rejected before this simplified application.

A complete CDC implementation must also handle deletes, tombstones, late-arriving events, transaction boundaries and partition pruning.

The objective is to make replay safe even when some recovered records already exist in BigQuery.

[data-warehouse-diagram:bq-dr-replay]

## 9. How would you implement failback after the original region recovers?

Failback is the process of returning workloads to their original primary region.

Suppose Paris has been serving production workloads for six hours, and Frankfurt becomes available again.

I would not immediately redirect applications back to Frankfurt.

The correct sequence is to verify Frankfurt's health, confirm replication from Paris to Frankfurt has recovered, reconcile both regions, validate reservation capacity and perform a controlled soft failover.

```sql
ALTER RESERVATION
    `finance-admin.region-europe-west3.finance-dr`
SET OPTIONS (
    is_primary = TRUE,
    failover_mode = 'SOFT'
);
```

After promotion, I would update the application routing, recreate regional schedules as necessary, resume Frankfurt ingestion and return Paris to standby operation.

[data-warehouse-diagram:bq-dr-failback]

Correct sequence: **Frankfurt primary/Paris standby → Paris promoted after outage → Frankfurt catches up from Paris and both sides are reconciled → controlled soft failback → Frankfurt primary/Paris standby**. Promotion or routing must not skip the synchronization/validation phase.

An important production consideration is that failback is not always necessary immediately. If Paris is operating normally, I may keep it as the primary until a scheduled maintenance window.

Repeated unnecessary failovers introduce operational risk.

## 10. How would you ensure data stays within a required geographic boundary?

Data residency must be implemented across the entire data platform, not just BigQuery storage.

For a financial organization with EU-only requirements, I would enforce the boundary at the infrastructure, application, security and governance levels.

### 10.1 Define the geographic boundary

| Geographic location     | EU-only policy |
| ----------------------- | -------------- |
| Frankfurt, Germany      | Allowed        |
| Paris, France           | Allowed        |
| Netherlands             | Allowed        |
| Belgium                 | Allowed        |
| London, United Kingdom  | Not allowed    |
| Zürich, Switzerland     | Not allowed    |
| Mumbai, India           | Not allowed    |
| Virginia, United States | Not allowed    |

Europe and the European Union are not interchangeable geographic boundaries.

[data-warehouse-diagram:bq-dr-boundary]

I would clarify whether the organization requires:

| Requirement              | Meaning                                             |
| ------------------------ | --------------------------------------------------- |
| Data residency           | Where data is physically stored                     |
| Data processing locality | Where processing takes place                        |
| Data sovereignty         | Which jurisdictions and access rules apply          |
| Access residency         | From where users and administrators may access data |
| Backup residency         | Where replicas and backups are retained             |

For strict regulatory workloads, all five may matter.

### 10.2 Enforce resource location organization policies

Google Cloud provides the following organization policy constraint:

```text
constraints/gcp.resourceLocations
```

This can restrict the creation of supported resources to approved locations.

An illustrative organization policy allowing EU locations is:

```yaml
name: organizations/123456789/policies/gcp.resourceLocations

spec:
  rules:
    - values:
        allowedValues:
          - in:eu-locations
```

Apply it using:

```bash
gcloud org-policies set-policy eu-location-policy.yaml
```

For stricter requirements, I could explicitly allow only the approved Frankfurt and Paris locations, along with any required compliant location identifiers for supporting services.

The location constraint controls supported resource creation; it does not retroactively migrate existing resources or independently fence every export, client or service-metadata path. Review the actual allowed group members and inheritance before choosing EU-wide versus Frankfurt/Paris-only scope. [Resource-location policy](https://docs.cloud.google.com/organization-policy/restrict-locations).

I would inventory existing resources before enforcing the policy.

### 10.3 Deploy the entire data platform within approved regions

The following components must be configured appropriately.

| Component         | Residency control                                   |
| ----------------- | --------------------------------------------------- |
| BigQuery          | Dataset and job location                            |
| Cloud Storage     | Approved bucket location                            |
| Dataflow          | Regional workers, staging and temporary storage     |
| Cloud Composer    | Approved environment region                         |
| Pub/Sub           | Message storage policy and processing configuration |
| Datastream        | Regional deployment and compliant destinations      |
| Cloud SQL         | Approved database and replica locations             |
| Cloud KMS         | Approved regional key locations                     |
| Cloud Logging     | Approved log bucket locations                       |
| Vertex AI         | Approved model and processing endpoints             |
| Disaster recovery | Approved region pairs                               |

A common architecture mistake is creating an EU BigQuery dataset while using a US-based temporary Cloud Storage bucket or an external AI API that processes sensitive data outside Europe.

### 10.4 Implement customer-managed encryption keys

BigQuery encrypts data at rest by default.

For regulated workloads, I would consider customer-managed encryption keys (CMEK) using Cloud KMS.

For example:

[data-warehouse-diagram:bq-dr-keys]

Create a CMEK-protected primary dataset:

```sql
CREATE SCHEMA `finance-prod.secure_transactions`
OPTIONS (
    location = 'europe-west3',
    default_kms_key_name =
      'projects/finance-security/locations/europe-west3/keyRings/bq/cryptoKeys/primary'
);
```

Create the secondary replica with its own regional key:

```sql
ALTER SCHEMA `finance-prod.secure_transactions`
ADD REPLICA `paris`
OPTIONS (
    location = 'europe-west9',
    replica_kms_key =
      'projects/finance-security/locations/europe-west9/keyRings/bq/cryptoKeys/secondary'
);
```

The BigQuery service identity must have the required encryption and decryption permissions on both keys.

Secondary encryption keys must be configured explicitly; primary CMEK configuration does not automatically create equivalent keys in another region.

CMEK provides control over encryption and access to keys, but encryption alone does not enforce geographic residency.

### 10.5 Implement VPC Service Controls

VPC Service Controls creates a security perimeter around supported Google Cloud services.

For example:

[data-warehouse-diagram:bq-dr-perimeter]

The perimeter can help prevent unauthorized movement of data into external Google Cloud projects or services.

Consider a compromised service account attempting to copy financial data from an internal BigQuery dataset to an external project. Even if its IAM permissions otherwise permit the operation, VPC Service Controls may block the transfer based on perimeter rules.

However, VPC Service Controls is a data-exfiltration control, not a geographic location policy. I would combine it with resource location constraints, IAM, approved endpoints and controlled network access.

### 10.6 Use regional API endpoints where supported

For strict processing and network-routing requirements, I would use supported BigQuery regional endpoints.

For example:

```text
https://bigquery.europe-west3.rep.googleapis.com
```

During failover:

```text
https://bigquery.europe-west9.rep.googleapis.com
```

I would validate support for each API and client library used by the application.

Regional endpoint support is API/operation specific and excludes some metadata and cross-location operations. Do not assume endpoint protection independently blocks every replication/copy path or restricts resource creation; combine approved endpoint usage with authorization and resource-location policies. The Python location example below/above does not itself configure a regional endpoint. [Regional endpoints](https://docs.cloud.google.com/bigquery/docs/regional-endpoints).

### 10.7 Implement IAM and data governance

I would follow least-privilege access control.

| Role                        | Responsibility                                |
| --------------------------- | --------------------------------------------- |
| Data engineer               | Manage approved ingestion and transformations |
| BI analyst                  | Read approved analytical datasets             |
| Security administrator      | Manage encryption and security policies       |
| DR administrator            | Manage failover reservations and recovery     |
| Auditor                     | Read logs and compliance evidence             |
| Application service account | Perform explicitly authorized operations      |

Sensitive datasets should also use row access policies, column-level security, dynamic masking, authorized views and audit logging where appropriate.

Traditional policy tags/associated policies are not automatically replicated/rebound to the promoted taxonomy. Recreate approved regional bindings and test least privilege; do not restore access by giving every reader a broad raw-data bypass role. Distinguish these legacy taxonomy mechanisms from newer governance features with their own replication behavior.

I would store their definitions as infrastructure as code and explicitly test access after failover.

### 10.8 Use Assured Workloads for regulated environments

For organizations with stronger sovereignty or compliance requirements, I would evaluate Google Cloud Assured Workloads and its EU Data Boundary control packages.

These provide additional policy guardrails around approved services, resource locations and other compliance-related configurations.

The exact configuration depends on whether the requirement concerns storage residency, support access, administrative access, encryption controls or a particular regulatory framework.

## 11. What are RPO and RTO?

RPO and RTO are the two fundamental measurements of disaster recovery.

### 11.1 Recovery Point Objective (RPO)

RPO defines the maximum acceptable amount of data loss, expressed in time.

For example:

[data-warehouse-diagram:bq-dr-rpo]

If the business RPO is 15 minutes, the potential loss window is within the objective.

RPO does not describe how long the system remains unavailable.

### 11.2 Recovery Time Objective (RTO)

RTO defines the maximum acceptable duration of service interruption.

For example:

[data-warehouse-diagram:bq-dr-rto]

If the business RTO is 30 minutes, the recovery meets the objective.

### 11.3 Worked RPO and RTO example

[data-warehouse-diagram:bq-dr-calculator]

With a fifteen-minute RPO target, the assumed seven-minute recoverable-point gap is within the **time exposure** target, pending actual completeness/replay validation. Sequential detection three + decision two + promotion five + routing/validation twelve = **twenty-two minutes**, leaving **eight minutes** against the thirty-minute business RTO. This is an illustrative calculation, not an observed incident.

## 12. How would you monitor and validate RPO?

### 12.1 Monitor replication lag using INFORMATION_SCHEMA

Execute the following query in the secondary region:

```sql
SELECT
    schema_name,
    replica_name,
    location,
    creation_complete,
    replication_time,
    CASE
        WHEN creation_complete IS NOT TRUE THEN 'BACKFILL_INCOMPLETE'
        WHEN replication_time IS NULL THEN 'UNKNOWN'
        WHEN replication_time > CURRENT_TIMESTAMP() THEN 'FUTURE_TIMESTAMP'
        WHEN replication_time < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 15 MINUTE)
            THEN 'AGE_EXCEEDS_TARGET'
        ELSE 'OBSERVED_METADATA_AGE'
    END AS observation_status,

    TIMESTAMP_DIFF(
        CURRENT_TIMESTAMP(),
        replication_time,
        SECOND
    ) AS replication_lag_seconds,

    ROUND(
        TIMESTAMP_DIFF(
            CURRENT_TIMESTAMP(),
            replication_time,
            SECOND
        ) / 60.0,
        2
    ) AS replication_lag_minutes

FROM
    `finance-prod.region-europe-west9`
    .INFORMATION_SCHEMA.SCHEMATA_REPLICAS

WHERE
    replica_primary_assigned = FALSE

ORDER BY
    (creation_complete IS NOT TRUE OR replication_time IS NULL
     OR replication_time > CURRENT_TIMESTAMP()) DESC,
    replication_lag_seconds DESC NULLS LAST;
```

Illustrative result:

[data-warehouse-diagram:bq-dr-health]

Illustrative observed metadata ages are **transactions 2.3, customers 4.1, reference_data 1.2, raw_events 12.8 and audit_events 19.4 minutes**, against fifteen minutes. The last exceeds that age target. Streaming tables can make dataset replication_time inaccurate, so these ages alone cannot certify streaming RPO.

In this example, audit_events has exceeded its replication-lag objective.

The revised query flags incomplete backfill, null timestamps, future timestamps and ages beyond the target explicitly. Its OBSERVED_METADATA_AGE state is not a readiness certification. Streaming/CDC tables can make replication_time inaccurate, and some tables can be ahead of it. Correlate source/apply progress and stable-cut reconciliation. [SCHEMATA_REPLICAS fields](https://docs.cloud.google.com/bigquery/docs/information-schema-schemata-replicas).

Also, dataset-level synchronization time does not necessarily mean that every table is at precisely the same replication point.

### 12.2 Monitor replication metrics in Cloud Monitoring

BigQuery exposes replication metrics including:

```text
bigquery.googleapis.com/storage/replication/dataset_staleness
```

And:

```text
bigquery.googleapis.com/storage/replication/network_egress_bytes_count
```

I would configure alerts such as:

| Metric                           | Threshold               | Severity |
| -------------------------------- | ----------------------- | -------- |
| Replication lag                  | Greater than 5 minutes  | Warning  |
| Replication lag                  | Greater than 10 minutes | High     |
| Replication lag                  | Greater than 15 minutes | Critical |
| Replication metric unavailable   | Greater than 5 minutes  | Critical |
| Bandwidth quota utilization      | Greater than 80%        | Warning  |
| Initial replica creation failure | Any failure             | Critical |

These are illustrative thresholds, not Google-defined defaults.

I would monitor the maximum and P99 replication latency per critical dataset rather than relying exclusively on averages.

### 12.3 Implement heartbeat-based validation

Replication metadata alone is not sufficient to prove business-level data completeness.

I would create a heartbeat table:

```sql
CREATE TABLE `finance-prod.pipeline_control.dr_heartbeat`
(
    heartbeat_id STRING,
    source_region STRING,
    committed_at TIMESTAMP
)
PARTITION BY DATE(committed_at);
```

Insert a heartbeat every minute from the primary region:

```sql
INSERT INTO `finance-prod.pipeline_control.dr_heartbeat`
VALUES (
    GENERATE_UUID(),
    'europe-west3',
    CURRENT_TIMESTAMP()
);
```

Query the secondary region:

```sql
SELECT
    MAX(committed_at) AS latest_heartbeat,
    CASE
        WHEN MAX(committed_at) IS NULL THEN 'NO_RECENT_HEARTBEAT'
        WHEN MAX(committed_at) > CURRENT_TIMESTAMP() THEN 'FUTURE_TIMESTAMP'
        ELSE 'OBSERVED_HEARTBEAT_AGE'
    END AS observation_status,

    TIMESTAMP_DIFF(
        CURRENT_TIMESTAMP(),
        MAX(committed_at),
        SECOND
    ) AS heartbeat_lag_seconds

FROM
    `finance-prod.pipeline_control.dr_heartbeat`

WHERE
    committed_at >=
        TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY);
```

The revised heartbeat query distinguishes no recent heartbeat and a future timestamp from an observed age. Its embedded timestamp is assigned in the heartbeat statement, not a proof of every production transaction commit. For stronger validation, use durable sequenced acknowledgments and check missing sequences per source partition rather than relying on MAX.

A heartbeat proves that a specific write path is functioning. It does not prove that every production table is fully synchronized.

[data-warehouse-diagram:bq-dr-heartbeat]

### 12.4 Compare source and destination checkpoints

For CDC workloads, I would monitor source-level and pipeline-level checkpoints.

| System             | Checkpoint                         |
| ------------------ | ---------------------------------- |
| PostgreSQL         | WAL LSN                            |
| MySQL              | Binlog position or GTID            |
| Oracle             | SCN                                |
| Kafka              | Partition offsets                  |
| Batch ingestion    | Batch ID and file manifest         |
| BigQuery CDC       | Source sequence and apply progress |
| Application events | Durable event sequence             |

For example:

[data-warehouse-diagram:bq-dr-sequence]

This calculation assumes a contiguous event sequence. For partitioned event streams, reconciliation must be performed separately for each partition.

I would recover the missing range from durable upstream storage and verify that it has been processed exactly once at the business-record level.

### 12.5 Validate financial data using reconciliation

For financial data, checking row counts is insufficient.

I would compare monetary totals, transaction counts, uniqueness, partition completeness and source sequence coverage.

```sql
SELECT
    DATE(transaction_timestamp) AS transaction_date,
    currency,
    COUNT(*) AS record_count,
    COUNT(DISTINCT payment_id) AS unique_payments,
    COUNTIF(payment_id IS NULL) AS missing_payment_ids,
    COUNTIF(amount IS NULL) AS missing_amounts,
    COUNTIF(currency IS NULL) AS missing_currencies,
    COUNTIF(source_sequence IS NULL) AS missing_sequences,
    SUM(amount) AS total_amount,
    MIN(source_sequence) AS min_sequence,
    MAX(source_sequence) AS max_sequence
FROM `finance-prod.transactions.payments`
WHERE DATE(transaction_timestamp) = @business_date
  AND is_deleted = FALSE
GROUP BY transaction_date, currency;
```

The revised query uses an explicit UTC business_date parameter, payment identity and currency groups, with missing-value counters. Compare the same quiesced/published source cut in each region; current-state versions do not reconstruct a historical as-of cut merely by filtering source_sequence <= a maximum. Reconcile tombstones and sequence coverage separately, and use retained event/history data where point-in-time reconstruction is required.

Otherwise, the two regions may legitimately return different results because the primary continues receiving data.

For critical financial datasets, I would also compare deterministic batch-level hashes or key-level reconciliation results.

[data-warehouse-diagram:bq-dr-reconcile]

## 13. How would you validate RTO?

RTO must be measured from the actual business-service interruption until the defined service has recovered.

BigQuery compute becoming available is only one component.

**Actual business RTO is the measured interruption-to-restoration interval; detection, decision, failover, routing and validation contribute, with possible overlap.**

Some recovery activities can execute concurrently, so actual RTO should ultimately be measured using incident timestamps rather than simply adding every task duration.

### 13.1 Example recovery exercise

[data-warehouse-diagram:bq-dr-exercise]

The supplied sequential exercise is **three-minute detection + two-minute decision + five-minute compute failover + four-minute routing + five-minute validation + three-minute BI restoration = twenty-two minutes**, leaving **eight minutes** of a thirty-minute budget. Parallel activities require actual incident timestamps rather than summing all task durations.

In this example, BigQuery compute failover takes five minutes, but business recovery takes 22 minutes.

This distinction is essential when communicating disaster recovery capabilities to stakeholders.

### 13.2 Define workload-specific recovery criteria

Different workloads may require different recovery objectives.

| Workload               | Target RPO | Target RTO |
| ---------------------- | ---------- | ---------- |
| Fraud analytics        | 1 minute   | 5 minutes  |
| Financial transactions | 15 minutes | 30 minutes |
| Regulatory reporting   | 15 minutes | 30 minutes |
| Operational dashboards | 15 minutes | 30 minutes |
| Marketing analytics    | 1 hour     | 4 hours    |
| Historical archives    | 24 hours   | 48 hours   |

These are hypothetical business objectives.

For example, a one-minute RPO for fraud analytics cannot be assumed to be satisfied by BigQuery managed DR's 15-minute replication objective.

I would need a more stringent architecture, such as independently deployed regional processing pipelines consuming a resilient event stream.

### 13.3 Define successful recovery

A recovery exercise should not be considered successful merely because the secondary region accepts SQL queries.

For a financial warehouse, success criteria should include successful production writes, acceptable query latency, correct financial aggregates, no unauthorized access, functioning dashboards, recovered pipeline checkpoints and acceptable ingestion backlog.

I would separately measure:

| Metric                       | Meaning                                         |
| ---------------------------- | ----------------------------------------------- |
| Read recovery time           | When critical read queries become available     |
| Write recovery time          | When production writes safely resume            |
| BI recovery time             | When reporting is operational                   |
| Data freshness recovery time | When ingestion lag returns to acceptable levels |
| Full recovery time           | When all required services are restored         |

This provides a more accurate picture than a single infrastructure-level RTO.

## 14. Disaster recovery is not a substitute for backups

Cross-region replication protects against infrastructure failures, but it does not necessarily protect against logical data corruption.

Consider the following accidental operation:

```sql
DELETE FROM `finance-prod.transactions.payments`
WHERE TRUE;
```

The deletion may eventually propagate to the secondary replica.

Both regions could then contain the same incorrect state.

I would therefore implement multiple independent recovery mechanisms.

### 14.1 BigQuery Time Travel

The standard configurable Time Travel window is two to seven days, default seven. A separate additional seven-day Fail-safe window supports emergency table recovery under its documented process and time constraints; it is not an extended ordinary historical-query window. Fix an explicit pre-corruption recovery_timestamp for all recovery queries so repeated use of NOW minus two hours does not select a drifting source cut. [Time Travel and Fail-safe](https://docs.cloud.google.com/bigquery/docs/time-travel).

To inspect data before an accidental modification:

```sql
SELECT *
FROM
    `finance-prod.transactions.payments`
FOR SYSTEM_TIME AS OF
    @recovery_timestamp;
```

Restore the historical state into a new table:

```sql
CREATE TABLE `finance-prod.transactions.payments_recovered`
AS
SELECT *
FROM
    `finance-prod.transactions.payments`
FOR SYSTEM_TIME AS OF
    @recovery_timestamp;
```

This is useful for accidental updates, deletes and corruption within the retention window.

For a completely deleted table, historical table-copy recovery can be used within the supported window.

### 14.2 Table snapshots

Snapshots preserve the state of a table at a specific point in time.

```sql
CREATE SNAPSHOT TABLE
    `finance-prod.backups.payments_20261213`
CLONE
    `finance-prod.transactions.payments`
OPTIONS (
    expiration_timestamp =
        TIMESTAMP_ADD(CURRENT_TIMESTAMP(), INTERVAL 90 DAY)
);
```

Snapshots are useful for longer logical recovery windows, particularly before major migrations or transformation releases.

A same-region snapshot is not independent regional protection or an immutable archive merely because it is called a snapshot. The date suffix in its name does not choose historical contents. Configure location/expiration/access separately; recovered CTAS/snapshots need intended schema/partitioning, policies and keys validated before publication.

### 14.3 Independent cross-region backups

For stronger protection, I would maintain recoverable copies outside the source region but within the approved geographic boundary.

An example backup strategy:

| Backup type                  | Frequency  | Retention      |
| ---------------------------- | ---------- | -------------- |
| Time Travel                  | Continuous | 7 days         |
| Critical table snapshots     | Daily      | 90 days        |
| Independent regional backups | Daily      | 90 days        |
| Financial reporting archives | Monthly    | Policy-defined |
| Source event archives        | Continuous | 30–90 days     |

Financial and regulatory retention periods must be determined by the applicable legal and organizational requirements.

Independent backups should use separate access controls and, where appropriate, locked retention policies to prevent accidental or unauthorized deletion.

### 14.4 Export data to Cloud Storage

```sql
EXPORT DATA OPTIONS (
    uri = 'gs://finance-frankfurt-backup/payments/2026-12-13/*.parquet',
    format = 'PARQUET',
    overwrite = FALSE
)
AS
SELECT *
FROM `finance-prod.transactions.payments`
FOR SYSTEM_TIME AS OF @backup_timestamp;
```

The export now binds an explicit backup_timestamp for a consistent source cut. Confirm the initial bucket/location and supported export route, then transfer to approved independent Paris storage. Record a manifest, successful job outcome, object hashes/counts, schema and source cut; non-overwrite plus a reused prefix alone is not retry-safe backup publication. Test restore, keys and isolated access/retention.

I would also preserve schema definitions, partitioning configuration, clustering configuration, IAM definitions, routines and data governance metadata separately.

Parquet files alone cannot reconstruct the entire warehouse configuration.

### 14.5 Protection comparison

| Failure                       | Replication                  | Time Travel        | Snapshots         | Independent backup      |
| ----------------------------- | ---------------------------- | ------------------ | ----------------- | ----------------------- |
| Zonal failure                 | Built-in protection          | Not required       | Not required      | Not required            |
| Regional destruction          | Yes, geographically separate | No by itself       | No by itself      | Yes                     |
| Accidental deletion           | May propagate deletion       | Yes, within window | Yes               | Yes                     |
| Data corruption               | May propagate corruption     | Yes, within window | Yes               | Yes                     |
| Long-term historical recovery | No                           | Limited            | Yes               | Yes                     |
| Compromised administrator     | Limited                      | Limited            | Depends on access | Stronger with isolation |

A comprehensive recovery strategy uses several of these mechanisms together.

[data-warehouse-diagram:bq-dr-backups]

## 15. Capacity planning for cross-region replication

Suppose the warehouse receives 2 TB of new or changed data every day.

The average change rate is approximately:

**Two decimal TB/day = two million MB / 86,400 seconds = 23.148148 MB/second on average.**

But ingestion is rarely uniform throughout the day.

Assume the workload reaches 10 times its average rate during peak hours.

**Ten times that unrounded average = 231.481481 MB/second peak.**

If a large ingestion spike generates a replication backlog, the secondary region may exceed its RPO target even when daily average throughput appears acceptable.

[data-warehouse-diagram:bq-dr-backlog]

In the separate decimal-unit backlog example, **one hundred GB / (four hundred − 150 MB/second) = four hundred seconds = 6.6667 minutes**. Net drain is 250 MB/second. If continuing arrivals equal or exceed effective processing, this model has no finite catch-up time. Actual service throughput/quota and rewrite amplification must be measured.

I would pay particular attention to large batch loads, historical backfills, mass updates, streaming spikes and large `MERGE` operations that rewrite significant portions of a dataset.

Production considerations include monitoring replication bandwidth quotas, requesting quota increases when necessary, staggering large backfills, prioritizing critical datasets and validating replication performance during peak ingestion periods.

The average daily change volume is not sufficient for capacity planning.

## 16. How would you test the disaster recovery architecture?

A disaster recovery plan that has never been tested should not be assumed to work.

I would conduct regular recovery exercises at multiple levels.

### 16.1 Planned soft failover test

The objective is to validate normal regional transition without deliberately sacrificing committed data.

I would verify replica synchronization, initiate soft failover, redirect applications, validate ingestion, run reconciliation queries, measure recovery duration and perform a controlled failback.

### 16.2 Hard failover simulation

The objective is to validate emergency recovery under conditions where the primary region is treated as unavailable.

I would simulate primary application unavailability, fence writers, record replication checkpoints, initiate hard failover, redirect workloads and replay potentially missing events.

This should initially be conducted in an isolated production-like environment.

Production hard failover exercises require explicit approval because they can introduce real data-loss exposure.

### 16.3 Logical corruption recovery test

I would deliberately corrupt or delete a test dataset and verify that Time Travel, snapshots or independent backups can recover the required state.

This validates a different failure mode than regional failover.

### 16.4 Security and residency validation

A DR exercise must also test whether security controls remain effective after failover.

For example, I would verify that an unauthorized user cannot read sensitive columns, a service account cannot create resources in unauthorized regions, external data exports are blocked where required, and encryption keys and masking policies continue functioning.

### 16.5 Disaster recovery test schedule

| Test                             | Suggested frequency |
| -------------------------------- | ------------------- |
| Replica health validation        | Continuous          |
| Synthetic regional queries       | Every few minutes   |
| Data reconciliation              | Daily               |
| Backup restore testing           | Monthly             |
| Planned soft failover            | Quarterly           |
| Hard failover exercise           | Semiannually        |
| Complete disaster recovery audit | Annually            |

The actual frequency depends on regulatory requirements and business criticality.

## 17. How would you build a centralized disaster recovery monitoring dashboard?

I would build a centralized dashboard using Cloud Monitoring, BigQuery metadata and independent application health metrics.

The monitoring infrastructure should remain accessible during the outage of either BigQuery region.

[data-warehouse-diagram:bq-dr-dashboard]

The source dashboard is illustrative: Frankfurt primary, Paris standby, P99 metadata-age/lag figure **4.2 minutes**, tested-RTO example **twenty-two minutes**, **fifteen/fifteen** backfills and **five hundred** baseline slots. Compliance, backup and KMS status require dated evidence, not static green labels. No replication time-series samples are supplied, so none are invented.

The important INFORMATION_SCHEMA views include:

| View                                        | Purpose                                        |
| ------------------------------------------- | ---------------------------------------------- |
| `SCHEMATA_REPLICAS`                         | Dataset replication and promotion status       |
| `SCHEMATA_REPLICAS_BY_FAILOVER_RESERVATION` | Replica health grouped by failover reservation |
| `FAILOVER_HISTORY`                          | Historical failover events                     |
| `RESERVATIONS`                              | Compute reservation configuration              |
| `ASSIGNMENTS`                               | Workload reservation assignments               |
| `JOBS`                                      | Query and ingestion job health                 |
| `JOBS_TIMELINE`                             | Workload execution and slot consumption        |
| `SCHEMATA`                                  | Dataset location and metadata                  |

BigQuery job history is regional and is not replicated as part of dataset failover. I would therefore collect operational metrics from both regions into an independently resilient monitoring environment.

## 18. Production disaster recovery checklist

[data-warehouse-diagram:bq-dr-checklist]

A planning checklist has no implied completed status. Verify and record evidence for all twenty-seven items:

**Infrastructure readiness**

- Primary and secondary are geographically separate.
- Both are approved residency locations.
- Critical datasets are replicated.
- Initial backfill is complete.
- Enterprise Plus failover reservation is configured.
- Standby baseline capacity and quota are sufficient.
- QUERY and PIPELINE assignments are configured.

**Data and pipeline recovery**

- Durable upstream CDC is replayable.
- Standby Airflow is available.
- Streaming pipelines can restart.
- Regional schedules can be recreated.
- Cross-dataset dependencies are replicated.
- Ingestion/replay is idempotent.
- Stale primary writers can be fenced.

**Security and compliance**

- Approved location policies are enforced.
- Secondary KMS keys are configured.
- Required VPC Service Controls are implemented.
- IAM is validated in both regions.
- Policy bindings and masking are tested.
- Backups remain inside the approved boundary.

**Operational readiness**

- Replication and missing-metric alerts work.
- Business RPO/RTO are documented.
- Authorized hard/soft failover procedures are documented.
- Backup restore has been tested.
- Failback has been tested.
- Incident ownership/escalation is defined.
- Stable-cut business reconciliation has been tested.

## 19. Common mistakes in BigQuery disaster recovery

| Mistake                                                                | Correct approach                                      |
| ---------------------------------------------------------------------- | ----------------------------------------------------- |
| Assuming `EU` or `US` automatically provides regional DR               | Configure explicit geographic replication             |
| Assuming ordinary replication supports promotion during a total outage | Use managed disaster recovery                         |
| Replicating storage but ignoring compute                               | Configure failover reservations                       |
| Replicating only final reporting tables                                | Replicate the complete dependency graph               |
| Assuming failover is automatic                                         | Implement detection, approval and failover procedures |
| Treating five-minute BigQuery RTO as complete business RTO             | Measure end-to-end recovery                           |
| Assuming replication protects against accidental deletion              | Maintain independent backups                          |
| Ignoring streaming replication limitations                             | Preserve replayable upstream data                     |
| Depending on secondary autoscaling capacity                            | Provision sufficient baseline slots                   |
| Forgetting scheduled queries                                           | Recreate schedules in the promoted region             |
| Ignoring regional policy tags and KMS keys                             | Deploy and validate regional security dependencies    |
| Enforcing residency only for BigQuery                                  | Apply residency across the complete platform          |
| Performing failback immediately after recovery                         | Synchronize and validate before failback              |
| Never testing disaster recovery                                        | Conduct regular recovery exercises                    |

## 20. Final interview-ready answer

**Question: How would you implement disaster recovery and data residency in BigQuery?**

I would begin by defining the business RPO, RTO and geographic residency requirements for each critical workload.

BigQuery provides synchronous zonal redundancy by default, but regional and multi-regional datasets do not automatically provide protection against complete regional outages.

For a financial data warehouse with EU-only residency requirements, I would deploy the primary dataset in Frankfurt and create a secondary replica in Paris using BigQuery cross-region dataset replication.

For production disaster recovery, I would use Enterprise Plus managed disaster recovery, configure a failover reservation with sufficient baseline slot capacity, create the necessary workload assignments, and attach all critical datasets to the reservation.

I would implement an active-passive architecture with one writable primary region. During a regional outage, I would detect and confirm the failure, fence primary writers, evaluate replication lag, initiate hard failover, redirect applications to the secondary region and replay any potentially missing records from durable upstream storage.

For planned migrations and failback, I would use soft failover to avoid losing committed changes.

To enforce data residency, I would configure organization-level resource location policies, regional BigQuery datasets, compliant Cloud Storage buckets, regional KMS keys, VPC Service Controls, IAM permissions and approved regional processing infrastructure.

I would also maintain independent backups and table snapshots because cross-region replication can propagate logical data corruption and accidental deletions.

Finally, I would monitor replication lag through Cloud Monitoring and `INFORMATION_SCHEMA`, validate data completeness using source checkpoints and financial reconciliation, and conduct periodic disaster recovery exercises to measure actual RPO and end-to-end RTO.

BigQuery managed disaster recovery targets a 15-minute RPO under supported replication conditions and a five-minute compute RTO after failover initiation. I would treat these as infrastructure-level objectives and independently validate whether the complete data platform meets its business continuity requirements.

The architecture, capacities and business SLA values used throughout this answer are illustrative design choices. The SQL examples should be validated in a nonproduction Google Cloud environment before deployment.

**The fundamental principle is that disaster recovery is not simply about replicating a database. It is about recovering the entire business service, with its data integrity, security, processing capabilities and regulatory obligations intact.**
