# How does the BigQuery Storage Write API work?

The **BigQuery Storage Write API** is a high-performance data ingestion API that allows applications to write data directly into BigQuery tables using gRPC-based streaming connections.

It provides a unified interface for both real-time streaming and batch-oriented ingestion, with support for:

- High-throughput, asynchronous data ingestion.
- At-least-once and exactly-once delivery semantics.
- Stream offsets to prevent duplicate writes.
- Atomic commits across multiple pending streams belonging to the same table.
- Parallel ingestion from distributed producers.
- Protocol Buffers and Apache Arrow serialization.
- Data availability immediately after successful writes or after an explicit commit, depending on the stream type.

Unlike the legacy `tabledata.insertAll` streaming API, the Storage Write API provides explicit mechanisms for exactly-once writes and transactional batch ingestion.

## 1. BigQuery Storage Write API architecture

### How data flows internally

1. The producer reads records from a source such as Kafka, Pub/Sub or a transactional database.
2. Records are transformed and serialized into a supported format.
3. The producer uses an existing write stream or creates an application-managed stream.
4. The producer opens a bidirectional gRPC connection using the `AppendRows` RPC.
5. Multiple batches of records are sent asynchronously over the connection.
6. BigQuery validates the records and appends them to the specified stream.
7. BigQuery returns an acknowledgment or error.
8. Records become queryable according to the stream's visibility and commit semantics.

The API does not require a separate SQL `INSERT` statement or load job for every batch. Persistent connections and asynchronous writes significantly reduce ingestion overhead.

[data-warehouse-diagram:bq-write-architecture]

Google's documentation also describes a REST-based ingestion interface (the former legacy streaming insert API), but the stream types, offsets and transactional capabilities discussed below belong to the gRPC-based Storage Write API.

## 2. What are the different types of write streams?

A write stream is a logical channel through which an application writes records into a particular BigQuery table.

There are four commonly discussed stream options. The default stream is an automatically available committed-type stream; default versus application-created committed streams are two usage options, not separate enum types.

[data-warehouse-diagram:bq-write-streams]

| Feature                   | Default             | Committed                 | Pending                                               | Buffered                          |
| ------------------------- | ------------------- | ------------------------- | ----------------------------------------------------- | --------------------------------- |
| Explicit stream creation  | No                  | Yes                       | Yes                                                   | Yes                               |
| Delivery semantics        | At-least-once       | Exactly-once with offsets | Exactly-once with offsets and correct commit handling | Exactly-once with offsets         |
| Supports write offsets    | No                  | Yes                       | Yes                                                   | Yes                               |
| Data visibility           | Immediate           | Immediate                 | After commit                                          | After flush                       |
| Explicit commit required  | No                  | No                        | Yes                                                   | Flush required                    |
| Finalization              | Not supported       | Optional                  | Required                                              | Optional                          |
| Primary use case          | Real-time ingestion | Reliable streaming        | Atomic batch ingestion                                | Controlled incremental visibility |
| Implementation complexity | Low                 | Medium–high               | High                                                  | High                              |

Exactly-once behavior for application-created streams depends on the producer correctly managing offsets; it is not automatically guaranteed simply by selecting a stream type.

### 2.1. Default stream

Every BigQuery table automatically has a default write stream.

Its resource name follows this structure:

```text
projects/my-project/datasets/sales/tables/orders/streams/_default
```

Applications do not need to create this stream explicitly. Multiple producers can simultaneously write to it.

**Characteristics:**

- No stream lifecycle management.
- Multiple concurrent connections.
- Low ingestion latency.
- At-least-once delivery.
- No application-specified stream offsets.
- Relatively straightforward horizontal scaling.

**Example**

Suppose an e-commerce application generates the following events:

```json
[
  {"event_id": "E101", "order_id": 101, "amount": 500},
  {"event_id": "E102", "order_id": 102, "amount": 750}
]
```

The producer writes these records successfully, but the acknowledgment is lost because of a network interruption.

The producer retries the same request.

The destination table might contain:

| event_id | order_id | amount |
| -------- | -------- | ------ |
| E101     | 101      | 500    |
| E102     | 102      | 750    |
| E101     | 101      | 500    |
| E102     | 102      | 750    |

Because the default stream does not support explicit write offsets, BigQuery cannot identify the retry as the same logical append.

**When would you use it?**

For clickstream analytics, application logs, IoT telemetry, raw CDC ingestion and other workloads where duplicates can be tolerated or removed downstream.

For most streaming workloads without strict sink-level exactly-once requirements, the default stream is a good starting point.

### 2.2. Committed stream

A committed stream is explicitly created by the application.

Unlike the default stream, it supports producer-supplied offsets that enable idempotent writes.

Successfully appended records are immediately available for queries.

**API lifecycle:**

[data-warehouse-diagram:bq-write-committed]

Despite its name, a committed stream does not require a separate commit operation after each write.

Consider the following requests:

| Request | Starting offset | Records | Stored offsets |
| ------- | --------------- | ------- | -------------- |
| Batch 1 | 0               | 1,000   | 0–999          |
| Batch 2 | 1,000           | 1,000   | 1,000–1,999    |
| Batch 3 | 2,000           | 500     | 2,000–2,499    |

If Batch 2 is retried with offset `1000`, the same range cannot be appended again.

**Typical use cases:** financial transaction ingestion, payment events, billing pipelines, inventory events and low-latency applications requiring strict retry deduplication.

The major trade-off is that the application must maintain durable stream identities, offsets, ownership and recovery state.

### 2.3. Pending stream

Pending streams are designed for transactional batch ingestion.

Records are written into streams but remain invisible to queries until explicitly committed.

**API lifecycle:**

[data-warehouse-diagram:bq-write-pending]

Suppose a Spark job processes 100 million records using 100 workers.

Each worker creates or receives a pending stream and writes one million records.

After every worker successfully finishes and finalizes its stream, the coordinator commits the selected streams together.

