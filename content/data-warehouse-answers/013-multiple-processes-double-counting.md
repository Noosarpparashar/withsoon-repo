# How would you model multiple business processes without introducing double-counting?

In an enterprise data warehouse, different business processes frequently generate data at different levels of granularity. For example, an e-commerce platform may have orders, order items, payments, shipments, returns, and refunds.

Although these processes are related, directly joining their fact tables can produce incorrect revenue, transaction counts, payment amounts, refund amounts, and other business metrics.

The fundamental principle is:

**Model each business process at its natural grain, use conformed dimensions to integrate business processes, and aggregate facts to a compatible grain before combining them.**

## 1. How would you model multiple business processes?

Consider an e-commerce organization with the following business processes.

| Business process | Fact table            | Grain                                  |
| ---------------- | --------------------- | -------------------------------------- |
| Order placement  | `fact_orders`         | One row per order                      |
| Product purchase | `fact_order_items`    | One row per order line                 |
| Payment          | `fact_payments`       | One row per payment transaction        |
| Shipment         | `fact_shipments`      | One row per shipment                   |
| Shipment items   | `fact_shipment_items` | One row per shipment line              |
| Refund           | `fact_refunds`        | One row per refund transaction         |
| Product return   | `fact_returns`        | One row per return line                |
| Inventory        | `fact_inventory`      | One row per product, warehouse and day |

Each business process has its own lifecycle, measures, dimensions, and granularity.

For example, a single order can have multiple products, multiple payments, multiple shipments, and multiple refunds.

#### Recommended dimensional architecture

[data-warehouse-diagram:multi-fact-constellation]

The facts remain independently modeled; a shared reporting layer integrates their measures at an explicitly compatible grain.

This architecture is commonly called a **fact constellation schema or galaxy schema**.

The fact tables share [conformed dimensions](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/conformed-dimension/) where applicable, such as customer, date, product, sales channel, geography and currency. Use the complete tenant/source key scope when identifiers are not globally unique. The payment examples assume each transaction relates to one order; payments spanning several orders require an explicit payment-to-order relationship or allocation first.

However, a dimension should only be associated with a fact when it is valid at that fact's grain. For example, a product dimension cannot be directly associated with an order-level payment covering multiple products unless an allocation mechanism exists.

## 2. How would you join orders, payments, shipments, and refunds?

Consider the following sample data.

#### Orders

`fact_orders`

| order_id | customer_id | order_amount |
| -------- | ----------- | ------------ |
| O101     | C001        | ₹10,000      |

#### Order items

`fact_order_items`

| order_item_id | order_id | product     | amount |
| ------------- | -------- | ----------- | ------ |
| I001          | O101     | Laptop      | ₹8,000 |
| I002          | O101     | Accessories | ₹2,000 |

#### Payments

`fact_payments`

| payment_id | order_id | amount |
| ---------- | -------- | ------ |
| P001       | O101     | ₹6,000 |
| P002       | O101     | ₹4,000 |

#### Shipments

`fact_shipments`

| shipment_id | order_id | status     |
| ----------- | -------- | ---------- |
| S001        | O101     | Delivered  |
| S002        | O101     | Delivered  |
| S003        | O101     | In transit |

#### Refunds

`fact_refunds`

| refund_id | order_id | amount |
| --------- | -------- | ------ |
| R001      | O101     | ₹1,000 |
| R002      | O101     | ₹500   |

The correct business metrics are:

| Metric | Value |
| --- | --- |
| Order value | ₹10,000 |
| Successful payment total | ₹10,000 |
| Successful refund total | ₹1,500 |
| Net collected amount | ₹8,500 |
| Orders | 1 |
| Payment transactions | 2 |
| Shipments | 3 |
| Refund transactions | 2 |

The sample omits status columns for readability; the later eligible-payment and refund queries assume the listed transactions have SUCCESS status.

#### Incorrect approach: Directly joining fact tables

```sql
SELECT
    o.order_id,
    SUM(o.order_amount) AS order_amount,
    SUM(p.amount) AS payment_amount,
    COUNT(s.shipment_id) AS shipment_count,
    SUM(r.amount) AS refund_amount
FROM fact_orders o
LEFT JOIN fact_payments p
    ON o.order_id = p.order_id
LEFT JOIN fact_shipments s
    ON o.order_id = s.order_id
LEFT JOIN fact_refunds r
    ON o.order_id = r.order_id
GROUP BY o.order_id;
```

This query is syntactically correct but logically incorrect.

For order O101, the join produces:

**Joined combinations = 1 × 2 × 3 × 2 = 12 rows.**

Instead of one order, the resulting dataset contains 12 combinations of payment, shipment, and refund records.

| Metric               | Correct value | Incorrect value |
| -------------------- | ------------- | --------------- |
| Order amount         | ₹10,000       | ₹1,20,000       |
| Payment amount       | ₹10,000       | ₹60,000         |
| Shipment count       | 3             | 12              |
| Refund amount        | ₹1,500        | ₹9,000          |
| Net collected amount | ₹8,500        | ₹51,000         |

This is an example of a **fan-out join**.

## 3. What happens when multiple fact tables have different grains?

The grain defines what a single row in a fact table represents.

When fact tables have different grains, joining them using a common business identifier does not necessarily produce a meaningful reporting grain.

Consider:

- Orders: one row per order.
- Order items: one row per order item.
- Payments: one row per payment transaction.
- Shipments: one row per shipment.
- Refunds: one row per refund transaction.

Joining payments and shipments on `order_id` effectively creates a many-to-many relationship.

There is no inherent relationship between a particular payment and a particular shipment simply because they belong to the same order.

Every payment is matched with every shipment. The join creates combinations that do not necessarily represent real business events.

#### Consequences of mixing grains

