# What is Snowpark, and when would you use it?

Snowpark is a developer framework provided by Snowflake that allows data engineers, data scientists, and application developers to build data processing pipelines using programming languages such as:

- Python
- Scala
- Java

Instead of extracting data from Snowflake, processing it on an external compute platform, and writing the results back, Snowpark allows developers to execute supported data transformations directly within Snowflake's compute environment.

## 1. What is Snowpark?

Snowpark provides a DataFrame API similar in concept to Apache Spark, allowing developers to perform filtering, aggregation, joins, window operations, transformations, and other data processing operations using programmatic interfaces.

**The fundamental principle of Snowpark is to bring computation to the data rather than move data to the computation.**

[data-warehouse-diagram:sp-data-locality]

Snowpark can avoid unnecessary movement of intermediate datasets to external clusters when work stays in supported Snowflake execution. Examples assume named tables, schemas, roles and warehouses exist, with compatible types, privileges and package/runtime versions. They are independent teaching examples, not one deployment script. Monetary sums assume compatible currency/normalization, and customer joins require the intended source/tenant/version key.

### Common use cases

| Use case                   | Example                                                       |
| -------------------------- | ------------------------------------------------------------- |
| Data engineering           | Building bronze, silver and gold layer transformations        |
| ETL and ELT                | Cleansing, joining and aggregating large datasets             |
| Data quality               | Implementing reusable validation frameworks                   |
| Feature engineering        | Preparing features for machine learning models                |
| Custom business logic      | Implementing Python UDFs                                      |
| Pipeline automation        | Executing stored procedures through Snowflake Tasks           |
| Metadata-driven processing | Dynamically generating transformations for hundreds of tables |

## 2. How is Snowpark different from Apache Spark?

Although Snowpark and Apache Spark provide similar DataFrame programming interfaces, their underlying architectures are fundamentally different.

**Apache Spark is a general-purpose distributed data processing engine, whereas the native Snowpark API is a programming interface that leverages Snowflake's execution engine.**

Apache Spark applications typically run using a driver and distributed executors. Snowpark delegates relational processing to Snowflake virtual warehouses.

### Architectural differences

[data-warehouse-diagram:sp-engine-comparison]

### Detailed comparison

| Feature                   | Apache Spark                           | Snowpark                                                          |
| ------------------------- | -------------------------------------- | ----------------------------------------------------------------- |
| Primary purpose           | General-purpose distributed processing | Snowflake-native data processing                                  |
| Execution engine          | Spark engine                           | Snowflake engine                                                  |
| Languages                 | Python, Scala, Java, R, SQL            | Python, Scala, Java                                               |
| Query optimizer           | Catalyst                               | Snowflake optimizer                                               |
| Compute resources         | Drivers and executors                  | Virtual warehouses                                                |
| Storage                   | External storage systems               | Snowflake tables and supported external sources                   |
| Partition management      | Developer and engine controlled        | Primarily managed by Snowflake                                    |
| Memory management         | Configurable executor memory           | Managed warehouse resources                                       |
| Shuffle management        | Spark shuffle engine                   | Internal Snowflake execution engine                               |
| Lazy evaluation           | Supported                              | Supported                                                         |
| Caching                   | Memory and disk persistence            | Warehouse caching and table materialization                       |
| RDD support               | Yes, in classic Spark                  | No                                                                |
| Streaming                 | Structured Streaming                   | Snowflake-native incremental processing through separate features |
| Custom libraries          | Broad ecosystem                        | Subject to Snowflake runtime restrictions for server-side code    |
| Infrastructure management | Self-managed or managed Spark service  | Snowflake-managed                                                 |
| Cost model                | Infrastructure and platform charges    | Snowflake compute credits and storage                             |

### Example: Performing the same transformation

Suppose you want to calculate total revenue for every customer.

**PySpark:**

```python
from pyspark.sql import functions as F

result = (
    spark.read.parquet("s3://data-lake/orders/")
    .filter(F.col("status") == "COMPLETED")
    .groupBy("customer_id")
    .agg(F.sum("amount").alias("total_revenue"))
)

result.write.mode("overwrite").parquet(
    "s3://data-lake/customer_revenue/"
)
```

Spark reads the files, distributes processing among executors, performs aggregation and writes the output to S3.

**Snowpark:**

```python
from snowflake.snowpark import functions as F

result = (
    session.table("ORDERS")
    .filter(F.col("STATUS") == "COMPLETED")
    .group_by("CUSTOMER_ID")
    .agg(F.sum("AMOUNT").alias("TOTAL_REVENUE"))
)

result.write.mode("overwrite").save_as_table(
    "CUSTOMER_REVENUE"
)
```

Snowpark constructs a query representing the transformation. Snowflake performs the filtering, aggregation and table write.

The programming experience is similar, but the execution engine is different.

### Do Spark configurations apply to Snowpark?

No. Native Snowpark does not expose equivalent controls for configurations such as:

```properties
spark.executor.memory=16g
spark.executor.cores=4
spark.executor.instances=20
spark.sql.shuffle.partitions=200
spark.sql.adaptive.enabled=true
```

Instead, Snowpark performance tuning primarily involves Snowflake mechanisms:

| Spark optimization          | Snowpark optimization                              |
| --------------------------- | -------------------------------------------------- |
| Executor sizing             | Warehouse sizing                                   |
| Dynamic executor allocation | Warehouse scaling mechanisms                       |
| Partition pruning           | Micro-partition pruning                            |
| Repartitioning              | Clustering and data organization where appropriate |
| Broadcast join hints        | Snowflake optimizer decisions                      |
| Spark UI                    | Snowflake Query Profile                            |
| Executor spilling           | Local and remote spilling in Snowflake             |
| DataFrame persistence       | `cache_result()` or intermediate tables            |

