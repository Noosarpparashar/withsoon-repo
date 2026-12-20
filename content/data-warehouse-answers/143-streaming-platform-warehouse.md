# Design a data warehouse for a streaming platform like Netflix.

A streaming platform like Netflix generates enormous volumes of data from content playback, user interactions, subscriptions, searches, recommendations, device activity, and application performance.

Unlike a traditional transactional data warehouse, a streaming platform's analytical architecture must handle both **high-frequency behavioral events and relatively low-frequency business transactions**, while supporting historical reporting, real-time monitoring, personalization, experimentation, and machine learning.

I would design a **lakehouse-based analytical architecture with streaming ingestion, distributed processing, a dimensional data warehouse, and a dedicated machine learning serving layer**.

The following is a proposed Netflix-like architecture for a system design interview, rather than a description of Netflix's actual internal implementation.

## 1. Understand functional and non-functional requirements

### 1.1 Functional requirements

| Business domain | Analytical requirements                              |
| --------------- | ---------------------------------------------------- |
| Users           | Active users, demographics, retention, churn         |
| Subscriptions   | MRR, ARR, renewals, cancellations, plan upgrades     |
| Content         | Popularity, completion rate, content performance     |
| Playback        | Watch time, viewing sessions, playback failures      |
| Engagement      | DAU, MAU, binge-watching, viewing frequency          |
| Recommendations | Personalized content, ranking, impressions           |
| Devices         | Device usage, application versions, playback quality |
| Geography       | Regional popularity, subscriber growth               |
| Experimentation | A/B testing, recommendation effectiveness            |
| Finance         | Subscription revenue, refunds, profitability         |

### 1.2 Non-functional requirements

For the purpose of capacity planning, assume the following illustrative scale.

| Requirement                                 | Design assumption                           |
| ------------------------------------------- | ------------------------------------------- |
| User accounts                               | 300 million                                 |
| Daily active profiles                       | 100 million                                 |
| Peak concurrent viewers                     | 20 million                                  |
| Average daily watch time per active profile | 2 hours                                     |
| Playback heartbeat interval                 | 10 seconds                                  |
| Average event size                          | 500 bytes                                   |
| Operational dashboard freshness             | 10–60 seconds                               |
| Business dashboard freshness                | 1–5 minutes                                 |
| Financial reporting                         | Daily reconciliation                        |
| Historical retention                        | 3–7 years, depending on data classification |

The system should additionally support horizontal scalability, fault tolerance, replayability, schema evolution, data privacy, and geographically distributed ingestion.

## 2. High-level architecture

[data-warehouse-diagram:dw-view-architecture]

Proposed architecture separating high-volume event processing, historical analytics, real-time analytics, and recommendation serving.

### Technology selection

| Component                | Proposed technology                       |
| ------------------------ | ----------------------------------------- |
| Event ingestion          | Apache Kafka                              |
| Schema management        | Schema Registry with Avro or Protobuf     |
| CDC                      | Debezium / AWS DMS                        |
| Stream processing        | Apache Flink / Spark Structured Streaming |
| Object storage           | Amazon S3                                 |
| Lakehouse table format   | Apache Iceberg                            |
| Batch processing         | Spark on EMR                              |
| Data warehouse           | Redshift, Snowflake or BigQuery           |
| Interactive lake queries | Trino                                     |
| Real-time analytics      | Apache Pinot / ClickHouse                 |
| Orchestration            | Apache Airflow                            |
| Online feature store     | Redis / DynamoDB                          |
| Metadata catalog         | AWS Glue Data Catalog                     |
| Monitoring               | Prometheus, Grafana, CloudWatch           |

The important architectural decision is that **not every playback event needs to enter the traditional data warehouse**. Raw events remain in inexpensive object storage, while curated sessions and business-level aggregates are loaded into the warehouse.

## 3. How would you model users, subscriptions, content, and viewing sessions?

I would use a combination of dimensional modeling, transaction fact tables, event fact tables, accumulating snapshots, and periodic snapshots.

Because multiple business processes share common dimensions, the overall model would be a **fact constellation schema**, also known as a galaxy schema.

### 3.1 Identify the grain of each fact table

Defining the grain before choosing columns is essential.

| Fact table                       | Grain                                       |
| -------------------------------- | ------------------------------------------- |
| `fact_playback_event`            | One playback telemetry event                |
| `fact_viewing_session`           | One continuous viewing session              |
| `fact_subscription_event`        | One subscription lifecycle event            |
| `fact_subscription_daily`        | One subscription per reporting date         |
| `fact_payment_transaction`       | One financial transaction                   |
| `fact_content_engagement_daily`  | One content item, region and reporting date |
| `fact_profile_engagement_daily`  | One profile per reporting date              |
| `fact_recommendation_impression` | One recommended item displayed              |
| `fact_user_interaction`          | One user interaction                        |
| `fact_experiment_assignment`     | One subject assignment per experiment       |
| `fact_playback_quality`          | One playback session quality summary        |

### 3.2 Dimensional model

Conceptual fact constellation. Fact tables share applicable conformed dimensions; not every dimension applies to every fact.

[data-warehouse-diagram:dw-view-constellation]

### 3.3 User and profile modeling

A streaming platform must distinguish between an account and a viewing profile.

For example, one household may have a single paid subscription but five individual viewing profiles. Billing belongs to the account, whereas content preferences and viewing behavior belong primarily to profiles.

[data-warehouse-diagram:dw-view-identity]

**dim_account**

| Column              | Description                      |
| ------------------- | -------------------------------- |
| account_sk          | Surrogate key                    |
| account_id          | Business identifier              |
| signup_date         | Registration date                |
| signup_country      | Country at registration          |
| acquisition_channel | Organic, referral, advertisement |
| account_status      | Active, suspended, closed        |
| effective_from      | SCD validity start               |
| effective_to        | SCD validity end                 |
| is_current          | Current record indicator         |

**dim_profile**

| Column             | Description                  |
| ------------------ | ---------------------------- |
| profile_sk         | Surrogate key                |
| profile_id         | Unique profile identifier    |
| account_id         | Parent account identifier    |
| profile_type       | Adult or kids                |
| preferred_language | Content language preference  |
| maturity_level     | Content maturity restriction |
| created_at         | Profile creation timestamp   |
| effective_from     | Historical validity start    |
| effective_to       | Historical validity end      |
| is_current         | Current record indicator     |

I would implement Slowly Changing Dimension Type 2 for attributes whose historical values are analytically important.

However, I would not update the profile dimension every time a viewer watches a movie or changes their behavioral preferences. Frequently changing behavioral attributes belong in engagement tables or the feature store.

### 3.4 Subscription modeling

Subscription data requires both lifecycle history and point-in-time reporting.

**dim_subscription_plan**

| plan_sk | Plan     | Monthly price (illustrative) | Max resolution |
| ------- | -------- | ---------------------------- | -------------- |
| 1       | Basic    | ₹199                         | 720p           |
| 2       | Standard | ₹499                         | 1080p          |
| 3       | Premium  | ₹649                         | 4K             |

Actual price history should be modeled by market, currency, offer, and effective date.

**fact_subscription_event**

Grain: one subscription lifecycle event.

| Subscription | Event            | Previous plan | New plan |
| ------------ | ---------------- | ------------- | -------- |
| S101         | CREATED          | —             | Standard |
| S101         | UPGRADED         | Standard      | Premium  |
| S101         | RENEWED          | Premium       | Premium  |
| S101         | CANCEL_REQUESTED | Premium       | Premium  |
| S101         | EXPIRED          | Premium       | —        |

Typical lifecycle events include subscription creation, trial activation, renewal, upgrade, downgrade, payment failure, cancellation, expiration, and reactivation.

Cancellation requests and actual entitlement expiration must be represented separately. A customer may cancel today but retain access until the end of the billing cycle.

**fact_subscription_daily**

Grain: one subscription per reporting date.

| Date  | Subscription | Plan     | Active | MRR  |
| ----- | ------------ | -------- | ------ | ---- |
| Dec 1 | S101         | Standard | 1      | ₹499 |
| Dec 2 | S101         | Standard | 1      | ₹499 |
| Dec 3 | S101         | Premium  | 1      | ₹649 |
| Dec 4 | S101         | Premium  | 1      | ₹649 |

This periodic snapshot simplifies subscriber counts, churn analysis, MRR, plan distribution, subscriber growth, and retention cohorts.

MRR and active subscriber counts are **semi-additive measures**: they can be aggregated across subscribers at a particular point in time, but should not be blindly summed across dates.

### 3.5 Payment modeling

Payments must remain independent of subscription and viewing facts.

**fact_payment_transaction**

