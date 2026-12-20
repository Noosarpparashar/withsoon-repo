# How would you integrate Redshift with AWS Glue, Spark, and Amazon EMR?

Use Spark in AWS Glue or Amazon EMR for distributed transformations, S3 with COPY/UNLOAD for bulk data exchange, and Redshift for analytical serving.

## 1. Overview

Amazon Redshift is a massively parallel processing (MPP) data warehouse, while Apache Spark is a distributed data processing engine designed for large-scale transformations, data engineering, streaming, and machine learning.

AWS Glue and Amazon EMR provide managed environments for running Apache Spark workloads.

Integrating these technologies allows organizations to build scalable data pipelines in which Spark performs complex transformations and Redshift serves analytical and business intelligence workloads.

| Technology      | Primary responsibility                                                 |
| --------------- | ---------------------------------------------------------------------- |
| Amazon S3       | Raw, processed and intermediate data storage                           |
| Apache Spark    | Distributed data processing                                            |
| AWS Glue        | Managed ETL, metadata catalog and data integration                     |
| Amazon EMR      | Distributed processing with greater infrastructure and runtime control |
| Amazon Redshift | Analytical queries, reporting and data warehousing                     |
| AWS IAM         | Authentication and authorization                                       |
| Apache Airflow  | Pipeline orchestration and dependency management                       |

