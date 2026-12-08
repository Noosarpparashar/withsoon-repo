# How does Kafka achieve high throughput?

Kafka combines **append-oriented storage, OS page caching, batching, compression, efficient transfer paths, asynchronous clients, and partition-level parallelism** to reduce work per record and use disk/network/CPU capacity effectively.

These techniques work together. They do not guarantee a fixed events-per-second rate, and other messaging systems can use similar optimizations. Measure throughput with the required durability, ordering, payload, and latency settings intact.

## 1. Sequential append I/O

New records append to a partition log rather than updating arbitrary records in place. This reduces random I/O and enables efficient buffering and large contiguous transfers.

[kafka-reference:sequential-append-comparison]

Reduced seeks particularly benefit rotating disks; SSD performance also depends on the workload and storage stack. Multiple partitions can still contend for the same device, so append-oriented logs do not make storage bandwidth unlimited.

## 2. Zero-copy transfer where eligible

On supported serving paths, Kafka can use mechanisms such as Linux `sendfile()` to move file/page-cache data to a socket without a round trip through an application user-space payload buffer.

[kafka-reference:zero-copy-serving-path]

This reduces copying and CPU/system-call overhead, especially when consumers read cached log data. “Zero-copy” does not mean no data movement occurs anywhere. TLS, format conversion, and platform/runtime capabilities can prevent this path; Kafka's documented SSL path does not use ordinary `sendfile()`.

## 3. Operating system page cache

Kafka relies heavily on the filesystem page cache rather than duplicating the working log in a large JVM message cache. Writes can dirty cached pages that the OS later flushes; recent reads can be served from cache without another physical disk read.

This reduces disk I/O and JVM object/GC pressure. Older reads, cache misses, and working sets larger than cache still need storage access. Leave capacity for the OS and other memory users instead of assigning all broker RAM to the JVM heap.

## 4. Producer batching

The producer accumulates records into partition-specific batches and can include multiple batches in a broker request, amortizing protocol, network, and system-call costs.

[kafka-reference:batching-units-comparison]

| Producer setting | Purpose and limits |
| --- | --- |
| `batch.size` | Batch sizing target/bound for ordinary batching per partition; not a global buffer or universal maximum record size |
| `linger.ms` | Additional batching wait for a non-full batch; not total delivery latency or all backpressure delays |
| `buffer.memory` | Producer record-buffer budget; compression and in-flight requests can require additional memory |

[kafka-reference:throughput-batching-model]

The initial example uses **1 KiB payloads and a 64 KiB target**, ignoring record/batch overhead: 64 payloads fit, and 100,000 records form about 1,563 modeled units in one second. Actual batches may be smaller because of partition distribution and timing; actual requests can aggregate multiple partition batches.

Batching does not eliminate per-record producer API calls. The simulator's unit reduction is not measured network-request reduction or a guaranteed throughput improvement.

## 5. Batch compression

Compressing batches exploits repetition across records and reduces payload, storage, and replication bytes, at a CPU cost.

| Codec | Common emphasis | Qualification |
| --- | --- | --- |
| GZIP | Compression ratio | CPU cost and ratio depend on level/data |
| Snappy | Fast compression/decompression | Ratio depends on payload patterns |
| LZ4 | Low processing overhead | Benchmark the actual workload |
| Zstandard / ZSTD | Configurable ratio/speed trade-off | Level and CPU budget matter |
| None | Avoids codec work | Transfers/stores uncompressed encoded payloads |

[kafka-reference:batch-compression-ratio]

The 4:1 ratio is hypothetical, not a codec benchmark or a guarantee about all wire bytes.

```properties
compression.type=lz4
```

Kafka can retain and transmit compressed batches without routinely recompressing every record. Validation, broker compression configuration, and format conversion can still require decompression or recompression. Compression does not remove encoding or protocol metadata.

## 6. Partition-based parallelism

Partitions distribute logs and allow work across brokers, producers, and consumer assignments, raising aggregate capacity when hardware and workload distribution support it.

[kafka-reference:partition-throughput-model]

The chart assumes each partition independently sustains 20,000 records/sec and no shared bottleneck appears. It is arithmetic, not a benchmark: 50 such partitions give a modeled 1,000,000 records/sec. Shared broker disk/network/CPU, replication, hot keys, and consumer/sink capacity prevent assuming unlimited linear scaling.

More brokers also require suitable partition placement. In standard consumer groups, adding consumers beyond assigned partitions does not create additional read parallelism.

## 7. Binary protocol and persistent connections

Kafka's binary protocol, record-batch format, and persistent TCP connections help avoid unnecessary parsing, framing, and connection setup per message. The protocol is distinct from payload serialization: a record may still contain verbose JSON or an inefficient custom encoding.

