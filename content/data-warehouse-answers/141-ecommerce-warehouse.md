# Design a data warehouse for an e-commerce platform like Amazon.

An e-commerce data warehouse must integrate data from multiple business domains, including customers, products, sellers, orders, payments, shipments, inventory, returns, refunds, promotions, and customer interactions.

The primary challenge is not simply storing billions of transactions. It is maintaining **consistent, accurate, and timely business metrics across multiple interconnected business processes**, each having different granularity and transaction lifecycles.

For example, a single customer order can contain multiple products, involve multiple sellers, generate multiple payment transactions, be delivered through multiple shipments, and experience partial cancellations and refunds.

A poorly designed data warehouse can easily overstate revenue, underestimate refunds, or incorrectly calculate customer lifetime value.

The following is a proposed architecture for an Amazon-like e-commerce platform, rather than a description of Amazon's actual internal architecture.

## 1. Gather business and technical requirements

Before designing the warehouse, I would understand the business requirements, expected data volumes, analytical workloads, and non-functional requirements.

### 1.1 Functional requirements

| Business domain | Analytical requirements                              |
| --------------- | ---------------------------------------------------- |
| Sales           | Daily sales, GMV, net sales, order volume            |
| Customers       | Retention, segmentation, lifetime value              |
| Products        | Best-selling products, category performance          |
| Sellers         | Seller revenue, commissions, fulfillment performance |
| Payments        | Payment success rate, settlements, chargebacks       |
| Shipments       | Delivery time, delayed shipments, fulfillment cost   |
| Returns         | Return rate, refund amount, return reasons           |
| Inventory       | Stock availability, inventory turnover               |
| Marketing       | Campaign attribution, conversion rate, ROAS          |
| Finance         | Recognized revenue, profitability, reconciliation    |

### 1.2 Non-functional requirements

For an illustrative large-scale e-commerce platform, I would assume the following:

| Requirement                         | Design target              |
| ----------------------------------- | -------------------------- |
| Orders per day                      | 10 million                 |
| Average items per order             | 3                          |
| Order items per day                 | 30 million                 |
| Customer interaction events per day | 5 billion                  |
| Registered customers                | 200 million                |
| Product SKUs                        | 100 million                |
| Sales dashboard freshness           | 1–5 minutes                |
| Dashboard response time             | P95 below 3 seconds        |
| Historical data retention           | 7 years, subject to policy |
| Dashboard availability              | 99.99% target              |

These are hypothetical capacity-planning assumptions, not actual Amazon statistics.

### 1.3 Estimate ingestion volume

Assuming 10 million orders per day:

**Ten million / 86,400 = approximately 115.7407 orders/second average.**

That is approximately 116 orders per second on average.

During major sales events, assuming a 20× peak multiplier:

**Use the unrounded rate: (ten million / 86,400) × twenty ≈ 2,314.8148 orders/second peak.**

Using the unrounded rate gives **115.7407 orders/second average**, **2,314.8148 peak orders/second** and **6,944.4444 peak order items/second** at the assumed twentyfold peak and three items/order. Rounding the order rate first to 2,315 and then multiplying gives the conservative displayed planning figure of **6,945 items/second**; multiplying the rounded baseline of 116 by twenty would instead give 2,320, so keep precision through the sizing calculation.

However, clickstream traffic would be considerably larger.

[data-warehouse-diagram:dw-commerce-capacity]

The supplied daily populations are **five billion customer interactions**, **thirty million order lines**, and **ten million orders**. They are different entity/event populations, not a complete byte-throughput estimate. Clickstream averages approximately **57,870.37 events/second** under a constant-rate daily model; its own peak, event size and fan-out must be measured.

I would therefore design separate processing pipelines for transactional business events and high-volume customer interaction events.

## 2. High-level data warehouse architecture

I would use a lakehouse-backed enterprise data warehouse with both streaming and batch-processing capabilities.

[data-warehouse-diagram:dw-commerce-architecture]

Operational order, customer, catalog, payment, shipment and returns sources → CDC/Kafka/APIs/batches → restricted raw S3/Iceberg evidence → Spark/Flink validation and conformance with Airflow orchestration and dbt transformations → curated dimensions/facts/aggregates in a warehouse → semantic reporting, finance, seller/customer/marketing analytics and approved ML.

Cross-cutting services: data catalog, lineage, security, monitoring, governance and disaster recovery.

### Technology selection

For an AWS-based implementation, I would consider:

| Component              | Technology                                 |
| ---------------------- | ------------------------------------------ |
| Operational databases  | Aurora, PostgreSQL, DynamoDB               |
| CDC                    | Debezium, AWS DMS                          |
| Event streaming        | Apache Kafka / Amazon MSK                  |
| Stream processing      | Apache Flink or Spark Structured Streaming |
| Data lake              | Amazon S3                                  |
| Lakehouse table format | Apache Iceberg                             |
| Batch processing       | Spark on EMR                               |
| Data warehouse         | Amazon Redshift                            |
| Orchestration          | Apache Airflow                             |
| SQL transformations    | dbt                                        |
| Metadata catalog       | AWS Glue Data Catalog                      |
| Dashboarding           | QuickSight, Tableau, Power BI              |
| Monitoring             | CloudWatch, Prometheus, Grafana            |

The architecture is technology-independent at the modeling level. The same dimensional design can be implemented in Snowflake or BigQuery.

## 3. How would you model customers, products, orders, payments, and shipments?

I would use **dimensional modeling based on a fact constellation schema**, also known as a galaxy schema.

A conventional star schema contains a central fact table surrounded by dimensions. However, an e-commerce business has several independent business processes, making multiple fact tables necessary.

These fact tables share conformed dimensions.

Conceptual fact constellation. Only relevant dimension relationships would be implemented in each fact table.

[data-warehouse-diagram:dw-commerce-constellation]

### 3.1 Dimension tables

Dimension tables provide descriptive context for analytical transactions.

#### A. Customer dimension — dim_customer

**Grain:** One row per customer version.

```sql
CREATE TABLE dim_customer (
    customer_key       BIGINT,
    customer_id        VARCHAR(100),
    customer_segment   VARCHAR(50),
    membership_type    VARCHAR(30),
    registration_date  DATE,
    country            VARCHAR(50),
    state              VARCHAR(50),
    city               VARCHAR(100),
    acquisition_channel VARCHAR(50),
    effective_from     TIMESTAMP,
    effective_to       TIMESTAMP,
    is_current         BOOLEAN
);
```

Here:

- `customer_id` is the business or natural key.
- `customer_key` is the warehouse surrogate key.
- Effective dates support Slowly Changing Dimension Type 2.
- Sensitive customer information should be stored separately or protected through restricted access and masking.

#### Why use SCD Type 2?

Suppose a customer changes from Standard to Prime membership.

| customer_key | customer_id | Membership | Effective from | Effective to | Current |
| ------------ | ----------- | ---------- | -------------- | ------------ | ------- |
| 1001         | C101        | Standard   | Jan 1          | Jun 1        | No      |
| 1002         | C101        | Prime      | Jun 1          | NULL         | Yes     |

Using half-open effective-date intervals, orders before June 1 reference customer key 1001, while subsequent orders reference 1002.

This allows us to calculate historical revenue by the customer's membership status at the time of purchase.

However, I would not implement SCD Type 2 for every attribute. Frequently changing behavioral attributes, such as purchase counts and loyalty balances, belong in fact tables or customer aggregate tables.

[data-warehouse-diagram:dw-commerce-scd]

#### B. Product dimension — dim_product

**Grain:** One row per sellable SKU version.

```sql
CREATE TABLE dim_product (
    product_key        BIGINT,
    product_id         VARCHAR(100),
    sku_id             VARCHAR(100),
    product_name       VARCHAR(500),
    brand              VARCHAR(100),
    category           VARCHAR(100),
    subcategory        VARCHAR(100),
    department         VARCHAR(100),
    manufacturer       VARCHAR(100),
    product_type       VARCHAR(50),
    effective_from     TIMESTAMP,
    effective_to       TIMESTAMP,
    is_current         BOOLEAN
);
```

Example:

| Product key | Product ID | SKU    | Product               | Category    |
| ----------- | ---------- | ------ | --------------------- | ----------- |
| 501         | P100       | SKU101 | iPhone 16 Black 128GB | Electronics |
| 502         | P100       | SKU102 | iPhone 16 Blue 128GB  | Electronics |
| 503         | P200       | SKU201 | Running Shoes Size 9  | Footwear    |

A product may have multiple SKUs representing different colors, sizes, configurations, or packaging.

For a marketplace, I would also distinguish a product SKU from a seller listing or offer. Multiple sellers can sell the same SKU at different prices.

[data-warehouse-diagram:dw-commerce-offer]