AWS provides [native Amazon Redshift integration for Apache Spark](https://docs.aws.amazon.com/redshift/latest/mgmt/spark-redshift-connector.html), included in supported AWS Glue and Amazon EMR releases. It supports both Redshift provisioned and Redshift Serverless, IAM-based authentication, bulk data transfers and query pushdown.

## 2. High-level integration architecture

[data-warehouse-diagram:redshift-spark-exchange]

Consider an e-commerce company processing 1 TB of transactional data every day.

The pipeline works as follows:

1. Transactional data is ingested into Amazon S3.
2. AWS Glue or EMR launches a Spark job.
3. Spark reads, cleans, joins, transforms and deduplicates the data.
4. Spark writes transformed data into intermediate S3 files.
5. The connector submits a `COPY` command to Redshift.
6. Redshift loads the files using parallel processing.
7. Warehouse-native SQL performs incremental merges and business aggregations.
8. BI applications consume the curated data.

The important architectural principle is to separate **distributed data processing, bulk data movement and analytical serving**.

## 3. Different ways to write Spark DataFrames into Redshift

There are four major approaches.

| Approach                    | Transfer mechanism                     | Best use case                   |
| --------------------------- | -------------------------------------- | ------------------------------- |
| Spark JDBC writer           | Batched SQL INSERT                     | Small datasets                  |
| Redshift Spark connector    | S3 + COPY                              | Large-scale Spark workloads     |
| AWS Glue Redshift connector | S3 + COPY                              | Managed ETL pipelines           |
| Manual S3 + COPY            | Explicit file staging and bulk loading | Enterprise ingestion frameworks |

### 3.1 Using the Spark JDBC writer

Apache Spark provides native JDBC functionality for writing DataFrames into relational databases.

```python
(
    df.write
    .format("jdbc")
    .option("url", "jdbc:redshift://redshift-endpoint:5439/warehouse")
    .option("dbtable", "public.customers")
    .option("user", db_user)
    .option("password", db_password)
    .option("driver", "com.amazon.redshift.jdbc.Driver")
    .option("batchsize", "5000")
    .option("numPartitions", "4")
    .mode("append")
    .save()
)
```

Here, `db_user` and `db_password` should be retrieved securely rather than hardcoded.

#### How it works internally

Spark divides the DataFrame into partitions. Each active writer task generally:

1. Establishes a JDBC connection.
2. Creates a prepared INSERT statement.
3. Converts Spark records into JDBC-compatible values.
4. Sends records in batches.
5. Commits its database transaction.
6. Closes the JDBC connection.

`batchsize` determines the number of records sent in a JDBC batch, while `numPartitions` limits write parallelism and therefore concurrent database connections.

#### Advantages

- Simple implementation.
- No intermediate S3 staging requirement.
- Compatible with standard JDBC interfaces.
- Useful for small tables and operational metadata.
- Suitable for low-volume data transfers.

#### Disadvantages

- Higher SQL and network overhead.
- Excessive partitions can create too many database connections.
- Does not exploit Redshift's bulk loading architecture as effectively as COPY.
- Parallel Spark tasks may commit independently.
- Retrying failed Spark tasks can introduce duplicate records.
- Poor choice for hundreds of gigabytes or terabytes.

**Production recommendation:** Limit JDBC-based DataFrame writes to relatively small datasets unless benchmarking demonstrates acceptable performance.

### 3.2 Using the Amazon Redshift Spark connector

This is generally the preferred approach for large-scale Spark-to-Redshift data transfers.

AWS provides native integration in AWS Glue 4.0 and later and Amazon EMR 6.9.0 and later, subject to the supported runtime configuration.

#### PySpark implementation

```python
redshift_url = (
    "jdbc:redshift:iam://"
    "redshift-endpoint:5439/warehouse"
)
redshift_role = (
    "arn:aws:iam::123456789012:role/RedshiftS3AccessRole"
)

(
    df.write
    .format("io.github.spark_redshift_community.spark.redshift")
    .option("url", redshift_url)
    .option("dbtable", "staging.orders")
    .option("tempdir", "s3://warehouse-staging/orders/")
    .option("aws_iam_role", redshift_role)
    .option("include_column_list", "true")
    .mode("append")
    .save()
)
```

#### Important connector configurations

| Configuration         | Purpose                                     |
| --------------------- | ------------------------------------------- |
| `url`                 | Redshift JDBC connection URL                |
| `dbtable`             | Target schema and table                     |
| `tempdir`             | Intermediate S3 staging location            |
| `aws_iam_role`        | IAM role used by Redshift to access S3      |
| `tempformat`          | Intermediate write file format              |
| `diststyle`           | Distribution style for newly created tables |
| `distkey`             | Distribution key for newly created tables   |
| `sortkeyspec`         | Sort key definition                         |
| `preactions`          | SQL commands before loading                 |
| `postactions`         | SQL commands after loading                  |
| `extracopyoptions`    | Additional COPY parameters                  |
| `include_column_list` | Generate a target column list for COPY      |
| `autopushdown`        | Enable supported query pushdown             |

#### Internal execution flow

The connector performs the following operations:

1. Inspects the Spark DataFrame schema.
2. Establishes database connectivity.
3. Writes DataFrame partitions into intermediate S3 files.
4. Creates the destination table if necessary.
5. Generates and submits a COPY command through JDBC.
6. Redshift loads the staged files using parallel processing.
7. The connector handles the relevant transaction and post-load operations.

The fundamental advantage is that hundreds of gigabytes of records do not need to pass through JDBC connections as individual INSERT operations.

#### Advantages

- High-throughput bulk ingestion.
- Integration with Spark's distributed execution model.
- IAM-based authentication.
- Automatic SQL generation.
- Configurable staging formats.
- Supported query pushdown when reading Redshift tables.
- Reduced database connection pressure compared with parallel JDBC inserts.

#### Production considerations

Precreate important fact and dimension tables rather than relying entirely on automatic schema generation. Explicitly manage decimal precision, VARCHAR lengths, distribution keys, sort keys and column compression.

Also, do not assume that `mode("append")` provides exactly-once ingestion. Retrying a successfully committed job can append the same data again.

### 3.3 Using the AWS Glue Redshift connector

AWS Glue provides Redshift-specific integration through its DynamicFrame APIs.

A DynamicFrame is a Glue-specific distributed data structure that provides capabilities useful for ETL workloads, including handling inconsistent source schemas.

#### Step 1: Create a Glue connection

In the AWS Glue console:

- Create an Amazon Redshift connection.
- Specify the database endpoint and database name.
- Configure authentication.
- Select the VPC, subnet and security groups.
- Test the connection.
- Associate the connection with the Glue job.

Assume the connection is named `production-redshift`.

#### Step 2: Write the transformed DataFrame

```python
from awsglue.dynamicframe import DynamicFrame

orders_dynamic_frame = DynamicFrame.fromDF(
    df, glueContext, "orders_dynamic_frame"
)
glueContext.write_dynamic_frame.from_jdbc_conf(
    frame=orders_dynamic_frame,
    catalog_connection="production-redshift",
    connection_options={
        "database": "warehouse",
        "dbtable": "staging.orders",
        "aws_iam_role": (
            "arn:aws:iam::123456789012:role/RedshiftS3AccessRole"
        ),
    },
    redshift_tmp_dir="s3://warehouse-staging/glue/orders/",
)
```

Although the method is named `from_jdbc_conf`, Glue's Redshift-specific integration uses S3 and bulk loading rather than simply inserting every record over JDBC. See the [Glue Redshift connection guide](https://docs.aws.amazon.com/glue/latest/dg/aws-glue-programming-etl-connect-redshift-home.html).

#### Glue DataFrame vs DynamicFrame

| Feature                  | DataFrame                     | DynamicFrame                          |
| ------------------------ | ----------------------------- | ------------------------------------- |
| API                      | Apache Spark                  | AWS Glue                              |
| Schema                   | Structured Spark schema       | Supports flexible schema handling     |
| Portability              | High                          | Glue-specific                         |
| Spark SQL                | Native                        | Convert to DataFrame                  |
| Glue Catalog integration | Available                     | Native Glue integration               |
| Best use                 | Complex Spark transformations | Managed ETL and heterogeneous sources |

A common approach is:

```python
dynamic_frame = glueContext.create_dynamic_frame.from_catalog(
    database="raw_catalog",
    table_name="orders",
)
df = dynamic_frame.toDF()

# This example assumes repeated order IDs have identical business payloads.
# For changing order state, select a deterministic source version instead.
transformed_df = df.dropDuplicates(["order_id"])
output = DynamicFrame.fromDF(transformed_df, glueContext, "output")
# Write output to Redshift using the configured Glue connection.
```

This combines Glue's catalog integration with Spark's transformation capabilities.

### 3.4 Writing to S3 and executing COPY manually

For enterprise ingestion frameworks, I often prefer explicitly separating file generation from database ingestion.

This provides greater control over batch recovery, observability, schema validation and transaction boundaries.

#### Step 1: Spark writes transformed data to S3

```python
batch_id = "orders_20261209_0100"
output_path = f"s3://warehouse-staging/orders/{batch_id}/"

(
    df.select(
        "order_id",
        "customer_id",
        "order_timestamp",
        "order_amount",
    )
    .repartition(128)
    .write
    .mode("overwrite")
    .option("compression", "snappy")
    .parquet(output_path)
)
```

#### Step 2: Create the Redshift staging table

```sql
CREATE TABLE staging.orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_timestamp TIMESTAMP,
    order_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id)
SORTKEY(order_timestamp);
```

#### Step 3: Execute COPY

```sql
COPY staging.orders
FROM 's3://warehouse-staging/orders/orders_20261209_0100/'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftS3AccessRole'
FORMAT AS PARQUET;
```

For Parquet loads, ensure source column ordering and target column ordering are compatible, in addition to ensuring compatible data types.

#### Step 4: Merge into the target table

```sql
MERGE INTO warehouse.fact_orders
USING staging.orders AS source

ON fact_orders.order_id = source.order_id

WHEN MATCHED THEN
    UPDATE SET
        customer_id = source.customer_id,
        order_timestamp = source.order_timestamp,
        order_amount = source.order_amount

WHEN NOT MATCHED THEN
    INSERT (
        order_id,
        customer_id,
        order_timestamp,
        order_amount
    )
    VALUES (
        source.order_id,
        source.customer_id,
        source.order_timestamp,
        source.order_amount
    );
```

The source must contain at most one relevant row per target key. For CDC workloads, include a source version or sequence number to prevent older events from overwriting newer records.

#### Executing COPY from Python

The COPY command can be submitted through:

- Redshift JDBC driver.
- Redshift Python connector.
- Amazon Redshift Data API.
- Airflow Redshift operators.
- A separate ingestion service.

#### Advantages and disadvantages

| Advantages                             | Disadvantages                 |
| -------------------------------------- | ----------------------------- |
| Independent Spark and Redshift retries | Additional orchestration      |
| Greater control over file formats      | More implementation effort    |
| Easier reconciliation                  | Staging storage costs         |
| Reusable staged data                   | Requires lifecycle management |
| Explicit transaction management        | Requires metadata tracking    |
| Manifest-based ingestion               | More components to monitor    |

This architecture is especially useful for financial warehouses, historical backfills and CDC pipelines.

## 4. Why does the connector use S3 as an intermediate staging location?

S3 acts as a high-throughput, distributed data exchange layer between Spark and Redshift.

Spark and Redshift are both distributed systems, but they have independent execution architectures. Sending records through JDBC does not efficiently connect those distributed architectures.

### 4.1 Parallelism at both ends

Spark can write hundreds of files concurrently through its executors.

Redshift can then read those files concurrently through its parallel loading engine.

| Transfer pattern | Execution |
| --- | --- |
| Direct JDBC | Spark tasks send row batches; SQL processing and connections add overhead |
| S3 bulk exchange | Spark writes files in parallel; Redshift loads those files in parallel |

### 4.2 Reduced JDBC overhead

Suppose a DataFrame contains one billion records.

With a JDBC batch size of 5,000:

**1,000,000,000 records / 5,000 records per batch = 200,000 JDBC batches.**

Approximately 200,000 JDBC batches would be required.

Using S3 and COPY, Spark can generate a collection of large files and Redshift can ingest them through a single COPY command.

The actual number of network requests depends on the implementation, but the difference in database SQL-processing overhead is substantial.

### 4.3 Compression

Spark can write compressed intermediate files.

For example:

| Metric                    | Illustrative value |
| ------------------------- | ------------------ |
| Logical dataset size      | 1 TB               |
| Compressed staged dataset | 250 GB             |
| Reduction in staged bytes | 75%                |

Compression reduces network traffic and temporary storage requirements.

Actual compression ratios depend on data cardinality, data types, repetition and file format.

### 4.4 Decoupling and fault tolerance

Consider this failure scenario:

- Spark transformation takes 45 minutes.
- Spark successfully writes 500 GB to S3.
- The Redshift COPY operation fails because of a permission error.

With explicitly managed S3 staging, the ingestion process can retry COPY after correcting the permission issue without repeating the 45-minute Spark transformation.

Connector-managed temporary files do not necessarily provide an application-level restart mechanism. For independently restartable processing, manage the staging files and manifests explicitly.

### 4.5 Scalability

S3 provides storage independently of Spark executor memory and Redshift compute capacity.

The complete dataset does not need to fit into a single Spark driver, a single executor or a single JDBC connection.

### 4.6 Bidirectional data exchange

The same architecture supports reading data from Redshift into Spark.

**Read path: Redshift SQL → UNLOAD → S3 → parallel Spark reads.**

Redshift executes SQL, exports the results, and Spark reads the exported files in parallel.

```python
orders_df = (
    spark.read
    .format("io.github.spark_redshift_community.spark.redshift")
    .option("url", redshift_url)
    .option("dbtable", "warehouse.fact_orders")
    .option("tempdir", "s3://warehouse-staging/read/")
    .option("aws_iam_role", redshift_role)
    .option("autopushdown", "true")
    .load()
)
```

Glue's Redshift integration also supports this COPY/UNLOAD-based data exchange.

## 5. When would you use JDBC rather than COPY?

JDBC and COPY are complementary technologies.

JDBC is a database connectivity interface, whereas COPY is a bulk data loading command. A connector can use JDBC to submit COPY without transferring the actual dataset through JDBC.

### 5.1 Use JDBC for small datasets

Examples include:

- Pipeline execution metadata.
- Audit records.
- Configuration tables.
- Small reference tables.
- Batch control records.
- Data quality results.

Writing 100 pipeline audit records does not justify a separate S3 staging workflow.

```python
(
    audit_df.coalesce(1)
    .write
    .format("jdbc")
    .option("url", jdbc_url)
    .option("dbtable", "audit.pipeline_execution")
    .option("user", db_user)
    .option("password", db_password)
    .option("batchsize", "1000")
    .mode("append")
    .save()
)
```

### 5.2 Use JDBC for control operations

JDBC is suitable for submitting SQL commands such as:

```sql
CREATE TABLE ...
```

```sql
MERGE INTO ...
```

```sql
DELETE FROM ...
```

```sql
ANALYZE warehouse.fact_orders;
```

```sql
COPY staging.orders FROM ...;
```

These are database instructions, not necessarily bulk record transfers.

### 5.3 Use JDBC for small and selective reads

Suppose Spark needs a reference table containing 500 currency codes or a small set of configuration values.

Direct JDBC reads may be simpler and faster than initiating an UNLOAD workflow.

### 5.4 Use COPY for bulk ingestion

COPY is preferable for:

- Large fact tables.
- Historical migrations.
- Daily warehouse ingestion.
- Large CDC micro-batches.
- Multi-gigabyte datasets.
- Distributed Spark processing outputs.

### 5.5 JDBC vs COPY comparison

| Characteristic         | JDBC INSERT                | S3 + COPY                           |
| ---------------------- | -------------------------- | ----------------------------------- |
| Data transfer          | SQL batches                | Bulk files                          |
| Intermediate storage   | Not required               | Required                            |
| Small data latency     | Generally lower            | Staging overhead                    |
| Large data throughput  | Generally lower            | Generally higher                    |
| Database connections   | Potentially many           | Typically few control connections   |
| Parallelism            | Spark writer partitions    | Spark and Redshift parallel loading |
| Retry handling         | Partition-level complexity | Batch-level management              |
| Network overhead       | Higher per record          | Lower per record                    |
| Historical backfills   | Poor fit                   | Excellent fit                       |
| Control SQL operations | Excellent                  | Not applicable                      |

### 5.6 Practical selection guidelines

| Approximate dataset size | Starting choice | Consideration |
| --- | --- | --- |
| 100 KB–10 MB | JDBC | Audit and reference data |
| 10 MB–100 MB | Benchmark both | Frequency and latency matter |
| 100 MB–1 GB | Prefer COPY | Bulk loading becomes attractive |
| 1 GB–100 GB | COPY | Distributed batch ingestion |
| 100 GB–multiple TB | COPY | Large-scale warehouse loading |

These size ranges are engineering heuristics, not AWS limits. The actual crossover depends on row width, database capacity, JDBC batching, staging overhead, workload concurrency and latency requirements.

## 6. How would you configure IAM roles?

One of the most important concepts is that **Spark and Redshift require separate permissions for accessing S3**.

Giving Spark permission to write to S3 does not automatically give Redshift permission to read those files.

### 6.1 IAM architecture

[data-warehouse-diagram:redshift-spark-authorization]

There are three distinct authorization layers:

| Authorization layer          | Purpose                                      |
| ---------------------------- | -------------------------------------------- |
| Spark execution IAM role     | AWS resources accessed by Glue or EMR        |
| Redshift IAM role            | AWS resources accessed by COPY and UNLOAD    |
| Redshift database privileges | SQL operations allowed for the database user |

AWS recommends explicitly configuring the IAM role Redshift assumes for data movement operations.

### 6.2 AWS Glue execution role

Example role:

```text
GlueRedshiftETLRole
```

Its trust policy allows AWS Glue to assume the role.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Service": "glue.amazonaws.com"
      },
      "Action": "sts:AssumeRole"
    }
  ]
}
```

The role should receive the relevant permissions for:

- Reading raw S3 data.
- Writing processed data and temporary S3 files.
- Reading Glue Data Catalog metadata.
- Retrieving database secrets or temporary credentials.
- Creating required network interfaces.
- Writing CloudWatch logs.
- Accessing applicable KMS keys.

### 6.3 Amazon EMR execution permissions

The role configuration depends on the EMR deployment model.

| EMR deployment | Common execution identity                       |
| -------------- | ----------------------------------------------- |
| EMR on EC2     | EC2 instance profile or configured runtime role |
| EMR Serverless | Job execution role                              |
| EMR on EKS     | Job execution role                              |

Avoid confusing the EMR service role, which manages infrastructure, with the identity used by the Spark workload to access application data.

For EMR Serverless, the job execution role needs the appropriate credentials API permissions if IAM database authentication is used.

### 6.4 Redshift S3 access role

Example:

```text
RedshiftS3AccessRole
```

For a provisioned Redshift cluster, an example trust policy is:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Service": "redshift.amazonaws.com"
      },
      "Action": "sts:AssumeRole"
    }
  ]
}
```

