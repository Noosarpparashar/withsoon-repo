# Why is Parquet generally better for OLAP than Avro?

OLAP queries often scan many rows, filter records, aggregate values, and use only a few columns. Parquet's columnar layout aligns with that access pattern, while Avro's record-oriented layout is commonly used for complete-record serialization and exchange.

Parquet can reduce analytical work through column pruning, suitable encodings/compression, statistics-based skipping, and supported vectorized readers. The benefit depends on the data and engine; it is not a guaranteed speedup or cost reduction for every query.

## 1. Column pruning

Assume employees is a file-backed table with 100 columns and 500 million records:

```sql
SELECT department, AVG(salary)
FROM employees
GROUP BY department;
```

### Parquet

The scan needs department and salary column data, plus required metadata. The reader can avoid unrelated column chunks rather than fetching and decoding every field.

### Avro

The reader traverses row-oriented records in the relevant blocks. It may skip unused fields during decoding instead of constructing all their values, but it cannot read a separate physical department/salary column region in the same way.

[spark-reference:olap-column-pruning]

Selecting 2 out of 100 columns does not imply exactly 2% of bytes read or a 50× speedup. Column widths, compression, metadata, file layout, and I/O request behavior affect the savings. The GROUP BY may also require a shuffle, which column pruning does not eliminate.

## 2. Column-specific encoding and compression

Values in a column often share types and repeated patterns. For example:

```text
IT, IT, IT, HR, HR, Finance, Finance
```

Parquet writers can use dictionary encoding and run-length/bit-packing techniques for suitable values or dictionary indices, alongside general compression codecs. Repeated departments may therefore be represented compactly rather than repeating every string literally.

Avro container files also support compression. Their record layout generally provides fewer opportunities for column-specific encodings, but it does not make them uncompressed or always larger. High-cardinality/random data, codec choice, sorting, writer settings, and compression CPU all affect the result.

Smaller encoded data can reduce storage and transfer costs, while decoding still consumes CPU. Compare compressed bytes and end-to-end execution rather than assuming the smallest file always produces the fastest query.

## 3. Predicate pushdown and data skipping

Parquet can store statistics such as minimum and maximum salary for column chunks within row groups. A compatible reader can use suitable statistics to rule out groups that cannot match a supported filter:

```sql
SELECT *
FROM employees
WHERE salary > 100000;
```

| Row group | Minimum salary | Maximum salary | Decision |
| --- | --- | --- | --- |
| 1 | 20000 | 50000 | Skip: no salary can exceed 100000 |
| 2 | 40000 | 90000 | Skip: no salary can exceed 100000 |
| 3 | 80000 | 150000 | Read candidate group |
| 4 | 120000 | 200000 | Read candidate group |

[spark-reference:olap-row-group-skipping]

Groups 1 and 2 can be skipped when the reader supports the predicate and has usable statistics. Group 3 must be read because some values may match, but it also contains values below the threshold; Spark still needs exact row filtering. Reading a candidate group is not the same as accepting every row.

This example uses SELECT *, so all output columns are requested from the retained data. To combine skipping with projection savings, select only the columns the query actually needs.

Avro does not provide the same standard column-statistics layout for row-group skipping. Spark's Avro reader nevertheless supports filter pushdown: evaluating a filter inside a reader can reduce downstream processing without equivalent physical data skipping. Pushdown and avoiding reads are related but different capabilities.

## 4. Vectorized reading

Spark supports vectorized Parquet decoding for eligible schemas and execution paths. Processing typed column batches can improve CPU locality and amortize per-value/per-record overhead compared with record-by-record decoding.

Vectorization is an engine/reader capability, not a guarantee that every Parquet query stays columnar throughout the entire execution plan. Configuration, supported types, operators, and fallback paths matter. Avro's usual Spark reading path is record-oriented; that does not imply every engine must implement Avro processing identically.

## 5. Resource and workload comparison

| Factor | Parquet | Avro |
| --- | --- | --- |
| Disk/object-store I/O for selective analytical columns | Can avoid unneeded column data | Scans record blocks; unused fields may be skipped while decoding |
| Input network transfer | Can decrease with projection/skipping | Typically fewer equivalent physical projection opportunities |
| Compression | Column-specific encodings plus codecs can be effective | Block compression can also be effective; benchmark actual data |
| Column pruning | Physical column selection supported | Field projection is not equivalent physical column selection |
| Statistics-based skipping | Supported when usable metadata/reader/predicate permit | No equivalent standard Parquet row-group statistics layout |
| Vectorized reading in Spark | Supported for eligible Parquet paths | Typically record-oriented |
| Selective OLAP scans/aggregations | Often a strong fit | Often less efficient for this access pattern |
| Complete-record serialization/exchange | Analytical file layout may be unnecessary | A common fit with writer/reader schema resolution |

For favorable analytical workloads, fewer bytes and less decoding can improve runtime and resource use. Actual costs also depend on scheduling, file counts, memory, joins/shuffles, concurrency, and the storage system. A full-row export with no useful filters may benefit much less from columnar selection.

### Verify the actual Spark plan and execution

```python
query = spark.sql("""
    SELECT department, AVG(salary)
    FROM employees
    GROUP BY department
""")

query.explain("formatted")
```

Inspect the scan's required schema, pushed filters, batch-reading details where shown, and Exchange operators. For execution, compare scan bytes, task time, CPU, spill, and shuffle metrics on equivalent datasets and settings. A pushed filter in the plan alone does not prove that any row group was skipped.

## 6. Interview-ready answer

> Parquet is generally better for OLAP because columnar storage lets analytical readers select the required columns instead of traversing complete records. Suitable encodings and compression reduce bytes, usable statistics can skip irrelevant row groups, and Spark can decode supported Parquet data in columnar batches.
>
> Together these features can reduce I/O and decoding work for selective analytical queries. The gains depend on the query, data layout, codec, and reader; reading two of one hundred columns is not automatically a fifty-fold improvement.
>
> Avro remains useful for complete-record exchange, events, and compatible schema resolution. Its readers can project fields and push supported filters, but those capabilities do not provide the same physical column reads or standard row-group statistics layout as Parquet.

**Key takeaway:** Parquet matches common OLAP projection and filtering patterns. Validate the actual plan and measured work rather than treating a file format as a universal performance guarantee.
