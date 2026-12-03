# How does a watermark affect state cleanup and late-event acceptance?

A watermark influences **two related decisions: which old state is eligible for removal, and which late records a supported stateful operator still accepts**. The exact rules depend on the operator, its applied watermarks, and the output mode.

For a simple single-input query, the conceptual calculation is:

**Watermark ≈ maximum observed event time − configured delay**

This is event-time progress, not the system clock. Actual watermark propagation can lag the calculation.

## 1. Effect on state cleanup

For a supported tumbling-window aggregation in Append or Update mode, compare each window's end with the operator's applied eviction watermark:

- **Window end greater than the watermark:** That window is not yet eligible for watermark-based removal.
- **Window end less than or equal to the watermark:** Its state becomes eligible for cleanup under the window-end predicate.
- **After cleanup:** Spark no longer retains that window's aggregation state for further revisions.

Eligibility is not an immediate deletion caused by seeing a timestamp. Cleanup occurs through query execution. Append emits finalized window results; Update can emit earlier revisions. Complete mode retains aggregation state instead of applying this cleanup policy.

## 2. Effect on late-event acceptance

For supported watermark aggregations, records **less delayed than the configured threshold**, relative to observed event-time progress, are guaranteed not to be dropped because of watermarking. More-delayed records **may or may not be processed**.

For the simple window aggregation below, late-event filtering uses the associated window end. A record for an already finalized window beyond the applicable late-record boundary cannot reopen that window.

Do not generalize this to every operation as `event_time <= watermark → drop`. Deduplication, joins, and other stateful operators have their own time/key rules. Internally, late-record filtering and state eviction can use different propagated watermark values, especially around batch advancement and chained operators.

## 3. Example: applied watermark 10:10 AM

Assume five-minute tumbling windows, a ten-minute delay, and maximum observed event time 10:20. For this example, **both relevant operator watermark boundaries have reached 10:10**, and cleanup has already removed eligible old window state.

| Arriving event time | Associated window: start inclusive, end exclusive | Result under these assumptions |
| --- | --- | --- |
| 10:03 AM | `[10:00, 10:05)` | Dropped; finalized window is outside the accepted horizon |
| 10:08 AM | `[10:05, 10:10)` | Dropped; window end equals the applicable boundary |
| 10:12 AM | `[10:10, 10:15)` | Accepted into its eligible window |
| 10:17 AM | `[10:15, 10:20)` | Accepted into its eligible window |

[spark-reference:watermark-window-cleanup-acceptance]

The equality case is intentional: the example uses the window-end `<=` predicate. These outcomes are not inferred merely from observing one 10:20 event. The relevant watermarks must have propagated to the operator, and the stated cleanup must have occurred.

## 4. Important considerations

- **Idle event time:** Without newer event timestamps, watermark progress can stall, delaying cleanup and final results even while wall-clock time advances.
- **Output mode:** Complete aggregation output preserves state; it does not follow the example's eviction behavior.
- **Supported operation:** `withWatermark()` alone is not a standalone row filter. Apply it before the relevant stateful operation on the appropriate event-time column.
- **Resource trade-off:** A shorter delay generally enables earlier cleanup and less late-data tolerance. A longer delay generally retains more state and accepts a wider lateness horizon. Neither is a fixed memory limit.
- **Recovery of omitted results:** Preserve raw input and reconcile affected historical windows if business completeness requires corrections outside the live horizon. Spark does not automatically route watermark-dropped records to a DLQ.

## Interview-ready answer

A watermark lets supported stateful operators decide when old state is no longer needed and which late records can still contribute. In a simple window aggregation, windows whose ends reach the applied cleanup boundary become eligible for removal, while later windows remain open. Late-event acceptance also depends on the operator's propagated filtering watermark. Events within the configured lateness guarantee are protected from watermark-based dropping; older events may or may not be processed. Complete mode retains aggregation state, and the watermark advances with event time rather than the system clock.
