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

# Data Warehouse

## Part 1: Data Warehousing Concepts — Interview Questions / Section 1: Fundamentals and architecture

- What is a data warehouse, and why do organizations need one?
  - How is a data warehouse different from a transactional database?
  - What are the differences between OLTP and OLAP?
  - Why are OLTP databases unsuitable for large-scale analytical workloads?
  - When would you not recommend a data warehouse?

- What are the differences between a data warehouse, a data lake, and a data lakehouse?
  - What are the advantages and limitations of each?
  - Can a data lakehouse replace a traditional data warehouse?
  - When would you use both a data lake and a data warehouse?
  - How do Iceberg, Delta Lake, and Hudi fit into this architecture?

- Can you explain the end-to-end architecture of a modern enterprise data warehouse?
  - What are the different architectural layers?
  - Why do we need a staging layer?
  - What are raw, cleansed, curated, and serving layers?
  - How does medallion architecture fit into data warehousing?
  - What are EDWs, data marts, and operational data stores?

- How does a modern distributed data warehouse work internally?
  - What is massively parallel processing (MPP)?
  - How is MPP different from SMP?
  - What are shared-nothing and shared-disk architectures?
  - What are the responsibilities of coordinator and worker nodes?
  - How is a query distributed across compute resources?
  - How are intermediate results combined?

- Why do modern cloud data warehouses separate storage and compute?
  - What problems does this architecture solve?
  - How does it enable independent scaling?
  - What are the implications for performance and cost?
  - What are the trade-offs compared with tightly coupled storage and compute?
  - How does serverless architecture extend this model?
## Part 1: Data Warehousing Concepts — Interview Questions / Section 2: Dimensional modeling

- What is dimensional modeling, and why is it widely used in data warehousing?
  - How is it different from traditional relational modeling?
  - What are the differences between OLTP normalization and warehouse denormalization?
  - What are the advantages and disadvantages of denormalization?
  - When would you prefer a normalized warehouse model?

- Explain the Kimball, Inmon, and Data Vault approaches to data warehouse modeling.
  - What is the difference between top-down and bottom-up approaches?
  - What are hubs, links, and satellites in Data Vault?
  - Which approach would you recommend for a large enterprise?
  - Can these approaches coexist within the same architecture?

- What are star, snowflake, and galaxy schemas?
  - How do they differ in storage, maintainability, and query performance?
  - Why does a star schema generally require fewer joins?
  - When would you normalize a dimension?
  - Which schema would you use for an enterprise with multiple business processes?

- What are fact tables and dimension tables? How do you design them?
  - What is the grain of a fact table?
  - Why must the grain be defined before selecting measures and dimensions?
  - Can a fact table exist without numerical measures?
  - What happens when different grains are mixed in the same fact table?
  - How do you handle many-to-many relationships?

- What are the different types of fact tables and measures?
  - What are transaction, periodic snapshot, and accumulating snapshot fact tables?
  - What is a factless fact table?
  - What are additive, semi-additive, and non-additive measures?
  - Why can account balances not simply be summed across time?
  - How would you model ratios and percentages?

- What are the different types of dimensions used in dimensional modeling?
  - What are conformed, junk, degenerate, and role-playing dimensions?
  - What are mini-dimensions and outrigger dimensions?
  - What is a bridge table?
  - How would you share a customer dimension across multiple fact tables?
  - What is a dimensional bus matrix?

- What is the difference between a natural key, business key, and surrogate key?
  - Why are surrogate keys used in data warehouses?
  - How do surrogate keys help maintain historical records?
  - How would you generate surrogate keys in a distributed environment?
  - How do you handle missing or unknown dimension keys?

- How would you model multiple business processes without introducing double-counting?
  - How would you join orders, payments, shipments, and refunds?
  - What happens when multiple fact tables have different grains?
  - What is a fan-out or exploding join?
  - When would you aggregate facts before joining?
  - How would you validate the accuracy of the resulting business metrics?
## Part 1: Data Warehousing Concepts — Interview Questions / Section 3: Slowly changing dimensions and historical data

- What are slowly changing dimensions, and how do you choose an appropriate SCD type?
  - Explain SCD Types 0 through 7.
  - What are the practical differences between Types 1, 2, and 3?
  - When would you use a hybrid SCD approach?
  - Can different attributes within the same dimension follow different SCD strategies?

- How would you implement an SCD Type 2 dimension in a production data warehouse?
  - How do you detect changed records?
  - How do you maintain effective start dates, end dates, and current-record flags?
  - How would you implement SCD Type 2 using SQL MERGE or Spark?
  - How do you handle multiple changes to a record on the same day?
  - How do you prevent duplicate active records and overlapping date ranges?
  - How do you handle deletes?

- How would you handle late-arriving facts and dimensions?
  - What happens when a fact arrives before its corresponding dimension?
  - How would you handle an unknown dimension record?
  - What happens when a historical dimension change arrives late?
  - How do you associate a historical fact with the correct dimension version?
  - How do you correct historical reports?

- How would you design a warehouse that supports historical and point-in-time reporting?
  - What is temporal data modeling?
  - What is bitemporal data modeling?
  - What is the difference between business-effective time and system-recorded time?
  - How would you reproduce a financial report exactly as it appeared six months ago?
  - How do you handle retroactive business corrections?
## Part 1: Data Warehousing Concepts — Interview Questions / Section 4: ETL, ELT, CDC and orchestration

- What are the differences between ETL and ELT, and when would you choose each?
  - Why do modern cloud warehouses favor ELT?
  - When should transformations happen outside the warehouse?
  - When would you choose Spark over warehouse-native SQL?
  - What are the cost, security, and performance trade-offs?

- How would you design an incremental data loading framework?
  - What are full loads, incremental loads, and CDC loads?
  - How do you maintain a high watermark?
  - How do you handle multiple records with identical timestamps?
  - How do you process updates and deletes?
  - How do you recover from a partially completed load?
  - How do you ensure data is neither missed nor duplicated?

- How would you implement CDC from a transactional database into a data warehouse?
  - What is the difference between timestamp-based and log-based CDC?
  - How would you use Debezium, Kafka, or AWS DMS?
  - How do you transition from an initial snapshot to continuous CDC?
  - How do you handle out-of-order and duplicate events?
  - How do you propagate hard deletes?
  - How do you handle schema evolution?

- How do you ensure idempotency and exactly-once outcomes in warehouse pipelines?
  - What is the difference between exactly-once delivery and exactly-once processing?
  - How do you design retry-safe MERGE operations?
  - How do you deduplicate events?
  - What happens if a job successfully writes data but fails before updating its checkpoint?
  - How do you coordinate source offsets and target commits?

- How would you design a framework for historical backfills and data reprocessing?
  - How do you backfill several years of data?
  - How do you prevent historical loads from affecting production workloads?
  - How do you avoid overwriting newer CDC updates?
  - How do you validate backfilled data?
  - How do you make the backfill restartable?

- How do you manage schema evolution in a data warehouse?
  - What is schema drift?
  - How do you handle added, deleted, or renamed columns?
  - What happens when a source column's data type changes?
  - How do you maintain backward compatibility?
  - What are data contracts?
  - How do you prevent downstream dashboards from breaking?

- How would you orchestrate an enterprise data warehouse using Airflow?
  - How would you design dependencies across hundreds of pipelines?
  - How do you manage retries, backfills, and partial failures?
  - How do you implement data freshness SLAs?
  - How do you prevent overlapping pipeline executions?
  - How do you implement alerting and automated recovery?