For Redshift Serverless, configure the trust relationship for the Serverless deployment as required and associate the role with the namespace.

#### Example S3 permissions policy

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListStagingPrefix",
      "Effect": "Allow",
      "Action": [
        "s3:ListBucket"
      ],
      "Resource": "arn:aws:s3:::warehouse-staging",
      "Condition": {
        "StringLike": {
          "s3:prefix": [
            "orders/*"
          ]
        }
      }
    },
    {
      "Sid": "ReadWriteStagingObjects",
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject"
      ],
      "Resource": "arn:aws:s3:::warehouse-staging/orders/*"
    }
  ]
}
```

This is an illustrative staging permissions policy, not a complete execution policy.

For COPY-only workloads, write permissions may not be necessary. For UNLOAD, multipart uploads and cleanup workflows, additional permissions may be required.

#### Associate the role

- Provisioned Redshift: associate it with the cluster.
- Redshift Serverless: associate it with the namespace.

Pass the role ARN to the connector:

```python
redshift_writer = df.write.option(
    "aws_iam_role",
    "arn:aws:iam::123456789012:role/RedshiftS3AccessRole",
)
```

### 6.5 IAM-based database authentication

Instead of storing a database username and password in source code, use the Redshift JDBC driver's IAM authentication capabilities.

```python
redshift_url = (
    "jdbc:redshift:iam://"
    "redshift-endpoint:5439/warehouse"
)
```

Depending on the authentication method, relevant permissions may include:

| IAM permission                          | Purpose                                                 |
| --------------------------------------- | ------------------------------------------------------- |
| `redshift:GetClusterCredentials`        | Provisioned temporary database credentials              |
| `redshift:GetClusterCredentialsWithIAM` | Applicable IAM-based provisioned authentication         |
| `redshift:DescribeClusters`             | Cluster discovery when required                         |
| `redshift-serverless:GetCredentials`    | Serverless database credentials                         |
| `redshift-serverless:GetWorkgroup`      | Serverless workgroup discovery                          |
| `secretsmanager:GetSecretValue`         | Retrieve secrets when using secret-based authentication |

Grant only the permissions required by the selected authentication method.

### 6.6 Database-level authorization

Successful IAM authentication does not mean the user can access every Redshift table.

Configure database roles separately.

```sql
CREATE ROLE etl_writer;