Importantly, preserve the actual transaction price in the order-item fact rather than depending on today's catalog price. These logical schemas need complete source/marketplace-qualified non-null keys, enforced ingestion uniqueness, valid currency precision, and deterministic SCD resolution. DECIMAL(18,2) examples assume two-decimal currency; other currencies require their own exponent and approved rounding. Capture correction/publication versions when original reports must remain reproducible.

#### C. Other conformed dimensions

| Dimension            | Grain                  | Important attributes          |
| -------------------- | ---------------------- | ----------------------------- |
| `dim_seller`         | Seller version         | Seller type, country, tier    |
| `dim_offer`          | Seller listing version | Seller, SKU, fulfillment type |
| `dim_date`           | Calendar day           | Month, quarter, fiscal year   |
| `dim_time`           | Defined time interval  | Hour, minute                  |
| `dim_geography`      | Geographic location    | City, state, country          |
| `dim_channel`        | Sales channel          | Web, mobile, partner          |
| `dim_payment_method` | Payment method         | Card, UPI, gift card, cash    |
| `dim_carrier`        | Logistics carrier      | Carrier name, service type    |
| `dim_warehouse`      | Fulfillment center     | Location, warehouse type      |
| `dim_promotion`      | Promotion              | Campaign, discount type       |
| `dim_currency`       | Currency               | Currency code, description    |
| `dim_return_reason`  | Return reason          | Damaged, defective, unwanted  |

A conformed dimension has a consistent definition across business processes, enabling comparison of sales, returns, shipments, and refunds without inconsistent classifications.

## 4. What would be the grain of each fact table?

Defining the grain is the most important step in dimensional modeling.

**The grain defines exactly what one row in a fact table represents.**

For an e-commerce platform, storing everything in a single fact table would be a major design mistake because orders, payments, shipments, and refunds have different cardinalities.

### 4.1 Fact table overview

| Fact table               | Grain                                                 | Fact type             |
| ------------------------ | ----------------------------------------------------- | --------------------- |
| `fact_order`             | One row per order                                     | Transaction           |
| `fact_order_item`        | One row per order line                                | Transaction           |
| `fact_payment`           | One row per financial payment transaction             | Transaction           |
| `fact_shipment`          | One row per shipment                                  | Transaction           |
| `fact_shipment_item`     | One row per shipment and order-line allocation        | Transaction           |
| `fact_cancellation`      | One row per cancellation-line event                   | Transaction           |
| `fact_return_item`       | One row per return line                               | Transaction           |
| `fact_refund`            | One row per refund transaction                        | Transaction           |
| `fact_refund_allocation` | One row per refund and order-line allocation          | Transaction           |
| `fact_order_lifecycle`   | One row per order line                                | Accumulating snapshot |
| `fact_inventory_daily`   | One row per SKU, warehouse, and day                   | Periodic snapshot     |
| `fact_sales_adjustment`  | One row per financial adjustment event                | Transaction           |
| `fact_sales_minute`      | One row per minute and selected dimension combination | Aggregate             |

### 4.2 Fact order

**Grain:** One row per customer order.

This table supports order-level analysis, including order counts, average order value, and order-level financial amounts.

```sql
CREATE TABLE fact_order (
    order_id             VARCHAR(100),
    customer_key         BIGINT,
    order_date_key       INT,
    channel_key          INT,
    currency_key         INT,
    order_timestamp      TIMESTAMP,
    total_item_quantity  INT,
    merchandise_amount   DECIMAL(18,2),
    discount_amount      DECIMAL(18,2),
    shipping_amount      DECIMAL(18,2),
    tax_amount           DECIMAL(18,2),
    total_order_amount   DECIMAL(18,2)
);
```

Example:

| Order ID | Customer | Quantity | Merchandise | Discount | Order amount |
| -------- | -------- | -------- | ----------- | -------- | ------------ |
| O1001    | C101     | 3        | ₹5,000      | ₹500     | ₹4,500       |
| O1002    | C102     | 1        | ₹2,000      | ₹0       | ₹2,000       |

For simplicity, shipping and taxes are excluded from these example amounts.

I would preserve the original order amounts and maintain current order status and financial balances in separate lifecycle or current-state tables.

### 4.3 Fact order item

**Grain:** One row per order line, identified by `order_item_id`.

This would be the primary fact table for product-level sales analytics.

```sql
CREATE TABLE fact_order_item (
    order_item_id        VARCHAR(100),
    order_id             VARCHAR(100),
    customer_key         BIGINT,
    product_key          BIGINT,
    seller_key           BIGINT,
    order_date_key       INT,
    channel_key          INT,
    currency_key         INT,
    order_timestamp      TIMESTAMP,
    quantity             INT,
    unit_price           DECIMAL(18,2),
    gross_amount         DECIMAL(18,2),
    discount_amount      DECIMAL(18,2),
    net_item_amount      DECIMAL(18,2),
    tax_amount           DECIMAL(18,2),
    allocated_shipping   DECIMAL(18,2),
    cost_of_goods        DECIMAL(18,2)
);
```

Suppose a customer places the following order:

| Order item | Order | Product | Quantity | Gross amount | Discount | Net amount |
| ---------- | ----- | ------- | -------- | ------------ | -------- | ---------- |
| I101       | O1001 | Shoes   | 1        | ₹3,000       | ₹300     | ₹2,700     |
| I102       | O1001 | T-shirt | 2        | ₹2,000       | ₹200     | ₹1,800     |
| **Total**  |       |         | **3**    | **₹5,000**   | **₹500** | **₹4,500** |

This table supports sales by product, category, brand, seller, customer segment, geography, and acquisition channel.

### Why not use one row per order?

Because an order can contain multiple products from multiple categories and sellers.

An order-level fact alone cannot accurately answer questions such as:

- Which product generated the highest sales?
- Which seller contributed the most revenue?
- What percentage of electronics products were returned?
- Which category has the highest profit margin?

Therefore, the order-item grain is essential.

### 4.4 Fact payment

**Grain:** One canonical financial payment transaction identified by payment_transaction_id. Preserve repeated status/lifecycle events separately, rather than treating every transition as another successful capture. A current transaction projection may change status under an authoritative version contract; its raw event history remains distinct.

An order may involve multiple payment methods, retries, authorizations, captures, reversals, and settlements.

```sql
CREATE TABLE fact_payment (
    payment_transaction_id VARCHAR(100),
    payment_id             VARCHAR(100),
    order_id               VARCHAR(100),
    customer_key           BIGINT,
    payment_method_key     INT,
    transaction_date_key   INT,
    transaction_type       VARCHAR(30),
    transaction_status     VARCHAR(30),
    transaction_amount     DECIMAL(18,2),
    currency_key           INT,
    transaction_timestamp  TIMESTAMP
);
```

Example:

| Transaction | Order | Method      | Type    | Status  | Amount |
| ----------- | ----- | ----------- | ------- | ------- | ------ |
| PAY101      | O1001 | Credit card | Capture | Success | ₹3,000 |
| PAY102      | O1001 | Gift card   | Capture | Success | ₹1,500 |
| PAY103      | O1002 | UPI         | Capture | Failed  | ₹2,000 |
| PAY104      | O1002 | UPI         | Capture | Success | ₹2,000 |

The total successful captured payment amount is ₹6,500.

Failed attempts and authorization events must not be counted as captured payments.

This fact table supports payment success rates, payment method distribution, reconciliation, chargebacks, and settlement analysis.

### 4.5 Fact shipment

**Grain:** One row per shipment.

A customer order can be fulfilled from multiple warehouses or sellers, producing multiple shipments.

```sql
CREATE TABLE fact_shipment (
    shipment_id          VARCHAR(100),
    order_id             VARCHAR(100),
    carrier_key          BIGINT,
    warehouse_key        BIGINT,
    shipped_timestamp    TIMESTAMP,
    delivered_timestamp  TIMESTAMP,
    promised_delivery    TIMESTAMP,
    shipment_status      VARCHAR(30),
    shipping_cost        DECIMAL(18,2),
    shipment_weight      DECIMAL(18,3)
);
```

Example:

| Shipment | Order | Warehouse | Status    | Shipping cost |
| -------- | ----- | --------- | --------- | ------------- |
| S101     | O1001 | WH01      | Delivered | ₹80           |
| S102     | O1001 | WH02      | Delivered | ₹60           |

Since shipment costs belong to the shipment grain, I would not directly repeat them across every associated order item.

### 4.6 Fact shipment item

**Grain:** One row per shipment and order-item allocation.

```sql
CREATE TABLE fact_shipment_item (
    shipment_item_id    VARCHAR(100),
    shipment_id         VARCHAR(100),
    order_item_id       VARCHAR(100),
    order_id            VARCHAR(100),
    product_key         BIGINT,
    seller_key          BIGINT,
    shipped_quantity    INT,
    allocated_shipping_cost DECIMAL(18,2)
);
```

