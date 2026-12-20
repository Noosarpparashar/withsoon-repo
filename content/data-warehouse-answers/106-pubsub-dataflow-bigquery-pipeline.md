# How would you design a real-time data pipeline using Pub/Sub, Dataflow, and BigQuery?

A real-time data pipeline on Google Cloud Platform (GCP) can be designed using three primary services:

- **Pub/Sub:** Distributed messaging and event ingestion.
- **Dataflow:** Distributed stream processing using Apache Beam.
- **BigQuery:** Analytical data storage and query execution.

Together, these services provide a scalable, fault-tolerant, serverless streaming architecture capable of processing large volumes of events with low latency.

The primary engineering challenges are not simply moving data between these services, but ensuring correctness, managing duplicates, handling late-arriving events, maintaining freshness SLAs, recovering from failures, and controlling operational costs.

## 1. High-level architecture

Consider an e-commerce platform generating order, payment, inventory and customer activity events.

Assume the following requirements:

| Requirement                       | Target                                                                   |
| --------------------------------- | ------------------------------------------------------------------------ |
| Average ingestion rate            | 100,000 events/sec                                                       |
| Peak ingestion rate               | 300,000 events/sec                                                       |
| Average event size                | 1 KB                                                                     |
| Average data volume               | 8.64 TB/day                                                              |
| End-to-end freshness SLA          | Under 60 seconds                                                         |
| Allowed lateness for aggregations | 30 minutes                                                               |
| Data loss tolerance               | No loss of acknowledged events within the configured recovery guarantees |
| Processing                        | Effectively exactly-once business outcomes                               |

The pipeline should ideally preserve original events while independently producing transformed records and real-time aggregates. This allows historical replay, reconciliation and recovery when business logic changes.

[data-warehouse-diagram:gcp-streaming-architecture]

## 2. What are the responsibilities of each component?

### 2.1 Google Cloud Pub/Sub — Event ingestion and buffering

Pub/Sub is a managed, distributed messaging service that decouples event producers from consumers.

Applications publish events to topics without needing to know which downstream applications consume them.

Its primary responsibilities include:

- Receiving events from multiple producers.
- Persisting messages until delivery, subject to retention configuration.
- Distributing messages to subscribers.
- Retrying unacknowledged messages.
- Buffering events during downstream failures or traffic spikes.
- Supporting independent subscriptions for multiple consumers.
- Supporting replay within the configured retention period.

These are implementation patterns and independent configuration examples, not a complete deployable pipeline. Bind approved projects, subscriptions, buckets, regions, schemas and pipeline/generation identities. Beam/Dataflow runner, connector versions and sink types require integration and load validation. Canonical event IDs identify immutable business payloads; contradictory payloads under one ID must be quarantined before deduplication rather than hidden by arbitrary selection. Current-state order versions are a separate contract from immutable event identity.

Money uses integer minor units and an approved currency/exponent definition; INR values are paise. The order sample now represents ₹2,500 as 250,000 minor units. Do not apply a universal two-decimal conversion to every currency. The payment aggregation assumes each accepted PAYMENT_COMPLETED event is one immutable contribution; corrections, refunds and mutable payment snapshots require a signed-delta or recomputation design.

An example order event:

```json
{
  "event_id": "evt-987654",
  "event_type": "ORDER_CREATED",
  "order_id": "ORD-10001",
  "customer_id": "CUST-501",
  "amount_minor_units": 250000,
  "currency": "INR",
  "event_time": "2026-12-13T07:30:00Z",
  "sequence_number": 1,
  "schema_version": 1
}
```

The `event_id`, `event_time` and `sequence_number` are particularly important for deduplication, event-time processing and handling out-of-order updates.

One Pub/Sub topic can support multiple independent consumers.

Each subscription maintains its own delivery and acknowledgment state. Therefore, a slow fraud detection consumer does not necessarily prevent the analytics pipeline from consuming events.

[data-warehouse-diagram:gcp-streaming-subscriptions]

### 2.2 Google Cloud Dataflow — Stream processing

Dataflow is a fully managed distributed processing service that executes Apache Beam pipelines.

It is responsible for implementing the business logic of the pipeline.

| Responsibility        | Example                                  |
| --------------------- | ---------------------------------------- |
| Parsing               | Deserialize JSON, Avro or Protobuf       |
| Validation            | Verify mandatory fields and data types   |
| Transformation        | Normalize currencies and timestamps      |
| Deduplication         | Remove repeated business events          |
| Enrichment            | Add customer or product information      |
| Event-time processing | Process based on actual event occurrence |
| Windowing             | Calculate sales every five minutes       |
| Stateful processing   | Track the latest order sequence          |
| Error handling        | Route malformed events to quarantine     |
| Autoscaling           | Adjust workers according to workload     |
| Sink integration      | Write processed events to BigQuery       |

Dataflow manages distributed execution, worker coordination, checkpointing, retries and processing state.

Apache Beam defines the processing logic, while Dataflow provides the managed execution environment.

A conceptual pipeline looks like:

[data-warehouse-diagram:gcp-streaming-pipeline]

### 2.3 Google BigQuery — Analytical storage and serving

BigQuery is a serverless analytical data warehouse responsible for storing and querying processed data.

I would typically create three logical data layers.

| Layer      | Example table          | Purpose                                  |
| ---------- | ---------------------- | ---------------------------------------- |
| Raw        | `raw.order_events`     | Original events, auditing and replay     |
| Curated    | `curated.orders`       | Validated, deduplicated business records |
| Aggregated | `analytics.sales_5min` | Precomputed metrics for dashboards       |

For streaming ingestion, use the BigQuery Storage Write API rather than one SQL INSERT per event. The repaired sink example appends to raw.order_events, whose approved precreated schema matches the normalized warehouse-row contract; a coordinated reconciliation writer maintains curated.order_events. Do not simultaneously append directly and MERGE into a target while assuming the MERGE enforces uniqueness against independent append writers. The raw branch precedes downstream business deduplication and window dropping. A source configured with id_label can already discard matching business IDs before that branch: enforce immutable ID/payload correspondence at the trusted publisher. If preserving every distinct publication or detecting publisher identity conflicts is required, use a separately designed capture subscription without business-ID deduplication, or omit id_label and validate/archive before application deduplication.

[data-warehouse-diagram:gcp-streaming-raw-split]

BigQuery responsibilities include storing analytical data, partition pruning, clustering, executing distributed SQL, enforcing analytical access policies and serving BI workloads.

It should not be treated as a traditional transactional OLTP database.

## 3. How would you handle duplicate events?

Duplicates can originate at multiple stages of a distributed streaming pipeline. Enabling exactly-once processing in one component does not automatically eliminate every type of duplicate.

### 3.1 Where can duplicates originate?

| Source            | Reason                                          |
| ----------------- | ----------------------------------------------- |
| Producer          | Retries after a network timeout                 |
| Pub/Sub           | Message redelivery after acknowledgment failure |
| Dataflow          | Worker failure and task retry                   |
| BigQuery          | Retried writes using at-least-once semantics    |
| Historical replay | Previously processed events are reintroduced    |
| Source system     | Duplicate business transactions or CDC records  |

Consider a producer publishing an order event. Pub/Sub successfully receives it, but the acknowledgment does not reach the producer. The producer retries, resulting in two independently published messages representing the same business event.