All 100 million records become visible as one atomic batch.

If one worker fails, the coordinator can withhold the commit until that worker's portion is successfully recovered.

**Typical use cases:** distributed ETL, Spark batch processing, scheduled data warehouse ingestion, reconciled financial batches and large-scale historical data loading.

### 2.4. Buffered stream

Buffered streams provide more granular control over when appended records become visible.

Instead of committing the entire finalized stream, the application calls `FlushRows` to advance the visibility boundary.

For example, assume 3,000 records have been appended:

[data-warehouse-diagram:bq-write-buffered]

Calling:

```text
FlushRows(offset=1999)
```

Makes records at offsets 0 through 1999 visible. The remaining records stay buffered.

A subsequent operation:

```text
FlushRows(offset=2999)
```

Makes the remaining records visible.

Buffered streams are an advanced feature primarily intended for frameworks such as Apache Beam. Google generally recommends committed or pending streams for ordinary custom ingestion applications.

## 3. What is the difference between at-least-once and exactly-once delivery?

Delivery semantics determine what happens when failures, retries and restarts occur during ingestion.

### At-least-once delivery

Every record is eventually delivered at least once, assuming the producer implements reliable retries and the source retains unacknowledged records.

However, the same record might be delivered multiple times.

[data-warehouse-diagram:bq-write-at-least]

Advantages include simpler implementation, easier scaling and reduced checkpoint management.

The disadvantage is that downstream queries can produce incorrect results when duplicates are not handled.

For example, a duplicated ₹50,000 payment record could incorrectly increase reported revenue by ₹50,000.

### Exactly-once delivery

Exactly-once writes ensure that retrying an already successful append does not insert the same batch again at that stream position.

[data-warehouse-diagram:bq-write-exactly-once]

[data-warehouse-diagram:bq-write-delivery-counts]

For a five-record batch retried after an uncertain acknowledgment, default-stream ingestion can leave ten rows. A correctly recovered offset-based append retains five, provided the retry uses the original stream and identical batch.

### Important distinction: sink-level vs end-to-end exactly-once

BigQuery guarantees offset-based idempotency **within a particular write stream**.

It does not automatically guarantee uniqueness across an entire table.

Suppose the producer writes:

```text
Stream A, offset 0, event_id = E100
Stream B, offset 0, event_id = E100
```

Both writes can succeed because the offsets belong to different streams.

Likewise, inserting the same event at two different offsets in one stream can succeed.

[data-warehouse-diagram:bq-write-scope]

End-to-end exactly-once processing therefore requires coordination across the source, processing engine, checkpoints and destination.

| Component                 | Responsibility                          |
| ------------------------- | --------------------------------------- |
| Kafka / Pub/Sub           | Durable event delivery and replay       |
| Processing engine         | Deterministic processing and recovery   |
| Checkpoint store          | Track source progress and sink progress |
| Storage Write API         | Idempotent append within each stream    |
| Business-level validation | Detect duplicate logical events         |

This distinction is particularly important in senior data engineering interviews.

## 4. How are stream offsets used to prevent duplicate writes?

A write offset represents a zero-based row position within a BigQuery write stream.

It is not a timestamp, event identifier, byte position or Kafka offset.

BigQuery accepts an offset-based append only when the requested starting position matches the current append boundary of the stream.

### Example

Initially, the stream is empty:

```text
Current stream end = 0
```

The first request contains three records.

```text
AppendRows(
    stream = "stream_123",
    offset = 0,
    rows = [A, B, C]
)
```

After the successful append:

| Offset | Record |
| ------ | ------ |
| 0      | A      |
| 1      | B      |
| 2      | C      |

The next expected offset is `3`.

The second request contains two records.

```text
AppendRows(
    stream = "stream_123",
    offset = 3,
    rows = [D, E]
)
```

The next expected offset becomes `5`.

The formula is:

**Next offset = starting offset + number of appended rows.**

[data-warehouse-diagram:bq-write-offsets]

With A–E stored at row offsets zero through four, the append boundary is five. Appending F, G and H at offset five stores three rows and moves the boundary to eight. A request below the current boundary conflicts; one above it creates a gap and is rejected.

### Offset-related responses

| Current stream end | Requested offset | Result            |
| ------------------ | ---------------- | ----------------- |
| 1,000              | 1,000            | Successful append |
| 1,000              | 500              | `ALREADY_EXISTS`  |
| 1,000              | 1,500            | `OUT_OF_RANGE`    |

`ALREADY_EXISTS` can be treated as a successful retry only when the producer knows that the requested offset corresponds to the same previously submitted batch.

BigQuery does not compare the business payload of the original request against the retry.

`OUT_OF_RANGE` generally indicates a missing earlier append or an incorrectly calculated offset. The producer must recover the missing batch or reconcile its checkpoint before continuing.

### Simplified implementation

The helpers below describe an application recovery protocol, not a drop-in SDK client. Persist the exact serialized output or a durable payload reference, schema/transform version and hash before sending. Recover an existing PREPARED intent before reading a new source range. Hashes alone cannot reconstruct lost payloads. The ACKED ledger state and both progress values must be updated together under a checked ownership epoch; acknowledge the source only afterwards. Empty-output source ranges require a durable filter/quarantine disposition and checkpoint advancement without an empty append.

```python
# Conceptual single-batch recovery step; helpers enforce the documented contracts.
def write_next_batch(owner):
    checkpoint = load_owned_checkpoint(owner)
    intent = load_unresolved_intent(owner.partition)
    if intent is None:
        source_batch = read_from_offset(checkpoint.next_source_offset)
        intent = prepare_batch_intent_transactionally(owner, checkpoint, source_batch)

    # Reload the exact durable output; do not regenerate a different batch on recovery.
    rows = load_and_verify_exact_rows(intent)
    assert_owned_and_valid_intent(owner, checkpoint, intent, rows)
    if intent.row_count:
        response = append_rows(
            stream=intent.bq_stream_name,
            offset=intent.bq_start_offset,
            rows=rows,
        )
        if not (response.success or confirmed_same_batch_retry(response, intent)):
            raise RecoverSameIntent(response)

    # Atomic ledger + source-next + sink-next update with ownership/CAS checks.
    commit_acked_checkpoint_transactionally(owner, checkpoint, intent)
    acknowledge_source(intent.source_end_offset_exclusive)
```

