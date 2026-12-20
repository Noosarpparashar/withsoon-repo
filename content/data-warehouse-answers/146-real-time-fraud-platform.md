# Design a real-time fraud detection and analytics platform.

A real-time fraud detection and analytics platform must identify potentially fraudulent transactions within milliseconds, while simultaneously maintaining historical data for fraud investigation, regulatory reporting, feature engineering, and machine learning model training.

Unlike a traditional data warehouse, where data is primarily processed for analytical consumption, a fraud detection platform requires two complementary processing paths:

- **Real-time processing:** Detect suspicious transactions before authorization or immediately after an event occurs.
- **Historical analytical processing:** Analyze fraud patterns, investigate suspicious activity, evaluate models, generate historical features, and train improved machine learning models.

The fundamental design principle is to **separate the low-latency transaction decision path from the high-throughput analytical path**, while ensuring that both use consistent data and feature definitions.

Schemas, workload figures and results below are illustrative design examples, not a deployed or benchmarked fraud platform. Adapt dialects, identity scopes, version ordering, money representation and security to the selected systems. No authorization, live warehouse or model deployment operations were executed.

## 1. Gather functional and non-functional requirements

Before selecting technologies, I would understand the transaction volume, acceptable decision latency, fraud types, business impact, and historical reporting requirements.

### 1.1. Functional requirements

| Requirement             | Description                                                                  |
| ----------------------- | ---------------------------------------------------------------------------- |
| Transaction ingestion   | Capture payment, transfer, withdrawal, and other financial events            |
| Real-time fraud scoring | Calculate fraud risk before or shortly after transaction authorization       |
| Rule engine             | Evaluate configurable business and risk policies                             |
| Machine learning        | Generate transaction-level fraud probability                                 |
| Feature engineering     | Maintain transaction, customer, merchant, and device-level features          |
| Fraud investigation     | Allow analysts to investigate suspicious activity                            |
| Fraud labeling          | Capture confirmed fraud, legitimate transactions, and investigation outcomes |
| Historical analytics    | Analyze fraud trends and financial losses                                    |
| Model training          | Generate reliable historical training datasets                               |
| Model monitoring        | Detect model degradation, feature drift, and operational issues              |
| Auditing                | Reproduce and explain historical fraud decisions                             |

### 1.2. Non-functional requirements

Assume we are designing a large financial transaction platform with the following illustrative requirements.

[data-warehouse-diagram:dw-fraud-requirements]

Chosen requirements: **one hundred million transactions/day**, **twenty thousand/second peak**, **decision P99 at most one hundred ms**, **99.99% decision-service availability**, **one-to-five-minute warehouse freshness**, and **seven-year illustrative historical retention**. Define the measurement population, error/fallback policy and calendar for each SLO; the figures do not establish measured capacity.

Actual latency, availability, and retention requirements would depend on the payment network, fraud exposure, jurisdiction, and applicable data protection policies.

A particularly important requirement is that a warehouse outage should not prevent the transaction authorization service from making fraud decisions.

## 2. High-level system architecture

I would design the platform using event-driven architecture, stateful stream processing, an online feature store, an offline feature store, a fraud decision service, and a centralized analytical warehouse.

[data-warehouse-diagram:dw-fraud-architecture]

### Technology selection

| Component              | Possible technologies                    | Responsibility                          |
| ---------------------- | ---------------------------------------- | --------------------------------------- |
| Event ingestion        | Kafka, Amazon MSK, Kinesis               | Durable transaction events              |
| CDC                    | Debezium, AWS DMS                        | Capture operational database changes    |
| Stream processing      | Apache Flink, Spark Structured Streaming | Real-time feature engineering           |
| Online feature store   | Redis, DynamoDB, Cassandra               | Low-latency feature retrieval           |
| Fraud decision service | Java, Go, Python service                 | Rules and model inference               |
| Data lake              | S3, Apache Iceberg, Parquet              | Historical event storage                |
| Data warehouse         | Redshift, Snowflake, BigQuery            | Fraud analytics and reporting           |
| Offline feature store  | Feast with warehouse or lake storage     | Historical feature retrieval            |
| Model training         | Spark, XGBoost, LightGBM, SageMaker      | Fraud model development                 |
| Model registry         | MLflow, SageMaker Model Registry         | Model version management                |
| Orchestration          | Apache Airflow                           | Batch processing and training workflows |
| Monitoring             | Prometheus, Grafana, Splunk              | Operational and model monitoring        |

I would use synchronous scoring for authorization decisions and asynchronous streaming for feature computation, behavioral monitoring, and historical ingestion.

## 3. How would you ingest transaction events?

### 3.1. Identify all relevant event sources

Fraud detection should not depend exclusively on financial transactions. A transaction may appear legitimate in isolation but suspicious when combined with historical behavioral or contextual information.

| Event source               | Example events                                   |
| -------------------------- | ------------------------------------------------ |
| Payment gateway            | Payment initiated, authorized, declined, settled |
| Banking system             | Withdrawals, deposits, fund transfers            |
| Mobile application         | Login, device registration, session activity     |
| Authentication system      | Failed login, password reset, MFA verification   |
| Customer management system | Address change, profile update                   |
| Merchant platform          | Merchant registration, transaction activity      |
| Dispute management system  | Chargeback, customer dispute                     |
| Fraud investigation system | Case opened, fraud confirmed, case resolved      |
| External risk providers    | Risk indicators and verification results         |

I would integrate application-generated events for real-time detection and CDC for capturing changes in operational databases.

### 3.2. Design Kafka topics

Instead of publishing all events into a single topic, I would separate them according to business domain and processing requirements.

| Kafka topic                 | Partition key  |
| --------------------------- | -------------- |
| `transaction.events`        | Account ID     |
| `transaction.authorization` | Transaction ID |
| `customer.activity`         | Customer ID    |
| `device.activity`           | Device ID      |
| `merchant.activity`         | Merchant ID    |
| `fraud.decisions`           | Transaction ID |
| `fraud.labels`              | Transaction ID |
| `fraud.feature.updates`     | Entity ID      |
| `fraud.alerts`              | Alert ID       |
| `fraud.dead-letter`         | Event ID       |

Partitioning by account ID allows events for an individual account to maintain Kafka partition-level ordering.

However, fraud features may also require aggregations by merchant, device, or customer. Flink can repartition the transaction stream independently for these calculations.

Kafka ordering does not automatically guarantee business-event ordering across different producers or topics. Source sequence numbers and event timestamps are still necessary.

[data-warehouse-diagram:dw-fraud-ingest]

### 3.3. Define a standardized event schema

A transaction event could look like this:

```json
{
  "event_id": "EVT100001",
  "transaction_id": "TXN987654",
  "event_type": "TRANSACTION_INITIATED",
  "customer_id": "C101",
  "account_id": "A501",
  "merchant_id": "M200",
  "device_id": "D301",
  "amount": "25000.00",
  "currency": "INR",
  "transaction_type": "CARD_PAYMENT",
  "channel": "MOBILE",
  "event_time": "2026-12-13T09:30:00Z",
  "source_sequence": 10521,
  "ingestion_time": "2026-12-13T09:30:00.050Z",
  "schema_version": 1
}
```

Important design considerations:

- `event_id` uniquely identifies an event and supports deduplication.
- `transaction_id` identifies a business transaction across its lifecycle.
- `event_time` represents when the business event occurred.
- `ingestion_time` measures ingestion delays.
- `source_sequence` helps resolve ordering and conflicting updates.
- `schema_version` supports controlled schema evolution.

I would use Avro or Protobuf with a schema registry for production events, rather than relying exclusively on unvalidated JSON.

The revised JSON uses decimal strings for currency amounts/averages, rather than implying binary floating-point ledger values. Parse them using validated decimal schemas or explicit minor-unit integers. The shown DECIMAL(...,2) examples assume two-decimal INR amounts; multi-currency support needs the appropriate currency exponent/precision and documented FX/reporting-currency versions. Scope event and entity identities by source/tenant where required.

### 3.4. Prevent transaction event loss

A common architectural problem occurs when the application performs two independent operations:

```text
1. Insert transaction into operational database.
2. Publish transaction event to Kafka.
```

If the database operation succeeds but Kafka publication fails, the transaction exists in the banking system but is missing from the fraud analytics platform.

