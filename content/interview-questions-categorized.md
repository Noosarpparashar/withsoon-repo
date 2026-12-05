# Big Data and Distributed Systems

- What is Big Data?
  - What are the five V's of Big Data, and what are some real production examples of each?
- What is the difference between OLTP and OLAP systems?
- What problems does distributed computing solve?
- What is the CAP theorem, and how does it apply to modern data systems?
  - During a network partition, do you block requests to preserve consistency or continue serving requests and synchronize later?
- What is the difference between horizontal and vertical scaling, and what are the fundamental limits of scaling distributed systems?
  - Why doesn't doubling the number of machines always double performance?
  - Can horizontal scaling actually make a system slower?
  - What are the biggest scalability bottlenecks in distributed systems?
  - What is the difference between scalability and elasticity?
  - Does horizontal scaling automatically provide fault tolerance?
  - How would you decide whether to add more machines or increase the size of existing machines?
  - What is the difference between strong scaling and weak scaling?
- What are the different Big Data processing paradigms, and how do batch processing, streaming, micro-batching, Lambda architecture, and Kappa architecture differ?
  - What is the fundamental difference between batch and streaming?
  - Is streaming always faster than batch processing?
  - What is the difference between event time and processing time?
  - What are windows and watermarks?
  - What is stateful versus stateless stream processing?
  - What is backpressure in streaming?
  - What is the biggest challenge with Lambda architecture?
  - What is the biggest limitation of Kappa architecture?
  - Does Kappa architecture mean that batch processing cannot be performed?
- How do distributed systems handle failures, and what fundamental mechanisms make large-scale distributed computing reliable?
  - What types of failures can happen in a distributed system?
  - How do distributed systems detect node failures?
  - What is the difference between replication and checkpointing?
  - What is the difference between a checkpoint and a backup?
  - What happens if a worker fails before its checkpoint is saved?
  - What is the difference between at-most-once, at-least-once, and exactly-once processing?
  - What is idempotency, and why is it important?
  - How should retries be implemented?
  - What is split brain, and how do you prevent it?
  - What is the difference between fault tolerance and high availability?
  - What happens if an entire data center or cloud region fails?
  - How do you prevent cascading failures?
- What is MapReduce, how does it work internally, and why was it fundamental to the evolution of Big Data processing?
  - Why is the shuffle phase needed in MapReduce?
  - Why is shuffling expensive?
  - What is the difference between a mapper, reducer, partitioner, and combiner?
  - Does every MapReduce job need a reducer?
  - What happens if a mapper or reducer fails?
  - What is data locality, and why was it important in Hadoop?
  - What happens if one key has significantly more records than other keys?
  - Why is traditional MapReduce slower for iterative workloads?
  - What is the difference between MapReduce and distributed processing in general?
  - What are the biggest limitations of traditional Hadoop MapReduce?

# Apache Spark Fundamentals and Architecture

- What is Apache Spark?
  - How is Spark different from Hadoop MapReduce?
  - Why is Spark faster than Hadoop MapReduce?
- What is Spark's architecture?
  - What are the responsibilities of the Driver, Executors, and Cluster Manager?
  - Where does each Spark component run?
  - What happens if the Driver fails?
- What happens internally when you call `spark-submit`?
- What is an RDD?
  - What are the key properties of an RDD?
- What are the differences among RDDs, DataFrames, and Datasets?
  - When would you use each one?
- What are transformations and actions in Spark?
  - What are some examples of transformations and actions?
  - What is a Spark action?
- What is lazy evaluation in Spark?
  - Why is lazy evaluation important?
- What is a DAG in Spark?
  - What is the role of the DAG Scheduler?
  - Does every Spark transformation create a new stage?
  - What is the difference between a DAG and lineage?
  - What is the difference between a Spark DAG and a Spark SQL execution plan?
  - Can you see the DAG in Spark?
  - How can you reduce the number of stages?
  - Does caching break the DAG?
- What is a Spark job?
- What is a Spark stage?
- What is a Spark task?
  - How are jobs, stages, and tasks related?
  - Can you explain jobs, stages, and tasks with an example?
- What are narrow and wide transformations?
  - What are some examples of each?
- What is lineage in Spark?
  - How does lineage provide fault tolerance?
- How does Spark handle fault tolerance?
  - How does Spark recover from a failure?
  - What happens when a Spark executor dies?
- If a read operation is lazy, how does Spark detect an incorrect file path?
  - When does Spark validate an input path?
  - Why can schema inference or file listing raise an error before an action runs?

# Spark Partitioning, Shuffle, Joins, and Performance

- What is a shuffle in Spark?
  - Which Spark operations cause a shuffle?
  - What happens internally during a shuffle?
  - Why is a shuffle expensive?
  - How can you minimize shuffle in Spark?
- Why is `reduceByKey` generally better than `groupByKey`?
- What is partitioning in Spark?
  - Why does partitioning matter?
  - How does Spark use partitions internally?
  - How does Spark determine the default number of partitions?
- How do you decide the number of Spark partitions?
  - How do you reconcile the CPU-core rule with the target-partition-size rule?
  - How many tasks can a cluster execute efficiently at once?
  - How large should each task be to avoid out-of-memory errors and slow execution?
  - Why are roughly 100–200 MB partitions commonly targeted?
  - If a cluster has only 40 cores, is using 8,000 partitions wasteful?
  - What happens when there are too few partitions?
  - What happens when there are too many partitions?
- What are shuffle partitions?
  - How do you decide `spark.sql.shuffle.partitions`?
  - What benefits do correctly sized shuffle partitions provide?
  - What happens when you increase the number of shuffle partitions?
  - What happens when you decrease the number of shuffle partitions?
- What is the difference between `repartition` and `coalesce`?
  - When should you use each one?
- What is a broadcast join?
  - When should you use a broadcast join?
  - How would you optimize a join between a huge table and a small table?
- What are broadcast variables, and when should you use them?
  - Are broadcast variables copied once per task or once per executor?
  - Can you modify a broadcast variable after creating it?
  - What happens if a broadcast variable is very large?
  - What happens when a new executor joins the application?
  - How do you remove broadcast variables from memory?
  - What is the difference between a broadcast variable and an accumulator?
  - When should you force a broadcast join?
  - Can broadcasting improve performance when there is no join?
- How does Spark handle joins?
  - What join types and join strategies are available in Spark?
  - What is the difference between a broadcast hash join and a sort-merge join?
  - What happens when both sides of a join are very large?
  - How does Spark decide which join strategy to use?
  - What happens when the broadcast side is too large?
  - What is the difference between a left anti join and a left semi join?
  - Can joining two tables increase the row count?
  - How does Spark handle null join keys?
  - What is salting in Spark joins?
  - Does repartitioning both DataFrames by the join key eliminate shuffle?
  - What are broadcast join hints?
  - What is dynamic partition pruning?
  - How do stream-stream joins work in Structured Streaming?
- What causes data skew in Spark?
  - How do you detect skew in the Spark UI and in key distributions?
  - How do salting, Adaptive Query Execution, broadcast joins, and custom partitioning help fix skew?
  - If salting only adds a column, how does it fix skew without an explicit `repartition` call?
  - Where does Spark actually repartition salted data?
- What is speculative execution in Spark?
  - Why does Spark need speculative execution?
  - When should you use speculative execution?
  - When should you not use speculative execution?
- How would you debug a Spark job that is running very slowly in production?
  - Which Spark UI metrics and execution-plan details would you inspect first?
- What could cause one executor to run much longer than the others?
- Why can a Spark job become extremely slow after a `groupBy`?
- Why might the same Spark job have different performance on different runs?
- Why might a Spark job work on small data but fail on large data?
- What causes out-of-memory errors in Spark executors?
  - How do you fix executor out-of-memory errors?
- What is the small-files problem?
  - Why are many small files bad for Spark?
  - How do you read many small files efficiently?
  - How do you reduce or compact small output files?
- What does `spark.sql.files.maxPartitionBytes` do?
  - Why is 128 MB a common value?
  - When should you change it?
- How do you optimize a slow Spark job in production?
- What Spark configurations should be tuned when the data is huge but the cluster is small?
  - How do you limit the amount of data processed at one time?
  - What exactly is being limited?

# Spark Memory, Serialization, Caching, and Reliability

- What does serialization mean?
  - Why must distributed systems convert objects to bytes?
- What does deserialization mean?
- Why does Spark need serialization and deserialization?
- Why are serialization and deserialization expensive?
- What is the difference between Java serialization and Kryo serialization?
  - When does Kryo provide the most benefit?
  - When might Kryo not be the right choice?