Both messages have different Pub/Sub message IDs but the same business event ID.

[data-warehouse-diagram:gcp-streaming-duplicates]

### 3.2 Producer-level deduplication

Every event should have a globally unique and stable event identifier.

```json
{
  "event_id": "ORDER-10001-CREATED-V1",
  "order_id": "ORDER-10001",
  "event_type": "ORDER_CREATED",
  "sequence_number": 1
}
```

The producer must reuse the same `event_id` when retrying the publication.

Incorrect implementation:

```python
# Anti-example; publish returns whether confirmation was observed.
import uuid
while not success:
    event_id = str(uuid.uuid4())  # A new identity on every retry is wrong.
    success = publish(event_id, payload)
```

Correct implementation:

```python
# Conceptual retry loop: the identity comes from the durable outbox record.
event_id = persisted_event_id
while not success:
    success = publish(event_id, payload)
```

In production, the event ID should also survive application restarts. For database-driven applications, I would consider implementing the **transactional outbox pattern**, where the business transaction and its corresponding event are persisted in the same database transaction.

An independent publisher or CDC connector then publishes the outbox records.

[data-warehouse-diagram:gcp-streaming-outbox]

### 3.3 Pub/Sub and Dataflow source-level deduplication

Pub/Sub uses at-least-once delivery by default. Dataflow's default exactly-once streaming mode can deduplicate redelivered Pub/Sub messages using their message IDs.

However, separately published duplicates have different message IDs.

To handle those duplicates, configure the Pub/Sub connector to use a custom message attribute.

**Producer:**

```python
import json

# parse_event_time is defined in the timestamp-validation example below.
event = {**event, "event_time": parse_event_time(event["event_time"]).isoformat().replace("+00:00", "Z")}
future = publisher.publish(
    topic_path,
    json.dumps(event, allow_nan=False).encode("utf-8"),
    event_id=event["event_id"],
    event_time=event["event_time"],
)
future.result(timeout=30)
```

**Dataflow consumer:**

```python
import apache_beam as beam
from apache_beam.io.gcp.pubsub import ReadFromPubSub

messages = (
    pipeline
    | "Read Events" >> ReadFromPubSub(
        subscription=subscription_path,
        with_attributes=True,
        id_label="event_id",
        timestamp_attribute="event_time",
    )
)
```

This producer fragment validates the timestamp using parse_event_time defined later, then observes the publish future. It is a single-event illustration; high-throughput publishers need bounded asynchronous batching and completion handling instead of synchronously waiting once per event. The source attributes must be validated before publish and agree with the payload: malformed timestamp attributes can fail in the connector before the ParseEvent side output is reachable. Dataflow can identify messages carrying the same event_id attribute.

An important limitation is that Google documents a ten-minute publication interval for this attribute-based deduplication. It is not a permanent business-level uniqueness mechanism.

[data-warehouse-diagram:gcp-streaming-dedup-horizons]

### 3.4 Stateful deduplication in Apache Beam

For a longer deduplication horizon, I would implement stateful processing.

The basic algorithm is to key each event by `event_id`, check whether that key already exists in processing state, discard it if present, otherwise emit the event and retain its identifier until the configured state expiry.

For example:

```python
from apache_beam.transforms.deduplicate import DeduplicatePerKey

unique_events = (
    parsed_events
    | "Key By Event ID" >> beam.Map(lambda event: (event["event_id"], event))
    | "Deduplicate Events" >> DeduplicatePerKey(processing_time_duration=3600)
    | "Remove Key" >> beam.Values()
)
```

This provides a bounded, one-hour processing-time deduplication horizon. Apache Beam also supports event-time-based deduplication durations.

The example assumes the source global window and runs bounded ID deduplication before assigning analytical windows. DeduplicatePerKey is window-scoped and does not guarantee output order. Same-ID conflicting payload detection and raw retention must precede application stages that discard deliveries; the source-level id_label path additionally depends on the trusted publisher/capture prerequisite above.

#### State storage considerations

At 100,000 unique events per second:

**One hundred thousand unique IDs/sec × 3,600 seconds = 360 million IDs.**

A one-hour deduplication horizon could require retaining approximately 360 million identifiers.

[data-warehouse-diagram:gcp-streaming-dedup-state]

At one hundred thousand unique events/sec, ten minutes covers sixty million identifiers, one hour 360 million, six hours 2.16 billion and twenty-four hours 8.64 billion.

Assumes 100,000 unique events/sec. Actual storage includes keys, timers, serialization and state-management overhead.

Longer deduplication periods increase state storage, processing overhead and recovery costs.

I would determine the retention period based on the observed retry distribution, business criticality, replay frequency and acceptable reconciliation delay.

### 3.5 BigQuery sink-level deduplication

I would configure the BigQuery connector to use exactly-once Storage Write API semantics for business-critical data.

```python
from apache_beam.io.gcp.bigquery import WriteToBigQuery

# sink_ready_events and table_schema follow the approved normalized row/type contract.
write_result = (
    sink_ready_events
    | "Write Raw Events" >> WriteToBigQuery(
        table="my-project:raw.order_events",
        schema=table_schema,
        method=WriteToBigQuery.Method.STORAGE_WRITE_API,
        use_at_least_once=False,
        triggering_frequency=5,
        write_disposition="WRITE_APPEND",
        create_disposition="CREATE_NEVER",
    )
)
failed_rows = write_result.failed_rows_with_errors
```

The sink fragment requires sink_ready_events projected to exactly the approved table_schema, with compatible Beam/BigQuery timestamp and integer types; this normalization/metadata stage is not shown as a deployable implementation. It must preserve actual available Pub/Sub publish time, assign processing/pre-write timestamps under their real meanings and retain unknown values rather than inventing visibility time. The connector handles retried-write identity, while triggering_frequency controls batching/commit latency. Connect its supported failed-row outputs to the approved quarantine path and monitor them.

However, this does not eliminate business duplicates submitted as distinct input records.

[data-warehouse-diagram:gcp-streaming-sink]

### 3.6 Warehouse-level deduplication

For historical replays or duplicates that arrive after the streaming state expires, I would use a reconciliation process in BigQuery.

```sql
SELECT *
FROM raw.order_events
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY event_id
    ORDER BY ingestion_time DESC
) = 1;
```

Alternatively, use an incremental `MERGE` into a curated table.

```sql
MERGE curated.order_events AS target
USING (
    SELECT * FROM staging.order_events
    WHERE event_time >= @event_start AND event_time < @event_end
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY event_id ORDER BY ingestion_time DESC
    ) = 1
) AS source
ON target.event_id = source.event_id
AND DATE(target.event_time) = DATE(source.event_time)
AND target.event_time >= @event_start AND target.event_time < @event_end
WHEN NOT MATCHED THEN
    INSERT (event_id, order_id, customer_id, event_type, amount_minor_units, currency, sequence_number, event_time, publish_time, processing_time, ingestion_time, schema_version, pipeline_version)
    VALUES (source.event_id, source.order_id, source.customer_id, source.event_type, source.amount_minor_units, source.currency, source.sequence_number, source.event_time, source.publish_time, source.processing_time, source.ingestion_time, source.schema_version, source.pipeline_version);
```

