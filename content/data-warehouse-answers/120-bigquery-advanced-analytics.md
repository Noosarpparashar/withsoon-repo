# What advanced analytical capabilities does BigQuery provide?

BigQuery is not just a serverless, distributed data warehouse designed for SQL-based analytical workloads. It also provides machine learning, predictive analytics, forecasting, anomaly detection, geospatial analytics, generative AI, embedding generation, semantic search, and vector similarity search.

Traditionally, organizations extracted data from their data warehouses and transferred it to separate machine learning platforms for training and inference. BigQuery reduces the need for this movement by allowing engineers and analysts to perform many advanced analytical operations directly using SQL.

## 1. Overview of BigQuery's advanced analytical capabilities

| Capability               | BigQuery functionality             | Example use case                  |
| ------------------------ | ---------------------------------- | --------------------------------- |
| Machine learning         | BigQuery ML                        | Customer churn prediction         |
| Classification           | Logistic regression, boosted trees | Fraud detection                   |
| Regression               | Linear regression, boosted trees   | Revenue prediction                |
| Forecasting              | ARIMA_PLUS, ARIMA_PLUS_XREG        | Demand forecasting                |
| Clustering               | K-means                            | Customer segmentation             |
| Recommendation           | Matrix factorization               | Product recommendations           |
| Anomaly detection        | `ML.DETECT_ANOMALIES`              | Unusual transactions              |
| Dimensionality reduction | PCA, autoencoders                  | Feature extraction                |
| Generative AI            | Remote models, AI functions        | Document summarization            |
| Embedding generation     | `AI.GENERATE_EMBEDDING`            | Representing documents as vectors |
| Vector search            | `VECTOR_SEARCH`                    | Semantic document retrieval       |
| Geospatial analytics     | `GEOGRAPHY`, GIS functions         | Delivery route analysis           |
| Text search              | `SEARCH`, search indexes           | Log and document lookup           |
| Explainable AI           | `ML.EXPLAIN_PREDICT`               | Understanding model predictions   |

