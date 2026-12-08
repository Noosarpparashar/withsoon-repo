DATA WAREHOUSE QUESTIONS 1-170
Numbering matches the original data warehouse question list.
Follow-up questions are listed beneath their parent question.

Part 1: Data Warehousing Concepts — Interview Questions

Section 1: Fundamentals and architecture

1. What is a data warehouse, and why do organizations need one?
   1.1 How is a data warehouse different from a transactional database?
   1.2 What are the differences between OLTP and OLAP?
   1.3 Why are OLTP databases unsuitable for large-scale analytical workloads?
   1.4 When would you not recommend a data warehouse?

2. What are the differences between a data warehouse, a data lake, and a data lakehouse?
   2.1 What are the advantages and limitations of each?
   2.2 Can a data lakehouse replace a traditional data warehouse?
   2.3 When would you use both a data lake and a data warehouse?
   2.4 How do Iceberg, Delta Lake, and Hudi fit into this architecture?

3. Can you explain the end-to-end architecture of a modern enterprise data warehouse?
   3.1 What are the different architectural layers?
   3.2 Why do we need a staging layer?
   3.3 What are raw, cleansed, curated, and serving layers?
   3.4 How does medallion architecture fit into data warehousing?
   3.5 What are EDWs, data marts, and operational data stores?

4. How does a modern distributed data warehouse work internally?
   4.1 What is massively parallel processing (MPP)?
   4.2 How is MPP different from SMP?
   4.3 What are shared-nothing and shared-disk architectures?
   4.4 What are the responsibilities of coordinator and worker nodes?
   4.5 How is a query distributed across compute resources?
   4.6 How are intermediate results combined?

5. Why do modern cloud data warehouses separate storage and compute?
   5.1 What problems does this architecture solve?
   5.2 How does it enable independent scaling?
   5.3 What are the implications for performance and cost?
   5.4 What are the trade-offs compared with tightly coupled storage and compute?
   5.5 How does serverless architecture extend this model?

Section 2: Dimensional modeling

6. What is dimensional modeling, and why is it widely used in data warehousing?
   6.1 How is it different from traditional relational modeling?
   6.2 What are the differences between OLTP normalization and warehouse denormalization?
   6.3 What are the advantages and disadvantages of denormalization?
   6.4 When would you prefer a normalized warehouse model?

7. Explain the Kimball, Inmon, and Data Vault approaches to data warehouse modeling.
   7.1 What is the difference between top-down and bottom-up approaches?
   7.2 What are hubs, links, and satellites in Data Vault?
   7.3 Which approach would you recommend for a large enterprise?
   7.4 Can these approaches coexist within the same architecture?

8. What are star, snowflake, and galaxy schemas?
   8.1 How do they differ in storage, maintainability, and query performance?
   8.2 Why does a star schema generally require fewer joins?
   8.3 When would you normalize a dimension?
   8.4 Which schema would you use for an enterprise with multiple business processes?

9. What are fact tables and dimension tables? How do you design them?
   9.1 What is the grain of a fact table?
   9.2 Why must the grain be defined before selecting measures and dimensions?
   9.3 Can a fact table exist without numerical measures?
   9.4 What happens when different grains are mixed in the same fact table?
   9.5 How do you handle many-to-many relationships?

10. What are the different types of fact tables and measures?
   10.1 What are transaction, periodic snapshot, and accumulating snapshot fact tables?
   10.2 What is a factless fact table?
   10.3 What are additive, semi-additive, and non-additive measures?
   10.4 Why can account balances not simply be summed across time?
   10.5 How would you model ratios and percentages?

11. What are the different types of dimensions used in dimensional modeling?
   11.1 What are conformed, junk, degenerate, and role-playing dimensions?
   11.2 What are mini-dimensions and outrigger dimensions?
   11.3 What is a bridge table?
   11.4 How would you share a customer dimension across multiple fact tables?
   11.5 What is a dimensional bus matrix?

12. What is the difference between a natural key, business key, and surrogate key?
   12.1 Why are surrogate keys used in data warehouses?
   12.2 How do surrogate keys help maintain historical records?
   12.3 How would you generate surrogate keys in a distributed environment?
   12.4 How do you handle missing or unknown dimension keys?

13. How would you model multiple business processes without introducing double-counting?
   13.1 How would you join orders, payments, shipments, and refunds?
   13.2 What happens when multiple fact tables have different grains?
   13.3 What is a fan-out or exploding join?
   13.4 When would you aggregate facts before joining?
   13.5 How would you validate the accuracy of the resulting business metrics?

Section 3: Slowly changing dimensions and historical data

14. What are slowly changing dimensions, and how do you choose an appropriate SCD type?
   14.1 Explain SCD Types 0 through 7.
   14.2 What are the practical differences between Types 1, 2, and 3?
   14.3 When would you use a hybrid SCD approach?
   14.4 Can different attributes within the same dimension follow different SCD strategies?

15. How would you implement an SCD Type 2 dimension in a production data warehouse?
   15.1 How do you detect changed records?
   15.2 How do you maintain effective start dates, end dates, and current-record flags?
   15.3 How would you implement SCD Type 2 using SQL MERGE or Spark?
   15.4 How do you handle multiple changes to a record on the same day?
   15.5 How do you prevent duplicate active records and overlapping date ranges?
   15.6 How do you handle deletes?

16. How would you handle late-arriving facts and dimensions?
   16.1 What happens when a fact arrives before its corresponding dimension?
   16.2 How would you handle an unknown dimension record?
   16.3 What happens when a historical dimension change arrives late?
   16.4 How do you associate a historical fact with the correct dimension version?
   16.5 How do you correct historical reports?

17. How would you design a warehouse that supports historical and point-in-time reporting?
   17.1 What is temporal data modeling?
   17.2 What is bitemporal data modeling?
   17.3 What is the difference between business-effective time and system-recorded time?
   17.4 How would you reproduce a financial report exactly as it appeared six months ago?
   17.5 How do you handle retroactive business corrections?

Section 4: ETL, ELT, CDC and orchestration

18. What are the differences between ETL and ELT, and when would you choose each?
   18.1 Why do modern cloud warehouses favor ELT?
   18.2 When should transformations happen outside the warehouse?
   18.3 When would you choose Spark over warehouse-native SQL?
   18.4 What are the cost, security, and performance trade-offs?

19. How would you design an incremental data loading framework?
   19.1 What are full loads, incremental loads, and CDC loads?
   19.2 How do you maintain a high watermark?
   19.3 How do you handle multiple records with identical timestamps?
   19.4 How do you process updates and deletes?
   19.5 How do you recover from a partially completed load?
   19.6 How do you ensure data is neither missed nor duplicated?

20. How would you implement CDC from a transactional database into a data warehouse?
   20.1 What is the difference between timestamp-based and log-based CDC?
   20.2 How would you use Debezium, Kafka, or AWS DMS?
   20.3 How do you transition from an initial snapshot to continuous CDC?
   20.4 How do you handle out-of-order and duplicate events?
   20.5 How do you propagate hard deletes?
   20.6 How do you handle schema evolution?

21. How do you ensure idempotency and exactly-once outcomes in warehouse pipelines?
   21.1 What is the difference between exactly-once delivery and exactly-once processing?
   21.2 How do you design retry-safe MERGE operations?
   21.3 How do you deduplicate events?
   21.4 What happens if a job successfully writes data but fails before updating its checkpoint?
   21.5 How do you coordinate source offsets and target commits?

22. How would you design a framework for historical backfills and data reprocessing?
   22.1 How do you backfill several years of data?
   22.2 How do you prevent historical loads from affecting production workloads?
   22.3 How do you avoid overwriting newer CDC updates?
   22.4 How do you validate backfilled data?
   22.5 How do you make the backfill restartable?

23. How do you manage schema evolution in a data warehouse?
   23.1 What is schema drift?
   23.2 How do you handle added, deleted, or renamed columns?
   23.3 What happens when a source column's data type changes?
   23.4 How do you maintain backward compatibility?
   23.5 What are data contracts?
   23.6 How do you prevent downstream dashboards from breaking?