Example:

| Shipment | Order item | Product | Quantity |
| -------- | ---------- | ------- | -------- |
| S101     | I101       | Shoes   | 1        |
| S102     | I102       | T-shirt | 1        |

The remaining T-shirt may be cancelled or shipped later.

This table resolves the potentially many-to-many relationship between shipments and order lines. An order line containing ten units could be fulfilled through several different shipments.

[data-warehouse-diagram:dw-commerce-orderflows]

Order O1001 contains **₹4,500**, three units over two lines: **I101 shoes ₹2,700 / one unit**, **I102 T-shirts ₹1,800 / two units**. Capture payments are **₹3,000 card** plus **₹1,500 gift card**. S101 ships the shoes; S102 ships one T-shirt. The other T-shirt has a later **₹900 cancellation**. These are linked processes with their own grains.

Order, payment, shipment and cancellation records represent different business processes.

### 4.7 Fact order lifecycle

**Grain:** One row per order item.

I would implement this as an accumulating snapshot fact table.

```sql
CREATE TABLE fact_order_lifecycle (
    order_item_id          VARCHAR(100),
    order_id               VARCHAR(100),
    customer_key           BIGINT,
    product_key            BIGINT,
    ordered_timestamp      TIMESTAMP,
    confirmed_timestamp    TIMESTAMP,
    first_shipped_timestamp TIMESTAMP,
    last_delivered_timestamp TIMESTAMP,
    closed_timestamp       TIMESTAMP,
    ordered_quantity       INT,
    shipped_quantity       INT,
    delivered_quantity     INT,
    cancelled_quantity     INT,
    returned_quantity      INT,
    current_status         VARCHAR(50),
    last_updated_timestamp TIMESTAMP
);
```

Unlike an immutable transaction fact, an accumulating snapshot is updated as the business process progresses.

For example:

1. **Order placed**

   10:00 AM — Ordered quantity: 2
2. **Order confirmed**

   10:02 AM — Payment confirmed
3. **Partial shipment**

   Next day — Shipped quantity: 1
4. **Partial cancellation**

   Cancelled quantity: 1
5. **Delivered and closed**

   Delivered quantity: 1; no remaining units to fulfill

This fact supports operational analytics such as order-to-ship time, order-to-delivery time, fulfillment SLA, pending orders, and cancellation rates.

I would preserve individual shipment and status events separately because an accumulating snapshot does not retain every intermediate transition.

[data-warehouse-diagram:dw-commerce-lifecycle]

### 4.8 Fact inventory daily

**Grain:** One row per SKU, warehouse, and snapshot date.

```sql
CREATE TABLE fact_inventory_daily (
    date_key              INT,
    product_key           BIGINT,
    warehouse_key         BIGINT,
    opening_quantity      BIGINT,
    received_quantity     BIGINT,
    sold_quantity         BIGINT,
    reserved_quantity     BIGINT,
    available_quantity    BIGINT,
    closing_quantity      BIGINT,
    inventory_value       DECIMAL(18,2)
);
```

Inventory balances are **semi-additive measures**.

[data-warehouse-diagram:dw-commerce-inventory]

They can be aggregated over compatible warehouse/SKU positions at one date, but quantities need consistent units and inventory valuations need a consistent currency. Owner, condition, lot or other stock dimensions may extend the grain. Reservations are a stock measure, not an additional shipment/sale; define available versus on-hand balances explicitly. Summing closing balances across dates does not produce a current balance.

## 5. How would you handle cancellations, returns, and refunds?

Cancellations, returns, and refunds must be treated as separate business events.

| Event           | Meaning                                                     |
| --------------- | ----------------------------------------------------------- |
| Cancellation    | An ordered quantity will no longer be fulfilled             |
| Return          | A delivered product is sent back or accepted for return     |
| Refund          | Money or stored value is returned to the customer           |
| Chargeback      | A payment is disputed and potentially reversed              |
| Replacement     | A replacement item is fulfilled, often without a new sale   |
| Goodwill credit | Compensation issued without necessarily returning a product |

A cancellation does not always result in a refund. For example, payment may only have been authorized, not captured.

Similarly, a refund can occur without a physical return.

### 5.1 Preserve original transactions

I would never simply delete a cancelled order or overwrite its original booked sales amount with zero.

Doing so destroys historical information and makes it difficult to analyze cancellation behavior, reconcile financial transactions, or reproduce historical reports.

Instead, I would preserve the original sale and record subsequent adjustment events.

### 5.2 Cancellation fact table

```sql
CREATE TABLE fact_cancellation (
    cancellation_event_id VARCHAR(100),
    order_item_id         VARCHAR(100),
    order_id              VARCHAR(100),
    cancellation_date_key INT,
    cancelled_quantity    INT,
    cancelled_net_amount  DECIMAL(18,2),
    cancellation_reason   VARCHAR(100),
    cancellation_timestamp TIMESTAMP
);
```

Suppose the customer cancels one of the two T-shirts in order O1001.

| Order item | Ordered quantity | Cancelled quantity | Cancellation amount |
| ---------- | ---------------- | ------------------ | ------------------- |
| I102       | 2                | 1                  | ₹900                |

The original order-item amount remains ₹1,800.

The cancellation is recorded independently as a ₹900 reduction in booked merchandise sales.

### 5.3 Return fact table

```sql
CREATE TABLE fact_return_item (
    return_item_id       VARCHAR(100),
    return_id            VARCHAR(100),
    order_item_id        VARCHAR(100),
    product_key          BIGINT,
    customer_key         BIGINT,
    return_reason_key    INT,
    return_requested_at  TIMESTAMP,
    return_received_at   TIMESTAMP,
    returned_quantity    INT,
    accepted_quantity    INT,
    return_status        VARCHAR(30)
);
```

The return lifecycle might be:

`REQUESTED → APPROVED → PICKED_UP → RECEIVED → INSPECTED → ACCEPTED`

Rejected returns and pending return requests should not automatically reduce finalized sales.

The applicable financial recognition policy determines when a sales adjustment is recorded.

### 5.4 Refund fact table

**Grain:** One row per refund transaction.

```sql
CREATE TABLE fact_refund (
    refund_id              VARCHAR(100),
    order_id               VARCHAR(100),
    payment_transaction_id VARCHAR(100),
    refund_date_key        INT,
    refund_amount          DECIMAL(18,2),
    currency_key           INT,
    refund_reason          VARCHAR(100),
    refund_status          VARCHAR(30),
    refund_timestamp       TIMESTAMP
);
```

Since a single refund may cover multiple order items, I would create a separate refund allocation fact.

```sql
CREATE TABLE fact_refund_allocation (
    refund_id            VARCHAR(100),
    allocation_id        VARCHAR(100),
    order_item_id        VARCHAR(100),
    merchandise_amount   DECIMAL(18,2),
    tax_amount           DECIMAL(18,2),
    shipping_amount      DECIMAL(18,2),
    goodwill_amount      DECIMAL(18,2)
);
```

This allows item-level attribution while distinguishing merchandise refunds from tax refunds, shipping refunds, and compensation.

[data-warehouse-diagram:dw-commerce-refundallocation]

### 5.5 Financial adjustment ledger

To simplify financial reporting, I would create an authoritative sales adjustment ledger.

```sql
CREATE TABLE fact_sales_adjustment (
    adjustment_id       VARCHAR(100),
    source_event_id     VARCHAR(100),
    order_id            VARCHAR(100),
    order_item_id       VARCHAR(100),
    customer_key        BIGINT,
    product_key         BIGINT,
    seller_key          BIGINT,
    adjustment_type     VARCHAR(50),
    event_date_key      INT,
    original_order_date_key INT,
    signed_amount       DECIMAL(18,2),
    currency_key        INT,
    event_timestamp     TIMESTAMP
);
```

Example:

| Adjustment type           | Order item | Signed amount |
| ------------------------- | ---------- | ------------- |
| Booked sale               | I101       | +₹2,700       |
| Booked sale               | I102       | +₹1,800       |
| Cancellation              | I102       | −₹900         |
| Accepted return           | I101       | −₹2,700       |
| **Net merchandise sales** |            | **₹900**      |

The associated refund transactions are tracked separately in the payment and refund domain.

**A cancellation followed by a refund must not reduce merchandise sales twice.**

If the cancellation already reduced sales by ₹900, the subsequent ₹900 refund represents the cash settlement of that cancellation, not another independent sales reduction.

[data-warehouse-diagram:dw-commerce-adjustments]

### 5.6 Handling events arriving out of order

In a distributed system, events may arrive in the following order:

1. Refund completed.
2. Cancellation confirmed.
3. Original order-item event received.

This can happen because different services and Kafka topics have different processing delays.

I would handle this through unique event IDs, source transaction versions, staging tables for unresolved references, event-time processing, idempotent MERGE operations, replayable raw events, and periodic reconciliation.

I would also use per-entity sequencing where available. Kafka ordering within an individual partition does not guarantee ordering across unrelated service topics.

## 6. How would you calculate revenue?

Revenue is more complicated in an Amazon-like marketplace than in a conventional retail business.

I would first establish standardized definitions with finance and business stakeholders.

### 6.1 Define different financial metrics

| Metric                        | Definition                                                             |
| ----------------------------- | ---------------------------------------------------------------------- |
| Gross merchandise value (GMV) | Merchandise transaction value under an agreed business definition      |
| Gross merchandise sales       | Quantity × selling price before discounts                              |
| Net booked sales              | Gross merchandise sales minus applicable discounts                     |
| Net merchandise sales         | Net booked sales minus qualifying cancellations and return adjustments |
| Captured payments             | Successfully captured customer payments                                |
| Net cash collected            | Captured payments minus completed refunds and other cash reversals     |
| Recognized revenue            | Revenue recognized under the applicable accounting policy              |
| Gross profit                  | Recognized revenue minus applicable cost of goods or cost of revenue   |
| Contribution profit           | Revenue minus applicable variable costs                                |

GMV definitions can differ between organizations. Whether GMV includes discounts, cancellations, taxes, and shipping must be documented explicitly.

### 6.2 Revenue calculation example

Consider the following transactions:

[data-warehouse-diagram:dw-commerce-grossnet]

The supplied example moves from **₹5,000 gross merchandise sales** through **₹500 discount**, **₹900 cancellation** and **₹2,700 accepted-return adjustment**, leaving **₹900 net merchandise sales**, excluding taxes, shipping and separate services.

The calculation is:

**Net merchandise sales = gross sales − discounts − qualifying cancellation adjustments − qualifying return adjustments.**

**₹5,000 − ₹500 − ₹900 − ₹2,700 = ₹900 net merchandise sales.**

### 6.3 Marketplace revenue versus merchandise sales

An Amazon-like platform may operate multiple business models:

- First-party retail, where the platform sells its own inventory.
- Third-party marketplace, where independent sellers sell products.
- Advertising services.
- Subscription services.
- Fulfillment and logistics services.

Consider a product sold for ₹10,000.

[data-warehouse-diagram:dw-commerce-models]

| Illustrative model | Merchandise value | Platform recognition assumption | Other supplied value |
| --- | --- | --- | --- |
| First-party principal | ₹10,000 | ₹10,000 revenue | ₹7,000 COGS, ₹3,000 gross profit |
| Third-party agent | ₹10,000 | ₹1,500 commission revenue | ₹8,500 seller entitlement before other fees; fifteen-percent commission |

Both transactions generate ₹10,000 in merchandise transaction value, but recognized platform revenue differs significantly.