The revised event reconciliation MERGE uses typed start/end timestamps for one complete validated staged interval, carries the full curated schema and assumes event_id always maps to the same immutable event_time/date. Validate source/target key uniqueness, conflicting payloads, source-cut completeness and writer coordination before publishing. Changing an event timestamp under an existing ID can make a partition-scoped search miss its old row; resolve such corrections explicitly.

Also, BigQuery primary key constraints are not enforced, so declaring a primary key does not automatically prevent duplicate records.

[data-warehouse-diagram:gcp-streaming-warehouse]

### 3.7 At-least-once vs exactly-once architecture

| Feature                      | At-least-once                     | Exactly-once                           |
| ---------------------------- | --------------------------------- | -------------------------------------- |
| Duplicate processing results | Possible                          | Suppressed within supported guarantees |
| Processing overhead          | Lower                             | Higher                                 |
| Latency                      | Generally lower                   | Potentially higher                     |
| State and coordination       | Less                              | More                                   |
| Clickstream logging          | Suitable                          | Optional                               |
| Financial aggregations       | Requires additional deduplication | Preferred                              |
| Storage Write API            | Default-stream semantics          | Offset-based connector semantics       |

Dataflow supports both modes, with exactly-once as the default. At-least-once mode can be appropriate when downstream processing is inherently idempotent.

**Exactly-once processing does not mean that a **`DoFn`** executes physically only once.** Worker retries can execute user code multiple times. External side effects, such as sending payments or calling REST APIs, must independently support idempotency.

## 4. How would you handle late-arriving and out-of-order records?

Late-arriving records and out-of-order records are related but distinct problems.

### 4.1 Event time vs processing time vs ingestion time

| Timestamp       | Meaning                                       | Example  |
| --------------- | --------------------------------------------- | -------- |
| Event time      | When the business event occurred              | 10:00:00 |
| Publish time    | When Pub/Sub received it                      | 10:00:15 |
| Processing time | When Dataflow processed it                    | 10:00:20 |
| Ingestion time  | Time recorded during the warehouse write path | 10:00:23 |
| Visibility time | When the row became queryable                 | 10:00:25 |

A mobile device might generate an event at 10:00 AM but remain offline until 10:20 AM.

Processing that event according to its arrival time would incorrectly attribute it to the 10:20 AM business window.

Therefore, business aggregations should normally use **event time**.

[data-warehouse-diagram:gcp-streaming-event-time]

### 4.2 Understanding out-of-order events

Consider the following events for the same order.

| Arrival order | Event           | Event time | Sequence |
| ------------- | --------------- | ---------- | -------- |
| 1             | Order created   | 10:00      | 1        |
| 2             | Order shipped   | 10:10      | 3        |
| 3             | Order paid      | 10:05      | 2        |
| 4             | Order delivered | 10:30      | 4        |

The order-paid event arrives after the order-shipped event.

If the pipeline blindly updates the latest order state based on arrival order, the order could incorrectly move from `SHIPPED` back to `PAID`.

### 4.3 Use sequence numbers or source versions

For state-oriented use cases, I would maintain a monotonically increasing version per business entity.

```python
if incoming_event.sequence_number > current_version:
    update_current_state(incoming_event)
else:
    preserve_history_without_overwriting_current_state(incoming_event)
```

For CDC pipelines, this version could be derived from the source transaction log position, LSN, binlog position or another source-provided ordering mechanism.

For a BigQuery current-state table:

```sql
MERGE curated.orders AS target

USING (
    SELECT *
    FROM staging.orders
    QUALIFY ROW_NUMBER() OVER (
        PARTITION BY order_id
        ORDER BY sequence_number DESC, event_time DESC, event_id DESC
    ) = 1
) AS source

ON target.order_id = source.order_id

WHEN MATCHED
    AND source.sequence_number > target.sequence_number
THEN UPDATE SET
    status = source.status,
    sequence_number = source.sequence_number,
    updated_at = source.event_time

WHEN NOT MATCHED THEN
    INSERT (
        order_id,
        status,
        sequence_number,
        updated_at
    )
    VALUES (
        source.order_id,
        source.status,
        source.sequence_number,
        source.event_time
    );
```

This simplified status projection assumes validated non-null source/target versions, full authoritative after-images and unique order keys. Same-version contradictory states need investigation; ingestion/event-ID tie-breakers are deterministic selection only after that validation. It is not a hard-delete or tombstone protocol. Partial changes and dependent operations require buffering, recovery or application-specific reconstruction.

### 4.4 Would Pub/Sub message ordering solve this?

Pub/Sub supports ordering keys.

For example:

```python
# Optional ordering illustration; not the recommended Dataflow ingestion configuration.
# publisher must have ordering enabled and satisfy the Pub/Sub publishing requirements.
publisher.publish(topic_path, payload, ordering_key=order_id)
```

When message ordering is enabled and its publishing requirements are satisfied, Pub/Sub can deliver messages in publish order for an ordering key.

However, there are several limitations:

- Publish order is not necessarily business event order.
- Different ordering keys have no global ordering guarantee.
- Parallel processing in Dataflow can change downstream processing order.
- High-volume ordering keys can reduce parallelism.
- Redelivery may affect later messages associated with the same key.

For these reasons, Google recommends against enabling Pub/Sub message ordering for Dataflow pipelines in typical cases.

I would instead rely on event timestamps, sequence numbers, keyed state and idempotent warehouse updates.

[data-warehouse-diagram:gcp-streaming-ordering]

### 4.5 Watermarks

A watermark represents the processing system's estimate of event-time progress.

If the watermark reaches 10:05 AM, Dataflow expects that most events with timestamps before 10:05 AM have already arrived and progressed through the relevant stage.

It does not guarantee that no older event will arrive.

Events arriving behind the watermark are late relative to the stage's event-time progress.

Watermarks allow a streaming engine to make progress without waiting indefinitely for every possible event.

[data-warehouse-diagram:gcp-streaming-watermark]

### 4.6 Allowed lateness

Allowed lateness specifies how long a window remains eligible for corrections after its event-time end, as measured by the watermark.

Suppose we configure:

- Window: 10:00–10:05.
- Allowed lateness: 30 minutes.
- Window expiration: when the relevant input watermark passes 10:35.

| Incoming event time | Watermark at arrival | Behavior                                |
| ------------------- | -------------------- | --------------------------------------- |
| 10:02               | 10:03                | Normal processing                       |
| 10:03               | 10:07                | Late but accepted                       |
| 10:04               | 10:25                | Late but accepted                       |
| 10:01               | 10:40                | Window expired; no normal window update |

The final event should be recovered through reconciliation rather than assumed to be available to the expired aggregation.

A particularly important distinction is that allowed lateness is not simply calculated using the machine's current wall-clock time. It depends on watermark progress and window boundaries.

[data-warehouse-diagram:gcp-streaming-lateness]

### 4.7 Handling extremely late records

I would implement two independent paths.

The raw event path must branch before the windowed aggregation that can discard expired records. Ideally, the independent archive subscription also preserves events before any Dataflow deduplication.

An hourly or daily reconciliation job can identify affected event-time partitions, recompute aggregates and update the warehouse.

A late but valid event is not necessarily an invalid event, so I would not automatically send it to a malformed-record dead-letter queue.

[data-warehouse-diagram:gcp-streaming-late-path]

## 5. How would you implement event-time processing?

Apache Beam provides four fundamental mechanisms for event-time processing:

| Mechanism       | Responsibility                            |
| --------------- | ----------------------------------------- |
| Event timestamp | Determines when the event occurred        |
| Window          | Determines which events belong together   |
| Watermark       | Estimates event-time progress             |
| Trigger         | Determines when results should be emitted |

### 5.1 Extract event timestamps

The preferred approach is to publish the event timestamp as a Pub/Sub message attribute and configure the source connector to recognize it.

```python
ReadFromPubSub(
    subscription=subscription_path,
    timestamp_attribute="event_time",
    id_label="event_id",
    with_attributes=True,
)
```

This also enables Dataflow to account for those event timestamps when estimating source watermarks.

If the timestamp is only available inside the payload, omit timestamp_attribute in the alternative source, configure ParseEvent(require_timestamp_attribute=False), and assign validated payload timestamps after global-window deduplication. Feed timestamped_events into the aggregation instead of unique_events. This is an alternative to the attribute-based path, not another required timestamp reassignment on that path.

```python
from datetime import datetime, timedelta, timezone
from apache_beam.transforms.window import TimestampedValue

def parse_event_time(value, now=None):
    if not isinstance(value, str) or "T" not in value:
        raise ValueError("Expected an explicit timezone-aware event timestamp")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("Event timestamp must include a timezone")
    parsed = parsed.astimezone(timezone.utc)
    now = now or datetime.now(timezone.utc)
    if parsed > now + timedelta(minutes=5):
        raise ValueError("Event timestamp exceeds the approved future-clock allowance")
    return parsed

def assign_event_time(event):
    return TimestampedValue(event, parse_event_time(event["event_time"]).timestamp())
```

```python
timestamped_events = (
    unique_events
    | "Assign Event Time" >> beam.Map(assign_event_time)
)
```

Where possible, I prefer the connector-level approach because the source has better visibility into the timestamps of messages still waiting in Pub/Sub.

The repaired helper requires an explicit timezone, normalizes to UTC and illustrates a five-minute future-clock allowance. That threshold is a pipeline policy to calibrate, not a service guarantee. The parser uses the same validation and checks payload/attribute agreement. An invalid connector-level timestamp still needs an upstream/source-error recovery path; a downstream DoFn cannot catch a failure before it receives the message.

### 5.2 Choose the correct windowing strategy

[data-warehouse-diagram:gcp-streaming-windows]

**Fixed or tumbling windows**

Sales every five minutes. Each event belongs to one window.

**Sliding windows**

Calculate a five-minute moving average every minute. Events can belong to multiple windows.

**Session windows**

Group user activity until a configured period of inactivity occurs.

| Window type | Use case                                            |
| ----------- | --------------------------------------------------- |
| Fixed       | Revenue per minute, hourly transaction counts       |
| Sliding     | Moving averages, fraud detection                    |
| Session     | Customer browsing sessions                          |
| Global      | Continuous keyed state or custom-trigger processing |

### 5.3 Configure triggers

A trigger determines when an intermediate or completed aggregation is emitted.

There are three common trigger categories.

**Early trigger:** Emit preliminary results before the watermark reaches the window end.

**On-time trigger:** Emit results when the watermark reaches the window end.

**Late trigger:** Emit updated results when additional eligible late events arrive.

For a real-time dashboard with a 60-second SLA, waiting until a five-minute window closes would be inappropriate. Early triggers allow the dashboard to display preliminary results while the window is still open.

[data-warehouse-diagram:gcp-streaming-triggers]

### 5.4 Apache Beam implementation

Suppose we want to calculate sales every five minutes, emit preliminary results every ten seconds when there is data, and accept corrections for 30 minutes.

```python
import apache_beam as beam
from apache_beam.transforms.window import FixedWindows
from apache_beam.transforms.trigger import (
    AfterWatermark, AfterProcessingTime, AfterCount, AccumulationMode,
)

class FormatSalesPane(beam.DoFn):
    def __init__(self, generation_id):
        if not isinstance(generation_id, str) or not generation_id.strip():
            raise ValueError("Persist an explicit generation identity")
        self.generation_id = generation_id

    def process(self, element, window=beam.DoFn.WindowParam, pane_info=beam.DoFn.PaneInfoParam):
        currency, total_minor_units = element
        if type(total_minor_units) is not int or not -(2**63) <= total_minor_units < 2**63:
            raise ValueError("Aggregate is outside the signed INT64 money contract")
        yield {
            "window_start": window.start.to_rfc3339(),
            "window_end": window.end.to_rfc3339(),
            "currency": currency,
            "total_minor_units": total_minor_units,
            "revision": pane_info.index,
            "generation_id": self.generation_id,
        }

# Preferred attribute-based source path; use timestamped_events for the payload-only alternative.
aggregation_events = unique_events
sales_aggregates = (
    aggregation_events
    | "Select Payment Events" >> beam.Filter(lambda e: e["event_type"] == "PAYMENT_COMPLETED")
    | "Five Minute Windows" >> beam.WindowInto(
        FixedWindows(300),
        trigger=AfterWatermark(early=AfterProcessingTime(10), late=AfterCount(1)),
        allowed_lateness=1800,
        accumulation_mode=AccumulationMode.ACCUMULATING,
    )
    | "Key By Currency" >> beam.Map(lambda e: (e["currency"], e["amount_minor_units"]))
    | "Sum Payment Contributions" >> beam.CombinePerKey(sum)
    | "Emit Pane Rows" >> beam.ParDo(FormatSalesPane(pipeline_generation))
)
```

The repaired snippet completes CombinePerKey(sum) and formats each pane with window boundaries, currency, minor-unit total, pane index and generation_id. It assumes timestamped validated events, checks signed INT64 output range and does not silently truncate fractional/boolean amounts. For currency-aware money, use approved minor-unit scales. Sink normalization must convert the emitted timestamp representation to the selected connector schema types.

The trigger and window configuration follows Apache Beam's event-time processing model.

### 5.5 Accumulating vs discarding mode

Consider a five-minute sales window with the following events.

| Event            | Amount |
| ---------------- | ------ |
| A                | ₹100   |
| B                | ₹200   |
| C                | ₹300   |
| D — late arrival | ₹150   |

The trigger emits three results.

**Accumulating mode**

Early

**₹300**

On-time

**₹600**

Late correction

**₹750**

Each output contains the cumulative total.

**Discarding mode**

Early

**₹300**

On-time

**₹300**

Late correction

**₹150**

Each output contains only newly accumulated data.

With accumulating mode, the latest value is ₹750.

With discarding mode, the sum of the three outputs is ₹750.

[data-warehouse-diagram:gcp-streaming-panes]

### 5.6 How would you store windowed aggregations in BigQuery?

Each trigger firing can produce another row for the same logical window.

```text
window_start | window_end | currency | total_minor_units | revision | generation_id
10:00        | 10:05      | INR      | 30000             | 0        | live-v1
10:00        | 10:05      | INR      | 60000             | 1        | live-v1
10:00        | 10:05      | INR      | 75000             | 2        | live-v1
```

For accumulating mode, the following query would be incorrect:

```sql
-- Anti-example: summing accumulating revisions double-counts the same window.
SELECT SUM(total_minor_units) / 100 AS incorrectly_summed_inr
FROM analytics.sales_5min
WHERE currency = 'INR' AND generation_id = @authoritative_generation_id
  AND window_start >= @report_start AND window_start < @report_end;
```