24. How would you orchestrate an enterprise data warehouse using Airflow?
   24.1 How would you design dependencies across hundreds of pipelines?
   24.2 How do you manage retries, backfills, and partial failures?
   24.3 How do you implement data freshness SLAs?
   24.4 How do you prevent overlapping pipeline executions?
   24.5 How do you implement alerting and automated recovery?

Section 5: Storage internals and distributed query execution

25. Why do data warehouses use columnar storage instead of row-oriented storage?
   25.1 How are records stored in each architecture?
   25.2 Why does columnar storage improve analytical query performance?
   25.3 How does columnar storage improve compression?
   25.4 Explain dictionary encoding, run-length encoding, and delta encoding.
   25.5 What are the disadvantages of columnar storage?

26. What is the difference between partitioning, clustering, sorting, and data distribution?
   26.1 What problem does each technique solve?
   26.2 How do you select partitioning and clustering columns?
   26.3 How does high cardinality affect these decisions?
   26.4 What happens when data is unevenly distributed?
   26.5 What are the disadvantages of over-partitioning?

27. How do data warehouses minimize the amount of data scanned by a query?
   27.1 What are partition pruning and data skipping?
   27.2 What are predicate and projection pushdown?
   27.3 How do zone maps and min-max statistics work?
   27.4 Why might a query scan the entire table despite having a filter?
   27.5 How can functions and implicit type conversions affect pruning?

28. What happens internally when you execute a SQL query against a distributed data warehouse?
   28.1 How do parsing, semantic analysis, and optimization work?
   28.2 What is the difference between logical and physical execution plans?
   28.3 What is a cost-based optimizer?
   28.4 How are execution stages created and distributed?
   28.5 What is vectorized query execution?
   28.6 How are intermediate results shuffled and aggregated?

29. How do distributed data warehouses execute joins?
   29.1 Explain hash joins, sort-merge joins, and nested-loop joins.
   29.2 What is a broadcast join?
   29.3 What is a distributed shuffle join?
   29.4 How does the optimizer select a join strategy?
   29.5 How do table statistics and cardinality estimates influence that decision?
   29.6 How would you optimize a join between two billion-row tables?

30. What is data skew, and how does it affect a distributed data warehouse?
   30.1 How do storage skew and execution skew differ?
   30.2 How do you identify skew from an execution plan?
   30.3 Why can high-cardinality columns still cause skew?
   30.4 How do you handle hot keys and NULL-heavy columns?
   30.5 What techniques can mitigate skewed joins and aggregations?

31. How do distributed data warehouses perform aggregations?
   31.1 What are partial and final aggregations?
   31.2 Why do high-cardinality aggregations require more resources?
   31.3 How is COUNT DISTINCT executed across workers?
   31.4 What are approximate aggregation algorithms?
   31.5 What is HyperLogLog?
   31.6 When would you prefer approximate results over exact results?

Section 6: Query optimization and workload management

32. How would you approach optimizing a slow SQL query in a data warehouse?
   32.1 How do you analyze the execution plan?
   32.2 How do you identify expensive scans, joins, sorts, and aggregations?
   32.3 How do you detect unnecessary data redistribution?
   32.4 How do you reduce the amount of scanned data?
   32.5 How would you optimize window functions and large GROUP BY operations?
   32.6 How do you measure whether your optimization was successful?

33. What are the differences between views, materialized views, aggregate tables, and cached query results?
   33.1 When would you use each?
   33.2 How are materialized views refreshed?
   33.3 What is incremental refresh?
   33.4 What is automatic query rewriting?
   33.5 What are the freshness, storage, and maintenance trade-offs?

34. Why do modern cloud data warehouses often avoid traditional database indexes?
   34.1 How do zone maps and storage metadata replace some index use cases?
   34.2 What are the trade-offs between indexes and clustering?
   34.3 When is an index still beneficial?
   34.4 How would you optimize highly selective lookup queries?

35. How do you manage concurrent workloads in a data warehouse?
   35.1 What is workload isolation?
   35.2 How do query priorities and queues work?
   35.3 What causes query contention?
   35.4 How do you isolate ETL from BI and ad hoc workloads?
   35.5 When would you scale vertically versus horizontally?
   35.6 How do you prevent a single expensive query from affecting other users?

Section 7: Governance, data quality and reliability

36. How would you implement data quality and reconciliation in an enterprise warehouse?
   36.1 What data quality dimensions would you monitor?
   36.2 How do you validate uniqueness, completeness, and referential integrity?
   36.3 How would you reconcile financial balances between source and target?
   36.4 How do you detect anomalies in daily ingestion volumes?
   36.5 How do you handle rejected records and automated quality failures?

37. How would you implement enterprise data governance?
   37.1 What are metadata management, data catalogs, and data lineage?
   37.2 What is the difference between technical and business metadata?
   37.3 How do you track column-level lineage?
   37.4 What is a semantic layer?
   37.5 How do you maintain consistent KPI definitions across departments?

38. How would you secure sensitive data in a multi-tenant warehouse?
   38.1 Explain RBAC and ABAC.
   38.2 How do row-level and column-level security work?
   38.3 What is dynamic data masking?
   38.4 What are the differences between encryption, hashing, tokenization, and masking?
   38.5 How do you implement tenant isolation?
   38.6 How do you audit access to sensitive data?

39. How would you design backup, disaster recovery, and business continuity for a data warehouse?
   39.1 What are RPO and RTO?
   39.2 What is the difference between backup and replication?
   39.3 How would you design cross-region disaster recovery?
   39.4 How would you recover an accidentally dropped table?
   39.5 How do you test disaster recovery procedures?
   39.6 How do you enforce data residency and retention requirements?

Part 2: AWS Amazon Redshift

Section 8: Redshift architecture and internals

40. What is Amazon Redshift, and how is it different from a traditional relational database such as PostgreSQL?
   40.1 Why is Redshift suitable for analytical workloads?
   40.2 How does Redshift implement massively parallel processing?
   40.3 Why is Redshift not recommended for transactional workloads?
   40.4 What are its architectural advantages and limitations?

41. Can you explain the internal architecture of Amazon Redshift?
   41.1 What are the responsibilities of the leader node and compute nodes?
   41.2 What are node slices?
   41.3 How is data distributed across nodes and slices?
   41.4 How do compute nodes communicate with each other?
   41.5 What happens internally when a user submits a SQL query?
   41.6 How are partial results consolidated?

42. How does Redshift manage storage and compute resources?
   42.1 What are the differences between DC2, RA3, and RG node types?
   42.2 What is Redshift Managed Storage?
   42.3 How does RA3 separate storage and compute?
   42.4 How is frequently accessed data cached?
   42.5 What happens when the dataset exceeds local storage capacity?
   42.6 How would you select an appropriate node type?

43. What is the difference between Redshift provisioned and Redshift Serverless?
   43.1 What are namespaces and workgroups?
   43.2 What are Redshift Processing Units (RPUs)?
   43.3 How does Serverless scale compute resources?
   43.4 How do their pricing models differ?
   43.5 When would you choose provisioned Redshift over Serverless?
   43.6 How would you migrate from provisioned to Serverless?

44. How does Redshift scale to accommodate increasing data volumes and workloads?
   44.1 What are elastic resize and classic resize?
   44.2 How does resizing affect existing data distribution?
   44.3 Does increasing the number of nodes always improve performance?
   44.4 How do you determine the appropriate cluster size?
   44.5 How do you scale without significantly disrupting production workloads?

Section 9: Distribution, sorting and storage optimization

45. How does data distribution work in Amazon Redshift?
   45.1 Explain EVEN, KEY, ALL, and AUTO distribution styles.
   45.2 How does Redshift determine which node slice stores a record?
   45.3 What happens when two large tables have the same distribution key?
   45.4 What happens when their distribution keys are different?
   45.5 What are the disadvantages of ALL distribution?
   45.6 How would you choose a distribution style for fact and dimension tables?

46. How would you choose an appropriate distribution key for a large fact table?
   46.1 How do cardinality and data distribution influence your decision?
   46.2 Should the distribution key always be a frequently used join column?
   46.3 What happens when a distribution key contains many NULL values?
   46.4 What happens if most records have the same distribution key value?
   46.5 How do you balance join performance against storage skew?