In production, the batch intent should include the source positions, stream name, row count and enough information to reproduce the exact same batch during recovery.

[data-warehouse-diagram:bq-write-recovery-loop]

## 5. How do pending streams support atomic commits?

Pending streams allow multiple distributed workers to independently write data and publish the combined result through a single atomic operation.

Consider an ETL pipeline that processes 40 million financial transactions every hour.

The processing is distributed across four workers.

| Worker    | Assigned records | Pending stream |
| --------- | ---------------- | -------------- |
| Worker 1  | 10 million       | Stream A       |
| Worker 2  | 10 million       | Stream B       |
| Worker 3  | 10 million       | Stream C       |
| Worker 4  | 10 million       | Stream D       |
| **Total** | **40 million**   | **4 streams**  |

[data-warehouse-diagram:bq-write-pending-workers]

### Step 1: Create pending streams

The coordinator creates four application-managed streams.

```python
# Conceptual coordinator fragment. Persist each stream identity before assignment.
streams = []
for worker in workers:
    stream = create_write_stream(table="sales.transactions", type="PENDING")
    persist_worker_stream_assignment(worker, stream.name)
    streams.append(stream.name)
```

### Step 2: Write records independently

Each worker appends its assigned records to its respective stream.

```python
# Resolve each append before proceeding in this simplified sequential worker.
append_and_confirm(stream=stream_a, offset=0, rows=batch_1)
append_and_confirm(stream=stream_a, offset=len(batch_1), rows=batch_2)
```

During this stage, the destination table's readers cannot see the new records.

### Step 3: Finalize each stream

After successfully appending every assigned record, each worker calls:

```python
response = finalize_write_stream(stream=stream_a)
written_rows = response.row_count
if written_rows != expected_rows:
    raise ValueError("Finalized row count does not match the worker assignment")
```

Finalization seals the stream, preventing further appends.

The returned row count can be compared against the expected number of records.

Finalization alone does not publish pending data.

### Step 4: Validate the entire batch

The coordinator checks that:

- Every logical worker partition has completed.
- Actual and expected record counts match.
- No worker has unresolved write failures.
- Required data quality checks have passed.
- Only one successful stream attempt is selected per logical partition.

[data-warehouse-diagram:bq-write-pending-validation]

### Step 5: Commit all streams atomically

```python
# Return an existing frozen intent on recovery; never replace its stream set.
stream_names = load_or_prepare_validated_commit_intent(
    logical_batch_id, [stream_a, stream_b, stream_c, stream_d]
)
response = batch_commit_write_streams(
    parent="projects/p/datasets/sales/tables/transactions",
    write_streams=stream_names,
)
if response.stream_errors:
    raise ReconcileOriginalCommit(response.stream_errors)
if not response.commit_time:
    raise ReconcileOriginalCommit("No confirmed commit timestamp")
persist_confirmed_commit(logical_batch_id, stream_names, response.commit_time)
```

The coordinator verifies that the commit succeeded and checks the response for stream-level errors.

The complete batch becomes visible together.

### What if one worker fails?

Suppose Worker 3 fails after writing six million out of its assigned ten million records.

[data-warehouse-diagram:bq-write-pending-recovery]

The workers have written ten, ten, six and ten million rows: thirty-six million staged and zero new rows visible while the coordinator withholds the commit. Recover the missing four million rows before publishing the complete forty-million-row batch.

Worker 3 can either resume its original stream using its persisted offsets or reprocess its entire partition into a replacement stream.

If a replacement is created, the incomplete original stream must be excluded from the commit.

### Important transactional limitations

Pending stream commits are atomic across the selected streams of **one destination table**. They do not provide a general-purpose distributed transaction spanning multiple BigQuery tables, Kafka offsets or external databases.

Additionally, pending data is temporary. Google's documentation specifies a four-hour post-finalization buffering window and a 24-hour deadline for committing pending streams. Production pipelines should commit promptly rather than treating these streams as durable long-term storage.

## 6. What happens if the producer fails after writing records?

This is one of the most important scenarios when designing a reliable ingestion pipeline.

There are several possible failure points.

### Scenario 1: Producer fails before BigQuery receives the request

[data-warehouse-diagram:bq-write-before-send]

On restart, the producer rereads the unacknowledged source records and submits the batch again.

No duplicates occur from the failed attempt because nothing was written.

### Scenario 2: BigQuery writes records, but the producer fails before receiving acknowledgment

[data-warehouse-diagram:bq-write-lost-ack]

BigQuery's next expected offset is now `1500`, but the producer's durable checkpoint may still contain `1000`.

When the producer restarts, it retries the identical batch at offset `1000`.

BigQuery returns:

```text
ALREADY_EXISTS
```

The recovered producer verifies that this is the previously submitted batch, advances its checkpoint to `1500` and continues.

This is the primary benefit of offset-based idempotency.

With the default stream, the same retry could insert another 500 rows.

### Scenario 3: Producer receives acknowledgment but fails before committing Kafka offsets

Consider a Kafka-to-BigQuery pipeline:

```text
Kafka offsets: 5000–5999
BigQuery starting offset: 2000
Number of records: 1000
```

BigQuery successfully appends all 1,000 records, but the consumer crashes before committing the Kafka offset.

When the consumer restarts, Kafka delivers those records again.

The producer must recover the original mapping:

```text
Kafka offsets:     5000–5999
BigQuery stream:   stream_ABC
BigQuery offset:   2000
Row count:         1000
```