- Why should Kryo classes be registered?
- What does verbose serialized output mean?
  - Why is verbose output harmful to Spark performance?
- What is the difference between `cache` and `persist`?
  - What does `cache()` do?
  - What does `persist()` do?
  - Where is cached or persisted data stored?
  - What happens internally when a dataset is cached or persisted?
  - When should you use `cache()`?
  - When should you use `persist()`?
  - What is the difference among the persistence storage levels?
- What does storing Spark data in memory or on disk mean?
  - What exactly is stored?
  - What happens when the data is not cached or persisted?
- How does Spark manage memory?
- What is checkpointing in Spark?
  - When should you use checkpointing?
- How should serialization and garbage collection be tuned in Spark?

# Spark SQL, DataFrames, Data Formats, and Internals

- What is Spark SQL?
  - How is Spark SQL different from Hive?
  - Are SQL queries faster than equivalent DataFrame operations?
  - Can Spark SQL query Hive tables?
  - Does Spark SQL require a Hive Metastore?
  - What is the difference between temporary views and permanent tables?
  - Is Spark SQL always faster than Hive?
- What is the difference between Spark SQL and the DataFrame API?
  - Do Spark SQL and the DataFrame API use the same execution engine?
  - Do they have different performance characteristics?
- What is the Catalyst Optimizer?
  - Why is Catalyst powerful?
  - What happens in the unresolved, analyzed, optimized logical, and physical plan stages?
- What is Apache Spark Tungsten?
  - Why was Tungsten needed?
  - How do off-heap memory, binary processing, cache-friendly layouts, and whole-stage code generation improve performance?
- What is the difference between rule-based optimization and cost-based optimization in Spark?
  - What is the difference between Catalyst and cost-based optimization?
  - Why is cost-based optimization needed when Spark already has rule-based optimization?
  - What happens when table statistics are outdated?
  - Does Spark automatically collect every statistic it needs?
  - How do you inspect Spark's optimization decisions?
  - Does Adaptive Query Execution replace cost-based optimization?
  - What is join reordering?
  - What if Spark chooses a poor join strategy despite CBO and AQE?
- What are predicate pushdown and column pruning?
  - Does predicate pushdown work with every file format?
  - What is the difference between predicate pushdown and partition pruning?
  - Does predicate pushdown eliminate the need for a filter operator?
  - Can a UDF prevent predicate pushdown?
  - Does column pruning work on nested data?
  - Can SQL structure improve predicate pushdown?
  - Does selecting fewer columns always make a query faster?
  - How does predicate pushdown work with JDBC?
  - What is the difference between predicate pushdown and dynamic partition pruning?
- How does Spark handle schema evolution?
  - What happens when a new column is added to a Parquet dataset?
  - Is schema evolution automatically enabled in Spark?
  - What happens when a column's data type changes?
  - How should a column rename be handled?
  - What is the difference between backward and forward schema compatibility?
  - How do you handle schema evolution in streaming jobs?
  - What happens when a source column is deleted?
  - How do you handle schema drift in JSON data?
  - What is the difference between schema-on-read and schema-on-write?
  - What is the biggest risk in schema evolution?
- What are Spark UDFs?
  - Why should UDFs be avoided when built-in functions can be used?
  - Are Scala UDFs faster than Python UDFs?
  - Are Pandas UDFs always faster than regular Python UDFs?
  - What role does Apache Arrow play in Pandas UDFs?
  - Do UDFs completely disable Catalyst optimization?
  - When is using a UDF justified?
  - Can a UDF cause executor out-of-memory errors?
  - Can a UDF be used in a Spark SQL query?
  - What happens when a UDF throws an exception?
  - What is a deterministic versus non-deterministic UDF?
  - What is the difference between a UDF and a UDAF?
  - What are the best alternatives to UDFs?
- How does Spark handle nulls and missing data?
  - What is the difference between null, NaN, an empty string, and zero?
  - Does COUNT(*) include rows containing null values?
  - What happens when every value in a numeric column is null?
  - How does Spark handle null values in joins?
  - Can null values cause data skew?
  - What is the difference between ordinary equality and null-safe equality in Spark?
  - What is the difference between coalesce() and fillna()?
  - Does Spark automatically convert empty strings to null?
  - How does ANSI mode affect null handling?
  - How would you measure missing data in a production pipeline?
- What are the differences among Parquet, ORC, and Avro?
  - When should each format be used?
  - Why is Parquet generally better for OLAP than Avro?
  - Is ORC faster than Parquet?
  - Which format provides the best compression?
  - What is the difference between Parquet row groups and ORC stripes?
  - Do Parquet and ORC support schema evolution?
  - Why is Avro popular in Kafka and CDC applications?
  - Does every Avro message contain its complete schema?
  - Does Parquet always read fewer bytes than Avro?
  - How does file size affect performance?
  - Which format would you select for a new enterprise data lake?
- How does Spark handle corrupt CSV or Parquet files?
  - How should a pipeline isolate and process bad records?
- What output format is best for Spark workloads?

# Spark Streaming and Kafka Integration

- What is the difference between Spark Streaming and Structured Streaming?
- How does Spark Structured Streaming consume data from Kafka?
  - How are Kafka partitions mapped to Spark tasks?
- What is the difference between the receiver-based and direct Kafka approaches in Spark Streaming?
- Where are Kafka offsets stored in Spark Streaming?
- How does Spark read from Kafka?
- How do you achieve end-to-end exactly-once processing with Kafka and Spark?
  - What must the source, Spark processing layer, and sink each guarantee?
  - When is an idempotent or transactional sink required?
- What happens if a Spark job fails in the middle of a batch?
  - What happens to uncommitted Kafka offsets after restart?
  - Why can duplicate output still occur?
- What is late data?
  - How do you handle late data in Structured Streaming?
  - What happens when late data arrives after a window is created?
- What is watermarking?
  - Why are watermarks needed?
  - How does a watermark affect state cleanup and late-event acceptance?
- What is backpressure?
  - Why is backpressure needed?
  - Where is backpressure supported in Spark Streaming and Structured Streaming?
  - How does Structured Streaming throttle Kafka or file ingestion?
- What causes lag in a Kafka and Spark pipeline?
  - How do you reduce that lag?
- How do you monitor Kafka and Spark together?
- How do you process a huge dataset safely when the Spark cluster is small?
  - Which ingestion, partitioning, memory, and Adaptive Query Execution settings should be tuned?

# Apache Kafka Fundamentals

- What is Apache Kafka?
  - Why is Kafka used?
  - What problem does Kafka solve?
  - Why is Kafka fast?
  - How does Kafka achieve high throughput?
- What is a Kafka topic?
- What is a Kafka partition?
  - Why do Kafka partitions exist?
  - How does Kafka decide which partition receives a record?
  - How can a producer ensure that all records for the same key, such as a country, go to the same partition?
- What is a Kafka broker?
- What is the relationship between brokers, topics, and partitions?
  - How are partition leaders and replicas distributed across brokers?
  - How do brokers and partitions scale throughput and storage together?
  - What happens when there are fewer partitions than brokers?
  - What happens when there are too many partitions?
  - What happens to broker load at very high throughput, such as 1 GB per second?
- What is a Kafka producer?
  - How does a producer send data to Kafka?
- What do `acks=0`, `acks=1`, and `acks=all` mean?
- What is a Kafka consumer group?
  - What is consumer-group rebalancing?
- What is a Kafka offset?
- What is the difference between automatic and manual offset commits?
- What delivery semantics does Kafka support?
  - What are the differences among at-most-once, at-least-once, and exactly-once delivery?
- What is an in-sync replica (ISR)?
- What happens if a Kafka broker goes down?
  - How is a new partition leader selected?
- What is ZooKeeper?
  - Why did Kafka historically need ZooKeeper?
  - Which brokers are alive, who leads each partition, who is the controller, and who takes over after a broker failure?
- What is KRaft?
  - What changed when Kafka moved from ZooKeeper to KRaft?
  - What does KRaft do?
  - Is ZooKeeper still used by Kafka?
- What is Kafka's retention policy?
  - How do time-based and size-based retention differ?
- What is the difference between Kafka and traditional messaging systems?

# Kafka Consumers, Ordering, Reliability, and Schema Evolution