47. What are sort keys in Redshift, and how do they improve query performance?
   47.1 What are compound and interleaved sort keys?
   47.2 How does the order of compound sort key columns affect performance?
   47.3 How do zone maps work with sort keys?
   47.4 When would you choose a timestamp as the sort key?
   47.5 Can a column be both a distribution key and a sort key?
   47.6 How are newly inserted records maintained in sorted order?

48. How does Redshift optimize table storage automatically?
   48.1 What is Automatic Table Optimization (ATO)?
   48.2 How does AUTO distribution work?
   48.3 How does automatic sort key selection work?
   48.4 What is column compression encoding?
   48.5 How do AZ64, ZSTD, LZO, and RAW encodings differ?
   48.6 When would you override automatic optimization decisions?

49. How does Redshift handle database constraints and transactions?
   49.1 Are primary and foreign key constraints enforced?
   49.2 How does the optimizer use informational constraints?
   49.3 What happens if declared primary keys are not actually unique?
   49.4 How does Redshift implement transaction isolation?
   49.5 How do concurrent writes affect analytical queries?
   49.6 How would you troubleshoot transaction conflicts and locking issues?

Section 10: Data ingestion and incremental processing

50. How would you design a high-throughput ingestion pipeline into Redshift?
   50.1 How does the COPY command work internally?
   50.2 Why is COPY faster than individual INSERT statements?
   50.3 How do file size and file count affect parallel loading?
   50.4 What file formats does Redshift support?
   50.5 What is a manifest file?
   50.6 How would you load 1 TB of data from S3 efficiently?

51. How would you integrate Redshift with AWS Glue, Spark, and Amazon EMR?
   51.1 What are the different ways to write Spark DataFrames into Redshift?
   51.2 Why might a connector use S3 as an intermediate staging location?
   51.3 When would you use JDBC rather than COPY?
   51.4 How would you configure IAM roles and VPC connectivity?
   51.5 How would you optimize large-scale data transfers?

52. How would you implement incremental loading and upserts in Redshift?
   52.1 How would you use staging tables?
   52.2 How does the MERGE command work?
   52.3 What happens when multiple source records match the same target record?
   52.4 How would you implement CDC-based inserts, updates, and deletes?
   52.5 How would you make the process idempotent?
   52.6 How would you implement SCD Type 2 efficiently?

53. How would you implement real-time or near-real-time ingestion into Redshift?
   53.1 How would you use AWS DMS for database replication?
   53.2 How does Redshift streaming ingestion work with Kafka, MSK, and Kinesis?
   53.3 What is Redshift Zero-ETL integration?
   53.4 How is Zero-ETL different from traditional CDC pipelines?
   53.5 How would you handle duplicate and out-of-order events?
   53.6 What are the limitations of continuous ingestion?

54. How would you troubleshoot data loading failures in Redshift?
   54.1 How do you identify malformed records?
   54.2 How do you investigate COPY errors?
   54.3 How do you handle data type mismatches?
   54.4 What happens when a COPY operation fails midway?
   54.5 How do you safely retry a failed ingestion job?
   54.6 How do you reconcile source and target records?

Section 11: Query execution and performance optimization

55. How would you analyze and optimize a Redshift query execution plan?
   55.1 How do you use EXPLAIN?
   55.2 What do DS_DIST_NONE, DS_DIST_BOTH, and DS_BCAST_INNER mean?
   55.3 How do you identify expensive redistribution operations?
   55.4 How does Redshift choose between hash, merge, and nested-loop joins?
   55.5 How do stale statistics affect query execution?
   55.6 How would you optimize joins between two large fact tables?

56. What are VACUUM and ANALYZE in Redshift, and why are they required?
   56.1 What happens internally when records are updated or deleted?
   56.2 Why can deleted records continue consuming storage?
   56.3 What are the different VACUUM operations?
   56.4 What does ANALYZE update?
   56.5 How does automatic vacuuming work?
   56.6 How do you identify tables requiring maintenance?
   56.7 Can maintenance operations affect production workloads?

57. How would you identify and resolve data skew in Redshift?
   57.1 How do you identify uneven distribution across node slices?
   57.2 What is the difference between storage skew and processing skew?
   57.3 Why might one slice process significantly more data than others?
   57.4 How would you redesign the distribution key?
   57.5 How would you resolve skew without modifying the entire table immediately?

58. How does Redshift improve performance using caching and materialized views?
   58.1 How does result caching work?
   58.2 When can cached results be reused?
   58.3 What is a materialized view?
   58.4 What is the difference between incremental and full refresh?
   58.5 How does automatic query rewriting work?
   58.6 What is AQUA, and how does it fit into Redshift's architectural evolution?

59. A Redshift query is spilling intermediate results to disk. How would you troubleshoot it?
   59.1 Why does disk spilling occur?
   59.2 How do you identify disk-based query execution?
   59.3 How do large joins and aggregations affect memory consumption?
   59.4 Would increasing compute capacity solve the problem?
   59.5 How could query rewriting or workload configuration help?

Section 12: Workload management and concurrency

60. How does Workload Management (WLM) work in Redshift?
   60.1 What is the difference between automatic and manual WLM?
   60.2 How do query queues work?
   60.3 How are memory and compute resources allocated?
   60.4 How do query priorities affect execution?
   60.5 How would you isolate ETL, BI, and ad hoc workloads?
   60.6 How would you prevent resource starvation?

61. How does Redshift handle high query concurrency?
   61.1 What is Concurrency Scaling?
   61.2 What is Short Query Acceleration (SQA)?
   61.3 How are these features different?
   61.4 What are Query Monitoring Rules (QMR)?
   61.5 How would you handle hundreds of concurrent dashboard users?
   61.6 How would you control the additional costs of concurrency scaling?

Section 13: Redshift Spectrum and lakehouse integration

62. What is Redshift Spectrum, and how does it work internally?
   62.1 How does Spectrum query data directly from Amazon S3?
   62.2 What are external schemas and external tables?
   62.3 How does Spectrum integrate with AWS Glue Data Catalog?
   62.4 Where does query processing happen?
   62.5 How does predicate pushdown work?
   62.6 How is Spectrum billed?

63. When would you store data inside Redshift versus querying it through Spectrum?
   63.1 How do performance and cost differ?
   63.2 How do Parquet and partitioning improve Spectrum performance?
   63.3 Can you join internal Redshift tables with external tables?
   63.4 How would you optimize a query joining S3 data with warehouse data?
   63.5 How does Redshift integrate with Apache Iceberg?

Section 14: Security, monitoring and production scenarios

64. How would you implement security and governance in Redshift?
   64.1 How do IAM roles and database roles differ?
   64.2 How do you implement row-level security?
   64.3 How do you restrict access to specific columns?
   64.4 How does dynamic data masking work?
   64.5 How do AWS KMS and encryption work?
   64.6 What is enhanced VPC routing?
   64.7 How do you audit database access?

65. How does Redshift Data Sharing work?
   65.1 Can multiple clusters query the same data without copying it?
   65.2 How does cross-account and cross-region sharing work?
   65.3 How does data sharing help isolate workloads?
   65.4 How do you manage producer and consumer permissions?
   65.5 What are the cost and performance implications?

66. How would you monitor a production Redshift environment?
   66.1 Which CloudWatch metrics would you monitor?
   66.2 What are SYS monitoring views and STL, STV, and SVL views?
   66.3 How do you identify long-running and queued queries?
   66.4 How do you monitor storage utilization and distribution skew?
   66.5 How do you detect locking and transaction conflicts?
   66.6 How would you implement automated alerts?

67. A Redshift query previously completed in 30 seconds but now takes 20 minutes. How would you investigate?
   67.1 Has the data volume increased?
   67.2 Has the execution plan changed?
   67.3 Are statistics stale?
   67.4 Is the query waiting in a WLM queue?
   67.5 Is excessive data redistribution occurring?
   67.6 Is the query spilling to disk?
   67.7 How would you distinguish an infrastructure problem from a SQL problem?

68. How would you implement disaster recovery and optimize the cost of a Redshift environment?
   68.1 How do automatic and manual snapshots work?
   68.2 How would you implement cross-region recovery?
   68.3 How do you recover an accidentally deleted table?
   68.4 How would you identify underutilized compute resources?
   68.5 When would you choose Reserved Instances or Serverless?
   68.6 How would you reduce storage and compute costs without compromising SLAs?