```sql
CREATE TABLE fact_payment_transaction (
    payment_transaction_id VARCHAR(100),
    subscription_id        VARCHAR(100),
    account_sk             BIGINT,
    plan_sk                BIGINT,
    transaction_ts         TIMESTAMP,
    transaction_type       VARCHAR(30),
    payment_status         VARCHAR(20),
    currency_code          VARCHAR(3),
    gross_amount           DECIMAL(18, 2),
    tax_amount             DECIMAL(18, 2),
    refund_amount          DECIMAL(18, 2),
    net_amount             DECIMAL(18, 2)
);
```

Each payment, refund, or chargeback should have its own stable, source-scoped transaction identifier. These are logical schemas: define complete non-null identity scope, uniqueness enforcement, event/session revisions and SCD joins for the selected engine. DECIMAL(18,2) illustrates two-decimal currency only; use the correct currency precision and explicit rounding. Normalize refunds/chargebacks into signed monetary effects without counting them again through a second refund field.

Cash collected, subscription recurring revenue, and recognized accounting revenue are different measures. Recognized subscription revenue may need a separate revenue fact table representing the service period.

For example, an annual subscription payment received today should not necessarily be recognized entirely as today's revenue.

### 3.6 Content modeling

A platform contains different types of content, including movies, series, seasons, episodes, trailers, and promotional videos.

I would model the playable content asset at the lowest relevant grain.

**dim_content**

| Column             | Description                 |
| ------------------ | --------------------------- |
| content_sk         | Surrogate key               |
| content_id         | Content identifier          |
| content_type       | Movie, episode, trailer     |
| title              | Content title               |
| series_id          | Parent series identifier    |
| season_number      | Season number               |
| episode_number     | Episode number              |
| release_date       | Release date                |
| duration_seconds   | Content duration            |
| original_language  | Original audio language     |
| maturity_rating    | Content classification      |
| production_country | Production country          |
| studio_id          | Production studio           |
| is_original        | Platform original indicator |

For example:

| Content ID | Content type | Series | Season | Episode |
| ---------- | ------------ | ------ | ------ | ------- |
| M101       | Movie        | —      | —      | —       |
| E201       | Episode      | S200   | 1      | 1       |
| E202       | Episode      | S200   | 1      | 2       |
| E203       | Episode      | S200   | 1      | 3       |

This allows reporting at episode, season, series, and movie levels.

#### Handling multiple genres

A movie can belong to multiple genres. Storing only one genre would lose information, while duplicating the content dimension would cause double-counting.

I would use a bridge table.

[data-warehouse-diagram:dw-view-genre]

For example:

| Content ID | Genre    |
| ---------- | -------- |
| M101       | Thriller |
| M101       | Drama    |
| M101       | Crime    |

When reporting watch time by genre, define whether watch time receives full credit in each genre or is proportionally allocated. Otherwise, total genre watch time can exceed actual platform watch time.

#### Content availability and licensing

Content availability can differ by country and time period.

I would maintain a separate temporal table:

```text
content_availability
--------------------
content_id
country_code
available_from
available_to
license_type
subscription_tier
```

This is particularly important for recommendation filtering and regional content performance analysis.

### 3.7 Viewing session modeling

The viewing session fact table would be one of the most important analytical tables.

```sql
CREATE TABLE fact_viewing_session (
    viewing_session_id      VARCHAR(100),
    account_sk              BIGINT,
    profile_sk              BIGINT,
    content_sk              BIGINT,
    device_sk               BIGINT,
    geography_sk            BIGINT,

    session_start_ts        TIMESTAMP,
    session_end_ts          TIMESTAMP,

    session_duration_sec    BIGINT,
    watch_time_sec          BIGINT,
    unique_content_sec      BIGINT,
    pause_duration_sec      BIGINT,
    buffering_duration_sec  BIGINT,

    start_position_sec      BIGINT,
    end_position_sec        BIGINT,

    playback_startup_ms     BIGINT,
    buffering_count         INT,
    seek_count              INT,
    playback_error_count    INT,

    completion_flag         BOOLEAN,
    session_status          VARCHAR(20),
    session_end_reason      VARCHAR(50),

    updated_at              TIMESTAMP
);
```

Consider a user watching a 60-minute episode.

| Metric                   | Value      |
| ------------------------ | ---------- |
| Session elapsed duration | 50 minutes |
| Actual watch time        | 40 minutes |
| Paused duration          | 8 minutes  |
| Buffering duration       | 2 minutes  |
| Unique content watched   | 35 minutes |
| Total content duration   | 60 minutes |

Actual watch time and unique content coverage differ because viewers can rewind and rewatch previously viewed segments. Here played_duration_delta_ms means active wall-clock playback time; media-consumed duration needs its own counter when speed differs from 1x. Preserve millisecond or suitable decimal precision internally rather than rounding each heartbeat into the BIGINT-second summary fields. Define disjoint playback states and the exact session grain before validating elapsed = playing + pause + buffering.

### 3.8 Playback event modeling

The raw playback event table captures detailed telemetry.

```text
fact_playback_event
-------------------
event_id
event_type
event_ts
ingestion_ts
event_sequence_number
account_id
profile_id
content_id
device_id
playback_id
playback_position_ms
played_duration_delta_ms
playback_state
playback_speed
bitrate
video_resolution
network_type
country_code
application_version
schema_version
```

This extremely large logical fact table should primarily reside in the lakehouse instead of loading all heartbeat events into expensive warehouse storage.

## 4. How would you process billions of playback events?

This is the most challenging scalability requirement in a Netflix-like data platform.

A streaming application generates events throughout the viewing experience, not just when the user starts or stops watching.

### 4.1 Types of playback events

| Event            | Purpose                        |
| ---------------- | ------------------------------ |
| PLAY_START       | Playback begins                |
| HEARTBEAT        | Periodic playback progress     |
| PAUSE            | User pauses playback           |
| RESUME           | User resumes playback          |
| SEEK             | User changes playback position |
| BUFFER_START     | Buffering begins               |
| BUFFER_END       | Buffering ends                 |
| QUALITY_CHANGE   | Resolution or bitrate changes  |
| PLAY_ERROR       | Playback failure               |
| PLAY_END         | Playback terminates            |
| CONTENT_COMPLETE | Content completion             |
| APP_CLOSE        | Application closes             |

The heartbeat event generally contributes the largest proportion of event volume.

### 4.2 Estimate ingestion capacity

Assume:

- 100 million daily active viewing profiles.
- Each profile watches for an average of two hours per day.
- One heartbeat is generated every 10 seconds.
- Each event occupies approximately 500 bytes before compression.

Heartbeats per profile per day:

**Two hours × sixty minutes × sixty seconds / ten-second heartbeat = 720 heartbeats/profile/day.**

Total daily heartbeat events:

**One hundred million profiles × 720 = seventy-two billion heartbeats/day.**

Average ingestion throughput:

**Seventy-two billion / 86,400 = approximately 833,333.33 events/second average.**

Peak throughput with 20 million concurrent viewers:

**Twenty million / ten = two million events/second peak interval average.**

[data-warehouse-diagram:dw-view-capacity]

The supplied assumptions imply **720 heartbeats/profile/day**, **72 billion/day**, approximately **833,333.33/second average**, and **two million/second** at twenty million concurrent viewers. At **five hundred bytes/event**, that is **36 decimal TB/day** and **one decimal GB/second peak** before compression, replication, protocol overhead or other events. Peak is **2.4×** the daily average. Synchronized heartbeats and client reconnects can burst above the interval-average estimate, so jitter and load-test collection and recovery.

### 4.3 Regional event collectors

Clients should not publish directly to Kafka.

Instead:

[data-warehouse-diagram:dw-view-collector]

The event collector is responsible for authentication, payload validation, rate limiting, schema validation, server-side timestamps, batching, and forwarding events to Kafka.

The client should also maintain a bounded local event buffer to support temporary network disconnections.

For downloaded content viewed offline, events may be uploaded hours or days later. The pipeline must preserve the original event time rather than treating the upload time as viewing time.

### 4.4 Kafka topic design

I would separate events based on their business purpose, throughput, retention, and criticality.

| Kafka topic                | Partition key   | Purpose                    |
| -------------------------- | --------------- | -------------------------- |
| playback.events            | playback_id     | Playback telemetry         |
| user.interactions          | profile_id      | Clicks, searches, browsing |
| subscription.events        | subscription_id | Subscription lifecycle     |
| payment.events             | account_id      | Financial transactions     |
| content.cdc                | content_id      | Content metadata           |
| recommendation.impressions | profile_id      | Recommendation exposure    |
| device.telemetry           | device_id       | Application health         |

For playback events, `playback_id` is a suitable partition key because it preserves Kafka append order for a particular playback instance and generally provides high cardinality.

It does not guarantee chronological event-time order when clients retry or upload delayed events. Sequence numbers and event timestamps are still necessary.

Using `content_id` as the partition key could create severe data skew when a popular movie or series is released.

### 4.5 Kafka capacity planning

Assume the benchmarked sustainable throughput of a Kafka partition is 5 MB/s under the required replication and acknowledgment settings.

At peak throughput:

**One thousand MB/second / five MB/second per logical partition = two hundred partitions before headroom.**