It retries against the original stream and original BigQuery offset.

If it instead creates a new stream and writes at offset zero, duplicates may appear.

[data-warehouse-diagram:bq-write-source-mapping]

### Scenario 4: Producer commits Kafka offsets before writing to BigQuery

[data-warehouse-diagram:bq-write-early-commit]

This can cause permanent data loss in the pipeline's normal recovery process.

**The source checkpoint must not advance beyond data that has been successfully persisted to the sink or to a durable recoverable intermediate store.**

### Scenario 5: Coordinator fails after committing pending streams

Suppose all pending streams have been finalized and the coordinator submits the batch commit.

BigQuery successfully commits the batch, but the coordinator crashes before recording the result.

On restart, the coordinator retrieves the persisted list of stream identifiers and retries or reconciles the same commit.

A pending stream cannot be successfully committed multiple times to append its data repeatedly. Reusing the original stream identities is therefore essential.

Creating an entirely new set of streams for an already committed logical batch could result in duplicate data.

[data-warehouse-diagram:bq-write-commit-retry]

### Failure-handling summary

| Failure point                                 | Recovery strategy                               |
| --------------------------------------------- | ----------------------------------------------- |
| Before sending request                        | Replay source batch                             |
| Network timeout                               | Retry identical batch and offset                |
| After successful append but before checkpoint | Recover original stream and offset              |
| Kafka offset not committed                    | Replay using persisted sink mapping             |
| Kafka offset committed prematurely            | Recover from source retention or archive        |
| Pending worker fails                          | Resume or replace its stream                    |
| Batch commit acknowledgment lost              | Reconcile or retry original stream commit       |
| Original stream cannot be recovered           | Reconcile using event IDs and controlled replay |

## 7. How would you maintain checkpoints for exactly-once ingestion?

Consider a custom application consuming data from Kafka and writing it into BigQuery.

The application needs a durable metadata store, such as PostgreSQL, Cloud Spanner or another transactional state store.

A checkpoint table could look like this:

```sql
CREATE TABLE ingestion_checkpoint (
    source_topic         VARCHAR(200),
    source_partition     INTEGER,
    next_source_offset   BIGINT,
    bq_stream_name       TEXT,
    next_bq_offset       BIGINT,
    owner_epoch          BIGINT,
    updated_at           TIMESTAMP,

    PRIMARY KEY (
        source_topic,
        source_partition
    )
);
```

Additionally, maintain a write-ahead batch ledger.

```sql
CREATE TABLE ingestion_batch (
    batch_id             VARCHAR(100) PRIMARY KEY,
    source_topic         VARCHAR(200),
    source_partition     INTEGER,
    source_start_offset  BIGINT,
    source_end_offset_exclusive BIGINT,
    bq_stream_name       TEXT,
    bq_start_offset      BIGINT,
    row_count            INTEGER,
    payload_hash         VARCHAR(128),
    payload_reference    TEXT,
    serialization_version VARCHAR(100),
    owner_epoch          BIGINT,
    status               VARCHAR(30)
);
```

Example batch ledger:

| Batch ID | Kafka offsets | BQ offset | Rows  | Status   |
| -------- | ------------- | --------- | ----- | -------- |
| B001     | 0–999         | 0         | 1,000 | ACKED    |
| B002     | 1000–1999     | 1,000     | 1,000 | ACKED    |
| B003     | 2000–2999     | 2,000     | 1,000 | PREPARED |

`PREPARED` indicates that the batch intent was persisted, but the BigQuery write outcome has not yet been durably recorded.

After a crash, the producer finds B003 and retries it at BigQuery offset `2000`.

[data-warehouse-diagram:bq-write-checkpoint]

### Why can't we directly use Kafka offsets as BigQuery offsets?

The two offsets represent different things.

Kafka offsets represent positions within a Kafka partition, while BigQuery offsets represent row positions in a BigQuery write stream.

Suppose the pipeline processes these records:

| Kafka offset | Transformation           | BigQuery offset |
| ------------ | ------------------------ | --------------- |
| 100          | Accepted                 | 0               |
| 101          | Filtered out             | —               |
| 102          | Accepted                 | 1               |
| 103          | Expanded into three rows | 2, 3, 4         |
| 104          | Accepted                 | 5               |

After processing these Kafka records:

```text
Next Kafka offset    = 105
Next BigQuery offset = 6
```

Filtering, aggregation, enrichment, one-to-many transformations and Kafka offset gaps can all cause the positions to diverge.

Therefore, maintain an explicit mapping between source progress and sink progress.

[data-warehouse-diagram:bq-write-offset-mapping]

### Handling consumer rebalancing

During a Kafka consumer group rebalance, partition ownership can move from one consumer to another.

The new owner must recover the existing checkpoint and resolve outstanding batches before submitting additional writes.

Use leases, ownership epochs or another fencing mechanism to prevent stale producers from continuing to modify the same logical partition state.

The simplest architecture assigns each active application-created stream to a single logical writer. A metadata ownership epoch alone cannot stop stale code from calling BigQuery: enforce exclusive writer access, including reconnects, and resolve outstanding batches during handoff. Do not interpret the single-active-connection rule as a complete application fencing protocol.

[data-warehouse-diagram:bq-write-ownership]

## 8. How would you design a high-throughput ingestion pipeline using the Storage Write API?

Let's design a production-grade pipeline that ingests **one million events per second** into BigQuery.

### 8.1. Requirements and capacity estimation

Assume the following requirements:

| Parameter                     | Requirement                            |
| ----------------------------- | -------------------------------------- |
| Peak event rate               | 1,000,000 events/sec                   |
| Average serialized event size | 500 bytes                              |
| Peak ingestion throughput     | 500 MB/sec                             |
| Data freshness SLA            | Under 10 seconds                       |
| Delivery semantics            | Exactly-once                           |
| Source                        | Apache Kafka                           |
| Destination                   | BigQuery                               |
| Processing                    | Validation, transformation, enrichment |

