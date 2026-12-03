# Why are watermarks needed?

Watermarks give supported stateful streaming operations **a deliberate event-time horizon for accepting late data, finalizing results, and removing old state**. Without such a policy, another event for an old window might arrive at any time, so Spark cannot simply assume that window is complete.

They balance result completeness, output latency, and state-management cost. They enable bounded retention under suitable conditions rather than guaranteeing a fixed amount of memory.

## 1. Why are they important?

- **Accommodate late events:** Retain eligible state so delayed records can revise older results.
- **Enable cleanup:** Let the query discard old windows or remembered records according to its supported event-time rules.
- **Reduce resource pressure:** Avoid accumulating all historical state, reducing storage and processing overhead compared with indefinite retention.
- **Finalize output:** Provide the event-time progress needed to publish finalized window aggregates in Append mode.
- **Support other stateful operations:** Enable cleanup in correctly configured deduplication and stream-stream joins with suitable time constraints.

For ordinary event-time window aggregations, Append output without a watermark is unsupported because aggregate rows could still change. Update or Complete can publish results without that finality, but may keep historical aggregation state indefinitely.

## 2. Example: a five-minute sales window

Consider window **`[10:00, 10:05)`** with a ten-minute watermark delay.

- **Without watermark-driven cleanup:** A record timestamped 10:04 could arrive much later and revise the total. Retaining all such windows allows historical state to keep growing.
- **With a watermark:** A maximum observed event time of 10:15 gives a conceptual watermark of 10:05. As the applied watermark reaches the window's cleanup boundary and execution performs finalization, Spark can remove eligible state in supported modes.

[spark-reference:why-watermarks-state-retention]

The actual applied watermark can lag the simple calculation. A wall clock reaching 10:15 does not finalize the window, and observing a 10:15 event does not mean cleanup happens immediately in that same batch.

## 3. Without versus with watermarking

| Without watermark-driven cleanup | With correctly configured watermark cleanup |
| --- | --- |
| Historical state can accumulate indefinitely | Old state becomes eligible for removal as event time progresses |
| Resource cost can grow with retained history | Retention can be controlled, subject to input and operator behavior |
| No watermark-based lateness horizon | A defined event-time lateness policy guides processing |
| Ordinary window aggregation cannot emit finalized Append results | Watermark progress permits Append-mode finalization |
| Growing state can degrade long-running queries | Cleanup can improve long-running stability |

This comparison concerns stateful operations that use watermarks. Stateless filtering or projection does not require a watermark merely because it processes streaming data.

## 4. Conditions and limits

Apply the watermark before a supported aggregation on the relevant event-time column. Choose a compatible output mode: **Complete mode retains aggregation state**, so adding a watermark does not enable the same window cleanup as Append or Update.

A watermark also does not automatically bound arbitrary join state or deduplication keys; the time constraints and API rules must allow cleanup. If event-time progress stalls, state removal and final output may stall too. Even with a progressing watermark, high event rates, key cardinality, and large windows can require substantial state storage.

For supported watermark aggregations, records less delayed than the configured threshold relative to observed event-time progress are protected from watermark-based dropping. More-delayed records may or may not be processed. Watermarks provide a lateness policy, not proof that every real-world event has arrived.

When historical completeness matters, retain raw input and provide a replay-safe correction path for results outside the live state horizon.

## Interview-ready answer

Watermarks are needed because an unbounded, out-of-order stream has no natural signal that an old event-time window is complete. They let supported operations retain state for an agreed lateness horizon, then finalize results and clean eligible state. This reduces the cost of retaining unlimited history while balancing completeness and latency. Cleanup still depends on operator configuration, output mode, and advancing event time; it is not a fixed memory guarantee.
