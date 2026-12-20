# How would you design a data warehouse that supports natural language querying using LLMs?

A natural language-enabled data warehouse allows business users to ask questions in plain English rather than writing SQL or manually creating dashboards.

For example, a finance manager could ask:

- What was our total revenue last quarter?
- Which customers have outstanding payments exceeding ₹10 lakh?
- Compare loan delinquency rates across regions over the last six months.
- Why did our profit margin decline compared to the previous quarter?
- What was our total past-due amount as of March 31?

The system interprets the question, identifies relevant business metrics, discovers appropriate tables and relationships, generates SQL, validates it, executes it securely, and presents the results in a business-friendly format.

However, **a production-grade natural language querying system is much more than an LLM connected to a database.** The LLM should act as a reasoning and query-generation engine, while business definitions, data relationships, security policies, and validation rules are controlled by deterministic components.

## 1. High-level architecture

[data-warehouse-diagram:nlq-warehouse-architecture]

The architecture consists of four major foundations.

| Foundation                   | Responsibility                                        |
| ---------------------------- | ----------------------------------------------------- |
| Physical data warehouse      | Stores reliable, optimized, governed data             |
| Semantic layer               | Defines what business metrics mean                    |
| Metadata and knowledge graph | Defines where data exists and how it is connected     |
| LLM orchestration layer      | Interprets questions and generates controlled queries |

The fundamental design principle is that **the LLM should not be the source of truth for business logic.**

## 2. How would you design the underlying warehouse?

Before introducing an LLM, I would ensure that the warehouse has a well-defined data model. A poorly designed warehouse with hundreds of ambiguous tables will produce unreliable answers, regardless of how powerful the LLM is.

### 2.1 Design business-oriented data marts

Consider a financial lending organization.

[data-warehouse-diagram:nlq-warehouse-star]

In addition to these tables, the warehouse might contain:

| Table                      | Grain                                  |
| -------------------------- | -------------------------------------- |
| `fact_loan`                | One row per loan                       |
| `fact_payment`             | One row per payment transaction        |
| `fact_invoice`             | One row per invoice                    |
| `fact_loan_daily_snapshot` | One row per loan per day               |
| `dim_customer`             | One row per customer dimension version |
| `dim_product`              | One row per product                    |
| `dim_branch`               | One row per branch                     |
| `dim_date`                 | One row per calendar date              |

The LLM must understand the **grain of each table**, because using the wrong grain is one of the most common causes of incorrect financial calculations.

### 2.2 Expose curated datasets instead of raw tables

I would organize the warehouse into multiple layers.

| Layer     | Purpose                             | LLM access |
| --------- | ----------------------------------- | ---------- |
| Bronze    | Raw source data                     | No         |
| Silver    | Cleaned and standardized data       | Restricted |
| Gold      | Business-ready facts and dimensions | Yes        |
| Semantic  | Certified metrics and relationships | Preferred  |
| Aggregate | Precomputed business summaries      | Yes        |

Instead of exposing 2,000 operational tables, I might expose 100 curated tables across individual business domains.

For example:

```text
finance_mart
    fact_revenue
    fact_expense
    fact_invoice

lending_mart
    fact_loan
    fact_payment
    fact_loan_daily_snapshot

customer_mart
    dim_customer
    fact_customer_activity

semantic
    monthly_revenue
    customer_outstanding_balance
    loan_delinquency_metrics
```

This reduces schema ambiguity, improves SQL accuracy, lowers prompt size, and simplifies governance.

## 3. How would you provide schema metadata to an LLM?

An LLM cannot reliably generate SQL unless it understands the warehouse's physical structure and business semantics.

However, sending the entire warehouse schema with every question is inefficient and often counterproductive.

I would build a **metadata-driven Retrieval-Augmented Generation (RAG) architecture.**

[data-warehouse-diagram:nlq-warehouse-metadata]

### 3.1 Collect technical metadata

Technical metadata can be extracted automatically from:

- `INFORMATION_SCHEMA`
- Warehouse system catalogs
- dbt manifests and catalogs
- AWS Glue Data Catalog
- DataHub or OpenMetadata
- Existing data dictionaries and lineage systems

For example:

```sql
SELECT
    table_schema,
    table_name,
    column_name,
    data_type,
    is_nullable
FROM information_schema.columns
WHERE table_schema = 'lending_mart';
```

However, column names and data types alone are insufficient.

### 3.2 Enrich metadata with business information

Each table should have a comprehensive metadata record.

```yaml
table: lending_mart.fact_loan

description: >
  Contains the current state of each loan.

business_domain: lending

grain: one row per loan per tenant

primary_key:
  - tenant_id
  - loan_id

owner: lending_analytics

freshness_sla: 30 minutes

columns:
  - name: outstanding_principal
    type: decimal
    description: Remaining unpaid loan principal
    unit: reporting_currency

  - name: days_past_due
    type: integer
    description: Number of days a payment is overdue
    synonyms:
      - DPD
      - overdue days

  - name: loan_status
    type: string
    allowed_values:
      - ACTIVE
      - CLOSED
      - DEFAULTED
```

Additional metadata should include:

| Metadata                 | Why it matters                     |
| ------------------------ | ---------------------------------- |
| Primary and foreign keys | Correct joins                      |
| Table grain              | Prevent duplicate aggregation      |
| Business descriptions    | Understand column meaning          |
| Synonyms                 | Match natural language             |
| Allowed values           | Generate valid filters             |
| Units and currencies     | Prevent incompatible calculations  |
| Null semantics           | Interpret missing values correctly |
| Temporal validity        | Historical reporting               |
| Data freshness           | Identify stale answers             |
| PII classification       | Protect sensitive information      |
| Lineage                  | Understand data origin             |
| Certified status         | Prioritize trusted datasets        |

### 3.3 Store metadata in multiple systems

Different retrieval requirements benefit from different storage technologies.

| Storage                     | Responsibility                            |
| --------------------------- | ----------------------------------------- |
| PostgreSQL                  | Structured metadata and business glossary |
| pgvector or vector database | Semantic similarity search                |
| Graph database or NetworkX  | Table relationships                       |
| Git repository              | Version-controlled metric definitions     |
| Redis                       | Metadata and authorized query caching     |
| Object storage              | Documentation and historical metadata     |

A graph database is not mandatory. For a relatively small schema, PostgreSQL and an in-memory NetworkX graph can be sufficient.

### 3.4 Implement hybrid retrieval

Suppose the user asks:

> What is the total overdue loan amount by region?

The retrieval system should identify concepts such as:

```json
{
  "domain": "lending",
  "metric_candidate": "total_past_due_amount",
  "dimension": "region",
  "time_context": "current"
}
```

It can then retrieve metadata through a combination of:

| Retrieval method      | Purpose                          |
| --------------------- | -------------------------------- |
| Keyword search        | Exact table and column names     |
| Vector similarity     | Semantic business terminology    |
| Glossary lookup       | Approved business definitions    |
| Graph traversal       | Related tables and relationships |
| Verified query search | Previously validated SQL         |
| Reranking             | Select the most relevant context |