GRANT USAGE ON SCHEMA staging
TO ROLE etl_writer;

GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE staging.orders
TO ROLE etl_writer;
```

Depending on the pipeline's responsibilities, additional privileges may be required for table creation, target-table MERGE operations and IAM role usage.

Use separate database roles for ingestion, transformation, reporting and administration.

### 6.7 Encryption and Secrets Manager

Production configurations should include S3 encryption, TLS for database connectivity, restricted bucket access and private networking.

When using customer-managed KMS encryption:

- Spark requires the appropriate permissions to encrypt staged files.
- Redshift requires the appropriate permissions to decrypt files for COPY.
- The reverse applies for UNLOAD and subsequent Spark reads.
- Both IAM policies and KMS key policies must authorize the required operations.

Avoid forwarding temporary Spark AWS credentials to Redshift when a dedicated Redshift IAM role is available.

## 7. How would you configure VPC connectivity?

Network connectivity is a common source of Glue-to-Redshift and EMR-to-Redshift failures.

A production warehouse should normally be hosted privately rather than exposing its database endpoint to the public internet.

### 7.1 Recommended VPC architecture

[data-warehouse-diagram:redshift-spark-private-network]

Redshift's S3 path through the VPC endpoint assumes enhanced VPC routing and the appropriate route configuration.

### 7.2 Configure security groups

Assume two security groups:

```text
sg-spark
sg-redshift
```

#### Redshift security group

| Direction | Protocol | Port | Source   |
| --------- | -------- | ---- | -------- |
| Inbound   | TCP      | 5439 | sg-spark |

Port 5439 is a common default. Use the actual configured Redshift database port.

#### Glue security group

| Direction | Protocol | Port    | Source / Destination                           |
| --------- | -------- | ------- | ---------------------------------------------- |
| Inbound   | TCP      | All TCP | sg-spark (self-reference)                      |
| Outbound  | TCP      | All TCP | sg-spark                                       |
| Outbound  | TCP      | 5439    | sg-redshift                                    |
| Outbound  | HTTPS    | 443     | S3 managed prefix list or applicable endpoints |

Glue requires worker components to communicate with each other. A self-referencing security group rule enables this internal communication without opening those ports to the internet.

For EMR, preserve the required EMR service, driver and executor networking rules as well.

### 7.3 Configure subnets

Choose private subnets that have:

- Network connectivity to the Redshift endpoint.
- Sufficient available private IP addresses.
- Appropriate route tables.
- Compatible network ACLs.
- DNS resolution.
- Access to the required AWS services.

AWS Glue creates elastic network interfaces in the selected VPC subnet. Large Glue workloads can fail to start if the subnet has insufficient available IP addresses.

### 7.4 Configure an S3 VPC endpoint

A Gateway VPC Endpoint for S3 enables private S3 access without transferring data through a NAT gateway.

Configuration steps:

1. Open the VPC console.
2. Create an S3 Gateway endpoint for the relevant region.
3. Associate the endpoint with the private subnet route tables.
4. Configure the endpoint policy.
5. Verify S3 bucket policy compatibility.
6. Allow the necessary HTTPS traffic in the security groups.

This is particularly important for high-volume pipelines, where routing terabytes through a NAT gateway can create unnecessary cost and capacity constraints.

### 7.5 Configure other AWS service access

Depending on the deployment, the Spark environment may require access to:

| AWS service             | Purpose                     |
| ----------------------- | --------------------------- |
| Secrets Manager         | Database credentials        |
| STS                     | Temporary AWS credentials   |
| Redshift API            | IAM database authentication |
| Redshift Serverless API | Serverless authentication   |
| Glue                    | Data Catalog access         |
| CloudWatch              | Logging and monitoring      |
| KMS                     | Encryption operations       |

Use appropriate interface endpoints or other approved network routes where required.

A JDBC database endpoint and a Redshift API endpoint are different things. A successful TCP connection to the database does not guarantee that IAM credential retrieval will work.

### 7.6 Enhanced VPC routing

Redshift enhanced VPC routing forces COPY and UNLOAD network traffic through the configured VPC network paths.

Benefits include:

- Greater control over outbound data traffic.
- Private access to S3 through endpoints.
- Improved network auditing.
- Support for restrictive network policies.
- VPC Flow Log visibility.

When enabling enhanced VPC routing, ensure that Redshift has working routes to all required data repositories. Otherwise, an otherwise valid COPY command can fail.

### 7.7 What if Spark and Redshift are in different VPCs?

Depending on the deployment and organizational network design, possible solutions include:

- Redshift-managed VPC endpoints.
- VPC peering.
- AWS Transit Gateway.
- Approved centralized networking architectures.

The required routing, DNS configuration, security groups and endpoint compatibility must be verified.

Both services do not necessarily need to be deployed in the same subnet or even the same VPC, but they need appropriate connectivity.

## 8. How would you optimize large-scale data transfers?

Optimizing a Spark-to-Redshift pipeline involves optimizing three independent stages:

| Pipeline stage | Optimization focus |
| --- | --- |
| Spark | Transformations, shuffle, partitions and output generation |
| Amazon S3 | Compression, object sizes and network throughput |
| Redshift | COPY, distribution, concurrency and MERGE |

Increasing the Spark executor count alone will not help if the actual bottleneck is Redshift ingestion.

### 8.1 Optimize Spark partition count

Spark output parallelism determines the approximate number of output files.

```python
df = df.repartition(256)
```

However, partition count must be selected according to data volume rather than arbitrarily.

Consider 100 GB of compressed output.

| Output partitions | Average file size | Assessment                     |
| ----------------- | ----------------- | ------------------------------ |
| 1                 | 100 GB            | Limited file-level parallelism |
| 10                | 10 GB             | Large files                    |
| 100               | 1 GB              | Reasonable                     |
| 400               | 250 MB            | Good starting point            |
| 1,000             | 100 MB            | Potentially reasonable         |
| 100,000           | 1 MB              | Excessive small-file overhead  |

AWS recommends similarly sized files and sufficient parallelism. Redshift can automatically split certain large file formats, while other formats benefit more directly from explicit file splitting.

#### File-sizing example

Assume 1,024 GiB of input, compressed output at 25% of input, a 256 MiB target file size and an illustrative 64 Redshift slices.

| Metric | Estimate |
| --- | --- |
| Compressed output | 256 GiB |
| Estimated output files | 1,024 |
| Slice-aligned file count | 1,024 |
| Average files per slice | 16 |
| Spark starting partition count | 1,024 |

This is a planning estimate. Compression, adaptive execution, partition skew and file-format splitting can change actual counts. Slice alignment is a heuristic, not a requirement.

### 8.2 Repartition vs coalesce

```python
df.repartition(256)
```

Repartitioning introduces a shuffle but can distribute records more evenly.

```python
df.coalesce(256)
```

Coalescing can reduce the number of partitions without a full shuffle, but it may produce uneven partitions.

| Operation       | Shuffle       | File balance       | Use case                            |
| --------------- | ------------- | ------------------ | ----------------------------------- |
| `repartition()` | Generally yes | Usually better     | Balance large datasets              |
| `coalesce()`    | Generally no  | Potentially uneven | Reduce existing balanced partitions |

Avoid:

```python
df.coalesce(1).write.parquet(output_path)
```

for large datasets, because this concentrates output generation into one task.

### 8.3 Choose the appropriate file format

| Format     | Advantages                              | Disadvantages                                            |
| ---------- | --------------------------------------- | -------------------------------------------------------- |
| CSV        | Simple and widely supported             | Parsing overhead and weaker type representation          |
| CSV + GZIP | Reduced storage and network traffic     | Individual compressed files are generally not splittable |
| Avro       | Schema-aware row-based format           | Less efficient for selective columnar processing         |
| Parquet    | Columnar, compressed and strongly typed | Requires careful type and schema compatibility           |
| ORC        | Efficient columnar representation       | Less commonly used in Spark-to-Redshift frameworks       |

For manually managed Spark-to-S3 pipelines, Parquet is a strong starting choice.

```python
(
    df.write
    .option("compression", "snappy")
    .mode("overwrite")
    .parquet(output_path)
)
```

However, distinguish between:

- File formats supported by the Redshift COPY command.
- Intermediate formats supported by the specific Spark connector runtime.

Connector support for `tempformat=PARQUET` can vary by deployment and release. Cross-region Parquet staging also has restrictions. Verify the specific Glue or EMR runtime before selecting it.

### 8.4 Use one COPY command for multiple files

Avoid issuing separate COPY commands for every file.

Inefficient approach:

```sql
COPY staging.orders FROM 's3://bucket/file1.csv' ...;