Part 3: Snowflake

Section 15: Snowflake architecture and internals

69. What is Snowflake, and how is it architecturally different from traditional data warehouses?
   69.1 What is a multi-cluster shared-data architecture?
   69.2 How does Snowflake separate storage and compute?
   69.3 How does Snowflake provide workload isolation?
   69.4 How is Snowflake different from Redshift's MPP architecture?
   69.5 What are the advantages and limitations of Snowflake?

70. Can you explain Snowflake's three-layer architecture?
   70.1 What are the responsibilities of the database storage layer?
   70.2 What is the query processing layer?
   70.3 What is the cloud services layer?
   70.4 Which layer handles authentication, metadata, and query optimization?
   70.5 What happens internally when a SQL query is submitted?
   70.6 How do multiple virtual warehouses access the same underlying data?

71. How does Snowflake store and organize data internally?
   71.1 What are micro-partitions?
   71.2 How are micro-partitions created?
   71.3 Are micro-partitions mutable or immutable?
   71.4 What metadata is stored for each micro-partition?
   71.5 How does Snowflake use metadata for query optimization?
   71.6 What happens internally when records are updated or deleted?

Section 16: Virtual warehouses and compute management

72. What is a virtual warehouse in Snowflake?
   72.1 What are the different warehouse sizes?
   72.2 How does a warehouse execute distributed queries?
   72.3 How do you select an appropriate warehouse size?
   72.4 What are Snowpark-optimized warehouses?
   72.5 Can multiple virtual warehouses access the same tables?
   72.6 Does increasing warehouse size always improve query performance?

73. How does Snowflake handle scaling and concurrent workloads?
   73.1 What is the difference between scaling up and scaling out?
   73.2 What is a multi-cluster warehouse?
   73.3 What are standard and economy scaling policies?
   73.4 How does Snowflake handle queued queries?
   73.5 When would you create a separate warehouse rather than resize an existing one?
   73.6 How would you isolate ETL, BI, and data science workloads?

74. How do auto-suspend and auto-resume work in Snowflake?
   74.1 What happens to compute resources when a warehouse is suspended?
   74.2 What happens to the warehouse's local cache?
   74.3 Does frequent suspension affect query performance?
   74.4 How would you configure auto-suspend for batch versus interactive workloads?
   74.5 How do minimum billing periods influence this decision?

Section 17: Micro-partitions, clustering and performance

75. How does micro-partition pruning work in Snowflake?
   75.1 How does Snowflake identify which micro-partitions to scan?
   75.2 How are minimum and maximum column values used?
   75.3 Why might a query scan most micro-partitions despite having a WHERE clause?
   75.4 How do data insertion patterns influence pruning?
   75.5 How would you measure pruning effectiveness?

76. What are clustering keys in Snowflake, and when should you use them?
   76.1 What is natural clustering?
   76.2 What are clustering depth and clustering overlap?
   76.3 How do you select a clustering key?
   76.4 How does column cardinality influence clustering?
   76.5 What is automatic clustering?
   76.6 Why can excessive clustering increase costs?
   76.7 When should you avoid defining a clustering key?

77. How does caching work in Snowflake?
   77.1 What is the persisted query result cache?
   77.2 What is the virtual warehouse data cache?
   77.3 How does Snowflake use metadata to avoid unnecessary scans?
   77.4 Under what conditions can cached results be reused?
   77.5 What happens to each type of cache when a warehouse is suspended?
   77.6 Can cached results be reused across different warehouses?
   77.7 How would you benchmark a query without relying on caching?

78. How would you optimize a slow-running Snowflake query?
   78.1 How do you use Query Profile?
   78.2 How do you identify expensive execution operators?
   78.3 How do you identify poor micro-partition pruning?
   78.4 What are local and remote disk spilling?
   78.5 What is an exploding join?
   78.6 When would you resize the warehouse?
   78.7 When would you rewrite the SQL instead?

79. What performance optimization services are available in Snowflake?
   79.1 What is Search Optimization Service?
   79.2 What is Query Acceleration Service?
   79.3 How do materialized views improve performance?
   79.4 What is the difference between search optimization and clustering?
   79.5 Which workloads benefit from each feature?
   79.6 How would you evaluate whether the performance improvement justifies the additional cost?

Section 18: Data ingestion and semi-structured data

80. How would you design a batch ingestion pipeline into Snowflake?
   80.1 What are internal and external stages?
   80.2 What are user, table, and named stages?
   80.3 What is a storage integration?
   80.4 How does COPY INTO work?
   80.5 How do file sizes affect parallel ingestion?
   80.6 How does Snowflake track previously loaded files?
   80.7 How would you handle loading errors?

81. What are the differences between COPY INTO, Snowpipe, and Snowpipe Streaming?
   81.1 How does Snowpipe auto-ingest work?
   81.2 How does Snowpipe Streaming ingest records?
   81.3 Does Snowpipe require a continuously running virtual warehouse?
   81.4 How do ingestion latency and cost differ?
   81.5 How would you integrate Kafka with Snowflake?
   81.6 Which approach would you choose for millions of events per minute?

82. How does Snowflake handle semi-structured data?
   82.1 What are VARIANT, OBJECT, and ARRAY data types?
   82.2 How does Snowflake store JSON data?
   82.3 How do FLATTEN and LATERAL FLATTEN work?
   82.4 When would you store data in VARIANT rather than relational columns?
   82.5 How does semi-structured data affect pruning and performance?
   82.6 How would you handle evolving JSON schemas?

Section 19: Streams, tasks, CDC and dynamic tables

83. What are Snowflake Streams, and how do they implement change tracking?
   83.1 Does a stream physically store changed data?
   83.2 How do stream offsets work?
   83.3 What are standard, append-only, and insert-only streams?
   83.4 How are UPDATE and DELETE operations represented?
   83.5 When does a stream offset advance?
   83.6 What happens when multiple consumers use the same stream?
   83.7 What causes a stream to become stale?

84. What are Snowflake Tasks, and how would you use them for pipeline orchestration?
   84.1 What are user-managed and serverless tasks?
   84.2 How do scheduled and triggered tasks differ?
   84.3 How do you create task dependency graphs?
   84.4 How do you handle failed tasks?
   84.5 Can multiple executions of a task overlap?
   84.6 When would you use Snowflake Tasks instead of Airflow?

85. How would you implement an incremental CDC pipeline using Streams, Tasks, and MERGE?
   85.1 How would you capture source table changes?
   85.2 How would you process inserts, updates, and deletes?
   85.3 How would you deduplicate source changes?
   85.4 How do you ensure idempotent processing?
   85.5 What happens if a task fails before committing a transaction?
   85.6 How would you implement SCD Type 2 using Streams and Tasks?

86. What are Dynamic Tables in Snowflake?
   86.1 What is TARGET_LAG?
   86.2 How do incremental and full refresh modes differ?
   86.3 How does Snowflake determine refresh dependencies?
   86.4 How are dynamic tables different from materialized views?
   86.5 When would you choose dynamic tables over Streams and Tasks?
   86.6 What are their operational and cost trade-offs?

Section 20: Time Travel, cloning and data sharing

87. What are Time Travel and Fail-safe in Snowflake?
   87.1 How does Time Travel work with immutable micro-partitions?
   87.2 How do retention periods influence storage costs?
   87.3 How do permanent, transient, and temporary tables differ?
   87.4 How would you recover an accidentally dropped table?
   87.5 Can you query a table as it existed before an update?
   87.6 What is the difference between user-controlled recovery and Fail-safe recovery?

88. How does zero-copy cloning work in Snowflake?
   88.1 Does cloning physically duplicate the data?
   88.2 How is storage shared between the source and cloned tables?
   88.3 What happens when either table is modified?
   88.4 How do cloning operations affect storage costs?
   88.5 How would you use cloning to create development and testing environments?
   88.6 How does cloning differ from Time Travel?