## Part 1: Data Warehousing Concepts — Interview Questions / Section 5: Storage internals and distributed query execution

- Why do data warehouses use columnar storage instead of row-oriented storage?
  - How are records stored in each architecture?
  - Why does columnar storage improve analytical query performance?
  - How does columnar storage improve compression?
  - Explain dictionary encoding, run-length encoding, and delta encoding.
  - What are the disadvantages of columnar storage?

- What is the difference between partitioning, clustering, sorting, and data distribution?
  - What problem does each technique solve?
  - How do you select partitioning and clustering columns?
  - How does high cardinality affect these decisions?
  - What happens when data is unevenly distributed?
  - What are the disadvantages of over-partitioning?

- How do data warehouses minimize the amount of data scanned by a query?
  - What are partition pruning and data skipping?
  - What are predicate and projection pushdown?
  - How do zone maps and min-max statistics work?
  - Why might a query scan the entire table despite having a filter?
  - How can functions and implicit type conversions affect pruning?

- What happens internally when you execute a SQL query against a distributed data warehouse?
  - How do parsing, semantic analysis, and optimization work?
  - What is the difference between logical and physical execution plans?
  - What is a cost-based optimizer?
  - How are execution stages created and distributed?
  - What is vectorized query execution?
  - How are intermediate results shuffled and aggregated?

- How do distributed data warehouses execute joins?
  - Explain hash joins, sort-merge joins, and nested-loop joins.
  - What is a broadcast join?
  - What is a distributed shuffle join?
  - How does the optimizer select a join strategy?
  - How do table statistics and cardinality estimates influence that decision?
  - How would you optimize a join between two billion-row tables?

- What is data skew, and how does it affect a distributed data warehouse?
  - How do storage skew and execution skew differ?
  - How do you identify skew from an execution plan?
  - Why can high-cardinality columns still cause skew?
  - How do you handle hot keys and NULL-heavy columns?
  - What techniques can mitigate skewed joins and aggregations?

- How do distributed data warehouses perform aggregations?
  - What are partial and final aggregations?
  - Why do high-cardinality aggregations require more resources?
  - How is COUNT DISTINCT executed across workers?
  - What are approximate aggregation algorithms?
  - What is HyperLogLog?
  - When would you prefer approximate results over exact results?
## Part 1: Data Warehousing Concepts — Interview Questions / Section 6: Query optimization and workload management

- How would you approach optimizing a slow SQL query in a data warehouse?
  - How do you analyze the execution plan?
  - How do you identify expensive scans, joins, sorts, and aggregations?
  - How do you detect unnecessary data redistribution?
  - How do you reduce the amount of scanned data?
  - How would you optimize window functions and large GROUP BY operations?
  - How do you measure whether your optimization was successful?

- What are the differences between views, materialized views, aggregate tables, and cached query results?
  - When would you use each?
  - How are materialized views refreshed?
  - What is incremental refresh?
  - What is automatic query rewriting?
  - What are the freshness, storage, and maintenance trade-offs?

- Why do modern cloud data warehouses often avoid traditional database indexes?
  - How do zone maps and storage metadata replace some index use cases?
  - What are the trade-offs between indexes and clustering?
  - When is an index still beneficial?
  - How would you optimize highly selective lookup queries?

- How do you manage concurrent workloads in a data warehouse?
  - What is workload isolation?
  - How do query priorities and queues work?
  - What causes query contention?
  - How do you isolate ETL from BI and ad hoc workloads?
  - When would you scale vertically versus horizontally?
  - How do you prevent a single expensive query from affecting other users?
## Part 1: Data Warehousing Concepts — Interview Questions / Section 7: Governance, data quality and reliability

- How would you implement data quality and reconciliation in an enterprise warehouse?
  - What data quality dimensions would you monitor?
  - How do you validate uniqueness, completeness, and referential integrity?
  - How would you reconcile financial balances between source and target?
  - How do you detect anomalies in daily ingestion volumes?
  - How do you handle rejected records and automated quality failures?

- How would you implement enterprise data governance?
  - What are metadata management, data catalogs, and data lineage?
  - What is the difference between technical and business metadata?
  - How do you track column-level lineage?
  - What is a semantic layer?
  - How do you maintain consistent KPI definitions across departments?

- How would you secure sensitive data in a multi-tenant warehouse?
  - Explain RBAC and ABAC.
  - How do row-level and column-level security work?
  - What is dynamic data masking?
  - What are the differences between encryption, hashing, tokenization, and masking?
  - How do you implement tenant isolation?
  - How do you audit access to sensitive data?

- How would you design backup, disaster recovery, and business continuity for a data warehouse?
  - What are RPO and RTO?
  - What is the difference between backup and replication?
  - How would you design cross-region disaster recovery?
  - How would you recover an accidentally dropped table?
  - How do you test disaster recovery procedures?
  - How do you enforce data residency and retention requirements?
## Part 2: AWS Amazon Redshift / Section 8: Redshift architecture and internals

- What is Amazon Redshift, and how is it different from a traditional relational database such as PostgreSQL?
  - Why is Redshift suitable for analytical workloads?
  - How does Redshift implement massively parallel processing?
  - Why is Redshift not recommended for transactional workloads?
  - What are its architectural advantages and limitations?

- Can you explain the internal architecture of Amazon Redshift?
  - What are the responsibilities of the leader node and compute nodes?
  - What are node slices?
  - How is data distributed across nodes and slices?
  - How do compute nodes communicate with each other?
  - What happens internally when a user submits a SQL query?
  - How are partial results consolidated?

- How does Redshift manage storage and compute resources?
  - What are the differences between DC2, RA3, and RG node types?
  - What is Redshift Managed Storage?
  - How does RA3 separate storage and compute?
  - How is frequently accessed data cached?
  - What happens when the dataset exceeds local storage capacity?
  - How would you select an appropriate node type?

- What is the difference between Redshift provisioned and Redshift Serverless?
  - What are namespaces and workgroups?
  - What are Redshift Processing Units (RPUs)?
  - How does Serverless scale compute resources?
  - How do their pricing models differ?
  - When would you choose provisioned Redshift over Serverless?
  - How would you migrate from provisioned to Serverless?

- How does Redshift scale to accommodate increasing data volumes and workloads?
  - What are elastic resize and classic resize?
  - How does resizing affect existing data distribution?
  - Does increasing the number of nodes always improve performance?
  - How do you determine the appropriate cluster size?
  - How do you scale without significantly disrupting production workloads?
## Part 2: AWS Amazon Redshift / Section 9: Distribution, sorting and storage optimization

- How does data distribution work in Amazon Redshift?
  - Explain EVEN, KEY, ALL, and AUTO distribution styles.
  - How does Redshift determine which node slice stores a record?
  - What happens when two large tables have the same distribution key?
  - What happens when their distribution keys are different?
  - What are the disadvantages of ALL distribution?
  - How would you choose a distribution style for fact and dimension tables?

- How would you choose an appropriate distribution key for a large fact table?
  - How do cardinality and data distribution influence your decision?
  - Should the distribution key always be a frequently used join column?
  - What happens when a distribution key contains many NULL values?
  - What happens if most records have the same distribution key value?
  - How do you balance join performance against storage skew?

