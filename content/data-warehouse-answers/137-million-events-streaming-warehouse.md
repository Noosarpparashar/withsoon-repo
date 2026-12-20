# How would you design a near-real-time data warehouse processing one million events per second?

Designing a near-real-time data warehouse capable of processing **1 million events per second with a five-minute data freshness SLA** requires a distributed, horizontally scalable, fault-tolerant architecture.

The challenge is not simply ingesting one million events per second. The system must also validate, transform, deduplicate, enrich, store, aggregate, and make those events available for analytical consumption within five minutes, even during traffic spikes, infrastructure failures, and downstream slowdowns.

I would design the architecture around the following principles:

- Decouple ingestion, processing, storage, and consumption.
- Use distributed event streaming and parallel processing.
- Maintain a durable, replayable raw data layer.
- Perform incremental rather than full-table transformations.
- Guarantee exactly-once business outcomes.
- Isolate ingestion, transformation, reporting, and historical backfill workloads.
- Monitor end-to-end data freshness rather than individual component health alone.

## 1. Requirement gathering and capacity estimation

Before selecting technologies, I would understand the workload characteristics.

### 1.1 Functional and non-functional requirements

| Requirement                    | Assumption                                                |
| ------------------------------ | --------------------------------------------------------- |
| Sustained ingestion throughput | 1 million events/sec                                      |
| Peak ingestion throughput      | 3 million events/sec                                      |
| Average event size             | 1 KB                                                      |
| Data freshness SLA             | 5 minutes                                                 |
| Processing model               | Continuous streaming                                      |
| Delivery guarantee             | Exactly-once business outcomes                            |
| Streaming retention            | 72 hours                                                  |
| Historical retention           | 1 year                                                    |
| Availability target            | 99.99%                                                    |
| Event ordering                 | Per business entity                                       |
| Data sources                   | Applications, CDC, APIs, IoT                              |
| Consumers                      | BI dashboards, analytics, ML, applications                |
| Processing requirements        | Validation, deduplication, joins, enrichment, aggregation |

These are illustrative design assumptions. Actual infrastructure sizing would depend on production measurements, event compression, transformation complexity, skew, concurrency and recovery requirements.

### 1.2 Throughput estimation

Assuming one event occupies 1 KB:

**One million × one decimal KB = one GB/second.**

| Time period | Events          | Raw data volume |
| ----------- | --------------- | --------------- |
| 1 second    | 1 million       | 1 GB            |
| 1 minute    | 60 million      | 60 GB           |
| 5 minutes   | 300 million     | 300 GB          |
| 1 hour      | 3.6 billion     | 3.6 TB          |
| 1 day       | 86.4 billion    | 86.4 TB         |
| 30 days     | 2.592 trillion  | 2.592 PB        |
| 365 days    | 31.536 trillion | 31.536 PB       |

All calculations use decimal storage units and exclude replication, metadata and protocol overhead.

At three times normal traffic:

**Three million × one decimal KB = three GB/second.**

Therefore, I would design the ingestion layer to accommodate at least 3 GB/sec of incoming uncompressed data, with additional headroom.

[data-warehouse-diagram:dw-million-capacity]

Worked capacity example: **one million events/second**, **one decimal KB/event**, **threefold peak**, **three replicas**, **three-to-one compression**, and **three days of streaming retention**. Average input is **1 GB/second**, peak **3 GB/second**, raw daily volume **86.4 TB**, replicated raw-topic retained storage **259.2 TB**, compressed annual raw archive **10.512 PB**, and peak arrivals in five minutes **900 million events**. Compression must be benchmarked. These estimates exclude protocol/metadata, state, temporary work, processed topics, other copies and provisioning headroom.

## 2. High-level system architecture

I would use an event-driven streaming lakehouse architecture integrated with an analytical data warehouse.

[data-warehouse-diagram:dw-million-architecture]

The parallel raw archive preserves permitted original events in object storage with Iceberg metadata where appropriate, for replay and backfills. The shared control plane covers monitoring, governance, checkpoints, DLQ, security and recovery.

The data warehouse should not be directly responsible for accepting millions of independent application requests. The streaming layer absorbs incoming traffic, while the processing and ingestion layers write data efficiently in parallel.

A possible technology stack is:

| Layer                | Technology                         |
| -------------------- | ---------------------------------- |
| Event producers      | Applications, Debezium CDC         |
| Streaming platform   | Apache Kafka / Amazon MSK          |
| Schema management    | Schema Registry                    |
| Stream processing    | Apache Flink                       |
| Raw data storage     | Amazon S3                          |
| Open table format    | Apache Iceberg                     |
| Analytical warehouse | Redshift, Snowflake or BigQuery    |
| SQL transformations  | dbt, incremental SQL               |
| Orchestration        | Apache Airflow                     |
| Monitoring           | Prometheus, Grafana, OpenTelemetry |
| Governance           | Data catalog, IAM, lineage         |

Airflow would orchestrate batch transformations, reconciliation, maintenance and backfills. It would not orchestrate the processing of individual streaming events.

## 3. Would you use Kafka, Kinesis, or Pub/Sub?

All three platforms can support large-scale streaming architectures, subject to capacity, quotas, partitioning and workload characteristics.

### 3.1 Kafka vs Kinesis vs Pub/Sub

| Feature                      | Apache Kafka            | Amazon Kinesis                             | Google Pub/Sub                   |
| ---------------------------- | ----------------------- | ------------------------------------------ | -------------------------------- |
| Architecture                 | Distributed event log   | Managed streaming service                  | Managed messaging service        |
| Infrastructure management    | Self-managed or managed | AWS managed                                | Google managed                   |
| Scaling mechanism            | Brokers and partitions  | Shards and on-demand capacity              | Managed scaling and quotas       |
| Ordering                     | Within partition        | Within shard, subject to producer behavior | Within ordering key when enabled |
| Default processing semantics | Typically at least once | Typically at least once                    | At least once                    |
| Replay                       | Consumer offsets        | Sequence numbers and timestamps            | Seek and retained messages       |
| Multiple consumers           | Consumer groups         | Independent consumer applications          | Subscriptions                    |
| Portability                  | High                    | AWS dependent                              | GCP dependent                    |
| Operational complexity       | Medium to high          | Low to medium                              | Low                              |
| Preferred ecosystem          | Multi-platform          | AWS                                        | GCP                              |

### 3.2 Option 1: Apache Kafka

I would prefer Kafka for a large enterprise architecture requiring:

- Multiple downstream consumers.
- Independent consumer groups.
- Long-running replayable event streams.
- Integration with Flink, Spark, Debezium and Iceberg.
- Fine-grained partitioning and throughput control.
- Reduced dependency on a particular cloud provider.