COPY staging.orders FROM 's3://bucket/file2.csv' ...;

COPY staging.orders FROM 's3://bucket/file3.csv' ...;
```

Preferred approach:

```sql
COPY staging.orders
FROM 's3://bucket/orders/batch_001/'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftS3AccessRole'
FORMAT AS PARQUET;
```

One COPY operation allows Redshift to coordinate parallel file loading and avoids unnecessary command and transaction overhead.

Multiple concurrent COPY commands targeting the same table can cause contention and may result in serialized loading.

### 8.5 Use manifest files

A manifest specifies precisely which files belong to an ingestion batch.

Example for CSV files:

```json
{
  "entries": [
    {
      "url": "s3://bucket/orders/batch_001/part-00001.csv",
      "mandatory": true
    },
    {
      "url": "s3://bucket/orders/batch_001/part-00002.csv",
      "mandatory": true
    }
  ]
}
```

```sql
COPY staging.orders
FROM 's3://bucket/manifests/batch_001.json'
IAM_ROLE 'arn:aws:iam::123456789012:role/RedshiftS3AccessRole'
MANIFEST
FORMAT AS CSV;
```

For Parquet or ORC manifests, include the required `meta.content_length` metadata for each file.

Manifest files prevent unintended ingestion of unrelated files, partially generated batches and obsolete outputs.

They are particularly useful for immutable, replayable ingestion workflows.

### 8.6 Keep Spark, S3 and Redshift in the same region

A recommended configuration is:

```text
AWS Glue / EMR: ap-south-1
S3 staging:    ap-south-1
Redshift:      ap-south-1
```

Benefits include reduced transfer latency, avoidance of unnecessary cross-region data transfer charges and simpler networking and data residency controls.

Certain cross-region loading operations are supported, but they have format-specific restrictions.

### 8.7 Optimize Redshift distribution keys

Suppose the target fact table uses:

```sql
DISTKEY(customer_id)
```

If a staging table will frequently be merged into that target, compatible distribution strategies can reduce redistribution during supported joins and merge operations.

```sql
CREATE TABLE staging.orders (
    order_id BIGINT,
    customer_id BIGINT,
    order_timestamp TIMESTAMP,
    order_amount DECIMAL(18,2)
)
DISTSTYLE KEY
DISTKEY(customer_id);
```

However, matching distribution keys is most beneficial when the join predicates actually support colocated execution.

If the MERGE joins only on `order_id`, matching `customer_id` distribution keys alone does not guarantee a redistribution-free merge.

Also, repartitioning Spark by `customer_id` does not guarantee that Spark partitions map directly to Redshift slices. Redshift applies its own distribution logic.

### 8.8 Optimize transformations using query pushdown

When reading from Redshift, avoid unnecessarily transferring large datasets into Spark.

```python
from pyspark.sql import functions as F