- How many consumers can read from one Kafka partition within a consumer group?
- How many consumers can consume data produced by one producer?
- How many producers can write to one Kafka topic?
- Can one producer send data that is read by multiple consumers?
- How many consumers can read from one topic?
- How many consumers can be in one consumer group?
- What happens when a consumer group has fewer consumers than partitions?
- What happens when a consumer group has more consumers than partitions?
- Can one consumer read from multiple topics?
- Can multiple consumer groups read the same topic independently?
- How many consumer groups can a topic have?
- How does Kafka guarantee message ordering?
  - How do you ensure related messages go to the same partition?
  - What happens if global ordering is required?
- What is an idempotent Kafka producer?
  - How does it contribute to exactly-once semantics?
- How do you handle schema evolution in Kafka?
  - How do producers add fields safely?
  - How do producers remove fields safely?
  - How do you change a field's data type safely?
  - How do you prevent older consumers from breaking?
  - How do Schema Registry compatibility modes affect schema changes?
- How do you avoid data loss in Kafka?
- How do you reprocess Kafka data safely?
- How do you handle backpressure in Kafka consumers?
- How do you secure Kafka?
- How do you design a multi-tenant Kafka platform?
- When would you choose Kafka instead of Pulsar?
- What are the differences among Kafka Streams, Spark Streaming, and Flink?

# Kafka Scaling, System Design, and Troubleshooting

- How would you design Kafka to handle one million events per second?
  - How would you size partitions, brokers, replication, producers, consumers, storage, and network capacity?
- How do you decide the number of Kafka partitions?
  - How do throughput, consumer parallelism, ordering, future growth, and key distribution affect the decision?
- How would you design a Kafka-based pipeline that handles approximately 1 GB per second?
- A producer reports success, but the consumer sees no data. Why?
- Consumers are running, but consumer lag keeps increasing. Why?
- One Kafka partition has a large lag while the others are healthy. Why?
- Kafka messages are duplicated. Why?
- Why might an exactly-once pipeline still produce duplicates?
- Why might a Spark job reprocess old Kafka data after a restart?
- Why might Kafka disk usage keep growing?
- Why can a broker restart cause temporary unavailability?
- How do you monitor Kafka throughput, latency, lag, replication, storage, and failures?

# Scala for Data Engineering

- What are the differences among `val`, `var`, `def`, and `lazy val` in Scala?
- What are case classes?
  - Why are case classes heavily used in Spark?
- What are the differences among `map`, `flatMap`, and `foreach`?
  - How are they used in Spark?
- What is the difference between mutable and immutable Scala collections?

# AWS and Cloud Data Pipelines

## AWS Fundamentals and Networking

- How would you explain AWS cloud architecture from a data engineering perspective?
  - What are AWS Regions, Availability Zones and edge locations, and how do regional, zonal and global services differ?
  - What is the difference between scalability and elasticity, and between horizontal and vertical scaling?
  - What is the difference between managed, unmanaged and serverless services?
  - What is the AWS shared responsibility model, and how does responsibility change across different services?
  - How would you design a highly available data platform, select an AWS Region and decide between multi-AZ and multi-Region architecture?
- How does AWS IAM work, and how would you manage access for data engineering workloads?
  - What are IAM users, groups, roles and policies, and how do identity-based, resource-based and trust policies differ?
  - How do AWS STS, temporary credentials and AssumeRole work, and how do Glue and EMR obtain credentials?
  - How does IAM evaluate permissions, explicit denies, permissions boundaries and Service Control Policies?
  - How would you securely implement cross-account access to AWS resources such as S3 and Glue Data Catalog?
  - How would you implement least-privilege access and troubleshoot an AccessDenied error in production?
- How does AWS VPC networking work for data engineering services?
  - What are VPCs, CIDR blocks, public and private subnets, route tables, Internet Gateways and NAT Gateways?
  - What is the difference between security groups and network ACLs?
  - What are gateway and interface VPC endpoints, and how can private AWS resources access S3 without internet connectivity?
  - What are VPC peering, Transit Gateway and AWS PrivateLink, and when would you use each?
  - How would you securely connect Glue or EMR to a private database, troubleshoot connectivity failures and optimize networking costs?
- How would you select the appropriate AWS compute service for a data engineering workload?
  - What is the difference between EC2, Lambda, ECS, EKS, AWS Batch, Glue and EMR?
  - What are compute-optimized, memory-optimized and storage-optimized EC2 instances, and how would you select them?
  - What is the difference between On-Demand instances, Spot instances, Reserved Instances and Savings Plans?
  - When would you choose provisioned infrastructure, containers or serverless computing?
  - How would you select and size compute resources for workloads with varying processing volumes, latency requirements and budgets?

## Amazon S3 and Data Lake

- How does Amazon S3 work, and why is it widely used as a data lake?
  - What are S3 buckets, objects, keys and prefixes, and how does object storage differ from block and file storage?
  - What consistency, durability and availability guarantees does S3 provide, and how does it handle concurrent writes?
  - How do multipart uploads, object updates, range requests and distributed reads work in S3?
  - How does S3 scale request throughput, and what causes throttling and 503 Slow Down errors?
  - Why is S3 suitable for large-scale analytics but generally unsuitable as a replacement for transactional databases?
- How would you design and optimize an S3-based data lake?
  - How would you design Bronze, Silver and Gold layers and organize buckets, prefixes and datasets?
  - How would you select partition columns, partition granularity and strategies to avoid excessive partitioning?
  - How do CSV, JSON, Parquet, ORC and Avro differ, and how would you select file formats and compression?
  - What causes the small-files problem, and how would you optimize file sizes, compaction, partition pruning and predicate pushdown?
  - How would you design a multi-tenant data lake that supports incremental processing, schema evolution, late-arriving data and historical backfills?
- What are the different S3 storage classes, and how would you optimize storage costs?
  - What are the different S3 storage classes, and how do they differ in availability, access latency, durability and pricing?
  - How do S3 Intelligent-Tiering, Glacier storage classes and Express One Zone work, and when should they be used?
  - How do S3 lifecycle policies manage storage transitions, expiration and incomplete multipart uploads?
  - How do versioning, replication, retrieval charges, request charges and minimum storage duration affect costs?
  - How would you use S3 Inventory, Storage Lens and lifecycle policies to optimize a petabyte-scale data lake?
- How would you implement ACID transactions and incremental processing on an S3 data lake?
  - Why are ordinary Parquet files insufficient for transactional workloads, and how do Iceberg, Hudi and Delta Lake address these limitations?
  - How does Apache Iceberg manage metadata files, manifests, snapshots, ACID transactions and concurrent writes?
  - How do inserts, updates, deletes, MERGE operations, Copy-on-Write and Merge-on-Read work?
  - How does Iceberg support schema evolution, partition evolution, time travel, rollback and incremental reads?
  - How would you integrate Iceberg with Glue Catalog, EMR, Athena and Redshift while managing compaction, snapshot expiration and orphan files?

## AWS Glue and Data Catalog

- What is AWS Glue, and how does its architecture work?
  - What are the major components of AWS Glue, including Jobs, Crawlers, Connections, Triggers, Workflows and Data Catalog?
  - What happens internally when a Glue job is submitted, and where do the Spark Driver and Executors run?
  - What are DPUs and Glue worker types, and how do worker sizing and Auto Scaling work?
  - What is the difference between Glue Spark jobs, streaming jobs, Python Shell jobs and interactive sessions?
  - What is the difference between DynamicFrames and DataFrames, and how would you execute existing Spark code with custom dependencies in Glue?
- How do AWS Glue Data Catalog and Glue Crawlers work?
  - What metadata does Glue Data Catalog store, and how does it differ from a traditional Hive Metastore?
  - How do Glue Crawlers and Classifiers discover schemas, tables and partitions?
  - How does Glue handle schema evolution, inconsistent file schemas and manually defined tables?
  - How do partition indexes and partition projection work, and how would you manage millions of partitions?
  - How would you integrate and share Glue Catalog tables across Spark, Athena, Redshift and multiple AWS accounts?
- How would you implement incremental data processing using AWS Glue?
  - What are Glue Job Bookmarks, and how do they identify previously processed data from S3 and JDBC sources?
  - How do transformation contexts, job.init() and job.commit() affect bookmark behavior?
  - What happens to bookmarks during job failures, source-file modifications, bookmark resets and historical reprocessing?
  - What are the limitations of Glue bookmarks regarding updates, deletes, duplicates and exactly-once processing?
  - When would you choose custom watermarks, CDC or checkpoint-based processing instead of Glue bookmarks?