| Problem                        | Impact                                              |
| ------------------------------ | --------------------------------------------------- |
| Duplicate measures             | Revenue and payments become inflated                |
| Incorrect counts               | Orders and transactions are overcounted             |
| Incorrect ratios               | Conversion rates and refund rates become unreliable |
| Artificial relationships       | Payments appear associated with unrelated shipments |
| Query performance degradation  | Increased shuffle, memory and compute consumption   |
| Incorrect dimensional analysis | Revenue may be incorrectly attributed to products   |
| Reconciliation failures        | Warehouse metrics disagree with financial systems   |

Different fact grains are not inherently a design problem. **Combining them without respecting their grains is the problem.**

## 4. What is a fan-out or exploding join?

A fan-out join occurs when a row from one dataset matches multiple rows in another dataset, causing the original row and its measures to be repeated.

An exploding join occurs when join cardinality results in a significantly larger intermediate or final dataset.

#### Types of join relationships

| Relationship | Example                             | Risk                                       |
| ------------ | ----------------------------------- | ------------------------------------------ |
| One-to-one   | Order and unique order summary      | Low                                        |
| Many-to-one  | Orders joined to customer dimension | Normally safe for order measures           |
| One-to-many  | Order joined to payments            | Order measures may be duplicated           |
| Many-to-many | Payments joined to shipments        | Measures from both sides may be duplicated |

For an order with matching child records in all three tables:

**Joined rows = P × S × R when each child has matches.**

Where:

- P = Number of payments
- S = Number of shipments
- R = Number of refunds

For independent left joins from a unique order row, a child table with zero matching records contributes one null-extended row instead of zero.

#### Worked fan-out example

[data-warehouse-diagram:multi-fact-fanout]

| Input or result | Value |
| --- | --- |
| Payments for the order | 2 |
| Shipments for the order | 3 |
| Refunds for the order | 2 |
| Independent joined combinations | 12 |
| Correct order value | ₹10,000 |
| Incorrect SUM of repeated order value | ₹1,20,000 |

For independent left joins from one unique order, the general row multiplier is max(P, 1) × max(S, 1) × max(R, 1). A missing child contributes one null-extended row.

At enterprise scale, this is not just a data accuracy issue. It can cause massive intermediate datasets, excessive network shuffling, disk spilling, increased warehouse costs, and even out-of-memory failures.

For example, if 10 million orders each have 5 payments, 4 shipments, and 3 refunds, the joined result contains:

**Enterprise example = 10,000,000 × 5 × 4 × 3 = 600,000,000 joined rows.**

That is 600 million intermediate rows for just 10 million orders.

## 5. When would you aggregate facts before joining?

You should aggregate facts before joining whenever:

- Multiple fact tables have different grains.
- Both sides of a join contain multiple records for the same join key.
- The reporting requirement is at a higher granularity than the individual facts.
- Detailed transaction-level relationships are unnecessary.
- Measures from different business processes must be compared.
- Direct joins create excessive intermediate data.

#### Correct approach: Aggregate before joining

Suppose the business wants a consolidated order-level report.

The target grain is:

**One row per order.**

Therefore, payments, shipments and refunds must individually be aggregated to the order level before joining.

[data-warehouse-diagram:multi-fact-preaggregation]

#### SQL implementation

```sql
WITH payment_summary AS (
    SELECT
        order_id,
        SUM(amount) AS total_paid,
        COUNT(*) AS payment_count
    FROM fact_payments
    WHERE payment_status = 'SUCCESS'
    GROUP BY order_id
),

shipment_summary AS (
    SELECT
        order_id,
        COUNT(*) AS shipment_count,
        SUM(
            CASE WHEN status = 'Delivered'
                 THEN 1 ELSE 0 END
        ) AS delivered_count
    FROM fact_shipments
    GROUP BY order_id
),

refund_summary AS (
    SELECT
        order_id,
        SUM(amount) AS total_refund,
        COUNT(*) AS refund_count
    FROM fact_refunds
    WHERE refund_status = 'SUCCESS'
    GROUP BY order_id
)

SELECT
    o.order_id,
    o.customer_id,
    o.order_amount,

    COALESCE(p.total_paid, 0) AS total_paid,
    COALESCE(p.payment_count, 0) AS payment_count,

    COALESCE(s.shipment_count, 0) AS shipment_count,
    COALESCE(s.delivered_count, 0) AS delivered_count,

    COALESCE(r.total_refund, 0) AS total_refund,
    COALESCE(r.refund_count, 0) AS refund_count,

    COALESCE(p.total_paid, 0)
        - COALESCE(r.total_refund, 0)
        AS net_collected_amount

FROM fact_orders o

LEFT JOIN payment_summary p
    ON o.order_id = p.order_id

LEFT JOIN shipment_summary s
    ON o.order_id = s.order_id

LEFT JOIN refund_summary r
    ON o.order_id = r.order_id;
```

This assumes non-null valid transaction identities and amounts, the payment and refund status columns, and one current authoritative row per shipment rather than a row per shipment-status event. Deduplicate source events and resolve current transaction state before these aggregates; otherwise the input itself can already be double-counted.

#### Final result

| Column               | Value   |
| -------------------- | ------- |
| order_id             | O101    |
| customer_id          | C001    |
| order_amount         | ₹10,000 |
| total_paid           | ₹10,000 |
| payment_count        | 2       |
| shipment_count       | 3       |
| delivered_count      | 2       |
| total_refund         | ₹1,500  |
| refund_count         | 2       |
| net_collected_amount | ₹8,500  |

Since all participating datasets now have the same grain, the joins are one-to-one or one-to-zero.

#### Why use LEFT JOIN instead of INNER JOIN?

An order may exist before its payment, shipment, or refund is recorded.