Required throughput:

**One million events/sec × five hundred bytes = 500 decimal MB/sec.**

If peak throughput is sustained throughout the day:

**500 MB/sec × 86,400 seconds = 43.2 decimal TB/day.**

[data-warehouse-diagram:bq-write-capacity]

At the assumed sustained peak, one million events/sec produces 86.4 billion records/day and 43.2 decimal TB/day. These are payload estimates, not billed storage or measured performance.

### 8.2. Proposed architecture

Conceptual architecture using committed streams and durable recovery state for a custom exactly-once writer.

[data-warehouse-diagram:bq-write-pipeline]

### 8.3. Determine the number of streams and connections

The throughput of an individual connection depends on network bandwidth, serialization overhead, schema complexity and backend conditions.

Google documents that an individual connection can generally support at least 1 MB/s and may exceed 10 MB/s. These figures are not guaranteed performance targets.

Assume load testing establishes sustainable throughput of 5 MB/s per connection.

**Required connections = 500 / 5 = one hundred, at full assumed utilization.**

With a target utilization of 70%:

**Connections at seventy-percent utilization = ceiling(500 / (5 × 0.7)) = 143.**

I would initially provision approximately 150–200 logical write connections for this example, subject to load testing.

For application-created streams, each stream supports only one active connection. The default stream, however, supports multiple concurrent connections.

[data-warehouse-diagram:bq-write-connections]

At the hypothetical measured five MB/s per connection, 500 MB/s needs one hundred fully utilized connections, or 143 at seventy-percent utilization. A two-MB payload batch gives about 250 requests/sec. Compared with the published default throughput values, 500 MB/s is about 167% of a 300-MB/s regional quota and 17% of a three-GB/s multi-region quota. Check actual project allocations and shared usage.

### 8.4. Batch records efficiently

Do not submit one request per event.

At one million events per second, that would generate one million API requests per second.

Instead, accumulate records into batches.

Assuming each record is 500 bytes:

| Batch size | Approximate rows/request | Requests/sec |
| ---------- | ------------------------ | ------------ |
| 500 bytes  | 1                        | 1,000,000    |
| 100 KB     | 200                      | 5,000        |
| 1 MB       | 2,000                    | 500          |
| 2 MB       | 4,000                    | 250          |
| 5 MB       | 10,000                   | 100          |

[data-warehouse-diagram:bq-write-batching]

At 500 MB/sec, one-hundred-KB payload batches need about five thousand requests/sec, one-MB batches five hundred, two-MB batches 250, and five-MB batches one hundred. Actual serialized request size includes framing and schema overhead.

Batching reduces network overhead, request processing overhead and CPU consumption.

A reasonable initial configuration for this hypothetical workload would be:

```text
Target batch size:       1–5 MB
Maximum batching delay:  200–1000 ms
Write mode:              Asynchronous
```

Flush a batch when either the size threshold or time threshold is reached. This prevents low-volume streams from buffering records indefinitely.

### 8.5. Use asynchronous writes

A synchronous producer works like this:

[data-warehouse-diagram:bq-write-synchronous]

While waiting for acknowledgments, the connection may remain underutilized.

An asynchronous producer can maintain multiple in-flight requests.

The producer assigns offsets before sending requests.

[data-warehouse-diagram:bq-write-asynchronous]

Responses arrive in request order on a given connection.

The producer should maintain a bounded in-flight request queue, retain unresolved batches and advance its durable checkpoint only through the highest contiguous successfully acknowledged range.

If Batch 2 fails, the producer must resolve Batch 2 before advancing beyond the missing range.

### 8.6. Reuse streams and connections

Avoid creating a new stream for every record or micro-batch.

Stream creation is a control-plane operation with separate quotas and latency overhead.

For continuous default/committed ingestion, reuse appropriate long-lived streams and connections, distribute writes across workers and scale gradually. Pending streams are finalized and committed per logical batch; do not reuse a finalized stream for another batch. Choose bounded lifecycle and recovery policies rather than creating a new stream for each record.

For default-stream workloads writing to many destination tables, supported client libraries can also multiplex traffic across shared connections.

### 8.7. Implement backpressure

Suppose Kafka produces 500 MB/s, but BigQuery temporarily accepts only 300 MB/s.

The backlog grows at:

**Backlog growth = 500 − 300 = two hundred decimal MB/sec.**

After ten minutes:

**Two hundred MB/sec × six hundred seconds = 120 decimal GB.**

[data-warehouse-diagram:bq-write-backpressure]

The constant-rate ten-minute model produces 300 GB, writes 180 GB and accumulates 120 decimal GB of backlog. Admission control should keep that backlog in a durable source rather than unbounded process memory.

If the producer continues buffering everything in memory, it could eventually encounter an out-of-memory error.

Production backpressure mechanisms include pausing Kafka partition consumption, limiting in-flight request bytes, applying exponential backoff with jitter, maintaining sufficient Kafka retention and resuming consumption when the destination recovers.

For a prolonged outage, a durable Cloud Storage archive can provide an additional replay mechanism.

### 8.8. Consider BigQuery quotas

Google's published Storage Write API defaults and limits include the following (checked December 18, 2026). Check project/location allocations before sizing; quotas can be adjusted and limits can change:

| Quota or limit                            | Published value              |
| ----------------------------------------- | ---------------------------- |
| Throughput in US/EU multi-regions         | 3 GB/sec per project         |
| Throughput in other regions               | 300 MB/sec per project       |
| Concurrent connections in multi-regions   | 20,000                       |
| Concurrent connections in single regions  | 5,000                        |
| Maximum `AppendRows` request size         | 20 MB                        |
| Stream creation                           | 10,000/hour/project/location |
| Streams per batch commit                  | 10,000                       |
| Pending bytes per commit in multi-regions | 10 TB                        |
| Pending bytes per commit in other regions | 1 TB                         |