- How would you optimize and troubleshoot AWS Glue jobs in production?
  - How would you use Spark UI, CloudWatch logs and Glue metrics to identify performance bottlenecks and failures?
  - How would you determine appropriate worker types, worker counts, executor memory and Auto Scaling configurations?
  - How would you optimize JDBC reads, parallel ingestion, pushdown predicates and partition pruning without overloading source databases?
  - How would you resolve data skew, small files, excessive shuffling, malformed records and out-of-memory errors?
  - How would you implement data quality checks and reduce the execution time and cost of a Glue job processing terabytes of data?

## Amazon EMR

- What is Amazon EMR, and how does its architecture work?
  - What are the responsibilities of primary, core and task nodes, and what happens when each node type fails?
  - How does YARN manage resources, and where do Spark Drivers and Executors run in client and cluster deployment modes?
  - What are EMR Steps, bootstrap actions, release versions and application configurations?
  - What is the difference between HDFS, EMRFS and S3A, and how does EMR interact with S3?
  - How would you submit jobs programmatically and design transient, persistent and highly available EMR clusters?
- What is the difference between EMR on EC2, EMR Serverless, EMR on EKS and AWS Glue?
  - How does the underlying architecture and resource management differ across these services?
  - How do EMR Serverless applications, workers, pre-initialized capacity and dynamic resource allocation work?
  - How do these services differ in Spark configuration flexibility, custom dependencies, startup latency and operational overhead?
  - How do their pricing and scaling models differ for short-running, long-running and concurrent workloads?
  - How would you choose between these services and migrate an existing Spark workload from one to another?
- How would you size and optimize an EMR cluster for large-scale Spark workloads?
  - How would you estimate cluster size, instance types, executor cores, executor memory and memory overhead for a 10 TB workload?
  - How do Spark Dynamic Allocation, EMR Managed Scaling, instance groups and instance fleets work together?
  - How would you use Spot instances safely, and what happens during Spot interruption and node decommissioning?
  - How would you size EBS volumes, instance storage and network capacity for memory-intensive and shuffle-intensive workloads?
  - How would you optimize resource utilization, job concurrency, processing performance and infrastructure costs while meeting SLAs?
- How would you troubleshoot a slow or failing Spark application on Amazon EMR?
  - How would you use Spark UI, YARN logs, EMR logs and CloudWatch to identify the root cause of a failure?
  - What causes executor loss, YARN container termination, out-of-memory errors, shuffle fetch failures and disk exhaustion?
  - Why might an application remain in the accepted state, have idle executors or fail to benefit from additional nodes?
  - How would you identify infrastructure bottlenecks involving CPU, memory, disk, network and S3 request throughput?
  - How would you recover failed batch or streaming jobs, preserve logs after cluster termination and avoid unnecessary reprocessing?

## Amazon Redshift and Athena

- What is Amazon Redshift, and how does its internal architecture work?
  - How does Redshift's MPP architecture work, and what are leader nodes, compute nodes and slices?
  - How do columnar storage, compression, zone maps and parallel query execution improve performance?
  - What are distribution styles and sort keys, and how do they affect data placement and query execution?
  - What is Redshift Managed Storage, and how does provisioned Redshift differ from Redshift Serverless?
  - How does Redshift differ from PostgreSQL and other OLTP databases, and for which workloads is it suitable?
- How would you load and model data in Amazon Redshift?
  - How do COPY, INSERT, UNLOAD, manifest-based loading, streaming ingestion and zero-ETL integrations work?
  - Why is parallel bulk loading preferred, and how would you migrate terabytes of historical data into Redshift?
  - How would you implement incremental loading, upserts, MERGE operations, deduplication and idempotency?
  - How would you design fact tables, dimension tables, star schemas, snowflake schemas and Slowly Changing Dimensions?
  - How would you handle late-arriving data, schema changes, data validation and Redshift's informational primary and foreign key constraints?
- How would you optimize and troubleshoot slow Redshift queries?
  - How would you analyze execution plans, system views, query metrics and distribution operations to identify bottlenecks?
  - How do distribution keys, sort keys, compression and automatic table optimization improve performance?
  - What are VACUUM and ANALYZE, and how do unsorted data, deleted rows and outdated statistics affect queries?
  - How do Workload Management, concurrency scaling, materialized views and result caching improve performance?
  - How would you troubleshoot data skew, disk spilling, query queuing and expensive joins between billion-row tables?
- What is Amazon Athena, and when would you choose Athena over Redshift?
  - How does Athena's serverless query architecture work, and how does it integrate with S3 and Glue Data Catalog?
  - How does Athena pricing work, and how would you reduce scanned data using file formats, compression, partition pruning and partition projection?
  - How do CTAS, INSERT INTO, federated queries and Iceberg-based UPDATE, DELETE and MERGE operations work?
  - How would you use workgroups, query limits and execution statistics to manage performance, security and costs?
  - How does Athena compare with Redshift, Redshift Spectrum, Trino and EMR Spark, and how would you choose between them?

## Streaming, Ingestion and Change Data Capture

- How does Amazon Kinesis work, and how would you design a real-time ingestion pipeline?
  - How do Kinesis shards, partition keys, sequence numbers, retention and event ordering work?
  - What is the difference between provisioned and on-demand capacity, and how would you calculate streaming capacity and handle hot shards?
  - How do shared-throughput consumers, enhanced fan-out, Kinesis Client Library and consumer checkpointing work?
  - How do you handle producer throttling, consumer failures, duplicate events and historical event replay?
  - How does Amazon Data Firehose differ from Kinesis Data Streams, and how does it handle buffering, transformation, partitioning and delivery failures?
- What is Amazon MSK, and how would you implement a production Kafka platform on AWS?
  - How does MSK manage Kafka infrastructure, and what is the difference between MSK Provisioned and MSK Serverless?
  - How would you determine broker count, topic partitions, replication factor, retention and storage capacity?
  - How do multi-AZ replication, producer acknowledgements, minimum in-sync replicas and broker failover ensure reliability?
  - How would you configure networking, authentication, schema registry, MSK Connect and Debezium-based CDC?
  - How would you monitor consumer lag, handle broker and consumer failures, scale workloads and choose between MSK and Kinesis?
- How would you process streaming data on AWS while ensuring reliability and correctness?
  - How would you choose between Managed Service for Apache Flink, EMR Spark Structured Streaming, Glue Streaming and Lambda?
  - How do event time, processing time, windowing, watermarks and stateful processing work?
  - How do checkpoints, savepoints and state recovery enable fault-tolerant streaming applications?
  - What are at-most-once, at-least-once and exactly-once semantics, and how would you implement end-to-end effectively exactly-once processing?
  - How would you handle late events, duplicates, schema evolution, backpressure, streaming joins and historical replay while meeting latency SLAs?
- How would you implement Change Data Capture using AWS Database Migration Service?
  - How do DMS replication instances, endpoints, replication tasks, full loads and CDC work?
  - How does DMS capture changes using PostgreSQL WAL, MySQL binlogs, Oracle redo logs and other database transaction logs?
  - What is the difference between DMS, DMS Serverless and Debezium, and when would you choose each?
  - How would you preserve transaction ordering, handle inserts, updates, deletes and schema changes, and apply CDC records to Iceberg or Redshift?
  - How would you monitor replication lag, recover failed tasks or missing transaction logs and validate source-to-target consistency?

## Orchestration and Serverless Computing

- How does AWS Lambda work, and when should a data engineer use it?
  - How do Lambda execution environments, cold starts, warm starts, memory, CPU allocation and execution limits work?
  - What is the difference between synchronous invocations, asynchronous invocations and event source mappings?
  - How do Lambda concurrency, scaling, retries, throttling and failure handling work?
  - How would you securely connect Lambda to private databases, manage dependencies and credentials, and prevent downstream resource exhaustion?
  - How would you design an idempotent event-driven pipeline using Lambda, and when would you choose Glue, EMR, ECS or AWS Batch instead?
- How would you orchestrate data pipelines using Amazon MWAA, Step Functions and Glue Workflows?
  - How does Amazon MWAA work, and what are the responsibilities of Airflow schedulers, workers, executors and metadata databases?
  - How would you trigger and monitor Glue, EMR and other AWS jobs using Airflow operators, sensors and deferrable operators?
  - How would you manage retries, dependencies, concurrency, pools, catchup, backfills and overlapping executions?
  - How do Step Functions Standard and Express workflows, parallel states, Map states, service integrations and error handling work?
  - When would you choose MWAA, Step Functions or Glue Workflows, and how would you orchestrate hundreds of production pipelines?
