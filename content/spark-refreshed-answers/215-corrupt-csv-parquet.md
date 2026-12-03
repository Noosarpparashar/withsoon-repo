# How does Spark handle corrupt CSV or Parquet files?

Spark distinguishes **malformed CSV records** from **file-read failures**. CSV parsing modes control records the parser identifies as malformed. Parquet corruption is handled at the binary file-reading level, without a general CSV-style corrupt-record column.

## 1. Handling malformed CSV records

| Parsing mode | Behavior |
| --- | --- |
| PERMISSIVE | Default. Attempts to retain parsed values, sets malformed fields to NULL, and can capture the original malformed record in a configured string column |
| DROPMALFORMED | Drops records the CSV parser identifies as malformed; unsupported by CSV built-in functions such as from_csv |
| FAILFAST | Raises an exception when parsing encounters a malformed record |

Use an explicit schema and include the configured corrupt-record column to retain the malformed text:

```python
from pyspark.sql import functions as F

schema = "id INT, name STRING, age INT, _corrupt_record STRING"

parsed = (
    spark.read
    .option("header", "true")
    .option("mode", "PERMISSIVE")
    .option("columnNameOfCorruptRecord", "_corrupt_record")
    .schema(schema)
    .csv("/data/customers_csv/")
    .cache()
)
```

For this input:

```text
id,name,age
1,Rahul,25
2,Amit,abc
3,Neha,30
```

An illustrative full-column parse produces:

| id | name | age | _corrupt_record |
| --- | --- | --- | --- |
| 1 | Rahul | 25 | NULL |
| 2 | Amit | NULL | 2,Amit,abc |
| 3 | Neha | 30 | NULL |

The second record has a value that cannot be parsed as INT. PERMISSIVE can retain its other fields and the raw malformed record; it does not repair the age.

Materialize the full cached parse before deriving accepted and quarantine branches:

```python
parsed.count()  # Materializes this cached parse, including its columns

accepted = parsed.filter(F.col("_corrupt_record").isNull())
quarantine = parsed.filter(F.col("_corrupt_record").isNotNull())

# Write/consume both branches, reconcile counts, then release the cache.
# parsed.unpersist()  # Only after the dependent actions finish
```

Spark restricts queries that read only the corrupt-record column directly from raw CSV/JSON files; caching or saving the parsed result first avoids relying on that raw-source query pattern.

### Column pruning and version-specific behavior

CSV parsing normally considers only required columns. A projection can therefore miss errors in unused fields, and a bare uncached count() is not a full data-quality validation. For a governed validation pass, deliberately parse all required fields; consider disabling spark.sql.csv.parser.columnPruning.enabled for that pass and restoring the prior setting afterward.

Field-count behavior must be checked against the deployed runtime:

- **Spark 3.5.7 documentation:** A record with fewer or more tokens than the schema is not considered corrupt for that reason alone. Missing fields become NULL and extra tokens are discarded.
- **Current documentation, labeled Spark 4.3.0:** A differing token count is described as corrupt and handled by the selected mode, while parsing proceeds as far as possible.

This documentation difference alone does not establish the exact release boundary or behavior of every vendor build. Test short/long records, invalid types, quoting, and multiline fields on the deployed version. Configure multiLine appropriately when quoted values legitimately span lines.

## 2. Handling corrupt Parquet files

Parquet failures can involve truncated files, damaged footers, invalid metadata, or unreadable pages. There is no general PERMISSIVE/DROPMALFORMED mode or _corrupt_record column for arbitrary damaged Parquet bytes.

Detected corruption normally causes a read to fail. To allow supported corrupt-file failures to be skipped for a particular read:

```python
readable = (
    spark.read
    .option("ignoreCorruptFiles", "true")
    .parquet("/data/customers_parquet/")
)
```

The session-wide alternative affects subsequent applicable file reads:

```python
spark.conf.set("spark.sql.files.ignoreCorruptFiles", "true")
```

Prefer the per-read option when only one ingestion should tolerate omissions. **Skipping does not repair the file or guarantee an atomic whole-file exclusion.** Content successfully read before corruption is encountered may still be returned, so the result can be incomplete.

This option is not a catch-all for every failure. Permissions, missing-file conditions, schema incompatibilities, or an inability to determine a usable schema can still require separate handling. A fully unreadable dataset may fail schema inference even when skipping is enabled.

## 3. Different failure paths

[spark-reference:csv-parquet-corruption-paths]

| Feature | CSV | Parquet |
| --- | --- | --- |
| Storage format | Text records interpreted by a CSV parser | Structured binary columnar file |
| Typical recoverable classification | Malformed record under configured parser rules | Supported file/range read failure |
| Record parsing modes | PERMISSIVE, DROPMALFORMED, FAILFAST | No CSV-style parsing modes |
| Default response | PERMISSIVE for malformed records; file failures are separate | Fail on detected corruption unless supported skipping is enabled |
| Capture malformed raw record | Configured string corrupt-record column | No general equivalent |
| ignoreCorruptFiles | Generic file-read option, separate from malformed-record modes | Generic option for supported corrupt-file read failures |
| Omission risk | Dropped, altered, or uncaptured records; file failures can omit more | Partial content, splits, or entire files can be missing |

The generic file option also applies to CSV file reads, but enabling it does not replace the CSV parser's mode or quarantine logic. Likewise, ignoreMissingFiles is a different option with different semantics.

## 4. Production handling

- Define the input schema, delimiter, quoting, encoding, and multiline contract explicitly.
- Keep malformed CSV text with source/run identifiers in a quarantine destination; distinguish parser acceptance from business-rule validity.
- Track expected source files, skipped-file warnings, accepted/quarantined counts, and source-to-target reconciliation. Files or splits that fail before producing rows cannot be accounted for using returned-row filenames alone.
- Recover damaged binary files from a valid source or backup, then reprocess with controlled deduplication or replacement semantics.
- Use skipping only when the pipeline's completeness policy permits it. Escalate or block publication when omitted data violates that policy.

## 5. Interview-ready answer

> Spark handles malformed CSV records through PERMISSIVE, DROPMALFORMED, or FAILFAST parsing modes. With an explicit string corrupt-record column, I can retain malformed text for quarantine. I also check parser options, column pruning, and version-specific behavior.
>
> Parquet corruption is a file-reading problem, without a general row-level recovery mode. ignoreCorruptFiles can let supported reads continue, but may return incomplete data and does not repair corruption.
>
> In production I reconcile omissions, retain diagnostics, recover the source data, and reprocess rather than treating a successful job status as proof of completeness.

**Key takeaway:** Record parsing, file-read tolerance, and data completeness are separate responsibilities.
