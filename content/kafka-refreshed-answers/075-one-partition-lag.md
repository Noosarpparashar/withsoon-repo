# One Kafka partition has a large lag while the others are healthy. Why?

**Investigate uneven input, uneven processing cost, consumer health, broker/fetch performance, and delayed progress commits.** A hot key is a useful starting hypothesis, not a diagnosis. Establish which lag metric is high and compare the affected partition with healthy ones.

## 1. Understand the lag snapshot

[kafka-reference:partition-lag-distribution]

P2 contributes about **99.21% of the total reported offset lag** in this example: 85,000 out of 85,680. This shows concentration, but does not identify its cause.

For a conventional group report, the offset distance is approximately:

`Reported lag = comparable end offset − committed next offset`

Offsets may have gaps from compaction or transactions, so this distance is not necessarily an exact count of deliverable records. Client fetch-lag metrics use current progress rather than committed progress; successful business processing is another measurement.

Lag grows when the relevant end boundary advances faster than the progress boundary being measured. A slow commit can make committed-offset lag grow even if processing is keeping up.

## 2. Possible root causes and remedies

### A. Uneven keys or explicit routing

A large customer, tenant, or device can send disproportionate traffic to one partition. Also check custom partitioners, explicit partition selection, and actual serialized keys. High cardinality alone does not ensure a balanced arrival rate.

Inspect per-partition input bytes and records, key frequencies, and dominant tenants. Improve routing, choose an appropriate composite key, or isolate heavy tenants where business semantics permit. Salting splits an original key's events across destinations and can break its native ordering unless additional sequencing restores it.

### B. A slow consumer instance

Inspect CPU, memory, GC pauses, thread contention, network, and all partitions assigned to that member. Compare application processing rates and latencies with other workers. Resource contention or a paused partition can affect only part of its workload.

Resolve the measured bottleneck. More resources or a tested reassignment can help a weak worker, but will not remove a single key's ordering or downstream serialization constraint.

### C. Expensive records or downstream processing

| Partition | Illustrative average per-record processing time |
| - | - |
| P0 | 5 ms |
| P1 | 5 ms |
| P2 | 200 ms |
| P3 | 5 ms |

P2 may contain larger payloads, complex transformations, slow database queries, or external API calls. This is a separate latency example from the throughput comparison below. Strictly serial work at 5 ms versus 200 ms would have very different throughput; batching or concurrency changes that relationship.

Profile the actual work. Batch suitable writes, cache repeated lookups where correctness permits, and use bounded concurrency only when ordering, memory, and sink capacity allow. Keep KafkaConsumer operations on their owning thread and commit only safely completed progress.

### D. A poison record or repeated failure

Repeated errors at the same topic-partition-offset can block progress. Distinguish deserialization failures from failures inside business processing, and check whether retries or a pause have intentionally stopped the partition.

Use bounded retries and a durable quarantine/DLQ with original identity, payload or recoverable source reference, schema details, error, and attempt metadata. Advance progress only after the record has been successfully handled or durably quarantined under the pipeline's policy, without skipping unfinished earlier work. Protect quarantine and offset updates against replay; Kafka transactions can coordinate Kafka DLQ output with covered Kafka input offsets, while external destinations need their own safe protocol.

### E. A broker or fetch-path bottleneck

Check the leader broker and actual read path, disk latency, network, CPU, request queues, ISR health, and whether other affected partitions share that broker. Fetch latency can implicate the path before application processing, while normal fetching with slow handlers points elsewhere.

A carefully tested leadership or replica reassignment may relieve broker contention. Moving a partition is different from increasing the topic's partition count; it does not split the log or fix expensive consumer logic. Account for migration traffic rather than moving replicas blindly.

### F. Uneven assignment workload

One consumer may own several busy partitions while another owns light ones. Equal partition counts do not imply equal bytes or processing cost. Standard assignors do not necessarily balance measured business workload.

Inspect all assignments. Adding useful members, adjusting a suitable assignor, or isolating workloads can relieve co-assigned work. Preserve ownership and commit correctness through rebalances.

### G. Delayed or incorrect offset management

Processing may have succeeded while commits fail or a transaction remains open. Alternatively, the consumer may have fetched records into a queue that the business handler has not completed.

[kafka-reference:partition-lag-progress]

Compare committed next offset, current consumer position, safe contiguous completion, and sink acknowledgements. Investigate commit errors, transaction completion, queues, and premature commits. Do not merely commit the fetched position to make the graph look healthy.

## 3. Troubleshoot from partition-level evidence

### Step 1: Identify the partition, owner, and broker

```bash
kafka-consumer-groups.sh \
  --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe --group order-consumer-group
```

One coherent illustrative snapshot is:

| Partition | Committed next offset | Reported end offset | Offset lag | Member |
| - | - | - | - | - |
| P0 | 100000 | 100120 | 120 | C1 |
| P1 | 100000 | 100230 | 230 | C2 |
| P2 | 100000 | 185000 | 85000 | C3 |
| P3 | 100000 | 100180 | 180 | C4 |
| P4 | 100000 | 100150 | 150 | C5 |

