# Design a data warehouse for a ride-sharing platform like Uber.

Designing a data warehouse for a ride-sharing platform is significantly more complex than designing a traditional transactional data warehouse because the platform generates both high-volume transactional data and extremely high-frequency geospatial events.

The architecture must support:

- Millions of drivers and riders.
- Millions of trips and payments every day.
- Billions of GPS location events.
- Real-time demand and supply analytics.
- Driver utilization and earnings analysis.
- Surge pricing analytics.
- Financial reconciliation and revenue reporting.
- Fraud detection and safety analytics.
- Historical reporting, forecasting, and machine learning.
- Geographically distributed operations and data residency requirements.

I would design a **hybrid streaming, lakehouse, and enterprise data warehouse architecture**, where real-time analytical workloads are separated from historical reporting and financial workloads.

The following is a proposed Uber-like architecture, rather than a description of Uber's actual internal systems.

## 1. Requirements gathering and capacity estimation

Before selecting technologies or designing tables, I would establish the functional and non-functional requirements.

### 1.1 Functional requirements

| Business domain  | Analytical requirements                                  |
| ---------------- | -------------------------------------------------------- |
| Trips            | Requested, completed, cancelled and failed trips         |
| Drivers          | Utilization, earnings, availability and acceptance rates |
| Riders           | Retention, spending, frequency and lifetime value        |
| Payments         | Collections, refunds, commissions and settlements        |
| Locations        | Driver movements, routes and geographical demand         |
| Pricing          | Surge multipliers, discounts and fare analysis           |
| Operations       | Waiting time, pickup ETA and driver availability         |
| Finance          | Recognized revenue, liabilities and reconciliation       |
| Fraud            | Suspicious trips, payments and location anomalies        |
| Machine learning | Demand forecasting, ETA prediction and pricing           |

### 1.2 Non-functional requirements

| Requirement                     | Illustrative target                              |
| ------------------------------- | ------------------------------------------------ |
| Location ingestion              | Over 1 million events/second                     |
| Operational dashboard freshness | 1–10 seconds                                     |
| Warehouse data freshness        | 1–5 minutes                                      |
| Dashboard query latency         | 1–3 seconds for common queries                   |
| Availability                    | 99.99% for critical ingestion services           |
| Scalability                     | Horizontal scaling                               |
| Financial accuracy              | Reconciled, auditable transactions               |
| Historical retention            | Multiple years, depending on data classification |
| Data security                   | Encryption, access control and PII protection    |
| Disaster recovery               | Region-specific RPO and RTO targets              |

### 1.3 Estimate data volume

Assume the following hypothetical operating scale:

| Parameter                      | Assumption      |
| ------------------------------ | --------------- |
| Concurrent active drivers      | 5 million       |
| GPS reporting frequency        | Every 4 seconds |
| Trips per day                  | 20 million      |
| Average GPS event size         | 300 bytes       |
| Trip lifecycle events per trip | 10              |
| Payment events per trip        | 4               |

**GPS event throughput:**

**Five million active drivers / four seconds = 1.25 million observations/second.**

Approximately **1.25 million location events per second**.

**Daily location events**, assuming this load is sustained throughout the day:

**1.25 million × 86,400 seconds = 108 billion observations/day at sustained baseline load.**

**Daily raw location data:**

**108 billion × three hundred bytes = 32.4 decimal TB/day.**

With a peak traffic multiplier of 2–3, the ingestion architecture may need to handle approximately 2.5–3.75 million GPS events per second.

[data-warehouse-diagram:dw-ride-capacity]

The supplied constant-load model gives **108 billion GPS observations/day**, **two hundred million trip lifecycle events/day**, and **eighty million payment events/day**. GPS is approximately **99.7414%** of these three categories. Baseline raw GPS payload is **32.4 decimal TB/day** at **375 MB/second**; the two-to-threefold peak assumption is **2.5–3.75 million observations/second**.

Location events represent more than 99% of these three event categories.

This estimation highlights an important architectural decision: **high-frequency GPS events should not follow the same ingestion, storage, and serving strategy as trips and financial transactions.**

Actual capacity planning would use hourly active-driver distributions, measured event sizes, compression ratios, replication overhead, and regional peak patterns rather than assuming constant traffic.

## 2. High-level system architecture

[data-warehouse-diagram:dw-ride-architecture]

### Technology selection

For an AWS-based implementation, I could select the following stack:

| Layer                      | Technology                           |
| -------------------------- | ------------------------------------ |
| Transactional database     | PostgreSQL, DynamoDB                 |
| Change data capture        | Debezium, transactional outbox       |
| Event ingestion            | Apache Kafka / Amazon MSK            |
| Stateful stream processing | Apache Flink                         |
| Micro-batch processing     | Spark Structured Streaming           |
| Data lake                  | Amazon S3                            |
| Lakehouse table format     | Apache Iceberg                       |
| Metadata catalog           | AWS Glue Catalog                     |
| Historical transformations | Spark on EMR                         |
| Real-time OLAP             | Apache Pinot                         |
| Latest driver location     | Redis or distributed key-value store |
| Enterprise warehouse       | Amazon Redshift                      |
| Lakehouse query engine     | Trino                                |
| Orchestration              | Apache Airflow                       |
| Data visualization         | Tableau, Power BI, QuickSight        |
| Monitoring                 | Prometheus, Grafana, CloudWatch      |

The architecture is not dependent on AWS. Equivalent components could be implemented using GCP, Azure, Snowflake or BigQuery.

The key is to select storage and processing engines according to workload characteristics rather than forcing every workload into a single warehouse.

## 3. How would you model drivers, riders, trips, payments, and locations?

I would use a **dimensional modeling approach with a fact constellation schema**.

A single star schema is insufficient because a ride-sharing platform has multiple business processes operating at different grains:

- Trip booking and execution.
- Driver assignment and availability.
- Payment processing.
- Driver settlements.
- Location tracking.
- Pricing and promotions.

Each business process should have a separate fact table while sharing conformed dimensions.

### 3.1 Logical data model

[data-warehouse-diagram:dw-ride-constellation]

Simplified logical model. Fact tables share business identifiers and conformed dimensions but should not be joined indiscriminately.

### 3.2 Define the grain of every fact table

The most important modeling decision is defining what exactly one row represents.

| Fact table                | Grain                                             |
| ------------------------- | ------------------------------------------------- |
| `fact_trip_request`       | One rider booking request                         |
| `fact_trip`               | One passenger trip                                |
| `fact_driver_assignment`  | One driver assignment attempt for a trip          |
| `fact_trip_event`         | One trip lifecycle event                          |
| `fact_payment`            | One financial payment transaction                 |
| `fact_trip_charge`        | One financial charge or adjustment line           |
| `fact_driver_payout`      | One driver settlement transaction                 |
| `fact_gps_location`       | One GPS observation from a device                 |
| `fact_driver_state`       | One continuous driver state interval              |
| `fact_driver_daily`       | One driver per reporting date and market          |
| `fact_city_demand_minute` | One geographical cell per minute and service type |
| `fact_financial_ledger`   | One accounting journal line                       |

This separation prevents incorrect aggregations caused by mixing different business grains.

For example, one trip could have three driver assignment attempts, two payment attempts, one refund, and 500 GPS observations. Joining all these records directly would multiply the trip fare many times.

[data-warehouse-diagram:dw-ride-grains]

### 3.3 Driver dimension

`dim_driver` stores descriptive information about drivers.

```sql
CREATE TABLE dim_driver (
    driver_key BIGINT,
    driver_id VARCHAR(64),
    home_market_key BIGINT,
    driver_category VARCHAR(30),
    onboarding_date DATE,
    employment_type VARCHAR(30),
    rating_band VARCHAR(20),
    account_status VARCHAR(30),
    effective_from TIMESTAMP,
    effective_to TIMESTAMP,
    is_current BOOLEAN
);
```

Example:

| driver_key | driver_id | Home market | Category | Current |
| ---------- | --------- | ----------- | -------- | ------- |
| 101        | D001      | Delhi       | Standard | False   |
| 102        | D001      | Delhi       | Premium  | True    |
| 103        | D002      | Mumbai      | Standard | True    |

I would implement **Slowly Changing Dimension Type 2 (SCD Type 2)** for attributes whose historical changes matter.

For example, if a driver moves from a standard service category to a premium category, historical trips should still reference the category applicable when those trips occurred.

However, I would not create a new SCD version every time a driver rating changes by 0.01 or the driver moves to another GPS coordinate.

Frequently changing information belongs in separate facts, snapshots, or operational state stores. These are logical schemas: define non-null source/region-qualified keys, enforce uniqueness in the actual sink, and resolve SCD versions at the correct business time. Prevent overlapping dimension intervals and preserve report/publication versions where corrected history must remain reproducible. Monetary DECIMAL(18,2) examples assume two-decimal currencies; use the required currency precision, signed-effect convention and approved rounding.

Sensitive attributes such as driving licence numbers, bank account information and phone numbers should be maintained in a separately secured identity domain.

