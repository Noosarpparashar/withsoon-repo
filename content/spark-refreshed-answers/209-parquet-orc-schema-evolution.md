# Do Parquet and ORC support schema evolution?

Yes, both can support compatible schema changes across files, such as adding a nullable field without rewriting historical data. Files carry schema information, and the reader reconciles it with a requested, inferred, or catalog/table schema.

This is conditional support, not a guarantee that arbitrary schema versions can be mixed safely. Field mapping, type compatibility, reader implementation, and table metadata determine which changes work.

## 1. Supported changes and qualifications

| Schema change | Parquet | ORC |
| --- | --- | --- |
| Add a nullable column | Compatible readers can supply NULL for old files when the read schema includes it | Compatible readers can supply NULL for old files when the read schema includes it |
| Omit a column from reads | Supported through projection; historical bytes remain | Supported through projection; historical bytes remain |
| Reorder columns | Safe with correct name/field-identity mapping; check reader behavior | Safe with correct name/field-identity mapping; positional modes require care |
| Rename a column | Requires explicit migration or suitable table/field-ID support | Requires explicit migration or suitable table/field-ID support |
| Compatible type widening | Engine/reader/table dependent | Engine/reader/table dependent |
| Incompatible type change | Not automatically resolved; can fail reads or merging | Not automatically resolved; can fail reads or merging |
| Add nested fields | Requires compatible schemas and reader support | Requires compatible schemas and reader support |

Projection is not a physical deletion or a centrally recorded schema change. Likewise, a rename is not established merely by writing future files with a different field name.

## 2. Example: a new nullable department

The existing files contain:

```text
id      INT
name    STRING
salary  DOUBLE
```

New files add department:

```text
id          INT
name        STRING
salary      DOUBLE
department  STRING  (nullable)
```

With a compatible evolved read schema, the combined values are:

| id | name | salary | department |
| --- | --- | --- | --- |
| 1 | Amit | 50000 | NULL |
| 2 | Rahul | 60000 | NULL |
| 3 | Ravi | 70000 | IT |
| 4 | Mohan | 80000 | Finance |

[spark-reference:parquet-orc-added-nullable-field]

Old files still have their original schemas and bytes. The reader supplies NULL for the missing department field; the read does not backfill or rewrite those files. The evolved field must actually be part of the read schema for it to appear in the DataFrame.

## 3. Spark schema merging

For plain file datasets, mergeSchema asks Spark to discover and combine mutually compatible file schemas at read time. Assume each example path contains the old/new files in that format; keep Parquet and ORC in separate directories.

### Parquet

```python
parquet_df = (
    spark.read
    .option("mergeSchema", "true")
    .parquet("s3://bucket/employees_parquet/")
)
```

### ORC

```python
orc_df = (
    spark.read
    .option("mergeSchema", "true")
    .orc("s3://bucket/employees_orc/")
)
```

The corresponding session-wide settings are:

```python
spark.conf.set("spark.sql.parquet.mergeSchema", "true")
spark.conf.set("spark.sql.orc.mergeSchema", "true")
```

Both are false by default in Spark. Discovering and merging metadata from many files adds planning/I/O overhead, so enable merging where needed rather than treating it as mandatory for every read.

Without merging, do not assume Spark always discovers the newest or widest file schema. Depending on the source and available metadata, schema selection may omit fields that exist in some files.

### Known read schema

An explicit schema is another option for a known, compatible projection:

```python
evolved_schema = "id INT, name STRING, salary DOUBLE, department STRING"

known_schema_df = (
    spark.read
    .schema(evolved_schema)
    .parquet("s3://bucket/employees_parquet/")
)
```

This declares which fields/types to read rather than relying on discovery to choose them. It does not rewrite the source, establish rename history, or make an incompatible physical type readable. File discovery and other required metadata reads still occur.

For catalog-managed tables, inspect how the table schema and underlying reader interact. Plain-directory merge options do not replace the table format's supported schema-evolution workflow.

## 4. Limitations and failure modes

- Rename: Name-based readers may expose the old and new names as separate fields instead of recognizing one field's new identity. Use an explicit migration or supported table-level rename.
- Conflicting types: mergeSchema combines compatible definitions; it is not a general casting or conflict-resolution mechanism. Even a type change that sounds like widening must be checked in the actual reader and table format.
- Required fields: Adding a required field needs an appropriate default/backfill policy and validation. A nullable=False declaration does not retroactively populate missing values in old files.
- Dropped columns: Omitting a field from the current schema or projection does not erase it from historical files. Physical removal is a separate rewrite/retention decision.
- Reordering/nesting: Check field resolution, positional modes, nested structures, and reader versions. Matching by position can associate values incorrectly if the assumptions change.
- Enforcement: File schemas alone do not coordinate all writers, enforce business constraints, or provide a centralized evolution history.

Test old and new files together, confirm values and types rather than just successful loading, and plan writer/reader deployment order. A job completing does not prove renamed or newly added fields have the intended meaning.

## 5. Table formats add managed schema evolution

Table formats such as Iceberg, Delta Lake, and Hudi provide additional schema/table management, with capabilities depending on their versions, features, and engine integrations.

Iceberg tracks fields with unique IDs. Its supported additions, drops, renames, reorderings, and type updates can be table-metadata changes without rewriting existing data files. Field identity prevents a reused name or changed position from silently referring to unrelated old data. Compatibility restrictions still apply, including to nested structures and type changes.

Use the table's evolution APIs or DDL so its metadata records the change. Reading underlying files directly can bypass those semantics. Metadata-only removal also does not mean historical data has been physically purged.

Physical formats remain distinct from table formats: Delta Lake uses Parquet data files, while Iceberg supports multiple physical formats subject to engine support. Do not assume all listed table formats provide identical evolution features or accept any file format interchangeably.

## 6. Interview-ready answer

> Yes, Parquet and ORC can support compatible schema evolution because files store schema metadata and readers can reconcile it with an evolved schema. For example, a new nullable column can appear as NULL for historical files without rewriting them.
>
> Spark offers mergeSchema for both sources, and both merge settings are disabled by default because collecting/reconciling metadata adds overhead. Merging is a read-time operation, not an automatic migration or a way to resolve arbitrary type conflicts.
>
> Renames, required fields, nested changes, and incompatible types need explicit handling. For managed production tables, I use the table format's supported evolution workflow, such as Iceberg's field-ID-based schema management, and test old/new readers and data together.

**Key takeaway:** Compatible file-schema evolution is possible, but safe field identity, writer coordination, and table-level governance require more than enabling schema merging.