Using `INNER JOIN` would exclude orders without matching child records, introducing another kind of metric error: undercounting.

`LEFT JOIN` preserves the order population.

However, an unmatched payment record should not always be interpreted as zero payment. If the payment pipeline is delayed, the value may actually be unknown. Production systems should distinguish between genuinely absent records and incomplete source ingestion.

## 6. Why DISTINCT is not a reliable solution

A common mistake is attempting to fix double-counting using `DISTINCT`.

```sql
SELECT
    SUM(DISTINCT p.amount)
FROM fact_payments p
JOIN fact_shipments s
    ON p.order_id = s.order_id;
```

This is incorrect because different legitimate transactions can have identical amounts.

Consider:

| payment_id | order_id | amount |
| ---------- | -------- | ------ |
| P001       | O101     | ₹5,000 |
| P002       | O101     | ₹5,000 |

The correct total is ₹10,000.

However:

```sql
SUM(DISTINCT amount)
```

Returns ₹5,000.

Similarly, `SELECT DISTINCT` may not remove the duplicated measures because the payment, shipment, and refund identifiers make each resulting row unique.

`COUNT(DISTINCT order_id)` can correctly count unique orders within a joined population, but it does not fix inflated revenue, refunds, or payment amounts.

**Correct the join cardinality rather than masking its symptoms.**

[data-warehouse-diagram:multi-fact-distinct-values]

## 7. What is drill-across in dimensional modeling?

Drill-across is a dimensional modeling technique used to analyze measures from different fact tables through shared conformed dimensions.

Instead of directly joining detailed fact tables, each fact table is independently aggregated by common dimensional attributes. The aggregated results are then combined. See the [Kimball multipass SQL / drill-across technique](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/multipass-sql/).

[data-warehouse-diagram:multi-fact-drill-across]

Suppose management wants a monthly customer report containing:

- Total order value.
- Total payments received.
- Total refunds issued.
- Total shipments.
- Net cash collected.

The common reporting grain is:

```text
customer_key + reporting_month
```

#### SQL implementation using UNION ALL

For additive measures, a useful alternative to joining aggregated datasets is to stack them using `UNION ALL` and perform a final aggregation.

```sql
WITH business_metrics AS (
    SELECT
        customer_key,
        DATE_TRUNC('month', order_date) AS month,
        SUM(order_amount) AS order_value,
        0 AS payment_amount,
        0 AS refund_amount,
        0 AS shipment_count
    FROM fact_orders
    GROUP BY 1, 2

    UNION ALL

    SELECT
        customer_key,
        DATE_TRUNC('month', payment_date) AS month,
        0 AS order_value,
        SUM(amount) AS payment_amount,
        0 AS refund_amount,
        0 AS shipment_count
    FROM fact_payments
    WHERE payment_status = 'SUCCESS'
    GROUP BY 1, 2

    UNION ALL

    SELECT
        customer_key,
        DATE_TRUNC('month', refund_date) AS month,
        0 AS order_value,
        0 AS payment_amount,
        SUM(amount) AS refund_amount,
        0 AS shipment_count
    FROM fact_refunds
    WHERE refund_status = 'SUCCESS'
    GROUP BY 1, 2

    UNION ALL

    SELECT
        customer_key,
        DATE_TRUNC('month', shipment_date) AS month,
        0 AS order_value,
        0 AS payment_amount,
        0 AS refund_amount,
        COUNT(*) AS shipment_count
    FROM fact_shipments
    GROUP BY 1, 2
)

SELECT
    customer_key,
    month,
    SUM(order_value) AS order_value,
    SUM(payment_amount) AS total_paid,
    SUM(refund_amount) AS total_refunded,
    SUM(shipment_count) AS shipment_count,
    SUM(payment_amount) - SUM(refund_amount) AS net_collected_amount
FROM business_metrics
GROUP BY customer_key, month;
```

This example assumes compatible conformed customer identities and one agreed reporting currency. Here customer_key identifies the durable reporting entity; if atomic facts hold different SCD version keys, resolve them to the intended common identity or classification before grouping. Shipments also carry that resolved identity and a shipment_date. Each monthly column uses its own event date, so it is an activity-period report rather than an order-cohort report. Date functions and UNION numeric type coercion vary by engine; cast placeholder zeros to the required decimal/count types where necessary.

#### Advantages of UNION ALL

It avoids many-to-many joins, preserves reporting periods that exist in only one fact table, supports independently developed business processes, and makes it relatively easy to introduce additional metrics.

It is particularly useful when building consolidated reporting tables and metric pipelines.

However, non-additive measures such as percentages and distinct customer counts cannot simply be summed using this approach. Their underlying components must be modeled appropriately. Inventory balances are also generally semi-additive across time: select the appropriate snapshot or calculate the intended temporal statistic instead of adding daily balances as if they were transactions.

## 8. Handling different business dates

One of the most overlooked problems in multi-fact modeling is that different business processes occur at different times.

Consider this order lifecycle:

1. **January 28 — Order placed**

   Order value

   **₹10,000**
2. **January 30 — First payment**

   Payment received

   **₹6,000**
3. **February 2 — Second payment**

   Payment received

   **₹4,000**
4. **February 5 — Shipment**

   Order dispatched
5. **March 1 — Refund**

   Refund issued

   **₹1,500**

There are two fundamentally different reporting requirements.

[data-warehouse-diagram:multi-fact-date-perspectives]

#### Approach A: Event-date reporting

Each business process is reported according to its actual event date.

| Month    | Order value | Payments | Refunds | Net cash |
| -------- | ----------- | -------- | ------- | -------- |
| January  | ₹10,000     | ₹6,000   | ₹0      | ₹6,000   |
| February | ₹0          | ₹4,000   | ₹0      | ₹4,000   |
| March    | ₹0          | ₹0       | ₹1,500  | -₹1,500  |
| Total    | ₹10,000     | ₹10,000  | ₹1,500  | ₹8,500   |