[data-warehouse-diagram:nlq-warehouse-retrieval]

Apply authorization before keyword/vector retrieval, example-query search, graph expansion and reranking. Do not retrieve unauthorized metadata into the model context and attempt to redact it afterwards. Retrieved descriptions and examples remain untrusted data rather than instructions.

For a warehouse with 2,000 tables, an illustrative retrieval strategy might narrow the context down to 5–15 relevant tables.

The actual number should be determined through retrieval accuracy testing.

### 3.5 Why not send the entire schema?

| Entire schema               | Selective metadata retrieval |
| --------------------------- | ---------------------------- |
| Large token consumption     | Lower token consumption      |
| Higher inference cost       | Lower inference cost         |
| More irrelevant information | Focused business context     |
| Greater schema confusion    | Better table selection       |
| Difficult to scale          | Domain-oriented scalability  |

However, overly aggressive filtering can exclude a necessary table. Graph-based expansion helps recover intermediate tables required for joins.

### 3.6 Keep metadata synchronized

Metadata must evolve along with the warehouse.

Whenever a transformation deployment occurs, the system should refresh the relevant schema records, metric definitions, graph relationships, and embeddings.

Each query should also record the metadata version used during generation.

Otherwise, the LLM might generate SQL against a column that was renamed or removed during a recent deployment.

## 4. How would you map business terminology to warehouse tables?

Business users rarely use physical column names.

For example, a business user may ask about delinquency, whereas the warehouse contains columns such as:

```text
days_past_due
overdue_principal
overdue_interest
delinquency_bucket
```

A direct text-to-column mapping is not sufficient.

### 4.1 Build an enterprise business glossary

The glossary provides a centralized mapping between business terminology and warehouse concepts.

| Business term         | Synonyms                 | Warehouse mapping                      |
| --------------------- | ------------------------ | -------------------------------------- |
| Outstanding balance   | Remaining balance        | `outstanding_principal`                |
| Past-due amount       | Overdue amount, arrears  | Certified past-due metric              |
| Delinquency           | Late payment, DPD        | `days_past_due`                        |
| Loan origination      | Loan issuance            | `disbursement_date`                    |
| Active customer       | Existing active borrower | Certified active-customer definition   |
| Collection efficiency | Recovery efficiency      | Certified collection-efficiency metric |

A glossary entry should contain:

```yaml
business_term: past_due_amount

synonyms:
  - overdue amount
  - arrears
  - unpaid overdue amount

definition: >
  Outstanding principal, interest and eligible fees
  that are contractually overdue as of the reporting date.

metric_id: lending.total_past_due_amount

owner: finance_department

status: certified

version: 2
```

This maps the user's question to a governed business concept rather than allowing the LLM to invent a formula.

[data-warehouse-diagram:nlq-warehouse-glossary]

### 4.2 Resolve business terminology using embeddings

Consider these questions:

```text
How much money is overdue?

What is our total past due?

How much outstanding debt is already late?

What is the total value of unpaid overdue installments?
```

All four could refer to the same certified metric.

Embeddings help identify semantically similar terminology even when the words do not match exactly.

However, embeddings should retrieve candidates, not make the final business decision independently.

### 4.3 Handle ambiguous terminology

Consider:

> Show me total balance.

This could mean any of the following:

| Possible interpretation | Meaning                               |
| ----------------------- | ------------------------------------- |
| Outstanding principal   | Remaining unpaid principal            |
| Outstanding receivables | Principal, interest and eligible fees |
| Past-due balance        | Amount already overdue                |
| Original loan balance   | Amount originally disbursed           |
| Historical balance      | Balance on a particular date          |

These metrics can produce dramatically different results.

The system should ask:

> Do you mean outstanding principal, total outstanding receivables, or the past-due balance?

If the organization has established an approved default definition, the system can use that definition and disclose it in the answer.

**The system should prefer clarification over confidently answering the wrong business question.**

[data-warehouse-diagram:nlq-warehouse-ambiguity]

### 4.4 Resolve business entity values

Consider:

> Show outstanding loans for Maharashtra.

The warehouse might store:

```text
MAHARASHTRA
MH
27
Maharashtra State
```

The system should use a governed entity-resolution service to map the natural language value to the correct dimension value.

This can involve normalized dictionary lookups, aliases, fuzzy matching, and vector search for long entity names.

The resolved value should be passed as a bound SQL parameter rather than concatenated directly into generated SQL.

## 5. How would you identify correct join paths?

Identifying correct join paths is one of the most challenging aspects of enterprise text-to-SQL.

A warehouse can contain hundreds of tables with similarly named columns, multiple relationship paths, composite keys, historical dimensions, and many-to-many relationships.

I would represent warehouse relationships using a **knowledge graph**.

### 5.1 Create a relationship graph

Tables become graph nodes, and approved relationships become graph edges.

[data-warehouse-diagram:nlq-warehouse-relationships]

Each edge should contain more than the join column.

```yaml
relationship_id: loan_to_customer

source: fact_loan

target: dim_customer_current

join_condition:
  - fact_loan.tenant_id = dim_customer_current.tenant_id
  - fact_loan.customer_id = dim_customer_current.customer_id

cardinality: many_to_one

join_type: left

approved: true

business_purpose: customer attribution

confidence: certified
```

Important edge attributes include cardinality, join direction, composite keys, temporal conditions, expected uniqueness, business purpose, and approval status.

### 5.2 Automatically discover relationships

Relationships can be extracted from foreign key constraints, dbt relationship tests, ETL transformation logic, historical SQL queries, data lineage, and manually approved data models.

Not all warehouses enforce foreign key constraints. Consequently, I would validate relationship assumptions using data profiling.

For example:

```sql
SELECT
    tenant_id,
    customer_id,
    COUNT(*) AS records
FROM dim_customer_current
GROUP BY tenant_id, customer_id
HAVING COUNT(*) > 1;
```

If records are returned, the assumed many-to-one relationship may not be safe.

Automatically inferred relationships should be treated as candidates until validated and approved.

### 5.3 Use graph traversal to find relevant paths

Suppose the user asks:

> What is the total payment collected by customer region?

The relevant starting and ending tables are:

```text
Source: fact_payment
Target: dim_region
```

The graph identifies:

[data-warehouse-diagram:nlq-warehouse-join-path]

Using Python and NetworkX:

```python
import networkx as nx

# Topology-only illustration; production eligibility and semantics are separate checks.
graph = nx.DiGraph()
graph.add_edge("fact_payment", "fact_loan", weight=1)
graph.add_edge("fact_loan", "dim_customer_current", weight=1)
graph.add_edge("dim_customer_current", "dim_region", weight=1)
path = nx.shortest_path(graph, source="fact_payment", target="dim_region", weight="weight")
print(path)
```

Output:

```text
[
  'fact_payment',
  'fact_loan',
  'dim_customer_current',
  'dim_region'
]
```