- What are sort keys in Redshift, and how do they improve query performance?
  - What are compound and interleaved sort keys?
  - How does the order of compound sort key columns affect performance?
  - How do zone maps work with sort keys?
  - When would you choose a timestamp as the sort key?
  - Can a column be both a distribution key and a sort key?
  - How are newly inserted records maintained in sorted order?

- How does Redshift optimize table storage automatically?
  - What is Automatic Table Optimization (ATO)?
  - How does AUTO distribution work?
  - How does automatic sort key selection work?
  - What is column compression encoding?
  - How do AZ64, ZSTD, LZO, and RAW encodings differ?
  - When would you override automatic optimization decisions?

- How does Redshift handle database constraints and transactions?
  - Are primary and foreign key constraints enforced?
  - How does the optimizer use informational constraints?
  - What happens if declared primary keys are not actually unique?
  - How does Redshift implement transaction isolation?
  - How do concurrent writes affect analytical queries?
  - How would you troubleshoot transaction conflicts and locking issues?
## Part 2: AWS Amazon Redshift / Section 10: Data ingestion and incremental processing

- How would you design a high-throughput ingestion pipeline into Redshift?
  - How does the COPY command work internally?
  - Why is COPY faster than individual INSERT statements?
  - How do file size and file count affect parallel loading?
  - What file formats does Redshift support?
  - What is a manifest file?
  - How would you load 1 TB of data from S3 efficiently?

- How would you integrate Redshift with AWS Glue, Spark, and Amazon EMR?
  - What are the different ways to write Spark DataFrames into Redshift?
  - Why might a connector use S3 as an intermediate staging location?
  - When would you use JDBC rather than COPY?
  - How would you configure IAM roles and VPC connectivity?
  - How would you optimize large-scale data transfers?

- How would you implement incremental loading and upserts in Redshift?
  - How would you use staging tables?
  - How does the MERGE command work?
  - What happens when multiple source records match the same target record?
  - How would you implement CDC-based inserts, updates, and deletes?
  - How would you make the process idempotent?
  - How would you implement SCD Type 2 efficiently?

- How would you implement real-time or near-real-time ingestion into Redshift?
  - How would you use AWS DMS for database replication?
  - How does Redshift streaming ingestion work with Kafka, MSK, and Kinesis?
  - What is Redshift Zero-ETL integration?
  - How is Zero-ETL different from traditional CDC pipelines?
  - How would you handle duplicate and out-of-order events?
  - What are the limitations of continuous ingestion?

- How would you troubleshoot data loading failures in Redshift?
  - How do you identify malformed records?
  - How do you investigate COPY errors?
  - How do you handle data type mismatches?
  - What happens when a COPY operation fails midway?
  - How do you safely retry a failed ingestion job?
  - How do you reconcile source and target records?
## Part 2: AWS Amazon Redshift / Section 11: Query execution and performance optimization

- How would you analyze and optimize a Redshift query execution plan?
  - How do you use EXPLAIN?
  - What do DS_DIST_NONE, DS_DIST_BOTH, and DS_BCAST_INNER mean?
  - How do you identify expensive redistribution operations?
  - How does Redshift choose between hash, merge, and nested-loop joins?
  - How do stale statistics affect query execution?
  - How would you optimize joins between two large fact tables?

- What are VACUUM and ANALYZE in Redshift, and why are they required?
  - What happens internally when records are updated or deleted?
  - Why can deleted records continue consuming storage?
  - What are the different VACUUM operations?
  - What does ANALYZE update?
  - How does automatic vacuuming work?
  - How do you identify tables requiring maintenance?
  - Can maintenance operations affect production workloads?

- How would you identify and resolve data skew in Redshift?
  - How do you identify uneven distribution across node slices?
  - What is the difference between storage skew and processing skew?
  - Why might one slice process significantly more data than others?
  - How would you redesign the distribution key?
  - How would you resolve skew without modifying the entire table immediately?

- How does Redshift improve performance using caching and materialized views?
  - How does result caching work?
  - When can cached results be reused?
  - What is a materialized view?
  - What is the difference between incremental and full refresh?
  - How does automatic query rewriting work?
  - What is AQUA, and how does it fit into Redshift's architectural evolution?

- A Redshift query is spilling intermediate results to disk. How would you troubleshoot it?
  - Why does disk spilling occur?
  - How do you identify disk-based query execution?
  - How do large joins and aggregations affect memory consumption?
  - Would increasing compute capacity solve the problem?
  - How could query rewriting or workload configuration help?
## Part 2: AWS Amazon Redshift / Section 12: Workload management and concurrency

- How does Workload Management (WLM) work in Redshift?
  - What is the difference between automatic and manual WLM?
  - How do query queues work?
  - How are memory and compute resources allocated?
  - How do query priorities affect execution?
  - How would you isolate ETL, BI, and ad hoc workloads?
  - How would you prevent resource starvation?

- How does Redshift handle high query concurrency?
  - What is Concurrency Scaling?
  - What is Short Query Acceleration (SQA)?
  - How are these features different?
  - What are Query Monitoring Rules (QMR)?
  - How would you handle hundreds of concurrent dashboard users?
  - How would you control the additional costs of concurrency scaling?
## Part 2: AWS Amazon Redshift / Section 13: Redshift Spectrum and lakehouse integration

- What is Redshift Spectrum, and how does it work internally?
  - How does Spectrum query data directly from Amazon S3?
  - What are external schemas and external tables?
  - How does Spectrum integrate with AWS Glue Data Catalog?
  - Where does query processing happen?
  - How does predicate pushdown work?
  - How is Spectrum billed?

- When would you store data inside Redshift versus querying it through Spectrum?
  - How do performance and cost differ?
  - How do Parquet and partitioning improve Spectrum performance?
  - Can you join internal Redshift tables with external tables?
  - How would you optimize a query joining S3 data with warehouse data?
  - How does Redshift integrate with Apache Iceberg?
## Part 2: AWS Amazon Redshift / Section 14: Security, monitoring and production scenarios

- How would you implement security and governance in Redshift?
  - How do IAM roles and database roles differ?
  - How do you implement row-level security?
  - How do you restrict access to specific columns?
  - How does dynamic data masking work?
  - How do AWS KMS and encryption work?
  - What is enhanced VPC routing?
  - How do you audit database access?

- How does Redshift Data Sharing work?
  - Can multiple clusters query the same data without copying it?
  - How does cross-account and cross-region sharing work?
  - How does data sharing help isolate workloads?
  - How do you manage producer and consumer permissions?
  - What are the cost and performance implications?

- How would you monitor a production Redshift environment?
  - Which CloudWatch metrics would you monitor?
  - What are SYS monitoring views and STL, STV, and SVL views?
  - How do you identify long-running and queued queries?
  - How do you monitor storage utilization and distribution skew?
  - How do you detect locking and transaction conflicts?
  - How would you implement automated alerts?

- A Redshift query previously completed in 30 seconds but now takes 20 minutes. How would you investigate?
  - Has the data volume increased?
  - Has the execution plan changed?
  - Are statistics stale?
  - Is the query waiting in a WLM queue?
  - Is excessive data redistribution occurring?
  - Is the query spilling to disk?
  - How would you distinguish an infrastructure problem from a SQL problem?

