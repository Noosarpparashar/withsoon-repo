# How do you monitor Kafka throughput, latency, lag, replication, storage, and failures?

Monitor the **whole pipeline from successful production to committed destination data**. A healthy Kafka cluster can still feed a stalled consumer, a failing Spark query, or a stale table. Track throughput, latency, lag, replication, storage, and failures together, with business freshness and recovery objectives.

## 1. Monitoring architecture

[kafka-reference:monitoring-pipeline]

| Tool | Role |
| - | - |
| JMX Exporter | Exposes selected MBeans from brokers, controllers, and instrumented Java client JVMs. |
| Kafka Exporter | Provides topic and standard consumer-group offset/lag metrics through Kafka APIs. |
| Node Exporter | Provides host and filesystem metrics. |
| Prometheus | Scrapes and stores time series. |
| Grafana | Presents correlated dashboards. |
| Alertmanager | Routes, groups, and deduplicates alerts. |
| Splunk / ELK | Correlates centralized logs with incidents. |
| Burrow | An alternative consumer-lag health monitor. |
| AWS CloudWatch | Provides managed MSK metrics; coverage depends on cluster type and monitoring configuration. |

JMX Exporter attached to a broker does not automatically expose producer or consumer JVM metrics. Collect those at the client process too. Secure metrics endpoints, preserve cluster/broker/topic/group identity, and control high-cardinality labels.

## 2. Throughput

| Metric | Interpretation |
| - | - |
| MessagesInPerSec | Broker incoming message rate. |
| BytesInPerSec | Client-originated incoming byte rate. |
| BytesOutPerSec | Outgoing client traffic; inspect the deployed metric's scope. |
| record-send-rate | Producer-side record sending rate. |
| records-consumed-rate | Consumer records returned by consumption, not proof of successful sink commits. |
| ReplicationBytesInPerSec | Inter-broker replication ingress. |
| ReplicationBytesOutPerSec | Inter-broker replication egress. |

Inspect cluster totals and broker/topic/partition distribution. Do not sum an all-topic metric together with its per-topic copies. Replication traffic and separate consumer groups add work; summing every consumer group's rate does not measure the throughput of one processing application.

For a group responsible for all incoming records, **120,000 records/s arriving and 95,000 records/s successfully completed creates 25,000 records/s of extra outstanding work**. Compare compatible measurements over the same scope and time window. Retries, filtering, fan-out, and offset gaps can make naive record-rate comparisons misleading.

## 3. Latency

| Metric | Stage measured |
| - | - |
| request-latency-avg / request-latency-max | Client request observations; scope depends on the client MBean. |
| TotalTimeMs | Broker request total, separated by request type. |
| RequestQueueTimeMs | Waiting in the broker request queue. |
| LocalTimeMs | Local request processing. |
| RemoteTimeMs | Waiting on remote work, including follower acknowledgements for applicable Produce requests. |
| ResponseQueueTimeMs / ResponseSendTimeMs | Waiting for and sending the response. |
| record-queue-time-avg | Producer buffering delay before sending. |
| fetch-latency-avg | Consumer fetch request latency. |

Monitor P50, P95, and P99 where the instrumentation supplies a suitable distribution. **Averages and maxima cannot reconstruct P99. Do not average per-broker P99 values into a cluster P99.** Aggregate compatible histogram buckets before calculating a percentile; exported JMX percentiles may only support inspection per instance.

Measure application-level end-to-end latency as **successful destination commit time minus original event creation time**, with a defined completion boundary. Track clock synchronization, replay/backfill labels, and event timestamp quality. Kafka acknowledgement latency is not the same as data being committed and queryable in PostgreSQL or Iceberg.

## 4. Consumer lag and recovery

For ordinary committed-offset monitoring, use a consistent partition end boundary and the group's **committed next offset**:

**Committed offset distance = partition end offset − committed next offset**

The committed offset is the next position to resume from, not the last record processed. Offset distance is not necessarily an exact record count: compaction, transactions, and missing offsets can create gaps. Missing/expired group offsets require an explicit unknown or reset-policy state, not a fabricated zero. Also check whether the exporter uses the log end, high watermark, or transactional visibility boundary.

[kafka-reference:monitoring-lag-map]