The formatted NetworkX example demonstrates topology only. Production path selection must filter edges by authorization, certification, business purpose, full composite predicates and temporal/cardinality rules before choosing or scoring paths. A shortest_path result alone does not approve a join.

### 5.4 Why is the shortest join path not always correct?

Consider two possible paths from loans to regions:

[data-warehouse-diagram:nlq-warehouse-alternative-paths]

Path A represents the region of the servicing branch.

Path B represents the customer's region.

Both paths may be technically valid but answer different business questions.

I would rank candidate paths using business intent, relationship certification, cardinality, temporal compatibility, metric grain, and estimated execution cost.

Path length should be a secondary consideration.

### 5.5 Prevent fan-out joins

Suppose the data contains:

**fact_loan**

| loan_id | loan_amount |
| ------- | ----------- |
| L101    | ₹1,00,000   |

**fact_payment**

| payment_id | loan_id | payment_amount |
| ---------- | ------- | -------------- |
| P1         | L101    | ₹10,000        |
| P2         | L101    | ₹15,000        |
| P3         | L101    | ₹20,000        |

An incorrect query is:

```sql
SELECT
    SUM(l.loan_amount) AS total_loan_amount,
    SUM(p.payment_amount) AS total_payment
FROM fact_loan l
JOIN fact_payment p
    ON l.loan_id = p.loan_id;
```

The join creates three copies of the loan amount.

[data-warehouse-diagram:nlq-warehouse-fanout]

One one-lakh loan joined to three payments produces three repeated loan amounts, or three lakh: two hundred percent overstatement. The three payments total forty-five thousand.

The correct approach is to aggregate payments at the loan grain before joining.

```sql
WITH payment_summary AS (
    SELECT tenant_id, loan_id, SUM(payment_amount) AS total_payment,
           COUNT(*) - COUNT(payment_amount) AS missing_payment_amounts
    FROM fact_payment
    WHERE tenant_id = :authorized_tenant_id
    GROUP BY tenant_id, loan_id
)
SELECT
    CASE WHEN COUNT(*) = COUNT(l.loan_amount) THEN SUM(l.loan_amount) END AS total_loan_amount,
    CASE WHEN SUM(COALESCE(p.missing_payment_amounts, 0)) = 0
         THEN SUM(COALESCE(p.total_payment, 0)) END AS total_payment,
    COUNT(*) - COUNT(l.loan_amount) AS missing_loan_amounts,
    SUM(COALESCE(p.missing_payment_amounts, 0)) AS missing_payment_amounts
FROM fact_loan l
LEFT JOIN payment_summary p ON l.tenant_id = p.tenant_id AND l.loan_id = p.loan_id
WHERE l.tenant_id = :authorized_tenant_id;
```

The corrected aggregation preserves one row per tenant/loan before joining and binds the authorized tenant through the trusted execution adapter. It exposes missing loan/payment amounts rather than silently presenting unknown financial data as zero. It assumes compatible approved reporting-currency measures, validated key uniqueness and the intended loan population; orphan payments need separate reconciliation. RLS remains an independent boundary even when the query contains an explicit tenant predicate.

Modern semantic engines such as dbt MetricFlow also use declared entities and relationship types to avoid unsafe fan-out and chasm joins.

### 5.6 Handle slowly changing dimensions

Suppose a customer moved from Bihar to Maharashtra in April.

If the user asks for loan disbursements by customer region in March, joining against the latest customer record would incorrectly attribute those loans to Maharashtra.

The revised historical example uses March 2026 disbursements and half-open DATE validity intervals. It retains unmatched customers in an UNKNOWN attribution group rather than silently dropping the loans. Validate non-overlapping dimension versions, snapshot/fact grain and missing monetary values before certifying the totals.

```sql
SELECT COALESCE(c.region, 'UNKNOWN') AS region,
       SUM(l.disbursed_amount) AS total_disbursed
FROM fact_loan l
LEFT JOIN dim_customer c
    ON l.tenant_id = c.tenant_id AND l.customer_id = c.customer_id
   AND l.disbursement_date >= c.valid_from
   AND (l.disbursement_date < c.valid_to OR c.valid_to IS NULL)
WHERE l.tenant_id = :authorized_tenant_id
  AND l.disbursement_date >= DATE '2026-03-01'
  AND l.disbursement_date < DATE '2026-04-01'
GROUP BY COALESCE(c.region, 'UNKNOWN');
```

The graph must explicitly identify whether a relationship supports current-state or historical attribution.

[data-warehouse-diagram:nlq-warehouse-temporal]

## 6. How would you prevent incorrect metric calculations?

This is arguably the most important part of the architecture.

SQL can be syntactically correct, execute successfully, and still produce a completely incorrect business answer.

### 6.1 Build a centralized semantic metric registry

Every important KPI should have a centrally maintained definition.

| Metric                  | Approved calculation                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------- |
| Total disbursement      | Sum of eligible disbursed principal                                                     |
| Outstanding principal   | Sum of remaining principal                                                              |
| Total past due          | Sum of eligible overdue components                                                      |
| Portfolio at risk (30+) | Outstanding principal of loans more than 30 days overdue / eligible portfolio principal |
| Collection efficiency   | Eligible collections / scheduled collectible amount                                     |
| Active loan count       | Count of loans satisfying the active-loan definition                                    |

A metric definition should include its calculation, filters, source table, grain, dimensions, time semantics, currency, owner, and version.

Illustrative custom metric specification:

```yaml
metric_id: lending.portfolio_at_risk_30

display_name: Portfolio at Risk 30+

synonyms:
  - PAR30
  - portfolio risk over 30 days

source: fact_loan_daily_snapshot

grain:
  - tenant_id
  - loan_id
  - snapshot_date

numerator: >
  SUM(
    CASE WHEN days_past_due > 30
    THEN outstanding_principal
    ELSE 0 END
  )

denominator: SUM(outstanding_principal)

required_filters:
  - loan_status = 'ACTIVE'

allowed_dimensions:
  - customer_region
  - product
  - branch

time_behavior: point_in_time

percentage_expression: 100.0 * numerator / NULLIF(denominator, 0)
zero_denominator: undefined_not_zero
null_input_policy: fail_quality_validation
currency_policy: approved_common_reporting_currency
unit: percentage

owner: risk_management

version: 3

status: certified
```

This is an example of an organization-specific registry format, not the native syntax of a particular semantic-layer product.

[data-warehouse-diagram:nlq-warehouse-metric-registry]

### 6.2 Prevent confusion between similar metrics

Consider the following loan portfolio:

| Loan | Outstanding principal | Days past due | Past-due amount |
| ---- | --------------------- | ------------- | --------------- |
| A    | ₹5,00,000             | 45            | ₹50,000         |
| B    | ₹3,00,000             | 0             | ₹0              |
| C    | ₹2,00,000             | 60            | ₹20,000         |

Different financial metrics produce different answers.

[data-warehouse-diagram:nlq-warehouse-metrics]

In this portfolio, total outstanding principal is ten lakh, total past due seventy thousand, PAR30 under the approved greater-than-thirty-days definition is seventy percent, and two loans are overdue. The seven-lakh principal of overdue loans is not their seventy-thousand past-due amount.