However, sizing exactly for peak leaves no operational headroom.

At a target utilization of 60%:

**Ceiling(one thousand / (five × 0.6)) = 334 logical partitions at sixty-percent target utilization.**

I would initially benchmark approximately 400–600 logical playback partitions as a global workload starting estimate, then size every regional cluster from its own peak and approved failover load. Merely dividing the global count evenly across regions does not establish regional or availability-zone failure capacity.

| Configuration            | Illustrative starting point |
| ------------------------ | --------------------------- |
| Playback partitions      | 400–600                     |
| Replication factor       | 3                           |
| Producer acknowledgments | all                         |
| Minimum ISR              | 2                           |
| Idempotent producer      | Enabled                     |
| Compression              | LZ4 or Zstandard            |
| Kafka retention          | 24–72 hours                 |
| Availability zones       | 3                           |

With replication factor three, the simplified peak model writes one leader copy plus two follower copies: approximately **three GB/second aggregate replicated writes**, including approximately **two GB/second follower payload transfer**, before compression and overhead. Consumer egress, remote replication and recovery are additional. Replication factor is a topic/admin setting and minimum ISR is a durability constraint. Producer idempotence protects supported retries, not business-event uniqueness or arbitrary external writes. [Kafka producer semantics](https://kafka.apache.org/41/configuration/producer-configs/).

Broker sizing must also account for consumer traffic, replica recovery, network bandwidth, disk capacity, and the loss of a broker or availability zone.

These partition counts are starting estimates, not production guarantees. Actual capacity must be established through representative load tests.

[data-warehouse-diagram:dw-view-kafka]

### 4.6 Stream processing architecture

I would use Flink or Spark Structured Streaming to process Kafka events continuously.

[data-warehouse-diagram:dw-view-streams]

| Requirement                  | Flink                        | Spark Structured Streaming                 |
| ---------------------------- | ---------------------------- | ------------------------------------------ |
| Very low latency             | Excellent fit                | Micro-batch latency is often acceptable    |
| Stateful sessionization      | Strong                       | Strong                                     |
| Event-time timers            | Fine-grained                 | Supported through stateful processing APIs |
| Large-scale batch processing | Supported                    | Strong ecosystem                           |
| Unified batch and streaming  | Supported                    | Excellent fit                              |
| Existing Spark ecosystem     | Additional operational stack | Easier integration                         |

I would prefer Flink for complex stateful playback processing and sub-minute operational metrics, while using Spark for large historical transformations, reconciliation, and feature generation.

If a five-minute freshness SLA were sufficient, Spark Structured Streaming could simplify the architecture by reducing the number of processing frameworks.

### 4.7 Handle duplicates and exactly-once outcomes

Duplicates can occur because of client retries, producer retries, consumer restarts, network failures, and replay operations.

Each event should contain a globally unique `event_id`, generated once and reused during retries.

```json
{
  "event_id": "evt-981234",
  "playback_id": "pb-55001",
  "sequence_number": 125,
  "event_type": "HEARTBEAT",
  "event_ts": "2026-12-13T10:00:10Z",
  "profile_id": "P101",
  "content_id": "E201",
  "played_duration_delta_ms": 10000,
  "playback_position_ms": 610000
}
```

I would implement the following controls:

- Kafka idempotent producers to reduce transport-level duplicates.
- Event ID and sequence-based deduplication in the stream processor.
- Checkpointed offsets and processing state.
- Transactional or idempotent downstream writes.
- Historical deduplication during batch reconciliation.
- Deterministic session identifiers and versioned session updates.

Kafka producer idempotence alone does not guarantee end-to-end exactly-once processing.

Also, maintaining an in-memory deduplication record for every event is impractical at 72 billion events per day. I would use bounded deduplication state, sequence tracking per playback instance, and persistent reconciliation for events outside the streaming deduplication window.

[data-warehouse-diagram:dw-view-replay]

### 4.8 Schema evolution and malformed events

I would use Avro or Protobuf with schema compatibility checks.

For example, a new application version might introduce:

```text
playback_speed
audio_language
subtitle_language
```

These fields should be introduced in a backward-compatible manner, using appropriate defaults or nullable fields.

Malformed records should be quarantined with their source topic, partition, offset, error category, schema version, and original payload where privacy rules permit.

A malformed telemetry event can be quarantined while valid records continue, with monitored error-rate thresholds that stop publication when the contract is materially broken. Track raw accepted events, deduplicated accepted events, quarantine and late-correction populations separately so missing client data is not hidden by apparently healthy processing.

## 5. How would you calculate watch time and engagement metrics?

Calculating accurate watch time is significantly more complicated than subtracting the playback start timestamp from the end timestamp.

### 5.1 Different definitions of watch time

| Metric                  | Definition                                          |
| ----------------------- | --------------------------------------------------- |
| Elapsed session time    | Session end minus session start                     |
| Actual watch time       | Wall-clock time during active playback              |
| Content consumed        | Media duration played, including repeated segments  |
| Unique content coverage | Distinct portions of the content watched            |
| Pause duration          | Time spent paused                                   |
| Buffering duration      | Time spent waiting for playback                     |
| Completion rate         | Unique content coverage divided by content duration |

These measures must be stored separately because they answer different business questions.

### 5.2 Example playback sequence

### Viewing activity over a 50-minute session

[data-warehouse-diagram:dw-view-watch]

Of the fifty elapsed minutes, **forty are active playback (eighty percent)**, **eight paused (sixteen percent)** and **two buffering (four percent)**.

The user spent 50 minutes in the viewing session but actually watched content for only 40 minutes.

### 5.3 Heartbeat-based watch time calculation

The preferred approach is for the playback client to report actual active playback duration since the previous event.

| Event      | Playback position | Active playback delta |
| ---------- | ----------------- | --------------------- |
| PLAY_START | 0 seconds         | 0 seconds             |
| HEARTBEAT  | 10 seconds        | 10 seconds            |
| HEARTBEAT  | 20 seconds        | 10 seconds            |
| PAUSE      | 25 seconds        | 5 seconds             |
| RESUME     | 25 seconds        | 0 seconds             |
| HEARTBEAT  | 35 seconds        | 10 seconds            |
| SEEK       | 600 seconds       | 0 seconds             |
| HEARTBEAT  | 610 seconds       | 10 seconds            |
| PLAY_END   | 615 seconds       | 5 seconds             |

Actual watch time:

**Ten + ten + five + ten + ten + five = fifty seconds of active playback.**

The final playback position is 615 seconds, but the user has watched only 50 seconds.

Therefore:

```text
Watch time ≠ Final playback position
Watch time ≠ Session end time - Session start time
```

The processing pipeline should validate client-reported duration against monotonic playback counters, elapsed time, playback state, sequence numbers, and reasonable heartbeat bounds.

### 5.4 Calculate watch time using SQL

After events have been validated and deduplicated:

```sql
SELECT
    profile_id,
    content_id,
    playback_id,
    SUM(played_duration_delta_ms) / 1000.0
        AS watch_time_seconds
FROM silver_playback_events
WHERE event_date = DATE '2026-12-13'
  AND played_duration_delta_ms >= 0
GROUP BY
    profile_id,
    content_id,
    playback_id;
```

This query produces playback-level contributions grouped by the event row date after validation and deduplication; it does not split a delta interval at midnight. A heartbeat received or timestamped just after midnight may describe playback on both dates. For calendar-day watch time, use validated interval start/end or client active counters with a documented allocation policy, split at the reporting timezone boundary, then aggregate session-day facts. If exact interval coverage is unavailable, disclose the allocation as an estimate rather than inferring active time from a gap between sparse events.

The resulting metrics are stored in `fact_viewing_session`.

For daily reporting, I would additionally maintain session-day facts that allocate active viewing intervals to the correct calendar date.

### 5.5 Handle rewinds, seeks, and playback speed

Consider a user watching a 60-minute movie:

| Viewing action                   | Time       |
| -------------------------------- | ---------- |
| Watches minute 0–20              | 20 minutes |
| Rewinds and watches minute 10–20 | 10 minutes |
| Skips to minute 40               | 0 minutes  |
| Watches minute 40–50             | 10 minutes |

The total watch time is 40 minutes.

However, unique content coverage is only 30 minutes because the second interval overlaps with the first.

### Unique content coverage

[data-warehouse-diagram:dw-view-coverage]

For the supplied sixty-minute content: active viewing totals **forty minutes**, while the union of content intervals **[zero,twenty)** and **[forty,fifty)** is **thirty minutes**, or **fifty percent coverage**. Replaying [ten,twenty) increases watch time but not unique coverage.

Unique content coverage can be calculated using interval merging or bitmap-based representations.

For playback at 2x speed, a viewer may consume 20 minutes of media in 10 minutes of wall-clock watch time. Both metrics should be available independently.

### 5.6 Content completion rate

One possible business definition is that a user completes a movie or episode after watching at least 90% of its eligible duration.

**Coverage percentage = unique eligible content seconds watched / eligible content duration × one hundred.**

The eligible duration may exclude opening credits, closing credits, or other segments according to the business definition.

Completion can also occur across multiple sessions and devices. Therefore, content completion should be calculated at the profile-content level, not exclusively within individual sessions.

### 5.7 Key engagement metrics

| Metric                   | Calculation                                                  |
| ------------------------ | ------------------------------------------------------------ |
| DAU                      | Distinct active profiles per day                             |
| WAU                      | Distinct active profiles in seven days                       |
| MAU                      | Distinct active profiles in 30 days                          |
| Stickiness               | DAU divided by MAU                                           |
| Total watch hours        | Total watch seconds / 3,600                                  |
| Average watch time       | Total watch time / active viewers                            |
| Session frequency        | Sessions / active profiles                                   |
| Average session duration | Total session duration / sessions                            |
| Content completion rate  | Completed viewing units / started viewing units              |
| Binge-watching rate      | Viewers meeting a defined binge criterion / eligible viewers |
| Search conversion rate   | Searches resulting in playback / searches                    |
| Recommendation CTR       | Clicked impressions / eligible impressions                   |
| Retention rate           | Returning cohort members / original cohort size              |
| Rebuffering ratio        | Buffering time / (playing time + buffering time)             |

The semantic layer must explicitly distinguish account-level metrics from profile-level metrics.

For example, a household with five active profiles represents one active subscription account but potentially five active viewers.

[data-warehouse-diagram:dw-view-engagement]

### 5.8 Daily engagement data mart

A daily profile-level table can significantly improve dashboard performance.

```text
fact_profile_engagement_daily
-----------------------------
report_date
profile_id
account_id
total_watch_seconds
total_sessions
movies_started
episodes_started
contents_completed
search_count
recommendation_clicks
active_flag
```

DAU and watch time can then be calculated without scanning billions of playback events, provided the mart contains one canonical row per profile/report date (plus an explicitly defined region/version scope when required). The active flag must have one agreed business definition. Counting DISTINCT profiles does not protect the SUM from duplicate mart rows.

```sql
SELECT
    report_date,
    COUNT(DISTINCT profile_id) AS dau,
    SUM(total_watch_seconds) / 3600.0
        AS total_watch_hours,
    SUM(total_watch_seconds) / 60.0
        / NULLIF(COUNT(DISTINCT profile_id), 0)
        AS avg_watch_minutes
FROM fact_profile_engagement_daily
WHERE active_flag = TRUE
GROUP BY report_date;
```

Daily distinct counts cannot be summed to calculate monthly distinct users. MAU must be calculated from distinct profile identities over the monthly period or using mergeable approximate distinct-count sketches.

## 6. How would you sessionize viewing activity?

Sessionization is the process of converting individual events into meaningful viewing sessions.

This is a particularly important interview topic because sessionization involves distributed processing, event time, out-of-order events, state management, deduplication, and incremental updates.

### 6.1 Different types of sessions

| Session type        | Meaning                                                      |
| ------------------- | ------------------------------------------------------------ |
| Application session | From opening the application until closing or inactivity     |
| Playback session    | One playback instance for a content item                     |
| Viewing session     | A continuous period of viewing activity                      |
| Binge session       | Multiple episodes watched within a defined engagement period |

For example, a user might open the application, browse for 10 minutes, watch three episodes, and close the application.

That could represent one application session, three playback sessions, and one binge session.

These should not be treated as interchangeable concepts.

[data-warehouse-diagram:dw-view-session-types]

### 6.2 Preferred approach: client-generated playback identifiers

When the user starts playing content, the playback service or client generates a stable `playback_id`.

All events related to that playback instance carry the same identifier.

```text
playback_id = PB1001

PLAY_START
HEARTBEAT
HEARTBEAT
PAUSE
RESUME
HEARTBEAT
PLAY_END
```

This provides an explicit grouping mechanism and is generally more reliable than inferring playback sessions solely from timestamps.

However, a long pause, application crash, or missing playback-end event may still require timeout-based session finalization.

### 6.3 Inactivity-based sessionization

When explicit session identifiers are unavailable or when creating higher-level engagement sessions, I would use an inactivity threshold.

Assume a 30-minute inactivity threshold.

### Sessionization using a 30-minute inactivity gap

Simplified event timeline, not drawn to time scale. Intermediate heartbeats are omitted.

[data-warehouse-diagram:dw-view-sessions]

A new inferred session starts whenever the inactivity gap exceeds 30 minutes. The threshold is a product definition, not a universal streaming industry standard.

### 6.4 Sessionization using SQL window functions

Suppose we have the following event data:

| Profile | Device | Content | Event time |
| ------- | ------ | ------- | ---------- |
| P101    | D1     | M101    | 10:00      |
| P101    | D1     | M101    | 10:05      |
| P101    | D1     | M101    | 10:20      |
| P101    | D1     | M101    | 11:15      |
| P101    | D1     | M101    | 11:30      |

The four SQL fragments below form **one query when concatenated in order**; the intermediate CTE fragments are not standalone statements. The source must already be deduplicated and limited to an intentional recomputation scope with preceding-session context. A naive date-only read can invent a new session at its left boundary.

**Step 1: Identify the previous event.**

```sql
WITH previous_events AS (
    SELECT
        profile_id,
        device_id,
        content_id,
        event_id,
        event_ts,
        played_duration_delta_ms,

        LAG(event_ts) OVER (
            PARTITION BY
                profile_id,
                device_id,
                content_id
            ORDER BY event_ts, event_id
        ) AS previous_event_ts

    FROM silver_playback_events
),
```

**Step 2: Identify session boundaries.**

```sql
session_boundaries AS (
    SELECT *,
        CASE
            WHEN previous_event_ts IS NULL THEN 1
            WHEN event_ts >
                 previous_event_ts + INTERVAL '30 minutes'
                THEN 1
            ELSE 0
        END AS new_session_flag
    FROM previous_events
),
```

**Step 3: Generate session numbers.**

```sql
numbered_sessions AS (
    SELECT *,
        SUM(new_session_flag) OVER (
            PARTITION BY
                profile_id,
                device_id,
                content_id
            ORDER BY event_ts, event_id
            ROWS BETWEEN UNBOUNDED PRECEDING
                     AND CURRENT ROW
        ) AS session_number
    FROM session_boundaries
)
```

**Step 4: Aggregate session-level metrics.**

```sql
SELECT
    profile_id,
    device_id,
    content_id,
    session_number,
    MIN(event_ts) AS session_start,
    MAX(event_ts) AS session_end,
    COUNT(*) AS event_count,
    SUM(played_duration_delta_ms) / 1000.0
        AS watch_time_seconds
FROM numbered_sessions
GROUP BY
    profile_id,
    device_id,
    content_id,
    session_number;
```

Output:

| Profile | Session | Start | End   |
| ------- | ------- | ----- | ----- |
| P101    | 1       | 10:00 | 10:20 |
| P101    | 2       | 11:15 | 11:30 |

This is a simplified timestamp-based sessionization example. Production processing must also consider explicit playback boundaries, simultaneous playback instances, content changes, and events crossing processing partitions.

Session numbers derived from cumulative sums can change when older events arrive. They should not be treated as permanent business identifiers without a stable mapping and correction strategy. The SQL uses a strict greater-than gap: exactly thirty minutes stays in the existing inferred session. Equal event timestamps use event_id only as a deterministic tie-break, not as proof of business chronology. Use explicit playback IDs and a comparable per-instance sequence when the product requires playback-boundary semantics.

### 6.5 Streaming sessionization

At billions of events per day, repeatedly executing a global SQL window operation over all historical events would be extremely expensive.

Instead, I would maintain keyed streaming state.

```text
Key: playback_id

State:
    profile_id
    content_id
    session_start_time
    last_event_time
    highest_sequence_number
    watch_time
    pause_duration
    buffering_duration
    session_status
```

When a new event arrives, the processor retrieves playback state, validates and deduplicates it, updates metrics/timers, and emits a provisional or final revision. highest_sequence_number alone is not enough: receiving sequence 125 before 124 must not cause a valid unseen 124 to be discarded. Track bounded seen ranges/gaps or a reorder buffer, enforce stable event/sequence identities, and reconcile events outside the retained scope. Incremental outputs need deterministic keys and monotonically comparable revision/fencing rules so a replay cannot add a whole session twice or overwrite a newer correction with an old one.

Stateful session processing. Intermediate updates may be published before a session is finalized.

[data-warehouse-diagram:dw-view-state]

At peak, state may need to be maintained for tens of millions of playback instances. The state backend, checkpoint storage, recovery times, and state expiration policies must be capacity-tested.

### 6.6 Handling late-arriving and out-of-order events

Consider:

| Event      | Event time | Arrival time |
| ---------- | ---------- | ------------ |
| PLAY_START | 10:00      | 10:00        |
| HEARTBEAT  | 10:10      | 10:10        |
| PLAY_END   | 10:20      | 10:20        |
| HEARTBEAT  | 10:15      | 10:25        |

If the pipeline processes only arrival order, the last heartbeat might incorrectly create a new session or be discarded.

I would use event-time processing and watermarks.

An illustrative policy would be:

| Event delay        | Processing strategy                   |
| ------------------ | ------------------------------------- |
| Within 5 minutes   | Normal event-time processing          |
| 5 minutes–24 hours | Correction or session-upsert pipeline |
| Beyond 24 hours    | Historical reconciliation or backfill |

A watermark is based on observed event-time progress and helps supported operators clean state/finalize results; it is not a wall-clock schedule or an automatic DLQ router. The delay bands above are a chosen routing policy, not guaranteed engine behavior. Define exact inclusive boundaries, retain raw data, and implement the correction route explicitly. Session-gap duration, event-time watermark delay and processing-time inactivity timers have different meanings; if event time stops advancing, idle cleanup must be designed separately. [Spark watermark and state semantics](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html).

For low-latency dashboards, provisional session metrics can be emitted immediately, followed by corrected or finalized results.

[data-warehouse-diagram:dw-view-late]

### 6.7 Missing PLAY_END events

A user may disconnect from the internet, force-close the application, lose power, or experience a device crash.

Therefore, relying exclusively on `PLAY_END` is incorrect.

If no new heartbeat arrives within the configured timeout, I would finalize the playback session based on the last confirmed activity.

```text
session_end_reason = INACTIVITY_TIMEOUT
```

The timeout should not be added to actual watch time.

For example, if the last confirmed playback event was at 10:20 and the timeout fires at 10:50, the system must not automatically count those additional 30 minutes as viewing time.

### 6.8 Sessions spanning midnight

Consider a viewing session running from 11:30 PM to 12:30 AM.

The viewing session should remain a single logical session, but daily engagement reporting should allocate viewing intervals across both dates.

| Reporting date | Watch time, assuming continuous playback |
| -------------- | ---------------------------------------- |
| December 12    | 30 minutes                               |
| December 13    | 30 minutes                               |

Store all canonical timestamps in UTC, and derive reporting dates using the appropriate market or user timezone.

This is particularly important for geographically distributed streaming platforms.

[data-warehouse-diagram:dw-view-midnight]

## 7. How would you support recommendation systems?

A recommendation system is one of the primary consumers of a streaming platform's analytical data.

The data warehouse provides historical behavioral data, while the streaming platform provides recent user activity.

However, I would not use the data warehouse directly to serve recommendations to millions of concurrent viewers. Recommendation serving requires a separate low-latency architecture.

### 7.1 Recommendation architecture

The architecture combines historical features, real-time behavioral features, content embeddings, candidate retrieval, ranking models, and business constraints.

[data-warehouse-diagram:dw-view-recommendations]

### 7.2 Collect recommendation-related events

Playback history alone is insufficient for building effective recommendations.

The system should also capture browsing, exposure, search, and interaction events.

| Event              | Recommendation signal          |
| ------------------ | ------------------------------ |
| CONTENT_IMPRESSION | Content was displayed          |
| CONTENT_CLICK      | User showed interest           |
| SEARCH             | User expressed explicit intent |
| PLAY_START         | User selected content          |
| PLAY_COMPLETE      | Strong engagement signal       |
| WATCH_TIME         | Degree of engagement           |
| THUMBS_UP          | Explicit positive feedback     |
| THUMBS_DOWN        | Explicit negative feedback     |
| ADD_TO_LIST        | Future viewing intent          |
| SKIP               | Possible negative signal       |
| ABANDON_PLAYBACK   | Possible dissatisfaction       |

An impression without a click may be useful as a training signal, but it is not necessarily evidence that the user dislikes the content.

The title might have appeared below the visible screen area or in a poor ranking position.

### 7.3 Recommendation impression fact table

```sql
CREATE TABLE fact_recommendation_impression (
    impression_id       VARCHAR(100),
    recommendation_id   VARCHAR(100),
    request_id          VARCHAR(100),
    profile_id          VARCHAR(100),
    content_id          VARCHAR(100),
    impression_ts       TIMESTAMP,
    recommendation_row  VARCHAR(100),
    display_position    INT,
    model_version       VARCHAR(50),
    experiment_id       VARCHAR(100),
    experiment_variant  VARCHAR(50),
    prediction_score    DOUBLE PRECISION
);
```

Grain: one recommended content item actually displayed to a user.

I would separately capture whether the recommendation was generated, rendered, and visible to the viewer.

This allows the data team to measure recommendation effectiveness, ranking position bias, model-version performance, personalization effectiveness, and A/B test results.

Clicks and subsequent playback events should carry appropriate recommendation or attribution identifiers so they can be associated with the original recommendation.

### 7.4 User feature engineering

I would calculate user features from multiple historical time windows.

| Feature                  | Example          |
| ------------------------ | ---------------- |
| watch_minutes_7d         | 720              |
| watch_minutes_30d        | 2,400            |
| preferred_genre          | Thriller         |
| comedy_watch_ratio       | 0.25             |
| preferred_language       | Hindi            |
| avg_session_minutes      | 45               |
| completion_rate_30d      | 0.82             |
| days_since_last_watch    | 1                |
| episodes_watched_7d      | 12               |
| weekend_watch_ratio      | 0.65             |
| preferred_device         | Smart TV         |
| recent_content_embedding | Numerical vector |

For example, genre affinity can be calculated from historical watch time.

### User P101 — genre affinity

[data-warehouse-diagram:dw-view-affinity]

Illustrative thirty-day distribution:

| Genre | Allocated affinity share |
| --- | --- |
| Thriller | forty-five percent |
| Drama | thirty percent |
| Comedy | fifteen percent |
| Documentary | seven percent |
| Animation | three percent |

The shares total one hundred percent. This assumes an approved allocation/normalization rule for multi-genre titles. It is a separate illustration from the earlier feature table, whose comedy_watch_ratio is 0.25; those values must not be combined as the same feature snapshot.

The recommendation system can use this distribution to generate and rank potentially relevant content.

### 7.5 Content feature engineering

Content features may include genres, language, cast, director, release year, maturity rating, content duration, regional popularity, completion rate, recent trending score, and semantic embeddings generated from content metadata.

Example:

```text
content_id: M101
genre: Thriller
language: Hindi
duration: 120 minutes
completion_rate_7d: 0.78
popularity_score: 0.92
embedding: [0.12, -0.45, 0.78, ...]
```

Content embeddings allow the recommendation system to identify similarities even when explicit metadata differs.

### 7.6 Recommendation algorithms

I would support multiple candidate-generation and ranking approaches rather than relying on one algorithm.

| Technique               | Purpose                                                          |
| ----------------------- | ---------------------------------------------------------------- |
| Collaborative filtering | Recommend content watched by similar users                       |
| Content-based filtering | Recommend content similar to previously watched titles           |
| Matrix factorization    | Learn latent user and content preferences                        |
| Two-tower models        | Learn user and content embeddings for efficient retrieval        |
| Sequential models       | Predict the next likely viewing action                           |
| Popularity-based models | Recommend trending or broadly popular titles                     |
| Learning-to-rank        | Rank candidates using multiple behavioral and contextual signals |

For a large platform, recommendation serving could follow a multi-stage architecture.

### Recommendation candidate funnel

[data-warehouse-diagram:dw-view-funnel]

Candidate retrieval → eligibility filtering → ranking → final policy/availability checks → presentation and exposure logging. The pasted funnel provides no exact candidate counts, so none are invented.

Candidate retrieval should reduce the search space before applying computationally expensive ranking models.

Final filtering must enforce regional licensing, subscription entitlements, parental restrictions, content availability, and previously blocked content.

### 7.7 Offline and online feature stores

The recommendation platform should maintain two feature storage layers.

| Characteristic      | Offline feature store                  | Online feature store    |
| ------------------- | -------------------------------------- | ----------------------- |
| Purpose             | Model training and historical analysis | Real-time inference     |
| Storage             | Iceberg / Parquet / warehouse          | Redis / DynamoDB        |
| Data volume         | TBs to PBs                             | Smaller serving dataset |
| Access pattern      | Large batch scans                      | Key-value lookups       |
| Latency             | Seconds to minutes                     | Milliseconds            |
| Historical versions | Required                               | Usually latest values   |
| Example             | User behavior over 180 days            | Current user affinity   |

The offline feature store supports point-in-time correct model training, while the online feature store supports low-latency retrieval of recent user features.

[data-warehouse-diagram:dw-view-features]

#### Avoid training-serving skew

Suppose the training pipeline defines `watch_minutes_7d` using finalized events, while the online pipeline defines it using raw events that include duplicates.

The model may perform well during offline evaluation but poorly in production.

To prevent this, feature definitions should be centrally versioned, consistent between streaming and batch processing, and monitored for discrepancies.

### 7.8 Prevent data leakage during model training

Assume a recommendation was generated on December 1.

The model must use only features that were available when that recommendation was generated.

```text
December 1, 10:00 — Recommendation generated
December 1, 10:05 — User clicks recommendation
December 1, 11:00 — User finishes movie
December 2        — User watches another movie
```

The training feature vector for the recommendation at 10:00 must not include events from 10:05, 11:00, or December 2.

Those subsequent events can serve as labels, but not as input features for that historical prediction.

I would implement point-in-time joins using feature event/effective time and the time each revision became available to serving. Capture feature/model versions and actual consumed vectors where reproducibility requires them; a later backfill with an old event timestamp is still future knowledge for an earlier prediction. Labels need a recorded attribution/observation window and completeness cutoff. Preserve non-clicked exposure populations and account for presentation/position bias rather than interpreting every non-click as dislike.

[data-warehouse-diagram:dw-view-leakage]

### 7.9 Real-time personalization

Suppose a viewer generally watches comedy but has just watched three thriller episodes.

The historical recommendation model may still classify the user as a comedy viewer. Recent behavioral events allow the platform to adjust recommendations toward thrillers.

I would maintain separate feature groups.

| Feature type                  | Refresh frequency |
| ----------------------------- | ----------------- |
| Long-term content preferences | Daily             |
| Seven-day genre affinity      | Hourly or daily   |
| Recently watched content      | Seconds           |
| Current session interactions  | Seconds           |
| Trending content              | Every few minutes |
| Continue-watching position    | Seconds           |
| Subscription entitlement      | Event-driven      |

**Continue watching** is primarily an operational serving requirement. The latest resume position should be maintained in a low-latency state store rather than retrieved through expensive warehouse queries.

### 7.10 Recommendation evaluation and experimentation

I would maintain an experimentation data mart containing experiment assignments, recommendation exposures, interaction outcomes, and subsequent engagement.

| Metric                    | Purpose                                  |
| ------------------------- | ---------------------------------------- |
| CTR                       | Recommendation attractiveness            |
| Play-through rate         | Whether recommendations lead to playback |
| Watch time per impression | Engagement generated by recommendations  |
| Completion rate           | Relevance and satisfaction proxy         |
| Retention                 | Long-term customer engagement            |
| Diversity                 | Variety of recommended content           |
| Coverage                  | Proportion of catalog being recommended  |
| Inference latency         | Recommendation service performance       |

The objective should not be to maximize clicks or watch time alone. Recommendations should also account for explicit user preferences, satisfaction, diversity, and long-term retention.

Experiment assignment should be stable at the chosen randomization grain, such as account or profile, and exposure and outcome facts must be joined using consistent attribution rules.

## 8. How would you optimize long-term storage costs?

At Netflix-like scale, storage cost optimization is a fundamental architectural requirement.

Keeping every raw playback event indefinitely inside a traditional warehouse would be unnecessarily expensive.

### 8.1 Estimate long-term data volume

From the earlier capacity calculations:

| Period              | Raw heartbeat data |
| ------------------- | ------------------ |
| One day             | 36 TB              |
| One month (30 days) | 1.08 PB            |
| One year            | 13.14 PB           |
| Three years         | 39.42 PB           |
| Seven years         | 91.98 PB           |

This excludes all non-heartbeat events, derived datasets, replicas, backups, and snapshots.

[data-warehouse-diagram:dw-view-storage]

Even if compression reduces the physical data volume substantially, indefinite retention would still create a very large storage footprint.

### 8.2 Implement a multi-tier storage architecture

[data-warehouse-diagram:dw-view-tiers]

**Hot:** seconds-to-days serving in Kafka, Redis, real-time OLAP and active warehouse tables. **Warm:** days-to-months recent sessions, investigations and training in lakehouse/warehouse tables. **Cold:** months-to-years compressed historical object data. **Archive:** rarely accessed approved history with controlled restoration. Choose exact boundaries per dataset and retrieval SLA; the ranges describe roles rather than a universal retention schedule.

### 8.3 Define retention policies by business value

Different datasets should have different retention periods.

| Dataset                       | Illustrative retention                |
| ----------------------------- | ------------------------------------- |
| Kafka playback events         | 24–72 hours                           |
| Raw playback heartbeats       | 30–90 days                            |
| Raw playback error events     | 6–12 months                           |
| Curated playback events       | 90 days–1 year                        |
| Viewing session facts         | 2–3 years                             |
| Profile engagement aggregates | 1–3 years, subject to privacy policy  |
| Anonymized content aggregates | 3–7 years                             |
| Recommendation impressions    | 6–12 months                           |
| Historical ML features        | 6–12 months                           |
| Financial transactions        | Applicable statutory retention period |

A financial transaction may need to be retained for regulatory reasons, while a playback heartbeat from five years ago may have almost no business value.

The final retention periods must be approved based on legal obligations, privacy requirements, analytical needs, and model training requirements.

### 8.4 Use aggregate tables to reduce storage volume

Instead of storing hundreds of heartbeat events per viewing session indefinitely, consolidate them into session-level and daily-level facts.

Consider the following assumptions:

- 72 billion heartbeat events per day.
- 300 million viewing sessions per day.
- 500 bytes per heartbeat.
- 400 bytes per session summary.

| Data representation       | Rows per day | Logical data size |
| ------------------------- | ------------ | ----------------- |
| Raw heartbeat events      | 72 billion   | 36 TB             |
| Viewing session summaries | 300 million  | 120 GB            |
| Daily profile summaries   | 100 million  | 40 GB             |

A session-level representation can be approximately 300 times smaller than raw heartbeat data under these assumptions.

### Daily data volume comparison

[data-warehouse-diagram:dw-view-aggregation]

Using decimal units: **thirty-six TB/day raw heartbeats**, **120 GB/day session summaries**, and **forty GB/day profile summaries**. The forty-GB profile figure additionally assumes four hundred bytes per daily profile row. Raw-to-session size is **three hundred to one** and raw-to-profile size **nine hundred to one**; compression and additional copies are excluded.

However, aggregation is lossy. Once raw heartbeat events are deleted, the platform cannot reconstruct every historical playback transition.

The retention policy must therefore preserve raw data for the period during which investigation and reprocessing are reasonably required.

### 8.5 Illustrative storage cost estimate

[data-warehouse-diagram:dw-view-cost]

Given **thirty-six decimal TB/day**, assumed **four-to-one compression**, and **ninety-day retention**, steady-state storage is **810 TB / 810,000 GB**. A hypothetical **USD 0.023 per GB-month** reproduces the supplied **USD 18,630/month** and **USD 223,560/year**. Compression saves **seventy-five percent** relative to the uncompressed baseline. The unit price is an explicit assumption inferred from the supplied totals, not a current provider quote. Requests, replication, compute, backups, retrieval and early-deletion charges are excluded.

### 8.6 Use columnar storage and compression

I would use Parquet with an appropriate compression codec.

| Technique           | Benefit                                       |
| ------------------- | --------------------------------------------- |
| Parquet             | Column pruning and efficient analytical scans |
| Zstandard           | High compression efficiency                   |
| Snappy              | Fast compression and decompression            |
| Dictionary encoding | Efficient repeated identifiers                |
| Run-length encoding | Efficient repeated values                     |
| Predicate pushdown  | Reduced data scanning                         |

Playback events contain many repeated attributes such as content IDs, application versions, event types, countries, device types, resolutions, and network types.

These characteristics make columnar compression particularly effective, although actual compression ratios must be benchmarked.

### 8.7 Partitioning strategy

For raw playback events, I would partition primarily by event date and hour.

```text
s3://streaming-lake/bronze/playback_events/
    event_date=2026-12-13/
        hour=10/
        hour=11/
        hour=12/
```

For geographically isolated datasets, separate regional tables or storage locations may be appropriate.

An illustrative Iceberg partition specification would be:

```sql
PARTITIONED BY (
    hours(event_ts)
)
```

The revised Iceberg example uses only hours(event_ts), since the hour transform already includes the date. The preceding S3 directory tree is an illustrative raw layout; Iceberg uses catalog/manifest metadata and hidden partitioning rather than relying on manually interpreted directory names. Do not assume identical partition syntax or native-table behavior in Redshift, Snowflake and BigQuery.

For very large tables, I could additionally evaluate bucketing by `playback_id` or `profile_id`, depending on common query and update patterns.

I would avoid directly partitioning by high-cardinality attributes such as account ID, profile ID, content ID, or session ID. That would risk generating millions of partitions and small files.

### 8.8 File compaction and Iceberg maintenance

Streaming pipelines frequently generate small files.

Millions of small Parquet files can cause excessive metadata operations, poor scan performance, object-storage request overhead, and inefficient distributed query execution.

I would implement scheduled, engine-compatible maintenance jobs. Snapshot expiration and orphan cleanup have different reachability rules: retain needed branches/tags, consumer replay and in-flight writes, and choose cleanup grace periods longer than the longest relevant write/recovery operation. Deleting files by age alone is unsafe. Retained snapshots or object versions may also preserve deleted personal data, so privacy cleanup must include their governed lifecycle. [Iceberg maintenance guidance](https://iceberg.apache.org/docs/latest/maintenance/).

| Maintenance operation   | Purpose                          |
| ----------------------- | -------------------------------- |
| Rewrite data files      | Merge small files                |
| Rewrite manifests       | Improve metadata planning        |
| Expire snapshots        | Remove obsolete snapshot history |
| Remove orphan files     | Clean unused physical files      |
| Rewrite delete files    | Reduce merge-on-read overhead    |
| Update table statistics | Improve query optimization       |

A target file size of approximately 256–512 MiB would be a reasonable starting point for benchmarking analytical workloads.

Archiving Iceberg data requires care. Automatically transitioning active table files to a storage class requiring restoration could break normal queries. Archived data must remain accessible to the table engine or be managed through a separate archival and restoration process.

[data-warehouse-diagram:dw-view-maintenance]

### 8.9 Warehouse storage optimization

I would keep frequently accessed analytical facts and dimensions in native warehouse storage.

| Native warehouse storage       | External lakehouse storage     |
| ------------------------------ | ------------------------------ |
| Subscription facts             | Raw playback telemetry         |
| Payment transactions           | Historical detailed events     |
| Daily engagement facts         | Historical recommendation logs |
| Recent viewing sessions        | Large ML training datasets     |
| Content performance marts      | Application diagnostic events  |
| Executive reporting aggregates | Replay and backfill datasets   |

This provides fast BI performance without paying premium warehouse storage and compute costs for every historical heartbeat.

## 9. How would you separate real-time analytics from historical reporting?

Although the warehouse is central to analytics, it should not serve every operational workload.

Different workloads have different latency, accuracy, and concurrency requirements.

| Workload                     | Freshness requirement | Serving platform       |
| ---------------------------- | --------------------- | ---------------------- |
| Concurrent viewers           | Seconds               | Real-time OLAP         |
| Playback failure monitoring  | Seconds               | Real-time OLAP         |
| Trending content             | 1–5 minutes           | Streaming aggregates   |
| Continue watching            | Seconds               | Key-value store        |
| Personalized recommendations | Millisecond response  | Recommendation service |
| Daily content performance    | Minutes to hours      | Data warehouse         |
| Subscriber reporting         | Minutes to hours      | Data warehouse         |
| Financial reconciliation     | Daily                 | Data warehouse         |
| Historical model training    | Hours                 | Lakehouse              |

### 9.1 Real-time analytics

Streaming processors calculate metrics such as concurrent viewers, playback startup failures, buffering ratio, popular content, regional outage signals, and CDN performance.

For example, if a particular application version suddenly experiences increased buffering, an operational dashboard should detect the problem within seconds or minutes.

I would write these aggregations into Pinot, Druid, or ClickHouse rather than repeatedly executing large analytical queries over raw warehouse tables.

### 9.2 Historical reporting

The warehouse supports questions such as:

- Which original series generated the most viewing hours last quarter?
- What percentage of new subscribers churned within 90 days?
- Which content category correlates with higher subscriber retention?
- How did subscription revenue change across geographic markets?
- What is the completion rate of newly released episodes?

These queries generally require historical accuracy, conformed dimensions, and complex business transformations rather than second-level freshness.

### 9.3 Reconcile streaming and batch results

Both real-time and historical pipelines must use consistent metric definitions.

For example:

| Processing stage            | Watch time      |
| --------------------------- | --------------- |
| Initial real-time estimate  | 1,000,000 hours |
| Late-event corrections      | +15,000 hours   |
| Duplicate-event corrections | −2,000 hours    |
| Final reconciled watch time | 1,013,000 hours |

I would label streaming results as provisional where necessary and use finalized lakehouse or warehouse tables for official business reporting.

A shared semantic layer, common transformation logic, and automated reconciliation prevent multiple conflicting versions of the same KPI.

[data-warehouse-diagram:dw-view-reconciliation]

## 10. How would you optimize data warehouse query performance?

The warehouse should be designed for actual analytical access patterns rather than simply copying operational data structures.

### 10.1 Create purpose-built aggregate tables

```text
mart_content_performance_daily
------------------------------
report_date
content_sk
geography_sk
total_watch_seconds
unique_viewers
playback_sessions
content_starts
content_completions
buffering_seconds
```

Instead of scanning billions of playback events to answer content popularity questions, analysts query this significantly smaller table.

Common data marts would include subscriber retention, subscription revenue, regional engagement, content performance, recommendation effectiveness, and device quality of experience.

### 10.2 Choose appropriate physical organization

| Platform           | Optimization approach                                                  |
| ------------------ | ---------------------------------------------------------------------- |
| Redshift           | Date-oriented sort keys, appropriate distribution or AUTO optimization |
| Snowflake          | Micro-partition pruning, selective clustering                          |
| BigQuery           | Date partitioning and clustering on commonly filtered columns          |
| Iceberg with Trino | Partition pruning, file statistics, compaction and appropriate sorting |

For example, if most engagement queries filter by reporting date and group by content and country, physical organization should favor that access pattern.

### 10.3 Avoid double-counting across facts

Suppose an account pays ₹649 per month and generates 100 viewing sessions.

Joining the payment fact directly with the viewing session fact by account ID creates 100 copies of the payment.

**₹649 × one hundred joined viewing rows = ₹64,900, an incorrect repeated payment amount.**

This is incorrect.

[data-warehouse-diagram:dw-view-fanout]

The payment and viewing facts must be independently aggregated to a compatible grain before joining.

```sql
WITH collections AS (
    SELECT a.account_id, p.currency_code,
        SUM(p.net_amount) AS total_net_collections
    FROM fact_payment_transaction p
    JOIN dim_account a ON p.account_sk = a.account_sk
    WHERE p.payment_status = 'SUCCESS'
      AND p.transaction_ts >= TIMESTAMP '2026-12-01 00:00:00'
      AND p.transaction_ts <  TIMESTAMP '2027-01-01 00:00:00'
    GROUP BY a.account_id, p.currency_code
), engagement AS (
    SELECT a.account_id,
        SUM(s.watch_time_sec) / 3600.0 AS watch_hours
    FROM fact_viewing_session_day s
    JOIN dim_account a ON s.account_sk = a.account_sk
    WHERE s.report_date >= DATE '2026-12-01'
      AND s.report_date <  DATE '2027-01-01'
    GROUP BY a.account_id
)
SELECT c.account_id, c.currency_code, c.total_net_collections,
    COALESCE(e.watch_hours, 0) AS watch_hours
FROM collections c
LEFT JOIN engagement e ON c.account_id = e.account_id;
```

The revised example uses the actual fact_payment_transaction schema with an account surrogate-key lookup, and a logical fact_viewing_session_day table with one row per session/report date, account_sk and interval-allocated watch_time_sec. Both branches use the same December UTC reporting period. Account dimension keys must resolve exactly once.

The payment branch is **signed net collections**, not recognized accounting revenue: successful refund/chargeback effects must already carry the correct sign, and each currency remains separate. The same account watch_hours appears on every currency row and is non-additive across those rows. For one reporting-currency result, convert cash using approved rates before aggregation; for recognized revenue, use the service-period revenue fact instead. LEFT JOIN preserves paying accounts with no viewing, but this particular cash-anchored comparison intentionally omits viewing-only accounts.

## 11. Production considerations

### 11.1 Geographically distributed ingestion

A global streaming platform should ingest events through regional infrastructure.

[data-warehouse-diagram:dw-view-regional]

Regional ingestion reduces network latency, improves availability, limits cross-region traffic, and helps enforce data residency requirements.

Where regulations restrict personal data movement, I would keep identifiable viewing activity within approved regional boundaries and publish only permitted aggregated or anonymized datasets globally.

### 11.2 Data quality

I would implement automated data quality checks at ingestion, transformation, and reporting layers.

| Validation               | Example                                   |
| ------------------------ | ----------------------------------------- |
| Uniqueness               | Duplicate event IDs                       |
| Completeness             | Missing playback ID                       |
| Referential integrity    | Unknown content ID                        |
| Range validation         | Negative watch time                       |
| Timestamp validation     | Invalid future timestamps                 |
| Sequence validation      | Unexpected playback sequence gaps         |
| Financial reconciliation | Payment totals against payment provider   |
| Session validation       | Session end before start                  |
| Metric consistency       | Unique coverage exceeds content duration  |
| Freshness                | Engagement table not refreshed within SLA |

Not every inconsistency should cause data to be discarded.

For example, missing content metadata may indicate that the content dimension CDC pipeline is delayed. The event can temporarily reference an unknown dimension member and be corrected later.

### 11.3 Security and privacy

Viewing history is sensitive behavioral data.

I would implement encryption in transit and at rest, tokenized account and profile identifiers, role-based access control, column-level security, regional access policies, audit logging, and restricted access to personally identifiable information.

Personal identity information should reside in a protected identity domain, rather than being replicated across every event table.

Account deletion workflows must also address downstream warehouse facts, lakehouse tables, feature stores, caches, historical snapshots, and model-related datasets according to applicable privacy and retention policies.

### 11.4 Monitoring and observability

| Layer             | Metrics to monitor                                    |
| ----------------- | ----------------------------------------------------- |
| Event collectors  | Request rate, errors, dropped events                  |
| Kafka             | Consumer lag, throughput, under-replicated partitions |
| Stream processing | Backpressure, checkpoint duration, watermark lag      |
| Lakehouse         | File count, commit failures, compaction backlog       |
| Warehouse         | Query latency, queue time, compute utilization        |
| Data quality      | Duplicates, nulls, reconciliation differences         |
| Feature store     | Feature freshness, lookup latency                     |
| Recommendations   | Serving latency, model drift, ranking outcomes        |
| Storage           | Growth rate, retention violations, cost               |

I would monitor end-to-end freshness using the original event timestamp, processing timestamp, and final availability timestamp.

**End-to-end event latency = final data availability time − original event time.**

For a high-volume streaming system, percentile-based measurements such as P95 and P99 latency are more useful than averages alone.

### 11.5 Failure handling

| Failure scenario                   | Recovery strategy                                        |
| ---------------------------------- | -------------------------------------------------------- |
| Kafka broker failure               | Replication and leader election                          |
| Stream processor failure           | Restore checkpointed state and replay                    |
| Duplicate events                   | Idempotent processing and deduplication                  |
| Late offline viewing events        | Correction pipeline and historical reconciliation        |
| Missing session-end event          | Inactivity-based finalization                            |
| Warehouse unavailable              | Continue lakehouse ingestion and retry warehouse loading |
| Recommendation service unavailable | Fall back to cached or regional popular content          |
| Corrupt transformation             | Replay immutable raw data                                |
| Regional outage                    | Approved regional failover and client buffering          |
| Incorrect historical metric        | Backfill affected partitions and publish corrected facts |

An important design principle is to prevent the failure of the analytical warehouse from interrupting the actual video playback experience.

## 12. End-to-end example

Consider a user opening the streaming application and watching an episode for 40 minutes.

| Step | Action                    | Data platform operation                        |
| ---- | ------------------------- | ---------------------------------------------- |
| 1    | User opens application    | Application session event generated            |
| 2    | Recommendations displayed | Impression facts captured                      |
| 3    | User selects an episode   | Click and playback-start events                |
| 4    | User watches the episode  | Heartbeat events every 10 seconds              |
| 5    | Playback buffers          | Quality-of-experience events                   |
| 6    | User pauses and resumes   | Playback state updated                         |
| 7    | User finishes watching    | Playback session finalized                     |
| 8    | Events archived           | Raw events written to S3                       |
| 9    | Sessions processed        | Curated Iceberg session facts updated          |
| 10   | Dashboard refreshed       | Real-time watch time aggregates updated        |
| 11   | User features updated     | Recent content affinity stored                 |
| 12   | Recommendations refreshed | Updated candidates and ranking                 |
| 13   | Daily ETL executed        | Warehouse engagement marts refreshed           |
| 14   | Historical reconciliation | Late events and duplicates corrected           |
| 15   | Retention policy applied  | Expired detailed telemetry deleted or archived |

This creates a continuous feedback loop between viewing behavior, analytics, and personalization.

## 13. Major design trade-offs

| Design decision             | Advantage                                | Disadvantage                            |
| --------------------------- | ---------------------------------------- | --------------------------------------- |
| 10-second heartbeats        | Detailed viewing analytics               | Very high event volume                  |
| 30-second heartbeats        | Lower ingestion and storage costs        | Reduced temporal granularity            |
| Raw immutable event storage | Replay and debugging                     | Additional storage cost                 |
| Preaggregated session facts | Faster queries and lower costs           | Loss of detailed event information      |
| Real-time sessionization    | Fresh engagement metrics                 | Complex state and late-data handling    |
| Batch sessionization        | Easier reconciliation                    | Higher latency                          |
| Separate real-time OLAP     | Fast operational queries                 | Additional infrastructure               |
| Native warehouse tables     | Predictable BI performance               | Additional storage and processing costs |
| Iceberg lakehouse           | Open format and multi-engine access      | Maintenance and metadata complexity     |
| Online feature store        | Fast personalization                     | Feature synchronization complexity      |
| Regional processing         | Lower latency and data residency support | Cross-region operational complexity     |
| Long raw retention          | Historical flexibility                   | Higher cost and privacy exposure        |

For example, increasing the heartbeat interval from 10 seconds to 30 seconds reduces heartbeat event volume by approximately 66.7%.

### Impact of heartbeat frequency

[data-warehouse-diagram:dw-view-heartbeat]

At one hundred million active profiles, two hours/day and five hundred bytes/event:

| Heartbeat interval | Raw decimal TB/day |
| --- | --- |
| five seconds | seventy-two |
| ten seconds | thirty-six |
| fifteen seconds | twenty-four |
| thirty seconds | twelve |
| sixty seconds | six |

Ten-to-thirty seconds reduces heartbeat-only volume by **66.67%** under constant viewing; other event traffic does not necessarily fall by the same percentage.

An even better design could combine periodic heartbeats with immediate events for critical playback transitions, adaptive reporting frequency, and client-side cumulative counters.

That reduces telemetry volume while preserving important behavioral and quality signals.

## 14. Recommended final architecture

For an AWS-based implementation, my preferred technology stack would be:

| Layer                      | Technology                               |
| -------------------------- | ---------------------------------------- |
| Regional ingestion         | Load balancer + event collector services |
| Event streaming            | Amazon MSK / Apache Kafka                |
| Operational database CDC   | Debezium                                 |
| Stream processing          | Apache Flink                             |
| Batch processing           | Spark on EMR                             |
| Raw storage                | Amazon S3                                |
| Lakehouse format           | Apache Iceberg                           |
| Metadata catalog           | AWS Glue Data Catalog                    |
| Interactive lake analytics | Trino                                    |
| Enterprise warehouse       | Amazon Redshift                          |
| Real-time analytics        | Apache Pinot / ClickHouse                |
| Orchestration              | Apache Airflow                           |
| Offline feature store      | Iceberg                                  |
| Online feature store       | Redis / DynamoDB                         |
| Model training             | Distributed ML infrastructure            |
| Recommendation retrieval   | Approximate nearest-neighbor index       |
| BI                         | Tableau / QuickSight                     |
| Monitoring                 | CloudWatch / Prometheus / Grafana        |

This selection assumes an AWS-oriented organization with significant streaming workloads. The logical design would remain broadly applicable if Redshift were replaced with Snowflake or BigQuery.

[data-warehouse-diagram:dw-view-aws]

## 15. How to answer this question in a senior data engineer interview

**Interview-ready answer:**

I would design a lakehouse-based data warehouse for a Netflix-like streaming platform, separating high-volume behavioral telemetry from transactional subscription and payment data.

I would model accounts and viewing profiles independently because one subscription account can contain multiple viewers. I would use conformed dimensions for profiles, content, devices, geography, subscription plans, and dates, along with transaction facts for payments and subscription events, periodic snapshots for active subscriptions, and viewing session facts for engagement analytics.

Assuming 100 million daily active viewing profiles watching for two hours each, with a heartbeat every 10 seconds, the platform generates approximately 72 billion heartbeat events and 36 TB of uncompressed heartbeat data every day.

I would ingest these events through regional Kafka clusters and process them using Flink or Spark Structured Streaming. The processing layer would perform schema validation, deduplication, event-time processing, sessionization, and watch time calculations.

For accurate watch time, I would measure actual active playback duration rather than the difference between playback start and end timestamps. I would separately track buffering, pauses, rewatches, playback speed, and unique content coverage.

For sessionization, I would primarily use playback identifiers with stateful processing and inactivity timers. Late-arriving events would be handled using watermarks, correction pipelines, and historical reconciliation.

For recommendation systems, I would maintain offline and online feature stores containing viewing history, genre preferences, recent interactions, content embeddings, and recommendation exposure data. A dedicated recommendation service would perform candidate retrieval and ranking without querying the data warehouse during every request.

For storage optimization, I would retain raw events in compressed Parquet and Iceberg tables, consolidate detailed telemetry into session-level and daily aggregates, and implement lifecycle policies based on business and regulatory requirements.

Finally, I would separate real-time operational analytics from historical warehouse reporting, implement consistent metric definitions, and ensure production reliability through checkpointing, idempotent processing, monitoring, data quality, privacy controls, and disaster recovery.

**The fundamental design principle is to retain detailed events for replay, convert them into meaningful sessions for analytics, create aggregates for reporting, and transform behavioral history into features for personalization.**