89. How does secure data sharing work in Snowflake?
   89.1 What are data providers and consumers?
   89.2 Is data physically copied between accounts?
   89.3 What are reader accounts?
   89.4 What are listings and Snowflake Marketplace?
   89.5 How would you share data across regions and cloud providers?
   89.6 How would you prevent unauthorized access to shared data?

Section 21: Snowflake advanced features, security and operations

90. What is Snowpark, and when would you use it?
   90.1 How is Snowpark different from Apache Spark?
   90.2 Where does Snowpark code execute?
   90.3 How does lazy evaluation work?
   90.4 How does Snowpark translate DataFrame operations into warehouse execution?
   90.5 When would you use Snowpark instead of SQL?
   90.6 When would an external Spark cluster be a better choice?

91. How does Snowflake integrate with modern data lakehouse architectures?
   91.1 What are external tables?
   91.2 How do Snowflake-managed and externally managed Iceberg tables differ?
   91.3 How does Snowflake interact with external catalogs?
   91.4 What are the advantages of using an open table format?
   91.5 How would you share Iceberg data between Snowflake, Spark, and Trino?

92. How would you implement security and governance in Snowflake?
   92.1 How does role-based access control work?
   92.2 What are account roles and database roles?
   92.3 How does role inheritance work?
   92.4 What are masking policies and row access policies?
   92.5 How do secure views differ from regular views?
   92.6 What are object tags?
   92.7 How would you implement tenant-specific access control?

93. How would you monitor and optimize Snowflake costs?
   93.1 How are compute credits consumed?
   93.2 What are resource monitors and budgets?
   93.3 How do you monitor warehouse utilization?
   93.4 How do you identify expensive queries?
   93.5 How do automatic clustering, Snowpipe, and serverless tasks affect costs?
   93.6 How would you attribute costs to individual teams?

94. Snowflake credit consumption has doubled, but the business workload has remained unchanged. How would you investigate?
   94.1 Are warehouses running unnecessarily?
   94.2 Have warehouse sizes or scaling policies changed?
   94.3 Has query execution time increased?
   94.4 Has clustering or micro-partition pruning deteriorated?
   94.5 Are serverless services consuming additional credits?
   94.6 How would you identify the root cause using account usage views?

95. How would you implement production monitoring, replication, and disaster recovery in Snowflake?
   95.1 Which ACCOUNT_USAGE and INFORMATION_SCHEMA views would you monitor?
   95.2 How do database replication and failover groups work?
   95.3 How would you recover from accidental data modifications?
   95.4 How would you handle a regional outage?
   95.5 How would you define and validate RPO and RTO?

Part 4: Google BigQuery

Section 22: BigQuery architecture and internals

96. What is Google BigQuery, and why is it called a serverless data warehouse?
   96.1 How is BigQuery different from traditional MPP warehouses?
   96.2 How does BigQuery separate storage and compute?
   96.3 Why does BigQuery not require users to provision database clusters?
   96.4 What are the advantages and disadvantages of serverless architecture?
   96.5 When would you choose BigQuery over Snowflake or Redshift?

97. Can you explain the internal architecture of BigQuery?
   97.1 What is Dremel?
   97.2 What is Colossus?
   97.3 What are Jupiter and Borg?
   97.4 How do these technologies contribute to BigQuery's architecture?
   97.5 What is the Dremel execution tree?
   97.6 How does BigQuery execute distributed aggregations?
   97.7 What happens internally when a SQL query is submitted?

98. What are slots in BigQuery, and how do they work?
   98.1 What does a slot represent?
   98.2 What is the relationship between slots, workers, and execution stages?
   98.3 How are slots allocated to queries?
   98.4 Can a single query consume thousands of slots?
   98.5 What happens when insufficient slots are available?
   98.6 Does doubling the number of slots halve query execution time?

99. How does BigQuery store and process data internally?
   99.1 What is the Capacitor columnar storage format?
   99.2 How does BigQuery compress data?
   99.3 How are nested and repeated fields stored?
   99.4 How does BigQuery's distributed shuffle architecture work?
   99.5 How are intermediate results transferred between execution stages?
   99.6 What happens when shuffle resources are exhausted?

Section 23: Partitioning, clustering and storage

100. What is partitioning in BigQuery, and how does it improve performance?
   100.1 What are ingestion-time, time-unit column, and integer-range partitioning?
   100.2 How would you select a partition column?
   100.3 How does partition pruning work?
   100.4 What is a partition decorator?
   100.5 What is partition expiration?
   100.6 What is the require partition filter option?
   100.7 What are the disadvantages of creating too many small partitions?

101. What is clustering in BigQuery, and how does it work internally?
   101.1 How are clustered data blocks organized?
   101.2 How does block pruning work?
   101.3 Why does the order of clustering columns matter?
   101.4 What is automatic reclustering?
   101.5 How do high-cardinality columns affect clustering?
   101.6 When would you choose clustering without partitioning?

102. How would you choose between partitioning and clustering in BigQuery?
   102.1 Can both techniques be used together?
   102.2 How would you partition a large transaction table?
   102.3 Would you cluster by customer ID, transaction ID, or transaction date?
   102.4 How would you optimize a table used by multiple query patterns?
   102.5 What is the difference between table sharding and partitioning?
   102.6 How would you redesign an inefficiently partitioned table?

103. How does BigQuery manage storage costs?
   103.1 What is the difference between logical and physical storage billing?
   103.2 What are active and long-term storage?
   103.3 How do data modifications affect long-term storage eligibility?
   103.4 How do snapshots and clones affect storage consumption?
   103.5 How would you implement data retention and expiration policies?
   103.6 How would you estimate storage costs for a petabyte-scale dataset?

Section 24: Data ingestion and CDC

104. What are the different ways to ingest data into BigQuery?
   104.1 How do batch load jobs work?
   104.2 How would you load data from Google Cloud Storage?
   104.3 What are WRITE_APPEND, WRITE_TRUNCATE, and WRITE_EMPTY?
   104.4 What is the legacy streaming insert API?
   104.5 What is the BigQuery Storage Write API?
   104.6 When would you choose batch ingestion over streaming ingestion?

105. How does the BigQuery Storage Write API work?
   105.1 What are default, committed, pending, and buffered streams?
   105.2 What are the differences between at-least-once and exactly-once delivery?
   105.3 How are stream offsets used to prevent duplicate writes?
   105.4 How do pending streams support atomic commits?
   105.5 What happens if the producer fails after writing records?
   105.6 How would you design a high-throughput ingestion pipeline using this API?

106. How would you design a real-time data pipeline using Pub/Sub, Dataflow, and BigQuery?
   106.1 What are the responsibilities of each component?
   106.2 How would you handle duplicate events?
   106.3 How would you handle late-arriving and out-of-order records?
   106.4 How would you implement event-time processing?
   106.5 How would you manage streaming backpressure?
   106.6 How would you monitor end-to-end data freshness?

107. How would you implement CDC from PostgreSQL, MySQL, or Oracle into BigQuery?
   107.1 How does Google Cloud Datastream work?
   107.2 How would you manage the initial snapshot?
   107.3 How are inserts, updates, and deletes propagated?
   107.4 How does native BigQuery CDC apply changes?
   107.5 How are change sequence numbers used to resolve out-of-order changes?
   107.6 What is the relationship between CDC freshness and query performance?
   107.7 How would you recover from a replication failure?

108. How would you implement incremental transformations and upserts in BigQuery?
   108.1 How does MERGE work?
   108.2 How would you deduplicate source records before merging?
   108.3 How would you avoid scanning the entire target table?
   108.4 How would you implement SCD Type 2?
   108.5 How do transactions work in BigQuery?
   108.6 How would you make incremental transformations restartable?

Section 25: Nested data and query optimization

109. How does BigQuery support nested and repeated data structures?
   109.1 What are STRUCT and ARRAY data types?
   109.2 How does UNNEST work?
   109.3 What is the difference between nested and repeated fields?
   109.4 When would you denormalize data using nested structures?
   109.5 How can nested structures reduce distributed joins?
   109.6 When would a conventional star schema be preferable?

110. How would you optimize joins in BigQuery?
   110.1 How do broadcast and shuffle joins work?
   110.2 How does the optimizer select a join strategy?
   110.3 Does join order affect query performance?
   110.4 What happens when a join key is heavily skewed?
   110.5 What is a high-cardinality or exploding join?
   110.6 How would you optimize a join between two multi-terabyte tables?