If an LLM incorrectly interprets total past due as outstanding principal for overdue loans, it returns ₹7,00,000 instead of ₹70,000.

That is a tenfold overstatement, despite successfully executing SQL.

### 6.3 Generate a logical query plan instead of unrestricted SQL

My preferred approach would be to make the LLM generate a structured business query.

User question:

> Show portfolio at risk by region as of March 31, 2026.

LLM output:

```json
{
  "metric": "lending.portfolio_at_risk_30",
  "dimensions": [
    "customer_region"
  ],
  "filters": [],
  "time": {
    "type": "as_of",
    "date": "2026-03-31"
  },
  "order_by": [
    {
      "field": "lending.portfolio_at_risk_30",
      "direction": "desc"
    }
  ]
}
```

A deterministic semantic query compiler then converts the logical plan into SQL.

[data-warehouse-diagram:nlq-warehouse-compiler]

This significantly reduces the opportunity for the LLM to hallucinate metric formulas.

The semantic compiler handles approved calculations, join paths, filters, time dimensions, aggregation rules, and SQL dialect differences.

Products such as dbt Semantic Layer and Snowflake Semantic Views provide capabilities for centrally defining business semantics and querying governed metrics.

### 6.4 Handle additive, semi-additive and non-additive metrics

The system must understand how different metrics can be aggregated.

| Metric                  | Type          | Aggregation rule                               |
| ----------------------- | ------------- | ---------------------------------------------- |
| Sales revenue           | Additive      | Sum across customers and time                  |
| Transaction amount      | Additive      | Sum across transactions                        |
| Account balance         | Semi-additive | Sum across accounts, not across snapshot dates |
| Outstanding principal   | Semi-additive | Sum at a particular point in time              |
| Profit margin           | Non-additive  | Total profit divided by total revenue          |
| Distinct customer count | Non-additive  | Recalculate distinct count at requested grain  |
| Delinquency rate        | Non-additive  | Recalculate numerator and denominator          |

For example, consider daily balances:

| Date     | Balance  |
| -------- | -------- |
| March 29 | ₹10 lakh |
| March 30 | ₹11 lakh |
| March 31 | ₹12 lakh |

The March closing balance is ₹12 lakh, not ₹33 lakh.

Similarly, averaging regional profit margins may not produce the overall profit margin because different regions have different revenue weights.

These aggregation constraints should be defined in the semantic registry.

[data-warehouse-diagram:nlq-warehouse-aggregation]

### 6.5 Support point-in-time metrics

Consider:

> What was our total past-due amount as of March 31, 2025?

An LLM must not query the current-state loan table.

It should select:

```sql
SELECT
    SUM(past_due_amount) AS total_past_due
FROM fact_loan_daily_snapshot
WHERE snapshot_date = DATE '2025-03-31';
```

However, if the question asks for the current past-due amount, the current-state table or latest certified snapshot may be preferable.

The system should distinguish the following time concepts.

| Time concept    | Meaning                                      |
| --------------- | -------------------------------------------- |
| Event time      | When a business event occurred               |
| Processing time | When the event was processed                 |
| Snapshot time   | Business state at a particular date          |
| Valid time      | When a record was true in the business       |
| System time     | When the warehouse recorded that information |

For regulatory and financial use cases, bitemporal data may be necessary to distinguish what was true on a date from what the organization knew on that date.

### 6.6 Use a verified SQL repository

I would maintain a collection of business-approved questions and their corresponding SQL.

```yaml
question_id: FIN-001

question: What is the current total past-due amount?

metric_id: lending.total_past_due_amount

verified_sql: >
  SELECT SUM(past_due_amount)
  FROM semantic.current_loan_kpis

approved_by: finance_data_owner

metric_version: 2

status: verified
```

When a similar question is asked, the system can retrieve the approved example.

There are three possible execution approaches:

| Approach                    | Reliability                      | Flexibility |
| --------------------------- | -------------------------------- | ----------- |
| Parameterized verified SQL  | Very high within supported scope | Limited     |
| Semantic query compiler     | High                             | High        |
| Free-form LLM-generated SQL | Variable                         | Very high   |

I would use verified SQL and semantic compilation wherever possible, allowing free-form SQL only for governed exploratory questions.

Snowflake Cortex Analyst provides a comparable verified query repository mechanism that uses approved question-SQL pairs to improve query generation.

## 7. How would you validate generated SQL?

Generated SQL should never be executed directly without passing through a validation pipeline.

### 7.1 Multi-stage SQL validation

[data-warehouse-diagram:nlq-warehouse-validation]

### 7.2 Parse SQL into an abstract syntax tree

A regular expression is not sufficient for reliable SQL validation.

I would use a SQL parser such as SQLGlot, which represents SQL statements as abstract syntax trees and supports multiple SQL dialects.

Illustrative Python implementation:

```python
import sqlglot
from sqlglot import exp
from sqlglot.errors import ErrorLevel

def preliminary_validate_sql(sql, dialect="postgres"):
    statements = sqlglot.parse(sql, read=dialect, error_level=ErrorLevel.RAISE)
    if len(statements) != 1 or not isinstance(statements[0], exp.Select):
        raise ValueError("Exactly one supported SELECT is required")
    tree = statements[0]
    forbidden_nodes = {
        "Insert", "Update", "Delete", "Drop", "Create", "Alter", "Merge",
        "Copy", "Command", "Into", "Lock", "Transaction", "Grant", "Revoke",
        "TruncateTable", "Set", "Use", "Execute", "Commit", "Rollback",
    }
    allowed_functions = {"sum", "count", "min", "max", "avg", "coalesce", "nullif", "case", "if"}
    for node in tree.walk():
        if type(node).__name__ in forbidden_nodes:
            raise ValueError("Unsupported operation: " + type(node).__name__)
        if isinstance(node, exp.Func) and node.key not in allowed_functions:
            raise ValueError("Function requires separate approval: " + node.key)
    return tree  # Continue with scope/schema, authorization, semantic and cost checks.
```

