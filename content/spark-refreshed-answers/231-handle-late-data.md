# How do you handle late data in Structured Streaming?

Handle late data with **validated event time, watermark-aware stateful processing, an appropriate output mode, and a correction path for events outside the live processing horizon**. Choose the allowed lateness from measured arrival patterns and business requirements.

## 1. Use event time

Assign events to windows using when they actually occurred, rather than when Spark received them. A sale occurring at 10:04 belongs to `[10:00, 10:05)`, even if it arrives at 10:12.

Parse timestamps consistently, define the intended time zone, and validate missing, malformed, or implausibly future event times before watermarking. A far-future timestamp can advance event-time progress and make otherwise valid events appear too old. Preserve original records and source identity for diagnosis and replay.

## 2. Apply the watermark before the aggregation

Assume `df` is a streaming DataFrame whose `event_time` is an already validated timestamp:

```python
from pyspark.sql import functions as F

result = (
    df.withWatermark("event_time", "10 minutes")
      .groupBy(F.window("event_time", "5 minutes"))
      .count()
)
```

The watermark uses the same event-time column as the window. This defines a lazy aggregation; execute it by starting a compatible streaming sink with a durable, query-specific checkpoint.

For a simple single-input query, the conceptual calculation is:

**Watermark ≈ maximum observed event time − configured delay**

[spark-reference:late-data-watermark-delay]

Maximum observed event time 10:20 with a ten-minute delay gives a conceptual watermark of 10:10. The actual applied watermark is coordinated across processing batches and can lag this calculation. It is not the wall clock minus ten minutes, and idle event-time progress may delay cleanup and finalization.

For supported watermark aggregations, records less delayed than the configured threshold relative to observed event-time progress are guaranteed not to be dropped due to watermarking. More-delayed events **may or may not be processed**; the threshold is not an exact rejection deadline.

## 3. Choose the output mode and sink together

| Output mode | Handling accepted late data and state |
| --- | --- |
| Append | Emits finalized window results after watermark progress passes the window end and finalization occurs |
| Update | Emits changed aggregates while the relevant state is retained; later cleanup prevents further revision of finalized windows |
| Complete | Outputs the entire aggregation result and preserves aggregation state instead of removing old windows through watermark cleanup |

Use a sink compatible with the selected mode. For Update output, upsert replacement totals by window boundaries and grouping keys, with suitable replay/version protection. Blindly appending each revision or adding a replacement total again can double-count results.

## 4. Recover events outside the live horizon

Spark does **not** automatically route watermark-dropped records to a dead-letter queue. For workloads requiring historical completeness:

1. **Durably retain raw input before stateful filtering.** One useful design lands events first, then runs live aggregation and reconciliation from that retained source. Preserve event/source identity and ingestion metadata.
2. **Detect and investigate late arrivals.** Use an audit process, query metrics, and reconciliation against the raw layer. A separate `current_timestamp()` cutoff is not an exact reproduction of Spark's operator watermark decisions.
3. **Recompute affected historical windows** from the appropriate complete raw population, applying the same validation, deduplication, and business rules.
4. **Publish corrections idempotently** using stable window/group keys and a controlled version or merge protocol. Coordinate correction ownership with live writes so older results cannot overwrite newer ones.

Retaining raw data makes repair possible; it does not automatically correct the live output. Two independently running sink writes also do not form an atomic archive-and-result commit.

## 5. Choose and monitor the delay

| Shorter watermark delay | Longer watermark delay |
| --- | --- |
| Typically less retained state | Typically more retained state |
| Earlier opportunity for window finalization | Later opportunity for window finalization |
| Less tolerance for delayed events | Greater tolerance for delayed events |

These comparisons assume similar input and query behavior. Actual state size also depends on event rate, keys, windows, and the operator. A watermark alone is not a fixed memory limit.

Measure lateness by source and event type, then monitor applied watermark progress, dropped-row metrics where available, state size, source lag, and trigger duration. Test accepted late events, events after cleanup, idle input, and future-dated timestamps. Set raw retention and the correction schedule to cover the required recovery horizon.

## Interview-ready answer

Use event-time windows and configure watermarking before the supported stateful operation to retain state for the chosen lateness horizon. Select Append for finalized windows, Update for revised results, or Complete when retaining the entire aggregation result is acceptable. Watermarking trades completeness against latency and state cost. For events outside that horizon, retain raw input and reconcile historical windows through replay-safe corrections; Spark does not automatically send dropped late records to a DLQ.