The benefit comes from the complete implementation and workload, not a rule that every binary protocol beats every text protocol.

## 8. Asynchronous sends and request pipelining

The Java producer queues records and uses background sending to batch/transmit work. Requests can remain outstanding while the application prepares later records.

This Java fragment assumes a configured `KafkaProducer<String, String> producer`, an imported `ProducerRecord`, and surrounding exception handling:

```java
var first = producer.send(
    new ProducerRecord<String, String>("orders", "order-1", "created"));
var second = producer.send(
    new ProducerRecord<String, String>("orders", "order-2", "created"));
var third = producer.send(
    new ProducerRecord<String, String>("orders", "order-3", "created"));

producer.flush();
first.get();
second.get();
third.get();
```

All sends are queued before waiting. Futures surface failures; `flush()` alone does not replace checking delivery outcomes. Async does not mean `send()` can never block: missing metadata or exhausted buffers can block it subject to client settings.

| Setting | Role |
| --- | --- |
| `max.in.flight.requests.per.connection` | Enables pipelining; obey ordering/idempotence constraints |
| `acks` | Selects acknowledgement semantics and affects durability/latency |
| `enable.idempotence` | Prevents duplicate writes from supported producer retries, not arbitrary application replay or duplicate business events |
| `buffer.memory` | Supplies buffering for queued records, not unlimited capacity |

The documented idempotent Java producer requires `acks=all`, positive retries, and at most five in-flight requests per connection. Disabling idempotence while allowing retries and multiple in-flight requests can reorder batches after failure.

## 9. Batched consumer fetching

Consumers pull data with fetch requests that can return batches from multiple partitions. This amortizes round trips and lets clients control their consumption pace.

| Consumer setting | Purpose and limits |
| --- | --- |
| `fetch.min.bytes` | Minimum response size before replying, subject to applicable wait limits |
| `fetch.max.bytes` | Fetch-response budget; the first eligible oversized batch can exceed it for progress |
| `fetch.max.wait.ms` | Broker wait limit for local-log fetches when minimum bytes are unavailable, not total processing latency |
| `max.partition.fetch.bytes` | Per-partition fetch budget, also subject to oversized-first-batch exceptions |
| `max.poll.records` | Records returned by one `poll()`, not a direct underlying fetch-byte limit |

Consumers can perform multiple fetches in parallel. These settings do not impose a strict process-memory ceiling; larger fetches are not always better for constrained consumers.

## 10. Avoid a synchronous disk flush per record

Normal operation uses OS write buffering and partition replication rather than forcing an individual disk sync for each event. Physical flushing and replication are distinct.

For an illustrative topic on a cluster with at least three available brokers, replication factor is a **topic-creation parameter**, not a topic property named `replication.factor`:

```bash
kafka-topics.sh --bootstrap-server localhost:9092 --create --topic orders --partitions 6 --replication-factor 3 --config min.insync.replicas=2
```

An illustrative producer configuration is:

```properties
acks=all
enable.idempotence=true
compression.type=lz4
batch.size=65536
linger.ms=10
```

These are examples, not production defaults or commands executed here. With `acks=all`, the leader waits for the current in-sync replica set to acknowledge replication. `min.insync.replicas=2` sets the minimum ISR size required for the protected write; it does not mean “acknowledge exactly two” when three are in sync.

Acknowledgement does not mean every replica has physically flushed the record. Durability depends on replication/acknowledgements, surviving replicas, storage, and the failure model. Preserve the required guarantee when tuning performance.

## Summary

| Mechanism | Work or bottleneck reduced |
| --- | --- |
| Sequential append I/O | Random update/seek overhead |
| Eligible zero-copy serving | User-space payload copying and CPU overhead |
| OS page cache | Repeated physical reads of hot data |
| Producer batching | Per-record framing/request overhead |
| Compression | Network/storage/replication bytes, with CPU trade-offs |
| Partitioning | A single partition's ceiling, where resources scale |
| Binary batch protocol | Framing/parsing overhead and connection churn |
| Asynchronous pipelining | Waiting for each record before preparing the next |
| Batched fetching | Consumer round trips and per-record request cost |
| Buffered writes | Per-record synchronous flush overhead |

## Interview-ready answer

Kafka achieves high throughput by amortizing work across batches and partitions. Append-oriented logs and the OS page cache support efficient storage access; eligible zero-copy paths reduce copying; compression reduces bytes; and asynchronous producers plus batched fetching reduce waiting and request overhead. Persistent connections and a binary batch protocol support these paths. Actual throughput depends on shared resources, payloads, partition balance, security, and durability requirements, so measure the optimizations together.