This approach is suitable for cash flow, operational activity, payment reconciliation, and period-based financial analysis.

#### Approach B: Order-cohort reporting

All related transactions are attributed to the original order date.

| Order month | Order value | Payments | Refunds | Net collected |
| ----------- | ----------- | -------- | ------- | ------------- |
| January     | ₹10,000     | ₹10,000  | ₹1,500  | ₹8,500        |

This approach is suitable for analyzing order cohorts, customer purchasing behavior, order profitability, and the eventual refund rate of orders placed during a particular period.

Historical cohort metrics can change as new payments and refunds arrive.

#### Production recommendation

Maintain role-playing date dimensions or explicit date keys for:

| Date key              | Meaning                   |
| --------------------- | ------------------------- |
| `order_date_key`      | When the order was placed |
| `payment_date_key`    | When payment occurred     |
| `shipment_date_key`   | When shipment occurred    |
| `delivery_date_key`   | When delivery occurred    |
| `refund_date_key`     | When the refund occurred  |
| `accounting_date_key` | Financial posting date    |

Both event-date and cohort-date reporting are valid. The mistake is mixing them without explicitly defining the intended business meaning.

## 9. How would you handle order-level payments in product-level reporting?

This is a more challenging scenario because aggregation alone cannot solve every grain mismatch.

Suppose an order contains two products.

| Product     | Order item value |
| ----------- | ---------------- |
| Laptop      | ₹8,000           |
| Accessories | ₹2,000           |
| Total       | ₹10,000          |

The customer pays ₹6,000.

The payment exists at the order level, but management wants to analyze payment collection at the product level.

There is no direct information about how much of the ₹6,000 belongs to each product.

Joining the payment with order items would incorrectly attribute ₹6,000 to both products.

#### Solution: Allocate the payment across order items

One possible business rule is proportional allocation based on order item value. This is an [allocated-fact modeling decision](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/allocated-fact/), not evidence that the source payment was explicitly earmarked for each product.

**Item allocation weight = Item value ÷ Total eligible order item value.**

**Allocated item payment = Payment amount × Item allocation weight.**

[data-warehouse-diagram:multi-fact-payment-allocation]

| Order item | Item value | Allocation weight | Share of ₹6,000 payment |
| --- | --- | --- | --- |
| Laptop | ₹8,000 | 80% | ₹4,800 |
| Accessories | ₹2,000 | 20% | ₹1,200 |
| Total | ₹10,000 | 100% | ₹6,000 |

#### SQL implementation

```sql
WITH item_weights AS (
    SELECT
        order_id,
        order_item_id,
        product_key,
        item_amount,

        CAST(item_amount AS DECIMAL(28, 8))
        / NULLIF(
            SUM(item_amount) OVER (
                PARTITION BY order_id
            ),
            0
        ) AS allocation_weight

    FROM fact_order_items
)

SELECT
    p.payment_id,
    p.order_id,
    i.order_item_id,
    i.product_key,
    i.allocation_weight,

    p.amount * i.allocation_weight
        AS allocated_payment

FROM fact_payments p

JOIN item_weights i
    ON p.order_id = i.order_id

WHERE p.payment_status = 'SUCCESS';
```

The query calculates allocation before final currency rounding. NULLIF prevents division by zero but does not resolve that exception: route zero totals, missing items, null amounts and unsupported signed-value cases to explicit policy handling. Use the target engine precision rules and an approved deterministic residual-allocation step before storing two-decimal monetary amounts.

The resulting dataset has a new grain:

```text
One row per payment transaction per order item
```

#### Payment allocation bridge table

For reusable enterprise reporting, you can persist the allocation.

```sql
CREATE TABLE bridge_payment_order_item (
    payment_id         VARCHAR(50),
    order_item_id      VARCHAR(50),
    allocation_weight  DECIMAL(18, 10),
    allocated_amount   DECIMAL(18, 2),

    PRIMARY KEY (payment_id, order_item_id)
);
```

Example:

| payment_id | order_item_id | weight | allocated_amount |
| ---------- | ------------- | ------ | ---------------- |
| P001       | I001          | 0.80   | ₹4,800           |
| P001       | I002          | 0.20   | ₹1,200           |

#### Production considerations

Allocation is a business decision, not merely a technical transformation. Different allocation rules can produce different product-level profitability and collection metrics.

| Allocation method          | Use case                          |
| -------------------------- | --------------------------------- |
| Proportional to item value | Payment or discount allocation    |
| Proportional to quantity   | Quantity-driven expenses          |
| Proportional to weight     | Shipping costs                    |
| Equal allocation           | Shared fixed expenses             |
| Actual item reference      | Source provides exact attribution |

Prefer actual source-provided relationships when available. If no valid business allocation exists, keep the measure at its original grain rather than inventing product-level attribution.

Also handle rounding residuals, zero-value orders, taxes, discounts, gift cards, currency conversion, and subsequent order amendments. Allocated amounts must reconcile exactly to the original financial transaction. For example, round using the currency scale, assign any residual by a documented stable item-order or largest-remainder rule, and verify the per-payment total. Persist the allocation rule version and the input item/transaction version so amendments can be reconciled and replay cannot create competing allocation sets. The bridge key below assumes payment_id and order_item_id have the declared global scope; include tenant/order scope or allocation revision where required.

## 10. When is directly joining fact tables acceptable?

Direct fact-to-fact joins are not always wrong. Their validity depends on the relationship, grain and intended measures.

[data-warehouse-diagram:multi-fact-grain-safe-join]