111. How would you analyze a BigQuery query execution plan?
   111.1 What is the execution graph?
   111.2 What are execution stages and steps?
   111.3 What are slot milliseconds?
   111.4 What are shuffle bytes?
   111.5 What causes shuffle spilling?
   111.6 How do you identify skew, contention, and excessive intermediate data?
   111.7 How do you determine which stage is the bottleneck?

112. What techniques would you use to improve BigQuery query performance?
   112.1 How do you reduce bytes scanned?
   112.2 How do you optimize partition filters?
   112.3 How do you optimize large GROUP BY and ORDER BY operations?
   112.4 When would you use approximate aggregation functions?
   112.5 Why should you avoid unnecessary SELECT * operations?
   112.6 When would you materialize intermediate results instead of using CTEs?

113. How does BigQuery improve query performance through caching and precomputation?
   113.1 How does query result caching work?
   113.2 What are materialized views?
   113.3 How does automatic query rewriting work?
   113.4 What are the limitations of incremental materialized view refresh?
   113.5 What is BI Engine?
   113.6 What are BigQuery search indexes?
   113.7 When would you use each optimization technique?

Section 26: Slots, reservations and pricing

114. How does BigQuery pricing work?
   114.1 What is the difference between on-demand and capacity-based pricing?
   114.2 What are Standard, Enterprise, and Enterprise Plus editions?
   114.3 How are bytes processed and slot usage measured?
   114.4 Can two queries processing the same data have different compute requirements?
   114.5 Which pricing model would you choose for predictable workloads?
   114.6 Which model would you choose for infrequent ad hoc analytics?

115. How do slot reservations and assignments work in BigQuery?
   115.1 What are reservations and capacity commitments?
   115.2 How does slot autoscaling work?
   115.3 How are idle slots shared?
   115.4 How would you allocate separate resources for ETL and BI?
   115.5 How would you implement department-level workload isolation?
   115.6 How would you determine the appropriate reservation capacity?

116. How would you prevent unexpected BigQuery costs?
   116.1 What is a dry run?
   116.2 What is maximum bytes billed?
   116.3 How do custom query quotas work?
   116.4 How would you identify users executing expensive queries?
   116.5 How would you implement cost attribution using labels?
   116.6 How would you reduce costs without compromising reporting SLAs?

Section 27: BigLake, lakehouse and advanced features

117. What are external tables and BigLake tables?
   117.1 How does BigQuery query files stored in Google Cloud Storage?
   117.2 What is the difference between native and external tables?
   117.3 How does BigLake support centralized access control?
   117.4 How do metadata caching and partition pruning work?
   117.5 How does BigQuery integrate with Apache Iceberg?
   117.6 When would you choose external storage over native BigQuery storage?

118. How does federated querying work in BigQuery?
   118.1 How is federated querying different from external table querying?
   118.2 How would you query an operational database without ingesting its data?
   118.3 Which operations can be pushed down to the source?
   118.4 What are the performance limitations?
   118.5 When would you prefer CDC-based replication over federation?

119. How does BigQuery support historical recovery and data cloning?
   119.1 What is Time Travel?
   119.2 What are table snapshots and table clones?
   119.3 How do snapshots and clones differ?
   119.4 How would you recover an accidentally deleted table?
   119.5 How would you create a test environment without physically duplicating all data?
   119.6 What are the storage implications?

120. What advanced analytical capabilities does BigQuery provide?
   120.1 What is BigQuery ML?
   120.2 How can you train and evaluate models using SQL?
   120.3 What are remote models?
   120.4 What is vector search?
   120.5 How would you implement semantic search using BigQuery?
   120.6 When would you use a dedicated ML platform or vector database instead?

Section 28: Security, governance and production troubleshooting

121. How would you implement security and governance in BigQuery?
   121.1 How do IAM permissions work at project, dataset, and table levels?
   121.2 What are authorized views and authorized datasets?
   121.3 How do row access policies work?
   121.4 What are policy tags?
   121.5 How does dynamic data masking work?
   121.6 What are customer-managed encryption keys?
   121.7 How do VPC Service Controls help prevent data exfiltration?

122. How would you monitor a production BigQuery environment?
   122.1 Which INFORMATION_SCHEMA views would you use?
   122.2 How do you monitor query execution time and bytes processed?
   122.3 How do you monitor slot utilization?
   122.4 How do you identify resource contention?
   122.5 How do you integrate Cloud Logging and Cloud Monitoring?
   122.6 How would you build a centralized monitoring dashboard?

123. A BigQuery query that previously took one minute now takes 30 minutes. How would you troubleshoot it?
   123.1 Has partition pruning stopped working?
   123.2 Has the query execution plan changed?
   123.3 Has the amount of scanned data increased?
   123.4 Is there insufficient slot capacity?
   123.5 Is a join generating excessive shuffle data?
   123.6 Is a workload competing for the same reservation?
   123.7 How would you systematically isolate the root cause?

124. BigQuery monthly costs have increased significantly despite unchanged data volume. How would you investigate?
   124.1 Are users scanning entire tables?
   124.2 Has query frequency increased?
   124.3 Have dashboard refresh intervals changed?
   124.4 Are repeated MERGE operations scanning historical data?
   124.5 Has reservation capacity increased?
   124.6 Are new streaming or storage workloads contributing to the increase?
   124.7 How would you prevent a recurrence?

125. How would you implement disaster recovery and data residency in BigQuery?
   125.1 What is the difference between regional and multi-regional datasets?
   125.2 How does cross-region replication work?
   125.3 How would you design a failover strategy?
   125.4 How would you handle a regional outage?
   125.5 How would you ensure data stays within a required geographic boundary?
   125.6 How would you validate RPO and RTO?

Part 5: Redshift vs Snowflake vs BigQuery

Section 29: Cross-platform comparison

126. Compare the internal architectures of Redshift, Snowflake, and BigQuery.
   126.1 How does each platform execute distributed queries?
   126.2 How do they manage metadata?
   126.3 How do they separate storage and compute?
   126.4 How do Redshift nodes and RPUs, Snowflake warehouses, and BigQuery slots differ?
   126.5 Which architectural model is most suitable for your particular workload, and why?

127. How do these three platforms organize and distribute data?
   127.1 How does Redshift's distribution mechanism differ from Snowflake's micro-partitioning?
   127.2 How does BigQuery partitioning differ from Redshift distribution?
   127.3 How do Redshift sort keys, Snowflake clustering keys, and BigQuery clustering differ?
   127.4 How does data pruning work in each platform?
   127.5 Which platform provides more direct control over physical data distribution?

128. How do Redshift, Snowflake, and BigQuery handle query optimization?
   128.1 How do their query optimizers differ?
   128.2 How do they execute distributed joins?
   128.3 How do they handle data skew?
   128.4 How do result caches and materialized views differ?
   128.5 How would you troubleshoot the same slow-running query on each platform?

129. Compare the data ingestion and CDC capabilities of all three platforms.
   129.1 How do Redshift COPY, Snowflake COPY INTO, and BigQuery load jobs differ?
   129.2 How do they support continuous streaming ingestion?
   129.3 Compare Redshift Zero-ETL, Snowflake Streams and Tasks, and BigQuery CDC.
   129.4 How do they handle updates, deletes, and deduplication?
   129.5 Which platform would you choose for a near-real-time analytical system?

130. How do these platforms handle workload isolation and concurrency?
   130.1 Compare Redshift WLM, Snowflake virtual warehouses, and BigQuery reservations.
   130.2 How does automatic scaling differ?
   130.3 How does each platform handle query queuing?
   130.4 How would you isolate resource-intensive ETL workloads from dashboards?
   130.5 How would you support thousands of concurrent analytical users?

131. Compare the pricing models of Redshift, Snowflake, and BigQuery.
   131.1 How do node-hours, RPU-hours, credits, and slot-hours differ?
   131.2 How does BigQuery on-demand billing differ from compute-based billing?
   131.3 How are storage and data transfer costs calculated?
   131.4 Which model is suitable for bursty versus continuous workloads?
   131.5 How would you compare their total cost of ownership fairly?