These model families/functions support several analytical and AI workflows; availability, regional requirements, quotas and execution infrastructure vary by feature/model. The answer uses explicit teaching examples rather than claiming every operation is warehouse-local. [BigQuery AI capabilities](https://docs.cloud.google.com/bigquery/docs/ai-introduction).

[data-warehouse-diagram:bq-analytics-ecosystem]

## 2. What is BigQuery ML?

**BigQuery ML (BQML)** is a managed machine learning capability that allows users to create, train, evaluate, and execute machine learning models using GoogleSQL.

It eliminates the need to manually provision machine learning infrastructure for many commonly used ML algorithms.

### 2.1. Traditional machine learning vs BigQuery ML

[data-warehouse-diagram:bq-analytics-ml-workflow]

With BigQuery ML, the training dataset is generally produced directly from SQL queries against BigQuery tables. Model execution and infrastructure management are handled by Google Cloud, although the underlying training or inference service depends on the model type.

### 2.2. Supported machine learning models

| Model                        | Model type            | Business use case                   |
| ---------------------------- | --------------------- | ----------------------------------- |
| Linear regression            | Supervised            | Predict house prices                |
| Logistic regression          | Supervised            | Predict customer churn              |
| Boosted trees                | Supervised            | Predict loan defaults               |
| Random forest                | Supervised            | Transaction classification          |
| Deep neural networks         | Supervised            | Complex classification              |
| Wide and deep models         | Supervised            | Recommendations                     |
| K-means                      | Unsupervised          | Customer segmentation               |
| Principal component analysis | Unsupervised          | Dimensionality reduction            |
| Autoencoder                  | Unsupervised          | Anomaly detection                   |
| Matrix factorization         | Recommendation        | Personalized recommendations        |
| ARIMA_PLUS                   | Time series           | Sales forecasting                   |
| ARIMA_PLUS_XREG              | Time series           | Forecasting with external variables |
| Imported models              | Model inference       | Externally trained models           |
| Remote models                | External AI inference | LLMs and embeddings                 |

Preprocessing, tuning, explanations and evaluation behavior depend on the selected model. NO_SPLIT does not create a held-out evaluation set by itself; supply truly separate data for assessment. [Model creation options](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-create), [evaluation behavior](https://docs.cloud.google.com/bigquery/docs/evaluate-overview).

### 2.3. Important advantages

- Reduces manual data movement and duplication.
- Allows data engineers and analysts to use existing SQL skills.
- Provides managed training infrastructure.
- Integrates with existing data warehouse governance.
- Simplifies large-scale batch inference.
- Reduces the operational complexity of traditional ML pipelines.
- Allows predictions to be joined directly with business data.
- Supports integration with Vertex AI and other supported AI services.

However, BigQuery ML is not a complete replacement for every machine learning framework. It provides less flexibility than custom PyTorch, TensorFlow or specialized distributed training environments.

## 3. How can you train and evaluate models using SQL?

Consider a customer churn prediction system for a subscription-based business.

The objective is to predict whether a customer is likely to discontinue their subscription within the next 30 days.

### 3.1. Prepare the training dataset

Assume we have the following table:

```text
company.analytics.customer_features
```

| customer_id | tenure_months | monthly_spend | support_tickets | inactive_days | churned |
| ----------- | ------------- | ------------- | --------------- | ------------- | ------- |
| C101        | 24            | 2500          | 1               | 2             | 0       |
| C102        | 3             | 1200          | 5               | 25            | 1       |
| C103        | 18            | 3200          | 0               | 1             | 0       |
| C104        | 5             | 1800          | 7               | 20            | 1       |
| C105        | 12            | 2200          | 2               | 4             | 0       |

Here:

- **Features:** tenure, expenditure, support tickets and inactivity.
- **Label:** `churned`.
- **Prediction:** probability of future churn.

The production feature table should also contain a `feature_date`, representing the point in time at which the features were calculated.

The label must represent an outcome occurring after that date.

For example, for features calculated on September 1, the label might represent whether the customer churned during the following 30 days.

Prevent leakage using a fixed point-in-time feature cut and mature labels. The revised snippets assume feature_date DATE, label_end_date DATE and label_available_at TIMESTAMP in customer_features, with a reviewed thirty-day outcome contract; label availability must be no later than each fit/selection cutoff. Features themselves must contain only information available at the prediction cut, and monthly_spend must use one agreed reporting unit/preprocessing contract. The sample table is a small illustration, not training evidence.

[data-warehouse-diagram:bq-analytics-point-in-time]

### 3.2. Train the model using CREATE MODEL

```sql
CREATE OR REPLACE MODEL
  `company.ml.customer_churn_model_v1`
OPTIONS (
  MODEL_TYPE = 'LOGISTIC_REG',
  INPUT_LABEL_COLS = ['churned'],
  DATA_SPLIT_METHOD = 'NO_SPLIT',
  MAX_ITERATIONS = 50
) AS
SELECT
  tenure_months,
  monthly_spend,
  support_tickets,
  inactive_days,
  churned
FROM `company.analytics.customer_features`
WHERE feature_date >= DATE '2025-01-01'
  AND feature_date < DATE '2025-07-01'
  AND label_end_date <= DATE '2025-07-01'
  AND label_available_at <= TIMESTAMP '2025-07-01 00:00:00 UTC'
  AND churned IN (0, 1);
```

Precreate ml/analytics datasets in the compatible location. The revised logistic-regression input limits dates, binary labels and label maturity/availability before the July-1 fit cutoff. The label_end_date contract must be validated upstream; merely naming that column does not prove it describes the intended outcome window. CREATE OR REPLACE is a demonstration on an unpromoted version name, not an instruction to overwrite a live production model.

### What happens internally?

Conceptually, BigQuery performs the following operations:

1. Executes the SQL query to retrieve training data.
2. Identifies input features and the target variable.
3. Applies supported model-specific preprocessing.
4. Initializes the selected ML algorithm.
5. Allocates the appropriate managed training resources.
6. Iteratively optimizes the model parameters.
7. Stores the trained model as a BigQuery model resource.

Depending on the model and data types, automatic preprocessing can include numerical standardization, missing-value handling and categorical encoding.

[data-warehouse-diagram:bq-analytics-training]

### How does logistic regression work?

Logistic regression calculates the probability that an observation belongs to a particular class.

**Linear score z = intercept + sum of (learned coefficient × input feature).**

**Logistic probability = one / (one + exp(-z)).**

Where:

- `x_i` represents an input feature.
- `w_i` represents a learned model coefficient.
- `P(y=1)` represents the probability of churn.

### Logistic regression: probability of churn

[data-warehouse-diagram:bq-analytics-sigmoid]

The sigmoid maps a linear score to a model probability. A threshold turns that score into a decision; it is a business/validation choice, and probabilities require calibration checks.

### 3.3. How does BigQuery split training and evaluation data?

BigQuery ML supports different splitting strategies for applicable model types.

| Split method | Description                                 |
| ------------ | ------------------------------------------- |
| `AUTO_SPLIT` | BigQuery automatically determines the split |
| `RANDOM`     | Randomly divides observations               |
| `CUSTOM`     | Uses a user-defined split column            |
| `SEQ`        | Splits data according to an ordered column  |
| `NO_SPLIT`   | Uses all supplied observations for training |

For example:

```sql
OPTIONS (
  MODEL_TYPE = 'LOGISTIC_REG',
  INPUT_LABEL_COLS = ['churned'],
  DATA_SPLIT_METHOD = 'RANDOM',
  DATA_SPLIT_EVAL_FRACTION = 0.2
)
```

This requests an 80% training and 20% evaluation split.

However, random splitting may be inappropriate for temporal datasets such as fraud detection, churn prediction and financial forecasting.

A better production approach is to use chronological, non-overlapping datasets.

| Dataset    | Period          | Purpose                    |
| ---------- | --------------- | -------------------------- |
| Training   | January–June    | Learn model parameters     |
| Validation | July–August     | Select model and threshold |
| Test       | September       | Measure final performance  |
| Production | November onwards in this example | Generate predictions after the final label/acceptance checks |

The table describes candidate feature periods, not permission to use immature labels. Purge/gap boundaries and entity leakage need explicit treatment for the thirty-day outcome. Training labels must be available by July 1; July/August validation examples must be mature by the September-1 selection cutoff. Keep September final testing untouched until its labels mature (the example allows through November 1); production promotion follows that evidence, rather than claiming an October test outcome was known in advance.

[data-warehouse-diagram:bq-analytics-splits]

### 3.4. Evaluate the trained model

Define the referenced held-out validation view once on the fixed mature selection cut. This is a versioned teaching cut; a production promotion should retain immutable feature/label snapshots.

```sql
CREATE VIEW `company.analytics.validation_features` AS
SELECT tenure_months, monthly_spend, support_tickets, inactive_days, churned
FROM `company.analytics.customer_features`
WHERE feature_date >= DATE '2025-07-01'
  AND feature_date < DATE '2025-09-01'
  AND label_end_date <= DATE '2025-09-01'
  AND label_available_at <= TIMESTAMP '2025-09-01 00:00:00 UTC'
  AND churned IN (0, 1);
```

Use ML.EVALUATE on the supplied validation view:

```sql
SELECT * FROM ML.EVALUATE(
  MODEL `company.ml.customer_churn_model_v1`,
  (SELECT tenure_months, monthly_spend, support_tickets, inactive_days, churned
   FROM `company.analytics.validation_features`)
);
```

An illustrative result:

[data-warehouse-diagram:bq-analytics-evaluation]

The supplied illustrative metrics are accuracy 91%, precision 82%, recall 76%, F1 about 0.789, ROC-AUC 0.94 and log loss 0.24. They are not measured training results; 2PR/(P+R) for the displayed precision/recall is about 0.78886.

| Metric    | Interpretation                                                              |
| --------- | --------------------------------------------------------------------------- |
| Accuracy  | Percentage of all predictions that are correct                              |
| Precision | Percentage of predicted churners who actually churn                         |
| Recall    | Percentage of actual churners successfully identified                       |
| F1 score  | Harmonic mean of precision and recall                                       |
| ROC-AUC   | Ability to rank positive observations above negative ones across thresholds |
| Log loss  | Measures the quality of predicted probabilities                             |

Metric sets and evaluation cohorts differ by model; regression can expose error measures/R-squared while classifiers expose probability/decision metrics. [ML.EVALUATE reference](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-evaluate).

### Why is accuracy alone insufficient?

Suppose a bank has one million transactions:

- Legitimate transactions: 990,000
- Fraudulent transactions: 10,000

A model that predicts every transaction as legitimate achieves 99% accuracy but detects no fraud.

Therefore, fraud detection systems generally focus on precision, recall, PR-AUC, financial loss and false-positive costs rather than accuracy alone.

[data-warehouse-diagram:bq-analytics-imbalance]

### 3.5. Analyze the confusion matrix

```sql
SELECT *
FROM ML.CONFUSION_MATRIX(
  MODEL `company.ml.customer_churn_model_v1`,
  (
    SELECT
      tenure_months,
      monthly_spend,
      support_tickets,
      inactive_days,
      churned
    FROM `company.analytics.validation_features`
  )
);
```

### Example confusion matrix

[data-warehouse-diagram:bq-analytics-confusion]

This is separate from the preceding 91%-accuracy example. One **constructed teaching matrix** compatible with the supplied rounded 95% accuracy, 76.9% precision and 83.3% recall has TP fifty, FP fifteen, FN ten and TN 425 (five hundred observations). These counts illustrate the ratios; they were not supplied model observations.

In a churn prediction system:

- A false negative means failing to identify a customer who will leave.
- A false positive means unnecessarily targeting a customer with a retention campaign.

The classification threshold should be selected based on the relative business costs.

[data-warehouse-diagram:bq-analytics-threshold]

At the source's simulated fifty-percent threshold, precision/recall are both about 66.7% with four false positives and four missed positives. One compatible illustration has eight true positives; true negatives were not specified, so this alone does not determine accuracy. No unprovided threshold curve is invented.

Lower thresholds typically increase recall at the expense of more false positives.

### 3.6. Generate predictions using ML.PREDICT

Once the model has been trained and evaluated:

```sql
SELECT *
FROM ML.PREDICT(
  MODEL `company.ml.customer_churn_model_v1`,
  (
    SELECT
      customer_id,
      tenure_months,
      monthly_spend,
      support_tickets,
      inactive_days
    FROM `company.analytics.active_customers`
  )
);
```

Illustrative output:

| customer_id | predicted_churned | Churn probability |
| ----------- | ----------------- | ----------------- |
| C101        | 0                 | 0.08              |
| C102        | 1                 | 0.91              |
| C103        | 0                 | 0.03              |
| C104        | 1                 | 0.87              |
| C105        | 0                 | 0.14              |

For this zero/one label domain, the revised extraction compares the returned label through an explicit STRING cast to canonical value 1. Do not infer the prediction-output label type solely from the input type; confirm the trained model's actual output schema, label domain and threshold. [ML.PREDICT outputs](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-predict).

To extract the probability:

```sql
SELECT
  customer_id,
  predicted_churned,
  (
    SELECT prob
    FROM UNNEST(predicted_churned_probs)
    WHERE CAST(label AS STRING) = '1'
  ) AS churn_probability
FROM ML.PREDICT(
  MODEL `company.ml.customer_churn_model_v1`,
  (
    SELECT
      customer_id,
      tenure_months,
      monthly_spend,
      support_tickets,
      inactive_days
    FROM `company.analytics.active_customers`
  )
);
```

The resulting table can be consumed by dashboards, CRM applications or automated retention campaigns.

[data-warehouse-diagram:bq-analytics-predictions]

### 3.7. Model explainability

In production, knowing that a customer is likely to churn is often insufficient. Business teams also need to understand the factors behind the prediction.

For supported models, BigQuery provides:

| Function                | Purpose                                              |
| ----------------------- | ---------------------------------------------------- |
| `ML.WEIGHTS`            | Inspect learned coefficients for supported models    |
| `ML.FEATURE_IMPORTANCE` | Inspect feature importance for supported tree models |
| `ML.EXPLAIN_PREDICT`    | Explain individual predictions                       |
| `ML.GLOBAL_EXPLAIN`     | Analyze global feature contributions                 |
| `ML.TRAINING_INFO`      | Inspect training iterations and loss                 |
| `ML.ROC_CURVE`          | Evaluate classification thresholds                   |

For example:

```sql
SELECT *
FROM ML.EXPLAIN_PREDICT(
  MODEL `company.ml.customer_churn_model_v1`,
  (
    SELECT
      customer_id,
      tenure_months,
      monthly_spend,
      support_tickets,
      inactive_days
    FROM `company.analytics.active_customers`
  ),
  STRUCT(4 AS top_k_features)
);
```

An illustrative explanation for customer C102:

[data-warehouse-diagram:bq-analytics-explain]

The example C102 probability is 0.91. The supplied attribution chart has no numeric feature contributions, so the diagram explains positive/negative direction on the model's explanation scale without inventing values.

Feature attribution indicates the model's learned associations, not necessarily causation.

### 3.8. Hyperparameter tuning

BigQuery ML can automatically evaluate multiple hyperparameter configurations for supported model types.

```sql
CREATE OR REPLACE MODEL
  `company.ml.churn_boosted_tree_v1`
OPTIONS (
  MODEL_TYPE = 'BOOSTED_TREE_CLASSIFIER',
  INPUT_LABEL_COLS = ['churned'],
  DATA_SPLIT_METHOD = 'CUSTOM',
  DATA_SPLIT_COL = 'split_role',
  NUM_TRIALS = 20,
  MAX_PARALLEL_TRIALS = 4,
  MAX_TREE_DEPTH = HPARAM_CANDIDATES([3, 5, 8]),
  LEARN_RATE = HPARAM_RANGE(0.01, 0.3),
  HPARAM_TUNING_OBJECTIVES = ['ROC_AUC']
) AS
SELECT
  tenure_months,
  monthly_spend,
  support_tickets,
  inactive_days,
  churned,
  split_role
FROM `company.analytics.customer_features_tuning`
WHERE feature_date < DATE '2025-09-01'
  AND label_end_date <= DATE '2025-10-01'
  AND label_available_at <= TIMESTAMP '2025-10-01 00:00:00 UTC'
  AND split_role IN ('TRAIN', 'EVAL', 'TEST')
  AND churned IN (0, 1);
```

BigQuery can train multiple configurations and evaluate them against the specified tuning objective.

The results can be inspected using:

```sql
SELECT *
FROM ML.TRIAL_INFO(
  MODEL `company.ml.churn_boosted_tree_v1`
);
```

The revised tuning example uses a separately prepared customer_features_tuning table with STRING split_role values TRAIN/EVAL/TEST and the same feature/label fields. The reviewed split registry must impose disjoint chronological/label windows (and entity rules where needed), contain all required roles and use labels available by the fixed October-1 fit cutoff. This is independent of the logistic example: an October-1 fitted candidate must use a later untouched final holdout (for example October features with labels mature by December 1), not the earlier September backtest as if the model existed then. Internal TEST is not permission to tune against that final holdout. [Boosted-tree custom tuning splits](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-create-boosted-tree).

**Trade-off:** Hyperparameter tuning can improve model performance but increases training compute consumption and cost.

### 3.9. Production architecture for BigQuery ML

A production implementation should include:

- Versioned feature datasets and models.
- Point-in-time feature generation.
- Automated data quality checks.
- Model performance acceptance criteria.
- Scheduled retraining.
- Feature and prediction drift monitoring.
- Ground-truth label collection.
- Champion-challenger model comparison.
- Model rollback capabilities.
- Cost monitoring and workload isolation.

Avoid overwriting a production model immediately after retraining. Instead, create a new version, evaluate it, and promote it only after validation.

[data-warehouse-diagram:bq-analytics-mlops]

## 4. What are remote models in BigQuery?

A remote model is a BigQuery model resource that references a machine learning model or AI service hosted outside BigQuery's native model execution environment.

Instead of training and executing the entire model within BigQuery, BigQuery sends inference requests to the configured external service and makes the responses available through SQL.

Remote models can provide access to:

- Gemini large language models.
- Text and multimodal embedding models.
- Supported open-source models.
- Custom models deployed to Vertex AI endpoints.
- Cloud AI services for translation, document processing and other tasks.

Remote models reference a hosted service; SQL invocation does not eliminate endpoint IAM, quota, latency, cost or regional handling requirements. Model/service behavior varies by type. [Remote embedding generation](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-ai-generate-embedding).

### 4.1. Remote model architecture

[data-warehouse-diagram:bq-analytics-remote]

### 4.2. Implementation steps

**Step 1: Enable the required APIs.**

Enable BigQuery, BigQuery Connection and Vertex AI APIs in your Google Cloud project.

**Step 2: Create a Cloud resource connection.**

```bash
bq mk \
  --connection \
  --location=US \
  --project_id=company \
  --connection_type=CLOUD_RESOURCE \
  ai_connection
```

BigQuery creates a service account associated with this connection.

**Step 3: Configure IAM permissions.**

Grant the connection service account the permissions necessary to invoke the target model, typically including the Vertex AI User role:

```text
roles/aiplatform.user
```

The connection, dataset and model endpoint must satisfy the applicable location requirements.

**Step 4: Create a remote embedding model.**

```sql
CREATE OR REPLACE MODEL
  `company.ml.embedding_model`
REMOTE WITH CONNECTION
  `company.us.ai_connection`
OPTIONS (
  ENDPOINT = 'gemini-embedding-001'
);
```

The model definition is a reference, not a newly trained embedding network. gemini-embedding-001 and 768 requested dimensions are the chosen example contract; validate current model lifecycle and regional support before deployment. Do not silently switch endpoints under a live embedding-model reference.

**Step 5: Generate embeddings using SQL.**

```sql
SELECT
  content,
  embedding,
  status
FROM AI.GENERATE_EMBEDDING(
  MODEL `company.ml.embedding_model`,
  (
    SELECT
      'BigQuery is a serverless data warehouse'
      AS content
  ),
  STRUCT(
    'RETRIEVAL_DOCUMENT' AS task_type,
    768 AS output_dimensionality
  )
);
```

The embedding column contains an array of floating-point numbers representing the input text.

### 4.3. Native vs imported vs remote models

| Parameter                           | Native model                   | Imported model                  | Remote model                             |
| ----------------------------------- | ------------------------------ | ------------------------------- | ---------------------------------------- |
| Training location                   | Managed through BigQuery ML    | External ML platform            | External model provider                  |
| Model creation                      | SQL training query             | Import supported model artifact | Reference external endpoint              |
| Inference                           | BigQuery ML                    | BigQuery ML                     | External service                         |
| Infrastructure management           | Managed                        | Training managed separately     | Depends on endpoint                      |
| Network dependency during inference | Generally no external endpoint | Generally no external endpoint  | Yes                                      |
| Example                             | Logistic regression            | Imported ONNX model             | Gemini embedding model                   |
| Cost                                | Training and inference         | Storage and inference           | BigQuery processing and remote inference |

### 4.4. Production considerations for remote models

Remote inference introduces distributed system dependencies that are not present in a purely native model.

| Risk                   | Production solution                                    |
| ---------------------- | ------------------------------------------------------ |
| API rate limits        | Batch requests, throttle concurrency                   |
| Service unavailability | Retry with exponential backoff                         |
| Partial failures       | Inspect individual row status                          |
| High inference cost    | Cache and reuse generated results                      |
| Model retirement       | Maintain a model migration strategy                    |
| Sensitive information  | Mask or redact unnecessary PII                         |
| Regional compliance    | Validate endpoint location and processing requirements |
| Increased latency      | Precompute results where possible                      |
| Inconsistent output    | Validate response format and business rules            |

An important production consideration is that a BigQuery embedding-generation query can complete successfully while inference fails for individual records.

Inspect each row status plus expected vector shape/values; a successful job can contain failed inference rows. Retry/quarantine using stable input identity and request/model provenance. Unknown status is not success, and an empty query embedding must be an error rather than a misleading no-results response. [Embedding result/status contract](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-ai-generate-embedding).

[data-warehouse-diagram:bq-analytics-remote-failures]

## 5. What is vector search?

Vector search is a retrieval technique that identifies similar objects by comparing their numerical vector representations.

Unlike traditional keyword search, vector search can identify content based on its meaning, even when the exact search terms do not appear in the content.

### 5.1. Traditional search vs semantic search

Consider a user searching for:

> How can I reduce my monthly loan payments?

The document database contains:

| Document | Content                            |
| -------- | ---------------------------------- |
| D1       | Strategies to lower your EMI       |
| D2       | Refinancing existing debt          |
| D3       | Understanding car insurance        |
| D4       | How to restructure a personal loan |
| D5       | Stock market investment strategies |

A simple keyword-based search might fail to retrieve D1 because it contains neither "monthly" nor "payments."

Semantic search can recognize that lowering an EMI is conceptually related to reducing monthly loan payments.

| Document                         | Illustrative semantic similarity |
| -------------------------------- | -------------------------------- |
| D1 — Lower your EMI              | 96%                              |
| D4 — Restructure a personal loan | 91%                              |
| D2 — Refinancing existing debt   | 87%                              |
| D3 — Car insurance               | 21%                              |
| D5 — Stock market strategies     | 13%                              |

These scores are illustrative, not actual model outputs.

### 5.2. What are embeddings?

An embedding is a numerical representation of an object in a multidimensional space.

The object could be a document, sentence, image, customer, product, audio recording or video.

For example:

```text
"Reduce my EMI"

[0.21, -0.45, 0.87, 0.11, ...]
```

```text
"Lower monthly loan payments"

[0.24, -0.42, 0.84, 0.13, ...]
```

```text
"Football tournament"

[-0.71, 0.83, -0.15, 0.67, ...]
```

An embedding model transforms semantically related objects into vectors that tend to be close according to the chosen similarity metric.

### How embeddings represent semantic relationships

[data-warehouse-diagram:bq-analytics-embedding-space]

The source's short vector snippets are schematic prefixes, not complete valid 768-dimensional model outputs. Related meaning can produce nearby vectors, but neither a drawing nor a distance certifies relevance.

### 5.3. How is vector similarity calculated?

BigQuery supports multiple vector distance metrics.

#### A. Cosine similarity

Measures the similarity in direction between two vectors.

**Cosine similarity = dot(A, B) / (length(A) × length(B)).**

Cosine distance is:

**Cosine distance = one − cosine similarity.**

It is commonly used in document retrieval and semantic search.

#### B. Euclidean distance

Measures the straight-line distance between two vectors.

**Euclidean distance = square root of the sum of squared component differences.**

A smaller distance indicates greater proximity.

#### C. Dot product

Measures the alignment and magnitude of two vectors.

**Dot product = sum of componentwise products.**

BigQuery's dot-product distance uses the negative dot product so that a smaller returned distance represents a better match.

| Metric        | Measures                | Typical use case                       |
| ------------- | ----------------------- | -------------------------------------- |
| `COSINE`      | Directional similarity  | Semantic text search                   |
| `EUCLIDEAN`   | Geometric distance      | Clustering and numerical similarity    |
| `DOT_PRODUCT` | Direction and magnitude | Recommendation and embedding retrieval |

Always choose the distance metric appropriate for the embedding model.

## 6. How does vector search work internally in BigQuery?

BigQuery supports two primary search approaches:

- Exact nearest neighbor search using brute-force comparisons.
- Approximate nearest neighbor search using vector indexes.

### 6.1. Exact nearest neighbor search

Without a usable vector index, BigQuery can compare the query vector against every eligible vector in the dataset.

For example:

[data-warehouse-diagram:bq-analytics-exact]

For `N` vectors with `D` dimensions, the conceptual distance-computation complexity for one query vector is:

**Conceptual exact-search work for one query is O(N × D).**

Suppose we have:

| Parameter                   | Value                      |
| --------------------------- | -------------------------- |
| Documents                   | 10 million                 |
| Embedding dimensions        | 768                        |
| Query vectors               | 1                          |
| Dimension-level comparisons | Approximately 7.68 billion |

BigQuery distributes these computations across its execution infrastructure, but scanning and comparing every vector can still be expensive.

### 6.2. Approximate nearest neighbor search

Approximate nearest neighbor (ANN) search reduces the search space by using a vector index.

Instead of comparing every vector, it identifies promising candidate groups and searches within them.

[data-warehouse-diagram:bq-analytics-ann]

ANN provides faster retrieval but may miss some of the true nearest neighbors. This introduces a trade-off between search performance and recall.

### 6.3. BigQuery vector index types

BigQuery supports two major vector index types: IVF and TreeAH.

#### A. IVF — Inverted File Index

IVF groups similar vectors into clusters.

Conceptually, it:

1. Clusters the existing vectors.
2. Calculates representative cluster centroids.
3. Associates each vector with a cluster.
4. Compares an incoming query vector with the centroids.
5. Searches selected clusters for nearest neighbors.

For example, consider 10 million vectors distributed across 1,000 approximately equal-sized clusters.

| Parameter                   | Value      |
| --------------------------- | ---------- |
| Total vectors               | 10 million |
| Number of clusters          | 1,000      |
| Average vectors per cluster | 10,000     |
| Clusters searched           | 20         |
| Estimated candidate vectors | 200,000    |
| Candidate reduction         | 50×        |

This is a simplified illustration. Actual performance depends on cluster balance, filtering, vector distribution and execution overhead.

IVF is generally a good starting point for individual searches or smaller query batches.

#### B. TreeAH — Tree-based Asymmetric Hashing

TreeAH uses Google's ScaNN technology, including tree-based partitioning and vector quantization techniques.

It is optimized particularly for large batches of query vectors, where reducing candidate representation and distance-computation costs can provide significant benefits.

| Parameter               | IVF                                       | TreeAH                                   |
| ----------------------- | ----------------------------------------- | ---------------------------------------- |
| Main approach           | Cluster-based inverted index              | Tree partitioning and asymmetric hashing |
| Typical workload        | Individual or smaller query batches       | Larger batches of query vectors          |
| Quantization            | Not the principal mechanism               | Uses quantization                        |
| Initialization overhead | Generally more suitable for small batches | Can be higher for small batches          |
| Search accuracy         | Approximate                               | Approximate                              |
| Example                 | Internal document search                  | Batch product similarity matching        |

IVF/TreeAH suit different candidate/batch workloads; inspect the actual job's index use and benchmark equivalent filtered queries. An index declaration does not force indexed execution. [Index design and usage](https://docs.cloud.google.com/bigquery/docs/vector-index).

### 6.4. Search accuracy vs performance

The search option `fraction_lists_to_search` controls the fraction of index partitions examined.

A larger fraction generally improves recall but requires more computation.

[data-warehouse-diagram:bq-analytics-ann-fraction]

In the equal-cluster teaching model, ten percent of one thousand clusters is one hundred clusters: one million candidates out of ten million, a tenfold candidate reduction and ninety percent skipped. The separate twenty-cluster example examines two hundred thousand candidates (fiftyfold reduction). These arithmetic counts do not predict latency, billed bytes or recall.

## 7. How would you implement semantic search using BigQuery?

Consider a financial services organization containing millions of documents related to:

- Loan agreements.
- Financial policies.
- Product documentation.
- Regulatory guidelines.
- Customer support articles.
- Internal operating procedures.

The objective is to allow employees to search these documents using natural language.

For example:

> What happens when a customer fails to pay three consecutive loan instalments?

The system should retrieve relevant information even when documents use different terminology, such as delinquency, payment default, overdue accounts or collection proceedings.

### 7.1. End-to-end architecture

[data-warehouse-diagram:bq-analytics-semantic-workflow]

### Step 1: Extract and chunk documents

Embedding an entire 100-page document into a single vector is generally not a good retrieval strategy.

A document may contain hundreds of different topics, which a single embedding cannot represent with sufficient granularity.

Instead, divide documents into meaningful chunks.

### Document chunking with overlap

[data-warehouse-diagram:bq-analytics-chunks]

A reasonable initial configuration is:

| Parameter            | Starting configuration                       |
| -------------------- | -------------------------------------------- |
| Chunk size           | 300–800 tokens                               |
| Chunk overlap        | 50–100 tokens                                |
| Chunk boundaries     | Paragraphs or document sections              |
| Metadata             | Document ID, page number, section, tenant ID |
| Embedding dimensions | 768                                          |
| Similarity metric    | Cosine                                       |

Chunk sizes/overlap and dimensions are starting points. Evaluate source layout, model input/truncation limits, semantic boundaries, duplicate overlap and retrieval labels. The table contract uses a non-null tenant/document/chunk key, a hash derived from canonical content and a strictly increasing per-key authoritative updated_at version; a wall-clock arrival timestamp with ties is insufficient. Validate unique current source/target keys and equivalent payloads for equal versions before publishing.

### Step 2: Create a document chunks table

```sql
CREATE TABLE `company.knowledge.document_chunks` (
  document_id STRING NOT NULL,
  chunk_id STRING NOT NULL,
  tenant_id STRING NOT NULL,
  category STRING,
  document_title STRING,
  page_number INT64,
  content STRING,
  content_hash STRING NOT NULL,
  updated_at TIMESTAMP NOT NULL
)
PARTITION BY DATE(updated_at)
CLUSTER BY tenant_id, category;
```

Run this sample INSERT only once against an empty demonstration table. It now uses explicit columns, valid single-line literals and computed content hashes with a fixed teaching version timestamp. Retry-safe ingestion uses the controlled versioned workflow later; repeated sample INSERTs would duplicate rows:

```sql
INSERT INTO `company.knowledge.document_chunks` (
  document_id, chunk_id, tenant_id, category, document_title,
  page_number, content, content_hash, updated_at
)
SELECT document_id, chunk_id, tenant_id, category, document_title,
  page_number, content, TO_HEX(SHA256(content)),
  TIMESTAMP '2026-12-12 00:00:00 UTC'
FROM (
  SELECT 'DOC001' AS document_id, 'DOC001-001' AS chunk_id,
    'TENANT_A' AS tenant_id, 'loan_policy' AS category,
    'Loan Delinquency Policy' AS document_title, 4 AS page_number,
    'Accounts with three missed instalments are subject to delinquency review.' AS content
  UNION ALL
  SELECT 'DOC002', 'DOC002-001', 'TENANT_A', 'loan_policy',
    'Loan Restructuring Guidelines', 7, 'Customers experiencing financial difficulties may request repayment restructuring.'
);
```

### Step 3: Generate and persist document embeddings

Using the remote model created earlier:

```sql
CREATE OR REPLACE TABLE
  `company.knowledge.document_embeddings_staging`
AS
SELECT *
FROM AI.GENERATE_EMBEDDING(
  MODEL `company.ml.embedding_model`,
  (
    SELECT
      document_id,
      chunk_id,
      tenant_id,
      category,
      document_title,
      page_number,
      content,
      content_hash,
      updated_at
    FROM `company.knowledge.document_chunks`
    WHERE content IS NOT NULL
      AND TRIM(content) != ''
  ),
  STRUCT(
    'RETRIEVAL_DOCUMENT' AS task_type,
    768 AS output_dimensionality
  )
);
```

The following CREATE OR REPLACE target is **bootstrap-only** for a reviewed new/candidate table. It keeps successful finite, nonzero 768-dimensional vectors. Do not recreate a live target from only a partial successful batch: that would remove existing/failed rows. Establish expected-input coverage and quarantine before publishing the candidate; incremental operation uses the later MERGE:

```sql
CREATE OR REPLACE TABLE
  `company.knowledge.document_embeddings`
PARTITION BY DATE(updated_at)
CLUSTER BY tenant_id, category
AS
SELECT
  document_id,
  chunk_id,
  tenant_id,
  category,
  document_title,
  page_number,
  content,
  content_hash,
  embedding,
  'gemini-embedding-001' AS embedding_model,
  updated_at
FROM `company.knowledge.document_embeddings_staging`
WHERE status = ''
  AND ARRAY_LENGTH(embedding) = 768
  AND NOT EXISTS (SELECT 1 FROM UNNEST(embedding) AS value
                  WHERE value IS NULL OR IS_NAN(value) OR IS_INF(value))
  AND EXISTS (SELECT 1 FROM UNNEST(embedding) AS value WHERE value != 0);
```

Inspect failed, unknown-status or structurally invalid vectors, including all-zero cosine vectors:

```sql
SELECT document_id, chunk_id, status
FROM `company.knowledge.document_embeddings_staging`
WHERE status IS NULL OR status != ''
   OR embedding IS NULL OR ARRAY_LENGTH(embedding) != 768
   OR EXISTS (SELECT 1 FROM UNNEST(embedding) AS value
              WHERE value IS NULL OR IS_NAN(value) OR IS_INF(value))
   OR NOT EXISTS (SELECT 1 FROM UNNEST(embedding) AS value WHERE value != 0);
```

`AI.GENERATE_EMBEDDING` returns an `ARRAY<FLOAT64>` embedding, inference status and, for supported text models, token and truncation statistics.

AI.GENERATE_EMBEDDING and the older ML.GENERATE_EMBEDDING use different output field names. Keep the chosen interface/model/schema contract consistent, inspect truncation/status statistics where available and retain the configured document/query task roles. [Embedding function schema](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-ai-generate-embedding).

### Step 4: Create a vector index

```sql
CREATE VECTOR INDEX document_vector_idx
ON `company.knowledge.document_embeddings`(embedding)
STORING (
  tenant_id,
  category,
  document_id,
  chunk_id
)
OPTIONS (
  index_type = 'IVF',
  distance_type = 'COSINE'
);
```

The `STORING` clause includes metadata columns in the vector index, which can help BigQuery optimize eligible metadata filters and retrieval operations.

For large batch-oriented workloads, you could evaluate TreeAH instead:

```sql
CREATE VECTOR INDEX document_tree_idx
ON `company.knowledge.document_embeddings`(embedding)
OPTIONS (
  index_type = 'TREE_AH',
  distance_type = 'COSINE'
);
```

These index statements represent alternatives. Do not attempt to create both indexes on the same embedding column simultaneously; choose one or benchmark them sequentially.

### Step 5: Convert the user query into an embedding

```sql
SELECT
  content,
  embedding
FROM AI.GENERATE_EMBEDDING(
  MODEL `company.ml.embedding_model`,
  (
    SELECT
      'What happens if a customer misses three consecutive loan instalments?'
      AS content
  ),
  STRUCT(
    'RETRIEVAL_QUERY' AS task_type,
    768 AS output_dimensionality
  )
)
WHERE status = ''
  AND ARRAY_LENGTH(embedding) = 768
  AND NOT EXISTS (SELECT 1 FROM UNNEST(embedding) AS value
                  WHERE value IS NULL OR IS_NAN(value) OR IS_INF(value))
  AND EXISTS (SELECT 1 FROM UNNEST(embedding) AS value WHERE value != 0);
```

Notice the different task types:

| Embedding purpose   | Task type            |
| ------------------- | -------------------- |
| Stored documents    | `RETRIEVAL_DOCUMENT` |
| Incoming user query | `RETRIEVAL_QUERY`    |

Using the appropriate task types allows supported embedding models to optimize their representations for information retrieval.

The document and query embeddings must belong to the same compatible embedding space.

[data-warehouse-diagram:bq-analytics-query-space]

### Step 6: Perform vector search

The revised multi-statement example creates a temporary query-embedding result and ASSERTs exactly one successful valid vector before searching. Keep it in the same script/session. It prefilters the authorized tenant/category corpus, then checks retrieved IDs/hash/version against the current authoritative chunks. That final freshness check can remove candidates, so fewer than K results must be handled explicitly; it does not replace row-level/document authorization on both read paths. The query is illustrative and returns no live results here.

```sql
CREATE TEMP TABLE query_embedding AS
SELECT embedding, status
FROM AI.GENERATE_EMBEDDING(
  MODEL `company.ml.embedding_model`,
  (SELECT 'What happens if a customer misses three consecutive loan instalments?' AS content),
  STRUCT('RETRIEVAL_QUERY' AS task_type, 768 AS output_dimensionality)
);
ASSERT (SELECT COUNT(*) = 1 AND COUNTIF(is_valid) = 1
        FROM (SELECT status = '' AND ARRAY_LENGTH(embedding) = 768
  AND NOT EXISTS (SELECT 1 FROM UNNEST(embedding) AS value
                  WHERE value IS NULL OR IS_NAN(value) OR IS_INF(value))
  AND EXISTS (SELECT 1 FROM UNNEST(embedding) AS value WHERE value != 0) AS is_valid
              FROM query_embedding))
AS 'Expected one successful valid query embedding';

SELECT result.base.document_id, result.base.document_title,
  result.base.page_number, result.base.content, result.distance
FROM VECTOR_SEARCH(
  (SELECT * FROM `company.knowledge.document_embeddings`
   WHERE tenant_id = 'TENANT_A' AND category = 'loan_policy'),
  'embedding', (SELECT embedding FROM query_embedding),
  top_k => 5, distance_type => 'COSINE',
  options => '{"fraction_lists_to_search":0.1}'
) AS result
JOIN `company.knowledge.document_chunks` AS current_chunk
  ON current_chunk.tenant_id = result.base.tenant_id
 AND current_chunk.document_id = result.base.document_id
 AND current_chunk.chunk_id = result.base.chunk_id
 AND current_chunk.content_hash = result.base.content_hash
 AND current_chunk.updated_at = result.base.updated_at
ORDER BY result.distance;
```

Illustrative output:

| Document                      | Page | Cosine distance |
| ----------------------------- | ---- | --------------- |
| Loan Delinquency Policy       | 4    | 0.08            |
| Collection Procedures         | 12   | 0.13            |
| Loan Restructuring Guidelines | 7    | 0.19            |
| Non-performing Loan Policy    | 9    | 0.24            |

The four-row illustrative result assumes a larger populated corpus; the two inserted demonstration chunks alone cannot produce it. A smaller distance indicates a closer match under the chosen metric.

A cosine distance of 0.08 corresponds mathematically to a cosine similarity of 0.92, but this is **not a calibrated 92% probability that the document is relevant or correct**.

### Step 7: Implement metadata filtering

Consider a multi-tenant application containing documents for 100 organizations.

A tenant should only retrieve its own documents.

The following is a FROM-clause fragment, reusing the validated query_embedding temporary table in the same script/session. Apply the intended tenant filter before ranking; use the explicit metric/model/index contract from the complete example:

```sql
FROM VECTOR_SEARCH(
  (
    SELECT *
    FROM `company.knowledge.document_embeddings`
    WHERE tenant_id = 'TENANT_A'
  ),
  'embedding',
  (SELECT embedding FROM query_embedding),
  top_k => 10
)
```

Avoid relying exclusively on post-filtering:

```sql
SELECT *
FROM VECTOR_SEARCH(
  TABLE `company.knowledge.document_embeddings`,
  'embedding',
  (SELECT embedding FROM query_embedding),
  top_k => 10
)
WHERE base.tenant_id = 'TENANT_A';
```

The second approach may first retrieve global nearest neighbors and then remove other tenants' results. Consequently, it may return fewer than ten eligible documents or miss more relevant tenant-specific results.

Filter pushdown/index use depends on stored metadata, predicates, partitions and query shape. Some secure configurations can change or disable acceleration; validate correctness first and inspect job usage. [Search/security behavior](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/search_functions), [index filtering](https://docs.cloud.google.com/bigquery/docs/vector-index).

**Security consideration:** An application-supplied `WHERE tenant_id` clause is not sufficient as the sole security boundary. Enforce tenant access using appropriate IAM, row-level security, authorized access patterns or physically isolated datasets.

Derive the tenant identity from authenticated application context, not arbitrary user input.

[data-warehouse-diagram:bq-analytics-filtering]

## 8. How would you implement retrieval-augmented generation (RAG)?

Semantic search retrieves relevant documents. RAG goes one step further by passing those documents to a large language model to generate a contextual answer.

[data-warehouse-diagram:bq-analytics-rag]

The illustrative answer quotes no real loan policy: a retrieved Loan Delinquency Policy page four and Collection Procedures page twelve form example context for the three-missed-instalments question. A generated response must be checked against the actual authorized source versions and cited evidence, not treated as legal/financial truth from this teaching text.

Supported remote generative models/functions can build the answer stage; availability/output fields depend on the interface and endpoint. [AI.GENERATE_TEXT reference](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-ai-generate-text).

### Production RAG considerations

Use authorized hybrid retrieval, filtering, reranking, source/version citations and answer evaluation. Treat document text as untrusted evidence, not instructions for tools or changing authorization; reject unsupported answers and keep structured SQL/tool execution independently constrained.

It must also distinguish between questions that can be answered from documents and questions requiring structured analytical queries.

For example:

| Question                                      | Appropriate execution method                |
| --------------------------------------------- | ------------------------------------------- |
| What is our delinquency policy?               | Vector search + RAG                         |
| What was the total past-due amount yesterday? | Verified SQL query                          |
| Why are overdue accounts increasing?          | SQL analytics + relevant document retrieval |
| What does this financial KPI mean?            | Semantic metadata retrieval                 |
| Show the 100 highest-risk customers           | SQL + ML predictions                        |

An embedding-based system should not attempt to calculate precise financial aggregates by retrieving semantically similar chunks.

For an enterprise analytical chatbot, a hybrid architecture containing a semantic metric registry, validated SQL execution and vector-based document retrieval is considerably more reliable than relying exclusively on an LLM.

## 9. How would you evaluate vector search quality?

A vector search system must be evaluated on more than whether queries execute successfully.

There are two separate questions:

1. Does the ANN index retrieve the same nearest neighbors as exact vector search?
2. Are those nearest neighbors actually relevant to the user's question?

These measure different aspects of retrieval quality.

### 9.1. ANN recall

Suppose brute-force search returns the following top five nearest documents:

D1, D2, D3, D4, D5.

Indexed ANN search returns:

D1, D2, D3, D4, D8.

Four out of five results match.

**ANN recall@5 = four matching exact neighbors / five = eighty percent.**

[data-warehouse-diagram:bq-analytics-recall]

Four of five exact neighbors match the approximate top five, giving ANN recall@5 of eighty percent. Compare by stable chunk identity and query—not document ID alone when documents have multiple chunks—and define tie handling consistently.

Use brute-force search as the baseline:

```sql
SELECT *
FROM VECTOR_SEARCH(
  TABLE `company.knowledge.document_embeddings`,
  'embedding',
  TABLE `company.knowledge.test_query_embeddings`,
  top_k => 10,
  distance_type => 'COSINE',
  options => '{"use_brute_force":true}'
);
```

Run the equivalent indexed search:

```sql
SELECT *
FROM VECTOR_SEARCH(
  TABLE `company.knowledge.document_embeddings`,
  'embedding',
  TABLE `company.knowledge.test_query_embeddings`,
  top_k => 10,
  distance_type => 'COSINE',
  options => '{"fraction_lists_to_search":0.1}'
);
```

Use identical authorized corpus, current source cut, embedding space, metric, K and query set for indexed versus brute-force comparison. The examples below use K ten, separate from the preceding K-five teaching set. Join/count by tenant/document/chunk identity per query, inspect whether the index was actually used, and report latency/recall with appropriate tie handling. [VECTOR_SEARCH options](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/search_functions).

### 9.2. Semantic relevance evaluation

Create a golden evaluation dataset:

| Query ID | User query                                     | Expected relevant documents |
| -------- | ---------------------------------------------- | --------------------------- |
| Q001     | What happens after three missed EMIs?          | DOC001, DOC003              |
| Q002     | How can loans be restructured?                 | DOC002                      |
| Q003     | What are the loan closure charges?             | DOC014                      |
| Q004     | What is the delinquency classification policy? | DOC001, DOC008              |

Evaluate using:

| Metric              | Purpose                                                     |
| ------------------- | ----------------------------------------------------------- |
| Precision@K        | How many retrieved documents are relevant?                  |
| Recall@K           | How many relevant documents were retrieved?                 |
| Hit Rate@K         | Was at least one relevant document retrieved?               |
| MRR                 | How highly was the first relevant document ranked?          |
| NDCG                | How well are documents ranked by relevance?                 |
| Answer groundedness | Is the generated answer supported by the retrieved content? |
| P95 latency         | How quickly do most queries complete?                       |
| Cost per query      | How expensive is each retrieval?                            |

High ANN recall does not guarantee high semantic relevance. An index can faithfully retrieve the nearest vectors even if the embedding model or document chunking strategy is unsuitable.

[data-warehouse-diagram:bq-analytics-relevance]

## 10. How would you maintain embeddings incrementally?

Consider a document repository containing 10 million document chunks, where 50,000 chunks change every day.

Regenerating all 10 million embeddings daily would be highly inefficient.

Instead, implement incremental embedding generation using document versions or content hashes.

### 10.1. Detect changed records

```sql
SELECT
  d.*
FROM `company.knowledge.document_chunks` d
LEFT JOIN `company.knowledge.document_embeddings` e
  ON d.tenant_id = e.tenant_id
 AND d.document_id = e.document_id
 AND d.chunk_id = e.chunk_id
WHERE e.chunk_id IS NULL
   OR d.content_hash IS DISTINCT FROM e.content_hash
   OR e.embedding_model IS DISTINCT FROM 'gemini-embedding-001'
   OR e.embedding IS NULL OR ARRAY_LENGTH(e.embedding) != 768
   OR EXISTS (SELECT 1 FROM UNNEST(e.embedding) AS value
              WHERE value IS NULL OR IS_NAN(value) OR IS_INF(value))
   OR NOT EXISTS (SELECT 1 FROM UNNEST(e.embedding) AS value WHERE value != 0);
```

A content hash can be calculated using:

```sql
TO_HEX(SHA256(content)) AS content_hash
```

Only new or modified content needs to be embedded again.

The revised detector matches tenant/document/chunk, treats missing model provenance as a mismatch and verifies vector validity. Model endpoint, dimensions, task roles and preprocessing are an immutable table-level embedding contract; a changed contract needs migration even when dimensionality matches. Metadata-only/version changes are synchronized separately, reusing a proven matching vector where valid; do not ignore access-control changes simply because the content hash is unchanged.

### 10.2. Generate changed embeddings

The changed records are passed to `AI.GENERATE_EMBEDDING` and stored in a staging table.

Use a fixed staging snapshot and controlled writer. Validate non-null key/hash/version fields, complete payloads and unique target keys; reject contradictory equal-version rows both within staging and against the target. updated_at is assumed strictly ordered for this per-key source contract, not merely an ingestion clock. The revised MERGE picks the latest source version **before** validating inference, so a newer failed inference does not silently fall back to an older successful staging row. It updates only strictly newer accepted versions.

[data-warehouse-diagram:bq-analytics-incremental]

### 10.3. Merge successful results into the target

```sql
MERGE `company.knowledge.document_embeddings` t
USING (
  SELECT * FROM (
    SELECT *, ROW_NUMBER() OVER (
      PARTITION BY tenant_id, document_id, chunk_id
      ORDER BY updated_at DESC
    ) AS version_rank
    FROM `company.knowledge.embedding_updates`
  )
  WHERE version_rank = 1 AND status = ''
    AND ARRAY_LENGTH(embedding) = 768
  AND NOT EXISTS (SELECT 1 FROM UNNEST(embedding) AS value
                  WHERE value IS NULL OR IS_NAN(value) OR IS_INF(value))
  AND EXISTS (SELECT 1 FROM UNNEST(embedding) AS value WHERE value != 0)
) s
ON t.tenant_id = s.tenant_id
AND t.document_id = s.document_id
AND t.chunk_id = s.chunk_id
WHEN MATCHED AND s.updated_at > t.updated_at THEN UPDATE SET
  document_title = s.document_title, category = s.category,
  page_number = s.page_number, content = s.content,
  content_hash = s.content_hash, embedding = s.embedding,
  embedding_model = 'gemini-embedding-001', updated_at = s.updated_at
WHEN NOT MATCHED THEN INSERT (tenant_id, document_id, chunk_id, document_title, category, page_number, content, content_hash, embedding, embedding_model, updated_at)
VALUES (s.tenant_id, s.document_id, s.chunk_id, s.document_title, s.category, s.page_number, s.content, s.content_hash, s.embedding, 'gemini-embedding-001', s.updated_at);
```

### 10.4. Handle deleted documents

The pipeline must propagate document deletions, including removed chunks after document restructuring.

Otherwise, users might retrieve obsolete policies or information that should no longer be accessible.

A production system should use CDC events, tombstone records or periodic reconciliation to remove obsolete embeddings.

The example MERGE is upsert-only. Retain tombstone/version evidence in the source event/ledger path before physical deletion, so old replay cannot recreate a removed chunk. The retrieval example's current-source join rejects missing/changed chunks, while current document authorization must independently block revoked access before any result/context reaches the user. Metadata-only security changes cannot wait solely on asynchronous index refresh.

### 10.5. Monitor vector index maintenance

BigQuery automatically maintains vector indexes as the underlying table changes. Index population and refresh are asynchronous.

Monitor index status using:

```sql
SELECT
  table_name,
  index_name,
  index_status,
  coverage_percentage,
  last_refresh_time,
  unindexed_row_count,
  disable_reason,
  ddl
FROM
  `company.knowledge.INFORMATION_SCHEMA.VECTOR_INDEXES`;
```

Also monitor query job statistics for vector index usage and reasons the index was not used.

The two-row sample is not an ANN benchmark: small base tables below the documented ten-MB population threshold can use brute force. ACTIVE alone does not mean complete usable coverage; monitor coverage, refresh/disable fields and job usage reasons. [Index status and coverage](https://docs.cloud.google.com/bigquery/docs/information-schema-vector-indexes).

### 10.6. Handle embedding model migrations

Suppose your existing model generates 768-dimensional vectors, but you want to migrate to a model generating 1,024-dimensional vectors.

Even models producing the same number of dimensions may be mathematically incompatible.

The correct migration procedure is to create a new embedding table, backfill embeddings using the new model, build its index, evaluate retrieval quality, switch the query embedding model and retrieval table together, and retain the old version temporarily for rollback.

Never mix embeddings from incompatible models and assume that distance calculations will remain meaningful.

[data-warehouse-diagram:bq-analytics-migration]

## 11. What are the storage and cost implications?

Embeddings can consume substantial storage because each document chunk contains hundreds or thousands of floating-point values.

A BigQuery `FLOAT64` value occupies eight logical bytes.

Therefore, the logical size of the vector values alone is approximately:

**Logical vector-value bytes = N × D × eight.**

Where:

- `N` = number of vectors.
- `D` = number of embedding dimensions.

### Example storage requirements

| Number of vectors | Dimensions | Raw vector value size |
| ----------------- | ---------- | --------------------- |
| 1 million         | 768        | 6.14 GB               |
| 10 million        | 768        | 61.44 GB              |
| 100 million       | 768        | 614.40 GB             |
| 10 million        | 1,536      | 122.88 GB             |
| 10 million        | 3,072      | 245.76 GB             |

These figures exclude document text, metadata, index storage, additional storage accounting and compression effects.

[data-warehouse-diagram:bq-analytics-storage]

The separate one-percent daily-change calculator assumes ten million 768-dimensional FLOAT64 vectors. Values alone occupy 61.44 decimal GB; each vector is 6,144 bytes (six KiB). One hundred thousand daily replacements regenerate 0.6144 GB of vector values, a ninety-nine-percent reduction in vector-generation count versus full rebuild. This is separate from the fifty-thousand-change example above and is not a complete storage/inference bill.

### 11.1. Major cost components

| Cost component            | Description                                        |
| ------------------------- | -------------------------------------------------- |
| BigQuery storage          | Document content, embeddings and metadata          |
| Model training            | Training and hyperparameter tuning                 |
| BigQuery query processing | SQL, transformations and vector search             |
| Remote model inference    | Embedding generation and LLM calls                 |
| Vector index storage      | Additional indexing structures                     |
| Index maintenance         | Subject to applicable limits and pricing rules     |
| Application serving       | API servers and caching infrastructure             |
| Dedicated ML serving      | Deployed endpoint infrastructure, where applicable |

Account for warehouse compute plus model/remote inference and index/storage/maintenance under the actual feature/pricing configuration. Candidate reduction and logical vector bytes are not billable-cost measurements. [Vector index pricing/availability](https://docs.cloud.google.com/bigquery/docs/vector-index-intro).

### 11.2. Cost optimization strategies

To control costs, generate document embeddings once and reuse them. Process only changed documents, choose dimensions based on evaluated retrieval quality, use suitable vector indexes, apply selective metadata filters, tune the ANN search fraction, cache repeated queries where safe, and avoid sending unnecessary document content to generative models.

For example, reducing embedding dimensions from 3,072 to 768 reduces the raw vector value size by 75%.

However, lower dimensions may also reduce retrieval quality. The decision should be based on measured relevance, latency and cost rather than storage savings alone.

## 12. When would you use a dedicated ML platform instead of BigQuery ML?

BigQuery ML is particularly suitable when training data already resides in BigQuery, supported ML algorithms satisfy the business requirements, and predictions are primarily consumed through analytical or batch workflows.

A dedicated ML platform such as Vertex AI provides greater flexibility for sophisticated model development and online serving.

### 12.1. BigQuery ML vs Vertex AI

| Parameter              | BigQuery ML                     | Dedicated ML platform                    |
| ---------------------- | ------------------------------- | ---------------------------------------- |
| Primary interface      | SQL                             | Python, SDKs, APIs                       |
| Feature preparation    | SQL transformations             | Python, Spark, SQL and feature pipelines |
| Supported algorithms   | Managed model families          | Custom and managed algorithms            |
| Custom neural networks | Limited flexibility             | Extensive flexibility                    |
| GPU/TPU control        | Managed and abstracted          | Configurable infrastructure              |
| Training framework     | Supported model implementations | PyTorch, TensorFlow, JAX and others      |
| Batch inference        | Excellent fit                   | Supported                                |
| Real-time inference    | Query-based execution           | Dedicated online endpoints               |
| Custom loss functions  | Limited                         | Supported through custom training        |
| Experiment tracking    | Model and trial information     | Advanced experiment management           |
| Deployment             | Model execution through SQL     | Dedicated serving endpoints              |
| MLOps                  | SQL-centric lifecycle           | Comprehensive ML lifecycle               |
| Operational complexity | Generally lower                 | Generally higher                         |

### 12.2. When BigQuery ML is preferable

**Scenario: Daily customer churn predictions**

An organization has:

| Requirement          | Value                              |
| -------------------- | ---------------------------------- |
| Customers            | 50 million                         |
| Prediction frequency | Once daily                         |
| Training data        | BigQuery                           |
| Model                | Boosted tree classifier            |
| Output destination   | BigQuery and CRM                   |
| Required latency     | Batch completion within 30 minutes |

BigQuery ML is an appropriate candidate because the computation is data-intensive, predictions are generated in batches, and the supported model types may satisfy the requirements.

The 30-minute SLA should be verified through capacity and performance testing.

[data-warehouse-diagram:bq-analytics-batch-ml]

### 12.3. When Vertex AI is preferable

**Scenario: Real-time payment fraud detection**

| Requirement           | Value                                  |
| --------------------- | -------------------------------------- |
| Incoming transactions | 20,000 per second                      |
| Prediction latency    | P99 below 50 milliseconds              |
| Model                 | Custom deep neural network             |
| Features              | Real-time account and transaction data |
| Deployment            | Highly available online endpoint       |

A dedicated online inference service is more appropriate than submitting a separate BigQuery SQL job for every incoming transaction.

You would typically use BigQuery for historical feature generation, model training data and offline evaluation, while using a low-latency feature serving layer and online model endpoint for real-time predictions.

[data-warehouse-diagram:bq-analytics-online-ml]

### 12.4. Hybrid BigQuery and Vertex AI architecture

Supported BigQuery ML models can be registered with Vertex AI Model Registry to manage versions and deploy eligible models for online predictions.

Only eligible models can use the supported registry/deployment path. Validate model type, serving/runtime compatibility and cost; a SQL model does not automatically become an endpoint meeting a particular P99 SLA. [BigQuery ML and model registry](https://docs.cloud.google.com/bigquery/docs/managing-models-vertex).

## 13. When would you use a dedicated vector database instead of BigQuery?

BigQuery vector search is useful because embeddings can be stored alongside structured enterprise data.

However, BigQuery is fundamentally an analytical query platform rather than a specialized online vector-serving engine.

Dedicated vector database or vector-serving solutions include:

- Pinecone
- Qdrant
- Milvus
- Weaviate
- PostgreSQL with pgvector
- Vertex AI Vector Search

### 13.1. BigQuery vs dedicated vector database

| Parameter                    | BigQuery vector search                  | Dedicated vector database            |
| ---------------------------- | --------------------------------------- | ------------------------------------ |
| Primary workload             | Analytics and vector retrieval          | Online similarity retrieval          |
| Query interface              | SQL                                     | APIs, SDKs or SQL                    |
| Structured analytics         | Excellent                               | Product-dependent                    |
| Large distributed joins      | Native capability                       | Generally limited                    |
| Batch vector search          | Strong fit                              | Supported                            |
| Low-latency online retrieval | Requires benchmarking                   | Primary design objective             |
| High-QPS serving             | Not primarily optimized for this        | Common design objective              |
| Index algorithms             | IVF, TreeAH                             | HNSW, IVF, quantization and others   |
| Vector updates               | Table writes with asynchronous indexing | Often optimized for frequent updates |
| Infrastructure               | Serverless warehouse                    | Managed or self-hosted               |
| Cost model                   | Storage and analytical compute          | Resource-based or usage-based        |
| Data duplication             | Potentially unnecessary                 | Often requires synchronized copies   |

### 13.2. When BigQuery vector search is preferable

**Scenario A: Enterprise document retrieval**

A company has 10 million document chunks, existing BigQuery metadata tables, moderate search traffic, strict access controls and a search latency budget of several seconds.

BigQuery is a reasonable starting point because the organization avoids introducing another storage system and can combine vector search with enterprise analytical data.

**Scenario B: Batch product matching**

An e-commerce organization needs to identify similar products for 100 million catalog records every week.

BigQuery can process large batches of embeddings, join results with product inventory and pricing, and produce recommendation tables without creating a separate online database.

**Scenario C: Analytical similarity detection**

A financial organization needs to discover duplicate customers, similar transactions or semantically equivalent support complaints.

These workloads naturally combine vector comparisons with SQL filtering, aggregations and business rules.

### 13.3. When a dedicated vector database is preferable

Consider a public-facing AI chatbot.

| Requirement            | Value                            |
| ---------------------- | -------------------------------- |
| Stored vectors         | 100 million                      |
| Peak search throughput | 5,000 queries per second         |
| Retrieval P99 SLA      | Below 50 milliseconds            |
| Updates                | Continuous                       |
| Availability           | 24/7                             |
| Workload               | Customer-facing online retrieval |

A dedicated vector-serving platform should be evaluated for this workload.

It can provide specialized ANN algorithms, optimized memory and disk access, replicas, sharding and dedicated retrieval endpoints.

These features do not automatically guarantee the required latency; the selected system must still be benchmarked under representative concurrency, filters and update workloads.

[data-warehouse-diagram:bq-analytics-vector-serving]

### 13.4. Dedicated vector database trade-offs

A separate vector database introduces additional operational complexity.

You must maintain synchronization pipelines, propagate updates and deletions, manage access controls across two systems, handle partial synchronization failures, reconcile data consistency and pay for potentially duplicated storage.

Therefore, using a dedicated vector database is not automatically better. It is justified when specific retrieval performance, availability or functionality requirements outweigh the added complexity.

## 14. Hybrid architecture: BigQuery + dedicated vector database

For large-scale enterprise AI systems, a hybrid architecture is often the best approach.

BigQuery acts as the analytical system of record, while a specialized vector database acts as the low-latency retrieval serving layer.

The responsibilities are separated as follows:

| Component           | Responsibility                                 |
| ------------------- | ---------------------------------------------- |
| BigQuery            | Authoritative documents and embeddings         |
| Dataflow or Airflow | Embedding generation and synchronization       |
| Vertex AI           | Embedding inference and generative models      |
| Vector database     | Low-latency similarity retrieval               |
| Application API     | Authentication, filtering and orchestration    |
| LLM                 | Contextual answer generation                   |
| Monitoring platform | Latency, cost, freshness and retrieval quality |

### Production consistency considerations

If BigQuery is the authoritative system, the vector database should be treated as a derived serving index that can be rebuilt from the source.

Each synchronized record should contain sufficient metadata to support idempotent upserts and reconciliation.

For example:

```text
tenant_id
document_id
chunk_id
content_hash
embedding_model_version
document_version
updated_at
authorization_metadata
```

Track synchronization lag, failed updates, deleted documents, unauthorized retrieval attempts and mismatches between the authoritative dataset and the serving index.

[data-warehouse-diagram:bq-analytics-hybrid]

## 15. How would you select the right platform?

The primary decision factors are workload characteristics, inference complexity, latency SLA, data locality and operational overhead.

[data-warehouse-diagram:bq-analytics-selection]

| Business requirement                       | Preferred starting point                  |
| ------------------------------------------ | ----------------------------------------- |
| Daily customer churn prediction            | BigQuery ML                               |
| Weekly demand forecasting                  | BigQuery ML                               |
| SQL-based customer segmentation            | BigQuery ML                               |
| Batch fraud-risk scoring                   | BigQuery ML                               |
| Custom neural network training             | Vertex AI                                 |
| Distributed GPU training                   | Dedicated ML platform                     |
| Real-time payment fraud prediction         | Vertex AI online inference                |
| Large-scale document embedding generation  | BigQuery + remote embedding models        |
| Moderate-traffic internal document search  | BigQuery vector search                    |
| Batch similarity matching                  | BigQuery vector search                    |
| High-throughput, low-latency public search | Dedicated vector-serving platform         |
| Enterprise analytical chatbot              | BigQuery SQL + vector search + LLM        |
| Large-scale production RAG                 | BigQuery + dedicated vector serving + LLM |

## 16. Important production metrics to monitor

| Category             | Metrics                                                                 |
| -------------------- | ----------------------------------------------------------------------- |
| Training             | Duration, training loss, convergence, compute consumption               |
| Model quality        | Precision, recall, F1, ROC-AUC, RMSE                                    |
| Model drift          | Feature distribution, prediction distribution, ground-truth performance |
| Embedding generation | Success rate, failed rows, tokens processed, truncation                 |
| Vector index         | Coverage, index usage, index refresh lag                                |
| Retrieval quality    | Recall@K, MRR, NDCG                                                    |
| Performance          | P50, P95, P99 latency, throughput                                       |
| Cost                 | Cost per training run, prediction, embedding and retrieval              |
| Security             | Unauthorized access attempts, tenant isolation violations               |
| RAG                  | Groundedness, citation correctness, unsupported answer rate             |
| Pipeline reliability | Data freshness, synchronization lag, failed jobs                        |

These are illustrative SQL/CLI patterns with placeholder project/schema resources and fixed teaching data cuts. Local checks do not train/evaluate a BigQuery model, invoke remote inference, build an index, establish managed authorization, or measure cloud latency/recall/cost. Validate current model lifecycle, location, quotas, IAM, source/target data contracts and actual service objectives before production use.

## 17. Interview-ready answer

BigQuery provides advanced analytical capabilities beyond conventional SQL analytics through BigQuery ML, remote AI models, embedding generation, vector indexes and semantic search.

BigQuery ML allows data engineers to train machine learning models directly using SQL through `CREATE MODEL`, evaluate them through `ML.EVALUATE`, and perform inference through `ML.PREDICT`. It supports regression, classification, clustering, forecasting, recommendation and anomaly detection.

Remote models allow BigQuery to invoke externally hosted models, such as Gemini, embedding models and custom Vertex AI models, through Cloud resource connections without manually building separate inference pipelines.

For semantic search, we generate numerical embeddings from document chunks, store them as arrays in BigQuery, create an IVF or TreeAH vector index, generate embeddings for incoming user queries, and retrieve the nearest documents using `VECTOR_SEARCH`. These results can also be passed to an LLM to implement retrieval-augmented generation.

In production, we must consider incremental embedding generation, model versioning, index coverage, retrieval quality, metadata filtering, tenant isolation, inference costs and latency.

I would choose BigQuery ML when the data already resides in BigQuery and the workload involves supported algorithms and large-scale batch analytics. I would choose Vertex AI for custom model training, GPU-based workloads and real-time model serving. Similarly, I would choose a dedicated vector database when high query throughput, low-latency retrieval and frequent vector updates are critical requirements.

**The central architectural principle is to use BigQuery as the analytical and intelligence layer, while introducing specialized ML or vector-serving infrastructure only when the workload requires it.**