| Signal | What it tells you |
| - | - |
| Total committed lag | Aggregate offset distance across valid partitions for one group. |
| Maximum partition lag | A hot or stalled partition that the aggregate may hide. |
| records-lag-max | Client-side lag based on current position, not necessarily the committed offset. |
| records-consumed-rate | Consumption activity; add application success and sink commit metrics. |
| commit-latency-avg | Time spent committing consumer offsets. |
| rebalance-rate-per-hour / time-between-poll-max | Membership churn and polling delays. |
| Group members and assignments | Members may be idle; member count alone does not show active partition processing. |

Example read-only command, using a diagnostic account/configuration:

```bash
kafka-consumer-groups.sh --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe --group transaction-processor
```

**Recovery time = outstanding work / (successful processing rate − incoming rate)**, provided the processing rate is higher. For one million pending records, 120,000 incoming records/s and 125,000 successfully completed records/s leave 5,000 records/s for recovery: about **200 seconds, or 3.33 minutes**.

[kafka-reference:monitoring-lag-recovery]

This calculator uses counted pending records and successful processing capacity in matching units. Do not blindly divide offset-distance lag by a business-event rate. Constant rates, no new failures, adequate retention, and enough processing/sink capacity are assumptions, not a recovery SLA.

## 5. Replication and controller health

| Signal | Expected steady-state interpretation |
| - | - |
| UnderReplicatedPartitions | Normally zero; nonzero means ISR smaller than the assigned replica set. |
| UnderMinIsrPartitionCount | Normally zero; below the effective minimum threatens write availability. |
| OfflinePartitionsCount | Zero; partitions without a usable leader need urgent investigation. |
| IsrShrinksPerSec / IsrExpandsPerSec | Normally quiet; transitions can be expected during controlled maintenance. |
| Follower replication lag | Bounded relative to traffic and recovery objectives. |
| Unclean leader elections | Normally zero; potential committed-data loss requires investigation. |
| Active controller and quorum | One active controller in a functioning cluster; verify KRaft voter health and metadata progress too. |
| Internal-topic health | __consumer_offsets and __transaction_state must recover independently of user topics. |

[kafka-reference:monitoring-replication]

Under-replication is different from under-minimum ISR or an offline partition. With RF=3, minimum ISR=2, `acks=all`, and a usable leader, two in-sync replicas can still serve writes; one cannot satisfy that minimum. Every current ISR member must acknowledge an `acks=all` write. Modern ELR affects safe leader eligibility, so interpret controller state using the deployed feature configuration.

Read-only inspection examples:

```bash
kafka-topics.sh --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe --under-replicated-partitions

kafka-topics.sh --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties \
  --describe --unavailable-partitions

kafka-metadata-quorum.sh --bootstrap-server broker:9092 \
  --command-config diagnostic-client.properties describe --status
```

## 6. Storage

| Signal | Purpose |
| - | - |
| Filesystem utilization | Per-mount storage pressure, including non-Kafka files. |
| Available bytes | Remaining capacity for the Kafka process, including filesystem reserve semantics. |
| Disk read/write throughput | Physical I/O demand. |
| Disk I/O latency | Slow storage or saturation. |
| I/O wait and queue depth | Corroborating evidence of storage bottlenecks. |
| Partition log size | Replica placement and skew. |
| Segment count | File and metadata overhead. |
| OfflineLogDirectoryCount | Failed Kafka log directories. |
| Net disk growth | Capacity forecasting after appends and reclamation. |
| Cleaner/compaction progress | Eligibility, cleaner backlog, failures, and reclaim throughput. |

[kafka-reference:monitoring-storage]

**Days to the modeled limit = available space / positive net daily growth.** For 500 GB available and 100 GB/day net growth, the estimate is five days. Zero or negative growth gives no finite exhaustion forecast from this simple trend; it does not prove the disk is safe. Trigger action before the physical limit, using operating reserve and time to expand or recover storage.

Check retention, replica distribution, compression, growing live-key cardinality, compaction, and temporary recovery copies. Consumption does not ordinarily delete retained topic data. Track each relevant mount and, where applicable, local versus remote storage separately.

## 7. Failures