The anti-example sums 30,000 + 60,000 + 75,000 paise and displays ₹1,650, instead of the latest ₹750. The pane table now labels its stored unit explicitly.

Instead, expose the latest revision of every logical window.

```sql
SELECT window_start, window_end, currency, total_minor_units
FROM analytics.sales_5min
WHERE generation_id = @authoritative_generation_id
  AND window_start >= @report_start AND window_start < @report_end
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY window_start, window_end, currency
    ORDER BY revision DESC
) = 1;
```

The revised serving query binds one approved authoritative generation and report interval, then selects the latest pane index within each window/currency. Only promote that generation after coverage and same-key/revision payload checks pass. A partial replay needs a governed per-window authority mapping or targeted serving-table replacement rather than replacing an entire reporting interval with an incomplete generation. Pane indices do not establish order across independent jobs or state resets.

For large dashboards, another option is periodically merging the latest pane into a serving table.

This illustrates why exactly-once delivery alone is insufficient: multiple window revisions are legitimate output records, not duplicates.

[data-warehouse-diagram:gcp-streaming-revisions]

## 6. How would you manage streaming backpressure?

Backpressure occurs when incoming events are generated faster than the pipeline can process or write them.

For example:

| Component           | Throughput         |
| ------------------- | ------------------ |
| Producer            | 300,000 events/sec |
| Pub/Sub ingestion   | 300,000 events/sec |
| Dataflow processing | 220,000 events/sec |
| BigQuery writing    | 200,000 events/sec |

The effective pipeline throughput is limited by its slowest component.

In this case, the backlog grows by approximately 100,000 events every second.

### 6.1 How does backpressure propagate?

When BigQuery cannot accept writes at the required rate, Dataflow may accumulate pending sink operations and durable internal work. Eventually, the slowdown can affect the rate at which Pub/Sub messages are consumed and acknowledged.

Pub/Sub provides a durable buffer during temporary overload, but that buffer is subject to message retention limits.

### 6.2 Backlog growth and recovery calculations

The basic formula is:

**Backlog growth = incoming rate − end-to-end processing rate.**

Recovery time after a traffic spike is:

**Recovery time = backlog / (sustained capacity − ongoing input), only when capacity exceeds input.**

[data-warehouse-diagram:gcp-streaming-backlog]

A ten-minute spike at three hundred thousand incoming events/sec against two hundred thousand processing capacity accumulates sixty million events, or sixty decimal GB at one KB each. At one hundred thousand ongoing input, the same capacity clears the backlog in another ten minutes.

Assumes constant processing capacity, constant rates during each phase and no initial backlog.

With the default values above, a ten-minute traffic spike produces 60 million unprocessed events. After traffic returns to 100,000 events/sec, a pipeline processing 200,000 events/sec requires another ten minutes to recover.

This demonstrates why the system should be sized not only to handle normal traffic but also to recover from accumulated backlogs.

### 6.3 Enable Dataflow horizontal autoscaling

Dataflow can dynamically increase or decrease worker capacity based on workload characteristics.

Example configuration:

```python
from apache_beam.options.pipeline_options import PipelineOptions

pipeline_options = PipelineOptions([
    "--runner=DataflowRunner", "--project=my-project", "--region=asia-south1",
    "--streaming", "--enable_streaming_engine",
    "--autoscaling_algorithm=THROUGHPUT_BASED",
    "--num_workers=20", "--max_num_workers=100",
    "--worker_machine_type=n2-standard-8",
    "--temp_location=gs://my-bucket/temp",
    "--staging_location=gs://my-bucket/staging",
])
```

These worker counts are illustrative, not a verified capacity recommendation.

Streaming Engine offloads significant streaming state and shuffle responsibilities from worker VMs to the managed service, which can improve scaling and reduce worker resource pressure.

Autoscaling has limitations. Adding workers does not necessarily solve a single hot key, external database throttling, BigQuery quotas, insufficient source parallelism or fundamentally inefficient code.

[data-warehouse-diagram:gcp-streaming-autoscale]

### 6.4 Optimize expensive transformations

A common performance problem is performing an external database lookup for every incoming event.

```python
# Expensive anti-pattern: external query for every event.
def enrich_event(event):
    customer = database.query(event["customer_id"])
    return {**event, **customer}
```

At 100,000 events/sec, this generates 100,000 database requests per second.

Better alternatives include:

| Technique                 | Suitable scenario                       |
| ------------------------- | --------------------------------------- |
| Beam side inputs          | Small reference datasets                |
| In-memory caching         | Repeated lookups                        |
| Batched lookups           | External services supporting batch APIs |
| Bigtable or Redis         | Large, low-latency lookup datasets      |
| CDC-driven reference data | Frequently changing dimension data      |
| BigQuery enrichment       | Enrichment that can be deferred         |

Avoid creating a new database connection for every event. Initialize reusable clients where appropriate, configure bounded concurrency and implement timeout and retry policies.

[data-warehouse-diagram:gcp-streaming-enrichment]

### 6.5 Handle hot keys and data skew

Suppose 60% of transactions use INR and the aggregation is keyed by currency.

[data-warehouse-diagram:gcp-streaming-fanout-distribution]

The hypothetical distribution is INR sixty percent, USD twenty, EUR ten, GBP seven and other three percent.

A disproportionate amount of data is associated with one logical key.

Adding workers may not solve the problem if that key requires serialized stateful processing.

For associative aggregations, use hot-key fanout.

```python
aggregates = (
    keyed_events
    | beam.CombinePerKey(sum).with_hot_key_fanout(20)
)
```

Conceptually, the aggregation becomes:

[data-warehouse-diagram:gcp-streaming-fanout]

This distributes partial aggregation across multiple workers before producing the final result.

For non-associative, sequence-sensitive operations, arbitrary key sharding may break correctness. Those operations require a more careful state and ordering design.

### 6.6 Optimize BigQuery ingestion throughput

I would use the Storage Write API and configure the appropriate write mode, batching behavior and stream parallelism.

Important considerations include:

- Avoid one write request per event.
- Reuse write connections.
- Use parallel write streams or connector-managed sharding.
- Tune the commit frequency against the freshness SLA.
- Monitor throughput and connection quotas.
- Retry transient errors with exponential backoff.
- Route permanent schema or validation errors to quarantine.
- Avoid excessive dynamic destination tables.

Google recommends investigating both worker capacity and BigQuery write quotas when Pub/Sub-to-BigQuery pipelines develop persistent backlogs.

### 6.7 Separate independent workloads

Suppose one Dataflow pipeline performs raw ingestion, customer enrichment, fraud detection and dashboard aggregation.

A slow enrichment service could affect the freshness of the other outputs.

For critical workloads, I would consider separating them into independent pipelines with separate Pub/Sub subscriptions.

The trade-off is higher infrastructure cost and additional operational complexity in exchange for stronger workload isolation.

[data-warehouse-diagram:gcp-streaming-isolation]

## 7. How would you monitor end-to-end data freshness?

Monitoring only Dataflow CPU utilization or Pub/Sub message counts is insufficient.

The actual business question is:

**How much time passes between an event occurring in the source system and that event becoming available to the business user?**

### 7.1 Define an end-to-end latency budget

Suppose the freshness SLA is 60 seconds.

[data-warehouse-diagram:gcp-streaming-budget]