132. How do the three platforms support modern lakehouse architectures?
   132.1 Compare Redshift Spectrum, Snowflake Iceberg tables, and BigLake.
   132.2 How does each platform integrate with external catalogs?
   132.3 Can all three query the same Iceberg dataset?
   132.4 What are the advantages of avoiding proprietary storage formats?
   132.5 What are the performance trade-offs of external versus native tables?

133. How do Redshift, Snowflake, and BigQuery differ in security and disaster recovery?
   133.1 How do their access control models differ?
   133.2 How do they implement row-level and column-level security?
   133.3 How do their masking capabilities differ?
   133.4 Compare Redshift snapshots, Snowflake Time Travel, and BigQuery snapshots.
   133.5 How does cross-region replication work in each?
   133.6 Which platform would you select for a regulated financial organization?

134. If you were responsible for choosing a data warehouse for an enterprise, how would you evaluate these three platforms?
   134.1 What functional and non-functional requirements would you gather?
   134.2 How would cloud ecosystem compatibility influence the decision?
   134.3 How would you benchmark representative workloads?
   134.4 How would you compare operational complexity?
   134.5 How would you account for vendor lock-in?
   134.6 How would you evaluate migration costs and long-term scalability?

Part 6: Data Warehouse System Design

These questions are particularly relevant for senior and lead data engineering interviews. Expect the interviewer to challenge your architectural decisions, capacity estimates, technology selection, and failure-handling strategies.

Section 30: End-to-end architecture design

135. How would you design an enterprise data warehouse from scratch?
   135.1 How would you gather functional and non-functional requirements?
   135.2 How would you identify data sources and consumption patterns?
   135.3 How would you select the warehouse technology?
   135.4 How would you design ingestion, transformation, storage, and serving layers?
   135.5 How would you implement governance, monitoring, and disaster recovery?
   135.6 How would you ensure scalability and cost efficiency?

136. How would you design a data warehouse that ingests 10 TB of data every day?
   136.1 How would you estimate peak ingestion throughput?
   136.2 Would you choose batch or streaming ingestion?
   136.3 How would you determine file sizes and ingestion parallelism?
   136.4 How would you partition and organize the data?
   136.5 How would you estimate storage and compute requirements?
   136.6 How would you handle ingestion failures and historical backfills?

137. How would you design a near-real-time data warehouse processing one million events per second?
   137.1 Would you use Kafka, Kinesis, or Pub/Sub?
   137.2 Where would you perform transformations?
   137.3 Would you use Spark Streaming, Flink, or warehouse-native processing?
   137.4 How would you achieve exactly-once outcomes?
   137.5 How would you handle backpressure?
   137.6 How would you maintain a five-minute data freshness SLA?
   137.7 How would you monitor end-to-end latency?

138. How would you design a petabyte-scale data warehouse?
   138.1 How would you separate hot and cold data?
   138.2 Would you store everything in the warehouse?
   138.3 How would you incorporate a data lake?
   138.4 How would you optimize queries over historical data?
   138.5 How would you manage metadata at scale?
   138.6 How would you control storage, compute, and network costs?

139. How would you design a data warehouse serving thousands of concurrent users?
   139.1 How would you estimate peak concurrency?
   139.2 How would you isolate workloads?
   139.3 How would you design aggregate tables and materialized views?
   139.4 How would you implement query caching?
   139.5 How would you prevent resource contention?
   139.6 How would you maintain consistent dashboard response times?

140. How would you design a multi-tenant data warehouse for a SaaS product?
   140.1 Would you use separate databases, schemas, or shared tables?
   140.2 How would you isolate tenant data?
   140.3 How would you implement tenant-specific access policies?
   140.4 How would you handle tenants with significantly different data volumes?
   140.5 How would you prevent the noisy-neighbor problem?
   140.6 How would you implement tenant-level cost attribution?
   140.7 How would you handle tenant onboarding and deletion?

Section 31: Business-specific data modeling and architecture

141. Design a data warehouse for an e-commerce platform like Amazon.
   141.1 How would you model customers, products, orders, payments, and shipments?
   141.2 What would be the grain of each fact table?
   141.3 How would you handle cancellations and refunds?
   141.4 How would you calculate revenue and customer lifetime value?
   141.5 How would you avoid double-counting across multiple fact tables?
   141.6 How would you support near-real-time sales dashboards?

142. Design a data warehouse for a ride-sharing platform like Uber.
   142.1 How would you model drivers, riders, trips, payments, and locations?
   142.2 How would you ingest high-frequency location events?
   142.3 How would you model trip lifecycle events?
   142.4 How would you calculate driver utilization and trip revenue?
   142.5 How would you separate real-time analytics from historical reporting?
   142.6 How would you handle geographically distributed data?

143. Design a data warehouse for a streaming platform like Netflix.
   143.1 How would you model users, subscriptions, content, and viewing sessions?
   143.2 How would you process billions of playback events?
   143.3 How would you calculate watch time and engagement metrics?
   143.4 How would you sessionize viewing activity?
   143.5 How would you support recommendation systems?
   143.6 How would you optimize long-term storage costs?

144. Design a data warehouse for a banking or financial services organization.
   144.1 How would you model customers, accounts, transactions, and account balances?
   144.2 How would you handle multiple currencies?
   144.3 How would you implement daily balance snapshots?
   144.4 How would you reconcile transactions against the general ledger?
   144.5 How would you maintain point-in-time historical accuracy?
   144.6 How would you implement auditing and regulatory reporting?
   144.7 How would you protect sensitive financial information?

145. Design a data warehouse for a lending or loan management platform.
   145.1 How would you model borrowers, loan agreements, repayment schedules, and payments?
   145.2 How would you maintain historical loan status?
   145.3 How would you calculate outstanding principal, interest, and past-due amounts?
   145.4 How would you model Days Past Due (DPD)?
   145.5 How would you calculate delinquency and default rates?
   145.6 How would you support historical portfolio reporting?
   145.7 How would you handle retroactive financial adjustments?

146. Design a real-time fraud detection and analytics platform.
   146.1 How would you ingest transaction events?
   146.2 Where would you perform real-time fraud detection?
   146.3 What data would you store in the warehouse?
   146.4 How would you maintain historical fraud features?
   146.5 How would you handle late-arriving fraud labels?
   146.6 How would you support both real-time detection and offline model training?

Section 32: Production troubleshooting scenarios

147. A data warehouse pipeline reports success, but the dashboard displays stale data. How would you investigate?
   147.1 How would you validate source freshness?
   147.2 How would you check ingestion and transformation timestamps?
   147.3 Could a materialized view or cache be outdated?
   147.4 Could the pipeline have processed an incorrect partition?
   147.5 How would you identify the exact layer responsible?
   147.6 How would you prevent silent data freshness failures?

148. An incremental pipeline is generating duplicate records. How would you troubleshoot it?
   148.1 Could retries be causing duplicate writes?
   148.2 Could the watermark or checkpoint be incorrect?
   148.3 Could duplicate records exist in the CDC source?
   148.4 Could the MERGE condition be incorrect?
   148.5 How would you repair existing duplicates?
   148.6 How would you guarantee idempotency going forward?

149. Source and target record counts match, but financial totals are different. How would you investigate?
   149.1 Could joins be introducing duplicate measures?
   149.2 Could currency conversion or rounding be responsible?
   149.3 Could the transformations be using incorrect business rules?
   149.4 Could historical dimension versions be incorrect?
   149.5 How would you perform record-level reconciliation?
   149.6 How would you identify the first stage where the discrepancy occurs?

150. A CDC pipeline has missed several hours of updates. How would you recover?
   150.1 How would you identify the missing time or offset range?
   150.2 Can you replay events from Kafka?
   150.3 What happens if the source transaction logs have expired?
   150.4 Would you perform a partial or full snapshot?
   150.5 How would you prevent overwriting newer records?
   150.6 How would you validate recovery completeness?

151. A historical backfill is affecting production dashboards. How would you resolve the problem?
   151.1 How would you isolate backfill compute resources?
   151.2 How would you throttle historical processing?
   151.3 How would you prioritize business-critical queries?
   151.4 How would you prevent conflicts with ongoing CDC updates?
   151.5 How would you make the backfill resumable?
   151.6 How would you estimate the additional processing cost?