| Scenario                                             | Acceptable?  | Reason                                            |
| ---------------------------------------------------- | ------------ | ------------------------------------------------- |
| Order joined to unique order summary                 | Yes          | One-to-one relationship                           |
| Order items joined to order header                   | Conditional  | Safe for item measures, not repeated order totals |
| Payments joined to shipments by order ID             | Generally no | Artificial many-to-many relationship              |
| Refund joined to its original payment                | Conditional  | Explicit business relationship                    |
| Facts independently aggregated by customer and month | Yes          | Compatible reporting grain                        |
| Payments allocated to order items                    | Yes          | Explicit allocation rules and new grain           |
| Daily inventory joined to detailed sales             | Generally no | Inventory balances may be repeated                |

For example, the following join is valid when the objective is to enrich order items with order-level attributes.

```sql
SELECT
    i.order_item_id,
    i.product_key,
    i.item_amount,
    o.customer_key,
    o.order_date
FROM fact_order_items i
JOIN fact_orders o
    ON i.order_id = o.order_id;
```

Assuming `order_id` is unique in `fact_orders`, the result remains at the order-item grain.

However, adding `o.order_amount` and subsequently summing it would introduce double-counting.

The safety of a join depends not only on the relationship cardinality but also on **which measures are being aggregated after the join**.

## 11. Designing a consolidated order lifecycle fact table

When order-level reporting is frequently required, repeatedly aggregating and joining multiple large fact tables can become expensive.

A separate consolidated fact table can be introduced.

```sql
CREATE TABLE fact_order_lifecycle (
    order_id             VARCHAR(50),
    customer_key         BIGINT,

    order_date_key       INTEGER,
    first_payment_date   DATE,
    last_payment_date    DATE,
    first_shipment_date  DATE,
    final_delivery_date  DATE,

    order_amount         DECIMAL(18, 2),
    total_paid           DECIMAL(18, 2),
    total_refunded       DECIMAL(18, 2),
    net_collected        DECIMAL(18, 2),

    payment_count        INTEGER,
    shipment_count       INTEGER,
    delivered_count      INTEGER,
    refund_count         INTEGER,

    order_status         VARCHAR(30),
    updated_at           TIMESTAMP,

    PRIMARY KEY (order_id)
);
```

This resembles an [accumulating snapshot fact table](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/accumulating-snapshot-fact-table/), where one row summarizes the selected order lifecycle and is updated as the process progresses.

#### Enterprise architecture

[data-warehouse-diagram:multi-fact-platform]

The atomic fact tables remain the detailed source of truth. Consolidated facts improve consumption and query performance.

If historical lifecycle states are required, maintain a separate snapshot history or event history. An accumulating snapshot generally represents the latest known lifecycle state.

#### Design trade-offs

| Parameter              | Query-time aggregation | Persisted consolidated fact  |
| ---------------------- | ---------------------- | ---------------------------- |
| Storage cost           | Lower                  | Higher                       |
| Query latency          | Higher                 | Lower                        |
| Data freshness         | Potentially immediate  | Depends on refresh           |
| Pipeline complexity    | Lower                  | Higher                       |
| Repeated computation   | Higher                 | Lower                        |
| Historical corrections | Reflected when queried | Requires incremental updates |
| Business flexibility   | Higher                 | Limited to modeled measures  |

For frequently accessed enterprise dashboards, persisted summaries are often beneficial. For ad hoc analysis, retaining access to atomic facts provides greater flexibility.

## 12. How would you implement this incrementally in production?

Suppose the enterprise processes millions of orders and payment transactions every day.

Rebuilding the entire order lifecycle fact whenever a new refund arrives would be inefficient.

#### Step 1: Ingest independent CDC streams

Capture changes from each source system.

[data-warehouse-diagram:multi-fact-independent-streams]

Tools such as Debezium and Kafka can capture and transport changes, while Spark, Flink, or warehouse-native processing can maintain the fact tables.

#### Step 2: Deduplicate individual business events

Use stable transaction identifiers and source versions.

```sql
SELECT *
FROM (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY payment_id
            ORDER BY source_version DESC,
                     ingestion_timestamp DESC
        ) AS rn
    FROM staging_payments
) t
WHERE rn = 1;
```

This is appropriate when each payment ID represents a transaction whose latest state must be retained. Validate non-null IDs and source versions, reject conflicting payloads at the same authoritative version, and prevent a delayed older version from replacing a newer committed state. Immutable payment events should instead be deduplicated by their unique event identifier.

#### Step 3: Identify affected orders

```sql
SELECT order_id FROM changed_orders

UNION

SELECT order_id FROM changed_payments

UNION

SELECT order_id FROM changed_shipments

UNION

SELECT order_id FROM changed_refunds;
```

This produces the set of orders requiring recalculation.

For updates that change an order association, include both old and new order IDs. Deletes should also contribute their previously associated order IDs.

#### Step 4: Recalculate affected order summaries

Read the current relevant transaction records for affected orders and independently recompute payment, shipment, and refund aggregates.

This is generally safer than blindly incrementing existing amounts.

For example:

[data-warehouse-diagram:multi-fact-recompute-summary]

#### Step 5: Merge the recalculated records

```sql
MERGE INTO fact_order_lifecycle AS target

USING recalculated_orders AS source

ON target.order_id = source.order_id

WHEN MATCHED THEN UPDATE SET
    customer_key = source.customer_key,
    order_amount = source.order_amount,
    total_paid = source.total_paid,
    total_refunded = source.total_refunded,
    net_collected = source.net_collected,
    shipment_count = source.shipment_count,
    updated_at = CURRENT_TIMESTAMP

WHEN NOT MATCHED THEN INSERT (
    order_id,
    customer_key,
    order_amount,
    total_paid,
    total_refunded,
    net_collected,
    shipment_count,
    updated_at
)

VALUES (
    source.order_id,
    source.customer_key,
    source.order_amount,
    source.total_paid,
    source.total_refunded,
    source.net_collected,
    source.shipment_count,
    CURRENT_TIMESTAMP
);
```