summary_df = (
    orders_df
    .filter(F.col("order_timestamp") >= "2026-12-01")
    .groupBy("customer_id")
    .agg(F.sum("order_amount").alias("total_amount"))
)
```

With supported pushdown enabled, the connector may translate these operations into SQL executed within Redshift.

The conceptual SQL is:

```sql
SELECT
    customer_id,
    SUM(order_amount) AS total_amount
FROM warehouse.fact_orders
WHERE order_timestamp >= '2026-12-01'
GROUP BY customer_id;
```

Supported filters, projections, aggregations, joins and other operations can be executed closer to the data.

#### Illustrative impact of query pushdown

| Hypothetical transfer | Volume |
| --- | --- |
| Full fact-table extraction | 1,000 GB |
| Aggregated result with supported pushdown | 2 GB |
| Reduction in transferred bytes | 99.8% |
| Transfer-volume ratio | 500× |

This is an illustrative scenario, not a measured connector benchmark.

Pushdown is not supported for every Spark operation, particularly arbitrary Python UDFs and certain complex expressions.

Check the generated SQL and execution plans. Also consider Redshift workload contention before pushing computationally expensive work into the warehouse.

### 8.9 Optimize workload concurrency

Suppose 100 Glue jobs attempt to load the same Redshift cluster simultaneously.

Potential problems include:

- WLM queue contention.
- Excessive database connections.
- Increased memory pressure.
- Transaction conflicts.
- Table locking.
- BI query degradation.

Implement orchestration limits through Airflow pools, controlled Glue job concurrency and appropriate Redshift workload management.

For example:

```text
Concurrent Spark transformations: 30
Concurrent Redshift ingestion jobs: 5
Concurrent writes to the same table: 1
```

These are illustrative starting limits and should be adjusted according to workload measurements.

### 8.10 Avoid unnecessary data movement

If data is already available in S3 in a Redshift-compatible format, do not introduce a Spark job merely to move the data.

Use:

```text
S3 → COPY → Redshift
```

instead of:

```text
S3 → Glue → Spark → S3 → COPY → Redshift
```

Use Spark only when meaningful transformations, validation, enrichment or format conversion are required.

## 9. AWS Glue vs Amazon EMR for Redshift integration

Both services can use Spark and the Redshift connector, but they differ in their operational models.

| Feature                   | AWS Glue                     | Amazon EMR                                 |
| ------------------------- | ---------------------------- | ------------------------------------------ |
| Infrastructure management | Serverless managed ETL       | EC2, Serverless or EKS                     |
| Spark customization       | Managed runtime              | Greater runtime control                    |
| Data Catalog integration  | Native                       | Supported                                  |
| DynamicFrames             | Supported                    | Standard Spark normally used               |
| Infrastructure tuning     | Worker configuration         | Deployment-specific resource configuration |
| Custom libraries          | Supported with constraints   | Extensive flexibility                      |
| Spot instances            | Not directly managed by user | Supported with EMR on EC2                  |
| Long-running applications | Workload-dependent           | Suitable for persistent clusters           |
| Cost model                | Worker/DPU usage             | Deployment-dependent compute charges       |
| Operational complexity    | Lower                        | Depends on deployment                      |
| Redshift integration      | Native                       | Native                                     |

### 9.1 When would you choose Glue?

Choose Glue when you have standardized ETL jobs, strong Glue Data Catalog integration, periodic batch workloads and a preference for minimal infrastructure management.

Example:

```text
S3 raw data
    ↓
Glue ETL — every 30 minutes
    ↓
Clean and validate
    ↓
Redshift staging
    ↓
Warehouse SQL transformations
```

### 9.2 When would you choose EMR?

Choose EMR when you require complex Spark frameworks, customized dependencies, extensive resource tuning, reusable clusters, Spot-based processing or greater control over the execution environment.

Example:

```text
Kafka CDC events
    ↓
S3 / Iceberg data lake
    ↓
EMR Spark processing
    ↓
Incremental Parquet output
    ↓
Redshift COPY and MERGE
```

### 9.3 When would you choose Redshift-native SQL?

If the source data is already inside Redshift and the transformations involve standard relational operations, use warehouse-native SQL instead of exporting data to Spark and importing it again.

For example:

```sql
INSERT INTO warehouse.daily_sales
SELECT
    CAST(order_timestamp AS DATE),
    SUM(order_amount)