Throughput quotas apply to the project containing the destination dataset, whereas connection quotas apply to the initiating client project.

[data-warehouse-diagram:bq-write-quotas]

For our 500 MB/s workload, the standard single-region throughput quota would be insufficient.

I would request a quota increase with appropriate peak-traffic headroom or evaluate a multi-region deployment if the application's residency and latency requirements permit it.

## 9. Implementing the pipeline using Dataflow

Instead of implementing custom stream management, checkpointing and offset recovery, we can use Apache Beam with Google Cloud Dataflow.

Dataflow's BigQuery connector provides two relevant write methods.

| Method                      | Delivery semantics       | Complexity           | Relative overhead |
| --------------------------- | ------------------------ | -------------------- | ----------------- |
| `STORAGE_WRITE_API`         | Exactly-once sink writes | Managed by connector | Higher            |
| `STORAGE_API_AT_LEAST_ONCE` | At-least-once            | Managed by connector | Lower             |

Dataflow also manages stream sharding and supports failed-record outputs.

### Java Apache Beam example

```java
WriteResult result = events.apply(
    "WriteToBigQuery",
    BigQueryIO.writeTableRows()
        .to("my-project:analytics.events")
        .withSchema(tableSchema)
        .withCreateDisposition(
            BigQueryIO.Write.CreateDisposition.CREATE_NEVER
        )
        .withWriteDisposition(
            BigQueryIO.Write.WriteDisposition.WRITE_APPEND
        )
        .withMethod(
            BigQueryIO.Write.Method.STORAGE_WRITE_API
        )
        .withTriggeringFrequency(
            Duration.standardSeconds(5)
        )
        .withAutoSharding()
);
```

For at-least-once ingestion:

```java
.withMethod(
    BigQueryIO.Write.Method.STORAGE_API_AT_LEAST_ONCE
)
```

Failed records can be obtained using:

```java
result.getFailedStorageApiInserts();
```

The Java fragments assume a compatible pinned Beam SDK, a streaming PCollection<TableRow>, an existing matching table/schema and the appropriate imports, including org.joda.time.Duration. Route failed outputs to a durable dead-letter destination and reconcile them; retrieving the PCollection alone does not persist it. For the at-least-once alternative, select that method without copying exactly-once-specific triggering configuration.

For most GCP-native streaming applications, I would prefer Dataflow's managed connector over building a custom exactly-once writer unless there are specific requirements that the connector cannot satisfy.

A custom implementation provides more control but requires significantly more engineering effort to ensure correctness during retries, scaling and failures.

[data-warehouse-diagram:bq-write-dataflow]

## 10. How would you handle API errors in production?

Different errors require different recovery strategies.

[data-warehouse-diagram:bq-write-errors]

| Error                | Possible cause                       | Recommended action                      |
| -------------------- | ------------------------------------ | --------------------------------------- |
| `ALREADY_EXISTS`     | Previously written offset            | Confirm identical batch retry           |
| `OUT_OF_RANGE`       | Offset gap or invalid checkpoint     | Recover earlier writes                  |
| `UNAVAILABLE`        | Temporary service or network failure | Retry with backoff                      |
| `DEADLINE_EXCEEDED`  | Request timeout                      | Retry idempotently                      |
| `RESOURCE_EXHAUSTED` | Quota or resource pressure           | Throttle and investigate                |
| `INVALID_ARGUMENT`   | Invalid records or request           | Validate and correct data               |
| `PERMISSION_DENIED`  | Missing IAM permissions              | Correct permissions                     |
| `STREAM_FINALIZED`   | Write attempted after finalization   | Reconcile stream lifecycle              |
| `NOT_FOUND`          | Missing stream or table              | Investigate and reconcile before replay |

### Handling invalid records

Suppose an append request contains 4,000 records, of which three contain invalid values.

When the API rejects an append and provides row-level errors, the producer can isolate the invalid records, persist them to a dead-letter queue and retry the corrected batch.

However, removing rows changes the expected offsets.

```text
Original batch size: 4000
Invalid records:        3
Corrected batch size: 3997
```

If the original starting offset is `10000`:

```text
Correct next offset = 13997
```

Not `14000`.

If later asynchronous requests were already assigned offsets based on the original row count, those unresolved requests may also require offset reconciliation.

For a corrupted-row response, the API documents that no rows in that request are appended. Persist the three rejected records and revised intent before retrying the 3,997 valid rows at offset 10000; the next boundary is 13997. Do not change payload or row count after an uncertain timeout: retry the original bytes first. Re-plan later offsets only after resolving the rejected request and all outstanding appends. Transport uncertainty and explicit row rejection require different handling.

[data-warehouse-diagram:bq-write-invalid-rows]

### Dead-letter queue design

A failed-record table should retain enough information to identify, investigate and replay invalid events.

```json
{
  "event_id": "E100245",
  "source_topic": "payments",
  "source_partition": 18,
  "source_offset": 10234567,
  "error_code": "INVALID_ARGUMENT",
  "error_message": "Invalid timestamp value",
  "schema_version": 4,
  "original_payload": "...",
  "retry_count": 3,
  "failed_at": "2026-12-13T10:00:00Z"
}
```

For financial pipelines, silently dropping invalid records would be unacceptable. I would require reconciliation and controlled replay of quarantined events.

## 11. How would you handle schema evolution?

In production, the source schema and destination BigQuery schema will change over time.

For example:

**Version 1**

```text
event_id STRING
order_id INT64
amount NUMERIC
```

**Version 2**

```text
event_id STRING
order_id INT64
amount NUMERIC
currency STRING
```

The Storage Write API supports notification of destination schema changes.

A safe deployment sequence would be:

1. Add the new nullable column to BigQuery.
2. Update the schema registry or source schema.
3. Deploy producers supporting the new field.
4. Reconnect writers using the updated serialization schema where required.
5. Validate old and new records.