- How would you implement disaster recovery and optimize the cost of a Redshift environment?
  - How do automatic and manual snapshots work?
  - How would you implement cross-region recovery?
  - How do you recover an accidentally deleted table?
  - How would you identify underutilized compute resources?
  - When would you choose Reserved Instances or Serverless?
  - How would you reduce storage and compute costs without compromising SLAs?
## Part 3: Snowflake / Section 15: Snowflake architecture and internals

- What is Snowflake, and how is it architecturally different from traditional data warehouses?
  - What is a multi-cluster shared-data architecture?
  - How does Snowflake separate storage and compute?
  - How does Snowflake provide workload isolation?
  - How is Snowflake different from Redshift's MPP architecture?
  - What are the advantages and limitations of Snowflake?

- Can you explain Snowflake's three-layer architecture?
  - What are the responsibilities of the database storage layer?
  - What is the query processing layer?
  - What is the cloud services layer?
  - Which layer handles authentication, metadata, and query optimization?
  - What happens internally when a SQL query is submitted?
  - How do multiple virtual warehouses access the same underlying data?

- How does Snowflake store and organize data internally?
  - What are micro-partitions?
  - How are micro-partitions created?
  - Are micro-partitions mutable or immutable?
  - What metadata is stored for each micro-partition?
  - How does Snowflake use metadata for query optimization?
  - What happens internally when records are updated or deleted?
## Part 3: Snowflake / Section 16: Virtual warehouses and compute management

- What is a virtual warehouse in Snowflake?
  - What are the different warehouse sizes?
  - How does a warehouse execute distributed queries?
  - How do you select an appropriate warehouse size?
  - What are Snowpark-optimized warehouses?
  - Can multiple virtual warehouses access the same tables?
  - Does increasing warehouse size always improve query performance?

- How does Snowflake handle scaling and concurrent workloads?
  - What is the difference between scaling up and scaling out?
  - What is a multi-cluster warehouse?
  - What are standard and economy scaling policies?
  - How does Snowflake handle queued queries?
  - When would you create a separate warehouse rather than resize an existing one?
  - How would you isolate ETL, BI, and data science workloads?

- How do auto-suspend and auto-resume work in Snowflake?
  - What happens to compute resources when a warehouse is suspended?
  - What happens to the warehouse's local cache?
  - Does frequent suspension affect query performance?
  - How would you configure auto-suspend for batch versus interactive workloads?
  - How do minimum billing periods influence this decision?
## Part 3: Snowflake / Section 17: Micro-partitions, clustering and performance

- How does micro-partition pruning work in Snowflake?
  - How does Snowflake identify which micro-partitions to scan?
  - How are minimum and maximum column values used?
  - Why might a query scan most micro-partitions despite having a WHERE clause?
  - How do data insertion patterns influence pruning?
  - How would you measure pruning effectiveness?

- What are clustering keys in Snowflake, and when should you use them?
  - What is natural clustering?
  - What are clustering depth and clustering overlap?
  - How do you select a clustering key?
  - How does column cardinality influence clustering?
  - What is automatic clustering?
  - Why can excessive clustering increase costs?
  - When should you avoid defining a clustering key?

- How does caching work in Snowflake?
  - What is the persisted query result cache?
  - What is the virtual warehouse data cache?
  - How does Snowflake use metadata to avoid unnecessary scans?
  - Under what conditions can cached results be reused?
  - What happens to each type of cache when a warehouse is suspended?
  - Can cached results be reused across different warehouses?
  - How would you benchmark a query without relying on caching?

- How would you optimize a slow-running Snowflake query?
  - How do you use Query Profile?
  - How do you identify expensive execution operators?
  - How do you identify poor micro-partition pruning?
  - What are local and remote disk spilling?
  - What is an exploding join?
  - When would you resize the warehouse?
  - When would you rewrite the SQL instead?

- What performance optimization services are available in Snowflake?
  - What is Search Optimization Service?
  - What is Query Acceleration Service?
  - How do materialized views improve performance?
  - What is the difference between search optimization and clustering?
  - Which workloads benefit from each feature?
  - How would you evaluate whether the performance improvement justifies the additional cost?
## Part 3: Snowflake / Section 18: Data ingestion and semi-structured data

- How would you design a batch ingestion pipeline into Snowflake?
  - What are internal and external stages?
  - What are user, table, and named stages?
  - What is a storage integration?
  - How does COPY INTO work?
  - How do file sizes affect parallel ingestion?
  - How does Snowflake track previously loaded files?
  - How would you handle loading errors?

- What are the differences between COPY INTO, Snowpipe, and Snowpipe Streaming?
  - How does Snowpipe auto-ingest work?
  - How does Snowpipe Streaming ingest records?
  - Does Snowpipe require a continuously running virtual warehouse?
  - How do ingestion latency and cost differ?
  - How would you integrate Kafka with Snowflake?
  - Which approach would you choose for millions of events per minute?

- How does Snowflake handle semi-structured data?
  - What are VARIANT, OBJECT, and ARRAY data types?
  - How does Snowflake store JSON data?
  - How do FLATTEN and LATERAL FLATTEN work?
  - When would you store data in VARIANT rather than relational columns?
  - How does semi-structured data affect pruning and performance?
  - How would you handle evolving JSON schemas?
## Part 3: Snowflake / Section 19: Streams, tasks, CDC and dynamic tables

- What are Snowflake Streams, and how do they implement change tracking?
  - Does a stream physically store changed data?
  - How do stream offsets work?
  - What are standard, append-only, and insert-only streams?
  - How are UPDATE and DELETE operations represented?
  - When does a stream offset advance?
  - What happens when multiple consumers use the same stream?
  - What causes a stream to become stale?

- What are Snowflake Tasks, and how would you use them for pipeline orchestration?
  - What are user-managed and serverless tasks?
  - How do scheduled and triggered tasks differ?
  - How do you create task dependency graphs?
  - How do you handle failed tasks?
  - Can multiple executions of a task overlap?
  - When would you use Snowflake Tasks instead of Airflow?

- How would you implement an incremental CDC pipeline using Streams, Tasks, and MERGE?
  - How would you capture source table changes?
  - How would you process inserts, updates, and deletes?
  - How would you deduplicate source changes?
  - How do you ensure idempotent processing?
  - What happens if a task fails before committing a transaction?
  - How would you implement SCD Type 2 using Streams and Tasks?

- What are Dynamic Tables in Snowflake?
  - What is TARGET_LAG?
  - How do incremental and full refresh modes differ?
  - How does Snowflake determine refresh dependencies?
  - How are dynamic tables different from materialized views?
  - When would you choose dynamic tables over Streams and Tasks?
  - What are their operational and cost trade-offs?
## Part 3: Snowflake / Section 20: Time Travel, cloning and data sharing

- What are Time Travel and Fail-safe in Snowflake?
  - How does Time Travel work with immutable micro-partitions?
  - How do retention periods influence storage costs?
  - How do permanent, transient, and temporary tables differ?
  - How would you recover an accidentally dropped table?
  - Can you query a table as it existed before an update?
  - What is the difference between user-controlled recovery and Fail-safe recovery?

- How does zero-copy cloning work in Snowflake?
  - Does cloning physically duplicate the data?
  - How is storage shared between the source and cloned tables?
  - What happens when either table is modified?
  - How do cloning operations affect storage costs?
  - How would you use cloning to create development and testing environments?
  - How does cloning differ from Time Travel?