The sixty-second budget allocates five seconds source-to-publish, ten waiting, fifteen processing, fifteen writing/visibility, five dashboard refresh and ten margin.

These are engineering targets, not guaranteed service latencies.

### 7.2 Monitor Pub/Sub metrics

| Metric                                              | What it indicates                        |
| --------------------------------------------------- | ---------------------------------------- |
| `subscription/num_unacked_messages_by_region`       | Number of outstanding messages           |
| `subscription/oldest_unacked_message_age_by_region` | Age of the oldest unacknowledged message |
| Publish throughput                                  | Incoming workload                        |
| Acknowledgment throughput                           | Consumption progress                     |
| Delivery latency                                    | Source-to-consumer delays                |
| Publish errors                                      | Producer-side failures                   |
| Quota utilization                                   | Potential throttling                     |

The oldest unacknowledged message age is particularly useful.

A large backlog might be normal for a high-throughput system if it drains quickly. However, a continuously increasing oldest message age indicates that some data is not progressing at the expected rate.

### 7.3 Monitor Dataflow metrics

| Metric               | Purpose                                            |
| -------------------- | -------------------------------------------------- |
| Data freshness       | Event-time processing delay                        |
| System lag           | Time data spends awaiting or undergoing processing |
| Per-stage system lag | Identify slow stages                               |
| Backlog seconds      | Estimate remaining processing work                 |
| Elements/sec         | Processing throughput                              |
| Bytes/sec            | Data throughput                                    |
| Worker CPU           | Compute saturation                                 |
| Worker memory        | Memory pressure                                    |
| Worker count         | Autoscaling behavior                               |
| Watermark age        | Event-time progress                                |
| Bottleneck detection | Identify constrained stages                        |
| Error count          | Processing failures                                |
| Custom counters      | Business-specific quality checks                   |

#### Data freshness vs system lag

These two metrics must not be confused.

Suppose an event occurred at 9:00 AM, was published at 10:00 AM and processed at 10:00:05 AM.

| Metric                 | Illustrative delay   |
| ---------------------- | -------------------- |
| Event-time freshness   | 60 minutes 5 seconds |
| Time after publication | 5 seconds            |

[data-warehouse-diagram:gcp-streaming-freshness]

The pipeline is processing quickly, but the source generated or delivered an old event.

Dataflow's freshness and watermark metrics can reveal event-time delays, while system latency helps identify work waiting inside the processing system.

### 7.4 Monitor BigQuery ingestion

I would monitor Storage Write API request errors, write throughput, quota usage, throttling, failed row counts, schema incompatibilities and whether new data is actually queryable.

I would also compare the rate of successful warehouse writes against the Dataflow output rate.

A pipeline reporting successful transformation does not necessarily mean the expected rows are already visible to downstream consumers.

### 7.5 Maintain operational timestamps

Each warehouse record should contain useful metadata.

```json
{
  "event_id": "EVT-10001",
  "event_time": "2026-12-13T07:30:00Z",
  "publish_time": "2026-12-13T07:30:02Z",
  "processing_time": "2026-12-13T07:30:07Z",
  "ingestion_time": "2026-12-13T07:30:10Z",
  "pipeline_version": "v1.4.0",
  "schema_version": 2
}
```

These timestamps help isolate delays.

```sql
SELECT
    TIMESTAMP_DIFF(
        publish_time,
        event_time,
        SECOND
    ) AS source_delay,

    TIMESTAMP_DIFF(
        processing_time,
        publish_time,
        SECOND
    ) AS processing_path_delay,

    TIMESTAMP_DIFF(
        ingestion_time,
        processing_time,
        SECOND
    ) AS write_path_delay

FROM curated.order_events;
```

A timestamp assigned by Dataflow immediately before writing is not proof of the time when the record became queryable. Actual visibility needs to be measured separately.

### 7.6 Measure freshness percentiles

The following query calculates a useful ingestion-path latency proxy.

```sql
WITH latency AS (
    SELECT TIMESTAMP_DIFF(ingestion_time, event_time, MILLISECOND) / 1000.0 AS latency_seconds
    FROM curated.order_events
    WHERE event_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 15 MINUTE)
)
SELECT
    COUNT(*) AS observed_recent_event_rows,
    COUNTIF(latency_seconds IS NULL) AS unknown_latency_rows,
    COUNTIF(latency_seconds < 0) AS clock_invalid_rows,
    COUNTIF(latency_seconds >= 0) AS valid_latency_rows,
    AVG(IF(latency_seconds >= 0, latency_seconds, NULL)) AS average_latency,
    APPROX_QUANTILES(IF(latency_seconds >= 0, latency_seconds, NULL), 100)[OFFSET(50)] AS p50_latency,
    APPROX_QUANTILES(IF(latency_seconds >= 0, latency_seconds, NULL), 100)[OFFSET(95)] AS p95_latency,
    APPROX_QUANTILES(IF(latency_seconds >= 0, latency_seconds, NULL), 100)[OFFSET(99)] AS p99_latency,
    MAX(IF(latency_seconds >= 0, latency_seconds, NULL)) AS max_latency,
    100 * SAFE_DIVIDE(COUNTIF(latency_seconds >= 0 AND latency_seconds < 60),
                      COUNTIF(latency_seconds >= 0)) AS observed_proxy_compliance_percentage
FROM latency;
```

[data-warehouse-diagram:gcp-streaming-percentiles]

The supplied hypothetical cohort has P50 eight seconds, P95 twenty-four, P99 eighty-five and 98.6% compliance against a sixty-second target. No numeric time-series samples were supplied.

The median is healthy, but tail latency exceeds the 60-second target.

The revised metric uses millisecond precision and a strict under-sixty-second condition for valid nonnegative latencies, exposing unknown and clock-invalid observations. Its cohort is known-arrived rows in the last fifteen minutes of event time; it omits missing events and older event-time arrivals. It is a conditional pre-write ingestion proxy, not a complete end-to-end visibility SLA. Monitor late-arrival cohorts separately and include missing expected events through independent probes/reconciliation.

That is why reconciliation and synthetic monitoring are also necessary.

### 7.7 Implement heartbeat or synthetic monitoring

I would implement a synthetic event generator that publishes a uniquely identified monitoring event every 15 seconds.

```json
{
  "event_id": "HEARTBEAT-123456",
  "event_type": "PIPELINE_HEARTBEAT",
  "event_time": "2026-12-13T07:30:00Z"
}
```

The heartbeat should travel through the same critical pipeline stages as normal production events.

An independent monitoring service periodically queries BigQuery for the heartbeat and records when it first becomes visible.

If a heartbeat is not visible within 60 seconds, raise an alert.

This detects problems even when no new business data is arriving or the entire pipeline has stalled.

For dashboard-level freshness, I would also verify the dashboard's serving layer or query endpoint rather than stopping at BigQuery visibility.

[data-warehouse-diagram:gcp-streaming-heartbeat]

### 7.8 Implement automated alerts

Example production alert configuration:

| Alert                        | Illustrative threshold       | Severity |
| ---------------------------- | ---------------------------- | -------- |
| P95 end-to-end latency       | Above 60s for 5 min          | High     |
| P99 end-to-end latency       | Above 120s for 5 min         | High     |
| Pub/Sub oldest unacked age   | Above 60s for 5 min          | Warning  |
| Dataflow system lag          | Above 60s for 5 min          | High     |
| BigQuery write error rate    | Above 1% for 5 min           | High     |
| Heartbeat missing            | Above 120s                   | Critical |
| DLQ rate                     | Above 0.1%                   | Warning  |
| Worker count                 | Maximum capacity for 10 min  | Warning  |
| Pipeline job failure         | Immediately                  | Critical |
| Source/output reconciliation | Unexpected event discrepancy | High     |