- What is the difference between Amazon SQS, SNS and EventBridge?
  - How do message queues, publish-subscribe systems and event buses differ, and when would you use SQS, SNS or EventBridge?
  - How do SQS Standard and FIFO queues, visibility timeout, long polling, message ordering and deduplication work?
  - How do SNS fan-out, message filtering, EventBridge rules, scheduling and event replay work?
  - How would you implement retries, dead-letter queues, redrive policies and idempotent message consumption?
  - How would you design an event-driven data pipeline triggered by S3 uploads that handles traffic spikes, duplicate events and downstream failures?

## AWS Databases and Storage

- How would you choose the appropriate AWS database or storage service for a data engineering use case?
  - How do RDS, Aurora and Aurora Serverless differ, and how do read replicas, Multi-AZ deployments and RDS Proxy work?
  - How do DynamoDB partition keys, sort keys, secondary indexes, capacity modes, Streams and hot partitions work?
  - When would you choose Redshift, OpenSearch, Neptune or ElastiCache based on analytical, search, graph and low-latency access patterns?
  - How do S3, EBS and EFS differ, and when would you use DataSync, Transfer Family or AppFlow for data ingestion?
  - How would you select storage systems for pipeline metadata, checkpoints, historical analytics, high-throughput writes and low-latency data serving?

## Security and Data Governance

- How would you secure an enterprise data engineering platform on AWS?
  - How do encryption at rest, encryption in transit, AWS KMS, envelope encryption and different S3 encryption mechanisms work?
  - How would you implement least-privilege IAM, private networking, cross-account access, S3 bucket policies and Block Public Access?
  - How do Secrets Manager, Systems Manager Parameter Store, credential rotation and temporary credentials secure applications?
  - How do CloudTrail, CloudWatch, AWS Config, GuardDuty and Security Hub support auditing, compliance and threat detection?
  - How would you secure sensitive data across S3, Glue, EMR, Athena and Redshift and investigate unauthorized access or a suspected data breach?
- How would you implement data governance, privacy and tenant isolation on AWS?
  - How do Lake Formation, Glue Data Catalog, IAM permissions, LF-TBAC and fine-grained access controls work together?
  - How would you implement PII discovery, data classification, row-level security, column-level security, masking and tokenization?
  - How would you implement data ownership, business glossaries, data dictionaries, lineage and discovery using Glue and Amazon DataZone?
  - How would you implement logical and physical tenant isolation, cross-account data sharing, customer-specific encryption and regional data residency?
  - How would you enforce retention, right-to-erasure and audit requirements across data lakes, Iceberg snapshots, warehouses, backups and downstream systems?

## Monitoring, Reliability and Cost Optimization

- How would you implement monitoring, alerting and data quality for AWS data pipelines?
  - How do CloudWatch metrics, logs, alarms, dashboards, Logs Insights and custom metrics work?
  - Which infrastructure and application metrics would you monitor for Glue, EMR, Redshift, DMS, Lambda and MSK?
  - What is the difference between SLA, SLO and SLI, and how would you monitor data freshness, processing latency and pipeline availability?
  - How would you implement data quality rules, schema validation, anomaly detection, reconciliation and invalid-record quarantine?
  - How would you build a centralized observability framework for hundreds of pipelines with automated alerting, escalation and root-cause analysis?
- How would you make AWS data pipelines fault-tolerant, recoverable and production-ready?
  - How would you implement idempotency, retries, exponential backoff, checkpointing and atomic writes?
  - How would you recover from partial writes, concurrent updates, corrupted files, failed executions and late-arriving data without introducing duplicates?
  - How would you implement backups, S3 versioning, replication and disaster recovery based on RPO and RTO requirements?
  - How would you implement infrastructure as code using Terraform, CloudFormation or AWS CDK and manage development, staging and production environments?
  - How would you implement CI/CD, automated testing, schema contract validation, deployment rollback and zero-downtime streaming application upgrades?
- How would you optimize the cost of an AWS data engineering platform?
  - What are the major pricing components of S3, Glue, EMR, Redshift, Athena, Lambda, Kinesis and MSK?
  - How would you optimize compute costs using right-sizing, Auto Scaling, Spot instances, Savings Plans and serverless execution?
  - How would you optimize storage and processing costs using lifecycle policies, compression, partitioning, compaction and incremental processing?
  - How do cross-AZ transfers, cross-Region transfers, NAT Gateways, VPC endpoints and logging affect AWS costs?
  - How would you use Cost Explorer, AWS Budgets, Cost Anomaly Detection and cost allocation tags to reduce monthly costs without compromising SLAs?

## Enterprise Data Platform Design

- How would you design an enterprise-scale batch data engineering platform on AWS?
  - How would you implement a metadata-driven ingestion framework supporting full loads, incremental loads and CDC while minimizing the impact on source systems?
  - How would you design data lake layers, file formats, partitioning, Spark resource sizing, schema evolution and historical backfills?
  - How would you orchestrate 500+ pipelines, manage dependencies, serve downstream consumers and ensure SLA compliance?
  - How would you implement tenant isolation, governance, data residency, data quality, idempotency, failure recovery and disaster recovery?
  - How would you estimate infrastructure requirements, optimize costs, identify bottlenecks and scale the platform from 10 TB/day to 100 TB/day?
- How would you design a real-time streaming and CDC data platform on AWS?
  - How would you select between MSK, Kinesis, DMS and Debezium, and calculate the required streaming infrastructure capacity?
  - How would you design streaming processing using Spark or Flink, including partitioning, state management, event-time processing and windowing?
  - How would you handle transaction ordering, duplicate events, late-arriving data, schema evolution, checkpointing and exactly-once processing?
  - How would you serve real-time data through DynamoDB, Redshift, OpenSearch and Iceberg while supporting historical replay and reconciliation?
  - How would you monitor consumer lag, backpressure, throughput, latency, failures, disaster recovery and cost while scaling the platform?

# GCP and Cloud Data Pipelines


## GCP Fundamentals, IAM, Networking and Compute

- How is GCP infrastructure organized, and how would you design a resource hierarchy for an enterprise data platform?
  - How do organizations, folders, projects and resources interact, and how are policies inherited across these levels?
  - What factors determine whether a GCP resource should be zonal, regional, dual-regional, multi-regional or global?
  - Can resources in one GCP project access resources in another project, and how would you configure such access?
  - What is the difference between resource quotas, system limits, IAM policies and organization policies?
  - How would you organize projects for 100 customers with separate production environments, billing requirements and data residency restrictions?
- How does IAM work in GCP, and how would you implement secure authentication and authorization for data pipelines?
  - How does GCP evaluate IAM policies when permissions are granted or denied at different levels of the resource hierarchy?
  - What is the difference between service account impersonation, service account authentication and granting permissions to a service account?
  - How do Application Default Credentials work when an application runs locally versus inside Dataproc, Dataflow or Cloud Run?
  - How does Workload Identity Federation eliminate the need for long-lived service account keys?
  - A Dataflow job can read from Cloud Storage but receives a permission-denied error when writing to BigQuery in another project. How would you troubleshoot it?
- How would you design private and secure network connectivity for GCP data engineering workloads?
  - Why are GCP VPC networks global while subnets are regional, and how does this influence architecture design?
  - What is the difference between Shared VPC, VPC Peering, Private Service Connect and private services access?
  - How can a Dataproc cluster without public IP addresses access Cloud Storage, BigQuery and external internet services?
  - When would you choose Cloud VPN over Cloud Interconnect for ingesting data from on-premises databases?
  - A Dataflow pipeline cannot connect to a private PostgreSQL database despite having valid credentials. How would you diagnose the network issue?
- How would you choose between Compute Engine, GKE, Cloud Run and specialized GCP data processing services?
  - What are the architectural and operational differences between virtual machines, Kubernetes containers and serverless compute?
  - When would running Spark on Compute Engine or GKE be preferable to using Dataproc?
  - How do Cloud Run services, jobs and functions differ in execution models and workload suitability?
  - How do managed instance groups, autoscaling, Spot VMs and committed use discounts influence infrastructure decisions?
  - How would you select a compute service for short-running API ingestion, long-running batch jobs, continuous streaming and unpredictable processing workloads?

## Cloud Storage and Data Lake Architecture

- How does Google Cloud Storage work internally, and what makes it suitable for large-scale data engineering?
  - How does object storage differ from traditional file systems, and what is the significance of flat versus hierarchical namespaces?
  - What consistency and atomicity guarantees does Cloud Storage provide for object reads, writes, deletes and listings?
  - How do object generations, metagenerations and generation preconditions prevent concurrent-write conflicts?
  - How does Cloud Storage handle high request rates, parallel uploads, resumable uploads and large-object downloads?
  - What happens when a Spark job fails midway through writing thousands of objects to Cloud Storage, and how would you prevent incomplete datasets from being consumed?