The P4 row completes the five-partition lag snapshot; all positions here are example values. C3 and P2 deserve investigation, but high committed lag alone does not prove 85,000 records remain unprocessed.

Inspect membership and every partition assigned to the affected worker:

```bash
kafka-consumer-groups.sh \
  --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe --group order-consumer-group --members --verbose
```

Then inspect the topic's leader and replica placement:

```bash
kafka-topics.sh \
  --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe --topic orders
```

These are read-only diagnostic examples. Supply suitable client security settings and confirm the cluster, topic, and installed CLI options. No group reset or reassignment is executed by this page.

### Step 2: Compare arrivals with successful processing

[kafka-reference:partition-lag-rates]

For P2, 8,000 incoming records/s versus 3,000 successfully processed records/s gives **5,000 additional records/s of backlog** under constant rates. Committed-offset lag follows this difference only when commits track safe completion promptly and offset/record units are compatible.

Measure bytes and record sizes too. Client records-consumed-rate is not a successful sink-write metric; collect application completion and destination metrics separately.

### Step 3: Correlate metrics and logs

| Metric or evidence | What it helps distinguish |
| - | - |
| Per-partition records-lag | Fetch-progress lag; do not assume committed or business-processing lag |
| records-lag-max | Worst current-offset lag for the client/window, not committed-offset lag |
| records-consumed-rate | Client consumption activity, not proof of completed business work |
| bytes-consumed-rate | Data volume and large-payload imbalance |
| fetch-latency-avg | Fetch path, broker, or network pressure |
| commit-latency-avg and commit errors | Delayed or failed saved progress |
| CPU and memory | Worker resource pressure |
| GC pause time | JVM stalls |
| Application and sink latency | Processing and downstream bottlenecks |
| Repeated failures at the same offset | Poison records, retry loops, or pause behavior |
| Key frequencies and incoming rates | Data skew and explicit-routing concentration |
| Broker disk, network, queues, ISR | Broker or replication pressure |

Compare aligned time windows rather than unrelated averages. Include rebalance events, max.poll.interval.ms violations, paused partitions, and transaction state.

### Step 4: Follow the evidence

[kafka-reference:partition-lag-diagnosis]

The explorer suggests the next checks and a targeted remedy. It is not a live probe or a root-cause verdict. A controlled change is useful only if the affected metric and end-to-end processing improve afterward.

## 4. Will adding consumers solve it?

Within a standard group, only one member owns a particular partition at a time:

| Group members for a five-partition topic | Members simultaneously assigned P2 |
| - | - |
| 3 | 1 |
| 5 | 1 |
| 10 | 1 |
| 20 | 1 |

More members can offload other partitions from C3, but cannot directly divide P2 among standard-group members. Members beyond the useful partition assignments may be idle. Share groups and manually managed processing have different semantics.

Adding topic partitions does not redistribute P2's existing records and does not necessarily fix an indivisible hot key. Changing key routing can affect ordering. Any application-level parallelism must respect the actual business ordering boundary and safe completion/commit sequence.

Spark Structured Streaming uses its checkpoint and scheduled offset ranges rather than standard-group commits as its recovery mechanism. Options such as minPartitions can split large Kafka offset ranges into more Spark input tasks, so the standard group-member rule is not a universal limit on Spark task parallelism. Hot-key state, ordering, processing, and sink bottlenecks still need separate diagnosis.

## 5. Estimate recovery only when there is spare capacity

`Recovery seconds = remaining records / (successful processing records/s − incoming records/s)`

This requires a positive net drain rate. Equal rates preserve the backlog; a lower processing rate grows it. Zero backlog is already clear at that instant, but can grow again if arrivals exceed processing.

[kafka-reference:partition-lag-recovery]

For the illustrated post-fix case, assume **85,000 actual remaining records**, 8,000 incoming records/s, and 10,000 successful completions/s. The net drain is 2,000 records/s, giving **42.5 seconds**. This is a recovery scenario after improving the earlier 3,000 records/s processing rate.

Do not mix a sparse offset distance with record rates as if they were identical. The estimate also assumes constant rates, compatible units, timely progress tracking, adequate retention, and no new failures. Confirm the result using oldest-unprocessed age and destination freshness.

## 6. Interview-ready answer

When one partition has much higher lag, I first identify the metric and compare per-partition arrivals, bytes, successful processing, key frequencies, worker health, broker/fetch performance, and commit progress. A hot key is one possibility; a slow worker, expensive records, poison record, overloaded broker, uneven assignment, or delayed commits can look similar.

I apply a remedy to the observed bottleneck and verify it. Adding consumers can relieve co-assigned work but does not split one partition among standard-group members. I protect ordering, quarantine failures safely, and avoid changing offsets merely to hide lag. Recovery requires processing faster than ongoing arrivals.