### 3.4 Rider dimension

```sql
CREATE TABLE dim_rider (
    rider_key BIGINT,
    rider_id VARCHAR(64),
    signup_date DATE,
    home_market_key BIGINT,
    acquisition_channel VARCHAR(50),
    membership_type VARCHAR(30),
    customer_segment VARCHAR(30),
    account_status VARCHAR(30),
    effective_from TIMESTAMP,
    effective_to TIMESTAMP,
    is_current BOOLEAN
);
```

This dimension supports customer analytics such as:

- Repeat booking rate.
- Customer retention.
- Average spending.
- Customer lifetime value.
- Acquisition-channel performance.
- Membership subscription performance.

Customer names, phone numbers, exact home addresses and payment credentials should not be exposed through general-purpose analytical tables.

### 3.5 Vehicle dimension

A driver can change vehicles over time, and one vehicle may be used by multiple drivers.

```sql
CREATE TABLE dim_vehicle (
    vehicle_key BIGINT,
    vehicle_id VARCHAR(64),
    manufacturer VARCHAR(50),
    model VARCHAR(50),
    manufacture_year INTEGER,
    fuel_type VARCHAR(20),
    vehicle_category VARCHAR(30),
    effective_from TIMESTAMP,
    effective_to TIMESTAMP,
    is_current BOOLEAN
);
```

The trip fact should reference the vehicle actually used during that trip rather than the driver's currently registered vehicle.

[data-warehouse-diagram:dw-ride-history]

A separate temporal driver-vehicle assignment table can maintain historical relationships.

### 3.6 Location dimension

I would model geographical information at multiple levels.

```sql
CREATE TABLE dim_location (
    location_key BIGINT,
    country_code VARCHAR(10),
    state_name VARCHAR(100),
    city_name VARCHAR(100),
    market_id VARCHAR(64),
    zone_id VARCHAR(64),
    h3_cell_id VARCHAR(32),
    h3_resolution INTEGER,
    timezone_name VARCHAR(50),
    effective_from TIMESTAMP,
    effective_to TIMESTAMP
);
```

I would use the same location dimension in multiple roles:

- Pickup location.
- Drop-off location.
- Trip request location.
- Driver availability location.
- Driver onboarding location.

This is known as a **role-playing dimension**.

Administrative boundaries and H3 cell boundaries do not necessarily align, so I would maintain explicit, versioned geographical mappings where required.

Exact latitude and longitude would be stored in restricted trip and GPS fact tables rather than creating a dimension row for every unique coordinate.

### 3.7 Trip fact table

The trip fact is the central analytical table for the transportation business.

**Grain:** One passenger trip, including trips that ultimately cancel after a trip record has been created.

```sql
CREATE TABLE fact_trip (
    trip_id VARCHAR(64),
    request_id VARCHAR(64),
    driver_key BIGINT,
    rider_key BIGINT,
    vehicle_key BIGINT,
    pickup_location_key BIGINT,
    dropoff_location_key BIGINT,
    market_key BIGINT,
    service_type_key BIGINT,

    requested_at TIMESTAMP,
    accepted_at TIMESTAMP,
    driver_arrived_at TIMESTAMP,
    started_at TIMESTAMP,
    completed_at TIMESTAMP,
    cancelled_at TIMESTAMP,

    trip_status VARCHAR(30),
    cancellation_reason VARCHAR(100),
    cancelled_by VARCHAR(20),

    trip_distance_km DECIMAL(12,3),
    trip_duration_seconds BIGINT,
    pickup_wait_seconds BIGINT,

    gross_fare DECIMAL(18,2),
    discount_amount DECIMAL(18,2),
    tax_amount DECIMAL(18,2),
    toll_amount DECIMAL(18,2),
    driver_earnings DECIMAL(18,2),
    platform_fee DECIMAL(18,2),

    currency_code VARCHAR(3),
    source_version BIGINT,
    last_updated_at TIMESTAMP
);
```

Example:

| Trip | Driver | Rider | Status      | Distance | Gross fare |
| ---- | ------ | ----- | ----------- | -------- | ---------- |
| T001 | D001   | R001  | Completed   | 12 km    | ₹450       |
| T002 | D002   | R002  | Cancelled   | —        | ₹0         |
| T003 | D001   | R003  | Completed   | 8 km     | ₹320       |
| T004 | D003   | R004  | In progress | —        | —          |

This table behaves like an **accumulating snapshot fact table**, where milestone timestamps are populated as a trip progresses.

Important production considerations:

- Do not delete cancelled trips.
- Preserve original request timestamps.
- Maintain source versions to reject stale updates.
- Allow nullable driver references for unassigned trips.
- Keep fare estimates separate from finalized fares.
- Use fixed-precision decimal types for monetary amounts.
- Model pooled rides using separate passenger-trip and vehicle-journey entities to prevent double-counting travel distance and driver time.

### 3.8 Driver assignment fact table

A rider may request a trip, but multiple drivers could reject or time out before one accepts.

| Assignment ID | Trip ID | Driver | Outcome   |
| ------------- | ------- | ------ | --------- |
| A001          | T001    | D010   | Rejected  |
| A002          | T001    | D011   | Timed out |
| A003          | T001    | D001   | Accepted  |

The `fact_driver_assignment` table would contain:

```text
assignment_id
trip_id
driver_key
offered_at
responded_at
assignment_status
estimated_pickup_distance
estimated_pickup_duration
response_duration_seconds
```

This enables calculation of driver acceptance rate, dispatch efficiency, assignment latency and the number of assignment attempts per trip.

These metrics cannot be calculated accurately from `fact_trip` alone.

### 3.9 Payment fact table

**Grain:** One immutable financial payment transaction, not one trip.

```sql
CREATE TABLE fact_payment (
    payment_transaction_id VARCHAR(64),
    trip_id VARCHAR(64),
    rider_key BIGINT,
    payment_method_key BIGINT,
    original_transaction_id VARCHAR(64),
    transaction_type VARCHAR(30),
    transaction_status VARCHAR(30),
    transaction_amount DECIMAL(18,2),
    currency_code VARCHAR(3),
    transaction_at TIMESTAMP,
    settlement_at TIMESTAMP,
    source_version BIGINT
);
```

Transaction types could include authorization, capture, refund, chargeback and adjustment.

Example:

| Transaction | Trip | Type          | Amount | Status     |
| ----------- | ---- | ------------- | ------ | ---------- |
| P001        | T001 | Authorization | ₹500   | Successful |
| P002        | T001 | Capture       | ₹500   | Successful |
| P003        | T001 | Refund        | -₹100  | Successful |

The actual net collected amount is ₹400, not ₹900.

An authorization is not a collection and must not be added to cash collections. Capture, signed refund/chargeback effects, driver earnings and recognized revenue are separate measures. A financial transaction identity must not be reused for a new legitimate adjustment; raw lifecycle status changes belong in their own event history or a clearly defined current projection.

Payment attempts and payment status transitions can be maintained in additional operational fact tables when more detailed analysis is required.

### 3.10 Driver payout fact table

Driver earnings and driver payouts are separate concepts.

A driver may earn money on Monday but receive a consolidated payout on Friday.

```text
fact_driver_payout
------------------
payout_transaction_id
driver_key
settlement_period_start
settlement_period_end
gross_driver_earnings
incentives
adjustments
deductions
net_payout
currency_code
payout_status
payout_timestamp
```

If a weekly payout includes 100 trips, I would maintain a payout allocation table linking the settlement to its underlying trip earnings and adjustments.

This supports financial reconciliation without assuming a one-to-one relationship between trips and payouts.

[data-warehouse-diagram:dw-ride-payments]

## 4. How would you ingest high-frequency location events?

Location data is the largest ingestion workload in the entire architecture.

A driver application could generate a GPS observation every few seconds while the driver is online.

### 4.1 GPS event structure

```json
{
  "event_id": "GPS-7f21a92",
  "driver_id": "D10001",
  "device_session_id": "SESSION-123",
  "sequence_number": 8751,
  "trip_id": "T50021",
  "latitude": 19.0760,
  "longitude": 72.8777,
  "speed_kmph": 34.5,
  "heading": 120,
  "accuracy_meters": 8,
  "driver_status": "ON_TRIP",
  "event_timestamp": "2026-12-13T09:30:00Z",
  "ingestion_timestamp": "2026-12-13T09:30:01Z",
  "region": "IN",
  "schema_version": 1
}
```

In production, I would prefer a compact serialization format such as Avro or Protobuf over verbose JSON for high-throughput internal messaging.

### 4.2 Location ingestion pipeline

The outputs serve three different requirements:

| Destination                   | Purpose                        |
| ----------------------------- | ------------------------------ |
| Redis or distributed KV store | Latest known driver location   |
| Pinot, Druid or ClickHouse    | Real-time analytical queries   |
| S3 with Iceberg               | Durable historical GPS storage |

The same location event should not necessarily be stored permanently in every destination.

