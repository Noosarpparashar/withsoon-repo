# What happens when late data arrives after a window is created?

**Creating a window does not close it.** In a supported event-time window aggregation, an accepted late event can update its original window while that window remains eligible for updates. Once watermark-driven finalization and state cleanup have occurred, a later event for that finalized window cannot revise it through the same aggregation.

The behavior depends on the operator's applied watermark, retained state, and output mode, rather than the event's wall-clock arrival time alone.

## 1. While the window is active

Spark assigns the record using its event timestamp, not its processing timestamp. A 10:03 event belongs to **`[10:00, 10:05)`**, even if it arrives after newer events.

If the record is accepted for that window, Spark updates its aggregation state. For example, one additional accepted record changes a count of 100 to 101. Changes are processed through the query's execution batches; this does not mean every event immediately produces a separate sink write.

## 2. After finalization and state removal

In Append/Update window aggregations that support watermark cleanup, watermark progress makes old windows eligible for finalization and removal. After that cleanup, records for those finalized windows are discarded by the aggregation instead of recreating the old result.

The watermark does not advance merely because the system clock advances. Its application and cleanup occur through query execution, so observing a newer event time is not proof that the corresponding cleanup has already happened.

## 3. Example: count 100 → 101 → 102

Assume a simple single-input tumbling-window count with a five-minute duration and a ten-minute watermark delay. The window is `[10:00, 10:05)`, initially containing 100 records.

| Maximum observed event time | Applied watermark | Newly arriving event time | Result for this window |
| --- | --- | --- | --- |
| 10:12 AM | 10:02 AM | 10:03 AM | Accepted; count becomes 101 |
| 10:14 AM | 10:04 AM | 10:04 AM | Accepted; count becomes 102 |
| 10:20 AM | 10:10 AM | 10:03 AM | Dropped after this window's state has been removed |

[spark-reference:late-window-count-revisions]

The rows are a sequential illustration, assuming the corresponding watermarks have taken effect, one additional record at each step, and cleanup before the final arrival. There are no other changes to this window's count.

The second row is not a universal “event timestamp equals watermark” acceptance rule. For this window aggregation, the relevant window end, **10:05**, is still ahead of the applied watermark, **10:04**. Other stateful operations can use different lateness rules.

## 4. What happens to the output?

| Output mode | Behavior |
| --- | --- |
| Append | Emits the finalized window result after watermark progress permits finalization; it does not emit every intermediate count |
| Update | Emits changed aggregation rows in processing batches while updates are accepted; it does not emit an automatic deletion row when state is cleaned up |
| Complete | Retains all aggregation state and outputs the entire updated result table; the cleanup/drop example above does not describe Complete mode |

For the illustrated window, Append can publish a final count of 102 once finalized. Update can publish revised totals of 101 and 102 in separate batches under the example's assumptions. An Update-mode sink should replace or upsert totals by window/group identity rather than repeatedly add each total.

Supported watermark aggregations guarantee acceptance within the configured event-time lateness threshold, but events beyond that threshold may or may not be processed. Do not turn the configured delay into an exact wall-clock rejection deadline.

## 5. If a finalized result needs correction

Retain raw events and reconcile affected historical windows through a separate, replay-safe correction process. State cleanup does not automatically repair downstream results or route discarded records to a DLQ. Use controlled versions or idempotent writes so corrections do not overwrite newer results or double-count events.

## Interview-ready answer

Window creation does not mean window closure. Accepted late events can update a window while it remains eligible and its state is retained. Append emits finalized results, Update emits revised aggregates, and Complete retains the full aggregation state. After a watermark-driven window has been finalized and removed, later events for it are dropped by that aggregation. Watermark progress follows observed event time and query execution, not the system clock alone.