- How does secure data sharing work in Snowflake?
  - What are data providers and consumers?
  - Is data physically copied between accounts?
  - What are reader accounts?
  - What are listings and Snowflake Marketplace?
  - How would you share data across regions and cloud providers?
  - How would you prevent unauthorized access to shared data?
## Part 3: Snowflake / Section 21: Snowflake advanced features, security and operations

- What is Snowpark, and when would you use it?
  - How is Snowpark different from Apache Spark?
  - Where does Snowpark code execute?
  - How does lazy evaluation work?
  - How does Snowpark translate DataFrame operations into warehouse execution?
  - When would you use Snowpark instead of SQL?
  - When would an external Spark cluster be a better choice?

- How does Snowflake integrate with modern data lakehouse architectures?
  - What are external tables?
  - How do Snowflake-managed and externally managed Iceberg tables differ?
  - How does Snowflake interact with external catalogs?
  - What are the advantages of using an open table format?
  - How would you share Iceberg data between Snowflake, Spark, and Trino?

- How would you implement security and governance in Snowflake?
  - How does role-based access control work?
  - What are account roles and database roles?
  - How does role inheritance work?
  - What are masking policies and row access policies?
  - How do secure views differ from regular views?
  - What are object tags?
  - How would you implement tenant-specific access control?

- How would you monitor and optimize Snowflake costs?
  - How are compute credits consumed?
  - What are resource monitors and budgets?
  - How do you monitor warehouse utilization?
  - How do you identify expensive queries?
  - How do automatic clustering, Snowpipe, and serverless tasks affect costs?
  - How would you attribute costs to individual teams?

- Snowflake credit consumption has doubled, but the business workload has remained unchanged. How would you investigate?
  - Are warehouses running unnecessarily?
  - Have warehouse sizes or scaling policies changed?
  - Has query execution time increased?
  - Has clustering or micro-partition pruning deteriorated?
  - Are serverless services consuming additional credits?
  - How would you identify the root cause using account usage views?

- How would you implement production monitoring, replication, and disaster recovery in Snowflake?
  - Which ACCOUNT_USAGE and INFORMATION_SCHEMA views would you monitor?
  - How do database replication and failover groups work?
  - How would you recover from accidental data modifications?
  - How would you handle a regional outage?
  - How would you define and validate RPO and RTO?
## Part 4: Google BigQuery / Section 22: BigQuery architecture and internals

- What is Google BigQuery, and why is it called a serverless data warehouse?
  - How is BigQuery different from traditional MPP warehouses?
  - How does BigQuery separate storage and compute?
  - Why does BigQuery not require users to provision database clusters?
  - What are the advantages and disadvantages of serverless architecture?
  - When would you choose BigQuery over Snowflake or Redshift?

- Can you explain the internal architecture of BigQuery?
  - What is Dremel?
  - What is Colossus?
  - What are Jupiter and Borg?
  - How do these technologies contribute to BigQuery's architecture?
  - What is the Dremel execution tree?
  - How does BigQuery execute distributed aggregations?
  - What happens internally when a SQL query is submitted?

- What are slots in BigQuery, and how do they work?
  - What does a slot represent?
  - What is the relationship between slots, workers, and execution stages?
  - How are slots allocated to queries?
  - Can a single query consume thousands of slots?
  - What happens when insufficient slots are available?
  - Does doubling the number of slots halve query execution time?

- How does BigQuery store and process data internally?
  - What is the Capacitor columnar storage format?
  - How does BigQuery compress data?
  - How are nested and repeated fields stored?
  - How does BigQuery's distributed shuffle architecture work?
  - How are intermediate results transferred between execution stages?
  - What happens when shuffle resources are exhausted?
## Part 4: Google BigQuery / Section 23: Partitioning, clustering and storage

- What is partitioning in BigQuery, and how does it improve performance?
  - What are ingestion-time, time-unit column, and integer-range partitioning?
  - How would you select a partition column?
  - How does partition pruning work?
  - What is a partition decorator?
  - What is partition expiration?
  - What is the require partition filter option?
  - What are the disadvantages of creating too many small partitions?

- What is clustering in BigQuery, and how does it work internally?
  - How are clustered data blocks organized?
  - How does block pruning work?
  - Why does the order of clustering columns matter?
  - What is automatic reclustering?
  - How do high-cardinality columns affect clustering?
  - When would you choose clustering without partitioning?

- How would you choose between partitioning and clustering in BigQuery?
  - Can both techniques be used together?
  - How would you partition a large transaction table?
  - Would you cluster by customer ID, transaction ID, or transaction date?
  - How would you optimize a table used by multiple query patterns?
  - What is the difference between table sharding and partitioning?
  - How would you redesign an inefficiently partitioned table?

- How does BigQuery manage storage costs?
  - What is the difference between logical and physical storage billing?
  - What are active and long-term storage?
  - How do data modifications affect long-term storage eligibility?
  - How do snapshots and clones affect storage consumption?
  - How would you implement data retention and expiration policies?
  - How would you estimate storage costs for a petabyte-scale dataset?
## Part 4: Google BigQuery / Section 24: Data ingestion and CDC

- What are the different ways to ingest data into BigQuery?
  - How do batch load jobs work?
  - How would you load data from Google Cloud Storage?
  - What are WRITE_APPEND, WRITE_TRUNCATE, and WRITE_EMPTY?
  - What is the legacy streaming insert API?
  - What is the BigQuery Storage Write API?
  - When would you choose batch ingestion over streaming ingestion?

- How does the BigQuery Storage Write API work?
  - What are default, committed, pending, and buffered streams?
  - What are the differences between at-least-once and exactly-once delivery?
  - How are stream offsets used to prevent duplicate writes?
  - How do pending streams support atomic commits?
  - What happens if the producer fails after writing records?
  - How would you design a high-throughput ingestion pipeline using this API?

- How would you design a real-time data pipeline using Pub/Sub, Dataflow, and BigQuery?
  - What are the responsibilities of each component?
  - How would you handle duplicate events?
  - How would you handle late-arriving and out-of-order records?
  - How would you implement event-time processing?
  - How would you manage streaming backpressure?
  - How would you monitor end-to-end data freshness?

- How would you implement CDC from PostgreSQL, MySQL, or Oracle into BigQuery?
  - How does Google Cloud Datastream work?
  - How would you manage the initial snapshot?
  - How are inserts, updates, and deletes propagated?
  - How does native BigQuery CDC apply changes?
  - How are change sequence numbers used to resolve out-of-order changes?
  - What is the relationship between CDC freshness and query performance?
  - How would you recover from a replication failure?

- How would you implement incremental transformations and upserts in BigQuery?
  - How does MERGE work?
  - How would you deduplicate source records before merging?
  - How would you avoid scanning the entire target table?
  - How would you implement SCD Type 2?
  - How do transactions work in BigQuery?
  - How would you make incremental transformations restartable?
## Part 4: Google BigQuery / Section 25: Nested data and query optimization

- How does BigQuery support nested and repeated data structures?
  - What are STRUCT and ARRAY data types?
  - How does UNNEST work?
  - What is the difference between nested and repeated fields?
  - When would you denormalize data using nested structures?
  - How can nested structures reduce distributed joins?
  - When would a conventional star schema be preferable?

- How would you optimize joins in BigQuery?
  - How do broadcast and shuffle joins work?
  - How does the optimizer select a join strategy?
  - Does join order affect query performance?
  - What happens when a join key is heavily skewed?
  - What is a high-cardinality or exploding join?
  - How would you optimize a join between two multi-terabyte tables?

