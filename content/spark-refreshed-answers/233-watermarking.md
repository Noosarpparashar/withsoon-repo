# What is watermarking?

**Watermarking is Spark Structured Streaming's event-time progress mechanism for managing late data and making old state eligible for cleanup in supported stateful operations.** It gives the query a lateness horizon, helping determine when window results can be finalized.

A watermark is not a processing-time timer or a strict memory limit. Its effectiveness depends on the operation, query configuration, and continuing event-time progress.

## 1. How does it work?

For a simple single-input query:

**Watermark ≈ maximum observed event time − configured watermark delay**

```python
watermarked = df.withWatermark("event_time", "10 minutes")
```

Here, `df` is a streaming DataFrame with a validated timestamp column named `event_time`. The call defines watermark information; it does not execute the query or independently filter every old row. A supported downstream stateful operation uses that information when a streaming sink is started.

If the maximum observed event time is **10:20 AM**, a ten-minute delay gives a conceptual watermark of **10:10 AM**.

[spark-reference:late-data-watermark-delay]

The actual applied watermark is coordinated across processing batches and can lag the simple calculation. If no newer event times arrive, it can stop advancing even while the system clock moves forward. Multiple-input queries coordinate watermarks across their inputs, so one maximum timestamp alone does not describe every query.

## 2. What does it control?

- **Window aggregation:** Late events can revise eligible windows. Watermark progress allows old windows to be finalized and their state removed in supported modes.
- **Streaming deduplication:** Supported watermark-aware deduplication can expire remembered identities according to its API and key/time rules.
- **Stream-stream joins:** Watermarks and suitable event-time join constraints allow Spark to identify state that is no longer needed.
- **Result latency:** Append-mode window results wait for event-time progress that permits finalization.

For aggregation cleanup, apply `withWatermark()` before the aggregation on the event-time column used by its grouping/window. Append and Update support watermark-driven window cleanup; Complete mode retains the aggregation result and does not remove its state this way.

Once the applied watermark reaches the relevant cleanup boundary, execution can finalize/remove eligible state. This is not an immediate action caused solely by observing one new timestamp. Watermarking a column unrelated to the aggregation, or omitting necessary join conditions, does not automatically bound all state.

## 3. Why is it needed?

Without a lateness policy, a query may need to retain old aggregation, join, or deduplication state indefinitely to accept arbitrarily delayed events. Watermarking provides a deliberate trade-off: retain enough history for the accepted lateness horizon, then permit cleanup rather than keeping every past window open forever.

This can reduce state storage and processing cost, but it does not guarantee a fixed number of bytes. Event rate, key cardinality, window shape, and stalled watermarks still affect state size.

## 4. Watermark delay trade-offs

| Shorter watermark delay | Longer watermark delay |
| --- | --- |
| Typically less retained state | Typically more retained state |
| Earlier opportunity to finalize windows | Later opportunity to finalize windows |
| Less tolerance for delayed events | Greater tolerance for delayed events |

These comparisons assume similar input and query behavior. Choose the delay using measured event lateness and business requirements rather than treating ten minutes as a universal default.

## 5. What is guaranteed?

For supported watermark aggregations, data **less delayed than the configured threshold**, relative to observed event-time progress, is guaranteed not to be discarded because of watermarking.

The reverse is not guaranteed: events beyond that threshold **may or may not be processed**. Operator rules, watermark propagation, and available state matter. The delay is not an exact wall-clock rejection deadline, and watermarking does not automatically send discarded records to a DLQ.

Preserve raw events and use a separate correction path when historical completeness requires recovering results outside the live state horizon.

## Interview-ready answer

Watermarking tracks event-time progress and defines a lateness horizon for supported stateful streaming operations. Conceptually, it is the maximum observed event time minus the configured delay. Spark uses it to finalize window results and clean eligible aggregation, deduplication, or join state. It balances completeness, latency, and state cost, but does not impose a strict memory limit or reject every event beyond the threshold immediately.