Alerts can be implemented using Cloud Monitoring and routed to Slack, PagerDuty, email or another incident-management platform.

The thresholds should be calibrated against normal production behavior, business SLAs and historical incident patterns.

## 8. How would you handle failures and recovery?

### 8.1 Producer failure

If a producer crashes before publishing, a durable transactional outbox can preserve the unpublished event.

If it crashes after publication but before recording success, the publisher retries with the same event ID.

### 8.2 Dataflow worker failure

Dataflow manages worker replacement and recovery of durable processing state.

Uncompleted processing may be retried. In exactly-once mode, Dataflow suppresses duplicate committed processing results within its supported guarantees.

User-written external side effects remain the application's responsibility.

### 8.3 BigQuery becomes unavailable

The pipeline should retry transient errors and allow durable work to accumulate within Dataflow and Pub/Sub.

It is important to understand that Dataflow can acknowledge a Pub/Sub message after successful processing and durable persistence in its first fused stage, rather than waiting for the final BigQuery write.

Therefore, Pub/Sub acknowledgment does not necessarily prove end-to-end delivery to BigQuery.

An independent raw archive, appropriate retention and reconciliation procedures provide additional recovery protection.

[data-warehouse-diagram:gcp-streaming-recovery]

### 8.4 Poison messages and schema failures

A malformed message must not continuously fail the entire pipeline.

Apache Beam supports tagged side outputs.

```python
import base64
import json
import re
from datetime import datetime, timezone

def reject_nonfinite_json(value):
    raise ValueError("Non-finite JSON number: " + value)

class ParseEvent(beam.DoFn):
    def __init__(self, pipeline_version, require_timestamp_attribute=True):
        self.pipeline_version = pipeline_version
        self.require_timestamp_attribute = require_timestamp_attribute

    def process(self, message):
        try:
            event = json.loads(message.data.decode("utf-8"), parse_constant=reject_nonfinite_json)
            if not isinstance(event, dict):
                raise ValueError("Expected an event object")
            for field in ("event_id", "event_type"):
                if not isinstance(event.get(field), str) or not event[field].strip():
                    raise ValueError("Missing or invalid " + field)
            event_time = parse_event_time(event.get("event_time"))
            if message.attributes.get("event_id") != event["event_id"]:
                raise ValueError("Payload and attribute event IDs disagree")
            attribute_time = message.attributes.get("event_time")
            if attribute_time is not None:
                if parse_event_time(attribute_time) != event_time:
                    raise ValueError("Payload and attribute timestamps disagree")
            elif self.require_timestamp_attribute:
                raise ValueError("Missing event-time attribute")
            for field in ("sequence_number", "schema_version", "amount_minor_units"):
                if field in event and (type(event[field]) is not int or not -(2**63) <= event[field] < 2**63):
                    raise ValueError("Expected signed INT64 " + field)
            if event["event_type"] == "PAYMENT_COMPLETED":
                if "amount_minor_units" not in event:
                    raise ValueError("Payment amount is required")
                if not isinstance(event.get("currency"), str) or not re.fullmatch(r"[A-Z]{3}", event["currency"]):
                    raise ValueError("Expected a three-letter currency code")
            event["event_time"] = event_time.isoformat().replace("+00:00", "Z")
            yield event
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError, TypeError, OverflowError) as exc:
            yield beam.pvalue.TaggedOutput("invalid", {
                "raw_payload": message.data.decode("utf-8", errors="replace"),
                "raw_payload_base64": base64.b64encode(message.data).decode("ascii"),
                "error_category": type(exc).__name__,
                "error_message": str(exc),
                "pipeline_version": self.pipeline_version,
                "failure_timestamp": datetime.now(timezone.utc).isoformat(),
                "replay_status": "PENDING",
            })
```

```python
results = (
    messages
    | beam.ParDo(ParseEvent(pipeline_version="v1.4.0"))
          .with_outputs("invalid", main="valid")
)
valid_events = results.valid
invalid_events = results.invalid
```

The revised parser validates object shape, stable identity, aware event time and integer fields, retains exact payload bytes as base64 alongside readable diagnostic text, and records a pipeline version and error category. It catches expected data-validation errors; unexpected programming failures are allowed to fail/retry rather than silently becoming bad-data records. Write invalid events to the approved durable quarantine path and monitor that sink too.

A production quarantine record should include the original payload where permitted, event identifier, error category, pipeline version, failure timestamp and replay status.

Sensitive data should be protected through appropriate access controls, redaction and retention policies.

[data-warehouse-diagram:gcp-streaming-quarantine]

### 8.5 Historical replay

I would retain Pub/Sub messages for an appropriate recovery horizon and archive raw events in Cloud Storage for longer-term recovery.

For example:

| Storage           | Illustrative retention         |
| ----------------- | ------------------------------ |
| Pub/Sub           | 7 days                         |
| Raw Cloud Storage | 90 days                        |
| Raw BigQuery      | 30 days                        |
| Curated BigQuery  | Based on business requirements |

Replaying previously acknowledged Pub/Sub messages requires suitable topic or acknowledged-message retention configuration.

For large replays, I prefer using an independent subscription or batch Dataflow job rather than mixing historical traffic directly into the live subscription.

This avoids overwhelming real-time workloads, expiring event-time windows or delaying watermark progress.

Replayed results must be reconciled with existing records using stable event IDs and deterministic update logic.

[data-warehouse-diagram:gcp-streaming-replay]

## 9. How would you size a high-throughput production pipeline?

Consider the original workload of 100,000 average events/sec and 300,000 peak events/sec, with an average event size of 1 KB.

### 9.1 Capacity estimation

| Metric                  | Average      | Peak          |
| ----------------------- | ------------ | ------------- |
| Events/sec              | 100,000      | 300,000       |
| Data/sec                | 100 MB       | 300 MB        |
| Data/minute             | 6 GB         | 18 GB         |
| Data/hour               | 360 GB       | 1.08 TB       |
| Data/day if sustained   | 8.64 TB      | 25.92 TB      |
| Events/day if sustained | 8.64 billion | 25.92 billion |

These estimates use decimal units and exclude protocol overhead, retries, enrichment, serialization and additional output tables.

[data-warehouse-diagram:gcp-streaming-throughput]

### 9.2 Estimate Dataflow worker requirements

Suppose load testing determines that one worker can sustainably process 5,000 events/sec at full effective capacity.

At a target utilization of 70%:

**Five thousand events/sec per worker × seventy-percent utilization = 3,500 effective events/sec.**

Effective capacity per worker is 3,500 events/sec.

**Average requirement = ceiling(100,000 / 3,500) = twenty-nine workers in the illustrative model.**

**Peak requirement = ceiling(300,000 / 3,500) = eighty-six workers in the illustrative model.**

[data-warehouse-diagram:gcp-streaming-workers]

The hypothetical five-thousand-events/sec worker at seventy percent gives twenty-nine average and eighty-six peak workers; eighty-six workers have 430,000 events/sec nominal capacity before the utilization allowance.

