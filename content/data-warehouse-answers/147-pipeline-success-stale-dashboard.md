# A data warehouse pipeline reports success, but the dashboard displays stale data. How would you investigate?

A successful pipeline execution does not necessarily mean that the underlying data is fresh, complete, or correctly reflected in the dashboard.

An Airflow DAG, Spark job, AWS Glue job, or warehouse transformation can complete successfully even when:

- The source system has not produced new data.
- The ingestion pipeline has processed zero records.
- A CDC connector is lagging.
- The transformation has processed an incorrect partition.
- The incremental watermark is incorrect.
- The warehouse contains fresh data, but a materialized view has not been refreshed.
- The BI dashboard is serving cached data.
- The dashboard is connected to an incorrect database or schema.

**Pipeline success is an execution-level metric, whereas data freshness is a business-level metric. Both must be monitored independently.**

My approach would be to trace the data across every layer, identify the first layer where freshness is violated, investigate the root cause, recover the affected data, and introduce preventive controls.

Examples use independent illustrative schemas, intervals and metrics rather than live incident findings. SQL dialects and refresh mechanisms vary by engine; bind parameters through the appropriate driver. The conditional MERGE examples are Snowflake-style, not literal Redshift syntax. Code has not been executed against a live warehouse, BI service or Airflow environment.

## 1. Understand the end-to-end data architecture

Consider an enterprise data warehouse with the following architecture.

[data-warehouse-diagram:dw-freshness-architecture]

Sources → CDC/Kafka/batch ingestion → raw/Bronze → Spark/Glue/dbt/SQL transformations → warehouse/Gold → aggregates/semantic models → BI. Airflow orchestrates dependencies across these layers; it is not another row-storage stage.

Airflow might orchestrate several of these layers, but its successful execution status alone cannot guarantee that the entire data delivery chain is healthy.

### Example production incident

Suppose a sales dashboard has the following requirements:

| Parameter                      | Requirement      |
| ------------------------------ | ---------------- |
| Pipeline frequency             | Every 15 minutes |
| Dashboard freshness SLA        | 30 minutes       |
| Current time                   | 12:00 PM         |
| Latest dashboard data          | 9:00 AM          |
| Latest pipeline execution      | 11:45 AM         |
| Pipeline status                | Success          |
| Actual dashboard freshness lag | 3 hours          |

[data-warehouse-diagram:dw-freshness-incident]

At the chosen **12:00** observation, data last represented at **09:00** is **180 minutes old**, against a **thirty-minute SLA**: **six times** the limit and **150 minutes beyond** it. The 11:45 successful job completion is a separate timestamp.

The dashboard is 150 minutes beyond its freshness SLA, even though the pipeline is successful.

Before modifying or rerunning anything, I would determine whether the problem affects a single dashboard, a particular tenant, a specific table, a business metric, or the entire warehouse.

## 2. How would you validate source freshness?

The first question is whether fresh data actually exists in the source system.

There is no point debugging Spark transformations or warehouse performance if the upstream application has stopped producing new records.

### 2.1 Check the latest source record

Consider an operational `orders` table in PostgreSQL.

```sql
SELECT
    MAX(created_at) AS latest_created_at,
    MAX(updated_at) AS latest_updated_at,
    COUNT(*) AS total_records
FROM orders;
```

Example output:

| Metric                   | Value      |
| ------------------------ | ---------- |
| Latest created timestamp | 11:57 AM   |
| Latest updated timestamp | 11:59 AM   |
| Total records            | 25,450,000 |

These example maxima suggest recent source timestamps, not verified completeness, successful downstream publication or even trustworthy clock values. A future-dated outlier can make MAX appear fresh. Check the intended tenant/source, committed visibility, counts, source heartbeat and timestamp quality; avoid repeated full-table counts on a busy primary.

If the latest source update is itself 9:00 AM, the issue may originate in the upstream application rather than the warehouse.

### 2.2 Check recent transaction volumes

```sql
SELECT
    DATE_TRUNC('hour', created_at) AS event_hour,
    COUNT(*) AS order_count
FROM orders
WHERE created_at >= CURRENT_TIMESTAMP - INTERVAL '6 hours'
GROUP BY 1
ORDER BY 1;
```

### Source transaction volume

[data-warehouse-diagram:dw-freshness-source-volume]

The pasted hourly chart has axis labels but no reliable samples. Use actual source counts and expected-delivery evidence to establish whether new activity continued; the graphic alone does not establish that it did.

In production, I would compare the transaction volume against historical patterns for the same hour, day of the week, business calendar, and tenant.

A source producing zero records is not always a failure. For example, some financial settlement systems operate only during specific business hours.

### 2.3 Validate CDC freshness

[data-warehouse-diagram:dw-freshness-cdc]

If data is ingested through Debezium, Kafka Connect, AWS DMS, or another CDC mechanism, I would verify the following:

| Component         | What to check                          |
| ----------------- | -------------------------------------- |
| Source database   | Latest committed transactions          |
| WAL/binlog        | Log position and availability          |
| CDC connector     | Connector and task status              |
| Replication slot  | Progress and retained logs             |
| Kafka topic       | Latest produced events                 |
| Consumer          | Committed offsets and processing lag   |
| Dead-letter queue | Rejected or malformed events           |
| Schema registry   | Serialization and compatibility errors |

For PostgreSQL CDC, replication slots can be inspected using:

```sql
SELECT
    slot_name,
    active,
    restart_lsn,
    confirmed_flush_lsn,
    pg_wal_lsn_diff(
        pg_current_wal_lsn(),
        confirmed_flush_lsn
    ) AS wal_position_gap_bytes
FROM pg_replication_slots
WHERE slot_type = 'logical'
  AND database = CURRENT_DATABASE();
```

A growing WAL position gap for a logical replication slot may indicate that the CDC consumer is not advancing quickly enough.