Gross versus net recognition follows the principal-versus-agent assessment for the specified goods/services, rather than seller involvement alone. The examples assume the stated roles and approved contracts. [IFRS principal-versus-agent considerations](https://www.ifrs.org/news-and-events/updates/ifric/2021/ifric-update-november-2021/).

### 6.4 Revenue recognition

Order placement, payment collection, delivery, and revenue recognition may occur on different dates.

For example:

| Date        | Event             | Amount  |
| ----------- | ----------------- | ------- |
| December 1  | Order placed      | ₹10,000 |
| December 1  | Payment captured  | ₹10,000 |
| December 2  | Product shipped   | ₹10,000 |
| December 4  | Product delivered | ₹10,000 |
| December 10 | Partial return    | ₹2,000  |

Under the illustrative policy that control transfers on delivery (actual recognition depends on the performance obligation and contract; [IFRS 15 overview](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-15-revenue-from-contracts-with-customers/)):

- December 1: ₹10,000 booked sales.
- December 1: ₹10,000 captured payments.
- December 4: ₹10,000 recognized revenue, subject to applicable return estimates.
- Subsequent periods: Appropriate return-related accounting adjustments.

These metrics should not be treated as interchangeable.

[data-warehouse-diagram:dw-commerce-recognition]

I would create a dedicated financial fact such as:

```sql
CREATE TABLE fact_revenue_recognition (
    revenue_event_id     VARCHAR(100),
    order_item_id        VARCHAR(100),
    customer_key         BIGINT,
    seller_key           BIGINT,
    recognition_date_key INT,
    revenue_type         VARCHAR(50),
    recognized_amount    DECIMAL(18,2),
    currency_key         INT,
    accounting_period    VARCHAR(20),
    recognition_timestamp TIMESTAMP
);
```

Possible revenue types include merchandise revenue, marketplace commission, fulfillment fees, advertising revenue, subscription revenue, and revenue reversals.

For business processes that do not have an order-item relationship, I would use the appropriate subscription, advertising, invoice, or service reference rather than invent an order item.

### 6.5 SQL to calculate daily net merchandise sales

Using the sales adjustment ledger:

```sql
SELECT
    event_date_key,
    currency_key,

    SUM(
        CASE
            WHEN adjustment_type = 'BOOKED_SALE'
            THEN signed_amount
            ELSE 0
        END
    ) AS booked_sales,

    -SUM(
        CASE
            WHEN adjustment_type = 'CANCELLATION'
            THEN signed_amount
            ELSE 0
        END
    ) AS cancelled_sales,

    -SUM(
        CASE
            WHEN adjustment_type = 'RETURN'
            THEN signed_amount
            ELSE 0
        END
    ) AS returned_sales,

    SUM(signed_amount) AS net_merchandise_sales

FROM fact_sales_adjustment

GROUP BY
    event_date_key,
    currency_key;
```

This avoids raw multi-fact financial joins. Validate the adjustment population, signs, allowed types and unique keys first: this ledger contains approved merchandise-sale effects, not duplicated cash refunds or tax/shipping/other revenue. SUM ignores NULL, so missing authoritative amounts are exceptions, not known zero. BOOKED_SALE is already after the relevant discount in this model. Date grouping reflects event date; a published as-of report also needs a fixed knowledge cutoff and input version.

### 6.6 Event-date versus original-order-date reporting

Suppose an order is placed in November but returned in December.

There are two valid analytical perspectives:

| Reporting perspective                       | November | December |
| ------------------------------------------- | -------- | -------- |
| Event-date sales                            | +₹10,000 | −₹2,000  |
| Original-order cohort sales, as of December | ₹8,000   | ₹0       |

Event-date reporting is useful for operational activity and financial-period analysis.

Original-order-date reporting is useful for cohort analysis, product profitability, and evaluating the eventual performance of historical sales.

I would expose both perspectives through clearly named metrics instead of forcing them into a single definition.

### 6.7 Multi-currency handling

For a global e-commerce platform, I would store original transaction amounts, transaction currency, reporting currency, exchange rate, exchange-rate date, and converted reporting amount.

Historical transactions should not be silently recalculated using today's exchange rate. Financial reporting should follow the organization's exchange-rate and accounting policies.

## 7. How would you calculate customer lifetime value?

Customer Lifetime Value (CLV) represents the economic value generated by a customer over their relationship with the business.

There are two major approaches:

| CLV type       | Purpose                                 |
| -------------- | --------------------------------------- |
| Historical CLV | Value already generated by the customer |
| Predictive CLV | Expected future economic value          |

### 7.1 Historical revenue-based CLV

The simplest calculation is:

**Historical sales-based CLV proxy = sum of the customer's net sales in the defined retained observation period.**

However, sales do not necessarily represent actual economic value, particularly for a marketplace business.

A customer generating ₹1 lakh in marketplace purchases may contribute much less platform revenue.

### 7.2 Profit-based CLV

A more useful metric is customer-level contribution value.

**Historical contribution CLV = recognized revenue − COGS − fulfillment − payment processing − other variable costs − acquisition cost.**

Discounts, returns, and refunds should not be deducted again if they are already reflected in recognized revenue.

Similarly, seller proceeds should not be deducted from commission-only revenue because they were never recognized as platform revenue.

### 7.3 Customer lifetime value example

| Customer financial metric       | Amount      |
| ------------------------------- | ----------- |
| Gross merchandise sales         | ₹1,00,000   |
| Discounts                       | −₹5,000     |
| Cancellations and returns       | −₹10,000    |
| Net merchandise sales           | ₹85,000     |
| Cost of goods sold              | −₹50,000    |
| Fulfillment cost                | −₹5,000     |
| Payment processing cost         | −₹2,000     |
| Customer acquisition cost       | −₹3,000     |
| **Historical contribution CLV** | **₹25,000** |

This example assumes first-party retail, with ₹85,000 of recognized net revenue and the listed costs fully attributable to the customer.

[data-warehouse-diagram:dw-commerce-clv]

### 7.4 Customer profitability data mart

To avoid repeatedly joining enormous transactional tables, I would build a customer profitability mart.

```sql
CREATE TABLE fact_customer_profitability_daily (
    customer_id             VARCHAR(100) NOT NULL,
    date_key                INT NOT NULL,
    reporting_currency      VARCHAR(3) NOT NULL,
    order_count             BIGINT NOT NULL,
    net_merchandise_sales   DECIMAL(18,2) NOT NULL,
    recognized_revenue      DECIMAL(18,2) NOT NULL,
    cost_of_goods           DECIMAL(18,2) NOT NULL,
    fulfillment_cost        DECIMAL(18,2) NOT NULL,
    payment_processing_cost DECIMAL(18,2) NOT NULL,
    other_variable_cost     DECIMAL(18,2) NOT NULL,
    acquisition_cost        DECIMAL(18,2) NOT NULL
);
```

**Grain:** One row per stable customer ID, date, and reporting currency.

The stable customer ID is important because SCD Type 2 customer keys can change over time. Grouping by surrogate key would incorrectly split the lifetime value of a single customer.

### 7.5 SQL for historical CLV

```sql
SELECT
    customer_id,
    reporting_currency,

    SUM(order_count) AS lifetime_orders,

    SUM(net_merchandise_sales)
        AS lifetime_merchandise_sales,

    SUM(recognized_revenue)
        AS lifetime_revenue,

    SUM(
        recognized_revenue
        - cost_of_goods
        - fulfillment_cost
        - payment_processing_cost
        - other_variable_cost
        - acquisition_cost
    ) AS historical_clv

FROM fact_customer_profitability_daily

GROUP BY
    customer_id,
    reporting_currency;
```

Order counts must already be calculated at unique order grain before publication. The revised mart DDL requires non-null customer/date/currency, counts and financial inputs: record a known zero only when the cost is known to be zero. Quarantine unknown costs rather than using COALESCE to imply a complete profitable record. With nullable operands, the original SUM expression could silently skip an entire customer-day. Enforce one canonical row per stable customer/date/reporting currency and avoid duplicate versions; the grouped customer key alone does not deduplicate rows.

Acquisition cost must be recorded once or allocated under an explicit policy. Historical CLV uses the governed retained lifetime or a clearly labeled bounded observation period; if older detail moves to the lake, retain compatible reconciled lifetime aggregates and correction provenance.

### 7.6 Predictive CLV

A basic predictive formula is:

**Predictive undiscounted CLV = average order value × purchases per time unit × expected lifetime in the same time units × contribution margin − CAC.**

### Worked predictive CLV example

[data-warehouse-diagram:dw-commerce-predictive]

At **₹2,500/order × twelve orders/year × four years**, expected undiscounted lifetime sales are **₹1,20,000**. A **twenty-five-percent contribution margin** gives **₹30,000 before CAC**; subtracting **₹2,000 CAC** yields **₹28,000 CLV**. The supplied **fifteen-times ratio** is specifically **pre-CAC contribution / CAC**, while post-CAC CLV/CAC would be fourteen. Assumes stable purchasing, margin and units; it is not a fitted customer forecast.

For production-grade predictive CLV, I would consider customer recency, frequency, monetary value, churn probability, purchase propensity, category preferences, retention rates, expected future margin, and discounting future cash flows.

Models such as BG/NBD, Gamma-Gamma, gradient-boosted trees, or survival models can be evaluated depending on customer behavior and available training data.

## 8. How would you avoid double-counting across multiple fact tables?

This is one of the most important interview topics in e-commerce data warehouse design.

### 8.1 Understand the fan-out problem

Suppose an order has:

- Three order lines.
- Two successful payment transactions.
- Two shipments.

Joining these facts directly using `order_id` creates:

**Three order lines × two payments × two shipments = twelve joined rows.**

Consider the following incorrect query:

```sql
SELECT
    o.order_id,
    SUM(o.net_item_amount) AS sales,
    SUM(p.transaction_amount) AS payments,
    SUM(s.shipping_cost) AS shipping_cost

FROM fact_order_item o

JOIN fact_payment p
    ON o.order_id = p.order_id

JOIN fact_shipment s
    ON o.order_id = s.order_id

WHERE p.transaction_type = 'CAPTURE'
  AND p.transaction_status = 'SUCCESS'

GROUP BY o.order_id;
```

Every order line is repeated for every payment and shipment combination.

[data-warehouse-diagram:dw-commerce-fanout]

Three lines × two captures × two shipments = **twelve joined rows**. Under the full same-order match assumption, sales repeat **four times**, captured payments **six times**, and shipment cost **six times**.

For the original three-line, two-payment, two-shipment example:

| Metric            | Actual value | Incorrect joined value |
| ----------------- | ------------ | ---------------------- |
| Sales             | ₹5,000       | ₹20,000                |
| Captured payments | ₹5,000       | ₹30,000                |
| Shipping cost     | ₹100         | ₹600                   |

This is known as the **fan-out problem**, sometimes described in dimensional models as a chasm trap.

### 8.2 Solution 1: Aggregate before joining

Each fact table should first be aggregated to a common grain.

```sql
WITH sales AS (

    SELECT
        order_id,
        SUM(net_item_amount) AS booked_sales
    FROM fact_order_item
    GROUP BY order_id

),

payments AS (

    SELECT
        order_id,
        SUM(transaction_amount) AS captured_amount
    FROM fact_payment
    WHERE transaction_type = 'CAPTURE'
      AND transaction_status = 'SUCCESS'
    GROUP BY order_id

),

shipments AS (

    SELECT
        order_id,
        SUM(shipping_cost) AS shipping_cost
    FROM fact_shipment
    GROUP BY order_id

),

refunds AS (

    SELECT
        order_id,
        SUM(refund_amount) AS refunded_amount
    FROM fact_refund
    WHERE refund_status = 'SUCCESS'
    GROUP BY order_id

)

SELECT
    o.order_id,
    COALESCE(s.booked_sales, 0) AS booked_sales,
    COALESCE(p.captured_amount, 0) AS captured_amount,
    COALESCE(sh.shipping_cost, 0) AS shipping_cost,
    COALESCE(r.refunded_amount, 0) AS refunded_amount,

    COALESCE(p.captured_amount, 0)
        - COALESCE(r.refunded_amount, 0)
        AS captured_less_refunds

FROM fact_order o

LEFT JOIN sales s
    ON o.order_id = s.order_id

LEFT JOIN payments p
    ON o.order_id = p.order_id

LEFT JOIN shipments sh
    ON o.order_id = sh.order_id

LEFT JOIN refunds r
    ON o.order_id = r.order_id;
```

Every intermediate result contains at most one row per order.

[data-warehouse-diagram:dw-commerce-drill]

This prevents multiplicative fact fan-out under the shown keys. It assumes complete, unique canonical order/event rows and one common currency per order, including shipment costs and refund values. The shipment DDL omits a currency field, so that same-currency contract must be enforced by trusted enrichment or extended with explicit currency. In this example refund_amount is a positive successful cash outflow; subtract it once, and do not also subtract mirrored payment-domain refund rows.

Missing aggregate rows are treated as zero only after completeness controls confirm no activity; a delayed ingestion feed is not evidence of zero. Unknown order references and missing amounts need quarantine/reconciliation. This is an all-available order cohort, with cash collected at its transaction dates; a fixed reporting period/as-of view needs explicit matching cutoffs rather than treating every branch as the same financial calendar.

This technique is also known as **drill-across**, where facts are independently aggregated to a compatible grain before being combined.

### 8.3 Solution 2: Allocate higher-grain amounts to lower-grain facts

Suppose an order has the following items:

| Product | Merchandise amount |
| ------- | ------------------ |
| Laptop  | ₹8,000             |
| Mouse   | ₹2,000             |
| Total   | ₹10,000            |

An order-level promotion provides a ₹1,000 discount.

If the business uses proportional allocation:

**Allocated discount for item i = eligible item amount / total eligible amount × order discount, followed by governed rounding.**

| Product | Allocation share | Allocated discount | Net amount |
| ------- | ---------------- | ------------------ | ---------- |
| Laptop  | 80%              | ₹800               | ₹7,200     |
| Mouse   | 20%              | ₹200               | ₹1,800     |
| Total   | 100%             | ₹1,000             | ₹9,000     |

This makes the order discount additive at the order-item grain.

Similar allocation techniques can be used for shipping charges, payment processing fees, fulfillment costs, and order-level refunds.

However, proportional allocation is not universally correct. Product-specific promotions, tax rules, shipment weights, actual seller funding, and payment-method restrictions may require different allocation policies.

I would ensure that allocated amounts reconcile exactly to the original total, including rounding adjustments.

[data-warehouse-diagram:dw-commerce-allocation]

### 8.4 Solution 3: Use allocation or bridge tables

Many-to-many business relationships should be modeled explicitly.

Examples include:

[data-warehouse-diagram:dw-commerce-shipmentbridge]

Similarly:

[data-warehouse-diagram:dw-commerce-refundbridge]

Allocation tables resolve relationships without incorrectly assuming that every refund or shipment applies equally to all order items.

### 8.5 Solution 4: Centralized semantic layer

I would create a semantic layer defining authoritative metrics and their valid grains.

| Metric                | Authoritative source                |
| --------------------- | ----------------------------------- |
| Orders placed         | `fact_order`                        |
| Units ordered         | `fact_order_item`                   |
| Booked sales          | `fact_order_item`                   |
| Net merchandise sales | `fact_sales_adjustment`             |
| Captured payments     | `fact_payment`                      |
| Refund amount         | `fact_refund`                       |
| Recognized revenue    | `fact_revenue_recognition`          |
| Shipments             | `fact_shipment`                     |
| Units shipped         | `fact_shipment_item`                |
| Historical CLV        | `fact_customer_profitability_daily` |

This ensures that different dashboards do not implement competing definitions of the same metric.

### 8.6 Why not use SUM(DISTINCT amount)?

A common but incorrect solution is:

```text
SUM(DISTINCT net_item_amount)
```

Suppose two legitimate order lines each have a net amount of ₹500.

The correct sales amount is ₹1,000, but `SUM(DISTINCT net_item_amount)` returns ₹500.

Deduplication must be based on the business event or fact identifier, not the monetary value.

[data-warehouse-diagram:dw-commerce-distinct]

### 8.7 Distinct counts are also non-additive

Suppose an order contains both electronics and clothing.

| Category    | Distinct orders |
| ----------- | --------------- |
| Electronics | 1               |
| Clothing    | 1               |
| Overall     | 1               |

Summing category-level distinct order counts incorrectly produces two orders.

For large-scale distinct-count reporting, I would calculate exact distinct counts at the requested grain or use mergeable approximate-count sketches where the business accepts approximation.

## 9. How would you support near-real-time sales dashboards?

A large e-commerce platform needs near-real-time visibility into sales, especially during major shopping festivals, marketing campaigns, and flash sales.

Business users may need to monitor:

- Orders per minute and sales per minute.
- GMV and net merchandise sales.
- Payment success and cancellation rates.
- Product and category performance.
- Geographic sales distribution.
- Seller performance.
- Inventory availability and fulfillment delays.

Running every dashboard query directly against billions of transactional fact rows would be expensive and inefficient.

I would implement a streaming ingestion pipeline, incremental transformations, and pre-aggregated serving tables.

### 9.1 Near-real-time architecture

[data-warehouse-diagram:dw-commerce-streaming]

Committed order/payment/return changes → CDC or transactional outbox → Kafka/MSK → raw archive and replay → validated stateful processing → versioned minute-level aggregates and detailed facts → warehouse/semantic cache → dashboard. Spark/Airflow batch reconciliation repairs historical windows using the same metric definitions.

### 9.2 Reliable event generation

I would avoid the dual-write problem, where an application writes an order to its operational database and separately publishes a Kafka event.

Consider this failure scenario:

```text
Order committed to database → SUCCESS
Kafka event publication     → FAILURE
```

The customer has successfully placed an order, but the sales dashboard never receives it.

To prevent this, I would use CDC or the transactional outbox pattern.

With the outbox pattern, the application writes the order and an associated business event into the same database transaction. Debezium captures the committed outbox record and publishes it to Kafka.

[data-warehouse-diagram:dw-commerce-outbox]

The outbox avoids an uncoordinated database/message dual write; publication can still be retried, so consumers must deduplicate stable event identities. [AWS transactional outbox guidance](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html).

The revised JSON represents money as a decimal string, validated against the chosen schema/currency precision. Do not parse it through binary floating-point for financial arithmetic.

Example event:

```json
{
  "event_id": "EVT-100001",
  "event_type": "ORDER_ITEM_BOOKED",
  "schema_version": 1,
  "order_id": "O1001",
  "order_item_id": "I101",
  "customer_id": "C101",
  "product_id": "P501",
  "seller_id": "S201",
  "quantity": 1,
  "net_amount": "2700.00",
  "currency": "INR",
  "entity_version": 1,
  "event_timestamp": "2026-12-13T10:00:00Z"
}
```

Possible Kafka topics:

```text
ecommerce.order.events
ecommerce.payment.events
ecommerce.shipment.events
ecommerce.cancellation.events
ecommerce.return.events
ecommerce.refund.events
```

I would use an appropriate entity key, such as `order_id`, to preserve ordering within a partition where required, while monitoring high-volume keys for skew.

### 9.3 Stream processing

Using Apache Flink or Spark Structured Streaming, I would implement the following processing stages:

1. Deserialize and validate incoming events.
2. Deduplicate using immutable event IDs.
3. Validate source sequence or entity version.
4. Resolve customer, product, and seller dimensions.
5. Apply standardized financial adjustment rules.
6. Persist authoritative detailed fact records.
7. Generate minute-level aggregates.
8. Handle late-arriving events and publish corrections.
9. Write invalid or unresolved records to quarantine or retry queues.

### Flink versus Spark Structured Streaming

| Factor                    | Flink                                 | Spark Structured Streaming            |
| ------------------------- | ------------------------------------- | ------------------------------------- |
| Processing model          | Continuous streaming                  | Commonly micro-batch                  |
| Typical latency           | Sub-second to seconds                 | Seconds to minutes                    |
| Stateful event processing | Excellent                             | Strong                                |
| Event-time handling       | Excellent                             | Strong                                |
| Batch integration         | Supported                             | Particularly strong                   |
| Operational complexity    | Can be higher                         | Familiar for Spark-based teams        |
| Best use case             | Low-latency, complex event processing | Unified batch and streaming pipelines |

For a five-minute freshness SLA, Spark Structured Streaming is often sufficient.

I would choose Flink if the platform requires second-level freshness, sophisticated event-time processing, or extensive stateful stream joins.

### 9.4 Create minute-level aggregate tables

Instead of scanning the complete order-item fact table, dashboards would query smaller aggregate tables.

```sql
CREATE TABLE fact_sales_minute (
    minute_timestamp      TIMESTAMP,
    marketplace_key       INT,
    category_key          BIGINT,
    channel_key           INT,
    currency_key          INT,
    units_ordered         BIGINT,
    units_cancelled       BIGINT,
    booked_sales          DECIMAL(18,2),
    cancelled_sales       DECIMAL(18,2),
    returned_sales        DECIMAL(18,2),
    net_merchandise_sales DECIMAL(18,2),
    aggregation_version   BIGINT,
    last_updated_at       TIMESTAMP
);
```

**Grain:** One row per minute, marketplace, category, channel, and currency combination.

Example:

| Minute | Category    | Units | Booked sales | Cancelled sales | Net sales  |
| ------ | ----------- | ----- | ------------ | --------------- | ---------- |
| 10:00  | Electronics | 1,500 | ₹30,00,000   | ₹50,000         | ₹29,50,000 |
| 10:00  | Fashion     | 2,200 | ₹18,00,000   | ₹30,000         | ₹17,70,000 |
| 10:01  | Electronics | 1,650 | ₹33,00,000   | ₹20,000         | ₹32,80,000 |

For simplicity, these examples contain no return adjustments.

I would maintain multiple aggregation levels rather than one extremely wide aggregate containing every dimension.

| Aggregate table             | Purpose                                    |
| --------------------------- | ------------------------------------------ |
| `agg_sales_minute`          | Live executive dashboard                   |
| `agg_sales_hourly_category` | Category performance                       |
| `agg_sales_daily_product`   | Product performance                        |
| `agg_sales_daily_seller`    | Seller reporting                           |
| `agg_orders_minute`         | Exact order-level operational counts       |
| `agg_payments_minute`       | Payment success and transaction monitoring |
| `agg_customer_monthly`      | Retention and CLV analysis                 |

Separate aggregate tables also prevent order counts from being inadvertently summed across overlapping product categories.

[data-warehouse-diagram:dw-commerce-aggregates]

### 9.5 Dashboard query

```sql
SELECT
    minute_timestamp,
    SUM(net_merchandise_sales) AS net_sales,
    SUM(units_ordered) AS units_ordered

FROM fact_sales_minute

WHERE minute_timestamp >=
      CURRENT_TIMESTAMP - INTERVAL '1 hour'

  AND minute_timestamp < CURRENT_TIMESTAMP
  AND currency_key = 1

GROUP BY minute_timestamp

ORDER BY minute_timestamp;
```

The query uses a rolling one-hour lower bound and excludes minute timestamps at or after now; it is not necessarily exactly sixty complete closed minute buckets. Choose UTC/market reporting boundaries and a fixed as-of timestamp for reproducible results. currency_key = 1 is an illustrative catalog mapping, not a universal INR identifier. The source must expose only one current approved revision per complete minute/marketplace/category/channel/currency key; the added aggregation_version supports comparison but does not itself implement atomic publication or uniqueness.

### 9.6 Illustrative near-real-time dashboard

[data-warehouse-diagram:dw-commerce-dashboard]

Synthetic sixty-minute illustration: **₹4.82 crore gross merchandise sales** (+18.4% versus prior hour), **₹4.37 crore net merchandise sales** (+16.2%), **24,850 orders** (+12.8%), and **98.4% payment success** over an explicitly eligible attempt population. Freshness is **forty-two seconds** and the displayed query latency **0.8 seconds**, which is not by itself a measured P95 guarantee.

Supplied category shares: **Electronics forty-two percent, Fashion twenty-five, Home & Kitchen fifteen, Grocery eleven, Other seven** (one hundred total). The gross/net difference is **₹45 lakh**; no full discount/cancellation/return breakdown was supplied for this separate dashboard example. The pasted trend chart has no individual sample values, so no time series is reconstructed.

### 9.7 Handle late-arriving events

Suppose an order is created at 10:02 AM, but its event reaches the stream processor at 10:08 AM.

The original sales aggregate for 10:02 AM must be corrected.

I would use event-time windows, watermarks, configurable allowed lateness, replayable source events, and idempotent aggregate upserts.

For example:

| Event time | Processing time | Amount |
| ---------- | --------------- | ------ |
| 10:02      | 10:02           | ₹1,000 |
| 10:02      | 10:03           | ₹2,000 |
| 10:02      | 10:08           | ₹500   |

The initially published aggregate may be ₹3,000. Once the late event is processed, it becomes ₹3,500.

[data-warehouse-diagram:dw-commerce-late]

Implement a durable correction/backfill route for records beyond the supported operator's lateness policy; watermarking does not automatically route discarded records to it. The watermark follows observed event-time progress, not wall-clock time, and state/output-mode behavior differs by operator. Preserve raw data and track both accepted late corrections and missing-source populations. [Spark event-time/state semantics](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html).

### 9.8 Exactly-once outcomes

Kafka and the warehouse are separate systems. Even if the stream processor provides exactly-once state management, warehouse writes may still be retried.

Consider:

```text
1. Stream processor reads event.
2. Warehouse write succeeds.
3. Stream processor crashes before checkpoint.
4. Event is replayed after restart.
5. Warehouse receives the same event again.
```

Without idempotent writes, sales are counted twice.

I would use an immutable `event_id` or `adjustment_id` as the logical uniqueness key and deduplicate staging records before performing a MERGE.

```sql
MERGE INTO fact_sales_adjustment AS target

USING deduplicated_staging_adjustments AS source

ON target.adjustment_id = source.adjustment_id

WHEN NOT MATCHED THEN

INSERT (
    adjustment_id,
    source_event_id,
    order_id,
    order_item_id,
    customer_key,
    product_key,
    seller_key,
    adjustment_type,
    event_date_key,
    original_order_date_key,
    signed_amount,
    currency_key,
    event_timestamp
)

VALUES (
    source.adjustment_id,
    source.source_event_id,
    source.order_id,
    source.order_item_id,
    source.customer_key,
    source.product_key,
    source.seller_key,
    source.adjustment_type,
    source.event_date_key,
    source.original_order_date_key,
    source.signed_amount,
    source.currency_key,
    source.event_timestamp
);
```

The displayed insert-only MERGE is generic syntax; Redshift documents an unaliased target, so adapt the statement to the selected engine. [Redshift MERGE syntax](https://docs.aws.amazon.com/redshift/latest/dg/r_MERGE.html).

Before execution, validate complete non-null qualified adjustment keys and exact decimal payloads, collapse identical staging retries, and reject conflicting same-key payloads in staging or against the destination. One source event may legitimately create several accounting effects, so define adjustment_id at that approved effect grain rather than suppressing all effects sharing a source_event_id. Publication/progress and sink durability need a compatible recovery protocol; MERGE alone is not universal concurrent-writer protection.

For mutable snapshots, use authoritative comparable source/projection versions, reject equal-version conflicts and fence competing writers.

For aggregate tables, I would publish deterministic replacement values or uniquely identified deltas rather than blindly incrementing counters during retries.

The objective is **exactly-once business outcomes**, not merely exactly-once message processing.

Because analytical warehouses may not enforce primary-key uniqueness, I would also control concurrent writers and validate uniqueness independently.

[data-warehouse-diagram:dw-commerce-replay]

### 9.9 Five-minute freshness SLA

I would allocate a latency budget across the pipeline.

[data-warehouse-diagram:dw-commerce-freshness]

Chosen allocations: **ten seconds CDC + five Kafka + thirty stream processing + forty-five warehouse ingestion + thirty aggregate publication + sixty dashboard refresh = 180 seconds planned**, plus **120 seconds contingency = three hundred seconds / five minutes**. These sum to a budget, not a proven tail-latency guarantee.

I would measure freshness from the source business-event commit timestamp until the corresponding metric becomes visible to dashboard users.

Measuring only Kafka consumer lag or warehouse query latency would not provide a complete end-to-end SLA.

## 10. Physical data organization and performance optimization

At Amazon-like scale, logical dimensional modeling is insufficient without physical optimization.

### 10.1 Partitioning, sorting, and clustering

The dominant access pattern for transactional fact tables is generally time-range filtering followed by product, customer, seller, or marketplace filtering.

| Table                               | Primary organization                 | Secondary optimization     |
| ----------------------------------- | ------------------------------------ | -------------------------- |
| `fact_order_item`                   | Order date                           | Order ID, product, seller  |
| `fact_payment`                      | Transaction date                     | Order ID                   |
| `fact_shipment_item`                | Shipment event date, if denormalized | Order item ID              |
| `fact_refund`                       | Refund date                          | Order ID                   |
| `fact_sales_adjustment`             | Adjustment event date                | Order item ID, marketplace |
| `fact_sales_minute`                 | Minute/date                          | Category, marketplace      |
| `fact_customer_profitability_daily` | Reporting date                       | Customer ID                |

Platform-specific implementation would differ:

| Platform       | Physical optimization                                |
| -------------- | ---------------------------------------------------- |
| Redshift       | Sort keys, distribution styles, compression          |
| Snowflake      | Micro-partition pruning and selective clustering     |
| BigQuery       | Date partitioning and clustering                     |
| Apache Iceberg | Partition transforms, sort order and file compaction |

For Redshift, I would consider distributing large related order-centric tables using `order_id` when it provides balanced distribution and frequently co-located joins.

I would avoid blindly using customer ID or product ID as distribution keys because highly active customers or popular products can create skew.

Final physical design decisions should be based on workload benchmarks.

### 10.2 Hot, warm, and cold data

[data-warehouse-diagram:dw-commerce-tiers]

Chosen lifecycle: native warehouse hot detail for roughly zero-to-ninety days; warehouse aggregates/lakehouse warm history for approximately ninety days to two years; approved older history up to seven years in object/archive storage. Define exact nonoverlapping cutoffs, restore accessibility, legal holds and privacy treatment.

Illustrative retention strategy; actual retention depends on legal requirements and query patterns.

Customer lifetime aggregates can remain available in the warehouse even if older detailed transactions have moved into the lakehouse.

### 10.3 Workload isolation

I would isolate live dashboards, ad hoc analyst queries, ETL transformations, historical backfills, financial reporting, and machine learning workloads.

Depending on the platform, this could be achieved through separate Redshift compute environments or workload management queues, Snowflake virtual warehouses, or BigQuery reservations.

A large historical backfill should never consume all resources required by the live sales dashboard.

### 10.4 Query caching and precomputation

I would use warehouse result caching where applicable, materialized views for suitable query patterns, incremental aggregate tables, application-level caching, and dedicated BI compute resources.

The cache key must include relevant filters, currency, user authorization context, and the data version to prevent stale or unauthorized results.

For a dashboard requiring one-minute freshness, a cache with a ten-minute TTL would violate the freshness requirement even if the underlying warehouse data is current.

## 11. Data quality and financial reconciliation

Financial reconciliation is particularly important because even a small error can translate into significant monetary discrepancies at this scale.

### 11.1 Data quality rules

| Validation               | Expected condition                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| Order uniqueness         | One record per order ID                                                                    |
| Order-item uniqueness    | One record per order-item ID                                                               |
| Event uniqueness         | No duplicate adjustment IDs                                                                |
| Referential integrity    | Every fact has valid or designated unknown dimension keys                                  |
| Quantity consistency     | Cancelled and shipped quantities do not exceed ordered quantities under normal fulfillment |
| Return consistency       | Accepted returns do not exceed eligible delivered quantities                               |
| Refund consistency       | Refund totals reconcile with applicable captured payments and allowed credits              |
| Discount allocation      | Allocated discounts equal original order discounts                                         |
| Shipment cost allocation | Allocated costs equal shipment-level costs                                                 |
| Currency consistency     | No unconverted summation across different currencies                                       |
| Financial reconciliation | Warehouse amounts reconcile with source financial records                                  |

Anomalies should be quarantined and investigated rather than automatically discarded.

### 11.2 Reconciliation example

Suppose daily source and warehouse totals are:

| Metric            | Source    | Warehouse | Difference |
| ----------------- | --------- | --------- | ---------- |
| Orders            | 10,00,000 | 9,99,998  | −2         |
| Gross sales       | ₹100 Cr   | ₹100 Cr   | ₹0         |
| Captured payments | ₹95 Cr    | ₹95 Cr    | ₹0         |
| Refunds           | ₹3 Cr     | ₹2.99 Cr  | −₹1 lakh   |

The order-count discrepancy and refund discrepancy require investigation even though gross sales and captured payments match.

[data-warehouse-diagram:dw-commerce-reconciliation]

I would reconcile by source system, business date, currency, marketplace, seller, and transaction status to narrow down the root cause.

### 11.3 Streaming versus batch reconciliation

Near-real-time dashboards may contain provisional values because of delayed events, late dimension enrichment, or pending adjustments.

I would maintain an authoritative batch reconciliation pipeline that periodically recomputes metrics from persisted source events.

The process would compare streaming totals against independently recomputed totals, identify discrepancies, rebuild affected aggregate windows, atomically publish corrections, and maintain a reconciliation audit history.

The streaming and batch pipelines must use consistent business rules to avoid permanent metric divergence.

## 12. Production monitoring and alerting

I would implement monitoring across the complete data platform.

| Monitoring area    | Metrics                                         |
| ------------------ | ----------------------------------------------- |
| Kafka              | Consumer lag, throughput, partition skew        |
| CDC                | Source replication lag, connector failures      |
| Stream processing  | Checkpoint duration, state size, backpressure   |
| Data warehouse     | Query latency, queue time, compute utilization  |
| Data freshness     | Source-to-dashboard lag                         |
| Data quality       | Duplicates, missing references, invalid records |
| Financial accuracy | Reconciliation discrepancies                    |
| Business anomalies | Sudden sales drops, abnormal refunds            |
| Cost               | Compute usage, storage growth, query costs      |

Illustrative alert thresholds:

| Metric                                        | Threshold                      | Severity |
| --------------------------------------------- | ------------------------------ | -------- |
| Dashboard freshness                           | Above 5 minutes                | Critical |
| Sustained Kafka consumer lag                  | Above 60 seconds               | Warning  |
| Dashboard P95 latency                         | Above 3 seconds                | Warning  |
| Duplicate authoritative financial events      | Above 0                        | Critical |
| Missing order references                      | Above agreed tolerance         | Warning  |
| Finalized financial reconciliation difference | Non-zero unexplained amount    | Critical |
| Compute utilization                           | Above 85% for sustained period | Warning  |

I would also monitor by business domain and marketplace. A global average can hide a failure affecting an individual country or payment provider.

## 13. Security and governance

An e-commerce warehouse contains personally identifiable information, sensitive payment information, and commercially confidential seller data.

I would implement:

| Security control       | Implementation                                            |
| ---------------------- | --------------------------------------------------------- |
| Role-based access      | Separate finance, marketing, operations and analyst roles |
| Row-level security     | Restrict sellers to their own marketplace data            |
| Column-level security  | Restrict sensitive customer attributes                    |
| Dynamic masking        | Mask email addresses, phone numbers and other identifiers |
| Encryption             | Encryption in transit and at rest                         |
| Tokenization           | Replace sensitive payment identifiers with tokens         |
| Audit logging          | Track access to sensitive datasets                        |
| Data lineage           | Trace dashboard metrics to authoritative source events    |
| Retention and deletion | Enforce jurisdiction-specific privacy requirements        |

I would avoid storing raw card details in the analytical warehouse.

Customer deletion workflows must address warehouse tables, lakehouse files, caches, downstream extracts, historical versions, and backups according to applicable retention and privacy obligations.

[data-warehouse-diagram:dw-commerce-governance]

Where legally permitted, historical financial transactions may be retained using appropriately de-identified customer references.

## 14. Implementation roadmap

I would implement the system incrementally rather than trying to deliver every analytical domain simultaneously.

[data-warehouse-diagram:dw-commerce-roadmap]

### 01

**Requirements and metric definitions**

Define grains, GMV, revenue recognition, order counts, cancellation and refund semantics.

### 02

**Ingestion foundation**

Implement CDC, Kafka topics, schema contracts, raw storage, replay and monitoring.

### 03

**Core dimensional warehouse**

Build customer, product and seller dimensions, followed by order and order-item facts.

### 04

**Payment and fulfillment integration**

Implement payment, shipment, return, refund and allocation facts.

### 05

**Financial data marts**

Build authoritative adjustment ledgers, revenue recognition, reconciliation and profitability models.

### 06

**Near-real-time serving**

Implement incremental aggregates, semantic metrics, caching and dashboard freshness SLAs.

### 07

**Advanced customer analytics**

Build CLV, retention, segmentation, campaign attribution and predictive models.

### 08

**Production hardening**

Conduct load tests, disaster recovery tests, security validation and cost optimization.

## 15. Important design trade-offs

| Design decision                            | Advantage                                     | Trade-off                                      |
| ------------------------------------------ | --------------------------------------------- | ---------------------------------------------- |
| Order-item fact instead of order-only fact | Detailed product analytics                    | Higher storage and row counts                  |
| Multiple business-process facts            | Correct grain and flexible reporting          | More complex dimensional modeling              |
| SCD Type 2 dimensions                      | Historical accuracy                           | Increased dimension size and lookup complexity |
| Immutable financial adjustment ledger      | Auditability and replayability                | Additional adjustment records                  |
| Accumulating lifecycle snapshots           | Fast current-state reporting                  | Requires reliable update processing            |
| Streaming ingestion                        | Low data latency                              | More operational complexity                    |
| Pre-aggregated tables                      | Fast dashboards                               | Additional storage and maintenance             |
| Lakehouse-backed warehouse                 | Lower long-term storage cost and open formats | Additional metadata and consistency management |
| Exact distinct counts                      | Accurate reporting                            | Higher computational cost                      |
| Approximate distinct counts                | Faster large-scale analytics                  | Controlled estimation error                    |
| Centralized semantic layer                 | Consistent business metrics                   | Requires strong governance                     |

## 16. Final interview-ready answer

If I were designing a data warehouse for an Amazon-like e-commerce platform, I would use a dimensional fact constellation model with conformed dimensions for customers, products, sellers, dates, geography, and sales channels.

I would define separate fact tables for orders, order items, payments, shipments, cancellations, returns, and refunds because these business processes have different grains. The primary sales fact would be at order-item grain, enabling detailed product, customer, seller, and category-level analysis.

I would preserve original transactions and capture cancellations, returns, and financial adjustments as separate events. I would introduce an authoritative financial adjustment ledger to ensure cancellations and their associated refunds do not reduce revenue twice.

For financial analytics, I would distinguish GMV, booked sales, net merchandise sales, captured payments, recognized revenue, and contribution profit. This is particularly important because marketplace commission revenue differs from first-party retail revenue.

To avoid double-counting, I would aggregate facts to a common grain before joining, use allocation tables for many-to-many relationships, and expose standardized metric definitions through a centralized semantic layer.

For customer lifetime value, I would build customer-level profitability aggregates using a stable customer identifier and calculate both historical contribution value and predictive future value.

For near-real-time analytics, I would use CDC or transactional outbox events, Kafka, Flink or Spark Structured Streaming, S3 with Apache Iceberg, and a cloud data warehouse. I would maintain minute-level aggregate tables, implement idempotent processing, handle late-arriving events, and periodically reconcile streaming metrics against authoritative source data.

Finally, I would implement workload isolation, data quality checks, financial reconciliation, security, lineage, monitoring, and tiered storage to ensure the platform remains scalable, accurate, reliable, and cost-efficient.

**The fundamental principle is that every business process must have a clearly defined grain, every financial event must be counted exactly once, and every business metric must have a single authoritative definition.**
