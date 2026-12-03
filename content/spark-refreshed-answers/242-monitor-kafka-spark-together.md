# How do you monitor Kafka and Spark together?

Monitor **Kafka availability and arrivals, Spark's completed processing progress, and confirmed sink delivery on the same timeline**. Correlating these layers shows whether backlog comes from the source, admission settings, query execution, state management, or the destination.

Use consistent timestamps and source/query identities. Keep detailed batch IDs and run IDs in logs or traces so incidents can be correlated without creating an unbounded number of metric-label combinations.

## 1. Kafka monitoring

| Metric | What it indicates |
| --- | --- |
| Messages in per second | Independent producer arrival rate, scoped to the relevant topics/brokers |
| Bytes in/out per second | Network throughput and payload volume; distinguish client traffic from replication traffic |
| Current partition end positions | Available source progress for each topic-partition, using appropriate isolation/visibility semantics |
| Lag against completed Spark positions | Outstanding offset distance; inspect both the sum and the worst partition |
| Under-replicated partitions | Replication/broker health problems requiring investigation |
| Request latency and errors | Broker or client-request bottlenecks and failures |
| Broker CPU, memory, disk, and network | Capacity pressure, storage constraints, and resource saturation |

Use broker/client metrics and appropriate offset sampling. Source retention must cover waiting data and recovery; a disappearing backlog caused by expired records is not evidence of successful processing.

## 2. Spark Structured Streaming monitoring

| Metric or signal | Interpretation |
| --- | --- |
| `inputRowsPerSecond` | Spark-observed admitted/read input rate; it is not an independent measurement of Kafka producer throughput |
| `processedRowsPerSecond` | Processing-time row rate; interpret with batch/trigger timing rather than equating it to sustained wall-clock completed throughput |
| `numInputRows` | Input rows reported for the trigger, not necessarily the number of output rows |
| `durationMs` | Time in reported trigger phases; inspect execution, planning, state, and sink/commit timing together |
| Source `startOffset`, `endOffset`, and available `latestOffset` | Planned/read range and available source position in progress reports; associate the end position with a successfully completed batch |
| `stateOperators[].numRowsTotal` | Reported state rows per operator; availability and tracking settings matter, so a reported zero does not always prove empty state |
| `stateOperators[].memoryUsedBytes` | Provider-reported state memory; supplement with native/provider and executor metrics rather than treating it as total process memory |
| `stateOperators[].numRowsDroppedByWatermark` | Operator-reported rejected rows; not necessarily a count of unique source events or a per-record quarantine feed |
| Executor CPU, GC, memory, failures, and task durations | Resource saturation, allocation pressure, retries, and skew |
| Shuffle read/write and disk spill | Data movement, large intermediate workloads, and execution-memory pressure |

For an already running `StreamingQuery` named `query`, inspect:

```python
latest = query.lastProgress  # Can be None before progress is available
print(latest)

print(query.recentProgress)
print(query.status)
```

For continuous collection, register a `StreamingQueryListener` to export progress and lifecycle events. Keep callbacks lightweight and ship metrics/logs to durable monitoring storage; `recentProgress` is a limited in-process history, not a durable monitoring database. Query status, application health, failures, and collector freshness are needed alongside progress events.

## 3. Compute Kafka processing lag correctly

For each comparable topic-partition:

**Lag = current source-visible Kafka end offset − Spark's last successfully completed end offset**

Both values are exclusive end / next-offset positions. Sum comparable distances for total lag and retain per-partition views to expose stragglers. Offsets can have gaps, so this is not always an exact readable-record count.

Spark's checkpoint offset log can contain an unfinished batch's planned end. Do not use that alone as completed progress; correlate it with successful batch completion. Current Kafka samples and Spark progress also have collection timestamps—stale samples can mislead.

Structured Streaming's Kafka source does **not** commit Kafka consumer-group offsets. Traditional group-commit lag dashboards alone may therefore be missing or inaccurate for this query. Use Spark progress/checkpoint completion and compatible Kafka positions instead.

## 4. Centralized monitoring architecture

[spark-reference:kafka-spark-monitoring-architecture]

The exporters, collectors, cloud integrations, dashboard data sources, and notification routes must be configured explicitly. Prometheus and CloudWatch are example backend choices; neither automatically receives all Kafka, Spark, and sink metrics.

Measure sink write/commit duration, errors, retries, throttling, connection pressure, and confirmed delivery. Measure end-to-end latency using defined source and sink-visible timestamps, with clock quality and intended window-finalization delay accounted for. Low source lag does not prove that finalized business results have already reached consumers.

## 5. Production alerts

| Alert condition | Possible issue / interpretation |
| --- | --- |
| Sustained growth in completed-position lag | Capacity deficit, restrictive admission, or a slow processing/sink phase |
| Batch duration repeatedly exceeds the trigger interval | Processing overruns the requested cadence; investigate phase durations and backlog together |
| No completed offset progression while input is available | Stalled/failed query, source errors, admission waiting, or a blocked sink |
| Rapidly growing state | More keys/windows, stalled watermarks, or ineffective cleanup; compare with expected workload |
| High watermark-dropped row count | Excessive lateness, unexpected timestamps, or an unsuitable lateness policy; inspect operator semantics |
| Frequent executor failures | Resource pressure, deterministic task errors, or infrastructure problems |
| Rising sink write/commit latency | Destination throttling, contention, or insufficient sink capacity |
| End-to-end latency exceeds its SLA | Unacceptable waiting, execution, finalization, or delivery delay |

Define sustained windows, severity, and thresholds from the workload and SLA. Distinguish an idle source from a stalled pipeline, and alert on missing telemetry as well as bad values. Preserve enough history to compare incidents and verify that fixes reduce completed lag without losing or duplicating intended effects.

## Interview-ready answer

Monitor Kafka arrivals, broker health, and partition end positions alongside Spark's completed offsets, batch timings, executor/state metrics, and sink commits. Calculate lag from comparable next-offset positions because Spark tracks recovery through its checkpoint rather than Kafka group commits. Export these signals into shared dashboards and actionable alerts, and include end-to-end delivery latency. Correlating the layers identifies the bottleneck rather than merely showing that lag is rising.
