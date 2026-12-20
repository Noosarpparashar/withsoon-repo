# An upstream source changes its schema without informing your team. How would you handle it?

Unexpected upstream schema changes are one of the most common causes of data pipeline failures, silent data corruption, incorrect business metrics, and downstream reporting inconsistencies.

In a production data platform, I would design pipelines to be **schema-aware, contract-driven, backward-compatible where possible, and recoverable without data loss**.

The objective is not simply to prevent pipeline failures. It is to ensure that incompatible changes never silently corrupt downstream data.

My approach would consist of six major responsibilities:

- Automatically detect upstream schema changes.
- Classify changes based on compatibility and business impact.
- Automatically accommodate approved, compatible changes.
- Reject or quarantine incompatible data.
- Protect downstream consumers from upstream changes.
- Establish data contracts and automated validation.

## 1. Overall architecture

Consider a production data platform where PostgreSQL, MySQL, Oracle, and external APIs provide data to a centralized data warehouse.

Schema-resilient architecture with validation, controlled evolution, quarantine and recovery.

[data-warehouse-diagram:warehouse-schema-drift-architecture]

The fundamental design principle is to separate the **physical upstream schema** from the **logical schema exposed to downstream consumers**.

This prevents every upstream modification from becoming a breaking change across the entire data platform.

## 2. How would you detect the schema change automatically?

I would implement schema detection at multiple levels rather than relying on a downstream ETL job to fail.

### 2.1 Source database metadata comparison

For relational databases such as PostgreSQL, MySQL, Oracle and SQL Server, periodically retrieve table metadata from the source system catalog.

For example, in PostgreSQL:

```sql
SELECT
    table_schema,
    table_name,
    column_name,
    ordinal_position,
    data_type,
    is_nullable,
    character_maximum_length,
    numeric_precision,
    numeric_scale,
    column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'transactions'
ORDER BY ordinal_position;
```

Store this metadata in a centralized schema history table.

```sql
CREATE TABLE schema_history (
    source_system     VARCHAR(100),
    table_name        VARCHAR(200),
    schema_version    INTEGER,
    schema_definition JSONB,
    schema_hash       VARCHAR(64),
    detected_at       TIMESTAMP,
    approval_status   VARCHAR(30)
);
```

Every subsequent execution compares the current source schema against the last approved schema.

For comprehensive detection, also retrieve primary keys, unique constraints, foreign keys and other relevant metadata from the database catalog.

[data-warehouse-diagram:warehouse-schema-drift-detection]

### Example

**Previously approved schema:**

| Column         | Data type     |
| -------------- | ------------- |
| transaction_id | BIGINT        |
| customer_id    | BIGINT        |
| amount         | DECIMAL(12,2) |
| status         | VARCHAR(20)   |

**Current upstream schema:**

| Column         | Data type   | Change       |
| -------------- | ----------- | ------------ |
| transaction_id | BIGINT      | None         |
| customer_id    | BIGINT      | None         |
| amount         | VARCHAR(50) | Type changed |
| status         | VARCHAR(20) | None         |
| currency       | VARCHAR(3)  | Added        |

The schema comparison engine generates:

```json
{
  "table": "transactions",
  "previous_version": 5,
  "detected_version": 6,
  "changes": [
    {
      "column": "amount",
      "change_type": "TYPE_CHANGE",
      "old_type": "DECIMAL(12,2)",
      "new_type": "VARCHAR(50)",
      "severity": "CRITICAL"
    },
    {
      "column": "currency",
      "change_type": "COLUMN_ADDED",
      "new_type": "VARCHAR(3)",
      "severity": "REVIEW_REQUIRED"
    }
  ],
  "decision": "BLOCK_CURATED_PUBLICATION"
}
```

### 2.2 Schema fingerprinting

Comparing complete schema definitions for every incoming batch can introduce unnecessary overhead.

Instead, generate a deterministic fingerprint of the schema.

```python
import hashlib
import json

def calculate_schema_hash(normalized_schema):
    serialized = json.dumps(
        normalized_schema, sort_keys=True, separators=(",", ":"),
        allow_nan=False,
    )
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()

# The caller supplies canonical metadata for both approved and detected versions.
# if calculate_schema_hash(previous_schema) != calculate_schema_hash(current_schema):
#     print("Schema change detected")
```

The schema should first be normalized consistently, including nested fields, type definitions, nullability and constraints. Column ordering should be included when consumers depend on it.

The fingerprint answers whether something changed. A schema-difference engine determines exactly what changed and whether the change is acceptable.

[data-warehouse-diagram:warehouse-schema-drift-fingerprint]

### 2.3 CDC-based schema change detection

In a real-time CDC architecture, periodic metadata polling may not detect changes quickly enough.

Consider:

[data-warehouse-diagram:warehouse-schema-drift-cdc-detection]

Suppose the source executes:

```sql
ALTER TABLE transactions
ADD COLUMN currency VARCHAR(3);
```

Supported Debezium connectors can expose schema change events that allow consumers to detect such modifications.