Linear scaling assumption. Actual capacity depends on transforms, state, shuffle, hot keys, external services and sink throughput.

I would determine real worker requirements through load testing rather than treating this theoretical calculation as a guaranteed sizing result.

### 9.3 Design BigQuery tables for efficient queries

Example table:

```sql
CREATE TABLE curated.order_events (
    event_id STRING NOT NULL,
    order_id STRING,
    customer_id STRING,
    event_type STRING,
    amount_minor_units INT64,
    currency STRING,
    sequence_number INT64,
    event_time TIMESTAMP,
    publish_time TIMESTAMP,
    processing_time TIMESTAMP,
    ingestion_time TIMESTAMP,
    schema_version INT64,
    pipeline_version STRING
)

PARTITION BY DATE(event_time)

CLUSTER BY customer_id, order_id, event_type

OPTIONS (
    require_partition_filter = TRUE,
    partition_expiration_days = 365
);
```

For the raw layer, ingestion-time-based organization can make operational recovery and replay easier.

For curated analytical tables, event-time partitioning generally makes business-date queries more efficient.

Clustering columns should be selected based on real query filtering and join patterns.

### 9.4 Manage cost

At this scale, the primary cost drivers are Pub/Sub data delivery, Dataflow workers, Streaming Engine resources, BigQuery streaming ingestion, storage, query processing, archival storage and multiple independent subscriptions.

I would control cost by selecting the appropriate delivery semantics, reducing unnecessary transformations, using bounded state retention, compressing archived data, applying table partition expiration policies and avoiding repeated full-table queries.

I would also evaluate whether every dataset truly requires real-time ingestion. Reference data or low-priority analytical datasets may be better suited to batch processing.

## 10. How would you troubleshoot production incidents?

| Symptom                                 | Likely cause                                           | Investigation or solution                             |
| --------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------- |
| Pub/Sub backlog increasing, CPU high    | Insufficient processing capacity                       | Scale workers or optimize transforms                  |
| Backlog increasing, CPU low             | External I/O or sink bottleneck                        | Examine API latency, quotas and hot keys              |
| Dataflow freshness high, system lag low | Old source timestamps                                  | Investigate source delays and late arrivals           |
| Watermark not advancing                 | Old pending records, timers or stuck processing        | Inspect per-stage watermarks                          |
| BigQuery write errors increasing        | Quotas, invalid schemas or transient failures          | Inspect Storage Write API errors                      |
| Duplicate warehouse records             | Producer retries, replay or write semantics            | Trace event IDs and deduplication configuration       |
| One stage significantly slower          | Data skew or expensive transformation                  | Inspect stage metrics and hot keys                    |
| Missing aggregation records             | Expired windows or trigger configuration               | Review raw events and allowed lateness                |
| Dashboard totals incorrect              | Duplicate events or accumulating panes summed together | Verify aggregation and serving logic                  |
| Autoscaling reaches maximum             | Worker limits or quota restrictions                    | Increase capacity if the bottleneck is parallelizable |
| No output despite healthy job status    | Stalled source or destination                          | Check heartbeat and reconciliation metrics            |

The general troubleshooting order is to locate the slowest stage, distinguish source delay from processing delay, validate sink health, and then determine whether the issue can be resolved by additional resources or requires a design change.

## 11. Complete production architecture

| Architecture concern   | Implementation                                          |
| ---------------------- | ------------------------------------------------------- |
| Event ingestion        | Pub/Sub                                                 |
| Processing engine      | Dataflow with Apache Beam                               |
| Streaming state        | Streaming Engine                                        |
| Delivery semantics     | Exactly-once for critical workloads                     |
| Business deduplication | Stable event IDs and bounded keyed state                |
| Ordering               | Source versions and sequence numbers                    |
| Event-time processing  | Timestamps, windows and watermarks                      |
| Late data              | Allowed lateness and correction triggers                |
| Extremely late data    | Raw archive and batch reconciliation                    |
| Warehouse ingestion    | BigQuery Storage Write API                              |
| Current-state updates  | Version-aware MERGE or equivalent CDC logic             |
| Backpressure           | Autoscaling, batching, buffering and quota management   |
| Error handling         | Tagged outputs and quarantine                           |
| Historical recovery    | Cloud Storage archive and replay                        |
| Monitoring             | Cloud Monitoring and custom metrics                     |
| Freshness verification | Synthetic heartbeat events                              |
| Security               | IAM, least privilege, private networking and encryption |
| Deployment             | Versioned Dataflow templates and CI/CD                  |
| Testing                | Beam TestStream, integration tests and load tests       |

The architecture, traffic volumes, worker counts, lateness policies and alert thresholds are illustrative design decisions. The code snippets demonstrate the implementation approach but have not been deployed or load-tested against an actual GCP project.

[data-warehouse-diagram:gcp-streaming-enterprise]

## 12. Interview-ready answer

If this question is asked in a senior data engineering or system design interview, I would answer:

> I would design the pipeline using Pub/Sub as the durable messaging and buffering layer, Dataflow with Apache Beam as the distributed stream processing layer, and BigQuery as the analytical storage and serving layer.
>
> Producers would publish events containing stable event IDs, event timestamps, schema versions and entity sequence numbers. Dataflow would perform validation, deduplication, enrichment and transformation before writing records through the BigQuery Storage Write API.
>
> To handle duplicates, I would use multiple layers of protection: Dataflow's exactly-once source processing, business event ID deduplication using bounded state, exactly-once sink writes and warehouse-level reconciliation for historical replays.
>
> For late-arriving data, I would use event-time windows, watermarks, early triggers and allowed lateness. Extremely late records would remain available in durable raw storage and be handled through reconciliation. For out-of-order entity updates, I would use source sequence numbers rather than processing order.
>
> To manage backpressure, I would enable Streaming Engine and horizontal autoscaling, optimize expensive transformations, handle hot keys, batch destination writes and monitor service quotas. Pub/Sub would absorb temporary traffic spikes.
>
> For monitoring, I would track Pub/Sub backlog, oldest unacknowledged message age, Dataflow system lag, watermark progression and BigQuery write errors. Most importantly, I would implement synthetic heartbeat events to measure actual end-to-end data visibility against the freshness SLA.
>
> Finally, I would maintain a durable raw event archive, quarantine invalid records, implement controlled replay mechanisms and periodically reconcile streaming output with source data.

**The key principle is that a production streaming pipeline must guarantee not just fast data delivery, but also data correctness, recoverability, observable freshness and predictable behavior during failures.**

### Official documentation

- [Reading from Pub/Sub with Dataflow](https://docs.cloud.google.com/dataflow/docs/concepts/streaming-with-cloud-pubsub)
- [Exactly-once processing in Dataflow](https://docs.cloud.google.com/dataflow/docs/concepts/exactly-once)
- [Apache Beam Programming Guide](https://beam.apache.org/documentation/programming-guide/)
- [Writing from Dataflow to BigQuery](https://docs.cloud.google.com/dataflow/docs/guides/write-to-bigquery)
- [Dataflow streaming performance and troubleshooting](https://docs.cloud.google.com/dataflow/docs/guides/troubleshoot-slow-streaming-jobs)
- [Dataflow monitoring metrics](https://docs.cloud.google.com/dataflow/docs/guides/using-monitoring-intf)