- How would you analyze a BigQuery query execution plan?
  - What is the execution graph?
  - What are execution stages and steps?
  - What are slot milliseconds?
  - What are shuffle bytes?
  - What causes shuffle spilling?
  - How do you identify skew, contention, and excessive intermediate data?
  - How do you determine which stage is the bottleneck?

- What techniques would you use to improve BigQuery query performance?
  - How do you reduce bytes scanned?
  - How do you optimize partition filters?
  - How do you optimize large GROUP BY and ORDER BY operations?
  - When would you use approximate aggregation functions?
  - Why should you avoid unnecessary SELECT * operations?
  - When would you materialize intermediate results instead of using CTEs?

- How does BigQuery improve query performance through caching and precomputation?
  - How does query result caching work?
  - What are materialized views?
  - How does automatic query rewriting work?
  - What are the limitations of incremental materialized view refresh?
  - What is BI Engine?
  - What are BigQuery search indexes?
  - When would you use each optimization technique?
## Part 4: Google BigQuery / Section 26: Slots, reservations and pricing

- How does BigQuery pricing work?
  - What is the difference between on-demand and capacity-based pricing?
  - What are Standard, Enterprise, and Enterprise Plus editions?
  - How are bytes processed and slot usage measured?
  - Can two queries processing the same data have different compute requirements?
  - Which pricing model would you choose for predictable workloads?
  - Which model would you choose for infrequent ad hoc analytics?

- How do slot reservations and assignments work in BigQuery?
  - What are reservations and capacity commitments?
  - How does slot autoscaling work?
  - How are idle slots shared?
  - How would you allocate separate resources for ETL and BI?
  - How would you implement department-level workload isolation?
  - How would you determine the appropriate reservation capacity?

- How would you prevent unexpected BigQuery costs?
  - What is a dry run?
  - What is maximum bytes billed?
  - How do custom query quotas work?
  - How would you identify users executing expensive queries?
  - How would you implement cost attribution using labels?
  - How would you reduce costs without compromising reporting SLAs?
## Part 4: Google BigQuery / Section 27: BigLake, lakehouse and advanced features

- What are external tables and BigLake tables?
  - How does BigQuery query files stored in Google Cloud Storage?
  - What is the difference between native and external tables?
  - How does BigLake support centralized access control?
  - How do metadata caching and partition pruning work?
  - How does BigQuery integrate with Apache Iceberg?
  - When would you choose external storage over native BigQuery storage?

- How does federated querying work in BigQuery?
  - How is federated querying different from external table querying?
  - How would you query an operational database without ingesting its data?
  - Which operations can be pushed down to the source?
  - What are the performance limitations?
  - When would you prefer CDC-based replication over federation?

- How does BigQuery support historical recovery and data cloning?
  - What is Time Travel?
  - What are table snapshots and table clones?
  - How do snapshots and clones differ?
  - How would you recover an accidentally deleted table?
  - How would you create a test environment without physically duplicating all data?
  - What are the storage implications?

- What advanced analytical capabilities does BigQuery provide?
  - What is BigQuery ML?
  - How can you train and evaluate models using SQL?
  - What are remote models?
  - What is vector search?
  - How would you implement semantic search using BigQuery?
  - When would you use a dedicated ML platform or vector database instead?
## Part 4: Google BigQuery / Section 28: Security, governance and production troubleshooting

- How would you implement security and governance in BigQuery?
  - How do IAM permissions work at project, dataset, and table levels?
  - What are authorized views and authorized datasets?
  - How do row access policies work?
  - What are policy tags?
  - How does dynamic data masking work?
  - What are customer-managed encryption keys?
  - How do VPC Service Controls help prevent data exfiltration?

- How would you monitor a production BigQuery environment?
  - Which INFORMATION_SCHEMA views would you use?
  - How do you monitor query execution time and bytes processed?
  - How do you monitor slot utilization?
  - How do you identify resource contention?
  - How do you integrate Cloud Logging and Cloud Monitoring?
  - How would you build a centralized monitoring dashboard?

- A BigQuery query that previously took one minute now takes 30 minutes. How would you troubleshoot it?
  - Has partition pruning stopped working?
  - Has the query execution plan changed?
  - Has the amount of scanned data increased?
  - Is there insufficient slot capacity?
  - Is a join generating excessive shuffle data?
  - Is a workload competing for the same reservation?
  - How would you systematically isolate the root cause?

- BigQuery monthly costs have increased significantly despite unchanged data volume. How would you investigate?
  - Are users scanning entire tables?
  - Has query frequency increased?
  - Have dashboard refresh intervals changed?
  - Are repeated MERGE operations scanning historical data?
  - Has reservation capacity increased?
  - Are new streaming or storage workloads contributing to the increase?
  - How would you prevent a recurrence?

- How would you implement disaster recovery and data residency in BigQuery?
  - What is the difference between regional and multi-regional datasets?
  - How does cross-region replication work?
  - How would you design a failover strategy?
  - How would you handle a regional outage?
  - How would you ensure data stays within a required geographic boundary?
  - How would you validate RPO and RTO?
## Part 5: Redshift vs Snowflake vs BigQuery / Section 29: Cross-platform comparison

- Compare the internal architectures of Redshift, Snowflake, and BigQuery.
  - How does each platform execute distributed queries?
  - How do they manage metadata?
  - How do they separate storage and compute?
  - How do Redshift nodes and RPUs, Snowflake warehouses, and BigQuery slots differ?
  - Which architectural model is most suitable for your particular workload, and why?

- How do these three platforms organize and distribute data?
  - How does Redshift's distribution mechanism differ from Snowflake's micro-partitioning?
  - How does BigQuery partitioning differ from Redshift distribution?
  - How do Redshift sort keys, Snowflake clustering keys, and BigQuery clustering differ?
  - How does data pruning work in each platform?
  - Which platform provides more direct control over physical data distribution?

- How do Redshift, Snowflake, and BigQuery handle query optimization?
  - How do their query optimizers differ?
  - How do they execute distributed joins?
  - How do they handle data skew?
  - How do result caches and materialized views differ?
  - How would you troubleshoot the same slow-running query on each platform?

- Compare the data ingestion and CDC capabilities of all three platforms.
  - How do Redshift COPY, Snowflake COPY INTO, and BigQuery load jobs differ?
  - How do they support continuous streaming ingestion?
  - Compare Redshift Zero-ETL, Snowflake Streams and Tasks, and BigQuery CDC.
  - How do they handle updates, deletes, and deduplication?
  - Which platform would you choose for a near-real-time analytical system?

- How do these platforms handle workload isolation and concurrency?
  - Compare Redshift WLM, Snowflake virtual warehouses, and BigQuery reservations.
  - How does automatic scaling differ?
  - How does each platform handle query queuing?
  - How would you isolate resource-intensive ETL workloads from dashboards?
  - How would you support thousands of concurrent analytical users?

- Compare the pricing models of Redshift, Snowflake, and BigQuery.
  - How do node-hours, RPU-hours, credits, and slot-hours differ?
  - How does BigQuery on-demand billing differ from compute-based billing?
  - How are storage and data transfer costs calculated?
  - Which model is suitable for bursty versus continuous workloads?
  - How would you compare their total cost of ownership fairly?