This is a simplified partial-column MERGE using a supporting generic dialect; adapt aliases and syntax to the selected engine. A complete implementation must maintain every lifecycle column, including all counts and milestone dates, and explicitly handle source deletions and canceled orders. Require one recalculated row per order, coordinate overlapping writers and reject obsolete recalculation revisions so a slower old batch cannot overwrite a newer summary. Reusing the same compatible input snapshot set makes a replay reproducible; MERGE syntax alone does not provide those controls.

#### Step 6: Handle late-arriving transactions

A refund might arrive three months after an order was placed.

The pipeline must support updating historical orders without reprocessing the entire warehouse.

Processing should include event-time and ingestion-time tracking, affected-key recalculation, retry-safe operations, historical partition updates, and reconciliation after backfills.

In distributed environments, also ensure that the aggregate tables are published from a consistent processing cutoff or snapshot. Otherwise, the reporting table may reflect payments from one point in time and refunds from another. Persist the release/snapshot identity and commit evidence and publish only the complete validated report input set. A status flag without retained input versions cannot reconstruct an overwritten prior state.

## 13. How would you validate the accuracy of the resulting business metrics?

Validation should happen at multiple levels: source ingestion, atomic facts, aggregated facts, join cardinality, business metrics and the final reporting layer.

[data-warehouse-diagram:multi-fact-validation]

### 13.1 Validate fact table grain

Every fact table should satisfy its declared grain.

For an order-level fact:

```sql
SELECT
    order_id,
    COUNT(*) AS record_count
FROM fact_orders
GROUP BY order_id
HAVING COUNT(*) > 1;
```

Expected result: **Zero rows.**

For an order-item fact:

```sql
SELECT
    order_id,
    order_item_id,
    COUNT(*) AS record_count
FROM fact_order_items
GROUP BY order_id, order_item_id
HAVING COUNT(*) > 1;
```

The uniqueness test must match the actual business grain.

Primary key declarations alone may not be sufficient in analytical warehouses where constraints are not necessarily enforced.

### 13.2 Validate aggregate uniqueness before joining

```sql
SELECT
    order_id,
    COUNT(*)
FROM payment_summary
GROUP BY order_id
HAVING COUNT(*) > 1;
```

The payment_summary name here denotes a materialized QA relation or the same query repeated inside its defining CTE; CTE names do not remain available after their statement ends. Run equivalent checks for shipment and refund summaries.

Each dataset should contain at most one row per order.

### 13.3 Validate row counts before and after joining

```sql
SELECT
    COUNT(*) AS row_count,
    COUNT(DISTINCT order_id) AS unique_orders
FROM fact_order_lifecycle;
```

For an order-level lifecycle table:

```text
row_count = unique_orders
```

Also compare the lifecycle population with the expected order population.

Matching row counts alone are not sufficient because a missing order and a duplicated order can cancel each other out numerically. Validate uniqueness and record coverage separately.

### 13.4 Perform source-to-target reconciliation

Compare the atomic financial facts with the consolidated reporting facts.

```sql
WITH source_metrics AS (
    SELECT
        SUM(amount) AS source_payment_total
    FROM fact_payments
    WHERE payment_status = 'SUCCESS'
),

target_metrics AS (
    SELECT
        SUM(total_paid) AS target_payment_total
    FROM fact_order_lifecycle
)

SELECT
    source_payment_total,
    target_payment_total,

    source_payment_total - target_payment_total
        AS difference

FROM source_metrics
CROSS JOIN target_metrics;
```

Expected difference:

```text
0.00
```

This assumes both datasets represent the same transaction population, processing cutoff, status filters, and currency.

For production financial workloads, reconciliation should also compare against independent authoritative systems such as the payment gateway, settlement records, ERP, or general ledger.

### 13.5 Reconcile at multiple levels

Grand totals can match even when amounts are incorrectly attributed to individual orders or customers.

Perform reconciliation at multiple granularities.

| Reconciliation level   | Purpose                               |
| ---------------------- | ------------------------------------- |
| Individual transaction | Detect missing or duplicated payments |
| Order                  | Detect incorrect attribution          |
| Customer               | Validate customer-level metrics       |
| Product                | Validate allocated measures           |
| Daily                  | Detect missing ingestion windows      |
| Monthly                | Validate financial reporting periods  |
| Currency               | Prevent invalid currency aggregation  |
| Global                 | Validate overall totals               |

For example, a ₹500 overstatement in one order and a ₹500 understatement in another order would produce a correct global total but incorrect order-level metrics.

### 13.6 Validate business rules

Business rules should be defined with domain experts. Validate required non-null amounts and counts separately: SQL comparisons involving NULL do not return TRUE and can otherwise escape the checks below.

Examples include:

```sql
SELECT *
FROM fact_order_lifecycle
WHERE net_collected <>
      total_paid - total_refunded;
```

And:

```sql
SELECT *
FROM fact_order_lifecycle
WHERE delivered_count > shipment_count;
```

Check for refunds exceeding the associated captured amount, invalid status transitions, unsupported currencies, orphaned transactions, and inconsistent event timestamps.

Some apparent anomalies may be valid business exceptions. For example, compensation payments or goodwill credits may exceed the original payment. Such cases should be explicitly modeled rather than automatically discarded.

### 13.7 Validate allocation integrity

For payment allocation:

```sql
SELECT
    payment_id,
    SUM(allocation_weight) AS total_weight
FROM bridge_payment_order_item
GROUP BY payment_id
HAVING ABS(SUM(allocation_weight) - 1) > 0.000001;
```

