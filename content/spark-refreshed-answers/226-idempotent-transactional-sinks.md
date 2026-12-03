# When is an idempotent or transactional sink required?

Use a **replay-safe sink whenever repeated execution must not repeat an observable effect**. End-to-end exactly-once processing requires idempotency, deduplication, or a supported commit protocol that recognizes retries, together with replayable input and reliable Spark recovery.

Use **transactions when related changes must be atomic**. These requirements often overlap: a transaction can prevent partial changes while still repeating the entire operation on replay unless it also has duplicate protection.

## 1. Why Spark checkpointing alone is insufficient

Consider a Kafka → Spark → PostgreSQL pipeline:

1. Spark reads a micro-batch containing 1,000 distinct input records.
2. The destination successfully commits one output row per input record.
3. Spark crashes before recording batch completion in its checkpoint.
4. Recovery replays the incomplete batch.
5. The destination receives another attempt to write the same logical output.

[spark-reference:exactly-once-replay-effects]

| Sink behavior | Final result in this example |
| --- | --- |
| Blind, non-idempotent append | 2,000 rows after two complete successful writes |
| Correctly keyed idempotent upsert | 1,000 intended rows |
| Atomic batch deduplication | 1,000 intended rows; the repeated batch adds no effect |

These illustrative counts assume an initially empty target, one output per input, and complete writes on both attempts. Partial writes, filtering, joins, and aggregations change the arithmetic. A unique constraint with plain inserts may reject replay instead of completing recovery; the writer must handle duplicates correctly.

## 2. When is idempotency needed?

Idempotency is needed when applying the same identified operation repeatedly must leave the intended result unchanged.

**Non-idempotent increment:**

```sql
UPDATE accounts
SET balance = balance + 100
WHERE account_id = 101;
```

Two successful executions add 200. To apply an increment once, guard it with a stable event identity and atomically coordinate the deduplication record with the increment.

**Idempotent assignment under limited assumptions:**

```sql
UPDATE accounts
SET balance = 1100
WHERE account_id = 101;
```

Repeating this assignment leaves the balance at 1100, assuming no intervening updates. It is not a safe replacement for arbitrary balance changes: an old replay can overwrite a newer value. Concurrent or out-of-order updates need appropriate version checks, isolation, or event-order rules.

Common mechanisms include stable event/output IDs, destination-side deduplication, version-aware upserts, and correctly designed `MERGE` operations. An upsert is not automatically idempotent if it increments values, overwrites newer state, or fires repeated external side effects.

## 3. When are transactions needed?

Use a transaction when related changes must succeed together or leave no partial effect. For example, this simplified transfer groups a debit and credit:

```sql
BEGIN;

UPDATE accounts
SET balance = balance - 100
WHERE account_id = 101;

UPDATE accounts
SET balance = balance + 100
WHERE account_id = 102;

COMMIT;
```

This illustrates atomic grouping only. A real implementation must validate the accounts and affected rows, enforce business constraints, handle concurrency, and roll back on failure. An update affecting zero rows does not automatically abort the transaction.

**Replaying this entire transaction can transfer another 100.** To make it replay-safe, use a destination-owned protocol:

1. Begin the transaction and acquire a concurrency-safe guard for a unique transfer/event identity.
2. If that identity is already completed, suppress the repeated debit and credit.
3. Otherwise, perform the validated changes and record completion within the same transaction.
4. Commit both the business effects and completion record together.

For batch deduplication, scope the identity to the pipeline, checkpoint lineage, and batch ID. Keep it stable across normal restarts. Commit markers stored separately from output leave a failure gap.

Independent JDBC task connections or multiple sinks are not automatically one atomic transaction. They need an explicit coordination or staging/publication design if the required guarantee spans them.

## 4. Idempotency and transactions compared

| Feature | Idempotent operation or sink | Transactional sink |
| --- | --- | --- |
| Primary purpose | Make repeated logical work harmless | Group related changes atomically |
| Handles repeated execution | Yes, within its identity and effect contract | Only with replay protection |
| Prevents partial batch visibility | Not necessarily | Within the actual transaction boundary |
| Common mechanism | Stable IDs, deduplication, version-aware upserts | Atomic commit, rollback, and appropriate isolation |
| Exactly-once role | Prevents repeated effects when paired with consistent recovery | Requires deduplication or coordinated replay-aware commits |
| Example | Apply a particular customer-profile version | Commit both sides of a transfer plus its unique completion record |

## 5. Which workloads need these guarantees?

| Workload | Typical requirement |
| --- | --- |
| Financial transactions | Atomic related effects with stable event deduplication |
| Banking and payment processing | Replay-safe commits covering the intended payment/ledger boundary |
| CDC pipelines | Stable keys, version-aware upserts, and correct delete/order handling |
| Customer profile updates | Idempotent, version-aware updates |
| Inventory management | Atomic related changes and replay protection |
| Streaming aggregations | Replace/version aggregate results idempotently, or deduplicate increments |
| Enterprise data lake ingestion | A supported streaming commit protocol that recognizes replay |
| Non-critical application logs | At-least-once delivery may be acceptable if duplicates are tolerated |
| Temporary monitoring metrics | At-least-once may suffice if duplicate effects meet the metric contract |

These are design patterns rather than guarantees supplied by a workload name. Native file/table sinks may already implement the required protocol; verify the specific connector and write mode. A custom `foreachBatch` writer is at-least-once by default until its implementation adds the necessary protection.

## 6. Does every streaming pipeline require this?

No. Choose according to the required result. If duplicate logs are acceptable, an at-least-once sink may be sufficient. If replay changes a balance, repeats an action, double-counts a KPI, or corrupts current state, protect that effect boundary.

State the guarantee's scope: preventing duplicate table rows does not automatically prevent duplicate notifications, API calls, or downstream actions. Retain deduplication identities for the supported replay horizon.

## Interview-ready answer

A replay-safe sink is required when retries or micro-batch replay must not create duplicate effects. Idempotency makes repeating an identified operation harmless; transactions make related changes atomic. Transactions alone do not ensure exactly once because the whole transaction can run again. For atomic business operations, combine transactions with stable event or batch deduplication. If duplicates are acceptable, at-least-once delivery may be sufficient.