- How do the three platforms support modern lakehouse architectures?
  - Compare Redshift Spectrum, Snowflake Iceberg tables, and BigLake.
  - How does each platform integrate with external catalogs?
  - Can all three query the same Iceberg dataset?
  - What are the advantages of avoiding proprietary storage formats?
  - What are the performance trade-offs of external versus native tables?

- How do Redshift, Snowflake, and BigQuery differ in security and disaster recovery?
  - How do their access control models differ?
  - How do they implement row-level and column-level security?
  - How do their masking capabilities differ?
  - Compare Redshift snapshots, Snowflake Time Travel, and BigQuery snapshots.
  - How does cross-region replication work in each?
  - Which platform would you select for a regulated financial organization?

- If you were responsible for choosing a data warehouse for an enterprise, how would you evaluate these three platforms?
  - What functional and non-functional requirements would you gather?
  - How would cloud ecosystem compatibility influence the decision?
  - How would you benchmark representative workloads?
  - How would you compare operational complexity?
  - How would you account for vendor lock-in?
  - How would you evaluate migration costs and long-term scalability?

These questions are particularly relevant for senior and lead data engineering interviews. Expect the interviewer to challenge your architectural decisions, capacity estimates, technology selection, and failure-handling strategies.

## Part 6: Data Warehouse System Design / Section 30: End-to-end architecture design

- How would you design an enterprise data warehouse from scratch?
  - How would you gather functional and non-functional requirements?
  - How would you identify data sources and consumption patterns?
  - How would you select the warehouse technology?
  - How would you design ingestion, transformation, storage, and serving layers?
  - How would you implement governance, monitoring, and disaster recovery?
  - How would you ensure scalability and cost efficiency?

- How would you design a data warehouse that ingests 10 TB of data every day?
  - How would you estimate peak ingestion throughput?
  - Would you choose batch or streaming ingestion?
  - How would you determine file sizes and ingestion parallelism?
  - How would you partition and organize the data?
  - How would you estimate storage and compute requirements?
  - How would you handle ingestion failures and historical backfills?

- How would you design a near-real-time data warehouse processing one million events per second?
  - Would you use Kafka, Kinesis, or Pub/Sub?
  - Where would you perform transformations?
  - Would you use Spark Streaming, Flink, or warehouse-native processing?
  - How would you achieve exactly-once outcomes?
  - How would you handle backpressure?
  - How would you maintain a five-minute data freshness SLA?
  - How would you monitor end-to-end latency?

- How would you design a petabyte-scale data warehouse?
  - How would you separate hot and cold data?
  - Would you store everything in the warehouse?
  - How would you incorporate a data lake?
  - How would you optimize queries over historical data?
  - How would you manage metadata at scale?
  - How would you control storage, compute, and network costs?

- How would you design a data warehouse serving thousands of concurrent users?
  - How would you estimate peak concurrency?
  - How would you isolate workloads?
  - How would you design aggregate tables and materialized views?
  - How would you implement query caching?
  - How would you prevent resource contention?
  - How would you maintain consistent dashboard response times?

- How would you design a multi-tenant data warehouse for a SaaS product?
  - Would you use separate databases, schemas, or shared tables?
  - How would you isolate tenant data?
  - How would you implement tenant-specific access policies?
  - How would you handle tenants with significantly different data volumes?
  - How would you prevent the noisy-neighbor problem?
  - How would you implement tenant-level cost attribution?
  - How would you handle tenant onboarding and deletion?
## Part 6: Data Warehouse System Design / Section 31: Business-specific data modeling and architecture

- Design a data warehouse for an e-commerce platform like Amazon.
  - How would you model customers, products, orders, payments, and shipments?
  - What would be the grain of each fact table?
  - How would you handle cancellations and refunds?
  - How would you calculate revenue and customer lifetime value?
  - How would you avoid double-counting across multiple fact tables?
  - How would you support near-real-time sales dashboards?

- Design a data warehouse for a ride-sharing platform like Uber.
  - How would you model drivers, riders, trips, payments, and locations?
  - How would you ingest high-frequency location events?
  - How would you model trip lifecycle events?
  - How would you calculate driver utilization and trip revenue?
  - How would you separate real-time analytics from historical reporting?
  - How would you handle geographically distributed data?

- Design a data warehouse for a streaming platform like Netflix.
  - How would you model users, subscriptions, content, and viewing sessions?
  - How would you process billions of playback events?
  - How would you calculate watch time and engagement metrics?
  - How would you sessionize viewing activity?
  - How would you support recommendation systems?
  - How would you optimize long-term storage costs?

- Design a data warehouse for a banking or financial services organization.
  - How would you model customers, accounts, transactions, and account balances?
  - How would you handle multiple currencies?
  - How would you implement daily balance snapshots?
  - How would you reconcile transactions against the general ledger?
  - How would you maintain point-in-time historical accuracy?
  - How would you implement auditing and regulatory reporting?
  - How would you protect sensitive financial information?

- Design a data warehouse for a lending or loan management platform.
  - How would you model borrowers, loan agreements, repayment schedules, and payments?
  - How would you maintain historical loan status?
  - How would you calculate outstanding principal, interest, and past-due amounts?
  - How would you model Days Past Due (DPD)?
  - How would you calculate delinquency and default rates?
  - How would you support historical portfolio reporting?
  - How would you handle retroactive financial adjustments?

- Design a real-time fraud detection and analytics platform.
  - How would you ingest transaction events?
  - Where would you perform real-time fraud detection?
  - What data would you store in the warehouse?
  - How would you maintain historical fraud features?
  - How would you handle late-arriving fraud labels?
  - How would you support both real-time detection and offline model training?
## Part 6: Data Warehouse System Design / Section 32: Production troubleshooting scenarios

- A data warehouse pipeline reports success, but the dashboard displays stale data. How would you investigate?
  - How would you validate source freshness?
  - How would you check ingestion and transformation timestamps?
  - Could a materialized view or cache be outdated?
  - Could the pipeline have processed an incorrect partition?
  - How would you identify the exact layer responsible?
  - How would you prevent silent data freshness failures?

- An incremental pipeline is generating duplicate records. How would you troubleshoot it?
  - Could retries be causing duplicate writes?
  - Could the watermark or checkpoint be incorrect?
  - Could duplicate records exist in the CDC source?
  - Could the MERGE condition be incorrect?
  - How would you repair existing duplicates?
  - How would you guarantee idempotency going forward?

- Source and target record counts match, but financial totals are different. How would you investigate?
  - Could joins be introducing duplicate measures?
  - Could currency conversion or rounding be responsible?
  - Could the transformations be using incorrect business rules?
  - Could historical dimension versions be incorrect?
  - How would you perform record-level reconciliation?
  - How would you identify the first stage where the discrepancy occurs?

- A CDC pipeline has missed several hours of updates. How would you recover?
  - How would you identify the missing time or offset range?
  - Can you replay events from Kafka?
  - What happens if the source transaction logs have expired?
  - Would you perform a partial or full snapshot?
  - How would you prevent overwriting newer records?
  - How would you validate recovery completeness?

- A historical backfill is affecting production dashboards. How would you resolve the problem?
  - How would you isolate backfill compute resources?
  - How would you throttle historical processing?
  - How would you prioritize business-critical queries?
  - How would you prevent conflicts with ongoing CDC updates?
  - How would you make the backfill resumable?
  - How would you estimate the additional processing cost?

