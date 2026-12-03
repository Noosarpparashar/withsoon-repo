# What is late data?

**Late data is an event that reaches a streaming computation after newer event-time progress has already been observed or after the event's expected arrival period.** Event time is when the event happened; processing time is when Spark processes it.

An event can be out of order and still be accepted into an older window. **Late arrival does not automatically mean too late for the query's watermark policy.**

## 1. Five-minute sales-window example

| Event | Event time | Arrival time | Illustrative interpretation |
| --- | --- | --- | --- |
| A | 10:01 AM | 10:02 AM | Arrives within the expected short delay |
| B | 10:03 AM | 10:04 AM | Arrives within the expected short delay |
| C | 10:04 AM | 10:12 AM | Delayed event belonging to an older window |
| D | 10:11 AM | 10:12 AM | Newer event belonging to a later window |

Event C belongs to **`[10:00, 10:05)`**, while D belongs to `[10:10, 10:15)`. Windows are start-inclusive and end-exclusive.

These arrival times illustrate delay, not Spark's actual accept/drop decision. The simultaneous arrival labels for C and D do not specify processing order. Whether C can update its window depends on the query's applied watermark, retained state, and operator semantics.

## 2. Why does late data occur?

- Network delays and connectivity problems.
- Kafka producer delays, consumer lag, or upstream backlogs.
- Upstream failures followed by recovery.
- Offline devices sending buffered events.
- Historical replay and backfills.
- Different partitions or producers delivering events out of event-time order.

A long processing delay alone does not establish that an event is too late. If all inputs are delayed together, event-time progress may also lag behind wall-clock time.

## 3. How does Spark handle it?

Watermarking supplies an event-time lateness policy to supported stateful operations:

```python
watermarked = df.withWatermark("event_time", "10 minutes")
```

For a simple single-input query, watermark progress is based on the maximum observed event time minus the configured delay, with propagation across processing batches. The applied watermark is not simply the current clock minus ten minutes.

[spark-reference:late-event-window-watermark]

For a windowed aggregation, late events can update retained window state. Once the watermark has passed a window's end and the query has finalized/removed its state, later arrivals for that window can no longer update it through that aggregation.

`withWatermark()` alone does not start processing, buffer every row for ten minutes, or impose a universal row filter. It must be used with a supported stateful operator and appropriate output mode.

## 4. Example aggregation

Assume `df` is a streaming DataFrame and `event_time` is a correctly parsed timestamp column:

```python
from pyspark.sql import functions as F

sales_by_window = (
    df.withWatermark("event_time", "10 minutes")
      .groupBy(F.window("event_time", "5 minutes"))
      .agg(F.sum("amount").alias("total_sales"))
)
```

This defines the computation; a compatible streaming sink must be started to execute it. In Append mode, finalized windows are emitted after watermark progress permits finalization. Update mode can emit revised totals while state is retained. Complete mode preserves all aggregation state rather than removing old windows through watermark cleanup.

For supported watermark aggregations, Spark guarantees acceptance of data less delayed than the configured threshold relative to observed event-time progress. Data beyond that threshold is not guaranteed to be rejected immediately; it may or may not be aggregated. Do not interpret the threshold as an exact wall-clock deadline.

## Interview-ready answer

Late data consists of events arriving after newer event-time progress or later than the expected arrival period. For example, a 10:04 sale arriving at 10:12 still belongs to the 10:00–10:05 window. It may be accepted if that window's state remains available. Spark uses watermarks with supported stateful operations to balance completeness, result latency, and state retention. An event's processing delay alone does not determine whether it is too late.