152. An upstream source changes its schema without informing your team. How would you handle it?
   152.1 How would you detect the schema change automatically?
   152.2 Which schema changes can be safely applied?
   152.3 Which changes should fail the pipeline?
   152.4 How would you quarantine incompatible records?
   152.5 How would you maintain downstream compatibility?
   152.6 How would you introduce data contracts and automated schema validation?

153. A distributed warehouse query is consuming excessive CPU, memory, and network resources. How would you investigate?
   153.1 How would you identify the most expensive execution stage?
   153.2 Is excessive data being scanned?
   153.3 Is a join generating unexpectedly large intermediate results?
   153.4 Is data skew responsible?
   153.5 Is the query spilling to disk?
   153.6 Would additional compute capacity solve the problem?
   153.7 How would you redesign the query or underlying data model?

154. Warehouse costs have increased by 300% over the last month. How would you investigate?
   154.1 Has data volume or retention increased?
   154.2 Has query frequency increased?
   154.3 Are inefficient queries scanning unnecessary data?
   154.4 Are compute resources running while idle?
   154.5 Has workload concurrency increased?
   154.6 Are automatic optimization services contributing to the cost?
   154.7 How would you identify cost increases at the team, pipeline, and query levels?

155. A critical production warehouse table has been accidentally deleted. How would you recover it?
   155.1 Which recovery mechanisms are available on each platform?
   155.2 How would you restore the table without affecting unrelated data?
   155.3 How would you recover changes that occurred after the last backup?
   155.4 How would you validate recovered data?
   155.5 How would you notify affected consumers?
   155.6 What preventive controls would you introduce?

Section 33: Data warehouse migration

156. How would you migrate a traditional on-premises data warehouse to Redshift, Snowflake, or BigQuery?
   156.1 How would you assess the existing warehouse?
   156.2 How would you identify incompatible SQL and stored procedures?
   156.3 How would you migrate schemas and data types?
   156.4 Would you perform a lift-and-shift or redesign the data model?
   156.5 How would you migrate historical and incremental data?
   156.6 How would you validate data and query results?
   156.7 How would you plan the production cutover?

157. How would you migrate a 500 TB data warehouse with minimal downtime?
   157.1 How would you estimate migration duration and network throughput?
   157.2 How would you parallelize historical data transfers?
   157.3 How would you perform initial migration followed by CDC synchronization?
   157.4 How would you handle records updated during migration?
   157.5 How would you conduct parallel production runs?
   157.6 How would you implement a rollback strategy?

158. How would you migrate from one cloud data warehouse to another?
   158.1 How would you migrate Redshift to Snowflake or BigQuery?
   158.2 How would you translate distribution and sort keys into partitioning or clustering strategies?
   158.3 How would you migrate platform-specific SQL functions?
   158.4 How would you validate equivalent query behavior?
   158.5 How would you compare performance and costs before and after migration?
   158.6 How would you minimize vendor lock-in in the new architecture?

Section 34: Capacity planning and cost optimization

159. How would you perform capacity planning for a new data warehouse?
   159.1 How would you estimate daily ingestion volumes?
   159.2 How would you estimate annual data growth?
   159.3 How would compression influence storage calculations?
   159.4 How would you estimate compute requirements?
   159.5 How would peak query concurrency affect sizing?
   159.6 How would you account for temporary and intermediate storage?
   159.7 How would you benchmark capacity estimates?

160. How would you size compute resources across Redshift, Snowflake, and BigQuery?
   160.1 How would you determine Redshift node count or RPU capacity?
   160.2 How would you select a Snowflake warehouse size?
   160.3 How would you estimate BigQuery slot requirements?
   160.4 How would you account for ETL and BI concurrency?
   160.5 How much capacity headroom would you maintain?
   160.6 How would you determine whether a workload is CPU, memory, storage, or network-bound?

161. How would you reduce data warehouse costs by 50% without compromising business SLAs?
   161.1 How would you identify the most expensive workloads?
   161.2 How would you eliminate unnecessary data scans?
   161.3 How would you optimize physical table organization?
   161.4 Would you move historical data to cheaper storage?
   161.5 How would you optimize idle compute consumption?
   161.6 How would you evaluate materialized views and pre-aggregations?
   161.7 How would you measure performance before and after optimization?

Part 7: Modern Data Stack and Lakehouse

Section 35: Lakehouse architecture and open table formats

162. How would you design a modern data platform combining a data lake and a data warehouse?
   162.1 What data would you store in object storage?
   162.2 What data would you store in the warehouse?
   162.3 Where would you perform transformations?
   162.4 How would you implement Bronze, Silver, and Gold layers?
   162.5 How would you avoid unnecessary data duplication?
   162.6 How would you maintain consistent governance across both systems?

163. How do Apache Iceberg, Delta Lake, and Apache Hudi complement cloud data warehouses?
   163.1 How do open table formats provide ACID transactions?
   163.2 How do snapshots and schema evolution work?
   163.3 How do they support partition evolution?
   163.4 How do they handle concurrent reads and writes?
   163.5 How would multiple query engines access the same dataset?
   163.6 What challenges arise when using multiple engines with different write capabilities?

164. When would you choose Spark, Trino, or a cloud data warehouse for data processing?
   164.1 How do their execution models differ?
   164.2 When is Spark preferable for large-scale transformations?
   164.3 When is Trino preferable for interactive analytics?
   164.4 When is warehouse-native SQL more efficient?
   164.5 How would you compare compute costs?
   164.6 Can all three coexist within a single architecture?

Section 36: dbt and transformation frameworks

165. What is dbt, and how does it fit into a modern data warehouse?
   165.1 How is dbt different from traditional ETL tools?
   165.2 What are models, sources, seeds, snapshots, and tests?
   165.3 How does dbt manage transformation dependencies?
   165.4 What are Jinja templates and macros?
   165.5 How does dbt generate documentation and lineage?
   165.6 How would you integrate dbt with Airflow?

166. How would you implement incremental transformations using dbt?
   166.1 What are table, view, incremental, and ephemeral materializations?
   166.2 How do incremental strategies differ?
   166.3 How would you implement a MERGE-based incremental model?
   166.4 How do you handle late-arriving data?
   166.5 How would you implement SCD Type 2 using dbt snapshots?
   166.6 When would you perform a full refresh?

167. How would you implement CI/CD for a production data warehouse?
   167.1 How would you manage SQL transformations in Git?
   167.2 How would you separate development, staging, and production?
   167.3 How would you automate data quality testing?
   167.4 How would you validate schema changes before deployment?
   167.5 How would you implement rollback mechanisms?
   167.6 How would you prevent untested transformations from reaching production?

Section 37: Semantic layer and enterprise integration

168. What is a semantic layer, and why is it important in enterprise data warehousing?
   168.1 How is a semantic layer different from a physical data model?
   168.2 How do you centralize business metric definitions?
   168.3 How do you manage dimensions, measures, and relationships?
   168.4 How do you prevent different dashboards from calculating the same KPI differently?
   168.5 How do you support point-in-time metrics?
   168.6 How would you expose the semantic layer to BI tools and AI applications?

169. How would you design a data warehouse that supports natural language querying using LLMs?
   169.1 How would you provide schema metadata to an LLM?
   169.2 How would you map business terminology to warehouse tables?
   169.3 How would you identify correct join paths?
   169.4 How would you prevent incorrect metric calculations?
   169.5 How would you validate generated SQL?
   169.6 How would you enforce read-only access and row-level security?
   169.7 How would you evaluate the accuracy of the generated answers?

170. How would you design a unified enterprise data platform using Kafka, Spark, Iceberg, Airflow, Trino, and a cloud data warehouse?
   170.1 What would be the responsibility of each component?
   170.2 How would you implement batch and streaming ingestion?
   170.3 Where would CDC events be stored?
   170.4 Where would business transformations be executed?
   170.5 Which component would serve interactive analytical queries?
   170.6 How would you maintain a single source of truth?
   170.7 How would you implement governance and metadata management?
   170.8 How would you monitor the entire platform?
   170.9 How would you eliminate unnecessary infrastructure complexity?