FROM warehouse.fact_orders
GROUP BY 1;
```

This eliminates unnecessary UNLOAD, Spark execution and COPY costs.

## 10. Production design: Loading 1 TB per day into Redshift

Consider the following enterprise requirements.

[data-warehouse-diagram:redshift-spark-production]

| Requirement | Illustrative target |
| --- | --- |
| Daily input volume | 1 TiB |
| Data freshness SLA | 30 minutes |
| Compression ratio | 4:1 |
| Delivery behavior | Idempotent publication |

### 10.1 Calculate ingestion volume

Assume 1 TiB of input is uniformly distributed over 24 hours.

| Metric                     | Volume    |
| -------------------------- | --------- |
| Daily input                | 1,024 GiB |
| Hourly input               | 42.67 GiB |
| Input every 30 minutes     | 21.33 GiB |
| Compressed daily volume    | 256 GiB   |
| Compressed hourly volume   | 10.67 GiB |
| Compressed 30-minute batch | 5.33 GiB  |

In practice, traffic is rarely uniform.

Capacity must accommodate peak traffic, not just the daily averages in the table.

### 10.2 Define pipeline stages

1. **Source ingestion** — Capture CDC events and persist immutable source data in S3.
2. **Spark transformation** — Read the incremental batch, enforce schema, deduplicate and validate records.
3. **S3 output generation** — Write compressed files under a unique batch and attempt prefix.
4. **Manifest creation** — Record the exact committed files, source offsets and expected row count.
5. **Redshift COPY** — Load files into a batch-isolated staging table.
6. **Data quality validation** — Check record counts, uniqueness, financial totals and schema correctness.
7. **Transactional MERGE** — Apply inserts and updates, process deletes when applicable, and record batch completion.
8. **Checkpoint and cleanup** — Advance source checkpoints after verifying the committed target transaction. Expire temporary files according to policy.

To meet a strict 30-minute end-to-end freshness SLA, trigger ingestion more frequently than every 30 minutes. Otherwise, data arriving just after the previous cutoff may wait almost 30 minutes before processing even begins.

For example, a 10-minute ingestion cadence leaves more time for transformations, loading and recovery.

### 10.3 Allocate an illustrative SLA budget

| Stage | Illustrative budget |
| --- | --- |
| Batch collection | 10 minutes |
| Spark processing | 8 minutes |
| S3 staging | 3 minutes |
| Redshift COPY | 3 minutes |
| Validation and MERGE | 2 minutes |
| Contingency | 4 minutes |
| Total | 30 minutes |

These times are design targets, not guaranteed AWS performance.

### 10.4 Implement the Spark transformation

```python
from pyspark.sql import functions as F
from pyspark.sql.window import Window

source_df = spark.read.parquet(input_path)
window_spec = (
    Window.partitionBy("order_id")
    .orderBy(F.col("source_sequence").desc())
)
processed_df = (
    source_df
    .withColumn("row_num", F.row_number().over(window_spec))
    .filter(F.col("row_num") == 1)
    .drop("row_num")
    .withColumn("order_amount", F.col("order_amount").cast("decimal(18,2)"))
    .withColumn("batch_id", F.lit(batch_id))
)

(
    processed_df
    .select(
        "order_id", "customer_id", "order_timestamp", "order_amount",
        "source_sequence", "batch_id",
    )
    .repartition(64)
    .write
    .mode("overwrite")
    .option("compression", "snappy")
    .parquet(output_path)
)
```

This production example uses an extended staging schema containing `source_sequence` and `batch_id` in addition to the four business columns. Create that staging schema in the same column order as the explicit Spark projection; it is separate from the earlier four-column example. Validate casts and quarantine invalid records before publication.

Here, `source_sequence` is assumed to represent a reliable source ordering for each business key. If multiple events can have the same sequence, introduce an additional deterministic tie-breaker.

The 64 partitions are an illustrative starting value, not a universal recommendation. Use a unique attempt prefix for production outputs and freeze its file set in the batch manifest. Do not overwrite published batch objects while COPY or recovery may still read them.

### 10.5 Implement batch audit tracking

```sql
CREATE TABLE audit.ingestion_batches (
    pipeline_name VARCHAR(100),
    batch_id VARCHAR(100),
    source_watermark VARCHAR(200),
    expected_rows BIGINT,
    loaded_rows BIGINT,
    status VARCHAR(20),
    started_at TIMESTAMP,
    completed_at TIMESTAMP
)
DISTSTYLE AUTO
SORTKEY(started_at);
```

Example:

| Batch     | Expected rows | Loaded rows | Status  |
| --------- | ------------- | ----------- | ------- |
| batch_001 | 2,500,000     | 2,500,000   | SUCCESS |
| batch_002 | 2,800,000     | 2,800,000   | SUCCESS |
| batch_003 | 3,200,000     | 0           | FAILED  |
| batch_004 | 2,900,000     | 2,900,000   | SUCCESS |

The audit table is used to determine which batches have committed successfully and which need reprocessing.

Remember that Redshift primary key constraints are informational. Do not rely on declaring `batch_id` as a primary key to prevent duplicate batch execution.

### 10.6 Ensure idempotency

Consider this scenario:

```text
Spark transformation: SUCCESS
S3 file generation: SUCCESS
Redshift COPY: SUCCESS
Redshift MERGE: SUCCESS
Airflow checkpoint update: FAILED
```

When Airflow retries, blindly appending the same batch can create duplicates.

The correct architecture is:

```text
Immutable input
    ↓
Deterministic batch identity
    ↓
Batch-isolated staging
    ↓
Deduplication
    ↓
Version-aware target update
    ↓
Target commit + batch audit commit
    ↓
External checkpoint
```

Commit the target changes and successful batch audit record within the same Redshift transaction wherever possible.

```sql
BEGIN;

-- Apply validated staging changes to the target.
-- Record successful processing of the batch.

UPDATE audit.ingestion_batches
SET
    status = 'SUCCESS',
    completed_at = GETDATE()
WHERE pipeline_name = 'orders'
  AND batch_id = 'batch_001';