- How would you design and optimize a petabyte-scale data lake on Cloud Storage?
  - How would you organize buckets and partition layouts for efficient querying, security, tenant isolation and lifecycle management?
  - How do Parquet, Avro and ORC differ when accessed through BigQuery, Spark and Dataflow?
  - How would you determine optimal file sizes and resolve a situation where a partition contains one million small files?
  - How would you choose between Standard, Nearline, Coldline and Archive storage while accounting for retrieval fees, minimum storage durations and access frequency?
  - How would you perform historical backfills, incremental ingestion, compaction and retention cleanup without interrupting production consumers?
- How would you implement a transactional lakehouse using BigLake, Apache Iceberg and Cloud Storage?
  - What limitations of traditional Cloud Storage-based data lakes are addressed by Apache Iceberg and Delta Lake?
  - How do Iceberg metadata files, manifests, snapshots and optimistic concurrency control support ACID transactions?
  - What is the difference between native BigQuery tables, external tables, BigLake tables and BigQuery-managed Iceberg tables?
  - How would you enable Spark and BigQuery to access the same underlying dataset without creating unnecessary copies?
  - What happens when multiple processing engines attempt to modify the same Iceberg table, and how would you manage commit conflicts, compaction and snapshot expiration?

## BigQuery

- How does BigQuery execute a distributed SQL query internally, and why can it process terabytes of data efficiently?
  - What roles do Dremel, Colossus, Jupiter and Borg play in BigQuery's architecture?
  - What happens internally from the moment a SQL query is submitted until its results are returned?
  - What are BigQuery slots, and how are they allocated across execution stages and concurrent queries?
  - How does BigQuery perform distributed joins, aggregations and shuffle operations without users managing worker nodes?
  - Why might two queries scanning the same volume of data have significantly different execution times and slot consumption?
- How would you design a high-throughput and reliable data ingestion framework for BigQuery?
  - When would you choose batch load jobs, streaming inserts, the Storage Write API or BigQuery Data Transfer Service?
  - What are default, committed, pending and buffered streams in the Storage Write API, and when would you use each?
  - How do stream offsets enable exactly-once writes, and what limitations still exist at the business-event level?
  - What happens if a producer successfully writes records to BigQuery but crashes before receiving the acknowledgement?
  - How would you ingest billions of records daily while handling schema changes, invalid records, ingestion quotas and duplicate prevention?
- How do partitioning and clustering work internally in BigQuery, and how would you choose the correct strategy?
  - What is the difference between ingestion-time, time-unit column and integer-range partitioning?
  - How does BigQuery organize clustered storage blocks, and why does the order of clustering columns matter?
  - Why might BigQuery scan an entire partitioned table even when the query contains a WHERE condition on the partition column?
  - When would clustering alone be more effective than combining partitioning and clustering?
  - A 50 TB transaction table is frequently queried by transaction date, customer ID and transaction status. How would you design its partitioning and clustering strategy?
- How would you investigate and optimize a BigQuery query that suddenly becomes slow or expensive?
  - How would you interpret the execution graph, stage-level statistics, slot milliseconds, shuffle bytes and input/output row counts?
  - How would you distinguish between excessive data scanning, insufficient slots, data skew, inefficient joins and shuffle-resource exhaustion?
  - Why can a query returning only 100 rows still scan several terabytes of data?
  - When would materialized views, BI Engine, search indexes, approximate aggregations or precomputed tables improve performance?
  - A query previously completed in 30 seconds but now takes 15 minutes despite unchanged SQL and similar input volume. How would you identify the root cause?
- How would you implement incremental processing, CDC and dimensional modeling efficiently in BigQuery?
  - How would you choose between star schemas, snowflake schemas and denormalized models using nested and repeated fields?
  - How would you implement SCD Type 1 and Type 2 while handling late-arriving updates and historical corrections?
  - Why can a MERGE statement scan a large portion of the target table even when only a few records are updated, and how would you optimize it?
  - How would you handle multiple updates and deletes for the same primary key arriving out of order through a CDC pipeline?
  - What happens when multiple pipelines execute concurrent DML operations against the same BigQuery table, and how would you prevent conflicts and inconsistent results?
- How would you manage BigQuery compute capacity, pricing and workload isolation in an enterprise environment?
  - What is the difference between on-demand and capacity-based pricing, and how would you determine which is more economical for a workload?
  - How do BigQuery editions, reservations, assignments, baseline slots, autoscaling slots and capacity commitments interact?
  - Can one team's expensive queries affect another team's workloads, and how would you implement workload isolation?
  - What is the difference between query-result caching, materialized views and BI Engine acceleration in terms of execution and cost?
  - An organization runs scheduled ETL jobs, hundreds of concurrent BI queries and unpredictable ad hoc workloads. How would you allocate reservations and manage capacity?

## Dataproc and Apache Spark

- How does Dataproc execute Spark workloads, and when would you choose it over Dataflow or BigQuery?
  - What happens internally when a Spark job is submitted to a Dataproc cluster?
  - What are the responsibilities of master nodes, primary workers, secondary workers, YARN, Spark drivers and executors?
  - What is the difference between persistent Dataproc clusters, ephemeral clusters and serverless Spark processing?
  - How does the Cloud Storage connector enable Spark to access object storage, and how does this differ from accessing HDFS?
  - If an existing Spark workload processes 20 TB daily, what factors would determine whether to retain Spark or migrate it to Dataflow or BigQuery?
- How would you size and optimize Dataproc infrastructure for large-scale Spark processing?
  - How would you estimate worker count, machine types, executor memory, executor cores and disk requirements for processing a 10 TB dataset?
  - How do Dataproc cluster autoscaling and Spark dynamic allocation interact, and why might enabling both not resolve every scaling problem?
  - What are the risks of using Spot VMs as secondary workers for shuffle-heavy Spark workloads?
  - How do Enhanced Flexibility Mode, shuffle storage and secondary-worker decommissioning affect workload resilience?
  - A cluster with 100 workers is significantly slower than expected while CPU utilization remains below 30%. How would you determine the bottleneck?
- How would you troubleshoot and recover a production Dataproc job that fails or performs poorly?
  - How would you correlate Spark UI metrics, YARN resource utilization, Cloud Logging and Cloud Monitoring to identify the root cause?
  - How would you distinguish executor heap exhaustion, memory-overhead exhaustion, driver OOM and disk-space exhaustion?
  - Why can reading data from Cloud Storage become a bottleneck even when the Spark cluster has sufficient CPU and memory?
  - What happens to Spark tasks, cached data and shuffle files when a Dataproc worker is unexpectedly terminated?
  - A Spark job fails after writing 80% of its output to Cloud Storage or BigQuery. How would you restart it without duplicating records or corrupting the target?

## Dataflow and Apache Beam

- How does Google Cloud Dataflow execute Apache Beam pipelines internally?
  - How do PCollections, PTransforms, ParDo, DoFn, GroupByKey and CombinePerKey form an Apache Beam pipeline?
  - What happens when an Apache Beam pipeline is submitted using the Dataflow Runner?
  - What is pipeline fusion, and how can fusion improve performance or restrict parallelism?
  - How does Dataflow determine the parallelism of a pipeline when users do not explicitly define partitions?
  - How does Dataflow's execution model differ from Spark's driver-executor and stage-task execution model?
- How does Dataflow handle event-time processing, windows, watermarks and late-arriving data?
  - Why is processing time insufficient for producing correct business aggregations in distributed streaming applications?
  - How do fixed, sliding and session windows differ, and when can session windows merge?
  - How does Dataflow estimate watermarks, and what happens when one source partition or processing stage falls behind?
  - How do early triggers, on-time triggers, late triggers, allowed lateness and accumulation modes affect generated results?
  - A pipeline produces five-minute sales aggregations, but some transactions arrive two hours late. How would you design the pipeline to maintain both low latency and accurate results?
- How does Dataflow provide fault tolerance and exactly-once processing?
  - How does Dataflow persist intermediate processing state and recover it when workers fail?
  - What is the difference between exactly-once and at-least-once processing modes, and when would you choose each?
  - Can a Beam DoFn execute multiple times even when Dataflow exactly-once processing is enabled?
  - How do stateful processing and timers support deduplication, session tracking and event-driven business logic?
  - A pipeline calls an external payment or notification API before completing a processing step. How would you prevent repeated external side effects during retries?