- An upstream source changes its schema without informing your team. How would you handle it?
  - How would you detect the schema change automatically?
  - Which schema changes can be safely applied?
  - Which changes should fail the pipeline?
  - How would you quarantine incompatible records?
  - How would you maintain downstream compatibility?
  - How would you introduce data contracts and automated schema validation?

- A distributed warehouse query is consuming excessive CPU, memory, and network resources. How would you investigate?
  - How would you identify the most expensive execution stage?
  - Is excessive data being scanned?
  - Is a join generating unexpectedly large intermediate results?
  - Is data skew responsible?
  - Is the query spilling to disk?
  - Would additional compute capacity solve the problem?
  - How would you redesign the query or underlying data model?

- Warehouse costs have increased by 300% over the last month. How would you investigate?
  - Has data volume or retention increased?
  - Has query frequency increased?
  - Are inefficient queries scanning unnecessary data?
  - Are compute resources running while idle?
  - Has workload concurrency increased?
  - Are automatic optimization services contributing to the cost?
  - How would you identify cost increases at the team, pipeline, and query levels?

- A critical production warehouse table has been accidentally deleted. How would you recover it?
  - Which recovery mechanisms are available on each platform?
  - How would you restore the table without affecting unrelated data?
  - How would you recover changes that occurred after the last backup?
  - How would you validate recovered data?
  - How would you notify affected consumers?
  - What preventive controls would you introduce?
## Part 6: Data Warehouse System Design / Section 33: Data warehouse migration

- How would you migrate a traditional on-premises data warehouse to Redshift, Snowflake, or BigQuery?
  - How would you assess the existing warehouse?
  - How would you identify incompatible SQL and stored procedures?
  - How would you migrate schemas and data types?
  - Would you perform a lift-and-shift or redesign the data model?
  - How would you migrate historical and incremental data?
  - How would you validate data and query results?
  - How would you plan the production cutover?

- How would you migrate a 500 TB data warehouse with minimal downtime?
  - How would you estimate migration duration and network throughput?
  - How would you parallelize historical data transfers?
  - How would you perform initial migration followed by CDC synchronization?
  - How would you handle records updated during migration?
  - How would you conduct parallel production runs?
  - How would you implement a rollback strategy?

- How would you migrate from one cloud data warehouse to another?
  - How would you migrate Redshift to Snowflake or BigQuery?
  - How would you translate distribution and sort keys into partitioning or clustering strategies?
  - How would you migrate platform-specific SQL functions?
  - How would you validate equivalent query behavior?
  - How would you compare performance and costs before and after migration?
  - How would you minimize vendor lock-in in the new architecture?
## Part 6: Data Warehouse System Design / Section 34: Capacity planning and cost optimization

- How would you perform capacity planning for a new data warehouse?
  - How would you estimate daily ingestion volumes?
  - How would you estimate annual data growth?
  - How would compression influence storage calculations?
  - How would you estimate compute requirements?
  - How would peak query concurrency affect sizing?
  - How would you account for temporary and intermediate storage?
  - How would you benchmark capacity estimates?

- How would you size compute resources across Redshift, Snowflake, and BigQuery?
  - How would you determine Redshift node count or RPU capacity?
  - How would you select a Snowflake warehouse size?
  - How would you estimate BigQuery slot requirements?
  - How would you account for ETL and BI concurrency?
  - How much capacity headroom would you maintain?
  - How would you determine whether a workload is CPU, memory, storage, or network-bound?

- How would you reduce data warehouse costs by 50% without compromising business SLAs?
  - How would you identify the most expensive workloads?
  - How would you eliminate unnecessary data scans?
  - How would you optimize physical table organization?
  - Would you move historical data to cheaper storage?
  - How would you optimize idle compute consumption?
  - How would you evaluate materialized views and pre-aggregations?
  - How would you measure performance before and after optimization?
## Part 7: Modern Data Stack and Lakehouse / Section 35: Lakehouse architecture and open table formats

- How would you design a modern data platform combining a data lake and a data warehouse?
  - What data would you store in object storage?
  - What data would you store in the warehouse?
  - Where would you perform transformations?
  - How would you implement Bronze, Silver, and Gold layers?
  - How would you avoid unnecessary data duplication?
  - How would you maintain consistent governance across both systems?

- How do Apache Iceberg, Delta Lake, and Apache Hudi complement cloud data warehouses?
  - How do open table formats provide ACID transactions?
  - How do snapshots and schema evolution work?
  - How do they support partition evolution?
  - How do they handle concurrent reads and writes?
  - How would multiple query engines access the same dataset?
  - What challenges arise when using multiple engines with different write capabilities?

- When would you choose Spark, Trino, or a cloud data warehouse for data processing?
  - How do their execution models differ?
  - When is Spark preferable for large-scale transformations?
  - When is Trino preferable for interactive analytics?
  - When is warehouse-native SQL more efficient?
  - How would you compare compute costs?
  - Can all three coexist within a single architecture?
## Part 7: Modern Data Stack and Lakehouse / Section 36: dbt and transformation frameworks

- What is dbt, and how does it fit into a modern data warehouse?
  - How is dbt different from traditional ETL tools?
  - What are models, sources, seeds, snapshots, and tests?
  - How does dbt manage transformation dependencies?
  - What are Jinja templates and macros?
  - How does dbt generate documentation and lineage?
  - How would you integrate dbt with Airflow?

- How would you implement incremental transformations using dbt?
  - What are table, view, incremental, and ephemeral materializations?
  - How do incremental strategies differ?
  - How would you implement a MERGE-based incremental model?
  - How do you handle late-arriving data?
  - How would you implement SCD Type 2 using dbt snapshots?
  - When would you perform a full refresh?

- How would you implement CI/CD for a production data warehouse?
  - How would you manage SQL transformations in Git?
  - How would you separate development, staging, and production?
  - How would you automate data quality testing?
  - How would you validate schema changes before deployment?
  - How would you implement rollback mechanisms?
  - How would you prevent untested transformations from reaching production?
## Part 7: Modern Data Stack and Lakehouse / Section 37: Semantic layer and enterprise integration

- What is a semantic layer, and why is it important in enterprise data warehousing?
  - How is a semantic layer different from a physical data model?
  - How do you centralize business metric definitions?
  - How do you manage dimensions, measures, and relationships?
  - How do you prevent different dashboards from calculating the same KPI differently?
  - How do you support point-in-time metrics?
  - How would you expose the semantic layer to BI tools and AI applications?

- How would you design a data warehouse that supports natural language querying using LLMs?
  - How would you provide schema metadata to an LLM?
  - How would you map business terminology to warehouse tables?
  - How would you identify correct join paths?
  - How would you prevent incorrect metric calculations?
  - How would you validate generated SQL?
  - How would you enforce read-only access and row-level security?
  - How would you evaluate the accuracy of the generated answers?

- How would you design a unified enterprise data platform using Kafka, Spark, Iceberg, Airflow, Trino, and a cloud data warehouse?
  - What would be the responsibility of each component?
  - How would you implement batch and streaming ingestion?
  - Where would CDC events be stored?
  - Where would business transformations be executed?
  - Which component would serve interactive analytical queries?
  - How would you maintain a single source of truth?
  - How would you implement governance and metadata management?
  - How would you monitor the entire platform?
  - How would you eliminate unnecessary infrastructure complexity?