COMMIT;
```

On retry, check the committed batch audit before applying the batch again.

Protect the same batch or overlapping business-key ranges from concurrent processing through orchestration or appropriate locking. For CDC, apply source sequence checks so that retrying an older batch cannot overwrite newer data.

This provides an exactly-once business outcome even when the underlying processing infrastructure supports at-least-once execution.

## 11. Monitoring and troubleshooting

A production integration must provide observability across Spark, S3, Redshift and the orchestrator.

### 11.1 Monitor Spark metrics

| Metric                   | What it indicates                           |
| ------------------------ | ------------------------------------------- |
| Executor CPU utilization | Compute utilization                         |
| Executor memory          | Memory pressure                             |
| Garbage collection time  | JVM overhead                                |
| Shuffle read/write       | Redistribution cost                         |
| Disk spill               | Insufficient memory or expensive operations |
| Task duration variance   | Data skew                                   |
| Output bytes             | Staging data volume                         |
| Output file count        | File sizing efficiency                      |
| Failed tasks             | Processing instability                      |

Tools include Spark UI, Glue job metrics, EMR application logs and CloudWatch.

### 11.2 Monitor Redshift COPY operations

```sql
SELECT *
FROM SYS_LOAD_HISTORY
ORDER BY start_time DESC
LIMIT 20;
```

This helps identify load execution history, status, data volume and loading errors.

For detailed load errors:

```sql
SELECT *
FROM SYS_LOAD_ERROR_DETAIL
ORDER BY start_time DESC
LIMIT 20;
```

For query execution details:

```sql
SELECT *
FROM SYS_QUERY_HISTORY
ORDER BY start_time DESC
LIMIT 20;
```

The SYS monitoring views provide a useful common monitoring interface across modern Redshift deployment models.

### 11.3 Common production failures

| Problem                 | Probable cause                                  | Resolution                                               |
| ----------------------- | ----------------------------------------------- | -------------------------------------------------------- |
| JDBC connection timeout | Security group or routing issue                 | Verify database port, endpoint and network routes        |
| S3 Access Denied        | Missing Spark or Redshift IAM permissions       | Check both roles and bucket policies                     |
| KMS Access Denied       | Missing key authorization                       | Check IAM and KMS key policies                           |
| Glue job fails to start | Insufficient subnet IP addresses                | Increase available subnet capacity                       |
| Credentials expired     | Temporary credentials expired during processing | Use appropriate IAM authentication and dedicated S3 role |
| COPY is slow            | Poor file sizing or warehouse contention        | Optimize files and workload concurrency                  |
| Duplicate records       | Non-idempotent append or retries                | Batch tracking and deterministic MERGE                   |
| Decimal overflow        | Incompatible Spark and Redshift precision       | Validate and explicitly cast data                        |
| VARCHAR overflow        | Target column too small                         | Predefine appropriate schema                             |
| Incorrect Parquet load  | Column order or type mismatch                   | Explicitly select and validate columns                   |
| MERGE is slow           | Large scans or redistribution                   | Optimize staging, join keys and target design            |
| Growing S3 storage bill | Temporary files not cleaned                     | Configure lifecycle expiration                           |
| Stale Spark results     | Reused UNLOAD result cache                      | Disable or manage caching in mixed read/write jobs       |

### 11.4 Monitor effective throughput

Measure each stage independently.

**Effective throughput = Processed data volume / Elapsed time.**

Consider an illustrative 250 GB staged batch:

| Stage | Illustrative duration |
| --- | --- |
| Spark ETL | 20 minutes |
| S3 write | 5 minutes |
| COPY | 10 minutes |
| MERGE | 15 minutes |
| Validation | 2 minutes |

Total sequential processing time:

**Total sequential processing time = 20 + 5 + 10 + 15 + 2 = 52 minutes.**

COPY throughput:

**COPY throughput = 250,000 MB / 600 seconds ≈ 417 MB/sec.**

In this example, optimizing Spark transformations and MERGE operations may provide a greater end-to-end improvement than optimizing the already relatively efficient COPY stage.

### 11.5 S3 lifecycle management

Connector-generated temporary files should not be allowed to accumulate indefinitely.

Example retention configuration:

| Data category                       | Example retention               |
| ----------------------------------- | ------------------------------- |
| Connector temporary files           | 3 days                          |
| Successfully processed staging data | 7 days                          |
| Failed batch data                   | 30 days                         |
| Raw immutable source data           | According to business policy    |
| Batch audit records                 | According to audit requirements |

Retention must account for retry windows, regulatory requirements, disaster recovery and sensitive-data minimization.

## 12. Common mistakes to avoid

| Mistake                                              | Recommended practice                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------------------- |
| Using JDBC INSERT for a 1 TB dataset                 | Use S3 and COPY                                                        |
| Running `coalesce(1)` on large outputs               | Preserve distributed file generation                                   |
| Giving Spark access to S3 but not Redshift           | Configure separate IAM permissions                                     |
| Using hardcoded AWS credentials                      | Use IAM roles                                                          |
| Hardcoding database passwords                        | Use IAM authentication or Secrets Manager                              |
| Making Redshift publicly accessible unnecessarily    | Use private connectivity                                               |
| Routing all staging traffic through NAT              | Use an S3 VPC endpoint where appropriate                               |
| Loading directly into critical fact tables           | Use validated staging and controlled MERGE                             |
| Retrying append operations blindly                   | Implement idempotent batch processing                                  |
| Creating thousands of unnecessary small files        | Optimize file sizes                                                    |
| Assuming Spark and Redshift partitions are identical | Understand independent distribution mechanisms                         |
| Using overwrite on production tables carelessly      | Control DDL, privileges and transaction boundaries                     |
| Running VACUUM and ANALYZE after every small batch   | Monitor automatic maintenance and run manual operations when justified |
| Reading entire Redshift tables into Spark            | Use projection, filtering and supported pushdown                       |
| Adding Spark when no transformation is required      | Use direct COPY                                                        |

## 13. Architecture decision tree

[data-warehouse-diagram:redshift-spark-selection]

## 14. Senior Data Engineer interview answer

If I were designing a production integration between Amazon Redshift, AWS Glue and Apache Spark, I would separate data transformation from bulk data ingestion.

For small datasets and metadata operations, I would use JDBC. For large datasets, I would use the native Redshift Spark connector or an explicitly managed S3 staging and COPY framework.

The connector uses JDBC primarily to establish database connectivity and submit SQL commands, while the actual bulk data transfer happens through S3. This allows both Spark and Redshift to exploit their distributed processing architectures.

I would configure separate IAM roles for Spark execution and Redshift S3 access, use temporary database credentials, enable TLS, deploy the services in private networks and configure S3 VPC endpoints where appropriate.

For performance optimization, I would focus on balanced Spark partitions, compressed files, sufficient loading parallelism, efficient distribution keys, query pushdown and controlled warehouse concurrency.

For production reliability, I would use immutable batch outputs, manifest files, staging tables, deterministic deduplication, version-aware MERGE operations, transactional batch audit records and automated monitoring.

I would choose AWS Glue for standardized managed ETL workloads and Amazon EMR when I need greater Spark runtime customization, resource control or specialized processing frameworks.

**The fundamental principle is to use Spark for distributed transformations, S3 for scalable data exchange, COPY for bulk ingestion, and Redshift for warehouse-native analytical processing.**

The implementation examples use illustrative resource names, schemas, IAM policies, partition counts and capacity estimates. Exact connector options, authentication requirements and performance should be validated against the selected runtime and production workload.

### Official AWS documentation

- [Amazon Redshift integration for Apache Spark](https://docs.aws.amazon.com/redshift/latest/mgmt/spark-redshift-connector.html)
- [AWS Glue Redshift connections](https://docs.aws.amazon.com/glue/latest/dg/aws-glue-programming-etl-connect-redshift-home.html)
- [Amazon EMR Redshift Spark integration](https://docs.aws.amazon.com/emr/latest/ReleaseGuide/emr-spark-redshift.html)
- [Spark connector configuration options](https://docs.aws.amazon.com/redshift/latest/mgmt/spark-redshift-connector-other-config.html)
- [Redshift parallel data loading best practices](https://docs.aws.amazon.com/redshift/latest/dg/c_best-practices-use-multiple-files.html)
- [Redshift enhanced VPC routing](https://docs.aws.amazon.com/redshift/latest/mgmt/enhanced-vpc-routing.html)