The revised PostgreSQL query filters logical slots for the connected database. confirmed_flush_lsn is consumer acknowledgment, not proof of warehouse publication; restart_lsn governs WAL still required by the slot. Byte differences do not equal freshness minutes or only changed-table payload size. Inspect permissions, source role and actual source/connector progress. [Replication-slot fields](https://www.postgresql.org/docs/current/view-pg-replication-slots.html).

### 2.4 Validate the correct source

Sometimes the problem is not source availability but source configuration.

For example, an ingestion job might read from a read replica that is three hours behind the primary database.

I would verify the source database endpoint, database name, schema, table name, replica lag, environment, tenant configuration, extraction filters, and source credentials.

### 2.5 Validate file-based sources

For an S3-based ingestion pipeline, I would check:

- Whether the expected files arrived.
- Whether the expected date and hour partitions exist.
- Whether files are complete and readable.
- Whether the upstream manifest or completion marker was published.
- Whether the files contain new business data rather than duplicate historical records.
- Whether the file discovery mechanism detected the new objects.

A newly uploaded file does not necessarily contain fresh data. Therefore, file modification time alone is insufficient.

### Production recommendation

Use source heartbeats, CDC positions, expected delivery manifests, and source-side control totals to distinguish between:

- No new business activity.
- An unavailable source.
- A delayed source.
- A failed ingestion process.

## 3. How would you check ingestion and transformation timestamps?

One of the most effective debugging mechanisms is to maintain multiple timestamps throughout the data lifecycle.

### 3.1 Maintain timestamp metadata

| Column                | Purpose                                             |
| --------------------- | --------------------------------------------------- |
| `event_time`          | When the business event occurred                    |
| `source_updated_at`   | When the source record was updated                  |
| `source_commit_at`    | When the source transaction committed, if available |
| `cdc_capture_at`      | When the CDC connector captured the event           |
| `ingested_at`         | When the raw layer received the record              |
| `transformed_at`      | When transformation processed the record            |
| `warehouse_loaded_at` | When the warehouse loaded the record                |
| `published_at`        | When a validated dataset version became available   |
| `pipeline_run_id`     | Identifies the processing execution                 |
| `source_offset`       | Identifies the CDC or streaming position            |

These fields allow us to distinguish business event latency from ingestion latency and transformation latency.

Consider the following record:

| Stage             | Timestamp   |
| ----------------- | ----------- |
| Order created     | 11:30:00 AM |
| Source commit     | 11:30:01 AM |
| CDC capture       | 11:30:03 AM |
| Raw ingestion     | 11:31:00 AM |
| Transformation    | 11:35:00 AM |
| Warehouse load    | 11:37:00 AM |
| Dataset published | 11:38:00 AM |
| Dashboard refresh | 11:40:00 AM |

From event creation at 11:30 to dashboard availability at 11:40, elapsed time is ten minutes. The first minute includes one second to commit, two more to capture and fifty-seven more to raw ingestion. Timestamp fields must use explicit timezones and synchronized clocks; separate maxima can refer to different records and do not reconstruct one event's full lineage.

### Data latency breakdown

[data-warehouse-diagram:dw-freshness-timestamps]

Chosen stage durations from event creation: **one + four + two + one + two = ten minutes**, ending at raw ingestion, transformation, warehouse load, publication and dashboard respectively.

### 3.2 Check the raw ingestion layer

```sql
SELECT
    MAX(source_updated_at) AS latest_source_update,
    MAX(ingested_at) AS latest_ingestion,
    COUNT(*) AS records_ingested
FROM bronze.orders
WHERE ingestion_date = CURRENT_DATE;
```

Suppose the output is:

```text
latest_source_update : 09:00 AM
latest_ingestion     : 11:48 AM
records_ingested     : 500000
```

This reveals an important issue.

The pipeline is ingesting data recently, but the actual business data is old.

Possible reasons include repeated historical extraction, incorrect incremental filters, duplicate source files, CDC lag, a stuck watermark, or replaying older Kafka offsets.

**A recent ingestion timestamp does not prove that the business data is fresh.**

[data-warehouse-diagram:dw-freshness-replay]

### 3.3 Check the transformed layer

```sql
SELECT
    MAX(source_updated_at) AS latest_source_update,
    MAX(transformed_at) AS latest_transformation,
    COUNT(*) AS total_records
FROM silver.orders;
```

If Bronze contains records until 11:55 AM but Silver contains records only until 9:00 AM, the issue is likely within the transformation stage.

I would investigate transformation filters, incremental checkpoints, joins, rejected records, schema changes, and the actual input partitions.

For example:

```sql
SELECT o.*
FROM bronze.orders o
INNER JOIN silver.customers c
    ON o.customer_id = c.customer_id;
```

If the customer dimension has not been updated, new orders referencing new customers may be silently discarded by the inner join.

The SQL executes successfully, but business data is missing.

[data-warehouse-diagram:dw-freshness-transformation]

Choose unknown-member handling, durable quarantine or publication blocking from the business contract. Also validate complete tenant/source join keys and dimension uniqueness/validity intervals; replacing INNER with LEFT alone does not prevent fan-out. Preserve counts for every accepted/rejected category.

### 3.4 Check warehouse loading

```sql
SELECT
    MAX(source_updated_at) AS latest_business_update,
    MAX(warehouse_loaded_at) AS latest_load,
    COUNT(*) AS total_records
FROM gold.fact_orders;
```

If Silver contains fresh data but Gold does not, I would investigate the warehouse loading process.

Common causes include a faulty `MERGE` condition, incorrect staging tables, zero inserted records, transaction rollback, loading into another schema, and business filters excluding recent records.

### 3.5 Check pipeline execution statistics

A production pipeline should record more than its start time, end time, and execution status.

Consider the following audit records:

| Run ID  | Rows read | Rows written | Latest source data | Status  |
| ------- | --------- | ------------ | ------------------ | ------- |
| run_101 | 15,000    | 15,000       | 9:00 AM            | Success |
| run_102 | 0         | 0            | —                  | Success |
| run_103 | 0         | 0            | —                  | Success |
| run_104 | 0         | 0            | —                  | Success |

All four executions report success, but three executions processed no data.

That should trigger an investigation if the source continued to generate transactions.

Zero-record runs should be explicitly classified as expected or unexpected, rather than automatically treated as healthy.

## 4. Could a materialized view or cache be outdated?

Yes. This is one of the most common categories of freshness problems when the underlying warehouse tables contain recent data but the dashboard displays historical information.

There are several independent caching and materialization layers.

[data-warehouse-diagram:dw-freshness-serving]

Independent illustration: base fact data extends through **11:55**, while a materialized result, semantic import and dashboard still represent **09:00**. This locates a candidate serving-layer boundary; validate actual engine query behavior before asserting the last refresh timestamp caused stale results.

### 4.1 Validate the base table against the materialized view

Suppose the dashboard queries a materialized view called `mv_hourly_sales`.

First, check the base fact table.

```sql
SELECT
    MAX(order_timestamp) AS latest_order,
    SUM(order_amount) AS total_sales
FROM gold.fact_orders
WHERE order_date = CURRENT_DATE;
```

Then check the materialized view.

```sql
SELECT
    MAX(sales_hour) AS latest_sales_hour,
    SUM(total_sales) AS total_sales
FROM gold.mv_hourly_sales
WHERE sales_date = CURRENT_DATE;
```

Example results:

| Metric             | Base table | Materialized view |
| ------------------ | ---------- | ----------------- |
| Latest data        | 11:55 AM   | 9:00 AM bucket    |
| Today's sales      | ₹15,50,000 | ₹10,20,000        |
| Revenue difference |            | ₹5,30,000         |

In this chosen comparable cohort, **1,550,000 − 1,020,000 = 530,000 rupees (5.3 lakh)**. Confirm the same committed source snapshot, currency/status rules, filters, security identity and aggregate grain before attributing the difference to missing rows.

When comparing timestamps, I would account for aggregation granularity. For example, an hourly aggregate containing events through 11:55 AM might legitimately have a maximum hourly bucket of 11:00 AM.

The discrepancy must be evaluated using both time boundaries and business totals.

### 4.2 Check materialized view refresh history

I would investigate whether:

- Automatic refresh is enabled.
- The refresh job has failed.
- The refresh operation is queued.
- Refresh happens at a lower frequency than the pipeline.
- The materialized view depends on another stale materialized view.
- Incremental refresh is unavailable for the underlying changes.
- The refresh completed before the latest warehouse transaction committed.
- The refresh operation was skipped because of orchestration conditions.

For example, consider the following execution sequence.

1. **11:00 AM — Warehouse load starts**

   New records are being written.
2. **11:02 AM — Materialized view refresh starts**

   Reads the previously committed warehouse data.
3. **11:05 AM — Materialized view refresh completes**

   New data was not yet visible to the refresh.
4. **11:10 AM — Warehouse load commits**

   The base table now contains fresh data.
5. **11:15 AM — Dashboard refreshes**

   Reads the older materialized view.

Every individual operation succeeded, but their execution order was incorrect.

[data-warehouse-diagram:dw-freshness-refresh-order]

### 4.3 Refresh the materialized view

For warehouse engines that support explicit refresh using this syntax:

```sql
REFRESH MATERIALIZED VIEW gold.mv_hourly_sales;
```

The exact refresh mechanism depends on the warehouse platform.

After refreshing, I would verify the latest available data and reconcile aggregate values against the base fact table.

### 4.4 Understand warehouse-specific behavior

| Platform        | Relevant investigation                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------- |
| Amazon Redshift | Materialized view staleness, refresh history, auto-refresh behavior, result cache                    |
| Snowflake       | Materialized view maintenance, dynamic table refresh history and target lag, persisted query results |
| BigQuery        | Materialized view refresh behavior, configured staleness, query cache, scheduled aggregate tables    |

These platforms do not all handle materialized views identically.

For example, some engines can combine materialized results with newer base-table data to provide current query results. A materialized view's last refresh timestamp alone is therefore not definitive evidence that its query results are stale.

Validate actual returned data and platform settings. Snowflake can combine current base data with materialized portions; BigQuery behavior depends on supported query/maintenance and configured max staleness. A Redshift direct MV read can see stored stale data, while automatic rewriting requires a fresh eligible MV. These are different mechanisms. [Snowflake MV behavior](https://docs.snowflake.com/en/user-guide/views-materialized), [BigQuery MV use](https://cloud.google.com/bigquery/docs/materialized-views-use), [Redshift rewriting](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-auto-rewrite.html).

### 4.5 Investigate the BI tool's cache

Even when the warehouse and materialized views are fresh, the BI platform might maintain an imported dataset or cached query results.

| BI tool          | Potential cause                           |
| ---------------- | ----------------------------------------- |
| Power BI         | Import-mode semantic model not refreshed  |
| Tableau          | Outdated extract                          |
| QuickSight       | Outdated SPICE dataset                    |
| Looker           | Query cache or persistent derived table   |
| Custom dashboard | Redis, CDN, browser, or application cache |

I would retrieve the exact SQL generated by the dashboard and execute it directly against the intended warehouse.

Execute or inspect the exact SQL under the dashboard's actual service identity, tenant/security context, session settings, parameters and intended source version. An administrator's fresh result with broader access is not an equivalent test. Valid native warehouse result caches follow their engine's validity rules; do not assume every old dashboard result is a stale warehouse cache.

### 4.6 Validate dashboard configuration

Caching is not the only possible BI-layer issue.

I would also check whether the dashboard uses the correct:

- Warehouse endpoint and environment.
- Database, schema, table, and view.
- Date filters and relative time filters.
- Time zone.
- Tenant filters and row-level security.
- Semantic model relationships.
- Published dataset version.
- Data source credentials.

For example, the production pipeline may load:

```text
production.gold.fact_orders
```

While the dashboard is configured to read:

```text
staging.gold.fact_orders
```

Refreshing the production pipeline repeatedly would never solve this problem.

### 4.7 Cache strategy and trade-offs

| Strategy             | Advantage                                 | Disadvantage                             |
| -------------------- | ----------------------------------------- | ---------------------------------------- |
| Live queries         | More immediate data visibility            | Higher warehouse compute cost            |
| Cached queries       | Fast response and reduced compute         | Potential staleness                      |
| Scheduled extracts   | Predictable dashboard performance         | Refresh dependency                       |
| Materialized views   | Efficient precomputed analytics           | Maintenance and freshness considerations |
| Event-driven refresh | Better coordination with data publication | Additional orchestration complexity      |

For a dashboard with a 30-minute freshness SLA, I would generally allocate only a portion of that budget to caching.

For example, if ingestion and transformation require up to 15 minutes, allowing a 30-minute cache TTL can violate the overall SLA.

Freshness must be calculated end to end.

[data-warehouse-diagram:dw-freshness-cache-budget]

## 5. Could the pipeline have processed an incorrect partition?

Yes. Incorrect partition selection is another major cause of silent freshness failures, especially in Airflow, Spark, Hive, Iceberg, and incremental warehouse pipelines.

A job can correctly process millions of records from the wrong partition and still report success.

### 5.1 Example of incorrect partition processing

Consider an S3 data lake:

```text
s3://data-lake/bronze/orders/
    event_date=2026-12-12/
        hour=22/
        hour=23/

    event_date=2026-12-13/
        hour=00/
        hour=01/
        ...
        hour=10/
        hour=11/
```

The pipeline is expected to process:

```text
event_date=2026-12-13/hour=11/
```

However, because of a configuration error, it processes:

```text
event_date=2026-12-12/hour=11/
```

The Spark job reads 200,000 records, transforms them successfully, writes the output, and exits with code zero.

Airflow reports success, but today's dashboard remains stale.

### 5.2 Validate the actual processed partition

I would inspect the pipeline logs to determine the exact source and target locations.

```text
Pipeline run ID : orders_20261213_1100

Expected input partition:
2026-12-13/hour=11

Actual input partition:
2026-12-12/hour=11

Rows read: 200000
Rows written: 200000

Execution status: SUCCESS
```

The row counts appear normal, but the partition is incorrect.

[data-warehouse-diagram:dw-freshness-partition]

This is why row-count validation must be combined with partition and freshness validation.

### 5.3 Validate warehouse partition availability

```sql
SELECT
    order_date,
    COUNT(*) AS record_count,
    MAX(source_updated_at) AS latest_source_update,
    MAX(warehouse_loaded_at) AS latest_load
FROM gold.fact_orders
WHERE order_date >= CURRENT_DATE - INTERVAL '3 days'
GROUP BY order_date
ORDER BY order_date DESC;
```

Example output:

| Order date | Records | Latest business update | Latest load      |
| ---------- | ------- | ---------------------- | ---------------- |
| Dec 13     | 120,000 | Dec 13, 9:00 AM        | Dec 13, 9:15 AM  |
| Dec 12     | 980,000 | Dec 12, 11:59 PM       | Dec 13, 11:45 AM |
| Dec 11     | 950,000 | Dec 11, 11:59 PM       | Dec 12, 12:15 AM |

Notice that yesterday's partition was updated recently, while today's partition has stopped progressing.

That is a strong indication that the pipeline may have been processing historical data instead of the expected current partition.

However, legitimate backfill activity can produce a similar pattern, so I would validate the declared execution mode before treating it as an error.

### 5.4 Check Airflow logical dates and data intervals

Airflow logical context is timetable-dependent. Use an explicitly configured data-interval timetable, or explicit validated execution parameters. Current Airflow documentation notes that some cron trigger timetables can provide equal start/end times; a bare cron string must not be assumed to produce a prior-hour interval. The repaired callback rejects missing/naive or empty intervals. [Airflow intervals and run status](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dag-run.html).

For a standard hourly data-interval schedule:

| Property                   | Example           |
| -------------------------- | ----------------- |
| Actual execution time      | 12:05 PM          |
| Data interval start        | 11:00 AM          |
| Data interval end          | 12:00 PM          |
| Expected processing window | 11:00 AM–12:00 PM |

An incorrect implementation might derive the processing date using:

```python
from datetime import datetime

# Intentionally unsuitable for replayable partition selection.
processing_date = datetime.now().strftime("%Y-%m-%d")
```

This creates problems during retries, backfills, delayed executions, and time-zone transitions.

A better implementation is to use the explicit data interval.

```python
from datetime import timezone

def process_orders(**context):
    start_time = context["data_interval_start"]
    end_time = context["data_interval_end"]
    if start_time is None or end_time is None:
        raise ValueError("Explicit data interval is required")
    if start_time.utcoffset() is None or end_time.utcoffset() is None:
        raise ValueError("Data interval timestamps must be timezone-aware")
    if end_time <= start_time:
        raise ValueError("Configure a non-empty data interval or explicit run window")
    process_data(
        start_time=start_time.astimezone(timezone.utc),
        end_time=end_time.astimezone(timezone.utc),
    )
```

The extraction should use a half-open interval:

```text
WHERE updated_at >= :interval_start
  AND updated_at < :interval_end
```

Half-open intervals avoid adjacent-boundary overlap; they do not by themselves handle mutable pagination, late commits, duplicate delivery or idempotent writes. Capture stable expected boundaries and source positions, and validate both actual input/output scope.

### 5.5 Check time-zone mismatches

Suppose:

```text
Business timezone: IST
Storage timezone: UTC
```

[data-warehouse-diagram:dw-freshness-timezone]

**December twelve 20:00 UTC + 05:30 = December thirteen 01:30 Asia/Kolkata.** The instant is identical, while its UTC and business reporting dates differ.

The same event can belong to different calendar dates depending on the partitioning time zone.

If the transformation derives the partition using UTC while the dashboard filters using IST business dates, records may appear under the wrong reporting date.

My preferred design is to store timestamps consistently in UTC, explicitly derive business dates using the required reporting time zone, and document the partitioning convention.

### 5.6 Check incremental watermark logic

Consider the following incremental extraction:

```sql
SELECT *
FROM source.orders
WHERE updated_at > :last_watermark;
```

Suppose the last successfully processed watermark was 9:00 AM.

A failed or partially completed execution incorrectly advances the watermark to 11:00 AM.

The next successful run processes records after 11:00 AM, permanently skipping records between 9:00 AM and 11:00 AM unless they are replayed.

The latest timestamp may appear fresh even when two hours of historical data are missing.

This demonstrates that freshness and completeness are separate requirements.

[data-warehouse-diagram:dw-freshness-watermark]

A robust incremental framework should advance checkpoints only after durable target writes and the required validations have succeeded. It should support deterministic retry, overlap windows where appropriate, and idempotent deduplication.

For timestamp-based extraction, records sharing the same timestamp also need careful handling. A composite cursor or CDC sequence position is preferable where available.

### 5.7 Check catalog and table metadata

For Hive-style external tables, data files might exist in storage, but the expected partition may not be registered in the metastore.

For Iceberg tables, files might exist physically, but they may not be referenced by the table's committed snapshot.

I would verify that the correct table metadata is visible to the query engine.

For Iceberg, a metadata inspection might look like:

```sql
SELECT
    committed_at,
    snapshot_id,
    operation,
    summary
FROM catalog.database.orders.snapshots
ORDER BY committed_at DESC;
```

This is Spark SQL Iceberg metadata-table syntax with placeholder catalog/database names. A newly committed snapshot can be a maintenance rewrite with no new business records, so commit recency alone does not establish event freshness or completeness. Verify snapshot lineage, branch/reference, intended data files and the actual returned cohort.

I would also check whether the warehouse or query engine is reading an outdated catalog entry, a different table branch, or stale metadata.

[data-warehouse-diagram:dw-freshness-catalog]

### 5.8 Prevent incorrect partition processing

The processing framework should maintain an explicit contract between the requested partition, the actual source partition, and the committed output partition.

```python
expected_partition = "2026-12-13"
actual_partitions = {"2026-12-12"}

if actual_partitions != {expected_partition}:
    raise ValueError(
        f"Partition mismatch: Expected {expected_partition}, "
        f"Received {actual_partitions}"
    )
```

This example assumes a single-partition execution contract. A real pipeline supporting late-arriving events or multi-partition backfills should validate against an explicitly permitted set of partitions.

A partition mismatch should prevent publication instead of silently succeeding.

## 6. How would you identify the exact layer responsible?

I would perform systematic layer-by-layer reconciliation, rather than randomly restarting jobs.

The objective is to identify the first layer at which the expected data is missing, delayed, incomplete, or incorrect.

### 6.1 Build a freshness comparison across all layers

Assume the current time is 12:00 PM.

### End-to-end freshness investigation

[data-warehouse-diagram:dw-freshness-layers]

At twelve o'clock, chosen ages in minutes are **source one, CDC two, Bronze five, Silver eight, Gold 180, MV 180 and dashboard 180**. Under the thirty-minute criterion, **Gold is the first observed stale layer**; trace Silver-to-Gold inputs, writes and publication.

This comparison significantly narrows the investigation.

There is no immediate reason to restart the CDC connector, clear the BI cache, or reprocess Bronze because the first observed freshness violation occurs in the Gold layer.

### 6.2 Query all layers using a single diagnostic query

When all layers are accessible through a common query engine:

```sql
WITH layer_freshness AS (

    SELECT
        'bronze' AS layer,
        MAX(source_updated_at) AS latest_data
    FROM bronze.orders

    UNION ALL

    SELECT
        'silver' AS layer,
        MAX(source_updated_at) AS latest_data
    FROM silver.orders

    UNION ALL

    SELECT
        'gold' AS layer,
        MAX(source_updated_at) AS latest_data
    FROM gold.fact_orders

)

SELECT
    layer,
    latest_data,
    CURRENT_TIMESTAMP AS checked_at,
    EXTRACT(
        EPOCH FROM (
            CURRENT_TIMESTAMP - latest_data
        )
    ) / 60 AS freshness_lag_minutes
FROM layer_freshness;
```

This is PostgreSQL-style SQL. Timestamp difference functions should be adapted for Redshift, Snowflake, BigQuery, Spark SQL, or Trino.

At production scale, I would avoid repeatedly scanning entire fact tables. Instead, I would maintain lightweight freshness metadata, partition statistics, and control tables generated during processing.

### 6.3 Trace an individual business record

Another effective investigation technique is record-level lineage.

Suppose a customer placed order `ORD_987654` at 11:30 AM.

I would trace this record across every layer.

```sql
SELECT *
FROM bronze.orders
WHERE order_id = 'ORD_987654';
```

```sql
SELECT *
FROM silver.orders
WHERE order_id = 'ORD_987654';
```

```sql
SELECT *
FROM gold.fact_orders
WHERE order_id = 'ORD_987654';
```

The results might be:

| Layer             | Record exists?  |
| ----------------- | --------------- |
| Source            | Yes             |
| Kafka             | Yes             |
| Bronze            | Yes             |
| Silver            | Yes             |
| Gold              | No              |
| Materialized view | Not represented |
| Dashboard         | Not represented |

This confirms that the order reached Silver but did not reach Gold.

For an aggregated dashboard, I would reconcile the aggregate bucket containing the order rather than expect an individual order ID to exist in the aggregate.

[data-warehouse-diagram:dw-freshness-lineage]

### 6.4 Perform count and financial reconciliation

Suppose the affected processing interval is 11:00 AM–12:00 PM.

| Layer   | Order count | Order amount |
| ------- | ----------- | ------------ |
| Source  | 15,000      | ₹75,00,000   |
| Bronze  | 15,000      | ₹75,00,000   |
| Silver  | 15,000      | ₹75,00,000   |
| Gold    | 12,000      | ₹60,00,000   |
| Missing | 3,000       | ₹15,00,000   |

The Gold layer is missing 3,000 orders worth ₹15 lakh.

[data-warehouse-diagram:dw-freshness-reconcile]

This comparison assumes equivalent business grain, filters, processing boundaries, and deduplication rules across the layers.

For financial systems, I would additionally reconcile principal, interest, fees, payments, credits, debits, refunds, and other applicable monetary measures.

A record-count check alone cannot detect incorrect financial values.

### 6.5 Investigate the actual transformation logic

Suppose the Gold loading process uses the following `MERGE` statement:

```sql
MERGE INTO gold.fact_orders AS target

USING silver.orders AS source

ON target.order_id = source.order_id

WHEN MATCHED THEN
    UPDATE SET
        order_amount = source.order_amount,
        order_status = source.order_status;
```

This statement updates existing orders but does not insert new orders.

The job can report success while every newly created order is silently excluded.

A corrected implementation would be:

```sql
MERGE INTO gold.fact_orders AS target

USING staging.orders_deduplicated AS source

ON target.order_id = source.order_id

WHEN MATCHED
    AND source.source_version > target.source_version
THEN
    UPDATE SET
        order_amount = source.order_amount,
        order_status = source.order_status,
        source_version = source.source_version,
        source_updated_at = source.source_updated_at,
        warehouse_loaded_at = CURRENT_TIMESTAMP

WHEN NOT MATCHED THEN
    INSERT (
        order_id,
        order_amount,
        order_status,
        source_version,
        source_updated_at,
        warehouse_loaded_at
    )
    VALUES (
        source.order_id,
        source.order_amount,
        source.order_status,
        source.source_version,
        source.source_updated_at,
        CURRENT_TIMESTAMP
    );
```

Here, `source_version` represents a reliable per-record ordering value.

The source dataset should be deduplicated before executing the `MERGE`, and CDC deletes should be handled according to the business contract.

These MERGE examples use Snowflake-style target aliases and conditional MATCHED clauses. Redshift's documented form differs; implement the version guard in an engine-supported pattern rather than moving it into ON and accidentally inserting old versions. Require unique complete source/target keys, comparable non-NULL versions and controlled writers; preserve deletion/version protection and reject conflicting equal versions. Include all actual required target fields, such as order time/date and tenant context, in the real insert. [Redshift MERGE](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html), [Snowflake MERGE](https://docs.snowflake.com/en/sql-reference/sql/merge).

### 6.6 Use a systematic troubleshooting decision tree

[data-warehouse-diagram:dw-freshness-decision]

### 6.7 Correlate with recent production changes

Once I isolate the affected layer, I would check what changed around the time the data stopped progressing.

Common triggers include recent code deployments, configuration changes, schema evolution, credential rotation, a modified Airflow schedule, a new partition strategy, warehouse maintenance, and changes to the dashboard's semantic model.

For example:

```text
09:00 AM - Last healthy warehouse load
09:05 AM - New incremental MERGE deployed
09:15 AM - Pipeline completed successfully
09:30 AM - Pipeline completed successfully
10:00 AM - Dashboard freshness SLA violated
```

This temporal correlation prioritizes the new loading logic for investigation. The ten-o'clock log entry is not necessarily the first breach: data stuck at nine would already exceed a thirty-minute threshold after 09:30 if continuous activity and the stated clock basis apply.

Temporal correlation does not prove causation, but it helps prioritize the debugging process.

## 7. How would you design a data freshness monitoring framework?

A mature data platform should not rely on someone noticing an outdated dashboard.

I would build a centralized freshness and data quality framework that monitors every critical dataset.

### 7.1 Define freshness metrics

The simplest metric is:

**Freshness lag = observation time − latest trustworthy business-data time, when that basis matches the contract.**

However, this metric is insufficient when a source legitimately has no new events.

I would monitor multiple complementary indicators.

| Metric                   | Purpose                                            |
| ------------------------ | -------------------------------------------------- |
| Source freshness         | Is the upstream source current?                    |
| Ingestion freshness      | Has new source data reached the raw layer?         |
| Transformation freshness | Has raw data been processed?                       |
| Warehouse freshness      | Is the latest data available in fact tables?       |
| Serving freshness        | Are aggregates and semantic models updated?        |
| Dashboard freshness      | Is the business user seeing current data?          |
| Watermark lag            | How far behind is confirmed processing progress?   |
| Completeness             | Have all expected records or intervals arrived?    |
| Event latency            | How long does each event take to become available? |
| Pipeline execution delay | Was the job triggered and completed on time?       |

For active transactional sources, business-event freshness is useful.

For sparse sources, source heartbeats, processed-through timestamps, CDC positions, or expected delivery manifests provide more reliable indicators.

### 7.2 Establish a freshness SLA for every dataset

| Dataset              | Processing frequency | Maximum freshness lag    | Criticality |
| -------------------- | -------------------- | ------------------------ | ----------- |
| Fraud transactions   | Continuous           | 30 seconds               | Critical    |
| Payment events       | Continuous           | 5 minutes                | Critical    |
| Sales transactions   | 15 minutes           | 30 minutes               | High        |
| Loan balances        | Hourly               | 90 minutes               | High        |
| Customer dimensions  | Hourly               | 2 hours                  | Medium      |
| Financial settlement | Daily                | Defined business cutoff  | Critical    |
| Monthly reporting    | Monthly              | Defined closing deadline | Medium      |

Freshness thresholds should depend on the business purpose of the dataset.

A one-hour delay might be acceptable for a marketing report but unacceptable for fraud detection.

### 7.3 Allocate freshness budgets across layers

For an end-to-end SLA of 30 minutes:

### Thirty-minute freshness budget

[data-warehouse-diagram:dw-freshness-budget]

Chosen allocation **five + eight + five + four + three + five = thirty minutes** for ingestion, transformation, warehouse load, serving refresh, BI/cache and operational buffer.

These are illustrative budgets.

In production, the budget for each stage must account for scheduling delay, queueing time, processing time, transaction commit, and publication.

This example is a proposed budget, not measured percentiles or a feasibility proof. A fifteen-minute polling interval can itself exceed the five-minute ingestion budget for a newly arrived event; shorten the trigger or redesign the budget. Include scheduling, queueing, retries, commit, publication and BI visibility, and avoid assuming that adding stage P95 values proves an end-to-end P95 SLA.

### 7.4 Maintain a pipeline audit table

[data-warehouse-diagram:dw-freshness-audit]

I would create a centralized metadata table.

```sql
CREATE TABLE monitoring.pipeline_run_audit (

    run_id                  VARCHAR(100),
    pipeline_name           VARCHAR(200),
    dataset_name            VARCHAR(200),
    layer_name              VARCHAR(50),

    execution_mode          VARCHAR(30),

    expected_start_at       TIMESTAMP,
    expected_end_at         TIMESTAMP,

    actual_data_start_at    TIMESTAMP,
    actual_data_end_at      TIMESTAMP,

    latest_source_event_at  TIMESTAMP,
    latest_target_event_at  TIMESTAMP,

    processed_through_at    TIMESTAMP,

    started_at              TIMESTAMP,
    completed_at            TIMESTAMP,
    published_at            TIMESTAMP,

    records_read            BIGINT,
    records_inserted        BIGINT,
    records_updated         BIGINT,
    records_deleted         BIGINT,
    records_rejected        BIGINT,

    execution_status        VARCHAR(30),
    validation_status       VARCHAR(30),
    publication_status      VARCHAR(30),

    error_message           VARCHAR(4000)

);
```

Additional metadata could include tenant ID, source offsets, checkpoint identifiers, source file manifests, table snapshot ID, deployment version, and reconciliation totals.

In a large platform, I would usually separate pipeline-level execution metadata from dataset-level and partition-level quality results.

### 7.5 Maintain a dataset freshness contract

```sql
CREATE TABLE monitoring.dataset_sla (

    dataset_name             VARCHAR(200),
    layer_name               VARCHAR(50),

    freshness_sla_minutes    NUMERIC(12,3),
    expected_frequency_min   NUMERIC(12,3),

    freshness_basis          VARCHAR(50),
    owner_team               VARCHAR(100),
    criticality              VARCHAR(30),

    zero_records_allowed     BOOLEAN,
    enabled                  BOOLEAN

);
```

The `freshness_basis` might be:

```text
EVENT_TIME
SOURCE_COMMIT_TIME
PROCESSED_THROUGH_TIME
EXPECTED_DELIVERY
SOURCE_HEARTBEAT
```

The revised sample contract permits fractional minutes so thirty-second SLAs can be represented as 0.5 minutes. Normalize timestamps to an explicit UTC convention, enforce one enabled contract per full monitoring key and validate metadata types. Dataset/layer alone is a simplified scope; add tenant/source/environment keys consistently when required. Expected-delivery and business-calendar contracts need their own evaluators.

### 7.6 Implement an independent freshness monitor

[data-warehouse-diagram:dw-freshness-monitor]

For datasets with continuous business activity, an illustrative query would be:

```sql
WITH latest_observation AS (
    SELECT
        dataset_name,
        layer_name,
        latest_target_event_at,
        completed_at,
        published_at,
        ROW_NUMBER() OVER (
            PARTITION BY dataset_name, layer_name
            ORDER BY published_at DESC NULLS LAST,
                     completed_at DESC NULLS LAST, run_id DESC
        ) AS rn
    FROM monitoring.pipeline_run_audit
    WHERE publication_status = 'PUBLISHED'
      AND execution_status = 'SUCCESS'
      AND validation_status = 'VALIDATED'
      AND execution_mode = 'REGULAR'
)
SELECT
    s.dataset_name,
    s.layer_name,
    s.freshness_sla_minutes,
    o.latest_target_event_at,
    o.published_at,
    EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - o.latest_target_event_at))
        / 60 AS freshness_lag_minutes,
    CASE
        WHEN s.freshness_sla_minutes IS NULL
             OR s.freshness_sla_minutes < 0 THEN 'INVALID_CONTRACT'
        WHEN o.latest_target_event_at IS NULL OR o.published_at IS NULL
            THEN 'NO_FRESHNESS_DATA'
        WHEN o.latest_target_event_at > CURRENT_TIMESTAMP
             OR o.published_at > CURRENT_TIMESTAMP THEN 'FUTURE_TIMESTAMP'
        WHEN o.published_at < CURRENT_TIMESTAMP
             - s.freshness_sla_minutes * INTERVAL '1 minute'
            THEN 'PUBLICATION_STALLED'
        WHEN o.latest_target_event_at < CURRENT_TIMESTAMP
             - s.freshness_sla_minutes * INTERVAL '1 minute'
            THEN 'SLA_BREACH'
        ELSE 'HEALTHY'
    END AS freshness_status
FROM monitoring.dataset_sla s
LEFT JOIN latest_observation o
    ON s.dataset_name = o.dataset_name
   AND s.layer_name = o.layer_name
   AND o.rn = 1
WHERE s.enabled = TRUE
  AND s.freshness_basis = 'EVENT_TIME';
```

This PostgreSQL-style EVENT_TIME evaluator selects the latest successful, validated regular publication deterministically by publication/completion/run identity. It flags missing evidence, invalid contracts, future timestamps, stalled publication and stale business time separately. These states require operational handling, not silent coercion to HEALTHY. Define permitted clock skew explicitly if the deployment requires tolerance. Run the monitor in an independent failure domain and monitor its own heartbeat.

For example, if the pipeline scheduler stops working entirely, a monitoring task running only inside that same scheduler might also stop and never generate an alert.

I would also periodically verify the actual published tables rather than trusting audit metadata exclusively.

### 7.7 Monitor freshness interactively

The following example shows how pipeline success can coexist with multiple freshness violations.

### Illustrative monitor cohort

At the same thirty-minute threshold, the seven layer ages **one, two, five, eight, 180, 180, 180** produce **four healthy and three breached**. If no new evidence arrives, age grows with elapsed time; these are static illustrative observations.

## 8. How would you prevent silent data freshness failures?

The most important preventive measure is to redefine what it means for a pipeline to succeed.

A pipeline should be considered business-successful only when its expected data has been processed, validated, committed, and made available to the intended consumers.

### 8.1 Introduce data quality gates

[data-warehouse-diagram:dw-freshness-quality]

Before publishing transformed data, I would execute mandatory validation checks.

| Validation                      | Detects                            |
| ------------------------------- | ---------------------------------- |
| Source freshness check          | Delayed upstream data              |
| Expected partition check        | Incorrect processing window        |
| Source-to-target reconciliation | Missing records                    |
| Business timestamp check        | Historical data replay             |
| Watermark validation            | Skipped or incomplete intervals    |
| Duplicate check                 | Replay or incorrect merge behavior |
| Schema validation               | Unexpected source changes          |
| Referential integrity check     | Missing dimension records          |
| Financial reconciliation        | Incorrect monetary totals          |
| Publication verification        | Data not visible to consumers      |

An example validation framework:

```python
import math

def validate_pipeline(metrics, contract):
    for flag, message in (
        ("expected_partitions_present", "Missing expected partitions"),
        ("watermark_valid", "Invalid processing watermark"),
    ):
        if metrics.get(flag) is not True:
            raise RuntimeError(message)

    missing = metrics.get("unexpected_missing_records")
    if isinstance(missing, bool) or not isinstance(missing, int) or missing < 0:
        raise RuntimeError("Invalid record-reconciliation evidence")
    if missing > 0:
        raise RuntimeError("Record reconciliation failed")

    lag = metrics.get("freshness_lag_minutes")
    sla = contract.get("freshness_sla_minutes")
    for value in (lag, sla):
        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not math.isfinite(value)
            or value < 0
        ):
            raise RuntimeError("Missing or invalid freshness evidence/contract")
    if lag > sla:
        raise RuntimeError("Data freshness SLA violated")

    if contract.get("requires_financial_reconciliation", False):
        if metrics.get("financial_totals_reconciled") is not True:
            raise RuntimeError("Financial reconciliation failed")
    return "VALIDATED"
```

The repaired helper is a small contract-driven gate. It rejects missing/nonfinite/negative numeric evidence, validates mandatory booleans, and makes financial reconciliation conditional on requires_financial_reconciliation. It does not fetch source evidence, validate every schema/key, implement business-calendar logic or publish data. Compute freshness_lag_minutes from the contract's correct basis; do not substitute processing time for business progress.

### 8.2 Design a publish-after-validation architecture

Instead of writing directly into production tables and exposing partially processed results, I would separate processing from publication.

[data-warehouse-diagram:dw-freshness-publication]

Process → candidate tables/snapshot → quality/freshness/completeness gates → committed publication version → dependent serving refresh → actual consumer verification. On failed gates, block the new publication, retain labeled last-valid data and alert/remediate.

Publication can be implemented using transactional writes, atomic table replacement where supported, validated Iceberg snapshots, versioned datasets, or controlled view-pointer switching.

The important requirement is that consumers must not see an unvalidated or partially published dataset.

For multiple related fact and dimension tables, publishing each table atomically is not enough to guarantee cross-table consistency. I would consider a common publication version or manifest for the complete reporting dataset.

### 8.3 Implement correct Airflow task dependencies

An illustrative DAG design:

```python
wait_for_source >> validate_source
validate_source >> ingest_raw
ingest_raw >> validate_ingestion
validate_ingestion >> transform_data
transform_data >> validate_transformation
validate_transformation >> publish_warehouse
publish_warehouse >> refresh_aggregates
refresh_aggregates >> refresh_bi_dataset
refresh_bi_dataset >> validate_serving_freshness
```

The downstream dashboard refresh should depend on successful warehouse publication rather than an unrelated wall-clock schedule whenever practical.

[data-warehouse-diagram:dw-freshness-dag]

Inspect leaf-task states and trigger rules: a successful all_done cleanup leaf can mask upstream failure in overall run status. Require the intended validation/publication outcomes as business success criteria. The formatted task-edge snippet assumes already-defined tasks and is not a full DAG. [Airflow run-status semantics](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dag-run.html).

### 8.4 Distinguish technical success from business success

Instead of maintaining only one status field:

```text
Pipeline status = SUCCESS
```

Maintain separate statuses:

| Status type         | Example    |
| ------------------- | ---------- |
| Execution status    | SUCCESS    |
| Source availability | AVAILABLE  |
| Data validation     | FAILED     |
| Freshness status    | SLA_BREACH |
| Publication status  | BLOCKED    |
| Dashboard status    | STALE      |

This provides a much more accurate representation of production health.

A job may successfully execute a query that discovers a data quality failure. The execution can be technically successful while publication is correctly blocked.

### 8.5 Implement source-to-target reconciliation

For important datasets, especially financial datasets, I would maintain control totals at the processing-window level.

```text
Processing window: 11:00 AM–12:00 PM

Source records       : 15000
Accepted records     : 14950
Quarantined records  :    50

Total accounted for  : 15000
Unexplained records  :     0
```

A simple reconciliation principle is:

**Input = accepted + rejected + other explicitly accounted-for records, using the transformation's declared units and grain.**

The exact equation depends on whether the pipeline performs aggregation, deduplication, filtering, or one-to-many transformations.

All differences should be explainable by the transformation contract.

For financial data, I would also maintain monetary control totals by currency, business date, legal entity, and tenant as applicable.

### 8.6 Monitor missing intervals, not just the latest timestamp

Suppose the following partitions exist:

### Hourly partition completeness

[data-warehouse-diagram:dw-freshness-completeness]

Of expected **06:00 through 11:00**, the example has **06, 07, 08 and eleven**, while **nine and ten are missing**: **four of six / 66.67%** intervals present despite the latest interval appearing current.

A check using only `MAX(event_time)` may report that the dataset is healthy.

However, the 9:00 AM and 10:00 AM partitions are missing.

I would maintain expected processing intervals and compare them against successfully validated and published intervals.

For streaming systems, completeness may instead be tracked using source offsets, sequence ranges, processed-through watermarks, or transaction-log positions.

### 8.7 Validate freshness at the appropriate granularity

A table-wide freshness metric can hide tenant-specific failures.

Consider a multi-tenant warehouse:

| Tenant                | Latest data | Freshness lag |
| --------------------- | ----------- | ------------- |
| Tenant A              | 11:59 AM    | 1 minute      |
| Tenant B              | 11:55 AM    | 5 minutes     |
| Tenant C              | 9:00 AM     | 180 minutes   |
| Overall table maximum | 11:59 AM    | 1 minute      |

The table appears fresh even though Tenant C has stale data.

For a SaaS platform, I would monitor freshness at the required granularity: dataset, tenant, region, source system, business date, partition, or critical business entity.

For very high-cardinality environments, I would use a dedicated freshness-state table and prioritize critical tenants and violated thresholds rather than generating unbounded monitoring metrics.

[data-warehouse-diagram:dw-freshness-tenant]

### 8.8 Introduce end-to-end synthetic monitoring

An advanced approach is to create a synthetic heartbeat or controlled test event that passes through the complete data pipeline.

[data-warehouse-diagram:dw-freshness-synthetic]

Chosen heartbeat: generated/captured around **12:00**, raw **12:01**, warehouse publication **12:05**, serving detection **12:08**. Event-to-serving latency is **eight minutes**; same-minute display labels do not assert zero capture latency.

If the heartbeat fails to reach the serving layer within the expected SLA, the monitoring system raises an alert even when all scheduled jobs report success.

In financial systems, synthetic events must be clearly isolated so they do not affect actual revenue, balances, regulatory reports, or customer transactions.

Synthetic monitoring should complement, not replace, real business-data reconciliation.

## 9. How would you implement production alerting and observability?

I would centralize pipeline metrics, logs, lineage, data quality results, and freshness alerts in a single observability framework.

### 9.1 Observability architecture

[data-warehouse-diagram:dw-freshness-observability]

Correlate orchestration, CDC, processing, warehouse, quality and BI evidence in a central observability service. Independently evaluate contracts, maintain dashboards and configure incident notifications; this content does not deploy alerts or send messages.

### 9.2 Define alert severity

Not every freshness violation should generate a critical incident.

| Condition                              | Severity     | Action                              |
| -------------------------------------- | ------------ | ----------------------------------- |
| Freshness lag approaching SLA          | Warning      | Notify pipeline owner               |
| Freshness SLA breached                 | High         | Investigate and assign incident     |
| Critical financial dataset unavailable | Critical     | Page on-call engineer               |
| Expected historical partition missing  | High         | Initiate reconciliation             |
| Unexpected zero-record execution       | Warning/High | Validate source activity            |
| Financial totals mismatch              | Critical     | Block publication                   |
| Monitoring heartbeat missing           | Critical     | Investigate monitoring availability |

Severity should depend on business impact, duration, affected consumers, and dataset criticality.

### 9.3 Generate actionable alerts

A poor alert looks like:

```text
Data pipeline failed.
```

An effective alert looks like:

### Data freshness SLA breached

Critical

| Pipeline             | orders_silver_to_gold     |
| -------------------- | ------------------------- |
| Dataset              | gold.fact_orders          |
| Affected dashboard   | Executive Sales Dashboard |
| Execution status     | SUCCESS                   |
| Expected freshness   | 30 minutes                |
| Actual freshness     | 180 minutes               |
| Last business update | 09:00 AM                  |
| Upstream freshness   | 8 minutes                 |
| First stale layer    | Gold warehouse            |
| Affected interval    | 09:00 AM–12:00 PM         |
| Owner                | Data Engineering          |

**Recommended investigation**

Check incremental watermark, MERGE statistics, staging records, transaction commits and target partitions.

The alert should ideally include links to the relevant execution logs, monitoring dashboard, dataset lineage, operational runbook, and responsible team.

### 9.4 Avoid alert fatigue

If Gold is stale and 20 dashboards depend on Gold, generating 20 independent critical alerts is not useful.

I would use dependency-aware alert correlation to identify the primary affected dataset and group downstream failures into one incident.

I would also implement alert deduplication, escalation policies, recovery notifications, maintenance windows, and business-calendar-aware thresholds.

## 10. How would you recover from the incident?

Once the root cause is identified, the next objective is to restore freshness without introducing duplicate records or corrupting historical data.

### Step 1: Identify the affected processing interval

```text
Last verified healthy watermark: 09:00 AM
Latest expected processing boundary: 12:00 PM

Affected window:
[09:00 AM, 12:00 PM)
```

The last verified healthy watermark should represent confirmed completeness, not merely the highest observed event timestamp.

### Step 2: Preserve diagnostic evidence

Before restarting jobs, preserve the failed run's metadata, source offsets, execution logs, staging records, query IDs, and relevant table versions.

This is particularly important when retries overwrite staging tables or temporary logs.

### Step 3: Fix the root cause

Depending on the investigation, the fix could involve restoring a CDC connector, correcting the partition parameter, repairing a transformation filter, correcting the `MERGE` logic, restoring the watermark, or fixing the materialized view dependency.

### Step 4: Reprocess the affected window

[data-warehouse-diagram:dw-freshness-recovery]

An illustrative Airflow execution configuration:

```json
{
    "execution_mode": "BACKFILL",
    "start_time": "2026-12-13T09:00:00+05:30",
    "end_time": "2026-12-13T12:00:00+05:30",
    "target_dataset": "gold.fact_orders"
}
```

The backfill should be deterministic and idempotent.

Reprocessing the same records multiple times must not create duplicate orders, payments, or financial transactions.

### Step 5: Reconcile recovered data

```sql
SELECT
    COUNT(*) AS order_count,
    COUNT(DISTINCT order_id) AS unique_orders,
    SUM(order_amount) AS total_sales,
    MAX(source_updated_at) AS latest_update
FROM gold.fact_orders
WHERE order_timestamp >= :affected_start
  AND order_timestamp < :affected_end;
```

This example assumes the recovery concerns orders created during the affected interval. If the incident also affects updates to older orders, the reconciliation must use the relevant CDC changes or source update interval.

Validate the results against the expected source records and financial control totals.

### Step 6: Refresh dependent serving layers

Once the warehouse has been validated, refresh dependent aggregate tables, materialized views, semantic models, BI extracts, and applicable caches in the correct dependency order.

### Step 7: Verify actual dashboard recovery

The incident should not be closed simply because the backfill job reports success.

I would verify that the dashboard displays the latest expected business interval, accurate totals, correct tenant-level results, and freshness within the agreed SLA.

### Step 8: Perform root cause analysis

The post-incident review should identify why the failure occurred, why the pipeline reported success, why existing monitoring failed to detect it, how long business users were affected, and which preventive controls need to be implemented.

## 11. Complete production scenario

Consider an order analytics platform processing transactions using:

[data-warehouse-diagram:dw-freshness-production]

### Incident

At 12:00 PM, the business team reports that sales figures have not changed since 9:00 AM.

Airflow shows all executions as successful.

### Investigation results

| Component            | Finding                               |
| -------------------- | ------------------------------------- |
| PostgreSQL           | Transactions available until 11:59 AM |
| Debezium             | Healthy                               |
| Kafka                | Consumer lag within acceptable limits |
| Spark Streaming      | Processing normally                   |
| Iceberg Bronze       | Data available until 11:55 AM         |
| Iceberg Silver       | Data available until 11:52 AM         |
| Warehouse staging    | Fresh records available               |
| Warehouse fact table | Stale since 9:00 AM                   |
| Materialized view    | Reflects stale warehouse              |
| Power BI             | Refreshing successfully               |

### Root cause

A deployment at 9:05 AM changed the warehouse incremental loading condition to:

```text
WHERE source_updated_at > (
    SELECT MAX(warehouse_loaded_at)
    FROM gold.fact_orders
);
```

The developer incorrectly compared the source update timestamp against the warehouse load timestamp.

These timestamps represent different events.

For example:

```text
Source record updated at : 09:05 AM
Warehouse previous load  : 09:15 AM
```

The extraction condition becomes:

```text
09:05 AM > 09:15 AM
```

This evaluates to false, incorrectly excluding the record.

The 09:05 versus 09:15 comparison is an independent illustrative record, not sufficient on its own to prove a three-hour outage. This incorrect filter can drop delayed updates and create gaps or empty batches under particular windows; demonstrate the actual skipped cohort from preserved source/staging evidence before accepting it as the incident RCA.

### Corrected approach

Maintain a dedicated source-processing checkpoint rather than deriving it from an unrelated warehouse timestamp.

```sql
SELECT *
FROM silver.orders
WHERE source_updated_at >= :last_watermark
  AND source_updated_at < :current_watermark;
```

The checkpoint should advance only after the required data has been committed and validated.

A small overlapping extraction window combined with idempotent merging can protect against bounded late-arriving updates. For stronger guarantees, I would prefer a reliable CDC sequence or log position where available.

### Preventive measures implemented

The team introduces source-to-target reconciliation, independent freshness monitoring, unexpected zero-record alerts, watermark validation, partition completeness checks, and dashboard publication verification.

### Illustrative freshness recovery

[data-warehouse-diagram:dw-freshness-outcomes]

Chosen recovery endpoints: **180 → seven minutes**, **173 minutes / 96.11% lower lag**, and **twenty-three minutes inside** a thirty-minute limit. No reliable intermediate time-series samples are provided. Verify completeness and correct business results alongside the endpoint.

The incident is resolved only after business data freshness and completeness have been verified.

## 12. How would you choose the right preventive mechanisms?

Different approaches offer different guarantees and operational costs.

| Mechanism                     | Advantage                                | Limitation                                                     |
| ----------------------------- | ---------------------------------------- | -------------------------------------------------------------- |
| Job execution monitoring      | Simple and inexpensive                   | Cannot detect stale business data                              |
| Maximum timestamp check       | Easy freshness measurement               | Cannot detect missing historical intervals                     |
| Record-count reconciliation   | Detects missing records                  | Cannot independently detect incorrect values                   |
| Financial control totals      | Detects monetary discrepancies           | Requires business-specific logic                               |
| Partition validation          | Detects incorrect processing windows     | Cannot guarantee record completeness within partitions         |
| CDC offset monitoring         | Tracks source processing progress        | Does not guarantee downstream publication                      |
| Synthetic monitoring          | Measures end-to-end availability         | Synthetic events may not exercise all business transformations |
| Data lineage                  | Isolates affected dependencies           | Requires accurate metadata                                     |
| Independent freshness monitor | Detects failures despite successful jobs | Additional monitoring infrastructure                           |
| Publication quality gates     | Prevents invalid data exposure           | Can delay availability when validation fails                   |

I would use several complementary mechanisms rather than rely on any single check.

For business-critical financial reporting, completeness and correctness should generally take precedence over publishing a newer but unvalidated dataset.

For less critical operational dashboards, it may be acceptable to expose partially available data, provided its limitations and freshness status are clearly communicated.

## 13. Production troubleshooting checklist

### Incident investigation checklist

#### Source validation

- Verify latest source-created and updated timestamps.
- Check source transaction volumes and replica lag.
- Validate CDC connector health and source offsets.

#### Ingestion validation

- Check raw-layer business timestamps.
- Verify Kafka consumer lag and checkpoints.
- Validate expected files, partitions and record counts.

#### Transformation validation

- Verify processing windows and actual partitions.
- Inspect incremental watermarks, filters and joins.
- Check rejected records and transformation statistics.

#### Warehouse validation

- Compare staging and target records.
- Inspect MERGE, INSERT and UPDATE statistics.
- Verify commits, target schema and financial totals.

#### Serving and dashboard validation

- Check materialized view and aggregate freshness.
- Validate BI extract and semantic model refresh.
- Execute dashboard SQL directly against the warehouse.
- Verify dashboard filters, connections and time zones.

#### Recovery and prevention

- Identify and repair the root cause.
- Reprocess affected intervals idempotently.
- Reconcile and verify published business data.
- Implement independent freshness alerts and quality gates.

## 14. Interview-ready answer

If I encounter a situation where the data warehouse pipeline reports success but the dashboard displays stale data, I would treat it as an end-to-end data freshness incident rather than simply a pipeline execution failure.

First, I would validate whether the source system contains fresh data by checking business timestamps, transaction volumes, and CDC progress. Then, I would compare the latest source timestamps across the raw, transformed, and warehouse layers to identify the first layer where freshness is violated.

If ingestion is stale, I would investigate CDC lag, Kafka offsets, extraction filters, and source availability. If transformation is stale, I would investigate incorrect partitions, incremental watermarks, schema changes, joins, rejected records, and processing statistics.

If the warehouse contains fresh data, I would investigate materialized views, aggregate tables, BI extracts, semantic models, cache expiration, and dashboard configuration. I would execute the dashboard's actual SQL directly against the warehouse to distinguish warehouse problems from BI-layer problems.

After identifying the root cause, I would recover the affected processing interval through an idempotent backfill, reconcile record counts and business totals, refresh dependent datasets, and verify the actual dashboard results.

To prevent recurrence, I would implement independent data freshness SLAs, source-to-target reconciliation, partition completeness checks, watermark validation, dataset-level and tenant-level monitoring, synthetic heartbeat events, and publish-after-validation quality gates.

The fundamental design principle is that **pipeline execution success, data completeness, data correctness, data freshness, and successful publication are separate dimensions of production health.**

A mature data engineering platform must monitor all five. A green Airflow DAG is not sufficient evidence that the business is receiving correct and up-to-date data.