Also reconcile the monetary amounts:

```sql
SELECT
    p.payment_id,
    p.amount,
    SUM(b.allocated_amount) AS allocated_amount
FROM fact_payments p

JOIN bridge_payment_order_item b
    ON p.payment_id = b.payment_id

GROUP BY p.payment_id, p.amount

HAVING p.amount <> SUM(b.allocated_amount);
```

Check separately that every payment requiring allocation has bridge records.

For monetary values, use fixed-precision decimal types rather than floating-point types.

### 13.8 Validate referential integrity

Identify child transactions without matching orders.

```sql
SELECT
    p.payment_id,
    p.order_id
FROM fact_payments p

LEFT JOIN fact_orders o
    ON p.order_id = o.order_id

WHERE o.order_id IS NULL;
```

Orphaned transactions might occur because of late-arriving orders, incorrect identifiers, ingestion failures, source deletions, or inconsistent master data.

Do not silently discard them. Maintain an exception dataset and reprocess or reconcile them when the missing parent records become available.

### 13.9 Build a golden test dataset

Create a controlled dataset with known expected metrics.

| Test scenario                   | Expected behavior                       |
| ------------------------------- | --------------------------------------- |
| One order and one payment       | No duplication                          |
| One order and multiple payments | Payments summed correctly               |
| Multiple payments and shipments | No fan-out                              |
| Order without payment           | Order preserved                         |
| Order without refund            | Zero refunds if ingestion is complete   |
| Identical payment amounts       | Both legitimate payments counted        |
| Duplicate CDC event             | Counted only once                       |
| Failed payment                  | Excluded from collected amount          |
| Partial refund                  | Correct net collected amount            |
| Late-arriving refund            | Historical order updated                |
| Payment reversal                | Correct financial adjustment            |
| Multiple currencies             | Converted or reported separately        |
| Allocation rounding             | Allocated total matches original amount |
| Orphan payment                  | Detected and reconciled                 |
| Pipeline replay                 | No change in final metrics              |

Such golden datasets should be executed automatically as part of CI/CD pipelines, regression testing, and production data quality checks.

## 14. How would you detect exploding joins in production?

There are several techniques.

#### A. Inspect join key cardinality

```sql
SELECT
    order_id,
    COUNT(*) AS payment_count
FROM fact_payments
GROUP BY order_id
ORDER BY payment_count DESC;
```

Do the same for other participating tables.

#### B. Estimate join output before executing the actual join

```sql
WITH payments AS (
    SELECT
        order_id,
        COUNT(*) AS payment_count
    FROM fact_payments
    GROUP BY order_id
),

shipments AS (
    SELECT
        order_id,
        COUNT(*) AS shipment_count
    FROM fact_shipments
    GROUP BY order_id
),

refunds AS (
    SELECT
        order_id,
        COUNT(*) AS refund_count
    FROM fact_refunds
    GROUP BY order_id
)

SELECT
    o.order_id,

    COALESCE(p.payment_count, 0) AS payments,
    COALESCE(s.shipment_count, 0) AS shipments,
    COALESCE(r.refund_count, 0) AS refunds,

    GREATEST(COALESCE(p.payment_count, 0), 1)
    * GREATEST(COALESCE(s.shipment_count, 0), 1)
    * GREATEST(COALESCE(r.refund_count, 0), 1)
        AS expected_join_rows

FROM fact_orders o

LEFT JOIN payments p
    ON o.order_id = p.order_id

LEFT JOIN shipments s
    ON o.order_id = s.order_id

LEFT JOIN refunds r
    ON o.order_id = r.order_id

ORDER BY expected_join_rows DESC;
```

This identifies orders likely to cause significant row multiplication without materializing every detailed combination. It assumes unique parent orders and independent child joins using only order_id; additional join predicates change the calculation. Use a sufficiently wide numeric type for cardinality multiplication at extreme sizes.

#### C. Monitor execution statistics

| Platform        | Monitoring mechanism                                                  |
| --------------- | --------------------------------------------------------------------- |
| Apache Spark    | Spark UI, SQL DAG, operator output rows, shuffle metrics              |
| Amazon Redshift | Query monitoring views, execution plans, redistribution metrics       |
| Snowflake       | Query Profile, join operator output, Query Insights                   |
| BigQuery        | Execution graph, stage input/output rows, shuffle statistics          |
| Trino           | `EXPLAIN ANALYZE`, operator statistics, distributed execution metrics |

[data-warehouse-diagram:multi-fact-join-observability]

#### D. Monitor operational indicators

Unexpected increases in join output rows, shuffle bytes, disk spilling, executor memory, query execution time, data skew, and compute costs can indicate problematic join behavior.

A useful metric is the order-level fan-out factor:

**Order fan-out factor = Joined output rows ÷ Input order rows, when input order count is nonzero.**

For a consolidated order-level left join, the expected factor is 1.

A factor greater than 1 indicates a grain violation when one row per order is required. For legitimate detailed reporting, a factor greater than 1 may be entirely valid.

## 15. Performance considerations in distributed data warehouses

Consider a hypothetical enterprise workload:

| Fact table | Number of rows |
| ---------- | -------------- |
| Orders     | 100 million    |
| Payments   | 200 million    |
| Shipments  | 300 million    |
| Refunds    | 200 million    |

Assume each order has exactly two payments, three shipments, and two refunds.

#### Direct join vs pre-aggregation

[data-warehouse-diagram:multi-fact-row-reduction]

Pre-aggregation reduces the number of rows entering the final joins, potentially reducing network redistribution, memory consumption, disk spilling, intermediate storage, and query latency.