Kafka maintains partition log order; consumers must also preserve application processing order where required. Kafka transactions can coordinate Kafka output and consumed group offsets, but cannot make an arbitrary warehouse write atomic with those offsets. [Kafka design and guarantees](https://kafka.apache.org/41/design/design/).

#### Kafka partition sizing

Assume load testing establishes that a partition can sustainably handle:

| Metric                             | Assumed benchmark |
| ---------------------------------- | ----------------- |
| Maximum throughput per partition   | 10 MB/sec         |
| Target utilization                 | 60%               |
| Effective throughput per partition | 6 MB/sec          |
| Peak ingestion throughput          | 3,000 MB/sec      |

Required partitions:

**Three thousand MB/second / six MB/second = five hundred partitions.**

I would initially provision approximately **600 partitions across the relevant topics**, subject to consumer processing requirements and data skew.

At peak traffic:

**Three million / six hundred = five thousand events/second per partition on average.**

Each partition would receive approximately 5,000 events/sec on average.

The throughput per partition is a benchmark assumption, not a fixed Kafka limitation.

[data-warehouse-diagram:dw-million-kafka-sizing]

#### Kafka broker sizing

Suppose load testing establishes a safe sustained physical disk-write throughput of 150 MB/sec per broker.

With replication factor 3 and conservatively assuming no compression:

**Three thousand × three = nine thousand MB/second of physical replica writes.**

**Nine thousand / one hundred fifty = sixty brokers.**

To survive losing one of three availability zones while maintaining this throughput:

**Sixty / two-thirds = ninety brokers.**

This gives a **90-broker throughput-model starting point** across three availability zones. At peak without compression, normal average physical writes are 100 MB/second per broker; after one evenly loaded zone is lost, sixty brokers average the assumed safe 150 MB/second each. This model leaves no further write-throughput allowance above that safe benchmark after the zone loss. Validate skew, replication placement, rebuild traffic, quotas and storage capacity separately; adding brokers alone does not rebalance existing replicas. Maintain an available controller quorum and one replica per zone for the intended failure scope.

Actual broker requirements must satisfy the largest of:

- Disk write throughput requirements.
- Disk storage requirements.
- Producer and consumer network throughput.
- Replication network throughput.
- Partition and replica management limits.
- Failure recovery and replica rebuilding requirements.

For example, four independent consumer groups reading the full peak stream would generate up to 12 GB/sec of consumer traffic before compression.

#### Kafka retention and storage

At 72-hour retention, replication factor 3, and assumed 3:1 compression:

**86.4 TB/day × three days × three replicas / three-to-one compression = 259.2 TB retained.**

At 70% target disk utilization:

**259.2 / 0.7 = about 370.3 TB provisioned.**

This assumes average traffic throughout retention. Three days at sustained peak needs **777.6 TB retained** and **1,110.9 TB provisioned at seventy-percent utilization**, before other overhead. The average-case 370.3 TB is about 4.11 TB per broker across ninety brokers; it is not proof that all data remains at replication factor three during a zone outage. Size surviving disks, safe replica rebuilding, retention and usable controller capacity for the actual failure plan.

#### Producer configuration

```properties
acks=all
enable.idempotence=true
compression.type=lz4
linger.ms=10
batch.size=131072
max.in.flight.requests.per.connection=5
```

Topic creation/settings illustration (replication factor is a topic-creation parameter, not a normal dynamically editable topic property):

```properties
replication.factor=3
min.insync.replicas=2
unclean.leader.election.enable=false
retention.ms=259200000
```

These are starting configurations for benchmarking, not universally optimal settings.

Producer batching and compression improve throughput by reducing request overhead, while appropriate replication and acknowledgment settings improve durability.

### 3.3 Option 2: Amazon Kinesis

I would choose Kinesis when the organization is primarily AWS-based and wants to minimize streaming infrastructure management.

Use both the per-shard sustained byte limit and the **one-thousand-records/second** limit when sizing Kinesis, rather than interpreting them as interchangeable capacity. The documented baseline is about one MB/second per shard; large-record burst capability does not turn it into a sustained ten-MB/second shard. [Kinesis quotas and limits](https://docs.aws.amazon.com/streams/latest/dev/service-sizes-and-limits.html).

For one million events per second, assuming one event per Kinesis record:

**One million / one thousand = one thousand shards before utilization headroom.**

At peak traffic with a target utilization of 70%:

**Ceiling(three million / (one thousand × 0.7)) = 4,286 shards.**

The record-count calculation rounds up to **4,286 shards**, or about **4,300** for initial planning. Take the larger of the byte-rate and record-rate requirements at the same utilization, including partition-key overhead and actual service units. At one decimal KB per event these are similar; aggregation reduces service-record count but does not remove the byte constraint.

Kinesis record aggregation can reduce the number of service records, although byte throughput limits still apply.

[data-warehouse-diagram:dw-million-kinesis]

Production considerations include:

- Requesting necessary account and regional quota increases.
- Distributing partition keys evenly.
- Handling partially successful `PutRecords` requests.
- Using enhanced fan-out where independent consumers need dedicated read capacity.
- Monitoring write throttling and consumer iterator age.
- Pre-validating capacity for sudden traffic spikes.

On-demand capacity reduces manual shard management, but I would not assume that it can immediately absorb a multi-gigabyte-per-second traffic spike without preparation.

### 3.4 Option 3: Google Pub/Sub

Pub/Sub is attractive for a GCP-native architecture because Google manages the underlying messaging infrastructure.

A suitable architecture would be:

[data-warehouse-diagram:dw-million-pubsub]

I would focus on publisher batching, subscriber concurrency, acknowledgment deadlines, flow control, regional throughput quotas and ordering-key distribution.

Pub/Sub exactly-once delivery is scoped to supported pull/StreamingPull subscriptions in a cloud region. Publishers can still create duplicate business events with distinct publications; acknowledgment and external sink recovery need their own coordination. [Pub/Sub exactly-once delivery](https://docs.cloud.google.com/pubsub/docs/exactly-once-delivery).

### 3.5 Which streaming platform would I select?

| Enterprise requirement                          | Selection          |
| ----------------------------------------------- | ------------------ |
| Multi-cloud portability                         | Kafka              |
| Existing Debezium CDC architecture              | Kafka              |
| Fine-grained control over partitions and replay | Kafka              |
| AWS-native managed architecture                 | Kinesis            |
| GCP-native managed architecture                 | Pub/Sub            |
| Minimal broker administration                   | Kinesis or Pub/Sub |

For this particular design, I would select **managed Kafka with Apache Flink**, assuming an enterprise environment with multiple downstream consumers and a requirement for replayability and portability.

## 4. Where would you perform transformations?

I would use a hybrid ETL and ELT architecture instead of performing every transformation in either the streaming engine or the warehouse.

[data-warehouse-diagram:dw-million-layers]

**Bronze:** immutable permitted source payloads, offsets, event IDs, ingestion timestamps and schema versions. **Silver:** parsing, validation, deduplication, CDC normalization, enrichment, event-time windows and standardization in Flink or Spark. **Gold:** validated facts, dimensions, financial measures, KPIs, materialized views and reporting aggregates for dashboards, analytics, ML and applications. These logical layers do not require every byte to be copied into every warehouse.

### 4.1 Transformations in the streaming layer

| Transformation         | Reason                                                    |
| ---------------------- | --------------------------------------------------------- |
| Schema validation      | Prevent malformed records from entering analytical tables |
| Data type conversion   | Standardize heterogeneous sources                         |
| Deduplication          | Prevent duplicate business events                         |
| PII masking            | Protect sensitive information                             |
| Event enrichment       | Avoid repeating expensive lookups downstream              |
| Event-time aggregation | Efficient stateful processing                             |
| CDC normalization      | Standardize inserts, updates and deletes                  |
| Filtering              | Reduce unnecessary warehouse ingestion                    |
| Data routing           | Deliver events to appropriate destinations                |

Consider an e-commerce event:

```json
{
  "event_id": "evt_983471",
  "event_type": "ORDER_CREATED",
  "order_id": "ORD123",
  "customer_id": "CUST456",
  "amount": 2500,
  "currency": "INR",
  "event_time": "2026-12-13T09:00:00Z",
  "schema_version": 2
}
```

Validate the schema, identity, required fields and timestamp plausibility before the watermark/stateful operation. Keep Kafka cluster/topic lifecycle, topic, partition and offset for replay and lineage. An event ID must be globally unique in this simplified example; otherwise deduplicate by the complete source/tenant-qualified identity. Quarantine conflicts where one immutable ID has different content. Amounts here are exact integer major units and must be parsed into a validated decimal money/currency contract, not binary floating point.

#### Avoid synchronous database lookups

Suppose every event requires a customer lookup.

One million events/sec could generate one million requests/sec against the operational customer database.

This is generally unacceptable.

Instead, I would maintain reference data using:

- CDC-fed local keyed state.
- Broadcast state for small reference datasets.
- Distributed caches.
- Bounded asynchronous lookups with caching and timeout handling.
- Periodically refreshed reference datasets where immediate consistency is unnecessary.

Historical financial enrichment must use reference versions effective at the event time; reproducible as-known reporting also needs the version available to the original decision. Preserve effective and availability timestamps, policy/schema versions and missing-reference outcomes. Using today's customer state or exchange rate during a replay can change prior results.

### 4.2 Transformations in the warehouse

I would perform transformations requiring broader historical context or relational operations inside the warehouse.

Examples include:

| Transformation              | Example                             |
| --------------------------- | ----------------------------------- |
| Fact and dimension modeling | Sales fact and customer dimension   |
| Historical joins            | Customer lifetime value             |
| SCD Type 2                  | Customer address history            |
| Business KPI calculation    | Revenue, profit and conversion rate |
| Complex aggregations        | Regional monthly revenue            |
| Financial reconciliation    | Settlement vs transaction records   |
| Reporting models            | Department-specific data marts      |

These transformations should be incremental.

For example, a revenue aggregate should update affected time windows instead of scanning the entire transaction history every minute.

### 4.3 Warehouse storage organization

Given 86.4 TB/day of incoming raw data, I would avoid storing multiple complete copies of the dataset in expensive warehouse storage.

An illustrative retention strategy:

| Layer                     | Retention | Storage                   |
| ------------------------- | --------- | ------------------------- |
| Kafka                     | 3 days    | Replicated broker storage |
| Raw events                | 365 days  | Object storage            |
| Cleaned historical events | 365 days  | Iceberg / Parquet         |
| Detailed warehouse facts  | 30 days   | Native warehouse storage  |
| Business aggregates       | 365+ days | Native warehouse storage  |

For object storage, I would partition primarily by date and hour, with additional bucketing only when justified by data volume and query patterns.

```text
s3://enterprise-data/events/
    event_date=2026-12-13/
        event_hour=09/
            part-00001.parquet
            part-00002.parquet
```

I would target approximately 128–512 MB compressed data files where practical and implement periodic compaction to address small files produced by continuous streaming.

For native warehouse tables:

- **Redshift:** Choose appropriate distribution and sort keys or automatic optimization.
- **Snowflake:** Use natural micro-partition pruning and clustering where justified.
- **BigQuery:** Partition large event tables by timestamp or date and cluster by commonly filtered columns.

Historical details remain accessible through supported lakehouse readers and catalogs, while frequently accessed data stays in the native warehouse. A thirty-day native fact table alone cannot answer a one-year detail request; route the requested scope explicitly and validate disjoint hot/history ranges and consistent revisions. The S3 directory listing is a layout illustration, not a complete Iceberg table; Iceberg needs its catalog and transactional metadata. Apply encryption, least-privilege storage/catalog permissions, tenant isolation, lineage and legal retention/holds to every access path, including raw data and DLQ.

## 5. Would you use Spark Streaming, Flink, or warehouse-native processing?

### 5.1 Technology comparison

| Feature                     | Spark Structured Streaming         | Apache Flink                 | Warehouse-native processing            |
| --------------------------- | ---------------------------------- | ---------------------------- | -------------------------------------- |
| Execution model             | Typically micro-batch              | Continuous streaming         | Platform-dependent                     |
| Latency                     | Milliseconds to minutes            | Milliseconds to seconds      | Seconds to minutes                     |
| Stateful processing         | Strong                             | Very strong                  | Platform-dependent                     |
| Event-time processing       | Supported                          | Advanced                     | Platform-dependent                     |
| Streaming joins             | Supported                          | Highly flexible              | More restricted in some platforms      |
| Historical batch processing | Excellent                          | Supported                    | Excellent for SQL workloads            |
| Backpressure handling       | Batch rate and capacity management | Built-in propagation         | Managed or platform-specific           |
| Operational complexity      | Medium                             | Medium to high               | Relatively low                         |
| Best use case               | Unified batch and streaming        | Complex continuous streaming | SQL-centric analytical transformations |

Spark Structured Streaming normally uses micro-batches; Flink processes continuous stateful streams. End-to-end guarantees depend on the actual source/connector/sink protocol, deterministic transformations and recoverable state, not just the engine name. The table describes broad characteristics rather than measured latency bounds.

### 5.2 Apache Flink — my primary choice

I would select Flink if the workload requires:

- Continuous stateful processing.
- Complex event-time windows.
- High-throughput deduplication.
- Out-of-order event handling.
- Stateful stream-to-stream joins.
- Fine-grained backpressure propagation.
- Low processing latency under sustained traffic.

A typical Flink pipeline would be:

[data-warehouse-diagram:dw-million-flink]

#### Flink compute sizing

Assume benchmarking demonstrates that one processing subtask can handle 10,000 events/sec for the representative workload.

At 70% target utilization:

**Ten thousand × 0.7 = seven thousand events/second per benchmarked subtask.**

Required parallelism at peak:

**Ceiling(three million / seven thousand) = 429 bottleneck-stage subtasks.**

I would start with **450–500 processing subtasks for the bottleneck stage** and benchmark the complete job graph.

Parallelism is not necessarily equivalent to CPU count. Different operators may be chained together, and joins, state access, serialization and network shuffles may have different resource requirements.

#### State sizing

Suppose events must be deduplicated within a 15-minute window.

**One million × nine hundred seconds = nine hundred million event IDs.**

This means retaining up to 900 million unique event IDs at average traffic.

If each state entry occupies an illustrative 64 bytes:

**Nine hundred million × sixty-four bytes = 57.6 decimal GB logical state.**

At three times normal traffic, logical deduplication state could reach 172.8 GB.

Actual state backend storage would be higher due to serialization, indexes, database overhead, checkpoints and other operator state.

[data-warehouse-diagram:dw-million-compute]

Use a suitable disk-backed backend, supported incremental checkpoints and durable checkpoint storage. The 64-byte estimate is an assumed logical entry size, not measured heap or disk allocation. Fifteen minutes of event-time deduplication is different from a processing-time TTL: watermark progress, idle inputs and future timestamps affect retention and acceptance. Reject invalid/future timestamps before they can advance the watermark; retain raw evidence and reconcile excessively late data.

### 5.3 Spark Structured Streaming — a strong alternative

A five-minute SLA does not automatically require Flink.

Spark Structured Streaming can be an excellent choice when:

- The organization already operates Spark infrastructure.
- Transformations primarily use DataFrames and SQL.
- Streaming and historical batch processing share business logic.
- Micro-batch latency is acceptable.
- Data is primarily written to Iceberg or warehouse staging tables.

Example PySpark pipeline:

```python
from pyspark.sql import functions as F

# Prerequisites: spark, brokers, event_schema, a compatible catalog, and a
# pre-created unpartitioned example target with these event/metadata columns.
spark.conf.set("spark.sql.session.timeZone", "UTC")
events = (
    spark.readStream
    .format("kafka")
    .option("kafka.bootstrap.servers", brokers)
    .option("subscribe", "transactions")
    .option("startingOffsets", "earliest")
    .load()
)
parsed = (
    events.select(
        F.from_json(F.col("value").cast("string"), event_schema).alias("event"),
        F.col("topic").alias("kafka_topic"),
        F.col("partition").alias("kafka_partition"),
        F.col("offset").alias("kafka_offset"),
    )
    .select("event.*", "kafka_topic", "kafka_partition", "kafka_offset")
    .withColumn("event_time", F.to_timestamp("event_time"))
)
# All raw input must already be durable. Invalid rows need a durable quarantine
# branch; this minimal gate is not itself a quarantine implementation.
validated = parsed.where(
    F.col("event_id").isNotNull()
    & F.col("event_time").isNotNull()
    & (F.col("event_time") <= F.current_timestamp() + F.expr("INTERVAL 5 MINUTES"))
)
deduplicated = (
    validated.withWatermark("event_time", "15 minutes")
    .dropDuplicatesWithinWatermark(["event_id"])
)
query = (
    deduplicated.writeStream
    .format("iceberg")
    .outputMode("append")
    .option("checkpointLocation", "s3://checkpoints/transactions/")
    .trigger(processingTime="1 minute")
    .toTable("lakehouse.silver.transaction_events")
)
query.awaitTermination()
```

The repaired PySpark example requires Spark 3.5 or later for dropDuplicatesWithinWatermark, a configured compatible Iceberg catalog, a pre-created target with the declared columns, event_schema and brokers. It retains source metadata and casts event_time to timestamp. Its five-minute future-clock tolerance is an illustrative ingestion validation policy, separate from fifteen-minute lateness; choose the actual tolerance from trusted source-clock requirements. It represents a validated input contract: persist all raw input first, and implement a durable quarantine path for parse/required-field/future-time failures before running the shown validation gate. The where clause alone does not implement quarantine.

This sink is an append-only event archive example, not a CDC current-state upsert. Bounded event-time deduplication does not protect arbitrary replays after state expiry and can drop excessively late records. The same checkpoint must survive restarts; startingOffsets applies to a new query. Recover older data through a separate idempotent backfill, not by deleting the checkpoint. [Spark watermark deduplication](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.dropDuplicatesWithinWatermark.html), [Iceberg streaming writes and maintenance](https://iceberg.apache.org/docs/latest/spark-structured-streaming/).

At average traffic, a 30-second micro-batch contains:

**One million × thirty = thirty million events per average thirty-second batch.**

That is approximately thirty GB raw per thirty-second batch, or ninety GB at peak. The repaired Iceberg example uses a **one-minute** trigger to limit commit metadata overhead: its nominal full-minute input is sixty million events / sixty GB at average rate, or 180 million / 180 GB at peak. Thirty seconds above is a separate sizing scenario, not the configured trigger. Tune file compaction and commit frequency under the actual freshness budget.

The critical requirement is that processing capacity consistently exceeds incoming throughput. If each 30-second batch requires 60 seconds to complete, backlog will continuously accumulate.

[data-warehouse-diagram:dw-million-spark]

### 5.4 Warehouse-native streaming ingestion

Modern warehouses also provide direct streaming ingestion mechanisms.

**Amazon Redshift**

Kafka or Kinesis → Streaming materialized view → Incremental analytical tables.

Redshift streaming ingestion materializes supported Kinesis or Amazon MSK streams through configured refreshes, avoiding S3 staging for this path. Connector and format support, refresh throughput and SQL transformations still need validation. [Redshift streaming ingestion](https://docs.aws.amazon.com/redshift/latest/dg/materialized-view-streaming-ingestion.html).

**Snowflake**

Kafka → Snowpipe Streaming → Snowflake tables → Streams, Tasks or other incremental transformations.

Snowpipe Streaming records channel-level offset tokens. The external writer must recover the committed token and resume the retained source in order; the token is not automatic business-event deduplication. With supported partial rejection behavior, a checkpoint can advance past rejected rows, so preserve and reconcile rejection evidence separately. [Snowflake channel and offset contracts](https://docs.snowflake.com/en/user-guide/snowpipe-streaming/snowpipe-streaming-channels).

**Google BigQuery**

Pub/Sub or Kafka → Dataflow / Flink → Storage Write API → BigQuery tables.

BigQuery Storage Write API application-created committed streams can reject duplicate appends using client offsets. Reuse the appropriate stream and recover its position correctly; the default stream does not provide the same retry guarantee, and different streams can still contain the same business event. [BigQuery write-stream guarantees](https://docs.cloud.google.com/bigquery/docs/write-api-grpc).

I would prefer warehouse-native processing if the workload involves simple ingestion, filtering, projection and SQL-based transformations.

However, at one million events/sec with complex deduplication, event-time processing and multiple consumers, I would generally avoid making the warehouse solely responsible for all stream processing.

### 5.5 Final processing strategy

| Workload                          | Technology                             |
| --------------------------------- | -------------------------------------- |
| Complex stateful streaming        | Flink                                  |
| Historical backfills              | Spark                                  |
| Large-scale batch transformations | Spark                                  |
| Real-time event validation        | Flink                                  |
| Windowed event aggregation        | Flink                                  |
| Business facts and dimensions     | Warehouse SQL / dbt                    |
| Reporting aggregates              | Warehouse materialized tables or views |
| Scheduling and reconciliation     | Airflow                                |

This hybrid architecture allows each engine to handle the workload for which it is best suited.

## 6. How would you achieve exactly-once outcomes?

Exactly-once processing is one of the most important and misunderstood requirements in distributed streaming systems.

Exactly once does not necessarily mean that an event is physically processed only once. It means that retries, restarts and failures do not cause an event's final business effect to be applied more than once.

### 6.1 Why duplicates occur

Consider the following failure scenario:

[data-warehouse-diagram:dw-million-duplicates]

Failure example: read Kafka partition ten, offset five hundred; insert an INR 2,500 transaction; crash before recording successful progress; then replay the same event. A non-idempotent append gives **INR 5,000**, whereas the intended one-effect result remains **INR 2,500**. In Structured Streaming, recovery progress is in the checkpoint, not Kafka group commits.

The architecture must prevent the duplicate warehouse effect even when the event is consumed multiple times.

I would implement exactly-once outcomes at several layers.

### 6.2 Layer 1: Producer-side idempotency

Enable Kafka producer idempotency:

```properties
enable.idempotence=true
acks=all
```

This protects against duplicate Kafka writes resulting from compatible producer retry scenarios.

However, producer idempotency does not prevent an application from independently generating and publishing the same business event twice.

Therefore, every business event must carry a stable identifier.

```json
{
  "event_id": "TXN-20261213-000001",
  "transaction_id": "TXN000001",
  "event_type": "PAYMENT_COMPLETED",
  "amount": 2500,
  "currency": "INR",
  "event_version": 1
}
```

The event identifier must remain unchanged during retries.

For application-generated business events, I would consider the transactional outbox pattern:

[data-warehouse-diagram:dw-million-outbox]

Writing the business transaction and outbox record in the same database transaction avoids the classic dual-write problem, where a database write succeeds but Kafka publication fails.

### 6.3 Layer 2: Stream-processing checkpoints

Flink checkpoints capture a consistent representation of:

- Source consumption positions.
- Stateful operator data.
- Window and timer state.
- Deduplication state.
- Pending transactional sink information, where supported.

If a job fails, Flink restores its latest successful checkpoint and resumes processing from the corresponding source positions.

For illustration:

```java
env.enableCheckpointing(
    30000,
    CheckpointingMode.EXACTLY_ONCE
);

env.getCheckpointConfig()
   .setMinPauseBetweenCheckpoints(10000);

env.getCheckpointConfig()
   .setCheckpointTimeout(120000);

env.getCheckpointConfig()
   .setMaxConcurrentCheckpoints(1);
```

I would initially test checkpoint intervals between 15 and 60 seconds.

[data-warehouse-diagram:dw-million-checkpoints]

Shorter checkpoints can reduce recovery work and transactional publication latency but increase checkpoint overhead.

Checkpoints restore consistent source and operator state, but external effects need a compatible recoverable sink protocol. Keep stable operator identities, retained source history and durable checkpoint metadata. An atomic commit to one table does not by itself atomically publish several tables or both raw and curated branches; reconcile branches and publish a validated data version. [Flink checkpoint recovery](https://nightlies.apache.org/flink/flink-docs-stable/docs/ops/state/checkpoints/).

### 6.4 Layer 3: Event deduplication

Maintain event IDs in keyed state for an appropriate retention window.

Conceptually:

```python
def process_event(event):
    # Conceptual framework-managed keyed state with configured retention.
    if state.contains(event.event_id):
        return
    state.put(event.event_id, True)
    emit(event)
```

This logic needs to run within a fault-tolerant stream-processing framework with consistent state and sink recovery.

State must have a bounded lifetime; otherwise, deduplication state grows indefinitely.

For example:

| Deduplication retention | Event IDs at 1M events/sec | Logical state at 64 bytes/ID |
| ----------------------- | -------------------------- | ---------------------------- |
| 5 minutes               | 300 million                | 19.2 GB                      |
| 15 minutes              | 900 million                | 57.6 GB                      |
| 1 hour                  | 3.6 billion                | 230.4 GB                     |
| 24 hours                | 86.4 billion               | 5.53 TB                      |

A 15-minute state retention window only handles duplicates within that window. It does not prevent historical replay or retries days later.

Long-term correctness therefore requires durable sink-side idempotency or source-range reconciliation.

[data-warehouse-diagram:dw-million-dedup]

### 6.5 Layer 4: Transactional sinks

Where supported, use a transaction protocol coordinated with the stream processor.

For example:

[data-warehouse-diagram:dw-million-transaction]

If failure occurs before transaction commitment, pending writes can be aborted or recovered according to the connector's transaction protocol.

If the transaction has already committed, recovery must recognize the completed transaction instead of applying it again.

Kafka supports coordinating consumed offsets and produced Kafka records within one transaction. However, that guarantee does not automatically extend to external databases or warehouses.

### 6.6 Layer 5: Idempotent warehouse writes

For many warehouse workloads, idempotent writes are more practical than distributed transactions.

Suppose an event is processed twice:

| Event ID | Amount |
| -------- | ------ |
| EVT001   | ₹2,500 |
| EVT001   | ₹2,500 |

Rather than blindly appending both rows, write into staging and deduplicate before merging.

```sql
MERGE INTO fact_transactions AS target
USING (
    SELECT
        event_id,
        transaction_id,
        amount,
        event_time,
        source_version
    FROM (
        SELECT
            *,
            ROW_NUMBER() OVER (
                PARTITION BY event_id
                ORDER BY source_version DESC,
                         ingestion_time DESC
            ) AS rn
        FROM staging_transactions
        WHERE batch_id = :batch_id
    ) AS ranked
    WHERE rn = 1
) AS source
ON target.event_id = source.event_id

WHEN NOT MATCHED THEN
    INSERT (
        event_id,
        transaction_id,
        amount,
        event_time,
        source_version
    )
    VALUES (
        source.event_id,
        source.transaction_id,
        source.amount,
        source.event_time,
        source.source_version
    );
```

This is generic **insert-only immutable-event** SQL, not a current-state CDC MERGE. Before ranking, validate non-null complete event identities, required money/currency fields and identical business payloads for all copies of one ID, including existing target rows. Conflicting same-ID payloads must fail/quarantine; selecting the greatest source_version or latest ingestion_time is not a safe conflict resolution rule for immutable events. The ranked copies may differ only in non-business transport metadata.

The example assumes one isolated source/tenant/currency scope and globally qualified event_id. Extend the stored/projection keys, currency and source namespace for shared tables. One event ID is distinct from the transaction key: several legitimate lifecycle events can concern one transaction and must not all be counted as separate revenue. Syntax/transaction behavior varies by warehouse; Redshift does not implement every generic conditional-MERGE form.

Production considerations:

- Deduplicate source records before `MERGE`.
- Ensure the target does not already contain duplicate event IDs.
- Coordinate concurrent writers targeting the same keys.
- Restrict affected partitions when this is compatible with event identity.
- Avoid executing millions of individual `MERGE` statements.
- Use bulk ingestion, staging tables and incremental processing.

At this scale, I would particularly avoid merging every incoming micro-batch against the entire historical fact table.

[data-warehouse-diagram:dw-million-merge]

### 6.7 Exactly-once CDC updates and deletes

For CDC, deduplicating by business key alone is insufficient.

Consider the following changes:

| Account ID | Balance | Source version |
| ---------- | ------- | -------------- |
| A001       | ₹10,000 | 100            |
| A001       | ₹15,000 | 101            |
| A001       | ₹12,000 | 102            |

If version 101 arrives after version 102, it must not overwrite the latest balance.

The warehouse should apply changes only when the incoming source version is newer.

```sql
WHEN MATCHED
     AND source.source_version > target.source_version
THEN UPDATE SET
    balance = source.balance,
    source_version = source.source_version
```

Use a source-defined comparable log/CDC ordering token scoped to the complete source/tenant/business key. The conditional UPDATE is a fragment, not a complete runnable MERGE. Equal-version different-content changes are conflicts; lower versions cannot overwrite or resurrect newer state. Validate source resets/epochs and preserve transaction boundaries where related changes require atomic publication.

Deletes must also preserve sufficient version information, such as through tombstones or a durable version ledger, to prevent an older delayed update from resurrecting a deleted record.

[data-warehouse-diagram:dw-million-cdc]

### 6.8 Warehouse-specific exactly-once mechanisms

| Warehouse | Approach                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------- |
| Redshift  | Stream ingestion progress, transactional staging, batch ledger and idempotent MERGE             |
| Snowflake | Snowpipe Streaming channels, committed offset tokens and idempotent transformations             |
| BigQuery  | Application-created committed write streams with offsets, followed by idempotent SQL processing |
| Iceberg   | Atomic table commits, compatible checkpoint-aware writers and deterministic replay logic        |

Connector progress does not by itself prove that every row was accepted or that derived business tables are correct. Reconcile rejected rows and sink publication with source ranges. Store deduplication/batch metadata atomically with the effect where that is the protocol, and fence concurrent writers. Use a stable pipeline identity plus batch ID; batch IDs alone can be reused by a new checkpoint.

### 6.9 Exactly-once aggregations

Suppose a windowed aggregation produces:

```text
Window: 10:00–10:01
Region: India
Revenue: ₹25,000,000
```

A retry must not produce:

```text
Revenue: ₹50,000,000
```

Instead of incrementing the warehouse value blindly:

```sql
SET revenue = target.revenue + source.revenue
```

I would write the complete aggregate value for the window:

```sql
SET revenue = source.revenue
```

The aggregate key would be:

```text
(window_start, window_end, region_id)
```

A monotonically increasing authoritative aggregate version protects against out-of-order corrections only when the destination conditionally rejects older versions. The short aggregate key assumes one tenant, reporting currency, measure definition and data version; add those dimensions in a shared table. Replacement is safe when the value is complete for its key and grain. When all contributions are deleted, publish zero or delete the old group so stale totals do not survive. Financial revenue must use the approved revenue measure, not an arbitrary sum of payment events.

[data-warehouse-diagram:dw-million-aggregate]

**The fundamental principle is to make every downstream business effect safe to retry.**

## 7. How would you handle backpressure?

Backpressure occurs when one or more downstream components cannot process data as quickly as upstream components generate it.

For example:

```text
Kafka input:           1,000,000 events/sec
Flink processing:      1,000,000 events/sec
Warehouse ingestion:     700,000 events/sec
```

The warehouse becomes the bottleneck.

Backlog grows by:

**One million − seven hundred thousand = three hundred thousand events/second deficit.**

After five minutes:

**Three hundred thousand × three hundred seconds = ninety million events of backlog.**

At 1 KB per event, approximately 90 GB of backlog has accumulated.

### 7.1 Visualizing backlog growth and recovery

[data-warehouse-diagram:dw-million-backlog]

Worked rates: **one million arrivals/second**, **700,000 processed/second for five minutes**, no initial backlog. The deficit is **300,000/second**, accumulating **ninety million events / ninety GB raw**. At immediate recovery to **1.5 million/second** while normal arrivals continue, net drain is **500,000/second**, so clearing takes **180 seconds / three minutes**. This is a constant-rate model, not measured performance; full-drain time is different from an individual record's age.

### 7.2 Kafka as a durable buffer

Kafka decouples the producers from downstream consumers.

If the warehouse slows down temporarily, producers can continue publishing while the consumer accumulates lag.

However, Kafka does not solve sustained throughput imbalance.

If the input rate remains higher than processing capacity, consumer lag eventually exceeds retention and storage limits.

Kafka should be treated as a finite recovery buffer, not unlimited storage.

### 7.3 Flink backpressure propagation

Flink propagates backpressure upstream when downstream operators cannot consume output quickly enough.

This prevents upstream operators from continuously generating intermediate data that downstream operators cannot handle.

I would monitor Flink's operator busy time, idle time, backpressured time, checkpoint duration and per-subtask throughput to identify the actual bottleneck.

### 7.4 Identify the underlying bottleneck

| Observation                           | Likely cause                     | Resolution                                  |
| ------------------------------------- | -------------------------------- | ------------------------------------------- |
| All Kafka partitions accumulating lag | Insufficient processing capacity | Scale processing workers                    |
| One partition has high lag            | Hot partition or key skew        | Redesign key distribution                   |
| Flink CPU near saturation             | CPU-heavy transformation         | Optimize logic or scale subtasks            |
| High state access latency             | State backend bottleneck         | Increase memory or improve disk performance |
| Sink operator backpressured           | Warehouse ingestion limit        | Increase sink throughput                    |
| Frequent API throttling               | Service quota exceeded           | Request quota increases and tune batching   |
| High checkpoint duration              | Large state or backpressure      | Tune state and checkpoint configuration     |
| Long warehouse query queues           | ETL and BI resource contention   | Isolate workloads                           |

Scaling Flink will not fix the problem if the actual bottleneck is warehouse ingestion.

### 7.5 Handle partition and key skew

Consider partitioning events by country.

| Country | Percentage of traffic |
| ------- | --------------------- |
| India   | 60%                   |
| USA     | 20%                   |
| UK      | 10%                   |
| Others  | 10%                   |

Partitioning directly by country can concentrate hundreds of thousands of events per second into one partition or processing key.

Instead, I would use a high-cardinality key such as:

```text
customer_id
transaction_id
device_id
order_id
```

For aggregations by country, I could introduce a two-stage aggregation:

```text
Stage 1:
(country, hash(customer_id) % 100)

Stage 2:
country
```

Use two-stage aggregation only for measures with valid combination semantics: sum/count combine directly, averages require sum and count, and exact distinct counts cannot be added across overlapping sets. If stage-one outputs are revised full totals, stage two must replace each shard's prior contribution or apply exactly identified deltas, not sum every replayed revision. The full key includes window, tenant, currency and measure version as applicable.

Salting must not be used indiscriminately when strict ordering for the same business entity is required.

[data-warehouse-diagram:dw-million-skew]

### 7.6 Autoscaling and flow control

I would implement autoscaling using:

- Consumer lag and oldest unprocessed event age.
- Input and output throughput.
- CPU, memory and state backend utilization.
- Backpressure duration.
- Sink throttling.
- Estimated time to SLA violation.

I would also use bounded queues, asynchronous writes, request batching and retry backoff with jitter.

For Spark Structured Streaming, controls such as `maxOffsetsPerTrigger` can restrict the amount of data processed per micro-batch. This helps avoid overloading the processing engine but does not eliminate backlog.

Supported Flink unaligned checkpoints can reduce checkpoint-barrier alignment delays under backpressure, at the cost of capturing in-flight data. They do not increase sink throughput or remove the backlog. Validate connector/version prerequisites and recovery size. [Flink checkpoint options](https://nightlies.apache.org/flink/flink-docs-stable/docs/ops/state/checkpointing_under_backpressure/).

### 7.7 Calculate recovery capacity

Suppose a 90-million-event backlog has accumulated and normal traffic continues at one million events/sec.

Processing capacity is increased to 1.5 million events/sec.

**1.5 million − one million = five hundred thousand events/second net drain.**

**Ninety million / five hundred thousand = one hundred eighty seconds.**

The backlog will be drained in approximately three minutes.

This illustrates why processing infrastructure must have spare recovery capacity. A pipeline sized to process exactly one million events/sec can handle normal traffic but cannot catch up after a failure.

## 8. How would you maintain a five-minute data freshness SLA?

A five-minute SLA must be defined from a business consumption perspective, not simply from the time the event reaches the warehouse.

An event might already be present in a staging table while the dashboard still displays outdated information.

### 8.1 Define the freshness SLA

**End-to-end latency = consumer-visible publication time − original event generation time.**

I would propose the following service-level objectives for discussion with business stakeholders:

| Metric                        | Target                                    |
| ----------------------------- | ----------------------------------------- |
| P50 end-to-end latency        | Under 60 seconds                          |
| P95 end-to-end latency        | Under 120 seconds                         |
| P99 end-to-end latency        | Under 240 seconds                         |
| P99.9 end-to-end latency      | Under 300 seconds                         |
| Data freshness SLO compliance | 99.9% of eligible events within 5 minutes |
| Eventual completeness         | 100% of accepted events accounted for     |
| Duplicate business effects    | Zero                                      |

The exact percentile target, measurement period, eligible events and outage exceptions should be contractually defined.

An absolute guarantee that every event arrives within five minutes is generally unrealistic during severe infrastructure failures or source-side delivery delays.

### 8.2 Allocate a latency budget

I would divide the five-minute SLA across each stage.

[data-warehouse-diagram:dw-million-budget]

Proposed stage allocations: source publication **ten seconds**, queue **fifteen**, transformations **forty-five**, checkpoint/sink buffering **thirty**, warehouse ingestion **forty-five**, business transformation **forty-five**, dashboard visibility **twenty**. These total **210 seconds**, leaving **ninety seconds** of the **three-hundred-second** freshness budget. Adding stage P99s does not mathematically establish an end-to-end P99; measure the final published path.

These are proposed engineering budgets. They must be validated by end-to-end load testing rather than treated as independently guaranteed stage latencies.

### 8.3 Avoid unnecessary scheduling delays

A poorly designed pipeline might have the following configuration:

| Component                  | Processing interval |
| -------------------------- | ------------------- |
| Kafka consumer micro-batch | 60 seconds          |
| S3 file flush              | 60 seconds          |
| Warehouse ingestion        | 60 seconds          |
| SQL transformation         | 60 seconds          |
| Dashboard refresh          | 60 seconds          |

The cumulative worst-case scheduling wait alone could approach five minutes, excluding actual processing time.

Instead, I would use continuous ingestion, short bounded sink flush intervals, event-driven transformations and dashboard refresh intervals aligned with the SLA.

### 8.4 Handle late-arriving and out-of-order events

Consider the following events:

| Event | Event time | Arrival time |
| ----- | ---------- | ------------ |
| E1    | 10:00:10   | 10:00:12     |
| E2    | 10:00:20   | 10:00:22     |
| E3    | 10:00:15   | 10:02:30     |
| E4    | 10:00:40   | 10:08:00     |

E3 arrives out of order but within five minutes. E4 is already too late to satisfy an event-time-based five-minute SLA before the streaming system even receives it.

I would use event-time processing and watermarks to handle these cases.

Each event has its own five-minute deadline: E1 at 10:05:10, E2 at 10:05:20, E3 at 10:05:15 and E4 at 10:05:40. E3 arrives 135 seconds late and still has 165 seconds for downstream publication; E4 arrives 440 seconds after creation and already misses its deadline by 140 seconds. Validate source clocks and count missing/unpublished eligible events as late instead of computing latency only from successful deliveries.

The important design trade-off is between freshness and completeness.

Waiting 15 minutes before publishing every window would violate the five-minute SLA.

Instead, I would publish provisional aggregates early and correct them when late events arrive.

| Time     | Published one-minute revenue |
| -------- | ---------------------------- |
| 10:01:15 | ₹10,00,000                   |
| 10:02:30 | ₹10,20,000                   |
| 10:08:15 | ₹10,25,000                   |

The system can maintain near-real-time visibility without sacrificing eventual correctness.

Depending on business requirements, a financial report may distinguish provisional values from finalized, reconciled values.

[data-warehouse-diagram:dw-million-late]

### 8.5 Isolate workloads

A large historical backfill must not consume the resources needed to maintain streaming freshness.

I would establish separate compute resources for:

| Workload                       | Priority  |
| ------------------------------ | --------- |
| Real-time event ingestion      | Critical  |
| Near-real-time transformations | Critical  |
| Operational dashboards         | High      |
| Ad hoc analytical queries      | Medium    |
| Historical backfills           | Low       |
| Data science experiments       | Low       |
| Compaction and maintenance     | Scheduled |

Warehouse workload isolation could be implemented using Redshift workload management and separate compute where necessary, Snowflake virtual warehouses or BigQuery reservations.

Similarly, Flink streaming applications and Spark historical backfill jobs should not compete for the same unrestricted processing capacity.

### 8.6 Maintain sufficient failure headroom

I would design the infrastructure to handle:

- Loss of processing workers.
- Broker failures.
- Availability zone outages.
- Warehouse throttling.
- Temporary network disruptions.
- Checkpoint restoration.
- Predictable traffic surges.

Autoscaling alone is insufficient because provisioning new resources takes time. Critical paths should retain pre-provisioned headroom.

## 9. How would you monitor end-to-end latency?

Monitoring individual services is necessary but insufficient.

Kafka can be healthy, Flink can be healthy, and the warehouse can be healthy, while the business dashboard is still displaying stale data.

### 9.1 Capture timestamps across every stage

I would propagate the event ID and appropriate lineage metadata throughout the pipeline.

An illustrative event record:

```json
{
  "event_id": "EVT000001",
  "event_time": "2026-12-13T10:00:00Z",
  "kafka_ingestion_time": "2026-12-13T10:00:02Z",
  "processing_start_time": "2026-12-13T10:00:05Z",
  "processing_end_time": "2026-12-13T10:00:18Z",
  "warehouse_commit_time": "2026-12-13T10:00:42Z",
  "gold_available_time": "2026-12-13T10:01:15Z",
  "kafka_partition": 104,
  "kafka_offset": 983471,
  "pipeline_version": "v3.2"
}
```

These timestamps may be captured through a combination of event metadata, processing metrics, sink acknowledgments and publication audit tables rather than storing every timestamp on every production event.

### 9.2 Calculate stage-level latency

| Metric                          | Calculation                          | Example |
| ------------------------------- | ------------------------------------ | ------- |
| Source publication latency      | Kafka ingestion − event time         | 2 sec   |
| Queue latency                   | Processing start − Kafka ingestion   | 3 sec   |
| Transformation latency          | Processing end − processing start    | 13 sec  |
| Sink latency                    | Warehouse commit − processing end    | 24 sec  |
| Business transformation latency | Gold availability − warehouse commit | 33 sec  |
| Total end-to-end latency        | Gold availability − event time       | 75 sec  |

[data-warehouse-diagram:dw-million-trace]

The sample adds **two + three + thirteen + twenty-four + thirty-three = seventy-five seconds**, using **twenty-five percent** of the five-minute budget. This record measures through gold availability; actual dashboard/API visibility may be later and must be measured for the full consumer-facing SLA. Keep clocks synchronized, separate trusted ingestion/publication timestamps from untrusted source event time, and reject/flag negative or impossible durations.

This allows engineers to determine whether an SLA violation originates in the source, streaming platform, processing engine, warehouse or serving layer.

### 9.3 Monitor Kafka metrics

| Metric                       | Purpose                             |
| ---------------------------- | ----------------------------------- |
| MessagesInPerSec             | Incoming event throughput           |
| BytesInPerSec                | Incoming byte throughput            |
| BytesOutPerSec               | Consumer and other outgoing traffic |
| Consumer lag                 | Unprocessed offsets                 |
| Oldest unprocessed event age | Time-based backlog                  |
| Under-replicated partitions  | Replication health                  |
| Offline partitions           | Availability problems               |
| ISR shrink rate              | Replica instability                 |
| Produce request latency      | Producer-side performance           |
| Disk utilization             | Storage exhaustion risk             |
| Network utilization          | Broker saturation                   |

Consumer lag should be monitored per partition, topic and consumer group.

At one million events/sec, one million events of aggregate backlog might represent approximately one second of incoming traffic. For a low-throughput partition, a much smaller backlog might represent several minutes.

Therefore, I would prioritize **lag age in seconds** rather than relying only on message counts.

### 9.4 Monitor Flink metrics

| Metric                      | Purpose                                    |
| --------------------------- | ------------------------------------------ |
| Input records/sec           | Incoming processing load                   |
| Output records/sec          | Processing output                          |
| Busy time                   | Operator utilization                       |
| Backpressured time          | Downstream congestion                      |
| Idle time                   | Underutilized processing resources         |
| Checkpoint duration         | Recovery and state persistence performance |
| Failed checkpoints          | Fault-tolerance risk                       |
| State size                  | Stateful processing growth                 |
| Watermark lag               | Event-time processing delay                |
| Task restart count          | Application stability                      |
| JVM garbage collection time | Runtime memory pressure                    |

I would monitor these metrics at the individual operator and subtask level because application-level averages can hide skewed or overloaded tasks.

### 9.5 Monitor Spark Structured Streaming metrics

If Spark is used, I would monitor streaming query progress metrics such as:

| Metric                           | Purpose                          |
| -------------------------------- | -------------------------------- |
| `inputRowsPerSecond`             | Incoming throughput              |
| `processedRowsPerSecond`         | Processing throughput            |
| `numInputRows`                   | Micro-batch size                 |
| `durationMs`                     | Micro-batch processing breakdown |
| `stateOperators.numRowsTotal`    | Stateful processing growth       |
| `stateOperators.memoryUsedBytes` | State memory usage               |
| `eventTime.watermark`            | Event-time progress              |
| Source offsets                   | Consumption progress             |

Compare source arrival rate independently with completed end-to-end processing capacity. Spark inputRowsPerSecond reflects the input observed/admitted by that query, not necessarily Kafka producer throughput; rate limits can hide source backlog. Measure per-partition Kafka latest offsets against successfully published progress from Spark's checkpoint/source accounting rather than relying on Kafka group commits. Compare offset positions consistently using exclusive end offsets; offsets are positions, not an exact record count when gaps or filtering exist.

### 9.6 Monitor warehouse ingestion

I would monitor:

| Metric                          | Purpose                           |
| ------------------------------- | --------------------------------- |
| Rows ingested/sec               | Warehouse ingestion capacity      |
| Bytes ingested/sec              | Data transfer throughput          |
| Failed ingestion requests       | Reliability                       |
| Throttled requests              | Quota or capacity exhaustion      |
| Staging backlog                 | Pending transformations           |
| MERGE duration                  | Incremental processing efficiency |
| Query queue time                | Workload contention               |
| Materialized view refresh delay | Reporting freshness               |
| Compute utilization             | Capacity planning                 |
| Cost per million events         | Cost efficiency                   |

At this volume, I would obtain necessary throughput and connection quota increases before production rollout. For example, BigQuery Storage Write API capacity depends partly on regional and project-level quotas.

### 9.7 Centralized monitoring dashboard

I would build an operational dashboard using Prometheus, Grafana, cloud monitoring services and warehouse audit tables.

The following illustrates what a healthy system might look like.

[data-warehouse-diagram:dw-million-monitoring]

Illustrative dashboard snapshot, not live metrics: input **1.02 million/second**, processing **1.08 million/second**, P99 freshness **eighty-four seconds**, five-minute compliance **99.98%** against **99.9%**, lag **4.2 million** with reported oldest-event age **seven seconds**, checkpoint **twelve seconds** at **thirty-second** interval. Reported utilization: Kafka **56%**, Flink **68%**, warehouse ingestion **62%**, warehouse analytics **47%**. The nominal aggregate drain rate is **sixty thousand/second**, giving **seventy seconds** to clear 4.2 million only if rates remain constant. Lag age is independently measured; do not infer it exactly from the count. The source supplied P50/P95/P99 trend labels without samples, so no historical time series is invented.

### 9.8 Implement proactive alerting

Alerts should trigger before the SLA is violated.

| Metric                          | Warning            | Critical           |
| ------------------------------- | ------------------ | ------------------ |
| P99 end-to-end latency          | 120 sec            | 240 sec            |
| Oldest unprocessed event        | 60 sec             | 180 sec            |
| Kafka disk utilization          | 70%                | 85%                |
| Flink checkpoint duration       | 30 sec             | 90 sec             |
| Consecutive checkpoint failures | 2                  | 5                  |
| Warehouse ingestion throttling  | Sustained increase | Blocking ingestion |
| Gold table freshness            | 120 sec            | 240 sec            |

These are illustrative thresholds. Production alerts should include evaluation windows, minimum traffic levels and appropriate severity rules.

I would send notifications through PagerDuty, Slack or the enterprise incident management platform.

### 9.9 Synthetic end-to-end monitoring

I would periodically publish a known synthetic event.

```json
{
  "event_id": "CANARY-20261213-100000",
  "event_type": "PIPELINE_HEALTH_CHECK",
  "event_time": "2026-12-13T10:00:00Z"
}
```

A monitoring service would track the event through Kafka, Flink, the warehouse and the final serving layer.

This verifies that the complete analytical pipeline is functional.

Synthetic events should be clearly marked and excluded from genuine business metrics.

At one million events/sec, I would not generate full distributed traces for every event. Instead, I would use aggregated latency histograms, sampled tracing, synthetic events and detailed tracing for failures.

### 9.10 Monitor completeness as well as freshness

A common mistake is calculating freshness using only:

```sql
SELECT MAX(event_time)
FROM fact_transactions;
```

A single recent event can make the table appear healthy even if millions of earlier events are missing.

Instead, I would monitor:

- Source and destination record counts.
- Per-partition processing progress.
- Contiguous committed source offset ranges.
- Event-time completeness watermarks.
- Missing and duplicate events.
- Quarantined records.
- Financial control totals.

Account for every accepted source identity in the correct output or a durable, owned exception/recovery state; quarantine is not successful business publication. Reconcile duplicates, expected filtering, valid offset gaps and late corrections rather than equating offsets numerically with row counts. Define freshness eligibility and exclusions before incidents, preserve the missed-event denominator, and distinguish service availability of 99.99% from the 99.9% event freshness objective.

[data-warehouse-diagram:dw-million-completeness]

## 10. How would you handle failures and disaster recovery?

At this scale, infrastructure failures must be treated as normal operating conditions rather than exceptional scenarios.

### 10.1 Failure handling strategy

| Failure                           | Recovery approach                                    |
| --------------------------------- | ---------------------------------------------------- |
| Producer failure                  | Durable outbox and idempotent retries                |
| Kafka broker failure              | Replica leader election                              |
| Availability zone failure         | Multi-AZ deployment and spare capacity               |
| Flink task failure                | Restore checkpoint and replay                        |
| Flink cluster failure             | Restore application from durable state               |
| Warehouse unavailable             | Buffer processed events or persist to object storage |
| Invalid schema                    | Quarantine affected records and alert owners         |
| Duplicate ingestion               | Event ID deduplication and idempotent writes         |
| Incorrect business transformation | Versioned code rollback and replay                   |
| Regional outage                   | Secondary-region recovery architecture               |

### 10.2 Decouple the warehouse from stream processing

For additional resilience, I would introduce a processed Kafka topic between Flink and the warehouse ingestion service.

[data-warehouse-diagram:dw-million-buffered]

This makes the streaming transformation and warehouse ingestion layers independently recoverable.

If the warehouse becomes temporarily unavailable, Flink can continue processing into the durable intermediate topic, subject to available capacity.

The disadvantage is additional network traffic, storage, latency and operating cost.

### 10.3 Dead-letter queue

Malformed records should not block an entire high-throughput pipeline.

I would route invalid events to a quarantine topic or dead-letter queue with the following metadata:

```json
{
  "event_id": "EVT00992",
  "source_topic": "transactions",
  "source_partition": 12,
  "source_offset": 9991,
  "error_code": "INVALID_SCHEMA",
  "error_message": "Invalid transaction amount",
  "pipeline_version": "v3.2",
  "retry_count": 3
}
```

The raw payload or a secure reference to it should also be retained where appropriate.

At one million events/sec, even a 0.1% rejection rate means:

**One million × 0.001 = one thousand rejected events/second.**

That is 86.4 million rejected events per day.

The dead-letter queue therefore requires its own monitoring, capacity planning, data protection and controlled reprocessing workflow.

Quarantining events must not silently exclude them from completeness accounting.

[data-warehouse-diagram:dw-million-dlq]

### 10.4 Historical backfills

Historical backfills should run separately from live streaming.

I would use Spark to process historical data from S3 or another object storage system.

[data-warehouse-diagram:dw-million-backfill]

I would coordinate overlapping live and historical writes using partition ownership, source versions, staged cutovers or other suitable concurrency controls.

This avoids historical records overwriting newer streaming updates.

### 10.5 Disaster recovery

I would deploy the primary streaming infrastructure across multiple availability zones and define a secondary-region recovery strategy.

An illustrative set of regional recovery objectives:

| Objective                      | Target           |
| ------------------------------ | ---------------- |
| Recovery Point Objective (RPO) | Under 1 minute   |
| Recovery Time Objective (RTO)  | Under 15 minutes |
| Raw event retention            | 365 days         |
| Streaming replay retention     | 72 hours         |
| Recovery testing               | Quarterly        |

Replicate required events/raw data, schema and reference versions, compatible state/checkpoints, catalogs, keys/policies, ingestion progress, idempotency ledgers and infrastructure definitions within residency constraints. Cross-region replay may change Kafka offsets, so preserve stable business identities and source-origin metadata. Fence the previous writer/region before activating a replacement and validate common recovery versions; replicated data alone is not a tested RPO/RTO.

A 15-minute regional RTO is different from a five-minute normal-operation freshness SLA. If the business requires five-minute freshness even during complete regional failure, a more expensive hot-standby or active-active architecture with tested failover would be necessary.

[data-warehouse-diagram:dw-million-recovery]

## 11. How would you ensure cost efficiency?

Processing 86.4 TB of raw data every day can become extremely expensive if every event is repeatedly copied, transformed and scanned.

I would optimize cost at every architectural layer.

| Optimization                       | Benefit                                   |
| ---------------------------------- | ----------------------------------------- |
| Kafka compression                  | Reduce disk and network consumption       |
| Producer batching                  | Reduce request overhead                   |
| Streaming-side filtering           | Reduce unnecessary downstream processing  |
| Parquet and Iceberg                | Efficient historical storage and querying |
| Shorter native warehouse retention | Reduce expensive storage duplication      |
| Incremental SQL transformations    | Avoid full historical scans               |
| Precomputed business aggregates    | Reduce repeated dashboard computation     |
| Bounded state retention            | Control Flink state and checkpoint costs  |
| Autoscaling                        | Match compute capacity to traffic         |
| Dedicated backfill resources       | Protect streaming SLA                     |

### Example: Streaming pre-aggregation

Suppose one million events/sec primarily feed dashboards reporting one-minute metrics for 10,000 combinations of business dimensions.

Without pre-aggregation:

**One million × sixty = sixty million events/minute.**

With one aggregate record per dimension combination per minute:

**Ten thousand final aggregate rows/minute under the stated grain.**

[data-warehouse-diagram:dw-million-cost]

Sixty million input events/minute divided by ten thousand final dimension/window rows gives **six thousand times fewer rows**, or **99.9833%** reduction. This assumes one final row per group; early provisional updates and late corrections add output. It is a dashboard row-count model, not guaranteed byte, compute or bill reduction.

The detailed events would remain in the lakehouse for drill-down, auditing and reprocessing.

I would track cost per million events, cost per TB ingested, storage amplification and cost per analytical query as ongoing efficiency metrics.

## 12. Production implementation and performance testing

I would not immediately deploy the complete estimated infrastructure. I would progressively validate the architecture.

1. **Phase 1: Define contracts and SLAs**

   Establish event schemas, stable identifiers, ordering requirements, security classifications, retention and freshness definitions.
2. **Phase 2: Benchmark streaming ingestion**

   Test producer throughput, partition distribution, compression, broker utilization, replication and independent consumer groups.
3. **Phase 3: Benchmark stream processing**

   Test realistic state sizes, joins, deduplication, checkpoints, serialization and event-time windows.
4. **Phase 4: Benchmark warehouse ingestion**

   Validate streaming APIs, concurrent writers, batching, quota limits, SQL transformation capacity and reporting concurrency.
5. **Phase 5: Perform integrated load testing**

   Progressively test 100,000, 500,000, 1 million and 3 million events/sec using representative traffic patterns.
6. **Phase 6: Perform failure injection**

   Terminate workers and brokers, throttle warehouse ingestion, introduce skew, simulate duplicate events and validate checkpoint restoration.
7. **Phase 7: Validate business correctness**

   Compare source and destination counts, financial totals, CDC versions, aggregate values and replay outcomes.
8. **Phase 8: Production rollout**

   Run shadow traffic, validate results against the existing platform, gradually increase traffic and establish operational runbooks.

The acceptance criteria must include sustained throughput, peak throughput, end-to-end latency, completeness, duplicate handling, recovery time and cost.

A successful short-duration throughput test is not sufficient. I would also perform multi-day soak testing to expose state growth, memory leaks, checkpoint degradation, storage exhaustion and small-file accumulation.

## 13. Final architecture and estimated capacity

Based on the assumptions established earlier, my proposed architecture would be:

[data-warehouse-diagram:dw-million-final]

### Illustrative infrastructure sizing

| Component                      | Initial design estimate                   |
| ------------------------------ | ----------------------------------------- |
| Average event throughput       | 1 million/sec                             |
| Peak event throughput          | 3 million/sec                             |
| Average raw throughput         | 1 GB/sec                                  |
| Peak raw throughput            | 3 GB/sec                                  |
| Daily raw data volume          | 86.4 TB                                   |
| Monthly raw data volume        | 2.592 PB                                  |
| Kafka input partitions         | Approximately 600                         |
| Kafka brokers                  | 90 under conservative sizing assumptions  |
| Kafka replication factor       | 3                                         |
| Kafka retention                | 72 hours                                  |
| Raw-topic replicated storage   | Approximately 259 TB at 3:1 compression   |
| Raw-topic provisioned disk     | Approximately 370 TB                      |
| Flink processing parallelism   | 450–500 bottleneck-stage subtasks         |
| Checkpoint interval            | Initially 30 seconds                      |
| Deduplication state retention  | Initially 15 minutes                      |
| Compressed annual raw archive  | Approximately 10.51 PB at 3:1 compression |
| Warehouse ingestion            | Parallel streaming or micro-batch writes  |
| Normal-operation freshness SLA | 5 minutes                                 |
| Monitoring                     | Prometheus, Grafana, cloud-native metrics |

These are planning estimates, not validated infrastructure requirements. Additional processed topics, cleaned historical datasets, longer peak durations, multiple consumer groups, state backend overhead and warehouse compute would need to be sized separately. I would not finalize broker counts or processing parallelism without representative benchmarks.

## 14. Interview-ready answer

If I were answering this question in a senior data engineer or data architect interview, I would summarize it as follows:

> I would design a distributed streaming lakehouse architecture integrated with an analytical data warehouse. Assuming an average event size of 1 KB, one million events per second translates to approximately 1 GB per second or 86.4 TB per day. I would design for three times peak traffic and maintain sufficient capacity for failure recovery.
>
> I would prefer managed Apache Kafka because of its partition-based scalability, durable event retention, replayability and integration with multiple downstream consumers. For an AWS-native or GCP-native organization, Kinesis or Pub/Sub would also be viable alternatives.
>
> I would use Apache Flink for continuous stateful processing, including schema validation, deduplication, CDC processing, enrichment and event-time aggregation. Spark Structured Streaming would also be a strong alternative because the five-minute SLA allows micro-batch processing. I would use Spark separately for historical backfills and warehouse-native SQL for incremental business transformations.
>
> Exactly-once outcomes would be implemented using stable event identifiers, producer idempotency, transactional outbox patterns, stream-processing checkpoints, compatible transactional sinks and idempotent warehouse writes. I would not rely solely on Kafka or Flink's exactly-once guarantees because external warehouse writes require additional coordination.
>
> Backpressure would be handled through Kafka buffering, bounded processing queues, Flink's backpressure mechanism, sink batching, workload isolation and autoscaling based on consumer lag, throughput and resource utilization.
>
> To maintain the five-minute SLA, I would allocate latency budgets across ingestion, processing, warehouse loading, business transformations and serving. I would publish provisional aggregates early and correct them when late-arriving events are received.
>
> Finally, I would implement centralized monitoring of P50, P95 and P99 end-to-end latency, per-partition lag age, checkpoint health, warehouse ingestion throughput, completeness and duplicate business effects. Raw events would be archived in object storage to support replay, reconciliation and disaster recovery.

**The most important architectural principle:** a system processing one million events per second must be designed not only to sustain that throughput, but also to recover from failures, preserve business correctness and catch up on accumulated backlog without continuously violating its data freshness SLA.