- How would you scale and optimize a Dataflow streaming pipeline processing hundreds of thousands of events per second?
  - What are Streaming Engine and Dataflow Shuffle, and how do they reduce processing-worker responsibilities?
  - How does Dataflow horizontal autoscaling work, and what factors can prevent it from adding effective processing capacity?
  - What causes hot keys, and how can fan-out, pre-aggregation and key redistribution improve parallelism?
  - Why might system lag continue increasing even when additional workers are provisioned?
  - How would you diagnose whether the bottleneck is Pub/Sub ingestion, Beam transformations, state management, shuffle or the downstream BigQuery sink?
- How would you deploy, upgrade and maintain Dataflow pipelines without losing data?
  - What are the differences between classic templates and Flex Templates, and which would you choose for pipelines with custom dependencies?
  - How would you design reusable Beam transformations and test windowing, late events and stateful logic before production deployment?
  - What is the difference between cancelling, draining, updating and replacing a running Dataflow pipeline?
  - What happens to existing processing state when a new pipeline version changes transformation identifiers, state definitions or windowing logic?
  - How would you deploy a breaking schema or application change while preserving processing continuity, supporting rollback and preventing duplicate downstream output?

## Pub/Sub, Kafka and Change Data Capture

- How does Google Cloud Pub/Sub handle distributed messaging, parallel consumption and scalability?
  - How do topics, subscriptions, publishers and subscribers interact, and how does Pub/Sub distribute messages among multiple subscribers?
  - Why does Pub/Sub not require users to configure partitions in the same way as Apache Kafka?
  - What is the difference between push, pull, StreamingPull and direct export subscriptions?
  - How do acknowledgement deadlines, lease extensions, flow control and publisher batching influence throughput and latency?
  - A subscription receives 100,000 messages per second but consumers process only 60,000 messages per second. How would you identify and resolve the bottleneck?
- How does Pub/Sub guarantee message delivery, ordering and reliable replay?
  - What happens when a subscriber processes a message successfully but fails before acknowledging it?
  - How does Pub/Sub exactly-once delivery work, and why does it not automatically guarantee end-to-end exactly-once business processing?
  - How do ordering keys affect subscriber parallelism, message redelivery and throughput?
  - How would you handle poison messages, repeated failures, expired acknowledgement deadlines and dead-letter topics?
  - A production bug causes three hours of incorrectly processed messages. How would you use snapshots, retention and seek operations to replay the affected data safely?
- When would you choose Pub/Sub over Apache Kafka or Google Cloud Managed Service for Apache Kafka?
  - How do Kafka consumer groups, partitions, offsets and brokers compare with Pub/Sub subscriptions and acknowledgement-based consumption?
  - How do retention, replay, ordering and message-delivery guarantees differ between the two platforms?
  - How would you compare throughput, latency, operational overhead, regional architecture and infrastructure cost?
  - What challenges would arise when migrating a Kafka-based CDC platform to Pub/Sub, particularly around partition ordering and offset-based recovery?
  - An organization requires Kafka Connect, log compaction, transactional producers and integration with multiple external systems. Which messaging platform would you select and why?
- How does Datastream perform log-based CDC, and how would you build a reliable replication pipeline using it?
  - How does Datastream capture database changes using mechanisms such as PostgreSQL WAL, MySQL binlogs and Oracle redo logs?
  - How does Datastream perform initial backfill while new database transactions continue to occur?
  - What happens when a record is updated or deleted while its initial historical version is still being backfilled?
  - How would you handle out-of-order changes, duplicate events, missing primary keys, schema changes and expired source transaction logs?
  - When would you use direct Datastream-to-BigQuery replication versus a Datastream-to-Cloud Storage-to-Dataflow architecture?

## Cloud Composer and Serverless Orchestration

- How does Cloud Composer execute Airflow workflows, and how would you scale it for hundreds of data pipelines?
  - What happens internally from DAG parsing and scheduling to task execution and status updates?
  - How do schedulers, executors, workers, triggerers and the Airflow metadata database interact within Cloud Composer?
  - How do Airflow pools, DAG concurrency, task concurrency, worker autoscaling and scheduler capacity influence overall throughput?
  - What is the difference between polling sensors, reschedule-mode sensors and deferrable operators, and how do they affect worker utilization?
  - A Composer environment has 500 DAGs, thousands of scheduled tasks and increasing task-queue delays. How would you identify and resolve the bottleneck?
- How would you choose between Cloud Composer, Workflows, Cloud Run, Cloud Scheduler and Eventarc?
  - What are the architectural differences between schedule-driven, dependency-driven and event-driven orchestration?
  - When would Google Cloud Workflows be preferable to Airflow for coordinating BigQuery, Dataflow and Dataproc jobs?
  - How would you trigger a processing pipeline whenever a new file arrives in Cloud Storage without running a continuously active scheduler?
  - What happens if the same Cloud Storage event triggers multiple Cloud Run executions, and how would you implement idempotency?
  - How would you design an event-driven workflow that launches a long-running processing job, monitors completion, handles failures and triggers downstream processing without keeping compute resources unnecessarily active?

## GCP Databases and Storage Services

- How would you select the appropriate GCP database or storage service for different enterprise data engineering workloads?
  - How do Cloud SQL, AlloyDB and Spanner differ in architecture, transaction guarantees, replication, horizontal scalability and availability?
  - How does Spanner provide distributed transactions and external consistency using TrueTime?
  - How does Bigtable organize data using row keys, tablets and column families, and why can sequential row keys cause hotspots?
  - When would you select Bigtable, Firestore, Memorystore or BigQuery for low-latency serving, caching, document storage and analytical workloads?
  - How would you migrate a 50 TB transactional database to GCP with minimal downtime using Database Migration Service, Datastream, Storage Transfer Service and appropriate target databases?

## Security, Data Governance and Privacy

- How would you design a secure, multi-tenant enterprise data platform on GCP?
  - How would you implement project-level, dataset-level, table-level, row-level and column-level access controls for different customers?
  - What is the difference between IAM and VPC Service Controls, and why might IAM alone be insufficient to prevent data exfiltration?
  - How do Google-managed encryption keys, customer-managed encryption keys, Cloud KMS and envelope encryption work, and what happens when a required encryption key becomes unavailable?
  - How would you use BigQuery authorized views, row access policies, policy tags and dynamic data masking to protect sensitive information?
  - An enterprise has 100 customers sharing the same processing infrastructure, but no customer should ever access another customer's records. How would you enforce and validate tenant isolation?
- How would you implement centralized data governance and regulatory compliance on GCP?
  - How would you use Google's data catalog and governance capabilities to implement metadata discovery, business glossaries, data ownership, classification and lineage?
  - How would you automatically discover and classify PII across thousands of BigQuery tables and Cloud Storage objects using Sensitive Data Protection?
  - What is the difference between masking, hashing, encryption, tokenization and pseudonymization, and when would you choose each?
  - How would you trace a customer record from its source database through Datastream, Dataflow, Cloud Storage and BigQuery to its final BI dashboard?
  - How would you enforce EU-only data residency, including processing locations, storage locations, backups, logs, cross-region transfers and administrative access?

## Monitoring, Data Quality and Production Reliability

- How would you build an enterprise-grade observability and data quality framework for GCP data pipelines?
  - How would you correlate Cloud Monitoring metrics, Cloud Logging entries, Cloud Audit Logs and application-level execution metadata across different GCP services?
  - Which metrics would you monitor to identify Pub/Sub backlog, Dataflow system lag, Datastream replication delay, BigQuery slot contention and Dataproc resource bottlenecks?
  - How would you distinguish infrastructure availability from actual business-data availability when defining SLIs, SLOs and SLAs?
  - How would you implement reusable data quality rules, schema contracts, anomaly detection, record-level quarantine and source-to-target reconciliation?
  - All pipeline jobs report successful execution, but a business dashboard contains incorrect and outdated data. How would you detect, investigate and prevent this type of silent failure?
- How would you design a GCP data platform to recover from infrastructure failures, processing failures and regional outages?
  - How would you implement idempotent processing, atomic publication, retry mechanisms and checkpoint-based recovery across BigQuery, Dataflow, Dataproc and Cloud Storage?
  - What happens when a pipeline writes data successfully but fails before updating its execution metadata or source checkpoint?
  - How would you design disaster recovery for a platform using regional BigQuery datasets, Cloud Storage buckets, Pub/Sub, Dataflow and transactional databases?
  - How would you manage infrastructure dependencies, environment consistency, Terraform state, configuration drift and infrastructure recovery?
  - How would you implement CI/CD, automated testing, controlled releases and rollback strategies for hundreds of interconnected batch and streaming pipelines without disrupting downstream consumers?