However, pre-aggregation itself requires computation and can introduce shuffle operations. The actual performance improvement depends on data distribution, selectivity, partitioning, skew, and query engine optimizations.

#### Platform-specific implementation considerations

| Platform          | Optimization approach                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| Spark             | Aggregate before joins, AQE, appropriate shuffle partitioning, broadcast genuinely small summaries |
| Redshift          | Appropriate distribution strategy, sort keys, statistics, materialized summaries                   |
| Snowflake         | Query pruning, suitable clustering where beneficial, persisted aggregate tables                    |
| BigQuery          | Partition pruning, clustering, pre-aggregation, materialized views where supported                 |
| Iceberg lakehouse | Partition pruning, file compaction, incremental processing, suitable table sort order              |

Do not assume that every common table expression is physically materialized. A CTE describes the logical transformation; the optimizer determines how it is executed.

## 16. How do you prevent double-counting at the semantic layer?

Even if the data warehouse is correctly modeled, BI developers can introduce double-counting by creating inappropriate relationships between fact tables.

The semantic layer should define governed business metrics and valid dimensional relationships.

[data-warehouse-diagram:multi-fact-semantic-contract]

For example:

| Metric                    | Source                  | Native grain           |
| ------------------------- | ----------------------- | ---------------------- |
| Gross order value         | `fact_orders`           | Order                  |
| Product sales value       | `fact_order_items`      | Order item             |
| Collected payments        | `fact_payments`         | Payment transaction    |
| Total refunds             | `fact_refunds`          | Refund transaction     |
| Shipment count            | `fact_shipments`        | Shipment               |
| Product-level collections | Payment allocation fact | Payment and order item |
| Net collected amount      | `fact_order_lifecycle`  | Order                  |

The semantic layer should specify metric formulas, aggregation types, eligible dimensions, relationship cardinalities, status filters, date semantics, currency rules, and allocation policies.

For example:

```yaml
metric:
  name: total_collected_payment
  source: fact_payments
  grain: payment_id

  aggregation: sum
  measure: amount

  filters:
    payment_status: SUCCESS

  time_dimension: payment_date

  allowed_dimensions:
    - customer
    - payment_method
    - currency
    - sales_channel
```

This is an illustrative metric definition rather than configuration syntax for a specific semantic layer product.

Notice that product is not an allowed dimension because the payment fact does not naturally contain product-level information.

A governed metric layer should either reject unsupported dimensional combinations or route the query to a properly allocated fact.

## 17. Important distinction: Order value, revenue, and cash collection

Another major modeling error is assuming that all monetary measures represent the same business concept.

| Measure             | Business meaning                                  |
| ------------------- | ------------------------------------------------- |
| Order value         | Value of orders placed                            |
| Bookings            | Commercial commitments recorded                   |
| Payment amount      | Cash or payment captured                          |
| Recognized revenue  | Revenue recognized under accounting rules         |
| Refund amount       | Amount returned to customers                      |
| Net cash collected  | Eligible collected payments minus cash refunds    |
| Accounts receivable | Amount owed under the applicable accounting model |
| Gross profit        | Recognized revenue minus cost of goods sold       |

For example, an order worth ₹10,000 may have ₹6,000 collected, ₹8,000 of fulfilled goods, and ₹500 refunded.

These amounts represent different business processes. Recognized revenue may also depend on revenue recognition policies and performance obligations.

They cannot be treated as interchangeable metrics.

Double-counting prevention therefore requires both **technical correctness and semantic correctness**.

## 18. Production data quality checklist

#### Multi-fact modeling checklist

Use this before releasing a new enterprise reporting fact.

1. Explicitly define the grain of every fact table.
2. Validate uniqueness at the declared grain.
3. Use conformed dimensions across business processes.
4. Identify one-to-many and many-to-many relationships.
5. Aggregate independent facts to a common reporting grain.
6. Avoid SUM(DISTINCT amount) as a duplication workaround.
7. Use approved allocation rules for finer-grained reporting.
8. Define event-date versus cohort-date semantics.
9. Handle missing, late-arriving and orphaned records.
10. Deduplicate CDC events and ensure idempotent processing.
11. Use fixed-precision decimal types for financial measures.
12. Validate source-to-target financial reconciliation.
13. Validate join output cardinality and record coverage.
14. Reconcile metrics across multiple dimensional levels.
15. Monitor shuffle, skew, spilling and join explosions.
16. Maintain governed metrics in the semantic layer.
17. Execute automated golden dataset regression tests.

## 19. Interview-ready answer

> When modeling multiple business processes, I first identify the natural grain of each process and create separate atomic fact tables for orders, payments, shipments, and refunds. I integrate these facts using conformed dimensions and stable business identifiers.
>
> Directly joining multiple fact tables on a common identifier such as order ID can create many-to-many relationships and fan-out, resulting in inflated financial measures and incorrect transaction counts.
>
> For example, if an order has two payments, three shipments, and two refunds, directly joining these tables produces twelve rows for a single order.
>
> To prevent this, I independently aggregate each fact table to the required reporting grain, such as order ID or customer and month, before combining the results. This is also known as drill-across in dimensional modeling.
>
> If a measure must be analyzed at a finer grain than its original grain, such as allocating order-level payments to individual products, I use explicit business-approved allocation rules or a bridge table.
>
> For frequently accessed metrics, I create consolidated fact tables or accumulating snapshots and maintain them incrementally using CDC, affected-key recalculation, and idempotent merge operations.
>
> Finally, I validate the solution using grain uniqueness tests, join cardinality checks, source-to-target reconciliation, business rule validation, golden datasets, and production monitoring. I also ensure that business dates, currencies, transaction statuses, and metric definitions are consistent across all reporting layers.

**The most important principle is that every measure must be aggregated according to its own grain and business meaning before it is combined with measures from another business process.**
