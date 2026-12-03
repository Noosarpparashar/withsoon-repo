# How should a pipeline isolate and process bad records?

Use a **durable quarantine table or Dead Letter Queue (DLQ)** to retain rejected records with diagnostic context. Classify each input record, measure quality, and publish accepted records only when the pipeline's completeness and severity policy allows it.

Quarantine lets recoverable data problems be investigated and replayed. It is not permission to continue through every failure or silently omit data.

## 1. Identify and classify failures

Preserve original input before lossy parsing, then validate against explicit, versioned rules:

- **Parsing and schema:** Malformed payloads, incompatible types, or unexpected schema versions.
- **Mandatory fields:** Missing or blank customer IDs, transaction IDs, or other required values.
- **Business rules:** Negative amounts, invalid dates, or values outside the permitted domain.
- **Referential integrity:** References that cannot be resolved under the agreed reference-data version and late-arrival policy.
- **Duplicates:** Repeated event or primary keys, using defined identity, scope, and ordering rules.

Differentiate record problems from infrastructure failures. An unavailable sink, permission failure, or unreadable source file may require retrying or blocking the batch rather than treating every affected record as bad business data.

## 2. Separate accepted and rejected records

This batch example assumes customer_id is STRING and amount is an already parsed DECIMAL. Preserve raw payload and source identifiers as additional columns in df. Parser failures should already be classified; this example demonstrates only three business checks.

```python
from pyspark.sql import functions as F

classified = (
    df.withColumn(
        "error_codes",
        F.concat_ws(
            "|",
            F.when(
                F.col("customer_id").isNull()
                | (F.length(F.trim(F.col("customer_id"))) == 0),
                F.lit("MISSING_CUSTOMER_ID"),
            ),
            F.when(F.col("amount").isNull(), F.lit("MISSING_AMOUNT")),
            F.when(F.col("amount") < 0, F.lit("NEGATIVE_AMOUNT")),
        ),
    )
    .withColumn(
        "is_valid",
        F.coalesce(F.col("error_codes") == "", F.lit(False)),
    )
    .withColumn("rule_version", F.lit("orders-v1"))
    .persist()
)

valid_df = classified.filter(F.col("is_valid"))
invalid_df = classified.filter(~F.col("is_valid"))
```

concat_ws omits the NULL outputs of checks that did not fail. The record retains all applicable error codes, and is_valid is explicitly non-null so every classified row belongs to exactly one branch.

Spark filters retain only TRUE. In general, filtering on a nullable predicate and its negation can lose rows from both branches. The original example's explicit non-null guards already address its listed fields; making classification non-null keeps the routing contract clear as rules evolve.

For floating-point amounts, explicitly reject NaN or infinity if prohibited; non-null and non-negative checks alone are insufficient. Invalid string conversions also need parse diagnostics rather than being silently treated as ordinary missing values.

## 3. Quarantine and publication flow

[spark-reference:bad-record-quarantine-replay]

Durably retain rejects even when the quality gate blocks accepted output. Keep accepted candidates in controlled staging until the gate passes. Record run completion only after required outputs are durably committed.

Two independent append writes are not a transaction across the accepted and quarantine destinations. A retry after one succeeds can duplicate records or leave destinations inconsistent. Use stable record/run identities, idempotent sink operations, and a completion manifest or suitable transactional design to resume incomplete work.

## 4. Retain enough diagnostic metadata

| Metadata | Purpose |
| --- | --- |
| Original payload or immutable raw reference | Preserve information that parsing or normalization could lose |
| Error codes and details | Identify all failed checks without counting the record multiple times |
| Validation timestamp | Record when a particular attempt was evaluated |
| Source locator | File/object identity and record position, or Kafka topic/partition/offset |
| Batch/run and attempt IDs | Trace execution and distinguish retries |
| Stable event/record identity | Support deduplication, reconciliation, and replay |
| Schema, parser, and rule versions | Reproduce the classification decision |
| Retry count and failure category | Control retries and distinguish transient from permanent failures |
| Processing status and resolution reference | Track pending, corrected, replayed, or resolved records |

Protect quarantine payloads with appropriate access and retention controls. Logs alone are not durable quarantine storage.

## 5. Measure and enforce the quality gate

For the same classified batch, compute:

```python
counts = classified.agg(
    F.count("*").alias("input_rows"),
    F.count(F.when(F.col("is_valid"), 1)).alias("valid_rows"),
    F.count(F.when(~F.col("is_valid"), 1)).alias("invalid_rows"),
).first()

assert counts.input_rows == counts.valid_rows + counts.invalid_rows

bad_rate = (
    counts.invalid_rows / counts.input_rows
    if counts.input_rows > 0 else 0.0
)
```

Define an explicit empty-input policy; a zero rejection rate does not prove that an expected delivery arrived. Apply the gate before publishing accepted data:

| Illustrative rejected-record percentage | Action |
| --- | --- |
| Below 1% | Continue if no blocking rule failed; retain rejects |
| 1% through 5%, inclusive | Retain rejects, alert, and continue only if policy permits |
| Above 5% | Block accepted publication and investigate; preserve rejects and diagnostics |

These thresholds are examples, not universal SLAs. A critical rule can block publication regardless of percentage. Measure by source/partition as well as globally so one failing producer is not hidden by a large healthy population.

Persistence can avoid recomputing classification across metrics and output actions. Release classified with unpersist() after its required actions complete; a cache is not durable staging or a replay archive.

## 6. Correct and replay idempotently

Investigate the cause, correct source data or processing logic, and submit the record through the same validation entry point. Retain the original identity and link the new attempt to the previous rejection; record any new rule version.

Use event IDs/source coordinates and sink-appropriate deduplication, merge, or commit tracking to prevent duplicate target effects. Bound automated retries for permanent failures and mark an item resolved only after successful target commit.

In Structured Streaming, foreachBatch writes are at least once by default. A stable batch identity and sink-side deduplication can help make retries idempotent; checkpointing alone does not coordinate two arbitrary sinks atomically.

## 7. Reconcile completeness

For a fixed classification population and attempt:

```text
Input records = Accepted candidates + Quarantined records
```

Count rejected records once even when each has several reasons. Reconcile committed output and quarantine identities against expected source input, not just DataFrame counts. Files or messages never read cannot appear in that equation; separately account for missing deliveries, skipped corrupt files, and source gaps. Replay attempts and intentional deduplication also need explicit accounting.

## 8. Interview-ready answer

> I preserve raw input, validate against versioned parsing and business rules, and route each record to an accepted candidate or durable quarantine with error reasons and source identity.
>
> Before publication, I reconcile counts and apply severity and rejection-rate gates. A high failure rate or critical rule can block the batch while diagnostics remain available.
>
> I correct and replay rejects through the same validation path, using stable identities and idempotent sink operations. I also track incomplete commits so retries do not duplicate output or lose quarantined records.

**Key takeaway:** Quarantine needs classification, durable evidence, publication gates, reconciliation, and controlled replay.