## Cost Optimization

- How would you investigate and reduce the cost of a large-scale GCP data platform without compromising performance or SLAs?
  - How are Cloud Storage, BigQuery, Dataproc, Dataflow, Pub/Sub, Datastream, Cloud Composer and Cloud Run billed, and what are their less obvious cost components?
  - How would you identify whether excessive costs originate from overprovisioned compute, inefficient queries, unnecessary data movement, excessive logging or storage inefficiencies?
  - When can serverless execution become more expensive than provisioned infrastructure, and how would you evaluate the break-even point?
  - How would you reduce costs using incremental processing, partition pruning, slot management, Spot VMs, ephemeral clusters, storage lifecycle policies and regional colocation?
  - The monthly GCP bill increases from $50,000 to $90,000 while data volume increases by only 10%. How would you investigate the increase, attribute costs to individual workloads and implement preventive controls?

## End-to-End System Design

- Design an enterprise-scale, multi-tenant batch data engineering platform on GCP.
> Historical data: 100 TB
> Daily ingestion: 10 TB
> Future ingestion: 100 TB/day
> Source tables: 2,000+
> Data pipelines: 500+
> Customers: 100+
> Freshness SLA: 30 minutes
> Sources: Databases, APIs, SaaS and files
> Consumers: BI, analytics, APIs and ML
> Security: PII protection and tenant isolation
> Compliance: Regional data residency
> Processing: Batch, micro-batch and CDC
> Design the complete architecture, covering ingestion, storage, transformation, orchestration, serving, governance and production operations.
  - Ingestion architecture: How would you build a reusable, metadata-driven ingestion framework using Datastream, Dataflow, Cloud Run and other appropriate services that supports thousands of heterogeneous source tables without overloading source databases?
  - Storage and processing architecture: How would you decide which datasets should reside in native BigQuery tables versus Apache Iceberg tables on Cloud Storage, and which transformations should execute using BigQuery, Dataproc or Dataflow?
  - Capacity estimation: How would you calculate ingestion bandwidth, storage requirements, processing parallelism, Dataproc worker capacity and BigQuery slot requirements to support 100 TB/day while meeting the 30-minute freshness SLA?
  - Orchestration and governance: How would you orchestrate 500+ pipelines using Cloud Composer, manage cross-pipeline dependencies, prioritize critical workloads and enforce centralized data quality, lineage, PII protection, tenant isolation and regional compliance?
  - Reliability and optimization: If a regional outage or pipeline defect corrupts the previous 24 hours of processed data, how would you recover, replay and reconcile affected datasets while continuing current ingestion, meeting RPO/RTO requirements and controlling recovery costs?
- Design a real-time streaming and CDC data platform on GCP capable of processing one million events per second.
> Peak throughput: 1 million events/second
> Average event size: 1 KB
> End-to-end latency: Below 10 seconds
> Data sources: Application events and database CDC
> Processing: Stateful and stateless
> Processing guarantees: Effectively exactly-once
> Use cases: Fraud detection and real-time analytics
> Consumers: BI dashboards, APIs and operational systems
> Late events: Up to 24 hours
> Historical replay: Required
> Scalability: Elastic scaling
> Reliability: Fault tolerance and disaster recovery
> Design an architecture that provides low-latency processing, correct business outcomes, scalable infrastructure and predictable operating costs.
  - Streaming infrastructure and capacity: How would you choose between Pub/Sub and managed Kafka, calculate messaging bandwidth, retention capacity, publisher/subscriber parallelism, partition requirements and Dataflow worker capacity for one million events per second?
  - Stream-processing architecture: How would you implement stateful fraud detection, rolling aggregations, stream-stream joins and reference-data enrichment using Apache Beam while handling hot keys, out-of-order events, watermarks, late data and backpressure?
  - Exactly-once and consistency: How would you guarantee that a financial transaction is neither lost nor counted twice when publishers retry, Dataflow workers restart, CDC records arrive out of order or downstream systems fail after partially accepting writes?
  - Serving architecture: How would you combine BigQuery, Bigtable, Spanner, Memorystore and Cloud Storage to support real-time dashboards, millisecond-level operational lookups, historical analytics and long-term event replay without creating unnecessary data duplication?
  - Failure recovery and scalability: If incoming traffic suddenly doubles while BigQuery becomes a bottleneck and Dataflow's system lag begins increasing, how would you protect ingestion, maintain processing correctness, scale the platform, recover accumulated backlog and control infrastructure costs?

# Data Engineering and End-to-End System Design

- How would you design a real-time fraud-detection pipeline?
- How would you design a log-ingestion and analytics platform similar to ELK?
- How would you design a data pipeline for late-arriving events?
- How would you backfill six months of data without affecting production workloads?
- How would you design a recommendation system for an e-commerce platform?
- How would you migrate a 10 TB daily pipeline safely?
- How would you handle a single bad record that breaks a Spark job?
- How would you ensure data quality and production monitoring in a data pipeline?
- What are the trade-offs between batch and streaming architectures?

# Data Modeling

- When would you choose a star schema instead of a snowflake schema, and why?
- How do you model slowly changing dimensions?
  - When would you use SCD Type 1, Type 2, or Type 3?
- How do you model event-based data such as clicks, logs, and transactions?
- How do you design a data model that supports both real-time and batch analytics?
- How do you handle many-to-many relationships in analytical models?
- How do you model semi-structured data such as JSON, Avro, or nested records?
  - When should data remain nested, and when should it be flattened?
- How do you design a data model for late-arriving data?
- How do you model high-cardinality dimensions?
- How do you model incremental loads and backfills?
- How do you design a data model that works across multiple source systems?

# Database Design, Normalization, and Scaling

- How do you design a database for a large-scale application?
  - What is the business domain?
  - What scale must the system support?
  - Is the workload read-heavy or write-heavy?
  - Is strong consistency required?
  - Is reporting or analytics required?
  - What are the most frequent queries?
  - Which columns are commonly used in `WHERE`, `JOIN`, and `ORDER BY` clauses?
  - Is ACID compliance required?
  - Which transaction isolation level is appropriate?
  - Should the system use optimistic or pessimistic locking?
- What is normalization?
  - Why is normalization important?
  - What are 1NF, 2NF, 3NF, and the higher normal forms?
  - Why is 3NF important?
  - What should you do after reaching 3NF?
- What is denormalization?
  - When should you denormalize a database?
- In an order-item model, is quantity dependent only on `order_id`?
  - What does quantity represent in that relationship?
  - What is the correct functional dependency?
- How do you choose primary keys?
  - When should you use natural keys, surrogate keys, UUIDs, or auto-incrementing IDs?
- How do you design indexes?
  - How do query patterns influence index design?
  - When should you use a composite index?
  - How do too many indexes affect writes?
- How do you model one-to-many and many-to-many relationships?
- How do you handle database schema evolution?
- How do you ensure data consistency?
  - How do constraints, transactions, isolation levels, and locking contribute to consistency?
- How do you scale a database?
  - When should you use vertical scaling, read replicas, partitioning, or sharding?
- How do you design a database for high availability?
  - How do replication, failover, backups, and multi-zone deployment remove single points of failure?

# Low-Level Design and Concurrency Scenarios

- How would you design BookMyShow at the low level?
  - What are its requirements, entities, relationships, database tables, classes, and booking states?
  - How do you model seat availability separately for each show?
  - How do you prevent two users from booking the same seat?
  - How do seat locks expire after a payment failure or timeout?
  - How do you handle booking and payment failures?
- Why use Redis-based seat locking?
  - Why might database-only locking be insufficient at high scale?
  - Is double booking still possible, and how would you prevent it?
- How would you design Uber at the low level?
  - How do you model users, drivers, vehicles, driver locations, rides, and payments?
  - How do you find and atomically assign a nearby available driver?
  - How do you prevent two users from receiving the same driver?
  - How do you handle ride-state transitions, failures, and retries?
- How would you design an Amazon-like e-commerce platform at the low level?
  - How do you model products, carts, inventory, orders, payments, and shipments?
  - Why should stock be reserved instead of reduced immediately when an item is added to a cart?
  - Why use Redis in the inventory-reservation flow?
  - How do you prevent overselling during a flash sale?
  - How do you release reserved inventory after payment failure or timeout?