| Component | Indicators to correlate |
| - | - |
| Producer | Send errors, retries, timeouts, and buffer exhaustion. |
| Consumer | Poll/commit failures and deserialization errors. |
| Broker | Process loss, request errors, and offline partitions. |
| Controller | Election failures, fencing, and stalled metadata quorum. |
| Kafka Connect | Failed connectors/tasks and pending sink work. |
| Schema Registry | Availability, compatibility-check, and API failures. |
| Infrastructure | Disk/network failures, OOM, and resource saturation. |
| Security | Authentication and authorization failures. |

Useful metrics include `record-error-rate`, `record-retry-rate`, `ErrorsPerSec`, `FailedProduceRequestsPerSec`, and `FailedFetchRequestsPerSec`. Filter request errors by type and error code: `error=NONE` is a success bucket. Define an error percentage with a matching denominator; a per-second error count is not itself a percentage.

## 8. Infrastructure and JVM

| Resource | Signals |
| - | - |
| CPU | Utilization, load, and container throttling. |
| Memory | Available memory, page cache, swap, and memory pressure. |
| JVM | Heap use, allocation, GC frequency, and pause duration. |
| Network | Bandwidth, packet loss, retransmissions, and request latency. |
| Disk | IOPS, throughput, queueing, and latency. |
| Threads | RequestHandlerAvgIdlePercent and NetworkProcessorAvgIdlePercent. |
| OS | File descriptors, process health, and filesystem errors. |

Kafka benefits from the OS page cache, so high memory use alone is not sufficient evidence of a fault. Despite their names, the idle-percent Kafka MBeans are fractions from 0 to 1; normalize their presentation consistently.

## 9. Alerting

These are **illustrative starting thresholds**, not universal Kafka limits. Tune them to recovery time, load tests, maintenance windows, historical baselines, and business SLAs. Include duration/hysteresis, an owner, and a runbook.

| Signal | Example warning | Example critical |
| - | - | - |
| Disk utilization | Above 70% | Above 85% |
| CPU utilization | Above 75% sustained | Above 90% sustained |
| Under-replicated partitions | Nonzero for 2 minutes | Nonzero for 5 minutes |
| Offline partitions | Investigate immediately | Any unexpected nonzero count |
| Under-minimum ISR | Investigate immediately | Any unexpected nonzero count |
| Application processing delay | Above 30 seconds | Above 60 seconds |
| Producer error percentage | Above 0.1% | Above 1%, with a valid denominator |
| P99 produce latency | Above 100 ms | Above 500 ms |
| Broker availability | Maintenance-aware | Any unexpected broker loss |
| Disk exhaustion forecast | Within 7 days | Within 2 days |
| Monitoring availability | Stale or incomplete collection | Missing critical targets or alert delivery |

Do not turn an absent scrape, missing lag series, unknown commit position, or a silent upstream producer into a green zero. Pair rate and lag panels with scrape health, expected-series checks, last-event freshness, and application heartbeats. A quiet topic can legitimately have zero traffic; distinguish that from failed instrumentation or a stopped source.

## 10. PromQL examples

Metric names and labels depend on exporter configuration. These examples assume a `cluster="production"` label and one authoritative, deduplicated Kafka Exporter scrape target for that cluster. Validate the actual exposition and units before using them. Negative sentinel values and unknown positions need separate alerts.

Total nonnegative partition lag per group/topic, excluding series with unknown committed offsets:

```promql
sum by (cluster, consumergroup, topic) (
  (kafka_consumergroup_lag{cluster="production"} >= 0)
  and on (cluster, consumergroup, topic, partition)
  (kafka_consumergroup_current_offset{cluster="production"} >= 0)
)
```

Maximum partition lag under the same assumptions:

```promql
max by (cluster, consumergroup, topic) (
  (kafka_consumergroup_lag{cluster="production"} >= 0)
  and on (cluster, consumergroup, topic, partition)
  (kafka_consumergroup_current_offset{cluster="production"} >= 0)
)
```

These totals cover valid observed partitions only. Display excluded/missing partitions as incomplete coverage, not as a fully healthy group. Avoid duplicate exporter instances and do not add the exporter's pre-aggregated lag sum to partition lag.

Under-replicated partitions, assuming this exact JMX mapping is configured and each broker is scraped once:

```promql
sum by (cluster) (
  kafka_server_replicamanager_underreplicatedpartitions{cluster="production"}
)
```

Filesystem capacity used or unavailable to an unprivileged process, restricted to the actual Kafka mount:

```promql
100 * (
  1 - node_filesystem_avail_bytes{cluster="production",mountpoint="/var/lib/kafka"}
      / node_filesystem_size_bytes{cluster="production",mountpoint="/var/lib/kafka"}
)
```

`avail` can exclude reserved blocks, so this differs from allocated-byte utilization calculated with `free`. Keep instance/device labels aligned, select the real mount, exclude irrelevant filesystems, and alert on missing data or read-only/error conditions separately.

Approximate lag slope over five minutes, assuming complete valid samples throughout the interval:

```promql
sum by (cluster, consumergroup, topic) (
  deriv(kafka_consumergroup_lag{cluster="production"}[5m])
)
```

Lag is a gauge: `deriv()` estimates its per-second trend. Positive means growth; negative suggests reduction. Resets, rebalances, invalid samples, missing partitions, and offset truncation can invalidate a simple interpretation. Use `rate()` for a counter, not a lag gauge. Confirm the exporter metric type instead of applying `rate()` to an already exported per-second rate.

## 11. Kafka with Spark Structured Streaming

For Kafka → Spark → Iceberg, add query, state, checkpoint, and destination metrics:

| Spark signal | Interpretation |
| - | - |
| numInputRows | Input rows reported for the trigger. |
| inputRowsPerSecond | Rate observed by Spark; not the broker's total production rate. |
| processedRowsPerSecond | Processing rate for the reported trigger; not independent proof of a durable sink effect. |
| durationMs | Trigger phase timings and execution duration. |
| Source startOffset / endOffset | Trigger source ranges; Kafka end offsets are exclusive. |
| Source latestOffset | Latest reported source position, when supported and populated. |
| Checkpoint health | Durable progress/state recovery and compatible restarts. |
| Watermark and state metrics | Event-time progress, state growth, and dropped late rows. |
| Sink commit latency and freshness | Successful destination effects and data availability. |

```python
progress = query.lastProgress
if progress is not None:
    print(progress["batchId"])
    print(progress.get("durationMs", {}))
    for source in progress.get("sources", []):
        print(source.get("startOffset"), source.get("endOffset"))
        print(source.get("latestOffset"))  # May be absent or unpopulated.
```

Use `StreamingQueryListener` for continuous collection and retain an operational history. `lastProgress` is a diagnostic view, not a durable destination audit or a replacement for checkpoints. Compare fresh Kafka ends with the **last successfully completed** source ranges, and separately verify sink commits and replay protection.

Spark normally recovers Kafka progress from its checkpoint rather than ordinary Kafka group commits. Therefore, a conventional consumer-group lag dashboard may not represent Spark's backlog. Preserve the distinction between selected/fetched source ranges, completed query progress, and committed business effects.

## 12. Diagnose correlated symptoms

[kafka-reference:monitoring-diagnosis]

| Observation | Candidate cause to verify |
| - | - |
| Group lag grows, broker healthy | Slow consumer or destination. |
| One partition dominates lag | Key skew, a slow task, or partition-specific errors. |
| Produce latency and disk latency rise | Storage saturation. |
| Produce latency and follower lag rise | Replication or network bottleneck. |
| Retries rise while ISR shrinks | Broker/network instability. |
| Frequent rebalances | Crashes, slow polling, membership churn, or timeouts. |
| Disk usage grows continuously | Higher ingestion, retention, compaction, or uneven replicas. |
| Request queue time rises | Broker admission/processing bottleneck. |
| Throughput becomes zero | Quiet traffic, upstream failure, or missing telemetry. |
| Kafka healthy but destination stale | Processing, state, checkpoint, or sink failure. |

These are hypotheses to investigate, not causal proof from a single chart. Compare aligned time windows, recent deployments, logs, per-partition distribution, and destination success metrics.

## Interview-ready answer

I monitor throughput, latency, consumer lag, replication, storage, and failures across the whole pipeline. I collect broker/controller and Java-client metrics, Kafka group offsets, host metrics, and downstream processing/commit metrics, then correlate them in dashboards and SLA-based alerts. I track both total and maximum partition lag, request percentiles and end-to-end freshness, ISR/offline partitions and KRaft health, and per-mount growth forecasts. I also monitor the monitoring system itself so missing data cannot masquerade as a healthy pipeline.