Adding nullable columns is generally easier to manage than deleting columns, renaming columns or changing existing data types.

For breaking changes, consider versioned destination tables, dual writing, controlled migrations or compatibility transformations.

[data-warehouse-diagram:bq-write-schema]

## 12. How would you design the destination BigQuery table?

High-throughput ingestion is only one part of the architecture. The destination table must also support efficient analytical workloads.

```sql
CREATE TABLE analytics.events (
    event_id STRING,
    event_type STRING,
    customer_id STRING,
    event_timestamp TIMESTAMP,
    ingestion_timestamp TIMESTAMP,
    source_topic STRING,
    source_partition INT64,
    source_offset INT64,
    amount NUMERIC,
    payload JSON
)
PARTITION BY DATE(event_timestamp)
CLUSTER BY event_type, customer_id
OPTIONS (
    require_partition_filter = TRUE,
    partition_expiration_days = 365
);
```

This design provides time-based partition pruning, clustering for frequently filtered columns, source-level traceability and retention management.

The choice of partitioning column should reflect the query patterns and the distribution of late-arriving records.

[data-warehouse-diagram:bq-write-destination]

### What if duplicates still occur?

Even with committed streams, duplicates may originate upstream or from incorrectly implemented replay procedures.

A downstream query can select one row per immutable business event within a governed report interval. Validate non-null stable IDs, same-ID payload agreement and timestamp/date stability first. The example only covers its selected interval; it does not enforce table-wide uniqueness or resolve conflicting versions. Ingestion-time selection alone cannot certify business precedence.

```sql
SELECT *
FROM analytics.events
WHERE event_timestamp >= @report_start AND event_timestamp < @report_end
QUALIFY ROW_NUMBER() OVER (
    PARTITION BY event_id
    ORDER BY ingestion_timestamp DESC, source_topic, source_partition, source_offset
) = 1;
```

For large pipelines, I would incrementally populate a curated deduplicated table rather than repeatedly execute deduplication across the entire historical dataset.

## 13. How would you monitor a production Storage Write API pipeline?

Monitoring should cover both the source and destination, not merely API request success.

| Metric                              | Purpose                            |
| ----------------------------------- | ---------------------------------- |
| Kafka consumer lag                  | Detect growing backlog             |
| Input events/sec                    | Measure incoming workload          |
| Successfully written rows/sec       | Measure sink throughput            |
| Append latency P95/P99              | Detect ingestion degradation       |
| End-to-end data freshness           | Validate business SLA              |
| In-flight request bytes             | Detect memory pressure             |
| API error rate                      | Identify service and data failures |
| Retry rate                          | Detect unstable connections        |
| Offset mismatch count               | Detect checkpoint inconsistencies  |
| Active streams                      | Monitor resource utilization       |
| Quota utilization                   | Prevent throttling                 |
| Dead-letter record count            | Monitor data quality               |
| Pending commit age                  | Detect stuck batch transactions    |
| Duplicate event count               | Validate ingestion correctness     |
| Source-to-sink row count difference | Detect potential data loss         |

### BigQuery monitoring query

BigQuery exposes Storage Write API ingestion statistics through:

```text
INFORMATION_SCHEMA.WRITE_API_TIMELINE
```

For example:

```sql
SELECT
    TIMESTAMP_TRUNC(start_timestamp, MINUTE) AS minute,
    dataset_id, table_id, stream_type,
    SUM(total_requests) AS total_requests,
    SUM(IF(error_code = 'OK', total_rows, 0)) AS successful_append_rows,
    SUM(IF(error_code = 'OK', total_requests, 0)) AS successful_requests,
    SUM(IF(error_code IS NOT NULL AND error_code != 'OK', total_requests, 0)) AS failed_requests,
    SUM(IF(error_code IS NULL, total_requests, 0)) AS unknown_status_requests,
    100 * SAFE_DIVIDE(
        SUM(IF(error_code IS NOT NULL AND error_code != 'OK', total_requests, 0)),
        SUM(IF(error_code IS NOT NULL, total_requests, 0))
    ) AS classified_request_error_percentage
FROM `region-us`.INFORMATION_SCHEMA.WRITE_API_TIMELINE
WHERE start_timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 HOUR)
GROUP BY minute, dataset_id, table_id, stream_type
ORDER BY minute DESC;
```