Debezium also maintains internal schema history for relevant connectors so it can interpret historical change events using the appropriate table definition. The internal history topic should not be treated as the public schema notification interface. [Debezium MySQL schema-change documentation](https://debezium.io/documentation/reference/stable/connectors/mysql.html).

The implementation varies by database. For PostgreSQL, for example, I would not assume that every DDL statement is directly available as a Debezium schema change event. I would supplement connector metadata with catalog polling or database-side DDL auditing.

### 2.4 Kafka Schema Registry

For event-driven architectures, producers should serialize messages using a governed format such as Avro, Protobuf or JSON Schema.

A schema registry maintains schema definitions, identifiers, versions and compatibility policies.

When a producer attempts to register an incompatible schema, registration can be rejected before messages using that schema are published, provided registration and serialization are properly enforced.

This is significantly better than discovering incompatibility after millions of records have already entered Kafka.

### 2.5 File-based schema detection

For data arriving through S3, GCS, Azure Blob Storage or SFTP, I would inspect incoming file schemas before processing them.

| File format | Detection mechanism                                      |
| ----------- | -------------------------------------------------------- |
| Parquet     | Inspect footer schema metadata                           |
| Avro        | Inspect embedded writer schema                           |
| ORC         | Inspect file metadata                                    |
| CSV         | Compare headers, parse records and validate column types |
| JSON        | Validate structure against an explicit schema            |

For CSV and JSON, I would avoid relying exclusively on automatic type inference because small or unrepresentative samples can produce misleading schema definitions.

For Parquet batches, I would inspect the schemas of all relevant files or trustworthy file manifests rather than assuming that the first file represents the entire batch.

### 2.6 API schema detection

For REST APIs and third-party data sources, I would use OpenAPI definitions, JSON Schema, response validation and scheduled contract tests.

For example, the original API returns:

```json
{
  "customer_id": 101,
  "balance": 25000.50
}
```

The new response returns:

```json
{
  "customer_id": 101,
  "balance": {
    "amount": 25000.50,
    "currency": "INR"
  }
}
```

Although the field name remains unchanged, its structure has changed from a number to an object.

The ingestion framework must detect nested structural changes, not just top-level column additions and removals.

[data-warehouse-diagram:warehouse-schema-drift-nested]

### 2.7 Semantic schema changes

Some of the most dangerous upstream changes do not modify the physical schema.

| Field            | Previous meaning    | New meaning        |
| ---------------- | ------------------- | ------------------ |
| amount           | Rupees              | Paise              |
| transaction_date | UTC                 | IST                |
| revenue          | Gross revenue       | Net revenue        |
| status           | ACTIVE/INACTIVE     | A/I                |
| customer_id      | Customer identifier | Account identifier |

A schema hash cannot detect these changes because the field names and data types may remain identical.

I would implement semantic validation using business rules, accepted value sets, statistical distribution monitoring, reconciliation checks and data contracts.

For example, if the median transaction amount increases by 100 times overnight without a corresponding business explanation, the system should raise an alert.

Such statistical anomalies are indicators requiring investigation, not definitive proof that a schema or business definition changed.

[data-warehouse-diagram:warehouse-schema-drift-semantics]

## 3. Which schema changes can be safely applied?

Not all schema changes are breaking changes. Some can be automatically accommodated without interrupting production.

However, I distinguish between:

- Physical compatibility: Can the storage engine accept the change?
- Serialization compatibility: Can producers and consumers decode the data?
- Application compatibility: Can downstream applications continue functioning?
- Semantic compatibility: Does the data still represent the same business meaning?

A change should be considered safe only when the relevant compatibility requirements are satisfied.

[data-warehouse-diagram:warehouse-schema-drift-compatibility]

### 3.1 Schema change compatibility matrix

| Schema change                               | Example                       | Default action                    |
| ------------------------------------------- | ----------------------------- | --------------------------------- |
| Add nullable column                         | Add `email`                   | Auto-accept if approved by policy |
| Add required column with compatible default | Add `country`                 | Conditional approval              |
| Widen integer type                          | INT → BIGINT                  | Conditional auto-accept           |
| Increase string length                      | VARCHAR(50) → VARCHAR(100)    | Conditional auto-accept           |
| Increase decimal precision                  | DECIMAL(10,2) → DECIMAL(15,2) | Conditional auto-accept           |
| Reorder named columns                       | A,B,C → C,A,B                 | Accept if name-based              |
| Add nested optional field                   | Add `address.zip_code`        | Conditional auto-accept           |
| Remove required column                      | Drop `customer_id`            | Block                             |
| Rename column                               | `amount` → `total_amount`     | Block until mapped                |
| Narrow data type                            | BIGINT → INT                  | Block                             |
| Change incompatible type                    | DECIMAL → STRING              | Block                             |
| Change decimal scale                        | DECIMAL(12,2) → DECIMAL(12,4) | Review required                   |
| Change primary key                          | `customer_id` → `account_id`  | Block                             |
| Change business meaning                     | Rupees → Paise                | Block                             |
| Introduce sensitive data                    | Add Aadhaar number            | Governance review                 |

### 3.2 Adding nullable columns

This is generally one of the safest schema evolution operations.

Original:

```sql
CREATE TABLE customers (
    customer_id BIGINT,
    customer_name VARCHAR(100)
);
```

Upstream change:

```sql
ALTER TABLE customers
ADD COLUMN email VARCHAR(200);
```

Existing consumers that explicitly select the original columns remain unaffected.

Historical records can contain NULL for the newly introduced column.

However, I would still verify whether the new column contains personally identifiable information, whether it needs masking, and whether it should be propagated into curated tables.

Adding a field to the raw layer does not automatically authorize exposing it to business users.

### 3.3 Widening data types

Consider:

`INT → BIGINT`

An integer that fits within INT can also fit within BIGINT.

The change is lossless in that direction, so it may be eligible for automated evolution.

Similarly:

`DECIMAL(10,2) → DECIMAL(15,2)` and `VARCHAR(50) → VARCHAR(200)`.

However, downstream consumers may still use 32-bit integers or enforce maximum string lengths.

For example, a source may introduce:

`customer_id = 3000000000`

A BIGINT warehouse column can handle this value, but an application using a signed 32-bit integer cannot.

Therefore, type widening is not universally backward-compatible across all consumers.

[data-warehouse-diagram:warehouse-schema-drift-widening]

### 3.4 Apache Iceberg schema evolution

Apache Iceberg is particularly useful for controlled schema evolution because it identifies fields through stable field IDs instead of relying solely on column positions or names.

Supported operations include adding fields, renaming fields, dropping fields, reordering fields and certain safe type promotions without rewriting existing data files. [Iceberg schema evolution](https://iceberg.apache.org/docs/latest/evolution/).

For example, using Spark SQL:

```sql
ALTER TABLE lakehouse.sales.transactions
ADD COLUMN currency STRING;
```

```sql
ALTER TABLE lakehouse.sales.transactions
ALTER COLUMN customer_id TYPE BIGINT;
```

These are examples of physical schema evolution, assuming the deployed engine and table configuration support them.

The fact that Iceberg supports dropping or renaming a column does not mean downstream consumers can tolerate those changes.

**Storage-level schema evolution and consumer-level compatibility must be governed separately.**

[data-warehouse-diagram:warehouse-schema-drift-field-ids]

### 3.5 Metadata-driven schema evolution policy

I would avoid hardcoding schema-handling decisions into hundreds of individual pipelines.

Instead, I would maintain a centralized policy configuration.

```yaml
schema_evolution:
  auto_approve:
    - ADD_NULLABLE_NON_SENSITIVE_COLUMN
    - WIDEN_INTEGER
    - INCREASE_STRING_LENGTH
    - INCREASE_DECIMAL_PRECISION_SAME_SCALE

  manual_approval:
    - ADD_REQUIRED_COLUMN
    - RELAX_NULLABILITY
    - CHANGE_DEFAULT
    - ADD_SENSITIVE_COLUMN
    - CHANGE_DECIMAL_SCALE

  reject:
    - DROP_REQUIRED_COLUMN
    - RENAME_UNMAPPED_COLUMN
    - NARROW_DATA_TYPE
    - CHANGE_PRIMARY_KEY
    - CHANGE_BUSINESS_MEANING
```

Even auto-approved operations should pass target compatibility checks, dependency analysis and governance validation.

This provides a consistent approach across different pipelines and data sources.

## 4. Which changes should fail the pipeline?

I would fail or pause publication when a change threatens correctness, data integrity, security or downstream compatibility.

The preferred approach is usually to **continue capturing raw data while stopping unsafe transformations or curated publication**, provided raw capture can still operate correctly.

### 4.1 Removing required columns

Consider an order-processing pipeline:

Required fields: `order_id`, `customer_id`, `order_amount`, `order_date`.

The upstream team removes `customer_id`.

The downstream ETL performs:

```sql
SELECT
    o.order_id,
    c.customer_segment,
    o.order_amount
FROM orders o
JOIN customers c
    ON o.customer_id = c.customer_id;
```

Removing `customer_id` breaks the join and may affect customer-level revenue calculations.

I would block the affected pipeline rather than automatically replace the field with NULL.

Otherwise, the pipeline might appear successful while producing incomplete financial metrics.

### 4.2 Renaming columns

Suppose:

`transaction_amount → payment_amount`

Without explicit metadata, a schema-difference engine may interpret this as:

The diff may show `DROP transaction_amount` plus `ADD payment_amount`.

Automatically assuming that these are equivalent is dangerous.

The new field might represent a different business concept.

I would require confirmation of semantic equivalence, then introduce an approved mapping.

```yaml
column_mappings:
  payment_amount: transaction_amount
```

The downstream canonical column name can remain unchanged.

### 4.3 Incompatible data type changes

Consider:

`DECIMAL(12,2) → VARCHAR(50)`

The new source contains:

| Transaction ID | Amount  |
| -------------- | ------- |
| 101            | 1000.00 |
| 102            | 2500.50 |
| 103            | N/A     |
| 104            | ₹500    |
| 105            | Pending |

Automatically casting these strings to decimal could produce failures or NULL values, depending on the engine and configuration.

A dashboard might subsequently underreport total revenue because SQL aggregations such as `SUM()` normally ignore NULL values.

I would block automatic schema promotion, investigate the source change and introduce an explicit conversion rule only after approval.

### 4.4 Changing primary keys

A source changes its primary key from:

`customer_id`

to:

Composite key: `(tenant_id, customer_id)`.

This affects CDC message keys, deduplication, MERGE operations, foreign-key relationships, historical records and partitioning strategies.

For example, an existing warehouse operation might use:

```text
MERGE INTO target t
USING staging s
ON t.customer_id = s.customer_id
```

With the new key structure, customers belonging to different tenants could overwrite each other's data.

The revised condition must become:

```text
ON t.tenant_id = s.tenant_id
AND t.customer_id = s.customer_id
```

This requires a coordinated migration and potentially historical reprocessing.

[data-warehouse-diagram:warehouse-schema-drift-composite-key]

### 4.5 Changes in business meaning

Suppose a banking system changes an outstanding loan balance from rupees to paise without modifying its data type.

[data-warehouse-diagram:warehouse-schema-drift-unit-error]

This demonstrates why a technically successful pipeline can still be a business-critical failure.

### 4.6 Decide the appropriate failure scope

Not every violation should stop the entire data platform.

| Failure scope  | Example                                 | Action                                  |
| -------------- | --------------------------------------- | --------------------------------------- |
| Record-level   | One invalid date                        | Quarantine record                       |
| Batch-level    | Incorrect CSV header                    | Reject batch                            |
| Table-level    | Required column removed                 | Pause affected table                    |
| Domain-level   | Customer key semantics changed          | Pause dependent datasets                |
| Platform-level | Shared serializer corrupting all events | Stop affected shared ingestion services |

The objective is to minimize the blast radius while protecting data correctness.

For critical financial datasets, even a single invalid financial record may justify blocking publication of the affected batch or reporting period.

## 5. How would you quarantine incompatible records?

Quarantine is a mechanism that isolates problematic data without permanently losing it or allowing it to contaminate trusted datasets.

I would implement a **Dead Letter Queue (DLQ)** for streaming pipelines and a **quarantine storage layer** for batch pipelines.

### 5.1 Quarantine architecture

Record-level quarantine with validation before replay. Valid records are published only when batch completeness and business requirements permit.

[data-warehouse-diagram:warehouse-schema-drift-quarantine]

### 5.2 What information should be stored in quarantine?

Storing only the invalid record is insufficient. I would preserve enough information to investigate and replay it.

```json
{
  "quarantine_id": "q-20261213-0001",
  "source_system": "loan_management",
  "source_table": "transactions",
  "source_schema_version": 6,
  "expected_schema_version": 5,
  "kafka_topic": "loan.transactions",
  "kafka_partition": 12,
  "kafka_offset": 987654,
  "error_type": "DATA_TYPE_MISMATCH",
  "error_column": "amount",
  "expected_type": "DECIMAL(12,2)",
  "actual_value": "Pending",
  "original_payload": {
    "transaction_id": 101,
    "amount": "Pending"
  },
  "pipeline_run_id": "run-20261213-001",
  "quarantined_at": "2026-12-13T10:30:00Z",
  "retry_count": 0,
  "status": "PENDING",
  "kafka_cluster_id": "production-cluster-a",
  "topic_generation": "loan-transactions-2026-01",
  "raw_object_uri": "s3://restricted-raw/loan-transactions/2026-12-13/part-001.json",
  "raw_object_version": "immutable-version-001",
  "contract_version": "5.0.0"
}
```

The original Kafka offset, CDC sequence number or source file identifier is especially important because it establishes the record's original position.

### 5.3 Implementing quarantine using PySpark

Suppose the source starts sending transaction amounts as strings.

Assume this representation has been reviewed and an approved mapping permits numeric strings to be converted into decimal values.

```python
from pyspark.sql import functions as F

# raw_df is a bounded DataFrame, such as the DataFrame in foreachBatch.
# This branch contains I/U full images; route key-only deletes separately.
# Required writer schema and source coordinates have already been validated.
# Approved grammar: signed plain decimals, at most 2 fractional digits.
amount_text = F.trim(F.col("amount"))
validated_df = (
    raw_df
    .withColumn("parsed_amount", F.expr("try_cast(amount AS DECIMAL(12,2))"))
    .withColumn(
        "validation_error",
        F.when(F.col("transaction_id").isNull(), F.lit("MISSING_TRANSACTION_ID"))
        .when(F.col("amount").isNull(), F.lit("MISSING_AMOUNT"))
        .when(~amount_text.rlike(r"^[+-]?[0-9]+([.][0-9]{1,2})?$"),
              F.lit("INVALID_AMOUNT_FORMAT_OR_SCALE"))
        .when(F.col("parsed_amount").isNull(), F.lit("AMOUNT_OUT_OF_RANGE"))
    )
)
valid_df = validated_df.filter(F.col("validation_error").isNull())
invalid_df = validated_df.filter(F.col("validation_error").isNotNull())
```

Write incompatible records to a quarantine table. This bounded-batch example uses a coordinate-keyed MERGE rather than retry-duplicating append. Require prevalidated non-NULL source identities, identical immutable payloads for repeat coordinates, matching target schema and serialized writes for the identity scope. A duplicate with conflicting raw bytes is an incident; do not arbitrarily deduplicate it. In foreachBatch, execute all required writes synchronously and let any failure fail the callback:

```python
# Prerequisites: an existing Iceberg quarantine table with this schema,
# one writer per identity scope, immutable source coordinates/payloads,
# and no NULL coordinates. Quarantine retains all raw_df columns, including
# original_payload, writer schema, topic generation and raw object version.
quarantine_batch = (
    invalid_df
    .withColumn("quarantined_at", F.current_timestamp())
    .dropDuplicates([
        "kafka_cluster_id", "topic_generation", "kafka_topic",
        "kafka_partition", "kafka_offset",
    ])
)
quarantine_batch.createOrReplaceTempView("quarantine_batch")
spark.sql("""
    MERGE INTO lakehouse.dq.transactions_quarantine t
    USING quarantine_batch s
    ON t.kafka_cluster_id = s.kafka_cluster_id
       AND t.topic_generation = s.topic_generation
       AND t.kafka_topic = s.kafka_topic
       AND t.kafka_partition = s.kafka_partition
       AND t.kafka_offset = s.kafka_offset
    WHEN NOT MATCHED THEN INSERT *
""")
```

Valid records can be prepared for publication:

```python
output_df = valid_df.select(
    "transaction_id", "customer_id",
    F.col("parsed_amount").alias("amount"),
    "currency", "status", "transaction_date", "source_sequence",
    "kafka_cluster_id", "topic_generation", "kafka_topic",
    "kafka_partition", "kafka_offset",
)
# Prepared data only: validate completeness and persist replay-safe outcomes
# before permitting the batch callback to finish and its checkpoint to advance.
```

This is an illustrative record-validation implementation. The example rejects more than two fractional digits and decimal overflow instead of accepting silent rounding. Production code must also validate source schema structure, required customer/currency/status/date fields, duplicate identifiers, monetary business rules and batch completeness. Match try_cast support to the deployed Spark version.

This monetary validation branch covers insert/update full images. Route key-only delete envelopes through operation, key and source-version checks without requiring a deleted amount payload, then account for every branch in the same recovery and publication gates. The later CDC MERGE and minimal version adapter are separate examples with their own stated schemas.

`try_cast` prevents certain conversion errors from crashing the entire processing job, but a successful cast does not prove semantic correctness.

### 5.4 Quarantine thresholds and circuit breakers

Suppose a pipeline processes one million records per hour.

| Invalid records | Error rate | Illustrative action       |
| --------------- | ---------- | ------------------------- |
| 10              | 0.001%     | Quarantine and monitor    |
| 500             | 0.05%      | Quarantine and alert      |
| 5,000           | 0.5%       | Escalate and investigate  |
| 50,000          | 5%         | Open circuit breaker      |
| 1,000,000       | 100%       | Block affected processing |

[data-warehouse-diagram:warehouse-schema-drift-threshold]

Illustrative rate-based policy.

Illustrative rate-based policy. Critical schema violations override percentage thresholds.

For financial reporting, percentage-based thresholds alone are inadequate.

For example, one rejected transaction worth ₹10 crore could be more significant than thousands of rejected transactions worth ₹10 each.

I would therefore evaluate both record-count thresholds and financial materiality thresholds.

### 5.5 Preventing data loss during quarantine

A common implementation mistake is:

[data-warehouse-diagram:warehouse-schema-drift-unsafe-offset]

The invalid record may now be lost from normal processing.

The correct sequence is:

[data-warehouse-diagram:warehouse-schema-drift-safe-offset]

Since writing to Kafka, Iceberg and an external quarantine store may not be part of one distributed transaction, I would design each operation to be idempotent.

A deterministic event identifier could be:

Kafka identity: structured tuple `(cluster_id, topic_generation, topic, partition, offset)`; topic generation distinguishes deletion and recreation.

For batch pipelines:

File identity: structured tuple `(source_system, immutable_file_id_or_version, record_position)`. Use unambiguous structured encoding rather than concatenating bare strings.

This allows retries without creating multiple quarantine entries or duplicate target records.

### 5.6 Handling quarantined CDC records

CDC quarantine requires special consideration because events for the same primary key may depend on one another.

Consider:

| CDC sequence | Operation | Amount        | Result      |
| ------------ | --------- | ------------- | ----------- |
| 100          | INSERT    | ₹1,000        | Success     |
| 101          | UPDATE    | Invalid value | Quarantined |
| 102          | UPDATE    | ₹3,000        | Success     |
| 103          | UPDATE    | ₹4,000        | Success     |

If event 101 is corrected and replayed later, it must not overwrite the state produced by event 103.

I would maintain source sequence metadata in the target table and use a conditional MERGE.

```sql
MERGE INTO transactions t
USING recovered_events s
ON t.transaction_id = s.transaction_id
WHEN MATCHED AND s.source_sequence > t.source_sequence
THEN UPDATE SET
    customer_id = CASE WHEN s.operation = 'D' THEN t.customer_id ELSE s.customer_id END,
    amount = CASE WHEN s.operation = 'D' THEN t.amount ELSE s.amount END,
    currency = CASE WHEN s.operation = 'D' THEN t.currency ELSE s.currency END,
    status = CASE WHEN s.operation = 'D' THEN t.status ELSE s.status END,
    transaction_date = CASE WHEN s.operation = 'D' THEN t.transaction_date ELSE s.transaction_date END,
    source_sequence = s.source_sequence,
    is_deleted = CASE WHEN s.operation = 'D' THEN TRUE ELSE FALSE END
WHEN NOT MATCHED THEN INSERT (
    transaction_id, customer_id, amount, currency, status,
    transaction_date, source_sequence, is_deleted
)
VALUES (
    s.transaction_id, s.customer_id, s.amount, s.currency, s.status,
    s.transaction_date, s.source_sequence,
    CASE WHEN s.operation = 'D' THEN TRUE ELSE FALSE END
);
```

This current-state example assumes one declared key scope, non-NULL comparable source sequences, supported operations I/U/D, unique target keys, one latest event per key per MERGE and full images for I/U. Reject conflicting equal-version payloads before deduplication and serialize competing writers. A key-only delete retains old payload where present and writes a versioned tombstone even when the row was absent. Consumers must filter is_deleted = FALSE. A complete CDC implementation must also preserve transaction boundaries and correctly reconstruct partial updates; this is not an event-history or SCD implementation.

For deleted records, I would retain appropriate sequence metadata so replaying an older insert cannot resurrect a previously deleted record.

If CDC events contain partial updates or transactional dependencies, I may need to pause processing for the affected key, partition or transaction until the missing event is resolved.

[data-warehouse-diagram:warehouse-schema-drift-cdc-replay]

### 5.7 Quarantine storage and security

I would organize quarantine storage using source system, table, ingestion date and error category.

Quarantine layout: `s3://data-quarantine/source=loan_management/table=transactions/date=2026-12-13/error=TYPE_MISMATCH/`.

Production controls would include encryption, restricted IAM permissions, sensitive-data masking in alerts, retention policies, access auditing and controlled replay permissions.

Quarantine data must receive at least the same level of security protection as production data because it may contain unvalidated sensitive fields.

## 6. How would you maintain downstream compatibility?

The most important architectural decision is to avoid exposing upstream physical schemas directly to downstream consumers.

### 6.1 Introduce a canonical data model

[data-warehouse-diagram:warehouse-schema-drift-canonical]

The upstream source can evolve independently, while the canonical layer exposes a stable interface.

### 6.2 Version-specific transformation logic

Consider three upstream versions.

**Version 1:**

```json
{
  "transaction_id": 101,
  "amount": 1000.00
}
```

**Version 2:**

```json
{
  "transaction_id": 101,
  "payment_amount": 1000.00
}
```

**Version 3:**

```json
{
  "transaction_id": 101,
  "payment": {
    "amount": 1000.00,
    "currency": "INR"
  }
}
```

All three can be converted into a canonical structure using approved version-specific mappings.

```python
from decimal import Decimal, InvalidOperation

def normalize_transaction(event, version, *, legacy_currency=None):
    if type(version) is not int:
        raise ValueError("Schema version must be an integer")
    if event.get("transaction_id") is None:
        raise ValueError("Missing transaction_id")
    if version in (1, 2):
        if legacy_currency != "INR":
            raise ValueError("An approved historical INR contract is required")
        value = event["amount" if version == 1 else "payment_amount"]
        currency = legacy_currency
    elif version == 3:
        value = event["payment"]["amount"]
        currency = event["payment"]["currency"]
    else:
        raise ValueError("Unsupported schema version")
    if currency != "INR":
        raise ValueError("Currency outside this example's INR-only contract")
    if value is None or isinstance(value, (float, bool)):
        raise ValueError("Use exact JSON decimal parsing, integers or approved strings")
    try:
        amount = Decimal(str(value))
        if not amount.is_finite() or amount.as_tuple().exponent < -2:
            raise ValueError("Invalid amount or unapproved decimal scale")
        if abs(amount) >= Decimal("10000000000000000"):
            raise ValueError("Amount outside DECIMAL(18,2)")
    except InvalidOperation as exc:
        raise ValueError("Invalid amount") from exc
    return {
        "transaction_id": event["transaction_id"],
        "amount": amount, "currency": currency,
    }
```

Decode decimal JSON numbers with json.loads(payload, parse_float=Decimal), and call legacy versions with legacy_currency="INR" only after validating that historical contract. The adapter rejects binary floats, non-finite amounts, excess scale and decimal overflow; it does not silently round them. It is a minimal INR-only adapter, not a complete transaction validator. Here, defaulting historical records to INR is valid only if the original contract guarantees that all historical transactions were denominated in INR.

I would never invent a default currency merely to make validation succeed.

### 6.3 Maintain backward-compatible views

Suppose the warehouse table introduces a new physical column named `payment_amount`.

Existing dashboards still expect `transaction_amount`.

I can expose a compatibility view:

```sql
CREATE VIEW reporting.transactions_v1 AS
SELECT
    transaction_id,
    customer_id,
    payment_amount AS transaction_amount,
    transaction_date
FROM curated.transactions;
```

New consumers can use:

```sql
CREATE VIEW reporting.transactions_v2 AS
SELECT
    transaction_id,
    customer_id,
    payment_amount,
    currency,
    transaction_date
FROM curated.transactions;
```

Both consumers can operate independently.

| Consumer                  | Interface         | Migration status |
| ------------------------- | ----------------- | ---------------- |
| Finance dashboard         | `transactions_v1` | Existing         |
| Risk reporting            | `transactions_v1` | Existing         |
| New analytics application | `transactions_v2` | Migrated         |
| ML pipeline               | `transactions_v2` | Migrated         |

After all consumers migrate, the old interface can be retired through a controlled deprecation process.

### 6.4 Schema Registry compatibility modes

In a Kafka architecture, I would configure schema compatibility requirements according to consumer deployment patterns.

| Compatibility mode  | Meaning                                                          |
| ------------------- | ---------------------------------------------------------------- |
| BACKWARD            | New consumers can read data written using the previous schema    |
| FORWARD             | Previous consumers can read data written using the new schema    |
| FULL                | Both backward and forward compatibility                          |
| BACKWARD_TRANSITIVE | New consumers can read data from all previous registered schemas |
| FORWARD_TRANSITIVE  | Consumers using previous schemas can read newly written data     |
| FULL_TRANSITIVE     | Compatibility in both directions across registered versions      |
| NONE                | Registry does not enforce compatibility                          |

Confluent Schema Registry defaults to non-transitive `BACKWARD` compatibility. Compatibility rules also depend on the serialization format being used. [Confluent schema compatibility](https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html).

[data-warehouse-diagram:warehouse-schema-drift-reader-writer]

Producers and consumers can generally be upgraded independently from a serialization compatibility perspective.

For a shared enterprise event stream with many independent consumers and long event retention, I would prefer `FULL_TRANSITIVE` when the evolution requirements allow it.

For more flexible evolution with coordinated consumer-first deployments, `BACKWARD_TRANSITIVE` may be more appropriate.

### 6.5 Avoid SELECT \* in production pipelines

A common source of schema-related failures is:

```sql
INSERT INTO target_transactions
SELECT *
FROM staging_transactions;
```

If a source adds a column or changes its ordering, the insertion may fail or, in certain positional mappings, load values into incorrect target columns.

Instead, explicitly specify both source and target columns.

```sql
INSERT INTO target_transactions (
    transaction_id,
    customer_id,
    amount,
    transaction_date
)
SELECT
    transaction_id,
    customer_id,
    amount,
    transaction_date
FROM staging_transactions;
```

In Spark-based frameworks, I would also verify whether the write operation resolves fields by name or position.

### 6.6 Use an expand-and-contract migration strategy

For breaking changes that are genuinely required, I would introduce them gradually.

1. **Expand:** Add `payment_amount` while retaining `transaction_amount`.
2. **Dual-write:** Populate both columns during the migration period.
3. **Backfill:** Populate the new column for historical records.
4. **Validate:** Reconcile values and business metrics across both representations.
5. **Migrate:** Move downstream applications to the new field.
6. **Monitor:** Verify that no active consumer depends on the old field.
7. **Contract:** Remove the deprecated field after the agreed migration window.

This increases temporary storage and maintenance overhead but significantly reduces production deployment risk.

[data-warehouse-diagram:warehouse-schema-drift-expand-contract]

## 7. How would you introduce data contracts and automated schema validation?

A data contract is a formal, version-controlled agreement between data producers and consumers defining what data will be delivered, how it should be interpreted and what guarantees the producer must maintain.

A schema defines structure. A data contract defines structure, meaning, quality, ownership and operational expectations.

### 7.1 What should a data contract contain?

| Contract component      | Example                                   |
| ----------------------- | ----------------------------------------- |
| Dataset ownership       | Loan Management Team                      |
| Schema definition       | Field names, types, nullability           |
| Primary key             | `transaction_id`                          |
| Business definitions    | Amount represents gross transaction value |
| Units                   | INR                                       |
| Timestamp semantics     | UTC                                       |
| Allowed values          | SUCCESS, FAILED, PENDING                  |
| Quality guarantees      | No NULL transaction IDs                   |
| Freshness SLA           | Maximum five-minute delay                 |
| Delivery guarantees     | At-least-once                             |
| Compatibility policy    | Backward transitive                       |
| Security classification | Confidential financial data               |
| Versioning policy       | Major/minor versions                      |
| Deprecation policy      | 90-day migration window                   |
| Incident ownership      | Producer and platform on-call teams       |

### 7.2 Example data contract

The following is an illustrative internal YAML contract format.

```yaml
data_contract:
  name: loan_transactions
  version: 1.2.0
  domain: finance
  owner: loan-management-team

  description: >
    Financial transactions generated by the
    loan management platform.

  compatibility:
    mode: BACKWARD_TRANSITIVE
    breaking_change_notice_days: 90

  primary_key:
    - transaction_id

  delivery:
    mode: cdc
    semantics: at_least_once
    maximum_lag_seconds: 300

  schema:
    - name: transaction_id
      type: bigint
      nullable: false
      unique_in_current_state: true

    - name: customer_id
      type: bigint
      nullable: false

    - name: amount
      type: decimal
      precision: 18
      scale: 2
      nullable: false
      description: Gross transaction value in INR

    - name: currency
      type: string
      nullable: false
      allowed_values:
        - INR

    - name: status
      type: string
      nullable: false
      allowed_values:
        - SUCCESS
        - FAILED
        - PENDING

    - name: transaction_timestamp
      type: timestamp
      timezone: UTC
      nullable: false

  quality:
    maximum_duplicate_current_state_keys: 0
    maximum_missing_transaction_ids: 0
    reconciliation_required: true

  security:
    classification: confidential
    encryption_required: true

  violation_policy:
    breaking_schema_change: BLOCK_PUBLICATION
    invalid_record: QUARANTINE
    primary_key_violation: FAIL_BATCH
```

The contract should live in a Git repository and be reviewed alongside application and database changes.

Notice that primary-key uniqueness is specified for current-state records, not the raw CDC stream. A raw CDC stream can legitimately contain many changes for the same business key.

### 7.3 Shift-left validation in CI/CD

Schema compatibility should be tested before an upstream application deploys a database migration or registers a new event schema.

[data-warehouse-diagram:warehouse-schema-drift-cicd]

If the compatibility test fails, CI should prevent merging or deploying the change until the producer follows an approved migration procedure.

This moves schema detection from production incident management to development-time prevention.

### 7.4 Automated Schema Registry compatibility validation

For example, validate a proposed schema using the Schema Registry compatibility endpoint.

```bash
set -euo pipefail
work_dir=$(mktemp -d)
trap 'rm -rf -- "$work_dir"' EXIT
jq -Rs '{schema: .}' transaction.avsc > "$work_dir/request.json"
curl -sS --fail \
  -X POST \
  -H "Content-Type: application/vnd.schemaregistry.v1+json" \
  --data-binary @"$work_dir/request.json" \
  "$SCHEMA_REGISTRY_URL/compatibility/subjects/transactions-value/versions" \
  > "$work_dir/response.json"
jq -e '.is_compatible == true and (has("error_code") | not)' \
  "$work_dir/response.json"
```

A compatible response:

```json
{
  "is_compatible": true
}
```

An incompatible response:

```json
{
  "is_compatible": false
}
```

The CI job must parse the response and explicitly fail when `is_compatible` is false. An HTTP success status alone does not establish compatibility.

The example uses the /versions compatibility endpoint so the effective subject policy determines whether latest or all prior versions are tested. Verify that the effective policy is the required BACKWARD_TRANSITIVE or FULL_TRANSITIVE, not NONE or an unintended override. Bootstrap new subjects separately; HTTP errors, malformed responses or a false/missing boolean must fail CI. Include schemaType and references when testing Protobuf, JSON Schema or referenced Avro schemas. [Schema Registry compatibility API](https://docs.confluent.io/platform/current/schema-registry/develop/api.html).

### 7.5 Runtime data contract validation

CI/CD checks alone cannot prevent every unexpected change.

Database administrators may apply emergency changes, third-party providers may modify APIs, and producers may send structurally valid but semantically incorrect values.

I would enforce runtime validation at different pipeline stages.

| Validation stage | Responsibility                            |
| ---------------- | ----------------------------------------- |
| Producer         | Validate before publishing                |
| Ingestion        | Check writer schema and basic structure   |
| Raw layer        | Preserve original data and metadata       |
| Transformation   | Validate types and business rules         |
| Curated layer    | Validate canonical schema and integrity   |
| Publication      | Validate reconciliation and consumer SLAs |

Frameworks such as Great Expectations can validate column presence, schema definitions, allowed data types, uniqueness and other quality requirements, with validation results retained for monitoring.

Other implementation options include dbt model contracts and tests, Soda, Deequ and custom Spark-based validation frameworks.

### 7.6 Schema validation using Python

A simplified validation engine could compare incoming metadata against an expected contract.

```python
def validate_schema(expected_schema, actual_schema):
    errors, warnings = [], []
    for column, expected_type in expected_schema.items():
        if column not in actual_schema:
            errors.append({"column": column, "error": "MISSING_COLUMN"})
        elif actual_schema[column] != expected_type:
            errors.append({
                "column": column, "error": "TYPE_MISMATCH",
                "expected": expected_type, "actual": actual_schema[column],
            })
    for column in actual_schema:
        if column not in expected_schema:
            warnings.append({"column": column, "warning": "UNEXPECTED_COLUMN"})
    return {"errors": errors, "warnings": warnings, "compatible": len(errors) == 0}
```

Example:

```python
expected = {
    "transaction_id": "bigint", "amount": "decimal(18,2)", "status": "string",
}
actual = {
    "transaction_id": "bigint", "amount": "string", "status": "string",
    "currency": "string",
}
result = validate_schema(expected, actual)
```

The validator identifies the changed amount type as an error and the newly added currency field as a warning. Its compatible flag means only that this strict top-level comparison has no errors; it never authorizes publication. Unexpected fields still require the separate sensitivity and evolution-policy gate.

This is a deliberately strict, simplified implementation. A production schema engine must recursively inspect nested fields, normalize equivalent data type names, evaluate allowed promotions, check constraints and integrate business and security policies.

### 7.7 Data contract versioning

I would use semantic versioning.

| Version change | Meaning                 | Example                  |
| -------------- | ----------------------- | ------------------------ |
| 1.0.0 → 1.0.1  | Non-breaking correction | Documentation correction |
| 1.0.0 → 1.1.0  | Compatible extension    | Add optional column      |
| 1.0.0 → 2.0.0  | Breaking change         | Replace primary key      |

A major version introduces a new contract that may require separate topics, tables, views or APIs.

For example:

[data-warehouse-diagram:warehouse-schema-drift-major-version]

Creating new topics for every compatible minor change would introduce unnecessary operational complexity. Minor changes can generally use the same topic with versioned schemas.

## 8. How would you implement this in a real production data engineering platform?

Consider the following technology stack:

- PostgreSQL, MySQL and Oracle as source databases.
- Debezium and Kafka Connect for CDC.
- Kafka and Schema Registry for event transport and schema governance.
- Spark on AWS EMR for transformations.
- S3 and Apache Iceberg for data lakehouse storage.
- Airflow for orchestration.
- Trino or Redshift for analytical consumption.
- Splunk, CloudWatch and Slack for monitoring and incident management.

[data-warehouse-diagram:warehouse-schema-drift-platform]

### 8.1 Metadata-driven ingestion framework

I would maintain a centralized configuration table.

| Source table     | Contract version | Evolution policy    | Criticality |
| ---------------- | ---------------- | ------------------- | ----------- |
| customers        | 2.1              | Controlled additive | High        |
| transactions     | 3.0              | Strict              | Critical    |
| product_catalog  | 1.4              | Controlled additive | Medium      |
| application_logs | 1.0              | Flexible            | Low         |
| loan_balances    | 2.0              | Strict              | Critical    |

A single reusable processing framework could use this metadata to determine how different datasets should react to schema changes.

For example, application logs can tolerate more flexible schema evolution than financial transaction records.

### 8.2 Airflow orchestration

A simplified Airflow workflow would look like:

[data-warehouse-diagram:warehouse-schema-drift-orchestration]

For streaming pipelines, the same decisions should be enforced within the streaming application or its schema-management service rather than waiting for the next scheduled Airflow run.

### 8.3 Schema change audit table

Every detected schema change should be auditable.

```sql
CREATE TABLE schema_change_audit (
    change_id          VARCHAR(100),
    source_system      VARCHAR(100),
    table_name         VARCHAR(200),
    old_schema_version INTEGER,
    new_schema_version INTEGER,
    change_type        VARCHAR(100),
    column_name        VARCHAR(100),
    old_definition     VARCHAR(500),
    new_definition     VARCHAR(500),
    severity           VARCHAR(20),
    action_taken       VARCHAR(100),
    approval_status    VARCHAR(30),
    approved_by        VARCHAR(100),
    detected_at        TIMESTAMP,
    resolved_at        TIMESTAMP
);
```

This helps answer questions such as when a schema changed, which pipelines were affected, whether the change was automatically approved, how long recovery took and which datasets require reprocessing.

## 9. How would you handle an actual production incident?

### Scenario

A loan management system changes:

`outstanding_balance: DECIMAL(18,2)`

to:

`outstanding_balance: STRING`

without informing the data engineering team.

The pipeline processes 10 million CDC events per day, and 15 downstream reports depend on this field.

### Step 1: Detect the incident

The schema validation engine detects an incompatible type change.

An alert should contain the source system, affected table, previous and new types, first affected CDC position, impacted consumers and incident severity.

For a critical financial field, I would immediately classify the change as high severity.

### Step 2: Contain the impact

I would stop publishing affected curated datasets, preserve incoming raw events where possible, quarantine incompatible records and prevent downstream refreshes from consuming partially updated financial data.

Unrelated pipelines should continue processing.

### Step 3: Protect downstream dashboards

I would retain the last known good snapshot and clearly mark affected reports as stale.

[data-warehouse-diagram:warehouse-schema-drift-freshness]

For time-sensitive risk or regulatory decisions, stale reports may be unacceptable. In such cases, I would disable affected decision-making workflows until trusted data becomes available.

### Step 4: Perform impact analysis

Using data lineage and dependency metadata, identify affected downstream assets.

Data lineage can be maintained through tools such as OpenLineage, DataHub, Apache Atlas or OpenMetadata.

[data-warehouse-diagram:warehouse-schema-drift-lineage]

### Step 5: Coordinate with the upstream team

I would determine why the change was introduced, whether it was intentional, whether the old schema can be restored and whether business semantics have changed.

For example, perhaps the upstream application now supports monetary values formatted with currency symbols.

The solution may require either reverting the upstream modification or implementing a new approved parsing and currency-handling contract.

### Step 6: Implement and test the fix

Deploy the fix in a non-production environment.

Validate historical records, new schema records, NULL values, malformed strings, extreme decimal values, CDC updates, delete events and duplicate delivery scenarios.

I would also run downstream consumer tests and compare key financial aggregates against the source.

[data-warehouse-diagram:warehouse-schema-drift-fix-tests]

### Step 7: Replay affected data

Determine the earliest affected source position and replay from durable raw storage or Kafka.

For example:

[data-warehouse-diagram:warehouse-schema-drift-offset-range]

Actual affected event counts must be determined from the retained records because Kafka offsets are not always contiguous.

Recovery must preserve CDC ordering requirements and prevent older events from overwriting newer target states.

### Step 8: Validate and resume publication

Before reopening production dashboards, I would verify record completeness, duplicate counts, primary-key integrity, source-to-target financial reconciliation, CDC lag and downstream report correctness.

I would also verify that all quarantine entries have either been successfully recovered or explicitly accounted for.

Finally, I would document the root cause and introduce preventative data contract checks.

[data-warehouse-diagram:warehouse-schema-drift-resume]

## 10. Monitoring and alerting strategy

I would maintain a centralized schema evolution and data quality dashboard.

| Metric                              | Purpose                         |
| ----------------------------------- | ------------------------------- |
| Schema changes detected             | Track upstream evolution        |
| Breaking schema changes             | Identify compatibility risk     |
| Unapproved schema versions          | Detect governance violations    |
| Unknown schema IDs                  | Detect unsupported events       |
| Deserialization failures            | Identify serialization problems |
| Quarantine record count             | Measure failed data volume      |
| Quarantine error percentage         | Detect systemic failures        |
| Oldest unresolved quarantine record | Track recovery backlog          |
| CDC lag                             | Measure ingestion delays        |
| Last trusted publication time       | Monitor consumer freshness      |
| Mean time to detect                 | Measure detection effectiveness |
| Mean time to recover                | Measure operational resilience  |

### Example monitoring trend

[data-warehouse-diagram:warehouse-schema-drift-monitoring]

I would alert immediately on breaking schema changes, regardless of whether a record-processing failure has already occurred.

For lower-severity additive changes, notifications can be aggregated to avoid alert fatigue.

## 11. Design trade-offs

| Strategy                      | Advantages                         | Disadvantages                         |
| ----------------------------- | ---------------------------------- | ------------------------------------- |
| Strict schema enforcement     | Strong correctness guarantees      | More pipeline interruptions           |
| Automatic schema evolution    | Lower operational overhead         | Risk of uncontrolled changes          |
| Schema-on-read                | Flexible ingestion                 | Failures may surface late             |
| Schema-on-write               | Strong consistency                 | Requires upfront validation           |
| Record quarantine             | Preserves problematic records      | May produce incomplete datasets       |
| Fail entire batch             | Protects completeness              | Increases processing delays           |
| Canonical data model          | Strong downstream isolation        | Additional transformation complexity  |
| Versioned interfaces          | Safe consumer migrations           | Temporary duplication and maintenance |
| Full-transitive compatibility | Strong serialization guarantees    | Restricts schema evolution options    |
| Data contracts                | Prevents many production incidents | Requires cross-team governance        |

I would use different levels of strictness for different layers.

| Data layer                     | Schema policy                                        |
| ------------------------------ | ---------------------------------------------------- |
| Bronze/raw                     | Flexible capture with metadata and security controls |
| Silver/validated               | Controlled schema evolution and explicit contracts   |
| Gold/business                  | Strict business definitions and stable interfaces    |
| Financial/regulatory reporting | Strict validation and mandatory reconciliation       |

The architecture should be flexible at the ingestion boundary but increasingly strict as data approaches business consumption.

[data-warehouse-diagram:warehouse-schema-drift-layer-policy]

The thresholds, migration periods and incident metrics used throughout this answer are illustrative. In a real implementation, I would determine them from business criticality, regulatory obligations, source capabilities, consumer requirements and recovery SLAs.

## 12. Common mistakes to avoid

1. Automatically enabling schema merging for every production table.
2. Using `SELECT *` in critical ETL pipelines.
3. Inferring that a dropped column and a new column represent a rename.
4. Silently converting incompatible values to NULL.
5. Committing Kafka offsets before durable processing or quarantine.
6. Automatically exposing newly introduced sensitive fields.
7. Replaying old CDC events without source sequence validation.
8. Validating field types but ignoring business semantics.
9. Stopping the entire platform for an isolated table-level failure.
10. Allowing dashboards to display incomplete data without freshness warnings.
11. Treating schema registry compatibility as proof of business compatibility.
12. Deleting old schemas before historical data and replay requirements have expired.
13. Introducing arbitrary default values to satisfy validation.
14. Allowing automatic DDL changes from multiple concurrent processing jobs without coordination.

[data-warehouse-diagram:warehouse-schema-drift-prevention]

## 13. Final interview-ready answer

If an upstream source changes its schema without informing my team, my first priority would be to prevent silent data corruption while preserving incoming data for recovery.

I would implement automatic schema detection using database metadata comparison, schema fingerprints, CDC schema notifications and schema registries. Every incoming schema would be compared against a version-controlled, approved data contract.

I would classify schema changes into compatible, conditionally compatible and breaking changes. Additive nullable columns and approved lossless type promotions could be automatically accommodated, while required-column removal, incompatible type changes, primary-key modifications and business semantic changes would block affected publication.

I would quarantine incompatible records along with their original payloads, schema versions, source offsets and validation errors. Raw ingestion would continue wherever technically safe, allowing us to recover affected records without unnecessary data loss.

To protect downstream consumers, I would introduce a canonical data model, explicit column mappings, versioned schemas, backward-compatible views and controlled expand-and-contract migrations. Consumers should depend on stable data interfaces rather than directly on upstream physical schemas.

Finally, I would establish data contracts defining schema, business semantics, quality guarantees, ownership, security requirements and freshness SLAs. These contracts would be enforced through CI/CD compatibility checks and runtime data validation.

After remediation, I would replay affected records idempotently, preserve CDC ordering, perform source-to-target reconciliation and resume downstream publication only after correctness has been verified.

**The fundamental principle is that a pipeline should never report success merely because it processed records successfully. It should report success only when the data remains structurally valid, semantically correct, complete and trustworthy for its intended consumers.**