[data-warehouse-diagram:dw-ride-gps-pipeline]

### 4.3 Kafka topic and partition design

I would create separate topics by business domain.

| Topic                      | Partition key      |
| -------------------------- | ------------------ |
| `driver-location-events`   | `driver_id`        |
| `driver-status-events`     | `driver_id`        |
| `trip-lifecycle-events`    | `trip_id`          |
| `driver-assignment-events` | `trip_id`          |
| `payment-events`           | `payment_id`       |
| `driver-payout-events`     | `driver_id`        |
| `pricing-events`           | `pricing_event_id` |

GPS traffic should ideally run on dedicated Kafka clusters or independently capacity-managed infrastructure so that high-volume location events cannot starve critical trip and payment streams.

**Why partition GPS events by driver ID?**

Because processing a driver's movement usually requires examining that driver's observations in sequence.

```text
Partition 0: D001, D004, D007
Partition 1: D002, D005, D008
Partition 2: D003, D006, D009
```

Kafka preserves partition log order, while mobile observation time can differ from arrival order. Keep stable event IDs, comparable per-device-session sequences and validated timestamps. The partition numbers above are illustrative, not calculated hash assignments. Producer idempotence handles supported transport retries; application events and external sinks still require replay protection. [Kafka producer ordering and idempotence](https://kafka.apache.org/41/configuration/producer-configs/).

I would avoid partitioning the primary GPS topic solely by city because a city with millions of drivers could become a disproportionately hot partition.

[data-warehouse-diagram:dw-ride-ordering]

### 4.4 Kafka capacity estimation

At peak throughput:

**3.75 million × three hundred bytes = 1.125 decimal GB/second peak payload.**

Assume benchmarking establishes that one partition can sustainably process 5 MB/s under the required latency and durability settings.

**1,125 MB/second / five MB/second per logical partition = 225 minimum logical partitions.**

With additional capacity headroom, an initial estimate could be 300–400 partitions across the regional location clusters.

### Worked Kafka sizing example

[data-warehouse-diagram:dw-ride-kafka]

At **3.75 million events/second × three hundred bytes = 1,125 decimal MB/second**, assumed **five MB/second per logical partition** gives **225 partitions**. Adding **fifty-percent partition-count headroom** gives ceiling(337.5) = **338 partitions**. This is about **66.57% modeled utilization**, not a fifty-percent utilization target. At replication factor three, the payload model gives **3.375 GB/second aggregate leader-plus-follower writes**, rounded to **3.38**, including **2.25 GB/second follower transfer** before overhead/compression. Consumer reads, remote copies and recovery add load.

The three-hundred-to-four-hundred global partition starting estimate must be allocated from each region's actual peak and failover requirements; an even division does not prove regional or availability-zone capacity.

For important streams, I would consider configurations such as:

```properties
acks=all
enable.idempotence=true
compression.type=lz4
```

With broker/topic configurations such as:

```properties
replication.factor=3
min.insync.replicas=2
unclean.leader.election.enable=false
```

Trip and payment events should use especially strict durability requirements. The replication.factor line denotes the chosen topic-creation/admin replication setting, not a universal broker property to paste unchanged into server.properties. min.insync.replicas is the write durability constraint and clean election is a separate configuration choice. GPS sampling may have a purpose-specific availability/completeness policy, but safety, fraud and financial evidence must follow their own approved requirements.

### 4.5 Stream processing using Apache Flink

I would use Flink for latency-sensitive, stateful location processing.

The streaming application would perform:

1. Schema validation.
2. GPS coordinate validation.
3. Duplicate detection.
4. Event-time and sequence-based ordering.
5. Driver state enrichment.
6. Geospatial indexing.
7. Demand and supply aggregation.
8. Latest-location updates.
9. Late-event handling.
10. Publishing curated output streams.

A driver may temporarily lose internet connectivity and upload buffered observations several minutes later.

I would maintain both:

```text
event_timestamp     = When the GPS observation occurred
ingestion_timestamp = When the platform received it
```

Event-time processing and watermarks support delayed/out-of-order processing. Flink idleness detection can exclude inactive inputs from holding back active-source watermark progress; it does not turn event-time timers into unconditional wall-clock timers or route every late event automatically. Configure idle and late-correction behavior explicitly. [Flink watermark generation and idleness](https://nightlies.apache.org/flink/flink-docs-stable/docs/dev/datastream/event-time/generating_watermarks/).

For example:

| Event time | Arrival time | Handling        |
| ---------- | ------------ | --------------- |
| 10:00:00   | 10:00:01     | Normal          |
| 10:00:04   | 10:00:06     | Normal          |
| 10:00:08   | 10:00:25     | Delayed         |
| 10:00:12   | 10:05:00     | Late correction |

A delayed event should not overwrite a more recent driver location in the latest-location store. Define a trusted per-driver writer/session generation and comparable revision order, with conditional writes and fencing after reconnect/failover. Device sequences can reset and device clocks can drift; raw event time or a sequence from an unrelated session is not a globally comparable version. Preserve unseen older observations in history, and expire stale current locations under a monitored TTL instead of pretending they are current.

However, it may still be relevant for historical route reconstruction.

[data-warehouse-diagram:dw-ride-latest]

### 4.6 Geospatial indexing using H3

Comparing millions of latitude-longitude pairs repeatedly is expensive.

I would convert locations into H3 cell identifiers.

H3 indexes the Earth in a hierarchy of predominantly hexagonal cells, with pentagons. The hierarchy has exact logical parent/child relationships but only approximate geometric containment across resolutions; administrative boundaries need their own governed mapping. [H3 introduction](https://h3geo.org/docs/).

[data-warehouse-diagram:dw-ride-h3]

This is a conceptual aggregation flow, not a heatmap of measured city demand.

Example Python transformation using the H3-Python 4.x API ([API reference](https://uber.github.io/h3-py/api_quick.html)):

```python
import h3

cell_id = h3.latlng_to_cell(
    19.0760,
    72.8777,
    9
)
```

Once every GPS event has a cell identifier, I can calculate:

- Available drivers within a geographical cell.
- Ride requests per cell per minute.
- Demand-to-supply ratio.
- Average pickup ETA.
- Driver density.
- Cancellation hotspots.
- Surge pricing hotspots.

I would select a geographical resolution based on driver density and operational needs.

A fine-grained cell may be useful in a crowded city center, while a coarser resolution may be more appropriate in a rural area.

An H3 cell is a spatial approximation, not a replacement for exact road-distance calculations.

### 4.7 Historical GPS storage

I would store raw and curated GPS data in object storage using Parquet and Apache Iceberg.

Illustrative organization:

```text
s3://regional-data-lake/
    gps_location/
        event_date=2026-12-13/
            hour=10/
                part-00001.parquet
                part-00002.parquet
```

For Iceberg tables, I would define appropriate partition transforms such as:

```sql
PARTITIONED BY (
    days(event_timestamp),
    bucket(64, driver_id)
)
```

The actual partition specification depends on regional traffic, file sizes and common query patterns.

[data-warehouse-diagram:dw-ride-lake]

Iceberg tracks partition metadata and supports hidden partitioning and partition evolution. The shown directory tree is illustrative raw storage, while an Iceberg table must be read through its metadata rather than treating directory names as the table contract. Engine support and syntax still need validation. [Iceberg partitioning](https://iceberg.apache.org/docs/latest/partitioning/).

I would avoid partitioning by individual driver IDs or fine-grained GPS coordinates, because that could generate millions of tiny partitions and files.

Production maintenance includes:

- Compacting small files into larger files.
- Expiring obsolete snapshots.
- Removing genuine orphan files after a grace period covering in-flight writes and recovery; preserve still-referenced snapshots, branches and tags.
- Monitoring file counts and metadata growth.
- Applying retention policies.
- Supporting targeted backfills.

### 4.8 Location data retention

Raw GPS data is expensive and highly sensitive.

At 32.4 TB per day, one year of uncompressed GPS data would be approximately 11.8 PB, even before replication.

An illustrative retention strategy is:

| Data category                      | Retention                | Storage                     |
| ---------------------------------- | ------------------------ | --------------------------- |
| Latest driver location             | Minutes                  | Redis/KV store              |
| Detailed operational location data | 1–7 days                 | Real-time OLAP, if required |
| Raw GPS observations               | 7–30 days                | Restricted object storage   |
| Curated trip trajectories          | 30–90 days, if justified | Iceberg                     |
| Driver minute-level summaries      | Up to 1 year             | Lakehouse                   |
| City-level aggregated statistics   | Multiple years           | Warehouse                   |

These are architectural examples, not legal retention requirements. Actual retention must be determined by business purpose, privacy obligations, safety requirements and jurisdiction.

## 5. How would you model trip lifecycle events?

A trip is not a single transaction. It is a business process that progresses through multiple states.

A ride request can be accepted, rejected, reassigned, cancelled or completed.

I would use three complementary modeling approaches:

| Model                 | Purpose                                                |
| --------------------- | ------------------------------------------------------ |
| Transaction fact      | Preserve every lifecycle event                         |
| Accumulating snapshot | Maintain the current state and trip milestones         |
| Periodic snapshot     | Analyze trips in different states at regular intervals |

### 5.1 Trip lifecycle state machine

Illustrative lifecycle. Reassignment, payment authorization and exceptional transitions depend on the product's business rules.

Trip and payment states must be maintained independently. A completed trip could have a failed payment, and a cancelled trip could have a valid cancellation charge.

[data-warehouse-diagram:dw-ride-lifecycle]

### 5.2 Immutable trip event fact

```sql
CREATE TABLE fact_trip_event (
    event_id VARCHAR(64),
    trip_id VARCHAR(64),
    driver_key BIGINT,
    rider_key BIGINT,
    event_type VARCHAR(50),
    previous_status VARCHAR(30),
    new_status VARCHAR(30),
    event_timestamp TIMESTAMP,
    ingestion_timestamp TIMESTAMP,
    event_sequence BIGINT,
    event_source VARCHAR(50),
    cancellation_reason VARCHAR(100)
);
```

Example records:

| Event ID | Trip ID | Event type      | Event time |
| -------- | ------- | --------------- | ---------- |
| E001     | T001    | Requested       | 10:00      |
| E002     | T001    | Driver assigned | 10:01      |
| E003     | T001    | Accepted        | 10:02      |
| E004     | T001    | Driver arrived  | 10:07      |
| E005     | T001    | Trip started    | 10:08      |
| E006     | T001    | Completed       | 10:30      |

The event table preserves the history of the business process.

It allows us to calculate assignment latency, pickup waiting time, trip duration, lifecycle bottlenecks and cancellation patterns.

[data-warehouse-diagram:dw-ride-milestones]

### 5.3 Accumulating snapshot fact

From these six events, the streaming or warehouse transformation process maintains one consolidated trip record.

| Attribute                    | Value      |
| ---------------------------- | ---------- |
| Trip ID                      | T001       |
| Requested at                 | 10:00      |
| Accepted at                  | 10:02      |
| Driver arrived at            | 10:07      |
| Started at                   | 10:08      |
| Completed at                 | 10:30      |
| Current status               | Completed  |
| Trip duration                | 22 minutes |
| Request-to-pickup time       | 8 minutes  |
| Driver arrival-to-start time | 1 minute   |

Example incremental warehouse update:

```sql
MERGE INTO fact_trip AS target
USING staging_trip_snapshot AS source
ON target.trip_id = source.trip_id

WHEN MATCHED
AND source.source_version > target.source_version
THEN UPDATE SET
    trip_status = source.trip_status,
    requested_at = source.requested_at,
    accepted_at = source.accepted_at,
    driver_arrived_at = source.driver_arrived_at,
    started_at = source.started_at,
    completed_at = source.completed_at,
    cancelled_at = source.cancelled_at,
    source_version = source.source_version

WHEN NOT MATCHED THEN
INSERT (
    trip_id,
    trip_status,
    requested_at,
    accepted_at,
    driver_arrived_at,
    started_at,
    completed_at,
    cancelled_at,
    source_version
)
VALUES (
    source.trip_id,
    source.trip_status,
    source.requested_at,
    source.accepted_at,
    source.driver_arrived_at,
    source.started_at,
    source.completed_at,
    source.cancelled_at,
    source.source_version
);
```

The revised MERGE includes request and driver-arrival milestones as well as the other lifecycle timestamps. It is a generic conditional-MERGE example for the shown projection, not a runnable Redshift script: Redshift documents an unaliased target and a different matched-clause grammar. Adapt the version condition using its supported statement form or an appropriate transactional workflow. [Redshift MERGE syntax](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html).

Require one deduplicated, complete authoritative staging snapshot per trip, non-null comparable source versions, complete globally unique/qualified keys, and serialized/fenced writes or suitable enforced uniqueness. Reject conflicting equal versions and validate state transitions before execution. Null milestone values are legitimate only when truly absent in that complete source snapshot. Applying partial events could erase populated times. Other production columns need the same projection/version contract; the excerpt is not a full trip loader.

### 5.4 Handling out-of-order lifecycle events

Suppose events arrive in the following order:

| Event          | Source sequence | Arrival order |
| -------------- | --------------- | ------------- |
| Requested      | 1               | 1             |
| Accepted       | 2               | 2             |
| Driver arrived | 3               | 5             |
| Started        | 4               | 3             |
| Completed      | 5               | 4             |

When the driver-arrived event arrives late, the trip must not transition from `COMPLETED` back to `DRIVER_ARRIVED`.

I would implement the following:

- Partition lifecycle events by trip ID.
- Generate a monotonic source version at the authoritative trip service.
- Deduplicate using event IDs.
- Validate lifecycle state transitions.
- Apply current-state changes only when the version is newer.
- Preserve valid late events in the event fact.
- Recompute missing historical milestones from retained events when required. Publish a corrected full snapshot under a new monotonic projection revision, or use a separately governed historical correction path; a lower-sequence late event cannot repair milestones through the newer-version guard by itself.
- Periodically reconcile analytical trip states against the transactional source.

Maintaining current state and reconstructing historical milestones are separate operations.

[data-warehouse-diagram:dw-ride-late-lifecycle]

### 5.5 Handling duplicate events and exactly-once outcomes

Duplicates can occur due to producer retries, consumer restarts, CDC reprocessing, network failures and regional replay.

I would implement multiple layers of protection.

| Layer                     | Protection                                 |
| ------------------------- | ------------------------------------------ |
| Transactional application | Transactional outbox and stable event ID   |
| Kafka producer            | Idempotent producer                        |
| Stream processor          | Checkpointing and event deduplication      |
| Lakehouse                 | Consistent commits and replay-aware writes |
| Warehouse                 | Idempotent `MERGE` operations              |
| Real-time OLAP            | Version-aware upsert or deduplication      |
| Financial ledger          | Unique business transaction identifiers    |
| Reconciliation            | Compare source and destination totals      |

Exactly-once processing within a streaming engine does not automatically guarantee exactly-once outcomes across external storage systems.

The actual objective is that **reprocessing the same business event must not change the final analytical result incorrectly.**

[data-warehouse-diagram:dw-ride-replay]

## 6. How would you calculate driver utilization?

Driver utilization is one of the most important ride-sharing metrics because it measures how efficiently the platform converts available driver time into productive activity.

### 6.1 Model driver states

A driver can be in several operational states.

| Driver state        | Description                                       |
| ------------------- | ------------------------------------------------- |
| `OFFLINE`           | Driver is unavailable                             |
| `AVAILABLE`         | Driver is online and waiting for a trip           |
| `EN_ROUTE_PICKUP`   | Driver is travelling to the rider                 |
| `WAITING_AT_PICKUP` | Driver is waiting for the rider                   |
| `ON_TRIP`           | Driver is transporting a passenger                |
| `PAUSED`            | Driver has temporarily stopped accepting requests |
| `UNKNOWN`           | Driver state cannot be reliably determined        |

I would store state transitions as immutable events and derive continuous state intervals from them.

GPS observations alone are not sufficient to reliably determine whether a driver is available, on a trip or offline.

[data-warehouse-diagram:dw-ride-states]

### 6.2 Driver state interval fact

```sql
CREATE TABLE fact_driver_state (
    state_interval_id VARCHAR(64),
    driver_id VARCHAR(64),
    driver_key BIGINT,
    market_key BIGINT,
    trip_id VARCHAR(64),
    driver_state VARCHAR(30),
    start_timestamp TIMESTAMP,
    end_timestamp TIMESTAMP,
    duration_seconds BIGINT,
    reporting_date DATE,
    is_estimated BOOLEAN
);
```

**Grain:** One continuous driver state interval, split at reporting boundaries when necessary.

Example:

| Driver | State           | Start | End   | Duration |
| ------ | --------------- | ----- | ----- | -------- |
| D001   | Available       | 09:00 | 09:20 | 20 min   |
| D001   | En route pickup | 09:20 | 09:30 | 10 min   |
| D001   | On trip         | 09:30 | 10:15 | 45 min   |
| D001   | Available       | 10:15 | 10:30 | 15 min   |
| D001   | En route pickup | 10:30 | 10:40 | 10 min   |
| D001   | On trip         | 10:40 | 11:00 | 20 min   |

### 6.3 Different types of utilization

There is no single universal definition of driver utilization. I would establish multiple clearly defined metrics.

**Passenger utilization**

**Passenger utilization = passenger-trip seconds / eligible online seconds × one hundred.**

**Engaged utilization**

**Engaged utilization = (pickup + pickup-waiting + passenger-trip seconds) / eligible online seconds × one hundred.**

**Idle percentage**

**Idle percentage = available idle seconds / eligible online seconds × one hundred.**

These metrics answer different business questions.

Passenger utilization measures time spent transporting passengers, while engaged utilization also accounts for time spent fulfilling accepted rides.

### 6.4 Example utilization calculation

Consider a driver who is online for eight hours.

### Worked driver utilization example

[data-warehouse-diagram:dw-ride-utilization]

Of **eight eligible online hours**, **five are passenger trips**, **one pickup/pickup-waiting**, and **two available idle**. Passenger utilization is **62.5%**, engaged utilization **seventy-five percent**, and idle share **twenty-five percent**. The states are mutually exclusive; paused, offline and unknown time are excluded from this particular denominator.

### 6.5 SQL implementation

Assuming intervals have been deduplicated, made non-overlapping per driver, validated for non-null nonnegative duration, and split at reporting-day and market-attribution boundaries, the revised SQL also returns idle_seconds and idle_percentage. Unknown/estimated coverage is monitored separately, rather than hidden by the utilization denominator.

```sql
WITH driver_metrics AS (
    SELECT
        reporting_date,
        market_key,
        driver_id,

        SUM(
            CASE
                WHEN driver_state IN (
                    'AVAILABLE',
                    'EN_ROUTE_PICKUP',
                    'WAITING_AT_PICKUP',
                    'ON_TRIP'
                )
                THEN duration_seconds
                ELSE 0
            END
        ) AS online_seconds,

        SUM(
            CASE WHEN driver_state = 'ON_TRIP'
                 THEN duration_seconds
                 ELSE 0
            END
        ) AS trip_seconds,

        SUM(
            CASE
                WHEN driver_state IN (
                    'EN_ROUTE_PICKUP',
                    'WAITING_AT_PICKUP'
                )
                THEN duration_seconds
                ELSE 0
            END
        ) AS pickup_seconds,

        SUM(CASE WHEN driver_state = 'AVAILABLE'
                 THEN duration_seconds ELSE 0 END) AS idle_seconds

    FROM fact_driver_state
    GROUP BY
        reporting_date,
        market_key,
        driver_id
)
SELECT
    *,
    100.0 * trip_seconds
        / NULLIF(online_seconds, 0)
        AS passenger_utilization_pct,

    100.0 * (trip_seconds + pickup_seconds)
        / NULLIF(online_seconds, 0)
        AS engaged_utilization_pct,

    100.0 * idle_seconds
        / NULLIF(online_seconds, 0) AS idle_percentage

FROM driver_metrics;
```

### 6.6 Avoiding incorrect city-level utilization

Consider two drivers.

| Driver | Online hours | Trip hours | Utilization |
| ------ | ------------ | ---------- | ----------- |
| D001   | 10           | 8          | 80%         |
| D002   | 2            | 1          | 50%         |

A simple average gives:

**Simple driver-percentage mean = (eighty + fifty) / two = sixty-five percent.**

However, the time-weighted fleet utilization is:

**Fleet-time ratio = (eight + one trip hours) / (ten + two online hours) = seventy-five percent.**

The correct metric for the proportion of total online fleet time spent on passenger trips is **75%**.

```sql
SELECT
    market_key,
    reporting_date,
    100.0 * SUM(trip_seconds)
        / NULLIF(SUM(online_seconds), 0)
        AS fleet_utilization_pct
FROM fact_driver_daily
GROUP BY
    market_key,
    reporting_date;
```

This illustrates why percentage metrics should generally be recalculated from their underlying additive measures rather than averaging previously calculated percentages.

[data-warehouse-diagram:dw-ride-weighted]

### 6.7 Production challenges in utilization calculations

| Challenge                    | Solution                                                  |
| ---------------------------- | --------------------------------------------------------- |
| Driver forgets to go offline | Heartbeat timeout and inferred state transition           |
| Duplicate status events      | Event ID deduplication                                    |
| Overlapping sessions         | Normalize intervals into a single driver timeline         |
| Driver changes city          | Split intervals based on geographical attribution rules   |
| Trip crosses midnight        | Split duration at local reporting boundaries              |
| Missing GPS observations     | Use authoritative driver and trip status events           |
| Pooled passenger trips       | Count vehicle time once                                   |
| Driver uses multiple apps    | Do not assume visibility into activity on other platforms |
| Missing end timestamp        | Use provisional duration and subsequent correction        |

I would track the percentage of estimated and unknown driver time as a data quality metric. Otherwise, utilization may appear precise even when the underlying state information is incomplete.

## 7. How would you calculate trip revenue?

One of the biggest mistakes in a ride-sharing warehouse is treating trip fare, payment collection and platform revenue as the same metric.

They represent different financial concepts.

### 7.1 Important financial metrics

| Metric              | Meaning                                             |
| ------------------- | --------------------------------------------------- |
| Gross bookings      | Total booking value under a defined business policy |
| Rider payment       | Amount charged to the rider                         |
| Driver earnings     | Amount earned by the driver                         |
| Platform commission | Platform's contractual share                        |
| Taxes               | Amount collected or payable as tax                  |
| Tolls               | Road-related charges                                |
| Refunds             | Amount returned to riders                           |
| Incentives          | Additional payments or rewards                      |
| Recognized revenue  | Revenue determined by applicable accounting policy  |
| Contribution margin | Revenue minus defined directly attributable costs   |

I would maintain explicit metric definitions in a governed semantic layer, particularly for gross bookings and recognized revenue.

### 7.2 Example trip financial breakdown

Assume the following simplified agency-model transaction:

| Component                 | Amount |
| ------------------------- | ------ |
| Base fare                 | ₹100   |
| Distance charge           | ₹250   |
| Time charge               | ₹100   |
| Surge charge              | ₹50    |
| Total transportation fare | ₹500   |
| Toll                      | ₹50    |
| Tax                       | ₹25    |
| Platform-funded discount  | -₹50   |
| Final rider payment       | ₹525   |

Assume the driver is contractually entitled to ₹350 from the transportation fare, excluding toll reimbursement.

### Illustrative trip financial waterfall

[data-warehouse-diagram:dw-ride-revenue]

The supplied example has **₹500 transportation fare + ₹50 toll + ₹25 tax − ₹50 platform-funded discount = ₹525 rider payment**. After **₹25 tax**, **₹50 toll reimbursement** and **₹350 contractual driver earnings**, the platform amount before other costs is **₹100**.

In this simplified example:

**₹525 − ₹25 − ₹50 − ₹350 = ₹100 before other applicable costs.**

The platform retains ₹100 before payment processing fees and other applicable costs.

Whether this amount is recognized as revenue depends on principal-versus-agent classification, discount accounting, contractual terms and applicable accounting requirements.

The warehouse should implement finance-approved rules, not infer accounting treatment from payment data.

### 7.3 Trip revenue component fact

Rather than continuously adding new columns to the trip fact, I would maintain a financial component table.

```sql
CREATE TABLE fact_trip_charge (
    charge_line_id VARCHAR(64),
    trip_id VARCHAR(64),
    component_type VARCHAR(50),
    amount DECIMAL(18,2),
    currency_code VARCHAR(3),
    accounting_class VARCHAR(50),
    funded_by VARCHAR(30),
    original_charge_line_id VARCHAR(64),
    effective_timestamp TIMESTAMP,
    accounting_date DATE
);
```

Example:

| Trip ID | Component         | Amount |
| ------- | ----------------- | ------ |
| T001    | Base fare         | ₹100   |
| T001    | Distance charge   | ₹250   |
| T001    | Time charge       | ₹100   |
| T001    | Surge             | ₹50    |
| T001    | Toll              | ₹50    |
| T001    | Tax               | ₹25    |
| T001    | Platform discount | -₹50   |

This approach supports new charge components without constantly changing the main trip schema.

### 7.4 Handling refunds and adjustments

Suppose a trip generates ₹100 of recognized platform revenue, but a subsequent complaint results in a ₹40 refund funded entirely by the platform and classified as a revenue reduction.

| Accounting event      | Revenue impact |
| --------------------- | -------------- |
| Original trip revenue | ₹100           |
| Refund adjustment     | -₹40           |
| Adjusted revenue      | ₹60            |

I would preserve the original transaction and create an adjustment record rather than overwriting the original financial event.

This is particularly important when refunds occur in a different accounting period.

For instance, a November trip refunded in December may have:

- November trip service date.
- December refund event date.
- December accounting posting date.

The warehouse must support both service-period analysis and accounting-period reporting.

### 7.5 Revenue calculation using an accounting fact

For authoritative financial reporting, I would use a financial ledger fact populated from the billing and accounting domains.

```sql
SELECT
    accounting_date,
    market_key,
    currency_code,

    SUM(
        CASE
            WHEN accounting_class = 'PLATFORM_REVENUE'
            THEN credit_amount - debit_amount
            ELSE 0
        END
    ) AS recognized_revenue

FROM fact_financial_ledger
WHERE posting_status = 'POSTED'

GROUP BY
    accounting_date,
    market_key,
    currency_code;
```

The ledger should contain balanced journal entries and traceability to trip, payment, refund or settlement. This query assumes posted debit_amount and credit_amount are validated non-null unsigned magnitudes, and the accounting_class identifies approved revenue accounts. Missing/duplicated balanced journals still require source-identity and completeness reconciliation. Choose accounting-date/report-cutoff filters explicitly; the illustrative query otherwise includes all available posted rows.

The warehouse is a reporting and reconciliation platform, not the authoritative system responsible for executing financial transactions.

### 7.6 Preventing double-counting

Consider one trip with a fare of ₹500 and three payment-related records.

| Trip ID | Payment event |
| ------- | ------------- |
| T001    | Authorization |
| T001    | Capture       |
| T001    | Refund        |

If I directly join the trip and payment fact tables and calculate `SUM(gross_fare)`, the result could incorrectly become ₹1,500.

Incorrect approach:

```sql
SELECT SUM(t.gross_fare)
FROM fact_trip t
JOIN fact_payment p
    ON t.trip_id = p.trip_id;
```

Correct approach: aggregate each fact table independently to the required common grain.

```sql
WITH payments_per_trip AS (
    SELECT
        trip_id,
        currency_code,
        SUM(
            CASE
                WHEN transaction_status = 'SUCCESS'
                 AND transaction_type IN (
                     'CAPTURE',
                     'REFUND',
                     'CHARGEBACK'
                 )
                THEN transaction_amount
                ELSE 0
            END
        ) AS net_collected_amount

    FROM fact_payment
    GROUP BY trip_id, currency_code
)
SELECT
    t.market_key,
    t.currency_code,
    COUNT(*) AS trip_count,
    SUM(t.gross_fare) AS gross_fare,
    SUM(
        COALESCE(p.net_collected_amount, 0)
    ) AS net_collected_amount

FROM fact_trip t
LEFT JOIN payments_per_trip p
    ON t.trip_id = p.trip_id
   AND t.currency_code = p.currency_code

WHERE t.trip_status = 'COMPLETED'

GROUP BY
    t.market_key,
    t.currency_code;
```

This assumes signed negative refunds/chargebacks, unique complete trip/payment identities and payment currency matching trip currency. Reject or normalize currency mismatches; the currency join would otherwise hide their collections. Validate missing amounts, capture completeness, duplicate retries and unknown trips before publication. The query is an all-available completed-trip cohort; cancellations with valid charges are a separate population, and transaction-period collections differ from trip-service-period analysis. A fixed report needs explicit service/payment/knowledge cutoffs and versioned source snapshots.

The query calculates completed-trip fare and net collections, not accounting revenue.

[data-warehouse-diagram:dw-ride-fanout]

### 7.7 Financial reconciliation

I would reconcile the following systems independently:

[data-warehouse-diagram:dw-ride-reconciliation]

Reconciliation would include transaction counts, captured amounts, refunds, outstanding receivables, driver liabilities, settlement discrepancies and accounting balances.

Mismatched records would enter a reconciliation exception workflow rather than being silently discarded.

## 8. How would you separate real-time analytics from historical reporting?

I would not use the enterprise warehouse as the only engine for live operational analytics.

Real-time analytics and historical reporting have fundamentally different access patterns.

### 8.1 Workload comparison

| Characteristic    | Real-time analytics      | Historical reporting          |
| ----------------- | ------------------------ | ----------------------------- |
| Data freshness    | Seconds                  | Minutes to hours              |
| Query latency     | Milliseconds to seconds  | Seconds to minutes            |
| Data scope        | Recent and current state | Months or years               |
| Query pattern     | Repeated, predictable    | Complex and ad hoc            |
| Data correctness  | Provisional, correctable | Validated and reconciled      |
| Primary consumers | City operations          | BI, finance, management       |
| Storage engine    | Pinot, Druid, ClickHouse | Redshift, Snowflake, BigQuery |
| Computation       | Incremental streaming    | Streaming and batch SQL       |

### 8.2 Hot, warm and cold architecture

[data-warehouse-diagram:dw-ride-tiers]

**Hot:** Redis, Flink and Pinot for live locations, current trips, supply and demand over seconds/recent days. **Warm:** warehouse facts and marts for recent months and active reporting history. **Cold:** policy-approved lakehouse/object history for replay, historical aggregates and training. Choose dataset-specific retention and retrieval requirements.

These layers can coexist. The same trip may be present in the real-time serving layer, curated lakehouse and warehouse because each copy serves a different purpose.

### 8.3 Real-time demand and supply analytics

I would maintain a real-time aggregate table:

```text
fact_cell_metrics_minute
-----------------------
window_start
window_end
market_id
h3_cell_id
service_type
ride_requests
accepted_requests
cancelled_requests
completed_trips
available_driver_count
engaged_driver_count
avg_pickup_eta_seconds
avg_surge_multiplier
aggregation_version
```

**Grain:** One geographical cell per minute per service type.

For example:

| Cell   | Requests/min | Available drivers | Requests per available driver |
| ------ | ------------ | ----------------- | ----------------------------- |
| Cell A | 120          | 40                | 3.0                           |
| Cell B | 60           | 50                | 1.2                           |
| Cell C | 30           | 60                | 0.5                           |
| Cell D | 200          | 50                | 4.0                           |

[data-warehouse-diagram:dw-ride-supply]

The table compares requests received during one minute with available drivers at a particular snapshot instant: **A 120/forty = three**, **B sixty/fifty = 1.2**, **C thirty/sixty = 0.5**, **D two hundred/fifty = four** requests per snapshot driver. This is a heuristic pressure indicator with mixed flow/stock units, not a dimensionless universal utilization measure.

Cell D shows the greatest relative demand pressure. A pricing or dispatch service could use this as one input alongside ETA, active backlog and expected driver arrivals.

I would be careful not to count GPS events as drivers.

If one driver sends 15 GPS events within one minute, that represents one driver, not 15 drivers.

Maintain a deduplicated set or versioned state per eligible driver, retract the former cell/status contribution and apply the new one under replay-safe processing. Expire stale availability, reconcile counts and define treatment of multiple devices, service types and pooled work. Fifteen GPS observations do not establish fifteen available drivers, and a late observation must not regress the live supply view.

Also, available driver count is a snapshot measure. Summing it across multiple minutes does not produce the number of unique drivers.

### 8.4 Historical reporting marts

The historical warehouse would contain several curated business marts.

| Data mart                   | Grain                             | Purpose                |
| --------------------------- | --------------------------------- | ---------------------- |
| `mart_city_hourly`          | Market, hour, service type        | City operations        |
| `mart_driver_daily`         | Driver, date, market              | Driver performance     |
| `mart_rider_monthly`        | Rider, month                      | Retention and spending |
| `mart_trip_daily`           | Market, date, service type        | Trip performance       |
| `mart_revenue_daily`        | Market, accounting date, currency | Finance                |
| `mart_supply_demand_hourly` | H3 cell, hour                     | Capacity planning      |
| `mart_cancellation_daily`   | Market, date, reason              | Service quality        |

Common dashboards should query these aggregate tables instead of repeatedly scanning billions of GPS observations and lifecycle records.

### 8.5 Avoiding inconsistent metrics between real-time and historical systems

This is one of the primary disadvantages of maintaining separate serving architectures.

For example:

```text
Real-time completed trips:    100,025
Historical completed trips:   100,000
```

Differences may occur due to late events, duplicates, incomplete trip states or corrections.

I would address this through a shared canonical event model, centralized metric definitions, event-time processing, versioned transformations and periodic reconciliation.

For each reporting window, I would maintain freshness and completion status.

| Reporting window         | Status                | Meaning                           |
| ------------------------ | --------------------- | --------------------------------- |
| Current minute           | Provisional           | May receive late events           |
| Previous hour            | Correctable           | Mostly complete                   |
| Previous day             | Validated             | Reconciled with source            |
| Closed accounting period | Financially finalized | Adjustments follow finance policy |

If a real-time aggregate changes from 100 completed trips to 102 because of late events, the destination should replace the earlier version or apply a correct incremental adjustment.

[data-warehouse-diagram:dw-ride-correction]

For Pinot upserts, partition input by the complete primary key and choose a valid comparison revision; equal comparison values do not provide a deterministic conflict policy. The minute aggregate key includes market, cell, service and window, so a driver-keyed GPS topic typically needs a downstream repartition before that aggregate sink. [Pinot upsert requirements](https://docs.pinot.apache.org/manage-data/data-import/upsert-and-dedup/upsert).

### 8.6 Lambda versus Kappa architecture

| Aspect                     | Lambda architecture                | Kappa architecture                             |
| -------------------------- | ---------------------------------- | ---------------------------------------------- |
| Processing paths           | Batch and streaming                | Primarily streaming                            |
| Historical recomputation   | Dedicated batch jobs               | Replay retained events                         |
| Complexity                 | Potential duplicate business logic | Simpler processing model, harder large replays |
| Large historical backfills | Well suited                        | Potentially expensive                          |
| Real-time processing       | Supported                          | Supported                                      |

I would choose a **streaming-first hybrid architecture** for this use case.

Canonical events feed both real-time processing and durable lakehouse storage. Streaming handles incremental calculations, while Spark-based batch jobs handle large historical backfills, financial reconciliation and expensive transformations.

I would share transformation definitions where practical to minimize divergent logic.

## 9. How would you handle geographically distributed data?

A global ride-sharing platform operates across countries, time zones, regulatory boundaries, currencies and geographically distributed infrastructure.

Sending every GPS observation to a single central data center would increase latency, network costs and the impact of failures.

I would use a **regional data plane with a centralized governance and global analytical layer**.

### 9.1 Multi-region architecture

Regions shown are conceptual. Actual country and regional boundaries must follow residency requirements.

[data-warehouse-diagram:dw-ride-regions]

Each region would independently operate ingestion gateways, Kafka clusters, streaming applications, object storage, real-time analytics and warehouse resources.

This means an outage in Europe should not prevent trips from being processed in Asia.

### 9.2 Regional versus global data

| Data category                | Preferred strategy                     |
| ---------------------------- | -------------------------------------- |
| Precise GPS coordinates      | Regional storage                       |
| Rider identity information   | Regional restricted identity domain    |
| Driver identity documents    | Regional restricted storage            |
| Payment credentials          | Restricted payment domain              |
| Detailed trip transactions   | Regional warehouse, controlled sharing |
| City-level daily trip counts | Global aggregation where permitted     |
| Regional revenue summaries   | Global consolidation                   |
| Global business KPIs         | Central warehouse                      |

Instead of transferring billions of location observations globally, I would publish privacy-reviewed aggregates.

For example:

```text
reporting_date
region_id
country_code
market_id
completed_trip_count
cancelled_trip_count
online_driver_seconds
passenger_trip_seconds
recognized_revenue_local
recognized_revenue_reporting_currency
```

The global warehouse can calculate company-wide metrics from these datasets.

### 9.3 Handling time zones

A trip can occur at 10:00 PM in Mumbai while the global warehouse operates in UTC.

I would maintain:

```text
event_timestamp_utc
market_timezone
local_event_date
local_event_hour
accounting_date
ingestion_timestamp_utc
```

Example:

| Market   | UTC timestamp | Local timestamp |
| -------- | ------------- | --------------- |
| Mumbai   | 13:00 UTC     | 18:30 IST       |
| London   | 13:00 UTC     | 13:00 GMT       |
| New York | 13:00 UTC     | 08:00 EST       |

The example uses December time-zone offsets.

For local city operations, business dates should usually follow the market's local time zone.

Use UTC for canonical timestamp comparison and interchange. UTC timestamps alone do not impose a global total order, prove causality or resolve source clock skew; authoritative ownership, source revisions and explicit tie/conflict rules remain necessary.

I would use IANA time-zone identifiers such as `Asia/Kolkata` and `America/New_York` rather than fixed UTC offsets, because some locations observe daylight saving time.

A local reporting day can contain 23 or 25 hours during daylight saving transitions.

[data-warehouse-diagram:dw-ride-timezone]

### 9.4 Handling multiple currencies

Revenue generated in India, the United States and Europe cannot be added directly.

| Country       | Local currency | Revenue    |
| ------------- | -------------- | ---------- |
| India         | INR            | 10,000,000 |
| United States | USD            | 500,000    |
| Germany       | EUR            | 300,000    |

I would maintain a historical exchange rate table:

```text
dim_exchange_rate
-----------------
exchange_rate_key
source_currency
target_currency
rate_date
rate_type
exchange_rate
rate_source
effective_timestamp
```

The financial fact would preserve:

```text
original_amount
original_currency
reporting_amount
reporting_currency
exchange_rate_key
```

Finance may require transaction-date rates, daily reference rates, monthly average rates or closing-period rates depending on the accounting purpose.

Historical financial reports must not be unintentionally recalculated using today's exchange rate.

[data-warehouse-diagram:dw-ride-fx]

### 9.5 Global identity and key management

Regional systems may independently generate identifiers.

For example:

```text
India driver ID: D10001
US driver ID:    D10001
```

These identifiers would collide in a global warehouse.

I would use globally unique business identifiers, UUIDs or region-qualified keys.

```text
IN-D10001
US-D10001
```

However, a globally unique identifier does not automatically establish that two regional accounts belong to the same person. Cross-region identity resolution requires a separately governed process.

[data-warehouse-diagram:dw-ride-identity]

### 9.6 Cross-region data replication

I would use asynchronous cross-region replication for approved datasets.

Potential mechanisms include object storage replication, CDC pipelines, Kafka MirrorMaker 2, warehouse-native replication and publishing curated data products.

I would avoid synchronous cross-region replication on the critical GPS ingestion path because that would introduce unnecessary latency and make local operations dependent on distant infrastructure.

For financial and trip events, I would define explicit recovery guarantees and authoritative ownership.

A trip should have one authoritative home region at a given point in time. This prevents two regional services from independently producing conflicting final states for the same trip.

### 9.7 Disaster recovery

Different datasets require different recovery objectives.

| Workload               | Illustrative RPO                               | Illustrative RTO |
| ---------------------- | ---------------------------------------------- | ---------------- |
| Financial transactions | Near-zero where supported by source durability | 5–15 minutes     |
| Trip lifecycle events  | Under 1 minute                                 | 5–15 minutes     |
| GPS ingestion          | 1–5 minutes                                    | 5–15 minutes     |
| Operational aggregates | 1–5 minutes                                    | 15 minutes       |
| Historical warehouse   | 15–60 minutes                                  | 1–4 hours        |
| Archived analytics     | Up to 24 hours                                 | Up to 24 hours   |

These are example targets, not guaranteed capabilities.

An asynchronous replication system cannot automatically guarantee zero data loss during a complete regional failure. Near-zero financial RPO would require additional source durability and recovery architecture.

I would implement multi-availability-zone infrastructure, replicated checkpoints, regional backups, failover routing, replayable event streams and regular disaster recovery exercises.

Recovery environments must also comply with applicable data residency restrictions.

[data-warehouse-diagram:dw-ride-recovery]

## 10. How would you optimize warehouse performance?

Once the warehouse reaches billions of trips and driver state records, physical data organization becomes critical.

### 10.1 Table partitioning and clustering strategy

| Table                     | Time organization   | Secondary organization |
| ------------------------- | ------------------- | ---------------------- |
| `fact_trip`               | Trip service date   | Market, driver ID      |
| `fact_payment`            | Transaction date    | Trip ID                |
| `fact_financial_ledger`   | Accounting date     | Market, account        |
| `fact_trip_event`         | Event date/hour     | Trip ID                |
| `fact_gps_location`       | Event date/hour     | Driver ID buckets      |
| `fact_driver_state`       | Reporting date      | Driver ID, market      |
| `fact_city_demand_minute` | Reporting date/hour | Market, H3 cell        |

These are logical access patterns. The physical implementation depends on the warehouse technology.

### 10.2 Technology-specific optimization

| Platform       | Optimization approach                                              |
| -------------- | ------------------------------------------------------------------ |
| Redshift       | Distribution styles, sort keys, compression, workload management   |
| Snowflake      | Micro-partition pruning, selective clustering, separate warehouses |
| BigQuery       | Partitioned tables, clustering, reservation-based isolation        |
| Iceberg        | Partition transforms, file pruning, compaction, sort order         |
| Real-time OLAP | Time-based segments, indexes, pre-aggregation, retention           |

For Redshift, I would evaluate distributing large trip and payment facts by trip ID when their dominant workload involves joining by trip ID.

However, driver-centric reporting may have different requirements. There is no single optimal distribution key for every analytical workload.

### 10.3 Pre-aggregation strategy

Assume:

```text
GPS observations per day: 108 billion
Active geographical cells: 50,000
Minute windows per day: 1,440
```

The theoretical dense minute-level aggregate contains:

**Fifty thousand cells × 1,440 minute windows = seventy-two million dense rows/day before additional dimensions.**

That is approximately 1,500 times fewer rows than the raw GPS dataset, before adding dimensions such as service type.

Sparse aggregation could further reduce the number of rows by omitting empty geographical cells.

This is why dashboards should use purpose-built aggregates instead of scanning raw GPS events.

[data-warehouse-diagram:dw-ride-preaggregation]

## 11. Data quality and governance

### 11.1 Data quality checks

I would implement checks at ingestion, transformation and serving layers.

| Data domain | Validation                                    |
| ----------- | --------------------------------------------- |
| GPS         | Valid latitude and longitude ranges           |
| GPS         | Timestamp and accuracy validation             |
| GPS         | Abnormal location jumps and unrealistic speed |
| Trip        | Valid lifecycle transitions                   |
| Trip        | Completion timestamp after start timestamp    |
| Trip        | Unique trip identifier                        |
| Driver      | Non-overlapping normalized state intervals    |
| Payment     | Unique financial transaction identifier       |
| Payment     | Valid currency and amount precision           |
| Finance     | Balanced accounting entries                   |
| Warehouse   | Referential integrity and freshness           |
| Aggregates  | Reconciliation against underlying facts       |

Invalid or suspicious records should be quarantined with error reasons, source metadata and replay information.

They should not be silently removed from analytical calculations without tracking the impact.

### 11.2 Privacy and security

Precise driver and rider locations can reveal sensitive movement patterns.

I would implement:

- Encryption at rest and in transit.
- Tokenization of driver and rider identifiers.
- Role-based and attribute-based access control.
- Row-level geographical access policies.
- Column-level masking.
- Restricted access to precise GPS data.
- Purpose-based retention and deletion policies.
- Audit logging and data lineage.
- Privacy-reviewed aggregation before global sharing.

For example, a Mumbai operations manager may need access to city-level driver utilization but should not automatically have access to individual rider location histories.

Geospatial aggregates with very few individuals may also require suppression or additional privacy protections.

[data-warehouse-diagram:dw-ride-governance]

### 11.3 Data deletion

When an eligible deletion request is received, the deletion workflow must cover more than the primary warehouse.

It should identify affected data across identity mappings, object storage, lakehouse tables, warehouse facts, real-time serving stores, caches, replicas and backups.

Immutable storage and Iceberg snapshots require particular attention because deleting a record from the current table view may not immediately remove it from historical files or snapshots.

Financial records subject to mandatory retention may require restricted preservation rather than deletion. The implementation must follow applicable policy and legal obligations.

## 12. Monitoring the production platform

At this scale, infrastructure monitoring alone is insufficient. I would monitor infrastructure health, pipeline behavior and business-level data correctness.

### 12.1 Operational monitoring

| Component         | Important metrics                               |
| ----------------- | ----------------------------------------------- |
| Ingestion gateway | Request throughput, errors, dropped events      |
| Kafka             | Consumer lag, ISR health, broker disk usage     |
| Flink             | Backpressure, checkpoint duration, state size   |
| Stream processing | Event-time lag, late-event percentage           |
| Iceberg           | Commit failures, small files, snapshot growth   |
| Real-time OLAP    | Ingestion delay, query P99 latency              |
| Warehouse         | Query duration, queue time, compute utilization |
| CDC               | Source replication lag and offset health        |
| Finance           | Reconciliation discrepancies                    |
| Security          | Unauthorized access and anomalous activity      |

### 12.2 Business-level monitoring

### Illustrative production monitoring dashboard

[data-warehouse-diagram:dw-ride-monitoring]

Synthetic snapshot: **1.25 million GPS observations/second**, **2.4-second operational freshness** against a ten-second target, **one minute forty-eight seconds warehouse freshness** against five minutes, and **one hundred percent reconciliation for the stated sample period**. These signals do not establish that every region, accounting period or source record is healthy; track scope, completeness, exceptions and tail latency. The pasted latency chart supplied no individual samples, so no time series is reconstructed.

### 12.3 End-to-end latency calculation

I would propagate timestamps throughout the pipeline.

```text
device_event_timestamp
gateway_received_timestamp
kafka_ingestion_timestamp
stream_processed_timestamp
storage_commit_timestamp
warehouse_available_timestamp
```

Then calculate:

**End-to-end event latency = serving-availability timestamp − original event timestamp.**

Because mobile devices can have inaccurate clocks, I would also maintain server-observed latency metrics independently.

I would alert on sustained freshness degradation and P95/P99 latency rather than monitoring average latency alone.

## 13. How would you handle production failure scenarios?

| Failure scenario                      | Impact                      | Recovery strategy                                  |
| ------------------------------------- | --------------------------- | -------------------------------------------------- |
| Driver loses connectivity             | Delayed GPS data            | Local buffering, retries and event-time processing |
| Kafka broker fails                    | Reduced ingestion capacity  | Replica failover and producer retries              |
| Flink application crashes             | Interrupted aggregation     | Restore checkpoints and replay                     |
| GPS surge overloads pipeline          | Increased ingestion lag     | Autoscaling and controlled telemetry sampling      |
| Duplicate payment received            | Incorrect collections       | Financial idempotency keys                         |
| Trip completion event missing         | Trip stuck in progress      | Source reconciliation and correction               |
| Warehouse unavailable                 | Delayed BI reporting        | Continue ingestion into Kafka and lakehouse        |
| Entire region unavailable             | Regional service disruption | Approved recovery region and failover routing      |
| Historical transformation bug         | Incorrect metrics           | Versioned transformations and isolated backfill    |
| Outdated event overwrites newer state | Incorrect live trip status  | Source-version-aware upserts                       |

An important design principle is that an analytical warehouse failure should not prevent riders from booking trips or drivers from completing them.

Operational transactions must remain independent of analytical workloads.

## 14. Major design trade-offs

| Design decision                       | Advantage                                   | Trade-off                                   |
| ------------------------------------- | ------------------------------------------- | ------------------------------------------- |
| Separate real-time OLAP and warehouse | Low latency and workload isolation          | Additional infrastructure                   |
| Store GPS in a lakehouse              | Lower storage cost and replayability        | More complex metadata maintenance           |
| Use H3 indexing                       | Efficient spatial aggregation               | Approximate geographical boundaries         |
| Partition Kafka by driver ID          | Per-driver ordering and balanced processing | Spatial aggregation requires repartitioning |
| Maintain immutable lifecycle events   | Auditability and reconstruction             | Additional storage                          |
| Maintain trip snapshots               | Simplified analytical queries               | Requires reliable incremental upserts       |
| Regional data platforms               | Low latency and smaller failure domains     | Higher operational complexity               |
| Pre-aggregate business metrics        | Fast dashboard performance                  | Reduced analytical flexibility              |
| Use streaming-first processing        | Low data latency                            | Stateful processing complexity              |
| Maintain separate financial facts     | Correct reconciliation                      | More sophisticated dimensional modeling     |
| Short GPS retention                   | Lower cost and privacy exposure             | Limited historical route reconstruction     |

## 15. Final recommended architecture

For an Uber-like platform using the AWS ecosystem, I would implement the following:

| Architecture component  | Selected technology                                |
| ----------------------- | -------------------------------------------------- |
| Regional ingestion      | Load-balanced ingestion services                   |
| Database CDC            | Debezium and transactional outbox                  |
| Event streaming         | Apache Kafka / Amazon MSK                          |
| Event serialization     | Avro / Protobuf                                    |
| Stream processing       | Apache Flink                                       |
| Geospatial indexing     | H3                                                 |
| Current driver state    | Redis / distributed KV store                       |
| Real-time analytics     | Apache Pinot                                       |
| Durable event storage   | Amazon S3                                          |
| Lakehouse format        | Apache Iceberg                                     |
| Historical processing   | Spark on EMR                                       |
| Enterprise warehouse    | Amazon Redshift                                    |
| Historical lake queries | Trino                                              |
| Workflow orchestration  | Apache Airflow                                     |
| Governance              | Glue Catalog, Lake Formation, centralized metadata |
| Monitoring              | Prometheus, Grafana, CloudWatch                    |
| Business intelligence   | Tableau / Power BI                                 |

This is a proposed technology combination based on the illustrative workload and an assumed AWS environment. Final selections would require cost analysis, regional availability checks and representative performance benchmarks.

[data-warehouse-diagram:dw-ride-aws]

## 16. Interview-ready answer

If I were answering this question in a senior data engineering or system design interview, I would summarize my approach as follows:

> I would design a ride-sharing data warehouse using a hybrid streaming and lakehouse architecture, with separate serving layers for operational analytics and historical reporting.
>
> I would use a fact constellation schema with conformed driver, rider, vehicle, location, date and currency dimensions. Separate fact tables would represent trips, driver assignments, lifecycle events, payments, driver state intervals and settlements.
>
> Since GPS data can generate millions of events per second, I would ingest it using regional Kafka clusters, partitioned by driver ID, and process it using Flink. I would use H3 indexing to generate geographical demand and supply aggregates. Latest driver locations would be maintained in a distributed key-value store, operational analytics would be served through Pinot, and historical GPS observations would be stored in an Iceberg-based data lake.
>
> For trip lifecycle modeling, I would maintain immutable event facts and an accumulating snapshot trip fact. I would implement source-version-aware updates, event deduplication and periodic reconciliation to handle duplicate and out-of-order events.
>
> Driver utilization would be calculated from normalized driver state intervals rather than GPS observation counts. Financial reporting would distinguish gross bookings, payment collections, driver earnings and recognized platform revenue.
>
> For geographically distributed operations, I would deploy independent regional data platforms with a centralized governance layer. Sensitive location and identity data would remain within approved geographical boundaries, while permitted aggregates would be consolidated into a global warehouse.
>
> Finally, I would ensure scalability through workload isolation, pre-aggregation, incremental processing, partitioning, idempotent writes, monitoring, disaster recovery and policy-based data retention.

The most important principle in this design is that **a ride-sharing data warehouse is not a single database. It is a distributed analytical platform that processes different categories of data according to their volume, latency, correctness, security and business requirements.**