This view contains minute-level request statistics. Run the example in the US query location against the intended project, or substitute the actual matching region. The query labels successful append rows separately from unique or committed business rows, exposes unknown error-code buckets, and returns NULL rather than a healthy zero percentage when no classified requests exist. Add expected-table heartbeat checks: an absent group produces no row, not proof of zero errors. [WRITE_API_TIMELINE reference](https://docs.cloud.google.com/bigquery/docs/information-schema-write-api).

Successful request statistics are not a substitute for business-level reconciliation, particularly for pending streams and retried requests.

[data-warehouse-diagram:bq-write-monitoring]

### Example alert thresholds

| Alert                                       | Illustrative threshold                |
| ------------------------------------------- | ------------------------------------- |
| Ingestion lag                               | Greater than 60 seconds               |
| Data freshness                              | Greater than 10 seconds               |
| Write error rate                            | Greater than 1% for five minutes      |
| Quota utilization                           | Greater than 80%                      |
| Pending stream finalization age             | Greater than 30 minutes               |
| Unexpected duplicate financial transactions | Greater than zero                     |
| Unexpected offset errors                    | Sustained occurrence                  |
| Source-to-sink reconciliation mismatch      | Greater than expected transformations |

These thresholds should be adjusted according to the workload's SLA, traffic patterns and business criticality.

## 14. What are the cost and performance considerations?

The Storage Write API avoids the need for intermediate Cloud Storage files and repeated load jobs, but ingestion still carries costs.

The total pipeline cost includes ingestion charges, Dataflow or consumer compute, Kafka infrastructure, networking, checkpoint storage, BigQuery storage, downstream transformations and deduplication queries.

An important architectural decision is whether exactly-once writes are actually required.

[data-warehouse-diagram:bq-write-cost-choice]

| Workload                                 | Preferred ingestion method    |
| ---------------------------------------- | ----------------------------- |
| Application logs                         | Default stream                |
| Website clickstream                      | Default stream                |
| IoT sensor data                          | Default stream                |
| Financial transaction events             | Committed stream with offsets |
| Payment reconciliation                   | Committed or pending streams  |
| Distributed batch ETL                    | Pending streams or load jobs  |
| Historical 100 TB backfill               | GCS and batch load jobs       |
| Real-time Dataflow analytics             | Storage Write API connector   |
| Framework-managed incremental visibility | Buffered streams              |

For large historical backfills, Cloud Storage and standard BigQuery batch load jobs may be more economical than streaming every historical record. Load jobs using the shared slot pool do not incur ingestion compute charges, although storage and other associated costs still apply.

## 15. BigQuery Storage Write API vs legacy streaming API vs batch load jobs

| Feature                    | Storage Write API (gRPC)   | Legacy `insertAll`           | Batch load jobs                                 |
| -------------------------- | -------------------------- | ---------------------------- | ----------------------------------------------- |
| Communication              | Bidirectional gRPC         | REST/HTTP                    | Job-based API                                   |
| Data format                | Protobuf / Arrow           | JSON                         | Parquet, Avro, CSV, JSON, ORC                   |
| Throughput efficiency      | High                       | Relatively lower             | High for large batches                          |
| Data availability          | Immediate or controlled    | Near real time               | After job completion                            |
| Exactly-once support       | Stream offsets             | Best-effort deduplication    | Job-level retry idempotency with stable job IDs |
| Multi-stream atomic commit | Supported                  | Not supported                | Atomic destination update per load job          |
| Asynchronous streaming     | Supported                  | Request-based                | Asynchronous jobs                               |
| Stream lifecycle           | Supported                  | Not applicable               | Not applicable                                  |
| Intermediate GCS storage   | Not required               | Not required                 | Commonly used                                   |
| Best suited for            | Modern streaming pipelines | Existing legacy applications | Large scheduled ingestion                       |

## 16. Important interview traps

| Question                                                          | Correct answer                                                                            |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Does every committed stream guarantee exactly-once delivery?      | No. Explicit offsets and correct recovery are required.                                   |
| Can the default stream accept producer-supplied offsets?          | No.                                                                                       |
| Are Kafka offsets and BigQuery offsets interchangeable?           | No.                                                                                       |
| Does BigQuery deduplicate the same event across multiple streams? | No.                                                                                       |
| Does finalizing a pending stream make its records visible?        | No. An explicit commit is required.                                                       |
| Can a pending stream commit span multiple tables?                 | No.                                                                                       |
| Can an application append records after finalization?             | No.                                                                                       |
| Does a committed stream require an explicit commit?               | No.                                                                                       |
| Can pending stream commits be safely retried?                     | Yes, using the original stream identities.                                                |
| Does exactly-once ingestion guarantee global event ordering?      | No.                                                                                       |
| Does an offset represent a batch number?                          | No. It represents a row position.                                                         |
| Does `ALREADY_EXISTS` verify that the payloads are identical?     | No. The producer must ensure that.                                                        |
| Can BigQuery offsets be skipped?                                  | No. Appends must follow the current stream end.                                           |
| Is a write stream the same as a BigQuery table partition?         | No. They are independent concepts.                                                        |
| Does BigQuery automatically commit Kafka offsets?                 | No. Source checkpointing is the responsibility of the ingestion framework or application. |

## 17. Interview-ready answer

The BigQuery Storage Write API is a high-throughput ingestion interface that uses bidirectional gRPC connections to support both streaming and transactional batch ingestion.

It provides four stream options. The default stream supports immediate visibility and at-least-once delivery. Committed streams support immediate visibility and exactly-once writes through producer-managed offsets. Pending streams support atomic publication of distributed batches, while buffered streams allow applications to control visibility using flush operations.

Exactly-once writes are achieved by assigning each append request a row-based stream offset. If the producer fails after successfully writing records but before receiving acknowledgment, it can retry the same batch at the same offset without inserting duplicate records.

However, this guarantee is scoped to the individual stream. End-to-end exactly-once processing requires durable checkpointing, deterministic replay, stable stream identities and coordination with source offsets.

For a high-throughput production pipeline, I would use Kafka or Pub/Sub as a durable source, Dataflow or distributed consumers for processing, parallel write streams, asynchronous batched requests, bounded in-flight buffers, retry policies, dead-letter queues and comprehensive monitoring.

I would size the connections based on measured throughput, validate regional quotas, partition and cluster destination tables appropriately, and implement source-to-sink reconciliation.

**The most important architectural principle is that the Storage Write API provides the primitives for exactly-once ingestion, but the overall pipeline must correctly implement the recovery protocol to achieve end-to-end exactly-once processing.**

The capacity figures, checkpoint schemas and configuration thresholds above are illustrative design assumptions, not benchmarked production results. The low-level API examples are conceptual pseudocode; actual implementations should use the supported client libraries.

### Official documentation

- [BigQuery Storage Write API overview](https://cloud.google.com/bigquery/docs/write-api)
- [Streaming ingestion](https://cloud.google.com/bigquery/docs/write-api-streaming)
- [Batch ingestion and atomic commits](https://cloud.google.com/bigquery/docs/write-api-batch-load)
- [Storage Write API best practices](https://cloud.google.com/bigquery/docs/write-api-best-practices)
- [BigQuery quotas and limits](https://cloud.google.com/bigquery/quotas)
- [Dataflow BigQuery connector](https://cloud.google.com/dataflow/docs/guides/write-to-bigquery)