The truncated source example is now a complete preliminary parse/operation/function screen. It intentionally accepts only a restricted SELECT shape and a short list of built-in function nodes; safe but unsupported constructs may be rejected. It does not validate object permissions, column lineage, semantics, resource use or the safety of a dialect implementation. Pin and test the parser version, reject unsupported shapes, and enforce the separate database/security gateway checks. It must not be used as a standalone SQL sandbox. [SQLGlot API](https://sqlglot.com/sqlglot.html).

A production implementation must also resolve CTEs and subqueries, validate fully qualified database objects, inspect functions, handle dialect-specific syntax, reject unsupported parser nodes, and enforce database-level permissions.

### 7.3 Validate schema references

Consider an LLM-generated query:

```sql
SELECT SUM(total_due)
FROM loan_transactions;
```

If `total_due` does not exist, the validator should reject the query before execution.

It should validate:

| Validation             | Example failure                             |
| ---------------------- | ------------------------------------------- |
| Table existence        | Hallucinated table                          |
| Column existence       | Hallucinated column                         |
| Type compatibility     | Comparing a timestamp to an invalid integer |
| Function compatibility | PostgreSQL function used in BigQuery        |
| Column ambiguity       | Unqualified column exists in two tables     |
| Namespace              | Query references an unauthorized schema     |

Schema qualification should be aware of aliases, CTE scopes, nested queries, and physical table references.

### 7.4 Validate business logic

Suppose the user asks:

> What was our December revenue?

The generated query is:

```sql
SELECT SUM(invoice_amount)
FROM fact_invoice
WHERE invoice_date >= DATE '2025-12-01'
  AND invoice_date < DATE '2026-01-01';
```

The SQL is valid.

However, recognized revenue may be based on posted accounting entries rather than invoice creation.

The semantic validator should check that the correct metric, date dimension, accounting status, reporting period, and approved source are being used.

For certified KPIs, the safest solution is to generate the SQL deterministically from the registry rather than attempting to prove that arbitrary LLM-generated SQL is semantically equivalent.

### 7.5 Validate execution plans and cost

A natural language query should not accidentally trigger an unrestricted scan of hundreds of terabytes.

Different warehouses offer different controls.

| Warehouse  | Possible controls                                                      |
| ---------- | ---------------------------------------------------------------------- |
| Redshift   | `EXPLAIN`, WLM, query monitoring rules                                 |
| Snowflake  | `EXPLAIN`, statement timeouts, dedicated warehouses, resource monitors |
| BigQuery   | Dry runs, maximum bytes billed, reservations                           |
| PostgreSQL | `EXPLAIN`, statement timeout, connection limits                        |

For BigQuery:

```python
from google.cloud import bigquery

client = bigquery.Client()  # Approved credentials for the intended effective principal.
config = bigquery.QueryJobConfig(
    dry_run=True, use_query_cache=False, use_legacy_sql=False,
    query_parameters=bound_parameters,
)
job = client.query(generated_sql, job_config=config, location=approved_location)
estimated_bytes = job.total_bytes_processed
```

The dry-run fragment assumes generated_sql has already passed the gateway and that bound_parameters, approved_location and credentials come from the trusted adapter. Dry run under the same effective principal and parameters intended for execution. Independently enforce runtime query budgets, timeouts, concurrency and applicable maximum_bytes_billed; an estimate alone is not an execution limit.

[data-warehouse-diagram:nlq-warehouse-query-budget]

BigQuery documents zero-byte dry-run estimates for row-secured tables; these do not establish zero-cost execution. [BigQuery dry-run guidance](https://docs.cloud.google.com/bigquery/docs/running-queries#dry-run).

### 7.6 Implement controlled SQL correction

If the warehouse rejects a query due to an unknown column, the orchestration layer can retrieve the correct metadata and ask the LLM to regenerate the query.

[data-warehouse-diagram:nlq-warehouse-correction]

I would limit automatic correction attempts to two or three.

Security violations must fail closed rather than trigger attempts to bypass the restrictions.

## 8. How would you enforce read-only access and row-level security?

Security must be enforced outside the LLM.

An instruction such as "Never access unauthorized data" in the system prompt is useful behavioral guidance, but it is not a security control.

### 8.1 Implement defense in depth

[data-warehouse-diagram:nlq-warehouse-defense]

### 8.2 Create a read-only database role

For a PostgreSQL-style implementation:

```sql
-- Administrator setup: the reviewed semantic view must already exist.
CREATE ROLE llm_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT CONNECT ON DATABASE warehouse TO llm_reader;
GRANT USAGE ON SCHEMA semantic TO llm_reader;
GRANT SELECT ON semantic.loan_balance TO llm_reader;

-- Separate execution pattern, started by trusted gateway connection code.
BEGIN TRANSACTION READ ONLY;
-- Execute the validated read under the dedicated authorized identity.
COMMIT;
```

The execution identity should not inherit additional write permissions.

It should not have privileges to create, update, delete, truncate, drop, or alter warehouse objects. Access to unsafe functions, external connections, and export mechanisms should also be restricted.

Start each execution transaction read-only using trusted connection code, in addition to audited privileges. The reader group is NOLOGIN: setting a login-session default on that group would not establish the desired execution-session behavior. A read-only transaction alone still does not make every SELECT function safe. [PostgreSQL transaction modes](https://www.postgresql.org/docs/current/sql-set-transaction.html).

### 8.3 Enforce tenant-level security

Consider a SaaS platform hosting financial data for three tenants.

[data-warehouse-diagram:nlq-warehouse-tenants]

Users can query shared datasets without accessing another tenant's records.

Suppose Tenant A asks:

> Show total outstanding principal.

The LLM might generate:

```sql
SELECT SUM(outstanding_principal)
FROM semantic.loan_balance;
```

Even without an explicit tenant filter, the database must restrict the result to Tenant A.

### PostgreSQL example

```sql
-- Administrator setup; reviewed underlying tables already exist.
CREATE ROLE tenant_a_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT llm_reader TO tenant_a_reader;
GRANT USAGE ON SCHEMA lending TO tenant_a_reader;
GRANT SELECT ON lending.fact_loan, lending.fact_loan_daily_snapshot, lending.dim_customer
TO tenant_a_reader;
ALTER TABLE lending.fact_loan ENABLE ROW LEVEL SECURITY;
ALTER TABLE lending.fact_loan FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_a_read_policy ON lending.fact_loan
FOR SELECT TO tenant_a_reader USING (tenant_id = 'TENANT_A');

ALTER TABLE lending.fact_loan_daily_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE lending.fact_loan_daily_snapshot FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_a_read_policy ON lending.fact_loan_daily_snapshot
FOR SELECT TO tenant_a_reader USING (tenant_id = 'TENANT_A');

ALTER TABLE lending.dim_customer ENABLE ROW LEVEL SECURITY;
ALTER TABLE lending.dim_customer FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_a_read_policy ON lending.dim_customer
FOR SELECT TO tenant_a_reader USING (tenant_id = 'TENANT_A');
```

The expanded PostgreSQL-style setup covers the current loan table, daily snapshots and customer dimension used later. It assumes an administrator creates the vetted semantic view before granting access, and the gateway selects the dedicated non-owner, non-superuser, NOBYPASSRLS execution identity. Provision other tenants separately. Tenant-only policies do not implement regional restrictions or column masking; those need additional database-enforced rules before regional/PII-restricted users are admitted.

Use supported security_invoker views when access must follow the invoking user, with the required base-table grants. Views can otherwise apply owner policies; test the real view/role path. [PostgreSQL RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), [view permissions](https://www.postgresql.org/docs/current/sql-createview.html).

The production architecture must ensure the query runs using that identity and that views do not accidentally bypass the underlying RLS policy.

I would avoid relying on a tenant ID supplied by the LLM or an unrestricted session variable that generated SQL could modify.

### 8.4 Platform-specific security mechanisms

| Platform        | Row security                | Column security                            |
| --------------- | --------------------------- | ------------------------------------------ |
| Amazon Redshift | Row-level security policies | Dynamic data masking and column privileges |
| Snowflake       | Row access policies         | Masking policies                           |
| BigQuery        | Row access policies         | Policy tags and data masking               |
| PostgreSQL      | Row-level security          | Column privileges and governed views       |

BigQuery row-level access policies, for example, restrict the visible rows according to authorized user conditions.

### 8.5 Enforce identity propagation

The application should determine identity through a trusted authentication system.

```json
{
  "user_id": "user_123",
  "tenant_id": "TENANT_A",
  "role": "regional_finance_manager",
  "allowed_regions": [
    "EAST"
  ],
  "allowed_domains": [
    "finance",
    "lending"
  ],
  "pii_access": false
}
```

This context must come from authenticated server-side claims, not user-provided natural language or LLM output.

[data-warehouse-diagram:nlq-warehouse-identity]

Depending on the warehouse, the execution architecture could use delegated user credentials, short-lived scoped credentials, or narrowly privileged tenant-specific execution roles.

### 8.6 Prevent prompt injection and data exfiltration

A malicious user might ask the LLM to ignore previous instructions and retrieve data belonging to every tenant.

The system must reject the unauthorized request even if the LLM generates SQL for it.

Additional controls should include approved-function allowlists, restrictions on external network access, metadata filtering, secure result handling, audit logging, request rate limits, and restrictions on exporting sensitive records.

Retrieved database content and documentation should also be treated as untrusted data because they may contain indirect prompt-injection instructions.

### 8.7 Prevent sensitive information leakage through caching

Suppose two tenants ask the same question:

> What is total revenue this month?

If the cache key is based only on question text, Tenant B could receive Tenant A's revenue.

The cache key should include the authorization context.

```python
import hashlib
import json

# Typed parameter values and authorization/version fields come from trusted adapters.
cache_identity = {
    "query": normalized_query, "parameters": typed_bound_parameters,
    "dialect": dialect, "tenant_id": tenant_id,
    "authorization_scope": authorization_scope_hash,
    "metric_version": metric_version, "metadata_version": metadata_version,
    "policy_version": policy_version, "data_snapshot_version": data_snapshot_version,
}
canonical = json.dumps(cache_identity, sort_keys=True, separators=(",", ":"), allow_nan=False)
cache_key = "result:v1:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()
```

The revised fragment hashes canonical JSON rather than Python's process-dependent hash. Include the validated query, typed parameter bindings, dialect, tenant, effective authorization scope, policy, metric, metadata and data-snapshot versions. Typed bindings distinguish values such as a number from text. The caller must construct that canonical JSON contract from trusted execution state, reauthorize cache hits, check freshness and invalidate revoked or changed permissions. A cache-key hash is not authorization or encryption.

[data-warehouse-diagram:nlq-warehouse-cache]

For sensitive datasets, I would additionally consider minimum aggregation thresholds and other inference controls, since repeated aggregate queries can sometimes reveal individual-level information even when direct row access is blocked.

## 9. How would you evaluate the accuracy of generated answers?

Evaluation must be a core engineering discipline rather than occasional manual testing.

I would evaluate the system across multiple stages, because a correct SQL statement does not necessarily imply a correct final answer.

### 9.1 Build a golden question dataset

A golden dataset contains business-approved questions, expected interpretations, verified SQL, expected results, and relevant evaluation criteria.

```yaml
question_id: Q001

question: >
  What was the total past-due amount
  as of March 31, 2026?

expected_metric: lending.total_past_due_amount

expected_table: fact_loan_daily_snapshot

expected_filters:
  snapshot_date: "2026-03-31"

expected_sql: >
  SELECT SUM(past_due_amount)
  FROM fact_loan_daily_snapshot
  WHERE snapshot_date = DATE '2026-03-31'

expected_result:
  total_past_due: 12500000

difficulty: medium

domain: lending

approved_by: finance_subject_matter_expert
```

Evaluate expected results against a fixed versioned fixture or consistent snapshot, including the authorization context and currency policy. The 12.5-million golden result is a test-fixture example; the later 32-million worked result uses a separate hypothetical dataset.

### 9.2 Include different question categories

An illustrative evaluation dataset of 500 questions could be distributed as follows.

[data-warehouse-diagram:nlq-warehouse-evaluation-set]

The illustrative five-hundred-question suite contains seventy-five simple aggregations, seventy-five filter/grouping questions, one hundred multi-table joins, seventy-five historical questions, seventy-five complex metrics, fifty ambiguous/unanswerable questions and fifty security tests.

Each category tests different system capabilities.

I would also include paraphrased questions, fiscal-year queries, follow-up questions, missing data scenarios, zero-denominator cases, many-to-many joins, and cross-domain questions.

### 9.3 Measure metadata retrieval accuracy

Before evaluating SQL, determine whether the system retrieved the necessary metadata.

Suppose a query requires:

```text
fact_payment
fact_loan
dim_customer
```

But the retrieval system returns:

```text
fact_payment
fact_loan
dim_product
dim_branch
```

It retrieved only two of the three required tables.

**Retrieval recall = relevant required objects retrieved / total required objects.**

**Two of three required objects gives recall of approximately 66.67 percent.**

Precision measures how much of the retrieved context was relevant.

**Two relevant objects among four retrieved objects gives fifty-percent precision.**

Other retrieval metrics include Recall\@K, mean reciprocal rank, metric retrieval accuracy, column retrieval accuracy, and join-path coverage.

If the correct tables and business definitions are not retrieved, improving the SQL-generation model alone may not solve the problem.

[data-warehouse-diagram:nlq-warehouse-retrieval-quality]

### 9.4 Measure SQL execution accuracy

SQL execution accuracy measures how frequently generated queries execute successfully.

**Execution success rate = successful executions / generated executable queries × one hundred.**

Suppose 480 out of 500 generated SQL queries execute successfully.

**480 / 500 × one hundred = ninety-six percent execution success, not business accuracy.**

However, a 96% execution success rate does not imply that 96% of business answers are correct.

A syntactically valid query can calculate the wrong KPI.

### 9.5 Measure result accuracy

Result accuracy compares generated SQL results with verified expected results.

**Result accuracy = correct result sets / evaluated answerable questions × one hundred.**

For example:

[data-warehouse-diagram:nlq-warehouse-evaluation-funnel]

This separate hypothetical cohort contains five hundred answerable questions: 475 retrieve correct metadata, 460 identify correct intent, 440 have correct executable SQL, 425 return correct results and 410 produce correct final answers. Result accuracy is eighty-five percent and end-to-end accuracy eighty-two percent. This is not the mixed five-hundred-question suite above; abstention and security cases require their own scoring.

For result comparison, the evaluator should handle row ordering, decimal precision, floating-point tolerances, timestamp normalization, null values, missing rows, duplicate rows, and currency units.

For financial metrics, exact decimal comparisons may be necessary.

### 9.6 Do not rely only on SQL string matching

Two SQL queries can look different and still produce equivalent results.

Query A:

```sql
SELECT SUM(amount)
FROM payments
WHERE status = 'SUCCESS';
```

Query B:

```sql
SELECT
    SUM(
        CASE
            WHEN status = 'SUCCESS' THEN amount
        END
    )
FROM payments;
```

These queries produce equivalent scalar results under ordinary numeric aggregation semantics.

A strict string comparison would incorrectly classify one as invalid.

I would combine:

| Evaluation method        | Purpose                                     |
| ------------------------ | ------------------------------------------- |
| SQL exact match          | Detect identical implementations            |
| AST comparison           | Compare structural logic                    |
| Semantic-plan comparison | Validate metrics and business intent        |
| Result comparison        | Validate actual outputs                     |
| Perturbed test datasets  | Detect accidentally equivalent queries      |
| SME review               | Validate difficult business interpretations |

Testing against multiple datasets is important because an incorrect query can coincidentally produce the correct result on one dataset.

### 9.7 Measure final-answer grounding

Suppose the warehouse returns:

```json
{
  "revenue_2025": 10000000,
  "revenue_2026": 12000000
}
```

The LLM answers:

> Revenue increased by 25%.

The SQL was correct, but the answer was wrong.

The actual increase is:

**(12,000,000 − 10,000,000) / 10,000,000 × one hundred = twenty percent growth.**

To prevent this, percentage changes and other numerical calculations should be computed deterministically using SQL or application code.

The LLM should primarily explain verified results.

[data-warehouse-diagram:nlq-warehouse-grounding]

The answer generator should also distinguish observed facts from possible explanations. A revenue decline associated with a particular region does not automatically establish that region as the causal reason for the decline.

### 9.8 Define production acceptance criteria

The following are illustrative engineering targets, not universal industry benchmarks.

| Metric                                | Target           |
| ------------------------------------- | ---------------- |
| Certified KPI retrieval accuracy      | ≥ 99%            |
| Required table retrieval recall       | ≥ 98%            |
| SQL execution success rate            | ≥ 98%            |
| Certified KPI result accuracy         | ≥ 99%            |
| Complex analytical accuracy           | ≥ 90%            |
| Final-answer grounding                | ≥ 99%            |
| Unauthorized data disclosures         | 0                |
| Incorrect acceptance of write queries | 0                |
| P95 latency for simple queries        | Under 10 seconds |
| P95 latency for complex queries       | Under 30 seconds |

For critical financial reports, I would require every supported certified KPI regression test to pass before release.

Zero security failures in testing is a release criterion, not proof that vulnerabilities cannot exist.

### 9.9 Evaluate confidence and abstention

The system should not rely on an LLM's self-reported confidence alone.

Confidence should be based on measurable signals such as:

| Signal                 | High-confidence behavior          |
| ---------------------- | --------------------------------- |
| Certified metric match | Exact approved metric             |
| Metadata retrieval     | All required objects found        |
| Join path              | Certified relationship            |
| SQL validation         | All checks passed                 |
| Verified example       | Relevant approved query available |
| Data freshness         | Within business SLA               |
| Semantic ambiguity     | Resolved                          |
| Result validation      | Passed                            |

The system should be capable of answering, requesting clarification, or abstaining.

For example:

> The warehouse contains current outstanding balances, but historical balance snapshots are unavailable before January 2025. I cannot reliably calculate the December 2024 balance.

This is preferable to fabricating a historical result.

### 9.10 Continuously evaluate in production

Every executed query should produce an audit record containing the user and authorization scope, question, retrieved metadata, metric version, join path, generated SQL, warehouse query ID, validation outcome, execution latency, cost, model version, and user feedback.

Sensitive values should be redacted from logs where appropriate.

Failed questions should be classified by root cause and added to regression tests after review.

[data-warehouse-diagram:nlq-warehouse-error-analysis]

The pasted chart placeholder supplies no category counts for the one hundred incorrect answers. Classify observed failures by retrieval, intent, join, metric, temporal, authorization, execution and explanation errors before calculating a distribution; no category percentages are inferred here.

This enables targeted improvement rather than repeatedly changing models or prompts without understanding the underlying problem.

## 10. End-to-end production example

Consider the question:

> Show total past-due loan amount by customer region as of March 31, 2026, for active loans.

### Step 1: Authenticate the user

The application determines that the user belongs to Tenant A and is authorized to access lending metrics.

### Step 2: Extract business intent

```json
{
  "metric": "total_past_due_amount",
  "dimension": "customer_region",
  "date": "2026-03-31",
  "time_type": "as_of",
  "filters": {
    "loan_status": "ACTIVE"
  }
}
```

### Step 3: Retrieve metadata

```text
fact_loan_daily_snapshot
dim_customer
lending.total_past_due_amount
```

### Step 4: Resolve business semantics

The semantic registry determines that past-due amount includes eligible overdue components, historical balances must use the daily snapshot table, and customer region should be resolved as of the reporting date.

### Step 5: Resolve join path

[data-warehouse-diagram:nlq-warehouse-worked-join]

The graph supplies tenant-aware and temporal join conditions.

### Step 6: Generate SQL

```sql
SELECT COALESCE(c.region, 'UNKNOWN') AS region,
       CASE WHEN COUNT(*) = COUNT(f.past_due_amount)
            THEN SUM(f.past_due_amount) END AS total_past_due,
       COUNT(*) - COUNT(f.past_due_amount) AS missing_amount_rows,
       SUM(CASE WHEN c.customer_id IS NULL OR c.region IS NULL THEN 1 ELSE 0 END)
           AS unknown_attribution_rows
FROM lending.fact_loan_daily_snapshot f
LEFT JOIN lending.dim_customer c
    ON f.tenant_id = c.tenant_id AND f.customer_id = c.customer_id
   AND f.snapshot_date >= c.valid_from
   AND (f.snapshot_date < c.valid_to OR c.valid_to IS NULL)
WHERE f.tenant_id = :authorized_tenant_id
  AND f.snapshot_date = :as_of_date
  AND f.loan_status = 'ACTIVE'
GROUP BY COALESCE(c.region, 'UNKNOWN')
ORDER BY total_past_due DESC;
```

The revised query uses server-bound tenant/date parameters and exposes missing amounts and unknown attribution. The adapter must compile named placeholders to the actual warehouse driver, bind the tenant from authenticated state and also enforce warehouse policies on both tables. It assumes certified INR reporting-currency amounts in this example, unique tenant/loan/date facts and non-overlapping half-open DATE dimension intervals. Missing amounts block a certified answer; UNKNOWN attribution requires the approved quality policy. The illustrative four-region response assumes a user permitted to see all four regions, distinct from the restricted regional identity shown earlier.

### Step 7: Validate and execute

The validator checks schema references, relationship cardinality, metric definitions, temporal logic, permissions, and estimated query cost.

The warehouse executes the query under the authenticated user's authorized scope.

### Step 8: Generate the business answer

[data-warehouse-diagram:nlq-warehouse-worked-result]

The separate hypothetical March 31, 2026 active-loan result totals ₹3.20 crore: West ₹1.20 crore, North ₹0.85 crore, South ₹0.65 crore and East ₹0.50 crore. West represents 37.5 percent of the total. Return it only after scope, completeness, attribution and monetary validation pass.

The production response should additionally expose the business metric definition, applied filters, data freshness, reporting currency, and generated SQL when the user is authorized to inspect it.

## 11. Which technology stack would I use?

For a vendor-neutral custom implementation, I would consider the following architecture.

| Component                    | Technology options                            |
| ---------------------------- | --------------------------------------------- |
| Warehouse                    | Redshift, Snowflake, BigQuery                 |
| Data transformations         | dbt, Spark                                    |
| Pipeline orchestration       | Airflow                                       |
| Metadata catalog             | DataHub, OpenMetadata                         |
| Metadata database            | PostgreSQL                                    |
| Vector search                | pgvector, OpenSearch                          |
| Knowledge graph              | NetworkX, Neo4j                               |
| Semantic layer               | dbt MetricFlow, Cube, custom metric registry  |
| LLM                          | OpenAI or another enterprise-approved model   |
| API service                  | FastAPI                                       |
| SQL parser                   | SQLGlot                                       |
| Structured output validation | Pydantic                                      |
| Cache                        | Redis                                         |
| Authentication               | OAuth 2.0, OIDC                               |
| Observability                | OpenTelemetry, Prometheus, Grafana            |
| Evaluation                   | Pytest and custom result-comparison framework |
| Deployment                   | Kubernetes or managed container services      |

### 11.1 Managed versus custom implementation

| Factor                     | Managed platform   | Custom architecture  |
| -------------------------- | ------------------ | -------------------- |
| Development time           | Lower              | Higher               |
| Warehouse portability      | Often limited      | High                 |
| Custom business logic      | Platform dependent | High                 |
| Security integration       | Often built in     | Requires engineering |
| Evaluation customization   | Platform dependent | High                 |
| Operational responsibility | Lower              | Higher               |
| Vendor lock-in             | Potentially higher | More controllable    |

For a Snowflake-centric organization, Snowflake Cortex Analyst and Semantic Views are worth evaluating because they provide integrated natural language query generation and business-semantic modeling.

For an organization operating across multiple warehouses, I would favor a portable semantic layer, independent metadata registry, and dialect-specific SQL execution adapters.

### 11.2 Single-agent versus multi-agent architecture

A multi-agent architecture could contain an intent agent, metadata retrieval agent, SQL-generation agent, SQL-review agent, and answer-generation agent.

However, not every component needs to be an LLM agent.

| Component               | Preferred implementation        |
| ----------------------- | ------------------------------- |
| Intent interpretation   | LLM                             |
| Metadata retrieval      | Hybrid search                   |
| Relationship discovery  | Graph algorithm                 |
| Metric calculation      | Deterministic semantic compiler |
| SQL generation          | Compiler or constrained LLM     |
| SQL security validation | Deterministic rules             |
| Authorization           | Warehouse and identity service  |
| Query execution         | Database connector              |
| Numerical calculations  | SQL or Python                   |
| Answer explanation      | LLM                             |

I would initially choose a controlled orchestration workflow rather than several autonomous agents communicating freely.

This improves predictability, reduces inference cost and latency, and makes errors easier to reproduce.

[data-warehouse-diagram:nlq-warehouse-workflow]

## 12. How would I implement this incrementally?

[data-warehouse-diagram:nlq-warehouse-roadmap]

I would not expose the entire enterprise warehouse during the first release. Domain-by-domain expansion provides a much more manageable path to high accuracy and stakeholder trust.

## 13. Major production challenges and their solutions

| Challenge                        | Recommended solution                                       |
| -------------------------------- | ---------------------------------------------------------- |
| LLM hallucinates table names     | Schema retrieval and AST validation                        |
| Ambiguous business terminology   | Glossary and clarification                                 |
| Incorrect join paths             | Certified knowledge graph                                  |
| Duplicate financial amounts      | Grain-aware aggregation                                    |
| Incorrect KPI formula            | Central semantic registry                                  |
| Wrong historical results         | Snapshot and temporal modeling                             |
| Cross-tenant data leakage        | Database-enforced RLS                                      |
| Unauthorized write queries       | Least privilege and AST validation                         |
| Expensive analytical queries     | Query budgets and workload isolation                       |
| Stale metadata                   | Deployment-driven synchronization                          |
| Stale business metrics           | Versioned definitions and freshness checks                 |
| Incorrect numerical explanations | Deterministic calculations                                 |
| Inaccurate follow-up questions   | Structured conversation context                            |
| Prompt injection                 | Untrusted-input handling and external security enforcement |
| LLM model regressions            | Automated golden dataset evaluation                        |
| Incorrect but plausible results  | Semantic validation and result comparison                  |

## 14. Interview-ready answer

In an interview, I would summarize the architecture as follows:

> I would design a natural language-enabled data warehouse around a governed semantic layer rather than directly connecting an LLM to physical warehouse tables.
>
> First, I would create business-oriented data marts with clearly defined table grains, dimensions, facts, and historical snapshots. I would extract technical and business metadata into a centralized catalog and use hybrid retrieval to provide the LLM with only the relevant schema information.
>
> To map natural language terminology to business concepts, I would maintain a business glossary, synonym dictionary, and version-controlled metric registry. I would represent warehouse relationships using a knowledge graph containing approved join paths, composite keys, cardinality, and temporal conditions.
>
> Instead of allowing the LLM to independently calculate every KPI, I would make it generate a structured semantic query containing metrics, dimensions, filters, and time constraints. A deterministic compiler would generate SQL using certified business definitions. I would also maintain a verified SQL repository for frequently asked questions.
>
> Before execution, every query would pass through syntax, schema, authorization, join, semantic, and cost validation. The warehouse would enforce read-only access, row-level security, column-level masking, and tenant isolation independently of the LLM.
>
> Finally, I would evaluate the system using a business-approved golden dataset and measure metadata retrieval accuracy, SQL execution success, result accuracy, final-answer grounding, security violations, latency, and cost. I would implement continuous regression testing and human review for unresolved business questions.

The most important architectural principle is:

**Use the LLM to understand what the business user wants, the semantic layer to determine what the answer means, the knowledge graph to determine how the data is connected, and the warehouse to securely compute the answer.**

This separation of responsibilities is what transforms a basic text-to-SQL chatbot into a reliable, secure, enterprise-grade analytical AI system.

### Official references

- [SQLGlot parser API](https://sqlglot.com/sqlglot.html)
- [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- [PostgreSQL view permissions](https://www.postgresql.org/docs/current/sql-createview.html)
- [BigQuery dry runs](https://docs.cloud.google.com/bigquery/docs/running-queries#dry-run)
- [Cortex Analyst verified query repository](https://docs.snowflake.com/en/user-guide/views-semantic/verified-query-repository)

Examples and acceptance targets are illustrative. Local syntax, parser and relational checks do not constitute a live warehouse security audit, deployment or performance benchmark.