These are conceptual counterparts rather than exact one-to-one equivalents.

## 3. Where does Snowpark code execute?

This is one of the most important Snowpark interview questions.

The answer depends on the type of code being executed.

**Not every line of Python code written using Snowpark automatically executes inside Snowflake.**

There are three primary execution patterns.

### 3.1 Client-side Snowpark application

A Snowpark application can run from a laptop, an Airflow worker, an EC2 instance, a Kubernetes container or a CI/CD pipeline.

Install the Snowpark library:

```bash
pip install snowflake-snowpark-python
```

Create a session:

```python
import os
from snowflake.snowpark import Session

connection_parameters = {
    "account": os.environ["SF_ACCOUNT"],
    "user": os.environ["SF_USER"],
    "authenticator": "SNOWFLAKE_JWT",
    "private_key_file": os.environ["SF_PRIVATE_KEY_FILE"],
    "role": "DATA_ENGINEER",
    "warehouse": "ETL_WH",
    "database": "ANALYTICS",
    "schema": "RAW"
}

session = Session.builder.configs(
    connection_parameters
).create()
```

The session example uses key-pair authentication rather than a long-lived password. Configure the registered public key, protected private-key file and any encrypted-key passphrase through your approved secret path. Use connector-version-compatible parameters and close the session after the example workload. See [Python connection authentication](https://docs.snowflake.com/en/developer-guide/python-connector/python-connector-connect).

Consider the following code:

```python
from snowflake.snowpark.functions import col

print("Pipeline started")

df = session.table("ORDERS")

filtered_df = df.filter(col("AMOUNT") > 1000)

result = filtered_df.count()

print(result)
```

| Operation                               | Execution location  |
| --------------------------------------- | ------------------- |
| Python `print()`                        | Client machine      |
| Creating DataFrame objects              | Client machine      |
| Constructing transformation expressions | Client machine      |
| Filtering table records                 | Snowflake warehouse |
| Counting records                        | Snowflake warehouse |
| Returning the final count               | Client machine      |

Even if the underlying table contains one billion rows, the client does not need to download one billion rows to calculate the count.

[data-warehouse-diagram:sp-client-boundary]

For count(), the scalar result and normal metadata return to the client. collect() and to_pandas() instead transfer their full selected results to the caller; ordinary client Python loops are not automatically distributed.

### 3.2 Snowpark stored procedures

Snowpark also allows you to deploy Python code as stored procedures inside Snowflake.

In this execution model, the Python handler itself executes within Snowflake, and DataFrame operations issued by the handler execute using Snowflake compute.

```sql
CREATE OR REPLACE PROCEDURE PROCESS_ORDERS()
RETURNS STRING
LANGUAGE PYTHON
RUNTIME_VERSION = '3.12'
PACKAGES = ('snowflake-snowpark-python')
HANDLER = 'main'
EXECUTE AS CALLER
AS
$$
from snowflake.snowpark.functions import col

def main(session):

    df = session.table("RAW.ORDERS")

    result = df.filter(
        col("STATUS") == "COMPLETED"
    )

    result.write.mode("overwrite").save_as_table(
        "CURATED.COMPLETED_ORDERS"
    )

    return "Pipeline completed successfully"
$$;
```

Execute the procedure:

```sql
CALL PROCESS_ORDERS();
```

Schedule it using a Snowflake Task:

```sql
CREATE OR REPLACE TASK PROCESS_ORDERS_TASK
    WAREHOUSE = ETL_WH
    SCHEDULE = '15 MINUTE'
AS
    CALL PROCESS_ORDERS();

ALTER TASK PROCESS_ORDERS_TASK RESUME;
```

[data-warehouse-diagram:sp-procedure-task]

This approach eliminates the need for a separate orchestration worker for this particular pipeline. Snowflake officially supports combining Python stored procedures and Tasks for in-platform data pipelines.

Full replacement is a demonstration. Overwrite can replace table objects or affect grants, dependencies and history depending on the API/options; it is not the same as a transactional update of selected rows. Prefer a tested target-preserving incremental write when required. The task and procedure need an explicit caller/owner-rights design, execution privileges and validated target access.

### 3.3 User-defined functions (UDFs)

Snowpark allows custom functions to be registered in Snowflake and executed against table data.

For example, suppose you want to classify transactions based on their amount.

```python
from snowflake.snowpark.functions import udf, col

@udf
def classify_transaction(amount: float) -> str:

    if amount is None:
        return "UNKNOWN"

    if amount >= 100000:
        return "HIGH"

    if amount >= 10000:
        return "MEDIUM"

    return "LOW"
```

Apply the UDF:

```python
df = session.table("TRANSACTIONS")

result = df.with_column(
    "RISK_CATEGORY",
    classify_transaction(col("AMOUNT"))
)

result.show()
```

The UDF handler runs in the Snowflake server-side runtime after an action invokes the expression. Registration needs an appropriate active session and privileges; packages and runtime restrictions apply. The float threshold example is illustrative, not a financial precision contract. Native NUMERIC/DECIMAL expressions are preferable when exact monetary boundaries matter.

However, this particular example would be better implemented using native conditional expressions:

```python
from snowflake.snowpark.functions import when, lit

result = df.with_column(
    "RISK_CATEGORY",
    when(col("AMOUNT").is_null(), lit("UNKNOWN"))
    .when(col("AMOUNT") >= 100000, lit("HIGH"))
    .when(col("AMOUNT") >= 10000, lit("MEDIUM"))
    .otherwise(lit("LOW"))
)
```

Native expressions generally avoid Python runtime invocation and serialization overhead.

### Execution location summary

| Component                                   | Execution location                  |
| ------------------------------------------- | ----------------------------------- |
| External Python application                 | Client environment                  |
| External application's loops and conditions | Client environment                  |
| Snowpark relational operations              | Snowflake warehouse                 |
| Python stored procedure handler             | Snowflake warehouse runtime         |
| Python UDF handler                          | Snowflake server-side runtime       |
| `collect()` results                         | Returned to calling environment     |
| `to_pandas()` results                       | Materialized in calling environment |
| `save_as_table()`                           | Snowflake warehouse                 |

## 4. How does lazy evaluation work in Snowpark?

Snowpark DataFrames use lazy evaluation, much like Apache Spark DataFrames.

When you define a transformation, Snowpark normally builds a representation of the requested computation instead of immediately processing the underlying records.

Actual relational execution is initiated when an action requires the result.

### Example

```python
from snowflake.snowpark.functions import col, sum

df = session.table("ORDERS")

filtered_df = df.filter(
    col("STATUS") == "COMPLETED"
)

selected_df = filtered_df.select(
    "CUSTOMER_ID",
    "AMOUNT"
)

aggregated_df = selected_df.group_by(
    "CUSTOMER_ID"
).agg(
    sum("AMOUNT").alias("TOTAL_REVENUE")
)
```

At this stage, the transformations have been defined, but the full data-processing query has not necessarily executed.

Now execute:

```python
aggregated_df.show()
```

This triggers computation.

[data-warehouse-diagram:sp-lazy-evaluation]

Conceptual evaluation boundary. DataFrame construction can issue metadata or auxiliary queries; the point is that defining transformations does not necessarily execute the full data-processing plan.

### Transformations versus actions

| Transformations (lazy) | Actions (trigger evaluation) |
| ---------------------- | ---------------------------- |
| `filter()`             | `collect()`                  |
| `select()`             | `show()`                     |
| `with_column()`        | `count()`                    |
| `join()`               | `first()`                    |
| `group_by().agg()`     | `to_pandas()`                |
| `sort()`               | `save_as_table()`            |
| `distinct()`           | `cache_result()`             |
| `limit()`              | `take()`                     |

### Why is lazy evaluation important?

Lazy evaluation allows Snowflake to optimize the entire relational expression instead of independently materializing each intermediate step.

For example:

```python
df = session.table("ORDERS")

df = df.select(
    "ORDER_ID",
    "CUSTOMER_ID",
    "AMOUNT",
    "STATUS"
)

df = df.filter(col("STATUS") == "COMPLETED")

df = df.filter(col("AMOUNT") > 1000)

df = df.select("CUSTOMER_ID", "AMOUNT")

df.show()
```

Snowpark can generate SQL equivalent to:

```sql
SELECT
    CUSTOMER_ID,
    AMOUNT
FROM ORDERS
WHERE STATUS = 'COMPLETED'
  AND AMOUNT > 1000;
```

This enables optimizations such as predicate pushdown, column pruning, expression simplification and avoiding unnecessary intermediate materialization.

### Does defining a DataFrame create a snapshot?

No. A DataFrame generally represents a query rather than a frozen copy of the data.

```python
df = session.table("ORDERS")

count_1 = df.count()

# Another transaction inserts records.

count_2 = df.count()
```

The two counts may differ because they represent separate query executions against potentially different committed table states.

[data-warehouse-diagram:sp-dataframe-snapshot]

A DataFrame variable is not a frozen snapshot. Materialize an appropriate stable result or use a supported retained Time Travel version when reproducibility is required.

### What happens when multiple actions are called?

```python
df.count()

df.show()

df.write.save_as_table("OUTPUT_TABLE")
```

These are separate actions and may cause the underlying plan to execute multiple times. Snowflake caching can help in eligible cases, but assigning a DataFrame to a Python variable does not automatically persist its results.

For expensive computations that are reused, consider:

```python
with df.cache_result() as cached_df:

    cached_df.count()

    cached_df.show()

    cached_df.write.mode("overwrite").save_as_table(
        "OUTPUT_TABLE"
    )
```

Snowpark materializes the cached result into a temporary table, rather than exposing Spark-style executor-memory persistence.

Materialization can reduce repeated computation but adds work and storage. cache_result() creates a temporary-table-backed result, not Spark executor-memory persistence. Do not introduce that DDL into an atomic stream-consuming DML transaction without validating the transaction semantics. See [Snowpark DataFrames](https://docs.snowflake.com/en/developer-guide/snowpark/python/working-with-dataframes).

## 5. How does Snowpark translate DataFrame operations into warehouse execution?

Consider a pipeline that joins customer and order tables and calculates customer revenue.

```python
from snowflake.snowpark.functions import col, sum

orders = session.table("ORDERS")
customers = session.table("CUSTOMERS")
completed_orders = orders.filter(col("STATUS") == "COMPLETED")
result = (
    completed_orders
    .join(
        customers,
        completed_orders["CUSTOMER_ID"] == customers["CUSTOMER_ID"],
    )
    .group_by(customers["COUNTRY"])
    .agg(sum(completed_orders["AMOUNT"]).alias("TOTAL_REVENUE"))
)
result.show()
```

### Internal execution flow

[data-warehouse-diagram:sp-query-execution]

### Step 1: Logical plan creation

Snowpark identifies the relationship between operations.

[data-warehouse-diagram:sp-logical-plan]

Conceptual relational dependencies, not the exact generated SQL or physical join strategy. The repaired example binds join expressions to the filtered orders DataFrame.

### Step 2: SQL generation

The native Snowpark DataFrame API generates SQL statements for relational processing.

The preceding operations are conceptually equivalent to:

```sql
SELECT
    C.COUNTRY,
    SUM(O.AMOUNT) AS TOTAL_REVENUE
FROM ORDERS O
JOIN CUSTOMERS C
    ON O.CUSTOMER_ID = C.CUSTOMER_ID
WHERE O.STATUS = 'COMPLETED'
GROUP BY C.COUNTRY;
```

Actual generated SQL may contain nested queries, aliases, temporary objects or additional statements, depending on the operations.

### Step 3: Snowflake query optimization

Snowflake's query optimizer determines how to execute the generated query.

It may perform optimizations involving:

- Micro-partition pruning.
- Column pruning.
- Predicate pushdown.
- Join ordering.
- Join strategy selection.
- Partial aggregations.
- Elimination of unnecessary operations.

Unlike Spark, you do not directly manage the physical partition count or executor-level shuffle configuration.

### Step 4: Distributed warehouse execution

Snowflake warehouse compute nodes read the relevant data, perform distributed joins and aggregations, exchange intermediate results when necessary, and produce the final dataset.

### Step 5: Result handling

The final result can be returned or persisted.

```python
# Return rows to the caller
result.collect()

# Display a limited number of rows
result.show()

# Persist the result inside Snowflake
result.write.mode("overwrite").save_as_table(
    "COUNTRY_REVENUE"
)
```

### How do you inspect generated queries?

Snowpark provides APIs to inspect the generated statements and explain the DataFrame.

```python
print(result.queries)

result.explain()
```

You can then inspect the actual execution through Snowsight Query History and Query Profile.

This is particularly useful when debugging complex Snowpark pipelines because a concise Python expression can sometimes generate complicated SQL.

## 6. When would you use Snowpark instead of SQL?

Snowpark does not replace SQL. In many cases, it provides a programmatic abstraction over SQL.

If a transformation can be expressed clearly using a short SQL statement, SQL is often the better option.

Snowpark becomes more valuable when software engineering abstractions, reusable modules, metadata-driven transformations or custom algorithms are required.

### 6.1 Metadata-driven ETL frameworks

Suppose you have 100 source tables, each requiring different validation rules, column selections and transformations.

Instead of maintaining 100 independent SQL scripts, you can build a reusable Snowpark framework.

```python
from snowflake.snowpark.functions import col

def process_table(session, config):

    df = session.table(config["source"])

    for column_name in config["required_columns"]:
        df = df.filter(
            col(column_name).is_not_null()
        )

    df = df.select(*config["output_columns"])

    df.write.mode("overwrite").save_as_table(
        config["target"]
    )
```

Configuration:

```python
pipeline_configs = [
    {
        "source": "RAW.CUSTOMERS",
        "target": "CURATED.CUSTOMERS",
        "required_columns": ["CUSTOMER_ID"],
        "output_columns": [
            "CUSTOMER_ID", "NAME", "COUNTRY"
        ]
    },
    {
        "source": "RAW.ORDERS",
        "target": "CURATED.ORDERS",
        "required_columns": [
            "ORDER_ID", "CUSTOMER_ID"
        ],
        "output_columns": [
            "ORDER_ID", "CUSTOMER_ID", "AMOUNT"
        ]
    }
]
```

Execute:

```python
for config in pipeline_configs:
    process_table(session, config)
```

This provides a common implementation for multiple tables and simplifies framework-level testing and maintenance.

For production, rejected records should normally be quarantined and audited instead of silently discarded.

### 6.2 Reusable data quality frameworks

You can dynamically generate validation expressions based on configuration.

```python
from snowflake.snowpark.functions import col, when, lit, sum, coalesce

def validate_not_null(df, columns):
    if not columns:
        raise ValueError("At least one validation column is required")
    checks = [
        coalesce(
            sum(when(col(c).is_null(), lit(1)).otherwise(lit(0))),
            lit(0),
        ).alias(f"{c}_NULL_COUNT")
        for c in columns
    ]
    return df.agg(*checks)
```

Usage:

```python
df = session.table("RAW.CUSTOMERS")

validation = validate_not_null(
    df,
    ["CUSTOMER_ID", "EMAIL", "COUNTRY"]
)

validation.show()
```

This constructs multiple checks programmatically and can evaluate them in a single aggregation instead of running a separate query for every column.

### 6.3 Complex business logic

Snowpark is useful when you need to construct transformation pipelines dynamically based on tenant configurations, processing dates, regulatory rules, source schemas or product types.

Python functions and classes make these abstractions easier to organize, especially when the processing logic is reused across multiple pipelines.

### 6.4 Machine learning and feature engineering

Snowpark can be used to prepare features such as:

- Customer transaction frequency.
- Average account balance.
- Historical payment behavior.
- Credit utilization.
- Rolling transaction amounts.
- Fraud detection features.

For example:

```python
from snowflake.snowpark.window import Window
from snowflake.snowpark.functions import col, avg

window = (
    Window.partition_by("CUSTOMER_ID")
    .order_by(col("TRANSACTION_TS"), col("TRANSACTION_ID"))
    .rows_between(-9, 0)
)

features = (
    session.table("TRANSACTIONS")
    .with_column(
        "AVG_LAST_10_TRANSACTIONS",
        avg("AMOUNT").over(window)
    )
)

features.write.mode("overwrite").save_as_table(
    "CUSTOMER_FEATURES"
)
```

The window covers the current transaction and up to nine preceding transactions.

Feature engineering can run directly through Snowpark. For model training, inference and model management, Snowflake also provides specialized Snowflake ML capabilities.

### 6.5 When SQL is better than Snowpark

| Requirement                              | Preferred approach            |
| ---------------------------------------- | ----------------------------- |
| Simple joins and aggregations            | SQL                           |
| BI dashboard queries                     | SQL                           |
| Standard dimensional modeling            | SQL or dbt                    |
| Straightforward incremental `MERGE`      | SQL                           |
| Declarative transformation pipelines     | SQL or Dynamic Tables         |
| Metadata-driven ETL framework            | Snowpark                      |
| Reusable Python transformation libraries | Snowpark                      |
| Complex procedural pipeline logic        | Snowpark stored procedures    |
| Custom Python algorithms                 | Snowpark UDFs where supported |
| Machine learning pipelines               | Snowpark with Snowflake ML    |

**Snowpark is not inherently faster than equivalent SQL.** If both generate effectively the same execution plan on the same warehouse, performance should generally be comparable.

## 7. When would an external Spark cluster be a better choice?

Snowpark is powerful, but it is not a universal replacement for Apache Spark.

### 7.1 Data primarily resides outside Snowflake

Consider an architecture where most enterprise data is stored in:

- Amazon S3.
- Apache Iceberg.
- Delta Lake.
- HDFS.
- Kafka.
- External databases.

If Snowflake is only one of several downstream consumers, Spark may be a better central processing engine.

Snowflake also supports external stages and Iceberg tables, so data residing outside Snowflake does not automatically rule out Snowpark. The deciding factor is where the broader processing ecosystem operates.

### 7.2 Continuous stateful stream processing

Apache Spark Structured Streaming is more appropriate when you require streaming features such as event-time processing, watermarks, stateful aggregations, stream-to-stream joins and checkpoint-based recovery.

For example:

```python
stream = (
    spark.readStream
    .format("kafka")
    .option(
        "kafka.bootstrap.servers",
        "kafka-broker:9092"
    )
    .option("subscribe", "transactions")
    .load()
)
```

Snowpark's native DataFrame API does not provide an equivalent general-purpose Structured Streaming execution engine.

Snowflake can implement near-real-time pipelines using Snowpipe Streaming, Streams, Tasks and Dynamic Tables, but their processing models differ from Spark Structured Streaming.

### 7.3 RDD-based or low-level distributed processing

Spark is preferable when the workload needs operations such as:

```python
rdd.mapPartitions(custom_processing)

rdd.reduceByKey(custom_aggregation)

rdd.repartition(500)
```

These operations give developers low-level control over distributed processing.

Snowpark is primarily designed around relational operations, rather than arbitrary executor-level transformations.

### 7.4 Custom infrastructure and resource requirements

An external Spark environment may be better if you require:

- Specialized hardware and instance selection.
- Custom JVM or native dependencies.
- Detailed executor-memory configuration.
- Custom partitioning strategies.
- Specialized distributed libraries.
- Extensive network connectivity.
- Open-source framework portability.
- Spot-instance pricing strategies.

Snowflake provides additional options such as Snowpark-optimized warehouses and Snowpark Container Services, but these are different compute models and should be evaluated independently.

### 7.5 Open lakehouse architectures

Suppose an organization uses Apache Iceberg as its central storage format and has multiple query engines accessing the same datasets:

[data-warehouse-diagram:sf-lakehouse-multi-engine]

Spark may be more appropriate for centralized transformations because the organization wants its processing framework to remain independent of a particular warehouse vendor.

### 7.6 Cost-sensitive large-scale batch workloads

Suppose you process 10 TB of raw data every night.

Spark running on transient EMR clusters with Spot Instances may be less expensive than a large Snowflake warehouse for certain workloads.

However, this is not guaranteed. You must account for:

- Compute runtime.
- Platform charges.
- Data transfer.
- Temporary storage.
- Cluster startup overhead.
- Engineering and maintenance costs.
- Failed job recovery.
- Required processing SLA.

A cheaper compute engine is not necessarily a cheaper end-to-end pipeline.

## 8. Snowpark vs Snowflake Connector for Spark vs Snowpark Connect for Spark

[data-warehouse-diagram:sp-integration-options]

These execution models must be evaluated separately; a familiar API does not imply the same backend, compatibility or data movement.

| Feature                     | Native Snowpark             | Spark Connector                       | Snowpark Connect for Spark                          |
| --------------------------- | --------------------------- | ------------------------------------- | --------------------------------------------------- |
| Programming API             | Snowpark DataFrame          | Spark DataFrame                       | Supported Spark APIs                                |
| Primary engine              | Snowflake                   | Spark and Snowflake                   | Snowflake                                           |
| External Spark cluster      | Not required                | Normally required for Spark execution | Not required for supported execution                |
| Query pushdown              | Native relational execution | Supported operations                  | Supported Spark operations translated for Snowflake |
| Existing PySpark code reuse | Requires adaptation         | High                                  | High for compatible workloads                       |
| Full Spark compatibility    | No                          | Classic Spark environment retained    | No                                                  |

### Snowflake Connector for Spark

A conventional PySpark application can read Snowflake tables using the connector:

```python
df = (
    spark.read
    .format("net.snowflake.spark.snowflake")
    .options(**sf_options)
    .option("dbtable", "ORDERS")
    .load()
)
```

Supported portions of the execution plan may be pushed to Snowflake. Operations that cannot be pushed down may execute in the Spark environment, requiring data transfer.

### Snowpark Connect for Apache Spark

Snowpark Connect allows supported Spark DataFrame workloads to execute using Snowflake's engine while retaining familiar Spark programming interfaces.

This can significantly reduce migration effort for existing PySpark pipelines.

Compatibility is incomplete. Check current supported APIs, type/semantic differences and [Snowpark Connect limitations](https://docs.snowflake.com/en/developer-guide/snowpark-connect/snowpark-connect-limitations). RDD and Structured Streaming workloads are not generally handled by rewriting the connection alone.

Therefore, having existing PySpark code is no longer, by itself, sufficient justification for maintaining a separate Spark cluster.

## 9. How would you implement a production Snowpark pipeline?

Consider a financial services company processing loan repayment transactions.

### Business requirements

| Requirement            | Example                                  |
| ---------------------- | ---------------------------------------- |
| Source                 | Loan repayment transactions              |
| Daily volume           | 100 million records                      |
| Processing SLA         | 15 minutes                               |
| Transformations        | Validation, deduplication and enrichment |
| Target                 | Curated repayment table                  |
| Incremental processing | Inserts and updates                      |
| Governance             | Financial data access controls           |
| Recovery               | Safe, idempotent retries                 |

### Proposed architecture

[data-warehouse-diagram:sp-production-pipeline]

The 100-million-record/day and 15-minute SLA figures are requirements to benchmark, not demonstrated capacity. The snippets below show transformation pieces; rejection persistence, conflict detection, transaction assembly, audit and recovery still require implementation.

### Step 1: Create a dedicated warehouse

```sql
CREATE WAREHOUSE IF NOT EXISTS SNOWPARK_ETL_WH
    WAREHOUSE_SIZE = 'MEDIUM'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE;
```

A Medium warehouse is an illustrative starting configuration, not a validated sizing recommendation for the given workload.

### Step 2: Read and validate data

Assume the source contains append-only repayment events, including correction events, with a deterministic source sequence number.

```python
from snowflake.snowpark.functions import col

df = session.table("RAW.REPAYMENT_STREAM")
ordering_is_valid = (
    col("REPAYMENT_ID").is_not_null()
    & col("SOURCE_SEQUENCE").is_not_null()
    & col("EVENT_ID").is_not_null()
)
orderable_df = df.filter(ordering_is_valid)
invalid_order_df = df.filter(~ordering_is_valid)
business_is_valid = (
    col("LOAN_ID").is_not_null()
    & col("AMOUNT").is_not_null()
    & (col("AMOUNT") > 0)
)
```

### Step 3: Deduplicate records

```python
from snowflake.snowpark.window import Window
from snowflake.snowpark.functions import row_number

window = (
    Window.partition_by("REPAYMENT_ID")
    .order_by(
        col("SOURCE_SEQUENCE").desc(),
        col("EVENT_ID").desc()
    )
)

latest_df = (
    orderable_df
    .with_column("RN", row_number().over(window))
    .filter(col("RN") == 1)
    .drop("RN")
)

dedup_df = latest_df.filter(business_is_valid)
invalid_latest_df = latest_df.filter(~business_is_valid)
```

[data-warehouse-diagram:sp-repayment-replay]

Ordering-valid events are ranked before business-value validation. This avoids silently applying an older valid correction when the newest event has an invalid amount or loan reference. Persist both rejected sets before advancing the stream. Conflicting payloads with the same key/source sequence need prior quarantine; EVENT_ID is only a stable tie-breaker for an otherwise valid source ordering contract.

### Step 4: Merge into the target

Snowpark provides table-level DML APIs, including `merge()`.

```python
from snowflake.snowpark.functions import (
    when_matched,
    when_not_matched
)

target = session.table("CURATED.REPAYMENTS")

target.merge(
    dedup_df,

    target["REPAYMENT_ID"] ==
    dedup_df["REPAYMENT_ID"],

    [
        when_matched(
            dedup_df["SOURCE_SEQUENCE"] >
            target["SOURCE_SEQUENCE"]
        ).update({
            "LOAN_ID": dedup_df["LOAN_ID"],
            "AMOUNT": dedup_df["AMOUNT"],
            "SOURCE_SEQUENCE":
                dedup_df["SOURCE_SEQUENCE"],
            "UPDATED_AT": dedup_df["UPDATED_AT"]
        }),

        when_not_matched().insert({
            "REPAYMENT_ID": dedup_df["REPAYMENT_ID"],
            "LOAN_ID": dedup_df["LOAN_ID"],
            "AMOUNT": dedup_df["AMOUNT"],
            "SOURCE_SEQUENCE":
                dedup_df["SOURCE_SEQUENCE"],
            "UPDATED_AT": dedup_df["UPDATED_AT"]
        })
    ],
    block=True,
)
```

A newer accepted source sequence can update the target; the example now updates LOAN_ID as well as amount/version/timestamp and waits for merge completion explicitly. Enforce target key uniqueness and one authoritative writer (or appropriate concurrency control). Include tenant/source identity in the key when IDs are not global. This insert/update model does not implement physical delete/tombstone recovery.

### Step 5: Ensure transactional consistency

A production implementation should handle target writes, rejected records and audit updates within an appropriate transaction boundary.

[data-warehouse-diagram:sp-transaction-boundary]

Conceptual transaction skeleton (the named functions still need implementation):

```python
session.sql("BEGIN").collect()

try:

    process_repayment_changes(session)

    write_audit_metrics(session)

    session.sql("COMMIT").collect()

except Exception:

    session.sql("ROLLBACK").collect()

    raise
```

A SELECT from a stream does not itself advance the offset. A committed stream-consuming DML can advance it past the selected change set, including rejected rows filtered out of target writes. Put accepted/rejected/audit DML in one appropriate same-session transaction and preserve all required rejects. Use separate streams for independent consumers. See [stream transaction behavior](https://docs.snowflake.com/en/user-guide/streams-intro).

Avoid DDL, overwrite/materialization operations with implicit commits, and unawaited asynchronous actions inside that atomic DML boundary. Begin/commit/rollback must be scoped consistently with the stored procedure or caller; do not assume the generic skeleton can cross procedure transaction scopes.

The code above is an illustrative implementation, not a complete deployable CDC framework. It assumes append-only repayment events, non-null ordering fields and a pre-created append-only stream. Physical deletes, rejected-record persistence and complete audit logic would require additional implementation.

## 10. Snowpark production performance considerations

### 10.1 Avoid collecting large datasets

Bad:

```python
df = session.table("TRANSACTIONS")

rows = df.collect()

for row in rows:
    process(row)
```

[data-warehouse-diagram:sp-return-vs-write]

Collecting all result rows can exhaust the calling environment, whether that caller is an external application or a stored-procedure handler. A generator/local iterator can reduce peak caller memory but does not remove transfer or per-row processing cost.

Better:

```python
result = (
    session.table("TRANSACTIONS")
    .filter(col("AMOUNT") > 10000)
)

result.write.mode("overwrite").save_as_table(
    "HIGH_VALUE_TRANSACTIONS"
)
```

### 10.2 Avoid row-by-row SQL execution

Bad:

```python
customers = session.table("CUSTOMERS").collect()

for customer in customers:
    session.sql(
        "SELECT COUNT(*) FROM ORDERS "
        "WHERE CUSTOMER_ID = ?",
        params=[customer["CUSTOMER_ID"]]
    ).collect()
```

For one million customers, this could generate one million queries.

Better:

```python
from snowflake.snowpark.functions import col, count, lit, coalesce

customers = session.table("CUSTOMERS").select("CUSTOMER_ID")
order_counts = (
    session.table("ORDERS")
    .group_by("CUSTOMER_ID")
    .agg(count(lit(1)).alias("ORDER_COUNT"))
)
result = (
    customers.join(order_counts, "CUSTOMER_ID", "left")
    .select(
        "CUSTOMER_ID",
        coalesce(col("ORDER_COUNT"), lit(0)).alias("ORDER_COUNT"),
    )
)
```

The repaired set-based example left-joins order counts to CUSTOMERS, preserving customers with zero orders as the original per-customer COUNT did. Confirm customer-key grain and any tenant scope so the optimization preserves business results.

### 10.3 Prefer native functions over Python UDFs

Use the following preference order:

[data-warehouse-diagram:sp-expression-preference]

A qualitative starting preference for warehouse-centric processing, not a benchmark guarantee.

Python UDFs may introduce serialization overhead, memory constraints and package-management requirements.

### 10.4 Avoid unnecessarily complex query plans

Repeatedly chaining hundreds of `with_column()` operations can create complex generated query plans.

Where appropriate, combine independent expressions using `select()` or materialize heavily reused intermediate results.

Inspect generated SQL using:

```python
df.explain()
```

### 10.5 Choose the appropriate warehouse

Standard virtual warehouses are generally appropriate for SQL-like transformations.

Snowpark-optimized warehouses provide additional memory resources for workloads such as memory-intensive Python execution, certain UDF or UDTF workloads and ML training.

[data-warehouse-diagram:sp-runtime-choice]

The Snowpark API does not by itself require a Snowpark-optimized warehouse. Benchmark the actual relational, Python/ML or container workload and validate the corresponding runtime/package/network constraints.

### 10.6 Monitor execution

Set query tags to identify pipeline executions.

```python
session.query_tag = "pipeline=repayments;layer=curated"
```

Monitor queries through Snowflake Query History:

```sql
SELECT
    QUERY_ID,
    QUERY_TAG,
    TOTAL_ELAPSED_TIME,
    COMPILATION_TIME,
    EXECUTION_TIME,
    BYTES_SCANNED,
    PARTITIONS_SCANNED,
    PARTITIONS_TOTAL,
    BYTES_SPILLED_TO_LOCAL_STORAGE,
    BYTES_SPILLED_TO_REMOTE_STORAGE
FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
WHERE QUERY_TAG LIKE '%pipeline=repayments%'
  AND START_TIME >= DATEADD('day', -7, CURRENT_TIMESTAMP())
ORDER BY START_TIME DESC;
```

Account Usage views can have reporting latency, so use more immediate monitoring interfaces where necessary.

### 10.7 Security and governance

Production Snowpark deployments should follow the same governance principles as SQL workloads:

| Area                    | Production practice                           |
| ----------------------- | --------------------------------------------- |
| Authentication          | Key-pair, OAuth or workload identity          |
| Authorization           | Least-privilege service roles                 |
| Sensitive data          | Masking and row access policies               |
| Stored procedures       | Explicit owner-rights or caller-rights design |
| Python dependencies     | Pin and validate package versions             |
| External network access | Approved external access integrations         |
| Audit                   | Query tags and execution history              |
| Deployment              | Version-controlled CI/CD                      |
| Testing                 | Unit tests and Snowflake integration tests    |
| Development             | Isolated schemas or zero-copy clones          |

## 11. Snowpark vs Spark cost comparison

Consider an illustrative scenario:

You have a 5 TB dataset already stored in Snowflake and need to execute a daily transformation.

### Worked cost comparison

[data-warehouse-diagram:sp-cost-comparison]

The following explicit hypothetical assumptions produce the estimated totals; they are explanatory inputs, not measured vendor quotes:

| Assumption | Snowpark model | External Spark model |
| --- | --- | --- |
| Successful runs/month | 30 | 30 |
| Runtime/run | 1 hour | 1 hour |
| Compute rate | 8 credits/hour at USD 3/credit | USD 30/cluster-hour |
| Other included cost/run | USD 0 in this simplified model | USD 5 |
| Monthly total | 30 × 1 × 8 × USD 3 = USD 720 | 30 × (USD 30 + USD 5) = USD 1,050 |

Difference: USD 330/month, or about 31.4% of the Spark-model total. Storage, engineering, transfer, retries and startup/minimum billing are excluded unless explicitly included in these inputs. Data locality and equivalent output requirements must be preserved in a real benchmark.

In a real evaluation, benchmark both solutions using representative data, equivalent transformation logic and identical output requirements.

Measure cost per successful execution rather than simply comparing hourly compute prices.

## 12. How do you decide between SQL, Snowpark and Apache Spark?

### Real-world decision matrix

| Scenario                                                | Preferred technology                |
| ------------------------------------------------------- | ----------------------------------- |
| Transform 50 Snowflake tables using standard joins      | SQL/dbt                             |
| Build a configurable framework for 500 Snowflake tables | Snowpark                            |
| Process Kafka events with stateful windowing            | Spark Structured Streaming or Flink |
| Calculate financial KPIs inside Snowflake               | SQL                                 |
| Build reusable financial data quality libraries         | Snowpark                            |
| Process 20 TB of Iceberg data for multiple consumers    | Evaluate Spark                      |
| Execute custom Python logic against Snowflake data      | Snowpark                            |
| Migrate compatible PySpark transformations to Snowflake | Snowpark Connect for Spark          |
| Run RDD-based distributed algorithms                    | Apache Spark                        |
| Build Snowflake-native feature engineering pipelines    | Snowpark                            |

## 13. Advantages and limitations of Snowpark

| Advantages                                | Limitations                             |
| ----------------------------------------- | --------------------------------------- |
| Reduces unnecessary data movement         | Greater Snowflake platform dependency   |
| No separate Spark cluster required        | Less low-level execution control        |
| Managed distributed computation           | Not a general-purpose Spark replacement |
| Familiar DataFrame interface              | Native API differs from PySpark         |
| Integrates with Snowflake governance      | Server-side runtime restrictions        |
| Supports reusable Python frameworks       | Python UDFs can introduce overhead      |
| Integrates with Tasks and Streams         | Warehouse credits can become expensive  |
| Simplifies warehouse-centric architecture | Generated SQL may become complex        |
| Supports in-platform feature engineering  | No native Spark RDD processing model    |

## 14. Common interview follow-up questions

| Question                                                       | Answer                                                                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Is Snowpark built on Apache Spark?                             | No. Native Snowpark leverages Snowflake's execution engine.                                                  |
| Does Snowpark download the entire table?                       | No, unless an operation explicitly retrieves the complete dataset.                                           |
| Does Snowpark require a virtual warehouse?                     | Ordinary warehouse-backed DataFrame processing requires Snowflake compute, but not a separate Spark cluster. |
| Is Snowpark faster than SQL?                                   | Not inherently. Performance depends on the resulting execution plan.                                         |
| Can Snowpark execute SQL directly?                             | Yes, using `session.sql()`.                                                                                  |
| Does Snowpark support lazy evaluation?                         | Yes, for native DataFrame transformations.                                                                   |
| Does `collect()` trigger execution?                            | Yes, and it returns the resulting rows to the caller.                                                        |
| Can Snowpark run inside Airflow?                               | Yes. Airflow can execute Snowpark client applications or invoke stored procedures.                           |
| Can Snowpark replace dbt?                                      | For some transformations, but dbt provides additional modeling, dependency and testing conventions.          |
| Can Snowpark handle billions of records?                       | Yes, when processing remains in appropriately sized Snowflake compute.                                       |
| Does Snowpark automatically distribute arbitrary Python loops? | No.                                                                                                          |
| Does Snowpark require a Snowpark-optimized warehouse?          | No.                                                                                                          |
| Can Snowpark implement CDC?                                    | Yes, in combination with Streams, Tasks and transactional DML.                                               |
| Does Snowpark expose shuffle partition settings?               | No, not like native Apache Spark.                                                                            |
| Can Snowpark access external data?                             | Yes, through supported external storage and connectivity mechanisms.                                         |

## 15. Final interview-ready answer

Snowpark is Snowflake's developer framework that enables data engineers and data scientists to build data processing applications using Python, Scala and Java. It provides a DataFrame API similar to Apache Spark, but instead of relying on an external distributed processing engine, native Snowpark leverages Snowflake's execution engine.

Snowpark uses lazy evaluation. When we define operations such as filtering, joining and aggregating, Snowpark constructs a logical representation of the computation. When an action such as `collect()`, `count()` or `save_as_table()` is called, it generates and submits the necessary SQL statements to Snowflake. Snowflake then optimizes the query and executes it using its distributed warehouse resources.

Snowpark applications can run externally, with relational operations pushed to Snowflake, or be deployed as stored procedures and UDFs for server-side execution. This reduces unnecessary data movement and simplifies infrastructure management.

I would choose Snowpark for metadata-driven ETL frameworks, reusable transformation libraries, complex business logic, data quality frameworks and machine learning feature engineering when the data primarily resides in Snowflake.

For straightforward relational transformations, I would prefer SQL because it is simpler and generally provides equivalent execution performance.

I would choose an external Apache Spark cluster when the workload requires continuous stateful stream processing, RDD-based transformations, custom distributed computation, extensive external integrations or a vendor-independent lakehouse architecture.

Ultimately, the decision should depend on data locality, processing requirements, execution cost, governance, operational complexity and portability—not merely the similarity between the Snowpark and Spark DataFrame APIs.

### Official documentation

- [Snowpark API overview](https://docs.snowflake.com/en/developer-guide/snowpark/index)
- [Working with Snowpark DataFrames](https://docs.snowflake.com/en/developer-guide/snowpark/python/working-with-dataframes)
- [Creating Python stored procedures](https://docs.snowflake.com/en/developer-guide/snowpark/python/creating-sprocs)
- [Snowpark-optimized warehouses](https://docs.snowflake.com/en/user-guide/warehouses-snowpark-optimized)
- [Snowpark Connect for Apache Spark](https://docs.snowflake.com/en/developer-guide/snowpark-connect/snowpark-connect-overview)
- [Apache Spark cluster architecture](https://spark.apache.org/docs/latest/cluster-overview.html)

The examples are illustrative and have not been executed against a live Snowflake or Spark environment.