I would use the **transactional outbox pattern** wherever the operational database is the authoritative source.

Both the transaction record and the outbox event are committed atomically. Debezium subsequently captures the outbox record and publishes it to Kafka.

[data-warehouse-diagram:dw-fraud-outbox]

For Kafka reliability, I would configure:

```properties
acks=all
enable.idempotence=true
```

And at the topic level:

```properties
replication.factor=3
min.insync.replicas=2
```

Use these Kafka values as selected durability settings, not a complete cluster configuration: replication factor is a topic-creation/admin choice, with three healthy replicas and at least two required ISR for all-ack writes. Idempotent production handles supported retry duplication; end-to-end source-event and external-sink replay protection remain necessary. [Producer durability and idempotence](https://kafka.apache.org/41/configuration/producer-configs/).

The synchronous authorization request would not wait for Debezium to publish an event.

### 3.5. Estimate ingestion capacity

Assume:

| Parameter                       | Value       |
| ------------------------------- | ----------- |
| Daily transactions              | 100 million |
| Average event size              | 1 KB        |
| Average transactions per second | 1,157       |
| Peak transactions per second    | 20,000      |
| Daily transaction data          | 100 GB      |
| Peak ingestion throughput       | 20 MB/s     |
| Kafka retention                 | 7 days      |
| Replication factor              | 3           |

Estimated Kafka storage for this transaction stream:

**One hundred decimal GB/day × seven days × three replicas = 2.1 decimal TB, before other factors.**

This excludes authentication events, device events, feature updates, decisions, Kafka overhead, and compression.

Using decimal **one KB = one thousand bytes**, one hundred million/day averages **1,157.41 transactions/second**, so the stated peak is **17.28× average**. The **10.5-TB** figure assumes all streams combined are **five times** the original volume. If extra streams alone add five times the original, the combined factor is six and the same model gives **12.6 TB**. Neither model includes compression, log/index overhead, recovery headroom or actual cross-zone transfer costs.

I would determine the final partition count and broker configuration through load testing, considering throughput, partition skew, consumer parallelism, replication traffic, recovery time, and disk utilization.

[data-warehouse-diagram:dw-fraud-capacity]

## 4. Where would you perform real-time fraud detection?

This is one of the most important architectural decisions.

**I would not perform transaction authorization-time fraud detection inside the analytical warehouse.**

A warehouse is excellent for scanning historical data and performing complex analytical queries, but it is generally unsuitable as a critical dependency for predictable millisecond-level authorization decisions.

Instead, I would implement three complementary detection layers.

### 4.1. Synchronous fraud decision service

The payment service calls a dedicated fraud decision API before completing authorization.

[data-warehouse-diagram:dw-fraud-scoring]

Authorization request → validate the stable attempt identity → retrieve permitted online context → evaluate versioned rules and model → apply policy → durably record the attempt result → return approve/challenge/decline. The asynchronous historical branch is independent.

A response might contain:

```json
{
  "transaction_id": "TXN987654",
  "decision_id": "DEC50001",
  "fraud_score": 0.87,
  "decision": "CHALLENGE",
  "model_version": "fraud_model_v12",
  "policy_version": "risk_policy_v8",
  "feature_set_version": "features_v5",
  "decision_latency_ms": 42
}
```

A challenge might involve additional authentication. Manual review may be appropriate for products that support delayed authorization.

Persist the actual decision and consumed feature evidence with an idempotency key for the authorization attempt before acknowledging it according to the chosen durability contract. A transport retry of that same attempt should retrieve its committed result, rather than silently rescore with newer features; a genuinely new attempt requires its own identity. Distinguish final, challenge, shadow and diagnostic decisions. Request deadlines, retry budgets and durable audit handling are part of the latency/failure design.

### 4.2. Stateful stream processing

Apache Flink continuously processes transaction and behavioral events to maintain historical context.

Examples of derived features:

| Entity                 | Feature                               |
| ---------------------- | ------------------------------------- |
| Customer               | Recent transaction activity           |
| Customer               | Historical average transaction amount |
| Account                | Recent authorization outcomes         |
| Device                 | Number of associated accounts         |
| Merchant               | Historical confirmed fraud rate       |
| Merchant               | Transaction amount distribution       |
| Beneficiary            | Historical transfer activity          |
| Customer-device pair   | Historical association                |
| Customer-merchant pair | Previous transaction relationship     |

Flink would maintain keyed state, calculate rolling aggregations, and publish feature updates to the online and offline feature stores.

I would also use streaming for asynchronous alerts, suspicious relationship detection, and identifying patterns across multiple transactions.

### 4.3. Offline warehouse-based detection

Some fraud patterns require scanning substantial historical data, joining multiple domains, or analyzing relationships across a large portfolio.

The warehouse is suitable for:

- Historical fraud trend analysis.
- Merchant and customer risk segmentation.
- Complex behavioral investigations.
- Retrospective identification of suspicious transactions.
- Rule and model evaluation.
- Financial loss estimation.
- Graph-based relationship analysis, potentially with a dedicated graph engine.

This layer can generate additional alerts, but it should not be part of the synchronous authorization path.

### 4.4. Compare different processing engines

| Capability                 | Flink                             | Spark Structured Streaming               | Data warehouse        |
| -------------------------- | --------------------------------- | ---------------------------------------- | --------------------- |
| Primary processing model   | Continuous event processing       | Typically micro-batch                    | Analytical SQL        |
| Stateful processing        | Strong                            | Strong                                   | Primarily table-based |
| Low-latency features       | Excellent fit                     | Suitable for less strict latency targets | Generally unsuitable  |
| Large historical backfills | Possible                          | Excellent fit                            | Excellent fit         |
| Complex historical joins   | Supported, with state constraints | Excellent fit                            | Excellent fit         |
| Authorization-time scoring | Usually separate API              | Usually separate API                     | Not recommended       |

My preferred combination would be Flink for continuous features, Spark for historical transformations and backfills, and a dedicated fraud API for authorization.

### 4.5. Establish a latency budget

For an illustrative 100 ms end-to-end p99 decision target:

[data-warehouse-diagram:dw-fraud-latency]

Chosen allocations: **ten validation + twenty-five retrieval + ten rules + twenty inference + fifteen persistence/response + twenty network/variability = one hundred ms**. The sum is a budget, not proof that component P99 values add to an end-to-end P99 guarantee.

These are engineering budget allocations, not measured component latencies. Actual end-to-end percentiles must be validated under realistic load.

### 4.6. Handle concurrent transactions and stale features

Suppose multiple transactions for the same account arrive nearly simultaneously.

If the fraud service reads the same historical feature values for all of them, its decisions may not reflect the other in-flight transactions.

For critical in-flight attempt state, coordinate an atomic reservation or suitable account serialization. Reservation and release/expiry must themselves deduplicate retries and reconcile abandoned attempts; blindly incrementing a counter again is unsafe. Async stream features cannot alone guarantee visibility of concurrent authorizations before the next decision.

Other features can remain asynchronously updated through Flink.

Every feature should have a freshness timestamp. If a critical feature becomes stale or unavailable, the system should execute a predefined fallback policy rather than silently treating the missing feature as zero.

## 5. What data would you store in the warehouse?

I would implement a dimensional model with multiple fact tables because transactions, decisions, alerts, investigation cases, and fraud labels have different business grains.

### 5.1. Data warehouse model

Simplified fact constellation. The production model also includes investigation cases, feature history, and financial loss events.

[data-warehouse-diagram:dw-fraud-warehouse]

### 5.2. Define the grain of every fact table

| Fact table                 | Grain                                                               | Purpose                   |
| -------------------------- | ------------------------------------------------------------------- | ------------------------- |
| `fact_transaction`         | One business transaction                                            | Transaction analytics     |
| `fact_transaction_event`   | One transaction lifecycle event                                     | Historical lifecycle      |
| `fact_fraud_decision`      | One scoring or decision attempt                                     | Model and rule evaluation |
| `fact_fraud_alert`         | One generated alert                                                 | Alert analytics           |
| `fact_fraud_case`          | One investigation case                                              | Investigation management  |
| `fact_case_event`          | One investigation lifecycle event                                   | Case history              |
| `fact_fraud_label`         | One transaction label revision                                      | Ground truth              |
| `fact_fraud_loss_event`    | One loss or recovery posting                                        | Financial impact          |
| `fact_feature_history`     | One entity-feature-set version per effective timestamp and revision | Historical features       |
| `fact_daily_fraud_metrics` | One day per reporting dimension combination                         | Dashboard optimization    |

### 5.3. Transaction fact table

```sql
CREATE TABLE fact_transaction (
    transaction_id       VARCHAR(100) PRIMARY KEY,
    customer_key         BIGINT,
    account_key          BIGINT,
    merchant_key         BIGINT,
    device_key           BIGINT,
    transaction_ts       TIMESTAMP,
    transaction_date     DATE,
    amount               DECIMAL(18, 2),
    currency_code        VARCHAR(3),
    reporting_amount     DECIMAL(18, 2),
    transaction_type     VARCHAR(50),
    transaction_status   VARCHAR(30),
    channel              VARCHAR(30),
    source_system        VARCHAR(50),
    ingestion_ts         TIMESTAMP
);
```

Example:

| Transaction | Customer | Amount  | Status   |
| ----------- | -------- | ------- | -------- |
| T101        | C101     | ₹25,000 | Settled  |
| T102        | C102     | ₹12,000 | Declined |
| T103        | C101     | ₹8,000  | Settled  |
| T104        | C103     | ₹45,000 | Settled  |

The transaction fact represents the current consolidated business state. Historical status changes remain available in `fact_transaction_event`.

### 5.4. Fraud decision fact table

```sql
CREATE TABLE fact_fraud_decision (
    decision_id          VARCHAR(100) PRIMARY KEY,
    transaction_id       VARCHAR(100),
    decision_ts          TIMESTAMP,
    fraud_score          DECIMAL(10, 8),
    decision             VARCHAR(30),
    model_version        VARCHAR(50),
    policy_version       VARCHAR(50),
    feature_set_version  VARCHAR(50),
    feature_vector_id    VARCHAR(100),
    decision_latency_ms  INTEGER,
    fallback_used        BOOLEAN,
    is_final_decision    BOOLEAN
);
```

Example:

| Decision | Transaction | Score | Action    | Model |
| -------- | ----------- | ----- | --------- | ----- |
| D101     | T101        | 0.87  | Challenge | v12   |
| D102     | T101        | 0.35  | Approve   | v12   |
| D103     | T102        | 0.97  | Decline   | v12   |
| D104     | T103        | 0.08  | Approve   | v12   |

One transaction may have multiple decisions because of retries, additional authentication, rescoring, or model comparisons.

Therefore, directly joining transaction and decision facts can multiply transaction amounts. For transaction-level reporting, I would select the applicable final decision or aggregate the decision fact to transaction grain first.

### 5.5. Fraud investigation model

Fraud cases and transactions may have a many-to-many relationship.

One investigation could cover several related transactions, while a single transaction might be referenced by multiple investigations.

I would introduce a bridge table:

```sql
CREATE TABLE bridge_case_transaction (
    case_id              VARCHAR(100),
    transaction_id       VARCHAR(100),
    relationship_type    VARCHAR(30),
    linked_at            TIMESTAMP,
    PRIMARY KEY (case_id, transaction_id)
);
```

The case lifecycle would be maintained separately:

[data-warehouse-diagram:dw-fraud-case]

Resolution outcomes such as confirmed fraud, legitimate activity, or inconclusive evidence should be maintained independently of the case workflow status.

### 5.6. Dimension tables

I would maintain conformed dimensions across all fraud facts.

| Dimension        | Attributes                                       |
| ---------------- | ------------------------------------------------ |
| `dim_customer`   | Customer segment, onboarding date, risk category |
| `dim_account`    | Account type, account status, product            |
| `dim_merchant`   | Merchant category, industry, geography           |
| `dim_device`     | Device category, operating system                |
| `dim_date`       | Day, week, month, quarter                        |
| `dim_geography`  | Country, region, city                            |
| `dim_model`      | Model version, training period, deployment date  |
| `dim_rule`       | Rule version, category, activation date          |
| `dim_fraud_type` | Fraud classification and hierarchy               |

For historical customer or merchant risk classifications, I would use SCD Type 2.

For example:

| Customer key | Customer ID | Risk category | Valid from | Valid to |
| ------------ | ----------- | ------------- | ---------- | -------- |
| 1001         | C101        | Low           | Jan 1      | Apr 1    |
| 2051         | C101        | Medium        | Apr 1      | Sep 1    |
| 3102         | C101        | High          | Sep 1      | Current  |

A transaction occurring in February should reference the risk classification that was valid in February, not the current classification.

For model training, I would additionally check when the classification became available to the decision system.

These are logical DDL examples, not complete physical schemas. Validate and enforce identities in ingestion/writes where warehouse primary keys are informational. Add tenant/source and authorization-attempt scope as needed; define the allowed final decision per reporting purpose and preserve multiple legitimate attempts. Case bridges can multiply measures, so aggregate or use explicit attribution rather than summing repeated transaction amounts.

## 6. How would you maintain historical fraud features?

Fraud features are derived attributes that represent customer behavior, transaction history, merchant activity, device relationships, and other risk-related information.

A feature store provides a standardized mechanism for computing, storing, retrieving, versioning, and serving these features.

### 6.1. Identify different categories of fraud features

| Category                  | Example features                                    |
| ------------------------- | --------------------------------------------------- |
| Transaction features      | Amount, currency, channel, transaction type         |
| Behavioral features       | Historical spending patterns, transaction frequency |
| Customer features         | Account age, historical risk classification         |
| Merchant features         | Historical dispute rate, transaction volume         |
| Device features           | Device age, historical account associations         |
| Geographic features       | Historical transaction geography                    |
| Relationship features     | Customer-merchant and account-device relationships  |
| Historical fraud features | Previously confirmed fraud and dispute outcomes     |
| Authentication features   | Authentication history and verification outcomes    |

Features can be classified by the frequency at which they change.

| Feature type    | Example                             | Computation               |
| --------------- | ----------------------------------- | ------------------------- |
| Request-time    | Current transaction amount          | Fraud decision API        |
| Streaming       | Recent account activity             | Flink                     |
| Batch           | Historical monthly spending profile | Spark or warehouse SQL    |
| Slowly changing | Customer risk classification        | CDC or batch              |
| Graph-derived   | Historical entity relationships     | Graph processing pipeline |

### 6.2. Implement an online and offline feature store

[data-warehouse-diagram:dw-fraud-stores]

Online serving keeps the current permitted entity/feature versions with freshness controls; offline storage retains timestamped historical groups for batch retrieval, investigation and training. These have different access, lifecycle and consistency requirements.

The online feature store is optimized for serving the latest feature values. The offline feature store retains historical values needed for model training and investigation.

Feast provides online/offline interfaces and event-time historical retrieval with TTL controls. Do not assume the framework automatically enforces this design's separate available-at constraint for every backend or correction policy; validate the actual retrieval implementation. [Feast point-in-time joins](https://docs.feast.dev/getting-started/concepts/point-in-time-joins), [online store](https://docs.feast.dev/getting-started/components/online-store).

### 6.3. Online feature representation

An online feature record might look like:

```json
{
  "entity_id": "C101",
  "feature_set": "customer_behavior_v3",
  "features": {
    "historical_avg_amount": "4500.00",
    "recent_transaction_count": 6,
    "account_age_days": 750,
    "historical_merchant_count": 42
  },
  "feature_event_time": "2026-12-13T09:29:58Z",
  "available_at": "2026-12-13T09:29:59Z",
  "feature_version": 1051
}
```

The fraud service retrieves these values without scanning historical transactions.

The online store should support conditional updates so that replayed or delayed feature updates do not overwrite newer feature versions.

### 6.4. Offline feature history

I would maintain append-only historical feature versions.

```sql
CREATE TABLE customer_feature_history (
    customer_id              VARCHAR(100),
    feature_event_ts         TIMESTAMP,
    feature_available_ts     TIMESTAMP,
    feature_version          BIGINT,
    feature_set_version      VARCHAR(50),
    recent_transaction_count INTEGER,
    historical_avg_amount    DECIMAL(18, 2),
    historical_merchant_count INTEGER,
    account_age_days         INTEGER
);
```

Example:

| Customer | Feature effective time | Available time | Transaction count | Average amount |
| -------- | ---------------------- | -------------- | ----------------- | -------------- |
| C101     | 10:00                  | 10:00:01       | 2                 | ₹3,000         |
| C101     | 10:05                  | 10:05:01       | 4                 | ₹4,500         |
| C101     | 10:10                  | 10:10:01       | 7                 | ₹5,200         |
| C101     | 10:15                  | 10:15:01       | 10                | ₹6,800         |

If a transaction was scored at 10:08, the feature values effective and available at 10:05 are the appropriate historical values.

Using the 10:10 or 10:15 feature values would introduce information that was not known when the fraud decision was made.

This is called **data leakage**, and preventing it is essential for reliable model evaluation.

### 6.5. Implement point-in-time correct feature retrieval

[data-warehouse-diagram:dw-fraud-point-in-time]

The training query must identify the most recent feature value that satisfies both conditions:

**Feature event time ≤ decision time.**

**Feature availability time ≤ decision time.**

The second condition is particularly important when historical features are backfilled or corrected after the original transaction.

Example SQL:

```sql
WITH ranked_features AS (
    SELECT
        d.decision_id,
        d.transaction_id,
        d.decision_ts,
        f.feature_event_ts,
        f.feature_available_ts,
        f.feature_version,
        f.recent_transaction_count,
        f.historical_avg_amount,
        ROW_NUMBER() OVER (
            PARTITION BY d.decision_id
            ORDER BY
                f.feature_event_ts DESC NULLS LAST,
                f.feature_available_ts DESC NULLS LAST,
                f.feature_version DESC NULLS LAST
        ) AS rn
    FROM fact_fraud_decision d
    JOIN fact_transaction t
        ON d.transaction_id = t.transaction_id
    JOIN dim_customer c
        ON t.customer_key = c.customer_key
    LEFT JOIN customer_feature_history f
        ON c.customer_id = f.customer_id
        AND f.feature_event_ts <= d.decision_ts
        AND f.feature_available_ts <= d.decision_ts
        AND f.feature_set_version = d.feature_set_version
    WHERE d.is_final_decision = TRUE
)
SELECT *
FROM ranked_features
WHERE rn = 1;
```

The revised SQL matches f.feature_set_version to the version recorded on the decision instead of hardcoding v3, and returns feature availability/version for inspection. This assumes a directly comparable feature-set namespace; a multi-group registry needs an explicit decision-set-to-group-version mapping. Validate unique decision/entity/dimension joins, feature revision identities, TTLs and version conflicts. Current consolidated transaction attributes must not supply future-derived decision context; use captured decision entities and actual vectors when exact replay is required.

A feature based on prior transactions must not accidentally include the current transaction unless its definition explicitly requires that.

### 6.6. Maintain both event time and availability time

[data-warehouse-diagram:dw-fraud-bitemporal]

Consider a transaction event that occurred at 09:00 but arrived at 11:00.

Another transaction was scored at 10:00.

Although the delayed event occurred before the 10:00 transaction, the fraud system did not know about it when the 10:00 decision was made.

| Timestamp | Meaning                            |
| --------- | ---------------------------------- |
| 09:00     | Original event occurred            |
| 10:00     | Fraud decision was made            |
| 11:00     | Original event arrived             |
| 11:01     | Corrected feature became available |

I would exclude the corrected feature from any training dataset intended to reproduce the information available at 10:00.

This is effectively a **bitemporal feature model**:

- Business time: When the underlying information was valid.
- System availability time: When the information became known to the platform.

Use feature_available_ts to mean when the decision system could actually access that revision, not merely when a later warehouse backfill wrote it. Event-time TTL joins alone do not prove bitemporal correctness; retain explicit availability metadata and verify the backend query. [Feast historical retrieval scope](https://docs.feast.dev/getting-started/concepts/point-in-time-joins).

### 6.7. Store actual feature vectors used during scoring

Historical feature reconstruction is useful, but it may not exactly reproduce what the production model consumed.

Reasons include stale online data, feature retrieval failures, default values, concurrent transactions, and feature version changes.

For important fraud decisions, I would store the actual feature vector or a durable reference to it.

```text
decision_id
transaction_id
model_version
feature_set_version
feature_vector_id
feature_values
feature_freshness
missing_feature_indicators
fallback_indicators
prediction_score
decision_timestamp
```

This enables exact model input auditing and helps diagnose training-serving skew.

For a regulated financial platform, I would retain sufficient decision evidence to reproduce consequential historical decisions, subject to applicable retention and privacy requirements.

### 6.8. Control feature storage growth

Assume:

- 100 million transactions per day.
- 200 features per scored transaction.
- 8 bytes per numeric feature on average.

Uncompressed numeric feature-vector storage:

**One hundred million × two hundred × eight bytes = 160 decimal GB/day.**

[data-warehouse-diagram:dw-fraud-storage]

At one scored vector per transaction: **one hundred million × two hundred × eight = 160 billion bytes / 160 decimal GB per day**. Using 365 days, events are **36.5 TB/year**, numeric vectors **58.4**, combined **94.9 TB/year** before compression/metadata. Multiple decision attempts, replicas and duplicated lake/warehouse copies add to this baseline.

Actual storage would depend on compression, sparse values, metadata, feature types, and the number of scoring attempts.

To control cost, I would store feature groups in compressed columnar formats, maintain frequently accessed history in the warehouse, archive older vectors in object storage, and avoid duplicating unchanged feature groups unnecessarily.

I would prefer typed, wide tables organized by feature group over an entity-attribute-value model containing one row per individual feature. The latter can create extremely large row counts and expensive feature reconstruction.

## 7. How would you handle late-arriving fraud labels?

This is one of the biggest challenges in fraud detection systems.

Unlike many supervised learning problems, the correct outcome of a transaction is frequently unknown at the time it occurs.

A fraudulent transaction may be identified days, weeks, or even months later.

### 7.1. Understand the delayed labeling problem

[data-warehouse-diagram:dw-fraud-labels]

Consider this transaction lifecycle:

1. **January 1 — Transaction occurs**

   A payment of ₹25,000 is approved. The actual fraud status is unknown.
2. **January 10 — Customer disputes the transaction**

   The transaction is suspected to be fraudulent.
3. **January 15 — Investigation begins**

   The fraud analyst reviews the transaction and related evidence.
4. **January 20 — Fraud is confirmed**

   The transaction receives a confirmed positive label.
5. **February 5 — Partial recovery**

   Financial loss changes, but the confirmed fraud label remains unchanged.

If the model was trained on January 5 and the transaction was automatically classified as legitimate because no dispute existed, the model would receive an incorrect negative training label.

### 7.2. Design an append-only fraud label table

```sql
CREATE TABLE fact_fraud_label (
    label_event_id       VARCHAR(100) PRIMARY KEY,
    transaction_id       VARCHAR(100),
    label_status         VARCHAR(30),
    fraud_type           VARCHAR(50),
    label_source         VARCHAR(50),
    label_effective_ts   TIMESTAMP,
    label_available_ts   TIMESTAMP,
    label_version        INTEGER,
    investigation_id     VARCHAR(100),
    supersedes_label_id  VARCHAR(100)
);
```

Possible statuses:

| Label                  | Meaning                                                         |
| ---------------------- | --------------------------------------------------------------- |
| `UNKNOWN`              | Insufficient information                                        |
| `SUSPECTED_FRAUD`      | Suspicious but not confirmed                                    |
| `CONFIRMED_FRAUD`      | Fraud verified                                                  |
| `CONFIRMED_LEGITIMATE` | Investigation verified legitimate activity                      |
| `MATURED_NON_FRAUD`    | Observation period completed without a qualifying fraud outcome |
| `INCONCLUSIVE`         | Investigation unable to determine the outcome                   |

`MATURED_NON_FRAUD` is an operationally inferred negative label, not proof that fraud never occurred.

### 7.3. Maintain label history rather than overwriting

| Transaction | Version | Label                | Available date |
| ----------- | ------- | -------------------- | -------------- |
| T101        | 1       | Unknown              | Jan 1          |
| T101        | 2       | Suspected fraud      | Jan 10         |
| T101        | 3       | Confirmed fraud      | Jan 20         |
| T101        | 4       | Confirmed legitimate | Feb 12         |

The final revision could occur if an investigation outcome was subsequently corrected.

I would retain every revision and maintain a derived current-label table or view for operational reporting.

This enables two different questions:

**Historical knowledge:** What did we believe about this transaction on January 25?

**Current knowledge:** What is our latest assessment of this transaction?

The answers may differ, and both are valid for their respective reporting purposes.

### 7.4. Introduce a label maturity window

[data-warehouse-diagram:dw-fraud-maturity]

A label maturity window defines the minimum observation period before an unlabeled transaction can be treated as a negative training example.

Illustrative assumption:

```text
Label maturity window = 60 days
```

If the training dataset is generated on June 1, transactions from the preceding 60 days may have incomplete fraud outcomes.

I would select the maturity window based on the empirical fraud confirmation delay distribution for each transaction type, payment channel, and product.

The important distinction is that a confirmed positive can become known earlier, but mixing recent confirmed positives with only mature negatives can introduce sampling bias. A consistent mature-cohort training dataset is a safer baseline.

### 7.5. Generate training labels as of a specified cutoff

Example PostgreSQL-style SQL:

```sql
WITH latest_labels AS (
    SELECT
        transaction_id,
        label_status,
        ROW_NUMBER() OVER (
            PARTITION BY transaction_id
            ORDER BY
                label_version DESC,
                label_available_ts DESC,
                label_event_id DESC
        ) AS rn
    FROM fact_fraud_label
    WHERE label_available_ts <=
          TIMESTAMP '2026-06-01 00:00:00'
      AND label_effective_ts <= TIMESTAMP '2026-06-01 00:00:00'
)
SELECT
    t.transaction_id,
    t.transaction_ts,
    CASE
        WHEN l.label_status = 'CONFIRMED_FRAUD'
            THEN 1
        WHEN l.label_status IN (
            'CONFIRMED_LEGITIMATE',
            'MATURED_NON_FRAUD'
        )
            THEN 0
        ELSE NULL
    END AS fraud_label
FROM fact_transaction t
LEFT JOIN latest_labels l
    ON t.transaction_id = l.transaction_id
    AND l.rn = 1
WHERE t.transaction_ts <=
      TIMESTAMP '2026-06-01 00:00:00'
      - INTERVAL '60 days';
```

The revised label queries first restrict knowledge/effective time to the chosen cutoff, then rank by an authoritative monotonic label_version, availability time and stable event identity. This prevents a late-delivered older revision from replacing a newer label. Normalize competing label sources through an authority policy and reject conflicting equal versions; delivery time alone is not truth. A separate maturity pipeline creates MATURED_NON_FRAUD only after the observation window, outcome-feed completeness and unresolved-case checks. UNKNOWN/INCONCLUSIVE remain NULL, not zero.

Declined transactions should not automatically be marked legitimate simply because they never produced a chargeback.

### 7.6. Handle label corrections and backfills

When a late label arrives, I would:

1. Capture the new label event in Kafka.
2. Append the revision to the historical label table.
3. Update the current-label projection.
4. Identify affected historical transaction cohorts.
5. Recalculate impacted fraud aggregates.
6. Generate a new version of affected training datasets.
7. Trigger model evaluation or retraining according to the retraining policy.

Publish corrections as explicit versions with the new label cutoff and provenance; preserve the original reproducible view. The registry example below is aligned to training_2026_06_v1 for the June-first cutoff. Revisions that include later-known outcomes must record a later knowledge cutoff rather than masquerading as the original dataset.

For example, dataset version `training_2026_06_v1` might contain the labels available on June 1. A revised `training_2026_06_v2` could include subsequently confirmed outcomes.

The data snapshot, label cutoff, feature version, maturity policy, and generation time must be recorded for every dataset.

### 7.7. Distinguish delayed labels from delayed transaction events

These are two different problems.

| Late transaction event                         | Late fraud label                                |
| ---------------------------------------------- | ----------------------------------------------- |
| Changes historical behavioral information      | Changes the known transaction outcome           |
| May affect rolling feature calculations        | Affects training and evaluation labels          |
| Requires event-time processing and corrections | Requires label versioning and maturity policies |
| May arrive seconds or hours late               | May arrive weeks or months late                 |

For delayed transaction events, Flink uses event-time processing and watermarks to track progress through event timestamps. Events arriving beyond configured lateness boundaries require explicit correction or backfill handling.

I would not maintain a streaming join with months of unbounded state simply to wait for fraud labels. Instead, I would join labels with historical transactions in durable analytical storage.

## 8. How would you support both real-time detection and offline model training?

I would implement a unified feature architecture with two separate execution paths.

The objective is to prevent **training-serving skew**, which occurs when the features used during model training differ from those supplied during production inference.

### 8.1. Unified feature architecture

[data-warehouse-diagram:dw-fraud-unified]

Streaming-generated feature history should also be written into the offline store, allowing historical retrieval of the feature values produced by the real-time pipeline.

### 8.2. Maintain a centralized feature registry

Every feature should have a formal definition.

For example:

```yaml
feature_name: customer_avg_transaction_amount
feature_version: 3
entity: customer_id
data_type: decimal
source: transaction_events
aggregation: average
window: 30_days
timestamp_column: event_time
exclude_current_transaction: true
default_value: null
owner: fraud_data_platform
```

The registry would additionally define the accepted transaction statuses, currency normalization logic, freshness requirements, null handling, historical availability semantics, and sensitivity classification.

Without centralized definitions, different teams may implement apparently identical features with different business logic.

For example:

| Training implementation          | Production implementation        |
| -------------------------------- | -------------------------------- |
| Includes declined transactions   | Excludes declined transactions   |
| Uses event time                  | Uses processing time             |
| Treats missing values as zero    | Treats missing values as null    |
| Uses local calendar days         | Uses UTC-based rolling periods   |
| Includes the current transaction | Excludes the current transaction |

Even when the feature names are identical, the model may behave very differently in production.

Where Spark and Flink require separate implementations, I would use shared specifications, deterministic test datasets, and feature parity tests.

### 8.3. Generate offline training datasets

The offline training pipeline would execute the following workflow:

[data-warehouse-diagram:dw-fraud-training]

Select eligible historical transactions → retrieve decision-time-eligible features → join mature outcomes under a recorded label cutoff → validate quality/leakage → chronological splits → train/evaluate candidates → release gate → registry → shadow and controlled rollout. Failed release criteria return to reviewed feature/model work.

The resulting dataset might look like this:

| Transaction | Amount  | Historical average | Account age | Label |
| ----------- | ------- | ------------------ | ----------- | ----- |
| T101        | ₹25,000 | ₹4,500             | 750 days    | 1     |
| T102        | ₹12,000 | ₹10,000            | 400 days    | 0     |
| T103        | ₹8,000  | ₹7,500             | 1,200 days  | 0     |
| T104        | ₹45,000 | ₹9,000             | 20 days     | 1     |

Each row must contain only features that would have been available at the original prediction time.

The target label, however, may become available after the transaction because it represents the outcome being predicted.

### 8.4. Handle highly imbalanced training data

Fraud is generally a minority class.

Assume an illustrative dataset with:

**Illustrative training population: one hundred million transactions.**

Legitimate transactions

**99,800,000**

Fraudulent transactions

**200,000**

Fraud prevalence: 0.2%

At **200,000 / one hundred million = 0.2%** prevalence, always predicting legitimate yields **99.8% accuracy and zero recall**. Keep operational action populations, mature-label populations and sampled training populations distinct; correcting sampling/calibration does not make immature labels reliable.

Therefore, accuracy is not a suitable primary evaluation metric.

I would consider class weighting, cost-sensitive learning, controlled negative sampling, and appropriate probability calibration. Validation and test datasets should preserve realistic fraud prevalence.

For structured transactional data, I would initially evaluate logistic regression, XGBoost, and LightGBM before introducing more complex neural network or graph-based models.

### 8.5. Split training and testing chronologically

Random splitting can produce unrealistic results because fraud behavior evolves over time.

I would use time-based splits, with label maturity verified for each evaluation cohort.

Illustrative completed historical periods. Evaluation occurs only after the required label observation periods.

[data-warehouse-diagram:dw-fraud-splits]

Hyperparameter tuning is performed on the validation dataset. The test dataset remains untouched until final evaluation.

I would also check for duplicated transactions, linked investigations crossing dataset boundaries, and future-derived entity attributes that could contaminate the results.

### 8.6. Evaluate fraud model performance

Consider one million transactions, of which 2,000 are actually fraudulent.

### Example confusion matrix

[data-warehouse-diagram:dw-fraud-confusion]

Chosen one-million-transaction cohort: **TP 1,600, FP 3,000, FN four hundred, TN 995,000**. Precision **34.78%**, recall **eighty percent**, false-positive rate **0.3006%**, F1 **48.48%**. These counts imply **4,600 flagged**, **two thousand actual fraud**, and **998,000 actual legitimate** transactions.

Important metrics include:

**Precision**

**Precision = TP / (TP + FP).**

Of all transactions flagged as fraud, how many were actually fraudulent?

**Recall**

**Recall = TP / (TP + FN).**

Of all known fraudulent transactions, how many were detected?

**False positive rate**

**False-positive rate = FP / (FP + TN).**

Of all legitimate transactions, how many were incorrectly flagged?

I would also monitor PR-AUC, ROC-AUC, probability calibration, amount-weighted fraud recall, customer friction, approval rates, investigation workload, and estimated financial impact.

### 8.7. Optimize for business cost, not just model accuracy

Fraud detection involves balancing multiple costs.

### Illustrative decision-cost model

[data-warehouse-diagram:dw-fraud-cost]

Explicit implied assumptions consistent with the displayed totals: **four hundred missed fraud × five thousand rupees = twenty lakh**; **three thousand false positives × one hundred rupees = three lakh**; combined **twenty-three lakh**. These are chosen unit-cost assumptions inferred from the endpoints, not recovered slider values or measured losses.

This is a simplified cost model. In production, I would account for loss recoveries, investigation costs, additional authentication costs, customer abandonment, lost revenue, and liability allocation.

A model with slightly lower recall but significantly fewer false positives may produce better overall business outcomes.

### 8.8. Handle selective labeling bias

An important challenge is that the fraud decision itself influences which outcomes are observable.

For example, an approved transaction can subsequently produce a dispute or confirmed fraud outcome. A declined transaction typically cannot produce the same settlement-based outcome.

Therefore, a declined transaction without a dispute cannot automatically be considered legitimate.

Similarly, transactions selected for manual investigation may receive more accurate labels than transactions that were never investigated.

I would address this through carefully designed investigation sampling, additional verified outcome sources, separate analysis of approval and decline cohorts, and statistically appropriate evaluation methods.

This is necessary to avoid creating a feedback loop in which the next model learns primarily from the previous model's decisions rather than independently verified outcomes.

### 8.9. Deploy models using a model registry

The model registry should store:

| Attribute                | Example                      |
| ------------------------ | ---------------------------- |
| Model name               | `transaction_fraud_model`    |
| Model version            | `v12`                        |
| Algorithm                | XGBoost                      |
| Training dataset version | `training_2026_06_v1`        |
| Feature set version      | `features_v5`                |
| Label cutoff             | 2026-06-01                   |
| Model artifact           | Versioned object storage URI |
| Code version             | Git commit hash              |
| Evaluation results       | Precision, recall, PR-AUC    |
| Approval status          | Approved                     |
| Deployment status        | Production                   |

I would use the following deployment strategy:

**Shadow deployment:** Run the new model alongside the existing production model without allowing the new model to influence transaction decisions.

**Champion-challenger evaluation:** Compare the current production model with the candidate using comparable transaction cohorts and verified outcomes.

**Controlled rollout:** Gradually introduce the new model through approved deployment policies.

**Rollback:** Restore the previous model, compatible feature definitions, and decision policy if the new deployment causes unacceptable behavior.

## 9. How would you support fraud analytics and historical reporting?

The data warehouse should provide a centralized source of truth for fraud-related KPIs.

### 9.1. Define important fraud metrics

| Metric                     | Calculation                                                           |
| -------------------------- | --------------------------------------------------------------------- |
| Fraud transaction rate     | Confirmed fraudulent transactions / eligible transactions             |
| Fraud amount rate          | Confirmed fraudulent amount / eligible transaction amount             |
| Detection rate             | Confirmed fraud correctly detected / confirmed fraud                  |
| False positive rate        | Legitimate transactions incorrectly flagged / legitimate transactions |
| Approval rate              | Approved authorization attempts / eligible authorization attempts     |
| Investigation rate         | Transactions investigated / eligible transactions                     |
| Recovery rate              | Recovered fraud loss / gross fraud loss                               |
| Net fraud loss             | Gross recognized fraud loss − recognized recoveries                   |
| Average investigation time | Resolution time − case creation time                                  |
| Chargeback rate            | Chargebacks / eligible transactions, using a defined cohort           |

Every metric must specify its population, grain, date basis, currency basis, label cutoff, and treatment of incomplete outcomes.

### 9.2. Calculate fraud rate without double-counting

Assume:

| Metric                            | Value      |
| --------------------------------- | ---------- |
| Settled transaction count         | 1,000,000  |
| Settled transaction amount        | ₹500 crore |
| Confirmed fraudulent transactions | 2,000      |
| Confirmed fraudulent amount       | ₹1.5 crore |
| Gross recognized fraud loss       | ₹1.2 crore |
| Recovered loss                    | ₹30 lakh   |

[data-warehouse-diagram:dw-fraud-metrics]

Chosen settled cohort: **two thousand / one million = 0.20% transaction fraud rate**; **1.5 / five hundred crore = 0.30% amount rate**; **thirty lakh / 1.2 crore = twenty-five percent recovery**; **1.2 crore − thirty lakh = ninety lakh net loss**. Fraudulent amount, recognized gross loss and recoveries are different measures.

Example SQL:

```sql
WITH latest_labels AS (
    SELECT
        transaction_id,
        label_status,
        ROW_NUMBER() OVER (
            PARTITION BY transaction_id
            ORDER BY
                label_version DESC,
                label_available_ts DESC,
                label_event_id DESC
        ) AS rn
    FROM fact_fraud_label
    WHERE label_available_ts <= :report_cutoff
      AND label_effective_ts <= :report_cutoff
)
SELECT
    t.transaction_date,
    COUNT(*) AS total_transactions,
    SUM(t.reporting_amount) AS total_amount,

    SUM(
        CASE
            WHEN l.label_status = 'CONFIRMED_FRAUD'
                THEN 1
            ELSE 0
        END
    ) AS fraud_transactions,

    SUM(
        CASE
            WHEN l.label_status = 'CONFIRMED_FRAUD'
                THEN t.reporting_amount
            ELSE 0
        END
    ) AS fraud_amount,

    100.0 * SUM(
        CASE
            WHEN l.label_status = 'CONFIRMED_FRAUD'
                THEN 1
            ELSE 0
        END
    ) / NULLIF(COUNT(*), 0) AS fraud_rate

FROM fact_transaction t
LEFT JOIN latest_labels l
    ON t.transaction_id = l.transaction_id
    AND l.rn = 1

WHERE t.transaction_status = 'SETTLED'
  AND t.transaction_ts <= :report_cutoff

GROUP BY t.transaction_date;
```

This query assumes a common reporting currency and that transaction status represents the intended reporting state. For true historical as-of reporting, the current transaction fact must be replaced by an as-of lifecycle projection.

Recent cohorts with immature labels should be marked provisional.

### 9.3. Support multiple reporting date perspectives

A fraudulent transaction might occur in January, be confirmed in February, and have its financial loss recognized in March.

| Reporting perspective           | Reporting month |
| ------------------------------- | --------------- |
| Transaction occurrence date     | January         |
| Fraud confirmation date         | February        |
| Financial loss recognition date | March           |

I would support all three.

Transaction-date reporting helps evaluate the risk of historical transaction cohorts.

Confirmation-date reporting helps measure fraud investigation outcomes.

Loss-recognition-date reporting helps finance reconcile operational fraud losses with accounting records.

Combining these date perspectives without distinguishing them creates misleading fraud metrics.

### 9.4. Build historical fraud snapshots

I would maintain a daily fraud aggregate table with an explicit snapshot date and transaction cohort date.

```text
fact_daily_fraud_metrics
-----------------------------
snapshot_date
transaction_cohort_date
merchant_category
transaction_channel
customer_segment
model_version
transaction_count
transaction_amount
confirmed_fraud_count
confirmed_fraud_amount
unresolved_label_count
gross_fraud_loss
recovered_amount
net_fraud_loss
```

Example:

| Snapshot date | Transaction cohort | Confirmed fraud count |
| ------------- | ------------------ | --------------------- |
| Feb 1         | January            | 100                   |
| Feb 15        | January            | 145                   |
| Mar 1         | January            | 190                   |
| Apr 1         | January            | 200                   |

[data-warehouse-diagram:dw-fraud-cohorts]

For a fixed January population, the supplied snapshots show **one hundred, 145, 190 and two hundred confirmed fraud cases** at February first, February fifteenth, March first and April first. The counts mature over knowledge time while the transaction cohort stays fixed.

The January transaction population remains fixed, while its known fraud count increases as delayed labels arrive.

This enables reporting based on both original published knowledge and the latest revised outcomes.

## 10. How would you guarantee data reliability and consistency?

### 10.1. Implement exactly-once business outcomes

Consider a failure scenario:

```text
Flink processes transaction T101.
Flink updates an external feature store.
Flink fails before completing its checkpoint.
Flink restarts and reprocesses T101.
```

If the external store simply increments a counter again, the same transaction affects the feature twice.

Flink restores managed state and source progress through configured checkpoints/replay. External feature stores and notifications require sink-specific transactional or idempotent coordination; checkpointing alone does not roll back a committed external increment. [Flink state and checkpoint semantics](https://nightlies.apache.org/flink/flink-docs-stable/docs/concepts/stateful-stream-processing/).

I would implement the following controls:

| Layer                | Reliability mechanism                          |
| -------------------- | ---------------------------------------------- |
| Producer             | Idempotent producer and stable event IDs       |
| Operational database | Transactional outbox                           |
| Kafka                | Replication and durable acknowledgements       |
| Flink                | Checkpoints and recoverable keyed state        |
| Feature store        | Versioned, conditional, idempotent writes      |
| Data lake            | Atomic table commits and event deduplication   |
| Warehouse            | Deduplicated staging and deterministic MERGE   |
| Decision API         | Idempotency key per authorization attempt      |
| Alerts               | Unique alert ID and notification deduplication |

Where appropriate, publish absolute feature values with a replay-stable per-entity revision and fenced writer/generation identity. Conditional writes must reject older/conflicting generations, including after restore, repartitioning or backfill. Wall-clock timestamps and incomparable offsets from several partitions do not automatically provide one total feature-version order. Independent absolute writes without fencing can still regress state.

This reduces the risk of replay-induced double counting.

[data-warehouse-diagram:dw-fraud-replay]

### 10.2. Handle late and out-of-order events

Flink would calculate event-time features using timestamps and appropriately configured watermarks.

I would distinguish between events that can be incorporated into currently maintained state and events that require historical correction.

Late historical corrections should update offline feature history and, where still relevant, the latest online feature state. They should not rewrite the recorded inputs of past fraud decisions.

### 10.3. Reconcile data across systems

I would periodically reconcile:

[data-warehouse-diagram:dw-fraud-reconciliation]

Reconciliation should validate unique transaction counts, event counts, financial amounts by currency, authorization-attempt coverage, missing decisions, orphan labels, and duplicate identifiers.

Fraud losses and recoveries should also reconcile against the applicable operational financial records and general ledger.

### 10.4. Handle historical backfills

If a feature definition changes or a historical data quality issue is discovered, I would recompute affected historical feature partitions using Spark or warehouse SQL.

The backfill should publish a new version of the offline feature dataset, validate the results, and only update the online feature store when the materialized result is appropriate for the current serving state.

Historical replay must be isolated from production alerting, customer notifications, and payment authorization to prevent unintended external actions.

## 11. How would you design high availability and disaster recovery?

Fraud detection is a business-critical service. A scoring service outage can affect both financial losses and customer experience.

### 11.1. Avoid single points of failure

[data-warehouse-diagram:dw-fraud-availability]

| Component            | Availability strategy                                |
| -------------------- | ---------------------------------------------------- |
| Fraud API            | Multiple instances across availability zones         |
| Kafka                | Replicated partitions across availability zones      |
| Flink                | High-availability job management and checkpoints     |
| Online feature store | Replication, automatic failover, sharding            |
| Model serving        | Multiple replicas and locally cached model artifacts |
| Data lake            | Durable object storage and versioned tables          |
| Warehouse            | Independent recovery and workload isolation          |
| Model registry       | Versioned, recoverable model artifacts               |

I would deploy the decision service and online feature store within the same region, close to the payment authorization service, to reduce network latency.

### 11.2. Define fallback policies

The platform needs an explicit, risk-approved behavior for every critical dependency failure.

| Failure                          | Possible response                                          |
| -------------------------------- | ---------------------------------------------------------- |
| ML inference unavailable         | Approved rules-only or fallback model                      |
| Online feature store unavailable | Cached features or restricted fallback policy              |
| Critical features stale          | Challenge, hold, or decline according to policy            |
| Kafka unavailable                | Durable event buffering and subsequent recovery where safe |
| Warehouse unavailable            | Continue authorization independently                       |
| New model failure                | Roll back to validated model                               |
| Stream processor unavailable     | Monitor feature freshness and activate fallback controls   |

Neither universal fail-open nor universal fail-closed behavior is appropriate for all transactions.

A fail-open approach increases fraud exposure, while a fail-closed approach can unnecessarily prevent legitimate transactions.

The fallback policy should depend on product requirements, financial exposure, legal obligations, and verified risk controls.

Every fallback decision must be recorded for auditing.

## 12. How would you monitor the production fraud platform?

I would divide monitoring into four categories.

### 12.1. Infrastructure and ingestion monitoring

| Component            | Important metrics                                     |
| -------------------- | ----------------------------------------------------- |
| Kafka                | Consumer lag, partition skew, broker health           |
| Flink                | Processing latency, backpressure, checkpoint duration |
| Online feature store | Read latency, availability, memory utilization        |
| Fraud API            | Requests per second, error rate, p95/p99 latency      |
| Warehouse            | Data freshness, query performance, loading failures   |

### 12.2. Feature monitoring

I would continuously monitor missing feature rates, freshness, feature distributions, unexpected values, online-offline feature mismatches, and feature computation delays.

A model service may be operationally healthy while producing unreliable predictions because its input features have become stale or corrupted.

### 12.3. Model monitoring

The model monitoring system should evaluate:

- Prediction distribution changes.
- Input feature drift.
- Changes in calibration.
- Precision, recall, and false-positive rates on mature cohorts.
- Performance by product, region, merchant segment, and other appropriate groups.
- Differences between champion and challenger models.
- Concept drift as verified fraud behavior changes.

Since labels arrive late, current model quality cannot always be calculated immediately. I would monitor unlabeled operational indicators in real time and calculate verified model performance after the relevant label maturity period.

### 12.4. Business monitoring

### Fraud operations dashboard

[data-warehouse-diagram:dw-fraud-monitoring]

Hypothetical daily snapshot: **one hundred million transactions**, **decision P99 seventy-two ms**, **feature-freshness P99 1.2 seconds**, **warehouse lag forty-eight seconds**; actions **96.5% approved, 2.5% additional verification, one percent declined**. Action percentages imply 96.5, 2.5 and one million only if exactly one classified final action exists per transaction. No weekly fraud-rate samples are supplied. These signals alone do not establish total platform health.

I would additionally monitor dispute volume, customer abandonment, investigation backlog, confirmed fraud losses, recoveries, and manual review capacity.

## 13. How would you implement security, governance and auditing?

Fraud platforms contain highly sensitive financial, behavioral, and customer information.

I would incorporate security and governance throughout the architecture rather than treating them as separate downstream activities.

| Security requirement      | Implementation                                         |
| ------------------------- | ------------------------------------------------------ |
| Financial data protection | Tokenization and minimization                          |
| Encryption at rest        | KMS-managed encryption keys                            |
| Encryption in transit     | TLS                                                    |
| Kafka security            | Authentication and topic ACLs                          |
| Warehouse security        | RBAC, row-level and column-level policies              |
| Sensitive attributes      | Masking and restricted access                          |
| Data lineage              | Centralized data catalog                               |
| Decision auditing         | Versioned decisions and feature evidence               |
| Model governance          | Approval workflows and model registry                  |
| Data retention            | Policy-driven lifecycle management                     |
| Tenant isolation          | Tenant-scoped identities, storage, and access policies |

Minimize/tokenize account data and keep prohibited sensitive authentication data out of general analytics, feature vectors and logs. Apply the relevant payment-security rules; PCI SSC explains post-authorization restrictions on card verification codes and other sensitive authentication data. Retention durations in this design are engineering assumptions, not universal compliance periods. [PCI SSC guidance](https://www.pcisecuritystandards.org/faqs/1319/).

I would also evaluate model behavior for unfair outcomes, maintain explainable decision reason codes, and ensure that consequential fraud decisions can be reviewed through authorized processes.

### Historical decision audit

[data-warehouse-diagram:dw-fraud-audit]

Suppose a customer questions why a transaction was declined six months ago.

The platform should be capable of retrieving:

```text
Original authorization attempt
Original transaction attributes
Feature values consumed during scoring
Feature freshness and missing values
Model version and prediction
Business rule versions
Decision policy version
Final action and reason codes
Subsequent investigation outcomes
```

The investigation team should not need to execute the latest model and assume it would reproduce the historical decision.

## 14. How would you optimize storage and compute costs?

I would use a tiered storage architecture.

| Storage layer            | Illustrative retention                     | Purpose                         |
| ------------------------ | ------------------------------------------ | ------------------------------- |
| Online feature store     | Feature-specific TTL                       | Real-time scoring               |
| Kafka                    | 3–7 days                                   | Streaming and short-term replay |
| Stream processor state   | Window-specific                            | Active feature computation      |
| Warehouse native storage | 6–12 months of frequently accessed details | Investigations and BI           |
| Iceberg data lake        | Multiple years                             | Historical events and features  |
| Archive storage          | Policy-defined                             | Long-term retention and audit   |

These durations are illustrative engineering choices, not mandatory regulatory retention periods.

Use each engine's physical design: lake/Iceberg date partitions, warehouse-supported partitioning or clustering, and Redshift distribution/sort design as appropriate. Redshift native tables do not have the same partition primitive as BigQuery or Iceberg. Compact small lake files, version aggregates and retain source/decision evidence under the actual access/retention contract.

For the online feature store, I would avoid retaining unnecessary feature groups indefinitely.

For model training, I would generate versioned datasets incrementally instead of scanning all historical transactions during every retraining cycle.

## 15. Example implementation using the AWS ecosystem

Given an AWS-oriented environment, I would implement the following architecture.

[data-warehouse-diagram:dw-fraud-aws]

| Layer                     | Technology                                             |
| ------------------------- | ------------------------------------------------------ |
| Transaction source        | Payment services, PostgreSQL, Aurora                   |
| CDC                       | Debezium on Kafka Connect                              |
| Event ingestion           | Amazon MSK                                             |
| Streaming features        | Apache Flink / Amazon Managed Service for Apache Flink |
| Online feature store      | Amazon ElastiCache or DynamoDB                         |
| Fraud decision API        | ECS or EKS                                             |
| Historical processing     | Spark on AWS EMR                                       |
| Historical data lake      | Amazon S3                                              |
| Open table format         | Apache Iceberg                                         |
| Metadata catalog          | AWS Glue Data Catalog                                  |
| Data warehouse            | Amazon Redshift                                        |
| Offline feature store     | Feast backed by historical storage                     |
| Model training            | SageMaker or Spark-based training                      |
| Model registry            | SageMaker Model Registry or MLflow                     |
| Orchestration             | Apache Airflow                                         |
| Interactive investigation | Trino and Redshift                                     |
| Monitoring                | CloudWatch, Prometheus, Grafana, Splunk                |
| Security                  | IAM, KMS, VPC, Lake Formation                          |

### Implementation phases

| Phase   | Deliverables                                            |
| ------- | ------------------------------------------------------- |
| Phase 1 | Transaction ingestion, data contracts, raw data lake    |
| Phase 2 | Transaction warehouse, decision logging, reconciliation |
| Phase 3 | Real-time feature computation and online feature store  |
| Phase 4 | Rules-based fraud decision service and alert management |
| Phase 5 | Historical feature store and label management           |
| Phase 6 | Offline ML training and model registry                  |
| Phase 7 | Shadow deployment and controlled model rollout          |
| Phase 8 | Advanced monitoring, retraining, DR and optimization    |

I would build the transaction, feature, and labeling foundations before investing heavily in sophisticated machine learning models. Poor historical data and unreliable labels cannot be compensated for simply by choosing a more complex algorithm.

## 16. Important architectural trade-offs

| Design decision                                       | Preferred approach                                   | Reason                                          |
| ----------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------- |
| Warehouse vs dedicated fraud API                      | Dedicated API                                        | Predictable decision latency                    |
| Batch vs streaming features                           | Hybrid                                               | Balance freshness and computational cost        |
| Flink vs Spark                                        | Flink for streaming, Spark for historical processing | Different processing requirements               |
| Online vs offline feature store                       | Both                                                 | Different serving and training access patterns  |
| Latest features vs historical features                | Maintain both                                        | Prevent leakage and support auditing            |
| Overwrite vs append fraud labels                      | Append history                                       | Preserve corrections and historical knowledge   |
| Random vs chronological training split                | Chronological                                        | More realistic future performance estimation    |
| Accuracy vs business cost                             | Business cost and risk metrics                       | Fraud is an imbalanced classification problem   |
| Current data vs point-in-time data                    | Point-in-time for training                           | Reproduce historical knowledge                  |
| Immediate retraining vs controlled retraining         | Controlled retraining                                | Avoid model degradation and incomplete labels   |
| Fail-open vs fail-closed                              | Risk-based fallback policy                           | Balance fraud exposure and service availability |
| Store everything in the warehouse vs hybrid lakehouse | Hybrid lakehouse                                     | Reduce long-term storage and processing costs   |

## 17. Common production mistakes to avoid

1. Querying the analytical warehouse during every transaction authorization.
2. Treating transactions without immediate fraud labels as legitimate.
3. Using current customer attributes to train models on historical transactions.
4. Performing point-in-time joins without checking feature availability timestamps.
5. Implementing different feature definitions in training and production.
6. Assuming Kafka or Flink alone guarantees end-to-end exactly-once outcomes.
7. Overwriting historical fraud labels and decisions.
8. Measuring model performance using accuracy alone.
9. Randomly splitting time-dependent transaction data.
10. Double-counting transaction amounts when joining multiple fraud fact tables.
11. Ignoring concurrent authorization attempts and stale online features.
12. Automatically treating declined transactions as negative training examples.
13. Retraining models without validating data quality and label maturity.
14. Replaying historical events into live authorization or notification systems.
15. Allowing a warehouse outage to interrupt transaction authorization.

## 18. Final interview-ready answer

If I were designing a real-time fraud detection and analytics platform, I would build an event-driven architecture using Kafka for transaction ingestion, Flink for stateful feature computation, and a dedicated fraud decision service for low-latency rules evaluation and machine learning inference.

I would maintain an online feature store using Redis or DynamoDB to serve current risk features without querying the warehouse during transaction authorization.

For historical analytics, I would store transactions, lifecycle events, fraud decisions, alerts, investigation cases, fraud labels, and financial loss events in an Iceberg-based data lake and a dimensional data warehouse.

Historical fraud features would be versioned and stored with both event timestamps and availability timestamps. This would allow point-in-time correct training dataset generation while preventing data leakage and training-serving skew.

Since fraud labels often arrive weeks or months after transactions occur, I would maintain append-only label history, maturity windows, historical reporting snapshots, and incremental correction pipelines.

For offline model training, I would use Spark or warehouse SQL to retrieve historical features and join them with mature fraud labels. Models would be evaluated using chronological datasets, precision, recall, false-positive rates, and financial impact before being deployed through a controlled model registry and release process.

Finally, I would ensure production reliability through idempotent processing, data reconciliation, feature freshness monitoring, high availability, model governance, security controls, and risk-based fallback mechanisms.

**The most important architectural principle is that real-time fraud detection, historical fraud analytics, and offline model training must operate independently while sharing consistent, versioned, point-in-time correct data.**
